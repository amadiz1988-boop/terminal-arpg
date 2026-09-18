[CmdletBinding()]
<#
.SYNOPSIS
  Canonical, bounded provisioning of the persistent_agent_state ownership row.

.DESCRIPTION
  The map-server Persistent Agent runtime only UPDATEs persistent_agent_state and
  fail-closes when any row has state_version<>2 (src/map/persistent_agent_state.cpp:143).
  It never INSERTs a row, so each canary character needs one pre-existing ownership row.

  This script is the single canonical mechanism for that initial row. It relies on the
  table defaults from ops/ro-stack/sql/001-persistent-agent.sql:
    agent_enabled   DEFAULT 0
    control_owner   DEFAULT 'OPENKORE'
    ownership_state DEFAULT 'OPENKORE'
    agent_mode      DEFAULT 'PERSISTENT_IDLE'
    revision        DEFAULT 0
    state_version   DEFAULT 2
    runtime_state   DEFAULT 'INACTIVE'
  and inserts ONLY (char_id, account_id) so no state can be invented.

  PRE_IMPLEMENTATION_REUSE_GATE
    TASK_CATEGORY:  NEW_CAPABILITY (bounded production provisioning path)
    currentProject: no canonical provisioning path. Gate harnesses performed ad-hoc
                    INSERT/UPDATE into an isolated DB (.tmp-pa-iso-runtime/g3b2-run.ps1);
                    dashboard.mjs and openkore-instance.ps1 only READ the row;
                    ro-stack.ps1 only applies migrations. => no reusable production path.
    legacyProject:  OpenKore owns characters through the login/char servers, not a SQL
                    ownership row; not applicable.
    reuseRegistry:  ops/research/external-reuse-registry.json -> no ownership-row provisioner.
    rAthena:        no native persistent_agent_state table (PA is a project extension).
    openKore:       not applicable (control plane is project-owned).
    externalEcosystem/genericOSS: no matching repo subsystem.
    DECISION:       BUILD_NEW
    whyNotReuse:    the only existing writers are non-canonical harness fixtures; a
                    production path must be identity-validated, idempotent and read back.
                    Scope is bounded to one INSERT IGNORE + verification. No new table,
                    no new schema, no new state concept.

  Safety:
    * READ-ONLY unless -Apply is supplied.
    * Identity is validated against the native `char` table before any write.
    * INSERT IGNORE keeps the operation idempotent; existing rows are never overwritten.
    * The required initial state is verified by read-back after apply.
    * No table is created here; migrations 001/003 remain the only DDL authority.
#>
param(
  [Parameter(Mandatory = $true)][uint32]$AccountId,
  [Parameter(Mandatory = $true)][uint32]$CharId,
  [string]$Database = 'ragnarok',
  [string]$MariaDbPath,
  [string]$DatabasePassword = $env:RO_DB_PASSWORD,
  [string]$DatabaseHost = '127.0.0.1',
  [int]$DatabasePort = 3307,
  [string]$DatabaseUser = 'rathena_local',
  [switch]$Apply
)

$ErrorActionPreference = 'Stop'

if ($AccountId -le 0) { throw 'ACCOUNT_ID_INVALID' }
if ($CharId -le 0) { throw 'CHAR_ID_INVALID' }

function Resolve-MariaDb {
  if ($MariaDbPath) {
    if (-not (Test-Path -LiteralPath $MariaDbPath)) { throw "MARIADB_NOT_FOUND $MariaDbPath" }
    return $MariaDbPath
  }
  $candidates = Get-ChildItem 'C:\Program Files' -Directory -ErrorAction SilentlyContinue |
    Where-Object { $_.Name -like 'MariaDB *' } | Sort-Object Name -Descending
  foreach ($dir in $candidates) {
    $exe = Join-Path $dir.FullName 'bin\mariadb.exe'
    if (Test-Path -LiteralPath $exe) { return $exe }
  }
  throw 'MARIADB_NOT_FOUND'
}

$maria = Resolve-MariaDb
if (-not $DatabasePassword) { throw 'DB_PASSWORD_REQUIRED' }
$env:MYSQL_PWD = $DatabasePassword

function Invoke-Sql([string]$Query) {
  $mArgs = @('--ssl=OFF', '--protocol=tcp', '-h', $DatabaseHost, '-P', "$DatabasePort", '-u', $DatabaseUser, '-N', '-B', '-e', $Query, $Database)
  $out = & $maria @mArgs 2>&1
  if ($LASTEXITCODE -ne 0) { throw "SQL_FAILED $($out | Out-String)" }
  return (($out | Out-String).Trim())
}

# 1. Identity validation against native rAthena authority.
$owner = Invoke-Sql "SELECT account_id FROM ``char`` WHERE char_id=$CharId LIMIT 1;"
if (-not $owner) { throw "CHAR_NOT_FOUND $CharId" }
if ([uint32]$owner -ne $AccountId) { throw "IDENTITY_MISMATCH char=$CharId owns account=$owner expected=$AccountId" }

# 2. Existing row check (idempotent; never overwrite).
$existing = Invoke-Sql "SELECT CONCAT_WS('|',account_id,agent_enabled,control_owner,ownership_state,state_version) FROM persistent_agent_state WHERE char_id=$CharId LIMIT 1;"
if ($existing) {
  $parts = $existing -split '\|'
  if ([uint32]$parts[0] -ne $AccountId) { throw "EXISTING_ROW_ACCOUNT_MISMATCH char=$CharId row_account=$($parts[0])" }
  if ($parts[4] -ne '2') { throw "EXISTING_ROW_STATE_VERSION_UNSUPPORTED $($parts[4])" }
  Write-Host "ALREADY_PROVISIONED char_id=$CharId account_id=$AccountId control_owner=$($parts[2]) ownership_state=$($parts[3]) agent_enabled=$($parts[1]) state_version=$($parts[4])"
} elseif (-not $Apply) {
  Write-Host "WOULD_PROVISION char_id=$CharId account_id=$AccountId (pass -Apply to insert; defaults agent_enabled=0 control_owner=OPENKORE ownership_state=OPENKORE state_version=2)"
  exit 0
} else {
  # 3. Insert only identity; all state comes from table defaults.
  Invoke-Sql "INSERT IGNORE INTO persistent_agent_state (char_id, account_id) VALUES ($CharId, $AccountId);" | Out-Null
  Write-Host "PROVISIONED char_id=$CharId account_id=$AccountId"
}

# 4. Read-back verification of the required initial state.
$verify = Invoke-Sql "SELECT CONCAT_WS('|',agent_enabled,control_owner,ownership_state,state_version,agent_mode,revision,runtime_state) FROM persistent_agent_state WHERE char_id=$CharId LIMIT 1;"
$v = $verify -split '\|'
$expected = @{ agent_enabled='0'; control_owner='OPENKORE'; ownership_state='OPENKORE'; state_version='2'; agent_mode='PERSISTENT_IDLE'; revision='0'; runtime_state='INACTIVE' }
$names = @('agent_enabled','control_owner','ownership_state','state_version','agent_mode','revision','runtime_state')
for ($i = 0; $i -lt $names.Count; $i++) {
  if ($v[$i] -ne $expected[$names[$i]]) { throw "PROVISION_VERIFY_FAILED $($names[$i]) expected=$($expected[$names[$i]]) actual=$($v[$i])" }
}
Write-Host "PROVISION_VERIFIED char_id=$CharId control_owner=$($v[1]) ownership_state=$($v[2]) agent_enabled=$($v[0]) state_version=$($v[3])"
exit 0
