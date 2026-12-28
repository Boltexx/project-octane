//! Windows file associations never navigate the browser or a Tauri WebView.
//! Each preview gets an InPrivate WebView2 with no IPC, a fresh data folder,
//! and a closed resource policy serving one already-read file from memory.

use std::{
    cell::RefCell, collections::HashMap, fs::OpenOptions, io::Read,
    os::windows::fs::OpenOptionsExt, path::Path,
};
use windows::core::{w, HSTRING, PWSTR};
use windows::Win32::Storage::FileSystem::{
    GetDriveTypeW, FILE_FLAG_OPEN_REPARSE_POINT, FILE_SHARE_READ,
};
use windows::Win32::UI::Shell::SHCreateMemStream;
use wry::WebViewExtWindows;

thread_local! {
    static PREVIEWS: RefCell<HashMap<String, (wry::WebView, tempfile::TempDir)>> = RefCell::default();
}

#[derive(Clone, Copy, PartialEq, Eq, Debug)]
enum Kind {
    Html,
    Pdf,
}

impl Kind {
    fn parse(path: &str) -> Option<Self> {
        // No relative paths, devices, UNC, ADS, directory traversal, or
        // Win32-normalized aliases. Check syntax before any filesystem call.
        if !matches!(path.as_bytes(), [drive, b':', b'\\', ..] if drive.is_ascii_alphabetic())
            || path.len() > 32767
            || path.chars().any(char::is_control)
            || path[3..].contains([':', '/', '"', '*', '?', '<', '>', '|'])
        {
            return None;
        }
        for part in path[3..].split('\\') {
            if part.is_empty() || part.ends_with(['.', ' ']) {
                return None;
            }
            let stem = part.split('.').next()?.trim_end().to_ascii_uppercase();
            if matches!(
                stem.as_str(),
                "AUX" | "CON" | "NUL" | "PRN" | "CONIN$" | "CONOUT$"
            ) || ["COM", "LPT"].iter().any(|prefix| {
                stem.strip_prefix(prefix)
                    .is_some_and(|n| n.chars().count() == 1 && n.chars().all(char::is_numeric))
            }) {
                return None;
            }
        }
        match Path::new(path)
            .extension()?
            .to_str()?
            .to_ascii_lowercase()
            .as_str()
        {
            "htm" | "html" => Some(Self::Html),
            "pdf" => Some(Self::Pdf),
            _ => None,
        }
    }

    fn url(self) -> &'static str {
        match self {
            Self::Html => "http://octane-document.localhost/preview.html",
            Self::Pdf => "http://octane-document.localhost/preview.pdf",
        }
    }

    fn headers(self, size: usize) -> String {
        let content = match self {
            Self::Html => "text/html\r\nContent-Security-Policy: sandbox; default-src 'none'; style-src 'unsafe-inline'; img-src data:; base-uri 'none'; form-action 'none'; frame-ancestors 'none'",
            Self::Pdf => "application/pdf",
        };
        format!("Content-Type: {content}\r\nContent-Length: {size}\r\nContent-Disposition: inline\r\nCache-Control: no-store\r\nX-Content-Type-Options: nosniff\r\nReferrer-Policy: no-referrer\r\nX-DNS-Prefetch-Control: off")
    }
}

struct Document {
    kind: Kind,
    bytes: Vec<u8>,
}

fn read(path: &str) -> Option<Document> {
    let kind = Kind::parse(path)?;
    let root = HSTRING::from(&path[..3]);
    // SAFETY: root is a NUL-terminated drive root, alive throughout this call.
    if !matches!(unsafe { GetDriveTypeW(&root) }, 2 | 3) {
        return None;
    }
    let path = Path::new(path);
    let _parents = crate::platform::imp::open_directory_chain(path.parent()?).ok()?;
    let file = OpenOptions::new()
        .read(true)
        .share_mode(FILE_SHARE_READ.0)
        .custom_flags(FILE_FLAG_OPEN_REPARSE_POINT.0)
        .open(path)
        .ok()?;
    crate::platform::imp::validate_open_file(&file, path).ok()?;
    let limit = match kind {
        Kind::Html => 8 << 20,
        Kind::Pdf => 32 << 20,
    };
    let length = file.metadata().ok()?.len();
    if length > limit {
        return None;
    }
    let mut bytes = Vec::with_capacity(length as usize);
    file.take(limit + 1).read_to_end(&mut bytes).ok()?;
    if bytes.len() as u64 != length || (kind == Kind::Pdf && !bytes.starts_with(b"%PDF-")) {
        return None;
    }
    Some(Document { kind, bytes })
}

