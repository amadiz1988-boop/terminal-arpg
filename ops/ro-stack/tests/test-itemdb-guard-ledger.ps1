[CmdletBinding()]
param([string]$LibraryRoot,[string]$EvidencePath)
# I-41 override / n1-suspend / ledger / clear-refusal / policy-install (design 4.2, 4.4, 2.4, 2.0.8; T20, T20b-T20d).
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
  # Clock seam: the library reads time only through Get-ItemDbNowUtc.
  $script:clock=$null
  function Get-ItemDbNowUtc {if($null -ne $script:clock){return $script:clock};return [datetimeoffset]::UtcNow}
  function New-Env {
    param([int]$FixtureMode=0,[int]$PolicyMode=0,[switch]$NoPolicy,[switch]$RequiredFilesAnyway,[string]$Marker='OK',[string]$Mode='STRICT',[string]$Reason='PRODUCTION')
    $root=New-GuardFixtureRoot;$roots.Add($root)
    $rathena=Join-Path $root 'rathena';$runtime=Join-Path $root 'state'
    Write-GuardFixtureRathena $rathena -NativeMode $FixtureMode -RequiredFilesAnyway:$RequiredFilesAnyway
    [IO.Directory]::CreateDirectory($runtime)|Out-Null
    if(-not $NoPolicy){Write-ItemDbJson (Join-Path $runtime 'itemdb-guard-policy.json') (Get-GuardFixturePolicy -NativeMode $PolicyMode)}
    $identity=New-GuardFixtureIdentity -Mode $Mode -Reason $Reason -Marker $Marker
    $slot=Get-MapItemDbSlot -Runtime $runtime -Identity $identity
    $exe=Join-Path $rathena 'map-server.exe'
    $check=Test-MapItemDbFiles -RathenaRoot $rathena -Slot $slot -ExePath $exe
    return [pscustomobject]@{root=$root;rathena=$rathena;runtime=$runtime;identity=$identity;slot=$slot;check=$check;exe=$exe}
  }
  function Audit-Actions($e){return @(@((Read-MapItemDbAuditChain -Runtime $e.runtime).records)|ForEach-Object {$_.value.action})}
  function Newer([string]$Runtime,[string]$Name){return (Join-Path $Runtime $Name)}
  function New-Override($e,[string[]]$Waive=@('ITEMDB_TOTAL_DROP'),[int]$Ttl=30){
    return New-MapItemDbOverride -Runtime $e.runtime -Identity $e.identity -Slot $e.slot -Check $e.check -Waive $Waive -Reason 'fixture' -ApprovedBy 'fixture' -TtlMinutes $Ttl
  }
  function Use-Override($e,$check=$null){
    if($null -eq $check){$check=$e.check}
    return Use-MapItemDbOverride -Runtime $e.runtime -Identity $e.identity -Slot $e.slot -Check $check
  }
  function Ledger($e){return @(Read-MapItemDbLedger -Runtime $e.runtime)}
  function Ledger-Outcome($e,[string]$Id){$m=@(Ledger $e|Where-Object {$_.id -ceq $Id});if($m.Count -ne 1){return $null};return $m[0].outcome}

  # ---- T20 override lifecycle
  Case 'T20-1 override waives exactly once; ledger, audit and file rename agree' {
    $e=New-Env;$o=New-Override $e
    Require ($o.id -match '^[a-f0-9]{32}$' -and $o.audit_head_sha256 -match '^[A-F0-9]{64}$') 'create result lacks id/head'
    Require ([IO.File]::Exists((Newer $e.runtime 'itemdb-override.json'))) 'override file missing'
    Require ((Ledger-Outcome $e $o.id) -ceq 'CREATED') 'ledger not CREATED'
    Require ((Audit-Actions $e) -contains 'OVERRIDE_CREATED') 'creation audit missing'
    $u=Use-Override $e
    Require ($u.used -and $u.id -ceq $o.id -and @($u.waive) -contains 'ITEMDB_TOTAL_DROP' -and $u.provisional) 'first use did not waive'
    Require (-not [IO.File]::Exists((Newer $e.runtime 'itemdb-override.json')) -and [IO.File]::Exists((Newer $e.runtime ('itemdb-override.used-'+$o.id+'.json')))) 'used file not renamed'
    Require ((Ledger-Outcome $e $o.id) -ceq 'USED') 'ledger not USED'
    Require ((Audit-Actions $e) -contains 'OVERRIDE_USED') 'use audit missing'
    $again=Use-Override $e;Require (-not $again.used -and @($again.waive).Count -eq 0) 'second use waived again'
    $seqs=@(@((Read-MapItemDbAuditChain -Runtime $e.runtime).records)|ForEach-Object {$_.value.seq});for($i=1;$i -lt $seqs.Count;$i++){Require ($seqs[$i] -eq $seqs[$i-1]+1) 'audit seq gap'}
  }
  Case 'T20-6 key mismatch is rejected, renamed and recorded' {
    $e=New-Env;$o=New-Override $e
    $other=[pscustomobject]@{key=('9'*64);chain=$e.check.chain;guard=$e.check.guard;codes=@()}
    $u=Use-Override $e $other
    Require (-not $u.used -and $u.reason -ceq 'OVERRIDE_KEY_MISMATCH') ('wrong reason: '+$u.reason)
    Require ([IO.File]::Exists((Newer $e.runtime ('itemdb-override.rejected-'+$o.id+'.json')))) 'rejected file missing'
    Require ((Ledger-Outcome $e $o.id) -ceq 'REJECTED') 'ledger not REJECTED'
    Require ((Audit-Actions $e) -contains 'OVERRIDE_REJECTED') 'reject audit missing'
  }
  Case 'T20-5 expired override is renamed and not used' {
    $e=New-Env;$o=New-Override $e -Ttl 10
    $script:clock=[datetimeoffset]::UtcNow.AddMinutes(11)
    try{$u=Use-Override $e}finally{$script:clock=$null}
    Require (-not $u.used -and $u.reason -ceq 'OVERRIDE_EXPIRED') ('wrong reason: '+$u.reason)
    Require ([IO.File]::Exists((Newer $e.runtime ('itemdb-override.expired-'+$o.id+'.json')))) 'expired file missing'
    Require ((Ledger-Outcome $e $o.id) -ceq 'EXPIRED' -and (Audit-Actions $e) -contains 'OVERRIDE_EXPIRED') 'expiry not recorded'
  }
  Case 'T20-7 second override while one is active is refused; expired one is retired first' {
    $e=New-Env;New-Override $e|Out-Null
    Expect-Code 'OVERRIDE_ALREADY_ACTIVE' {New-Override $e}
    $script:clock=[datetimeoffset]::UtcNow.AddMinutes(45)
    try{$o2=New-Override $e}finally{$script:clock=$null}
    Require ([bool]$o2.id) 'expired override blocked new one'
  }
  Case 'T20-8 fourth override for the same key in the window is refused' {
    $e=New-Env
    for($i=0;$i -lt 3;$i++){New-Override $e|Out-Null;Use-Override $e|Out-Null}
    Expect-Code 'OVERRIDE_QUOTA_EXCEEDED' {New-Override $e}
    Require (@(Ledger $e).Count -eq 3) 'refused create still wrote ledger'
  }
  Case 'T20-9 renaming a used override back is a replay' {
    $e=New-Env;$o=New-Override $e;Use-Override $e|Out-Null
    [IO.File]::Move((Newer $e.runtime ('itemdb-override.used-'+$o.id+'.json')),(Newer $e.runtime 'itemdb-override.json'))
    $u=Use-Override $e
    Require (-not $u.used -and $u.reason -ceq 'OVERRIDE_REPLAYED') ('wrong reason: '+$u.reason)
    Require ((Ledger-Outcome $e $o.id) -ceq 'USED') 'replay changed original USED outcome'
  }
  Case 'T20-10 handwritten override outside the ledger is rejected' {
    $e=New-Env
    $now=[datetimeoffset]::UtcNow
    Write-ItemDbJson (Newer $e.runtime 'itemdb-override.json') ([pscustomobject]@{id=('a'*32);key=$e.check.key;chain_sha256=$e.check.chain.chain_sha256;waive=@('ITEMDB_TOTAL_DROP');reason='x';approved_by='x';created_utc=$now.UtcDateTime.ToString('o');expires_utc='2099-01-01T00:00:00Z'})
    $u=Use-Override $e
    Require (-not $u.used -and $u.reason -ceq 'OVERRIDE_NOT_IN_LEDGER') ('wrong reason: '+$u.reason)
  }
  Case 'T20-11 fully forged ledger+audit override still fails TTL cap (steps 1 and 2 pass)' {
    $e=New-Env
    $now=[datetimeoffset]::UtcNow;$created=$now.AddMinutes(-1);$expires=$created.AddMinutes(120);$id=('b'*32)
    $doc=[pscustomobject]@{id=$id;key=$e.check.key;chain_sha256=$e.check.chain.chain_sha256;waive=@('ITEMDB_TOTAL_DROP');reason='forged';approved_by='forger';created_utc=$created.UtcDateTime.ToString('o');expires_utc=$expires.UtcDateTime.ToString('o')}
    Write-ItemDbJson (Newer $e.runtime 'itemdb-override.json') $doc
    Add-MapItemDbLedgerEntry -Runtime $e.runtime -Entry ([pscustomobject]@{id=$id;kind='override';key=$e.check.key;created_utc=$doc.created_utc;expires_utc=$doc.expires_utc;outcome='CREATED';outcome_utc=$null})
    Write-MapItemDbAudit -Runtime $e.runtime -Action 'OVERRIDE_CREATED' -Key $e.check.key -Data @{id=$id;chain_sha256=$doc.chain_sha256;created_utc=$doc.created_utc;expires_utc=$doc.expires_utc;waive=@('ITEMDB_TOTAL_DROP');waive_csv='ITEMDB_TOTAL_DROP';reason='forged';approved_by='forger'}|Out-Null
    $u=Use-Override $e
    Require (-not $u.used -and $u.reason -ceq 'OVERRIDE_TTL_INVALID') ('wrong reason: '+$u.reason)
  }
  Case 'T20-16 ledger entry without a matching audit creation line is rejected' {
    $e=New-Env
    $now=[datetimeoffset]::UtcNow;$id=('c'*32)
    $doc=[pscustomobject]@{id=$id;key=$e.check.key;chain_sha256=$e.check.chain.chain_sha256;waive=@('ITEMDB_TOTAL_DROP');reason='r';approved_by='a';created_utc=$now.AddMinutes(-1).UtcDateTime.ToString('o');expires_utc=$now.AddMinutes(20).UtcDateTime.ToString('o')}
    Write-ItemDbJson (Newer $e.runtime 'itemdb-override.json') $doc
    Add-MapItemDbLedgerEntry -Runtime $e.runtime -Entry ([pscustomobject]@{id=$id;kind='override';key=$e.check.key;created_utc=$doc.created_utc;expires_utc=$doc.expires_utc;outcome='CREATED';outcome_utc=$null})
    $u=Use-Override $e
    Require (-not $u.used -and $u.reason -ceq 'OVERRIDE_PROVENANCE_MISMATCH') ('wrong reason: '+$u.reason)
    $f=New-Env;$o=New-Override $f
    $w=Get-Content -LiteralPath (Newer $f.runtime 'itemdb-override.json') -Raw|ConvertFrom-Json;$w.waive=@('ITEMDB_TOTAL_DROP','MAP_ITEMDB_LOAD_ERRORS')
    Write-ItemDbJson (Newer $f.runtime 'itemdb-override.json') $w
    $u2=Use-Override $f
    Require (-not $u2.used -and $u2.reason -ceq 'OVERRIDE_PROVENANCE_MISMATCH') ('widened waive list not caught: '+$u2.reason)
  }
  Case 'T20-17 override file edited to differ from its ledger entry (with a matching forged audit line) is rejected' {
    $e=New-Env;$o=New-Override $e -Ttl 30
    $doc=Read-ItemDbJson -Path (Newer $e.runtime 'itemdb-override.json')
    $doc.expires_utc=[datetimeoffset]::Parse($doc.expires_utc,[Globalization.CultureInfo]::InvariantCulture).AddMinutes(15).UtcDateTime.ToString('o')
    Write-ItemDbJson (Newer $e.runtime 'itemdb-override.json') $doc
    Write-MapItemDbAudit -Runtime $e.runtime -Action 'OVERRIDE_CREATED' -Key $e.check.key -Data @{id=$doc.id;chain_sha256=$doc.chain_sha256;created_utc=$doc.created_utc;expires_utc=$doc.expires_utc;waive=@($doc.waive);waive_csv='ITEMDB_TOTAL_DROP';reason='x';approved_by='x'}|Out-Null
    $u=Use-Override $e
    Require (-not $u.used -and $u.reason -ceq 'OVERRIDE_PROVENANCE_MISMATCH') ('edited file accepted: '+$u.reason)
  }
  Case 'T20-12 clock earlier than the last audit line is rejected' {
    $e=New-Env;$o=New-Override $e
    $script:clock=[datetimeoffset]::UtcNow.AddMinutes(-5)
    try{$u=Use-Override $e}finally{$script:clock=$null}
    Require (-not $u.used -and $u.reason -ceq 'OVERRIDE_CLOCK_REGRESSED') ('wrong reason: '+$u.reason)
  }
  Case 'T20-13 unrelated later audit line makes an earlier clock fail; T20-13b without it the residual passes' {
    $e=New-Env;$o=New-Override $e -Ttl 30
    $t0=[datetimeoffset]::UtcNow
    $script:clock=$t0.AddMinutes(40)
    try{Write-MapItemDbAudit -Runtime $e.runtime -Action 'ITEMDB_REFUSED' -Key ('c'*64)|Out-Null}finally{$script:clock=$null}
    $script:clock=$t0.AddMinutes(20)
    try{$u=Use-Override $e}finally{$script:clock=$null}
    Require (-not $u.used -and $u.reason -ceq 'OVERRIDE_CLOCK_REGRESSED') ('T20-13 wrong reason: '+$u.reason)
    $f=New-Env;$o2=New-Override $f -Ttl 30
    $script:clock=$t0.AddMinutes(20)
    try{$u2=Use-Override $f}finally{$script:clock=$null}
    Require ($u2.used) 'T20-13b residual should pass (documented design residual)'
  }
  Case 'T20-14 quota is re-counted at use time from USED outcomes' {
    $e=New-Env;$now=[datetimeoffset]::UtcNow
    for($i=0;$i -lt 3;$i++){
      $id=('{0:x32}' -f ($i+1))
      Add-MapItemDbLedgerEntry -Runtime $e.runtime -Entry ([pscustomobject]@{id=$id;kind='override';key=$e.check.key;created_utc=$now.AddHours(-2).UtcDateTime.ToString('o');expires_utc=$now.AddHours(-1).UtcDateTime.ToString('o');outcome='USED';outcome_utc=$now.AddHours(-1.5).UtcDateTime.ToString('o')})
    }
    # 3 USED already: creating would already be over quota, so hand-place a 4th active override with its provenance.
    $id=('d'*32);$doc=[pscustomobject]@{id=$id;key=$e.check.key;chain_sha256=$e.check.chain.chain_sha256;waive=@('ITEMDB_TOTAL_DROP');reason='r';approved_by='a';created_utc=$now.AddMinutes(-1).UtcDateTime.ToString('o');expires_utc=$now.AddMinutes(20).UtcDateTime.ToString('o')}
    Write-ItemDbJson (Newer $e.runtime 'itemdb-override.json') $doc
    Add-MapItemDbLedgerEntry -Runtime $e.runtime -Entry ([pscustomobject]@{id=$id;kind='override';key=$e.check.key;created_utc=$doc.created_utc;expires_utc=$doc.expires_utc;outcome='CREATED';outcome_utc=$null})
    Write-MapItemDbAudit -Runtime $e.runtime -Action 'OVERRIDE_CREATED' -Key $e.check.key -Data @{id=$id;chain_sha256=$doc.chain_sha256;created_utc=$doc.created_utc;expires_utc=$doc.expires_utc;waive=@('ITEMDB_TOTAL_DROP');waive_csv='ITEMDB_TOTAL_DROP';reason='r';approved_by='a'}|Out-Null
    $u=Use-Override $e
    Require (-not $u.used -and $u.reason -ceq 'OVERRIDE_QUOTA_EXCEEDED') ('wrong reason: '+$u.reason)
  }
  Case 'T20-15 waive list is bounded to the allowed set; unknown or never-waivable codes are refused at creation' {
    $e=New-Env
    foreach($bad in @('ITEMDB_POLICY_MISSING','ITEMDB_NOT_REGISTERED','ITEMDB_PENDING_UNVERIFIED','MAP_LAUNCH_LIFECYCLE_BUSY','MAP_ITEMDB_VERDICT_LATE','MAP_TASK_SETTINGS_MISMATCH','NOT_A_CODE')){
      Expect-Code 'OVERRIDE_WAIVE_NOT_ALLOWED' {New-Override $e @($bad)}
    }
    Expect-Code 'OVERRIDE_WAIVE_NOT_ALLOWED' {New-Override $e @()}
    Require (@(Ledger $e).Count -eq 0 -and -not [IO.File]::Exists((Newer $e.runtime 'itemdb-override.json'))) 'refused creation left state'
    Expect-Code 'OVERRIDE_TTL_INVALID' {New-Override $e @('ITEMDB_TOTAL_DROP') 0}
    Expect-Code 'OVERRIDE_TTL_INVALID' {New-Override $e @('ITEMDB_TOTAL_DROP') 61}
  }

  # ---- T20b I-41 group conditions
  Case 'T20b-1 I-41 code cannot be waived while effective mode is 0 and policy requires N1' {
    $e=New-Env -FixtureMode 0 -PolicyMode 2
    Expect-Code 'OVERRIDE_WAIVE_NOT_ALLOWED' {New-Override $e @('ITEMDB_IMPORTS_MISSING')}
  }
  Case 'T20b-2 I-41 code can be waived when effective mode 2, policy 2 and required files present' {
    $e=New-Env -FixtureMode 2 -PolicyMode 2
    $o=New-Override $e @('ITEMDB_IMPORTS_MISSING');Require ([bool]$o.id) 'allowed waive refused'
  }
  Case 'T20b-6 I-41 code cannot be waived when policy does not require N1, even if the conf happens to enable it' {
    $e=New-Env -FixtureMode 2 -PolicyMode 0
    Expect-Code 'OVERRIDE_WAIVE_NOT_ALLOWED' {New-Override $e @('MAP_ITEMDB_SIZE_MISMATCH')}
  }
  Case 'T20b-7 I-41 code cannot be waived while the effective mode is 0 even if required files are listed' {
    $e=New-Env -FixtureMode 0 -PolicyMode 2 -RequiredFilesAnyway
    Require ($e.check.guard.mode -eq 0 -and @($e.check.guard.required_files).Count -eq 3) 'fixture should have mode 0 with required files'
    Expect-Code 'OVERRIDE_WAIVE_NOT_ALLOWED' {New-Override $e @('MAP_ITEMDB_LINES_MISSING')}
  }
  Case 'T20b-3 same override cannot carry NATIVE_GUARD_OFF or GUARD_CONF_MISMATCH with an I-41 code' {
    $e=New-Env -FixtureMode 2 -PolicyMode 2
    foreach($extra in @('MAP_ITEMDB_NATIVE_GUARD_OFF','ITEMDB_GUARD_CONF_MISMATCH')){Expect-Code 'OVERRIDE_WAIVE_NOT_ALLOWED' {New-Override $e @('MAP_ITEMDB_COUNT_MISMATCH',$extra)}}
  }
  Case 'T20b-4 I-41 code cannot be waived while an n1-suspend is active' {
    $e=New-Env -FixtureMode 2 -PolicyMode 2
    New-MapItemDbN1Suspend -Runtime $e.runtime -Identity $e.identity -Slot $e.slot -Reason 'r' -ApprovedBy 'a' -Hours 2|Out-Null
    Expect-Code 'OVERRIDE_WAIVE_NOT_ALLOWED' {New-Override $e @('MAP_ITEMDB_CLEAR_SEEN')}
  }
  Case 'T20b-5 forged I-41 override is re-judged at use and rejected' {
    $e=New-Env -FixtureMode 0 -PolicyMode 2;$now=[datetimeoffset]::UtcNow;$id=('e'*32)
    $doc=[pscustomobject]@{id=$id;key=$e.check.key;chain_sha256=$e.check.chain.chain_sha256;waive=@('ITEMDB_IMPORTS_MISSING');reason='r';approved_by='a';created_utc=$now.AddMinutes(-1).UtcDateTime.ToString('o');expires_utc=$now.AddMinutes(20).UtcDateTime.ToString('o')}
    Write-ItemDbJson (Newer $e.runtime 'itemdb-override.json') $doc
    Add-MapItemDbLedgerEntry -Runtime $e.runtime -Entry ([pscustomobject]@{id=$id;kind='override';key=$e.check.key;created_utc=$doc.created_utc;expires_utc=$doc.expires_utc;outcome='CREATED';outcome_utc=$null})
    Write-MapItemDbAudit -Runtime $e.runtime -Action 'OVERRIDE_CREATED' -Key $e.check.key -Data @{id=$id;chain_sha256=$doc.chain_sha256;created_utc=$doc.created_utc;expires_utc=$doc.expires_utc;waive=@('ITEMDB_IMPORTS_MISSING');waive_csv='ITEMDB_IMPORTS_MISSING';reason='r';approved_by='a'}|Out-Null
    $u=Use-Override $e
    Require (-not $u.used -and $u.reason -ceq 'OVERRIDE_WAIVE_NOT_ALLOWED') ('wrong reason: '+$u.reason)
  }

  # ---- T20c CHAIN_UNREGISTERED only when the new Id set is a superset
  Case 'T20c-1 CHAIN_UNREGISTERED waive allowed for additions only; removals refused at creation' {
    $e=New-Env
    Write-GuardFixtureRegistration -Runtime $e.runtime -RathenaRoot $e.rathena -Policy (Get-GuardFixturePolicy) -ExePath $e.exe
    $e.slot=Get-MapItemDbSlot -Runtime $e.runtime -Identity $e.identity
    Write-GuardFixtureFile $e.rathena 'db/re/item_db_etc.yml' ("Header:`n  Type: ITEM_DB`n  Version: 3`nBody:`n  - Id: 502`n    AegisName: Item_502`n    Name: Item 502`n  - Id: 700`n    AegisName: Extra`n    Name: Extra`n")
    $e.check=Test-MapItemDbFiles -RathenaRoot $e.rathena -Slot $e.slot -ExePath $e.exe
    Require (@(@($e.check.codes)|Where-Object {$_ -match '^ITEMDB_CHAIN_UNREGISTERED'}).Count -eq 1) ('fixture should be an unregistered addition: '+(@($e.check.codes) -join '|'))
    $o=New-Override $e @('ITEMDB_CHAIN_UNREGISTERED');Require ([bool]$o.id) 'superset addition refused'
    $u=Use-Override $e;Require ($u.used -and $u.provisional) 'addition override not usable'
    Write-GuardFixtureFile $e.rathena 'db/re/item_db_etc.yml' ("Header:`n  Type: ITEM_DB`n  Version: 3`nBody:`n  - Id: 700`n    AegisName: Extra`n    Name: Extra`n")
    $e.check=Test-MapItemDbFiles -RathenaRoot $e.rathena -Slot $e.slot -ExePath $e.exe
    Expect-Code 'OVERRIDE_WAIVE_NOT_ALLOWED' {New-Override $e @('ITEMDB_CHAIN_UNREGISTERED')}
  }

  # ---- T20d n1-suspend
  Case 'T20d-2 valid suspend is applied repeatedly without being consumed' {
    $e=New-Env -FixtureMode 0 -PolicyMode 2
    $s=New-MapItemDbN1Suspend -Runtime $e.runtime -Identity $e.identity -Slot $e.slot -Reason 'r' -ApprovedBy 'a' -Hours 2
    Require ((Ledger-Outcome $e $s.id) -ceq 'CREATED' -and (Audit-Actions $e) -contains 'N1_SUSPEND_CREATED') 'suspend creation not recorded'
    for($i=0;$i -lt 2;$i++){
      $a=Use-MapItemDbN1Suspend -Runtime $e.runtime -Identity $e.identity -Slot $e.slot -Key $e.check.key
      Require ($a.active -and $a.id -ceq $s.id) ('suspend not applied #'+$i)
    }
    Require ([IO.File]::Exists((Newer $e.runtime 'itemdb-n1-suspend.json'))) 'suspend file renamed by use'
    Require ((Ledger-Outcome $e $s.id) -ceq 'CREATED') 'suspend ledger changed by use'
    Require (@((Audit-Actions $e)|Where-Object {$_ -ceq 'N1_SUSPEND_APPLIED'}).Count -eq 2) 'expected exactly two APPLIED lines'
    Require (-not (Audit-Actions $e).Contains('N1_SUSPEND_USED')) 'suspend wrote a USED line'
  }
  Case 'T20d-3 expired suspend is retired and no longer active' {
    $e=New-Env -FixtureMode 0 -PolicyMode 2
    $s=New-MapItemDbN1Suspend -Runtime $e.runtime -Identity $e.identity -Slot $e.slot -Reason 'r' -ApprovedBy 'a' -Hours 1
    $script:clock=[datetimeoffset]::UtcNow.AddMinutes(61)
    try{$a=Use-MapItemDbN1Suspend -Runtime $e.runtime -Identity $e.identity -Slot $e.slot -Key $e.check.key}finally{$script:clock=$null}
    Require (-not $a.active -and $a.reason -ceq 'N1_SUSPEND_EXPIRED') ('wrong reason: '+$a.reason)
    Require ([IO.File]::Exists((Newer $e.runtime ('itemdb-n1-suspend.expired-'+$s.id+'.json'))) -and (Ledger-Outcome $e $s.id) -ceq 'EXPIRED') 'expiry not recorded'
  }
  Case 'T20d-1 replay, handwritten and clock-regressed suspends are rejected' {
    $e=New-Env -FixtureMode 0 -PolicyMode 2;$now=[datetimeoffset]::UtcNow
    # handwritten, not in ledger
    Write-ItemDbJson (Newer $e.runtime 'itemdb-n1-suspend.json') ([pscustomobject]@{id=('f'*32);reason='x';approved_by='x';created_utc=$now.UtcDateTime.ToString('o');expires_utc=$now.AddHours(2).UtcDateTime.ToString('o')})
    $a=Use-MapItemDbN1Suspend -Runtime $e.runtime -Identity $e.identity -Slot $e.slot -Key $e.check.key
    Require (-not $a.active -and $a.reason -ceq 'N1_SUSPEND_NOT_IN_LEDGER') ('handwritten wrong reason: '+$a.reason)
    # clock regression
    $f=New-Env -FixtureMode 0 -PolicyMode 2
    $s=New-MapItemDbN1Suspend -Runtime $f.runtime -Identity $f.identity -Slot $f.slot -Reason 'r' -ApprovedBy 'a' -Hours 2
    $script:clock=[datetimeoffset]::UtcNow.AddMinutes(-10)
    try{$b=Use-MapItemDbN1Suspend -Runtime $f.runtime -Identity $f.identity -Slot $f.slot -Key $f.check.key}finally{$script:clock=$null}
    Require (-not $b.active -and $b.reason -ceq 'N1_SUSPEND_CLOCK_REGRESSED') ('clock wrong reason: '+$b.reason)
  }
  Case 'T20d-4 suspend limits: one active, 24 hour cap, 3 per 7 days' {
    $e=New-Env -FixtureMode 0 -PolicyMode 2
    Expect-Code 'N1_SUSPEND_TTL_INVALID' {New-MapItemDbN1Suspend -Runtime $e.runtime -Identity $e.identity -Slot $e.slot -Reason 'r' -ApprovedBy 'a' -Hours 25}
    Expect-Code 'N1_SUSPEND_TTL_INVALID' {New-MapItemDbN1Suspend -Runtime $e.runtime -Identity $e.identity -Slot $e.slot -Reason 'r' -ApprovedBy 'a' -Hours 0}
    New-MapItemDbN1Suspend -Runtime $e.runtime -Identity $e.identity -Slot $e.slot -Reason 'r' -ApprovedBy 'a' -Hours 1|Out-Null
    Expect-Code 'N1_SUSPEND_ALREADY_ACTIVE' {New-MapItemDbN1Suspend -Runtime $e.runtime -Identity $e.identity -Slot $e.slot -Reason 'r' -ApprovedBy 'a' -Hours 1}
    $script:clock=[datetimeoffset]::UtcNow.AddHours(2)
    try{
      New-MapItemDbN1Suspend -Runtime $e.runtime -Identity $e.identity -Slot $e.slot -Reason 'r' -ApprovedBy 'a' -Hours 1|Out-Null
      $script:clock=[datetimeoffset]::UtcNow.AddHours(4)
      New-MapItemDbN1Suspend -Runtime $e.runtime -Identity $e.identity -Slot $e.slot -Reason 'r' -ApprovedBy 'a' -Hours 1|Out-Null
      $script:clock=[datetimeoffset]::UtcNow.AddHours(6)
      Expect-Code 'N1_SUSPEND_QUOTA_EXCEEDED' {New-MapItemDbN1Suspend -Runtime $e.runtime -Identity $e.identity -Slot $e.slot -Reason 'r' -ApprovedBy 'a' -Hours 1}
    }finally{$script:clock=$null}
  }

  # ---- 2.0.8 matrix
  Case 'matrix: admin classes follow identity mode, reason and marker state' {
    $cases=@(
      @{mode='STRICT';reason='PRODUCTION';marker='OK';baseline=$null;recovery=$null;waiver=$null}
      @{mode='STRICT';reason='PRODUCTION';marker='ABSENT';baseline='ITEMDB_BASELINE_FROZEN:marker_absent';recovery=$null;waiver=$null}
      @{mode='STRICT';reason='PRODUCTION';marker='UNREADABLE';baseline='ITEMDB_BASELINE_FROZEN:marker_unreadable';recovery=$null;waiver=$null}
      @{mode='STRICT';reason='UNCLASSIFIED';marker='OK';baseline=$null;recovery=$null;waiver=$null}
      @{mode='STRICT';reason='IDENTITY_ERROR';marker='OK';baseline='ITEMDB_BASELINE_FROZEN:identity_error';recovery=$null;waiver='MAP_SLOT_IDENTITY_ERROR'}
      @{mode='STRICT';reason='IMPERSONATION';marker='OK';baseline='MAP_SLOT_IMPERSONATES_PRODUCTION';recovery='MAP_SLOT_IMPERSONATES_PRODUCTION';waiver='MAP_SLOT_IMPERSONATES_PRODUCTION'}
      @{mode='ISOLATED';reason=$null;marker='ABSENT';baseline='ITEMDB_SLOT_UNPROTECTED';recovery='ITEMDB_SLOT_UNPROTECTED';waiver='ITEMDB_SLOT_UNPROTECTED';unprotected=$true}
    )
    foreach($c in $cases){
      $id=New-GuardFixtureIdentity -Mode $c.mode -Reason $(if($c.reason){$c.reason}else{'PRODUCTION'}) -Marker $c.marker
      if($c.unprotected){$id.protected=$false}
      foreach($class in @('baseline','recovery','waiver')){
        $want=$c[$class];$got=$null
        try{Assert-MapItemDbAdminAllowed -Identity $id -Class $class}catch{$got=$_.Exception.Message}
        Require ($got -ceq $want) ('matrix '+$c.mode+'/'+$c.reason+'/'+$c.marker+' '+$class+': got '+$got+' want '+$want)
      }
    }
  }
  Case 'matrix: opt-in protected ISOLATED slot may write baselines and does not freeze on marker loss' {
    $id=New-GuardFixtureIdentity -Mode ISOLATED -Marker ABSENT;$id.protected=$true;$id.baseline_writable=$true;$id.baseline_frozen_reason=$null
    foreach($class in @('baseline','recovery','waiver')){Assert-MapItemDbAdminAllowed -Identity $id -Class $class}
  }

  # ---- clear-refusal
  Case 'clear-refusal removes exactly one key, audits it, and refuses unknown or unprotected' {
    $e=New-Env
    Write-MapItemDbRefusal -Runtime $e.runtime -Key ('1'*64) -Code 'MAP_ITEMDB_COUNT_MISMATCH:a:1:2'
    Write-MapItemDbRefusal -Runtime $e.runtime -Key ('2'*64) -Code 'MAP_ITEMDB_CLEAR_SEEN:1'
    Clear-MapItemDbRefusal -Runtime $e.runtime -Identity $e.identity -Key ('1'*64) -Reason 'r' -ApprovedBy 'a'|Out-Null
    $left=@(Read-ItemDbRefusalList -Runtime $e.runtime);Require ($left.Count -eq 1 -and $left[0].key -ceq ('2'*64)) 'wrong refusal removed'
    Require ((Audit-Actions $e) -contains 'REFUSAL_CLEARED') 'clear not audited'
    Expect-Code 'REFUSAL_NOT_FOUND' {Clear-MapItemDbRefusal -Runtime $e.runtime -Identity $e.identity -Key ('9'*64) -Reason 'r' -ApprovedBy 'a'}
    $iso=New-GuardFixtureIdentity -Mode ISOLATED;$iso.protected=$false
    Expect-Code 'ITEMDB_SLOT_UNPROTECTED' {Clear-MapItemDbRefusal -Runtime $e.runtime -Identity $iso -Key ('2'*64) -Reason 'r' -ApprovedBy 'a'}
    Require (@(Read-ItemDbRefusalList -Runtime $e.runtime).Count -eq 1) 'refused clear changed list'
  }

  # ---- policy-install
  Case 'policy-install validates, audits with the prior hash, and respects baseline freeze' {
    $e=New-Env -NoPolicy
    Require ($e.slot.policy_code -ceq 'ITEMDB_POLICY_MISSING') 'fixture should start without policy'
    $bad=Get-GuardFixturePolicy;$bad.bootstrap_err_max=5
    Expect-Code 'ITEMDB_POLICY_INCOMPLETE' {Install-MapItemDbPolicy -Runtime $e.runtime -Identity $e.identity -Policy $bad -Reason 'r' -ApprovedBy 'a'}
    Require (-not [IO.File]::Exists((Newer $e.runtime 'itemdb-guard-policy.json'))) 'invalid policy written'
    $r1=Install-MapItemDbPolicy -Runtime $e.runtime -Identity $e.identity -Policy (Get-GuardFixturePolicy) -Reason 'r' -ApprovedBy 'a'
    Require ((Get-MapItemDbSlot -Runtime $e.runtime -Identity $e.identity).policy_code -eq $null) 'installed policy not loadable'
    $r2=Install-MapItemDbPolicy -Runtime $e.runtime -Identity $e.identity -Policy (Get-GuardFixturePolicy -NativeMode 2) -Reason 'r2' -ApprovedBy 'a'
    $lines=@(@((Read-MapItemDbAuditChain -Runtime $e.runtime).records)|Where-Object {$_.value.action -ceq 'POLICY_INSTALLED'})
    Require ($lines.Count -eq 2 -and -not $lines[0].value.previous_sha256 -and $lines[1].value.previous_sha256 -match '^[A-F0-9]{64}$') 'prior hash not audited'
    $frozen=New-GuardFixtureIdentity -Marker ABSENT
    Expect-Code 'ITEMDB_BASELINE_FROZEN:marker_absent' {Install-MapItemDbPolicy -Runtime $e.runtime -Identity $frozen -Policy (Get-GuardFixturePolicy) -Reason 'r' -ApprovedBy 'a'}
  }

  # ---- ledger bound
  Case 'ledger keeps the newest 64, audits drops and removes dropped ids renamed files' {
    $e=New-Env;$now=[datetimeoffset]::UtcNow
    for($i=1;$i -le 66;$i++){
      $id=('{0:x32}' -f $i)
      Add-MapItemDbLedgerEntry -Runtime $e.runtime -Entry ([pscustomobject]@{id=$id;kind='override';key=('k'+$i);created_utc=$now.AddSeconds($i).UtcDateTime.ToString('o');expires_utc=$now.AddHours(1).UtcDateTime.ToString('o');outcome='USED';outcome_utc=$now.AddSeconds($i).UtcDateTime.ToString('o')})
      if($i -le 2){Write-ItemDbJson (Newer $e.runtime ('itemdb-override.used-'+$id+'.json')) @{id=$id}}
    }
    $l=@(Ledger $e);Require ($l.Count -eq 64) ('ledger not bounded: '+$l.Count)
    Require (-not (@($l|ForEach-Object id) -contains ('{0:x32}' -f 1)) -and (@($l|ForEach-Object id) -contains ('{0:x32}' -f 66))) 'drop order wrong'
    Require ((Audit-Actions $e|Where-Object {$_ -ceq 'LEDGER_DROPPED'}).Count -eq 2) 'drops not audited'
    Require (-not [IO.File]::Exists((Newer $e.runtime ('itemdb-override.used-'+('{0:x32}' -f 1)+'.json')))) 'dropped id renamed file kept'
  }
  Case 'dropped id is later treated as not in ledger' {
    $e=New-Env;$o=New-Override $e;$now=[datetimeoffset]::UtcNow
    for($i=1;$i -le 64;$i++){Add-MapItemDbLedgerEntry -Runtime $e.runtime -Entry ([pscustomobject]@{id=('{0:x32}' -f (1000+$i));kind='n1-suspend';key='N1';created_utc=$now.AddSeconds($i).UtcDateTime.ToString('o');expires_utc=$now.AddHours(1).UtcDateTime.ToString('o');outcome='EXPIRED';outcome_utc=$now.AddSeconds($i).UtcDateTime.ToString('o')})}
    Require ($null -eq (Ledger-Outcome $e $o.id)) 'old entry survived overflow'
    $u=Use-Override $e
    Require (-not $u.used -and $u.reason -ceq 'OVERRIDE_NOT_IN_LEDGER') ('wrong reason: '+$u.reason)
  }
}finally{
  foreach($r in $roots){try{Remove-GuardFixtureRoot $r}catch{}}
  $failed=@($results|Where-Object {-not $_.passed})
  $doc=[ordered]@{suite='itemdb-ledger';scope='Component subset, not T1-T38 acceptance';passed=@($results|Where-Object passed).Count;failed=$failed.Count;cases=$results}
  if($EvidencePath){[IO.File]::WriteAllText($EvidencePath,($doc|ConvertTo-Json -Depth 6),[Text.UTF8Encoding]::new($false))}
  $doc|ConvertTo-Json -Depth 6
  if($failed.Count){exit 1}
}
