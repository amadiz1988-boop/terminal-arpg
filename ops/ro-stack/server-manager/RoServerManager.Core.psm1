# Ghost Island RO Server Manager core.
# Read-only status collection, KRM deployment guard, deterministic plans, and
# thin wrappers around the canonical Production entrypoints:
#   ops\ro-stack\ro-stack.ps1          (MariaDB service + login/char/map)
#   ops\ro-stack\dashboard-service.ps1 (Dashboard 8788)
#   Windows service GhostIslandROMariaDB
# This module never launches login/char/map/node/mysqld directly and never
# writes KRM lease, pending, journal, fence, receipt or deployment state.
Set-StrictMode -Version 2.0
$ErrorActionPreference = 'Stop'

$script:DefaultProductionRoot = 'C:\Users\Administrator\ghost-island-production\ro-stack'
$script:TerminalJournalStates = @('FINALIZED', 'ABORTED', 'FAILED_CLOSED', 'ROLLED_BACK', 'SUPERSEDED')
# Same OpenKore rule as the canonical deploy gate (deploy-dashboard-manifest.ps1).
$script:OpenKoreProcessNames = @('start.exe', 'perl.exe', 'openkore.exe')
$script:ComponentOrder = @('mariadb', 'login', 'char', 'map', 'dashboard', 'openkore')

function Get-RsmDefaultProductionRoot { return $script:DefaultProductionRoot }

function Get-RsmDashboardUrl {
  param([object]$Config)
  $port = 8788
  if ($Config) { $port = [int]$Config.Ports.Dashboard }
  return ('http://127.0.0.1:{0}' -f $port)
}

function Get-RsmConfig {
  [CmdletBinding()]
  param([string]$ProductionRoot = $script:DefaultProductionRoot)
  $root = [IO.Path]::GetFullPath($ProductionRoot)
  $ops = Join-Path $root 'ops\ro-stack'
  $runtime = Join-Path $root '.local\ro-stack'
  $rathena = Join-Path $runtime 'rathena'
  $dashboardRuntime = Join-Path $runtime 'dashboard'
  $stackConfigPath = Join-Path $ops 'stack.config.psd1'
  $ports = [ordered]@{ MariaDb = 3307; Login = 6901; Char = 6122; Map = 5122; Dashboard = 8788 }
  $service = 'GhostIslandROMariaDB'
  $source = 'DEFAULT'
  if (Test-Path -LiteralPath $stackConfigPath) {
    try {
      $sc = Import-PowerShellDataFile -LiteralPath $stackConfigPath
      if ($sc.ContainsKey('MariaDbPort')) { $ports.MariaDb = [int]$sc.MariaDbPort }
      if ($sc.ContainsKey('LoginPort')) { $ports.Login = [int]$sc.LoginPort }
      if ($sc.ContainsKey('CharacterPort')) { $ports.Char = [int]$sc.CharacterPort }
      if ($sc.ContainsKey('MapPort')) { $ports.Map = [int]$sc.MapPort }
      if ($sc.ContainsKey('MariaDbService') -and $sc.MariaDbService) { $service = [string]$sc.MariaDbService }
      $source = 'stack.config.psd1'
    } catch {
      $source = 'DEFAULT (stack.config.psd1 unreadable)'
    }
  }
  return [pscustomobject]@{
    ProductionRoot      = $root
    OpsRoot             = $ops
    RuntimeRoot         = $runtime
    RathenaRoot         = $rathena
    LogsRoot            = (Join-Path $runtime 'logs')
    RoStackScript       = (Join-Path $ops 'ro-stack.ps1')
    DashboardScript     = (Join-Path $ops 'dashboard-service.ps1')
    DashboardEntry      = (Join-Path $ops 'dashboard.mjs')
    StackConfigPath     = $stackConfigPath
    StackConfigSource   = $source
    LoginExe            = (Join-Path $rathena 'login-server.exe')
    CharExe             = (Join-Path $rathena 'char-server.exe')
    MapExe              = (Join-Path $rathena 'map-server.exe')
    StackStatePath      = (Join-Path $runtime 'state.json')
    LifecycleLockPath   = (Join-Path $runtime 'lifecycle.lock')
    DashboardRuntime    = $dashboardRuntime
    DashboardStatePath  = (Join-Path $dashboardRuntime 'state.json')
    DeploymentStatePath = (Join-Path $runtime 'production-deployment-state.json')
    LeasePath           = (Join-Path $runtime 'production-deployment-lease\lease.json')
    KrmRoot             = (Join-Path $runtime 'krm-transactions')
    MariaDbService      = $service
    Ports               = [pscustomobject]$ports
  }
}

function Test-RsmConfigPaths {
  param([Parameter(Mandatory = $true)][object]$Config)
  $items = @(
    @{ Name = 'ro-stack.ps1'; Path = $Config.RoStackScript; Required = $true },
    @{ Name = 'dashboard-service.ps1'; Path = $Config.DashboardScript; Required = $true },
    @{ Name = 'dashboard.mjs'; Path = $Config.DashboardEntry; Required = $true },
    @{ Name = 'login-server.exe'; Path = $Config.LoginExe; Required = $true },
    @{ Name = 'char-server.exe'; Path = $Config.CharExe; Required = $true },
    @{ Name = 'map-server.exe'; Path = $Config.MapExe; Required = $true },
    @{ Name = 'stack.config.psd1'; Path = $Config.StackConfigPath; Required = $false }
  )
  $result = foreach ($i in $items) {
    [pscustomobject]@{ Name = $i.Name; Path = $i.Path; Required = $i.Required; Exists = (Test-Path -LiteralPath $i.Path) }
  }
  $missing = @($result | Where-Object { $_.Required -and -not $_.Exists })
  return [pscustomobject]@{
    Items   = @($result)
    Missing = $missing
    Ok      = ($missing.Count -eq 0)
  }
}

function Read-RsmJsonFile {
  param([string]$Path)
  if (-not (Test-Path -LiteralPath $Path)) { return [pscustomobject]@{ Exists = $false; Ok = $false; Value = $null; Error = $null } }
  try {
    $raw = Get-Content -LiteralPath $Path -Raw -Encoding UTF8
    $value = $raw | ConvertFrom-Json
    if ($null -eq $value) { throw 'empty JSON' }
    return [pscustomobject]@{ Exists = $true; Ok = $true; Value = $value; Error = $null }
  } catch {
    return [pscustomobject]@{ Exists = $true; Ok = $false; Value = $null; Error = $_.Exception.Message }
  }
}

function Get-RsmProperty {
  param([object]$Object, [string]$Name)
  if ($null -eq $Object) { return $null }
  $p = $Object.PSObject.Properties[$Name]
  if ($p) { return $p.Value }
  return $null
}

function Test-RsmIsAdmin {
  $principal = New-Object Security.Principal.WindowsPrincipal([Security.Principal.WindowsIdentity]::GetCurrent())
  return [bool]$principal.IsInRole([Security.Principal.WindowsBuiltInRole]::Administrator)
}

function ConvertTo-RsmServiceStatus {
  param([string]$State)
  switch ($State) {
    'Running' { return 'Running' }
    'Stopped' { return 'Stopped' }
    'Start Pending' { return 'StartPending' }
    'StartPending' { return 'StartPending' }
    'Stop Pending' { return 'StopPending' }
    'StopPending' { return 'StopPending' }
    default { return [string]$State }
  }
}

