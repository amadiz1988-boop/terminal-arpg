# Dot-sourced by deployment and the canonical read-only reconciliation observer. Admission is always
# obtained from the transaction executor, including in isolated TestMode runs.
function Assert-KrmNoReparse([string]$Path) {
  $part = [IO.Path]::GetFullPath($Path)
  while ($part) {
    $item = Get-Item -LiteralPath $part -Force -ErrorAction SilentlyContinue
    if ($item -and ($item.Attributes -band [IO.FileAttributes]::ReparsePoint)) {
      throw "KRM_REPARSE_POINT_FORBIDDEN:$Path"
    }
    $parent = Split-Path -Parent $part
    if ($parent -eq $part) { break }
    $part = $parent
  }
}

function Get-KrmBoundedPath([string]$Root, [string]$Relative) {
  if (-not $Relative -or $Relative.Contains('\') -or $Relative.Contains(':') -or
      $Relative.StartsWith('/') -or $Relative -match '[\x00-\x1f<>"|?*]') {
    throw "KRM_INVALID_PATH:$Relative"
  }
  foreach ($segment in $Relative.Split('/')) {
    if (-not $segment -or $segment -in @('.', '..') -or $segment -match '[. ]$' -or
        $segment -match '^(?i:CON|PRN|AUX|NUL|COM[1-9]|LPT[1-9])(?:\.|$)') {
      throw "KRM_INVALID_PATH:$Relative"
    }
  }
  $full = [IO.Path]::GetFullPath((Join-Path $Root $Relative))
  if (-not $full.StartsWith(($Root.TrimEnd('\') + '\'), [StringComparison]::OrdinalIgnoreCase)) {
    throw "KRM_PATH_ESCAPES_ROOT:$Relative"
  }
  Assert-KrmNoReparse $full
  return $full
}

function Write-KrmDurableRecord([string]$Path, $Value) {
  if ($script:oldStartRequired) { $Value['reauth_old_start_gate']=$script:oldStartDrain }; if($V2Transaction -ceq 'G145_APP_ICON_F35_20261010'){$Value['reauth_exited_nodes']=@($script:reauthExitedNodes)}
  Assert-KrmNoReparse $Path
  Write-Receipt -Path $Path -Value $Value
  # CreateNew gives no-overwrite semantics; force the record to disk before any
  # lifecycle change. A partial record also blocks replay and requires recovery.
  $stream = [IO.File]::Open($Path, [IO.FileMode]::Open, [IO.FileAccess]::Write, [IO.FileShare]::Read)
  try { $stream.Flush($true) } finally { $stream.Dispose() }
}

function Assert-KrmEntryPreimage($Entry) {
  Assert-KrmNoReparse $Entry.Target
  if ($Entry.PreimageAbsent) {
    if (Test-Path -LiteralPath $Entry.Target) { throw "KRM_PREIMAGE_MISMATCH:$($Entry.Path)" }
  } elseif (-not (Test-Path -LiteralPath $Entry.Target -PathType Leaf) -or
      (Get-Sha256 $Entry.Target) -ne $Entry.PreimageHash) {
    throw "KRM_PREIMAGE_MISMATCH:$($Entry.Path)"
  }
}

function Get-KrmRealPath([string]$Path) {
  # GetFullPath/Resolve-Path can retain ADMINI~1. Node is already a required
  # gate dependency and realpathSync.native expands Windows short names.
  $value = & node -e 'process.stdout.write(require(''node:fs'').realpathSync.native(process.argv[1]))' $Path | Out-String
  if ($LASTEXITCODE -ne 0 -or [string]::IsNullOrWhiteSpace($value)) { throw 'KRM_REALPATH_FAILED' }
  return $value.TrimEnd([char[]]"`r`n").TrimEnd('\')
}

function Assert-KrmPayloadOwnership([string]$Root, $Gate) {
  if ($Gate.control_files) {
    foreach ($r in $Gate.control_files) { if ((Get-Sha256 (Get-KrmBoundedPath $Root $r.path)) -ine [string]$r.sha256) { throw 'KRM_ABORT_CONTROL_CHANGED' } }
  }
  # Match the canonical executor's durable ownership boundary without repeating
  # bundle hashing for every file. A lost lease also fences automatic rollback.
  $lease = Read-GovernanceJson (Get-KrmBoundedPath $Root '.local/ro-stack/production-deployment-lease/lease.json')
  $pending = Read-GovernanceJson (Get-KrmBoundedPath $Root '.local/ro-stack/krm-successor.pending.json')
  $state = Read-GovernanceJson (Get-KrmBoundedPath $Root '.local/ro-stack/production-deployment-state.json')
  if ($lease.schema_version -cne 'krm-successor-lease-v1' -or $lease.status -cne 'ACTIVE' -or
      $lease.lease_id -cne $Gate.lease_id -or $lease.transaction_id -cne $Gate.transaction_id -or
      $lease.owner_task_id -cne $Gate.owner_task_id -or $lease.bundle_sha256 -ine $Gate.bundle_sha256 -or
      $lease.admission_manifest_sha256 -ine $Gate.manifest_sha256 -or
      $pending.schema_version -cne 'krm-successor-pending-v1' -or
      $pending.transaction_id -cne $Gate.transaction_id -or $pending.lease_id -cne $Gate.lease_id -or
      $pending.owner_task_id -cne $Gate.owner_task_id -or $pending.bundle_sha256 -ine $Gate.bundle_sha256) {
    throw 'KRM_LEASE_NOT_OWNED'
  }
  if ($state.production_drift -cne 'OPEN' -or $state.drift_reason -cne 'KRM_SUCCESSOR_PENDING' -or
      $state.pending_krm_transaction -cne $Gate.transaction_id -or
      $state.current_deploy_id -cne $Gate.predeploy_baseline) {
    throw 'KRM_EXPECTED_DEPLOYMENT_STATE_CHANGED'
  }
  if ($Gate.PSObject.Properties.Name -contains 'fencing_generation') {
    if ($Gate.fencing_generation -isnot [ValueType] -or [long]$Gate.fencing_generation -lt 1 -or
        $lease.fencing_generation -cne $Gate.fencing_generation -or
        $pending.fencing_generation -cne $Gate.fencing_generation -or
        [string]$Gate.config_identity_sha256 -notmatch '^[a-fA-F0-9]{64}$' -or
        $lease.config_identity_sha256 -ine $Gate.config_identity_sha256 -or
        $pending.config_identity_sha256 -ine $Gate.config_identity_sha256) {
      throw 'KRM_ROLLOVER_FENCE_CHANGED'
    }
  } elseif (($lease.PSObject.Properties.Name -contains 'fencing_generation') -or
      ($pending.PSObject.Properties.Name -contains 'fencing_generation')) {
    throw 'KRM_ROLLOVER_FENCE_MISSING'
  }
}

function Assert-G108PriorProducers($Gate) {
  $script:g108PriorGenerationObservations=@()
  foreach($oldId in $Gate.prior_pids){
    $held=Get-Process -Id $oldId -ErrorAction SilentlyContinue
    if(-not $held){continue}
    try {
      $null=$held.Handle
      $expected=@($Gate.reconciliation.prior_generations | Where-Object pid -eq $oldId)
      if($expected.Count -ne 1){throw 'G108_PRIOR_PRODUCER_ACTIVE'}
      $current=Get-CimInstance Win32_Process -Filter "ProcessId=$oldId" -ErrorAction Stop
      if(-not $current -or -not $current.ExecutablePath -or -not $current.CommandLine -or -not $current.CreationDate -or $held.HasExited){throw 'G108_PRIOR_GENERATION_UNKNOWN'}
      [long]$ticks=$current.CreationDate.ToUniversalTime().Ticks
      [long]$heldTicks=$held.StartTime.ToUniversalTime().Ticks
      [long]$oldTicks=([DateTimeOffset]$expected[0].started_at).UtcDateTime.Ticks
      if(($heldTicks-($heldTicks%10)) -ne $ticks){throw 'G108_PRIOR_GENERATION_UNKNOWN'}
      if($ticks -eq ($oldTicks-($oldTicks%10))){throw 'G108_PRIOR_PRODUCER_ACTIVE'}
      $script:g108PriorGenerationObservations+=@{pid=$oldId;historical=$expected[0];current_start=$current.CreationDate.ToUniversalTime().ToString('o');current_path=$current.ExecutablePath;result='DIFFERENT_GENERATION'}
    } finally {$held.Dispose()}
  }
}
function Assert-G108RestoredDashboard($Gate, [switch]$Live) {
  Assert-RecoveryOwnership
  foreach ($ref in $Gate.previous_run_files) { if ((Get-Sha256 $ref.path) -ine $ref.sha256) { throw 'G108_PREVIOUS_RUN_CHANGED' } }
  foreach ($ref in $Gate.absent_files) { if (Test-Path -LiteralPath (Get-KrmBoundedPath $plan.Production $ref)) { throw 'G108_PREVIOUS_START_NOT_ABSENT' } }
  $claim=Read-GovernanceJson (Join-Path $script:g108Tx 'executor.lock.json')
  if ($claim.token -cne $Gate.executor_claim.token -or $claim.pid -ne $Gate.executor_claim.pid -or
      $claim.transaction_id -cne $Gate.transaction_id -or -not (Get-Process -Id $claim.pid -ErrorAction SilentlyContinue)) { throw 'G108_RECOVERY_EXECUTOR_CHANGED' }
  $self=Get-CimInstance Win32_Process -Filter "ProcessId=$PID" -ErrorAction Stop
  if ($self.ParentProcessId -ne $claim.pid) { throw 'G108_RECOVERY_PARENT_CHANGED' }
  Assert-G108PriorProducers $Gate
  $topology=Get-Topology
  Assert-Topology $topology @($Gate.runtime_before.pids.login,$Gate.runtime_before.pids.char,$Gate.runtime_before.pids.map) -AllowDashboardDown:(!$Live)
  foreach ($role in @('login','char','map')) {
    $expected=$Gate.runtime_before.processes.$role
    $process=Get-CimInstance Win32_Process -Filter "ProcessId=$($expected.pid)" -ErrorAction Stop
    # Native adapter records CIM's microsecond timestamp, not the managed-process timestamp.
    if (-not $process -or $process.ExecutablePath -cne $expected.executable_path -or
        $process.CreationDate.ToUniversalTime().Ticks -ne ([DateTimeOffset]$expected.started_at).UtcDateTime.Ticks) { throw 'G108_NATIVE_GENERATION_CHANGED' }
  }
  $db=Get-LaunchProcessIdentity ([int]$Gate.runtime_before.database_pid)
  foreach ($key in @('pid','executable_path','executable_sha256','parent_pid','account')) {
    if ([string]$db.$key -cne [string]$Gate.runtime_before.services.database.$key) { throw 'G108_DATABASE_GENERATION_CHANGED' }
  }
  if (([DateTimeOffset]$db.started_at).UtcTicks -ne ([DateTimeOffset]$Gate.runtime_before.services.database.started_at).UtcTicks) { throw 'G108_DATABASE_GENERATION_CHANGED' }
  foreach ($row in $Gate.protected_files) {
    if ((Get-Sha256 (Get-KrmBoundedPath $plan.Production $row.path)) -ine $row.sha256) { throw 'G108_PROTECTED_BYTES_CHANGED' }
  }
  $failed=Read-GovernanceJson (Get-KrmBoundedPath $plan.Production $Gate.failure.path)
  foreach ($row in $failed.files) {
    $target=Get-KrmBoundedPath $plan.Production $row.path
    if ($null -eq $row.preimage_sha256) { if (Test-Path -LiteralPath $target) { throw 'G108_RESTORED_ABSENCE_CHANGED' } }
    elseif ((Get-Sha256 $target) -ine $row.preimage_sha256) { throw 'G108_RESTORED_BYTES_CHANGED' }
  }
  if (-not $Live) {
    if ((Get-Sha256 (Get-KrmBoundedPath $plan.Production $Gate.stale_dashboard_state.path)) -ine $Gate.stale_dashboard_state.sha256) { throw 'G108_STALE_STATE_CHANGED' }
    Assert-ReauthQuiescence
  }
}

function Get-G108CallerJobAbsence([string]$Name) {
  if (-not ('GhostIsland.G108ReadOnlyJob' -as [type])) {
    Add-Type -TypeDefinition @'
using System;using System.Runtime.InteropServices;
namespace GhostIsland { public static class G108ReadOnlyJob {
 [DllImport("kernel32.dll",CharSet=CharSet.Unicode,SetLastError=true)] public static extern IntPtr OpenJobObjectW(uint access,bool inherit,string name);
 [DllImport("kernel32.dll",SetLastError=true)] public static extern bool CloseHandle(IntPtr handle);
}}
'@
  }
  $job=[GhostIsland.G108ReadOnlyJob]::OpenJobObjectW(4,$false,$Name)
  $errorCode=[Runtime.InteropServices.Marshal]::GetLastWin32Error()
  if($job -ne [IntPtr]::Zero){[void][GhostIsland.G108ReadOnlyJob]::CloseHandle($job);throw 'G108_CALLER_JOB_STILL_EXISTS'}
  if($errorCode -ne 2){throw 'G108_CALLER_JOB_QUERY_UNKNOWN'}
  return @{name=$Name;query_access=4;opened=$false;win32_error=$errorCode;status='NOT_FOUND'}
}
function Invoke-G108DashboardReconciliation {
  if ($Deploy -or $Rollback -or $Precheck -or $Manifest -or $ReceiptPath -or $ReceiptDirectory -or $KrmPhase -or $KrmWebRecovery -or $G108DashboardRecovery -or $TestMode -or
      $KrmTransaction -cne 'G108_NATIVE_20261005_ed57c4af_0695955e_0014a0b2' -or $OwnerTaskId -cne 'G8L-108' -or
      [IO.Path]::GetFullPath($ProductionRoot).TrimEnd('\') -ine $canonicalProduction -or $RecoveryAdmissionSha256 -notmatch '^[A-Fa-f0-9]{64}$') { throw 'G108_RECONCILE_ARGUMENTS' }
  $plan=@{Production=$canonicalProduction};$script:g108Tx=Get-KrmBoundedPath $plan.Production ('.local/ro-stack/krm-transactions/'+$KrmTransaction)
  $runRoot=Join-Path $script:g108Tx 'recovery/g108-dashboard-live-reconciliation-2';$file=Join-Path $runRoot 'admission.json'
  if((Get-Sha256 $file) -ine $RecoveryAdmissionSha256){throw 'G108_RECONCILE_ADMISSION_CHANGED'}
  $gate=Read-GovernanceJson $file;$r=$gate.reconciliation;$script:krmRestoreGate=$gate
  if($gate.schema_version -cne 'krm-g108-postlaunch-reconciliation-admission-v1' -or $gate.transaction_id -cne $KrmTransaction -or
     $gate.lease_id -cne '90a7785d-c967-40e0-963e-249b3ec2a6b9' -or $gate.fencing_generation -ne 18 -or
     $r.caller_token -cne '4f544e9751454bc0b13a0f5374048bbd' -or $r.generation.pid -ne 37920){throw 'G108_RECONCILE_BINDING_CHANGED'}
  $record=@{schema_version='krm-g108-qualified-live-reconciliation-v1';transaction_id=$gate.transaction_id;lease_id=$gate.lease_id;
    fencing_generation=$gate.fencing_generation;bundle_sha256=$gate.bundle_sha256;admission_sha256=$RecoveryAdmissionSha256;
    formal_caller_proof='UNPROVEN';historical_caller_pid='UNKNOWN';historical_caller_membership_before=$null;historical_caller_membership_after=$null;
    other_job_ownership='UNKNOWN';assets_complete=$false;no_lifecycle_action=$true}
  $held=$null
  try {
    Assert-G108RestoredDashboard $gate -Live
    . (Join-Path $PSScriptRoot 'dashboard-caller-job.ps1')
    $held=Assert-DashboardProcessIdentity $r.generation (Join-Path $plan.Production 'ops/ro-stack/dashboard.mjs')
    $self=Get-Process -Id $PID -ErrorAction Stop;$account=[Security.Principal.WindowsIdentity]::GetCurrent()
    if($PSVersionTable.PSVersion.Major -ne 5 -or $account.User.Value -cne $r.windows_sid -or
       $account.Name -cne $r.generation.account -or $self.SessionId -ne $r.session_id -or $held.SessionId -ne $self.SessionId){throw 'G108_RECONCILE_NAMESPACE_CHANGED'}
    $requestPath=Get-KrmBoundedPath $plan.Production $r.request;$request=Read-GovernanceJson $requestPath
    if($request.token -cne $r.caller_token){throw 'G108_RECONCILE_TOKEN_CHANGED'}
    $instances=@(Get-CimInstance Win32_Process -Filter "Name='powershell.exe' OR Name='pwsh.exe'" -ErrorAction Stop)
    foreach($instance in $instances){
      if(-not $instance.CommandLine){throw 'G108_REQUEST_INSTANCE_IDENTITY_UNKNOWN'}
      if($instance.CommandLine.Contains($r.caller_token)){throw 'G108_REQUEST_INSTANCE_STILL_ACTIVE'}
    }
    $job=Get-G108CallerJobAbsence ('Local\CI824_DashboardCaller_'+$request.token)
    $before=Get-LaunchProcessIdentity ([int]$r.generation.pid)
    foreach($key in @('pid','started_at','executable_path','executable_sha256','parent_pid','account','in_any_job')){
      if([string]$before.$key -cne [string]$r.generation.$key){throw 'G108_RECONCILE_GENERATION_CHANGED'}
    }
    $producers=Get-DashboardProducerSnapshot
    if(@($producers.pids).Count -ne 1 -or $producers.pids[0] -ne $held.Id -or $producers.listeners -ne 1){throw 'G108_RECONCILE_PRODUCER_CHANGED'}
    $listeners=@(Get-NetTCPConnection -State Listen -LocalPort 8788 -ErrorAction Stop)
    if($listeners.Count -ne 1 -or $listeners[0].OwningProcess -ne $held.Id -or $listeners[0].LocalAddress -notin @('127.0.0.1','::1')){throw 'G108_RECONCILE_LISTENER_CHANGED'}
    $health=Invoke-RestMethod -Uri 'http://127.0.0.1:8788/api/internal/health' -TimeoutSec 5
    foreach($service in @('database','login','character','map')){if($health.services.$service -ne $true){throw 'G108_RECONCILE_HEALTH_FAILED'}}
    Assert-G108RestoredDashboard $gate -Live
    $after=Get-LaunchProcessIdentity ([int]$r.generation.pid)
    foreach($key in @('pid','started_at','executable_path','executable_sha256','parent_pid','account','in_any_job')){
      if([string]$after.$key -cne [string]$before.$key){throw 'G108_RECONCILE_SURVIVAL_CHANGED'}
    }
    if($held.HasExited){throw 'G108_RECONCILE_PROCESS_EXITED'}
    $record.result='CURRENT_CALLER_JOB_ABSENT_AND_GENERATION_SURVIVES';$record.generation=$after
    $record.request_instance='CURRENT_REQUEST_INSTANCE_ABSENT';$record.caller_job_observation=$job
    $record.prior_generation_observations=$script:g108PriorGenerationObservations
    $record.windows_sid=$account.User.Value;$record.session_id=$self.SessionId;$record.health=$health.services
    $record.dashboard_state=@{path='.local/ro-stack/dashboard/state.json';sha256=$r.state_sha256}
    $record.observed_at=[DateTime]::UtcNow.ToString('o')
    Write-KrmDurableRecord (Join-Path $runRoot 'result.json') $record
    return $record
  } catch {
    $record.result='RECONCILE_BLOCKED_SERVICE_PRESERVED';$record.error=$_.Exception.Message
    Write-KrmDurableRecord (Join-Path $runRoot 'failure.json') $record
    throw
  } finally {if($held){$held.Dispose()}}
}

function Invoke-G108DashboardRecovery {
  if ($Deploy -or $Rollback -or $Precheck -or $Manifest -or $ReceiptPath -or $ReceiptDirectory -or $KrmPhase -or $KrmWebRecovery -or $TestMode -or
      $SimulateFailureAfter -or $SimulateStartFailure -or $SimulateDashboardDown -or
      $KrmTransaction -cne 'G108_NATIVE_20261005_ed57c4af_0695955e_0014a0b2' -or $OwnerTaskId -cne 'G8L-108' -or
      [IO.Path]::GetFullPath($ProductionRoot).TrimEnd('\') -ine $canonicalProduction -or $RecoveryAdmissionSha256 -notmatch '^[A-Fa-f0-9]{64}$') { throw 'G108_RECOVERY_ARGUMENTS' }
  $plan=@{Production=$canonicalProduction}
  $script:g108Tx=Get-KrmBoundedPath $plan.Production ('.local/ro-stack/krm-transactions/'+$KrmTransaction)
  $runRoot=Join-Path $script:g108Tx 'recovery/g108-dashboard-restored-start-2'
  $admission=Join-Path $runRoot 'admission.json'
  if ((Get-Sha256 $admission) -ine $RecoveryAdmissionSha256) { throw 'G108_RECOVERY_ADMISSION_CHANGED' }
  $gate=Read-GovernanceJson $admission
  if ($gate.schema_version -cne 'krm-g108-dashboard-recovery-admission-v1' -or $gate.transaction_id -cne $KrmTransaction -or
      $gate.lease_id -cne '90a7785d-c967-40e0-963e-249b3ec2a6b9' -or $gate.fencing_generation -ne 18 -or
      $gate.bundle_sha256 -cne '9599C3F0B52C913AC903D225D84CF1DFDA3F725099EA28A593A05FA2E6F026FA' -or
      $gate.failure.sha256 -cne 'EECB527C312D9DA388E7B132EC2AB28B780087B807C10310E47C69B128B3FB23') { throw 'G108_RECOVERY_BINDING_CHANGED' }
  $script:krmRestoreGate=$gate
  $parent=$gate.dependencies.parent_shell
  $self=Get-Process -Id $PID -ErrorAction Stop
  if ($PSVersionTable.PSVersion.Major -ne 5 -or [IO.Path]::GetFullPath($self.Path) -ine [IO.Path]::GetFullPath($parent.path) -or (Get-Sha256 $self.Path) -ine $parent.sha256) { throw 'G108_RECOVERY_PARENT_SHELL_CHANGED' }
  foreach ($name in @('shell','node')) {
    $dependency=$gate.dependencies.$name
    if ((Get-Sha256 $dependency.path) -ine $dependency.sha256) { throw 'G108_RECOVERY_EXECUTABLE_CHANGED' }
    $command=if($name -eq 'shell'){'pwsh.exe'}else{'node.exe'}
    if ([IO.Path]::GetFullPath((Get-Command $command -ErrorAction Stop).Source) -ine [IO.Path]::GetFullPath($dependency.path)) { throw 'G108_RECOVERY_EXECUTABLE_RESOLUTION' }
  }
  Assert-G108RestoredDashboard $gate
  $script:reauthOpaqueNode=$null
  $record=@{schema_version='krm-g108-dashboard-recovery-v1';transaction_id=$gate.transaction_id;lease_id=$gate.lease_id;
    fencing_generation=$gate.fencing_generation;bundle_sha256=$gate.bundle_sha256;admission_sha256=$RecoveryAdmissionSha256;
    executor_claim=$gate.executor_claim;max_attempts=1;claimed_at=[DateTime]::UtcNow.ToString('o')}
  Write-KrmDurableRecord (Join-Path $runRoot 'attempt.json') $record
  try {
    Wait-ReauthOldStart
    Assert-G108RestoredDashboard $gate
    Write-KrmDurableRecord (Join-Path $runRoot 'launch-claim.json') $record
    Invoke-DashboardStart
    Assert-G108RestoredDashboard $gate -Live
    Confirm-ReauthRecovery
    $identity=Get-LaunchProcessIdentity ([int](Get-Topology).DashboardPid)
    if ($script:krmCallerJobProof.caller_job_member -ne $false -or $script:krmCallerJobProof.caller_end_survival -cne 'PASS' -or
        $script:krmCallerJobProof.node.pid -ne $identity.pid -or $script:krmCallerJobProof.node.started_at -cne $identity.started_at) { throw 'G108_CALLER_SURVIVAL_UNPROVEN' }
    $record.result='DASHBOARD_RESTORED';$record.generation=$identity;$record.caller_job_proof=$script:krmCallerJobProof
    $record.dashboard_state=@{path='.local/ro-stack/dashboard/state.json';sha256=(Get-Sha256 (Join-Path $plan.Production '.local/ro-stack/dashboard/state.json'))}
    $record.health=Get-Topology;$record.assets_complete=$false;$record.watchdog_disposition='DISABLED_BY_PC_DECISION'
    Write-KrmDurableRecord (Join-Path $runRoot 'result.json') $record
    return $record
  } catch {
    $record.result='STOP_RECOVER';$record.error=$_.Exception.Message
    $record.producer_identity_failure=$script:reauthOpaqueNode
    Write-KrmDurableRecord (Join-Path $runRoot 'failure.json') $record
    throw
  }
}

function Invoke-KrmDashboardReverse {
  if ($Deploy -or $Precheck -or $Manifest -or $ReceiptPath -or $ReceiptDirectory -or $KrmWebRecovery -or $KrmPhase -cne 'web' -or $SimulateDashboardDown) { throw 'KRM_INCOMPATIBLE_ARGUMENTS' }
  if (($SimulateFailureAfter -ne 0 -or $SimulateStartFailure) -and -not $TestMode) { throw 'SIMULATED_FAILURE_TEST_MODE_ONLY' }
  if (-not (Test-FullyQualifiedPath $ProductionRoot)) { throw 'KRM_ABSOLUTE_ROOT_REQUIRED' }
  $production = [IO.Path]::GetFullPath($ProductionRoot).TrimEnd('\')
  Assert-KrmNoReparse $production
  if ($TestMode) {
    $temp = (Get-KrmRealPath ([IO.Path]::GetTempPath())).TrimEnd('\') + '\'
    if ($production -ieq $canonicalProduction -or -not (Get-KrmRealPath $production).StartsWith($temp, [StringComparison]::OrdinalIgnoreCase)) { throw 'KRM_TEST_ROOT_TEMP_REQUIRED' }
  } elseif ($production -ine $canonicalProduction) { throw 'KRM_CANONICAL_ROOT_REQUIRED' }
  $gateArgs = @((Join-Path $PSScriptRoot 'krm-release-executor.mjs'),'--action','payload-gate','--phase','web','--production-root',$production,'--transaction',$KrmTransaction,'--owner',$OwnerTaskId)
  if ($TestMode) { $gateArgs += @('--test-mode','true') }
  $raw = & node @gateArgs 2>&1 | Out-String
  if ($LASTEXITCODE -ne 0) { throw "KRM_ABORT_GATE_FAILED:$raw" }
  $gate = $raw | ConvertFrom-Json
  if (-not $gate.eligible -or -not $gate.abort -or $gate.transaction_id -cne $KrmTransaction -or $gate.owner_task_id -cne $OwnerTaskId -or $gate.phase -cne 'web') { throw 'KRM_ABORT_GATE_IDENTITY' }
  $runRelative = ".local/ro-stack/krm-transactions/$KrmTransaction/abort/payload"
  $runRoot = Get-KrmBoundedPath $production $runRelative
  $receiptFile = Get-KrmBoundedPath $production "$runRelative/deploy-receipt.json"
  if ([IO.Path]::GetFullPath($gate.receipt_path) -ine $receiptFile -or (Test-Path -LiteralPath $receiptFile)) { throw 'KRM_ABORT_RECEIPT_PATH' }
  $entries = @(); $seen = [Collections.Generic.HashSet[string]]::new([StringComparer]::OrdinalIgnoreCase)
  foreach ($r in $gate.files) {
    $target = Get-KrmBoundedPath $production $r.path
    if ($r.path -match '^(?i)\.local(?:/|$)' -or -not $seen.Add($r.path) -or ($null -eq $r.postimage_sha256 -and [string]$r.sha256 -notmatch '^[a-fA-F0-9]{64}$') -or ($null -ne $r.postimage_sha256 -and [string]$r.postimage_sha256 -notmatch '^[a-fA-F0-9]{64}$')) { throw 'KRM_ABORT_PAYLOAD_ROW' }
    $backup = $null
    if ($null -ne $r.sha256) { $backup = Get-KrmBoundedPath $production $r.backup_path; if ((Get-Sha256 $backup) -ine $r.sha256) { throw 'KRM_ABORT_BACKUP_CHANGED' } }
    if ($null -eq $r.current_sha256) { if (Test-Path -LiteralPath $target) { throw 'KRM_ABORT_CURRENT_CHANGED' } }
    elseif ((Get-Sha256 $target) -ine $r.current_sha256) { throw 'KRM_ABORT_CURRENT_CHANGED' }
    $entries += [pscustomobject]@{ Path=$r.path; Target=$target; Backup=$backup; CandidateHash=$r.postimage_sha256; PreimageHash=$r.sha256; PreimageAbsent=$null -eq $r.sha256 }
  }
  if ($entries.Count -eq 0) { throw 'KRM_EMPTY_OR_INVALID_PAYLOAD' }
  $plan = [pscustomobject]@{ Production=$production; Entries=$entries }
  $script:krmRestoreGate = $gate; $script:restoredPaths = @()
  Assert-KrmPayloadOwnership $production $gate
  $before = Get-Topology; Assert-Topology $before
  $record = [ordered]@{ schema_version='krm-payload-receipt-v1'; transaction_id=$gate.transaction_id; lease_id=$gate.lease_id; owner_task_id=$gate.owner_task_id;
    bundle_sha256=$gate.bundle_sha256; manifest_sha256=$gate.manifest_sha256; fencing_generation=$gate.fencing_generation; config_identity_sha256=$gate.config_identity_sha256;
    phase='web'; result='INTENT'; files=$gate.files; runtime_before=$before; max_attempts=1 }
  Write-KrmDurableRecord (Join-Path $runRoot 'deploy-intent.json') $record
  try {
    $script:oldStartRequired=$true; $script:oldStartHold=$true
    Assert-KrmPayloadOwnership $production $gate; Suspend-WebWatchdog
    Assert-KrmPayloadOwnership $production $gate; Invoke-DashboardStop $before.DashboardPid
    Wait-ReauthOldStart
    Assert-Topology (Get-Topology) $before.NativePids -AllowDashboardDown
    $index=0
    foreach ($entry in $entries) {
      Assert-KrmNoReparse $entry.Target
      Restore-All -Entries @($entry) -RunRoot $runRoot
      $index++
      if ($SimulateFailureAfter -eq $index) { throw 'SIMULATED_MID_RESTORE_FAILURE' }
    }
    if (-not (Test-Preimages $entries).pass) { throw 'KRM_ROLLBACK_PREIMAGE_VALIDATION_FAILED' }
    Assert-KrmPayloadOwnership $production $gate; Invoke-DashboardStart
    $after=Get-Topology; Assert-Topology $after $before.NativePids
    if ($after.DashboardPid -eq $before.DashboardPid) { throw 'DASHBOARD_PID_UNCHANGED' }
    if (-not $TestMode) {
      $identity=Get-LaunchProcessIdentity ([int]$after.DashboardPid)
      if ($identity.in_any_job -ne $false -or $script:krmCallerJobProof.caller_job_member -ne $false -or $script:krmCallerJobProof.caller_end_survival -cne 'PASS' -or $script:krmCallerJobProof.node.pid -ne $identity.pid -or $script:krmCallerJobProof.node.started_at -cne $identity.started_at) { throw 'KRM_DASHBOARD_CALLER_OWNERSHIP_UNPROVEN' }
      $record['job_independence']=$script:krmCallerJobProof
    }
    Confirm-ReauthRecovery
    Assert-KrmPayloadOwnership $production $gate; Resume-WebWatchdog
    $record.result='RESTORED'; $record['runtime_after']=$after; Write-KrmDurableRecord $receiptFile $record
    return @{ result='RESTORED'; receipt=$receiptFile; runtime=$after }
  } catch {
    $record.result='STOP_RECOVER'; $record['error']=$_.Exception.Message; $record['second_attempt']=$false; $record['files_restored']=$script:restoredPaths
    Write-KrmDurableRecord (Join-Path $runRoot 'failure.json') $record
    throw
  } finally { if ($script:watchdogChanged) { Assert-KrmPayloadOwnership $production $gate; Resume-WebWatchdog } }
}

function Invoke-KrmDashboardPhase {
  if ($Rollback) { return Invoke-KrmDashboardReverse }
  $plan = $null
  $runRoot = $null
  $before = $null
  $intentWritten = $false
  $dashboardStopped = $false
  $productionTouched = $false
  $failurePhase = 'ADMISSION'
  $attempted = [Collections.Generic.List[object]]::new()
  $script:changedPaths = @()
  $script:restoredPaths = @()
  try {
    if (-not $KrmPhase -or $KrmTransaction -notmatch '^[A-Za-z0-9][A-Za-z0-9_-]{0,79}$' -or
        [string]::IsNullOrWhiteSpace($OwnerTaskId)) { throw 'KRM_PHASE_TRANSACTION_OWNER_REQUIRED' }
    if (-not $Deploy -or $Precheck -or $Rollback -or $Manifest -or $ReceiptPath -or $ReceiptDirectory -or $SimulateDashboardDown) {
      throw 'KRM_INCOMPATIBLE_ARGUMENTS'
    }
    if ($SimulateFailureAfter -lt 0 -or ((($SimulateFailureAfter -gt 0) -or $SimulateStartFailure) -and -not $TestMode)) {
      throw 'SIMULATED_FAILURE_TEST_MODE_ONLY'
    }
    if (-not (Test-FullyQualifiedPath $ProductionRoot)) { throw 'KRM_ABSOLUTE_ROOT_REQUIRED' }
    $production = [IO.Path]::GetFullPath($ProductionRoot).TrimEnd('\')
    # Check the root before calling a gate or probing runtime. TestMode cannot
    # even read the live Production tree through this branch.
    if ($TestMode) {
      if ($production -ieq $canonicalProduction) { throw 'TEST_MODE_TEMP_ROOT_REQUIRED' }
      # Inspect the supplied path before expansion, so a junction cannot be
      # hidden by realpath. Compare canonical long forms, not TEMP's 8.3 alias.
      Assert-KrmNoReparse $production
      $tempAliasPrefix = [IO.Path]::GetFullPath([IO.Path]::GetTempPath()).TrimEnd('\') + '\'
      $tempPrefix = (Get-KrmRealPath ([IO.Path]::GetTempPath())) + '\'
      $production = Get-KrmRealPath $production
      if (-not $production.StartsWith($tempPrefix, [StringComparison]::OrdinalIgnoreCase)) {
        throw 'TEST_MODE_TEMP_ROOT_REQUIRED'
      }
    } elseif ($production -ine $canonicalProduction) { throw 'PRODUCTION_ROOT_NOT_CANONICAL' }
    Assert-KrmNoReparse $production
    if (-not (Test-Path -LiteralPath $production -PathType Container)) { throw 'KRM_ROOT_MISSING' }
    $gateArgs = @('--action', 'payload-gate', '--production-root', $production,
      '--transaction', $KrmTransaction, '--phase', $KrmPhase, '--owner', $OwnerTaskId)
    if ($KrmWebRecovery) { $gateArgs += @('--web-recovery', 'true') }
    if ($TestMode) { $gateArgs += @('--test-mode', 'true') }
    $gateOutput = & node (Join-Path $PSScriptRoot 'krm-release-executor.mjs') @gateArgs | Out-String
    if ($LASTEXITCODE -ne 0) { throw 'KRM_PAYLOAD_GATE_BLOCKED' }
    $gate = $gateOutput | ConvertFrom-Json -ErrorAction Stop
    if ($gate.eligible -isnot [bool] -or -not $gate.eligible -or
        $gate.transaction_id -cne $KrmTransaction -or $gate.phase -cne $KrmPhase -or
        $gate.owner_task_id -cne $OwnerTaskId -or [string]::IsNullOrWhiteSpace([string]$gate.lease_id) -or
        [string]$gate.bundle_sha256 -notmatch '^[a-fA-F0-9]{64}$' -or
        [string]$gate.manifest_sha256 -notmatch '^[a-fA-F0-9]{64}$' -or
        $null -eq $gate.predeploy_baseline) { throw 'KRM_PAYLOAD_GATE_IDENTITY_INVALID' }
    $runRelative = ".local/ro-stack/krm-transactions/$KrmTransaction/payload/$KrmPhase"
    if($KrmWebRecovery){
      $recoveryDirectory='web-recovery/attempt-1'
      if($gate.g108_job_web){
        if($KrmTransaction -cne 'G108_NATIVE_20261005_ed57c4af_0695955e_0014a0b2' -or
          $gate.g108_job_web.schema_version -cne 'g108-job-web-amendment-v1' -or
          $gate.g108_job_web.web_sha -cne '78dc7ccb278d23ebb27a51db92ff004067c2804f' -or
          $gate.files.Count -ne 1 -or $gate.files[0].path -cne 'ops/ro-stack/dashboard.mjs' -or
          -not $gate.amendment_manifest -or $gate.control_files.Count -ne 3){throw 'KRM_G108_JOB_GATE_INVALID'}
        $recoveryDirectory='recovery/g108-job-web-v1'
      }
      if($KrmPhase -cne 'web' -or $gate.web_recovery -cne $recoveryDirectory -or -not $gate.admitted_tooling_sha){throw 'KRM_WEB_RECOVERY_GATE_INVALID'}
      $runRelative=".local/ro-stack/krm-transactions/$KrmTransaction/$recoveryDirectory/payload/web"
    }
    $runRoot = Get-KrmBoundedPath $production $runRelative
    $receiptFile = Join-Path $runRoot 'deploy-receipt.json'
    $intentFile = Join-Path $runRoot 'deploy-intent.json'
    if (-not (Test-FullyQualifiedPath ([string]$gate.receipt_path)) -or
        [string]$gate.receipt_path -ine $receiptFile) { throw 'KRM_RECEIPT_PATH_INVALID' }
    Assert-KrmNoReparse $receiptFile
    if (Test-Path -LiteralPath $receiptFile) { throw 'KRM_RECEIPT_ALREADY_EXISTS' }
    if (Test-Path -LiteralPath $intentFile) { throw 'KRM_UNRESOLVED_INTENT' }
    if ((Test-Path -LiteralPath (Join-Path $runRoot 'backup')) -or
        (Test-Path -LiteralPath (Join-Path $runRoot 'staged')) -or
        @((Get-ChildItem -LiteralPath $runRoot -Filter 'failure-*.json' -ErrorAction SilentlyContinue)).Count) {
      throw 'KRM_PRIOR_ATTEMPT_REQUIRES_RECOVERY'
    }
    $stagingRoot=$runRoot
    if($gate.g108_staging_root){
      $expectedStaging=Get-KrmBoundedPath $production ('.local/ro-stack/krm-transactions/'+$KrmTransaction+'/payload/assets.superseded-g108-2/staged')
      if($KrmPhase -cne 'assets' -or $KrmTransaction -cne 'G108_NATIVE_20261005_ed57c4af_0695955e_0014a0b2' -or
        [IO.Path]::GetFullPath($gate.g108_staging_root) -ine $expectedStaging -or -not $gate.g108_dashboard){throw 'G108_RETAINED_STAGING_BINDING'}
      $stagingRoot=Split-Path -Parent $expectedStaging
    }
    $entries = [Collections.Generic.List[object]]::new()
    $seen = [Collections.Generic.HashSet[string]]::new([StringComparer]::OrdinalIgnoreCase)
    if ($gate.files -isnot [array] -or $gate.files.Count -eq 0) { throw 'KRM_EMPTY_OR_INVALID_PAYLOAD' }
    foreach ($file in $gate.files) {
      $relative = [string]$file.path
      $target = Get-KrmBoundedPath $production $relative
      if ($relative -match '^(?i)\.local(?:/|$)') { throw 'KRM_CONTROL_PATH_FORBIDDEN' }
      if (-not $seen.Add($relative)) { throw 'KRM_DUPLICATE_PATH' }
      $deleted=$null -eq $file.sha256
      if (($deleted -and ([string]$file.preimage_sha256 -notmatch '^[a-fA-F0-9]{64}$' -or $null -ne $file.source)) -or
          (-not $deleted -and [string]$file.sha256 -notmatch '^[a-fA-F0-9]{64}$') -or
          -not ($file.PSObject.Properties.Name -contains 'preimage_sha256') -or
          ($null -ne $file.preimage_sha256 -and [string]$file.preimage_sha256 -notmatch '^[a-fA-F0-9]{64}$')) {
        throw 'KRM_FILE_HASH_INVALID'
      }
      $source = $null
      if (-not $deleted) {
      $source = [string]$file.source
      if (-not (Test-FullyQualifiedPath $source)) { throw 'KRM_SOURCE_ABSOLUTE_REQUIRED' }
      $source = [IO.Path]::GetFullPath($source)
      if ($TestMode -and -not ($source.StartsWith($tempPrefix, [StringComparison]::OrdinalIgnoreCase) -or
          $source.StartsWith($tempAliasPrefix, [StringComparison]::OrdinalIgnoreCase))) {
        throw 'KRM_TEST_SOURCE_TEMP_REQUIRED'
      }
      Assert-KrmNoReparse $source
      if (-not (Test-Path -LiteralPath $source -PathType Leaf) -or
          (Get-Sha256 $source) -ine [string]$file.sha256) { throw "KRM_SOURCE_HASH_MISMATCH:$relative" }
      }
      $entry = [pscustomobject]@{ Deleted=$deleted; Path = $relative; Source = $source; Target = $target;
        CandidateHash = if ($deleted) { $null } else { ([string]$file.sha256).ToUpperInvariant() };
        PreimageAbsent = $null -eq $file.preimage_sha256;
        PreimageHash = if ($null -eq $file.preimage_sha256) { 'ABSENT' } else { ([string]$file.preimage_sha256).ToUpperInvariant() } }
      Assert-KrmEntryPreimage $entry
      $entries.Add($entry)
    }
    # Reject file/parent collisions before writing intent or stopping Dashboard.
    foreach ($entry in $entries) {
      $parent = $entry.Path
      while ($parent.Contains('/')) {
        $parent = $parent.Substring(0, $parent.LastIndexOf('/'))
        if ($seen.Contains($parent)) { throw 'KRM_FILE_PARENT_COLLISION' }
      }
    }
    $plan = [pscustomobject]@{ Production = $production; Entries = $entries.ToArray() }
    $script:krmRestoreGate = $gate
    Assert-KrmPayloadOwnership $production $gate
    if ($gate.hunt_boot -and -not $TestMode) {
      if ([DateTimeOffset]::UtcNow.ToUnixTimeMilliseconds() -gt $gate.hunt_boot.deadline_ms) { throw 'KRM_HUNT_BOOT_BUDGET_EXHAUSTED' }
      $task = @(Get-ScheduledTask -TaskName 'GhostIslandRO-WebInfraWatchdog' -ErrorAction Stop)
      if ($task.Count -ne 1 -or $task[0].Settings.Enabled -or $task[0].State -cne 'Disabled') { throw 'KRM_HUNT_BOOT_WATCHDOG_ACTIVE' }
    }
    $before = Get-Topology
    Assert-Topology $before -AllowDashboardDown:([bool]$gate.hunt_boot)
    if ($gate.hunt_boot -and $before.DashboardPid -ne 0) { throw 'KRM_HUNT_BOOT_DASHBOARD_PRESENT' }
    $record = [ordered]@{ schema_version = 'krm-payload-receipt-v1';
      transaction_id = $KrmTransaction; lease_id = $gate.lease_id; owner_task_id = $OwnerTaskId;
      bundle_sha256 = $gate.bundle_sha256; manifest_sha256 = $gate.manifest_sha256;
      phase = $KrmPhase; predeploy_baseline = $gate.predeploy_baseline;
      test_mode = [bool]$TestMode; runtime_before = $before;
      files = @($entries | ForEach-Object { [ordered]@{ path = $_.Path; sha256 = $_.CandidateHash;
        preimage_sha256 = if ($_.PreimageAbsent) { $null } else { $_.PreimageHash };
        backup_path = if ($_.PreimageAbsent) { $null } else { "$runRelative/backup/$($_.Path)" } } }) }
    if ($gate.PSObject.Properties.Name -contains 'fencing_generation') {
      $record['fencing_generation'] = $gate.fencing_generation
      $record['config_identity_sha256'] = $gate.config_identity_sha256
    }
    if($gate.g108_job_web){$record['amendment_manifest']=$gate.amendment_manifest}
    New-Item -ItemType Directory -Force -Path $runRoot | Out-Null
    $record['result'] = 'INTENT'
    Write-KrmDurableRecord $intentFile $record
    $intentWritten = $true
    $productionTouched = $true
    $failurePhase = 'STAGING'
    foreach ($entry in $entries) {
      if (-not $entry.Deleted) { Assert-KrmNoReparse $entry.Source }
      Assert-KrmEntryPreimage $entry
      Assert-KrmPayloadOwnership $production $gate
      $staged = Get-KrmBoundedPath $stagingRoot ("staged/" + $entry.Path)
      if (-not $entry.Deleted) {
        if($gate.g108_staging_root){if((Get-Sha256 $staged) -ine $entry.CandidateHash){throw 'G108_RETAINED_STAGING_CHANGED'}}
        else {Copy-Validated $entry.Source $staged $entry.CandidateHash}
      }
      if (-not $entry.PreimageAbsent) {
        $backup = Get-KrmBoundedPath $runRoot ("backup/" + $entry.Path)
        Assert-KrmPayloadOwnership $production $gate
        Copy-Validated $entry.Target $backup $entry.PreimageHash
      }
    }
    $failurePhase = 'DASHBOARD_STOP'
    Assert-KrmPayloadOwnership $production $gate
    Suspend-WebWatchdog
    Assert-KrmPayloadOwnership $production $gate
    $dashboardStopped = $true
    if (-not $gate.hunt_boot) { Invoke-DashboardStop $before.DashboardPid }
    Assert-Topology (Get-Topology) $before.NativePids -AllowDashboardDown
    $failurePhase = 'PREIMAGE_RECHECK'
    foreach ($entry in $entries) { Assert-KrmEntryPreimage $entry }
    $failurePhase = 'FILE_REPLACEMENT'
    $index = 0
    foreach ($entry in $entries) {
      Assert-KrmEntryPreimage $entry
      $staged = Get-KrmBoundedPath $stagingRoot ("staged/" + $entry.Path)
      if (-not $entry.Deleted -and (Get-Sha256 $staged) -ne $entry.CandidateHash) { throw 'KRM_STAGED_HASH_MISMATCH' }
      if ($entry.PreimageHash -ne $entry.CandidateHash) {
        Assert-KrmPayloadOwnership $production $gate
        $attempted.Add($entry)
        if ($entry.Deleted) { Remove-Item -LiteralPath $entry.Target -Force }
        elseif ($entry.PreimageAbsent) { Place-NewFileAtomic $staged $entry.Target }
        else { Replace-FileAtomic $staged $entry.Target }
        $script:changedPaths += $entry.Path
      }
      if ($entry.Deleted) { if (Test-Path -LiteralPath $entry.Target) { throw 'KRM_DELETED_PATH_DRIFT' } }
      elseif ((Get-Sha256 $entry.Target) -ne $entry.CandidateHash) { throw 'KRM_DEPLOYED_HASH_MISMATCH' }
      $index++
      if ($SimulateFailureAfter -eq $index) { throw 'SIMULATED_MID_DEPLOY_FAILURE' }
    }
    $failurePhase = 'DASHBOARD_START'
    Assert-KrmPayloadOwnership $production $gate
    $bootAssets = [bool]$gate.hunt_boot -and $KrmPhase -ceq 'assets'
    if (-not $bootAssets) { Invoke-DashboardStart }
    $after = Get-Topology
    Assert-Topology $after $before.NativePids -AllowDashboardDown:$bootAssets
    if ($bootAssets) { if ($after.DashboardPid -ne 0) { throw 'KRM_HUNT_BOOT_EARLY_DASHBOARD' } }
    elseif ($after.DashboardPid -eq $before.DashboardPid) { throw 'DASHBOARD_PID_UNCHANGED' }
    if (-not $TestMode -and -not $bootAssets) {
      . (Join-Path $PSScriptRoot 'job-breakaway-launch.ps1')
      $dashboardIdentity=Get-LaunchProcessIdentity ([int]$after.DashboardPid)
      $proofRelative=$runRelative+'/dashboard-start-ownership.json'
      $proofPath=Get-KrmBoundedPath $production $proofRelative
      $ownership=@{
        schema_version='krm-start-ownership-v1';role='dashboard';transaction_id=$gate.transaction_id;
        lease_id=$gate.lease_id;fencing_generation=$gate.fencing_generation;bundle_sha256=$gate.bundle_sha256;
        config_identity_sha256=$gate.config_identity_sha256;launcher=$script:krmDashboardLaunch;
        services=@{dashboard=$dashboardIdentity};observed_at=[DateTime]::UtcNow.ToString('o')}
      if ($gate.g108_dashboard) {
        $stateRelative='.local/ro-stack/dashboard/state.json'
        $ownership.dashboard_state=@{path=$stateRelative;sha256=(Get-Sha256 (Get-KrmBoundedPath $production $stateRelative))}
      }
      if($KrmPhase -ceq 'web' -or $gate.g108_staging_root){
        if($script:krmCallerJobProof.caller_job_member -ne $false -or $script:krmCallerJobProof.caller_end_survival -cne 'PASS' -or $script:krmCallerJobProof.node.pid -ne $dashboardIdentity.pid -or $script:krmCallerJobProof.node.started_at -cne $dashboardIdentity.started_at){throw 'KRM_DASHBOARD_CALLER_OWNERSHIP_UNPROVEN'}
        $ownership.schema_version='krm-dashboard-caller-ownership-v2'
        $ownership.caller_job_proof=$script:krmCallerJobProof
        if($KrmWebRecovery){$ownership.admitted_tooling_sha=$gate.admitted_tooling_sha}
      }
      Write-LaunchEvidence $proofPath $ownership
      $record['job_independence']=@{path=$proofRelative;sha256=(Get-Sha256 $proofPath)}
    }
    foreach ($entry in $entries) {
      Assert-KrmNoReparse $entry.Target
      if ($entry.Deleted) { if (Test-Path -LiteralPath $entry.Target) { throw 'KRM_FINAL_DELETED_PATH_DRIFT' }; continue }
      if ((Get-Sha256 $entry.Target) -ne $entry.CandidateHash) { throw 'KRM_FINAL_HASH_MISMATCH' }
      $stream = [IO.File]::Open($entry.Target, [IO.FileMode]::Open, [IO.FileAccess]::ReadWrite, [IO.FileShare]::Read)
      try { $stream.Flush($true) } finally { $stream.Dispose() }
    }
    $failurePhase = 'FINALIZATION'
    Assert-KrmPayloadOwnership $production $gate
    Resume-WebWatchdog
    $record['runtime_after'] = $after
    $record['result'] = 'COMPLETE'
    Write-KrmDurableRecord $receiptFile $record
    return [ordered]@{ result = 'COMPLETE'; receipt = $receiptFile; runtime = $after }
  } catch {
    $failure = $_.Exception.Message
    $recovery = 'NOT_REQUIRED'
    $rollbackAttempted = $false
    # Only an exact, unchanged, healthy owned generation proves no stop occurred.
    # A partial stop or any uncertainty retains the original hold/REAUTH path.
    if ($dashboardStopped -and $gate.g108_dashboard -and $script:dashboardStopAttempted -eq $false -and
        $failurePhase -ceq 'DASHBOARD_STOP' -and $attempted.Count -eq 0) {
      try {
        Assert-KrmPayloadOwnership $production $gate
        $current=Get-Topology; Assert-Topology $current $before.NativePids
        if ($current.DashboardPid -ne $before.DashboardPid) { throw 'KRM_G108_DASHBOARD_GENERATION_CHANGED' }
        Assert-G108DashboardIdentity $gate.g108_dashboard (Get-LaunchProcessIdentity ([int]$current.DashboardPid))
        $dashboardStopped=$false
        $recovery='PROVEN_BEFORE_STOP_UNCHANGED'
      } catch { }
    }
    if ($dashboardStopped -and -not $gate.hunt_boot) {
      $rollbackAttempted = $true
      try {
        $script:oldStartRequired=$true; $script:oldStartHold=$true
        Assert-KrmPayloadOwnership $production $gate
        Suspend-WebWatchdog
        $current = Get-Topology
        Assert-Topology $current $before.NativePids -AllowDashboardDown
        Invoke-DashboardStop $current.DashboardPid
        Wait-ReauthOldStart
        foreach ($entry in $attempted) {
          Assert-KrmNoReparse $entry.Target
          Get-KrmBoundedPath $runRoot ("backup/" + $entry.Path) | Out-Null
          Assert-KrmPayloadOwnership $production $gate
          Restore-All -Entries @($entry) -RunRoot $runRoot
        }
        Assert-KrmPayloadOwnership $production $gate
        Invoke-DashboardStart
        Assert-Topology (Get-Topology) $before.NativePids
        if (-not (Test-Preimages $plan.Entries).pass) { throw 'KRM_ROLLBACK_PREIMAGE_VALIDATION_FAILED' }
        Confirm-ReauthRecovery
        $recovery = 'PREIMAGE_RESTORED'
      } catch { $recovery = "ROLLBACK_FAILED:$($_.Exception.Message)" }
    }
    $watchdogError = $null
    try {
      if ($script:watchdogChanged) { Assert-KrmPayloadOwnership $production $gate; Resume-WebWatchdog }
    } catch { $watchdogError = $_.Exception.Message }
    $failureReceipt = $null
    $receiptError = $null
    if ($intentWritten) {
      try {
        $failureReceipt = Get-KrmBoundedPath $runRoot ("failure-$([guid]::NewGuid().ToString('N')).json")
        $record['result'] = 'FAILED'
        $record['failure_phase'] = $failurePhase
        $record['error'] = $failure
        $record['automatic_rollback_attempted'] = $rollbackAttempted
        $record['automatic_rollback_result'] = $recovery
        $record['files_mutated'] = @($script:changedPaths)
        $record['files_restored'] = @($script:restoredPaths)
        $record['runtime_after'] = try { Get-Topology } catch { $null }
        $record['watchdog_recovery_error'] = $watchdogError
        if ($gate.g108_dashboard) { $record['watchdog_disposition']='DISABLED_BY_PC_DECISION'; $record['watchdog_prior_intent']='UNKNOWN' }
        $record['recovery_required'] = $true
        Write-KrmDurableRecord $failureReceipt $record
      } catch { $receiptError = $_.Exception.Message; $failureReceipt = $null }
    }
    return [ordered]@{ result = 'FAIL_CLOSED'; error = $failure; rollback = $recovery;
      failure_receipt = $failureReceipt; receipt_error = $receiptError;
      watchdog_recovery_error = $watchdogError; production_touched = $productionTouched }
  }
}

# G106 retains the interrupted rollback evidence. Only the current service starts.
function Assert-G106ServiceOwnership {
  if (-not $script:g106Gate) { throw 'G106_SERVICE_GATE_REQUIRED' }
  foreach ($ref in $script:g106Gate.control_files) {
    if ((Get-Sha256 (Get-KrmBoundedPath $plan.Production $ref.path)) -ine $ref.sha256) { throw 'G106_SERVICE_CONTROL_CHANGED' }
  }
  $claim=$script:g106Gate.executor_claim
  $parent=Get-CimInstance Win32_Process -Filter "ProcessId=$($claim.pid)" -ErrorAction Stop
  if (-not $parent -or -not $parent.CommandLine -or $parent.Name -ine 'node.exe') { throw 'G106_SERVICE_PARENT_LOST' }
  if ($script:g106Gate.previous) {
    $old=Get-KrmBoundedPath $plan.Production ('.local/ro-stack/krm-transactions/'+$V2Transaction+'/'+$script:g106Gate.previous.directory)
    $names=@(Get-ChildItem -LiteralPath $old -Force | ForEach-Object {$_.Name})
    if ($names.Count -ne 1 -or $names[0] -cne 'admission.json') { throw 'G106_SERVICE_PREVIOUS_NOT_ADMISSION_ONLY' }
  }
}
function Assert-G106ServiceFiles {
  Assert-G106ServiceOwnership
  foreach ($ref in $script:g106Gate.protected_files) {
    if ((Get-Sha256 (Get-KrmBoundedPath $plan.Production $ref.path)) -ine $ref.sha256) { throw 'G106_SERVICE_PAYLOAD_CHANGED' }
  }
  foreach ($file in $script:g106Gate.absent_files) {
    if (Test-Path -LiteralPath (Get-KrmBoundedPath $plan.Production $file)) { throw 'G106_SERVICE_UNEXPECTED_FILE' }
  }
  if ($TestMode) { throw 'G106_SERVICE_ISOLATED_ENTRY_STOP' }
  foreach ($name in @('login','char','map')) {
    $expected=$script:g106Gate.native_identity.$name
    $actual=Get-LaunchProcessIdentity ([int]$expected.pid)
    # Admission uses Win32_Process.CreationDate (microseconds), not the finer
    # Get-Process.StartTime ticks. Compare the same provider without a tolerance.
    $created=(Get-CimInstance Win32_Process -Filter "ProcessId=$($expected.pid)" -ErrorAction Stop).CreationDate
    if ($actual.in_any_job -ne $false -or $actual.executable_path -ine $expected.executable_path -or
        $actual.executable_sha256 -ine $expected.sha256 -or
        -not $created -or ([DateTimeOffset]$created) -ne ([DateTimeOffset]$expected.started_at)) { throw 'G106_SERVICE_NATIVE_CHANGED' }
  }
}
# Pure predicate evidence is retained on failure; Job membership alone is not ownership.
function Get-G106DashboardCallerCheck($Proof, $Identity) {
  $class = if ($Proof.after_activity.in_any_job -is [bool]) { if ($Proof.after_activity.in_any_job) { 'SELF_OWNED_JOB' } else { 'NO_JOB' } } else { 'UNKNOWN' }
  return [ordered]@{
    caller_exclusion=($Proof.caller_job_member -is [bool] -and $Proof.caller_job_member -eq $false -and $Proof.caller_job_member_before -is [bool] -and $Proof.caller_job_member_before -eq $false -and $Proof.caller_job_member_after -is [bool] -and $Proof.caller_job_member_after -eq $false)
    survival=($Proof.caller_end_survival -ceq 'PASS')
    ownership_class=($class -cin @('NO_JOB','SELF_OWNED_JOB') -and $Proof.ownership_state -ceq $class)
    same_generation=($Identity.pid -gt 0 -and $Proof.node.pid -eq $Identity.pid -and $Identity.started_at -and $Proof.node.started_at -ceq $Identity.started_at)
    current_job_known=($Identity.in_any_job -is [bool])
  }
}
# Read-only observation for the canonical executor's incident-bound reconciliation.
function Get-G106ReconciliationObservation([string]$Root, [int]$DashboardPid, [int]$OriginalParent, [int]$OriginalChild, [string]$Transaction) {
  $scriptPath=(Join-Path $Root 'ops/ro-stack/dashboard.mjs').Replace('/','\');$producers=@();$exited=@()
  foreach($node in @(Get-CimInstance Win32_Process -Filter "Name='node.exe'" -OperationTimeoutSec 5)) {
    if(-not $node.CommandLine){if($Transaction -ceq 'G145_APP_ICON_F35_20261010'){$current=@(Get-CimInstance Win32_Process -Filter ("ProcessId="+[int]$node.ProcessId) -OperationTimeoutSec 5 -ErrorAction Stop);if($current.Count -eq 0){$exited+=@{pid=$node.ProcessId;creation_date=$node.CreationDate;observed_absent_at=[DateTime]::UtcNow.ToString('o')};continue}};throw "REAUTH_NODE_IDENTITY_UNKNOWN:$($node.ProcessId)"}
    if($node.CommandLine -match '(?i)dashboard\.mjs(?:["\s]|$)') {
      if(-not $node.ExecutablePath -or $node.CommandLine.Replace('/','\').IndexOf($scriptPath,[StringComparison]::OrdinalIgnoreCase) -lt 0){throw 'REAUTH_FOREIGN_DASHBOARD_PRODUCER'}
      $producers += [int]$node.ProcessId
    }
  }
  $task=@(Get-ScheduledTask -TaskName 'GhostIslandRO-WebInfraWatchdog' -ErrorAction Stop)
  if($task.Count -ne 1 -or $task[0].Settings.Enabled){throw 'REAUTH_WATCHDOG_NOT_DISABLED'}
  $scheduler=New-Object -ComObject 'Schedule.Service'
  try {$scheduler.Connect();$taskPath=$task[0].TaskPath+$task[0].TaskName
    if(@($scheduler.GetRunningTasks(0)|Where-Object Path -eq $taskPath).Count){throw 'REAUTH_WATCHDOG_STILL_RUNNING'}
  } finally {if([Runtime.InteropServices.Marshal]::IsComObject($scheduler)){[void][Runtime.InteropServices.Marshal]::FinalReleaseComObject($scheduler)}}
  return @{identity=(Get-LaunchProcessIdentity $DashboardPid);producer_pids=@($producers);exited_nodes=@($exited)
    listener_pids=@(Get-NetTCPConnection -State Listen -ErrorAction Stop|Where-Object LocalPort -eq 8788|ForEach-Object {[int]$_.OwningProcess})
    watchdog_disabled=$true;actors_ended=(@(Get-CimInstance Win32_Process -Filter "ProcessId=$OriginalParent OR ProcessId=$OriginalChild" -OperationTimeoutSec 5).Count -eq 0)}
}
function Assert-G106RollbackContinuation($Gate, $Identity) {
  foreach($ref in $Gate.evidence){if((Get-Sha256 (Get-KrmBoundedPath $plan.Production $ref.path)) -ine $ref.sha256){throw 'G106_ROLLBACK_EVIDENCE_CHANGED'}}
  $lock=Read-GovernanceJson (Join-Path $plan.Production ('.local/ro-stack/krm-transactions/'+$V2Transaction+'/executor.lock.json'))
  if($lock.pid -ne $Gate.executor_claim.pid -or $lock.token -cne $Gate.executor_claim.token -or $lock.transaction_id -cne $V2Transaction){throw 'G106_ROLLBACK_PARENT_CHANGED'}
  if($Identity){
    if(-not $Identity.started_at -or ([DateTimeOffset]$Identity.started_at).UtcDateTime.Ticks -ne ([DateTimeOffset]$Gate.generation.started_at).UtcDateTime.Ticks){throw 'G106_ROLLBACK_GENERATION_CHANGED'}
    foreach($key in @('pid','executable_path','executable_sha256','parent_pid','account','in_any_job')){if([string]$Identity.$key -cne [string]$Gate.generation.$key){throw 'G106_ROLLBACK_GENERATION_CHANGED'}}
  }
}
function Invoke-G106DashboardRecovery {
  $isolated=$TestMode -and $RecoveryTestContextSha256 -match '^[A-Fa-f0-9]{64}$' -and
    [IO.Path]::GetFullPath($ProductionRoot).StartsWith([IO.Path]::GetTempPath(),[StringComparison]::OrdinalIgnoreCase)
  if ($Deploy -or $Rollback -or $Precheck -or $Manifest -or $ReceiptPath -or $ReceiptDirectory -or $KrmPhase -or $KrmTransaction -or
      $G95Transaction -or $G108DashboardRecovery -or $G108DashboardReconcile -or $KrmWebRecovery -or ($TestMode -and -not $isolated) -or $V2TestRunRoot -or
      ($RecoveryTestContextSha256 -and -not $isolated) -or
      $SimulateFailureAfter -or $SimulateStartFailure -or $SimulateDashboardDown -or
      (-not $isolated -and (((-not ($V2Transaction -ceq 'G106_WORLD_TREE_UI_20261008' -and $OwnerTaskId -ceq 'WORLD_TREE_INSTANT_SWITCH_20261008')) -and
      (-not ($V2Transaction -cin @('G114_WORLD_TREE_SERVICE_UI_20261009','G145_APP_ICON_F35_20261010') -and $OwnerTaskId -ceq 'HUNT_SETTINGS_V3_COMBAT_SUPPLY_REFACTOR_V1'))) -or
      [IO.Path]::GetFullPath($ProductionRoot).TrimEnd('\') -ine $canonicalProduction)) -or
      $RecoveryAdmissionSha256 -notmatch '^[A-Fa-f0-9]{64}$') { throw 'G106_SERVICE_ARGUMENTS' }
  $plan=@{Production=[IO.Path]::GetFullPath($ProductionRoot)}
  $serviceDir=if($V2Transaction -ceq 'G145_APP_ICON_F35_20261010'){'recovery/g145-dashboard-service-1'}elseif($V2Transaction -ceq 'G114_WORLD_TREE_SERVICE_UI_20261009'){'recovery/g114-dashboard-service-1'}else{'recovery/g106-dashboard-service-2'}
  $runRoot=Get-KrmBoundedPath $plan.Production ('.local/ro-stack/krm-transactions/'+$V2Transaction+'/'+$serviceDir)
  if ((Get-Sha256 (Join-Path $runRoot 'admission.json')) -ine $RecoveryAdmissionSha256) { throw 'G106_SERVICE_ADMISSION_HASH_CHANGED' }
  $record=@{schema_version='g106-dashboard-service-result-v1';transaction_id=$V2Transaction;admission_sha256=$RecoveryAdmissionSha256;failure_phase='ADMISSION'}
  try {
  $gateArgs=@('g106-service-gate',$plan.Production,$OwnerTaskId,$RecoveryAdmissionSha256,$V2Transaction)
  if ($isolated) { $gateArgs+=@('--isolated',$RecoveryTestContextSha256) }
  try {
    $ErrorActionPreference='Continue' # Preserve every native stderr line before rejecting its exit status.
    $output=& node (Join-Path $PSScriptRoot 'krm-web-only-executor.mjs') @gateArgs 2>&1 | Out-String
    $gateExit=$LASTEXITCODE
  } finally { $ErrorActionPreference='Stop' }
  if ($gateExit -ne 0) { throw "G106_SERVICE_ADMISSION_FAILED:$($output.Trim())" }
  $script:g106Gate=$output | ConvertFrom-Json
  $gate=$script:g106Gate
  $record.executor_claim=$gate.executor_claim;$record.failure_phase='PARENT'
  $self=Get-CimInstance Win32_Process -Filter "ProcessId=$PID" -ErrorAction Stop
  if ($PSVersionTable.PSVersion.Major -ne 5 -or $self.ParentProcessId -ne $gate.executor_claim.pid) { throw 'G106_SERVICE_PARENT_CHANGED' }
  $record.failure_phase='DEPENDENCIES'
  . (Join-Path $PSScriptRoot 'dashboard-caller-job.ps1')
  Assert-DashboardStartDependencies -ProductionRoot $plan.Production | Out-Null
  $record.failure_phase='FILES'
  Assert-G106ServiceFiles
  $record.failure_phase='TOPOLOGY'
  $before=Get-Topology
  Assert-Topology $before -ExpectedNativePids @($gate.native_identity.login.pid,$gate.native_identity.char.pid,$gate.native_identity.map.pid) -AllowDashboardDown
  if ($before.DashboardPid -ne 0 -or $before.Counts[3] -ne 0) { throw 'G106_SERVICE_ALREADY_RUNNING' }
  $record=@{schema_version='g106-dashboard-service-result-v1';transaction_id=$V2Transaction;lease_id=$gate.lease_id;
    fencing_generation=$gate.fencing_generation;admission_sha256=$RecoveryAdmissionSha256;executor_claim=$gate.executor_claim;
    max_attempts=1;claimed_at=[DateTime]::UtcNow.ToString('o');watchdog_disposition='DISABLED_BY_PC_DECISION';failure_phase='DRAIN'}
  Write-KrmDurableRecord (Join-Path $runRoot 'attempt.json') $record
    # A new real monotonic ten-minute observation; never import the old clock.
    Wait-ReauthOldStart
    Assert-G106ServiceFiles
    Write-KrmDurableRecord (Join-Path $runRoot 'launch-claim.json') $record
    $record.failure_phase='START'
    Invoke-DashboardStart
    Assert-G106ServiceFiles
    $after=Get-Topology
    Assert-Topology $after -ExpectedNativePids $before.NativePids
    $producer=Get-DashboardProducerSnapshot
    if (@($producer.pids).Count -ne 1 -or $producer.pids[0] -ne $after.DashboardPid -or $producer.listeners -ne 1) { throw 'G106_SERVICE_SINGLE_PRODUCER' }
    $task=@(Get-ScheduledTask -TaskName $watchdogName -ErrorAction Stop)
    if ($task.Count -ne 1 -or $task[0].Settings.Enabled) { throw 'REAUTH_WATCHDOG_NOT_DISABLED' }
    $identity=Get-LaunchProcessIdentity ([int]$after.DashboardPid)
    $checks=Get-G106DashboardCallerCheck $script:krmCallerJobProof $identity
    $record.caller_verification=@{proof=$script:krmCallerJobProof;current_identity=$identity;checks=$checks}
    if (@($checks.Values | Where-Object {$_ -ne $true}).Count) { throw 'G106_SERVICE_CALLER_SURVIVAL_UNPROVEN' }
    Confirm-ReauthRecovery
    $record.result='DASHBOARD_SERVICE_RESTORED_RELEASE_INCOMPLETE';$record.generation=$identity;$record.caller_job_proof=$script:krmCallerJobProof
    $record.health=$after
    Write-KrmDurableRecord (Join-Path $runRoot 'result.json') $record
    return $record
  } catch {
    $record.result='STOP_RECOVER';$record.error=$_.Exception.Message;$record.details=($_ | Out-String);$record.stack=$_.ScriptStackTrace
    $record.producer_identity_failure=$script:reauthOpaqueNode
    Write-KrmDurableRecord (Join-Path $runRoot 'failure.json') $record
    throw
  }
}