pub(super) fn open(app: &tauri::AppHandle, argument: String) {
    let app = app.clone();
    tauri::async_runtime::spawn_blocking(move || {
        let Some(document) = read(&argument) else {
            refused();
            return;
        };
        let owner = app.clone();
        let _ = app.run_on_main_thread(move || {
            if !super::shutdown_started(&owner) && !show(&owner, document) {
                tauri::async_runtime::spawn_blocking(refused);
            }
        });
    });
}

fn refused() {
    rfd::MessageDialog::new().set_title("Octane Browser")
        .set_description("Cannot preview this document safely. Choose a local HTML file up to 8 MB or a PDF up to 32 MB.")
        .set_level(rfd::MessageLevel::Warning).show();
}

fn show(app: &tauri::AppHandle, document: Document) -> bool {
    if PREVIEWS.with(|views| views.borrow().len() >= 4) {
        return false;
    }
    let Ok(data) = tempfile::Builder::new().prefix("octane-view-").tempdir() else {
        return false;
    };
    let label = data
        .path()
        .file_name()
        .unwrap_or_default()
        .to_string_lossy()
        .into_owned();
    let title = match document.kind {
        Kind::Html => "Local HTML preview — Octane Browser",
        Kind::Pdf => "Local PDF — Octane Browser",
    };
    let Ok(window) = tauri::WindowBuilder::new(app, &label)
        .visible(false)
        .title(title)
        .inner_size(1024.0, 768.0)
        .build()
    else {
        return false;
    };
    let mut context = wry::WebContext::new(Some(data.path().into()));
    let Ok(view) = builder(&mut context, document.kind).build(&window) else {
        let _ = window.destroy();
        return false;
    };
    if serve(&view, document).is_err() {
        drop(view);
        let _ = window.destroy();
        return false;
    }
    PREVIEWS.with(|views| views.borrow_mut().insert(label.clone(), (view, data)));
    window.on_window_event(move |event| {
        if matches!(event, tauri::WindowEvent::Destroyed) {
            PREVIEWS.with(|views| views.borrow_mut().remove(&label));
        }
    });
    let _ = window.show();
    let _ = window.set_focus();
    true
}

fn builder(context: &mut wry::WebContext, kind: Kind) -> wry::WebViewBuilder<'_> {
    wry::WebViewBuilder::new_with_web_context(context)
        // The native parent remains hidden until its network policy is in
        // place. WebView2 rejects MoveFocus on a hidden parent.
        .with_focused(false)
        .with_incognito(true)
        .with_devtools(false)
        .with_javascript_disabled()
        .with_general_autofill_enabled(false)
        .with_navigation_handler(move |url| url == kind.url())
        .with_new_window_req_handler(|_, _| wry::NewWindowResponse::Deny)
        .with_permission_handler(|_| wry::PermissionResponse::Deny)
        .with_download_policy(wry::DownloadPolicy::DenyWithoutMetadata)
}