# Live, read-only fact collection. Tests inject equivalent objects instead.
function Get-RsmSystemFacts {
  param([Parameter(Mandatory = $true)][object]$Config)
  $names = @('login-server.exe', 'char-server.exe', 'map-server.exe', 'node.exe') + $script:OpenKoreProcessNames
  $filter = ($names | ForEach-Object { "Name='$_'" }) -join ' OR '
  $processes = @(Get-CimInstance Win32_Process -Filter $filter -ErrorAction SilentlyContinue | ForEach-Object {
      [pscustomobject]@{ Name = [string]$_.Name; ProcessId = [int]$_.ProcessId; ExecutablePath = [string]$_.ExecutablePath; CommandLine = [string]$_.CommandLine }
    })
  $portList = @($Config.Ports.MariaDb, $Config.Ports.Login, $Config.Ports.Char, $Config.Ports.Map, $Config.Ports.Dashboard)
  $listeners = @(Get-NetTCPConnection -State Listen -ErrorAction SilentlyContinue | Where-Object { $portList -contains [int]$_.LocalPort } | ForEach-Object {
      [pscustomobject]@{ LocalAddress = [string]$_.LocalAddress; LocalPort = [int]$_.LocalPort; OwningProcess = [int]$_.OwningProcess }
    })
  $svc = Get-CimInstance Win32_Service -Filter ("Name='{0}'" -f $Config.MariaDbService) -ErrorAction SilentlyContinue
  if ($svc) {
    $mariadb = [pscustomobject]@{ Exists = $true; Status = (ConvertTo-RsmServiceStatus ([string]$svc.State)); StartMode = [string]$svc.StartMode; ProcessId = [int]$svc.ProcessId }
  } else {
    $mariadb = [pscustomobject]@{ Exists = $false; Status = 'Missing'; StartMode = ''; ProcessId = 0 }
  }
  $stackState = Read-RsmJsonFile $Config.StackStatePath
  $dashboardState = Read-RsmJsonFile $Config.DashboardStatePath
  $lock = Read-RsmJsonFile $Config.LifecycleLockPath
  $pids = New-Object System.Collections.Generic.List[int]
  if ($stackState.Ok) { foreach ($e in @(Get-RsmProperty $stackState.Value 'processes')) { $id = Get-RsmProperty $e 'id'; if ($id) { $pids.Add([int]$id) } } }
  if ($dashboardState.Ok) { $id = Get-RsmProperty $dashboardState.Value 'pid'; if ($id) { $pids.Add([int]$id) } }
  if ($lock.Ok) { $id = Get-RsmProperty $lock.Value 'pid'; if ($id) { $pids.Add([int]$id) } }
  $pidInfo = @{}
  foreach ($id in ($pids | Select-Object -Unique)) {
    $p = Get-CimInstance Win32_Process -Filter "ProcessId=$id" -ErrorAction SilentlyContinue
    if ($p) {
      $pidInfo["$id"] = [pscustomobject]@{ Alive = $true; Name = [string]$p.Name; ExecutablePath = [string]$p.ExecutablePath; CommandLine = [string]$p.CommandLine }
    } else {
      $pidInfo["$id"] = [pscustomobject]@{ Alive = $false; Name = ''; ExecutablePath = ''; CommandLine = '' }
    }
  }
  return [pscustomobject]@{
    Processes      = $processes
    Listeners      = $listeners
    MariaDb        = $mariadb
    StackState     = $stackState
    DashboardState = $dashboardState
    Lock           = $lock
    PidInfo        = $pidInfo
    IsAdmin        = (Test-RsmIsAdmin)
    CollectedAt    = (Get-Date)
  }
}

function Get-RsmPidInfo {
  param([object]$Facts, [object]$ProcessId)
  if ($null -eq $ProcessId) { return $null }
  $key = [string]([int]$ProcessId)
  if ($Facts.PidInfo -and $Facts.PidInfo.ContainsKey($key)) { return $Facts.PidInfo[$key] }
  return $null
}

function Get-RsmPortState {
  param([object]$Facts, [int]$Port)
  $owners = @($Facts.Listeners | Where-Object { $_.LocalPort -eq $Port } | ForEach-Object { [int]$_.OwningProcess } | Select-Object -Unique)
  return [pscustomobject]@{ Port = $Port; Listening = ($owners.Count -gt 0); Owners = $owners }
}

function New-RsmComponent {
  param([string]$Key, [string]$Label, [string]$State, [int[]]$Pids = @(), [object]$Port, [string]$Detail = '')
  $portText = ''
  $listening = $false
  if ($Port) {
    $listening = [bool]$Port.Listening
    $portText = '{0} {1}' -f $Port.Port, $(if ($listening) { 'LISTENING' } else { 'DOWN' })
  }
  return [pscustomobject]@{
    Key = $Key; Label = $Label; State = $State; Pids = @($Pids); PortText = $portText
    PortListening = $listening; Detail = $Detail
  }
}

function Get-RsmServerComponent {
  param([object]$Facts, [string]$Key, [string]$Label, [string]$FileName, [string]$ExpectedPath, [int]$PortNumber)
  $port = Get-RsmPortState $Facts $PortNumber
  $all = @($Facts.Processes | Where-Object { $_.Name -ieq $FileName })
  $canonical = @($all | Where-Object { $_.ExecutablePath -and ($_.ExecutablePath -ieq $ExpectedPath) })
  $pids = @($all | ForEach-Object { [int]$_.ProcessId })
  if ($all.Count -eq 0) {
    if ($port.Listening) { return (New-RsmComponent $Key $Label 'ABNORMAL' @() $port ('port {0} 被其他程序占用（PID {1}）' -f $PortNumber, ($port.Owners -join ','))) }
    return (New-RsmComponent $Key $Label 'STOPPED' @() $port '')
  }
  if ($all.Count -gt 1) { return (New-RsmComponent $Key $Label 'DUPLICATE' $pids $port ('偵測到 {0} 個 {1}' -f $all.Count, $FileName)) }
  if ($canonical.Count -ne 1) { return (New-RsmComponent $Key $Label 'ABNORMAL' $pids $port ('非 canonical 路徑：{0}' -f $all[0].ExecutablePath)) }
  if (-not $port.Listening) { return (New-RsmComponent $Key $Label 'STARTING' $pids $port ('程序存在但 port {0} 尚未監聽' -f $PortNumber)) }
  if (@($port.Owners | Where-Object { $_ -ne $pids[0] }).Count -gt 0) { return (New-RsmComponent $Key $Label 'ABNORMAL' $pids $port ('port {0} 由其他 PID 監聽' -f $PortNumber)) }
  return (New-RsmComponent $Key $Label 'RUNNING' $pids $port '')
}

