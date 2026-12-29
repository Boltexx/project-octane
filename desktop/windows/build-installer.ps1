#Requires -Version 5.1
# Builds a per-user Windows Installer package from a completed Octane Tauri
# release, then extracts and checks every payload file without installing it.
[CmdletBinding()]
param(
    [string]$WixDll = "$env:USERPROFILE\.nuget\packages\wixtoolset.sdk\5.0.2\tools\net6.0\wix.dll"
)
$ErrorActionPreference = 'Stop'
$root = (Resolve-Path -LiteralPath (Join-Path $PSScriptRoot '..\..')).Path
$target = (Resolve-Path -LiteralPath (Join-Path $root 'target')).Path
$manifest = Get-Content -Raw -LiteralPath (Join-Path $root 'desktop\Cargo.toml')
$versionMatch = [regex]::Match($manifest, '(?m)^version = "(\d+\.\d+\.\d+)"\s*$')
if (-not $versionMatch.Success) { throw 'Expected a stable three-part desktop version.' }
$version = $versionMatch.Groups[1].Value
$release = (Resolve-Path -LiteralPath (Join-Path $target "octane-$version\release")).Path
$exe = Get-Item -LiteralPath (Join-Path $release 'Octane Browser.exe')
if ($exe.VersionInfo.ProductName -ne 'Octane Browser' -or
    $exe.VersionInfo.ProductVersion -ne $version -or $exe.VersionInfo.FileVersion -ne $version) {
    throw 'The Windows product name or executable version does not match the release.'
}
$stream = [IO.BinaryReader]::new([IO.File]::OpenRead($exe.FullName))
try {
    $stream.BaseStream.Position = 0x3c
    $stream.BaseStream.Position = $stream.ReadInt32()
    if ($stream.ReadUInt32() -ne 0x4550 -or $stream.ReadUInt16() -ne 0x8664) {
        throw 'Expected a Windows x64 executable.'
    }
} finally { $stream.Dispose() }
$baseConfig = Get-Content -Raw -LiteralPath (Join-Path $root 'desktop\tauri.conf.json') | ConvertFrom-Json
if ($baseConfig.identifier -ne 'app.edenium') { throw 'Unexpected profile identity.' }
$wix = (Resolve-Path -LiteralPath $WixDll).Path
$out = Join-Path $target "Octane-Browser-$version-x64.msi"
if (Test-Path -LiteralPath $out) { throw "Output already exists at $out" }
$stamp = 'msi-check-' + [guid]::NewGuid().ToString('N')
$temp = (New-Item -ItemType Directory -Path (Join-Path $target $stamp)).FullName
$msi = Join-Path $temp 'Octane.msi'
$unpacked = Join-Path $temp 'unpacked'
$source = Join-Path $temp 'contents.wxs'
$payload = @{
    OctaneExe = 'Octane Browser.exe'
    OctaneIconFile = 'octane-browser-s2.ico'
    MPL = 'licenses\Zephium-MPL-2.0.txt'
    LuaLicense = 'licenses\Lua-MIT.txt'
    CC = 'licenses\blocker\CC-BY-SA-3.0.txt'
    GPL = 'licenses\blocker\GPL-3.0.txt'
    Notice = 'licenses\blocker\NOTICE.txt'
}
try {
    dotnet.exe $wix build (Join-Path $PSScriptRoot 'octane.wxs') -arch x64 -d "Version=$version" -d "Release=$release" -intermediateFolder (Join-Path $temp 'obj') -out $msi
    if ($LASTEXITCODE) { throw "WiX build failed ($LASTEXITCODE)." }
    dotnet.exe $wix msi decompile -x $unpacked -o $source $msi
    if ($LASTEXITCODE) { throw 'Cannot read back the completed Windows Installer package.' }
    $document = [xml][IO.File]::ReadAllText($source)
    $package = $document.Wix.Package
    if ($package.Scope -ne 'perUser' -or $package.Version -ne $version -or
        $package.UpgradeCode -ne '{2D5B7178-ABC7-4404-8484-26E18ACB829A}' -or
        $package.Name -ne 'Octane Browser') { throw 'Incorrect MSI product or scope.' }
    if (-not $package.MajorUpgrade.DowngradeErrorMessage -or
        $package.MajorUpgrade.AllowDowngrades -eq 'yes' -or
        $package.MajorUpgrade.AllowSameVersionUpgrades -eq 'yes') { throw 'Downgrade protection missing.' }
    $actions = $document.SelectNodes("//*[local-name()='CustomAction']")
    $restart = $document.SelectSingleNode("//*[local-name()='InstallExecuteSequence']/*[local-name()='Custom' and @Action='RestartOctaneUpdate']")
    $guard = 'OCTANEUPDATE = "1" AND WIX_UPGRADE_DETECTED AND NOT Installed AND NOT REMOVE AND NOT MsiRunningElevated'
    if ($actions.Count -ne 1 -or $actions[0].Id -ne 'RestartOctaneUpdate' -or
        $actions[0].FileRef -ne 'OctaneExe' -or $actions[0].GetAttribute('ExeCommand') -ne '' -or
        $actions[0].Return -ne 'asyncNoWait' -or $actions[0].Impersonate -eq 'no' -or
        $actions[0].Execute -in @('deferred','commit','rollback') -or
        $restart.After -ne 'InstallFinalize' -or $restart.Condition -cne $guard) {
        throw 'Unexpected installer launch action.'
    }
    $start = $document.SelectSingleNode("//*[local-name()='Shortcut' and @Id='OctaneMenu']")
    if ($start.Directory -ne 'ProgramMenuFolder' -or $start.Target -ne '[#OctaneExe]' -or
        $start.ShortcutProperty.Value -ne 'ProjectOctane.Browser') { throw 'Incorrect Start shortcut.' }
    # Validate what actually landed in MSI Registry, including the owner and
    # quoting. No edits to protocol/extension defaults, shared keys or UserChoice.
    $client = 'Software\Clients\StartMenuInternet\Octane Browser'
    $cap = "$client\Capabilities"
    $icon = '"[#OctaneExe]",0'
    $entries = @{
        'Software\RegisteredApplications|Octane Browser' = $cap
        "$client|" = 'Octane Browser'
        "$client\DefaultIcon|" = $icon
        "$client\shell\open\command|" = '"[#OctaneExe]"'
        "$cap|ApplicationName" = 'Octane Browser'
        "$cap|ApplicationDescription" = 'Octane Browser with separate profiles and Chrome extension support.'
        "$cap|ApplicationIcon" = $icon
        "$cap\StartMenu|StartMenuInternet" = 'Octane Browser'
        "$cap\URLAssociations|http" = 'OctaneBrowserURL'
        "$cap\URLAssociations|https" = 'OctaneBrowserURL'
        "$cap\FileAssociations|.htm" = 'OctaneBrowserHTML'
        "$cap\FileAssociations|.html" = 'OctaneBrowserHTML'
        "$cap\FileAssociations|.pdf" = 'OctaneBrowserPDF'
        'Software\Classes\OctaneBrowserURL|URL Protocol' = ''
    }
    $handlers = @{URL = 'Web Page'; HTML = 'HTML Document'; PDF = 'PDF Document'}
    foreach ($kind in $handlers.Keys) {
        $prog = "Software\Classes\OctaneBrowser$kind"
        $entries["$prog|"] = 'Octane Browser ' + $handlers[$kind]
        $entries["$prog\DefaultIcon|"] = $icon
        $flag = if ($kind -eq 'URL') { '--open-url' } else { '--open-document' }
        $entries["$prog\shell\open\command|"] = '"[#OctaneExe]" ' + $flag + ' "%1"'
    }
    if ($document.SelectSingleNode("//*[local-name()='RemoveRegistryKey' or local-name()='RemoveRegistryValue' or local-name()='RegistryKey']")) {
        throw 'Unexpected registry key operation.'
    }
    foreach ($row in $document.SelectNodes("//*[local-name()='RegistryValue']")) {
        if ($row.Root -ne 'HKCU') { throw 'Only per-user registry values are permitted.' }
        if ($row.Key -eq 'Software\Project Octane\Installer' -and
            $row.GetAttribute('Name') -in @('Version','License','BlockerLicense')) { continue }
        $key = $row.Key + '|' + $row.GetAttribute('Name')
        if ($row.ParentNode.Id -ne 'BrowserRegistration' -or $row.Type -ne 'string' -or
            -not $entries.ContainsKey($key) -or $row.GetAttribute('Value') -cne $entries[$key]) {
            throw "Unexpected browser registration at $key"
        }
        $entries.Remove($key)
    }
    if ($entries.Count) { throw "Missing browser registration: $($entries.Keys -join ', ')" }
    Write-Output 'Verified per-user browser registration and optional HTTP, HTTPS, HTML and PDF handlers.'
    $files = Join-Path $unpacked 'File'
    if (@(Get-ChildItem -LiteralPath $files -File).Count -ne $payload.Count) { throw 'Unexpected payload.' }
    foreach ($entry in $payload.GetEnumerator()) {
        $expected = Get-FileHash -LiteralPath (Join-Path $release $entry.Value)
        $actual = Get-FileHash -LiteralPath (Join-Path $files $entry.Key)
        if ($actual.Hash -ne $expected.Hash) { throw "Payload mismatch for $($entry.Value)" }
        Write-Output "Verified $($entry.Value)"
    }
    [IO.File]::Move($msi, $out)
    Get-FileHash -LiteralPath $out
} finally {
    # Never follow a redirected working directory when retiring scratch files.
    $resolved = (Resolve-Path -LiteralPath $temp).Path
    if ($resolved -eq (Join-Path $target $stamp) -and
        (Split-Path -Parent $resolved) -eq $target -and
        -not ((Get-Item -LiteralPath $resolved).Attributes -band [IO.FileAttributes]::ReparsePoint) -and
        -not (Get-ChildItem -LiteralPath $resolved -Recurse -Force -Attributes ReparsePoint | Select-Object -First 1)) {
        Remove-Item -LiteralPath $resolved -Recurse -Force
    }
}
