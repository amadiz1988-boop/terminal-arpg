[CmdletBinding()]
param(
  [switch]$Precheck,
  [switch]$Deploy,
  [switch]$Rollback,
  [string]$Manifest,
  [Parameter(Mandatory = $true)][string]$ProductionRoot,
  [string]$ReceiptPath,
  [string]$ReceiptDirectory,
  [string]$OwnerTaskId,
  [ValidateSet('assets', 'web')][string]$KrmPhase,
  [switch]$KrmWebRecovery,
  [switch]$G108DashboardRecovery,
  [switch]$V2DashboardRecovery,
  [switch]$V2RollbackContinuation,
  [switch]$G108DashboardReconcile,
  [string]$RecoveryAdmissionSha256,
  [string]$RecoveryTestContextSha256,
  [string]$KrmTransaction,
  [string]$G95Transaction,
  [string]$V2Transaction,
  [string]$V2TestRunRoot,
  [switch]$TestMode,
  [ValidateRange(1,1740000)][int]$PayloadBudgetMilliseconds = 1740000,
  [int]$SimulateFailureAfter = 0,
  [switch]$SimulateStartFailure,
  [switch]$SimulateDashboardDown
)

$ErrorActionPreference = 'Stop'
if($V2RollbackContinuation -and (-not $Rollback -or -not $V2Transaction -or $Deploy -or $Precheck -or $V2DashboardRecovery)){throw 'G106_ROLLBACK_ARGUMENTS'}
if ($V2TestRunRoot -and -not $TestMode) { throw 'V2_TEST_RUN_ROOT_TEST_ONLY' }
. (Join-Path $PSScriptRoot 'governance-json.ps1')
. (Join-Path $PSScriptRoot 'job-breakaway-launch.ps1')
# Node child output and this tool's JSON result use UTF-8 explicitly, independent
# of the console code page inherited by a redirected process.
try { [Console]::OutputEncoding = Get-GovernanceUtf8Encoding } catch { throw 'CONSOLE_UTF8_ENCODING_UNAVAILABLE' }
$canonicalProduction = 'C:\Users\Administrator\ghost-island-production\ro-stack'
$watchdogName = 'GhostIslandRO-WebInfraWatchdog'
$script:fixtureDashboardPid = 9000
$script:watchdogWasEnabled = $false
$script:watchdogChanged = $false
$script:watchdogStateCaptured = $false
$script:simulatedStartFailureConsumed = $false
$script:completePaths = $null
$script:payloadTimer = [Diagnostics.Stopwatch]::StartNew()
$script:fixtureDrainMilliseconds = 0
$script:drainClockOrigin = [DateTime]::UtcNow
$script:oldStartHold = $false
$script:oldStartRequired = $false
$script:oldStartFault = $false
$script:oldStartDrain = $null
$manifestPolicy = Read-GovernanceJson ([IO.Path]::GetFullPath((Join-Path $PSScriptRoot '../../docs/project-control/web-manifest-safety-policy.json')))
function Invoke-CompleteCheck([string]$Mode, [string]$File, [string]$Root) {
  $output = & node (Join-Path $PSScriptRoot 'web-complete-manifest.mjs') $Mode $File $Root 2>&1 | Out-String
  if ($LASTEXITCODE -ne 0) { throw "COMPLETE_MANIFEST_FAILED:$($output.Trim())" }
  return ($output | ConvertFrom-Json)
}

function Get-Sha256([string]$Path) {
  return (Get-FileHash -LiteralPath $Path -Algorithm SHA256).Hash.ToUpperInvariant()
}

function Test-FullyQualifiedPath([string]$Path) {
  return [bool]($Path -match '^[A-Za-z]:[\\/]' -or
    $Path -match '^\\\\[^\\]+\\[^\\]+(?:\\|$)')
}

