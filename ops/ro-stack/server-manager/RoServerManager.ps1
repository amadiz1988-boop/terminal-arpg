<#
.SYNOPSIS
  鬼島傳說｜Server Control Center（RO Server Manager V1）

.DESCRIPTION
  CONTROL PLANE：全部啟動／停止／重啟、健康檢查、KRM 部署交易保護。
    所有啟停都包裝 Production canonical 入口：
      ops\ro-stack\ro-stack.ps1          MariaDB 服務 + login/char/map
      ops\ro-stack\dashboard-service.ps1 Dashboard 8788
      Windows 服務 GhostIslandROMariaDB
  OBSERVABILITY PLANE：目前 provider = BASIC_WINDOWS（狀態 fallback）。
    G8L-31 / Prometheus 部署後由 bounded integration patch 接入，控制層不變。
  AUTO_RECOVERY = OFF：偵測到服務停止只會警告，不會自動重啟。

  無介面模式（自動啟動排程與測試使用）：
    RoServerManager.ps1 -Headless -Action Status [-Json]
    RoServerManager.ps1 -Headless -Action Health
    RoServerManager.ps1 -Headless -Action Monitoring [-Json]
    RoServerManager.ps1 -Headless -Action RecentErrors
    RoServerManager.ps1 -Headless -Action Deployment [-Json]   （唯讀部署監控，G104 read model）
    RoServerManager.ps1 -Headless -Action StartAll|StopAll|RestartAll [-DryRun]
#>
[CmdletBinding()]
param(
  [string]$ProductionRoot = 'C:\Users\Administrator\ghost-island-production\ro-stack',
  [switch]$Headless,
  [ValidateSet('Status', 'Health', 'Monitoring', 'Deployment', 'BackupStatus', 'StartAll', 'StopAll', 'RestartAll', 'RecentErrors')]
  [string]$Action = 'Status',
  [switch]$DryRun,
  [switch]$Json,
  [ValidatePattern('^$|^[a-zA-Z0-9_-]{1,80}$')]
  [string]$BackupRunId = ''
)

$ErrorActionPreference = 'Stop'
$coreModule = Join-Path $PSScriptRoot 'RoServerManager.Core.psm1'
$obsModule = Join-Path $PSScriptRoot 'RoServerManager.Observability.psm1'
Import-Module $coreModule -Force -DisableNameChecking
Import-Module $obsModule -Force -DisableNameChecking
$config = Get-RsmConfig -ProductionRoot $ProductionRoot
$productName = '鬼島傳說｜Server Control Center'

if ($Headless) {
  $r = $null
  switch ($Action) {
    'Status' {
      $bundle = Get-RsmStatusBundle -Config $config
      $report = ConvertTo-RsmStatusReport $bundle
      if ($Json) { $report | ConvertTo-Json -Depth 6; exit 0 }
      Write-Host ('PRODUCT = {0}' -f $productName)
      Write-Host ('OVERALL = {0}' -f $report.overall)
      foreach ($row in $report.components) { Write-Host ('{0,-13} {1,-9} PID={2,-8} {3} {4}' -f $row.label, $row.state, ($row.pids -join ','), $row.port, $row.detail) }
      Write-Host ('KRM_GUARD = {0} tx={1} lease={2} fence={3} journal={4} rev{5}' -f $report.guard.mode, $report.guard.transaction, $report.guard.leaseStatus, $report.guard.fence, $report.guard.journalStatus, $report.guard.journalRevision)
      Write-Host ('CAN_START = {0} CAN_STOP = {1} CAN_RESTART = {2}' -f $report.policy.canStart, $report.policy.canStop, $report.policy.canRestart)
      foreach ($b in $report.policy.blockers) { Write-Host ('BLOCKER: {0}' -f $b) }
      exit 0
    }
    'Monitoring' {
      $bundle = Get-RsmStatusBundle -Config $config
      $view = Get-RsmMonitoringView -Config $config -Snapshot $bundle.Snapshot
      if ($Json) { $view | ConvertTo-Json -Depth 6; exit 0 }
      Write-Host ('MONITORING_PROVIDER = {0}' -f $view.ActiveProvider.Id)
      foreach ($p in $view.Providers) { Write-Host ('PROVIDER {0} = {1}' -f $p.Id, $p.State) }
      foreach ($row in $view.Rows) { Write-Host ('{0,-13} {1,-9} PID={2,-8} uptime={3} cpuAvg={4} mem={5} {6}' -f $row.Label, $row.State, $row.Pid, $row.Uptime, $row.CpuAvg, $row.Memory, $row.Port) }
      Write-Host ('HTTP {0} = {1} {2}' -f $view.Http.Url, $view.Http.State, $view.Http.Detail)
      foreach ($p in $view.Placeholders) { Write-Host ('{0} = {1}' -f $p.Label, $p.Text) }
      Write-Host ('AUTO_RECOVERY = {0}' -f $view.AutoRecovery)
      exit 0
    }
    'Deployment' {
      $res = Get-RsmDeploymentMonitor -Config $config
      if ($Json) {
        if ($res.Ok) { $res.Data | ConvertTo-Json -Depth 12 } else { [ordered]@{ ok = $false; error = $res.Error } | ConvertTo-Json }
        exit 0
      }
      $view = ConvertTo-RsmDeploymentView $res
      Write-Host ('DEPLOYMENT = {0}' -f $view.Level)
      Write-Host $view.Headline
      Write-Host $view.Text
      exit 0
    }
    'BackupStatus' {
      $view = Get-RsmBackupView -RunId $BackupRunId
      if ($Json) { $view | ConvertTo-Json -Depth 6; exit 0 }
      Write-Host $view.Headline
      Write-Host $view.Location
      Write-Host $view.DatabaseText
      Write-Host $view.ServerText
      Write-Host $view.RestoreText
      exit 0
    }
    'Health' { $h = Invoke-RsmHealth -Config $config; if ($h.Overall -eq 'HEALTHY') { exit 0 } else { exit 1 } }
    'RecentErrors' { Format-RsmRecentErrors (Get-RsmRecentErrors -Config $config); exit 0 }
    'StartAll' { $r = Invoke-RsmStartAll -Config $config -DryRun:$DryRun }
    'StopAll' { $r = Invoke-RsmStopAll -Config $config -DryRun:$DryRun }
    'RestartAll' { $r = Invoke-RsmRestartAll -Config $config -DryRun:$DryRun }
  }
  if ($r.Outcome -eq 'BLOCKED') { exit 3 }
  if ($r.Ok) { exit 0 } else { exit 1 }
}

