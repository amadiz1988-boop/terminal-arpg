# G8L-211 I-46: restart-group's own flow (char-lifecycle.lib.ps1 Invoke-RestartGroupFlow + Invoke-RestartHook, used as
# is) with -HookScript rotate-interserver-hook.ps1 -> rotate-interserver.ps1, on a throwaway schema on a TEST MariaDB
# (never 3307) and fake conf files in a temp tree. Fake char/map are sleepers compiled to the runtime's exact exe paths,
# so rotate's servers-stopped guard sees them. The fake char gate passes only when char_conf passwd = the DB S row
# (what login checks); the fake map gate only when map_conf passwd = char_conf passwd (what char checks).
# Cases: A rotate PASS; B rotate fails -> restored, group back up on the old value; C gate rejects the new value ->
# char_gate_failed restore -> second char attempt; D a DB step hangs -> step limit -> restored, group back up;
# E restore fails -> hook exit 4 -> restart-group never starts char, map and char stay stopped, backup kept, next_step
# STOPPED_HOOK_HOLD_ESCALATE (then a manual restore + start brings the group back);
# F direct hook calls (outputs captured) and while_stopped with the servers still up; G the hook's own hard limit and
# kill-on-close job with a fake rotate that holds the real lock and hangs (limit -> job killed, lock abandoned while
# another handle is open -> the real restore still takes the lock and restores; hook killed -> rotate and its child die).
# Leak scan as test-rotate-interserver.ps1.
# Prints statuses, counts and case names only. Skips (exit 0) without test DB credentials or the restart-group library.
# Usage: powershell -NoProfile -File test-rotate-interserver-hook.ps1 -DbPort 3308 -RootSecretsFile <json with dbRootPassword>
#        [-RestartLib <char-lifecycle.lib.ps1>]   (default: ..\char-lifecycle.lib.ps1, PR #285)
[CmdletBinding()]
param(
  [int]$DbPort = 0,
  [string]$RootSecretsFile = '',
  [string]$MariaDbBin = 'C:\Program Files\MariaDB 12.3\bin',
  [string]$RestartLib = '',
  [string]$Hook = ''
)
$ErrorActionPreference = 'Stop'
if (-not $RestartLib) { $RestartLib = [IO.Path]::GetFullPath([IO.Path]::Combine($PSScriptRoot, '..', 'char-lifecycle.lib.ps1')) }
if (-not $Hook) { $Hook = [IO.Path]::GetFullPath([IO.Path]::Combine($PSScriptRoot, '..', 'rotate-interserver-hook.ps1')) }
if ($DbPort -le 0 -or -not $RootSecretsFile -or -not [IO.File]::Exists($RootSecretsFile)) { [Console]::Out.WriteLine('SKIP no test DB credentials'); exit 0 }
if (-not [IO.File]::Exists($RestartLib)) { [Console]::Out.WriteLine('SKIP restart-group library not found'); exit 0 }
if (@(3307, 6901, 6122, 5122) -contains $DbPort) { throw 'refusing production port' }
$client = [IO.Path]::Combine($MariaDbBin, 'mariadb.exe')
if (-not [IO.File]::Exists($client)) { [Console]::Out.WriteLine('SKIP mariadb.exe not found'); exit 0 }
. $RestartLib

