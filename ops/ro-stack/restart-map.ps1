[CmdletBinding()]
param(
  [Parameter(Mandatory=$true)][ValidateSet('preflight','restart')][string]$Action,
  [string]$ProductionRoot='C:\Users\Administrator\ghost-island-production\ro-stack',
  [ValidatePattern('^[A-Za-z0-9][A-Za-z0-9_.-]*$')][string]$EvidenceName='map-restart',
  [ValidateRange(1,30)][int]$ReadyTimeoutSeconds=30,
  [string]$CandidatePath,
  [ValidatePattern('^[a-fA-F0-9]{64}$')][string]$CandidateSha256,
  [string]$CandidateConfManifest
)
$ErrorActionPreference='Stop'
. (Join-Path $PSScriptRoot 'restart-map.lib.ps1')
$runtime=Join-Path $ProductionRoot '.local\ro-stack'
$statePath=Join-Path $runtime 'state.json'
$mapExe=Join-Path $runtime 'rathena\map-server.exe'
$launcher=Join-Path $ProductionRoot 'ops\ro-stack\map-launcher.ps1'
$helper=Join-Path $ProductionRoot 'ops\ro-stack\graceful-console-signal.ps1'
$logs=Join-Path $runtime 'logs'
$taskName='GhostIslandRO-CanonicalMap'
$budget=$ReadyTimeoutSeconds*1000
$watch=[Diagnostics.Stopwatch]::new()
$signalTasks=[Collections.Generic.List[object]]::new()
$staged=$null;$lock=$null
$confFiles=[Collections.Generic.List[object]]::new()
if($CandidateConfManifest){. (Join-Path $PSScriptRoot 'restart-map-conf.lib.ps1')}
$context=@{stop_requested=$false;launch_requested=$false;launch_time=[datetime]::MinValue}
$receiptPath=Join-Path $logs ($EvidenceName+'-'+[guid]::NewGuid().ToString('N')+'.json')
$info=[ordered]@{time_taiwan=[DateTimeOffset]::UtcNow.ToOffset([TimeSpan]::FromHours(8)).ToString('o');action=$Action;task=$taskName;forced_termination=$false;secrets_read=$false;ready=$false;budget_exceeded=$false;phases=[ordered]@{};milestones=[ordered]@{};recovery='NOT_NEEDED'}
function Invoke-Phase([string]$Name,[scriptblock]$Body){Invoke-MapPhase -Name $Name -Receipt $info -TimeoutMilliseconds $budget -Body $Body}
function Request-MapSignal($Process,[switch]$ProbeOnly){
  $task=Get-ScheduledTask -TaskName $taskName -ErrorAction Stop
  Assert-MapTask -Task $task -LauncherPath $launcher
  $signalTask=New-MapSignalTask -HelperPath $helper -TargetPid $Process.ProcessId -ExpectedPath $mapExe -CreationTicks (([datetime]$Process.CreationDate).ToUniversalTime().Ticks) -LogsRoot $logs -Principal $task.Principal -ProbeOnly:$ProbeOnly -DeadlineUtcTicks ([datetime]::UtcNow.AddMilliseconds($budget).Ticks)
  $signalTasks.Add($signalTask)
  Start-ScheduledTask -TaskName $signalTask.name -ErrorAction Stop
  Wait-MapSignalResult -SignalTask $signalTask -TargetPid $Process.ProcessId -CreationTicks (([datetime]$Process.CreationDate).ToUniversalTime().Ticks) -ProbeOnly:$ProbeOnly -Watch ([Diagnostics.Stopwatch]::StartNew()) -TimeoutMilliseconds $budget
}
function Wait-MapVacant([Diagnostics.Stopwatch]$PhaseWatch){
  Wait-MapCondition -Watch $PhaseWatch -TimeoutMilliseconds $budget -ErrorCode 'MAP_RECOVERY_VACANCY_TIMEOUT' -Probe {
    $task=Get-ScheduledTask -TaskName $taskName -ErrorAction Stop
    Assert-MapTask -Task $task -LauncherPath $launcher
    return ($task.State -eq 'Ready' -and
      @(Get-CimInstance Win32_Process -Filter "Name='map-server.exe'").Count -eq 0 -and
      @(Get-MapTcpConnection -State Listen -LocalPort 5122).Count -eq 0)
  }|Out-Null
}
try {
  if($Action -eq 'restart'){$lock=[IO.File]::Open((Join-Path $runtime 'lifecycle.lock'),'OpenOrCreate','ReadWrite','None')}
  $state=Get-Content -LiteralPath $statePath -Encoding UTF8 -Raw|ConvertFrom-Json
  $maps=@($state.processes|Where-Object name -eq 'map')
  $live=@(Get-CimInstance Win32_Process -Filter "Name='map-server.exe'")
  if($maps.Count -ne 1 -or $live.Count -ne 1 -or $maps[0].path -ine $mapExe -or
      $live[0].ProcessId -ne $maps[0].id -or $live[0].ExecutablePath -ine $mapExe){throw 'MAP_IDENTITY_MISMATCH'}
  $old=$live[0]
  if($old.SessionId -ne 0 -or -not $old.CreationDate){throw 'MAP_SESSION_OR_GENERATION_MISSING'}
  $oldTicks=([datetime]$old.CreationDate).ToUniversalTime().Ticks
  $oldMapId=[int]$old.ProcessId
  $listeners=@(Get-MapTcpConnection -State Listen -LocalPort 5122)
  if(-not $listeners.Count -or @($listeners|Where-Object OwningProcess -ne $oldMapId).Count){throw 'MAP_LISTENER_IDENTITY_MISMATCH'}
  Assert-MapTask -Task (Get-ScheduledTask -TaskName $taskName -ErrorAction Stop) -LauncherPath $launcher
  if(-not (Test-Path -LiteralPath $helper)){throw 'GRACEFUL_HELPER_MISSING'}
  $info.old_map_pid=$oldMapId;$info.old_creation_ticks=$oldTicks;$info.native_path=$mapExe
  # Pre-restart item_db total from the running map's log; the replacement must load exactly the same number.
  $info.old_item_total=Get-MapItemTotal -Text (Read-MapSharedLog -Path $maps[0].stdout)
  if($null -eq $info.old_item_total){throw 'OLD_MAP_ITEM_TOTAL_UNAVAILABLE'}
  $oldHash=(Get-FileHash -LiteralPath $mapExe -Algorithm SHA256).Hash
  $info.old_sha256=$oldHash
  if($CandidatePath -or $CandidateSha256){
    if(-not $CandidatePath -or -not $CandidateSha256){throw 'CANDIDATE_PATH_AND_HASH_REQUIRED'}
    if((Get-FileHash -LiteralPath $CandidatePath -Algorithm SHA256).Hash -ine $CandidateSha256){throw 'CANDIDATE_HASH_MISMATCH'}
    $info.candidate_sha256=$CandidateSha256
  }
  if($CandidateConfManifest){
    $info.conf_files=$confFiles
    Initialize-MapConfFiles -ManifestPath $CandidateConfManifest -ProductionRoot $ProductionRoot -Files $confFiles
  }
  if($Action -eq 'preflight'){$info|ConvertTo-Json -Depth 8;return}
  if($CandidatePath){
    $staged=$mapExe+'.'+[guid]::NewGuid().ToString('N')+'.pending'
    [IO.File]::Copy((Resolve-Path -LiteralPath $CandidatePath).Path,$staged,$false)
    if((Get-FileHash -LiteralPath $staged -Algorithm SHA256).Hash -ine $CandidateSha256){throw 'STAGED_CANDIDATE_HASH_MISMATCH'}
  }
  if($CandidateConfManifest){
    if($staged){$info.backup_path=$mapExe+'.'+[guid]::NewGuid().ToString('N')+'.bak'}
    $info.receipt_path=$receiptPath
    # Publish the whole recovery plan before stopping or changing any target.
    Write-MapConfReceipt -Path $receiptPath -Receipt $info
  }
  # Real AttachConsole/isolation probe under the existing task identity/session 0.
  $info.console_probe=Invoke-Phase 'console_probe' {param($pw);Request-MapSignal $old -ProbeOnly}
  $watch.Start()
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
      Assert-MapTask -Task $task -LauncherPath $launcher
      return ($task.State -eq 'Ready')
    }|Out-Null
    $info.milestones.task_ready=[datetime]::UtcNow.ToString('o')
  }|Out-Null
  Invoke-Phase 'replace' {
    param($pw)
    Wait-MapVacant $pw
    if((Get-FileHash -LiteralPath $mapExe -Algorithm SHA256).Hash -ine $oldHash){throw 'OLD_EXE_CHANGED'}
    if($staged){
      if((Get-FileHash -LiteralPath $staged -Algorithm SHA256).Hash -ine $CandidateSha256){throw 'STAGED_CANDIDATE_HASH_MISMATCH'}
      if(-not $CandidateConfManifest){$info.backup_path=$mapExe+'.'+[guid]::NewGuid().ToString('N')+'.bak'}
      [IO.File]::Replace($staged,$mapExe,$info.backup_path)
      # File.Replace keeps the old exe's own timestamps; stamp retirement time so the newest-2 retention can order backups.
      [IO.File]::SetLastWriteTimeUtc($info.backup_path,[datetime]::UtcNow)
      $info.milestones.replaced=[datetime]::UtcNow.ToString('o')
    }
    if($CandidateConfManifest){Replace-MapConfFiles -Files $confFiles}
  }|Out-Null
  $staged=$null
  Invoke-Phase 'start' {
    param($pw)
    $context.launch_time=[datetime]::UtcNow;$context.launch_requested=$true
    Start-ScheduledTask -TaskName $taskName -ErrorAction Stop
    $info.milestones.new_started=[datetime]::UtcNow.ToString('o')
    Wait-MapCondition -Watch $pw -TimeoutMilliseconds $budget -ErrorCode 'MAP_START_TIMEOUT' -Probe {
      Get-MapReplacement -StatePath $statePath -ExpectedPath $mapExe -OldMapId $oldMapId -LaunchTime $context.launch_time -LogsRoot $logs -OldLog $maps[0].stdout
    }
  }|ForEach-Object {$context.new=$_}
  $info.new_map_pid=[int]$context.new.id;$info.stdout=$context.new.stdout
  $ready=Invoke-Phase 'ready' {
    param($pw)
    Wait-MapReady -NewMapId $context.new.id -OldMapId $oldMapId -ExpectedPath $mapExe -LogPath $context.new.stdout -MapPort 5122 -TimeoutMilliseconds $budget -ExpectedCreationTicks $context.new.creation_ticks -Milestones $info.milestones
    $info.new_item_total=Get-MapItemTotal -Text (Read-MapSharedLog -Path $context.new.stdout)
    # A mismatch fails the ready phase, so recovery restores the old exe and the deploy swaps its file back.
    if($info.new_item_total -ne $info.old_item_total){throw ('MAP_ITEM_TOTAL_MISMATCH:old={0};new={1}' -f $info.old_item_total,$info.new_item_total)}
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
}catch{
  $originalError=$_
  $info.error=$originalError.Exception.Message
  if($context.stop_requested){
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
          Invoke-Phase 'recovery_stop' {param($pw);Request-MapSignal $process|Out-Null}|Out-Null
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
          $confRestoreError=$null
          if($CandidateConfManifest){try{Restore-MapConfFiles -Files $confFiles}catch{$confRestoreError=$_}}
          if($info.backup_path -and (Test-Path -LiteralPath $info.backup_path)){
            if((Get-FileHash -LiteralPath $info.backup_path -Algorithm SHA256).Hash -ine $oldHash){throw 'RECOVERY_BACKUP_HASH_MISMATCH'}
            $info.restore_pending=$mapExe+'.'+[guid]::NewGuid().ToString('N')+'.restore.pending'
            [IO.File]::Copy($info.backup_path,$info.restore_pending,$false)
            $info.failed_candidate_path=$mapExe+'.'+[guid]::NewGuid().ToString('N')+'.failed'
            [IO.File]::Replace($info.restore_pending,$mapExe,$info.failed_candidate_path)
          }
          if((Get-FileHash -LiteralPath $mapExe -Algorithm SHA256).Hash -ine $oldHash){throw 'RECOVERY_OLD_EXE_HASH_MISMATCH'}
          if($confRestoreError){throw $confRestoreError}
        }|Out-Null
        $info.recovery_launch_utc=[datetime]::UtcNow.ToString('o')
        $restored=Invoke-Phase 'recovery_start' {
          param($pw)
          Start-ScheduledTask -TaskName $taskName -ErrorAction Stop
          Wait-MapCondition -Watch $pw -TimeoutMilliseconds $budget -ErrorCode 'RECOVERY_START_TIMEOUT' -Probe {
            Get-MapReplacement -StatePath $statePath -ExpectedPath $mapExe -OldMapId $oldMapId -LaunchTime (([datetime]$info.recovery_launch_utc).ToUniversalTime()) -LogsRoot $logs -OldLog $maps[0].stdout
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
    $confCleanupError=$null
    if($CandidateConfManifest){try{Clear-MapConfPending -Files $confFiles}catch{$confCleanupError=$_}}
    foreach($pending in @($staged,$info.restore_pending)){
      if($pending -and (Test-Path -LiteralPath $pending)){Remove-Item -LiteralPath $pending}
    }
    if($confCleanupError){throw $confCleanupError}
  }catch{$info.ready=$false;$info.cleanup_error=$_.Exception.Message;throw}finally{
    if($lock){
      try{
        $info.receipt_path=$receiptPath
        if($CandidateConfManifest){Write-MapConfReceipt -Path $receiptPath -Receipt $info}else{
          [IO.File]::WriteAllText($receiptPath,($info|ConvertTo-Json -Depth 8),[Text.UTF8Encoding]::new($false))
        }
      }finally{$lock.Dispose()}
    }
  }
}
$info|ConvertTo-Json -Depth 8
