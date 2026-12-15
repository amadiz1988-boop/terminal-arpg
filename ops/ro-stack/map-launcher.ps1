[CmdletBinding()]
param([ValidateRange(1,30000)][int]$ReadyTimeoutMilliseconds=30000,[ValidateRange(0,3600)][int]$UpstreamWaitSeconds=0)
# MAP_LAUNCHER_CONTRACT=G8L231_SINGLE_CHILD_CONSOLE_V2
# G8L-231: map-only canonical task. It never terminates an existing process.
$ErrorActionPreference='Stop'
. (Join-Path $PSScriptRoot 'restart-map.lib.ps1')
. (Join-Path $PSScriptRoot 'map-console.lib.ps1')
$projectRoot=[IO.Path]::GetFullPath((Join-Path $PSScriptRoot '..\..'))
$config=Import-PowerShellDataFile -LiteralPath (Join-Path $PSScriptRoot 'stack.config.psd1')
if (-not $config.ContainsKey('PersistentAgentCmdHint')) { $config.PersistentAgentCmdHint = $false }
if (-not $config.ContainsKey('PersistentAgentWakeMode')) { $config.PersistentAgentWakeMode = 'poll' }
if (-not $config.ContainsKey('PersistentAgentPollTrace')) { $config.PersistentAgentPollTrace = $false }
if ($config.PersistentAgentWakeMode -cnotin @('poll','pickup')) { throw 'INVALID_PERSISTENT_AGENT_WAKE_MODE' }
$runtime=Join-Path $projectRoot '.local\ro-stack'
$rathenaRoot=Join-Path $runtime 'rathena'
$mapExe=Join-Path $rathenaRoot 'map-server.exe'
$logsRoot=Join-Path $runtime 'logs'
$statePath=Join-Path $runtime 'state.json'
$telemetry=Join-Path $logsRoot 'map-launch-telemetry.log'
$runId=[guid]::NewGuid().ToString('N')
function Write-MapTelemetry([string]$Message){
  Add-Content -LiteralPath $telemetry -Encoding UTF8 -Value ("{0} run={1} {2}" -f [DateTimeOffset]::UtcNow.ToString('o'),$runId,$Message)
}
[IO.Directory]::CreateDirectory($logsRoot)|Out-Null
# G8L-211 boot task only (task action -UpstreamWaitSeconds): map.cpp exits when MariaDB is not up yet, so never race it at boot.
if($UpstreamWaitSeconds -gt 0){
  try{Wait-ServerUpstream -Server 'map' -StatePath $statePath -DatabasePort ([int]$config.MariaDbPort) -LoginPort ([int]$config.LoginPort) -CharPort ([int]$config.CharacterPort) -TimeoutMilliseconds ($UpstreamWaitSeconds*1000)}
  catch{
    Write-MapTelemetry "MAP_UPSTREAM_FAILED reason=$($_.Exception.Message)"
    Write-ServerBootResult -LogsRoot $logsRoot -Server 'map' -Result ([ordered]@{server='map';run=$runId;status='UPSTREAM_TIMEOUT';error=$_.Exception.Message})
    exit 1
  }
}
$state=Invoke-MapIoRetry -Body {Get-Content -LiteralPath $statePath -Encoding UTF8 -Raw|ConvertFrom-Json}
$old=@($state.processes|Where-Object name -eq 'map')
$oldId=0;if($old.Count -eq 1){$oldId=[int]$old[0].id}
$live=@(Get-CimInstance Win32_Process -Filter "Name='map-server.exe'")
$ports=@(Get-MapTcpConnection -State Listen -LocalPort ([int]$config.MapPort))
if($live.Count -or $ports.Count){throw 'MAP_ALREADY_RUNNING_OR_PORT_BUSY'}
# Preserve the production launcher's PA projection, without reading server conf.
$paMap = [ordered]@{
  PERSISTENT_AGENT_ENABLED                    = 'PersistentAgentEnabled'
  PERSISTENT_AGENT_ALLOWLIST                  = 'PersistentAgentAccountAllowlist'
  PERSISTENT_AGENT_CID_ALLOWLIST              = 'PersistentAgentCharacterAllowlist'
  PERSISTENT_AGENT_RESULT_WAKE_PORT           = 'PersistentAgentResultWakePort'
  PERSISTENT_AGENT_WAKE_PORT                  = 'PersistentAgentWakePort'
  PERSISTENT_AGENT_NOTIFY_ENABLED             = 'PersistentAgentNotifyEnabled'
  PERSISTENT_AGENT_NOTIFY_PORT                = 'PersistentAgentNotifyPort'
  PERSISTENT_AGENT_MOVE_DIRECT                = 'PersistentAgentMoveDirect'
  PERSISTENT_AGENT_CMD_HINT                   = 'PersistentAgentCmdHint'
  PERSISTENT_AGENT_WAKE_MODE                  = 'PersistentAgentWakeMode'
  PERSISTENT_AGENT_POLL_TRACE                 = 'PersistentAgentPollTrace'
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
Set-Item -Path 'env:PERSISTENT_AGENT_GACHA_ENABLED' -Value '1'
# Before N-c merges, keep a leftover parent-process variable from turning the Native quest engine on.
Remove-Item Env:PERSISTENT_AGENT_QUEST_ENABLED -ErrorAction SilentlyContinue

$stamp=(Get-Date -Format 'yyyyMMdd-HHmmss')+'-'+$runId
$out=Join-Path $logsRoot ($stamp+'-map.out.log')
$err=Join-Path $logsRoot ($stamp+'-map.err.log')
$process=New-MapConsoleProcess -FilePath $mapExe -WorkingDirectory $rathenaRoot -StandardOutput $out -StandardError $err
try {
  Write-MapTelemetry "PROCESS_CREATED=YES pid=$($process.Id) stdout=$out stderr=$err"
  # Re-read immediately before publication, preserving updates made during launch.
  $pending=$statePath+'.'+$runId+'.pending'
  # Each try re-reads, so nobody else's entry is lost to a retry.
  Invoke-MapIoRetry -Body {
    $state=Get-Content -LiteralPath $statePath -Encoding UTF8 -Raw|ConvertFrom-Json
    $entries=@($state.processes|Where-Object name -ne 'map')
    $entries+=[pscustomobject]@{name='map';id=[int]$process.Id;path=$mapExe;stdout=$out;stderr=$err}
    $state.processes=$entries
    [IO.File]::WriteAllText($pending,($state|ConvertTo-Json -Depth 20),[Text.UTF8Encoding]::new($false))
    [IO.File]::Replace($pending,$statePath,[NullString]::Value)
  }
  $ready=Wait-MapReady -NewMapId $process.Id -OldMapId $oldId -ExpectedPath $mapExe -LogPath $out -MapPort ([int]$config.MapPort) -CharPort ([int]$config.CharacterPort) -TimeoutMilliseconds $ReadyTimeoutMilliseconds
  Write-MapTelemetry "MAP_READY pid=$($ready.pid) port=$($ready.port) char_connected=True listening=True"
  # Also replaces a failure left by an earlier start.
  Write-ServerBootResult -LogsRoot $logsRoot -Server 'map' -Result ([ordered]@{server='map';run=$runId;status='READY';pid=[int]$process.Id;stdout=$out;stderr=$err})
  Write-Output "MAP_READY pid=$($ready.pid) port=$($ready.port) char_connected=True listening=True"
} catch {
  Write-MapTelemetry "MAP_LAUNCH_FAILED pid=$($process.Id) reason=$($_.Exception.Message)"
  # Keep owning a live child even after a failed ready probe. No kill or retry.
  Write-Warning ('MAP_LAUNCH_FAILED: '+$_.Exception.Message)
  Write-ServerBootResult -LogsRoot $logsRoot -Server 'map' -Result ([ordered]@{server='map';run=$runId;status='READY_FAILED';pid=[int]$process.Id;error=$_.Exception.Message})
} finally {
  if($pending -and (Test-Path -LiteralPath $pending)){Remove-Item -LiteralPath $pending}
  # The deployment path waits for Ready before Start-ScheduledTask (IgnoreNew).
  # This also removes the old five-second launcher exit polling delay.
  while(-not $process.HasExited){Start-Sleep -Milliseconds 100;$process.Refresh()}
  Write-MapTelemetry "MAP_CHILD_EXITED child_pid=$($process.Id) exit_code=$($process.ExitCode)"
}
