[CmdletBinding()]
param([ValidateSet('library','caller')][string]$Mode='library',[string]$RequestFile)
$ErrorActionPreference='Stop'
. (Join-Path $PSScriptRoot 'job-breakaway-launch.ps1')
if(-not ('GhostIsland.CallerJob' -as [type])) {
Add-Type -TypeDefinition @'
using System;
using System.ComponentModel;
using System.Diagnostics;
using System.Runtime.InteropServices;
namespace GhostIsland {
 public static class CallerJob {
  [StructLayout(LayoutKind.Sequential)] struct BASIC { public long a,b; public uint flags; public UIntPtr min,max; public uint count; public UIntPtr affinity; public uint priority,scheduling; }
  [StructLayout(LayoutKind.Sequential)] struct IO { public ulong a,b,c,d,e,f; }
  [StructLayout(LayoutKind.Sequential)] struct EXTENDED { public BASIC basic; public IO io; public UIntPtr process,job,peakProcess,peakJob; }
  [DllImport("kernel32.dll",CharSet=CharSet.Unicode,SetLastError=true)] static extern IntPtr CreateJobObjectW(IntPtr attributes,string name);
  [DllImport("kernel32.dll",SetLastError=true)] static extern bool SetInformationJobObject(IntPtr job,int type,ref EXTENDED info,int length);
  [DllImport("kernel32.dll",SetLastError=true)] static extern bool AssignProcessToJobObject(IntPtr job,IntPtr process);
  [DllImport("kernel32.dll",SetLastError=true)] static extern bool IsProcessInJob(IntPtr process,IntPtr job,out bool member);
  [DllImport("kernel32.dll",SetLastError=true)] static extern bool CloseHandle(IntPtr handle);
  public static IntPtr Create(string name) {
   IntPtr h=CreateJobObjectW(IntPtr.Zero,name);
   if(h==IntPtr.Zero)throw new Win32Exception(Marshal.GetLastWin32Error());
   int creationError=Marshal.GetLastWin32Error();
   if(creationError==183){CloseHandle(h);throw new InvalidOperationException("CALLER_JOB_ALREADY_EXISTS");}
   var info=new EXTENDED();info.basic.flags=0x2000;
   if(!SetInformationJobObject(h,9,ref info,Marshal.SizeOf(typeof(EXTENDED)))){int e=Marshal.GetLastWin32Error();CloseHandle(h);throw new Win32Exception(e);}
   return h;
  }
  public static void Assign(IntPtr job,int pid) { using(var p=Process.GetProcessById(pid)){if(!AssignProcessToJobObject(job,p.Handle))throw new Win32Exception(Marshal.GetLastWin32Error());} }
  public static bool Member(IntPtr job,int pid) {
   if(job==IntPtr.Zero)throw new InvalidOperationException("CALLER_JOB_UNKNOWN");
   using(var p=Process.GetProcessById(pid)){bool value;if(!IsProcessInJob(p.Handle,job,out value))throw new Win32Exception(Marshal.GetLastWin32Error());return value;}
  }
  public static void Close(IntPtr job){if(job==IntPtr.Zero || !CloseHandle(job))throw new Win32Exception(Marshal.GetLastWin32Error());}
 }
}
'@
}

