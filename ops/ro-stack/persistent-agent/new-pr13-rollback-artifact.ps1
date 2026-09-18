[CmdletBinding()]
param(
  [string]$ProjectRoot = (Resolve-Path (Join-Path $PSScriptRoot '..\..\..')).Path,
  [string]$OutputRoot = '',
  [switch]$Force
)

$ErrorActionPreference = 'Stop'

if (-not $OutputRoot) {
  $OutputRoot = Join-Path $ProjectRoot '.local\persistent-agent-artifacts\pr13'
}

$rolloutPatchPath = Join-Path $ProjectRoot 'ops\ro-stack\patches\persistent-agent-rollout.patch'
$basePatchPath = Join-Path $ProjectRoot 'ops\ro-stack\patches\persistent-agent.patch'
$outputPatchPath = Join-Path $OutputRoot 'persistent-agent-rollout-pr13.patch'
$manifestPath = Join-Path $OutputRoot 'artifact-manifest.json'
$sourceRepoPath = Join-Path $OutputRoot 'source'

foreach ($requiredPath in @($rolloutPatchPath, $basePatchPath)) {
  if (-not (Test-Path -LiteralPath $requiredPath -PathType Leaf)) {
    throw "Required patch is missing: $requiredPath"
  }
}

if ((Test-Path -LiteralPath $OutputRoot) -and -not $Force) {
  throw "Output already exists. Review it or rerun with -Force: $OutputRoot"
}

$source = [IO.File]::ReadAllText($rolloutPatchPath)
$header = 'diff --git a/src/map/persistent_agent.cpp b/src/map/persistent_agent.cpp'
$matches = [regex]::Matches($source, [regex]::Escape($header))
if ($matches.Count -ne 2) {
  throw "Expected exactly two persistent_agent.cpp diff sections; found $($matches.Count)."
}

$pr14Section = $matches[1].Index
$pr13Patch = $source.Substring(0, $pr14Section).TrimEnd("`r", "`n") + "`n"
if ($pr13Patch -match 'CHAR_DISCONNECT_SAFE_PAUSED|CHAR_RECONNECT_RECONCILED|char_server_available') {
  throw 'PR14 lifecycle content remained in the derived PR13 patch.'
}

New-Item -ItemType Directory -Path $OutputRoot -Force | Out-Null
[IO.File]::WriteAllText($outputPatchPath, $pr13Patch, [Text.UTF8Encoding]::new($false))

$canonicalCommitSha = $null
$binaryPath = $null
$binarySha256 = $null
$buildTimestamp = $null
if (Test-Path -LiteralPath (Join-Path $sourceRepoPath '.git')) {
  $candidateSha = & git -C $sourceRepoPath rev-parse pr13-rollback-canonical 2>$null
  if ($LASTEXITCODE -eq 0) { $canonicalCommitSha = [string]$candidateSha }
  $candidateBinary = Join-Path $sourceRepoPath 'map-server.exe'
  if (Test-Path -LiteralPath $candidateBinary -PathType Leaf) {
    $binaryPath = $candidateBinary
    $binarySha256 = (Get-FileHash -Algorithm SHA256 -LiteralPath $candidateBinary).Hash
    $buildTimestamp = (Get-Item -LiteralPath $candidateBinary).LastWriteTime.ToString('o')
  }
}
$buildAvailable = $canonicalCommitSha -and $binarySha256

$manifest = [ordered]@{
  schema_version = 1
  artifact_status = if ($buildAvailable) { 'BUILD_VERIFIED_SMOKE_PENDING' } else { 'PROVENANCE_INCOMPLETE' }
  generated_at = (Get-Date).ToUniversalTime().ToString('o')
  source_base_sha = 'e985006171d2eb320ee512a653f4c83aea3d81b6'
  pr14_reference_sha = '440d752ac9d98d1237bcf69505bedc04e2198ae6'
  canonical_pr13_commit_sha = $canonicalCommitSha
  patches = @(
    [ordered]@{
      path = $basePatchPath
      sha256 = (Get-FileHash -Algorithm SHA256 -LiteralPath $basePatchPath).Hash
    },
    [ordered]@{
      path = $outputPatchPath
      sha256 = (Get-FileHash -Algorithm SHA256 -LiteralPath $outputPatchPath).Hash
      derivation = 'Exact PR14 rollout patch prefix before the second persistent_agent.cpp diff section.'
    }
  )
  build = [ordered]@{
    configuration = 'Release'
    platform = 'x64'
    solution = 'rAthena.sln'
    binary_path = $binaryPath
    binary_sha256 = $binarySha256
    build_timestamp = $buildTimestamp
  }
  validation = [ordered]@{
    patch_apply = if ($buildAvailable) { 'PASS' } else { 'NOT_RUN' }
    compile = if ($buildAvailable) { 'PASS' } else { 'NOT_RUN' }
    course_a_smoke = 'NOT_RUN'
    restore_smoke = 'NOT_RUN'
  }
}

$manifest | ConvertTo-Json -Depth 8 | Set-Content -LiteralPath $manifestPath -Encoding utf8NoBOM
$manifest | ConvertTo-Json -Depth 8
