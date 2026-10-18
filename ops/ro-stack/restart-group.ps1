# G8L-211 P3: restart map+char WITHOUT swapping any file (split from d1-group-deploy.ps1 Restart-Group).
#   Stop-Map (canonical task signal) -> Stop-Char (console signal) -> [hook while_stopped, e.g. I-46 rotation]
#   -> Start-Char (DETACHED, same command line / working directory / hidden console, writes state.json)
#   -> upstream gate (char ready + connected to login) -> Start-Map -> map ready.
# Start-Map (E9, I-41): this tool never triggers the canonical map task itself. The V3 launcher starts only against a launch ticket
#   signed by a live restart-map.ps1, so the map start is `restart-map.ps1 -Action start-map -GroupLockPid <this worker>` run as a
#   child: it does the item_db preflight, signs the ticket, triggers the task, judges the new map and reports back. preflight also
#   runs `restart-map.ps1 -Action preflight` first, so a map that restart-map would refuse is found before anything is stopped.
#   The launcher/task contract must be V3 (a V2 launcher is refused at preflight, nothing stopped).
# Never kills a game server. Login is never touched. Every process lookup is path-scoped.
# restart/resume relaunch themselves detached (CIM) unless -Foreground; progress and result: the receipt json.
# Hook (optional, -HookScript): powershell -File <hook> -Stage <stage> -RunId <id> -ReceiptPath <path> [-Result <r>],
#   stages before_stop | while_stopped | char_gate_failed | after_ready | finished; exit 0 = OK; output is dropped.
#   A hook that exceeds -HookTimeoutSeconds is NOT killed: status HOOK_TIMEOUT, left_running=true; while_stopped timeout keeps the stack stopped.
#   Exit 4 on while_stopped/char_gate_failed = hold (could not put the old values back): char is not started, map and
#   char stay stopped, next_step STOPPED_HOOK_HOLD_ESCALATE.
#   Contract, failure behaviour and the recovery table (receipt next_step): docs/g211/restart-group.md
#   before_stop/after_ready/finished are the reserved notification points (g211-restart-notice); this tool sends none.
[CmdletBinding()]
param(
  [Parameter(Mandatory=$true)][ValidateSet('preflight','restart','resume')][string]$Action,
  [string]$ProductionRoot='C:\Users\Administrator\ghost-island-production\ro-stack',
  [ValidatePattern('^[A-Za-z0-9][A-Za-z0-9_.-]*$')][string]$RunId=('RG-'+(Get-Date -Format 'yyyyMMdd-HHmmss')),
  [string]$RunRoot,
  [ValidatePattern('^[A-Za-z0-9][A-Za-z0-9_.-]*$')][string]$MapTaskName='GhostIslandRO-CanonicalMap',
  [string]$HookScript,
  [ValidateRange(1,3600)][int]$HookTimeoutSeconds=300,
  [ValidateRange(1,30)][int]$ReadyTimeoutSeconds=30,
  [ValidateRange(1,300)][int]$CharReadyTimeoutSeconds=60,
  [switch]$Foreground,
  [switch]$Worker
)
$ErrorActionPreference='Stop'
. (Join-Path $PSScriptRoot 'char-lifecycle.lib.ps1')
$ProductionRoot=[IO.Path]::GetFullPath($ProductionRoot)
$ops=Join-Path $ProductionRoot 'ops\ro-stack'
$runtime=Join-Path $ProductionRoot '.local\ro-stack'
$rathena=Join-Path $runtime 'rathena'
$logs=Join-Path $runtime 'logs'
$statePath=Join-Path $runtime 'state.json'
$exe=@{map=(Join-Path $rathena 'map-server.exe');char=(Join-Path $rathena 'char-server.exe')}
$helper=Join-Path $ops 'graceful-console-signal.ps1'
$launcher=Join-Path $ops 'map-launcher.ps1'
if(-not $RunRoot){$RunRoot=Join-Path $logs 'restart-group'}
[IO.Directory]::CreateDirectory($RunRoot)|Out-Null
$receiptPath=Join-Path $RunRoot ($RunId+'.json')
if($HookScript){$HookScript=[IO.Path]::GetFullPath($HookScript)}

