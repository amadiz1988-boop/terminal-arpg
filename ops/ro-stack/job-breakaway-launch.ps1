# G8L-61: file-backed child creation used only inside the verified CIM worker.
if (-not ('GhostIsland.JobBreakaway' -as [type])) {
Add-Type -TypeDefinition @'
using System;
using System.Collections.Generic;
using System.ComponentModel;
using System.Runtime.InteropServices;
using System.Text;
namespace GhostIsland {
  public static class JobBreakaway {
    [StructLayout(LayoutKind.Sequential)] public struct SECURITY_ATTRIBUTES { public int nLength; public IntPtr lpSecurityDescriptor; public int bInheritHandle; }
    [StructLayout(LayoutKind.Sequential, CharSet = CharSet.Unicode)] public struct STARTUPINFO { public int cb; public string lpReserved; public string lpDesktop; public string lpTitle; public int dwX; public int dwY; public int dwXSize; public int dwYSize; public int dwXCountChars; public int dwYCountChars; public int dwFillAttribute; public int dwFlags; public short wShowWindow; public short cbReserved2; public IntPtr lpReserved2; public IntPtr hStdInput; public IntPtr hStdOutput; public IntPtr hStdError; }
    [StructLayout(LayoutKind.Sequential)] public struct PROCESS_INFORMATION { public IntPtr hProcess; public IntPtr hThread; public int dwProcessId; public int dwThreadId; }
    [DllImport("kernel32.dll", SetLastError = true, CharSet = CharSet.Unicode)] static extern bool CreateProcessW(string lpApplicationName, StringBuilder lpCommandLine, ref SECURITY_ATTRIBUTES lpProcessAttributes, ref SECURITY_ATTRIBUTES lpThreadAttributes, bool bInheritHandles, uint dwCreationFlags, IntPtr lpEnvironment, string lpCurrentDirectory, ref STARTUPINFO lpStartupInfo, out PROCESS_INFORMATION lpProcessInformation);
    [DllImport("kernel32.dll", SetLastError = true, CharSet = CharSet.Unicode)] static extern IntPtr CreateFileW(string lpFileName, uint dwDesiredAccess, uint dwShareMode, ref SECURITY_ATTRIBUTES lpSecurityAttributes, uint dwCreationDisposition, uint dwFlagsAndAttributes, IntPtr hTemplateFile);
    [DllImport("kernel32.dll", SetLastError = true)] static extern bool CloseHandle(IntPtr hObject);
    [DllImport("kernel32.dll", SetLastError = true)] static extern uint WaitForSingleObject(IntPtr hHandle, uint dwMilliseconds);
    [DllImport("kernel32.dll", SetLastError = true)] static extern bool GetExitCodeProcess(IntPtr hProcess, out uint lpExitCode);
    [DllImport("kernel32.dll", SetLastError = true)] static extern bool TerminateProcess(IntPtr hProcess, uint uExitCode);
    [DllImport("kernel32.dll", SetLastError = true)] public static extern bool IsProcessInJob(IntPtr hProcess, IntPtr hJob, out bool result);
    static readonly IntPtr INVALID_HANDLE = new IntPtr(-1);
    static readonly Dictionary<int, IntPtr> handles = new Dictionary<int, IntPtr>();
    const uint GENERIC_READ = 0x80000000, GENERIC_WRITE = 0x40000000, FILE_SHARE_READ = 1, FILE_SHARE_WRITE = 2, CREATE_NEW = 1, OPEN_EXISTING = 3, FILE_ATTRIBUTE_NORMAL = 0x80;
    const uint CREATE_NO_WINDOW = 0x08000000, CREATE_UNICODE_ENVIRONMENT = 0x400;
    const int STARTF_USESTDHANDLES = 0x100;
    const uint WAIT_OBJECT_0 = 0, WAIT_TIMEOUT = 0x102, STILL_ACTIVE = 259, INFINITE = 0xFFFFFFFF;
    static IntPtr Open(string path, uint access, uint disposition) {
      SECURITY_ATTRIBUTES sa = new SECURITY_ATTRIBUTES(); sa.nLength = Marshal.SizeOf(typeof(SECURITY_ATTRIBUTES)); sa.bInheritHandle = 1;
      IntPtr h = CreateFileW(path, access, FILE_SHARE_READ | FILE_SHARE_WRITE, ref sa, disposition, FILE_ATTRIBUTE_NORMAL, IntPtr.Zero);
      if (h == INVALID_HANDLE) throw new Win32Exception(Marshal.GetLastWin32Error(), "CreateFileW " + path);
      return h;
    }
    static IntPtr Handle(int pid) { lock (handles) { IntPtr h; if (!handles.TryGetValue(pid, out h)) throw new InvalidOperationException("JOB_BREAKAWAY_PROCESS_NOT_OWNED:" + pid); return h; } }
    public static int Start(string applicationName, string commandLine, string workingDirectory, string stdoutPath, string stderrPath) {
      IntPtr hIn = IntPtr.Zero, hOut = IntPtr.Zero, hErr = IntPtr.Zero;
      try {
        hIn = Open("NUL", GENERIC_READ, OPEN_EXISTING);
        hOut = Open(stdoutPath, GENERIC_WRITE, CREATE_NEW);
        hErr = Open(stderrPath, GENERIC_WRITE, CREATE_NEW);
        STARTUPINFO si = new STARTUPINFO(); si.cb = Marshal.SizeOf(typeof(STARTUPINFO)); si.dwFlags = STARTF_USESTDHANDLES;
        si.hStdInput = hIn; si.hStdOutput = hOut; si.hStdError = hErr;
        SECURITY_ATTRIBUTES none = new SECURITY_ATTRIBUTES(); none.nLength = Marshal.SizeOf(typeof(SECURITY_ATTRIBUTES));
        PROCESS_INFORMATION pi;
        StringBuilder cmd = new StringBuilder(commandLine);
        bool ok = CreateProcessW(applicationName, cmd, ref none, ref none, true,
          CREATE_NO_WINDOW | CREATE_UNICODE_ENVIRONMENT, IntPtr.Zero, workingDirectory, ref si, out pi);
        int error = Marshal.GetLastWin32Error();
        if (!ok) throw new Win32Exception(error, "CreateProcessW file-backed child");
        CloseHandle(pi.hThread);
        lock (handles) { handles[pi.dwProcessId] = pi.hProcess; }
        return pi.dwProcessId;
      } finally {
        if (hIn != IntPtr.Zero) CloseHandle(hIn);
        if (hOut != IntPtr.Zero) CloseHandle(hOut);
        if (hErr != IntPtr.Zero) CloseHandle(hErr);
      }
    }
    public static bool WaitForExit(int pid, int milliseconds) {
      uint r = WaitForSingleObject(Handle(pid), milliseconds < 0 ? INFINITE : (uint)milliseconds);
      if (r == WAIT_OBJECT_0) return true;
      if (r == WAIT_TIMEOUT) return false;
      throw new Win32Exception(Marshal.GetLastWin32Error(), "WaitForSingleObject");
    }
    public static bool HasExited(int pid) { return WaitForExit(pid, 0); }
    public static int ExitCode(int pid) {
      uint code; if (!GetExitCodeProcess(Handle(pid), out code)) throw new Win32Exception(Marshal.GetLastWin32Error(), "GetExitCodeProcess");
      if (code == STILL_ACTIVE && !WaitForExit(pid, 0)) throw new InvalidOperationException("JOB_BREAKAWAY_PROCESS_STILL_ACTIVE:" + pid);
      return unchecked((int)code);
    }
    public static void Kill(int pid) { if (!TerminateProcess(Handle(pid), 1) && !WaitForExit(pid, 0)) throw new Win32Exception(Marshal.GetLastWin32Error(), "TerminateProcess"); }
    public static void Release(int pid) { lock(handles) { IntPtr h; if(handles.TryGetValue(pid,out h)) { CloseHandle(h); handles.Remove(pid); } } }
    public static bool InAnyJob(int pid) {
      using (System.Diagnostics.Process p = System.Diagnostics.Process.GetProcessById(pid)) {
        bool r; if (!IsProcessInJob(p.Handle, IntPtr.Zero, out r)) throw new Win32Exception(Marshal.GetLastWin32Error(), "IsProcessInJob");
        return r;
      }
    }
  }
}
'@
}

