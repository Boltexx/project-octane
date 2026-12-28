//! Renderer memory per page, for the rule that puts heavy hidden pages to
//! sleep. One asynchronous query per profile, only when the shell asks.

use std::cell::RefCell;
use std::collections::HashMap;
use std::time::{Duration, Instant};

use webview2_com::GetProcessExtendedInfosCompletedHandler;
use webview2_com::Microsoft::Web::WebView2::Win32::{
    ICoreWebView2, ICoreWebView2Environment, ICoreWebView2Environment13, ICoreWebView2Environment8,
    ICoreWebView2FrameInfo, ICoreWebView2FrameInfo2, ICoreWebView2ProcessExtendedInfoCollection,
    ICoreWebView2_2, ICoreWebView2_20, COREWEBVIEW2_PROCESS_KIND_GPU,
    COREWEBVIEW2_PROCESS_KIND_RENDERER,
};
use webview2_com::Microsoft::Web::WebView2::Win32::{
    COREWEBVIEW2_PROCESS_KIND_BROWSER, COREWEBVIEW2_PROCESS_KIND_PPAPI_BROKER,
    COREWEBVIEW2_PROCESS_KIND_PPAPI_PLUGIN, COREWEBVIEW2_PROCESS_KIND_SANDBOX_HELPER,
    COREWEBVIEW2_PROCESS_KIND_UTILITY,
};
use windows::Win32::Foundation::CloseHandle;
use windows::Win32::System::ProcessStatus::{
    GetProcessMemoryInfo, PROCESS_MEMORY_COUNTERS, PROCESS_MEMORY_COUNTERS_EX,
};
use windows::Win32::System::Threading::{OpenProcess, PROCESS_QUERY_LIMITED_INFORMATION};
use windows_core::Interface;
use wry::WebViewExtWindows;
use zephium_core::ids::ItemId;

thread_local! {
    // Environments whose GPU process ended and has not been listed again.
    // Asking one of them for its processes' frames while the GPU process
    // restarts can fault inside WebView2 and take the browser down.
    static GPU_RESTARTING: RefCell<HashMap<usize, Instant>> = RefCell::new(HashMap::new());
}
// A restart takes a fraction of a second. After repeated crashes WebView2
// may stop starting a GPU process at all, so the wait is bounded.
const GPU_RESTART_WAIT: Duration = Duration::from_secs(10);

const PROCESS_LIMIT: u32 = 1_024;
const FRAME_LIMIT: usize = 4_096;
const FRAME_DEPTH_LIMIT: usize = 64;

/// The view's main-frame id, as the process query names frames. Zero until
/// the view's first navigation has started loading content.
pub(crate) fn main_frame_id(view: &wry::WebView) -> Option<u32> {
    let core = view.webview().cast::<ICoreWebView2_20>().ok()?;
    let mut id = 0_u32;
    // SAFETY: a live core on its UI thread and an initialized out value.
    unsafe { core.FrameId(&mut id) }.ok()?;
    (id != 0).then_some(id)
}

/// Each renderer process of `environment`, as its private bytes and the
/// main frames of the pages whose frames it hosts. False when this runtime
/// cannot say which process hosts which frame.
pub(crate) fn sample_renderers(
    environment: &ICoreWebView2Environment,
    done: impl FnOnce(Vec<(u64, Vec<u32>)>) + 'static,
) -> bool {
    query(environment, move |infos| {
        let mut renderers = Vec::new();
        visit(infos, None, |row, pages| {
            if let Some(bytes) = private_bytes(row.pid) {
                renderers.push((bytes, pages));
            }
        });
        done(renderers);
    })
}

/// One bounded, asynchronous task-manager snapshot. Raw frame URLs never
/// leave this module, and a missing frame never becomes an inferred tab.
pub(crate) fn sample_processes(
    environment: &ICoreWebView2Environment,
    frames: HashMap<u32, Option<ItemId>>,
    send: std::sync::mpsc::Sender<Vec<crate::ProcessAttribution>>,
) {
    query(environment, move |infos| {
        let mut result = Vec::new();
        visit(infos, Some(&frames), |row, _| result.push(row));
        let _ = send.send(result);
    });
}

