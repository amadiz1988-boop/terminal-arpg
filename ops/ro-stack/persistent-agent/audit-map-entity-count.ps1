[CmdletBinding()]
param(
  [Parameter(Mandatory)]
  [ValidateRange(1, [int]::MaxValue)]
  [int]$Cid,

  [Parameter(Mandatory)]
  [ValidateScript({ Test-Path -LiteralPath $_ -PathType Leaf })]
  [string]$Who3LogPath,

  [ValidateRange(0, [int]::MaxValue)]
  [int]$ExpectedCount = 1
)

$ErrorActionPreference = 'Stop'

$lines = @(Get-Content -LiteralPath $Who3LogPath)
$summaryIndexes = for ($index = 0; $index -lt $lines.Count; $index++) {
  if ($lines[$index] -match '^\d+ players? found\.$') { $index }
}

if (-not $summaryIndexes) {
  throw "No complete @who3 snapshot found in $Who3LogPath"
}

$snapshotEnd = $summaryIndexes[-1]
$previousSummary = @($summaryIndexes | Where-Object { $_ -lt $snapshotEnd } | Select-Object -Last 1)
$snapshotStart = if ($previousSummary.Count) { $previousSummary[0] + 1 } else { 0 }
$snapshot = @($lines[$snapshotStart..$snapshotEnd])
$cidPattern = '^\(CID:' + [regex]::Escape([string]$Cid) + '/AID:\d+\)'
$matches = @($snapshot | Where-Object { $_ -match $cidPattern })
$matchingCount = $matches.Count
$duplicateDetected = $matchingCount -gt $ExpectedCount

$result = [ordered]@{
  CID = $Cid
  matching_entity_count = $matchingCount
  expected_count = $ExpectedCount
  duplicate_detected = $duplicateDetected
  authority_source = 'rAthena map-server pc_db via native @who3 mapit_getallusers snapshot'
  snapshot_total_players = [int]([regex]::Match($lines[$snapshotEnd], '^\d+').Value)
  evidence_log = (Resolve-Path -LiteralPath $Who3LogPath).Path
}

$result | ConvertTo-Json -Depth 3

if ($duplicateDetected) {
  exit 2
}
