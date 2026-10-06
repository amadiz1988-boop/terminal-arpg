# Ghost Island Server Control Center - OBSERVABILITY PLANE seam.
# Control authority stays in RoServerManager.Core.psm1 (canonical entrypoints).
# This module only reads and presents. Providers:
#   BASIC_WINDOWS     ACTIVE now. Current-status fallback from Windows process,
#                     port and a single local HTTP readback. No history, no
#                     collection daemon, no probing framework.
#   G8L31_PROMETHEUS  Reserved for G8L-31 Server Reliability & Observability.
#                     Detected only by a local SCM lookup of its documented
#                     service names. Never connects to Prometheus/exporters
#                     until the bounded G8L-31 integration patch adds the adapter.
Set-StrictMode -Version 2.0
$ErrorActionPreference = 'Stop'
Import-Module (Join-Path $PSScriptRoot 'RoServerManager.Core.psm1') -DisableNameChecking

# Service names and ports from ops/server-reliability/phase2b-install-manifest.md
# (G8L-31 source ee9832a70eecbf3783701397f30b425194f3d79c).
$script:G8L31Components = @(
  [pscustomobject]@{ Key = 'prometheus'; Label = 'Prometheus'; Service = 'GhostIslandPrometheus'; Endpoint = '127.0.0.1:9090' },
  [pscustomobject]@{ Key = 'blackbox'; Label = 'Blackbox'; Service = 'GhostIslandBlackbox'; Endpoint = '127.0.0.1:9115' },
  [pscustomobject]@{ Key = 'windows_exporter'; Label = 'Windows Exporter'; Service = 'GhostIslandWindowsExporter'; Endpoint = '127.0.0.1:9182' }
)
$script:AutoRecovery = 'OFF'

function Get-RsmG8L31Status {
  param([scriptblock]$ServiceLookup)
  if (-not $ServiceLookup) { $ServiceLookup = { param($name) Get-Service -Name $name -ErrorAction SilentlyContinue } }
  $items = foreach ($c in $script:G8L31Components) {
    $svc = & $ServiceLookup $c.Service
    $state = 'NOT_INSTALLED'
    if ($svc) { $state = ('INSTALLED_{0}' -f ([string]$svc.Status).ToUpperInvariant()) }
    [pscustomobject]@{ Key = $c.Key; Label = $c.Label; Service = $c.Service; Endpoint = $c.Endpoint; State = $state }
  }
  $installed = @($items | Where-Object { $_.State -ne 'NOT_INSTALLED' }).Count
  $running = @($items | Where-Object { $_.State -eq 'INSTALLED_RUNNING' }).Count
  $status = 'NOT_DEPLOYED'
  if ($installed -gt 0) { $status = 'PARTIAL' }
  if ($running -eq @($items).Count) { $status = 'AVAILABLE_ADAPTER_PENDING' }
  return [pscustomobject]@{ Status = $status; Components = @($items) }
}

function Get-RsmObservabilityProviders {
  param([object]$G8L31)
  if (-not $G8L31) { $G8L31 = Get-RsmG8L31Status }
  return @(
    [pscustomobject]@{ Id = 'BASIC_WINDOWS'; Label = 'Basic Windows'; State = 'ACTIVE'; Note = '目前狀態 fallback：Windows 程序、port 與本機 HTTP readback' },
    [pscustomobject]@{ Id = 'G8L31_PROMETHEUS'; Label = 'G8L-31 / Prometheus'; State = $G8L31.Status; Note = '等 G8L-31 正式部署並完成整合 patch 後才會使用' }
  )
}

# The provider used for monitoring data. BASIC_WINDOWS until the G8L-31
# adapter exists; detecting G8L-31 services alone does not switch the source.
function Get-RsmActiveObservabilityProvider {
  param([object[]]$Providers)
  return ($Providers | Where-Object { $_.Id -eq 'BASIC_WINDOWS' } | Select-Object -First 1)
}

function Get-RsmBasicProcessMetric {
  param([int]$ProcessId)
  $p = Get-Process -Id $ProcessId -ErrorAction SilentlyContinue
  if (-not $p) { return [pscustomobject]@{ Uptime = $null; CpuAvgPercent = $null; MemoryMB = $null } }
  $uptime = $null; $cpu = $null
  try {
    $uptime = (Get-Date) - $p.StartTime
    if ($uptime.TotalSeconds -gt 0) {
      $cpu = [Math]::Round(($p.TotalProcessorTime.TotalSeconds / $uptime.TotalSeconds / [Environment]::ProcessorCount) * 100, 1)
    }
  } catch {}
  return [pscustomobject]@{ Uptime = $uptime; CpuAvgPercent = $cpu; MemoryMB = [Math]::Round($p.WorkingSet64 / 1MB, 0) }
}

function Format-RsmUptime {
  param([object]$Uptime)
  if ($null -eq $Uptime) { return '—' }
  if ($Uptime.TotalDays -ge 1) { return ('{0}天 {1}時 {2}分' -f [int][Math]::Floor($Uptime.TotalDays), $Uptime.Hours, $Uptime.Minutes) }
  return ('{0}時 {1}分 {2}秒' -f $Uptime.Hours, $Uptime.Minutes, $Uptime.Seconds)
}

