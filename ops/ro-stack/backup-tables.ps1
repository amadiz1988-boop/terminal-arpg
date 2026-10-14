# Windows PowerShell 5.1. stdout is JSON; stderr contains only safe summaries.
[CmdletBinding()]
param(
  [string[]]$Tables = @(),
  [string]$OutputDirectory = '',
  [string]$MysqldumpPath = 'mysqldump.exe',
  [switch]$DryRun,
  [string]$MockMysqldumpPath = '',
  [switch]$AllowTargetOverride,
  [string]$SecretFilePath = '',
  [int]$TimeoutSeconds = 600
)

$ErrorActionPreference = 'Stop'
Set-StrictMode -Version Latest
$utf8 = New-Object System.Text.UTF8Encoding($false)
[Console]::OutputEncoding = $utf8
$stage = 'INVALID_INPUT'
$exitCode = 1
$credentialDirectory = $null
$partialPath = $null
$runDirectory = $null
$password = $null
$result = [ordered]@{ schema = 'table-backup-v2'; status = 'FAILED'; mode = 'LIVE'; target = $null; tables = @(); dump = $null; error = $null; cleanup = $null }

. ([IO.Path]::Combine($PSScriptRoot, 'backup-tables-common.ps1'))

function Test-PasswordInFile([string]$Path, [string]$Secret) {
  $needles = @($Secret, (Quote-Option $Secret).Trim('"'), $Secret.Replace('\', '\\').Replace("'", "\'"))
  $maximum = ($needles | ForEach-Object { $_.Length } | Measure-Object -Maximum).Maximum
  $reader = [IO.File]::OpenText($Path)
  try {
    $buffer = New-Object char[] 65536
    $tail = ''
    while (($count = $reader.Read($buffer, 0, $buffer.Length)) -gt 0) {
      $text = $tail + (New-Object string($buffer, 0, $count))
      foreach ($needle in $needles) { if ($text.Contains($needle)) { return $true } }
      $keep = [Math]::Min($maximum - 1, $text.Length)
      $tail = $text.Substring($text.Length - $keep)
    }
    return $false
  } finally { $reader.Dispose() }
}

function Test-DumpComplete([string]$Path, [string[]]$Expected) {
  $length = (Get-Item -LiteralPath $Path).Length
  $stream = [IO.File]::OpenRead($Path)
  try {
    $size = [int][Math]::Min(4096, $length)
    [void]$stream.Seek(-$size, 'End')
    $buffer = New-Object byte[] $size
    [void]$stream.Read($buffer, 0, $size)
  } finally { $stream.Dispose() }
  $lines = $utf8.GetString($buffer).Split("`n") | ForEach-Object { $_.TrimEnd("`r") } | Where-Object { $_ -ne '' }
  if (-not $lines -or $lines[-1] -cnotlike '-- Dump completed*') { return $false }
  # Stream the file: dumps can be large, only the CREATE TABLE headers matter.
  $found = @{}
  $reader = New-Object IO.StreamReader($Path, $utf8)
  try {
    while ($null -ne ($line = $reader.ReadLine())) {
      if ($line.StartsWith('CREATE TABLE ') -and $line -cmatch '\ACREATE TABLE (IF NOT EXISTS )?`([A-Za-z0-9_]+)`') { $found[$Matches[2]] = $true }
    }
  } finally { $reader.Dispose() }
  foreach ($table in $Expected) { if (-not $found.ContainsKey($table)) { return $false } }
  return $true
}

try {
  if ($Tables.Count -eq 0 -or [string]::IsNullOrWhiteSpace($OutputDirectory)) { throw 'INVALID_INPUT' }
  $seen = @{}
  foreach ($table in $Tables) {
    if ($null -eq $table -or $table -cnotmatch '\A[A-Za-z0-9_]+\z' -or $seen.ContainsKey($table)) { throw 'INVALID_INPUT' }
    $seen[$table] = $true
  }
  if ($MockMysqldumpPath -and -not $DryRun) { throw 'INVALID_INPUT' }
  if (($SecretFilePath -and -not $AllowTargetOverride) -or $TimeoutSeconds -lt 1 -or $TimeoutSeconds -gt 86400) { throw 'INVALID_INPUT' }
  $outputRoot = [IO.Path]::GetFullPath($OutputDirectory)
  $result.mode = if ($DryRun) { 'DRY_RUN' } else { 'LIVE' }
  if ($DryRun -and -not $MockMysqldumpPath) {
    # Plan only: no secret read, filesystem write, process or database connection.
    $result.status = 'PLANNED'
    $result.tables = @($Tables)
    $result.dump = [ordered]@{ path = [IO.Path]::Combine($outputRoot, 'RUN_ID', 'tables.sql'); bytes = $null; sha256 = $null }
    $exitCode = 0
  } else {
    $stage = 'CREDENTIALS_UNAVAILABLE'
    if ($DryRun) {
      $result.mode = 'MOCK'
      $password = if ($env:RO_BACKUP_MOCK_PASSWORD) { $env:RO_BACKUP_MOCK_PASSWORD } else { [guid]::NewGuid().ToString('N') }
      $dbHost = '127.0.0.1'; $dbPort = '1'; $dbUser = 'mock'; $database = 'mock_db'
      $settings = [ordered]@{ password = $password; user = $dbUser; host = $dbHost; port = $dbPort; database = $database }
    } else {
      # Never read rAthena conf, stack runtime secrets, or any other location.
      $secretFile = if ($SecretFilePath) { [IO.Path]::GetFullPath($SecretFilePath) } else { $DefaultSecretFile }
      $settings = Resolve-DbSettings $secretFile ([bool]$AllowTargetOverride)
      $password = $settings.password; $dbHost = $settings.host; $dbPort = $settings.port
      $dbUser = $settings.user; $database = $settings.database
    }
    if (-not $password -or $password.Contains([string][char]0) -or -not $dbUser -or $database -cnotmatch '\A[A-Za-z0-9_]+\z' -or $dbPort -notmatch '\A[0-9]{1,5}\z' -or [int]$dbPort -lt 1 -or [int]$dbPort -gt 65535) { throw 'CREDENTIALS_UNAVAILABLE' }
    $result.target = '{0}:{1}/{2}' -f $dbHost, $dbPort, $database
    $stage = 'SECRET_IN_METADATA'
    foreach ($value in @($outputRoot, $MysqldumpPath, $MockMysqldumpPath, $database) + $Tables) {
      if ($value.Contains($password)) { throw 'SECRET_IN_METADATA' }
    }
    $stage = 'CLIENT_UNAVAILABLE'
    if ($DryRun) {
      if (-not [IO.File]::Exists($MockMysqldumpPath) -or [IO.Path]::GetExtension($MockMysqldumpPath) -ne '.mjs') { throw 'CLIENT_UNAVAILABLE' }
      $executable = (Get-Command node.exe -CommandType Application).Source
    } else {
      $executable = (Get-Command $MysqldumpPath -CommandType Application).Source
    }
    $stage = 'OUTPUT_UNAVAILABLE'
    $runDirectory = [IO.Path]::Combine($outputRoot, (Get-Date -Format 'yyyyMMddTHHmmss') + '-' + [guid]::NewGuid().ToString('N'))
    New-PrivateDirectory $runDirectory
    $stage = 'CREDENTIAL_FILE_FAILED'
    $credentialRoot = if ($DryRun -or $SecretFilePath) { $runDirectory } else { [IO.Path]::GetDirectoryName($DefaultSecretFile) }
    $credentialDirectory = [IO.Path]::Combine($credentialRoot, 'db-backup-' + [guid]::NewGuid().ToString('N'))
    New-PrivateDirectory $credentialDirectory
    $optionFile = [IO.Path]::Combine($credentialDirectory, 'client.cnf')
    Write-OptionFile $optionFile $settings $utf8
    # One invocation locks every listed table together (READ LOCAL), so all tables come from one
    # snapshot and are published as one file. Per-table files would need one call each.
    $stage = 'DUMP_FAILED'
    $partialPath = [IO.Path]::Combine($runDirectory, 'tables.sql.partial')
    $finalPath = [IO.Path]::Combine($runDirectory, 'tables.sql')
    $arguments = @(
      "--defaults-file=$optionFile", '--skip-all-databases', '--skip-databases',
      '--skip-force', '--skip-routines', '--skip-events', '--skip-single-transaction',
      '--skip-lock-all-tables', '--lock-tables', '--quick', '--hex-blob',
      '--default-character-set=utf8mb4', "--result-file=$partialPath", $database
    ) + $Tables
    if ($DryRun) { $arguments = @([IO.Path]::GetFullPath($MockMysqldumpPath)) + $arguments }
    $stage = 'SECRET_IN_METADATA'
    foreach ($value in @($executable, $finalPath) + $arguments) {
      if ($value.Contains($password)) { throw 'SECRET_IN_METADATA' }
    }
    $stage = 'DUMP_FAILED'
    $exit = Invoke-Client $executable $arguments $TimeoutSeconds
    if ($null -eq $exit) { $stage = 'DUMP_TIMEOUT'; throw 'DUMP_TIMEOUT' }
    if ($exit -ne 0) { throw 'DUMP_FAILED' }
    $stage = 'DUMP_EMPTY'
    if (-not [IO.File]::Exists($partialPath) -or (Get-Item -LiteralPath $partialPath).Length -eq 0) { throw 'DUMP_EMPTY' }
    $stage = 'DUMP_INCOMPLETE'
    if (-not (Test-DumpComplete $partialPath $Tables)) { throw 'DUMP_INCOMPLETE' }
    $stage = 'SECRET_IN_DUMP'
    if (Test-PasswordInFile $partialPath $password) { throw 'SECRET_IN_DUMP' }
    $stage = 'OUTPUT_UNAVAILABLE'
    [IO.File]::Move($partialPath, $finalPath)
    $partialPath = $null
    $result.tables = @($Tables)
    $result.dump = [ordered]@{
      path = $finalPath; bytes = (Get-Item -LiteralPath $finalPath).Length
      sha256 = (Get-FileHash -LiteralPath $finalPath -Algorithm SHA256).Hash.ToLowerInvariant()
    }
    $result.status = if ($DryRun) { 'MOCK_SUCCESS' } else { 'SUCCESS' }
    $exitCode = 0
  }
} catch {
  # Exception details can include credentials, arguments or client diagnostics.
  $result.error = $stage
} finally {
  # Credentials go first and in their own try, so a locked .partial can never leave client.cnf behind.
  $failedCleanup = @()
  try {
    if ($credentialDirectory -and [IO.Directory]::Exists($credentialDirectory)) { [IO.Directory]::Delete($credentialDirectory, $true) }
  } catch { $failedCleanup += $credentialDirectory }
  try {
    if ($partialPath -and [IO.File]::Exists($partialPath)) { [IO.File]::Delete($partialPath) }
  } catch { $failedCleanup += $partialPath }
  if ($failedCleanup.Count -gt 0) {
    $result.status = 'FAILED'; $result.error = 'CLEANUP_FAILED'; $result.cleanup = @($failedCleanup); $exitCode = 1
  }
  # On-disk marker (no secrets) so a failed run directory is not mistaken for a backup.
  if ($exitCode -ne 0 -and $runDirectory) {
    try {
      $marker = [ordered]@{ schema = 'table-backup-failed-v1'; error = $result.error; tables = @($Tables); cleanup = $result.cleanup }
      [IO.File]::WriteAllText([IO.Path]::Combine($runDirectory, 'FAILED.json'), ($marker | ConvertTo-Json -Compress), $utf8)
    } catch {}
  }
}

[Console]::Out.WriteLine(($result | ConvertTo-Json -Depth 5 -Compress))
if ($result.target) { [Console]::Error.WriteLine(('TARGET {0} override={1}' -f $result.target, [bool]$AllowTargetOverride)) }
if ($result.dump) {
  [Console]::Error.WriteLine(('{0} tables={1} path={2} bytes={3} sha256={4}' -f $result.status, ($result.tables -join ','), $result.dump.path, $result.dump.bytes, $result.dump.sha256))
}
if ($exitCode -ne 0) { [Console]::Error.WriteLine(('FAILED {0}' -f $result.error)) }
if ($result.cleanup) { [Console]::Error.WriteLine(('CLEANUP_FAILED path={0}' -f ($result.cleanup -join ';'))) }
exit $exitCode
