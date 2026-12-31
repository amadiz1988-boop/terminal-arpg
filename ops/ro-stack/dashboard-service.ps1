[CmdletBinding()]
param(
  [Parameter(Mandatory=$true,Position=0)][ValidateSet('start','stop','health','probe','supervise')][string]$Action,
  [ValidateRange(1024,65535)][int]$Port=$(if($env:RO_DASHBOARD_PORT){[int]$env:RO_DASHBOARD_PORT}else{8788}),
  [string]$SupervisorId=''
)

$ErrorActionPreference='Stop'
$projectRoot=(Resolve-Path (Join-Path $PSScriptRoot '..\..')).Path
$runtime=Join-Path $projectRoot '.local\ro-stack\dashboard'
$statePath=Join-Path $runtime 'state.json'
$supervisorPath=Join-Path $runtime 'supervisor.json'
$scriptPath=Join-Path $PSScriptRoot 'dashboard.mjs'
$servicePath=$PSCommandPath
$origin="http://127.0.0.1:$Port"
$env:RO_DASHBOARD_PORT=[string]$Port
# G8L-211 net-fixes: the production instance (its port = WebRelayListen's port) also listens on the WireGuard address for the
# Tokyo relay, replacing netsh portproxy. Other ports (tests) never take it. Listener checks below admit that address too.
$relayListen=$null;$relayPeer=$null
try{$relayConfig=Import-PowerShellDataFile -LiteralPath (Join-Path $PSScriptRoot 'stack.config.psd1');if([string]$relayConfig.WebRelayListen -match '^(\d{1,3}(?:\.\d{1,3}){3}):(\d+)$' -and [int]$Matches[2] -eq $Port -and $Matches[1] -ne '0.0.0.0'){$relayListen=$Matches[1];$relayPeer=[string]$relayConfig.WebRelayPeer}}catch{}
$listenAllowed=@('127.0.0.1','::1')+@($relayListen|Where-Object{$_})
$auditPath=Join-Path $runtime 'lifecycle-audit.log'
function Write-Audit([string]$event,[string]$detail){
  try{
    $parent=(Get-CimInstance Win32_Process -Filter "ProcessId=$PID" -ErrorAction SilentlyContinue).ParentProcessId
    Add-Content -LiteralPath $auditPath -Encoding utf8 -Value ("{0} event={1} caller_pid={2} caller_parent={3} detail={4}" -f ([DateTimeOffset]::Now.ToOffset([TimeSpan]::FromHours(8)).ToString('o')),$event,$PID,$parent,$detail)
  }catch{}
}

function Resolve-AuctionAssetRoot([string]$relativeRoot,[string]$baseRoot){
  if([string]::IsNullOrEmpty($relativeRoot)){return $null}
  $admitted='.local/ro-stack/private-assets/auction/49cddeb772ace2cdffca0db550bbefd48c9472ff76749f26a6610611fa87f8b4'
  if($relativeRoot -cne $admitted){throw 'Auction private root is not admitted.'}
  $base=[IO.Path]::GetFullPath($baseRoot)
  $cursor=$base
  foreach($part in @('') + $relativeRoot.Split('/')){
    if($part){$cursor=Join-Path $cursor $part}
    $item=Get-Item -LiteralPath $cursor -Force -ErrorAction Stop
    if(-not $item.PSIsContainer -or ($item.Attributes -band [IO.FileAttributes]::ReparsePoint)){throw 'Auction private root containment failed.'}
  }
  $recordPath=Join-Path $base 'docs/project-control/world-tree-auction-v1-private-assets.json'
  $record=Get-Content -LiteralPath $recordPath -Raw -Encoding utf8|ConvertFrom-Json
  if($record.record -cne 'WORLD_TREE_AUCTION_V1_PRIVATE_ASSETS' -or $record.assetTreeSha256 -cne '49cddeb772ace2cdffca0db550bbefd48c9472ff76749f26a6610611fa87f8b4' -or $record.fileCount -ne 486 -or @($record.files).Count -ne 486){throw 'Auction private record identity failed.'}
  return $cursor
}

