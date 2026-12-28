param(
    [Parameter(Mandatory=$true)][int]$RootProcessId,
    [ValidateRange(5,3600)][int]$Seconds = 60,
    [Parameter(Mandatory=$true)][string]$OutputDirectory
)
$ErrorActionPreference='Stop'
if (Test-Path -LiteralPath $OutputDirectory) { throw 'Use a new evidence directory.' }
$output=New-Item -ItemType Directory -Path $OutputDirectory
$rootProcess=Get-Process -Id $RootProcessId
$rootBirth=$rootProcess.StartTime
$binaryPath=$rootProcess.Path
if (!$binaryPath) { throw 'Cannot identify the browser process.' }
if (-not ('OctaneMetrics.ProcessTree' -as [type])) {
    Add-Type -Path (Join-Path $PSScriptRoot 'windows-process-tree.cs')
}
$cores=[Environment]::ProcessorCount
[ordered]@{
    binarySha256=(Get-FileHash -LiteralPath $binaryPath).Hash
    startedUtc=[DateTime]::UtcNow.ToString('o')
    sourceRevision=(& git rev-parse HEAD)
    sourceDirty=[bool](& git status --porcelain)
    rootProcessId=$RootProcessId
    cpu=$env:PROCESSOR_IDENTIFIER
    logicalProcessors=$cores
    os=[Environment]::OSVersion.Version.ToString()
    productVersion=$rootProcess.MainModule.FileVersionInfo.ProductVersion
    caveats=@('Full product process family, attached after launch; does not measure startup.', 'Sampled CPU lower bound; processes exiting between samples may be missed.', 'Private bytes are committed process memory; working sets double-count shared pages.', 'No wakeup or energy measurement. First CPU interval excluded.')
} | ConvertTo-Json -Depth 5 | Set-Content -LiteralPath (Join-Path $output.FullName 'metadata.json')
$clock=[Diagnostics.Stopwatch]::StartNew()
$previous=@{}
$lastAt=0.0
$rows=[Collections.Generic.List[object]]::new()
while ($clock.Elapsed.TotalSeconds -lt $Seconds) {
    $rootProcess.Refresh()
    if ($rootProcess.HasExited -or $rootProcess.StartTime -ne $rootBirth) { throw 'Measured process exited.' }
    $children=[OctaneMetrics.ProcessTree]::Children()
    $births=@{$RootProcessId=$rootBirth}
    $seen=[Collections.Generic.HashSet[int]]::new()
    $queue=[Collections.Generic.Queue[int]]::new()
    $queue.Enqueue($RootProcessId)
    $current=@{}; $cpuDelta=0.0; $private=0L; $working=0L; $incomplete=$false
    while ($queue.Count) {
        $processId=$queue.Dequeue()
        if (!$seen.Add($processId)) {continue}
        $child=$null
        try {
            $child=[Diagnostics.Process]::GetProcessById($processId)
            if ($child.StartTime -lt $births[$processId]) { $incomplete=$true; continue }
            if ($children.ContainsKey($processId)) {
                foreach ($id in $children[$processId]) {
                    $births[$id]=$child.StartTime
                    $queue.Enqueue($id)
                }
            }
            $key="$processId/$($child.StartTime.Ticks)"
            $cpu=$child.TotalProcessorTime.TotalSeconds
            if($previous.ContainsKey($key)) { $cpuDelta += [Math]::Max(0.0,$cpu-$previous[$key]) }
            elseif($rows.Count -gt 0 -and $child.StartTime -ge $previousWall) { $cpuDelta += $cpu }
            $current[$key]=$cpu
            $private += $child.PrivateMemorySize64
            $working += $child.WorkingSet64
        } catch {$incomplete=$true;continue} finally {if ($child) {$child.Dispose()}}
    }
    if (!$current.Count) {throw "No readable browser processes"}
    $previousWall=Get-Date
    $at=$clock.Elapsed.TotalSeconds
    $rows.Add([pscustomobject]@{elapsedSeconds=$at; intervalSeconds=$at-$lastAt; processCount=$current.Count; privateMiB=$private/1MB; workingSetMiB=$working/1MB; cpuSeconds=$cpuDelta; partial=$incomplete})
    $previous=$current; $lastAt=$at
    Start-Sleep -Milliseconds 1000
}
$rows | Export-Csv -LiteralPath (Join-Path $output.FullName 'samples.csv') -NoTypeInformation
$privateValues=@($rows.privateMiB | Sort-Object)
$lower=[int][Math]::Floor(($privateValues.Count-1)/2)
$upper=[int][Math]::Floor($privateValues.Count/2)
$summary=[ordered]@{
    samples=$rows.Count
    durationSeconds=$lastAt-$rows[0].elapsedSeconds
    medianPrivateMiB=($privateValues[$lower]+$privateValues[$upper])/2
    peakPrivateMiB=$privateValues[-1]
    cpuSeconds=($rows.cpuSeconds | Measure-Object -Sum).Sum
    processCount=$rows[-1].processCount
}
if ($rows.Count -lt 2 -or $summary.durationSeconds -le 0) { throw 'Insufficient samples.' }
$summary.cpuPercent=100*$summary.cpuSeconds/($cores*$summary.durationSeconds)
$summary.partialSamples=@($rows | Where-Object partial).Count
$summary.privateDeltaMiB=$rows[-1].privateMiB-$rows[0].privateMiB
$summary | ConvertTo-Json | Set-Content -LiteralPath (Join-Path $output.FullName 'summary.json')
$summary | ConvertTo-Json
