[CmdletBinding()]
param([string]$EvidencePath)

# D21 (2026-10-22): the runtime guard protects only the production process group,
# identified by full ExecutablePath. A same-named login/char/map-server.exe from any
# other path (an isolated test runtime) never blocks a deploy and is only reported
# (path, PID). A foreign process holding a production port still blocks.
# All process and socket queries are mocks; no process, task or socket is touched.
$ErrorActionPreference = 'Stop'
$repoRoot = (Resolve-Path (Join-Path $PSScriptRoot '..\..\..')).Path
$guardPath = Join-Path $repoRoot 'ops\ro-stack\runtime-guard.ps1'
. (Join-Path $repoRoot 'ops\ro-stack\runtime-sentinel.lib.ps1')

# Same production root the guard reads (runtime-guard.ps1 $canonicalRoot).
. (Join-Path $PSScriptRoot 'runtime-path-fixture.ps1')
$fixture = New-RuntimePathFixture
$guardPath = New-FixtureGuard $fixture
$canonicalRoot = Join-Path $fixture 'rathena'
$productionPorts = @{ login = 6901; char = 6122; map = 5122 }
$retiredPorts = @(6902, 6123, 5123, 8792, 6904, 6124, 5124, 6905, 6125, 5125)
$serverNames = @('login-server.exe', 'char-server.exe', 'map-server.exe')
$testRoot = Join-Path $fixture 'foreign'
$siblingRoot = $canonicalRoot + '-iso'

$tests = @()
function Add-Result([string]$name, [bool]$passed, [string]$detail = '') {
  $script:tests += [pscustomobject]@{ name = $name; status = $(if ($passed) { 'PASS' } else { 'FAIL' }); detail = $detail }
}
function Server([int]$processId, [string]$name, [string]$path, [int[]]$ports = @()) {
  return [pscustomobject]@{ pid = $processId; name = $name; path = $path; ports = $ports }
}
function Listener([int]$port, [int]$processId) { return [pscustomobject]@{ LocalPort = $port; OwningProcess = $processId } }
function Prod([string]$file) { return (Join-Path $canonicalRoot $file) }
function Violations($servers, $listeners) {
  return @(Get-RAthenaRuntimeViolations -Servers $servers -Listeners $listeners -CanonicalRoot $canonicalRoot -RetiredPorts $retiredPorts -ServerNames $serverNames -ProductionPorts $productionPorts)
}
function Foreign($servers, $listeners) {
  return @(Get-RAthenaForeignRuntimes -Servers $servers -Listeners $listeners -CanonicalRoot $canonicalRoot -RetiredPorts $retiredPorts)
}

$prod = @(
  (Server 1 'login-server.exe' (Prod 'login-server.exe') @(6901)),
  (Server 2 'char-server.exe' (Prod 'char-server.exe') @(6122)),
  (Server 3 'map-server.exe' (Prod 'map-server.exe') @(5122))
)
$prodListeners = @((Listener 6901 1), (Listener 6122 2), (Listener 5122 3))
$testMap = Server 7001 'map-server.exe' (Join-Path $testRoot 'map-server.exe') @(15122)
$testChar = Server 7002 'char-server.exe' (Join-Path $testRoot 'char-server.exe') @(16122)
$testListeners = @((Listener 15122 7001), (Listener 16122 7002))

# ---- path identity
Add-Result 'exact production exe path is canonical' (Test-RuntimeExeCanonical -Path (Prod 'map-server.exe') -CanonicalRoot $canonicalRoot -Name 'map-server.exe') ''
Add-Result 'production exe path match ignores case' (Test-RuntimeExeCanonical -Path (Prod 'map-server.exe').ToUpper() -CanonicalRoot $canonicalRoot -Name 'map-server.exe') ''
Add-Result 'sibling-prefix directory (rathena-iso) is not canonical' (-not (Test-RuntimeExeCanonical -Path (Join-Path $siblingRoot 'map-server.exe') -CanonicalRoot $canonicalRoot -Name 'map-server.exe')) ''
Add-Result 'nested subdirectory under the production root is not canonical' (-not (Test-RuntimeExeCanonical -Path (Join-Path $canonicalRoot 'iso\map-server.exe') -CanonicalRoot $canonicalRoot -Name 'map-server.exe')) ''
Add-Result 'test-path exe is not canonical' (-not (Test-RuntimeExeCanonical -Path $testMap.path -CanonicalRoot $canonicalRoot -Name 'map-server.exe')) ''
Add-Result 'empty path is not canonical' (-not (Test-RuntimeExeCanonical -Path '' -CanonicalRoot $canonicalRoot -Name 'map-server.exe')) ''
Add-Result 'runtime root sibling prefix is not canonical' (-not (Test-RuntimePathCanonical -Path $siblingRoot -CanonicalRoot $canonicalRoot)) ''
Add-Result 'runtime root itself is canonical' (Test-RuntimePathCanonical -Path $canonicalRoot -CanonicalRoot $canonicalRoot) ''