function Assert-WithinRoot([string]$Root, [string]$RelativePath) {
  if (-not $script:completePaths -and ($RelativePath -notmatch '^[A-Za-z0-9_./-]+$' -or
      $RelativePath -match '(^|/)\.{1,2}(/|$)' -or $RelativePath.Contains('//'))) {
    throw "INVALID_MANIFEST_PATH:$RelativePath"
  }
  $webPath = $RelativePath -eq 'ops/ro-stack/dashboard.mjs' -or
    $RelativePath -match '^ops/ro-stack/dashboard/[A-Za-z0-9_./-]+\.(js|mjs|css|html|json)$' -or
    $RelativePath -match '^ops/ro-stack/web-experience/[A-Za-z0-9_./-]+\.(mjs|json)$' -or
    $RelativePath -match '^ops/ro-stack/persistent-agent/[A-Za-z0-9_-]+\.mjs$' -or
    $RelativePath -in @(
      'ops/ro-stack/persistent-agent/standard-farm-map-release-registry.json',
      'ops/ro-stack/persistent-agent/quest-content/novice-onboarding.allowlists.json',
      'ops/ro-stack/persistent-agent/quest-sequences/novice-onboarding.json'
    ) -or
    $RelativePath -match '^public/ro/data/map-info/[A-Za-z0-9_-]+\.json$' -or
    $RelativePath -eq 'public/ro/client/minimaps/manifest.json' -or
    $RelativePath -match '^public/ro/client/minimaps/[A-Za-z0-9_-]+\.png$' -or
    $RelativePath -eq 'public/ro/client/skills/manifest.json' -or
    $RelativePath -match '^public/ro/client/skills/[A-Z0-9_]+\.png$' -or
    $RelativePath -eq 'docs/ro-asset-index/skills.json' -or
    $RelativePath -in @('public/ro/client/floors/prontera-stone.png',
      'public/ro/client/floors/field-grass.png', 'public/ro/client/floors/morocc-sand.png') -or
    $RelativePath -in @('ops/ro-stack/support-session.mjs', 'ops/ro-stack/ops-control-plane.mjs',
      'ops/ro-stack/web-observation.mjs', 'ops/ro-stack/web-latency-trace.mjs',
      'ops/ro-stack/test-fixture-command.mjs',
      'docs/project-control/canonical-test-fixtures.json', 'public/ro/data/map-info.json')
  if ($script:completePaths) { $webPath = $script:completePaths.Contains($RelativePath) }
  if (-not $webPath) { throw "UNAUTHORIZED_WEB_PATH:$RelativePath" }
  $full = [IO.Path]::GetFullPath((Join-Path $Root ($RelativePath.Replace('/', '\'))))
  $prefix = $Root.TrimEnd('\') + '\'
  if (-not $full.StartsWith($prefix, [StringComparison]::OrdinalIgnoreCase)) {
    throw "PATH_ESCAPES_ROOT:$RelativePath"
  }
  $part = $full
  while ($part.Length -ge $prefix.Length) {
    if (Test-Path -LiteralPath $part) {
      $item = Get-Item -LiteralPath $part -Force
      if ($item.Attributes -band [IO.FileAttributes]::ReparsePoint) {
        throw "REPARSE_POINT_FORBIDDEN:$RelativePath"
      }
    }
    $part = Split-Path -Parent $part
  }
  return $full
}

function Read-Plan {
  if (@(@($Precheck, $Deploy, $Rollback) | Where-Object { $_ }).Count -ne 1) {
    throw 'SELECT_EXACTLY_ONE_MODE'
  }
  if ($SimulateFailureAfter -lt 0 -or ($SimulateFailureAfter -gt 0 -and (-not $TestMode -or -not $Deploy))) {
    throw 'SIMULATED_FAILURE_TEST_MODE_ONLY'
  }
  if ($SimulateDashboardDown -and (-not $TestMode -or -not $Rollback)) {
    throw 'SIMULATED_DASHBOARD_DOWN_TEST_MODE_ONLY'
  }
  if ($SimulateStartFailure -and (-not $TestMode -or -not $Deploy)) {
    throw 'SIMULATED_START_FAILURE_TEST_MODE_ONLY'
  }
  $manifestInput = if ($Rollback -and -not $Manifest -and $ReceiptPath) {
    Join-Path (Split-Path -Parent $ReceiptPath) 'manifest.json'
  } else { $Manifest }
  if (-not $manifestInput -or -not (Test-FullyQualifiedPath $manifestInput) -or
      -not (Test-Path -LiteralPath $manifestInput -PathType Leaf)) { throw 'MANIFEST_ABSOLUTE_PATH_REQUIRED' }
  $manifestPath = (Resolve-Path -LiteralPath $manifestInput).Path
  if ((Get-Item -LiteralPath $manifestPath).Length -gt $manifestPolicy.max_manifest_bytes) { throw 'MANIFEST_BYTES_EXCEED_POLICY' }
  $data = Read-GovernanceJson $manifestPath
  $complete = $data.schema_version -eq 'web-complete-v1'
  $v2 = [string]$data.promotion_mode -ceq 'KRM_DECLARATIVE_WEB_V2'
  if ($v2 -and -not $TestMode -and $V2Transaction -cne [string]$data.release_data.release_id) { throw 'V2_OWNED_ADMISSION_REQUIRED' }
  $script:v2 = $v2
  if ($V2TestRunRoot -and -not $v2) { throw 'V2_TEST_MANIFEST_REQUIRED' }
  $g95 = [string]$data.promotion_mode -ceq 'KRM_WEB_ONLY_G95'
  if ($g95 -and (-not $G95Transaction -or $G95Transaction -cne [string]$data.web_only_governance.transaction_id)) { throw 'G95_GOVERNED_EXECUTOR_REQUIRED' }
  if ($G95Transaction -and -not $g95) { throw 'G95_MANIFEST_REQUIRED' }
  $completeSchema = $null
  if ($complete) {
    # schema -> validateReleaseData uses the fixed source-controlled
    # web-runtime-source-policy.mjs. completePaths is full inventory, not a
    # separate WEB_ONLY write allowlist. The same gate runs on rollback.
    $completeSchema = Invoke-CompleteCheck 'schema' $manifestPath $ProductionRoot
    $script:completePaths = [Collections.Generic.HashSet[string]]::new([StringComparer]::Ordinal)
    foreach ($f in (@($data.files) + @($data.removed_files))) { $script:completePaths.Add([string]$f.path) | Out-Null }
  } elseif (-not $TestMode -and -not $Rollback) { throw 'COMPLETE_MANIFEST_REQUIRED' }
  if ($data.candidate_commit -notmatch '^[0-9a-fA-F]{40}$' -or
      -not (Test-FullyQualifiedPath ([string]$data.candidate_root)) -or
      -not (Test-FullyQualifiedPath ([string]$data.production_root))) {
    throw 'MANIFEST_SCHEMA_INVALID'
  }
  $production = (Resolve-Path -LiteralPath $ProductionRoot).Path
  $candidate = if ($Rollback) { [IO.Path]::GetFullPath([string]$data.candidate_root) } else {
    (Resolve-Path -LiteralPath $data.candidate_root).Path }
  if ((Get-Item -LiteralPath $production).Attributes -band [IO.FileAttributes]::ReparsePoint -or
      (-not $Rollback -and (Get-Item -LiteralPath $candidate).Attributes -band [IO.FileAttributes]::ReparsePoint)) {
    throw 'REPARSE_ROOT_FORBIDDEN'
  }
  if ($production -ine ([IO.Path]::GetFullPath([string]$data.production_root)).TrimEnd('\')) {
    throw 'MANIFEST_PRODUCTION_ROOT_MISMATCH'
  }
  if ($TestMode) {
    if ($production -ieq $canonicalProduction) { throw 'TEST_MODE_CANNOT_TARGET_PRODUCTION' }
    if (-not $production.StartsWith([IO.Path]::GetTempPath(), [StringComparison]::OrdinalIgnoreCase)) {
      throw 'TEST_MODE_TEMP_ROOT_REQUIRED'
    }
  } elseif ($production -ine $canonicalProduction) {
    throw 'PRODUCTION_ROOT_NOT_CANONICAL'
  }
  $files = @($data.files)
  if ($files.Count -lt 1 -or $files.Count -gt $manifestPolicy.max_files) { throw 'MANIFEST_FILE_COUNT_OUT_OF_BOUNDS' }
  $minimapPngs = @($files | Where-Object { [string]$_.path -match '^public/ro/client/minimaps/[A-Za-z0-9_-]+\.png$' })
  $minimapHashes = @{}
  if ($minimapPngs.Count -gt 0) {
    $minimapManifestPath = 'public/ro/client/minimaps/manifest.json'
    if (-not @($files | Where-Object { [string]$_.path -ceq $minimapManifestPath }).Count) {
      throw 'MINIMAP_MANIFEST_REQUIRED'
    }
    $minimapRoot = if ($Rollback) { $production } else { $candidate }
    $minimapSource = Join-Path $minimapRoot ($minimapManifestPath.Replace('/', '\'))
    if (-not (Test-Path -LiteralPath $minimapSource -PathType Leaf)) { throw 'MINIMAP_MANIFEST_MISSING' }
    $minimapData = Read-GovernanceJson $minimapSource
    foreach ($entry in @($minimapData.entries)) {
      if ([string]$entry.availability -ne 'AVAILABLE') { continue }
      $asset = [string]$entry.webAsset
      $hash = [string]$entry.outputHash
      if ($asset -notmatch '^/ro/client/minimaps/([A-Za-z0-9_-]+\.png)\?v=[0-9a-fA-F]{16}$') {
        throw 'MINIMAP_MANIFEST_ENTRY_INVALID'
      }
      $assetPath = 'public/ro/client/minimaps/' + $Matches[1]
      if ($hash -notmatch '^[0-9a-fA-F]{64}$') { throw 'MINIMAP_MANIFEST_ENTRY_INVALID' }
      if ($minimapHashes.ContainsKey($assetPath)) { throw "MINIMAP_MANIFEST_DUPLICATE:$assetPath" }
      $minimapHashes[$assetPath] = $hash.ToUpperInvariant()
    }
  }
  $seen = [Collections.Generic.HashSet[string]]::new([StringComparer]::OrdinalIgnoreCase)
  $entries = [Collections.Generic.List[object]]::new()
  [long]$payloadBytes = 0
  foreach ($file in $files) {
    $relative = [string]$file.path
    if (-not $seen.Add($relative)) { throw "DUPLICATE_MANIFEST_PATH:$relative" }
    if ($relative -match '^public/ro/client/minimaps/[A-Za-z0-9_-]+\.png$' -and
        (-not $minimapHashes.ContainsKey($relative) -or
         $minimapHashes[$relative] -ne ([string]$file.candidate_sha256).ToUpperInvariant())) {
      throw "MINIMAP_ASSET_NOT_IN_CANONICAL_MANIFEST:$relative"
    }
    $preimageAbsent = [string]$file.production_preimage -ceq 'ABSENT'
    if ([string]$file.candidate_sha256 -notmatch '^[0-9a-fA-F]{64}$' -or
        (-not $preimageAbsent -and [string]$file.production_preimage_sha256 -notmatch '^[0-9a-fA-F]{64}$') -or
        ($preimageAbsent -and $file.production_preimage_sha256)) {
      throw "MANIFEST_HASH_INVALID:$relative"
    }
    $source = if ($Rollback) { $null } else { Assert-WithinRoot -Root $candidate -RelativePath $relative }
    $target = Assert-WithinRoot -Root $production -RelativePath $relative
    if ((-not $Rollback -and -not (Test-Path -LiteralPath $source -PathType Leaf)) -or
        (-not $preimageAbsent -and -not (Test-Path -LiteralPath (Split-Path -Parent $target) -PathType Container)) -or
        ($Rollback -and -not (Test-Path -LiteralPath $target -PathType Leaf)) -or
        (-not $Rollback -and -not $preimageAbsent -and -not (Test-Path -LiteralPath $target -PathType Leaf))) {
      throw "MANIFEST_FILE_MISSING:$relative"
    }
    $candidateHash = ([string]$file.candidate_sha256).ToUpperInvariant()
    $preimageHash = if ($preimageAbsent) { 'ABSENT' } else { ([string]$file.production_preimage_sha256).ToUpperInvariant() }
    if ($file.backup_sha256 -and ([string]$file.backup_sha256).ToUpperInvariant() -ne $preimageHash) {
      throw "MANIFEST_BACKUP_HASH_MISMATCH:$relative"
    }
    if (-not $Rollback -and (Get-Sha256 $source) -ne $candidateHash) {
      throw "CANDIDATE_HASH_MISMATCH:$relative"
    }
    if ($preimageAbsent -and -not $Rollback) {
      if (Test-Path -LiteralPath $target) { throw "TARGET_EXPECTED_ABSENT:$relative" }
    } else {
      $expectedCurrent = if ($Rollback) { $candidateHash } else { $preimageHash }
      if ((Get-Sha256 $target) -ne $expectedCurrent) { throw "CURRENT_HASH_MISMATCH:$relative" }
    }
    if (-not $Rollback) {
      $size = (Get-Item -LiteralPath $source).Length
      if ($size -gt $manifestPolicy.max_single_file_bytes) { throw 'SINGLE_FILE_BYTES_EXCEED_POLICY' }
      if ($complete -and $size -ne $file.size) { throw 'MANIFEST_FILE_SIZE_MISMATCH' }
      $payloadBytes += $size
      if ($payloadBytes -gt $manifestPolicy.max_payload_bytes) { throw 'PAYLOAD_BYTES_EXCEED_POLICY' }
    }
    $entries.Add([pscustomobject]@{
      Path = $relative; Source = $source; Target = $target
      CandidateHash = $candidateHash; PreimageHash = $preimageHash; PreimageAbsent = $preimageAbsent
    })
  }
  if ($v2) {
    foreach ($deleted in @($data.removed_files)) {
      $relative = [string]$deleted.path
      $target = Assert-WithinRoot -Root $production -RelativePath $relative
      if (-not $seen.Add($relative)) { throw 'V2_DUPLICATE_TOMBSTONE' }
      if ($Rollback) { if (Test-Path -LiteralPath $target) { throw 'V2_DELETED_PATH_DRIFT' } }
      elseif ((Get-Sha256 $target) -ne [string]$deleted.before_sha256) { throw 'V2_DELETE_PREIMAGE_CHANGED' }
      $entries.Add([pscustomobject]@{ Path=$relative; Source=$null; Target=$target; CandidateHash=$null;
        PreimageHash=[string]$deleted.before_sha256; PreimageAbsent=$false; Deleted=$true })
    }
  }
  if (-not $TestMode -and -not $Rollback) {
    $gitSource = if ($g95 -or $v2) { [string]$data.source_root } else { $candidate }
    $head = (& git -C $gitSource rev-parse HEAD 2>&1 | Out-String).Trim()
    if ($LASTEXITCODE -ne 0 -or $head -ine [string]$data.candidate_commit) {
      throw 'CANDIDATE_COMMIT_MISMATCH'
    }
    $dirty = @(& git -C $gitSource status --porcelain --untracked-files=all 2>&1)
    $materializedAdmission = $postDebtFixture -and $data.eol_materialization -and
      (($gateOutput | ConvertFrom-Json).admission_manifest_sha256 -eq (Get-Sha256 $manifestPath))
    if ($LASTEXITCODE -ne 0 -or ($dirty.Count -gt 0 -and -not $materializedAdmission)) {
      throw 'CANDIDATE_WORKTREE_DIRTY'
    }
  }
  $closure = $null
  if (-not $Rollback) {
    $closureScript = Join-Path $PSScriptRoot 'manifest-runtime-closure.mjs'
    if (-not (Test-Path -LiteralPath $closureScript -PathType Leaf)) { throw 'DEPLOYMENT_CLOSURE_TOOL_MISSING' }
    $closureOutput = & node $closureScript $manifestPath $candidate $production 2>&1 | Out-String
    $closureExit = $LASTEXITCODE
    $closure = try { $closureOutput | ConvertFrom-Json } catch { throw 'DEPLOYMENT_CLOSURE_REPORT_INVALID' }
    if ($closureExit -ne 0 -or -not $closure.candidate_source_closure -or
        -not $closure.post_deploy_import_closure -or -not $closure.runtime_delivery_closure) {
      $first = @($closure.missing | Select-Object -First 1 -ExpandProperty target_path)
      if (-not $first) { $first = @($closure.errors | Select-Object -First 1) }
      throw "DEPLOYMENT_RUNTIME_CLOSURE_FAILED:$($first -join ',')"
    }
  }
  # Full coverage, hashes, sizes and dependency closure have already been checked.
  # Only the independently admitted G95 delta may be copied or rolled back.
  if ($g95 -or $v2) {
    $mutations = @($completeSchema.mutation_paths)
    $filtered = @($entries | Where-Object { $_.Path -cin $mutations })
    if ($g95 -and ($filtered.Count -ne 8 -or @($filtered | Where-Object { $_.PreimageAbsent }).Count -ne 6)) { throw 'G95_MUTATION_COVERAGE_INVALID' }
  } else { $filtered = $entries.ToArray() }
  return [pscustomobject]@{
    ManifestPath = $manifestPath; ManifestHash = Get-Sha256 $manifestPath
    Commit = ([string]$data.candidate_commit).ToLowerInvariant(); Closure = $closure
    Candidate = $candidate; Production = $production; Entries = $filtered; Complete = $complete; Data = $data
  }
}

function Get-Topology {
  if ($TestMode) {
    $dashboardCount = if ($script:fixtureDashboardPid -eq 0) { 0 } else { 1 }
    return [pscustomobject]@{ DashboardPid = $script:fixtureDashboardPid; NativePids = @(11, 12, 13);
      Counts = @(1, 1, 1, $dashboardCount); OpenKore = 0; Health = [bool]$dashboardCount }
  }
  $ports = @(6901, 6122, 5122, 8788)
  $listeners = @($ports | ForEach-Object {
    ,@(Get-NetTCPConnection -State Listen -LocalPort $_ -ErrorAction SilentlyContinue)
  })
  $counts = @($listeners | ForEach-Object { @($_).Count })
  $nativePids = @(0..2 | ForEach-Object { if (@($listeners[$_]).Count -eq 1) { [int]$listeners[$_][0].OwningProcess } else { 0 } })
  $dashboardPid = if (@($listeners[3]).Count -eq 1) { [int]$listeners[3][0].OwningProcess } else { 0 }
  $openKore = @(Get-Process -Name start,perl,openkore -ErrorAction SilentlyContinue).Count
  $healthy = $false
  try {
    $public = Invoke-RestMethod 'http://127.0.0.1:8788/api/health' -TimeoutSec 3
    $probe = Invoke-RestMethod 'http://127.0.0.1:8788/api/internal/probe' -TimeoutSec 3
    $healthy = [bool]($public.ok -and $probe.ok)
  } catch {}
  return [pscustomobject]@{ DashboardPid = $dashboardPid; NativePids = $nativePids;
    Counts = $counts; OpenKore = $openKore; Health = $healthy }
}

function Assert-Topology($State, [int[]]$ExpectedNativePids = @(), [switch]$AllowDashboardDown) {
  if (@($State.Counts[0..2] | Where-Object { $_ -ne 1 }).Count -gt 0 -or
      ($AllowDashboardDown -and $State.Counts[3] -notin @(0, 1)) -or
      (-not $AllowDashboardDown -and $State.Counts[3] -ne 1)) {
    throw 'SINGLE_RUNTIME_TOPOLOGY_FAILED'
  }
  if ($State.OpenKore -ne 0 -or (-not $AllowDashboardDown -and -not $State.Health)) {
    throw 'RUNTIME_HEALTH_FAILED'
  }
  if ($ExpectedNativePids.Count -gt 0 -and
      (@(Compare-Object $ExpectedNativePids $State.NativePids).Count -gt 0)) {
    throw 'NATIVE_PID_CHANGED'
  }
  if (-not $TestMode -and $State.DashboardPid -gt 0) {
    $process = Get-CimInstance Win32_Process -Filter "ProcessId = $($State.DashboardPid)"
    $expected = Join-Path $plan.Production 'ops\ro-stack\dashboard.mjs'
    if (-not $process -or $process.CommandLine.IndexOf($expected, [StringComparison]::OrdinalIgnoreCase) -lt 0) {
      throw 'DASHBOARD_PROCESS_IDENTITY_FAILED'
    }
  }
}

function Write-Receipt([string]$Path, $Value) {
  Write-GovernanceJson -Path $Path -Value $Value -CreateNew
}

function Replace-FileAtomic([string]$Source, [string]$Target) {
  $suffix = [guid]::NewGuid().ToString('N')
  $temporary = "$Target.deploy-$suffix.tmp"
  $previous = "$Target.previous-$suffix.tmp"
  try {
    [IO.File]::WriteAllBytes($temporary, [IO.File]::ReadAllBytes($Source))
    [IO.File]::Replace($temporary, $Target, $previous, $true)
  } finally {
    if (Test-Path -LiteralPath $temporary) { Remove-Item -LiteralPath $temporary -Force }
    if (Test-Path -LiteralPath $previous) { Remove-Item -LiteralPath $previous -Force }
  }
}

function Place-NewFileAtomic([string]$Source, [string]$Target) {
  $temporary = "$Target.deploy-$([guid]::NewGuid().ToString('N')).tmp"
  try {
    New-Item -ItemType Directory -Force -Path (Split-Path -Parent $Target) | Out-Null
    [IO.File]::WriteAllBytes($temporary, [IO.File]::ReadAllBytes($Source))
    [IO.File]::Move($temporary, $Target)
  } finally {
    if (Test-Path -LiteralPath $temporary) { Remove-Item -LiteralPath $temporary -Force }
  }
}

function Get-RecoveryClock {
  $ms = $script:payloadTimer.ElapsedMilliseconds + $script:fixtureDrainMilliseconds
  $utc = [DateTime]::UtcNow
  if ($TestMode) {
    # No injectable clock in live runs. TestMode is confined to an OS temp root.
    if (-not $script:drainFixtureValidated) {
      $real = & node -e 'process.stdout.write(require(''node:fs'').realpathSync.native(process.argv[1]))' $plan.Production
      if ($LASTEXITCODE -ne 0) { throw 'REAUTH_TEST_ROOT_UNPROVEN' }
      $temp = & node -e 'process.stdout.write(require(''node:fs'').realpathSync.native(require(''node:os'').tmpdir()))'
      if ($LASTEXITCODE -ne 0 -or $real -ieq $canonicalProduction -or -not $real.StartsWith($temp.TrimEnd('\')+'\',[StringComparison]::OrdinalIgnoreCase)) { throw 'REAUTH_TEST_CLOCK_TEMP_ONLY' }
      $script:drainFixtureValidated = $true
    }
    $utc = $script:drainClockOrigin.AddMilliseconds($ms)
  }
  return @{ ms=[long]$ms; utc=$utc }
}
function Assert-PayloadBudget([long]$Reserve = 180000) {
  if ($PayloadBudgetMilliseconds - (Get-RecoveryClock).ms -lt $Reserve) { throw 'REAUTH_RECOVERY_BUDGET_EXHAUSTED' }
}
function Assert-RecoveryOwnership {
  Assert-V2Ownership
  if ($V2DashboardRecovery) { Assert-G106ServiceOwnership }
  if ($KrmTransaction) {
    if (-not $script:krmRestoreGate) { throw 'REAUTH_KRM_OWNER_UNPROVEN' }
    Assert-KrmPayloadOwnership $plan.Production $script:krmRestoreGate
  } elseif (-not $TestMode -and -not $V2Transaction) { throw 'REAUTH_GOVERNED_OWNER_REQUIRED' }
}
function Get-DashboardProducerSnapshot {
  if ($TestMode) { return @{ pids=$(if ($script:fixtureDashboardPid -gt 0) { @($script:fixtureDashboardPid) } else { @() }); listeners=$(if ($script:fixtureDashboardPid -gt 0) { 1 } else { 0 }) } }
  $scriptPath = (Join-Path $plan.Production 'ops/ro-stack/dashboard.mjs').Replace('/','\')
  $nodes = @(Get-CimInstance Win32_Process -Filter "Name='node.exe'" -OperationTimeoutSec 5)
  $producers = @()
  foreach ($node in $nodes) {
    if (-not $node.CommandLine) {
      if ($V2Transaction -cin @('G114_WORLD_TREE_SERVICE_UI_20261009','G145_APP_ICON_F35_20261010')) {
        $current=@(Get-CimInstance Win32_Process -Filter ("ProcessId="+[int]$node.ProcessId) -OperationTimeoutSec 5 -ErrorAction Stop)
        if ($current.Count -eq 0) {
          $script:reauthExitedNodes=@($script:reauthExitedNodes)+@{pid=$node.ProcessId;creation_date=$node.CreationDate;observed_absent_at=[DateTime]::UtcNow.ToString('o')}
          continue
        }
      }
      $script:reauthOpaqueNode=@{pid=$node.ProcessId;parent_pid=$node.ParentProcessId;creation_date=$node.CreationDate;executable_path=$node.ExecutablePath;observed_at=[DateTime]::UtcNow.ToString('o')}
      throw 'REAUTH_NODE_IDENTITY_UNKNOWN'
    }
    if ($node.CommandLine -match '(?i)dashboard\.mjs(?:["\s]|$)') {
      if (-not $node.ExecutablePath -or $node.CommandLine.Replace('/','\').IndexOf($scriptPath,[StringComparison]::OrdinalIgnoreCase) -lt 0) { throw 'REAUTH_FOREIGN_DASHBOARD_PRODUCER' }
      $producers += [int]$node.ProcessId
    }
  }
  return @{ pids=$producers; listeners=@(Get-NetTCPConnection -State Listen -ErrorAction Stop | Where-Object LocalPort -eq 8788).Count }
}
function Assert-ReauthQuiescence {
  Assert-RecoveryOwnership
  Assert-PayloadBudget
  if (-not $TestMode) {
    $task = @(Get-ScheduledTask -TaskName $watchdogName -ErrorAction Stop)
    if ($task.Count -ne 1 -or $task[0].Settings.Enabled) { throw 'REAUTH_WATCHDOG_NOT_DISABLED' }
    $scheduler = New-Object -ComObject 'Schedule.Service'
    try {
      $scheduler.Connect()
      $taskPath = $task[0].TaskPath + $task[0].TaskName
      if (@($scheduler.GetRunningTasks(0) | Where-Object Path -eq $taskPath).Count) { throw 'REAUTH_WATCHDOG_STILL_RUNNING' }
    } finally { [void][Runtime.InteropServices.Marshal]::FinalReleaseComObject($scheduler) }
  }
  $snapshot = Get-DashboardProducerSnapshot
  if (@($snapshot.pids).Count -ne 0 -or $snapshot.listeners -ne 0) { throw 'REAUTH_PRODUCER_NOT_STOPPED' }
}
function Assert-ReauthDrainClock {
  $clock = Get-RecoveryClock
  $elapsed = $clock.ms - $script:oldStartDrain.stop_ms
  $wall = ($clock.utc - ([DateTimeOffset]$script:oldStartDrain.stop_utc).UtcDateTime).TotalMilliseconds
  if ($elapsed -lt 0 -or $clock.utc -lt ([DateTimeOffset]$script:oldStartDrain.last_utc).UtcDateTime -or [Math]::Abs($wall-$elapsed) -gt 2000) { throw 'REAUTH_RECOVERY_CLOCK_CHANGED' }
  $script:oldStartDrain.last_utc = $clock.utc.ToString('o')
  $script:oldStartDrain.elapsed_ms = $elapsed
  return ($elapsed -ge 600000 -and $clock.utc -ge ([DateTimeOffset]$script:oldStartDrain.expiry_utc).UtcDateTime)
}
function Wait-ReauthOldStart {
  $script:oldStartRequired = $true; $script:oldStartHold = $true
  try {
    if ($script:oldStartFault -or $script:oldStartDrain) { throw 'REAUTH_DRAIN_SECOND_ATTEMPT_DENIED' }
    Assert-ReauthQuiescence
    Assert-PayloadBudget 780000 # Full TTL plus restore/start/receipt reserve.
    $clock = Get-RecoveryClock
    $script:oldStartDrain = [ordered]@{ stop_utc=$clock.utc.ToString('o'); stop_ms=$clock.ms; last_utc=$clock.utc.ToString('o'); expiry_utc=$clock.utc.AddMilliseconds(600000).ToString('o'); elapsed_ms=0; passed=$false; start_attempted=$false; clock_assumption='TRUSTED_OS_CLOCK_NO_UNOBSERVED_HISTORICAL_REWIND' }
    do {
      Assert-ReauthQuiescence
      if (Assert-ReauthDrainClock) { break }
      if ($TestMode) { $script:fixtureDrainMilliseconds += 1000 } else { Start-Sleep -Milliseconds 1000 }
    } while ($true)
    $script:oldStartDrain.passed = $true
  } catch { $script:oldStartFault=$true; throw }
}
function Assert-ReauthOldStart {
  try {
    if ($script:oldStartFault -or -not $script:oldStartDrain.passed -or $script:oldStartDrain.start_attempted) { throw 'REAUTH_OLD_START_NOT_AUTHORIZED' }
    Assert-ReauthQuiescence
    if (-not (Assert-ReauthDrainClock)) { throw 'REAUTH_OLD_START_BEFORE_EXPIRY' }
    $script:oldStartDrain.start_attempted = $true
  } catch { $script:oldStartFault=$true; throw }
}
function Confirm-ReauthRecovery {
  Assert-RecoveryOwnership
  if ($script:oldStartFault -or -not $script:oldStartDrain.start_attempted) { throw 'REAUTH_RECOVERY_NOT_CONFIRMED' }
  $script:oldStartHold = $false
}
function Invoke-DashboardService([string]$Action) {
  Assert-PayloadBudget
  $service = Join-Path $plan.Production 'ops\ro-stack\dashboard-service.ps1'
  if (($G108DashboardRecovery -or $script:krmRestoreGate.g108_staging_root -or $KrmWebRecovery -or $KrmPhase -ceq 'web' -or $G95Transaction -or $V2Transaction) -and $Action -ceq 'start') {
    . (Join-Path $PSScriptRoot 'dashboard-caller-job.ps1')
    $script:krmCallerJobProof=Start-DashboardWithCallerJob -ProductionRoot $plan.Production -OutputRoot $runRoot
    $script:krmDashboardLaunch=$script:krmCallerJobProof.launcher
    return
  }
  $startInfo = [Diagnostics.ProcessStartInfo]::new()
  $startInfo.FileName = (Get-Command pwsh -ErrorAction Stop).Source
  $startInfo.Arguments = "-NoProfile -File `"$service`" -Action $Action"
  $startInfo.UseShellExecute = $false
  $startInfo.CreateNoWindow = $true
  $startInfo.RedirectStandardOutput = $true
  $startInfo.RedirectStandardError = $true
  $process = [Diagnostics.Process]::Start($startInfo)
  try {
    if (-not $process.WaitForExit(30000)) {
      $process.Kill()
      throw "DASHBOARD_SERVICE_${Action}_TIMEOUT"
    }
    if ($process.ExitCode -ne 0) { throw "DASHBOARD_SERVICE_${Action}_FAILED:$($process.ExitCode)" }
  } finally { $process.Dispose() }
}

function Assert-G108DashboardIdentity($Proof, $Identity) {
  if ($Proof.transaction_id -cne $KrmTransaction -or $Proof.phase -cne $KrmPhase -or
      $Proof.lease_id -cne $script:krmRestoreGate.lease_id -or
      $Proof.fencing_generation -ne $script:krmRestoreGate.fencing_generation -or
      $Proof.bundle_sha256 -cne $script:krmRestoreGate.bundle_sha256) { throw 'KRM_G108_DASHBOARD_BINDING_CHANGED' }
  foreach ($ref in $Proof.refs) {
    $file=Get-KrmBoundedPath $plan.Production $ref.path
    if ((Get-Sha256 $file) -ine $ref.sha256) { throw 'KRM_G108_DASHBOARD_EVIDENCE_CHANGED' }
  }
  if (-not $Identity.started_at -or -not $Proof.identity.started_at -or
      ([DateTimeOffset]$Identity.started_at).UtcDateTime.Ticks -ne ([DateTimeOffset]$Proof.identity.started_at).UtcDateTime.Ticks) {
    throw 'KRM_G108_DASHBOARD_GENERATION_CHANGED'
  }
  foreach ($key in @('pid','executable_path','executable_sha256','parent_pid','account')) {
    if ([string]$Identity.$key -cne [string]$Proof.identity.$key) { throw 'KRM_G108_DASHBOARD_GENERATION_CHANGED' }
  }
  $state=Read-LaunchEvidence (Get-KrmBoundedPath $plan.Production $Proof.state.path)
  if ([int]$state.pid -ne [int]$Identity.pid) { throw 'KRM_G108_DASHBOARD_STATE_CHANGED' }
}

# dashboard-service.ps1 records startedAt as Unix milliseconds after it starts
# the process; older states carried a date string. Accept only the same PID and
# a recorded time 0..5000 ms after the actual process creation time.
function Test-DashboardStateGeneration($State, $Identity) {
  if (-not $State -or -not $Identity -or $null -eq $State.startedAt -or -not $Identity.started_at) { return $false }
  if ([int]$State.pid -ne [int]$Identity.pid) { return $false }
  $raw = $State.startedAt
  if ($raw -is [string]) {
    $recorded = ([DateTime]$raw).ToUniversalTime()
    return $recorded -eq ([DateTime]$Identity.started_at).ToUniversalTime()
  }
  if (-not ($raw -is [int] -or $raw -is [long] -or $raw -is [double] -or $raw -is [decimal])) { return $false }
  $recorded = [DateTimeOffset]::FromUnixTimeMilliseconds([long]$raw).UtcDateTime
  $created = ([DateTimeOffset]$Identity.started_at).UtcDateTime
  $delta = ($recorded - $created).TotalMilliseconds
  return ($delta -ge 0 -and $delta -le 5000)
}

function Invoke-DashboardStop([int]$OldPid) {
  $script:dashboardStopAttempted=$false
  Assert-RecoveryOwnership
  Assert-PayloadBudget
  $snapshot = Get-DashboardProducerSnapshot
  if (@($snapshot.pids).Count -gt 1 -or (@($snapshot.pids).Count -eq 1 -and $snapshot.pids[0] -ne $OldPid)) { throw 'REAUTH_STOP_PRODUCER_IDENTITY_CHANGED' }
  if ($TestMode) { $script:fixtureDashboardPid = 0; return }
  . (Join-Path $PSScriptRoot 'dashboard-caller-job.ps1')
  Assert-DashboardStartDependencies -ProductionRoot $plan.Production | Out-Null
  if ($OldPid -eq 0) { if ($snapshot.listeners) { throw 'REAUTH_STOP_LISTENER_UNOWNED' }; return }
  $ownedProcess=$null
  if($OldPid -gt 0){
    . (Join-Path $PSScriptRoot 'dashboard-caller-job.ps1')
    $state=Read-LaunchEvidence (Join-Path $plan.Production '.local/ro-stack/dashboard/state.json')
    if([int]$state.pid -ne $OldPid){throw 'DASHBOARD_STOP_STATE_IDENTITY_CHANGED'}
    $identity=Get-LaunchProcessIdentity $OldPid
    if($script:g106RollbackGate){Assert-G106RollbackContinuation $script:g106RollbackGate $identity}
    if ($script:krmRestoreGate.g108_dashboard) { Assert-G108DashboardIdentity $script:krmRestoreGate.g108_dashboard $identity }
    elseif (-not (Test-DashboardStateGeneration $state $identity)) { throw 'DASHBOARD_STOP_GENERATION_CHANGED' }
    $ownedProcess=Assert-DashboardProcessIdentity $identity (Join-Path $plan.Production 'ops/ro-stack/dashboard.mjs')
  }
  # Stop the held generation, not a second state-file PID read by the service.
  $script:dashboardStopAttempted=$true
  try { Stop-IdentityBoundDashboard $identity (Join-Path $plan.Production 'ops/ro-stack/dashboard.mjs') } finally { if($ownedProcess){$ownedProcess.Dispose()} }
  $deadline = (Get-Date).AddSeconds(10)
  do {
    $listeners = @(Get-NetTCPConnection -State Listen -LocalPort 8788 -ErrorAction SilentlyContinue)
    $process = if ($OldPid -gt 0) { Get-Process -Id $OldPid -ErrorAction SilentlyContinue } else { $null }
    if ($listeners.Count -eq 0 -and -not $process) { return }
    Start-Sleep -Milliseconds 100
  } while ((Get-Date) -lt $deadline)
  throw 'DASHBOARD_DID_NOT_STOP'
}

function Invoke-DashboardStart {
  Assert-V2Ownership
  if ($script:oldStartRequired) { Assert-ReauthOldStart }
  if ($TestMode) {
    if ($SimulateStartFailure -and -not $script:simulatedStartFailureConsumed) {
      $script:simulatedStartFailureConsumed = $true
      throw 'SIMULATED_DASHBOARD_START_FAILURE'
    }
    $script:fixtureDashboardPid = 9001
    return
  }
  Invoke-DashboardService 'start'
  $deadline = (Get-Date).AddSeconds(15)
  do {
    try {
      $state = Get-Topology
      if ($state.Health -and $state.Counts[3] -eq 1) { return }
    } catch {}
    Start-Sleep -Milliseconds 200
  } while ((Get-Date) -lt $deadline)
  throw 'DASHBOARD_START_HEALTH_TIMEOUT'
}

function Suspend-WebWatchdog {
  if ($TestMode) { return }
  $task = Get-ScheduledTask -TaskName $watchdogName -ErrorAction Stop
  if (-not $script:watchdogStateCaptured) {
    $script:watchdogWasEnabled = [bool]$task.Settings.Enabled
    if ($script:krmRestoreGate.g108_dashboard) {
      if ($script:krmRestoreGate.g108_dashboard.watchdog_desired_enabled -ne $false -or $script:watchdogWasEnabled) { throw 'KRM_G108_WATCHDOG_STATE_CHANGED' }
    }
    if ($KrmPhase -and $runRoot) {
      Write-KrmDurableRecord (Join-Path $runRoot 'watchdog-state.json') @{
        transaction_id=$KrmTransaction;lease_id=$script:krmRestoreGate.lease_id;
        fencing_generation=$script:krmRestoreGate.fencing_generation;bundle_sha256=$script:krmRestoreGate.bundle_sha256;
        enabled_before=$script:watchdogWasEnabled;task_name=$watchdogName;
        prior_intent=if($script:krmRestoreGate.g108_dashboard){'UNKNOWN'}else{'CAPTURED'};
        disposition=if($script:krmRestoreGate.g108_dashboard){'DISABLED_BY_PC_DECISION'}else{'RESTORE_CAPTURED_STATE'} }
    }
    $script:watchdogStateCaptured=$true
  }
  if ([bool]$task.Settings.Enabled) {
    Disable-ScheduledTask -TaskName $watchdogName -ErrorAction Stop | Out-Null
    $script:watchdogChanged = $true
  }
}

function Resume-WebWatchdog {
  if ($script:oldStartHold) { return }
  if ($script:watchdogChanged) {
    Enable-ScheduledTask -TaskName $watchdogName -ErrorAction Stop | Out-Null
    $script:watchdogChanged = $false
  }
}

function Copy-Validated([string]$Source, [string]$Target, [string]$Expected) {
  New-Item -ItemType Directory -Force -Path (Split-Path -Parent $Target) | Out-Null
  [IO.File]::WriteAllBytes($Target, [IO.File]::ReadAllBytes($Source))
  if ((Get-Sha256 $Target) -ne $Expected) { throw "STAGED_HASH_MISMATCH:$Target" }
}

function Assert-V2Ownership {
  if ($V2DashboardRecovery) { Assert-G106ServiceOwnership; return }
  if($script:g106RollbackGate){Assert-G106RollbackContinuation $script:g106RollbackGate}
  if (-not ($V2TestRunRoot -or $V2Transaction)) { return }
  if ((Get-Sha256 $script:v2LeaseFile) -ne $script:v2LeaseHash) { throw 'V2_TEST_FENCE_CHANGED' }
  $current = Read-GovernanceJson (Join-Path $plan.Production '.local/ro-stack/production-deployment-state.json')
  $pending = Read-GovernanceJson (Join-Path $plan.Production '.local/ro-stack/krm-successor.pending.json')
  if ($current.fencing_generation -ne $lease.fencing_generation -or $current.pending_krm_transaction -cne $lease.transaction_id -or
      $pending.transaction_id -cne $lease.transaction_id -or $pending.lease_id -cne $lease.lease_id) { throw 'V2_TEST_FENCE_CHANGED' }
}

function Restore-All($Entries, [string]$RunRoot) {
  if ($script:v2) {
    $metadataFile = Join-Path $RunRoot 'rollback-metadata.json'
    if (-not $script:metadataIdentity -or (Get-Sha256 $metadataFile) -ne $script:metadataIdentity) { throw 'V2_METADATA_IDENTITY_CHANGED' }
    $metadata = Read-GovernanceJson $metadataFile
    foreach ($r in $metadata.files) {
      $file = Join-Path $RunRoot ('backup\' + $r.path.Replace('/', '\') + '.metadata.json')
      if ((Get-Sha256 $file) -ne $r.sha256) { throw 'V2_METADATA_BYTES_CHANGED' }
    }
  }
  foreach ($entry in $Entries) {
    if ($script:oldStartRequired) { Assert-PayloadBudget }
    Assert-V2Ownership
    if ($script:krmRestoreGate) { Assert-KrmPayloadOwnership $plan.Production $script:krmRestoreGate }
    if ($entry.PreimageAbsent) {
      if (Test-Path -LiteralPath $entry.Target) {
        if ((Get-Sha256 $entry.Target) -ne $entry.CandidateHash) { throw "NEW_FILE_DRIFT:$($entry.Path)" }
        Remove-Item -LiteralPath $entry.Target -Force
      }
      if (Test-Path -LiteralPath $entry.Target) { throw "NEW_FILE_ROLLBACK_FAILED:$($entry.Path)" }
    } else {
      # Governed abort entries carry their bound Backup; forward KRM phase entries
      # restore from this run's backup, as recorded by their payload receipt.
      $backup = if ($script:krmRestoreGate -and $entry.PSObject.Properties.Name -contains 'Backup') { $entry.Backup } else { Join-Path $RunRoot ('backup\' + $entry.Path.Replace('/', '\')) }
      if (($script:v2 -or $script:krmRestoreGate -or $entry.Deleted) -and (Test-Path -LiteralPath $entry.Target)) {
        $currentHash = Get-Sha256 $entry.Target
        if ($currentHash -ne $entry.CandidateHash -and $currentHash -ne $entry.PreimageHash) { throw 'V2_ROLLBACK_DRIFT' }
      }
      if ((Get-Sha256 $backup) -ne $entry.PreimageHash) { throw "BACKUP_HASH_MISMATCH:$($entry.Path)" }
      if (($script:v2 -or $script:krmRestoreGate -or $entry.Deleted) -and -not (Test-Path -LiteralPath $entry.Target)) { Place-NewFileAtomic -Source $backup -Target $entry.Target }
      else { Replace-FileAtomic -Source $backup -Target $entry.Target }
      if ($script:v2) {
        $meta = Read-GovernanceJson ($backup + '.metadata.json')
        $acl = Get-Acl -LiteralPath $entry.Target
        $acl.SetSecurityDescriptorSddlForm([string]$meta.sddl)
        Set-Acl -LiteralPath $entry.Target -AclObject $acl
        [IO.File]::SetCreationTimeUtc($entry.Target, [datetime]::Parse($meta.created))
        [IO.File]::SetLastWriteTimeUtc($entry.Target, [datetime]::Parse($meta.modified))
        [IO.File]::SetAttributes($entry.Target, [IO.FileAttributes][int]$meta.attributes)
      }
      if ((Get-Sha256 $entry.Target) -ne $entry.PreimageHash) { throw "ROLLBACK_HASH_MISMATCH:$($entry.Path)" }
    }
    $script:restoredPaths += $entry.Path
  }
}

function Test-Preimages($Entries) {
  $matched = 0
  foreach ($entry in $Entries) {
    if ($entry.PreimageAbsent) {
      if (-not (Test-Path -LiteralPath $entry.Target)) { $matched++ }
    } elseif ((Test-Path -LiteralPath $entry.Target -PathType Leaf) -and
            (Get-Sha256 $entry.Target) -eq $entry.PreimageHash) { $matched++ }
  }
  return [ordered]@{ matched = $matched; total = @($Entries).Count; pass = $matched -eq @($Entries).Count }
}

if ($V2DashboardRecovery) {
  try { . (Join-Path $PSScriptRoot 'krm-dashboard-phase.ps1'); Invoke-G106DashboardRecovery | ConvertTo-Json -Depth 16; exit 0 }
  catch { @{result='STOP_RECOVER';error=$_.Exception.Message;details=($_ | Out-String);stack=$_.ScriptStackTrace} | ConvertTo-Json; exit 1 }
}

if (-not $TestMode -and ($G95Transaction -or (-not $V2Transaction -and -not $KrmTransaction))) { throw 'V2_LEGACY_ENTRY_NOT_DEPLOYABLE' }
if ($G95Transaction -and $V2Transaction) { throw 'V2_ENTRY_CONFLICT' }
# KRM owns admission and transaction state; this entrypoint retains sole ownership
# of Dashboard lifecycle and payload copy/restore mechanics.
if (($G95Transaction -or $V2Transaction) -and ($KrmPhase -or $KrmTransaction)) { throw 'G95_KRM_PHASE_CONFLICT' }
if ($KrmPhase -or $KrmTransaction) {
  try {
    . (Join-Path $PSScriptRoot 'krm-dashboard-phase.ps1')
    $krmResult = if ($G108DashboardReconcile) { Invoke-G108DashboardReconciliation } elseif ($G108DashboardRecovery) { Invoke-G108DashboardRecovery } else { Invoke-KrmDashboardPhase }
    $krmResult | ConvertTo-Json -Depth 12
    if ($krmResult.result -in @('COMPLETE','RESTORED','DASHBOARD_RESTORED','CURRENT_CALLER_JOB_ABSENT_AND_GENERATION_SURVIVES')) { exit 0 }
    exit 1
  } catch {
    [ordered]@{ result = 'FAIL_CLOSED'; error = $_.Exception.Message } | ConvertTo-Json
    exit 1
  }
}

$plan = $null
$runRoot = $null
$before = $null
$dashboardStopped = $false
$productionTouched = $false
$failure = $null
$failurePhase = 'READ_PLAN'
$script:changedPaths = @()
$script:restoredPaths = @()
try {
  if (-not $TestMode -and (-not $Rollback -or $G95Transaction -or $V2Transaction)) {
    if (-not $OwnerTaskId) { throw 'DEPLOYMENT_OWNER_TASK_ID_REQUIRED' }
    $admissionHeader = Read-GovernanceJson $Manifest
    $postDebtFixture = [string]$admissionHeader.promotion_mode -ceq 'POST_DEBT_GOVERNED_SUCCESSOR_V1'
    $gate = if ($postDebtFixture) { Join-Path $PSScriptRoot 'post-debt-governed-successor.mjs' } else {
      Join-Path $PSScriptRoot 'production-promotion-gate.mjs' }
    if (-not (Test-Path -LiteralPath $gate -PathType Leaf)) { throw 'PRODUCTION_PROMOTION_GATE_MISSING' }
    $gateMode = if ($Deploy -or $Rollback) { 'deploy' } else { 'precheck' }
    $gateArgs = if ($postDebtFixture) { @('--action','web-gate') } else { @() }
    if ($G95Transaction -or $V2Transaction) { $gateArgs += @('--transaction', $(if ($V2Transaction) { $V2Transaction } else { $G95Transaction }), '--phase', $(if($V2RollbackContinuation){'resume-rollback'}elseif ($Rollback) { 'rollback' } else { 'web' })) }
    $gateOutput = & node $gate @gateArgs --mode $gateMode --manifest $Manifest --production-root $ProductionRoot --owner $OwnerTaskId 2>&1 | Out-String
    if ($LASTEXITCODE -ne 0) { throw "PRODUCTION_PROMOTION_GATE_BLOCKED:$($gateOutput.Trim())" }
  }
  if($V2RollbackContinuation){
    . (Join-Path $PSScriptRoot 'krm-dashboard-phase.ps1')
    $script:g106RollbackGate=($gateOutput | ConvertFrom-Json).rollback_continuation
    $self=Get-CimInstance Win32_Process -Filter "ProcessId=$PID" -ErrorAction Stop
    if(-not $script:g106RollbackGate -or $self.ParentProcessId -ne $script:g106RollbackGate.executor_claim.pid){throw 'G106_ROLLBACK_PARENT_CHANGED'}
  }
  if ($SimulateDashboardDown) { $script:fixtureDashboardPid = 0 }
  $plan = Read-Plan
  if ($V2TestRunRoot -or $V2Transaction) {
      $script:v2LeaseFile = Join-Path $plan.Production '.local/ro-stack/production-deployment-lease/lease.json'
      $script:v2LeaseHash = Get-Sha256 $script:v2LeaseFile
      $lease = Read-GovernanceJson $script:v2LeaseFile
      if ($lease.status -cne 'ACTIVE' -or $lease.owner_task_id -cne $OwnerTaskId -or
          $lease.transaction_id -cne $plan.Data.release_data.release_id -or $lease.admission_manifest_sha256 -cne $plan.ManifestHash -or
          $lease.fencing_generation -ne ([int]$plan.Data.web_only_governance.current_fence + 1)) { throw 'V2_TEST_LEASE_CHANGED' }
    Assert-V2Ownership
  }
  if (-not $TestMode -and (-not $Rollback -or $G95Transaction -or $V2Transaction) -and ($gateOutput | ConvertFrom-Json).admission_manifest_sha256 -ne $plan.ManifestHash) { throw 'ADMISSION_MANIFEST_CHANGED' }
  $predeployBaseline = if ($Rollback) { $null } elseif ($TestMode) { 'ISOLATED_FIXTURE' } else {
    (Read-GovernanceJson (Join-Path $plan.Production '.local\ro-stack\production-deployment-state.json')).current_deploy_id
  }
  $failurePhase = 'TOPOLOGY_PRECHECK'
  $before = Get-Topology
  Assert-Topology $before -AllowDashboardDown:$Rollback
  if ($Precheck) {
    [ordered]@{ timestamp = [DateTimeOffset]::UtcNow.ToString('o'); mode = 'PRECHECK';
      result = 'PRECHECK_PASS'; manifest_sha256 = $plan.ManifestHash;
      candidate_commit = $plan.Commit; candidate_root = $plan.Candidate;
      file_count = $plan.Entries.Count;
      post_deploy_import_closure = $plan.Closure.post_deploy_import_closure;
      runtime_delivery_closure = $plan.Closure.runtime_delivery_closure;
      runtime_dependency_count = @($plan.Closure.dependencies).Count;
      files = @($plan.Entries | ForEach-Object { [ordered]@{ path = $_.Path;
        candidate_sha256 = $_.CandidateHash; production_preimage_sha256 = $_.PreimageHash } });
      dashboard_pid_before = $before.DashboardPid; dashboard_pid_after = $before.DashboardPid;
      native_pids_before = $before.NativePids; native_pids_after = $before.NativePids;
      listener_counts_before = $before.Counts; listener_counts_after = $before.Counts;
      health_before = $before.Health; health_after = $before.Health;
      rollback_performed = $false; final_state = 'UNCHANGED'; production_touched = $false } | ConvertTo-Json -Depth 8
    exit 0
  }
  if ($Deploy) {
    $failurePhase = 'STAGING'
    $directory = if ($ReceiptDirectory) { [IO.Path]::GetFullPath($ReceiptDirectory) } else {
      Join-Path $plan.Production '.local\ro-stack\dashboard\deploy-receipts' }
    if (-not $TestMode -and $directory -ine (Join-Path $plan.Production '.local\ro-stack\dashboard\deploy-receipts')) {
      throw 'RECEIPT_DIRECTORY_NOT_CANONICAL'
    }
    $runRoot = if (($G95Transaction -or $V2Transaction) -and -not $TestMode) { [string]($gateOutput | ConvertFrom-Json).run_root } else {
      Join-Path $directory ("manifest-$([guid]::NewGuid().ToString('N'))") }
    if (($G95Transaction -or $V2Transaction) -and ((Split-Path -Parent $runRoot) -ine $directory -or (Test-Path -LiteralPath $runRoot))) { throw 'G95_DISPATCH_ALREADY_STARTED_OR_INVALID' }
    if ($V2TestRunRoot) {
      $runRoot = [IO.Path]::GetFullPath($V2TestRunRoot)
      if ((Split-Path -Parent $runRoot) -ine $directory -or (Split-Path -Leaf $runRoot) -notmatch '^manifest-[a-f0-9]{32}$' -or
          (Test-Path -LiteralPath $runRoot)) { throw 'V2_TEST_RUN_ROOT_INVALID' }

    }
    New-Item -ItemType Directory -Force -Path $runRoot | Out-Null
    $productionTouched = $true
    Copy-Validated -Source $plan.ManifestPath -Target (Join-Path $runRoot 'manifest.json') -Expected $plan.ManifestHash
    foreach ($entry in $plan.Entries) {
      if (-not $entry.Deleted) { Copy-Validated -Source $entry.Source -Target (Join-Path $runRoot ('staged\' + $entry.Path.Replace('/', '\'))) -Expected $entry.CandidateHash }
      if (-not $entry.PreimageAbsent) {
        Copy-Validated -Source $entry.Target -Target (Join-Path $runRoot ('backup\' + $entry.Path.Replace('/', '\'))) -Expected $entry.PreimageHash
        if ($script:v2) {
          $item = Get-Item -LiteralPath $entry.Target
          $metaFile = Join-Path $runRoot ('backup\' + $entry.Path.Replace('/', '\') + '.metadata.json')
          Write-Receipt -Path $metaFile -Value ([ordered]@{ sddl=(Get-Acl -LiteralPath $entry.Target).Sddl;
            created=$item.CreationTimeUtc.ToString('o'); modified=$item.LastWriteTimeUtc.ToString('o'); attributes=[int]$item.Attributes })
        }
      }
    }
    if ($script:v2) {
      $metadataFile = Join-Path $runRoot 'rollback-metadata.json'
      Write-Receipt -Path $metadataFile -Value ([ordered]@{ files=@($plan.Entries | Where-Object { -not $_.PreimageAbsent } | ForEach-Object {
        [ordered]@{ path=$_.Path; sha256=(Get-Sha256 (Join-Path $runRoot ('backup\' + $_.Path.Replace('/', '\') + '.metadata.json'))) }
      }) })
      $script:metadataIdentity = Get-Sha256 $metadataFile
    }
    if (-not $TestMode) {
      $leaseFile = Join-Path $plan.Production '.local\ro-stack\production-deployment-lease\lease.json'
      $lease = Read-GovernanceJson $leaseFile
      if ($lease.admission_manifest_sha256 -ne $plan.ManifestHash -or $lease.manifest_digest -ne $plan.Data.manifest_digest) { throw 'LEASE_MANIFEST_CHANGED' }
      if ($lease.promotion_mode -eq 'FIRST_GITHUB_FIRST_PROMOTION') {
        $stateTool = Join-Path $PSScriptRoot 'production-deployment-state.mjs'
        $begin = & node $stateTool --action begin-first-promotion --production-root $plan.Production --owner $OwnerTaskId 2>&1 | Out-String
        if ($LASTEXITCODE -ne 0) { throw "FIRST_PROMOTION_BEGIN_FAILED:$($begin.Trim())" }
      }
    }
    Suspend-WebWatchdog
    $productionTouched = $true
    $dashboardStopped = $true
    $failurePhase = 'DASHBOARD_STOP'
    Invoke-DashboardStop $before.DashboardPid
    $failurePhase = 'PREIMAGE_RECHECK'
    foreach ($entry in $plan.Entries) {
      if ($entry.PreimageAbsent) {
        if (Test-Path -LiteralPath $entry.Target) { throw "PREIMAGE_DRIFT_AFTER_STOP:$($entry.Path)" }
      } elseif ((Get-Sha256 $entry.Target) -ne $entry.PreimageHash) {
        throw "PREIMAGE_DRIFT_AFTER_STOP:$($entry.Path)"
      }
    }
    $index = 0
    $failurePhase = 'FILE_REPLACEMENT'
    foreach ($entry in $plan.Entries) {
      Assert-V2Ownership
      Assert-WithinRoot -Root $plan.Production -RelativePath $entry.Path | Out-Null
      $staged = Join-Path $runRoot ('staged\' + $entry.Path.Replace('/', '\'))
      if ($entry.Deleted) { Remove-Item -LiteralPath $entry.Target -Force }
      elseif ($entry.PreimageAbsent) { Place-NewFileAtomic -Source $staged -Target $entry.Target }
      else { Replace-FileAtomic -Source $staged -Target $entry.Target }
      if ($entry.Deleted) { if (Test-Path -LiteralPath $entry.Target) { throw 'V2_DELETE_FAILED' } }
      elseif ((Get-Sha256 $entry.Target) -ne $entry.CandidateHash) { throw "DEPLOYED_HASH_MISMATCH:$($entry.Path)" }
      $script:changedPaths += $entry.Path
      $index++
      if ($SimulateFailureAfter -eq $index) { throw 'SIMULATED_MID_DEPLOY_FAILURE' }
    }
    $failurePhase = 'DASHBOARD_START'
    Invoke-DashboardStart
    $failurePhase = 'POST_DEPLOY_TOPOLOGY'
    $after = Get-Topology
    Assert-Topology $after $before.NativePids
    if ($after.DashboardPid -eq $before.DashboardPid) { throw 'DASHBOARD_PID_UNCHANGED' }
    $sealedManifest = Join-Path $runRoot 'manifest.json'
    if ((Get-Sha256 $sealedManifest) -ne $plan.ManifestHash) { throw 'SEALED_MANIFEST_CHANGED' }
    $completeProof = if ($plan.Complete) { Invoke-CompleteCheck 'postdeploy' $sealedManifest $plan.Production } else { $null }
    $receipt = [ordered]@{ timestamp = [DateTimeOffset]::UtcNow.ToString('o'); mode = 'DEPLOY';
      result = 'CANDIDATE_ACTIVE'; manifest_sha256 = $plan.ManifestHash; candidate_commit = $plan.Commit;
      owner_task_id = $OwnerTaskId; web_git_sha = $plan.Commit;
      native_git_sha = if ($TestMode) { $null } else {
        (Read-GovernanceJson (Join-Path $plan.Production '.local\ro-stack\production-deployment-state.json')).current_native_git_sha };
      final_promotion_receipt_required = $true;
      candidate_root = $plan.Candidate;
      production_root = $plan.Production; test_mode = [bool]$TestMode;
      files_changed = @($plan.Entries | ForEach-Object { $_.Path });
      files = @($plan.Entries | ForEach-Object { [ordered]@{ path = $_.Path;
        production_preimage_sha256 = $_.PreimageHash; candidate_sha256 = $_.CandidateHash } });
      dashboard_pid_before = $before.DashboardPid; dashboard_pid_after = $after.DashboardPid;
      health_before = $before.Health; health_after = $after.Health;
      native_pids_before = $before.NativePids; native_pids_after = $after.NativePids;
      listener_counts_before = $before.Counts; listener_counts_after = $after.Counts;
      rollback_performed = $false; final_state = 'CANDIDATE_ACTIVE' }
    if ($script:v2) { $receipt['rollback_metadata_sha256'] = $script:metadataIdentity }
    if ($V2TestRunRoot -or $V2Transaction) {
      $receipt['transaction_id'] = $lease.transaction_id
      $receipt['fencing_generation'] = $lease.fencing_generation
      $receipt['native_git_sha'] = $plan.Data.candidate_native_commit
    }
    if ($plan.Complete) {
      foreach ($key in @('candidate_id','manifest_digest','manifest_file_count','manifest_total_payload_bytes','asset_release','asset_package_sha256','asset_manifest_sha256')) {
        $receipt[$key] = $completeProof.$key
      }
      $receipt['predeploy_baseline'] = $predeployBaseline
      $receipt['rollback_reference'] = ($runRoot.Substring($plan.Production.Length + 1).Replace('\','/'))
      $receipt['deployment_result'] = 'COMPLETE_CANDIDATE_ACTIVE'
      $receipt['PRODUCTION_FILESET_MATCHES_MANIFEST'] = $true
      $receipt['lease_id'] = if ($V2TestRunRoot -or $V2Transaction) { $lease.lease_id } elseif ($TestMode) { 'ISOLATED_FIXTURE' } else { $lease.lease_id }
    }
    if ($G95Transaction -or $V2Transaction) {
      $receipt['transaction_id'] = $(if ($V2Transaction) { $V2Transaction } else { $G95Transaction })
      $receipt['fencing_generation'] = if ($TestMode) { [int]$plan.Data.web_only_governance.current_fence + 1 } else { $lease.fencing_generation }
      $receipt['dashboard_caller_job_proof'] = $script:krmCallerJobProof
    }
    $failurePhase = 'FINALIZATION'
    Resume-WebWatchdog
    $receiptFile = Join-Path $runRoot 'deploy-receipt.json'
    Write-Receipt -Path $receiptFile -Value $receipt
    [ordered]@{ result = 'DEPLOY_PASS'; receipt = $receiptFile; runtime = $after } | ConvertTo-Json -Depth 8
    exit 0
  }
  if (-not $ReceiptPath -or -not (Test-Path -LiteralPath $ReceiptPath -PathType Leaf)) {
    throw 'ROLLBACK_RECEIPT_REQUIRED'
  }
  $receiptFile = (Resolve-Path -LiteralPath $ReceiptPath).Path
  $runRoot = Split-Path -Parent $receiptFile
  $expectedReceipts = Join-Path $plan.Production '.local\ro-stack\dashboard\deploy-receipts'
  if ((Split-Path -Leaf $receiptFile) -ne 'deploy-receipt.json' -or
      -not (Split-Path -Leaf $runRoot).StartsWith('manifest-', [StringComparison]::Ordinal) -or
      (Split-Path -Parent $runRoot) -ine $expectedReceipts) {
    throw 'ROLLBACK_RECEIPT_PATH_INVALID'
  }
  $receipt = Read-GovernanceJson $receiptFile
  if ($receipt.mode -ne 'DEPLOY' -or $receipt.result -ne 'CANDIDATE_ACTIVE' -or
      $receipt.manifest_sha256 -ne $plan.ManifestHash -or
      $receipt.candidate_commit -ne $plan.Commit -or
      $receipt.candidate_root -ine $plan.Candidate -or
      $receipt.production_root -ine $plan.Production -or
      [bool]$receipt.test_mode -ne [bool]$TestMode -or
      @($receipt.files).Count -ne $plan.Entries.Count) { throw 'ROLLBACK_RECEIPT_MISMATCH' }
  if ($script:v2) {
    $script:metadataIdentity = [string]$receipt.rollback_metadata_sha256
    if ((Get-Sha256 (Join-Path $runRoot 'rollback-metadata.json')) -ne $script:metadataIdentity) { throw 'V2_METADATA_IDENTITY_CHANGED' }
  }
  $receiptRows = @{}
  foreach ($r in $receipt.files) {
    if ($receiptRows.ContainsKey($r.path)) { throw 'ROLLBACK_DUPLICATE_RECEIPT_PATH' }
    $receiptRows[$r.path] = $r
  }
  foreach ($entry in $plan.Entries) {
    $row = @($receiptRows[$entry.Path])
    if ($row.Count -ne 1 -or $row[0].candidate_sha256 -ne $entry.CandidateHash -or
        $row[0].production_preimage_sha256 -ne $entry.PreimageHash) { throw 'ROLLBACK_FILE_RECEIPT_MISMATCH' }
    if ($entry.Deleted) { if (Test-Path -LiteralPath $entry.Target) { throw 'V2_DELETED_PATH_DRIFT' } }
    elseif ((Get-Sha256 $entry.Target) -ne $entry.CandidateHash) { throw "ROLLBACK_CURRENT_HASH_MISMATCH:$($entry.Path)" }
    if (-not $entry.PreimageAbsent) {
      $backup = Join-Path $runRoot ('backup\' + $entry.Path.Replace('/', '\'))
      if ((Get-Sha256 $backup) -ne $entry.PreimageHash) { throw "BACKUP_HASH_MISMATCH:$($entry.Path)" }
    }
  }
  $script:oldStartRequired=$true; $script:oldStartHold=$true
  if($script:g106RollbackGate){Assert-G106RollbackContinuation $script:g106RollbackGate (Get-LaunchProcessIdentity $before.DashboardPid);if((Get-ScheduledTask -TaskName $watchdogName).Settings.Enabled){throw 'REAUTH_WATCHDOG_NOT_DISABLED'}}
  Suspend-WebWatchdog
  $productionTouched = $true
  $dashboardStopped = $true
  $failurePhase = 'ROLLBACK_DASHBOARD_STOP'
  Invoke-DashboardStop $before.DashboardPid
  Wait-ReauthOldStart
  $failurePhase = 'ROLLBACK_CANDIDATE_RECHECK'
  foreach ($entry in $plan.Entries) {
    if ($entry.Deleted) { if (Test-Path -LiteralPath $entry.Target) { throw 'V2_DELETED_PATH_DRIFT' } }
    elseif ((Get-Sha256 $entry.Target) -ne $entry.CandidateHash) { throw "CANDIDATE_DRIFT_AFTER_STOP:$($entry.Path)" }
  }
  $failurePhase = 'ROLLBACK_RESTORE'
  Restore-All -Entries $plan.Entries -RunRoot $runRoot
  $failurePhase = 'ROLLBACK_DASHBOARD_START'
  Invoke-DashboardStart
  $failurePhase = 'ROLLBACK_FINALIZATION'
  $after = Get-Topology
  Assert-Topology $after $before.NativePids
  Confirm-ReauthRecovery
  if($script:g106RollbackGate){$callerCheck=Get-G106DashboardCallerCheck $script:krmCallerJobProof (Get-LaunchProcessIdentity $after.DashboardPid);if(@($callerCheck.Values | Where-Object {$_ -ne $true}).Count){throw 'G106_ROLLBACK_CALLER_UNPROVEN'}}
  $rollbackReceipt = [ordered]@{ timestamp = [DateTimeOffset]::UtcNow.ToString('o'); mode = 'ROLLBACK';
    reauth_old_start_gate = $script:oldStartDrain; reauth_exited_nodes = @($script:reauthExitedNodes);
    result = 'PREIMAGE_RESTORED'; manifest_sha256 = $plan.ManifestHash; candidate_commit = $plan.Commit;
    candidate_root = $plan.Candidate;
    production_root = $plan.Production; files_changed = @($plan.Entries | ForEach-Object { $_.Path });
    files = @($plan.Entries | ForEach-Object { [ordered]@{ path = $_.Path;
      production_preimage_sha256 = $_.PreimageHash; candidate_sha256 = $_.CandidateHash } });
    dashboard_pid_before = $before.DashboardPid; dashboard_pid_after = $after.DashboardPid;
    health_before = $before.Health; health_after = $after.Health;
    native_pids_before = $before.NativePids; native_pids_after = $after.NativePids;
    listener_counts_before = $before.Counts; listener_counts_after = $after.Counts;
    rollback_performed = $true; final_state = 'ORIGINAL_PREIMAGE' }
  Resume-WebWatchdog
  if($script:g106RollbackGate){$rollbackReceipt.rollback_continuation=@{attempt=$script:g106RollbackGate.attempt};$rollbackReceipt.dashboard_caller_job_proof=$script:krmCallerJobProof}
  $rollbackReceiptFile = Join-Path $runRoot 'rollback-receipt.json'
  Write-Receipt -Path $rollbackReceiptFile -Value $rollbackReceipt
  [ordered]@{ result = 'ROLLBACK_PASS'; receipt = $rollbackReceiptFile; runtime = $after } | ConvertTo-Json -Depth 8
  exit 0
} catch {
  $failure = $_.Exception.Message
  $recovery = if ($script:oldStartRequired) { 'STOP_RECOVER' } else { 'NOT_REQUIRED' }
  $rollbackAttempted = $false
  if ($dashboardStopped -and $runRoot -and $plan -and -not $script:oldStartRequired) {
    $rollbackAttempted = $true
    try {
      $script:oldStartRequired=$true; $script:oldStartHold=$true
      Suspend-WebWatchdog
      $current = Get-Topology
      Invoke-DashboardStop $current.DashboardPid
      Wait-ReauthOldStart
      Restore-All -Entries $plan.Entries -RunRoot $runRoot
      Invoke-DashboardStart
      Assert-Topology (Get-Topology) $before.NativePids
      $validation = Test-Preimages $plan.Entries
      if (-not $validation.pass) { throw 'AUTOMATIC_ROLLBACK_PREIMAGE_VALIDATION_FAILED' }
      Confirm-ReauthRecovery
      $recovery = 'PREIMAGE_RESTORED'
    } catch { $recovery = "ROLLBACK_FAILED:$($_.Exception.Message)" }
  }
  $final = try { Get-Topology } catch { $null }
  $finalValidation = if ($plan) { Test-Preimages $plan.Entries } else { $null }
  $failureReceiptFile = $null
  $receiptError = $null
  if ($runRoot -and (Test-Path -LiteralPath $runRoot)) {
    $failureReceiptFile = Join-Path $runRoot "failure-$([guid]::NewGuid().ToString('N')).json"
    try { Write-Receipt -Path $failureReceiptFile -Value ([ordered]@{
      timestamp = [DateTimeOffset]::UtcNow.ToString('o'); mode = if ($Deploy) { 'DEPLOY' } else { 'ROLLBACK' };
      status = 'FAILED'; result = 'FAIL_CLOSED'; failure_phase = $failurePhase; failure_reason = $failure;
      reauth_old_start_gate = $script:oldStartDrain; reauth_exited_nodes = @($script:reauthExitedNodes);
      producer_identity_failure = $script:reauthOpaqueNode;
      manifest_hash = if ($plan) { $plan.ManifestHash } else { $null };
      manifest_sha256 = if ($plan) { $plan.ManifestHash } else { $null };
      candidate_commit = if ($plan) { $plan.Commit } else { $null };
      candidate_root = if ($plan) { $plan.Candidate } else { $null };
      files_mutated = @($script:changedPaths); files_changed = @($script:changedPaths);
      files_restored = @($script:restoredPaths);
      automatic_rollback_attempted = $rollbackAttempted;
      automatic_rollback_result = $recovery;
      final_preimage_validation = $finalValidation;
      files = if ($plan) { @($plan.Entries | ForEach-Object { [ordered]@{ path = $_.Path;
        production_preimage_sha256 = $_.PreimageHash; candidate_sha256 = $_.CandidateHash } }) } else { @() };
      dashboard_pid_before = if ($before) { $before.DashboardPid } else { $null };
      dashboard_pid_after = if ($final) { $final.DashboardPid } else { $null };
      health_before = if ($before) { $before.Health } else { $null };
      health_after = if ($final) { $final.Health } else { $null };
      native_pids_before = if ($before) { $before.NativePids } else { @() };
      native_pids_after = if ($final) { $final.NativePids } else { @() };
      listener_counts_before = if ($before) { $before.Counts } else { @() };
      listener_counts_after = if ($final) { $final.Counts } else { @() };
      rollback_performed = $recovery -eq 'PREIMAGE_RESTORED'; final_state = $recovery; error = $failure }) }
    catch { $receiptError = $_.Exception.Message; $failureReceiptFile = $null }
  }
  [ordered]@{ result = 'FAIL_CLOSED'; error = $failure; rollback = $recovery;
    failure_receipt = $failureReceiptFile; receipt_error = $receiptError;
    final_preimage_validation = $finalValidation;
    production_touched = $productionTouched } | ConvertTo-Json -Depth 5
  exit 1
} finally {
  Resume-WebWatchdog
}
