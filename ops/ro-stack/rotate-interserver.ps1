# G8L-211 I-46: rotate the internal map<->char<->login (inter-server) account password. Four places must agree:
#   1. <RuntimeRoot>\secrets.json            interServerPassword   (ro-stack.ps1 setup; 22 lowercase hex)
#   2. <RuntimeRoot>\rathena\conf\import\char_conf.txt   passwd:  (char logs in to login with it and checks map with it)
#   3. <RuntimeRoot>\rathena\conf\import\map_conf.txt    passwd:  (map logs in to char with it)
#   4. DB login row account_id=<AccountId>, sex='S', userid=interServerUser   user_pass (login checks it on every char login)
# Actions: check | backup | rotate | restore. This script never stops or starts a server: char and map read their conf only
# at start, so the caller stops map, then char, runs rotate/restore, then starts char, then map (restart-group).
# Values stay in memory: stdout is one JSON line (booleans, counts, paths, SHA256) and the same JSON is the receipt.
# Files are rewritten with .NET (only the value bytes change; temp file + File.Replace); no content cmdlets touch a value.
# SQL goes to mariadb.exe on stdin; the DB password is only in the child's environment (MYSQL_PWD), never on a command line.
# Exit: 0 *_OK, 2 refused (nothing changed), 3 ROTATE_FAILED_RESTORED, 4 restore failed (stop and escalate), 1 ERROR.
[CmdletBinding()]
param(
  [Parameter(Mandatory = $true)][ValidateSet('check', 'backup', 'rotate', 'restore')][string]$Action,
  [Parameter(Mandatory = $true)][string]$RuntimeRoot,
  [string]$BackupRoot = '',
  [string]$ReceiptDir = '',
  [int]$DbPort = 0,
  [string]$DbUser = '',
  [string]$Database = '',
  [int]$AccountId = 1,
  [string]$MariaDbClient = '',
  [string]$MariaDbDump = '',
  [string[]]$PolicyRegistryRoot = @('HKLM:\SOFTWARE\Policies\Microsoft\Windows\PowerShell', 'HKCU:\SOFTWARE\Policies\Microsoft\Windows\PowerShell')
)
$ErrorActionPreference = 'Stop'
Set-StrictMode -Version Latest

$utf8 = New-Object Text.UTF8Encoding($false)
$HexPattern = '^[0-9a-f]{22}$'
$UserPattern = '^[A-Za-z0-9_]{1,23}$'
$ConfPattern = @{ userid = '(?m)^userid:[ \t]*(?<v>[^\r\n]*?)[ \t]*(?=\r?\n|\r|\z)'; passwd = '(?m)^passwd:[ \t]*(?<v>[^\r\n]*?)[ \t]*(?=\r?\n|\r|\z)' }
$JsonPattern = @{
  databasePassword = '"databasePassword"\s*:\s*"(?<v>[^"\\]*)"'
  interServerUser = '"interServerUser"\s*:\s*"(?<v>[^"\\]*)"'
  interServerPassword = '"interServerPassword"\s*:\s*"(?<v>[^"\\]*)"'
}
$result = [ordered]@{ tool = 'rotate-interserver'; action = $Action; status = 'ERROR'; checks = [ordered]@{}; files = [ordered]@{}; receipt = $null }
$exitCode = 1
$dbPassword = $null

$RuntimeRoot = [IO.Path]::GetFullPath($RuntimeRoot)
$paths = [ordered]@{
  secrets = [IO.Path]::Combine($RuntimeRoot, 'secrets.json')
  char_conf = [IO.Path]::Combine($RuntimeRoot, 'rathena\conf\import\char_conf.txt')
  map_conf = [IO.Path]::Combine($RuntimeRoot, 'rathena\conf\import\map_conf.txt')
}
$statePath = [IO.Path]::Combine($RuntimeRoot, 'state.json')
if (-not $ReceiptDir) { $ReceiptDir = [IO.Path]::Combine($RuntimeRoot, 'logs') }
$prevRoot = $null; $manifestPath = $null; $dumpPath = $null; $backupPaths = $null
if ($BackupRoot) {
  $BackupRoot = [IO.Path]::GetFullPath($BackupRoot)
  $prevRoot = [IO.Path]::Combine($BackupRoot, 'prev\.local\ro-stack')
  $manifestPath = [IO.Path]::Combine($BackupRoot, 'backup-manifest.json')
  $dumpPath = [IO.Path]::Combine($BackupRoot, 'prev\login-account.sql')
  $backupPaths = [ordered]@{
    secrets = [IO.Path]::Combine($prevRoot, 'secrets.json')
    char_conf = [IO.Path]::Combine($prevRoot, 'rathena\conf\import\char_conf.txt')
    map_conf = [IO.Path]::Combine($prevRoot, 'rathena\conf\import\map_conf.txt')
  }
}