fn query(
    environment: &ICoreWebView2Environment,
    done: impl FnOnce(Option<&ICoreWebView2ProcessExtendedInfoCollection>) + 'static,
) -> bool {
    if let Some(identity) = identity(environment) {
        let exited = GPU_RESTARTING.with(|restarting| restarting.borrow().get(&identity).copied());
        if let Some(exited) = exited {
            if exited.elapsed() < GPU_RESTART_WAIT && !gpu_listed(environment) {
                return false;
            }
            GPU_RESTARTING.with(|restarting| restarting.borrow_mut().remove(&identity));
        }
    }
    let Ok(environment) = environment.cast::<ICoreWebView2Environment13>() else {
        return false;
    };
    let handler =
        GetProcessExtendedInfosCompletedHandler::create(Box::new(move |result, infos| {
            done(if result.is_ok() { infos.as_ref() } else { None });
            Ok(())
        }));
    // SAFETY: the environment's own UI thread; the handler owns its state.
    unsafe { environment.GetProcessExtendedInfos(&handler) }.is_ok()
}

/// Notes that `core`'s environment lost its GPU process; it is not sampled
/// again until a GPU process is listed for it, or the wait runs out.
pub(crate) fn gpu_process_exited(core: &ICoreWebView2) {
    // SAFETY: the sender's live core on its UI thread.
    let environment = core
        .cast::<ICoreWebView2_2>()
        .and_then(|core| unsafe { core.Environment() });
    if let Some(identity) = environment.ok().as_ref().and_then(identity) {
        GPU_RESTARTING.with(|restarting| restarting.borrow_mut().insert(identity, Instant::now()));
    }
}

/// The environment's COM identity, the same whichever interface names it.
fn identity(environment: &ICoreWebView2Environment) -> Option<usize> {
    let unknown = environment.cast::<windows_core::IUnknown>().ok()?;
    Some(unknown.as_raw() as usize)
}

/// Whether the environment lists a GPU process now. The plain process list
/// carries no frames and stays safe to read while one restarts.
fn gpu_listed(environment: &ICoreWebView2Environment) -> bool {
    let Ok(environment) = environment.cast::<ICoreWebView2Environment8>() else {
        return false;
    };
    // SAFETY: a synchronous, read-only query on the environment's UI thread.
    let Ok(infos) = (unsafe { environment.GetProcessInfos() }) else {
        return false;
    };
    let mut count = 0_u32;
    if unsafe { infos.Count(&mut count) }.is_err() {
        return false;
    }
    (0..count.min(PROCESS_LIMIT)).any(|index| {
        let mut kind = Default::default();
        // SAFETY: index is below the collection's own count.
        unsafe { infos.GetValueAtIndex(index) }
            .and_then(|info| unsafe { info.Kind(&mut kind) })
            .is_ok()
            && kind == COREWEBVIEW2_PROCESS_KIND_GPU
    })
}

