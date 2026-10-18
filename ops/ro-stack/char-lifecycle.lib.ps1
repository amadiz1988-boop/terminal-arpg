# G8L-211 P3: char-server lifecycle for restart-group.ps1. Side-effect-free on import.
# Production and isolated runtimes share one machine, so every process lookup is by exact executable path.
# Char is started DETACHED: a CIM (WmiPrvSE) worker outside the caller's job creates it with its own hidden
# console and file-backed stdout/stderr, publishes state.json, and exits. The script that asked for the start
# can then be terminated (10/16 03:22 incident, d1-group/clog-result-0335.md) without char going with it.
. (Join-Path $PSScriptRoot 'restart-map.lib.ps1')

$RestartHookStages=@('before_stop','while_stopped','char_gate_failed','after_ready','finished')
# Hook exit code on while_stopped/char_gate_failed meaning "could not put the old state back (values may disagree):
# do not start char, keep map and char stopped, escalate". Every other non-zero exit is an ordinary failure.
$RestartHookHoldExitCode=4

function Initialize-CharLifecycleNative {
  if('CharLifecycleNative' -as [type]){return}
  Add-Type -TypeDefinition @'
using System;
using System.ComponentModel;
using System.Diagnostics;
using System.Runtime.InteropServices;
using System.Text;
public static class CharLifecycleNative {
  [StructLayout(LayoutKind.Sequential)] struct SA { public int size; public IntPtr descriptor; public int inherit; }
  [StructLayout(LayoutKind.Sequential, CharSet=CharSet.Unicode)] struct SI {
    public int cb; public string reserved, desktop, title;
    public uint x,y,xSize,ySize,xChars,yChars,fill,flags;
    public short show, reservedSize; public IntPtr reserved2,input,output,error;
  }
  [StructLayout(LayoutKind.Sequential)] struct PI { public IntPtr process,thread; public uint pid,tid; }
  [DllImport("kernel32.dll",CharSet=CharSet.Unicode,SetLastError=true)]
  static extern IntPtr CreateFile(string name,uint access,uint share,ref SA sa,uint disposition,uint flags,IntPtr template);
  [DllImport("kernel32.dll",CharSet=CharSet.Unicode,SetLastError=true)]
  static extern bool CreateProcess(string app,StringBuilder command,IntPtr pa,IntPtr ta,bool inherit,uint flags,IntPtr env,string cwd,ref SI si,out PI pi);
  [DllImport("kernel32.dll")] static extern bool CloseHandle(IntPtr handle);
  [DllImport("kernel32.dll",SetLastError=true)] static extern bool IsProcessInJob(IntPtr process,IntPtr job,out bool result);
  const uint CREATE_NEW_CONSOLE=0x10;
  static IntPtr Open(string name,uint access,uint disposition,ref SA sa) {
    IntPtr h=CreateFile(name,access,3,ref sa,disposition,0x80,IntPtr.Zero);
    if(h==new IntPtr(-1)) throw new Win32Exception(Marshal.GetLastWin32Error(),"CreateFile "+name);
    return h;
  }
  // Same shape as Start-Process -WindowStyle Hidden -Redirect* (ro-stack.ps1 Start-Stack): own console, SW_HIDE,
  // stdin NUL, new stdout/stderr files, environment inherited from this (detached) worker.
  public static int Start(string exe,string commandLine,string cwd,string stdout,string stderr) {
    SA sa=new SA {size=Marshal.SizeOf(typeof(SA)),inherit=1};
    IntPtr input=IntPtr.Zero,output=IntPtr.Zero,error=IntPtr.Zero;
    PI pi=new PI();
    try {
      input=Open("NUL",0x80000000,3,ref sa);
      output=Open(stdout,0x40000000,1,ref sa);
      error=Open(stderr,0x40000000,1,ref sa);
      SI si=new SI {cb=Marshal.SizeOf(typeof(SI)),flags=0x101,show=0,input=input,output=output,error=error};
      if(!CreateProcess(exe,new StringBuilder(commandLine),IntPtr.Zero,IntPtr.Zero,true,CREATE_NEW_CONSOLE,IntPtr.Zero,cwd,ref si,out pi))
        throw new Win32Exception(Marshal.GetLastWin32Error(),"CreateProcess char");
      return (int)pi.pid;
    } finally {
      if(pi.thread!=IntPtr.Zero) CloseHandle(pi.thread);
      if(pi.process!=IntPtr.Zero) CloseHandle(pi.process);
      if(input!=IntPtr.Zero) CloseHandle(input);
      if(output!=IntPtr.Zero) CloseHandle(output);
      if(error!=IntPtr.Zero) CloseHandle(error);
    }
  }
  public static bool InAnyJob(int pid) {
    using(Process p=Process.GetProcessById(pid)) {
      bool r; if(!IsProcessInJob(p.Handle,IntPtr.Zero,out r)) throw new Win32Exception(Marshal.GetLastWin32Error(),"IsProcessInJob");
      return r;
    }
  }
}
'@
}

