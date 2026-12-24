# Dot-sourced by test-boot-tasks.ps1: GUID temp fixture and the mocked Windows boundaries (scheduler, CIM, TCP table, service, processes).
# Fixture variables are fx_*: dynamic scope would otherwise let locals of the scripts under test shadow them.
Add-Type -TypeDefinition @'
using System;
public static class MapTcpTable {
  public static Func<object[]> Reader;
  public static object[] Read() { return Reader(); }
}
public class BootTestTcpRow {
  public int OwningProcess; public string State; public int LocalPort; public int RemotePort; public string RemoteAddress;
}
public static class CharLifecycleNative {
  public static Func<int,bool> Reader;
  public static bool InAnyJob(int pid) { return Reader(pid); }
}
'@
$fx_root=Join-Path ([IO.Path]::GetTempPath()) ('g211-boot-'+[guid]::NewGuid().ToString('N'))
$fx_ops=Join-Path $fx_root 'ops\ro-stack'
$fx_runtime=Join-Path $fx_root '.local\ro-stack'
$fx_rathena=Join-Path $fx_runtime 'rathena'
$fx_logs=Join-Path $fx_runtime 'logs'
$fx_statePath=Join-Path $fx_runtime 'state.json'
$fx_runRoot=Join-Path $fx_root 'runs'
$results=[Collections.Generic.List[string]]::new()
$helperRuns=0
$mock=@{}
$fx_exe=@{login=(Join-Path $fx_rathena 'login-server.exe');char=(Join-Path $fx_rathena 'char-server.exe');map=(Join-Path $fx_rathena 'map-server.exe')}
$fx_portOf=@{login=59901;char=59902;map=59903;db=59904}
$fx_taskOf=@{login='GhostIslandRO-CanonicalLogin';char='GhostIslandRO-CanonicalChar';map='GhostIslandRO-CanonicalMap'}
$ownSession=[Diagnostics.Process]::GetCurrentProcess().SessionId
function Require([bool]$Condition,[string]$Message){if(-not $Condition){throw $Message}}
function Assert-Case([string]$Name,[scriptblock]$Check){
  if($Only -and $Name -notmatch $Only){return}
  $w=[Diagnostics.Stopwatch]::StartNew()
  try{& $Check}catch{throw ("CASE_FAILED {0}: {1}" -f $Name,$_.Exception.Message)}
  $results.Add($Name)
  if($env:BOOT_TEST_TIMES){Write-Host ("TIME {0} {1}" -f [int]$w.Elapsed.TotalSeconds,$Name)}
}
function Seq{($mock.seq -join ',')}
function Add-Seq([string]$Item){$mock.seq.Add($Item)}