# ---------------------------------------------------------------- GUI ----
Add-Type -AssemblyName System.Windows.Forms
Add-Type -AssemblyName System.Drawing
[System.Windows.Forms.Application]::EnableVisualStyles()

$mutexCreated = $false
$mutex = New-Object System.Threading.Mutex($true, 'Global\GhostIslandRoServerManagerGui', [ref]$mutexCreated)
if (-not $mutexCreated) {
  [System.Windows.Forms.MessageBox]::Show('Server Control Center 已經開啟，請使用現有的視窗。', $productName) | Out-Null
  exit 0
}

$C = @{
  Bg = [System.Drawing.Color]::FromArgb(24, 24, 27); Panel = [System.Drawing.Color]::FromArgb(36, 36, 41)
  Text = [System.Drawing.Color]::FromArgb(235, 235, 240); Muted = [System.Drawing.Color]::FromArgb(150, 150, 160)
  Green = [System.Drawing.Color]::FromArgb(63, 185, 80); Yellow = [System.Drawing.Color]::FromArgb(219, 171, 39)
  Red = [System.Drawing.Color]::FromArgb(248, 81, 73); Gray = [System.Drawing.Color]::FromArgb(130, 130, 140)
  Button = [System.Drawing.Color]::FromArgb(55, 55, 64); ButtonOff = [System.Drawing.Color]::FromArgb(42, 42, 48)
  Console = [System.Drawing.Color]::FromArgb(16, 16, 18)
}
$fontUi = New-Object System.Drawing.Font('Microsoft JhengHei UI', 10)
$fontBold = New-Object System.Drawing.Font('Microsoft JhengHei UI', 11, [System.Drawing.FontStyle]::Bold)
$fontTitle = New-Object System.Drawing.Font('Microsoft JhengHei UI', 16, [System.Drawing.FontStyle]::Bold)
$fontBanner = New-Object System.Drawing.Font('Microsoft JhengHei UI', 12, [System.Drawing.FontStyle]::Bold)
$fontMono = New-Object System.Drawing.Font('Consolas', 9.5)

$stateText = @{
  RUNNING = '● 執行中'; STOPPED = '● 停止'; STARTING = '● 啟動中'; ABNORMAL = '● 異常'
  DUPLICATE = '● 重複'; UNKNOWN = '● 未知'; ZERO = '● 0（正常）'; PRESENT = '● 偵測到 OpenKore'
}
function Get-StateColor([string]$s) {
  switch ($s) {
    'RUNNING' { return $C.Green } 'ZERO' { return $C.Green } 'REACHABLE' { return $C.Green } 'ACTIVE' { return $C.Green }
    'STARTING' { return $C.Yellow } 'UNKNOWN' { return $C.Gray } 'NOT_MEASURED' { return $C.Gray }
    default { return $C.Red }
  }
}
function New-Label([string]$text, $font, $color) {
  $l = New-Object System.Windows.Forms.Label
  $l.Text = $text; $l.AutoSize = $true; $l.Margin = New-Object System.Windows.Forms.Padding(4, 6, 4, 6)
  if ($font) { $l.Font = $font }
  if ($color) { $l.ForeColor = $color }
  return $l
}
function New-Grid([int[]]$widths) {
  $g = New-Object System.Windows.Forms.TableLayoutPanel
  $g.Dock = 'Top'; $g.AutoSize = $true; $g.ColumnCount = $widths.Count + 1; $g.BackColor = $C.Panel
  $g.Padding = New-Object System.Windows.Forms.Padding(8)
  foreach ($w in $widths) { [void]$g.ColumnStyles.Add((New-Object System.Windows.Forms.ColumnStyle('Absolute', $w))) }
  [void]$g.ColumnStyles.Add((New-Object System.Windows.Forms.ColumnStyle('Percent', 100)))
  return $g
}
function New-ConsoleBox([string]$name) {
  $t = New-Object System.Windows.Forms.TextBox
  $t.Name = $name; $t.Multiline = $true; $t.ReadOnly = $true; $t.ScrollBars = 'Vertical'; $t.Dock = 'Fill'
  $t.BackColor = $C.Console; $t.ForeColor = $C.Text; $t.Font = $fontMono; $t.BorderStyle = 'FixedSingle'
  return $t
}

$form = New-Object System.Windows.Forms.Form
$form.Text = $productName
$form.StartPosition = 'CenterScreen'
$form.Size = New-Object System.Drawing.Size(1040, 820)
$form.MinimumSize = New-Object System.Drawing.Size(940, 720)
$form.BackColor = $C.Bg; $form.ForeColor = $C.Text; $form.Font = $fontUi

$root = New-Object System.Windows.Forms.TableLayoutPanel
$root.Dock = 'Fill'; $root.ColumnCount = 1; $root.RowCount = 3; $root.Padding = New-Object System.Windows.Forms.Padding(14)
[void]$root.RowStyles.Add((New-Object System.Windows.Forms.RowStyle('AutoSize')))
[void]$root.RowStyles.Add((New-Object System.Windows.Forms.RowStyle('AutoSize')))
[void]$root.RowStyles.Add((New-Object System.Windows.Forms.RowStyle('Percent', 100)))
$form.Controls.Add($root)

$title = New-Label $productName $fontTitle $null
$title.Margin = New-Object System.Windows.Forms.Padding(0, 0, 0, 8)
$root.Controls.Add($title)

$banner = New-Object System.Windows.Forms.Label
$banner.Name = 'Banner'; $banner.Font = $fontBanner; $banner.AutoSize = $false; $banner.Dock = 'Fill'
$banner.Height = 70; $banner.Padding = New-Object System.Windows.Forms.Padding(10, 6, 10, 6)
$banner.BackColor = $C.Panel; $banner.Text = '讀取狀態中…'
$root.Controls.Add($banner)

