//! Manual Lua previews. Scripts produce inert text, never direct browser calls.
//! Only a one-use ticket for the reviewed, canonical destinations can open tabs.
use crate::{authorize, shutdown_started, CallerPolicy};
use octane_automation::{check_source, Plan, MAX_LOGS, MAX_LOG_BYTES, MAX_SOURCE, MAX_URLS};
use serde::Serialize;
use std::io::{Read, Write};
use std::path::Path;
use std::sync::{mpsc, Mutex};
use std::time::{Duration, Instant};
use tauri::{AppHandle, Manager, WebviewWindow};
use tauri_plugin_dialog::{DialogExt, FilePath};
use zephium_app::{Command, Handle};
use zephium_core::ids::ProfileId;

pub mod worker;

const EXPIRED: &str = "This preview is no longer valid. Preview the script again.";
const UNAVAILABLE: &str = "Return to the active regular profile and try again.";
const INVALID_FILE: &str = "Choose a regular .lua file of at most 32 KiB.";
const LIFETIME: Duration = Duration::from_secs(120);
const ACTOR_TIMEOUT: Duration = Duration::from_secs(5);
static ADMISSION: tokio::sync::Semaphore = tokio::sync::Semaphore::const_new(1);

#[derive(Serialize, specta::Type)]
pub(crate) struct AutomationPreview {
    ticket: Option<String>,
    urls: Vec<String>,
    logs: Vec<String>,
}

struct Review {
    owner: ProfileId,
    ticket: String,
    urls: Vec<String>,
    created: Instant,
}

#[derive(Default)]
pub(crate) struct Automation(Mutex<Option<Review>>);

impl Automation {
    fn invalidate(&self) {
        *self.0.lock().unwrap_or_else(|e| e.into_inner()) = None;
    }

    fn review(&self, owner: ProfileId, plan: Plan) -> Result<AutomationPreview, String> {
        if plan.urls.len() > MAX_URLS
            || plan.logs.len() > MAX_LOGS
            || plan
                .logs
                .iter()
                .any(|log| log.len() > MAX_LOG_BYTES || log.contains('\0'))
        {
            return Err("Lua output exceeded the allowed limits.".into());
        }
        let urls = plan
            .urls
            .iter()
            .map(|url| zephium_app::automation_url(url))
            .collect::<Option<Vec<_>>>()
            .ok_or("Use complete HTTPS addresses without credentials, up to 2,048 bytes each.")?;
        let ticket = if urls.is_empty() {
            None
        } else {
            let mut random = [0u8; 16];
            getrandom::fill(&mut random).map_err(|_| "Could not create a preview.")?;
            Some(format!("{:032x}", u128::from_be_bytes(random)))
        };
        *self.0.lock().map_err(|_| EXPIRED)? = ticket.as_ref().map(|id| Review {
            owner,
            ticket: id.clone(),
            urls: urls.clone(),
            created: Instant::now(),
        });
        Ok(AutomationPreview {
            ticket,
            urls,
            logs: plan.logs,
        })
    }

    fn consume(&self, owner: ProfileId, ticket: &str) -> Result<Vec<String>, String> {
        let mut pending = self.0.lock().map_err(|_| EXPIRED)?;
        if pending
            .as_ref()
            .is_none_or(|review| review.ticket != ticket)
        {
            return Err(EXPIRED.into());
        }
        pending
            .take()
            .filter(|r| r.owner == owner && r.created.elapsed() < LIFETIME)
            .map(|r| r.urls)
            .ok_or_else(|| EXPIRED.into())
    }
}

// Keep native pickers, the worker and actor waits off the WebView thread.
// Admission is held inside the blocking job even if the caller goes away.
async fn run<T: Send + 'static>(
    caller: WebviewWindow,
    name: &'static str,
    expected: String,
    operation: impl FnOnce(&AppHandle, ProfileId) -> Result<T, String> + Send + 'static,
) -> Result<T, String> {
    if !authorize(&caller, CallerPolicy::Main, name) || shutdown_started(caller.app_handle()) {
        return Err(UNAVAILABLE.into());
    }
    let profile = ProfileId::parse(&expected)
        .filter(|id| id.to_string() == expected)
        .ok_or(UNAVAILABLE)?;
    let permit = ADMISSION
        .try_acquire()
        .map_err(|_| "Another Lua operation is in progress.")?;
    let app = caller.app_handle().clone();
    tokio::task::spawn_blocking(move || {
        let _permit = permit;
        operation(&app, profile)
    })
    .await
    .map_err(|_| "Lua operation interrupted.")?
}

