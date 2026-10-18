[CmdletBinding()]
param([string]$EvidencePath)
$ErrorActionPreference='Stop'
. (Join-Path $PSScriptRoot '..\restart-map.lib.ps1')
. (Join-Path $PSScriptRoot 'itemdb-guard-fixture.lib.ps1')
. (Join-Path $PSScriptRoot '..\itemdb-guard.lib.ps1')
# Mock the native boundary while executing the real snapshot filters.
Add-Type -TypeDefinition @'
using System;
public static class MapTcpTable {
  public static Func<object[]> Reader;
  public static object[] Read() { return Reader(); }
}
'@
[MapTcpTable]::Reader=[Func[object[]]]{ @(Get-FixtureTcpTable) }
$root=New-GuardFixtureRoot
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
  $process=$mock.mapProcess.PSObject.Copy()
  if($mock.probeCalls -gt 1){$process.CreationDate=$process.CreationDate.AddTicks($mock.jitterTicks+($mock.probeCalls-1)*$mock.jitterPerProbeTicks)}
  if($mock.missingPath -or ($mock.missingPathAfterProbe -and $mock.probeCalls -gt 1)){$process.ExecutablePath=$null}
  if($mock.missingCreation -or ($mock.missingCreationAfterProbe -and $mock.probeCalls -gt 1)){$process.CreationDate=$null}
  return $process
}
function Get-FixtureTcpTable {
  $mock.tcpCalls++
  if($mock.tcpError){throw 'FIXTURE_TCP_READ_FAILED'}
  if($mock.charAfter -and $mock.tcpCalls -lt $mock.charAfter){return}
  $mock.charConnections
  if($mock.portOwner){[pscustomobject]@{OwningProcess=$mock.portOwner;State='Listen';LocalPort=5122}}
}
function Reset-Scenario {
  $mock.mapProcess=[pscustomobject]@{ProcessId=9002;Name='map-server.exe';ExecutablePath='fixture-map.exe';CreationDate=[datetime]::UtcNow.AddMinutes(-1)}
  $mock.gone=$false;$mock.vanishAfterProbe=$false;$mock.probeCalls=0
  $mock.portOwner=9002
  $mock.expectedCharPort=6122
  $mock.charConnections=@([pscustomobject]@{OwningProcess=9002;State='Established';RemotePort=6122;RemoteAddress='127.0.0.1'})
  $mock.reuseAfterProbe=$false;$mock.tcpCalls=0;$mock.charAfter=0;$mock.tcpError=$false
  $mock.jitterTicks=0;$mock.missingPath=$false;$mock.missingCreation=$false
  $mock.jitterPerProbeTicks=0;$mock.missingPathAfterProbe=$false;$mock.missingCreationAfterProbe=$false
}
function Wait-Fixture {
  param([int]$TimeoutMilliseconds=60)
  Wait-MapReady -NewMapId 9002 -OldMapId 9001 -ExpectedPath 'fixture-map.exe' -LogPath $log -MapPort 5122 -TimeoutMilliseconds $TimeoutMilliseconds -PollMilliseconds 5
}
try{
  [IO.Directory]::CreateDirectory($root)|Out-Null
  $log=Join-Path $root 'map.log'
  $items="[Status]: Done reading '6415' entries in 'db/re/item_db_usable.yml'`n[Status]: Done reading '12982' entries in 'db/re/item_db_equip.yml'`n[Status]: Done reading '9959' entries in 'db/re/item_db_etc.yml'`n[Status]: Done reading '63' entries in 'db/import/item_db.yml'`n"
$ready=$items+"Successfully logged on to Char Server`nServer is 'ready' and listening`n"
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
  Assert-Case 'identity-exact-generation-is-same' {
    $ticks=$mock.mapProcess.CreationDate.ToUniversalTime().Ticks
    Require ((Compare-MapProcessIdentity $mock.mapProcess 'fixture-map.exe' $ticks) -eq 'Same') 'EXACT_IDENTITY_REJECTED'
    Require ((Compare-MapProcessIdentity $mock.mapProcess 'fixture-map.exe' $ticks -Exiting) -eq 'Same') 'EXACT_EXITING_IDENTITY_REJECTED'
  }
  Assert-Case 'identity-readable-500ms-generation-is-different-in-both-modes' {
    $process=$mock.mapProcess.PSObject.Copy();$ticks=$process.CreationDate.ToUniversalTime().Ticks
    $process.CreationDate=$process.CreationDate.AddMilliseconds(500)
    Require ((Compare-MapProcessIdentity $process 'fixture-map.exe' $ticks) -eq 'Different') 'NEW_GENERATION_ACCEPTED'
    Require ((Compare-MapProcessIdentity $process 'fixture-map.exe' $ticks -Exiting) -eq 'Different') 'EXITING_NEW_GENERATION_ACCEPTED'
  }
  Assert-Case 'identity-unreadable-path-tolerance-is-exiting-only-and-indeterminate' {
    foreach($delta in @(-10000000,-1,1,10000000)){
      $process=$mock.mapProcess.PSObject.Copy();$ticks=$process.CreationDate.ToUniversalTime().Ticks
      $process.ExecutablePath=$null;$process.CreationDate=$process.CreationDate.AddTicks($delta)
      Require ((Compare-MapProcessIdentity $process 'fixture-map.exe' $ticks) -eq 'Different') 'READY_TOLERATED_GENERATION_CONFLICT'
      Require ((Compare-MapProcessIdentity $process 'fixture-map.exe' $ticks -Exiting) -eq 'Indeterminate') 'EXITING_UNCERTAINTY_NOT_INDETERMINATE'
    }
  }
  Assert-Case 'new-pid-log-owned-listener-ready' {Require ((Wait-Fixture -TimeoutMilliseconds 1000).pid -eq 9002) 'WRONG_READY_PID'}
  Assert-Case 'one-tcp-snapshot-per-ready-iteration' {
    Reset-Scenario
    Require ((Wait-Fixture -TimeoutMilliseconds 1000).char_connected -and $mock.tcpCalls -eq 1) 'DUPLICATE_TCP_READ'
  }
  Assert-Case 'ready-waits-for-current-established-snapshot' {
    Reset-Scenario;$mock.charAfter=3
    Require ((Wait-Fixture -TimeoutMilliseconds 1000).char_connected -and $mock.tcpCalls -eq 3) 'READY_BEFORE_ESTABLISHED'
    Reset-Scenario
  }
  Assert-Case 'tcp-read-error-never-means-ready-or-vacant' {
    Reset-Scenario;$mock.tcpError=$true;$failed=$false
    try{Wait-Fixture -TimeoutMilliseconds 1000|Out-Null}catch{$failed=$_.Exception.Message -like '*FIXTURE_TCP_READ_FAILED*'}
    Require $failed 'TCP_ERROR_SUPPRESSED';Reset-Scenario
  }
  Assert-Case 'success-log-with-disconnected-char-never-ready' {
    $mock.charConnections=@();$milestones=[ordered]@{}
    Expect-Error 'MAP_READY_TIMEOUT' {Wait-MapReady -NewMapId 9002 -OldMapId 9001 -ExpectedPath 'fixture-map.exe' -LogPath $log -MapPort 5122 -TimeoutMilliseconds 60 -PollMilliseconds 5 -Milestones $milestones}
    Require (-not $milestones.Contains('char_connected')) 'FALSE_CHAR_CONNECTED_MILESTONE'
    Reset-Scenario
  }
  foreach($field in @('OwningProcess','State','RemotePort','RemoteAddress')){
    Assert-Case ('char-connection-wrong-'+$field+'-rejected') {
      $mock.charConnections[0].$field=switch($field){OwningProcess{7777};State{'CloseWait'};RemotePort{6901};RemoteAddress{'192.0.2.1'}}
      Expect-Error 'MAP_READY_TIMEOUT' {Wait-Fixture};Reset-Scenario
    }
  }
  foreach($address in @('::1','::ffff:127.0.0.1')){
    Assert-Case ('char-loopback-'+$address+'-accepted') {$mock.charConnections[0].RemoteAddress=$address;Require ((Wait-Fixture -TimeoutMilliseconds 1000).char_connected) 'LOOPBACK_CHAR_REJECTED';Reset-Scenario}
  }
  Assert-Case 'configured-char-port-accepted' {
    $mock.expectedCharPort=6188;$mock.charConnections[0].RemotePort=6188
    Require ((Wait-MapReady -NewMapId 9002 -OldMapId 9001 -ExpectedPath 'fixture-map.exe' -LogPath $log -MapPort 5122 -CharPort 6188 -TimeoutMilliseconds 1000).char_connected) 'CONFIGURED_CHAR_PORT_REJECTED'
    Reset-Scenario
  }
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
  Assert-Case 'ready-same-pid-path-500ms-new-generation-before-probes-rejected' {
    Reset-Scenario;$ticks=$mock.mapProcess.CreationDate.ToUniversalTime().Ticks
    $mock.mapProcess.CreationDate=$mock.mapProcess.CreationDate.AddMilliseconds(500)
    Expect-Error 'REPLACEMENT_MAP_IDENTITY_MISMATCH' {Wait-MapReady -NewMapId 9002 -OldMapId 9001 -ExpectedPath 'fixture-map.exe' -LogPath $log -MapPort 5122 -ExpectedCreationTicks $ticks}
    Require ($mock.probeCalls -eq 1 -and $mock.tcpCalls -eq 0) 'GENERATION_CHANGE_NOT_REJECTED_BEFORE_PROBES'
  }
  Assert-Case 'ready-same-pid-path-500ms-new-generation-after-probes-rejected' {
    Reset-Scenario;$mock.jitterTicks=[TimeSpan]::TicksPerMillisecond*500
    Expect-Error 'REPLACEMENT_MAP_IDENTITY_MISMATCH' {Wait-Fixture -TimeoutMilliseconds 1000}
    Require ($mock.probeCalls -eq 2 -and $mock.tcpCalls -eq 1) 'SECOND_GENERATION_CHECK_NOT_EXERCISED'
  }
  foreach($delta in @(-10000000,-1,1,10000000)){
    Assert-Case ('ready-readable-generation-'+$delta+'-rejected') {
      Reset-Scenario;$mock.jitterTicks=$delta
      Expect-Error 'REPLACEMENT_MAP_IDENTITY_MISMATCH' {Wait-Fixture -TimeoutMilliseconds 1000}
    }
  }
  foreach($delta in @(-10000001,10000001)){
    Assert-Case ('ready-generation-'+$delta+'-rejected') {
      Reset-Scenario;$mock.jitterTicks=$delta
      Expect-Error 'REPLACEMENT_MAP_IDENTITY_MISMATCH' {Wait-Fixture}
    }
  }
  foreach($field in @('missingPath','missingCreation','missingPathAfterProbe','missingCreationAfterProbe')){
    Assert-Case ('ready-'+$field+'-never-publishes-success') {
      Reset-Scenario;$mock[$field]=$true
      Expect-Error 'MAP_READY_TIMEOUT' {Wait-Fixture}
    }
  }
  Assert-Case 'ready-generation-stays-pinned' {
    Reset-Scenario;$mock.jitterPerProbeTicks=8000000;$mock.charAfter=3
    Expect-Error 'REPLACEMENT_MAP_IDENTITY_MISMATCH' {Wait-Fixture -TimeoutMilliseconds 1000}
  }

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
  # Protected isolated slot: isolated conf + opt-in policy + a registered, healthy item_db chain (design 6.1).
  Write-GuardFixtureRathena $native -Isolated
  $policy3=Get-GuardFixturePolicy
  Write-ItemDbJson (Join-Path $runtime 'itemdb-guard-policy.json') $policy3
  Write-GuardFixtureRegistration -Runtime $runtime -RathenaRoot $native -Policy $policy3 -ExePath $mapExe -WithSnapshot|Out-Null
  $chain3=Get-MapItemDbChain -RathenaRoot $native
  $items3=((@($chain3.files|Where-Object has_body|ForEach-Object {"[Status]: Done reading '"+$_.static+"' entries in '"+$_.rel+"'"})+"[Status]: Loading '1' entries in 'db/re/item_noequip.txt'") -join "`n")+"`n"
  $ready3=$items3+"Successfully logged on to Char Server`nServer is 'ready' and listening`n"
  $items3Total=@($chain3.files|Where-Object has_body|ForEach-Object {$_.static}|Measure-Object -Sum).Sum
  [IO.File]::WriteAllText((Join-Path $root 'ops\ro-stack\graceful-console-signal.ps1'),'# fixture helper')
  Copy-Item -LiteralPath $launcherEntry -Destination $launcherPath
  $measurements=[Collections.Generic.List[object]]::new()
  function Write-State([int]$MapId,[string]$OutPath){
    @{startedAt=123;processes=@(@{name='login';id=8001;path='login-fixture'},@{name='char';id=8002;path='char-fixture'},@{name='map';id=$MapId;path=$mapExe;stdout=$OutPath;stderr='fixture.err'})}|ConvertTo-Json -Depth 5|Set-Content -LiteralPath $statePath -Encoding UTF8
  }
  function Reset-V3State {
    # Back to the registered, healthy fixture slot; every V3 state file except policy/registration/snapshot is cleared.
    Write-GuardFixtureRathena $native -Isolated
    foreach($f in @(Get-ChildItem -LiteralPath $runtime -File -Force|Where-Object {$_.Name -like 'itemdb-*' -or $_.Name -like 'map-launch-ticket*'})){
      if($f.Name -notin @('itemdb-guard-policy.json','itemdb-guard.lock')){[IO.File]::Delete($f.FullName)}
    }
    foreach($d in @(Get-ChildItem -LiteralPath $runtime -Directory -Filter 'itemdb-*' -Force)){[IO.Directory]::Delete($d.FullName,$true)}
    Write-ItemDbJson (Join-Path $runtime 'itemdb-guard-policy.json') $policy3
    Write-GuardFixtureRegistration -Runtime $runtime -RathenaRoot $native -Policy $policy3 -ExePath $mapExe -WithSnapshot|Out-Null
  }
  function Get-MockReadyLog {
    # The mock map "loads" whatever the chain on disk is now, so a data deploy yields matching counts unless a case says otherwise.
    $c=Get-MapItemDbChain -RathenaRoot $native
    $lines=@($c.files|Where-Object has_body|ForEach-Object {$n=$_.static;if($mock.wrongCountFile -and $_.rel -eq $mock.wrongCountFile -and [IO.File]::ReadAllText((Join-Path $native ($_.rel.Replace('/','\')))) -match 'New_'){$n=$n+1};"[Status]: Done reading '"+$n+"' entries in '"+$_.rel+"'"})
    $lines+="[Status]: Loading '1' entries in 'db/re/item_noequip.txt'"
    if($mock.omitLogRel){$lines=@($lines|Where-Object {$_ -notlike ("*'"+$mock.omitLogRel+"'*")})}
    return $lines
  }
  function Reset-Entry {
    Reset-V3State
    $mock.Clear();$mock.failedLayer='ENTRY';$mock.holderCreation=[datetime]::UtcNow.AddMinutes(-3)
    $mock.oldTicks=[datetime]::UtcNow.AddMinutes(-5).Ticks
    $mock.oldProcess=[pscustomobject]@{ProcessId=9001;Name='map-server.exe';ExecutablePath=$mapExe;SessionId=0;CreationDate=[datetime]::new($mock.oldTicks,[DateTimeKind]::Utc)}
    $mock.mode='entry';$mock.policy='IgnoreNew';$mock.startCount=0;$mock.unregisterCount=0
    $mock.principal=@{UserId='Administrator';LogonType='S4U';RunLevel='Highest'}
    $mock.tasks=@{};$mock.startAttempts=0
    $mock.oldExitMs=100;$mock.launcherExitMs=200;$mock.newReadyMs=100
    $mock.signalWatch=[Diagnostics.Stopwatch]::new();$mock.startWatch=[Diagnostics.Stopwatch]::new()
    [IO.File]::WriteAllText($mapExe,'old-fixture-exe')
    Write-State 9001 (Join-Path $logs 'old.log')
    [IO.File]::WriteAllText((Join-Path $logs 'old.log'),$ready3)
  }
  function Old-Alive {return (-not $mock.signaled -or $mock.neverExit -or $mock.signalWatch.ElapsedMilliseconds -lt $mock.oldExitMs)}
  function Get-CimInstance {
    param($ClassName,$Filter)
    Require ($ClassName -eq 'Win32_Process') 'UNEXPECTED_CIM_CLASS'
    if($Filter -eq ('ProcessId='+$PID)){return [pscustomobject]@{ProcessId=$PID;Name='powershell.exe';CreationDate=$mock.holderCreation;ParentProcessId=[int]$mock.parentPid;CommandLine=('powershell.exe -NoProfile -File "'+(Join-Path $root 'ops\ro-stack\restart-map.ps1')+'" -Action restart')}}
    if($mock.groupProcess -and $Filter -eq ('ProcessId='+$mock.groupProcess.ProcessId)){return $mock.groupProcess}
    if($mock.mode -eq 'launcher'){
      if($mock.started){return $mock.mapProcess};return
    }
    if(Old-Alive){
      if($mock.stalePid -and $Filter -eq "Name='map-server.exe'"){
        return [pscustomobject]@{ProcessId=9999;Name='map-server.exe';ExecutablePath=$mapExe}
      }
      $process=$mock.oldProcess.PSObject.Copy()
      if($mock.signaled){
        if($mock.ContainsKey('oldPathAfterSignal')){$process.ExecutablePath=$mock.oldPathAfterSignal}
        if($mock.oldJitterTicks){$process.CreationDate=$process.CreationDate.AddTicks($mock.oldJitterTicks)}
        if($mock.missingOldCreationAfterSignal){$process.CreationDate=$null}
        if($mock.pidReused){$process.CreationDate=[datetime]::UtcNow}
      }
      return $process
    }
    if($mock.newExitRows -gt 0 -and $Filter -eq 'ProcessId=9002'){
      $mock.newExitRows--;return $mock.newExitProcess
    }
    if($mock.started -and $Filter -ne 'ProcessId=9001'){return $mock.mapProcess}
  }
  function Get-FixtureTcpTable {
    if($mock.started -and -not $mock.charDisconnected){
      [pscustomobject]@{OwningProcess=$mock.mapProcess.ProcessId;State='Established';RemotePort=6122;RemoteAddress='127.0.0.1'}
    }
    if($mock.mode -eq 'launcher'){
      if($mock.started -and -not $mock.noListener){[pscustomobject]@{OwningProcess=9002;State='Listen';LocalPort=5122}};return
    }
    if(Old-Alive){[pscustomobject]@{OwningProcess=9001;State='Listen';LocalPort=5122};return}
    if($mock.portStuck){[pscustomobject]@{OwningProcess=7777;State='Listen';LocalPort=5122};return}
    if($mock.started -and -not $mock.noListener -and $mock.startWatch.ElapsedMilliseconds -ge $mock.newReadyMs){
      [pscustomobject]@{OwningProcess=$(if($mock.wrongOwner){7777}else{$mock.mapProcess.ProcessId});State='Listen';LocalPort=5122}
    }
  }
  function Get-ScheduledTask {
    param($TaskName,$ErrorAction)
    if($mock.tasks.ContainsKey($TaskName)){
      if($mock.swapLock){$mock.swapLock.Dispose();$mock.swapLock=$null}
      return [pscustomobject]@{State=$(if($mock.tasks[$TaskName].running){'Running'}else{'Ready'})}
    }
    Require ($TaskName -eq 'GhostIslandRO-CanonicalMap') 'UNEXPECTED_TASK_QUERY'
    $state='Running'
    if($mock.afterVacant){return [pscustomobject]@{State='Running';Principal=$mock.principal;Settings=@{MultipleInstances=$mock.policy;RestartCount=3;RestartInterval='PT1M'};Triggers=@([pscustomobject]@{CimClass=[pscustomobject]@{CimClassName='MSFT_TaskBootTrigger'}});Actions=@(@{Execute='powershell.exe';Arguments=('-NoProfile -File "'+$launcherPath+'"')})}}
    if($mock.signaled -and -not (Old-Alive) -and -not $mock.taskStuck -and $mock.signalWatch.ElapsedMilliseconds -ge ($mock.oldExitMs+$mock.launcherExitMs)){$state='Ready'}
    if($mock.started){$state='Running'}
    if($state -eq 'Ready' -and $mock.tamperStage -and -not $mock.tampered){
      Get-ChildItem -LiteralPath $native -Filter '*.pending'|ForEach-Object {[IO.File]::WriteAllText($_.FullName,'tampered')}
      $mock.tampered=$true
    }
    if($state -eq 'Ready' -and $mock.taskDelay -and -not $mock.taskDelayed){$mock.taskDelayed=$true;Start-Sleep -Milliseconds 1100}
    return [pscustomobject]@{State=$state;Principal=$mock.principal;Settings=@{MultipleInstances=$mock.policy;RestartCount=$(if($mock.restartCount){$mock.restartCount}else{3});RestartInterval='PT1M'};Triggers=@(@([pscustomobject]@{CimClass=[pscustomobject]@{CimClassName='MSFT_TaskBootTrigger'}})+$(if($mock.extraDailyTrigger){@([pscustomobject]@{CimClass=[pscustomobject]@{CimClassName='MSFT_TaskDailyTrigger'}})}else{@()}));Actions=@(@{Execute='powershell.exe';Arguments=('-NoProfile -File "'+$launcherPath+'"')})}
  }
  function Get-ScheduledTaskInfo {
    param($TaskName,$ErrorAction)
    return [pscustomobject]@{LastRunTime=[datetime]::UtcNow;LastTaskResult=$(if($mock.helperExit -and -not $mock.tasks[$TaskName].probe){$mock.helperExit}elseif($mock.tasks[$TaskName].running){0x41301}else{0})}
  }
  function New-ScheduledTaskAction {param($Execute,$Argument);return @{Execute=$Execute;Arguments=$Argument}}
  function New-ScheduledTaskPrincipal {throw 'FORBIDDEN_PRINCIPAL_REPLACEMENT'}
  function Set-ScheduledTask {throw 'FORBIDDEN_CANONICAL_TASK_MODIFICATION'}
  function New-ScheduledTaskSettingsSet {
    param($MultipleInstances,[switch]$DisallowHardTerminate,$ExecutionTimeLimit,[switch]$Hidden)
    Require ($MultipleInstances -eq 'IgnoreNew' -and $DisallowHardTerminate -and $ExecutionTimeLimit -eq [TimeSpan]::Zero -and $Hidden) 'UNSAFE_HELPER_SETTINGS'
    return @{MultipleInstances=$MultipleInstances}
  }
  function Register-ScheduledTask {
    param($TaskName,$Action,$Principal,$Settings,$ErrorAction,$User,$Password,[switch]$Force)
    Require ($TaskName -like 'GhostIslandRO-MapSignal-*') 'CANONICAL_TASK_MODIFIED'
    Require ([object]::ReferenceEquals($Principal,$mock.principal)) 'HELPER_PRINCIPAL_CHANGED'
    Require (-not $PSBoundParameters.ContainsKey('User') -and -not $PSBoundParameters.ContainsKey('Password') -and -not $Force) 'HELPER_CREDENTIAL_OR_OVERWRITE_REQUESTED'
    Require ($Action.Arguments -match '-NonInteractive' -and $Action.Arguments -match '-WindowStyle Hidden') 'HELPER_WINDOW_NOT_HIDDEN'
    Require ($Action.Arguments -match '-ResultPath "([^"]+)"') 'SIGNAL_RESULT_PATH_MISSING'
    $mock.signalResult=$Matches[1];$mock.registered=$TaskName
    Require ($Action.Arguments -match '-ExpectedCreationTicks (\d+)') 'SIGNAL_GENERATION_MISSING'
    $ticks=[long]$Matches[1]
    Require ($Action.Arguments -match '-TargetPid (\d+)') 'SIGNAL_PID_MISSING'
    $mock.tasks[$TaskName]=@{result=$mock.signalResult;ticks=$ticks;target=[int]$Matches[1];probe=($Action.Arguments -match '-ProbeOnly');running=$false}
  }
  function Start-ScheduledTask {
    param($TaskName,$ErrorAction)
    if($mock.tasks.ContainsKey($TaskName)){
      $t=$mock.tasks[$TaskName]
      if($t.probe){
        if($mock.probeFails){@{status='GRACEFUL_SIGNAL_FAILED';pid=$t.target;creation_ticks=$t.ticks;error='GRACEFUL_SIGNAL_ATTACH_FAILED:5'}|ConvertTo-Json|Set-Content -LiteralPath $t.result -Encoding UTF8}
        else{@{status='GRACEFUL_SIGNAL_PROBE_OK';pid=$t.target;creation_ticks=$t.ticks}|ConvertTo-Json|Set-Content -LiteralPath $t.result -Encoding UTF8}
        return
      }
      if($t.target -ne 9001){
        Require ($t.target -eq $mock.mapProcess.ProcessId) 'RECOVERY_WRONG_TARGET'
        if($mock.ContainsKey('newPathAfterSignal') -or $mock.newJitterTicks){
          $mock.newExitProcess=$mock.mapProcess.PSObject.Copy();$mock.newExitRows=2
          if($mock.ContainsKey('newPathAfterSignal')){$mock.newExitProcess.ExecutablePath=$mock.newPathAfterSignal}
          if($mock.newJitterTicks){$mock.newExitProcess.CreationDate=$mock.newExitProcess.CreationDate.AddTicks($mock.newJitterTicks)}
        }
        $mock.started=$false;$mock.mapProcess=$null
        @{status='GRACEFUL_SIGNAL_SENT';pid=$t.target;creation_ticks=$t.ticks}|ConvertTo-Json|Set-Content -LiteralPath $t.result -Encoding UTF8
        return
      }
      if($mock.expectCandidate){Require (@(Get-ChildItem -LiteralPath $native -Filter '*.pending').Count -eq 1) 'EXE_NOT_STAGED_BEFORE_STOP'}
      if($null -eq $mock.overrideFileAtStop){$mock.overrideFileAtStop=[bool](Test-Path -LiteralPath (Join-Path $runtime 'itemdb-override.json'))}
      if($mock.signalStartFails){throw 'FIXTURE_SIGNAL_START_FAILED'}
      $mock.signaled=$true;$mock.signalWatch.Start()
      $t.running=[bool]$mock.noSignalReceipt
      if(-not $mock.noSignalReceipt -and -not $mock.helperExit){
        @{status='GRACEFUL_SIGNAL_SENT';pid=9001;creation_ticks=$mock.oldTicks}|ConvertTo-Json -Compress|Set-Content -LiteralPath $mock.signalResult -Encoding UTF8
      }
      return
    }
    Require ($TaskName -eq 'GhostIslandRO-CanonicalMap') 'UNEXPECTED_TASK_START'
    if((Get-ScheduledTask $TaskName).State -ne 'Ready'){$mock.ignoredStarts++;return}
    Require (-not (Old-Alive) -and -not $mock.portStuck) 'STARTED_BEFORE_EXIT_AND_RELEASE'
    $mock.startAttempts++
    if($mock.firstStartFails -and $mock.startAttempts -eq 1){throw 'FIXTURE_NEW_START_FAILED'}
    $mock.startCount++;$mock.startWatch.Restart()
    $currentId=9001+$mock.startCount
    if($mock.staleState -or $mock.oldGeneration -or $mock.staleLog -or $mock.emulateLauncher){
      # Misbehaving-launcher scenarios cannot come from the real script: keep the direct emulation.
      $mock.started=$true
      # The emulated launcher still consumed this run's ticket (the real one does before it spawns), unless a case says it did not.
      if(-not $mock.ticketNotConsumed){$tp=Join-Path $runtime 'map-launch-ticket.json';if([IO.File]::Exists($tp)){$tk=Get-Content -LiteralPath $tp -Raw|ConvertFrom-Json;[IO.File]::Move($tp,(Join-Path $runtime ('map-launch-ticket.used-'+$tk.ticket_id+'.json')))}}
      $mock.mapProcess=[pscustomobject]@{ProcessId=$currentId;Name='map-server.exe';ExecutablePath=$mapExe;SessionId=0;CreationDate=[datetime]::UtcNow}
      $out=Join-Path $logs ([guid]::NewGuid().ToString('N')+'-map.out.log')
      [IO.File]::WriteAllText($out,(((Get-MockReadyLog) -join "`n")+"`nSuccessfully logged on to Char Server`nServer is 'ready' and listening`n"))
      if($mock.oldGeneration){$mock.mapProcess.CreationDate=[datetime]::UtcNow.AddMinutes(-1)}
      if($mock.staleLog){[IO.File]::SetCreationTimeUtc($out,[datetime]::UtcNow.AddMinutes(-1))}
      if(-not $mock.staleState){Write-State $currentId $out}
      return
    }
    # The real launcher (fixture copy) runs synchronously: its fake child has already exited and the mocked OS is "ready".
    $mock.pendingId=$currentId;$savedMode=$mock.mode;$mock.mode='launcher'
    $global:LASTEXITCODE=0
    try{& $fixtureLauncher -ReadyTimeoutMilliseconds 250 -WarningAction SilentlyContinue|Out-Null}finally{$mock.mode=$savedMode}
    # Exit code 2 is a refusal: the real launcher has already ended the child it created, so the mocked process table forgets it.
    if($LASTEXITCODE -eq 2){$mock.started=$false;$mock.mapProcess=$null;$mock.refusedLaunches++}
    if($mock.holdGuardMs){
      $bg=[PowerShell]::Create();$mock.bg=$bg
      [void]$bg.AddScript({param($path,$ms);$h=[IO.File]::Open($path,'OpenOrCreate','Read','Read');try{[Threading.Thread]::Sleep($ms)}finally{$h.Dispose()}}).AddArgument((Join-Path $runtime 'itemdb-guard.lock')).AddArgument([int]$mock.holdGuardMs)
      $mock.bgHandle=$bg.BeginInvoke();[Threading.Thread]::Sleep(60)
    }
  }
  function Unregister-ScheduledTask {
    param($TaskName,[switch]$Confirm,$ErrorAction)
    Require ($mock.tasks.ContainsKey($TaskName) -and -not $Confirm) 'WRONG_TASK_REMOVED'
    $mock.unregisterCount++
  }
  function Stop-Process {
    param($Id,[switch]$Force,$ErrorAction)
    # A kill is allowed only where a case declares it, and only for the current mock map.
    if(-not $mock.allowKill -or $null -eq $mock.mapProcess -or $mock.mapProcess.ProcessId -ne $Id){throw 'FORBIDDEN_PROCESS_KILL'}
    $mock.killedId=$Id;$mock.started=$false;$mock.mapProcess=$null
  }
  function Stop-ScheduledTask {throw 'FORBIDDEN_TASK_STOP'}
  function Get-FileHash {
    param($LiteralPath,$Algorithm='SHA256')
    $h=Microsoft.PowerShell.Utility\Get-FileHash -LiteralPath $LiteralPath -Algorithm $Algorithm
    if($mock.busyAtTrigger -and $LiteralPath -eq $mapExe -and $mock.signaled){$mock.afterVacant=$true}
    if($mock.replaceLocked -and $mock.signaled -and $LiteralPath -like '*.pending' -and -not $mock.lockInjected){
      $mock.swapLock=[IO.File]::Open($mapExe,'Open','Read','None');$mock.lockInjected=$true
    }
    return $h
  }
  # Execute a fixture copy of the exact launcher, dot-sourcing the real library.
  # Only config/state/log files are real; Start-Process itself is mocked.
  $fixtureLauncher=Join-Path $root 'ops\ro-stack\map-launcher.ps1'
  Copy-Item -LiteralPath $launcherEntry -Destination $fixtureLauncher
  foreach($lib in @(Get-ChildItem -LiteralPath (Join-Path $PSScriptRoot '..') -Filter '*.lib.ps1' -File)){if($lib.Name -ne 'map-console.lib.ps1'){Copy-Item -LiteralPath $lib.FullName -Destination (Join-Path $root ('ops\ro-stack\'+$lib.Name))}}
  [IO.File]::WriteAllText((Join-Path $root 'ops\ro-stack\stack.config.psd1'),'@{MapPort=5122;CharacterPort=6122;PersistentAgentEnabled=$true}')
  [IO.File]::WriteAllText((Join-Path $root 'ops\ro-stack\map-console.lib.ps1'),'# mock-only wrapper supplied by test scope')
  function Start-Process {throw 'FORBIDDEN_PROCESS_START'}
  function New-MapConsoleProcess {
    param($FilePath,$WorkingDirectory,$StandardOutput,$StandardError)
    Require ($mock.mode -eq 'launcher' -and $FilePath -eq $mapExe -and $WorkingDirectory -eq $native) 'DIRECT_OR_UNSAFE_PROCESS_START'
    $mock.started=$true
    $id=if($mock.pendingId){$mock.pendingId}else{9002}
    $mock.mapProcess=[pscustomobject]@{ProcessId=$id;Name='map-server.exe';ExecutablePath=$mapExe;SessionId=0;CreationDate=[datetime]::UtcNow}
    $head=((Get-MockReadyLog) -join "`n")+"`n"
    $content=$head+"Successfully logged on to Char Server`nServer is 'ready' and listening`n"
    if($mock.noConnected -or ($mock.candidateNotReady -and ([IO.File]::ReadAllText($mapExe) -eq 'new-fixture-exe'))){$content=$head+"Server is 'ready' and listening`n"}
    $errText=if($mock.errLine){"[Error]: Occurred in file 'db/re/item_db_etc.yml'`n"}else{''}
    [IO.File]::WriteAllText($StandardOutput,$content);[IO.File]::WriteAllText($StandardError,$errText)
    if($mock.concurrentState){$s=Get-Content -LiteralPath $statePath -Raw|ConvertFrom-Json;$s.startedAt=456;($s.processes|Where-Object name -eq 'char').id=8899;$s|ConvertTo-Json -Depth 5|Set-Content -LiteralPath $statePath -Encoding UTF8}
    $process=[pscustomobject]@{Id=$id;HasExited=$true;ExitCode=0}
    # The launcher refreshes the child before it calls OnValidated: state.json must still say itemdb_ok=false at that moment.
    $process|Add-Member ScriptMethod Refresh {if($null -eq $mock.itemdbOkAtFirstRefresh){$mapEntry=@((Get-Content -LiteralPath $statePath -Raw|ConvertFrom-Json).processes|Where-Object name -eq 'map');$mock.itemdbOkAtFirstRefresh=$(if($mapEntry.Count){[string]$mapEntry[0].itemdb_ok}else{'NO_ENTRY'})}}
    return $process
  }
  function Invoke-Entry {
    param([switch]$WithCandidate,[string]$Action='restart',[string]$DataManifest,[int]$ReadySeconds=1,[int]$GroupLockPid)
    $args=@{Action=$Action;ProductionRoot=$root;ReadyTimeoutSeconds=$ReadySeconds}
    if($GroupLockPid){$args.GroupLockPid=$GroupLockPid}
    if($WithCandidate){$args.CandidatePath=$candidate;$args.CandidateSha256=$candidateHash}
    if($DataManifest){$args.CandidateDataManifest=$DataManifest}
    & $entry @args
  }
  function Check-Cleanup {
    Require ($mock.unregisterCount -eq $mock.tasks.Count) 'TEMPORARY_TASK_NOT_REMOVED'
    foreach($t in $mock.tasks.Values){Require (-not (Test-Path -LiteralPath $t.result)) 'SIGNAL_RESULT_NOT_REMOVED'}
    $lock=[IO.File]::Open((Join-Path $runtime 'lifecycle.lock'),'Open','ReadWrite','None');$lock.Dispose()
    Require (@(Get-ChildItem -LiteralPath $native -Filter '*.pending').Count -eq 0) 'STAGED_EXE_LEAK'
  }
  function Last-Receipt {Get-ChildItem -LiteralPath $logs -Filter 'map-restart-*.json'|Sort-Object LastWriteTimeUtc -Descending|Select-Object -First 1|ForEach-Object {Get-Content -LiteralPath $_.FullName -Raw|ConvertFrom-Json}}
  Assert-Case 'entry-preflight-read-only' {Reset-Entry;$receipt=Invoke-Entry -Action preflight|ConvertFrom-Json;Require (-not $mock.registered -and -not $mock.startCount -and -not $receipt.ready) 'PREFLIGHT_MUTATED'}
  Assert-Case 'entry-preflight-missing-path-never-signals' {Reset-Entry;$mock.oldProcess.ExecutablePath=$null;Expect-Error 'MAP_IDENTITY_MISMATCH' {Invoke-Entry -Action preflight};Require (-not $mock.registered) 'INDETERMINATE_PID_SIGNALED'}
  Assert-Case 'entry-stale-state-pid-rejected' {Reset-Entry;$mock.stalePid=$true;Expect-Error 'MAP_IDENTITY_MISMATCH' {Invoke-Entry};Require (-not $mock.registered) 'STALE_PID_SIGNALED'}
  Assert-Case 'entry-requires-ignore-new' {Reset-Entry;$mock.policy='Parallel';Expect-Error 'MAP_TASK_REQUIRES_IGNORE_NEW' {Invoke-Entry};Require (-not $mock.registered) 'WRONG_POLICY_SIGNALED'}
  Assert-Case 'task-s4u-account-name-or-sid-accepted' {foreach($user in @('Administrator','HOST\Administrator','S-1-5-21-1-2-3-500')){Reset-Entry;$mock.principal.UserId=$user;Assert-MapTask -Task (Get-ScheduledTask 'GhostIslandRO-CanonicalMap') -LauncherPath $launcherPath -ExpectedContract V3}}
  Assert-Case 'task-existing-service-account-identities-accepted' {foreach($user in @('SYSTEM','NT AUTHORITY\SYSTEM','S-1-5-18','LOCAL SERVICE')){Reset-Entry;$mock.principal.UserId=$user;$mock.principal.LogonType='ServiceAccount';Assert-MapTask -Task (Get-ScheduledTask 'GhostIslandRO-CanonicalMap') -LauncherPath $launcherPath -ExpectedContract V3}}
  Assert-Case 'entry-administrator-s4u-restarts-with-unchanged-principal' {Reset-Entry;$principal=$mock.principal;$receipt=Invoke-Entry|ConvertFrom-Json;Require ($receipt.ready -and [object]::ReferenceEquals($principal,$mock.principal) -and $principal.UserId -eq 'Administrator' -and $principal.LogonType -eq 'S4U' -and $principal.RunLevel -eq 'Highest') 'S4U_PRINCIPAL_CHANGED';Check-Cleanup}
  Assert-Case 'entry-helper-preserves-existing-runlevel' {Reset-Entry;$mock.principal.RunLevel='Limited';$receipt=Invoke-Entry|ConvertFrom-Json;Require ($receipt.ready -and $mock.principal.RunLevel -eq 'Limited') 'HELPER_RUNLEVEL_CHANGED';Check-Cleanup}
  Assert-Case 'entry-interactive-principal-rejected-before-stop' {Reset-Entry;$mock.principal.LogonType='InteractiveToken';Expect-Error 'MAP_TASK_REQUIRES_NONINTERACTIVE_NO_PASSWORD' {Invoke-Entry};Require (-not $mock.registered -and $mock.startCount -eq 0) 'INVALID_PRINCIPAL_MUTATED';Check-Cleanup}
  Assert-Case 'entry-password-logon-rejected-before-stop' {Reset-Entry;$mock.principal.LogonType='Password';Expect-Error 'MAP_TASK_REQUIRES_NONINTERACTIVE_NO_PASSWORD' {Invoke-Entry};Require (-not $mock.registered -and $mock.startCount -eq 0) 'INVALID_PRINCIPAL_MUTATED';Check-Cleanup}
  Assert-Case 'entry-missing-principal-rejected-before-stop' {Reset-Entry;$mock.principal=$null;Expect-Error 'MAP_TASK_REQUIRES_NONINTERACTIVE_NO_PASSWORD' {Invoke-Entry};Require (-not $mock.registered -and $mock.startCount -eq 0) 'INVALID_PRINCIPAL_MUTATED';Check-Cleanup}
  Assert-Case 'entry-empty-user-rejected-before-stop' {Reset-Entry;$mock.principal.UserId='';Expect-Error 'MAP_TASK_REQUIRES_NONINTERACTIVE_NO_PASSWORD' {Invoke-Entry};Require (-not $mock.registered -and $mock.startCount -eq 0) 'INVALID_PRINCIPAL_MUTATED';Check-Cleanup}
  Assert-Case 'ignore-new-mock-drops-early-start' {Reset-Entry;Start-ScheduledTask 'GhostIslandRO-CanonicalMap';Require ($mock.ignoredStarts -eq 1 -and -not $mock.started) 'IGNORE_NEW_NOT_MODELED'}
  Assert-Case 'task-unquoted-exact-launcher-path-accepted' {Reset-Entry;$task=Get-ScheduledTask 'GhostIslandRO-CanonicalMap';$task.Actions[0].Arguments='-File '+$launcherPath;Assert-MapTask -Task $task -LauncherPath $launcherPath -ExpectedContract V3}
  Assert-Case 'task-wrong-launcher-path-rejected' {Reset-Entry;$task=Get-ScheduledTask 'GhostIslandRO-CanonicalMap';$task.Actions[0].Arguments='-File "wrong.ps1"';Expect-Error 'MAP_TASK_ACTION_MISMATCH' {Assert-MapTask -Task $task -LauncherPath $launcherPath -ExpectedContract V3}}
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
  foreach($case in @(@{name='null';path=$null},@{name='empty';path=''},@{name='whitespace';path='   '})){
    Assert-Case ('entry-exiting-path-'+$case.name+'-waits-for-exit') {
      Reset-Entry;$mock.oldPathAfterSignal=$case.path;$mock.oldExitMs=250
      $r=Invoke-Entry -WithCandidate|ConvertFrom-Json;Check-Cleanup
      Require ($r.ready -and $r.phases.old_exit.status -eq 'PASS' -and $r.recovery -eq 'NOT_NEEDED') 'EXITING_CIM_PATH_REJECTED'
    }
  }
  foreach($delta in @(-10000000,-1,1,10000000)){
    Assert-Case ('entry-exiting-unreadable-path-cim-jitter-'+$delta+'-waits-for-exit') {
      Reset-Entry;$mock.oldPathAfterSignal=$null;$mock.oldJitterTicks=$delta;$mock.oldExitMs=250
      $r=Invoke-Entry|ConvertFrom-Json;Check-Cleanup
      Require ($r.ready -and $r.phases.old_exit.status -eq 'PASS') 'EXITING_CIM_JITTER_REJECTED'
    }
  }
  Assert-Case 'entry-exiting-missing-creation-waits-for-exit' {
    Reset-Entry;$mock.missingOldCreationAfterSignal=$true;$mock.oldExitMs=250
    $r=Invoke-Entry|ConvertFrom-Json;Check-Cleanup
    Require ($r.ready -and $r.phases.old_exit.status -eq 'PASS') 'EXITING_CIM_CREATION_REJECTED'
  }
  foreach($mismatch in @('path','ticks','missing-path-new-generation','same-path-500ms')){
    Assert-Case ('entry-real-pid-reuse-'+$mismatch+'-rejected') {
      Reset-Entry;$mock.neverExit=$true
      if($mismatch -eq 'path'){$mock.oldPathAfterSignal='other.exe'}
      elseif($mismatch -eq 'same-path-500ms'){$mock.oldJitterTicks=[TimeSpan]::TicksPerMillisecond*500}
      else{$mock.oldJitterTicks=10000001;if($mismatch -eq 'missing-path-new-generation'){$mock.oldPathAfterSignal=$null}}
      Expect-Error 'MAP_DID_NOT_EXIT_GRACEFULLY' {Invoke-Entry -WithCandidate};Check-Cleanup
      Require ($mock.startCount -eq 0 -and [IO.File]::ReadAllText($mapExe) -eq 'old-fixture-exe' -and (Last-Receipt).recovery -eq 'FAILED') 'PID_REUSE_NOT_FAIL_CLOSED'
    }
  }
  foreach($variant in @('null-path','tick-jitter','missing-creation')){
    Assert-Case ('recovery-old-exit-'+$variant+'-waits-for-exit') {
      Reset-Entry;$mock.helperExit=7;$mock.oldExitMs=350
      if($variant -eq 'missing-creation'){$mock.missingOldCreationAfterSignal=$true}
      else{$mock.oldPathAfterSignal=$null;if($variant -eq 'tick-jitter'){$mock.oldJitterTicks=10000000}}
      Expect-Error 'GRACEFUL_HELPER_EXIT_FAILED:7' {Invoke-Entry};Check-Cleanup
      $r=Last-Receipt
      Require ($r.recovery -eq 'OLD_VERSION_READY' -and $r.phases.recovery_old_exit.status -eq 'PASS') ('RECOVERY_OLD_EXIT_FAILED:'+ $r.recovery_error)
    }
    if($variant -eq 'missing-creation'){continue}
    Assert-Case ('recovery-candidate-exit-'+$variant+'-waits-for-exit') {
      Reset-Entry;$mock.candidateNotReady=$true
      $mock.newPathAfterSignal=$null;if($variant -eq 'tick-jitter'){$mock.newJitterTicks=-10000000}
      Expect-Error 'MAP_READY_TIMEOUT' {Invoke-Entry -WithCandidate};Check-Cleanup
      $r=Last-Receipt
      Require ($r.recovery -eq 'OLD_VERSION_READY' -and $r.phases.recovery_exit.status -eq 'PASS' -and $mock.newExitRows -eq 0) ('RECOVERY_CANDIDATE_EXIT_FAILED:'+ $r.recovery_error)
    }
  }
  foreach($mismatch in @('path','ticks')){
    Assert-Case ('recovery-candidate-real-pid-reuse-'+$mismatch+'-rejected') {
      Reset-Entry;$mock.candidateNotReady=$true
      if($mismatch -eq 'path'){$mock.newPathAfterSignal='other.exe'}else{$mock.newJitterTicks=10000001}
      Expect-Error 'MAP_READY_TIMEOUT' {Invoke-Entry -WithCandidate};Check-Cleanup
      $r=Last-Receipt
      Require ($r.recovery -eq 'FAILED' -and $r.recovery_error -eq 'RECOVERY_MAP_PID_REUSED' -and $mock.startCount -eq 1) 'RECOVERY_PID_REUSE_NOT_REJECTED'
    }
  }
  Assert-Case 'entry-candidate-staged-before-stop-then-replaced' {Reset-Entry;$mock.expectCandidate=$true;$receipt=Invoke-Entry -WithCandidate|ConvertFrom-Json;Check-Cleanup;Require ($receipt.ready -and [IO.File]::ReadAllText($mapExe) -eq 'new-fixture-exe') 'CANDIDATE_NOT_REPLACED'}
  Assert-Case 'entry-candidate-bad-hash-no-stop' {Reset-Entry;$good=$candidateHash;$candidateHash='0'*64;try{Expect-Error 'CANDIDATE_HASH_MISMATCH' {Invoke-Entry -WithCandidate};Require (-not $mock.signaled) 'BAD_CANDIDATE_STOPPED_MAP'}finally{$candidateHash=$good}}
  Assert-Case 'entry-signal-start-failure-cleans-task' {Reset-Entry;$mock.signalStartFails=$true;Expect-Error 'FIXTURE_SIGNAL_START_FAILED' {Invoke-Entry};Check-Cleanup}
  Assert-Case 'entry-signal-timeout-cleans-task-no-kill' {Reset-Entry;$mock.noSignalReceipt=$true;Expect-Error 'GRACEFUL_SIGNAL_TIMEOUT' {Invoke-Entry};Check-Cleanup;Require ($mock.startCount -eq 0) 'RESTART_AFTER_SIGNAL_FAILURE'}
  Assert-Case 'entry-stop-timeout-no-kill-or-swap' {Reset-Entry;$mock.neverExit=$true;$mock.expectCandidate=$true;Expect-Error 'MAP_DID_NOT_EXIT_GRACEFULLY' {Invoke-Entry -WithCandidate};Check-Cleanup;Require ($mock.startCount -eq 0 -and [IO.File]::ReadAllText($mapExe) -eq 'old-fixture-exe') 'UNSAFE_STOP_TIMEOUT'}
  Assert-Case 'entry-pid-reuse-before-stop-completes' {Reset-Entry;$mock.neverExit=$true;$mock.pidReused=$true;Expect-Error 'MAP_DID_NOT_EXIT_GRACEFULLY' {Invoke-Entry};Check-Cleanup;Require ($mock.startCount -eq 0 -and (Last-Receipt).recovery_error -eq 'RECOVERY_MAP_PID_REUSED') 'PID_REUSE_NOT_FAIL_CLOSED'}
  Assert-Case 'entry-old-item-total-missing-no-stop' {Reset-Entry;[IO.File]::WriteAllText((Join-Path $logs 'old.log'),"Server is 'ready' and listening");Expect-Error 'OLD_MAP_ITEM_TOTAL_UNAVAILABLE' {Invoke-Entry};Require (-not $mock.signaled -and $mock.startCount -eq 0) 'MISSING_ITEM_TOTAL_STOPPED_MAP';Check-Cleanup}
  Assert-Case 'entry-old-and-new-item-total-differ-is-informational-in-v3 (A/A2/C judge the new map, not equality)' {
    Reset-Entry;[IO.File]::WriteAllText((Join-Path $logs 'old.log'),"[Status]: Done reading '100' entries in 'db/re/item_db_usable.yml'`nSuccessfully logged on to Char Server`nServer is 'ready' and listening`n")
    $r=Invoke-Entry -WithCandidate|ConvertFrom-Json;Check-Cleanup
    Require ($r.ready -and $r.old_item_total -eq 100 -and $r.new_item_total -eq $items3Total -and $r.recovery -eq 'NOT_NEEDED') ('V3 must not fail on a changed total: '+$r.error)
  }
  Assert-Case 'entry-port-release-timeout-no-launch' {Reset-Entry;$mock.portStuck=$true;Expect-Error 'MAP_PORT_NOT_RELEASED' {Invoke-Entry};Check-Cleanup;Require ($mock.startCount -eq 0) 'START_WITH_BUSY_PORT'}
  Assert-Case 'entry-old-launcher-stuck-no-ignore-new-start' {Reset-Entry;$mock.taskStuck=$true;Expect-Error 'MAP_TASK_READY_TIMEOUT' {Invoke-Entry};Check-Cleanup;Require ($mock.startCount -eq 0) 'START_WHILE_RUNNING'}
  Assert-Case 'entry-stale-state-after-start-no-false-ready' {Reset-Entry;$mock.staleState=$true;Expect-Error 'MAP_START_TIMEOUT' {Invoke-Entry};Check-Cleanup}
  Assert-Case 'entry-new-pid-old-generation-rejected' {Reset-Entry;$mock.oldGeneration=$true;Expect-Error 'REPLACEMENT_MAP_IDENTITY_MISMATCH' {Invoke-Entry};Check-Cleanup}
  Assert-Case 'entry-old-log-with-new-pid-rejected' {Reset-Entry;$mock.staleLog=$true;Expect-Error 'REPLACEMENT_MAP_LOG_NOT_NEW' {Invoke-Entry};Check-Cleanup}
  Assert-Case 'entry-ready-log-wrong-port-owner-timeout-no-kill' {Reset-Entry;$mock.wrongOwner=$true;Expect-Error 'MAP_READY_TIMEOUT' {Invoke-Entry};Check-Cleanup}
  Assert-Case 'entry-listener-without-char-connection-timeout' {Reset-Entry;$mock.noConnected=$true;Expect-Error 'MAP_READY_TIMEOUT' {Invoke-Entry};Check-Cleanup}
  Assert-Case 'entry-success-log-disconnected-char-timeout' {Reset-Entry;$mock.charDisconnected=$true;Expect-Error 'MAP_READY_TIMEOUT' {Invoke-Entry};Check-Cleanup;Require (-not (Last-Receipt).ready) 'ENTRY_FALSE_READY'}
  Assert-Case 'launcher-old-contract-rejected-before-stop' {
    Reset-Entry;$accepted=[IO.File]::ReadAllText($launcherPath)
    try{[IO.File]::WriteAllText($launcherPath,'# old supervisor');Expect-Error 'MAP_LAUNCHER_VERSION_MISMATCH' {Invoke-Entry};Require (-not $mock.signaled) 'OLD_LAUNCHER_SIGNALED'}finally{[IO.File]::WriteAllText($launcherPath,$accepted)}
  }
  Assert-Case 'console-probe-failure-before-downtime' {
    Reset-Entry;$mock.probeFails=$true;Expect-Error 'GRACEFUL_SIGNAL_FAILED:GRACEFUL_SIGNAL_ATTACH_FAILED:5' {Invoke-Entry};Check-Cleanup
    Require (-not $mock.signaled -and -not $mock.startCount) 'FAILED_PROBE_STOPPED_MAP'
  }
  Assert-Case 'helper-nonzero-exit-detected-early-and-recovers-old' {
    Reset-Entry;$mock.helperExit=7;$timer=[Diagnostics.Stopwatch]::StartNew()
    Expect-Error 'GRACEFUL_HELPER_EXIT_FAILED:7' {Invoke-Entry};Check-Cleanup
    $r=Last-Receipt;Require ($r.phases.signal.elapsed_seconds -lt 0.9) 'HELPER_FAILURE_WAITED_FULL_BUDGET'
    Require ($r.recovery -eq 'OLD_VERSION_READY') ('HELPER_OLD_RECOVERY_FAILED:'+ $r.recovery_error)
  }
  Assert-Case 'new-start-throws-automatic-old-version-recovery' {
    Reset-Entry;$mock.firstStartFails=$true;Expect-Error 'FIXTURE_NEW_START_FAILED' {Invoke-Entry -WithCandidate};Check-Cleanup
    $r=Last-Receipt
    Require ($r.recovery_ready -and $r.recovery -eq 'OLD_VERSION_READY' -and [IO.File]::ReadAllText($mapExe) -eq 'old-fixture-exe' -and [IO.File]::ReadAllText($r.backup_path) -eq 'old-fixture-exe' -and [IO.File]::ReadAllText($r.failed_candidate_path) -eq 'new-fixture-exe') 'START_FAILURE_NOT_RESTORED'
  }
  Assert-Case 'candidate-ready-timeout-graceful-stop-restore-and-old-ready' {
    Reset-Entry;$mock.candidateNotReady=$true;Expect-Error 'MAP_READY_TIMEOUT' {Invoke-Entry -WithCandidate};Check-Cleanup
    $r=Last-Receipt;Require ($r.recovery_ready -and $r.recovery -eq 'OLD_VERSION_READY' -and $mock.startCount -eq 2 -and [IO.File]::ReadAllText($mapExe) -eq 'old-fixture-exe' -and $r.phases.ready.elapsed_seconds -ge 1 -and $r.phases.recovery_ready.status -eq 'PASS') 'READY_TIMEOUT_NOT_RECOVERED'
  }
  Assert-Case 'late-stage-hash-tamper-rejected-and-original-restarted' {
    Reset-Entry;$mock.tamperStage=$true;Expect-Error 'STAGED_CANDIDATE_HASH_MISMATCH' {Invoke-Entry -WithCandidate};Check-Cleanup
    $r=Last-Receipt;Require ($r.recovery_ready -and -not $r.backup_path -and [IO.File]::ReadAllText($mapExe) -eq 'old-fixture-exe') 'TAMPER_NOT_RECOVERED'
  }
  Assert-Case 'replace-io-failure-original-restarted' {
    Reset-Entry;$mock.replaceLocked=$true;$failed=$false
    try{Invoke-Entry -WithCandidate|Out-Null}catch{$failed=$true}
    Check-Cleanup;$r=Last-Receipt
    Require ($failed -and $r.phases.replace.status -eq 'FAIL' -and $r.recovery_ready -and [IO.File]::ReadAllText($mapExe) -eq 'old-fixture-exe') 'REPLACE_FAILURE_NOT_RECOVERED'
  }
  Assert-Case 'task-phase-overrun-recorded-and-original-restarted' {
    Reset-Entry;$mock.taskDelay=$true;Expect-Error 'MAP_TASK_READY_TIMEOUT' {Invoke-Entry -WithCandidate};Check-Cleanup
    $r=Last-Receipt;Require ($r.recovery_ready -and $r.budget_exceeded -and $r.phases.task_ready.elapsed_seconds -ge 1 -and $r.milestones.old_exit) 'PHASE_TIMEOUT_NOT_RECOVERED'
  }
  Assert-Case 'healthy-total-overrun-ready-is-distinct-from-failure' {
    Reset-Entry;$mock.oldExitMs=600;$mock.launcherExitMs=600;$mock.newReadyMs=600
    $r=Invoke-Entry|ConvertFrom-Json;Check-Cleanup
    Require ($r.ready -and $r.budget_exceeded -and $r.recovery -eq 'NOT_NEEDED' -and $r.stop_request_to_ready_seconds -gt 1 -and $r.offline_interval_complete -and $r.phases.old_exit.status -eq 'PASS' -and $r.phases.ready.status -eq 'PASS') 'TOTAL_BUDGET_CONFUSED_WITH_HEALTH'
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
  Assert-Case 'actual-launcher-disconnected-char-never-ready-or-kill' {
    Reset-Entry;$mock.mode='launcher';$mock.charDisconnected=$true
    $telemetry=Join-Path $logs 'map-launch-telemetry.log'
    $before=[IO.File]::ReadAllText($telemetry).Length
    $output=& $fixtureLauncher -ReadyTimeoutMilliseconds 60 -WarningAction SilentlyContinue
    Require (($output -join '') -notlike '*MAP_READY*' -and [IO.File]::ReadAllText($telemetry).Substring($before) -notmatch ' MAP_READY pid=') 'LAUNCHER_FALSE_CHAR_READY'
  }
  Assert-Case 'actual-launcher-rereads-concurrent-sibling-update' {
    Reset-Entry;$mock.mode='launcher';$mock.concurrentState=$true
    & $fixtureLauncher -ReadyTimeoutMilliseconds 1000|Out-Null
    $s=Get-Content -LiteralPath $statePath -Raw|ConvertFrom-Json
    Require ($s.startedAt -eq 456 -and ($s.processes|Where-Object name -eq 'char').id -eq 8899) 'CONCURRENT_STATE_OVERWRITTEN'
  }
  Assert-Case 'actual-launcher-existing-process-no-kill-or-sleep-loop' {
    Reset-Entry;$mock.mode='launcher';$mock.started=$true
    $mock.mapProcess=[pscustomobject]@{ProcessId=9001;Name='map-server.exe';ExecutablePath=$mapExe}
    Expect-Error 'MAP_ALREADY_RUNNING_OR_PORT_BUSY' {& $fixtureLauncher -ReadyTimeoutMilliseconds 60}
  }
  # .bak retention: only the newest 2 `map-server.exe.<32hex>.bak` stay; other files and failed runs are untouched.
  function Get-Baks {@(Get-ChildItem -LiteralPath $native -File|Where-Object {$_.Name -match '^map-server\.exe\.[0-9a-f]{32}\.bak$'}|Sort-Object LastWriteTimeUtc -Descending)}
  function Seed-Baks([int]$Count){
    Get-Baks|Remove-Item
    1..$Count|ForEach-Object {
      $p=$mapExe+'.'+[guid]::NewGuid().ToString('N')+'.bak'
      [IO.File]::WriteAllText($p,"seed-$_");[IO.File]::SetLastWriteTimeUtc($p,[datetime]::UtcNow.AddHours(-10+$_))
    }
  }
  Assert-Case 'bak-retention-lib-keeps-newest-two-and-ignores-other-files' {
    Reset-Entry;Seed-Baks 5
    $unrelated=@(($mapExe+'.'+[guid]::NewGuid().ToString('N')+'.failed'),(Join-Path $native ('other.exe.'+[guid]::NewGuid().ToString('N')+'.bak')))
    $unrelated|ForEach-Object {[IO.File]::WriteAllText($_,'keep-me')}
    $newest=(Get-Baks|Select-Object -First 2).Name
    $removed=@(Remove-OldMapBackups -ExePath $mapExe -Keep 2)
    Require ($removed.Count -eq 3 -and (@(Get-Baks).Name -join ',') -eq ($newest -join ',')) 'BAK_NOT_TRIMMED_TO_NEWEST_TWO'
    $unrelated|ForEach-Object {Require (Test-Path -LiteralPath $_) 'UNRELATED_FILE_REMOVED'}
    $unrelated|Remove-Item
  }
  Assert-Case 'bak-retention-lib-never-removes-current' {
    Reset-Entry;Seed-Baks 4
    $oldest=(Get-Baks|Select-Object -Last 1).FullName
    Remove-OldMapBackups -ExePath $mapExe -Keep 2 -Current $oldest|Out-Null
    Require ((Test-Path -LiteralPath $oldest) -and @(Get-Baks).Count -eq 3) 'CURRENT_BAK_REMOVED'
  }
  Assert-Case 'entry-restart-trims-bak-to-two-and-keeps-this-restarts-backup' {
    Reset-Entry;Seed-Baks 4;[IO.File]::SetLastWriteTimeUtc($mapExe,[datetime]::UtcNow.AddDays(-30))   # old build time: retention must order by retirement time
    $receipt=Invoke-Entry -WithCandidate|ConvertFrom-Json;Check-Cleanup
    Require ($receipt.ready -and $receipt.backup_path -and (Test-Path -LiteralPath $receipt.backup_path)) 'THIS_RESTART_BACKUP_LOST'
    Require (@(Get-Baks).Count -eq 2 -and (Get-Baks|Select-Object -First 1).FullName -eq $receipt.backup_path) 'BAK_NOT_TRIMMED_BY_ENTRY'
    Require ([IO.File]::ReadAllText($receipt.backup_path) -eq 'old-fixture-exe') 'BAK_CONTENT_NOT_PREVIOUS_EXE'
  }
  Assert-Case 'entry-failed-restart-does-not-trim-bak' {
    Reset-Entry;Seed-Baks 4;$mock.candidateNotReady=$true
    Expect-Error 'MAP_READY_TIMEOUT' {Invoke-Entry -WithCandidate};Check-Cleanup
    Require (@(Get-Baks).Count -ge 4) 'FAILED_RESTART_TRIMMED_BAKS'
  }
  . (Join-Path $PSScriptRoot 'restart-map-v3-cases.lib.ps1')
  . (Join-Path $PSScriptRoot 'restart-map-start-cases.lib.ps1')
  . (Join-Path $PSScriptRoot 'restart-map-writetarget-cases.lib.ps1')
  $result=[ordered]@{result='PASS';layer='DEPLOYMENT';tests=$results.Count;cases=@($results);measurements=@($measurements);runtime='MOCK_ONLY';production_touched=$false;os_tasks_created=0;real_processes_started=0;real_ports_opened=0}
  $json=$result|ConvertTo-Json -Depth 5
  if($EvidencePath){[IO.File]::WriteAllText([IO.Path]::GetFullPath($EvidencePath),$json,[Text.UTF8Encoding]::new($false))}
  $json
}catch{
  [pscustomobject]@{result='FAIL';layer=$mock.failedLayer;tests=$results.Count;error=$_.Exception.Message;runtime='MOCK_ONLY'}|ConvertTo-Json
  throw
}finally{
  Remove-GuardFixtureRoot $root
}