$stackConfig = [IO.Path]::Combine($PSScriptRoot, 'stack.config.psd1')
if ((-not $DbPort -or -not $DbUser -or -not $Database) -and [IO.File]::Exists($stackConfig)) {
  $config = Import-PowerShellDataFile -LiteralPath $stackConfig
  if (-not $DbPort) { $DbPort = [int]$config.MariaDbPort }
  if (-not $DbUser) { $DbUser = [string]$config.DatabaseUser }
  if (-not $Database) { $Database = [string]$config.MainDatabase }
}
if (-not $MariaDbClient) {
  $MariaDbClient = Get-ChildItem 'C:\Program Files\MariaDB *\bin\mariadb.exe' -ErrorAction SilentlyContinue |
    Sort-Object FullName -Descending | Select-Object -First 1 -ExpandProperty FullName
}
if (-not $MariaDbDump -and $MariaDbClient) {
  foreach ($name in 'mariadb-dump.exe', 'mysqldump.exe') {
    $candidate = [IO.Path]::Combine([IO.Path]::GetDirectoryName($MariaDbClient), $name)
    if ([IO.File]::Exists($candidate)) { $MariaDbDump = $candidate; break }
  }
}

class RefusedException : Exception { [string]$Status; RefusedException([string]$status) : base($status) { $this.Status = $status } }
function Stop-Refused([string]$Status) { throw [RefusedException]::new($Status) }

function Get-Sha256([string]$Path) {
  if (-not [IO.File]::Exists($Path)) { return $null }
  $sha = [Security.Cryptography.SHA256]::Create()
  try { $stream = [IO.File]::Open($Path, [IO.FileMode]::Open, [IO.FileAccess]::Read, [IO.FileShare]::ReadWrite) } catch { $sha.Dispose(); throw }
  try { return ([BitConverter]::ToString($sha.ComputeHash($stream))).Replace('-', '') } finally { $stream.Dispose(); $sha.Dispose() }
}
function Read-TextFile([string]$Path) {
  $bytes = [IO.File]::ReadAllBytes($Path)
  $bom = ($bytes.Length -ge 3 -and $bytes[0] -eq 0xEF -and $bytes[1] -eq 0xBB -and $bytes[2] -eq 0xBF)
  $offset = if ($bom) { 3 } else { 0 }
  return @{ bom = $bom; text = $utf8.GetString($bytes, $offset, $bytes.Length - $offset) }
}
function Get-OnlyMatch([string]$Text, [string]$Pattern) {
  $m = [regex]::Matches($Text, $Pattern)
  if ($m.Count -ne 1) { return $null }
  return $m[0].Groups['v']
}
function Set-MatchValue([string]$Text, $Group, [string]$Value) {
  return $Text.Substring(0, $Group.Index) + $Value + $Text.Substring($Group.Index + $Group.Length)
}
# Write bytes next to the target, then File.Replace (keeps the target's ACL/attributes; fails as a whole or not at all).
function Write-FileAtomic([string]$Path, [byte[]]$Bytes) {
  $temp = $Path + '.i46.pending'
  try {
    [IO.File]::WriteAllBytes($temp, $Bytes)
    [IO.File]::Replace($temp, $Path, [NullString]::Value)
  } finally {
    if ([IO.File]::Exists($temp)) { [IO.File]::Delete($temp) }
  }
}
function Get-EncodedText([hashtable]$File, [string]$Text) {
  $body = $utf8.GetBytes($Text)
  if (-not $File.bom) { return $body }
  $bytes = New-Object byte[] ($body.Length + 3)
  $bytes[0] = 0xEF; $bytes[1] = 0xBB; $bytes[2] = 0xBF
  [Array]::Copy($body, 0, $bytes, 3, $body.Length)
  return $bytes
}

