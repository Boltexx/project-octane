#Requires -Version 5.1
# Local Windows verification. No downloads, browser launch or profile access.
[CmdletBinding()]
param(
    [string]$ToolRoot = (Join-Path $PSScriptRoot '..\target\spark-tools')
)
$ErrorActionPreference = 'Stop'
$out = [System.IO.Path]::GetFullPath((Join-Path $PSScriptRoot '..\target\spark'))
$originalPath = $env:PATH

function Invoke-Checked([string]$Program, [string[]]$Arguments) {
    & $Program @Arguments
    if ($LASTEXITCODE -ne 0) { throw "$Program failed with exit code $LASTEXITCODE" }
}

try {
    # Optional portable tools take precedence only for this process.
    foreach ($tool in 'gnat', 'gprbuild', 'gnatprove') {
        $bin = Join-Path $ToolRoot "$tool\bin"
        if (Test-Path -LiteralPath $bin -PathType Container) {
            $env:PATH = (Resolve-Path -LiteralPath $bin).Path + ';' + $env:PATH
        }
    }
    foreach ($tool in 'rustc', 'gnatls', 'gprbuild', 'gnatprove') {
        Get-Command $tool -CommandType Application -ErrorAction Stop | Out-Null
    }
    New-Item -ItemType Directory -Force -Path "$out\obj" | Out-Null
    $project = Join-Path $PSScriptRoot 'octane_security.gpr'
    $source = Join-Path $PSScriptRoot 'compare.rs'
    $flags = @('--edition', '2021', '-D', 'warnings', $source)

    Invoke-Checked 'rustc' ($flags + @('--test', '-o', "$out\policy_tests.exe"))
    Invoke-Checked "$out\policy_tests.exe"
    Invoke-Checked 'gnatprove' @('-P', $project, '-u', 'security.adb', '--mode=all',
        '--level=2', '--checks-as-errors=on', '--warnings=error', '--report=all', '-j2', '-f')
    Invoke-Checked 'gprbuild' @('-p', '-P', $project)
    Invoke-Checked 'rustc' ($flags + @('-o', "$out\compare.exe"))
    Invoke-Checked "$out\compare.exe" @("$out\oracle.exe")
} finally {
    $env:PATH = $originalPath
}