function Test-CharProcessInJob([int]$ProcessId){Initialize-CharLifecycleNative;return [CharLifecycleNative]::InAnyJob($ProcessId)}

function Get-RuntimeProcess {
  # All live processes whose executable is exactly $ExePath (a same-named exe elsewhere never matches).
  param([Parameter(Mandatory=$true)][string]$ExePath)
  $full=[IO.Path]::GetFullPath($ExePath)
  $leaf=[IO.Path]::GetFileName($full).Replace("'","''")
  @(Get-CimInstance Win32_Process -Filter "Name='$leaf'"|Where-Object {
    $_.ExecutablePath -and [IO.Path]::GetFullPath([string]$_.ExecutablePath) -ieq $full
  })
}

function Test-CharCommandLine {
  # Only the canonical form (ro-stack.ps1 Start-Stack / Start-Process): the quoted exe path, no arguments.
  param([AllowNull()][string]$CommandLine,[Parameter(Mandatory=$true)][string]$ExePath)
  if([string]::IsNullOrWhiteSpace($CommandLine)){return $false}
  return ($CommandLine.Trim() -ieq ('"'+[IO.Path]::GetFullPath($ExePath)+'"'))
}

function Write-CharLaunchFile([string]$Path,[object]$Value){
  $pending=$Path+'.'+[guid]::NewGuid().ToString('N')+'.partial'
  [IO.File]::WriteAllText($pending,($Value|ConvertTo-Json -Depth 8),[Text.UTF8Encoding]::new($false))
  [IO.File]::Move($pending,$Path)
}

function Publish-CharState {
  # Re-read immediately before publication (map-launcher.ps1 pattern) and replace only the char entry.
  param([string]$StatePath,[int]$CharId,[string]$ExePath,[string]$Stdout,[string]$Stderr)
  $state=Get-Content -LiteralPath $StatePath -Encoding UTF8 -Raw|ConvertFrom-Json
  $entries=@($state.processes|Where-Object name -ne 'char')
  $entries+=[pscustomobject]@{name='char';id=$CharId;path=$ExePath;stdout=$Stdout;stderr=$Stderr}
  $state.processes=$entries
  $pending=$StatePath+'.'+[guid]::NewGuid().ToString('N')+'.pending'
  try{
    [IO.File]::WriteAllText($pending,($state|ConvertTo-Json -Depth 20),[Text.UTF8Encoding]::new($false))
    [IO.File]::Replace($pending,$StatePath,[NullString]::Value)
  }finally{if(Test-Path -LiteralPath $pending){Remove-Item -LiteralPath $pending}}
}

