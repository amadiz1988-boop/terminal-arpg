[CmdletBinding()]
param(
  [string]$MariaDbClient = 'mariadb',
  [string]$DefaultsExtraFile = '',
  [string]$DatabaseHost = '127.0.0.1',
  [int]$DatabasePort = 3306,
  [string]$DatabaseName = 'ragnarok',
  [string[]]$MapLogPath = @(),
  [string[]]$CharLogPath = @(),
  [string[]]$OpenKoreLogPath = @(),
  [int[]]$AllowlistedCharId = @(),
  [string]$RewardBaselinePath = '',
  [string]$OutputPath = '',
  [switch]$CaptureRewardBaseline,
  [switch]$DescribeOnly
)

$ErrorActionPreference = 'Stop'
$releaseSha = '440d752ac9d98d1237bcf69505bedc04e2198ae6'
$rewardIds = @(5583, 2560, 2456, 15009)

$coverage = @(
  [ordered]@{ metric='active_agent_count'; class='DIRECT'; source='persistent_agent_state' },
  [ordered]@{ metric='active_auto_quest_count'; class='DIRECT'; source='persistent_agent_state' },
  [ordered]@{ metric='ownership_claim_failures'; class='DIRECT'; source='persistent_agent_command' },
  [ordered]@{ metric='ownership_release_failures'; class='DIRECT'; source='persistent_agent_command' },
  [ordered]@{ metric='cas_revision_conflicts'; class='DERIVABLE'; source='command reason_code plus *_CAS_FAILED log signatures' },
  [ordered]@{ metric='restart_recovery_count'; class='DIRECT'; source='persistent_agent_rollout_event' },
  [ordered]@{ metric='stale_callback_rejection'; class='DERIVABLE'; source='QUEST_NAVIGATION_STALE_RESULT_DISCARDED logs' },
  [ordered]@{ metric='duplicate_entity_detection'; class='DERIVABLE'; source='native @who3 mapit_getallusers pc_db snapshot parsed by audit-map-entity-count.ps1' },
  [ordered]@{ metric='reward_duplicate_detection'; class='DERIVABLE'; source='native inventory compared with captured pre-rollout baseline' },
  [ordered]@{ metric='route_failure'; class='DERIVABLE'; source='state failure codes plus route failure logs' },
  [ordered]@{ metric='quest_stuck_duration'; class='DERIVABLE'; source='state updated_at plus revision/phase log history' },
  [ordered]@{ metric='quarantine_count'; class='DIRECT'; source='persistent_agent_state' },
  [ordered]@{ metric='openkore_collision'; class='DERIVABLE'; source='command reason_code plus OpenKore/login logs' },
  [ordered]@{ metric='second_map_server_collision'; class='DERIVABLE'; source='DUPLICATE_OWNERSHIP and runtime instance logs' },
  [ordered]@{ metric='crash_leak_signal'; class='DERIVABLE'; source='process state plus crash and memory-manager logs' }
)

if ($DescribeOnly) {
  [ordered]@{ release_sha=$releaseSha; coverage=$coverage } | ConvertTo-Json -Depth 6
  exit 0
}

if ($DefaultsExtraFile -and -not (Test-Path -LiteralPath $DefaultsExtraFile -PathType Leaf)) {
  throw "MariaDB defaults file does not exist: $DefaultsExtraFile"
}

function Invoke-ReadOnlySql {
  param([Parameter(Mandatory)][string]$Query)
  $normalized = $Query.Trim()
  if ($normalized -notmatch '^(?is)(SELECT|WITH|SHOW)\b' -or
      $normalized -match '(?is)\b(INSERT|UPDATE|DELETE|REPLACE|ALTER|DROP|TRUNCATE|CREATE|GRANT|REVOKE|CALL|LOAD)\b') {
    throw 'Audit helper rejected a non-read-only SQL statement.'
  }
  $arguments = @('--protocol=tcp', '-h', $DatabaseHost, '-P', [string]$DatabasePort, '-N', '-B')
  if ($DefaultsExtraFile) {
    $arguments = @("--defaults-extra-file=$DefaultsExtraFile") + $arguments
  }
  $arguments += @($DatabaseName, '-e', $normalized)
  $result = & $MariaDbClient @arguments 2>&1
  if ($LASTEXITCODE -ne 0) {
    throw "Read-only MariaDB query failed: $result"
  }
  return @($result)
}

function Invoke-ReadOnlyScalarInt {
  param([Parameter(Mandatory)][string]$Query)
  $rows = @(Invoke-ReadOnlySql $Query)
  if ($rows.Count -ne 1 -or [string]::IsNullOrWhiteSpace([string]$rows[0])) {
    throw "Read-only MariaDB scalar query returned $($rows.Count) rows."
  }
  return [int]([string]$rows[0]).Trim()
}