function Get-RsmMonitoringView {
  [CmdletBinding()]
  param([Parameter(Mandatory = $true)][object]$Config, [Parameter(Mandatory = $true)][object]$Snapshot, [object]$G8L31, [switch]$SkipHttp)
  if (-not $G8L31) { $G8L31 = Get-RsmG8L31Status }
  $providers = Get-RsmObservabilityProviders $G8L31
  $active = Get-RsmActiveObservabilityProvider $providers
  $rows = foreach ($k in @('mariadb', 'login', 'char', 'map', 'dashboard')) {
    $comp = $Snapshot.Components.$k
    $pidValue = $null; if (@($comp.Pids).Count -eq 1) { $pidValue = [int]@($comp.Pids)[0] }
    $m = $null; if ($pidValue) { $m = Get-RsmBasicProcessMetric $pidValue }
    $cpuText = '—'; $memText = '—'; $upText = '—'
    if ($m) {
      if ($null -ne $m.CpuAvgPercent) { $cpuText = ('{0}%' -f $m.CpuAvgPercent) }
      if ($null -ne $m.MemoryMB) { $memText = ('{0} MB' -f $m.MemoryMB) }
      $upText = Format-RsmUptime $m.Uptime
    }
    [pscustomobject]@{ Key = $k; Label = $comp.Label; State = $comp.State; Pid = $pidValue; Port = $comp.PortText; Uptime = $upText; CpuAvg = $cpuText; Memory = $memText }
  }
  $url = Get-RsmDashboardUrl $Config
  $http = [pscustomobject]@{ Url = $url; State = 'NOT_MEASURED'; Detail = 'Dashboard port 未監聽' }
  if (-not $SkipHttp -and $Snapshot.Components.dashboard.PortListening) {
    $h = Test-RsmHttp $url 2
    if ($h.Ok) { $http = [pscustomobject]@{ Url = $url; State = 'REACHABLE'; Detail = ('HTTP {0}' -f $h.Status) } }
    else { $http = [pscustomobject]@{ Url = $url; State = 'UNREACHABLE'; Detail = $h.Error } }
  }
  $placeholders = @()
  foreach ($c in $G8L31.Components) {
    $text = '[Not installed]'
    if ($c.State -ne 'NOT_INSTALLED') { $text = ('[{0}｜等待 G8L-31 整合 patch]' -f $c.State) }
    $placeholders += [pscustomobject]@{ Label = $c.Label; Text = $text }
  }
  $placeholders += [pscustomobject]@{ Label = 'Crash Dumps'; Text = '[Unavailable until G8L-31]' }
  $placeholders += [pscustomobject]@{ Label = 'Backup'; Text = '[Future]' }
  $placeholders += [pscustomobject]@{ Label = 'Recovery'; Text = '[Future]' }
  return [pscustomobject]@{
    ActiveProvider = $active
    Providers      = @($providers)
    G8L31          = $G8L31
    Rows           = @($rows)
    Http           = $http
    Placeholders   = @($placeholders)
    AutoRecovery   = $script:AutoRecovery
    CpuNote        = 'CPU 為程序啟動以來的平均值；即時與長期趨勢由 G8L-31 提供'
  }
}

# Recent operator events. Reads the Manager's own log and the canonical
# Dashboard lifecycle audit. Tail-bounded; no aggregation or database.
function Get-RsmRecentEvents {
  param([Parameter(Mandatory = $true)][object]$Config, [int]$Lines = 400, [int]$PerCategory = 8, [string]$ManagerLogPath)
  if (-not $ManagerLogPath) { $ManagerLogPath = Get-RsmManagerLogPath }
  $manager = @(); if (Test-Path -LiteralPath $ManagerLogPath) { $manager = @(Get-Content -LiteralPath $ManagerLogPath -Tail $Lines -Encoding UTF8 -ErrorAction SilentlyContinue) }
  $auditPath = Join-Path $Config.DashboardRuntime 'lifecycle-audit.log'
  $audit = @(); if (Test-Path -LiteralPath $auditPath) { $audit = @(Get-Content -LiteralPath $auditPath -Tail 100 -ErrorAction SilentlyContinue) }
  $pick = { param($src, $pattern) @($src | Where-Object { $_ -match $pattern } | Select-Object -Last $PerCategory) }
  return [pscustomobject]@{
    Starts         = & $pick $manager '(started PID|全部啟動結果：(STARTED|FAILED)|全部重啟結果：(RESTARTED|FAILED))'
    Stops          = & $pick $manager '(MariaDB stopped|全部停止結果：(STOPPED|FAILED)|全部服務已停止)'
    HealthFailures = & $pick $manager '(健康檢查 FAIL|OVERALL = (DEGRADED|DOWN))'
    Errors         = & $pick $manager '(失敗|startup failed|已阻擋|已中止|仍未停止)'
    DashboardAudit = & $pick $audit 'event=(start|stop|start_failed)'
  }
}

# ---- Deployment monitor (read-only presentation of the G104 read model) ----
# Source: ops/ro-stack/dashboard/deployment-status-read-model.mjs, exact G104
# blob from 2ed51e7b. The bridge only prints its krm-deployment-monitor-v1
# projection. This module never writes lease, journal, fence or runner files
# and never decides whether a deployment succeeded.
$script:DeploymentRunnerRoot = 'C:\Users\Administrator\.local\ghost-island-deployment-runs'