$tabs = New-Object System.Windows.Forms.TabControl
$tabs.Dock = 'Fill'; $tabs.Font = $fontBold; $tabs.Margin = New-Object System.Windows.Forms.Padding(0, 8, 0, 0)
$root.Controls.Add($tabs)
function New-Tab([string]$text, [string]$name) {
  $p = New-Object System.Windows.Forms.TabPage
  $p.Text = $text; $p.Name = $name; $p.BackColor = $C.Bg; $p.ForeColor = $C.Text; $p.Font = $fontUi
  $p.Padding = New-Object System.Windows.Forms.Padding(8); $p.AutoScroll = $true
  $tabs.TabPages.Add($p)
  return $p
}
$tabOverview = New-Tab 'A. 總覽' 'TabOverview'
$tabControl = New-Tab 'B. 控制' 'TabControl'
$tabMonitor = New-Tab 'C. 監控' 'TabMonitoring'
$tabEvents = New-Tab 'D. 事件' 'TabEvents'
$tabDeploy = New-Tab 'E. 部署監控' 'TabDeployment'
$tabBackup = New-Tab 'F. 備份' 'TabBackup'

# ---- A. Overview
$componentKeys = @('mariadb', 'login', 'char', 'map', 'dashboard', 'openkore')
$componentNames = @{ mariadb = 'MariaDB'; login = 'Login Server'; char = 'Char Server'; map = 'Map Server'; dashboard = 'Dashboard'; openkore = 'OpenKore' }
$info = New-Label '' $null $C.Muted
$info.Name = 'Info'; $info.Dock = 'Top'; $info.MaximumSize = New-Object System.Drawing.Size(960, 0)
$info.Padding = New-Object System.Windows.Forms.Padding(0, 10, 0, 0)
$grid = New-Grid @(150, 200, 110, 170)
foreach ($h in @('SERVER STATUS', '狀態', 'PID', 'Port', '說明')) { $grid.Controls.Add((New-Label $h $fontBold $C.Muted)) }
$rowLabels = @{}
foreach ($k in $componentKeys) {
  $cells = @{}
  foreach ($col in @('name', 'state', 'pid', 'port', 'detail')) {
    $l = New-Label '' $null $null
    if ($col -eq 'name') { $l.Text = $componentNames[$k]; $l.Font = $fontBold }
    elseif ($col -eq 'state') { $l.Text = '● 未知'; $l.Font = $fontBold; $l.ForeColor = $C.Gray; $l.Name = "State_$k" }
    elseif ($col -eq 'detail') { $l.ForeColor = $C.Muted; $l.MaximumSize = New-Object System.Drawing.Size(380, 0) }
    $grid.Controls.Add($l); $cells[$col] = $l
  }
  $rowLabels[$k] = $cells
}
$tabOverview.Controls.Add($info)
$tabOverview.Controls.Add($grid)

# ---- B. Control
$controlLayout = New-Object System.Windows.Forms.TableLayoutPanel
$controlLayout.Dock = 'Fill'; $controlLayout.ColumnCount = 1; $controlLayout.RowCount = 3
[void]$controlLayout.RowStyles.Add((New-Object System.Windows.Forms.RowStyle('AutoSize')))
[void]$controlLayout.RowStyles.Add((New-Object System.Windows.Forms.RowStyle('AutoSize')))
[void]$controlLayout.RowStyles.Add((New-Object System.Windows.Forms.RowStyle('Percent', 100)))
$buttons = New-Object System.Windows.Forms.FlowLayoutPanel
$buttons.Dock = 'Fill'; $buttons.AutoSize = $true; $buttons.WrapContents = $true
function New-BigButton([string]$text, [string]$name) {
  $b = New-Object System.Windows.Forms.Button
  $b.Text = $text; $b.Name = $name; $b.Size = New-Object System.Drawing.Size(150, 52); $b.Font = $fontBold
  $b.FlatStyle = 'Flat'; $b.BackColor = $C.Button; $b.ForeColor = $C.Text; $b.FlatAppearance.BorderColor = $C.Gray
  $b.Margin = New-Object System.Windows.Forms.Padding(0, 0, 10, 8)
  $buttons.Controls.Add($b)
  return $b
}
$btnStart = New-BigButton '全部啟動' 'BtnStartAll'
$btnStop = New-BigButton '全部停止' 'BtnStopAll'
$btnRestart = New-BigButton '全部重啟' 'BtnRestartAll'
$btnHealth = New-BigButton '健康檢查' 'BtnHealth'
$btnOpen = New-BigButton '開啟遊戲網頁' 'BtnOpenDashboard'
$btnRefresh = New-BigButton '重新整理狀態' 'BtnRefresh'
$btnElevate = New-BigButton '以系統管理員重新啟動' 'BtnElevate'
$btnElevate.Size = New-Object System.Drawing.Size(210, 52); $btnElevate.Visible = $false
$controlNote = New-Label '' $null $C.Muted
$controlNote.Name = 'ControlNote'; $controlNote.MaximumSize = New-Object System.Drawing.Size(960, 0)
$logBox = New-ConsoleBox 'EventLog'
$controlLayout.Controls.Add($buttons)
$controlLayout.Controls.Add($controlNote)
$controlLayout.Controls.Add($logBox)
$tabControl.Controls.Add($controlLayout)

