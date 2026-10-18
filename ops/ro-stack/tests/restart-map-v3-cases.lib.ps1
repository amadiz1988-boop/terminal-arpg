# V3 restart-map entry cases (design 3.2). Dot-sourced by test-restart-map.ps1 at the end of its entry section so they share its mocks.
  # ===== V3 (design 3.2): identity gate, preflight, data candidates, tickets, promotion, recovery =====
  function Candidate-Manifest([int]$Items=8,[string]$Kind='good'){
    $dir=Join-Path $root ('candidate-data-'+[guid]::NewGuid().ToString('N'));$etc=Join-Path $dir 'db\re\item_db_etc.yml'
    [IO.Directory]::CreateDirectory((Split-Path -Parent $etc))|Out-Null
    $body="Header:`n  Type: ITEM_DB`n  Version: 3`nBody:`n  - Id: 502`n    AegisName: Item_502`n    Name: Item 502`n"
    for($i=0;$i -lt $Items;$i++){$id=700+$i;$body+="  - Id: $id`n"+$(if($Kind -eq 'bad-structure'){"    Name: Nameless $id`n"}else{"    AegisName: New_$id`n    Name: New $id`n"})}
    [IO.File]::WriteAllText($etc,$body,[Text.UTF8Encoding]::new($false))
    $manifest=Join-Path $dir 'manifest.json'
    @{schema='itemdb-candidate-v1';receipt='cand-receipt';approved_by='fixture';reason='add items';approval_ref='cand-receipt';files=@(@{rel='db/re/item_db_etc.yml';source=$etc;sha256=(Get-FileHash -LiteralPath $etc -Algorithm SHA256).Hash})}|ConvertTo-Json -Depth 5|Set-Content -LiteralPath $manifest -Encoding UTF8
    return $manifest
  }
  function Add-ContentFixture {
    [IO.File]::WriteAllText((Join-Path $native 'db\re\item_db_etc.yml'),"Header:`n  Type: ITEM_DB`n  Version: 3`nBody:`n  - Id: 502`n    AegisName: Item_502`n    Name: Item 502`n  - Id: 799`n    AegisName: Loose`n    Name: Loose`n",[Text.UTF8Encoding]::new($false))
  }
  function Registration-Bytes {[IO.File]::ReadAllText((Join-Path $runtime 'itemdb-registered.json'))}
  function Etc-Bytes {[IO.File]::ReadAllText((Join-Path $native 'db\re\item_db_etc.yml'))}
  function Audit-Has([string]$Action){return [bool](@(@((Read-MapItemDbAuditChain -Runtime $runtime).records)|Where-Object {$_.value.action -ceq $Action}).Count)}
  function Make-Override([string[]]$Waive){
    $id=New-GuardFixtureIdentity;$slot=Get-MapItemDbSlot -Runtime $runtime -Identity $id
    $check=Test-MapItemDbFiles -RathenaRoot $native -Slot $slot -ExePath $mapExe
    return New-MapItemDbOverride -Runtime $runtime -Identity $id -Slot $slot -Check $check -Waive $Waive -Reason 'fixture' -ApprovedBy 'fixture' -TtlMinutes 30
  }
  Assert-Case 'v3-slot-without-opt-in-policy-is-refused-before-anything' {
    Reset-Entry;[IO.File]::Delete((Join-Path $runtime 'itemdb-guard-policy.json'))
    Expect-Error 'RESTART_MAP_SLOT_UNPROTECTED' {Invoke-Entry};Require (-not $mock.registered -and $mock.startCount -eq 0) 'UNPROTECTED_SLOT_MUTATED'
  }
  Assert-Case 'v3-no-registration-never-stops-the-map' {
    Reset-Entry;[IO.File]::Delete((Join-Path $runtime 'itemdb-registered.json'))
    Expect-Error 'ITEMDB_NOT_REGISTERED' {Invoke-Entry};Require (-not $mock.registered -and -not $mock.signaled) 'NOT_REGISTERED_STOPPED_MAP'
  }
  Assert-Case 'v3-unregistered-disk-change-blocked-in-preflight-and-restart' {
    foreach($action in @('preflight','restart')){
      Reset-Entry;Add-ContentFixture
      $msg=$null;try{Invoke-Entry -Action $action|Out-Null}catch{$msg=$_.Exception.Message}
      Require ($msg -and $msg.StartsWith('ITEMDB_CHAIN_UNREGISTERED')) ($action+': '+$msg)
      Require (-not $mock.registered -and -not $mock.signaled -and $mock.startCount -eq 0) ($action+' touched the running map')
    }
  }
  Assert-Case 'v3-accident-file-as-main-item-db-is-refused-before-any-probe-or-signal (T1)' {
    foreach($action in @('preflight','restart')){
      Reset-Entry
      $accident="Header:`n  Type: ITEM_DB`n  Version: 3`nBody:`n";for($i=0;$i -lt 63;$i++){$accident+="  - Id: $(500+$i)`n    AegisName: Acc_$i`n    Name: Acc $i`n"}
      [IO.File]::WriteAllText((Join-Path $native 'db\item_db.yml'),$accident,[Text.UTF8Encoding]::new($false))
      $msg=$null;try{Invoke-Entry -Action $action|Out-Null}catch{$msg=$_.Exception.Message}
      Require ($msg -and $msg -like '*ITEMDB_IMPORTS_MISSING*') ($action+': wrong failure: '+$msg)
      Require (-not $mock.registered -and -not $mock.signaled -and $mock.startCount -eq 0 -and -not $mock.started) ($action+' touched the running map')
    }
  }
  Assert-Case 'v3-v2-launcher-contract-is-rejected-before-stop' {
    Reset-Entry;$text=[IO.File]::ReadAllText($launcherPath)
    try{[IO.File]::WriteAllText($launcherPath,($text -replace 'G8L231_SINGLE_CHILD_CONSOLE_V3','G8L231_SINGLE_CHILD_CONSOLE_V2'))
      Expect-Error 'MAP_LAUNCHER_VERSION_MISMATCH' {Invoke-Entry};Require (-not $mock.signaled) 'V2_LAUNCHER_SIGNALED'}finally{[IO.File]::WriteAllText($launcherPath,$text)}
  }
  Assert-Case 'v3-task-settings-must-match-policy-before-stop' {
    Reset-Entry;$mock.extraDailyTrigger=$true
    Expect-Error 'MAP_TASK_SETTINGS_MISMATCH' {Invoke-Entry};Require (-not $mock.signaled) 'DAILY_TRIGGER_SIGNALED'
    Reset-Entry;$mock.restartCount=5
    Expect-Error 'MAP_TASK_SETTINGS_MISMATCH' {Invoke-Entry};Require (-not $mock.signaled) 'RESTART_COUNT_SIGNALED'
  }
  Assert-Case 'v3-data-deploy-through-real-launcher-registers-and-promotes (T10)' {
    Reset-Entry;$manifest=Candidate-Manifest 8
    $r=Invoke-Entry -DataManifest $manifest|ConvertFrom-Json;Check-Cleanup
    Require ($r.ready -and $r.promoted -eq $true -and $r.promotion_attempts -eq 1 -and $r.ticket_id -and $r.run_id) ('data deploy receipt: '+($r|ConvertTo-Json -Compress -Depth 3))
    $ll=Get-Content -LiteralPath (Join-Path $runtime 'itemdb-lastlaunch.json') -Raw|ConvertFrom-Json
    Require ($ll.ticket_id -ceq $r.ticket_id -and @($ll.waived).Count -eq 0 -and $ll.verdict -ceq 'PASS') 'lastlaunch does not match this restart'
    Require (Test-MapLaunchTicketUsed -Runtime $runtime -TicketId $r.ticket_id) 'ticket not consumed'
    $reg=Get-Content -LiteralPath (Join-Path $runtime 'itemdb-registered.json') -Raw|ConvertFrom-Json
    Require ($reg.origin -ceq 'DEPLOY' -and $reg.chain_sha256 -ceq (Get-MapItemDbChain -RathenaRoot $native).chain_sha256 -and -not (Test-Path -LiteralPath (Join-Path $runtime 'itemdb-pending.json'))) 'registration not promoted from the deploy pending'
    Require ((Audit-Has 'DEPLOY_PENDING_CREATED') -and (Audit-Has 'REGISTRATION_PROMOTED')) 'audit trail incomplete'
    Require ($mock.itemdbOkAtFirstRefresh -ceq 'False') ('state.json said itemdb_ok='+$mock.itemdbOkAtFirstRefresh+' while the verdict was still pending')
    Require ((Etc-Bytes) -match 'New_707') 'candidate data not on disk'
  }
  Assert-Case 'v3-data-deploy-with-invalid-structure-recovers-old-data (T10b)' {
    Reset-Entry;$before=Etc-Bytes;$regBefore=Registration-Bytes;$manifest=Candidate-Manifest 3 'bad-structure'
    $msg=$null;try{Invoke-Entry -DataManifest $manifest|Out-Null}catch{$msg=$_.Exception.Message}
    Check-Cleanup;$r=Last-Receipt
    Require ($msg -like 'ITEMDB_MAIN_ENTRY_INCOMPLETE*' -and $r.recovery -eq 'OLD_VERSION_READY') ('not recovered: '+$msg+' / '+$r.recovery+' '+$r.recovery_error)
    Require ((Etc-Bytes) -ceq $before -and (Registration-Bytes) -ceq $regBefore -and -not (Test-Path -LiteralPath (Join-Path $runtime 'itemdb-pending.json'))) 'data/registration/pending not restored'
    Require (-not (Audit-Has 'DEPLOY_PENDING_CREATED')) 'a candidate that failed its own check still produced a DEPLOY pending'
  }
  Assert-Case 'v3-data-deploy-load-count-mismatch-is-refused-by-launcher-and-recovered (T10b)' {
    Reset-Entry;$before=Etc-Bytes;$regBefore=Registration-Bytes;$mock.wrongCountFile='db/re/item_db_etc.yml';$manifest=Candidate-Manifest 4
    $msg=$null;try{Invoke-Entry -DataManifest $manifest|Out-Null}catch{$msg=$_.Exception.Message}
    Check-Cleanup;$r=Last-Receipt
    Require ($msg -like 'MAP_ITEMDB_COUNT_MISMATCH*') ('wrong failure: '+$msg)
    $mock.wrongCountFile=$null
    Require ($r.recovery -eq 'OLD_VERSION_READY' -and (Etc-Bytes) -ceq $before -and (Registration-Bytes) -ceq $regBefore) ('not recovered: '+$r.recovery+' '+$r.recovery_error)
    Require (-not (Test-Path -LiteralPath (Join-Path $runtime 'itemdb-pending.json')) -and @(Read-ItemDbRefusalList -Runtime $runtime).Count -eq 1) 'pending/refusal state wrong after a refused candidate'
  }
  Assert-Case 'v3-promotion-retry-schedule-is-bounded-with-backoff (T25 13)' {
    Reset-Entry;$mock.holdGuardMs=700;$manifest=Candidate-Manifest 2
    $r=Invoke-Entry -DataManifest $manifest -ReadySeconds 8|ConvertFrom-Json;Check-Cleanup
    Require ($r.ready -and $r.promoted -eq $true -and $r.promotion_attempts -in 2,3,4) ('busy 700ms: attempts='+$r.promotion_attempts+' promoted='+$r.promoted)
    $times=@($r.promotion_attempt_times_utc|ForEach-Object {[datetimeoffset]::Parse($_,[Globalization.CultureInfo]::InvariantCulture)})
    for($i=1;$i -lt $times.Count;$i++){Require (($times[$i]-$times[$i-1]).TotalMilliseconds -ge 190) ('retry gap too short: '+($times[$i]-$times[$i-1]).TotalMilliseconds)}
    Reset-Entry;$mock.holdGuardMs=6000;$manifest=Candidate-Manifest 2
    $r=Invoke-Entry -DataManifest $manifest -ReadySeconds 8|ConvertFrom-Json;Check-Cleanup
    Require ($r.ready -and $r.promoted -eq $false -and $r.promotion_code -ceq 'PROMOTION_DEFERRED_BUSY' -and $r.promotion_attempts -eq 4) ('busy 6s: '+($r|ConvertTo-Json -Compress -Depth 3))
    $t2=@($r.promotion_attempt_times_utc|ForEach-Object {[datetimeoffset]::Parse($_,[Globalization.CultureInfo]::InvariantCulture)})
    for($i=1;$i -lt $t2.Count;$i++){Require (($t2[$i]-$t2[$i-1]).TotalMilliseconds -ge 190) 'zero-delay retry'}
    Require ([bool]$mock.bgHandle) 'guard holder never started'
    [void]$mock.bg.EndInvoke($mock.bgHandle);$mock.bg.Dispose()
  }
  Assert-Case 'v3-preflight-validates-an-override-but-does-not-spend-it (T20 e1)' {
    Reset-Entry;$o=Make-Override @('MAP_ITEMDB_LOAD_ERRORS')
    $r=Invoke-Entry -Action preflight|ConvertFrom-Json
    Require ($r.override_usable -eq $true -and $r.override_ttl_remaining_s -gt 0) 'override not reported usable'
    Require (Test-Path -LiteralPath (Join-Path $runtime 'itemdb-override.json')) 'preflight spent the override'
  }
  Assert-Case 'v3-restart-spends-the-override-before-the-old-map-is-stopped (T20 e2)' {
    Reset-Entry;$o=Make-Override @('MAP_ITEMDB_LOAD_ERRORS');$mock.errLine=$true
    $r=Invoke-Entry|ConvertFrom-Json;Check-Cleanup
    Require ($r.ready -and $r.override_id -ceq $o.id) 'override not used by the restart'
    Require ($r.promoted -ne $true) 'a waived start must not promote'
    Require ((Test-Path -LiteralPath (Join-Path $runtime ('itemdb-override.used-'+$o.id+'.json'))) -and -not (Test-Path -LiteralPath (Join-Path $runtime 'itemdb-override.json'))) 'override file not spent'
    $ll=Get-Content -LiteralPath (Join-Path $runtime 'itemdb-lastlaunch.json') -Raw|ConvertFrom-Json
    Require ($ll.provisional -eq $true -and @($ll.waived) -contains 'MAP_ITEMDB_LOAD_ERRORS' -and $ll.ticket_id -ceq $r.ticket_id) 'lastlaunch not provisional'
    Require (@(Read-MapItemDbLedger -Runtime $runtime|Where-Object {$_.id -ceq $o.id -and $_.outcome -ceq 'USED'}).Count -eq 1 -and $mock.overrideFileAtStop -eq $false) 'override not spent before the stop'
  }
  Assert-Case 'v3-recovery-start-reuses-the-spent-override-once (T20 e3)' {
    Reset-Entry;$o=Make-Override @('MAP_ITEMDB_LOAD_ERRORS');$mock.errLine=$true;$mock.candidateNotReady=$true
    Expect-Error 'MAP_READY_TIMEOUT' {Invoke-Entry -WithCandidate};Check-Cleanup;$r=Last-Receipt
    Require ($r.recovery -eq 'OLD_VERSION_READY' -and (Audit-Has 'OVERRIDE_RECOVERY_REUSE')) ('recovery did not reuse: '+$r.recovery+' '+$r.recovery_error)
    Require (@(Read-MapItemDbLedger -Runtime $runtime|Where-Object {$_.id -ceq $o.id -and $_.outcome -ceq 'USED'}).Count -eq 1 -and @(Read-MapItemDbLedger -Runtime $runtime).Count -eq 1) 'ledger consumed more than once'
  }
  Assert-Case 'v3-trigger-is-skipped-when-the-task-is-already-running (T25 4)' {
    Reset-Entry;$mock.busyAtTrigger=$true
    Expect-Error 'MAP_TASK_BUSY_BEFORE_TRIGGER' {Invoke-Entry};Check-Cleanup
    Require (-not $mock.ignoredStarts -and $mock.startCount -eq 0) 'the busy task was triggered anyway'
  }
  Assert-Case 'v3-libraries-keep-the-v2-launcher-working-unchanged (T37 1)' {
    # IN-1 state: V3 libraries are in place but the launcher is still V2. It must behave exactly as before.
    Reset-Entry;$mock.mode='launcher'
    $v2=Join-Path $root 'ops\ro-stack\map-launcher.v2.ps1'
    Copy-Item -LiteralPath (Join-Path $PSScriptRoot 'fixtures\pr-a-v2\map-launcher.ps1') -Destination $v2 -Force
    Require ([IO.File]::ReadAllText($v2) -match 'G8L231_SINGLE_CHILD_CONSOLE_V2') 'fixture is not the V2 launcher'
    $stateFilesBefore=@(Get-ChildItem -LiteralPath $runtime -File|ForEach-Object Name)
    $output=& $v2 -ReadyTimeoutMilliseconds 1000
    Require (($output -join '') -like '*MAP_READY*') 'V2 launcher did not reach ready with V3 libraries'
    $state=Get-Content -LiteralPath $statePath -Raw|ConvertFrom-Json
    Require ($state.processes.Count -eq 3 -and ($state.processes|Where-Object name -eq 'map').id -eq 9002 -and $null -eq ($state.processes|Where-Object name -eq 'map').itemdb_ok) 'V2 launcher state shape changed'
    $created=@(Get-ChildItem -LiteralPath $runtime -File|ForEach-Object Name|Where-Object {$stateFilesBefore -notcontains $_})
    Require (@($created|Where-Object {$_ -like 'itemdb-*' -or $_ -like 'map-launch-ticket*'}).Count -eq 0) ('V2 launcher wrote guard files: '+($created -join ','))
    Remove-Item -LiteralPath $v2
  }
  Assert-Case 'v3-a-new-map-whose-run-ticket-was-never-consumed-is-not-ours (design 3.2 start)' {
    # Some other launcher (boot trigger, manual run) produced a map: the PID alone is not success, the ticket of THIS run must be used.
    Reset-Entry;$before=Etc-Bytes
    $mock.emulateLauncher=$true;$mock.allowKill=$true;$mock.ticketNotConsumed=$true
    $msg=$null;try{Invoke-Entry|Out-Null}catch{$msg=$_.Exception.Message}
    Check-Cleanup;$r=Last-Receipt
    Require ($msg -like 'MAP_LAUNCH_TICKET_NOT_USED*') ('wrong failure: '+$msg)
    Require ($r.recovery -eq 'OLD_VERSION_READY' -and (Etc-Bytes) -ceq $before) ('not recovered: '+$r.recovery+' '+$r.recovery_error)
  }
  Assert-Case 'v3-restart-map-judges-the-new-map-itself-and-kills-one-that-never-passed (design 3.2 ready/catch)' {
    # The launcher is bypassed here (it would have refused), so only restart-map's own item_db verdict and the kill rule are exercised.
    Reset-Entry;$before=Etc-Bytes;$regBefore=Registration-Bytes
    $mock.emulateLauncher=$true;$mock.allowKill=$true;$mock.wrongCountFile='db/re/item_db_etc.yml';$manifest=Candidate-Manifest 3
    $msg=$null;try{Invoke-Entry -DataManifest $manifest|Out-Null}catch{$msg=$_.Exception.Message}
    Check-Cleanup;$r=Last-Receipt
    Require ($msg -like 'MAP_ITEMDB_COUNT_MISMATCH*') ('restart-map did not judge the new map: '+$msg)
    Require ($mock.killedId -eq 9002 -and $r.forced_termination -eq $true) 'a map that never passed item_db was not killed'
    $mock.wrongCountFile=$null
    Require ($r.recovery -eq 'OLD_VERSION_READY' -and (Etc-Bytes) -ceq $before -and (Registration-Bytes) -ceq $regBefore) ('not recovered: '+$r.recovery+' '+$r.recovery_error)
  }
