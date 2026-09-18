# AC3 — start the dedicated isolated p2b stack (ports 6905/6126/5126, DB test_p2b_isolated).
# Production ports (5122/6122/6901) are never touched.
param(
  [int]$AccountId = 2000032,
  [int]$CharId = 150032,
  [string]$FarmMaps = 'prontera',
  [string]$FarmMobs = '1002',
  [switch]$MapOnly,
  [switch]$NoKill
)
$ErrorActionPreference = 'Stop'
$repo = Split-Path -Parent (Split-Path -Parent $PSScriptRoot)
$container = Split-Path -Parent $repo
$root = Join-Path $container '.tmp-pa-iso-runtime'
$dest = Join-Path $root 'candidate-v1-p2b'
$log = Join-Path $repo 'tmp\ac3-iso'
New-Item -ItemType Directory -Force -Path $log | Out-Null

if (-not $NoKill) {
  $existing = Get-CimInstance Win32_Process -Filter "name='map-server.exe'" |
    Where-Object { $_.CommandLine -like "*candidate-v1-p2b*" }
  foreach ($proc in $existing) { Stop-Process -Id $proc.ProcessId -Force -ErrorAction SilentlyContinue }
  if ($existing) { Start-Sleep -Seconds 3 }
}

function Start-IsoProcess([string]$exe, [string]$outName) {
  $path = Join-Path $dest $exe
  if (-not (Test-Path -LiteralPath $path)) { throw "MISSING_EXE $path" }
  Start-Process -FilePath $path -WorkingDirectory $dest `
    -RedirectStandardOutput (Join-Path $log $outName) `
    -RedirectStandardError (Join-Path $log "$outName.err") `
    -PassThru -WindowStyle Hidden
}

function Wait-Port([int]$Port, [int]$TimeoutSec, [System.Diagnostics.Process]$Proc) {
  $deadline = (Get-Date).AddSeconds($TimeoutSec)
  while ((Get-Date) -lt $deadline) {
    if ($Proc -and $Proc.HasExited) { throw "PROCESS_EXIT port=$Port code=$($Proc.ExitCode)" }
    try {
      $client = New-Object System.Net.Sockets.TcpClient
      $client.Connect('127.0.0.1', $Port)
      $client.Close()
      return $true
    } catch { Start-Sleep -Milliseconds 400 }
  }
  throw "PORT_TIMEOUT $Port"
}

if (-not $MapOnly) {
  $login = Start-IsoProcess 'login-server.exe' 'login.out'
  Wait-Port 6905 90 $login | Out-Null
  Write-Output 'LOGIN_READY 6905'
  $char = Start-IsoProcess 'char-server.exe' 'char.out'
  Wait-Port 6126 120 $char | Out-Null
  Write-Output 'CHAR_READY 6126'
}

$env:PERSISTENT_AGENT_ENABLED = '1'
$env:PERSISTENT_AGENT_ALLOWLIST = "$AccountId"
$env:PERSISTENT_AGENT_CID_ALLOWLIST = "$CharId"
$env:PERSISTENT_AGENT_POLL_MS = '500'
$env:PERSISTENT_AGENT_NAVIGATION_ENABLED = '1'
$env:PERSISTENT_AGENT_NAVIGATION_MAPS = $FarmMaps
$env:PERSISTENT_AGENT_FARM_MAPS = $FarmMaps
$env:PERSISTENT_AGENT_FARM_MOBS = $FarmMobs
$env:PERSISTENT_AGENT_LOOT_ENABLED = '1'
$env:PERSISTENT_AGENT_SURVIVAL_ENABLED = '1'
$env:PERSISTENT_AGENT_DEATH_RECOVERY_ENABLED = '0'
$env:PERSISTENT_AGENT_HP_ITEMS = '501'
$env:PERSISTENT_AGENT_LIVE_STATUS_ENABLED = '1'
$env:PERSISTENT_AGENT_LIVE_STATUS_EXPORT_MS = '1000'

$map = Start-IsoProcess 'map-server.exe' 'map.out'
Wait-Port 5126 240 $map | Out-Null
Write-Output 'MAP_READY 5126'
Write-Output "MAP_PID=$($map.Id)"
