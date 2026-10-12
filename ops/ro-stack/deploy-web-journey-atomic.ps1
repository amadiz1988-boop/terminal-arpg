[CmdletBinding()]
param(
  [Parameter(Mandatory = $true)][string]$CandidateRoot,
  [Parameter(Mandatory = $true)][string]$ProductionRoot,
  [Parameter(Mandatory = $true)][hashtable]$ExpectedProductionHashes,
  [Parameter(Mandatory = $true)][hashtable]$ExpectedCandidateHashes,
  [string]$RestartTaskName = 'GhostIslandRO-CanonicalDashboard'
)

$ErrorActionPreference = 'Stop'
$authorized = @(
  'ops/ro-stack/dashboard.mjs',
  'ops/ro-stack/persistent-agent/map-route.mjs',
  'ops/ro-stack/persistent-agent/relocation-executor.mjs'
)
$root = (Resolve-Path -LiteralPath $ProductionRoot).Path
$candidate = (Resolve-Path -LiteralPath $CandidateRoot).Path
$backup = Join-Path ([IO.Path]::GetTempPath()) "web-journey-atomic-backup-$([guid]::NewGuid().ToString('N'))"
$staged = Join-Path ([IO.Path]::GetTempPath()) "web-journey-atomic-stage-$([guid]::NewGuid().ToString('N'))"
$changed = @()

function Hash-File([string]$path) { (Get-FileHash -LiteralPath $path -Algorithm SHA256).Hash.ToUpperInvariant() }
function Full([string]$base, [string]$relative) { Join-Path $base ($relative -replace '/', '\') }
function Assert-Hash([string]$label, [string]$actual, [string]$expected) {
  if ($actual -ne $expected) { throw "$label expected=$expected actual=$actual" }
}

try {
  New-Item -ItemType Directory -Force -Path $backup, $staged | Out-Null
  foreach ($relative in $authorized) {
    $source = Full $candidate $relative
    $target = Full $root $relative
    if (-not (Test-Path -LiteralPath $source -PathType Leaf)) { throw "CANDIDATE_MISSING:$relative" }
    if (-not (Test-Path -LiteralPath $target -PathType Leaf)) { throw "PRODUCTION_MISSING:$relative" }
    Assert-Hash "PRODUCTION_PREIMAGE:$relative" (Hash-File $target) $ExpectedProductionHashes[$relative]
    Assert-Hash "CANDIDATE_HASH:$relative" (Hash-File $source) $ExpectedCandidateHashes[$relative]
    $stagePath = Full $staged $relative
    New-Item -ItemType Directory -Force -Path (Split-Path -Parent $stagePath) | Out-Null
    Copy-Item -LiteralPath $source -Destination $stagePath
    $backupPath = Full $backup $relative
    New-Item -ItemType Directory -Force -Path (Split-Path -Parent $backupPath) | Out-Null
    Copy-Item -LiteralPath $target -Destination $backupPath
  }
  foreach ($relative in $authorized) {
    $target = Full $root $relative
    $stagePath = Full $staged $relative
    Move-Item -LiteralPath $stagePath -Destination $target -Force
    $changed += $relative
  }
  foreach ($relative in $authorized) {
    Assert-Hash "DEPLOYED_HASH:$relative" (Hash-File (Full $root $relative)) $ExpectedCandidateHashes[$relative]
  }
  Start-ScheduledTask -TaskName $RestartTaskName
  $deadline = (Get-Date).AddSeconds(30)
  do {
    Start-Sleep -Milliseconds 500
    try { $health = Invoke-RestMethod 'http://127.0.0.1:8788/api/internal/health' -TimeoutSec 2; $probe = Invoke-RestMethod 'http://127.0.0.1:8788/api/internal/probe' -TimeoutSec 2 } catch { $health = $null; $probe = $null }
  } while ((-not $health -or -not $probe) -and (Get-Date) -lt $deadline)
  if (-not $health -or -not $probe) { throw 'DASHBOARD_HEALTH_OR_PROBE_FAILED' }
  [pscustomobject]@{ RESULT = 'PASS'; AUTHORIZED_FILE_SET = $authorized; BACKUP = $backup; HEALTH = 200; PROBE = 200; DEPLOYED_HASHES = $ExpectedCandidateHashes } | ConvertTo-Json -Depth 6
} catch {
  foreach ($relative in $changed) {
    $backupPath = Full $backup $relative
    if (Test-Path -LiteralPath $backupPath -PathType Leaf) { Copy-Item -LiteralPath $backupPath -Destination (Full $root $relative) -Force }
  }
  if ($changed.Count -gt 0) { try { Start-ScheduledTask -TaskName $RestartTaskName } catch {} }
  throw
}