$utf8 = New-Object Text.UTF8Encoding($false)
$rootPw = [string]([regex]::Match([IO.File]::ReadAllText($RootSecretsFile), '"dbRootPassword"\s*:\s*"([^"\\]+)"').Groups[1].Value)
if (-not $rootPw) { throw 'root secret missing' }
$schema = 'test_g211_i46_hook'
$dbUser = 'i46_hook'
$interUser = 'g211_i46_internal'
$root = [IO.Path]::Combine([IO.Path]::GetTempPath(), 'g211-i46h-' + [guid]::NewGuid().ToString('N'))
$prod = [IO.Path]::Combine($root, 'prod')
$configPath = [IO.Path]::Combine($prod, 'ops\ro-stack\stack.config.psd1')
$rt = [IO.Path]::Combine($prod, '.local\ro-stack')
$rathena = [IO.Path]::Combine($rt, 'rathena')
$import = [IO.Path]::Combine($rathena, 'conf\import')
$runRoot = [IO.Path]::Combine($rt, 'logs\restart-group')
$backups = [IO.Path]::Combine($prod, 'deploy-backups')
$charConf = [IO.Path]::Combine($import, 'char_conf.txt')
$mapConf = [IO.Path]::Combine($import, 'map_conf.txt')
$secrets = [IO.Path]::Combine($rt, 'secrets.json')
$exe = @{ char = [IO.Path]::Combine($rathena, 'char-server.exe'); map = [IO.Path]::Combine($rathena, 'map-server.exe') }
$live = @{ char = $null; map = $null }
$allFakes = New-Object System.Collections.Generic.List[object]
$outputs = New-Object System.Collections.Generic.List[string]
$knownValues = New-Object System.Collections.Generic.List[string]
$cases = New-Object System.Collections.Generic.List[string]
$failures = New-Object System.Collections.Generic.List[string]
$inject = @{}
$runId = ''; $receiptPath = ''; $caseStart = ''; $receipt = $null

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
  $r = Invoke-Proc $script:client @('--ssl=OFF', '--protocol=tcp', '-h', '127.0.0.1', '-P', [string]$script:DbPort, '-u', 'root', '-N', '--batch') $Sql @{ MYSQL_PWD = $script:rootPw }
  if ($r.code -ne 0) { throw "ROOT_SQL_FAILED exit=$($r.code)" }
  return $r.out.Trim()
}
function Get-ConfPass([string]$Path) { return [regex]::Match([IO.File]::ReadAllText($Path), '(?m)^passwd:[ \t]*([^\r\n]*?)[ \t]*\r?$').Groups[1].Value }
function Get-SecretsPass { return [regex]::Match([IO.File]::ReadAllText($script:secrets), '"interServerPassword"\s*:\s*"([^"\\]*)"').Groups[1].Value }
function Get-DbMatches([string]$Value) { return [int](Invoke-RootSql "SELECT COUNT(*) FROM $($script:schema).login WHERE account_id=1 AND sex='S' AND user_pass=BINARY '$Value';") }
function Test-Consistent([string]$Expected) {
  $c = Get-ConfPass $charConf
  return ($c -match '^[0-9a-f]{22}$' -and $c -ceq (Get-ConfPass $mapConf) -and $c -ceq (Get-SecretsPass) -and (Get-DbMatches $c) -eq 1 -and $c -ceq $Expected)
}
function Write-Config([int]$Step = 0, [int]$Deadline = 0) {
  $extra = if ($Step) { "  I46StepTimeoutSeconds = $Step`r`n" } else { '' }
  if ($Deadline) { $extra += "  I46DeadlineSeconds = $Deadline`r`n" }
  [IO.File]::WriteAllText($configPath, "@{`r`n  MariaDbPort = $DbPort`r`n  DatabaseUser = '$dbUser'`r`n  MainDatabase = '$schema'`r`n$extra}`r`n", $utf8)
}
function Start-Fake([string]$Name) { $p = Start-Process -FilePath $script:exe[$Name] -PassThru -WindowStyle Hidden; $script:live[$Name] = $p; $script:allFakes.Add($p); return $p }
function Stop-Fake([string]$Name) { $p = $script:live[$Name]; if ($p -and -not $p.HasExited) { $p.Kill(); [void]$p.WaitForExit(10000) }; $script:live[$Name] = $null }
function Test-Alive([string]$Name) { $p = $script:live[$Name]; return [bool]($p -and -not $p.HasExited) }
function Test-GroupUp { return ((Test-Alive 'char') -and (Test-Alive 'map')) }

