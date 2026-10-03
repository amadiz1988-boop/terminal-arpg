# Bounded tests for the Server Control Center (RO Server Manager V1).
# Uses an isolated temporary Production fixture and injected process facts.
# Never starts, stops or restarts any runtime and never touches the real
# Production KRM files. Temporary fixture is removed in finally.
[CmdletBinding()]
param([switch]$BackupOnly, [switch]$BackupReceiptOnly)
$ErrorActionPreference = 'Stop'
$managerDir = Join-Path (Split-Path $PSScriptRoot -Parent) 'server-manager'
Import-Module (Join-Path $managerDir 'RoServerManager.Core.psm1') -Force -DisableNameChecking
Import-Module (Join-Path $managerDir 'RoServerManager.Observability.psm1') -Force -DisableNameChecking

$script:pass = 0; $script:fail = 0
function Check([string]$name, [bool]$cond, [string]$detail = '') {
  if ($cond) { $script:pass++; Write-Host ('PASS {0}' -f $name) }
  else { $script:fail++; Write-Host ('FAIL {0} {1}' -f $name, $detail) }
}

function Invoke-BackupPresentationTests {
  $v = Get-RsmBackupView
  Check 'O1 pending backend disables all mutation' ($v.BackendState -eq 'PENDING' -and -not $v.CanBackup -and -not $v.CanRestoreVerify)
  Check 'O2 five local destinations and three independent restore rows' ($v.Rows.Count -eq 5 -and $v.RestoreRows.Count -eq 3 -and $v.Location -eq 'LOCAL 本機多磁碟')
  Check 'O3 missing receipts never render PASS' ($v.DatabaseText -notmatch 'PASS' -and $v.RestoreText -notmatch 'PASS' -and @($v.Rows | Where-Object { $_.LastSuccessAt -ne '未驗證' -or $_.PathState -ne '待確認' }).Count -eq 0)
  $base = [pscustomobject]@{ Key = 'database-e'; BackupReceiptVerified = $true; BackupVerification = 'PASS'; LastSuccessAt = '2026-10-03T11:00:00Z'; LastSuccessBytes = 2048; Error = ''; ConsistencyReceiptVerified = $false; ConsistencyResult = 'PASS'; RestoreReceiptVerified = $false; RestoreTargetIsolated = $true; RestoreTarget = 'g109_fixture_restore'; RestoreResult = 'PASS'; RestoreVerifiedAt = '2026-10-03T11:01:00Z' }
  function New-BackupRecord([scriptblock]$Change) { $r = $base | ConvertTo-Json | ConvertFrom-Json; if ($Change) { & $Change $r }; return $r }
  function Get-BackupRow($View, [string]$Key = 'database-e') { return ($View.Rows | Where-Object Key -eq $Key | Select-Object -First 1) }
  $v = ConvertTo-RsmBackupView -Records @($base)
  $r = Get-BackupRow $v
  Check 'O4 verified backup shows its own time and size' ($r.LastSuccessAt -eq $base.LastSuccessAt -and $r.Size -match '2.048 bytes' -and $r.Verification -match '^PASS')
  Check 'O5 hash or backup success never proves consistency or restore' ($r.Consistency -eq '未驗證' -and ($v.RestoreRows | Where-Object Key -eq 'database-e').Result -eq '未驗證')
  $v = ConvertTo-RsmBackupView -Records @((New-BackupRecord { param($r) $r.BackupReceiptVerified = $false }))
  Check 'O6 claimed success without trusted receipt is unverified' ((Get-BackupRow $v).LastSuccessAt -eq '未驗證' -and (Get-BackupRow $v).Verification -eq '未驗證')
  $v = ConvertTo-RsmBackupView -Records @((New-BackupRecord { param($r) $r.BackupReceiptVerified = 'true' }))
  Check 'O7 string true is not a verified receipt' ((Get-BackupRow $v).Verification -eq '未驗證')
  $v = ConvertTo-RsmBackupView -Records @((New-BackupRecord { param($r) $r.LastSuccessAt = 'bad-date'; $r.LastSuccessBytes = -1 }))
  Check 'O8 invalid receipt metadata never supplies last success' ((Get-BackupRow $v).LastSuccessAt -eq '未驗證' -and (Get-BackupRow $v).Size -eq '未驗證')
  $v = ConvertTo-RsmBackupView -Records @((New-BackupRecord { param($r) $r.BackupVerification = 'FAIL' }))
  Check 'O9 integrity failure remains separate from successful backup' ((Get-BackupRow $v).Verification -match '^FAIL' -and (Get-BackupRow $v).LastSuccessAt -eq '未驗證')
  $restored = New-BackupRecord { param($r) $r.RestoreReceiptVerified = $true }
  $v = ConvertTo-RsmBackupView -Records @($restored)
  Check 'O10 trusted independent restore receipt renders PASS' (($v.RestoreRows | Where-Object Key -eq 'database-e').Result -match '^PASS' -and ($v.RestoreRows | Where-Object Key -eq 'database-e').Target -eq 'g109_fixture_restore')
  $v = ConvertTo-RsmBackupView -Records @((New-BackupRecord { param($r) $r.RestoreReceiptVerified = $true; $r.RestoreTargetIsolated = $false }))
  Check 'O11 non-isolated target never renders restore PASS' (($v.RestoreRows | Where-Object Key -eq 'database-e').Result -eq '未驗證')
  $v = ConvertTo-RsmBackupView -Records @((New-BackupRecord { param($r) $r.RestoreReceiptVerified = $true; $r.RestoreVerifiedAt = $null }))
  Check 'O12 incomplete restore receipt remains unverified' (($v.RestoreRows | Where-Object Key -eq 'database-e').Result -eq '未驗證')
  $v = ConvertTo-RsmBackupView -Records @($base, $base)
  Check 'O13 duplicate destination data is unknown' ((Get-BackupRow $v).State -eq '未知' -and (Get-BackupRow $v).Verification -eq '未驗證' -and ($v.RestoreRows | Where-Object Key -eq 'database-e').Result -eq '未驗證')
  $failedD = New-BackupRecord { param($r) $r.Key = 'database-d'; $r.BackupReceiptVerified = $false; $r.Error = 'TARGET_UNAVAILABLE' }
  $v = ConvertTo-RsmBackupView -Records @($base, $failedD)
  Check 'O14 per-target failure preserves other target evidence' ((Get-BackupRow $v).Verification -match '^PASS' -and (Get-BackupRow $v 'database-d').Error -eq 'TARGET_UNAVAILABLE' -and (Get-BackupRow $v 'database-c').State -eq '未設定')
  $v = ConvertTo-RsmBackupView -Records @((New-BackupRecord { param($r) $r.ConsistencyReceiptVerified = $true; $r.ConsistencyResult = 'FAIL'; $r.RestoreReceiptVerified = $true; $r.RestoreResult = 'FAIL' }))
  Check 'O15 integrity consistency and actual restore failures stay distinct' ((Get-BackupRow $v).Verification -match '^PASS' -and (Get-BackupRow $v).Consistency -eq 'FAIL' -and ($v.RestoreRows | Where-Object Key -eq 'database-e').Result -match '^FAIL')
}
function Invoke-BackupReceiptTests {
  $repoRoot = Split-Path (Split-Path (Split-Path $PSScriptRoot -Parent) -Parent) -Parent
  $evidence = Join-Path $env:TEMP 'rsm-acceptance'
  if (-not (Test-Path -LiteralPath $evidence)) { [void](New-Item -ItemType Directory -Path $evidence) }
  $fixtureRoot = Join-Path $env:TEMP ('rsm-g109-receipt-' + [guid]::NewGuid().ToString('N'))
  $caseId = Split-Path $fixtureRoot -Leaf
  $planPath = Join-Path $evidence ($caseId + '-plan.json')
  $resultPath = Join-Path $evidence ($caseId + '-result.json')
  @{ schema='storage-plan-v1'; operation='test'; owner='G8L-109'; scope='NON_PRODUCTION'; sourceSha=(git -C $repoRoot rev-parse HEAD); outputRoot=$fixtureRoot; files=@(); extraBytes=33554432; finallyCleanup=$true; maxAttempts=1 } | ConvertTo-Json -Depth 4 | Set-Content -LiteralPath $planPath -Encoding UTF8
  $guardResult = & node (Join-Path $repoRoot 'scripts/storage-budget-guard.mjs') --plan $planPath
  $guardExit = $LASTEXITCODE
  $guardResult | Set-Content -LiteralPath $resultPath -Encoding UTF8
  if ($guardExit -ne 0) { throw 'Receipt fixture storage preflight blocked' }
  Write-Host ('STORAGE_PREFLIGHT_PASS plan={0} result={1}' -f $planPath,$resultPath)
  $roots = @((Join-Path $fixtureRoot 'e'), (Join-Path $fixtureRoot 'd'))
  $files = @($roots | ForEach-Object { Join-Path $_ 'manifest.json' })
  try {
    foreach ($root in $roots) { [void](New-Item -ItemType Directory -Path $root) }
    $data = [pscustomobject]@{ schema='backup-run-v1'; id='fixture-run'; sourceSha='dc939888e3c51a31654e4aeae1448995216b1852'; mode='EXECUTE'; evidenceClass='FILE_FIXTURE_ONLY'; status='COMPLETED'; error=$null; startedAt='2026-10-03T13:00:00Z'; completedAt='2026-10-03T13:00:01Z'; backup='FILE_FIXTURE_PASS'; restore='NOT_VERIFIED'; retention='OFF'; offsite=$false; consistency='NOT_MEASURED'; cleanup='OWN_STAGING_REMOVED'; capabilities=[pscustomobject]@{nativeBackup=$false;databaseRestore=$false;persistentJobStatus=$false}; targets=@([pscustomobject]@{kind='database';root=$roots[0];locality='LOCAL_ONLY';status='HASH_VERIFIED';bytes=8;sha256=('a'*64);startedAt='2026-10-03T13:00:00Z';completedAt='2026-10-03T13:00:01Z'}); artifacts=@() }
    function Save-Receipt($Value) { $Value | ConvertTo-Json -Depth 12 | Set-Content -LiteralPath $files[0] -Encoding UTF8 }
    function Clone-Receipt([scriptblock]$Change) { $copy=$data | ConvertTo-Json -Depth 12 | ConvertFrom-Json; & $Change $copy; return $copy }
    Save-Receipt $data
    $receipt = Read-RsmBackupReceipt $roots[0]
    $record = ConvertTo-RsmBackupReceiptRecord $receipt 'database-e' $roots[0] 'fixture-run'
    $view = ConvertTo-RsmBackupView -Records @($record)
    $row = $view.Rows | Where-Object Key -eq 'database-e'
    Check 'P1 pinned fixture receipt stays explicitly fixture and unprotected' ($receipt.State -eq 'READABLE' -and $row.State -match '檔案 fixture' -and $row.Verification -match '^HASH_VERIFIED' -and $row.LastSuccessAt -eq '未驗證' -and $row.Consistency -match '^未驗證' -and $view.RestoreText -notmatch 'PASS' -and -not $view.CanBackup)
    Check 'P2 missing manifest is NOT_RUN' ((Read-RsmBackupReceipt $roots[1]).State -eq 'NOT_RUN')
    Save-Receipt (Clone-Receipt {param($x) $x.schema='unknown'})
    Check 'P3 unknown schema is UNKNOWN READ_ERROR' ((Read-RsmBackupReceipt $roots[0]).State -eq 'UNKNOWN' -and (Read-RsmBackupReceipt $roots[0]).Error -eq 'READ_ERROR')
    [IO.File]::WriteAllText($files[0],'{bad json')
    Check 'P4 malformed JSON is UNKNOWN' ((Read-RsmBackupReceipt $roots[0]).State -eq 'UNKNOWN')
    Save-Receipt (Clone-Receipt {param($x) $x.capabilities.nativeBackup='false'})
    Check 'P5 string capabilities never authorize actions' ((Read-RsmBackupReceipt $roots[0]).State -eq 'UNKNOWN')
    Save-Receipt (Clone-Receipt {param($x) $x.targets[0].bytes='8'})
    Check 'P6 numeric strings are rejected' ((Read-RsmBackupReceipt $roots[0]).State -eq 'UNKNOWN')
    Save-Receipt (Clone-Receipt {param($x) $x.targets[0].bytes=9007199254740992})
    Check 'P7 unsafe integer bytes are rejected' ((Read-RsmBackupReceipt $roots[0]).State -eq 'UNKNOWN')
    Save-Receipt (Clone-Receipt {param($x) $x.targets[0].sha256='not-a-hash'})
    Check 'P8 invalid digest is rejected' ((Read-RsmBackupReceipt $roots[0]).State -eq 'UNKNOWN')
    Save-Receipt (Clone-Receipt {param($x) $x.targets[0].completedAt='yesterday'})
    Check 'P9 invalid ISO time is rejected' ((Read-RsmBackupReceipt $roots[0]).State -eq 'UNKNOWN')
    Save-Receipt $data
    $receipt=Read-RsmBackupReceipt $roots[0]
    Check 'P10 receipt cannot claim another target or batch' ((ConvertTo-RsmBackupReceiptRecord $receipt 'database-e' $roots[1] 'fixture-run').ReceiptState -eq 'UNKNOWN' -and (ConvertTo-RsmBackupReceiptRecord $receipt 'database-e' $roots[0] 'other-run').ReceiptState -eq 'UNKNOWN')
    $partial = Clone-Receipt {param($x) $x.status='FAILED'; $x.error='TARGET_UNAVAILABLE'; $x.completedAt=$null; $x.targets+= [pscustomobject]@{kind='database';root=$roots[1];locality='LOCAL_ONLY';status='FAILED';bytes=$null;sha256=$null;startedAt='2026-10-03T13:00:00Z';completedAt=$null} }
    Save-Receipt $partial; $partial | ConvertTo-Json -Depth 12 | Set-Content -LiteralPath $files[1] -Encoding UTF8
    $records=@((ConvertTo-RsmBackupReceiptRecord (Read-RsmBackupReceipt $roots[0]) 'database-e' $roots[0] 'fixture-run'),(ConvertTo-RsmBackupReceiptRecord (Read-RsmBackupReceipt $roots[1]) 'database-d' $roots[1] 'fixture-run'))
    $view=ConvertTo-RsmBackupView -Records $records
    Check 'P11 partial failure retains each target and overall FAILED' (($view.Rows | Where-Object Key -eq 'database-e').Verification -match '^HASH_VERIFIED' -and ($view.Rows | Where-Object Key -eq 'database-e').State -match '整體 FAILED' -and ($view.Rows | Where-Object Key -eq 'database-d').State -match '^FAILED' -and $view.RestoreText -notmatch 'PASS')
    $blocked=Clone-Receipt {param($x) $x.id=$null; $x.sourceSha=$null; $x.status='BLOCKED'; $x.mode='DRY_RUN'; $x.backup='NOT_RUN'; $x.completedAt=$null; $x.targets=@(); $x.artifacts=@() }
    Check 'P12 null fields and empty arrays are valid blocked metadata' (Test-RsmBackupReceiptData $blocked)
    Save-Receipt (Clone-Receipt {param($x) $x.targets[0].sha256=$null})
    Check 'P13 HASH_VERIFIED with incomplete metadata is rejected' ((Read-RsmBackupReceipt $roots[0]).State -eq 'UNKNOWN')
    Save-Receipt (Clone-Receipt {param($x) $x.capabilities.databaseRestore=$true})
    Check 'P14 unadmitted restore capability is rejected' ((Read-RsmBackupReceipt $roots[0]).State -eq 'UNKNOWN')
    Save-Receipt $data
    $stream=[IO.File]::Open($files[0],[IO.FileMode]::Open,[IO.FileAccess]::Write)
    try { $stream.SetLength(16MB+1) } finally { $stream.Dispose() }
    Check 'P15 receipt over 16 MiB is rejected before parsing' ((Read-RsmBackupReceipt $roots[0]).State -eq 'UNKNOWN')
    Save-Receipt (Clone-Receipt {param($x) $x.targets[0].root='C:\bad' + [char]0 })
    Check 'P16 invalid root cannot escape as a renderer exception' ((Read-RsmBackupReceipt $roots[0]).State -eq 'UNKNOWN')
    $nested=Clone-Receipt {param($x) $x.artifacts=@([pscustomobject]@{kind='database';snapshotId=('b'*64);sha256=('c'*64);bytes=8;files=@([pscustomobject]@{path='config';bytes=8;sha256=('d'*64)});payload=[pscustomobject]@{bytes=4;sha256=('e'*64)};metadata=[pscustomobject]@{engines=@('InnoDB');tableCount=1;estimatedBytes=4};integrity='FILE_FIXTURE_ONLY';consistency='INNODB_SNAPSHOT_DDL_NOT_VERIFIED';destinations=@([pscustomobject]@{root=$roots[0];locality='LOCAL_ONLY';status='HASH_VERIFIED';bytes=8;sha256=('a'*64);startedAt='2026-10-03T13:00:00Z';completedAt='2026-10-03T13:00:01Z'})}) }
    Save-Receipt $nested
    Check 'P17 nested G31 artifact payload metadata and destinations are readable' ((Read-RsmBackupReceipt $roots[0]).State -eq 'READABLE')
    $nested.artifacts[0].payload.bytes='4'; Save-Receipt $nested
    Check 'P18 invalid nested payload type is UNKNOWN' ((Read-RsmBackupReceipt $roots[0]).State -eq 'UNKNOWN')
  } finally {
    $expected=[IO.Path]::GetFullPath($fixtureRoot)
    foreach ($file in $files) {
      if (Test-Path -LiteralPath $file) {
        $resolved=[IO.Path]::GetFullPath((Resolve-Path -LiteralPath $file).ProviderPath)
        if (-not $resolved.StartsWith($expected + [IO.Path]::DirectorySeparatorChar,[StringComparison]::OrdinalIgnoreCase) -or (Get-Item -LiteralPath $resolved).Attributes -band [IO.FileAttributes]::ReparsePoint) { throw 'Receipt fixture cleanup containment failed' }
        Remove-Item -LiteralPath $resolved -ErrorAction Stop
      }
    }
    foreach ($root in @($roots) + @($fixtureRoot)) {
      if (Test-Path -LiteralPath $root) {
        if (@(Get-ChildItem -LiteralPath $root -Force).Count -ne 0) { throw ('Receipt fixture cleanup unexpected content: ' + $root) }
        Remove-Item -LiteralPath $root -ErrorAction Stop
      }
    }
    if (Test-Path -LiteralPath $fixtureRoot) { throw ('Receipt fixture remains: ' + $fixtureRoot) }
    Write-Host ('FIXTURE_CLEANUP=PASS path={0}' -f $fixtureRoot)
  }
}
if ($BackupReceiptOnly) {
  Invoke-BackupReceiptTests
  Write-Host ('BACKUP_RECEIPT_RESULT pass={0} fail={1}; FILE_FIXTURE_ONLY; no backup runner used' -f $script:pass, $script:fail)
  if ($script:fail -gt 0) { exit 1 }; exit 0
}
if ($BackupOnly) {
  Invoke-BackupPresentationTests
  Write-Host ('BACKUP_RENDERER_RESULT pass={0} fail={1}; no filesystem fixture or backup runner used' -f $script:pass, $script:fail)
  if ($script:fail -gt 0) { exit 1 }
  exit 0
}