function Assert-DashboardProcessIdentity($Expected,[string]$ScriptPath) {
  $p=Get-Process -Id ([int]$Expected.pid) -ErrorAction Stop
  $null=$p.Handle # Keep the object alive until the caller releases it; prevents PID reuse during stop.
  $meta=Get-CimInstance Win32_Process -Filter ('ProcessId='+$Expected.pid)
  if($p.StartTime.ToUniversalTime().ToString('o') -cne $Expected.started_at -or
     $meta.ExecutablePath -ine $Expected.executable_path -or
     $meta.CommandLine -notlike ('*'+$ScriptPath+'*')){$p.Dispose();throw 'DASHBOARD_EXACT_IDENTITY_CHANGED'}
  return $p
}
function Stop-IdentityBoundDashboard($Expected,[string]$ScriptPath) {
  if(-not (Get-Process -Id ([int]$Expected.pid) -ErrorAction SilentlyContinue)){return}
  $p=Assert-DashboardProcessIdentity $Expected $ScriptPath
  try {$p.Kill();if(-not $p.WaitForExit(10000)){throw 'DASHBOARD_EXACT_STOP_TIMEOUT'}}finally{$p.Dispose()}
}
function Get-DashboardJobClass($CallerMember,$InAnyJob) {
  if($CallerMember -isnot [bool] -or $InAnyJob -isnot [bool]){return 'UNKNOWN'}
  if($CallerMember){return 'CALLER_JOB_MEMBER'}
  if($InAnyJob){return 'SELF_OWNED_JOB'}
  return 'NO_JOB'
}
function Invoke-DashboardJobCaller([object]$Request) {
  $target=$null;$launch=$null
  try {
    $deadline=[DateTime]::UtcNow.AddSeconds(20)
    while(-not (Test-Path -LiteralPath $Request.go)){
      if([DateTime]::UtcNow -ge $deadline){throw 'CALLER_JOB_HANDSHAKE_TIMEOUT'}
      Start-Sleep -Milliseconds 25
    }
    if((Read-LaunchEvidence $Request.go).token -cne $Request.token){throw 'CALLER_JOB_TOKEN_CHANGED'}
    $launch=Start-CimDetachedLauncher -FilePath $Request.shell -ArgumentList @($Request.arguments) -WorkingDirectory $Request.cwd -StandardOutput $Request.stdout -StandardError $Request.stderr
    if(-not $launch.WaitForExit(30000)){throw 'DASHBOARD_SERVICE_START_TIMEOUT'}
    $exit=$launch.ExitCode
    $state=Read-LaunchEvidence $Request.state
    $target=Get-LaunchProcessIdentity ([int]$state.pid)
    if(([DateTime]$target.started_at) -lt ([DateTime]$Request.started_at) -or $target.executable_path -ine $Request.node){$target=$null;throw 'DASHBOARD_START_NOT_NEW'}
    $p=Assert-DashboardProcessIdentity $target $Request.script
    $p.Dispose()
    if($target.parent_pid -ne $launch.Evidence.child.pid){$target=$null;throw 'DASHBOARD_PARENT_IDENTITY_CHANGED'}
    if($exit -ne 0){throw 'DASHBOARD_SERVICE_START_FAILED'}
    Write-LaunchEvidence $Request.started @{token=$Request.token;caller=(Get-LaunchProcessIdentity $PID);launcher=$launch.Evidence;node=$target;service_sha256=(Get-FileHash -LiteralPath $Request.service).Hash;script=$Request.script;state=$state}
    # The controller must close this caller's KILL_ON_JOB_CLOSE Job. A token
    # cannot request a second launch, and this owner cannot finalize recovery.
    $deadline=[DateTime]::UtcNow.AddSeconds(45)
    while([DateTime]::UtcNow -lt $deadline){Start-Sleep -Milliseconds 50}
    throw 'CALLER_JOB_OWNER_NOT_CLOSED'
  } catch {
    $failure=$_.Exception.Message
    if($launch -and -not $launch.HasExited){$launch.Kill();$null=$launch.WaitForExit(10000)}
    if(-not $target -and $launch -and (Test-Path -LiteralPath $Request.state)){
      $candidate=Get-LaunchProcessIdentity ([int](Read-LaunchEvidence $Request.state).pid)
      if($candidate.parent_pid -eq $launch.Evidence.child.pid -and
         ([DateTime]$candidate.started_at) -ge ([DateTime]$Request.started_at) -and
         $candidate.executable_path -ieq $Request.node){$target=$candidate}
    }
    if($target){Stop-IdentityBoundDashboard $target $Request.script}
    Write-LaunchEvidence $Request.failed @{token=$Request.token;error=$failure;at=[DateTime]::UtcNow.ToString('o')}
    throw
  } finally {if($launch){$launch.Close()}}
}

