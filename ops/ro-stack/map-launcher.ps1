[CmdletBinding()]
param()
# Canonical MAP-ONLY lifecycle (replaces WMI). Reuses the SAME PA env-prep as
# ro-stack.ps1 (stack.config.psd1 -> $env:PERSISTENT_AGENT_*) and the canonical
# hidden Start-Process launch semantics (WorkingDirectory = rathena root,
# stdout/stderr redirection, -PassThru, single-instance guard, state.json).
# Runs under a Scheduled Task, so it is hidden, detached and console-free; it
# stays alive waiting on the map process so the task owns the map tree.
$ErrorActionPreference = 'Stop'
$scriptRoot = $PSScriptRoot
$projectRoot = (Resolve-Path (Join-Path $scriptRoot '..\..')).Path
$config = Invoke-Expression (Get-Content (Join-Path $scriptRoot 'stack.config.psd1') -Raw)
$runtimeRoot = Join-Path $projectRoot '.local\ro-stack'
$rathenaRoot = Join-Path $runtimeRoot 'rathena'
$logsRoot = Join-Path $runtimeRoot 'logs'
$statePath = Join-Path $runtimeRoot 'state.json'
$mapExe = Join-Path $rathenaRoot 'map-server.exe'
New-Item -ItemType Directory -Force -Path $logsRoot | Out-Null
# Persistent launcher telemetry (survives even when map-server writes no stdout).
$telemetryPath = Join-Path $logsRoot 'map-launch-telemetry.log'
$runId = [guid]::NewGuid().ToString()
$runStart = [DateTimeOffset]::UtcNow
function Write-Telemetry([string]$line) {
  try { Add-Content -LiteralPath $telemetryPath -Encoding utf8 -Value ("{0} run={1} {2}" -f ([DateTimeOffset]::UtcNow.ToString('o')), $runId, $line) } catch {}
}
Write-Telemetry ("INVOKE start_time=" + $runStart.ToString('o') + " LAUNCHER_PID=$PID TASK_NAME=GhostIslandRO-CanonicalMap requested_sha=" + (Get-FileHash $mapExe -Algorithm SHA256).Hash + " old_map_pid_from_state_pre=" + $(if (Test-Path $statePath) { try { [int]((Get-Content $statePath -Raw | ConvertFrom-Json).processes | Where-Object name -eq 'map').id } catch { 'none' } } else { 'none' }) + " exe=$mapExe wd=$rathenaRoot port_pre=" + (@(Get-NetTCPConnection -State Listen -LocalPort ([int]$config.MapPort) -ErrorAction SilentlyContinue).Count))

function Get-MapProcesses {
  @(Get-CimInstance Win32_Process -ErrorAction SilentlyContinue |
    Where-Object { $_.ExecutablePath -and ($_.ExecutablePath -ieq $mapExe) })
}
# single-instance: if a canonical map already listens on the map port, do nothing.
$listeners = @(Get-NetTCPConnection -State Listen -LocalPort ([int]$config.MapPort) -ErrorAction SilentlyContinue)
if ($listeners.Count -gt 0 -and (Get-MapProcesses).Count -ge 1) {
  Write-Host "MAP_ALREADY_RUNNING pid=$((Get-MapProcesses)[0].ProcessId)"
  while ($true) { Start-Sleep -Seconds 30 } # keep the task alive as the owner
}