# ---- C. Monitoring
$monProvider = New-Label 'Monitoring Provider：Basic Windows' $fontBold $null
$monProvider.Name = 'MonitoringProvider'; $monProvider.Dock = 'Top'
$monGrid = New-Grid @(150, 130, 90, 140, 150, 90, 110)
foreach ($h in @('服務', '狀態', 'PID', 'Uptime', 'CPU（啟動以來平均）', 'RAM', 'Port', '')) { $monGrid.Controls.Add((New-Label $h $fontBold $C.Muted)) }
$monCells = @{}
foreach ($k in @('mariadb', 'login', 'char', 'map', 'dashboard')) {
  $cells = @{}
  foreach ($col in @('name', 'state', 'pid', 'uptime', 'cpu', 'mem', 'port', 'pad')) {
    $l = New-Label '' $null $null
    if ($col -eq 'name') { $l.Text = $componentNames[$k]; $l.Font = $fontBold }
    $monGrid.Controls.Add($l); $cells[$col] = $l
  }
  $monCells[$k] = $cells
}
$monHttp = New-Label 'HTTP health：—' $fontBold $null
$monHttp.Name = 'MonitoringHttp'; $monHttp.Dock = 'Top'
$monPlaceholder = New-Label '' $null $C.Muted
$monPlaceholder.Name = 'MonitoringPlaceholders'; $monPlaceholder.Dock = 'Top'; $monPlaceholder.MaximumSize = New-Object System.Drawing.Size(960, 0)
$tabMonitor.Controls.Add($monPlaceholder)
$tabMonitor.Controls.Add($monHttp)
$tabMonitor.Controls.Add($monGrid)
$tabMonitor.Controls.Add($monProvider)

# ---- D. Events
$eventsLayout = New-Object System.Windows.Forms.TableLayoutPanel
$eventsLayout.Dock = 'Fill'; $eventsLayout.ColumnCount = 1; $eventsLayout.RowCount = 2
[void]$eventsLayout.RowStyles.Add((New-Object System.Windows.Forms.RowStyle('AutoSize')))
[void]$eventsLayout.RowStyles.Add((New-Object System.Windows.Forms.RowStyle('Percent', 100)))
$eventButtons = New-Object System.Windows.Forms.FlowLayoutPanel
$eventButtons.AutoSize = $true; $eventButtons.Dock = 'Fill'
$btnErrors = New-Object System.Windows.Forms.Button
$btnErrors.Text = '查看最近錯誤'; $btnErrors.Name = 'BtnRecentErrors'; $btnErrors.Size = New-Object System.Drawing.Size(150, 46); $btnErrors.Font = $fontBold
$btnErrors.FlatStyle = 'Flat'; $btnErrors.BackColor = $C.Button; $btnErrors.ForeColor = $C.Text
$btnEventsReload = New-Object System.Windows.Forms.Button
$btnEventsReload.Text = '重新讀取事件'; $btnEventsReload.Name = 'BtnEventsReload'; $btnEventsReload.Size = New-Object System.Drawing.Size(150, 46); $btnEventsReload.Font = $fontBold
$btnEventsReload.FlatStyle = 'Flat'; $btnEventsReload.BackColor = $C.Button; $btnEventsReload.ForeColor = $C.Text
$eventButtons.Controls.Add($btnErrors); $eventButtons.Controls.Add($btnEventsReload)
$eventsBox = New-ConsoleBox 'RecentEvents'
$eventsLayout.Controls.Add($eventButtons)
$eventsLayout.Controls.Add($eventsBox)
$tabEvents.Controls.Add($eventsLayout)

# ---- E. Deployment monitor (read-only, G104 read model)
$deployLayout = New-Object System.Windows.Forms.TableLayoutPanel
$deployLayout.Dock = 'Fill'; $deployLayout.ColumnCount = 1; $deployLayout.RowCount = 4
[void]$deployLayout.RowStyles.Add((New-Object System.Windows.Forms.RowStyle('AutoSize')))
[void]$deployLayout.RowStyles.Add((New-Object System.Windows.Forms.RowStyle('AutoSize')))
[void]$deployLayout.RowStyles.Add((New-Object System.Windows.Forms.RowStyle('Percent', 55)))
[void]$deployLayout.RowStyles.Add((New-Object System.Windows.Forms.RowStyle('Percent', 45)))
$deployHeadline = New-Object System.Windows.Forms.Label
$deployHeadline.Name = 'DeployHeadline'; $deployHeadline.Font = $fontBanner; $deployHeadline.AutoSize = $false; $deployHeadline.Dock = 'Fill'
$deployHeadline.Height = 44; $deployHeadline.Padding = New-Object System.Windows.Forms.Padding(10, 8, 10, 6)
$deployHeadline.BackColor = $C.Panel; $deployHeadline.Text = '切換到此分頁時讀取部署狀態…'
$deployBar = New-Object System.Windows.Forms.FlowLayoutPanel
$deployBar.AutoSize = $true; $deployBar.Dock = 'Fill'; $deployBar.Margin = New-Object System.Windows.Forms.Padding(0, 8, 0, 8)
$btnDeployRefresh = New-Object System.Windows.Forms.Button
$btnDeployRefresh.Text = '重新讀取部署狀態'; $btnDeployRefresh.Name = 'BtnDeployRefresh'; $btnDeployRefresh.Size = New-Object System.Drawing.Size(190, 46); $btnDeployRefresh.Font = $fontBold
$btnDeployRefresh.FlatStyle = 'Flat'; $btnDeployRefresh.BackColor = $C.Button; $btnDeployRefresh.ForeColor = $C.Text
$deployNote = New-Label '每 15 秒更新。百分比按已核實階段等權計算，非耗時估計；0% 表示尚無完成證據。唯讀顯示，關閉視窗不影響背景部署。' $null $C.Muted
$deployNote.MaximumSize = New-Object System.Drawing.Size(720, 0)
$deployBar.Controls.Add($btnDeployRefresh); $deployBar.Controls.Add($deployNote)
$deployProgressHost = New-Object System.Windows.Forms.Panel
$deployProgressHost.Name = 'DeployProgress'; $deployProgressHost.Dock = 'Fill'; $deployProgressHost.AutoScroll = $true
$deployBox = New-ConsoleBox 'DeployDetail'
$deployLayout.Controls.Add($deployHeadline)
$deployLayout.Controls.Add($deployBar)
$deployLayout.Controls.Add($deployProgressHost)
$deployLayout.Controls.Add($deployBox)
$tabDeploy.Controls.Add($deployLayout)

