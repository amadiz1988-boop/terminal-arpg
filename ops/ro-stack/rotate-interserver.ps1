# G8L-211 I-46: rotate the internal map<->char<->login (inter-server) account password. Four places must agree:
#   1. <RuntimeRoot>\secrets.json            interServerPassword   (ro-stack.ps1 setup; 22 lowercase hex)
#   2. <RuntimeRoot>\rathena\conf\import\char_conf.txt   passwd:  (char logs in to login with it and checks map with it)
#   3. <RuntimeRoot>\rathena\conf\import\map_conf.txt    passwd:  (map logs in to char with it)
#   4. DB login row account_id=<AccountId>, sex='S', userid=interServerUser   user_pass (login checks it on every char login)
# Actions: check | backup | rotate | restore. This script never stops or starts a server: char and map read their conf only
# at start, so the caller stops map, then char, runs rotate/restore, then starts char, then map (restart-group.ps1 with
# -HookScript rotate-interserver-hook.ps1). rotate/restore refuse while this runtime's char-server.exe or map-server.exe
# runs (exact path; another runtime's exe of the same name does not count).
# Time limits: every DB call -StepTimeoutSeconds (server max_statement_time + client kill); check/backup/rotate also stop
# at -DeadlineSeconds overall and rotate then restores. restore is not cut by the deadline (only per step), so the worst
# case is about DeadlineSeconds + 3 x (StepTimeoutSeconds + 2) + process start.
# BackupRoot must not exist yet (created with owner Administrators, ACL Administrators+SYSTEM only). It holds the old
# value: keep it until the rotation is accepted, then delete it (PLAN RB-I46 retention step).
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
  [ValidateRange(1, 120)][int]$StepTimeoutSeconds = 10,
  [ValidateRange(1, 600)][int]$DeadlineSeconds = 45,
  # Only adds keys (tests); the default policy keys below are always checked and every root is in the receipt.
  [string[]]$ExtraPolicyRegistryRoot = @()
)
$ErrorActionPreference = 'Stop'
. (Join-Path $PSScriptRoot 'runtime-guard.lib.ps1')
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
$clock = [Diagnostics.Stopwatch]::StartNew()
$deadlineActive = $true
$PolicyRegistryRoot = @('HKLM:\SOFTWARE\Policies\Microsoft\Windows\PowerShell', 'HKCU:\SOFTWARE\Policies\Microsoft\Windows\PowerShell',
  'HKLM:\SOFTWARE\Policies\Microsoft\PowerShellCore', 'HKCU:\SOFTWARE\Policies\Microsoft\PowerShellCore') + @($ExtraPolicyRegistryRoot | Where-Object { $_ })