# --- canonical PA environment (same mapping as ro-stack.ps1) ---
$paMap = [ordered]@{
  PERSISTENT_AGENT_ENABLED                    = 'PersistentAgentEnabled'
  PERSISTENT_AGENT_ALLOWLIST                  = 'PersistentAgentAccountAllowlist'
  PERSISTENT_AGENT_CID_ALLOWLIST              = 'PersistentAgentCharacterAllowlist'
  PERSISTENT_AGENT_POLL_MS                    = 'PersistentAgentPollMilliseconds'
  PERSISTENT_AGENT_FARM_MAPS                  = 'PersistentAgentFarmMapAllowlist'
  PERSISTENT_AGENT_FARM_MOBS                  = 'PersistentAgentFarmMobAllowlist'
  PERSISTENT_AGENT_LOOT_ENABLED               = 'PersistentAgentLootEnabled'
  PERSISTENT_AGENT_SKILL_ENABLED              = 'PersistentAgentSkillEnabled'
  PERSISTENT_AGENT_SKILLS                     = 'PersistentAgentSkillAllowlist'
  PERSISTENT_AGENT_SURVIVAL_ENABLED           = 'PersistentAgentSurvivalEnabled'
  PERSISTENT_AGENT_HP_THRESHOLD_PCT           = 'PersistentAgentHpThresholdPercent'
  PERSISTENT_AGENT_HP_SAFE_PCT                = 'PersistentAgentHpSafePercent'
  PERSISTENT_AGENT_SP_THRESHOLD_PCT           = 'PersistentAgentSpThresholdPercent'
  PERSISTENT_AGENT_SP_SAFE_PCT                = 'PersistentAgentSpSafePercent'
  PERSISTENT_AGENT_HP_ITEMS                   = 'PersistentAgentHpItemAllowlist'
  PERSISTENT_AGENT_SP_ITEMS                   = 'PersistentAgentSpItemAllowlist'
  PERSISTENT_AGENT_RECOVERY_SKILLS            = 'PersistentAgentRecoverySkillAllowlist'
  PERSISTENT_AGENT_DEATH_RECOVERY_ENABLED     = 'PersistentAgentDeathRecoveryEnabled'
  PERSISTENT_AGENT_RESPAWN_DELAY_MS           = 'PersistentAgentRespawnDelayMilliseconds'
  PERSISTENT_AGENT_RESPAWN_MAX_ATTEMPTS       = 'PersistentAgentRespawnMaxAttempts'
  PERSISTENT_AGENT_NAVIGATION_ENABLED         = 'PersistentAgentNavigationEnabled'
  PERSISTENT_AGENT_NAVIGATION_MAPS            = 'PersistentAgentNavigationMapAllowlist'
  PERSISTENT_AGENT_NAVIGATION_MAX_RETRIES     = 'PersistentAgentNavigationMaxRetries'
  PERSISTENT_AGENT_NAVIGATION_STUCK_MS        = 'PersistentAgentNavigationStuckMilliseconds'
  PERSISTENT_AGENT_NPC_ENABLED                = 'PersistentAgentNpcEnabled'
  PERSISTENT_AGENT_NPC_MAPS                   = 'PersistentAgentNpcMapAllowlist'
  PERSISTENT_AGENT_NPCS                       = 'PersistentAgentNpcAllowlist'
  PERSISTENT_AGENT_NPC_TIMEOUT_MS             = 'PersistentAgentNpcTimeoutMilliseconds'
  PERSISTENT_AGENT_NPC_MAX_RETRIES            = 'PersistentAgentNpcMaxRetries'
  PERSISTENT_AGENT_SERVICE_ENABLED            = 'PersistentAgentServiceEnabled'
  PERSISTENT_AGENT_SERVICE_MAPS               = 'PersistentAgentServiceMapAllowlist'
  PERSISTENT_AGENT_SERVICE_NPCS               = 'PersistentAgentServiceNpcAllowlist'
  PERSISTENT_AGENT_REFINE_NPCS                = 'PersistentAgentRefineNpcAllowlist'
  PERSISTENT_AGENT_SERVER_COMMANDS            = 'PersistentAgentServerCommandAllowlist'
  PERSISTENT_AGENT_M1_SUPPLY_ENABLED          = 'PersistentAgentM1SupplyEnabled'
  PERSISTENT_AGENT_SERVICE_ITEMS              = 'PersistentAgentServiceItemAllowlist'
  PERSISTENT_AGENT_SERVICE_DESTINATIONS       = 'PersistentAgentServiceDestinationAllowlist'
  PERSISTENT_AGENT_SERVICE_TIMEOUT_MS         = 'PersistentAgentServiceTimeoutMilliseconds'
  PERSISTENT_AGENT_SERVICE_MAX_RETRIES        = 'PersistentAgentServiceMaxRetries'
  PERSISTENT_AGENT_QUEST_ENABLED              = 'PersistentAgentQuestEnabled'
  PERSISTENT_AGENT_QUEST_IDS                  = 'PersistentAgentQuestIdAllowlist'
  PERSISTENT_AGENT_QUEST_TASKS                = 'PersistentAgentQuestTaskAllowlist'
  PERSISTENT_AGENT_QUEST_SEQUENCES            = 'PersistentAgentQuestSequenceAllowlist'
  PERSISTENT_AGENT_QUEST_REWARD_ITEMS         = 'PersistentAgentQuestRewardItemAllowlist'
  PERSISTENT_AGENT_QUEST_TIMEOUT_MS           = 'PersistentAgentQuestTimeoutMilliseconds'
  PERSISTENT_AGENT_QUEST_MAX_RETRIES          = 'PersistentAgentQuestMaxRetries'
  PERSISTENT_AGENT_SUPPLY_ENABLED             = 'PersistentAgentSupplyEnabled'
  PERSISTENT_AGENT_SUPPLY_ITEM                = 'PersistentAgentSupplyItem'
  PERSISTENT_AGENT_SUPPLY_MIN                 = 'PersistentAgentSupplyMin'
  PERSISTENT_AGENT_SUPPLY_TARGET              = 'PersistentAgentSupplyTarget'
  PERSISTENT_AGENT_SUPPLY_NPC                 = 'PersistentAgentSupplyNpc'
  PERSISTENT_AGENT_SUPPLY_GRACE_MS            = 'PersistentAgentSupplyGraceMilliseconds'
  PERSISTENT_AGENT_SUPPLY_MAX_RETRIES         = 'PersistentAgentSupplyMaxRetries'
  PERSISTENT_AGENT_ROUTE_DEATH                = 'PersistentAgentRouteDeath'
  PERSISTENT_AGENT_ROUTE_SUPPLY_OUT           = 'PersistentAgentRouteSupplyOut'
  PERSISTENT_AGENT_ROUTE_SUPPLY_BACK          = 'PersistentAgentRouteSupplyBack'
  PERSISTENT_AGENT_LIVE_STATUS_ENABLED        = 'PersistentAgentLiveStatusEnabled'
  PERSISTENT_AGENT_LIVE_STATUS_EXPORT_MS      = 'PersistentAgentLiveStatusExportMilliseconds'
  PERSISTENT_AGENT_HUNT_RELOCATION_ITEMS      = 'PersistentAgentHuntRelocationItems'
}
foreach ($envName in $paMap.Keys) {
  $value = $config.($paMap[$envName])
  if ($value -is [bool]) { $value = if ($value) { '1' } else { '0' } }
  elseif ($value -is [array]) { $value = ($value -join ',') }
  else { $value = [string]$value }
  Set-Item -Path "env:$envName" -Value $value
}
Write-Host ("MAP_LAUNCH_PA_ENV_SET PERSISTENT_AGENT_ENABLED=" + $env:PERSISTENT_AGENT_ENABLED)

