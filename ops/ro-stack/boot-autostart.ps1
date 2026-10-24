# BootTrigger entry only. Never starts/stops MariaDB, never changes tasks, never restores player state.
[CmdletBinding()]
param(
  [string]$ProductionRoot='C:\Users\Administrator\ghost-island-production\ro-stack',
  [string]$HoldFile,
  [ValidateRange(1,600)][int]$DatabaseTimeoutSeconds=180,
  [ValidateRange(1,600)][int]$StepTimeoutSeconds=180,
  [ValidatePattern('^[A-Za-z0-9][A-Za-z0-9_.-]*$')][string]$MapTaskName='GhostIslandRO-CanonicalMap',
  [ValidatePattern('^[A-Za-z0-9][A-Za-z0-9_.-]*$')][string]$DashboardTaskName='GhostIslandRO-CanonicalDashboard'
)
$ErrorActionPreference='Stop'
. (Join-Path $PSScriptRoot 'boot-autostart.lib.ps1')
$ProductionRoot=[IO.Path]::GetFullPath($ProductionRoot)
$opsDirectory=Join-Path $ProductionRoot 'ops\ro-stack'
$runtime=Join-Path $ProductionRoot '.local\ro-stack'
if(-not $HoldFile){$HoldFile=Join-Path $runtime 'boot-autostart.hold'}
$logs=Join-Path $runtime 'logs\boot-autostart'
[IO.Directory]::CreateDirectory($logs)|Out-Null
$run='BOOT-'+(Get-Date -Format 'yyyyMMdd-HHmmss')+'-'+[guid]::NewGuid().ToString('N')
$auditPath=Join-Path $logs 'lifecycle-audit.jsonl'
function Audit([string]$Step,[string]$Result,[string]$Reason=''){
  $row=[ordered]@{time_taiwan=[DateTimeOffset]::UtcNow.ToOffset([TimeSpan]::FromHours(8)).ToString('o');run=$run;pid=$PID;step=$Step;result=$Result;reason=$Reason}
  # Fail closed: an unauditable boot must not launch the next component.
  [IO.File]::AppendAllText($auditPath,(($row|ConvertTo-Json -Compress)+[Environment]::NewLine),[Text.UTF8Encoding]::new($false))
}
$lock=$null
try{
  Audit 'entry' 'BEGIN'
  # Do not hold lifecycle.lock here: restart-group owns that lock in its child process.
  $lock=[IO.File]::Open((Join-Path $runtime 'boot-autostart.lock'),'OpenOrCreate','ReadWrite','None')
  Assert-BootNotHeld -HoldFile $HoldFile
  $config=Import-PowerShellDataFile -LiteralPath (Join-Path $opsDirectory 'stack.config.psd1')
  $flow=@{
    Hold={Test-Path -LiteralPath $HoldFile}
    Audit={param($step,$result) Audit $step $result}
    Database={Wait-BootDatabase -Port ([int]$config.MariaDbPort) -HoldFile $HoldFile -TimeoutMilliseconds ($DatabaseTimeoutSeconds*1000)}
    Login={Invoke-BootChild -Script (Join-Path $opsDirectory 'login-life.ps1') -Parameters @{Action='start';ProductionRoot=$ProductionRoot;OutFile=(Join-Path $logs ($run+'-login.json'))} -LogPrefix (Join-Path $logs ($run+'-login')) -TimeoutMilliseconds ($StepTimeoutSeconds*1000)}
    Group={Invoke-BootChild -Script (Join-Path $opsDirectory 'restart-group.ps1') -Parameters @{Action='resume';ProductionRoot=$ProductionRoot;RunId=$run;RunRoot=$logs;MapTaskName=$MapTaskName;Foreground=$true} -LogPrefix (Join-Path $logs ($run+'-group')) -TimeoutMilliseconds ($StepTimeoutSeconds*1000)}
    Dashboard={
      # Keep the canonical task's identity, environment, working directory and flags.
      $task=Get-ScheduledTask -TaskName $DashboardTaskName -ErrorAction Stop
      if($task.State -ne 'Ready'){throw 'BOOT_DASHBOARD_TASK_NOT_READY'}
      $previous=(Get-ScheduledTaskInfo -TaskName $DashboardTaskName -ErrorAction Stop).LastRunTime
      Start-ScheduledTask -TaskName $DashboardTaskName -ErrorAction Stop
      Wait-MapCondition -Watch ([Diagnostics.Stopwatch]::StartNew()) -TimeoutMilliseconds ($StepTimeoutSeconds*1000) -ErrorCode 'BOOT_DASHBOARD_TASK_TIMEOUT' -Probe {
        Assert-BootNotHeld -HoldFile $HoldFile
        $info=Get-ScheduledTaskInfo -TaskName $DashboardTaskName -ErrorAction Stop
        if($info.LastRunTime -le $previous){return $false}
        if((Get-ScheduledTask -TaskName $DashboardTaskName -ErrorAction Stop).State -ne 'Ready'){return $false}
        if($info.LastTaskResult -ne 0){throw ('BOOT_DASHBOARD_TASK_FAILED:'+ $info.LastTaskResult)}
        return $true
      }|Out-Null
      Assert-BootNotHeld -HoldFile $HoldFile
      Invoke-BootChild -Script (Join-Path $opsDirectory 'dashboard-service.ps1') -Arguments @('health') -LogPrefix (Join-Path $logs ($run+'-health')) -TimeoutMilliseconds ($StepTimeoutSeconds*1000)
    }
  }
  Invoke-BootAutostartFlow -Ops $flow
  Audit 'entry' 'PASS'
}catch{
  Audit 'entry' 'FAIL' $_.Exception.Message
  Write-Error ('BOOT_FAILED: '+$_.Exception.Message) -ErrorAction Continue
  exit 1
}finally{if($lock){$lock.Dispose()}}
