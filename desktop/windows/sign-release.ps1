# Run only on the release workstation. The private key never goes into a
# package, command-line argument, build log or Git. Only the public key ships.
[CmdletBinding()]
param(
    [switch]$Initialize,
    [string]$Msi,
    [string]$Notes,
    [string]$OutputDirectory
)
$ErrorActionPreference='Stop'
Add-Type -AssemblyName System.Security
$root=(Resolve-Path -LiteralPath (Join-Path $PSScriptRoot '..\..')).Path
$cli=Join-Path $root 'node_modules\@tauri-apps\cli\tauri.js'
$pub=Join-Path $PSScriptRoot 'octane-update.pub'
$dir=Join-Path $root '.octane-signing'
$key=Join-Path $dir 'windows-x64.dpapi.local'
$utf8=[Text.UTF8Encoding]::new($false)
$scope=[Security.Cryptography.DataProtectionScope]::CurrentUser
if ($Initialize) {
    if ((Test-Path -LiteralPath $key) -or (Test-Path -LiteralPath $pub)) {throw 'Signing identity already exists. Refusing to rotate or overwrite it.'}
    if (!(Test-Path -LiteralPath $dir)) {[void](New-Item -ItemType Directory -Path $dir)}
    if ((Get-Item -LiteralPath $dir -Force).Attributes -band [IO.FileAttributes]::ReparsePoint) {throw 'Refusing redirected key storage.'}
    & git -C $root check-ignore -q -- '.octane-signing/windows-x64.dpapi.local'
    if ($LASTEXITCODE) {throw 'The key directory must be excluded from Git.'}
    $generated=@(& node.exe $cli signer generate --ci 2>$null)
    if ($LASTEXITCODE) {throw 'Key generation failed.'}
    $values=@($generated | Where-Object { $_ -match '^[A-Za-z0-9+/=]{120,}$' })
    if ($values.Count -ne 2 -or $values[0].Length -le $values[1].Length) {throw 'Unexpected signer output.'}
    if (!$utf8.GetString([Convert]::FromBase64String($values[1])).StartsWith('untrusted comment: minisign public key')) {throw 'Unexpected public key.'}
    $protected=[Security.Cryptography.ProtectedData]::Protect($utf8.GetBytes($values[0]),$null,$scope)
    [IO.File]::WriteAllBytes($key,$protected)
    [IO.File]::WriteAllText($pub,$values[1]+"`n",$utf8)
    Write-Output 'Initialized Windows user-protected update signing identity.'
    return
}
if (!$Msi -or !$OutputDirectory) {throw 'Supply -Msi and a fresh -OutputDirectory.'}
$msiFile=Get-Item -LiteralPath $Msi
if ($msiFile.Name -cnotmatch '^Octane-Browser-((?:0|[1-9]\d*)\.(?:0|[1-9]\d*)\.(?:0|[1-9]\d*))-x64\.msi$') {throw 'Expected versioned Octane x64 MSI.'}
$version=$Matches[1]
if ($msiFile.Length -gt 128MB -or $msiFile.Length -lt 1024) {throw 'Unexpected installer size.'}
if (Test-Path -LiteralPath $OutputDirectory) {throw 'Use a fresh destination.'}
if (!(Test-Path -LiteralPath $pub)) {throw 'Missing pinned signing identity.'}
if ($Notes) {
    $text=[IO.File]::ReadAllText((Resolve-Path -LiteralPath $Notes).Path)
    if ($utf8.GetByteCount($text) -gt 8192) {throw 'Release notes too long.'}
} else { $text='' }
$private=$utf8.GetString([Security.Cryptography.ProtectedData]::Unprotect([IO.File]::ReadAllBytes($key),$null,$scope))
$out=(New-Item -ItemType Directory -Path $OutputDirectory).FullName
$file=Join-Path $out $msiFile.Name
[IO.File]::Copy($msiFile.FullName,$file)
function New-OctaneSignature([string]$path) {
    $prior=$env:TAURI_SIGNING_PRIVATE_KEY
    $priorPassword=$env:TAURI_SIGNING_PRIVATE_KEY_PASSWORD
    try {
        $env:TAURI_SIGNING_PRIVATE_KEY=$private
        $env:TAURI_SIGNING_PRIVATE_KEY_PASSWORD=''
        & node.exe $cli signer sign --app-version $version $path 1>$null
        if ($LASTEXITCODE) {throw 'Signing failed.'}
        return [IO.File]::ReadAllText("$path.sig").Trim()
    } finally {
        $env:TAURI_SIGNING_PRIVATE_KEY=$prior
        $env:TAURI_SIGNING_PRIVATE_KEY_PASSWORD=$priorPassword
    }
}
$sig=New-OctaneSignature $file
$payload=[ordered]@{
    product='Octane Browser'
    target='windows-x86_64'
    version=$version
    signature=$sig
    notes=$text
} | ConvertTo-Json -Compress
$body=Join-Path $out 'octane-release.json'
[IO.File]::WriteAllText($body,$payload,$utf8)
$bound=New-OctaneSignature $body
$envelope=[ordered]@{payload=[Convert]::ToBase64String($utf8.GetBytes($payload));signature=$bound} | ConvertTo-Json -Compress
[IO.File]::WriteAllText((Join-Path $out 'octane-windows-x64.json'),$envelope,$utf8)
Write-Output "Signed Octane Browser $version. Verify the envelope and MSI with the release test before publishing."