function ConvertTo-CommandLineArgument([string]$Argument) {
  if ($Argument.Length -gt 0 -and $Argument -notmatch '[\s"]') { return $Argument }
  return '"' + ($Argument -replace '(\\*)"', '$1$1\"' -replace '(\\+)$', '$1$1') + '"'
}

function Start-FileBackedProcess {
  param(
    [Parameter(Mandatory = $true)][string]$FilePath,
    [string[]]$ArgumentList = @(),
    [string]$WorkingDirectory = (Get-Location).Path,
    [Parameter(Mandatory = $true)][string]$StandardOutput,
    [Parameter(Mandatory = $true)][string]$StandardError
  )
  $commandLine = (@($FilePath) + @($ArgumentList) | ForEach-Object { ConvertTo-CommandLineArgument $_ }) -join ' '
  $id = [GhostIsland.JobBreakaway]::Start($FilePath, $commandLine, $WorkingDirectory, $StandardOutput, $StandardError)
  $launch = [pscustomobject]@{ Id = $id; CommandLine = $commandLine; StandardOutputPath = $StandardOutput; StandardErrorPath = $StandardError }
  $launch | Add-Member -MemberType ScriptMethod -Name WaitForExit -Value { param([int]$Milliseconds = -1) return [GhostIsland.JobBreakaway]::WaitForExit($this.Id, $Milliseconds) }
  $launch | Add-Member -MemberType ScriptMethod -Name Kill -Value { [GhostIsland.JobBreakaway]::Kill($this.Id) }
  $launch | Add-Member -MemberType ScriptProperty -Name HasExited -Value { [GhostIsland.JobBreakaway]::HasExited($this.Id) }
  $launch | Add-Member -MemberType ScriptProperty -Name ExitCode -Value { [GhostIsland.JobBreakaway]::ExitCode($this.Id) }
  $launch | Add-Member -MemberType ScriptMethod -Name Close -Value { [GhostIsland.JobBreakaway]::Release($this.Id) }
  return $launch
}

