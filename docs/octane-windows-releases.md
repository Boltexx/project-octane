# Octane Browser on Windows

## Updating to 1.9.0

Installed versions from 1.6.0 can use Settings > About once 1.9.0 is the latest public release. For the first upgrade from 1.4.2 or earlier, close Octane and run `Octane-Browser-1.9.0-x64.msi` once under the same
Windows account. The per-user upgrade replaces the program. It keeps
`%APPDATA%\OctaneBrowserData` separate from the installer. Close all windows
and wait for the process to exit before [backing up the whole folder](octane-performance.md#profile-migration-and-backups).

In Settings > General, open Windows Default apps and choose Octane. Windows
offers HTTP and HTTPS links, .htm, .html and .pdf. The installer registers
the options and leaves the existing choices alone. Local document previews
use isolated temporary WebView2 windows. They accept regular local HTML files
up to 8 MiB and PDF files up to 32 MiB. They block scripts, network content
and popups. A web app saved as HTML may therefore look different.

## Checking for a new build

Use Settings > About in the installed Windows x64 build. Automatic checks
start five minutes after launch, then repeat every six hours when enabled.
An interrupted upgrade may also retry its check during startup. The browser
downloads an eligible update and asks before closing to install. If saving
fails, keep Octane open and retry after saving. An interrupted installation
is rechecked against the current release before reuse. An offline, private
or unpublished feed cannot supply a trusted update. Development builds and
portable copies do not install updates.

The client retrieves
[the Windows release envelope](https://github.com/Boltexx/project-octane/releases/latest/download/octane-windows-x64.json).
It verifies the embedded payload signature, checks the product, target and
strictly increasing three-part version, derives the MSI URL for that tag,
limits HTTPS redirects to the project release path and GitHub asset servers, then checks the MSI signature and its signed filename and version. The
installer is checked again after orderly shutdown. The signing key used
by Octane releases is separate from Windows Authenticode. The current MSI
has no Authenticode certificate.

## Maintaining the release channel

The public key in `desktop/windows/octane-update.pub` is part of the browser.
Keep the matching encrypted private key in the ignored
`.octane-signing/windows-x64.dpapi.local` directory entry on the signing
workstation. Protect a backup of this file and the Windows user profile and
DPAPI keys required to recover it. The encrypted file alone is insufficient
on another account or PC. Losing the signing identity requires manual
distribution of a new trusted build. Never distribute the private key or
copy it into release assets. The initialization switch only applies when
creating a new identity before any build is distributed.

Build the [Windows MSI](octane-performance.md#building-the-windows-installer)
and check the version against the executable. In PowerShell from the project
root, supply the public release notes as a UTF-8 file. Use a fresh destination.

```powershell
$stage = 'target\signing-intermediates-1.9.0'
.\desktop\windows\sign-release.ps1 -Msi target\Octane-Browser-1.9.0-x64.msi -Notes target\octane-notes-1.9.0.md -OutputDirectory $stage
$env:OCTANE_RELEASE_DIR = (New-Item -ItemType Directory -Path 'target\release-1.9.0' -ErrorAction Stop).FullName
foreach ($file in 'Octane-Browser-1.9.0-x64.msi', 'Octane-Browser-1.9.0-x64.msi.sig', 'octane-windows-x64.json') {
    Copy-Item -LiteralPath (Join-Path $stage $file) -Destination $env:OCTANE_RELEASE_DIR -ErrorAction Stop
}
cargo test --locked -p zephium-desktop --lib -- --ignored --exact updates::channel::tests::verify_release_kit
```

The test checks the real local release and rejects modified content, equal
versions and downgrades. Stop on failure. Publish a stable GitHub Release
on the matching source tag `v1.9.0` with these three assets only.

- `Octane-Browser-1.9.0-x64.msi`
- `Octane-Browser-1.9.0-x64.msi.sig`
- `octane-windows-x64.json`

Keep each asset name and tag unchanged. Set the stable release as latest.
The release companion `desktop/windows/publish-release.mjs` takes the mode
(`--verify`, `--push` or `--publish`), version, commit ID and SHA-256 digests of the
Git bundle, MSI, JSON and MSI signature in that order. The verified source
bundle belongs under `target/Octane-1.9.0.bundle` and the three assets under
`target/release-1.9.0`. Use the versioned launcher prepared on the release
machine. Both upload modes require a public repository and authenticated
Git access. Use `target/Push-Octane-1.9.0.cmd` to push only the verified
source and tag. Select that tag in GitHub Releases, paste the contents of
`target/octane-notes-1.9.0.md`, attach all three assets from
`target/release-1.9.0` and publish a stable release as latest.

The optional `--publish` mode also handles release creation. With GitHub CLI signed in it checks the uploaded draft, publishes
it and checks the public downloads. Without that login it sends the source
and tag, then prints instructions for completing the release in the browser.

## Local recovery

Prepare this kit before removing an old installer. Use only the verified
MSIs from the release workstation. It is local and stays outside Git.

```powershell
.\desktop\windows\build-rollback.ps1 -PreviousMsi target\Octane-Browser-1.8.0-x64.msi -CurrentMsi target\Octane-Browser-1.9.0-x64.msi -OutputDirectory target\Octane-Rollback-1.9.0-to-1.8.0
.\target\Octane-Rollback-1.9.0-to-1.8.0\Restore-Octane.ps1 -DryRun
```

The default is verification only. For a deliberate return to 1.8.0, close
Octane, back up the entire profile and run the generated script with
`-Restore`. Read the confirmation carefully. The script checks the installed
version and both package hashes, removes the matching 1.9.0 installation and
installs the retained 1.8.0 MSI. If the older installation fails it attempts
to reinstall 1.9.0. This procedure restores application files only. Older
versions may be unable to use newer profile data.
