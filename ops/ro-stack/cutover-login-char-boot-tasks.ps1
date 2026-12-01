# G8L-211 deployment switch: login/char from the logon session to the session-0 boot tasks. A one-time job with deployers present.
#   (default)  DRY-RUN: reads only, reports the servers and the plan.
#   -Execute   lock -> ProbeOnly every console -> stop map, char, login -> register tasks, gate map action -> start through the
#              tasks -> Assert-Verified. The first failure stops right there: receipt and console name the step, the three servers
#              and the next command. No automatic rollback. Rerun continues from whatever is up, and an already-switched
#              stack gets the whole Assert-Verified.
#   -Rollback  The deployer's call: stop launchers without a child, stop the servers, remove the tasks and the map gate, start through
#              ro-stack.ps1 -LegacyCallerSession, put map back on its task, verify. Every segment runs and every error is kept.
# Start it through CIM from the logon session the servers are in (REPORT ROLLBACK): a child inherits a shell's "ignore CTRL_C" flag,
# and -ProbeOnly cannot see that flag, so a server started under such a shell would only show up as *_DID_NOT_EXIT at its next stop.
# Result: <RunRoot>\<RunId>.json. Exit 0 PASS / DRY_RUN_PASS / ALREADY_CUTOVER / ROLLED_BACK / ALREADY_ROLLED_BACK, 1 this run changed
# nothing, 2 STOPPED or VERIFY_FAILED (not switched, see next_step), 3 ROLLBACK_FAILED (rollback not verified).
[CmdletBinding()]
param(
  [string]$ProductionRoot='C:\Users\Administrator\ghost-island-production\ro-stack',
  [ValidatePattern('^[A-Za-z0-9][A-Za-z0-9_.-]*$')][string]$RunId=('CUTOVER-'+(Get-Date -Format 'yyyyMMdd-HHmmss')),
  [string]$RunRoot,
  [switch]$Execute,
  [switch]$Rollback,
  [ValidatePattern('^[A-Za-z0-9][A-Za-z0-9_.-]*$')][string]$MapTaskName='GhostIslandRO-CanonicalMap',
  [ValidatePattern('^[A-Za-z0-9][A-Za-z0-9_.-]*$')][string]$LoginTaskName='GhostIslandRO-CanonicalLogin',
  [ValidatePattern('^[A-Za-z0-9][A-Za-z0-9_.-]*$')][string]$CharTaskName='GhostIslandRO-CanonicalChar',
  [ValidateRange(1,3600)][int]$UpstreamWaitSeconds=300,
  [ValidateRange(1,600)][int]$StopTimeoutSeconds=60,
  [ValidateRange(1,600)][int]$StartTimeoutSeconds=120
)
$ErrorActionPreference='Stop'
if($Execute -and $Rollback){throw 'CUTOVER_MODE_CONFLICT'}
. (Join-Path $PSScriptRoot 'boot-tasks.lib.ps1')
$ProductionRoot=[IO.Path]::GetFullPath($ProductionRoot)
$ops=Join-Path $ProductionRoot 'ops\ro-stack'
$runtime=Join-Path $ProductionRoot '.local\ro-stack'
$rathena=Join-Path $runtime 'rathena'
$logs=Join-Path $runtime 'logs'
$statePath=Join-Path $runtime 'state.json'
$helper=Join-Path $ops 'graceful-console-signal.ps1'
$mapLauncher=Join-Path $ops 'map-launcher.ps1'
$servers=@('map','char','login')
$exe=@{login=(Join-Path $rathena 'login-server.exe');char=(Join-Path $rathena 'char-server.exe');map=(Join-Path $rathena 'map-server.exe')}
$taskOf=@{login=$LoginTaskName;char=$CharTaskName;map=$MapTaskName}
if(-not $RunRoot){$RunRoot=Join-Path $logs 'cutover'}
[IO.Directory]::CreateDirectory($RunRoot)|Out-Null
$receiptPath=Join-Path $RunRoot ($RunId+'.json')
if(Test-Path -LiteralPath $receiptPath){throw 'RUN_ID_ALREADY_USED'}
$config=Import-PowerShellDataFile -LiteralPath (Join-Path $ops 'stack.config.psd1')
$ports=@{login=[int]$config.LoginPort;char=[int]$config.CharacterPort;map=[int]$config.MapPort}
$stopBudget=$StopTimeoutSeconds*1000
$startBudget=$StartTimeoutSeconds*1000
$self='powershell -NoProfile -ExecutionPolicy Bypass -File "{0}"' -f $PSCommandPath
$receipt=[ordered]@{run=$RunId;mode=$(if($Execute){'EXECUTE'}elseif($Rollback){'ROLLBACK'}else{'DRY_RUN'});production_root=$ProductionRoot;result='RUNNING';steps=[ordered]@{}}
function Save{$receipt.updated_utc=[datetime]::UtcNow.ToString('o');[IO.File]::WriteAllText($receiptPath,($receipt|ConvertTo-Json -Depth 8),[Text.UTF8Encoding]::new($false))}
function Step([string]$Name,[scriptblock]$Body){
  $receipt.steps[$Name]='RUNNING';Save
  try{$v=& $Body;$receipt.steps[$Name]='PASS';Save;return $v}catch{$receipt.steps[$Name]='FAIL:'+$_.Exception.Message;$receipt.stopped_at=$Name;Save;throw}
}
function Get-Servers{
  $out=[ordered]@{}
  foreach($n in @('login','char','map')){
    try{
      $live=@(Get-RuntimeProcess -ExePath $exe[$n])
      $out[$n]=if($live.Count){@($live|ForEach-Object {"UP pid=$($_.ProcessId) session=$($_.SessionId)"}) -join ' + '}else{'DOWN'}
    }catch{$out[$n]='UNKNOWN:'+$_.Exception.Message}
  }
  return $out
}
function Finish([string]$Result,[int]$Code,[string]$Next){
  $receipt.result=$Result;$receipt.servers=Get-Servers
  if($Next){$receipt.next_step=$Next}
  Save
  if($lock){$lock.Dispose()}
  "RESULT=$Result receipt=$receiptPath"
  if($receipt.Contains('stopped_at')){"STOPPED_AT=$($receipt.stopped_at)"}
  if($receipt.Contains('error')){"ERROR=$($receipt.error)"}
  "SERVERS=$((@($receipt.servers.Keys|ForEach-Object {"$_=$($receipt.servers[$_])"})) -join '; ')"
  if($Next){"NEXT=$Next"}
  exit $Code
}
function Get-Tracked([string]$Name){
  if(-not (Test-Path -LiteralPath $statePath)){return @()}
  @((Invoke-MapIoRetry -Body {Get-Content -LiteralPath $statePath -Encoding UTF8 -Raw|ConvertFrom-Json}).processes|Where-Object name -eq $Name)
}
function Stop-One([string]$Name,$Principal){
  # Session 0 goes through a signal task; a logon-session server is signalled directly (helper enforces same session).
  foreach($p in @(Get-RuntimeProcess -ExePath $exe[$Name])){
    $by=if($p.SessionId -eq 0){$Principal}else{$null}
    Stop-CharGraceful -Process $p -ExePath $exe[$Name] -HelperPath $helper -ResultPath (Join-Path $RunRoot "$RunId-$Name-signal-$(Get-Date -f HHmmssfff).json") -CharPort $ports[$Name] -TimeoutMilliseconds $stopBudget -Principal $by -LogsRoot $logs|Out-Null
  }
}
function Assert-Probe([string]$Name,$Principal){
  # Real AttachConsole before anything stops. It proves the console is reachable, not that the server reacts to CTRL_C (header).
  foreach($p in @(Get-RuntimeProcess -ExePath $exe[$Name])){
    $ticks=([datetime]$p.CreationDate).ToUniversalTime().Ticks
    try{
      if($p.SessionId -eq 0){
        Invoke-MapSignalTask -HelperPath $helper -TargetPid $p.ProcessId -ExpectedPath $exe[$Name] -CreationTicks $ticks -LogsRoot $logs -Principal $Principal -ProbeOnly -TimeoutMilliseconds $stopBudget|Out-Null
      }else{
        $result=Join-Path $RunRoot "$RunId-$Name-probe-$(Get-Date -f HHmmssfff).json"
        & (Join-Path $env:SystemRoot 'System32\WindowsPowerShell\v1.0\powershell.exe') -NoProfile -NonInteractive -ExecutionPolicy Bypass -File $helper -TargetPid $p.ProcessId -ExpectedPath $exe[$Name] -ExpectedCreationTicks $ticks -ResultPath $result -ProbeOnly 2>&1|Out-Null
        try{
          $status=if(Test-Path -LiteralPath $result){([IO.File]::ReadAllText($result)|ConvertFrom-Json).status}else{'NO_RESULT'}
          if($status -ne 'GRACEFUL_SIGNAL_PROBE_OK'){throw $status}
        }finally{if(Test-Path -LiteralPath $result){Remove-Item -LiteralPath $result}}
      }
    }catch{throw "CUTOVER_PROBE_FAILED_${Name}:$($_.Exception.Message)"}
  }
}
function Stop-WaitingLaunchers{
  # A launcher still waiting for its upstream has no child yet. Unregistering would leave it running, and it would start its server the
  # moment the gate opens, so it is stopped first. A launcher that owns a live server is left alone: it ends when the server does.
  foreach($n in $servers){
    $t=Get-ScheduledTask -TaskName $taskOf[$n] -ErrorAction SilentlyContinue
    if($t.State -eq 'Running' -and -not @(Get-RuntimeProcess -ExePath $exe[$n]).Count){
      Stop-ScheduledTask -TaskName $taskOf[$n] -ErrorAction Stop
      Wait-MapCondition -Watch ([Diagnostics.Stopwatch]::StartNew()) -TimeoutMilliseconds $stopBudget -ErrorCode "CUTOVER_LAUNCHER_STILL_RUNNING_$n" -Probe {(Get-ScheduledTask -TaskName $taskOf[$n] -ErrorAction Stop).State -ne 'Running'}|Out-Null
    }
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
    # A stopped server is what a rerun finds after a run that stopped half way; -Execute just starts it.
    $live=@(Get-RuntimeProcess -ExePath $exe[$n]);$tracked=@(Get-Tracked $n)
    $facts["${n}_session"]=-1
    if(-not $live.Count){continue}
    if($live.Count -ne 1 -or $tracked.Count -ne 1 -or $tracked[0].id -ne $live[0].ProcessId){throw "CUTOVER_IDENTITY_MISMATCH_$n"}
    $listen=@(Get-MapTcpConnection -State Listen -LocalPort $ports[$n])
    if(-not $listen.Count -or @($listen|Where-Object OwningProcess -ne $live[0].ProcessId).Count){throw "CUTOVER_PORT_OWNER_MISMATCH_$n"}
    $facts["${n}_pid"]=[int]$live[0].ProcessId;$facts["${n}_session"]=[int]$live[0].SessionId
    # Direct signal only works from the server's own session: refuse before anything stops, not halfway through.
    if($live[0].SessionId -ne 0 -and $live[0].SessionId -ne $caller){throw "CUTOVER_RUN_FROM_SESSION_$($live[0].SessionId)"}
  }
  if($facts.map_session -gt 0){throw 'MAP_SESSION_NOT_ZERO'}
  return $facts
}
function Assert-Identity([string]$Name,[string]$Code){
  $live=@(Get-RuntimeProcess -ExePath $exe[$Name]);$tracked=@(Get-Tracked $Name)
  if($live.Count -ne 1 -or $tracked.Count -ne 1 -or $tracked[0].id -ne $live[0].ProcessId){throw "${Code}_IDENTITY_$Name"}
  return $live[0]
}
function Assert-Gates{
  $l=@(Get-Tracked 'login')[0]
  Wait-LoginGate -LoginPid ([int]$l.id) -ExePath $exe.login -StdoutPath $l.stdout -LoginPort $ports.login -TimeoutMilliseconds $startBudget|Out-Null
  $c=@(Get-Tracked 'char')[0]
  Wait-CharGate -CharPid ([int]$c.id) -ExePath $exe.char -StdoutPath $c.stdout -StderrPath $c.stderr -CharPort $ports.char -LoginPort $ports.login -TimeoutMilliseconds $startBudget|Out-Null
  $m=@(Get-Tracked 'map')[0]
  Wait-MapReady -NewMapId ([int]$m.id) -OldMapId 0 -ExpectedPath $exe.map -LogPath $m.stdout -MapPort $ports.map -CharPort $ports.char -TimeoutMilliseconds $startBudget|Out-Null
}
function Assert-Verified([switch]$NoProbe){
  $out=[ordered]@{}
  foreach($n in @('login','char','map')){
    $live=Assert-Identity $n 'CUTOVER_VERIFY'
    if($live.SessionId -ne 0){throw "CUTOVER_VERIFY_SESSION_$n"}
    $task=Get-ScheduledTask -TaskName $taskOf[$n] -ErrorAction Stop
    if($task.State -ne 'Running'){throw "CUTOVER_VERIFY_TASK_NOT_RUNNING_$n"}
    if(-not @($task.Triggers|Where-Object {$_.CimClass.CimClassName -eq 'MSFT_TaskBootTrigger'}).Count){throw "CUTOVER_VERIFY_TRIGGER_$n"}
    Assert-BootPrincipal -Task $task
    # The task must run its own launcher (Assert-MapTask: one powershell action with -File <launcher>, contract line present).
    try{Assert-MapTask -Task $task -LauncherPath (Join-Path $ops "$n-launcher.ps1")}catch{throw "CUTOVER_VERIFY_ACTION_$n"}
    # map-server exits when it cannot reach its DB/char upstream (rAthena map.cpp:4428), so a boot without the upstream wait can lose the race.
    if($n -eq 'map' -and [string]@($task.Actions)[0].Arguments -notmatch '-UpstreamWaitSeconds'){throw 'CUTOVER_VERIFY_MAP_NOT_GATED'}
    $out[$n]=[ordered]@{pid=[int]$live.ProcessId;session=[int]$live.SessionId;task_state=[string]$task.State;trigger='MSFT_TaskBootTrigger';logon_type=[string]$task.Principal.LogonType;run_level=[string]$task.Principal.RunLevel}
  }
  Assert-Gates
  # Without this the switch could pass and the first restart-group afterwards find the servers cannot be stopped.
  if(-not $NoProbe){foreach($n in $servers){Assert-Probe $n (Get-ScheduledTask -TaskName $taskOf[$n] -ErrorAction Stop).Principal}}
  return $out
}
function Assert-RolledBack{
  foreach($n in @('login','char')){if(Get-ScheduledTask -TaskName $taskOf[$n] -ErrorAction SilentlyContinue){throw "ROLLBACK_VERIFY_TASK_LEFT_$n"}}
  if([string]@((Get-ScheduledTask -TaskName $MapTaskName -ErrorAction Stop).Actions)[0].Arguments -match '-UpstreamWaitSeconds'){throw 'ROLLBACK_VERIFY_MAP_STILL_GATED'}
  $caller=(Get-CimInstance Win32_Process -Filter "ProcessId=$PID").SessionId
  foreach($n in $servers){
    $live=Assert-Identity $n 'ROLLBACK_VERIFY'
    $want=if($n -eq 'map'){0}else{$caller}
    if($live.SessionId -ne $want){throw "ROLLBACK_VERIFY_SESSION_$n"}
  }
  Assert-Gates
}
function Segment([string]$Name,[scriptblock]$Body){
  $receipt.steps[$Name]='RUNNING';Save
  try{& $Body|Out-Null;$receipt.steps[$Name]='PASS'}catch{$receipt.steps[$Name]='FAIL:'+$_.Exception.Message;$errors.Add("${Name}:$($_.Exception.Message)")}
  Save
}
function Invoke-Rollback{
  Segment 'read_map_task' {$script:mapTask=Get-ScheduledTask -TaskName $MapTaskName -ErrorAction Stop}
  Segment 'stop_waiting_launchers' {Stop-WaitingLaunchers}
  foreach($n in $servers){Segment "stop_$n" {Stop-One $n $script:mapTask.Principal}}
  foreach($n in @('login','char')){
    Segment "remove_task_$n" {if(Get-ScheduledTask -TaskName $taskOf[$n] -ErrorAction SilentlyContinue){Unregister-ScheduledTask -TaskName $taskOf[$n] -Confirm:$false}}
  }
  Segment 'remove_map_gate' {
    $a=@((Get-ScheduledTask -TaskName $MapTaskName -ErrorAction Stop).Actions)[0]
    if([string]$a.Arguments -match '-UpstreamWaitSeconds'){
      Set-ScheduledTask -TaskName $MapTaskName -Action (New-ScheduledTaskAction -Execute $a.Execute -Argument ([string]$a.Arguments -replace '\s*-UpstreamWaitSeconds\s+\d+','') -WorkingDirectory $a.WorkingDirectory) -ErrorAction Stop|Out-Null
    }
  }
  # ro-stack.ps1 keeps its own lock in this same file, so ours has to be closed first.
  if($lock){$lock.Dispose()}
  Segment 'legacy_start' {
    foreach($n in $servers){if(@(Get-RuntimeProcess -ExePath $exe[$n]).Count){throw "ROLLBACK_STILL_RUNNING_$n"}}
    # Start-Stack refuses an existing state file; every server it names is down by now.
    if(Test-Path -LiteralPath $statePath){Remove-Item -LiteralPath $statePath}
    $global:LASTEXITCODE=0
    & (Join-Path $ops 'ro-stack.ps1') start -LegacyCallerSession *>&1|Out-Null
    if($LASTEXITCODE){throw "ROLLBACK_RO_STACK_START_RC_$LASTEXITCODE"}
  }
  # -LegacyCallerSession starts all three in this session; map belongs on its own task as before the switch.
  Segment 'map_back_on_task' {
    foreach($p in @(Get-RuntimeProcess -ExePath $exe.map)){if($p.SessionId -ne 0){Stop-One 'map' $script:mapTask.Principal}}
    if(-not @(Get-RuntimeProcess -ExePath $exe.map).Count){Start-ServerTask -Name 'map' -TaskName $MapTaskName -ExePath $exe.map -StatePath $statePath -LogsRoot $logs -TimeoutMilliseconds $startBudget}
  }
  Segment 'verify' {Assert-RolledBack}
}