function Start-CharDetached {
  # Returns the launch evidence once char exists and state.json names it. Readiness is Wait-CharGate's job.
  param(
    [Parameter(Mandatory=$true)][string]$ExePath,
    [Parameter(Mandatory=$true)][string]$CommandLine,
    [Parameter(Mandatory=$true)][string]$WorkingDirectory,
    [Parameter(Mandatory=$true)][string]$LogsRoot,
    [Parameter(Mandatory=$true)][string]$StatePath,
    [ValidateRange(1000,60000)][int]$TimeoutMilliseconds=15000
  )
  if(-not (Test-CharCommandLine -CommandLine $CommandLine -ExePath $ExePath)){throw 'CHAR_COMMAND_LINE_NOT_CANONICAL'}
  if(-not (Test-Path -LiteralPath $ExePath -PathType Leaf) -or -not (Test-Path -LiteralPath $WorkingDirectory -PathType Container)){throw 'CHAR_LAUNCH_PATH_INVALID'}
  $token=[guid]::NewGuid().ToString('N')
  $stamp=(Get-Date -Format 'yyyyMMdd-HHmmss')+'-'+$token.Substring(0,8)
  $base=Join-Path $LogsRoot ('char-launch-'+$token)
  $request=[ordered]@{token=$token;exe=[IO.Path]::GetFullPath($ExePath);command_line=$CommandLine;cwd=[IO.Path]::GetFullPath($WorkingDirectory);
    stdout=(Join-Path $LogsRoot ($stamp+'-char.out.log'));stderr=(Join-Path $LogsRoot ($stamp+'-char.err.log'));state=$StatePath;
    started=$base+'.started.json';failed=$base+'.failed.json';deadline_utc_ticks=[datetime]::UtcNow.AddMilliseconds($TimeoutMilliseconds).Ticks}
  $requestPath=$base+'.request.json'
  Write-CharLaunchFile $requestPath $request
  try{
    $lib=$PSCommandPath.Replace("'","''")
    $script=". '$lib'; Invoke-CharLaunchWorker -RequestPath '"+$requestPath.Replace("'","''")+"'"
    $shell=Join-Path $env:SystemRoot 'System32\WindowsPowerShell\v1.0\powershell.exe'
    $command='"'+$shell+'" -NoProfile -NonInteractive -ExecutionPolicy Bypass -EncodedCommand '+[Convert]::ToBase64String([Text.Encoding]::Unicode.GetBytes($script))
    # Canonical starts set PERSISTENT_AGENT_* only for map (ro-stack.ps1 Start-Stack, map-launcher.ps1); char never inherits them.
    $environment=[string[]]@(Get-ChildItem Env:|Where-Object {$_.Name -notlike 'PERSISTENT_AGENT_*'}|ForEach-Object {$_.Name+'='+$_.Value})
    # CREATE_NO_WINDOW|CREATE_UNICODE_ENVIRONMENT for the short-lived worker; char gets its own console from the worker.
    $startup=New-CimInstance -ClassName Win32_ProcessStartup -ClientOnly -Property @{ShowWindow=[uint16]0;CreateFlags=[uint32]0x08000400;EnvironmentVariables=$environment}
    $created=Invoke-CimMethod -ClassName Win32_Process -MethodName Create -Arguments @{CommandLine=$command;CurrentDirectory=$request.cwd;ProcessStartupInformation=$startup}
    if($created.ReturnValue -ne 0){throw ('CHAR_LAUNCHER_CREATE_FAILED:'+$created.ReturnValue)}
    $worker=$null
    try{$worker=Get-Process -Id $created.ProcessId -ErrorAction Stop}catch{}
    # Event wait on the worker handle (it exits right after publishing); no file polling.
    if($worker){if(-not $worker.WaitForExit($TimeoutMilliseconds)){throw 'CHAR_LAUNCHER_TIMEOUT'};$worker.Dispose()}
    if(Test-Path -LiteralPath $request.failed){throw ('CHAR_LAUNCH_FAILED:'+([IO.File]::ReadAllText($request.failed)|ConvertFrom-Json).error)}
    if(-not (Test-Path -LiteralPath $request.started)){throw 'CHAR_LAUNCH_RESULT_MISSING'}
    $evidence=[IO.File]::ReadAllText($request.started)|ConvertFrom-Json
    if($evidence.token -cne $token -or [int]$evidence.worker_pid -ne [int]$created.ProcessId){throw 'CHAR_LAUNCH_EVIDENCE_UNBOUND'}
    if($evidence.char_in_job -ne $false -or $evidence.worker_in_job -ne $false){throw 'CHAR_LAUNCH_NOT_INDEPENDENT'}
    $live=Get-CimInstance Win32_Process -Filter "ProcessId=$([int]$evidence.pid)"
    if($live -and (Compare-MapProcessIdentity -Process $live -ExpectedPath $request.exe -ExpectedCreationTicks ([long]$evidence.creation_ticks)) -eq 'Different'){throw 'CHAR_LAUNCH_IDENTITY_MISMATCH'}
    $evidence|Add-Member -NotePropertyName mechanism -NotePropertyValue 'LOCAL_CIM_WIN32_PROCESS_CREATE' -Force
    return $evidence
  }finally{
    foreach($f in @($requestPath,$request.started,$request.failed)){if(Test-Path -LiteralPath $f){Remove-Item -LiteralPath $f}}
  }
}

function Invoke-CharLaunchWorker {
  # Runs in the CIM-created worker (parent WmiPrvSE, outside every caller job). Never waits for char.
  param([Parameter(Mandatory=$true)][string]$RequestPath)
  $ErrorActionPreference='Stop'
  $r=[IO.File]::ReadAllText($RequestPath)|ConvertFrom-Json
  try{
    if([datetime]::UtcNow.Ticks -ge [long]$r.deadline_utc_ticks){throw 'CHAR_LAUNCH_DEADLINE_PASSED'}
    if(Test-CharProcessInJob $PID){throw 'CHAR_LAUNCHER_IN_JOB'}
    if(@(Get-RuntimeProcess -ExePath $r.exe).Count){throw 'CHAR_ALREADY_RUNNING'}
    foreach($p in @($r.stdout,$r.stderr)){if(Test-Path -LiteralPath $p){throw 'CHAR_LOG_ALREADY_EXISTS'}}
    Initialize-CharLifecycleNative
    $id=[CharLifecycleNative]::Start($r.exe,$r.command_line,$r.cwd,$r.stdout,$r.stderr)
    # Publish before anything else so an interrupted caller still finds the new char.
    Publish-CharState -StatePath $r.state -CharId $id -ExePath $r.exe -Stdout $r.stdout -Stderr $r.stderr
    $p=Get-CimInstance Win32_Process -Filter "ProcessId=$id"
    # A char that dies at once (bad conf) is still a launch: the gate reports CHAR_EXITED with its logs.
    $inJob=$false;try{if($p){$inJob=Test-CharProcessInJob $id}}catch{if(Get-CimInstance Win32_Process -Filter "ProcessId=$id"){throw}}
    Write-CharLaunchFile $r.started ([ordered]@{token=$r.token;pid=$id;creation_ticks=$(if($p){([datetime]$p.CreationDate).ToUniversalTime().Ticks}else{0});
      session=$(if($p){[int]$p.SessionId}else{-1});parent_pid=$(if($p){[int]$p.ParentProcessId}else{$PID});command_line=$(if($p){[string]$p.CommandLine}else{$r.command_line});
      cwd=$r.cwd;stdout=$r.stdout;stderr=$r.stderr;exited_at_start=(-not $p);
      worker_pid=$PID;worker_in_job=$false;char_in_job=$inJob;started_utc=[datetime]::UtcNow.ToString('o')})
  }catch{
    Write-CharLaunchFile $r.failed ([ordered]@{token=$r.token;error=$_.Exception.Message})
    exit 1
  }
}

