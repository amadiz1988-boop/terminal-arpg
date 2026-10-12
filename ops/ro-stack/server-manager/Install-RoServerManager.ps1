<#
.SYNOPSIS
  鬼島傳說｜Server Control Center 桌面捷徑與「登入後自動啟動」安裝工具。

.EXAMPLE
  Install-RoServerManager.ps1 -Action InstallShortcut           建立桌面捷徑
  Install-RoServerManager.ps1 -Action InstallShortcut -DryRun   只顯示將要做的事
  Install-RoServerManager.ps1 -Action EnableAutoStart           Windows 登入後自動執行「全部啟動」（預設關閉）
  Install-RoServerManager.ps1 -Action DisableAutoStart          關閉自動啟動
  Install-RoServerManager.ps1 -Action Status                    查看捷徑與自動啟動狀態

.NOTES
  自動啟動使用 Windows 工作排程器，執行與 GUI 相同的 canonical 全部啟動
  （RoServerManager.ps1 -Headless -Action StartAll），因此同樣受 KRM 部署交易、
  重複程序與生命週期鎖保護。被阻擋時只記錄，不會強行啟動。
#>
[CmdletBinding()]
param(
  [ValidateSet('InstallShortcut', 'RemoveShortcut', 'EnableAutoStart', 'DisableAutoStart', 'Status')]
  [string]$Action = 'InstallShortcut',
  [switch]$DryRun,
  [string]$DesktopPath = [Environment]::GetFolderPath('Desktop'),
  [string]$ShortcutName = '鬼島 Server Control Center.lnk',
  [string]$TaskName = 'GhostIslandRO-ServerManager-AutoStart',
  [string]$ProductionRoot = 'C:\Users\Administrator\ghost-island-production\ro-stack'
)

$ErrorActionPreference = 'Stop'
$managerScript = Join-Path $PSScriptRoot 'RoServerManager.ps1'
$psExe = Join-Path $env:SystemRoot 'System32\WindowsPowerShell\v1.0\powershell.exe'
$shortcutPath = Join-Path $DesktopPath $ShortcutName
$guiArgs = ('-NoProfile -ExecutionPolicy Bypass -STA -WindowStyle Hidden -File "{0}" -ProductionRoot "{1}"' -f $managerScript, $ProductionRoot)
$taskArgs = ('-NoProfile -ExecutionPolicy Bypass -WindowStyle Hidden -File "{0}" -ProductionRoot "{1}" -Headless -Action StartAll' -f $managerScript, $ProductionRoot)

function Write-Plan([string]$text) { Write-Host ('{0}{1}' -f $(if ($DryRun) { 'DRY-RUN ' } else { '' }), $text) }

if (-not (Test-Path -LiteralPath $managerScript)) { throw ('MANAGER_SCRIPT_MISSING {0}' -f $managerScript) }

switch ($Action) {
  'InstallShortcut' {
    Write-Plan ('SHORTCUT_PATH = {0}' -f $shortcutPath)
    Write-Plan ('SHORTCUT_TARGET = {0}' -f $psExe)
    Write-Plan ('SHORTCUT_ARGUMENTS = {0}' -f $guiArgs)
    Write-Plan 'SHORTCUT_RUN_AS_ADMIN = YES'
    if ($DryRun) { Write-Host 'DRY-RUN no file written.'; exit 0 }
    if (-not (Test-Path -LiteralPath $DesktopPath)) { throw ('DESKTOP_PATH_MISSING {0}' -f $DesktopPath) }
    $shell = New-Object -ComObject WScript.Shell
    $lnk = $shell.CreateShortcut($shortcutPath)
    $lnk.TargetPath = $psExe
    $lnk.Arguments = $guiArgs
    $lnk.WorkingDirectory = $PSScriptRoot
    $lnk.IconLocation = (Join-Path $env:SystemRoot 'System32\shell32.dll') + ',15'
    $lnk.Description = '鬼島傳說｜Server Control Center'
    $lnk.WindowStyle = 7
    $lnk.Save()
    [void][Runtime.InteropServices.Marshal]::ReleaseComObject($shell)
    # Shell link header flag SLDF_RUNAS_USER (0x2000) lives in byte 0x15 bit 0x20.
    $bytes = [IO.File]::ReadAllBytes($shortcutPath)
    $bytes[0x15] = $bytes[0x15] -bor 0x20
    [IO.File]::WriteAllBytes($shortcutPath, $bytes)
    Write-Host ('SHORTCUT_CREATED {0}' -f $shortcutPath)
  }
  'RemoveShortcut' {
    Write-Plan ('REMOVE {0}' -f $shortcutPath)
    if ($DryRun) { exit 0 }
    if (Test-Path -LiteralPath $shortcutPath) { Remove-Item -LiteralPath $shortcutPath -Force; Write-Host 'SHORTCUT_REMOVED' } else { Write-Host 'SHORTCUT_NOT_PRESENT' }
  }
  'EnableAutoStart' {
    $user = [Security.Principal.WindowsIdentity]::GetCurrent().Name
    Write-Plan ('TASK_NAME = {0}' -f $TaskName)
    Write-Plan ('TASK_TRIGGER = AtLogOn user={0}' -f $user)
    Write-Plan ('TASK_ACTION = {0} {1}' -f $psExe, $taskArgs)
    Write-Plan 'TASK_RUN_LEVEL = Highest'
    if ($DryRun) { Write-Host 'DRY-RUN no task registered.'; exit 0 }
    $taskAction = New-ScheduledTaskAction -Execute $psExe -Argument $taskArgs -WorkingDirectory $PSScriptRoot
    $trigger = New-ScheduledTaskTrigger -AtLogOn -User $user
    $principal = New-ScheduledTaskPrincipal -UserId $user -LogonType Interactive -RunLevel Highest
    $settings = New-ScheduledTaskSettingsSet -AllowStartIfOnBatteries -DontStopIfGoingOnBatteries -ExecutionTimeLimit (New-TimeSpan -Minutes 15) -MultipleInstances IgnoreNew
    Register-ScheduledTask -TaskName $TaskName -Action $taskAction -Trigger $trigger -Principal $principal -Settings $settings -Description '鬼島傳說 Server Control Center：Windows 登入後執行 canonical 全部啟動（受 KRM 部署交易保護）' -Force | Out-Null
    Write-Host ('AUTO_START_ENABLED {0}' -f $TaskName)
  }
  'DisableAutoStart' {
    Write-Plan ('UNREGISTER {0}' -f $TaskName)
    if ($DryRun) { exit 0 }
    if (Get-ScheduledTask -TaskName $TaskName -ErrorAction SilentlyContinue) {
      Unregister-ScheduledTask -TaskName $TaskName -Confirm:$false
      Write-Host 'AUTO_START_DISABLED'
    } else { Write-Host 'AUTO_START_NOT_PRESENT' }
  }
  'Status' {
    Write-Host ('SHORTCUT = {0}' -f $(if (Test-Path -LiteralPath $shortcutPath) { 'PRESENT ' + $shortcutPath } else { 'NOT_PRESENT' }))
    $task = Get-ScheduledTask -TaskName $TaskName -ErrorAction SilentlyContinue
    Write-Host ('AUTO_START = {0}' -f $(if ($task) { [string]$task.State } else { 'OFF (NotInstalled)' }))
  }
}