Save
if($Execute -or $Rollback){
  # Same lock restart-group.ps1 and restart-map.ps1 hold: someone else is working on these processes, so nothing here may touch them.
  try{$lock=[IO.File]::Open((Join-Path $runtime 'lifecycle.lock'),'OpenOrCreate','ReadWrite','None')}
  catch{$receipt.error='CUTOVER_LOCK_BUSY';Finish 'FAIL' 1 'THIS_RUN_CHANGED_NOTHING: wait for the lifecycle job holding lifecycle.lock, then rerun'}
}
if($Rollback){
  $alreadyError=$null
  try{Assert-RolledBack}catch{$alreadyError=$_.Exception.Message}
  if(-not $alreadyError){Finish 'ALREADY_ROLLED_BACK' 0 'RESTORE_PREVIOUS_OPS_SCRIPTS_SEE_REPORT_ROLLBACK'}
  $receipt.was_not_rolled_back_because=$alreadyError
  $errors=[Collections.Generic.List[string]]::new()
  Invoke-Rollback
  if($errors.Count){
    $receipt.errors=@($errors);$receipt.error=$errors[0]
    Finish 'ROLLBACK_FAILED' 3 "ROLLBACK_NOT_VERIFIED: fix what errors[] names, then rerun: $self -Rollback"
  }
  Finish 'ROLLED_BACK' 0 'RESTORE_PREVIOUS_OPS_SCRIPTS_SEE_REPORT_ROLLBACK'
}
$rerun="fix the error, then rerun: $self -Execute (or undo: $self -Rollback)"
try{
  $receipt.preflight=Assert-Preflight
}catch{
  $receipt.error=$_.Exception.Message
  Finish 'FAIL' 1 "THIS_RUN_CHANGED_NOTHING: $rerun"
}
if($receipt.preflight.login_session -eq 0 -and $receipt.preflight.char_session -eq 0 -and $receipt.preflight.map_session -eq 0){
  # Sessions alone say nothing about the tasks: only the whole verification makes this a finished switch.
  try{$receipt.verified=Assert-Verified -NoProbe:(-not $Execute)}
  catch{
    $receipt.error=$_.Exception.Message
    Finish 'VERIFY_FAILED' 2 "NOT_SWITCHED: powershell -NoProfile -ExecutionPolicy Bypass -File `"$(Join-Path $ops 'ro-stack.ps1')`" stop, then rerun: $self -Execute (or undo: $self -Rollback)"
  }
  Finish 'ALREADY_CUTOVER' 0 'VERIFY_ON_DEMAND_AND_REBOOT_PER_REPORT'
}
if(-not $Execute){
  $receipt.plan=@('backup map task and state.json','ProbeOnly every running console (cannot see an inherited CTRL_C-ignore flag)','stop launchers without a child','stop map, char, login gracefully',"register $LoginTaskName and $CharTaskName (boot, S4U, map principal and settings)","map action -UpstreamWaitSeconds $UpstreamWaitSeconds",'start login, char, map through the tasks','verify session 0, trigger, principal, gates, ProbeOnly')
  Finish 'DRY_RUN_PASS' 0 "$self -Execute"
}
$changed=$false
try{
  $mapTask=Get-ScheduledTask -TaskName $MapTaskName -ErrorAction Stop
  Step 'backup' {
    [IO.File]::WriteAllText((Join-Path $RunRoot "$RunId-map-task.xml"),(Export-ScheduledTask -TaskName $MapTaskName),[Text.UTF8Encoding]::new($false))
    if(Test-Path -LiteralPath $statePath){Copy-Item -LiteralPath $statePath -Destination (Join-Path $RunRoot "$RunId-state.json")}
  }
  Step 'probe' {foreach($n in $servers){Assert-Probe $n $mapTask.Principal}}
  $changed=$true
  Step 'stop_waiting_launchers' {Stop-WaitingLaunchers}
  foreach($n in $servers){Step "stop_$n" {Stop-One $n $mapTask.Principal}}
  Step 'register_tasks' {Register-ServerBootTasks -OpsRoot $ops -MapTask $mapTask -LoginTaskName $LoginTaskName -CharTaskName $CharTaskName}
  Step 'gate_map_action' {Set-ScheduledTask -TaskName $MapTaskName -Action (Get-MapTaskUpstreamAction -MapTask $mapTask -MapLauncherPath $mapLauncher -Seconds $UpstreamWaitSeconds) -ErrorAction Stop|Out-Null}
  $receipt.started=Step 'start_tasks' {Start-CanonicalServerTasks -OpsRoot $ops -Config $config -LoginTaskName $LoginTaskName -CharTaskName $CharTaskName -MapTaskName $MapTaskName -TimeoutMilliseconds $startBudget}
  $receipt.verified=Step 'verify' {Assert-Verified}
}catch{
  $receipt.error=$_.Exception.Message
  if(-not $changed){Finish 'FAIL' 1 "THIS_RUN_CHANGED_NOTHING: $rerun"}
  Finish 'STOPPED' 2 $rerun
}
Finish 'PASS' 0 'VERIFY_ON_DEMAND_AND_REBOOT_PER_REPORT'
