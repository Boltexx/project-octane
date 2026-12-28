#Requires -Version 5.1
# Local packaging only. Supply trusted release MSIs produced by build-installer.ps1.
[CmdletBinding()]
param(
    [Parameter(Mandatory)][string]$PreviousMsi,
    [Parameter(Mandatory)][string]$CurrentMsi,
    [Parameter(Mandatory)][string]$OutputDirectory,
    [string]$WixDll = "$env:USERPROFILE\.nuget\packages\wixtoolset.sdk\5.0.2\tools\net6.0\wix.dll"
)
$ErrorActionPreference = 'Stop'
$target = (Resolve-Path -LiteralPath (Join-Path $PSScriptRoot '..\..\target')).Path
$out = $ExecutionContext.SessionState.Path.GetUnresolvedProviderPathFromPSPath($OutputDirectory)
if (!$out.StartsWith($target + '\', [StringComparison]::OrdinalIgnoreCase) -or
    (Test-Path -LiteralPath $out)) { throw 'Choose a new directory under target.' }
$wix = (Resolve-Path -LiteralPath $WixDll).Path

function Read-OctanePackage([string]$Path, [string]$Version) {
    $file = Get-Item -LiteralPath $Path
    if ($file.Extension -ne '.msi' -or $file.PSIsContainer) { throw 'Expected an MSI file.' }
    $digest = (Get-FileHash -LiteralPath $file.FullName -Algorithm SHA256).Hash
    $xml = Join-Path $target ('rollback-readback-' + [guid]::NewGuid().ToString('N') + '.wxs')
    try {
        & dotnet.exe $wix msi decompile -o $xml $file.FullName | Out-Host
        if ($LASTEXITCODE) { throw "WiX could not read $Version." }
        $doc = [xml][IO.File]::ReadAllText($xml)
        $package = $doc.Wix.Package
        $exe = $doc.SelectSingleNode("//*[local-name()='Component' and @Id='Browser' and @Bitness='always64']/*[local-name()='File' and @Id='OctaneExe' and @Name='Octane Browser.exe']")
        if (!$exe -or $package.Scope -ne 'perUser' -or $package.Name -ne 'Octane Browser' -or
            $package.Manufacturer -ne 'Project Octane' -or $package.Version -ne $Version -or
            $package.UpgradeCode -ne '{2D5B7178-ABC7-4404-8484-26E18ACB829A}' -or
            $package.ProductCode -notmatch '^\{[0-9a-f]{8}(-[0-9a-f]{4}){3}-[0-9a-f]{12}\}$') {
            throw "Expected the per-user Octane Browser $Version x64 package."
        }
        return @{ Path = $file.FullName; Code = $package.ProductCode; Hash = $digest }
    } finally {
        if (Test-Path -LiteralPath $xml) { Remove-Item -LiteralPath $xml }
    }
}

$previous = Read-OctanePackage $PreviousMsi '1.4.2'
$current = Read-OctanePackage $CurrentMsi '1.6.0'
if ($previous.Code -eq $current.Code) { throw 'MSI product codes must differ.' }
$template = @'
#Requires -Version 5.1
# Run without arguments or with -DryRun to verify the two local installers only.
[CmdletBinding(DefaultParameterSetName='Verify')]
param(
    [Parameter(ParameterSetName='Verify')][switch]$DryRun,
    [Parameter(ParameterSetName='Apply',Mandatory)][switch]$Restore
)
$ErrorActionPreference = 'Stop'
$previous = Join-Path $PSScriptRoot 'Octane-Browser-1.4.2-x64.msi'
$current = Join-Path $PSScriptRoot 'Octane-Browser-1.6.0-x64.msi'
$oldCode = '@OLD_CODE@'
$newCode = '@NEW_CODE@'
$msiexec = Join-Path ([Environment]::SystemDirectory) 'msiexec.exe'
$exe = Join-Path ([Environment]::GetFolderPath('LocalApplicationData')) 'Programs\Octane Browser\Octane Browser.exe'

function Assert-OctaneClosed {
    foreach ($name in 'Octane Browser','OctaneBrowser','zephium-desktop') {
        if ([Diagnostics.Process]::GetProcessesByName($name).Length) { throw 'Close Octane Browser before continuing.' }
    }
}
function Assert-OctaneInstalled([string]$Code, [string]$Version) {
    $entry = Get-ItemProperty -LiteralPath "HKCU:\Software\Microsoft\Windows\CurrentVersion\Uninstall\$Code"
    $info = (Get-Item -LiteralPath $exe).VersionInfo
    if ($entry.DisplayName -ne 'Octane Browser' -or $entry.DisplayVersion -ne $Version -or
        $entry.Publisher -ne 'Project Octane' -or $info.ProductName -ne 'Octane Browser' -or
        $info.ProductVersion -ne $Version -or $info.FileVersion -ne $Version) {
        throw "Expected the exact per-user Octane Browser $Version installation."
    }
}
function Invoke-OctaneMsi([string]$Operation, [string]$Package) {
    Assert-OctaneClosed
    $arguments = @($Operation, ('"' + $Package + '"'), '/passive', '/norestart', 'MSIRESTARTMANAGERCONTROL=Disable')
    $job = Start-Process -FilePath $msiexec -ArgumentList $arguments -WindowStyle Hidden -Wait -PassThru
    if ($job.ExitCode -eq 3010) { Write-Warning 'Windows requires a restart.' }
    elseif ($job.ExitCode -ne 0) { throw "Windows Installer failed with code $($job.ExitCode)." }
}

# Keep both verified files open against replacement throughout the operation.
$locks = @()
try {
    foreach ($pair in @(@($previous,'@OLD_HASH@'), @($current,'@NEW_HASH@'))) {
        $stream = [IO.File]::Open($pair[0], 'Open', 'Read', 'Read')
        $locks += $stream
        if ((Get-FileHash -Algorithm SHA256 -InputStream $stream).Hash -cne $pair[1]) {
            throw "Installer checksum mismatch for $($pair[0])."
        }
    }
    Write-Host 'Both local Octane installers verified. Restore changes the application only.'
    Write-Warning 'Close Octane and back up %APPDATA%\OctaneBrowserData and any legacy app.edenium folder first. Older versions may not read newer profile data.'
    if (!$Restore) {
        Write-Host 'Dry run complete. No installation changes made. Use -Restore only after backing up.'
        return
    }
    Assert-OctaneClosed
    Assert-OctaneInstalled $newCode '1.6.0'
    Write-Host 'This will uninstall 1.6.0, install 1.4.2 and attempt to reinstall 1.6.0 if installation fails.'
    if ((Read-Host 'Type RESTORE 1.4.2 to confirm the backup and proceed') -cne 'RESTORE 1.4.2') {
        throw 'Cancelled. No changes made.'
    }
    Assert-OctaneInstalled $newCode '1.6.0'
    Invoke-OctaneMsi '/x' $newCode
    try {
        Invoke-OctaneMsi '/i' $previous
        Assert-OctaneInstalled $oldCode '1.4.2'
        Write-Host 'Restored Octane Browser 1.4.2.'
    } catch {
        $reason = $_.Exception.Message
        Write-Warning "Restore failed. Attempting to reinstall 1.6.0. $reason"
        Invoke-OctaneMsi '/i' $current
        Assert-OctaneInstalled $newCode '1.6.0'
        throw 'Restore failed. Octane Browser 1.6.0 was reinstalled.'
    }
} finally {
    foreach ($stream in $locks) { $stream.Dispose() }
}
'@

$null = New-Item -ItemType Directory -Path $out
[IO.File]::Copy($previous.Path, (Join-Path $out 'Octane-Browser-1.4.2-x64.msi'))
[IO.File]::Copy($current.Path, (Join-Path $out 'Octane-Browser-1.6.0-x64.msi'))
$script = $template.Replace('@OLD_CODE@', $previous.Code).Replace('@NEW_CODE@', $current.Code)
$script = $script.Replace('@OLD_HASH@', $previous.Hash).Replace('@NEW_HASH@', $current.Hash)
$restore = Join-Path $out 'Restore-Octane.ps1'
[IO.File]::WriteAllText($restore, $script, [Text.Encoding]::ASCII)
& $restore -DryRun
Write-Host "Rollback kit created at $out"
