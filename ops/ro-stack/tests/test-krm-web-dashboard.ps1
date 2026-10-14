$ErrorActionPreference='Stop'
$entry=Join-Path $PSScriptRoot '../deploy-dashboard-manifest.ps1'
$toolRoot=Split-Path -Parent ([IO.Path]::GetFullPath($entry))
$tokens=$null;$errors=$null;$ast=[Management.Automation.Language.Parser]::ParseFile($entry,[ref]$tokens,[ref]$errors)
if($errors.Count){throw 'ENTRY_PARSE_FAILED'}
foreach($statement in $ast.EndBlock.Statements){if($statement -is [Management.Automation.Language.FunctionDefinitionAst]){Invoke-Expression ($statement.Extent.Text.Replace('$PSScriptRoot',("'"+$toolRoot.Replace("'","''")+"'")))}}
. (Join-Path $toolRoot 'governance-json.ps1')
. (Join-Path $toolRoot 'krm-dashboard-phase.ps1')
. (Join-Path $toolRoot 'krm-dashboard-web-only.ps1')
$PSScriptRoot=$toolRoot
$manifestPolicy=Read-GovernanceJson (Join-Path $toolRoot '../../docs/project-control/web-manifest-safety-policy.json')
$canonicalProduction='C:\Users\Administrator\ghost-island-production\ro-stack'
$testRoot=Join-Path ([IO.Path]::GetTempPath()) ('krm-web-dispatch-'+[guid]::NewGuid().ToString('N'))
$TestMode=$true;$OwnerTaskId='fixture-owner';$V2Transaction='fixture-transaction'
$Precheck=$false;$Deploy=$true;$Rollback=$false;$SimulateFailureAfter=0
$script:fixtureDashboardPid=9000;$script:watchdogChanged=$false;$script:fixtureWatchdogEnabled=$true;$script:completePaths=$null
$ProductionRoot=Join-Path $testRoot 'production';$candidate=Join-Path $testRoot 'candidate'
$Manifest=Join-Path $testRoot 'manifest.json';$run=Join-Path $ProductionRoot '.local/ro-stack/dashboard/deploy-receipts/manifest-aaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa'
$control=Join-Path $ProductionRoot 'control.json';$rows=@();$paths=@('ops/ro-stack/dashboard.mjs','ops/ro-stack/dashboard/app.js','ops/ro-stack/dashboard/new-tree/nested/new.js')
function Check([bool]$Value,[string]$Reason){if(-not $Value){throw $Reason}}
try{
  $V2Transaction=$null;$G108DashboardRecovery=$true;$KrmTransaction='fixture-g108'
  Check ((Resolve-KrmEntryMode) -ceq 'g108') 'G108_RECOVERY_MODE'
  $G108DashboardRecovery=$false;$G108DashboardReconcile=$true
  Check ((Resolve-KrmEntryMode) -ceq 'g108-reconcile') 'G108_RECONCILE_MODE'
  $G108DashboardReconcile=$false;$KrmTransaction=$null;$V2Transaction='fixture-transaction'
  $PayloadBudgetMilliseconds=1;$script:krmPayloadClock=[Diagnostics.Stopwatch]::StartNew();Start-Sleep -Milliseconds 5
  try{Assert-KrmPayloadOwnership $testRoot @{};throw 'BUDGET_MUST_REJECT'}catch{Check ($_.Exception.Message -ceq 'KRM_PAYLOAD_BUDGET_EXCEEDED') 'BUDGET_ERROR'}
  $script:krmPayloadRecovery=$true
  try{Assert-KrmPayloadOwnership $testRoot @{};throw 'RECOVERY_AUTH_MUST_REJECT'}catch{Check ($_.Exception.Message -cne 'KRM_PAYLOAD_BUDGET_EXCEEDED' -and $_.Exception.Message -cne 'RECOVERY_AUTH_MUST_REJECT') 'RECOVERY_BUDGET_EXEMPT_AUTH_RETAINED'}
  $script:krmPayloadRecovery=$false
  $PayloadBudgetMilliseconds=0;$script:krmPayloadClock=$null
  foreach($rel in $paths){
    $source=Join-Path $candidate $rel;$target=Join-Path $ProductionRoot $rel
    New-Item -ItemType Directory -Force -Path (Split-Path $source) | Out-Null
    [IO.File]::WriteAllText($source,"export const candidate = 'new';")
    if($rel -ceq $paths[2]){$rows+=@{path=$rel;candidate_sha256=(Get-Sha256 $source);production_preimage='ABSENT'}}
    else{New-Item -ItemType Directory -Force -Path (Split-Path $target) | Out-Null;[IO.File]::WriteAllText($target,"export const original = 'old';")
      $rows+=@{path=$rel;candidate_sha256=(Get-Sha256 $source);production_preimage_sha256=(Get-Sha256 $target)}}
  }
  [IO.File]::WriteAllText($control,'{"retained":true}')
  $collision=Join-Path $testRoot 'retained-receipt.json'
  [IO.File]::WriteAllText($collision,'original receipt bytes')
  try{Write-Receipt $collision @{replacement=$true};throw 'RECEIPT_MUST_COLLIDE'}catch{Check ($_.Exception.Message -notmatch 'RECEIPT_MUST_COLLIDE') 'RECEIPT_COLLISION_ERROR'}
  Check (([IO.File]::ReadAllText($collision)) -ceq 'original receipt bytes') 'RECEIPT_COLLISION_BYTES'
  Check (@(Get-ChildItem -LiteralPath $testRoot -Filter '*.partial').Count -eq 0) 'RECEIPT_PARTIAL_CLEANUP'
  $realNodeJson=(Get-Item Function:Invoke-KrmNodeJson).ScriptBlock;$script:syncCalls=0
  function Invoke-KrmNodeJson([string[]]$Arguments,[string]$FailureCode){$script:syncCalls++;if($script:syncCalls -eq 2){throw 'TEST_POSTPUBLICATION_FSYNC_FAILURE'};return (& $realNodeJson $Arguments $FailureCode)}
  $syncFailureReceipt=Join-Path $testRoot 'sync-failure.json'
  try{Write-Receipt $syncFailureReceipt @{directory_fsync=$null};throw 'FSYNC_MUST_FAIL'}catch{Check ($_.Exception.Message -ceq 'TEST_POSTPUBLICATION_FSYNC_FAILURE') 'FSYNC_PRIMARY_ERROR'}
  Check (-not (Test-Path -LiteralPath $syncFailureReceipt)) 'FSYNC_NO_SUCCESS_RECEIPT'
  Set-Item Function:Invoke-KrmNodeJson $realNodeJson
  Write-GovernanceJson -Path $Manifest -Value @{candidate_commit=('a'*40);candidate_root=$candidate;production_root=$ProductionRoot;files=$rows}
  $gate=@{eligible=$true;transaction_id=$V2Transaction;owner_task_id=$OwnerTaskId;admission_manifest_sha256=(Get-Sha256 $Manifest);
    lease_id='fixture-lease';fencing_generation=43;run_root=$run;web_git_sha=('a'*40);native_git_sha=('b'*40);
    executor_claim=@{pid=$PID;transaction_id=$V2Transaction};control_files=@(@{path='control.json';sha256=(Get-Sha256 $control)})}
  # Only the gate transport is replaced. All PowerShell payload/receipt code is real;
  # the canonical Node gate has independent owned-attempt tests.
  function Invoke-WebOnlyGate([string]$Phase){return $gate}
  $result=Invoke-WebOnlyDashboard
  Check ($result.result -ceq 'CANDIDATE_ACTIVE') 'DEPLOY_RESULT'
  Check ((Get-Sha256 (Join-Path $run 'manifest.json')) -ceq (Get-Sha256 $Manifest)) 'RUN_ROOT_BINDING'
  $receipt=Read-GovernanceJson (Join-Path $run 'deploy-receipt.json')
  Check ($receipt.directory_fsync.phase -ceq 'BEFORE_PUBLICATION' -and $receipt.directory_fsync.result -in @('SKIPPED','SYNCED')) 'FSYNC_OUTCOME_RECORDED'
  if($receipt.directory_fsync.result -ceq 'SKIPPED'){Check ($receipt.directory_fsync.platform -ceq 'win32' -and $receipt.directory_fsync.code -in @('EPERM','EACCES','EISDIR','EINVAL','ENOTSUP')) 'FSYNC_REAL_SKIP_REASON'}
  Check ($receipt.transaction_id -ceq $V2Transaction -and $receipt.lease_id -ceq 'fixture-lease' -and $receipt.fencing_generation -eq 43) 'RECEIPT_TUPLE'
  foreach($row in $rows){Check ((Get-Sha256 (Join-Path $ProductionRoot $row.path)) -ceq $row.candidate_sha256) 'DEPLOYED_HASH'}
  $Deploy=$false;$Rollback=$true;$ReceiptPath=Join-Path $run 'deploy-receipt.json';$script:fixtureDashboardPid=9000
  # An interrupted restore leaves one preimage and one candidate. Normal rollback
  # refuses it; continuation admits both and finishes the same owned rollback.
  [IO.File]::Copy((Join-Path $run ('backup/'+$paths[0])),(Join-Path $ProductionRoot $paths[0]),$true)
  Remove-Item -LiteralPath (Join-Path $ProductionRoot $paths[2]) -Force
  try{$null=Read-Plan;throw 'NORMAL_ROLLBACK_MUST_REJECT'}catch{Check ($_.Exception.Message -like 'CURRENT_HASH_MISMATCH:*') 'NORMAL_ROLLBACK_MIXED_REJECTED'}
  $V2RollbackContinuation=$true
  $result=Invoke-WebOnlyDashboard
  Check ($result.result -ceq 'PREIMAGE_RESTORED') 'ROLLBACK_RESULT'
  foreach($row in $rows){if($row.production_preimage -ceq 'ABSENT'){Check (-not (Test-Path -LiteralPath (Join-Path $ProductionRoot $row.path))) 'RESTORED_ABSENT'}
    else{Check ((Get-Sha256 (Join-Path $ProductionRoot $row.path)) -ceq $row.production_preimage_sha256) 'RESTORED_HASH'}}
  $Deploy=$true;$Rollback=$false;$V2RollbackContinuation=$false;$ReceiptPath=$null
  $gate.run_root=Join-Path $ProductionRoot '.local/ro-stack/dashboard/deploy-receipts/manifest-bbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbb'
  $script:fixtureDashboardPid=9000;$SimulateFailureAfter=3;$nativeBefore=(Get-Topology).NativePids;$controlHash=Get-Sha256 $control
  try{$null=Invoke-WebOnlyDashboard;throw 'MID_DEPLOY_MUST_FAIL'}catch{$primaryFailure=$_;Check ($_.Exception.Message -ceq 'SIMULATED_MID_DEPLOY_FAILURE') 'PRIMARY_FAILURE_PRESERVED'}
  $failureFiles=@(Get-ChildItem -LiteralPath $gate.run_root -Filter 'failure-*.json');Check ($failureFiles.Count -eq 1) ('FAILURE_RECEIPT_COUNT:'+($primaryFailure.Exception.Data | Out-String))
  $failure=Read-GovernanceJson $failureFiles[0].FullName
  Check ($failure.rollback.result -ceq 'PREIMAGE_RESTORED' -and $failure.rollback.preimages.pass -eq $true -and $failure.dashboard_stopped -eq $false) 'AUTO_ROLLBACK_RECEIPT'
  Check ((Get-Sha256 $control) -ceq $controlHash) 'AUTO_ROLLBACK_CONTROL_RETAINED'
  Check (@(Compare-Object $nativeBefore (Get-Topology).NativePids).Count -eq 0 -and -not $script:watchdogChanged -and $script:fixtureWatchdogEnabled -and (Get-Topology).DashboardPid -gt 0 -and $failure.watchdog.enabled) 'AUTO_ROLLBACK_RUNTIME'
  Check (-not (Test-Path -LiteralPath (Join-Path $ProductionRoot 'ops/ro-stack/dashboard/new-tree'))) 'OWNED_EMPTY_DIRECTORIES_REMOVED'
  Check (-not (Test-Path -LiteralPath (Join-Path $gate.run_root 'deploy-receipt.json'))) 'FAILED_NO_SUCCESS_RECEIPT'
  $SimulateFailureAfter=0;$Deploy=$false;$Rollback=$true;$V2RollbackContinuation=$true;$plan=Read-Plan;$runRoot=$gate.run_root
  $script:webOnlyPrechange=Read-GovernanceJson (Join-Path $runRoot 'prechange.json');$script:webOnlyPrechangeHash=Get-Sha256 (Join-Path $runRoot 'prechange.json')
  foreach($entry in $plan.Entries){New-Item -ItemType Directory -Force -Path (Split-Path $entry.Target) | Out-Null;[IO.File]::WriteAllBytes($entry.Target,[IO.File]::ReadAllBytes((Join-Path $candidate $entry.Path)))}
  $realReplace=(Get-Item Function:Replace-FileAtomic).ScriptBlock;$script:cutRollback=$true
  function Replace-FileAtomic([string]$Source,[string]$Target){& $realReplace $Source $Target;if($script:cutRollback){$script:cutRollback=$false;throw 'MID_ROLLBACK_CUT'}}
  try{$null=Restore-WebOnlyPreimages;throw 'ROLLBACK_CUT_MUST_FAIL'}catch{Check ($_.Exception.Message -ceq 'MID_ROLLBACK_CUT') 'ROLLBACK_CUT_ERROR'}
  Check (-not (Test-Preimages $plan.Entries).pass) 'PARTIAL_ROLLBACK_EXISTS'
  Set-Item Function:Replace-FileAtomic $realReplace
  $null=Restore-WebOnlyPreimages;$null=Restore-WebOnlyPreimages
  Check ((Test-Preimages $plan.Entries).pass) 'ROLLBACK_REENTRY'
  # Candidate start fails once; recovery starts the original and restores watchdog.
  $Deploy=$true;$Rollback=$false;$V2RollbackContinuation=$false;$SimulateFailureAfter=0
  $gate.run_root=Join-Path $ProductionRoot '.local/ro-stack/dashboard/deploy-receipts/manifest-cccccccccccccccccccccccccccccccc'
  $script:fixtureDashboardPid=9000;$SimulateStartFailure=$true;$script:simulatedStartFailureConsumed=$false
  try{$null=Invoke-WebOnlyDashboard;throw 'START_MUST_FAIL'}catch{Check ($_.Exception.Message -ceq 'SIMULATED_DASHBOARD_START_FAILURE') 'START_PRIMARY_ERROR'}
  $startFailure=Read-GovernanceJson @(Get-ChildItem -LiteralPath $gate.run_root -Filter 'failure-*.json')[0].FullName
  Check ($startFailure.phase -ceq 'DASHBOARD_START' -and $startFailure.rollback.result -ceq 'PREIMAGE_RESTORED' -and $startFailure.watchdog.enabled -and -not $startFailure.dashboard_stopped) 'START_AUTO_RECOVERY'
  $SimulateStartFailure=$false
  # A running candidate with failed health is stopped before restoring old files.
  $realStart=(Get-Item Function:Invoke-DashboardStart).ScriptBlock;$realTopology=(Get-Item Function:Get-Topology).ScriptBlock
  $script:startCalls=0;$script:badHealth=$false
  function Invoke-DashboardStart {& $realStart;$script:startCalls++;$script:badHealth=$script:startCalls -eq 1}
  function Get-Topology {$state=& $realTopology;if($script:badHealth){$state.Health=$false};return $state}
  $gate.run_root=Join-Path $ProductionRoot '.local/ro-stack/dashboard/deploy-receipts/manifest-dddddddddddddddddddddddddddddddd'
  $script:fixtureDashboardPid=9000
  try{$null=Invoke-WebOnlyDashboard;throw 'HEALTH_MUST_FAIL'}catch{Check ($_.Exception.Message -ceq 'RUNTIME_HEALTH_FAILED') 'HEALTH_PRIMARY_ERROR'}
  $healthFailure=Read-GovernanceJson @(Get-ChildItem -LiteralPath $gate.run_root -Filter 'failure-*.json')[0].FullName
  Check ($script:startCalls -eq 2 -and $healthFailure.rollback.result -ceq 'PREIMAGE_RESTORED' -and $healthFailure.rollback.topology.Health -and $script:fixtureWatchdogEnabled) 'HEALTH_AUTO_RECOVERY'
  Set-Item Function:Invoke-DashboardStart $realStart;Set-Item Function:Get-Topology $realTopology
  # Recovery can fail after restarting Dashboard; recorded state must be actual.
  $realResume=(Get-Item Function:Resume-WebWatchdog).ScriptBlock
  function Resume-WebWatchdog {throw 'TEST_WATCHDOG_RESTORE_FAILURE'}
  $gate.run_root=Join-Path $ProductionRoot '.local/ro-stack/dashboard/deploy-receipts/manifest-eeeeeeeeeeeeeeeeeeeeeeeeeeeeeeee'
  $script:fixtureDashboardPid=9000;$SimulateStartFailure=$true;$script:simulatedStartFailureConsumed=$false
  try{$null=Invoke-WebOnlyDashboard;throw 'RECOVERY_MUST_FAIL'}catch{Check ($_.Exception.Message -ceq 'SIMULATED_DASHBOARD_START_FAILURE') 'RECOVERY_PRIMARY_ERROR'}
  $recoveryFailure=Read-GovernanceJson @(Get-ChildItem -LiteralPath $gate.run_root -Filter 'failure-*.json')[0].FullName
  Check ($recoveryFailure.rollback.result -ceq 'FAILED' -and $recoveryFailure.rollback.error -ceq 'TEST_WATCHDOG_RESTORE_FAILURE' -and -not $recoveryFailure.dashboard_stopped -and -not $recoveryFailure.watchdog.enabled -and $recoveryFailure.runtime_observed.DashboardPid -gt 0) 'RECOVERY_ACTUAL_STATE'
  Set-Item Function:Resume-WebWatchdog $realResume;$SimulateStartFailure=$false
  # Formal named recovery entry, without a deploy receipt, is safely repeatable.
  $Deploy=$false;$Rollback=$true;$V2PayloadRecovery=$true;$ReceiptPath=$null
  $snapshot=Join-Path $gate.run_root 'prechange.json';$relativeRun=$gate.run_root.Substring($ProductionRoot.Length+1).Replace('\','/')
  $gate.payload_recovery=@{prechange=@{path=($relativeRun+'/prechange.json');sha256=(Get-Sha256 $snapshot)};receipt_path=($relativeRun+'/payload-recovery-1.receipt.json');attempt=@{path='fixture-attempt';sha256=('a'*64)}}
  $result=Invoke-WebOnlyDashboard
  Check ($result.result -ceq 'PREIMAGE_RESTORED' -and $script:fixtureWatchdogEnabled -and -not (Test-Path -LiteralPath (Join-Path $gate.run_root 'deploy-receipt.json'))) 'FORMAL_RECOVERY_NO_DEPLOY_RECEIPT'
  $gate.payload_recovery.receipt_path=$relativeRun+'/payload-recovery-2.receipt.json'
  $result=Invoke-WebOnlyDashboard
  Check ($result.result -ceq 'PREIMAGE_RESTORED' -and (Test-Preimages (Read-Plan).Entries).pass) 'FORMAL_RECOVERY_REENTRY'
  # Interrupt automatic recovery and then interrupt the formal continuation.
  $Deploy=$true;$Rollback=$false;$V2PayloadRecovery=$false
  $gate.run_root=Join-Path $ProductionRoot '.local/ro-stack/dashboard/deploy-receipts/manifest-ffffffffffffffffffffffffffffffff'
  $script:fixtureDashboardPid=9000;$SimulateStartFailure=$true;$script:simulatedStartFailureConsumed=$false;$script:cutRollback=$true
  function Replace-FileAtomic([string]$Source,[string]$Target){& $realReplace $Source $Target;if($script:cutRollback -and $Source.Contains('backup')){$script:cutRollback=$false;throw 'TEST_INTERRUPTED_RECOVERY'}}
  try{$null=Invoke-WebOnlyDashboard;throw 'CUT_MUST_FAIL'}catch{Check ($_.Exception.Message -ceq 'SIMULATED_DASHBOARD_START_FAILURE') 'CUT_PRIMARY_ERROR'}
  $cutFailure=Read-GovernanceJson @(Get-ChildItem -LiteralPath $gate.run_root -Filter 'failure-*.json')[0].FullName
  Check ($cutFailure.rollback.result -ceq 'FAILED' -and $cutFailure.dashboard_stopped -and -not $cutFailure.watchdog.enabled) 'CUT_AUTO_RECOVERY'
  $SimulateStartFailure=$false;$Deploy=$false;$Rollback=$true;$V2PayloadRecovery=$true;$script:cutRollback=$true
  $relativeRun=$gate.run_root.Substring($ProductionRoot.Length+1).Replace('\','/')
  $gate.payload_recovery=@{prechange=@{path=($relativeRun+'/prechange.json');sha256=(Get-Sha256 (Join-Path $gate.run_root 'prechange.json'))};receipt_path=($relativeRun+'/payload-recovery-1.receipt.json');attempt=@{path='fixture-attempt';sha256=('b'*64)}}
  try{$null=Invoke-WebOnlyDashboard;throw 'CONTINUATION_CUT_MUST_FAIL'}catch{Check ($_.Exception.Message -ceq 'TEST_INTERRUPTED_RECOVERY') 'CONTINUATION_CUT'}
  Set-Item Function:Replace-FileAtomic $realReplace;$gate.payload_recovery.receipt_path=$relativeRun+'/payload-recovery-2.receipt.json'
  $result=Invoke-WebOnlyDashboard
  Check ($result.result -ceq 'PREIMAGE_RESTORED' -and (Test-Preimages (Read-Plan).Entries).pass -and $script:fixtureWatchdogEnabled) 'FORMAL_PARTIAL_RECOVERY_REENTRY'
  $V2PayloadRecovery=$false
  $Deploy=$true;$Rollback=$false;$V2RollbackContinuation=$false;$SimulateFailureAfter=0
  function Invoke-WebOnlyGate([string]$Phase){throw 'TEST_GATE_REJECTED'}
  try{$null=Invoke-WebOnlyDashboard;throw 'GATE_MUST_REJECT'}catch{Check ($_.Exception.Message -ceq 'TEST_GATE_REJECTED') 'GATE_ERROR'}
  foreach($row in $rows){if($row.production_preimage -ceq 'ABSENT'){Check (-not (Test-Path -LiteralPath (Join-Path $ProductionRoot $row.path))) 'REJECTED_ABSENT'}
    else{Check ((Get-Sha256 (Join-Path $ProductionRoot $row.path)) -ceq $row.production_preimage_sha256) 'REJECTED_NO_MUTATION'}}
  @{pass=$true;checks=@('owned-gate-before-payload','exact-run-root','receipt-tuple','deploy-hashes','rollback-hashes','auto-rollback-with-ADD','empty-directory-cleanup','start-failure','health-failure','recovery-failure-actual-state','formal-recovery-reentry','formal-partial-reentry','native-control-retained','actual-fsync-failure','recovery-budget-exempt','rejection-unchanged');production_touched=$false} | ConvertTo-Json -Compress
}finally{
  $resolved=[IO.Path]::GetFullPath($testRoot)
  if(-not $resolved.StartsWith([IO.Path]::GetTempPath(),[StringComparison]::OrdinalIgnoreCase)){throw 'TEST_CLEANUP_OUTSIDE_TEMP'}
  if(Test-Path -LiteralPath $resolved){Remove-Item -LiteralPath $resolved -Recurse -Force}
}