$result.policy_roots = $PolicyRegistryRoot
$result.limits = [ordered]@{ step_timeout_s = $StepTimeoutSeconds; deadline_s = $DeadlineSeconds }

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
# The temp file gets an explicit, protected copy of the target's effective ACL at creation (never the folder's ACL).
function Get-TargetAclCopy([string]$Path) {
  $source = [IO.File]::GetAccessControl($Path, [Security.AccessControl.AccessControlSections]::Access)
  $copy = New-Object Security.AccessControl.FileSecurity
  $copy.SetAccessRuleProtection($true, $false)
  foreach ($rule in $source.GetAccessRules($true, $true, [Security.Principal.SecurityIdentifier])) {
    if ($rule.PropagationFlags -band [Security.AccessControl.PropagationFlags]::InheritOnly) { continue }
    $copy.AddAccessRule((New-Object Security.AccessControl.FileSystemAccessRule($rule.IdentityReference, $rule.FileSystemRights,
          [Security.AccessControl.InheritanceFlags]::None, [Security.AccessControl.PropagationFlags]::None, $rule.AccessControlType)))
  }
  return $copy
}
function Get-PendingPath([string]$Path) { return $Path + '.i46.pending' }
# Write bytes next to the target, then File.Replace (keeps the target's ACL/attributes; fails as a whole or not at all).
function Write-FileAtomic([string]$Path, [byte[]]$Bytes) {
  $temp = Get-PendingPath $Path
  try {
    $stream = New-Object IO.FileStream($temp, [IO.FileMode]::CreateNew, [Security.AccessControl.FileSystemRights]::Write, [IO.FileShare]::None,
      4096, [IO.FileOptions]::WriteThrough, (Get-TargetAclCopy $Path))
    try { $stream.Write($Bytes, 0, $Bytes.Length) } finally { $stream.Dispose() }
    [IO.File]::Replace($temp, $Path, [NullString]::Value)
  } finally {
    if ([IO.File]::Exists($temp)) { [IO.File]::Delete($temp) }
  }
}
# A run killed hard (finally never ran) can leave a temp file holding a new value: report it and remove it.
function Remove-StalePending {
  $n = 0
  foreach ($k in $paths.Keys) {
    $temp = Get-PendingPath $paths[$k]
    if ([IO.File]::Exists($temp)) { [IO.File]::SetAttributes($temp, [IO.FileAttributes]::Normal); [IO.File]::Delete($temp); $n++ }
  }
  $result.checks.STALE_PENDING_REMOVED = $n
}
# char/map read the value only at start: rotating under a running server would pass now and fail at its next reconnect.
function Assert-ServersStopped {
  $state = [ordered]@{}
  foreach ($name in 'char', 'map') {
    $exe = [IO.Path]::Combine($RuntimeRoot, "rathena\$name-server.exe")
    $s = 'STOPPED'
    foreach ($p in @(Get-CimInstance Win32_Process -Filter "Name='$name-server.exe'")) {
      if (-not (Get-RuntimeNormalizedPath $p.ExecutablePath)) { if ($s -eq 'STOPPED') { $s = 'UNKNOWN' } }
      elseif (Test-RuntimeSamePath $p.ExecutablePath $exe) { $s = 'RUNNING' }
    }
    $result.checks["$($name.ToUpperInvariant())_SERVER_STOPPED"] = ($s -eq 'STOPPED')
    $state[$name] = $s
  }
  if ($state.Values -contains 'RUNNING') { Stop-Refused 'SERVER_RUNNING' }
  if ($state.Values -contains 'UNKNOWN') { Stop-Refused 'SERVER_STATE_UNKNOWN' }
}
function Get-EncodedText([hashtable]$File, [string]$Text) {
  $body = $utf8.GetBytes($Text)
  if (-not $File.bom) { return $body }
  $bytes = New-Object byte[] ($body.Length + 3)
  $bytes[0] = 0xEF; $bytes[1] = 0xBB; $bytes[2] = 0xBF
  [Array]::Copy($body, 0, $bytes, 3, $body.Length)
  return $bytes
}

