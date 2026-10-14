# Windows PowerShell 5.1. Read-only table inspection (exists, engine, columns, row count). stdout is JSON.
[CmdletBinding()]
param(
  [string[]]$Tables = @(),
  [string]$MysqlPath = 'mysql.exe',
  [string]$MockClientPath = '',
  [switch]$AllowTargetOverride,
  [string]$SecretFilePath = '',
  [int]$TimeoutSeconds = 300
)

$ErrorActionPreference = 'Stop'
Set-StrictMode -Version Latest
$utf8 = New-Object System.Text.UTF8Encoding($false)
[Console]::OutputEncoding = $utf8
$stage = 'INVALID_INPUT'
$exitCode = 1
$credentialDirectory = $null
$result = [ordered]@{ schema = 'table-inspect-v1'; status = 'FAILED'; mode = 'LIVE'; target = $null; tables = @(); error = $null; cleanup = $null }
. ([IO.Path]::Combine($PSScriptRoot, 'backup-tables-common.ps1'))

# The only statements this script ever sends: a read-only transaction around information_schema and COUNT(*) SELECTs.
function New-ReadOnlySql([string[]]$Statements) {
  return (@('SET SESSION TRANSACTION READ ONLY;', 'START TRANSACTION READ ONLY;') + $Statements + @('COMMIT;')) -join "`n"
}