fn visit(
    infos: Option<&ICoreWebView2ProcessExtendedInfoCollection>,
    known: Option<&HashMap<u32, Option<ItemId>>>,
    mut emit: impl FnMut(crate::ProcessAttribution, Vec<u32>),
) {
    let Some(infos) = infos else { return };
    let mut count = 0;
    // SAFETY: collection and its process entries are live on their UI thread.
    if unsafe { infos.Count(&mut count) }.is_err() {
        return;
    }
    for index in 0..count.min(PROCESS_LIMIT) {
        // SAFETY: index is bounded by the reported count.
        let Ok(info) = (unsafe { infos.GetValueAtIndex(index) }) else {
            continue;
        };
        let Ok(process) = (unsafe { info.ProcessInfo() }) else {
            continue;
        };
        let (mut kind, mut pid) = (Default::default(), 0_i32);
        if unsafe { process.Kind(&mut kind) }.is_err()
            || unsafe { process.ProcessId(&mut pid) }.is_err()
            || pid <= 0
        {
            continue;
        }
        let mut row = crate::ProcessAttribution {
            pid: pid as u32,
            role: "renderer",
            tab: None,
            extension: None,
        };
        if kind != COREWEBVIEW2_PROCESS_KIND_RENDERER {
            if known.is_none() {
                continue;
            }
            row.role = match kind {
                COREWEBVIEW2_PROCESS_KIND_BROWSER => "browser",
                COREWEBVIEW2_PROCESS_KIND_GPU => "gpu",
                COREWEBVIEW2_PROCESS_KIND_UTILITY => "utility",
                COREWEBVIEW2_PROCESS_KIND_SANDBOX_HELPER => "sandbox_helper",
                COREWEBVIEW2_PROCESS_KIND_PPAPI_BROKER => "ppapi_broker",
                COREWEBVIEW2_PROCESS_KIND_PPAPI_PLUGIN => "ppapi",
                _ => continue,
            };
            emit(row, Vec::new());
            continue;
        }
        let mut pages = Vec::new();
        let mut complete = false;
        let mut extension = None;
        let mut extensions_only = true;
        // The iterator borrows its collection. Retain both until the walk ends.
        // SAFETY: all COM calls stay on the owning UI thread.
        if let Ok(frames) = unsafe { info.AssociatedFrameInfos() } {
            if let Ok(iterator) = unsafe { frames.GetIterator() } {
                let mut more = windows_core::BOOL::default();
                for _ in 0..FRAME_LIMIT {
                    if unsafe { iterator.HasCurrent(&mut more) }.is_err() {
                        break;
                    }
                    if !more.as_bool() {
                        complete = true;
                        break;
                    }
                    let Ok(frame) = (unsafe { iterator.GetCurrent() }) else {
                        break;
                    };
                    let Some(page) = page_of(frame.clone()) else {
                        break;
                    };
                    pages.push(page);
                    if let Some(known) = known {
                        if known.contains_key(&page) {
                            extensions_only = false;
                        } else if extensions_only {
                            let mut value = windows_core::PWSTR::null();
                            let source = unsafe { frame.Source(&mut value) }
                                .ok()
                                .and_then(|_| super::take_pwstr_bounded(value, 4096, 16384));
                            match source.as_deref().and_then(extension_id) {
                                Some(id) if extension.as_deref().is_none_or(|old| old == id) => {
                                    extension = Some(id.to_owned())
                                }
                                _ => extensions_only = false,
                            }
                        }
                    }
                    if unsafe { iterator.MoveNext(&mut more) }.is_err() {
                        break;
                    }
                }
            }
        }
        if !complete {
            pages.clear();
        }
        if let Some(known) = known {
            classify(
                &mut row,
                known,
                &pages,
                extension.filter(|_| extensions_only),
            );
        }
        emit(row, pages);
    }
}

fn extension_id(source: &str) -> Option<&str> {
    let (id, _) = source
        .strip_prefix("chrome-extension://")?
        .split_once('/')?;
    (id.len() == 32 && id.bytes().all(|c| (b'a'..=b'p').contains(&c))).then_some(id)
}

fn classify(
    row: &mut crate::ProcessAttribution,
    known: &HashMap<u32, Option<ItemId>>,
    pages: &[u32],
    extension: Option<String>,
) {
    let Some(first) = pages.first() else { return };
    if extension.is_some() {
        row.role = "extension";
        row.extension = extension;
    } else if pages.iter().any(|page| page != first) {
        row.role = "shared";
    } else {
        row.tab = known.get(first).copied().flatten();
    }
}

