[CmdletBinding()]
param(
  [Parameter(Mandatory=$true)][ValidateSet('preflight','restart')][string]$Action,
  [string]$ProductionRoot='C:\Users\Administrator\ghost-island-production\ro-stack',
  [ValidatePattern('^[A-Za-z0-9][A-Za-z0-9_.-]*$')][string]$EvidenceName='map-restart',
  [ValidateRange(1,30)][int]$ReadyTimeoutSeconds=30,
  [string]$CandidatePath,
  [ValidatePattern('^[a-fA-F0-9]{64}$')][string]$CandidateSha256
)
$ErrorActionPreference='Stop'
. (Join-Path $PSScriptRoot 'restart-map.lib.ps1')
$runtime=Join-Path $ProductionRoot '.local\ro-stack'
$statePath=Join-Path $runtime 'state.json'
$mapExe=Join-Path $runtime 'rathena\map-server.exe'
$launcher=Join-Path $ProductionRoot 'ops\ro-stack\map-launcher.ps1'
$helper=Join-Path $ProductionRoot 'ops\ro-stack\graceful-console-signal.ps1'
$taskName='GhostIslandRO-CanonicalMap'
$mapPort=5122
$budget=$ReadyTimeoutSeconds*1000
$watch=[Diagnostics.Stopwatch]::new()
$signalTask=$null;$staged=$null;$lock=$null
$receiptPath=Join-Path $runtime ('logs\'+$EvidenceName+'-'+[guid]::NewGuid().ToString('N')+'.json')
$info=[ordered]@{time_taiwan=[DateTimeOffset]::UtcNow.ToOffset([TimeSpan]::FromHours(8)).ToString('o');action=$Action;task=$taskName;forced_termination=$false;secrets_read=$false;ready=$false}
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
  $listeners=@(Get-NetTCPConnection -State Listen -LocalPort $mapPort -ErrorAction SilentlyContinue)
  if(-not $listeners.Count -or @($listeners|Where-Object OwningProcess -ne $oldMapId).Count){throw 'MAP_LISTENER_IDENTITY_MISMATCH'}
  $task=Get-ScheduledTask -TaskName $taskName -ErrorAction Stop
  Assert-MapTask -Task $task -LauncherPath $launcher
  if(-not (Test-Path -LiteralPath $helper)){throw 'GRACEFUL_HELPER_MISSING'}
  $info.old_map_pid=$oldMapId;$info.old_creation_ticks=$oldTicks;$info.native_path=$mapExe
  if($CandidatePath -or $CandidateSha256){
    if(-not $CandidatePath -or -not $CandidateSha256){throw 'CANDIDATE_PATH_AND_HASH_REQUIRED'}
    if((Get-FileHash -LiteralPath $CandidatePath -Algorithm SHA256).Hash -ine $CandidateSha256){throw 'CANDIDATE_HASH_MISMATCH'}
    $info.candidate_sha256=$CandidateSha256
  }
  if($Action -eq 'preflight'){$info|ConvertTo-Json -Depth 5;return}
  if($CandidatePath){
    # Prepare the new exe on the same volume while the old map is online.
    $staged=$mapExe+'.'+[guid]::NewGuid().ToString('N')+'.pending'
    [IO.File]::Copy((Resolve-Path -LiteralPath $CandidatePath).Path,$staged,$false)
    if((Get-FileHash -LiteralPath $staged -Algorithm SHA256).Hash -ine $CandidateSha256){throw 'STAGED_CANDIDATE_HASH_MISMATCH'}
  }
  $signalTask=New-MapSignalTask -HelperPath $helper -TargetPid $oldMapId -ExpectedPath $mapExe -CreationTicks $oldTicks -LogsRoot (Join-Path $runtime 'logs')
  $watch.Start()
  Start-ScheduledTask -TaskName $signalTask.name -ErrorAction Stop
  Wait-MapCondition -Watch $watch -TimeoutMilliseconds $budget -ErrorCode 'GRACEFUL_SIGNAL_TIMEOUT' -Probe {
    if(Test-Path -LiteralPath $signalTask.result){
      $signal=Read-MapSharedLog $signalTask.result|ConvertFrom-Json
      if($signal.status -ne 'GRACEFUL_SIGNAL_SENT' -or $signal.pid -ne $oldMapId -or $signal.creation_ticks -ne $oldTicks){throw 'GRACEFUL_SIGNAL_FAILED'}
      return $true
    }
    return $false
  }|Out-Null
  Wait-MapCondition -Watch $watch -TimeoutMilliseconds $budget -ErrorCode 'MAP_DID_NOT_EXIT_GRACEFULLY' -Probe {
    $process=Get-CimInstance Win32_Process -Filter "ProcessId=$oldMapId"
    if($process -and ($process.ExecutablePath -ine $mapExe -or ([datetime]$process.CreationDate).ToUniversalTime().Ticks -ne $oldTicks)){throw 'OLD_MAP_PID_REUSED'}
    return (-not $process)
  }|Out-Null
  Wait-MapCondition -Watch $watch -TimeoutMilliseconds $budget -ErrorCode 'MAP_PORT_NOT_RELEASED' -Probe {
    return (@(Get-NetTCPConnection -State Listen -LocalPort $mapPort -ErrorAction SilentlyContinue).Count -eq 0)
  }|Out-Null
  # IgnoreNew drops a start while the previous launcher still owns this task.
  Wait-MapCondition -Watch $watch -TimeoutMilliseconds $budget -ErrorCode 'MAP_TASK_READY_TIMEOUT' -Probe {
    $task=Get-ScheduledTask -TaskName $taskName -ErrorAction Stop
    Assert-MapTask -Task $task -LauncherPath $launcher
    return ($task.State -eq 'Ready')
  }|Out-Null
  if(@(Get-CimInstance Win32_Process -Filter "Name='map-server.exe'").Count -or
      @(Get-NetTCPConnection -State Listen -LocalPort $mapPort -ErrorAction SilentlyContinue).Count){throw 'MAP_ALREADY_REPLACED'}
  if($watch.ElapsedMilliseconds -ge $budget){throw 'MAP_RESTART_BUDGET_EXCEEDED'}
  if($staged){[IO.File]::Replace($staged,$mapExe,[NullString]::Value);$staged=$null}
  $launchTime=[datetime]::UtcNow
  Start-ScheduledTask -TaskName $taskName -ErrorAction Stop
  $new=Wait-MapCondition -Watch $watch -TimeoutMilliseconds $budget -ErrorCode 'MAP_START_TIMEOUT' -Probe {
    $current=Get-Content -LiteralPath $statePath -Encoding UTF8 -Raw|ConvertFrom-Json
    $entry=@($current.processes|Where-Object name -eq 'map')
    if($entry.Count -ne 1 -or $entry[0].id -eq $oldMapId){return $false}
    $all=@(Get-CimInstance Win32_Process -Filter "Name='map-server.exe'")
    if($all.Count -gt 1){throw 'DUPLICATE_MAP_PROCESS'}
    if($all.Count -ne 1){return $false}
    $process=$all[0]
    if($process.ProcessId -ne $entry[0].id -or $entry[0].path -ine $mapExe -or $process.ExecutablePath -ine $mapExe -or
        -not $process.CreationDate -or ([datetime]$process.CreationDate).ToUniversalTime() -lt $launchTime){throw 'REPLACEMENT_MAP_IDENTITY_MISMATCH'}
    if(-not $entry[0].stdout -or $entry[0].stdout -eq $maps[0].stdout -or
        [IO.Path]::GetDirectoryName([IO.Path]::GetFullPath($entry[0].stdout)) -ine (Join-Path $runtime 'logs')){throw 'REPLACEMENT_MAP_LOG_NOT_NEW'}
    if(-not (Test-Path -LiteralPath $entry[0].stdout)){return $false}
    if([IO.File]::GetCreationTimeUtc($entry[0].stdout) -lt $launchTime){throw 'REPLACEMENT_MAP_LOG_NOT_NEW'}
    return [pscustomobject]@{id=$entry[0].id;stdout=$entry[0].stdout;creation_ticks=([datetime]$process.CreationDate).ToUniversalTime().Ticks}
  }
  $info.new_map_pid=[int]$new.id;$info.stdout=$new.stdout
  $remaining=$budget-[int]$watch.ElapsedMilliseconds
  if($remaining -le 0){throw 'MAP_RESTART_BUDGET_EXCEEDED'}
  $ready=Wait-MapReady -NewMapId $new.id -OldMapId $oldMapId -ExpectedPath $mapExe -LogPath $new.stdout -MapPort $mapPort -TimeoutMilliseconds $remaining -ExpectedCreationTicks $new.creation_ticks
  if($watch.ElapsedMilliseconds -ge $budget){throw 'MAP_RESTART_BUDGET_EXCEEDED'}
  $info.char_connected=$ready.char_connected;$info.listening=$ready.listening
  $info.ready=$true;$info.stop_request_to_ready_seconds=$watch.Elapsed.TotalSeconds
  $info.map_port=$mapPort
} catch {
  $info.error=$_.Exception.Message
  throw
} finally {
  # Unregistering the one-use task does not terminate its running process.
  try {
    if($signalTask){
      Unregister-ScheduledTask -TaskName $signalTask.name -Confirm:$false -ErrorAction Stop
      if(Test-Path -LiteralPath $signalTask.result){Remove-Item -LiteralPath $signalTask.result}
    }
    if($staged -and (Test-Path -LiteralPath $staged)){Remove-Item -LiteralPath $staged}
  } catch {
    $info.ready=$false;$info.cleanup_error=$_.Exception.Message
    throw
  } finally {
    if($lock){
      try {
        $info.receipt_path=$receiptPath
        [IO.File]::WriteAllText($receiptPath,($info|ConvertTo-Json -Depth 5),[Text.UTF8Encoding]::new($false))
      } finally {$lock.Dispose()}
    }
  }
}
$info|ConvertTo-Json -Depth 5
