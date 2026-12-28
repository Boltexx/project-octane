//! On-demand metrics for this Octane process and its own WebView2
//! descendants. Neither process IDs to inspect nor paths come from JavaScript.
use crate::{authorize, AtomicFlagReset, CallerPolicy, Handle, ProfileId};
use std::sync::atomic::{AtomicBool, Ordering};
use tauri::{Manager, WebviewWindow};

#[derive(serde::Serialize, specta::Type)]
pub(crate) struct BrowserResources {
    profile: String,
    resident: u32,
    sleeping: u32,
    unloaded: u32,
    protected: u32,
    processes: Vec<BrowserProcessUsage>,
    tabs: Vec<BrowserTabUsage>,
    startup_ms: Option<u32>,
    memory_pressure: String,
    partial: bool,
}

#[derive(serde::Serialize, specta::Type)]
pub(crate) struct BrowserProcessUsage {
    pid: u32,
    host: bool,
    role: Option<String>,
    tab_id: Option<String>,
    extension_id: Option<String>,
    memory_mib: f64,
    cpu_percent: Option<f64>,
}

#[derive(serde::Serialize, specta::Type)]
pub(crate) struct BrowserTabUsage {
    id: String,
    title: String,
    revision: String,
    state: String,
    active: bool,
    protected: bool,
    unresponsive: bool,
    can_sleep: bool,
    can_unload: bool,
    can_close: bool,
}

impl From<zephium_app::TabLifecycleRow> for BrowserTabUsage {
    fn from(row: zephium_app::TabLifecycleRow) -> Self {
        Self {
            id: row.id.to_string(),
            title: row.title,
            revision: row.revision.to_string(),
            state: row.state.into(),
            active: row.active,
            protected: row.protected,
            unresponsive: row.unresponsive,
            can_sleep: row.can_sleep,
            can_unload: row.can_unload,
            can_close: row.can_close,
        }
    }
}

#[derive(serde::Deserialize, specta::Type)]
#[serde(rename_all = "lowercase")]
pub(crate) enum BrowserTabAction {
    Sleep,
    Unload,
    Close,
}

#[tauri::command]
#[specta::specta]
pub(crate) async fn browser_tab_action(
    caller: WebviewWindow,
    profile: String,
    id: String,
    revision: String,
    action: BrowserTabAction,
) -> bool {
    if !authorize(&caller, CallerPolicy::Main, "browser_tab_action")
        || crate::shutdown_started(caller.app_handle())
        || profile.len() > 64
        || id.len() > crate::MAX_ITEM_ID_BYTES
        || revision.len() > 20
    {
        return false;
    }
    let Some(owner) = ProfileId::parse(&profile).filter(|p| p.to_string() == profile) else {
        return false;
    };
    let Some(tab) = crate::ItemId::parse(&id).filter(|t| t.to_string() == id) else {
        return false;
    };
    let Some(version) = revision
        .parse::<u64>()
        .ok()
        .filter(|v| v.to_string() == revision)
    else {
        return false;
    };
    let Some(shell) = caller.try_state::<Handle>() else {
        return false;
    };
    // The actor rechecks focus, current navigation, eligibility and protection.
    // No OS process is ever killed, even for an unresponsive tab.
    let response = shell.manage_tab(
        owner,
        tab,
        version,
        match action {
            BrowserTabAction::Sleep => zephium_app::ManagedTabAction::Sleep,
            BrowserTabAction::Unload => zephium_app::ManagedTabAction::Unload,
            BrowserTabAction::Close => zephium_app::ManagedTabAction::Close,
        },
    );
    tauri::async_runtime::spawn_blocking(move || {
        response
            .recv_timeout(std::time::Duration::from_secs(2))
            .unwrap_or(false)
    })
    .await
    .unwrap_or(false)
}

static SAMPLING: AtomicBool = AtomicBool::new(false);

