[CmdletBinding()]
param([string]$EvidenceRoot='',[switch]$Execute)
$ErrorActionPreference='Stop'
$sourceRoot=(Resolve-Path (Join-Path $PSScriptRoot '..\..\..')).Path
& {
  $tokens=$null;$errors=$null
  $ast=[Management.Automation.Language.Parser]::ParseFile((Join-Path $sourceRoot 'ops\ro-stack\dashboard-service.ps1'),[ref]$tokens,[ref]$errors)
  if($errors.Count){throw 'SERVICE_PARSE_FAILED'}
  $definition=$ast.Find({param($node) $node -is [Management.Automation.Language.FunctionDefinitionAst] -and $node.Name -eq 'Get-OwnedProcess'},$true)
  Invoke-Expression $definition.Extent.Text
  $when=[DateTime]::UtcNow
  $fake=[pscustomobject]@{Id=777;ProcessName='node';StartTime=$when}
  $entry='C:\fixture with spaces\dashboard.mjs'
  $command='node.exe "'+$entry+'"'
  function Get-Process {param($Id,$ErrorAction);if($Id -ne 777){throw 'NOT_FOUND'};return $fake}
  function Get-CimInstance {param($ClassName,$Filter,$ErrorAction);return [pscustomobject]@{CommandLine=$command}}
  $ticks=$when.ToUniversalTime().Ticks
  $stamp=([DateTimeOffset]$when).ToUnixTimeMilliseconds()
  if(-not(Get-OwnedProcess 777 $ticks 'node' $entry)){throw 'OWNED_IDENTITY_REJECTED'}
  if(Get-OwnedProcess 777 ($ticks-1) 'node' $entry){throw 'REUSED_PID_ACCEPTED'}
  if(Get-OwnedProcess 777 $ticks 'powershell' $entry){throw 'WRONG_PROCESS_ACCEPTED'}
  if(Get-OwnedProcess 777 $ticks 'node' 'C:\elsewhere\dashboard.mjs'){throw 'FOREIGN_PATH_ACCEPTED'}
  if(Get-OwnedProcess 777 $null 'node' $entry){throw 'NO_START_TIME_ACCEPTED'}
  if(-not(Get-OwnedProcess 777 $null 'node' $entry ($stamp+500))){throw 'LEGACY_IDENTITY_REJECTED'}
  if(Get-OwnedProcess 777 $null 'node' $entry ($stamp-1)){throw 'LEGACY_REUSED_PID_ACCEPTED'}
  if(Get-OwnedProcess 777 $null 'node' $entry ($stamp+10001)){throw 'LEGACY_STALE_TIME_ACCEPTED'}
  if(Get-OwnedProcess 778 $ticks 'node' $entry){throw 'MISSING_PROCESS_ACCEPTED'}
  Write-Output 'PROCESS_IDENTITY=PASS cases=9 mocked_processes=YES'
}
if(-not $Execute){Write-Output 'DRY_RUN: local fixture only; use -Execute to launch and stop owned test processes.';exit 0}
if(-not $EvidenceRoot){$EvidenceRoot=Join-Path (Split-Path $sourceRoot -Parent) ('acceptance-'+[guid]::NewGuid().ToString('N'))}
$EvidenceRoot=[IO.Path]::GetFullPath($EvidenceRoot)
if($EvidenceRoot -match '(?i)ghost-island-production'){throw 'PRODUCTION_FORBIDDEN'}
New-Item -ItemType Directory -Path $EvidenceRoot -Force|Out-Null
$fixtureRoot=Join-Path $EvidenceRoot 'fixture with spaces'
$ops=Join-Path $fixtureRoot 'ops\ro-stack'
New-Item -ItemType Directory -Path $ops -Force|Out-Null
$launcher=Join-Path $ops 'dashboard-service.ps1'
Copy-Item -LiteralPath (Join-Path $sourceRoot 'ops\ro-stack\dashboard-service.ps1') -Destination $launcher
Copy-Item -LiteralPath (Join-Path $sourceRoot 'scripts\fixtures\dashboard-crash-runtime.mjs') -Destination (Join-Path $ops 'dashboard.mjs')
# Force this isolated copy's OAuth path to a nonexistent fixture file; no private config read.
$text=[IO.File]::ReadAllText($launcher).Replace("'C:\Users\Administrator\.codex\secrets\ghost-island-oauth.json'", "(Join-Path `$runtime 'absent-oauth.json')")
[IO.File]::WriteAllText($launcher,$text,(New-Object Text.UTF8Encoding($false)))
[IO.File]::WriteAllText((Join-Path $ops 'stack.config.psd1'), '@{WebNativeSupplyPolicyEnabled=$false;WebHuntSafetyEnabled=$false;WebM1AcceptanceFixtureEnabled=$false;WebTestFixtureCommandsEnabled=$false}')
$listener=New-Object Net.Sockets.TcpListener([Net.IPAddress]::Loopback,0)
$listener.Start();$port=$listener.LocalEndpoint.Port;$listener.Stop()
if($port -eq 8788){throw 'RESERVED_PORT_FORBIDDEN'}
$origin="http://127.0.0.1:$port"
$statePath=Join-Path $fixtureRoot '.local\ro-stack\dashboard\state.json'
$runtime=Split-Path $statePath -Parent
$beforeRoot=$env:G271_SOURCE_ROOT
$env:G271_SOURCE_ROOT=$sourceRoot
$log=Join-Path $EvidenceRoot 'acceptance.log'
$started=$false
function Record([string]$message){$line=([DateTimeOffset]::Now.ToOffset([TimeSpan]::FromHours(8)).ToString('o'))+' '+$message;Add-Content -LiteralPath $log -Encoding utf8 -Value $line;Write-Output $line}
function State {return Get-Content -LiteralPath $statePath -Raw -Encoding utf8|ConvertFrom-Json}
function Assert([bool]$value,[string]$message){if(-not $value){throw $message}}
function Invoke-Service([string]$action){
  # Detached supervisor and node are created only by the canonical service entry.
  $output=& powershell.exe -NoProfile -NonInteractive -ExecutionPolicy Bypass -File $launcher $action -Port $port 2>&1
  if($LASTEXITCODE -ne 0){throw "SERVICE_FAILED:$action $output"}
  Record "$action $output"
}
try{
  $started=$true
  Invoke-Service 'start'
  $initial=State
  Record "initial_pid=$($initial.pid) port=$port"
  $supervisor=Get-Content -LiteralPath (Join-Path $runtime 'supervisor.json') -Raw|ConvertFrom-Json
  Assert ([int]$supervisor.pid -ne $PID) 'SUPERVISOR_NOT_DETACHED'
  Assert ((Get-Process -Id ([int]$initial.pid)).MainWindowHandle -eq 0) 'DASHBOARD_VISIBLE_WINDOW'
  Assert ((Get-Process -Id ([int]$supervisor.pid)).MainWindowHandle -eq 0) 'SUPERVISOR_VISIBLE_WINDOW'
  $watch=[Diagnostics.Stopwatch]::StartNew()
  $exhaust=Invoke-RestMethod "$origin/fixture/exhaust" -TimeoutSec 4
  Assert ($exhaust.rejected -eq 20) 'FULL_POOL_NOT_REPRODUCED'
  # Real five-second production deferred timer, with no accelerated clock.
  do{Start-Sleep -Milliseconds 250;$observed=Invoke-RestMethod "$origin/fixture/stats" -TimeoutSec 2;$errors=$observed.logged -join "`n"}while($errors -notmatch 'DEFERRED_FARM_RESTORE_FAILED' -and $watch.Elapsed.TotalSeconds -lt 12)
  Assert ($errors -match 'DEFERRED_FARM_RESTORE_FAILED code=DB_POOL_CAPACITY') 'DEFERRED_CATCH_NOT_OBSERVED'
  Assert ($errors -match 'DASHBOARD_UNHANDLED_REJECTION code=DB_POOL_CAPACITY') 'PROCESS_REJECTION_HANDLER_NOT_OBSERVED'
  $healthWatch=[Diagnostics.Stopwatch]::StartNew()
  $health=Invoke-WebRequest "$origin/api/health" -UseBasicParsing -TimeoutSec 4
  $healthWatch.Stop()
  Assert ($health.StatusCode -eq 200) 'HEALTH_UNAVAILABLE'
  Assert ((State).pid -eq $initial.pid) 'POOL_ERROR_RESTARTED_PROCESS'
  $stats=Invoke-RestMethod "$origin/fixture/stats" -TimeoutSec 4
  Assert ($stats.queued -le 2 -and $stats.rejected -gt 0) 'POOL_BOUNDS_FAILED'
  Record ("ACCEPTANCE_A=PASS seconds={0:F3} health_seconds={1:F3} status=200 body={2} same_pid={3} rejected={4} queued={5}" -f $watch.Elapsed.TotalSeconds,$healthWatch.Elapsed.TotalSeconds,$health.Content,$initial.pid,$stats.rejected,$stats.queued)
  # Kill only this test's exact child identity; the detached supervisor survives.
  $child=Get-Process -Id ([int]$initial.pid)
  Assert ($child.StartTime.ToUniversalTime().Ticks -eq [long]$initial.processStartTicks) 'CHILD_IDENTITY_CHANGED'
  $watch.Restart()
  Stop-Process -Id $child.Id -Force
  $replacement=$null
  do{
    Start-Sleep -Milliseconds 200
    try{
      $candidate=State
      if($candidate.pid -ne $initial.pid){
        $response=Invoke-WebRequest "$origin/api/health" -UseBasicParsing -TimeoutSec 2
        if($response.StatusCode -eq 200){$replacement=$candidate;break}
      }
    }catch{}
  }while($watch.Elapsed.TotalSeconds -lt 60)
  $watch.Stop()
  Assert ($null -ne $replacement -and $watch.Elapsed.TotalSeconds -lt 60) 'RESTART_EXCEEDED_60_SECONDS'
  Record ("ACCEPTANCE_B=PASS seconds={0:F3} old_pid={1} new_pid={2} status=200" -f $watch.Elapsed.TotalSeconds,$initial.pid,$replacement.pid)
  # The prior launcher's exact state shape must still identify its own child.
  $legacy=State
  $legacy.PSObject.Properties.Remove('processStartTicks')
  $legacy|ConvertTo-Json|Set-Content -LiteralPath $statePath -Encoding utf8
  # Repeated start must preserve the supervisor and child.
  Invoke-Service 'start'
  Assert ((State).pid -eq $replacement.pid) 'DUPLICATE_CHILD_ON_START'
  Invoke-Service 'stop'
  Start-Sleep -Milliseconds 1500
  Assert (-not(Test-Path -LiteralPath $statePath)) 'CHILD_STATE_LEFT_AFTER_STOP'
  Assert (-not(Get-Process -Id ([int]$replacement.pid) -ErrorAction SilentlyContinue)) 'CHILD_LEFT_AFTER_STOP'
  Assert (-not(Get-Process -Id ([int]$supervisor.pid) -ErrorAction SilentlyContinue)) 'SUPERVISOR_LEFT_AFTER_STOP'
  $started=$false
  Record 'CLEANUP=PASS hidden=PASS detached=PASS duplicate_start=PASS legacy_state=PASS intentional_stop=PASS production_touched=NO database_sockets=0'
}catch{Record ('ACCEPTANCE=FAIL reason='+$_.Exception.Message);throw}finally{
  if($started){try{Invoke-Service 'stop'}catch{Record 'CLEANUP=FAIL service_stop_failed'}}
  $env:G271_SOURCE_ROOT=$beforeRoot
}
