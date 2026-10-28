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
  [string]$V2Transaction,
  [string]$G95Transaction,
  [switch]$V2RollbackContinuation,
  [switch]$V2PayloadRecovery,
  [switch]$V2DashboardRecovery,
  [switch]$G108DashboardRecovery,
  [switch]$G108DashboardReconcile,
  [string]$RecoveryAdmissionSha256,
  [string]$RecoveryTestContextSha256,
  [string]$V2TestRunRoot,
  [string]$KrmTransaction,
  [ValidateSet('assets','web')][string]$KrmPhase,
  [switch]$KrmWebRecovery,
  [ValidateRange(0,1740000)][int]$PayloadBudgetMilliseconds = 0,
  [switch]$TestMode,
  [int]$SimulateFailureAfter = 0,
  [switch]$SimulateStartFailure,
  [switch]$SimulateDashboardDown
)

$ErrorActionPreference = 'Stop'
. (Join-Path $PSScriptRoot 'governance-json.ps1')
# Node child output and this tool's JSON result use UTF-8 explicitly, independent
# of the console code page inherited by a redirected process.
try { [Console]::OutputEncoding = Get-GovernanceUtf8Encoding } catch { throw 'CONSOLE_UTF8_ENCODING_UNAVAILABLE' }
$canonicalProduction = 'C:\Users\Administrator\ghost-island-production\ro-stack'
$watchdogName = 'GhostIslandRO-WebInfraWatchdog'
$script:fixtureDashboardPid = 9000
$script:watchdogWasEnabled = $false
$script:watchdogChanged = $false
$script:simulatedStartFailureConsumed = $false
$script:completePaths = $null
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

