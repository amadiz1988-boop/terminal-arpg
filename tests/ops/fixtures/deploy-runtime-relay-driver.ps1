# The deploy-runtime-driver.ps1 fixture run, plus another process listening on <RelayAddress>:8788 the whole time and reported
# before the Dashboard's own 127.0.0.1 listener: the tw.play relay's netsh portproxy (iphlpsvc on 10.88.0.2, 12/06).
param([string]$Tool,[string]$Root,[ValidateSet('deploy','rollback')][string]$Action='deploy',[Alias('Plan')][switch]$PlanOnly,[string]$RelayAddress='10.88.0.2')
$ErrorActionPreference='Stop'
$source=[IO.File]::ReadAllText((Join-Path $PSScriptRoot 'deploy-runtime-driver.ps1'))
$old='function Get-NetTCPConnection { if($script:live){[pscustomobject]@{OwningProcess=$script:pidValue}} }'
if(-not $source.Contains($old)){throw 'RELAY_ANCHOR_MISSING'}
$new='function Get-NetTCPConnection { [pscustomobject]@{LocalAddress='''+$RelayAddress+''';OwningProcess=4242}; if($script:live){[pscustomobject]@{LocalAddress=''127.0.0.1'';OwningProcess=$script:pidValue}} }'
. ([scriptblock]::Create($source.Replace($old,$new))) -Tool $Tool -Root $Root -Action $Action -PlanOnly:$PlanOnly
