[CmdletBinding()]
param([string]$LibraryRoot,[string]$EvidencePath)
# I-41 registration flows: promotion, R1/R3 pending, R2 from a running map, R4 restore, snapshots, production marker
# (design 2.6, 4.3, 2.0.3; T10 part, T21, T33, T35, T25-12). Fixture roots only; no host, DB, scheduler or rathena.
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
  $script:identity=$null
  # Identity is a fixture value everywhere; promotion re-resolves it through this seam.
  function Resolve-MapSlotIdentity {param([string]$RathenaRoot);return $script:identity}
  function Put([string]$Path,[string]$Text){[IO.Directory]::CreateDirectory((Split-Path -Parent $Path))|Out-Null;[IO.File]::WriteAllText($Path,$Text,[Text.UTF8Encoding]::new($false))}
  function New-Env {
    param([int]$Extra=0,[int]$NativeMode=0,[switch]$Registered,[switch]$NoPolicy,[string]$Marker='OK',[string]$Reason='PRODUCTION')
    $root=New-GuardFixtureRoot;$roots.Add($root)
    $rathena=Join-Path $root 'rathena';$runtime=Join-Path $root 'state'
    Write-GuardFixtureRathena $rathena -ExtraEtc $Extra -NativeMode $NativeMode
    [IO.Directory]::CreateDirectory($runtime)|Out-Null
    $policy=Get-GuardFixturePolicy -NativeMode $NativeMode
    if(-not $NoPolicy){Write-ItemDbJson (Join-Path $runtime 'itemdb-guard-policy.json') $policy}
    $script:identity=New-GuardFixtureIdentity -Marker $Marker -Reason $Reason
    $e=[pscustomobject]@{root=$root;rathena=$rathena;runtime=$runtime;policy=$policy;exe=(Join-Path $rathena 'map-server.exe');identity=$script:identity}
    if($Registered){Write-GuardFixtureRegistration -Runtime $runtime -RathenaRoot $rathena -Policy $policy -ExePath $e.exe -WithSnapshot|Out-Null}
    return $e
  }
  function Add-Items($e,[int]$Count){
    $body="Header:`n  Type: ITEM_DB`n  Version: 3`nBody:`n  - Id: 502`n    AegisName: Item_502`n    Name: Item 502`n"
    for($i=0;$i -lt $Count;$i++){$id=700+$i;$body+="  - Id: $id`n    AegisName: New_$id`n    Name: New $id`n"}
    Put (Join-Path $e.rathena 'db/re/item_db_etc.yml') $body
  }
  function Slot($e){return Get-MapItemDbSlot -Runtime $e.runtime -Identity $script:identity}
  function Check($e,$slot=$null,$manifest=$null){
    if($null -eq $slot){$slot=Slot $e}
    if($manifest){return Test-MapItemDbFiles -RathenaRoot $e.rathena -Slot $slot -ExePath $e.exe -Manifest $manifest}
    return Test-MapItemDbFiles -RathenaRoot $e.rathena -Slot $slot -ExePath $e.exe
  }
  function Obs($e,[string[]]$Waived=@(),[string]$N1Suspend=$null,[string]$RhMode='2'){
    $slot=Slot $e;$check=Check $e $slot
    $nativeRequired=if($slot.policy){[int]$slot.policy.native_mode_required}else{0}
    $load=New-MapItemDbLoadState -Chain $check.chain -NativeModeRequired $nativeRequired -EffectiveMode $check.guard.mode -ErrLinesMax 0
    $lines=@($check.chain.files|Where-Object has_body|ForEach-Object {"[Status]: Done reading '"+$_.static+"' entries in '"+$_.rel+"'"})
    if($nativeRequired -eq 2){$lines+="[Status]: ITEMDB_HEALTH mode=$RhMode ok=1 size="+$check.expected_size+" skipped=0 errors=0 clear=0 required_ok=1 elapsed_ms=1"}
    else{$lines+="[Status]: Loading '1' entries in 'db/re/item_noequip.txt'"}
    [void](Update-MapItemDbLoad -State $load -StdoutLines $lines)
    return [pscustomobject]@{check=$check;load=$load;slot=$slot;waived=@($Waived);override_id=$null;n1_suspend_id=$N1Suspend;pid=4242;creation_ticks=123456789}
  }
  function Audit-Actions($e){return @(@((Read-MapItemDbAuditChain -Runtime $e.runtime).records)|ForEach-Object {$_.value.action})}
  function Last-Audit($e,[string]$Action){$m=@(@((Read-MapItemDbAuditChain -Runtime $e.runtime).records)|Where-Object {$_.value.action -ceq $Action});if($m.Count){return $m[$m.Count-1].value};return $null}
  function Pending-Deploy($e,$slot=$null,[switch]$AllowDrop,[switch]$ApproveBaseline,$ErrLines=$null,[datetimeoffset]$Expires=([datetimeoffset]::UtcNow.AddMinutes(10))){
    if($null -eq $slot){$slot=Slot $e}
    $c=Check $e $slot (@{chain_sha256=(Get-MapItemDbChain -RathenaRoot $e.rathena).chain_sha256;allow_item_count_drop=[bool]$AllowDrop})
    return New-MapItemDbPendingRecord -Runtime $e.runtime -Check $c -Origin DEPLOY -Receipt 'deploy-receipt' -ApprovedBy 'fixture' -Reason 'fixture deploy' -ApprovalRef 'deploy-receipt' -ExpiresUtc $Expires -AllowItemCountDrop:$AllowDrop -ApproveBaseline:$ApproveBaseline -ApproveErrLines $ErrLines
  }
  function Promote($e,$obs,[string]$Origin){
    return Complete-MapItemDbRegistration -Runtime $e.runtime -RathenaRoot $e.rathena -ExePath $e.exe -Origin $Origin -Observation $obs
  }

  # ---- promotion (2.6)
  Case 'T10 DEPLOY promotion writes registration, snapshot, audit and removes pending' {
    $e=New-Env -Registered;Add-Items $e 8
    Pending-Deploy $e|Out-Null
    $obs=Obs $e;Require ($obs.check.s7_basis -ceq 'PENDING') ('S7 basis should be PENDING, got '+$obs.check.s7_basis)
    $r=Promote $e $obs 'DEPLOY'
    Require ($r.promoted -and $r.chain_sha256 -ceq $obs.check.chain.chain_sha256) ('not promoted: '+$r.code)
    $reg=Read-ItemDbJson (Join-Path $e.runtime 'itemdb-registered.json')
    Require ($reg.chain_sha256 -ceq $obs.check.chain.chain_sha256 -and $reg.origin -ceq 'DEPLOY' -and $reg.expected_size -eq $obs.check.expected_size) 'registration wrong'
    Require (-not [IO.File]::Exists((Join-Path $e.runtime 'itemdb-pending.json'))) 'pending not removed'
    Require ([IO.File]::Exists((Join-Path $e.runtime ('itemdb-registered\'+$reg.chain_sha256+'\meta.json')))) 'snapshot meta missing'
    foreach($f in $obs.check.chain.files){Require ((Get-FileHash -LiteralPath (Join-Path $e.runtime ('itemdb-registered\'+$reg.chain_sha256+'\files\'+$f.rel.Replace('/','\'))) -Algorithm SHA256).Hash -ceq $f.sha256) ('snapshot file differs: '+$f.rel)}
    $a=Last-Audit $e 'REGISTRATION_PROMOTED'
    Require ($a -and $a.chain_sha256 -ceq $reg.chain_sha256 -and $a.expected_size -eq $reg.expected_size -and $a.id_set_sha256 -ceq $reg.id_set_sha256 -and $a.approved_baseline.size -eq 4) 'promotion audit incomplete'
    Require ((Get-MapItemDbSlot -Runtime $e.runtime -Identity $script:identity).registration.chain_sha256 -ceq $reg.chain_sha256) 'new registration not loadable'
    Require ((Check $e).s7_basis -ceq 'REGISTERED') 'S7 basis after promotion is not REGISTERED'
  }
  Case 'promotion is refused (pending kept) when the launch used a waiver or an n1-suspend' {
    $e=New-Env -Registered;Add-Items $e 2;Pending-Deploy $e|Out-Null
    $r1=Promote $e (Obs $e -Waived @('MAP_ITEMDB_LOAD_ERRORS')) 'DEPLOY'
    Require (-not $r1.promoted -and $r1.code -ceq 'PROMOTION_SKIPPED:waived') ('waiver promoted: '+$r1.code)
    $r2=Promote $e (Obs $e -N1Suspend ('a'*32)) 'DEPLOY'
    Require (-not $r2.promoted -and $r2.code -ceq 'PROMOTION_SKIPPED:n1_suspend') ('suspend promoted: '+$r2.code)
    Require ([IO.File]::Exists((Join-Path $e.runtime 'itemdb-pending.json')) -and -not (Last-Audit $e 'REGISTRATION_PROMOTED')) 'refusal changed state'
  }
  Case 'T38 promotion is frozen with the reason when identity or marker forbids baseline writes' {
    foreach($c in @(@{marker='ABSENT';reason='PRODUCTION';want='PROMOTION_FROZEN:marker_absent'},@{marker='UNREADABLE';reason='PRODUCTION';want='PROMOTION_FROZEN:marker_unreadable'},@{marker='INVALID';reason='PRODUCTION';want='PROMOTION_FROZEN:marker_invalid'},@{marker='OK';reason='IDENTITY_ERROR';want='PROMOTION_FROZEN:identity_error'},@{marker='OK';reason='IMPERSONATION';want='PROMOTION_FROZEN:impersonation'})){
      $e=New-Env -Registered;Add-Items $e 2;Pending-Deploy $e|Out-Null
      $obs=Obs $e
      $script:identity=New-GuardFixtureIdentity -Marker $c.marker -Reason $c.reason
      $r=Promote $e $obs 'DEPLOY'
      Require (-not $r.promoted -and $r.code -ceq $c.want) ($c.marker+'/'+$c.reason+': '+$r.code)
      Require ([IO.File]::Exists((Join-Path $e.runtime 'itemdb-pending.json'))) 'frozen promotion deleted pending'
    }
  }
  Case 'promotion refuses a chain that no longer equals the pending, an expired or unverified pending, and a wrong origin' {
    $e=New-Env -Registered;Add-Items $e 2;Pending-Deploy $e|Out-Null;$obs=Obs $e
    Add-Items $e 5
    $r=Promote $e $obs 'DEPLOY';Require (-not $r.promoted -and $r.code -ceq 'PROMOTION_SKIPPED:chain_changed') ('changed disk: '+$r.code)
    $f=New-Env -Registered;Add-Items $f 2;$p=Pending-Deploy $f;$obsF=Obs $f
    $r=Promote $f $obsF 'REGISTER';Require (-not $r.promoted -and $r.code -ceq 'PROMOTION_SKIPPED:pending_origin') ('origin: '+$r.code)
    $g=New-Env -Registered;Add-Items $g 2;Pending-Deploy $g -Expires ([datetimeoffset]::UtcNow.AddSeconds(2))|Out-Null;$obsG=Obs $g
    Start-Sleep -Milliseconds 2500
    $r=Promote $g $obsG 'DEPLOY';Require (-not $r.promoted -and $r.code -like 'PROMOTION_SKIPPED:pending*') ('expired: '+$r.code)
    $h=New-Env -Registered;Add-Items $h 2;Pending-Deploy $h|Out-Null;$obsH=Obs $h
    [IO.File]::Delete((Join-Path $h.runtime 'itemdb-pending.json'))
    $r=Promote $h $obsH 'DEPLOY';Require (-not $r.promoted -and $r.code -like 'PROMOTION_SKIPPED:pending*') ('no pending: '+$r.code)
  }
  Case 'promotion refuses a launch whose verdict is not PASS or whose check still carries codes, an unprotected slot, and a stale observation chain' {
    $e=New-Env -Registered;Add-Items $e 2;Pending-Deploy $e|Out-Null
    $o1=Obs $e;$o1.load.verdict='FAIL'
    $r=Promote $e $o1 'DEPLOY';Require (-not $r.promoted -and $r.code -ceq 'PROMOTION_SKIPPED:verdict') ('verdict: '+$r.code)
    $o2=Obs $e;$o2.check.codes.Add('ITEMDB_TOTAL_DROP')
    $r=Promote $e $o2 'DEPLOY';Require (-not $r.promoted -and $r.code -ceq 'PROMOTION_SKIPPED:verdict') ('codes: '+$r.code)
    $o3=Obs $e
    $script:identity=New-GuardFixtureIdentity -Mode ISOLATED;$script:identity.protected=$false
    $r=Promote $e $o3 'DEPLOY';Require (-not $r.promoted -and $r.code -ceq 'PROMOTION_SKIPPED:unprotected') ('unprotected: '+$r.code)
    $script:identity=New-GuardFixtureIdentity
    $f=New-Env -Registered;$stale=Obs $f
    Add-Items $f 2;Pending-Deploy $f|Out-Null
    $r=Promote $f $stale 'DEPLOY';Require (-not $r.promoted -and $r.code -ceq 'PROMOTION_SKIPPED:chain_changed') ('stale observation: '+$r.code)
    Require ([IO.File]::Exists((Join-Path $e.runtime 'itemdb-pending.json')) -and [IO.File]::Exists((Join-Path $f.runtime 'itemdb-pending.json'))) 'refusal deleted a pending'
  }
  Case 'snapshot save verifies every copied file against the chain hash and leaves no directory on mismatch' {
    $e=New-Env -Registered
    $chain=Get-MapItemDbChain -RathenaRoot $e.rathena
    $bad=[pscustomobject]@{chain_sha256=('e'*64);ids=@($chain.ids);files=@($chain.files|ForEach-Object {[pscustomobject]@{rel=$_.rel;sha256=$(if($_.rel -like '*etc*'){'0'*64}else{$_.sha256})}})}
    Expect-Code 'SNAPSHOT_COPY_MISMATCH' {Save-MapItemDbSnapshot -Runtime $e.runtime -RathenaRoot $e.rathena -Chain $bad -Record ([pscustomobject]@{x=1})}
    $left=@([IO.Directory]::GetDirectories((Join-Path $e.runtime 'itemdb-registered')))
    Require ($left.Count -eq 1) ('failed snapshot left directories: '+$left.Count)
  }
  Case 'T25-12 promotion cannot take the exclusive guard while a launcher holds it shared: deferred, pending kept' {
    $e=New-Env -Registered;Add-Items $e 2;Pending-Deploy $e|Out-Null;$obs=Obs $e
    $shared=Enter-ItemDbGuardShared -Runtime $e.runtime
    try{$r=Promote $e $obs 'DEPLOY'}finally{Exit-ItemDbGuard -Handle $shared}
    Require (-not $r.promoted -and $r.code -ceq 'PROMOTION_DEFERRED_BUSY') ('busy: '+$r.code)
    Require ([IO.File]::Exists((Join-Path $e.runtime 'itemdb-pending.json'))) 'pending lost'
    $r2=Promote $e $obs 'DEPLOY';Require $r2.promoted 'next attempt after release should promote'
  }
  Case 'N1 policy: promotion requires the Native health line to report mode 2' {
    $e=New-Env -Registered -NativeMode 2;Add-Items $e 2;Pending-Deploy $e|Out-Null
    # L already refuses mode 0 at launch; promotion re-checks the Native line itself (defence in depth).
    $weak=Obs $e;$weak.load.rh['mode']='0'
    $r=Promote $e $weak 'DEPLOY'
    Require (-not $r.promoted -and $r.code -ceq 'PROMOTION_SKIPPED:native_mode') ('mode 0 promoted: '+$r.code)
    $r2=Promote $e (Obs $e -RhMode '2') 'DEPLOY';Require $r2.promoted ('mode 2 should promote: '+$r2.code)
  }
  Case 'approve_baseline replaces only the registration baseline; approve_err_lines sets the error budget; policy untouched' {
    $e=New-Env -Registered;Add-Items $e 8
    $before=[IO.File]::ReadAllText((Join-Path $e.runtime 'itemdb-guard-policy.json'))
    Pending-Deploy $e -ApproveBaseline -ErrLines 3|Out-Null;$obs=Obs $e;Promote $e $obs 'DEPLOY'|Out-Null
    $reg=Read-ItemDbJson (Join-Path $e.runtime 'itemdb-registered.json')
    Require ($reg.approved_baseline.size -eq $obs.check.expected_size -and $reg.itemdb_err_lines -eq 3) 'baseline/err budget not approved'
    Require ([IO.File]::ReadAllText((Join-Path $e.runtime 'itemdb-guard-policy.json')) -ceq $before) 'policy changed by promotion'
    $f=New-Env -Registered;Add-Items $f 8;Pending-Deploy $f|Out-Null;Promote $f (Obs $f) 'DEPLOY'|Out-Null
    $reg2=Read-ItemDbJson (Join-Path $f.runtime 'itemdb-registered.json')
    Require ($reg2.approved_baseline.size -eq 4 -and $reg2.itemdb_err_lines -eq 0) 'baseline changed without approval'
  }
  Case 'snapshots keep the two newest chains and audit what they drop' {
    $e=New-Env -Registered
    for($i=1;$i -le 3;$i++){
      Add-Items $e $i;Pending-Deploy $e|Out-Null;$r=Promote $e (Obs $e) 'DEPLOY';Require $r.promoted ('promotion '+$i+' failed: '+$r.code)
    }
    $dirs=@([IO.Directory]::GetDirectories((Join-Path $e.runtime 'itemdb-registered')))
    Require ($dirs.Count -eq 2) ('snapshot dirs: '+$dirs.Count)
    $reg=Read-ItemDbJson (Join-Path $e.runtime 'itemdb-registered.json')
    Require ([IO.Directory]::Exists((Join-Path $e.runtime ('itemdb-registered\'+$reg.chain_sha256)))) 'current snapshot missing'
    Require ((Audit-Actions $e|Where-Object {$_ -ceq 'SNAPSHOT_DROPPED'}).Count -ge 2) 'drops not audited'
  }
  Case 'a promotion interrupted at the registration write leaves the old registration and the pending intact' {
    $e=New-Env -Registered;Add-Items $e 2;Pending-Deploy $e|Out-Null;$obs=Obs $e
    $old=[IO.File]::ReadAllText((Join-Path $e.runtime 'itemdb-registered.json'))
    $hold=[IO.File]::Open((Join-Path $e.runtime 'itemdb-registered.json'),'Open','Read','Read')
    try{$r=Promote $e $obs 'DEPLOY'}finally{$hold.Dispose()}
    Require (-not $r.promoted -and $r.code -like 'PROMOTION_FAILED:*') ('failure not reported: '+$r.code)
    Require ([IO.File]::ReadAllText((Join-Path $e.runtime 'itemdb-registered.json')) -ceq $old -and [IO.File]::Exists((Join-Path $e.runtime 'itemdb-pending.json'))) 'interrupted promotion changed state'
    $r2=Promote $e $obs 'DEPLOY';Require $r2.promoted 'retry after the fault should promote'
  }

  # ---- R3 / R1 pending builders and T33 provenance
  Case 'R3 additions only: REGISTER pending with 24h bound, audit, and S7 basis PENDING' {
    $e=New-Env -Registered;Add-Items $e 8
    $r=New-MapItemDbRegisterPending -Runtime $e.runtime -RathenaRoot $e.rathena -ExePath $e.exe -Identity $script:identity -Reason 'add items' -ApprovedBy 'fixture' -ApprovalRef 'CONTROL_LOG#1'
    Require ([bool]$r.pending_id) 'no pending id'
    $p=Read-ItemDbJson (Join-Path $e.runtime 'itemdb-pending.json')
    $span=([datetimeoffset]::Parse($p.expires_utc,[Globalization.CultureInfo]::InvariantCulture)-[datetimeoffset]::Parse($p.created_utc,[Globalization.CultureInfo]::InvariantCulture)).TotalHours
    Require ($p.origin -ceq 'REGISTER' -and $span -le 24 -and $span -gt 23) ('bad pending: origin='+$p.origin+' span='+$span)
    Require ((Audit-Actions $e) -contains 'REGISTER_PENDING_CREATED') 'provenance missing'
    Require ((Check $e).s7_basis -ceq 'PENDING') 'S7 does not accept the new pending'
  }
  Case 'R3 refusals: removal needs mapdata deploy, invalid source, no registration, frozen, missing approval ref' {
    $e=New-Env -Registered
    Put (Join-Path $e.rathena 'db/re/item_db_etc.yml') "Header:`n  Type: ITEM_DB`n  Version: 3`nBody:`n  - Id: 777`n    AegisName: Only`n    Name: Only`n"
    $call={param($x,$ref)New-MapItemDbRegisterPending -Runtime $x.runtime -RathenaRoot $x.rathena -ExePath $x.exe -Identity $script:identity -Reason 'r' -ApprovedBy 'a' -ApprovalRef $ref}
    Expect-Code 'REGISTER_REMOVAL_NEEDS_MAPDATA' {& $call $e 'ref'}
    Require (-not [IO.File]::Exists((Join-Path $e.runtime 'itemdb-pending.json'))) 'refused R3 wrote pending'
    $f=New-Env -Registered;Add-Items $f 1
    Put (Join-Path $f.rathena 'db/item_db.yml') "Header:`n  Type: ITEM_DB`n  Version: 3`nFooter:`n  Imports:`n    - Path: db/re/item_db_usable.yml`n"
    Expect-Code 'REGISTER_SOURCE_INVALID' {& $call $f 'ref'}
    $g=New-Env;Add-Items $g 1
    Expect-Code 'ITEMDB_NOT_REGISTERED' {& $call $g 'ref'}
    $h=New-Env -Registered;Add-Items $h 1
    $script:identity=New-GuardFixtureIdentity -Marker ABSENT
    Expect-Code 'ITEMDB_BASELINE_FROZEN:marker_absent' {& $call $h 'ref'}
    $script:identity=New-GuardFixtureIdentity
    Expect-Code 'REGISTER_INVALID' {& $call $h ''}
    Require (-not [IO.File]::Exists((Join-Path $h.runtime 'itemdb-pending.json'))) 'refusal wrote pending'
  }
  Case 'R3 with a refusal mark on the same key needs -ClearRefusal, which audits the clear' {
    $e=New-Env -Registered;Add-Items $e 1
    $key=(Check $e).key
    Write-MapItemDbRefusal -Runtime $e.runtime -Key $key -Code 'MAP_ITEMDB_COUNT_MISMATCH:a:1:2'
    $call={param($clear)New-MapItemDbRegisterPending -Runtime $e.runtime -RathenaRoot $e.rathena -ExePath $e.exe -Identity $script:identity -Reason 'r' -ApprovedBy 'a' -ApprovalRef 'ref' -ClearRefusal:$clear}
    Expect-Code 'REGISTER_REFUSAL_PRESENT' {& $call $false}
    $r=& $call $true
    Require ($r.pending_id -and @(Read-ItemDbRefusalList -Runtime $e.runtime).Count -eq 0 -and (Audit-Actions $e) -contains 'REFUSAL_CLEARED') 'clear-refusal path incomplete'
  }
  Case 'R3 allow-item-count-drop is carried into pending and honoured by S5 only for that chain' {
    $e=New-Env -Registered
    Put (Join-Path $e.rathena 'db/re/item_db_etc.yml') "Header:`n  Type: ITEM_DB`n  Version: 3`nBody:`n  - Id: 502`n    AegisName: Item_502`n    Name: Item 502`n"
    # baseline 4 -> the tree still has 4 expected ids (500,501,502 + dummy). Raise the baseline so the drop is real.
    $pol=Get-GuardFixturePolicy -Size 40 -Unique 39;Write-ItemDbJson (Join-Path $e.runtime 'itemdb-guard-policy.json') $pol
    $reg=Read-ItemDbJson (Join-Path $e.runtime 'itemdb-registered.json');$reg.approved_baseline=$pol.approved_baseline;Write-ItemDbJson (Join-Path $e.runtime 'itemdb-registered.json') $reg
    Add-Items $e 1
    Expect-Code 'REGISTER_SOURCE_INVALID' {New-MapItemDbRegisterPending -Runtime $e.runtime -RathenaRoot $e.rathena -ExePath $e.exe -Identity $script:identity -Reason 'r' -ApprovedBy 'a' -ApprovalRef 'ref'}
    $r=New-MapItemDbRegisterPending -Runtime $e.runtime -RathenaRoot $e.rathena -ExePath $e.exe -Identity $script:identity -Reason 'r' -ApprovedBy 'a' -ApprovalRef 'ref' -AllowItemCountDrop 'planned'
    Require ($r.pending_id -and (Read-ItemDbJson (Join-Path $e.runtime 'itemdb-pending.json')).allow_item_count_drop -eq $true) 'drop approval not in pending'
  }
  Case 'T33 pending provenance: handwritten, mismatched audit, broken downstream link, normal' {
    $e=New-Env -Registered;Add-Items $e 3;$chain=(Get-MapItemDbChain -RathenaRoot $e.rathena)
    $now=[datetimeoffset]::UtcNow
    $hand=[pscustomobject]@{pending_id='hand1';origin='REGISTER';receipt='r';manifest_sha256=('a'*64);chain_sha256=$chain.chain_sha256;id_set_sha256=$chain.id_set_sha256;files=@(@{rel='db/item_db.yml';sha256=('b'*64);static=0});reason='r';approved_by='a';approval_ref='r';created_utc=$now.AddMinutes(-1).UtcDateTime.ToString('o');expires_utc=$now.AddHours(1).UtcDateTime.ToString('o')}
    Write-ItemDbJson (Join-Path $e.runtime 'itemdb-pending.json') $hand
    $c1=Check $e;Require (@($c1.codes|Where-Object {$_ -like 'ITEMDB_PENDING_UNVERIFIED*'}).Count -eq 1 -and $c1.s7_basis -ne 'PENDING') ('handwritten accepted: '+($c1.codes -join '|'))
    $f=New-Env -Registered;Add-Items $f 3
    New-MapItemDbRegisterPending -Runtime $f.runtime -RathenaRoot $f.rathena -ExePath $f.exe -Identity $script:identity -Reason 'r' -ApprovedBy 'a' -ApprovalRef 'ref'|Out-Null
    Require ((Check $f).s7_basis -ceq 'PENDING') 'normal pending rejected'
    $p=Read-ItemDbJson (Join-Path $f.runtime 'itemdb-pending.json');$p.chain_sha256=('c'*64);Write-ItemDbJson (Join-Path $f.runtime 'itemdb-pending.json') $p
    Require ((Check $f).s7_basis -ne 'PENDING') 'pending with a different chain than its audit line accepted'
    $g=New-Env -Registered;Add-Items $g 3
    New-MapItemDbRegisterPending -Runtime $g.runtime -RathenaRoot $g.rathena -ExePath $g.exe -Identity $script:identity -Reason 'r' -ApprovedBy 'a' -ApprovalRef 'ref'|Out-Null
    Write-MapItemDbAudit -Runtime $g.runtime -Action 'LATER'|Out-Null
    $ap=Join-Path $g.runtime 'itemdb-audit.jsonl';$lines=[IO.File]::ReadAllLines($ap);$v=$lines[$lines.Length-1]|ConvertFrom-Json;$v.prev_sha256='f'*64;$lines[$lines.Length-1]=($v|ConvertTo-Json -Compress);Put $ap (($lines -join "`n")+"`n")
    $c3=Check $g;Require ($c3.s7_basis -ne 'PENDING') 'broken downstream link accepted'
  }

  # ---- R2 from a running map
  function Map-Facts($e,[datetime]$Start=([datetime]::UtcNow),[string]$Out,[string]$Err){
    return [pscustomobject]@{ProcessId=4242;CreationTicks=$Start.ToUniversalTime().Ticks;ExecutablePath=$e.exe;StdoutPath=$Out;StderrPath=$Err}
  }
  function Healthy-Logs($e,$check){
    $out=Join-Path $e.root 'map.out.log';$err=Join-Path $e.root 'map.err.log'
    $lines=@($check.chain.files|Where-Object has_body|ForEach-Object {"[Status]: Done reading '"+$_.static+"' entries in '"+$_.rel+"'"})+"[Status]: Loading '1' entries in 'db/re/item_noequip.txt'"+"Successfully logged on to Char Server"+"Server is 'ready' and listening"
    Put $out (($lines -join "`n")+"`n");Put $err ''
    return @($out,$err)
  }
  function Manifest-For($e,[string]$Path,[switch]$Bad){
    $chain=Get-MapItemDbChain -RathenaRoot $e.rathena
    $files=@($chain.files|ForEach-Object {[pscustomobject]@{rel=$_.rel;sha256=$(if($Bad -and $_.rel -like '*etc*'){'0'*64}else{$_.sha256})}})
    Write-ItemDbJson $Path ([pscustomobject]@{commit='0123456789abcdef0123456789abcdef01234567';files=$files})
    return $Path
  }
  function Register-Running($e,$facts,[string]$Manifest=$null){
    $args=@{Runtime=$e.runtime;RathenaRoot=$e.rathena;ExePath=$e.exe;Identity=$script:identity;Reason='install';ApprovedBy='fixture';MapProcess=$facts}
    if($Manifest){$args.ExpectedChainManifest=$Manifest}
    return Register-MapItemDbFromRunningMap @args
  }
  Case 'T21-1 first install: files predate the map and equal the expected manifest -> BOOTSTRAP registration' {
    $e=New-Env;$check=Check $e;$logs=Healthy-Logs $e $check
    foreach($f in $check.chain.files){[IO.File]::SetLastWriteTimeUtc((Join-Path $e.rathena ($f.rel.Replace('/','\'))),[datetime]::UtcNow.AddMinutes(-30))}
    $m=Manifest-For $e (Join-Path $e.root 'manifest.json')
    $r=Register-Running $e (Map-Facts $e ([datetime]::UtcNow.AddMinutes(-10)) $logs[0] $logs[1]) $m
    Require ($r.origin -ceq 'BOOTSTRAP' -and $r.registered) ('not bootstrap: '+($r|ConvertTo-Json -Compress))
    $reg=Read-ItemDbJson (Join-Path $e.runtime 'itemdb-registered.json')
    Require ($reg.origin -ceq 'BOOTSTRAP' -and $reg.itemdb_err_lines -eq 0 -and $reg.approved_baseline.size -eq 4) 'bootstrap registration wrong'
    Require ((Last-Audit $e 'REGISTRATION_BOOTSTRAP') -and [IO.Directory]::Exists((Join-Path $e.runtime ('itemdb-registered\'+$reg.chain_sha256)))) 'bootstrap audit/snapshot missing'
  }
  Case 'T21-2 first install: a file that differs from the expected manifest, or is newer than the map, is not registered' {
    $e=New-Env;$check=Check $e;$logs=Healthy-Logs $e $check
    foreach($f in $check.chain.files){[IO.File]::SetLastWriteTimeUtc((Join-Path $e.rathena ($f.rel.Replace('/','\'))),[datetime]::UtcNow.AddMinutes(-30))}
    $bad=Manifest-For $e (Join-Path $e.root 'bad.json') -Bad
    Expect-Code 'BOOTSTRAP_CHAIN_NOT_ORIGIN' {Register-Running $e (Map-Facts $e ([datetime]::UtcNow.AddMinutes(-10)) $logs[0] $logs[1]) $bad}
    $m=Manifest-For $e (Join-Path $e.root 'good.json')
    [IO.File]::SetLastWriteTimeUtc((Join-Path $e.rathena 'db\re\item_db_etc.yml'),[datetime]::UtcNow)
    Expect-Code 'BOOTSTRAP_CHAIN_NOT_ORIGIN' {Register-Running $e (Map-Facts $e ([datetime]::UtcNow.AddMinutes(-10)) $logs[0] $logs[1]) $m}
    Require (-not [IO.File]::Exists((Join-Path $e.runtime 'itemdb-registered.json'))) 'refused R2 wrote a registration'
  }
  Case 'T21-3 first install: measured baseline different from policy baseline stops with BASELINE_DIFFERS_FROM_MEASURED' {
    $e=New-Env -Extra 5;$check=Check $e $null;$logs=Healthy-Logs $e $check
    foreach($f in $check.chain.files){[IO.File]::SetLastWriteTimeUtc((Join-Path $e.rathena ($f.rel.Replace('/','\'))),[datetime]::UtcNow.AddMinutes(-30))}
    $m=Manifest-For $e (Join-Path $e.root 'm.json')
    Expect-Code 'BASELINE_DIFFERS_FROM_MEASURED' {Register-Running $e (Map-Facts $e ([datetime]::UtcNow.AddMinutes(-10)) $logs[0] $logs[1]) $m}
  }
  Case 'T21-4 first install: the running map log must pass A and C (a load error or missing line refuses)' {
    $e=New-Env;$check=Check $e;$logs=Healthy-Logs $e $check
    foreach($f in $check.chain.files){[IO.File]::SetLastWriteTimeUtc((Join-Path $e.rathena ($f.rel.Replace('/','\'))),[datetime]::UtcNow.AddMinutes(-30))}
    $m=Manifest-For $e (Join-Path $e.root 'm.json')
    Put $logs[1] "[Error]: Occurred in file 'db/re/item_db_etc.yml'`n"
    Expect-Code 'MAP_ITEMDB_LOAD_ERRORS' {Register-Running $e (Map-Facts $e ([datetime]::UtcNow.AddMinutes(-10)) $logs[0] $logs[1]) $m}
    Put $logs[1] ''
    Put $logs[0] "[Status]: Done reading '1' entries in 'db/re/item_db_usable.yml'`n"
    Expect-Code 'REGISTER_SOURCE_UNVERIFIED:log_incomplete' {Register-Running $e (Map-Facts $e ([datetime]::UtcNow.AddMinutes(-10)) $logs[0] $logs[1]) $m}
    Put $logs[0] "[Status]: Done reading '1' entries in 'db/re/item_db_usable.yml'`nServer is 'ready' and listening`n"
    $failed=$false;try{Register-Running $e (Map-Facts $e ([datetime]::UtcNow.AddMinutes(-10)) $logs[0] $logs[1]) $m|Out-Null}catch{$failed=$true}
    Require $failed 'a log with ready before the verdict was accepted'
  }
  Case 'T21-5 already installed: files swapped under a running map, or lastlaunch missing -> REGISTER_SOURCE_UNVERIFIED' {
    $e=New-Env -Registered;$check=Check $e;$logs=Healthy-Logs $e $check
    $facts=Map-Facts $e ([datetime]::UtcNow.AddMinutes(-10)) $logs[0] $logs[1]
    Remove-Item -LiteralPath (Join-Path $e.runtime 'itemdb-registered.json')
    Expect-Code 'REGISTER_SOURCE_UNVERIFIED' {Register-Running $e $facts}
    Write-MapItemDbAudit -Runtime $e.runtime -Action 'REGISTRATION_PROMOTED' -Key $check.key -Data @{chain_sha256=$check.chain.chain_sha256;expected_size=$check.expected_size;id_set_sha256=$check.chain.id_set_sha256;itemdb_err_lines=0;approved_baseline=(Get-GuardFixturePolicy).approved_baseline}|Out-Null
    Expect-Code 'REGISTER_SOURCE_UNVERIFIED' {Register-Running $e $facts}
    Write-ItemDbJson (Join-Path $e.runtime 'itemdb-lastlaunch.json') ([pscustomobject]@{utc=[datetime]::UtcNow.ToString('o');pid=4242;creation_ticks=$facts.CreationTicks;chain_sha256=('0'*64);s7_basis='REGISTERED';verdict='PASS';provisional=$false;waived=@()})
    Expect-Code 'REGISTER_SOURCE_UNVERIFIED' {Register-Running $e $facts}
  }
  Case 'T21-5b already installed: wrong pid/generation, missing audit proof, or a proof for another size are each UNVERIFIED' {
    $e=New-Env -Registered;$check=Check $e;$logs=Healthy-Logs $e $check
    $facts=Map-Facts $e ([datetime]::UtcNow.AddMinutes(-10)) $logs[0] $logs[1]
    Remove-Item -LiteralPath (Join-Path $e.runtime 'itemdb-registered.json')
    $ll={param($procId,$ticks)Write-ItemDbJson (Join-Path $e.runtime 'itemdb-lastlaunch.json') ([pscustomobject]@{utc=[datetime]::UtcNow.ToString('o');pid=$procId;creation_ticks=$ticks;chain_sha256=$check.chain.chain_sha256;s7_basis='REGISTERED';verdict='PASS';provisional=$false;waived=@()})}
    # valid lastlaunch but no audit proof of any registration
    & $ll 4242 $facts.CreationTicks
    Expect-Code 'REGISTER_SOURCE_UNVERIFIED:audit_proof' {Register-Running $e $facts}
    # proof for a different expected size
    Write-MapItemDbAudit -Runtime $e.runtime -Action 'REGISTRATION_PROMOTED' -Key $check.key -Data @{chain_sha256=$check.chain.chain_sha256;expected_size=($check.expected_size+7);id_set_sha256=$check.chain.id_set_sha256;itemdb_err_lines=0;approved_baseline=(Get-GuardFixturePolicy).approved_baseline}|Out-Null
    Expect-Code 'REGISTER_SOURCE_UNVERIFIED:audit_proof' {Register-Running $e $facts}
    Write-MapItemDbAudit -Runtime $e.runtime -Action 'REGISTRATION_PROMOTED' -Key $check.key -Data @{chain_sha256=$check.chain.chain_sha256;expected_size=$check.expected_size;id_set_sha256=$check.chain.id_set_sha256;itemdb_err_lines=0;approved_baseline=(Get-GuardFixturePolicy).approved_baseline}|Out-Null
    # right proof, but lastlaunch is about another process generation / pid
    & $ll 4242 ($facts.CreationTicks+1)
    Expect-Code 'REGISTER_SOURCE_UNVERIFIED:lastlaunch' {Register-Running $e $facts}
    & $ll 9999 $facts.CreationTicks
    Expect-Code 'REGISTER_SOURCE_UNVERIFIED:lastlaunch' {Register-Running $e $facts}
    # control: everything right registers
    & $ll 4242 $facts.CreationTicks
    $r=Register-Running $e $facts;Require ($r.registered -and $r.origin -ceq 'RECOVERED') 'control did not register'
  }
  Case 'T21-5c first install is only recognised when nothing exists: an audit file or a bad s7 basis or an extra manifest file blocks it' {
    $e=New-Env;$check=Check $e;$logs=Healthy-Logs $e $check
    foreach($f in $check.chain.files){[IO.File]::SetLastWriteTimeUtc((Join-Path $e.rathena ($f.rel.Replace('/','\'))),[datetime]::UtcNow.AddMinutes(-30))}
    $m=Manifest-For $e (Join-Path $e.root 'm.json')
    $facts=Map-Facts $e ([datetime]::UtcNow.AddMinutes(-10)) $logs[0] $logs[1]
    # an extra file listed by the expected manifest is not the same file set
    $doc=Read-ItemDbJson $m;$extra=@($doc.files)+[pscustomobject]@{rel='db/re/item_db_extra.yml';sha256=('1'*64)}
    Write-ItemDbJson (Join-Path $e.root 'extra.json') ([pscustomobject]@{commit=$doc.commit;files=$extra})
    Expect-Code 'BOOTSTRAP_CHAIN_NOT_ORIGIN:file_set' {Register-Running $e $facts (Join-Path $e.root 'extra.json')}
    # a leftover audit file means this is not a first install: the lastlaunch route applies and refuses
    Write-MapItemDbAudit -Runtime $e.runtime -Action 'SOMETHING'|Out-Null
    Expect-Code 'REGISTER_SOURCE_UNVERIFIED:lastlaunch' {Register-Running $e $facts $m}
    # lastlaunch s7 basis must be REGISTERED or PENDING
    Write-MapItemDbAudit -Runtime $e.runtime -Action 'REGISTRATION_PROMOTED' -Key $check.key -Data @{chain_sha256=$check.chain.chain_sha256;expected_size=$check.expected_size;id_set_sha256=$check.chain.id_set_sha256;itemdb_err_lines=0;approved_baseline=(Get-GuardFixturePolicy).approved_baseline}|Out-Null
    Write-ItemDbJson (Join-Path $e.runtime 'itemdb-lastlaunch.json') ([pscustomobject]@{utc=[datetime]::UtcNow.ToString('o');pid=4242;creation_ticks=$facts.CreationTicks;chain_sha256=$check.chain.chain_sha256;s7_basis='MANIFEST';verdict='PASS';provisional=$false;waived=@()})
    Expect-Code 'REGISTER_SOURCE_UNVERIFIED:s7_basis' {Register-Running $e $facts}
  }
  Case 'T21-6 recovered registration: audit proof and matching lastlaunch rebuild the registration with the audited baseline' {
    $e=New-Env -Registered;Add-Items $e 8;Pending-Deploy $e -ApproveBaseline|Out-Null;$obs=Obs $e;Promote $e $obs 'DEPLOY'|Out-Null
    $check=Check $e;$logs=Healthy-Logs $e $check;$facts=Map-Facts $e ([datetime]::UtcNow.AddMinutes(-10)) $logs[0] $logs[1]
    Write-ItemDbJson (Join-Path $e.runtime 'itemdb-lastlaunch.json') ([pscustomobject]@{utc=[datetime]::UtcNow.ToString('o');pid=4242;creation_ticks=$facts.CreationTicks;chain_sha256=$check.chain.chain_sha256;s7_basis='REGISTERED';verdict='PASS';provisional=$false;waived=@()})
    Remove-Item -LiteralPath (Join-Path $e.runtime 'itemdb-registered.json')
    $r=Register-Running $e $facts
    Require ($r.origin -ceq 'RECOVERED' -and $r.registered) 'not recovered'
    $reg=Read-ItemDbJson (Join-Path $e.runtime 'itemdb-registered.json')
    $promoted=Last-Audit $e 'REGISTRATION_PROMOTED'
    Require ($reg.chain_sha256 -ceq $check.chain.chain_sha256 -and $reg.expected_size -eq $promoted.expected_size -and $reg.approved_baseline.size -eq $promoted.approved_baseline.size -and $reg.approved_baseline.size -ne 4) 'recovered record not taken from the audit proof'
    Require ([bool](Last-Audit $e 'REGISTRATION_RECOVERED')) 'recovery not audited'
  }
  Case 'T21-7 a map started under an override (provisional lastlaunch) cannot be registered' {
    $e=New-Env -Registered;$check=Check $e;$logs=Healthy-Logs $e $check;$facts=Map-Facts $e ([datetime]::UtcNow.AddMinutes(-10)) $logs[0] $logs[1]
    Write-MapItemDbAudit -Runtime $e.runtime -Action 'REGISTRATION_PROMOTED' -Key $check.key -Data @{chain_sha256=$check.chain.chain_sha256;expected_size=$check.expected_size;id_set_sha256=$check.chain.id_set_sha256;itemdb_err_lines=0;approved_baseline=(Get-GuardFixturePolicy).approved_baseline}|Out-Null
    Write-ItemDbJson (Join-Path $e.runtime 'itemdb-lastlaunch.json') ([pscustomobject]@{utc=[datetime]::UtcNow.ToString('o');pid=4242;creation_ticks=$facts.CreationTicks;chain_sha256=$check.chain.chain_sha256;s7_basis='REGISTERED';verdict='PASS';provisional=$true;override_id=('d'*32);waived=@('MAP_ITEMDB_LOAD_ERRORS')})
    Remove-Item -LiteralPath (Join-Path $e.runtime 'itemdb-registered.json')
    Expect-Code 'REGISTER_SOURCE_PROVISIONAL' {Register-Running $e $facts}
  }
  Case 'R2 respects the baseline freeze' {
    $e=New-Env;$check=Check $e;$logs=Healthy-Logs $e $check;$script:identity=New-GuardFixtureIdentity -Marker ABSENT
    Expect-Code 'ITEMDB_BASELINE_FROZEN:marker_absent' {Register-Running $e (Map-Facts $e ([datetime]::UtcNow) $logs[0] $logs[1]) (Manifest-For $e (Join-Path $e.root 'm.json'))}
  }

  # ---- R4 restore
  Case 'T21-8 R4 restores the registered files from the snapshot with backups, without touching a running map' {
    $e=New-Env -Registered;$reg0=Read-ItemDbJson (Join-Path $e.runtime 'itemdb-registered.json')
    Put (Join-Path $e.rathena 'db/re/item_db_etc.yml') "Header:`n  Type: ITEM_DB`n  Version: 3`nBody:`n  - Id: 901`n    AegisName: Bad`n    Name: Bad`n"
    Require ((Check $e).s7_basis -ne 'REGISTERED') 'fixture should be unregistered'
    $r=Restore-MapItemDbRegistered -Runtime $e.runtime -RathenaRoot $e.rathena -ExePath $e.exe -Identity $script:identity -Reason 'undo' -MapRunning
    Require ($r.restored -and $r.map_running -and -not $r.restart_needed -and $r.chain_sha256 -ceq $reg0.chain_sha256) ('restore result: '+($r|ConvertTo-Json -Compress))
    Require ((Check $e).s7_basis -ceq 'REGISTERED') 'disk not back to the registered chain'
    Require (@([IO.Directory]::GetFiles($e.rathena,'*.unregistered','AllDirectories')).Count -ge 1) 'replaced file not kept as .unregistered'
    Require ((Audit-Actions $e) -contains 'RESTORE_OK') 'restore not audited'
  }
  Case 'R4 verifies the whole chain after restoring: a registration that lists too few files ends in RESTORE_VERIFY_FAILED' {
    $e=New-Env -Registered
    Put (Join-Path $e.rathena 'db/re/item_db_etc.yml') "Header:`n  Type: ITEM_DB`n  Version: 3`nBody:`n  - Id: 901`n    AegisName: Bad`n    Name: Bad`n"
    $reg=Read-ItemDbJson (Join-Path $e.runtime 'itemdb-registered.json')
    $reg.files=@($reg.files|Where-Object {$_.rel -notlike '*etc*'})
    Write-ItemDbJson (Join-Path $e.runtime 'itemdb-registered.json') $reg
    Expect-Code 'RESTORE_VERIFY_FAILED' {Restore-MapItemDbRegistered -Runtime $e.runtime -RathenaRoot $e.rathena -ExePath $e.exe -Identity $script:identity -Reason 'undo'}
    Require ((Audit-Actions $e) -contains 'RESTORE_FAILED') 'failure not audited'
  }
  Case 'R4 refuses a damaged snapshot (RESTORE_SNAPSHOT_MISMATCH) and changes nothing; also with no registration or an unprotected slot' {
    $e=New-Env -Registered;$reg=Read-ItemDbJson (Join-Path $e.runtime 'itemdb-registered.json')
    Put (Join-Path $e.rathena 'db/re/item_db_etc.yml') "Header:`n  Type: ITEM_DB`n  Version: 3`nBody:`n  - Id: 901`n    AegisName: Bad`n    Name: Bad`n"
    $snap=Join-Path $e.runtime ('itemdb-registered\'+$reg.chain_sha256+'\files\db\re\item_db_usable.yml');Put $snap 'tampered'
    $before=(Get-FileHash -LiteralPath (Join-Path $e.rathena 'db/re/item_db_etc.yml')).Hash
    Expect-Code 'RESTORE_SNAPSHOT_MISMATCH' {Restore-MapItemDbRegistered -Runtime $e.runtime -RathenaRoot $e.rathena -ExePath $e.exe -Identity $script:identity -Reason 'undo'}
    Require ((Get-FileHash -LiteralPath (Join-Path $e.rathena 'db/re/item_db_etc.yml')).Hash -ceq $before) 'damaged snapshot changed disk'
    $f=New-Env
    Expect-Code 'ITEMDB_NOT_REGISTERED' {Restore-MapItemDbRegistered -Runtime $f.runtime -RathenaRoot $f.rathena -ExePath $f.exe -Identity $script:identity -Reason 'undo'}
    $iso=New-GuardFixtureIdentity -Mode ISOLATED;$iso.protected=$false
    Expect-Code 'ITEMDB_SLOT_UNPROTECTED' {Restore-MapItemDbRegistered -Runtime $e.runtime -RathenaRoot $e.rathena -ExePath $e.exe -Identity $iso -Reason 'undo'}
  }
  Case 'R4 is allowed while the baseline is frozen (it writes no baseline) and keeps .unregistered backups bounded' {
    $e=New-Env -Registered;$script:identity=New-GuardFixtureIdentity -Marker ABSENT
    for($i=0;$i -lt 12;$i++){
      Put (Join-Path $e.rathena 'db/re/item_db_etc.yml') ("Header:`n  Type: ITEM_DB`n  Version: 3`nBody:`n  - Id: "+(900+$i)+"`n    AegisName: Bad$i`n    Name: Bad$i`n")
      Restore-MapItemDbRegistered -Runtime $e.runtime -RathenaRoot $e.rathena -ExePath $e.exe -Identity $script:identity -Reason 'undo'|Out-Null
    }
    Require (@([IO.Directory]::GetFiles($e.rathena,'*.unregistered','AllDirectories')).Count -le 8) 'unregistered backups unbounded'
  }

  # ---- production marker (2.0.3 / T35)
  function Marker-Anchors($e){
    $a=Get-SlotAnchors;$a.ProductionMarker=Join-Path $e.root 'ProgramData\GhostIsland\production-slot.json';return $a
  }
  function Install-Marker($e,[switch]$Repair,[scriptblock]$Task={$true},$Id=$null){
    if($null -eq $Id){$Id=New-GuardFixtureIdentity}
    $a=Marker-Anchors $e
    return Install-ProductionMarker -Runtime $e.runtime -Identity $Id -Reason 'install' -ApprovedBy 'fixture' -Receipt 'rcpt-1' -Repair:$Repair -TaskCheck $Task -MarkerPath $a.ProductionMarker -Anchors $a
  }
  Case 'T35-1 marker install creates the read-only marker from anchor constants with an audit-bound head' {
    $e=New-Env -NoPolicy;$a=Marker-Anchors $e
    $r=Install-Marker $e
    Require ($r.code -ceq 'PRODUCTION_MARKER_CREATED' -and [IO.File]::Exists($a.ProductionMarker)) ('not created: '+$r.code)
    $m=Read-ProductionMarker -Path $a.ProductionMarker;Require ($m.state -ceq 'OK') 'marker unreadable by the reader'
    Require ($m.content.production_root -ceq $a.ProductionRoot -and $m.content.rathena_root -ceq $a.ProductionRathenaRoot -and $m.content.db.port -eq 3307 -and $m.content.receipt -ceq 'rcpt-1') 'content not from constants'
    Require (([IO.File]::GetAttributes($a.ProductionMarker) -band [IO.FileAttributes]::ReadOnly) -ne 0) 'marker not read-only'
    Require ((Test-ProductionMarkerAcl -Path $a.ProductionMarker).ok) 'marker ACL not Admin/SYSTEM-write only'
    $line=Last-Audit $e 'PRODUCTION_MARKER_CREATED';Require ($line -and $m.content.audit_head_sha256 -match '^[A-F0-9]{64}$') 'audit binding missing'
    Require ((Read-MapItemDbAuditChain -Runtime $e.runtime).records[0].sha256 -ceq $m.content.audit_head_sha256) 'marker audit head is not the creation line hash'
  }
  Case 'T35-2 marker install does not overwrite: EXISTS with state, file unchanged' {
    $e=New-Env -NoPolicy;$a=Marker-Anchors $e;Install-Marker $e|Out-Null
    $h=(Get-FileHash -LiteralPath $a.ProductionMarker).Hash
    Expect-Code 'PRODUCTION_MARKER_EXISTS state=OK' {Install-Marker $e}
    Require ((Get-FileHash -LiteralPath $a.ProductionMarker).Hash -ceq $h) 'existing marker changed'
  }
  Case 'T35-3 preconditions: task check failure, non-production identity and impersonation write nothing' {
    $e=New-Env -NoPolicy;$a=Marker-Anchors $e
    Expect-Code 'PRODUCTION_MARKER_PRECONDITION:task' {Install-Marker $e -Task {throw 'MAP_TASK_ACTION_MISMATCH'}}
    foreach($id in @((New-GuardFixtureIdentity -Mode ISOLATED),(New-GuardFixtureIdentity -Reason UNCLASSIFIED),(New-GuardFixtureIdentity -Reason IMPERSONATION),(New-GuardFixtureIdentity -Reason IDENTITY_ERROR))){
      $failed=$false;try{Install-Marker $e -Id $id|Out-Null}catch{$failed=$true}
      Require $failed ('identity '+$id.mode+'/'+$id.reason+' installed a marker')
    }
    Require (-not [IO.File]::Exists($a.ProductionMarker) -and -not [IO.File]::Exists((Join-Path $e.runtime 'itemdb-audit.jsonl'))) 'refused install wrote state'
  }
  Case 'T35-6 marker install and policy install need no existing policy (V2 launcher era)' {
    $e=New-Env -NoPolicy
    Install-Marker $e|Out-Null
    Install-MapItemDbPolicy -Runtime $e.runtime -Identity (New-GuardFixtureIdentity) -Policy (Get-GuardFixturePolicy) -Reason 'install' -ApprovedBy 'fixture'|Out-Null
    Require ([bool](Get-MapItemDbSlot -Runtime $e.runtime -Identity (New-GuardFixtureIdentity)).policy) 'policy not installed after marker'
  }
  Case 'T35-7 -Repair: INVALID marker is renamed (kept) and rebuilt; OK/ABSENT are NOT_NEEDED; blocked rename is FAILED with no writes' {
    $e=New-Env -NoPolicy;$a=Marker-Anchors $e
    Put $a.ProductionMarker 'not json'
    $r=Install-Marker $e -Repair
    Require ($r.code -ceq 'PRODUCTION_MARKER_REPAIRED' -and $r.broken -and [IO.File]::Exists($r.broken) -and $r.broken -like '*production-slot.broken-rcpt-1.json') ('repair result '+($r|ConvertTo-Json -Compress))
    Require ([IO.File]::ReadAllText($r.broken) -ceq 'not json') 'broken file not preserved'
    Require ((Read-ProductionMarker -Path $a.ProductionMarker).state -ceq 'OK' -and (Last-Audit $e 'PRODUCTION_MARKER_REPAIRED')) 'rebuilt marker/audit missing'
    $r2=Install-Marker $e -Repair;Require ($r2.code -ceq 'PRODUCTION_MARKER_REPAIR_NOT_NEEDED') 'OK marker repaired'
    $f=New-Env -NoPolicy;$fa=Marker-Anchors $f
    $r3=Install-Marker $f -Repair;Require ($r3.code -ceq 'PRODUCTION_MARKER_REPAIR_NOT_NEEDED' -and -not [IO.File]::Exists($fa.ProductionMarker)) 'ABSENT marker repaired'
    $g=New-Env -NoPolicy;$ga=Marker-Anchors $g;Put $ga.ProductionMarker 'bad'
    $hold=[IO.File]::Open($ga.ProductionMarker,'Open','Read','None')
    try{Expect-Code 'PRODUCTION_MARKER_REPAIR_FAILED' {Install-Marker $g -Repair}}finally{$hold.Dispose()}
    Require ([IO.File]::ReadAllText($ga.ProductionMarker) -ceq 'bad' -and -not [IO.File]::Exists((Join-Path $g.runtime 'itemdb-audit.jsonl'))) 'failed repair wrote state'
  }
  Case 'T35-4 identity resolution, setup identity and launcher paths never write the marker' {
    $e=New-Env -NoPolicy;$a=Marker-Anchors $e;Install-Marker $e|Out-Null
    $before=(Get-FileHash -LiteralPath $a.ProductionMarker).Hash;$acl=[IO.File]::GetAccessControl($a.ProductionMarker).GetSecurityDescriptorSddlForm('All')
    $facts=Get-ProductionHostFacts -Anchors $a
    Require ($facts.marker_state -ceq 'OK') 'fixture marker not read'
    $id=Get-MapSlotIdentityCore -RathenaRoot $e.rathena -Anchors $a -HostFacts $facts
    Require ([bool]$id.mode) 'no identity'
    Require ((Get-FileHash -LiteralPath $a.ProductionMarker).Hash -ceq $before -and [IO.File]::GetAccessControl($a.ProductionMarker).GetSecurityDescriptorSddlForm('All') -ceq $acl) 'identity decision touched the marker'
  }

  # ---- B1 (control ruling 2026-10-19): the infrastructure audit lines written by IN-1 do not make R2 "not a first install"
  function First-Install-Env([switch]$RepairedMarker){
    # IN-1 as the runbook does it: production-marker-install, then itemdb-policy-install; no map has ever run under the guard.
    $e=New-Env -NoPolicy
    if($RepairedMarker){$a=Marker-Anchors $e;Put $a.ProductionMarker 'not json';Install-Marker $e -Repair|Out-Null}else{Install-Marker $e|Out-Null}
    Install-MapItemDbPolicy -Runtime $e.runtime -Identity (New-GuardFixtureIdentity) -Policy (Get-GuardFixturePolicy) -Reason 'install' -ApprovedBy 'fixture'|Out-Null
    return $e
  }
  function First-Install-Inputs($e){
    $check=Check $e;$logs=Healthy-Logs $e $check
    foreach($f in $check.chain.files){[IO.File]::SetLastWriteTimeUtc((Join-Path $e.rathena ($f.rel.Replace('/','\'))),[datetime]::UtcNow.AddMinutes(-30))}
    return [pscustomobject]@{facts=(Map-Facts $e ([datetime]::UtcNow.AddMinutes(-10)) $logs[0] $logs[1]);manifest=(Manifest-For $e (Join-Path $e.root 'manifest.json'));check=$check}
  }
  Case 'B1-1 marker-install -> policy-install -> R2 is still a first install: REGISTRATION_BOOTSTRAP' {
    $e=First-Install-Env
    Require ((Audit-Actions $e) -join ',' -ceq 'PRODUCTION_MARKER_CREATED,POLICY_INSTALLED') ('IN-1 audit shape changed: '+((Audit-Actions $e) -join ','))
    $in=First-Install-Inputs $e
    $r=Register-Running $e $in.facts $in.manifest
    Require ($r.registered -and $r.origin -ceq 'BOOTSTRAP' -and $r.code -ceq 'REGISTRATION_BOOTSTRAP') ('not bootstrap: '+($r|ConvertTo-Json -Compress))
    Require ((Audit-Actions $e) -join ',' -ceq 'PRODUCTION_MARKER_CREATED,POLICY_INSTALLED,REGISTRATION_BOOTSTRAP') ('audit after R2: '+((Audit-Actions $e) -join ','))
    Require ((Read-ItemDbJson (Join-Path $e.runtime 'itemdb-registered.json')).origin -ceq 'BOOTSTRAP') 'registration not written'
  }
  Case 'B1-2 a repaired marker (PRODUCTION_MARKER_REPAIRED) and a policy reinstall are infrastructure lines too' {
    $e=First-Install-Env -RepairedMarker
    Install-MapItemDbPolicy -Runtime $e.runtime -Identity (New-GuardFixtureIdentity) -Policy (Get-GuardFixturePolicy) -Reason 'install again' -ApprovedBy 'fixture'|Out-Null
    Require ((Audit-Actions $e) -join ',' -ceq 'PRODUCTION_MARKER_REPAIRED,POLICY_INSTALLED,POLICY_INSTALLED') ('audit shape: '+((Audit-Actions $e) -join ','))
    $in=First-Install-Inputs $e
    $r=Register-Running $e $in.facts $in.manifest
    Require ($r.registered -and $r.origin -ceq 'BOOTSTRAP') 'repaired marker + policy reinstall blocked the first install'
  }
  Case 'B1-3 any other audit action after IN-1 is NOT a first install (fail closed): lastlaunch route, nothing written' {
    foreach($other in @('SOMETHING','LAUNCH_TICKET_ISSUED','REGISTRATION_PROMOTED','REGISTRATION_RECOVERED','REGISTRATION_BOOTSTRAP','AUDIT_DROPPED','ROTATE','OVERRIDE_ISSUED','PRODUCTION_MARKER','XPRODUCTION_MARKER_CREATED','PRODUCTION_MARKER_','POLICY_INSTALLED_X','XPOLICY_INSTALLED','policy_installed','production_marker_created')){
      $e=First-Install-Env
      Write-MapItemDbAudit -Runtime $e.runtime -Action $other|Out-Null
      $in=First-Install-Inputs $e
      Expect-Code 'REGISTER_SOURCE_UNVERIFIED:lastlaunch' {Register-Running $e $in.facts $in.manifest}
      Require (-not [IO.File]::Exists((Join-Path $e.runtime 'itemdb-registered.json'))) ('action '+$other+' still registered')
      Require (@(Audit-Actions $e)[-1] -ceq $other) ('action '+$other+' audit moved')
    }
  }
  Case 'B1-4 a REGISTRATION_ action before the infrastructure lines, or one in between, is not a first install' {
    $e=New-Env -NoPolicy
    Write-MapItemDbAudit -Runtime $e.runtime -Action 'REGISTRATION_PROMOTED'|Out-Null
    Install-Marker $e|Out-Null
    Install-MapItemDbPolicy -Runtime $e.runtime -Identity (New-GuardFixtureIdentity) -Policy (Get-GuardFixturePolicy) -Reason 'install' -ApprovedBy 'fixture'|Out-Null
    $in=First-Install-Inputs $e
    Expect-Code 'REGISTER_SOURCE_UNVERIFIED:lastlaunch' {Register-Running $e $in.facts $in.manifest}
    $f=New-Env -NoPolicy;Install-Marker $f|Out-Null
    Write-MapItemDbAudit -Runtime $f.runtime -Action 'REGISTRATION_RECOVERED'|Out-Null
    Install-MapItemDbPolicy -Runtime $f.runtime -Identity (New-GuardFixtureIdentity) -Policy (Get-GuardFixturePolicy) -Reason 'install' -ApprovedBy 'fixture'|Out-Null
    $in2=First-Install-Inputs $f
    Expect-Code 'REGISTER_SOURCE_UNVERIFIED:lastlaunch' {Register-Running $f $in2.facts $in2.manifest}
  }
  Case 'B1-5 the infrastructure lines never override the other first-install conditions (registration, lastlaunch, snapshot, unreadable audit)' {
    $reg=First-Install-Env;$in=First-Install-Inputs $reg
    Write-ItemDbJson (Join-Path $reg.runtime 'itemdb-lastlaunch.json') ([pscustomobject]@{utc=[datetime]::UtcNow.ToString('o');pid=1;creation_ticks=1;chain_sha256=('0'*64);s7_basis='REGISTERED';verdict='PASS';provisional=$false;waived=@()})
    Expect-Code 'REGISTER_SOURCE_UNVERIFIED:lastlaunch' {Register-Running $reg $in.facts $in.manifest}
    $snap=First-Install-Env;$in2=First-Install-Inputs $snap
    [IO.Directory]::CreateDirectory((Join-Path $snap.runtime 'itemdb-registered\leftover'))|Out-Null
    Expect-Code 'REGISTER_SOURCE_UNVERIFIED:lastlaunch' {Register-Running $snap $in2.facts $in2.manifest}
    $reg2=First-Install-Env;$in3=First-Install-Inputs $reg2
    # only the registration file exists (no snapshot directory, no lastlaunch): the registration condition alone must block it
    Write-GuardFixtureRegistration -Runtime $reg2.runtime -RathenaRoot $reg2.rathena -Policy (Get-GuardFixturePolicy) -ExePath $reg2.exe|Out-Null
    Remove-Item -LiteralPath (Join-Path $reg2.runtime 'itemdb-registered') -Recurse -Force
    Require ([IO.File]::Exists((Join-Path $reg2.runtime 'itemdb-registered.json')) -and -not [IO.File]::Exists((Join-Path $reg2.runtime 'itemdb-lastlaunch.json'))) 'fixture shape'
    Expect-Code 'REGISTER_SOURCE_UNVERIFIED:lastlaunch' {Register-Running $reg2 $in3.facts $in3.manifest}
    $bad=First-Install-Env;$in4=First-Install-Inputs $bad
    $path=Join-Path $bad.runtime 'itemdb-audit.jsonl';[IO.File]::WriteAllText($path,([IO.File]::ReadAllText($path)+"{not json}`n"),[Text.UTF8Encoding]::new($false))
    Expect-Code 'REGISTER_SOURCE_UNVERIFIED:lastlaunch' {Register-Running $bad $in4.facts $in4.manifest}
    Require (-not [IO.File]::Exists((Join-Path $bad.runtime 'itemdb-registered.json'))) 'unreadable audit still registered'
  }

  # ---- control ruling 2026-10-19 (T17b any:true): R4 may only write files the snapshot holds, spelled exactly, under <rathena>\db\
  Case 'R4 write-site check: a target outside the snapshot listing (traversal, other tree, other spelling, not in the snapshot) is refused' {
    $e=New-Env -Registered;$reg=Read-ItemDbJson (Join-Path $e.runtime 'itemdb-registered.json')
    $dir=Join-Path (Get-ItemDbSnapshotRoot $e.runtime) $reg.chain_sha256
    $rels=Get-ItemDbSnapshotRels -Dir $dir
    Require ($rels.Count -ge 2 -and $rels.Contains('db/re/item_db_etc.yml')) ('snapshot listing: '+($rels -join ','))
    $ok=Resolve-ItemDbRestoreTarget -RathenaRoot $e.rathena -SnapshotRels $rels -Rel 'db/re/item_db_etc.yml'
    Require ($ok -ceq [IO.Path]::GetFullPath((Join-Path $e.rathena 'db\re\item_db_etc.yml'))) ('resolved: '+$ok)
    foreach($bad in @('db/re/item_db_zzz.yml','DB/re/item_db_etc.yml','db/re/Item_DB_etc.yml','db/../conf/battle/exp.conf','db/re/../../conf/x','conf/battle/exp.conf','/db/re/item_db_etc.yml','db\re\item_db_etc.yml','db/re/item_db_etc.yml:ads','','db/re/')){
      Expect-Code 'RESTORE_TARGET_NOT_IN_SNAPSHOT' {Resolve-ItemDbRestoreTarget -RathenaRoot $e.rathena -SnapshotRels $rels -Rel $bad}
    }
    # a listing that names a file the snapshot does not hold is not a listing from the snapshot
    $forged=[Collections.Generic.HashSet[string]]::new([StringComparer]::Ordinal);[void]$forged.Add('db/re/item_db_etc.yml')
    Expect-Code 'RESTORE_TARGET_NOT_IN_SNAPSHOT' {Resolve-ItemDbRestoreTarget -RathenaRoot $e.rathena -SnapshotRels $forged -Rel 'db/re/item_db_usable.yml'}
  }
  Case 'R4 refuses (all or nothing, audited) a registration whose file spelling is not the snapshot spelling, even when the hashes match' {
    $e=New-Env -Registered
    Put (Join-Path $e.rathena 'db/re/item_db_etc.yml') "Header:`n  Type: ITEM_DB`n  Version: 3`nBody:`n  - Id: 901`n    AegisName: Bad`n    Name: Bad`n"
    Put (Join-Path $e.rathena 'db/re/item_db_usable.yml') "Header:`n  Type: ITEM_DB`n  Version: 3`nBody:`n  - Id: 902`n    AegisName: Bad2`n    Name: Bad2`n"
    $reg=Read-ItemDbJson (Join-Path $e.runtime 'itemdb-registered.json')
    foreach($f in @($reg.files)){if($f.rel -like '*etc*'){$f.rel='db/re/Item_DB_ETC.yml'}}
    Write-ItemDbJson (Join-Path $e.runtime 'itemdb-registered.json') $reg
    $before=@{};foreach($rel in @('db/re/item_db_etc.yml','db/re/item_db_usable.yml')){$before[$rel]=(Get-FileHash -LiteralPath (Join-Path $e.rathena $rel)).Hash}
    Expect-Code 'RESTORE_TARGET_NOT_IN_SNAPSHOT' {Restore-MapItemDbRegistered -Runtime $e.runtime -RathenaRoot $e.rathena -ExePath $e.exe -Identity $script:identity -Reason 'undo'}
    foreach($rel in $before.Keys){Require ((Get-FileHash -LiteralPath (Join-Path $e.rathena $rel)).Hash -ceq $before[$rel]) ('a file was written before the refusal: '+$rel)}
    Require (@([IO.Directory]::GetFiles($e.rathena,'*.pending','AllDirectories')).Count -eq 0 -and @([IO.Directory]::GetFiles($e.rathena,'*.unregistered','AllDirectories')).Count -eq 0) 'refused restore left staging or backup files'
    Require ((Audit-Actions $e) -contains 'RESTORE_FAILED') 'refusal not audited'
  }
}finally{
  foreach($r in $roots){try{Remove-GuardFixtureRoot $r}catch{}}
  $failed=@($results|Where-Object {-not $_.passed})
  $doc=[ordered]@{suite='itemdb-register';scope='Component subset, not T1-T38 acceptance';passed=@($results|Where-Object passed).Count;failed=$failed.Count;cases=$results}
  if($EvidencePath){[IO.File]::WriteAllText($EvidencePath,($doc|ConvertTo-Json -Depth 6),[Text.UTF8Encoding]::new($false))}
  $doc|ConvertTo-Json -Depth 6
  if($failed.Count){exit 1}
}