function Get-RsmDeploymentMonitorPaths {
  return [pscustomobject]@{
    Bridge     = (Join-Path $PSScriptRoot 'deployment-monitor.mjs')
    ReadModel  = (Join-Path (Split-Path $PSScriptRoot -Parent) 'dashboard\deployment-status-read-model.mjs')
    RunnerRoot = $script:DeploymentRunnerRoot
  }
}

function Get-RsmDeploymentMonitor {
  param([Parameter(Mandatory = $true)][object]$Config, [string]$BridgePath, [string]$RunnerRoot, [string]$NodePath, [int]$TimeoutSec = 20)
  $paths = Get-RsmDeploymentMonitorPaths
  if (-not $BridgePath) { $BridgePath = $paths.Bridge }
  if (-not $RunnerRoot) { $RunnerRoot = $paths.RunnerRoot }
  if (-not $NodePath) { $cmd = Get-Command node.exe -ErrorAction SilentlyContinue; if ($cmd) { $NodePath = $cmd.Source } }
  $fail = { param($code) [pscustomobject]@{ Ok = $false; Data = $null; Error = $code; ObservedAt = (Get-Date) } }
  if (-not $NodePath -or -not (Test-Path -LiteralPath $NodePath)) { return (& $fail 'NODE_NOT_FOUND') }
  if (-not (Test-Path -LiteralPath $BridgePath)) { return (& $fail ('BRIDGE_MISSING ' + $BridgePath)) }
  $psi = New-Object System.Diagnostics.ProcessStartInfo
  $psi.FileName = $NodePath
  $psi.Arguments = ('"{0}" "{1}" "{2}"' -f $BridgePath, $Config.ProductionRoot, $RunnerRoot)
  $psi.UseShellExecute = $false
  $psi.CreateNoWindow = $true
  $psi.RedirectStandardOutput = $true
  $psi.RedirectStandardError = $true
  $psi.StandardOutputEncoding = [Text.Encoding]::UTF8
  $p = [System.Diagnostics.Process]::Start($psi)
  try {
    $outTask = $p.StandardOutput.ReadToEndAsync()
    $null = $p.StandardError.ReadToEndAsync()
    if (-not $p.WaitForExit($TimeoutSec * 1000)) { try { $p.Kill() } catch {}; return (& $fail ('TIMEOUT {0}s' -f $TimeoutSec)) }
    $out = $outTask.Result
  } finally { $p.Dispose() }
  $data = $null
  try { $data = $out | ConvertFrom-Json } catch { return (& $fail 'OUTPUT_NOT_JSON') }
  if ($null -eq $data) { return (& $fail 'OUTPUT_EMPTY') }
  if ($data.schema_version -ne 'krm-deployment-monitor-v1') {
    $msg = 'SCHEMA_UNEXPECTED'
    if (Get-RsmProperty $data 'error') { $msg = 'READ_MODEL_ERROR ' + $data.error }
    return (& $fail $msg)
  }
  return [pscustomobject]@{ Ok = $true; Data = $data; Error = $null; ObservedAt = (Get-Date) }
}

