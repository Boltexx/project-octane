//! Sites a person let open new tabs without a click. WebView2 says whether a
//! request came from a click; WebKit is kept from asking at all unless the
//! view's committed site is allowed, so every request it makes while that
//! gate is open is checked against the committed site here.

use std::cell::RefCell;
use std::collections::HashSet;
use std::rc::Rc;

use zephium_core::ids::{ItemId, ProfileId};
use zephium_core::permissions::PageOrigin;
use zephium_core::ports::store::MAX_POPUP_SITES;

use super::EngineHost;
use crate::navigation_epoch::NavigationEpoch;

#[derive(Default)]
pub(super) struct PopupSites(RefCell<HashSet<PageOrigin>>);

impl PopupSites {
    fn allows(&self, url: &str) -> bool {
        let Some(origin) = url::Url::parse(url)
            .ok()
            .and_then(|url| PageOrigin::from_url(&url).ok())
        else {
            return false;
        };
        self.0
            .try_borrow()
            .is_ok_and(|sites| sites.contains(&origin))
    }

    fn replace(&self, origins: Vec<PageOrigin>) {
        if let Ok(mut sites) = self.0.try_borrow_mut() {
            *sites = origins.into_iter().take(MAX_POPUP_SITES).collect();
        }
    }
}

/// A one-shot record of trusted input from a page. It bridges WebView engines
/// that lose native user activation during asynchronous popup handoffs.
#[derive(Clone, Default)]
pub(super) struct PopupUserActivation(std::sync::Arc<std::sync::Mutex<Option<TrustedInput>>>);

struct TrustedInput {
    origin: PageOrigin,
    document: NavigationEpoch,
    at: std::time::Instant,
}

impl PopupUserActivation {
    const LIFETIME: std::time::Duration = std::time::Duration::from_secs(5);

    #[cfg(target_os = "windows")]
    pub(super) fn record(&self, source: &str, document: Option<NavigationEpoch>) {
        let origin = url::Url::parse(source)
            .ok()
            .and_then(|url| PageOrigin::from_url(&url).ok());
        let Ok(mut pending) = self.0.lock() else {
            return;
        };
        *pending = origin.zip(document).map(|(origin, document)| TrustedInput {
            origin,
            document,
            at: std::time::Instant::now(),
        });
    }

    fn consume_for(&self, committed: Option<&str>, document: Option<NavigationEpoch>) -> bool {
        let Ok(mut pending) = self.0.lock() else {
            return false;
        };
        let Some(input) = pending.take() else {
            return false;
        };
        let current_origin = committed
            .and_then(|url| url::Url::parse(url).ok())
            .and_then(|url| PageOrigin::from_url(&url).ok());
        current_origin.is_some_and(|origin| {
            Some(input.document) == document
                && origin == input.origin
                && input.at.elapsed() <= Self::LIFETIME
        })
    }
}

/// Installs before page scripts. The native Event.isTrusted getter and event
/// registration method are captured before site JavaScript can replace them.
#[cfg(target_os = "windows")]
pub(super) fn trusted_input_script(token: &str) -> String {
    let token = serde_json::to_string(token).unwrap_or_else(|_| String::from("\"\""));
    include_str!("popup_input.js").replace("__TOKEN__", &token)
}
/// One view's share of its profile's list. On macOS it also reads whether
/// WebKit's automatic-window gate is open on the view, from WebKit itself:
/// a native popup shares its opener's preferences, so a cached flag could be
/// stale.
pub(super) struct ViewPopupPolicy {
    sites: Rc<PopupSites>,
    activation: PopupUserActivation,
    #[cfg(target_os = "macos")]
    webview: RefCell<Option<objc2::rc::Weak<objc2_web_kit::WKWebView>>>,
}

impl ViewPopupPolicy {
    pub(super) fn new(sites: Rc<PopupSites>, activation: PopupUserActivation) -> Self {
        Self {
            sites,
            activation,
            #[cfg(target_os = "macos")]
            webview: RefCell::new(None),
        }
    }

    #[cfg(target_os = "windows")]
    pub(super) fn activation(&self) -> PopupUserActivation {
        self.activation.clone()
    }

    #[cfg(target_os = "macos")]
    pub(super) fn bind(&self, view: &wry::WebView) {
        let native = crate::platform::macos::native_webview(view);
        if let Ok(mut slot) = self.webview.try_borrow_mut() {
            *slot = Some(objc2::rc::Weak::from_retained(&native));
        }
    }

    /// Whether a new-tab request may open as though it came from a click.
    pub(super) fn admits(
        &self,
        user_initiated: bool,
        committed: Option<&str>,
        document: Option<NavigationEpoch>,
    ) -> bool {
        let recent_trusted_input = self.activation.consume_for(committed, document);
        admits(
            user_initiated,
            committed.is_some_and(|url| self.sites.allows(url)),
            self.automatic(),
        ) || recent_trusted_input
    }

    #[cfg(target_os = "macos")]
    fn automatic(&self) -> bool {
        // Unknown counts as open, so WebKit's word is not taken for a click.
        self.webview
            .try_borrow()
            .ok()
            .and_then(|slot| slot.as_ref()?.load())
            .is_none_or(|view| unsafe {
                view.configuration()
                    .preferences()
                    .javaScriptCanOpenWindowsAutomatically()
            })
    }
    #[cfg(not(target_os = "macos"))]
    fn automatic(&self) -> bool {
        false
    }
}

