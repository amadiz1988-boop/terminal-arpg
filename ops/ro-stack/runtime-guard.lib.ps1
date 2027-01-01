# Pure, side-effect-free helpers for the single-runtime policy guard.
# Kept separate so both the admission guard and its tests share one decision surface.

function Test-RuntimePathCanonical {
  param([string]$Path, [string]$CanonicalRoot)
  if (-not $Path -or -not $CanonicalRoot) { return $false }
  return $Path.ToLower().StartsWith($CanonicalRoot.ToLower())
}

# REGISTERED TEST RUNTIME (product decision 2026-09-29: one isolated test server).
# Exactly one registered root with three fixed ports may run beside Production.
# Fail-closed: a missing, unreadable or unsafe registration returns $null and
# the single-runtime policy applies unchanged; it never disables enforcement.
function Read-RegisteredTestRuntime {
  param([string]$Path, [string]$CanonicalRoot, [int[]]$ForbiddenPorts = @())
  if (-not $Path -or -not (Test-Path -LiteralPath $Path)) { return $null }
  try {
    $data = Import-PowerShellDataFile -LiteralPath $Path
    $root = ([string]$data.Root).TrimEnd('\')
    if (-not $root -or -not [IO.Path]::IsPathRooted($root)) { return $null }
    if ($root -ine 'C:\Users\Administrator\ghost-island-test\rathena' -or [string]$data.Name -cne 'ghost-island-test') { return $null }
    if ($CanonicalRoot) {
      $a = $root.ToLower() + '\'; $b = $CanonicalRoot.TrimEnd('\').ToLower() + '\'
      if ($a.StartsWith($b) -or $b.StartsWith($a)) { return $null }
    }
    $ports = @{}
    $registeredPorts = @{ login = 16901; char = 16122; map = 15122 }
    foreach ($type in 'login', 'char', 'map') {
      $port = [int]$data.Ports[$type]
      if ($port -ne $registeredPorts[$type]) { return $null }
      if ($port -le 1024 -or $port -gt 65535 -or @($ForbiddenPorts) -contains $port) { return $null }
      $ports[$type] = $port
    }
    if (@($ports.Values | Sort-Object -Unique).Count -ne 3) { return $null }
    return [pscustomobject]@{ name = [string]$data.Name; root = $root; ports = $ports }
  } catch { return $null }
}

# A server is the registered test runtime only when it runs from the registered
# root and listens on nothing except its registered port (no port yet while
# starting is allowed).
function Test-RegisteredTestRuntimeServer {
  param($Server, $Registry)
  if (-not $Registry -or -not $Server) { return $false }
  $type = ([string]$Server.name) -replace '-server\.exe$', ''
  if (-not $Registry.ports.ContainsKey($type)) { return $false }
  $path = [string]$Server.path
  if (-not $path -or $path -ine (Join-Path $Registry.root ([string]$Server.name))) { return $false }
  $expected = [int]$Registry.ports[$type]
  foreach ($port in @($Server.ports)) { if ([int]$port -ne $expected) { return $false } }
  return $true
}

# At most one registered test server per type is exempt; every other process
# keeps the normal single-runtime decision.
function Split-RegisteredTestRuntime {
  param([AllowEmptyCollection()][array]$Servers = @(), $Registry, [array]$ServerNames = @())
  $exempt = @()
  foreach ($name in $ServerNames) {
    $candidates = @($Servers | Where-Object { $_.name -eq $name -and (Test-RegisteredTestRuntimeServer -Server $_ -Registry $Registry) } |
      Sort-Object @{ Expression = { if (@($_.ports).Count -gt 0) { 0 } else { 1 } } }, @{ Expression = { [int]$_.pid } })
    if ($candidates.Count -gt 0) { $exempt += $candidates[0] }
  }
  $exemptPids = @($exempt | ForEach-Object { [int]$_.pid })
  return [pscustomobject]@{
    exempt = $exempt
    remaining = @($Servers | Where-Object { $exemptPids -notcontains [int]$_.pid })
  }
}

function Get-RAthenaRuntimeViolations {
  param(
    [Parameter(Mandatory = $true)][AllowEmptyCollection()][array]$Servers = @(),
    [Parameter(Mandatory = $true)][AllowEmptyCollection()][array]$Listeners = @(),
    [Parameter(Mandatory = $true)][string]$CanonicalRoot,
    [Parameter(Mandatory = $true)][array]$RetiredPorts = @(),
    [Parameter(Mandatory = $true)][array]$ServerNames = @(),
    $RegisteredTestRuntime = $null
  )
  $Servers = @((Split-RegisteredTestRuntime -Servers $Servers -Registry $RegisteredTestRuntime -ServerNames $ServerNames).remaining)
  $violations = @()
  foreach ($name in $ServerNames) {
    $count = @($Servers | Where-Object { $_.name -eq $name }).Count
    if ($count -gt 1) { $violations += "duplicate_${name}_count=$count" }
  }
  foreach ($server in $Servers) {
    if (-not (Test-RuntimePathCanonical -Path ([string]$server.path) -CanonicalRoot $CanonicalRoot)) {
      $violations += "non_canonical_runtime pid=$($server.pid) name=$($server.name) path=$($server.path)"
    }
  }
  foreach ($retiredPort in $RetiredPorts) {
    $owner = @($Listeners | Where-Object { [int]$_.LocalPort -eq [int]$retiredPort } | Select-Object -First 1 -ExpandProperty OwningProcess)
    if ($owner) { $violations += "retired_port_listener port=$retiredPort pid=$owner" }
  }
  return [string[]]$violations
}