function Wait-CharGate {
  # Upstream gate before map may start: the new char is alive, says ready, owns the char port listener,
  # holds an established socket to login (a past "Connected" line alone survives a disconnect), no PA_ATOMIC_ error.
  param(
    [Parameter(Mandatory=$true)][int]$CharPid,[long]$CreationTicks,
    [Parameter(Mandatory=$true)][string]$ExePath,[Parameter(Mandatory=$true)][string]$StdoutPath,[string]$StderrPath,
    [Parameter(Mandatory=$true)][int]$CharPort,[Parameter(Mandatory=$true)][int]$LoginPort,
    [ValidateRange(1,600000)][int]$TimeoutMilliseconds=60000,[ValidateRange(1,5000)][int]$PollMilliseconds=100
  )
  Wait-MapCondition -Watch ([Diagnostics.Stopwatch]::StartNew()) -TimeoutMilliseconds $TimeoutMilliseconds -ErrorCode 'CHAR_READY_TIMEOUT' -PollMilliseconds $PollMilliseconds -Probe {
    $p=Get-CimInstance Win32_Process -Filter "ProcessId=$CharPid"
    if(-not $p -or (Compare-MapProcessIdentity -Process $p -ExpectedPath $ExePath -ExpectedCreationTicks $CreationTicks) -eq 'Different'){throw 'CHAR_EXITED'}
    if($StderrPath -and (Read-MapSharedLog -Path $StderrPath).Contains('PA_ATOMIC_')){throw 'CHAR_PA_ATOMIC_ERROR'}
    $tcp=@(Get-MapTcpConnection)
    $text=Read-MapSharedLog -Path $StdoutPath
    $listen=@($tcp|Where-Object {$_.State -eq 'Listen' -and $_.LocalPort -eq $CharPort})
    $login=@($tcp|Where-Object {$_.OwningProcess -eq $CharPid -and $_.State -eq 'Established' -and $_.RemotePort -eq $LoginPort})
    if($text.Contains('The char-server is ready') -and $text.Contains('Connected to login-server') -and
        $listen.Count -and @($listen|Where-Object OwningProcess -ne $CharPid).Count -eq 0 -and $login.Count){
      return [pscustomobject]@{pid=$CharPid;listening=$true;login_connected=$true;ready_utc=[datetime]::UtcNow.ToString('o')}
    }
    return $false
  }
}

function Stop-CharGraceful {
  # Console CTRL_C through graceful-console-signal.ps1 (same session); waits for exit and port release. Never kills.
  param(
    [Parameter(Mandatory=$true)]$Process,[Parameter(Mandatory=$true)][string]$ExePath,[Parameter(Mandatory=$true)][string]$HelperPath,
    [Parameter(Mandatory=$true)][string]$ResultPath,[Parameter(Mandatory=$true)][int]$CharPort,[ValidateRange(1,600000)][int]$TimeoutMilliseconds=60000
  )
  if(-not $Process.ExecutablePath -or [IO.Path]::GetFullPath([string]$Process.ExecutablePath) -ine [IO.Path]::GetFullPath($ExePath)){throw 'CHAR_STOP_TARGET_PATH_MISMATCH'}
  $id=[int]$Process.ProcessId
  $ticks=([datetime]$Process.CreationDate).ToUniversalTime().Ticks
  $shell=Join-Path $env:SystemRoot 'System32\WindowsPowerShell\v1.0\powershell.exe'
  & $shell -NoProfile -NonInteractive -ExecutionPolicy Bypass -File $HelperPath -TargetPid $id -ExpectedPath $ExePath -ExpectedCreationTicks $ticks -ResultPath $ResultPath 2>&1|Out-Null
  try{
    if(-not (Test-Path -LiteralPath $ResultPath)){throw 'CHAR_SIGNAL_RESULT_MISSING'}
    $signal=[IO.File]::ReadAllText($ResultPath)|ConvertFrom-Json
    if($signal.status -ne 'GRACEFUL_SIGNAL_SENT'){throw ('CHAR_SIGNAL_FAILED:'+$signal.error)}
  }finally{if(Test-Path -LiteralPath $ResultPath){Remove-Item -LiteralPath $ResultPath}}
  $watch=[Diagnostics.Stopwatch]::StartNew()
  Wait-MapCondition -Watch $watch -TimeoutMilliseconds $TimeoutMilliseconds -ErrorCode 'CHAR_DID_NOT_EXIT' -Probe {
    $p=Get-CimInstance Win32_Process -Filter "ProcessId=$id"
    return (-not $p -or (Compare-MapProcessIdentity -Process $p -ExpectedPath $ExePath -ExpectedCreationTicks $ticks -Exiting) -eq 'Different')
  }|Out-Null
  Wait-MapCondition -Watch $watch -TimeoutMilliseconds $TimeoutMilliseconds -ErrorCode 'CHAR_PORT_NOT_RELEASED' -Probe {
    return (@(Get-MapTcpConnection -State Listen -LocalPort $CharPort).Count -eq 0)
  }|Out-Null
  return [pscustomobject]@{pid=$id;exited=$true;signal_sent_utc=$signal.signal_sent_utc;seconds=[math]::Round($watch.Elapsed.TotalSeconds,2)}
}

