[CmdletBinding()]
param()
$ErrorActionPreference='Stop'
. (Join-Path $PSScriptRoot '..\runtime-guard.lib.ps1')
$root=Join-Path $env:TEMP ('lease-test-'+[guid]::NewGuid().ToString('N'))
[IO.Directory]::CreateDirectory($root)|Out-Null
$child=$null;$lease=$null;$checks=0
function Require([bool]$Condition,[string]$Message){if(-not $Condition){throw $Message};$script:checks++}
function Denied([scriptblock]$Action){$denied=$false;try{& $Action}catch{$denied=$true};Require $denied 'IDENTITY_CHANGE_ACCEPTED'}
try {
  $shell=Join-Path $env:SystemRoot 'System32\WindowsPowerShell\v1.0\powershell.exe'
  $command='$event=New-Object Threading.ManualResetEvent($false);$null=$event.WaitOne(120000)'
  $encoded=[Convert]::ToBase64String([Text.Encoding]::Unicode.GetBytes($command))
  $child=Start-Process -FilePath $shell -ArgumentList @('-NoProfile','-NonInteractive','-EncodedCommand',$encoded) -WindowStyle Hidden -PassThru
  # Cache the self-owned process handle before reading its generation.
  $null=$child.Handle
  $ticks=$child.StartTime.ToUniversalTime().Ticks
  Denied {Open-RuntimeProcess $child.Id $shell ($ticks+[TimeSpan]::TicksPerSecond)}
  Denied {Open-RuntimeProcess $child.Id $shell ($ticks-[TimeSpan]::TicksPerSecond)}
  Denied {Open-RuntimeProcess $child.Id $shell 0}
  $foreign=Join-Path $root 'powershell.exe';[IO.File]::WriteAllText($foreign,'inert')
  Denied {Open-RuntimeProcess $child.Id $foreign $ticks}
  Require (-not $child.HasExited) 'REJECTED_IDENTITY_STOPPED_CHILD'
  $cim=Get-CimInstance Win32_Process -Filter "ProcessId=$($child.Id)" -ErrorAction Stop
  $cimTicks=([datetime]$cim.CreationDate).ToUniversalTime().Ticks
  $cimLease=Open-RuntimeProcess $child.Id $shell $cimTicks
  try{Require ($cimLease.CreationTicks-$cimTicks -ge 0 -and $cimLease.CreationTicks-$cimTicks -le 9) 'CIM_RESOLUTION_MISMATCH'}finally{$cimLease.Dispose()}
  $lease=Open-RuntimeProcess $child.Id $shell $ticks
  Require ($lease.Id -eq $child.Id -and -not $lease.HasExited) 'HANDLE_NOT_BOUND'
  $lease.Terminate()
  Require ($lease.WaitForExit(5000)) 'OWNED_HANDLE_STOP_TIMEOUT'
  Denied {$lease.Terminate()}
  # Real 8.3 spelling, case, slash and trailing-directory aliases.
  Add-Type -TypeDefinition @'
using System.Text;
using System.Runtime.InteropServices;
public static class RuntimeShortPathFixture {
  [DllImport("kernel32.dll",CharSet=CharSet.Unicode,SetLastError=true)]
  public static extern uint GetShortPathName(string path,StringBuilder buffer,uint size);
}
'@
  $buffer=New-Object Text.StringBuilder 32768
  $longPath=Get-RuntimeNormalizedPath $foreign
  $length=[RuntimeShortPathFixture]::GetShortPathName($longPath,$buffer,$buffer.Capacity)
  Require ($length -gt 0 -and $buffer.ToString() -match '~' -and (Test-RuntimeSamePath $buffer.ToString() $longPath)) 'SHORT_NAME_NOT_RESOLVED'
  Require (Test-RuntimeSamePath $shell.ToUpperInvariant().Replace('\','/') $shell) 'CASE_SLASH_ALIAS_REJECTED'
  Require (Test-RuntimePathCanonical ($root+'\') $root) 'TRAILING_SLASH_REJECTED'
  Require (-not (Test-RuntimeSamePath '\\?\UNC\unavailable.invalid\share\x.exe' '\\?\UNC\unavailable.invalid\share\x.exe')) 'EXTENDED_UNC_ACCEPTED'
  Write-Output "RUNTIME_PROCESS_LEASE_PASS checks=$checks own_pid=$($child.Id)"
} finally {
  if($lease){$lease.Dispose()}
  # Only the process returned by this run's Start-Process is eligible for cleanup.
  if($child){if(-not $child.HasExited){$child.Kill();$null=$child.WaitForExit(5000)};$child.Dispose()}
  [IO.Directory]::Delete($root,$true)
}
