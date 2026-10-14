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
$result = [ordered]@{ schema = 'table-restore-v1'; status = 'FAILED'; target = $null; tables = @(); sha256 = $null; error = $null; cleanup = $null }
. ([IO.Path]::Combine($PSScriptRoot, 'backup-tables-common.ps1'))

# Allow-list of mysqldump statement shapes (one statement per line, as mysqldump writes them).
# Anything else is refused before the client starts, so a tampered dump cannot reach other
# tables, accounts or client commands (\! , source, delimiter ...).
$rxOptions = [Text.RegularExpressions.RegexOptions]::CultureInvariant
$rxString = New-Object Text.RegularExpressions.Regex('''(?>[^''\\]+|\\.|'''')*''', $rxOptions)
$rxIdent = New-Object Text.RegularExpressions.Regex('`(?>[^`]+|``)*`', $rxOptions)
$rxControl = New-Object Text.RegularExpressions.Regex('[\x00-\x08\x0b\x0c\x0e-\x1f\x7f]|\r(?!\n)', $rxOptions)
$rxValue = "(?:S|NULL|_binary S|-?[0-9]+(?:\.[0-9]+)?(?:[eE][-+]?[0-9]+)?|0x[0-9A-Fa-f]+)"
$rxRow = "\($rxValue(?:,$rxValue)*\)"
$rxInsertRows = New-Object Text.RegularExpressions.Regex("\A$rxRow(?:,$rxRow)*[,;]\z", $rxOptions)
$setName = '@{0,2}[A-Za-z_][A-Za-z0-9_.]*'
$setAssign = "$setName *= *(?:$setName|'[A-Za-z0-9_+:,\- ]*'|-?[0-9]+)"
$rxSet = New-Object Text.RegularExpressions.Regex("\ASET (?:NAMES [a-z0-9]+|$setAssign(?: *, *$setAssign)*)\z", $rxOptions)

function Test-SetBody([string]$Body) {
  if (-not $rxSet.IsMatch($Body)) { return $false }
  return ($Body -cnotmatch '(?i)password|global|backslash|ansi|user')
}