# The ops restart-group.ps1 builds ($flowOps), with fake servers; Hook is the real Invoke-RestartHook call.
$flowOps = @{
  StopMap = { Stop-Fake 'map'; 'map stopped' }
  StopChar = { Stop-Fake 'char'; 'char stopped' }
  StartChar = { $p = Start-Fake 'char'; [pscustomobject]@{ pid = $p.Id } }
  CharGate = {
    param($l)
    if (-not (Test-Alive 'char')) { throw 'CHAR_EXITED' }
    $v = Get-ConfPass $script:charConf
    if ($script:inject.ContainsKey('rejectNew') -and $v -cne $script:caseStart) { throw 'CHAR_READY_TIMEOUT' }
    if ((Get-DbMatches $v) -ne 1) { throw 'CHAR_READY_TIMEOUT' }
    'char ready, login connected'
  }
  StopNewChar = { param($l) Stop-Fake 'char'; 'new char stopped' }
  StartMap = { [void](Start-Fake 'map'); if ((Get-ConfPass $script:mapConf) -cne (Get-ConfPass $script:charConf)) { throw 'MAP_READY_TIMEOUT' }; 'map ready, char connected' }
  CharAlive = { Test-Alive 'char' }
  MapAlive = { Test-Alive 'map' }
  Hook = {
    param($s)
    $res = if ($s -eq 'finished') { $script:receipt.result } else { $null }
    Invoke-RestartHook -HookScript $script:Hook -Stage $s -RunId $script:runId -ReceiptPath $script:receiptPath -Result $res -TimeoutMilliseconds 300000
  }
}
function New-GroupReceipt([string]$RunId) {
  $script:runId = $RunId
  $script:receiptPath = [IO.Path]::Combine($runRoot, "$RunId.json")
  $script:receipt = [ordered]@{ run = $RunId; action = 'restart'; production_root = $prod; hook_script = $Hook; steps = [ordered]@{}; hooks = @(); result = 'RUNNING' }
  [IO.File]::WriteAllText($script:receiptPath, ($script:receipt | ConvertTo-Json -Depth 10), $utf8)
}
function Invoke-Group([string]$RunId, [hashtable]$Inject = @{}) {
  $script:inject = $Inject
  $script:caseStart = Get-ConfPass $charConf
  New-GroupReceipt $RunId
  $save = { [IO.File]::WriteAllText($script:receiptPath, ($script:receipt | ConvertTo-Json -Depth 10), $script:utf8) }
  $w = [Diagnostics.Stopwatch]::StartNew()
  try { Invoke-RestartGroupFlow -Ops $flowOps -Receipt $script:receipt -HasHook -Save $save } catch { $script:receipt.thrown = $_.Exception.Message }
  $script:receipt.total_seconds = [math]::Round($w.Elapsed.TotalSeconds, 2)
  & $save
  $statePath = [IO.Path]::Combine($runRoot, "$RunId.i46-hook.json")
  $hookState = if ([IO.File]::Exists($statePath)) { [IO.File]::ReadAllText($statePath) | ConvertFrom-Json } else { $null }
  $g = [pscustomobject]@{ r = $script:receipt; hook = $hookState }
  $hooks = (@($script:receipt.hooks) | ForEach-Object { "$($_.stage):$($_.status)/$($_.exit_code)/$($_.seconds)s" }) -join ' '
  $adapter = if ($hookState) { "$($hookState.state) " + ((@($hookState.stages) | ForEach-Object { "$($_.stage).$($_.action)=$($_.exit)" }) -join ',') } else { '-' }
  $thrown = if ($script:receipt.Contains('thrown')) { $script:receipt.thrown } else { '-' }
  [Console]::Out.WriteLine("GROUP $RunId result=$($script:receipt.result) total=$($script:receipt.total_seconds)s thrown=$thrown hooks=[$hooks] adapter=[$adapter]")
  return $g
}
function Get-HookStatus($g, [string]$Stage) { return ((@($g.r.hooks) | Where-Object { $_.stage -eq $Stage } | ForEach-Object { [string]$_.status }) -join '/') }
function Get-HookSeconds($g, [string]$Stage) { return [double](@($g.r.hooks | Where-Object { $_.stage -eq $Stage })[0].seconds) }
function Get-HookExit($g, [string]$Stage) { return ((@($g.r.hooks) | Where-Object { $_.stage -eq $Stage } | ForEach-Object { [string]$_.exit_code }) -join '/') }
function Get-RotateReceipt([string]$RunId, [string]$Stage, [string]$Action) {
  $dir = [IO.Path]::Combine($runRoot, "$RunId.i46\$Stage")
  if (-not [IO.Directory]::Exists($dir)) { return $null }
  $f = @(Get-ChildItem -LiteralPath $dir -File -Filter "G8L211-i46-rotate-$Action-*.json" | Sort-Object Name | Select-Object -Last 1)
  if ($f.Count -eq 0) { return $null }
  return ([IO.File]::ReadAllText($f[0].FullName) | ConvertFrom-Json)
}
function Test-PidAlive([int]$Id) { return [bool](Get-Process -Id $Id -ErrorAction SilentlyContinue) }
function Get-Step($g, [string]$Name) { if ($g.r.steps.Contains($Name)) { return [string]$g.r.steps[$Name].status } return '' }
function Invoke-HookDirect([string]$Stage, [string]$HookPath = $script:Hook) {
  $r = Invoke-Proc 'powershell.exe' @('-NoProfile', '-NonInteractive', '-ExecutionPolicy', 'Bypass', '-File', $HookPath, '-Stage', $Stage, '-RunId', $script:runId, '-ReceiptPath', $script:receiptPath) $null $null
  $script:outputs.Add($r.out); $script:outputs.Add($r.err)
  [Console]::Out.WriteLine("HOOK $($script:runId) $Stage exit=$($r.code)")
  return $r
}

