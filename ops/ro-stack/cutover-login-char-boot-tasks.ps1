# G8L-211 deployment switch: login/char from the logon session to the session-0 boot tasks. DRY-RUN unless -Execute.
#   preflight -> back up map task + state.json -> register tasks -> gracefully stop map, char, login -> gate the map action
#   -> start login, char, map through the tasks -> verify session 0, boot trigger, S4U, connection gates.
# Any failure after the backup rolls back: stop what the tasks started, remove the new tasks, restore the map action,
# then login (launcher through CIM) and char (Start-CharDetached) in this session, map through its task.
# Result: <RunRoot>\<RunId>.json. Exit 0 PASS / DRY_RUN_PASS / ALREADY_CUTOVER, 1 preflight failed (nothing changed),
# 2 ROLLED_BACK, 3 ROLLBACK_FAILED (next_step ESCALATE). Run it from the logon session the servers are in.
[CmdletBinding()]
param(
  [string]$ProductionRoot='C:\Users\Administrator\ghost-island-production\ro-stack',
  [ValidatePattern('^[A-Za-z0-9][A-Za-z0-9_.-]*$')][string]$RunId=('CUTOVER-'+(Get-Date -Format 'yyyyMMdd-HHmmss')),
  [string]$RunRoot,
  [switch]$Execute,
  [ValidatePattern('^[A-Za-z0-9][A-Za-z0-9_.-]*$')][string]$MapTaskName='GhostIslandRO-CanonicalMap',
  [ValidatePattern('^[A-Za-z0-9][A-Za-z0-9_.-]*$')][string]$LoginTaskName='GhostIslandRO-CanonicalLogin',
  [ValidatePattern('^[A-Za-z0-9][A-Za-z0-9_.-]*$')][string]$CharTaskName='GhostIslandRO-CanonicalChar',
  [ValidateRange(1,3600)][int]$UpstreamWaitSeconds=300,
  [ValidateRange(1,600)][int]$StopTimeoutSeconds=60,
  [ValidateRange(1,600)][int]$StartTimeoutSeconds=120
)
$ErrorActionPreference='Stop'
. (Join-Path $PSScriptRoot 'boot-tasks.lib.ps1')
$ProductionRoot=[IO.Path]::GetFullPath($ProductionRoot)
$ops=Join-Path $ProductionRoot 'ops\ro-stack'
$runtime=Join-Path $ProductionRoot '.local\ro-stack'
$rathena=Join-Path $runtime 'rathena'
$logs=Join-Path $runtime 'logs'
$statePath=Join-Path $runtime 'state.json'
$helper=Join-Path $ops 'graceful-console-signal.ps1'
$mapLauncher=Join-Path $ops 'map-launcher.ps1'
$loginLauncher=Join-Path $ops 'login-launcher.ps1'
$servers=@('map','char','login')
$exe=@{login=(Join-Path $rathena 'login-server.exe');char=(Join-Path $rathena 'char-server.exe');map=(Join-Path $rathena 'map-server.exe')}
if(-not $RunRoot){$RunRoot=Join-Path $logs 'cutover'}
[IO.Directory]::CreateDirectory($RunRoot)|Out-Null
$receiptPath=Join-Path $RunRoot ($RunId+'.json')
if(Test-Path -LiteralPath $receiptPath){throw 'RUN_ID_ALREADY_USED'}
$config=Import-PowerShellDataFile -LiteralPath (Join-Path $ops 'stack.config.psd1')
$ports=@{login=[int]$config.LoginPort;char=[int]$config.CharacterPort;map=[int]$config.MapPort}
$stopBudget=$StopTimeoutSeconds*1000
$startBudget=$StartTimeoutSeconds*1000
$receipt=[ordered]@{run=$RunId;mode=$(if($Execute){'EXECUTE'}else{'DRY_RUN'});production_root=$ProductionRoot;result='RUNNING';steps=[ordered]@{}}
function Save{$receipt.updated_utc=[datetime]::UtcNow.ToString('o');[IO.File]::WriteAllText($receiptPath,($receipt|ConvertTo-Json -Depth 8),[Text.UTF8Encoding]::new($false))}
function Step([string]$Name,[scriptblock]$Body){
  $receipt.steps[$Name]='RUNNING';Save
  try{$v=& $Body;$receipt.steps[$Name]='PASS';Save;return $v}catch{$receipt.steps[$Name]='FAIL:'+$_.Exception.Message;Save;throw}
}
function Get-Tracked([string]$Name){@((Get-Content -LiteralPath $statePath -Encoding UTF8 -Raw|ConvertFrom-Json).processes|Where-Object name -eq $Name)}
function Stop-One([string]$Name,$Principal){
  # Session 0 goes through a signal task; a logon-session server is signalled directly (helper enforces same session).
  foreach($p in @(Get-RuntimeProcess -ExePath $exe[$Name])){
    $by=if($p.SessionId -eq 0){$Principal}else{$null}
    Stop-CharGraceful -Process $p -ExePath $exe[$Name] -HelperPath $helper -ResultPath (Join-Path $RunRoot "$RunId-$Name-signal-$(Get-Date -f HHmmssfff).json") -CharPort $ports[$Name] -TimeoutMilliseconds $stopBudget -Principal $by -LogsRoot $logs|Out-Null
  }
}
function Assert-Preflight{
  foreach($f in @('login-launcher.ps1','char-launcher.ps1','map-launcher.ps1','boot-tasks.lib.ps1','char-lifecycle.lib.ps1','restart-map.lib.ps1','map-console.lib.ps1','graceful-console-signal.ps1')){
    if(-not (Test-Path -LiteralPath (Join-Path $ops $f))){throw "CUTOVER_FILE_MISSING:$f"}
  }
  Get-Service -Name $config.MariaDbService -ErrorAction Stop|Out-Null
  $map=Get-ScheduledTask -TaskName $MapTaskName -ErrorAction Stop
  Assert-MapTask -Task $map -LauncherPath $mapLauncher
  Assert-BootPrincipal -Task $map
  Get-MapTaskUpstreamAction -MapTask $map -MapLauncherPath $mapLauncher -Seconds $UpstreamWaitSeconds|Out-Null
  $caller=(Get-CimInstance Win32_Process -Filter "ProcessId=$PID").SessionId
  $facts=[ordered]@{caller_session=[int]$caller}
  foreach($n in $servers){
    $live=@(Get-RuntimeProcess -ExePath $exe[$n]);$tracked=@(Get-Tracked $n)
    if($live.Count -ne 1 -or $tracked.Count -ne 1 -or $tracked[0].id -ne $live[0].ProcessId){throw "CUTOVER_IDENTITY_MISMATCH_$n"}
    $listen=@(Get-MapTcpConnection -State Listen -LocalPort $ports[$n])
    if(-not $listen.Count -or @($listen|Where-Object OwningProcess -ne $live[0].ProcessId).Count){throw "CUTOVER_PORT_OWNER_MISMATCH_$n"}
    $facts["${n}_pid"]=[int]$live[0].ProcessId;$facts["${n}_session"]=[int]$live[0].SessionId
    # Direct signal only works from the server's own session: refuse before anything stops, not halfway through.
    if($live[0].SessionId -ne 0 -and $live[0].SessionId -ne $caller){throw "CUTOVER_RUN_FROM_SESSION_$($live[0].SessionId)"}
  }
  if($facts.map_session -ne 0){throw 'MAP_SESSION_NOT_ZERO'}
  return $facts
}
function Assert-Verified{
  $out=[ordered]@{}
  foreach($t in @(@{n='login';task=$LoginTaskName},@{n='char';task=$CharTaskName},@{n='map';task=$MapTaskName})){
    $n=$t.n
    $live=@(Get-RuntimeProcess -ExePath $exe[$n]);$tracked=@(Get-Tracked $n)
    if($live.Count -ne 1 -or $tracked.Count -ne 1 -or $tracked[0].id -ne $live[0].ProcessId){throw "CUTOVER_VERIFY_IDENTITY_$n"}
    if($live[0].SessionId -ne 0){throw "CUTOVER_VERIFY_SESSION_$n"}
    $task=Get-ScheduledTask -TaskName $t.task -ErrorAction Stop
    if($task.State -ne 'Running'){throw "CUTOVER_VERIFY_TASK_NOT_RUNNING_$n"}
    if(-not @($task.Triggers|Where-Object {$_.CimClass.CimClassName -eq 'MSFT_TaskBootTrigger'}).Count){throw "CUTOVER_VERIFY_TRIGGER_$n"}
    Assert-BootPrincipal -Task $task
    $out[$n]=[ordered]@{pid=[int]$live[0].ProcessId;session=[int]$live[0].SessionId;task_state=[string]$task.State;trigger='MSFT_TaskBootTrigger';logon_type=[string]$task.Principal.LogonType;run_level=[string]$task.Principal.RunLevel}
  }
  $c=@(Get-Tracked 'char')[0]
  Wait-CharGate -CharPid ([int]$c.id) -ExePath $exe.char -StdoutPath $c.stdout -StderrPath $c.stderr -CharPort $ports.char -LoginPort $ports.login -TimeoutMilliseconds $startBudget|Out-Null
  $m=@(Get-Tracked 'map')[0]
  Wait-MapReady -NewMapId ([int]$m.id) -OldMapId 0 -ExpectedPath $exe.map -LogPath $m.stdout -MapPort $ports.map -CharPort $ports.char -TimeoutMilliseconds $startBudget|Out-Null
  return $out
}
function Start-LoginInThisSession{
  # The launcher without its task: same gates and state.json, in the caller's session, outside the caller's job (CIM).
  $old=@(Get-Tracked 'login');$oldId=if($old.Count -eq 1){[int]$old[0].id}else{0}
  $shell=Join-Path $env:SystemRoot 'System32\WindowsPowerShell\v1.0\powershell.exe'
  $si=New-CimInstance -ClassName Win32_ProcessStartup -ClientOnly -Property @{ShowWindow=[uint16]0}
  $r=Invoke-CimMethod -ClassName Win32_Process -MethodName Create -Arguments @{CommandLine=('"'+$shell+'" -NoProfile -NonInteractive -ExecutionPolicy Bypass -File "'+$loginLauncher+'"');CurrentDirectory=$ops;ProcessStartupInformation=$si}
  if($r.ReturnValue -ne 0){throw ('LOGIN_LAUNCHER_CREATE_FAILED:'+$r.ReturnValue)}
  $new=Wait-MapCondition -Watch ([Diagnostics.Stopwatch]::StartNew()) -TimeoutMilliseconds $startBudget -ErrorCode 'LOGIN_START_TIMEOUT' -Probe {$e=@(Get-Tracked 'login');if($e.Count -eq 1 -and $e[0].id -ne $oldId -and @(Get-RuntimeProcess -ExePath $exe.login).Count -eq 1){$e[0]}}
  Wait-LoginGate -LoginPid ([int]$new.id) -ExePath $exe.login -StdoutPath $new.stdout -LoginPort $ports.login -TimeoutMilliseconds $startBudget|Out-Null
}
function Invoke-Rollback($Done,$MapTask,$OriginalAction){
  if($Done.stopping){
    # Only what the tasks started: anything still in the logon session was never stopped and stays.
    foreach($n in $servers){if(@(Get-RuntimeProcess -ExePath $exe[$n]|Where-Object SessionId -eq 0).Count){Stop-One $n $MapTask.Principal}}
  }
  if($Done.registered){
    foreach($t in @($LoginTaskName,$CharTaskName)){
      if(Get-ScheduledTask -TaskName $t -ErrorAction SilentlyContinue){
        Wait-MapCondition -Watch ([Diagnostics.Stopwatch]::StartNew()) -TimeoutMilliseconds $stopBudget -ErrorCode 'ROLLBACK_TASK_BUSY' -Probe {(Get-ScheduledTask -TaskName $t).State -ne 'Running'}|Out-Null
        Unregister-ScheduledTask -TaskName $t -Confirm:$false
      }
    }
  }
  if($Done.map_action){Set-ScheduledTask -TaskName $MapTaskName -Action $OriginalAction -ErrorAction Stop|Out-Null}
  if(-not @(Get-RuntimeProcess -ExePath $exe.login).Count){Start-LoginInThisSession}
  if(-not @(Get-RuntimeProcess -ExePath $exe.char).Count){
    $l=Start-CharDetached -ExePath $exe.char -CommandLine ('"'+$exe.char+'"') -WorkingDirectory $rathena -LogsRoot $logs -StatePath $statePath
    Wait-CharGate -CharPid ([int]$l.pid) -CreationTicks ([long]$l.creation_ticks) -ExePath $exe.char -StdoutPath $l.stdout -StderrPath $l.stderr -CharPort $ports.char -LoginPort $ports.login -TimeoutMilliseconds $startBudget|Out-Null
  }
  if(-not @(Get-RuntimeProcess -ExePath $exe.map).Count){
    $m=Start-ServerTask -Name 'map' -TaskName $MapTaskName -ExePath $exe.map -StatePath $statePath -LogsRoot $logs -TimeoutMilliseconds $startBudget
    Wait-MapReady -NewMapId $m.pid -OldMapId 0 -ExpectedPath $exe.map -LogPath $m.stdout -MapPort $ports.map -CharPort $ports.char -TimeoutMilliseconds $startBudget -ExpectedCreationTicks $m.creation_ticks|Out-Null
  }
}

