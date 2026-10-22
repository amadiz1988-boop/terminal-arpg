[CmdletBinding()]
param([string]$FixtureRoot = (Join-Path $env:TEMP ('runtime-fix1-' + [guid]::NewGuid().ToString('N'))))
$ErrorActionPreference = 'Stop'
$ops = Split-Path $PSScriptRoot -Parent
. (Join-Path $ops 'runtime-sentinel.lib.ps1')
$results = @()
function Case([string]$Finding, [scriptblock]$Body) {
  try { & $Body; $script:results += "$Finding PASS" } catch { $script:results += "$Finding FAIL $($_.Exception.Message)" }
}
function Require([bool]$Value, [string]$Message) { if (-not $Value) { throw $Message } }
function Load-Functions([string]$File, [string[]]$Names) {
  $tokens=$null; $errors=$null
  $ast=[Management.Automation.Language.Parser]::ParseFile((Join-Path $ops $File),[ref]$tokens,[ref]$errors)
  if ($errors.Count) { throw 'PARSE_ERROR' }
  foreach ($node in $ast.FindAll({param($n) $n -is [Management.Automation.Language.FunctionDefinitionAst]},$true)) {
    if ($node.Name -in $Names) { . ([scriptblock]::Create('function script:' + $node.Name + $node.Extent.Text.Substring(('function '+$node.Name).Length))) }
  }
}
$projectRoot=$FixtureRoot
$canonicalRoot=Join-Path $FixtureRoot 'rathena'
$foreignRoot=Join-Path $FixtureRoot 'foreign'
$canonicalPorts=@{login=6901;char=6122;map=5122}
$serverNames=@('login-server.exe','char-server.exe','map-server.exe')
$retiredPorts=@(6124)
$unauthorizedToken='UNAUTHORIZED_RATHENA_RUNTIME'
$Mode='Enforce'; $DryRun=$false
[IO.Directory]::CreateDirectory($canonicalRoot)|Out-Null
[IO.Directory]::CreateDirectory($foreignRoot)|Out-Null
foreach($name in $serverNames){[IO.File]::WriteAllText((Join-Path $canonicalRoot $name),'fixture');[IO.File]::WriteAllText((Join-Path $foreignRoot $name),'foreign')}
$started=[datetime]::UtcNow.AddMinutes(-1)
function Row([int]$Id,[string]$Name,[string]$Path,[int[]]$Ports=@()) {
  [pscustomobject]@{pid=$Id;ppid=0;name=$Name;path=$Path;start=$started.ToString('o');ports=$Ports;command='fixture';ProcessId=$Id;ExecutablePath=$Path;CreationDate=$started}
}
# Row uses case-insensitive PS property names; pid/ProcessId and path/ExecutablePath are distinct.
function Reset-Fixture {
  $script:servers=@((Row 101 'login-server.exe' (Join-Path $canonicalRoot 'login-server.exe') @(6901)),(Row 102 'char-server.exe' (Join-Path $canonicalRoot 'char-server.exe') @(6122)),(Row 103 'map-server.exe' (Join-Path $canonicalRoot 'map-server.exe') @(5122)))
  $script:listeners=@([pscustomobject]@{LocalPort=6901;OwningProcess=101},[pscustomobject]@{LocalPort=6122;OwningProcess=102},[pscustomobject]@{LocalPort=5122;OwningProcess=103})
  $script:stopped=@();$script:swapped=$false;$script:swapOnAudit=$false;$script:launchCount=0
}
# Deny real OS mutation. Every executable file above is inert text.
function Stop-Process { param($Id) $script:stopped += [int]$Id }
function Start-Process { throw 'REAL_START_FORBIDDEN' }
function Get-LiveServers { $script:servers }
function Get-CanonicalPids { @() }
function Get-ParentChain { @() }
function Write-Audit { param($entry) if($entry.action -eq 'TERMINATE' -and $script:swapOnAudit){$script:swapped=$true} }
function Open-RuntimeProcess {
  param([int]$ProcessId,[string]$ExpectedPath,[long]$ExpectedCreationTicks)
  if($script:swapped){throw 'RUNTIME_PROCESS_GENERATION_CHANGED'}
  $lease=[pscustomobject]@{Id=$ProcessId;HasExited=$false}
  $lease|Add-Member ScriptMethod Terminate {$script:stopped += $this.Id}
  $lease|Add-Member ScriptMethod Dispose {}
  return $lease
}
function Get-CimInstance {
  [CmdletBinding()]param($ClassName,$Filter)
  if($script:providerFail){Write-Error 'FIXTURE_CIM_UNAVAILABLE';return}
  if($ClassName -ne 'Win32_Process'){return}
  if($Filter -match "Name='([^']+)'"){return @($script:servers|Where-Object name -eq $Matches[1])}
  $script:servers
}
function Get-NetTCPConnection {
  [CmdletBinding()]param($State,$LocalPort)
  if($script:tcpFail){Write-Error 'FIXTURE_TCP_UNAVAILABLE';return}
  @($script:listeners|Where-Object {-not $LocalPort -or $_.LocalPort -eq $LocalPort})
}
function Get-RuntimeProcessExitEvents { @() }
function Invoke-RuntimeIncidentTick {}
function Invoke-MapProcDumpTick {}
function Get-ScheduledTask { param($TaskName,$ErrorAction) $null }
Load-Functions 'runtime-sentinel.ps1' @('Invoke-SentinelTick')
try {
  Case 'F1-ordinal-physical' {
    $other=Join-Path $FixtureRoot ('rathe'+[char]0xAD+'na')
    [IO.Directory]::CreateDirectory($other)|Out-Null
    $path=Join-Path $other 'map-server.exe';[IO.File]::WriteAllText($path,'other')
    Require (-not (Test-RuntimeExeCanonical $path $canonicalRoot 'map-server.exe')) 'DISTINCT_UNICODE_FILE_ACCEPTED'
  }
  Case 'F2-generation-at-stop' {
    Reset-Fixture;$script:servers+=Row 106 'map-server.exe' (Join-Path $canonicalRoot 'map-server.exe')
    $script:swapOnAudit=$true
    $code=Invoke-SentinelTick
    Require ($script:stopped.Count -eq 0 -and $code -ne 0) 'REUSED_PID_STOPPED'
  }
  Case 'F3-adapter-coexistence' {
    Reset-Fixture;$script:servers+=Row 7001 'map-server.exe' (Join-Path $foreignRoot 'map-server.exe')
    $script:listeners+=@([pscustomobject]@{LocalPort=8788;OwningProcess=201},[pscustomobject]@{LocalPort=3307;OwningProcess=202})
    Load-Functions 'native-runtime-adapter.ps1' @('Get-Snapshot','Get-NativeProcesses')
    $native=$canonicalRoot;$runtime=Join-Path $FixtureRoot 'runtime'
    $s=Get-Snapshot
    Require ($s.pass -and $s.counts.map -eq 1) 'FOREIGN_COUNTS_AS_PRODUCTION'
  }
  Case 'F4-retired-listener' {
    Reset-Fixture;$script:listeners += [pscustomobject]@{LocalPort=6124;OwningProcess=7001}
    Require ((Invoke-SentinelTick) -eq 0) 'RETIRED_LISTENER_BLOCKED'
  }
  Case 'F5-unknown-path' {
    Reset-Fixture;$script:servers+=Row 106 'map-server.exe' ''
    $v=@(Get-RAthenaRuntimeViolations $script:servers $script:listeners $canonicalRoot $retiredPorts $serverNames $canonicalPorts)
    Require ($v.Count -gt 0) 'UNKNOWN_PATH_ACCEPTED'
    Require ((Invoke-SentinelTick) -ne 0 -and $script:stopped.Count -eq 0) 'UNKNOWN_SENTINEL_ACCEPTED'
  }
  Case 'F6-foreign-production-port' {
    Reset-Fixture;$script:servers=@($script:servers|Where-Object pid -ne 103)+(Row 7001 'map-server.exe' (Join-Path $foreignRoot 'map-server.exe') @(5122))
    $script:listeners=@($script:listeners|Where-Object LocalPort -ne 5122)+[pscustomobject]@{LocalPort=5122;OwningProcess=7001}
    Require ((Invoke-SentinelTick) -ne 0 -and $script:stopped.Count -eq 0) 'FOREIGN_PORT_REPORTED_HEALTHY'
  }
  Case 'F7-inventory-provider-error' {
    Reset-Fixture
    Load-Functions 'runtime-guard.ps1' @('Get-ServersWithPorts')
    foreach($provider in @('CIM','TCP')) {
      $script:providerFail=$provider -eq 'CIM';$script:tcpFail=$provider -eq 'TCP';$denied=$false
      try { $null=Get-ServersWithPorts } catch {$denied=$true}
      Require $denied ('PROVIDER_FAILURE_ACCEPTED_'+$provider)
    }
    $script:providerFail=$false;$script:tcpFail=$false
  }
  Case 'F8-tracked-sibling-state' {
    $script:providerFail=$false;$script:tcpFail=$false
    Load-Functions 'ro-stack.ps1' @('Get-TrackedProcess')
    $runtimeRoot=Join-Path $FixtureRoot 'stack';$rathenaRoot=Join-Path $runtimeRoot 'rathena'
    $path=Join-Path ($runtimeRoot+'-iso') 'rathena\map-server.exe'
    [IO.Directory]::CreateDirectory((Split-Path $path))|Out-Null;[IO.File]::WriteAllText($path,'foreign')
    function Get-Process { param($Id,$ErrorAction) [pscustomobject]@{Id=$Id;ProcessName='map-server';Path=$path;StartTime=$started} }
    Require ($null -eq (Get-TrackedProcess ([pscustomobject]@{name='map';id=7001;path=$path}) 0)) 'SIBLING_STATE_AUTHORIZED'
  }
  Case 'F9-aliases-and-UNC' {
    $path=Join-Path $canonicalRoot 'map-server.exe'
    Require (Test-RuntimeExeCanonical ('\\?\'+$path) $canonicalRoot 'map-server.exe') 'EXTENDED_ALIAS_REJECTED'
    $junction=Join-Path $FixtureRoot 'junction'
    New-Item -ItemType Junction -Path $junction -Target $canonicalRoot|Out-Null
    Require (Test-RuntimeExeCanonical (Join-Path $junction 'map-server.exe') $canonicalRoot 'map-server.exe') 'JUNCTION_ALIAS_REJECTED'
    $symlink=Join-Path $FixtureRoot 'linked.exe'
    New-Item -ItemType SymbolicLink -Path $symlink -Target $path|Out-Null
    Require (Test-RuntimeExeCanonical $symlink $canonicalRoot 'map-server.exe') 'SYMLINK_ALIAS_REJECTED'
    Require (-not (Test-RuntimeExeCanonical '\\unavailable.invalid\share\map-server.exe' '\\unavailable.invalid\share' 'map-server.exe')) 'UNC_ACCEPTED'
  }
} finally {
  # Remove reparse points themselves before recursive cleanup; never traverse targets.
  foreach($link in @('junction','linked.exe')){$p=Join-Path $FixtureRoot $link;if([IO.Directory]::Exists($p)){[IO.Directory]::Delete($p)}elseif([IO.File]::Exists($p)){[IO.File]::Delete($p)}}
  if([IO.Directory]::Exists($FixtureRoot)){[IO.Directory]::Delete($FixtureRoot,$true)}
}
$results|Write-Output
if(@($results|Where-Object {$_ -match ' FAIL '}).Count){exit 1}
