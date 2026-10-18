[CmdletBinding()]
param(
  [Parameter(Mandatory=$true)][ValidateSet('preflight','restart','itemdb-status','itemdb-override','itemdb-register','itemdb-restore-registered','itemdb-n1-suspend','itemdb-clear-refusal','itemdb-policy-install','stop-map','start-map','production-marker-install')][string]$Action,
  [string]$ProductionRoot='C:\Users\Administrator\ghost-island-production\ro-stack',
  [ValidatePattern('^[A-Za-z0-9][A-Za-z0-9_.-]*$')][string]$EvidenceName='map-restart',
  [ValidateRange(1,30)][int]$ReadyTimeoutSeconds=30,
  [string]$CandidatePath,
  [ValidatePattern('^[a-fA-F0-9]{64}$')][string]$CandidateSha256,
  [string]$CandidateDataManifest,
  [string]$Reason,
  [string]$ApprovedBy,
  [string]$ApprovalRef,
  [string[]]$Waive,
  [int]$TtlMinutes,
  [int]$Hours,
  [switch]$FromRunningMap,
  [switch]$FromCurrentFiles,
  [string]$ExpectedChainManifest,
  [string]$ApproveErrLines,
  [string]$AllowItemCountDrop,
  [switch]$ApproveBaseline,
  [switch]$ClearRefusal,
  [string]$Key,
  [switch]$Repair,
  [string]$PolicyFile,
  [int]$GroupLockPid
)
$ErrorActionPreference='Stop'
. (Join-Path $PSScriptRoot 'restart-map.lib.ps1')
. (Join-Path $PSScriptRoot 'itemdb-guard.lib.ps1')
. (Join-Path $PSScriptRoot 'restart-map-itemdb.lib.ps1')
. (Join-Path $PSScriptRoot 'restart-map-admin.lib.ps1')
if($GroupLockPid -and $Action -ne 'start-map'){throw 'START_MAP_GROUP_LOCK_ONLY_FOR_START_MAP'}
if($Action -notin @('preflight','restart','stop-map','start-map')){
  # Human actions (design 3.2 last row): each decides by the 2.0.8 matrix first, then takes lifecycle + guard (3.9).
  $result=Invoke-RestartMapAdminAction -Action $Action -ProductionRoot $ProductionRoot -Arguments $PSBoundParameters
  $result|ConvertTo-Json -Depth 8
  if($result.exit_code){exit ([int]$result.exit_code)}
  return
}
$runtime=Join-Path $ProductionRoot '.local\ro-stack'
$rathenaRoot=Join-Path $runtime 'rathena'
$statePath=Join-Path $runtime 'state.json'
$mapExe=Join-Path $rathenaRoot 'map-server.exe'
$launcher=Join-Path $ProductionRoot 'ops\ro-stack\map-launcher.ps1'
$helper=Join-Path $ProductionRoot 'ops\ro-stack\graceful-console-signal.ps1'
$logs=Join-Path $runtime 'logs'
$telemetryPath=Join-Path $logs 'map-launch-telemetry.log'
$taskName='GhostIslandRO-CanonicalMap'
$budget=$ReadyTimeoutSeconds*1000
$watch=[Diagnostics.Stopwatch]::new()
$signalTasks=[Collections.Generic.List[object]]::new()
$staged=$null;$lock=$null;$dataPlan=$null;$dataBackupDir=$null;$dataReplaced=$false
$identity=$null;$taskExpect=$null;$waive=@();$overrideId=$null;$loadState=$null
$context=@{stop_requested=$false;launch_requested=$false;launch_time=[datetime]::MinValue}
$runId=[guid]::NewGuid().ToString('N')
$receiptPath=Join-Path $logs ($EvidenceName+'-'+$runId+'.json')
$info=[ordered]@{time_taiwan=[DateTimeOffset]::UtcNow.ToOffset([TimeSpan]::FromHours(8)).ToString('o');action=$Action;task=$taskName;run_id=$runId;forced_termination=$false;secrets_read=$false;ready=$false;budget_exceeded=$false;phases=[ordered]@{};milestones=[ordered]@{};recovery='NOT_NEEDED'}
function Invoke-Phase([string]$Name,[scriptblock]$Body){Invoke-MapPhase -Name $Name -Receipt $info -TimeoutMilliseconds $budget -Body $Body}
function Assert-RestartMapTask($Task){Assert-MapTask -Task $Task -LauncherPath $launcher -ExpectedContract V3 -TaskExpect $script:taskExpect}
function Request-MapSignal($Process,[switch]$ProbeOnly){
  $task=Get-ScheduledTask -TaskName $taskName -ErrorAction Stop
  Assert-RestartMapTask $task
  $signalTask=New-MapSignalTask -HelperPath $helper -TargetPid $Process.ProcessId -ExpectedPath $mapExe -CreationTicks (([datetime]$Process.CreationDate).ToUniversalTime().Ticks) -LogsRoot $logs -Principal $task.Principal -ProbeOnly:$ProbeOnly -DeadlineUtcTicks ([datetime]::UtcNow.AddMilliseconds($budget).Ticks)
  $signalTasks.Add($signalTask)
  Start-ScheduledTask -TaskName $signalTask.name -ErrorAction Stop
  Wait-MapSignalResult -SignalTask $signalTask -TargetPid $Process.ProcessId -CreationTicks (([datetime]$Process.CreationDate).ToUniversalTime().Ticks) -ProbeOnly:$ProbeOnly -Watch ([Diagnostics.Stopwatch]::StartNew()) -TimeoutMilliseconds $budget
}
function Wait-MapVacant([Diagnostics.Stopwatch]$PhaseWatch){
  Wait-MapCondition -Watch $PhaseWatch -TimeoutMilliseconds $budget -ErrorCode 'MAP_RECOVERY_VACANCY_TIMEOUT' -Probe {
    $task=Get-ScheduledTask -TaskName $taskName -ErrorAction Stop
    Assert-RestartMapTask $task
    return ($task.State -eq 'Ready' -and
      @(Get-CimInstance Win32_Process -Filter "Name='map-server.exe'").Count -eq 0 -and
      @(Get-MapTcpConnection -State Listen -LocalPort 5122).Count -eq 0)
  }|Out-Null
}
function Start-GuardedMapTask([string]$Phase,[string]$RunSuffix=''){
  # Ticket first (3.2 'start'), then the scheduler state must still be Ready, then the trigger. No fixed-second guesses afterwards.
  $expires=[datetimeoffset]::UtcNow.AddMilliseconds($budget*3)
  $made=New-RestartMapTicket -Runtime $runtime -RathenaRoot $rathenaRoot -ExePath $mapExe -Identity $identity -RunId $runId -ReceiptPath $receiptPath -Waived $waive -OverrideId $overrideId -ExpiresUtc $expires
  $info[$Phase+'_ticket_id']=$made.ticket.ticket_id
  if($Phase -eq 'start'){$info.ticket_id=$made.ticket.ticket_id}
  if((Get-ScheduledTask -TaskName $taskName -ErrorAction Stop).State -ne 'Ready'){throw 'MAP_TASK_BUSY_BEFORE_TRIGGER'}
  $script:telemetryCursor=New-RestartTelemetryCursor -Path $telemetryPath
  Start-ScheduledTask -TaskName $taskName -ErrorAction Stop
  return $made
}
try {
  $identity=Resolve-MapSlotIdentity -RathenaRoot $rathenaRoot
  # Tool-scope refusal for ISOLATED/DEV slots without opt-in (0.2); STRICT is never refused for its reason (v7).
  if(-not $identity.protected){throw 'RESTART_MAP_SLOT_UNPROTECTED'}
  $info.identity_mode=$identity.mode;$info.identity_reason=$identity.reason;$info.identity_warnings=@($identity.warnings)
  if($Action -ne 'stop-map'){
    $policySlot=Get-MapItemDbSlot -Runtime $runtime -Identity $identity
    if($policySlot.policy_code){throw $policySlot.policy_code}
    $taskExpect=$policySlot.policy.task_expect
  }
  if($Action -eq 'stop-map'){Assert-MapItemDbAdminAllowed -Identity $identity -Class recovery}
  if($Action -eq 'start-map' -and ($CandidatePath -or $CandidateSha256 -or $CandidateDataManifest)){throw 'START_MAP_NO_CANDIDATE'}
  if($Action -in @('restart','stop-map')){$lock=Enter-MapLifecycleLock -Runtime $runtime}
  elseif($Action -eq 'start-map'){
    # E9: standalone, start-map takes the lifecycle lock like restart. Under restart-group the worker already holds it
    # (FileShare.None for its whole run); start-map then proves the claim and takes none (Assert-RestartMapGroupLock).
    if($GroupLockPid){Assert-RestartMapGroupLock -Runtime $runtime -ProductionRoot $ProductionRoot -GroupLockPid $GroupLockPid;$info.group_lock_pid=$GroupLockPid}
    else{$lock=Enter-MapLifecycleLock -Runtime $runtime}
  }
  if($Action -eq 'stop-map'){$stopGuard=Enter-ItemDbGuardExclusive -Runtime $runtime}
  $state=Get-Content -LiteralPath $statePath -Encoding UTF8 -Raw|ConvertFrom-Json
  $maps=@($state.processes|Where-Object name -eq 'map')
  $live=@(Get-CimInstance Win32_Process -Filter "Name='map-server.exe'")
  $oldLog=$null
  if($Action -eq 'start-map'){
    # The map is down (restart-group stopped it, or a human did). Nothing is stopped here; state.json's last map entry only tells
    # Get-MapReplacement which pid/log are the previous generation.
    if($maps.Count -gt 1){throw 'MAP_STATE_AMBIGUOUS'}
    if($live.Count){throw 'MAP_ALREADY_RUNNING'}
    if(@(Get-MapTcpConnection -State Listen -LocalPort 5122).Count){throw 'MAP_PORT_NOT_RELEASED'}
    Assert-RestartMapTask (Get-ScheduledTask -TaskName $taskName -ErrorAction Stop)
    $oldMapId=if($maps.Count -eq 1){[int]$maps[0].id}else{0}
    $oldLog=if($maps.Count -eq 1){[string]$maps[0].stdout}else{$null}
    $info.previous_map_pid=$oldMapId
  }else{
  if($maps.Count -ne 1 -or $live.Count -ne 1 -or $maps[0].path -ine $mapExe -or
      $live[0].ProcessId -ne $maps[0].id -or $live[0].ExecutablePath -ine $mapExe){throw 'MAP_IDENTITY_MISMATCH'}
  $old=$live[0]
  if($old.SessionId -ne 0 -or -not $old.CreationDate){throw 'MAP_SESSION_OR_GENERATION_MISSING'}
  $oldTicks=([datetime]$old.CreationDate).ToUniversalTime().Ticks
  $oldMapId=[int]$old.ProcessId
  $listeners=@(Get-MapTcpConnection -State Listen -LocalPort 5122)
  if(-not $listeners.Count -or @($listeners|Where-Object OwningProcess -ne $oldMapId).Count){throw 'MAP_LISTENER_IDENTITY_MISMATCH'}
  Assert-RestartMapTask (Get-ScheduledTask -TaskName $taskName -ErrorAction Stop)
  if(-not (Test-Path -LiteralPath $helper)){throw 'GRACEFUL_HELPER_MISSING'}
  $info.old_map_pid=$oldMapId;$info.old_creation_ticks=$oldTicks;$info.native_path=$mapExe
  # The old map's item_db total stays in the receipt for information; the new map is judged by the per-file load rule (A/A2/C), not by equality.
  $info.old_item_total=Get-MapItemTotal -Text (Read-MapSharedLog -Path $maps[0].stdout)
  if($null -eq $info.old_item_total){throw 'OLD_MAP_ITEM_TOTAL_UNAVAILABLE'}
  $oldHash=(Get-FileHash -LiteralPath $mapExe -Algorithm SHA256).Hash
  $info.old_sha256=$oldHash
  $oldLog=$maps[0].stdout
  }
  # item_db preflight: registered chain + S1-S7 before anything is stopped; a candidate data deploy also needs a writable baseline.
  if($Action -ne 'stop-map'){
  $pre=Test-RestartMapItemDbPreflight -Runtime $runtime -RathenaRoot $rathenaRoot -ExePath $mapExe -Identity $identity -HasCandidateData:([bool]$CandidateDataManifest)
  $info.chain_sha256=$pre.check.chain.chain_sha256;$info.guard_conf_sha256=$pre.check.guard.guard_conf_sha256;$info.itemdb_key=$pre.check.key
  $info.guard_conf_files=@($pre.check.guard.files)
  if($CandidateDataManifest){
    $dataPlan=Read-RestartDataManifest -Path $CandidateDataManifest -RathenaRoot $rathenaRoot
    $info.candidate_data_files=@($dataPlan.files|ForEach-Object rel)
  }
  $overrideState=Test-RestartMapOverrideUsable -Runtime $runtime -Identity $identity -Slot $pre.slot -Check $pre.check
  }else{$overrideState=[pscustomobject]@{usable=$false}}
  if($CandidatePath -or $CandidateSha256){
    if(-not $CandidatePath -or -not $CandidateSha256){throw 'CANDIDATE_PATH_AND_HASH_REQUIRED'}
    if((Get-FileHash -LiteralPath $CandidatePath -Algorithm SHA256).Hash -ine $CandidateSha256){throw 'CANDIDATE_HASH_MISMATCH'}
    $info.candidate_sha256=$CandidateSha256
  }
  if($Action -eq 'preflight'){
    $info.override_usable=$overrideState.usable;$info.override_ttl_remaining_s=$overrideState.ttl_remaining_s;$info.override_id_preview=$overrideState.id
    $info|ConvertTo-Json -Depth 8;return
  }
  if($CandidatePath){
    $staged=$mapExe+'.'+[guid]::NewGuid().ToString('N')+'.pending'
    [IO.File]::Copy((Resolve-Path -LiteralPath $CandidatePath).Path,$staged,$false)
    if((Get-FileHash -LiteralPath $staged -Algorithm SHA256).Hash -ine $CandidateSha256){throw 'STAGED_CANDIDATE_HASH_MISMATCH'}
  }
  if($dataPlan){Initialize-RestartDataStage -Plan $dataPlan}
  if($Action -ne 'start-map'){
  # Real AttachConsole/isolation probe under the existing task identity/session 0.
  $info.console_probe=Invoke-Phase 'console_probe' {param($pw);Request-MapSignal $old -ProbeOnly}
  }
  # A usable override is spent here, before the old map is stopped; the launcher only ever trusts what the ticket names (4.2).
  if($Action -ne 'stop-map' -and $overrideState.usable){
    $spent=Use-MapItemDbOverride -Runtime $runtime -Identity $identity -Slot $pre.slot -Check $pre.check
    if($spent.used){$waive=@($spent.waive);$overrideId=$spent.id;$info.override_id=$spent.id;$info.override_waived=$waive}
    else{$info.override_rejected=$spent.reason}
  }
  $watch.Start()
  if($Action -ne 'start-map'){
  Invoke-Phase 'signal' {
    param($pw)
    $context.stop_requested=$true
    $signal=Request-MapSignal $old
    $info.milestones.signal_sent=if($signal.signal_sent_utc){$signal.signal_sent_utc}else{[datetime]::UtcNow.ToString('o')}
  }|Out-Null
  Invoke-Phase 'old_exit' {
    param($pw)
    Wait-MapCondition -Watch $pw -TimeoutMilliseconds $budget -ErrorCode 'MAP_DID_NOT_EXIT_GRACEFULLY' -Probe {
      $process=Get-CimInstance Win32_Process -Filter "ProcessId=$oldMapId"
      return (-not $process)
    }|Out-Null
    $info.milestones.old_exit=[datetime]::UtcNow.ToString('o')
  }|Out-Null
  Invoke-Phase 'port_release' {
    param($pw)
    Wait-MapCondition -Watch $pw -TimeoutMilliseconds $budget -ErrorCode 'MAP_PORT_NOT_RELEASED' -Probe {
      return (@(Get-MapTcpConnection -State Listen -LocalPort 5122).Count -eq 0)
    }|Out-Null
    $info.milestones.port_released=[datetime]::UtcNow.ToString('o')
  }|Out-Null
  Invoke-Phase 'task_ready' {
    param($pw)
    Wait-MapCondition -Watch $pw -TimeoutMilliseconds $budget -ErrorCode 'MAP_TASK_READY_TIMEOUT' -Probe {
      $task=Get-ScheduledTask -TaskName $taskName -ErrorAction Stop
      Assert-RestartMapTask $task
      return ($task.State -eq 'Ready')
    }|Out-Null
    $info.milestones.task_ready=[datetime]::UtcNow.ToString('o')
  }|Out-Null
  if($Action -eq 'stop-map'){
    # Only the map stops (login/char untouched); the task stays Ready for a deliberate start (4.5 J).
    Invoke-Phase 'task_ready_after_stop' {param($pw);Wait-MapVacant $pw}|Out-Null
    $info.map_stopped=$true;$info.graceful=$true;$info.ready=$false
    $info|ConvertTo-Json -Depth 8
    return
  }
  Invoke-Phase 'replace' {
    param($pw)
    Wait-MapVacant $pw
    if((Get-FileHash -LiteralPath $mapExe -Algorithm SHA256).Hash -ine $oldHash){throw 'OLD_EXE_CHANGED'}
    if($staged){
      if((Get-FileHash -LiteralPath $staged -Algorithm SHA256).Hash -ine $CandidateSha256){throw 'STAGED_CANDIDATE_HASH_MISMATCH'}
      $info.backup_path=$mapExe+'.'+[guid]::NewGuid().ToString('N')+'.bak'
      [IO.File]::Replace($staged,$mapExe,$info.backup_path)
      # File.Replace keeps the old exe's own timestamps; stamp retirement time so the newest-2 retention can order backups.
      [IO.File]::SetLastWriteTimeUtc($info.backup_path,[datetime]::UtcNow)
      $info.milestones.replaced=[datetime]::UtcNow.ToString('o')
    }
    if($dataPlan){
      $script:dataBackupDir=Join-Path $runtime ('itemdb-deploy-backup\'+$runId)
      $script:dataReplaced=$true
      Invoke-RestartDataReplace -Plan $dataPlan -BackupDir $script:dataBackupDir
      $info.milestones.data_replaced=[datetime]::UtcNow.ToString('o')
      # The new files are judged now (S1-S6 against their own chain), then a DEPLOY pending is written with its audit line (R1).
      $slotNew=Get-MapItemDbSlot -Runtime $runtime -Identity $identity
      $chainNow=Get-MapItemDbChain -RathenaRoot $rathenaRoot -RequiredFiles @($slotNew.policy.required_files)
      $dropOk=[bool](Get-ItemDbStateField $dataPlan.doc 'allow_item_count_drop')
      $checkNew=Test-MapItemDbFiles -RathenaRoot $rathenaRoot -Slot $slotNew -ExePath $mapExe -Manifest @{chain_sha256=$chainNow.chain_sha256;allow_item_count_drop=$dropOk}
      if($checkNew.codes.Count){throw ($checkNew.codes -join '|')}
      $approveErr=Get-ItemDbStateField $dataPlan.doc 'approve_err_lines'
      $g=Enter-ItemDbGuardExclusive -Runtime $runtime
      try{
        $made=New-MapItemDbPendingRecord -Runtime $runtime -Check $checkNew -Origin DEPLOY -Receipt $dataPlan.doc.receipt -ApprovedBy $dataPlan.doc.approved_by -Reason $dataPlan.doc.reason -ApprovalRef $dataPlan.doc.approval_ref `
          -ExpiresUtc ([datetimeoffset]::UtcNow.AddSeconds([Math]::Max(120,$ReadyTimeoutSeconds*12))) -AllowItemCountDrop:$dropOk -ApproveBaseline:([bool](Get-ItemDbStateField $dataPlan.doc 'approve_baseline')) -ApproveErrLines $approveErr
      }finally{Exit-ItemDbGuard -Handle $g}
      $info.pending_id=$made.pending_id
    }
  }|Out-Null
  $staged=$null
  }
  Invoke-Phase 'start' {
    param($pw)
    $context.launch_time=[datetime]::UtcNow;$context.launch_requested=$true
    $made=Start-GuardedMapTask 'start'
    $info.milestones.new_started=[datetime]::UtcNow.ToString('o')
    $replacement=Wait-MapCondition -Watch $pw -TimeoutMilliseconds $budget -ErrorCode 'MAP_START_TIMEOUT' -Probe {
      $refusal=Read-RestartLauncherRefusal -Cursor $script:telemetryCursor -RunId $runId
      if($refusal){throw $refusal}
      Get-MapReplacement -StatePath $statePath -ExpectedPath $mapExe -OldMapId $oldMapId -LaunchTime $context.launch_time -LogsRoot $logs -OldLog $oldLog
    }
    # Design 3.2 (start): success is the replacement PID AND this run's ticket consumed by the launcher; a map some other launcher started is not ours.
    if(-not (Test-MapLaunchTicketUsed -Runtime $runtime -TicketId $made.ticket.ticket_id)){throw 'MAP_LAUNCH_TICKET_NOT_USED'}
    $replacement
  }|ForEach-Object {$context.new=$_}
  $info.new_map_pid=[int]$context.new.id;$info.stdout=$context.new.stdout
  $ready=Invoke-Phase 'ready' {
    param($pw)
    # First stage: the new map's own item_db verdict (A/A2/C) from its logs; second stage: the V2 readiness conditions.
    $freshSlot=Get-MapItemDbSlot -Runtime $runtime -Identity $identity
    $n1Suspend=Test-MapItemDbN1SuspendActive -Runtime $runtime
    $freshCheck=Test-MapItemDbFiles -RathenaRoot $rathenaRoot -Slot $freshSlot -ExePath $mapExe -N1SuspendActive:$n1Suspend
    $nativeRequired=[int]$freshSlot.policy.native_mode_required
    $errMax=if($freshSlot.registration){[int]$freshSlot.registration.itemdb_err_lines}else{0}
    $script:loadState=New-MapItemDbLoadState -Chain $freshCheck.chain -NativeModeRequired $nativeRequired -EffectiveMode $freshCheck.guard.mode -ErrLinesMax $errMax -N1SuspendActive:$n1Suspend
    $stdoutCursor=New-MapLogCursor -Path $context.new.stdout;$stderrCursor=New-MapLogCursor -Path $context.new.stderr
    $probe={
      $o=@(Read-MapLogCursor -Cursor $stdoutCursor);$e=@(Read-MapLogCursor -Cursor $stderrCursor)
      Update-MapItemDbLoad -State $script:loadState -StdoutLines $o -StderrLines $e -Waive $waive
    }
    $result=Wait-MapReady -NewMapId $context.new.id -OldMapId $oldMapId -ExpectedPath $mapExe -LogPath $context.new.stdout -MapPort 5122 -TimeoutMilliseconds $budget -ExpectedCreationTicks $context.new.creation_ticks -Milestones $info.milestones -LoadProbe $probe
    $info.new_item_total=Get-MapItemTotal -Text (Read-MapSharedLog -Path $context.new.stdout)
    # After ready: the launcher's lastlaunch for THIS ticket, then (data deploy only) the bounded DEPLOY promotion (2.6, 3.2).
    $info.promoted=$null
    if($dataPlan){
      $p=Complete-RestartDeployPromotion -Runtime $runtime -RathenaRoot $rathenaRoot -ExePath $mapExe -Identity $identity -TicketId $info.ticket_id -Load $script:loadState -Watch $pw -TimeoutMilliseconds $budget
      $info.promoted=$p.promoted;$info.promotion_code=$p.code;$info.promotion_attempts=$p.attempts;$info.promotion_attempt_times_utc=@($p.times)
    }
    return $result
  }
  $info.char_connected=$ready.char_connected;$info.listening=$ready.listening
  $info.ready=$true;$info.map_port=5122
  $info.stop_request_to_ready_seconds=$watch.Elapsed.TotalSeconds
  $info.ready_utc=[datetime]::UtcNow.ToString('o')
  # An aggregate target overrun is distinct from a failed phase deadline.
  $info.budget_exceeded=($watch.ElapsedMilliseconds -ge $budget)
  # Success only: keep the newest 2 map-server.exe .bak files (this restart's included); a failed restart trims nothing.
  if($info.backup_path){
    try{$info.bak_removed=@(Remove-OldMapBackups -ExePath $mapExe -Keep 2 -Current $info.backup_path)}catch{$info.bak_cleanup_error=$_.Exception.Message}
  }
  if($dataBackupDir){try{Remove-OldRestartDataBackups -Root (Join-Path $runtime 'itemdb-deploy-backup') -KeepRunId $runId}catch{$info.data_backup_cleanup_error=$_.Exception.Message}}
}catch{
  $originalError=$_
  $info.error=$originalError.Exception.Message
  if($Action -eq 'start-map' -and $context.launch_requested){
    # Nothing to restore (the old map was already down). What must not be left behind is a map that never passed item_db:
    # the launcher ends its own refused children; this is the backstop for one it did not (same rule as the restart recovery:
    # only itemdb_ok=true may live, anything else is killed). A qualified map that is merely late stays up.
    $info.recovery='RUNNING'
    try{
      $live=@(Get-CimInstance Win32_Process -Filter "Name='map-server.exe'")
      if($live.Count -gt 1){throw 'RECOVERY_DUPLICATE_MAP'}
      if($live.Count -eq 0){$info.recovery='NO_MAP_RUNNING'}
      else{
        $process=$live[0];$ticks=([datetime]$process.CreationDate).ToUniversalTime().Ticks
        if($process.ProcessId -eq $oldMapId -or (Compare-MapProcessIdentity -Process $process -ExpectedPath $mapExe) -ne 'Same' -or $process.SessionId -ne 0 -or
            $ticks -lt ($context.launch_time.Ticks-[TimeSpan]::TicksPerSecond)){throw 'RECOVERY_MAP_IDENTITY_MISMATCH'}
        $healthy=$false
        try{$entry=@((Get-Content -LiteralPath $statePath -Encoding UTF8 -Raw|ConvertFrom-Json).processes|Where-Object {$_.name -eq 'map' -and $_.id -eq $process.ProcessId});$healthy=($entry.Count -eq 1 -and $entry[0].itemdb_ok -eq $true)}catch{$healthy=$false}
        if($healthy){$info.recovery='MAP_LEFT_RUNNING';$info.new_map_pid=[int]$process.ProcessId}
        else{
          Invoke-Phase 'recovery_kill' {param($pw);Stop-Process -Id $process.ProcessId -Force -ErrorAction Stop;$info.forced_termination=$true}|Out-Null
          Invoke-Phase 'recovery_exit' {
            param($pw)
            Wait-MapCondition -Watch $pw -TimeoutMilliseconds $budget -ErrorCode 'RECOVERY_MAP_DID_NOT_EXIT' -Probe {
              $p=Get-CimInstance Win32_Process -Filter "ProcessId=$($process.ProcessId)"
              if($p -and (Compare-MapProcessIdentity -Process $p -ExpectedPath $mapExe -ExpectedCreationTicks $ticks -Exiting) -eq 'Different'){throw 'RECOVERY_MAP_PID_REUSED'}
              return (-not $p)
            }|Out-Null
          }|Out-Null
          $info.recovery='UNQUALIFIED_MAP_KILLED'
        }
      }
    }catch{$info.recovery='FAILED';$info.recovery_error=$_.Exception.Message}
  }
  if($context.stop_requested -and $Action -ne 'stop-map'){
    $info.recovery='RUNNING'
    try{
      Invoke-Phase 'recovery_signal_settled' {
        param($pw)
        Wait-MapCondition -Watch $pw -TimeoutMilliseconds $budget -ErrorCode 'RECOVERY_SIGNAL_STILL_RUNNING' -Probe {
          foreach($s in $signalTasks){
            if((Get-ScheduledTask -TaskName $s.name -ErrorAction Stop).State -ne 'Ready'){return $false}
          }
          return $true
        }|Out-Null
      }|Out-Null
      $live=@(Get-CimInstance Win32_Process -Filter "Name='map-server.exe'")
      if($live.Count -gt 1){throw 'RECOVERY_DUPLICATE_MAP'}
      if($live.Count -eq 1){
        $process=$live[0]
        if($process.ProcessId -eq $oldMapId){
          if((Compare-MapProcessIdentity -Process $process -ExpectedPath $mapExe -ExpectedCreationTicks $oldTicks -Exiting) -eq 'Different'){throw 'RECOVERY_MAP_PID_REUSED'}
          # Even a failed helper can have delivered SIGINT before its receipt failed.
          # Wait for an in-flight graceful exit before deciding to retain the old PID.
          try{
            Invoke-Phase 'recovery_old_exit' {
              param($pw)
              Wait-MapCondition -Watch $pw -TimeoutMilliseconds $budget -ErrorCode 'RECOVERY_OLD_STILL_RUNNING' -Probe {
                $p=Get-CimInstance Win32_Process -Filter "ProcessId=$oldMapId"
                if($p -and (Compare-MapProcessIdentity -Process $p -ExpectedPath $mapExe -ExpectedCreationTicks $oldTicks -Exiting) -eq 'Different'){throw 'RECOVERY_MAP_PID_REUSED'}
                return (-not $p)
              }|Out-Null
              if(-not $info.milestones.Contains('old_exit')){$info.milestones.old_exit=[datetime]::UtcNow.ToString('o')}
            }|Out-Null
          }catch{
            if($_.Exception.Message -ne 'RECOVERY_OLD_STILL_RUNNING'){throw}
            $info.recovery='OLD_PROCESS_RETAINED'
          }
        }else{
          $ticks=([datetime]$process.CreationDate).ToUniversalTime().Ticks
          if(-not $context.launch_requested -or (Compare-MapProcessIdentity -Process $process -ExpectedPath $mapExe) -ne 'Same' -or $process.SessionId -ne 0 -or
              $ticks -lt ($context.launch_time.Ticks-[TimeSpan]::TicksPerSecond)){throw 'RECOVERY_MAP_IDENTITY_MISMATCH'}
          # Only a map that passed item_db (state.json itemdb_ok=true) may be stopped gracefully; anything else is killed (design 3.2 catch).
          $healthy=$false
          try{$entry=@((Get-Content -LiteralPath $statePath -Encoding UTF8 -Raw|ConvertFrom-Json).processes|Where-Object {$_.name -eq 'map' -and $_.id -eq $process.ProcessId});$healthy=($entry.Count -eq 1 -and $entry[0].itemdb_ok -eq $true)}catch{$healthy=$false}
          if($healthy){Invoke-Phase 'recovery_stop' {param($pw);Request-MapSignal $process|Out-Null}|Out-Null}
          else{
            Invoke-Phase 'recovery_kill' {param($pw);Stop-Process -Id $process.ProcessId -Force -ErrorAction Stop;$info.forced_termination=$true}|Out-Null
          }
          Invoke-Phase 'recovery_exit' {
            param($pw)
            Wait-MapCondition -Watch $pw -TimeoutMilliseconds $budget -ErrorCode 'RECOVERY_MAP_DID_NOT_EXIT' -Probe {
              $p=Get-CimInstance Win32_Process -Filter "ProcessId=$($process.ProcessId)"
              if($p -and (Compare-MapProcessIdentity -Process $p -ExpectedPath $mapExe -ExpectedCreationTicks $ticks -Exiting) -eq 'Different'){throw 'RECOVERY_MAP_PID_REUSED'}
              return (-not $p)
            }|Out-Null
          }|Out-Null
        }
      }
      if($info.recovery -ne 'OLD_PROCESS_RETAINED'){
        Invoke-Phase 'recovery_vacant' {param($pw);Wait-MapVacant $pw}|Out-Null
        Invoke-Phase 'recovery_restore' {
          param($pw)
          if($info.backup_path -and (Test-Path -LiteralPath $info.backup_path)){
            if((Get-FileHash -LiteralPath $info.backup_path -Algorithm SHA256).Hash -ine $oldHash){throw 'RECOVERY_BACKUP_HASH_MISMATCH'}
            $info.restore_pending=$mapExe+'.'+[guid]::NewGuid().ToString('N')+'.restore.pending'
            [IO.File]::Copy($info.backup_path,$info.restore_pending,$false)
            $info.failed_candidate_path=$mapExe+'.'+[guid]::NewGuid().ToString('N')+'.failed'
            [IO.File]::Replace($info.restore_pending,$mapExe,$info.failed_candidate_path)
          }
          if((Get-FileHash -LiteralPath $mapExe -Algorithm SHA256).Hash -ine $oldHash){throw 'RECOVERY_OLD_EXE_HASH_MISMATCH'}
          if($dataPlan){
            # Exe and data go back together; the DEPLOY pending for the failed candidate is retired under the exclusive guard (4.1).
            if($script:dataReplaced){Restore-RestartData -Plan $dataPlan -BackupDir $script:dataBackupDir;$info.data_restored=$true}
            $g=Enter-ItemDbGuardExclusive -Runtime $runtime
            try{
              $pp=Join-Path $runtime 'itemdb-pending.json'
              if([IO.File]::Exists($pp)){
                [IO.File]::Delete($pp)
                Write-MapItemDbAudit -Runtime $runtime -Action 'DEPLOY_PENDING_DELETED' -Data @{run_id=$runId;reason=$originalError.Exception.Message}|Out-Null
                $info.pending_deleted=$true
              }
            }finally{Exit-ItemDbGuard -Handle $g}
          }
        }|Out-Null
        $info.recovery_launch_utc=[datetime]::UtcNow.ToString('o')
        $restored=Invoke-Phase 'recovery_start' {
          param($pw)
          if($overrideId){Write-MapItemDbAudit -Runtime $runtime -Action 'OVERRIDE_RECOVERY_REUSE' -Data @{id=$overrideId;run_id=$runId}|Out-Null}
          $made=Start-GuardedMapTask 'recovery_start'
          Wait-MapCondition -Watch $pw -TimeoutMilliseconds $budget -ErrorCode 'RECOVERY_START_TIMEOUT' -Probe {
            $refusal=Read-RestartLauncherRefusal -Cursor $script:telemetryCursor -RunId $runId
            if($refusal){throw $refusal}
            Get-MapReplacement -StatePath $statePath -ExpectedPath $mapExe -OldMapId $oldMapId -LaunchTime (([datetime]$info.recovery_launch_utc).ToUniversalTime()) -LogsRoot $logs -OldLog $oldLog
          }
        }
        Invoke-Phase 'recovery_ready' {
          param($pw)
          Wait-MapReady -NewMapId $restored.id -OldMapId $oldMapId -ExpectedPath $mapExe -LogPath $restored.stdout -MapPort 5122 -TimeoutMilliseconds $budget -ExpectedCreationTicks $restored.creation_ticks
        }|Out-Null
        $info.recovery='OLD_VERSION_READY';$info.recovery_map_pid=[int]$restored.id;$info.recovery_ready=$true
        $info.recovery_ready_utc=[datetime]::UtcNow.ToString('o')
      }
    }catch{$info.recovery='FAILED';$info.recovery_error=$_.Exception.Message}
  }
  throw $originalError
}finally{
  $info.elapsed_seconds=$watch.Elapsed.TotalSeconds
  if($info.milestones.Contains('old_exit')){
    $until=if($info.recovery_ready_utc){([datetime]$info.recovery_ready_utc).ToUniversalTime()}elseif($info.ready_utc){([datetime]$info.ready_utc).ToUniversalTime()}else{[datetime]::UtcNow}
    $info.offline_seconds=($until-([datetime]$info.milestones.old_exit).ToUniversalTime()).TotalSeconds
    $info.offline_interval_complete=[bool]($info.ready_utc -or $info.recovery_ready_utc)
  }
  try{
    foreach($s in $signalTasks){
      Unregister-ScheduledTask -TaskName $s.name -Confirm:$false -ErrorAction Stop
      if(Test-Path -LiteralPath $s.result){Remove-Item -LiteralPath $s.result}
    }
    foreach($pending in @($staged,$info.restore_pending)){
      if($pending -and (Test-Path -LiteralPath $pending)){Remove-Item -LiteralPath $pending}
    }
    Remove-RestartDataStage -Plan $dataPlan
  }catch{$info.ready=$false;$info.cleanup_error=$_.Exception.Message;throw}finally{
    if($stopGuard){$stopGuard.Dispose()}
    if($lock -or $info.group_lock_pid){
      try{
        $info.receipt_path=$receiptPath
        [IO.File]::WriteAllText($receiptPath,($info|ConvertTo-Json -Depth 8),[Text.UTF8Encoding]::new($false))
      }finally{if($lock){$lock.Dispose()}}
    }
  }
}
$info|ConvertTo-Json -Depth 8
