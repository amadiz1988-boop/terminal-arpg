[CmdletBinding()]
param(
  [Parameter(Mandatory=$true,Position=0)][ValidateSet('start','stop','health','pause','resume','run')][string]$Action,
  # Test only (off by default): a script dot-sourced before the `run` loop that may replace the tool paths, the clock, the sleep and the round limit below.
  [string]$TestSeam
)

$ErrorActionPreference='Stop'
$projectRoot=(Resolve-Path (Join-Path $PSScriptRoot '..\..')).Path
$runtime=Join-Path $projectRoot '.local\ro-stack\dashboard'
$statePath=Join-Path $runtime 'watchdog-state.json'
$logPath=Join-Path $runtime 'watchdog.log'
$maintenancePath=Join-Path $runtime 'maintenance.lock'
$roStackScript=Join-Path $PSScriptRoot 'ro-stack.ps1'
$roStackResultPath=Join-Path $projectRoot '.local\ro-stack\ro-stack-result.json'
$dashboardServiceScript=Join-Path $PSScriptRoot 'dashboard-service.ps1'
$demoTunnelScript=Join-Path $PSScriptRoot 'demo-tunnel.ps1'
# Loop seams. Defaults are the production behaviour: real clock, 15 s sleep, no round limit.
$watchdogMaxRounds=0
function Get-WatchdogNow { return [DateTimeOffset]::Now }
function Wait-WatchdogRound { Start-Sleep -Seconds 15 }

# I-41: did `ro-stack start` refuse because of item_db? True when it exited 42, or when ro-stack-result.json says
# outcome=REFUSED_ITEMDB with a utc later than this recovery's start (a stale file from an earlier run never counts).
function Get-WatchdogItemDbRefusal {
  param([int]$StartExitCode,[DateTimeOffset]$StartedUtc)
  $code=$null;$fresh=$false
  try {
    if(Test-Path -LiteralPath $roStackResultPath){
      $result=Get-Content -LiteralPath $roStackResultPath -Raw -Encoding UTF8|ConvertFrom-Json
      $at=[DateTimeOffset]::MinValue
      if($result.outcome -eq 'REFUSED_ITEMDB' -and [DateTimeOffset]::TryParse([string]$result.utc,[Globalization.CultureInfo]::InvariantCulture,[Globalization.DateTimeStyles]::AssumeUniversal,[ref]$at) -and $at -gt $StartedUtc){
        $fresh=$true;$code=[string]$result.code
      }
    }
  } catch {}
  if($StartExitCode -ne 42 -and -not $fresh){return $null}
  if(-not $code){$code='unknown'}
  return [pscustomobject]@{code=$code;exit_code=$StartExitCode;from_result_file=$fresh}
}
$roCheckIntervalSeconds=30
$roFailureThreshold=2
$roRecoveryCooldownSeconds=120

function Write-WatchdogLog {
  param([Parameter(Mandatory=$true)][string]$Message)
  "[$(Get-Date -Format o)] $Message"|Add-Content $logPath -Encoding utf8
}

function Get-WatchdogProcess {
  if(-not(Test-Path $statePath)){return $null}
  try {
    $state=Get-Content $statePath -Raw|ConvertFrom-Json
    $process=Get-Process -Id ([int]$state.pid) -ErrorAction SilentlyContinue
    if($process -and $process.ProcessName -match 'powershell|pwsh'){return $process}
  } catch {}
  return $null
}

if($Action -eq 'stop') {
  $process=Get-WatchdogProcess
  if($process){Stop-Process -Id $process.Id -Force}
  Remove-Item -LiteralPath $statePath -Force -ErrorAction SilentlyContinue
  Write-Host 'DEMO_WATCHDOG_STOPPED'
  exit 0
}

if($Action -eq 'health') {
  if(Get-WatchdogProcess){
    Write-Host 'DEMO_WATCHDOG_HEALTHY'
    if(Test-Path $maintenancePath){Write-Host 'RO_RECOVERY_PAUSED'}else{Write-Host 'RO_RECOVERY_ACTIVE'}
    exit 0
  }
  Write-Host 'DEMO_WATCHDOG_OFFLINE'
  exit 1
}

if($Action -eq 'pause') {
  New-Item -ItemType Directory -Force -Path $runtime|Out-Null
  @{pausedAt=[DateTimeOffset]::UtcNow.ToUnixTimeMilliseconds()}|ConvertTo-Json|Set-Content $maintenancePath -Encoding utf8
  Write-Host 'RO_RECOVERY_PAUSED'
  exit 0
}