# ---- fixture tree
foreach($d in @($fx_ops,$fx_rathena,$fx_logs,$fx_runRoot)){[IO.Directory]::CreateDirectory($d)|Out-Null}
foreach($f in @('restart-group.ps1','char-lifecycle.lib.ps1','restart-map.lib.ps1','boot-tasks.lib.ps1','login-launcher.ps1','char-launcher.ps1','map-launcher.ps1','register-boot-tasks.ps1','cutover-login-char-boot-tasks.ps1','ro-stack.ps1')){
  Copy-Item -LiteralPath (Join-Path $SourceDir $f) -Destination (Join-Path $fx_ops $f)
}
# New-MapConsoleProcess is supplied by test scope (test-map-console-mock.ps1 covers the real interop).
# The marker proves a launcher really dot-sourced the lib before reaching the wrapper.
[IO.File]::WriteAllText((Join-Path $fx_ops 'map-console.lib.ps1'),'function Test-MapConsoleLibLoaded {$true}')
[IO.File]::WriteAllText((Join-Path $fx_ops 'runtime-guard.ps1'),'exit 0')
[IO.File]::WriteAllText((Join-Path $fx_ops 'stack.config.psd1'),"@{LoginPort=$($fx_portOf.login);CharacterPort=$($fx_portOf.char);MapPort=$($fx_portOf.map);MariaDbPort=$($fx_portOf.db);MariaDbService='FixtureMariaDb';PersistentAgentEnabled=`$true}")
# The direct-signal path runs "<SystemRoot>\...\powershell.exe -File graceful-console-signal.ps1": a compiled stand-in keeps the real
# child-process call but not its two seconds per start. Same-session rule through BOOT_TEST_BLOCKED_PIDS.
[IO.File]::WriteAllText((Join-Path $fx_ops 'graceful-console-signal.ps1'),'# fixture: see the stand-in shell in test-boot-tasks.harness.ps1')
$fx_system=Join-Path $fx_root 'system'
$fx_shell=Join-Path $fx_system 'System32\WindowsPowerShell\v1.0\powershell.exe'
[IO.Directory]::CreateDirectory((Split-Path $fx_shell))|Out-Null
Add-Type -OutputAssembly $fx_shell -OutputType ConsoleApplication -TypeDefinition @'
using System;
using System.IO;
public static class BootTestShell {
  public static int Main(string[] a) {
    string pid = "", result = "", file = "", ticks = "0"; bool probe = false;
    for (int i = 0; i < a.Length; i++) {
      if (a[i] == "-TargetPid") pid = a[++i];
      else if (a[i] == "-ResultPath") result = a[++i];
      else if (a[i] == "-File") file = a[++i];
      else if (a[i] == "-ExpectedCreationTicks") ticks = a[++i];
      else if (a[i] == "-ProbeOnly") probe = true;
    }
    // Hook scripts stay real: only the signal helper is replaced.
    if (!file.EndsWith("graceful-console-signal.ps1")) {
      var quoted = new System.Text.StringBuilder();
      foreach (string x in a) quoted.Append('"').Append(x).Append("\" ");
      var si = new System.Diagnostics.ProcessStartInfo(Environment.GetEnvironmentVariable("SystemRoot") + @"\System32\WindowsPowerShell\v1.0\powershell.exe", quoted.ToString()) { UseShellExecute = false };
      using (var p = System.Diagnostics.Process.Start(si)) { p.WaitForExit(); return p.ExitCode; }
    }
    bool blocked = ("," + Environment.GetEnvironmentVariable("BOOT_TEST_BLOCKED_PIDS") + ",").Contains("," + pid + ",");
    string status = blocked ? "GRACEFUL_SIGNAL_FAILED" : probe ? "GRACEFUL_SIGNAL_PROBE_OK" : "GRACEFUL_SIGNAL_SENT";
    File.WriteAllText(result, "{\"status\":\"" + status + "\",\"pid\":" + pid + ",\"creation_ticks\":" + ticks + (blocked ? ",\"error\":\"SESSION\"" : "") + "}");
    if (!blocked) File.WriteAllText(Path.Combine(Path.GetDirectoryName(file), (probe ? "dprobe-" : "direct-") + pid + ".signal"), "x");
    return 0;
  }
}
'@
function Join-Path {
  param($Path,$ChildPath)
  if($ChildPath -eq 'System32\WindowsPowerShell\v1.0\powershell.exe'){return $fx_shell}
  Microsoft.PowerShell.Management\Join-Path -Path $Path -ChildPath $ChildPath
}
foreach($p in $fx_exe.Values){[IO.File]::WriteAllText($p,'fixture exe')}
$fx_decoyExe=Join-Path $fx_root 'other\char-server.exe'
[IO.Directory]::CreateDirectory((Split-Path $fx_decoyExe))|Out-Null
[IO.File]::WriteAllText($fx_decoyExe,'decoy')
$fx_group=Join-Path $fx_ops 'restart-group.ps1'
$fx_cutover=Join-Path $fx_ops 'cutover-login-char-boot-tasks.ps1'
$fx_register=Join-Path $fx_ops 'register-boot-tasks.ps1'
$fx_roStack=Join-Path $fx_ops 'ro-stack.ps1'
$fx_launcherFile=@{login=(Join-Path $fx_ops 'login-launcher.ps1');char=(Join-Path $fx_ops 'char-launcher.ps1');map=(Join-Path $fx_ops 'map-launcher.ps1')}