#[tauri::command]
#[specta::specta]
pub(crate) async fn browser_resources(
    caller: WebviewWindow,
    profile: String,
) -> Option<BrowserResources> {
    if !authorize(&caller, CallerPolicy::Main, "browser_resources") {
        return None;
    }
    let expected = ProfileId::parse(&profile).filter(|id| id.to_string() == profile)?;
    SAMPLING
        .compare_exchange(false, true, Ordering::AcqRel, Ordering::Acquire)
        .ok()?;
    let guard = AtomicFlagReset(&SAMPLING);
    let shell = caller.try_state::<Handle>()?.inner().clone();
    let response = shell.tab_lifecycle();
    tauri::async_runtime::spawn_blocking(move || {
        let _guard = guard;
        let tabs = response
            .recv_timeout(std::time::Duration::from_secs(2))
            .ok()??;
        if tabs.profile != expected {
            return None;
        }
        #[cfg(target_os = "windows")]
        let (processes, partial, tabs) = {
            let since = std::time::SystemTime::now();
            let (send, receive) = std::sync::mpsc::channel();
            let _ = caller.run_on_main_thread(move || {
                zephium_engine::query_process_attribution(expected, send)
            });
            let hints = receive
                .recv_timeout(std::time::Duration::from_millis(650))
                .unwrap_or_default();
            let current = shell
                .tab_lifecycle()
                .recv_timeout(std::time::Duration::from_millis(500))
                .ok()??;
            if current.profile != expected {
                return None;
            }
            let revisions: std::collections::HashMap<_, _> = current
                .tabs
                .iter()
                .map(|tab| (tab.id, tab.revision))
                .collect();
            let stable: std::collections::HashSet<_> = tabs
                .tabs
                .iter()
                .filter(|tab| revisions.get(&tab.id) == Some(&tab.revision))
                .map(|tab| tab.id)
                .collect();
            let (processes, partial) = windows_usage::sample(since, hints, &stable)?;
            (processes, partial, current)
        };
        #[cfg(not(target_os = "windows"))]
        let (processes, partial) = (Vec::new(), true);
        Some(BrowserResources {
            profile,
            resident: tabs.resident,
            sleeping: tabs.sleeping,
            unloaded: tabs.unloaded,
            protected: tabs.protected,
            processes,
            tabs: tabs.tabs.into_iter().map(Into::into).collect(),
            #[cfg(target_os = "windows")]
            startup_ms: crate::diagnostics::startup::ui_ms(),
            #[cfg(not(target_os = "windows"))]
            startup_ms: None,
            memory_pressure: crate::memory_pressure::status().into(),
            partial,
        })
    })
    .await
    .ok()
    .flatten()
}

#[cfg(target_os = "windows")]
mod windows_usage {
    use super::BrowserProcessUsage;
    use std::{
        collections::HashMap,
        mem::size_of,
        os::windows::io::{AsRawHandle, FromRawHandle, OwnedHandle},
        sync::Mutex,
        time::Instant,
    };
    use windows::Win32::{
        Foundation::{ERROR_NO_MORE_FILES, FILETIME, HANDLE},
        System::{
            Diagnostics::ToolHelp::{
                CreateToolhelp32Snapshot, Process32FirstW, Process32NextW, PROCESSENTRY32W,
                TH32CS_SNAPPROCESS,
            },
            ProcessStatus::{GetProcessMemoryInfo, PROCESS_MEMORY_COUNTERS_EX},
            Threading::{GetProcessTimes, OpenProcess, PROCESS_QUERY_LIMITED_INFORMATION},
        },
    };

    #[derive(Clone, Copy)]
    struct Counters {
        created: u64,
        cpu: u64,
        private: usize,
    }
    struct Sample {
        at: Instant,
        rows: HashMap<u32, Counters>,
        partial: bool,
    }
    static PREVIOUS: Mutex<Option<Sample>> = Mutex::new(None);
    const MAX_ROWS: usize = 1024;

