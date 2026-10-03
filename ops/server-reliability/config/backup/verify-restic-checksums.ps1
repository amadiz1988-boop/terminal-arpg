#Requires -Version 5.1
param(
  [Parameter(Mandatory=$true)][string]$FixtureRoot,
  [Parameter(Mandatory=$true)][string]$ReceiptPath,
  [Parameter(Mandatory=$true)][string]$StoragePlan,
  [Parameter(Mandatory=$true)][string]$StorageGuard
)
$ErrorActionPreference = 'Stop'
$taskGpg = 'C:/Program Files/Git/usr/bin/gpg.exe'
$taskFingerprint = 'CF8F18F2844575973F79D4E191A6868BD3F7A907'
$taskRoot = [IO.Path]::GetFullPath($FixtureRoot)
$taskReceipt = [IO.Path]::GetFullPath($ReceiptPath)
$taskParent = [IO.Path]::GetDirectoryName($taskRoot)
if ($taskRoot -match 'ghost-island-production|ghost-island-rathena|ProgramData' -or
    $taskRoot -eq [IO.Path]::GetPathRoot($taskRoot) -or
    $taskReceipt.StartsWith($taskRoot + [IO.Path]::DirectorySeparatorChar,[StringComparison]::OrdinalIgnoreCase)) { throw 'FIXTURE_SCOPE' }
if ((Test-Path -LiteralPath $taskRoot) -or (Test-Path -LiteralPath $taskReceipt)) { throw 'EXISTING_OUTPUT' }
for ($taskAncestor = $taskParent; $taskAncestor; $taskAncestor = [IO.Path]::GetDirectoryName($taskAncestor)) {
  if ((Test-Path -LiteralPath $taskAncestor) -and ((Get-Item -LiteralPath $taskAncestor).Attributes -band [IO.FileAttributes]::ReparsePoint)) { throw 'REPARSE_DENIED' }
}
$taskPlan = Get-Content -LiteralPath $StoragePlan -Raw | ConvertFrom-Json
if ($taskPlan.operation -ne 'test' -or [IO.Path]::GetFullPath($taskPlan.outputRoot) -ne $taskRoot -or
    $taskPlan.extraBytes -lt 1048576 -or -not $taskPlan.finallyCleanup) { throw 'EXACT_STORAGE_PLAN_REQUIRED' }
$taskCapacity = & node $StorageGuard --plan $StoragePlan
if ($LASTEXITCODE -ne 0) { throw 'STORAGE_PREFLIGHT_BLOCKED' }
$taskCapacityObject = ($taskCapacity -join [Environment]::NewLine) | ConvertFrom-Json
if ($taskCapacityObject.result -ne 'PASS') { throw 'STORAGE_PREFLIGHT_BLOCKED' }
$taskGpgVersion = & $taskGpg --version
if ($LASTEXITCODE -ne 0) { throw 'EXISTING_GPG_UNAVAILABLE' }
New-Item -ItemType Directory -Path $taskRoot | Out-Null
$taskKeyHome = Join-Path $taskRoot 'keyring'
$taskOwned = @('SHA256SUMS','SHA256SUMS.asc','key.asc',
  'keyring/pubring.kbx','keyring/pubring.kbx~','keyring/trustdb.gpg','keyring/random_seed')
$taskReport = [ordered]@{ schema='restic-checksum-verification-v1'; result='FAIL'; version='0.19.1';
  archive='restic_0.19.1_windows_amd64.zip'; archiveBytes=11237567;
  archiveSha256='da948ad707ed690426473aaba2046cd61f8f90f6f0e7dab6be0d5796531de67d';
  gpgVersion=$taskGpgVersion[0]; primaryFingerprint=$taskFingerprint; keyFingerprints=@(); keyCandidates=@();
  keySha256=$null; checksumSha256=$null; signatureSha256=$null; validSig=$null;
  capacity=$taskCapacityObject; downloadedExecutable=$false; defaultKeyringTouched=$false; cleanup='PENDING'; error=$null }
