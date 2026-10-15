[CmdletBinding()]
param(
  [int]$TargetPid = 0,
  [string]$RequiredNamesPath = '',
  [string]$ExpectedScriptPath = ''
)
$ErrorActionPreference = 'Stop'
if (-not $RequiredNamesPath) {$RequiredNamesPath=Join-Path $PSScriptRoot 'dashboard-required-environment.json'}
if (-not $ExpectedScriptPath) {$ExpectedScriptPath=Join-Path $PSScriptRoot 'dashboard.mjs'}
$result = [ordered]@{status='FAILED'; pid=$TargetPid; present=@(); missing=@(); error=$null}
$stage = 'REQUIRED_NAMES_READ_FAILED'
try {
  [string[]]$required = Get-Content -LiteralPath $RequiredNamesPath -Raw -Encoding UTF8 | ConvertFrom-Json
  if (-not $required.Count -or @($required | Where-Object {$_ -cnotmatch '^[A-Z][A-Z0-9_]+$'}).Count) {throw 'INVALID_REQUIRED_NAMES'}
  if (-not $TargetPid) {
    $listeners = @(Get-NetTCPConnection -LocalPort 8788 -State Listen)
    if ($listeners.Count -ne 1) {throw 'DASHBOARD_LISTENER_COUNT'}
    $TargetPid = [int]$listeners[0].OwningProcess
  }
  $result.pid = $TargetPid
  $stage = 'DASHBOARD_IDENTITY_MISMATCH'
  $before = Get-CimInstance Win32_Process -Filter "ProcessId=$TargetPid"
  if (-not $before -or $before.Name -ine 'node.exe' -or -not [IO.Path]::IsPathRooted($ExpectedScriptPath) -or
      $before.CommandLine.IndexOf($ExpectedScriptPath,[StringComparison]::OrdinalIgnoreCase) -lt 0) {throw 'DASHBOARD_IDENTITY_MISMATCH'}
  if (-not ('DashboardEnvironmentNames' -as [type])) {
    $stage = 'ENVIRONMENT_READER_COMPILE_FAILED'
    Add-Type -TypeDefinition @'
using System;
using System.Text;
using System.Collections.Generic;
using System.Runtime.InteropServices;
public static class DashboardEnvironmentNames {
  [DllImport("kernel32.dll", SetLastError=true)] static extern IntPtr OpenProcess(uint access, bool inherit, int pid);
  [DllImport("kernel32.dll")] static extern bool CloseHandle(IntPtr handle);
  [DllImport("kernel32.dll", SetLastError=true)] static extern bool ReadProcessMemory(IntPtr handle, IntPtr address, byte[] buffer, int size, out IntPtr read);
  [DllImport("ntdll.dll")] static extern int NtQueryInformationProcess(IntPtr handle, int kind, IntPtr[] info, int size, out int returned);
  static byte[] Read(IntPtr handle, long address, int size) {
    var bytes = new byte[size]; IntPtr read;
    if (!ReadProcessMemory(handle, new IntPtr(address), bytes, size, out read) || read.ToInt64() != size) throw new Exception("ENVIRONMENT_READ_FAILED");
    return bytes;
  }
  public static string[] ReadNames(int pid) {
    if (IntPtr.Size != 8) throw new Exception("X64_READER_REQUIRED");
    var handle = OpenProcess(0x410, false, pid);
    if (handle == IntPtr.Zero) throw new Exception("PROCESS_OPEN_FAILED");
    try {
      var info = new IntPtr[6]; int returned;
      if (NtQueryInformationProcess(handle, 0, info, 48, out returned) != 0) throw new Exception("PROCESS_QUERY_FAILED");
      long parameters = BitConverter.ToInt64(Read(handle, info[1].ToInt64()+0x20, 8),0);
      long environment = BitConverter.ToInt64(Read(handle, parameters+0x80, 8),0);
      var names = new HashSet<string>(StringComparer.OrdinalIgnoreCase);
      var name = new StringBuilder(); bool value = false; bool previousNull = false;
      // Read only through the terminating double NUL. Never return or log values.
      for (int offset=0; offset<1048576; offset+=2) {
        char c = (char)BitConverter.ToUInt16(Read(handle, environment+offset, 2),0);
        if (c == '\0') {
          if (previousNull) return new List<string>(names).ToArray();
          if (value && name.Length>0) names.Add(name.ToString());
          name.Clear(); value=false; previousNull=true;
        } else {
          previousNull=false;
          if (!value) {if (c=='=') value=true; else name.Append(c);}
        }
      }
      throw new Exception("ENVIRONMENT_LIMIT_EXCEEDED");
    } finally {CloseHandle(handle);}
  }
}
'@
  }
  $stage = 'ENVIRONMENT_READ_FAILED'
  $names = [DashboardEnvironmentNames]::ReadNames($TargetPid)
  $after = Get-CimInstance Win32_Process -Filter "ProcessId=$TargetPid"
  if (-not $after -or $before.CreationDate -ne $after.CreationDate) {throw 'DASHBOARD_GENERATION_CHANGED'}
  $result.present = @($required | Where-Object {$_ -in $names})
  $result.missing = @($required | Where-Object {$_ -notin $names})
  if ($result.missing.Count) {$result.error='REQUIRED_ENVIRONMENT_MISSING'} else {$result.status='PASS'}
} catch {
  # Exception details from system APIs never enter the receipt.
  $result.error=$stage
}
[Console]::Out.WriteLine(($result | ConvertTo-Json -Depth 3 -Compress))
if ($result.status -ne 'PASS') {exit 1}
exit 0
