# One-shot read-only inventory. No sentinel tick, retention, attachment or restart.
$ErrorActionPreference = 'Stop'
. (Join-Path $PSScriptRoot '..\ro-stack\runtime-incident.lib.ps1')
$at = [DateTimeOffset]::UtcNow.ToString('o')
$ports = Get-IncidentPortState @(6901,6122,5122,3307,8788)
$names = @('login-server.exe','char-server.exe','map-server.exe','mysqld.exe','mariadbd.exe','procdump64.exe','openkore.exe','perl.exe')
$processes = @(Get-CimInstance Win32_Process -OperationTimeoutSec 5 | Where-Object { $_.Name -in $names -or ($_.Name -eq 'node.exe' -and $_.ProcessId -in $ports['8788']) } | Select-Object -First 100 | ForEach-Object {
  [pscustomobject]@{ name=$_.Name; pid=[int]$_.ProcessId; startAt=([DateTimeOffset]$_.CreationDate).ToUniversalTime().ToString('o'); path=$_.ExecutablePath; workingSetBytes=[long]$_.WorkingSetSize; handles=[int]$_.HandleCount }
})
$disks = @(Get-CimInstance Win32_LogicalDisk -Filter 'DriveType=3' -OperationTimeoutSec 5 | Select-Object DeviceID,Size,FreeSpace)
[pscustomobject]@{ observedAt=$at; processes=$processes; ports=$ports; disks=$disks; cpuRate='NOT_MEASURED'; networkRate='NOT_MEASURED'; clockOffsetMs=$null; openKoreRuntimeCount='UNKNOWN_PERL_IDENTITY_REQUIRES_CANONICAL_DETECTOR' } | ConvertTo-Json -Depth 8 -Compress