function Get-RsmDeploymentProgress {
  param([object]$Data, [datetimeoffset]$Now = [datetimeoffset]::UtcNow)
  $rows = New-Object 'System.Collections.Generic.List[object]'
  $names = [ordered]@{ admission = '來源准入'; seal = '封存'; apply = '套用'; health = '健康檢查'; acceptance = '驗收'; finalize = '結案' }
  $at = [datetimeoffset]::MinValue
  $fresh = [datetimeoffset]::TryParse([string](Get-RsmProperty $Data 'observed_at'), [ref]$at) -and ($Now - $at).TotalSeconds -ge 0 -and ($Now - $at).TotalSeconds -lt 30
  $t = Get-RsmProperty $Data 'transaction'
  $phases = @((Get-RsmProperty $Data 'phases') | Where-Object { $_ })
  $errors = @((Get-RsmProperty $Data 'errors') | Where-Object { $_ })
  $valid = $fresh -and $errors.Count -eq 0 -and (Get-RsmProperty $t 'id') -and (Get-RsmProperty $t 'status') -notin @('', 'UNKNOWN') -and $phases.Count -eq $names.Count
  $completed = 0
  foreach ($id in $names.Keys) {
    $matches = @($phases | Where-Object { (Get-RsmProperty $_ 'id') -ceq $id })
    if ($matches.Count -ne 1 -or (Get-RsmProperty $matches[0] 'status') -notin @('HASH_BOUND_COMPLETE', 'RECEIPT_BOUND_COMPLETE', 'NOT_PROVEN')) { $valid = $false; continue }
    if ($matches[0].status -in @('HASH_BOUND_COMPLETE', 'RECEIPT_BOUND_COMPLETE')) { $completed++ }
  }
  $last = Get-RsmProperty $Data 'last_successful_product'
  $closed = (Get-RsmProperty $t 'status') -ceq 'FINALIZED' -and (Get-RsmProperty $last 'id') -ceq (Get-RsmProperty $t 'id') -and (Get-RsmProperty $last 'verified') -ceq $true -and (Get-RsmProperty $Data 'product_success') -ceq $true -and (Get-RsmProperty $t 'terminal_prefix') -eq 7 -and -not (Get-RsmProperty $t 'lease_present') -and -not (Get-RsmProperty $t 'pending_present')
  if ($completed -eq $names.Count -and -not $closed) { $valid = $false }
  $percent = $null; $detail = '資料不足，無法確認'
  if (-not $fresh) { $detail = '資料過期或觀察時間無效' }
  if ($valid) {
    $percent = [int][Math]::Floor(100 * $completed / $names.Count)
    $detail = '{0}/{1} 個階段有完成證據；{2}' -f $completed, $names.Count, (Get-RsmProperty $t 'status')
    if (Get-RsmProperty $t 'recovery_required') { $detail += '；需處理復原' }
  }
  $rows.Add([pscustomobject]@{ Id = 'transaction'; Label = ('部署交易 {0}' -f (Get-RsmProperty $t 'id')); Percent = $percent; Detail = $detail })
  foreach ($id in $names.Keys) {
    $value = $null; $text = $detail
    if ($valid) {
      $p = $phases | Where-Object { $_.id -ceq $id } | Select-Object -First 1
      $value = 0; $text = '尚無完成證據'
      if ($p.status -in @('HASH_BOUND_COMPLETE', 'RECEIPT_BOUND_COMPLETE')) { $value = 100; $text = '完成證據已核實' }
    }
    $rows.Add([pscustomobject]@{ Id = $id; Label = $names[$id]; Percent = $value; Detail = $text })
  }
  foreach ($r in @((Get-RsmProperty $Data 'runners') | Where-Object { $_ })) {
    $value = $null; $text = [string](Get-RsmProperty $r 'status')
    if (-not $fresh) { $text = '資料過期，待重新讀取' }
    elseif ($text -ceq 'EXITED' -and (Get-RsmProperty $r 'exit_code') -ceq 0) { $value = 100; $text = '工作已結束；產品部署結果另見交易' }
    elseif ($text -ceq 'RUNNING') { $text = '執行中；未提供步驟總數' }
    elseif ($text -ceq 'EXITED') { $text = '失敗；結束碼 ' + (Get-RsmProperty $r 'exit_code') }
    elseif ($text -ceq 'INTERRUPTED') { $text = '已中斷' }
    else { $text = '狀態未知；' + (Get-RsmProperty $r 'error_code') }
    $rows.Add([pscustomobject]@{ Id = ('runner-' + (Get-RsmProperty $r 'run_id')); Label = ('背景工作 ' + (Get-RsmProperty $r 'run_id')); Percent = $value; Detail = $text })
  }
  return $rows.ToArray()
}

