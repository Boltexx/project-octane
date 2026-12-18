# Octane Browser

<p align="center">
  <img src=".github/assets/edenium-logo.png" width="112" height="112" alt="Octane Browser logo" />
</p>

Octane Browser is the browser project of Project Octane. Formerly called Edenium, it is an independent fork of [Zephium Browser](https://github.com/zephium-browser/Zephium), with a custom browser interface and the existing Zephium Rust/Tauri browser runtime.

Octane Browser keeps its browsing data under the existing `app.edenium` identity so that Edenium profiles, cookies, bookmarks and extensions remain available. The release runs independently of Zephium accounts and hosted Work services. Automatic application updates are inactive until Octane Browser has its own signed release channel.

Extension support is inherited from the upstream project and varies by extension. Surfshark, Bitwarden, and other extensions have not been qualified by Octane Browser; do not assume compatibility until their acceptance tests pass.

## Build on Windows

Install Rust for the MSVC toolchain, Node.js and pnpm, the Visual Studio C++ build tools, and the Microsoft Edge WebView2 Runtime. Then run from this repository root:

```powershell
corepack enable
pnpm install --frozen-lockfile
pnpm -C frame check
pnpm -C desktop build
```

The Windows executable is `target/release/Octane Browser.exe`. The desktop bundle is produced by Tauri under `target/release/bundle/`. Build artifacts and dependency caches are ignored by Git.

Run the [Windows regression suite](docs/edenium-windows-qa.md) before publishing a build. The inherited GitHub release workflows are restricted to the upstream repository while Octane Browser's own release pipeline is pending.

## Upstream and licensing

The browser runtime and inherited source remain attributed to Zephium and its contributors. The existing `LICENSE`, bundled filter-list licenses, and notices are retained. The Zephium name and logo are not licensed under the upstream MPL; this fork uses the Octane Browser name and its own original logo. See `assets/blocker-seed/v1/NOTICE` for bundled filter-list attribution.

This project is not affiliated with or endorsed by the Zephium maintainer. Upstream source: <https://github.com/zephium-browser/Zephium>.
