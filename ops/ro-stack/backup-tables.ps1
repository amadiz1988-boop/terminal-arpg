# Windows PowerShell 5.1. stdout is JSON; stderr contains only safe summaries.
[CmdletBinding()]
param(
  [string[]]$Tables = @(),
  [string]$OutputDirectory = '',
  [string]$MysqldumpPath = 'mysqldump.exe',
  [switch]$DryRun,
  [string]$MockMysqldumpPath = ''
)

$ErrorActionPreference = 'Stop'
Set-StrictMode -Version Latest
$utf8 = New-Object System.Text.UTF8Encoding($false)
[Console]::OutputEncoding = $utf8
$stage = 'INVALID_INPUT'
$exitCode = 1
$credentialDirectory = $null
$partialPath = $null
$password = $null
$result = [ordered]@{ schema = 'table-backup-v1'; status = 'FAILED'; mode = 'LIVE'; tables = @(); error = $null }

function New-PrivateDirectory([string]$Path) {
  $sid = [Security.Principal.WindowsIdentity]::GetCurrent().User
  $acl = New-Object Security.AccessControl.DirectorySecurity
  $acl.SetOwner($sid)
  $acl.SetAccessRuleProtection($true, $false)
  $rule = New-Object Security.AccessControl.FileSystemAccessRule($sid, 'FullControl', 'ContainerInherit,ObjectInherit', 'None', 'Allow')
  $acl.AddAccessRule($rule)
  # ACL is supplied at creation, before any credential or SQL bytes exist.
  [void][IO.Directory]::CreateDirectory($Path, $acl)
}

function Quote-Argument([string]$Value) {
  $quoted = [regex]::Replace($Value, '(\\*)"', '$1$1\"')
  $quoted = [regex]::Replace($quoted, '(\\+)$', '$1$1')
  return '"' + $quoted + '"'
}

