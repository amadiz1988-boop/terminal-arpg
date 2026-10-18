# E9 (control ruling 2026-10-19): `restart-map.ps1 -Action start-map` - the map start that restart-group.ps1 delegates to.
# Dot-sourced by test-restart-map.ps1 after the V3 cases, so it shares their mocks (mock scheduler, real fixture launcher, real libraries).
  function Vacate-Map {
    # The map was stopped (by restart-group or by hand): no live process, port free, canonical task Ready.
    $mock.signaled=$true;$mock.signalWatch.Start();$mock.oldExitMs=0;$mock.launcherExitMs=0
  }
  $script:groupLock=$null
  function Hold-GroupLock {
    # The restart-group worker holds lifecycle.lock by handle for its whole run; the test plays that part.
    $script:groupLock=[IO.File]::Open((Join-Path $runtime 'lifecycle.lock'),'OpenOrCreate','ReadWrite','None')
  }
  function Release-GroupLock {if($script:groupLock){$script:groupLock.Dispose();$script:groupLock=$null}}
  function Set-GroupParent([string]$Script='restart-group.ps1',[string]$Name='powershell.exe') {
    $mock.parentPid=4242
    $mock.groupProcess=[pscustomobject]@{ProcessId=4242;Name=$Name;CreationDate=[datetime]::UtcNow.AddMinutes(-4);CommandLine=('powershell.exe -NoProfile -File "'+(Join-Path $root ('ops\ro-stack\'+$Script))+'" -Action restart -Worker')}
  }
  function Assert-NothingLaunched([string]$What) {
    Require ($mock.startCount -eq 0 -and -not $mock.started -and -not $mock.registered) ($What+': a map was launched or a signal task was created')
    Require (@(Get-ChildItem -LiteralPath $runtime -Filter 'map-launch-ticket.json' -File).Count -eq 0) ($What+': a launch ticket was issued')
  }
  Assert-Case 'e9-start-map-standalone-signs-a-ticket-and-reaches-ready' {
    Reset-Entry;Vacate-Map
    $r=Invoke-Entry -Action start-map|ConvertFrom-Json;Check-Cleanup
    Require ($r.ready -and $r.action -ceq 'start-map' -and $r.new_map_pid -eq 9002 -and $r.ticket_id) ('start-map receipt: '+($r|ConvertTo-Json -Compress -Depth 3))
    Require ($mock.startCount -eq 1) 'the canonical task was not triggered exactly once'
    Require (Test-MapLaunchTicketUsed -Runtime $runtime -TicketId $r.ticket_id) 'the launcher did not consume this run ticket'
    $ll=Get-Content -LiteralPath (Join-Path $runtime 'itemdb-lastlaunch.json') -Raw|ConvertFrom-Json
    Require ($ll.ticket_id -ceq $r.ticket_id -and $ll.verdict -ceq 'PASS') 'lastlaunch is not this start'
    Require ($r.phases.start.status -ceq 'PASS' -and $r.phases.ready.status -ceq 'PASS' -and ($r.phases.PSObject.Properties.Name -notcontains 'signal') -and -not $mock.registered) 'start-map ran a stop phase'
    Require ($r.receipt_path -and (Test-Path -LiteralPath $r.receipt_path)) 'no receipt'
  }
  Assert-Case 'e9-start-map-under-the-group-lock-takes-no-lock-and-the-launcher-accepts-its-ticket' {
    Reset-Entry;Vacate-Map;Hold-GroupLock;Set-GroupParent
    try{
      $r=Invoke-Entry -Action start-map -GroupLockPid 4242|ConvertFrom-Json
      Require ($r.ready -and $r.new_map_pid -eq 9002 -and $r.group_lock_pid -eq 4242) ('group-mode receipt: '+($r|ConvertTo-Json -Compress -Depth 3))
      Require (Test-MapLaunchTicketUsed -Runtime $runtime -TicketId $r.ticket_id) 'launcher refused the ticket while the group holds the lock'
      $stillHeld=$false;try{[IO.File]::Open((Join-Path $runtime 'lifecycle.lock'),'Open','ReadWrite','None').Dispose()}catch{$stillHeld=$true}
      Require $stillHeld 'the group lock was released or replaced by start-map'
      Require ($r.receipt_path -and (Test-Path -LiteralPath $r.receipt_path)) 'group-mode start-map wrote no receipt'
    }finally{Release-GroupLock}
    Check-Cleanup
  }
  Assert-Case 'e9-group-mode-refuses-an-unheld-lock-or-a-parent-that-is-not-restart-group' {
    # (a) nobody holds the lock
    Reset-Entry;Vacate-Map;Set-GroupParent
    Expect-Error 'START_MAP_GROUP_LOCK_NOT_HELD' {Invoke-Entry -Action start-map -GroupLockPid 4242};Assert-NothingLaunched 'lock not held'
    # (b) held, but the claimed pid is not our parent
    Reset-Entry;Vacate-Map;Hold-GroupLock;Set-GroupParent;$mock.parentPid=4243
    try{Expect-Error 'START_MAP_GROUP_PARENT_MISMATCH' {Invoke-Entry -Action start-map -GroupLockPid 4242};Assert-NothingLaunched 'wrong parent'}finally{Release-GroupLock}
    # (c) held, our parent, but the parent is not restart-group.ps1 of this root (e.g. restart-map.ps1 itself or a stranger)
    foreach($script in @('restart-map.ps1','map-launcher.ps1')){
      Reset-Entry;Vacate-Map;Hold-GroupLock;Set-GroupParent $script
      try{Expect-Error 'START_MAP_GROUP_PARENT_MISMATCH' {Invoke-Entry -Action start-map -GroupLockPid 4242};Assert-NothingLaunched ('parent '+$script)}finally{Release-GroupLock}
    }
    # (d) held, our parent, but not a PowerShell host
    Reset-Entry;Vacate-Map;Hold-GroupLock;Set-GroupParent 'restart-group.ps1' 'cmd.exe'
    try{Expect-Error 'START_MAP_GROUP_PARENT_MISMATCH' {Invoke-Entry -Action start-map -GroupLockPid 4242};Assert-NothingLaunched 'parent is cmd'}finally{Release-GroupLock}
    # (e) restart-group.ps1 of ANOTHER root
    Reset-Entry;Vacate-Map;Hold-GroupLock;Set-GroupParent
    $mock.groupProcess.CommandLine='powershell.exe -NoProfile -File "C:\elsewhere\ops\ro-stack\restart-group.ps1" -Action restart -Worker'
    try{Expect-Error 'START_MAP_GROUP_PARENT_MISMATCH' {Invoke-Entry -Action start-map -GroupLockPid 4242};Assert-NothingLaunched 'parent from another root'}finally{Release-GroupLock}
    # (f) the lock path cannot be opened for a reason other than sharing (a directory in its place): not "held", not "free" - unreadable
    Reset-Entry;Vacate-Map;Set-GroupParent
    $lockPath=Join-Path $runtime 'lifecycle.lock'
    if(Test-Path -LiteralPath $lockPath){[IO.File]::Delete($lockPath)}
    [IO.Directory]::CreateDirectory($lockPath)|Out-Null
    try{Expect-Error 'START_MAP_GROUP_LOCK_UNREADABLE' {Invoke-Entry -Action start-map -GroupLockPid 4242};Assert-NothingLaunched 'unreadable lock'}
    finally{[IO.Directory]::Delete($lockPath);[IO.File]::WriteAllText($lockPath,'')}
  }
  Assert-Case 'e9-group-mode-failure-still-writes-the-receipt-with-the-code-and-leaves-no-map' {
    # restart-group reads the child's error code from this receipt (the child exits non-zero and prints nothing on stdout)
    Reset-Entry;Vacate-Map;Hold-GroupLock;Set-GroupParent;$mock.errLine=$true
    try{
      $msg=$null;try{Invoke-Entry -Action start-map -GroupLockPid 4242|Out-Null}catch{$msg=$_.Exception.Message}
      Require ($msg -like 'MAP_ITEMDB_LOAD_ERRORS*') ('wrong failure: '+$msg)
      $r=Last-Receipt
      Require ($r.action -ceq 'start-map' -and $r.group_lock_pid -eq 4242 -and -not $r.ready -and $r.error -like 'MAP_ITEMDB_LOAD_ERRORS*') ('receipt: '+($r|ConvertTo-Json -Compress -Depth 3))
      Require (-not $mock.started -and $mock.refusedLaunches -eq 1) 'a refused map is still running'
      $stillHeld=$false;try{[IO.File]::Open((Join-Path $runtime 'lifecycle.lock'),'Open','ReadWrite','None').Dispose()}catch{$stillHeld=$true}
      Require $stillHeld 'the group lock was released by a failing start-map'
    }finally{Release-GroupLock}
    Check-Cleanup
  }
  Assert-Case 'e9-standalone-start-map-needs-the-lifecycle-lock' {
    Reset-Entry;Vacate-Map;Hold-GroupLock
    try{Expect-Error 'LIFECYCLE_BUSY:handle' {Invoke-Entry -Action start-map};Assert-NothingLaunched 'busy lifecycle'}finally{Release-GroupLock}
  }
  Assert-Case 'e9-start-map-refuses-a-running-map-a-busy-port-and-candidate-arguments-before-any-ticket' {
    Reset-Entry   # the old map is alive
    Expect-Error 'MAP_ALREADY_RUNNING' {Invoke-Entry -Action start-map};Assert-NothingLaunched 'map running'
    Reset-Entry;Vacate-Map;$mock.portStuck=$true
    Expect-Error 'MAP_PORT_NOT_RELEASED' {Invoke-Entry -Action start-map};Assert-NothingLaunched 'port busy'
    Reset-Entry;Vacate-Map
    Expect-Error 'START_MAP_NO_CANDIDATE' {Invoke-Entry -Action start-map -WithCandidate};Assert-NothingLaunched 'candidate exe'
    Reset-Entry;Vacate-Map;$manifest=Candidate-Manifest 2
    Expect-Error 'START_MAP_NO_CANDIDATE' {Invoke-Entry -Action start-map -DataManifest $manifest};Assert-NothingLaunched 'candidate data'
  }
  Assert-Case 'e9-start-map-runs-the-item-db-preflight-and-the-v3-launcher-contract-first' {
    Reset-Entry;Vacate-Map;[IO.File]::Delete((Join-Path $runtime 'itemdb-registered.json'))
    Expect-Error 'ITEMDB_NOT_REGISTERED' {Invoke-Entry -Action start-map};Assert-NothingLaunched 'unregistered'
    Reset-Entry;Vacate-Map;Add-ContentFixture
    $msg=$null;try{Invoke-Entry -Action start-map|Out-Null}catch{$msg=$_.Exception.Message}
    Require ($msg -and $msg.StartsWith('ITEMDB_CHAIN_UNREGISTERED')) ('unregistered change: '+$msg);Assert-NothingLaunched 'unregistered change'
    Reset-Entry;Vacate-Map;$text=[IO.File]::ReadAllText($launcherPath)
    try{[IO.File]::WriteAllText($launcherPath,($text -replace 'G8L231_SINGLE_CHILD_CONSOLE_V3','G8L231_SINGLE_CHILD_CONSOLE_V2'))
      Expect-Error 'MAP_LAUNCHER_VERSION_MISMATCH' {Invoke-Entry -Action start-map};Assert-NothingLaunched 'v2 launcher'}finally{[IO.File]::WriteAllText($launcherPath,$text)}
    Reset-Entry;Vacate-Map;[IO.File]::Delete((Join-Path $runtime 'itemdb-guard-policy.json'))
    Expect-Error 'RESTART_MAP_SLOT_UNPROTECTED' {Invoke-Entry -Action start-map};Assert-NothingLaunched 'no policy'
  }
  Assert-Case 'e9-start-map-surfaces-a-launcher-refusal-and-leaves-no-map-running' {
    Reset-Entry;Vacate-Map;$mock.errLine=$true
    $msg=$null;try{Invoke-Entry -Action start-map|Out-Null}catch{$msg=$_.Exception.Message}
    Check-Cleanup
    Require ($msg -like 'MAP_ITEMDB_LOAD_ERRORS*') ('the launcher refusal was not reported: '+$msg)
    Require ($mock.refusedLaunches -eq 1 -and -not $mock.started) 'a map that the launcher refused is still running'
    $r=Last-Receipt;Require (-not $r.ready -and $r.error -like 'MAP_ITEMDB_LOAD_ERRORS*') 'receipt does not carry the refusal'
  }
  Assert-Case 'e9-start-map-a-map-whose-ticket-was-not-used-is-not-ours-and-is-killed' {
    Reset-Entry;Vacate-Map;$mock.emulateLauncher=$true;$mock.allowKill=$true;$mock.ticketNotConsumed=$true
    $msg=$null;try{Invoke-Entry -Action start-map|Out-Null}catch{$msg=$_.Exception.Message}
    Check-Cleanup
    Require ($msg -like 'MAP_LAUNCH_TICKET_NOT_USED*') ('wrong failure: '+$msg)
    $r=Last-Receipt;Require ($mock.killedId -eq 9002 -and $r.forced_termination -eq $true -and $r.recovery -ceq 'UNQUALIFIED_MAP_KILLED') ('a map without a consumed ticket stayed up: '+$r.recovery)
  }
  Assert-Case 'e9-start-map-judges-the-new-map-itself-and-kills-one-that-never-passed' {
    # Launcher bypassed (emulated): only start-map's own verdict and its kill rule are exercised.
    Reset-Entry;Vacate-Map;$mock.emulateLauncher=$true;$mock.allowKill=$true
    $mock.omitLogRel='db/re/item_db_etc.yml'
    $msg=$null;try{Invoke-Entry -Action start-map|Out-Null}catch{$msg=$_.Exception.Message}
    Check-Cleanup
    Require ($msg -like 'MAP_ITEMDB_*') ('start-map did not judge the new map: '+$msg)
    $r=Last-Receipt;Require ($mock.killedId -eq 9002 -and $r.forced_termination -eq $true -and $r.recovery -ceq 'UNQUALIFIED_MAP_KILLED' -and -not $r.ready) 'a map that never passed item_db was not killed'
  }
  Assert-Case 'e9-start-map-leaves-a-qualified-map-running-when-only-the-char-link-is-late' {
    Reset-Entry;Vacate-Map;$mock.noConnected=$true
    Expect-Error 'MAP_READY_TIMEOUT' {Invoke-Entry -Action start-map};Check-Cleanup
    $r=Last-Receipt
    Require ($mock.started -and -not $mock.killedId -and $r.forced_termination -eq $false -and $r.recovery -ceq 'MAP_LEFT_RUNNING') ('a qualified map was killed or mis-reported: '+$r.recovery)
  }
  Assert-Case 'e9-restart-and-stop-map-are-unchanged-by-the-new-parameters' {
    Reset-Entry
    Expect-Error 'START_MAP_GROUP_LOCK_ONLY_FOR_START_MAP' {Invoke-Entry -GroupLockPid 4242};Require (-not $mock.signaled) 'restart accepted -GroupLockPid'
    Reset-Entry
    Expect-Error 'START_MAP_GROUP_LOCK_ONLY_FOR_START_MAP' {Invoke-Entry -Action preflight -GroupLockPid 4242}
  }
  $mock.parentPid=0;$mock.groupProcess=$null