# Both Dashboard start paths resolve pwsh and node from this process PATH, and
# dashboard-service.ps1 resolves node again in its inherited child PATH. Resolve
# them before any stop so a missing executable cannot strand a stopped service.
function Assert-DashboardStartDependencies {
  param([Parameter(Mandatory=$true)][string]$ProductionRoot)
  $resolved=[ordered]@{};$missing=@()
  foreach($name in @('pwsh','node')){
    $command=Get-Command $name -ErrorAction SilentlyContinue | Select-Object -First 1
    if($command -and $command.Source){$resolved[$name]=$command.Source}else{$missing+=$name}
  }
  $service=Join-Path $ProductionRoot 'ops/ro-stack/dashboard-service.ps1'
  if(-not (Test-Path -LiteralPath $service -PathType Leaf)){$missing+='dashboard-service.ps1'}
  if($missing.Count){throw ('DASHBOARD_START_DEPENDENCY_MISSING:'+($missing -join ','))}
  $resolved['service']=$service
  return $resolved
}

function Start-DashboardWithCallerJob {
  param([Parameter(Mandatory=$true)][string]$ProductionRoot,[Parameter(Mandatory=$true)][string]$OutputRoot,
    [string[]]$ServiceArguments,[scriptblock]$AfterStart,[string]$HealthUri='http://127.0.0.1:8788/api/health')
  $service=Join-Path $ProductionRoot 'ops/ro-stack/dashboard-service.ps1'
  $scriptPath=Join-Path $ProductionRoot 'ops/ro-stack/dashboard.mjs'
  $helper=Join-Path $PSScriptRoot 'dashboard-caller-job.ps1'
  if(-not $ServiceArguments){$ServiceArguments=@('-NoProfile','-File',$service,'-Action','start')}
  $token=[guid]::NewGuid().ToString('N');$prefix=Join-Path $OutputRoot ('caller-job-'+$token)
  $request=@{token=$token;shell=(Get-Command pwsh -ErrorAction Stop).Source;arguments=$ServiceArguments;
    cwd=(Get-Location).Path;node=(Get-Command node -ErrorAction Stop).Source;service=$service;script=$scriptPath;
    state=(Join-Path $ProductionRoot '.local/ro-stack/dashboard/state.json');started_at=[DateTime]::UtcNow.ToString('o');
    stdout=($prefix+'.service.out.log');stderr=($prefix+'.service.err.log');go=($prefix+'.go.json');started=($prefix+'.started.json');failed=($prefix+'.failed.json')}
  $requestPath=$prefix+'.request.json';Write-LaunchEvidence $requestPath $request
  $jobName='Local\CI824_DashboardCaller_'+$token
  $job=[GhostIsland.CallerJob]::Create($jobName);$owner=$null;$node=$null;$complete=$false
  $caller=Get-LaunchProcessIdentity $PID
  try {
    $owner=Start-FileBackedProcess -FilePath (Join-Path $env:SystemRoot 'System32/WindowsPowerShell/v1.0/powershell.exe') -ArgumentList @('-NoProfile','-ExecutionPolicy','Bypass','-File',$helper,'-Mode','caller','-RequestFile',$requestPath) -WorkingDirectory (Get-Location).Path -StandardOutput ($prefix+'.owner.out.log') -StandardError ($prefix+'.owner.err.log')
    [GhostIsland.CallerJob]::Assign($job,$owner.Id)
    if(-not [GhostIsland.CallerJob]::Member($job,$owner.Id)){throw 'CALLER_JOB_ASSIGNMENT_UNPROVEN'}
    Write-LaunchEvidence $request.go @{token=$token}
    $deadline=[DateTime]::UtcNow.AddSeconds(40)
    while(-not (Test-Path -LiteralPath $request.started)){
      if(Test-Path -LiteralPath $request.failed){throw ('CALLER_START_FAILED:'+(Read-LaunchEvidence $request.failed).error)}
      if($owner.HasExited -or [DateTime]::UtcNow -ge $deadline){throw 'CALLER_START_NO_RECEIPT'}
      Start-Sleep -Milliseconds 50
    }
    $start=Read-LaunchEvidence $request.started
    if($start.token -cne $token -or $start.caller.pid -ne $owner.Id){throw 'CALLER_START_RECEIPT_CHANGED'}
    $node=$start.node
    $p=Assert-DashboardProcessIdentity $node $scriptPath;$p.Dispose()
    $before=Get-LaunchProcessIdentity ([int]$node.pid)
    $memberBefore=[GhostIsland.CallerJob]::Member($job,[int]$node.pid)
    if($memberBefore){throw 'DASHBOARD_CALLER_JOB_MEMBER'}
    if($AfterStart){& $AfterStart $node}
    $afterActivity=Get-LaunchProcessIdentity ([int]$node.pid)
    $memberAfter=[GhostIsland.CallerJob]::Member($job,[int]$node.pid)
    if($memberAfter -or $afterActivity.started_at -cne $node.started_at){throw 'DASHBOARD_CALLER_JOB_EXCLUSION_FAILED'}
    $knownMember=[GhostIsland.CallerJob]::Member($job,$owner.Id)
    if(-not $knownMember){throw 'CALLER_JOB_MEMBERSHIP_UNKNOWN'}
    [GhostIsland.CallerJob]::Close($job);$job=[IntPtr]::Zero
    if(-not $owner.WaitForExit(10000)){throw 'CALLER_END_NOT_PROVEN'}
    $survivor=Assert-DashboardProcessIdentity $node $scriptPath
    try {
      $null=Invoke-RestMethod -Uri $HealthUri -TimeoutSec 5
      if($survivor.HasExited){throw 'DASHBOARD_CALLER_END_SURVIVAL_FAILED'}
    } finally {$survivor.Dispose()}
    $afterEnd=Get-LaunchProcessIdentity ([int]$node.pid)
    $proof=@{schema_version='dashboard-caller-job-v1';token=$token;caller=$caller;
      caller_job=@{name=$jobName;limit_flags=8192;kill_on_job_close=$true;owner=$start.caller;known_member=$knownMember;closed=$true;owner_terminated=$true};
      launcher=$start.launcher;service_sha256=$start.service_sha256;node=$afterEnd;
      before=$before;after_activity=$afterActivity;caller_job_member_before=$memberBefore;caller_job_member_after=$memberAfter;
      caller_job_member=$false;caller_end_survival='PASS';ownership_state=(Get-DashboardJobClass $memberAfter $afterActivity.in_any_job);
      helper_sha256=(Get-FileHash -LiteralPath $helper).Hash;request_sha256=(Get-FileHash -LiteralPath $requestPath).Hash;
      health_uri=$HealthUri;observed_at=[DateTime]::UtcNow.ToString('o')}
    Write-LaunchEvidence ($prefix+'.proof.json') $proof
    $complete=$true
    return $proof
  } catch {
    Write-LaunchEvidence ($prefix+'.failure.json') @{error=$_.Exception.Message;node=$node;production_root=$ProductionRoot;at=[DateTime]::UtcNow.ToString('o')}
    throw
  } finally {
    if($job -ne [IntPtr]::Zero){[GhostIsland.CallerJob]::Close($job)}
    if($owner){$null=$owner.WaitForExit(5000);$owner.Close()}
    if(-not $complete -and $node){Stop-IdentityBoundDashboard $node $scriptPath}
  }
}
if($Mode -eq 'caller'){
  if(-not $RequestFile){throw 'CALLER_REQUEST_REQUIRED'}
  Invoke-DashboardJobCaller (Read-LaunchEvidence $RequestFile)
}