function ConvertTo-RsmDeploymentView {
  param([Parameter(Mandatory = $true)][object]$Result)
  $nl = [Environment]::NewLine
  if (-not $Result.Ok) {
    return [pscustomobject]@{ Level = 'UNKNOWN'; Headline = 'UNKNOWN：無法讀取部署狀態'; Running = 0; ProgressRows = @(Get-RsmDeploymentProgress $null)
      Text = ('讀取失敗：{0}{1}畫面不推測部署狀態，也不影響部署 runner。' -f $Result.Error, $nl) }
  }
  $d = $Result.Data
  $t = $d.transaction
  $errors = @($d.errors | Where-Object { $_ })
  $runners = @($d.runners | Where-Object { $_ })
  $running = @($runners | Where-Object { $_.status -eq 'RUNNING' }).Count
  $active = ($t.lease_present -or $t.pending_present -or ($t.status -ne 'FINALIZED'))
  if ($errors.Count -gt 0 -or $t.status -eq 'UNKNOWN') { $level = 'UNKNOWN'; $head = 'UNKNOWN：部署證據不完整或無法驗證' }
  elseif ($t.recovery_required) { $level = 'ATTENTION'; $head = 'RECOVERY REQUIRED：交易標示需要復原' }
  elseif ($running -gt 0) { $level = 'RUNNING'; $head = ('部署 runner 心跳中（{0} 個）' -f $running) }
  elseif ($active) { $level = 'ACTIVE'; $head = ('部署交易進行中：{0}' -f $t.status) }
  elseif ($d.product_success) { $level = 'IDLE'; $head = '沒有進行中的部署；最後產品有收據證據' }
  else { $level = 'UNKNOWN'; $head = 'UNKNOWN：最後產品未驗證' }
  $yes = { param($v) if ($v) { '是' } else { '否' } }
  $short = { param($h) if ($h) { ([string]$h).Substring(0, [Math]::Min(16, ([string]$h).Length)) } else { '—' } }
  $phaseName = @{ admission = '准入'; seal = '封存'; apply = '套用'; health = '健康'; acceptance = '驗收'; finalize = '結案' }
  $phaseText = @{ HASH_BOUND_COMPLETE = '已完成（hash 證據）'; RECEIPT_BOUND_COMPLETE = '已完成（收據證據）'; NOT_PROVEN = '未證實' }
  $sb = New-Object System.Text.StringBuilder
  [void]$sb.AppendLine(('觀察時間：{0}（唯讀呈現，不裁決部署結果）' -f $d.observed_at))
  [void]$sb.AppendLine('')
  [void]$sb.AppendLine('===== 目前交易 =====')
  $txId = '—'; if ($t.id) { $txId = $t.id }
  [void]$sb.AppendLine(('交易：{0}' -f $txId))
  [void]$sb.AppendLine(('狀態：{0}    revision {1}    fence {2}' -f $t.status, $t.revision, $t.fence))
  [void]$sb.AppendLine(('租約存在：{0}    pending 存在：{1}    需要復原：{2}' -f (& $yes $t.lease_present), (& $yes $t.pending_present), (& $yes $t.recovery_required)))
  [void]$sb.AppendLine('')
  [void]$sb.AppendLine('===== 階段 =====')
  foreach ($p in @($d.phases)) {
    $n = $phaseName[[string]$p.id]; if (-not $n) { $n = [string]$p.id }
    $s = $phaseText[[string]$p.status]; if (-not $s) { $s = [string]$p.status }
    [void]$sb.AppendLine(('  {0,-6} {1}' -f $n, $s))
  }
  [void]$sb.AppendLine('')
  [void]$sb.AppendLine('===== 最後成功產品 =====')
  $last = $d.last_successful_product
  $lastId = '—'; if ($last.id) { $lastId = $last.id }
  $receiptSha = $null; if ($last.receipt) { $receiptSha = $last.receipt.sha256 }
  [void]$sb.AppendLine(('{0}    收據驗證：{1}    receipt {2}' -f $lastId, (& $yes $last.verified), (& $short $receiptSha)))
  [void]$sb.AppendLine('')
  [void]$sb.AppendLine('===== 部署 runner =====')
  if ($runners.Count -eq 0) { [void]$sb.AppendLine('（沒有 runner 紀錄）') }
  foreach ($r in $runners) {
    $line = '  {0}  run {1}' -f $r.status, $r.run_id
    if ($null -ne (Get-RsmProperty $r 'exit_code')) { $line += ('  exit {0}' -f $r.exit_code) }
    $hb = Get-RsmProperty $r 'heartbeat'; if ($hb) { $line += ('  heartbeat {0}' -f $hb.at) }
    $ec = Get-RsmProperty $r 'error_code'; if ($ec) { $line += ('  error {0}' -f $ec) }
    [void]$sb.AppendLine($line)
  }
  [void]$sb.AppendLine('RUNNING 只代表 15 秒內有 hash 綁定的心跳，沒有探測程序是否存活；runner 結束（exit 0）不等於產品成功。')
  [void]$sb.AppendLine('')
  [void]$sb.AppendLine('===== 阻擋 / 錯誤 =====')
  if ($errors.Count -eq 0) { [void]$sb.AppendLine('（無）') }
  foreach ($e in $errors) { [void]$sb.AppendLine('  ' + $e) }
  [void]$sb.AppendLine(('Product drift：{0}' -f $d.product_drift))
  [void]$sb.AppendLine('')
  [void]$sb.AppendLine('===== 證據 =====')
  foreach ($prop in $d.anchors.PSObject.Properties) {
    $a = $prop.Value
    $present = '缺'; if ($a.present) { $present = '有' }
    $pathText = '—'; if ($a.path) { $pathText = $a.path }
    [void]$sb.AppendLine(('  {0,-16} {1}  {2}  {3}' -f $prop.Name, $present, (& $short $a.sha256), $pathText))
  }
  return [pscustomobject]@{ Level = $level; Headline = $head; Running = $running; Text = $sb.ToString(); ProgressRows = @(Get-RsmDeploymentProgress $d); ProgressObservedAt = $d.observed_at }
}

# ---- Backup presentation seam. G31 runner/status contract is pending. ----
# Records below are private normalized presentation inputs, not the planned
# backup-run-v1 JSON or a runner interface. No backend is invoked here.
function Get-RsmBackupTargets {
  return @(
    [pscustomobject]@{ Key = 'server-e'; Kind = 'SERVER'; Label = '伺服器 / E'; Path = 'E:\GhostIsland\Backups\Server' },
    [pscustomobject]@{ Key = 'server-d'; Kind = 'SERVER'; Label = '伺服器 / D'; Path = 'D:\GhostIsland\Backups\Server' },
    [pscustomobject]@{ Key = 'database-e'; Kind = 'DATABASE'; Label = '資料庫 / E'; Path = 'E:\GhostIsland\Backups\Database' },
    [pscustomobject]@{ Key = 'database-d'; Kind = 'DATABASE'; Label = '資料庫 / D'; Path = 'D:\GhostIsland\Backups\Database' },
    [pscustomobject]@{ Key = 'database-c'; Kind = 'DATABASE'; Label = '資料庫 / C'; Path = 'C:\GhostIslandBackups\Database' }
  )
}