function Get-RsmSnapshot {
  [CmdletBinding()]
  param([Parameter(Mandatory = $true)][object]$Config, [Parameter(Mandatory = $true)][object]$Facts)
  $components = [ordered]@{}

  # MariaDB (Windows service + listener).
  $dbPort = Get-RsmPortState $Facts ([int]$Config.Ports.MariaDb)
  $db = $Facts.MariaDb
  if (-not $db.Exists) {
    $components.mariadb = New-RsmComponent 'mariadb' 'MariaDB' 'ABNORMAL' @() $dbPort ('找不到 Windows 服務 {0}' -f $Config.MariaDbService)
  } elseif ($dbPort.Owners.Count -gt 1) {
    $components.mariadb = New-RsmComponent 'mariadb' 'MariaDB' 'DUPLICATE' @($dbPort.Owners) $dbPort ('port {0} 有 {1} 個監聽程序' -f $dbPort.Port, $dbPort.Owners.Count)
  } elseif ($db.Status -eq 'Running') {
    $dbPids = @(); if ($db.ProcessId) { $dbPids = @([int]$db.ProcessId) }
    if (-not $dbPort.Listening) {
      $components.mariadb = New-RsmComponent 'mariadb' 'MariaDB' 'STARTING' $dbPids $dbPort '服務已啟動但 port 尚未監聽'
    } elseif ($db.ProcessId -and @($dbPort.Owners | Where-Object { $_ -ne [int]$db.ProcessId }).Count -gt 0) {
      $components.mariadb = New-RsmComponent 'mariadb' 'MariaDB' 'ABNORMAL' $dbPids $dbPort ('port {0} 不是由 {1} 監聽' -f $dbPort.Port, $Config.MariaDbService)
    } else {
      $components.mariadb = New-RsmComponent 'mariadb' 'MariaDB' 'RUNNING' $dbPids $dbPort ''
    }
  } elseif ($db.Status -eq 'Stopped') {
    if ($dbPort.Listening) {
      $components.mariadb = New-RsmComponent 'mariadb' 'MariaDB' 'ABNORMAL' @($dbPort.Owners) $dbPort ('服務停止，但 port {0} 仍被 PID {1} 占用' -f $dbPort.Port, ($dbPort.Owners -join ','))
    } else {
      $components.mariadb = New-RsmComponent 'mariadb' 'MariaDB' 'STOPPED' @() $dbPort ('服務啟動類型：{0}' -f $db.StartMode)
    }
  } elseif ($db.Status -eq 'StartPending' -or $db.Status -eq 'StopPending') {
    $components.mariadb = New-RsmComponent 'mariadb' 'MariaDB' 'STARTING' @() $dbPort ('服務狀態：{0}' -f $db.Status)
  } else {
    $components.mariadb = New-RsmComponent 'mariadb' 'MariaDB' 'UNKNOWN' @() $dbPort ('服務狀態：{0}' -f $db.Status)
  }

  $components.login = Get-RsmServerComponent $Facts 'login' 'Login Server' 'login-server.exe' $Config.LoginExe ([int]$Config.Ports.Login)
  $components.char = Get-RsmServerComponent $Facts 'char' 'Char Server' 'char-server.exe' $Config.CharExe ([int]$Config.Ports.Char)
  $components.map = Get-RsmServerComponent $Facts 'map' 'Map Server' 'map-server.exe' $Config.MapExe ([int]$Config.Ports.Map)

  # Dashboard: node.exe running the canonical Production dashboard.mjs.
  $dashPort = Get-RsmPortState $Facts ([int]$Config.Ports.Dashboard)
  $entry = $Config.DashboardEntry
  $dashAll = @($Facts.Processes | Where-Object { $_.Name -ieq 'node.exe' -and $_.CommandLine -and $_.CommandLine.IndexOf('dashboard.mjs', [StringComparison]::OrdinalIgnoreCase) -ge 0 })
  $dashCanonical = @($dashAll | Where-Object { $_.CommandLine.IndexOf($entry, [StringComparison]::OrdinalIgnoreCase) -ge 0 })
  $dashOnPort = @($dashAll | Where-Object { $dashPort.Owners -contains [int]$_.ProcessId })
  $dashRelevant = @(@($dashCanonical) + @($dashOnPort) | Sort-Object ProcessId -Unique)
  $dashPids = @($dashRelevant | ForEach-Object { [int]$_.ProcessId })
  if ($dashCanonical.Count -gt 1) {
    $components.dashboard = New-RsmComponent 'dashboard' 'Dashboard' 'DUPLICATE' $dashPids $dashPort ('偵測到 {0} 個 canonical Dashboard 程序' -f $dashCanonical.Count)
  } elseif ($dashPort.Owners.Count -gt 1) {
    $components.dashboard = New-RsmComponent 'dashboard' 'Dashboard' 'DUPLICATE' @($dashPort.Owners) $dashPort ('port {0} 有多個監聽程序' -f $dashPort.Port)
  } elseif ($dashCanonical.Count -eq 0 -and $dashPort.Listening) {
    $components.dashboard = New-RsmComponent 'dashboard' 'Dashboard' 'ABNORMAL' @($dashPort.Owners) $dashPort ('port {0} 由非 canonical 程序監聽（PID {1}）' -f $dashPort.Port, ($dashPort.Owners -join ','))
  } elseif ($dashCanonical.Count -eq 0) {
    $components.dashboard = New-RsmComponent 'dashboard' 'Dashboard' 'STOPPED' @() $dashPort ''
  } elseif (-not $dashPort.Listening) {
    $components.dashboard = New-RsmComponent 'dashboard' 'Dashboard' 'STARTING' $dashPids $dashPort ('程序存在但 port {0} 尚未監聽' -f $dashPort.Port)
  } elseif ($dashPort.Owners -notcontains [int]$dashCanonical[0].ProcessId) {
    $components.dashboard = New-RsmComponent 'dashboard' 'Dashboard' 'ABNORMAL' $dashPids $dashPort ('port {0} 不是由 canonical Dashboard 監聽' -f $dashPort.Port)
  } else {
    $components.dashboard = New-RsmComponent 'dashboard' 'Dashboard' 'RUNNING' $dashPids $dashPort ''
  }

  $openKore = @($Facts.Processes | Where-Object { $script:OpenKoreProcessNames -contains $_.Name.ToLowerInvariant() })
  $okPids = @($openKore | ForEach-Object { [int]$_.ProcessId })
  if ($openKore.Count -eq 0) {
    $components.openkore = New-RsmComponent 'openkore' 'OpenKore' 'ZERO' @() $null 'OpenKore Count = 0'
  } else {
    $components.openkore = New-RsmComponent 'openkore' 'OpenKore' 'PRESENT' $okPids $null ('OpenKore Count = {0}（{1}）' -f $openKore.Count, (($openKore | ForEach-Object { $_.Name }) -join ', '))
  }

  # Runtime state files written by the canonical scripts.
  $stackStateStale = $false
  if ($Facts.StackState.Exists -and $Facts.StackState.Ok) {
    $live = 0
    foreach ($e in @(Get-RsmProperty $Facts.StackState.Value 'processes')) {
      $info = Get-RsmPidInfo $Facts (Get-RsmProperty $e 'id')
      $expectedPath = [string](Get-RsmProperty $e 'path')
      if ($info -and $info.Alive -and $expectedPath -and ($info.ExecutablePath -ieq $expectedPath)) { $live++ }
    }
    $stackStateStale = ($live -eq 0)
  }
  $dashboardStateForeign = $false
  $dashboardStateDetail = ''
  if ($Facts.DashboardState.Exists -and $Facts.DashboardState.Ok) {
    $dpid = Get-RsmProperty $Facts.DashboardState.Value 'pid'
    $info = Get-RsmPidInfo $Facts $dpid
    if ($info -and $info.Alive) {
      $isDashboard = ($info.Name -ieq 'node.exe') -and $info.CommandLine -and ($info.CommandLine.IndexOf($entry, [StringComparison]::OrdinalIgnoreCase) -ge 0)
      if (-not $isDashboard) {
        $dashboardStateForeign = $true
        $dashboardStateDetail = ('Dashboard 狀態檔記錄的 PID {0} 目前是其他程序（{1}）' -f $dpid, $info.Name)
      }
    }
  }
  $lifecycleBusy = $false
  $lifecycleDetail = ''
  if ($Facts.Lock.Exists -and $Facts.Lock.Ok) {
    $lpid = Get-RsmProperty $Facts.Lock.Value 'pid'
    $info = Get-RsmPidInfo $Facts $lpid
    if ($info -and $info.Alive) {
      $lifecycleBusy = $true
      $lifecycleDetail = ('ro-stack 生命週期鎖使用中：{0}（PID {1}）' -f (Get-RsmProperty $Facts.Lock.Value 'mode'), $lpid)
    }
  }

  $core = @('mariadb', 'login', 'char', 'map', 'dashboard') | ForEach-Object { $components[$_] }
  $duplicate = @($core | Where-Object { $_.State -eq 'DUPLICATE' }).Count -gt 0
  $running = @($core | Where-Object { $_.State -eq 'RUNNING' }).Count
  $stopped = @($core | Where-Object { $_.State -eq 'STOPPED' }).Count
  if ($duplicate) { $overall = 'DUPLICATE' }
  elseif ($running -eq 5 -and $components.openkore.State -eq 'ZERO') { $overall = 'HEALTHY' }
  elseif ($stopped -eq 5) { $overall = 'DOWN' }
  else { $overall = 'DEGRADED' }

  return [pscustomobject]@{
    Components            = [pscustomobject]$components
    Overall               = $overall
    Duplicate             = $duplicate
    OpenKoreCount         = $openKore.Count
    StackStateExists      = [bool]$Facts.StackState.Exists
    StackStateStale       = $stackStateStale
    DashboardStateExists  = [bool]$Facts.DashboardState.Exists
    DashboardStateForeign = $dashboardStateForeign
    DashboardStateDetail  = $dashboardStateDetail
    LifecycleBusy         = $lifecycleBusy
    LifecycleDetail       = $lifecycleDetail
    IsAdmin               = [bool]$Facts.IsAdmin
    CollectedAt           = $Facts.CollectedAt
  }
}

