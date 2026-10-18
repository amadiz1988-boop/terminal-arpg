# G8L-211 I-41 ro-stack test hook. TEST ONLY: never deployed, never referenced by ro-stack.ps1.
# The harness copies ro-stack.ps1 into a fixture project and inserts ONE line before the final action switch that dot-sources
# this file (when RO_TEST_HOOK is set). It replaces everything that would touch the machine (processes, services, ports, git,
# MSBuild, the MariaDB client, host facts) with recorders, so the real ro-stack.ps1 code paths run without any runtime.
# Every effect is appended to <hookdir>\events.jsonl; fake processes live in <hookdir>\procs.jsonl (one JSON object per line).
$script:HookDir=$env:RO_TEST_HOOK_DIR
$script:Scn=Get-Content -LiteralPath (Join-Path $script:HookDir 'scenario.json') -Raw | ConvertFrom-Json
$script:EventsFile=Join-Path $script:HookDir 'events.jsonl'
$script:ProcsFile=Join-Path $script:HookDir 'procs.jsonl'
$script:LockTestPathUsed=$false

function Add-HookEvent {
  param([string]$Kind,[hashtable]$Data=@{})
  $d=[ordered]@{kind=$Kind;ps_pid=$PID}
  foreach($k in $Data.Keys){$d[$k]=$Data[$k]}
  [IO.File]::AppendAllText($script:EventsFile,((ConvertTo-Json -InputObject $d -Compress -Depth 6)+"`n"),[Text.UTF8Encoding]::new($false))
}
function Read-HookProcs {
  # One JSON object per line: Windows PowerShell 5.1 mangles nested single-element arrays in ConvertTo-Json.
  if(-not [IO.File]::Exists($script:ProcsFile)){return @()}
  $out=@()
  foreach($line in [IO.File]::ReadAllLines($script:ProcsFile)){if($line.Trim()){$out+=ConvertFrom-Json -InputObject $line}}
  return $out
}
function Write-HookProcs {
  param($List)
  $lines=@();foreach($p in @($List)){$lines+=ConvertTo-Json -InputObject $p -Compress -Depth 4}
  [IO.File]::WriteAllText($script:ProcsFile,(($lines -join "`n")+"`n"),[Text.UTF8Encoding]::new($false))
}
function Get-HookProc {
  param([int]$Id)
  foreach($p in (Read-HookProcs)){if([int]$p.id -eq $Id){return $p}}
  return $null
}
function Set-HookProcDead {
  param([int]$Id)
  $list=@(Read-HookProcs)
  foreach($p in $list){if([int]$p.id -eq $Id){$p.alive=$false}}
  Write-HookProcs $list
}
function New-HookProcessObject {
  param($Rec)
  $o=[pscustomobject]@{Id=[int]$Rec.id;ProcessName=[string]$Rec.name;StartTime=([DateTimeOffset]::FromUnixTimeMilliseconds([long]$Rec.start_ms)).LocalDateTime;HasExited=(-not [bool]$Rec.alive);ExitCode=$null;Path=[string]$Rec.path}
  $o|Add-Member -MemberType ScriptMethod -Name Refresh -Value {$r=Get-HookProc $this.Id;$this.HasExited=(-not ($r -and [bool]$r.alive))}
  $o|Add-Member -MemberType ScriptMethod -Name Kill -Value {
    $stateText=$null;$sp=Join-Path (Split-Path -Parent $script:HookDir) '.local\ro-stack\state.json'
    if([IO.File]::Exists($sp)){$stateText=[IO.File]::ReadAllText($sp)}
    Add-HookEvent 'kill' @{pid=$this.Id;state=$stateText}
    Set-HookProcDead $this.Id;$this.HasExited=$true}
  return $o
}

