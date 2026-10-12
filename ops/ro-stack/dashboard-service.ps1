[CmdletBinding()]
param([Parameter(Mandatory=$true,Position=0)][ValidateSet('start','stop','health','probe')][string]$Action)

$ErrorActionPreference='Stop'
$projectRoot=(Resolve-Path (Join-Path $PSScriptRoot '..\..')).Path
$runtime=Join-Path $projectRoot '.local\ro-stack\dashboard'
$statePath=Join-Path $runtime 'state.json'
$scriptPath=Join-Path $PSScriptRoot 'dashboard.mjs'
$auditPath=Join-Path $runtime 'lifecycle-audit.log'
# Durable kill attribution: every start/stop records WHO invoked it and the
# target PID, so the next unexplained Dashboard death is traceable.
function Write-Audit([string]$event,[string]$detail){
  try{
    $parent=(Get-CimInstance Win32_Process -Filter "ProcessId=$PID" -ErrorAction SilentlyContinue).ParentProcessId
    Add-Content -LiteralPath $auditPath -Encoding utf8 -Value ("{0} event={1} caller_pid={2} caller_parent={3} detail={4}" -f ([DateTimeOffset]::UtcNow.ToString('o')),$event,$PID,$parent,$detail)
  }catch{}
}

function Get-DashboardProcess {
  if(-not(Test-Path $statePath)){return $null}
  try{$state=Get-Content $statePath -Raw|ConvertFrom-Json;$process=Get-Process -Id ([int]$state.pid) -ErrorAction SilentlyContinue;if($process -and $process.ProcessName -eq 'node'){return $process}}catch{}
  return $null
}

if($Action -eq 'stop'){
  $process=Get-DashboardProcess
  Write-Audit 'stop' ("target=" + $(if($process){$process.Id}else{'none'}))
  if($process){Stop-Process -Id $process.Id -Force}
  Remove-Item -LiteralPath $statePath -Force -ErrorAction SilentlyContinue
  Write-Host 'Dashboard stopped.'
  exit 0
}

if($Action -eq 'health'){
  try{
    $state=Invoke-RestMethod 'http://127.0.0.1:8788/api/internal/health' -TimeoutSec 3
    $listeners=@(Get-NetTCPConnection -State Listen -LocalPort 8788 -ErrorAction Stop)
    $loopbackOnly=$listeners.Count -gt 0 -and @($listeners|Where-Object{$_.LocalAddress -notin @('127.0.0.1','::1')}).Count -eq 0
    if($loopbackOnly -and $state.services.database -and $state.services.login -and $state.services.character -and $state.services.map){Write-Host 'DASHBOARD_HEALTHY';exit 0}
  }catch{}
  Write-Host 'DASHBOARD_UNHEALTHY'
  exit 1
}

if($Action -eq 'probe'){
  try{
    $state=Invoke-RestMethod 'http://127.0.0.1:8788/api/internal/probe' -TimeoutSec 3
    $listeners=@(Get-NetTCPConnection -State Listen -LocalPort 8788 -ErrorAction Stop)
    $loopbackOnly=$listeners.Count -gt 0 -and @($listeners|Where-Object{$_.LocalAddress -notin @('127.0.0.1','::1')}).Count -eq 0
    if($loopbackOnly -and $state.ok){Write-Host 'DASHBOARD_PROBE_HEALTHY';exit 0}
  }catch{}
  Write-Host 'DASHBOARD_PROBE_UNHEALTHY'
  exit 1
}

if(Get-DashboardProcess){Write-Host 'Dashboard already running.';exit 0}
New-Item -ItemType Directory -Force -Path $runtime|Out-Null

# Web Experience Observatory producer configuration. The telemetry producer is
# gated server-side; without this the browser never emits and the Observatory
# stays NO_DATA. Explicit environment variables always win; the runtime config
# file is the durable, restart-surviving source.
$canaryConfigPath=Join-Path $runtime 'web-experience-canary.json'
if(Test-Path -LiteralPath $canaryConfigPath){
  try{
    $canary=Get-Content -LiteralPath $canaryConfigPath -Raw|ConvertFrom-Json
    if($null -ne $canary.enabled){$env:WEB_EXPERIENCE_CANARY_ENABLED=if($canary.enabled){'1'}else{'0'}}
    if($null -ne $canary.percentage){$env:WEB_EXPERIENCE_CANARY_PERCENTAGE=[string]$canary.percentage}
    if($null -ne $canary.accounts){$env:WEB_EXPERIENCE_CANARY_ACCOUNTS=($canary.accounts -join ',')}
    if($null -ne $canary.characters){$env:WEB_EXPERIENCE_CANARY_CHARACTERS=($canary.characters -join ',')}
    if($null -ne $canary.users){$env:WEB_EXPERIENCE_CANARY_USERS=($canary.users -join ',')}
  }catch{Write-Host "Web Experience canary config ignored: $($_.Exception.Message)"}
}
if($env:WEB_EXPERIENCE_CANARY_ENABLED -notmatch '^(1|true|on)$'){Write-Host 'Web Experience telemetry producer is DISABLED (no canary config).'}

