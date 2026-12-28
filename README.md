# Octane Browser

<p align="center">
  <img src=".github/assets/edenium-logo.png" width="112" height="112" alt="Octane Browser logo" />
</p>

Octane Browser is the browser project of Project Octane. Formerly called Edenium, it is an independent fork of [Zephium Browser](https://github.com/zephium-browser/Zephium), with a custom browser interface and the existing Zephium Rust/Tauri browser runtime.

Windows builds from 1.4.1 store browser profiles in `%APPDATA%\OctaneBrowserData`. The first launch renames the existing `%APPDATA%\app.edenium` folder automatically and preserves the `app.edenium` application identity. See [profile migration and backups](docs/octane-performance.md#profile-migration-and-backups). The release runs independently of Zephium accounts and hosted Work services. The 1.6.0 Windows x64 MSI registers Octane as an available browser and adds [signed Octane updates](docs/octane-windows-releases.md). Versions through 1.4.2 require one manual MSI upgrade.

In 1.7.0, open the shield beside the address bar to check [site protection](docs/adblock.md), pause or resume blocking for this host and hide individual elements. **Settings → Privacy** shows the installed filter lists, update status and blocked requests. Open site details to reset a single permission. Extension upgrades preserve the site restrictions of each profile.

On Windows, open **Extensions** in each regular profile to install Surfshark and Bitwarden independently. Each shortcut downloads the Store package for review. In **Settings → General → Network**, select **Use system proxy** for a profile where Surfshark should control routing, save, and restart Octane. Choose the location inside Surfshark. A manual HTTP or SOCKS5 proxy can also be saved per profile. **Use browser default** restores inheritance from the existing browser preference.

These settings affect browsing in the selected WebView2 profile. They do not configure a Windows VPN. Local tests cover proxy routing across restarts and password-manager popup targeting. Actual provider sign-in, exit regions and vault use require the [Windows extension checks](docs/windows-extension-qa.md).

## Build on Windows

Install Rust for the MSVC toolchain, Node.js and pnpm, the Visual Studio C++ build tools, and the Microsoft Edge WebView2 Runtime. Then run from this repository root:

```powershell
corepack enable
pnpm install --frozen-lockfile
pnpm -C frame check
pnpm -C desktop build
```

The Windows executable is `target/release/Octane Browser.exe`. The desktop bundle is produced by Tauri under `target/release/bundle/`. Build artifacts and dependency caches are ignored by Git.

Run the [Windows regression suite](docs/edenium-windows-qa.md) before publishing a build. Use the [Octane release procedure](docs/octane-windows-releases.md) for the installable MSI, release signatures and rollback kit. The inherited Zephium release workflows are restricted to the upstream repository.

## Upstream and licensing

The browser runtime and inherited source remain attributed to Zephium and its contributors. The existing `LICENSE`, bundled filter-list licenses, and notices are retained. The Zephium name and logo are not licensed under the upstream MPL; this fork uses the Octane Browser name and its own original logo. See `assets/blocker-seed/v1/NOTICE` for bundled filter-list attribution.

This project is not affiliated with or endorsed by the Zephium maintainer. Upstream source: <https://github.com/zephium-browser/Zephium>.