# ---- F. Backup. Presentation only until the exact G31 contract is accepted.
$backupLayout = New-Object System.Windows.Forms.TableLayoutPanel
$backupLayout.Dock = 'Fill'; $backupLayout.ColumnCount = 1; $backupLayout.RowCount = 6
foreach ($style in @('AutoSize', 'AutoSize', 'AutoSize')) { [void]$backupLayout.RowStyles.Add((New-Object System.Windows.Forms.RowStyle($style))) }
foreach ($percent in @(40, 27, 33)) { [void]$backupLayout.RowStyles.Add((New-Object System.Windows.Forms.RowStyle('Percent', $percent))) }
$backupHeadline = New-Label '備份後端待接線；目的地路徑待確認' $fontBanner $C.Gray
$backupHeadline.Name = 'BackupHeadline'; $backupHeadline.Dock = 'Fill'
$backupBar = New-Object System.Windows.Forms.FlowLayoutPanel
$backupBar.AutoSize = $true; $backupBar.Dock = 'Fill'; $backupBar.WrapContents = $true
$backupButtons = @{}
foreach ($spec in @(@('Database', '手動資料庫備份'), @('Server', '手動伺服器備份'), @('Restore', '還原驗證（獨立目標）'), @('Refresh', '重新讀取備份狀態'))) {
  $b = New-Object System.Windows.Forms.Button
  $b.Name = 'BtnBackup' + $spec[0]; $b.Text = $spec[1]; $b.Size = New-Object System.Drawing.Size(215, 46)
  $b.Font = $fontBold; $b.FlatStyle = 'Flat'; $b.BackColor = $C.Button; $b.ForeColor = $C.Text
  $b.Enabled = ($spec[0] -eq 'Refresh'); $b.Margin = New-Object System.Windows.Forms.Padding(0, 4, 8, 4)
  $backupBar.Controls.Add($b); $backupButtons[$spec[0]] = $b
}
$backupNote = New-Label 'LOCAL 本機多磁碟。最近備份與上方服務健康分開；完整性、交易一致性與真實還原各自驗證。備份功能待啟用，手動動作暫停使用；關閉視窗不代表已取消工作。' $null $C.Muted
$backupNote.Name = 'BackupNote'; $backupNote.MaximumSize = New-Object System.Drawing.Size(960, 0)
$backupLayout.Controls.Add($backupHeadline); $backupLayout.Controls.Add($backupBar); $backupLayout.Controls.Add($backupNote)
$backupBoxes = @{}
foreach ($spec in @(@('Database', '資料庫備份：E / D / C'), @('Server', '伺服器備份：E / D'), @('Restore', '資料庫還原驗證：獨立目標'))) {
  $group = New-Object System.Windows.Forms.GroupBox
  $group.Text = $spec[1]; $group.Dock = 'Fill'; $group.ForeColor = $C.Text
  $box = New-ConsoleBox ('Backup' + $spec[0] + 'Detail')
  $group.Controls.Add($box); $backupLayout.Controls.Add($group); $backupBoxes[$spec[0]] = $box
}
$tabBackup.Controls.Add($backupLayout)

$queue = New-Object 'System.Collections.Concurrent.ConcurrentQueue[string]'
$script:Bundle = $null
$script:Refresh = $null
$script:Job = $null
$script:JobName = ''
$script:Tick = 0
$script:DeployRefresh = $null
$script:DeployTick = 0
$script:DeploymentView = $null
$isAdmin = Test-RsmIsAdmin

function Add-LogLine([string]$line) {
  if ($logBox.TextLength -gt 200000) { $logBox.Text = $logBox.Text.Substring($logBox.TextLength - 100000) }
  $logBox.AppendText($line + [Environment]::NewLine)
}
function Write-UiLog([string]$msg) { Add-LogLine ('[{0}] {1}' -f (Get-Date -Format 'HH:mm:ss'), $msg) }

function New-Worker([string]$scriptText, [hashtable]$arguments) {
  $iss = [System.Management.Automation.Runspaces.InitialSessionState]::CreateDefault()
  $iss.ImportPSModule(@($coreModule, $obsModule))
  $rs = [runspacefactory]::CreateRunspace($iss)
  $rs.Open()
  $ps = [powershell]::Create()
  $ps.Runspace = $rs
  [void]$ps.AddScript($scriptText)
  foreach ($k in $arguments.Keys) { [void]$ps.AddParameter($k, $arguments[$k]) }
  return @{ PS = $ps; Runspace = $rs; Handle = $ps.BeginInvoke() }
}
function Close-Worker($w) {
  $result = $null
  try { $result = $w.PS.EndInvoke($w.Handle) } catch { Write-UiLog ('背景工作錯誤：{0}' -f $_.Exception.Message) }
  foreach ($e in @($w.PS.Streams.Error)) { Write-UiLog ('背景工作錯誤：{0}' -f $e) }
  $w.PS.Dispose(); $w.Runspace.Dispose()
  return $result
}

$refreshScript = @'
param($Root)
$cfg = Get-RsmConfig -ProductionRoot $Root
$bundle = Get-RsmStatusBundle -Config $cfg
$view = Get-RsmMonitoringView -Config $cfg -Snapshot $bundle.Snapshot
[pscustomobject]@{ Bundle = $bundle; Monitoring = $view }
'@
$actionScript = @'
param($Root, $Name, $Queue)
$cfg = Get-RsmConfig -ProductionRoot $Root
$log = { param($line) $Queue.Enqueue($line) }.GetNewClosure()
switch ($Name) {
  'StartAll' { Invoke-RsmStartAll -Config $cfg -Log $log }
  'StopAll' { Invoke-RsmStopAll -Config $cfg -Log $log }
  'RestartAll' { Invoke-RsmRestartAll -Config $cfg -Log $log }
  'Health' { Invoke-RsmHealth -Config $cfg -Log $log }
}
'@

function Start-StatusRefresh {
  if ($script:Refresh) { return }
  $script:Refresh = New-Worker $refreshScript @{ Root = $config.ProductionRoot }
}

$deployScript = @'
param($Root)
$cfg = Get-RsmConfig -ProductionRoot $Root
$res = Get-RsmDeploymentMonitor -Config $cfg
[pscustomobject]@{ View = (ConvertTo-RsmDeploymentView $res) }
'@

