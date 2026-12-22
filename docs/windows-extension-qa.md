# Windows Extensions QA

Use ordinary non-administrator PowerShell and the isolated QA profile.

```powershell
# Close QA before rebuilding. Rust and Node/pnpm are required.
powershell -NoProfile -ExecutionPolicy Bypass -File desktop\run-webext-qa.ps1 -Build -Release
# Later launches use the existing executable:
powershell -NoProfile -ExecutionPolicy Bypass -File desktop\run-webext-qa.ps1
```

The launcher verifies **Octane Browser Extensions QA** and refuses a second instance.
The binary, `revision.txt` and `build-profile.txt` live in `target\webext-qa`.
Data stays in `%APPDATA%\app.edenium.webext-qa`. Normal profiles are not imported.
Execution policy changes only for the invoked PowerShell process.

For repeatable checks without changing the usual QA session, append
`-Session memory-review-20260930`. This QA-only option uses
`qa-sessions\session-memory-review-20260930` beneath that same isolated root.
Close QA before changing sessions; omit `-Session` to return to the usual data.

If a packaged development tool reports that a WebView2 generation escaped its
runtime root, use ordinary PowerShell or open the verified binary in File Explorer.
Packaged-parent AppData redirection can cause that mismatch. Keep the startup
gate intact; do not copy, reset or delete profile data.

## Daily-use acceptance

Record each result individually, including build revision, extension version,
WebView2 version and the exact failing step. Do not share credentials or complete
authentication callback URLs. Use disposable accounts for credential tests.

1. Install Bitwarden from the extension manager using **Add to Octane Browser**.
   The store's Add to Chrome control should be hidden. Review permissions and
   check installation settles without an error.
2. On an ordinary webpage, open Utilities and the action. Check title/icon/badge,
   anchoring and close/reopen. Rapidly switch tabs, then open it again: state and
   target must belong to the current tab. Internal pages intentionally omit tiles.
   Check the borderless popup with Bitwarden, 1Password, Dark Reader and Grammarly
   at 100% and 150% display scaling: short/tall content, no initial white flash,
   placement near the screen edge, and keyboard focus. Dismiss with Esc, outside
   click, the same action button, tab switch/navigation, and browser move/resize/
   minimize. A second-monitor check remains separate from single-monitor scaling.
3. Check account workflows separately: Grammarly login and persistence after
   restart; 1Password setup, sign-in, fill, repeat click and extension-tab restore;
   Bitwarden sign-in, fill, and its right-click submenu on a login field.
   A visible menu or welcome popup alone does not qualify filling.
4. Disable, reload and check new content-script injection stops. Re-enable and
   reload; it should resume. Existing script effects can remain until reload.
5. Change All sites to Specific sites with one allowed host. Reload that host
   and another; only the allowed host should receive content scripts. Switch back
   and verify extension settings/sign-in persist.
6. Open Options in a normal tab. Disable the extension and verify reload is
   refused. A profile without that enabled install must also refuse its document.
7. Repeat enablement/storage checks in a second profile. Remove from only one,
   reload and restart: it should stay removed there and work in the other.
   Private profiles do not support extensions.
8. Try the invalid-CSP fixture: native load should show **Couldn't start / Retry**,
    affecting only that install. Existing tabs/extensions must remain usable.
    A package rejected during preparation can instead stop at review.

### Automated browser checks

Run the following from the repository root with a fresh directory for each run.

```powershell
cargo build --locked -p zephium-webext-windows --features lab --bin webext-lab-windows
target\debug\webext-lab-windows.exe --profile-proxy "$PWD\target\proxy-profiles-$([guid]::NewGuid())"
node --test crates/zephium-webext/src/windows/*.test.mjs crates/zephium-webext/tests/windows-popup.native.mjs
node --test crates/zephium-webext/tests/windows-popup-size.native.mjs
cargo test --locked -p zephium-engine --lib native_extension_popup_viewport_matches_the_client_area -- --ignored
cargo test --locked -p zephium-desktop --lib webext
cargo test --locked -p zephium-app -p zephium-engine -p zephium-core --lib -- proxy network:: shell::tests::profiles
pnpm -C frame test:component WebExtensionManager ExtensionRow WebExtensionReview ProxyRows WindowsProfileProxy
```

The proxy lab uses a local Manifest V3 extension and two WebView2 data
directories. Twelve HTTP requests verify direct traffic, separate active
routes, both routes after a restart, and independent disconnect. Four HTTPS
CONNECT requests verify proxy selection before and after the restart. The
listeners reject the tunnel locally without establishing TLS. The popup test
uses a synthetic form and checks that only the chosen tab in profile A changes.
Run the provider checks below separately.

The popup size test always checks a narrow local fixture on Windows. To also
exercise the actual extension layouts, set `OCTANE_SURFSHARK_FIXTURE` and
`OCTANE_BITWARDEN_FIXTURE` to separate disposable copies of the unpacked
extension packages directly under `target`. Preserve the Store IDs. Do not copy
profile data or point the lab at a live install. Run the test with no account.
On Surfshark 5.6.0 the first reported width should be 800 CSS pixels, with
controls visible beyond the old 400-pixel boundary. Bitwarden should retain
its original width. With a connected test account also check the locations
list, search, connection panel and settings at 100%, 125% and 150% scaling.

### Windows regression run on 2026-12-22

The 1.2.1 baseline (revision `a7a8e31`) passed the isolated checks above
with WebView2 159.0.4402.72. No personal profiles or provider accounts were used.

