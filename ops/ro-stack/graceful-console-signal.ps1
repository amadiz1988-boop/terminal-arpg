[CmdletBinding()]
param(
  [Parameter(Mandatory=$true)][ValidateRange(1,2147483647)][int]$TargetPid,
  [Parameter(Mandatory=$true)][string]$ExpectedPath,
  [long]$ExpectedCreationTicks,
  [string]$ResultPath,
  [switch]$ProbeOnly,
  [long]$DeadlineUtcTicks
)
$ErrorActionPreference='Stop'
. (Join-Path $PSScriptRoot 'runtime-guard.lib.ps1')
$lease=$null
$result=[ordered]@{status='GRACEFUL_SIGNAL_FAILED';pid=$TargetPid;creation_ticks=$ExpectedCreationTicks}
try {
  $lease=Open-RuntimeProcess $TargetPid $ExpectedPath $ExpectedCreationTicks
  $target=Get-CimInstance Win32_Process -Filter "ProcessId=$TargetPid"
  if(-not $target -or -not $target.ExecutablePath -or
      -not (Test-RuntimeSamePath $target.ExecutablePath $ExpectedPath)){throw 'GRACEFUL_SIGNAL_TARGET_IDENTITY_MISMATCH'}
  $creationDelta=$lease.CreationTicks-([datetime]$target.CreationDate).ToUniversalTime().Ticks
  if($creationDelta -lt 0 -or $creationDelta -gt 9 -or
      $target.SessionId -ne [Diagnostics.Process]::GetCurrentProcess().SessionId){throw 'GRACEFUL_SIGNAL_TARGET_GENERATION_OR_SESSION_MISMATCH'}
  if(-not ('GracefulConsoleSignal' -as [type])){
    Add-Type -TypeDefinition @'
using System;
using System.Runtime.InteropServices;
public static class GracefulConsoleSignal {
  [DllImport("kernel32.dll", SetLastError=true)] public static extern bool FreeConsole();
  [DllImport("kernel32.dll", SetLastError=true)] public static extern bool AttachConsole(uint processId);
  [DllImport("kernel32.dll", SetLastError=true)] public static extern bool SetConsoleCtrlHandler(IntPtr handler, bool add);
  [DllImport("kernel32.dll", SetLastError=true)] public static extern bool GenerateConsoleCtrlEvent(uint eventType, uint processGroupId);
  [DllImport("kernel32.dll", SetLastError=true)] public static extern uint GetConsoleProcessList([Out] uint[] processList, uint count);
}
'@
  }
  [GracefulConsoleSignal]::FreeConsole()|Out-Null
  if(-not [GracefulConsoleSignal]::AttachConsole([uint32]$TargetPid)){throw ('GRACEFUL_SIGNAL_ATTACH_FAILED:'+ [Runtime.InteropServices.Marshal]::GetLastWin32Error())}
  try{
    if(-not [GracefulConsoleSignal]::SetConsoleCtrlHandler([IntPtr]::Zero,$true)){throw 'GRACEFUL_SIGNAL_SELF_GUARD_FAILED'}
    $members=[uint32[]]::new(16)
    $count=[GracefulConsoleSignal]::GetConsoleProcessList($members,$members.Length)
    # Only the map and this helper may share the console, including during probe.
    if($count -ne 2 -or $count -gt $members.Length -or
        @($members|Select-Object -First $count|Where-Object {$_ -notin @($TargetPid,$PID)}).Count -or
        $TargetPid -notin $members -or $PID -notin $members){throw 'GRACEFUL_SIGNAL_CONSOLE_SHARED'}
    $current=Get-CimInstance Win32_Process -Filter "ProcessId=$TargetPid"
    if(-not $current -or -not (Test-RuntimeSamePath $current.ExecutablePath $ExpectedPath) -or
        ($lease.CreationTicks-([datetime]$current.CreationDate).ToUniversalTime().Ticks) -lt 0 -or
        ($lease.CreationTicks-([datetime]$current.CreationDate).ToUniversalTime().Ticks) -gt 9){throw 'GRACEFUL_SIGNAL_TARGET_IDENTITY_MISMATCH'}
    if($lease.HasExited){throw 'GRACEFUL_SIGNAL_TARGET_EXITED'}
    if($DeadlineUtcTicks -and [datetime]::UtcNow.Ticks -ge $DeadlineUtcTicks){throw 'GRACEFUL_SIGNAL_DEADLINE_EXCEEDED'}
    $result.console_members=@($TargetPid,$PID)
    $result.checked_utc=[datetime]::UtcNow.ToString('o')
    if($ProbeOnly){$result.status='GRACEFUL_SIGNAL_PROBE_OK'}else{
      if(-not [GracefulConsoleSignal]::GenerateConsoleCtrlEvent(0,0)){throw ('GRACEFUL_SIGNAL_SEND_FAILED:'+ [Runtime.InteropServices.Marshal]::GetLastWin32Error())}
      $result.status='GRACEFUL_SIGNAL_SENT'
      $result.signal_sent_utc=[datetime]::UtcNow.ToString('o')
    }
  }finally{[GracefulConsoleSignal]::FreeConsole()|Out-Null}
  Write-Output ($result.status+' pid='+$TargetPid)
}catch{
  $result.error=$_.Exception.Message
  throw
}finally{
  if($lease){$lease.Dispose()}
  if($ResultPath){
    $pending=$ResultPath+'.pending'
    try{
      [IO.File]::WriteAllText($pending,($result|ConvertTo-Json -Depth 4 -Compress),[Text.UTF8Encoding]::new($false))
      [IO.File]::Move($pending,$ResultPath)
    }finally{if(Test-Path -LiteralPath $pending){Remove-Item -LiteralPath $pending}}
  }
}