if($Action -ne 'preflight' -and -not $Worker -and -not $Foreground){
  # Detached (CIM, outside the caller's job): terminating the caller cannot interrupt a half-done restart.
  if(Test-Path -LiteralPath $receiptPath){throw 'RUN_ID_ALREADY_USED'}
  $a=@('-NoProfile','-NonInteractive','-ExecutionPolicy','Bypass','-File',"`"$PSCommandPath`"",'-Action',$Action,'-ProductionRoot',"`"$ProductionRoot`"",
    '-RunId',$RunId,'-RunRoot',"`"$RunRoot`"",'-MapTaskName',$MapTaskName,'-HookTimeoutSeconds',$HookTimeoutSeconds,
    '-ReadyTimeoutSeconds',$ReadyTimeoutSeconds,'-CharReadyTimeoutSeconds',$CharReadyTimeoutSeconds,'-Worker')
  if($HookScript){$a+=@('-HookScript',"`"$HookScript`"")}
  $ps=Join-Path $env:SystemRoot 'System32\WindowsPowerShell\v1.0\powershell.exe'
  $si=New-CimInstance -ClassName Win32_ProcessStartup -ClientOnly -Property @{ShowWindow=[uint16]0}
  $r=Invoke-CimMethod -ClassName Win32_Process -MethodName Create -Arguments @{CommandLine=("`"$ps`" "+($a -join ' '));CurrentDirectory=$PSScriptRoot;ProcessStartupInformation=$si}
  if($r.ReturnValue -ne 0){throw ('DETACH_FAILED:'+$r.ReturnValue)}
  "DETACHED worker pid=$($r.ProcessId) receipt=$receiptPath"
  return
}

$config=Import-PowerShellDataFile -LiteralPath (Join-Path $ops 'stack.config.psd1')
$ports=@{login=[int]$config.LoginPort;char=[int]$config.CharacterPort;map=[int]$config.MapPort}
$budget=$ReadyTimeoutSeconds*1000
$charBudget=$CharReadyTimeoutSeconds*1000
$receipt=[ordered]@{run=$RunId;action=$Action;time_taiwan=[DateTimeOffset]::UtcNow.ToOffset([TimeSpan]::FromHours(8)).ToString('o');
  production_root=$ProductionRoot;map_task=$MapTaskName;worker_pid=$PID;detached=[bool]$Worker;forced_termination=$false;files_swapped=$false;
  hook_script=$null;hook_sha256=$null;steps=[ordered]@{};hooks=@();result='RUNNING'}
function Save{$receipt.updated_utc=[datetime]::UtcNow.ToString('o');[IO.File]::WriteAllText($receiptPath,($receipt|ConvertTo-Json -Depth 10),[Text.UTF8Encoding]::new($false))}
function Listening([int]$Port){@(Get-MapTcpConnection -State Listen -LocalPort $Port)}
function Get-One([string]$Name){
  $tracked=@((Get-Content -LiteralPath $statePath -Encoding UTF8 -Raw|ConvertFrom-Json).processes|Where-Object name -eq $Name)
  $live=@(Get-RuntimeProcess -ExePath $exe[$Name])
  return [pscustomobject]@{tracked=$tracked;live=$live}
}
function Assert-GroupSelfIdentity{
  # start-map (the child restart-map runs for the map start) accepts this worker as the lifecycle.lock holder only if our own command line runs
  # restart-group.ps1 of this root by absolute path. Interactive `& .\restart-group.ps1 -Foreground` or a relative -File would stop map and char
  # and then be refused at the start: check now, before anything stops.
  $me=Get-CimInstance Win32_Process -Filter "ProcessId=$PID"
  if(-not $me -or -not (Test-RestartGroupCommandLine -CommandLine $me.CommandLine -ProductionRoot $ProductionRoot)){throw 'GROUP_SELF_COMMAND_LINE_NOT_ABSOLUTE_FILE'}
}
function Assert-Preflight{
  $out=[ordered]@{}
  Assert-GroupSelfIdentity
  foreach($n in 'map','char'){
    $o=Get-One $n
    if($o.tracked.Count -ne 1 -or $o.live.Count -ne 1 -or $o.live[0].ProcessId -ne $o.tracked[0].id -or $o.tracked[0].path -ine $exe[$n]){throw "IDENTITY_MISMATCH_$n"}
    $out["${n}_pid"]=[int]$o.live[0].ProcessId;$out["${n}_session"]=[int]$o.live[0].SessionId;$out["${n}_stdout"]=$o.tracked[0].stdout
    $l=Listening $ports[$n]
    if(-not $l.Count -or @($l|Where-Object OwningProcess -ne $o.live[0].ProcessId).Count){throw "PORT_OWNER_MISMATCH_$($ports[$n])"}
  }
  if(-not (Listening $ports.login).Count){throw "PORT_CLOSED_$($ports.login)"}
  $char=(Get-One 'char').live[0]
  if(-not (Test-CharCommandLine -CommandLine $char.CommandLine -ExePath $exe.char)){throw 'CHAR_COMMAND_LINE_NOT_CANONICAL'}
  $out.char_command_line=[string]$char.CommandLine
  # The console signal only works from the char's own session (graceful-console-signal.ps1).
  if($char.SessionId -ne (Get-CimInstance Win32_Process -Filter "ProcessId=$PID").SessionId){throw 'CHAR_SESSION_MISMATCH'}
  if((Get-One 'map').live[0].SessionId -ne 0){throw 'MAP_SESSION_NOT_ZERO'}
  Assert-MapTask -Task (Get-ScheduledTask -TaskName $MapTaskName -ErrorAction Stop) -LauncherPath $launcher -ExpectedContract V3
  if(-not (Test-Path -LiteralPath $helper)){throw 'GRACEFUL_HELPER_MISSING'}
  if($HookScript -and -not (Test-Path -LiteralPath $HookScript -PathType Leaf)){throw 'HOOK_SCRIPT_MISSING'}
  # Everything restart-map would check before it stops a map (identity gate, registration, S1-S7 on the files now on disk, task settings):
  # a start-map that would be refused later is found now, while map and char are still up.
  $pre=Invoke-RestartMapChild -Action preflight -ProductionRoot $ProductionRoot -EvidenceName "group-$RunId-preflight" -ReadyTimeoutSeconds $ReadyTimeoutSeconds -RunRoot $RunRoot
  $out.map_start_preflight=[ordered]@{chain_sha256=[string]$pre.info.chain_sha256;itemdb_key=[string]$pre.info.itemdb_key;identity_mode=[string]$pre.info.identity_mode}
  $out.char_exe_sha256=(Get-FileHash -LiteralPath $exe.char -Algorithm SHA256).Hash
  $out.map_exe_sha256=(Get-FileHash -LiteralPath $exe.map -Algorithm SHA256).Hash
  return $out
}
function Stop-Map{
  $o=Get-One 'map';if($o.live.Count -ne 1){throw 'MAP_NOT_RUNNING'}
  $p=$o.live[0];$ticks=([datetime]$p.CreationDate).ToUniversalTime().Ticks
  $task=Get-ScheduledTask -TaskName $MapTaskName -ErrorAction Stop
  Assert-MapTask -Task $task -LauncherPath $launcher -ExpectedContract V3
  $sig=New-MapSignalTask -HelperPath $helper -TargetPid $p.ProcessId -ExpectedPath $exe.map -CreationTicks $ticks -LogsRoot $logs -Principal $task.Principal -DeadlineUtcTicks ([datetime]::UtcNow.AddMilliseconds($budget).Ticks)
  try{Start-ScheduledTask -TaskName $sig.name -ErrorAction Stop;Wait-MapSignalResult -SignalTask $sig -TargetPid $p.ProcessId -CreationTicks $ticks -Watch ([Diagnostics.Stopwatch]::StartNew()) -TimeoutMilliseconds $budget|Out-Null}
  finally{
    Wait-MapCondition -Watch ([Diagnostics.Stopwatch]::StartNew()) -TimeoutMilliseconds $budget -ErrorCode 'SIGNAL_TASK_BUSY' -Probe {(Get-ScheduledTask -TaskName $sig.name).State -eq 'Ready'}|Out-Null
    Unregister-ScheduledTask -TaskName $sig.name -Confirm:$false
    if(Test-Path -LiteralPath $sig.result){Remove-Item -LiteralPath $sig.result}
  }
  $w=[Diagnostics.Stopwatch]::StartNew()
  Wait-MapCondition -Watch $w -TimeoutMilliseconds $budget -ErrorCode 'MAP_DID_NOT_EXIT' -Probe {$q=Get-CimInstance Win32_Process -Filter "ProcessId=$($p.ProcessId)";(-not $q -or (Compare-MapProcessIdentity -Process $q -ExpectedPath $exe.map -ExpectedCreationTicks $ticks -Exiting) -eq 'Different')}|Out-Null
  $receipt.map_exit_utc=[datetime]::UtcNow.ToString('o')
  Wait-MapCondition -Watch $w -TimeoutMilliseconds $budget -ErrorCode 'MAP_PORT_NOT_RELEASED' -Probe {-not (Listening $ports.map).Count}|Out-Null
  Wait-MapCondition -Watch $w -TimeoutMilliseconds $budget -ErrorCode 'MAP_TASK_NOT_READY' -Probe {(Get-ScheduledTask -TaskName $MapTaskName).State -eq 'Ready'}|Out-Null
  "map pid $($p.ProcessId) exited"
}
function Stop-Char{
  $o=Get-One 'char';if($o.live.Count -ne 1){throw 'CHAR_NOT_RUNNING'}
  $r=Stop-CharGraceful -Process $o.live[0] -ExePath $exe.char -HelperPath $helper -ResultPath (Join-Path $RunRoot "$RunId-char-signal-$(Get-Date -f HHmmssfff).json") -CharPort $ports.char -TimeoutMilliseconds $charBudget
  $receipt.char_exit_utc=[datetime]::UtcNow.ToString('o')
  "char pid $($r.pid) exited in $($r.seconds)s"
}
function Start-Char{
  $l=Start-CharDetached -ExePath $exe.char -CommandLine $receipt.char_command_line -WorkingDirectory $rathena -LogsRoot $logs -StatePath $statePath
  $receipt.new_char_pid=[int]$l.pid;$receipt.char_launch=$l;Save
  $l
}
function Wait-CharReady($l){
  $g=Wait-CharGate -CharPid ([int]$l.pid) -CreationTicks ([long]$l.creation_ticks) -ExePath $exe.char -StdoutPath $l.stdout -StderrPath $l.stderr -CharPort $ports.char -LoginPort $ports.login -TimeoutMilliseconds $charBudget
  $receipt.char_ready_utc=$g.ready_utc
  "char pid $($g.pid) ready, login connected"
}
function Stop-NewChar($l){
  $p=Get-CimInstance Win32_Process -Filter "ProcessId=$([int]$l.pid)"
  if(-not $p -or (Compare-MapProcessIdentity -Process $p -ExpectedPath $exe.char -ExpectedCreationTicks ([long]$l.creation_ticks)) -eq 'Different'){return 'new char already exited'}
  Stop-CharGraceful -Process $p -ExePath $exe.char -HelperPath $helper -ResultPath (Join-Path $RunRoot "$RunId-newchar-signal-$(Get-Date -f HHmmssfff).json") -CharPort $ports.char -TimeoutMilliseconds $charBudget|Out-Null
  "new char pid $($l.pid) stopped"
}
function Start-Map{
  # E9: the start is restart-map.ps1 -Action start-map (it signs the launch ticket, triggers the canonical task, judges the new map's
  # item_db load and waits for ready + char link). This worker holds lifecycle.lock for the whole run and names itself as the holder.
  if((Get-One 'map').live.Count){throw 'MAP_ALREADY_RUNNING'}
  $r=Invoke-RestartMapChild -Action start-map -ProductionRoot $ProductionRoot -EvidenceName "group-$RunId-start" -ReadyTimeoutSeconds $ReadyTimeoutSeconds -GroupLockPid $PID -RunRoot $RunRoot
  $receipt.new_map_pid=[int]$r.info.new_map_pid;$receipt.map_ready_utc=[datetime]::UtcNow.ToString('o')
  $receipt.map_start_receipt=[string]$r.info.receipt_path;$receipt.map_start_ticket_id=[string]$r.info.ticket_id
  "map pid $($r.info.new_map_pid) ready, char connected (restart-map ticket $($r.info.ticket_id))"
}
$flowOps=@{
  StopMap={Stop-Map};StopChar={Stop-Char};StartChar={Start-Char};CharGate={param($l)Wait-CharReady $l};StopNewChar={param($l)Stop-NewChar $l}
  StartMap={Start-Map};CharAlive={[bool](Get-One 'char').live.Count};MapAlive={[bool](Get-One 'map').live.Count}
  Hook={param($s)$res=if($s -eq 'finished'){$receipt.result}else{$null};Invoke-RestartHook -HookScript $HookScript -Stage $s -RunId $RunId -ReceiptPath $receiptPath -Result $res -TimeoutMilliseconds ($HookTimeoutSeconds*1000)}
}

$lock=$null
try{
  if($HookScript){$receipt.hook_script=$HookScript;if(Test-Path -LiteralPath $HookScript){$receipt.hook_sha256=(Get-FileHash -LiteralPath $HookScript -Algorithm SHA256).Hash}}
  if($Action -ne 'preflight'){
    if(Test-Path -LiteralPath $receiptPath){throw 'RUN_ID_ALREADY_USED'}
    # Same lock restart-map.ps1 holds: a map restart and a group restart never overlap.
    $lock=[IO.File]::Open((Join-Path $runtime 'lifecycle.lock'),'OpenOrCreate','ReadWrite','None')
  }
  Save
  switch($Action){
    'preflight'{$receipt.preflight=Assert-Preflight;$receipt.char_command_line=$receipt.preflight.char_command_line;$receipt.result='PASS'}
    'restart'{
      $receipt.preflight=Assert-Preflight;$receipt.char_command_line=$receipt.preflight.char_command_line;$receipt.old_map_pid=$receipt.preflight.map_pid;$receipt.old_char_pid=$receipt.preflight.char_pid;Save
      # Real AttachConsole probes before anything stops (restart-map.ps1 console_probe).
      $char=(Get-One 'char').live[0]
      $probe=Join-Path $RunRoot "$RunId-char-probe.json"
      & (Join-Path $env:SystemRoot 'System32\WindowsPowerShell\v1.0\powershell.exe') -NoProfile -NonInteractive -ExecutionPolicy Bypass -File $helper -TargetPid $char.ProcessId -ExpectedPath $exe.char -ExpectedCreationTicks (([datetime]$char.CreationDate).ToUniversalTime().Ticks) -ResultPath $probe -ProbeOnly 2>&1|Out-Null
      try{if(-not (Test-Path -LiteralPath $probe) -or ([IO.File]::ReadAllText($probe)|ConvertFrom-Json).status -ne 'GRACEFUL_SIGNAL_PROBE_OK'){throw 'CHAR_CONSOLE_PROBE_FAILED'}}finally{if(Test-Path -LiteralPath $probe){Remove-Item -LiteralPath $probe}}
      $map=(Get-One 'map').live[0];$task=Get-ScheduledTask -TaskName $MapTaskName -ErrorAction Stop
      $mticks=([datetime]$map.CreationDate).ToUniversalTime().Ticks
      $sig=New-MapSignalTask -HelperPath $helper -TargetPid $map.ProcessId -ExpectedPath $exe.map -CreationTicks $mticks -LogsRoot $logs -Principal $task.Principal -ProbeOnly
      try{Start-ScheduledTask -TaskName $sig.name -ErrorAction Stop;Wait-MapSignalResult -SignalTask $sig -TargetPid $map.ProcessId -CreationTicks $mticks -ProbeOnly -Watch ([Diagnostics.Stopwatch]::StartNew()) -TimeoutMilliseconds $budget|Out-Null}
      finally{Wait-MapCondition -Watch ([Diagnostics.Stopwatch]::StartNew()) -TimeoutMilliseconds $budget -ErrorCode 'SIGNAL_TASK_BUSY' -Probe {(Get-ScheduledTask -TaskName $sig.name).State -eq 'Ready'}|Out-Null;Unregister-ScheduledTask -TaskName $sig.name -Confirm:$false;if(Test-Path -LiteralPath $sig.result){Remove-Item -LiteralPath $sig.result}}
      $receipt.probes='CHAR_AND_MAP_CONSOLE_PROBE_OK';Save
      $t=[Diagnostics.Stopwatch]::StartNew()
      Invoke-RestartGroupFlow -Ops $flowOps -Receipt $receipt -HasHook:([bool]$HookScript) -Save {Save}
      $receipt.total_seconds=[math]::Round($t.Elapsed.TotalSeconds,2)
    }
    'resume'{
      # After an interrupted run: start only what is missing, char first (with gate), then map. Never stops anything.
      Assert-GroupSelfIdentity
      $c=Get-One 'char';$m=Get-One 'map'
      if($c.live.Count -gt 1 -or $m.live.Count -gt 1){throw 'DUPLICATE_PROCESS'}
      $receipt.char_command_line='"'+$exe.char+'"'
      if(-not $c.live.Count){
        $l=Start-Char;$receipt.steps.resume_start_char='PASS'
        Wait-CharReady $l|Out-Null;$receipt.steps.resume_char_gate='PASS'
      }else{
        $t=$c.tracked|Where-Object id -eq $c.live[0].ProcessId
        if(-not $t){throw 'IDENTITY_MISMATCH_char'}
        Wait-CharReady ([pscustomobject]@{pid=$c.live[0].ProcessId;creation_ticks=([datetime]$c.live[0].CreationDate).ToUniversalTime().Ticks;stdout=$t.stdout;stderr=$t.stderr})|Out-Null
        $receipt.steps.resume_char_gate='PASS_EXISTING'
      }
      if(-not $m.live.Count){Start-Map|Out-Null;$receipt.steps.resume_start_map='PASS'}else{
        # A map launched by an interrupted Start-Map must still prove it is connected to the current char.
        $t=$m.tracked|Where-Object id -eq $m.live[0].ProcessId
        if(-not $t){throw 'IDENTITY_MISMATCH_map'}
        Wait-MapReady -NewMapId $m.live[0].ProcessId -OldMapId 0 -ExpectedPath $exe.map -LogPath $t.stdout -MapPort $ports.map -CharPort $ports.char -TimeoutMilliseconds $budget|Out-Null
        $receipt.steps.resume_start_map='PASS_EXISTING'
      }
      $receipt.result='PASS'
    }
  }
}catch{
  if($receipt.result -eq 'RUNNING'){$receipt.result='FAIL'}
  if(-not $receipt.error){$receipt.error=$_.Exception.Message}
  if(-not $receipt.next_step){
    # Failed before the flow started (preflight/lock/resume): resume may have stopped nothing, but verify anyway.
    $receipt.recheck_required=$true
    $receipt.next_step=if($Action -eq 'resume'){'RECHECK_PROCESSES_AND_PORTS_THEN_RESUME_AGAIN'}else{'NOTHING_STOPPED_FIX_ERROR_AND_RERUN_PREFLIGHT'}
  }
  Save
  if($lock){$lock.Dispose();$lock=$null}
  "RESULT=$($receipt.result) receipt=$receiptPath error=$($receipt.error)"
  exit 1
}finally{
  $receipt.finished_utc=[datetime]::UtcNow.ToString('o')
  if($receipt.map_exit_utc -and $receipt.map_ready_utc){$receipt.map_offline_seconds=[math]::Round((([datetime]$receipt.map_ready_utc)-([datetime]$receipt.map_exit_utc)).TotalSeconds,2)}
  if($receipt.char_exit_utc -and $receipt.char_ready_utc){$receipt.char_offline_seconds=[math]::Round((([datetime]$receipt.char_ready_utc)-([datetime]$receipt.char_exit_utc)).TotalSeconds,2)}
  Save
  if($lock){$lock.Dispose()}
}
"RESULT=$($receipt.result) receipt=$receiptPath"
if($receipt.result -notin @('PASS')){exit 1}
