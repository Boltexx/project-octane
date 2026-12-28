# Octane Browser regression suite for Windows

Use the same normal profile and executable for successive manual checks. Do not copy
cookies or use a personal account in an automated run. Record the executable hash,
Windows build, WebView2 version, profile name, blocker/extension state, and results.

## Windows performance and installation

See [the 1.4.0 checks](octane-performance.md) for tab lifetimes, profile switching,
process accounting, benchmark scope and the per-user Windows installer.

## Automated

From the repository root with the locked dependencies installed:

```powershell
pnpm -C frame test --testTimeout 30000
pnpm -C frame test:component OctaneStart TopChrome Shell.component.test.ts WindowsChrome WindowsLook `
    TabRow TabStrip TabCapacityState TabReorder AddressField AddressFind NavigationError `
    BookmarksBar BookmarksPanel NewTabCustomization NewTabMaterial NewTabLook NewTabSearch `
    HistoryPage HistoryPanel DownloadsList DownloadStatus ProfilesLook ProfilesPage ProfileDeletion `
    ResourceMonitor PerformancePage SettingsNavigation SettingsNewTab StartupPages NotesPage KeyboardPage WindowsPrivacy `
    ClearBrowsingData ClearSiteData WebExtensionManager ExtensionRow WebExtensionReview `
    ProxyRows WindowsProfileProxy SidebarNotice ImportBrowserData AboutPage AboutLinksWindows UpdateCards `
    SitePanel SiteSettings SiteDetails BlockerShield ProtectionControls PrivacyPage HidingBar --testTimeout 30000
