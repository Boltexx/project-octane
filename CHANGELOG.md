# Changelog

## Unreleased

- Save the session as soon as the storage worker receives a new profile, reducing the risk of losing its profile ID and tabs during an early crash.
- Check the first request after a restart and cookie rotation in Windows session tests. Include the failing WebView2 registry step in startup diagnostics.
- Renamed Edenium to Octane Browser for Project Octane, retaining the existing logo and `app.edenium` profile identity.
- Isolated browser profiles, native secrets, extension services, content-filter identifiers, and protected work storage from Zephium.
- Disabled upstream Zephium self-updates until Octane Browser has its own signed release channel.
- Kept Zephium attribution and license files; hosted Zephium account and AI features remain integrations with upstream services.
