[CmdletBinding()]
param()

$ErrorActionPreference = 'Stop'
if ($PSVersionTable.PSVersion.Major -ne 5) { throw 'WINDOWS_POWERSHELL_51_REQUIRED' }
$tool = (Resolve-Path (Join-Path $PSScriptRoot '..\deploy-dashboard-manifest.ps1')).Path
$tokens = $null
$parseErrors = $null
$ast = [Management.Automation.Language.Parser]::ParseFile($tool, [ref]$tokens, [ref]$parseErrors)
if ($parseErrors.Count) { throw 'PS51_PARSE_FAILED' }
foreach ($name in @('Invoke-DashboardService', 'Invoke-DashboardStop')) {
  $definition = $ast.Find({ param($node)
    $node -is [Management.Automation.Language.FunctionDefinitionAst] -and $node.Name -eq $name
  }, $true)
  if (-not $definition) { throw "STOP_PATH_FUNCTION_MISSING:$name" }
  Invoke-Expression $definition.Extent.Text
}

$testRoot = Join-Path ([IO.Path]::GetTempPath()) "ci824 ps51 stop path $([guid]::NewGuid().ToString('N'))"
$serviceRoot = Join-Path $testRoot 'ops\ro-stack'
$service = Join-Path $serviceRoot 'dashboard-service.ps1'
$marker = Join-Path $serviceRoot 'observed-action.txt'
New-Item -ItemType Directory -Path $serviceRoot -Force | Out-Null
$plan = [pscustomobject]@{ Production = $testRoot }
$TestMode = $false
function Get-NetTCPConnection {
  [CmdletBinding()]
  param([string]$State, [int]$LocalPort)
  return @()
}
try {
  [IO.File]::WriteAllText($service, @'
param([string]$Action)
[IO.File]::WriteAllText((Join-Path $PSScriptRoot 'observed-action.txt'), $Action)
exit 0
'@)
  Invoke-DashboardStop 0
  if ([IO.File]::ReadAllText($marker) -cne 'stop') { throw 'STOP_ACTION_VECTOR_MISMATCH' }
  Write-Output 'PASS PS51_DASHBOARD_STOP_PATH_EXECUTED'

  [IO.File]::WriteAllText($service, @'
param([string]$Action)
exit 42
'@)
  try {
    Invoke-DashboardService 'stop'
    throw 'NONZERO_EXIT_NOT_REJECTED'
  } catch {
    if ($_.Exception.Message -cne 'DASHBOARD_SERVICE_stop_FAILED:42') { throw }
  }
  Write-Output 'PASS PS51_PROCESS_EXIT_HANDLING'
} finally {
  $resolved = [IO.Path]::GetFullPath($testRoot)
  if ($resolved.StartsWith([IO.Path]::GetTempPath(), [StringComparison]::OrdinalIgnoreCase) -and
      (Split-Path -Leaf $resolved).StartsWith('ci824 ps51 stop path ', [StringComparison]::Ordinal)) {
    Remove-Item -LiteralPath $resolved -Recurse -Force
  }
}
