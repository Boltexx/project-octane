//! A disposable extension controls two concurrent WebView2 environments.
//! Three loopback listeners observe the actual routes. None forwards requests.
use super::{
    add_extension, emit, eval, extensions, make_view, pump, wait, Host, Result, ViewOptions,
};
use serde_json::json;
use std::fs;
use std::io::{BufRead, BufReader, ErrorKind, Read, Write};
use std::net::TcpListener;
use std::path::Path;
use std::sync::mpsc;
use std::time::{Duration, Instant};
use webview2_com::Microsoft::Web::WebView2::Win32::{
    ICoreWebView2Environment5, COREWEBVIEW2_BROWSER_PROCESS_EXIT_KIND_NORMAL,
};
use webview2_com::{take_pwstr, BrowserProcessExitedEventHandler};
use windows::core::{Interface, PWSTR};
use wry::{WebView, WebViewExtWindows};

struct Browser {
    tab: WebView,
    popup: WebView,
    id: String,
    pid: u32,
}

impl Browser {
    fn open(host: &Host, root: &Path, package: &Path, existing: Option<String>) -> Result<Self> {
        if existing.is_none() {
            fs::create_dir(root)?;
        }
        let tab = make_view(host, root, "", None, true, ViewOptions::default())?;
        let mut pid = 0;
        // SAFETY: this live WebView belongs to this UI apartment.
        unsafe { tab.webview().BrowserProcessId(&mut pid)? };
        let id = if let Some(id) = existing {
            let installed = extensions(&tab)?;
            if !installed.as_array().is_some_and(|items| {
                items
                    .iter()
                    .any(|entry| entry["id"] == id && entry["enabled"] == true)
            }) {
                return Err("extension did not survive restart".into());
            }
            id
        } else {
            add_extension(&tab, package)?.0
        };
        let popup = make_view(
            host,
            root,
            "",
            Some(&tab.environment()),
            true,
            ViewOptions::default(),
        )?;
        popup.load_url(&format!("chrome-extension://{id}/popup.html"))?;
        let deadline = Instant::now() + Duration::from_secs(10);
        while !eval(&popup, "return globalThis.chrome?.runtime?.id;")
            .is_ok_and(|v| v["result"]["value"] == id)
        {
            if Instant::now() > deadline {
                return Err("extension popup did not start".into());
            }
            pump();
        }
        Ok(Self {
            tab,
            popup,
            id,
            pid,
        })
    }

    fn close(self) -> Result<String> {
        let environment = self.tab.environment().cast::<ICoreWebView2Environment5>()?;
        let (tx, rx) = mpsc::channel();
        let expected = self.pid;
        let handler = BrowserProcessExitedEventHandler::create(Box::new(move |_, args| {
            let mut observed = 0;
            let mut kind = Default::default();
            if let Some(args) = args {
                // SAFETY: this live callback owns its event parameters on the UI thread.
                unsafe {
                    args.BrowserProcessId(&mut observed)?;
                    args.BrowserProcessExitKind(&mut kind)?;
                }
            }
            let _ = tx.send(
                observed == expected && kind == COREWEBVIEW2_BROWSER_PROCESS_EXIT_KIND_NORMAL,
            );
            Ok(())
        }));
        let mut token = 0;
        // SAFETY: the same retained environment and its callback outlive the controllers.
        unsafe { environment.add_BrowserProcessExited(&handler, &mut token)? };
        drop(self.popup);
        drop(self.tab);
        let exited = wait(rx);
        // SAFETY: this token belongs to the event registered above.
        unsafe { environment.remove_BrowserProcessExited(token)? };
        if !exited? {
            return Err("expected a clean shutdown of the original browser process".into());
        }
        Ok(self.id)
    }

    fn connect(&self, port: Option<u16>) -> Result<()> {
        let script = format!(
            "return await chrome.runtime.sendMessage({{port:{}}});",
            json!(port)
        );
        let result = eval(&self.popup, &script)?;
        if result["result"]["value"] != true {
            return Err("native chrome.proxy.settings change was not confirmed".into());
        }
        Ok(())
    }
}

struct Routes {
    direct: TcpListener,
    a: TcpListener,
    b: TcpListener,
}

impl Routes {
    fn new() -> Result<Self> {
        let bind = || -> Result<TcpListener> {
            let listener = TcpListener::bind(("127.0.0.1", 0))?;
            listener.set_nonblocking(true)?;
            Ok(listener)
        };
        Ok(Self {
            direct: bind()?,
            a: bind()?,
            b: bind()?,
        })
    }

    fn check(&self, browser: &Browser, label: &str, expected: &str) -> Result<()> {
        self.observe(browser, label, expected, &self.direct, false)
    }

    fn check_connect(&self, browser: &Browser, label: &str, expected: &str) -> Result<()> {
        // A fresh authority identifies this CONNECT. Any direct connection to
        // this socket is a failure, even if the proxy also saw the request.
        let destination = TcpListener::bind(("127.0.0.1", 0))?;
        destination.set_nonblocking(true)?;
        self.observe(browser, label, expected, &destination, true)
    }

