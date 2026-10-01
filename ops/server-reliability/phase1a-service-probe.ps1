# Runs as the disposable SCM service account before its real executable.
param([string]$Spec)
$ErrorActionPreference='Stop'
$m=Get-Content -LiteralPath $Spec -Raw|ConvertFrom-Json
Add-Type -TypeDefinition (Get-Content -LiteralPath (Join-Path $PSScriptRoot 'phase1a-token-probe.cs') -Raw)
$probe=[Phase1TokenProbe]::Current([string[]]$m.reads,[string[]]$m.writes)
$probe|ConvertTo-Json -Depth 8|Set-Content -LiteralPath $m.output -Encoding utf8
# The real binary inherits this service primary token and stdout/stderr.
$launchFlags=[string[]]$m.flags
& $m.binary @launchFlags
exit $LASTEXITCODE