function Get-MapReplacementByPath {
  # Get-MapReplacement (restart-map.lib.ps1) with a path-scoped process count.
  param([string]$StatePath,[string]$ExePath,[int]$OldMapId,[datetime]$LaunchTime,[string]$LogsRoot,[string]$OldLog)
  $current=Get-Content -LiteralPath $StatePath -Encoding UTF8 -Raw|ConvertFrom-Json
  $entry=@($current.processes|Where-Object name -eq 'map')
  if($entry.Count -ne 1 -or $entry[0].id -eq $OldMapId){return $false}
  $all=@(Get-RuntimeProcess -ExePath $ExePath)
  if($all.Count -gt 1){throw 'DUPLICATE_MAP_PROCESS'}
  if($all.Count -ne 1){return $false}
  $process=$all[0]
  $identity=Compare-MapProcessIdentity -Process $process -ExpectedPath $ExePath
  if($process.ProcessId -ne $entry[0].id -or $entry[0].path -ine $ExePath -or $identity -eq 'Different' -or
      $process.SessionId -ne 0){throw 'REPLACEMENT_MAP_IDENTITY_MISMATCH'}
  if($identity -eq 'Indeterminate'){return $false}
  if(([datetime]$process.CreationDate).ToUniversalTime().Ticks -lt ($LaunchTime.Ticks-[TimeSpan]::TicksPerSecond)){throw 'REPLACEMENT_MAP_IDENTITY_MISMATCH'}
  if(-not $entry[0].stdout -or $entry[0].stdout -eq $OldLog -or
      [IO.Path]::GetDirectoryName([IO.Path]::GetFullPath($entry[0].stdout)) -ine $LogsRoot){throw 'REPLACEMENT_MAP_LOG_NOT_NEW'}
  if(-not (Test-Path -LiteralPath $entry[0].stdout)){return $false}
  if([IO.File]::GetCreationTimeUtc($entry[0].stdout) -lt $LaunchTime){throw 'REPLACEMENT_MAP_LOG_NOT_NEW'}
  return [pscustomobject]@{id=$entry[0].id;stdout=$entry[0].stdout;creation_ticks=([datetime]$process.CreationDate).ToUniversalTime().Ticks}
}

