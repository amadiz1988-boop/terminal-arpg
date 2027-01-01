param([Parameter(Mandatory)][string]$RunRoot,
 [Parameter(Mandatory)][ValidatePattern('^[A-Za-z0-9][A-Za-z0-9_.-]*$')][string]$DeployId,
 [Parameter(Mandatory)][object]$ApprovedSummary)
$ErrorActionPreference='Stop'
if($ApprovedSummary -isnot [string] -or $ApprovedSummary.Length -gt 180 -or $ApprovedSummary -notmatch '\p{IsCJKUnifiedIdeographs}' -or $ApprovedSummary -match '[\x00-\x1f/\\@:]'){throw 'INVALID_SUMMARY'}
$run=Join-Path $RunRoot $DeployId
$plan=Get-Content -LiteralPath (Join-Path $run 'plan.json') -Encoding UTF8 -Raw | ConvertFrom-Json
if($plan.mode -cne 'DRY_RUN' -or $plan.deploy_id -cne $DeployId -or (Test-Path -LiteralPath (Join-Path $run 'result.json')) -or (Test-Path -LiteralPath (Join-Path $run 'worker.pid'))){throw 'NEW_DRY_RUN_REQUIRED'}
$notice=@{deployId=$DeployId;approved=$true;approvedAtTaiwan=[DateTimeOffset]::UtcNow.ToOffset([timespan]::FromHours(8)).ToString('o');summaryZhTw=$ApprovedSummary}
$notice | ConvertTo-Json -Compress | Out-File -FilePath (Join-Path $run 'player-notice.approved.json') -Encoding utf8 -NoClobber