function Start-DeployRefresh {
  if ($script:DeployRefresh) { return }
  $script:DeployRefresh = New-Worker $deployScript @{ Root = $config.ProductionRoot }
}

function Show-Deployment($view) {
  $script:DeploymentView = $view
  $deployHeadline.Text = $view.Headline
  $deployHeadline.ForeColor = [System.Drawing.Color]::Black
  $deployHeadline.BackColor = switch ($view.Level) { 'IDLE' { $C.Green } 'RUNNING' { $C.Yellow } 'ACTIVE' { $C.Yellow } 'ATTENTION' { $C.Red } default { $C.Gray } }
  $deployBox.Text = $view.Text
  $scrollY = -$deployProgressHost.AutoScrollPosition.Y
  $deployProgressHost.SuspendLayout()
  try {
    while ($deployProgressHost.Controls.Count) { $deployProgressHost.Controls[0].Dispose() }
    $grid = New-Grid @(210)
    $grid.Name = 'DeploymentProgressRows'
    $grid.ColumnCount = 4; $grid.ColumnStyles.Clear()
    foreach ($width in @(210, 0, 82, 280)) {
      $style = 'Absolute'; if ($width -eq 0) { $style = 'Percent'; $width = 100 }
      [void]$grid.ColumnStyles.Add((New-Object System.Windows.Forms.ColumnStyle($style, $width)))
    }
    $rowIndex = 0
    foreach ($row in @((Get-RsmProperty $view 'ProgressRows') | Where-Object { $_ })) {
      $name = New-Label $row.Label $fontUi $C.Text
      $name.AutoSize = $false; $name.Dock = 'Fill'; $name.AutoEllipsis = $true
      $bar = New-Object System.Windows.Forms.ProgressBar
      $bar.Name = 'Progress-' + $row.Id; $bar.AccessibleName = $row.Label
      $bar.Dock = 'Fill'; $bar.Margin = New-Object System.Windows.Forms.Padding(4, 12, 4, 12)
      $bar.Minimum = 0; $bar.Maximum = 100; $bar.Style = 'Continuous'
      $number = '無法估算'; $bar.Enabled = $false
      if ($null -ne $row.Percent) { $bar.Value = [int]$row.Percent; $number = '{0}%' -f $row.Percent; $bar.Enabled = $true }
      $bar.AccessibleDescription = $number + '；' + $row.Detail
      $valueLabel = New-Label $number $fontBold $C.Text
      $detailLabel = New-Label $row.Detail $fontUi $C.Muted
      $detailLabel.AutoSize = $false; $detailLabel.Dock = 'Fill'
      [void]$grid.RowStyles.Add((New-Object System.Windows.Forms.RowStyle('Absolute', 52)))
      $grid.Controls.Add($name, 0, $rowIndex); $grid.Controls.Add($bar, 1, $rowIndex)
      $grid.Controls.Add($valueLabel, 2, $rowIndex); $grid.Controls.Add($detailLabel, 3, $rowIndex)
      $rowIndex++
    }
    $grid.RowCount = $rowIndex
    $deployProgressHost.Controls.Add($grid)
  } finally { $deployProgressHost.ResumeLayout() }
  $deployProgressHost.AutoScrollPosition = New-Object System.Drawing.Point(0, $scrollY)
}

function Update-DeploymentProgressFreshness {
  $observed = Get-RsmProperty $script:DeploymentView 'ProgressObservedAt'
  if (-not $observed) { return }
  $at = [datetimeoffset]::MinValue
  if (-not [datetimeoffset]::TryParse([string]$observed, [ref]$at) -or ([datetimeoffset]::UtcNow - $at).TotalSeconds -ge 30 -or $at -gt [datetimeoffset]::UtcNow) {
    Show-Deployment ([pscustomobject]@{ Level = 'UNKNOWN'; Headline = '資料已過期，等待更新'; Text = $deployBox.Text; ProgressRows = @(Get-RsmDeploymentProgress $null) })
  }
}

function Show-Backup($view) {
  $backupHeadline.Text = $view.Headline
  $backupBoxes.Database.Text = $view.DatabaseText
  $backupBoxes.Server.Text = $view.ServerText
  $backupBoxes.Restore.Text = $view.RestoreText
  Set-ButtonEnabled $backupButtons.Database $false
  Set-ButtonEnabled $backupButtons.Server $false
  Set-ButtonEnabled $backupButtons.Restore $false
}

function Set-ButtonEnabled($b, [bool]$enabled) {
  $b.Enabled = $enabled
  if ($enabled) { $b.BackColor = $C.Button; $b.ForeColor = $C.Text } else { $b.BackColor = $C.ButtonOff; $b.ForeColor = $C.Gray }
}

function Update-Buttons {
  $busy = [bool]$script:Job
  $p = $null; if ($script:Bundle) { $p = $script:Bundle.Policy }
  Set-ButtonEnabled $btnStart ((-not $busy) -and $p -and $p.CanStart)
  Set-ButtonEnabled $btnStop ((-not $busy) -and $p -and $p.CanStop)
  Set-ButtonEnabled $btnRestart ((-not $busy) -and $p -and $p.CanRestart)
  Set-ButtonEnabled $btnHealth (-not $busy)
  Set-ButtonEnabled $btnRefresh $true
  Set-ButtonEnabled $btnOpen $true
  $btnElevate.Visible = (-not $isAdmin)
}

function Show-Events {
  $ev = Get-RsmRecentEvents -Config $config
  $sb = New-Object System.Text.StringBuilder
  foreach ($pair in @(@('最近錯誤', $ev.Errors), @('最近啟動', $ev.Starts), @('最近停止', $ev.Stops), @('最近 health failure', $ev.HealthFailures), @('Dashboard 啟停紀錄（canonical lifecycle-audit）', $ev.DashboardAudit))) {
    [void]$sb.AppendLine(('===== {0} =====' -f $pair[0]))
    if (@($pair[1]).Count -eq 0) { [void]$sb.AppendLine('（目前沒有紀錄）') }
    foreach ($l in @($pair[1])) { [void]$sb.AppendLine([string]$l) }
    [void]$sb.AppendLine('')
  }
  $eventsBox.Text = $sb.ToString()
}

