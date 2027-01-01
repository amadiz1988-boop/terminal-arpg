[CmdletBinding()]
param()
# Registered test runtime: one isolated test server beside Production.
$ErrorActionPreference = 'Stop'
$repoRoot = (Resolve-Path (Join-Path $PSScriptRoot '..\..\..')).Path
. (Join-Path $repoRoot 'ops\ro-stack\runtime-sentinel.lib.ps1')

$canonicalRoot = 'C:\canonical\rathena'
$canonicalPorts = @{ login = 6901; char = 6122; map = 5122 }
$retiredPorts = @(6902, 6123, 5123, 8792, 6904, 6124, 5124, 6905, 6125, 5125)
$serverNames = @('login-server.exe', 'char-server.exe', 'map-server.exe')
$forbidden = @(6901, 6122, 5122, 8788, 3307) + $retiredPorts
$testRoot = 'C:\Users\Administrator\ghost-island-test\rathena'
$tmp = Join-Path ([IO.Path]::GetTempPath()) ("registered-test-runtime-" + [guid]::NewGuid().ToString('N'))
New-Item -ItemType Directory -Force -Path $tmp | Out-Null

$results = @()
function Check([string]$name, [bool]$ok) {
  $script:results += [pscustomobject]@{ name = $name; ok = $ok }
  Write-Output ("{0} {1}" -f $(if ($ok) { 'PASS' } else { 'FAIL' }), $name)
}
function Registry([string]$body) {
  $f = Join-Path $tmp ([guid]::NewGuid().ToString('N') + '.psd1')
  [IO.File]::WriteAllText($f, $body)
  return Read-RegisteredTestRuntime -Path $f -CanonicalRoot $canonicalRoot -ForbiddenPorts $forbidden
}
function Server([int]$id, [string]$name, [string]$root, [int[]]$ports = @()) {
  return [pscustomobject]@{ pid = $id; name = $name; path = (Join-Path $root $name); ports = $ports }
}

$valid = Registry "@{ Name = 'ghost-island-test'; Root = '$testRoot'; Ports = @{ login = 16901; char = 16122; map = 15122 } }"
Check 'valid registration is read' ($null -ne $valid -and $valid.ports.map -eq 15122 -and $valid.root -eq $testRoot)
Check 'missing registration is null' ($null -eq (Read-RegisteredTestRuntime -Path (Join-Path $tmp 'none.psd1') -CanonicalRoot $canonicalRoot -ForbiddenPorts $forbidden))
Check 'root overlapping Production is rejected' ($null -eq (Registry "@{ Root = 'C:\canonical\rathena\sub'; Ports = @{ login = 16901; char = 16122; map = 15122 } }"))
Check 'Production parent root is rejected' ($null -eq (Registry "@{ Root = 'C:\canonical'; Ports = @{ login = 16901; char = 16122; map = 15122 } }"))
Check 'Production port is rejected' ($null -eq (Registry "@{ Root = '$testRoot'; Ports = @{ login = 6901; char = 16122; map = 15122 } }"))
Check 'retired port is rejected' ($null -eq (Registry "@{ Root = '$testRoot'; Ports = @{ login = 6902; char = 16122; map = 15122 } }"))
Check 'duplicate ports are rejected' ($null -eq (Registry "@{ Root = '$testRoot'; Ports = @{ login = 16901; char = 16901; map = 15122 } }"))
Check 'missing port is rejected' ($null -eq (Registry "@{ Root = '$testRoot'; Ports = @{ login = 16901; char = 16122 } }"))
Check 'relative root is rejected' ($null -eq (Registry "@{ Root = 'test\rathena'; Ports = @{ login = 16901; char = 16122; map = 15122 } }"))
Check 'unparseable file is rejected without throwing' ($null -eq (Registry 'this is not a psd1 {'))
Check 'another non-Production root is rejected' ($null -eq (Registry "@{ Name = 'ghost-island-test'; Root = 'C:\another-test\rathena'; Ports = @{ login = 16901; char = 16122; map = 15122 } }"))
Check 'another unused port is rejected' ($null -eq (Registry "@{ Name = 'ghost-island-test'; Root = '$testRoot'; Ports = @{ login = 16901; char = 16122; map = 15123 } }"))
Check 'another registration name is rejected' ($null -eq (Registry "@{ Name = 'another'; Root = '$testRoot'; Ports = @{ login = 16901; char = 16122; map = 15122 } }"))
Check 'registered-root child is rejected' ($null -eq (Registry "@{ Name = 'ghost-island-test'; Root = '$testRoot\child'; Ports = @{ login = 16901; char = 16122; map = 15122 } }"))

$prod = @((Server 1 'login-server.exe' $canonicalRoot @(6901)), (Server 2 'char-server.exe' $canonicalRoot @(6122)), (Server 3 'map-server.exe' $canonicalRoot @(5122)))
$test = @((Server 11 'login-server.exe' $testRoot @(16901)), (Server 12 'char-server.exe' $testRoot @(16122)), (Server 13 'map-server.exe' $testRoot @(15122)))
function Decide($servers, $registry) { Get-RAthenaProcessDecision -Servers $servers -CanonicalRoot $canonicalRoot -CanonicalPorts $canonicalPorts -ServerNames $serverNames -RegisteredTestRuntime $registry }
function Violations($servers, $registry) { @(Get-RAthenaRuntimeViolations -Servers $servers -Listeners @() -CanonicalRoot $canonicalRoot -RetiredPorts $retiredPorts -ServerNames $serverNames -RegisteredTestRuntime $registry) }

