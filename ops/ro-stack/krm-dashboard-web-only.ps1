# Shares the canonical gate, lifecycle and file primitives with the manifest entry.
function Read-WebOnlyRemovalEntries($Data, [string]$Production, $Seen, [bool]$Complete) {
  foreach ($file in $Data.removed_files) {
    if (-not $Complete -or -not $V2Transaction) { throw 'REMOVALS_REQUIRE_V2_WEB' }
    $relative = [string]$file.path
    if (-not $Seen.Add($relative)) { throw "DUPLICATE_MANIFEST_PATH:$relative" }
    if ($Seen.Count -gt $manifestPolicy.max_files) { throw 'MANIFEST_FILE_COUNT_OUT_OF_BOUNDS' }
    if ($file.operation -cne 'DELETE' -or $null -ne $file.after_sha256 -or
        [string]$file.before_sha256 -notmatch '^[a-fA-F0-9]{64}$') { throw "MANIFEST_HASH_INVALID:$relative" }
    $target = Assert-WithinRoot -Root $Production -RelativePath $relative
    $preimageHash = ([string]$file.before_sha256).ToUpperInvariant()
    if (Test-Path -LiteralPath $target) {
      if (-not (Test-Path -LiteralPath $target -PathType Leaf) -or
          ($Rollback -and -not ($V2RollbackContinuation -or $V2PayloadRecovery)) -or
          (Get-Sha256 $target) -ne $preimageHash) { throw "CURRENT_HASH_MISMATCH:$relative" }
    } elseif (-not $Rollback) { throw "CURRENT_HASH_MISMATCH:$relative" }
    [pscustomobject]@{ Path=$relative; Source=$null; Target=$target;
      Deleted=$true; CandidateHash='ABSENT'; PreimageHash=$preimageHash; PreimageAbsent=$false }
  }
}
function Assert-WebOnlyOwnership {
  foreach ($ref in $script:webOnlyGate.control_files) {
    if ((Get-Sha256 (Get-KrmBoundedPath $plan.Production $ref.path)) -ine $ref.sha256) { throw 'G95_WEB_CONTROL_CHANGED' }
  }
  $claim=$script:webOnlyGate.executor_claim
  if ($claim.transaction_id -cne $script:webOnlyTransaction -or $claim.pid -le 0) { throw 'G95_WEB_EXECUTOR_CHANGED' }
  if (-not $TestMode) {
    $self=Get-CimInstance Win32_Process -Filter "ProcessId=$PID" -ErrorAction Stop
    if ($self.ParentProcessId -ne $claim.pid) { throw 'G95_WEB_PARENT_CHANGED' }
    $null=Get-Process -Id $claim.pid -ErrorAction Stop
  }
}
function Invoke-WebOnlyGate([string]$Phase) {
  Invoke-KrmNodeJson @((Join-Path $PSScriptRoot 'krm-dashboard-web-gate.mjs'),$plan.Production,$OwnerTaskId,
    $script:webOnlyTransaction,$Phase,$plan.ManifestPath,$plan.ManifestHash) 'G95_WEB_GATE_BLOCKED'
}
function Get-WebOnlyWatchdogState {
  $enabled=if($TestMode){[bool]$script:fixtureWatchdogEnabled}else{[bool](Get-ScheduledTask -TaskName $watchdogName -ErrorAction Stop).Settings.Enabled}
  return @{enabled=$enabled;changed_by_run=[bool]$script:watchdogChanged}
}
function New-WebOnlyPrechange($Before) {
  $missing=@()
  foreach($entry in $plan.Entries){
    $parent=Split-Path -Parent $entry.Target
    while($parent -and $parent -ine $plan.Production -and -not (Test-Path -LiteralPath $parent)){
      $relative=$parent.Substring($plan.Production.Length+1).Replace('\','/')
      $null=Get-KrmBoundedPath $plan.Production $relative;$missing+=$relative;$parent=Split-Path -Parent $parent
    }
  }
  return @{schema_version='g95-web-prechange-v1';transaction_id=$script:webOnlyTransaction;owner_task_id=$OwnerTaskId;
    lease_id=$gate.lease_id;fencing_generation=$gate.fencing_generation;manifest_sha256=$plan.ManifestHash;
    before=$Before;watchdog=(Get-WebOnlyWatchdogState);created_directories=@($missing | Select-Object -Unique)}
}
function Restore-WebOnlyPreimages {
  Assert-WebOnlyOwnership
  if($script:webOnlyPrechangeHash -and (Get-Sha256 (Join-Path $runRoot 'prechange.json')) -ine $script:webOnlyPrechangeHash){throw 'G95_WEB_PRECHANGE_CHANGED'}
  foreach($entry in $plan.Entries){
    $null=Get-KrmBoundedPath $plan.Production $entry.Path
    Assert-KrmNoReparse (Join-Path $runRoot ('backup/'+$entry.Path))
    if(Test-Path -LiteralPath $entry.Target){
      if(-not (Test-Path -LiteralPath $entry.Target -PathType Leaf)){throw 'G95_WEB_RECOVERY_TARGET_NOT_FILE'}
      $current=Get-Sha256 $entry.Target
      if($current -ine $entry.CandidateHash -and ($entry.PreimageAbsent -or $current -ine $entry.PreimageHash)){throw 'G95_WEB_RECOVERY_CURRENT_DRIFT'}
    }elseif(-not $entry.PreimageAbsent -and -not $entry.Deleted){throw 'G95_WEB_RECOVERY_CURRENT_MISSING'}
    if(-not $entry.PreimageAbsent -and (Get-Sha256 (Join-Path $runRoot ('backup/'+$entry.Path))) -ine $entry.PreimageHash){throw 'G95_WEB_BACKUP_CHANGED'}
  }
  Restore-All $plan.Entries $runRoot
  $restored=Test-Preimages $plan.Entries
  if(-not $restored.pass){throw 'G95_WEB_ROLLBACK_PREIMAGE_FAILED'}
  foreach($relative in @($script:webOnlyPrechange.created_directories | Sort-Object Length -Descending)){
    $directory=Get-KrmBoundedPath $plan.Production $relative
    if(Test-Path -LiteralPath $directory){
      if(-not (Test-Path -LiteralPath $directory -PathType Container) -or @(Get-ChildItem -LiteralPath $directory -Force).Count){throw 'G95_WEB_RECOVERY_DIRECTORY_DRIFT'}
      [IO.Directory]::Delete($directory,$false)
    }
  }
  return $restored
}
function Restore-WebOnlyRuntime($Before) {
  Assert-WebOnlyOwnership
  $current=Get-Topology;Assert-Topology $current $Before.NativePids -AllowDashboardDown
  Suspend-WebWatchdog
  $script:watchdogWasEnabled=[bool]$script:webOnlyPrechange.watchdog.enabled;$script:watchdogChanged=$script:watchdogWasEnabled
  if($current.DashboardPid -gt 0){Invoke-DashboardStop $current.DashboardPid}
  Assert-Topology (Get-Topology) $Before.NativePids -AllowDashboardDown
  $preimages=Restore-WebOnlyPreimages
  Assert-WebOnlyOwnership;Invoke-DashboardStart
  $recovered=Get-Topology;Assert-Topology $recovered $Before.NativePids
  if(-not $TestMode -and ($script:krmCallerJobProof.caller_job_member -ne $false -or $script:krmCallerJobProof.caller_end_survival -cne 'PASS' -or $script:krmCallerJobProof.node.pid -ne $recovered.DashboardPid)){throw 'G95_WEB_CALLER_SURVIVAL_UNPROVEN'}
  Assert-WebOnlyOwnership;Resume-WebWatchdog
  $watchdog=Get-WebOnlyWatchdogState
  if($watchdog.enabled -ne [bool]$script:webOnlyPrechange.watchdog.enabled){throw 'G95_WEB_WATCHDOG_RESTORE_FAILED'}
  return @{result='PREIMAGE_RESTORED';preimages=$preimages;topology=$recovered;watchdog=$watchdog;dashboard_caller_job_proof=$script:krmCallerJobProof;restored_paths=@($script:restoredPaths)}
}
function Invoke-WebOnlyDashboard {
  if (($G95Transaction -and $V2Transaction) -or $KrmPhase -or $KrmTransaction -or $KrmWebRecovery -or
      $G108DashboardRecovery -or $G108DashboardReconcile -or $V2DashboardRecovery -or $Precheck -or
      $ReceiptDirectory -or $V2TestRunRoot -or $RecoveryAdmissionSha256 -or $RecoveryTestContextSha256 -or
      @(@($Deploy,$Rollback) | Where-Object {$_}).Count -ne 1 -or ($V2RollbackContinuation -and -not $Rollback) -or
      ($V2PayloadRecovery -and (-not $Rollback -or $V2RollbackContinuation -or $ReceiptPath))) {
    throw 'G95_WEB_INCOMPATIBLE_ARGUMENTS'
  }
  $script:webOnlyTransaction=if($V2Transaction){$V2Transaction}else{$G95Transaction}
  if ($script:webOnlyTransaction -notmatch '^[A-Za-z0-9][A-Za-z0-9_-]{0,79}$' -or -not $OwnerTaskId) { throw 'G95_WEB_IDENTITY_REQUIRED' }
  $plan=Read-Plan
  if($V2Transaction -and $plan.Complete){
    # Keep full-inventory validation, but only stage/write the admitted mutations.
    $plan.Entries=@($plan.Entries | Where-Object {$plan.MutationPaths -ccontains $_.Path})
  }
  Assert-KrmNoReparse $plan.Production
  $phase=if($V2PayloadRecovery){'payload-recovery'}elseif($V2RollbackContinuation){'resume-rollback'}elseif($Rollback){'rollback'}else{'web'}
  # The Node gate validates the owned lease, fence, executor claim and attempt,
  # then writes the one-shot dispatch before any payload or lifecycle mutation.
  $script:webOnlyGate=Invoke-WebOnlyGate $phase
  $gate=$script:webOnlyGate
  if ($gate.eligible -ne $true -or $gate.transaction_id -cne $script:webOnlyTransaction -or
      $gate.owner_task_id -cne $OwnerTaskId -or $gate.admission_manifest_sha256 -ine $plan.ManifestHash -or
      $gate.fencing_generation -lt 1 -or -not $gate.lease_id -or -not $gate.control_files) { throw 'G95_WEB_GATE_IDENTITY_INVALID' }
  $runRoot=[IO.Path]::GetFullPath([string]$gate.run_root)
  $receipts=Get-KrmBoundedPath $plan.Production '.local/ro-stack/dashboard/deploy-receipts'
  if ((Split-Path -Parent $runRoot) -ine $receipts -or (Split-Path -Leaf $runRoot) -notmatch '^manifest-[a-f0-9]{32}$') { throw 'G95_WEB_RUN_ROOT_CHANGED' }
  Assert-KrmNoReparse $runRoot
  $receiptFile=if($V2PayloadRecovery){Get-KrmBoundedPath $plan.Production $gate.payload_recovery.receipt_path}else{Join-Path $runRoot $(if($Rollback){'rollback-receipt.json'}else{'deploy-receipt.json'})}
  if (Test-Path -LiteralPath $receiptFile) { throw 'G95_WEB_RECEIPT_ALREADY_EXISTS' }
  if ($Rollback -and -not $V2PayloadRecovery -and ([IO.Path]::GetFullPath($ReceiptPath) -ine (Join-Path $runRoot 'deploy-receipt.json'))) { throw 'G95_WEB_ROLLBACK_RECEIPT_CHANGED' }
  Assert-WebOnlyOwnership
  $before=Get-Topology;Assert-Topology $before -AllowDashboardDown:($V2RollbackContinuation -or $V2PayloadRecovery)
  $stopped=$false;$failurePhase='STAGING';$script:changedPaths=@();$script:restoredPaths=@()
  $script:webOnlyPrechange=$null;$script:webOnlyPrechangeHash=$null
  try {
    if($V2PayloadRecovery){
      $snapshot=Get-KrmBoundedPath $plan.Production $gate.payload_recovery.prechange.path
      $script:webOnlyPrechange=Read-GovernanceJson $snapshot;$script:webOnlyPrechangeHash=$gate.payload_recovery.prechange.sha256
      $before=$script:webOnlyPrechange.before;$failurePhase='PAYLOAD_RECOVERY'
      $recovered=Restore-WebOnlyRuntime $before
      $record=@{result='PREIMAGE_RESTORED';transaction_id=$script:webOnlyTransaction;owner_task_id=$OwnerTaskId;lease_id=$gate.lease_id;fencing_generation=$gate.fencing_generation;
        manifest_sha256=$plan.ManifestHash;recovery=$recovered;payload_recovery=$gate.payload_recovery;directory_fsync=$null}
      Write-KrmDurableRecord $receiptFile $record;return $record
    }
    if ($Deploy) {
      if (Test-Path -LiteralPath $runRoot) { throw 'G95_WEB_PRIOR_RUN_ROOT' }
      New-Item -ItemType Directory -Path $runRoot | Out-Null
      Copy-Validated $plan.ManifestPath (Join-Path $runRoot 'manifest.json') $plan.ManifestHash
      foreach($entry in $plan.Entries){
        Assert-WebOnlyOwnership;Assert-KrmEntryPreimage $entry
        if(-not $entry.Deleted){Copy-Validated $entry.Source (Join-Path $runRoot ('staged/'+$entry.Path)) $entry.CandidateHash}
        if(-not $entry.PreimageAbsent){Copy-Validated $entry.Target (Join-Path $runRoot ('backup/'+$entry.Path)) $entry.PreimageHash}
      }
      $script:webOnlyPrechange=New-WebOnlyPrechange $before
      Write-KrmDurableRecord (Join-Path $runRoot 'prechange.json') $script:webOnlyPrechange
      $script:webOnlyPrechangeHash=Get-Sha256 (Join-Path $runRoot 'prechange.json')
    } else {
      if(Test-Path -LiteralPath (Join-Path $runRoot 'prechange.json')){$script:webOnlyPrechange=Read-GovernanceJson (Join-Path $runRoot 'prechange.json');$script:webOnlyPrechangeHash=Get-Sha256 (Join-Path $runRoot 'prechange.json')}
      $old=Read-GovernanceJson $ReceiptPath
      if($old.result -cne 'CANDIDATE_ACTIVE' -or $old.transaction_id -cne $script:webOnlyTransaction -or
        $old.lease_id -cne $gate.lease_id -or $old.fencing_generation -ne $gate.fencing_generation -or
        $old.manifest_sha256 -ine $plan.ManifestHash){throw 'G95_WEB_ROLLBACK_IDENTITY_CHANGED'}
      foreach($entry in $plan.Entries){
        if(-not $entry.PreimageAbsent -and (Get-Sha256 (Join-Path $runRoot ('backup/'+$entry.Path))) -ine $entry.PreimageHash){throw 'G95_WEB_BACKUP_CHANGED'}
        if(-not $V2RollbackContinuation){
          if($entry.Deleted){if(Test-Path -LiteralPath $entry.Target){throw 'G95_WEB_ROLLBACK_CURRENT_CHANGED'}}
          elseif((Get-Sha256 $entry.Target) -ine $entry.CandidateHash){throw 'G95_WEB_ROLLBACK_CURRENT_CHANGED'}
        }
      }
    }
    $failurePhase='DASHBOARD_STOP';Assert-WebOnlyOwnership;Suspend-WebWatchdog
    $stopped=$true;if($before.DashboardPid -gt 0){Invoke-DashboardStop $before.DashboardPid}
    Assert-Topology (Get-Topology) $before.NativePids -AllowDashboardDown
    $failurePhase='FILE_REPLACEMENT'
    if($Rollback){
      $null=Restore-WebOnlyPreimages
      $script:changedPaths=@($plan.Entries | ForEach-Object {$_.Path})
    }else{
      $index=0
      foreach($entry in $plan.Entries){
        Assert-WebOnlyOwnership;Assert-KrmEntryPreimage $entry
        $staged=Join-Path $runRoot ('staged/'+$entry.Path)
        if($entry.Deleted){
          Remove-Item -LiteralPath $entry.Target -Force
          if(Test-Path -LiteralPath $entry.Target){throw 'G95_WEB_DELETED_CHANGED'}
        }else{
          if((Get-Sha256 $staged) -ine $entry.CandidateHash){throw 'G95_WEB_STAGED_CHANGED'}
          if($entry.PreimageAbsent){Place-NewFileAtomic $staged $entry.Target}else{Replace-FileAtomic $staged $entry.Target}
          if((Get-Sha256 $entry.Target) -ine $entry.CandidateHash){throw 'G95_WEB_DEPLOYED_CHANGED'}
        }
        $script:changedPaths+=$entry.Path;$index++
        if($SimulateFailureAfter -eq $index){throw 'SIMULATED_MID_DEPLOY_FAILURE'}
      }
    }
    $failurePhase='DASHBOARD_START';Assert-WebOnlyOwnership;Invoke-DashboardStart
    $after=Get-Topology;Assert-Topology $after $before.NativePids
    if($after.DashboardPid -eq $before.DashboardPid){throw 'DASHBOARD_PID_UNCHANGED'}
    if(-not $TestMode -and ($script:krmCallerJobProof.caller_job_member -ne $false -or
      $script:krmCallerJobProof.caller_end_survival -cne 'PASS' -or $script:krmCallerJobProof.node.pid -ne $after.DashboardPid)){throw 'G95_WEB_CALLER_SURVIVAL_UNPROVEN'}
    Assert-WebOnlyOwnership;Resume-WebWatchdog
    $failurePhase='RECEIPT_PUBLICATION'
    if($Deploy){foreach($entry in $plan.Entries){if($entry.Deleted){
      Assert-KrmNoReparse $entry.Target
      if(Test-Path -LiteralPath $entry.Target){throw 'G95_WEB_DELETED_CHANGED'}
    }}}
    $record=[ordered]@{timestamp=[DateTimeOffset]::UtcNow.ToString('o');mode=$(if($Rollback){'ROLLBACK'}else{'DEPLOY'});
      result=$(if($Rollback){'PREIMAGE_RESTORED'}else{'CANDIDATE_ACTIVE'});final_state=$(if($Rollback){'ORIGINAL_PREIMAGE'}else{'CANDIDATE_ACTIVE'});
      transaction_id=$script:webOnlyTransaction;owner_task_id=$OwnerTaskId;lease_id=$gate.lease_id;fencing_generation=$gate.fencing_generation;
      manifest_sha256=$plan.ManifestHash;candidate_commit=$plan.Commit;candidate_root=$plan.Candidate;production_root=$plan.Production;
      web_git_sha=$gate.web_git_sha;native_git_sha=$gate.native_git_sha;test_mode=[bool]$TestMode;
      dashboard_pid_before=$before.DashboardPid;dashboard_pid_after=$after.DashboardPid;dashboard_caller_job_proof=$script:krmCallerJobProof;
      native_pids_before=$before.NativePids;native_pids_after=$after.NativePids;listener_counts_before=$before.Counts;listener_counts_after=$after.Counts;
      directory_fsync=$null;
      health_before=$before.Health;health_after=$after.Health;rollback_performed=[bool]$Rollback;files_changed=$script:changedPaths;
      files=@($plan.Entries | ForEach-Object {[ordered]@{path=$_.Path;candidate_sha256=$(if($_.Deleted){$null}else{$_.CandidateHash});production_preimage_sha256=$_.PreimageHash}})}
    if($gate.rollback_continuation){$record['rollback_continuation']=$gate.rollback_continuation}
    Write-KrmDurableRecord $receiptFile $record
    return $record
  }catch{
    $original=$_;$recovery=@{result='NOT_STARTED';phase=$failurePhase}
    if($Deploy -and $failurePhase -in @('FILE_REPLACEMENT','DASHBOARD_START','RECEIPT_PUBLICATION') -and -not (Test-Path -LiteralPath $receiptFile)){
      try{
        $recovery=Restore-WebOnlyRuntime $before
      }catch{$recovery.result='FAILED';$recovery.error=$_.Exception.Message;$original.Exception.Data['rollback_error']=$_.Exception.Message}
    }
    $observed=$null;$watchdog=$null
    try{$observed=Get-Topology;$stopped=$observed.DashboardPid -le 0}catch{$stopped=$null}
    try{$watchdog=Get-WebOnlyWatchdogState}catch{}
    # The original dispatch failed even when its owned rollback restored health.
    # Keep its immutable evidence; never replay the product payload.
    try{if((Test-Path -LiteralPath $runRoot) -and -not (Test-Path -LiteralPath $receiptFile)){Write-KrmDurableRecord -Path (Join-Path $runRoot ('failure-'+[guid]::NewGuid().ToString('N')+'.json')) -Value @{result='STOP_RECOVER';transaction_id=$script:webOnlyTransaction;owner_task_id=$OwnerTaskId;lease_id=$gate.lease_id;fencing_generation=$gate.fencing_generation;
        manifest_sha256=$plan.ManifestHash;phase=$failurePhase;error=$original.Exception.Message;dashboard_stopped=$stopped;directory_fsync=$null;
        native_pids_before=$before.NativePids;dashboard_pid_before=$before.DashboardPid;runtime_observed=$observed;watchdog=$watchdog;rollback=$recovery;dashboard_caller_job_proof=$script:krmCallerJobProof}}}
    catch{$original.Exception.Data['evidence_write_error']=$_.Exception.Message}
    throw $original
  }
}