# Pinned G31 dc939888e3c51a31654e4aeae1448995216b1852: metadata only.
function Test-RsmBackupReceiptData($Data) {
  function Require($Condition) { if (-not $Condition) { throw 'INVALID_RECEIPT' } }
  function Fields($Object, [string[]]$Names) {
    Require ($Object -is [pscustomobject])
    foreach ($name in $Names) { Require ($null -ne $Object.PSObject.Properties[$name]) }
  }
  function Bytes($Value) {
    return ($null -eq $Value -or (($Value -is [int] -or $Value -is [long] -or $Value -is [double]) -and $Value -ge 0 -and $Value -le 9007199254740991 -and [math]::Truncate($Value) -eq $Value))
  }
  function Iso($Value, [bool]$Nullable = $true) {
    if ($null -eq $Value) { return $Nullable }
    $parsed = [datetimeoffset]::MinValue
    return ($Value -is [string] -and $Value -match '^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}(\.\d+)?(Z|[+-]\d{2}:\d{2})$' -and [datetimeoffset]::TryParse($Value, [ref]$parsed))
  }
  function Hash($Value) { return ($null -eq $Value -or ($Value -is [string] -and $Value -match '^[a-fA-F0-9]{64}$')) }
  function Target($Value) {
    Fields $Value @('root','locality','status','bytes','sha256','startedAt','completedAt')
    Require ($Value.root -is [string] -and [IO.Path]::IsPathRooted($Value.root))
    try { [void][IO.Path]::GetFullPath($Value.root) } catch { throw 'INVALID_RECEIPT' }
    Require ($Value.locality -ceq 'LOCAL_ONLY' -and $Value.status -cin @('NOT_RUN','COPYING','HASH_VERIFIED','FAILED'))
    Require ((Bytes $Value.bytes) -and (Hash $Value.sha256) -and (Iso $Value.startedAt) -and (Iso $Value.completedAt))
    if ($Value.status -ceq 'HASH_VERIFIED') { Require ($null -ne $Value.bytes -and $null -ne $Value.sha256 -and $null -ne $Value.completedAt) }
  }
  Fields $Data @('schema','id','sourceSha','mode','evidenceClass','status','error','startedAt','completedAt','backup','restore','retention','offsite','consistency','cleanup','capabilities','targets','artifacts')
  Require ($Data.schema -ceq 'backup-run-v1')
  Require ($null -eq $Data.id -or $Data.id -is [string])
  Require ($null -eq $Data.sourceSha -or ($Data.sourceSha -is [string] -and $Data.sourceSha -match '^[a-fA-F0-9]{40}$'))
  Require ($null -eq $Data.error -or ($Data.error -is [string] -and $Data.error -match '^[A-Z0-9_]+$'))
  Require ($Data.mode -cin @('DRY_RUN','EXECUTE') -and $Data.evidenceClass -cin @('FILE_FIXTURE_ONLY','NATIVE_TOOLS') -and $Data.status -cin @('DRY_RUN','COMPLETED','FAILED','BLOCKED'))
  Require ((Iso $Data.startedAt $false) -and (Iso $Data.completedAt))
  Require ($Data.backup -cin @('NOT_RUN','FILE_FIXTURE_PASS','INTEGRITY_VERIFIED_RESTORE_UNVERIFIED') -and $Data.restore -ceq 'NOT_VERIFIED')
  Require ($Data.retention -ceq 'OFF' -and $Data.offsite -is [bool] -and -not $Data.offsite)
  Require ($Data.consistency -is [string] -and $Data.cleanup -is [string])
  Fields $Data.capabilities @('nativeBackup','databaseRestore','persistentJobStatus')
  foreach ($name in @('nativeBackup','databaseRestore','persistentJobStatus')) {
    $value = $Data.capabilities.PSObject.Properties[$name].Value
    Require ($value -is [bool] -and -not $value)
  }
  Require ($Data.targets -is [array] -and $Data.artifacts -is [array])
  foreach ($target in $Data.targets) {
    Fields $target @('kind'); Require ($target.kind -cin @('database','server')); Target $target
  }
  foreach ($artifact in $Data.artifacts) {
    Fields $artifact @('kind','snapshotId','sha256','bytes','files','payload','metadata','integrity','consistency','destinations')
    Require ($artifact.kind -cin @('database','server') -and $artifact.snapshotId -is [string] -and (Hash $artifact.snapshotId) -and $artifact.sha256 -is [string] -and (Hash $artifact.sha256))
    Require ($null -ne $artifact.bytes -and (Bytes $artifact.bytes) -and $artifact.files -is [array] -and $artifact.destinations -is [array] -and $artifact.integrity -is [string] -and $artifact.consistency -is [string])
    foreach ($file in $artifact.files) {
      Fields $file @('path','bytes','sha256')
      Require ($file.path -is [string] -and $null -ne $file.bytes -and (Bytes $file.bytes) -and $file.sha256 -is [string] -and (Hash $file.sha256))
    }
    if ($null -ne $artifact.payload) {
      Fields $artifact.payload @('bytes','sha256')
      Require ($null -ne $artifact.payload.bytes -and (Bytes $artifact.payload.bytes) -and $artifact.payload.sha256 -is [string] -and (Hash $artifact.payload.sha256))
    }
    if ($null -ne $artifact.metadata) {
      Fields $artifact.metadata @('engines','tableCount','estimatedBytes')
      Require ($artifact.metadata.engines -is [array] -and $null -ne $artifact.metadata.tableCount -and (Bytes $artifact.metadata.tableCount) -and $null -ne $artifact.metadata.estimatedBytes -and (Bytes $artifact.metadata.estimatedBytes))
      foreach ($engine in $artifact.metadata.engines) { Require ($engine -is [string]) }
    }
    foreach ($destination in $artifact.destinations) { Target $destination }
  }
  return $true
}