# Read-only KRM deployment transaction guard. Any read failure is fail-closed.
function Get-RsmKrmGuard {
  [CmdletBinding()]
  param([Parameter(Mandatory = $true)][object]$Config)
  $reasons = New-Object System.Collections.Generic.List[string]
  $unknown = $false
  $lease = Read-RsmJsonFile $Config.LeasePath
  $state = Read-RsmJsonFile $Config.DeploymentStatePath
  $leaseStatus = $null; $leaseTx = $null; $fence = $null
  if ($lease.Exists -and -not $lease.Ok) { $unknown = $true; $reasons.Add('部署租約 lease.json 無法讀取') }
  if ($lease.Ok) {
    $leaseStatus = [string](Get-RsmProperty $lease.Value 'status')
    $leaseTx = [string](Get-RsmProperty $lease.Value 'transaction_id')
    $fence = Get-RsmProperty $lease.Value 'fencing_generation'
    if ($leaseStatus -eq 'ACTIVE') { $reasons.Add(('部署租約 ACTIVE（{0}）' -f $leaseTx)) }
  }
  $pending = $null; $stateLease = $null; $journalPath = $null
  if (-not $state.Exists) { $unknown = $true; $reasons.Add('找不到 production-deployment-state.json') }
  elseif (-not $state.Ok) { $unknown = $true; $reasons.Add('production-deployment-state.json 無法讀取') }
  else {
    $pending = [string](Get-RsmProperty $state.Value 'pending_krm_transaction')
    $stateLease = [string](Get-RsmProperty $state.Value 'deployment_lease')
    if ($null -eq $fence) { $fence = Get-RsmProperty $state.Value 'fencing_generation' }
    $latest = Get-RsmProperty $state.Value 'latest_deployment_transaction_state'
    $latestTx = [string](Get-RsmProperty $latest 'transaction_id')
    $latestJournal = [string](Get-RsmProperty $latest 'journal_path')
    if ($stateLease -eq 'ACTIVE') { $reasons.Add('deployment_lease = ACTIVE') }
    if ($pending) { $reasons.Add(('pending_krm_transaction = {0}' -f $pending)) }
    $txForJournal = $pending
    if (-not $txForJournal) { $txForJournal = $latestTx }
    if ($txForJournal) {
      if ($latestJournal -and $latestTx -eq $txForJournal) { $journalPath = Join-Path $Config.ProductionRoot ($latestJournal -replace '/', '\') }
      else { $journalPath = Join-Path (Join-Path $Config.KrmRoot $txForJournal) 'journal.json' }
    }
  }
  $journalStatus = $null; $journalRevision = $null; $journalTx = $null
  if ($journalPath) {
    $journal = Read-RsmJsonFile $journalPath
    if (-not $journal.Exists) {
      if ($pending) { $unknown = $true; $reasons.Add(('找不到交易 journal：{0}' -f $journalPath)) }
    } elseif (-not $journal.Ok) {
      $unknown = $true; $reasons.Add(('交易 journal 無法讀取：{0}' -f $journalPath))
    } else {
      $journalStatus = [string](Get-RsmProperty $journal.Value 'status')
      $journalRevision = Get-RsmProperty $journal.Value 'revision'
      $journalTx = [string](Get-RsmProperty $journal.Value 'transaction_id')
      if ($script:TerminalJournalStates -notcontains $journalStatus) {
        $reasons.Add(('交易 journal 未結束：{0} rev{1}' -f $journalStatus, $journalRevision))
      }
    }
  }
  $transaction = $pending
  if (-not $transaction) { $transaction = $leaseTx }
  if (-not $transaction) { $transaction = $journalTx }
  return [pscustomobject]@{
    Blocked         = ($reasons.Count -gt 0)
    Unknown         = $unknown
    Reasons         = $reasons.ToArray()
    TransactionId   = $transaction
    LeaseStatus     = $leaseStatus
    StateLease      = $stateLease
    Fence           = $fence
    Pending         = $pending
    JournalStatus   = $journalStatus
    JournalRevision = $journalRevision
    JournalPath     = $journalPath
  }
}

function Get-RsmGuardMode {
  param([object]$Guard, [object]$Snapshot)
  if (-not $Guard.Blocked) { return 'CLEAR' }
  if ($Guard.Unknown) { return 'UNKNOWN' }
  if ($Snapshot.Overall -eq 'HEALTHY') { return 'DEPLOYMENT_ACTIVE' }
  return 'RECOVERY_REQUIRED'
}

function Get-RsmGuardMessage {
  param([string]$Mode)
  switch ($Mode) {
    'DEPLOYMENT_ACTIVE' { return '目前有正式部署交易進行中，禁止停止伺服器。' }
    'RECOVERY_REQUIRED' { return 'RECOVERY REQUIRED：正式部署交易尚未結束，但伺服器沒有完整運作。請交由部署負責人處理，不要自行啟停。' }
    'UNKNOWN' { return '無法確認部署交易狀態（讀取失敗），為安全起見禁止啟停。' }
    default { return '' }
  }
}

function Get-RsmActionPolicy {
  param([object]$Snapshot, [object]$Guard, [object]$PathCheck)
  $mode = Get-RsmGuardMode $Guard $Snapshot
  $blockers = New-Object System.Collections.Generic.List[string]
  if (-not $Snapshot.IsAdmin) { $blockers.Add('需要系統管理員權限才能啟停伺服器') }
  if ($mode -ne 'CLEAR') { $blockers.Add((Get-RsmGuardMessage $mode)) }
  if ($Snapshot.Duplicate) { $blockers.Add('DUPLICATE RUNTIME DETECTED：偵測到重複的伺服器程序，請先人工確認') }
  if ($Snapshot.LifecycleBusy) { $blockers.Add($Snapshot.LifecycleDetail) }
  if ($Snapshot.DashboardStateForeign) { $blockers.Add($Snapshot.DashboardStateDetail + '，請人工確認後再操作') }
  if ($PathCheck -and -not $PathCheck.Ok) { $blockers.Add(('缺少必要檔案：{0}' -f (($PathCheck.Missing | ForEach-Object { $_.Name }) -join ', '))) }
  $c = $Snapshot.Components
  $allStopped = @(@('mariadb', 'login', 'char', 'map', 'dashboard') | Where-Object { $c.$_.State -ne 'STOPPED' }).Count -eq 0
  $clear = ($blockers.Count -eq 0)
  $startNote = ''; if ($clear -and $Snapshot.Overall -eq 'HEALTHY') { $startNote = '全部服務已在執行' }
  $stopNote = ''; if ($clear -and $allStopped) { $stopNote = '全部服務已停止' }
  return [pscustomobject]@{
    GuardMode    = $mode
    GuardMessage = (Get-RsmGuardMessage $mode)
    Blockers     = $blockers.ToArray()
    CanStart     = ($clear -and $Snapshot.Overall -ne 'HEALTHY')
    CanStop      = ($clear -and -not $allStopped)
    CanRestart   = $clear
    StartNote    = $startNote
    StopNote     = $stopNote
  }
}

function Get-RsmAutoStartStatus {
  param([string]$TaskName = 'GhostIslandRO-ServerManager-AutoStart')
  try {
    $task = Get-ScheduledTask -TaskName $TaskName -ErrorAction Stop
    return [pscustomobject]@{ Enabled = ([string]$task.State -ne 'Disabled'); State = [string]$task.State; TaskName = $TaskName }
  } catch {
    return [pscustomobject]@{ Enabled = $false; State = 'NotInstalled'; TaskName = $TaskName }
  }
}

function Get-RsmStatusBundle {
  [CmdletBinding()]
  param([Parameter(Mandatory = $true)][object]$Config, [object]$Facts)
  if (-not $Facts) { $Facts = Get-RsmSystemFacts $Config }
  $snapshot = Get-RsmSnapshot -Config $Config -Facts $Facts
  $guard = Get-RsmKrmGuard -Config $Config
  $paths = Test-RsmConfigPaths $Config
  $policy = Get-RsmActionPolicy $snapshot $guard $paths
  return [pscustomobject]@{
    Config    = $Config
    Snapshot  = $snapshot
    Guard     = $guard
    Paths     = $paths
    Policy    = $policy
    AutoStart = (Get-RsmAutoStartStatus)
  }
}

function New-RsmStep {
  param([string]$Id, [string]$Title, [string]$Kind, [string]$Script = '', [string[]]$Arguments = @(), [int]$TimeoutSec = 120, [bool]$Skip = $false, [string]$Reason = '')
  return [pscustomobject]@{ Id = $Id; Title = $Title; Kind = $Kind; Script = $Script; Arguments = @($Arguments); TimeoutSec = $TimeoutSec; Skip = $Skip; Reason = $Reason }
}

# Deterministic Start All plan. The rAthena order (MariaDB -> login -> char ->
# map) is owned by ro-stack.ps1 start; the Manager only sequences the wrappers.
function Get-RsmStartPlan {
  param([object]$Config, [object]$Snapshot)
  $c = $Snapshot.Components
  $steps = New-Object System.Collections.Generic.List[object]
  $stackRunning = ($c.mariadb.State -eq 'RUNNING' -and $c.login.State -eq 'RUNNING' -and $c.char.State -eq 'RUNNING' -and $c.map.State -eq 'RUNNING')
  if ($Snapshot.StackStateStale -and -not $stackRunning) {
    $steps.Add((New-RsmStep 'stack-clear-stale' '清除重開機前留下的舊執行狀態（ro-stack.ps1 stop）' 'script' $Config.RoStackScript @('stop') 120))
  }
  $stackReason = ''; if ($stackRunning) { $stackReason = 'MariaDB、login、char、map 已在執行' }
  $steps.Add((New-RsmStep 'stack-start' '啟動 MariaDB → login → char → map（ro-stack.ps1 start）' 'script' $Config.RoStackScript @('start') 420 $stackRunning $stackReason))
  $dashRunning = ($c.dashboard.State -eq 'RUNNING')
  $dashReason = ''; if ($dashRunning) { $dashReason = 'Dashboard 已在執行' }
  $steps.Add((New-RsmStep 'dashboard-start' '啟動 Dashboard（dashboard-service.ps1 start）' 'script' $Config.DashboardScript @('start') 90 $dashRunning $dashReason))
  $steps.Add((New-RsmStep 'verify-health' '健康檢查' 'health' '' @() 180))
  return ,($steps.ToArray())
}

# Stop All plan: Dashboard -> map -> char -> login -> MariaDB.
function Get-RsmStopPlan {
  param([object]$Config, [object]$Snapshot)
  $c = $Snapshot.Components
  $steps = New-Object System.Collections.Generic.List[object]
  $dashIdle = ($c.dashboard.State -eq 'STOPPED' -and -not $Snapshot.DashboardStateExists)
  $dashReason = ''; if ($dashIdle) { $dashReason = 'Dashboard 已停止' }
  $steps.Add((New-RsmStep 'dashboard-stop' '停止 Dashboard（dashboard-service.ps1 stop）' 'script' $Config.DashboardScript @('stop') 60 $dashIdle $dashReason))
  $gameIdle = ($c.login.State -eq 'STOPPED' -and $c.char.State -eq 'STOPPED' -and $c.map.State -eq 'STOPPED' -and -not $Snapshot.StackStateExists)
  $gameReason = ''; if ($gameIdle) { $gameReason = 'login、char、map 已停止' }
  $steps.Add((New-RsmStep 'stack-stop' '優雅停止 map → char → login（ro-stack.ps1 stop -StopDatabase）' 'script' $Config.RoStackScript @('stop', '-StopDatabase') 180 $gameIdle $gameReason))
  $dbIdle = ($c.mariadb.State -eq 'STOPPED')
  $dbReason = ''; if ($dbIdle) { $dbReason = 'MariaDB 已停止' }
  $steps.Add((New-RsmStep 'mariadb-stop' ('停止 MariaDB 服務 {0}（若仍在執行）' -f $Config.MariaDbService) 'service-stop' '' @() 90 $dbIdle $dbReason))
  $steps.Add((New-RsmStep 'verify-stopped' '確認全部停止' 'verify-stopped' '' @() 60))
  return ,($steps.ToArray())
}

function Format-RsmPlan {
  param([object[]]$Plan)
  $i = 0
  foreach ($s in $Plan) {
    $i++
    $tag = 'RUN '; if ($s.Skip) { $tag = 'SKIP' }
    $line = '{0}. [{1}] {2}' -f $i, $tag, $s.Title
    if ($s.Skip -and $s.Reason) { $line += '（' + $s.Reason + '）' }
    $line
  }
}

function Get-RsmManagerLogPath {
  $dir = Join-Path ([Environment]::GetFolderPath('LocalApplicationData')) 'GhostIslandRoServerManager'
  return (Join-Path $dir 'manager.log')
}

function Write-RsmLog {
  param([scriptblock]$Log, [string]$Message)
  $line = '[{0}] {1}' -f (Get-Date -Format 'HH:mm:ss'), $Message
  try {
    $path = Get-RsmManagerLogPath
    $dir = Split-Path $path
    if (-not (Test-Path -LiteralPath $dir)) { New-Item -ItemType Directory -Force -Path $dir | Out-Null }
    Add-Content -LiteralPath $path -Encoding UTF8 -Value ('{0} {1}' -f (Get-Date -Format 'yyyy-MM-dd'), $line)
  } catch {}
  if ($Log) { & $Log $line } else { Write-Host $line }
}

# Runs one canonical script in a hidden Windows PowerShell child and waits for
# that child only (servers it launches keep running). Bounded by TimeoutSec.
function Invoke-RsmCanonicalScript {
  param([Parameter(Mandatory = $true)][string]$Path, [string[]]$Arguments = @(), [int]$TimeoutSec = 120)
  if (-not (Test-Path -LiteralPath $Path)) {
    return [pscustomobject]@{ Ok = $false; ExitCode = $null; TimedOut = $false; Output = @(); Error = ('找不到 canonical 腳本：{0}' -f $Path) }
  }
  $tmpDir = Join-Path $env:TEMP 'ro-server-manager'
  New-Item -ItemType Directory -Force -Path $tmpDir | Out-Null
  Get-ChildItem -LiteralPath $tmpDir -File -ErrorAction SilentlyContinue | Where-Object { $_.LastWriteTime -lt (Get-Date).AddDays(-1) } | Remove-Item -Force -ErrorAction SilentlyContinue
  $id = [guid]::NewGuid().ToString('N')
  $out = Join-Path $tmpDir "$id.out.log"
  $err = Join-Path $tmpDir "$id.err.log"
  $psExe = Join-Path $env:SystemRoot 'System32\WindowsPowerShell\v1.0\powershell.exe'
  $argList = @('-NoProfile', '-NonInteractive', '-ExecutionPolicy', 'Bypass', '-File', ('"{0}"' -f $Path)) + $Arguments
  $timedOut = $false; $code = $null; $lines = @()
  try {
    $p = Start-Process -FilePath $psExe -ArgumentList $argList -WorkingDirectory (Split-Path $Path) -WindowStyle Hidden -RedirectStandardOutput $out -RedirectStandardError $err -PassThru
    $null = $p.Handle
    if ($p.WaitForExit($TimeoutSec * 1000)) { $code = $p.ExitCode } else { $timedOut = $true }
    if (Test-Path -LiteralPath $out) { $lines += @(Get-Content -LiteralPath $out -ErrorAction SilentlyContinue) }
    if (Test-Path -LiteralPath $err) { $lines += @(Get-Content -LiteralPath $err -ErrorAction SilentlyContinue | Where-Object { $_ -and $_.Trim() }) }
  } finally {
    Remove-Item -LiteralPath $out, $err -Force -ErrorAction SilentlyContinue
  }
  $msg = $null
  if ($timedOut) { $msg = ('逾時 {0} 秒仍未完成' -f $TimeoutSec) } elseif ($code -ne 0) { $msg = ('exit code {0}' -f $code) }
  return [pscustomobject]@{ Ok = (-not $timedOut -and $code -eq 0); ExitCode = $code; TimedOut = $timedOut; Output = @($lines | Where-Object { $null -ne $_ }); Error = $msg }
}

function Test-RsmHttp {
  param([string]$Url, [int]$TimeoutSec = 5)
  try {
    $r = Invoke-WebRequest -Uri $Url -UseBasicParsing -TimeoutSec $TimeoutSec -MaximumRedirection 0 -ErrorAction Stop
    return [pscustomobject]@{ Ok = ([int]$r.StatusCode -lt 400); Status = [int]$r.StatusCode; Error = $null }
  } catch {
    $status = $null
    try { $status = [int]$_.Exception.Response.StatusCode } catch {}
    if ($status -and $status -ge 300 -and $status -lt 400) { return [pscustomobject]@{ Ok = $true; Status = $status; Error = $null } }
    return [pscustomobject]@{ Ok = $false; Status = $status; Error = $_.Exception.Message }
  }
}

# Read-only health. Runs the canonical health/probe actions plus identity checks.
function Invoke-RsmHealth {
  param([Parameter(Mandatory = $true)][object]$Config, [scriptblock]$Log)
  $snap = Get-RsmSnapshot -Config $Config -Facts (Get-RsmSystemFacts $Config)
  $c = $snap.Components
  $items = New-Object System.Collections.Generic.List[object]
  $items.Add([pscustomobject]@{ Name = 'MariaDB service running'; Ok = ($c.mariadb.State -eq 'RUNNING'); Detail = $c.mariadb.State })
  foreach ($k in @('login', 'char', 'map', 'dashboard')) {
    $x = $c.$k
    $items.Add([pscustomobject]@{ Name = ('{0} process exactly 1' -f $x.Label); Ok = ($x.State -eq 'RUNNING'); Detail = ('{0} PID {1}' -f $x.State, ($x.Pids -join ',')) })
  }
  $items.Add([pscustomobject]@{ Name = 'OpenKore count 0'; Ok = ($snap.OpenKoreCount -eq 0); Detail = ('OpenKore Count = {0}' -f $snap.OpenKoreCount) })
  $r = Invoke-RsmCanonicalScript -Path $Config.RoStackScript -Arguments @('health') -TimeoutSec 60
  $d = 'PASS'; if (-not $r.Ok) { $d = $r.Error }
  $items.Add([pscustomobject]@{ Name = 'ro-stack.ps1 health'; Ok = $r.Ok; Detail = $d })
  $r = Invoke-RsmCanonicalScript -Path $Config.DashboardScript -Arguments @('health') -TimeoutSec 30
  $items.Add([pscustomobject]@{ Name = 'dashboard-service.ps1 health'; Ok = $r.Ok; Detail = ((@($r.Output) | Select-Object -Last 1) -join '') })
  $r = Invoke-RsmCanonicalScript -Path $Config.DashboardScript -Arguments @('probe') -TimeoutSec 30
  $items.Add([pscustomobject]@{ Name = 'dashboard-service.ps1 probe'; Ok = $r.Ok; Detail = ((@($r.Output) | Select-Object -Last 1) -join '') })
  $url = Get-RsmDashboardUrl $Config
  $h = Test-RsmHttp $url
  $d = 'unreachable'; if ($h.Ok) { $d = 'HTTP ' + $h.Status }
  $items.Add([pscustomobject]@{ Name = ('Player Web {0}' -f $url); Ok = $h.Ok; Detail = $d })
  $allOk = (@($items | Where-Object { -not $_.Ok }).Count -eq 0)
  if ($allOk) { $overall = 'HEALTHY' } elseif ($snap.Overall -eq 'DOWN') { $overall = 'DOWN' } else { $overall = 'DEGRADED' }
  foreach ($i in $items) {
    $mark = 'FAIL'; if ($i.Ok) { $mark = 'PASS' }
    Write-RsmLog $Log ('健康檢查 {0}: {1} {2}' -f $mark, $i.Name, $i.Detail)
  }
  Write-RsmLog $Log ('OVERALL = {0}' -f $overall)
  return [pscustomobject]@{ Overall = $overall; Items = $items.ToArray() }
}

function Get-RsmFailedComponentText {
  param([object]$Snapshot)
  $names = @()
  foreach ($k in @('mariadb', 'login', 'char', 'map', 'dashboard')) {
    $comp = $Snapshot.Components.$k
    if ($comp.State -ne 'RUNNING') { $names += ('{0}（{1}）' -f $comp.Label, $comp.State) }
  }
  return ($names -join '、')
}

function Test-RsmMutationGate {
  param([object]$Config, [string]$Operation, [scriptblock]$Log)
  $bundle = Get-RsmStatusBundle -Config $Config
  $p = $bundle.Policy
  $allowed = $p.CanRestart
  if ($Operation -eq 'start') { $allowed = $p.CanStart }
  if ($Operation -eq 'stop') { $allowed = $p.CanStop }
  if (-not $allowed) {
    if ($p.Blockers.Count -gt 0) { foreach ($b in $p.Blockers) { Write-RsmLog $Log ('已阻擋：{0}' -f $b) } }
    elseif ($Operation -eq 'start' -and $p.StartNote) { Write-RsmLog $Log $p.StartNote }
    elseif ($Operation -eq 'stop' -and $p.StopNote) { Write-RsmLog $Log $p.StopNote }
  }
  return [pscustomobject]@{ Allowed = [bool]$allowed; Bundle = $bundle }
}

function Invoke-RsmPlanSteps {
  param([object]$Config, [object[]]$Plan, [scriptblock]$Log, [switch]$DryRun)
  foreach ($s in $Plan) {
    if ($s.Skip) { Write-RsmLog $Log ('SKIP {0}（{1}）' -f $s.Title, $s.Reason); continue }
    if ($DryRun) { Write-RsmLog $Log ('DRY-RUN 將執行：{0}' -f $s.Title); continue }
    if ($s.Kind -eq 'script' -or $s.Kind -eq 'service-stop') {
      $guard = Get-RsmKrmGuard -Config $Config
      if ($guard.Blocked) {
        Write-RsmLog $Log ('已中止：執行前重新檢查發現部署交易（{0}）' -f ($guard.Reasons -join '；'))
        return $false
      }
    }
    if ($s.Kind -eq 'script') {
      Write-RsmLog $Log ('開始：{0}' -f $s.Title)
      $r = Invoke-RsmCanonicalScript -Path $s.Script -Arguments $s.Arguments -TimeoutSec $s.TimeoutSec
      foreach ($line in @($r.Output | Select-Object -Last 12)) { if ($line) { Write-RsmLog $Log ('  > ' + $line) } }
      if (-not $r.Ok) {
        Write-RsmLog $Log ('失敗：{0}（{1}）' -f $s.Title, $r.Error)
        $after = Get-RsmSnapshot -Config $Config -Facts (Get-RsmSystemFacts $Config)
        $failed = Get-RsmFailedComponentText $after
        if ($failed) { Write-RsmLog $Log ('目前沒有正常運作：{0}' -f $failed) }
        return $false
      }
      Write-RsmLog $Log ('完成：{0}' -f $s.Title)
      if ($s.Id -eq 'stack-start' -or $s.Id -eq 'dashboard-start') {
        $after = Get-RsmSnapshot -Config $Config -Facts (Get-RsmSystemFacts $Config)
        $keys = @('dashboard'); if ($s.Id -eq 'stack-start') { $keys = @('mariadb', 'login', 'char', 'map') }
        foreach ($k in $keys) {
          $comp = $after.Components.$k
          if ($comp.State -eq 'RUNNING') { Write-RsmLog $Log ('{0} started PID {1}' -f $comp.Label, ($comp.Pids -join ',')) }
          else { Write-RsmLog $Log ('{0} startup failed（{1} {2}）' -f $comp.Label, $comp.State, $comp.Detail) }
        }
      }
    } elseif ($s.Kind -eq 'service-stop') {
      $svc = Get-Service -Name $Config.MariaDbService -ErrorAction SilentlyContinue
      if (-not $svc) { Write-RsmLog $Log ('找不到 MariaDB 服務 {0}' -f $Config.MariaDbService); return $false }
      if ($svc.Status -eq 'Stopped') { Write-RsmLog $Log 'MariaDB 已停止'; continue }
      Write-RsmLog $Log ('停止 MariaDB 服務 {0}' -f $Config.MariaDbService)
      try {
        Stop-Service -Name $Config.MariaDbService -ErrorAction Stop
        $svc.WaitForStatus('Stopped', [TimeSpan]::FromSeconds($s.TimeoutSec))
        Write-RsmLog $Log 'MariaDB stopped'
      } catch {
        Write-RsmLog $Log ('MariaDB 停止失敗：{0}' -f $_.Exception.Message); return $false
      }
    } elseif ($s.Kind -eq 'verify-stopped') {
      $deadline = (Get-Date).AddSeconds($s.TimeoutSec)
      $left = @()
      do {
        $snap = Get-RsmSnapshot -Config $Config -Facts (Get-RsmSystemFacts $Config)
        $left = @(@('mariadb', 'login', 'char', 'map', 'dashboard') | Where-Object { $snap.Components.$_.State -ne 'STOPPED' })
        if ($left.Count -eq 0) { Write-RsmLog $Log '全部服務已停止'; break }
        Start-Sleep -Seconds 2
      } while ((Get-Date) -lt $deadline)
      if ($left.Count -gt 0) {
        Write-RsmLog $Log ('仍未停止：{0}' -f (($left | ForEach-Object { '{0}（{1}）' -f $snap.Components.$_.Label, $snap.Components.$_.State }) -join '、'))
        return $false
      }
    } elseif ($s.Kind -eq 'health') {
      $h = Invoke-RsmHealth -Config $Config -Log $Log
      if ($h.Overall -ne 'HEALTHY') { return $false }
    }
  }
  return $true
}

function Invoke-RsmStartAll {
  param([Parameter(Mandatory = $true)][object]$Config, [scriptblock]$Log, [switch]$DryRun)
  Write-RsmLog $Log '=== 全部啟動 ==='
  $gate = Test-RsmMutationGate $Config 'start' $Log
  $plan = Get-RsmStartPlan $Config $gate.Bundle.Snapshot
  foreach ($line in (Format-RsmPlan $plan)) { Write-RsmLog $Log ('計畫 ' + $line) }
  if (-not $gate.Allowed) { return [pscustomobject]@{ Ok = $false; Outcome = 'BLOCKED' } }
  $ok = Invoke-RsmPlanSteps -Config $Config -Plan $plan -Log $Log -DryRun:$DryRun
  $outcome = 'FAILED'; if ($DryRun) { $outcome = 'DRY_RUN' } elseif ($ok) { $outcome = 'STARTED' }
  Write-RsmLog $Log ('全部啟動結果：{0}' -f $outcome)
  return [pscustomobject]@{ Ok = [bool]$ok; Outcome = $outcome }
}

function Invoke-RsmStopAll {
  param([Parameter(Mandatory = $true)][object]$Config, [scriptblock]$Log, [switch]$DryRun)
  Write-RsmLog $Log '=== 全部停止 ==='
  $gate = Test-RsmMutationGate $Config 'stop' $Log
  $plan = Get-RsmStopPlan $Config $gate.Bundle.Snapshot
  foreach ($line in (Format-RsmPlan $plan)) { Write-RsmLog $Log ('計畫 ' + $line) }
  if (-not $gate.Allowed) { return [pscustomobject]@{ Ok = $false; Outcome = 'BLOCKED' } }
  $ok = Invoke-RsmPlanSteps -Config $Config -Plan $plan -Log $Log -DryRun:$DryRun
  $outcome = 'FAILED'; if ($DryRun) { $outcome = 'DRY_RUN' } elseif ($ok) { $outcome = 'STOPPED' }
  Write-RsmLog $Log ('全部停止結果：{0}' -f $outcome)
  return [pscustomobject]@{ Ok = [bool]$ok; Outcome = $outcome }
}

function Get-RsmAllStoppedSnapshot {
  param([object]$Snapshot)
  $copy = $Snapshot.PSObject.Copy()
  $components = [ordered]@{}
  foreach ($k in $script:ComponentOrder) {
    $c = $Snapshot.Components.$k.PSObject.Copy()
    if ($k -ne 'openkore') { $c.State = 'STOPPED'; $c.Pids = @() }
    $components[$k] = $c
  }
  $copy.Components = [pscustomobject]$components
  $copy.StackStateStale = $false
  $copy.StackStateExists = $false
  $copy.DashboardStateExists = $false
  $copy.Overall = 'DOWN'
  return $copy
}

function Invoke-RsmRestartAll {
  param([Parameter(Mandatory = $true)][object]$Config, [scriptblock]$Log, [switch]$DryRun)
  Write-RsmLog $Log '=== 全部重啟 ==='
  $gate = Test-RsmMutationGate $Config 'restart' $Log
  $stopPlan = Get-RsmStopPlan $Config $gate.Bundle.Snapshot
  foreach ($line in (Format-RsmPlan $stopPlan)) { Write-RsmLog $Log ('計畫（停止）' + $line) }
  $startPreview = Get-RsmStartPlan $Config (Get-RsmAllStoppedSnapshot $gate.Bundle.Snapshot)
  foreach ($line in (Format-RsmPlan $startPreview)) { Write-RsmLog $Log ('計畫（啟動）' + $line) }
  if (-not $gate.Allowed) { return [pscustomobject]@{ Ok = $false; Outcome = 'BLOCKED' } }
  if ($DryRun) {
    Write-RsmLog $Log '全部重啟結果：DRY_RUN'
    return [pscustomobject]@{ Ok = $true; Outcome = 'DRY_RUN' }
  }
  if (-not (Invoke-RsmPlanSteps -Config $Config -Plan $stopPlan -Log $Log)) {
    Write-RsmLog $Log '全部重啟中止：停止階段沒有完成，不會啟動第二套伺服器'
    return [pscustomobject]@{ Ok = $false; Outcome = 'STOP_FAILED' }
  }
  $start = Invoke-RsmStartAll -Config $Config -Log $Log
  $outcome = 'FAILED'; if ($start.Ok) { $outcome = 'RESTARTED' }
  Write-RsmLog $Log ('全部重啟結果：{0}' -f $outcome)
  return [pscustomobject]@{ Ok = [bool]$start.Ok; Outcome = $outcome }
}

function Get-RsmTail {
  param([string]$Path, [int]$Lines)
  if (-not $Path -or -not (Test-Path -LiteralPath $Path)) { return @() }
  return @(Get-Content -LiteralPath $Path -Tail $Lines -ErrorAction SilentlyContinue)
}

function Get-RsmLatestFile {
  param([string]$Directory, [string]$Filter, [string]$NamePattern)
  if (-not (Test-Path -LiteralPath $Directory)) { return $null }
  $files = @(Get-ChildItem -LiteralPath $Directory -Filter $Filter -File -ErrorAction SilentlyContinue)
  if ($NamePattern) { $files = @($files | Where-Object { $_.Name -match $NamePattern }) }
  return ($files | Sort-Object LastWriteTime -Descending | Select-Object -First 1)
}

# Bounded, non-recursive recent log view: Dashboard stderr plus canonical
# rAthena logs of the latest ro-stack start. Each source is tail-limited.
function Get-RsmRecentErrors {
  param([Parameter(Mandatory = $true)][object]$Config, [int]$Lines = 60)
  $sections = New-Object System.Collections.Generic.List[object]
  $dashErr = Get-RsmLatestFile $Config.DashboardRuntime '*.err.log' '^\d{8}-\d{6}\.err\.log$'
  if ($dashErr) { $sections.Add([pscustomobject]@{ Title = ('Dashboard stderr：{0}' -f $dashErr.Name); Lines = (Get-RsmTail $dashErr.FullName $Lines) }) }
  else { $sections.Add([pscustomobject]@{ Title = 'Dashboard stderr'; Lines = @('（找不到 Dashboard stderr 檔案）') }) }
  $audit = Join-Path $Config.DashboardRuntime 'lifecycle-audit.log'
  if (Test-Path -LiteralPath $audit) { $sections.Add([pscustomobject]@{ Title = 'Dashboard 啟停紀錄 lifecycle-audit.log'; Lines = (Get-RsmTail $audit 10) }) }
  foreach ($name in @('login', 'char', 'map')) {
    foreach ($kind in @('err', 'out')) {
      $f = Get-RsmLatestFile $Config.LogsRoot ("*-$name.$kind.log") ('^\d{8}-\d{6}-' + $name + '\.' + $kind + '\.log$')
      $take = $Lines; if ($kind -eq 'out') { $take = [Math]::Min($Lines, 30) }
      if ($f) { $sections.Add([pscustomobject]@{ Title = ('rAthena {0} {1}：{2}' -f $name, $kind, $f.Name); Lines = (Get-RsmTail $f.FullName $take) }) }
    }
  }
  return ,($sections.ToArray())
}

function Format-RsmRecentErrors {
  param([object[]]$Sections)
  $sb = New-Object System.Text.StringBuilder
  foreach ($s in $Sections) {
    [void]$sb.AppendLine(('===== {0} =====' -f $s.Title))
    if (@($s.Lines).Count -eq 0) { [void]$sb.AppendLine('（空白）') }
    foreach ($l in @($s.Lines)) { [void]$sb.AppendLine([string]$l) }
    [void]$sb.AppendLine('')
  }
  return $sb.ToString()
}

function ConvertTo-RsmStatusReport {
  param([object]$Bundle)
  $c = $Bundle.Snapshot.Components
  $rows = foreach ($k in $script:ComponentOrder) {
    $x = $c.$k
    [ordered]@{ key = $k; label = $x.Label; state = $x.State; pids = @($x.Pids); port = $x.PortText; detail = $x.Detail }
  }
  return [ordered]@{
    overall               = $Bundle.Snapshot.Overall
    components            = @($rows)
    openkoreCount         = $Bundle.Snapshot.OpenKoreCount
    duplicate             = $Bundle.Snapshot.Duplicate
    stackStateStale       = $Bundle.Snapshot.StackStateStale
    dashboardStateForeign = $Bundle.Snapshot.DashboardStateForeign
    lifecycleBusy         = $Bundle.Snapshot.LifecycleBusy
    isAdmin               = $Bundle.Snapshot.IsAdmin
    guard                 = [ordered]@{
      mode = $Bundle.Policy.GuardMode; blocked = $Bundle.Guard.Blocked; unknown = $Bundle.Guard.Unknown
      transaction = $Bundle.Guard.TransactionId; leaseStatus = $Bundle.Guard.LeaseStatus; stateLease = $Bundle.Guard.StateLease
      fence = $Bundle.Guard.Fence; pending = $Bundle.Guard.Pending; journalStatus = $Bundle.Guard.JournalStatus
      journalRevision = $Bundle.Guard.JournalRevision; reasons = @($Bundle.Guard.Reasons)
    }
    policy                = [ordered]@{
      canStart = $Bundle.Policy.CanStart; canStop = $Bundle.Policy.CanStop; canRestart = $Bundle.Policy.CanRestart
      blockers = @($Bundle.Policy.Blockers)
    }
    paths                 = [ordered]@{
      ok = $Bundle.Paths.Ok; roStack = $Bundle.Config.RoStackScript; dashboardService = $Bundle.Config.DashboardScript
      login = $Bundle.Config.LoginExe; char = $Bundle.Config.CharExe; map = $Bundle.Config.MapExe
      mariadbService = $Bundle.Config.MariaDbService; missing = @($Bundle.Paths.Missing | ForEach-Object { $_.Name })
    }
    autoStart             = $Bundle.AutoStart.State
  }
}

Export-ModuleMember -Function *-Rsm*
