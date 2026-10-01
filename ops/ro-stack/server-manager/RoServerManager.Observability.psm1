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

Export-ModuleMember -Function *-Rsm*