function Read-RsmBackupReceipt([string]$TargetRoot) {
  $file = Join-Path $TargetRoot 'manifest.json'
  $stream = $null; $memory = $null
  try {
    if (-not (Test-Path -LiteralPath $file -ErrorAction Stop)) { return [pscustomobject]@{ State = 'NOT_RUN'; Data = $null; Error = '' } }
    $stream = [IO.File]::Open($file, [IO.FileMode]::Open, [IO.FileAccess]::Read, [IO.FileShare]::Read)
    if ($stream.Length -gt 16MB) { throw 'RECEIPT_TOO_LARGE' }
    $memory = New-Object IO.MemoryStream
    $buffer = New-Object byte[] 65536
    while (($count = $stream.Read($buffer, 0, $buffer.Length)) -gt 0) {
      if ($memory.Length + $count -gt 16MB) { throw 'RECEIPT_TOO_LARGE' }
      $memory.Write($buffer, 0, $count)
    }
    $text = [Text.UTF8Encoding]::new($false, $true).GetString($memory.ToArray()).TrimStart([char]0xFEFF)
    $data = $text | ConvertFrom-Json -ErrorAction Stop
    [void](Test-RsmBackupReceiptData $data)
    return [pscustomobject]@{ State = 'READABLE'; Data = $data; Error = '' }
  } catch {
    return [pscustomobject]@{ State = 'UNKNOWN'; Data = $null; Error = 'READ_ERROR' }
  } finally {
    if ($stream) { $stream.Dispose() }; if ($memory) { $memory.Dispose() }
  }
}

function ConvertTo-RsmBackupReceiptRecord($Receipt, [string]$Key, [string]$TargetRoot, [string]$RunId) {
  $record = [pscustomobject]@{ Key = $Key; ReceiptState = $Receipt.State; EvidenceClass = ''; TargetStatus = $Receipt.State; TargetBytes = $null; ReceiptRoot = $TargetRoot; JobStatus = ''; ConsistencyText = '未驗證'; Error = $Receipt.Error }
  if ($Receipt.State -ne 'READABLE') { return $record }
  $data = $Receipt.Data
  $kind = 'database'; if ($Key.StartsWith('server-')) { $kind = 'server' }
  $matches = @($data.targets | Where-Object { $_.kind -ceq $kind -and [IO.Path]::GetFullPath($_.root) -eq [IO.Path]::GetFullPath($TargetRoot) })
  if ($data.id -cne $RunId -or $matches.Count -ne 1) { $record.ReceiptState = 'UNKNOWN'; $record.TargetStatus = 'UNKNOWN'; $record.Error = 'RECEIPT_TARGET_OR_ID_MISMATCH'; return $record }
  $record.EvidenceClass = $data.evidenceClass; $record.TargetStatus = $matches[0].status
  $record.TargetBytes = $matches[0].bytes; $record.JobStatus = $data.status; $record.Error = $data.error
  if ($data.evidenceClass -ceq 'FILE_FIXTURE_ONLY') { $record.ConsistencyText = '未驗證（檔案 fixture）' }
  return $record
}