function Show-Monitoring($view) {
  $monProvider.Text = ('Monitoring Provider：{0}    G8L-31 / Prometheus：{1}    AUTO_RECOVERY：{2}' -f $view.ActiveProvider.Label, $view.G8L31.Status, $view.AutoRecovery)
  foreach ($row in $view.Rows) {
    $cells = $monCells[$row.Key]
    $cells.state.Text = $stateText[$row.State]; $cells.state.ForeColor = Get-StateColor $row.State
    $cells.pid.Text = $(if ($row.Pid) { [string]$row.Pid } else { '—' })
    $cells.uptime.Text = $row.Uptime; $cells.cpu.Text = $row.CpuAvg; $cells.mem.Text = $row.Memory; $cells.port.Text = $row.Port
  }
  $monHttp.Text = ('HTTP health {0}：{1} {2}' -f $view.Http.Url, $view.Http.State, $view.Http.Detail)
  $monHttp.ForeColor = Get-StateColor $view.Http.State
  $lines = @('G8L-31 Observability（尚未接入，不顯示推測數值）：')
  foreach ($p in $view.Placeholders) { $lines += ('  {0,-18} {1}' -f $p.Label, $p.Text) }
  $lines += ''
  $lines += $view.CpuNote
  $lines += '服務停止時只會在畫面警告，不會自動重啟（AUTO_RECOVERY = OFF）。'
  $monPlaceholder.Text = ($lines -join [Environment]::NewLine)
}

function Show-Bundle($b) {
  $script:Bundle = $b
  $snap = $b.Snapshot
  foreach ($k in $componentKeys) {
    $comp = $snap.Components.$k
    $cells = $rowLabels[$k]
    $label = $stateText[$comp.State]; if (-not $label) { $label = '● ' + $comp.State }
    $cells.state.Text = $label
    $cells.state.ForeColor = Get-StateColor $comp.State
    $cells.pid.Text = $(if (@($comp.Pids).Count -gt 0) { ($comp.Pids -join ', ') } else { '—' })
    $cells.port.Text = $comp.PortText
    $cells.port.ForeColor = $(if ($comp.PortText -match 'LISTENING') { $C.Green } elseif ($comp.PortText) { $C.Red } else { $C.Muted })
    $cells.detail.Text = $comp.Detail
  }
  if ($snap.OpenKoreCount -gt 0) { $rowLabels.openkore.state.Text = ('● OpenKore Count = {0}' -f $snap.OpenKoreCount) }

  $mode = $b.Policy.GuardMode
  $lines = @()
  $color = $C.Green
  switch ($snap.Overall) {
    'HEALTHY' { $lines += '全部服務運作中（HEALTHY）'; $color = $C.Green }
    'DEGRADED' { $lines += '部分服務沒有正常運作（DEGRADED）'; $color = $C.Yellow }
    'DOWN' { $lines += '伺服器全部停止（DOWN）'; $color = $C.Red }
    'DUPLICATE' { $lines += 'DUPLICATE RUNTIME DETECTED：偵測到重複程序，已禁止啟動與重啟'; $color = $C.Red }
  }
  if ($mode -eq 'DEPLOYMENT_ACTIVE') { $lines += 'DEPLOYMENT ACTIVE：' + $b.Policy.GuardMessage; $color = $C.Red }
  elseif ($mode -ne 'CLEAR') { $lines += $b.Policy.GuardMessage; $color = $C.Red }
  if ($snap.OpenKoreCount -gt 0) { $lines += ('警告：OpenKore Count = {0}，應為 0' -f $snap.OpenKoreCount); $color = $C.Red }
  if (-not $isAdmin) { $lines += '需要系統管理員權限才能啟停伺服器（到「控制」分頁按「以系統管理員重新啟動」）' }
  if ($script:Job) { $lines += ('執行中：{0}…' -f $script:JobName); if ($color -eq $C.Green) { $color = $C.Yellow } }
  $banner.Text = ($lines -join [Environment]::NewLine)
  $banner.ForeColor = [System.Drawing.Color]::Black
  $banner.BackColor = $color

  $g = $b.Guard
  $txt = '部署交易：'
  if ($g.TransactionId) {
    $leaseText = 'NONE'; if ($g.LeaseStatus) { $leaseText = $g.LeaseStatus }
    $txt += ('{0}｜租約 {1}｜fence {2}｜journal {3} rev{4}' -f $g.TransactionId, $leaseText, $g.Fence, $g.JournalStatus, $g.JournalRevision)
  } else { $txt += '無' }
  $txt += ('    KRM Guard：{0}' -f $mode)
  $adminText = '一般使用者'; if ($isAdmin) { $adminText = '系統管理員' }
  $autoText = '關閉'; if ($b.AutoStart.Enabled) { $autoText = '開啟' }
  $txt += [Environment]::NewLine + ('權限：{0}    登入後自動啟動：{1}    自動刷新：每 3 秒（唯讀）    最後更新：{2}' -f $adminText, $autoText, (Get-Date -Format 'HH:mm:ss'))
  if ($snap.StackStateStale) { $txt += [Environment]::NewLine + '提示：偵測到重開機前留下的舊執行狀態，全部啟動會先用 ro-stack.ps1 stop 清除。' }
  $info.Text = $txt

  $notes = @()
  $blockers = @($b.Policy.Blockers)
  if ($blockers.Count -gt 0) { $notes += ('啟停已停用：{0}' -f ($blockers -join '；')) }
  elseif ($b.Policy.StartNote) { $notes += $b.Policy.StartNote }
  $notes += ('控制入口：{0}｜{1}｜Windows 服務 {2}' -f $config.RoStackScript, $config.DashboardScript, $config.MariaDbService)
  $controlNote.Text = ($notes -join [Environment]::NewLine)
  Update-Buttons
}

function Start-Action([string]$name, [string]$label) {
  if ($script:Job) { return }
  $script:JobName = $label
  Write-UiLog ('開始：{0}' -f $label)
  $script:Job = New-Worker $actionScript @{ Root = $config.ProductionRoot; Name = $name; Queue = $queue }
  Update-Buttons
}

