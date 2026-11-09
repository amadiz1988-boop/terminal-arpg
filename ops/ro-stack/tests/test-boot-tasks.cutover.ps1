# G8L-211 cutover and rollback cases. Dot-sourced by test-boot-tasks.ps1 inside its try: same fixture, same scope, same Assert-Case.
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
    Reset-World -MapGated
    $x=Invoke-Cutover -Execute
    Require ($x.rc -eq 0 -and $x.r.result -eq 'ALREADY_CUTOVER') ("RESULT $($x.r.result) $($x.r.error)")
    Require ((Seq) -eq 'probe:map,probe:char,probe:login') ('SEQ:'+(Seq))
    Require ($x.r.verified.char.logon_type -eq 'S4U') 'NO_VERIFIED'
    Require ($x.r.next_step -eq 'VERIFY_ON_DEMAND_AND_REBOOT_PER_REPORT') 'NEXT'
    Reset-World -MapGated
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
    @{c='map-not-gated';e='CUTOVER_VERIFY_MAP_NOT_GATED';a={$mock.tasks[$fx_taskOf.map].arguments=$mock.tasks[$fx_taskOf.map].arguments -replace '\s*-UpstreamWaitSeconds\s+\d+',''}},
    @{c='login-task-runs-other-script';e='CUTOVER_VERIFY_ACTION_login';a={$mock.tasks[$fx_taskOf.login].arguments=$mock.tasks[$fx_taskOf.login].arguments.Replace('login-launcher.ps1','char-launcher.ps1')}},
    @{c='char-task-runs-other-script';e='CUTOVER_VERIFY_ACTION_char';a={$mock.tasks[$fx_taskOf.char].arguments=$mock.tasks[$fx_taskOf.char].arguments.Replace('char-launcher.ps1','map-launcher.ps1')}},
    @{c='task-not-running';e='CUTOVER_VERIFY_TASK_NOT_RUNNING_login';a={$mock.taskstate_login='Ready'}},
    @{c='char-link-lost';e='CHAR_READY_TIMEOUT';a={$mock.nocharlink=$true}}
  )){
    Assert-Case ('cutover-already-done-but-'+$row.c) {
      foreach($execute in $true,$false){
        Reset-World -MapGated;& $row.a
        $x=if($execute){Invoke-Cutover -Execute -Stop 1 -Start 1}else{Invoke-Cutover -Stop 1 -Start 1}
        Require ($x.rc -eq 2 -and $x.r.result -eq 'VERIFY_FAILED' -and $x.r.error -eq $row.e) ("RESULT $($x.rc) $($x.r.result) $($x.r.error)")
        Require ($x.r.next_step -like 'NOT_SWITCHED*ro-stack.ps1*stop*-Execute*-Rollback*') ('NEXT:'+$x.r.next_step)
        Require (-not (Seq).Contains('signal:') -and -not (Seq).Contains('register:')) ('ACTED:'+(Seq))
      }
    }
  }
  Assert-Case 'cutover-already-done-but-signal-broken' {
    Reset-World -MapGated;$mock.probefail_login=$true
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
  Assert-Case 'cutover-ungated-map-is-repaired-by-its-next-step' {
    # Review V1-V3: all three in session 0 with their tasks but map without the upstream wait. The rerun used to say ALREADY_CUTOVER and leave it.
    Reset-World
    $x=Invoke-Cutover -Execute
    Require ($x.rc -eq 2 -and $x.r.result -eq 'VERIFY_FAILED' -and $x.r.error -eq 'CUTOVER_VERIFY_MAP_NOT_GATED') ("RESULT $($x.rc) $($x.r.result) $($x.r.error)")
    Require ($x.r.next_step -like 'NOT_SWITCHED*ro-stack.ps1*stop*-Execute*') ('NEXT:'+$x.r.next_step)
    Require (-not $mock.tasks[$fx_taskOf.map].arguments.Contains('-UpstreamWaitSeconds')) 'GATED_BY_VERIFY'
    $mock.callerSession=$ownSession;$mock.anySessionSignal=$true
    & $fx_roStack stop *>&1|Out-Null
    $mock.seq.Clear()
    $y=Invoke-Cutover -Execute
    Require ($y.rc -eq 0 -and $y.r.result -eq 'PASS') ("RERUN $($y.rc) $($y.r.result) $($y.r.error) $(Seq)")
    Require ($y.r.steps.gate_map_action -eq 'PASS' -and $mock.tasks[$fx_taskOf.map].arguments.Contains('-UpstreamWaitSeconds')) 'GATE_NOT_ADDED'
    $mock.seq.Clear()
    $z=Invoke-Cutover -Execute
    Require ($z.rc -eq 0 -and $z.r.result -eq 'ALREADY_CUTOVER') ("THIRD $($z.rc) $($z.r.result) $($z.r.error)")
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

