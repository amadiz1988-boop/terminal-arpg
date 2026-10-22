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
  $script:stopped=@();$script:swapped=$false;$script:swapOnAudit=$false;$script:launchCount=0;$script:rejectPid=0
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
  if($script:swapped -or $ProcessId -eq $script:rejectPid){throw 'RUNTIME_PROCESS_GENERATION_CHANGED'}
  $lease=[pscustomobject]@{Id=$ProcessId;HasExited=$false}
  $lease|Add-Member ScriptMethod Terminate {$script:stopped += $this.Id}
  $lease|Add-Member ScriptMethod WaitForExit {param($Milliseconds) return $true}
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
  Case 'F2-other-stop-boundaries' {
    Reset-Fixture
    Load-Functions 'ro-stack.ps1' @('Stop-CanonicalPortHolders')
    $config=@{MapPort=5122;CharacterPort=6122;LoginPort=6901}
    function Get-CanonicalPortHolder {param($Port,$FileName) [pscustomobject]@{ok=$true;pid=@{5122=103;6122=102;6901=101}[$Port];name=$FileName;port=$Port;path=(Join-Path $canonicalRoot $FileName);creation_ticks=$started.Ticks}}
    $script:swapped=$true;$denied=$false
    try{Stop-CanonicalPortHolders}catch{$denied=$_.Exception.Message -match 'GENERATION_CHANGED'}
    Require ($denied -and $script:stopped.Count -eq 0) 'STATELESS_REUSED_PID_STOPPED'
    $script:swapped=$false;$script:rejectPid=102;$denied=$false
    try{Stop-CanonicalPortHolders}catch{$denied=$_.Exception.Message -match 'GENERATION_CHANGED'}
    Require ($denied -and $script:stopped.Count -eq 0) 'STATELESS_STOPPED_BEFORE_ALL_GENERATIONS_BOUND'
    $script:swapped=$true
    $source=[IO.File]::ReadAllText((Join-Path $ops 'native-runtime-adapter.ps1'))
    $begin=$source.IndexOf("if (`$Action -eq 'retire-known-buggy-map')")
    $end=$source.IndexOf("if (`$Action -eq 'stop-remaining')")
    $retire=[scriptblock]::Create($source.Substring($begin,$end-$begin))
    $Action='retire-known-buggy-map';$native=$canonicalRoot;$TargetPid=103;$ExpectedStartUtc=$started.ToString('o');$ExpectedSha256='A'*64
    function Get-FileHash {param($LiteralPath,$Algorithm) [pscustomobject]@{Hash=('A'*64)}}
    $denied=$false
    $retireError=''
    try{. $retire}catch{$retireError=$_.Exception.Message;$denied=$retireError -match 'GENERATION_CHANGED'}
    Require ($denied -and $script:stopped.Count -eq 0) ('RETIRE_REUSED_PID_STOPPED '+$retireError)
  }
  Case 'F3-adapter-coexistence' {
    Reset-Fixture;$script:servers+=Row 7001 'map-server.exe' (Join-Path $foreignRoot 'map-server.exe')
    $script:listeners+=@([pscustomobject]@{LocalPort=8788;OwningProcess=201},[pscustomobject]@{LocalPort=3307;OwningProcess=202})
    Load-Functions 'native-runtime-adapter.ps1' @('Get-Snapshot','Get-NativeProcesses')
    $native=$canonicalRoot;$runtime=Join-Path $FixtureRoot 'runtime'
    $s=Get-Snapshot
    Require ($s.pass -and $s.counts.map -eq 1) 'FOREIGN_COUNTS_AS_PRODUCTION'
  }
  Case 'F3-adapter-start-and-stop-remaining' {
    $source=[IO.File]::ReadAllText((Join-Path $ops 'native-runtime-adapter.ps1'))
    $begin=$source.IndexOf("if (`$Action -eq 'stop-remaining')")
    $end=$source.IndexOf('# Existing Production procedure')
    $preflight=[scriptblock]::Create($source.Substring($begin,$end-$begin))
    $postflight=[scriptblock]::Create($source.Substring($source.LastIndexOf("if (`$Action -eq 'stop') {")))
    $native=$canonicalRoot;$runtime=Join-Path $FixtureRoot 'adapter-runtime'
    $foreign=Row 7001 'map-server.exe' (Join-Path $foreignRoot 'map-server.exe')
    function Read-GovernanceJson { param($Path) [pscustomobject]@{processes=@([pscustomobject]@{name='login';id=101;path=(Join-Path $native 'login-server.exe')},[pscustomobject]@{name='char';id=102;path=(Join-Path $native 'char-server.exe')})} }
    function Invoke-BoundedLauncher {param($Launcher,$LauncherAction,$LogRoot) $script:launchCount++;$script:servers=@($foreign);$script:listeners=@();[pscustomobject]@{exit_code=0}}
    Reset-Fixture
    $script:servers=@($foreign)
    $script:listeners=@([pscustomobject]@{LocalPort=8788;OwningProcess=201},[pscustomobject]@{LocalPort=3307;OwningProcess=202})
    $Action='start'
    . $preflight
    Require ($script:launchCount -eq 0) 'PREFLIGHT_MUTATED_RUNTIME'
    Reset-Fixture;$script:servers=@($script:servers|Where-Object name -ne 'map-server.exe')+$foreign
    $script:listeners=@($script:listeners|Where-Object LocalPort -ne 5122)
    $Action='stop-remaining'
    . $preflight
    Require ($Action -eq 'stop' -and $script:launchCount -eq 0) 'STOP_REMAINING_PREFLIGHT_FAILED'
    $null=Invoke-BoundedLauncher '' $Action ''
    . $postflight
    Require ($script:launchCount -eq 1 -and $script:servers[0].pid -eq 7001) 'FOREIGN_POSTSTOP_BLOCKED'
    Reset-Fixture;$script:servers=@($script:servers|Where-Object name -ne 'map-server.exe')+(Row 7001 'map-server.exe' '')
    $script:listeners=@($script:listeners|Where-Object LocalPort -ne 5122)
    $Action='stop-remaining';$denied=$false
    try{. $preflight}catch{$denied=$true}
    Require ($denied -and $script:launchCount -eq 0) 'UNKNOWN_PATH_CHECKED_AFTER_STOP'
  }
  Case 'F3-service-status-coexistence' {
    Reset-Fixture;$script:servers+=Row 7001 'map-server.exe' (Join-Path $foreignRoot 'map-server.exe')
    Load-Functions 'deploy/service-status.ps1' @('Get-One')
    Require (@(Get-One 'map-server.exe').Count -eq 1) 'STATUS_COUNTS_FOREIGN_MAP'
    $script:servers+=Row 7002 'map-server.exe' '';$denied=$false
    try{$null=Get-One 'map-server.exe'}catch{$denied=$_.Exception.Message -eq 'RUNTIME_PATH_UNKNOWN'}
    Require $denied 'STATUS_ACCEPTS_UNKNOWN_PATH'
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
    $script:tcpFail=$true;$denied=$false
    try{$null=Invoke-SentinelTick}catch{$denied=$true}
    Require $denied 'SENTINEL_PROVIDER_FAILURE_ACCEPTED'
    $script:tcpFail=$false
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
  Case 'F8-stop-preflights-every-entry' {
    Load-Functions 'ro-stack.ps1' @('Stop-TrackedProcesses')
    $runtimeRoot=Join-Path $FixtureRoot 'tracked-stack';$rathenaRoot=Join-Path $runtimeRoot 'rathena'
    [IO.Directory]::CreateDirectory($rathenaRoot)|Out-Null
    $mapPath=Join-Path $rathenaRoot 'map-server.exe';[IO.File]::WriteAllText($mapPath,'fixture')
    $statePath=Join-Path $runtimeRoot 'state.json'
    @{startedAt=0;processes=@(@{name='map';id=103;path=$mapPath},@{name='char';id=7001;path=(Join-Path $foreignRoot 'char-server.exe')})}|ConvertTo-Json -Depth 4|Set-Content -LiteralPath $statePath
    function Get-Process {param($Id,$ErrorAction) [pscustomobject]@{Id=$Id;ProcessName='map-server';Path=$mapPath;StartTime=$started}}
    $denied=$false
    try{Stop-TrackedProcesses}catch{$denied=$_.Exception.Message -eq 'TRACKED_RUNTIME_PATH_INVALID'}
    Require $denied 'MALFORMED_SIBLING_CHECKED_AFTER_FIRST_STOP'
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