function Assert-NotLocalIngest([string]$Path) {
  $normalized = $Path.Replace('\', '/')
  if ($normalized -match '(?i)(^|/)private-assets/local-ingest(/|$)') {
    throw "LOCAL_INGEST_NEVER_DEPLOY:$Path"
  }
}

function Assert-WithinRoot([string]$Root, [string]$RelativePath) {
  Assert-NotLocalIngest $Root
  Assert-NotLocalIngest $RelativePath
  if (-not $script:completePaths -and ($RelativePath -notmatch '^[A-Za-z0-9_./-]+$' -or
      $RelativePath -match '(^|/)\.{1,2}(/|$)' -or $RelativePath.Contains('//'))) {
    throw "INVALID_MANIFEST_PATH:$RelativePath"
  }
  $webPath = $RelativePath -eq 'ops/ro-stack/dashboard.mjs' -or
    $RelativePath -match '^ops/ro-stack/dashboard/[A-Za-z0-9_./-]+\.(js|mjs|css|html|json)$' -or
    $RelativePath -match '^ops/ro-stack/web-experience/[A-Za-z0-9_./-]+\.(mjs|json)$' -or
    $RelativePath -match '^ops/ro-stack/persistent-agent/[A-Za-z0-9_-]+\.mjs$' -or
    $RelativePath -in @(
      'ops/ro-stack/persistent-agent/standard-farm-map-release-registry.json'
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
  if ($complete) {
    $completeCheck = Invoke-CompleteCheck 'schema' $manifestPath $ProductionRoot
    $script:completePaths = [Collections.Generic.HashSet[string]]::new([StringComparer]::Ordinal)
    foreach ($f in $data.files) { $script:completePaths.Add([string]$f.path) | Out-Null }
    if ($data.removed_files) {
      if (-not $V2Transaction -or $data.promotion_mode -cne 'KRM_DECLARATIVE_WEB_V2') { throw 'REMOVALS_REQUIRE_V2_WEB' }
      foreach ($r in $data.removed_files) { $script:completePaths.Add([string]$r.path) | Out-Null }
    }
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
        ($Rollback -and -not (($V2RollbackContinuation -or $V2PayloadRecovery) -and $preimageAbsent) -and -not (Test-Path -LiteralPath $target -PathType Leaf)) -or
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
    } elseif ($Rollback -and ($V2RollbackContinuation -or $V2PayloadRecovery)) {
      if (Test-Path -LiteralPath $target -PathType Leaf) {
        $current=Get-Sha256 $target
        if ($current -ne $candidateHash -and ($preimageAbsent -or $current -ne $preimageHash)) { throw "CURRENT_HASH_MISMATCH:$relative" }
      }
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
  foreach ($entry in (Read-WebOnlyRemovalEntries $data $production $seen $complete)) { $entries.Add($entry) }
  if (-not $TestMode -and -not $Rollback) {
    $gitRoot=if($V2Transaction -or $G95Transaction){[string]$data.source_root}else{$candidate}
    if(-not (Test-FullyQualifiedPath $gitRoot)){throw 'CANDIDATE_SOURCE_ROOT_REQUIRED'}
    $head = (& git -C $gitRoot rev-parse HEAD 2>&1 | Out-String).Trim()
    if ($LASTEXITCODE -ne 0 -or $head -ine [string]$data.candidate_commit) {
      throw 'CANDIDATE_COMMIT_MISMATCH'
    }
    $dirty = @(& git -C $gitRoot status --porcelain --untracked-files=all 2>&1)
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
  return [pscustomobject]@{
    ManifestPath = $manifestPath; ManifestHash = Get-Sha256 $manifestPath
    Commit = ([string]$data.candidate_commit).ToLowerInvariant(); Closure = $closure
    Candidate = $candidate; Production = $production; Entries = $entries.ToArray(); Complete = $complete; Data = $data
    MutationPaths = if ($complete) { @($completeCheck.mutation_paths) } else { $null }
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
  $directory=Split-Path -Parent $Path
  $sync=Invoke-KrmNodeJson @((Join-Path $PSScriptRoot 'krm-durable-record.mjs'),'--sync-directory',$directory) 'RECEIPT_DIRECTORY_SYNC_FAILED'
  if($Value -is [Collections.IDictionary] -and $Value.Contains('directory_fsync')){$Value['directory_fsync']=@{phase='BEFORE_PUBLICATION';result=$sync.result;platform=$sync.platform;code=$sync.code}}
  $bytes=ConvertTo-GovernanceJsonBytes $Value 30
  $hasher=[Security.Cryptography.SHA256]::Create();try{$publishedHash=[BitConverter]::ToString($hasher.ComputeHash($bytes)).Replace('-','')}finally{$hasher.Dispose()}
  $temporary=$Path+'.'+[guid]::NewGuid().ToString('N')+'.partial'
  $stream=$null;$failure=$null
  try {
    $stream=[IO.File]::Open($temporary,[IO.FileMode]::CreateNew,[IO.FileAccess]::Write,[IO.FileShare]::None)
    $stream.Write($bytes,0,$bytes.Length);$stream.Flush($true);$stream.Dispose();$stream=$null
    [IO.File]::Move($temporary,$Path)
    try{$published=Invoke-KrmNodeJson @((Join-Path $PSScriptRoot 'krm-durable-record.mjs'),'--sync-directory',$directory) 'RECEIPT_DIRECTORY_SYNC_FAILED'}catch{
      $syncFailure=$_
      try{if((Get-Sha256 $Path) -ceq $publishedHash){[IO.File]::Delete($Path)}}catch{$syncFailure.Exception.Data['receipt_cleanup_error']=$_.Exception.Message}
      [Console]::Error.WriteLine('KRM_DIRECTORY_FSYNC_AFTER_PUBLICATION:FAILED:'+$syncFailure.Exception.Message)
      throw $syncFailure
    }
    [Console]::Error.WriteLine('KRM_DIRECTORY_FSYNC_AFTER_PUBLICATION:'+($published | ConvertTo-Json -Compress -Depth 4))
  } catch { $failure=$_;throw }
  finally {
    try{if($stream){$stream.Dispose()}}catch{if($failure){$failure.Exception.Data['cleanup_error']=$_.Exception.Message}else{$failure=$_}}
    try { if(Test-Path -LiteralPath $temporary){Remove-Item -LiteralPath $temporary -Force -ErrorAction Stop} }
    catch { if($failure){$failure.Exception.Data['cleanup_error']=$_.Exception.Message}else{throw} }
    if($failure){throw $failure}
  }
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

function Invoke-DashboardService([string]$Action) {
  $service = Join-Path $plan.Production 'ops\ro-stack\dashboard-service.ps1'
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

function Invoke-DashboardStop([int]$OldPid) {
  if ($TestMode) { $script:fixtureDashboardPid = 0; return }
  Invoke-DashboardService 'stop'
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
  if ($TestMode) {
    if ($SimulateStartFailure -and -not $script:simulatedStartFailureConsumed) {
      $script:simulatedStartFailureConsumed = $true
      throw 'SIMULATED_DASHBOARD_START_FAILURE'
    }
    $script:fixtureDashboardPid = 9001
    return
  }
  if ($V2Transaction -or $G95Transaction -or $KrmTransaction -or $G108DashboardRecovery) {
    . (Join-Path $PSScriptRoot 'dashboard-caller-job.ps1')
    Assert-DashboardStartDependencies -ProductionRoot $plan.Production | Out-Null
    $script:krmCallerJobProof=Start-DashboardWithCallerJob -ProductionRoot $plan.Production -OutputRoot $runRoot -AfterStart {
      $null=Invoke-RestMethod -Uri 'http://127.0.0.1:8788/api/health' -TimeoutSec 5
      $null=Invoke-RestMethod -Uri 'http://127.0.0.1:8788/api/internal/probe' -TimeoutSec 5
    }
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
  if ($TestMode) { $script:watchdogWasEnabled=$script:fixtureWatchdogEnabled;$script:fixtureWatchdogEnabled=$false;$script:watchdogChanged=[bool]$script:watchdogWasEnabled;return }
  $task = Get-ScheduledTask -TaskName $watchdogName -ErrorAction Stop
  $script:watchdogWasEnabled = [bool]$task.Settings.Enabled
  if ($script:watchdogWasEnabled) {
    Disable-ScheduledTask -TaskName $watchdogName -ErrorAction Stop | Out-Null
    $script:watchdogChanged = $true
  }
}

function Resume-WebWatchdog {
  if ($script:watchdogChanged) {
    if($TestMode){$script:fixtureWatchdogEnabled=$true}else{Enable-ScheduledTask -TaskName $watchdogName -ErrorAction Stop | Out-Null}
    $script:watchdogChanged = $false
  }
}

function Copy-Validated([string]$Source, [string]$Target, [string]$Expected) {
  Assert-NotLocalIngest $Source
  Assert-NotLocalIngest $Target
  New-Item -ItemType Directory -Force -Path (Split-Path -Parent $Target) | Out-Null
  [IO.File]::WriteAllBytes($Target, [IO.File]::ReadAllBytes($Source))
  if ((Get-Sha256 $Target) -ne $Expected) { throw "STAGED_HASH_MISMATCH:$Target" }
}

function Restore-All($Entries, [string]$RunRoot) {
  foreach ($entry in $Entries) {
    Assert-KrmNoReparse $entry.Target
    Assert-KrmNoReparse (Join-Path $RunRoot ('backup/' + $entry.Path))
    if ($entry.PreimageAbsent) {
      if (Test-Path -LiteralPath $entry.Target) {
        if ((Get-Sha256 $entry.Target) -ne $entry.CandidateHash) { throw "NEW_FILE_DRIFT:$($entry.Path)" }
        Remove-Item -LiteralPath $entry.Target -Force
      }
      if (Test-Path -LiteralPath $entry.Target) { throw "NEW_FILE_ROLLBACK_FAILED:$($entry.Path)" }
    } else {
      $backup = Join-Path $RunRoot ('backup\' + $entry.Path.Replace('/', '\'))
      if ((Get-Sha256 $backup) -ne $entry.PreimageHash) { throw "BACKUP_HASH_MISMATCH:$($entry.Path)" }
      if ($entry.Deleted -and -not (Test-Path -LiteralPath $entry.Target)) { Place-NewFileAtomic -Source $backup -Target $entry.Target }
      else { Replace-FileAtomic -Source $backup -Target $entry.Target }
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

. (Join-Path $PSScriptRoot 'krm-dashboard-phase.ps1')
. (Join-Path $PSScriptRoot 'krm-dashboard-web-only.ps1')
function Resolve-KrmEntryMode {
  $generic=[bool]($KrmPhase -or ($KrmTransaction -and -not ($G108DashboardRecovery -or $G108DashboardReconcile)))
  $selected=@(@($V2DashboardRecovery,$G108DashboardRecovery,$G108DashboardReconcile,$generic,[bool](($V2Transaction -or $G95Transaction) -and -not $V2DashboardRecovery)) | Where-Object {$_})
  if($selected.Count -ne 1){throw 'KRM_ENTRY_MODE_CONFLICT'}
  if($V2DashboardRecovery){return 'g106'}
  if($G108DashboardRecovery){return 'g108'}
  if($G108DashboardReconcile){return 'g108-reconcile'}
  if($generic){return 'krm'}
  return 'web-only'
}
if ($V2DashboardRecovery -or $G108DashboardRecovery -or $G108DashboardReconcile -or $KrmPhase -or $KrmTransaction -or $V2Transaction -or $G95Transaction) {
  try {
    $mode=Resolve-KrmEntryMode
    $result=switch($mode){'g106'{Invoke-G106DashboardRecovery};'g108'{Invoke-G108DashboardRecovery};
      'g108-reconcile'{Invoke-G108DashboardReconciliation};'krm'{Invoke-KrmDashboardPhase};'web-only'{Invoke-WebOnlyDashboard}}
    $result | ConvertTo-Json -Depth 30
    exit 0
  }catch{[ordered]@{result='STOP_RECOVER';error=$_.Exception.Message} | ConvertTo-Json -Depth 8;exit 1}
}
if($V2RollbackContinuation -or $KrmWebRecovery -or $RecoveryAdmissionSha256 -or $RecoveryTestContextSha256 -or $V2TestRunRoot){throw 'KRM_ENTRY_TRANSACTION_REQUIRED'}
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
  if (-not $TestMode -and -not $Rollback) {
    if (-not $OwnerTaskId) { throw 'DEPLOYMENT_OWNER_TASK_ID_REQUIRED' }
    $admissionHeader = Read-GovernanceJson $Manifest
    $postDebtFixture = [string]$admissionHeader.promotion_mode -ceq 'POST_DEBT_GOVERNED_SUCCESSOR_V1'
    $playerLogSuccessor = [string]$admissionHeader.promotion_mode -ceq 'M1_PLAYER_LOG_WEB_SUCCESSOR_V1'
    $gate = if ($postDebtFixture) { Join-Path $PSScriptRoot 'post-debt-governed-successor.mjs' } elseif ($playerLogSuccessor) {
      Join-Path $PSScriptRoot 'player-log-web-successor.mjs' } else {
      Join-Path $PSScriptRoot 'production-promotion-gate.mjs' }
    if (-not (Test-Path -LiteralPath $gate -PathType Leaf)) { throw 'PRODUCTION_PROMOTION_GATE_MISSING' }
    $gateMode = if ($Deploy) { 'deploy' } else { 'precheck' }
    $gateArgs = if ($postDebtFixture -or $playerLogSuccessor) { @('--action','web-gate') } else { @() }
    $gateOutput = & node $gate @gateArgs --mode $gateMode --manifest $Manifest --production-root $ProductionRoot --owner $OwnerTaskId 2>&1 | Out-String
    if ($LASTEXITCODE -ne 0) { throw "PRODUCTION_PROMOTION_GATE_BLOCKED:$($gateOutput.Trim())" }
  }
  if ($SimulateDashboardDown) { $script:fixtureDashboardPid = 0 }
  $plan = Read-Plan
  if (-not $TestMode -and -not $Rollback -and ($gateOutput | ConvertFrom-Json).admission_manifest_sha256 -ne $plan.ManifestHash) { throw 'ADMISSION_MANIFEST_CHANGED' }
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
    $runRoot = Join-Path $directory ("manifest-$([guid]::NewGuid().ToString('N'))")
    New-Item -ItemType Directory -Force -Path $runRoot | Out-Null
    $productionTouched = $true
    Copy-Validated -Source $plan.ManifestPath -Target (Join-Path $runRoot 'manifest.json') -Expected $plan.ManifestHash
    foreach ($entry in $plan.Entries) {
      Copy-Validated -Source $entry.Source -Target (Join-Path $runRoot ('staged\' + $entry.Path.Replace('/', '\'))) -Expected $entry.CandidateHash
      if (-not $entry.PreimageAbsent) {
        Copy-Validated -Source $entry.Target -Target (Join-Path $runRoot ('backup\' + $entry.Path.Replace('/', '\'))) -Expected $entry.PreimageHash
      }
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
      Assert-WithinRoot -Root $plan.Production -RelativePath $entry.Path | Out-Null
      $staged = Join-Path $runRoot ('staged\' + $entry.Path.Replace('/', '\'))
      if ($entry.PreimageAbsent) { Place-NewFileAtomic -Source $staged -Target $entry.Target }
      else { Replace-FileAtomic -Source $staged -Target $entry.Target }
      if ((Get-Sha256 $entry.Target) -ne $entry.CandidateHash) { throw "DEPLOYED_HASH_MISMATCH:$($entry.Path)" }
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
    if ($plan.Complete) {
      foreach ($key in @('candidate_id','manifest_digest','manifest_file_count','manifest_total_payload_bytes','asset_release','asset_package_sha256','asset_manifest_sha256')) {
        $receipt[$key] = $completeProof.$key
      }
      $receipt['predeploy_baseline'] = $predeployBaseline
      $receipt['rollback_reference'] = ($runRoot.Substring($plan.Production.Length + 1).Replace('\','/'))
      $receipt['deployment_result'] = 'COMPLETE_CANDIDATE_ACTIVE'
      $receipt['PRODUCTION_FILESET_MATCHES_MANIFEST'] = $true
      $receipt['lease_id'] = if ($TestMode) { 'ISOLATED_FIXTURE' } else { $lease.lease_id }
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
  $receiptRows = @{}
  foreach ($r in $receipt.files) {
    if ($receiptRows.ContainsKey($r.path)) { throw 'ROLLBACK_DUPLICATE_RECEIPT_PATH' }
    $receiptRows[$r.path] = $r
  }
  foreach ($entry in $plan.Entries) {
    $row = @($receiptRows[$entry.Path])
    if ($row.Count -ne 1 -or $row[0].candidate_sha256 -ne $entry.CandidateHash -or
        $row[0].production_preimage_sha256 -ne $entry.PreimageHash) { throw 'ROLLBACK_FILE_RECEIPT_MISMATCH' }
    if ((Get-Sha256 $entry.Target) -ne $entry.CandidateHash) { throw "ROLLBACK_CURRENT_HASH_MISMATCH:$($entry.Path)" }
    if (-not $entry.PreimageAbsent) {
      $backup = Join-Path $runRoot ('backup\' + $entry.Path.Replace('/', '\'))
      if ((Get-Sha256 $backup) -ne $entry.PreimageHash) { throw "BACKUP_HASH_MISMATCH:$($entry.Path)" }
    }
  }
  Suspend-WebWatchdog
  $productionTouched = $true
  $dashboardStopped = $true
  $failurePhase = 'ROLLBACK_DASHBOARD_STOP'
  Invoke-DashboardStop $before.DashboardPid
  $failurePhase = 'ROLLBACK_CANDIDATE_RECHECK'
  foreach ($entry in $plan.Entries) {
    if ((Get-Sha256 $entry.Target) -ne $entry.CandidateHash) { throw "CANDIDATE_DRIFT_AFTER_STOP:$($entry.Path)" }
  }
  $failurePhase = 'ROLLBACK_RESTORE'
  Restore-All -Entries $plan.Entries -RunRoot $runRoot
  $failurePhase = 'ROLLBACK_DASHBOARD_START'
  Invoke-DashboardStart
  $failurePhase = 'ROLLBACK_FINALIZATION'
  $after = Get-Topology
  Assert-Topology $after $before.NativePids
  $rollbackReceipt = [ordered]@{ timestamp = [DateTimeOffset]::UtcNow.ToString('o'); mode = 'ROLLBACK';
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
  $rollbackReceiptFile = Join-Path $runRoot 'rollback-receipt.json'
  Write-Receipt -Path $rollbackReceiptFile -Value $rollbackReceipt
  [ordered]@{ result = 'ROLLBACK_PASS'; receipt = $rollbackReceiptFile; runtime = $after } | ConvertTo-Json -Depth 8
  exit 0
} catch {
  $failure = $_.Exception.Message
  $recovery = 'NOT_REQUIRED'
  $rollbackAttempted = $false
  if ($dashboardStopped -and $runRoot -and $plan) {
    $rollbackAttempted = $true
    try {
      Suspend-WebWatchdog
      $current = Get-Topology
      if ($current.DashboardPid -ne 0) { Invoke-DashboardStop $current.DashboardPid }
      Restore-All -Entries $plan.Entries -RunRoot $runRoot
      Invoke-DashboardStart
      Assert-Topology (Get-Topology) $before.NativePids
      $validation = Test-Preimages $plan.Entries
      if (-not $validation.pass) { throw 'AUTOMATIC_ROLLBACK_PREIMAGE_VALIDATION_FAILED' }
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