# Budget for the next DB call: the step limit, cut to what is left of the deadline (restore runs without the deadline).
function Get-StepBudget {
  $ms = $StepTimeoutSeconds * 1000
  $byDeadline = $false
  if ($script:deadlineActive) {
    $left = $DeadlineSeconds * 1000 - $script:clock.ElapsedMilliseconds
    if ($left -le 0) { throw 'DEADLINE_EXCEEDED' }
    if ($left -lt $ms) { $ms = $left; $byDeadline = $true }
  }
  return @{ ms = [int]$ms; byDeadline = $byDeadline }
}
function Assert-Deadline { [void](Get-StepBudget) }
function Invoke-Child([string]$Exe, [string[]]$Arguments, [string]$StdIn, [int]$TimeoutMs) {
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
  try {
    $out = $process.StandardOutput.ReadToEndAsync()
    $err = $process.StandardError.ReadToEndAsync()
    if ($StdIn) { $process.StandardInput.Write($StdIn) }
    $process.StandardInput.Close()
    if (-not $process.WaitForExit($TimeoutMs)) {
      try { $process.Kill() } catch {}
      [void]$process.WaitForExit(5000)
      return @{ code = -1; out = ''; timedOut = $true; dbError = 0 }
    }
    $process.WaitForExit()
    # stderr is dropped (client errors can quote the SQL text); only the numeric server error code is kept.
    $m = [regex]::Match([string]$err.Result, '(?m)^ERROR (\d{1,5})')
    $dbError = if ($m.Success) { [int]$m.Groups[1].Value } else { 0 }
    return @{ code = $process.ExitCode; out = $out.Result; timedOut = $false; dbError = $dbError }
  } finally { $process.Dispose() }
}
function Invoke-Sql([string]$Sql) {
  if (-not $MariaDbClient -or -not [IO.File]::Exists($MariaDbClient)) { Stop-Refused 'DB_CLIENT_MISSING' }
  $b = Get-StepBudget
  $sec = [Math]::Max(1, [int][Math]::Ceiling($b.ms / 1000.0))
  $limit = ($b.ms / 1000.0).ToString('0.###', [Globalization.CultureInfo]::InvariantCulture)
  # The server stops the statement itself (also a row-lock wait), so a cut step never commits late; the client is killed
  # 2 s after that in case the server does not answer at all.
  $prefix = "SET SESSION max_statement_time=$limit;SET SESSION innodb_lock_wait_timeout=$sec;SET SESSION lock_wait_timeout=$sec;"
  $r = Invoke-Child $MariaDbClient @('--no-defaults', '--ssl=OFF', '--protocol=tcp', '-h', '127.0.0.1', '-P', [string]$DbPort,
    "--connect-timeout=$sec", '-u', $DbUser, '-N', '--batch', "--database=$Database") ($prefix + $Sql) ($b.ms + 2000)
  # 1969 max_statement_time, 1205 lock wait timeout, 3024 max_execution_time.
  if ($r.timedOut -or @(1969, 1205, 3024) -contains $r.dbError) { if ($b.byDeadline) { throw 'DEADLINE_EXCEEDED' } throw 'DB_STEP_TIMEOUT' }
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
# Each place on its own: one that fails (e.g. the DB is gone) never keeps the others from going back; each is reported.
# Not cut by the deadline (a cut restore is worse than a late one); every DB call still has the step limit.
function Restore-FromBackup {
  $script:deadlineActive = $false
  $old = Read-BackupPass
  $ok = $true
  try {
    $rows = @(Invoke-Sql ("UPDATE login SET user_pass='$($old.pass)' WHERE $(Get-SqlUser $old.user);" +
      "SELECT COUNT(*) FROM login WHERE $(Get-SqlUser $old.user) AND user_pass=BINARY '$($old.pass)';"))
    $result.checks.RESTORE_DB_ROWS = if ($rows.Count -ge 1) { [int]$rows[-1] } else { -1 }
  } catch {
    $result.checks.RESTORE_DB_ROWS = -1
    $result.checks.RESTORE_DB_ERROR = Get-ErrorCode $_
  }
  if ($result.checks.RESTORE_DB_ROWS -ne 1) { $ok = $false; if (-not $result.checks.Contains('RESTORE_DB_ERROR')) { $result.checks.RESTORE_DB_ERROR = 'DB_RESTORE_ROWS' } }
  foreach ($k in $paths.Keys) {
    $name = $k.ToUpperInvariant()
    try {
      if ((Get-Sha256 $paths[$k]) -ne (Get-Sha256 $backupPaths[$k])) {
        Write-FileAtomic $paths[$k] ([IO.File]::ReadAllBytes($backupPaths[$k]))
      }
    } catch { $result.checks["RESTORE_${name}_ERROR"] = Get-ErrorCode $_ }
    $same = ((Get-Sha256 $paths[$k]) -eq (Get-Sha256 $backupPaths[$k]))
    $result.checks["RESTORE_${name}_EQUALS_BACKUP"] = $same
    $ok = $ok -and $same
  }
  if (-not $ok) { return $false }
  $after = Read-State
  return ((Test-StateOk $after) -and $after.pass -ceq $old.pass)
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
  # A folder that already exists (even empty) may carry someone else's owner or ACL: always a new one per run.
  if ([IO.Directory]::Exists($BackupRoot) -or [IO.File]::Exists($BackupRoot)) { Stop-Refused 'BACKUP_EXISTS' }
  if (-not $MariaDbDump -or -not [IO.File]::Exists($MariaDbDump)) { Stop-Refused 'DB_DUMP_MISSING' }
  [void][IO.Directory]::CreateDirectory($BackupRoot)
  # Owner Administrators; only Administrators and SYSTEM, no inheritance (SIDs, so it does not depend on the OS language).
  & icacls.exe $BackupRoot /setowner '*S-1-5-32-544' | Out-Null
  if ($LASTEXITCODE -ne 0) { Stop-Refused 'BACKUP_ACL_FAILED' }
  & icacls.exe $BackupRoot /inheritance:r /grant:r '*S-1-5-32-544:(OI)(CI)F' '*S-1-5-18:(OI)(CI)F' | Out-Null
  if ($LASTEXITCODE -ne 0) { Stop-Refused 'BACKUP_ACL_FAILED' }
  $acl = Get-Acl -LiteralPath $BackupRoot
  $sids = @($acl.Access | ForEach-Object { $_.IdentityReference.Translate([Security.Principal.SecurityIdentifier]).Value } | Sort-Object -Unique)
  $result.checks.BACKUP_ACL_OK = [bool]($acl.AreAccessRulesProtected -and ($sids -join ',') -eq 'S-1-5-18,S-1-5-32-544')
  $result.checks.BACKUP_OWNER_OK = ($acl.GetOwner([Security.Principal.SecurityIdentifier]).Value -eq 'S-1-5-32-544')
  if (-not ($result.checks.BACKUP_ACL_OK -and $result.checks.BACKUP_OWNER_OK)) { Stop-Refused 'BACKUP_ACL_FAILED' }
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
  # mariadb-dump has no --connect-timeout: the client-side limit bounds it (a cut dump fails the row count below).
  $dump = Invoke-Child $MariaDbDump @('--no-defaults', '--ssl=OFF', '--protocol=tcp', '-h', '127.0.0.1', '-P', [string]$DbPort, '-u', $DbUser,
    '--no-create-info', '--skip-triggers', '--compact', '--skip-extended-insert', '--skip-lock-tables',
    "--where=$(Get-SqlUser $s.user)", "--result-file=$dumpPath", $Database, 'login') $null ((Get-StepBudget).ms + 2000)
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
  Assert-ServersStopped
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
      Assert-Deadline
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
  Assert-ServersStopped
  Add-FileHashes 'before_'
  $ok = $false
  try { $ok = Restore-FromBackup } catch { $result.checks.RESTORE_ERROR = Get-ErrorCode $_ }
  Add-FileHashes 'after_'
  if ($ok) { return 'RESTORE_OK' }
  return 'RESTORE_FAILED'
}

$mutex = $null
try {
  # Windows PowerShell only (restart-group's hook shell): PowerShell 7 has its own logging and policy behaviour.
  if ($PSVersionTable.PSEdition -ne 'Desktop') { Stop-Refused 'EDITION_NOT_DESKTOP' }
  if (-not (Test-LoggingPolicy)) { Stop-Refused 'POLICY_BLOCKED' }
  $mutex = New-Object Threading.Mutex($false, 'Global\G8L211-i46-rotate-interserver')
  # A run killed while holding the lock (the hook's hard limit) leaves it abandoned when any other handle is open: the
  # wait then throws but this process does own it, and the next run is exactly the restore that must not be refused.
  $held = $false
  try { $held = $mutex.WaitOne(0) } catch [Threading.AbandonedMutexException] { $held = $true; $result.lock_was_abandoned = $true }
  if (-not $held) { $mutex = $null; Stop-Refused 'ALREADY_RUNNING' }
  $result.db = @{ port = $DbPort; user = $DbUser; database = $Database; account_id = $AccountId }
  Remove-StalePending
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