cargo test --locked -p zephium-core -p zephium-store -p zephium-engine -p zephium-webext --lib
cargo test --locked -p zephium-desktop --lib
cargo test --locked -p zephium-app --lib top_bar_keeps_the_window_width
cargo test --locked -p zephium-desktop --lib platform::windows::caption -- --test-threads=1
cargo test --locked -p zephium-desktop --lib -- --ignored --test-threads=1 platform::windows
cargo test --locked -p zephium-app --lib bookmark_manager_preserves
node --test scripts/qualification/session-cookies.test.mjs
node --test scripts/qualification/session-fixture.test.mjs
node --test scripts/qualification/windows-popup-input.test.mjs
node --test scripts/qualification/windows-discard-safety.test.mjs
cargo test --locked -p zephium-app --lib shell::tests::view_lifecycle
cargo test --locked -p zephium-engine --lib platform::windows::stage::tests host::scripts::tests
cargo test --locked -p zephium-app --lib shell::tests::bootstrap shell::tests::tabs shell::tests::profiles shell::tests::persistence
cargo test --locked -p zephium-engine --lib native_download_staging_and_media_capabilities -- --ignored
cargo run --locked -p zephium-engine --features native-agentic-semantic-probe --bin windows-cookie-persistence-control -- --http-response
pnpm -C frame build
pnpm -C desktop exec tauri build --debug --no-bundle --features file-workflows-qa --config tauri.files-qa.windows.conf.json --no-sign
node scripts/qualification/windows-sessions.mjs
pnpm -C desktop exec tauri build --features custom-protocol --no-bundle
```

By default, the component tests need the Chromium version installed by
`pnpm -C frame exec playwright install --only-shell chromium`. An explicit
local binary can be selected with `EDENIUM_TEST_CHROMIUM`. Record when this
substitution is used.

The command above checks the release surfaces. Running `pnpm -C frame test:component`
without file filters also exercises inherited Work and account components that
are outside Octane Browser's release UI.

## Site protection in 1.7.0

Run the local tests on Windows with WebView2 and an ordinary user-owned NTFS
checkout. The disk cache tests set an explicit Windows owner and ACL on their
temporary directories. A restricted environment may refuse this operation.
Keep the production ACL checks enabled.

```powershell
cargo test --locked -p zephium-blocker -p zephium-blocker-service --lib
cargo test --locked -p zephium-blocker-update --features official-https --lib
cargo test --locked -p zephium-engine --lib -- --ignored --test-threads=1 native_youtube_seed_filters_player_only_when_active native_event_source_follows_filter_and_pause
$env:ZEPHIUM_PROTECTION_SITE = 'fixture'
foreach ($mode in 'on','paused','off') {
    $env:ZEPHIUM_PROTECTION_MODE = $mode
    cargo test --locked -p zephium-engine --lib native_protection_qualification -- --ignored --nocapture --test-threads=1
    if ($LASTEXITCODE) { throw "Protection test failed in $mode mode" }
}
```

The YouTube test serves synthetic HTML and responses in memory and checks
the initial player, fetch text and JSON, XHR text and a nested watch response.
It preserves playback fields and repeats with protection paused. For a live
check, update the lists in Settings > Privacy, wait for active protection,
and reload a watch page. Check a fresh navigation and a second video opened
in the same tab, including pre-roll, mid-roll, seeking and captions. Record
the list version and whether Surfshark is active. Real ad delivery varies.

Open the same extension in two profiles with different site access. Verify
that a Store update retains each restriction. Reset a site permission to Ask
in only one profile. In a private window, check that the regular profile's
site choices and blocked totals are absent. Open and dismiss the toolbar
shield and check that the top of the web page does not move.

## Windows cookies

The Windows cookie control runs a hidden WebView2 instance with a fresh data
directory. With `--http-response` it receives a persistent HttpOnly cookie from
a loopback server. Each of three restarts must send the right cookie on the
first request. The server replaces it on restart two and checks the new
value on restart three. The native browser group must exit between runs.
For long paths, compare `--long-udf`
(raw Win32 path) with `--browser-long-udf` (the browser's verified path
projection). Both must resolve to the original disposable directory. These
checks cover WebView2 in isolation.

The store test `new_profile_session_survives_abrupt_exit_before_normal_debounce`
exits a child process without shutdown after the store actor has handled a new
profile snapshot. It reopens SQLite and checks the whole session, including
profile IDs, tabs, active item and split layout, for both first run and a second
profile. The shell test `crash_restores_regular_tabs_and_focus_without_private_pages`
also reopens a real SQLite checkpoint after abrupt exit while private browsing
was active. It checks the regular tab order and selection with startup set to
Continue. It uses a test renderer. The popup input test uses Playwright Chromium
with a simulated WebView2 message receiver. Verify provider sign-in separately.

The fixture test runs the login, rotation, profile isolation, and logout
sequence independently in Playwright Chromium with two disposable profiles.
It checks the test server before running the full application.

The session runner launches only `OctaneBrowserFilesQA.exe`. It owns a loopback
fixture and two fresh application data roots under `target/edenium-qa`.
It exercises a login redirect, normal closes, three restarts,
HttpOnly persistent cookies, local storage, and IndexedDB. It compares a
second isolated data root and verifies that logout stays in effect after
restart. Report version 2 checks the first navigation (`arrivalMatches`) and
the subsequent report (`loginMatches`) separately. The second restart rotates
the synthetic cookie only if the previous value arrived. The third restart
must send the replacement. No cookie values are included in the report.
At the end it also checks both test roots for leftover privileged
runtime generations. Session-only cookie presence is reported separately because it
depends on the WebView2 session restoration behavior. The loopback fixture
does not cover third-party cookies, the Google account backend, or switching
between profiles inside one process. Each run also saves a `results.json` in
its `target/edenium-qa/sessions-*` directory, including runs ending in an
error; the terminal prints its exact path. It contains only synthetic fixture
results, the tested executable's path and SHA-256, and any runner error. The
same directory contains bounded `stderr-<stage>.log` files for the isolated
browser launches, including shutdown diagnostics for nonzero exits.

## Native acceptance

Repeat the desktop checks at 680 × 480 and 1240 × 800 in light and dark themes.
Run the session harness with its own QA executable and disposable data. If Windows
denies access to the volatile WebView2 registry key, record startup as blocked.
The component tests use simulated native responses and cannot verify that startup.

| Area | Procedure and expected result |
| --- | --- |
| Desktop navigation | Open history with Ctrl+H, downloads with Ctrl+J and bookmarks with Ctrl+Shift+O. Check that Reload and the bookmark button stay disabled. Back returns to the same web tab. |
| Bookmark management | Create two folders, add a link, edit its title, move it between folders, search, remove and undo. Cancel a nonempty folder deletion. Reopen after restart. Switch profiles while editing and verify that no change crosses profiles. Confirm that private windows cannot open the manager. |
| Tab controls | Overflow the strip with tabs and check wheel scrolling, keyboard focus, Shift+F10 and visibility of the active tab. Start split selection, cancel with Escape, then repeat and choose a different tab. |
| Windows caption | At 100%, 125%, 150% and 200% scaling, open a web page with a visible header. Move from the bookmarks bar to the top edge and back, pausing for a second at each end. All three window buttons stay visible and the page header stays at the same height. Repeat with split tabs and a crowded strip. Check Minimize, Restore, Maximize, Snap, F10 and Escape. Enter F11 and video fullscreen, then leave both. Buttons return without pointer movement. Close the test window. |
| Motion and sizing | Pin several extensions, use a long profile name and check the address field and window controls at minimum size. Enable reduced motion and verify that tabs and shortcuts appear without staggered delays. |
| Startup and taskbar | Launch `target/release/Octane Browser.exe`, pin it, close and reopen from the pin. The window opens as Octane Browser and the rounded icon stays the same. |
| Existing profile | Open the updated executable with an existing Edenium profile. Settings, tabs, profile names, history, and bookmarks are still present. |
| YouTube sign-in | With an authorized test account in a normal profile, log in, play a video, close via the window button, and reopen from the same pin. Repeat three times and after signing out and in to Windows. Compare with the blocker and VPN disabled, then enable each individually. Record whether the site is logged out or silently recovers on refresh. |
| Profiles and private window | Sign in to a test site in profile A. Switch A → B → A. Only A remains signed in. Close a private window and open a fresh one. Its test session is gone. |
| Clearing browsing data | Clear site data only in the chosen test profile and confirm the test login clears there. Repeat with history only. History clearing does not remove site login data. |
| Discord and popups | Start HaulMP sign-in from a click, confirm Discord opens in front, then complete or cancel. A completed flow returns to HaulMP and a cancelled flow leaves the original tab usable. Repeat with the blocker off. |
| Bitwarden | Install, unlock with a test vault, use autofill on a test form, pin and restart. The extension is enabled only in the profile where it was installed. |
| Surfshark | Install via Octane Browser's extensions manager, connect and disconnect, then restart. Repeat in a second profile while the first profile is open. Compare the observed network exit and the displayed state. |
| History and bookmarks | Press Ctrl+H, search and remove one test visit. Import a generated Netscape HTML bookmark tree and repeat after restart. |
| Downloads | Press Ctrl+J. Cover normal, redirected, cancelled and interrupted downloads, then restart. Check the dialog is in front with the more detailed [file workflow matrix](file-workflows-windows-qa.md). |
| Onboarding and About | Complete onboarding with a fresh disposable profile. Sign-in to a browser account, Work, AI, and upstream service links are absent. About identifies Zephium as the upstream source. |
| Packaging | Run `pnpm -C desktop exec tauri build --bundles nsis --no-sign` once an installer is needed. Verify install, upgrade, pin, and uninstall on a disposable Windows user. |

Use **pass**, **fail**, or **blocked** for each row. A synthetic persistence
pass does not establish that Google keeps its own login valid.