    fn observe(
        &self,
        browser: &Browser,
        label: &str,
        expected: &str,
        destination: &TcpListener,
        connect: bool,
    ) -> Result<()> {
        let authority = destination.local_addr()?;
        let scheme = if connect { "https" } else { "http" };
        let url = format!("{scheme}://{authority}/{label}");
        browser.tab.load_url(&url)?;
        let deadline = Instant::now() + Duration::from_secs(10);
        while Instant::now() < deadline {
            pump();
            for (route, listener) in [("direct", destination), ("a", &self.a), ("b", &self.b)] {
                let mut stream = match listener.accept() {
                    Ok((stream, _)) => stream,
                    Err(e) if e.kind() == ErrorKind::WouldBlock => continue,
                    Err(e) => return Err(e.into()),
                };
                if connect && route == "direct" {
                    return Err(format!("unexpected direct connection for {label}").into());
                }
                stream.set_nonblocking(false)?;
                stream.set_read_timeout(Some(Duration::from_millis(500)))?;
                stream.set_write_timeout(Some(Duration::from_millis(500)))?;
                let reader = BufReader::new((&mut stream).take(16 * 1024));
                let mut lines = reader.lines();
                let Some(Ok(line)) = lines.next() else {
                    continue;
                };
                if !lines.any(|header| header.is_ok_and(|line| line.is_empty())) {
                    continue;
                }
                let request = if connect {
                    format!("CONNECT {authority} HTTP/1.1")
                } else if route == "direct" {
                    format!("GET /{label} HTTP/1.1")
                } else {
                    format!("GET {url} HTTP/1.1")
                };
                if line != request {
                    let _ = stream.write_all(
                        b"HTTP/1.1 404 Not Found\r\nConnection: close\r\nContent-Length: 0\r\n\r\n",
                    );
                    continue;
                }
                if connect {
                    // The proxy never creates a tunnel or terminates TLS.
                    stream.write_all(
                        b"HTTP/1.1 403 Forbidden\r\nConnection: close\r\nContent-Length: 0\r\n\r\n",
                    )?;
                } else {
                    stream.write_all(b"HTTP/1.1 200 OK\r\nConnection: close\r\nCache-Control: no-store\r\nContent-Type: text/html\r\nContent-Length: 2\r\n\r\nOK")?;
                }
                emit(
                    if connect {
                        "profile_proxy_connect"
                    } else {
                        "profile_proxy_route"
                    },
                    json!({"request":label,"expected":expected,"actual":route}),
                );
                if route != expected {
                    return Err(format!("wrong route for {label}").into());
                }
                return Ok(());
            }
        }
        Err(format!("no matching loopback request for {label}").into())
    }
}

pub(super) fn run(root: &Path) -> Result<()> {
    let root = std::path::absolute(root)?;
    fs::create_dir(&root)?;
    let package = root.join("proxy");
    fs::create_dir(&package)?;
    fs::write(
        package.join("manifest.json"),
        json!({
            "name":"Octane profile proxy fixture", "version":"1.0", "manifest_version":3,
            "permissions":["proxy"], "action":{"default_popup":"popup.html"},
            "background":{"service_worker":"worker.js"}
        })
        .to_string(),
    )?;
    fs::write(
        package.join("popup.html"),
        "<!doctype html><title>Proxy fixture</title>",
    )?;
    fs::write(
        package.join("worker.js"),
        include_str!("../fixtures/proxy/worker.js"),
    )?;
    zephium_webext::windows::prepare(&package, None)?;

    let routes = Routes::new()?;
    let host = Host::new()?;
    let a = Browser::open(&host, &root.join("a"), &package, None)?;
    let b = Browser::open(&host, &root.join("b"), &package, None)?;
    let mut version = PWSTR::null();
    // SAFETY: the retained environment writes the native string on this UI thread.
    unsafe { a.tab.environment().BrowserVersionString(&mut version)? };
    emit(
        "profile_proxy_runtime",
        json!({"runtime":take_pwstr(version)}),
    );
    if a.pid == 0 || b.pid == 0 || a.pid == b.pid || a.id != b.id {
        return Err("expected one extension identity in two independent browser processes".into());
    }
    routes.check(&a, "a-initial", "direct")?;
    routes.check(&b, "b-initial", "direct")?;
    a.connect(Some(routes.a.local_addr()?.port()))?;
    routes.check(&a, "a-on", "a")?;
    routes.check(&b, "b-still-off", "direct")?;
    b.connect(Some(routes.b.local_addr()?.port()))?;
    routes.check(&a, "a-both-on", "a")?;
    routes.check(&b, "b-both-on", "b")?;
    routes.check_connect(&a, "a-connect", "a")?;
    routes.check_connect(&b, "b-connect", "b")?;
    let a_id = a.close()?;
    let b_id = b.close()?;
    let a = Browser::open(&host, &root.join("a"), &package, Some(a_id))?;
    let b = Browser::open(&host, &root.join("b"), &package, Some(b_id))?;
    if a.pid == 0 || b.pid == 0 || a.pid == b.pid || a.id != b.id {
        return Err("profile identity changed after restart".into());
    }
    routes.check(&a, "a-restarted", "a")?;
    routes.check(&b, "b-restarted", "b")?;
    routes.check_connect(&a, "a-connect-restarted", "a")?;
    routes.check_connect(&b, "b-connect-restarted", "b")?;
    a.connect(None)?;
    routes.check(&a, "a-off", "direct")?;
    routes.check(&b, "b-still-on", "b")?;
    b.connect(None)?;
    routes.check(&b, "b-off", "direct")?;
    routes.check(&a, "a-still-off", "direct")?;
    emit(
        "profile_proxy_complete",
        json!({"profiles":2,"requests":12,"connects":4,"reopened":true}),
    );
    Ok(())
}
