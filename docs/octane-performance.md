# Octane Browser 1.4 for Windows

## Task Manager

Use Shift+Esc or Tools → Task Manager. Settings → Performance shows the same
monitor. Counts for loaded, sleeping and unloaded tabs follow the current
profile. Protected tabs can also be loaded or sleeping. Windows processes can
serve several profiles, so process totals cover this Octane instance and its
WebView2 children. Private committed memory is reported in MiB. CPU is a share
of the machine's processing capacity and needs two samples. Missing processes
result in a partial reading.

Filter by tab title. A tab's CPU and private memory include only renderers
that WebView2 unambiguously maps to that tab. A shared renderer contributes
once to the total. An extension gets a label only when the associated frames
identify one extension. Background workers may have no associated frames.
Missing per-tab numbers mean that attribution was unavailable.

Sleep asks WebView2 to suspend an eligible background page. Selecting the
tab wakes it. Unload requests a page safety check before releasing its view.
Reopening an unloaded page loads its URL again. A timeout, active capture or
edited form can prevent unloading. Close tab applies to unresponsive
background pages and can lose unsaved work. The native host checks the
current profile, tab revision and protections again on confirmation.
No action terminates a shared process. Private tabs stay out of this list.

Pause updates or leave the page to stop polling. While visible, Task Manager
checks private memory every two seconds. A sustained rise of over 128 MiB
and over 25% across five minutes with stable tab and process counts triggers
a notice. This is a reason to investigate. A memory leak needs independent
confirmation. Missing data, long gaps or changes in counts reset the window.

The startup figure measures time to the first window. The local
`edenium.log` records `startup_timing` for the first browser or onboarding
window and, when available, the first HTTP(S) page paint within 30 seconds.
Onboarding excludes that page sample. The clock field distinguishes process
creation from the fallback Rust entry point. The timing lines omit URLs.

## Regression checks

1. Open a regular test profile. In Settings → Performance enable sleeping and
   select five minutes. Open ordinary pages, a pinned page and an exempt site.
   Leave a split visible. Open enough ordinary tabs to exceed the warm-tab
   budget. Verify that only eligible tabs unload and that selecting one loads
   its URL again. Recently used tabs may remain ready. Memory pressure may
   shorten the delay. A suspended view can wake briefly for a safety check.
2. Repeat with playing audio, picture-in-picture, capture, a private tab and a
   form that mirrors input into its default value. Check that the session and
   edits survive. Refusal or timeout of the page check must preserve the view.
3. Switch between two profiles with different tabs, including during a reading.
   Check the tab counts, sort by CPU, memory and PID, then pause and resume.
   The first CPU sample for a new process should be unavailable.
4. Repeat with 10, 30 and 100 tabs. Record browser startup and private memory
   separately from tab-strip timings. Use the same Windows account, WebView2
   version, extensions, page set and power mode in each comparison.
5. Confirm that sleeping, unloading and closing require a current eligible
   tab. Switch profile or navigate during confirmation and check that the
   action is canceled. Try a cloned microphone track with its original
   stopped. Check that the last live track still prevents sleep and unload.
6. Set ten startup URLs. Check the first view and select a deferred tab.
   Check its URL and that session restore still follows the saved selection.
   With private browsing in front, apply memory pressure in a test VM and
   check that protected pages survive. Normal profile switches keep the
   previous teardown behavior.

## Windows process measurements

Run the following from the repository root with no other QA instance open.
The separate QA build skips onboarding and receives a new profile for each
run. The harness will refuse a regular Octane executable. This QA feature requires
a debug build. Use these results for regression testing only. For release
comparisons run the passive sampler below on matching production builds.

```powershell
pnpm -C frame build
if ($LASTEXITCODE) { throw 'Frontend build failed' }
pnpm -C desktop exec tauri build --debug --features file-workflows-qa --config tauri.files-qa.windows.conf.json --no-bundle --no-sign
if ($LASTEXITCODE) { throw 'QA build failed' }
node scripts/qualification/windows-tab-benchmark.mjs octane chrome edge
```

Set `OCTANE_CHROME_EXE` or `OCTANE_EDGE_EXE` for nonstandard installations.
The harness sends batches of up to ten loopback pages with unique load
receipts, increasing the total to 1, 10, 30 and 100. After a three-second
settling delay it samples each process family for 15 seconds by default.
Set `OCTANE_SAMPLE_SECONDS` to 5–3600 to change the duration. Inspect
`target/performance/run-*/report.json`, per-stage metadata and CSV files.
Batch time covers just the pages added at each stage. The first batch
includes launch. Load receipts alone cannot establish that every page is
still resident. Reject partial runs when comparing browsers. Use the same
hardware and power settings and repeat runs with the machine otherwise idle.
The separate `control` argument verifies the harness with headless Chromium
and produces no desktop browser comparison.

