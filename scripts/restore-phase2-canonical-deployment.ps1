[CmdletBinding(DefaultParameterSetName = 'Verify')]
param(
    [string]$ArtifactRoot,
    [Parameter(ParameterSetName = 'Apply', Mandatory = $true)]
    [switch]$Apply,
    [Parameter(ParameterSetName = 'Apply', Mandatory = $true)]
    [string]$DestinationRoot
)

$ErrorActionPreference = 'Stop'
$repositoryRoot = [IO.Path]::GetFullPath((Join-Path $PSScriptRoot '..'))
if (-not $ArtifactRoot) {
    $ArtifactRoot = Join-Path $repositoryRoot '.local\ro-stack\deployments\PHASE2_CANONICAL_DEPLOYMENT'
}
$resolvedArtifact = [IO.Path]::GetFullPath($ArtifactRoot)
$manifestPath = Join-Path $resolvedArtifact 'manifest.json'
if (-not (Test-Path -LiteralPath $manifestPath -PathType Leaf)) {
    throw "Canonical manifest missing: $manifestPath"
}
$manifest = Get-Content -Raw -LiteralPath $manifestPath | ConvertFrom-Json
if ($manifest.name -ne 'PHASE2_CANONICAL_DEPLOYMENT' -or -not $manifest.rollbackReady) {
    throw 'Artifact identity or rollbackReady gate is invalid.'
}

$temporaryRoot = $null
if ($Apply) {
    $targetRoot = [IO.Path]::GetFullPath($DestinationRoot)
} else {
    $temporaryRoot = Join-Path ([IO.Path]::GetTempPath()) ("phase2-restore-" + [guid]::NewGuid().ToString('N'))
    $targetRoot = [IO.Path]::GetFullPath($temporaryRoot)
    New-Item -ItemType Directory -Path $targetRoot | Out-Null
}

try {
    foreach ($file in $manifest.files) {
        $relativePath = [string]$file.path
        $source = [IO.Path]::GetFullPath((Join-Path (Join-Path $resolvedArtifact 'source') $relativePath))
        $destination = [IO.Path]::GetFullPath((Join-Path $targetRoot $relativePath))
        if (-not $source.StartsWith((Join-Path $resolvedArtifact 'source'), [StringComparison]::OrdinalIgnoreCase)) {
            throw "Artifact path escaped source root: $relativePath"
        }
        if (-not $destination.StartsWith($targetRoot, [StringComparison]::OrdinalIgnoreCase)) {
            throw "Destination path escaped target root: $relativePath"
        }
        $parent = Split-Path -Parent $destination
        if (-not (Test-Path -LiteralPath $parent)) {
            New-Item -ItemType Directory -Path $parent | Out-Null
        }
        Copy-Item -LiteralPath $source -Destination $destination -Force
        $actual = (Get-FileHash -Algorithm SHA256 -LiteralPath $destination).Hash.ToLowerInvariant()
        if ($actual -ne ([string]$file.sha256).ToLowerInvariant()) {
            throw "Restored SHA256 mismatch: $relativePath"
        }
    }
    [pscustomobject]@{
        result = 'PHASE2_CANONICAL_RESTORE_PASS'
        mode = if ($Apply) { 'APPLY' } else { 'VERIFY_ONLY' }
        deploymentIdentity = $manifest.deploymentIdentity
        files = @($manifest.files).Count
        destination = $targetRoot
    } | ConvertTo-Json -Depth 4
} finally {
    if ($temporaryRoot -and (Test-Path -LiteralPath $temporaryRoot)) {
        Remove-Item -LiteralPath $temporaryRoot -Recurse -Force
    }
}
