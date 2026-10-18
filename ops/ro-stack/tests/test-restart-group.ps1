[CmdletBinding()]
param([string]$EvidencePath)
# G8L-211 P3: restart-group / char-lifecycle tests. Only fixture processes are started (a compiled fake
# char-server.exe under a temp root); every lookup is path-scoped, so a production char-server.exe on the
# same machine is never matched, signalled or counted.
$ErrorActionPreference='Stop'
$here=Split-Path -Parent $PSScriptRoot
. (Join-Path $here 'char-lifecycle.lib.ps1')
$root=Join-Path ([IO.Path]::GetTempPath()) ('g211-rg-'+[guid]::NewGuid().ToString('N'))
$results=[Collections.Generic.List[string]]::new()
$started=[Collections.Generic.List[int]]::new()
function Require([bool]$Condition,[string]$Message){if(-not $Condition){throw $Message}}
function Assert-Case([string]$Name,[scriptblock]$Check){
  try{& $Check}catch{throw ("CASE_FAILED {0}: {1}" -f $Name,$_.Exception.Message)}
  $results.Add($Name)
}
function Expect-Error([string]$Prefix,[scriptblock]$Action){
  try{& $Action}catch{if($_.Exception.Message.StartsWith($Prefix)){return};throw ("EXPECTED {0} GOT {1}" -f $Prefix,$_.Exception.Message)}
  throw "EXPECTED_ERROR_MISSING: $Prefix"
}
function Get-FreePort{$l=[Net.Sockets.TcpListener]::new([Net.IPAddress]::Loopback,0);$l.Start();try{$l.LocalEndpoint.Port}finally{$l.Stop()}}
function Wait-For([scriptblock]$Probe,[int]$Ms=15000){$w=[Diagnostics.Stopwatch]::StartNew();while($w.ElapsedMilliseconds -lt $Ms){if(& $Probe){return $true};Start-Sleep -Milliseconds 50};return $false}
function Alive([int]$Id){[bool](Get-CimInstance Win32_Process -Filter "ProcessId=$Id")}

Add-Type -TypeDefinition @'
using System;
using System.ComponentModel;
using System.Runtime.InteropServices;
using System.Text;
// Test-only: runs a command inside a fresh KILL_ON_JOB_CLOSE job, like the agent shell that killed char on 10/16.
public static class RgTestJob {
  [StructLayout(LayoutKind.Sequential)] struct BASIC { public long a,b; public uint LimitFlags; public UIntPtr c,d; public uint e; public UIntPtr f; public uint g,h; }
  [StructLayout(LayoutKind.Sequential)] struct IOC { public ulong a,b,c,d,e,f; }
  [StructLayout(LayoutKind.Sequential)] struct EXT { public BASIC Basic; public IOC Io; public UIntPtr p,j,pp,jp; }
  [StructLayout(LayoutKind.Sequential, CharSet=CharSet.Unicode)] struct SI { public int cb; public string r,d,t; public int x,y,xs,ys,xc,yc,fill,flags; public short show,r2; public IntPtr r3,i,o,e; }
  [StructLayout(LayoutKind.Sequential)] struct PI { public IntPtr hp,ht; public int pid,tid; }
  [DllImport("kernel32.dll",SetLastError=true)] static extern IntPtr CreateJobObject(IntPtr a,string n);
  [DllImport("kernel32.dll",SetLastError=true)] static extern bool SetInformationJobObject(IntPtr j,int c,ref EXT i,int l);
  [DllImport("kernel32.dll",SetLastError=true)] static extern bool AssignProcessToJobObject(IntPtr j,IntPtr p);
  [DllImport("kernel32.dll",SetLastError=true,CharSet=CharSet.Unicode)] static extern bool CreateProcessW(string a,StringBuilder c,IntPtr pa,IntPtr ta,bool inh,uint f,IntPtr env,string cwd,ref SI si,out PI pi);
  [DllImport("kernel32.dll",SetLastError=true)] static extern uint ResumeThread(IntPtr t);
  [DllImport("kernel32.dll",SetLastError=true)] public static extern bool CloseHandle(IntPtr h);
  public static IntPtr Job; public static int Pid;
  public static void Start(string commandLine) {
    Job=CreateJobObject(IntPtr.Zero,null); if(Job==IntPtr.Zero) throw new Win32Exception();
    EXT x=new EXT(); x.Basic.LimitFlags=0x2000;
    if(!SetInformationJobObject(Job,9,ref x,Marshal.SizeOf(typeof(EXT)))) throw new Win32Exception();
    SI si=new SI(); si.cb=Marshal.SizeOf(typeof(SI)); si.flags=1; si.show=0; PI pi;
    // CREATE_SUSPENDED|CREATE_NEW_CONSOLE: assigned to the job before it runs a single instruction.
    if(!CreateProcessW(null,new StringBuilder(commandLine),IntPtr.Zero,IntPtr.Zero,false,0x14,IntPtr.Zero,null,ref si,out pi)) throw new Win32Exception();
    if(!AssignProcessToJobObject(Job,pi.hp)) throw new Win32Exception();
    ResumeThread(pi.ht); CloseHandle(pi.ht); CloseHandle(pi.hp); Pid=pi.pid;
  }
  public static void Kill() { CloseHandle(Job); Job=IntPtr.Zero; }
}
'@

