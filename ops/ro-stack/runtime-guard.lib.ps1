# Pure, side-effect-free helpers for the single-runtime policy guard.
# Kept separate so both the admission guard and its tests share one decision surface.
#
# D21 (2026-10-22): the guard protects only the production process group, identified
# by its full ExecutablePath. A same-named exe from any other path (an isolated test
# runtime) never blocks and is only reported; a foreign owner of a production port
# still blocks.

function Get-RuntimeNormalizedPath([string]$Path) {
  if ([string]::IsNullOrWhiteSpace($Path)) { return $null }
  try { return [IO.Path]::GetFullPath($Path).TrimEnd('\') } catch { return $null }
}

# Runtime root check with a directory boundary: '...\rathena-iso' is not '...\rathena'.
function Test-RuntimePathCanonical {
  param([string]$Path, [string]$CanonicalRoot)
  $p = Get-RuntimeNormalizedPath $Path
  $root = Get-RuntimeNormalizedPath $CanonicalRoot
  if (-not $p -or -not $root) { return $false }
  return ($p -ieq $root) -or $p.StartsWith($root + '\', [StringComparison]::OrdinalIgnoreCase)
}

# A process belongs to production only when its exe is exactly <CanonicalRoot>\<Name>.
function Test-RuntimeExeCanonical {
  param([string]$Path, [string]$CanonicalRoot, [string]$Name)
  $p = Get-RuntimeNormalizedPath $Path
  $root = Get-RuntimeNormalizedPath $CanonicalRoot
  if (-not $p -or -not $root -or -not $Name) { return $false }
  return $p -ieq (Join-Path $root $Name)
}

function Get-RAthenaRuntimeViolations {
  param(
    [Parameter(Mandatory = $true)][AllowEmptyCollection()][array]$Servers = @(),
    [Parameter(Mandatory = $true)][AllowEmptyCollection()][array]$Listeners = @(),
    [Parameter(Mandatory = $true)][string]$CanonicalRoot,
    [Parameter(Mandatory = $true)][array]$RetiredPorts = @(),
    [Parameter(Mandatory = $true)][array]$ServerNames = @(),
    # login/char/map production ports; each must be held only by its production exe.
    [Parameter(Mandatory = $true)][hashtable]$ProductionPorts
  )
  $violations = @()
  foreach ($name in $ServerNames) {
    $count = @($Servers | Where-Object { $_.name -eq $name -and (Test-RuntimeExeCanonical -Path ([string]$_.path) -CanonicalRoot $CanonicalRoot -Name $name) }).Count
    if ($count -gt 1) { $violations += "duplicate_${name}_count=$count" }
  }
  foreach ($type in @($ProductionPorts.Keys | Sort-Object)) {
    $port = [int]$ProductionPorts[$type]
    $exeName = "$type-server.exe"
    foreach ($owner in @($Listeners | Where-Object { [int]$_.LocalPort -eq $port } | ForEach-Object { [int]$_.OwningProcess } | Select-Object -Unique)) {
      $server = @($Servers | Where-Object { [int]$_.pid -eq $owner } | Select-Object -First 1)
      $isProduction = $server.Count -eq 1 -and $server[0].name -eq $exeName -and (Test-RuntimeExeCanonical -Path ([string]$server[0].path) -CanonicalRoot $CanonicalRoot -Name $exeName)
      if (-not $isProduction) { $violations += "production_port_foreign_owner port=$port pid=$owner" }
    }
  }
  return [string[]]$violations
}

# Report-only: same-named rAthena processes outside the production paths and the
# owners of retired test ports. Never a reason to block, stop or restart anything.
function Get-RAthenaForeignRuntimes {
  param(
    [Parameter(Mandatory = $true)][AllowEmptyCollection()][array]$Servers = @(),
    [Parameter(Mandatory = $true)][AllowEmptyCollection()][array]$Listeners = @(),
    [Parameter(Mandatory = $true)][string]$CanonicalRoot,
    [Parameter(Mandatory = $true)][array]$RetiredPorts = @()
  )
  $foreign = @()
  foreach ($server in $Servers) {
    if (Test-RuntimeExeCanonical -Path ([string]$server.path) -CanonicalRoot $CanonicalRoot -Name ([string]$server.name)) { continue }
    $foreign += [pscustomobject]@{ pid = [int]$server.pid; name = [string]$server.name; path = [string]$server.path; ports = @($server.ports); retiredPorts = @() }
  }
  foreach ($retiredPort in $RetiredPorts) {
    foreach ($owner in @($Listeners | Where-Object { [int]$_.LocalPort -eq [int]$retiredPort } | ForEach-Object { [int]$_.OwningProcess } | Select-Object -Unique)) {
      $entry = @($foreign | Where-Object { $_.pid -eq $owner } | Select-Object -First 1)
      if ($entry.Count) { $entry[0].retiredPorts += [int]$retiredPort; continue }
      $foreign += [pscustomobject]@{ pid = $owner; name = $null; path = $null; ports = @(); retiredPorts = @([int]$retiredPort) }
    }
  }
  return $foreign
}