function Read-State([string]$path){
  try{return Get-Content -LiteralPath $path -Raw -Encoding utf8 -ErrorAction Stop|ConvertFrom-Json}catch{return $null}
}
function Write-State([string]$path,$value){
  $temporary="$path.$PID.tmp"
  $value|ConvertTo-Json|Set-Content -LiteralPath $temporary -Encoding utf8
  Move-Item -LiteralPath $temporary -Destination $path -Force
}
function Get-OwnedProcess($processId,$startTicks,[string]$name,[string]$entry,[long]$legacyStartedAt=0){
  if(-not $processId){return $null}
  # Only "process gone" means not owned; an identity query failure throws so start/stop abort and keep state.
  try{$process=Get-Process -Id ([int]$processId) -ErrorAction Stop}catch{if($_.FullyQualifiedErrorId -like 'NoProcessFoundForGivenId*'){return $null};throw "DASHBOARD_IDENTITY_CHECK_FAILED pid=$processId reason=process_query"}
  try{
    if($process.ProcessName -ne $name){return $null}
    if($startTicks){
      if($process.StartTime.ToUniversalTime().Ticks -ne [long]$startTicks){return $null}
    }else{
      # Previous launcher recorded wall time immediately after Start-Process.
      $actualStart=([DateTimeOffset]$process.StartTime).ToUnixTimeMilliseconds()
      # Legacy launchers wrote startedAt after Start-Process with no bounded delay: only require it not to predate the process.
      if($legacyStartedAt -lt $actualStart){return $null}
    }
  }catch{$exited=$null;try{$exited=$process.HasExited}catch{};if($exited -eq $true){return $null};throw "DASHBOARD_IDENTITY_CHECK_FAILED pid=$processId reason=start_time"}
  try{$cim=Get-CimInstance Win32_Process -Filter "ProcessId=$processId" -ErrorAction Stop}catch{throw "DASHBOARD_IDENTITY_CHECK_FAILED pid=$processId"}
  if(-not $cim){try{$again=Get-Process -Id ([int]$processId) -ErrorAction Stop}catch{if($_.FullyQualifiedErrorId -like 'NoProcessFoundForGivenId*'){return $null};throw "DASHBOARD_IDENTITY_CHECK_FAILED pid=$processId reason=process_recheck"};$gone=$null;try{$gone=$again.HasExited}catch{};if($gone -eq $true){return $null};throw "DASHBOARD_IDENTITY_CHECK_FAILED pid=$processId reason=cim_empty"}
  if([string]::IsNullOrWhiteSpace([string]$cim.CommandLine)){throw "DASHBOARD_IDENTITY_CHECK_FAILED pid=$processId reason=empty_command_line"}
  if($cim.CommandLine -match ('(?:^|\s)"?'+[regex]::Escape($entry)+'"?(?:\s|$)')){return $process}
  return $null
}
function Get-DashboardProcess {
  $state=Read-State $statePath
  return Get-OwnedProcess $state.pid $state.processStartTicks 'node' $scriptPath $state.startedAt
}
function Get-SupervisorProcess {
  $state=Read-State $supervisorPath
  return Get-OwnedProcess $state.pid $state.processStartTicks 'powershell' $servicePath
}
function Remove-OldDashboardLogs {
  foreach($kind in @('out','err','stdin')){
    Get-ChildItem -LiteralPath $runtime -Filter "*.$kind.log" -File -ErrorAction SilentlyContinue|
      Sort-Object Name -Descending|Select-Object -Skip 20|ForEach-Object {
        Remove-Item -LiteralPath $_.FullName -Force -ErrorAction SilentlyContinue
      }
  }
}

