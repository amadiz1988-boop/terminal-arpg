$ErrorActionPreference = 'Stop'
$tokens = $null; $parseErrors = $null
$scriptPath = Join-Path $PSScriptRoot '..\native-runtime-adapter.ps1'
$ast = [System.Management.Automation.Language.Parser]::ParseFile($scriptPath,[ref]$tokens,[ref]$parseErrors)
if ($parseErrors.Count) { throw 'ADAPTER_PARSE_FAILED' }
$function = $ast.Find({ param($node) $node -is [System.Management.Automation.Language.FunctionDefinitionAst] -and
  $node.Name -eq 'Assert-NativeLeaseOwned' },$true)
if (-not $function) { throw 'LEASE_GUARD_ABSENT' }
Invoke-Expression $function.Extent.Text
$owner = [string]::Concat([char[]]@(0x46,0xFF5C,0x4D,0x31,0x20,0x6700,0x7D42,0x6574,0x5408))
$leaseId = 'post-debt-test-lease'
$fixtureRoot = Join-Path $env:TEMP 'post-debt-adapter-fixture'
$script:lease = [pscustomobject]@{ lease_id=$leaseId; owner_task_id=$owner; status='ACTIVE';
  promotion_mode='POST_DEBT_GOVERNED_SUCCESSOR_V1'; generation='POST_DEBT_SUCCESSOR';
  native_deploy_git_sha='ac00001cb53bb013e52712329bbfae4539739380' }
$script:pending = [pscustomobject]@{ lease_id=$leaseId; owner_task_id=$owner;
  project_control_decision_id='CI-824-TW:M1_FINAL_UI_ACCEPTANCE_CLOSURE_V1:POST_DEBT_SUCCESSOR_DEPLOY' }
$script:state = [pscustomobject]@{ production_drift='OPEN'; drift_reason='POST_DEBT_SUCCESSOR_PENDING' }
function Read-GovernanceJson([string]$Path) {
  if ($Path -like '*production-deployment-lease*') { return $script:lease }
  if ($Path -like '*post-debt-successor.pending.json') { return $script:pending }
  if ($Path -like '*first-github-first-promotion.pending.json') { return $script:pending }
  if ($Path -like '*production-deployment-state.json') { return $script:state }
  throw 'WRONG_PENDING_PATH'
}
Assert-NativeLeaseOwned $fixtureRoot $owner $leaseId
Write-Output 'PASS exact post-debt lease admitted'
function Expect-Denied([scriptblock]$Mutation) {
  & $Mutation
  try { Assert-NativeLeaseOwned $fixtureRoot $owner $leaseId; throw 'UNEXPECTED_ADMISSION' }
  catch { if ($_.Exception.Message -ne 'NATIVE_LEASE_NOT_OWNED') { throw } }
}
Expect-Denied { $script:lease.owner_task_id = 'OTHER' }
Write-Output 'PASS wrong owner denied'
$script:lease.owner_task_id = $owner
Expect-Denied { $script:pending.project_control_decision_id = 'OTHER' }
Write-Output 'PASS wrong decision denied'
$script:pending.project_control_decision_id = 'CI-824-TW:M1_FINAL_UI_ACCEPTANCE_CLOSURE_V1:POST_DEBT_SUCCESSOR_DEPLOY'
Expect-Denied { $script:lease.native_deploy_git_sha = '6b87b345f18049d4cbba6d68cc1fee0447f6081e' }
Write-Output 'PASS wrong Native candidate denied'
$script:lease.native_deploy_git_sha = 'ac00001cb53bb013e52712329bbfae4539739380'
Expect-Denied { $script:state.production_drift = 'CLOSED' }
Write-Output 'PASS non-pending state denied'
$script:state.production_drift = 'OPEN'
$script:state.drift_reason = 'FIRST_PROMOTION_PENDING_FINAL_RECEIPT'
$script:lease.promotion_mode = 'FIRST_GITHUB_FIRST_PROMOTION'
Assert-NativeLeaseOwned $fixtureRoot $owner $leaseId
Write-Output 'PASS existing first-promotion lease semantics unchanged'
