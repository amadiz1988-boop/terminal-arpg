<#
  Regression test for ops/ro-stack/persistent-agent/provision-agent-state.ps1.

  Uses a disposable scratch database only (`test_pa_provision_regression`); production
  `ragnarok` is never referenced or written. Proves:
    1. identity validation (account must own the char),
    2. required initial state from table defaults
       (control_owner=OPENKORE, ownership_state=OPENKORE, agent_enabled=0, state_version=2),
    3. idempotency (second -Apply -> ALREADY_PROVISIONED, no overwrite),
    4. read-back verification,
    5. mismatch -> IDENTITY_MISMATCH.
#>
param(
  [string]$DatabasePassword = $env:MYSQL_PWD,
  [int]$DatabasePort = 3307
)
$ErrorActionPreference = 'Stop'
$scriptRoot = Split-Path -Parent $MyInvocation.MyCommand.Path
$stackRoot = Split-Path -Parent $scriptRoot
$repoRoot = Split-Path -Parent $stackRoot
$provision = Join-Path $stackRoot 'persistent-agent\provision-agent-state.ps1'
$sql001 = Join-Path $stackRoot 'sql\001-persistent-agent.sql'

if (-not $DatabasePassword) {
  $secretsPath = Join-Path $repoRoot '.local\ro-stack\secrets.json'
  if (Test-Path -LiteralPath $secretsPath) {
    $DatabasePassword = (Get-Content -LiteralPath $secretsPath -Raw | ConvertFrom-Json).databasePassword
  }
}
if (-not $DatabasePassword) { throw 'DB_PASSWORD_REQUIRED (env MYSQL_PWD or .local/ro-stack/secrets.json)' }

$maria = (Get-ChildItem 'C:\Program Files' -Directory | Where-Object { $_.Name -like 'MariaDB *' } |
  Sort-Object Name -Descending | ForEach-Object { Join-Path $_.FullName 'bin\mariadb.exe' } |
  Where-Object { Test-Path -LiteralPath $_ } | Select-Object -First 1)
if (-not $maria) { throw 'MARIADB_NOT_FOUND' }
$env:MYSQL_PWD = $DatabasePassword
$db = 'test_pa_provision_regression'
$failures = New-Object System.Collections.Generic.List[string]

function Sql([string]$q, [string]$target) {
  $mArgs = @('--ssl=OFF', '--protocol=tcp', '-h', '127.0.0.1', '-P', "$DatabasePort", '-u', 'rathena_local', '-N', '-B', '-e', $q)
  if ($target) { $mArgs += $target }
  $out = & $maria @mArgs 2>&1
  if ($LASTEXITCODE -ne 0) { throw "SQL_FAILED $($out | Out-String)" }
  return (($out | Out-String).Trim())
}

$aid = 2900099; $cid = 950067; $aidOther = 2900100
try {
  Sql "DROP DATABASE IF EXISTS $db;" '' | Out-Null
  Sql "CREATE DATABASE $db CHARACTER SET utf8mb4 COLLATE utf8mb4_unicode_ci;" '' | Out-Null
  Sql "CREATE TABLE ``char`` (char_id int unsigned NOT NULL PRIMARY KEY, account_id int unsigned NOT NULL) ENGINE=InnoDB;" $db | Out-Null
  Sql "INSERT INTO ``char`` (char_id,account_id) VALUES ($cid,$aid);" $db | Out-Null
  & $maria --ssl=OFF --protocol=tcp -h 127.0.0.1 -P $DatabasePort -u rathena_local $db -e "source $($sql001.Replace('\','/'))" 2>&1 | Out-Null
  if ($LASTEXITCODE -ne 0) { throw 'MIGRATION_001_APPLY_FAILED' }

  # 1. dry run does not write
  $dry = & powershell -NoProfile -ExecutionPolicy Bypass -File $provision -AccountId $aid -CharId $cid -Database $db -DatabasePort $DatabasePort -DatabasePassword $DatabasePassword 2>&1 | Out-String
  if ($dry -notmatch 'WOULD_PROVISION') { $failures.Add("DRY_RUN_UNEXPECTED $dry") | Out-Null }
  $count = Sql "SELECT COUNT(*) FROM persistent_agent_state WHERE char_id=$cid;" $db
  if ($count -ne '0') { $failures.Add("DRY_RUN_WROTE_ROW count=$count") | Out-Null }

  # 2. apply provisions exact initial state
  $apply = & powershell -NoProfile -ExecutionPolicy Bypass -File $provision -AccountId $aid -CharId $cid -Database $db -DatabasePort $DatabasePort -DatabasePassword $DatabasePassword -Apply 2>&1 | Out-String
  if ($apply -notmatch 'PROVISION_VERIFIED') { $failures.Add("APPLY_NOT_VERIFIED $apply") | Out-Null }
  $row = Sql "SELECT CONCAT_WS('|',agent_enabled,control_owner,ownership_state,state_version,agent_mode,revision,runtime_state) FROM persistent_agent_state WHERE char_id=$cid;" $db
  if ($row -ne '0|OPENKORE|OPENKORE|2|PERSISTENT_IDLE|0|INACTIVE') { $failures.Add("INITIAL_STATE_WRONG $row") | Out-Null }

  # 3. idempotency
  $again = & powershell -NoProfile -ExecutionPolicy Bypass -File $provision -AccountId $aid -CharId $cid -Database $db -DatabasePort $DatabasePort -DatabasePassword $DatabasePassword -Apply 2>&1 | Out-String
  if ($again -notmatch 'ALREADY_PROVISIONED') { $failures.Add("IDEMPOTENCY_FAILED $again") | Out-Null }
  $count2 = Sql "SELECT COUNT(*) FROM persistent_agent_state WHERE char_id=$cid;" $db
  if ($count2 -ne '1') { $failures.Add("DUPLICATE_ROW count=$count2") | Out-Null }

  # 4. identity mismatch is rejected
  $prevEap = $ErrorActionPreference
  $ErrorActionPreference = 'Continue'
  $mismatch = & powershell -NoProfile -ExecutionPolicy Bypass -File $provision -AccountId $aidOther -CharId $cid -Database $db -DatabasePort $DatabasePort -DatabasePassword $DatabasePassword -Apply 2>&1 | Out-String
  $ErrorActionPreference = $prevEap
  if ($mismatch -notmatch 'IDENTITY_MISMATCH') { $failures.Add("MISMATCH_NOT_REJECTED $mismatch") | Out-Null }
} finally {
  try { Sql "DROP DATABASE IF EXISTS $db;" '' | Out-Null } catch {}
}

if ($failures.Count -gt 0) {
  Write-Host "PA_PROVISION_TEST = FAIL ($($failures.Count))"
  $failures | ForEach-Object { Write-Host " - $_" }
  exit 1
}
Write-Host 'PA_PROVISION_TEST = PASS'
exit 0
