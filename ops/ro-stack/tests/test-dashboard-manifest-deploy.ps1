[CmdletBinding()]
param([switch]$ReauthGateOnly)

if ($ReauthGateOnly) {
  $ErrorActionPreference='Stop'
  $source=Join-Path $PSScriptRoot '../deploy-dashboard-manifest.ps1'
  $tokens=$null; $errors=$null
  $ast=[Management.Automation.Language.Parser]::ParseFile($source,[ref]$tokens,[ref]$errors)
  if ($errors.Count) { throw 'SOURCE_PARSE_FAILED' }
  $names=@('Get-RecoveryClock','Assert-PayloadBudget','Assert-RecoveryOwnership','Get-DashboardProducerSnapshot','Assert-ReauthQuiescence','Assert-ReauthDrainClock','Wait-ReauthOldStart','Assert-ReauthOldStart','Confirm-ReauthRecovery','Invoke-DashboardStop','Invoke-DashboardStart','Resume-WebWatchdog')
  foreach ($name in $names) {
    $definition=$ast.FindAll({param($n) $n -is [Management.Automation.Language.FunctionDefinitionAst] -and $n.Name -ceq $name},$false)
    if ($definition.Count -ne 1) { throw "FUNCTION_NOT_UNIQUE:$name" }
    . ([scriptblock]::Create($definition[0].Extent.Text))
  }
  $realClock=(Get-Item Function:Get-RecoveryClock).ScriptBlock
  # Only this isolated test process replaces OS clock/process seams. No shipping
  # parameter, environment variable, authority bypass or Production clock injection.
  function Get-RecoveryClock { @{ms=[long]$script:ms;utc=$script:epoch.AddMilliseconds($script:ms+$script:wallOffset)} }
  function Assert-V2Ownership {
    $script:ownershipChecks++
    $script:ms=(Get-RecoveryClock).ms
    if ($script:ms -ge 1000) {
      if ($script:case -eq 'fence-loss') { throw 'V2_TEST_FENCE_CHANGED' }
      if ($script:case -eq 'budget-midwait') { $script:PayloadBudgetMilliseconds=1000 }
      if ($script:case -eq 'clock-backward') { $script:wallOffset=-5000 }
      if ($script:case -eq 'clock-forward') { $script:wallOffset=5000 }
    }
  }
  function Assert-KrmPayloadOwnership($Root,$Gate) { if ($script:case -eq 'owner-loss' -and $script:ms -ge 1000) { throw 'KRM_LEASE_NOT_OWNED' } }
  function Get-DashboardProducerSnapshot {
    $pids=@(); if ($script:case -eq 'stop-multiple') { $pids=@(7,8) }
    elseif ($script:case -eq 'producer-reborn' -and $script:ms -ge 1000) { $pids=@(7) }
    return @{pids=$pids;listeners=$pids.Count}
  }
  # Wait-ReauthOldStart retains its real 600000 constant and loop. Advance the
  # test-only fixture offset and expose it as monotonic time on the next read.
  function Get-RecoveryClock { $script:ms=$script:fixtureDrainMilliseconds; @{ms=[long]$script:ms;utc=$script:epoch.AddMilliseconds($script:ms+$script:wallOffset)} }
  function Enable-ScheduledTask { $script:enabled++ }
  function Assert-Test([bool]$Value,[string]$Reason) { if (-not $Value) { throw $Reason } }
  $cases=@(
    @{name='full-ttl-old-start';error=$null},
    @{name='expiry-599999';error='REAUTH_OLD_START_BEFORE_EXPIRY'},
    @{name='owner-loss';error='KRM_LEASE_NOT_OWNED'},
    @{name='fence-loss';error='V2_TEST_FENCE_CHANGED'},
    @{name='producer-reborn';error='REAUTH_PRODUCER_NOT_STOPPED'},
    @{name='budget-entry';error='REAUTH_RECOVERY_BUDGET_EXHAUSTED'},
    @{name='budget-midwait';error='REAUTH_RECOVERY_BUDGET_EXHAUSTED'},
    @{name='clock-backward';error='REAUTH_RECOVERY_CLOCK_CHANGED'},
    @{name='clock-forward';error='REAUTH_RECOVERY_CLOCK_CHANGED'},
    @{name='duplicate-start';error='REAUTH_OLD_START_NOT_AUTHORIZED'},
    @{name='stop-multiple';error='REAUTH_STOP_PRODUCER_IDENTITY_CHANGED'},
    @{name='test-clock-isolation';error='REAUTH_TEST_CLOCK_TEMP_ONLY'}
  )
  $results=@()
  foreach ($row in $cases) {
    $script:case=$row.name; $script:ms=0; $script:wallOffset=0; $script:fixtureDrainMilliseconds=0; $script:ownershipChecks=0
    $script:epoch=([DateTimeOffset]'2026-10-05T00:00:00Z').UtcDateTime; $script:oldStartDrain=$null
    $script:oldStartFault=$false; $script:oldStartRequired=$false; $script:oldStartHold=$false
    $script:watchdogChanged=$true; $script:enabled=0; $script:fixtureDashboardPid=0
    $TestMode=$true; $KrmTransaction='unit-transaction'; $script:krmRestoreGate=@{transaction_id=$KrmTransaction}
    $script:PayloadBudgetMilliseconds=1740000; $plan=@{Production='isolated-unit-root'}
    $failure=$null
    try {
      switch ($row.name) {
        'expiry-599999' {
          $script:oldStartHold=$true
          $script:oldStartDrain=@{passed=$true;start_attempted=$false;stop_ms=0;stop_utc=$script:epoch.ToString('o');last_utc=$script:epoch.ToString('o');expiry_utc=$script:epoch.AddMilliseconds(600000).ToString('o')}
          $script:fixtureDrainMilliseconds=599999; Assert-ReauthOldStart
        }
        'stop-multiple' { Invoke-DashboardStop 7 }
        'test-clock-isolation' {
          Set-Item Function:Get-RecoveryClock $realClock
          $script:payloadTimer=[Diagnostics.Stopwatch]::StartNew(); $script:drainClockOrigin=[DateTime]::UtcNow
          $script:drainFixtureValidated=$false; $canonicalProduction='unit-canonical-root'
          $plan=@{Production=$env:SystemRoot}; Get-RecoveryClock | Out-Null
        }
        default {
          if ($row.name -eq 'budget-entry') { $script:PayloadBudgetMilliseconds=779999 }
          Wait-ReauthOldStart
          Assert-Test ($script:oldStartDrain.elapsed_ms -ge 600000) 'TTL_SHORTENED'
          if ($row.name -eq 'duplicate-start') { Assert-ReauthOldStart; Assert-ReauthOldStart }
          elseif ($row.name -eq 'full-ttl-old-start') {
            Assert-Test ($script:ownershipChecks -le 3) 'TEST_CLOCK_REPEATS_HUNDREDS_OF_OWNERSHIP_READS'
            Invoke-DashboardStart; Confirm-ReauthRecovery; Resume-WebWatchdog; Assert-Test ($script:enabled -eq 1) 'SUCCESS_WATCHDOG_NOT_RELEASED'
          }
        }
      }
    } catch { $failure=$_.Exception.Message }
    if ($row.error) {
      Assert-Test ($failure -match $row.error) "$($row.name):WRONG_ERROR:$failure"
      if ($script:oldStartRequired -or $row.name -eq 'expiry-599999') {
        Resume-WebWatchdog; Assert-Test ($script:enabled -eq 0) 'FAILED_GATE_RESUMED_WATCHDOG'
      }
    } else { Assert-Test (-not $failure) "UNEXPECTED_FAILURE:$failure" }
    $results+=@{name=$row.name;result='PASS'}
  }
  @{result='PASS';passed=$results.Count;cases=$results;layer='SOURCE_UNIT';production_touched=$false;elapsed_clock='ISOLATED_FAKE_CLOCK';shipping_ttl_ms=600000} | ConvertTo-Json -Depth 6
  exit 0
}

