//! A bounded visual handoff, independent of navigation/security admission;
//! the Windows half of macos/paint.rs. WebView2 paints its white default
//! until the new document's first contentful paint, so the stage keeps an
//! opaque cover in the page ground over it until then.
use std::cell::{Cell, RefCell};
use std::rc::{Rc, Weak};
use std::sync::atomic::{AtomicU64, Ordering};
use std::sync::{Once, OnceLock};
use std::time::Duration;

use webview2_com::ExecuteScriptCompletedHandler;
use webview2_com::Microsoft::Web::WebView2::Win32::ICoreWebView2;
use wry::WebViewExtWindows;
use zephium_core::ids::ItemId;

use super::{schedule_browser_timeout, ContentPolicyTimeout, Stage};

static NEXT_TOKEN: AtomicU64 = AtomicU64::new(1);
static FIRST_PAINT_CALLBACK: OnceLock<fn()> = OnceLock::new();
static FIRST_PAINT: Once = Once::new();

/// Observe the first positive HTTP(S) paint hint from a visible browser
/// pane. This reuses the bounded handoff probe, never the timeout or a
/// privileged chrome paint. The callback receives no page data.
pub fn on_first_page_paint(callback: fn()) {
    let _ = FIRST_PAINT_CALLBACK.set(callback);
}

// Long enough for most sites' first paint after commit: lifting sooner shows
// the engine's empty white page, which reads as a flash.
const MAX_COVER_TIME: Duration = Duration::from_millis(1200);
// ExecuteScript does not await promises and WebView2 has no paint event, so
// the handoff asks again each display frame or two.
const POLL_INTERVAL: Duration = Duration::from_millis(32);
// One more poll after the answer lets the painted frame reach the screen.
const SETTLE_POLLS: u8 = 1;

struct State {
    id: ItemId,
    token: u64,
    stages: Vec<Stage>,
    core: ICoreWebView2,
    finished: Cell<bool>,
    painted: Cell<Option<u8>>,
    timeout: RefCell<Option<ContentPolicyTimeout>>,
    poll: RefCell<Option<ContentPolicyTimeout>>,
}

impl State {
    fn finish(&self) {
        if self.finished.replace(true) {
            return;
        }
        self.timeout.borrow_mut().take();
        self.poll.borrow_mut().take();
        for stage in &self.stages {
            stage.uncover(self.id, self.token);
        }
    }
}

/// Lives with the exact native view. Closing/replacing it cancels the handoff.
pub(crate) struct PaintCover(Rc<State>);

impl PaintCover {
    pub(crate) fn begin(
        id: ItemId,
        view: &wry::WebView,
        stages: impl Iterator<Item = Stage>,
    ) -> Option<Self> {
        let token = NEXT_TOKEN
            .fetch_update(Ordering::Relaxed, Ordering::Relaxed, |n| n.checked_add(1))
            .ok()?;
        let core = view.webview();
        let stages: Vec<_> = stages.filter(|stage| stage.cover(id, token)).collect();
        if stages.is_empty() {
            return None;
        }
        let state = Rc::new(State {
            id,
            token,
            stages,
            core,
            finished: Cell::new(false),
            painted: Cell::new(None),
            timeout: RefCell::new(None),
            poll: RefCell::new(None),
        });
        let expiring = Rc::downgrade(&state);
        let Some(timeout) = schedule_browser_timeout(MAX_COVER_TIME, move || {
            if let Some(state) = expiring.upgrade() {
                state.finish();
            }
        }) else {
            state.finish();
            return None;
        };
        *state.timeout.borrow_mut() = Some(timeout);
        ask(&state);
        Some(Self(state))
    }
}

impl Drop for PaintCover {
    fn drop(&mut self) {
        self.0.finish();
    }
}

/// Asks the committed document whether it has painted content. The answer is
/// only a hint to remove an inert cover: a page that delays or forges it moves
/// the bounded cover's removal and grants nothing else.
fn ask(state: &Rc<State>) {
    if state.finished.get() {
        return;
    }
    if let Some(left) = state.painted.get() {
        if left == 0 {
            state.finish();
        } else {
            state.painted.set(Some(left - 1));
            schedule_poll(state);
        }
        return;
    }
    let answered = Rc::downgrade(state);
    let callback = ExecuteScriptCompletedHandler::create(Box::new(move |result, value| {
        if let Some(state) = answered.upgrade() {
            if result.is_ok() && matches!(value.as_str(), "true" | "1") {
                state.painted.set(Some(SETTLE_POLLS));
                if value == "1"
                    && !state.finished.get()
                    && !FIRST_PAINT.is_completed()
                    && state
                        .stages
                        .iter()
                        .any(|stage| stage.wants_visible(state.id))
                {
                    if let Some(callback) = FIRST_PAINT_CALLBACK.get() {
                        FIRST_PAINT.call_once(*callback);
                    }
                }
            }
            schedule_poll(&state);
        }
        Ok(())
    }));
    // Both positive answers lift the cover. Only the startup probe marks
    // ordinary web pages with 1, so a blank or extension page cannot count.
    let probe = if !FIRST_PAINT.is_completed() && FIRST_PAINT_CALLBACK.get().is_some() {
        windows_core::w!("performance.getEntriesByName('first-contentful-paint').length > 0 && ((location.protocol === 'https:' || location.protocol === 'http:') ? 1 : true)")
    } else {
        windows_core::w!("performance.getEntriesByName('first-contentful-paint').length > 0")
    };
    // SAFETY: a fixed expression on the live controller's STA. No page data
    // is passed into the expression or returned to the observer.
    let sent = unsafe { state.core.ExecuteScript(probe, &callback) };
    if sent.is_err() {
        state.finish();
    }
}

fn schedule_poll(state: &Rc<State>) {
    if state.finished.get() {
        return;
    }
    let next: Weak<State> = Rc::downgrade(state);
    let poll = schedule_browser_timeout(POLL_INTERVAL, move || {
        if let Some(state) = next.upgrade() {
            ask(&state);
        }
    });
    match poll {
        Some(poll) => *state.poll.borrow_mut() = Some(poll),
        None => state.finish(),
    }
}