Save
try{
  $receipt.preflight=Assert-Preflight
  $receipt.already_cutover=($receipt.preflight.login_session -eq 0 -and $receipt.preflight.char_session -eq 0)
}catch{
  $receipt.result='FAIL';$receipt.error=$_.Exception.Message;$receipt.next_step='NOTHING_CHANGED_FIX_ERROR_AND_RERUN_DRY_RUN';Save
  "RESULT=FAIL receipt=$receiptPath error=$($receipt.error)"
  exit 1
}
if($receipt.already_cutover){$receipt.result='ALREADY_CUTOVER';Save;"RESULT=ALREADY_CUTOVER receipt=$receiptPath";exit 0}
if(-not $Execute){
  $receipt.result='DRY_RUN_PASS'
  $receipt.plan=@('backup map task and state.json',"register $LoginTaskName and $CharTaskName (boot, S4U, map principal and settings)",'stop map, char, login gracefully',"map action -UpstreamWaitSeconds $UpstreamWaitSeconds",'start login, char, map through the tasks','verify session 0, trigger, principal, gates')
  Save
  "RESULT=DRY_RUN_PASS receipt=$receiptPath"
  exit 0
}
$lock=$null
$done=@{registered=$false;stopping=$false;map_action=$false}
$mapTask=Get-ScheduledTask -TaskName $MapTaskName -ErrorAction Stop
$originalAction=@($mapTask.Actions)[0]
try{
  # Same lock restart-group.ps1 and restart-map.ps1 hold.
  $lock=[IO.File]::Open((Join-Path $runtime 'lifecycle.lock'),'OpenOrCreate','ReadWrite','None')
  Step 'backup' {
    [IO.File]::WriteAllText((Join-Path $RunRoot "$RunId-map-task.xml"),(Export-ScheduledTask -TaskName $MapTaskName),[Text.UTF8Encoding]::new($false))
    Copy-Item -LiteralPath $statePath -Destination (Join-Path $RunRoot "$RunId-state.json")
  }
  $done.registered=$true
  Step 'register_tasks' {Register-ServerBootTasks -OpsRoot $ops -MapTask $mapTask -LoginTaskName $LoginTaskName -CharTaskName $CharTaskName}
  $done.stopping=$true
  Step 'stop_map' {
    Stop-One 'map' $mapTask.Principal
    # IgnoreNew: the launcher must be gone before the map task can be started again.
    Wait-MapCondition -Watch ([Diagnostics.Stopwatch]::StartNew()) -TimeoutMilliseconds $stopBudget -ErrorCode 'MAP_TASK_NOT_READY' -Probe {(Get-ScheduledTask -TaskName $MapTaskName).State -eq 'Ready'}|Out-Null
  }
  Step 'stop_char' {Stop-One 'char' $mapTask.Principal}
  Step 'stop_login' {Stop-One 'login' $mapTask.Principal}
  $done.map_action=$true
  Step 'gate_map_action' {Set-ScheduledTask -TaskName $MapTaskName -Action (Get-MapTaskUpstreamAction -MapTask $mapTask -MapLauncherPath $mapLauncher -Seconds $UpstreamWaitSeconds) -ErrorAction Stop|Out-Null}
  $receipt.started=Step 'start_tasks' {Start-CanonicalServerTasks -OpsRoot $ops -Config $config -LoginTaskName $LoginTaskName -CharTaskName $CharTaskName -MapTaskName $MapTaskName -TimeoutMilliseconds $startBudget}
  $receipt.verified=Step 'verify' {Assert-Verified}
  $receipt.result='PASS';$receipt.next_step='VERIFY_ON_DEMAND_AND_REBOOT_PER_REPORT'
  Save
  "RESULT=PASS receipt=$receiptPath"
  exit 0
}catch{
  $receipt.error=$_.Exception.Message;$receipt.result='ROLLING_BACK';Save
  try{
    Step 'rollback' {Invoke-Rollback $done $mapTask $originalAction}
    $receipt.result='ROLLED_BACK';$receipt.next_step='RESTORE_PREVIOUS_OPS_SCRIPTS_SEE_REPORT_ROLLBACK';Save
    "RESULT=ROLLED_BACK receipt=$receiptPath error=$($receipt.error)"
    exit 2
  }catch{
    $receipt.result='ROLLBACK_FAILED';$receipt.rollback_error=$_.Exception.Message;$receipt.next_step='ESCALATE';Save
    "RESULT=ROLLBACK_FAILED receipt=$receiptPath error=$($receipt.error) rollback_error=$($receipt.rollback_error)"
    exit 3
  }
}finally{
  if($lock){$lock.Dispose()}
}
