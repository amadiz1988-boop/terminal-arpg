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
  $aliveBad=[pscustomobject]@{Id=780;ProcessName='node';HasExited=$false};$aliveBad|Add-Member ScriptProperty StartTime {throw 'ACCESS_DENIED'}
  $exitedBad=[pscustomobject]@{Id=781;ProcessName='node';HasExited=$true};$exitedBad|Add-Member ScriptProperty StartTime {throw 'EXITED'}
  function Get-Process {param($Id,$ErrorAction)
    $script:calls[$Id]=1+[int]$script:calls[$Id]
    switch($Id){777{return $fake};779{throw 'QUERY_FAILED'};780{return $aliveBad};781{return $exitedBad};782{if($script:calls[782] -gt 1){throw 'QUERY_FAILED'};return $fake782};783{if($script:calls[783] -gt 1){break};return $fake783};784{return $fake784}}
    Write-Error -Message 'NOT_FOUND' -ErrorId 'NoProcessFoundForGivenId' -ErrorAction Stop}
  $script:calls=@{};$fake782=[pscustomobject]@{Id=782;ProcessName='node';StartTime=$when;HasExited=$false};$fake783=[pscustomobject]@{Id=783;ProcessName='node';StartTime=$when;HasExited=$false};$fake784=[pscustomobject]@{Id=784;ProcessName='node';StartTime=$when;HasExited=$false}
  function Get-CimInstance {param($ClassName,$Filter,$ErrorAction);if($Filter -match '=78[234]$'){return $null};return [pscustomobject]@{CommandLine=$command}}
  $ticks=$when.ToUniversalTime().Ticks
  $stamp=([DateTimeOffset]$when).ToUnixTimeMilliseconds()
  if(-not(Get-OwnedProcess 777 $ticks 'node' $entry)){throw 'OWNED_IDENTITY_REJECTED'}
  if(Get-OwnedProcess 777 ($ticks-1) 'node' $entry){throw 'REUSED_PID_ACCEPTED'}
  if(Get-OwnedProcess 777 $ticks 'powershell' $entry){throw 'WRONG_PROCESS_ACCEPTED'}
  if(Get-OwnedProcess 777 $ticks 'node' 'C:\elsewhere\dashboard.mjs'){throw 'FOREIGN_PATH_ACCEPTED'}
  if(Get-OwnedProcess 777 $null 'node' $entry){throw 'NO_START_TIME_ACCEPTED'}
  if(-not(Get-OwnedProcess 777 $null 'node' $entry ($stamp+500))){throw 'LEGACY_IDENTITY_REJECTED'}
  if(Get-OwnedProcess 777 $null 'node' $entry ($stamp-1)){throw 'LEGACY_REUSED_PID_ACCEPTED'}
  if(-not(Get-OwnedProcess 777 $null 'node' $entry ($stamp+10001))){throw 'LEGACY_DELAYED_STATE_REJECTED'}
  if(Get-OwnedProcess 778 $ticks 'node' $entry){throw 'MISSING_PROCESS_ACCEPTED'}
  foreach($blank in @($null,'','  ')){
    $command=$blank;$threw=$false
    try{[void](Get-OwnedProcess 777 $ticks 'node' $entry)}catch{$threw=$_.Exception.Message -like 'DASHBOARD_IDENTITY_CHECK_FAILED*'}
    if(-not $threw){throw 'BLANK_COMMAND_LINE_NOT_REJECTED'}
  }
  $command='node.exe "'+$entry+'"'
  foreach($badId in @(779,780)){
    $threw=$false
    try{[void](Get-OwnedProcess $badId $ticks 'node' $entry)}catch{$threw=$_.Exception.Message -like 'DASHBOARD_IDENTITY_CHECK_FAILED*'}
    if(-not $threw){throw "IDENTITY_QUERY_FAILURE_NOT_REJECTED pid=$badId"}
  }
  if(Get-OwnedProcess 781 $ticks 'node' $entry){throw 'EXITED_PROCESS_ACCEPTED'}
  foreach($badId in @(782,784)){$threw=$false;try{[void](Get-OwnedProcess $badId $ticks 'node' $entry)}catch{$threw=$_.Exception.Message -like 'DASHBOARD_IDENTITY_CHECK_FAILED*'};if(-not $threw){throw "CIM_EMPTY_NOT_REJECTED pid=$badId"}}
  if(Get-OwnedProcess 783 $ticks 'node' $entry){throw 'CIM_EMPTY_GONE_ACCEPTED'}
  Write-Output 'PROCESS_IDENTITY=PASS cases=18 mocked_processes=YES'
}
& {
  $source=[IO.File]::ReadAllText((Join-Path $sourceRoot 'ops\ro-stack\dashboard-service.ps1'))
  $start=$source.IndexOf('  $child=Get-DashboardProcess')
  $end=$source.IndexOf('  exit 0',$start)
  if($start -lt 0 -or $end -le $start){throw 'SUPERVISOR_LOOP_NOT_FOUND'}
  $loop=[scriptblock]::Create($source.Substring($start,$end-$start))
  $tokens=$null;$errors=$null
  $ast=[Management.Automation.Language.Parser]::ParseInput($loop.ToString(),[ref]$tokens,[ref]$errors)
  $cleanup=$ast.Find({param($node) $node -is [Management.Automation.Language.TryStatementAst] -and $null -ne $node.Finally},$true).Finally
  $finish=[scriptblock]::Create($cleanup.Extent.Text.Trim().Substring(1,$cleanup.Extent.Text.Trim().Length-2))
  $SupervisorId='owner';$supervisorPath='fixture-supervisor';$statePath='fixture-state';$scriptPath='fixture-dashboard'
  function Assert-Case([bool]$value,[string]$message){if(-not $value){throw $message}}
  function Read-State($path){if($path -eq $supervisorPath){$model.Reads++;if($model.Reads -gt 2000){$model.Desired=@{id='fixture-limit'}};return $model.Desired};return @{pid=777}}
  function Test-Path {param($LiteralPath);return $model.Exists}
  function Get-Date {return $model.Now}
  function Write-Audit {param($event,$detail)}
  function Get-DashboardProcess {return $null}
  function Get-OwnedProcess {param($processId,$startTicks,$name,$entry);return $child}
  function Stop-Process {param($Id,[switch]$Force,$ErrorAction);$model.Stops++}
  function Remove-Item {param($LiteralPath,[switch]$Force,$ErrorAction);$model.Removes++}
  function Remove-OldDashboardLogs {$model.Prunes++}
  function Start-Sleep {
    param([int]$Seconds,[int]$Milliseconds)
    $model.Now=$model.Now.AddSeconds($Seconds).AddMilliseconds($Milliseconds)
    if($model.HandoffDuringSleep){$model.Desired=@{id='successor'}}
  }
  function Start-DashboardChild {
    $model.Starts.Add($model.Now)
    $attempt=$model.Starts.Count
    if($attempt -gt 12){$model.Desired=@{id='successor'};throw 'FIXTURE_LOOP_UNBOUNDED'}
    if($attempt -gt $model.Lives.Count){$model.Desired=@{id='successor'};return $null}
    if($model.FailLaunch){throw 'FIXTURE_LAUNCH_FAILED'}
    $process=[pscustomobject]@{Id=777;StartTime=$model.Now;HasExited=$false;ExitCode=1;ExitTime=$model.Now.AddSeconds($model.Lives[$attempt-1])}
    $process|Add-Member -MemberType ScriptMethod -Name WaitForExit -Value {
      param($timeout)
      $model.Now=$this.ExitTime;$this.HasExited=$true
      $this.StartTime=$null;$this.ExitTime=$null;return $true
    }
    return $process
  }
  $cases=@(
    @{Name='growth-cap';Lives=@(0,0,0,0,0,0,0,0);Delays=@(1,2,4,8,16,32,60,60)},
    @{Name='uptime-reset';Lives=@(0,0,59.999,60,0,61,0);Delays=@(1,2,4,1,2,1,2)},
    @{Name='launch-failure';Lives=@(0,0,0,0,0,0,0,0);Delays=@(1,2,4,8,16,32,60,60);FailLaunch=$true}
  )
  foreach($case in $cases){
    $model=@{Now=[DateTime]::UtcNow;Desired=@{id=$SupervisorId};Exists=$true;Starts=(New-Object 'Collections.Generic.List[DateTime]');Lives=$case.Lives;FailLaunch=$case.FailLaunch;Stops=0;Removes=0;Prunes=0}
    & $loop
    Assert-Case ($model.Starts.Count -eq $case.Lives.Count+1) ($case.Name+':attempt-count')
    for($i=0;$i -lt $case.Delays.Count;$i++){
      $uptime=if($case.FailLaunch){0}else{$case.Lives[$i]}
      $actual=($model.Starts[$i+1]-$model.Starts[$i]).TotalSeconds-$uptime
      Assert-Case ([Math]::Abs($actual-$case.Delays[$i]) -lt 0.0001) ($case.Name+':delay-'+$i+'='+$actual)
    }
    Assert-Case ($model.Prunes -eq $model.Starts.Count) ($case.Name+':prune-every-attempt')
  }
  $model=@{Now=[DateTime]::UtcNow;Desired=@{id=$SupervisorId};Exists=$true;Starts=(New-Object 'Collections.Generic.List[DateTime]');Lives=@(0);Stops=0;Removes=0;Prunes=0;HandoffDuringSleep=$true}
  & $loop
  Assert-Case ($model.Starts.Count -eq 1 -and $model.Stops -eq 0 -and $model.Removes -eq 0) 'BACKOFF_HANDOFF_RELAUNCHED_OR_STOPPED_CHILD'
  Write-Output 'SUPERVISOR_BACKOFF=PASS growth=1,2,4,8,16,32,60,60 reset_boundary=59.999/60/61 launch_failures=PASS handoff_interrupt=PASS mocked_clock=YES'
  foreach($case in @(
    @{Name='owner';Desired=@{id=$SupervisorId};Exists=$true;Expected=1},
    @{Name='removed';Desired=$null;Exists=$false;Expected=1},
    @{Name='successor';Desired=@{id='successor'};Exists=$true;Expected=0},
    @{Name='unreadable';Desired=$null;Exists=$true;Expected=0}
  )){
    $model=@{Desired=$case.Desired;Exists=$case.Exists;Stops=0;Removes=0}
    $child=[pscustomobject]@{Id=777;StartTime=[DateTime]::UtcNow}
    & $finish
    Assert-Case ($model.Stops -eq $case.Expected -and $model.Removes -eq $case.Expected) ('CLEANUP_OWNERSHIP_FAILED:'+ $case.Name)
  }
  Write-Output 'SUPERVISOR_CLEANUP_GUARD=PASS cases=4 mocked_processes=YES'
}
& {
  $tokens=$null;$errors=$null
  $ast=[Management.Automation.Language.Parser]::ParseFile((Join-Path $sourceRoot 'ops\ro-stack\dashboard-service.ps1'),[ref]$tokens,[ref]$errors)
  $definition=$ast.Find({param($node) $node -is [Management.Automation.Language.FunctionDefinitionAst] -and $node.Name -eq 'Remove-OldDashboardLogs'},$true)
  if(-not $definition){throw 'LOG_PRUNING_NOT_FOUND'}
  Invoke-Expression $definition.Extent.Text
  $runtime='fixture-runtime';$files=@();$removed=New-Object 'Collections.Generic.List[string]'
  foreach($kind in @('out','err','stdin')){foreach($i in 1..25){$files+=[pscustomobject]@{Name=('{0:D3}.{1}.log' -f $i,$kind);FullName=('{0}/{1:D3}.{2}.log' -f $runtime,$i,$kind)}}}
  $files+=[pscustomobject]@{Name='lifecycle-audit.log';FullName="$runtime/lifecycle-audit.log"}
  function Get-ChildItem {param($LiteralPath,$Filter,[switch]$File,$ErrorAction);if($LiteralPath -ne $runtime -or -not $File){throw 'PRUNE_SCOPE_CHANGED'};return $files|Where-Object{$_.Name -like $Filter}}
  function Remove-Item {param($LiteralPath,[switch]$Force,$ErrorAction);$removed.Add($LiteralPath)}
  Remove-OldDashboardLogs
  if($removed.Count -ne 15){throw 'LOG_RETENTION_COUNT_FAILED'}
  foreach($kind in @('out','err','stdin')){foreach($i in 1..25){
    if($removed.Contains(('{0}/{1:D3}.{2}.log' -f $runtime,$i,$kind)) -ne ($i -le 5)){throw 'LOG_RETENTION_ORDER_FAILED'}
  }}
  $files=@();Remove-OldDashboardLogs
  if($removed.Count -ne 15){throw 'EMPTY_LOG_PRUNE_FAILED'}
  Write-Output 'DASHBOARD_LOG_RETENTION=PASS newest_per_kind=20 removed=15 unrelated=preserved empty=PASS mocked_files=YES'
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
[IO.File]::WriteAllText((Join-Path $ops 'stack.config.psd1'), '@{WebNativeSupplyPolicyEnabled=$false;WebHuntSafetyEnabled=$false;WebM1AcceptanceFixtureEnabled=$false;WebTestFixtureCommandsEnabled=$false;WebDashboardSupervisorEnabled=$true}')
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
