[CmdletBinding()]
param([ValidateRange(1,30000)][int]$ReadyTimeoutMilliseconds=30000,[switch]$IdentityOnly)
# MAP_LAUNCHER_CONTRACT=G8L231_SINGLE_CHILD_CONSOLE_V3
# G8L-231 / I-41: map-only canonical task. It only ends a child it created itself while item_db is not yet judged healthy.
$ErrorActionPreference='Stop'
. (Join-Path $PSScriptRoot 'restart-map.lib.ps1')
. (Join-Path $PSScriptRoot 'map-console.lib.ps1')
. (Join-Path $PSScriptRoot 'itemdb-guard.lib.ps1')
$projectRoot=[IO.Path]::GetFullPath((Join-Path $PSScriptRoot '..\..'))
$runtime=Join-Path $projectRoot '.local\ro-stack'
$rathenaRoot=Join-Path $runtime 'rathena'
if($IdentityOnly){
  # Prints only. No state.json, no process, no file, no lock (design 3.3).
  $id=Resolve-MapSlotIdentity -RathenaRoot $rathenaRoot
  Write-Output (Format-SlotIdentity $id)
  if($id.mode -eq 'STRICT' -and $id.reason -eq 'PRODUCTION'){exit 0}else{exit 2}
}
$config=Import-PowerShellDataFile -LiteralPath (Join-Path $PSScriptRoot 'stack.config.psd1')
$mapExe=Join-Path $rathenaRoot 'map-server.exe'
$logsRoot=Join-Path $runtime 'logs'
$statePath=Join-Path $runtime 'state.json'
$telemetry=Join-Path $logsRoot 'map-launch-telemetry.log'
$runId=[guid]::NewGuid().ToString('N')
$script:restartRun=$null
function Write-MapTelemetry([string]$Message){
  $suffix=if($script:restartRun){' restart_run='+$script:restartRun}else{''}
  Add-Content -LiteralPath $telemetry -Encoding UTF8 -Value ("{0} run={1}{2} {3}" -f [DateTimeOffset]::UtcNow.ToString('o'),$runId,$suffix,$Message)
}
[IO.Directory]::CreateDirectory($logsRoot)|Out-Null
$identity=Resolve-MapSlotIdentity -RathenaRoot $rathenaRoot
if(-not $identity.protected){
  # Only an ISOLATED/DEV slot without opt-in gets here: a tool-scope refusal, not an item_db verdict (design 0.2).
  Write-MapTelemetry 'MAP_LAUNCHER_SLOT_UNPROTECTED'
  Write-Warning 'MAP_LAUNCHER_SLOT_UNPROTECTED'
  exit 2
}
foreach($w in @($identity.warnings)){Write-MapTelemetry ('MAP_LAUNCH_IDENTITY_WARNING '+$w)}
$state=Get-Content -LiteralPath $statePath -Encoding UTF8 -Raw|ConvertFrom-Json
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
Set-Item -Path 'env:PERSISTENT_AGENT_GACHA_ENABLED' -Value '1'

