#Requires -Version 5.1
$ErrorActionPreference = 'Stop'
if ($env:GI_RELIABILITY_APPLY -ne 'YES') {
  Write-Output 'GI_RELIABILITY_APPLY is not YES. Phase 2 template only.'
  exit 2
}

$exe = 'C:\Program Files\MariaDB 12.3\bin\mariadb-admin.exe'
$dir = 'C:\ProgramData\GhostIsland\reliability\textfile'
$user = $env:GI_MARIADB_USER
$pass = $env:GI_MARIADB_PASSWORD
if (-not (Test-Path -LiteralPath $exe)) { Write-Error 'MARIADB_ADMIN_MISSING'; exit 3 }
if ([string]::IsNullOrWhiteSpace($user) -or [string]::IsNullOrWhiteSpace($pass)) { Write-Error 'MARIADB_CREDENTIALS_MISSING'; exit 3 }
if ($user -match '[\s\"'']') { Write-Error 'MARIADB_USER_UNSUPPORTED'; exit 3 }
New-Item -ItemType Directory -Force -Path $dir | Out-Null

$psi = New-Object System.Diagnostics.ProcessStartInfo
$psi.FileName = $exe
$psi.Arguments = '--host=127.0.0.1 --port=3307 --protocol=tcp --user=' + $user + ' ping --silent'
$psi.UseShellExecute = $false
$psi.RedirectStandardOutput = $true
$psi.RedirectStandardError = $true
$psi.EnvironmentVariables['MYSQL_PWD'] = $pass
$proc = [System.Diagnostics.Process]::Start($psi)
$null = $proc.StandardOutput.ReadToEnd()
$null = $proc.StandardError.ReadToEnd()
$proc.WaitForExit()
$ok = $(if ($proc.ExitCode -eq 0) { 1 } else { 0 })
$stamp = [DateTimeOffset]::UtcNow.ToUnixTimeSeconds()
$body = "ghostisland_mariadb_ping $ok`nghostisland_mariadb_ping_timestamp_seconds $stamp`n"
$target = Join-Path $dir 'mariadb-ping.prom'
$tmp = $target + '.tmp'
[System.IO.File]::WriteAllText($tmp, $body, (New-Object System.Text.UTF8Encoding $false))
Move-Item -LiteralPath $tmp -Destination $target -Force
exit 0