$timer = New-Object System.Windows.Forms.Timer
$timer.Interval = 250
$timer.Add_Tick({
    $line = $null
    while ($queue.TryDequeue([ref]$line)) { Add-LogLine $line }
    if ($script:Refresh -and $script:Refresh.Handle.IsCompleted) {
      $result = Close-Worker $script:Refresh
      $script:Refresh = $null
      if ($result -and @($result).Count -gt 0) {
        $r = @($result)[-1]
        Show-Bundle $r.Bundle
        Show-Monitoring $r.Monitoring
      }
    }
    if ($script:Job -and $script:Job.Handle.IsCompleted) {
      [void](Close-Worker $script:Job)
      Write-UiLog ('結束：{0}' -f $script:JobName)
      $script:Job = $null; $script:JobName = ''
      Start-StatusRefresh
      Show-Events
    }
    if ($script:DeployRefresh -and $script:DeployRefresh.Handle.IsCompleted) {
      $res = Close-Worker $script:DeployRefresh
      $script:DeployRefresh = $null
      if ($res -and @($res).Count -gt 0) { Show-Deployment (@($res)[-1]).View }
      else { Show-Deployment ([pscustomobject]@{ Level = 'UNKNOWN'; Headline = 'UNKNOWN：背景讀取沒有回傳資料'; Text = '背景讀取沒有回傳資料，畫面不推測部署狀態。' }) }
    }
    if ($tabs.SelectedTab -eq $tabDeploy) {
      Update-DeploymentProgressFreshness
      $script:DeployTick++
      if ($script:DeployTick -ge 60) { $script:DeployTick = 0; Start-DeployRefresh }
    }
    $script:Tick++
    if ($script:Tick -ge 12) { $script:Tick = 0; Start-StatusRefresh }
  })

$btnRefresh.Add_Click({ Start-StatusRefresh; Write-UiLog '重新整理狀態' })
$btnHealth.Add_Click({ $tabs.SelectedTab = $tabControl; Start-Action 'Health' '健康檢查' })
$btnStart.Add_Click({ Start-Action 'StartAll' '全部啟動' })
$btnStop.Add_Click({
    $ans = [System.Windows.Forms.MessageBox]::Show('確定要停止全部伺服器？玩家會被斷線。', '全部停止', 'YesNo', 'Warning')
    if ($ans -eq 'Yes') { Start-Action 'StopAll' '全部停止' }
  })
$btnRestart.Add_Click({
    $ans = [System.Windows.Forms.MessageBox]::Show('確定要重啟全部伺服器？玩家會被斷線。', '全部重啟', 'YesNo', 'Warning')
    if ($ans -eq 'Yes') { Start-Action 'RestartAll' '全部重啟' }
  })
$btnOpen.Add_Click({
    $url = Get-RsmDashboardUrl $config
    Write-UiLog ('開啟遊戲網頁 {0}' -f $url)
    Start-Process $url
  })
$btnEventsReload.Add_Click({ Show-Events })
$btnDeployRefresh.Add_Click({ Start-DeployRefresh })
$backupButtons.Refresh.Add_Click({ Show-Backup (Get-RsmBackupView -RunId $BackupRunId) })
$tabs.Add_SelectedIndexChanged({ if ($tabs.SelectedTab -eq $tabDeploy) { $script:DeployTick = 0; Start-DeployRefresh } })
$btnErrors.Add_Click({
    $text = Format-RsmRecentErrors (Get-RsmRecentErrors -Config $config -Lines 80)
    $f = New-Object System.Windows.Forms.Form
    $f.Text = '最近錯誤 / Log（唯讀，每個來源最後 30～80 行）'; $f.Size = New-Object System.Drawing.Size(1100, 750); $f.StartPosition = 'CenterParent'
    $t = New-ConsoleBox 'RecentErrorsText'
    $t.ScrollBars = 'Both'; $t.WordWrap = $false
    $t.Text = ($text -replace "(?<!\r)\n", "`r`n")
    $f.Controls.Add($t)
    [void]$f.ShowDialog($form)
  })
$btnElevate.Add_Click({
    $psExe = Join-Path $env:SystemRoot 'System32\WindowsPowerShell\v1.0\powershell.exe'
    $argText = ('-NoProfile -ExecutionPolicy Bypass -STA -WindowStyle Hidden -File "{0}" -ProductionRoot "{1}"' -f $PSCommandPath, $config.ProductionRoot)
    try {
      $mutex.ReleaseMutex(); $mutex.Dispose(); $script:MutexReleased = $true
      Start-Process -FilePath $psExe -ArgumentList $argText -Verb RunAs | Out-Null
      $form.Close()
    } catch {
      Write-UiLog ('無法以系統管理員重新啟動：{0}' -f $_.Exception.Message)
    }
  })
$form.Add_FormClosing({
    param($sender, $e)
    if ($script:Job) {
      [System.Windows.Forms.MessageBox]::Show(('「{0}」還在執行，請等它完成再關閉視窗。' -f $script:JobName), $productName) | Out-Null
      $e.Cancel = $true
    }
  })
$form.Add_Shown({
    Write-UiLog ('{0} 已開啟。Production：{1}' -f $productName, $config.ProductionRoot)
    Write-UiLog ('rAthena 控制入口：{0}' -f $config.RoStackScript)
    Write-UiLog ('Dashboard 控制入口：{0}' -f $config.DashboardScript)
    Write-UiLog ('MariaDB 服務：{0}' -f $config.MariaDbService)
    $paths = Test-RsmConfigPaths $config
    foreach ($m in $paths.Missing) { Write-UiLog ('缺少必要檔案：{0} → {1}' -f $m.Name, $m.Path) }
    Update-Buttons
    Show-Events
    Start-StatusRefresh
    $timer.Start()
  })

Update-Buttons
Show-Backup (Get-RsmBackupView -RunId $BackupRunId)
[void]$form.ShowDialog()
$timer.Stop()
if (-not (Get-Variable -Name MutexReleased -Scope Script -ErrorAction SilentlyContinue)) { try { $mutex.ReleaseMutex(); $mutex.Dispose() } catch {} }
