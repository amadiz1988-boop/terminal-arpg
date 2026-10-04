[CmdletBinding()]
param([switch]$ReauthGateOnly)
if ($ReauthGateOnly) {
  $ErrorActionPreference='Stop'
  $manifest=Get-Content -LiteralPath (Join-Path $PSScriptRoot '../deploy-dashboard-manifest.ps1') -Raw
  $phase=Get-Content -LiteralPath (Join-Path $PSScriptRoot '../krm-dashboard-phase.ps1') -Raw
  $tokens=$null; $errors=$null
  $ast=[Management.Automation.Language.Parser]::ParseInput($manifest,[ref]$tokens,[ref]$errors)
  if ($errors.Count) { throw 'MANIFEST_PARSE_FAILED' }
  foreach ($name in @('Get-RecoveryClock','Assert-PayloadBudget','Assert-RecoveryOwnership','Get-DashboardProducerSnapshot','Assert-ReauthQuiescence','Assert-ReauthDrainClock','Wait-ReauthOldStart','Assert-ReauthOldStart','Invoke-DashboardStop','Invoke-DashboardStart','Resume-WebWatchdog')) {
    $def=$ast.FindAll({param($n) $n -is [Management.Automation.Language.FunctionDefinitionAst] -and $n.Name -ceq $name},$false)
    if ($def.Count -ne 1) { throw "FUNCTION_NOT_UNIQUE:$name" }; . ([scriptblock]::Create($def[0].Extent.Text))
  }
  function Get-RecoveryClock { @{ms=[long]$script:fixtureDrainMilliseconds;utc=([DateTimeOffset]'2026-10-05T00:00:00Z').UtcDateTime.AddMilliseconds($script:fixtureDrainMilliseconds)} }
  function Assert-V2Ownership {}
  function Assert-KrmPayloadOwnership($Root,$Gate) {}
  function Get-DashboardProducerSnapshot { @{pids=@();listeners=0} }
  function Get-Topology { @{DashboardPid=0;NativePids=@(1,2,3)} }
  function Assert-Topology {}
  function Test-Preimages { @{pass=$true} }
  function Restore-All { $script:restores++ }
  function Enable-ScheduledTask { $script:enabled++ }
  function Assert-Test([bool]$Value,[string]$Reason) { if (-not $Value) { throw $Reason } }
  $latch='$script:oldStartRequired=$true; $script:oldStartHold=$true'
  function Route([string]$Text,[int]$Start) {
    $begin=$Text.IndexOf($latch,$Start,[StringComparison]::Ordinal)
    $end=$Text.IndexOf('Invoke-DashboardStart',$begin,[StringComparison]::Ordinal)
    if ($begin -lt 0 -or $end -lt 0) { throw 'OLD_START_ROUTE_MISSING' }
    return $Text.Substring($begin,$end-$begin+'Invoke-DashboardStart'.Length)
  }
  $rollback=$manifest.IndexOf("`$failurePhase = 'ROLLBACK_DASHBOARD_STOP'")
  $routes=@(
    (Route $manifest ($manifest.LastIndexOf($latch,$rollback))),
    (Route $manifest ($manifest.IndexOf('  $failure =',$rollback))),
    (Route $phase ($phase.IndexOf('function Invoke-KrmDashboardReverse'))),
    (Route $phase ($phase.IndexOf("    `$failure = `$_.Exception.Message")))
  )
  $TestMode=$true; $KrmTransaction='fixture'; $script:krmRestoreGate=@{}; $gate=@{}
  $plan=@{Production='isolated';Entries=@()}; $production='isolated'; $runRoot='isolated'
  $before=@{DashboardPid=0;NativePids=@(1,2,3)}; $entries=@(); $attempted=@(); $SimulateFailureAfter=0
  foreach ($route in $routes) {
    foreach ($fail in @($false,$true)) {
      $script:oldStartRequired=$false; $script:oldStartHold=$false; $script:oldStartFault=$false; $script:oldStartDrain=$null
      $script:fixtureDrainMilliseconds=0; $script:fixtureDashboardPid=0; $script:restores=0
      $PayloadBudgetMilliseconds=$(if ($fail) {779999} else {1740000})
      function Suspend-WebWatchdog {}
      $errorText=$null; try { . ([scriptblock]::Create($route)) } catch { $errorText=$_.Exception.Message }
      if ($fail) {
        Assert-Test ($errorText -match 'REAUTH_RECOVERY_BUDGET_EXHAUSTED') "WRONG_ROUTE_FAILURE:$errorText"
        Assert-Test ($script:fixtureDashboardPid -eq 0 -and $script:restores -eq 0) 'FAILED_GATE_RESTORED_OR_STARTED'
      } else {
        Assert-Test (-not $errorText -and $script:oldStartDrain.elapsed_ms -ge 600000 -and $script:fixtureDashboardPid -eq 9001) "ROUTE_BYPASSED_GATE:$errorText"
      }
    }
  }
  # Execute the actual normal catch's watchdog cleanup and both finalizers.
  $script:oldStartHold=$true; $script:watchdogChanged=$true; $script:enabled=0
  $pAst=[Management.Automation.Language.Parser]::ParseInput($phase,[ref]$tokens,[ref]$errors)
  $watchdogStart=$phase.IndexOf('    $watchdogError = $null')
  $watchdogEnd=$phase.IndexOf('    $failureReceipt = $null',$watchdogStart)
  . ([scriptblock]::Create($phase.Substring($watchdogStart,$watchdogEnd-$watchdogStart)))
  foreach ($tree in @($ast,$pAst)) {
    $finalizers=$tree.FindAll({param($n) $n -is [Management.Automation.Language.TryStatementAst] -and $n.Finally -and $n.Finally.Extent.Text -match 'Resume-WebWatchdog'},$true)
    foreach ($f in $finalizers) { $text=$f.Finally.Extent.Text; . ([scriptblock]::Create($text.Substring(1,$text.Length-2))) }
  }
  Assert-Test ($script:enabled -eq 0 -and $script:watchdogChanged) 'FAILURE_FINALIZER_RESUMED_WATCHDOG'
  # Run the real executor runPayload body against inert child/fs adapters. This
  # proves both directions carry an inner deadline while keeping outer 30min.
  $executor=Join-Path $PSScriptRoot '../krm-release-executor.mjs'
  $js=@'
const fs=require('node:fs'),vm=require('node:vm'),path=require('node:path'),assert=require('node:assert/strict');
const source=fs.readFileSync(process.argv[2],'utf8');
const a=source.indexOf('function runPayload('),z=source.indexOf('\nasync function recoverOperationalRuntime',a);
assert(a>=0&&z>a);let captured;
const context={path,here:'tool',historicalKrm:{owner:'fixture'},at:path.join,windowsPowerShellEnv:()=>({}),
 fs:{mkdirSync(){},openSync(){return 1},fsyncSync(){},closeSync(){}},
 spawnSync(cmd,args,options){captured={cmd,args,options};return {status:1};},check(v,c){if(!v)throw Error(c);}};
vm.createContext(context);vm.runInContext(source.slice(a,z),context);
for(const reverse of [false,true]){assert.throws(()=>context.runPayload({root:'fixture',txRoot:'fixture',transactionId:'fixture',testMode:true},'web',false,reverse),/KRM_PAYLOAD_EXECUTOR_FAILED/);
 const i=captured.args.indexOf('-PayloadBudgetMilliseconds');assert.equal(Number(captured.args[i+1]),1740000);assert.equal(captured.options.timeout,1800000);
 assert(captured.args.includes(reverse?'-Rollback':'-Deploy'));assert(captured.options.windowsHide);assert(Number(captured.args[i+1])>=600000+180000);}
console.log('EXECUTOR_DEADLINE_PASS');
'@
  $budgetOutput=$js | & node - $executor
  Assert-Test ($LASTEXITCODE -eq 0 -and $budgetOutput -eq 'EXECUTOR_DEADLINE_PASS') 'EXECUTOR_DEADLINE_FAILED'
  # Actual immutable durable failure writer; one owned tiny temp file, finally cleanup.
  $writer=$pAst.FindAll({param($n) $n -is [Management.Automation.Language.FunctionDefinitionAst] -and $n.Name -ceq 'Write-KrmDurableRecord'},$false)
  . ([scriptblock]::Create($writer[0].Extent.Text))
  function Assert-KrmNoReparse {}
  function Write-Receipt([string]$Path,$Value) { $stream=[IO.File]::Open($Path,[IO.FileMode]::CreateNew); try {$b=[Text.Encoding]::UTF8.GetBytes(($Value|ConvertTo-Json -Depth 8));$stream.Write($b,0,$b.Length)} finally {$stream.Dispose()} }
  $temp=Join-Path ([IO.Path]::GetTempPath()) ('g104-reauth-receipt-'+[guid]::NewGuid().ToString('N'))
  $file=Join-Path $temp 'failure.json'
  try {
    New-Item -ItemType Directory -Path $temp | Out-Null
    $record=[ordered]@{result='STOP_RECOVER';second_attempt=$false;error='REAUTH_RECOVERY_BUDGET_EXHAUSTED'}
    Write-KrmDurableRecord $file $record
    $bytes=[IO.File]::ReadAllBytes($file); $read=Get-Content -LiteralPath $file -Raw|ConvertFrom-Json
    Assert-Test ($read.result -eq 'STOP_RECOVER' -and -not $read.second_attempt -and -not $read.reauth_old_start_gate.passed) 'FAILURE_RECEIPT_FALSE_SUCCESS'
    $rejected=$false;try {Write-KrmDurableRecord $file $record} catch {$rejected=$true}
    Assert-Test ($rejected -and [Convert]::ToBase64String($bytes) -eq [Convert]::ToBase64String([IO.File]::ReadAllBytes($file))) 'FAILURE_RECEIPT_OVERWRITTEN'
  } finally {
    $resolved=[IO.Path]::GetFullPath($temp);$prefix=[IO.Path]::GetFullPath([IO.Path]::GetTempPath()).TrimEnd('\')+'\'
    if (-not $resolved.StartsWith($prefix,[StringComparison]::OrdinalIgnoreCase) -or (Split-Path -Leaf $resolved) -notlike 'g104-reauth-receipt-*') {throw 'UNSAFE_FIXTURE_CLEANUP'}
    if (Test-Path -LiteralPath $file) {Remove-Item -LiteralPath $file -Force}
    if (Test-Path -LiteralPath $resolved) {Remove-Item -LiteralPath $resolved -Force}
  }
  @{result='PASS';passed=4;groups=@('four-real-source-old-start-routes-and-empty-attempt','catch-and-finalizers-watchdog-hold','actual-runPayload-forward-and-reverse-deadline','immutable-STOP_RECOVER-receipt');layer='SOURCE_COMPONENT';production_touched=$false;fixture_cleanup='PASS'} | ConvertTo-Json -Depth 5
  exit 0
}
$ErrorActionPreference = 'Stop'
$tempRoot = (& node -e 'process.stdout.write(require(''node:fs'').realpathSync.native(require(''node:os'').tmpdir()))' | Out-String).Trim()
if ($LASTEXITCODE -ne 0) { throw 'TEST_TEMP_REALPATH_FAILED' }
$root = Join-Path $tempRoot ('krm-payload-test-' + [guid]::NewGuid().ToString('N'))
$toolsRoot = Join-Path $root 'tool/ops/ro-stack'
New-Item -ItemType Directory -Force -Path $toolsRoot | Out-Null
foreach ($name in @('deploy-dashboard-manifest.ps1', 'krm-dashboard-phase.ps1', 'governance-json.ps1', 'job-breakaway-launch.ps1')) {
  Copy-Item -LiteralPath (Join-Path $PSScriptRoot "../$name") -Destination (Join-Path $toolsRoot $name)
}
$policyDirectory = Join-Path $root 'tool/docs/project-control'
New-Item -ItemType Directory -Force -Path $policyDirectory | Out-Null
Copy-Item -LiteralPath (Join-Path $PSScriptRoot '../../../docs/project-control/web-manifest-safety-policy.json') -Destination $policyDirectory
. (Join-Path $toolsRoot 'governance-json.ps1')
# This stub exists only next to a TEMP COPY of the canonical entrypoint. There
# is no fixture parameter or environment bypass in either shipping script.
$stub = @'
import fs from 'node:fs';
import path from 'node:path';
const args = process.argv.slice(2);
const values = Object.fromEntries(Array.from({length: args.length / 2}, (_, i) => [args[i * 2], args[i * 2 + 1]]));
if (args.length !== 12 || values['--action'] !== 'payload-gate' || values['--test-mode'] !== 'true' ||
    values['--owner'] !== 'test-owner' || values['--transaction'] !== 'tx-1' ||
    !['assets', 'web'].includes(values['--phase'])) process.exit(19);
const fixture = path.dirname(values['--production-root']);
fs.writeFileSync(path.join(fixture, 'gate-call.json'), JSON.stringify(values));
if (fs.existsSync(path.join(fixture, 'gate-fail'))) process.exit(20);
process.stdout.write(fs.readFileSync(path.join(fixture, 'gate.json')));
'@
[IO.File]::WriteAllText((Join-Path $toolsRoot 'krm-release-executor.mjs'), $stub)
$tool = Join-Path $toolsRoot 'deploy-dashboard-manifest.ps1'
$checks = [Collections.Generic.List[string]]::new()

function Assert([bool]$Value, [string]$Reason) { if (-not $Value) { throw $Reason } }
function Hash([string]$Path) { (Get-FileHash -LiteralPath $Path -Algorithm SHA256).Hash }
function Put([string]$Path, [string]$Value) {
  New-Item -ItemType Directory -Force -Path (Split-Path -Parent $Path) | Out-Null
  [IO.File]::WriteAllText($Path, $Value)
}
function New-Fixture([string]$Name, [string]$Phase = 'web') {
  $homePath = Join-Path $root $Name
  $production = Join-Path $homePath 'production'
  $candidate = Join-Path $homePath 'candidate'
  $paths = if ($Phase -eq 'assets') { @('public/ro/client/test.bin', 'public/ro/client/new.bin', 'public/ro/client/unchanged.bin') }
    else { @('ops/ro-stack/dashboard.mjs', 'ops/ro-stack/dashboard/new.js', 'ops/ro-stack/dashboard/unchanged.js') }
  $files = @()
  for ($i = 0; $i -lt $paths.Count; $i++) {
    $source = Join-Path $candidate $paths[$i]
    $target = Join-Path $production $paths[$i]
    Put $source "candidate-$i"
    if ($i -ne 1) { Put $target $(if ($i -eq 2) { "candidate-$i" } else { "preimage-$i" }) }
    $files += [pscustomobject]@{ path = $paths[$i]; source = $source; sha256 = Hash $source;
      preimage_sha256 = if ($i -eq 1) { $null } else { Hash $target } }
  }
  Put (Join-Path $production 'unlisted.txt') 'preserve-concurrent-unlisted-file'
  $receipt = Join-Path $production ".local/ro-stack/krm-transactions/tx-1/payload/$Phase/deploy-receipt.json"
  $gate = [pscustomobject]@{ eligible = $true; transaction_id = 'tx-1'; lease_id = 'test-lease';
    owner_task_id = 'test-owner'; bundle_sha256 = ('a' * 64); manifest_sha256 = ('b' * 64);
    phase = $Phase; receipt_path = $receipt; files = $files; predeploy_baseline = 'fixture-baseline' }
  $leasePath = Join-Path $production '.local/ro-stack/production-deployment-lease/lease.json'
  New-Item -ItemType Directory -Force -Path (Split-Path -Parent $leasePath) | Out-Null
  Write-GovernanceJson $leasePath ([ordered]@{ schema_version = 'krm-successor-lease-v1'; status = 'ACTIVE';
    lease_id = $gate.lease_id; transaction_id = $gate.transaction_id; owner_task_id = $gate.owner_task_id;
    bundle_sha256 = $gate.bundle_sha256; admission_manifest_sha256 = $gate.manifest_sha256 })
  Write-GovernanceJson (Join-Path $production '.local/ro-stack/krm-successor.pending.json') ([ordered]@{
    schema_version = 'krm-successor-pending-v1'; transaction_id = $gate.transaction_id;
    lease_id = $gate.lease_id; owner_task_id = $gate.owner_task_id; bundle_sha256 = $gate.bundle_sha256 })
  Write-GovernanceJson (Join-Path $production '.local/ro-stack/production-deployment-state.json') ([ordered]@{
    production_drift = 'OPEN'; drift_reason = 'KRM_SUCCESSOR_PENDING';
    pending_krm_transaction = $gate.transaction_id; current_deploy_id = $gate.predeploy_baseline })
  return [pscustomobject]@{ Root = $homePath; Production = $production; Candidate = $candidate;
    Gate = $gate; Files = $files; Receipt = $receipt; Phase = $Phase;
    Intent = Join-Path (Split-Path -Parent $receipt) 'deploy-intent.json' }
}
function Run($Fixture, [string[]]$Extra = @(), [string]$Shell = 'pwsh', [switch]$Live, [string]$Transaction = 'tx-1', [string]$ToolFile = $tool, [switch]$NoDeploy) {
  Write-GovernanceJson (Join-Path $Fixture.Root 'gate.json') $Fixture.Gate
  $arguments = @('-NoProfile', '-File', $ToolFile, '-ProductionRoot', $Fixture.Production,
    '-KrmPhase', $Fixture.Phase, '-KrmTransaction', $Transaction, '-OwnerTaskId', 'test-owner')
  if (-not $Live) { $arguments += '-TestMode' }
  if (-not $NoDeploy) { $arguments += '-Deploy' }
  $modulePath = $env:PSModulePath
  if ($Shell -eq 'powershell.exe') { Remove-Item Env:PSModulePath -ErrorAction SilentlyContinue }
  try {
    $output = @(& $Shell @arguments @Extra 2>&1)
    $exitCode = $LASTEXITCODE
  } finally { $env:PSModulePath = $modulePath }
  $text = $output -join "`n"
  $json = try { $text | ConvertFrom-Json } catch { throw "NON_JSON_RESULT:$text" }
  return [pscustomobject]@{ Code = $exitCode; Json = $json; Text = $text }
}
function Assert-Untouched($Fixture) {
  foreach ($file in $Fixture.Files) {
    $target = Join-Path $Fixture.Production $file.path
    if ($null -eq $file.preimage_sha256) { Assert (-not (Test-Path -LiteralPath $target)) 'NEW_FILE_REMAINS' }
    else { Assert ((Hash $target) -eq $file.preimage_sha256) 'PREIMAGE_NOT_RESTORED' }
  }
  Assert (([IO.File]::ReadAllText((Join-Path $Fixture.Production 'unlisted.txt'))) -eq 'preserve-concurrent-unlisted-file') 'UNLISTED_CHANGED'
}
function Reject([string]$Name, [scriptblock]$Change, [string]$ErrorPattern) {
  $f = New-Fixture $Name
  # Copy rows so malformed gate data cannot weaken checks on original targets.
  $f.Gate.files = @($f.Files | ForEach-Object { $_ | Select-Object * })
  & $Change $f
  $intentBefore = if (Test-Path -LiteralPath $f.Intent) { Hash $f.Intent } else { $null }
  $r = Run $f
  Assert ($r.Code -ne 0 -and $r.Json.error -match $ErrorPattern) "$Name WRONG_FAILURE:$($r.Text)"
  Assert-Untouched $f
  if ($intentBefore) { Assert ((Hash $f.Intent) -eq $intentBefore) "$Name CHANGED_INTENT" }
  else { Assert (-not (Test-Path -LiteralPath $f.Intent)) "$Name WROTE_INTENT" }
  $checks.Add($Name)
}
function New-LifecycleFixtureTool([string]$Name, [string]$Hook) {
  # Instrument only the TEMP copy's synthetic lifecycle. Payload replacement,
  # rollback and admission all remain the actual shipping implementation.
  $destination = Join-Path $toolsRoot "$Name.ps1"
  $source = [IO.File]::ReadAllText($tool)
  $source = $source.Replace('# KRM owns admission', ($Hook + "`n# KRM owns admission"))
  [IO.File]::WriteAllText($destination, $source)
  return $destination
}

foreach ($phase in @('assets', 'web')) {
  $f = New-Fixture "success-$phase" $phase
  $unchanged = Join-Path $f.Production $f.Files[2].path
  [IO.File]::SetLastWriteTimeUtc($unchanged, [datetime]'2020-01-01T00:00:00Z')
  $unchangedTime = [IO.File]::GetLastWriteTimeUtc($unchanged)
  $r = Run $f
  Assert ($r.Code -eq 0 -and $r.Json.result -eq 'COMPLETE') "SUCCESS_FAILED:$($r.Text)"
  $receipt = Read-GovernanceJson $f.Receipt
  Assert ($receipt.schema_version -eq 'krm-payload-receipt-v1' -and $receipt.files.Count -eq 3 -and
    $receipt.result -eq 'COMPLETE' -and $receipt.phase -eq $phase) 'RECEIPT_CONTRACT'
  Assert ($receipt.transaction_id -eq 'tx-1' -and $receipt.lease_id -eq 'test-lease' -and
    $receipt.owner_task_id -eq 'test-owner' -and $receipt.bundle_sha256 -eq ('a' * 64)) 'RECEIPT_IDENTITY'
  Assert (($receipt.runtime_before.NativePids -join ',') -eq ($receipt.runtime_after.NativePids -join ',')) 'NATIVE_CHANGED'
  Assert ($receipt.runtime_after.Health -and $receipt.runtime_after.DashboardPid -ne $receipt.runtime_before.DashboardPid) 'RUNTIME_INVALID'
  Assert ((Read-GovernanceJson $f.Intent).result -eq 'INTENT') 'INTENT_MISSING'
  foreach ($file in $receipt.files) {
    Assert ((Hash (Join-Path $f.Production $file.path)) -eq $file.sha256) 'PAYLOAD_NOT_REPLACED'
    if ($file.backup_path) {
      Assert (-not [IO.Path]::IsPathRooted($file.backup_path)) 'BACKUP_NOT_RELATIVE'
      Assert ((Hash (Join-Path $f.Production $file.backup_path)) -eq $file.preimage_sha256) 'BACKUP_INVALID'
    } else { Assert ($null -eq $file.preimage_sha256) 'ABSENT_BACKUP_INVALID' }
  }
  Assert ([IO.File]::GetLastWriteTimeUtc($unchanged) -eq $unchangedTime) 'UNCHANGED_FILE_REPLACED'
  Assert (([IO.File]::ReadAllText((Join-Path $f.Production 'unlisted.txt'))) -eq 'preserve-concurrent-unlisted-file') 'UNLISTED_CHANGED'
  $hashBefore = Hash $f.Receipt
  $replay = Run $f
  Assert ($replay.Code -ne 0 -and $replay.Json.error -eq 'KRM_RECEIPT_ALREADY_EXISTS') 'REPLAY_ACCEPTED'
  Assert ((Hash $f.Receipt) -eq $hashBefore) 'RECEIPT_OVERWRITTEN'
  $checks.Add("$phase-success-receipt-backup-no-replay")
}
foreach ($failure in @('mid-copy', 'start')) {
  $f = New-Fixture "rollback-$failure"
  $extra = if ($failure -eq 'mid-copy') { @('-SimulateFailureAfter', '2') } else { @('-SimulateStartFailure') }
  $r = Run $f $extra
  Assert ($r.Code -ne 0 -and $r.Json.rollback -eq 'PREIMAGE_RESTORED') "ROLLBACK_FAILED:$($r.Text)"
  Assert-Untouched $f
  Assert (-not (Test-Path -LiteralPath $f.Receipt)) 'FAILED_SUCCESS_RECEIPT'
  $failureReceipt = Read-GovernanceJson $r.Json.failure_receipt
  Assert ($failureReceipt.files_mutated.Count -eq 2 -and $failureReceipt.files_restored.Count -eq 2 -and
    $failureReceipt.automatic_rollback_attempted -and $failureReceipt.recovery_required) 'FAILURE_RECEIPT_INVALID'
  Assert ($failureReceipt.runtime_after.Health) 'RECOVERY_UNHEALTHY'
  $failureHash = Hash $r.Json.failure_receipt
  $replay = Run $f
  Assert ($replay.Json.error -eq 'KRM_UNRESOLVED_INTENT') 'FAILED_INTENT_REPLAYED'
  Assert ((Hash $r.Json.failure_receipt) -eq $failureHash) 'FAILURE_RECEIPT_OVERWRITTEN'
  $checks.Add("$failure-rollback-remove-created-append-only")
}
Reject 'empty' { param($f) $f.Gate.files = @() } 'KRM_EMPTY'
Reject 'duplicate-case' { param($f) $row = $f.Gate.files[0] | Select-Object *; $row.path = $row.path.ToUpperInvariant(); $f.Gate.files += $row } 'KRM_DUPLICATE'
Reject 'traversal' { param($f) $f.Gate.files[0].path = '../escape.js' } 'KRM_INVALID_PATH'
Reject 'backslash' { param($f) $f.Gate.files[0].path = 'ops\escape.js' } 'KRM_INVALID_PATH'
Reject 'ads' { param($f) $f.Gate.files[0].path = 'payload.js:stream' } 'KRM_INVALID_PATH'
Reject 'device' { param($f) $f.Gate.files[0].path = 'public/CON.bin' } 'KRM_INVALID_PATH'
Reject 'control-path' { param($f) $f.Gate.files[0].path = '.local/receipt.json' } 'KRM_CONTROL_PATH'
Reject 'bad-source-hash' { param($f) $f.Gate.files[0].sha256 = 'c' * 64 } 'KRM_SOURCE_HASH'
Reject 'bad-preimage-hash' { param($f) $f.Gate.files[0].preimage_sha256 = 'c' * 64 } 'KRM_PREIMAGE'
Reject 'absent-existing-target' { param($f) $f.Gate.files[0].preimage_sha256 = $null } 'KRM_PREIMAGE'
Reject 'missing-preimage-field' { param($f) $f.Gate.files[0].PSObject.Properties.Remove('preimage_sha256') } 'KRM_FILE_HASH'
Reject 'wrong-owner' { param($f) $f.Gate.owner_task_id = 'another-owner' } 'KRM_PAYLOAD_GATE_IDENTITY'
Reject 'wrong-transaction' { param($f) $f.Gate.transaction_id = 'tx-other' } 'KRM_PAYLOAD_GATE_IDENTITY'
Reject 'wrong-phase' { param($f) $f.Gate.phase = 'assets' } 'KRM_PAYLOAD_GATE_IDENTITY'
Reject 'wrong-receipt-path' { param($f) $f.Gate.receipt_path = Join-Path $f.Root 'receipt.json' } 'KRM_RECEIPT_PATH'
Reject 'gate-ineligible' { param($f) $f.Gate.eligible = $false } 'KRM_PAYLOAD_GATE_IDENTITY'
Reject 'gate-nonzero' { param($f) Put (Join-Path $f.Root 'gate-fail') 'deny' } 'KRM_PAYLOAD_GATE_BLOCKED'
Reject 'existing-intent' { param($f) Put $f.Intent '{}' } 'KRM_UNRESOLVED_INTENT'
Reject 'source-junction' { param($f)
  $link = Join-Path $f.Root 'source-link'
  New-Item -ItemType Junction -Path $link -Target $f.Candidate | Out-Null
  $f.Gate.files[0].source = Join-Path $link $f.Files[0].path
} 'KRM_REPARSE'
Reject 'target-junction' { param($f)
  $outside = Join-Path $f.Root 'outside'
  New-Item -ItemType Directory -Path $outside | Out-Null
  New-Item -ItemType Junction -Path (Join-Path $f.Production 'linked') -Target $outside | Out-Null
  $f.Gate.files[1].path = 'linked/new.js'
} 'KRM_REPARSE'
Reject 'receipt-junction' { param($f)
  $outside = Join-Path $f.Root 'outside'
  New-Item -ItemType Directory -Path $outside | Out-Null
  New-Item -ItemType Junction -Path (Join-Path $f.Production '.local/ro-stack/krm-transactions') -Target $outside | Out-Null
} 'KRM_REPARSE'
$f = New-Fixture 'intent-before-stop'
$hookTool = New-LifecycleFixtureTool 'intent-before-stop' @'
$script:originalStop = (Get-Item Function:Invoke-DashboardStop).ScriptBlock
function Invoke-DashboardStop([int]$OldPid) {
  $intent = Join-Path $ProductionRoot ".local/ro-stack/krm-transactions/$KrmTransaction/payload/$KrmPhase/deploy-intent.json"
  if (-not (Test-Path -LiteralPath $intent)) { throw 'TEST_INTENT_MISSING_BEFORE_STOP' }
  $saved = Read-GovernanceJson $intent
  if ($saved.result -ne 'INTENT') { throw 'TEST_INTENT_INVALID_BEFORE_STOP' }
  foreach ($row in $saved.files) {
    if ($row.backup_path -and (Get-Sha256 (Join-Path $ProductionRoot $row.backup_path)) -ne $row.preimage_sha256) {
      throw 'TEST_BACKUP_MISSING_BEFORE_STOP'
    }
  }
  & $script:originalStop $OldPid
}
'@
$r = Run $f -ToolFile $hookTool
Assert ($r.Code -eq 0) "INTENT_ORDER_FAILED:$($r.Text)"
$checks.Add('durable-intent-and-all-backups-before-stop')
$f = New-Fixture 'rollback-drift'
$hookTool = New-LifecycleFixtureTool 'rollback-drift' @'
function Invoke-DashboardStart {
  [IO.File]::WriteAllText((Join-Path $ProductionRoot 'ops/ro-stack/dashboard/new.js'), 'external-drift')
  throw 'TEST_START_FAILED_WITH_NEW_FILE_DRIFT'
}
'@
$r = Run $f -ToolFile $hookTool
Assert ($r.Code -ne 0 -and $r.Json.rollback -match '^ROLLBACK_FAILED:NEW_FILE_DRIFT:') "ROLLBACK_DRIFT_WRONG:$($r.Text)"
Assert (([IO.File]::ReadAllText((Join-Path $f.Production 'ops/ro-stack/dashboard/new.js'))) -eq 'external-drift') 'DRIFT_DELETED'
$saved = Read-GovernanceJson $r.Json.failure_receipt
Assert ($saved.recovery_required -and $saved.automatic_rollback_attempted -and
  $saved.automatic_rollback_result -match 'ROLLBACK_FAILED' -and -not (Test-Path -LiteralPath $f.Receipt)) 'RECOVERY_FAILURE_NOT_RECORDED'
$checks.Add('rollback-drift-fails-closed-durable-recovery')
$f = New-Fixture 'native-pid-change'
$hookTool = New-LifecycleFixtureTool 'native-pid-change' @'
$script:originalTopology = (Get-Item Function:Get-Topology).ScriptBlock
$script:topologyCalls = 0
function Get-Topology {
  $value = & $script:originalTopology
  $script:topologyCalls++
  if ($script:topologyCalls -ge 2) { $value.NativePids = @(11, 12, 99) }
  return $value
}
'@
$r = Run $f -ToolFile $hookTool
Assert ($r.Code -ne 0 -and $r.Json.error -eq 'NATIVE_PID_CHANGED') "NATIVE_PID_CHANGE_ACCEPTED:$($r.Text)"
Assert-Untouched $f
Assert ((Read-GovernanceJson $r.Json.failure_receipt).recovery_required) 'NATIVE_CHANGE_NOT_RECORDED'
$checks.Add('native-pid-change-stops-mutation')
$f = New-Fixture 'lease-lost-after-staging'
$hookTool = New-LifecycleFixtureTool 'lease-lost-after-staging' @'
$script:originalCopy = (Get-Item Function:Copy-Validated).ScriptBlock
$script:copyCount = 0
function Copy-Validated([string]$Source, [string]$Target, [string]$Expected) {
  & $script:originalCopy $Source $Target $Expected
  $script:copyCount++
  if ($script:copyCount -eq 5) {
    $file = Join-Path $ProductionRoot '.local/ro-stack/production-deployment-lease/lease.json'
    $lease = Read-GovernanceJson $file; $lease.status = 'RELEASED'; Write-GovernanceJson $file $lease
  }
}
'@
$r = Run $f -ToolFile $hookTool
Assert ($r.Code -ne 0 -and $r.Json.error -eq 'KRM_LEASE_NOT_OWNED') "STALE_LEASE_STOP_ACCEPTED:$($r.Text)"
Assert-Untouched $f
$saved = Read-GovernanceJson $r.Json.failure_receipt
Assert ($saved.failure_phase -eq 'DASHBOARD_STOP' -and -not $saved.automatic_rollback_attempted -and
  $saved.runtime_after.DashboardPid -eq 9000) 'STOP_OCCURRED_WITHOUT_LEASE'
$checks.Add('lease-loss-after-staging-blocks-stop')
$f = New-Fixture 'lease-lost-between-writes'
$hookTool = New-LifecycleFixtureTool 'lease-lost-between-writes' @'
$script:originalReplace = (Get-Item Function:Replace-FileAtomic).ScriptBlock
function Replace-FileAtomic([string]$Source, [string]$Target) {
  & $script:originalReplace $Source $Target
  $file = Join-Path $ProductionRoot '.local/ro-stack/production-deployment-lease/lease.json'
  $lease = Read-GovernanceJson $file; $lease.owner_task_id = 'new-owner'; Write-GovernanceJson $file $lease
}
'@
$r = Run $f -ToolFile $hookTool
Assert ($r.Code -ne 0 -and $r.Json.error -eq 'KRM_LEASE_NOT_OWNED' -and
  $r.Json.rollback -eq 'ROLLBACK_FAILED:KRM_LEASE_NOT_OWNED') "STALE_LEASE_WRITE_ACCEPTED:$($r.Text)"
Assert ((Hash (Join-Path $f.Production $f.Files[0].path)) -eq $f.Files[0].sha256) 'UNOWNED_ROLLBACK_RAN'
Assert (-not (Test-Path -LiteralPath (Join-Path $f.Production $f.Files[1].path))) 'SECOND_WRITE_WITHOUT_LEASE'
$saved = Read-GovernanceJson $r.Json.failure_receipt
Assert ($saved.runtime_after.DashboardPid -eq 0 -and $saved.files_mutated.Count -eq 1 -and
  $saved.files_restored.Count -eq 0 -and $saved.recovery_required) 'UNOWNED_RECOVERY_RAN'
$checks.Add('lease-loss-between-files-fences-write-rollback-start')
$f = New-Fixture 'pending-lost-before-start'
$hookTool = New-LifecycleFixtureTool 'pending-lost-before-start' @'
$script:originalPlace = (Get-Item Function:Place-NewFileAtomic).ScriptBlock
function Place-NewFileAtomic([string]$Source, [string]$Target) {
  & $script:originalPlace $Source $Target
  $file = Join-Path $ProductionRoot '.local/ro-stack/krm-successor.pending.json'
  $pending = Read-GovernanceJson $file; $pending.transaction_id = 'new-transaction'; Write-GovernanceJson $file $pending
}
'@
$r = Run $f -ToolFile $hookTool
Assert ($r.Code -ne 0 -and $r.Json.error -eq 'KRM_LEASE_NOT_OWNED') "STALE_PENDING_START_ACCEPTED:$($r.Text)"
$saved = Read-GovernanceJson $r.Json.failure_receipt
Assert ($saved.failure_phase -eq 'DASHBOARD_START' -and $saved.runtime_after.DashboardPid -eq 0 -and
  $saved.files_mutated.Count -eq 2 -and $saved.files_restored.Count -eq 0 -and $saved.recovery_required) 'START_WITHOUT_PENDING'
$checks.Add('pending-loss-fences-start-and-rollback')
$f = New-Fixture 'staging-failure'
$phaseRoot = Split-Path -Parent $f.Receipt
New-Item -ItemType Directory -Force -Path $phaseRoot | Out-Null
# A pre-existing backup path blocks the entire attempt before intent/lifecycle.
New-Item -ItemType Directory -Path (Join-Path $phaseRoot 'backup') | Out-Null
$r = Run $f
Assert ($r.Code -ne 0 -and $r.Json.error -eq 'KRM_PRIOR_ATTEMPT_REQUIRES_RECOVERY') 'BACKUP_REUSED'
Assert-Untouched $f
$checks.Add('prior-backup-blocks-replay')
$f = New-Fixture 'unsafe-transaction'
$r = Run $f -Transaction '../outside'
Assert ($r.Code -ne 0 -and $r.Json.error -eq 'KRM_PHASE_TRANSACTION_OWNER_REQUIRED') 'UNSAFE_TRANSACTION_ACCEPTED'
Assert-Untouched $f
$checks.Add('unsafe-transaction')
$f = New-Fixture 'live-temp-forbidden'
$r = Run $f -Live
Assert ($r.Code -ne 0 -and $r.Json.error -eq 'PRODUCTION_ROOT_NOT_CANONICAL') 'LIVE_TEMP_ACCEPTED'
Assert (-not (Test-Path -LiteralPath (Join-Path $f.Root 'gate-call.json'))) 'LIVE_GATE_CALLED'
Assert-Untouched $f
$checks.Add('live-temp-forbidden')
$f = New-Fixture 'deploy-required'
$r = Run $f -NoDeploy
Assert ($r.Code -ne 0 -and $r.Json.error -eq 'KRM_INCOMPATIBLE_ARGUMENTS') 'DEPLOY_SWITCH_NOT_REQUIRED'
Assert (-not (Test-Path -LiteralPath (Join-Path $f.Root 'gate-call.json'))) 'GATE_CALLED_WITHOUT_DEPLOY'
Assert-Untouched $f
$checks.Add('deploy-required')
$f = New-Fixture 'ps51'
$r = Run $f -Shell 'powershell.exe'
Assert ($r.Code -eq 0 -and $r.Json.result -eq 'COMPLETE') "PS51_FAILED:$($r.Text)"
$checks.Add('powershell-51-success')
Add-Type @'
using System;
using System.Text;
using System.Runtime.InteropServices;
public static class KrmTestShortPath {
  [DllImport("kernel32.dll", CharSet=CharSet.Unicode, SetLastError=true)]
  public static extern uint GetShortPathName(string path, StringBuilder output, uint size);
}
'@
$shortBuffer = [Text.StringBuilder]::new(32768)
Assert ([KrmTestShortPath]::GetShortPathName($tempRoot, $shortBuffer, 32768) -gt 0) 'TEST_SHORT_TEMP_FAILED'
$savedTemp = $env:TEMP
$savedTmp = $env:TMP
try {
  $env:TEMP = $shortBuffer.ToString()
  $env:TMP = $shortBuffer.ToString()
  $f = New-Fixture 'long-root-short-temp'
  $r = Run $f -Shell 'powershell.exe'
  Assert ($r.Code -eq 0) "LONG_ROOT_SHORT_TEMP_FAILED:$($r.Text)"
  $checks.Add('long-root-with-short-temp-PS51')
} finally { $env:TEMP = $savedTemp; $env:TMP = $savedTmp }
$f = New-Fixture 'short-root-long-temp'
Assert ([KrmTestShortPath]::GetShortPathName($f.Production, $shortBuffer, 32768) -gt 0) 'TEST_SHORT_ROOT_FAILED'
$f.Production = $shortBuffer.ToString()
try {
  $env:TEMP = $tempRoot
  $env:TMP = $tempRoot
  $r = Run $f
  Assert ($r.Code -eq 0) "SHORT_ROOT_LONG_TEMP_FAILED:$($r.Text)"
  $checks.Add('short-root-with-long-temp-PS7')
} finally { $env:TEMP = $savedTemp; $env:TMP = $savedTmp }
foreach ($case in @('valid-fence','stale-generation','missing-fence','changed-config')) {
  $f = New-Fixture ('rollover-' + $case)
  $f.Gate | Add-Member fencing_generation 1
  $f.Gate | Add-Member config_identity_sha256 ('c' * 64)
  foreach ($relative in @('.local/ro-stack/production-deployment-lease/lease.json', '.local/ro-stack/krm-successor.pending.json')) {
    $file = Join-Path $f.Production $relative
    $value = Read-GovernanceJson $file
    $value | Add-Member fencing_generation 1
    $value | Add-Member config_identity_sha256 ('c' * 64)
    Write-GovernanceJson $file $value
  }
  if ($case -eq 'stale-generation') { $f.Gate.fencing_generation = 2 }
  if ($case -eq 'missing-fence') { $f.Gate.PSObject.Properties.Remove('fencing_generation') }
  if ($case -eq 'changed-config') { $f.Gate.config_identity_sha256 = 'd' * 64 }
  $r = Run $f
  if ($case -eq 'valid-fence') {
    Assert ($r.Code -eq 0) "ROLLOVER_FENCE_VALID_FAILED:$($r.Text)"
    $receipt = Read-GovernanceJson $f.Receipt
    Assert ($receipt.fencing_generation -eq 1 -and $receipt.config_identity_sha256 -eq ('c' * 64)) 'ROLLOVER_RECEIPT_UNBOUND'
  } else {
    Assert ($r.Code -ne 0 -and $r.Json.error -match 'KRM_ROLLOVER_FENCE') "ROLLOVER_FENCE_NOT_REJECTED:$($r.Text)"
    Assert-Untouched $f
  }
  $checks.Add('rollover-' + $case)
}
[ordered]@{ result = 'PASS'; passed = $checks.Count; checks = $checks.ToArray(); evidence_root = $root;
  production_touched = $false; gate = 'ISOLATED_STUB'; topology = 'SYNTHETIC'; file_mutations = 'REAL_TEMP_FILES' } | ConvertTo-Json -Depth 5