fn serve(view: &wry::WebView, document: Document) -> windows::core::Result<()> {
    use webview2_com::Microsoft::Web::WebView2::Win32::COREWEBVIEW2_WEB_RESOURCE_CONTEXT_ALL;
    let core = view.webview();
    let environment = view.environment();
    let url = document.kind.url();
    let headers = HSTRING::from(document.kind.headers(document.bytes.len()));
    // SAFETY: live STA-owned WebView2 objects. Register the deny-by-default
    // filter before navigating. No request URI is ever turned into a path.
    unsafe {
        let settings = core.Settings()?;
        settings.SetAreDefaultContextMenusEnabled(false)?;
        settings.SetIsWebMessageEnabled(false)?;
        settings.SetAreHostObjectsAllowed(false)?;
        let blocked = environment.CreateWebResourceResponse(
            None,
            403,
            w!("Forbidden"),
            w!("Content-Length: 0"),
        )?;
        let handler =
            webview2_com::WebResourceRequestedEventHandler::create(Box::new(move |_, args| {
                let Some(args) = args else {
                    return Ok(());
                };
                args.SetResponse(&blocked)?;
                let request = args.Request()?;
                let mut uri = PWSTR::null();
                request.Uri(&mut uri)?;
                if webview2_com::take_pwstr(uri) != url {
                    return Ok(());
                }
                let mut method = PWSTR::null();
                request.Method(&mut method)?;
                if webview2_com::take_pwstr(method) != "GET" {
                    return Ok(());
                }
                let Some(stream) = SHCreateMemStream(Some(&document.bytes)) else {
                    return Ok(());
                };
                let response =
                    environment.CreateWebResourceResponse(&stream, 200, w!("OK"), &headers)?;
                args.SetResponse(&response)
            }));
        core.AddWebResourceRequestedFilter(w!("*"), COREWEBVIEW2_WEB_RESOURCE_CONTEXT_ALL)?;
        let mut token = 0;
        core.add_WebResourceRequested(&handler, &mut token)?;
        core.Navigate(&HSTRING::from(url))
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    #[ignore = "requires installed WebView2; uses hidden disposable native views"]
    fn native_preview_html_and_pdf() {
        use raw_window_handle::{
            HandleError, HasWindowHandle, RawWindowHandle, Win32WindowHandle, WindowHandle,
        };
        use std::{
            sync::{
                atomic::{AtomicBool, Ordering},
                Arc,
            },
            time::{Duration, Instant},
        };
        use windows::Win32::Foundation::HWND;
        use windows::Win32::System::Com::{CoInitializeEx, COINIT_APARTMENTTHREADED};
        use windows::Win32::UI::WindowsAndMessaging::*;
        struct Host(HWND);
        impl HasWindowHandle for Host {
            fn window_handle(&self) -> Result<WindowHandle<'_>, HandleError> {
                let handle = std::num::NonZeroIsize::new(self.0 .0 as isize).unwrap();
                // SAFETY: Host owns this HWND for the entire borrow.
                Ok(unsafe {
                    WindowHandle::borrow_raw(RawWindowHandle::Win32(Win32WindowHandle::new(handle)))
                })
            }
        }
        impl Drop for Host {
            fn drop(&mut self) {
                // SAFETY: the creating thread owns this hidden test window.
                let _ = unsafe { DestroyWindow(self.0) };
            }
        }
        fn pump(done: impl Fn() -> bool) {
            let deadline = Instant::now() + Duration::from_secs(15);
            while !done() {
                assert!(Instant::now() < deadline, "native preview timed out");
                // SAFETY: the test runs its own STA and dispatches native callbacks.
                unsafe {
                    let mut msg = MSG::default();
                    while PeekMessageW(&mut msg, None, 0, 0, PM_REMOVE).as_bool() {
                        let _ = TranslateMessage(&msg);
                        DispatchMessageW(&msg);
                    }
                    MsgWaitForMultipleObjectsEx(None, 10, QS_ALLINPUT, MWMO_INPUTAVAILABLE);
                }
            }
        }
        // SAFETY: fresh test thread, built-in window class, no user windows.
        let host = unsafe {
            CoInitializeEx(None, COINIT_APARTMENTTHREADED).ok().unwrap();
            Host(
                CreateWindowExW(
                    WS_EX_TOOLWINDOW,
                    w!("STATIC"),
                    w!("Octane preview test"),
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
        let mut pdf = String::from("%PDF-1.4\n");
        let mut xref = String::from("xref\n0 4\n0000000000 65535 f \n");
        for (i, body) in [
            "/Type/Catalog/Pages 2 0 R",
            "/Type/Pages/Count 1/Kids[3 0 R]",
            "/Type/Page/Parent 2 0 R/MediaBox[0 0 300 300]",
        ]
        .iter()
        .enumerate()
        {
            xref.push_str(&format!("{:010} 00000 n \n", pdf.len()));
            pdf.push_str(&format!("{} 0 obj\n<<{body}>>\nendobj\n", i + 1));
        }
        pdf.push_str(&format!(
            "{xref}trailer\n<</Size 4/Root 1 0 R>>\nstartxref\n{}\n%%EOF\n",
            pdf.len()
        ));
        let html = "<!doctype html><title>safe</title><script>document.title='unsafe'</script>";
        for (kind, bytes) in [
            (Kind::Html, html.as_bytes().to_vec()),
            (Kind::Pdf, pdf.into_bytes()),
        ] {
            let folder = tempfile::tempdir().unwrap();
            let mut context = wry::WebContext::new(Some(folder.path().to_owned()));
            let loaded = Arc::new(AtomicBool::new(false));
            let finished = loaded.clone();
            let view = builder(&mut context, kind)
                .with_on_page_load_handler(move |event, url| {
                    if matches!(event, wry::PageLoadEvent::Finished) && url == kind.url() {
                        finished.store(true, Ordering::Release);
                    }
                })
                .build(&host)
                .unwrap();
            serve(&view, Document { kind, bytes }).unwrap();
            pump(|| loaded.load(Ordering::Acquire));
            let (send, receive) = std::sync::mpsc::channel();
            view.evaluate_script_with_callback(
                "document.contentType + ':' + document.title",
                move |value| {
                    let _ = send.send(value);
                },
            )
            .unwrap();
            let answer = RefCell::new(None);
            pump(|| {
                *answer.borrow_mut() = receive.try_recv().ok();
                answer.borrow().is_some()
            });
            let answer = answer.into_inner().unwrap();
            match kind {
                Kind::Html => assert_eq!(answer, "\"text/html:safe\""),
                Kind::Pdf => assert!(answer.contains("application/pdf"), "{answer}"),
            }
        }
    }

    #[test]
    fn only_explicit_local_documents_are_eligible() {
        assert_eq!(
            Kind::parse(r"D:\a folder\Český dokument.HTML"),
            Some(Kind::Html)
        );
        assert_eq!(Kind::parse(r"C:\test.htm"), Some(Kind::Html));
        assert_eq!(Kind::parse(r"C:\test.PDF"), Some(Kind::Pdf));
        for forbidden in [
            "file:///C:/test.html",
            "https://example.test/test.html",
            "javascript:test.html",
            r"\\server\share\a.pdf",
            r"\\?\C:\a.pdf",
            r".\a.pdf",
            r"C:a.pdf",
            r"C:\a\..\b.pdf",
            r"C:\a:b.pdf",
            r"C:\nul.html",
            r"C:\COM1.pdf",
            r"C:\a.pdf.exe",
            r"C:\a\test.html.",
        ] {
            assert_eq!(Kind::parse(forbidden), None, "{forbidden}");
        }
    }

    #[test]
    fn preview_reads_only_regular_single_link_documents_within_bounds() {
        let directory = tempfile::tempdir().unwrap();
        let path = directory.path().join("test.pdf");
        std::fs::write(&path, "not a pdf").unwrap();
        assert!(read(path.to_str().unwrap()).is_none());
        std::fs::write(&path, "%PDF-1.6").unwrap();
        assert!(read(path.to_str().unwrap()).is_some());
        // Some sandboxed filesystems refuse the creation of hard links.
        if std::fs::hard_link(&path, directory.path().join("alias.pdf")).is_ok() {
            assert!(read(path.to_str().unwrap()).is_none());
        }
        let html = directory.path().join("test.html");
        std::fs::File::create(&html)
            .unwrap()
            .set_len((8 << 20) + 1)
            .unwrap();
        assert!(read(html.to_str().unwrap()).is_none());
        let headers = Kind::Html.headers(20);
        for guard in [
            "sandbox",
            "default-src 'none'",
            "form-action 'none'",
            "base-uri 'none'",
            "nosniff",
        ] {
            assert!(headers.contains(guard));
        }
    }
}
