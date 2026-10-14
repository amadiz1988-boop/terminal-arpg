# Windows PowerShell 5.1. Live backup/restore round trip against a throwaway local MariaDB (127.0.0.1:33991).
# Never touches port 3307 or any production path. Skips (exit 0) when MariaDB is not installed.
[CmdletBinding()]
param(
  [string]$MariaDbBin = 'C:\Program Files\MariaDB 12.3\bin',
  [string]$Root = ([IO.Path]::Combine([IO.Path]::GetTempPath(), 'g8l109-live-' + [guid]::NewGuid().ToString('N'))),
  [int]$Port = 33991
)
$ErrorActionPreference = 'Stop'
Set-StrictMode -Version Latest
$utf8 = New-Object System.Text.UTF8Encoding($false)
$exes = @{}
foreach ($name in 'mysql_install_db', 'mariadbd', 'mariadb', 'mariadb-dump', 'mysqladmin') {
  $exes[$name] = [IO.Path]::Combine($MariaDbBin, $name + '.exe')
}
foreach ($exe in $exes.Values) {
  if (-not [IO.File]::Exists($exe)) { [Console]::Error.WriteLine('SKIP MariaDB binaries not found'); exit 0 }
}
if ($Port -eq 3307) { throw 'refusing production port' }
$backup = [IO.Path]::GetFullPath([IO.Path]::Combine($PSScriptRoot, '..', 'backup-tables.ps1'))
$restore = [IO.Path]::GetFullPath([IO.Path]::Combine($PSScriptRoot, '..', 'restore-tables.ps1'))
$inspect = [IO.Path]::GetFullPath([IO.Path]::Combine($PSScriptRoot, '..', 'inspect-tables.ps1'))
$data = [IO.Path]::Combine($Root, 'data'); $out = [IO.Path]::Combine($Root, 'out')
$rootCnf = [IO.Path]::Combine($Root, 'root.cnf'); $secretFile = [IO.Path]::Combine($Root, 'secret.json')
$rootPw = [guid]::NewGuid().ToString('N'); $userPw = [guid]::NewGuid().ToString('N')
$bs = [string][char]92
$server = $null
$checks = 0
$rootCreated = $false

function Assert-That([bool]$Condition, [string]$Message) {
  if (-not $Condition) { throw "FAIL: $Message" }
  $script:checks++
}
function Invoke-Sql([string]$Sql) {
  $text = & $exes['mariadb'] "--defaults-file=$rootCnf" --batch --skip-column-names --default-character-set=utf8mb4 -e $Sql
  if ($LASTEXITCODE -ne 0) { throw "SQL failed" }
  return ($text -join "`n")
}
function Get-WriteCounters { return Invoke-Sql "SHOW GLOBAL STATUS WHERE Variable_name IN ('Com_insert','Com_update','Com_delete','Com_replace','Com_truncate','Com_create_table','Com_drop_table','Com_alter_table','Com_grant','Com_load')" }
function Get-Checksums { return Invoke-Sql 'CHECKSUM TABLE ragnarok.`char`, ragnarok.inventory, ragnarok.zeny_log' }
function Invoke-Script([string]$Script, [string]$Tail) {
  $ErrorActionPreference = 'Continue'
  $command = "& '$Script' $Tail; exit `$LASTEXITCODE"
  $lines = & powershell.exe -NoProfile -NonInteractive -ExecutionPolicy Bypass -Command $command 2>$null
  return [pscustomobject]@{ code = $LASTEXITCODE; json = ($lines | Select-Object -Last 1 | ConvertFrom-Json) }
}

