[CmdletBinding()]
param([int]$LoginPort=6901,[int]$CharPort=6122,[int]$MapPort=5122)
# Read-only live state for the single-item deploy (G8L-216): one process per rAthena server,
# its listener, and the map-server's established connection to char-server. Prints one JSON line.
$ErrorActionPreference='Stop'
function Get-One([string]$name){@(Get-CimInstance Win32_Process -Filter "Name='$name'")}
function Test-Listen([int]$port,$procs){
  if($procs.Count -ne 1){return $false}
  @(Get-NetTCPConnection -State Listen -LocalPort $port -ErrorAction SilentlyContinue|Where-Object OwningProcess -eq $procs[0].ProcessId).Count -gt 0
}
$login=Get-One 'login-server.exe';$char=Get-One 'char-server.exe';$map=Get-One 'map-server.exe'
$charConnected=$map.Count -eq 1 -and @(Get-NetTCPConnection -State Established -RemotePort $CharPort -ErrorAction SilentlyContinue|Where-Object OwningProcess -eq $map[0].ProcessId).Count -gt 0
[ordered]@{login=(Test-Listen $LoginPort $login);char=(Test-Listen $CharPort $char);map=(Test-Listen $MapPort $map);char_connected=$charConnected;map_processes=$map.Count}|ConvertTo-Json -Compress