To check video or extensions, use dedicated test profiles. With the verified
browser PID in `$browserPid`, run the sampler once per scenario and give each
one a new directory. It only observes the existing process family.

```powershell
.\scripts\qualification\windows-browser-resources.ps1 -RootProcessId $browserPid -Seconds 300 -OutputDirectory target\performance\video-4k
```

Repeat the same 2160p playback segment and record codec and dropped frames.
Compare idle, Bitwarden only, Surfshark only and both enabled. Test a second
profile with a different VPN location and verify each exit location again
after switching. Avoid recording credentials, vault data or IP addresses.
Repeat at steady load for up to an hour when checking memory growth.

## Dual-profile WebView2 test

The opt-in test uses two disposable user data directories and a common
synthetic origin. It checks per-profile storage, cookies, an unsaved draft,
the controller's suspension state during memory sampling and successful
resume. It requires an installed WebView2 Runtime.

```powershell
$env:OCTANE_TEST_SLEEP_CYCLES = '512'
cargo test --locked -p zephium-engine --lib -- --ignored --exact host::browser_windows_qualification::native_isolated_profiles_keep_state_across_sleep_cycles --nocapture --test-threads=1
```

A local run completed 1,024 resumptions across the two profiles in 89.6
seconds. Their renderers together held 41.01 MiB at the first reading and
42.52 MiB at the last. The test only measures the two synthetic renderers.
It does not cover full-browser usage, 4K playback or live VPN sessions.

## Measured tab-strip cost

The Chromium component test sends 200 consecutive title changes to the last
background tab and flushes Svelte synchronously after each change. These are
medians across five local samples of that loop. The permanent test verifies
ordering, active tab identity and synchronous presentation without imposing
machine-dependent timing thresholds.

| Open tabs | Before | 1.4.0 |
| ---: | ---: | ---: |
| 10 | 16.2 ms | 5.0 ms |
| 30 | 17.4 ms | 7.6 ms |
| 100 | 34.5 ms | 13.0 ms |

The measurements exclude network activity, page rendering, whole-browser
startup and process memory. Browser preference initialization now requests
one allowlisted snapshot instead of making a separate call for each key.

## Building the Windows installer

Use a Windows x64 development machine with locked project dependencies, the
.NET runtime and WiX Toolset SDK 5.0.2. The packaging script accepts a custom
WiX assembly through `-WixDll`. Run from the repository root in PowerShell.

```powershell
$env:CARGO_TARGET_DIR = Join-Path $PWD 'target\octane-1.9.0'
pnpm -C desktop exec tauri build --features custom-protocol --no-bundle --no-sign
if ($LASTEXITCODE) { throw 'Tauri build failed' }
node desktop/windows/test-automation.mjs
if ($LASTEXITCODE) { throw 'Lua worker checks failed' }
.\desktop\windows\build-installer.ps1
```

The script verifies the x64 executable and release version, then checks the
per-user scope, upgrade identity, Start shortcut and SHA-256 of all seven
embedded files. It refuses to overwrite an existing MSI. The MSI expects the Windows WebView2 Runtime to be present. The separate
[release signatures](octane-windows-releases.md) verify updates in Octane.
The MSI itself does not carry an Authenticode certificate.

For an installation test, use a separate Windows test account with WebView2.
Close Octane, install the MSI and open Octane Browser from Start. Verify that
the executable under `%LOCALAPPDATA%\Programs\Octane Browser` has the expected
version. Create a test bookmark, close the app, uninstall and reinstall. The
bookmark should still be there. Verify that a newer release upgrades the same
per-user installation and that the older MSI refuses to downgrade it.

## Profile migration and backups

Starting with 1.4.1, the Windows release uses `%APPDATA%\OctaneBrowserData`.
The MSI installs only the application. On first launch the browser renames
`%APPDATA%\app.edenium` in place before opening the databases or WebView2.
The application identifier remains `app.edenium`. Development and QA builds
with their own identifiers keep separate folders.

Close all earlier versions before upgrading. If the old directory is locked,
wait for the previous process to exit and reopen Octane. If both directories
exist, Octane stops to avoid merging or replacing profiles. With the browser
closed, back up both folders outside the two locations, then leave only the
profile set to use in `%APPDATA%\OctaneBrowserData`. Avoid running older
versions afterwards, since they may recreate the old folder.

Close every Octane window and let the process exit before copying the entire
`%APPDATA%\OctaneBrowserData` folder. This preserves the profile index, per-profile
databases, WebView2 data, extensions and notes together. Keep the backup
private. The MSI never includes that folder. Existing profiles are reused
automatically on the same Windows account. Some sign-ins may need to be
renewed after a move to a different machine or Windows account.
