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
    $start = $document.SelectSingleNode("//*[local-name()='Shortcut' and @Id='OctaneMenu']")
    if ($start.Directory -ne 'ProgramMenuFolder' -or $start.Target -ne '[#OctaneExe]' -or
        $start.ShortcutProperty.Value -ne 'ProjectOctane.Browser') { throw 'Incorrect Start shortcut.' }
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