$fixture = Join-Path $env:TEMP ('rsm-test-' + [guid]::NewGuid().ToString('N'))
try {
  $ops = Join-Path $fixture 'ops\ro-stack'
  $runtime = Join-Path $fixture '.local\ro-stack'
  $rathena = Join-Path $runtime 'rathena'
  foreach ($d in @($ops, $rathena, (Join-Path $runtime 'dashboard'), (Join-Path $runtime 'logs'), (Join-Path $runtime 'production-deployment-lease'), (Join-Path $runtime 'krm-transactions\TX1'))) { New-Item -ItemType Directory -Force -Path $d | Out-Null }
  foreach ($f in @('ro-stack.ps1', 'dashboard-service.ps1', 'dashboard.mjs')) { Set-Content -LiteralPath (Join-Path $ops $f) -Value '# fixture' }
  foreach ($f in @('login-server.exe', 'char-server.exe', 'map-server.exe')) { Set-Content -LiteralPath (Join-Path $rathena $f) -Value 'fixture' }
  Set-Content -LiteralPath (Join-Path $ops 'stack.config.psd1') -Value "@{ MariaDbService = 'GhostIslandROMariaDB'; MariaDbPort = 3307; LoginPort = 6901; CharacterPort = 6122; MapPort = 5122 }"
  $cfg = Get-RsmConfig -ProductionRoot $fixture

  function Write-Json($path, $obj) { $obj | ConvertTo-Json -Depth 6 | Set-Content -LiteralPath $path -Encoding UTF8 }
  function Set-Krm([string]$leaseStatus, [string]$pending, [string]$journalStatus) {
    $leasePath = $cfg.LeasePath
    if ($leaseStatus) { Write-Json $leasePath @{ transaction_id = 'TX1'; status = $leaseStatus; fencing_generation = 17 } } else { Remove-Item -LiteralPath $leasePath -Force -ErrorAction SilentlyContinue }
    $state = @{ deployment_lease = $(if ($leaseStatus) { $leaseStatus } else { 'NONE' }); pending_krm_transaction = $pending; fencing_generation = 17
      latest_deployment_transaction_state = @{ transaction_id = 'TX1'; fence = 17; journal_path = '.local/ro-stack/krm-transactions/TX1/journal.json' } }
    Write-Json $cfg.DeploymentStatePath $state
    Write-Json (Join-Path $runtime 'krm-transactions\TX1\journal.json') @{ transaction_id = 'TX1'; status = $journalStatus; revision = 2 }
  }
  function New-Facts {
    param([string[]]$Running = @('mariadb', 'login', 'char', 'map', 'dashboard'), [object[]]$Extra = @(), [object[]]$ExtraListeners = @(), [bool]$Admin = $true,
      [object]$DashState = $null, [hashtable]$PidInfo = @{}, [object]$StackState = $null, [string]$DbStatus = $null)
    $procs = @(); $listen = @()
    $spec = @{ login = @('login-server.exe', $cfg.LoginExe, 6901, 101); char = @('char-server.exe', $cfg.CharExe, 6122, 102); map = @('map-server.exe', $cfg.MapExe, 5122, 103) }
    foreach ($k in @('login', 'char', 'map')) {
      if ($Running -contains $k) {
        $s = $spec[$k]
        $procs += [pscustomobject]@{ Name = $s[0]; ProcessId = $s[3]; ExecutablePath = $s[1]; CommandLine = $s[1] }
        $listen += [pscustomobject]@{ LocalAddress = '0.0.0.0'; LocalPort = $s[2]; OwningProcess = $s[3] }
      }
    }
    if ($Running -contains 'dashboard') {
      $procs += [pscustomobject]@{ Name = 'node.exe'; ProcessId = 104; ExecutablePath = 'C:\node\node.exe'; CommandLine = ('"C:\node\node.exe" {0}' -f $cfg.DashboardEntry) }
      $listen += [pscustomobject]@{ LocalAddress = '127.0.0.1'; LocalPort = 8788; OwningProcess = 104 }
    }
    $db = [pscustomobject]@{ Exists = $true; Status = 'Stopped'; StartMode = 'Manual'; ProcessId = 0 }
    if ($Running -contains 'mariadb') {
      $db = [pscustomobject]@{ Exists = $true; Status = 'Running'; StartMode = 'Manual'; ProcessId = 105 }
      $listen += [pscustomobject]@{ LocalAddress = '127.0.0.1'; LocalPort = 3307; OwningProcess = 105 }
    }
    if ($DbStatus -eq 'Missing') { $db = [pscustomobject]@{ Exists = $false; Status = 'Missing'; StartMode = ''; ProcessId = 0 } }
    $none = [pscustomobject]@{ Exists = $false; Ok = $false; Value = $null; Error = $null }
    $ds = $none; if ($DashState) { $ds = [pscustomobject]@{ Exists = $true; Ok = $true; Value = $DashState; Error = $null } }
    $ss = $none; if ($StackState) { $ss = [pscustomobject]@{ Exists = $true; Ok = $true; Value = $StackState; Error = $null } }
    return [pscustomobject]@{ Processes = @($procs + $Extra); Listeners = @($listen + $ExtraListeners); MariaDb = $db; StackState = $ss; DashboardState = $ds; Lock = $none; PidInfo = $PidInfo; IsAdmin = $Admin; CollectedAt = (Get-Date) }
  }
  function Get-Policy($facts) {
    $snap = Get-RsmSnapshot -Config $cfg -Facts $facts
    return [pscustomobject]@{ Snapshot = $snap; Policy = (Get-RsmActionPolicy $snap (Get-RsmKrmGuard -Config $cfg) (Test-RsmConfigPaths $cfg)) }
  }

  # A. Path resolution
  $paths = Test-RsmConfigPaths $cfg
  Check 'A1 path resolution all required present' $paths.Ok
  Check 'A2 ro-stack entry resolved under ops\ro-stack' ($cfg.RoStackScript -eq (Join-Path $cfg.OpsRoot 'ro-stack.ps1') -and $cfg.OpsRoot.EndsWith('\ops\ro-stack') -and $cfg.LoginExe.EndsWith('\.local\ro-stack\rathena\login-server.exe'))
  Check 'A3 stack.config.psd1 read' ($cfg.StackConfigSource -eq 'stack.config.psd1' -and $cfg.Ports.Map -eq 5122)

  Set-Krm $null $null 'FINALIZED'

  # B. MariaDB detection
  $s = (Get-Policy (New-Facts)).Snapshot
  Check 'B1 MariaDB running with listener' ($s.Components.mariadb.State -eq 'RUNNING' -and $s.Components.mariadb.Pids[0] -eq 105)
  $s = (Get-Policy (New-Facts -Running @('login', 'char', 'map', 'dashboard'))).Snapshot
  Check 'B2 MariaDB stopped' ($s.Components.mariadb.State -eq 'STOPPED')
  $s = (Get-Policy (New-Facts -DbStatus 'Missing')).Snapshot
  Check 'B3 MariaDB service missing is ABNORMAL' ($s.Components.mariadb.State -eq 'ABNORMAL')

  # C. login/char/map PID detection
  $s = (Get-Policy (New-Facts)).Snapshot
  Check 'C1 login/char/map PIDs' ($s.Components.login.Pids[0] -eq 101 -and $s.Components.char.Pids[0] -eq 102 -and $s.Components.map.Pids[0] -eq 103)
  Check 'C2 overall HEALTHY' ($s.Overall -eq 'HEALTHY')
  $foreignMap = [pscustomobject]@{ Name = 'map-server.exe'; ProcessId = 201; ExecutablePath = 'D:\other\map-server.exe'; CommandLine = '' }
  $s = (Get-Policy (New-Facts -Running @('mariadb', 'login', 'char', 'dashboard') -Extra @($foreignMap))).Snapshot
  Check 'C3 non-canonical map path is ABNORMAL' ($s.Components.map.State -eq 'ABNORMAL')
  $loginNoPort = New-Facts
  $loginNoPort.Listeners = @($loginNoPort.Listeners | Where-Object { $_.LocalPort -ne 6901 })
  $s = (Get-Policy $loginNoPort).Snapshot
  Check 'C4 process without port is STARTING (port is readback only)' ($s.Components.login.State -eq 'STARTING')

  # D. Dashboard detection
  $s = (Get-Policy (New-Facts)).Snapshot
  Check 'D1 dashboard canonical node on 8788' ($s.Components.dashboard.State -eq 'RUNNING' -and $s.Components.dashboard.Pids[0] -eq 104)
  $pidInfo = @{ '999' = [pscustomobject]@{ Alive = $true; Name = 'node.exe'; ExecutablePath = 'C:\x\node.exe'; CommandLine = 'node other-tool.js' } }
  $r = Get-Policy (New-Facts -Running @('mariadb', 'login', 'char', 'map') -DashState ([pscustomobject]@{ pid = 999 }) -PidInfo $pidInfo)
  Check 'D2 dashboard state PID reused by foreign process detected' $r.Snapshot.DashboardStateForeign
  Check 'D3 foreign dashboard state blocks start/stop' (-not $r.Policy.CanStart -and -not $r.Policy.CanStop)

  # E. OpenKore count
  $perl = [pscustomobject]@{ Name = 'perl.exe'; ProcessId = 301; ExecutablePath = 'C:\ok\perl.exe'; CommandLine = 'perl openkore.pl' }
  $s = (Get-Policy (New-Facts -Extra @($perl))).Snapshot
  Check 'E1 OpenKore count = 1' ($s.OpenKoreCount -eq 1 -and $s.Components.openkore.State -eq 'PRESENT')
  Check 'E2 OpenKore present is not HEALTHY' ($s.Overall -ne 'HEALTHY')
  Check 'E3 OpenKore zero when absent' ((Get-Policy (New-Facts)).Snapshot.OpenKoreCount -eq 0)

  # F. Duplicate runtime detection
  $dupMap = [pscustomobject]@{ Name = 'map-server.exe'; ProcessId = 202; ExecutablePath = $cfg.MapExe; CommandLine = '' }
  $r = Get-Policy (New-Facts -Extra @($dupMap))
  Check 'F1 duplicate map detected' ($r.Snapshot.Components.map.State -eq 'DUPLICATE' -and $r.Snapshot.Overall -eq 'DUPLICATE')
  Check 'F2 duplicate blocks Start/Restart' (-not $r.Policy.CanStart -and -not $r.Policy.CanRestart)
  $r = Get-Policy (New-Facts -ExtraListeners @([pscustomobject]@{ LocalAddress = '0.0.0.0'; LocalPort = 3307; OwningProcess = 777 }))
  Check 'F3 second MariaDB listener is DUPLICATE' ($r.Snapshot.Components.mariadb.State -eq 'DUPLICATE')

  # G. KRM guard
  $krmFiles = @($cfg.DeploymentStatePath, (Join-Path $runtime 'krm-transactions\TX1\journal.json'))
  Set-Krm 'ACTIVE' 'TX1' 'APPLIED'
  $hashBefore = @(($krmFiles + $cfg.LeasePath) | ForEach-Object { (Get-FileHash -LiteralPath $_).Hash })
  $g = Get-RsmKrmGuard -Config $cfg
  Check 'G1 ACTIVE lease + APPLIED journal blocks' ($g.Blocked -and $g.LeaseStatus -eq 'ACTIVE' -and $g.JournalStatus -eq 'APPLIED' -and $g.Fence -eq 17)
  $r = Get-Policy (New-Facts)
  Check 'G2 healthy runtime + active tx = DEPLOYMENT_ACTIVE' ($r.Policy.GuardMode -eq 'DEPLOYMENT_ACTIVE')
  Check 'G3 Stop disabled during active tx' (-not $r.Policy.CanStop)
  Check 'G4 Restart disabled during active tx' (-not $r.Policy.CanRestart)
  $r = Get-Policy (New-Facts -Running @())
  Check 'G5 down runtime + active tx = RECOVERY_REQUIRED, Start disabled' ($r.Policy.GuardMode -eq 'RECOVERY_REQUIRED' -and -not $r.Policy.CanStart)
  $hashAfter = @(($krmFiles + $cfg.LeasePath) | ForEach-Object { (Get-FileHash -LiteralPath $_).Hash })
  Check 'G6 guard never writes KRM files' ((Compare-Object $hashBefore $hashAfter).Count -eq 0)
  Set-Krm $null $null 'FINALIZED'
  $r = Get-Policy (New-Facts)
  Check 'G7 FINALIZED and no lease = CLEAR' ($r.Policy.GuardMode -eq 'CLEAR' -and $r.Policy.CanStop -and $r.Policy.CanRestart)
  Set-Krm $null $null 'APPLIED'
  Check 'G8 latest journal non-terminal still blocks' ((Get-RsmKrmGuard -Config $cfg).Blocked)
  Set-Krm $null $null 'FINALIZED'
  Set-Content -LiteralPath $cfg.LeasePath -Value '{broken'
  $g = Get-RsmKrmGuard -Config $cfg
  Check 'G9 corrupt lease is fail-closed UNKNOWN' ($g.Blocked -and $g.Unknown)
  Remove-Item -LiteralPath $cfg.LeasePath -Force
  Remove-Item -LiteralPath $cfg.DeploymentStatePath -Force
  $g = Get-RsmKrmGuard -Config $cfg
  Check 'G10 missing deployment state is fail-closed UNKNOWN' ($g.Blocked -and $g.Unknown)
  Set-Krm $null 'TX2' 'FINALIZED'
  $g = Get-RsmKrmGuard -Config $cfg
  Check 'G11 pending tx without journal is fail-closed' ($g.Blocked -and $g.Unknown)
  Set-Krm $null $null 'FINALIZED'

  # H. Dry-run Start sequence
  $stale = [pscustomobject]@{ startedAt = 1; processes = @([pscustomobject]@{ name = 'login'; id = 4242; path = $cfg.LoginExe }) }
  $snap = Get-RsmSnapshot -Config $cfg -Facts (New-Facts -Running @() -StackState $stale -PidInfo @{ '4242' = [pscustomobject]@{ Alive = $false; Name = ''; ExecutablePath = ''; CommandLine = '' } })
  $plan = Get-RsmStartPlan $cfg $snap
  Check 'H1 start order after reboot' ((($plan | ForEach-Object { $_.Id }) -join ',') -eq 'stack-clear-stale,stack-start,dashboard-start,verify-health')
  Check 'H2 start uses ro-stack.ps1 start then dashboard-service.ps1 start' ($plan[1].Script -eq $cfg.RoStackScript -and $plan[1].Arguments[0] -eq 'start' -and $plan[2].Script -eq $cfg.DashboardScript)
  $plan = Get-RsmStartPlan $cfg (Get-RsmSnapshot -Config $cfg -Facts (New-Facts))
  Check 'H3 idempotent: running services are SKIP' ($plan[0].Skip -and $plan[1].Skip -and $plan[0].Id -eq 'stack-start')
  $lines = New-Object System.Collections.Generic.List[string]
  $ok = Invoke-RsmPlanSteps -Config $cfg -Plan (Get-RsmStartPlan $cfg $snap) -Log { param($l) $lines.Add($l) } -DryRun
  Check 'H4 dry-run start executes nothing' ($ok -and @($lines | Where-Object { $_ -match 'DRY-RUN' }).Count -eq 4 -and @($lines | Where-Object { $_ -match '開始：' }).Count -eq 0)
  $healthyPolicy = (Get-Policy (New-Facts)).Policy
  Check 'H5 Start disabled when already HEALTHY' (-not $healthyPolicy.CanStart -and [bool]$healthyPolicy.StartNote)

  # I. Dry-run Stop sequence
  $plan = Get-RsmStopPlan $cfg (Get-RsmSnapshot -Config $cfg -Facts (New-Facts))
  Check 'I1 stop order Dashboard -> map/char/login -> MariaDB' ((($plan | ForEach-Object { $_.Id }) -join ',') -eq 'dashboard-stop,stack-stop,mariadb-stop,verify-stopped')
  Check 'I2 stop uses canonical ro-stack.ps1 stop -StopDatabase' (($plan[1].Arguments -join ' ') -eq 'stop -StopDatabase')
  $lines = New-Object System.Collections.Generic.List[string]
  $ok = Invoke-RsmPlanSteps -Config $cfg -Plan $plan -Log { param($l) $lines.Add($l) } -DryRun
  Check 'I3 dry-run stop executes nothing' ($ok -and @($lines | Where-Object { $_ -match 'DRY-RUN' }).Count -eq 4)
  $restartPreview = Get-RsmStartPlan $cfg (Get-RsmAllStoppedSnapshot (Get-RsmSnapshot -Config $cfg -Facts (New-Facts)))
  Check 'I4 restart preview starts everything after stop' (@($restartPreview | Where-Object { $_.Skip }).Count -eq 0)

  # J. Missing executable/script -> clear error
  Remove-Item -LiteralPath $cfg.MapExe -Force
  $paths = Test-RsmConfigPaths $cfg
  Check 'J1 missing map-server.exe reported' (-not $paths.Ok -and ($paths.Missing | ForEach-Object { $_.Name }) -contains 'map-server.exe')
  $p = Get-RsmActionPolicy (Get-RsmSnapshot -Config $cfg -Facts (New-Facts -Running @())) (Get-RsmKrmGuard -Config $cfg) $paths
  Check 'J2 missing file blocks with readable message' (-not $p.CanStart -and (@($p.Blockers) -join ' ') -match 'map-server.exe')
  $res = Invoke-RsmCanonicalScript -Path (Join-Path $ops 'does-not-exist.ps1') -Arguments @('start')
  Check 'J3 missing script returns clear error without running' (-not $res.Ok -and $res.Error -match 'does-not-exist.ps1')
  Set-Content -LiteralPath $cfg.MapExe -Value 'fixture'

  # K. Dashboard link
  Check 'K1 Open Player Web URL' ((Get-RsmDashboardUrl $cfg) -eq 'http://127.0.0.1:8788')

  # Admin gate
  $p = (Get-Policy (New-Facts -Running @() -Admin $false)).Policy
  Check 'ADMIN1 non-elevated cannot start/stop' (-not $p.CanStart -and (@($p.Blockers) -join ' ') -match '系統管理員')

  # L. Desktop shortcut installer dry-run
  $desk = Join-Path $fixture 'desktop'; New-Item -ItemType Directory -Force -Path $desk | Out-Null
  $installer = Join-Path $managerDir 'Install-RoServerManager.ps1'
  $out = & $installer -Action InstallShortcut -DryRun -DesktopPath $desk 6>&1 | Out-String
  Check 'L1 shortcut dry-run writes nothing' (@(Get-ChildItem -LiteralPath $desk).Count -eq 0 -and $out -match 'DRY-RUN no file written')
  $taskName = 'GhostIslandRO-ServerManager-AutoStart-TEST-' + [guid]::NewGuid().ToString('N').Substring(0, 8)
  $out = & $installer -Action EnableAutoStart -DryRun -TaskName $taskName 6>&1 | Out-String
  Check 'L2 auto-start dry-run registers nothing' ((-not (Get-ScheduledTask -TaskName $taskName -ErrorAction SilentlyContinue)) -and $out -match 'Headless -Action StartAll')

  # M. Observability seam
  $none = Get-RsmG8L31Status -ServiceLookup { param($n) $null }
  Check 'M1 G8L-31 NOT_DEPLOYED when services absent' ($none.Status -eq 'NOT_DEPLOYED')
  $all = Get-RsmG8L31Status -ServiceLookup { param($n) [pscustomobject]@{ Status = 'Running' } }
  $providers = Get-RsmObservabilityProviders $all
  Check 'M2 G8L-31 running still keeps BASIC_WINDOWS active until adapter patch' ($all.Status -eq 'AVAILABLE_ADAPTER_PENDING' -and (Get-RsmActiveObservabilityProvider $providers).Id -eq 'BASIC_WINDOWS')
  $view = Get-RsmMonitoringView -Config $cfg -Snapshot (Get-RsmSnapshot -Config $cfg -Facts (New-Facts -Running @())) -G8L31 $none -SkipHttp
  $phText = ($view.Placeholders | ForEach-Object { '{0}={1}' -f $_.Label, $_.Text }) -join ';'
  Check 'M3 placeholders honest, no fake PASS' ($phText -match 'Prometheus=\[Not installed\]' -and $phText -match 'Crash Dumps=\[Unavailable until G8L-31\]' -and $phText -notmatch 'PASS')
  Check 'M4 AUTO_RECOVERY OFF' ($view.AutoRecovery -eq 'OFF')

  # N. Deployment monitor tab (read-only presentation of the G104 read model)
  $base = [pscustomobject]@{ schema_version = 'krm-deployment-monitor-v1'; observed_at = '2026-10-03T00:00:00Z'; product_drift = 'CLOSED'; product_success = $true; errors = @(); runners = @()
    transaction = [pscustomobject]@{ id = 'TX1'; status = 'FINALIZED'; revision = 3; fence = 17; lease_present = $false; pending_present = $false; recovery_required = $false }
    phases = @([pscustomobject]@{ id = 'admission'; status = 'RECEIPT_BOUND_COMPLETE' })
    last_successful_product = [pscustomobject]@{ id = 'TX1'; verified = $true; receipt = [pscustomobject]@{ sha256 = ('A' * 64) } }
    anchors = [pscustomobject]@{ state = [pscustomobject]@{ path = '.local/x.json'; present = $true; sha256 = ('B' * 64) } } }
  function New-DeployResult($mutate) { $j = $base | ConvertTo-Json -Depth 8 | ConvertFrom-Json; if ($mutate) { & $mutate $j }; [pscustomobject]@{ Ok = $true; Data = $j; Error = $null } }
  $v = ConvertTo-RsmDeploymentView (New-DeployResult $null)
  Check 'N1 normal finalized product = IDLE' ($v.Level -eq 'IDLE' -and $v.Text -match '收據驗證：是')
  $v = ConvertTo-RsmDeploymentView (New-DeployResult { param($j) $j.runners = @([pscustomobject]@{ status = 'RUNNING'; run_id = 'r1'; heartbeat = [pscustomobject]@{ at = 't' } }) })
  Check 'N2 running runner shown without liveness claim' ($v.Level -eq 'RUNNING' -and $v.Text -match '沒有探測程序是否存活')
  $v = ConvertTo-RsmDeploymentView (New-DeployResult { param($j) $j.errors = @('JOURNAL_UNVERIFIED'); $j.transaction.status = 'UNKNOWN'; $j.product_success = $false })
  Check 'N3 read-model errors = UNKNOWN with blocker listed' ($v.Level -eq 'UNKNOWN' -and $v.Text -match 'JOURNAL_UNVERIFIED')
  $v = ConvertTo-RsmDeploymentView (New-DeployResult { param($j) $j.transaction.recovery_required = $true })
  Check 'N4 recovery_required = ATTENTION' ($v.Level -eq 'ATTENTION')
  $v = ConvertTo-RsmDeploymentView (New-DeployResult { param($j) $j.transaction.status = 'APPLIED'; $j.transaction.lease_present = $true })
  Check 'N5 open transaction = ACTIVE' ($v.Level -eq 'ACTIVE')
  $v = ConvertTo-RsmDeploymentView (New-DeployResult { param($j) $j.runners = @([pscustomobject]@{ status = 'EXITED'; run_id = 'r1'; exit_code = 0 }); $j.product_success = $false; $j.last_successful_product.verified = $false })
  Check 'N6 runner exit 0 without product success is not reported as success' ($v.Level -eq 'UNKNOWN')
  $res = Get-RsmDeploymentMonitor -Config $cfg -BridgePath (Join-Path $fixture 'missing.mjs')
  Check 'N7 missing bridge = UNKNOWN read failure' (-not $res.Ok -and (ConvertTo-RsmDeploymentView $res).Level -eq 'UNKNOWN')
  $bad = Join-Path $fixture 'bad.mjs'; Set-Content -LiteralPath $bad -Value "process.stdout.write('not json')"
  $res = Get-RsmDeploymentMonitor -Config $cfg -BridgePath $bad
  Check 'N8 non-JSON bridge output = error' (-not $res.Ok -and $res.Error -eq 'OUTPUT_NOT_JSON')
  $slow = Join-Path $fixture 'slow.mjs'; Set-Content -LiteralPath $slow -Value 'setTimeout(() => {}, 10000)'
  $res = Get-RsmDeploymentMonitor -Config $cfg -BridgePath $slow -TimeoutSec 1
  Check 'N9 hung reader times out as error' (-not $res.Ok -and $res.Error -match 'TIMEOUT')
  $before = @(Get-ChildItem -LiteralPath $runtime -Recurse -File | ForEach-Object { '{0}={1}' -f $_.FullName, (Get-FileHash -LiteralPath $_.FullName).Hash })
  $res = Get-RsmDeploymentMonitor -Config $cfg -RunnerRoot (Join-Path $fixture 'no-runs')
  $after = @(Get-ChildItem -LiteralPath $runtime -Recurse -File | ForEach-Object { '{0}={1}' -f $_.FullName, (Get-FileHash -LiteralPath $_.FullName).Hash })
  Check 'N10 real G104 read model on incomplete fixture = UNKNOWN' ($res.Ok -and $res.Data.transaction.status -eq 'UNKNOWN' -and (@($res.Data.errors) -contains 'REQUIRED_DEPLOYMENT_EVIDENCE_ABSENT') -and (ConvertTo-RsmDeploymentView $res).Level -eq 'UNKNOWN')
  Check 'N11 read model writes nothing' ((Compare-Object $before $after).Count -eq 0 -and -not (Test-Path -LiteralPath (Join-Path $fixture 'no-runs')))
  Invoke-BackupPresentationTests
  Invoke-BackupReceiptTests
} finally {
  Remove-Item -LiteralPath $fixture -Recurse -Force -ErrorAction SilentlyContinue
  if (Test-Path -LiteralPath $fixture) { Write-Host ('FIXTURE_CLEANUP_FAILED {0}' -f $fixture) }
}
Write-Host ('RESULT pass={0} fail={1}' -f $script:pass, $script:fail)
if ($script:fail -gt 0) { exit 1 }
exit 0