function Invoke-Child([string]$Exe, [string[]]$Arguments, [string]$StdIn) {
  $psi = New-Object Diagnostics.ProcessStartInfo
  $psi.FileName = $Exe
  $psi.Arguments = (($Arguments | ForEach-Object { if ($_ -match '[\s"'']') { '"' + $_.Replace('"', '\"') + '"' } else { $_ } }) -join ' ')
  $psi.UseShellExecute = $false
  $psi.CreateNoWindow = $true
  $psi.RedirectStandardInput = $true
  $psi.RedirectStandardOutput = $true
  $psi.RedirectStandardError = $true
  $psi.EnvironmentVariables['MYSQL_PWD'] = $script:dbPassword
  $process = [Diagnostics.Process]::Start($psi)
  $out = $process.StandardOutput.ReadToEndAsync()
  $err = $process.StandardError.ReadToEndAsync()
  if ($StdIn) { $process.StandardInput.Write($StdIn) }
  $process.StandardInput.Close()
  $process.WaitForExit()
  [void]$err.Result   # read and dropped: client errors can quote the SQL text
  return @{ code = $process.ExitCode; out = $out.Result }
}
function Invoke-Sql([string]$Sql) {
  if (-not $MariaDbClient -or -not [IO.File]::Exists($MariaDbClient)) { Stop-Refused 'DB_CLIENT_MISSING' }
  $r = Invoke-Child $MariaDbClient @('--no-defaults', '--ssl=OFF', '--protocol=tcp', '-h', '127.0.0.1', '-P', [string]$DbPort,
    '-u', $DbUser, '-N', '--batch', "--database=$Database") $Sql
  if ($r.code -ne 0) { throw "DB_COMMAND_FAILED exit=$($r.code)" }
  return @($r.out -split "`r?`n" | Where-Object { $_ -ne '' })
}
# Our own throws carry only an upper-case code; anything else is reported by exception type (messages could quote data).
function Get-ErrorCode($ErrorRecord) {
  $message = [string]$ErrorRecord.Exception.Message
  if ($ErrorRecord.Exception -is [Management.Automation.RuntimeException] -and $message -cmatch '^[A-Z_]+( [a-z_]+=?-?\d*)?$') { return $message }
  return $ErrorRecord.Exception.GetType().Name
}
function Get-SqlUser([string]$User) { return "account_id=$([int]$AccountId) AND userid='$User' AND sex='S'" }