function Sync-HelperRule {
  $env:BOOT_TEST_BLOCKED_PIDS=(@(@($mock.procs.Values|Where-Object {$_.SessionId -ne $mock.callerSession}|ForEach-Object {$_.ProcessId})+@($mock.helperBlocked)) -join ',')
}
function New-Log([string]$Name,[string]$Text){
  $path=Join-Path $fx_logs ("old-$Name-"+[guid]::NewGuid().ToString('N')+'.log')
  [IO.File]::WriteAllText($path,$Text);return $path
}
$readyText=@{login="The login-server is ready`n";char="The char-server is ready`nConnected to login-server`n";map="Server is 'ready' and listening`nSuccessfully logged on to Char Server`n"}
function Add-Proc([string]$Name,[int]$Session,[int]$Id=0){
  if(-not $Id){$Id=$mock.nextPid;$mock.nextPid++}
  $p=[pscustomobject]@{ProcessId=$Id;Name="$Name-server.exe";ExecutablePath=$fx_exe[$Name];SessionId=$Session;CreationDate=[datetime]::UtcNow.AddSeconds(-5);CommandLine=('"'+$fx_exe[$Name]+'"');ParentProcessId=4242}
  $mock.procs[$Id]=$p;Sync-HelperRule
  return $p
}
function Write-StateFile($Entries){
  [IO.File]::WriteAllText($fx_statePath,(@{startedAt=1;processes=@($Entries)}|ConvertTo-Json -Depth 5),[Text.UTF8Encoding]::new($false))
}
function New-TaskRecord([string]$Name,[string]$Arguments){
  return @{name=$Name;execute='C:\Windows\System32\WindowsPowerShell\v1.0\powershell.exe';arguments=$Arguments;workdir=$fx_ops;boot=$true}
}
# All three up and tracked. Sessions: char and login as given, map always its scenario value.
function Reset-World([int]$LoginSession=0,[int]$CharSession=0,[int]$MapSession=0,[switch]$NoCharTask,[switch]$NoLoginTask,[switch]$MapGated){
  $mock.Clear()
  $mock.seq=[Collections.Generic.List[string]]::new()
  $mock.procs=@{};$mock.nextPid=5000;$mock.callerSession=1;$mock.dbUp=$true;$mock.serviceStatus='Running'
  $mock.principal=[pscustomobject]@{UserId='Administrator';LogonType='S4U';RunLevel='Highest'}
  $mock.settings=[pscustomobject]@{MultipleInstances='IgnoreNew'}
  $mock.tasks=@{};$mock.signals=@{};$mock.taskSession=0;$mock.exitCodes=@{}
  $base='-NoProfile -ExecutionPolicy Bypass -WindowStyle Hidden -File "{0}"'
  $mock.tasks[$fx_taskOf.map]=New-TaskRecord $fx_taskOf.map ($base -f $fx_launcherFile.map)
  if(-not $NoCharTask){$mock.tasks[$fx_taskOf.char]=New-TaskRecord $fx_taskOf.char ($base -f $fx_launcherFile.char)}
  if(-not $NoLoginTask){$mock.tasks[$fx_taskOf.login]=New-TaskRecord $fx_taskOf.login ($base -f $fx_launcherFile.login)}
  if($MapGated){$mock.tasks[$fx_taskOf.map].arguments+=' -UpstreamWaitSeconds 300'}
  Get-ChildItem -LiteralPath $fx_ops -Filter '*-*.signal'|Remove-Item
  Get-ChildItem -LiteralPath $fx_logs -Filter 'boot-task-*'|Remove-Item
  $l=Add-Proc 'login' $LoginSession;$c=Add-Proc 'char' $CharSession;$m=Add-Proc 'map' $MapSession
  $mock.decoy=[pscustomobject]@{ProcessId=4999;Name='char-server.exe';ExecutablePath=$fx_decoyExe;SessionId=1;CreationDate=[datetime]::UtcNow;CommandLine='decoy';ParentProcessId=1}
  Write-StateFile @(
    @{name='login';id=$l.ProcessId;path=$fx_exe.login;stdout=(New-Log 'login' $readyText.login);stderr='x'},
    @{name='char';id=$c.ProcessId;path=$fx_exe.char;stdout=(New-Log 'char' $readyText.char);stderr=(New-Log 'charerr' '')},
    @{name='map';id=$m.ProcessId;path=$fx_exe.map;stdout=(New-Log 'map' $readyText.map);stderr='x'})
  $mock.login=$l;$mock.char=$c;$mock.map=$m
}
function Remove-Proc($P){[void]$mock.procs.Remove([int]$P.ProcessId);Sync-HelperRule}
function Set-Down([string]$Name){
  foreach($p in @($mock.procs.Values|Where-Object Name -eq "$Name-server.exe")){Remove-Proc $p}
}
function Drain-DirectSignals {
  foreach($f in @(Get-ChildItem -LiteralPath $fx_ops -Filter 'dprobe-*.signal')){
    Add-Seq ('dprobe:'+($mock.procs[[int]($f.BaseName -replace '^dprobe-','')].Name -replace '-server\.exe$',''))
    Remove-Item -LiteralPath $f.FullName
  }
  foreach($f in @(Get-ChildItem -LiteralPath $fx_ops -Filter 'direct-*.signal')){
    $id=[int]($f.BaseName -replace '^direct-','')
    Add-Seq ('direct:'+($mock.procs[$id].Name -replace '-server\.exe$',''))
    # slowExitPid took the signal and is still saving.
    if($mock.procs.ContainsKey($id) -and $id -ne $mock.slowExitPid){Remove-Proc $mock.procs[$id]}
    Remove-Item -LiteralPath $f.FullName
  }
}

