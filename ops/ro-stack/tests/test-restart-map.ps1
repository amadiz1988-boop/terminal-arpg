[CmdletBinding()]
param()
$ErrorActionPreference='Stop'
. (Join-Path $PSScriptRoot '..\restart-map.lib.ps1')
$root=Join-Path ([IO.Path]::GetTempPath()) ('g217-'+[guid]::NewGuid().ToString('N'))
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
  return $mock.mapProcess
}
function Get-NetTCPConnection {
  param($State,$LocalPort,$ErrorAction)
  Require ($State -eq 'Listen' -and $LocalPort -eq 5122) 'WRONG_LISTENER_QUERY'
  if($mock.portOwner){[pscustomobject]@{OwningProcess=$mock.portOwner}}
}
function Reset-Scenario {
  $mock.mapProcess=[pscustomobject]@{ProcessId=9002;Name='map-server.exe';ExecutablePath='fixture-map.exe'}
  $mock.gone=$false;$mock.vanishAfterProbe=$false;$mock.probeCalls=0
  $mock.portOwner=9002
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

  # Run the actual entry with fake disk state and mocked commands, including a
  # nonzero signal-helper exit. Only the fixture's filesystem is accessible.
  $entry=Join-Path $PSScriptRoot '..\restart-map.ps1'
  $mock.entryRoot=[IO.Path]::GetFullPath((Split-Path $entry))
  $mock.fullEntry=$true;$mock.signaled=$false
  $mock.oldProcess=[pscustomobject]@{ProcessId=9001;ExecutablePath='fixture-map.exe'}
  function Join-Path {
    param($Path,$ChildPath)
    if($Path -eq 'C:\Users\Administrator\ghost-island-production\ro-stack'){$Path=$root}
    if($Path -eq $mock.entryRoot -and $ChildPath -notlike '*.lib.ps1'){$Path=$root}
    Microsoft.PowerShell.Management\Join-Path $Path $ChildPath
  }
  function Get-Process {param($Id,$ErrorAction);return}
  function Start-Process {
    param($FilePath,$ArgumentList,$WorkingDirectory,$WindowStyle,$RedirectStandardOutput,$RedirectStandardError,[switch]$PassThru)
    Require ($WindowStyle -eq 'Hidden') 'VISIBLE_PROCESS_REQUESTED'
    [IO.File]::WriteAllText($RedirectStandardError,'')
    if($FilePath -eq 'fixture-map.exe'){
      [IO.File]::WriteAllText($RedirectStandardOutput,$ready)
      return [pscustomobject]@{Id=9002;ExitCode=123}
    }
    Require ($FilePath -like '*\powershell.exe') 'UNEXPECTED_PROCESS_REQUESTED'
    $mock.signaled=$true
    [IO.File]::WriteAllText($RedirectStandardOutput,'GRACEFUL_SIGNAL_SENT')
    $helper=[pscustomobject]@{ExitCode=$mock.helperExit}
    $helper|Add-Member ScriptMethod WaitForExit {param($Milliseconds);return $true}
    $helper|Add-Member ScriptMethod Refresh {}
    return $helper
  }
  $runtime=Join-Path $root '.local\ro-stack'
  [IO.Directory]::CreateDirectory((Join-Path $runtime 'logs'))|Out-Null
  [IO.Directory]::CreateDirectory((Join-Path $root 'ops\ro-stack'))|Out-Null
  $statePath=Join-Path $runtime 'state.json'
  [IO.File]::WriteAllText($statePath,'{"processes":[{"name":"map","id":9001,"path":"fixture-map.exe","stdout":"old","stderr":"old"}]}')
  [IO.File]::WriteAllText((Join-Path $root 'ops\ro-stack\stack.config.psd1'),'@{MapPort=5122}')
  [IO.File]::WriteAllText((Join-Path $root 'ops\ro-stack\graceful-console-signal.ps1'),'# fixture')
  [IO.File]::WriteAllLines((Join-Path $root 'ops\ro-stack\ro-stack.ps1'),@('      if ($server.name -eq ''map'') {','        $fixtureEnvironment=$true','      }'))
  Assert-Case 'actual-entry-nonzero-helper-exit-ready' {
    $mock.helperExit=-1073741510
    & $entry -Action restart -EvidenceName 'mock-restart' -ReadyTimeoutSeconds 1 | Out-Null
    $receipt=Get-Content -LiteralPath (Join-Path $root 'mock-restart.json') -Raw|ConvertFrom-Json
    Require ($receipt.ready -and $receipt.new_map_pid -eq 9002 -and $receipt.signal_helper_exit_code -eq -1073741510 -and $receipt.listening -and $receipt.char_connected) 'BAD_RESTART_RECEIPT'
    $state=Get-Content -LiteralPath $statePath -Raw|ConvertFrom-Json
    Require ($state.processes[0].id -eq 9002 -and $state.processes[0].stdout -ne 'old') 'BAD_TRACKED_REPLACEMENT'
  }
  Assert-Case 'actual-entry-zero-exit-without-listener-timeout' {
    $mock.signaled=$false;$mock.helperExit=0;$mock.portOwner=0
    [IO.File]::WriteAllText($statePath,'{"processes":[{"name":"map","id":9001,"path":"fixture-map.exe","stdout":"old","stderr":"old"}]}')
    Expect-Error 'MAP_READY_TIMEOUT' {& $entry -Action restart -EvidenceName 'mock-timeout' -ReadyTimeoutSeconds 1 | Out-Null}
    Require (-not (Test-Path -LiteralPath (Join-Path $root 'mock-timeout.json'))) 'FALSE_READY_RECEIPT'
    # The finally block must release the lifecycle lock even on timeout.
    $lock=[IO.File]::Open((Join-Path $runtime 'lifecycle.lock'),'Open','ReadWrite','None')
    $lock.Dispose()
  }
  [pscustomobject]@{result='PASS';layer='DEPLOYMENT';tests=$results.Count;cases=@($results);runtime='MOCK_ONLY';production_touched=$false}|ConvertTo-Json -Depth 4
}catch{
  [pscustomobject]@{result='FAIL';layer=$mock.failedLayer;tests=$results.Count;error=$_.Exception.Message;runtime='MOCK_ONLY'}|ConvertTo-Json
  throw
}finally{
  # Only this run's GUID fixture, beneath the resolved Temp directory.
  $resolved=[IO.Path]::GetFullPath($root)
  $tempPrefix=[IO.Path]::GetFullPath([IO.Path]::GetTempPath()).TrimEnd('\')+'\'
  if($resolved.StartsWith($tempPrefix,[StringComparison]::OrdinalIgnoreCase) -and (Split-Path $resolved -Leaf) -like 'g217-*'){
    Remove-Item -LiteralPath $resolved -Recurse -Force
  }else{throw "FIXTURE_CLEANUP_BOUNDARY: $resolved"}
}