# Runs one read-only batch through the private option file; returns stdout lines.
# With -Tolerate a client error is not fatal: it returns $null and leaves the MariaDB error number in $script:clientErrno.
function Invoke-ReadOnlyBatch([string]$Sql, [string]$Name, [switch]$Tolerate) {
  $script:clientErrno = $null
  $sqlPath = [IO.Path]::Combine($credentialDirectory, $Name + '.sql')
  [IO.File]::WriteAllText($sqlPath, $Sql + "`n", $utf8)
  $out = ''; $err = ''
  $exit = Invoke-Client $executable $arguments $TimeoutSeconds $sqlPath ([ref]$out) ([ref]$err)
  if ($null -eq $exit) { $script:stage = 'INSPECT_TIMEOUT'; throw 'INSPECT_TIMEOUT' }
  # Client text is never forwarded; refuse it outright if it carries the password in any form.
  $script:stage = 'SECRET_IN_OUTPUT'
  foreach ($needle in @($password, (Quote-Option $password).Trim('"'), $password.Replace('\', '\\').Replace("'", "\'"))) {
    if ($out.Contains($needle) -or $err.Contains($needle)) { throw 'SECRET_IN_OUTPUT' }
  }
  $script:stage = 'INSPECT_FAILED'
  if ($exit -ne 0) {
    if ($Tolerate -and $err -match 'ERROR (\d{1,5})') { $script:clientErrno = [int]$Matches[1]; return $null }
    throw 'INSPECT_FAILED'
  }
  return @($out -split "`n" | ForEach-Object { $_.TrimEnd("`r") } | Where-Object { $_ -ne '' })
}

# One COUNT(*) per call; returns @{ count = <int64 or $null>; errno = <int or $null> }.
function Get-RowCount([string]$Table) {
  $lines = Invoke-ReadOnlyBatch (New-ReadOnlySql @("SELECT 'N', '$Table', COUNT(*) FROM ``$database``.``$Table``;")) 'count' -Tolerate
  if ($null -eq $lines) { return @{ count = $null; errno = $script:clientErrno } }
  $f = @($lines)[0].Split("`t")
  if (@($lines).Count -ne 1 -or $f.Count -ne 3 -or $f[0] -cne 'N' -or $f[1] -cne $Table -or $f[2] -cnotmatch '\A[0-9]+\z') { throw 'INSPECT_FAILED' }
  return @{ count = [int64]$f[2]; errno = $null }
}
# MariaDB privilege errors: 1044 db access denied, 1142 table command denied, 1143 column command denied, 1370 routine denied.
$privilegeErrors = @(1044, 1142, 1143, 1370)

try {
  if ($Tables.Count -eq 0) { throw 'INVALID_INPUT' }
  $seen = @{}
  foreach ($table in $Tables) {
    if ($null -eq $table -or $table -cnotmatch '\A[A-Za-z0-9_]+\z' -or $seen.ContainsKey($table)) { throw 'INVALID_INPUT' }
    $seen[$table] = $true
  }
  if (($SecretFilePath -and -not $AllowTargetOverride) -or $TimeoutSeconds -lt 1 -or $TimeoutSeconds -gt 86400) { throw 'INVALID_INPUT' }
  if ($MockClientPath -and ($SecretFilePath -or $AllowTargetOverride)) { throw 'INVALID_INPUT' }
  $stage = 'CREDENTIALS_UNAVAILABLE'
  if ($MockClientPath) {
    $result.mode = 'MOCK'
    $secretFile = $null
    $password = if ($env:RO_BACKUP_MOCK_PASSWORD) { $env:RO_BACKUP_MOCK_PASSWORD } else { [guid]::NewGuid().ToString('N') }
    $settings = [ordered]@{ password = $password; user = 'mock'; host = '127.0.0.1'; port = '1'; database = 'mock_db' }
  } else {
    # Same resolution as backup and restore: canonical target unless -AllowTargetOverride.
    $secretFile = if ($SecretFilePath) { [IO.Path]::GetFullPath($SecretFilePath) } else { $DefaultSecretFile }
    $settings = Resolve-DbSettings $secretFile ([bool]$AllowTargetOverride)
    $password = $settings.password
  }
  $database = $settings.database
  if (-not $password -or $password.Contains([string][char]0) -or -not $settings.user -or $database -cnotmatch '\A[A-Za-z0-9_]+\z' -or $settings.port -notmatch '\A[0-9]{1,5}\z' -or [int]$settings.port -lt 1 -or [int]$settings.port -gt 65535) { throw 'CREDENTIALS_UNAVAILABLE' }
  $result.target = '{0}:{1}/{2}' -f $settings.host, $settings.port, $database
  $stage = 'SECRET_IN_METADATA'
  foreach ($value in @($MysqlPath, $MockClientPath, $database) + $Tables) { if ($value.Contains($password)) { throw 'SECRET_IN_METADATA' } }
  $stage = 'CLIENT_UNAVAILABLE'
  if ($MockClientPath) {
    if (-not [IO.File]::Exists($MockClientPath) -or [IO.Path]::GetExtension($MockClientPath) -ne '.mjs') { throw 'CLIENT_UNAVAILABLE' }
    $executable = (Get-Command node.exe -CommandType Application).Source
  } else {
    $executable = (Get-Command $MysqlPath -CommandType Application).Source
  }
  $stage = 'CREDENTIAL_FILE_FAILED'
  $credentialRoot = if ($MockClientPath) { [IO.Path]::GetTempPath() } elseif ($SecretFilePath) { [IO.Path]::GetDirectoryName($secretFile) } else { [IO.Path]::GetDirectoryName($DefaultSecretFile) }
  $credentialDirectory = [IO.Path]::Combine($credentialRoot, 'db-inspect-' + [guid]::NewGuid().ToString('N'))
  New-PrivateDirectory $credentialDirectory
  $optionFile = [IO.Path]::Combine($credentialDirectory, 'client.cnf')
  Write-OptionFile $optionFile $settings $utf8
  $arguments = @("--defaults-file=$optionFile", '--default-character-set=utf8mb4', '--batch', '--skip-column-names', '--binary-mode', '--skip-named-commands', '--no-auto-rehash', '--local-infile=0', $database)
  if ($MockClientPath) { $arguments = @([IO.Path]::GetFullPath($MockClientPath)) + $arguments }
  $stage = 'SECRET_IN_METADATA'
  foreach ($value in @($executable) + $arguments) { if ($value.Contains($password)) { throw 'SECRET_IN_METADATA' } }

  # Batch 1: metadata for every listed name (database and names are identifier-validated, so literals are safe).
  $stage = 'INSPECT_FAILED'
  $nameList = ($Tables | ForEach-Object { "'$_'" }) -join ','
  $metadata = Invoke-ReadOnlyBatch (New-ReadOnlySql @(
      "SELECT 'T', table_name, IFNULL(engine,''), table_type FROM information_schema.TABLES WHERE table_schema='$database' AND table_name IN ($nameList) ORDER BY table_name;",
      "SELECT 'C', table_name, ordinal_position, column_name, column_type, is_nullable, column_default, column_key FROM information_schema.COLUMNS WHERE table_schema='$database' AND table_name IN ($nameList) ORDER BY table_name, ordinal_position;"
    )) 'metadata'
  $info = @{}
  foreach ($line in $metadata) {
    $f = $line.Split("`t")
    if ($f[0] -ceq 'T' -and $f.Count -eq 4) {
      $kind = if ($f[3] -ceq 'BASE TABLE' -or $f[3] -ceq 'VIEW') { $f[3] } else { 'UNKNOWN' }
      $info[$f[1].ToLowerInvariant()] = [ordered]@{ kind = $kind; engine = $f[2]; columns = @() }
    } elseif ($f[0] -ceq 'C' -and $f.Count -eq 8) {
      $key = $f[1].ToLowerInvariant()
      if ($info.ContainsKey($key)) {
        $info[$key].columns += [ordered]@{ name = $f[3]; type = $f[4]; nullable = ($f[5] -ceq 'YES'); default = $f[6]; key = $f[7] }
      }
    } else { throw 'INSPECT_FAILED' }
  }
  # Batch 2: row counts for visible base tables. A privilege error on the batch is isolated per table.
  $baseTables = @($Tables | Where-Object { $info.ContainsKey($_.ToLowerInvariant()) -and $info[$_.ToLowerInvariant()].kind -ceq 'BASE TABLE' })
  $counts = @{}
  $denied = @{}
  if ($baseTables.Count -gt 0) {
    $countLines = Invoke-ReadOnlyBatch (New-ReadOnlySql @($baseTables | ForEach-Object { "SELECT 'N', '$_', COUNT(*) FROM ``$database``.``$_``;" })) 'counts' -Tolerate
    if ($null -ne $countLines) {
      foreach ($line in $countLines) {
        $f = $line.Split("`t")
        if ($f.Count -ne 3 -or $f[0] -cne 'N' -or $f[2] -cnotmatch '\A[0-9]+\z') { throw 'INSPECT_FAILED' }
        $counts[$f[1]] = [int64]$f[2]
      }
      foreach ($name in $baseTables) { if (-not $counts.ContainsKey($name)) { throw 'INSPECT_FAILED' } }
    } elseif ($privilegeErrors -contains $script:clientErrno) {
      foreach ($name in $baseTables) {
        $one = Get-RowCount $name
        if ($null -ne $one.count) { $counts[$name] = $one.count }
        elseif ($privilegeErrors -contains $one.errno) { $denied[$name] = $true }
        else { throw 'INSPECT_FAILED' }
      }
    } else { throw 'INSPECT_FAILED' }
  }
  # Names absent from information_schema: missing, or present but invisible to this account. One probe each.
  $absent = @{}
  foreach ($name in @($Tables | Where-Object { -not $info.ContainsKey($_.ToLowerInvariant()) })) {
    $one = Get-RowCount $name
    if ($null -ne $one.count) { $absent[$name] = [ordered]@{ exists = $true; kind = 'UNKNOWN'; privilegeError = $false; rowCount = $one.count } }
    elseif ($one.errno -eq 1146) { $absent[$name] = [ordered]@{ exists = $false; kind = $null; privilegeError = $false; rowCount = $null } }
    elseif ($privilegeErrors -contains $one.errno) { $absent[$name] = [ordered]@{ exists = $null; kind = 'UNKNOWN'; privilegeError = $true; rowCount = $null } }
    else { throw 'INSPECT_FAILED' }
  }
  $result.tables = @($Tables | ForEach-Object {
      $key = $_.ToLowerInvariant()
      if ($info.ContainsKey($key)) {
        $rowCount = if ($counts.ContainsKey($_)) { $counts[$_] } else { $null }
        [ordered]@{ name = $_; exists = $true; kind = $info[$key].kind; privilegeError = [bool]$denied.ContainsKey($_); engine = $info[$key].engine; columns = @($info[$key].columns); rowCount = $rowCount }
      } else {
        $a = $absent[$_]
        [ordered]@{ name = $_; exists = $a.exists; kind = $a.kind; privilegeError = $a.privilegeError; engine = $null; columns = @(); rowCount = $a.rowCount }
      }
    })
  $result.status = if ($MockClientPath) { 'MOCK_SUCCESS' } else { 'SUCCESS' }
  $exitCode = 0
} catch {
  # Exception details can include credentials, arguments or client diagnostics.
  $result.error = $stage
} finally {
  try {
    if ($credentialDirectory -and [IO.Directory]::Exists($credentialDirectory)) { [IO.Directory]::Delete($credentialDirectory, $true) }
  } catch { $result.status = 'FAILED'; $result.error = 'CLEANUP_FAILED'; $result.cleanup = @($credentialDirectory); $exitCode = 1 }
}

[Console]::Out.WriteLine(($result | ConvertTo-Json -Depth 6 -Compress))
if ($result.target) { [Console]::Error.WriteLine(('TARGET {0} override={1}' -f $result.target, [bool]$AllowTargetOverride)) }
if ($exitCode -ne 0) { [Console]::Error.WriteLine(('FAILED {0}' -f $result.error)) }
if ($result.cleanup) { [Console]::Error.WriteLine(('CLEANUP_FAILED path={0}' -f ($result.cleanup -join ';'))) }
exit $exitCode