# ---- mocked process/network boundary
function Get-CimInstance {
  param($ClassName,$Filter,$ErrorAction)
  Require ($ClassName -eq 'Win32_Process') 'UNEXPECTED_CIM_CLASS'
  Drain-DirectSignals
  if($Filter -eq "ProcessId=$PID"){return [pscustomobject]@{ProcessId=$PID;SessionId=$mock.callerSession}}
  if($Filter -match '^ProcessId=(\d+)$'){$id=[int]$Matches[1];if($id -eq 4999){return $mock.decoy};return $mock.procs[$id]}
  if($Filter -match "^Name='(.+)'$"){$n=$Matches[1];return @(@($mock.procs.Values)+@($mock.decoy))|Where-Object Name -eq $n}
  throw "UNEXPECTED_CIM_FILTER:$Filter"
}
function Get-FixtureTcpTable {
  Drain-DirectSignals
  if($mock.dbUp){[BootTestTcpRow]@{OwningProcess=3306;State='Listen';LocalPort=$fx_portOf.db;RemotePort=0;RemoteAddress=''}}
  if($mock.dbEstablishedOnly){[BootTestTcpRow]@{OwningProcess=3306;State='Established';LocalPort=$fx_portOf.db;RemotePort=50000;RemoteAddress='127.0.0.1'}}
  foreach($p in @($mock.procs.Values)){
    if($p.Silent){continue}
    $n=$p.Name -replace '-server\.exe$',''
    if(-not $mock["nolisten_$n"]){[BootTestTcpRow]@{OwningProcess=$(if($mock["wrongowner_$n"]){7777}else{$p.ProcessId});State='Listen';LocalPort=$fx_portOf[$n];RemotePort=0;RemoteAddress=''}}
    if($mock["elsewhere_$n"]){[BootTestTcpRow]@{OwningProcess=$p.ProcessId;State='Listen';LocalPort=($fx_portOf[$n]+1000);RemotePort=0;RemoteAddress=''}}
    if($n -eq 'char' -and $mock.charAcceptedOnly){[BootTestTcpRow]@{OwningProcess=$p.ProcessId;State='Established';LocalPort=$fx_portOf.char;RemotePort=50001;RemoteAddress='127.0.0.1'}}
    if($n -eq 'char' -and $mock.charLinkConnecting){[BootTestTcpRow]@{OwningProcess=$p.ProcessId;State='SynSent';LocalPort=1003;RemotePort=$fx_portOf.login;RemoteAddress='127.0.0.1'}}
    # A foreign socket to login must never count as char's link.
    if($n -eq 'char' -and $mock.foreignCharLink){[BootTestTcpRow]@{OwningProcess=7777;State='Established';LocalPort=1002;RemotePort=$fx_portOf.login;RemoteAddress='127.0.0.1'}}
    if($n -eq 'char' -and -not $mock.nocharlink){[BootTestTcpRow]@{OwningProcess=$p.ProcessId;State='Established';LocalPort=1000;RemotePort=$fx_portOf.login;RemoteAddress='127.0.0.1'}}
    if($n -eq 'map' -and -not $mock.nomaplink){[BootTestTcpRow]@{OwningProcess=$p.ProcessId;State='Established';LocalPort=1001;RemotePort=$fx_portOf.char;RemoteAddress='127.0.0.1'}}
  }
  if($mock.portStuck -or ($mock.portStuckWhenCharGone -and -not @($mock.procs.Values|Where-Object Name -eq 'char-server.exe').Count)){[BootTestTcpRow]@{OwningProcess=7777;State='Listen';LocalPort=$fx_portOf.char;RemotePort=0;RemoteAddress=''}}
}
[MapTcpTable]::Reader=[Func[object[]]]{ @(Get-FixtureTcpTable) }
[CharLifecycleNative]::Reader=[Func[int,bool]]{ param($id) [bool]$mock.inJob }
function Get-NetTCPConnection {param($State,$LocalPort,$ErrorAction);@(Get-FixtureTcpTable|Where-Object {$_.State -eq 'Listen' -and $_.LocalPort -eq $LocalPort})}
function Get-Process {
  param($Id,$ErrorAction)
  Drain-DirectSignals
  $p=$mock.procs[[int]$Id]
  if(-not $p){if($ErrorAction -eq 'Stop'){throw 'NO_PROCESS'};return}
  return [pscustomobject]@{Id=$p.ProcessId;ProcessName=($p.Name -replace '\.exe$','');StartTime=[datetime]::Now;SessionId=$p.SessionId}
}
function Get-Service {
  param($Name,$ErrorAction)
  if($mock.serviceMissing){throw 'FIXTURE_NO_SERVICE'}
  $s=[pscustomobject]@{Name=$Name;Status=$mock.serviceStatus}
  $s|Add-Member ScriptMethod Start {Add-Seq 'service_start';$mock.serviceStatus='Running';if(-not $mock.dbNeverUp){$mock.dbUp=$true}}
  return $s
}
# Only ro-stack.ps1 start uses it (unchanged rule there); a launcher reaching it would block the boot wait.
function Start-Service {
  param($Name)
  if(-not $mock.allowStartService){throw 'FORBIDDEN_BLOCKING_START_SERVICE'}
  Add-Seq 'start_service';$mock.serviceStatus='Running';$mock.dbUp=$true
}
# ro-stack.ps1 Test-TcpPort: no real socket, a port is open when the fixture table lists a listener.
function New-Object {
  param($TypeName)
  if($TypeName -ne 'Net.Sockets.TcpClient'){return (Microsoft.PowerShell.Utility\New-Object $TypeName)}
  $c=[pscustomobject]@{Connected=$false}
  $c|Add-Member ScriptMethod ConnectAsync {param($H,$Port);$open=@(Get-FixtureTcpTable|Where-Object {$_.State -eq 'Listen' -and $_.LocalPort -eq $Port}).Count -gt 0;$this.Connected=$open;$w=[pscustomobject]@{};$w|Add-Member ScriptMethod Wait {param($Ms);$true};$w}
  $c|Add-Member ScriptMethod Dispose {}
  return $c
}
# Seconds are only ro-stack's legacy spacing delays; onSleep lets a case release a held file between polls.
function Start-Sleep {
  param($Seconds,$Milliseconds)
  $mock.sleeps++
  if($mock.onSleep){& $mock.onSleep}
  if($Milliseconds){Microsoft.PowerShell.Utility\Start-Sleep -Milliseconds $Milliseconds}
}
function Set-Service {throw 'FORBIDDEN_SERVICE_CONFIG'}
function Stop-Service {throw 'FORBIDDEN_SERVICE_STOP'}
function Stop-Process {throw 'FORBIDDEN_KILL'}
function Start-Process {
  param($FilePath,$ArgumentList,$WorkingDirectory,$WindowStyle,$RedirectStandardOutput,$RedirectStandardError,[switch]$Wait,[switch]$PassThru)
  if($FilePath -like '*-server.exe'){
    Add-Seq ('legacy_start:'+(Split-Path $FilePath -Leaf))
    if(-not $mock.legacyStartOk){throw 'LEGACY_START_REACHED'}
    $n=(Split-Path $FilePath -Leaf) -replace '-server\.exe$',''
    [IO.File]::WriteAllText($RedirectStandardOutput,$readyText[$n]);[IO.File]::WriteAllText($RedirectStandardError,'')
    $lp=Add-Proc $n $mock.callerSession;$lp.CreationDate=[datetime]::UtcNow
    return [pscustomobject]@{Id=$lp.ProcessId}
  }
  # ro-stack.ps1 same-session direct signal.
  $target=[int]$ArgumentList[($ArgumentList.IndexOf('-TargetPid')+1)]
  Add-Seq ('rs_direct:'+($mock.procs[$target].Name -replace '-server\.exe$',''))
  if($mock.directFails){return [pscustomobject]@{ExitCode=1}}
  Remove-Proc $mock.procs[$target]
  return [pscustomobject]@{ExitCode=0}
}
function New-MapConsoleProcess {
  param($FilePath,$WorkingDirectory,$StandardOutput,$StandardError)
  $n=(Split-Path $FilePath -Leaf) -replace '-server\.exe$',''
  Require ($WorkingDirectory -eq $fx_rathena -and $FilePath -eq $fx_exe[$n]) 'UNSAFE_CONSOLE_START'
  Require ([bool](Get-Command Test-MapConsoleLibLoaded -ErrorAction SilentlyContinue)) 'MAP_CONSOLE_LIB_NOT_LOADED'
  Add-Seq "console:$n"
  $mock["pa_env_at_$n"]=[bool]$env:PERSISTENT_AGENT_RESULT_WAKE_PORT
  $p=Add-Proc $n $mock.launchSession
  $p.CreationDate=[datetime]::UtcNow
  if($mock["badcmd_$n"]){$p.CommandLine='"'+$fx_exe[$n]+'" --extra'}
  [IO.File]::WriteAllText($StandardOutput,$(if($mock["notready_$n"]){''}else{$readyText[$n]}))
  [IO.File]::WriteAllText($StandardError,$(if($mock["paerr_$n"]){'PA_ATOMIC_ fixture'}else{''}))
  if($mock["dies_$n"]){Remove-Proc $p}
  # A held state file: readable but not replaceable until a case lets go of it.
  if($mock.holdStateAtConsole){$mock.stateHold=[IO.File]::Open($fx_statePath,'Open','Read','ReadWrite')}
  # Alive until the launcher polls it once: childWaits proves the launcher stayed with its child.
  $process=[pscustomobject]@{Id=$p.ProcessId;HasExited=$false;ExitCode=0}
  $process|Add-Member ScriptMethod Refresh {$this.HasExited=$true;$mock.childWaits++}
  return $process
}