/// The main frame a frame belongs to, by walking its parents.
fn page_of(frame: ICoreWebView2FrameInfo) -> Option<u32> {
    let mut frame = frame.cast::<ICoreWebView2FrameInfo2>().ok()?;
    for _ in 0..FRAME_DEPTH_LIMIT {
        // SAFETY: a live frame snapshot. The root has no parent.
        match unsafe { frame.ParentFrameInfo() } {
            Ok(parent) => frame = parent.cast::<ICoreWebView2FrameInfo2>().ok()?,
            Err(_) => {
                let mut id = 0_u32;
                unsafe { frame.FrameId(&mut id) }.ok()?;
                return (id != 0).then_some(id);
            }
        }
    }
    None
}

/// Private commit: what the process holds of its own, paged in or not. The
/// working set would understate a hidden page, whose view WebView2 is asked
/// to keep small.
fn private_bytes(pid: u32) -> Option<u64> {
    // SAFETY: limited query rights only, no memory reads; the handle is
    // closed on every path.
    unsafe {
        let process = OpenProcess(PROCESS_QUERY_LIMITED_INFORMATION, false, pid).ok()?;
        let mut counters = PROCESS_MEMORY_COUNTERS_EX {
            cb: std::mem::size_of::<PROCESS_MEMORY_COUNTERS_EX>() as u32,
            ..Default::default()
        };
        let read = GetProcessMemoryInfo(
            process,
            (&mut counters as *mut PROCESS_MEMORY_COUNTERS_EX).cast::<PROCESS_MEMORY_COUNTERS>(),
            counters.cb,
        );
        let _ = CloseHandle(process);
        read.ok()?;
        Some(counters.PrivateUsage as u64)
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    #[ignore = "requires installed WebView2, uses a disposable profile and hidden inline page"]
    fn live_renderer_is_attributed_to_its_main_frame() {
        use raw_window_handle::{
            HandleError, HasWindowHandle, RawWindowHandle, Win32WindowHandle, WindowHandle,
        };
        use std::num::NonZeroIsize;
        use std::os::windows::io::{FromRawHandle, OwnedHandle};
        use std::sync::mpsc;
        use windows::Win32::Foundation::{HWND, WAIT_OBJECT_0};
        use windows::Win32::System::Com::{
            CoInitializeEx, CoUninitialize, COINIT_APARTMENTTHREADED,
        };
        use windows::Win32::System::Threading::{WaitForSingleObject, PROCESS_SYNCHRONIZE};
        use windows::Win32::UI::WindowsAndMessaging::*;

        struct Host(HWND);
        impl HasWindowHandle for Host {
            fn window_handle(&self) -> Result<WindowHandle<'_>, HandleError> {
                let hwnd = NonZeroIsize::new(self.0 .0 as isize).ok_or(HandleError::Unavailable)?;
                // SAFETY: the owner keeps the hidden HWND alive through the borrow.
                Ok(unsafe {
                    WindowHandle::borrow_raw(RawWindowHandle::Win32(Win32WindowHandle::new(hwnd)))
                })
            }
        }
        impl Drop for Host {
            fn drop(&mut self) {
                // SAFETY: this test owns the window and initialized this STA.
                unsafe {
                    let _ = DestroyWindow(self.0);
                    CoUninitialize();
                }
            }
        }
        fn pump_until<T>(mut poll: impl FnMut() -> Option<T>) -> T {
            let deadline = Instant::now() + Duration::from_secs(20);
            loop {
                if let Some(result) = poll() {
                    return result;
                }
                assert!(Instant::now() < deadline, "WebView2 fixture timed out");
                // SAFETY: service WebView2 callbacks only on the owning STA.
                unsafe {
                    let mut msg = MSG::default();
                    if PeekMessageW(&mut msg, None, 0, 0, PM_REMOVE).as_bool() {
                        let _ = TranslateMessage(&msg);
                        DispatchMessageW(&msg);
                    } else {
                        MsgWaitForMultipleObjectsEx(None, 10, QS_ALLINPUT, MWMO_INPUTAVAILABLE);
                    }
                }
            }
        }

        assert!(std::env::var_os("WEBVIEW2_USER_DATA_FOLDER").is_none());
        let profile = tempfile::tempdir().unwrap();
        // SAFETY: built-in class, no parent, no WS_VISIBLE or activation.
        let host = unsafe {
            CoInitializeEx(None, COINIT_APARTMENTTHREADED).ok().unwrap();
            Host(
                CreateWindowExW(
                    WS_EX_TOOLWINDOW,
                    windows::core::w!("STATIC"),
                    windows::core::w!("Octane attribution test"),
                    WS_OVERLAPPEDWINDOW,
                    0,
                    0,
                    640,
                    480,
                    None,
                    None,
                    None,
                    None,
                )
                .unwrap(),
            )
        };
        let mut context = wry::WebContext::new(Some(profile.path().to_owned()));
        let (loaded, ready) = mpsc::channel();
        let view = wry::WebViewBuilder::new_with_web_context(&mut context)
            .with_visible(false)
            .with_focused(false)
            .with_html("<!doctype html><title>Attribution</title><p>Local fixture</p>")
            .with_on_page_load_handler(move |event, _| {
                if matches!(event, wry::PageLoadEvent::Finished) {
                    let _ = loaded.send(());
                }
            })
            .build_as_child(&host)
            .unwrap();
        pump_until(|| ready.try_recv().ok());
        let frame = main_frame_id(&view).expect("a loaded page must have a main frame");
        let tab = ItemId::generate();
        let mut browser = 0;
        // SAFETY: the test owns this live WebView2 instance on its STA.
        unsafe { view.webview().BrowserProcessId(&mut browser) }.unwrap();
        let process = unsafe { OpenProcess(PROCESS_SYNCHRONIZE, false, browser) }.unwrap();
        let _owned = unsafe { OwnedHandle::from_raw_handle(process.0) };
        let (send, receive) = mpsc::channel();
        sample_processes(
            &view.environment(),
            HashMap::from([(frame, Some(tab))]),
            send,
        );
        let rows = pump_until(|| match receive.try_recv() {
            Ok(rows) => Some(rows),
            Err(mpsc::TryRecvError::Empty) => None,
            Err(mpsc::TryRecvError::Disconnected) => panic!("WebView2 rejected the sample"),
        });
        let live_renderer = rows.iter().any(|row| {
            row.role == "renderer"
                && row.tab == Some(tab)
                && row.pid != browser
                && row.extension.is_none()
                && private_bytes(row.pid).is_some_and(|bytes| bytes > 0)
        });
        drop(view);
        drop(context);
        pump_until(|| (unsafe { WaitForSingleObject(process, 0) } == WAIT_OBJECT_0).then_some(()));
        profile.close().unwrap();
        assert!(
            live_renderer,
            "no live renderer for frame {frame}: {rows:?}"
        );
        assert!(rows
            .iter()
            .any(|row| row.role == "browser" && row.pid == browser && row.tab.is_none()));
    }

    #[test]
    fn only_unambiguous_renderers_are_attached_to_a_tab() {
        let id = ItemId::from(42);
        let known = HashMap::from([(1, Some(id)), (2, None)]);
        for (pages, role, owner) in [
            (vec![1, 1], "renderer", Some(id)),
            (vec![2], "renderer", None),
            (vec![3], "renderer", None),
            (vec![], "renderer", None),
            (vec![1, 3], "shared", None),
        ] {
            let mut row = crate::ProcessAttribution {
                pid: 123,
                role: "renderer",
                tab: None,
                extension: None,
            };
            classify(&mut row, &known, &pages, None);
            assert_eq!((row.role, row.tab), (role, owner));
        }
    }

    #[test]
    fn extension_metadata_contains_only_a_valid_identifier() {
        let id = "abcdefghijklmnopabcdefghijklmnop";
        assert_eq!(
            extension_id(&format!("chrome-extension://{id}/secret?q=1")),
            Some(id)
        );
        for url in [
            format!("https://example.test/chrome-extension://{id}/"),
            format!("chrome-extension://{id}@example.test/"),
            "chrome-extension://x/".into(),
        ] {
            assert_eq!(extension_id(&url), None);
        }
    }
}