$ErrorActionPreference = 'Stop'
$tool = (Resolve-Path (Join-Path $PSScriptRoot '..\deploy-dashboard-manifest.ps1')).Path
$testRoot = Join-Path ([IO.Path]::GetTempPath()) "manifest-tool-test-$([guid]::NewGuid().ToString('N'))"
$paths = @(
  'ops/ro-stack/dashboard.mjs',
  'ops/ro-stack/dashboard/app.js',
  'ops/ro-stack/web-experience/production-telemetry.mjs'
)
$checks = [Collections.Generic.List[object]]::new()

function Assert([bool]$Condition, [string]$Reason) {
  if (-not $Condition) { throw $Reason }
}

function New-Fixture([string]$Name) {
  $root = Join-Path $testRoot $Name
  $candidate = Join-Path $root 'candidate'
  $production = Join-Path $root 'production'
  $files = @()
  foreach ($path in $paths) {
    $source = Join-Path $candidate ($path.Replace('/', '\'))
    $target = Join-Path $production ($path.Replace('/', '\'))
    New-Item -ItemType Directory -Force -Path (Split-Path -Parent $source), (Split-Path -Parent $target) | Out-Null
    [IO.File]::WriteAllText($source, "export const fixture = 'candidate:$Name`:$path';")
    [IO.File]::WriteAllText($target, "export const fixture = 'preimage:$Name`:$path';")
    $files += [ordered]@{
      path = $path
      candidate_sha256 = (Get-FileHash -LiteralPath $source -Algorithm SHA256).Hash
      production_preimage_sha256 = (Get-FileHash -LiteralPath $target -Algorithm SHA256).Hash
    }
  }
  $unlisted = Join-Path $production 'ops\ro-stack\dashboard\untouched.css'
  [IO.File]::WriteAllText($unlisted, 'keep-this-exact')
  $manifest = Join-Path $root 'manifest.json'
  [ordered]@{
    candidate_commit = 'aaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa'
    candidate_root = $candidate
    production_root = $production
    files = $files
  } | ConvertTo-Json -Depth 5 | Set-Content -LiteralPath $manifest -Encoding utf8
  return [pscustomobject]@{
    Root = $root; Candidate = $candidate; Production = $production
    Manifest = $manifest; Files = $files; Unlisted = $unlisted
  }
}

function Invoke-Tool($Fixture, [string[]]$Arguments, [string]$Shell = 'pwsh') {
  $modulePath = $env:PSModulePath
  if ($Shell -eq 'powershell.exe') { Remove-Item Env:PSModulePath -ErrorAction SilentlyContinue }
  try {
    $output = @(& $Shell -NoProfile -File $tool -Manifest $Fixture.Manifest -ProductionRoot $Fixture.Production -TestMode @Arguments 2>&1)
    $code = $LASTEXITCODE
  } finally { $env:PSModulePath = $modulePath }
  $json = try { ($output -join "`n") | ConvertFrom-Json } catch { $null }
  return [pscustomobject]@{ ExitCode = $code; Json = $json; Output = $output -join "`n" }
}

function Add-NewDependency($Fixture, [bool]$IncludeInManifest) {
  $relative = 'ops/ro-stack/persistent-agent/fixture-dependency.mjs'
  $source = Join-Path $Fixture.Candidate ($relative.Replace('/', '\'))
  New-Item -ItemType Directory -Force -Path (Split-Path -Parent $source) | Out-Null
  New-Item -ItemType Directory -Force -Path (Join-Path $Fixture.Production 'ops\ro-stack\persistent-agent') | Out-Null
  [IO.File]::WriteAllText($source, "export const dependency = true;")
  $entry = Join-Path $Fixture.Candidate 'ops\ro-stack\dashboard.mjs'
  [IO.File]::WriteAllText($entry, "import { dependency } from './persistent-agent/fixture-dependency.mjs';`nexport const fixture = dependency;")
  $manifest = Get-Content -LiteralPath $Fixture.Manifest -Raw | ConvertFrom-Json
  $manifest.files[0].candidate_sha256 = (Get-FileHash -LiteralPath $entry -Algorithm SHA256).Hash
  if ($IncludeInManifest) {
    $manifest.files += [pscustomobject]@{
      path = $relative
      candidate_sha256 = (Get-FileHash -LiteralPath $source -Algorithm SHA256).Hash
      production_preimage = 'ABSENT'
    }
  }
  $manifest | ConvertTo-Json -Depth 5 | Set-Content -LiteralPath $Fixture.Manifest -Encoding utf8
  return $relative
}

function Add-StartupRegistry($Fixture, [bool]$IncludeInManifest) {
  $relative = 'ops/ro-stack/persistent-agent/standard-farm-map-release-registry.json'
  $source = Join-Path $Fixture.Candidate ($relative.Replace('/', '\'))
  $target = Join-Path $Fixture.Production ($relative.Replace('/', '\'))
  New-Item -ItemType Directory -Force -Path (Split-Path -Parent $source), (Split-Path -Parent $target) | Out-Null
  [IO.File]::WriteAllText($source, '{"maps":[]}')
  $entry = Join-Path $Fixture.Candidate 'ops\ro-stack\dashboard.mjs'
  [IO.File]::WriteAllText($entry, @'
import { readFile } from 'node:fs/promises';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
const registryPath = join(dirname(fileURLToPath(import.meta.url)), 'persistent-agent', 'standard-farm-map-release-registry.json');
export const registry = JSON.parse(await readFile(registryPath, 'utf8'));
'@)
  $manifest = Get-Content -LiteralPath $Fixture.Manifest -Raw | ConvertFrom-Json
  $manifest.files[0].candidate_sha256 = (Get-FileHash -LiteralPath $entry -Algorithm SHA256).Hash
  if ($IncludeInManifest) {
    $manifest.files += [pscustomobject]@{
      path = $relative
      candidate_sha256 = (Get-FileHash -LiteralPath $source -Algorithm SHA256).Hash
      production_preimage = 'ABSENT'
    }
  }
  $manifest | ConvertTo-Json -Depth 5 | Set-Content -LiteralPath $Fixture.Manifest -Encoding utf8
  return $relative
}

function Add-ExactFixtureRuntime($Fixture) {
  $newFiles = @(
    @{ Path = 'ops/ro-stack/test-fixture-command.mjs'; Content = 'export const fixtureCommand = true;' },
    @{ Path = 'ops/ro-stack/web-latency-trace.mjs'; Content = 'export const trace = true;' },
    @{ Path = 'docs/project-control/canonical-test-fixtures.json'; Content = '{"identities":[]}' }
  )
  $manifest = Get-Content -LiteralPath $Fixture.Manifest -Raw | ConvertFrom-Json
  foreach ($file in $newFiles) {
    $source = Join-Path $Fixture.Candidate ($file.Path.Replace('/', '\'))
    New-Item -ItemType Directory -Force -Path (Split-Path -Parent $source) | Out-Null
    [IO.File]::WriteAllText($source, $file.Content)
    $manifest.files += [pscustomobject]@{
      path = $file.Path
      candidate_sha256 = (Get-FileHash -LiteralPath $source -Algorithm SHA256).Hash
      production_preimage = 'ABSENT'
    }
  }
  $manifest | ConvertTo-Json -Depth 5 | Set-Content -LiteralPath $Fixture.Manifest -Encoding utf8
}

function Add-MinimapFixture($Fixture, [switch]$UnlistedPng) {
  $pngPath = if ($UnlistedPng) { 'public/ro/client/minimaps/unlisted.png' } else { 'public/ro/client/minimaps/pay_fild07.png' }
  $pngSource = Join-Path $Fixture.Candidate ($pngPath.Replace('/', '\'))
  New-Item -ItemType Directory -Force -Path (Split-Path -Parent $pngSource) | Out-Null
  [IO.File]::WriteAllBytes($pngSource, [Convert]::FromBase64String('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAusB9WlLtPAAAAAASUVORK5CYII='))
  $pngHash = (Get-FileHash -LiteralPath $pngSource -Algorithm SHA256).Hash
  $manifestPath = 'public/ro/client/minimaps/manifest.json'
  $manifestSource = Join-Path $Fixture.Candidate ($manifestPath.Replace('/', '\'))
  [ordered]@{ entries = @([ordered]@{
    availability = 'AVAILABLE'
    webAsset = "/ro/client/minimaps/pay_fild07.png?v=$($pngHash.Substring(0,16).ToLowerInvariant())"
    outputHash = $pngHash.ToLowerInvariant()
  }) } | ConvertTo-Json -Depth 5 | Set-Content -LiteralPath $manifestSource -Encoding utf8
  $plan = Get-Content -LiteralPath $Fixture.Manifest -Raw | ConvertFrom-Json
  foreach ($path in @($manifestPath, $pngPath)) {
    $source = Join-Path $Fixture.Candidate ($path.Replace('/', '\'))
    $plan.files += [pscustomobject]@{
      path = $path
      candidate_sha256 = (Get-FileHash -LiteralPath $source -Algorithm SHA256).Hash
      production_preimage = 'ABSENT'
    }
  }
  $plan | ConvertTo-Json -Depth 5 | Set-Content -LiteralPath $Fixture.Manifest -Encoding utf8
  return $pngPath
}

function Set-ManifestFileCount($Fixture, [int]$Count) {
  $manifest = Get-Content -LiteralPath $Fixture.Manifest -Raw | ConvertFrom-Json
  for ($index = $manifest.files.Count; $index -lt $Count; $index++) {
    $relative = 'ops/ro-stack/dashboard/capacity-{0:D3}.js' -f $index
    $source = Join-Path $Fixture.Candidate ($relative.Replace('/', '\'))
    $target = Join-Path $Fixture.Production ($relative.Replace('/', '\'))
    [IO.File]::WriteAllText($source, "export const fixture = $index;")
    [IO.File]::WriteAllText($target, "export const fixture = -$index;")
    $manifest.files += [pscustomobject]@{
      path = $relative
      candidate_sha256 = (Get-FileHash -LiteralPath $source -Algorithm SHA256).Hash
      production_preimage_sha256 = (Get-FileHash -LiteralPath $target -Algorithm SHA256).Hash
    }
  }
  $manifest | ConvertTo-Json -Depth 5 | Set-Content -LiteralPath $Fixture.Manifest -Encoding utf8
  $Fixture.Files = @($manifest.files)
}

function Assert-Preimage($Fixture) {
  foreach ($file in $Fixture.Files) {
    $target = Join-Path $Fixture.Production ($file.path.Replace('/', '\'))
    Assert ((Get-FileHash -LiteralPath $target -Algorithm SHA256).Hash -eq $file.production_preimage_sha256) "preimage drift: $($file.path)"
  }
  Assert ([IO.File]::ReadAllText($Fixture.Unlisted) -eq 'keep-this-exact') 'unlisted file changed'
}

function Run-Test([string]$Name, [scriptblock]$Body) {
  try { & $Body; $checks.Add([pscustomobject]@{ name = $Name; status = 'PASS' }) }
  catch { $checks.Add([pscustomobject]@{ name = $Name; status = 'FAIL'; reason = $_.Exception.Message }) }
}

try {
  Run-Test 'valid precheck is read-only' {
    $f = New-Fixture 'precheck'
    $r = Invoke-Tool $f @('-Precheck')
    Assert ($r.ExitCode -eq 0 -and $r.Json.result -eq 'PRECHECK_PASS') $r.Output
    Assert ($r.Json.file_count -eq 3 -and -not $r.Json.production_touched) 'precheck receipt invalid'
    Assert ($r.Json.candidate_root -ceq $f.Candidate) 'precheck candidate root differs from manifest source'
    Assert-Preimage $f
  }
  Run-Test 'Windows PowerShell 5.1 precheck reaches the manifest path gate' {
    $f = New-Fixture 'ps51-precheck'
    $r = Invoke-Tool $f @('-Precheck') 'powershell.exe'
    Assert ($r.ExitCode -eq 0 -and $r.Json.result -eq 'PRECHECK_PASS') $r.Output
    Assert (-not $r.Json.production_touched -and $r.Json.file_count -eq $paths.Count) 'PS5.1 precheck changed fixture'
    Assert-Preimage $f
  }
  Run-Test 'Windows PowerShell 5.1 deploy and rollback preserve fixture bytes' {
    $f = New-Fixture 'ps51-deploy'
    $deployed = Invoke-Tool $f @('-Deploy') 'powershell.exe'
    Assert ($deployed.ExitCode -eq 0 -and $deployed.Json.result -eq 'DEPLOY_PASS') $deployed.Output
    $rolledBack = Invoke-Tool $f @('-Rollback', '-ReceiptPath', $deployed.Json.receipt) 'powershell.exe'
    Assert ($rolledBack.ExitCode -eq 0 -and $rolledBack.Json.result -eq 'ROLLBACK_PASS') $rolledBack.Output
    Assert-Preimage $f
  }
  Run-Test 'bad production preimage fails closed' {
    $f = New-Fixture 'bad-preimage'
    [IO.File]::AppendAllText((Join-Path $f.Production ($paths[0].Replace('/', '\'))), 'changed')
    $r = Invoke-Tool $f @('-Precheck')
    Assert ($r.ExitCode -ne 0 -and $r.Json.error -match 'CURRENT_HASH_MISMATCH') $r.Output
  }
  Run-Test 'bad candidate hash fails closed' {
    $f = New-Fixture 'bad-candidate'
    [IO.File]::AppendAllText((Join-Path $f.Candidate ($paths[0].Replace('/', '\'))), 'changed')
    $r = Invoke-Tool $f @('-Precheck')
    Assert ($r.ExitCode -ne 0 -and $r.Json.error -match 'CANDIDATE_HASH_MISMATCH') $r.Output
    Assert-Preimage $f
  }
  Run-Test 'unauthorized path fails closed' {
    $f = New-Fixture 'unauthorized'
    $m = Get-Content -LiteralPath $f.Manifest -Raw | ConvertFrom-Json
    $m.files[0].path = 'ops/ro-stack/ro-stack.ps1'
    $m | ConvertTo-Json -Depth 5 | Set-Content -LiteralPath $f.Manifest -Encoding utf8
    $r = Invoke-Tool $f @('-Precheck')
    Assert ($r.ExitCode -ne 0 -and $r.Json.error -match 'UNAUTHORIZED_WEB_PATH') $r.Output
    Assert-Preimage $f
  }
  Run-Test 'exact RO floor PNGs deploy and roll back; nearby path is denied' {
    $f = New-Fixture 'ro-floor-cycle'
    $manifest = Get-Content -LiteralPath $f.Manifest -Raw | ConvertFrom-Json
    $floorPaths = @('prontera-stone.png', 'field-grass.png', 'morocc-sand.png') |
      ForEach-Object { "public/ro/client/floors/$_" }
    foreach ($path in $floorPaths) {
      $source = Join-Path $f.Candidate ($path.Replace('/', '\'))
      New-Item -ItemType Directory -Force -Path (Split-Path -Parent $source) | Out-Null
      [IO.File]::WriteAllBytes($source, [byte[]](137, 80, 78, 71, 1, 2, 3))
      $manifest.files += [pscustomobject]@{
        path = $path
        candidate_sha256 = (Get-FileHash -LiteralPath $source -Algorithm SHA256).Hash
        production_preimage = 'ABSENT'
      }
    }
    $manifest | ConvertTo-Json -Depth 5 | Set-Content -LiteralPath $f.Manifest -Encoding utf8
    $precheck = Invoke-Tool $f @('-Precheck')
    Assert ($precheck.ExitCode -eq 0 -and $precheck.Json.file_count -eq 6) $precheck.Output
    $deploy = Invoke-Tool $f @('-Deploy')
    Assert ($deploy.ExitCode -eq 0 -and $deploy.Json.result -eq 'DEPLOY_PASS') $deploy.Output
    foreach ($path in $floorPaths) {
      Assert (Test-Path -LiteralPath (Join-Path $f.Production ($path.Replace('/', '\')))) "floor PNG missing: $path"
    }
    $rollback = Invoke-Tool $f @('-Rollback', '-ReceiptPath', $deploy.Json.receipt)
    Assert ($rollback.ExitCode -eq 0 -and $rollback.Json.result -eq 'ROLLBACK_PASS') $rollback.Output
    foreach ($path in $floorPaths) {
      Assert (-not (Test-Path -LiteralPath (Join-Path $f.Production ($path.Replace('/', '\'))))) "floor PNG remained: $path"
    }
    Assert-Preimage $f

    $denied = New-Fixture 'ro-floor-nearby-denied'
    $plan = Get-Content -LiteralPath $denied.Manifest -Raw | ConvertFrom-Json
    $plan.files[0].path = 'public/ro/client/floors/unverified.png'
    $plan | ConvertTo-Json -Depth 5 | Set-Content -LiteralPath $denied.Manifest -Encoding utf8
    $result = Invoke-Tool $denied @('-Precheck')
    Assert ($result.ExitCode -ne 0 -and $result.Json.error -match 'UNAUTHORIZED_WEB_PATH') $result.Output
  }
  Run-Test 'mid-deploy failure restores every preimage' {
    $f = New-Fixture 'mid-failure'
    $r = Invoke-Tool $f @('-Deploy', '-SimulateFailureAfter', '1')
    Assert ($r.ExitCode -ne 0 -and $r.Json.rollback -eq 'PREIMAGE_RESTORED') $r.Output
    Assert ($r.Json.failure_receipt -and (Test-Path -LiteralPath $r.Json.failure_receipt)) 'failure receipt path not returned'
    Assert-Preimage $f
    $failures = @(Get-ChildItem -LiteralPath (Join-Path $f.Production '.local\ro-stack\dashboard\deploy-receipts') -Recurse -File -Filter 'failure-*.json')
    Assert ($failures.Count -eq 1) 'failure receipt missing'
    $failureReceipt = Get-Content -LiteralPath $failures[0].FullName -Raw | ConvertFrom-Json
    Assert ($failureReceipt.candidate_root -ceq $f.Candidate) 'failure receipt candidate root differs from manifest source'
    Assert ($failureReceipt.status -eq 'FAILED' -and $failureReceipt.failure_phase -eq 'FILE_REPLACEMENT') 'failure phase missing'
    Assert ($failureReceipt.automatic_rollback_attempted -and $failureReceipt.final_preimage_validation.pass) 'automatic rollback proof missing'
  }
  Run-Test 'successful deploy and full rollback preserve unlisted files' {
    $f = New-Fixture 'full-cycle'
    $deploy = Invoke-Tool $f @('-Deploy')
    Assert ($deploy.ExitCode -eq 0 -and $deploy.Json.result -eq 'DEPLOY_PASS') $deploy.Output
    $receipt = Get-Content -LiteralPath $deploy.Json.receipt -Raw | ConvertFrom-Json
    Assert ($receipt.mode -eq 'DEPLOY' -and $receipt.files.Count -eq 3) 'deploy receipt incomplete'
    Assert ($receipt.candidate_root -ceq $f.Candidate) 'deploy receipt candidate root differs from manifest source'
    Assert ($receipt.dashboard_pid_before -ne $receipt.dashboard_pid_after) 'dashboard PID did not change'
    foreach ($file in $f.Files) {
      $target = Join-Path $f.Production ($file.path.Replace('/', '\'))
      Assert ((Get-FileHash -LiteralPath $target -Algorithm SHA256).Hash -eq $file.candidate_sha256) "candidate hash mismatch: $($file.path)"
      $source = Join-Path $f.Candidate ($file.path.Replace('/', '\'))
      Remove-Item -LiteralPath $source -Force
    }
    Assert ([IO.File]::ReadAllText($f.Unlisted) -eq 'keep-this-exact') 'unlisted file changed during deploy'
    $output = @(& pwsh -NoProfile -File $tool -ProductionRoot $f.Production -TestMode -Rollback -ReceiptPath $deploy.Json.receipt 2>&1)
    $rollback = [pscustomobject]@{ ExitCode = $LASTEXITCODE; Output = $output -join "`n";
      Json = try { ($output -join "`n") | ConvertFrom-Json } catch { $null } }
    Assert ($rollback.ExitCode -eq 0 -and $rollback.Json.result -eq 'ROLLBACK_PASS') $rollback.Output
    $rollbackReceipt = Get-Content -LiteralPath $rollback.Json.receipt -Raw | ConvertFrom-Json
    Assert ($rollbackReceipt.rollback_performed -and $rollbackReceipt.final_state -eq 'ORIGINAL_PREIMAGE') 'rollback receipt incomplete'
    Assert ($rollbackReceipt.candidate_root -ceq $f.Candidate) 'rollback receipt candidate root differs from manifest source'
    Assert-Preimage $f
  }
  Run-Test 'canonical minimap PNG and manifest precheck, deploy and rollback' {
    $f = New-Fixture 'minimap-cycle'
    $pngPath = Add-MinimapFixture $f
    $precheck = Invoke-Tool $f @('-Precheck')
    Assert ($precheck.ExitCode -eq 0 -and $precheck.Json.file_count -eq 5) $precheck.Output
    $deploy = Invoke-Tool $f @('-Deploy')
    Assert ($deploy.ExitCode -eq 0 -and $deploy.Json.result -eq 'DEPLOY_PASS') $deploy.Output
    Assert (Test-Path -LiteralPath (Join-Path $f.Production ($pngPath.Replace('/', '\')))) 'minimap PNG missing after deploy'
    $rollback = Invoke-Tool $f @('-Rollback', '-ReceiptPath', $deploy.Json.receipt)
    Assert ($rollback.ExitCode -eq 0 -and $rollback.Json.result -eq 'ROLLBACK_PASS') $rollback.Output
    Assert (-not (Test-Path -LiteralPath (Join-Path $f.Production ($pngPath.Replace('/', '\'))))) 'minimap PNG remained after rollback'
    Assert-Preimage $f
  }
  Run-Test 'unlisted minimap PNG is denied' {
    $f = New-Fixture 'minimap-unlisted'
    $pngPath = Add-MinimapFixture $f -UnlistedPng
    $r = Invoke-Tool $f @('-Precheck')
    Assert ($r.ExitCode -ne 0 -and $r.Json.error -eq "MINIMAP_ASSET_NOT_IN_CANONICAL_MANIFEST:$pngPath") $r.Output
    Assert-Preimage $f
  }
  Run-Test 'minimap PNG without manifest is denied' {
    $f = New-Fixture 'minimap-no-manifest'
    $pngPath = Add-MinimapFixture $f
    $plan = Get-Content -LiteralPath $f.Manifest -Raw | ConvertFrom-Json
    $plan.files = @($plan.files | Where-Object path -ne 'public/ro/client/minimaps/manifest.json')
    $plan | ConvertTo-Json -Depth 5 | Set-Content -LiteralPath $f.Manifest -Encoding utf8
    $r = Invoke-Tool $f @('-Precheck')
    Assert ($r.ExitCode -ne 0 -and $r.Json.error -eq 'MINIMAP_MANIFEST_REQUIRED') $r.Output
    Assert-Preimage $f
  }
  Run-Test 'exact fixture paths precheck, deploy and rollback as absent' {
    $f = New-Fixture 'exact-fixture-runtime'
    Add-ExactFixtureRuntime $f
    Assert (-not (Test-Path -LiteralPath (Join-Path $f.Production 'docs\project-control'))) 'new registry parent pre-exists'
    $precheck = Invoke-Tool $f @('-Precheck')
    Assert ($precheck.ExitCode -eq 0 -and $precheck.Json.file_count -eq 6) $precheck.Output
    $deploy = Invoke-Tool $f @('-Deploy')
    Assert ($deploy.ExitCode -eq 0 -and $deploy.Json.result -eq 'DEPLOY_PASS') $deploy.Output
    foreach ($path in @('ops/ro-stack/test-fixture-command.mjs', 'ops/ro-stack/web-latency-trace.mjs', 'docs/project-control/canonical-test-fixtures.json')) {
      Assert (Test-Path -LiteralPath (Join-Path $f.Production ($path.Replace('/', '\')))) "new fixture file missing: $path"
    }
    $rollback = Invoke-Tool $f @('-Rollback', '-ReceiptPath', $deploy.Json.receipt)
    Assert ($rollback.ExitCode -eq 0 -and $rollback.Json.result -eq 'ROLLBACK_PASS') $rollback.Output
    foreach ($path in @('ops/ro-stack/test-fixture-command.mjs', 'ops/ro-stack/web-latency-trace.mjs', 'docs/project-control/canonical-test-fixtures.json')) {
      Assert (-not (Test-Path -LiteralPath (Join-Path $f.Production ($path.Replace('/', '\'))))) "new fixture file survived rollback: $path"
    }
    Assert-Preimage $f
  }
  Run-Test 'nearby fixture paths, traversal and absolute paths fail closed' {
    $pathsToReject = @(
      @{ Path = 'ops/ro-stack/test-fixture-command-extra.mjs'; Error = 'UNAUTHORIZED_WEB_PATH' },
      @{ Path = 'ops/ro-stack/web-latency-trace-extra.mjs'; Error = 'UNAUTHORIZED_WEB_PATH' },
      @{ Path = 'docs/project-control/canonical-test-fixtures-extra.json'; Error = 'UNAUTHORIZED_WEB_PATH' },
      @{ Path = 'docs/project-control/../canonical-test-fixtures.json'; Error = 'INVALID_MANIFEST_PATH' },
      @{ Path = 'C:/ops/ro-stack/test-fixture-command.mjs'; Error = 'INVALID_MANIFEST_PATH' }
    )
    $index = 0
    foreach ($case in $pathsToReject) {
      $f = New-Fixture "fixture-reject-$index"
      $manifest = Get-Content -LiteralPath $f.Manifest -Raw | ConvertFrom-Json
      $manifest.files[0].path = $case.Path
      $manifest | ConvertTo-Json -Depth 5 | Set-Content -LiteralPath $f.Manifest -Encoding utf8
      $result = Invoke-Tool $f @('-Precheck')
      Assert ($result.ExitCode -ne 0 -and $result.Json.error -match $case.Error) $result.Output
      Assert-Preimage $f
      $index++
    }
  }
  Run-Test '256 explicit files pass precheck without mutation' {
    $f = New-Fixture 'capacity-256'
    Set-ManifestFileCount $f 256
    $r = Invoke-Tool $f @('-Precheck')
    Assert ($r.ExitCode -eq 0 -and $r.Json.result -eq 'PRECHECK_PASS') $r.Output
    Assert ($r.Json.file_count -eq 256 -and -not $r.Json.production_touched) 'capacity precheck receipt invalid'
    Assert-Preimage $f
  }
  Run-Test '257 explicit files pass the replacement policy' {
    $f = New-Fixture 'capacity-257'
    Set-ManifestFileCount $f 257
    $r = Invoke-Tool $f @('-Precheck')
    Assert ($r.ExitCode -eq 0 -and $r.Json.file_count -eq 257) $r.Output
    Assert (-not $r.Json.production_touched) 'out-of-bounds precheck mutated Production fixture'
    Assert-Preimage $f
  }
  Run-Test 'rollback rejects receipt candidate root mismatch' {
    $f = New-Fixture 'root-mismatch'
    $deploy = Invoke-Tool $f @('-Deploy')
    Assert ($deploy.ExitCode -eq 0 -and $deploy.Json.result -eq 'DEPLOY_PASS') $deploy.Output
    $receipt = Get-Content -LiteralPath $deploy.Json.receipt -Raw | ConvertFrom-Json
    $receipt.candidate_root = Join-Path $f.Root 'other-candidate'
    $receipt | ConvertTo-Json -Depth 12 | Set-Content -LiteralPath $deploy.Json.receipt -Encoding utf8
    $output = @(& pwsh -NoProfile -File $tool -ProductionRoot $f.Production -TestMode -Rollback -ReceiptPath $deploy.Json.receipt 2>&1)
    $result = try { ($output -join "`n") | ConvertFrom-Json } catch { $null }
    Assert ($LASTEXITCODE -ne 0 -and $result.error -eq 'ROLLBACK_RECEIPT_MISMATCH') ($output -join "`n")
    foreach ($file in $f.Files) {
      $target = Join-Path $f.Production ($file.path.Replace('/', '\'))
      Assert ((Get-FileHash -LiteralPath $target -Algorithm SHA256).Hash -eq $file.candidate_sha256) "candidate file changed after refused rollback: $($file.path)"
    }
  }
  Run-Test 'rollback succeeds with candidate Dashboard down' {
    $f = New-Fixture 'down-rollback'
    $deploy = Invoke-Tool $f @('-Deploy')
    Assert ($deploy.ExitCode -eq 0 -and $deploy.Json.result -eq 'DEPLOY_PASS') $deploy.Output
    $output = @(& pwsh -NoProfile -File $tool -ProductionRoot $f.Production -TestMode -Rollback -SimulateDashboardDown -ReceiptPath $deploy.Json.receipt 2>&1)
    $code = $LASTEXITCODE
    $rollback = try { ($output -join "`n") | ConvertFrom-Json } catch { $null }
    Assert ($code -eq 0 -and $rollback.result -eq 'ROLLBACK_PASS') ($output -join "`n")
    Assert ($rollback.runtime.Counts[3] -eq 1 -and $rollback.runtime.Health) 'Dashboard was not restored'
    Assert-Preimage $f
  }
  Run-Test 'missing imported module rejects precheck before mutation' {
    $f = New-Fixture 'missing-import'
    $dependency = Add-NewDependency $f $false
    $r = Invoke-Tool $f @('-Precheck')
    Assert ($r.ExitCode -ne 0 -and $r.Json.error -match 'DEPLOYMENT_RUNTIME_CLOSURE_FAILED') $r.Output
    Assert (-not $r.Json.production_touched) 'precheck mutated Production fixture'
    Assert (-not (Test-Path -LiteralPath (Join-Path $f.Production $dependency))) 'missing dependency appeared in Production fixture'
    Assert-Preimage $f
  }
  Run-Test 'unlisted top-level readFile asset rejects precheck before mutation' {
    $f = New-Fixture 'missing-startup-registry'
    $relative = Add-StartupRegistry $f $false
    $r = Invoke-Tool $f @('-Precheck')
    Assert ($r.ExitCode -ne 0 -and $r.Json.error -match [regex]::Escape($relative)) $r.Output
    Assert (-not $r.Json.production_touched) 'startup asset precheck mutated Production fixture'
    Assert (-not (Test-Path -LiteralPath (Join-Path $f.Production $relative))) 'unlisted startup asset appeared in Production fixture'
    Assert-Preimage $f
  }
  Run-Test 'changed top-level readFile asset rejects precheck before mutation' {
    $f = New-Fixture 'changed-startup-registry'
    $relative = Add-StartupRegistry $f $false
    $target = Join-Path $f.Production $relative
    [IO.File]::WriteAllText($target, '{"maps":["old"]}')
    $r = Invoke-Tool $f @('-Precheck')
    Assert ($r.ExitCode -ne 0 -and $r.Json.error -match [regex]::Escape($relative)) $r.Output
    Assert (-not $r.Json.production_touched) 'changed startup asset precheck mutated Production fixture'
    Assert ([IO.File]::ReadAllText($target) -eq '{"maps":["old"]}') 'changed startup asset preimage changed'
    Assert-Preimage $f
  }
  Run-Test 'pre-existing top-level readFile asset remains available without candidate copy' {
    $f = New-Fixture 'inherited-startup-registry'
    $relative = Add-StartupRegistry $f $false
    $source = Join-Path $f.Candidate $relative
    $target = Join-Path $f.Production $relative
    [IO.File]::WriteAllText($target, '{"maps":[]}')
    Remove-Item -LiteralPath $source -Force
    $r = Invoke-Tool $f @('-Precheck')
    Assert ($r.ExitCode -eq 0 -and $r.Json.result -eq 'PRECHECK_PASS') $r.Output
    Assert ([IO.File]::ReadAllText($target) -eq '{"maps":[]}') 'inherited startup asset changed'
    Assert-Preimage $f
  }
  Run-Test 'listed top-level readFile asset deploys and rolls back exactly' {
    $f = New-Fixture 'listed-startup-registry'
    $relative = Add-StartupRegistry $f $true
    $precheck = Invoke-Tool $f @('-Precheck')
    Assert ($precheck.ExitCode -eq 0 -and $precheck.Json.file_count -eq 4) $precheck.Output
    $deploy = Invoke-Tool $f @('-Deploy')
    Assert ($deploy.ExitCode -eq 0 -and $deploy.Json.result -eq 'DEPLOY_PASS') $deploy.Output
    $target = Join-Path $f.Production $relative
    Assert ((Get-FileHash -LiteralPath $target -Algorithm SHA256).Hash -eq (Get-FileHash -LiteralPath (Join-Path $f.Candidate $relative) -Algorithm SHA256).Hash) 'startup asset deployed hash mismatch'
    $rollback = Invoke-Tool $f @('-Rollback', '-ReceiptPath', $deploy.Json.receipt)
    Assert ($rollback.ExitCode -eq 0 -and $rollback.Json.result -eq 'ROLLBACK_PASS') $rollback.Output
    Assert (-not (Test-Path -LiteralPath $target)) 'startup asset remained after rollback'
    Assert-Preimage $f
  }
  Run-Test 'invalid listed startup JSON rejects precheck before mutation' {
    $f = New-Fixture 'invalid-startup-registry'
    $relative = Add-StartupRegistry $f $true
    $source = Join-Path $f.Candidate $relative
    [IO.File]::WriteAllText($source, '{invalid')
    $manifest = Get-Content -LiteralPath $f.Manifest -Raw | ConvertFrom-Json
    ($manifest.files | Where-Object path -eq $relative).candidate_sha256 = (Get-FileHash -LiteralPath $source -Algorithm SHA256).Hash
    $manifest | ConvertTo-Json -Depth 5 | Set-Content -LiteralPath $f.Manifest -Encoding utf8
    $r = Invoke-Tool $f @('-Precheck')
    Assert ($r.ExitCode -ne 0 -and $r.Json.error -match 'PARSE_FAILED') $r.Output
    Assert (-not $r.Json.production_touched) 'invalid startup JSON precheck mutated Production fixture'
    Assert (-not (Test-Path -LiteralPath (Join-Path $f.Production $relative))) 'invalid startup JSON appeared in Production fixture'
    Assert-Preimage $f
  }
  Run-Test 'new dependency deploys and explicit rollback removes only listed new file' {
    $f = New-Fixture 'new-dependency'
    $dependency = Add-NewDependency $f $true
    $precheck = Invoke-Tool $f @('-Precheck')
    Assert ($precheck.ExitCode -eq 0 -and $precheck.Json.post_deploy_import_closure) $precheck.Output
    $deploy = Invoke-Tool $f @('-Deploy')
    Assert ($deploy.ExitCode -eq 0 -and $deploy.Json.result -eq 'DEPLOY_PASS') $deploy.Output
    Assert (Test-Path -LiteralPath (Join-Path $f.Production $dependency)) 'new dependency not delivered'
    $output = @(& pwsh -NoProfile -File $tool -ProductionRoot $f.Production -TestMode -Rollback -ReceiptPath $deploy.Json.receipt 2>&1)
    $rollback = try { ($output -join "`n") | ConvertFrom-Json } catch { $null }
    Assert ($LASTEXITCODE -eq 0 -and $rollback.result -eq 'ROLLBACK_PASS') ($output -join "`n")
    Assert (-not (Test-Path -LiteralPath (Join-Path $f.Production $dependency))) 'new dependency remained after rollback'
    Assert-Preimage $f
  }
  Run-Test 'failed start writes bounded failure receipt and removes new file' {
    $f = New-Fixture 'failed-start'
    $dependency = Add-NewDependency $f $true
    $watch = [Diagnostics.Stopwatch]::StartNew()
    $r = Invoke-Tool $f @('-Deploy', '-SimulateStartFailure')
    $watch.Stop()
    Assert ($r.ExitCode -ne 0 -and $watch.Elapsed.TotalSeconds -lt 30) $r.Output
    Assert ($r.Json.failure_receipt -and (Test-Path -LiteralPath $r.Json.failure_receipt)) 'failed start receipt path not returned'
    $failures = @(Get-ChildItem -LiteralPath (Join-Path $f.Production '.local\ro-stack\dashboard\deploy-receipts') -Recurse -File -Filter 'failure-*.json')
    Assert ($failures.Count -eq 1) 'failure receipt missing'
    $receipt = Get-Content -LiteralPath $failures[0].FullName -Raw | ConvertFrom-Json
    Assert ($receipt.status -eq 'FAILED' -and $receipt.failure_phase -eq 'DASHBOARD_START') 'failure receipt phase invalid'
    Assert ($receipt.candidate_root -ceq $f.Candidate -and $receipt.manifest_hash) 'failure provenance incomplete'
    Assert ($receipt.automatic_rollback_result -eq 'PREIMAGE_RESTORED' -and $receipt.final_preimage_validation.pass) 'automatic rollback proof missing'
    Assert (-not (Test-Path -LiteralPath (Join-Path $f.Production $dependency))) 'new dependency remained after failed deploy'
    Assert-Preimage $f
  }
  Run-Test 'occupied new-file target is rejected before mutation' {
    $f = New-Fixture 'occupied-target'
    $dependency = Add-NewDependency $f $true
    $target = Join-Path $f.Production $dependency
    [IO.File]::WriteAllText($target, 'unlisted-owner')
    $r = Invoke-Tool $f @('-Precheck')
    Assert ($r.ExitCode -ne 0 -and $r.Json.error -match 'TARGET_EXPECTED_ABSENT') $r.Output
    Assert ([IO.File]::ReadAllText($target) -eq 'unlisted-owner') 'occupied target changed'
    Assert-Preimage $f
  }
  Run-Test 'rollback refuses changed new file without deleting it' {
    $f = New-Fixture 'new-file-drift'
    $dependency = Add-NewDependency $f $true
    $deploy = Invoke-Tool $f @('-Deploy')
    Assert ($deploy.ExitCode -eq 0 -and $deploy.Json.result -eq 'DEPLOY_PASS') $deploy.Output
    $target = Join-Path $f.Production $dependency
    [IO.File]::WriteAllText($target, 'changed-after-deploy')
    $output = @(& pwsh -NoProfile -File $tool -ProductionRoot $f.Production -TestMode -Rollback -ReceiptPath $deploy.Json.receipt 2>&1)
    $rollback = try { ($output -join "`n") | ConvertFrom-Json } catch { $null }
    Assert ($LASTEXITCODE -ne 0 -and $rollback.error -match 'CURRENT_HASH_MISMATCH') ($output -join "`n")
    Assert ([IO.File]::ReadAllText($target) -eq 'changed-after-deploy') 'unknown changed file deleted'
    Assert ([IO.File]::ReadAllText($f.Unlisted) -eq 'keep-this-exact') 'unlisted file changed'
  }
} finally {
  $resolved = [IO.Path]::GetFullPath($testRoot)
  $temp = [IO.Path]::GetFullPath([IO.Path]::GetTempPath())
  if (-not $resolved.StartsWith($temp, [StringComparison]::OrdinalIgnoreCase) -or
      (Split-Path -Leaf $resolved) -notlike 'manifest-tool-test-*') {
    throw 'UNSAFE_TEST_CLEANUP_TARGET'
  }
  if (Test-Path -LiteralPath $resolved) { Remove-Item -LiteralPath $resolved -Recurse -Force }
}

$failed = @($checks | Where-Object status -eq 'FAIL')
$checks | ForEach-Object { if ($_.status -eq 'PASS') { "PASS $($_.name)" } else { "FAIL $($_.name): $($_.reason)" } }
"$($checks.Count - $failed.Count)/$($checks.Count) manifest deployment checks passed"
if ($failed.Count) { exit 1 }
