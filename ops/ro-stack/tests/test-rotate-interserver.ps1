# G8L-211 I-46: rotate-interserver.ps1 against a throwaway schema on a TEST MariaDB (never 3307) and fake conf files
# in a temp tree. Checks check/backup/rotate/restore, automatic restore on partial failure, and that neither the old
# nor any new value (nor any bare 22-hex token, nor the DB password) appears in stdout, stderr, receipts or logs.
# Also: rotate/restore refuse while this runtime's char/map run (path-scoped); a hung DB step (step limit) or a slow
# run (overall deadline) is cut and restored; restore puts back every place it can; stale temp files are removed;
# the default policy keys cannot be replaced by a parameter; a waiting UPDATE is ended by the server (not left queued); the temp file carries the target's ACL. Prints counts and case names only. Skips (exit 0) when no test DB credentials are given.
# Usage: powershell -NoProfile -File test-rotate-interserver.ps1 -DbPort 3308 -RootSecretsFile <json with dbRootPassword>
[CmdletBinding()]
param(
  [int]$DbPort = 0,
  [string]$RootSecretsFile = '',
  [string]$MariaDbBin = 'C:\Program Files\MariaDB 12.3\bin',
  [string]$Script = ''
)
$ErrorActionPreference = 'Stop'
Set-StrictMode -Version Latest
if (-not $Script) { $Script = [IO.Path]::GetFullPath([IO.Path]::Combine($PSScriptRoot, '..', 'rotate-interserver.ps1')) }
if ($DbPort -le 0 -or -not $RootSecretsFile -or -not [IO.File]::Exists($RootSecretsFile)) { [Console]::Out.WriteLine('SKIP no test DB credentials'); exit 0 }
if (@(3307, 6901, 6122, 5122) -contains $DbPort) { throw 'refusing production port' }
$client = [IO.Path]::Combine($MariaDbBin, 'mariadb.exe')
if (-not [IO.File]::Exists($client)) { [Console]::Out.WriteLine('SKIP mariadb.exe not found'); exit 0 }

$utf8 = New-Object Text.UTF8Encoding($false)
$rootPw = [string]([regex]::Match([IO.File]::ReadAllText($RootSecretsFile), '"dbRootPassword"\s*:\s*"([^"\\]+)"').Groups[1].Value)
if (-not $rootPw) { throw 'root secret missing' }
$schema = 'test_g211_i46_unit'
$dbUser = 'i46_unit'
$interUser = 'g211_i46_internal'
$policyKey = 'HKCU:\Software\G8L211-i46-rotate-test'
$root = [IO.Path]::Combine([IO.Path]::GetTempPath(), 'g211-i46-' + [guid]::NewGuid().ToString('N'))
$rt = [IO.Path]::Combine($root, 'stack')
$import = [IO.Path]::Combine($rt, 'rathena\conf\import')
$receipts = [IO.Path]::Combine($root, 'receipts')
$backupRoot = [IO.Path]::Combine($root, 'deploy-backups\G8L211-i46-rotate')
$charConf = [IO.Path]::Combine($import, 'char_conf.txt')
$mapConf = [IO.Path]::Combine($import, 'map_conf.txt')
$secrets = [IO.Path]::Combine($rt, 'secrets.json')
$state = [IO.Path]::Combine($rt, 'state.json')
$outputs = New-Object System.Collections.Generic.List[string]
$knownValues = New-Object System.Collections.Generic.List[string]
$cases = New-Object System.Collections.Generic.List[string]
$failures = New-Object System.Collections.Generic.List[string]
$fakes = New-Object System.Collections.Generic.List[object]
$fakeChar = [IO.Path]::Combine($rt, 'rathena\char-server.exe')
$fakeMap = [IO.Path]::Combine($rt, 'rathena\map-server.exe')
$otherChar = [IO.Path]::Combine($root, 'other\char-server.exe')

