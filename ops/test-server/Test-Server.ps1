<#
.SYNOPSIS
  Ghost Island TEST SERVER: isolated login/char/map/MariaDB for testing.

.DESCRIPTION
  Product decision (2026-09-29): a test server isolated from Production.
  Every action first runs Assert-Isolation. The script never writes to the
  Production folder, database or ports. The only Production access is a
  read-only schema-only dump (LoadSchema) of project tables that are not yet
  reproducible from Git.

  Actions: Plan, InitDb, LoadSchema, Deploy, Seed, Start, Stop, Status.
#>
param(
  [ValidateSet('Plan','InitDb','LoadSchema','Deploy','Seed','Start','Stop','Status')]
  [string]$Action = 'Plan',
  [string]$ConfigPath = (Join-Path $PSScriptRoot 'test-server.config.psd1')
)
$ErrorActionPreference = 'Stop'
$config = Import-PowerShellDataFile -LiteralPath $ConfigPath
$root = [IO.Path]::GetFullPath($config.Root).TrimEnd('\')
$paths = @{
  Db = Join-Path $root 'db'
  DataDir = Join-Path $root 'db\data'
  Rathena = Join-Path $root 'rathena'
  Logs = Join-Path $root 'logs'
  Secrets = Join-Path $root 'secrets\test-server.secrets.json'
  Schema = Join-Path $root 'schema'
  Receipts = Join-Path $root 'receipts'
}
$mariadb = Join-Path $config.MariaDbBin 'mariadb.exe'
$mariadbd = Join-Path $config.MariaDbBin 'mariadbd.exe'
$utf8 = [Text.UTF8Encoding]::new($false)

function Write-Step([string]$text) { Write-Output "TEST_SERVER $Action :: $text" }

function Assert-Isolation {
  $prod = [IO.Path]::GetFullPath($config.ProductionRoot).TrimEnd('\')
  $repo = [IO.Path]::GetFullPath((Join-Path $PSScriptRoot '..\..')).TrimEnd('\')
  if ($root -ne 'C:\Users\Administrator\ghost-island-test') { throw "ISOLATION: unexpected test root $root" }
  if ($root.StartsWith($prod, [StringComparison]::OrdinalIgnoreCase)) { throw 'ISOLATION: test root under Production' }
  if ($root.StartsWith($repo, [StringComparison]::OrdinalIgnoreCase)) { throw 'ISOLATION: test root inside the repository' }
  foreach ($db in $config.MainDatabase, $config.LogDatabase) { if ($db -notmatch '^test_[a-z0-9_]+$') { throw "ISOLATION: database $db must start with test_" } }
  foreach ($p in @($config.DbPort, $config.LoginPort, $config.CharacterPort, $config.MapPort, $config.DashboardPort)) {
    if ($config.ForbiddenPorts -contains $p) { throw "ISOLATION: port $p belongs to Production" }
  }
  if ($config.DbPort -eq $config.ProductionDbPort) { throw 'ISOLATION: test DB port equals Production DB port' }
  foreach ($a in @($config.ResidentAccounts) + @($config.PlayerAccounts)) {
    if ($a.AccountId -lt 2100000 -or $a.AccountId -gt 2199999) { throw "ISOLATION: fixture account id $($a.AccountId) outside 2100000-2199999" }
  }
}

function New-Password([int]$Length = 28) {
  $bytes = New-Object byte[] 24
  [Security.Cryptography.RandomNumberGenerator]::Create().GetBytes($bytes)
  return ([Convert]::ToBase64String($bytes) -replace '[^A-Za-z0-9]', 'x').Substring(0, $Length)
}

function Get-Secrets {
  if (Test-Path -LiteralPath $paths.Secrets) {
    $existing = Get-Content -LiteralPath $paths.Secrets -Raw | ConvertFrom-Json
    # rAthena stores the inter-server passwd in a NAME_LENGTH (24) buffer.
    if ($existing.interServerPassword.Length -gt 20) {
      $existing.interServerPassword = New-Password 20
      [IO.File]::WriteAllText($paths.Secrets, ($existing | ConvertTo-Json), $utf8)
    }
    return $existing
  }
  $dir = Split-Path $paths.Secrets
  New-Item -ItemType Directory -Force -Path $dir | Out-Null
  $secrets = [ordered]@{ dbRootPassword = New-Password; dbUserPassword = New-Password; interServerPassword = New-Password 20 }
  [IO.File]::WriteAllText($paths.Secrets, ($secrets | ConvertTo-Json), $utf8)
  & icacls $dir /inheritance:r /grant:r "$($env:USERNAME):(OI)(CI)F" | Out-Null
  return [pscustomobject]$secrets
}

function Invoke-TestSql([string]$sql, [string]$database = '', [switch]$AsRoot, [switch]$Force) {
  $s = Get-Secrets
  $previous = $env:MYSQL_PWD
  try {
    $env:MYSQL_PWD = if ($AsRoot) { $s.dbRootPassword } else { $s.dbUserPassword }
    $user = if ($AsRoot) { 'root' } else { $config.DatabaseUser }
    $cli = @('-h', '127.0.0.1', '-P', [string]$config.DbPort, '-u', $user, '--batch', '--skip-column-names', '--default-character-set=utf8mb4')
    if ($Force) { $cli += '--force' }
    if ($database) { $cli += $database }
    $out = $sql | & $mariadb @cli 2>&1
    if ($LASTEXITCODE -ne 0 -and -not $Force) { throw "TEST_SQL_FAILED: $($out | Select-Object -First 5 | Out-String)" }
    return @($out | Where-Object { "$_" -notmatch '^WARNING: option --ssl-verify-server-cert' })
  } finally { $env:MYSQL_PWD = $previous }
}

function Test-TestTable([string]$table) {
  $n = Invoke-TestSql -sql "SELECT COUNT(*) FROM information_schema.tables WHERE table_schema='$($config.MainDatabase)' AND table_name='$table';"
  return [int]($n | Select-Object -Last 1) -gt 0
}

function Import-TestSqlFile([string]$file, [string]$database, [switch]$Force) {
  Write-Step "import $(Split-Path $file -Leaf) -> $database"
  $sql = "SET NAMES utf8mb4;`n" + [IO.File]::ReadAllText($file)
  $out = Invoke-TestSql -sql $sql -database $database -Force:$Force
  $errors = @($out | Where-Object { "$_" -match 'ERROR' })
  foreach ($e in ($errors | Select-Object -First 5)) { Write-Step "  $e" }
}

function Test-Port([int]$port) {
  return [bool](Get-NetTCPConnection -State Listen -LocalPort $port -ErrorAction SilentlyContinue)
}

function Wait-Port([int]$port, [int]$seconds) {
  $deadline = (Get-Date).AddSeconds($seconds)
  while ((Get-Date) -lt $deadline) { if (Test-Port $port) { return $true }; Start-Sleep -Milliseconds 500 }
  return $false
}

function Set-Throttle($process) {
  try { $process.PriorityClass = 'BelowNormal'; $process.ProcessorAffinity = [IntPtr][int64]$config.ProcessorAffinity }
  catch { Write-Step "throttle warning: $($_.Exception.Message)" }
}

function Get-TestProcesses {
  $prefix = $root + '\'
  return @(Get-CimInstance Win32_Process | Where-Object { $_.ExecutablePath -and $_.ExecutablePath.StartsWith($prefix, [StringComparison]::OrdinalIgnoreCase) })
}

function Get-TestDbProcess {
  return @(Get-CimInstance Win32_Process -Filter "Name='mariadbd.exe' OR Name='mysqld.exe'" | Where-Object { $_.CommandLine -and $_.CommandLine.Contains($paths.DataDir) })
}

function Start-TestDb {
  if (Get-TestDbProcess) { Write-Step 'MariaDB (test) already running'; return }
  if (Test-Port $config.DbPort) { throw "port $($config.DbPort) is used by another process" }
  $ini = Join-Path $paths.DataDir 'my.ini'
  $p = Start-Process -FilePath $mariadbd -ArgumentList "--defaults-file=`"$ini`"" -WindowStyle Hidden -PassThru
  Set-Throttle $p
  if (-not (Wait-Port $config.DbPort 60)) { throw 'MariaDB (test) did not open its port' }
  Write-Step "MariaDB (test) pid $($p.Id) on 127.0.0.1:$($config.DbPort)"
}

function Save-Receipt([string]$name, $data) {
  New-Item -ItemType Directory -Force -Path $paths.Receipts | Out-Null
  $file = Join-Path $paths.Receipts ("{0}-{1}.json" -f (Get-Date -Format 'yyyyMMdd-HHmmss'), $name)
  [IO.File]::WriteAllText($file, ($data | ConvertTo-Json -Depth 6), $utf8)
  Write-Step "receipt $file"
}

$envMap = [ordered]@{
  PERSISTENT_AGENT_ENABLED = 'PersistentAgentEnabled'; PERSISTENT_AGENT_ALLOWLIST = 'PersistentAgentAccountAllowlist'; PERSISTENT_AGENT_CID_ALLOWLIST = 'PersistentAgentCharacterAllowlist'
  PERSISTENT_AGENT_SERVER_COMMANDS = 'PersistentAgentServerCommandAllowlist'; PERSISTENT_AGENT_POLL_MS = 'PersistentAgentPollMilliseconds'
  PERSISTENT_AGENT_FARM_MAPS = 'PersistentAgentFarmMapAllowlist'; PERSISTENT_AGENT_FARM_MOBS = 'PersistentAgentFarmMobAllowlist'; PERSISTENT_AGENT_LOOT_ENABLED = 'PersistentAgentLootEnabled'
  PERSISTENT_AGENT_SKILL_ENABLED = 'PersistentAgentSkillEnabled'; PERSISTENT_AGENT_SKILLS = 'PersistentAgentSkillAllowlist'; PERSISTENT_AGENT_SURVIVAL_ENABLED = 'PersistentAgentSurvivalEnabled'
  PERSISTENT_AGENT_HP_THRESHOLD_PCT = 'PersistentAgentHpThresholdPercent'; PERSISTENT_AGENT_HP_SAFE_PCT = 'PersistentAgentHpSafePercent'; PERSISTENT_AGENT_SP_THRESHOLD_PCT = 'PersistentAgentSpThresholdPercent'
  PERSISTENT_AGENT_SP_SAFE_PCT = 'PersistentAgentSpSafePercent'; PERSISTENT_AGENT_HP_ITEMS = 'PersistentAgentHpItemAllowlist'; PERSISTENT_AGENT_SP_ITEMS = 'PersistentAgentSpItemAllowlist'
  PERSISTENT_AGENT_RECOVERY_SKILLS = 'PersistentAgentRecoverySkillAllowlist'; PERSISTENT_AGENT_DEATH_RECOVERY_ENABLED = 'PersistentAgentDeathRecoveryEnabled'
  PERSISTENT_AGENT_RESPAWN_DELAY_MS = 'PersistentAgentRespawnDelayMilliseconds'; PERSISTENT_AGENT_RESPAWN_MAX_ATTEMPTS = 'PersistentAgentRespawnMaxAttempts'
  PERSISTENT_AGENT_NAVIGATION_ENABLED = 'PersistentAgentNavigationEnabled'; PERSISTENT_AGENT_NAVIGATION_MAPS = 'PersistentAgentNavigationMapAllowlist'
  PERSISTENT_AGENT_NAVIGATION_MAX_RETRIES = 'PersistentAgentNavigationMaxRetries'; PERSISTENT_AGENT_NAVIGATION_STUCK_MS = 'PersistentAgentNavigationStuckMilliseconds'
  PERSISTENT_AGENT_NPC_ENABLED = 'PersistentAgentNpcEnabled'; PERSISTENT_AGENT_NPC_MAPS = 'PersistentAgentNpcMapAllowlist'; PERSISTENT_AGENT_NPCS = 'PersistentAgentNpcAllowlist'
  PERSISTENT_AGENT_NPC_TIMEOUT_MS = 'PersistentAgentNpcTimeoutMilliseconds'; PERSISTENT_AGENT_NPC_MAX_RETRIES = 'PersistentAgentNpcMaxRetries'
  PERSISTENT_AGENT_SERVICE_ENABLED = 'PersistentAgentServiceEnabled'; PERSISTENT_AGENT_SERVICE_MAPS = 'PersistentAgentServiceMapAllowlist'; PERSISTENT_AGENT_SERVICE_NPCS = 'PersistentAgentServiceNpcAllowlist'
  PERSISTENT_AGENT_REFINE_NPCS = 'PersistentAgentRefineNpcAllowlist'; PERSISTENT_AGENT_SERVICE_ITEMS = 'PersistentAgentServiceItemAllowlist'; PERSISTENT_AGENT_SERVICE_DESTINATIONS = 'PersistentAgentServiceDestinationAllowlist'
  PERSISTENT_AGENT_SERVICE_TIMEOUT_MS = 'PersistentAgentServiceTimeoutMilliseconds'; PERSISTENT_AGENT_SERVICE_MAX_RETRIES = 'PersistentAgentServiceMaxRetries'
  PERSISTENT_AGENT_QUEST_ENABLED = 'PersistentAgentQuestEnabled'; PERSISTENT_AGENT_QUEST_IDS = 'PersistentAgentQuestIdAllowlist'; PERSISTENT_AGENT_QUEST_TASKS = 'PersistentAgentQuestTaskAllowlist'
  PERSISTENT_AGENT_QUEST_SEQUENCES = 'PersistentAgentQuestSequenceAllowlist'; PERSISTENT_AGENT_QUEST_REWARD_ITEMS = 'PersistentAgentQuestRewardItemAllowlist'
  PERSISTENT_AGENT_QUEST_TIMEOUT_MS = 'PersistentAgentQuestTimeoutMilliseconds'; PERSISTENT_AGENT_QUEST_MAX_RETRIES = 'PersistentAgentQuestMaxRetries'
  PERSISTENT_AGENT_SUPPLY_ENABLED = 'PersistentAgentSupplyEnabled'; PERSISTENT_AGENT_SUPPLY_ITEM = 'PersistentAgentSupplyItem'; PERSISTENT_AGENT_SUPPLY_MIN = 'PersistentAgentSupplyMin'
  PERSISTENT_AGENT_SUPPLY_TARGET = 'PersistentAgentSupplyTarget'; PERSISTENT_AGENT_SUPPLY_NPC = 'PersistentAgentSupplyNpc'; PERSISTENT_AGENT_SUPPLY_GRACE_MS = 'PersistentAgentSupplyGraceMilliseconds'
  PERSISTENT_AGENT_SUPPLY_MAX_RETRIES = 'PersistentAgentSupplyMaxRetries'; PERSISTENT_AGENT_ROUTE_DEATH = 'PersistentAgentRouteDeath'
  PERSISTENT_AGENT_ROUTE_SUPPLY_OUT = 'PersistentAgentRouteSupplyOut'; PERSISTENT_AGENT_ROUTE_SUPPLY_BACK = 'PersistentAgentRouteSupplyBack'
  PERSISTENT_AGENT_LIVE_STATUS_ENABLED = 'PersistentAgentLiveStatusEnabled'; PERSISTENT_AGENT_LIVE_STATUS_EXPORT_MS = 'PersistentAgentLiveStatusExportMilliseconds'
  PERSISTENT_AGENT_HUNT_RELOCATION_ITEMS = 'PersistentAgentHuntRelocationItems'; PERSISTENT_AGENT_M1_SUPPLY_ENABLED = 'PersistentAgentM1SupplyEnabled'
}

Assert-Isolation

switch ($Action) {
  'Plan' {
    Write-Step "root $root"
    Write-Step "ports db=$($config.DbPort) login=$($config.LoginPort) char=$($config.CharacterPort) map=$($config.MapPort) dashboard=$($config.DashboardPort)"
    Write-Step "databases $($config.MainDatabase), $($config.LogDatabase) on isolated MariaDB"
    foreach ($p in @($config.DbPort, $config.LoginPort, $config.CharacterPort, $config.MapPort)) { Write-Step ("port {0} listening={1}" -f $p, (Test-Port $p)) }
    Write-Step 'ISOLATION_PASS'
  }
  'InitDb' {
    New-Item -ItemType Directory -Force -Path $paths.Db, $paths.Logs | Out-Null
    $s = Get-Secrets
    if (-not (Test-Path -LiteralPath (Join-Path $paths.DataDir 'my.ini'))) {
      Write-Step 'initializing isolated MariaDB data directory'
      & (Join-Path $config.MariaDbBin 'mariadb-install-db.exe') "--datadir=$($paths.DataDir)" "--port=$($config.DbPort)" "--password=$($s.dbRootPassword)" | Out-Null
      if ($LASTEXITCODE -ne 0) { throw 'mariadb-install-db failed' }
      $ini = Join-Path $paths.DataDir 'my.ini'
      $text = [IO.File]::ReadAllText($ini)
      $text = $text -replace '\[mysqld\]', "[mysqld]`r`nbind-address=127.0.0.1`r`ncharacter-set-server=utf8mb4`r`ninnodb_buffer_pool_size=512M`r`nmax_connections=100"
      [IO.File]::WriteAllText($ini, $text, $utf8)
    }
    Start-TestDb
    $u = $config.DatabaseUser
    $main = $config.MainDatabase
    $log = $config.LogDatabase
    $sql = @(
      "CREATE DATABASE IF NOT EXISTS ``$main`` CHARACTER SET utf8mb4;",
      "CREATE DATABASE IF NOT EXISTS ``$log`` CHARACTER SET utf8mb4;",
      "CREATE USER IF NOT EXISTS '$u'@'127.0.0.1' IDENTIFIED BY '$($s.dbUserPassword)';",
      "CREATE USER IF NOT EXISTS '$u'@'localhost' IDENTIFIED BY '$($s.dbUserPassword)';",
      "GRANT ALL PRIVILEGES ON ``$main``.* TO '$u'@'127.0.0.1', '$u'@'localhost';",
      "GRANT ALL PRIVILEGES ON ``$log``.* TO '$u'@'127.0.0.1', '$u'@'localhost';",
      'FLUSH PRIVILEGES;'
    ) -join "`n"
    Invoke-TestSql -sql $sql -AsRoot | Out-Null
    Write-Step 'databases and user ready'
  }
  'LoadSchema' {
    Start-TestDb
    $native = $config.NativeRoot
    if (-not (Test-TestTable 'login')) {
      Import-TestSqlFile (Join-Path $native 'sql-files\main.sql') $config.MainDatabase
      Import-TestSqlFile (Join-Path $native 'sql-files\logs.sql') $config.LogDatabase
    } else { Write-Step 'rAthena base schema already present' }
    if (Test-TestTable 'persistent_agent_state') { Write-Step 'project schema already present; nothing imported'; break }
    New-Item -ItemType Directory -Force -Path $paths.Schema | Out-Null
    $prodSecrets = Get-Content -LiteralPath (Join-Path $config.ProductionRuntimeRoot 'secrets.json') -Raw | ConvertFrom-Json
    $previous = $env:MYSQL_PWD
    try {
      $env:MYSQL_PWD = [string]$prodSecrets.databasePassword
      $common = @('-h', '127.0.0.1', '-P', [string]$config.ProductionDbPort, '-u', $config.ProductionDbUser)
      $listSql = "SELECT table_name FROM information_schema.tables WHERE table_schema='$($config.ProductionDatabase)' AND table_type='BASE TABLE' AND (table_name LIKE 'persistent\_%' OR table_name LIKE 'web\_%' OR table_name LIKE 'life\_%' OR table_name IN ('account_external_identity','character_meta','character_meta_audit')) ORDER BY table_name;"
      $tables = @($listSql | & $mariadb @common '--batch' '--skip-column-names' 2>$null | Where-Object { "$_" -match '^[a-z0-9_]+$' })
      if ($LASTEXITCODE -ne 0) { throw 'PRODUCTION_SCHEMA_LIST_FAILED' }
      if ($tables.Count -eq 0) { throw 'PRODUCTION_SCHEMA_LIST_EMPTY' }
      $dump = & (Join-Path $config.MariaDbBin 'mariadb-dump.exe') @common '--no-data' '--skip-add-drop-table' '--skip-comments' '--skip-triggers' '--single-transaction' $config.ProductionDatabase @tables 2>$null
      if ($LASTEXITCODE -ne 0) { throw 'PRODUCTION_SCHEMA_DUMP_FAILED' }
    } finally { $env:MYSQL_PWD = $previous }
    $clean = ($dump | Out-String) -replace ' AUTO_INCREMENT=\d+', '' -replace 'CREATE TABLE `', 'CREATE TABLE IF NOT EXISTS `'
    $dumpFile = Join-Path $paths.Schema 'production-project-schema.sql'
    [IO.File]::WriteAllText($dumpFile, $clean, $utf8)
    Write-Step "production schema-only dump: $($tables.Count) tables (read-only, no rows)"
    Import-TestSqlFile $dumpFile $config.MainDatabase
    foreach ($up in Get-ChildItem (Join-Path $native 'sql-files\upgrades') -Filter 'upgrade_202609*.sql' | Sort-Object Name) {
      Import-TestSqlFile $up.FullName $config.MainDatabase -Force
    }
    $s = Get-Secrets
    Invoke-TestSql -sql "UPDATE login SET userid='$($config.InterServerUser)', user_pass='$($s.interServerPassword)' WHERE account_id=1 AND sex='S';" -database $config.MainDatabase | Out-Null
    $count = Invoke-TestSql -sql "SELECT COUNT(*) FROM information_schema.tables WHERE table_schema='$($config.MainDatabase)';"
    Save-Receipt 'load-schema' @{ tables = [int]($count | Select-Object -Last 1); productionTables = $tables; native = (git -C $native rev-parse HEAD) }
  }
  'Deploy' {
    $native = $config.NativeRoot
    $dirty = git -C $native status --porcelain --untracked-files=no
    if ($dirty) { throw 'DEPLOY: Native tracked files are not clean' }
    $sha = git -C $native rev-parse HEAD
    if (Get-TestProcesses | Where-Object { $_.Name -match '-server\.exe$' }) { throw 'DEPLOY: stop the test servers first' }
    New-Item -ItemType Directory -Force -Path $paths.Rathena | Out-Null
    foreach ($f in 'login-server.exe','char-server.exe','map-server.exe','libmysql.dll','pcre8.dll','zlib.dll') {
      Copy-Item -LiteralPath (Join-Path $native $f) -Destination $paths.Rathena -Force
    }
    foreach ($d in 'conf','db','npc') {
      & robocopy (Join-Path $native $d) (Join-Path $paths.Rathena $d) /MIR /NFL /NDL /NJH /NJS /NP /XD import | Out-Null
      if ($LASTEXITCODE -ge 8) { throw "DEPLOY: robocopy $d failed" }
    }
    # rAthena reads optional overrides from db/import; the build normally creates it from import-tmpl.
    $dbImport = Join-Path $paths.Rathena 'db\import'
    if (-not (Test-Path -LiteralPath $dbImport)) {
      & robocopy (Join-Path $native 'db\import-tmpl') $dbImport /E /NFL /NDL /NJH /NJS /NP | Out-Null
      if ($LASTEXITCODE -ge 8) { throw 'DEPLOY: db/import from import-tmpl failed' }
    }
    $import = Join-Path $paths.Rathena 'conf\import'
    New-Item -ItemType Directory -Force -Path $import | Out-Null
    $prodImport = Join-Path $config.ProductionRuntimeRoot 'rathena\conf\import'
    foreach ($f in 'battle_conf.txt','g8l_hub_map.conf','atcommands.yml','groups.yml','inter_server.yml','packet_conf.txt','script_conf.txt','log_conf.txt','assassin-script-check-map.conf') {
      $src = Join-Path $prodImport $f
      if (-not (Test-Path -LiteralPath $src)) { continue }
      $content = [IO.File]::ReadAllText($src)
      if ($content -match '(?im)^\s*(passwd|\w*_pw|\w*password)\s*:') { throw "DEPLOY: $f contains credentials; refusing to copy" }
      [IO.File]::WriteAllText((Join-Path $import $f), $content, $utf8)
    }
    $s = Get-Secrets
    Invoke-TestSql -sql "UPDATE login SET userid='$($config.InterServerUser)', user_pass='$($s.interServerPassword)' WHERE account_id=1 AND sex='S';" -database $config.MainDatabase | Out-Null
    $inter = @('default_codepage: utf8mb4', 'login_codepage: utf8mb4', 'ipban_codepage: utf8mb4', 'log_codepage: utf8mb4')
    foreach ($k in 'login_server','ipban_db','char_server','map_server','web_server') {
      $inter += @("$($k)_ip: 127.0.0.1", "$($k)_port: $($config.DbPort)", "$($k)_id: $($config.DatabaseUser)", "$($k)_pw: $($s.dbUserPassword)", "$($k)_db: $($config.MainDatabase)")
    }
    $inter += @('log_db_ip: 127.0.0.1', "log_db_port: $($config.DbPort)", "log_db_id: $($config.DatabaseUser)", "log_db_pw: $($s.dbUserPassword)", "log_db_db: $($config.LogDatabase)")
    $mapConf = @("userid: $($config.InterServerUser)", "passwd: $($s.interServerPassword)", 'char_ip: 127.0.0.1', "char_port: $($config.CharacterPort)", 'bind_ip: 127.0.0.1', 'map_ip: 127.0.0.1', "map_port: $($config.MapPort)", 'autosave_time: 30')
    if (Test-Path -LiteralPath (Join-Path $import 'g8l_hub_map.conf')) { $mapConf += 'import: conf/import/g8l_hub_map.conf' }
    $files = @{
      'inter_conf.txt' = $inter
      'login_conf.txt' = @('bind_ip: 127.0.0.1', "login_port: $($config.LoginPort)")
      'char_conf.txt' = @("userid: $($config.InterServerUser)", "passwd: $($s.interServerPassword)", 'login_ip: 127.0.0.1', "login_port: $($config.LoginPort)", 'bind_ip: 127.0.0.1', 'char_ip: 127.0.0.1', "char_port: $($config.CharacterPort)", 'pincode_enabled: no', 'server_name: GhostIsland-TEST')
      'map_conf.txt' = $mapConf
      'web_conf.txt' = @('bind_ip: 127.0.0.1', 'web_port: 18888')
    }
    foreach ($name in $files.Keys) { [IO.File]::WriteAllText((Join-Path $import $name), ((@($files[$name]) -join "`r`n") + "`r`n"), $utf8) }
    & icacls $import /inheritance:r /grant:r "$($env:USERNAME):(OI)(CI)F" | Out-Null
    $bins = @(Get-ChildItem $paths.Rathena -Filter *.exe | ForEach-Object { @{ name = $_.Name; sha256 = (Get-FileHash $_.FullName -Algorithm SHA256).Hash } })
    Save-Receipt 'deploy' @{ nativeSha = $sha; nativeRoot = $native; binaries = $bins }
  }
  'Seed' {
    Start-TestDb
    $db = $config.MainDatabase
    foreach ($a in @($config.ResidentAccounts) + @($config.PlayerAccounts)) {
      $pw = New-Password
      $sql = @(
        "INSERT IGNORE INTO login (account_id,userid,user_pass,sex,email,group_id) VALUES ($($a.AccountId),'$($a.UserId)','$pw','M','test@localhost',0);",
        "INSERT IGNORE INTO ``char`` (char_id,account_id,char_num,name,class,base_level,job_level,str,agi,vit,``int``,dex,luk,max_hp,hp,max_sp,sp,zeny,last_map,last_x,last_y,save_map,save_x,save_y) VALUES ($($a.CharId),$($a.AccountId),0,'$($a.Name)',$($a.Class),$($a.BaseLevel),$($a.JobLevel),40,20,30,1,20,1,1500,1500,120,120,20000,'$($a.Map)',$($a.X),$($a.Y),'$($a.SaveMap)',$($a.SaveX),$($a.SaveY));",
        "INSERT INTO inventory (char_id,nameid,amount,identify) SELECT $($a.CharId),501,30,1 FROM DUAL WHERE NOT EXISTS (SELECT 1 FROM inventory WHERE char_id=$($a.CharId) AND nameid=501);"
      ) -join "`n"
      Invoke-TestSql -sql $sql -database $db | Out-Null
      Write-Step "seeded account $($a.UserId) char $($a.Name) ($($a.CharId))"
    }
    Save-Receipt 'seed' @{ residents = @($config.ResidentAccounts | ForEach-Object { $_.CharId }); players = @($config.PlayerAccounts | ForEach-Object { $_.CharId }); note = 'random passwords discarded; control is headless' }
  }
  'Start' {
    foreach ($p in @($config.LoginPort, $config.CharacterPort, $config.MapPort)) { if (Test-Port $p) { throw "port $p already listening" } }
    Start-TestDb
    New-Item -ItemType Directory -Force -Path $paths.Logs | Out-Null
    $stamp = Get-Date -Format 'yyyyMMdd-HHmmss'
    foreach ($server in @(@{ name = 'login'; port = $config.LoginPort }, @{ name = 'char'; port = $config.CharacterPort }, @{ name = 'map'; port = $config.MapPort })) {
      $saved = @{}
      if ($server.name -eq 'map') {
        foreach ($envName in $envMap.Keys) {
          $value = $config[$envMap[$envName]]
          $saved[$envName] = [Environment]::GetEnvironmentVariable($envName)
          $text = if ($value -is [bool]) { if ($value) { '1' } else { '0' } } elseif ($value -is [array]) { ($value -join ',') } else { [string]$value }
          [Environment]::SetEnvironmentVariable($envName, $text)
        }
      }
      try {
        $exe = Join-Path $paths.Rathena "$($server.name)-server.exe"
        $p = Start-Process -FilePath $exe -WorkingDirectory $paths.Rathena -WindowStyle Hidden -PassThru -RedirectStandardOutput (Join-Path $paths.Logs "$stamp-$($server.name).out.log") -RedirectStandardError (Join-Path $paths.Logs "$stamp-$($server.name).err.log")
        Set-Throttle $p
      } finally {
        foreach ($envName in $saved.Keys) { [Environment]::SetEnvironmentVariable($envName, $saved[$envName]) }
      }
      if (-not (Wait-Port $server.port 120)) { throw "$($server.name)-server did not open port $($server.port); see $($paths.Logs)" }
      Write-Step "$($server.name)-server pid $($p.Id) on 127.0.0.1:$($server.port)"
    }
  }
  'Stop' {
    foreach ($p in Get-TestProcesses | Where-Object { $_.Name -match '-server\.exe$' }) { Stop-Process -Id $p.ProcessId -Force; Write-Step "stopped $($p.Name) $($p.ProcessId)" }
    if (Get-TestDbProcess) {
      $s = Get-Secrets
      $previous = $env:MYSQL_PWD
      try { $env:MYSQL_PWD = $s.dbRootPassword; & (Join-Path $config.MariaDbBin 'mariadb-admin.exe') -h 127.0.0.1 -P $config.DbPort -u root shutdown | Out-Null } finally { $env:MYSQL_PWD = $previous }
      Write-Step 'MariaDB (test) shutdown requested'
    }
  }
  'Status' {
    foreach ($p in @($config.DbPort, $config.LoginPort, $config.CharacterPort, $config.MapPort)) { Write-Step ("port {0} listening={1}" -f $p, (Test-Port $p)) }
    foreach ($p in @(Get-TestProcesses) + @(Get-TestDbProcess)) {
      $proc = Get-Process -Id $p.ProcessId -ErrorAction SilentlyContinue
      if ($proc) { Write-Step ("{0} pid={1} priority={2} cpu_s={3:N1} ws_mb={4:N0}" -f $p.Name, $p.ProcessId, $proc.PriorityClass, $proc.CPU, ($proc.WorkingSet64 / 1MB)) }
    }
  }
}