function ConvertTo-RsmBackupView {
  param([object[]]$Records = @())
  $rows = New-Object 'System.Collections.Generic.List[object]'
  $restores = New-Object 'System.Collections.Generic.List[object]'
  foreach ($target in @(Get-RsmBackupTargets)) {
    $matches = @($Records | Where-Object { (Get-RsmProperty $_ 'Key') -eq $target.Key })
    $record = $null; if ($matches.Count -eq 1) { $record = $matches[0] }
    $displayPath = $target.Path; $pathState = '待確認'
    $last = '未驗證'; $size = '未驗證'; $verification = '未驗證'; $consistency = '未驗證'; $state = '未設定'; $errorText = ''
    if ($record) {
      $errorText = [string](Get-RsmProperty $record 'Error')
      $verified = Get-RsmProperty $record 'BackupReceiptVerified'
      $at = [string](Get-RsmProperty $record 'LastSuccessAt')
      $bytes = Get-RsmProperty $record 'LastSuccessBytes'
      $dateValue = [datetimeoffset]::MinValue; $byteValue = 0L
      $metadataValid = [datetimeoffset]::TryParse($at, [ref]$dateValue) -and [long]::TryParse([string]$bytes, [ref]$byteValue) -and $byteValue -ge 0
      if ($verified -is [bool] -and $verified -and $metadataValid -and (Get-RsmProperty $record 'BackupVerification') -eq 'PASS') {
        $last = $at; $size = ('{0:N0} bytes' -f $byteValue); $verification = 'PASS（備份收據）'; $state = '已驗證備份'
      } elseif ($verified -is [bool] -and $verified -and (Get-RsmProperty $record 'BackupVerification') -eq 'FAIL') {
        $verification = 'FAIL（備份驗證）'; $state = '驗證失敗'
      } else { $state = '未驗證' }
      $consistencyReceipt = Get-RsmProperty $record 'ConsistencyReceiptVerified'
      if ($consistencyReceipt -is [bool] -and $consistencyReceipt -and (Get-RsmProperty $record 'ConsistencyResult') -in @('PASS', 'FAIL')) { $consistency = [string](Get-RsmProperty $record 'ConsistencyResult') }
      if ($errorText) { $state = '錯誤' }
      $receiptState = [string](Get-RsmProperty $record 'ReceiptState')
      if ($receiptState) {
        $displayPath = [string](Get-RsmProperty $record 'ReceiptRoot'); $pathState = '批次收據位置'
        # Current G31 evidence never proves a real backup, consistency or restore.
        $last = '未驗證'; $verification = '未驗證'; $consistency = '未驗證'; $size = '未驗證'
        $state = $receiptState
        if ($receiptState -eq 'READABLE') {
          $class = [string](Get-RsmProperty $record 'EvidenceClass')
          $state = [string](Get-RsmProperty $record 'TargetStatus') + '；整體 ' + [string](Get-RsmProperty $record 'JobStatus')
          if ($class -eq 'FILE_FIXTURE_ONLY') { $state += '（檔案 fixture）' } else { $state += '（收據資料，真實備份未驗證）' }
          if ((Get-RsmProperty $record 'TargetStatus') -eq 'HASH_VERIFIED') { $verification = 'HASH_VERIFIED（收據；真實備份未驗證）' }
          $targetBytes = Get-RsmProperty $record 'TargetBytes'
          if ($null -ne $targetBytes) { $size = ('{0:N0} bytes（收據）' -f $targetBytes) }
          $consistency = [string](Get-RsmProperty $record 'ConsistencyText')
        }
      }
    }
    if ($matches.Count -gt 1) { $state = '未知'; $errorText = '同一目的地有重複資料，待後端確認。' }
    $rows.Add([pscustomobject]@{ Key = $target.Key; Kind = $target.Kind; Label = $target.Label; Path = $displayPath; PathState = $pathState; State = $state; LastSuccessAt = $last; Size = $size; Verification = $verification; Consistency = $consistency; Error = $errorText })
    if ($target.Kind -eq 'DATABASE') {
      $result = '未驗證'; $restoreTarget = '待設定（獨立資料庫）'; $restoreAt = '未驗證'
      if ($record) {
        $restoreReceipt = Get-RsmProperty $record 'RestoreReceiptVerified'
        $isolated = Get-RsmProperty $record 'RestoreTargetIsolated'
        $restoreResult = Get-RsmProperty $record 'RestoreResult'
        $restoreName = [string](Get-RsmProperty $record 'RestoreTarget')
        $restoreTime = [string](Get-RsmProperty $record 'RestoreVerifiedAt')
        $restoreDate = [datetimeoffset]::MinValue
        if ($restoreReceipt -is [bool] -and $restoreReceipt -and $isolated -is [bool] -and $isolated -and $restoreName -and [datetimeoffset]::TryParse($restoreTime, [ref]$restoreDate)) {
          if ($restoreResult -in @('PASS', 'FAIL')) { $restoreTarget = $restoreName; $restoreAt = $restoreTime; $result = [string]$restoreResult + '（獨立還原收據）' }
        }
      }
      $restores.Add([pscustomobject]@{ Key = $target.Key; Label = $target.Label; Target = $restoreTarget; Result = $result; VerifiedAt = $restoreAt })
    }
  }
  $serverText = New-Object System.Text.StringBuilder
  $databaseText = New-Object System.Text.StringBuilder
  $restoreText = New-Object System.Text.StringBuilder
  foreach ($row in $rows) {
    $sb = $serverText; if ($row.Kind -eq 'DATABASE') { $sb = $databaseText }
    $errorDisplay = '未確認'; if ($row.Error) { $errorDisplay = $row.Error }
    [void]$sb.AppendLine(('{0}｜{1}（路徑{2}）' -f $row.Label, $row.Path, $row.PathState))
    [void]$sb.AppendLine(('最近成功：{0}    大小：{1}    完整性：{2}' -f $row.LastSuccessAt, $row.Size, $row.Verification))
    $extra = ''; if ($row.Kind -eq 'DATABASE') { $extra = '    交易一致性：' + $row.Consistency }
    [void]$sb.AppendLine(('狀態：{0}{1}    錯誤：{2}' -f $row.State, $extra, $errorDisplay))
    [void]$sb.AppendLine('')
  }
  foreach ($row in $restores) {
    [void]$restoreText.AppendLine(('{0}｜目標：{1}' -f $row.Label, $row.Target))
    [void]$restoreText.AppendLine(('真實還原：{0}    驗證時間：{1}' -f $row.Result, $row.VerifiedAt))
    [void]$restoreText.AppendLine('')
  }
  return [pscustomobject]@{ BackendState = 'PENDING'; Headline = '備份後端待接線；目的地路徑待確認'; Location = 'LOCAL 本機多磁碟'; Rows = $rows.ToArray(); RestoreRows = $restores.ToArray(); ServerText = $serverText.ToString(); DatabaseText = $databaseText.ToString(); RestoreText = $restoreText.ToString(); CanBackup = $false; CanRestoreVerify = $false }
}

function Get-RsmBackupView([string]$RunId = '') {
  if ($RunId -and $RunId -cnotmatch '^[a-zA-Z0-9_-]{1,80}$') { throw 'INVALID_BACKUP_RUN_ID' }
  $records = @()
  if ($RunId) {
    foreach ($target in @(Get-RsmBackupTargets)) {
      $root = Join-Path $target.Path $RunId
      $receipt = Read-RsmBackupReceipt $root
      $records += ConvertTo-RsmBackupReceiptRecord $receipt $target.Key $root $RunId
    }
  }
  $view = ConvertTo-RsmBackupView -Records $records
  $view.Headline = '備份執行未啟用；待指定備份批次'
  if ($RunId) { $view.Headline = '批次 ' + $RunId + '：唯讀收據；真實備份與還原未驗證' }
  return $view
}

Export-ModuleMember -Function *-Rsm*