# --- identity-safe stop: state.json pid must match the canonical path; else fall
# back to path-verified processes. Never kill by broad process name. ---
$oldPid = $null
if (Test-Path $statePath) { try { $oldPid = [int]((Get-Content $statePath -Raw | ConvertFrom-Json).processes | Where-Object name -eq 'map').id } catch {} }
Write-Telemetry "old_map_pid_from_state=$oldPid"
$stopTargets = @()
if ($oldPid) {
  $cand = Get-CimInstance Win32_Process -Filter "ProcessId=$oldPid" -ErrorAction SilentlyContinue
  if ($cand -and $cand.ExecutablePath -and ($cand.ExecutablePath -ieq $mapExe)) { $stopTargets += $cand }
}
if ($stopTargets.Count -eq 0) { $stopTargets = Get-MapProcesses }
foreach ($t in $stopTargets) {
  $ownsPort = @(Get-NetTCPConnection -State Listen -LocalPort ([int]$config.MapPort) -ErrorAction SilentlyContinue | Where-Object { $_.OwningProcess -eq $t.ProcessId }).Count -gt 0
  Write-Telemetry "STOP pid=$($t.ProcessId) path=$($t.ExecutablePath) owns_port=$ownsPort"
  Write-Host "MAP_STOP_PID=$($t.ProcessId)"
  Stop-Process -Id $t.ProcessId -Force -ErrorAction SilentlyContinue
}
$deadline = (Get-Date).AddSeconds(20)
do {
  $busy = @(Get-NetTCPConnection -State Listen -LocalPort ([int]$config.MapPort) -ErrorAction SilentlyContinue).Count -gt 0
  if (-not $busy) { break }
  Start-Sleep -Milliseconds 400
} while ((Get-Date) -lt $deadline)
if (@(Get-NetTCPConnection -State Listen -LocalPort ([int]$config.MapPort) -ErrorAction SilentlyContinue).Count -gt 0) {
  Write-Host "MAP_LAUNCH_FAILED reason=port_not_released port=$($config.MapPort)"; exit 1
}
Write-Host "MAP_PORT_RELEASED port=$($config.MapPort)"

