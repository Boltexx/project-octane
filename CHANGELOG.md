# Changelog

## 1.9.0 - Automation

- Open Settings > Automation to edit a Lua script, provide optional input, preview its output and review the exact HTTPS destinations before opening new background tabs.
- Try the built-in site and search examples or load and save UTF-8 `.lua` files through native dialogs. Scripts run only on request in regular profiles.
- Run each preview in a separate, time-limited Lua process. Bind the reviewed list to the active profile with a single-use approval that expires after two minutes.

## 1.8.0 - Security

- Check the focused profile again before saving a delayed site permission edit. Reject writes to private, missing or pending-deletion profiles.
- Discard automatic extension updates if the profile, installation or reviewed state changed during preparation. Preserve native messaging access only with verified publisher history and an unchanged grant.
- Recheck the signed MSI, release identity, version and shutdown status together before launching an update.
- Add local Ada/SPARK proofs for the decision rules and compare their results with the Rust functions used by Octane.

## 1.7.0 - Site protection and profile permissions

- Open the toolbar shield to check protection, pause or resume it for this site, hide a page element or undo a hide. The controls share the existing bookmarks row.
- Check the installed filter source, update status, rule count and blocked requests in Settings > Privacy. Regular profile totals stay out of private windows.
- Filter EventSource with XHR rules and protect the current document during redirects. Limit a one-time warning exception to the page and same-origin frames.
- Apply active desktop YouTube rules to player metadata read as text by fetch and XHR, including nested watch responses. Results can vary with changes in ad delivery.
- Reset individual site permissions and reject edits after a profile switch. Check extension versions and extra permissions independently in every profile, and prepare each package with that profile's site access.
- Process WebView2 extension replies as soon as they arrive so that restoring several extensions does not stall while waiting for unrelated Windows messages.
- Restrict Windows update redirects and use the Windows system directory to locate the installer.

## 1.6.0 - Windows integration and signed releases

- Offer Octane in Windows Default apps for HTTP, HTTPS, HTML and PDF. Windows keeps the final choice with the user.
- Preview a local HTML or PDF file in a separate, temporary WebView2 window. Scripts, popups and network resources are disabled.
- Check for Windows x64 releases in Settings > About or on the automatic schedule. Verify the signed release information and installer with the Octane public key. Ask before closing the browser and installing.
- Preserve the profile directory and retry interrupted updates. Add a local recovery kit for the previous 1.4.2 installation.
- Exercise sleep, memory sampling and restoration across two isolated WebView2 profiles.

## 1.4.2 - Windows Task Manager and startup

- Use Shift+Esc to filter tabs, request sleep or unload, and close an eligible unresponsive background tab after confirmation. The browser rechecks the profile, page and protections before acting.
- Show Windows memory pressure, startup time, sustained growth in private memory and process roles. Where WebView2 supplies an unambiguous owner, show the tab's renderer costs or identify the extension.
- Defer background startup pages until selected. Prioritize eligible inactive pages under memory pressure. Check native visibility before granting media access and recognize active media clones during sleep and unload checks.
- Load the new tab controls, process details and growth checks with the Performance section. Its measured lazy bundle now uses 26,810 bytes of JavaScript and 5,847 bytes of CSS. The startup bundle limits are unchanged.

## 1.4.1 - Windows profile directory

- Use `%APPDATA%\OctaneBrowserData` for profiles, cookies, notes, extensions and browser diagnostics. On the first launch, Octane renames the previous `app.edenium` directory in place.
- Keep the original application identity for Windows integration and stored credentials. Preserve separate development and QA profiles.
- Stop safely if the old directory is locked, either location is redirected or both folders already exist. Close older versions before upgrading.

## 1.4.0 - Windows performance and installation