function Read-AllLogs {
  param([string[]]$Paths)
  $lines = [Collections.Generic.List[string]]::new()
  foreach ($path in $Paths) {
    if (Test-Path -LiteralPath $path -PathType Leaf) {
      foreach ($line in Get-Content -LiteralPath $path) { $lines.Add($line) }
    }
  }
  return ,$lines
}

function Count-Matches {
  param([Collections.Generic.List[string]]$Lines, [string]$Pattern)
  return @($Lines | Select-String -Pattern $Pattern).Count
}

$cidFilter = if ($AllowlistedCharId.Count) {
  ' AND char_id IN (' + (($AllowlistedCharId | Sort-Object -Unique) -join ',') + ')'
} else { '' }
$cidFilterState = if ($AllowlistedCharId.Count) {
  ' AND s.char_id IN (' + (($AllowlistedCharId | Sort-Object -Unique) -join ',') + ')'
} else { '' }

if ($CaptureRewardBaseline) {
  if (-not $RewardBaselinePath) {
    throw '-CaptureRewardBaseline requires -RewardBaselinePath.'
  }
  if (-not $AllowlistedCharId.Count) {
    throw '-CaptureRewardBaseline requires at least one -AllowlistedCharId.'
  }
  $characters = foreach ($charId in ($AllowlistedCharId | Sort-Object -Unique)) {
    $rewards = [ordered]@{}
    foreach ($itemId in $rewardIds) {
      $rewards["$itemId"] = Invoke-ReadOnlyScalarInt "SELECT COALESCE(SUM(amount),0) FROM inventory WHERE char_id=$charId AND nameid=$itemId;"
    }
    [ordered]@{ char_id=[int]$charId; rewards=$rewards }
  }
  $baseline = [ordered]@{
    captured_at = (Get-Date).ToUniversalTime().ToString('o')
    release_sha = $releaseSha
    characters = @($characters)
  }
  $parent = Split-Path -Parent $RewardBaselinePath
  if ($parent) { New-Item -ItemType Directory -Path $parent -Force | Out-Null }
  $json = $baseline | ConvertTo-Json -Depth 8
  [IO.File]::WriteAllText($RewardBaselinePath, $json + "`n", [Text.UTF8Encoding]::new($false))
  $json
  exit 0
}

$activeAgents = Invoke-ReadOnlyScalarInt "SELECT COUNT(*) FROM persistent_agent_state WHERE agent_enabled=1 AND control_owner='SERVER_AGENT' AND ownership_state='SERVER_AGENT'$cidFilter;"
$activeQuest = Invoke-ReadOnlyScalarInt "SELECT COUNT(*) FROM persistent_agent_state WHERE agent_enabled=1 AND control_owner='SERVER_AGENT' AND ownership_state='SERVER_AGENT' AND agent_mode='AUTO_QUEST'$cidFilter;"
$claimFailures = Invoke-ReadOnlyScalarInt "SELECT COUNT(*) FROM persistent_agent_command WHERE action='claim_agent' AND command_status='REJECTED';"
$releaseFailures = Invoke-ReadOnlyScalarInt "SELECT COUNT(*) FROM persistent_agent_command WHERE action='release_agent' AND command_status='REJECTED';"
$staleCommands = Invoke-ReadOnlyScalarInt "SELECT COUNT(*) FROM persistent_agent_command WHERE command_status='REJECTED' AND reason_code='stale_revision';"
$restartRecoveries = Invoke-ReadOnlyScalarInt "SELECT COUNT(*) FROM persistent_agent_rollout_event WHERE event_type='RESTART_RECOVERY';"
$quarantineCount = Invoke-ReadOnlyScalarInt "SELECT COUNT(*) FROM persistent_agent_state WHERE ownership_state='QUARANTINED'$cidFilter;"
$routeFailures = Invoke-ReadOnlyScalarInt "SELECT COUNT(*) FROM persistent_agent_state WHERE (agent_mode='ROUTE_FAILED' OR last_error_code IN ('route_failed','path_retry_exhausted','QUEST_SEQUENCE_ROUTE_FAILED'))$cidFilter;"
$stuckRows = Invoke-ReadOnlySql "SELECT char_id,agent_mode,task_phase,revision,TIMESTAMPDIFF(SECOND,updated_at,CURRENT_TIMESTAMP) FROM persistent_agent_state WHERE agent_enabled=1 AND agent_mode='AUTO_QUEST'$cidFilter ORDER BY char_id;"
$ownershipLeaks = Invoke-ReadOnlySql "SELECT s.char_id,s.account_id,s.control_owner,s.ownership_state,s.runtime_state,c.online FROM persistent_agent_state s JOIN ``char`` c ON c.char_id=s.char_id WHERE ((s.control_owner='SERVER_AGENT' AND s.ownership_state<>'SERVER_AGENT') OR (s.control_owner='OPENKORE' AND s.runtime_state='ACTIVE'))$cidFilterState;"
$aidDuplicates = Invoke-ReadOnlySql "SELECT account_id,COUNT(*) FROM persistent_agent_state WHERE control_owner='SERVER_AGENT' GROUP BY account_id HAVING COUNT(*)>1;"

