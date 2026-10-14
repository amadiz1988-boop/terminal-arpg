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
$script:fixtureDashboardPid=9000;$script:watchdogChanged=$false;$script:completePaths=$null
$ProductionRoot=Join-Path $testRoot 'production';$candidate=Join-Path $testRoot 'candidate'
$Manifest=Join-Path $testRoot 'manifest.json';$run=Join-Path $ProductionRoot '.local/ro-stack/dashboard/deploy-receipts/manifest-aaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa'
$control=Join-Path $ProductionRoot 'control.json';$rows=@();$paths=@('ops/ro-stack/dashboard.mjs','ops/ro-stack/dashboard/app.js')
function Check([bool]$Value,[string]$Reason){if(-not $Value){throw $Reason}}
try{
  foreach($rel in $paths){
    $source=Join-Path $candidate $rel;$target=Join-Path $ProductionRoot $rel
    New-Item -ItemType Directory -Force -Path (Split-Path $source),(Split-Path $target) | Out-Null
    [IO.File]::WriteAllText($source,"export const candidate = 'new';")
    [IO.File]::WriteAllText($target,"export const original = 'old';")
    $rows+=@{path=$rel;candidate_sha256=(Get-Sha256 $source);production_preimage_sha256=(Get-Sha256 $target)}
  }
  [IO.File]::WriteAllText($control,'{"retained":true}')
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
  Check ($receipt.transaction_id -ceq $V2Transaction -and $receipt.lease_id -ceq 'fixture-lease' -and $receipt.fencing_generation -eq 43) 'RECEIPT_TUPLE'
  foreach($row in $rows){Check ((Get-Sha256 (Join-Path $ProductionRoot $row.path)) -ceq $row.candidate_sha256) 'DEPLOYED_HASH'}
  $Deploy=$false;$Rollback=$true;$ReceiptPath=Join-Path $run 'deploy-receipt.json';$script:fixtureDashboardPid=9000
  $result=Invoke-WebOnlyDashboard
  Check ($result.result -ceq 'PREIMAGE_RESTORED') 'ROLLBACK_RESULT'
  foreach($row in $rows){Check ((Get-Sha256 (Join-Path $ProductionRoot $row.path)) -ceq $row.production_preimage_sha256) 'RESTORED_HASH'}
  $Deploy=$true;$Rollback=$false;$ReceiptPath=$null
  function Invoke-WebOnlyGate([string]$Phase){throw 'TEST_GATE_REJECTED'}
  try{$null=Invoke-WebOnlyDashboard;throw 'GATE_MUST_REJECT'}catch{Check ($_.Exception.Message -ceq 'TEST_GATE_REJECTED') 'GATE_ERROR'}
  foreach($row in $rows){Check ((Get-Sha256 (Join-Path $ProductionRoot $row.path)) -ceq $row.production_preimage_sha256) 'REJECTED_NO_MUTATION'}
  @{pass=$true;checks=@('owned-gate-before-payload','exact-run-root','receipt-tuple','deploy-hashes','rollback-hashes','rejection-unchanged');production_touched=$false} | ConvertTo-Json -Compress
}finally{
  $resolved=[IO.Path]::GetFullPath($testRoot)
  if(-not $resolved.StartsWith([IO.Path]::GetTempPath(),[StringComparison]::OrdinalIgnoreCase)){throw 'TEST_CLEANUP_OUTSIDE_TEMP'}
  if(Test-Path -LiteralPath $resolved){Remove-Item -LiteralPath $resolved -Recurse -Force}
}