function Invoke-RestartMapChild {
  # E9: restart-group never launches the map itself. The V3 launcher only starts against a launch ticket signed by a live
  # restart-map.ps1, so the group runs that script as a child: -Action preflight before anything is stopped, -Action start-map
  # after char is up. start-map runs under the group's lifecycle.lock (-GroupLockPid = the lock holder = this process) and takes
  # no lock of its own. The child bounds itself with its own phase deadlines, and this wait is bounded too (-TimeoutMilliseconds, default
  # 60 s for preflight and 4 x ReadyTimeoutSeconds + 30 s for start-map): on expiry the child is NOT killed (a half-done map start must not
  # be ended from outside, like a timed-out hook) and MAP_START_CHILD_TIMEOUT:pid=<n> is thrown so the receipt names it. No retry.
  # The child runs as a separate hidden process with its streams captured in files: under $ErrorActionPreference='Stop' a native
  # command's stderr redirected with 2> becomes a terminating NativeCommandError in Windows PowerShell 5.1, so no redirection operator is used.
  # -Runner is a test seam: { param($PowerShell,$Arguments,$ErrorPath) @{exit_code=<int>;out=<stdout text>} }.
  param([Parameter(Mandatory=$true)][ValidateSet('preflight','start-map')][string]$Action,[Parameter(Mandatory=$true)][string]$ProductionRoot,
    [Parameter(Mandatory=$true)][ValidatePattern('^[A-Za-z0-9][A-Za-z0-9_.-]*$')][string]$EvidenceName,[ValidateRange(1,30)][int]$ReadyTimeoutSeconds=30,
    [int]$GroupLockPid,[Parameter(Mandatory=$true)][string]$RunRoot,[scriptblock]$Runner,[ValidateRange(0,3600000)][int]$TimeoutMilliseconds=0)
  if($Action -eq 'preflight' -and $GroupLockPid){throw 'CHILD_GROUP_LOCK_ONLY_FOR_START_MAP'}
  if($Action -eq 'start-map' -and -not $GroupLockPid){throw 'CHILD_GROUP_LOCK_REQUIRED'}
  $ps=Join-Path $env:SystemRoot 'System32\WindowsPowerShell\v1.0\powershell.exe'
  $script=Join-Path $ProductionRoot 'ops\ro-stack\restart-map.ps1'
  $arguments=@('-NoProfile','-NonInteractive','-ExecutionPolicy','Bypass','-File',$script,'-Action',$Action,'-ProductionRoot',$ProductionRoot,'-EvidenceName',$EvidenceName,'-ReadyTimeoutSeconds',[string]$ReadyTimeoutSeconds)
  if($GroupLockPid){$arguments+=@('-GroupLockPid',[string]$GroupLockPid)}
  if($TimeoutMilliseconds -le 0){$TimeoutMilliseconds=if($Action -eq 'preflight'){60000}else{$ReadyTimeoutSeconds*4000+30000}}
  $errorPath=Join-Path $RunRoot ($EvidenceName+'.stderr.txt')
  $outPath=Join-Path $RunRoot ($EvidenceName+'.stdout.txt')
  foreach($f in @($errorPath,$outPath)){if(Test-Path -LiteralPath $f){Remove-Item -LiteralPath $f}}
  $run=$null
  try{
    try{
      if($Runner){$run=& $Runner $ps $arguments $errorPath}
      else{
        $argText=(@($arguments|ForEach-Object {if([string]$_ -match '[\s"]'){'"'+([string]$_ -replace '"','\"')+'"'}else{[string]$_}})) -join ' '
        $child=Start-Process -FilePath $ps -ArgumentList $argText -WindowStyle Hidden -PassThru -RedirectStandardOutput $outPath -RedirectStandardError $errorPath
        $null=$child.Handle   # keeps the handle open so ExitCode stays readable after the wait
        if(-not $child.WaitForExit($TimeoutMilliseconds)){throw ('MAP_START_CHILD_TIMEOUT:pid='+$child.Id)}
        $child.WaitForExit()
        $run=@{exit_code=$child.ExitCode;out=$(if(Test-Path -LiteralPath $outPath){[IO.File]::ReadAllText($outPath)}else{''})}
      }
    }catch{
      if($_.Exception.Message.StartsWith('MAP_START_CHILD_TIMEOUT:')){throw}
      throw ('MAP_START_CHILD_FAILED:runner:'+$_.Exception.Message)
    }
    $stderrLine=$null
    if(Test-Path -LiteralPath $errorPath){
      try{$stderrLine=(@([IO.File]::ReadAllText($errorPath) -split "`r?`n"|Where-Object {$_.Trim()}|Select-Object -First 3)) -join ' '}catch{}
    }
  }finally{foreach($f in @($errorPath,$outPath)){if(Test-Path -LiteralPath $f){Remove-Item -LiteralPath $f -ErrorAction SilentlyContinue}}}
  $info=$null
  try{if($run.out -and $run.out.Trim()){$info=$run.out|ConvertFrom-Json -ErrorAction Stop}}catch{$info=$null}
  if([int]$run.exit_code -ne 0){
    # The child throws on failure, so stdout is empty; its receipt (written by start-map in every outcome) carries the error code.
    $code=$null
    $logs=Join-Path $ProductionRoot '.local\ro-stack\logs'
    if(Test-Path -LiteralPath $logs){
      $receipt=@(Get-ChildItem -LiteralPath $logs -Filter ($EvidenceName+'-*.json') -File|Sort-Object LastWriteTimeUtc -Descending|Select-Object -First 1)
      if($receipt.Count){try{$doc=[IO.File]::ReadAllText($receipt[0].FullName)|ConvertFrom-Json;if($doc.error){$code=[string]$doc.error}}catch{}}
    }
    if(-not $code -and $info -and $info.error){$code=[string]$info.error}
    if(-not $code -and $stderrLine -and $stderrLine -cmatch '(?<![A-Za-z0-9_])[A-Z][A-Z0-9]*(?:_[A-Z0-9]+)+(?::[^\s]*)?'){$code=$Matches[0]}
    if($code){throw $code}
    throw ('MAP_START_CHILD_FAILED:exit='+[int]$run.exit_code)
  }
  if($null -eq $info -or $info -isnot [pscustomobject]){throw 'MAP_START_CHILD_RESULT_UNREADABLE'}
  if($Action -eq 'start-map' -and $info.ready -ne $true){throw 'MAP_START_CHILD_NOT_READY'}
  return [pscustomobject]@{exit_code=0;info=$info}
}

function Test-RestartGroupCommandLine {
  # True when the command line runs <ProductionRoot>\ops\ro-stack\restart-group.ps1 by its absolute path (quoted or not, any case).
  # start-map proves the group lock by looking at its parent's command line (restart-map-itemdb.lib.ps1 Assert-RestartMapGroupLock); the group checks
  # the same thing about itself before it stops anything, so a start that start-map would refuse is found while map and char are still up.
  param([AllowNull()][AllowEmptyString()][string]$CommandLine,[Parameter(Mandatory=$true)][string]$ProductionRoot)
  if([string]::IsNullOrWhiteSpace($CommandLine)){return $false}
  $script=[IO.Path]::GetFullPath((Join-Path $ProductionRoot 'ops\ro-stack\restart-group.ps1'))
  return [bool]($CommandLine -match ('(?i)(?:^|[\s"''])'+[regex]::Escape($script)+'(?:["'']|\s|$)'))
}

