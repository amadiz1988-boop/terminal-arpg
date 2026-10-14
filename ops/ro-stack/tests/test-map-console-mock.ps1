[CmdletBinding()]
param([string]$EvidencePath)
$ErrorActionPreference='Stop'
$root=Join-Path ([IO.Path]::GetTempPath()) ('g231-console-'+[guid]::NewGuid().ToString('N'))
$helper=Join-Path $PSScriptRoot '..\graceful-console-signal.ps1'
$cases=[Collections.Generic.List[string]]::new()
# Compile the actual launcher interop without calling Start or any Win32 API.
$interop=[IO.File]::ReadAllText((Join-Path $PSScriptRoot '..\map-console.lib.ps1'))
$cs=[regex]::Match($interop,"(?s)@'\r?\n(.*?)\r?\n'@").Groups[1].Value
Add-Type -TypeDefinition $cs
Add-Type -TypeDefinition @'
using System;
public static class GracefulConsoleSignal {
  public static uint[] Members;
  public static bool AttachOk=true, GuardOk=true, SendOk=true;
  public static int SendCalls, FreeCalls;
  public static uint ReportedCount;
  public static bool FreeConsole(){FreeCalls++;return true;}
  public static bool AttachConsole(uint pid){return AttachOk;}
  public static bool SetConsoleCtrlHandler(IntPtr h,bool add){return GuardOk;}
  public static bool GenerateConsoleCtrlEvent(uint ev,uint group){SendCalls++;return SendOk;}
  public static uint GetConsoleProcessList(uint[] p,uint count){
    Array.Copy(Members,p,Math.Min(Members.Length,p.Length));
    return ReportedCount==0?(uint)Members.Length:ReportedCount;
  }
}
'@
$mock=@{}
function Get-CimInstance {
  param($ClassName,$Filter)
  $mock.reads++
  if($mock.reused -and $mock.reads -gt 1){$mock.target.CreationDate=[datetime]::UtcNow.AddSeconds(1)}
  return $mock.target
}
function Reset-Mock {
  $mock.Clear();$mock.reads=0
  $mock.ticks=[datetime]::UtcNow.AddMinutes(-1).Ticks
  $mock.target=[pscustomobject]@{ProcessId=9001;ExecutablePath=(Join-Path $root 'map-server.exe');CreationDate=[datetime]::new($mock.ticks,[DateTimeKind]::Utc);SessionId=[Diagnostics.Process]::GetCurrentProcess().SessionId}
  [GracefulConsoleSignal]::Members=[uint32[]]@(9001,$PID)
  [GracefulConsoleSignal]::AttachOk=$true;[GracefulConsoleSignal]::GuardOk=$true;[GracefulConsoleSignal]::SendOk=$true
  [GracefulConsoleSignal]::SendCalls=0;[GracefulConsoleSignal]::FreeCalls=0;[GracefulConsoleSignal]::ReportedCount=0
  $mock.receipt=Join-Path $root ([guid]::NewGuid().ToString('N')+'.json')
}
function Invoke-Helper([switch]$ProbeOnly,[long]$Deadline=0){
  & $helper -TargetPid 9001 -ExpectedPath (Join-Path $root 'map-server.exe') -ExpectedCreationTicks $mock.ticks -ResultPath $mock.receipt -ProbeOnly:$ProbeOnly -DeadlineUtcTicks $Deadline
}
function Require([bool]$Value,[string]$Message){if(-not $Value){throw $Message}}
function Reject([string]$ErrorPrefix,[scriptblock]$Body){
  $rejected=$false
  try{& $Body|Out-Null}catch{Require ($_.Exception.Message.StartsWith($ErrorPrefix)) 'WRONG_REJECTION';$rejected=$true}
  Require $rejected 'EXPECTED_REJECTION_MISSING'
  $r=Get-Content -LiteralPath $mock.receipt -Raw|ConvertFrom-Json
  Require ($r.status -eq 'GRACEFUL_SIGNAL_FAILED' -and $r.error.StartsWith($ErrorPrefix) -and [GracefulConsoleSignal]::SendCalls -eq 0) 'FAILURE_NOT_PUBLISHED_OR_SIGNAL_SENT'
}
function Case([string]$Name,[scriptblock]$Body){Reset-Mock;& $Body;$cases.Add($Name)}
try{
  [IO.Directory]::CreateDirectory($root)|Out-Null
  Case 'isolated-console-signal' {Invoke-Helper|Out-Null;$r=Get-Content -LiteralPath $mock.receipt -Raw|ConvertFrom-Json;Require ($r.status -eq 'GRACEFUL_SIGNAL_SENT' -and $r.signal_sent_utc -and [GracefulConsoleSignal]::SendCalls -eq 1 -and [GracefulConsoleSignal]::FreeCalls -eq 2) 'SIGNAL_MISSING'}
  Case 'attach-only-probe-never-signals' {Invoke-Helper -ProbeOnly|Out-Null;$r=Get-Content -LiteralPath $mock.receipt -Raw|ConvertFrom-Json;Require ($r.status -eq 'GRACEFUL_SIGNAL_PROBE_OK' -and [GracefulConsoleSignal]::SendCalls -eq 0) 'PROBE_SIGNALED'}
  Case 'shared-login-console-rejected' {[GracefulConsoleSignal]::Members=[uint32[]]@(9001,$PID,8001);Reject 'GRACEFUL_SIGNAL_CONSOLE_SHARED' {Invoke-Helper}}
  Case 'shared-char-console-probe-rejected' {[GracefulConsoleSignal]::Members=[uint32[]]@(9001,$PID,8002);Reject 'GRACEFUL_SIGNAL_CONSOLE_SHARED' {Invoke-Helper -ProbeOnly}}
  Case 'shared-launcher-console-rejected' {[GracefulConsoleSignal]::Members=[uint32[]]@(9001,$PID,4555);Reject 'GRACEFUL_SIGNAL_CONSOLE_SHARED' {Invoke-Helper}}
  Case 'truncated-member-list-rejected' {[GracefulConsoleSignal]::ReportedCount=32;Reject 'GRACEFUL_SIGNAL_CONSOLE_SHARED' {Invoke-Helper}}
  Case 'missing-target-in-members-rejected' {[GracefulConsoleSignal]::Members=[uint32[]]@(8001,$PID);Reject 'GRACEFUL_SIGNAL_CONSOLE_SHARED' {Invoke-Helper}}
  Case 'attach-access-denied-published' {[GracefulConsoleSignal]::AttachOk=$false;Reject 'GRACEFUL_SIGNAL_ATTACH_FAILED:' {Invoke-Helper}}
  Case 'self-handler-failure-published' {[GracefulConsoleSignal]::GuardOk=$false;Reject 'GRACEFUL_SIGNAL_SELF_GUARD_FAILED' {Invoke-Helper}}
  Case 'identity-error-published-before-attach' {$mock.target.ExecutablePath+='wrong';Reject 'GRACEFUL_SIGNAL_TARGET_IDENTITY_MISMATCH' {Invoke-Helper}}
  Case 'generation-reuse-before-signal-rejected' {$mock.reused=$true;Reject 'GRACEFUL_SIGNAL_TARGET_IDENTITY_MISMATCH' {Invoke-Helper}}
  Case 'expired-helper-cannot-send-late-signal' {Reject 'GRACEFUL_SIGNAL_DEADLINE_EXCEEDED' {Invoke-Helper -Deadline ([datetime]::UtcNow.AddSeconds(-1).Ticks)}}
  $result=@{result='PASS';tests=$cases.Count;cases=@($cases);runtime='MOCK_ONLY';production_touched=$false;real_processes_started=0;real_ports_opened=0;os_tasks_created=0;launcher_interop_compiled=$true}
  $json=$result|ConvertTo-Json -Depth 4
  if($EvidencePath){[IO.File]::WriteAllText([IO.Path]::GetFullPath($EvidencePath),$json,[Text.UTF8Encoding]::new($false))}
  $json
}finally{
  $resolved=[IO.Path]::GetFullPath($root)
  $prefix=[IO.Path]::GetFullPath([IO.Path]::GetTempPath()).TrimEnd('\')+'\'
  if($resolved.StartsWith($prefix,[StringComparison]::OrdinalIgnoreCase) -and (Split-Path $resolved -Leaf) -like 'g231-console-*'){Remove-Item -LiteralPath $resolved -Recurse -Force}else{throw 'FIXTURE_CLEANUP_BOUNDARY'}
}