function New-Hex([int]$Bytes) {
  $b = New-Object byte[] $Bytes
  $g = [Security.Cryptography.RandomNumberGenerator]::Create(); try { $g.GetBytes($b) } finally { $g.Dispose() }
  return (($b | ForEach-Object { $_.ToString('x2') }) -join '')
}
function Check([string]$Name, [bool]$Condition) { if ($Condition) { $cases.Add($Name) } else { $failures.Add($Name) } }
function Invoke-Proc([string]$Exe, [string[]]$Arguments, [string]$StdIn, [hashtable]$Env) {
  $psi = New-Object Diagnostics.ProcessStartInfo
  $psi.FileName = $Exe
  $psi.Arguments = (($Arguments | ForEach-Object { if ($_ -match '[\s"]') { '"' + $_.Replace('"', '\"') + '"' } else { $_ } }) -join ' ')
  $psi.UseShellExecute = $false; $psi.CreateNoWindow = $true
  $psi.RedirectStandardInput = $true; $psi.RedirectStandardOutput = $true; $psi.RedirectStandardError = $true
  if ($Env) { foreach ($k in $Env.Keys) { $psi.EnvironmentVariables[$k] = [string]$Env[$k] } }
  $p = [Diagnostics.Process]::Start($psi)
  $o = $p.StandardOutput.ReadToEndAsync(); $e = $p.StandardError.ReadToEndAsync()
  if ($StdIn) { $p.StandardInput.Write($StdIn) }
  $p.StandardInput.Close()
  $p.WaitForExit()
  return [pscustomobject]@{ code = $p.ExitCode; out = $o.Result; err = $e.Result }
}
function Invoke-RootSql([string]$Sql) {
  $r = Invoke-Proc $client @('--ssl=OFF', '--protocol=tcp', '-h', '127.0.0.1', '-P', [string]$DbPort, '-u', 'root', '-N', '--batch') $Sql @{ MYSQL_PWD = $rootPw }
  if ($r.code -ne 0) { throw "ROOT_SQL_FAILED exit=$($r.code)" }
  return $r.out.Trim()
}
function Invoke-Rotate([string]$Action, [string[]]$Extra = @(), [string]$Shell = 'powershell.exe') {
  $a = @('-NoProfile', '-NonInteractive', '-ExecutionPolicy', 'Bypass', '-File', $Script, '-Action', $Action,
    '-RuntimeRoot', $rt, '-BackupRoot', $backupRoot, '-ReceiptDir', $receipts, '-DbPort', [string]$DbPort,
    '-DbUser', $dbUser, '-Database', $schema, '-MariaDbClient', $client, '-ExtraPolicyRegistryRoot', $policyKey) + $Extra
  $w = [Diagnostics.Stopwatch]::StartNew()
  $r = Invoke-Proc $Shell $a $null $null
  $script:outputs.Add($r.out); $script:outputs.Add($r.err)
  $line = @($r.out -split "`r?`n" | Where-Object { $_ -like '{*' } | Select-Object -Last 1)
  $json = $null; if ($line.Count -gt 0 -and $line[0]) { try { $json = $line[0] | ConvertFrom-Json } catch {} }
  $o = [pscustomobject]@{ code = $r.code; json = $json; seconds = $w.Elapsed.TotalSeconds }
  $detail = @('FAILED_STEP', 'FAILED_ERROR', 'RESTORE_ERROR') | ForEach-Object { $v = Get-CheckValue $o $_; if ($v) { "$_=$v" } }
  if ($json -and $json.PSObject.Properties['error']) { $detail += "error=$($json.error)" }
  [Console]::Out.WriteLine("RUN $Action -> $(Get-Status $o) exit=$($r.code) $([math]::Round($o.seconds, 1))s $($detail -join ' ')")
  return $o
}
function Get-CheckValue($r, [string]$Name) {
  if ($r.json -and $r.json.PSObject.Properties['checks'] -and $r.json.checks.PSObject.Properties[$Name]) { return $r.json.checks.$Name }
  return $null
}
function Get-Status($r) { if ($r.json -and $r.json.PSObject.Properties['status']) { return [string]$r.json.status } return '' }
function Get-Hash([string]$Path) { return (Get-FileHash -Algorithm SHA256 -LiteralPath $Path).Hash }
function Get-ConfPass([string]$Path) { return [regex]::Match([IO.File]::ReadAllText($Path), '(?m)^passwd:[ \t]*([^\r\n]*?)[ \t]*\r?$').Groups[1].Value }
function Get-DbMatches([string]$Value) { return [int](Invoke-RootSql "SELECT COUNT(*) FROM $schema.login WHERE account_id=1 AND sex='S' AND user_pass='$Value';") }
function Get-Snapshot { return @{ char = Get-Hash $charConf; map = Get-Hash $mapConf; secrets = Get-Hash $secrets } }
function Test-SameSnapshot($a, $b) { return ($a.char -eq $b.char -and $a.map -eq $b.map -and $a.secrets -eq $b.secrets) }
function Start-Fake([string]$Path) { $p = Start-Process -FilePath $Path -PassThru -WindowStyle Hidden; $script:fakes.Add($p); return $p }
function Stop-Fake($p) { if (-not $p.HasExited) { $p.Kill(); [void]$p.WaitForExit(10000) } }
function Test-NoPending { return @(Get-ChildItem -LiteralPath $rt -Recurse -File | Where-Object { $_.Name -like '*.pending' -or $_.Name -like '*.i46*' }).Count -eq 0 }