# Logging policies that would record script parameters or console text must be off before any value is read.
function Test-LoggingPolicy {
  $ok = $true
  foreach ($policy in @(@('Transcription', 'EnableTranscripting', 'POLICY_TRANSCRIPTION_OFF'), @('ModuleLogging', 'EnableModuleLogging', 'POLICY_MODULE_LOGGING_OFF'))) {
    $off = $true
    foreach ($root in $PolicyRegistryRoot) {
      $key = $root.TrimEnd('\') + '\' + $policy[0]
      if (Test-Path -LiteralPath $key) {
        $item = Get-ItemProperty -LiteralPath $key -ErrorAction SilentlyContinue
        if ($item -and $item.PSObject.Properties[$policy[1]] -and [int]$item.($policy[1]) -eq 1) { $off = $false }
      }
    }
    $result.checks[$policy[2]] = $off
    $ok = $ok -and $off
  }
  return $ok
}

# Reads the four places into memory; $state.checks holds only booleans and counts.
function Read-State {
  $s = @{ files = @{}; checks = [ordered]@{} }
  foreach ($k in $paths.Keys) { if (-not [IO.File]::Exists($paths[$k])) { Stop-Refused ('MISSING_' + $k.ToUpperInvariant()) } }
  $sec = Read-TextFile $paths.secrets
  $db = Get-OnlyMatch $sec.text $JsonPattern.databasePassword
  $user = Get-OnlyMatch $sec.text $JsonPattern.interServerUser
  $pass = Get-OnlyMatch $sec.text $JsonPattern.interServerPassword
  $s.checks.SECRETS_FORMAT_OK = [bool]($db -and $user -and $pass -and $db.Value)
  if (-not $s.checks.SECRETS_FORMAT_OK) { return $s }
  $s.files.secrets = @{ file = $sec; group = $pass }
  $s.user = $user.Value; $s.pass = $pass.Value
  $script:dbPassword = $db.Value
  $s.checks.SECRETS_USER_OK = [bool]($s.user -match $UserPattern)
  $s.checks.SECRETS_PASS_FORMAT_OK = [bool]($s.pass -cmatch $HexPattern)
  foreach ($k in 'char_conf', 'map_conf') {
    $f = Read-TextFile $paths[$k]
    $u = Get-OnlyMatch $f.text $ConfPattern.userid
    $p = Get-OnlyMatch $f.text $ConfPattern.passwd
    $name = $k.ToUpperInvariant()
    $s.checks["${name}_USER_MATCH"] = [bool]($u -and $u.Value -ceq $s.user)
    $s.checks["${name}_PASS_MATCH"] = [bool]($p -and $p.Value -ceq $s.pass)
    if ($p) { $s.files[$k] = @{ file = $f; group = $p; value = $p.Value } }
  }
  if (-not ($s.checks.SECRETS_USER_OK -and $s.checks.SECRETS_PASS_FORMAT_OK)) { return $s }
  $rows = @(Invoke-Sql ("SELECT COUNT(*) FROM login WHERE userid='$($s.user)' AND sex='S';" +
    "SELECT COUNT(*) FROM login WHERE $(Get-SqlUser $s.user);" +
    "SELECT COUNT(*) FROM login WHERE $(Get-SqlUser $s.user) AND user_pass=BINARY '$($s.pass)';"))
  if ($rows.Count -ne 3) { throw 'DB_UNEXPECTED_OUTPUT' }
  $s.checks.DB_S_USER_ROWS = [int]$rows[0]
  $s.checks.DB_S_ACCOUNT_ROWS = [int]$rows[1]
  $s.checks.DB_PASS_FORMAT = if ([int]$rows[2] -eq 1) { 'PLAIN_MATCH' } else { 'MISMATCH' }
  return $s
}
function Test-StateOk($s) {
  $c = $s.checks
  foreach ($k in 'SECRETS_FORMAT_OK', 'SECRETS_USER_OK', 'SECRETS_PASS_FORMAT_OK', 'CHAR_CONF_USER_MATCH', 'MAP_CONF_USER_MATCH', 'CHAR_CONF_PASS_MATCH', 'MAP_CONF_PASS_MATCH') {
    if (-not ($c.Contains($k) -and $c[$k] -eq $true)) { return $false }
  }
  return ($c.Contains('DB_S_ACCOUNT_ROWS') -and $c.DB_S_ACCOUNT_ROWS -eq 1 -and $c.DB_S_USER_ROWS -eq 1 -and $c.DB_PASS_FORMAT -eq 'PLAIN_MATCH')
}
function Copy-Checks($s) { foreach ($k in $s.checks.Keys) { $result.checks[$k] = $s.checks[$k] } }
function Add-FileHashes([string]$Prefix) {
  foreach ($k in $paths.Keys) { $result.files["$Prefix$k"] = @{ path = $paths[$k]; sha256 = (Get-Sha256 $paths[$k]) } }
}

function Read-BackupPass {
  $sec = Read-TextFile $backupPaths.secrets
  $pass = Get-OnlyMatch $sec.text $JsonPattern.interServerPassword
  $user = Get-OnlyMatch $sec.text $JsonPattern.interServerUser
  $db = Get-OnlyMatch $sec.text $JsonPattern.databasePassword
  if (-not $pass -or -not $user -or -not $db -or -not $db.Value -or $pass.Value -cnotmatch $HexPattern -or $user.Value -notmatch $UserPattern) { Stop-Refused 'BACKUP_FORMAT' }
  if (-not $script:dbPassword) { $script:dbPassword = $db.Value }
  return @{ user = $user.Value; pass = $pass.Value }
}
function Test-BackupIntact {
  if (-not $manifestPath -or -not [IO.File]::Exists($manifestPath)) { return $false }
  $manifest = [IO.File]::ReadAllText($manifestPath) | ConvertFrom-Json
  foreach ($k in $backupPaths.Keys) {
    if ((Get-Sha256 $backupPaths[$k]) -ne [string]$manifest.files.$k) { return $false }
  }
  return $true
}
# Puts every place back to the backup: files byte-for-byte (only those that differ), DB row to the backup value.
function Restore-FromBackup {
  $old = Read-BackupPass
  $rows = @(Invoke-Sql ("UPDATE login SET user_pass='$($old.pass)' WHERE $(Get-SqlUser $old.user);" +
    "SELECT COUNT(*) FROM login WHERE $(Get-SqlUser $old.user) AND user_pass=BINARY '$($old.pass)';"))
  $result.checks.RESTORE_DB_ROWS = if ($rows.Count -ge 1) { [int]$rows[-1] } else { -1 }
  foreach ($k in $paths.Keys) {
    if ((Get-Sha256 $paths[$k]) -ne (Get-Sha256 $backupPaths[$k])) {
      Write-FileAtomic $paths[$k] ([IO.File]::ReadAllBytes($backupPaths[$k]))
    }
    $result.checks["RESTORE_$($k.ToUpperInvariant())_EQUALS_BACKUP"] = ((Get-Sha256 $paths[$k]) -eq (Get-Sha256 $backupPaths[$k]))
  }
  $after = Read-State
  return ((Test-StateOk $after) -and $after.pass -ceq $old.pass -and $result.checks.RESTORE_DB_ROWS -eq 1)
}

function Invoke-Check {
  $s = Read-State
  Copy-Checks $s
  if ($backupPaths -and [IO.File]::Exists($backupPaths.secrets) -and $s.Contains('pass')) {
    $old = Read-BackupPass
    $live = @(Invoke-Sql "SELECT COUNT(*) FROM login WHERE $(Get-SqlUser $old.user) AND user_pass=BINARY '$($old.pass)';")
    $result.checks.OLD_VALUE_RETIRED = [bool]($old.pass -cne $s.pass -and $live.Count -eq 1 -and [int]$live[0] -eq 0)
  }
  Add-FileHashes ''
  return (Test-StateOk $s)
}

function Invoke-Backup {
  if (-not $BackupRoot) { Stop-Refused 'BACKUP_ROOT_REQUIRED' }
  $s = Read-State; Copy-Checks $s
  if (-not (Test-StateOk $s)) { Stop-Refused 'CHECK_FAILED' }
  if ([IO.Directory]::Exists($BackupRoot) -and @([IO.Directory]::GetFileSystemEntries($BackupRoot)).Count -gt 0) { Stop-Refused 'BACKUP_EXISTS' }
  if (-not $MariaDbDump -or -not [IO.File]::Exists($MariaDbDump)) { Stop-Refused 'DB_DUMP_MISSING' }
  [void][IO.Directory]::CreateDirectory($BackupRoot)
  # Only Administrators and SYSTEM, no inheritance (SIDs, so the result does not depend on the OS language).
  & icacls.exe $BackupRoot /inheritance:r /grant:r '*S-1-5-32-544:(OI)(CI)F' '*S-1-5-18:(OI)(CI)F' | Out-Null
  if ($LASTEXITCODE -ne 0) { Stop-Refused 'BACKUP_ACL_FAILED' }
  $acl = Get-Acl -LiteralPath $BackupRoot
  $sids = @($acl.Access | ForEach-Object { $_.IdentityReference.Translate([Security.Principal.SecurityIdentifier]).Value } | Sort-Object -Unique)
  $result.checks.BACKUP_ACL_OK = [bool]($acl.AreAccessRulesProtected -and ($sids -join ',') -eq 'S-1-5-18,S-1-5-32-544')
  if (-not $result.checks.BACKUP_ACL_OK) { Stop-Refused 'BACKUP_ACL_FAILED' }
  $copies = [ordered]@{}
  foreach ($k in $paths.Keys) { $copies[$k] = @($paths[$k], $backupPaths[$k]) }
  if ([IO.File]::Exists($statePath)) { $copies.state = @($statePath, [IO.Path]::Combine($prevRoot, 'state.json')) }
  $manifest = [ordered]@{ created_utc = [DateTime]::UtcNow.ToString('o'); runtime_root = $RuntimeRoot; files = [ordered]@{} }
  foreach ($k in $copies.Keys) {
    [void][IO.Directory]::CreateDirectory([IO.Path]::GetDirectoryName($copies[$k][1]))
    [IO.File]::Copy($copies[$k][0], $copies[$k][1], $false)
    $hash = Get-Sha256 $copies[$k][1]
    if ($hash -ne (Get-Sha256 $copies[$k][0])) { throw "BACKUP_COPY_MISMATCH $k" }
    $manifest.files[$k] = $hash
    $result.files["backup_$k"] = @{ path = $copies[$k][1]; sha256 = $hash }
  }
  $dump = Invoke-Child $MariaDbDump @('--no-defaults', '--ssl=OFF', '--protocol=tcp', '-h', '127.0.0.1', '-P', [string]$DbPort, '-u', $DbUser,
    '--no-create-info', '--skip-triggers', '--compact', '--skip-extended-insert', '--skip-lock-tables',
    "--where=$(Get-SqlUser $s.user)", "--result-file=$dumpPath", $Database, 'login') $null
  $dumpRows = if ($dump.code -eq 0 -and [IO.File]::Exists($dumpPath)) { @([IO.File]::ReadAllLines($dumpPath) | Where-Object { $_.StartsWith('INSERT INTO') }).Count } else { -1 }
  $result.checks.DUMP_ROWS = $dumpRows
  if ($dumpRows -ne 1) { throw 'BACKUP_DUMP_FAILED' }
  $manifest.files.login_dump = Get-Sha256 $dumpPath
  $result.files.backup_login_dump = @{ path = $dumpPath; sha256 = $manifest.files.login_dump }
  [IO.File]::WriteAllText($manifestPath, ($manifest | ConvertTo-Json -Depth 4), $utf8)
  $result.files.backup_manifest = @{ path = $manifestPath; sha256 = (Get-Sha256 $manifestPath) }
  return $true
}

function Invoke-Rotate {
  if (-not $BackupRoot) { Stop-Refused 'BACKUP_ROOT_REQUIRED' }
  $s = Read-State; Copy-Checks $s
  if (-not (Test-StateOk $s)) { Stop-Refused 'CHECK_FAILED' }
  if (-not (Test-BackupIntact)) { Stop-Refused 'BACKUP_REQUIRED' }
  foreach ($k in $paths.Keys) { if ((Get-Sha256 $paths[$k]) -ne (Get-Sha256 $backupPaths[$k])) { Stop-Refused 'BACKUP_NOT_CURRENT' } }
  Add-FileHashes 'before_'
  $bytes = New-Object byte[] 11
  $rng = [Security.Cryptography.RandomNumberGenerator]::Create()
  try { $rng.GetBytes($bytes) } finally { $rng.Dispose() }
  $new = (($bytes | ForEach-Object { $_.ToString('x2') }) -join '')
  [Array]::Clear($bytes, 0, $bytes.Length)
  if ($new -cnotmatch $HexPattern -or $new -ceq $s.pass) { throw 'GENERATE_FAILED' }
  $step = 'db'
  try {
    $rows = @(Invoke-Sql ("UPDATE login SET user_pass='$new' WHERE $(Get-SqlUser $s.user) AND user_pass=BINARY '$($s.pass)';SELECT ROW_COUNT();"))
    if ($rows.Count -ne 1 -or [int]$rows[0] -ne 1) { throw 'DB_UPDATE_ROWS' }
    foreach ($k in 'char_conf', 'map_conf', 'secrets') {
      $step = $k
      $entry = $s.files[$k]
      Write-FileAtomic $paths[$k] (Get-EncodedText $entry.file (Set-MatchValue $entry.file.text $entry.group $new))
    }
    $step = 'verify'
    $after = Read-State
    $oldRows = @(Invoke-Sql "SELECT COUNT(*) FROM login WHERE $(Get-SqlUser $s.user) AND user_pass=BINARY '$($s.pass)';")
    if (-not (Test-StateOk $after) -or $after.pass -cne $new -or [int]$oldRows[0] -ne 0) { throw 'VERIFY_FAILED' }
    Copy-Checks $after
    $result.checks.OLD_VALUE_RETIRED = $true
    Add-FileHashes 'after_'
    return 'ROTATE_OK'
  } catch {
    $result.checks.FAILED_STEP = $step
    $result.checks.FAILED_ERROR = Get-ErrorCode $_
    $restored = $false
    try { $restored = Restore-FromBackup } catch { $result.checks.RESTORE_ERROR = Get-ErrorCode $_ }
    Add-FileHashes 'after_'
    if ($restored) { return 'ROTATE_FAILED_RESTORED' }
    return 'ROTATE_FAILED_RESTORE_FAILED'
  } finally {
    $new = $null
  }
}

function Invoke-Restore {
  if (-not $BackupRoot) { Stop-Refused 'BACKUP_ROOT_REQUIRED' }
  if (-not (Test-BackupIntact)) { Stop-Refused 'BACKUP_NOT_INTACT' }
  $result.checks.BACKUP_INTACT = $true
  Add-FileHashes 'before_'
  $ok = $false
  try { $ok = Restore-FromBackup } catch { $result.checks.RESTORE_ERROR = Get-ErrorCode $_ }
  Add-FileHashes 'after_'
  if ($ok) { return 'RESTORE_OK' }
  return 'RESTORE_FAILED'
}

$mutex = $null
try {
  if (-not (Test-LoggingPolicy)) { Stop-Refused 'POLICY_BLOCKED' }
  $mutex = New-Object Threading.Mutex($false, 'Global\G8L211-i46-rotate-interserver')
  if (-not $mutex.WaitOne(0)) { $mutex = $null; Stop-Refused 'ALREADY_RUNNING' }
  $result.db = @{ port = $DbPort; user = $DbUser; database = $Database; account_id = $AccountId }
  switch ($Action) {
    'check' { if (Invoke-Check) { $result.status = 'CHECK_OK'; $exitCode = 0 } else { $result.status = 'CHECK_FAILED'; $exitCode = 2 } }
    'backup' { [void](Invoke-Backup); $result.status = 'BACKUP_OK'; $exitCode = 0 }
    'rotate' {
      $result.status = Invoke-Rotate
      $exitCode = switch ($result.status) { 'ROTATE_OK' { 0 } 'ROTATE_FAILED_RESTORED' { 3 } default { 4 } }
    }
    'restore' { $result.status = Invoke-Restore; $exitCode = if ($result.status -eq 'RESTORE_OK') { 0 } else { 4 } }
  }
} catch [RefusedException] {
  $result.status = $_.Exception.Status
  $exitCode = 2
} catch {
  $result.status = 'ERROR'
  $result.error = Get-ErrorCode $_
  $exitCode = 1
} finally {
  $dbPassword = $null
  if ($mutex) { $mutex.ReleaseMutex(); $mutex.Dispose() }
}

$json = $null
try {
  [void][IO.Directory]::CreateDirectory($ReceiptDir)
  $receipt = [IO.Path]::Combine($ReceiptDir, 'G8L211-i46-rotate-' + $Action + '-' + [DateTime]::UtcNow.ToString('yyyyMMddTHHmmssfffZ') + '.json')
  $result.receipt = $receipt
  $json = $result | ConvertTo-Json -Depth 6 -Compress
  [IO.File]::WriteAllText($receipt, $json, $utf8)
} catch {
  $result.receipt = $null
  $result.receipt_error = $_.Exception.GetType().Name
  $json = $result | ConvertTo-Json -Depth 6 -Compress
}
[Console]::Out.WriteLine($json)
exit $exitCode