$mapLogs = Read-AllLogs $MapLogPath
$charLogs = Read-AllLogs $CharLogPath
$openKoreLogs = Read-AllLogs $OpenKoreLogPath
$allLogs = [Collections.Generic.List[string]]::new()
foreach ($line in $mapLogs) { $allLogs.Add($line) }
foreach ($line in $charLogs) { $allLogs.Add($line) }
foreach ($line in $openKoreLogs) { $allLogs.Add($line) }

$logSignals = [ordered]@{
  cas_failures = Count-Matches $allLogs '(?:CLAIM|RELEASE|STATE|STEP|PHASE|COMPLETE)_CAS_FAILED'
  stale_callback_rejections = Count-Matches $allLogs 'QUEST_NAVIGATION_STALE_RESULT_DISCARDED'
  duplicate_guards = Count-Matches $allLogs 'DUPLICATE_OWNERSHIP|duplicate CID load rejected|entity=[2-9][0-9]*'
  openkore_collisions = Count-Matches $allLogs 'active_openkore|active_client|still recognizes your last connection'
  route_failures = Count-Matches $allLogs 'QUEST_NAVIGATION_ROUTE_FAILED|ROUTE_FAILED|STUCK_RETRY_EXHAUSTED|PATH_RETRY_EXHAUSTED'
  reconnect_reconciled = Count-Matches $allLogs 'CHAR_RECONNECT_RECONCILED'
  crash_signals = Count-Matches $allLogs 'Access violation|Segmentation fault|memory corruption|stack trace|fatal error'
  clean_shutdown_no_leak = Count-Matches $allLogs 'No memory leaks found'
}

$rewardAudit = @()
if ($RewardBaselinePath) {
  if (-not (Test-Path -LiteralPath $RewardBaselinePath -PathType Leaf)) {
    throw "Reward baseline does not exist: $RewardBaselinePath"
  }
  $baseline = Get-Content -LiteralPath $RewardBaselinePath -Raw | ConvertFrom-Json
  foreach ($entry in $baseline.characters) {
    $charId = [int]$entry.char_id
    foreach ($itemId in $rewardIds) {
      $before = [int]$entry.rewards."$itemId"
      $current = Invoke-ReadOnlyScalarInt "SELECT COALESCE(SUM(amount),0) FROM inventory WHERE char_id=$charId AND nameid=$itemId;"
      $rewardAudit += [ordered]@{
        char_id = $charId
        item_id = $itemId
        baseline = $before
        current = $current
        expected_max = $before + 1
        duplicate = $current -gt ($before + 1)
      }
    }
  }
}

$report = [ordered]@{
  generated_at = (Get-Date).ToUniversalTime().ToString('o')
  release_sha = $releaseSha
  coverage = $coverage
  metrics = [ordered]@{
    active_agent_count = $activeAgents
    active_auto_quest_count = $activeQuest
    ownership_claim_failures = $claimFailures
    ownership_release_failures = $releaseFailures
    stale_revision_commands = $staleCommands
    restart_recovery_count = $restartRecoveries
    quarantine_count = $quarantineCount
    route_failure_state_count = $routeFailures
    stuck_rows = @($stuckRows)
    ownership_leaks = @($ownershipLeaks)
    aid_duplicates = @($aidDuplicates)
    reward_audit = @($rewardAudit)
    log_signals = $logSignals
  }
  stop_condition_detected = (
    $quarantineCount -gt 0 -or
    @($ownershipLeaks).Count -gt 0 -or
    @($aidDuplicates).Count -gt 0 -or
    @($rewardAudit | Where-Object duplicate).Count -gt 0 -or
    $logSignals.crash_signals -gt 0 -or
    $logSignals.duplicate_guards -gt 0
  )
}

$json = $report | ConvertTo-Json -Depth 10
if ($OutputPath) {
  $parent = Split-Path -Parent $OutputPath
  if ($parent) { New-Item -ItemType Directory -Path $parent -Force | Out-Null }
  [IO.File]::WriteAllText($OutputPath, $json + "`n", [Text.UTF8Encoding]::new($false))
}
$json