    fn ticks(time: FILETIME) -> u64 {
        (u64::from(time.dwHighDateTime) << 32) | u64::from(time.dwLowDateTime)
    }

    fn counters(pid: u32) -> Option<Counters> {
        // SAFETY: limited query access only. The owned handle outlives both
        // calls, whose initialized output buffers are exactly the stated sizes.
        unsafe {
            let process = OpenProcess(PROCESS_QUERY_LIMITED_INFORMATION, false, pid).ok()?;
            let _guard = OwnedHandle::from_raw_handle(process.0);
            let mut start = FILETIME::default();
            let mut exit = FILETIME::default();
            let mut user = FILETIME::default();
            let mut kernel = FILETIME::default();
            GetProcessTimes(process, &mut start, &mut exit, &mut kernel, &mut user).ok()?;
            let mut mem = PROCESS_MEMORY_COUNTERS_EX {
                cb: size_of::<PROCESS_MEMORY_COUNTERS_EX>() as u32,
                ..Default::default()
            };
            GetProcessMemoryInfo(
                process,
                (&mut mem as *mut PROCESS_MEMORY_COUNTERS_EX).cast(),
                mem.cb,
            )
            .ok()?;
            Some(Counters {
                created: ticks(start),
                cpu: ticks(user).saturating_add(ticks(kernel)),
                private: mem.PrivateUsage,
            })
        }
    }

    fn children() -> Option<HashMap<u32, Vec<u32>>> {
        let mut result = HashMap::<u32, Vec<u32>>::new();
        // SAFETY: the snapshot is owned until enumeration finishes. The API
        // writes only to the initialized PROCESSENTRY32W with the matching size.
        unsafe {
            let raw = CreateToolhelp32Snapshot(TH32CS_SNAPPROCESS, 0).ok()?;
            let snapshot = OwnedHandle::from_raw_handle(raw.0);
            let handle = HANDLE(snapshot.as_raw_handle());
            let mut entry = PROCESSENTRY32W {
                dwSize: size_of::<PROCESSENTRY32W>() as u32,
                ..Default::default()
            };
            Process32FirstW(handle, &mut entry).ok()?;
            loop {
                let name = &entry.szExeFile;
                if name.split(|unit| *unit == 0).next().is_some_and(|s| {
                    s.len() == b"msedgewebview2.exe".len()
                        && String::from_utf16_lossy(s).eq_ignore_ascii_case("msedgewebview2.exe")
                }) {
                    result
                        .entry(entry.th32ParentProcessID)
                        .or_default()
                        .push(entry.th32ProcessID);
                }
                if let Err(error) = Process32NextW(handle, &mut entry) {
                    return (error.code() == ERROR_NO_MORE_FILES.to_hresult()).then_some(result);
                }
            }
        }
    }

    fn collect(
        root: u32,
        mut tree: HashMap<u32, Vec<u32>>,
        read: impl Fn(u32) -> Option<Counters>,
    ) -> Option<Sample> {
        let first = read(root)?;
        let mut sample = Sample {
            at: Instant::now(),
            rows: HashMap::from([(root, first)]),
            partial: false,
        };
        let mut pending = vec![(root, first.created)];
        while let Some((parent, created)) = pending.pop() {
            for pid in tree.remove(&parent).unwrap_or_default() {
                if sample.rows.len() >= MAX_ROWS {
                    sample.partial = true;
                    return Some(sample);
                }
                if sample.rows.contains_key(&pid) {
                    continue;
                }
                let Some(row) = read(pid).filter(|c| c.created >= created) else {
                    sample.partial = true;
                    continue;
                };
                sample.rows.insert(pid, row);
                pending.push((pid, row.created));
            }
        }
        Some(sample)
    }

    fn percent(now: Counters, old: Counters, seconds: f64, cores: f64) -> Option<f64> {
        if old.created != now.created || !(0.25..=10.0).contains(&seconds) {
            return None;
        }
        let ticks = now.cpu.checked_sub(old.cpu)?;
        // GetProcessTimes uses 100 ns units summed over logical processors.
        Some((ticks as f64 / (100_000.0 * seconds * cores)).clamp(0.0, 100.0))
    }

