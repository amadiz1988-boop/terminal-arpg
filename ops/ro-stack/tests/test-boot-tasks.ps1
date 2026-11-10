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
  Assert-Case 'start-through-task-does-not-take-the-old-entry-for-the-new-server' {
    # The launcher has published nothing yet and the state entry still has the old run's log. A process under the old pid is not the new server.
    Reset-World
    $keep=$mock.char;[void]$mock.procs.Remove([int]$keep.ProcessId);$mock.noop_char=$true
    function Start-ScheduledTask {
      param($TaskName,$ErrorAction)
      $keep.CreationDate=[datetime]::UtcNow.AddSeconds(1)
      $mock.procs[[int]$keep.ProcessId]=$keep
    }
    . (Join-Path $fx_ops 'char-lifecycle.lib.ps1')
    $threw=$null;try{Start-ServerTask -Name 'char' -TaskName $fx_taskOf.char -ExePath $fx_exe.char -StatePath $fx_statePath -LogsRoot $fx_logs -TimeoutMilliseconds 300|Out-Null}catch{$threw=$_.Exception.Message}
    Require ($threw -eq 'CHAR_START_TIMEOUT') "THREW $threw"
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

  . (Join-Path $PSScriptRoot 'test-boot-tasks.cutover.ps1')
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
