[CmdletBinding()]
param([string]$EvidencePath,[string]$SourceDir,[string]$Only)
# G8L-211 boot tasks. The real entries (restart-group.ps1 -Action, ro-stack.ps1, cutover, register, launchers) run from a
# GUID temp fixture against mocked Windows boundaries: scheduler, CIM, TCP table, service, processes. No task, game
# process or port is created. The only real child is a fixture PowerShell helper for the direct-signal path.
$ErrorActionPreference='Stop'
if(-not $SourceDir){$SourceDir=Split-Path -Parent $PSScriptRoot}
. (Join-Path $PSScriptRoot 'test-boot-tasks.harness.ps1')

try{
  # ---- restart-group preflight: the session invariant
  Assert-Case 'preflight-char-session0-caller-session1-passes' {
    Reset-World
    $x=Invoke-Group 'preflight'
    Require ($x.rc -eq 0 -and $x.r.result -eq 'PASS') ("RESULT $($x.r.result) $($x.r.error)")
    Require ($x.r.preflight.char_session -eq 0 -and $x.r.preflight.map_session -eq 0) 'SESSIONS_NOT_RECORDED'
    Require ($x.r.preflight.char_pid -eq $mock.char.ProcessId -and $x.r.preflight.map_pid -eq $mock.map.ProcessId) 'PIDS_NOT_RECORDED'
    Require ($x.r.preflight.char_command_line -eq ('"'+$fx_exe.char+'"')) 'COMMAND_LINE_NOT_RECORDED'
    Require ($x.r.preflight.char_exe_sha256 -and $x.r.preflight.map_exe_sha256) 'SHA_NOT_RECORDED'
  }
  Assert-Case 'preflight-char-session0-caller-session0-passes' {
    Reset-World;$mock.callerSession=0
    $x=Invoke-Group 'preflight'
    Require ($x.r.result -eq 'PASS') $x.r.error
  }
  Assert-Case 'preflight-char-in-session1-fails-even-from-session1' {Reset-World -CharSession 1;Expect-Preflight 'CHAR_SESSION_NOT_ZERO'}
  Assert-Case 'preflight-char-in-session1-fails-from-session0' {Reset-World -CharSession 1;$mock.callerSession=0;Expect-Preflight 'CHAR_SESSION_NOT_ZERO'}
  Assert-Case 'preflight-map-not-session0' {Reset-World -MapSession 1;Expect-Preflight 'MAP_SESSION_NOT_ZERO'}
  $identity=@(
    @{c='live-missing-map';e='IDENTITY_MISMATCH_map';a={Set-Down 'map'}},
    @{c='live-missing-char';e='IDENTITY_MISMATCH_char';a={Set-Down 'char'}},
    @{c='live-duplicate-char';e='IDENTITY_MISMATCH_char';a={Add-Proc 'char' 0|Out-Null}},
    @{c='tracked-missing-map';e='IDENTITY_MISMATCH_map';a={Remove-StateEntry 'map'}},
    @{c='tracked-pid-differs-char';e='IDENTITY_MISMATCH_char';a={Set-StateEntry 'char' @{id=1234}}},
    @{c='tracked-path-differs-char';e='IDENTITY_MISMATCH_char';a={Set-StateEntry 'char' @{path='C:\x\char-server.exe'}}},
    @{c='map-port-closed';e="PORT_OWNER_MISMATCH_$($fx_portOf.map)";a={$mock.nolisten_map=$true}},
    @{c='char-port-other-owner';e="PORT_OWNER_MISMATCH_$($fx_portOf.char)";a={$mock.wrongowner_char=$true}},
    @{c='login-port-closed';e="PORT_CLOSED_$($fx_portOf.login)";a={$mock.nolisten_login=$true}},
    @{c='char-command-line';e='CHAR_COMMAND_LINE_NOT_CANONICAL';a={$mock.char.CommandLine='"'+$fx_exe.char+'" --x'}},
    @{c='map-task-missing';e="TASK_NOT_FOUND:$($fx_taskOf.map)";a={[void]$mock.tasks.Remove($fx_taskOf.map)}},
    @{c='map-task-policy';e='MAP_TASK_REQUIRES_IGNORE_NEW';a={$mock.policy_map='Parallel'}},
    @{c='char-task-missing';e="TASK_NOT_FOUND:$($fx_taskOf.char)";a={[void]$mock.tasks.Remove($fx_taskOf.char)}},
    @{c='char-task-policy';e='CHAR_TASK_REQUIRES_IGNORE_NEW';a={$mock.policy_char='Parallel'}},
    @{c='char-task-disabled';e='CHAR_TASK_NOT_AVAILABLE';a={$mock.taskstate_char='Disabled'}},
    @{c='char-task-interactive';e='CHAR_TASK_REQUIRES_NONINTERACTIVE_NO_PASSWORD';a={$mock.principal_char=[pscustomobject]@{UserId='Administrator';LogonType='Interactive';RunLevel='Highest'}}},
    @{c='char-task-other-launcher';e='CHAR_TASK_ACTION_MISMATCH';a={$mock.tasks[$fx_taskOf.char].arguments='-File "C:\other\char-launcher.ps1"'}},
    @{c='char-task-no-boot-trigger';e='CHAR_TASK_REQUIRES_BOOT_TRIGGER';a={$mock.tasks[$fx_taskOf.char].boot=$false}}
  )
  foreach($row in $identity){
    Assert-Case ('preflight-'+$row.c) {Reset-World;& $row.a;Expect-Preflight $row.e}
  }
  Assert-Case 'preflight-char-launcher-contract-missing' {
    Reset-World
    $keep=[IO.File]::ReadAllText($fx_launcherFile.char)
    try{[IO.File]::WriteAllText($fx_launcherFile.char,'# no contract');Expect-Preflight 'CHAR_LAUNCHER_VERSION_MISMATCH'}finally{[IO.File]::WriteAllText($fx_launcherFile.char,$keep)}
  }
  Assert-Case 'preflight-helper-missing' {
    Reset-World
    $h=Join-Path $fx_ops 'graceful-console-signal.ps1';$keep=[IO.File]::ReadAllText($h)
    Remove-Item -LiteralPath $h
    try{Expect-Preflight 'GRACEFUL_HELPER_MISSING'}finally{[IO.File]::WriteAllText($h,$keep)}
  }
  Assert-Case 'preflight-hook-missing' {
    Reset-World
    $x=Invoke-Group 'preflight' -Hook (Join-Path $fx_root 'nope.ps1')
    Require ($x.r.error -eq 'HOOK_SCRIPT_MISSING') $x.r.error
  }

  # ---- restart-group restart: caller in session 1, everything through tasks
  Assert-Case 'restart-from-session1-graceful-through-tasks' {
    Reset-World
    $oldChar=$mock.char.ProcessId;$oldLog=(Get-State 'char')[0].stdout
    $x=Invoke-Group 'restart'
    Require ($x.rc -eq 0 -and $x.r.result -eq 'PASS') ("RESULT $($x.r.result) $($x.r.error) $(Seq)")
    Require ((Seq) -eq 'probe:char,probe:map,signal:map,signal:char,start:char,console:char,start:map,console:map') ('SEQ:'+(Seq))
    $c=@(Get-Live 'char');$m=@(Get-Live 'map')
    Require ($c.Count -eq 1 -and $c[0].ProcessId -ne $oldChar -and $c[0].SessionId -eq 0) 'NEW_CHAR_NOT_SESSION0'
    Require ($m.Count -eq 1 -and $m[0].SessionId -eq 0) 'NEW_MAP_NOT_SESSION0'
    $e=(Get-State 'char')[0]
    Require ($e.id -eq $c[0].ProcessId -and $e.path -eq $fx_exe.char -and $e.stdout -ne $oldLog) 'STATE_CHAR_ENTRY'
    Require ((Get-State 'login')[0].id -eq $mock.login.ProcessId) 'STATE_LOGIN_LOST'
    Require ($x.r.new_char_pid -eq $c[0].ProcessId -and $x.r.old_char_pid -eq $oldChar) 'RECEIPT_CHAR_PIDS'
    Require ($x.r.char_launch.mechanism -eq 'SCHEDULED_TASK' -and $x.r.char_launch.session -eq 0 -and $x.r.char_launch.char_in_job -eq $false) 'RECEIPT_LAUNCH'
    Require ($x.r.char_launch.stdout -eq $e.stdout -and $x.r.char_launch.stderr -eq $e.stderr) 'RECEIPT_LOGS'
    Require ($x.r.probes -eq 'CHAR_AND_MAP_CONSOLE_PROBE_OK') 'RECEIPT_PROBES'
    Require ($mock.signals.Count -eq 0 -and $mock.unregisteredSignals -eq 4) ('SIGNAL_TASKS_LEFT:'+$mock.signals.Count+'/'+$mock.unregisteredSignals)
    Require (@(Get-ChildItem -LiteralPath $fx_logs -Filter 'GhostIslandRO-MapSignal-*').Count -eq 0) 'SIGNAL_RESULT_FILES_LEFT'
    Require ($x.r.steps.stop_char.status -eq 'PASS' -and $x.r.steps.char_gate_1.status -eq 'PASS') 'FLOW_STEPS'
    Require ($x.r.char_exit_utc -and $x.r.char_ready_utc) 'FLOW_TIMES'
    Require (-not $mock.ignoredStarts) 'START_DROPPED'
  }
  Assert-Case 'restart-hook-stages-still-run' {
    Reset-World
    $hook=Join-Path $fx_root 'hook.ps1'
    [IO.File]::WriteAllText($hook,'param($Stage,$RunId,$ReceiptPath,$Result);Add-Content -LiteralPath (Join-Path $PSScriptRoot "hook.txt") -Value $Stage;exit 0')
    $x=Invoke-Group 'restart' -Hook $hook
    Require ($x.r.result -eq 'PASS') $x.r.error
    Require ((Get-Content -LiteralPath (Join-Path $fx_root 'hook.txt')) -join ',' -eq 'before_stop,while_stopped,after_ready,finished') 'HOOK_STAGES'
  }
  Assert-Case 'restart-char-probe-failure-stops-nothing' {
    Reset-World;$mock.probefail_char=$true
    $x=Invoke-Group 'restart'
    Require ($x.rc -ne 0 -and $x.r.error -like 'CHAR_CONSOLE_PROBE_FAILED:*') $x.r.error
    Require ((Seq) -eq 'probe:char') ('SEQ:'+(Seq))
    Require ($mock.procs.ContainsKey([int]$mock.char.ProcessId)) 'CHAR_STOPPED'
  }
  Assert-Case 'restart-char-signal-fails-map-back-on-old-char' {
    Reset-World;$mock.signalfail_realchar=$true
    $x=Invoke-Group 'restart'
    Require ($x.r.result -eq 'FAILED_RECOVERED' -and $x.r.recovery -eq 'MAP_RESTARTED_ON_OLD_CHAR') ("RESULT $($x.r.result) $($x.r.error)")
    Require ((Get-Live 'char')[0].ProcessId -eq $mock.char.ProcessId) 'OLD_CHAR_REPLACED'
    Require ((Seq) -eq 'probe:char,probe:map,signal:map,signal:char,start:map,console:map') ('SEQ:'+(Seq))
  }
  Assert-Case 'restart-char-does-not-exit-is-reported' {
    Reset-World;$mock.neverexit_char=$true
    $x=Invoke-Group 'restart' -CharReady 5
    Require ($x.r.result -eq 'FAILED_RECOVERED' -and $x.r.steps.stop_char.error -eq 'CHAR_DID_NOT_EXIT') ("RESULT $($x.r.result) $($x.r.steps.stop_char.error)")
  }
  Assert-Case 'restart-char-port-not-released-is-reported' {
    Reset-World;$mock.portStuckWhenCharGone=$true
    $x=Invoke-Group 'restart' -CharReady 5
    Require ($x.r.result -eq 'FAILED_RECOVERED' -and $x.r.steps.stop_char.error -eq 'CHAR_PORT_NOT_RELEASED') ("RESULT $($x.r.result) $($x.r.steps.stop_char.error)")
  }
  Assert-Case 'restart-new-char-gate-fails-stops-it-through-task' {
    Reset-World;$mock.notready_char=$true
    $x=Invoke-Group 'restart' -CharReady 5
    Require ($x.r.result -eq 'FAIL' -and $x.r.error -eq 'CHAR_READY_TIMEOUT') ("RESULT $($x.r.result) $($x.r.error)")
    Require ($x.r.map_left_stopped -eq $true) 'MAP_NOT_LEFT_STOPPED'
    Require ((Seq) -eq 'probe:char,probe:map,signal:map,signal:char,start:char,console:char,signal:char') ('SEQ:'+(Seq))
    Require (@(Get-Live 'char').Count -eq 0) 'NEW_CHAR_LEFT_RUNNING'
    Require ($x.r.steps.stop_new_char_1.status -eq 'PASS') 'STOP_NEW_CHAR_STEP'
  }
  Assert-Case 'restart-new-char-exits-at-once-gate-reports-it' {
    Reset-World;$mock.dies_char=$true
    $x=Invoke-Group 'restart' -CharReady 5
    Require ($x.r.result -eq 'FAIL') "RESULT $($x.r.result)"
    Require ($x.r.error -in @('CHAR_START_TIMEOUT','CHAR_EXITED')) $x.r.error
  }
  $launchFailures=@(
    @{c='task-never-ready';e='CHAR_TASK_NOT_READY';a={$mock.taskbusy_char=$true}},
    @{c='launcher-silent';e='CHAR_START_TIMEOUT';a={$mock.noop_char=$true}},
    @{c='task-start-throws';e='FIXTURE_START_FAILED_char';a={$mock.startfail_char=$true}},
    @{c='launched-outside-session0';e='REPLACEMENT_CHAR_IDENTITY_MISMATCH';a={$mock.taskSession=1}},
    @{c='launched-non-canonical';e='CHAR_COMMAND_LINE_NOT_CANONICAL';a={$mock.badcmd_char=$true}},
    @{c='launched-in-job';e='CHAR_LAUNCH_NOT_INDEPENDENT';a={$mock.inJob=$true}}
  )
  foreach($row in $launchFailures){
    Assert-Case ('restart-'+$row.c) {
      Reset-World;& $row.a
      $x=Invoke-Group 'restart' -CharReady 5
      Require ($x.r.result -eq 'FAIL' -and $x.r.error -eq $row.e) ("RESULT $($x.r.result) $($x.r.error) $(Seq)")
      Require (@(Get-Live 'map').Count -eq 0) 'MAP_STARTED_WITHOUT_CHAR'
    }
  }
  Assert-Case 'restart-char-already-running-when-start-runs' {
    Reset-World
    # A second char appears while the group is stopped: the start refuses instead of doubling it.
    $orig=${function:Get-ScheduledTask}
    $mock.addCharOnTaskPoll=$true
    function Get-ScheduledTask {
      param($TaskName,$ErrorAction)
      if($mock.addCharOnTaskPoll -and $TaskName -eq $fx_taskOf.char -and -not @(Get-Live 'char').Count -and @(Get-Live 'map').Count -eq 0){$mock.addCharOnTaskPoll=$false;Add-Proc 'char' 1|Out-Null}
      & $orig $TaskName -ErrorAction $ErrorAction
    }
    $x=Invoke-Group 'restart' -CharReady 5
    Require ($x.r.error -eq 'CHAR_ALREADY_RUNNING') ("ERR $($x.r.error) $(Seq)")
  }

  # ---- restart-group resume
  Assert-Case 'resume-starts-missing-char-through-task' {
    Reset-World;Set-Down 'char';Set-Down 'map'
    $x=Invoke-Group 'resume'
    Require ($x.r.result -eq 'PASS' -and $x.r.steps.resume_start_char -eq 'PASS' -and $x.r.steps.resume_char_gate -eq 'PASS' -and $x.r.steps.resume_start_map -eq 'PASS') ("RESULT $($x.r.result) $($x.r.error)")
    Require ((Seq) -eq 'start:char,console:char,start:map,console:map') ('SEQ:'+(Seq))
    Require ((Get-Live 'char')[0].SessionId -eq 0) 'RESUME_CHAR_SESSION'
  }
  Assert-Case 'resume-existing-char-in-session0-passes' {
    Reset-World;Set-Down 'map'
    $x=Invoke-Group 'resume'
    Require ($x.r.result -eq 'PASS' -and $x.r.steps.resume_char_gate -eq 'PASS_EXISTING') ("RESULT $($x.r.result) $($x.r.error)")
  }
  Assert-Case 'resume-existing-char-in-session1-refused' {
    Reset-World -CharSession 1;Set-Down 'map'
    $x=Invoke-Group 'resume'
    Require ($x.r.result -eq 'FAIL' -and $x.r.error -eq 'CHAR_SESSION_NOT_ZERO') ("RESULT $($x.r.result) $($x.r.error)")
    Require ((Seq) -eq '') ('SEQ:'+(Seq))
  }

  # ---- launchers and boot order
  Assert-Case 'boot-login-starts-mariadb-then-login' {
    Reset-World;Set-Down 'login';Set-Down 'char';Set-Down 'map';$mock.dbUp=$false;$mock.serviceStatus='Stopped';$mock.launchSession=0
    Remove-Item -LiteralPath $fx_statePath
    Run-Launcher 'login' ''
    Require ($mock.exitCodes.login -eq 0) ('RC '+$mock.exitCodes.login)
    Require ((Seq) -eq 'service_start,console:login') ('SEQ:'+(Seq))
    $e=(Get-State 'login')[0]
    Require ($e.id -eq (Get-Live 'login')[0].ProcessId) 'STATE_NOT_CREATED'
    $b=Read-BootResult 'login'
    Require ($b.status -eq 'READY' -and $b.pid -eq $e.id) ('BOOT_RESULT '+$b.status)
    Require ($mock.childWaits -ge 1) 'LAUNCHER_DID_NOT_STAY_WITH_CHILD'
  }
  Assert-Case 'boot-login-creates-missing-logs-directory' {
    Reset-World;Set-Down 'login';$mock.launchSession=0
    Remove-Item -LiteralPath $fx_logs -Recurse -Force
    Run-Launcher 'login' ''
    Require ($mock.exitCodes.login -eq 0) ('RC '+$mock.exitCodes.login)
    Require ((Read-BootResult 'login').status -eq 'READY') 'NOT_READY'
  }
  Assert-Case 'boot-login-leaves-running-mariadb-alone' {
    Reset-World;Set-Down 'login';$mock.launchSession=0
    Run-Launcher 'login' ''
    Require ((Seq) -eq 'console:login') ('SEQ:'+(Seq))
  }
  Assert-Case 'boot-login-mariadb-never-up-times-out-nonzero' {
    Reset-World;Set-Down 'login';$mock.dbUp=$false;$mock.dbNeverUp=$true;$mock.serviceStatus='Stopped';$mock.upstreamOverride=1
    Run-Launcher 'login' ''
    Require ($mock.exitCodes.login -ne 0) 'RC_ZERO'
    Require (-not (Seq).Contains('console:')) 'STARTED_WITHOUT_DB'
    $b=Read-BootResult 'login'
    Require ($b.status -eq 'FAILED' -and $b.error -eq 'LOGIN_UPSTREAM_TIMEOUT:mariadb_port') ("BOOT $($b.status) $($b.error)")
  }
  Assert-Case 'boot-char-before-login-times-out-nonzero' {
    Reset-World;Set-Down 'login';Set-Down 'char';$mock.upstreamOverride=1
    Run-Launcher 'char' ''
    Require ($mock.exitCodes.char -ne 0) 'RC_ZERO'
    Require (@(Get-Live 'char').Count -eq 0) 'CHAR_STARTED_WITHOUT_LOGIN'
    Require ((Read-BootResult 'char').error -eq 'CHAR_UPSTREAM_TIMEOUT:login_listener') (Read-BootResult 'char').error
  }
  Assert-Case 'boot-char-ignores-foreign-login-port-owner' {
    Reset-World;Set-Down 'char';$mock.wrongowner_login=$true;$mock.upstreamOverride=1
    Run-Launcher 'char' ''
    Require ((Read-BootResult 'char').error -eq 'CHAR_UPSTREAM_TIMEOUT:login_listener') (Read-BootResult 'char').error
  }
  Assert-Case 'boot-char-without-db-times-out' {
    Reset-World;Set-Down 'char';$mock.dbUp=$false;$mock.upstreamOverride=1
    Run-Launcher 'char' ''
    Require ((Read-BootResult 'char').error -eq 'CHAR_UPSTREAM_TIMEOUT:mariadb_port') (Read-BootResult 'char').error
  }
  Assert-Case 'boot-char-strips-persistent-agent-env' {
    Reset-World;Set-Down 'char';$mock.launchSession=0
    $env:PERSISTENT_AGENT_RESULT_WAKE_PORT='1'
    Run-Launcher 'char' ''
    Require ($mock.pa_env_at_char -eq $false) 'PA_ENV_LEAKED'
    Require ((Read-BootResult 'char').status -eq 'READY') 'NOT_READY'
    Require ($mock.exitCodes.char -eq 0) 'RC'
  }
  Assert-Case 'boot-char-refuses-when-running-or-port-busy' {
    Reset-World
    Run-Launcher 'char' ''
    Require ($mock.exitCodes.char -ne 0 -and (Read-BootResult 'char').error -eq 'CHAR_ALREADY_RUNNING_OR_PORT_BUSY') 'RUNNING_NOT_REFUSED'
    Reset-World;Set-Down 'char';$mock.portStuck=$true
    Run-Launcher 'char' ''
    Require ($mock.exitCodes.char -ne 0 -and (Read-BootResult 'char').error -eq 'CHAR_ALREADY_RUNNING_OR_PORT_BUSY') 'PORT_NOT_REFUSED'
    Require (@(Get-Live 'char').Count -eq 0) 'STARTED_ON_BUSY_PORT'
  }
  Assert-Case 'boot-login-gate-failure-keeps-child-exits-nonzero' {
    Reset-World;Set-Down 'login';$mock.notready_login=$true;$mock.launchSession=0
    Run-Launcher 'login' ''
    Require ($mock.exitCodes.login -ne 0) 'RC_ZERO'
    $b=Read-BootResult 'login'
    Require ($b.status -eq 'READY_FAILED' -and $b.error -eq 'LOGIN_READY_TIMEOUT') ("BOOT $($b.status) $($b.error)")
    Require (@(Get-Live 'login').Count -eq 1) 'CHILD_KILLED'
  }
  Assert-Case 'boot-login-gate-needs-own-listener' {
    Reset-World;Set-Down 'login';$mock.nolisten_login=$true;$mock.launchSession=0
    Run-Launcher 'login' ''
    Require ((Read-BootResult 'login').error -eq 'LOGIN_READY_TIMEOUT') 'NO_LISTENER_PASSED'
    Reset-World;Set-Down 'login';$mock.wrongowner_login=$true;$mock.launchSession=0
    Run-Launcher 'login' ''
    Require ((Read-BootResult 'login').error -eq 'LOGIN_READY_TIMEOUT') 'FOREIGN_LISTENER_PASSED'
  }
  Assert-Case 'boot-login-exits-at-once-gate-reports' {
    Reset-World;Set-Down 'login';$mock.dies_login=$true;$mock.launchSession=0
    Run-Launcher 'login' ''
    Require ((Read-BootResult 'login').error -eq 'LOGIN_EXITED') (Read-BootResult 'login').error
  }
  Assert-Case 'boot-char-gate-failure-keeps-child-exits-nonzero' {
    Reset-World;Set-Down 'char';$mock.nocharlink=$true;$mock.launchSession=0
    Run-Launcher 'char' ''
    Require ($mock.exitCodes.char -ne 0 -and (Read-BootResult 'char').status -eq 'READY_FAILED') 'RESULT'
    Require (@(Get-Live 'char').Count -eq 1) 'CHILD_KILLED'
  }
  foreach($row in @(
    @{c='mariadb';g='mariadb_port';a={$mock.dbUp=$false}},
    @{c='login';g='login_listener';a={Set-Down 'login';Set-Down 'char'}},
    @{c='char';g='char_listener';a={Set-Down 'char'}},
    @{c='char-foreign-owner';g='char_listener';a={$mock.wrongowner_char=$true}},
    @{c='char-login-link';g='char_login_link';a={$mock.nocharlink=$true}},
    @{c='no-state-file';g='login_listener';a={Remove-Item -LiteralPath $fx_statePath}}
  )){
    Assert-Case ('boot-map-early-waits-upstream-'+$row.c) {
      Reset-World;Set-Down 'map';& $row.a
      $o=& $fx_launcherFile.map -UpstreamWaitSeconds 1 -WarningAction SilentlyContinue 3>$null
      Require ($LASTEXITCODE -eq 1) "RC $LASTEXITCODE"
      Require (@(Get-Live 'map').Count -eq 0 -and -not (Seq).Contains('console:map')) 'MAP_RACED_UPSTREAM'
      $b=Read-BootResult 'map'
      Require ($b.status -eq 'UPSTREAM_TIMEOUT' -and $b.error -eq ('MAP_UPSTREAM_TIMEOUT:'+$row.g)) ("BOOT $($b.status) $($b.error)")
    }
  }
  Assert-Case 'boot-map-upstream-ready-starts' {
    Reset-World;Set-Down 'map';$mock.launchSession=0
    $o=& $fx_launcherFile.map -UpstreamWaitSeconds 30 -ReadyTimeoutMilliseconds 30000 -WarningAction SilentlyContinue 3>$null
    Require (($o -join '') -like '*MAP_READY*') 'MAP_NOT_READY'
    Require (@(Get-Live 'map').Count -eq 1) 'MAP_NOT_STARTED'
  }
  Assert-Case 'on-demand-map-launcher-without-gate-is-unchanged' {
    Reset-World;Set-Down 'map';$mock.dbUp=$false;$mock.launchSession=0
    # Default 0: restart-map.ps1 path never waits, whatever the DB port shows.
    $o=& $fx_launcherFile.map -ReadyTimeoutMilliseconds 30000 -WarningAction SilentlyContinue 3>$null
    Require (@(Get-Live 'map').Count -eq 1) 'GATE_ON_BY_DEFAULT'
  }

  # ---- ro-stack.ps1
  Assert-Case 'ro-stack-start-uses-tasks-in-order' {
    Reset-World;Set-Down 'login';Set-Down 'char';Set-Down 'map';Remove-Item -LiteralPath $fx_statePath
    $mock.serviceStatus='Running'
    $o=& $fx_roStack start *>&1
    Require ((Seq) -eq 'start:login,console:login,start:char,console:char,start:map,console:map') ('SEQ:'+(Seq)+' OUT:'+($o -join ' '))
    foreach($n in 'login','char','map'){Require ((Get-Live $n)[0].SessionId -eq 0) "SESSION_$n";Require ((Get-State $n)[0].id -eq (Get-Live $n)[0].ProcessId) "STATE_$n"}
    Require (($o -join ' ') -like '*RO local services started*') 'NO_STARTED_LINE'
  }
  Assert-Case 'ro-stack-start-failure-stops-what-started' {
    Reset-World;Set-Down 'login';Set-Down 'char';Set-Down 'map';Remove-Item -LiteralPath $fx_statePath
    $mock.anySessionSignal=$true;$mock.badcmd_map=$true
    $threw=$null;try{$o=& $fx_roStack start *>&1}catch{$threw=$_.Exception.Message}
    Require ($threw -like '*MAP_COMMAND_LINE_NOT_CANONICAL*') ("THREW $threw")
    Require (@(Get-Live 'login').Count -eq 0 -and @(Get-Live 'char').Count -eq 0 -and @(Get-Live 'map').Count -eq 0) ('NOT_STOPPED:'+(Seq))
  }
  Assert-Case 'ro-stack-start-guard-blocked' {
    Reset-World;Set-Down 'login';Set-Down 'char';Set-Down 'map';Remove-Item -LiteralPath $fx_statePath
    $g=Join-Path $fx_ops 'runtime-guard.ps1';[IO.File]::WriteAllText($g,'"guard says no";exit 7')
    try{
      $threw=$null;try{& $fx_roStack start *>&1|Out-Null}catch{$threw=$_.Exception.Message}
      Require ($threw -like 'SINGLE_RUNTIME_GUARD_BLOCKED:*guard says no*') "THREW $threw"
      Require ((Seq) -eq '') ('SEQ:'+(Seq))
    }finally{[IO.File]::WriteAllText($g,'exit 0')}
  }
  Assert-Case 'ro-stack-start-needs-setup' {
    Reset-World;Set-Down 'login';Set-Down 'char';Set-Down 'map';Remove-Item -LiteralPath $fx_statePath
    Remove-Item -LiteralPath $fx_exe.login
    try{
      $threw=$null;try{& $fx_roStack start *>&1|Out-Null}catch{$threw=$_.Exception.Message}
      Require ($threw -eq 'Run setup first.') "THREW $threw"
      Require ((Seq) -eq '') ('SEQ:'+(Seq))
    }finally{[IO.File]::WriteAllText($fx_exe.login,'fixture exe')}
  }
  Assert-Case 'ro-stack-start-already-healthy-does-nothing' {
    Reset-World
    $o=& $fx_roStack start *>&1
    Require (($o -join ' ') -like '*ALREADY_RUNNING*') ('OUT:'+($o -join ' '))
    Require ((Seq) -eq '') ('SEQ:'+(Seq))
  }
  Assert-Case 'ro-stack-start-refuses-stale-state' {
    Reset-World;Set-Down 'login';Set-Down 'char';Set-Down 'map'
    $threw=$null;try{& $fx_roStack start *>&1|Out-Null}catch{$threw=$_.Exception.Message}
    Require ($threw -like 'A runtime state already exists*') "THREW $threw"
    Require ((Seq) -eq '') ('SEQ:'+(Seq))
  }
  Assert-Case 'ro-stack-start-starts-stopped-service-only' {
    Reset-World;Set-Down 'login';Set-Down 'char';Set-Down 'map';Remove-Item -LiteralPath $fx_statePath
    $mock.serviceStatus='Stopped';$mock.dbUp=$false;$mock.allowStartService=$true
    & $fx_roStack start *>&1|Out-Null
    Require ((Seq) -eq 'start_service,start:login,console:login,start:char,console:char,start:map,console:map') ('SEQ:'+(Seq))
    Reset-World;Set-Down 'login';Set-Down 'char';Set-Down 'map';Remove-Item -LiteralPath $fx_statePath;$mock.allowStartService=$true
    & $fx_roStack start *>&1|Out-Null
    Require (-not (Seq).Contains('start_service')) ('SEQ:'+(Seq))
  }
  Assert-Case 'ro-stack-restart-action-goes-through-tasks' {
    $cross=$ownSession+1
    Reset-World -LoginSession $cross -CharSession $cross -MapSession $cross;$mock.anySessionSignal=$true
    $o=& $fx_roStack restart *>&1
    Require ((Seq) -eq 'signal:map,signal:char,signal:login,start:login,console:login,start:char,console:char,start:map,console:map') ('SEQ:'+(Seq)+' OUT:'+($o -join ' '))
    Require (($o -join ' ') -like '*RESTART_SUCCESS*') ('OUT:'+($o -join ' '))
  }
  Assert-Case 'ro-stack-legacy-loop-only-with-explicit-switch' {
    Reset-World;Set-Down 'login';Set-Down 'char';Set-Down 'map';Remove-Item -LiteralPath $fx_statePath
    $threw=$null;try{& $fx_roStack start -LegacyCallerSession *>&1|Out-Null}catch{$threw=$_.Exception.Message}
    Require ($threw -like '*LEGACY_START_REACHED*') "THREW $threw"
    Require ((Seq) -eq 'legacy_start:login-server.exe') ('SEQ:'+(Seq))
  }
  Assert-Case 'ro-stack-stop-cross-session-goes-through-signal-tasks' {
    $cross=$ownSession+1
    Reset-World -LoginSession $cross -CharSession $cross -MapSession $cross;$mock.anySessionSignal=$true
    $o=& $fx_roStack stop *>&1
    Require ((Seq) -eq 'signal:map,signal:char,signal:login') ('SEQ:'+(Seq)+' OUT:'+($o -join ' '))
    Require (($o -join ' ') -like '*STOPPED*') 'NOT_STOPPED'
    Require (-not (Test-Path -LiteralPath $fx_statePath)) 'STATE_LEFT'
    Require ($mock.unregisteredSignals -eq 3) 'SIGNAL_TASKS_LEFT'
  }
  Assert-Case 'ro-stack-stop-same-session-signals-directly' {
    Reset-World -LoginSession $ownSession -CharSession $ownSession -MapSession $ownSession
    $o=& $fx_roStack stop *>&1
    Require ((Seq) -eq 'rs_direct:map,rs_direct:char,rs_direct:login') ('SEQ:'+(Seq)+' OUT:'+($o -join ' '))
  }
  Assert-Case 'ro-stack-stop-signal-failure-reported-both-ways' {
    $cross=$ownSession+1
    Reset-World -LoginSession $cross -CharSession $cross -MapSession $cross;$mock.anySessionSignal=$true;$mock.signalfail_map=$true
    $threw=$null;try{& $fx_roStack stop *>&1|Out-Null}catch{$threw=$_.Exception.Message}
    Require ($threw -like 'GRACEFUL_SHUTDOWN_SIGNAL_FAILED name=map*reason=*') "THREW $threw"
    Reset-World -LoginSession $ownSession -CharSession $ownSession -MapSession $ownSession;$mock.directFails=$true
    $threw=$null;try{& $fx_roStack stop *>&1|Out-Null}catch{$threw=$_.Exception.Message}
    Require ($threw -like 'GRACEFUL_SHUTDOWN_SIGNAL_FAILED name=map*') "THREW $threw"
  }

  # ---- register script
  Assert-Case 'register-dry-run-changes-nothing' {
    Reset-World -NoCharTask -NoLoginTask
    $o=& $fx_register -ProductionRoot $fx_root
    Require ((Seq) -eq '') ('SEQ:'+(Seq))
    Require (-not $mock.tasks.ContainsKey($fx_taskOf.char) -and -not $mock.tasks[$fx_taskOf.map].arguments.Contains('-UpstreamWaitSeconds')) 'CHANGED'
    Require (($o -join ' ') -like '*DRY_RUN*') 'NO_DRY_RUN_LINE'
  }
  Assert-Case 'register-execute-defines-boot-s4u-tasks' {
    Reset-World -NoCharTask -NoLoginTask
    $o=& $fx_register -ProductionRoot $fx_root -Execute
    Require ((Seq) -eq "register:$($fx_taskOf.login),register:$($fx_taskOf.char),set_task:True") ('SEQ:'+(Seq))
    foreach($n in 'login','char'){
      $t=Get-ScheduledTask $fx_taskOf[$n]
      Require ($t.Actions[0].Arguments -match ('-File "'+[regex]::Escape($fx_launcherFile[$n])+'"')) "ACTION_$n"
      Require ($t.Actions[0].WorkingDirectory -eq $fx_ops) "WORKDIR_$n"
      Require ($t.Actions[0].Execute -eq $mock.tasks[$fx_taskOf.map].execute) "SHELL_$n"
      Require ($t.Principal.LogonType -eq 'S4U' -and $t.Principal.RunLevel -eq 'Highest' -and $t.Triggers[0].CimClass.CimClassName -eq 'MSFT_TaskBootTrigger') "SHAPE_$n"
    }
    Require ($mock.tasks[$fx_taskOf.map].arguments -match '-UpstreamWaitSeconds 300$') 'MAP_NOT_GATED'
  }
  Assert-Case 'register-is-idempotent-on-map-action' {
    Reset-World -NoCharTask -NoLoginTask
    & $fx_register -ProductionRoot $fx_root -Execute|Out-Null
    & $fx_register -ProductionRoot $fx_root -Execute|Out-Null
    Require (([regex]::Matches($mock.tasks[$fx_taskOf.map].arguments,'-UpstreamWaitSeconds')).Count -eq 1) 'GATE_DOUBLED'
  }
  foreach($row in @(
    @{c='interactive';p=[pscustomobject]@{UserId='Administrator';LogonType='Interactive';RunLevel='Highest'};e='MAP_TASK_REQUIRES_NONINTERACTIVE_NO_PASSWORD'},
    @{c='limited';p=[pscustomobject]@{UserId='Administrator';LogonType='S4U';RunLevel='Limited'};e='BOOT_TASK_PRINCIPAL_NOT_S4U_ADMIN_HIGHEST'},
    @{c='other-user';p=[pscustomobject]@{UserId='Guest';LogonType='S4U';RunLevel='Highest'};e='BOOT_TASK_PRINCIPAL_NOT_S4U_ADMIN_HIGHEST'},
    @{c='service-account';p=[pscustomobject]@{UserId='Administrator';LogonType='ServiceAccount';RunLevel='Highest'};e='BOOT_TASK_PRINCIPAL_NOT_S4U_ADMIN_HIGHEST'}
  )){
    Assert-Case ('register-refuses-principal-'+$row.c) {
      Reset-World -NoCharTask -NoLoginTask;$mock.principal_map=$row.p
      $threw=$null;try{& $fx_register -ProductionRoot $fx_root -Execute|Out-Null}catch{$threw=$_.Exception.Message}
      Require ($threw -eq $row.e) "THREW $threw"
      Require ((Seq) -eq '') ('SEQ:'+(Seq))
    }
  }
  Assert-Case 'register-dry-run-refuses-bad-principal' {
    Reset-World -NoCharTask -NoLoginTask;$mock.principal_map=[pscustomobject]@{UserId='Administrator';LogonType='ServiceAccount';RunLevel='Highest'}
    $threw=$null;try{& $fx_register -ProductionRoot $fx_root|Out-Null}catch{$threw=$_.Exception.Message}
    Require ($threw -eq 'BOOT_TASK_PRINCIPAL_NOT_S4U_ADMIN_HIGHEST') "THREW $threw"
  }
  Assert-Case 'register-accepts-administrator-identity-forms' {
    foreach($u in @('HOST\Administrator','S-1-5-21-1-2-3-500')){
      Reset-World -NoCharTask -NoLoginTask
      $mock.principal.UserId=$u
      $o=& $fx_register -ProductionRoot $fx_root
      Require (($o -join ' ') -like '*DRY_RUN*') "REFUSED $u"
    }
  }
  Assert-Case 'register-refuses-map-launcher-without-gate' {
    Reset-World -NoCharTask -NoLoginTask
    $keep=[IO.File]::ReadAllText($fx_launcherFile.map)
    try{
      [IO.File]::WriteAllText($fx_launcherFile.map,'# MAP_LAUNCHER_CONTRACT=G8L231_SINGLE_CHILD_CONSOLE_V2')
      $threw=$null;try{& $fx_register -ProductionRoot $fx_root|Out-Null}catch{$threw=$_.Exception.Message}
      Require ($threw -eq 'BOOT_MAP_LAUNCHER_TOO_OLD') "THREW $threw"
    }finally{[IO.File]::WriteAllText($fx_launcherFile.map,$keep)}
  }

  # ---- cutover
  Assert-Case 'cutover-default-is-dry-run' {
    Reset-World -LoginSession 1 -CharSession 1 -NoCharTask -NoLoginTask
    $x=Invoke-Cutover
    Require ($x.rc -eq 0 -and $x.r.result -eq 'DRY_RUN_PASS' -and $x.r.mode -eq 'DRY_RUN') ("RESULT $($x.rc) $($x.r.result) $($x.r.error)")
    Require ((Seq) -eq '') ('SEQ:'+(Seq))
    Require (@($x.r.plan).Count -ge 5) 'NO_PLAN'
  }
  Assert-Case 'cutover-execute-moves-to-session0' {
    Reset-World -LoginSession 1 -CharSession 1 -NoCharTask -NoLoginTask
    $x=Invoke-Cutover -Execute
    Require ($x.rc -eq 0 -and $x.r.result -eq 'PASS') ("RESULT $($x.rc) $($x.r.result) $($x.r.error) $(Seq)")
    $want="export:$($fx_taskOf.map),register:$($fx_taskOf.login),register:$($fx_taskOf.char),signal:map,direct:char,direct:login,set_task:True,start:login,console:login,start:char,console:char,start:map,console:map"
    Require ((Seq) -eq $want) ('SEQ:'+(Seq))
    foreach($n in 'login','char','map'){
      Require (@(Get-Live $n).Count -eq 1 -and (Get-Live $n)[0].SessionId -eq 0) "SESSION_$n"
      Require ($x.r.verified.$n.session -eq 0 -and $x.r.verified.$n.task_state -eq 'Running' -and $x.r.verified.$n.trigger -eq 'MSFT_TaskBootTrigger' -and $x.r.verified.$n.logon_type -eq 'S4U' -and $x.r.verified.$n.run_level -eq 'Highest') "VERIFIED_$n"
    }
    Require (Test-Path -LiteralPath (Join-Path $fx_runRoot "$($x.id)-map-task.xml")) 'NO_TASK_BACKUP'
    Require (Test-Path -LiteralPath (Join-Path $fx_runRoot "$($x.id)-state.json")) 'NO_STATE_BACKUP'
    Require ($x.r.next_step -eq 'VERIFY_ON_DEMAND_AND_REBOOT_PER_REPORT') 'NEXT'
    Require ($x.r.preflight.caller_session -eq 1 -and $x.r.preflight.char_session -eq 1) 'PREFLIGHT_FACTS'
    Require (@(Get-ChildItem -LiteralPath $fx_runRoot -Filter "$($x.id)-*-signal-*").Count -eq 0) 'SIGNAL_RESULT_FILES_LEFT'
  }
  Assert-Case 'cutover-already-done-is-idempotent' {
    Reset-World
    $x=Invoke-Cutover -Execute
    Require ($x.rc -eq 0 -and $x.r.result -eq 'ALREADY_CUTOVER') ("RESULT $($x.r.result) $($x.r.error)")
    Require ((Seq) -eq '') ('SEQ:'+(Seq))
    Reset-World -LoginSession 0 -CharSession 1 -NoCharTask -NoLoginTask
    $x=Invoke-Cutover
    Require ($x.r.result -eq 'DRY_RUN_PASS') 'LOGIN_ONLY_NOT_DONE'
    Reset-World -LoginSession 1 -CharSession 0 -NoCharTask -NoLoginTask
    $x=Invoke-Cutover
    Require ($x.r.result -eq 'DRY_RUN_PASS') 'CHAR_ONLY_NOT_DONE'
  }
  foreach($row in @(
    @{c='map-not-tracked';e='CUTOVER_IDENTITY_MISMATCH_map';a={Remove-StateEntry 'map'}},
    @{c='map-not-running';e='CUTOVER_IDENTITY_MISMATCH_map';a={Set-Down 'map'}},
    @{c='login-pid-differs';e='CUTOVER_IDENTITY_MISMATCH_login';a={Set-StateEntry 'login' @{id=1}}},
    @{c='char-duplicate';e='CUTOVER_IDENTITY_MISMATCH_char';a={Add-Proc 'char' 1|Out-Null}},
    @{c='login-port';e='CUTOVER_PORT_OWNER_MISMATCH_login';a={$mock.nolisten_login=$true}},
    @{c='char-port-owner';e='CUTOVER_PORT_OWNER_MISMATCH_char';a={$mock.wrongowner_char=$true}},
    @{c='wrong-caller-session';e='CUTOVER_RUN_FROM_SESSION_1';a={$mock.callerSession=2}},
    @{c='map-task-missing';e="TASK_NOT_FOUND:$($fx_taskOf.map)";a={[void]$mock.tasks.Remove($fx_taskOf.map)}},
    @{c='map-task-policy';e='MAP_TASK_REQUIRES_IGNORE_NEW';a={$mock.policy_map='Parallel'}},
    @{c='service-missing';e='FIXTURE_NO_SERVICE';a={$mock.serviceMissing=$true}},
    @{c='principal-limited';e='BOOT_TASK_PRINCIPAL_NOT_S4U_ADMIN_HIGHEST';a={$mock.principal_map=[pscustomobject]@{UserId='Administrator';LogonType='S4U';RunLevel='Limited'}}}
  )){
    Assert-Case ('cutover-preflight-'+$row.c) {
      Reset-World -LoginSession 1 -CharSession 1 -NoCharTask -NoLoginTask;& $row.a
      $x=Invoke-Cutover -Execute
      Require ($x.rc -eq 1 -and $x.r.result -eq 'FAIL' -and $x.r.error -eq $row.e) ("RESULT $($x.rc) $($x.r.result) $($x.r.error)")
      Require ($x.r.next_step -eq 'NOTHING_CHANGED_FIX_ERROR_AND_RERUN_DRY_RUN') 'NEXT'
      Require ((Seq) -eq '') ('SEQ:'+(Seq))
    }
  }
  Assert-Case 'cutover-preflight-duplicate-either-listing-order' {
    # The tracked pid is tried in both positions: a duplicate is refused even when the first one listed is the tracked one.
    foreach($pick in 0,1){
      Reset-World -LoginSession 1 -CharSession 1 -NoCharTask -NoLoginTask
      Add-Proc 'char' 1|Out-Null
      $ids=@(Get-Live 'char'|ForEach-Object ProcessId)
      Set-StateEntry 'char' @{id=$ids[$pick]}
      $x=Invoke-Cutover -Execute
      Require ($x.r.error -eq 'CUTOVER_IDENTITY_MISMATCH_char') ("PICK $pick RESULT $($x.r.result) $($x.r.error)")
      Require ((Seq) -eq '') ('SEQ:'+(Seq))
    }
  }
  Assert-Case 'cutover-preflight-map-launcher-without-gate' {
    Reset-World -LoginSession 1 -CharSession 1 -NoCharTask -NoLoginTask
    $keep=[IO.File]::ReadAllText($fx_launcherFile.map)
    try{
      [IO.File]::WriteAllText($fx_launcherFile.map,'# MAP_LAUNCHER_CONTRACT=G8L231_SINGLE_CHILD_CONSOLE_V2')
      $x=Invoke-Cutover -Execute
      Require ($x.rc -eq 1 -and $x.r.error -eq 'BOOT_MAP_LAUNCHER_TOO_OLD') ("RESULT $($x.rc) $($x.r.error)")
      Require ((Seq) -eq '') ('SEQ:'+(Seq))
    }finally{[IO.File]::WriteAllText($fx_launcherFile.map,$keep)}
  }
  Assert-Case 'cutover-preflight-map-session1' {
    Reset-World -LoginSession 1 -CharSession 1 -MapSession 1 -NoCharTask -NoLoginTask
    $x=Invoke-Cutover -Execute
    Require ($x.r.error -eq 'MAP_SESSION_NOT_ZERO') $x.r.error
  }
  Assert-Case 'cutover-preflight-file-missing' {
    Reset-World -LoginSession 1 -CharSession 1 -NoCharTask -NoLoginTask
    $f=Join-Path $fx_ops 'char-launcher.ps1';$keep=[IO.File]::ReadAllText($f);Remove-Item -LiteralPath $f
    try{$x=Invoke-Cutover -Execute;Require ($x.r.error -eq 'CUTOVER_FILE_MISSING:char-launcher.ps1') $x.r.error}finally{[IO.File]::WriteAllText($f,$keep)}
  }
  Assert-Case 'cutover-refuses-reused-run-id' {
    Reset-World -LoginSession 1 -CharSession 1 -NoCharTask -NoLoginTask
    $x=Invoke-Cutover
    $threw=$null;try{& $fx_cutover -ProductionRoot $fx_root -RunId $x.id -RunRoot $fx_runRoot|Out-Null}catch{$threw=$_.Exception.Message}
    Require ($threw -eq 'RUN_ID_ALREADY_USED') "THREW $threw"
  }
  Assert-Case 'cutover-default-run-root-is-created-under-logs' {
    Reset-World -LoginSession 1 -CharSession 1 -NoCharTask -NoLoginTask
    $root=Join-Path $fx_logs 'cutover'
    if(Test-Path -LiteralPath $root){Remove-Item -LiteralPath $root -Recurse -Force}
    $id='D'+[guid]::NewGuid().ToString('N')
    & $fx_cutover -ProductionRoot $fx_root -RunId $id|Out-Null
    Require ($LASTEXITCODE -eq 0) "RC $LASTEXITCODE"
    Require (Test-Path -LiteralPath (Join-Path $root "$id.json")) 'NO_RECEIPT_IN_DEFAULT_ROOT'
  }
  Assert-Case 'cutover-normalizes-production-root' {
    # Task actions name the launcher by its full path: an unnormalized root must still match them.
    Reset-World -LoginSession 1 -CharSession 1 -NoCharTask -NoLoginTask
    $id='N'+[guid]::NewGuid().ToString('N')
    & $fx_cutover -ProductionRoot ($fx_root+'\.') -RunId $id -RunRoot $fx_runRoot|Out-Null
    $r=[IO.File]::ReadAllText((Join-Path $fx_runRoot "$id.json"))|ConvertFrom-Json
    Require ($r.result -eq 'DRY_RUN_PASS' -and $r.production_root -eq $fx_root) ("RESULT $($r.result) $($r.error) $($r.production_root)")
  }
  Assert-Case 'cutover-receipt-names-the-running-step' {
    # What a deployer reads when the switch dies mid-step.
    Reset-World -LoginSession 1 -CharSession 1 -NoCharTask -NoLoginTask
    $orig=${function:Export-ScheduledTask}
    function Export-ScheduledTask {
      param($TaskName)
      $mock.stepAtExport=([IO.File]::ReadAllText((Get-ChildItem -LiteralPath $fx_runRoot -Filter 'C*.json'|Sort-Object LastWriteTimeUtc|Select-Object -Last 1).FullName)|ConvertFrom-Json).steps.backup
      & $orig -TaskName $TaskName
    }
    $x=Invoke-Cutover -Execute
    Require ($x.r.result -eq 'PASS') $x.r.error
    Require ($mock.stepAtExport -eq 'RUNNING') ('STEP '+$mock.stepAtExport)
  }
  function Assert-RolledBack($x,[string]$Error){
    Require ($x.rc -eq 2 -and $x.r.result -eq 'ROLLED_BACK') ("RESULT $($x.rc) $($x.r.result) $($x.r.error) ROLLBACK $($x.r.rollback_error) $(Seq)")
    Require ($x.r.error -eq $Error) ("ERROR $($x.r.error)")
    Require ($x.r.next_step -eq 'RESTORE_PREVIOUS_OPS_SCRIPTS_SEE_REPORT_ROLLBACK') 'NEXT'
    Require (-not $mock.tasks.ContainsKey($fx_taskOf.login) -and -not $mock.tasks.ContainsKey($fx_taskOf.char)) 'NEW_TASKS_LEFT'
    Require (-not $mock.tasks[$fx_taskOf.map].arguments.Contains('-UpstreamWaitSeconds')) 'MAP_ACTION_NOT_RESTORED'
    foreach($n in 'login','char','map'){
      Require (@(Get-Live $n).Count -eq 1) "NOT_RUNNING_$n"
      Require ((Get-State $n)[0].id -eq (Get-Live $n)[0].ProcessId) "STATE_$n"
    }
    Require ((Get-Live 'login')[0].SessionId -eq 1 -and (Get-Live 'char')[0].SessionId -eq 1 -and (Get-Live 'map')[0].SessionId -eq 0) 'SESSIONS_NOT_AS_BEFORE'
  }
  Assert-Case 'cutover-register-fails-nothing-stopped' {
    Reset-World -LoginSession 1 -CharSession 1 -NoCharTask -NoLoginTask;$mock.registerFails=$true
    $charPid=$mock.char.ProcessId;$loginPid=$mock.login.ProcessId;$mapPid=$mock.map.ProcessId
    $x=Invoke-Cutover -Execute
    Assert-RolledBack $x 'FIXTURE_REGISTER_FAILED'
    Require ((Get-Live 'char')[0].ProcessId -eq $charPid -and (Get-Live 'login')[0].ProcessId -eq $loginPid -and (Get-Live 'map')[0].ProcessId -eq $mapPid) 'SERVERS_TOUCHED'
    Require (-not (Seq).Contains('signal:') -and -not (Seq).Contains('direct:')) ('STOPPED:'+(Seq))
  }
  Assert-Case 'cutover-char-task-gate-fails-rolls-back' {
    Reset-World -LoginSession 1 -CharSession 1 -NoCharTask -NoLoginTask;$mock.notready_char=$true;$mock.readyOverride=100
    # Only the task launch misbehaves: the CIM rollback start writes its own ready log.
    $x=Invoke-Cutover -Execute -Start 5
    Assert-RolledBack $x 'CHAR_READY_TIMEOUT'
    Require ((Seq).Contains('signal:login') -and (Seq).Contains('signal:char') -and (Seq).Contains('cim:login') -and (Seq).Contains('cim:char')) ('ROLLBACK_SEQ:'+(Seq))
    Require ((Seq).IndexOf("unregister:$($fx_taskOf.char)") -lt (Seq).IndexOf('cim:login')) 'TASK_REMOVED_AFTER_START'
    Require ((Seq).IndexOf('cim:login') -lt (Seq).IndexOf('cim:char')) 'ROLLBACK_ORDER'
    Require ((Seq).IndexOf('start:map') -gt (Seq).IndexOf('cim:char')) 'MAP_STARTED_BEFORE_CHAR_GATE'
  }
  Assert-Case 'cutover-login-task-gate-fails-rolls-back' {
    Reset-World -LoginSession 1 -CharSession 1 -NoCharTask -NoLoginTask;$mock.notready_login=$true;$mock.readyOverride=100
    # Only the task launch misbehaves: the rollback start through CIM writes its own ready log.
    $orig=${function:New-MapConsoleProcess}
    function New-MapConsoleProcess {
      param($FilePath,$WorkingDirectory,$StandardOutput,$StandardError)
      $r=& $orig -FilePath $FilePath -WorkingDirectory $WorkingDirectory -StandardOutput $StandardOutput -StandardError $StandardError
      if($FilePath -like '*login-server.exe'){$mock.notready_login=$false}
      return $r
    }
    $x=Invoke-Cutover -Execute -Start 5
    Assert-RolledBack $x 'LOGIN_READY_TIMEOUT'
    Require (-not (Seq).Contains('start:char')) ('CHAR_STARTED_PAST_LOGIN_GATE:'+(Seq))
  }
  Assert-Case 'cutover-verify-refuses-duplicate-either-listing-order' {
    $orig=${function:Start-ScheduledTask}
    function Start-ScheduledTask {
      param($TaskName,$ErrorAction)
      & $orig -TaskName $TaskName -ErrorAction $ErrorAction
      if($TaskName -eq $fx_taskOf.map -and $null -ne $mock.pick){
        $pick=$mock.pick;$mock.pick=$null
        # Holds no port, so the gates still pass and only the verify step can see it.
        $dup=Add-Proc 'char' 0;$dup|Add-Member NoteProperty Silent $true
        $ids=@(Get-Live 'char'|ForEach-Object ProcessId)
        Set-StateEntry 'char' @{id=$ids[$pick]}
      }
    }
    foreach($pick in 0,1){
      Reset-World -LoginSession 1 -CharSession 1 -NoCharTask -NoLoginTask;$mock.pick=$pick
      $x=Invoke-Cutover -Execute -Stop 3
      Require ($x.r.error -eq 'CUTOVER_VERIFY_IDENTITY_char' -and $x.rc -ne 0) ("PICK $pick RESULT $($x.rc) $($x.r.result) $($x.r.error)")
    }
  }
  Assert-Case 'cutover-principal-changes-after-preflight-rolls-back' {
    Reset-World -LoginSession 1 -CharSession 1 -NoCharTask -NoLoginTask;$mock.mapQueries=0
    $orig=${function:Get-ScheduledTask}
    function Get-ScheduledTask {
      param($TaskName,$ErrorAction)
      if($TaskName -eq $fx_taskOf.map){$mock.mapQueries++;if($mock.mapQueries -ge 2){$mock.principal_map=[pscustomobject]@{UserId='Administrator';LogonType='S4U';RunLevel='Limited'}}}
      & $orig $TaskName -ErrorAction $ErrorAction
    }
    $x=Invoke-Cutover -Execute
    Assert-RolledBack $x 'BOOT_TASK_PRINCIPAL_NOT_S4U_ADMIN_HIGHEST'
    Require (-not (Seq).Contains('register:')) ('REGISTERED:'+(Seq))
    Require (-not (Seq).Contains('signal:') -and -not (Seq).Contains('direct:')) ('STOPPED:'+(Seq))
  }
  Assert-Case 'cutover-map-task-fails-rolls-back' {
    Reset-World -LoginSession 1 -CharSession 1 -NoCharTask -NoLoginTask;$mock.notready_map=$true
    # Map stays up (not ready) through the failed wait; rollback stops it through a task and starts it again.
    $orig=${function:New-MapConsoleProcess}
    function New-MapConsoleProcess {
      param($FilePath,$WorkingDirectory,$StandardOutput,$StandardError)
      $r=& $orig -FilePath $FilePath -WorkingDirectory $WorkingDirectory -StandardOutput $StandardOutput -StandardError $StandardError
      if($FilePath -like '*map-server.exe'){$mock.notready_map=$false}
      return $r
    }
    $x=Invoke-Cutover -Execute -Start 5
    Assert-RolledBack $x 'MAP_READY_TIMEOUT'
    Require (([regex]::Matches((Seq),'signal:map')).Count -eq 2) ('MAP_NOT_STOPPED_IN_ROLLBACK:'+(Seq))
  }
  Assert-Case 'cutover-verify-trigger-failure-rolls-back' {
    Reset-World -LoginSession 1 -CharSession 1 -NoCharTask -NoLoginTask;$mock.registerNoBoot=$true
    $x=Invoke-Cutover -Execute
    Assert-RolledBack $x 'CUTOVER_VERIFY_TRIGGER_login'
  }
  Assert-Case 'cutover-verify-principal-failure-rolls-back' {
    Reset-World -LoginSession 1 -CharSession 1 -NoCharTask -NoLoginTask
    $mock.principal_login=[pscustomobject]@{UserId='Administrator';LogonType='S4U';RunLevel='Limited'}
    $x=Invoke-Cutover -Execute
    Assert-RolledBack $x 'BOOT_TASK_PRINCIPAL_NOT_S4U_ADMIN_HIGHEST'
    Require ($x.r.steps.verify -like 'FAIL:*') 'NOT_FROM_VERIFY'
  }
  Assert-Case 'cutover-map-link-lost-at-verify-escalates-when-rollback-map-is-not-ready' {
    # The first map-task query after map's console exists is the verify step: from there map no longer reaches char, and neither does the rollback's map.
    Reset-World -LoginSession 1 -CharSession 1 -NoCharTask -NoLoginTask
    $orig=${function:Get-ScheduledTask}
    function Get-ScheduledTask {
      param($TaskName,$ErrorAction)
      if($TaskName -eq $fx_taskOf.map -and (Seq).Contains('console:map')){$mock.nomaplink=$true}
      & $orig $TaskName -ErrorAction $ErrorAction
    }
    $x=Invoke-Cutover -Execute -Start 5
    Require ($x.r.steps.verify -eq 'FAIL:MAP_READY_TIMEOUT') ("VERIFY $($x.r.steps.verify) $($x.r.result)")
    Require ($x.rc -eq 3 -and $x.r.result -eq 'ROLLBACK_FAILED' -and $x.r.rollback_error -eq 'MAP_READY_TIMEOUT') ("RESULT $($x.rc) $($x.r.result) $($x.r.rollback_error)")
  }
  Assert-Case 'cutover-launch-outside-session0-rolls-back' {
    Reset-World -LoginSession 1 -CharSession 1 -NoCharTask -NoLoginTask;$mock.tasksession_char=1
    $x=Invoke-Cutover -Execute -Start 5
    Assert-RolledBack $x 'REPLACEMENT_CHAR_IDENTITY_MISMATCH'
  }
  Assert-Case 'cutover-map-action-failure-rolls-back' {
    Reset-World -LoginSession 1 -CharSession 1 -NoCharTask -NoLoginTask
    $orig=${function:Set-ScheduledTask}
    function Set-ScheduledTask {
      param($TaskName,$Action,$ErrorAction)
      if($Action.Arguments.Contains('-UpstreamWaitSeconds')){Add-Seq 'set_task:True';throw 'FIXTURE_SET_TASK_FAILED'}
      & $orig -TaskName $TaskName -Action $Action -ErrorAction $ErrorAction
    }
    $x=Invoke-Cutover -Execute
    Assert-RolledBack $x 'FIXTURE_SET_TASK_FAILED'
    Require ((Seq).Contains('set_task:False')) 'MAP_ACTION_RESTORE_NOT_CALLED'
  }
  Assert-Case 'cutover-stop-map-task-stuck-rolls-back' {
    Reset-World -LoginSession 1 -CharSession 1 -NoCharTask -NoLoginTask;$mock.taskbusy_map=$true
    $x=Invoke-Cutover -Execute -Stop 3 -Start 5
    Require ($x.r.error -eq 'MAP_TASK_NOT_READY') ("ERR $($x.r.error)")
    Require ($x.r.steps.stop_map -like 'FAIL:MAP_TASK_NOT_READY') 'STEP'
  }
  Assert-Case 'cutover-rollback-failure-escalates' {
    Reset-World -LoginSession 1 -CharSession 1 -NoCharTask -NoLoginTask;$mock.notready_char=$true;$mock.cimLoginFails=$true
    $x=Invoke-Cutover -Execute -Start 5
    Require ($x.rc -eq 3 -and $x.r.result -eq 'ROLLBACK_FAILED' -and $x.r.next_step -eq 'ESCALATE') ("RESULT $($x.rc) $($x.r.result)")
    Require ($x.r.rollback_error -eq 'LOGIN_LAUNCHER_CREATE_FAILED:9') $x.r.rollback_error
  }
  Assert-Case 'cutover-rollback-login-gate-fails-escalates' {
    Reset-World -LoginSession 1 -CharSession 1 -NoCharTask -NoLoginTask;$mock.notready_login=$true;$mock.readyOverride=100
    $x=Invoke-Cutover -Execute -Start 5
    Require ($x.rc -eq 3 -and $x.r.error -eq 'LOGIN_READY_TIMEOUT' -and $x.r.rollback_error -eq 'LOGIN_READY_TIMEOUT') ("RESULT $($x.rc) $($x.r.result) $($x.r.error) $($x.r.rollback_error)")
  }
  Assert-Case 'cutover-rollback-char-gate-fails-escalates' {
    Reset-World -LoginSession 1 -CharSession 1 -NoCharTask -NoLoginTask;$mock.notready_char=$true;$mock.readyOverride=100;$mock.cimCharNotReady=$true
    $x=Invoke-Cutover -Execute -Start 5
    Require ($x.rc -eq 3 -and $x.r.error -eq 'CHAR_READY_TIMEOUT' -and $x.r.rollback_error -eq 'CHAR_READY_TIMEOUT') ("RESULT $($x.rc) $($x.r.result) $($x.r.error) $($x.r.rollback_error)")
  }
  Assert-Case 'cutover-rollback-login-waits-for-state-to-name-the-new-process' {
    # The launcher creates login before it publishes state.json: until then the entry still names the stopped login.
    Reset-World -LoginSession 1 -CharSession 1 -NoCharTask -NoLoginTask;$mock.notready_char=$true;$mock.readyOverride=100
    $origCim=${function:Invoke-CimMethod}
    function Invoke-CimMethod {
      param($ClassName,$MethodName,$Arguments)
      if(-not ([string]$Arguments.CommandLine).Contains('login-launcher.ps1')){return (& $origCim -ClassName $ClassName -MethodName $MethodName -Arguments $Arguments)}
      Add-Seq 'cim:login'
      $p=Add-Proc 'login' $mock.callerSession;$p.CreationDate=[datetime]::UtcNow
      $mock.loginToPublish=$p
      return [pscustomobject]@{ReturnValue=0;ProcessId=8800}
    }
    function Start-Sleep {
      param($Milliseconds)
      if($mock.loginToPublish){
        $p=$mock.loginToPublish;$mock.loginToPublish=$null
        $out=New-Log 'login-new' $readyText.login
        Publish-TestState 'login' $p.ProcessId $out 'x'
      }
      Microsoft.PowerShell.Utility\Start-Sleep -Milliseconds $Milliseconds
    }
    $x=Invoke-Cutover -Execute -Start 5
    Assert-RolledBack $x 'CHAR_READY_TIMEOUT'
    Require ($null -eq $mock.loginToPublish) 'LOGIN_NEVER_PUBLISHED'
  }
  Assert-Case 'cutover-rollback-task-stuck-escalates' {
    Reset-World -LoginSession 1 -CharSession 1 -NoCharTask -NoLoginTask;$mock.startfail_login=$true;$mock.taskbusy_login=$true
    $x=Invoke-Cutover -Execute -Stop 3 -Start 5
    Require ($x.r.result -eq 'ROLLBACK_FAILED' -and $x.r.rollback_error -eq 'ROLLBACK_TASK_BUSY') ("RESULT $($x.r.result) $($x.r.error) $($x.r.rollback_error)")
  }

  # ---- static contract of the new files
  Assert-Case 'new-scripts-ascii-no-service-config' {
    foreach($f in @('boot-tasks.lib.ps1','login-launcher.ps1','char-launcher.ps1','register-boot-tasks.ps1','cutover-login-char-boot-tasks.ps1','map-launcher.ps1')){
      $t=[IO.File]::ReadAllBytes((Join-Path $SourceDir $f))
      Require (@($t|Where-Object {$_ -gt 127}).Count -eq 0) "NON_ASCII_$f"
      $s=[Text.Encoding]::ASCII.GetString($t)
      Require ($s -notmatch '(?i)\bSet-Service\b|\bsc(\.exe)?\s+config\b') "SERVICE_CONFIG_$f"
    }
  }
  Assert-Case 'new-entry-scripts-stop-on-first-error' {
    # The tests run in-process under this file's own preference, so a script losing its line would not show anywhere else.
    foreach($f in @('login-launcher.ps1','char-launcher.ps1','register-boot-tasks.ps1','cutover-login-char-boot-tasks.ps1')){
      Require ([IO.File]::ReadAllText((Join-Path $SourceDir $f)) -match "(?m)^\`$ErrorActionPreference='Stop'\r?$") "NO_STOP_PREFERENCE_$f"
    }
  }
}finally{
  Remove-Item Env:BOOT_TEST_BLOCKED_PIDS -ErrorAction SilentlyContinue
  Remove-Item Env:PERSISTENT_AGENT_RESULT_WAKE_PORT -ErrorAction SilentlyContinue
  if(Test-Path -LiteralPath $fx_root){Remove-Item -LiteralPath $fx_root -Recurse -Force -ErrorAction SilentlyContinue}
}
$summary=[ordered]@{result='PASS';tests=$results.Count;cases=@($results);runtime='MOCK_ONLY';production_touched=$false;game_processes_started=0;os_tasks_created=0;real_ports_opened=0}
if($EvidencePath){[IO.File]::WriteAllText($EvidencePath,($summary|ConvertTo-Json -Depth 4),[Text.UTF8Encoding]::new($false))}
$summary|ConvertTo-Json -Depth 4