# ---- mocked scheduler
function Get-ScheduledTask {
  param($TaskName,$ErrorAction)
  if($TaskName -like 'GhostIslandRO-MapSignal-*'){return [pscustomobject]@{TaskName=$TaskName;State=$(if($mock.signalBusy){'Running'}else{'Ready'})}}
  $t=$mock.tasks[$TaskName]
  if(-not $t){if($ErrorAction -eq 'SilentlyContinue'){return};throw "TASK_NOT_FOUND:$TaskName"}
  $n=($TaskName -replace '^GhostIslandRO-Canonical','').ToLowerInvariant()
  $state=if($mock["taskbusy_$n"]){'Running'}elseif($mock["taskstate_$n"]){$mock["taskstate_$n"]}elseif(@($mock.procs.Values|Where-Object {$_.Name -eq "$n-server.exe" -and $_.SessionId -eq 0}).Count){'Running'}else{'Ready'}
  $action=[pscustomobject]@{Execute=$t.execute;Arguments=$t.arguments;WorkingDirectory=$t.workdir}
  $principal=if($mock["principal_$n"]){$mock["principal_$n"]}else{$mock.principal}
  return [pscustomobject]@{TaskName=$TaskName;State=$state;Principal=$principal;
    Settings=[pscustomobject]@{MultipleInstances=$(if($mock["policy_$n"]){$mock["policy_$n"]}else{'IgnoreNew'})};Actions=@($action);
    Triggers=@(if($t.boot){[pscustomobject]@{CimClass=[pscustomobject]@{CimClassName='MSFT_TaskBootTrigger'}}})}
}
function Get-ScheduledTaskInfo {param($TaskName,$ErrorAction);[pscustomobject]@{LastRunTime=[datetime]::UtcNow;LastTaskResult=0x41301}}
function New-ScheduledTaskAction {param($Execute,$Argument,$WorkingDirectory);[pscustomobject]@{Execute=$Execute;Arguments=$Argument;WorkingDirectory=$WorkingDirectory}}
function New-ScheduledTaskSettingsSet {param($MultipleInstances,[switch]$DisallowHardTerminate,$ExecutionTimeLimit,[switch]$Hidden,$Priority);[pscustomobject]@{MultipleInstances=$MultipleInstances}}
function New-ScheduledTaskTrigger {param([switch]$AtStartup);Require $AtStartup 'TRIGGER_NOT_AT_STARTUP';[pscustomobject]@{CimClass=[pscustomobject]@{CimClassName='MSFT_TaskBootTrigger'}}}
function New-ScheduledTaskPrincipal {throw 'FORBIDDEN_PRINCIPAL_REPLACEMENT'}
function Export-ScheduledTask {param($TaskName);Add-Seq "export:$TaskName";return '<Task/>'}
function Set-ScheduledTask {
  param($TaskName,$Action,$ErrorAction)
  Add-Seq ('set_task:'+$Action.Arguments.Contains('-UpstreamWaitSeconds'))
  if($mock.setTaskFails){throw 'FIXTURE_SET_TASK_FAILED'}
  $mock.tasks[$TaskName].arguments=$Action.Arguments
}
function Register-ScheduledTask {
  param($TaskName,$Action,$Trigger,$Principal,$Settings,$ErrorAction,$User,$Password,$Xml,[switch]$Force)
  Require (-not $PSBoundParameters.ContainsKey('User') -and -not $PSBoundParameters.ContainsKey('Password')) 'TASK_CREDENTIAL_REQUESTED'
  Require ([object]::ReferenceEquals($Principal,$mock.principal)) 'PRINCIPAL_CHANGED'
  if($TaskName -like 'GhostIslandRO-MapSignal-*'){
    Require ($Action.Arguments -match '-TargetPid (\d+)') 'SIGNAL_PID_MISSING';$target=[int]$Matches[1]
    Require ($Action.Arguments -match '-ResultPath "([^"]+)"') 'SIGNAL_RESULT_MISSING';$res=$Matches[1]
    Require ($Action.Arguments -match '-ExpectedCreationTicks (\d+)') 'SIGNAL_TICKS_MISSING';$ticks=[long]$Matches[1]
    $mock.signals[$TaskName]=@{target=$target;result=$res;ticks=$ticks;probe=($Action.Arguments -match '-ProbeOnly');deadline=($Action.Arguments -match '-DeadlineUtcTicks')}
    return
  }
  Add-Seq "register:$TaskName"
  if($mock.registerFails){throw 'FIXTURE_REGISTER_FAILED'}
  Require ([bool]$Force) 'CANONICAL_REGISTER_WITHOUT_FORCE'
  Require ([object]::ReferenceEquals($Settings.GetType(),$mock.settings.GetType()) -or $Settings) 'SETTINGS_MISSING'
  Require ($Trigger.CimClass.CimClassName -eq 'MSFT_TaskBootTrigger') 'NOT_BOOT_TRIGGER'
  $mock.tasks[$TaskName]=@{name=$TaskName;execute=$Action.Execute;arguments=$Action.Arguments;workdir=$Action.WorkingDirectory;boot=(-not $mock.registerNoBoot)}
}
function Unregister-ScheduledTask {
  param($TaskName,[switch]$Confirm)
  if($TaskName -like 'GhostIslandRO-MapSignal-*'){[void]$mock.signals.Remove($TaskName);$mock.unregisteredSignals++;return}
  Add-Seq "unregister:$TaskName"
  [void]$mock.tasks.Remove($TaskName)
}
function Stop-ScheduledTask {
  param($TaskName,$ErrorAction)
  $n=($TaskName -replace '^GhostIslandRO-Canonical','').ToLowerInvariant()
  Add-Seq "stop_task:$n"
  if(-not $mock.stopTaskStuck){$mock["taskbusy_$n"]=$false}
}
function Run-Launcher([string]$Name,[string]$Arguments){
  $extra=@{}
  if($Arguments -match '-UpstreamWaitSeconds (\d+)'){$extra.UpstreamWaitSeconds=[int]$Matches[1]}
  if($mock.upstreamOverride -and $extra.ContainsKey('UpstreamWaitSeconds')){$extra.UpstreamWaitSeconds=$mock.upstreamOverride}
  # A ready wait that must expire is short; one that must pass gets the launcher's own wide limit, so load cannot turn it red.
  $expires=$mock["notready_$Name"] -or $mock["nolisten_$Name"] -or $mock["wrongowner_$Name"] -or $mock["badcmd_$Name"] -or $mock["dies_$Name"] -or ($Name -eq 'char' -and $mock.nocharlink) -or ($Name -eq 'map' -and $mock.nomaplink)
  $ready=if($mock.readyOverride){$mock.readyOverride}elseif($expires){200}else{30000}
  if($Name -ne 'map'){$extra.UpstreamWaitSeconds=$(if($mock.upstreamOverride){$mock.upstreamOverride}else{30})}
  $extra.ReadyTimeoutMilliseconds=$ready
  $o=& $fx_launcherFile[$Name] @extra -WarningAction SilentlyContinue 3>$null
  $mock.exitCodes[$Name]=$LASTEXITCODE
}
function Start-ScheduledTask {
  param($TaskName,$ErrorAction)
  if($mock.signals.ContainsKey($TaskName)){
    $s=$mock.signals[$TaskName]
    $p=$mock.procs[$s.target];$n=if($p){$p.Name -replace '-server\.exe$',''}else{'gone'}
    Add-Seq $(if($s.probe){"probe:$n"}else{"signal:$n"})
    if($s.probe){Require (-not $s.deadline) 'PROBE_HAS_DEADLINE'}else{Require $s.deadline 'SIGNAL_WITHOUT_DEADLINE'}
    $crossOk=$p -and ($p.SessionId -eq 0 -or $mock.anySessionSignal)
    if(-not $crossOk -or $mock["signalfail_$n"] -or ($s.probe -and $mock["probefail_$n"]) -or (-not $s.probe -and $mock["signalfail_real$n"] -and $s.target -eq $mock.$n.ProcessId)){
      @{status='GRACEFUL_SIGNAL_FAILED';pid=$s.target;creation_ticks=$s.ticks;error='FIXTURE'}|ConvertTo-Json -Compress|Set-Content -LiteralPath $s.result -Encoding UTF8
      return
    }
    if($s.probe){@{status='GRACEFUL_SIGNAL_PROBE_OK';pid=$s.target;creation_ticks=$s.ticks}|ConvertTo-Json -Compress|Set-Content -LiteralPath $s.result -Encoding UTF8;return}
    if(-not $mock["neverexit_$n"]){Remove-Proc $p}
    @{status='GRACEFUL_SIGNAL_SENT';pid=$s.target;creation_ticks=$s.ticks;signal_sent_utc='t'}|ConvertTo-Json -Compress|Set-Content -LiteralPath $s.result -Encoding UTF8
    return
  }
  $t=$mock.tasks[$TaskName]
  Require ([bool]$t) "UNEXPECTED_TASK_START:$TaskName"
  $n=($TaskName -replace '^GhostIslandRO-Canonical','').ToLowerInvariant()
  Add-Seq "start:$n"
  if($mock["startfail_$n"]){throw "FIXTURE_START_FAILED_$n"}
  if((Get-ScheduledTask $TaskName).State -ne 'Ready'){$mock.ignoredStarts++;return}
  if($mock["noop_$n"]){return}
  $mock.launchSession=$(if($null -ne $mock["tasksession_$n"]){$mock["tasksession_$n"]}else{$mock.taskSession})
  Run-Launcher $n $t.arguments
}
function Invoke-CimMethod {throw 'UNEXPECTED_CIM_METHOD'}