    pub(super) fn sample(
        since: std::time::SystemTime,
        hints: Vec<zephium_engine::ProcessAttribution>,
        stable: &std::collections::HashSet<crate::ItemId>,
    ) -> Option<(Vec<BrowserProcessUsage>, bool)> {
        let hints: HashMap<_, _> = hints.into_iter().map(|row| (row.pid, row)).collect();
        // FILETIME is measured in 100 ns units since 1601. A process born
        // after the WebView2 request could have reused a recently freed PID.
        let cutoff = since
            .duration_since(std::time::UNIX_EPOCH)
            .ok()
            .map(|d| d.as_nanos() / 100 + 116_444_736_000_000_000)
            .unwrap_or_default();
        let root = std::process::id();
        let tree = children();
        let missing = tree.is_none();
        let current = collect(root, tree.unwrap_or_default(), counters)?;
        let mut previous = PREVIOUS.lock().ok()?;
        let cores = std::thread::available_parallelism().ok()?.get() as f64;
        let mut rows = current
            .rows
            .iter()
            .map(|(&pid, &row)| {
                let cpu_percent = previous.as_ref().and_then(|last| {
                    percent(
                        row,
                        *last.rows.get(&pid)?,
                        current.at.duration_since(last.at).as_secs_f64(),
                        cores,
                    )
                });
                let label = hints
                    .get(&pid)
                    .filter(|_| pid != root && u128::from(row.created) <= cutoff);
                BrowserProcessUsage {
                    role: label.map(|hint| hint.role.to_owned()),
                    extension_id: label.and_then(|hint| hint.extension.clone()),
                    tab_id: label
                        .and_then(|hint| hint.tab)
                        .filter(|tab| stable.contains(tab))
                        .map(|tab| tab.to_string()),
                    pid,
                    host: pid == root,
                    memory_mib: row.private as f64 / 1_048_576.0,
                    cpu_percent,
                }
            })
            .collect::<Vec<_>>();
        rows.sort_by_key(|row| (!row.host, row.pid));
        let partial = current.partial || missing;
        *previous = Some(current);
        Some((rows, partial))
    }

    #[cfg(test)]
    mod tests {
        use super::*;

        #[test]
        fn current_host_is_readable_without_a_browser_session() {
            let (rows, _) =
                sample(std::time::SystemTime::now(), vec![], &Default::default()).unwrap();
            assert!(rows[0].host && rows[0].memory_mib > 0.0);
            assert_eq!(rows[0].pid, std::process::id());
        }

        #[test]
        fn follows_only_our_tree_and_handles_reused_or_closed_processes() {
            let tree = HashMap::from([
                (1, vec![2, 3, 7]),
                (2, vec![4, 1]),
                (9, vec![8]),
                (3, vec![6]),
            ]);
            let rows = collect(1, tree, |id| {
                assert!(![6, 8, 9].contains(&id));
                (id != 7).then_some(Counters {
                    created: if id == 3 { 0 } else { id.into() },
                    cpu: 0,
                    private: 0,
                })
            })
            .unwrap();
            assert!(rows.partial);
            assert_eq!(rows.rows.len(), 3);
            assert!(rows.rows.contains_key(&4));
        }

        #[test]
        fn cpu_is_normalized_and_restarts_from_an_unknown_sample() {
            let old = Counters {
                created: 1,
                cpu: 3,
                private: 1000,
            };
            let now = Counters {
                cpu: 20_000_003,
                ..old
            };
            assert_eq!(percent(now, old, 2.0, 4.0), Some(25.0));
            assert_eq!(percent(now, old, 15.0, 4.0), None);
            assert_eq!(percent(now, Counters { created: 2, ..old }, 2.0, 4.0), None);
        }
    }
}
