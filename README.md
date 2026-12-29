# Octane Browser

<p align="center">
  <img src="assets/brand/octane-s2.svg" width="112" height="112" alt="Octane Browser logo" />
</p>

Octane Browser is an independent, open-source web browser developed by Project Octane. It focuses on privacy, security, performance, and customization. Each browser profile has its own extensions, site permissions, and network settings.

[Download the latest Windows release](https://github.com/Boltexx/project-octane/releases/latest) or read about [signed updates](docs/octane-windows-releases.md). If you are upgrading from 1.4.2 or earlier, run the MSI once under the same Windows account.

## Profiles and privacy

Since 1.4.1, Octane stores Windows profiles in `%APPDATA%\OctaneBrowserData`. On first launch, Octane migrates the former Edenium profile folder from `%APPDATA%\app.edenium` and preserves the `app.edenium` application identity. See [profile migration and backups](docs/octane-performance.md#profile-migration-and-backups).

Open the shield beside the address bar to check [site protection](docs/adblock.md), pause or resume blocking for this host and hide individual elements. **Settings → Privacy** shows the installed filter lists, update status and blocked requests. Open site details to reset a single permission. Extension upgrades preserve the site restrictions of each profile.

On Windows, open **Extensions** in each regular profile to install Surfshark and Bitwarden independently. Each shortcut downloads the Store package for review. In **Settings → General → Network**, select **Use system proxy** for a profile where Surfshark should control routing, save, and restart Octane. Choose the location inside Surfshark. A manual HTTP or SOCKS5 proxy can also be saved per profile. **Use browser default** restores inheritance from the existing browser preference.

These settings affect browsing in the selected WebView2 profile. They do not configure a Windows VPN. Local tests cover proxy routing across restarts and password-manager popup targeting. Actual provider sign-in, exit regions and vault use require the [Windows extension checks](docs/windows-extension-qa.md).

## Lua automation

Open **Settings > Automation** in a regular profile. Pick an example, choose **Preview** and review each address before opening the tabs. [The Octane Lua API](docs/octane-automation.md) covers scripts, inputs and limits. Lua runs in a separate process and ships with Octane.

## Build on Windows

Install Rust for the MSVC toolchain, Node.js and pnpm, the Visual Studio C++ build tools, and the Microsoft Edge WebView2 Runtime. Then run from this repository root:

```powershell
corepack enable
pnpm install --frozen-lockfile
pnpm -C frame check
pnpm -C desktop build
```

The Windows executable is `target/release/Octane Browser.exe`. The desktop bundle is produced by Tauri under `target/release/bundle/`. Build artifacts and dependency caches are ignored by Git.

Run the [Windows regression suite](docs/edenium-windows-qa.md) before publishing a build. Use the [Octane release procedure](docs/octane-windows-releases.md) for the installable MSI, release signatures and rollback kit.

The [local security checks](verification/README.md) prove contracts on Ada/SPARK models and compare them with Octane's Rust decisions for Windows updates, site permissions and extension updates. The Ada tools are only needed for verification.

## Contributing and contact

Read the [contribution guide](CONTRIBUTING.md) and [Code of Conduct](CODE_OF_CONDUCT.md). Use [GitHub Issues](https://github.com/Boltexx/project-octane/issues) for bugs and feature requests. Report vulnerabilities privately using the [security policy](SECURITY.md).

Contact Project Octane at [info@project-octane.com](mailto:info@project-octane.com).

## Acknowledgements and licensing

Octane Browser began as a fork of [Zephium Browser](https://github.com/zephium-browser/Zephium). We thank crynta and the Zephium contributors for the Rust and Tauri browser runtime and other code that Octane continues to use. Project Octane develops and releases the browser independently, without affiliation with or endorsement by Zephium.

The source is available under the [Mozilla Public License 2.0](LICENSE). The license does not grant rights to the Zephium name or logo. Octane uses its own branding. See the [filter list notices](assets/blocker-seed/v1/NOTICE) and [Lua license](vendor/lua-5.4.9/LICENSE.txt) for attribution and separate licenses.