# ---- guard decision
$v = Violations ($prod + $testMap + $testChar) ($prodListeners + $testListeners)
Add-Result 'test-path map/char beside production: no violation' ($v.Count -eq 0) ($v -join '; ')
$f = Foreign ($prod + $testMap + $testChar) ($prodListeners + $testListeners)
Add-Result 'test-path map/char are reported with path and pid' ([bool](@($f | Where-Object { $_.pid -eq 7001 -and $_.path -eq $testMap.path }).Count -eq 1 -and @($f | Where-Object { $_.pid -eq 7002 }).Count -eq 1)) ($f | ConvertTo-Json -Compress)
Add-Result 'production pids are never reported as foreign' (@($f | Where-Object { $_.pid -in 1, 2, 3 }).Count -eq 0) ''
$v = Violations ($prod + (Server 7003 'map-server.exe' (Join-Path $siblingRoot 'map-server.exe'))) $prodListeners
Add-Result 'sibling-prefix map is not a duplicate production map' ($v.Count -eq 0) ($v -join '; ')
$v = Violations ($prod + (Server 4 'map-server.exe' (Prod 'map-server.exe'))) $prodListeners
Add-Result 'second production-path map is still a violation' ([bool]($v -match 'duplicate_map-server\.exe_count=2')) ($v -join '; ')
$v = Violations (@($prod[0], $prod[1]) + (Server 7001 'map-server.exe' $testMap.path @(5122))) @((Listener 6901 1), (Listener 6122 2), (Listener 5122 7001))
Add-Result 'test map holding production port 5122 blocks' ([bool]($v -match 'production_port_foreign_owner port=5122 pid=7001')) ($v -join '; ')
$v = Violations $prod ($prodListeners + (Listener 6122 8123))
Add-Result 'non-rathena process holding production port 6122 blocks' ([bool]($v -match 'production_port_foreign_owner port=6122 pid=8123')) ($v -join '; ')
$v = Violations ($prod + $testMap) ($prodListeners + (Listener 6124 7001))
Add-Result 'retired port held by a test runtime is reported, not blocking' ($v.Count -eq 0) ($v -join '; ')
$f = Foreign ($prod + $testMap) ($prodListeners + (Listener 6124 7001))
Add-Result 'retired port listener is listed in the report' ([bool](@($f | Where-Object { $_.pid -eq 7001 -and @($_.retiredPorts) -contains 6124 }).Count -eq 1)) ($f | ConvertTo-Json -Compress)

# ---- sentinel decision: a foreign path is never a termination target
$d = Get-RAthenaProcessDecision -Servers ($prod + $testMap + $testChar) -CanonicalRoot $canonicalRoot -CanonicalPorts $productionPorts -ServerNames $serverNames
Add-Result 'sentinel: test-path processes are never unauthorized' (@($d.unauthorized | Where-Object { $_.pid -in 7001, 7002 }).Count -eq 0) ($d.unauthorized | ConvertTo-Json -Compress)
Add-Result 'sentinel: test-path processes are reported as foreign' (@($d.foreign | Where-Object { $_.pid -in 7001, 7002 -and $_.path }).Count -eq 2) ($d.foreign | ConvertTo-Json -Compress)
Add-Result 'sentinel: production survivors unchanged' ((@($d.survivors) -join ',') -eq '1,2,3') ($d.survivors -join ',')
$d = Get-RAthenaProcessDecision -Servers ($prod + $testMap + (Server 4 'map-server.exe' (Prod 'map-server.exe'))) -CanonicalRoot $canonicalRoot -CanonicalPorts $productionPorts -ServerNames $serverNames
Add-Result 'sentinel: only the second production-path map is unauthorized' ((@($d.unauthorized | ForEach-Object { $_.pid }) -join ',') -eq '4') ($d.unauthorized | ConvertTo-Json -Compress)
$d = Get-RAthenaProcessDecision -Servers @($testMap) -CanonicalRoot $canonicalRoot -CanonicalPorts $productionPorts -ServerNames $serverNames
Add-Result 'sentinel: test-only map is neither survivor nor target' (@($d.unauthorized).Count -eq 0 -and @($d.survivors).Count -eq 0) ''