try {
  New-Item -ItemType Directory -Path $taskKeyHome | Out-Null
  $taskRelease = 'https://github.com/restic/restic/releases/download/v0.19.1/'
  Invoke-WebRequest -UseBasicParsing -Uri ($taskRelease+'SHA256SUMS') -OutFile (Join-Path $taskRoot 'SHA256SUMS') -TimeoutSec 30
  Invoke-WebRequest -UseBasicParsing -Uri ($taskRelease+'SHA256SUMS.asc') -OutFile (Join-Path $taskRoot 'SHA256SUMS.asc') -TimeoutSec 30
  Invoke-WebRequest -UseBasicParsing -Uri 'https://restic.net/gpg-key-alex.asc' -OutFile (Join-Path $taskRoot 'key.asc') -TimeoutSec 30
  $taskReport.checksumSha256 = (Get-FileHash -LiteralPath (Join-Path $taskRoot 'SHA256SUMS')).Hash.ToLowerInvariant()
  $taskReport.signatureSha256 = (Get-FileHash -LiteralPath (Join-Path $taskRoot 'SHA256SUMS.asc')).Hash.ToLowerInvariant()
  $taskReport.keySha256 = (Get-FileHash -LiteralPath (Join-Path $taskRoot 'key.asc')).Hash.ToLowerInvariant()
  if ($taskReport.checksumSha256 -ne 'fb520966ee01d2a3d4219c66762c66efa56300833b6f639f36082b7462f91cb8' -or
      $taskReport.signatureSha256 -ne '649f3a48d322c3d7a457ef58e2dc4c5094b1f823192cdbac3f092ea23e194d9a') { throw 'OFFICIAL_METADATA_HASH_DRIFT' }
  $taskGpgArgs = @('--no-options','--homedir',$taskKeyHome,'--batch','--no-auto-key-retrieve','--no-autostart')
  $taskKeyInfo = & $taskGpg @taskGpgArgs --with-colons --fixed-list-mode --fingerprint --fingerprint --show-keys (Join-Path $taskRoot 'key.asc') 2>&1
  if ($LASTEXITCODE -ne 0) { throw 'KEY_READ_FAILED' }
  $taskKeyKind = $null; $taskKeyValidity = $null; $taskAllowedSigners = @(); $taskParentPrimary = $null
  foreach ($taskLine in $taskKeyInfo) {
    $taskFields = ([string]$taskLine).Split(':')
    if ($taskFields[0] -in @('pub','sub')) {
      $taskKeyKind = $taskFields[0]
      $taskKeyValidity = $taskFields[1]
      $taskCreated = $taskFields[5]; $taskExpires = $taskFields[6]
    } elseif ($taskFields[0] -eq 'fpr') {
      if ($taskFields[9] -notmatch '^[A-F0-9]{40}$') { throw 'KEY_FINGERPRINT_INVALID' }
      $taskReport.keyFingerprints += $taskFields[9]
      if ($taskKeyKind -eq 'pub') { $taskParentPrimary = $taskFields[9] }
      if (-not $taskKeyKind -or -not $taskParentPrimary) { throw 'KEY_SUBTREE_INVALID' }
      $taskReport.keyCandidates += [ordered]@{ kind=$taskKeyKind; validity=$taskKeyValidity; fingerprint=$taskFields[9]; primaryFingerprint=$taskParentPrimary; createdEpoch=$taskCreated; expiresEpoch=$taskExpires }
      $taskKeyKind = $null
    }
  }
  $taskPinnedPrimary = @($taskReport.keyCandidates | Where-Object { $_.kind -eq 'pub' -and $_.fingerprint -eq $taskFingerprint })
  if ($taskPinnedPrimary.Count -ne 1 -or $taskPinnedPrimary[0].validity -in @('r','e','d','i')) { throw 'PINNED_PRIMARY_KEY_INVALID' }
  $taskEpochNow = [DateTimeOffset]::UtcNow.ToUnixTimeSeconds()
  foreach ($taskCandidate in $taskReport.keyCandidates) {
    if ($taskCandidate.primaryFingerprint -ne $taskFingerprint -or $taskCandidate.validity -in @('r','e','d','i')) { continue }
    if ($taskCandidate.expiresEpoch -and $taskCandidate.expiresEpoch -ne '0' -and [long]$taskCandidate.expiresEpoch -le $taskEpochNow) { continue }
    $taskAllowedSigners += $taskCandidate.fingerprint
  }
  if ($taskFingerprint -notin $taskAllowedSigners) { throw 'PINNED_PRIMARY_EXPIRED' }
  $taskImport = & $taskGpg @taskGpgArgs --import (Join-Path $taskRoot 'key.asc') 2>&1
  if ($LASTEXITCODE -ne 0) { throw 'KEY_IMPORT_FAILED' }
  $taskVerification = & $taskGpg @taskGpgArgs --status-fd 1 --verify (Join-Path $taskRoot 'SHA256SUMS.asc') (Join-Path $taskRoot 'SHA256SUMS') 2>&1
  if ($LASTEXITCODE -ne 0) { throw 'SIGNATURE_FAILED' }
  $taskValid = @($taskVerification | Where-Object { [string]$_ -match '^\[GNUPG:\] VALIDSIG ' })
  if ($taskValid.Count -ne 1 -or ($taskVerification -match '\[GNUPG:\] (BADSIG|ERRSIG|EXPSIG|EXPKEYSIG|REVKEYSIG|NO_PUBKEY)')) { throw 'SIGNATURE_STATUS_INVALID' }
  $taskValidFields = ([string]$taskValid[0]).Split(' ')
  if ($taskValidFields.Count -notin @(11,12) -or $taskValidFields[2] -notin $taskAllowedSigners -or
      ($taskValidFields.Count -eq 12 -and $taskValidFields[11] -ne $taskFingerprint) -or
      ($taskValidFields.Count -eq 11 -and $taskValidFields[2] -ne $taskFingerprint)) { throw 'SIGNER_MISMATCH' }
  $taskMatches = @(Get-Content -LiteralPath (Join-Path $taskRoot 'SHA256SUMS') | Where-Object { $_ -match '^([a-f0-9]{64})\s+restic_0\.19\.1_windows_amd64\.zip$' })
  if ($taskMatches.Count -ne 1 -or $taskMatches[0].Substring(0,64) -ne $taskReport.archiveSha256) { throw 'ARCHIVE_CHECKSUM_MISMATCH' }
  $taskReport.validSig = [string]$taskValid[0]; $taskReport.result = 'PASS'
} catch { $taskReport.result='FAIL'; $taskReport.error = if ($_.Exception.Message -match '^[A-Z0-9_]+$') { $_.Exception.Message } else { 'VERIFICATION_IO_FAILED' } }
finally {
  try {
    # Exact known metadata files only. Unknown files or nonempty directories stay HOLD.
    foreach ($taskName in $taskOwned) {
      $taskFile = Join-Path $taskRoot $taskName
      if (Test-Path -LiteralPath $taskFile) {
        $taskItem = Get-Item -LiteralPath $taskFile
        if ($taskItem.PSIsContainer -or ($taskItem.Attributes -band [IO.FileAttributes]::ReparsePoint)) { throw 'CLEANUP_SPECIAL_FILE' }
        Remove-Item -LiteralPath $taskFile -Force
      }
    }
    foreach ($taskDir in @((Join-Path $taskKeyHome 'private-keys-v1.d'),$taskKeyHome,$taskRoot)) {
      if (Test-Path -LiteralPath $taskDir) { [IO.Directory]::Delete($taskDir,$false) }
    }
    $taskReport.cleanup = 'EXACT_FILES_AND_EMPTY_DIRECTORIES_REMOVED'
  } catch { $taskReport.cleanup='FAILED_FIXTURE_HOLD'; $taskReport.result='FAIL'; $taskReport.error='CLEANUP_FAILED' }
}
if (Test-Path -LiteralPath $taskReceipt) { throw 'RECEIPT_EXISTS' }
[IO.File]::WriteAllText($taskReceipt,($taskReport | ConvertTo-Json -Depth 8),[Text.UTF8Encoding]::new($false))
$taskReport | ConvertTo-Json -Depth 8
if ($taskReport.result -ne 'PASS') { exit 2 }
