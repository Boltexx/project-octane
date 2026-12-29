# Security checks on Windows

Run `.\verification\verify.ps1` in PowerShell from the repository root. This checks the production Rust policies, proves contracts in [Security](spark/security.ads) with GNATprove, builds the Ada test driver with assertions enabled and compares its decisions with Rust. An unproved check, tool failure, malformed reply or mismatch fails the run. Results and executables go in `target/spark`.

Use the Rust MSVC toolchain and the following Windows x64 tools on PATH. Alternatively, extract the top-level directory of each archive into the corresponding folder under `target/spark-tools` so each folder contains its own `bin` directory. Pass `-ToolRoot` to use another parent directory. Check each archive with `Get-FileHash -Algorithm SHA256` before extracting it.

| Tool and folder | Archive SHA-256 |
| --- | --- |
| [gnat-16.1.0-1](https://github.com/alire-project/GNAT-FSF-builds/releases/download/gnat-16.1.0-1/gnat-x86_64-windows64-16.1.0-1.tar.gz) in `gnat` | `bbd696339184ec0301fad1ec6170e8eedb03b83665e2bb3a52571d5fbf064cf9` |
| [gnatprove-16.1.0-1](https://github.com/alire-project/GNAT-FSF-builds/releases/download/gnatprove-16.1.0-1/gnatprove-x86_64-windows64-16.1.0-1.tar.gz) in `gnatprove` | `f3c62ad924a9d8a887a666fe96b9e7cfaac55579dd872ddd17dd0cf63674fe45` |
| [gprbuild-26.0.0-1](https://github.com/alire-project/GNAT-FSF-builds/releases/download/gprbuild-26.0.0-1/gprbuild-x86_64-windows64-26.0.0-1.tar.gz) in `gprbuild` | `68a6817f712810ff154653b0bf95d8cef5d23117f90fb8d89b3d22d0de560826` |

The script runs offline and changes PATH only for its own process. It leaves installations, profiles and signing keys alone. Octane builds and runs without the verification toolchain.

## What the proof covers

GNATprove checks the [SPARK implementation](spark/security.adb) against its postconditions and checks for runtime errors. Only this package is in the proof. [The test driver](spark/oracle.adb) reads integer inputs from [the Rust runner](compare.rs), which compiles the browser's policy modules directly. The runner compares 11,297 decisions.

| Policy | Model and comparison boundary | Cases |
| --- | --- | ---: |
| [Windows installer](../desktop/src/updates/channel/policy.rs) | The model proves strict ordering over all 8.8.16 versions. The runner pairs 16 sample versions with all eight combinations of clean shutdown, matching signed identity and MSI header. | 2,048 |
| [Site authority](../crates/zephium-app/src/shell/site_permissions/policy.rs) | Absent, matching or other focused profile, and every combination of persistence, deletion quarantine and supported permission. | 24 |
| Site edits | Absent, denied or allowed before and after the edit. Rust also checks that a different port or permission cannot select the wrong grant. | 9 |
| [Automatic extension updates](../desktop/src/webext/imp/updates/policy.rs) | Every combination of ten conditions for profile, installation, snapshot, source, publisher, review and native messaging. | 1,024 |
| Extension permissions | All subsets of three names in each of two separate domains, permissions and hosts, with a known or missing permission baseline. | 8,192 |

Agreement on these inputs is a regression check. It does not prove equivalence for arbitrary Rust inputs. The model assumes correct signature verification, version parsing, profile and origin comparisons, storage, locking and WebView2 behavior. Keep the host integration tests and [Windows regression suite](../docs/edenium-windows-qa.md) in the release process.

To run the Rust tests for the affected packages separately, use

```powershell
cargo test --locked -p zephium-desktop -p zephium-app --lib
```