function Invoke-RestartHook {
  # Hook contract: powershell -File <hook> -Stage <stage> -RunId <id> -ReceiptPath <path> [-Result <result>]
  # exit 0 = OK; exit 4 on while_stopped/char_gate_failed = hold (stay stopped). Output is drained and dropped.
  # Timeout: the hook is NOT killed (a half-done rotation would leave DB/conf inconsistent and an abandoned mutex);
  # result is status=HOOK_TIMEOUT, left_running=true, pid=<hook pid>. Full contract: docs/g211/restart-group.md.
  param(
    [Parameter(Mandatory=$true)][string]$HookScript,[Parameter(Mandatory=$true)][string]$Stage,
    [Parameter(Mandatory=$true)][string]$RunId,[Parameter(Mandatory=$true)][string]$ReceiptPath,[string]$Result,
    [ValidateRange(1,3600000)][int]$TimeoutMilliseconds=300000
  )
  if($Stage -notin $RestartHookStages){throw 'HOOK_STAGE_INVALID'}
  $psi=[Diagnostics.ProcessStartInfo]::new((Join-Path $env:SystemRoot 'System32\WindowsPowerShell\v1.0\powershell.exe'))
  $psi.Arguments='-NoProfile -NonInteractive -ExecutionPolicy Bypass -File "{0}" -Stage {1} -RunId "{2}" -ReceiptPath "{3}"' -f $HookScript,$Stage,$RunId,$ReceiptPath
  if($Result){$psi.Arguments+=' -Result '+$Result}
  $psi.UseShellExecute=$false;$psi.CreateNoWindow=$true;$psi.RedirectStandardOutput=$true;$psi.RedirectStandardError=$true
  $watch=[Diagnostics.Stopwatch]::StartNew()
  $p=[Diagnostics.Process]::Start($psi)
  $stdoutTask=$p.StandardOutput.ReadToEndAsync();$stderrTask=$p.StandardError.ReadToEndAsync()
  $out=[ordered]@{stage=$Stage;pid=$p.Id;exit_code=$null;status='RUNNING'}
  try{
    if(-not $p.WaitForExit($TimeoutMilliseconds)){
      # Mark only. The caller decides: while_stopped/char_gate_failed keep the stack stopped, other stages carry on.
      $out.status='HOOK_TIMEOUT';$out.left_running=$true
    }else{
      $p.WaitForExit()
      $out.exit_code=$p.ExitCode
      $out.status=if($p.ExitCode -eq 0){'PASS'}else{'FAIL'}
    }
  }finally{
    if($out.status -ne 'HOOK_TIMEOUT'){[void]$stdoutTask.Wait(2000);[void]$stderrTask.Wait(2000)}
    $out.seconds=[math]::Round($watch.Elapsed.TotalSeconds,2)
    $p.Dispose()
  }
  return $out
}

function Set-RestartNextStep {
  # Recovery guide written into every receipt. Any non-PASS result means: look at processes and ports again first,
  # because a stop signal that timed out can still complete later (the receipt is a snapshot, not the live state).
  param([Parameter(Mandatory=$true)][System.Collections.IDictionary]$Receipt,[switch]$HasHook)
  $result=[string]$Receipt.result
  $hookRunning=@(@($Receipt.hooks)|Where-Object {$_ -and $_.left_running}).Count -gt 0
  if($result -eq 'PASS'){$Receipt.next_step='NONE';return}
  $Receipt.recheck_required=$true
  $Receipt.next_step=if($Receipt.Contains('hook_hold')){'STOPPED_HOOK_HOLD_ESCALATE'}
    elseif($hookRunning){'WAIT_HOOK_EXIT_CHECK_ITS_EFFECT_THEN_RESUME'}
    elseif($result -eq 'HOOK_FAILED'){'SERVICE_UP_CHECK_HOOK_EFFECT'}
    elseif($result -eq 'FAILED_RECOVERED'){'RECHECK_PROCESSES_AND_PORTS'}
    elseif($Receipt.map_left_stopped){if($HasHook){'UNDO_HOOK_CHANGE_THEN_RESUME'}else{'RESUME_AFTER_RECHECK'}}
    else{'RECHECK_PROCESSES_AND_PORTS_THEN_PREFLIGHT_RESUME_IF_MISSING'}
}

