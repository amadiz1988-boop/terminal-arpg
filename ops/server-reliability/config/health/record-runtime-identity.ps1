#Requires -Version 5.1
$ErrorActionPreference = 'Stop'
if ($env:GI_RELIABILITY_APPLY -ne 'YES') {
  Write-Output 'GI_RELIABILITY_APPLY is not YES. Phase 2 template only.'
  exit 2
}

$root = 'C:\ProgramData\GhostIsland\reliability\identity'
New-Item -ItemType Directory -Force -Path $root | Out-Null
$log = Join-Path $root 'runtime-identity.jsonl'
$statePath = Join-Path $root 'last-start.json'
$state = @{}
if (Test-Path -LiteralPath $statePath) {
  $raw = Get-Content -LiteralPath $statePath -Raw | ConvertFrom-Json
  foreach ($prop in @($raw.PSObject.Properties)) {
    $state[$prop.Name] = [string]$prop.Value
  }
}

$names = @('login-server.exe','char-server.exe','map-server.exe','mysqld.exe')
foreach ($name in $names) {
  $procs = @(Get-CimInstance Win32_Process -Filter ("Name='" + $name + "'"))
  if ($procs.Count -ne 1) { continue }
  $proc = $procs[0]
  $path = $proc.ExecutablePath
  if ([string]::IsNullOrWhiteSpace($path) -or -not (Test-Path -LiteralPath $path)) { continue }
  $start = $proc.CreationDate.ToUniversalTime().ToString('o')
  if ($state.ContainsKey($name) -and $state[$name] -eq $start) { continue }
  $hash = (Get-FileHash -LiteralPath $path -Algorithm SHA256).Hash
  $item = Get-Item -LiteralPath $path
  $row = [ordered]@{
    utc = [DateTime]::UtcNow.ToString('o')
    process = $name
    pid = $proc.ProcessId
    path = $path
    sha256 = $hash
    fileVersion = $item.VersionInfo.FileVersion
    fileWriteUtc = $item.LastWriteTimeUtc.ToString('o')
    processStartUtc = $start
  }
  ($row | ConvertTo-Json -Compress) + [Environment]::NewLine | Add-Content -LiteralPath $log -Encoding utf8
  $state[$name] = $start
}
$state | ConvertTo-Json | Set-Content -LiteralPath $statePath -Encoding utf8
exit 0
