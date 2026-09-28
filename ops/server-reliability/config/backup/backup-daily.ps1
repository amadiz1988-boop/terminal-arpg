#Requires -Version 5.1
$ErrorActionPreference = 'Stop'
if ($env:GI_RELIABILITY_APPLY -ne 'YES') {
  Write-Output 'GI_RELIABILITY_APPLY is not YES. Phase 2 template only.'
  exit 2
}

$dumpExe = 'C:\Program Files\MariaDB 12.3\bin\mariadb-dump.exe'
$restic = $env:GI_RESTIC_EXE
if ([string]::IsNullOrWhiteSpace($restic)) {
  $restic = 'C:\ProgramData\GhostIsland\reliability\bin\restic.exe'
}
$repo = $env:RESTIC_REPOSITORY
$user = $env:GI_MARIADB_USER
$pass = $env:GI_MARIADB_PASSWORD
if (-not (Test-Path -LiteralPath $dumpExe)) { Write-Error 'MARIADB_DUMP_MISSING'; exit 3 }
if (-not (Test-Path -LiteralPath $restic)) { Write-Error 'RESTIC_MISSING'; exit 3 }
if ([string]::IsNullOrWhiteSpace($repo)) { Write-Error 'RESTIC_REPOSITORY_MISSING'; exit 3 }
if ([string]::IsNullOrWhiteSpace($env:RESTIC_PASSWORD) -and [string]::IsNullOrWhiteSpace($env:RESTIC_PASSWORD_FILE)) {
  Write-Error 'RESTIC_PASSWORD_MISSING'
  exit 3
}
if ([string]::IsNullOrWhiteSpace($user) -or [string]::IsNullOrWhiteSpace($pass)) { Write-Error 'MARIADB_CREDENTIALS_MISSING'; exit 3 }
if ($user -match '[\s\"'']') { Write-Error 'MARIADB_USER_UNSUPPORTED'; exit 3 }

$localAck = $env:GI_LOCAL_REPOSITORY_ACK -eq 'YES'
$repoOnC = $repo -like 'C:*' -or $repo -like '\\?\C:*'
if ($repoOnC -and -not $localAck) {
  Write-Error 'OFFSITE_BACKUP_TARGET_MISSING'
  exit 6
}
$offsite = $(if ($repoOnC) { 0 } else { 1 })

$root = 'C:\ProgramData\GhostIsland\reliability'
$stage = Join-Path $root 'backup\staging'
$text = Join-Path $root 'textfile'
New-Item -ItemType Directory -Force -Path $stage, $text | Out-Null
$flag = Join-Path $root 'backup\check-failed.flag'
$stamp = [DateTime]::UtcNow.ToString('yyyyMMddTHHmmssZ')
$out = Join-Path $stage ('ragnarok-' + $stamp + '.sql')

$psi = New-Object System.Diagnostics.ProcessStartInfo
$psi.FileName = $dumpExe
$psi.Arguments = '--host=127.0.0.1 --port=3307 --protocol=tcp --user=' + $user + ' --single-transaction --routines --events --result-file="' + $out + '" --databases ragnarok'
$psi.UseShellExecute = $false
$psi.RedirectStandardError = $true
$psi.EnvironmentVariables['MYSQL_PWD'] = $pass
$dump = [System.Diagnostics.Process]::Start($psi)
$dumpErr = $dump.StandardError.ReadToEnd()
$dump.WaitForExit()
if ($dump.ExitCode -ne 0) {
  if ($dumpErr) { Write-Output 'DUMP_FAILED' }
  exit 4
}

$include = @(
  $out,
  'C:\Users\Administrator\ghost-island-production\ro-stack\.local\ro-stack\rathena\conf',
  (Join-Path $root 'services'),
  (Join-Path $root 'identity')
) | Where-Object { Test-Path -LiteralPath $_ }

& $restic backup @include --exclude 'secrets.json' --exclude '*.log' --tag ghost-island-daily
if ($LASTEXITCODE -ne 0) { exit 4 }

if (Test-Path -LiteralPath $flag) {
  Write-Output 'FORGET_SKIPPED_PREVIOUS_CHECK_FAILED'
} else {
  & $restic forget --tag ghost-island-daily --keep-daily 7 --keep-weekly 5 --keep-monthly 12 --prune
  if ($LASTEXITCODE -ne 0) { exit 5 }
  & $restic check
  if ($LASTEXITCODE -ne 0) {
    New-Item -ItemType File -Force -Path $flag | Out-Null
    Write-Output 'RETENTION_APPLIED_CHECK_FAILED'
    exit 5
  }
}

$unix = [DateTimeOffset]::UtcNow.ToUnixTimeSeconds()
$prom = "ghostisland_backup_last_success_timestamp_seconds $unix`nghostisland_backup_offsite_configured $offsite`n"
$target = Join-Path $text 'backup.prom'
$tmp = $target + '.tmp'
[System.IO.File]::WriteAllText($tmp, $prom, (New-Object System.Text.UTF8Encoding $false))
Move-Item -LiteralPath $tmp -Destination $target -Force
exit 0
