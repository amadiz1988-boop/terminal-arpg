param([Parameter(Mandatory=$true)][string]$ManifestFile,[switch]$OmitDeletion)
$ErrorActionPreference='Stop'
$toolRoot=[IO.Path]::GetFullPath((Join-Path $PSScriptRoot '../..'))
$entry=Join-Path $toolRoot 'deploy-dashboard-manifest.ps1'
$tokens=$null;$errors=$null;$ast=[Management.Automation.Language.Parser]::ParseFile($entry,[ref]$tokens,[ref]$errors)
if($errors.Count){throw 'ENTRY_PARSE_FAILED'}
foreach($statement in $ast.EndBlock.Statements){if($statement -is [Management.Automation.Language.FunctionDefinitionAst]){Invoke-Expression ($statement.Extent.Text.Replace('$PSScriptRoot',("'"+$toolRoot.Replace("'","''")+"'")))}}
. (Join-Path $toolRoot 'governance-json.ps1')
. (Join-Path $toolRoot 'krm-dashboard-phase.ps1')
$web=[IO.File]::ReadAllText((Join-Path $toolRoot 'krm-dashboard-web-only.ps1'))
if($OmitDeletion){
  $anchor='Remove-Item -LiteralPath $entry.Target -Force'
  if(-not $web.Contains($anchor)){throw 'DELETION_MUTATION_ANCHOR'}
  $web=$web.Replace($anchor,'$null = $entry.Target')
  [Console]::Error.WriteLine('RETIRED_MUTANT_APPLIED')
}
Invoke-Expression $web
$PSScriptRoot=$toolRoot
$manifestPolicy=Read-GovernanceJson (Join-Path $toolRoot '../../docs/project-control/web-manifest-safety-policy.json')
$canonicalProduction='C:\Users\Administrator\ghost-island-production\ro-stack'
$TestMode=$true;$OwnerTaskId='fixture-owner';$V2Transaction='RETIRED';$Deploy=$true;$Rollback=$false
$SimulateFailureAfter=0;$Manifest=$ManifestFile
$data=Read-GovernanceJson $Manifest;$ProductionRoot=$data.production_root
$script:fixtureDashboardPid=9000;$script:watchdogChanged=$false;$script:fixtureWatchdogEnabled=$true;$script:completePaths=$null
$run=Join-Path $ProductionRoot '.local/ro-stack/dashboard/deploy-receipts/manifest-aaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa'
$control=Join-Path $ProductionRoot 'control.json';[IO.File]::WriteAllText($control,'{"untouched":true}')
$gate=@{eligible=$true;transaction_id=$V2Transaction;owner_task_id=$OwnerTaskId;admission_manifest_sha256=(Get-Sha256 $Manifest);
  lease_id='fixture-lease';fencing_generation=42;run_root=$run;web_git_sha=$data.web_git_sha;native_git_sha=('b'*40);
  executor_claim=@{pid=$PID;transaction_id=$V2Transaction};control_files=@(@{path='control.json';sha256=(Get-Sha256 $control)})}
# Only the gate transport/topology is substituted, as in test-krm-web-dashboard.ps1.
# Read-Plan invokes the real Node schema/scope checker; staging, writes, backups and recovery are real.
function Invoke-WebOnlyGate([string]$Phase){return $gate}
function Check([bool]$Value,[string]$Reason){if(-not $Value){throw $Reason}}
function Inventory {
  return @(foreach($dir in @('ops','public')){Get-ChildItem -LiteralPath (Join-Path $ProductionRoot $dir) -Recurse -File | ForEach-Object {$_.FullName.Substring($ProductionRoot.Length+1).Replace('\','/')}} | Sort-Object)
}
$before=Inventory
$original=@{};foreach($p in $before){$original[$p]=Get-Sha256 (Join-Path $ProductionRoot $p)}
$result=Invoke-WebOnlyDashboard
Check ($result.result -ceq 'CANDIDATE_ACTIVE') 'DEPLOY_RESULT'
$after=Inventory
foreach($r in $data.removed_files){
  Check (-not (Test-Path -LiteralPath (Join-Path $ProductionRoot $r.path))) 'RETIRED_STILL_PRESENT'
  Check ((Get-Sha256 (Join-Path $run ('backup/'+$r.path))) -ceq $r.before_sha256) 'DELETION_BACKUP'
}
foreach($p in $after){
  $row=@($data.files | Where-Object {$_.path -ceq $p})
  $expected=if($row.Count){$row[0].sha256}else{$original[$p]}
  Check ((Get-Sha256 (Join-Path $ProductionRoot $p)) -ceq $expected) 'UNLISTED_BYTES_CHANGED'
}
# Normal rollback must accept the candidate's expected absence and restore exact bytes.
$Deploy=$false;$Rollback=$true;$ReceiptPath=Join-Path $run 'deploy-receipt.json'
$result=Invoke-WebOnlyDashboard
Check ($result.result -ceq 'PREIMAGE_RESTORED') 'ROLLBACK_RESULT'
foreach($p in $before){Check ((Get-Sha256 (Join-Path $ProductionRoot $p)) -ceq $original[$p]) 'ROLLBACK_BYTES'}
$restored=Inventory
# Reuse the same payload on a fresh owned run; fail after a deletion and restore all preimages.
$Deploy=$true;$Rollback=$false;$ReceiptPath=$null;$SimulateFailureAfter=$data.files.Count+1
$gate.run_root=Join-Path $ProductionRoot '.local/ro-stack/dashboard/deploy-receipts/manifest-bbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbb'
try{$null=Invoke-WebOnlyDashboard;throw 'MID_DELETE_MUST_FAIL'}catch{Check ($_.Exception.Message -ceq 'SIMULATED_MID_DEPLOY_FAILURE') ('MID_DELETE_ERROR:'+$_)}
$failure=Read-GovernanceJson @(Get-ChildItem -LiteralPath $gate.run_root -Filter 'failure-*.json')[0].FullName
Check ($failure.rollback.result -ceq 'PREIMAGE_RESTORED') 'DELETE_AUTO_RECOVERY'
foreach($p in $before){Check ((Get-Sha256 (Join-Path $ProductionRoot $p)) -ceq $original[$p]) 'AUTO_RECOVERY_BYTES'}
# Drift is rejected before payload or lifecycle mutation.
$SimulateFailureAfter=0
$gate.run_root=Join-Path $ProductionRoot '.local/ro-stack/dashboard/deploy-receipts/manifest-cccccccccccccccccccccccccccccccc'
$drift=Join-Path $ProductionRoot $data.removed_files[0].path
[IO.File]::WriteAllText($drift,'third-party drift')
try{$null=Invoke-WebOnlyDashboard;throw 'DRIFT_MUST_FAIL'}catch{Check ($_.Exception.Message -like 'CURRENT_HASH_MISMATCH:*') ('DRIFT_ERROR:'+$_)}
Check (([IO.File]::ReadAllText($drift)) -ceq 'third-party drift') 'DRIFT_RETAINED'
Check (-not (Test-Path -LiteralPath $gate.run_root)) 'DRIFT_NO_RUN'
Check ((Get-Sha256 $control) -ceq $gate.control_files[0].sha256) 'CONTROL_RETAINED'
@{pass=$true;before=$before;after=$after;restored=$restored;deleted_count=$data.removed_files.Count;rollback='PASS';automatic_recovery='PASS';drift='REFUSED'} | ConvertTo-Json -Depth 10 -Compress