# --- canonical hidden launch (same semantics as ro-stack.ps1) ---
$stamp = Get-Date -Format 'yyyyMMdd-HHmmss'
$out = Join-Path $logsRoot "$stamp-map.out.log"
$err = Join-Path $logsRoot "$stamp-map.err.log"
$procCreateError = $null
try {
  $process = Start-Process -FilePath $mapExe -WorkingDirectory $rathenaRoot -WindowStyle Hidden -RedirectStandardOutput $out -RedirectStandardError $err -PassThru
} catch { $procCreateError = $_ }
if ($procCreateError) {
  Write-Telemetry ("PROCESS_CREATED=NO exception_type=" + $procCreateError.Exception.GetType().Name + " message=" + $procCreateError.Exception.Message + " stdout=$out stderr=$err")
  Write-Host 'MAP_LAUNCH_FAILED reason=process_create_failed'; exit 1
}
Write-Telemetry ("PROCESS_CREATED=YES pid=" + $process.Id + " stdout=$out stderr=$err")
Write-Host "MAP_STARTED pid=$($process.Id) out=$out"
# update canonical state.json (preserve login/char entries when present)
$state = $null
if (Test-Path $statePath) { try { $state = Get-Content $statePath -Raw | ConvertFrom-Json } catch {} }
$now = [DateTimeOffset]::UtcNow.ToUnixTimeMilliseconds()
$entries = @()
if ($state -and $state.processes) {
  $entries = @($state.processes | Where-Object { $_.name -ne 'map' })
}
$entries += [pscustomobject]@{ name = 'map'; id = [int]$process.Id; path = $mapExe; stdout = $out; stderr = $err }
[pscustomobject]@{ startedAt = if ($state -and $state.startedAt) { $state.startedAt } else { $now }; processes = $entries } | ConvertTo-Json -Depth 5 | Set-Content -LiteralPath $statePath -Encoding utf8
$deadline = (Get-Date).AddSeconds(30)
do {
  $listen = @(Get-NetTCPConnection -State Listen -LocalPort ([int]$config.MapPort) -ErrorAction SilentlyContinue).Count -gt 0
  if ($listen) { break }
  if ($process.HasExited) {
    $code = 'unknown'; try { $code = $process.ExitCode } catch {}
    Write-Telemetry ("EXITED_EARLY=YES exit_code=$code lifetime_ms=" + [int]([DateTimeOffset]::UtcNow - $runStart).TotalMilliseconds + " stdout=$out stderr=$err")
    Write-Host "MAP_LAUNCH_FAILED reason=process_exited"; exit 1
  }
  Start-Sleep -Milliseconds 500
} while ((Get-Date) -lt $deadline)
Write-Telemetry ("REACHED_5122_LISTEN=$listen pid=$($process.Id) stdout=$out stderr=$err")
Write-Host ("MAP_READY port=$($config.MapPort) pid=$($process.Id) listening=$listen")
# stay alive as the task-owned parent of the map process
while (-not $process.HasExited) { Start-Sleep -Seconds 5 }
$childCode = 'unknown'; try { $childCode = $process.ExitCode } catch {}
Write-Telemetry ("MAP_CHILD_EXITED child_pid=" + $process.Id + " exit_code=$childCode lifetime_ms=" + [int]([DateTimeOffset]::UtcNow - $runStart).TotalMilliseconds)
Write-Host "MAP_EXITED pid=$($process.Id)"
Write-Telemetry ("LAUNCHER_EXIT launcher_pid=$PID run_id=$runId")