# ---- real runtime-guard.ps1 against mocked process / socket tables
$mock = @{ procs = @(); listen = @() }
function Get-CimInstance {
  param($ClassName, $Filter, $ErrorAction)
  if ($ClassName -ne 'Win32_Process') { throw "UNEXPECTED_CIM_CLASS $ClassName" }
  if ($Filter -match '^ProcessId=(\d+)$') { return @($mock.procs | Where-Object { $_.ProcessId -eq [int]$Matches[1] }) }
  if ($Filter) { throw "UNEXPECTED_CIM_FILTER $Filter" }
  return $mock.procs
}
function Get-NetTCPConnection {
  param($State, $LocalPort, $ErrorAction)
  return @($mock.listen | Where-Object { -not $LocalPort -or $_.LocalPort -eq $LocalPort })
}
function Stop-Process { throw 'FORBIDDEN_PROCESS_KILL' }
function Proc([int]$processId, [string]$name, [string]$path) {
  return [pscustomobject]@{ ProcessId = $processId; ParentProcessId = 1; Name = $name; ExecutablePath = $path; CreationDate = [datetime]::UtcNow }
}
function Set-Scenario([switch]$TestOnProdPort) {
  $mock.procs = @(
    (Proc 1 'login-server.exe' (Prod 'login-server.exe')), (Proc 2 'char-server.exe' (Prod 'char-server.exe')),
    (Proc 3 'map-server.exe' (Prod 'map-server.exe')), (Proc 7001 'map-server.exe' $testMap.path), (Proc 7002 'char-server.exe' $testChar.path)
  )
  $mock.listen = @((Listener 6901 1), (Listener 6122 2), (Listener 15122 7001), (Listener 16122 7002))
  $mock.listen += if ($TestOnProdPort) { Listener 5122 7001 } else { Listener 5122 3 }
}
function Invoke-Guard([string]$action) {
  $out = & $guardPath -Slot Production -Action $action 6>&1 2>&1 | Out-String
  return [pscustomobject]@{ output = $out.Trim(); exit = $LASTEXITCODE }
}

Set-Scenario
$r = Invoke-Guard 'Inventory'
$inv = $null; try { $inv = $r.output | ConvertFrom-Json } catch {}
Add-Result 'guard Inventory: test runtime beside production is SINGLE_RUNTIME_OK exit 0' ($r.exit -eq 0 -and $inv.status -eq 'SINGLE_RUNTIME_OK') "exit=$($r.exit) out=$($r.output)"
Add-Result 'guard Inventory: servers lists only production pids' ((@($inv.servers | ForEach-Object { $_.pid } | Sort-Object) -join ',') -eq '1,2,3') ($inv.servers | ConvertTo-Json -Compress)
Add-Result 'guard Inventory: foreignServers lists test path and pid' (@($inv.foreignServers | Where-Object { $_.pid -eq 7001 -and $_.path -eq $testMap.path }).Count -eq 1 -and @($inv.foreignServers | Where-Object { $_.pid -eq 7002 }).Count -eq 1) ($inv.foreignServers | ConvertTo-Json -Compress)
$r = Invoke-Guard 'Guard'
Add-Result 'guard Guard: test runtime beside production passes' ($r.exit -eq 0 -and $r.output -match 'RUNTIME_GUARD_OK') "exit=$($r.exit) out=$($r.output)"
$r = Invoke-Guard 'Validate'
Add-Result 'guard Validate: test runtime beside production passes' ($r.exit -eq 0 -and $r.output -match 'RUNTIME_GUARD_OK') "exit=$($r.exit) out=$($r.output)"
Set-Scenario -TestOnProdPort
$r = Invoke-Guard 'Guard'
Add-Result 'guard Guard: test runtime on production port 5122 blocks exit 4' ($r.exit -eq 4 -and $r.output -match 'UNAUTHORIZED_RATHENA_RUNTIME' -and $r.output -match 'port=5122 pid=7001') "exit=$($r.exit) out=$($r.output)"
$r = Invoke-Guard 'Inventory'
Add-Result 'guard Inventory: test runtime on production port reports UNAUTHORIZED exit 4' ($r.exit -eq 4 -and $r.output -match 'UNAUTHORIZED_RATHENA_RUNTIME') "exit=$($r.exit)"

$failed = @($tests | Where-Object { $_.status -eq 'FAIL' })
$json = [pscustomobject]@{
  result = if ($failed.Count) { 'RUNTIME_GUARD_PATH_TEST_FAIL' } else { 'RUNTIME_GUARD_PATH_TEST_PASS' }
  total = $tests.Count; failed = $failed.Count; runtime = 'MOCK_ONLY'; tests = $tests
} | ConvertTo-Json -Depth 5
if ($EvidencePath) { [IO.File]::WriteAllText([IO.Path]::GetFullPath($EvidencePath), $json, [Text.UTF8Encoding]::new($false)) }
$json
Remove-Item -LiteralPath $fixture -Recurse -Force
if ($failed.Count) { exit 1 }
