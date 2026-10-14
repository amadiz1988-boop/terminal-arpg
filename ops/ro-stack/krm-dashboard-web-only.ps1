# Shares the canonical gate, lifecycle and file primitives with the manifest entry.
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
function Invoke-WebOnlyDashboard {
  if (($G95Transaction -and $V2Transaction) -or $KrmPhase -or $KrmTransaction -or $KrmWebRecovery -or
      $G108DashboardRecovery -or $G108DashboardReconcile -or $V2DashboardRecovery -or $Precheck -or
      $ReceiptDirectory -or $V2TestRunRoot -or $RecoveryAdmissionSha256 -or $RecoveryTestContextSha256 -or
      @(@($Deploy,$Rollback) | Where-Object {$_}).Count -ne 1 -or ($V2RollbackContinuation -and -not $Rollback)) {
    throw 'G95_WEB_INCOMPATIBLE_ARGUMENTS'
  }
  $script:webOnlyTransaction=if($V2Transaction){$V2Transaction}else{$G95Transaction}
  if ($script:webOnlyTransaction -notmatch '^[A-Za-z0-9][A-Za-z0-9_-]{0,79}$' -or -not $OwnerTaskId) { throw 'G95_WEB_IDENTITY_REQUIRED' }
  $plan=Read-Plan
  Assert-KrmNoReparse $plan.Production
  $phase=if($V2RollbackContinuation){'resume-rollback'}elseif($Rollback){'rollback'}else{'web'}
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
  $receiptFile=Join-Path $runRoot $(if($Rollback){'rollback-receipt.json'}else{'deploy-receipt.json'})
  if (Test-Path -LiteralPath $receiptFile) { throw 'G95_WEB_RECEIPT_ALREADY_EXISTS' }
  if ($Rollback -and ([IO.Path]::GetFullPath($ReceiptPath) -ine (Join-Path $runRoot 'deploy-receipt.json'))) { throw 'G95_WEB_ROLLBACK_RECEIPT_CHANGED' }
  Assert-WebOnlyOwnership
  $before=Get-Topology;Assert-Topology $before -AllowDashboardDown:$V2RollbackContinuation
  $stopped=$false;$failurePhase='STAGING';$script:changedPaths=@();$script:restoredPaths=@()
  try {
    if ($Deploy) {
      if (Test-Path -LiteralPath $runRoot) { throw 'G95_WEB_PRIOR_RUN_ROOT' }
      New-Item -ItemType Directory -Path $runRoot | Out-Null
      Copy-Validated $plan.ManifestPath (Join-Path $runRoot 'manifest.json') $plan.ManifestHash
      foreach($entry in $plan.Entries){
        Assert-WebOnlyOwnership;Assert-KrmEntryPreimage $entry
        Copy-Validated $entry.Source (Join-Path $runRoot ('staged/'+$entry.Path)) $entry.CandidateHash
        if(-not $entry.PreimageAbsent){Copy-Validated $entry.Target (Join-Path $runRoot ('backup/'+$entry.Path)) $entry.PreimageHash}
      }
    } else {
      $old=Read-GovernanceJson $ReceiptPath
      if($old.result -cne 'CANDIDATE_ACTIVE' -or $old.transaction_id -cne $script:webOnlyTransaction -or
        $old.lease_id -cne $gate.lease_id -or $old.fencing_generation -ne $gate.fencing_generation -or
        $old.manifest_sha256 -ine $plan.ManifestHash){throw 'G95_WEB_ROLLBACK_IDENTITY_CHANGED'}
      foreach($entry in $plan.Entries){
        if(-not $entry.PreimageAbsent -and (Get-Sha256 (Join-Path $runRoot ('backup/'+$entry.Path))) -ine $entry.PreimageHash){throw 'G95_WEB_BACKUP_CHANGED'}
        if(-not $V2RollbackContinuation -and (Get-Sha256 $entry.Target) -ine $entry.CandidateHash){throw 'G95_WEB_ROLLBACK_CURRENT_CHANGED'}
      }
    }
    $failurePhase='DASHBOARD_STOP';Assert-WebOnlyOwnership;Suspend-WebWatchdog
    $stopped=$true;if($before.DashboardPid -gt 0){Invoke-DashboardStop $before.DashboardPid}
    Assert-Topology (Get-Topology) $before.NativePids -AllowDashboardDown
    $failurePhase='FILE_REPLACEMENT'
    if($Rollback){
      Assert-WebOnlyOwnership;Restore-All $plan.Entries $runRoot
      if(-not (Test-Preimages $plan.Entries).pass){throw 'G95_WEB_ROLLBACK_PREIMAGE_FAILED'}
      $script:changedPaths=@($plan.Entries | ForEach-Object {$_.Path})
    }else{
      $index=0
      foreach($entry in $plan.Entries){
        Assert-WebOnlyOwnership;Assert-KrmEntryPreimage $entry
        $staged=Join-Path $runRoot ('staged/'+$entry.Path)
        if((Get-Sha256 $staged) -ine $entry.CandidateHash){throw 'G95_WEB_STAGED_CHANGED'}
        if($entry.PreimageAbsent){Place-NewFileAtomic $staged $entry.Target}else{Replace-FileAtomic $staged $entry.Target}
        if((Get-Sha256 $entry.Target) -ine $entry.CandidateHash){throw 'G95_WEB_DEPLOYED_CHANGED'}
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
    $record=[ordered]@{timestamp=[DateTimeOffset]::UtcNow.ToString('o');mode=$(if($Rollback){'ROLLBACK'}else{'DEPLOY'});
      result=$(if($Rollback){'PREIMAGE_RESTORED'}else{'CANDIDATE_ACTIVE'});final_state=$(if($Rollback){'ORIGINAL_PREIMAGE'}else{'CANDIDATE_ACTIVE'});
      transaction_id=$script:webOnlyTransaction;owner_task_id=$OwnerTaskId;lease_id=$gate.lease_id;fencing_generation=$gate.fencing_generation;
      manifest_sha256=$plan.ManifestHash;candidate_commit=$plan.Commit;candidate_root=$plan.Candidate;production_root=$plan.Production;
      web_git_sha=$gate.web_git_sha;native_git_sha=$gate.native_git_sha;test_mode=[bool]$TestMode;
      dashboard_pid_before=$before.DashboardPid;dashboard_pid_after=$after.DashboardPid;dashboard_caller_job_proof=$script:krmCallerJobProof;
      native_pids_before=$before.NativePids;native_pids_after=$after.NativePids;listener_counts_before=$before.Counts;listener_counts_after=$after.Counts;
      directory_fsync='UNAVAILABLE_WIN32';
      health_before=$before.Health;health_after=$after.Health;rollback_performed=[bool]$Rollback;files_changed=$script:changedPaths;
      files=@($plan.Entries | ForEach-Object {[ordered]@{path=$_.Path;candidate_sha256=$_.CandidateHash;production_preimage_sha256=$_.PreimageHash}})}
    if($gate.rollback_continuation){$record['rollback_continuation']=$gate.rollback_continuation}
    Write-KrmDurableRecord $receiptFile $record
    return $record
  }catch{
    $original=$_
    # Retain the owned attempt for explicit recovery; never dispatch a second attempt.
    try{if(Test-Path -LiteralPath $runRoot){Write-KrmDurableRecord (Join-Path $runRoot ('failure-'+[guid]::NewGuid().ToString('N')+'.json'))
      @{result='STOP_RECOVER';transaction_id=$script:webOnlyTransaction;phase=$failurePhase;error=$original.Exception.Message;dashboard_stopped=$stopped;directory_fsync='UNAVAILABLE_WIN32'}}}
    catch{$original.Exception.Data['evidence_write_error']=$_.Exception.Message}
    throw $original
  }
}
