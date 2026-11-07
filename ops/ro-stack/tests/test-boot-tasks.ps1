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
    Require ($x.r.char_launch.parent_pid -eq $c[0].ParentProcessId -and $x.r.char_launch.parent_pid -gt 0) 'RECEIPT_PARENT'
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
  Assert-Case 'restart-signal-task-busy-is-the-probe-failure' {
    Reset-World;$mock.signalBusy=$true
    $x=Invoke-Group 'restart' -Ready 1 -CharReady 1
    Require ($x.r.error -eq 'CHAR_CONSOLE_PROBE_FAILED:SIGNAL_TASK_BUSY') ("ERR $($x.r.error)")
    Require ((Seq) -eq 'probe:char') ('SEQ:'+(Seq))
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
    Reset-World;$mock.nolisten_char=$true
    Run-Launcher 'char' ''
    Require ($mock.exitCodes.char -ne 0 -and (Read-BootResult 'char').error -eq 'CHAR_ALREADY_RUNNING_OR_PORT_BUSY') 'RUNNING_WITHOUT_PORT_NOT_REFUSED'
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
  Assert-Case 'boot-login-pid-reused-by-another-program-gate-reports' {
    Reset-World;Set-Down 'login';$mock.launchSession=0
    $orig=${function:Get-CimInstance}
    function Get-CimInstance {
      param($ClassName,$Filter,$ErrorAction)
      $r=& $orig -ClassName $ClassName -Filter $Filter -ErrorAction $ErrorAction
      if($r -and $Filter -match '^ProcessId=' -and (Get-PSCallStack).Command -contains 'Wait-LoginGate'){return [pscustomobject]@{ProcessId=$r.ProcessId;Name=$r.Name;ExecutablePath='C:\other\login-server.exe';SessionId=$r.SessionId;CreationDate=$r.CreationDate;CommandLine=$r.CommandLine;ParentProcessId=$r.ParentProcessId}}
      $r
    }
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
    @{c='mariadb-not-listening';g='mariadb_port';a={$mock.dbUp=$false;$mock.dbEstablishedOnly=$true}},
    @{c='login';g='login_listener';a={Set-Down 'login';Set-Down 'char'}},
    @{c='char';g='char_listener';a={Set-Down 'char'}},
    @{c='char-foreign-owner';g='char_listener';a={$mock.wrongowner_char=$true}},
    @{c='char-listening-on-another-port';g='char_listener';a={$mock.nolisten_char=$true;$mock.elsewhere_char=$true}},
    @{c='login-listening-on-another-port';g='login_listener';a={$mock.nolisten_login=$true;$mock.elsewhere_login=$true}},
    @{c='char-port-only-an-accepted-socket';g='char_listener';a={$mock.nolisten_char=$true;$mock.charAcceptedOnly=$true}},
    @{c='char-login-link';g='char_login_link';a={$mock.nocharlink=$true}},
    @{c='char-login-link-still-connecting';g='char_login_link';a={$mock.nocharlink=$true;$mock.charLinkConnecting=$true}},
    @{c='char-login-link-other-remote';g='char_login_link';a={$mock.nocharlink=$true;$mock.charAcceptedOnly=$true}},
    @{c='char-login-link-foreign-owner';g='char_login_link';a={$mock.nocharlink=$true;$mock.foreignCharLink=$true}},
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
    $b=Read-BootResult 'map'
    Require ($b.status -eq 'READY' -and $b.pid -eq (Get-Live 'map')[0].ProcessId) ("BOOT $($b.status) $($b.pid)")
  }
  Assert-Case 'boot-map-ready-replaces-an-old-failure' {
    Reset-World;Set-Down 'map';$mock.dbUp=$false;$mock.launchSession=0
    $o=& $fx_launcherFile.map -UpstreamWaitSeconds 1 -WarningAction SilentlyContinue 3>$null
    Require ((Read-BootResult 'map').status -eq 'UPSTREAM_TIMEOUT') 'NO_FAILURE_FIRST'
    $mock.dbUp=$true
    $o=& $fx_launcherFile.map -UpstreamWaitSeconds 30 -ReadyTimeoutMilliseconds 30000 -WarningAction SilentlyContinue 3>$null
    $b=Read-BootResult 'map'
    Require ($b.status -eq 'READY' -and -not $b.error) ("BOOT $($b.status) $($b.error)")
  }
  Assert-Case 'boot-map-not-ready-is-recorded' {
    Reset-World;Set-Down 'map';$mock.notready_map=$true;$mock.launchSession=0
    $o=& $fx_launcherFile.map -ReadyTimeoutMilliseconds 200 -WarningAction SilentlyContinue 3>$null
    $b=Read-BootResult 'map'
    Require ($b.status -eq 'READY_FAILED' -and $b.error -eq 'MAP_READY_TIMEOUT' -and $b.pid -eq (Get-Live 'map')[0].ProcessId) ("BOOT $($b.status) $($b.error)")
  }

  # ---- state.json busy: one overlap with a publisher never ends a wait or loses a publication (M8)
  function Hold-StateUntilSleeps([int]$Count,[string]$Share='None'){
    $mock.stateHold=[IO.File]::Open($fx_statePath,'Open','Read',$Share)
    $mock.releaseAt=$Count
    $mock.onSleep={if($mock.stateHold -and $mock.sleeps -ge $mock.releaseAt){$mock.stateHold.Dispose();$mock.stateHold=$null}}
  }
  function Release-State{if($mock.stateHold){$mock.stateHold.Dispose();$mock.stateHold=$null}}
  foreach($srv in 'char','map'){
    Assert-Case ("boot-$srv-upstream-wait-outlasts-a-busy-state-file") {
      Reset-World;Set-Down 'char';if($srv -eq 'map'){$mock.launchSession=0;Run-Launcher 'char' ''};Set-Down 'map';$mock.launchSession=0;$mock.seq.Clear()
      Hold-StateUntilSleeps 3
      try{
        if($srv -eq 'map'){$o=& $fx_launcherFile.map -UpstreamWaitSeconds 30 -ReadyTimeoutMilliseconds 30000 -WarningAction SilentlyContinue 3>$null}
        else{Run-Launcher 'char' ''}
      }finally{Release-State}
      Require ($mock.sleeps -ge 3) "NEVER_WAITED $($mock.sleeps)"
      $b=Read-BootResult $srv
      Require ($b.status -eq 'READY') ("BOOT $($b.status) $($b.error)")
      Require ((Get-State $srv)[0].id -eq (Get-Live $srv)[0].ProcessId) 'NOT_PUBLISHED'
    }
    Assert-Case ("boot-$srv-upstream-wait-state-busy-to-the-limit-times-out-with-its-code") {
      Reset-World;Set-Down $srv;$mock.launchSession=0
      $mock.stateHold=[IO.File]::Open($fx_statePath,'Open','Read','None')
      try{
        if($srv -eq 'map'){$o=& $fx_launcherFile.map -UpstreamWaitSeconds 1 -WarningAction SilentlyContinue 3>$null;$rc=$LASTEXITCODE}
        else{$mock.upstreamOverride=1;Run-Launcher 'char' '';$rc=$mock.exitCodes.char}
      }finally{Release-State}
      Require ($rc -ne 0) 'RC_ZERO'
      Require (@(Get-Live $srv).Count -eq 0) 'STARTED_BLIND'
      $tag=$srv.ToUpperInvariant()
      Require ((Read-BootResult $srv).error -eq "${tag}_UPSTREAM_TIMEOUT:state_unreadable") (Read-BootResult $srv).error
    }
  }
  foreach($srv in 'login','char','map'){
    Assert-Case ("boot-$srv-publish-retries-a-replace-collision") {
      Reset-World;Set-Down 'map';if($srv -ne 'map'){Set-Down $srv};$mock.launchSession=0;$mock.holdStateAtConsole=$true
      $mock.releaseAt=3
      $mock.onSleep={if($mock.stateHold -and $mock.sleeps -ge $mock.releaseAt){$mock.stateHold.Dispose();$mock.stateHold=$null}}
      try{
        if($srv -eq 'map'){$o=& $fx_launcherFile.map -ReadyTimeoutMilliseconds 30000 -WarningAction SilentlyContinue 3>$null}
        else{Run-Launcher $srv ''}
      }finally{Release-State}
      $b=Read-BootResult $srv
      Require ($b.status -eq 'READY') ("BOOT $($b.status) $($b.error)")
      Require ((Get-State $srv)[0].id -eq (Get-Live $srv)[0].ProcessId) 'NOT_PUBLISHED'
      Require (@(Get-ChildItem -LiteralPath $fx_runtime -Filter 'state.json.*.pending').Count -eq 0) 'PENDING_LEFT'
    }
  }
  Assert-Case 'boot-publish-retry-keeps-another-launchers-entry' {
    # Each retry re-reads: a login published during the collision survives char's publication.
    Reset-World;Set-Down 'char';Set-Down 'map';$mock.launchSession=0;$mock.holdStateAtConsole=$true
    $mock.releaseAt=3
    $mock.onSleep={if($mock.stateHold -and $mock.sleeps -ge $mock.releaseAt){$mock.stateHold.Dispose();$mock.stateHold=$null;Set-StateEntry 'login' @{stderr='changed-during-retry'}}}
    try{Run-Launcher 'char' ''}finally{Release-State}
    Require ((Get-State 'login')[0].stderr -eq 'changed-during-retry') 'LOST_UPDATE'
  }
  Assert-Case 'boot-publish-busy-past-its-limit-keeps-child-exits-nonzero' {
    Reset-World;Set-Down 'char';Set-Down 'map';$mock.launchSession=0;$mock.holdStateAtConsole=$true
    try{Run-Launcher 'char' ''}finally{Release-State}
    Require ($mock.exitCodes.char -ne 0) 'RC_ZERO'
    $b=Read-BootResult 'char'
    Require ($b.status -eq 'READY_FAILED' -and $b.error) ("BOOT $($b.status) $($b.error)")
    Require (@(Get-Live 'char').Count -eq 1) 'CHILD_KILLED'
    Require (@(Get-ChildItem -LiteralPath $fx_runtime -Filter 'state.json.*.pending').Count -eq 0) 'PENDING_LEFT'
  }
  Assert-Case 'boot-result-write-retries-a-replace-collision' {
    Reset-World;Set-Down 'char';Set-Down 'map';$mock.launchSession=0
    $path=Join-Path $fx_logs 'boot-task-char.json';[IO.File]::WriteAllText($path,'{"status":"OLD"}')
    $mock.stateHold=[IO.File]::Open($path,'Open','Read','ReadWrite');$mock.releaseAt=3
    $mock.onSleep={if($mock.stateHold -and $mock.sleeps -ge $mock.releaseAt){$mock.stateHold.Dispose();$mock.stateHold=$null}}
    try{Run-Launcher 'char' ''}finally{Release-State}
    Require ((Read-BootResult 'char').status -eq 'READY') (Read-BootResult 'char').status
  }
  Assert-Case 'start-through-task-new-server-gone-at-once-is-a-fact-not-a-throw' {
    Reset-World
    $vanish=@{done=$false}
    $orig=${function:Get-CimInstance}
    function Get-CimInstance {
      param($ClassName,$Filter,$ErrorAction)
      if(-not $vanish.done -and (Get-PSCallStack)[1].Command -eq 'Start-ServerTask' -and $Filter -match '^ProcessId=\d+$'){$vanish.done=$true;return $null}
      & $orig -ClassName $ClassName -Filter $Filter -ErrorAction $ErrorAction
    }
    $x=Invoke-Group 'restart'
    Require ($vanish.done) 'NEVER_ASKED'
    Require ($x.r.error -notlike '*COMMAND_LINE*') ("ERR $($x.r.error)")
    Require ($x.r.char_launch.exited_at_start -eq $true -and $x.r.char_launch.session -eq -1 -and $x.r.char_launch.parent_pid -eq 0 -and $x.r.char_launch.command_line -eq '') 'RECEIPT'
  }
  Assert-Case 'io-retry-waits-out-both-busy-errors' {
    . (Join-Path $fx_ops 'restart-map.lib.ps1')
    foreach($busy in @([UnauthorizedAccessException]::new('denied'),[IO.IOException]::new('in use'),[Exception]::new('wrapped',[IO.IOException]::new('in use')),[Management.Automation.ItemNotFoundException]::new('gone'))){
      $tries=@{n=0}
      $got=Invoke-MapIoRetry -Body {$tries.n++;if($tries.n -lt 3){throw $busy};'OK'}
      Require ($got -eq 'OK' -and $tries.n -eq 3) ("$($busy.GetType().Name) GOT $got AFTER $($tries.n)")
    }
  }
  Assert-Case 'io-retry-throws-a-real-error-on-the-first-try' {
    . (Join-Path $fx_ops 'restart-map.lib.ps1')
    $tries=@{n=0}
    $threw=$null;try{Invoke-MapIoRetry -Body {$tries.n++;throw 'REAL_ERROR'}}catch{$threw=$_.Exception.Message}
    Require ($threw -eq 'REAL_ERROR' -and $tries.n -eq 1) "THREW $threw AFTER $($tries.n)"
  }
  Assert-Case 'start-through-task-outlasts-a-busy-state-file' {
    # The poll in Start-ServerTask, the other wait a publisher can overlap.
    Reset-World;Set-Down 'map'
    $orig=${function:Start-ScheduledTask}
    function Start-ScheduledTask {
      param($TaskName,$ErrorAction)
      & $orig -TaskName $TaskName -ErrorAction $ErrorAction
      if($TaskName -eq $fx_taskOf.map){Hold-StateUntilSleeps ($mock.sleeps+2)}
    }
    try{$x=Invoke-Group 'resume'}finally{Release-State}
    Require ($x.r.result -eq 'PASS') ("RESULT $($x.r.result) $($x.r.error)")
  }
  Assert-Case 'state-file-appears-whole' {
    # Other launchers already poll this path, so it must never be seen half written.
    Reset-World;Set-Down 'login';Set-Down 'char';Set-Down 'map';Remove-Item -LiteralPath $fx_statePath;$mock.launchSession=0
    Run-Launcher 'login' ''
    Require ((Get-State 'login')[0].id -eq (Get-Live 'login')[0].ProcessId) 'NOT_PUBLISHED'
    Require (@(Get-ChildItem -LiteralPath $fx_runtime -Filter 'state.json.*.pending').Count -eq 0) 'PENDING_LEFT'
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
    @{c='service-account';p=[pscustomobject]@{UserId='Administrator';LogonType='ServiceAccount';RunLevel='Highest'};e='BOOT_TASK_PRINCIPAL_NOT_S4U_ADMIN_HIGHEST'},
    @{c='name-with-suffix';p=[pscustomobject]@{UserId='Administrator2';LogonType='S4U';RunLevel='Highest'};e='BOOT_TASK_PRINCIPAL_NOT_S4U_ADMIN_HIGHEST'},
    @{c='name-with-prefix';p=[pscustomobject]@{UserId='NotAdministrator';LogonType='S4U';RunLevel='Highest'};e='BOOT_TASK_PRINCIPAL_NOT_S4U_ADMIN_HIGHEST'},
    @{c='domain-name-with-suffix';p=[pscustomobject]@{UserId='HOST\Administrator2';LogonType='S4U';RunLevel='Highest'};e='BOOT_TASK_PRINCIPAL_NOT_S4U_ADMIN_HIGHEST'},
    @{c='sid-not-500';p=[pscustomobject]@{UserId='S-1-5-21-1-2-3-1001';LogonType='S4U';RunLevel='Highest'};e='BOOT_TASK_PRINCIPAL_NOT_S4U_ADMIN_HIGHEST'},
    @{c='sid-500-prefix';p=[pscustomobject]@{UserId='S-1-5-21-1-2-3-5001';LogonType='S4U';RunLevel='Highest'};e='BOOT_TASK_PRINCIPAL_NOT_S4U_ADMIN_HIGHEST'},
    @{c='sid-not-domain';p=[pscustomobject]@{UserId='S-1-5-32-500';LogonType='S4U';RunLevel='Highest'};e='BOOT_TASK_PRINCIPAL_NOT_S4U_ADMIN_HIGHEST'}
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
    foreach($u in @('HOST\Administrator','host\administrator','S-1-5-21-1-2-3-500')){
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

  # ---- cutover: dry run
  Assert-Case 'cutover-default-is-dry-run' {
    Reset-World -LoginSession 1 -CharSession 1 -NoCharTask -NoLoginTask
    $before=[IO.File]::ReadAllText($fx_statePath)
    $x=Invoke-Cutover
    Require ($x.rc -eq 0 -and $x.r.result -eq 'DRY_RUN_PASS' -and $x.r.mode -eq 'DRY_RUN') ("RESULT $($x.rc) $($x.r.result) $($x.r.error)")
    Require ((Seq) -eq '') ('SEQ:'+(Seq))
    Require (@($x.r.plan).Count -ge 5) 'NO_PLAN'
    Require ([IO.File]::ReadAllText($fx_statePath) -eq $before) 'STATE_CHANGED'
    Require (-not (Test-Path -LiteralPath (Join-Path $fx_runtime 'lifecycle.lock'))) 'DRY_RUN_TOOK_LOCK'
    Require ($x.r.servers.login -like 'UP pid=* session=1' -and $x.r.servers.map -like 'UP pid=* session=0') ('SERVERS '+$x.r.servers.login)
  }
  Assert-Case 'cutover-dry-run-reports-a-half-way-stack' {
    Reset-World -LoginSession 1 -CharSession 1;Set-Down 'map'
    $x=Invoke-Cutover
    Require ($x.rc -eq 0 -and $x.r.result -eq 'DRY_RUN_PASS') ("RESULT $($x.rc) $($x.r.result) $($x.r.error)")
    Require ($x.r.servers.map -eq 'DOWN') ('SERVERS '+$x.r.servers.map)
    Require ($x.r.preflight.map_session -eq -1) 'MAP_FACT'
    Require ((Seq) -eq '') ('SEQ:'+(Seq))
  }
  Assert-Case 'cutover-dry-run-needs-no-lock' {
    Reset-World -LoginSession 1 -CharSession 1 -NoCharTask -NoLoginTask
    $held=[IO.File]::Open((Join-Path $fx_runtime 'lifecycle.lock'),'OpenOrCreate','ReadWrite','None')
    try{$x=Invoke-Cutover;Require ($x.r.result -eq 'DRY_RUN_PASS') $x.r.error}finally{$held.Dispose();Remove-Item -LiteralPath (Join-Path $fx_runtime 'lifecycle.lock')}
  }
  Assert-Case 'cutover-refuses-both-modes' {
    Reset-World -LoginSession 1 -CharSession 1 -NoCharTask -NoLoginTask
    $threw=$null;try{& $fx_cutover -ProductionRoot $fx_root -RunRoot $fx_runRoot -Execute -Rollback|Out-Null}catch{$threw=$_.Exception.Message}
    Require ($threw -eq 'CUTOVER_MODE_CONFLICT') "THREW $threw"
    Require ((Seq) -eq '') ('SEQ:'+(Seq))
  }

  # ---- cutover: execute, happy path
  Assert-Case 'cutover-execute-moves-to-session0' {
    Reset-World -LoginSession 1 -CharSession 1 -NoCharTask -NoLoginTask
    $x=Invoke-Cutover -Execute
    Require ($x.rc -eq 0 -and $x.r.result -eq 'PASS') ("RESULT $($x.rc) $($x.r.result) $($x.r.error) $(Seq)")
    $want="export:$($fx_taskOf.map),probe:map,dprobe:char,dprobe:login,signal:map,direct:char,direct:login,register:$($fx_taskOf.login),register:$($fx_taskOf.char),set_task:True,start:login,console:login,start:char,console:char,start:map,console:map,probe:map,probe:char,probe:login"
    Require ((Seq) -eq $want) ('SEQ:'+(Seq))
    foreach($n in 'login','char','map'){
      Require (@(Get-Live $n).Count -eq 1 -and (Get-Live $n)[0].SessionId -eq 0) "SESSION_$n"
      Require ($x.r.verified.$n.session -eq 0 -and $x.r.verified.$n.task_state -eq 'Running' -and $x.r.verified.$n.trigger -eq 'MSFT_TaskBootTrigger' -and $x.r.verified.$n.logon_type -eq 'S4U' -and $x.r.verified.$n.run_level -eq 'Highest') "VERIFIED_$n"
      Require ($x.r.servers.$n -like 'UP pid=* session=0') "SERVERS_$n"
      Require ($x.r.verified.$n.pid -eq (Get-Live $n)[0].ProcessId) "VERIFIED_PID_$n"
    }
    Require (Test-Path -LiteralPath (Join-Path $fx_runRoot "$($x.id)-map-task.xml")) 'NO_TASK_BACKUP'
    Require (Test-Path -LiteralPath (Join-Path $fx_runRoot "$($x.id)-state.json")) 'NO_STATE_BACKUP'
    Require ($x.r.next_step -eq 'VERIFY_ON_DEMAND_AND_REBOOT_PER_REPORT') 'NEXT'
    Require ($x.r.preflight.caller_session -eq 1 -and $x.r.preflight.char_session -eq 1) 'PREFLIGHT_FACTS'
    Require ($x.r.preflight.char_pid -gt 0 -and $x.r.preflight.login_pid -gt 0 -and $x.r.preflight.map_pid -gt 0) 'PREFLIGHT_PIDS'
    Require (@(Get-ChildItem -LiteralPath $fx_runRoot -Filter "$($x.id)-*-signal-*").Count -eq 0) 'SIGNAL_RESULT_FILES_LEFT'
    Require (@(Get-ChildItem -LiteralPath $fx_runRoot -Filter "$($x.id)-*-probe-*").Count -eq 0) 'PROBE_RESULT_FILES_LEFT'
    Require ($x.out -like '*RESULT=PASS*' -and $x.out -like '*SERVERS=login=UP*') ('OUT:'+$x.out)
    # The lock is free again for whoever runs next.
    $free=[IO.File]::Open((Join-Path $fx_runtime 'lifecycle.lock'),'OpenOrCreate','ReadWrite','None');$free.Dispose()
  }
  Assert-Case 'cutover-execute-holds-the-lock' {
    Reset-World -LoginSession 1 -CharSession 1 -NoCharTask -NoLoginTask
    $orig=${function:Export-ScheduledTask}
    function Export-ScheduledTask {
      param($TaskName)
      $mock.lockFree=$true
      try{$p=[IO.File]::Open((Join-Path $fx_runtime 'lifecycle.lock'),'OpenOrCreate','ReadWrite','None');$p.Dispose()}catch{$mock.lockFree=$false}
      & $orig -TaskName $TaskName
    }
    $x=Invoke-Cutover -Execute
    Require ($x.r.result -eq 'PASS') $x.r.error
    Require ($mock.lockFree -eq $false) 'LOCK_NOT_HELD'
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

  # ---- cutover: lock (a busy lock means someone else is working on these processes)
  foreach($mode in 'Execute','Rollback'){
    Assert-Case ('cutover-lock-held-changes-nothing-'+$mode) {
      Reset-World -LoginSession 1 -CharSession 1 -NoCharTask -NoLoginTask
      $lockPath=Join-Path $fx_runtime 'lifecycle.lock'
      $held=[IO.File]::Open($lockPath,'OpenOrCreate','ReadWrite','None')
      try{
        $x=if($mode -eq 'Execute'){Invoke-Cutover -Execute -Stop 3 -Start 5}else{Invoke-Cutover -Rollback -Stop 3 -Start 5}
      }finally{$held.Dispose();Remove-Item -LiteralPath $lockPath}
      Require ($x.rc -eq 1 -and $x.r.result -eq 'FAIL' -and $x.r.error -eq 'CUTOVER_LOCK_BUSY') ("RESULT $($x.rc) $($x.r.result) $($x.r.error)")
      Require ($x.r.next_step -like 'THIS_RUN_CHANGED_NOTHING*') 'NEXT'
      Require ((Seq) -eq '') ('SEQ:'+(Seq))
      foreach($n in 'login','char','map'){Require (@(Get-Live $n).Count -eq 1) "TOUCHED_$n"}
    }
  }
  Assert-Case 'cutover-lock-holder-stopped-map-is-not-restarted' {
    # restart-group holds the lock and has just stopped map: not ours to start.
    Reset-World -LoginSession 1 -CharSession 1 -NoCharTask -NoLoginTask;Set-Down 'map'
    $lockPath=Join-Path $fx_runtime 'lifecycle.lock'
    $held=[IO.File]::Open($lockPath,'OpenOrCreate','ReadWrite','None')
    try{$x=Invoke-Cutover -Execute -Stop 3 -Start 5}finally{$held.Dispose();Remove-Item -LiteralPath $lockPath}
    Require ($x.rc -eq 1 -and (Seq) -eq '') ("RESULT $($x.rc) SEQ:$(Seq)")
    Require (@(Get-Live 'map').Count -eq 0) 'MAP_STARTED'
  }

  # ---- cutover: preflight
  foreach($row in @(
    @{c='map-not-tracked';e='CUTOVER_IDENTITY_MISMATCH_map';a={Remove-StateEntry 'map'}},
    @{c='login-pid-differs';e='CUTOVER_IDENTITY_MISMATCH_login';a={Set-StateEntry 'login' @{id=1}}},
    @{c='char-duplicate';e='CUTOVER_IDENTITY_MISMATCH_char';a={Add-Proc 'char' 1|Out-Null}},
    @{c='char-tracked-twice';e='CUTOVER_IDENTITY_MISMATCH_char';a={Add-StateDuplicate 'char'}},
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
      Require ($x.r.next_step -like 'THIS_RUN_CHANGED_NOTHING*-Execute*-Rollback*') ('NEXT:'+$x.r.next_step)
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

  # ---- cutover: every failure stops at its step and says where things stand. Rule: rc non-zero, no rollback, next command printed.
  function Assert-StoppedAt($x,[string]$Step,[string]$Error,[int]$Rc=2){
    $want=if($Rc -eq 1){'FAIL'}else{'STOPPED'}
    Require ($x.rc -eq $Rc -and $x.r.result -eq $want) ("RESULT $($x.rc) $($x.r.result) $($x.r.error) $(Seq)")
    Require ($x.r.stopped_at -eq $Step -and $x.r.steps.$Step -like 'FAIL:*') ("STEP $($x.r.stopped_at) $($x.r.steps.$Step)")
    Require ($x.r.error -like $Error) ("ERROR $($x.r.error)")
    Require ($x.r.next_step -like '*-Execute*-Rollback*') ('NEXT:'+$x.r.next_step)
    if($Rc -eq 1){Require ($x.r.next_step -like 'THIS_RUN_CHANGED_NOTHING*') 'NEXT_UNCHANGED'}else{Require ($x.r.next_step -notlike '*CHANGED_NOTHING*') 'NEXT_CLAIMS_UNCHANGED'}
    Require ($x.out -like "*STOPPED_AT=$Step*" -and $x.out -like '*SERVERS=login=*char=*map=*' -and $x.out -like '*NEXT=*-Execute*') ('OUT:'+$x.out)
    foreach($n in 'login','char','map'){
      $live=@(Get-Live $n)
      if($live.Count){Require ($x.r.servers.$n -eq "UP pid=$($live[0].ProcessId) session=$($live[0].SessionId)") "SERVERS_$n $($x.r.servers.$n)"}
      else{Require ($x.r.servers.$n -eq 'DOWN') "SERVERS_$n $($x.r.servers.$n)"}
    }
    Require (-not (Seq).Contains('unregister:') -and -not (Seq).Contains('set_task:False') -and -not (Seq).Contains('legacy_start')) ('ROLLED_BACK_BY_ITSELF:'+(Seq))
  }
  foreach($row in @(
    @{c='map-probe';s='probe';e='CUTOVER_PROBE_FAILED_map:GRACEFUL_SIGNAL_FAILED*';rc=1;a={$mock.probefail_map=$true}},
    @{c='char-direct-probe';s='probe';e='CUTOVER_PROBE_FAILED_char:GRACEFUL_SIGNAL_FAILED';rc=1;a={$mock.helperBlocked=@($mock.char.ProcessId);Sync-HelperRule}},
    @{c='login-direct-probe';s='probe';e='CUTOVER_PROBE_FAILED_login:GRACEFUL_SIGNAL_FAILED';rc=1;a={$mock.helperBlocked=@($mock.login.ProcessId);Sync-HelperRule}},
    @{c='map-signal';s='stop_map';e='GRACEFUL_SIGNAL_FAILED*';rc=2;a={$mock.signalfail_realmap=$true}},
    @{c='map-never-exits';s='stop_map';e='CHAR_DID_NOT_EXIT';rc=2;a={$mock.neverexit_map=$true}},
    @{c='char-slow-exit';s='stop_char';e='CHAR_DID_NOT_EXIT';rc=2;a={$mock.slowExitPid=$mock.char.ProcessId}},
    @{c='login-slow-exit';s='stop_login';e='CHAR_DID_NOT_EXIT';rc=2;a={$mock.slowExitPid=$mock.login.ProcessId}},
    @{c='register';s='register_tasks';e='FIXTURE_REGISTER_FAILED';rc=2;a={$mock.registerFails=$true}},
    @{c='map-action';s='gate_map_action';e='FIXTURE_SET_TASK_FAILED';rc=2;a={$mock.setTaskFails=$true}},
    @{c='login-task-start';s='start_tasks';e='FIXTURE_START_FAILED_login';rc=2;a={$mock.startfail_login=$true}},
    @{c='login-gate';s='start_tasks';e='LOGIN_READY_TIMEOUT';rc=2;a={$mock.notready_login=$true;$mock.readyOverride=100}},
    @{c='char-gate';s='start_tasks';e='CHAR_READY_TIMEOUT';rc=2;a={$mock.notready_char=$true;$mock.readyOverride=100}},
    @{c='char-outside-session0';s='start_tasks';e='REPLACEMENT_CHAR_IDENTITY_MISMATCH';rc=2;a={$mock.tasksession_char=1}},
    @{c='map-task-busy';s='start_tasks';e='MAP_TASK_NOT_READY';rc=2;a={$mock.taskstate_map='Running'}},
    @{c='verify-trigger';s='verify';e='CUTOVER_VERIFY_TRIGGER_login';rc=2;a={$mock.registerNoBoot=$true}},
    @{c='verify-principal';s='verify';e='BOOT_TASK_PRINCIPAL_NOT_S4U_ADMIN_HIGHEST';rc=2;a={$mock.principal_login=[pscustomobject]@{UserId='Administrator';LogonType='S4U';RunLevel='Limited'}}},
    @{c='verify-login-probe';s='verify';e='CUTOVER_PROBE_FAILED_login:GRACEFUL_SIGNAL_FAILED*';rc=2;a={$mock.probefail_login=$true}},
    @{c='verify-char-probe';s='verify';e='CUTOVER_PROBE_FAILED_char:GRACEFUL_SIGNAL_FAILED*';rc=2;a={$mock.probefail_char=$true}}
  )){
    Assert-Case ('cutover-stops-at-'+$row.c) {
      Reset-World -LoginSession 1 -CharSession 1 -NoCharTask -NoLoginTask;& $row.a
      $x=Invoke-Cutover -Execute -Stop 1 -Start 2
      Assert-StoppedAt $x $row.s $row.e $row.rc
    }
  }
  Assert-Case 'cutover-probe-failure-stops-nothing' {
    foreach($arrange in @({$mock.probefail_map=$true},{$mock.helperBlocked=@($mock.login.ProcessId);Sync-HelperRule})){
      Reset-World -LoginSession 1 -CharSession 1 -NoCharTask -NoLoginTask;& $arrange
      $x=Invoke-Cutover -Execute -Stop 3 -Start 5
      Require ($x.rc -eq 1) ("RC $($x.rc)")
      Require (-not (Seq).Contains('signal:') -and -not (Seq).Contains('direct:') -and -not (Seq).Contains('register:')) ('ACTED:'+(Seq))
      foreach($n in 'login','char','map'){Require (@(Get-Live $n).Count -eq 1) "STOPPED_$n"}
    }
  }
  Assert-Case 'cutover-verify-probes-after-the-move-through-tasks' {
    # The verify probes are the first session-0 signal to login and char: they must go through a task, after the gates.
    Reset-World -LoginSession 1 -CharSession 1 -NoCharTask -NoLoginTask;$mock.probefail_char=$true
    $x=Invoke-Cutover -Execute
    Require ((Seq).EndsWith('console:map,probe:map,probe:char')) ('SEQ:'+(Seq))
    Require ($mock.signals.Count -eq 0) 'SIGNAL_TASK_LEFT'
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
      Require ($x.r.error -eq 'CUTOVER_VERIFY_IDENTITY_char' -and $x.rc -eq 2) ("PICK $pick RESULT $($x.rc) $($x.r.result) $($x.r.error)")
    }
  }
  Assert-Case 'cutover-verify-session-check-is-its-own' {
    # Login drifts out of session 0 after its start while its task still reads Running: only the session check sees that.
    Reset-World -LoginSession 1 -CharSession 1 -NoCharTask -NoLoginTask
    $orig=${function:Start-ScheduledTask}
    function Start-ScheduledTask {
      param($TaskName,$ErrorAction)
      & $orig -TaskName $TaskName -ErrorAction $ErrorAction
      if($TaskName -eq $fx_taskOf.map){(Get-Live 'login')[0].SessionId=1;$mock.taskstate_login='Running'}
    }
    $x=Invoke-Cutover -Execute -Stop 3
    Assert-StoppedAt $x 'verify' 'CUTOVER_VERIFY_SESSION_login'
  }
  Assert-Case 'cutover-verify-task-not-running' {
    Reset-World -LoginSession 1 -CharSession 1 -NoCharTask -NoLoginTask
    $orig=${function:Start-ScheduledTask}
    function Start-ScheduledTask {
      param($TaskName,$ErrorAction)
      & $orig -TaskName $TaskName -ErrorAction $ErrorAction
      if($TaskName -eq $fx_taskOf.map){$mock.taskstate_char='Ready'}
    }
    $x=Invoke-Cutover -Execute -Stop 3
    Assert-StoppedAt $x 'verify' 'CUTOVER_VERIFY_TASK_NOT_RUNNING_char'
  }
  foreach($row in @(
    @{c='login';e='LOGIN_READY_TIMEOUT';a={$mock.wrongowner_login=$true}},
    @{c='char';e='CHAR_READY_TIMEOUT';a={$mock.nocharlink=$true}},
    @{c='map';e='MAP_READY_TIMEOUT';a={$mock.nomaplink=$true}}
  )){
    Assert-Case ('cutover-verify-gate-'+$row.c) {
      # The connection is lost right after map's gate: only the verify step's own gates can see it.
      Reset-World -LoginSession 1 -CharSession 1 -NoCharTask -NoLoginTask;$mock.lose=$row.a
      $orig=${function:Start-ScheduledTask}
      function Start-ScheduledTask {
        param($TaskName,$ErrorAction)
        & $orig -TaskName $TaskName -ErrorAction $ErrorAction
        if($TaskName -eq $fx_taskOf.map){$mock.loseAtProbe=$true}
      }
      $origGet=${function:Get-ScheduledTask}
      function Get-ScheduledTask {
        param($TaskName,$ErrorAction)
        if($mock.loseAtProbe){$mock.loseAtProbe=$false;& $mock.lose}
        & $origGet $TaskName -ErrorAction $ErrorAction
      }
      $x=Invoke-Cutover -Execute -Stop 1 -Start 2
      Assert-StoppedAt $x 'verify' $row.e
    }
  }

  # ---- cutover: rerun continues from wherever the last run stopped
  Assert-Case 'cutover-rerun-after-register-failure-finishes' {
    Reset-World -LoginSession 1 -CharSession 1 -NoCharTask -NoLoginTask;$mock.registerFails=$true
    $x=Invoke-Cutover -Execute
    Require ($x.rc -eq 2 -and @(Get-Live 'char').Count -eq 0) "FIRST $($x.rc)"
    $mock.registerFails=$false;$mock.seq.Clear()
    $y=Invoke-Cutover -Execute
    Require ($y.rc -eq 0 -and $y.r.result -eq 'PASS') ("RERUN $($y.rc) $($y.r.result) $($y.r.error) $(Seq)")
    Require (-not (Seq).Contains('signal:map') -and -not (Seq).Contains('direct:')) ('STOPPED_AGAIN:'+(Seq))
    Require ($y.r.preflight.login_session -eq -1 -and $y.r.preflight.map_session -eq -1) 'FACTS'
  }
  Assert-Case 'cutover-rerun-map-stopped-tasks-registered-finishes' {
    Reset-World -LoginSession 1 -CharSession 1;Set-Down 'map'
    $x=Invoke-Cutover -Execute
    Require ($x.rc -eq 0 -and $x.r.result -eq 'PASS') ("RESULT $($x.rc) $($x.r.result) $($x.r.error) $(Seq)")
    foreach($n in 'login','char','map'){Require ((Get-Live $n)[0].SessionId -eq 0) "SESSION_$n"}
  }
  Assert-Case 'cutover-rerun-char-slow-exit-finishes' {
    # The char that took CTRL_C has gone by the time the deployer reruns.
    Reset-World -LoginSession 1 -CharSession 1 -NoCharTask -NoLoginTask;$mock.slowExitPid=$mock.char.ProcessId;$slow=$mock.procs[[int]$mock.char.ProcessId]
    $x=Invoke-Cutover -Execute -Stop 1 -Start 2
    Assert-StoppedAt $x 'stop_char' 'CHAR_DID_NOT_EXIT'
    Remove-Proc $slow;$mock.slowExitPid=0;$mock.seq.Clear()
    $y=Invoke-Cutover -Execute
    Require ($y.r.result -eq 'PASS') ("RERUN $($y.r.result) $($y.r.error)")
  }
  Assert-Case 'cutover-rerun-mixed-sessions-stops-the-session0-one-through-a-task' {
    Reset-World -LoginSession 0 -CharSession 1;Set-Down 'map'
    $x=Invoke-Cutover -Execute
    Require ($x.r.result -eq 'PASS') ("RESULT $($x.r.result) $($x.r.error) $(Seq)")
    Require ((Seq).Contains('direct:char') -and (Seq).Contains('signal:login')) ('SEQ:'+(Seq))
  }
  Assert-Case 'cutover-rerun-without-state-file-finishes' {
    # ro-stack.ps1 stop removes state.json.
    Reset-World -LoginSession 1 -CharSession 1;Set-Down 'login';Set-Down 'char';Set-Down 'map';Remove-Item -LiteralPath $fx_statePath
    $x=Invoke-Cutover -Execute
    Require ($x.r.result -eq 'PASS') ("RESULT $($x.r.result) $($x.r.error) $(Seq)")
    Require (-not (Test-Path -LiteralPath (Join-Path $fx_runRoot "$($x.id)-state.json"))) 'STATE_BACKUP_INVENTED'
  }
  Assert-Case 'cutover-rerun-stops-a-launcher-still-waiting-before-starting' {
    # Char's launcher is still waiting for login from the last run: left alone it would start char beside ours when the gate opens.
    Reset-World -LoginSession 1;Set-Down 'char';Set-Down 'map';$mock.taskbusy_char=$true
    $x=Invoke-Cutover -Execute
    Require ($x.r.result -eq 'PASS') ("RESULT $($x.r.result) $($x.r.error) $(Seq)")
    Require ((Seq).Contains('stop_task:char') -and (Seq).IndexOf('stop_task:char') -lt (Seq).IndexOf('start:login')) ('SEQ:'+(Seq))
    Require (-not (Seq).Contains('stop_task:login') -and -not (Seq).Contains('stop_task:map')) ('STOPPED_OTHERS:'+(Seq))
  }
  Assert-Case 'cutover-launcher-owning-a-server-is-not-stopped' {
    Reset-World -LoginSession 0 -CharSession 1
    $x=Invoke-Cutover -Execute
    Require ($x.r.result -eq 'PASS') ("RESULT $($x.r.result) $($x.r.error)")
    Require (-not (Seq).Contains('stop_task:')) ('SEQ:'+(Seq))
  }
  Assert-Case 'cutover-waiting-launcher-that-will-not-stop-stops-the-run' {
    Reset-World -LoginSession 1;Set-Down 'char';Set-Down 'map';$mock.taskbusy_char=$true;$mock.stopTaskStuck=$true
    $x=Invoke-Cutover -Execute -Stop 1 -Start 2
    Assert-StoppedAt $x 'stop_waiting_launchers' 'CUTOVER_LAUNCHER_STILL_RUNNING_char'
  }

  # ---- cutover: an already switched stack must pass the whole verification
  Assert-Case 'cutover-already-done-passes-the-whole-verification' {
    Reset-World
    $x=Invoke-Cutover -Execute
    Require ($x.rc -eq 0 -and $x.r.result -eq 'ALREADY_CUTOVER') ("RESULT $($x.r.result) $($x.r.error)")
    Require ((Seq) -eq 'probe:map,probe:char,probe:login') ('SEQ:'+(Seq))
    Require ($x.r.verified.char.logon_type -eq 'S4U') 'NO_VERIFIED'
    Require ($x.r.next_step -eq 'VERIFY_ON_DEMAND_AND_REBOOT_PER_REPORT') 'NEXT'
    Reset-World
    $x=Invoke-Cutover
    Require ($x.r.result -eq 'ALREADY_CUTOVER') "DRY $($x.r.result)"
    Require ((Seq) -eq '') ('DRY_RUN_REGISTERS_PROBE_TASKS:'+(Seq))
    foreach($row in @(@{l=0;c=1},@{l=1;c=0})){
      Reset-World -LoginSession $row.l -CharSession $row.c -NoCharTask -NoLoginTask
      $x=Invoke-Cutover
      Require ($x.r.result -eq 'DRY_RUN_PASS') "PARTIAL $($row.l)$($row.c) $($x.r.result)"
    }
    Reset-World;Set-Down 'map'
    $x=Invoke-Cutover
    Require ($x.r.result -eq 'DRY_RUN_PASS') "MAP_DOWN $($x.r.result)"
  }
  foreach($row in @(
    @{c='no-tasks';e="TASK_NOT_FOUND:$($fx_taskOf.login)";a={[void]$mock.tasks.Remove($fx_taskOf.login);[void]$mock.tasks.Remove($fx_taskOf.char)}},
    @{c='no-boot-trigger';e='CUTOVER_VERIFY_TRIGGER_char';a={$mock.tasks[$fx_taskOf.char].boot=$false}},
    @{c='wrong-principal';e='BOOT_TASK_PRINCIPAL_NOT_S4U_ADMIN_HIGHEST';a={$mock.principal_char=[pscustomobject]@{UserId='Guest';LogonType='S4U';RunLevel='Highest'}}},
    @{c='task-not-running';e='CUTOVER_VERIFY_TASK_NOT_RUNNING_login';a={$mock.taskstate_login='Ready'}},
    @{c='char-link-lost';e='CHAR_READY_TIMEOUT';a={$mock.nocharlink=$true}}
  )){
    Assert-Case ('cutover-already-done-but-'+$row.c) {
      foreach($execute in $true,$false){
        Reset-World;& $row.a
        $x=if($execute){Invoke-Cutover -Execute -Stop 1 -Start 1}else{Invoke-Cutover -Stop 1 -Start 1}
        Require ($x.rc -eq 2 -and $x.r.result -eq 'VERIFY_FAILED' -and $x.r.error -eq $row.e) ("RESULT $($x.rc) $($x.r.result) $($x.r.error)")
        Require ($x.r.next_step -like 'NOT_SWITCHED*ro-stack.ps1*stop*-Execute*-Rollback*') ('NEXT:'+$x.r.next_step)
        Require (-not (Seq).Contains('signal:') -and -not (Seq).Contains('register:')) ('ACTED:'+(Seq))
      }
    }
  }
  Assert-Case 'cutover-already-done-but-signal-broken' {
    Reset-World;$mock.probefail_login=$true
    $x=Invoke-Cutover -Execute -Stop 1 -Start 1
    Require ($x.rc -eq 2 -and $x.r.result -eq 'VERIFY_FAILED' -and $x.r.error -like 'CUTOVER_PROBE_FAILED_login:*') ("RESULT $($x.rc) $($x.r.result) $($x.r.error)")
  }
  Assert-Case 'cutover-verify-failed-repaired-by-its-next-step' {
    # What next_step says: ro-stack.ps1 stop, then rerun.
    $cross=$ownSession+1
    Reset-World -LoginSession $cross -CharSession $cross -MapSession $cross;$mock.callerSession=$ownSession;$mock.anySessionSignal=$true
    & $fx_roStack stop *>&1|Out-Null
    $mock.seq.Clear();$mock.taskSession=0;[void]$mock.tasks.Remove($fx_taskOf.login);[void]$mock.tasks.Remove($fx_taskOf.char)
    $x=Invoke-Cutover -Execute
    Require ($x.r.result -eq 'PASS') ("RESULT $($x.r.result) $($x.r.error) $(Seq)")
    foreach($n in 'login','char'){Require ($mock.tasks.ContainsKey($fx_taskOf[$n])) "TASK_$n"}
  }
  Assert-Case 'cutover-second-execute-after-pass-is-already-done' {
    Reset-World -LoginSession 1 -CharSession 1 -NoCharTask -NoLoginTask
    $x=Invoke-Cutover -Execute
    Require ($x.r.result -eq 'PASS') $x.r.error
    $mock.seq.Clear()
    $y=Invoke-Cutover -Execute
    Require ($y.rc -eq 0 -and $y.r.result -eq 'ALREADY_CUTOVER') ("RERUN $($y.rc) $($y.r.result) $($y.r.error)")
  }

  # ---- cutover: rollback is the deployer's call. Rule: every segment runs, every error is kept, success only after the final check.
  function Set-Switched {
    Reset-World
    $mock.legacyStartOk=$true
    $mock.tasks[$fx_taskOf.map].arguments+=' -UpstreamWaitSeconds 300'
  }
  function Assert-RollbackReached($x,[string[]]$Segments){
    Require ($x.rc -eq 3 -and $x.r.result -eq 'ROLLBACK_FAILED') ("RESULT $($x.rc) $($x.r.result) $($x.r.error) $(Seq)")
    Require ($x.r.next_step -like 'ROLLBACK_NOT_VERIFIED*-Rollback*') ('NEXT:'+$x.r.next_step)
    foreach($s in $Segments){Require (@($x.r.errors|Where-Object {$_ -like "${s}:*"}).Count -eq 1) ("NOT_COLLECTED $s IN $(@($x.r.errors) -join ' | ')")}
    Require ($x.r.error -eq @($x.r.errors)[0]) 'FIRST_ERROR'
    Require ([bool]$x.r.steps.verify) 'VERIFY_SKIPPED'
  }
  Assert-Case 'rollback-from-switched-returns-to-todays-layout' {
    Set-Switched
    $x=Invoke-Cutover -Rollback
    Require ($x.rc -eq 0 -and $x.r.result -eq 'ROLLED_BACK') ("RESULT $($x.rc) $($x.r.result) $($x.r.errors) $(Seq)")
    Require ((Seq) -eq "signal:map,signal:char,signal:login,unregister:$($fx_taskOf.login),unregister:$($fx_taskOf.char),set_task:False,legacy_start:login-server.exe,legacy_start:char-server.exe,legacy_start:map-server.exe,direct:map,start:map,console:map") ('SEQ:'+(Seq))
    Require (-not $mock.tasks.ContainsKey($fx_taskOf.login) -and -not $mock.tasks.ContainsKey($fx_taskOf.char)) 'TASKS_LEFT'
    Require (-not $mock.tasks[$fx_taskOf.map].arguments.Contains('-UpstreamWaitSeconds')) 'MAP_STILL_GATED'
    Require ($mock.tasks[$fx_taskOf.map].arguments -like "*-File `"$($fx_launcherFile.map)`"") ('MAP_ACTION:'+$mock.tasks[$fx_taskOf.map].arguments)
    Require ((Get-Live 'login')[0].SessionId -eq 1 -and (Get-Live 'char')[0].SessionId -eq 1 -and (Get-Live 'map')[0].SessionId -eq 0) 'SESSIONS'
    foreach($n in 'login','char','map'){Require ((Get-State $n)[0].id -eq (Get-Live $n)[0].ProcessId) "STATE_$n"}
    Require ($x.r.next_step -eq 'RESTORE_PREVIOUS_OPS_SCRIPTS_SEE_REPORT_ROLLBACK') 'NEXT'
    Require ($x.r.servers.login -like 'UP pid=* session=1') 'SERVERS'
    $mock.seq.Clear()
    $y=Invoke-Cutover -Rollback
    Require ($y.rc -eq 0 -and $y.r.result -eq 'ALREADY_ROLLED_BACK') ("SECOND $($y.rc) $($y.r.result) $($y.r.was_not_rolled_back_because)")
    Require ((Seq) -eq '') ('SECOND_ACTED:'+(Seq))
  }
  Assert-Case 'rollback-never-switched-does-nothing' {
    Reset-World -LoginSession 1 -CharSession 1 -NoCharTask -NoLoginTask
    $x=Invoke-Cutover -Rollback
    Require ($x.rc -eq 0 -and $x.r.result -eq 'ALREADY_ROLLED_BACK') ("RESULT $($x.rc) $($x.r.result) $($x.r.was_not_rolled_back_because)")
    Require ((Seq) -eq '') ('SEQ:'+(Seq))
  }
  foreach($row in @(
    @{c='login-task-left';e="ROLLBACK_VERIFY_TASK_LEFT_login";a={$mock.tasks[$fx_taskOf.login]=New-TaskRecord $fx_taskOf.login 'x'}},
    @{c='char-task-left';e="ROLLBACK_VERIFY_TASK_LEFT_char";a={$mock.tasks[$fx_taskOf.char]=New-TaskRecord $fx_taskOf.char 'x'}},
    @{c='map-gated';e='ROLLBACK_VERIFY_MAP_STILL_GATED';a={$mock.tasks[$fx_taskOf.map].arguments+=' -UpstreamWaitSeconds 300'}},
    @{c='login-in-session0';e='ROLLBACK_VERIFY_SESSION_login';a={(Get-Live 'login')[0].SessionId=0}},
    @{c='map-in-session1';e='ROLLBACK_VERIFY_SESSION_map';a={(Get-Live 'map')[0].SessionId=1}},
    @{c='char-identity';e='ROLLBACK_VERIFY_IDENTITY_char';a={Set-StateEntry 'char' @{id=1}}},
    @{c='char-tracked-twice';e='ROLLBACK_VERIFY_IDENTITY_char';a={Add-StateDuplicate 'char'}},
    @{c='char-gate';e='CHAR_READY_TIMEOUT';a={$mock.nocharlink=$true}},
    @{c='map-gate';e='MAP_READY_TIMEOUT';a={$mock.nomaplink=$true}},
    @{c='login-gate';e='LOGIN_READY_TIMEOUT';a={$mock.wrongowner_login=$true}}
  )){
    Assert-Case ('rollback-not-already-done-when-'+$row.c) {
      Reset-World -LoginSession 1 -CharSession 1 -NoCharTask -NoLoginTask;& $row.a
      $mock.legacyStartOk=$true
      $x=Invoke-Cutover -Rollback -Stop 1 -Start 1
      Require ($x.r.result -ne 'ALREADY_ROLLED_BACK') 'CALLED_ALREADY_DONE'
      Require ($x.r.was_not_rolled_back_because -eq $row.e) ("WHY $($x.r.was_not_rolled_back_because)")
    }
  }
  Assert-Case 'rollback-stops-a-waiting-launcher-before-anything-else' {
    Set-Switched;Set-Down 'char';Set-Down 'map';$mock.taskbusy_char=$true
    $x=Invoke-Cutover -Rollback
    Require ($x.r.result -eq 'ROLLED_BACK') ("RESULT $($x.r.result) $($x.r.errors) $(Seq)")
    Require ((Seq).StartsWith('stop_task:char,')) ('SEQ:'+(Seq))
    Require (-not (Seq).Contains('stop_task:login')) ('STOPPED_OWNER:'+(Seq))
  }
  Assert-Case 'rollback-launcher-that-will-not-stop-is-collected-and-the-rest-still-runs' {
    Set-Switched;Set-Down 'char';Set-Down 'map';$mock.taskbusy_char=$true;$mock.stopTaskStuck=$true
    $x=Invoke-Cutover -Rollback -Stop 1
    Assert-RollbackReached $x @('stop_waiting_launchers')
    Require ((Seq).Contains('legacy_start:login-server.exe')) ('NOT_STARTED:'+(Seq))
    foreach($n in 'login','char','map'){Require (@(Get-Live $n).Count -eq 1) "DOWN_$n"}
  }
  Assert-Case 'rollback-map-action-restore-fails-servers-still-start' {
    # M1: the first error used to skip every restart.
    Set-Switched;$mock.setTaskFails=$true
    $x=Invoke-Cutover -Rollback
    Assert-RollbackReached $x @('remove_map_gate','verify')
    Require ($x.r.steps.verify -eq 'FAIL:ROLLBACK_VERIFY_MAP_STILL_GATED') ('VERIFY '+$x.r.steps.verify)
    foreach($n in 'login','char','map'){Require (@(Get-Live $n).Count -eq 1) "DOWN_$n"}
  }
  Assert-Case 'rollback-unregister-fails-servers-still-start' {
    Set-Switched
    function Unregister-ScheduledTask {param($TaskName,[switch]$Confirm);if($TaskName -like 'GhostIslandRO-MapSignal-*'){[void]$mock.signals.Remove($TaskName);return};throw 'FIXTURE_UNREGISTER_FAILED'}
    $x=Invoke-Cutover -Rollback
    Assert-RollbackReached $x @('remove_task_login','remove_task_char','verify')
    foreach($n in 'login','char','map'){Require (@(Get-Live $n).Count -eq 1) "DOWN_$n"}
  }
  Assert-Case 'rollback-char-still-exiting-is-not-success' {
    # M3: char took the signal and is still saving: no restart beside it, and never ROLLED_BACK.
    Set-Switched;$mock.neverexit_char=$true
    $x=Invoke-Cutover -Rollback -Stop 1
    Assert-RollbackReached $x @('stop_char','legacy_start','verify')
    Require ($x.r.steps.legacy_start -eq 'FAIL:ROLLBACK_STILL_RUNNING_char') ('LEGACY '+$x.r.steps.legacy_start)
    Require (-not (Seq).Contains('legacy_start:')) ('STARTED_BESIDE_IT:'+(Seq))
    Require ($x.r.servers.char -like 'UP pid=*') 'SERVERS'
    Require (Test-Path -LiteralPath $fx_statePath) 'STATE_REMOVED_WITH_CHAR_ALIVE'
  }
  foreach($n in 'login','map'){
    Assert-Case ("rollback-$n-still-exiting-is-not-success") {
      Set-Switched;$mock["neverexit_$n"]=$true
      $x=Invoke-Cutover -Rollback -Stop 1
      Assert-RollbackReached $x @("stop_$n",'legacy_start','verify')
      Require ($x.r.steps.legacy_start -eq "FAIL:ROLLBACK_STILL_RUNNING_$n") ('LEGACY '+$x.r.steps.legacy_start)
    }
  }
  Assert-Case 'rollback-legacy-start-throws-is-collected' {
    Set-Switched;$mock.legacyStartOk=$false
    $x=Invoke-Cutover -Rollback
    Assert-RollbackReached $x @('legacy_start','verify')
    Require ($x.r.steps.legacy_start -like '*LEGACY_START_REACHED*') ('LEGACY '+$x.r.steps.legacy_start)
  }
  Assert-Case 'rollback-legacy-start-refused-by-exit-code-is-collected' {
    # ro-stack.ps1 reports a busy lifecycle with exit 3, not an exception.
    Set-Switched
    $other=Add-Proc 'other' 1
    [IO.File]::WriteAllText((Join-Path $fx_runtime 'lifecycle.lock'),(@{mode='X';pid=$other.ProcessId}|ConvertTo-Json))
    try{$x=Invoke-Cutover -Rollback}finally{Remove-Item -LiteralPath (Join-Path $fx_runtime 'lifecycle.lock') -ErrorAction SilentlyContinue}
    Assert-RollbackReached $x @('legacy_start','verify')
    Require ($x.r.steps.legacy_start -eq 'FAIL:ROLLBACK_RO_STACK_START_RC_3') ('LEGACY '+$x.r.steps.legacy_start)
  }
  Assert-Case 'rollback-closes-its-lock-before-ro-stack-takes-the-same-file' {
    Set-Switched
    $x=Invoke-Cutover -Rollback
    Require ($x.r.steps.legacy_start -eq 'PASS') ('LEGACY '+$x.r.steps.legacy_start)
  }
  Assert-Case 'rollback-map-task-start-fails-is-collected' {
    Set-Switched;$mock.startfail_map=$true
    $x=Invoke-Cutover -Rollback -Stop 3 -Start 3
    Assert-RollbackReached $x @('map_back_on_task','verify')
    Require ($x.r.steps.map_back_on_task -eq 'FAIL:FIXTURE_START_FAILED_map') ('MAP '+$x.r.steps.map_back_on_task)
    Require ($x.r.servers.map -eq 'DOWN') ('SERVERS '+$x.r.servers.map)
  }
  Assert-Case 'rollback-map-task-misses-session0-is-not-success' {
    Set-Switched;$mock.tasksession_map=1
    $x=Invoke-Cutover -Rollback -Stop 3 -Start 3
    Assert-RollbackReached $x @('map_back_on_task','verify')
  }
  Assert-Case 'rollback-final-gate-fails-is-not-success' {
    Set-Switched;$mock.nocharlink=$true
    $x=Invoke-Cutover -Rollback -Stop 3 -Start 1
    Assert-RollbackReached $x @('verify')
    Require ($x.r.steps.verify -eq 'FAIL:CHAR_READY_TIMEOUT') ('VERIFY '+$x.r.steps.verify)
  }
  Assert-Case 'rollback-signal-task-principal-missing-is-collected' {
    # Reading the map task is one more segment: its failure must not end the run either.
    Set-Switched;Set-Down 'login';Set-Down 'char';Set-Down 'map'
    [void]$mock.tasks.Remove($fx_taskOf.map)
    $x=Invoke-Cutover -Rollback -Stop 1 -Start 1
    Assert-RollbackReached $x @('read_map_task','remove_map_gate','verify')
    Require ($x.r.steps.remove_task_login -eq 'PASS') 'REST_SKIPPED'
  }
  Assert-Case 'rollback-rerun-after-a-failure-finishes' {
    Set-Switched;$mock.setTaskFails=$true
    $x=Invoke-Cutover -Rollback
    Require ($x.rc -eq 3) "FIRST $($x.rc)"
    $mock.setTaskFails=$false;$mock.seq.Clear()
    $y=Invoke-Cutover -Rollback
    Require ($y.rc -eq 0 -and $y.r.result -eq 'ROLLED_BACK') ("RERUN $($y.rc) $($y.r.result) $($y.r.errors) $(Seq)")
    Require ((Seq).Contains('set_task:False')) ('SEQ:'+(Seq))
  }
  Assert-Case 'rollback-from-half-way-finishes' {
    # A run that stopped in start_tasks: login up on its task, char and map down, tasks registered.
    Set-Switched;Set-Down 'char';Set-Down 'map'
    $x=Invoke-Cutover -Rollback
    Require ($x.r.result -eq 'ROLLED_BACK') ("RESULT $($x.r.result) $($x.r.errors) $(Seq)")
    Require ((Seq).StartsWith('signal:login,unregister:')) ('SEQ:'+(Seq))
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
