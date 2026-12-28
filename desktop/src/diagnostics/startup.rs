//! Windows startup milestones in the existing local diagnostic log. No URLs,
//! tab identifiers, new timers or additional WebView2 probes.
use std::sync::OnceLock;
use std::time::{Duration, Instant, SystemTime, UNIX_EPOCH};

use windows::Win32::Foundation::FILETIME;
use windows::Win32::System::Threading::{GetCurrentProcess, GetProcessTimes};

static STARTUP: OnceLock<Startup> = OnceLock::new();
const PAINT_WINDOW: Duration = Duration::from_secs(30);

struct Startup {
    entry: Instant,
    process_age_at_entry: Option<Duration>,
    browser: OnceLock<u32>,
    onboarding: OnceLock<u32>,
    page: OnceLock<u32>,
}

#[derive(Clone, Copy)]
enum Stage {
    Browser,
    Onboarding,
    Page,
}

/// Include loader and runtime work before Rust entry, then use a monotonic
/// clock so later wall-clock corrections cannot distort the measurements.
pub(crate) fn begin() {
    STARTUP.get_or_init(|| {
        let entry = Instant::now();
        let now = SystemTime::now();
        let timing = Startup {
            entry,
            process_age_at_entry: creation_time().and_then(|created| process_age(created, now)),
            browser: OnceLock::new(),
            onboarding: OnceLock::new(),
            page: OnceLock::new(),
        };
        zephium_engine::on_first_page_paint(|| record(Stage::Page));
        timing
    });
}

pub(crate) fn window_shown(onboarding: bool) {
    record(if onboarding {
        Stage::Onboarding
    } else {
        Stage::Browser
    });
}

pub(crate) fn ui_ms() -> Option<u32> {
    STARTUP.get()?.first_window_ms()
}

fn record(stage: Stage) {
    let Some(timing) = STARTUP.get() else {
        return;
    };
    if let Some(line) = timing.measure(stage, timing.entry.elapsed()) {
        crate::write_diagnostic(format_args!("{line}"));
    }
}

impl Startup {
    /// The resource monitor names the first usable window. A first run
    /// includes onboarding and can spend minutes waiting for user choices.
    fn first_window_ms(&self) -> Option<u32> {
        self.onboarding
            .get()
            .or_else(|| self.browser.get())
            .copied()
    }

    fn measure(&self, stage: Stage, since_entry: Duration) -> Option<String> {
        let (elapsed, clock) = match self.process_age_at_entry {
            Some(age) => (age.checked_add(since_entry)?, "process"),
            None => (since_entry, "entry"),
        };
        let (name, sample) = match stage {
            Stage::Browser => ("browser_ui", &self.browser),
            Stage::Onboarding => ("onboarding_ui", &self.onboarding),
            // A blank startup has no page paint. Do not count a page opened
            // much later or a manual journey through onboarding as startup.
            Stage::Page if elapsed > PAINT_WINDOW || self.onboarding.get().is_some() => {
                return None
            }
            Stage::Page => ("first_page_paint", &self.page),
        };
        let millis = u32::try_from(elapsed.as_millis()).ok()?;
        sample.set(millis).ok()?;
        Some(format!(
            "startup_timing pid={} stage={name} elapsed_ms={millis} clock={clock}",
            std::process::id()
        ))
    }
}

fn creation_time() -> Option<FILETIME> {
    let mut created = FILETIME::default();
    let mut exit = FILETIME::default();
    let mut kernel = FILETIME::default();
    let mut user = FILETIME::default();
    // SAFETY: the current process pseudo-handle is borrowed and the four
    // distinct output buffers live until GetProcessTimes returns.
    unsafe {
        GetProcessTimes(
            GetCurrentProcess(),
            &mut created,
            &mut exit,
            &mut kernel,
            &mut user,
        )
        .ok()?;
    }
    Some(created)
}

fn process_age(created: FILETIME, now: SystemTime) -> Option<Duration> {
    const UNIX_EPOCH_TICKS: u64 = 116_444_736_000_000_000;
    const TICKS_PER_SEC: u64 = 10_000_000;
    let ticks = (u64::from(created.dwHighDateTime) << 32) | u64::from(created.dwLowDateTime);
    let ticks = ticks.checked_sub(UNIX_EPOCH_TICKS)?;
    let since_epoch = Duration::new(
        ticks / TICKS_PER_SEC,
        ((ticks % TICKS_PER_SEC) * 100) as u32,
    );
    now.duration_since(UNIX_EPOCH.checked_add(since_epoch)?)
        .ok()
}

#[cfg(test)]
mod tests {
    use super::*;

    fn startup(process_age_at_entry: Option<Duration>) -> Startup {
        Startup {
            entry: Instant::now(),
            process_age_at_entry,
            browser: OnceLock::new(),
            onboarding: OnceLock::new(),
            page: OnceLock::new(),
        }
    }

    #[test]
    fn windows_creation_includes_subseconds_and_rejects_bad_wall_clock() {
        let ticks = 116_444_736_012_340_000_u64;
        let created = FILETIME {
            dwHighDateTime: (ticks >> 32) as u32,
            dwLowDateTime: ticks as u32,
        };
        assert_eq!(
            process_age(created, UNIX_EPOCH + Duration::from_secs(2)),
            Some(Duration::from_millis(766))
        );
        assert_eq!(process_age(created, UNIX_EPOCH), None);
        assert_eq!(process_age(FILETIME::default(), UNIX_EPOCH), None);
        assert!(process_age(creation_time().unwrap(), SystemTime::now()).is_some());
    }

    #[test]
    fn first_ui_and_page_are_independent_and_logged_once() {
        let timing = startup(Some(Duration::from_millis(37)));
        let signal = |stage, ms| timing.measure(stage, Duration::from_millis(ms));
        assert!(signal(Stage::Page, 200)
            .unwrap()
            .ends_with("stage=first_page_paint elapsed_ms=237 clock=process"));
        assert_eq!(timing.browser.get(), None);
        assert!(signal(Stage::Browser, 400)
            .unwrap()
            .ends_with("stage=browser_ui elapsed_ms=437 clock=process"));
        assert!(signal(Stage::Browser, 500).is_none());
        assert!(signal(Stage::Page, 600).is_none());
        assert_eq!(timing.first_window_ms(), Some(437));
    }

    #[test]
    fn onboarding_and_late_navigations_are_separate_from_cold_paint() {
        let timing = startup(None);
        assert!(timing
            .measure(Stage::Onboarding, Duration::from_secs(1))
            .unwrap()
            .ends_with("stage=onboarding_ui elapsed_ms=1000 clock=entry"));
        assert_eq!(timing.browser.get(), None);
        assert!(timing
            .measure(Stage::Browser, Duration::from_secs(3))
            .is_some());
        assert_eq!(timing.first_window_ms(), Some(1000));
        assert!(timing
            .measure(Stage::Page, Duration::from_secs(4))
            .is_none());
        let blank = startup(Some(Duration::from_secs(1)));
        assert!(blank.measure(Stage::Page, PAINT_WINDOW).is_none());
    }
}
