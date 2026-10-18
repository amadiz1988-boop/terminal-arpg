[CmdletBinding()]
param([string]$StackScript,[string]$LibraryRoot,[string]$EvidencePath,[string]$CaseFilter)
# I-41 guard wiring in the real ro-stack.ps1 (design 3.4, 3.3, 6.1): T16 4/5, T17c, T17 (bad data), T18, T27, T36 3, T23 lock rows,
# exit 42 + ro-stack-result.json, Enter-LifecycleLock IO handling, psd1 read, itemdb-identity.
# The script under test runs as a real hidden powershell.exe child inside a fixture project; processes, services, ports and host facts
# are recorders (itemdb-ro-stack-hook.ps1). No production path, DB, rathena or Windows service is touched.
$ErrorActionPreference='Stop'
if(-not $LibraryRoot){$LibraryRoot=Split-Path -Parent $PSScriptRoot}
if(-not $StackScript){$StackScript=Join-Path $LibraryRoot 'ro-stack.ps1'}
$results=[Collections.Generic.List[object]]::new()
function Require([bool]$Condition,[string]$Message){if(-not $Condition){throw $Message}}
function Case([string]$Name,[scriptblock]$Check){
  if($CaseFilter -and $Name -notmatch $CaseFilter){return}
  try{& $Check;$results.Add([pscustomobject]@{name=$Name;passed=$true;error=$null})}
  catch{$results.Add([pscustomobject]@{name=$Name;passed=$false;error=$_.Exception.Message;at=$_.ScriptStackTrace})}
}
. (Join-Path $PSScriptRoot 'itemdb-ro-stack-harness.lib.ps1')
$fixtures=[Collections.Generic.List[object]]::new()
$held=[Collections.Generic.List[object]]::new()
function Add-Fx($fx){$fixtures.Add($fx);return $fx}
function Ok-Run($fx,[string[]]$Arguments,[hashtable]$Env=@{}){
  $r=Invoke-RoStack -Fx $fx -Arguments $Arguments -Env $Env
  Require (-not $r.timed_out) ('timed out: '+($Arguments -join ' '))
  return $r
}
function Names($events){return @($events|ForEach-Object {$_.name})}
function Protected-Fx([hashtable]$Scenario=@{},[int]$NativeMode=0){
  $fx=Add-Fx (New-RoStackFixture -StackScript $StackScript -Protected -NativeMode $NativeMode -Scenario $Scenario)
  Write-GuardFixtureRegistration -Runtime $fx.Runtime -RathenaRoot $fx.Rathena -Policy $fx.Policy -ExePath $fx.MapExe -WithSnapshot|Out-Null
  return $fx
}
try{
  . (Join-Path $LibraryRoot 'itemdb-guard.lib.ps1')

  # ---- A1: configuration is read as data only
  Case 'A1 psd1 values read by Import-PowerShellDataFile equal the values the old Invoke-Expression read' {
    $p=Join-Path $LibraryRoot 'stack.config.psd1'
    $old=Invoke-Expression ([IO.File]::ReadAllText($p))
    $new=Import-PowerShellDataFile -LiteralPath $p
    $a=ConvertTo-Json -InputObject ($old.GetEnumerator()|Sort-Object Name|ForEach-Object {[pscustomobject]@{k=$_.Name;v=$_.Value}}) -Depth 6 -Compress
    $b=ConvertTo-Json -InputObject ($new.GetEnumerator()|Sort-Object Name|ForEach-Object {[pscustomobject]@{k=$_.Name;v=$_.Value}}) -Depth 6 -Compress
    Require ($old.Count -eq $new.Count -and $a -ceq $b) 'psd1 values differ between the two readers'
  }
  Case 'A1 a psd1 that contains code is not executed by ro-stack.ps1 (clear-stale-lock reads the config first)' {
    $fx=Add-Fx (New-RoStackFixture -StackScript $StackScript -NoRathena)
    $marker=Join-Path $fx.Root 'psd1-code-ran.txt'
    $p=Join-Path $fx.Ops 'stack.config.psd1'
    $t=[IO.File]::ReadAllText($p)
    [IO.File]::WriteAllText($p,$t.Replace('StackVersion =',"Injected = `$([IO.File]::WriteAllText('$marker','ran'))`n  StackVersion ="),[Text.UTF8Encoding]::new($false))
    $r=Ok-Run $fx @('clear-stale-lock')
    Require (-not [IO.File]::Exists($marker)) 'psd1 code was executed'
    Require ($r.exit -ne 0) ('a psd1 with code was accepted, exit '+$r.exit)
  }
  Case 'A1 source: the config is read with Import-PowerShellDataFile -LiteralPath and Invoke-Expression is gone' {
    $text=[IO.File]::ReadAllText($StackScript)
    Require ($text -match '(?m)^\$config = Import-PowerShellDataFile -LiteralPath \(Join-Path \$scriptRoot ''stack\.config\.psd1''\)\s*$') 'config line'
    Require ($text -notmatch 'Invoke-Expression') 'Invoke-Expression still present'
  }

  # ---- T16 4: unprotected ISOLATED slot, real start -> stop -> start twice, zero guard state files
  Case 'T16-4 unprotected ISOLATED: start, stop, start both succeed and leave 0 guard state files (incl. itemdb-guard.lock)' {
    $fx=Add-Fx (New-RoStackFixture -StackScript $StackScript)
    $r1=Ok-Run $fx @('start');Require ($r1.exit -eq 0) ('start1 exit '+$r1.exit+' '+$r1.out+$r1.err)
    $names=@(Get-RoStackStateFileNames $fx);Require ($names.Count -eq 0) ('guard state files after start1: '+($names -join ','))
    $state=Read-RoStackJson $fx.StatePath
    $map=@($state.processes|Where-Object name -eq 'map')
    Require ($map.Count -eq 1 -and $map[0].itemdb_ok -eq $true) 'map entry must carry itemdb_ok=true after the verdict'
    Require (@($state.processes|Where-Object name -ne 'map'|Where-Object {$_.PSObject.Properties.Name -contains 'itemdb_ok'}).Count -eq 0) 'login/char must not get itemdb_ok'
    $r2=Ok-Run $fx @('stop');Require ($r2.exit -eq 0 -and $r2.out -match 'STOPPED') ('stop exit '+$r2.exit+' '+$r2.out+$r2.err)
    $r3=Ok-Run $fx @('start');Require ($r3.exit -eq 0) ('start2 exit '+$r3.exit+' '+$r3.out+$r3.err)
    $names=@(Get-RoStackStateFileNames $fx);Require ($names.Count -eq 0) ('guard state files after start2: '+($names -join ','))
    $spawns=@(Get-RoStackEvents $fx 'spawn')
    Require (@($spawns|Where-Object name -eq 'map').Count -eq 2 -and @($spawns|Where-Object name -eq 'login').Count -eq 2) 'spawn counts'
    $res=Read-RoStackJson $fx.ResultPath
    Require ($res.outcome -ceq 'OK' -and $res.action -ceq 'start') 'result file must be written for every slot'
  }
  Case 'T16-5 pre-existing guard state files in an unprotected slot are ignored and stay byte-identical' {
    $fx=Add-Fx (New-RoStackFixture -StackScript $StackScript)
    $files=@{'itemdb-audit.jsonl'='{"seq":1}'+"`n";'itemdb-registered.json'='{"chain_sha256":"x"}';'itemdb-refused.json'='[]'}
    foreach($k in $files.Keys){[IO.File]::WriteAllText((Join-Path $fx.Runtime $k),$files[$k])}
    $before=@{};foreach($k in $files.Keys){$before[$k]=(Get-FileHash -LiteralPath (Join-Path $fx.Runtime $k)).Hash}
    $r=Ok-Run $fx @('start');Require ($r.exit -eq 0) ('start exit '+$r.exit+' '+$r.out+$r.err)
    foreach($k in $files.Keys){Require ((Get-FileHash -LiteralPath (Join-Path $fx.Runtime $k)).Hash -ceq $before[$k]) ($k+' was modified')}
    Require (@(Get-RoStackStateFileNames $fx).Count -eq 3) ('extra guard files appeared: '+((Get-RoStackStateFileNames $fx) -join ','))
    Require (@(Get-RoStackEvents $fx 'spawn'|Where-Object name -eq 'map').Count -eq 1) 'map must start'
  }

  # ---- T17c: protected slot, registered data, real start and restart
  Case 'T17c protected fixture: start = lock pid is ro-stack itself, map created exactly once, result OK, exit 0, lastlaunch written with the CIM ticks' {
    $fx=Protected-Fx
    $r=Ok-Run $fx @('start');Require ($r.exit -eq 0) ('exit '+$r.exit+' '+$r.out+$r.err)
    $spawns=@(Get-RoStackEvents $fx 'spawn');$mapSpawns=@($spawns|Where-Object name -eq 'map')
    Require ($mapSpawns.Count -eq 1) ('map created '+$mapSpawns.Count+' times')
    $lock=ConvertFrom-Json -InputObject $mapSpawns[0].lock
    Require ([int]$lock.pid -eq [int]$mapSpawns[0].ps_pid -and $lock.mode -ceq 'STARTING') ('lock json: '+$mapSpawns[0].lock)
    Require ((@($lock.PSObject.Properties.Name|Sort-Object) -join ',') -ceq 'mode,pid,startedAt') 'lock json shape changed'
    Require ([int]$mapSpawns[0].ps_pid -ne $PID) 'lock pid must be the child ro-stack process'
    $res=Read-RoStackJson $fx.ResultPath
    Require ($res.outcome -ceq 'OK' -and $res.action -ceq 'start' -and $res.run_id -match '^[0-9a-f]{32}$' -and $res.utc) 'result file'
    Require (@($res.warnings).Count -eq 0) ('unexpected warnings '+(@($res.warnings) -join ','))
    $ll=Read-ItemDbJson (Join-Path $fx.Runtime 'itemdb-lastlaunch.json')
    $procs=@(Get-RoStackProcs $fx|Where-Object name -eq 'map-server')
    Require ($ll -and $ll.verdict -ceq 'PASS' -and [int]$ll.pid -eq [int]$procs[0].id) 'lastlaunch pid/verdict'
    $ticks=[DateTimeOffset]::FromUnixTimeMilliseconds([long]$procs[0].start_ms).UtcDateTime.Ticks
    Require ([long]$ll.creation_ticks -eq $ticks) ('lastlaunch creation_ticks '+$ll.creation_ticks+' expected '+$ticks)
    Require ([IO.File]::Exists((Join-Path $fx.Runtime 'itemdb-guard.lock'))) 'protected slot should have its guard lock file'
    Require (-not [IO.File]::Exists($fx.LockPath)) 'lifecycle.lock left behind'
  }
  Case 'T17c protected fixture: restart = lock mode RESTARTING with ro-stack pid, old stack stopped gracefully, new map created exactly once' {
    $fx=Protected-Fx
    $r=Ok-Run $fx @('start');Require ($r.exit -eq 0) ('start exit '+$r.exit+' '+$r.out+$r.err)
    Clear-RoStackEvents $fx
    $r=Ok-Run $fx @('restart');Require ($r.exit -eq 0 -and $r.out -match 'RESTART_SUCCESS') ('restart exit '+$r.exit+' '+$r.out+$r.err)
    $graceful=@(Get-RoStackEvents $fx 'graceful')
    Require (((Names $graceful) -join ',') -ceq 'map-server,char-server,login-server') ('graceful order '+((Names $graceful) -join ','))
    $mapSpawns=@(Get-RoStackEvents $fx 'spawn'|Where-Object name -eq 'map')
    Require ($mapSpawns.Count -eq 1) ('map created '+$mapSpawns.Count+' times in restart')
    $lock=ConvertFrom-Json -InputObject $mapSpawns[0].lock
    Require ([int]$lock.pid -eq [int]$mapSpawns[0].ps_pid -and $lock.mode -ceq 'RESTARTING') ('lock '+$mapSpawns[0].lock)
    $res=Read-RoStackJson $fx.ResultPath;Require ($res.outcome -ceq 'OK' -and $res.action -ceq 'restart') 'restart result'
  }
  Case 'T17c spawn contract: map goes through the guarded launch with the PA environment around the spawn, login/char start unchanged' {
    $fx=Protected-Fx
    $r=Ok-Run $fx @('start');Require ($r.exit -eq 0) ('exit '+$r.exit+' '+$r.out+$r.err)
    $s=@(Get-RoStackEvents $fx 'spawn')
    $map=@($s|Where-Object name -eq 'map')[0]
    Require ($map.file -ceq $fx.MapExe) ('map spawn target was '+$map.file)
    Require ($map.workdir -ceq $fx.Rathena) 'map working directory'
    Require ($map.pa_enabled -ceq '1') 'PA environment must be set around the map spawn'
    foreach($n in @('login','char')){
      $o=@($s|Where-Object name -eq $n)
      Require ($o.Count -eq 1 -and $o[0].file -ceq (Join-Path $fx.Rathena ($n+'-server.exe')) -and -not $o[0].pa_enabled) ($n+' spawn contract')
    }
    Require (((Names $s) -join ',') -ceq 'login,char,map') 'spawn order login, char, map'
    $audit=@((Read-MapItemDbAuditChain -Runtime $fx.Runtime).records|ForEach-Object {$_.value.action})
    Require ($audit -contains 'LAUNCH_VALIDATED') 'guard validated the launch'
  }

  Case 'T17c slow verdict: the map entry appears in state.json at once with itemdb_ok=false, startedAt stays at the map creation time, and the stack is still stoppable afterwards' {
    $fx=Protected-Fx @{map_log_delay_ms=1500}
    $r=Ok-Run $fx @('start');Require ($r.exit -eq 0) ('exit '+$r.exit+' '+$r.out+$r.err)
    Require ($r.ms -gt 1400) ('the verdict did not take time ('+$r.ms+' ms): the delayed log was not exercised')
    $mid=Read-RoStackJson (Join-Path $fx.HookDir 'state-mid-verdict.json')
    Require ($null -ne $mid) 'no mid-verdict snapshot of state.json'
    $midMap=@($mid.processes|Where-Object name -eq 'map')
    Require (@($mid.processes).Count -eq 3 -and $midMap.Count -eq 1 -and $midMap[0].itemdb_ok -eq $false) 'while the verdict runs state.json must list login, char and the map with itemdb_ok=false'
    $st=Read-RoStackJson $fx.StatePath
    Require ([long]$mid.startedAt -eq [long]$st.startedAt) 'startedAt changed between the pending verdict and the final state'
    $mapProc=@(Get-RoStackProcs $fx|Where-Object name -eq 'map-server')[0]
    $drift=[Math]::Abs([long]$st.startedAt-[long]$mapProc.start_ms)
    Require ($drift -lt 800) ('startedAt moved '+$drift+' ms away from the map creation time; login/char would look older than 10 s')
    Require (@($st.processes|Where-Object name -eq 'map')[0].itemdb_ok -eq $true) 'itemdb_ok not true after the verdict'
    $r=Ok-Run $fx @('stop');Require ($r.exit -eq 0) ('stop '+$r.exit+' '+$r.out+$r.err)
    Require (@(Get-RoStackEvents $fx 'graceful').Count -eq 3) 'all three servers must still be found and stopped gracefully'
  }

  # ---- identity is not a gate (v7): warnings reach the output and the result file
  Case 'T38-style: marker unreadable on a production host starts a healthy protected slot; warnings are printed and written to the result file' {
    $fx=Protected-Fx @{host_facts=@{root=$true;rathena_root=$false;task=$false;marker_state='UNREADABLE'}}
    $r=Ok-Run $fx @('start');Require ($r.exit -eq 0) ('exit '+$r.exit+' '+$r.out+$r.err)
    Require ($r.out -match 'MAP_LAUNCH_IDENTITY_WARNING PRODUCTION_MARKER_UNREADABLE') 'warning not printed'
    $res=Read-RoStackJson $fx.ResultPath
    Require ($res.outcome -ceq 'OK' -and (@($res.warnings) -contains 'PRODUCTION_MARKER_UNREADABLE')) ('result warnings: '+(@($res.warnings) -join ','))
    Require (@(Get-RoStackEvents $fx 'spawn'|Where-Object name -eq 'map').Count -eq 1) 'identity must not stop a healthy map'
  }

  # ---- T17 / T18: refusals
  Case 'T17 bad item_db (unprotected slot): map created 0 times, login/char stopped gracefully, exit 42, result REFUSED_ITEMDB' {
    $fx=Add-Fx (New-RoStackFixture -StackScript $StackScript)
    Write-GuardFixtureFile $fx.Rathena 'db/item_db.yml' "Header:`n  Type: ITEM_DB`n  Version: 3`nFooter:`n  Imports:`n    - Path: db/re/item_db_usable.yml`n    - Path: db/re/item_db_equip.yml`n"
    $r=Ok-Run $fx @('start')
    Require ($r.exit -eq 42) ('exit '+$r.exit+' '+$r.out+$r.err)
    Require ($r.out -match '(?m)^MAP_LAUNCH_REFUSED_ITEMDB code=ITEMDB_IMPORTS_MISSING\s*$') ('output: '+$r.out)
    Require (@(Get-RoStackEvents $fx 'spawn'|Where-Object name -eq 'map').Count -eq 0) 'map must not be created for bad data'
    Require (((Names @(Get-RoStackEvents $fx 'graceful')) -join ',') -ceq 'char-server,login-server') 'login/char graceful stop'
    $res=Read-RoStackJson $fx.ResultPath
    Require ($res.outcome -ceq 'REFUSED_ITEMDB' -and $res.code -ceq 'ITEMDB_IMPORTS_MISSING' -and $res.action -ceq 'start') ('result '+($res|ConvertTo-Json -Compress))
    Require (-not [IO.File]::Exists($fx.LockPath) -and -not [IO.File]::Exists($fx.StatePath)) 'lock/state left behind'
    Require (@(Get-RoStackStateFileNames $fx).Count -eq 0) 'unprotected refusal must not write guard state'
  }
  Case 'T18 verdict failure (protected slot): map force-killed while state says itemdb_ok=false, login/char stopped gracefully, exit 42 after the lock is released' {
    $fx=Protected-Fx @{map_mode='errors'}
    $r=Ok-Run $fx @('start')
    Require ($r.exit -eq 42) ('exit '+$r.exit+' '+$r.out+$r.err)
    Require ($r.out -match '(?m)^MAP_LAUNCH_REFUSED_ITEMDB code=MAP_ITEMDB_LOAD_ERRORS\s*$') ('output: '+$r.out)
    $kills=@(Get-RoStackEvents $fx 'kill');Require ($kills.Count -eq 1) ('kill events '+$kills.Count)
    $st=ConvertFrom-Json -InputObject $kills[0].state
    $m=@($st.processes|Where-Object name -eq 'map');Require ($m.Count -eq 1 -and $m[0].itemdb_ok -eq $false -and [int]$m[0].id -eq [int]$kills[0].pid) 'state at kill time must list the map with itemdb_ok=false'
    Require (@($st.processes).Count -eq 3) 'login, char and map must all be tracked at kill time'
    $g=@(Get-RoStackEvents $fx 'graceful');Require (((Names $g) -join ',') -ceq 'char-server,login-server') ('graceful targets '+((Names $g) -join ','))
    Require (@(Get-RoStackProcs $fx|Where-Object alive).Count -eq 0) 'every fake process must be gone'
    Require (-not [IO.File]::Exists($fx.LockPath)) 'lifecycle.lock must be released before exit 42 (exit sits outside finally)'
    Require (-not [IO.File]::Exists($fx.StatePath)) 'state.json removed by Stop-TrackedProcesses'
    $res=Read-RoStackJson $fx.ResultPath;Require ($res.outcome -ceq 'REFUSED_ITEMDB' -and $res.code -ceq 'MAP_ITEMDB_LOAD_ERRORS') 'result'
    Require ([string]$res.key -match '^[0-9A-Fa-f]{64}$') ('the result file must carry the guard key of the refused data, got: '+$res.key)
  }
  Case 'T18 restart refused: old stack is stopped, new map not created, exit 42, result action=restart' {
    $fx=Add-Fx (New-RoStackFixture -StackScript $StackScript)
    $r=Ok-Run $fx @('start');Require ($r.exit -eq 0) ('start '+$r.exit+' '+$r.out+$r.err)
    Write-GuardFixtureFile $fx.Rathena 'db/item_db.yml' "Header:`n  Type: ITEM_DB`n  Version: 3`nFooter:`n  Imports:`n    - Path: db/re/item_db_usable.yml`n"
    Clear-RoStackEvents $fx
    $r=Ok-Run $fx @('restart');Require ($r.exit -eq 42) ('restart exit '+$r.exit+' '+$r.out+$r.err)
    Require (@(Get-RoStackEvents $fx 'spawn'|Where-Object name -eq 'map').Count -eq 0) 'new map created from bad data'
    Require (@(Get-RoStackEvents $fx 'graceful').Count -eq 5) ('graceful count '+@(Get-RoStackEvents $fx 'graceful').Count+' (3 old stack + login + char of the failed start)')
    $res=Read-RoStackJson $fx.ResultPath;Require ($res.outcome -ceq 'REFUSED_ITEMDB' -and $res.action -ceq 'restart') 'restart refusal result'
    Require (-not [IO.File]::Exists($fx.LockPath)) 'lock left behind after restart refusal'
  }
  Case 'T17 other failures stay failures: a blocked runtime guard writes FAILED, keeps the error and a non-zero (not 42) exit' {
    $fx=Add-Fx (New-RoStackFixture -StackScript $StackScript)
    $stub=Join-Path $fx.Ops 'runtime-guard.ps1'
    [IO.File]::WriteAllText($stub,"param([string]`$Slot,[string]`$Action)`nWrite-Output 'GUARD_SAYS_NO'`nexit 7`n")
    $r=Ok-Run $fx @('start')
    Require ($r.exit -ne 0 -and $r.exit -ne 42) ('exit '+$r.exit)
    Require (($r.out+$r.err) -match 'SINGLE_RUNTIME_GUARD_BLOCKED') 'original error text lost'
    $res=Read-RoStackJson $fx.ResultPath
    Require ($res.outcome -ceq 'FAILED' -and $res.code -ceq 'SINGLE_RUNTIME_GUARD_BLOCKED') ('result '+($res|ConvertTo-Json -Compress))
    Require (-not [IO.File]::Exists($fx.LockPath)) 'lock left behind'
  }

  # ---- T27: stop while the verdict is still running
  function New-RunningStack([switch]$Protected){
    $fx=if($Protected){Protected-Fx}else{Add-Fx (New-RoStackFixture -StackScript $StackScript)}
    $r=Ok-Run $fx @('start');Require ($r.exit -eq 0) ('start '+$r.exit+' '+$r.out+$r.err)
    Clear-RoStackEvents $fx
    return $fx
  }
  function Set-MapItemDbOk($fx,$Value,[switch]$Remove){
    $st=Read-RoStackJson $fx.StatePath
    foreach($p in $st.processes){if($p.name -eq 'map'){
      if($Remove){$p.PSObject.Properties.Remove('itemdb_ok')}elseif($p.PSObject.Properties.Name -contains 'itemdb_ok'){$p.itemdb_ok=$Value}else{$p|Add-Member -NotePropertyName itemdb_ok -NotePropertyValue $Value}}}
    [IO.File]::WriteAllText($fx.StatePath,(ConvertTo-Json -InputObject $st -Depth 6),[Text.UTF8Encoding]::new($false))
  }
  Case 'T27 stop while the map verdict is running (state itemdb_ok=false): map is force-stopped, no graceful signal for it, login/char graceful' {
    $fx=New-RunningStack;Set-MapItemDbOk $fx $false
    $mapId=[int](@(Get-RoStackProcs $fx|Where-Object name -eq 'map-server')[0].id)
    $r=Ok-Run $fx @('stop');Require ($r.exit -eq 0 -and $r.out -match '(?m)^STOPPED') ('stop '+$r.exit+' '+$r.out+$r.err)
    $sp=@(Get-RoStackEvents $fx 'stop_process')
    Require ($sp.Count -eq 1 -and [int]$sp[0].id -eq $mapId -and $sp[0].force -eq $true) ('force-stop events '+($sp|ConvertTo-Json -Compress))
    Require (((Names @(Get-RoStackEvents $fx 'graceful')) -join ',') -ceq 'char-server,login-server') 'graceful signals must exclude the map'
    Require (-not [IO.File]::Exists($fx.StatePath) -and -not [IO.File]::Exists($fx.LockPath)) 'state/lock left'
    Require (@(Get-RoStackProcs $fx|Where-Object alive).Count -eq 0) 'processes still alive'
  }
  Case 'T27 stop after the verdict passed (itemdb_ok=true): graceful for all three, no force stop' {
    $fx=New-RunningStack -Protected
    $st=Read-RoStackJson $fx.StatePath;Require (@($st.processes|Where-Object name -eq 'map')[0].itemdb_ok -eq $true) 'map should be itemdb_ok=true after a passed verdict'
    $r=Ok-Run $fx @('stop');Require ($r.exit -eq 0) ('stop '+$r.exit+' '+$r.out+$r.err)
    Require (((Names @(Get-RoStackEvents $fx 'graceful')) -join ',') -ceq 'map-server,char-server,login-server') 'graceful order'
    Require (@(Get-RoStackEvents $fx 'stop_process').Count -eq 0) 'no force stop after a passed verdict'
  }
  Case 'T27 legacy state.json without itemdb_ok keeps the graceful stop' {
    $fx=New-RunningStack;Set-MapItemDbOk $fx $null -Remove
    $r=Ok-Run $fx @('stop');Require ($r.exit -eq 0) ('stop '+$r.exit+' '+$r.out+$r.err)
    Require (((Names @(Get-RoStackEvents $fx 'graceful')) -join ',') -ceq 'map-server,char-server,login-server') 'legacy record must stop gracefully'
    Require (@(Get-RoStackEvents $fx 'stop_process').Count -eq 0) 'no force stop for a legacy record'
  }
  Case 'T27 a tracked entry whose process cannot be verified is never force-stopped (identity check precedes Stop-Process)' {
    $fx=New-RunningStack;Set-MapItemDbOk $fx $false
    $st=Read-RoStackJson $fx.StatePath
    foreach($p in $st.processes){if($p.name -eq 'map'){$p.path=(Join-Path $fx.Root 'elsewhere\map-server.exe')}}
    [IO.File]::WriteAllText($fx.StatePath,(ConvertTo-Json -InputObject $st -Depth 6),[Text.UTF8Encoding]::new($false))
    $r=Ok-Run $fx @('stop')
    Require (@(Get-RoStackEvents $fx 'stop_process').Count -eq 0) 'a record whose path does not belong to this runtime was force-stopped'
  }

  # ---- Enter-LifecycleLock (design 3.4)
  foreach($act in @('start','stop','restart')){
    Case ("Lock: $act while lifecycle.lock is held by another handle -> LIFECYCLE_BUSY reason=held_by_handle, exit 3, nothing launched, file kept") {
      $fx=Add-Fx (New-RoStackFixture -StackScript $StackScript)
      [IO.File]::WriteAllText($fx.LockPath,'')
      $h=[IO.File]::Open($fx.LockPath,[IO.FileMode]::Open,[IO.FileAccess]::ReadWrite,[IO.FileShare]::None)
      try{$r=Ok-Run $fx @($act)}finally{$h.Dispose()}
      Require ($r.exit -eq 3) ('exit '+$r.exit+' '+$r.out+$r.err)
      Require ($r.out -match '(?m)^LIFECYCLE_BUSY reason=held_by_handle\s*$') ('output '+$r.out)
      Require (@(Get-RoStackEvents $fx|Where-Object {$_.kind -in @('spawn','graceful','runtime_guard','stop_process')}).Count -eq 0) 'something ran while the lock was held'
      Require ([IO.File]::Exists($fx.LockPath)) 'the held lock file was removed'
      Require (-not [IO.File]::Exists($fx.ResultPath)) 'a busy refusal must not overwrite the result file'
    }
  }
  Case 'Lock: Test-Path says the lock exists but the file is gone (race) -> treated as no lock, start succeeds' {
    $fx=Add-Fx (New-RoStackFixture -StackScript $StackScript -Scenario @{lock_testpath_true_once=$true})
    $r=Ok-Run $fx @('start');Require ($r.exit -eq 0) ('exit '+$r.exit+' '+$r.out+$r.err)
    Require (@(Get-RoStackEvents $fx 'testpath_lock_forced').Count -eq 1) 'the race injection did not fire'
    Require (@(Get-RoStackEvents $fx 'spawn'|Where-Object name -eq 'map').Count -eq 1) 'map should start'
  }
  Case 'Lock: a lock file held open by a handle that shares read/write/delete is still busy (the exclusive probe, not the later write, must catch it)' {
    $fx=Add-Fx (New-RoStackFixture -StackScript $StackScript)
    [IO.File]::WriteAllText($fx.LockPath,'')
    $h=[IO.File]::Open($fx.LockPath,[IO.FileMode]::Open,[IO.FileAccess]::ReadWrite,([IO.FileShare]::ReadWrite -bor [IO.FileShare]::Delete))
    try{$r=Ok-Run $fx @('start')}finally{$h.Dispose()}
    Require ($r.exit -eq 3 -and $r.out -match '(?m)^LIFECYCLE_BUSY reason=held_by_handle\s*$') ('exit '+$r.exit+' '+$r.out+$r.err)
    Require (@(Get-RoStackEvents $fx|Where-Object {$_.kind -in @('spawn','runtime_guard')}).Count -eq 0) 'launched while a handle held the lock'
    Require ([IO.File]::Exists($fx.LockPath)) 'the held lock file was removed'
  }
  Case 'Lock: Set-Content hits an IO error (file taken between check and write) -> LIFECYCLE_BUSY, exit 3, nothing launched' {
    $fx=Add-Fx (New-RoStackFixture -StackScript $StackScript -Scenario @{set_content_fail=$true})
    $r=Ok-Run $fx @('start')
    Require ($r.exit -eq 3 -and $r.out -match '(?m)^LIFECYCLE_BUSY') ('exit '+$r.exit+' '+$r.out+$r.err)
    Require (@(Get-RoStackEvents $fx|Where-Object {$_.kind -in @('spawn','runtime_guard')}).Count -eq 0) 'launched despite a failed lock write'
    Require (@(Get-RoStackEvents $fx 'set_content_failed').Count -eq 1) 'the failure injection did not fire'
  }
  Case 'Lock: a live owner still gives LIFECYCLE_BUSY mode/pid (exit 3); a dead owner is taken over' {
    $fx=Add-Fx (New-RoStackFixture -StackScript $StackScript)
    [IO.File]::WriteAllText($fx.LockPath,(ConvertTo-Json -InputObject ([ordered]@{mode='STARTING';pid=$PID;startedAt=1}) -Compress))
    $r=Ok-Run $fx @('start')
    Require ($r.exit -eq 3 -and $r.out -match "LIFECYCLE_BUSY mode=STARTING pid=$PID") ('live owner: '+$r.exit+' '+$r.out)
    $dead=Start-Process cmd.exe -ArgumentList '/c exit' -WindowStyle Hidden -PassThru -Wait
    [IO.File]::WriteAllText($fx.LockPath,(ConvertTo-Json -InputObject ([ordered]@{mode='STARTING';pid=$dead.Id;startedAt=1}) -Compress))
    $r=Ok-Run $fx @('start');Require ($r.exit -eq 0) ('stale owner: '+$r.exit+' '+$r.out+$r.err)
  }

  # ---- itemdb-identity (T36 3): read-only
  Case 'T36-3 itemdb-identity: STRICT/PRODUCTION with the marker unreadable -> prints marker=UNREADABLE and the frozen baseline, exit 0, 0 files changed, nothing launched' {
    $fx=Add-Fx (New-RoStackFixture -StackScript $StackScript -Protected)
    Set-RoStackScenario $fx @{production_root=$fx.Root;host_facts=@{root=$true;rathena_root=$true;task=$false;marker_state='UNREADABLE'}}
    $before=Get-RoStackTree $fx
    $r=Ok-Run $fx @('itemdb-identity')
    Require ($r.exit -eq 0) ('exit '+$r.exit+' '+$r.out+$r.err)
    Require ($r.out -match '(?m)^SLOT_IDENTITY=STRICT/PRODUCTION root=.* marker=UNREADABLE baseline_writes=FROZEN:marker_unreadable ') ('output '+$r.out)
    $diff=@(Compare-RoStackTree $before (Get-RoStackTree $fx));Require ($diff.Count -eq 0) ('files changed: '+($diff -join ','))
    Require (@(Get-RoStackEvents $fx|Where-Object {$_.kind -in @('spawn','graceful','runtime_guard','get_service','sql','git')}).Count -eq 0) 'identity action had side effects'
    Require (-not [IO.File]::Exists($fx.LockPath)) 'identity action must not take the lifecycle lock'
  }
  Case 'T36 itemdb-identity: ISOLATED -> exit 2; STRICT/UNCLASSIFIED -> exit 2; both read-only' {
    $fx=Add-Fx (New-RoStackFixture -StackScript $StackScript)
    $before=Get-RoStackTree $fx
    $r=Ok-Run $fx @('itemdb-identity');Require ($r.exit -eq 2 -and $r.out -match '(?m)^SLOT_IDENTITY=ISOLATED ') ('isolated '+$r.exit+' '+$r.out+$r.err)
    # A production host whose marker cannot be read is stricter, never looser.
    Set-RoStackScenario $fx @{host_facts=@{root=$true;rathena_root=$true;task=$true;marker_state='UNREADABLE'}}
    $r=Ok-Run $fx @('itemdb-identity');Require ($r.exit -eq 2 -and $r.out -match '(?m)^SLOT_IDENTITY=STRICT/UNCLASSIFIED ') ('strict '+$r.exit+' '+$r.out+$r.err)
    $diff=@(Compare-RoStackTree $before (Get-RoStackTree $fx));Require ($diff.Count -eq 0) ('files changed: '+($diff -join ','))
  }

  # ---- static: source-level contracts other tools rely on, and T17d for this file
  Case 'Static: exit 42 is outside every finally block, Start-Process -FilePath $path stays in the login/char path, no test-only parameters' {
    $tokens=$null;$errs=$null
    $ast=[Management.Automation.Language.Parser]::ParseFile($StackScript,[ref]$tokens,[ref]$errs)
    Require ($errs.Count -eq 0) 'parse errors'
    $exits=@($ast.FindAll({param($n)$n -is [Management.Automation.Language.ExitStatementAst] -and $n.Pipeline -and $n.Pipeline.Extent.Text -eq '42'},$true))
    Require ($exits.Count -ge 1) 'no exit 42'
    foreach($e in $exits){
      $p=$e.Parent
      while($p){
        if($p -is [Management.Automation.Language.TryStatementAst] -and $p.Finally -and $p.Finally.Extent.StartOffset -le $e.Extent.StartOffset -and $e.Extent.EndOffset -le $p.Finally.Extent.EndOffset){throw 'exit 42 sits inside a finally block'}
        $p=$p.Parent
      }
    }
    $text=[IO.File]::ReadAllText($StackScript)
    Require ($text -match 'Start-Process\s+-FilePath\s+\$path') 'Start-Process -FilePath $path missing (reconcile tool pins it)'
    Require ($text -notmatch '-HostFacts' -and $text -notmatch 'ProgramData\\GhostIsland') 'production code must not pass -HostFacts or name the marker path'
  }
}finally{
  foreach($h in $held){try{$h.Dispose()}catch{}}
  foreach($fx in $fixtures){try{Remove-RoStackFixture $fx}catch{}}
  $failed=@($results|Where-Object {-not $_.passed})
  $doc=[ordered]@{suite='itemdb-ro-stack';scope='Component subset (real ro-stack.ps1 under a recorder hook), not T1-T38 acceptance';stack_script=$StackScript;passed=@($results|Where-Object passed).Count;failed=$failed.Count;cases=$results}
  if($EvidencePath){[IO.File]::WriteAllText($EvidencePath,($doc|ConvertTo-Json -Depth 6),[Text.UTF8Encoding]::new($false))}
  $doc|ConvertTo-Json -Depth 6
  if($failed.Count){exit 1}
}