try {
  if ([IO.Directory]::Exists($Root)) { throw "test root exists, remove it first: $Root" }
  New-Item -ItemType Directory -Path $Root, $out | Out-Null
  $rootCreated = $true
  [IO.File]::WriteAllText($rootCnf, "[client]`nuser=root`npassword=$rootPw`nhost=127.0.0.1`nport=$Port`nprotocol=tcp`n", $utf8)
  & $exes['mysql_install_db'] "--datadir=$data" "--password=$rootPw" | Out-Null
  if ($LASTEXITCODE -ne 0) { throw 'mysql_install_db failed' }
  $server = Start-Process -FilePath $exes['mariadbd'] -WindowStyle Hidden -PassThru -ArgumentList @(
    '--no-defaults', "--datadir=$data", "--port=$Port", '--bind-address=127.0.0.1', '--skip-name-resolve',
    '--character-set-server=utf8mb4', "--log-error=$([IO.Path]::Combine($Root, 'server.err'))")
  $ready = $false
  for ($i = 0; $i -lt 60 -and -not $ready; $i++) {
    Start-Sleep -Milliseconds 500
    if ($server.HasExited) { throw 'test mariadbd exited early' }
    try { [void](Invoke-Sql 'SELECT 1'); $ready = $true } catch {}
  }
  Assert-That $ready 'throwaway server accepts connections'

  [void](Invoke-Sql @"
CREATE DATABASE ragnarok CHARACTER SET utf8mb4;
CREATE USER 'g109_test'@'127.0.0.1' IDENTIFIED BY '$userPw';
GRANT ALL ON ragnarok.* TO 'g109_test'@'127.0.0.1';
CREATE TABLE ragnarok.``char`` (id INT PRIMARY KEY, name VARCHAR(40), blobcol BLOB) ENGINE=MyISAM DEFAULT CHARSET=utf8mb4;
CREATE TABLE ragnarok.inventory (id INT PRIMARY KEY, char_id INT, amount INT, label VARCHAR(20) CHARACTER SET latin1, note VARCHAR(20) CHARACTER SET utf8mb3) ENGINE=MyISAM;
CREATE TABLE ragnarok.zeny_log (id INT PRIMARY KEY, zeny BIGINT) ENGINE=InnoDB;
CREATE TABLE ragnarok.unlisted (id INT PRIMARY KEY, note VARCHAR(20)) ENGINE=MyISAM;
CREATE TABLE ragnarok.victim (id INT) ENGINE=MyISAM;
INSERT INTO ragnarok.``char`` VALUES (1,'Alice',0x00FF10),(2,'角色 ''quote''',NULL),(3,'x$bs$bs' ,0x41);
-- Non-ASCII values as hex so PowerShell 5.1's ANSI file decoding cannot alter them.
INSERT INTO ragnarok.inventory VALUES (1,1,10,CONVERT(0x636166c3a920c3bcc39f USING utf8mb4),CONVERT(0xe8a792e889b2 USING utf8mb4)),(2,1,20,NULL,'x'),(3,2,30,CONVERT(0xc3a0 USING utf8mb4),CONVERT(0xe789a9e5938120277127 USING utf8mb4));
INSERT INTO ragnarok.zeny_log VALUES (1,1000),(2,2000);
INSERT INTO ragnarok.unlisted VALUES (1,'original');
"@)
  $secret = @{ databasePassword = $userPw; databaseHost = '127.0.0.1'; databasePort = "$Port"; databaseUser = 'g109_test'; databaseName = 'ragnarok' }
  [IO.File]::WriteAllText($secretFile, ($secret | ConvertTo-Json), $utf8)
  $before = Get-Checksums

  # Backup through the real connection path (override switch + test secret file).
  $common = "-AllowTargetOverride -SecretFilePath '$secretFile' -TimeoutSeconds 120"
  $b = Invoke-Script $backup "-Tables @('char','inventory','zeny_log') -OutputDirectory '$out' -MysqldumpPath '$($exes['mariadb-dump'])' $common"
  Assert-That ($b.code -eq 0 -and $b.json.status -eq 'SUCCESS') 'live backup succeeds'
  Assert-That ($b.json.target -eq "127.0.0.1:$Port/ragnarok") 'summary names resolved target'
  Assert-That (($b.json.tables -join ',') -eq 'char,inventory,zeny_log') 'JSON lists tables'
  $dump = $b.json.dump.path
  Assert-That ((Get-Item $dump).Length -eq $b.json.dump.bytes) 'dump bytes match JSON'
  Assert-That ((Get-FileHash $dump -Algorithm SHA256).Hash.ToLowerInvariant() -eq $b.json.dump.sha256) 'dump sha256 matches JSON'
  $text = [IO.File]::ReadAllText($dump, $utf8)
  Assert-That (-not $text.Contains('unlisted')) 'unlisted table is not dumped'
  Assert-That (-not $text.Contains($userPw)) 'dump holds no password'
  Assert-That (@(Get-ChildItem -Recurse -Filter *.cnf -Path $out).Count -eq 0) 'no credential file left'
  Assert-That (@(Get-ChildItem -Recurse -Directory -Path $Root -Filter 'db-*').Count -eq 0) 'no credential directory left'

  # Target safety: the secret file path is only honoured together with the override switch.
  $env:RO_DB_HOST = '10.255.255.1'
  try {
    $bad = Invoke-Script $backup "-Tables @('char') -OutputDirectory '$out' -SecretFilePath '$secretFile'"
    Assert-That ($bad.code -ne 0 -and $bad.json.error -eq 'INVALID_INPUT') 'secret file without override switch is refused'
  } finally { Remove-Item Env:RO_DB_HOST }

  # Mutate, then restore exactly the listed tables.
  [void](Invoke-Sql @'
DELETE FROM ragnarok.`char` WHERE id=2; UPDATE ragnarok.`char` SET name='mutated';
DROP TABLE ragnarok.inventory; UPDATE ragnarok.zeny_log SET zeny=0;
UPDATE ragnarok.unlisted SET note='changed after backup';
'@)
  $sha = $b.json.dump.sha256
  $rm = Invoke-Script $restore "-Tables @('char','inventory','zeny_log') -DumpPath '$dump' -ConfirmWritersStopped $common"
  Assert-That ($rm.code -ne 0 -and $rm.json.error -eq 'INVALID_INPUT') 'restore requires ExpectedSha256'
  $r0 = Invoke-Script $restore "-Tables @('char','inventory','zeny_log') -DumpPath '$dump' -ExpectedSha256 '$sha' $common"
  Assert-That ($r0.code -ne 0 -and $r0.json.error -eq 'WRITERS_NOT_CONFIRMED') 'restore refuses without writers-stopped confirmation'
  $r1 = Invoke-Script $restore "-Tables @('char','inventory') -DumpPath '$dump' -ExpectedSha256 '$sha' -ConfirmWritersStopped $common"
  Assert-That ($r1.code -ne 0 -and $r1.json.error -eq 'DUMP_MISMATCH') 'restore refuses a dump that holds unlisted tables'
  # A tampered dump with a matching hash is still refused by the statement allow-list, and nothing runs.
  $tampered = [IO.Path]::Combine($out, 'tampered.sql')
  [IO.File]::WriteAllText($tampered, $text + "GRANT ALL ON *.* TO 'g109_evil'@'%';`n", $utf8)
  $tamperedSha = (Get-FileHash $tampered -Algorithm SHA256).Hash.ToLowerInvariant()
  $rt = Invoke-Script $restore "-Tables @('char','inventory','zeny_log') -DumpPath '$tampered' -ExpectedSha256 '$tamperedSha' -ConfirmWritersStopped $common"
  Assert-That ($rt.code -ne 0 -and $rt.json.error -eq 'DUMP_MISMATCH') 'restore refuses a tampered dump even with a matching hash'
  Assert-That ((Invoke-Sql "SELECT COUNT(*) FROM mysql.user WHERE User='g109_evil'") -eq '0') 'tampered statement did not run'
  # Round-5 H-1 payload: a SET sql_mode (NO_BACKSLASH_ESCAPES) would let the quoted tail below run as a statement.
  $h1 = [IO.Path]::Combine($out, 'payload-h1-sql-mode.sql')
  $h1Text = $text.Replace("UNLOCK TABLES;`n", "UNLOCK TABLES;`nSET sql_mode = 1048576;`nINSERT INTO ``char`` VALUES (1,'x$bs'); CREATE TABLE proof_marker(z int); -- ');`n")
  Assert-That ($h1Text -ne $text) 'H-1 payload was injected'
  [IO.File]::WriteAllText($h1, $h1Text, $utf8)
  $h1Sha = (Get-FileHash $h1 -Algorithm SHA256).Hash.ToLowerInvariant()
  $rh = Invoke-Script $restore "-Tables @('char','inventory','zeny_log') -DumpPath '$h1' -ExpectedSha256 '$h1Sha' -ConfirmWritersStopped $common"
  Assert-That ($rh.code -ne 0 -and $rh.json.error -eq 'DUMP_MISMATCH') 'restore refuses the sql_mode H-1 payload with a matching hash'
  Assert-That ((Invoke-Sql "SELECT COUNT(*) FROM information_schema.tables WHERE table_schema='ragnarok' AND table_name='proof_marker'") -eq '0') 'proof_marker table does not exist after the H-1 payload'
  if ([IO.File]::Exists([IO.Path]::Combine($out, 'RESTORE_FAILED.json'))) { Remove-Item -LiteralPath ([IO.Path]::Combine($out, 'RESTORE_FAILED.json')) }
  # Round-3 review payloads: a statement hidden in a table body / closing line must never reach the server.
  $victimCount = "SELECT COUNT(*) FROM information_schema.tables WHERE table_schema='ragnarok' AND table_name='victim'"
  $bodyPayload = "  ``a'`` int) ENGINE=MyISAM; DROP TABLE ragnarok.victim; -- '``"
  foreach ($name in 'identifier-quote', 'closing-select') {
    $lines = $text -split "`n"
    $bad = [IO.Path]::Combine($out, "payload-$name.sql")
    if ($name -eq 'identifier-quote') {
      $index = [array]::IndexOf($lines, 'CREATE TABLE `char` (')
      $mutated = @($lines[0..$index]) + @($bodyPayload, ') ENGINE=MyISAM;') + @($lines[($index + 1)..($lines.Count - 1)])
    } else {
      $index = [array]::IndexOf($lines, 'CREATE TABLE `char` (')
      $close = $index + 1; while (-not $lines[$close].StartsWith(')')) { $close++ }
      $lines[$close] = ') SELECT sleep(5);'
      $mutated = $lines
    }
    [IO.File]::WriteAllText($bad, ($mutated -join "`n"), $utf8)
    $badSha = (Get-FileHash $bad -Algorithm SHA256).Hash.ToLowerInvariant()
    $rp = Invoke-Script $restore "-Tables @('char','inventory','zeny_log') -DumpPath '$bad' -ExpectedSha256 '$badSha' -ConfirmWritersStopped $common"
    Assert-That ($rp.code -ne 0 -and $rp.json.error -eq 'DUMP_MISMATCH') "restore refuses $name payload with a matching hash"
    Assert-That ((Invoke-Sql $victimCount) -eq '1') "unlisted table survives the $name payload"
    Assert-That ([IO.File]::Exists([IO.Path]::Combine($out, 'RESTORE_FAILED.json'))) 'failed restore leaves RESTORE_FAILED.json'
    Assert-That (-not ([IO.File]::ReadAllText([IO.Path]::Combine($out, 'RESTORE_FAILED.json')).Contains($userPw))) 'failure marker holds no password'
    Remove-Item -LiteralPath ([IO.Path]::Combine($out, 'RESTORE_FAILED.json'))
  }
  Assert-That (@(Get-ChildItem -Recurse -Directory -Path $Root -Filter 'db-*').Count -eq 0) 'no credential directory left after refused payloads'
  $r2 = Invoke-Script $restore "-Tables @('char','inventory','zeny_log') -DumpPath '$dump' -ExpectedSha256 '$('0' * 64)' -ConfirmWritersStopped $common"
  Assert-That ($r2.code -ne 0 -and $r2.json.error -eq 'DUMP_MISMATCH') 'restore refuses a hash mismatch'
  $r = Invoke-Script $restore "-Tables @('char','inventory','zeny_log') -DumpPath '$dump' -ExpectedSha256 '$($b.json.dump.sha256)' -MysqlPath '$($exes['mariadb'])' -ConfirmWritersStopped $common"
  Assert-That ($r.code -eq 0 -and $r.json.status -eq 'RESTORED') 'live restore succeeds'
  Assert-That ((Get-Checksums) -eq $before) 'row checksums equal after restore'
  Assert-That ((Invoke-Sql 'SELECT note FROM ragnarok.unlisted') -eq 'changed after backup') 'unlisted table untouched by restore'
  Assert-That (@(Get-ChildItem -Recurse -Directory -Path $Root -Filter 'db-*').Count -eq 0) 'no credential directory left after restore'

  # Read-only inspect: listed tables plus one missing table; nothing may be written.
  $sumBefore = Get-Checksums; $countersBefore = Get-WriteCounters
  $i = Invoke-Script $inspect "-Tables @('char','inventory','zeny_log','no_such_table') -MysqlPath '$($exes['mariadb'])' $common"
  Assert-That ($i.code -eq 0 -and $i.json.status -eq 'SUCCESS') 'live inspect succeeds'
  Assert-That ($i.json.target -eq "127.0.0.1:$Port/ragnarok") 'inspect names resolved target'
  $byName = @{}; foreach ($t in $i.json.tables) { $byName[$t.name] = $t }
  Assert-That (($i.json.tables | ForEach-Object { $_.name }) -join ',' -eq 'char,inventory,zeny_log,no_such_table') 'inspect keeps requested order'
  Assert-That ($byName['char'].exists -and $byName['char'].engine -eq 'MyISAM' -and $byName['char'].rowCount -eq 3) 'inspect char engine and count'
  Assert-That ($byName['inventory'].rowCount -eq 3 -and $byName['inventory'].columns.Count -eq 5) 'inspect inventory count and columns'
  Assert-That ($byName['zeny_log'].engine -eq 'InnoDB' -and $byName['zeny_log'].rowCount -eq 2) 'inspect InnoDB table'
  Assert-That ($byName['char'].columns[0].name -eq 'id' -and $byName['char'].columns[0].key -eq 'PRI' -and -not $byName['char'].columns[0].nullable) 'inspect column details'
  Assert-That (-not $byName['no_such_table'].exists -and $null -eq $byName['no_such_table'].rowCount -and $byName['no_such_table'].columns.Count -eq 0) 'inspect reports missing table'
  Assert-That ((Get-Checksums) -eq $sumBefore) 'inspect left row checksums unchanged'
  Assert-That ((Get-WriteCounters) -eq $countersBefore) 'inspect issued no write statements'
  $ib = Invoke-Script $inspect "-Tables @('char;DROP') -MysqlPath '$($exes['mariadb'])' $common"
  Assert-That ($ib.code -ne 0 -and $ib.json.error -eq 'INVALID_INPUT') 'inspect rejects invalid identifier'
  Assert-That (@(Get-ChildItem -Recurse -Directory -Path $Root -Filter 'db-*').Count -eq 0) 'no credential directory left after inspect'
  Write-Output "LIVE ROUND TRIP PASS checks=$checks"
} finally {
  try {
    if ($server -and -not $server.HasExited) {
      & $exes['mysqladmin'] "--defaults-file=$rootCnf" shutdown 2>$null | Out-Null
      if (-not $server.WaitForExit(30000)) { $server.Kill(); [void]$server.WaitForExit(10000) }
    }
  } catch {}
  # Throwaway credentials never outlive the run, whatever the exit path.
  foreach ($f in @($secretFile, $rootCnf)) { try { if ([IO.File]::Exists($f)) { [IO.File]::Delete($f) } } catch {} }
  $listening = @(Get-NetTCPConnection -LocalPort $Port -State Listen -ErrorAction SilentlyContinue).Count
  if ($server) { Write-Output ("TEST SERVER pid={0} exited={1} port{2}_listeners={3}" -f $server.Id, $server.HasExited, $Port, $listening) }
  if ($rootCreated -and (-not $server -or $server.HasExited) -and $listening -eq 0 -and [IO.Directory]::Exists($Root)) {
    Remove-Item -LiteralPath $Root -Recurse -Force
  }
}