| Check | Observation |
| --- | --- |
| Surfshark 5.6.0 at 100% | The first 800 × 600 viewport had an 800 px document and no horizontal overflow. The rightmost measured control ended at 776 px. |
| Bitwarden 2026.11.2 at 100% | The 400 × 600 viewport stayed unchanged, with the rightmost measured control ending at 396 px. |
| Targeting | A synthetic fill reached the tab that opened the popup. The other tab and second profile were unchanged. |
| Routing | All 12 HTTP and four CONNECT observations matched the two local routes, including restart and independent disconnect checks. |

These results cover the extension host. Live exit countries, an unlocked vault
and the connected Surfshark interface at higher display scales remain unverified.

### Surfshark and Bitwarden in two profiles

In **Octane Browser Extensions QA**, create two regular profiles. Use disposable
test accounts. Record only the profile labels, extension versions, expected and
observed regions, and test results. Omit credentials, callback URLs and IPs.

1. In each profile open **Settings → General → Network**. Set **Proxy for**
   that profile to **Use system proxy**, save, then restart Octane. Leave
   the browser default unchanged. Keep any system VPN in a known state.
2. Open **Extensions** in A and install Surfshark and Bitwarden. Review the
   permissions, including Surfshark's ability to affect all sites. Install
   only Surfshark in B. Confirm Bitwarden is absent there.
3. Connect A to Czechia. Check the region on a fresh page. Unlock Bitwarden
   and fill a login on a matching test origin. Verify a second tab stays
   untouched. Switch to B, connect to the United States and check the region.
4. Return to A and verify Czechia again. Disconnect B, confirm its prior
   route returns, and verify A and unrelated Windows applications are unaffected.
5. Reconnect B and restart QA. Check each region against that profile's
   selected reconnect policy. Disable or remove Surfshark in B and verify
   that A still has its original installation, pin and network route.
6. With the extensions off, set two different local HTTP or SOCKS5 endpoints.
   Restart, confirm the route seen by each listener and then restore **Use
   browser default** in only one profile. Verify the other keeps its override.

The keyed fixture at `crates/zephium-webext-windows/fixtures/storage` can be
installed via **Install from file > Unpacked folder**. Save its value, switch
All -> Specific -> All, restart and recheck without account data. Remove test
fixtures when finished.

The `fixtures/popup` folder provides short/tall content and `window.close()`
buttons without account data. It shares the storage fixture's public test key:
use only one of those fixtures in a session. It must not be enabled in the
three-extension memory comparison.

## Performance checks

Use a release build and the same resident tabs, package versions, permissions
and active page. Separate initial loading, steady use and idle. Restarting can
leave tabs unloaded and reduce memory without a code improvement.

For each condition, restart QA, load and reload every fixed tab in the same
order, and leave the same page active. Allow at least two minutes to settle
before recording. Keep the laptop plugged in, awake and unlocked with its lid
open; temporarily extend display/sleep timeouts past the run and restore them
afterward. Do not compile, run native labs or use QA during the capture.
Close the popup, leave QA untouched, and use the PID printed by the launcher:

```powershell
powershell -NoProfile -ExecutionPolicy Bypass -File desktop\measure-webext-qa.ps1 -QaProcessId 1234 -Seconds 600 -Label fixed-tabs-idle
```

Repeat with extensions disabled and the same tabs resident. Results under
`target\webext-qa-resources` cover the QA process tree without a debugger:
private memory, summed working sets, process count and CPU as percent of one core.
Divide CPU by logical processor count for whole-machine percent. Working sets
double-count shared pages; short-lived processes can undercount sampled CPU.
Interrupted/user-active samples are observations, not controlled idle qualification.
Check for at least 21 samples over ten minutes and no gap longer than 45 seconds. Use
sampler `6cc490ed` or newer: earlier versions rounded fractional CPU deltas in
Windows PowerShell or could include unrelated processes after parent PID reuse.
Its regression check runs without querying real processes:

```powershell
powershell -NoProfile -ExecutionPolicy Bypass -File desktop\measure-webext-qa.test.ps1
```

Record cold/warm startup and fixed simple/complex public-page loads, then repeat
install/remove and popup open/close cycles. Allow caches and workers to settle
before comparing memory. Battery claims need a controlled power test.

## Management view tradeoff

Each installed extension keeps a persistent hidden management view so that
asynchronous action notifications (badge, title, icon) keep arriving. A shared
view parked on `about:blank` was measured as an alternative:

| Extensions | Persistent manager per extension | Shared manager parked on about:blank | Processes |
| --- | ---: | ---: | ---: |
| 1 | 227.0 MiB | 233.2 MiB | 9 / 9 |
| 3 | 352.8 MiB | 341.3 MiB | 11 / 11 |
| 5 | 405.5 MiB | 361.7 MiB | 13 / 12 |

Means cover the final 30 seconds of 120-second minimal-lab trials, not the full
browser (Intel i3-1115G4, Windows 11, WebView2 154). Sharing saved about 44 MiB at
five extensions but loses asynchronous action notifications while parked, so
persistent observers stay until a replacement preserves correctness. The
extension admission budget is a QA limit, not a WebView2 limit.

## Limits

Eight enabled extensions process-wide remains
provisional. Dark Reader's per-site popup controls are not qualified. On-click
access, runtime permission UI, native messaging/desktop companions and MV2 are
unavailable or unqualified. Work remains separate. Fixture passes do not
establish compatibility with every store extension.