# ---- identity inputs (fixture facts instead of the machine)
function New-HookHostFacts {
  param($S)
  $root=[bool]$S.root;$rr=[bool]$S.rathena_root;$task=[bool]$S.task
  $state=[string]$S.marker_state
  $marker=$null
  if($state -eq 'OK'){$marker=$S.marker}
  $qe=@();if($S.query_errors){$qe=@($S.query_errors)}
  $warn=@();foreach($q in $qe){$warn+=('HOST_FACT_QUERY_ERROR:'+$q)}
  $prod=($root -or $rr -or $task -or $state -ne 'ABSENT')
  $lost=(($root -or $rr -or $task) -and $state -ne 'OK')
  if($lost){$warn+=('PRODUCTION_MARKER_'+$state)}
  return [pscustomobject]@{root=$root;rathena_root=$rr;task=$task;marker_state=$state;marker=$marker;marker_retries=0;marker_error=$null;query_errors=$qe;warnings=$warn;production_host=$prod;marker_lost=$lost}
}
if($script:Scn.host_facts){
  $script:HookFacts=New-HookHostFacts $script:Scn.host_facts
  function Get-ProductionHostFacts {param($Anchors);Add-HookEvent 'host_facts';return $script:HookFacts}
}
if($script:Scn.production_root){
  $script:HookAnchors=Get-SlotAnchors
  $script:HookAnchors.ProductionRoot=[string]$script:Scn.production_root
  $script:HookAnchors.ProductionRathenaRoot=(Join-Path ([string]$script:Scn.production_root) '.local\ro-stack\rathena')
  function Get-SlotAnchors {return $script:HookAnchors}
}

# ---- machine effects
function Get-Service {
  [CmdletBinding()] param([string]$Name)
  Add-HookEvent 'get_service' @{name=$Name}
  if($Name -cne [string]$script:Scn.service_name){throw ('HOOK_UNEXPECTED_SERVICE:'+$Name)}
  return [pscustomobject]@{Name=$Name;Status='Running'}
}
function Start-Service {[CmdletBinding()] param([string]$Name);Add-HookEvent 'start_service' @{name=$Name}}
function Stop-Service {[CmdletBinding()] param([string]$Name);Add-HookEvent 'stop_service' @{name=$Name}}
function Get-NetTCPConnection {[CmdletBinding()] param($State,$LocalPort);return @()}
function Start-Sleep {
  [CmdletBinding()] param([int]$Seconds,[int]$Milliseconds)
  # Whole-second stack delays are skipped; millisecond polls stay real.
  if($Milliseconds){Microsoft.PowerShell.Utility\Start-Sleep -Milliseconds $Milliseconds}
}
function Get-Date {
  [CmdletBinding()] param([string]$Format)
  if($Format -ceq 'yyyyMMdd-HHmmss'){
    $cf=Join-Path $script:HookDir 'stamp.counter';$n=0
    if([IO.File]::Exists($cf)){$n=[int][IO.File]::ReadAllText($cf)}
    $n++;[IO.File]::WriteAllText($cf,[string]$n)
    return ('20260101-{0:D6}' -f $n)
  }
  if($Format){return Microsoft.PowerShell.Utility\Get-Date -Format $Format}
  return Microsoft.PowerShell.Utility\Get-Date
}
function Test-Path {
  [CmdletBinding()] param([Parameter(Position=0)][string[]]$Path,[string[]]$LiteralPath,[string]$PathType)
  $p=@(if($LiteralPath){$LiteralPath}else{$Path})
  if($script:Scn.lock_testpath_true_once -and -not $script:LockTestPathUsed -and $p -and ([string]$p[0] -ieq $lockPath)){
    $script:LockTestPathUsed=$true;Add-HookEvent 'testpath_lock_forced';return $true
  }
  if($PathType){return Microsoft.PowerShell.Management\Test-Path -LiteralPath $p -PathType $PathType}
  return Microsoft.PowerShell.Management\Test-Path -LiteralPath $p
}
function Set-Content {
  [CmdletBinding()] param([string]$LiteralPath,[string]$Path,[string]$Encoding,[Parameter(ValueFromPipeline=$true)]$Value)
  begin{$items=@()}
  process{$items+=$Value}
  end{
    $target=if($LiteralPath){$LiteralPath}else{$Path}
    if($script:Scn.set_content_fail -and $target -ieq $lockPath){Add-HookEvent 'set_content_failed' @{path=$target};throw [IO.IOException]::new('fixture sharing violation')}
    Microsoft.PowerShell.Management\Set-Content -LiteralPath $target -Value $items -Encoding $(if($Encoding){$Encoding}else{'UTF8'})
  }
}
function Get-Process {
  [CmdletBinding()] param([int[]]$Id,[string[]]$Name)
  if($Id){
    foreach($i in $Id){
      $r=Get-HookProc $i
      if($r){if([bool]$r.alive){New-HookProcessObject $r}}
      else{Microsoft.PowerShell.Management\Get-Process -Id $i -ErrorAction $ErrorActionPreference}
    }
    return
  }
  Microsoft.PowerShell.Management\Get-Process -Name $Name -ErrorAction $ErrorActionPreference
}
function Get-CimInstance {
  [CmdletBinding()] param([string]$ClassName,[string]$Filter)
  if($Filter -match 'ProcessId=(\d+)'){
    $r=Get-HookProc ([int]$Matches[1])
    if($r){return [pscustomobject]@{ProcessId=[int]$r.id;Name=[IO.Path]::GetFileName([string]$r.path);ExecutablePath=[string]$r.path;CreationDate=([DateTimeOffset]::FromUnixTimeMilliseconds([long]$r.start_ms)).LocalDateTime}}
  }
  throw 'HOOK_UNEXPECTED_CIM_QUERY'
}
function Stop-Process {
  [CmdletBinding()] param([int[]]$Id,[switch]$Force)
  foreach($i in $Id){
    $r=Get-HookProc $i
    if(-not $r){throw ('HOOK_REFUSES_REAL_STOP:'+$i)}
    Add-HookEvent 'stop_process' @{id=$i;force=[bool]$Force;name=[string]$r.name}
    Set-HookProcDead $i
  }
}

