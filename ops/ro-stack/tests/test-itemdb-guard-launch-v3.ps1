[CmdletBinding()]
param([string]$LibraryRoot,[string]$EvidencePath)
# I-41 guarded launch V3 integration: waivers, tickets, n1-suspend, promotion hand-off, lastlaunch, identity table
# (design 3.3, 2.6, 4.2, 4.4; T8b, T16, T19, T20, T20b, T20d, T20e, T25-12, T38). Real state libraries, fake child processes.
$ErrorActionPreference='Stop'
if(-not $LibraryRoot){$LibraryRoot=Split-Path -Parent $PSScriptRoot}
$results=[Collections.Generic.List[object]]::new()
function Require([bool]$Condition,[string]$Message){if(-not $Condition){throw $Message}}
function Case([string]$Name,[scriptblock]$Check){
  try{& $Check;$results.Add([pscustomobject]@{name=$Name;passed=$true;error=$null})}
  catch{$results.Add([pscustomobject]@{name=$Name;passed=$false;error=$_.Exception.Message;at=$_.ScriptStackTrace})}
}
function Expect-Code([string]$Code,[scriptblock]$Check){
  try{& $Check|Out-Null}catch{Require ($_.Exception.Message.StartsWith($Code)) ('wrong code: '+$_.Exception.Message+' (wanted '+$Code+')');return}
  throw ('missing error: '+$Code)
}
. (Join-Path $PSScriptRoot 'itemdb-guard-fixture.lib.ps1')
$roots=[Collections.Generic.List[string]]::new()
try{
  . (Join-Path $LibraryRoot 'itemdb-guard.lib.ps1')
  . (Join-Path $LibraryRoot 'restart-map.lib.ps1')
  . (Join-Path $LibraryRoot 'restart-map-itemdb.lib.ps1')
  $script:identity=$null;$script:clock=$null
  function Resolve-MapSlotIdentity {param([string]$RathenaRoot);return $script:identity}
  function Get-ItemDbNowUtc {if($null -ne $script:clock){return $script:clock};return [datetimeoffset]::UtcNow}
  function Put([string]$Path,[string]$Text){[IO.Directory]::CreateDirectory((Split-Path -Parent $Path))|Out-Null;[IO.File]::WriteAllText($Path,$Text,[Text.UTF8Encoding]::new($false))}
  function New-Env {
    param([int]$NativeMode=0,[int]$ConfMode=-1,[switch]$Registered,[switch]$NoPolicy,[string]$Marker='OK',[string]$Reason='PRODUCTION',[string]$Mode='STRICT',[switch]$Unprotected)
    if($ConfMode -lt 0){$ConfMode=$NativeMode}
    $root=New-GuardFixtureRoot;$roots.Add($root)
    $runtime=Join-Path $root '.local\ro-stack';$rathena=Join-Path $runtime 'rathena'
    Write-GuardFixtureRathena $rathena -NativeMode $ConfMode -RequiredFilesAnyway:($ConfMode -eq 0 -and $NativeMode -eq 2)
    [IO.Directory]::CreateDirectory((Join-Path $runtime 'logs'))|Out-Null
    $policy=Get-GuardFixturePolicy -NativeMode $NativeMode
    if(-not $NoPolicy -and -not $Unprotected){Write-ItemDbJson (Join-Path $runtime 'itemdb-guard-policy.json') $policy}
    $script:identity=New-GuardFixtureIdentity -Mode $Mode -Reason $Reason -Marker $Marker
    if($Unprotected){$script:identity.protected=$false}
    $e=[pscustomobject]@{root=$root;runtime=$runtime;rathena=$rathena;exe=(Join-Path $rathena 'map-server.exe');policy=$policy;out=(Join-Path $runtime 'logs\map.out.log');err=(Join-Path $runtime 'logs\map.err.log')}
    if($Registered){Write-GuardFixtureRegistration -Runtime $runtime -RathenaRoot $rathena -Policy $policy -ExePath $e.exe -WithSnapshot|Out-Null}
    return $e
  }
  function Good-Lines($e,[switch]$N1,[string]$RhMode='2',[string]$DropFile=$null){
    $chain=Get-MapItemDbChain -RathenaRoot $e.rathena
    $lines=@($chain.files|Where-Object {$_.has_body -and $_.rel -ne $DropFile}|ForEach-Object {"[Status]: Done reading '"+$_.static+"' entries in '"+$_.rel+"'"})
    if($N1){$lines+="[Status]: ITEMDB_HEALTH mode=$RhMode ok=1 size="+$chain.expected_size+" skipped=0 errors=0 clear=0 required_ok=1 elapsed_ms=1"}
    else{$lines+="[Status]: Loading '1' entries in 'db/re/item_noequip.txt'"}
    return $lines
  }
  $script:spawns=0;$script:kills=0;$script:created=0;$script:validated=0;$script:stdoutLines=@();$script:stderrLines=@()
  function Launch($e,[int]$Timeout=1500){
    $script:spawns=0;$script:kills=0;$script:created=0;$script:validated=0
    Put $e.out '';Put $e.err ''
    $spawn={
      $script:spawns++
      Put $e.out (($script:stdoutLines -join "`n")+"`n");Put $e.err $(if($script:stderrLines.Count){($script:stderrLines -join "`n")+"`n"}else{''})
      $c=[pscustomobject]@{Id=31415;HasExited=$false;StartTime=[datetime]::UtcNow}
      $c|Add-Member ScriptMethod Refresh {};$c|Add-Member ScriptMethod Kill {$script:kills++;$this.HasExited=$true}
      return $c
    }
    return Invoke-MapGuardedLaunch -Spawn $spawn -Runtime $e.runtime -RathenaRoot $e.rathena -ExePath $e.exe -StdoutPath $e.out -StderrPath $e.err -ProjectRoot $e.root `
      -OnCreated {param($c)$script:created++} -OnValidated {param($c)$script:validated++} -TimeoutMilliseconds $Timeout
  }
  function Audit-Actions($e){return @(@((Read-MapItemDbAuditChain -Runtime $e.runtime).records)|ForEach-Object {$_.value.action})}
  function Last-Audit($e,[string]$Action){$m=@(@((Read-MapItemDbAuditChain -Runtime $e.runtime).records)|Where-Object {$_.value.action -ceq $Action});if($m.Count){return $m[$m.Count-1].value};return $null}
  function Pending-Register($e){
    New-MapItemDbRegisterPending -Runtime $e.runtime -RathenaRoot $e.rathena -ExePath $e.exe -Identity $script:identity -Reason 'r' -ApprovedBy 'a' -ApprovalRef 'ref'|Out-Null
  }
  function Add-Items($e,[int]$Count){
    $body="Header:`n  Type: ITEM_DB`n  Version: 3`nBody:`n  - Id: 502`n    AegisName: Item_502`n    Name: Item 502`n"
    for($i=0;$i -lt $Count;$i++){$id=700+$i;$body+="  - Id: $id`n    AegisName: New_$id`n    Name: New $id`n"}
    Put (Join-Path $e.rathena 'db/re/item_db_etc.yml') $body
  }
  function Finish($e,$launch){
    return Complete-MapGuardedLaunch -Launch $launch -Runtime $e.runtime -RathenaRoot $e.rathena -ExePath $e.exe -CreationTicks 987654321
  }
  function Slot-Check($e){
    $slot=Get-MapItemDbSlot -Runtime $e.runtime -Identity $script:identity
    return [pscustomobject]@{slot=$slot;check=(Test-MapItemDbFiles -RathenaRoot $e.rathena -Slot $slot -ExePath $e.exe)}
  }
  function New-Waiver($e,[string[]]$Waive){
    $sc=Slot-Check $e
    return New-MapItemDbOverride -Runtime $e.runtime -Identity $script:identity -Slot $sc.slot -Check $sc.check -Waive $Waive -Reason 'r' -ApprovedBy 'a' -TtlMinutes 30
  }

  # ---- T38: identity never blocks a healthy start; it only decides what may be written
  $frozenTable=@(
    @{n='1 marker unreadable';m='UNREADABLE';r='PRODUCTION';warn='PRODUCTION_MARKER_UNREADABLE';frozen='PROMOTION_FROZEN:marker_unreadable'},
    @{n='2 marker invalid';m='INVALID';r='PRODUCTION';warn='PRODUCTION_MARKER_INVALID';frozen='PROMOTION_FROZEN:marker_invalid'},
    @{n='3 marker absent';m='ABSENT';r='PRODUCTION';warn='PRODUCTION_MARKER_ABSENT';frozen='PROMOTION_FROZEN:marker_absent'},
    @{n='4 identity error';m='OK';r='IDENTITY_ERROR';warn='IDENTITY_UNDETERMINED:FixtureException';frozen='PROMOTION_FROZEN:identity_error'},
    @{n='5 impersonation with copied policy and registration';m='OK';r='IMPERSONATION';warn='SLOT_LINKED_TO_PRODUCTION:x';frozen='PROMOTION_FROZEN:impersonation'}
  )
  Case 'T38 1-5: every STRICT reason starts a healthy registered map; REGISTER pending stays frozen; one IDENTITY_WARNING audit line; lastlaunch carries the identity' {
    foreach($t in $frozenTable){
      $e=New-Env -Registered;Add-Items $e 3;Pending-Register $e
      $script:identity=New-GuardFixtureIdentity -Marker $t.m -Reason $t.r -Warnings @($t.warn)
      $script:stdoutLines=Good-Lines $e;$script:stderrLines=@()
      $launch=Launch $e
      Require ($script:spawns -eq 1 -and $script:created -eq 1 -and $script:validated -eq 1 -and $launch.itemdb_ok) ($t.n+': did not start exactly once')
      $fin=Finish $e $launch
      Require (-not $fin.promotion.promoted -and $fin.promotion.code -ceq $t.frozen) ($t.n+': promotion '+$fin.promotion.code)
      Require ([IO.File]::Exists((Join-Path $e.runtime 'itemdb-pending.json'))) ($t.n+': pending deleted')
      Require (@((Audit-Actions $e)|Where-Object {$_ -ceq 'IDENTITY_WARNING'}).Count -eq 1) ($t.n+': identity warning audit count')
      $ll=Read-ItemDbJson (Join-Path $e.runtime 'itemdb-lastlaunch.json')
      Require ($ll.identity_mode -ceq 'STRICT' -and $ll.identity_reason -ceq $t.r -and @($ll.identity_warnings) -contains $t.warn -and $ll.verdict -ceq 'PASS') ($t.n+': lastlaunch identity fields')
    }
  }
  Case 'T38 6: a broken item_db is refused with an item_db code under every identity, never with an identity code' {
    foreach($t in $frozenTable){
      $e=New-Env -Registered
      Write-GuardFixtureFile $e.rathena 'db/item_db.yml' "Header:`n  Type: ITEM_DB`n  Version: 3`nFooter:`n  Imports:`n    - Path: db/re/item_db_usable.yml`n    - Path: db/re/item_db_equip.yml`n"
      $script:identity=New-GuardFixtureIdentity -Marker $t.m -Reason $t.r
      $script:stdoutLines=Good-Lines $e;$script:stderrLines=@()
      $msg=$null;try{Launch $e|Out-Null}catch{$msg=$_.Exception.Message}
      Require ($msg -and $msg.StartsWith('ITEMDB_IMPORTS_MISSING') -and $msg -notmatch 'MAP_SLOT_|IDENTITY') ($t.n+': '+$msg)
      Require ($script:spawns -eq 0) ($t.n+': spawned despite bad data')
    }
  }
  Case 'T38 7: impersonation without policy or registration stops at the B-class code, 0 spawns' {
    $e=New-Env -NoPolicy;$script:identity=New-GuardFixtureIdentity -Reason IMPERSONATION
    $script:stdoutLines=Good-Lines $e
    Expect-Code 'ITEMDB_POLICY_MISSING' {Launch $e}
    Require ($script:spawns -eq 0) 'spawned without policy'
  }
  Case 'T38 8 control: marker OK production identity starts, promotes the REGISTER pending and audits REGISTRATION_PROMOTED' {
    $e=New-Env -Registered;Add-Items $e 3;Pending-Register $e
    $script:stdoutLines=Good-Lines $e;$script:stderrLines=@()
    $launch=Launch $e;$fin=Finish $e $launch
    Require ($fin.promotion.promoted) ('not promoted: '+$fin.promotion.code)
    Require ([bool](Last-Audit $e 'REGISTRATION_PROMOTED') -and -not [IO.File]::Exists((Join-Path $e.runtime 'itemdb-pending.json'))) 'promotion records missing'
    $ll=Read-ItemDbJson (Join-Path $e.runtime 'itemdb-lastlaunch.json')
    Require ($ll.s7_basis -ceq 'PENDING' -and $ll.chain_sha256 -ceq $launch.check.chain.chain_sha256 -and $ll.pid -eq 31415 -and $ll.creation_ticks -eq 987654321 -and $ll.provisional -eq $false) 'lastlaunch fields'
    $again=Launch $e;Require ($again.check.s7_basis -ceq 'REGISTERED') 'next launch does not see the registration'
  }

  # ---- T16 protected-slot prerequisites and unprotected slots
  Case 'T16 1-3: protected slot without registration, without policy, or with an incomplete policy never spawns' {
    $e=New-Env;$script:stdoutLines=Good-Lines $e
    Expect-Code 'ITEMDB_NOT_REGISTERED' {Launch $e}
    $f=New-Env -NoPolicy -Reason UNCLASSIFIED;$script:stdoutLines=Good-Lines $f
    Expect-Code 'ITEMDB_POLICY_MISSING' {Launch $f}
    $g=New-Env -Registered;$p=Get-Content -LiteralPath (Join-Path $g.runtime 'itemdb-guard-policy.json') -Raw|ConvertFrom-Json;$p.PSObject.Properties.Remove('approved_baseline');Write-ItemDbJson (Join-Path $g.runtime 'itemdb-guard-policy.json') $p
    Expect-Code 'ITEMDB_POLICY_INCOMPLETE' {Launch $g}
    Require ($script:spawns -eq 0) 'a refused slot spawned'
  }
  Case 'T23b files changed without registration (grown, template-sized, shrunk) are refused by the launcher with 0 spawns and the registration is untouched' {
    $hdr="Header:`n  Type: ITEM_DB`n  Version: 3`n"
    $shapes=@(
      @{n='etc +8';apply={param($e)Add-Items $e 8}},
      @{n='usable replaced by a 2-entry template';apply={param($e)Put (Join-Path $e.rathena 'db/re/item_db_usable.yml') ($hdr+"Body:`n  - Id: 500`n    AegisName: Item_500`n    Name: Item 500`n  - Id: 501`n    AegisName: Tpl_501`n    Name: Tpl 501`n")}},
      @{n='equip entries removed';apply={param($e)Put (Join-Path $e.rathena 'db/re/item_db_equip.yml') ($hdr+"Body:`n")}})
    foreach($shape in $shapes){
      $e=New-Env -Registered
      $regBefore=[IO.File]::ReadAllText((Join-Path $e.runtime 'itemdb-registered.json'))
      & $shape.apply $e
      $script:stdoutLines=Good-Lines $e;$script:stderrLines=@()
      $msg=$null;try{Launch $e|Out-Null}catch{$msg=$_.Exception.Message}
      Require ($msg -and $msg -like '*ITEMDB_CHAIN_UNREGISTERED*') ($shape.n+': wrong failure: '+$msg)
      Require ($script:spawns -eq 0 -and $script:kills -eq 0) ($shape.n+': a process was created')
      Require (([IO.File]::ReadAllText((Join-Path $e.runtime 'itemdb-registered.json'))) -ceq $regBefore) ($shape.n+': registration changed')
    }
  }
  Case 'T16 4-5: unprotected ISOLATED slot starts twice, writes no guard state, and leaves pre-existing state bytes alone' {
    $e=New-Env -Unprotected -Mode ISOLATED -Marker ABSENT
    Put (Join-Path $e.runtime 'itemdb-audit.jsonl') 'not an audit chain';Put (Join-Path $e.runtime 'itemdb-registered.json') '{bad';Put (Join-Path $e.runtime 'itemdb-refused.json') 'zzz'
    $before=@('itemdb-audit.jsonl','itemdb-registered.json','itemdb-refused.json')|ForEach-Object {[IO.File]::ReadAllText((Join-Path $e.runtime $_))}
    $script:stdoutLines=Good-Lines $e;$script:stderrLines=@()
    for($i=0;$i -lt 2;$i++){$launch=Launch $e;Require ($launch.itemdb_ok -and $script:spawns -eq 1) ('unprotected launch '+$i);$fin=Finish $e $launch;Require (-not $fin.lastlaunch_written) 'unprotected lastlaunch written'}
    $after=@('itemdb-audit.jsonl','itemdb-registered.json','itemdb-refused.json')|ForEach-Object {[IO.File]::ReadAllText((Join-Path $e.runtime $_))}
    Require ((@($before) -join '|') -ceq (@($after) -join '|')) 'pre-existing state changed'
    $names=@([IO.Directory]::GetFiles($e.runtime)|ForEach-Object {[IO.Path]::GetFileName($_)})
    Require (@($names|Where-Object {$_ -like 'itemdb-*' -and $_ -notin @('itemdb-audit.jsonl','itemdb-registered.json','itemdb-refused.json')}).Count -eq 0 -and $names -notcontains 'itemdb-guard.lock') ('unprotected slot created guard files: '+($names -join ','))
  }

  # ---- T20 override at launch
  Case 'T20 launcher uses an override once: load errors waived, nothing becomes permanent, second start is refused with a refusal mark' {
    $e=New-Env -Registered
    $script:stdoutLines=Good-Lines $e;$script:stderrLines=@("[Error]: Occurred in file 'db/re/item_db_etc.yml'")
    $o=New-Waiver $e @('MAP_ITEMDB_LOAD_ERRORS')
    $regBefore=[IO.File]::ReadAllText((Join-Path $e.runtime 'itemdb-registered.json'))
    $launch=Launch $e
    Require ($launch.itemdb_ok -and $script:spawns -eq 1 -and $launch.override_id -ceq $o.id -and @($launch.waived) -contains 'MAP_ITEMDB_LOAD_ERRORS') 'override did not waive'
    $fin=Finish $e $launch
    $ll=Read-ItemDbJson (Join-Path $e.runtime 'itemdb-lastlaunch.json')
    Require ($ll.provisional -eq $true -and $ll.override_id -ceq $o.id -and @($ll.waived) -contains 'MAP_ITEMDB_LOAD_ERRORS') 'lastlaunch not provisional'
    Require ([IO.File]::ReadAllText((Join-Path $e.runtime 'itemdb-registered.json')) -ceq $regBefore -and @(Read-ItemDbRefusalList -Runtime $e.runtime).Count -eq 0) 'override changed registration/refusals'
    Expect-Code 'MAP_ITEMDB_LOAD_ERRORS' {Launch $e}
    Require ($script:kills -eq 1) 'second start without override was not killed'
    Require (@(Read-ItemDbRefusalList -Runtime $e.runtime).Count -eq 1) 'content failure did not leave a refusal mark'
    Expect-Code 'MAP_ITEMDB_REFUSED' {Launch $e}
    Require ($script:spawns -eq 0) 'refused key spawned again'
    New-Waiver $e @('MAP_ITEMDB_REFUSED','MAP_ITEMDB_LOAD_ERRORS')|Out-Null
    $third=Launch $e;Require ($third.itemdb_ok -and $script:spawns -eq 1) 'refusal-waiving override did not start'
    Require (@(Read-ItemDbRefusalList -Runtime $e.runtime).Count -eq 1) 'refusal mark was removed by an override'
  }
  Case 'T20 an override whose waiver does not cover the failing code does not rescue the start' {
    $e=New-Env -Registered
    $script:stdoutLines=Good-Lines $e;$script:stderrLines=@("[Error]: Occurred in file 'db/re/item_db_etc.yml'")
    New-Waiver $e @('ITEMDB_TOTAL_DROP')|Out-Null
    Expect-Code 'MAP_ITEMDB_LOAD_ERRORS' {Launch $e}
    Require ($script:kills -eq 1) 'child not killed'
  }
  Case 'T20b L-class I-41 waiver: a missing RD line is waivable under N1, a Native mode mismatch never is' {
    $e=New-Env -Registered -NativeMode 2
    $script:stdoutLines=Good-Lines $e -N1 -DropFile 'db/re/item_db_etc.yml';$script:stderrLines=@()
    Expect-Code 'MAP_ITEMDB_LINES_MISSING' {Launch $e}
    $f=New-Env -Registered -NativeMode 2
    $script:stdoutLines=Good-Lines $f -N1 -DropFile 'db/re/item_db_etc.yml'
    New-Waiver $f @('MAP_ITEMDB_LINES_MISSING')|Out-Null
    $ok=Launch $f;Require ($ok.itemdb_ok -and @($ok.waived) -contains 'MAP_ITEMDB_LINES_MISSING') 'waivable L code not waived'
    $g=New-Env -Registered -NativeMode 2
    $script:stdoutLines=Good-Lines $g -N1 -RhMode '0' -DropFile 'db/re/item_db_etc.yml'
    New-Waiver $g @('MAP_ITEMDB_LINES_MISSING')|Out-Null
    Expect-Code 'MAP_ITEMDB_NATIVE_GUARD_OFF' {Launch $g}
    Require ($script:kills -eq 1) 'native guard off was not killed'
  }
  Case 'T19 policy requires N1 and the new log reports mode 0: NATIVE_GUARD_OFF, kill, refusal mark' {
    $e=New-Env -Registered -NativeMode 2
    $script:stdoutLines=Good-Lines $e -N1 -RhMode '0';$script:stderrLines=@()
    Expect-Code 'MAP_ITEMDB_NATIVE_GUARD_OFF' {Launch $e}
    Require ($script:kills -eq 1 -and @(Read-ItemDbRefusalList -Runtime $e.runtime).Count -eq 1) 'kill/refusal missing'
  }

  # ---- T20d n1-suspend at launch
  Case 'T20d n1-suspend lets a mode-0 conf start repeatedly under a valid suspend; it never promotes and expires into a conf mismatch' {
    # The pending is created while Native is still configured at mode 2; the conf is then reverted to mode 0 (the N1 incident).
    $e=New-Env -Registered -NativeMode 2;Add-Items $e 2
    Pending-Register $e
    Write-GuardFixtureFile $e.rathena 'conf/battle_athena.conf' "item_db_health_mode: 0`nitem_db_required_files: db/re/item_db_usable.yml,db/re/item_db_equip.yml,db/re/item_db_etc.yml`n"
    $script:stdoutLines=Good-Lines $e -N1 -RhMode '0';$script:stderrLines=@()
    Expect-Code 'ITEMDB_GUARD_CONF_MISMATCH' {Launch $e}
    Require ($script:spawns -eq 0) 'mode-0 conf spawned without a suspend'
    $slot=Get-MapItemDbSlot -Runtime $e.runtime -Identity $script:identity
    $s=New-MapItemDbN1Suspend -Runtime $e.runtime -Identity $script:identity -Slot $slot -Reason 'r' -ApprovedBy 'a' -Hours 2
    for($i=0;$i -lt 2;$i++){
      $launch=Launch $e;Require ($launch.itemdb_ok -and $launch.n1_suspend_id -ceq $s.id) ('suspended start #'+$i)
      $fin=Finish $e $launch;Require (-not $fin.promotion.promoted -and $fin.promotion.code -ceq 'PROMOTION_SKIPPED:n1_suspend') ('suspend promoted: '+$fin.promotion.code)
      Require ((Read-ItemDbJson (Join-Path $e.runtime 'itemdb-lastlaunch.json')).n1_suspend_id -ceq $s.id) 'lastlaunch lacks suspend id'
    }
    Require (@((Audit-Actions $e)|Where-Object {$_ -ceq 'N1_SUSPEND_APPLIED'}).Count -eq 2) 'APPLIED audit count'
    Require ([IO.File]::Exists((Join-Path $e.runtime 'itemdb-n1-suspend.json')) -and [IO.File]::Exists((Join-Path $e.runtime 'itemdb-pending.json'))) 'suspend/pending consumed'
    $script:clock=[datetimeoffset]::UtcNow.AddMinutes(130)
    try{Expect-Code 'ITEMDB_GUARD_CONF_MISMATCH' {Launch $e}}finally{$script:clock=$null}
    Require ([IO.File]::Exists((Join-Path $e.runtime ('itemdb-n1-suspend.expired-'+$s.id+'.json')))) 'expired suspend not retired'
  }
  Case 'T20d restart-map preflight honours an active n1-suspend (mode-0 conf accepted) and refuses the same conf without one' {
    $e=New-Env -Registered -NativeMode 2
    Write-GuardFixtureFile $e.rathena 'conf/battle_athena.conf' "item_db_health_mode: 0`nitem_db_required_files: db/re/item_db_usable.yml,db/re/item_db_equip.yml,db/re/item_db_etc.yml`n"
    $pre={Test-RestartMapItemDbPreflight -Runtime $e.runtime -RathenaRoot $e.rathena -ExePath $e.exe -Identity $script:identity}
    Expect-Code 'ITEMDB_GUARD_CONF_MISMATCH' {& $pre}
    $slot=Get-MapItemDbSlot -Runtime $e.runtime -Identity $script:identity
    New-MapItemDbN1Suspend -Runtime $e.runtime -Identity $script:identity -Slot $slot -Reason 'r' -ApprovedBy 'a' -Hours 2|Out-Null
    $ok=& $pre
    Require ($ok.check.codes.Count -eq 0) ('preflight still refused under a suspend: '+($ok.check.codes -join '|'))
    Require ($ok.n1_suspend_active -eq $true) 'preflight did not report the suspend'
    $script:clock=[datetimeoffset]::UtcNow.AddMinutes(130)
    try{Expect-Code 'ITEMDB_GUARD_CONF_MISMATCH' {& $pre}}finally{$script:clock=$null}
  }

  # ---- tickets (T10 / T20e): lifecycle.lock held by restart-map, launcher admitted only by an audited ticket
  $script:holderTicks=0;$script:holderScript=''
  function Get-MapTicketHolderProcess {param([int]$ProcessId);[pscustomobject]@{Name='powershell.exe';CreationDate=[datetime]::new($script:holderTicks,[DateTimeKind]::Utc);CommandLine=('powershell.exe -NoProfile -File "'+$script:holderScript+'" -Action restart')}}
  function Fake-Holder($e){
    $script:holderTicks=[datetime]::UtcNow.AddMinutes(-2).Ticks
    $script:holderScript=[IO.Path]::GetFullPath((Join-Path $e.root 'ops\ro-stack\restart-map.ps1'))
  }
  function Issue($e,[string[]]$Waived=@(),[string]$Override=$null){
    $sc=Slot-Check $e;$check=$sc.check
    return New-MapLaunchTicket -Runtime $e.runtime -RunId ([guid]::NewGuid().ToString('N')) -HolderPid 4321 -HolderCreationTicks $script:holderTicks -ReceiptPath (Join-Path $e.runtime 'logs\receipt.json') -ChainSha256 $check.chain.chain_sha256 -ExeSha256 $check.exe_sha256 -GuardConfSha256 $check.guard.guard_conf_sha256 -OverrideId $Override -Waived $Waived -ExpiresUtc ([datetimeoffset]::UtcNow.AddMinutes(2))
  }
  Case 'T10 launcher under a restart-map ticket: DEPLOY pending accepted, ticket consumed and recorded, restart-map (not the launcher) promotes' {
    $e=New-Env -Registered;Add-Items $e 8
    $slot=Get-MapItemDbSlot -Runtime $e.runtime -Identity $script:identity
    $check=Test-MapItemDbFiles -RathenaRoot $e.rathena -Slot $slot -ExePath $e.exe -Manifest @{chain_sha256=(Get-MapItemDbChain -RathenaRoot $e.rathena).chain_sha256}
    New-MapItemDbPendingRecord -Runtime $e.runtime -Check $check -Origin DEPLOY -Receipt 'rcpt' -ApprovedBy 'a' -Reason 'deploy' -ApprovalRef 'rcpt' -ExpiresUtc ([datetimeoffset]::UtcNow.AddMinutes(10))|Out-Null
    Fake-Holder $e
    $t=Issue $e
    $hold=[IO.File]::Open((Join-Path $e.runtime 'lifecycle.lock'),'OpenOrCreate','ReadWrite','None')
    try{
      $script:stdoutLines=Good-Lines $e;$script:stderrLines=@()
      $launch=Launch $e
    }finally{$hold.Dispose()}
    Require ($launch.itemdb_ok -and $launch.ticket.ticket_id -ceq $t.ticket_id -and $script:spawns -eq 1) 'ticket launch failed'
    Require (Test-MapLaunchTicketUsed -Runtime $e.runtime -TicketId $t.ticket_id) 'ticket not consumed'
    $fin=Finish $e $launch
    Require ($null -eq $fin.promotion) 'launcher promoted a DEPLOY pending'
    $ll=Read-ItemDbJson (Join-Path $e.runtime 'itemdb-lastlaunch.json')
    Require ($ll.ticket_id -ceq $t.ticket_id -and $ll.restart_run_id -ceq $t.run_id -and $ll.s7_basis -ceq 'PENDING' -and @($ll.waived).Count -eq 0) 'lastlaunch ticket fields'
    $obs=[pscustomobject]@{check=$launch.check;load=$launch.load;slot=$launch.slot;waived=@($launch.waived);override_id=$launch.override_id;n1_suspend_id=$launch.n1_suspend_id;pid=31415;creation_ticks=1}
    $r=Complete-MapItemDbRegistration -Runtime $e.runtime -RathenaRoot $e.rathena -ExePath $e.exe -Origin DEPLOY -Observation $obs
    Require $r.promoted ('DEPLOY promotion failed: '+$r.code)
  }
  Case 'T10 restart-map promotes only on the lastlaunch of ITS ticket: another ticket times out softly, the right one promotes' {
    $e=New-Env -Registered;Add-Items $e 8
    $slot=Get-MapItemDbSlot -Runtime $e.runtime -Identity $script:identity
    $check=Test-MapItemDbFiles -RathenaRoot $e.rathena -Slot $slot -ExePath $e.exe -Manifest @{chain_sha256=(Get-MapItemDbChain -RathenaRoot $e.rathena).chain_sha256}
    New-MapItemDbPendingRecord -Runtime $e.runtime -Check $check -Origin DEPLOY -Receipt 'rcpt' -ApprovedBy 'a' -Reason 'deploy' -ApprovalRef 'rcpt' -ExpiresUtc ([datetimeoffset]::UtcNow.AddMinutes(10))|Out-Null
    Fake-Holder $e
    $t=Issue $e
    $hold=[IO.File]::Open((Join-Path $e.runtime 'lifecycle.lock'),'OpenOrCreate','ReadWrite','None')
    try{$script:stdoutLines=Good-Lines $e;$script:stderrLines=@();$launch=Launch $e}finally{$hold.Dispose()}
    Finish $e $launch|Out-Null
    $regBefore=[IO.File]::ReadAllText((Join-Path $e.runtime 'itemdb-registered.json'))
    $stale=Complete-RestartDeployPromotion -Runtime $e.runtime -RathenaRoot $e.rathena -ExePath $e.exe -Identity $script:identity -TicketId ('f'*32) -Load $launch.load -Watch ([Diagnostics.Stopwatch]::StartNew()) -TimeoutMilliseconds 1200
    Require (-not $stale.promoted -and $stale.code -ceq 'PROMOTION_SKIPPED:lastlaunch_timeout') ('a foreign ticket was accepted: '+($stale|ConvertTo-Json -Compress))
    Require (([IO.File]::ReadAllText((Join-Path $e.runtime 'itemdb-registered.json'))) -ceq $regBefore -and [IO.File]::Exists((Join-Path $e.runtime 'itemdb-pending.json'))) 'a skipped promotion changed the registration or dropped the pending'
    $ok=Complete-RestartDeployPromotion -Runtime $e.runtime -RathenaRoot $e.rathena -ExePath $e.exe -Identity $script:identity -TicketId $t.ticket_id -Load $launch.load -Watch ([Diagnostics.Stopwatch]::StartNew()) -TimeoutMilliseconds 4000
    Require ($ok.promoted -and $ok.attempts -eq 1) ('own ticket did not promote: '+($ok|ConvertTo-Json -Compress))
  }
  Case 'verdict deadline: explicit value wins, a protected slot uses its policy, an unprotected slot without policy gets 30 s (not a few seconds)' {
    $prot=[pscustomobject]@{protected=$true;policy=[pscustomobject]@{verdict_timeout_ms=45000}}
    $unprot=[pscustomobject]@{protected=$false;policy=$null}
    Require ((Get-MapItemDbVerdictTimeoutMs -Slot $prot -ExplicitMilliseconds 1500) -eq 1500) 'explicit value ignored'
    Require ((Get-MapItemDbVerdictTimeoutMs -Slot $prot) -eq 45000) 'protected slot did not use its policy'
    Require ((Get-MapItemDbVerdictTimeoutMs -Slot $unprot) -eq 30000) 'unprotected slot default is not 30 s'
    Require ((Get-MapItemDbVerdictTimeoutMs -Slot ([pscustomobject]@{protected=$true;policy=$null})) -eq 30000) 'protected slot without policy default is not 30 s'
  }
  Case 'T10 an invalid lastlaunch file is reported as lastlaunch_error, not as a timeout, and promotes nothing' {
    $e=New-Env -Registered
    Put (Join-Path $e.runtime 'itemdb-lastlaunch.json') '{ this is not json'
    $load=New-MapItemDbLoadState -Chain (Get-MapItemDbChain -RathenaRoot $e.rathena)
    $r=Complete-RestartDeployPromotion -Runtime $e.runtime -RathenaRoot $e.rathena -ExePath $e.exe -Identity $script:identity -TicketId ('e'*32) -Load $load -Watch ([Diagnostics.Stopwatch]::StartNew()) -TimeoutMilliseconds 1200
    Require (-not $r.promoted -and $r.code -ceq 'PROMOTION_SKIPPED:lastlaunch_error') ('wrong code: '+($r|ConvertTo-Json -Compress))
  }
  Case 'T20e ticket carries the waiver restart-map consumed: launcher applies exactly those codes and records a provisional start' {
    $e=New-Env -Registered;Fake-Holder $e
    $script:stdoutLines=Good-Lines $e;$script:stderrLines=@("[Error]: Occurred in file 'db/re/item_db_etc.yml'")
    $oid=('c'*32);$t=Issue $e -Waived @('MAP_ITEMDB_LOAD_ERRORS') -Override $oid
    $hold=[IO.File]::Open((Join-Path $e.runtime 'lifecycle.lock'),'OpenOrCreate','ReadWrite','None')
    try{$launch=Launch $e}finally{$hold.Dispose()}
    Require ($launch.itemdb_ok -and @($launch.waived) -contains 'MAP_ITEMDB_LOAD_ERRORS' -and $launch.override_id -ceq $oid) 'ticket waiver not applied'
    Finish $e $launch|Out-Null
    $ll=Read-ItemDbJson (Join-Path $e.runtime 'itemdb-lastlaunch.json');Require ($ll.provisional -eq $true -and $ll.override_id -ceq $oid) 'not provisional'
  }
  Case 'T20e ticket without a waiver does not forgive a load error (the launcher only trusts what the ticket names)' {
    $e=New-Env -Registered;Fake-Holder $e
    $script:stdoutLines=Good-Lines $e;$script:stderrLines=@("[Error]: Occurred in file 'db/re/item_db_etc.yml'")
    Issue $e|Out-Null
    $hold=[IO.File]::Open((Join-Path $e.runtime 'lifecycle.lock'),'OpenOrCreate','ReadWrite','None')
    try{Expect-Code 'MAP_ITEMDB_LOAD_ERRORS' {Launch $e}}finally{$hold.Dispose()}
  }
  Case 'T25 a refusal under a ticket reports the restart run and ticket id to the caller (the launcher logs them for restart-map)' {
    $e=New-Env -Registered;Fake-Holder $e
    $script:stdoutLines=Good-Lines $e;$script:stderrLines=@("[Error]: Occurred in file 'db/re/item_db_etc.yml'")
    $t=Issue $e
    $hold=[IO.File]::Open((Join-Path $e.runtime 'lifecycle.lock'),'OpenOrCreate','ReadWrite','None')
    $caught=$null
    try{Launch $e|Out-Null}catch{$caught=$_}finally{$hold.Dispose()}
    Require ($caught -and $caught.Exception.Message -like 'MAP_ITEMDB_LOAD_ERRORS*') 'the launch was not refused for load errors'
    Require ($caught.Exception.Data['itemdb_restart_run'] -ceq $t.run_id -and $caught.Exception.Data['itemdb_ticket_id'] -ceq $t.ticket_id -and $caught.Exception.Data['itemdb_key']) 'refusal lost the ticket correlation data'
    $f=New-Env -Registered
    $script:stdoutLines=Good-Lines $f;$script:stderrLines=@("[Error]: Occurred in file 'db/re/item_db_etc.yml'")
    $none=$null;try{Launch $f|Out-Null}catch{$none=$_}
    Require ($none -and -not $none.Exception.Data['itemdb_restart_run']) 'a launch without a ticket must not claim a restart run'
  }
  Case 'T8e a verdict that already passed stands even if the child has exited by the time it is looked at' {
    $e=New-Env -Registered
    $script:stdoutLines=Good-Lines $e;$script:stderrLines=@()
    $script:spawns=0;$script:validated=0
    Put $e.out '';Put $e.err ''
    $spawn={
      $script:spawns++
      Put $e.out (($script:stdoutLines -join "`n")+"`n")
      $c=[pscustomobject]@{Id=31416;HasExited=$true;StartTime=[datetime]::UtcNow}
      $c|Add-Member ScriptMethod Refresh {};$c|Add-Member ScriptMethod Kill {throw 'a passed map must not be killed'}
      return $c
    }
    $r=Invoke-MapGuardedLaunch -Spawn $spawn -Runtime $e.runtime -RathenaRoot $e.rathena -ExePath $e.exe -StdoutPath $e.out -StderrPath $e.err -ProjectRoot $e.root -OnCreated {param($c)} -OnValidated {param($c)$script:validated++} -TimeoutMilliseconds 1500
    Require ($r.itemdb_ok -and $script:validated -eq 1 -and $script:spawns -eq 1) 'a passed verdict was thrown away because the process had exited'
  }
  Case 'T20b MAP_ITEMDB_HARD_ERROR is waivable under N1 only when the waiver names it' {
    $e=New-Env -Registered -NativeMode 2
    $script:stdoutLines=Good-Lines $e -N1;$script:stderrLines=@('[Error]: ITEMDB_DEGRADED reason=fixture')
    Expect-Code 'MAP_ITEMDB_HARD_ERROR' {Launch $e}
    $f=New-Env -Registered -NativeMode 2
    $script:stdoutLines=Good-Lines $f -N1;$script:stderrLines=@('[Error]: ITEMDB_DEGRADED reason=fixture')
    New-Waiver $f @('MAP_ITEMDB_HARD_ERROR')|Out-Null
    $ok=Launch $f;Require ($ok.itemdb_ok -and @($ok.waived) -contains 'MAP_ITEMDB_HARD_ERROR') 'named hard-error waiver not applied'
  }
  Case 'T25 11/3: ticket hashes that no longer match the disk, a reused ticket and forged waiver codes all stay BUSY/invalid with 0 spawns' {
    $e=New-Env -Registered;Fake-Holder $e;$script:stdoutLines=Good-Lines $e;$script:stderrLines=@()
    Issue $e|Out-Null;Add-Items $e 1
    $hold=[IO.File]::Open((Join-Path $e.runtime 'lifecycle.lock'),'OpenOrCreate','ReadWrite','None')
    try{
      Expect-Code 'MAP_LAUNCH_LIFECYCLE_BUSY:handle' {Launch $e}
      Require ($script:spawns -eq 0 -and [IO.File]::Exists((Join-Path $e.runtime 'map-launch-ticket.json'))) 'mismatching ticket spawned or was consumed'
    }finally{$hold.Dispose()}
    $f=New-Env -Registered;Fake-Holder $f;$script:stdoutLines=Good-Lines $f
    Issue $f|Out-Null
    $hold2=[IO.File]::Open((Join-Path $f.runtime 'lifecycle.lock'),'OpenOrCreate','ReadWrite','None')
    try{
      Launch $f|Out-Null
      Expect-Code 'MAP_LAUNCH_LIFECYCLE_BUSY:handle' {Launch $f}
      Require ($script:spawns -eq 0) 'ticket reused'
    }finally{$hold2.Dispose()}
    $g=New-Env -Registered;Fake-Holder $g;$script:stdoutLines=Good-Lines $g
    Issue $g -Waived @('ITEMDB_POLICY_MISSING')|Out-Null
    $hold3=[IO.File]::Open((Join-Path $g.runtime 'lifecycle.lock'),'OpenOrCreate','ReadWrite','None')
    try{Expect-Code 'MAP_LAUNCH_TICKET_WAIVE_INVALID' {Launch $g};Require ($script:spawns -eq 0) 'forged waiver spawned'}finally{$hold3.Dispose()}
  }

  # ---- hand-off order and promotion deferral
  Case 'T25-12 REGISTER promotion deferred while another process holds the guard: lastlaunch still written, pending kept, next call promotes' {
    $e=New-Env -Registered;Add-Items $e 3;Pending-Register $e
    $script:stdoutLines=Good-Lines $e;$script:stderrLines=@()
    $launch=Launch $e
    $held=Enter-ItemDbGuardShared -Runtime $e.runtime
    try{$fin=Finish $e $launch}finally{Exit-ItemDbGuard -Handle $held}
    Require (-not $fin.promotion.promoted -and $fin.promotion.code -ceq 'PROMOTION_DEFERRED_BUSY' -and $fin.lastlaunch_written) ('deferred result: '+$fin.promotion.code)
    Require ([IO.File]::Exists((Join-Path $e.runtime 'itemdb-pending.json'))) 'pending lost'
    $fin2=Finish $e $launch;Require $fin2.promotion.promoted 'second call did not promote'
  }
  Case 'T25-2 lastlaunch is written only after every guard handle is closed' {
    $e=New-Env -Registered
    $script:stdoutLines=Good-Lines $e;$script:stderrLines=@()
    $orig=${function:Write-MapItemDbLastLaunch};$script:guardFreeAtWrite=$null
    function Write-MapItemDbLastLaunch {param([string]$Runtime,$Value)
      $script:guardFreeAtWrite=$false;$h=$null
      try{$h=Enter-ItemDbGuardExclusive -Runtime $Runtime;$script:guardFreeAtWrite=$true}catch{}finally{if($h){Exit-ItemDbGuard -Handle $h}}
      & $orig -Runtime $Runtime -Value $Value}
    try{$launch=Launch $e;Finish $e $launch|Out-Null}finally{Remove-Item Function:\Write-MapItemDbLastLaunch}
    Require ($script:guardFreeAtWrite -eq $true) 'lastlaunch written while a guard handle was still held'
  }
  Case 'verdict timeout comes from the policy when no explicit timeout is given' {
    $e=New-Env -Registered;$p=Read-ItemDbJson (Join-Path $e.runtime 'itemdb-guard-policy.json');$p.verdict_timeout_ms=300;Write-ItemDbJson (Join-Path $e.runtime 'itemdb-guard-policy.json') $p
    $script:stdoutLines=@();$script:stderrLines=@()
    $w=[Diagnostics.Stopwatch]::StartNew()
    Expect-Code 'MAP_ITEMDB_VERDICT_TIMEOUT' {Launch $e 0}
    Require ($w.ElapsedMilliseconds -lt 3000 -and $script:kills -eq 1) ('policy timeout ignored: '+$w.ElapsedMilliseconds)
    Require (@(Read-ItemDbRefusalList -Runtime $e.runtime).Count -eq 0) 'a timeout left a refusal mark'
  }
}finally{
  foreach($r in $roots){try{Remove-GuardFixtureRoot $r}catch{}}
  $failed=@($results|Where-Object {-not $_.passed})
  $doc=[ordered]@{suite='itemdb-launch-v3';scope='Component subset, not T1-T38 acceptance';passed=@($results|Where-Object passed).Count;failed=$failed.Count;cases=$results}
  if($EvidencePath){[IO.File]::WriteAllText($EvidencePath,($doc|ConvertTo-Json -Depth 6),[Text.UTF8Encoding]::new($false))}
  $doc|ConvertTo-Json -Depth 6
  if($failed.Count){exit 1}
}