function Test-ProcessInAnyJob([int]$ProcessId) { return [GhostIsland.JobBreakaway]::InAnyJob($ProcessId) }

function Write-LaunchEvidence([string]$Path, [object]$Value) {
  $bytes = [Text.Encoding]::UTF8.GetBytes(($Value | ConvertTo-Json -Depth 12 -Compress))
  $temporary=$Path+'.'+[Guid]::NewGuid().ToString('N')+'.partial'
  $stream = [IO.File]::Open($temporary, [IO.FileMode]::CreateNew, [IO.FileAccess]::Write, [IO.FileShare]::None)
  try { $stream.Write($bytes,0,$bytes.Length); $stream.Flush($true) } finally { $stream.Dispose() }
  [IO.File]::Move($temporary,$Path)
}
function Read-LaunchEvidence([string]$Path) { return ([IO.File]::ReadAllText($Path) | ConvertFrom-Json) }
# dashboard-service.ps1 writes state.startedAt as Unix epoch milliseconds right
# after Start-Process, so it trails the process creation time by a few ms.
# Parse that one format here and compare within a bounded window; the PID and
# executable identity checks remain the generation proof.
function ConvertFrom-UnixMillisecondsUtc($Value) {
  if ($null -eq $Value) { throw 'LAUNCH_STARTED_AT_MISSING' }
  $ms = 0L
  if ($Value -is [string]) { if (-not [long]::TryParse($Value, [ref]$ms)) { throw 'LAUNCH_STARTED_AT_FORMAT' } }
  elseif ($Value -is [int] -or $Value -is [long] -or $Value -is [double] -or $Value -is [decimal]) {
    if ([double]$Value -ne [math]::Floor([double]$Value)) { throw 'LAUNCH_STARTED_AT_FORMAT' }
    $ms = [long]$Value
  } else { throw 'LAUNCH_STARTED_AT_FORMAT' }
  if ($ms -le 0) { throw 'LAUNCH_STARTED_AT_FORMAT' }
  return [DateTimeOffset]::FromUnixTimeMilliseconds($ms).UtcDateTime
}
function Test-LaunchStartedWithin($RecordedUnixMs, [string]$ProcessStartedAt, [int]$MaxLagMs = 5000) {
  $recorded = ConvertFrom-UnixMillisecondsUtc $RecordedUnixMs
  $created = [DateTimeOffset]::Parse($ProcessStartedAt, [Globalization.CultureInfo]::InvariantCulture).UtcDateTime
  $lag = ($recorded - $created).TotalMilliseconds
  return ($lag -ge 0 -and $lag -le $MaxLagMs)
}
function Get-LaunchProcessIdentity([int]$ProcessId) {
  $p = Get-Process -Id $ProcessId -ErrorAction Stop
  $meta = Get-CimInstance Win32_Process -Filter ('ProcessId=' + $ProcessId)
  $owner=Invoke-CimMethod -InputObject $meta -MethodName GetOwner -ErrorAction Stop
  if ($owner.ReturnValue -ne 0) { throw 'PROCESS_OWNER_UNPROVEN' }
  return [ordered]@{ pid=$ProcessId; started_at=$p.StartTime.ToUniversalTime().ToString('o');
    executable_path=$meta.ExecutablePath; executable_sha256=(Get-FileHash -LiteralPath $meta.ExecutablePath -Algorithm SHA256).Hash;
    parent_pid=[int]$meta.ParentProcessId; account=($owner.Domain+'\'+$owner.User); in_any_job=(Test-ProcessInAnyJob $ProcessId) }
}

# Executed by WmiPrvSE, never by the adapter's job. No target is launched until
# the adapter independently checks this worker and publishes its exact go token.
function Invoke-CimLauncherWorker([object]$Request) {
  $ErrorActionPreference='Stop'
  $child=$null
  try {
    $identity=Get-LaunchProcessIdentity $PID
    if ($identity.in_any_job -ne $false) { throw 'CIM_WORKER_STILL_IN_JOB' }
    if ([Environment]::CurrentDirectory -ine $Request.cwd) { throw 'CIM_WORKER_CWD_CHANGED' }
    Write-LaunchEvidence $Request.ready @{token=$Request.token;worker=$identity}
    $deadline=[DateTime]::UtcNow.AddSeconds(20)
    while (-not (Test-Path -LiteralPath $Request.go)) {
      if ([DateTime]::UtcNow -ge $deadline) { throw 'CIM_LAUNCH_HANDSHAKE_TIMEOUT' }
      Start-Sleep -Milliseconds 50
    }
    if ((Read-LaunchEvidence $Request.go).token -cne $Request.token) { throw 'CIM_LAUNCH_TOKEN_CHANGED' }
    $child=Start-FileBackedProcess -FilePath $Request.file -ArgumentList $Request.args -WorkingDirectory $Request.cwd -StandardOutput $Request.stdout -StandardError $Request.stderr
    $childIdentity=Get-LaunchProcessIdentity $child.Id
    if ($childIdentity.in_any_job -ne $false) { throw 'CIM_CHILD_STILL_IN_JOB' }
    Write-LaunchEvidence $Request.started @{token=$Request.token;worker=$identity;child=$childIdentity;command_line=$child.CommandLine;working_directory=$Request.cwd}
    if (-not $child.WaitForExit(180000)) { throw 'CIM_TARGET_TIMEOUT' }
    Write-LaunchEvidence $Request.done @{token=$Request.token;exit_code=$child.ExitCode;completed_at=[DateTime]::UtcNow.ToString('o')}
  } catch {
    if ($child -and -not $child.HasExited) { $child.Kill() }
    Write-LaunchEvidence $Request.failed @{token=$Request.token;error=$_.Exception.Message;at=[DateTime]::UtcNow.ToString('o')}
    throw
  } finally { if ($child) { $child.Close() } }
}

function Start-CimDetachedLauncher {
  param([Parameter(Mandatory=$true)][string]$FilePath, [string[]]$ArgumentList=@(),
    [Parameter(Mandatory=$true)][string]$WorkingDirectory,
    [Parameter(Mandatory=$true)][string]$StandardOutput,
    [Parameter(Mandatory=$true)][string]$StandardError)
  $helper=$PSCommandPath
  if (-not $helper) { throw 'CIM_HELPER_SOURCE_UNKNOWN' }
  foreach ($p in @($StandardOutput,$StandardError)) {
    if (Test-Path -LiteralPath $p) { throw 'CIM_LOG_ALREADY_EXISTS' }
  }
  if (-not (Test-Path -LiteralPath $FilePath -PathType Leaf) -or -not (Test-Path -LiteralPath $WorkingDirectory -PathType Container)) { throw 'CIM_LAUNCH_PATH_INVALID' }
  $token=[Guid]::NewGuid().ToString('N')
  $base=$StandardOutput+'.'+$token
  $request=@{token=$token;file=[IO.Path]::GetFullPath($FilePath);args=@($ArgumentList);cwd=[IO.Path]::GetFullPath($WorkingDirectory);
    stdout=$StandardOutput;stderr=$StandardError;ready=$base+'.ready.json';go=$base+'.go.json';
    started=$base+'.started.json';done=$base+'.done.json';failed=$base+'.failed.json'}
  $request64=[Convert]::ToBase64String([Text.Encoding]::UTF8.GetBytes(($request|ConvertTo-Json -Compress)))
  $script=". '"+$helper.Replace("'","''")+"'; Invoke-CimLauncherWorker ([Text.Encoding]::UTF8.GetString([Convert]::FromBase64String('"+$request64+"'))|ConvertFrom-Json)"
  $shell=Join-Path $env:SystemRoot 'System32\WindowsPowerShell\v1.0\powershell.exe'
  $command='"'+$shell+'" -NoProfile -ExecutionPolicy Bypass -EncodedCommand '+[Convert]::ToBase64String([Text.Encoding]::Unicode.GetBytes($script))
  $environment=[string[]]@(Get-ChildItem Env: | ForEach-Object { $_.Name+'='+$_.Value })
  # WMI needs a Unicode environment block when caller environment is supplied.
  $startup=New-CimInstance -ClassName Win32_ProcessStartup -ClientOnly -Property @{
    ShowWindow=[uint16]0;CreateFlags=[uint32]0x09000400;EnvironmentVariables=$environment}
  $caller=Get-LaunchProcessIdentity $PID
  $created=Invoke-CimMethod -ClassName Win32_Process -MethodName Create -Arguments @{
    CommandLine=$command;CurrentDirectory=$request.cwd;ProcessStartupInformation=$startup}
  if ($created.ReturnValue -ne 0) { throw ('CIM_CREATE_FAILED:'+ $created.ReturnValue) }
  $worker=Get-Process -Id $created.ProcessId -ErrorAction Stop
  $null=$worker.Handle
  try {
    $deadline=[DateTime]::UtcNow.AddSeconds(15)
    foreach ($phase in @('ready','started')) {
      while (-not (Test-Path -LiteralPath $request[$phase])) {
        if (Test-Path -LiteralPath $request.failed) { throw ('CIM_WORKER_FAILED:'+(Read-LaunchEvidence $request.failed).error) }
        if ($worker.HasExited -or [DateTime]::UtcNow -ge $deadline) { throw 'CIM_WORKER_HANDSHAKE_FAILED' }
        Start-Sleep -Milliseconds 50
      }
      $proof=Read-LaunchEvidence $request[$phase]
      if ($proof.token -cne $token -or $proof.worker.pid -ne $worker.Id -or $proof.worker.in_any_job -ne $false -or $proof.worker.account -cne $caller.account) { throw 'CIM_WORKER_IDENTITY_CHANGED' }
      if ($phase -eq 'ready') {
        if (Test-ProcessInAnyJob $worker.Id) { throw 'CIM_WORKER_NOT_INDEPENDENT' }
        Write-LaunchEvidence $request.go @{token=$token}
      }
    }
    if ($proof.child.in_any_job -ne $false -or $proof.child.account -cne $caller.account) { throw 'CIM_CHILD_NOT_INDEPENDENT' }
    $evidence=@{mechanism='LOCAL_CIM_WIN32_PROCESS_CREATE';caller=$caller;worker=$proof.worker;child=$proof.child;
      working_directory=$request.cwd;command_line=$proof.command_line;helper_sha256=(Get-FileHash -LiteralPath $helper -Algorithm SHA256).Hash;
      files=@{ready=$request.ready;go=$request.go;started=$request.started;done=$request.done;failed=$request.failed}}
    $launch=[pscustomobject]@{Id=[int]$proof.child.pid;Worker=$worker;Token=$token;Done=$request.done;Failed=$request.failed;Evidence=$evidence}
    $launch | Add-Member ScriptMethod WaitForExit { param([int]$Milliseconds=-1) return $this.Worker.WaitForExit($Milliseconds) }
    $launch | Add-Member ScriptProperty HasExited { return $this.Worker.HasExited }
    $launch | Add-Member ScriptProperty ExitCode {
      if (Test-Path -LiteralPath $this.Failed) { throw ('CIM_WORKER_FAILED:'+(Read-LaunchEvidence $this.Failed).error) }
      $result=Read-LaunchEvidence $this.Done
      if ($result.token -cne $this.Token -or -not $this.Worker.HasExited -or $this.Worker.ExitCode -ne 0) { throw 'CIM_COMPLETION_UNBOUND' }
      return [int]$result.exit_code
    }
    $launch | Add-Member ScriptMethod Kill {
      $target=Get-Process -Id $this.Id -ErrorAction SilentlyContinue
      if ($target -and $target.StartTime.ToUniversalTime().ToString('o') -ceq $this.Evidence.child.started_at) { $target.Kill() }
      if (-not $this.Worker.HasExited) { $this.Worker.Kill() }
    }
    $launch | Add-Member ScriptMethod Close { $this.Worker.Dispose() }
    return $launch
  } catch {
    if (-not $worker.HasExited) { $worker.Kill() }
    $worker.Dispose()
    throw
  }
}