$old = New-Hex 11
$dbPw = New-Hex 20
$knownValues.Add($old); $knownValues.Add($dbPw)
$charText = "userid: $interUser`r`npasswd: $old`r`nlogin_ip: 127.0.0.1`r`nlogin_port: 49999`r`n// passwd: not-this-one`r`nchar_port: 49998`r`n"
$mapText = "userid: $interUser`npasswd: $old`nchar_ip: 127.0.0.1`nchar_port: 49998`nmap_port: 49997"
$secretsText = "{`r`n    `"databasePassword`":  `"$dbPw`",`r`n    `"interServerUser`":  `"$interUser`",`r`n    `"interServerPassword`":  `"$old`"`r`n}"
$secretsCase = $true
try {
  if ([IO.Directory]::Exists($root)) { throw 'test root exists' }
  New-Item -ItemType Directory -Force -Path $import, $receipts, ([IO.Path]::GetDirectoryName($otherChar)) | Out-Null
  # Fake servers: a sleeper compiled to this runtime's exact char/map paths and to a same-named exe elsewhere.
  Add-Type -TypeDefinition 'public static class I46Sleeper { public static void Main() { System.Threading.Thread.Sleep(600000); } }' -OutputAssembly $fakeChar -OutputType ConsoleApplication
  [IO.File]::Copy($fakeChar, $fakeMap); [IO.File]::Copy($fakeChar, $otherChar)
  Add-Type -TypeDefinition @'
using System.Collections.Generic; using System.IO; using System.Security.AccessControl; using System.Security.Principal; using System.Threading;
public class I46AclWatcher {
  readonly string path; volatile bool stop; Thread t; readonly List<string> seen = new List<string>();
  public I46AclWatcher(string p) { path = p; }
  public void Start() { t = new Thread(Loop); t.IsBackground = true; t.Start(); }
  public void Stop() { stop = true; if (t != null) t.Join(5000); }
  public string[] Snapshot() { lock (seen) { return seen.ToArray(); } }
  void Loop() {
    while (!stop) {
      try {
        if (File.Exists(path)) {
          FileSecurity a = File.GetAccessControl(path, AccessControlSections.Access);
          List<string> sids = new List<string>();
          foreach (FileSystemAccessRule r in a.GetAccessRules(true, true, typeof(SecurityIdentifier))) { string v = r.IdentityReference.Value; if (!sids.Contains(v)) sids.Add(v); }
          sids.Sort();
          lock (seen) { if (seen.Count < 500) seen.Add(a.AreAccessRulesProtected + ":" + string.Join(",", sids.ToArray())); }
        }
      } catch { }
      Thread.Sleep(0);
    }
  }
}
'@
  [IO.File]::WriteAllText($charConf, $charText, $utf8)
  [IO.File]::WriteAllText($mapConf, $mapText, $utf8)
  [IO.File]::WriteAllText($secrets, $secretsText, $utf8)
  [IO.File]::WriteAllText($state, '{"processes":[]}', $utf8)
  $original = Get-Snapshot
  if ((Invoke-RootSql 'SELECT @@port') -ne [string]$DbPort) { throw 'TEST_PORT_GUARD' }
  [void](Invoke-RootSql @"
DROP DATABASE IF EXISTS $schema; CREATE DATABASE $schema CHARACTER SET utf8mb4;
CREATE TABLE $schema.login (account_id INT UNSIGNED NOT NULL PRIMARY KEY, userid VARCHAR(23) NOT NULL DEFAULT '', user_pass VARCHAR(32) NOT NULL DEFAULT '', sex ENUM('M','F','S') NOT NULL DEFAULT 'M', is_test TINYINT UNSIGNED NOT NULL DEFAULT 0);
INSERT INTO $schema.login VALUES (1,'$interUser','$old','S',1),(2000001,'i46_decoy','$old','F',1);
DROP USER IF EXISTS '$dbUser'@'127.0.0.1'; CREATE USER '$dbUser'@'127.0.0.1' IDENTIFIED BY '$dbPw';
GRANT SELECT, UPDATE ON $schema.login TO '$dbUser'@'127.0.0.1';
"@)

  # Static guards: secret-handling cmdlets and command-line passwords are not used at all.
  $source = if ([IO.File]::Exists($Script)) { [IO.File]::ReadAllText($Script) } else { 'MISSING Write-Host' }
  Check 'static-no-content-cmdlets' (-not ($source -match '(?i)\b(Set-Content|Add-Content|Out-File|Start-Transcript|Write-Host)\b'))
  Check 'static-no-password-argument' (-not ($source -match '(?i)--password' -or $source -cmatch '[''"]-p[''"]|\s-p\$'))
  Check 'static-child-env-only' ($source -match 'EnvironmentVariables\[.MYSQL_PWD.\]' -and -not ($source -match '\$env:MYSQL_PWD\s*='))

  # The PowerShell 7 refusal can only run where pwsh exists (2b); this static guard keeps the edition check, and its place
  # before any logging-policy / secret read, from being dropped on machines without pwsh.
  Check 'static-edition-check-first' ($source -match "(?s)PSEdition -ne 'Desktop'\) \{ Stop-Refused 'EDITION_NOT_DESKTOP' \}.{0,200}Test-LoggingPolicy\)")

  # 1. check passes on a consistent fixture.
  $r = Invoke-Rotate 'check'
  Check 'check-ok' ($r.code -eq 0 -and (Get-Status $r) -eq 'CHECK_OK' -and (Get-CheckValue $r 'DB_S_ACCOUNT_ROWS') -eq 1 -and (Get-CheckValue $r 'DB_PASS_FORMAT') -eq 'PLAIN_MATCH' -and (Get-CheckValue $r 'CHAR_CONF_PASS_MATCH') -and (Get-CheckValue $r 'MAP_CONF_PASS_MATCH') -and (Get-CheckValue $r 'SECRETS_USER_OK') -and (Get-CheckValue $r 'CHAR_CONF_USER_MATCH') -and (Get-CheckValue $r 'MAP_CONF_USER_MATCH'))

  # 2. logging policy = 1 blocks every action before anything is read.
  foreach ($p in @(@('Transcription', 'EnableTranscripting'), @('ModuleLogging', 'EnableModuleLogging'))) {
    New-Item -Path "$policyKey\$($p[0])" -Force | Out-Null
    New-ItemProperty -Path "$policyKey\$($p[0])" -Name $p[1] -Value 1 -PropertyType DWord -Force | Out-Null
    $r = Invoke-Rotate 'rotate'
    Check "policy-$($p[0])-blocks" ($r.code -ne 0 -and (Get-Status $r) -eq 'POLICY_BLOCKED' -and (Test-SameSnapshot $original (Get-Snapshot)) -and (Get-DbMatches $old) -eq 1)
    Remove-Item -Path $policyKey -Recurse -Force
  }

  # 2b. the default policy keys are always checked (an extra root only adds); PowerShell 7 is refused.
  $r = Invoke-Rotate 'check'
  $roots = if ($r.json -and $r.json.PSObject.Properties['policy_roots']) { @($r.json.policy_roots) } else { @() }
  Check 'policy-default-roots-always-checked' ($roots -contains 'HKLM:\SOFTWARE\Policies\Microsoft\Windows\PowerShell' -and $roots -contains 'HKCU:\SOFTWARE\Policies\Microsoft\Windows\PowerShell' -and $roots -contains 'HKLM:\SOFTWARE\Policies\Microsoft\PowerShellCore' -and $roots -contains 'HKCU:\SOFTWARE\Policies\Microsoft\PowerShellCore' -and $roots -contains $policyKey)
  $pwsh = Get-Command pwsh.exe -ErrorAction SilentlyContinue
  if ($pwsh) {
    $r = Invoke-Rotate 'rotate' @() $pwsh.Source
    Check 'pwsh-refused' ($r.code -eq 2 -and (Get-Status $r) -eq 'EDITION_NOT_DESKTOP' -and (Test-SameSnapshot $original (Get-Snapshot)))
  } else { [Console]::Out.WriteLine('SKIP pwsh-refused (pwsh not installed)') }

  # 2c. a stale temp file left by a hard-killed run is reported and removed.
  [IO.File]::WriteAllText($charConf + '.i46.pending', 'stale', $utf8)
  $r = Invoke-Rotate 'check'
  Check 'stale-pending-removed' ($r.code -eq 0 -and (Get-CheckValue $r 'STALE_PENDING_REMOVED') -eq 1 -and -not [IO.File]::Exists($charConf + '.i46.pending'))

  # 3. rotate needs a backup first.
  $r = Invoke-Rotate 'rotate'
  Check 'rotate-requires-backup' ($r.code -ne 0 -and (Get-Status $r) -eq 'BACKUP_REQUIRED' -and (Test-SameSnapshot $original (Get-Snapshot)) -and (Get-DbMatches $old) -eq 1)

  # 4. backup: byte copies, login row dump, restricted ACL and owner, never overwritten, never into an existing folder.
  [void][IO.Directory]::CreateDirectory($backupRoot)
  $r = Invoke-Rotate 'backup'
  Check 'backup-refuses-existing-empty-root' ($r.code -eq 2 -and (Get-Status $r) -eq 'BACKUP_EXISTS')
  [IO.Directory]::Delete($backupRoot)
  $r = Invoke-Rotate 'backup'
  $prev = [IO.Path]::Combine($backupRoot, 'prev\.local\ro-stack')
  $bChar = [IO.Path]::Combine($prev, 'rathena\conf\import\char_conf.txt'); $bMap = [IO.Path]::Combine($prev, 'rathena\conf\import\map_conf.txt')
  $bSecrets = [IO.Path]::Combine($prev, 'secrets.json'); $bDump = [IO.Path]::Combine($backupRoot, 'prev\login-account.sql')
  $aclOk = $false
  if ([IO.Directory]::Exists($backupRoot)) {
    $acl = Get-Acl -LiteralPath $backupRoot
    $sids = @($acl.Access | ForEach-Object { $_.IdentityReference.Translate([Security.Principal.SecurityIdentifier]).Value } | Sort-Object -Unique)
    $aclOk = $acl.AreAccessRulesProtected -and ($sids -join ',') -eq 'S-1-5-18,S-1-5-32-544' -and $acl.GetOwner([Security.Principal.SecurityIdentifier]).Value -eq 'S-1-5-32-544'
  }
  Check 'backup-ok' ($r.code -eq 0 -and (Get-Status $r) -eq 'BACKUP_OK' -and [IO.File]::Exists($bChar) -and (Get-Hash $bChar) -eq $original.char -and (Get-Hash $bMap) -eq $original.map -and (Get-Hash $bSecrets) -eq $original.secrets -and [IO.File]::Exists([IO.Path]::Combine($prev, 'state.json')))
  Check 'backup-dump-one-row' ([IO.File]::Exists($bDump) -and @([IO.File]::ReadAllLines($bDump) | Where-Object { $_ -like 'INSERT INTO*' }).Count -eq 1 -and (Get-CheckValue $r 'DUMP_ROWS') -eq 1)
  Check 'backup-acl-admins-system-only' ($aclOk -and (Get-CheckValue $r 'BACKUP_OWNER_OK') -eq $true)
  $r = Invoke-Rotate 'backup'
  Check 'backup-never-overwrites' ($r.code -ne 0 -and (Get-Status $r) -eq 'BACKUP_EXISTS' -and (Get-Hash $bChar) -eq $original.char)

  # 5. DB drift: check fails, rotate refuses and changes nothing.
  [void](Invoke-RootSql "UPDATE $schema.login SET user_pass='drifted-value' WHERE account_id=1;")
  $r = Invoke-Rotate 'check'
  Check 'check-detects-db-drift' ($r.code -ne 0 -and (Get-CheckValue $r 'DB_PASS_FORMAT') -eq 'MISMATCH')
  $r = Invoke-Rotate 'rotate'
  Check 'rotate-refuses-on-drift' ($r.code -ne 0 -and (Get-Status $r) -eq 'CHECK_FAILED' -and (Test-SameSnapshot $original (Get-Snapshot)) -and [int](Invoke-RootSql "SELECT COUNT(*) FROM $schema.login WHERE account_id=1 AND user_pass='drifted-value';") -eq 1)
  [void](Invoke-RootSql "UPDATE $schema.login SET user_pass='$old' WHERE account_id=1;")

  # 6. partial failure after DB + char_conf: map_conf is read-only -> everything back to the old value.
  [IO.File]::SetAttributes($mapConf, [IO.FileAttributes]::ReadOnly)
  $r = Invoke-Rotate 'rotate'
  [IO.File]::SetAttributes($mapConf, [IO.FileAttributes]::Normal)
  Check 'partial-map-restored' ($r.code -eq 3 -and (Get-Status $r) -eq 'ROTATE_FAILED_RESTORED' -and (Test-SameSnapshot $original (Get-Snapshot)) -and (Get-DbMatches $old) -eq 1 -and (Test-NoPending))

  # 7. partial failure at the last step: secrets.json held open without write/delete sharing.
  $lock = [IO.File]::Open($secrets, [IO.FileMode]::Open, [IO.FileAccess]::Read, [IO.FileShare]::Read)
  try { $r = Invoke-Rotate 'rotate' } finally { $lock.Dispose() }
  Check 'partial-secrets-restored' ($r.code -eq 3 -and (Get-Status $r) -eq 'ROTATE_FAILED_RESTORED' -and (Test-SameSnapshot $original (Get-Snapshot)) -and (Get-DbMatches $old) -eq 1 -and (Test-NoPending))

  # 7b. every write reports success but the DB stores something else (trigger): only the post-write verify can tell.
  [void](Invoke-RootSql "CREATE TRIGGER $schema.i46_skew BEFORE UPDATE ON $schema.login FOR EACH ROW SET NEW.user_pass=IF(NEW.account_id=1 AND NEW.user_pass<>'$old', CONCAT(NEW.user_pass,'x'), NEW.user_pass)")
  try { $r = Invoke-Rotate 'rotate' } finally { [void](Invoke-RootSql "DROP TRIGGER IF EXISTS $schema.i46_skew;") }
  Check 'verify-catches-db-skew' ($r.code -eq 3 -and (Get-Status $r) -eq 'ROTATE_FAILED_RESTORED' -and (Get-CheckValue $r 'FAILED_STEP') -eq 'verify' -and (Test-SameSnapshot $original (Get-Snapshot)) -and (Get-DbMatches $old) -eq 1 -and (Test-NoPending))

  # 7c. a DB step that hangs (trigger sleeps on the rotate UPDATE only): the step limit cuts it and everything is restored.
  [void](Invoke-RootSql "CREATE TRIGGER $schema.i46_hang BEFORE UPDATE ON $schema.login FOR EACH ROW SET @i46=IF(NEW.account_id=1 AND NEW.user_pass<>'$old', SLEEP(30), 0)")
  try {
    $r = Invoke-Rotate 'rotate' @('-StepTimeoutSeconds', '3')
    Check 'db-step-timeout-restores' ($r.code -eq 3 -and (Get-Status $r) -eq 'ROTATE_FAILED_RESTORED' -and (Get-CheckValue $r 'FAILED_STEP') -eq 'db' -and (Get-CheckValue $r 'FAILED_ERROR') -eq 'DB_STEP_TIMEOUT' -and $r.seconds -lt 20 -and (Test-SameSnapshot $original (Get-Snapshot)) -and (Get-DbMatches $old) -eq 1 -and (Test-NoPending))
    # 7d. the overall deadline is shorter than the step limit: it cuts the same step and the run still restores.
    $r = Invoke-Rotate 'rotate' @('-StepTimeoutSeconds', '25', '-DeadlineSeconds', '5')
    Check 'deadline-restores' ($r.code -eq 3 -and (Get-Status $r) -eq 'ROTATE_FAILED_RESTORED' -and (Get-CheckValue $r 'FAILED_ERROR') -eq 'DEADLINE_EXCEEDED' -and $r.seconds -lt 20 -and (Test-SameSnapshot $original (Get-Snapshot)) -and (Get-DbMatches $old) -eq 1 -and (Test-NoPending))
  } finally { [void](Invoke-RootSql "DROP TRIGGER IF EXISTS $schema.i46_hang;") }

  # 7d2. the account's row is locked by someone else: the server's own lock-wait/statement limit must end the waiting UPDATE
  # (killing only the client leaves it queued in the server, where it could commit late once the lock is released).
  $bpsi = New-Object Diagnostics.ProcessStartInfo
  $bpsi.FileName = $client
  $bpsi.Arguments = "--ssl=OFF --protocol=tcp -h 127.0.0.1 -P $DbPort -u root -N --batch"
  $bpsi.UseShellExecute = $false; $bpsi.CreateNoWindow = $true
  $bpsi.RedirectStandardInput = $true; $bpsi.RedirectStandardOutput = $true; $bpsi.RedirectStandardError = $true
  $bpsi.EnvironmentVariables['MYSQL_PWD'] = $rootPw
  $blocker = [Diagnostics.Process]::Start($bpsi)
  try {
    [void]$blocker.StandardOutput.ReadToEndAsync(); [void]$blocker.StandardError.ReadToEndAsync()
    $blocker.StandardInput.Write("START TRANSACTION; SELECT 1 FROM $schema.login WHERE account_id=1 FOR UPDATE; DO SLEEP(120);")
    $blocker.StandardInput.Close()
    $lockWait = [Diagnostics.Stopwatch]::StartNew()
    while ([int](Invoke-RootSql "SELECT COUNT(*) FROM information_schema.INNODB_TRX WHERE trx_rows_locked>0;") -eq 0 -and $lockWait.Elapsed.TotalSeconds -lt 15) { [Threading.Thread]::Sleep(50) }
    Check 'row-lock-blocker-ready' ([int](Invoke-RootSql "SELECT COUNT(*) FROM information_schema.INNODB_TRX WHERE trx_rows_locked>0;") -ge 1)
    $r = Invoke-Rotate 'rotate' @('-StepTimeoutSeconds', '3')
    $stale = [int](Invoke-RootSql "SELECT COUNT(*) FROM information_schema.PROCESSLIST WHERE USER='$dbUser';")
    Check 'db-lock-wait-cut-on-server' ($r.code -ne 0 -and (Get-CheckValue $r 'FAILED_STEP') -eq 'db' -and (Get-CheckValue $r 'FAILED_ERROR') -eq 'DB_STEP_TIMEOUT' -and $r.seconds -lt 20 -and (Test-SameSnapshot $original (Get-Snapshot)) -and (Test-NoPending))
    Check 'no-statement-left-queued-on-server' ($stale -eq 0)
  } finally {
    if (-not $blocker.HasExited) { $blocker.Kill(); [void]$blocker.WaitForExit(10000) }
    $blocker.Dispose()
  }
  $lockWait = [Diagnostics.Stopwatch]::StartNew()
  while ([int](Invoke-RootSql "SELECT COUNT(*) FROM information_schema.PROCESSLIST WHERE USER='$dbUser' OR (COMMAND='Query' AND INFO LIKE '%SLEEP(120)%' AND ID<>CONNECTION_ID());") -gt 0 -and $lockWait.Elapsed.TotalSeconds -lt 15) { [Threading.Thread]::Sleep(50) }
  Check 'db-restored-after-lock-test' ((Get-DbMatches $old) -eq 1 -and (Test-SameSnapshot $original (Get-Snapshot)))

  # 7e. rotate/restore refuse while this runtime's char or map runs (they would keep the old value in memory).
  $p = Start-Fake $fakeChar
  try { $r = Invoke-Rotate 'rotate' } finally { Stop-Fake $p }
  Check 'rotate-refuses-running-char' ($r.code -eq 2 -and (Get-Status $r) -eq 'SERVER_RUNNING' -and (Get-CheckValue $r 'CHAR_SERVER_STOPPED') -eq $false -and (Test-SameSnapshot $original (Get-Snapshot)) -and (Get-DbMatches $old) -eq 1)
  $p = Start-Fake $fakeMap
  try { $r = Invoke-Rotate 'restore' } finally { Stop-Fake $p }
  Check 'restore-refuses-running-map' ($r.code -eq 2 -and (Get-Status $r) -eq 'SERVER_RUNNING' -and (Get-CheckValue $r 'MAP_SERVER_STOPPED') -eq $false -and (Test-SameSnapshot $original (Get-Snapshot)))

  # 8. rotate: four places = one new 22-hex value, other bytes untouched, decoy row untouched.
  # A char-server.exe of another runtime runs the whole time: the guard is path-scoped, so it does not block.
  $charSddl = (Get-Acl -LiteralPath $charConf).Sddl
  $p = Start-Fake $otherChar
  try { $r = Invoke-Rotate 'rotate' } finally { Stop-Fake $p }
  $new = Get-ConfPass $charConf
  $knownValues.Add($new)
  $sameBytes = ($new -match '^[0-9a-f]{22}$') -and ($new -ne $old) -and ([IO.File]::ReadAllText($charConf).Replace($new, $old) -ceq $charText) -and ([IO.File]::ReadAllText($mapConf).Replace($new, $old) -ceq $mapText) -and ([IO.File]::ReadAllText($secrets).Replace($new, $old) -ceq $secretsText)
  Check 'rotate-ok' ($r.code -eq 0 -and (Get-Status $r) -eq 'ROTATE_OK' -and $new -match '^[0-9a-f]{22}$' -and $new -ne $old -and (Get-ConfPass $mapConf) -eq $new -and (Get-DbMatches $new) -eq 1 -and (Test-NoPending))
  Check 'rotate-keeps-other-bytes' $sameBytes
  Check 'rotate-keeps-target-acl' (($new -ne $old) -and (Get-Acl -LiteralPath $charConf).Sddl -eq $charSddl -and (Get-CheckValue $r 'CHAR_SERVER_STOPPED') -eq $true -and (Get-CheckValue $r 'MAP_SERVER_STOPPED') -eq $true)
  Check 'rotate-db-only-s-account' (($new -match '^[0-9a-f]{22}$') -and ($new -ne $old) -and [int](Invoke-RootSql "SELECT COUNT(*) FROM $schema.login WHERE account_id=2000001 AND user_pass='$old';") -eq 1)
  $r = Invoke-Rotate 'check'
  Check 'check-after-rotate' ($r.code -eq 0 -and (Get-Status $r) -eq 'CHECK_OK' -and (Get-CheckValue $r 'OLD_VALUE_RETIRED') -eq $true)

  # 9. a second rotate would orphan the backup: refused.
  $r = Invoke-Rotate 'rotate'
  Check 'rotate-refuses-stale-backup' ($r.code -ne 0 -and (Get-Status $r) -eq 'BACKUP_NOT_CURRENT' -and (Get-ConfPass $charConf) -eq $new -and (Get-DbMatches $new) -eq 1)

  # 9b. restore while the DB refuses the old value: the three files still go back, the DB failure is reported on its own.
  [void](Invoke-RootSql "DELIMITER //`nCREATE TRIGGER $schema.i46_refuse BEFORE UPDATE ON $schema.login FOR EACH ROW BEGIN IF NEW.account_id=1 AND NEW.user_pass='$old' THEN SIGNAL SQLSTATE '45000' SET MESSAGE_TEXT='i46 test refuses'; END IF; END//`nDELIMITER ;")
  try { $r = Invoke-Rotate 'restore' } finally { [void](Invoke-RootSql "DROP TRIGGER IF EXISTS $schema.i46_refuse;") }
  Check 'restore-db-fails-files-still-restored' ($r.code -eq 4 -and (Get-Status $r) -eq 'RESTORE_FAILED' -and (Get-CheckValue $r 'RESTORE_DB_ERROR') -and (Get-CheckValue $r 'RESTORE_CHAR_CONF_EQUALS_BACKUP') -eq $true -and (Get-CheckValue $r 'RESTORE_MAP_CONF_EQUALS_BACKUP') -eq $true -and (Get-CheckValue $r 'RESTORE_SECRETS_EQUALS_BACKUP') -eq $true -and (Test-SameSnapshot $original (Get-Snapshot)) -and (Get-DbMatches $new) -eq 1)

  # 10. restore: byte-identical files, DB back to old.
  $r = Invoke-Rotate 'restore'
  Check 'restore-ok' ($r.code -eq 0 -and (Get-Status $r) -eq 'RESTORE_OK' -and (Test-SameSnapshot $original (Get-Snapshot)) -and (Get-DbMatches $old) -eq 1 -and (Test-NoPending))
  $r = Invoke-Rotate 'check'
  Check 'check-after-restore' ($r.code -eq 0 -and (Get-Status $r) -eq 'CHECK_OK' -and (Get-CheckValue $r 'OLD_VALUE_RETIRED') -eq $false)

  # 10b. the temp file is created with the target's own ACL, not the folder's. File.Replace keeps the target's ACL in the end, so
  # only the temp file itself shows it: char_conf gets a distinct ACL (protected, this account only) and a 24 MB filler so the
  # write window is long enough, and a watcher thread reads the temp file's ACL while rotate and restore write it.
  $me = [Security.Principal.WindowsIdentity]::GetCurrent().User
  [IO.File]::AppendAllText($charConf, ('pad ' + ('x' * 1000000) + "`r`n") * 24, $utf8)
  $onlyMe = New-Object Security.AccessControl.FileSecurity
  $onlyMe.SetAccessRuleProtection($true, $false)
  $onlyMe.AddAccessRule((New-Object Security.AccessControl.FileSystemAccessRule($me, 'FullControl', 'Allow')))
  [IO.File]::SetAccessControl($charConf, $onlyMe)
  $padded = Get-Snapshot
  $firstBackupRoot = $backupRoot
  $backupRoot = $firstBackupRoot + '-acl'
  $watcher = New-Object I46AclWatcher($charConf + '.i46.pending')
  try {
    $r = Invoke-Rotate 'backup'
    Check 'acl-scenario-backup' ($r.code -eq 0 -and (Get-Status $r) -eq 'BACKUP_OK')
    $watcher.Start()
    $r = Invoke-Rotate 'rotate'
    $new2 = Get-ConfPass $charConf
    $knownValues.Add($new2)
    Check 'rotate-padded-ok' ($r.code -eq 0 -and (Get-Status $r) -eq 'ROTATE_OK' -and $new2 -match '^[0-9a-f]{22}$' -and $new2 -ne $old)
    $r = Invoke-Rotate 'restore'
    Check 'acl-scenario-restore-ok' ($r.code -eq 0 -and (Get-Status $r) -eq 'RESTORE_OK' -and (Test-SameSnapshot $padded (Get-Snapshot)) -and (Get-DbMatches $old) -eq 1 -and (Test-NoPending))
  } finally { $watcher.Stop(); $backupRoot = $firstBackupRoot }
  $aclSeen = @($watcher.Snapshot())
  [Console]::Out.WriteLine("ACLWATCH samples=$($aclSeen.Count) distinct=$(@($aclSeen | Select-Object -Unique).Count)")
  Check 'temp-file-has-target-acl' ($aclSeen.Count -gt 0 -and @($aclSeen | Where-Object { $_ -ne "True:$($me.Value)" }).Count -eq 0)

  # 11. leak scan: stdout, stderr, receipts and every file outside the backup and the fake runtime files.
  $scanFiles = @(Get-ChildItem -LiteralPath $root -Recurse -File | Where-Object { $_.Extension -ne '.exe' -and
      -not $_.FullName.StartsWith($backupRoot, [StringComparison]::OrdinalIgnoreCase) -and
      @($charConf, $mapConf, $secrets) -notcontains $_.FullName })
  $texts = New-Object System.Collections.Generic.List[string]
  foreach ($o in $outputs) { $texts.Add([string]$o) }
  foreach ($f in $scanFiles) { $texts.Add([IO.File]::ReadAllText($f.FullName)) }
  $hits = 0; $tokens = 0
  foreach ($t in $texts) {
    foreach ($v in $knownValues) { if ($v) { $hits += ([regex]::Matches($t, [regex]::Escape($v))).Count } }
    $tokens += ([regex]::Matches($t, '(?<![0-9A-Fa-f])[0-9a-f]{22}(?![0-9A-Fa-f])')).Count
  }
  $receiptCount = @(Get-ChildItem -LiteralPath $receipts -File -Filter '*.json').Count
  [Console]::Out.WriteLine("SCAN texts=$($texts.Count) files=$($scanFiles.Count) receipts=$receiptCount value_hits=$hits hex22_tokens=$tokens")
  Check 'receipts-written' ($receiptCount -ge 10)
  Check 'leak-scan-zero' ($knownValues.Count -eq 4 -and $knownValues[2] -match '^[0-9a-f]{22}$' -and $knownValues[2] -ne $knownValues[0] -and $hits -eq 0 -and $tokens -eq 0)
} catch {
  $failures.Add('EXCEPTION ' + ($_.Exception.Message -replace '[0-9a-f]{22}', '<hex22>'))
} finally {
  foreach ($p in $fakes) { try { Stop-Fake $p } catch {} }
  try { if (Test-Path $policyKey) { Remove-Item -Path $policyKey -Recurse -Force } } catch {}
  try { [void](Invoke-RootSql "DROP DATABASE IF EXISTS $schema; DROP USER IF EXISTS '$dbUser'@'127.0.0.1';") } catch { $failures.Add('cleanup-db') }
  try { if ([IO.Directory]::Exists($root)) { [IO.Directory]::Delete($root, $true) } } catch { $failures.Add('cleanup-files') }
  $left = Invoke-RootSql "SELECT (SELECT COUNT(*) FROM information_schema.SCHEMATA WHERE SCHEMA_NAME='$schema') + (SELECT COUNT(*) FROM mysql.user WHERE User='$dbUser');"
  [Console]::Out.WriteLine("CLEANUP schema+user remaining=$left")
}
[Console]::Out.WriteLine("PASS $($cases.Count): $($cases -join ', ')")
if ($failures.Count -gt 0) { [Console]::Out.WriteLine("FAIL $($failures.Count): $($failures -join ', ')"); exit 1 }
[Console]::Out.WriteLine('OK')