# ---- entry helpers
# Budgets default wide: cases that expect a wait to expire pass their own.
function Invoke-Group([string]$Action,[int]$CharReady=30,[int]$Ready=30,[string]$Hook){
  $id='T'+[guid]::NewGuid().ToString('N')
  $a=@{Action=$Action;ProductionRoot=$fx_root;RunId=$id;RunRoot=$fx_runRoot;Foreground=$true;CharReadyTimeoutSeconds=$CharReady;ReadyTimeoutSeconds=$Ready}
  if($Hook){$a.HookScript=$Hook}
  $global:LASTEXITCODE=0
  $out=& $fx_group @a 2>&1
  $rc=$LASTEXITCODE
  $receipt=[IO.File]::ReadAllText((Join-Path $fx_runRoot "$id.json"))|ConvertFrom-Json
  return [pscustomobject]@{rc=$rc;r=$receipt;out=($out -join "`n")}
}
function Invoke-Cutover([switch]$Execute,[switch]$Rollback,[int]$Stop=30,[int]$Start=30){
  $id='C'+[guid]::NewGuid().ToString('N')
  $a=@{ProductionRoot=$fx_root;RunId=$id;RunRoot=$fx_runRoot;StopTimeoutSeconds=$Stop;StartTimeoutSeconds=$Start;Execute=[bool]$Execute;Rollback=[bool]$Rollback}
  $global:LASTEXITCODE=0
  $out=& $fx_cutover @a 2>&1
  $rc=$LASTEXITCODE
  $receipt=[IO.File]::ReadAllText((Join-Path $fx_runRoot "$id.json"))|ConvertFrom-Json
  return [pscustomobject]@{rc=$rc;r=$receipt;out=($out -join "`n");id=$id}
}
function Expect-Preflight([string]$Error){
  $x=Invoke-Group 'preflight'
  Require ($x.rc -ne 0 -and $x.r.result -eq 'FAIL' -and $x.r.error -eq $Error) ("EXPECTED $Error GOT rc=$($x.rc) $($x.r.result) $($x.r.error)")
  Require ($x.r.next_step -eq 'NOTHING_STOPPED_FIX_ERROR_AND_RERUN_PREFLIGHT') 'PREFLIGHT_NEXT_STEP'
  Require ($mock.seq.Count -eq 0) ('PREFLIGHT_ACTED:'+(Seq))
}
function Get-State([string]$Name){@((Get-Content -LiteralPath $fx_statePath -Encoding UTF8 -Raw|ConvertFrom-Json).processes|Where-Object name -eq $Name)}
function Get-Live([string]$Name){@($mock.procs.Values|Where-Object Name -eq "$Name-server.exe")}
function Read-BootResult([string]$Name){[IO.File]::ReadAllText((Join-Path $fx_logs "boot-task-$Name.json"))|ConvertFrom-Json}
function Set-StateEntry([string]$Name,[hashtable]$Change){
  $s=Get-Content -LiteralPath $fx_statePath -Encoding UTF8 -Raw|ConvertFrom-Json
  foreach($k in $Change.Keys){($s.processes|Where-Object name -eq $Name).$k=$Change[$k]}
  [IO.File]::WriteAllText($fx_statePath,($s|ConvertTo-Json -Depth 5),[Text.UTF8Encoding]::new($false))
}
function Add-StateDuplicate([string]$Name){
  $s=Get-Content -LiteralPath $fx_statePath -Encoding UTF8 -Raw|ConvertFrom-Json
  $s.processes=@($s.processes)+@($s.processes|Where-Object name -eq $Name)
  [IO.File]::WriteAllText($fx_statePath,($s|ConvertTo-Json -Depth 5),[Text.UTF8Encoding]::new($false))
}
function Remove-StateEntry([string]$Name){
  $s=Get-Content -LiteralPath $fx_statePath -Encoding UTF8 -Raw|ConvertFrom-Json
  $s.processes=@($s.processes|Where-Object name -ne $Name)
  [IO.File]::WriteAllText($fx_statePath,($s|ConvertTo-Json -Depth 5),[Text.UTF8Encoding]::new($false))
}

