# Run the complete CLI against scratch paths; only host inventory/HTTP/DB discovery is offline.
param([string]$Tool,[string]$Script,[string]$ProductionRoot,[string]$OutFile)
$ErrorActionPreference='Stop'
[Console]::OutputEncoding=[Text.UTF8Encoding]::new($false)
function Get-NetUDPEndpoint { param($LocalPort,$ErrorAction) }
function Get-NetTCPConnection { param($State,$LocalPort,$ErrorAction) }
function Get-CimInstance { param($ClassName,$Filter) }
function Invoke-WebRequest { throw 'OFFLINE_FIXTURE_NO_HTTP' }
function Import-PowerShellDataFile { throw 'OFFLINE_FIXTURE_NO_DB' }
$global:LASTEXITCODE=0
& (Join-Path $Tool $Script) -ProductionRoot $ProductionRoot -OutFile $OutFile
exit $LASTEXITCODE
