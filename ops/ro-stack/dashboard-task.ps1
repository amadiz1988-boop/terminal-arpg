[CmdletBinding()]
param()
$ErrorActionPreference = 'Stop'
$projectRoot = (Resolve-Path (Join-Path $PSScriptRoot '..\..')).Path
$config = Import-PowerShellDataFile -LiteralPath (Join-Path $PSScriptRoot 'stack.config.psd1')
if ($config.WebNativeSupplyPolicyEnabled -isnot [bool]) { throw 'DASHBOARD_SUPPLY_FLAG_REQUIRED' }
# The canonical scheduled task runs in its own process, without dashboard-service.ps1.
# Load the existing flag here so Native receives the saved policy on farm commands.
$env:PA_NATIVE_SUPPLY_POLICY_ENABLED = if ($config.WebNativeSupplyPolicyEnabled) { '1' } else { '0' }
$node = (Get-Command node.exe -CommandType Application -ErrorAction Stop).Source
$process = Start-Process -FilePath $node -ArgumentList ('"{0}"' -f (Join-Path $PSScriptRoot 'dashboard.mjs')) -WorkingDirectory $projectRoot -WindowStyle Hidden -PassThru
$process.WaitForExit()
exit $process.ExitCode