try{
  $rathena=Join-Path $root 'rt\.local\ro-stack\rathena'
  $logs=Join-Path $root 'rt\.local\ro-stack\logs'
  $statePath=Join-Path $root 'rt\.local\ro-stack\state.json'
  $other=Join-Path $root 'other'
  foreach($d in @($rathena,$logs,$other)){[IO.Directory]::CreateDirectory($d)|Out-Null}
  $exe=Join-Path $rathena 'char-server.exe'
  $otherExe=Join-Path $other 'char-server.exe'
  $src=Join-Path $root 'FakeChar.cs'
  [IO.File]::WriteAllText($src,@'
using System; using System.IO; using System.Net; using System.Net.Sockets; using System.Threading;
public static class FakeChar {
  static volatile bool stop;
  public static int Main(string[] args) {
    Console.CancelKeyPress += (s,e) => { e.Cancel = true; stop = true; };
    string[] conf = File.ReadAllText(Path.Combine(Environment.CurrentDirectory, "fake-char.conf")).Trim().Split(' ');
    int charPort = int.Parse(conf[0]), loginPort = int.Parse(conf[1]); string mode = conf[2];
    Console.WriteLine("args=" + args.Length);
    Console.WriteLine("pa_env=" + (Environment.GetEnvironmentVariable("PERSISTENT_AGENT_RESULT_WAKE_PORT") ?? "-"));
    if (mode == "exit") { Console.WriteLine("exiting"); return 3; }
    TcpListener l = new TcpListener(IPAddress.Loopback, charPort); l.Start();
    Console.WriteLine("The char-server is ready (Server is listening on the port " + charPort + ").");
    TcpClient c = null;
    if (mode != "nologin") { c = new TcpClient(); c.Connect(IPAddress.Loopback, loginPort); Console.WriteLine("Connected to login-server (connection #0)."); }
    if (mode == "dropped") { c.Close(); c = null; }
    if (mode == "paerr") Console.Error.WriteLine("[Error]: PA_ATOMIC_ fixture");
    while (!stop) Thread.Sleep(50);
    if (c != null) c.Close(); l.Stop();
    Console.WriteLine("shutdown clean");
    return 0;
  }
}
'@,[Text.UTF8Encoding]::new($false))
  & 'C:\Windows\Microsoft.NET\Framework64\v4.0.30319\csc.exe' /nologo /target:exe ("/out:$exe") $src|Out-Null
  if($LASTEXITCODE -ne 0){throw 'FAKE_CHAR_BUILD_FAILED'}
  Copy-Item -LiteralPath $exe -Destination $otherExe
  $loginPort=Get-FreePort
  $login=[Net.Sockets.TcpListener]::new([Net.IPAddress]::Loopback,$loginPort);$login.Start()
  $helper=Join-Path $here 'graceful-console-signal.ps1'
  function Set-Mode([string]$Dir,[int]$CharPort,[string]$Mode){[IO.File]::WriteAllText((Join-Path $Dir 'fake-char.conf'),"$CharPort $loginPort $Mode")}
  function Reset-State{[IO.File]::WriteAllText($statePath,(@{startedAt=1;processes=@(@{name='login';id=1;path='login-server.exe';stdout='x';stderr='y'},@{name='char';id=2;path=$exe;stdout='old';stderr='old'})}|ConvertTo-Json -Depth 5),[Text.UTF8Encoding]::new($false))}
  $cmd='"'+$exe+'"'

  Assert-Case 'command-line-guard' {
    Require (Test-CharCommandLine -CommandLine $cmd -ExePath $exe) 'CANONICAL_REJECTED'
    Require (Test-CharCommandLine -CommandLine ($cmd+' ') -ExePath $exe) 'TRAILING_SPACE_REJECTED'
    Require (-not (Test-CharCommandLine -CommandLine ($cmd+' --char-config x') -ExePath $exe)) 'ARGS_ACCEPTED'
    Require (-not (Test-CharCommandLine -CommandLine ('"'+$otherExe+'"') -ExePath $exe)) 'OTHER_PATH_ACCEPTED'
    Require (-not (Test-CharCommandLine -CommandLine $null -ExePath $exe)) 'NULL_ACCEPTED'
  }

  # Every named argument restart-group.ps1 passes to a lib or local function must be a declared parameter of it
  # (a simple function silently drops unknown -Name values into $args; 10/18 rehearsal: Start-Map passed -ExpectedPath).
  Assert-Case 'tool-call-parameters-bind' {
    $defs=@{}
    foreach($f in @('char-lifecycle.lib.ps1','restart-map.lib.ps1','restart-group.ps1')){
      $ast=[Management.Automation.Language.Parser]::ParseFile((Join-Path $here $f),[ref]$null,[ref]$null)
      foreach($fn in $ast.FindAll({param($n)$n -is [Management.Automation.Language.FunctionDefinitionAst]},$true)){
        $ps=if($fn.Body.ParamBlock){$fn.Body.ParamBlock.Parameters}else{$fn.Parameters}
        $defs[$fn.Name]=@($ps|ForEach-Object{$_.Name.VariablePath.UserPath})
      }
    }
    $tool=[Management.Automation.Language.Parser]::ParseFile((Join-Path $here 'restart-group.ps1'),[ref]$null,[ref]$null)
    $bad=@()
    foreach($c in $tool.FindAll({param($n)$n -is [Management.Automation.Language.CommandAst]},$true)){
      $name=$c.GetCommandName();if(-not $name -or -not $defs.ContainsKey($name)){continue}
      foreach($e in $c.CommandElements|Where-Object {$_ -is [Management.Automation.Language.CommandParameterAst]}){
        $hits=@($defs[$name]|Where-Object {$_ -like ($e.ParameterName+'*')})
        if($hits.Count -ne 1 -and $defs[$name] -notcontains $e.ParameterName){$bad+="$name -$($e.ParameterName)"}
      }
    }
    Require ($bad.Count -eq 0) ('UNBOUND_PARAMETERS:'+($bad -join ';'))
  }

  # A same-named process at another path (stand-in for the production char on this machine).
  $otherPort=Get-FreePort;Set-Mode $other $otherPort 'ok'
  $decoy=Start-Process -FilePath $otherExe -WorkingDirectory $other -WindowStyle Hidden -PassThru -RedirectStandardOutput (Join-Path $other 'o.log') -RedirectStandardError (Join-Path $other 'e.log')
  $started.Add($decoy.Id)
  Assert-Case 'path-scoped-identity' {
    Require (Wait-For {Alive $decoy.Id}) 'DECOY_NOT_RUNNING'
    Require (@(Get-RuntimeProcess -ExePath $exe).Count -eq 0) 'DECOY_MATCHED_BY_NAME'
    Require (@(Get-RuntimeProcess -ExePath $otherExe).Count -eq 1) 'DECOY_NOT_FOUND_BY_PATH'
  }

  # 10/16 03:22: the agent shell (a kill-on-close job) died and took its Start-Process child char with it.
  $charPort=Get-FreePort;Set-Mode $rathena $charPort 'ok';Reset-State
  $libPath=Join-Path $here 'char-lifecycle.lib.ps1'
  $driver=Join-Path $root 'driver.ps1'
  [IO.File]::WriteAllText($driver,@'
param($Lib,$Exe,$Cmd,$Cwd,$Logs,$State,$Out,$Mode)
$ErrorActionPreference='Stop'
$env:PERSISTENT_AGENT_RESULT_WAKE_PORT='1'
try{
  if($Mode -eq 'detached'){
    . $Lib
    $l=Start-CharDetached -ExePath $Exe -CommandLine $Cmd -WorkingDirectory $Cwd -LogsRoot $Logs -StatePath $State
    [IO.File]::WriteAllText($Out,($l|ConvertTo-Json -Depth 6))
  }else{
    # d1-group-deploy.ps1 Start-Char (control): a plain child of the script.
    $p=Start-Process -FilePath $Exe -WorkingDirectory $Cwd -WindowStyle Hidden -RedirectStandardOutput (Join-Path $Logs 'control.out.log') -RedirectStandardError (Join-Path $Logs 'control.err.log') -PassThru
    [IO.File]::WriteAllText($Out,(@{pid=$p.Id}|ConvertTo-Json))
  }
}catch{[IO.File]::WriteAllText($Out+'.failed',$_.Exception.Message)}
while($true){Start-Sleep -Seconds 1}
'@,[Text.UTF8Encoding]::new($false))
  $ps=Join-Path $env:SystemRoot 'System32\WindowsPowerShell\v1.0\powershell.exe'
  function Invoke-InJob([string]$Mode,[string]$Exe,[string]$Cwd){
    $out=Join-Path $root ("driver-$Mode-"+[guid]::NewGuid().ToString('N')+'.json')
    [RgTestJob]::Start(('"{0}" -NoProfile -ExecutionPolicy Bypass -File "{1}" -Lib "{2}" -Exe "{3}" -Cmd "{4}" -Cwd "{5}" -Logs "{6}" -State "{7}" -Out "{8}" -Mode {9}' -f $ps,$driver,$libPath,$Exe,('\"'+$Exe+'\"'),$Cwd,$logs,$statePath,$out,$Mode))
    $driverPid=[RgTestJob]::Pid
    Require (Wait-For {(Test-Path -LiteralPath $out) -or (Test-Path -LiteralPath ($out+'.failed'))} 30000) "DRIVER_TIMEOUT_$Mode"
    if(Test-Path -LiteralPath ($out+'.failed')){throw ('DRIVER_FAILED:'+[IO.File]::ReadAllText($out+'.failed'))}
    $value=[IO.File]::ReadAllText($out)|ConvertFrom-Json
    [RgTestJob]::Kill()
    Require (Wait-For {-not (Alive $driverPid)}) 'DRIVER_SURVIVED_JOB_CLOSE'
    return [pscustomobject]@{driver=$driverPid;value=$value}
  }

  $script:launch=$null
  Assert-Case 'control-plain-child-dies-with-job' {
    $controlPort=Get-FreePort;Set-Mode $other $controlPort 'ok'
    # The decoy holds $other's port file only at start; re-pointing it is harmless.
    $r=Invoke-InJob 'control' $otherExe $other
    $started.Add([int]$r.value.pid)
    Require (Wait-For {-not (Alive ([int]$r.value.pid))} 5000) 'CONTROL_CHILD_SURVIVED (simulation does not reproduce 10/16)'
  }
  Assert-Case 'detached-char-survives-job-kill' {
    $r=Invoke-InJob 'detached' $exe $rathena
    $script:launch=$r.value
    $started.Add([int]$launch.pid)
    Start-Sleep -Milliseconds 500
    Require (Alive ([int]$launch.pid)) 'CHAR_DIED_WITH_SCRIPT'
    $p=Get-CimInstance Win32_Process -Filter "ProcessId=$($launch.pid)"
    Require ($p.ExecutablePath -ieq $exe) 'CHAR_PATH'
    Require ($p.CommandLine -ceq $cmd) ('CHAR_COMMAND_LINE:'+$p.CommandLine)
    Require ($p.ParentProcessId -ne $r.driver) 'CHAR_IS_SCRIPT_CHILD'
    Require ($p.ParentProcessId -eq [int]$launch.worker_pid) 'CHAR_PARENT_NOT_WORKER'
    Require (-not (Alive ([int]$launch.worker_pid))) 'WORKER_STILL_RUNNING'
    Require ($launch.char_in_job -eq $false -and $launch.worker_in_job -eq $false) 'IN_JOB'
    Require (-not (Test-CharProcessInJob ([int]$launch.pid))) 'CHAR_IN_JOB_NOW'
    Require ($p.SessionId -eq (Get-CimInstance Win32_Process -Filter "ProcessId=$PID").SessionId) 'CHAR_SESSION'
    Require ($launch.cwd -ieq $rathena) 'CHAR_CWD'
    $s=[IO.File]::ReadAllText($statePath)|ConvertFrom-Json
    $entry=@($s.processes|Where-Object name -eq 'char')
    Require ($entry.Count -eq 1 -and $entry[0].id -eq [int]$launch.pid -and $entry[0].path -ieq $exe -and $entry[0].stdout -eq $launch.stdout) 'STATE_NOT_PUBLISHED'
    Require (@($s.processes|Where-Object name -eq 'login').Count -eq 1) 'STATE_LOST_OTHER_ENTRIES'
    Require ([IO.Path]::GetDirectoryName($launch.stdout) -ieq $logs -and $launch.stdout -like '*-char.out.log') 'LOG_PATH'
    Require (Wait-For {(Read-MapSharedLog $launch.stdout).Contains('Connected to login-server')}) 'CHAR_STDOUT_NOT_REDIRECTED'
    $text=Read-MapSharedLog $launch.stdout
    Require ($text.Contains('args=0')) 'CHAR_GOT_ARGUMENTS'
    Require ($text.Contains('pa_env=-')) 'PERSISTENT_AGENT_ENV_LEAKED_TO_CHAR'
    Require (@(Get-ChildItem -LiteralPath $logs -Filter 'char-launch-*').Count -eq 0) 'LAUNCH_FILES_LEFT'
  }
  Assert-Case 'gate-pass' {
    $g=Wait-CharGate -CharPid ([int]$launch.pid) -CreationTicks ([long]$launch.creation_ticks) -ExePath $exe -StdoutPath $launch.stdout -StderrPath $launch.stderr -CharPort $charPort -LoginPort $loginPort -TimeoutMilliseconds 10000
    Require ($g.pid -eq [int]$launch.pid -and $g.login_connected -and $g.listening) 'GATE_RESULT'
  }
  Assert-Case 'own-hidden-console-probe' {
    $rp=Join-Path $root 'probe.json'
    & $ps -NoProfile -NonInteractive -ExecutionPolicy Bypass -File $helper -TargetPid ([int]$launch.pid) -ExpectedPath $exe -ExpectedCreationTicks ([long]$launch.creation_ticks) -ResultPath $rp -ProbeOnly|Out-Null
    Require (([IO.File]::ReadAllText($rp)|ConvertFrom-Json).status -eq 'GRACEFUL_SIGNAL_PROBE_OK') 'CONSOLE_NOT_OWN'
    # Same as Start-Process -WindowStyle Hidden: a real console window that is not visible (CREATE_NO_WINDOW has none).
    $wp=Join-Path $root 'window.ps1';$wr=Join-Path $root 'window.txt'
    [IO.File]::WriteAllText($wp,@'
param($TargetPid,$Out)
Add-Type -Name W -Namespace Rg -MemberDefinition '[DllImport("kernel32.dll")] public static extern bool FreeConsole(); [DllImport("kernel32.dll")] public static extern bool AttachConsole(uint p); [DllImport("kernel32.dll")] public static extern System.IntPtr GetConsoleWindow(); [DllImport("user32.dll")] public static extern bool IsWindowVisible(System.IntPtr h);'
[void][Rg.W]::FreeConsole();$a=[Rg.W]::AttachConsole([uint32]$TargetPid);$h=[Rg.W]::GetConsoleWindow();$v=($h -ne [IntPtr]::Zero) -and [Rg.W]::IsWindowVisible($h);[void][Rg.W]::FreeConsole()
[IO.File]::WriteAllText($Out,"attach=$a window=$($h -ne [IntPtr]::Zero) visible=$v")
'@,[Text.UTF8Encoding]::new($false))
    Start-Process -FilePath $ps -ArgumentList @('-NoProfile','-NonInteractive','-ExecutionPolicy','Bypass','-File',"`"$wp`"",'-TargetPid',[int]$launch.pid,'-Out',"`"$wr`"") -WindowStyle Hidden -Wait
    $w=[IO.File]::ReadAllText($wr)
    Require ($w -eq 'attach=True window=True visible=False') ('CHAR_CONSOLE_WINDOW:'+$w)
  }
  Assert-Case 'stop-graceful' {
    $p=Get-CimInstance Win32_Process -Filter "ProcessId=$($launch.pid)"
    $r=Stop-CharGraceful -Process $p -ExePath $exe -HelperPath $helper -ResultPath (Join-Path $root 'stop.json') -CharPort $charPort -TimeoutMilliseconds 15000
    Require ($r.exited) 'STOP_RESULT'
    Require (-not (Alive ([int]$launch.pid))) 'CHAR_STILL_ALIVE'
    Require ((Read-MapSharedLog $launch.stdout).Contains('shutdown clean')) 'NOT_GRACEFUL'
    Require (@(Get-MapTcpConnection -State Listen -LocalPort $charPort).Count -eq 0) 'PORT_HELD'
  }
  Assert-Case 'stop-refuses-other-path' {
    $p=Get-CimInstance Win32_Process -Filter "ProcessId=$($decoy.Id)"
    Expect-Error 'CHAR_STOP_TARGET_PATH_MISMATCH' {Stop-CharGraceful -Process $p -ExePath $exe -HelperPath $helper -ResultPath (Join-Path $root 'stop2.json') -CharPort $otherPort -TimeoutMilliseconds 2000}
    Require (Alive $decoy.Id) 'DECOY_SIGNALLED'
  }
  Assert-Case 'launch-refuses-when-running' {
    $c2=Get-FreePort;Set-Mode $rathena $c2 'ok';Reset-State
    $l=Start-CharDetached -ExePath $exe -CommandLine $cmd -WorkingDirectory $rathena -LogsRoot $logs -StatePath $statePath
    $started.Add([int]$l.pid)
    Expect-Error 'CHAR_LAUNCH_FAILED:CHAR_ALREADY_RUNNING' {Start-CharDetached -ExePath $exe -CommandLine $cmd -WorkingDirectory $rathena -LogsRoot $logs -StatePath $statePath}
    Require (@(Get-RuntimeProcess -ExePath $exe).Count -eq 1) 'SECOND_CHAR_STARTED'
    Require (Wait-For {(Read-MapSharedLog $l.stdout).Contains('Connected to login-server')}) 'C2_NOT_READY'
    $p=Get-CimInstance Win32_Process -Filter "ProcessId=$($l.pid)"
    Stop-CharGraceful -Process $p -ExePath $exe -HelperPath $helper -ResultPath (Join-Path $root 'stop3.json') -CharPort $c2 -TimeoutMilliseconds 15000|Out-Null
  }
  foreach($mode in @(@{m='exit';e='CHAR_EXITED'},@{m='nologin';e='CHAR_READY_TIMEOUT'},@{m='dropped';e='CHAR_READY_TIMEOUT'},@{m='paerr';e='CHAR_PA_ATOMIC_ERROR'})){
    Assert-Case ('gate-'+$mode.m) {
      $cp=Get-FreePort;Set-Mode $rathena $cp $mode.m;Reset-State
      $l=Start-CharDetached -ExePath $exe -CommandLine $cmd -WorkingDirectory $rathena -LogsRoot $logs -StatePath $statePath
      $started.Add([int]$l.pid)
      Expect-Error $mode.e {Wait-CharGate -CharPid ([int]$l.pid) -CreationTicks ([long]$l.creation_ticks) -ExePath $exe -StdoutPath $l.stdout -StderrPath $l.stderr -CharPort $cp -LoginPort $loginPort -TimeoutMilliseconds 3000}
      if(Alive ([int]$l.pid)){
        $p=Get-CimInstance Win32_Process -Filter "ProcessId=$($l.pid)"
        Stop-CharGraceful -Process $p -ExePath $exe -HelperPath $helper -ResultPath (Join-Path $root ("stop-"+$mode.m+".json")) -CharPort $cp -TimeoutMilliseconds 15000|Out-Null
      }
    }
  }

  $hook=Join-Path $root 'hook.ps1'
  [IO.File]::WriteAllText($hook,@'
param([string]$Stage,[string]$RunId,[string]$ReceiptPath,[string]$Result)
Add-Content -LiteralPath (Join-Path $PSScriptRoot 'hook-calls.txt') -Value "$Stage|$RunId|$Result"
Write-Output 'SECRET-VALUE-0123456789abcdef'
[Console]::Error.WriteLine('SECRET-VALUE-0123456789abcdef')
$f=Join-Path $PSScriptRoot ('hook-'+$Stage+'.mode')
if(Test-Path -LiteralPath $f){$m=[IO.File]::ReadAllText($f).Trim();if($m -eq 'sleep'){Start-Sleep -Seconds 30};exit [int]$m}
exit 0
'@,[Text.UTF8Encoding]::new($false))
  Assert-Case 'hook-contract' {
    $receipt=Join-Path $root 'receipt.json'
    $ok=Invoke-RestartHook -HookScript $hook -Stage 'before_stop' -RunId 'RG-T' -ReceiptPath $receipt -TimeoutMilliseconds 20000
    Require ($ok.status -eq 'PASS' -and $ok.exit_code -eq 0) 'HOOK_PASS'
    Require (([IO.File]::ReadAllText((Join-Path $root 'hook-calls.txt'))).Contains('before_stop|RG-T|')) 'HOOK_ARGS'
    [IO.File]::WriteAllText((Join-Path $root 'hook-while_stopped.mode'),'7')
    $bad=Invoke-RestartHook -HookScript $hook -Stage 'while_stopped' -RunId 'RG-T' -ReceiptPath $receipt -TimeoutMilliseconds 20000
    Require ($bad.status -eq 'FAIL' -and $bad.exit_code -eq 7) 'HOOK_FAIL'
    [IO.File]::WriteAllText((Join-Path $root 'hook-after_ready.mode'),'sleep')
    $slow=Invoke-RestartHook -HookScript $hook -Stage 'after_ready' -RunId 'RG-T' -ReceiptPath $receipt -TimeoutMilliseconds 1500
    Require ($slow.status -eq 'HOOK_TIMEOUT') 'HOOK_TIMEOUT'
    # A timed-out hook is marked, never killed (killing a half-done rotation leaves DB/conf inconsistent and an abandoned mutex).
    Require ($slow.left_running -eq $true) 'HOOK_LEFT_RUNNING_FLAG'
    Require (Alive ([int]$slow.pid)) 'HOOK_WAS_KILLED'
    Stop-Process -Id ([int]$slow.pid) -Force -ErrorAction SilentlyContinue
    Require ($ok.left_running -ne $true -and $bad.left_running -ne $true) 'HOOK_LEFT_RUNNING_FALSE_POSITIVE'
    $fin=Invoke-RestartHook -HookScript $hook -Stage 'finished' -RunId 'RG-T' -ReceiptPath $receipt -Result 'PASS' -TimeoutMilliseconds 20000
    Require (([IO.File]::ReadAllText((Join-Path $root 'hook-calls.txt'))).Contains('finished|RG-T|PASS')) 'HOOK_RESULT_ARG'
    $json=(@($ok,$bad,$slow,$fin)|ConvertTo-Json -Depth 5)
    Require (-not $json.Contains('SECRET-VALUE')) 'HOOK_OUTPUT_RECORDED'
    Expect-Error 'HOOK_STAGE_INVALID' {Invoke-RestartHook -HookScript $hook -Stage 'bogus' -RunId 'RG-T' -ReceiptPath $receipt}
  }

  # Orchestration order and failure handling with recorded operations (no processes).
  function New-Ops([hashtable]$Fail){
    $log=[Collections.Generic.List[string]]::new()
    $o=@{log=$log;fail=$Fail;charAlive=$false;mapAlive=$false;gateCalls=0}
    $o.Ops=@{
      Hook={param($s)$log.Add("hook:$s");if($Fail.ContainsKey("timeout:$s")){return [ordered]@{stage=$s;status='HOOK_TIMEOUT';exit_code=$null;left_running=$true}};if($Fail.ContainsKey("hold:$s")){return [ordered]@{stage=$s;status='FAIL';exit_code=4}};if($Fail.ContainsKey("hook:$s")){return [ordered]@{stage=$s;status='FAIL';exit_code=1}};[ordered]@{stage=$s;status='PASS';exit_code=0}}.GetNewClosure()
      StopMap={$log.Add('stop_map');if($Fail.stop_map){throw 'MAP_DID_NOT_EXIT'};'map stopped'}.GetNewClosure()
      StopChar={$log.Add('stop_char');if($Fail.stop_char){throw 'CHAR_DID_NOT_EXIT'};'char stopped'}.GetNewClosure()
      StartChar={$log.Add('start_char');[pscustomobject]@{pid=42}}.GetNewClosure()
      CharGate={param($l)$log.Add('char_gate');$o.gateCalls++;if($Fail.gate -ge $o.gateCalls){throw 'CHAR_READY_TIMEOUT'};'ready'}.GetNewClosure()
      StopNewChar={param($l)$log.Add('stop_new_char')}.GetNewClosure()
      StartMap={$log.Add('start_map');if($Fail.start_map){throw 'MAP_START_TIMEOUT'};'map ready'}.GetNewClosure()
      CharAlive={$log.Add('char_alive?');$Fail.char_alive -eq $true}.GetNewClosure()
      MapAlive={$log.Add('map_alive?');$Fail.map_alive -eq $true}.GetNewClosure()
    }
    return $o
  }
  function Run-Flow($o,[switch]$NoHook){
    $r=[ordered]@{steps=[ordered]@{};hooks=@()}
    try{Invoke-RestartGroupFlow -Ops $o.Ops -Receipt $r -HasHook:(-not $NoHook) -Save {}}catch{$r.thrown=$_.Exception.Message}
    $r.sequence=($o.log -join ',');return $r
  }
  Assert-Case 'flow-order' {
    $r=Run-Flow (New-Ops @{})
    Require ($r.sequence -eq 'hook:before_stop,stop_map,stop_char,hook:while_stopped,start_char,char_gate,start_map,hook:after_ready,hook:finished') ('ORDER:'+$r.sequence)
    Require ($r.result -eq 'PASS' -and -not $r.thrown) 'RESULT'
    Require (-not $r.char_offline -and -not $r.map_offline) 'OFFLINE_FLAGS'
  }
  Assert-Case 'flow-no-hook' {
    $r=Run-Flow (New-Ops @{}) -NoHook
    Require ($r.sequence -eq 'stop_map,stop_char,start_char,char_gate,start_map') ('ORDER:'+$r.sequence)
    Require ($r.result -eq 'PASS') 'RESULT'
  }
  Assert-Case 'flow-before-stop-hook-fails-nothing-stopped' {
    $r=Run-Flow (New-Ops @{'hook:before_stop'=1})
    Require ($r.sequence -eq 'hook:before_stop,hook:finished') ('ORDER:'+$r.sequence)
    Require ($r.result -eq 'FAIL' -and $r.thrown -eq 'HOOK_BEFORE_STOP_FAILED') 'RESULT'
  }
  Assert-Case 'flow-stop-map-fails-map-alive' {
    $r=Run-Flow (New-Ops @{stop_map=1;map_alive=$true})
    Require ($r.sequence -eq 'hook:before_stop,stop_map,map_alive?,hook:finished') ('ORDER:'+$r.sequence)
    Require ($r.result -eq 'FAIL') 'RESULT'
  }
  Assert-Case 'flow-stop-map-fails-map-gone-restarts-map' {
    $r=Run-Flow (New-Ops @{stop_map=1;map_alive=$false})
    Require ($r.sequence -eq 'hook:before_stop,stop_map,map_alive?,start_map,hook:finished') ('ORDER:'+$r.sequence)
    Require ($r.result -eq 'FAILED_RECOVERED') 'RESULT'
  }
  Assert-Case 'flow-stop-char-fails-char-alive-map-back' {
    $r=Run-Flow (New-Ops @{stop_char=1;char_alive=$true})
    Require ($r.sequence -eq 'hook:before_stop,stop_map,stop_char,char_alive?,start_map,hook:finished') ('ORDER:'+$r.sequence)
    Require ($r.result -eq 'FAILED_RECOVERED' -and $r.recovery -eq 'MAP_RESTARTED_ON_OLD_CHAR') 'RESULT'
  }
  Assert-Case 'flow-stop-char-fails-char-gone-continues' {
    $r=Run-Flow (New-Ops @{stop_char=1;char_alive=$false})
    Require ($r.sequence -eq 'hook:before_stop,stop_map,stop_char,char_alive?,hook:while_stopped,start_char,char_gate,start_map,hook:after_ready,hook:finished') ('ORDER:'+$r.sequence)
    Require ($r.result -eq 'FAILED_RECOVERED') 'RESULT'
  }
  Assert-Case 'flow-while-stopped-hook-fails-service-restored' {
    $r=Run-Flow (New-Ops @{'hook:while_stopped'=1})
    Require ($r.sequence -eq 'hook:before_stop,stop_map,stop_char,hook:while_stopped,start_char,char_gate,start_map,hook:after_ready,hook:finished') ('ORDER:'+$r.sequence)
    Require ($r.result -eq 'HOOK_FAILED' -and $r.hook_failed -eq 'while_stopped') 'RESULT'
  }
  Assert-Case 'flow-gate-fails-with-hook-recovers-once' {
    $r=Run-Flow (New-Ops @{gate=1})
    Require ($r.sequence -eq 'hook:before_stop,stop_map,stop_char,hook:while_stopped,start_char,char_gate,stop_new_char,hook:char_gate_failed,start_char,char_gate,start_map,hook:after_ready,hook:finished') ('ORDER:'+$r.sequence)
    Require ($r.result -eq 'FAILED_RECOVERED') 'RESULT'
  }
  Assert-Case 'flow-gate-fails-twice-map-left-stopped' {
    $r=Run-Flow (New-Ops @{gate=2})
    Require ($r.sequence -eq 'hook:before_stop,stop_map,stop_char,hook:while_stopped,start_char,char_gate,stop_new_char,hook:char_gate_failed,start_char,char_gate,stop_new_char,hook:finished') ('ORDER:'+$r.sequence)
    Require ($r.result -eq 'FAIL' -and $r.map_left_stopped -eq $true -and $r.thrown -eq 'CHAR_READY_TIMEOUT') 'RESULT'
  }
  Assert-Case 'flow-gate-fails-no-hook-no-retry' {
    $r=Run-Flow (New-Ops @{gate=1}) -NoHook
    Require ($r.sequence -eq 'stop_map,stop_char,start_char,char_gate,stop_new_char') ('ORDER:'+$r.sequence)
    Require ($r.result -eq 'FAIL' -and $r.map_left_stopped -eq $true) 'RESULT'
  }
  Assert-Case 'flow-while-stopped-hook-timeout-stays-stopped' {
    # The hook may still be running (e.g. mid-rotation): never start char on top of it.
    $r=Run-Flow (New-Ops @{'timeout:while_stopped'=1})
    Require ($r.sequence -eq 'hook:before_stop,stop_map,stop_char,hook:while_stopped,hook:finished') ('ORDER:'+$r.sequence)
    Require ($r.result -eq 'FAIL' -and $r.map_left_stopped -eq $true -and $r.thrown -eq 'HOOK_WHILE_STOPPED_TIMEOUT') 'RESULT'
    Require ($r.next_step -eq 'WAIT_HOOK_EXIT_CHECK_ITS_EFFECT_THEN_RESUME') ('NEXT:'+$r.next_step)
  }
  Assert-Case 'flow-while-stopped-hook-hold-stays-stopped' {
    # exit 4 = the hook could not put the old state back (e.g. rotation restore failed): starting char would use
    # values that may disagree, so map and char stay stopped and the run escalates (hook backups are kept).
    $r=Run-Flow (New-Ops @{'hold:while_stopped'=1})
    Require ($r.sequence -eq 'hook:before_stop,stop_map,stop_char,hook:while_stopped,hook:finished') ('ORDER:'+$r.sequence)
    Require ($r.result -eq 'FAIL' -and $r.map_left_stopped -eq $true -and $r.char_offline -eq $true -and $r.map_offline -eq $true -and $r.thrown -eq 'HOOK_WHILE_STOPPED_HOLD' -and $r.hook_hold -eq 'while_stopped') 'RESULT'
    Require ($r.next_step -eq 'STOPPED_HOOK_HOLD_ESCALATE') ('NEXT:'+$r.next_step)
  }
  Assert-Case 'flow-gate-fails-hook-hold-escalates' {
    $r=Run-Flow (New-Ops @{gate=1;'hold:char_gate_failed'=1})
    Require ($r.sequence -eq 'hook:before_stop,stop_map,stop_char,hook:while_stopped,start_char,char_gate,stop_new_char,hook:char_gate_failed,hook:finished') ('ORDER:'+$r.sequence)
    Require ($r.result -eq 'FAIL' -and $r.map_left_stopped -eq $true -and $r.char_offline -eq $true -and $r.hook_hold -eq 'char_gate_failed') 'RESULT'
    Require ($r.next_step -eq 'STOPPED_HOOK_HOLD_ESCALATE') ('NEXT:'+$r.next_step)
  }
  Assert-Case 'flow-after-ready-hook-timeout-flags-left-running' {
    $r=Run-Flow (New-Ops @{'timeout:after_ready'=1})
    Require ($r.result -eq 'HOOK_FAILED' -and $r.hook_failed -eq 'after_ready') 'RESULT'
    Require ($r.next_step -eq 'WAIT_HOOK_EXIT_CHECK_ITS_EFFECT_THEN_RESUME') ('NEXT:'+$r.next_step)
  }
  Assert-Case 'receipt-next-step-guide' {
    $p=Run-Flow (New-Ops @{})
    Require ($p.next_step -eq 'NONE' -and -not $p.recheck_required) 'PASS_NEXT'
    $n=Run-Flow (New-Ops @{gate=1}) -NoHook
    Require ($n.next_step -eq 'RESUME_AFTER_RECHECK' -and $n.recheck_required -eq $true) ('NOHOOK_GATE:'+$n.next_step)
    $h=Run-Flow (New-Ops @{gate=2})
    Require ($h.next_step -eq 'UNDO_HOOK_CHANGE_THEN_RESUME' -and $h.recheck_required -eq $true) ('HOOK_GATE:'+$h.next_step)
    $f=Run-Flow (New-Ops @{'hook:while_stopped'=1})
    Require ($f.next_step -eq 'SERVICE_UP_CHECK_HOOK_EFFECT' -and $f.recheck_required -eq $true) ('HOOKFAILED:'+$f.next_step)
    $m=Run-Flow (New-Ops @{stop_map=1;map_alive=$true})
    Require ($m.next_step -eq 'RECHECK_PROCESSES_AND_PORTS_THEN_PREFLIGHT_RESUME_IF_MISSING' -and $m.recheck_required -eq $true) ('STOPMAP:'+$m.next_step)
    $c=Run-Flow (New-Ops @{stop_char=1;char_alive=$true})
    Require ($c.next_step -eq 'RECHECK_PROCESSES_AND_PORTS' -and $c.recheck_required -eq $true) ('RECOVERED:'+$c.next_step)
  }
  Assert-Case 'flow-start-map-fails' {
    $r=Run-Flow (New-Ops @{start_map=1})
    Require ($r.sequence -eq 'hook:before_stop,stop_map,stop_char,hook:while_stopped,start_char,char_gate,start_map,hook:finished') ('ORDER:'+$r.sequence)
    Require ($r.result -eq 'FAIL' -and $r.thrown -eq 'MAP_START_TIMEOUT') 'RESULT'
  }
  Assert-Case 'flow-after-ready-hook-fails' {
    $r=Run-Flow (New-Ops @{'hook:after_ready'=1})
    Require ($r.result -eq 'HOOK_FAILED' -and $r.hook_failed -eq 'after_ready' -and -not $r.thrown) 'RESULT'
  }
  # ---- E9 (control ruling 2026-10-19): restart-group no longer launches the map itself; it runs restart-map.ps1 (start-map / preflight)
  $toolAst=[Management.Automation.Language.Parser]::ParseFile((Join-Path $here 'restart-group.ps1'),[ref]$null,[ref]$null)
  $libAst=[Management.Automation.Language.Parser]::ParseFile((Join-Path $here 'char-lifecycle.lib.ps1'),[ref]$null,[ref]$null)
  function Get-Cmds($ast,[string]$Name){@($ast.FindAll({param($n)$n -is [Management.Automation.Language.CommandAst] -and $n.GetCommandName() -eq $Name},$true))}
  function Get-ParamText($cmd,[string]$Param){
    $els=@($cmd.CommandElements);for($i=0;$i -lt $els.Count;$i++){
      if($els[$i] -is [Management.Automation.Language.CommandParameterAst] -and $els[$i].ParameterName -eq $Param){
        if($els[$i].Argument){return $els[$i].Argument.Extent.Text}
        if($i+1 -lt $els.Count){return $els[$i+1].Extent.Text}
      }
    }
    return $null
  }
  Assert-Case 'e9-group-never-triggers-the-canonical-map-task' {
    # The only Start-ScheduledTask calls left in the group tool are the temporary signal helpers (stop / probe); none names $MapTaskName.
    foreach($ast in @($toolAst,$libAst)){
      foreach($c in (Get-Cmds $ast 'Start-ScheduledTask')){
        $name=Get-ParamText $c 'TaskName'
        Require ($name -eq '$sig.name') ('MAP_TASK_TRIGGERED_DIRECTLY:'+$c.Extent.Text)
      }
    }
    Require ((Get-Cmds $toolAst 'Start-ScheduledTask').Count -eq 2) 'SIGNAL_TASK_STARTS_CHANGED'
    $src=[IO.File]::ReadAllText((Join-Path $here 'restart-group.ps1'))
    Require ($src -notmatch 'Get-MapReplacementByPath') 'OWN_LAUNCH_DETECTION_REMAINS'
  }
  Assert-Case 'e9-group-start-map-is-the-restart-map-start-path-under-its-own-lock' {
    $fn=$toolAst.FindAll({param($n)$n -is [Management.Automation.Language.FunctionDefinitionAst] -and $n.Name -eq 'Start-Map'},$true)
    Require ($fn.Count -eq 1) 'START_MAP_FUNCTION_MISSING'
    $calls=Get-Cmds $fn[0] 'Invoke-RestartMapChild'
    Require ($calls.Count -eq 1) 'START_MAP_DOES_NOT_DELEGATE'
    Require ((Get-ParamText $calls[0] 'Action') -eq 'start-map') 'WRONG_DELEGATED_ACTION'
    Require ((Get-ParamText $calls[0] 'GroupLockPid') -eq '$PID') 'GROUP_LOCK_PID_NOT_PASSED'
    Require ((Get-ParamText $calls[0] 'ProductionRoot') -eq '$ProductionRoot') 'ROOT_NOT_PASSED'
  }
  Assert-Case 'e9-group-preflight-delegates-the-item-db-preflight-and-requires-the-v3-contract' {
    $pf=$toolAst.FindAll({param($n)$n -is [Management.Automation.Language.FunctionDefinitionAst] -and $n.Name -eq 'Assert-Preflight'},$true)
    $calls=Get-Cmds $pf[0] 'Invoke-RestartMapChild'
    Require ($calls.Count -eq 1 -and (Get-ParamText $calls[0] 'Action') -eq 'preflight' -and -not (Get-ParamText $calls[0] 'GroupLockPid')) 'PREFLIGHT_NOT_DELEGATED'
    $tasks=@(Get-Cmds $toolAst 'Assert-MapTask');Require ($tasks.Count -ge 2) 'ASSERT_MAP_TASK_CALLS_MISSING'
    foreach($c in $tasks){Require ((Get-ParamText $c 'ExpectedContract') -eq 'V3') ('V2_CONTRACT_STILL_ACCEPTED:'+$c.Extent.Text)}
  }
  Assert-Case 'e9-child-runner-passes-exactly-the-documented-arguments' {
    $seen=@{}
    $ok={param($ps,$arguments,$err)$seen.args=@($arguments);$seen.ps=$ps;return @{exit_code=0;out=(@{ready=$true;action='start-map';new_map_pid=9002;ticket_id=('a'*32);receipt_path='r.json'}|ConvertTo-Json)}}
    $r=Invoke-RestartMapChild -Action start-map -ProductionRoot 'C:\prod root\ro-stack' -EvidenceName 'group-RG-1-start' -ReadyTimeoutSeconds 17 -GroupLockPid 4321 -RunRoot $logs -Runner $ok
    Require ($r.info.new_map_pid -eq 9002) 'INFO_NOT_RETURNED'
    $joined=$seen.args -join ' '
    Require ($joined -eq ('-NoProfile -NonInteractive -ExecutionPolicy Bypass -File C:\prod root\ro-stack\ops\ro-stack\restart-map.ps1 -Action start-map -ProductionRoot C:\prod root\ro-stack -EvidenceName group-RG-1-start -ReadyTimeoutSeconds 17 -GroupLockPid 4321')) ('ARGUMENTS:'+$joined)
    $r2=Invoke-RestartMapChild -Action preflight -ProductionRoot 'C:\prod root\ro-stack' -EvidenceName 'group-RG-1-pre' -RunRoot $logs -Runner $ok
    Require (($seen.args -join ' ') -notmatch 'GroupLockPid') 'PREFLIGHT_GOT_A_GROUP_LOCK'
    Expect-Error 'CHILD_GROUP_LOCK_ONLY_FOR_START_MAP' {Invoke-RestartMapChild -Action preflight -ProductionRoot 'C:\x' -EvidenceName 'e' -GroupLockPid 5 -RunRoot $logs -Runner $ok}
    Expect-Error 'CHILD_GROUP_LOCK_REQUIRED' {Invoke-RestartMapChild -Action start-map -ProductionRoot 'C:\x' -EvidenceName 'e' -RunRoot $logs -Runner $ok}
  }
  Assert-Case 'e9-child-result-handling-fails-closed' {
    $mk={param($code,$out)return {param($ps,$arguments,$err)return @{exit_code=$code;out=$out}}.GetNewClosure()}
    $call={param($runner)Invoke-RestartMapChild -Action start-map -ProductionRoot (Join-Path $root 'rt') -EvidenceName 'group-RG-9-start' -GroupLockPid 7 -RunRoot $logs -Runner $runner}
    # not ready although exit 0
    Expect-Error 'MAP_START_CHILD_NOT_READY' {& $call (& $mk 0 (@{ready=$false;action='start-map'}|ConvertTo-Json))}
    # unreadable output
    Expect-Error 'MAP_START_CHILD_RESULT_UNREADABLE' {& $call (& $mk 0 'not json')}
    Expect-Error 'MAP_START_CHILD_RESULT_UNREADABLE' {& $call (& $mk 0 '')}
    # exit code wins over a ready=true body
    Expect-Error 'MAP_START_CHILD_FAILED:exit=3' {& $call (& $mk 3 (@{ready=$true;action='start-map'}|ConvertTo-Json))}
    # a non-zero exit carries the child's own error code from its receipt (the child throws, so stdout is empty)
    $dir=Join-Path $root 'rt\.local\ro-stack\logs';[IO.Directory]::CreateDirectory($dir)|Out-Null
    [IO.File]::WriteAllText((Join-Path $dir 'group-RG-9-start-aaaa.json'),(@{ready=$false;error='MAP_ITEMDB_LOAD_ERRORS:db/re/item_db_etc.yml';recovery='UNQUALIFIED_MAP_KILLED'}|ConvertTo-Json))
    Expect-Error 'MAP_ITEMDB_LOAD_ERRORS' {& $call (& $mk 1 '')}
    # no receipt at all: the first stderr line is the reason, never a silent success
    Remove-Item -LiteralPath (Join-Path $dir 'group-RG-9-start-aaaa.json')
    $errRunner={param($ps,$arguments,$err)[IO.File]::WriteAllText($err,"START_MAP_GROUP_LOCK_NOT_HELD`r`nat line 1");return @{exit_code=1;out=''}}
    Expect-Error 'START_MAP_GROUP_LOCK_NOT_HELD' {& $call $errRunner}
    Expect-Error 'MAP_START_CHILD_FAILED:exit=1' {& $call (& $mk 1 '')}
    # a runner that throws is a failure, not a success
    Expect-Error 'MAP_START_CHILD_FAILED' {& $call {param($ps,$arguments,$err)throw 'boom'}}
  }
  Assert-Case 'e9-real-restart-map-process-accepts-start-map-and-its-group-lock-argument' {
    # Real child process, real restart-map.ps1 and libraries, an empty fixture root: it must get past parameter binding and refuse
    # for a runtime reason (no mock can show that the argument names the group tool passes exist on the script).
    $fx=Join-Path $root 'smoke';$ops=Join-Path $fx 'ops\ro-stack';[IO.Directory]::CreateDirectory($ops)|Out-Null
    foreach($f in @(Get-ChildItem -LiteralPath $here -Filter '*.ps1' -File)){Copy-Item -LiteralPath $f.FullName -Destination $ops}
    $msg=$null;try{Invoke-RestartMapChild -Action start-map -ProductionRoot $fx -EvidenceName 'group-smoke-start' -GroupLockPid 99999 -RunRoot $logs|Out-Null}catch{$msg=$_.Exception.Message}
    # exactly the child's own refusal code (an empty fixture root has no policy), never a wrapper/runner failure
    Require ($msg -ceq 'ITEMDB_POLICY_MISSING') ('REAL_CHILD_REFUSAL_CODE_LOST:'+$msg)
    Require ($msg -notmatch 'ParameterBinding|Cannot validate argument|parameter cannot be found|does not belong to the set') ('ARGUMENT_BINDING_FAILED:'+$msg)
    $msg2=$null;try{Invoke-RestartMapChild -Action preflight -ProductionRoot $fx -EvidenceName 'group-smoke-pre' -RunRoot $logs|Out-Null}catch{$msg2=$_.Exception.Message}
    Require ($msg2 -ceq 'ITEMDB_POLICY_MISSING') ('PREFLIGHT_REFUSAL_CODE_LOST:'+$msg2)
  }
  # ---- the default runner is a real process with captured streams: stderr must never become an exception under $ErrorActionPreference='Stop',
  # a hung child must end the wait (the group worker holds lifecycle.lock), and paths with spaces must survive.
  function New-StubProd([string]$Name,[string]$StubBody){
    $dir=Join-Path $root $Name;$ops=Join-Path $dir 'ops\ro-stack'
    [IO.Directory]::CreateDirectory($ops)|Out-Null
    [IO.File]::WriteAllText((Join-Path $ops 'restart-map.ps1'),$StubBody)
    return $dir
  }
  Assert-Case 'e9-default-runner-child-stderr-and-exit-code-under-stop' {
    $prod=New-StubProd 'stub prod fail' "[Console]::Error.WriteLine('STUB_FAIL_CODE:detail then words'); exit 3"
    Expect-Error 'STUB_FAIL_CODE:detail' {Invoke-RestartMapChild -Action start-map -ProductionRoot $prod -EvidenceName 'group-stub-fail' -GroupLockPid 7 -RunRoot $logs}
    $prod2=New-StubProd 'stub prod noisy' "[Console]::Error.WriteLine('WARNING: harmless noise'); '{`"ready`":true,`"action`":`"start-map`",`"new_map_pid`":4,`"ticket_id`":`"tk`"}'; exit 0"
    $r=Invoke-RestartMapChild -Action start-map -ProductionRoot $prod2 -EvidenceName 'group-stub-ok' -GroupLockPid 7 -RunRoot $logs
    Require ($r.info.new_map_pid -eq 4 -and $r.info.ticket_id -ceq 'tk') 'success with stderr noise lost the result'
    $prod3=New-StubProd 'stub prod silent fail' 'exit 5'
    Expect-Error 'MAP_START_CHILD_FAILED:exit=5' {Invoke-RestartMapChild -Action preflight -ProductionRoot $prod3 -EvidenceName 'group-stub-silent' -RunRoot $logs}
    Require (@(Get-ChildItem -LiteralPath $logs -Filter 'group-stub-*' -File -ErrorAction SilentlyContinue).Count -eq 0) 'child capture files were left behind'
  }
  Assert-Case 'e9-default-runner-hung-child-ends-the-wait-with-its-pid' {
    $prod=New-StubProd 'stub prod hang' "Set-Content -LiteralPath (Join-Path `$PSScriptRoot 'stub.pid') -Value `$PID; Start-Sleep -Seconds 60"
    $msg=$null;$w=[Diagnostics.Stopwatch]::StartNew()
    try{Invoke-RestartMapChild -Action start-map -ProductionRoot $prod -EvidenceName 'group-stub-hang' -GroupLockPid 7 -RunRoot $logs -TimeoutMilliseconds 2500|Out-Null}catch{$msg=$_.Exception.Message}
    $pidFile=Join-Path $prod 'ops\ro-stack\stub.pid'
    $stubPid=if(Test-Path -LiteralPath $pidFile){[int]([IO.File]::ReadAllText($pidFile).Trim())}else{0}
    try{
      Require ($msg -and $msg -match '^MAP_START_CHILD_TIMEOUT:pid=(\d+)$') ('hung child was not reported: '+$msg)
      Require ([int]$Matches[1] -eq $stubPid -and $stubPid -gt 0) 'timeout message names another pid'
      Require ($w.Elapsed.TotalSeconds -lt 20) ('the wait was not bounded: '+$w.Elapsed.TotalSeconds)
      # the child is left running on purpose (a half-done map start must not be killed from outside); the group records it
      Require ([bool](Get-CimInstance Win32_Process -Filter "ProcessId=$stubPid")) 'the hung child was killed by the runner'
    }finally{
      $p=Get-CimInstance Win32_Process -Filter "ProcessId=$stubPid"
      if($p -and $p.CommandLine -like ('*'+(Join-Path $prod 'ops\ro-stack\restart-map.ps1')+'*')){Stop-Process -Id $stubPid -Force}
    }
  }
  # ---- self identity: the lock-holder proof in start-map needs this process to run restart-group.ps1 of the same root by absolute path.
  Assert-Case 'e9-group-self-command-line-is-checked-before-anything-stops' {
    $prod='C:\prod root\ro-stack';$abs=Join-Path $prod 'ops\ro-stack\restart-group.ps1'
    foreach($ok in @(('powershell.exe -NoProfile -File "'+$abs+'" -Action restart -Worker'),('powershell.exe -File '+$abs+' -Action restart'),('"C:\Windows\System32\WindowsPowerShell\v1.0\powershell.exe" -NoProfile -NonInteractive -File "'+$abs.ToUpper()+'"'))){
      Require (Test-RestartGroupCommandLine -CommandLine $ok -ProductionRoot $prod) ('rejected a valid command line: '+$ok)
    }
    foreach($bad in @('powershell.exe','powershell.exe -NoProfile -File .\ops\ro-stack\restart-group.ps1 -Action restart','powershell.exe -File "C:\elsewhere\ops\ro-stack\restart-group.ps1"',('powershell.exe -File "'+$abs+'.bak"'),('powershell.exe -File "'+$abs+'x"'),('powershell.exe -File x'+$abs),$null,'')){
      Require (-not (Test-RestartGroupCommandLine -CommandLine $bad -ProductionRoot $prod)) ('accepted a bad command line: '+$bad)
    }
    $fn=$toolAst.FindAll({param($n)$n -is [Management.Automation.Language.FunctionDefinitionAst] -and $n.Name -eq 'Assert-GroupSelfIdentity'},$true)
    Require ($fn.Count -eq 1 -and (Get-Cmds $fn[0] 'Test-RestartGroupCommandLine').Count -eq 1) 'Assert-GroupSelfIdentity does not use the shared check'
    $pf=$toolAst.FindAll({param($n)$n -is [Management.Automation.Language.FunctionDefinitionAst] -and $n.Name -eq 'Assert-Preflight'},$true)
    Require ((Get-Cmds $pf[0] 'Assert-GroupSelfIdentity').Count -eq 1) 'preflight does not check the tool identity'
    $src=[IO.File]::ReadAllText((Join-Path $here 'restart-group.ps1'))
    Require ($src -match "(?s)'resume'\{.{0,400}Assert-GroupSelfIdentity") 'resume does not check the tool identity before starting anything'
  }
  $login.Stop()
}finally{
  foreach($id in $started){
    $p=Get-CimInstance Win32_Process -Filter "ProcessId=$id"
    # Only fixture executables under this test's temp root are ever terminated.
    if($p -and $p.ExecutablePath -and $p.ExecutablePath.StartsWith($root,[StringComparison]::OrdinalIgnoreCase)){Stop-Process -Id $id -Force -ErrorAction SilentlyContinue}
  }
  if([RgTestJob]::Job -ne [IntPtr]::Zero){[RgTestJob]::Kill()}
  Start-Sleep -Milliseconds 300
  Remove-Item -LiteralPath $root -Recurse -Force -ErrorAction SilentlyContinue
}
$summary=[ordered]@{status='PASS';cases=$results.Count;names=@($results)}
if($EvidencePath){[IO.File]::WriteAllText($EvidencePath,($summary|ConvertTo-Json -Depth 4),[Text.UTF8Encoding]::new($false))}
"RESTART_GROUP_TESTS_PASS cases=$($results.Count)"
