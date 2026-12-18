# Changelog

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