# Cross-process mutex for start/stop state checks and process changes (G8L-211 review).
$lifecycleMutex=New-Object Threading.Mutex($false,'Global\G8L-dashboard-service-lifecycle')
# start/stop only: health/probe stay lock-free and a long-running supervise never holds it (released at process exit).
$lifecycleHeld=$false
if($Action -in @('start','stop')){try{if(-not $lifecycleMutex.WaitOne([TimeSpan]::FromSeconds(60))){throw 'DASHBOARD_LIFECYCLE_LOCK_TIMEOUT'}}catch [Threading.AbandonedMutexException]{};$lifecycleHeld=$true}
# Release on every exit path (exit inside try runs finally), so in-process callers (demo-watchdog `&`) never keep the lock.
try{
if($Action -eq 'stop'){
  $supervisor=Get-SupervisorProcess
  # Remove desired state first, so an intentional stop never triggers a restart.
  Remove-Item -LiteralPath $supervisorPath -Force -ErrorAction SilentlyContinue
  if($supervisor -and -not $supervisor.WaitForExit(5000)){
    $owned=Get-OwnedProcess $supervisor.Id $supervisor.StartTime.ToUniversalTime().Ticks 'powershell' $servicePath
    if($owned){Stop-Process -Id $owned.Id -Force}
  }
  $process=Get-DashboardProcess
  Write-Audit 'stop' ("target=" + $(if($process){$process.Id}else{'none'}))
  if($process){Stop-Process -Id $process.Id -Force}
  Remove-Item -LiteralPath $statePath -Force -ErrorAction SilentlyContinue
  Write-Host 'Dashboard stopped.'
  exit 0
}

if($Action -eq 'health'){
  try{
    $state=Invoke-RestMethod "$origin/api/internal/health" -TimeoutSec 3
    $listeners=@(Get-NetTCPConnection -State Listen -LocalPort $Port -ErrorAction Stop)
    $loopbackOnly=$listeners.Count -gt 0 -and @($listeners|Where-Object{$_.LocalAddress -notin $listenAllowed}).Count -eq 0
    if($loopbackOnly -and $state.services.database -and $state.services.login -and $state.services.character -and $state.services.map){Write-Host 'DASHBOARD_HEALTHY';exit 0}
  }catch{}
  Write-Host 'DASHBOARD_UNHEALTHY'
  exit 1
}

if($Action -eq 'probe'){
  try{
    $state=Invoke-RestMethod "$origin/api/internal/probe" -TimeoutSec 3
    $listeners=@(Get-NetTCPConnection -State Listen -LocalPort $Port -ErrorAction Stop)
    $loopbackOnly=$listeners.Count -gt 0 -and @($listeners|Where-Object{$_.LocalAddress -notin $listenAllowed}).Count -eq 0
    if($loopbackOnly -and $state.ok){Write-Host 'DASHBOARD_PROBE_HEALTHY';exit 0}
  }catch{}
  Write-Host 'DASHBOARD_PROBE_UNHEALTHY'
  exit 1
}

New-Item -ItemType Directory -Force -Path $runtime|Out-Null
# stop always removes state.json/supervisor.json; a leftover entry whose process is gone means it exited without us (legacy mode has no supervisor to see it).
function Write-StaleExitAudit {
  try{
    $state=Read-State $statePath
    if($state.pid -and -not (Get-DashboardProcess)){Write-Audit 'child_exit' ("UNEXPECTED_EXIT pid={0} exit=unknown initiated=no detected=start_stale_state startedAt={1}" -f $state.pid,$state.startedAt)}
  }catch{}
}
function Start-DashboardChild {
$canaryConfigPath=Join-Path $runtime 'web-experience-canary.json'
if(Test-Path -LiteralPath $canaryConfigPath){
  try{
    $canary=Get-Content -LiteralPath $canaryConfigPath -Raw|ConvertFrom-Json
    if($null -ne $canary.enabled){$env:WEB_EXPERIENCE_CANARY_ENABLED=if($canary.enabled){'1'}else{'0'}}
    if($null -ne $canary.percentage){$env:WEB_EXPERIENCE_CANARY_PERCENTAGE=[string]$canary.percentage}
    if($null -ne $canary.accounts){$env:WEB_EXPERIENCE_CANARY_ACCOUNTS=($canary.accounts -join ',')}
    if($null -ne $canary.characters){$env:WEB_EXPERIENCE_CANARY_CHARACTERS=($canary.characters -join ',')}
    if($null -ne $canary.users){$env:WEB_EXPERIENCE_CANARY_USERS=($canary.users -join ',')}
  }catch{Write-Host "Web Experience canary config ignored: $($_.Exception.Message)"}
}
# Windows removes empty environment values. A comma parses as an empty allowlist
# in dashboard.mjs while retaining the configured variable name in the child.
foreach($key in @('WEB_EXPERIENCE_CANARY_ACCOUNTS','WEB_EXPERIENCE_CANARY_CHARACTERS','WEB_EXPERIENCE_CANARY_USERS')){
  if(-not [Environment]::GetEnvironmentVariable($key,'Process')){[Environment]::SetEnvironmentVariable($key,',','Process')}
}
if(-not $env:WEB_EXPERIENCE_CANARY_ENABLED){$env:WEB_EXPERIENCE_CANARY_ENABLED='0'}
if(-not $env:WEB_EXPERIENCE_CANARY_PERCENTAGE){$env:WEB_EXPERIENCE_CANARY_PERCENTAGE='0'}
$stamp=(Get-Date -Format 'yyyyMMdd-HHmmss-fff')+'-'+[guid]::NewGuid().ToString('N')
$stdout=Join-Path $runtime "$stamp.out.log";$stderr=Join-Path $runtime "$stamp.err.log"
$stdin=Join-Path $runtime "$stamp.stdin.log"
New-Item -ItemType File -Force -Path $stdin|Out-Null
$nodeExe=(Get-Command node -ErrorAction Stop).Source
$previousAuctionRoot=[Environment]::GetEnvironmentVariable('G8L_AUCTION_ASSET_ROOT','Process')
$previousHost=$env:RO_DASHBOARD_HOST
$previousNativeSupplyPolicy=$env:PA_NATIVE_SUPPLY_POLICY_ENABLED
$previousHuntSafety=$env:PA_HUNT_SAFETY_V1_ENABLED
$previousHuntBackup=$env:PA_HUNT_BACKUP_V1_ENABLED
$previousPotion=$env:PA_POTION_ENABLED
$previousM1AcceptanceFixture=$env:RO_M1_ACCEPTANCE_FIXTURE_ENABLED
$previousTestFixtureCommands=$env:RO_TEST_FIXTURE_COMMANDS_ENABLED
$previousResultWake=$env:PERSISTENT_AGENT_RESULT_WAKE_PORT
$previousGachaTransactions=$env:GACHA_TRANSACTIONS_ENABLED
$previousEventPort=$env:PERSISTENT_AGENT_EVENT_PORT
$previousMoveDirect=$env:PERSISTENT_AGENT_MOVE_DIRECT
$stackConfig=Import-PowerShellDataFile -LiteralPath (Join-Path $PSScriptRoot 'stack.config.psd1')
$env:PA_NATIVE_SUPPLY_POLICY_ENABLED=if($stackConfig.WebNativeSupplyPolicyEnabled){'1'}else{'0'}
# HUNT_SETTINGS_V3: enable only together with the matching Native (start_farm huntSafety).
$env:PA_HUNT_SAFETY_V1_ENABLED=if($stackConfig.WebHuntSafetyEnabled){'1'}else{'0'}
$env:PA_HUNT_BACKUP_V1_ENABLED='0'
try {
  $huntRegistry=Get-Content -LiteralPath (Join-Path $projectRoot '.local/ro-stack/rathena/conf/persistent_agent_commands.json') -Raw -Encoding UTF8 -ErrorAction Stop | ConvertFrom-Json -ErrorAction Stop
  $huntFarm=@($huntRegistry.commands | Where-Object { $_.action -ceq 'start_farm' })
  if($huntFarm.Count -eq 1 -and $huntFarm[0].payload.optional.backupSkillId -ceq 'integer'){$env:PA_HUNT_BACKUP_V1_ENABLED='1'}
} catch { Write-Warning 'Backup skill disabled: command registry unavailable.' }
# G8L-211: turn on together with Native battle config potion (new characters get no old red potions).
$env:PA_POTION_ENABLED=if($stackConfig.WebPotionEnabled){'1'}else{'0'}
$env:RO_M1_ACCEPTANCE_FIXTURE_ENABLED=if($stackConfig.WebM1AcceptanceFixtureEnabled){'1'}else{'0'}
$env:RO_TEST_FIXTURE_COMMANDS_ENABLED=if($stackConfig.WebTestFixtureCommandsEnabled){'1'}else{'0'}
$env:PERSISTENT_AGENT_RESULT_WAKE_PORT=[string]$stackConfig.PersistentAgentResultWakePort
# G8L-211 notify relay: unset/0 keeps the relay absent (pa-notify-relay.mjs).
if($stackConfig.PersistentAgentEventPort){$env:PERSISTENT_AGENT_EVENT_PORT=[string]$stackConfig.PersistentAgentEventPort}else{Remove-Item Env:PERSISTENT_AGENT_EVENT_PORT -ErrorAction SilentlyContinue}
# G8L-211 move direct: Web sends MOVE only after the hub answers CAPS MOVE (Native on first); off keeps explore_move on the DB path.
$env:PERSISTENT_AGENT_MOVE_DIRECT=if($stackConfig.WebMoveDirectEnabled){'1'}else{'0'}
if(-not $env:DEEPSEEK_API_KEY){$env:DEEPSEEK_API_KEY=[Environment]::GetEnvironmentVariable('DEEPSEEK_API_KEY','User')} # NPC chat (G8L-211): the watchdog may hold an older environment
if(-not $env:FISH_API_KEY){try{$env:FISH_API_KEY=[Net.NetworkCredential]::new('',(ConvertTo-SecureString ([IO.File]::ReadAllText((Join-Path $env:LOCALAPPDATA 'FishAudioNpc\api-key.dpapi'))) -ErrorAction Stop)).Password}catch{}} # NPC live voice (G8L-291): user-encrypted file; missing or unreadable = live voice stays off
$env:RO_DASHBOARD_HOST='127.0.0.1'
$previousRelayHost=$env:RO_DASHBOARD_RELAY_HOST;$previousRelayPeer=$env:RO_DASHBOARD_RELAY_PEER
if($relayListen){$env:RO_DASHBOARD_RELAY_HOST=$relayListen;$env:RO_DASHBOARD_RELAY_PEER=$relayPeer}else{Remove-Item Env:RO_DASHBOARD_RELAY_HOST,Env:RO_DASHBOARD_RELAY_PEER -ErrorAction SilentlyContinue}
$env:GACHA_TRANSACTIONS_ENABLED='true'
$oauthKeys=@('GOOGLE_CLIENT_ID','GOOGLE_CLIENT_SECRET','GOOGLE_REDIRECT_URI','DISCORD_CLIENT_ID','DISCORD_CLIENT_SECRET','DISCORD_REDIRECT_URI')
$previousOAuth=@{};foreach($key in $oauthKeys){$previousOAuth[$key]=[Environment]::GetEnvironmentVariable($key,'Process')}
try{
  $oauthConfigPath='C:\Users\Administrator\.codex\secrets\ghost-island-oauth.json'
  if(Test-Path -LiteralPath $oauthConfigPath){
    try{
      $oauthText=Get-Content -LiteralPath $oauthConfigPath -Raw -Encoding utf8
      if(-not $oauthText.TrimStart([char]0xFEFF).TrimStart().StartsWith('{')){throw 'INVALID_OAUTH_OBJECT'}
      $oauthConfig=$oauthText|ConvertFrom-Json -ErrorAction Stop
    }catch{throw 'Dashboard OAuth configuration cannot be read as an object.'}
    if($oauthConfig -isnot [pscustomobject]){throw 'Dashboard OAuth configuration must be an object.'}
    foreach($key in $oauthKeys){
      $property=$oauthConfig.PSObject.Properties|Where-Object{$_.Name -ceq $key}
      if($null -ne $property){
        if($null -ne $property.Value -and $property.Value -isnot [string]){throw 'Dashboard OAuth configuration values must be strings or null.'}
        if($null -eq $property.Value){Remove-Item -LiteralPath ('Env:'+$key) -ErrorAction SilentlyContinue}else{[Environment]::SetEnvironmentVariable($key,$property.Value,'Process')}
      }
    }
  }
  # Missing/unadmitted private auction assets must not block dashboard start: warn and run without them.
  try{$auctionRoot=Resolve-AuctionAssetRoot $stackConfig.AuctionAssetRootRelative $projectRoot}catch{$auctionRoot=$null;Write-Audit 'auction_asset_root_warning' ('reason='+$_.Exception.Message);Write-Warning "Auction private asset root unavailable: $($_.Exception.Message)"}
  if($null -eq $auctionRoot){Remove-Item Env:G8L_AUCTION_ASSET_ROOT -ErrorAction SilentlyContinue}else{$env:G8L_AUCTION_ASSET_ROOT=$auctionRoot}
  $process=Start-Process -FilePath $nodeExe -ArgumentList @('"'+$scriptPath+'"') -WorkingDirectory $projectRoot -WindowStyle Hidden -RedirectStandardInput $stdin -RedirectStandardOutput $stdout -RedirectStandardError $stderr -PassThru
}catch{Write-Audit 'start_failed' 'reason=process_launch';throw}finally{
  if($null -eq $previousAuctionRoot){Remove-Item Env:G8L_AUCTION_ASSET_ROOT -ErrorAction SilentlyContinue}else{$env:G8L_AUCTION_ASSET_ROOT=$previousAuctionRoot}
  foreach($key in $oauthKeys){if($null -eq $previousOAuth[$key]){Remove-Item -LiteralPath ('Env:'+$key) -ErrorAction SilentlyContinue}else{[Environment]::SetEnvironmentVariable($key,$previousOAuth[$key],'Process')}}
  $env:RO_DASHBOARD_HOST=$previousHost
  if($null -eq $previousRelayHost){Remove-Item Env:RO_DASHBOARD_RELAY_HOST -ErrorAction SilentlyContinue}else{$env:RO_DASHBOARD_RELAY_HOST=$previousRelayHost}
  if($null -eq $previousRelayPeer){Remove-Item Env:RO_DASHBOARD_RELAY_PEER -ErrorAction SilentlyContinue}else{$env:RO_DASHBOARD_RELAY_PEER=$previousRelayPeer}
  if($null -eq $previousNativeSupplyPolicy){Remove-Item Env:PA_NATIVE_SUPPLY_POLICY_ENABLED -ErrorAction SilentlyContinue}else{$env:PA_NATIVE_SUPPLY_POLICY_ENABLED=$previousNativeSupplyPolicy}
  if($null -eq $previousHuntSafety){Remove-Item Env:PA_HUNT_SAFETY_V1_ENABLED -ErrorAction SilentlyContinue}else{$env:PA_HUNT_SAFETY_V1_ENABLED=$previousHuntSafety}
  if($null -eq $previousHuntBackup){Remove-Item Env:PA_HUNT_BACKUP_V1_ENABLED -ErrorAction SilentlyContinue}else{$env:PA_HUNT_BACKUP_V1_ENABLED=$previousHuntBackup}
  if($null -eq $previousPotion){Remove-Item Env:PA_POTION_ENABLED -ErrorAction SilentlyContinue}else{$env:PA_POTION_ENABLED=$previousPotion}
  if($null -eq $previousM1AcceptanceFixture){Remove-Item Env:RO_M1_ACCEPTANCE_FIXTURE_ENABLED -ErrorAction SilentlyContinue}else{$env:RO_M1_ACCEPTANCE_FIXTURE_ENABLED=$previousM1AcceptanceFixture}
  if($null -eq $previousTestFixtureCommands){Remove-Item Env:RO_TEST_FIXTURE_COMMANDS_ENABLED -ErrorAction SilentlyContinue}else{$env:RO_TEST_FIXTURE_COMMANDS_ENABLED=$previousTestFixtureCommands}
  if($null -eq $previousResultWake){Remove-Item Env:PERSISTENT_AGENT_RESULT_WAKE_PORT -ErrorAction SilentlyContinue}else{$env:PERSISTENT_AGENT_RESULT_WAKE_PORT=$previousResultWake}
  if($null -eq $previousGachaTransactions){Remove-Item Env:GACHA_TRANSACTIONS_ENABLED -ErrorAction SilentlyContinue}else{$env:GACHA_TRANSACTIONS_ENABLED=$previousGachaTransactions}
  if($null -eq $previousEventPort){Remove-Item Env:PERSISTENT_AGENT_EVENT_PORT -ErrorAction SilentlyContinue}else{$env:PERSISTENT_AGENT_EVENT_PORT=$previousEventPort}
  if($null -eq $previousMoveDirect){Remove-Item Env:PERSISTENT_AGENT_MOVE_DIRECT -ErrorAction SilentlyContinue}else{$env:PERSISTENT_AGENT_MOVE_DIRECT=$previousMoveDirect}
}
@{pid=$process.Id;processStartTicks=[string]$process.StartTime.ToUniversalTime().Ticks;startedAt=[DateTimeOffset]::UtcNow.ToUnixTimeMilliseconds();stdout=$stdout;stderr=$stderr}|ForEach-Object {Write-State $statePath $_}
Write-Audit 'child_start' "pid=$($process.Id) port=$Port"
return $process
}

if($Action -eq 'supervise'){
  if(-not $SupervisorId){throw 'SUPERVISOR_ID_REQUIRED'}
  $deadline=(Get-Date).AddSeconds(5)
  do{
    $desired=Read-State $supervisorPath
    if($desired.id -eq $SupervisorId){break}
    Start-Sleep -Milliseconds 100
  }while((Get-Date) -lt $deadline)
  if($desired.id -ne $SupervisorId -or [int]$desired.pid -ne $PID){exit 1}
  $child=Get-DashboardProcess
  $childStartedAt=Get-Date
  $restartDelay=1
  $retryNeeded=$false
  try{
    while((Read-State $supervisorPath).id -eq $SupervisorId){
      try{
        if(-not $child -or $child.HasExited){
          if($child){
            # Exit is ours only when the supervisor desired state was already removed/handed off (stop/deploy); otherwise the child died on its own or was killed externally.
            $initiated=(Read-State $supervisorPath).id -ne $SupervisorId
            $exitCode='unknown';try{$exitCode=$child.ExitCode}catch{}
            Write-Audit 'child_exit' ("{0}exit={1} pid={2} initiated={3}" -f $(if($initiated){''}else{'UNEXPECTED_EXIT '}),$exitCode,$child.Id,$(if($initiated){'yes'}else{'no'}))
            if(((Get-Date)-$childStartedAt).TotalSeconds -ge 60){$restartDelay=1}
            $child=$null
            $retryNeeded=$true
          }
          if($retryNeeded){
            # Stay responsive to stop/handoff even at the 60-second cap.
            for($waited=0;$waited -lt $restartDelay -and (Read-State $supervisorPath).id -eq $SupervisorId;$waited++){Start-Sleep -Seconds 1}
            $restartDelay=[Math]::Min(60,$restartDelay*2)
            if((Read-State $supervisorPath).id -ne $SupervisorId){break}
          }
          try{$child=Start-DashboardChild}finally{Remove-OldDashboardLogs}
          # Redirected Process objects can lose their timing properties on exit.
          $childStartedAt=Get-Date
          $retryNeeded=$false
        }
        [void]$child.WaitForExit(1000)
      }catch{Write-Audit 'supervisor_retry' 'reason=child_launch';$retryNeeded=$true}
    }
  }finally{
    if((Read-State $supervisorPath).id -eq $SupervisorId -or -not(Test-Path -LiteralPath $supervisorPath)){
      $owned=if($child){Get-OwnedProcess $child.Id $child.StartTime.ToUniversalTime().Ticks 'node' $scriptPath}else{$null}
      if($owned){Stop-Process -Id $owned.Id -Force -ErrorAction SilentlyContinue}
      if((Read-State $statePath).pid -eq $child.Id){Remove-Item -LiteralPath $statePath -Force -ErrorAction SilentlyContinue}
    }
    Write-Audit 'supervisor_stop' "pid=$PID"
  }
  exit 0
}

# G8L-271 supervisor is opt-in (stack.config WebDashboardSupervisorEnabled, default off).
# Off: legacy single child started directly, as on production before G8L-271.
$supervisorEnabled=[bool](Import-PowerShellDataFile -LiteralPath (Join-Path $PSScriptRoot 'stack.config.psd1')).WebDashboardSupervisorEnabled
if(-not(Get-SupervisorProcess)){Write-StaleExitAudit}
if($supervisorEnabled){
if(-not(Get-SupervisorProcess)){
  $id=[guid]::NewGuid().ToString('N')
  $powershell=(Get-Command powershell.exe -ErrorAction Stop).Source
  $arguments=@('-NoProfile','-NonInteractive','-ExecutionPolicy','Bypass','-File',('"'+$servicePath+'"'),'supervise','-Port',[string]$Port,'-SupervisorId',$id)
  # ShellExecute creates a detached hidden console. Redirecting this launch
  # inherits caller pipe handles and can keep a CLI caller waiting after exit.
  $supervisor=Start-Process -FilePath $powershell -ArgumentList $arguments -WorkingDirectory $projectRoot -WindowStyle Hidden -PassThru
  Write-State $supervisorPath @{id=$id;pid=$supervisor.Id;processStartTicks=[string]$supervisor.StartTime.ToUniversalTime().Ticks}
  Write-Audit 'supervisor_start' "pid=$($supervisor.Id) port=$Port"
}
}else{
  # Legacy (pre-G8L-271) semantics: already running -> immediate success; else one child and a 10 s health wait.
  # A supervisor left from WebDashboardSupervisorEnabled=$true would restart its own child: require stop first.
  if(Get-SupervisorProcess){Write-Audit 'start_failed' 'reason=supervisor_running_flag_off';throw 'DASHBOARD_SUPERVISOR_RUNNING_STOP_FIRST'}
  if(Get-DashboardProcess){Write-Host 'Dashboard already running.';exit 0}
  $null=Start-DashboardChild
}
$deadline=(Get-Date).AddSeconds($(if($supervisorEnabled){30}else{10}))
do{try{
  $process=Get-DashboardProcess
  $null=Invoke-RestMethod "$origin/api/health" -TimeoutSec 2
  $listeners=@(Get-NetTCPConnection -State Listen -LocalPort $Port -ErrorAction Stop)
  if($process -and $listeners.Count -gt 0 -and @($listeners|Where-Object{$_.OwningProcess -ne $process.Id -or $_.LocalAddress -notin $listenAllowed}).Count -eq 0){Write-Audit 'start' "pid=$($process.Id)";Write-Host "Dashboard started: $origin/";exit 0}
}catch{Start-Sleep -Milliseconds 250}}while((Get-Date)-lt$deadline)
Write-Audit 'start_failed' 'reason=health_timeout'
throw "Dashboard startup timed out. See $runtime"
}finally{if($lifecycleHeld){try{$lifecycleMutex.ReleaseMutex()}catch{}};$lifecycleMutex.Dispose()}