function Test-DumpScope([string]$Path, [string[]]$Expected) {
  $allowed = @{}; foreach ($t in $Expected) { $allowed[$t] = $true }
  $created = @{}
  # Control characters (and a bare CR) would let the client see different lines than this check.
  $reader = New-Object IO.StreamReader($Path, $utf8)
  try {
    $buffer = New-Object char[] 65536
    $carry = ''
    while (($count = $reader.Read($buffer, 0, $buffer.Length)) -gt 0) {
      $text = $carry + (New-Object string($buffer, 0, $count))
      $carry = ''
      if ($text.EndsWith("`r")) { $carry = "`r"; $text = $text.Substring(0, $text.Length - 1) }
      if ($rxControl.IsMatch($text)) { return $false }
    }
    if ($carry) { return $false }
  } finally { $reader.Dispose() }
  $inTable = $false
  $inInsert = $false
  $reader = New-Object IO.StreamReader($Path, $utf8)
  try {
    while ($null -ne ($line = $reader.ReadLine())) {
      if ($inTable) {
        $plain = $rxIdent.Replace($rxString.Replace($line, 'S'), 'I')
        if ($plain.StartsWith(')')) {
          if ($plain -cnotmatch '\A\)[A-Za-z0-9_ =,.\-()]*;\z') { return $false }
          $inTable = $false
        } elseif ($plain -cnotmatch '\A  [A-Za-z0-9_ =,.\-()<>!]*\z') { return $false }
        continue
      }
      if ($inInsert) {
        # MariaDB 12 writes one row tuple per line after "INSERT ... VALUES".
        $rows = $rxString.Replace($line, 'S')
        if (-not $rxInsertRows.IsMatch($rows)) { return $false }
        if ($rows.EndsWith(';')) { $inInsert = $false }
        continue
      }
      if ($line -eq '' -or $line -cmatch '\A--(?: [^\\]*)?\z' -or $line -ceq 'COMMIT;') { continue }
      if ($line -cmatch '\A(SET [^;]*);\z' -and (Test-SetBody $Matches[1])) { continue }
      if ($line -cmatch '\A/\*M?!999999\\- enable the sandbox mode \*/ ?\z') { continue }
      if ($line -cmatch '\A/\*M?![0-9]{5,6} +([^*\\/]*?) *\*/;?\z') {
        $body = $Matches[1]
        if (Test-SetBody $body) { continue }
        if ($body -cmatch '\AALTER TABLE `([A-Za-z0-9_]+)` (?:DISABLE|ENABLE) KEYS\z' -and $allowed.ContainsKey($Matches[1])) { continue }
        return $false
      }
      if ($line -cmatch '\A(?:DROP TABLE IF EXISTS|LOCK TABLES) `([A-Za-z0-9_]+)`(?: WRITE)?;\z') {
        if (-not $allowed.ContainsKey($Matches[1])) { return $false }
        continue
      }
      if ($line -ceq 'UNLOCK TABLES;') { continue }
      if ($line -cmatch '\ACREATE TABLE `([A-Za-z0-9_]+)` \($') {
        if (-not $allowed.ContainsKey($Matches[1])) { return $false }
        $created[$Matches[1]] = $true
        $inTable = $true
        continue
      }
      if ($line -cmatch '\AINSERT INTO `([A-Za-z0-9_]+)` VALUES$') {
        if (-not $allowed.ContainsKey($Matches[1])) { return $false }
        $inInsert = $true
        continue
      }
      if ($line -cmatch '\AINSERT INTO `([A-Za-z0-9_]+)` VALUES ') {
        if (-not $allowed.ContainsKey($Matches[1])) { return $false }
        $rows = $rxString.Replace($line.Substring($Matches[0].Length), 'S')
        if (-not $rxInsertRows.IsMatch($rows)) { return $false }
        if (-not $rows.EndsWith(';')) { $inInsert = $true }
        continue
      }
      return $false
    }
  } finally { $reader.Dispose() }
  if ($inTable -or $inInsert) { return $false }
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
  if ($ExpectedSha256 -cnotmatch '\A[0-9a-f]{64}\z') { throw 'INVALID_INPUT' }
  # Restore overwrites the listed tables, so the operator must have stopped every writer first.
  $stage = 'WRITERS_NOT_CONFIRMED'
  if (-not $ConfirmWritersStopped) { throw 'WRITERS_NOT_CONFIRMED' }
  $stage = 'DUMP_UNAVAILABLE'
  $dump = [IO.Path]::GetFullPath($DumpPath)
  if (-not [IO.File]::Exists($dump) -or (Get-Item -LiteralPath $dump).Length -eq 0) { throw 'DUMP_UNAVAILABLE' }
  $result.sha256 = (Get-FileHash -LiteralPath $dump -Algorithm SHA256).Hash.ToLowerInvariant()
  $stage = 'DUMP_MISMATCH'
  if ($ExpectedSha256 -ne $result.sha256) { throw 'DUMP_MISMATCH' }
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
  $arguments = @("--defaults-file=$optionFile", '--default-character-set=utf8mb4', '--batch', '--binary-mode', '--skip-named-commands', '--no-auto-rehash', '--local-infile=0', $settings.database)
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
    if ($credentialDirectory -and [IO.Directory]::Exists($credentialDirectory)) { [IO.Directory]::Delete($credentialDirectory, $true) }
  } catch { $result.status = 'FAILED'; $result.error = 'CLEANUP_FAILED'; $result.cleanup = @($credentialDirectory); $exitCode = 1 }
}

[Console]::Out.WriteLine(($result | ConvertTo-Json -Depth 5 -Compress))
if ($result.target) { [Console]::Error.WriteLine(('TARGET {0} override={1}' -f $result.target, [bool]$AllowTargetOverride)) }
if ($exitCode -eq 0) { [Console]::Error.WriteLine(('RESTORED tables={0} sha256={1}' -f ($Tables -join ','), $result.sha256)) }
else { [Console]::Error.WriteLine(('FAILED {0}' -f $result.error)) }
if ($result.cleanup) { [Console]::Error.WriteLine(('CLEANUP_FAILED path={0}' -f ($result.cleanup -join ';'))) }
exit $exitCode
