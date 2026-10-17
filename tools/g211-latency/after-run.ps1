param(
 [Parameter(Mandatory=$true)][Alias('PID')][int]$ProcessId,
 [Parameter(Mandatory=$true)][string]$URL,
 [Parameter(Mandatory=$true)][string]$OutDir
)
$ErrorActionPreference='Stop'
# Reuse exact roster and scenario; never provision accounts or change services.
$dataDir=if($env:G211_DATA_DIR){$env:G211_DATA_DIR}else{'E:codex-task-datag211-latency'}
if(-not (Test-Path -LiteralPath (Join-Path $dataDir 'roster.json'))){throw "ROSTER_REQUIRED: $dataDiroster.json missing (copy roster.example.json there and fill in real IDs)"}
$out=[IO.Path]::GetFullPath($OutDir)
$prod=[IO.Path]::GetFullPath('C:\Users\Administrator\ghost-island-production')
if($out.StartsWith($prod,[StringComparison]::OrdinalIgnoreCase)){throw 'PRODUCTION_OUTPUT_FORBIDDEN'}
if(Test-Path -LiteralPath (Join-Path $out 'RESULT.json')){throw 'EXISTING_RESULT_WOULD_BE_OVERWRITTEN'}
Get-Process -Id $ProcessId -ErrorAction Stop | Out-Null
$fixture=(& node (Join-Path $PSScriptRoot 'fixture-probe.mjs') $URL|Out-String).Trim()|ConvertFrom-Json
if($LASTEXITCODE -ne 0){throw 'FIXTURE_PROBE_FAILED'}
if($fixture.http -eq 503){throw 'FIXTURE_TRANSPORT_DISABLED: replay requires an independently authorized fixture window; this script never enables it'}
if($fixture.http -ne 404 -or $fixture.error -ne 'command_not_found'){throw 'FIXTURE_PROBE_NOT_READY'}
& node (Join-Path $PSScriptRoot 'measure.mjs') --multi --pid $ProcessId --base $URL --levels 0,1,10,41 --duration 60 --widths 1280,390 --out $out
$measurementExit=$LASTEXITCODE
& node (Join-Path $PSScriptRoot 'recompute-latency.mjs') $out
if($LASTEXITCODE -ne 0){throw 'LATENCY_DERIVATION_FAILED'}
& node (Join-Path $PSScriptRoot 'refresh-report.mjs') $out
if($LASTEXITCODE -ne 0){throw 'REPORT_REFRESH_FAILED'}
if($measurementExit -ne 0){exit $measurementExit}
$report=Get-Content -LiteralPath (Join-Path $out 'RESULT.json') -Encoding UTF8 -Raw | ConvertFrom-Json
if($report.status -ne 'COMPLETE'){Write-Warning "Measurement status: $($report.status); inspect RESULT.md";exit 2}
exit 0
