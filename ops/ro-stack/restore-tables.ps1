# Windows PowerShell 5.1. Restores a tables.sql produced by backup-tables.ps1. stdout is JSON.
[CmdletBinding()]
param(
  [string[]]$Tables = @(),
  [string]$DumpPath = '',
  [string]$ExpectedSha256 = '',
  [string]$MysqlPath = 'mysql.exe',
  [switch]$ConfirmWritersStopped,
  [switch]$AllowTargetOverride,
  [string]$SecretFilePath = '',
  [int]$TimeoutSeconds = 1800
)

$ErrorActionPreference = 'Stop'
Set-StrictMode -Version Latest
$utf8 = New-Object System.Text.UTF8Encoding($false)
[Console]::OutputEncoding = $utf8
$stage = 'INVALID_INPUT'
$exitCode = 1
$credentialDirectory = $null
$result = [ordered]@{ schema = 'table-restore-v1'; status = 'FAILED'; target = $null; tables = @(); sha256 = $null; error = $null }
. ([IO.Path]::Combine($PSScriptRoot, 'backup-tables-common.ps1'))

# Every statement that names a table must name a listed one; database switches are refused.
function Test-DumpScope([string]$Path, [string[]]$Expected) {
  $allowed = @{}; foreach ($t in $Expected) { $allowed[$t] = $true }
  $created = @{}
  $reader = New-Object IO.StreamReader($Path, $utf8)
  try {
    while ($null -ne ($line = $reader.ReadLine())) {
      if ($line -cmatch '\A(?i:CREATE DATABASE|DROP DATABASE|USE )') { return $false }
      if ($line -cmatch '\A(?:DROP TABLE (?:IF EXISTS )?|CREATE TABLE (?:IF NOT EXISTS )?|INSERT INTO |LOCK TABLES |ALTER TABLE )`([^`]*)`') {
        if (-not $allowed.ContainsKey($Matches[1])) { return $false }
        if ($line.StartsWith('CREATE TABLE ')) { $created[$Matches[1]] = $true }
      }
    }
  } finally { $reader.Dispose() }
  foreach ($t in $Expected) { if (-not $created.ContainsKey($t)) { return $false } }
  return $true
}

try {
  if ($Tables.Count -eq 0 -or [string]::IsNullOrWhiteSpace($DumpPath)) { throw 'INVALID_INPUT' }
  $seen = @{}
  foreach ($table in $Tables) {
    if ($null -eq $table -or $table -cnotmatch '\A[A-Za-z0-9_]+\z' -or $seen.ContainsKey($table)) { throw 'INVALID_INPUT' }
    $seen[$table] = $true
  }
  if (($SecretFilePath -and -not $AllowTargetOverride) -or $TimeoutSeconds -lt 1 -or $TimeoutSeconds -gt 86400) { throw 'INVALID_INPUT' }
  if ($ExpectedSha256 -and $ExpectedSha256 -cnotmatch '\A[0-9a-f]{64}\z') { throw 'INVALID_INPUT' }
  # Restore overwrites the listed tables, so the operator must have stopped every writer first.
  $stage = 'WRITERS_NOT_CONFIRMED'
  if (-not $ConfirmWritersStopped) { throw 'WRITERS_NOT_CONFIRMED' }
  $stage = 'DUMP_UNAVAILABLE'
  $dump = [IO.Path]::GetFullPath($DumpPath)
  if (-not [IO.File]::Exists($dump) -or (Get-Item -LiteralPath $dump).Length -eq 0) { throw 'DUMP_UNAVAILABLE' }
  $result.sha256 = (Get-FileHash -LiteralPath $dump -Algorithm SHA256).Hash.ToLowerInvariant()
  $stage = 'DUMP_MISMATCH'
  if ($ExpectedSha256 -and $ExpectedSha256 -ne $result.sha256) { throw 'DUMP_MISMATCH' }
  if (-not (Test-DumpScope $dump $Tables)) { throw 'DUMP_MISMATCH' }
  $stage = 'CREDENTIALS_UNAVAILABLE'
  $secretFile = if ($SecretFilePath) { [IO.Path]::GetFullPath($SecretFilePath) } else { $DefaultSecretFile }
  $settings = Resolve-DbSettings $secretFile ([bool]$AllowTargetOverride)
  $password = $settings.password
  if (-not $password -or $password.Contains([string][char]0) -or -not $settings.user -or $settings.database -cnotmatch '\A[A-Za-z0-9_]+\z' -or $settings.port -notmatch '\A[0-9]{1,5}\z' -or [int]$settings.port -lt 1 -or [int]$settings.port -gt 65535) { throw 'CREDENTIALS_UNAVAILABLE' }
  $result.target = '{0}:{1}/{2}' -f $settings.host, $settings.port, $settings.database
  $stage = 'SECRET_IN_METADATA'
  foreach ($value in @($dump, $MysqlPath, $settings.database) + $Tables) { if ($value.Contains($password)) { throw 'SECRET_IN_METADATA' } }
  $stage = 'CLIENT_UNAVAILABLE'
  $executable = (Get-Command $MysqlPath -CommandType Application).Source
  $stage = 'CREDENTIAL_FILE_FAILED'
  $credentialRoot = if ($SecretFilePath) { [IO.Path]::GetDirectoryName($secretFile) } else { [IO.Path]::GetDirectoryName($DefaultSecretFile) }
  $credentialDirectory = [IO.Path]::Combine($credentialRoot, 'db-restore-' + [guid]::NewGuid().ToString('N'))
  New-PrivateDirectory $credentialDirectory
  $optionFile = [IO.Path]::Combine($credentialDirectory, 'client.cnf')
  Write-OptionFile $optionFile $settings $utf8
  $stage = 'RESTORE_FAILED'
  $arguments = @("--defaults-file=$optionFile", '--default-character-set=utf8mb4', '--batch', $settings.database)
  $exit = Invoke-Client $executable $arguments $TimeoutSeconds $dump
  if ($null -eq $exit) { $stage = 'RESTORE_TIMEOUT'; throw 'RESTORE_TIMEOUT' }
  if ($exit -ne 0) { throw 'RESTORE_FAILED' }
  $result.tables = @($Tables)
  $result.status = 'RESTORED'
  $exitCode = 0
} catch {
  $result.error = $stage
} finally {
  try {
    if ($credentialDirectory -and [IO.Directory]::Exists($credentialDirectory)) {
      [IO.File]::Delete([IO.Path]::Combine($credentialDirectory, 'client.cnf'))
      [IO.Directory]::Delete($credentialDirectory)
    }
  } catch { $result.status = 'FAILED'; $result.error = 'CLEANUP_FAILED'; $exitCode = 1 }
}

[Console]::Out.WriteLine(($result | ConvertTo-Json -Depth 5 -Compress))
if ($result.target) { [Console]::Error.WriteLine(('TARGET {0} override={1}' -f $result.target, [bool]$AllowTargetOverride)) }
if ($exitCode -eq 0) { [Console]::Error.WriteLine(('RESTORED tables={0} sha256={1}' -f ($Tables -join ','), $result.sha256)) }
else { [Console]::Error.WriteLine(('FAILED {0}' -f $result.error)) }
exit $exitCode
