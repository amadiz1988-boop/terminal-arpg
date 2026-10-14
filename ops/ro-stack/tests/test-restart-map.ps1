[CmdletBinding()]
param([string]$EvidencePath)
$ErrorActionPreference='Stop'
. (Join-Path $PSScriptRoot '..\restart-map.lib.ps1')
$root=Join-Path ([IO.Path]::GetTempPath()) ('g231-'+[guid]::NewGuid().ToString('N'))
$results=[Collections.Generic.List[string]]::new()
$mock=@{failedLayer='SETUP'}
function Assert-Case([string]$Name,[scriptblock]$Check){
  $mock.failedLayer=$Name
  & $Check
  $results.Add($Name)
}
function Require([bool]$Condition,[string]$Message){if(-not $Condition){throw $Message}}
function Expect-Error([string]$Message,[scriptblock]$Action){
  try{& $Action}catch{if($_.Exception.Message -eq $Message){return};throw}
  throw "EXPECTED_ERROR_MISSING: $Message"
}
# All process and network queries are mocks. No process or socket is created.
function Get-CimInstance {
  param($ClassName,$Filter)
  $mock.probeCalls++
  if($mock.gone -or ($mock.vanishAfterProbe -and $mock.probeCalls -gt 1)){return}
  if($Filter -like "Name=*"){if($mock.fullEntry -and -not $mock.signaled){return $mock.oldProcess};return}
  if($Filter -eq 'ProcessId=9001'){return $mock.oldProcess}
  if($mock.reuseAfterProbe -and $mock.probeCalls -gt 1){$mock.mapProcess.CreationDate=[datetime]::UtcNow}
  return $mock.mapProcess
}
function Get-NetTCPConnection {
  param($State,$LocalPort,$ErrorAction)
  Require ($State -eq 'Listen' -and $LocalPort -eq 5122) 'WRONG_LISTENER_QUERY'
  if($mock.portOwner){[pscustomobject]@{OwningProcess=$mock.portOwner}}
}
function Reset-Scenario {
  $mock.mapProcess=[pscustomobject]@{ProcessId=9002;Name='map-server.exe';ExecutablePath='fixture-map.exe';CreationDate=[datetime]::UtcNow.AddMinutes(-1)}
  $mock.gone=$false;$mock.vanishAfterProbe=$false;$mock.probeCalls=0
  $mock.portOwner=9002
  $mock.reuseAfterProbe=$false
}
function Wait-Fixture {
  Wait-MapReady -NewMapId 9002 -OldMapId 9001 -ExpectedPath 'fixture-map.exe' -LogPath $log -MapPort 5122 -TimeoutMilliseconds 60 -PollMilliseconds 5
}
try{
  [IO.Directory]::CreateDirectory($root)|Out-Null
  $log=Join-Path $root 'map.log'
  $ready="Successfully logged on to Char Server`nServer is 'ready' and listening`n"
  Assert-Case 'missing-log' {Require ((Read-MapSharedLog $log) -eq '') 'MISSING_LOG_NOT_EMPTY'}
  Assert-Case 'writer-held-shared-read' {
    $writer=[IO.File]::Open($log,'Create','Write','Read')
    try{
      $writer.WriteByte(65);$writer.Flush()
      # ReadAllText's FileShare.Read fails while this write handle is open.
      $blocked=$false
      try{[IO.File]::ReadAllText($log)|Out-Null}catch [IO.IOException]{$blocked=$true}
      Require $blocked 'BASELINE_SHARING_FAILURE_NOT_REPRODUCED'
      for($i=0;$i -lt 16;$i++){
        $writer.WriteByte(66);$writer.Flush()
        Require ((Read-MapSharedLog $log).Length -eq ($i+2)) 'SHARED_APPEND_NOT_VISIBLE'
      }
    }finally{$writer.Dispose()}
  }
  Assert-Case 'background-concurrent-log-writes' {
    [IO.File]::WriteAllText($log,'')
    $ps=[PowerShell]::Create()
    try{
      [void]$ps.AddScript({param($Path)
        $w=[IO.File]::Open($Path,'Open','Write','Read')
        try{for($i=0;$i -lt 24;$i++){$w.WriteByte(67);$w.Flush();Start-Sleep -Milliseconds 4}}finally{$w.Dispose()}
      }).AddArgument($log)
      $pending=$ps.BeginInvoke();$reads=0
      $deadline=[Diagnostics.Stopwatch]::StartNew()
      while(-not $pending.IsCompleted -and $deadline.ElapsedMilliseconds -lt 5000){Read-MapSharedLog $log|Out-Null;$reads++;Start-Sleep -Milliseconds 2}
      Require $pending.IsCompleted 'WRITER_TIMEOUT'
      [void]$ps.EndInvoke($pending)
      Require (-not $ps.HadErrors -and $reads -gt 0 -and (Read-MapSharedLog $log).Length -eq 24) 'CONCURRENT_WRITER_FAILED'
    }finally{$ps.Dispose()}
  }
  Reset-Scenario
  [IO.File]::WriteAllText($log,$ready)
  Assert-Case 'new-pid-log-owned-listener-ready' {Require ((Wait-Fixture).pid -eq 9002) 'WRONG_READY_PID'}
  Assert-Case 'same-pid-rejected' {Expect-Error 'MAP_PID_NOT_NEW' {Wait-MapReady -NewMapId 9001 -OldMapId 9001 -ExpectedPath x -LogPath $log -MapPort 5122}}
  Assert-Case 'missing-pid-rejected' {$mock.gone=$true;Expect-Error 'REPLACEMENT_MAP_EXITED' {Wait-Fixture};Reset-Scenario}
  Assert-Case 'wrong-image-rejected' {$mock.mapProcess.ExecutablePath='other.exe';Expect-Error 'REPLACEMENT_MAP_IDENTITY_MISMATCH' {Wait-Fixture};Reset-Scenario}
  Assert-Case 'wrong-process-name-rejected' {$mock.mapProcess.Name='other.exe';Expect-Error 'REPLACEMENT_MAP_IDENTITY_MISMATCH' {Wait-Fixture};Reset-Scenario}
  Assert-Case 'wrong-port-owner-timeout' {$mock.portOwner=7777;Expect-Error 'MAP_READY_TIMEOUT' {Wait-Fixture};Reset-Scenario}
  Assert-Case 'no-listener-timeout' {
    $mock.portOwner=0;$timer=[Diagnostics.Stopwatch]::StartNew()
    Expect-Error 'MAP_READY_TIMEOUT' {Wait-Fixture}
    Require ($timer.ElapsedMilliseconds -ge 60 -and $timer.ElapsedMilliseconds -lt 3000) 'TIMEOUT_NOT_BOUNDED'
    Reset-Scenario
  }
  Assert-Case 'missing-char-message-timeout' {[IO.File]::WriteAllText($log,"Server is 'ready' and listening");Expect-Error 'MAP_READY_TIMEOUT' {Wait-Fixture}}
  Assert-Case 'missing-ready-message-timeout' {[IO.File]::WriteAllText($log,'Successfully logged on to Char Server');Expect-Error 'MAP_READY_TIMEOUT' {Wait-Fixture}}
  Assert-Case 'stale-other-log-timeout' {[IO.File]::WriteAllText((Join-Path $root 'old.log'),$ready);[IO.File]::WriteAllText($log,'');Expect-Error 'MAP_READY_TIMEOUT' {Wait-Fixture}}
  Assert-Case 'exit-between-probes-rejected' {[IO.File]::WriteAllText($log,$ready);$mock.vanishAfterProbe=$true;Expect-Error 'REPLACEMENT_MAP_EXITED' {Wait-Fixture};Reset-Scenario}
  Assert-Case 'pid-generation-change-between-ready-probes-rejected' {$mock.reuseAfterProbe=$true;Expect-Error 'REPLACEMENT_MAP_IDENTITY_MISMATCH' {Wait-Fixture};Reset-Scenario}
  Assert-Case 'expected-generation-mismatch-rejected' {Expect-Error 'REPLACEMENT_MAP_IDENTITY_MISMATCH' {Wait-MapReady -NewMapId 9002 -OldMapId 9001 -ExpectedPath 'fixture-map.exe' -LogPath $log -MapPort 5122 -ExpectedCreationTicks ([datetime]::UtcNow.Ticks)}}

  # The real entry/launcher run against fixture files and mocked OS commands.
  # Deny every process start except the launcher's fake map child; no OS task,
  # service, process, socket, production state or DB is touched by this suite.
  $entry=Join-Path $PSScriptRoot '..\restart-map.ps1'
  $launcherEntry=Join-Path $PSScriptRoot '..\map-launcher.ps1'
  $runtime=Join-Path $root '.local\ro-stack'
  $logs=Join-Path $runtime 'logs'
  $native=Join-Path $runtime 'rathena'
  $mapExe=Join-Path $native 'map-server.exe'
  $statePath=Join-Path $runtime 'state.json'
  $launcherPath=Join-Path $root 'ops\ro-stack\map-launcher.ps1'
  [IO.Directory]::CreateDirectory($logs)|Out-Null
  [IO.Directory]::CreateDirectory($native)|Out-Null
  [IO.Directory]::CreateDirectory((Split-Path $launcherPath))|Out-Null
  [IO.File]::WriteAllText((Join-Path $root 'ops\ro-stack\graceful-console-signal.ps1'),'# fixture helper')
  $measurements=[Collections.Generic.List[object]]::new()
  function Write-State([int]$MapId,[string]$OutPath){
    @{startedAt=123;processes=@(@{name='login';id=8001;path='login-fixture'},@{name='char';id=8002;path='char-fixture'},@{name='map';id=$MapId;path=$mapExe;stdout=$OutPath;stderr='fixture.err'})}|ConvertTo-Json -Depth 5|Set-Content -LiteralPath $statePath -Encoding UTF8
  }
  function Reset-Entry {
    $mock.Clear();$mock.failedLayer='ENTRY'
    $mock.oldTicks=[datetime]::UtcNow.AddMinutes(-5).Ticks
    $mock.oldProcess=[pscustomobject]@{ProcessId=9001;Name='map-server.exe';ExecutablePath=$mapExe;SessionId=0;CreationDate=[datetime]::new($mock.oldTicks,[DateTimeKind]::Utc)}
    $mock.mode='entry';$mock.policy='IgnoreNew';$mock.startCount=0;$mock.unregisterCount=0
    $mock.oldExitMs=100;$mock.launcherExitMs=200;$mock.newReadyMs=100
    $mock.signalWatch=[Diagnostics.Stopwatch]::new();$mock.startWatch=[Diagnostics.Stopwatch]::new()
    [IO.File]::WriteAllText($mapExe,'old-fixture-exe')
    Write-State 9001 (Join-Path $logs 'old.log')
  }
  function Old-Alive {return (-not $mock.signaled -or $mock.neverExit -or $mock.signalWatch.ElapsedMilliseconds -lt $mock.oldExitMs)}
  function Get-CimInstance {
    param($ClassName,$Filter)
    Require ($ClassName -eq 'Win32_Process') 'UNEXPECTED_CIM_CLASS'
    if($mock.mode -eq 'launcher'){
      if($mock.started){return $mock.mapProcess};return
    }
    if(Old-Alive){
      if($mock.stalePid -and $Filter -eq "Name='map-server.exe'"){
        return [pscustomobject]@{ProcessId=9999;Name='map-server.exe';ExecutablePath=$mapExe}
      }
      if($mock.pidReused -and $mock.signaled){$mock.oldProcess.CreationDate=[datetime]::UtcNow}
      return $mock.oldProcess
    }
    if($mock.started -and $Filter -ne 'ProcessId=9001'){return $mock.mapProcess}
  }
  function Get-NetTCPConnection {
    param($State,$LocalPort,$ErrorAction)
    Require ($State -eq 'Listen' -and $LocalPort -eq 5122) 'WRONG_LISTENER_QUERY'
    if($mock.mode -eq 'launcher'){
      if($mock.started -and -not $mock.noListener){return [pscustomobject]@{OwningProcess=9002}};return
    }
    if(Old-Alive){return [pscustomobject]@{OwningProcess=9001}}
    if($mock.portStuck){return [pscustomobject]@{OwningProcess=7777}}
    if($mock.started -and -not $mock.noListener -and $mock.startWatch.ElapsedMilliseconds -ge $mock.newReadyMs){
      return [pscustomobject]@{OwningProcess=$(if($mock.wrongOwner){7777}else{9002})}
    }
  }
  function Get-ScheduledTask {
    param($TaskName,$ErrorAction)
    Require ($TaskName -eq 'GhostIslandRO-CanonicalMap') 'UNEXPECTED_TASK_QUERY'
    $state='Running'
    if($mock.signaled -and -not (Old-Alive) -and -not $mock.taskStuck -and $mock.signalWatch.ElapsedMilliseconds -ge ($mock.oldExitMs+$mock.launcherExitMs)){$state='Ready'}
    if($mock.started){$state='Running'}
    return [pscustomobject]@{State=$state;Settings=@{MultipleInstances=$mock.policy};Actions=@(@{Execute='powershell.exe';Arguments=('-NoProfile -File "'+$launcherPath+'"')})}
  }
  function New-ScheduledTaskAction {param($Execute,$Argument);return @{Execute=$Execute;Arguments=$Argument}}
  function New-ScheduledTaskPrincipal {
    param($UserId,$LogonType,$RunLevel)
    Require ($UserId -eq 'SYSTEM' -and $LogonType -eq 'ServiceAccount' -and $RunLevel -eq 'Highest') 'HELPER_NOT_SESSION_ZERO'
    return @{UserId=$UserId}
  }
  function New-ScheduledTaskSettingsSet {
    param($MultipleInstances,[switch]$DisallowHardTerminate,$ExecutionTimeLimit,[switch]$Hidden)
    Require ($MultipleInstances -eq 'IgnoreNew' -and $DisallowHardTerminate -and $ExecutionTimeLimit -eq [TimeSpan]::Zero -and $Hidden) 'UNSAFE_HELPER_SETTINGS'
    return @{MultipleInstances=$MultipleInstances}
  }
  function Register-ScheduledTask {
    param($TaskName,$Action,$Principal,$Settings,$ErrorAction)
    Require ($TaskName -like 'GhostIslandRO-MapSignal-*') 'CANONICAL_TASK_MODIFIED'
    Require ($Action.Arguments -match '-ResultPath "([^"]+)"') 'SIGNAL_RESULT_PATH_MISSING'
    $mock.signalResult=$Matches[1];$mock.registered=$TaskName
    Require ($Action.Arguments -match ('-ExpectedCreationTicks '+$mock.oldTicks)) 'SIGNAL_GENERATION_MISSING'
  }
  function Start-ScheduledTask {
    param($TaskName,$ErrorAction)
    if($TaskName -eq $mock.registered){
      if($mock.expectCandidate){Require (@(Get-ChildItem -LiteralPath $native -Filter '*.pending').Count -eq 1) 'EXE_NOT_STAGED_BEFORE_STOP'}
      if($mock.signalStartFails){throw 'FIXTURE_SIGNAL_START_FAILED'}
      $mock.signaled=$true;$mock.signalWatch.Start()
      if(-not $mock.noSignalReceipt){
        @{status='GRACEFUL_SIGNAL_SENT';pid=9001;creation_ticks=$mock.oldTicks}|ConvertTo-Json -Compress|Set-Content -LiteralPath $mock.signalResult -Encoding UTF8
      }
      return
    }
    Require ($TaskName -eq 'GhostIslandRO-CanonicalMap') 'UNEXPECTED_TASK_START'
    if((Get-ScheduledTask $TaskName).State -ne 'Ready'){$mock.ignoredStarts++;return}
    Require (-not (Old-Alive) -and -not $mock.portStuck) 'STARTED_BEFORE_EXIT_AND_RELEASE'
    $mock.startCount++;$mock.started=$true;$mock.startWatch.Start()
    $mock.mapProcess=[pscustomobject]@{ProcessId=9002;Name='map-server.exe';ExecutablePath=$mapExe;SessionId=0;CreationDate=[datetime]::UtcNow}
    $out=Join-Path $logs ([guid]::NewGuid().ToString('N')+'-map.out.log')
    [IO.File]::WriteAllText($out,$ready)
    if($mock.noConnected){[IO.File]::WriteAllText($out,"Server is 'ready' and listening")}
    if($mock.oldGeneration){$mock.mapProcess.CreationDate=[datetime]::UtcNow.AddMinutes(-1)}
    if($mock.staleLog){[IO.File]::SetCreationTimeUtc($out,[datetime]::UtcNow.AddMinutes(-1))}
    if(-not $mock.staleState){Write-State 9002 $out}
  }
  function Unregister-ScheduledTask {
    param($TaskName,[switch]$Confirm,$ErrorAction)
    Require ($TaskName -eq $mock.registered -and -not $Confirm) 'WRONG_TASK_REMOVED'
    $mock.unregisterCount++
  }
  function Stop-Process {throw 'FORBIDDEN_PROCESS_KILL'}
  function Stop-ScheduledTask {throw 'FORBIDDEN_TASK_STOP'}
  function Invoke-Entry {
    param([switch]$WithCandidate,[string]$Action='restart')
    $args=@{Action=$Action;ProductionRoot=$root;ReadyTimeoutSeconds=1}
    if($WithCandidate){$args.CandidatePath=$candidate;$args.CandidateSha256=$candidateHash}
    & $entry @args
  }
  function Check-Cleanup {
    Require ($mock.unregisterCount -eq 1) 'TEMPORARY_TASK_NOT_REMOVED'
    Require (-not (Test-Path -LiteralPath $mock.signalResult)) 'SIGNAL_RESULT_NOT_REMOVED'
    $lock=[IO.File]::Open((Join-Path $runtime 'lifecycle.lock'),'Open','ReadWrite','None');$lock.Dispose()
    Require (@(Get-ChildItem -LiteralPath $native -Filter '*.pending').Count -eq 0) 'STAGED_EXE_LEAK'
  }
  Assert-Case 'entry-preflight-read-only' {Reset-Entry;$receipt=Invoke-Entry -Action preflight|ConvertFrom-Json;Require (-not $mock.registered -and -not $mock.startCount -and -not $receipt.ready) 'PREFLIGHT_MUTATED'}
  Assert-Case 'entry-stale-state-pid-rejected' {Reset-Entry;$mock.stalePid=$true;Expect-Error 'MAP_IDENTITY_MISMATCH' {Invoke-Entry};Require (-not $mock.registered) 'STALE_PID_SIGNALED'}
  Assert-Case 'entry-requires-ignore-new' {Reset-Entry;$mock.policy='Parallel';Expect-Error 'MAP_TASK_REQUIRES_IGNORE_NEW' {Invoke-Entry};Require (-not $mock.registered) 'WRONG_POLICY_SIGNALED'}
  Assert-Case 'ignore-new-mock-drops-early-start' {Reset-Entry;Start-ScheduledTask 'GhostIslandRO-CanonicalMap';Require ($mock.ignoredStarts -eq 1 -and -not $mock.started) 'IGNORE_NEW_NOT_MODELED'}
  Assert-Case 'task-unquoted-exact-launcher-path-accepted' {Reset-Entry;$task=Get-ScheduledTask 'GhostIslandRO-CanonicalMap';$task.Actions[0].Arguments='-File '+$launcherPath;Assert-MapTask -Task $task -LauncherPath $launcherPath}
  Assert-Case 'task-wrong-launcher-path-rejected' {Reset-Entry;$task=Get-ScheduledTask 'GhostIslandRO-CanonicalMap';$task.Actions[0].Arguments='-File "wrong.ps1"';Expect-Error 'MAP_TASK_ACTION_MISMATCH' {Assert-MapTask -Task $task -LauncherPath $launcherPath}}
  Assert-Case 'entry-session-zero-required' {Reset-Entry;$mock.oldProcess.SessionId=1;Expect-Error 'MAP_SESSION_OR_GENERATION_MISSING' {Invoke-Entry}}
  Assert-Case 'entry-ignore-new-waits-ready-measured' {
    for($sample=0;$sample -lt 5;$sample++){
      Reset-Entry;$receipt=Invoke-Entry|ConvertFrom-Json;Check-Cleanup
      Require ($receipt.ready -and $receipt.new_map_pid -eq 9002 -and $mock.startCount -eq 1 -and -not $mock.ignoredStarts -and $receipt.stop_request_to_ready_seconds -lt 1) 'BAD_READY_RECEIPT'
      Require ((Get-Content -LiteralPath $statePath -Raw|ConvertFrom-Json).processes.Count -eq 3) 'SIBLINGS_LOST'
      $measurements.Add([pscustomobject]@{sample=$sample+1;seconds=$receipt.stop_request_to_ready_seconds;method='Stopwatch; actual restart entry, mocked tasks/processes/port, 100ms child exit + 200ms launcher exit + 100ms replacement listener delay';bound_seconds=1})
    }
  }
  $candidate=Join-Path $root 'candidate.exe';[IO.File]::WriteAllText($candidate,'new-fixture-exe');$candidateHash=(Get-FileHash -LiteralPath $candidate).Hash
  Assert-Case 'entry-candidate-staged-before-stop-then-replaced' {Reset-Entry;$mock.expectCandidate=$true;$receipt=Invoke-Entry -WithCandidate|ConvertFrom-Json;Check-Cleanup;Require ($receipt.ready -and [IO.File]::ReadAllText($mapExe) -eq 'new-fixture-exe') 'CANDIDATE_NOT_REPLACED'}
  Assert-Case 'entry-candidate-bad-hash-no-stop' {Reset-Entry;$good=$candidateHash;$candidateHash='0'*64;try{Expect-Error 'CANDIDATE_HASH_MISMATCH' {Invoke-Entry -WithCandidate};Require (-not $mock.signaled) 'BAD_CANDIDATE_STOPPED_MAP'}finally{$candidateHash=$good}}
  Assert-Case 'entry-signal-start-failure-cleans-task' {Reset-Entry;$mock.signalStartFails=$true;Expect-Error 'FIXTURE_SIGNAL_START_FAILED' {Invoke-Entry};Check-Cleanup}
  Assert-Case 'entry-signal-timeout-cleans-task-no-kill' {Reset-Entry;$mock.noSignalReceipt=$true;Expect-Error 'GRACEFUL_SIGNAL_TIMEOUT' {Invoke-Entry};Check-Cleanup;Require ($mock.startCount -eq 0) 'RESTART_AFTER_SIGNAL_FAILURE'}
  Assert-Case 'entry-stop-timeout-no-kill-or-swap' {Reset-Entry;$mock.neverExit=$true;$mock.expectCandidate=$true;Expect-Error 'MAP_DID_NOT_EXIT_GRACEFULLY' {Invoke-Entry -WithCandidate};Check-Cleanup;Require ($mock.startCount -eq 0 -and [IO.File]::ReadAllText($mapExe) -eq 'old-fixture-exe') 'UNSAFE_STOP_TIMEOUT'}
  Assert-Case 'entry-pid-reuse-before-stop-completes' {Reset-Entry;$mock.neverExit=$true;$mock.pidReused=$true;Expect-Error 'OLD_MAP_PID_REUSED' {Invoke-Entry};Check-Cleanup}
  Assert-Case 'entry-port-release-timeout-no-launch' {Reset-Entry;$mock.portStuck=$true;Expect-Error 'MAP_PORT_NOT_RELEASED' {Invoke-Entry};Check-Cleanup;Require ($mock.startCount -eq 0) 'START_WITH_BUSY_PORT'}
  Assert-Case 'entry-old-launcher-stuck-no-ignore-new-start' {Reset-Entry;$mock.taskStuck=$true;Expect-Error 'MAP_TASK_READY_TIMEOUT' {Invoke-Entry};Check-Cleanup;Require ($mock.startCount -eq 0) 'START_WHILE_RUNNING'}
  Assert-Case 'entry-stale-state-after-start-no-false-ready' {Reset-Entry;$mock.staleState=$true;Expect-Error 'MAP_START_TIMEOUT' {Invoke-Entry};Check-Cleanup}
  Assert-Case 'entry-new-pid-old-generation-rejected' {Reset-Entry;$mock.oldGeneration=$true;Expect-Error 'REPLACEMENT_MAP_IDENTITY_MISMATCH' {Invoke-Entry};Check-Cleanup}
  Assert-Case 'entry-old-log-with-new-pid-rejected' {Reset-Entry;$mock.staleLog=$true;Expect-Error 'REPLACEMENT_MAP_LOG_NOT_NEW' {Invoke-Entry};Check-Cleanup}
  Assert-Case 'entry-ready-log-wrong-port-owner-timeout-no-kill' {Reset-Entry;$mock.wrongOwner=$true;Expect-Error 'MAP_READY_TIMEOUT' {Invoke-Entry};Check-Cleanup}
  Assert-Case 'entry-listener-without-char-connection-timeout' {Reset-Entry;$mock.noConnected=$true;Expect-Error 'MAP_READY_TIMEOUT' {Invoke-Entry};Check-Cleanup}

  # Execute a fixture copy of the exact launcher, dot-sourcing the real library.
  # Only config/state/log files are real; Start-Process itself is mocked.
  $fixtureLauncher=Join-Path $root 'ops\ro-stack\map-launcher.ps1'
  Copy-Item -LiteralPath $launcherEntry -Destination $fixtureLauncher
  Copy-Item -LiteralPath (Join-Path $PSScriptRoot '..\restart-map.lib.ps1') -Destination (Join-Path $root 'ops\ro-stack\restart-map.lib.ps1')
  [IO.File]::WriteAllText((Join-Path $root 'ops\ro-stack\stack.config.psd1'),'@{MapPort=5122;PersistentAgentEnabled=$true}')
  function Start-Process {
    param($FilePath,$WorkingDirectory,$WindowStyle,$RedirectStandardOutput,$RedirectStandardError,[switch]$PassThru)
    Require ($mock.mode -eq 'launcher' -and $FilePath -eq $mapExe -and $WorkingDirectory -eq $native -and $WindowStyle -eq 'Hidden' -and $PassThru) 'DIRECT_OR_UNSAFE_PROCESS_START'
    $mock.started=$true
    $mock.mapProcess=[pscustomobject]@{ProcessId=9002;Name='map-server.exe';ExecutablePath=$mapExe;CreationDate=[datetime]::UtcNow}
    [IO.File]::WriteAllText($RedirectStandardOutput,$ready);[IO.File]::WriteAllText($RedirectStandardError,'')
    $process=[pscustomobject]@{Id=9002;HasExited=$true;ExitCode=0}
    $process|Add-Member ScriptMethod Refresh {}
    return $process
  }
  Assert-Case 'actual-launcher-ready-and-preserves-siblings' {
    Reset-Entry;$mock.mode='launcher'
    $output=& $fixtureLauncher -ReadyTimeoutMilliseconds 1000
    Require (($output -join '') -like '*MAP_READY*') 'LAUNCHER_READY_MISSING'
    $state=Get-Content -LiteralPath $statePath -Raw|ConvertFrom-Json
    Require ($state.processes.Count -eq 3 -and ($state.processes|Where-Object name -eq 'map').id -eq 9002 -and $state.startedAt -eq 123) 'LAUNCHER_STATE_INVALID'
    Require ($env:PERSISTENT_AGENT_ENABLED -eq '1') 'PA_ENV_PROJECTION_LOST'
  }
  Assert-Case 'actual-launcher-no-listener-never-ready-or-kill' {
    Reset-Entry;$mock.mode='launcher';$mock.noListener=$true
    $output=& $fixtureLauncher -ReadyTimeoutMilliseconds 60 -WarningAction SilentlyContinue
    Require (($output -join '') -notlike '*MAP_READY*') 'LAUNCHER_FALSE_READY'
  }
  Assert-Case 'actual-launcher-existing-process-no-kill-or-sleep-loop' {
    Reset-Entry;$mock.mode='launcher';$mock.started=$true
    $mock.mapProcess=[pscustomobject]@{ProcessId=9001;Name='map-server.exe';ExecutablePath=$mapExe}
    Expect-Error 'MAP_ALREADY_RUNNING_OR_PORT_BUSY' {& $fixtureLauncher -ReadyTimeoutMilliseconds 60}
  }
  $result=[ordered]@{result='PASS';layer='DEPLOYMENT';tests=$results.Count;cases=@($results);measurements=@($measurements);runtime='MOCK_ONLY';production_touched=$false;os_tasks_created=0;real_processes_started=0;real_ports_opened=0}
  $json=$result|ConvertTo-Json -Depth 5
  if($EvidencePath){[IO.File]::WriteAllText([IO.Path]::GetFullPath($EvidencePath),$json,[Text.UTF8Encoding]::new($false))}
  $json
}catch{
  [pscustomobject]@{result='FAIL';layer=$mock.failedLayer;tests=$results.Count;error=$_.Exception.Message;runtime='MOCK_ONLY'}|ConvertTo-Json
  throw
}finally{
  $resolved=[IO.Path]::GetFullPath($root)
  $tempPrefix=[IO.Path]::GetFullPath([IO.Path]::GetTempPath()).TrimEnd('\')+'\'
  if($resolved.StartsWith($tempPrefix,[StringComparison]::OrdinalIgnoreCase) -and (Split-Path $resolved -Leaf) -like 'g231-*'){
    Remove-Item -LiteralPath $resolved -Recurse -Force
  }else{throw "FIXTURE_CLEANUP_BOUNDARY: $resolved"}
}