fn request(
    app: &AppHandle,
    profile: ProfileId,
    urls: Option<Vec<String>>,
) -> Result<usize, String> {
    let (reply, result) = mpsc::sync_channel(1);
    let command = match urls {
        Some(urls) => Command::AutomationOpen {
            expected_profile: profile,
            urls,
            reply,
            valid_until: Instant::now() + ACTOR_TIMEOUT,
        },
        None => Command::AutomationContext {
            expected_profile: profile,
            reply,
        },
    };
    if shutdown_started(app) || !app.state::<Handle>().dispatch(command) {
        return Err(UNAVAILABLE.into());
    }
    result
        .recv_timeout(ACTOR_TIMEOUT)
        .map_err(|_| "The browser did not respond. Check your tabs before retrying.")?
        .ok_or_else(|| UNAVAILABLE.into())
}

#[tauri::command]
#[specta::specta]
pub(crate) async fn automation_preview(
    caller: WebviewWindow,
    expected_profile: String,
    source: String,
    input: String,
) -> Result<AutomationPreview, String> {
    run(
        caller,
        "automation_preview",
        expected_profile,
        move |app, profile| {
            let state = app.state::<Automation>();
            state.invalidate();
            let tabs = request(app, profile, None)?;
            let plan = worker::preview(&source, &input, tabs)?;
            request(app, profile, None)?;
            state.review(profile, plan)
        },
    )
    .await
}

#[tauri::command]
#[specta::specta]
pub(crate) async fn automation_apply(
    caller: WebviewWindow,
    expected_profile: String,
    ticket: String,
) -> Result<u32, String> {
    run(
        caller,
        "automation_apply",
        expected_profile,
        move |app, profile| {
            let urls = app.state::<Automation>().consume(profile, &ticket)?;
            request(app, profile, Some(urls)).map(|count| count as u32)
        },
    )
    .await
}

fn lua_path(path: &Path) -> bool {
    path.extension()
        .is_some_and(|ext| ext.eq_ignore_ascii_case("lua"))
        && path
            .file_name()
            .is_some_and(|n| !n.to_string_lossy().contains(':'))
}

fn read_script(path: &Path) -> Result<String, String> {
    if !lua_path(path)
        || !path
            .symlink_metadata()
            .is_ok_and(|m| m.is_file() && m.len() <= MAX_SOURCE as u64)
    {
        return Err(INVALID_FILE.into());
    }
    let mut text = String::new();
    std::fs::File::open(path)
        .map_err(|_| INVALID_FILE)?
        .take(MAX_SOURCE as u64 + 1)
        .read_to_string(&mut text)
        .map_err(|_| "Could not read the file as UTF-8 text.")?;
    let text = text.strip_prefix('\u{feff}').unwrap_or(&text);
    check_source(text)?;
    Ok(text.to_owned())
}

fn write_script(path: &Path, source: &str) -> Result<(), String> {
    check_source(source)?;
    if !lua_path(path) || path.symlink_metadata().is_ok_and(|m| !m.is_file()) {
        return Err(INVALID_FILE.into());
    }
    let failed = "Could not save the Lua script.";
    let mut file =
        tempfile::NamedTempFile::new_in(path.parent().ok_or(failed)?).map_err(|_| failed)?;
    file.write_all(source.as_bytes()).map_err(|_| failed)?;
    file.as_file().sync_all().map_err(|_| failed)?;
    file.persist(path).map_err(|_| failed)?;
    Ok(())
}

#[tauri::command]
#[specta::specta]
pub(crate) async fn automation_load(
    caller: WebviewWindow,
    expected_profile: String,
) -> Result<Option<String>, String> {
    run(
        caller,
        "automation_load",
        expected_profile,
        |app, profile| {
            request(app, profile, None)?;
            let parent = app
                .get_webview_window(crate::MAIN_LABEL)
                .ok_or(UNAVAILABLE)?;
            let picked = app
                .dialog()
                .file()
                .set_parent(&parent)
                .add_filter("Lua", &["lua"])
                .blocking_pick_file();
            let Some(picked) = picked else {
                return Ok(None);
            };
            let FilePath::Path(path) = picked else {
                return Err(INVALID_FILE.into());
            };
            let text = read_script(&path)?;
            request(app, profile, None)?;
            app.state::<Automation>().invalidate();
            Ok(Some(text))
        },
    )
    .await
}