$stamp=Get-Date -Format 'yyyyMMdd-HHmmss'
$stdout=Join-Path $runtime "$stamp.out.log";$stderr=Join-Path $runtime "$stamp.err.log"
Write-Host 'START_STEP_1_BEFORE_PROCESS'
# TRUE root cause of the caller hang: Start-Process redirects the child's std
# streams, but the child still inherits the INVOKING console/job handle, so the
# calling pipeline never receives EOF and `start` looks hung even though the
# Dashboard is healthy. Win32_Process.Create launches a process that is not a
# child of the caller and inherits no console handle. Output is redirected to
# files inside the cmd line.
$nodeExe=(Get-Command node -ErrorAction SilentlyContinue).Source
if(-not $nodeExe){$nodeExe='node'}
# Launch node DIRECTLY — no cmd.exe wrapper. A cmd/console parent would tie the
# long-lived node to a visible window (closing it killed production). node
# defaults to RO_DASHBOARD_HOST=127.0.0.1 / port 8788.
$stdin=Join-Path $runtime "$stamp.stdin.log"
New-Item -ItemType File -Force -Path $stdin|Out-Null
$previousHost=$env:RO_DASHBOARD_HOST
$previousNativeSupplyPolicy=$env:PA_NATIVE_SUPPLY_POLICY_ENABLED
$stackConfig=Import-PowerShellDataFile -LiteralPath (Join-Path $PSScriptRoot 'stack.config.psd1')
$env:PA_NATIVE_SUPPLY_POLICY_ENABLED=if($stackConfig.WebNativeSupplyPolicyEnabled){'1'}else{'0'}
$env:RO_DASHBOARD_HOST='127.0.0.1'
try{
  $process=Start-Process -FilePath $nodeExe -ArgumentList @($scriptPath) -WorkingDirectory $projectRoot -WindowStyle Hidden -RedirectStandardInput $stdin -RedirectStandardOutput $stdout -RedirectStandardError $stderr -PassThru
}finally{
  $env:RO_DASHBOARD_HOST=$previousHost
  if($null -eq $previousNativeSupplyPolicy){Remove-Item Env:PA_NATIVE_SUPPLY_POLICY_ENABLED -ErrorAction SilentlyContinue}else{$env:PA_NATIVE_SUPPLY_POLICY_ENABLED=$previousNativeSupplyPolicy}
}
$nodePid=$process.Id
$deadline=(Get-Date).AddSeconds(10)
do{
  if(-not $nodePid){
    $nodePid=(Get-CimInstance Win32_Process -Filter "Name='node.exe'" -ErrorAction SilentlyContinue|Where-Object{$_.CommandLine -like "*$scriptPath*"}|Sort-Object CreationDate -Descending|Select-Object -First 1).ProcessId
  }
  if($nodePid){break}
  Start-Sleep -Milliseconds 200
}while((Get-Date)-lt $deadline)
Write-Host "START_STEP_2_PROCESS_STARTED pid=$nodePid"
@{pid=$nodePid;startedAt=[DateTimeOffset]::UtcNow.ToUnixTimeMilliseconds();stdout=$stdout;stderr=$stderr}|ConvertTo-Json|Set-Content $statePath -Encoding utf8
Write-Host 'START_STEP_3_STATE_WRITTEN'
Write-Host 'START_STEP_4_HEALTH_BEGIN'
$deadline=(Get-Date).AddSeconds(10)
$healthy=$false
do{
  try{
    $client=New-Object System.Net.Sockets.TcpClient
    $async=$client.BeginConnect('127.0.0.1',8788,$null,$null)
    if($async.AsyncWaitHandle.WaitOne(500)){$client.EndConnect($async);$healthy=$true}
    $client.Close()
  }catch{$healthy=$false}
  if($healthy){break}
  Start-Sleep -Milliseconds 250
}while((Get-Date)-lt $deadline)
if($healthy){
  Write-Host 'START_STEP_5_HEALTH_PASS'
  Write-Host "STARTED pid=$nodePid"
  Write-Host 'HEALTHY'
  Write-Host 'START_STEP_6_RETURN'
  Write-Audit 'start' "pid=$nodePid"
  exit 0
}
Write-Audit 'start_failed' "reason=health_timeout pid=$nodePid"
Write-Host "START_FAILED reason=health_timeout pid=$nodePid stdout=$stdout stderr=$stderr"
exit 1