if($Action -eq 'resume') {
  Remove-Item -LiteralPath $maintenancePath -Force -ErrorAction SilentlyContinue
  Write-Host 'RO_RECOVERY_ACTIVE'
  exit 0
}

if($Action -eq 'start') {
  if(Get-WatchdogProcess){Write-Host 'DEMO_WATCHDOG_HEALTHY';exit 0}
  New-Item -ItemType Directory -Force -Path $runtime|Out-Null
  $process=Start-Process -FilePath 'powershell.exe' -ArgumentList @(
    '-NoProfile','-ExecutionPolicy','Bypass','-File',$PSCommandPath,'run'
  ) -WorkingDirectory $projectRoot -WindowStyle Hidden -PassThru
  @{pid=$process.Id;startedAt=[DateTimeOffset]::UtcNow.ToUnixTimeMilliseconds()}|ConvertTo-Json|Set-Content $statePath -Encoding utf8
  Write-Host 'DEMO_WATCHDOG_STARTED'
  exit 0
}

if($TestSeam){ if($env:ITEMDB_WATCHDOG_TEST_SEAM -cne '1'){ throw 'WATCHDOG_TEST_SEAM_DISABLED' }; . $TestSeam }
$watchdogRound=0
$roFailureCount=0
$lastRoCheck=[DateTimeOffset]::MinValue
$lastRoRecovery=[DateTimeOffset]::MinValue
$maintenanceLogged=$false
$roHealthy=$true
while($true) {
  $now=Get-WatchdogNow
  if(($now-$lastRoCheck).TotalSeconds -ge $roCheckIntervalSeconds) {
    $lastRoCheck=$now
    & $roStackScript health *> $null
    $roHealthy=($LASTEXITCODE -eq 0)
    if($roHealthy) {
      $roFailureCount=0
      $maintenanceLogged=$false
    } elseif(Test-Path $maintenancePath) {
      $roFailureCount=0
      if(-not $maintenanceLogged){Write-WatchdogLog 'rAthena unhealthy; automatic recovery paused for maintenance';$maintenanceLogged=$true}
    } else {
      $maintenanceLogged=$false
      $roFailureCount++
      if($roFailureCount -ge $roFailureThreshold -and ($now-$lastRoRecovery).TotalSeconds -ge $roRecoveryCooldownSeconds) {
        $lastRoRecovery=$now
        $roFailureCount=0
        Write-WatchdogLog 'rAthena recovery started'
        $recoveryStartedUtc=$now.ToUniversalTime()
        try {
          & $roStackScript stop *>> $logPath
          & $roStackScript start *>> $logPath
          $startExit=$LASTEXITCODE
          $refusal=Get-WatchdogItemDbRefusal -StartExitCode $startExit -StartedUtc $recoveryStartedUtc
          if($refusal){
            # item_db was not accepted: stop automatic stop/start until a person runs `resume` (maintenance.lock).
            New-Item -ItemType Directory -Force -Path (Split-Path -Parent $maintenancePath)|Out-Null
            @{pausedAt=[DateTimeOffset]::UtcNow.ToUnixTimeMilliseconds();reason='item_db_refused';code=$refusal.code}|ConvertTo-Json|Set-Content $maintenancePath -Encoding utf8
            Write-WatchdogLog "rAthena recovery paused: item_db refused code=$($refusal.code)"
            $roHealthy=$false
          } else {
            & $roStackScript health *> $null
            $roHealthy=($LASTEXITCODE -eq 0)
            if($roHealthy){Write-WatchdogLog 'rAthena recovery completed'}else{Write-WatchdogLog 'rAthena recovery health check failed'}
          }
        } catch {
          $roHealthy=$false
          Write-WatchdogLog "rAthena recovery failed: $($_.Exception.Message)"
        }
      }
    }
  }

  if($roHealthy) {
    & $dashboardServiceScript health *> $null
    if($LASTEXITCODE -ne 0) {
      Write-WatchdogLog 'dashboard restart'
      try { & $dashboardServiceScript start *>> $logPath }
      catch { Write-WatchdogLog "dashboard restart failed: $($_.Exception.Message)" }
    }
  }

  & $demoTunnelScript health *> $null
  if($LASTEXITCODE -ne 0) {
    Write-WatchdogLog 'tunnel restart'
    try { & $demoTunnelScript start *>> $logPath }
    catch { Write-WatchdogLog "tunnel restart failed: $($_.Exception.Message)" }
  }
  Wait-WatchdogRound
  $watchdogRound++
  if($watchdogMaxRounds -gt 0 -and $watchdogRound -ge $watchdogMaxRounds){ break }
}