function Invoke-RestartGroupFlow {
  # Stop-Map -> Stop-Char -> [while_stopped] -> Start-Char -> char gate -> Start-Map, with hooks.
  # Ops: StopMap, StopChar, StartChar, CharGate(launch), StopNewChar(launch), StartMap, CharAlive, MapAlive,
  # Hook(stage) -> @{status}. Result: PASS | HOOK_FAILED | FAILED_RECOVERED | FAIL.
  param([Parameter(Mandatory=$true)][hashtable]$Ops,[Parameter(Mandatory=$true)][System.Collections.IDictionary]$Receipt,
    [switch]$HasHook,[scriptblock]$Save={})
  $Receipt.result='RUNNING';$Receipt.char_offline=$false;$Receipt.map_offline=$false
  if(-not $Receipt.Contains('steps')){$Receipt.steps=[ordered]@{}}
  if(-not $Receipt.Contains('hooks')){$Receipt.hooks=@()}
  $step={
    param([string]$Name,[scriptblock]$Body,[object]$Arg)
    $t=[Diagnostics.Stopwatch]::StartNew()
    $Receipt.steps[$Name]=[ordered]@{at=[datetime]::UtcNow.ToString('o');status='RUNNING'};& $Save
    try{$v=& $Body $Arg;$Receipt.steps[$Name].status='PASS';$Receipt.steps[$Name].detail=$v;return $v}
    catch{$Receipt.steps[$Name].status='FAIL';$Receipt.steps[$Name].error=$_.Exception.Message;throw}
    finally{$Receipt.steps[$Name].seconds=[math]::Round($t.Elapsed.TotalSeconds,2);& $Save}
  }
  $hook={
    param([string]$Stage)
    if(-not $HasHook){return $true}
    $h=& $Ops.Hook $Stage
    $Receipt.hooks=@($Receipt.hooks)+@($h);& $Save
    return ($h.status -eq 'PASS')
  }
  $isHold={$h=@($Receipt.hooks)[-1];return ($h.status -eq 'FAIL' -and $h.exit_code -eq $RestartHookHoldExitCode)}
  $recovered=$false;$failure=$null
  try{
    if(-not (& $hook 'before_stop')){throw 'HOOK_BEFORE_STOP_FAILED'}
    try{& $step 'stop_map' $Ops.StopMap|Out-Null}catch{
      if(& $Ops.MapAlive){throw}
      # Map went down even though the stop did not complete cleanly: bring it back on the running char.
      $Receipt.map_offline=$true;$failure=$_.Exception.Message
      & $step 'recovery_start_map' $Ops.StartMap|Out-Null
      $Receipt.recovery='MAP_RESTARTED';$recovered=$true
      throw $failure
    }
    $Receipt.map_offline=$true
    try{& $step 'stop_char' $Ops.StopChar|Out-Null}catch{
      $failure=$_.Exception.Message
      if(& $Ops.CharAlive){
        & $step 'recovery_start_map' $Ops.StartMap|Out-Null
        $Receipt.recovery='MAP_RESTARTED_ON_OLD_CHAR';$recovered=$true
        throw $failure
      }
      $Receipt.stop_char_error=$failure;$recovered=$true
    }
    $Receipt.char_offline=$true
    if(-not (& $hook 'while_stopped')){
      $Receipt.hook_failed='while_stopped'
      # A hook that timed out may still be changing files: do not start char on top of it, stay stopped.
      if(@($Receipt.hooks)[-1].status -eq 'HOOK_TIMEOUT'){$Receipt.map_left_stopped=$true;throw 'HOOK_WHILE_STOPPED_TIMEOUT'}
      # The hook could not put the old values back: char would start on values that may disagree. Stay stopped.
      if(& $isHold){$Receipt.hook_hold='while_stopped';$Receipt.map_left_stopped=$true;throw 'HOOK_WHILE_STOPPED_HOLD'}
    }
    $attempt=0
    while($true){
      $attempt++
      $launch=& $step ('start_char_'+$attempt) $Ops.StartChar
      try{& $step ('char_gate_'+$attempt) $Ops.CharGate $launch|Out-Null;break}catch{
        $gateError=$_.Exception.Message
        & $step ('stop_new_char_'+$attempt) $Ops.StopNewChar $launch|Out-Null
        if(-not $HasHook -or $attempt -ge 2){$Receipt.map_left_stopped=$true;throw $gateError}
        # Second and last attempt only after the hook undid its while_stopped change (e.g. rotation restore).
        if(-not (& $hook 'char_gate_failed')){
          if(& $isHold){$Receipt.hook_hold='char_gate_failed'}
          $Receipt.map_left_stopped=$true;throw $gateError
        }
        $recovered=$true
      }
    }
    $Receipt.char_offline=$false
    & $step 'start_map' $Ops.StartMap|Out-Null
    $Receipt.map_offline=$false
    if(-not (& $hook 'after_ready') -and -not $Receipt.Contains('hook_failed')){$Receipt.hook_failed='after_ready'}
    $Receipt.result=if($recovered){'FAILED_RECOVERED'}elseif($Receipt.Contains('hook_failed')){'HOOK_FAILED'}else{'PASS'}
  }catch{
    if($Receipt.result -eq 'RUNNING'){$Receipt.result=if($recovered -and -not $Receipt.map_left_stopped){'FAILED_RECOVERED'}else{'FAIL'}}
    if($Receipt.recovery){$Receipt.map_offline=$false}
    $Receipt.error=$_.Exception.Message
    throw
  }finally{
    if($HasHook){
      try{$h=& $Ops.Hook 'finished';$Receipt.hooks=@($Receipt.hooks)+@($h)}catch{$Receipt.finished_hook_error=$_.Exception.Message}
    }
    Set-RestartNextStep -Receipt $Receipt -HasHook:$HasHook
    & $Save
  }
}