- Open Task Manager with Shift+Esc or Tools → Task Manager. See private memory and CPU by Octane and WebView2 process and tab states for the current profile.
- Let Windows release idle tab views after the configured delay. Protect active panes, pinned tabs, media, capture, exempt sites, private sessions and edited documents from automatic unloading.
- Load browser preferences in one request. Update changed tabs without rebuilding the entire strip, and reduce layout work when only one WebView2 pane is visible.
- Install for the current Windows user with the Czech x64 MSI. The Start menu shortcut uses the existing Octane identity and the application continues to use the original profile directory.

## 1.3.1 - Fixed Windows controls

- Keep Minimize, Maximize or Restore, and Close visible beside the horizontal tabs. Moving the pointer to or away from the top edge leaves web pages and split views in place.
- Hide the controls during F11 or video fullscreen and restore them when both fullscreen modes have ended.

## 1.3.0 - Desktop navigation and bookmarks

- Open the bookmark manager from the bar, new tab page, Windows menus or Ctrl+Shift+O. Search, edit and move bookmarks and folders, undo a link deletion and confirm removal of a nonempty folder.
- Keep the manager tied to the selected profile and unavailable in private windows. Ignore stale menu actions after a profile change.
- Open history, downloads and tools in the horizontal window. Use Back to return to browsing. Note commands wait for the requested page to open.
- Scroll crowded tab strips, open a tab menu with Shift+F10 and choose a second tab for split view. Escape cancels the selection.
- Refine Windows menus, compact layouts and transitions. Respect reduced motion, including animation delays.

## 1.3.0-beta.1 - Desktop interface preview

- Updated horizontal tabs, the address field and browser controls. Blank tabs now have a visible title.
- Centered search on the new tab page. Added shortcuts to history, downloads, available extensions and profiles in regular windows.
- Added settings navigation to the horizontal layout, with profile switching feedback and a way back to browsing.
- Load the settings navigation and search catalog on demand. Removed unused Zephium account, Work and model setup views.
- Aligned history and downloads and made long download lists scroll within the window.
- Kept the existing application identity and profile storage.

## 1.2.1 – Surfshark popup on Windows

- Open Surfshark with enough room for its 800-pixel layout before it measures the window. Keep the 400-pixel starting width for Bitwarden and other extensions. The popup still follows content size and screen limits.

## 1.2.0 – Windows extensions and profile routing

- Added direct Store review for Bitwarden alongside Surfshark. Windows can publish downloaded extension packages on filesystems that deny hard links.
- Bound extension actions, permission reviews and pinning to the selected profile and installation. Late requests cannot change another profile's copy of the same extension.
- Fixed popup tab and window lookups so fill actions target the page that opened the extension.
- Added per-profile HTTP, SOCKS5 and system proxy choices. Existing profiles inherit the browser default until you choose an override. Restart Octane after changing manual settings.
- Added isolated WebView2 checks for concurrent proxy routes, persistence across restart, independent disconnect and targeted form filling. Provider accounts and remote exit regions require separate verification.

## 1.1.0 – Windows stability

- Fixed detection of trusted clicks and key presses for delayed sign-in popups on Chromium. Each gesture can authorize one delayed popup from the same document within five seconds.
- Return to the opener when a foreground popup closes itself. Keep a newer tab selection in place and leave self-closing callbacks and temporary download tabs out of Recently Closed.
- Added regression coverage for abrupt process exit with private browsing in front and for rotating a persistent HttpOnly cookie across three WebView2 restarts.
- Save the session as soon as the storage worker receives a new profile, reducing the risk of losing its profile ID and tabs during an early crash.
- Check the first request after a restart and cookie rotation in Windows session tests. Include the failing WebView2 registry step in startup diagnostics.

## 1.0.4 – Octane Browser

- Renamed Edenium to Octane Browser for Project Octane, retaining the existing logo and `app.edenium` profile identity.
- Isolated browser profiles, native secrets, extension services, content-filter identifiers, and protected work storage from Zephium.
- Disabled upstream Zephium self-updates until Octane Browser has its own signed release channel.
- Kept Zephium attribution and license files; hosted Zephium account and AI features remain integrations with upstream services.
