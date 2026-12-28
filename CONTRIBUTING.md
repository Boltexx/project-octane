# Contributing to Octane Browser

Project Octane develops Octane Browser in [Boltexx/project-octane](https://github.com/Boltexx/project-octane).
We welcome bug reports, documentation fixes, tests, and changes that improve browsing.
Please follow our [Code of Conduct](CODE_OF_CONDUCT.md).

## Where to start

- For a bug or feature request, [open an issue](https://github.com/Boltexx/project-octane/issues/new/choose). For a bug, include the Octane version, operating system, steps to reproduce, and expected and actual results. On Windows, include the WebView2 version if you know it.
- For a small fix, open a pull request directly. For a larger feature, an architectural change, or a change to defaults, discuss the approach in an issue first.
- For a vulnerability, follow the [private reporting instructions](SECURITY.md). Keep sensitive details out of issues and pull requests.
- For community concerns or private questions, email [info@project-octane.com](mailto:info@project-octane.com).

## Run Octane locally

Use the Rust toolchain in [rust-toolchain.toml](rust-toolchain.toml), the Node.js version in [.node-version](.node-version), and the pnpm version pinned in [package.json](package.json).
On Windows, install the Visual Studio C++ build tools and the Microsoft Edge WebView2 Runtime. On macOS, install the Xcode Command Line Tools.

From the repository root, run the following commands.

```sh
corepack enable
pnpm install --frozen-lockfile
pnpm dev
```

See the [Windows build instructions](README.md#build-on-windows) for a release build.
Use disposable profiles and test data for automated checks. Remove cookies, credentials, personal URLs, and other private data from logs and screenshots before sharing them.

## Make a focused change

Start a branch from `main` with a descriptive name such as `fix/extension-restart` or `docs/profile-backup`. Keep unrelated cleanup in a separate pull request.

- Follow the [architecture guide](docs/architecture.md). Keep platform calls and I/O outside core logic. Document the safety assumptions of any new `unsafe` block.
- For interface changes, read the [frame guide](frame/README.md) and [frontend contract](docs/frontend.md). Regenerate typed bindings from their source.
- Discuss new network requests, telemetry, or substantial dependencies before implementation. Explain the effect on privacy, startup time, memory, or download size where relevant.
- Preserve profile isolation and existing user data. For permission changes, test both allowed and denied actions and what happens after switching profiles. For migrations, test recovery from an interrupted operation.

## Test your changes

Run the checks relevant to the files you changed. For Rust, replace `zephium-engine` with the package you worked on. The workspace retains the original internal crate names.

```sh
cargo fmt --all --check
cargo clippy --workspace --all-targets --locked -- -D warnings
cargo test --locked -p zephium-engine
```

For frontend changes, run `pnpm --dir frame check`. Add a regression test for behavior changes.
For Windows browser features, use the relevant [regression checks](docs/edenium-windows-qa.md) and [extension checks](docs/windows-extension-qa.md).
Include any checks you could not run in your pull request.

## Submit a pull request

Target `main` in [Boltexx/project-octane](https://github.com/Boltexx/project-octane/pulls).
Use a [Conventional Commits](https://www.conventionalcommits.org/) title such as `fix(extensions): restore extensions after a restart`.
Complete the [pull request template](.github/PULL_REQUEST_TEMPLATE.md) with the problem, your change, and the platforms and tests you ran.
Link the issue if there is one. Include screenshots for visual changes and migration notes for changes to saved data.

## License

Contributions are licensed under the [Mozilla Public License 2.0](LICENSE).
Preserve the existing copyright and license notices and include the license and attribution for any third-party material you add.