#[tauri::command]
#[specta::specta]
pub(crate) async fn automation_save(
    caller: WebviewWindow,
    expected_profile: String,
    source: String,
) -> Result<bool, String> {
    run(
        caller,
        "automation_save",
        expected_profile,
        move |app, profile| {
            check_source(&source)?;
            request(app, profile, None)?;
            let parent = app
                .get_webview_window(crate::MAIN_LABEL)
                .ok_or(UNAVAILABLE)?;
            let picked = app
                .dialog()
                .file()
                .set_parent(&parent)
                .set_file_name("automation.lua")
                .add_filter("Lua", &["lua"])
                .blocking_save_file();
            let Some(picked) = picked else {
                return Ok(false);
            };
            let FilePath::Path(path) = picked else {
                return Err(INVALID_FILE.into());
            };
            request(app, profile, None)?;
            write_script(&path, &source)?;
            Ok(true)
        },
    )
    .await
}

#[cfg(test)]
mod tests {
    use super::*;

    fn preview(state: &Automation) -> AutomationPreview {
        let plan = octane_automation::evaluate(
            "octane.open('https://Example.org/a/../' .. octane.encode(octane.input()))",
            "one + two",
            5,
        )
        .unwrap();
        state.review(ProfileId::from(1), plan).unwrap()
    }

    #[test]
    fn approval_runs_exactly_the_reviewed_canonical_urls_once() {
        let state = Automation::default();
        let first = preview(&state);
        assert_eq!(first.urls, ["https://example.org/one%20%2B%20two"]);
        let ticket = first.ticket.unwrap();
        assert_eq!(
            state.consume(ProfileId::from(1), &ticket).unwrap(),
            first.urls
        );
        assert!(state.consume(ProfileId::from(1), &ticket).is_err());
    }

    #[test]
    fn approval_expires_and_cannot_move_across_profiles_or_previews() {
        let state = Automation::default();
        let owner = ProfileId::from(1);
        let ticket = preview(&state).ticket.unwrap();
        assert!(state.consume(ProfileId::from(2), &ticket).is_err());
        assert!(state.consume(owner, &ticket).is_err());
        let ticket = preview(&state).ticket.unwrap();
        state.0.lock().unwrap().as_mut().unwrap().created -= LIFETIME;
        assert!(state.consume(owner, &ticket).is_err());
        let old = preview(&state).ticket.unwrap();
        let fresh = preview(&state).ticket.unwrap();
        assert_ne!(old, fresh);
        assert!(state.consume(owner, &old).is_err());
        assert!(state.consume(owner, &fresh).is_ok());
        let replaced = preview(&state).ticket.unwrap();
        assert!(state
            .review(owner, Plan::default())
            .unwrap()
            .ticket
            .is_none());
        assert!(state.consume(owner, &replaced).is_err());
    }

    #[test]
    fn parent_rejects_bad_destinations_and_oversized_worker_replies() {
        let state = Automation::default();
        for bad in [
            "about:blank",
            "https://a@b.example",
            "https://tauri.localhost",
            "javascript:alert(1)",
            "file:///x",
            "https://example.org\n",
        ] {
            let plan = Plan {
                urls: vec!["https://example.org".into(), bad.into()],
                logs: vec![],
            };
            assert!(state.review(ProfileId::from(1), plan).is_err(), "{bad}");
        }
        for plan in [
            Plan {
                urls: vec!["https://example.org".into(); 13],
                logs: vec![],
            },
            Plan {
                urls: vec![],
                logs: vec!["x".repeat(513)],
            },
            Plan {
                urls: vec![],
                logs: vec!["x".into(); 33],
            },
        ] {
            assert!(state.review(ProfileId::from(1), plan).is_err());
        }
    }

    #[test]
    fn script_io_only_accepts_small_text_files_and_never_executes_on_load() {
        let dir = tempfile::tempdir().unwrap();
        let file = dir.path().join("example.LUA");
        let text = "error('not executed')";
        write_script(&file, text).unwrap();
        assert_eq!(read_script(&file).unwrap(), text);
        write_script(&file, "\u{feff}return 'čaj'").unwrap();
        assert_eq!(read_script(&file).unwrap(), "return 'čaj'");
        assert!(write_script(&dir.path().join("other.lua.exe"), text).is_err());
        assert!(write_script(&file, "\0").is_err());
        assert_eq!(read_script(&file).unwrap(), "return 'čaj'");
        for bad in [vec![0xff], vec![b' '; MAX_SOURCE + 1], b"\x1bLua".to_vec()] {
            std::fs::write(&file, bad).unwrap();
            assert!(read_script(&file).is_err());
        }
    }
}