$d = Decide ($prod + $test) $valid
Check 'registered test runtime beside Production: nothing unauthorized' (@($d.unauthorized).Count -eq 0)
Check 'Production survivors unchanged' ((@($d.survivors) | Sort-Object) -join ',' -eq '1,2,3')
Check 'test runtime pids reported' ((@($d.testRuntime) | Sort-Object) -join ',' -eq '11,12,13')

$d = Decide ($prod + $test) $null
Check 'without registration the test runtime is unauthorized as before' (@($d.unauthorized | Where-Object { $_.reason -eq 'NON_CANONICAL_RUNTIME_PATH' }).Count -eq 3)

$wrongPort = $prod + @((Server 21 'map-server.exe' $testRoot @(5122)))
$d = Decide $wrongPort $valid
Check 'test-root server holding a Production port is unauthorized' ([bool](@($d.unauthorized) | Where-Object { $_.pid -eq 21 }))
$extraPort = $prod + @((Server 22 'map-server.exe' $testRoot @(15122, 16900)))
Check 'test-root server with an extra port is unauthorized' ([bool](@((Decide $extraPort $valid).unauthorized) | Where-Object { $_.pid -eq 22 }))

$second = $prod + $test + @((Server 14 'map-server.exe' $testRoot @()))
$d = Decide $second $valid
Check 'second test map is unauthorized, port holder stays exempt' ([bool](@($d.unauthorized) | Where-Object { $_.pid -eq 14 }) -and (@($d.testRuntime) -contains 13))

$starting = $prod + @((Server 31 'map-server.exe' $testRoot @()))
Check 'starting test server without a port is exempt' ((@((Decide $starting $valid).unauthorized)).Count -eq 0)

$elsewhere = $prod + @((Server 41 'map-server.exe' 'C:\elsewhere\rathena' @(15122)))
Check 'registered port from another root is unauthorized' ([bool](@((Decide $elsewhere $valid).unauthorized) | Where-Object { $_.pid -eq 41 }))

$prefix = $prod + @((Server 42 'map-server.exe' 'C:\test-server\rathena-evil' @(15122)))
Check 'sibling folder with the same prefix is unauthorized' ([bool](@((Decide $prefix $valid).unauthorized) | Where-Object { $_.pid -eq 42 }))
Check 'binary in a child directory is unauthorized' ([bool](@((Decide ($prod + @((Server 43 'map-server.exe' "$testRoot\child" @(15122)))) $valid).unauthorized) | Where-Object { $_.pid -eq 43 }))
Check 'binary path traversal alias is unauthorized' (-not (Test-RegisteredTestRuntimeServer -Server ([pscustomobject]@{name='map-server.exe';path="$testRoot\child\..\map-server.exe";ports=@(15122)}) -Registry $valid))
Check 'case-insensitive exact Windows binary path is accepted' (Test-RegisteredTestRuntimeServer -Server ([pscustomobject]@{name='map-server.exe';path=(Join-Path $testRoot 'map-server.exe').ToUpper();ports=@(15122)}) -Registry $valid)

Check 'guard: Production plus registered test runtime has no violations' ((Violations ($prod + $test) $valid).Count -eq 0)
Check 'guard: without registration the test runtime is a violation' ((Violations ($prod + $test) $null).Count -gt 0)
Check 'guard: second test map is a violation' ((Violations $second $valid).Count -gt 0)
Check 'guard: second Production map is still a violation' ((Violations ($prod + $test + @((Server 5 'map-server.exe' $canonicalRoot @()))) $valid).Count -gt 0)

$sentinel = [IO.File]::ReadAllText((Join-Path $repoRoot 'ops\ro-stack\runtime-sentinel.ps1'))
$guard = [IO.File]::ReadAllText((Join-Path $repoRoot 'ops\ro-stack\runtime-guard.ps1'))
Check 'sentinel passes the registration to both decisions' (([regex]::Matches($sentinel, '-RegisteredTestRuntime \$registeredTestRuntime')).Count -eq 2)
Check 'sentinel counts only Production servers' ($sentinel.Contains('$loginCount = Count-Name $productionLive'))
Check 'guard passes the registration' ($guard.Contains('-RegisteredTestRuntime $registeredTestRuntime'))
$repoRegistry = Read-RegisteredTestRuntime -Path (Join-Path $repoRoot 'ops\ro-stack\registered-test-runtime.psd1') -CanonicalRoot 'C:\Users\Administrator\ghost-island-production\ro-stack\.local\ro-stack\rathena' -ForbiddenPorts $forbidden
$testConfig = Import-PowerShellDataFile (Join-Path $repoRoot 'ops\test-server\test-server.config.psd1')
Check 'repository registration is valid' ($null -ne $repoRegistry)
Check 'registration matches the test server tooling' ($repoRegistry.root -eq (Join-Path $testConfig.Root 'rathena') -and $repoRegistry.ports.login -eq $testConfig.LoginPort -and $repoRegistry.ports.char -eq $testConfig.CharacterPort -and $repoRegistry.ports.map -eq $testConfig.MapPort)

Remove-Item -LiteralPath $tmp -Recurse -Force
$failed = @($results | Where-Object { -not $_.ok }).Count
Write-Output ("REGISTERED_TEST_RUNTIME checks={0} failed={1}" -f $results.Count, $failed)
if ($failed) { exit 1 }