function Quote-Option([string]$Value) {
  return '"' + $Value.Replace('\', '\\').Replace('"', '\"').Replace("`r", '\r').Replace("`n", '\n').Replace("`t", '\t') + '"'
}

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

function Invoke-Dump([string]$Executable, [string[]]$Arguments) {
  $info = New-Object Diagnostics.ProcessStartInfo
  $info.FileName = $Executable
  $info.Arguments = ($Arguments | ForEach-Object { Quote-Argument $_ }) -join ' '
  $info.UseShellExecute = $false
  $info.CreateNoWindow = $true
  $info.RedirectStandardOutput = $true
  $info.RedirectStandardError = $true
  # The child receives credentials only through the private option file.
  foreach ($name in @('MYSQL_PWD', 'RO_DB_PASSWORD', 'RO_DB_USER', 'RO_DB_HOST', 'RO_DB_PORT', 'RO_DB_NAME', 'RO_BACKUP_MOCK_PASSWORD')) {
    $info.EnvironmentVariables.Remove($name)
  }
  $process = New-Object Diagnostics.Process
  $process.StartInfo = $info
  try {
    [void]$process.Start()
    # Drain both pipes concurrently. Never forward or persist client diagnostics.
    $stdout = $process.StandardOutput.ReadToEndAsync()
    $stderr = $process.StandardError.ReadToEndAsync()
    $process.WaitForExit()
    [void]$stdout.GetAwaiter().GetResult()
    [void]$stderr.GetAwaiter().GetResult()
    return $process.ExitCode
  } finally { $process.Dispose() }
}

try {
  if ($Tables.Count -eq 0 -or [string]::IsNullOrWhiteSpace($OutputDirectory)) { throw 'INVALID_INPUT' }
  $seen = @{}
  foreach ($table in $Tables) {
    if ($null -eq $table -or $table -cnotmatch '\A[A-Za-z0-9_]+\z' -or $seen.ContainsKey($table)) { throw 'INVALID_INPUT' }
    $seen[$table] = $true
  }
  if ($MockMysqldumpPath -and -not $DryRun) { throw 'INVALID_INPUT' }
  $outputRoot = [IO.Path]::GetFullPath($OutputDirectory)
  $result.mode = if ($DryRun) { 'DRY_RUN' } else { 'LIVE' }
  if ($DryRun -and -not $MockMysqldumpPath) {
    # Plan only: no secret read, filesystem write, process or database connection.
    $result.status = 'PLANNED'
    $result.tables = @($Tables | ForEach-Object {
      [ordered]@{ table = $_; path = [IO.Path]::Combine($outputRoot, 'RUN_ID', $_ + '.sql'); bytes = $null; sha256 = $null }
    })
    $exitCode = 0
  } else {
    $stage = 'CREDENTIALS_UNAVAILABLE'
    if ($DryRun) {
      $result.mode = 'MOCK'
      $password = if ($env:RO_BACKUP_MOCK_PASSWORD) { $env:RO_BACKUP_MOCK_PASSWORD } else { [guid]::NewGuid().ToString('N') }
      $dbHost = '127.0.0.1'; $dbPort = '1'; $dbUser = 'mock'; $database = 'mock_db'
    } else {
      $secrets = @{}
      # Never read rAthena conf, stack runtime secrets, or any other location.
      $secretFile = 'C:\Users\Administrator\.ro-secrets\db-backup.json'
      if (-not $env:RO_DB_PASSWORD) {
        $secrets = [IO.File]::ReadAllText($secretFile) | ConvertFrom-Json
      }
      function Get-CredentialSetting([string]$EnvironmentName, [string]$Property, [string]$Fallback) {
        $value = [Environment]::GetEnvironmentVariable($EnvironmentName)
        if ($value) { return $value }
        if ($secrets.PSObject.Properties[$Property]) { return [string]$secrets.$Property }
        return $Fallback
      }
      $password = Get-CredentialSetting 'RO_DB_PASSWORD' 'databasePassword' ''
      $dbHost = Get-CredentialSetting 'RO_DB_HOST' 'databaseHost' '127.0.0.1'
      $dbPort = Get-CredentialSetting 'RO_DB_PORT' 'databasePort' '3307'
      $dbUser = Get-CredentialSetting 'RO_DB_USER' 'databaseUser' 'rathena_local'
      $database = Get-CredentialSetting 'RO_DB_NAME' 'databaseName' 'ragnarok'
    }
    if (-not $password -or $password.Contains([string][char]0) -or -not $dbUser -or $database -cnotmatch '\A[A-Za-z0-9_]+\z' -or $dbPort -notmatch '\A[0-9]{1,5}\z' -or [int]$dbPort -lt 1 -or [int]$dbPort -gt 65535) { throw 'CREDENTIALS_UNAVAILABLE' }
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
    $credentialRoot = if ($DryRun) { $runDirectory } else { 'C:\Users\Administrator\.ro-secrets' }
    $credentialDirectory = [IO.Path]::Combine($credentialRoot, 'db-backup-' + [guid]::NewGuid().ToString('N'))
    New-PrivateDirectory $credentialDirectory
    $optionFile = [IO.Path]::Combine($credentialDirectory, 'client.cnf')
    $options = "[client]`npassword=$(Quote-Option $password)`nuser=$(Quote-Option $dbUser)`nhost=$(Quote-Option $dbHost)`nport=$dbPort`nprotocol=tcp`n"
    [IO.File]::WriteAllText($optionFile, $options, $utf8)
    foreach ($table in $Tables) {
      $stage = 'DUMP_FAILED'
      $partialPath = [IO.Path]::Combine($runDirectory, $table + '.sql.partial')
      $finalPath = [IO.Path]::Combine($runDirectory, $table + '.sql')
      $arguments = @(
        "--defaults-file=$optionFile", '--skip-all-databases', '--skip-databases',
        '--skip-force', '--skip-routines', '--skip-events', '--skip-single-transaction',
        '--skip-lock-all-tables', '--lock-tables', '--quick', '--hex-blob',
        '--default-character-set=utf8mb4', "--result-file=$partialPath", $database, $table
      )
      if ($DryRun) { $arguments = @([IO.Path]::GetFullPath($MockMysqldumpPath)) + $arguments }
      $stage = 'SECRET_IN_METADATA'
      foreach ($value in @($executable, $finalPath) + $arguments) {
        if ($value.Contains($password)) { throw 'SECRET_IN_METADATA' }
      }
      $stage = 'DUMP_FAILED'
      if ((Invoke-Dump $executable $arguments) -ne 0) { throw 'DUMP_FAILED' }
      $stage = 'DUMP_EMPTY'
      if (-not [IO.File]::Exists($partialPath) -or (Get-Item -LiteralPath $partialPath).Length -eq 0) { throw 'DUMP_EMPTY' }
      $stage = 'SECRET_IN_DUMP'
      if (Test-PasswordInFile $partialPath $password) { throw 'SECRET_IN_DUMP' }
      $stage = 'OUTPUT_UNAVAILABLE'
      [IO.File]::Move($partialPath, $finalPath)
      $partialPath = $null
      $result.tables += [ordered]@{
        table = $table; path = $finalPath; bytes = (Get-Item -LiteralPath $finalPath).Length
        sha256 = (Get-FileHash -LiteralPath $finalPath -Algorithm SHA256).Hash.ToLowerInvariant()
      }
    }
    $result.status = if ($DryRun) { 'MOCK_SUCCESS' } else { 'SUCCESS' }
    $exitCode = 0
  }
} catch {
  # Exception details can include credentials, arguments or client diagnostics.
  $result.error = $stage
} finally {
  try {
    if ($partialPath -and [IO.File]::Exists($partialPath)) { [IO.File]::Delete($partialPath) }
    if ($credentialDirectory -and [IO.Directory]::Exists($credentialDirectory)) {
      [IO.File]::Delete([IO.Path]::Combine($credentialDirectory, 'client.cnf'))
      [IO.Directory]::Delete($credentialDirectory)
    }
  } catch {
    $result.status = 'FAILED'; $result.error = 'CLEANUP_FAILED'; $exitCode = 1
  }
}

[Console]::Out.WriteLine(($result | ConvertTo-Json -Depth 5 -Compress))
foreach ($entry in $result.tables) {
  [Console]::Error.WriteLine(('{0} {1} path={2} bytes={3} sha256={4}' -f $result.status, $entry.table, $entry.path, $entry.bytes, $entry.sha256))
}
if ($exitCode -ne 0) { [Console]::Error.WriteLine(('FAILED {0}' -f $result.error)) }
exit $exitCode
