[CmdletBinding()]
param()
$ErrorActionPreference = 'Stop'
$projectRoot = (Resolve-Path (Join-Path $PSScriptRoot '..\..')).Path
# Compatibility entry only. All configuration belongs to the canonical service.
& (Join-Path $PSScriptRoot 'dashboard-service.ps1') start
exit $LASTEXITCODE