$stamp=(Get-Date -Format 'yyyyMMdd-HHmmss')+'-'+$runId
$out=Join-Path $logsRoot ($stamp+'-map.out.log')
$err=Join-Path $logsRoot ($stamp+'-map.err.log')
function Publish-MapState($Process,[bool]$ItemDbOk){
  # Re-read immediately before publication, preserving updates made during launch; the child's state is itemdb_ok=false until L passed.
  $pending=$statePath+'.'+$runId+'.pending'
  try{
    $current=Get-Content -LiteralPath $statePath -Encoding UTF8 -Raw|ConvertFrom-Json
    $entries=@($current.processes|Where-Object name -ne 'map')
    $entries+=[pscustomobject]@{name='map';id=[int]$Process.Id;path=$mapExe;stdout=$out;stderr=$err;itemdb_ok=$ItemDbOk}
    $current.processes=$entries
    [IO.File]::WriteAllText($pending,($current|ConvertTo-Json -Depth 20),[Text.UTF8Encoding]::new($false))
    [IO.File]::Replace($pending,$statePath,[NullString]::Value)
  }finally{if(Test-Path -LiteralPath $pending){Remove-Item -LiteralPath $pending}}
}
$script:spawned=$null
try{
  $launch=Invoke-MapGuardedLaunch -Spawn {New-MapConsoleProcess -FilePath $mapExe -WorkingDirectory $rathenaRoot -StandardOutput $out -StandardError $err} `
    -Runtime $runtime -RathenaRoot $rathenaRoot -ExePath $mapExe -StdoutPath $out -StderrPath $err -ProjectRoot $projectRoot `
    -OnCreated {param($p)$script:spawned=$p.Id;Write-MapTelemetry "PROCESS_CREATED=YES pid=$($p.Id) stdout=$out stderr=$err";Publish-MapState $p $false} `
    -OnValidated {param($p)Publish-MapState $p $true}
}catch{
  $failure=$_;$message=$failure.Exception.Message
  if($failure.Exception.Data['itemdb_restart_run']){
    $script:restartRun=[string]$failure.Exception.Data['itemdb_restart_run']
    Write-MapTelemetry ('MAP_LAUNCH_TICKET_USED ticket='+$failure.Exception.Data['itemdb_ticket_id']+' restart_run='+$script:restartRun)
  }
  if($message -match '^(ITEMDB_|MAP_ITEMDB_|MAP_LAUNCH_|MAP_SLOT_)'){
    Write-MapTelemetry ('MAP_LAUNCH_REFUSED_ITEMDB code='+$message+' key='+$failure.Exception.Data['itemdb_key'])
    if($script:spawned){Write-MapTelemetry ('MAP_LAUNCH_ITEMDB_KILLED pid='+$script:spawned+' code='+$message)}
    Write-Warning ('MAP_LAUNCH_REFUSED_ITEMDB: '+$message)
    exit 2
  }
  Write-MapTelemetry ('MAP_LAUNCH_FAILED reason='+$message)
  throw
}
$process=$launch.process
if($launch.ticket){
  $script:restartRun=$launch.ticket.run_id
  Write-MapTelemetry ('MAP_LAUNCH_TICKET_USED ticket='+$launch.ticket.ticket_id+' restart_run='+$launch.ticket.run_id)
}
try {
  $ready=Wait-MapReady -NewMapId $process.Id -OldMapId $oldId -ExpectedPath $mapExe -LogPath $out -MapPort ([int]$config.MapPort) -CharPort ([int]$config.CharacterPort) -TimeoutMilliseconds $ReadyTimeoutMilliseconds
  Write-MapTelemetry "MAP_READY pid=$($ready.pid) port=$($ready.port) char_connected=True listening=True"
  Write-Output "MAP_READY pid=$($ready.pid) port=$($ready.port) char_connected=True listening=True"
  # Fixed order (3.3): REGISTER promotion, then lastlaunch, both after every guard handle is closed.
  $done=Complete-MapGuardedLaunch -Launch $launch -Runtime $runtime -RathenaRoot $rathenaRoot -ExePath $mapExe -CreationTicks ([long]$ready.creation_ticks)
  if($done.promotion){Write-MapTelemetry ('MAP_LAUNCH_PROMOTION promoted='+$done.promotion.promoted+' code='+$done.promotion.code)}
  if($done.lastlaunch_error){Write-MapTelemetry ('MAP_LAUNCH_WARNING '+$done.lastlaunch_error)}
} catch {
  Write-MapTelemetry "MAP_LAUNCH_FAILED pid=$($process.Id) reason=$($_.Exception.Message)"
  # Keep owning a live child even after a failed ready probe. No kill or retry.
  Write-Warning ('MAP_LAUNCH_FAILED: '+$_.Exception.Message)
} finally {
  # The deployment path waits for Ready before Start-ScheduledTask (IgnoreNew).
  # This also removes the old five-second launcher exit polling delay.
  while(-not $process.HasExited){Start-Sleep -Milliseconds 100;$process.Refresh()}
  Write-MapTelemetry "MAP_CHILD_EXITED child_pid=$($process.Id) exit_code=$($process.ExitCode)"
}
