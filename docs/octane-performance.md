# Octane Browser 1.4.0 for Windows

## Task Manager

Use Shift+Esc or Tools → Task Manager. Settings → Performance shows the same
monitor. Counts for loaded, sleeping and unloaded tabs follow the current
profile. Protected tabs can also be loaded or sleeping. Windows processes can
serve several profiles, so process totals cover this Octane instance and its
WebView2 children. Private committed memory is reported in MiB. CPU is a share
of the machine's processing capacity and needs two samples. Missing processes
result in a partial reading.

Pause updates or leave the page to stop polling. The monitor only reads usage.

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
$env:CARGO_TARGET_DIR = Join-Path $PWD 'target\octane-1.4.0'
pnpm -C desktop exec tauri build --features custom-protocol --no-bundle --no-sign
if ($LASTEXITCODE) { throw 'Tauri build failed' }
.\desktop\windows\build-installer.ps1
```

The script verifies the x64 executable and release version, then checks the
per-user scope, upgrade identity, Start shortcut and SHA-256 of all six
embedded files. It refuses to overwrite an existing MSI. The local package is
unsigned and expects the Windows WebView2 Runtime to be present.

For an installation test, use a separate Windows test account with WebView2.
Close Octane, install the MSI and open Octane Browser from Start. Verify that
the executable under `%LOCALAPPDATA%\Programs\Octane Browser` has the expected
version. Create a test bookmark, close the app, uninstall and reinstall. The
bookmark should still be there. Verify that a newer release upgrades the same
per-user installation and that the older MSI refuses to downgrade it.

## Backing up a profile

Close every Octane window and let the process exit before copying the entire
`%APPDATA%\app.edenium` folder. This preserves the profile index, per-profile
databases, WebView2 data, extensions and notes together. Keep the backup
private. The MSI never includes that folder. Existing profiles are reused
automatically on the same Windows account. Some sign-ins may need to be
renewed after a move to a different machine or Windows account.