function Get-HookMapLines {
  # What a healthy map prints: the item_db import lines the guard reads, then the readiness lines ro-stack waits for.
  $lines=@()
  if($script:Scn.map_mode -ceq 'good' -or $script:Scn.map_mode -ceq 'errors'){
    # A script under test that has not loaded the guard libraries (the pre-change script) still gets a realistic map log.
    if(Get-Command Get-MapItemDbChain -ErrorAction SilentlyContinue){$chain=Get-MapItemDbChain -RathenaRoot $rathenaRoot}
    else{$chain=& {. (Join-Path $scriptRoot 'itemdb-guard.lib.ps1');Get-MapItemDbChain -RathenaRoot $rathenaRoot}}
    foreach($f in $chain.files){if($f.has_body){$lines+=("[Status]: Done reading '"+$f.static+"' entries in '"+$f.rel+"'")}}
    if($script:Scn.native_mode_required -eq 2){$lines+=("[Status]: ITEMDB_HEALTH mode=2 ok=1 size="+$chain.expected_size+" skipped=0 errors=0 clear=0 required_ok=1 elapsed_ms=1")}
    else{$lines+="[Status]: Loading '1' entries in 'db/re/item_noequip.txt'"}
  }
  $lines+="Server is 'ready' and listening";$lines+='Successfully logged on to Char Server'
  return $lines
}
function Start-Process {
  [CmdletBinding()]
  param([string]$FilePath,[object]$ArgumentList,[string]$WorkingDirectory,[string]$WindowStyle,[string]$RedirectStandardOutput,[string]$RedirectStandardError,[switch]$Wait,[switch]$PassThru)
  $leaf=[IO.Path]::GetFileName($FilePath)
  if($leaf -ieq 'powershell.exe'){
    $a=@($ArgumentList);$ix=[Array]::IndexOf($a,'-TargetPid');$target=[int]$a[$ix+1]
    $r=Get-HookProc $target
    Add-HookEvent 'graceful' @{target_pid=$target;name=$(if($r){[string]$r.name}else{$null})}
    if($r){Set-HookProcDead $target}
    return [pscustomobject]@{ExitCode=0;Id=0}
  }
  if($leaf -notin @('login-server.exe','char-server.exe','map-server.exe')){Add-HookEvent 'unexpected_start_process' @{file=$FilePath};throw ('HOOK_UNEXPECTED_START_PROCESS:'+$FilePath)}
  $name=$leaf.Substring(0,$leaf.Length-'-server.exe'.Length)
  $lock=$null;if([IO.File]::Exists($lockPath)){$lock=[IO.File]::ReadAllText($lockPath)}
  $list=@(Read-HookProcs);$next=900001;foreach($p in $list){if([int]$p.id -ge $next){$next=[int]$p.id+1}}
  Add-HookEvent 'spawn' @{name=$name;file=$FilePath;workdir=$WorkingDirectory;lock=$lock;pid_assigned=$next;pa_enabled=$env:PERSISTENT_AGENT_ENABLED}
  $out=''
  $err=''
  switch($name){
    'login' {$out="The login-server is ready`n"}
    'char' {$out="The char-server is ready`nConnected to login-server`n"}
    'map' {
      $out=((Get-HookMapLines) -join "`n")+"`n"
      if($script:Scn.map_mode -ceq 'errors'){$err="Occurred in file 'db/re/item_db_usable.yml'`nOccurred in file 'db/re/item_db_equip.yml'`n"}
    }
  }
  if($name -eq 'map' -and [int]$script:Scn.map_log_delay_ms -gt 0){
    # A map that keeps loading item_db for a while: a real hidden helper (bounded by the delay) publishes the log later, so the
    # verdict wait inside the guarded launch really takes time while ro-stack's own clock keeps running.
    $later=$RedirectStandardOutput+'.later'
    [IO.File]::WriteAllText($later,$out,[Text.UTF8Encoding]::new($false))
    # Halfway through, the helper also copies state.json aside: what a concurrent `ro-stack stop` would see mid-verdict.
    $half=[int]([int]$script:Scn.map_log_delay_ms/2)
    $stateNow=Join-Path (Split-Path -Parent $script:HookDir) '.local\ro-stack\state.json'
    $stateMid=Join-Path $script:HookDir 'state-mid-verdict.json'
    $cmd="Start-Sleep -Milliseconds $half; [IO.File]::Copy('$stateNow','$stateMid',`$true); Start-Sleep -Milliseconds $half; [IO.File]::AppendAllText('$RedirectStandardOutput',[IO.File]::ReadAllText('$later'))"
    $null=Microsoft.PowerShell.Management\Start-Process -FilePath (Join-Path $env:SystemRoot 'System32\WindowsPowerShell\v1.0\powershell.exe') -ArgumentList @('-NoProfile','-NonInteractive','-Command',('"'+$cmd+'"')) -WindowStyle Hidden
    $out=''
  }
  [IO.File]::WriteAllText($RedirectStandardOutput,$out,[Text.UTF8Encoding]::new($false))
  [IO.File]::WriteAllText($RedirectStandardError,$err,[Text.UTF8Encoding]::new($false))
  $rec=[pscustomobject]@{id=$next;name=($name+'-server');path=$FilePath;start_ms=[DateTimeOffset]::UtcNow.ToUnixTimeMilliseconds();alive=$true}
  Write-HookProcs (@($list)+$rec)
  return (New-HookProcessObject $rec)
}
function Test-TcpPort {
  param([int]$Port,[int]$TimeoutMilliseconds=1000)
  if($Port -eq [int]$config.MariaDbPort){return $true}
  foreach($p in (Read-HookProcs)){
    if(-not [bool]$p.alive){continue}
    $want=switch([string]$p.name){'login-server'{[int]$config.LoginPort}'char-server'{[int]$config.CharacterPort}'map-server'{[int]$config.MapPort}default{0}}
    if($want -eq $Port){return $true}
  }
  return $false
}