$v0 = New-Hex 11
$dbPw = New-Hex 20
$knownValues.Add($v0); $knownValues.Add($dbPw)
try {
  if ([IO.Directory]::Exists($root)) { throw 'test root exists' }
  New-Item -ItemType Directory -Force -Path $import, $runRoot, ([IO.Path]::GetDirectoryName($configPath)) | Out-Null
  Add-Type -TypeDefinition 'public static class I46HookSleeper { public static void Main() { System.Threading.Thread.Sleep(900000); } }' -OutputAssembly $exe.char -OutputType ConsoleApplication
  [IO.File]::Copy($exe.char, $exe.map)
  [IO.File]::WriteAllText($charConf, "userid: $interUser`r`npasswd: $v0`r`nlogin_ip: 127.0.0.1`r`n", $utf8)
  [IO.File]::WriteAllText($mapConf, "userid: $interUser`npasswd: $v0`nchar_ip: 127.0.0.1`n", $utf8)
  [IO.File]::WriteAllText($secrets, "{`r`n    `"databasePassword`":  `"$dbPw`",`r`n    `"interServerUser`":  `"$interUser`",`r`n    `"interServerPassword`":  `"$v0`"`r`n}", $utf8)
  [IO.File]::WriteAllText([IO.Path]::Combine($rt, 'state.json'), '{"processes":[]}', $utf8)
  Write-Config
  if ((Invoke-RootSql 'SELECT @@port') -ne [string]$DbPort) { throw 'TEST_PORT_GUARD' }
  [void](Invoke-RootSql @"
DROP DATABASE IF EXISTS $schema; CREATE DATABASE $schema CHARACTER SET utf8mb4;
CREATE TABLE $schema.login (account_id INT UNSIGNED NOT NULL PRIMARY KEY, userid VARCHAR(23) NOT NULL DEFAULT '', user_pass VARCHAR(32) NOT NULL DEFAULT '', sex ENUM('M','F','S') NOT NULL DEFAULT 'M', is_test TINYINT UNSIGNED NOT NULL DEFAULT 0);
INSERT INTO $schema.login VALUES (1,'$interUser','$v0','S',1);
DROP USER IF EXISTS '$dbUser'@'127.0.0.1'; CREATE USER '$dbUser'@'127.0.0.1' IDENTIFIED BY '$dbPw';
GRANT SELECT, UPDATE ON $schema.login TO '$dbUser'@'127.0.0.1';
"@)
  [void](Start-Fake 'char'); [void](Start-Fake 'map')

  # A. restart-group with the hook: rotated while char and map were down, group up on the new value.
  $g = Invoke-Group 'RG-I46-A'
  $v1 = Get-ConfPass $charConf
  $knownValues.Add($v1)
  $rot = Get-RotateReceipt 'RG-I46-A' 'while_stopped' 'rotate'
  $after = Get-RotateReceipt 'RG-I46-A' 'after_ready' 'check'
  Check 'A-group-pass' ($g.r.result -eq 'PASS' -and (Get-HookStatus $g 'before_stop') -eq 'PASS' -and (Get-HookStatus $g 'while_stopped') -eq 'PASS' -and (Get-HookStatus $g 'after_ready') -eq 'PASS' -and (Get-HookStatus $g 'finished') -eq 'PASS')
  Check 'A-rotated-while-stopped' ($rot -and $rot.status -eq 'ROTATE_OK' -and $rot.checks.CHAR_SERVER_STOPPED -eq $true -and $rot.checks.MAP_SERVER_STOPPED -eq $true -and $g.hook -and $g.hook.state -eq 'ROTATED')
  Check 'A-new-value-everywhere-group-up' ($v1 -ne $v0 -and (Test-Consistent $v1) -and (Test-GroupUp) -and $after -and $after.checks.OLD_VALUE_RETIRED -eq $true)

  # B. rotate fails at map_conf -> rotate restores -> while_stopped FAIL -> char/map start on the old value.
  [IO.File]::SetAttributes($mapConf, [IO.FileAttributes]::ReadOnly)
  try { $g = Invoke-Group 'RG-I46-B' } finally { [IO.File]::SetAttributes($mapConf, [IO.FileAttributes]::Normal) }
  Check 'B-rotate-fail-restored-group-up' ($g.r.result -eq 'HOOK_FAILED' -and $g.r.hook_failed -eq 'while_stopped' -and (Get-HookExit $g 'while_stopped') -eq '1' -and $g.hook.state -eq 'RESTORED' -and (Test-Consistent $v1) -and (Test-GroupUp))

  # C. rotate OK but the new char is not accepted -> char_gate_failed restores -> second char attempt on the old value.
  $g = Invoke-Group 'RG-I46-C' @{ rejectNew = $true }
  Check 'C-gate-fail-restore-retry' ($g.r.result -eq 'FAILED_RECOVERED' -and (Get-HookStatus $g 'while_stopped') -eq 'PASS' -and (Get-HookStatus $g 'char_gate_failed') -eq 'PASS' -and (Get-Step $g 'char_gate_1') -eq 'FAIL' -and (Get-Step $g 'char_gate_2') -eq 'PASS' -and $g.hook.state -eq 'RESTORED' -and (Test-Consistent $v1) -and (Test-GroupUp))

  # D. the rotate UPDATE hangs (trigger sleeps): rotate's step limit cuts it well inside the hook timeout, restores.
  Write-Config -Step 3
  [void](Invoke-RootSql "CREATE TRIGGER $schema.i46_hang BEFORE UPDATE ON $schema.login FOR EACH ROW SET @i46=IF(NEW.account_id=1 AND NEW.user_pass<>'$v1', SLEEP(60), 0)")
  try { $g = Invoke-Group 'RG-I46-D' } finally { [void](Invoke-RootSql "DROP TRIGGER IF EXISTS $schema.i46_hang;"); Write-Config }
  $rot = Get-RotateReceipt 'RG-I46-D' 'while_stopped' 'rotate'
  Check 'D-db-hang-step-limit-restored-group-up' ($g.r.result -eq 'HOOK_FAILED' -and (Get-HookStatus $g 'while_stopped') -eq 'FAIL' -and (Get-HookSeconds $g 'while_stopped') -lt 30 -and $rot -and $rot.status -eq 'ROTATE_FAILED_RESTORED' -and $rot.checks.FAILED_ERROR -eq 'DB_STEP_TIMEOUT' -and (Test-Consistent $v1) -and (Test-GroupUp))

  # E. rotate fails and the DB refuses the old value back (restore fails twice): hook exit 4 = hold. restart-group must
  #    not start char at all (the four places disagree); map and char stay stopped, the run's backup stays.
  [void](Invoke-RootSql "DELIMITER //`nCREATE TRIGGER $schema.i46_refuse BEFORE UPDATE ON $schema.login FOR EACH ROW BEGIN IF NEW.account_id=1 AND NEW.user_pass='$v1' AND OLD.user_pass<>'$v1' THEN SIGNAL SQLSTATE '45000' SET MESSAGE_TEXT='i46 test refuses'; END IF; END//`nDELIMITER ;")
  [IO.File]::SetAttributes($mapConf, [IO.FileAttributes]::ReadOnly)
  try { $g = Invoke-Group 'RG-I46-E' } finally { [IO.File]::SetAttributes($mapConf, [IO.FileAttributes]::Normal) }
  $v2 = Invoke-RootSql "SELECT user_pass FROM $schema.login WHERE account_id=1;"
  $knownValues.Add($v2)
  $eBackup = [IO.Path]::Combine($backups, 'G8L211-i46-rotate\RG-I46-E')
  Check 'E-restore-fail-hold-nothing-started' ($g.r.result -eq 'FAIL' -and $g.r.map_left_stopped -eq $true -and (Get-HookExit $g 'while_stopped') -eq '4' -and $g.r.hook_hold -eq 'while_stopped' -and $g.r.next_step -eq 'STOPPED_HOOK_HOLD_ESCALATE' -and (Get-HookStatus $g 'char_gate_failed') -eq '' -and -not $g.r.steps.Contains('start_char_1') -and $g.hook.state -eq 'RESTORE_FAILED' -and -not (Test-Alive 'char') -and -not (Test-Alive 'map') -and -not $g.r.steps.Contains('start_map'))
  Check 'E-backup-kept' ([IO.File]::Exists([IO.Path]::Combine($eBackup, 'prev\.local\ro-stack\secrets.json')) -and [IO.File]::Exists([IO.Path]::Combine($eBackup, 'prev\login-account.sql')) -and @(Get-ChildItem -LiteralPath $eBackup -File -Recurse).Count -ge 4)
  [void](Invoke-RootSql "DROP TRIGGER IF EXISTS $schema.i46_refuse;")
  # Escalation path (RB-I46): restore from the run's backup with the servers down, then start char and map.
  $r = Invoke-Proc 'powershell.exe' @('-NoProfile', '-NonInteractive', '-ExecutionPolicy', 'Bypass', '-File', ([IO.Path]::Combine([IO.Path]::GetDirectoryName($Hook), 'rotate-interserver.ps1')),
    '-Action', 'restore', '-RuntimeRoot', $rt, '-BackupRoot', ([IO.Path]::Combine($backups, 'G8L211-i46-rotate\RG-I46-E')), '-ReceiptDir', $runRoot,
    '-DbPort', [string]$DbPort, '-DbUser', $dbUser, '-Database', $schema, '-MariaDbClient', $client) $null $null
  $outputs.Add($r.out); $outputs.Add($r.err)
  [void](Start-Fake 'char'); [void](Start-Fake 'map')
  Check 'E-manual-restore-group-up' ($r.code -eq 0 -and $v2 -match '^[0-9a-f]{22}$' -and $v2 -ne $v1 -and (Test-Consistent $v1) -and (Test-GroupUp))

  # F. hook called directly (outputs captured for the scan): before_stop OK; while_stopped with char/map still up is
  #    refused by rotate (nothing changes, exit 1); an unknown run receipt is refused.
  New-GroupReceipt 'RG-I46-F'
  $b = Invoke-HookDirect 'before_stop'
  $w = Invoke-HookDirect 'while_stopped'
  $rot = Get-RotateReceipt 'RG-I46-F' 'while_stopped' 'rotate'
  Check 'F-while-stopped-refuses-running-servers' ($b.code -eq 0 -and $w.code -eq 1 -and $rot -and $rot.status -eq 'SERVER_RUNNING' -and (Test-Consistent $v1) -and (Test-GroupUp))
  $jsonLines = @(@($b.out, $w.out) | ForEach-Object { @($_ -split "`r?`n" | Where-Object { $_ -like '{*' }).Count })
  Check 'F-hook-stdout-one-json-line' (($jsonLines -join ',') -eq '1,1' -and -not $b.err -and -not $w.err)
  $script:receiptPath = [IO.Path]::Combine($runRoot, 'RG-I46-A.json')
  $x = Invoke-HookDirect 'after_ready'
  Check 'F-receipt-run-mismatch-refused' ($x.code -ne 0)

  # G. the hook's own limits, with a copy of the hook next to a fake rotate that hangs (and starts a child) on rotate.
  $gDir = [IO.Path]::Combine($root, 'hang-hook')
  [void][IO.Directory]::CreateDirectory($gDir)
  $gHook = [IO.Path]::Combine($gDir, 'rotate-interserver-hook.ps1')
  [IO.File]::Copy($script:Hook, $gHook)
  $sleeper = [IO.Path]::Combine($gDir, 'fake-mariadb.exe'); [IO.File]::Copy($exe.char, $sleeper)
  $realRotate = [IO.Path]::Combine([IO.Path]::GetDirectoryName($script:Hook), 'rotate-interserver.ps1')
  [IO.File]::WriteAllText([IO.Path]::Combine($gDir, 'rotate-interserver.ps1'), @"
param([string]`$Action, [string]`$RuntimeRoot, [string]`$BackupRoot, [string]`$ReceiptDir, [string]`$DbPort, [string]`$DbUser, [string]`$Database, [string]`$StepTimeoutSeconds, [string]`$DeadlineSeconds)
if (`$Action -ne 'rotate') { & '$realRotate' @PSBoundParameters; exit `$LASTEXITCODE }
`$lock = New-Object Threading.Mutex(`$false, 'Global\G8L211-i46-rotate-interserver')
if (-not `$lock.WaitOne(0)) { exit 2 }
`$c = Start-Process -FilePath '$sleeper' -PassThru -WindowStyle Hidden
[IO.File]::WriteAllText([IO.Path]::Combine(`$ReceiptDir, 'pids.txt'), "`$PID `$(`$c.Id)")
Start-Sleep -Seconds 120
exit 0
"@, $utf8)
  Write-Config -Step 1 -Deadline 5   # hard limit per run = 5 + 3 x (1 + 2) + 20 = 34 s
  $holder = $null
  try {
    # Real check + backup (passed through), servers down, then a rotate that hangs holding the lock.
    New-GroupReceipt 'RG-I46-G1'
    Stop-Fake 'map'; Stop-Fake 'char'
    $bs = Invoke-HookDirect 'before_stop' $gHook
    # A second open handle (any other waiter) keeps the lock object alive, so the kill leaves it abandoned.
    $holder = New-Object Threading.Mutex($false, 'Global\G8L211-i46-rotate-interserver')
    $w = [Diagnostics.Stopwatch]::StartNew()
    $x = Invoke-HookDirect 'while_stopped' $gHook
    $gSeconds = $w.Elapsed.TotalSeconds
    $holder.Dispose(); $holder = $null
    $res = Get-RotateReceipt 'RG-I46-G1' 'while_stopped' 'restore'
    [Console]::Out.WriteLine("G1 restore status=$(if ($res) { $res.status } else { '-' }) lock_abandoned=$(if ($res -and $res.PSObject.Properties['lock_was_abandoned']) { $res.lock_was_abandoned } else { '-' })")
    Check 'G-abandoned-lock-restore-still-runs' ($bs.code -eq 0 -and $res -and $res.status -eq 'RESTORE_OK' -and $res.lock_was_abandoned -eq $true -and (Test-Consistent $v1))
    [void](Start-Fake 'char'); [void](Start-Fake 'map')
    $pids = @([IO.File]::ReadAllText([IO.Path]::Combine($runRoot, 'RG-I46-G1.i46\while_stopped\pids.txt')).Split(' ') | ForEach-Object { [int]$_ })
    $st = [IO.File]::ReadAllText([IO.Path]::Combine($runRoot, 'RG-I46-G1.i46-hook.json')) | ConvertFrom-Json
    [Console]::Out.WriteLine("G1 seconds=$([math]::Round($gSeconds, 1)) exit=$($x.code) state=$($st.state) rotate=$(@($st.stages | Where-Object { $_.action -eq 'rotate' })[0].exit)")
    Check 'G-hook-hard-limit-kills-tree' ($x.code -eq 1 -and $st.state -eq 'RESTORED' -and [string]@($st.stages | Where-Object { $_.action -eq 'rotate' })[0].exit -eq 'TIMEOUT' -and $gSeconds -gt 30 -and $gSeconds -lt 60 -and $pids.Count -eq 2 -and -not (Test-PidAlive $pids[0]) -and -not (Test-PidAlive $pids[1]))

    # restart-group (or anyone) kills the hook mid-rotate: the job closes with it and takes rotate and its child along.
    New-GroupReceipt 'RG-I46-G2'
    [IO.File]::WriteAllText([IO.Path]::Combine($runRoot, 'RG-I46-G2.i46-hook.json'), '{"state":"BACKED_UP","stages":[]}', $utf8)
    $pidFile = [IO.Path]::Combine($runRoot, 'RG-I46-G2.i46\while_stopped\pids.txt')
    $hp = Start-Process -FilePath 'powershell.exe' -ArgumentList @('-NoProfile', '-NonInteractive', '-ExecutionPolicy', 'Bypass', '-File', "`"$gHook`"", '-Stage', 'while_stopped', '-RunId', 'RG-I46-G2', '-ReceiptPath', "`"$($script:receiptPath)`"") -PassThru -WindowStyle Hidden
    $w = [Diagnostics.Stopwatch]::StartNew()
    while (-not [IO.File]::Exists($pidFile) -and $w.Elapsed.TotalSeconds -lt 30) { Start-Sleep -Milliseconds 200 }
    Start-Sleep -Milliseconds 500
    $pids = @([IO.File]::ReadAllText($pidFile).Split(' ') | ForEach-Object { [int]$_ })
    $before = ((Test-PidAlive $pids[0]) -and (Test-PidAlive $pids[1]))
    $hp.Kill(); [void]$hp.WaitForExit(10000)
    $w = [Diagnostics.Stopwatch]::StartNew()
    while (((Test-PidAlive $pids[0]) -or (Test-PidAlive $pids[1])) -and $w.Elapsed.TotalSeconds -lt 10) { Start-Sleep -Milliseconds 100 }
    $gone = $w.Elapsed.TotalSeconds
    $after = ((Test-PidAlive $pids[0]) -or (Test-PidAlive $pids[1]))
    [Console]::Out.WriteLine("G2 tree_alive_before_kill=$before tree_alive_after=$after gone_after=$([math]::Round($gone, 2))s")
    foreach ($id in $pids) { if (Test-PidAlive $id) { Stop-Process -Id $id -Force } }
    Check 'G-killed-hook-takes-rotate-tree' ($before -and -not $after)
  } finally { if ($holder) { $holder.Dispose() }; Write-Config }

  # Leak scan: hook outputs and every file outside the backups and the three fake runtime files.
  $scanFiles = @(Get-ChildItem -LiteralPath $root -Recurse -File | Where-Object {
      $_.Extension -ne '.exe' -and -not $_.FullName.StartsWith($backups, [StringComparison]::OrdinalIgnoreCase) -and
      @($charConf, $mapConf, $secrets) -notcontains $_.FullName })
  $texts = New-Object System.Collections.Generic.List[string]
  foreach ($o in $outputs) { $texts.Add([string]$o) }
  foreach ($f in $scanFiles) { $texts.Add([IO.File]::ReadAllText($f.FullName)) }
  $hits = 0; $tokens = 0
  foreach ($t in $texts) {
    foreach ($v in $knownValues) { if ($v) { $hits += ([regex]::Matches($t, [regex]::Escape($v))).Count } }
    $tokens += ([regex]::Matches($t, '(?<![0-9A-Fa-f])[0-9a-f]{22}(?![0-9A-Fa-f])')).Count
  }
  $rotateReceipts = @($scanFiles | Where-Object { $_.Name -like 'G8L211-i46-rotate-*.json' }).Count
  [Console]::Out.WriteLine("SCAN texts=$($texts.Count) files=$($scanFiles.Count) rotate_receipts=$rotateReceipts value_hits=$hits hex22_tokens=$tokens")
  Check 'leak-scan-zero' ($knownValues.Count -eq 4 -and $rotateReceipts -ge 20 -and $hits -eq 0 -and $tokens -eq 0)
} catch {
  $failures.Add('EXCEPTION ' + ($_.Exception.Message -replace '[0-9a-f]{22}', '<hex22>'))
} finally {
  foreach ($p in $allFakes) { try { if (-not $p.HasExited) { $p.Kill(); [void]$p.WaitForExit(10000) } } catch {} }
  try { [void](Invoke-RootSql "DROP DATABASE IF EXISTS $schema; DROP USER IF EXISTS '$dbUser'@'127.0.0.1';") } catch { $failures.Add('cleanup-db') }
  try {
    if ([IO.Directory]::Exists($root)) {
      Get-ChildItem -LiteralPath $root -Recurse -File -Force | ForEach-Object { $_.Attributes = [IO.FileAttributes]::Normal }
      [IO.Directory]::Delete($root, $true)
    }
  } catch { $failures.Add('cleanup-files') }
  $left = Invoke-RootSql "SELECT (SELECT COUNT(*) FROM information_schema.SCHEMATA WHERE SCHEMA_NAME='$schema') + (SELECT COUNT(*) FROM mysql.user WHERE User='$dbUser');"
  [Console]::Out.WriteLine("CLEANUP schema+user remaining=$left fakes_alive=$(@($allFakes | Where-Object { -not $_.HasExited }).Count)")
}
[Console]::Out.WriteLine("PASS $($cases.Count): $($cases -join ', ')")
if ($failures.Count -gt 0) { [Console]::Out.WriteLine("FAIL $($failures.Count): $($failures -join ', ')"); exit 1 }
[Console]::Out.WriteLine('OK')