/// While WebKit's automatic gate is open it reports every request as a
/// click, so only an allowed site or a recent trusted input is believed then.
fn admits(user_initiated: bool, site_allowed: bool, automatic: bool) -> bool {
    site_allowed || (user_initiated && !automatic)
}
impl EngineHost {
    pub(crate) fn set_popup_sites(&mut self, profile: ProfileId, origins: Vec<PageOrigin>) {
        if self.erasure_tombstones.contains(&profile) {
            return;
        }
        self.popup_sites
            .entry(profile)
            .or_default()
            .replace(origins);
        #[cfg(target_os = "macos")]
        {
            let items: Vec<ItemId> = self
                .views
                .keys()
                .copied()
                .filter(|item| {
                    self.partitions
                        .get(item)
                        .is_some_and(|partition| partition.profile() == profile)
                })
                .collect();
            for item in items {
                self.apply_popup_policy(item);
            }
        }
    }

    pub(super) fn popup_sites_for(&mut self, profile: ProfileId) -> Rc<PopupSites> {
        self.popup_sites.entry(profile).or_default().clone()
    }

    /// Opens WebKit's automatic-window gate only while the view shows an
    /// allowed site.
    #[cfg(target_os = "macos")]
    pub(super) fn apply_popup_policy(&self, item: ItemId) {
        let Some(view) = self.views.get(&item) else {
            return;
        };
        let allowed = view
            .navigation
            .committed_snapshot()
            .is_some_and(|(_, url)| view.popup_policy.sites.allows(&url));
        // SAFETY: the host owns this live WKWebView on the main thread; the
        // configuration copy shares the view's WKPreferences.
        unsafe {
            crate::platform::macos::native_webview(&view.view)
                .configuration()
                .preferences()
                .setJavaScriptCanOpenWindowsAutomatically(allowed);
        }
    }
    #[cfg(not(target_os = "macos"))]
    pub(super) fn apply_popup_policy(&self, _item: ItemId) {}
}

#[cfg(test)]
mod tests {
    use super::*;

    fn sites(origins: &[&str]) -> Rc<PopupSites> {
        let sites = Rc::new(PopupSites::default());
        sites.replace(
            origins
                .iter()
                .map(|origin| PageOrigin::parse_exact(origin).unwrap())
                .collect(),
        );
        sites
    }

    #[test]
    #[cfg(target_os = "windows")]
    fn delayed_popup_input_is_one_shot_and_bound_to_the_committed_document() {
        let tracker = crate::navigation_epoch::NavigationEpochTracker::new();
        let url = "https://login.example/start";
        let document = Some(tracker.begin(url).unwrap());
        let activation = PopupUserActivation::default();
        let policy = ViewPopupPolicy::new(sites(&[]), activation.clone());
        activation.record(url, document);
        assert!(policy.admits(false, Some(url), document));
        assert!(!policy.admits(false, Some(url), document));

        activation.record(url, document);
        assert!(!policy.admits(false, Some("https://other.example/"), document));
        activation.record(url, document);
        let next = Some(tracker.begin(url).unwrap());
        assert_ne!(document, next);
        assert!(!policy.admits(false, Some(url), next));
        activation.record(url, next);
        activation.0.lock().unwrap().as_mut().unwrap().at -= PopupUserActivation::LIFETIME;
        assert!(!policy.admits(false, Some(url), next));
        activation.record(url, next);
        assert!(policy.admits(true, Some(url), next));
        assert!(!policy.admits(false, Some(url), next));
    }

    #[test]
    fn an_allowed_site_needs_no_click() {
        let policy = ViewPopupPolicy::new(
            sites(&["https://mail.example"]),
            PopupUserActivation::default(),
        );
        assert_eq!(
            policy.admits(true, Some("https://news.example/story"), None),
            cfg!(not(target_os = "macos"))
        );
        assert!(!policy.admits(false, Some("https://news.example/story"), None));
        assert!(policy.admits(false, Some("https://mail.example/inbox?id=4"), None));
        assert!(!policy.admits(false, Some("http://mail.example/"), None));
        assert!(!policy.admits(false, Some("https://sub.mail.example/"), None));
        assert!(!policy.admits(false, None, None));
    }

    #[test]
    fn while_webkit_asks_without_a_click_only_the_allowed_document_is_believed() {
        assert!(admits(true, true, true));
        assert!(!admits(true, false, true));
        assert!(admits(true, false, false));
        assert!(!admits(false, false, false));
    }

    #[test]
    fn the_list_is_bounded_and_replaced_whole() {
        let list = sites(&["https://a.example", "https://b.example"]);
        list.replace(vec![PageOrigin::parse_exact("https://c.example").unwrap()]);
        assert!(!list.allows("https://a.example/"));
        assert!(list.allows("https://c.example/"));
        list.replace(
            (0..MAX_POPUP_SITES + 5)
                .map(|index| PageOrigin::parse_exact(&format!("https://s{index}.example")).unwrap())
                .collect(),
        );
        assert_eq!(list.0.borrow().len(), MAX_POPUP_SITES);
    }
}