# ---- setup effects
function git {
  Add-HookEvent 'git' @{args=@($args|ForEach-Object {[string]$_})}
  $global:LASTEXITCODE=0
  if($args -contains 'rev-parse'){return [string]$script:Scn.rathena_commit}
}
function Invoke-FakeMsBuild {
  Add-HookEvent 'msbuild' @{args=@($args|ForEach-Object {[string]$_})}
  # A real build replaces map-server.exe; the reinit audit must see the new hash at the end.
  if($script:Scn.msbuild_rewrites_exe){[IO.File]::WriteAllText((Join-Path $rathenaRoot 'map-server.exe'),'rebuilt by fixture msbuild')}
  $global:LASTEXITCODE=0
}
function Find-MSBuild {Add-HookEvent 'find_msbuild';return 'Invoke-FakeMsBuild'}
function Invoke-FakeMariaDb {
  Add-HookEvent 'sql' @{args=@($args|ForEach-Object {[string]$_})}
  $global:LASTEXITCODE=0
  if(([string]($args -join ' ')) -match 'information_schema\.tables'){return '70'}
}
function Find-MariaDbClient {Add-HookEvent 'find_mariadb_client';return 'Invoke-FakeMariaDb'}
if($script:Scn.setup_conf_throws){
  # An exception while the gate reads the expanded template conf must refuse (U0), never relax.
  function Get-SetupTemplateConf {param($Snapshot,[string]$TemplateRoot);throw 'fixture template conf failure'}
}
if($script:Scn.mutate_port_after_assert){
  function Checkout-PinnedRepository {
    param([string]$Url,[string]$Commit,[string]$Destination)
    Add-HookEvent 'checkout' @{destination=$Destination}
    $config.MariaDbPort=[int]$script:Scn.mutate_port_after_assert
  }
}
