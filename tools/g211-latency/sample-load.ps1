# Samples a process's CPU and memory every IntervalMs for Seconds; writes JSON lines to Out (read-only observation).
param(
  [Parameter(Mandatory = $true)][int]$ProcessId,
  [int]$Seconds = 60,
  [int]$IntervalMs = 1000,
  [Parameter(Mandatory = $true)][string]$Out
)
$ErrorActionPreference = 'Stop'
$cores = [Environment]::ProcessorCount
$p = Get-Process -Id $ProcessId
$sw = [Diagnostics.Stopwatch]::StartNew()
$prevCpu = $p.TotalProcessorTime.TotalMilliseconds
$prevT = $sw.Elapsed.TotalMilliseconds
$lines = New-Object System.Collections.Generic.List[string]
for ($i = 1; $i -le [math]::Ceiling($Seconds * 1000 / $IntervalMs); $i++) {
  $target = $i * $IntervalMs
  $wait = $target - $sw.Elapsed.TotalMilliseconds
  if ($wait -gt 0) { Start-Sleep -Milliseconds ([int]$wait) }
  $p.Refresh()
  $cpu = $p.TotalProcessorTime.TotalMilliseconds
  $t = $sw.Elapsed.TotalMilliseconds
  $raw = 100.0 * ($cpu - $prevCpu) / ($t - $prevT)
  $prevCpu = $cpu; $prevT = $t
  $lines.Add((@{
    ts = [DateTimeOffset]::UtcNow.ToUnixTimeMilliseconds()
    cpuRawPct = [math]::Round($raw, 3)
    cpuNormPct = [math]::Round($raw / $cores, 3)
    workingSetMB = [math]::Round($p.WorkingSet64 / 1MB, 2)
    privateMB = [math]::Round($p.PrivateMemorySize64 / 1MB, 2)
    handles = $p.HandleCount
    threads = $p.Threads.Count
    cores = $cores
  } | ConvertTo-Json -Compress))
}
[IO.File]::WriteAllLines($Out, $lines)
