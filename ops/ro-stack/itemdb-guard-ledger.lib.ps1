# G8L-211 I-41 administrative waivers and approvals (design 2.0.8, 2.4, 4.2, 4.4, 3.9).
# Import defines functions only. Mutating callers hold lifecycle.lock + exclusive itemdb-guard.lock first
# (launcher use of override/n1-suspend runs under the shared guard and relies on the bounded state writer mutex).
# No function here retries, sleeps, polls or starts a timer.

function Assert-MapItemDbAdminAllowed {
  # 2.0.8 matrix. Class: baseline (health baseline writes), recovery (R4/clear-refusal/stop-map),
  # waiver (override/n1-suspend), marker (production-marker-install).
  param([Parameter(Mandatory=$true)]$Identity,[Parameter(Mandatory=$true)][ValidateSet('baseline','recovery','waiver','marker')][string]$Class)
  $mode=Get-ItemDbStateField $Identity 'mode';$reason=Get-ItemDbStateField $Identity 'reason'
  if((Get-ItemDbStateField $Identity 'protected') -ne $true){throw 'ITEMDB_SLOT_UNPROTECTED'}
  if($mode -ceq 'STRICT'){
    if($reason -ceq 'IMPERSONATION'){throw 'MAP_SLOT_IMPERSONATES_PRODUCTION'}
    if($Class -in @('waiver','marker') -and $reason -ceq 'IDENTITY_ERROR'){throw 'MAP_SLOT_IDENTITY_ERROR'}
    if($Class -ceq 'marker' -and $reason -cne 'PRODUCTION'){throw 'PRODUCTION_MARKER_PRECONDITION:identity'}
    if($Class -ceq 'baseline' -and (Get-ItemDbStateField $Identity 'baseline_writable') -ne $true){throw ('ITEMDB_BASELINE_FROZEN:'+[string](Get-ItemDbStateField $Identity 'baseline_frozen_reason'))}
    return
  }
  if($mode -cin @('ISOLATED','DEV')){
    if($Class -ceq 'marker'){throw 'PRODUCTION_MARKER_PRECONDITION:identity'}
    if($Class -ceq 'baseline' -and (Get-ItemDbStateField $Identity 'baseline_writable') -ne $true){throw ('ITEMDB_BASELINE_FROZEN:'+[string](Get-ItemDbStateField $Identity 'baseline_frozen_reason'))}
    return
  }
  throw 'MAP_SLOT_IDENTITY_ERROR'
}

# ---- ledger (64 entries, newest kept; dropped ids are "not in ledger" afterwards)
function Test-ItemDbLedgerEntry {
  param($Entry)
  try{
    if((Get-ItemDbStateField $Entry 'id') -notmatch '^[a-f0-9]{32}$'){return $false}
    if((Get-ItemDbStateField $Entry 'kind') -cnotin @('override','n1-suspend')){return $false}
    if(-not (Test-ItemDbStateString (Get-ItemDbStateField $Entry 'key') 256)){return $false}
    if((Get-ItemDbStateField $Entry 'outcome') -cnotin @('CREATED','USED','REJECTED','EXPIRED')){return $false}
    $t=[datetimeoffset]::MinValue
    foreach($name in @('created_utc','expires_utc')){if(-not (TryConvertFrom-ItemDbStateTimestamp (Get-ItemDbStateField $Entry $name) ([ref]$t))){return $false}}
    $o=Get-ItemDbStateField $Entry 'outcome_utc'
    if((Get-ItemDbStateField $Entry 'outcome') -ceq 'CREATED'){if($null -ne $o){return $false}}
    elseif(-not (TryConvertFrom-ItemDbStateTimestamp $o ([ref]$t))){return $false}
    return $true
  }catch{return $false}
}

function Read-MapItemDbLedger {
  param([Parameter(Mandatory=$true)][string]$Runtime)
  $text=Read-ItemDbStateText -Path (Join-Path $Runtime 'itemdb-override-ledger.json') -MaxBytes 262144
  if($null -eq $text){return @()}
  try{
    if(-not $text.TrimStart().StartsWith('[')){throw 'not_array'}
    $parsed=ConvertFrom-Json -InputObject $text -ErrorAction Stop
    $list=@();if($null -ne $parsed){$list=@($parsed)}
    if($list.Count -gt 64){throw 'bound'}
    $ids=[Collections.Generic.HashSet[string]]::new()
    foreach($v in $list){if(-not (Test-ItemDbLedgerEntry $v) -or -not $ids.Add([string]$v.id)){throw 'entry'}}
    return $list
  }catch{throw ('ITEMDB_STATE_INVALID:ledger:'+$_.Exception.Message)}
}

function Get-ItemDbRenamedStateFiles {
  param([string]$Runtime,[string]$Id)
  $found=@()
  foreach($stem in @('itemdb-override','itemdb-n1-suspend')){
    foreach($kind in @('used','expired','rejected')){$p=Join-Path $Runtime ($stem+'.'+$kind+'-'+$Id+'.json');if([IO.File]::Exists($p)){$found+=$p}}
  }
  return $found
}

function Add-MapItemDbLedgerEntry {
  param([Parameter(Mandatory=$true)][string]$Runtime,[Parameter(Mandatory=$true)]$Entry)
  if(-not (Test-ItemDbLedgerEntry $Entry)){throw 'ITEMDB_STATE_INVALID:ledger_entry'}
  $lock=Enter-ItemDbStateWriter -Runtime $Runtime
  try{
    $list=@(Read-MapItemDbLedger -Runtime $Runtime)
    if(@($list|Where-Object {$_.id -ceq $Entry.id}).Count){throw 'ITEMDB_STATE_INVALID:ledger_duplicate'}
    $list+=,$Entry
    $dropped=@()
    while($list.Count -gt 64){$dropped+=,$list[0];$list=@($list[1..($list.Count-1)])}
    foreach($d in $dropped){
      Write-MapItemDbAudit -Runtime $Runtime -Action 'LEDGER_DROPPED' -Key ([string]$d.key) -Data @{id=$d.id;kind=$d.kind;outcome=$d.outcome}|Out-Null
    }
    Write-ItemDbJson -Path (Join-Path $Runtime 'itemdb-override-ledger.json') -Value $list -MaxBytes 262144
    # Renamed state files are bounded by the ledger: once an id leaves it, its files go too.
    foreach($d in $dropped){foreach($p in (Get-ItemDbRenamedStateFiles -Runtime $Runtime -Id $d.id)){[IO.File]::Delete($p)}}
  }finally{Exit-ItemDbStateWriter -Handle $lock}
}

function Set-MapItemDbLedgerOutcome {
  param([Parameter(Mandatory=$true)][string]$Runtime,[Parameter(Mandatory=$true)][string]$Id,[Parameter(Mandatory=$true)][ValidateSet('USED','REJECTED','EXPIRED')][string]$Outcome)
  $lock=Enter-ItemDbStateWriter -Runtime $Runtime
  try{
    $list=@(Read-MapItemDbLedger -Runtime $Runtime);$hit=$false
    foreach($v in $list){if($v.id -ceq $Id){
      if($v.outcome -cne 'CREATED'){throw 'ITEMDB_STATE_INVALID:ledger_outcome_final'}
      $v.outcome=$Outcome;$v.outcome_utc=(Get-ItemDbNowUtc).UtcDateTime.ToString('o');$hit=$true
    }}
    if(-not $hit){throw 'ITEMDB_STATE_INVALID:ledger_missing'}
    Write-ItemDbJson -Path (Join-Path $Runtime 'itemdb-override-ledger.json') -Value $list -MaxBytes 262144
  }finally{Exit-ItemDbStateWriter -Handle $lock}
}

function Move-ItemDbStateFile {
  param([string]$From,[string]$To)
  if([IO.File]::Exists($To)){[IO.File]::Delete($To)}
  [IO.File]::Move($From,$To)
}

function Test-ItemDbClockNotRegressed {
  # now must not precede the newest audit line nor any ledger timestamp (design 4.2 item 4).
  param([string]$Runtime)
  try{
    $chain=Read-MapItemDbAuditChain -Runtime $Runtime
    $latest=[datetimeoffset]::MinValue;$t=[datetimeoffset]::MinValue
    if($chain.records.Count){if(TryConvertFrom-ItemDbStateTimestamp $chain.records[$chain.records.Count-1].value.utc ([ref]$t)){$latest=$t}else{return $false}}
    foreach($v in @(Read-MapItemDbLedger -Runtime $Runtime)){
      foreach($name in @('created_utc','outcome_utc')){
        $x=Get-ItemDbStateField $v $name
        if($null -ne $x -and (TryConvertFrom-ItemDbStateTimestamp $x ([ref]$t)) -and $t -gt $latest){$latest=$t}
      }
    }
    return ((Get-ItemDbNowUtc) -ge $latest)
  }catch{return $false}
}

# ---- waiver rules (4.2)
function Get-ItemDbBaseCode {param([string]$Code);return ($Code -split ':|\|',2)[0]}

function Get-ItemDbWaivableCodes {
  return [pscustomobject]@{
    always=@('MAP_ITEMDB_REFUSED','ITEMDB_TOTAL_DROP','MAP_ITEMDB_LOAD_ERRORS','ITEMDB_STATUS_SILENCED')
    chain='ITEMDB_CHAIN_UNREGISTERED'
    i41=@('ITEMDB_IMPORTS_MISSING','ITEMDB_HEADER_KEY','MAP_ITEMDB_LINES_MISSING','MAP_ITEMDB_COUNT_MISMATCH','MAP_ITEMDB_SIZE_MISMATCH','MAP_ITEMDB_CLEAR_SEEN','MAP_ITEMDB_HARD_ERROR')
  }
}

function Get-MapItemDbRegisteredIds {
  # Id set of the registered chain, kept in the snapshot meta.json. $null when no registration or snapshot exists.
  param([string]$Runtime,$Slot)
  $reg=Get-ItemDbStateField $Slot 'registration'
  if($null -eq $reg){return $null}
  $chain=[string](Get-ItemDbStateField $reg 'chain_sha256')
  if($chain -notmatch '^[A-Fa-f0-9]{64}$'){return $null}
  $meta=Read-ItemDbJson -Path (Join-Path $Runtime ('itemdb-registered\'+$chain+'\meta.json')) -MaxBytes 4194304
  if($null -eq $meta){return $null}
  $ids=Get-ItemDbStateField $meta 'ids'
  if($null -eq $ids){return $null}
  return ,@([int[]]@($ids))
}

function Test-MapItemDbN1SuspendActive {
  # Light, read-only test (no provenance): a well-formed unexpired suspend file exists.
  param([string]$Runtime)
  try{
    $doc=Read-ItemDbJson -Path (Join-Path $Runtime 'itemdb-n1-suspend.json') -MaxBytes 65536
    if($null -eq $doc){return $false}
    $e=[datetimeoffset]::MinValue
    if(-not (TryConvertFrom-ItemDbStateTimestamp $doc.expires_utc ([ref]$e))){return $false}
    return ($e -gt (Get-ItemDbNowUtc))
  }catch{return $false}
}

function Test-MapItemDbWaiveRequest {
  # Throws OVERRIDE_WAIVE_NOT_ALLOWED:<code>. Judged at creation and again at use.
  param($Waive,$Check,$Slot,[bool]$N1SuspendActive,$RegisteredIds)
  $set=Get-ItemDbWaivableCodes
  $list=@($Waive)
  if($list.Count -lt 1 -or $list.Count -gt 16){throw 'OVERRIDE_WAIVE_NOT_ALLOWED:count'}
  $seen=[Collections.Generic.HashSet[string]]::new()
  foreach($code in $list){
    if($code -isnot [string] -or -not $seen.Add($code)){throw 'OVERRIDE_WAIVE_NOT_ALLOWED:duplicate_or_type'}
    if($code -cnotin $set.always -and $code -cne $set.chain -and $code -cnotin $set.i41){throw ('OVERRIDE_WAIVE_NOT_ALLOWED:'+$code)}
  }
  $i41=@($list|Where-Object {$_ -cin $set.i41})
  if($i41.Count){
    $policy=Get-ItemDbStateField $Slot 'policy'
    if($null -eq $policy -or [int]$policy.native_mode_required -ne 2){throw ('OVERRIDE_WAIVE_NOT_ALLOWED:'+$i41[0]+':policy_not_n1')}
    if($N1SuspendActive){throw ('OVERRIDE_WAIVE_NOT_ALLOWED:'+$i41[0]+':n1_suspend_active')}
    $guard=Get-ItemDbStateField $Check 'guard'
    if($null -eq $guard -or [int]$guard.mode -ne 2){throw ('OVERRIDE_WAIVE_NOT_ALLOWED:'+$i41[0]+':effective_mode')}
    foreach($req in @($policy.required_files)){if(@($guard.required_files) -notcontains $req){throw ('OVERRIDE_WAIVE_NOT_ALLOWED:'+$i41[0]+':required_files')}}
  }
  if($list -ccontains $set.chain){
    $now=Get-ItemDbStateField (Get-ItemDbStateField $Check 'chain') 'ids'
    if($null -eq $RegisteredIds -or $null -eq $now){throw 'OVERRIDE_WAIVE_NOT_ALLOWED:ITEMDB_CHAIN_UNREGISTERED:no_registered_ids'}
    $have=[Collections.Generic.HashSet[int]]::new([int[]]@($now))
    foreach($id in $RegisteredIds){if(-not $have.Contains([int]$id)){throw 'OVERRIDE_WAIVE_NOT_ALLOWED:ITEMDB_CHAIN_UNREGISTERED:ids_removed'}}
  }
}

function Get-ItemDbWaiveCsv {param($Waive);$s=[string[]]@($Waive);[Array]::Sort($s,[StringComparer]::Ordinal);return ($s -join ',')}

# ---- override (4.2)
function Test-ItemDbOverrideDoc {
  param($Doc)
  try{
    if((Get-ItemDbStateField $Doc 'id') -notmatch '^[a-f0-9]{32}$'){return $false}
    if((Get-ItemDbStateField $Doc 'key') -notmatch '^[A-Fa-f0-9]{64}$' -or (Get-ItemDbStateField $Doc 'chain_sha256') -notmatch '^[A-Fa-f0-9]{64}$'){return $false}
    $w=Get-ItemDbStateField $Doc 'waive';if($w -isnot [array] -or $w.Count -lt 1 -or $w.Count -gt 16){return $false}
    foreach($c in $w){if(-not (Test-ItemDbStateString $c 128)){return $false}}
    foreach($n in @('reason','approved_by')){if(-not (Test-ItemDbStateString (Get-ItemDbStateField $Doc $n))){return $false}}
    $t=[datetimeoffset]::MinValue
    foreach($n in @('created_utc','expires_utc')){if(-not (TryConvertFrom-ItemDbStateTimestamp (Get-ItemDbStateField $Doc $n) ([ref]$t))){return $false}}
    return $true
  }catch{return $false}
}

function New-MapItemDbOverride {
  param([Parameter(Mandatory=$true)][string]$Runtime,[Parameter(Mandatory=$true)]$Identity,[Parameter(Mandatory=$true)]$Slot,[Parameter(Mandatory=$true)]$Check,
    [Parameter(Mandatory=$true)][AllowEmptyCollection()][string[]]$Waive,[Parameter(Mandatory=$true)][string]$Reason,[Parameter(Mandatory=$true)][string]$ApprovedBy,[Parameter(Mandatory=$true)][int]$TtlMinutes)
  Assert-MapItemDbAdminAllowed -Identity $Identity -Class waiver
  if(-not (Test-ItemDbStateString $Reason) -or -not (Test-ItemDbStateString $ApprovedBy)){throw 'OVERRIDE_INVALID:reason_or_approver'}
  $policy=Get-ItemDbStateField $Slot 'policy'
  if($null -eq $policy){throw 'ITEMDB_POLICY_MISSING'}
  if($TtlMinutes -lt 1 -or $TtlMinutes -gt [int]$policy.override_ttl_max_min){throw 'OVERRIDE_TTL_INVALID'}
  $lock=Enter-ItemDbStateWriter -Runtime $Runtime
  try{
    $path=Join-Path $Runtime 'itemdb-override.json'
    $now=Get-ItemDbNowUtc
    if([IO.File]::Exists($path)){
      $existing=Read-ItemDbJson -Path $path -MaxBytes 65536
      $expires=[datetimeoffset]::MinValue
      if((Test-ItemDbOverrideDoc $existing) -and (TryConvertFrom-ItemDbStateTimestamp $existing.expires_utc ([ref]$expires)) -and $expires -gt $now){throw 'OVERRIDE_ALREADY_ACTIVE'}
      Retire-MapItemDbStateDoc -Runtime $Runtime -Stem 'itemdb-override' -Doc $existing -Kind expired -AuditAction 'OVERRIDE_EXPIRED'|Out-Null
    }
    Test-MapItemDbWaiveRequest -Waive $Waive -Check $Check -Slot $Slot -N1SuspendActive (Test-MapItemDbN1SuspendActive -Runtime $Runtime) -RegisteredIds (Get-MapItemDbRegisteredIds -Runtime $Runtime -Slot $Slot)
    $window=[int]$policy.override_quota.window_days;$limit=[int]$policy.override_quota.per_key
    $recent=@(Read-MapItemDbLedger -Runtime $Runtime|Where-Object {$_.kind -ceq 'override' -and $_.key -ceq $Check.key -and ([datetimeoffset]::Parse($_.created_utc,[Globalization.CultureInfo]::InvariantCulture)) -gt $now.AddDays(-$window)})
    if($recent.Count -ge $limit){throw 'OVERRIDE_QUOTA_EXCEEDED'}
    $id=[guid]::NewGuid().ToString('N')
    $created=$now.UtcDateTime.ToString('o');$expiresText=$now.AddMinutes($TtlMinutes).UtcDateTime.ToString('o')
    $doc=[pscustomobject]@{id=$id;key=$Check.key;chain_sha256=$Check.chain.chain_sha256;waive=@($Waive);reason=$Reason;approved_by=$ApprovedBy;created_utc=$created;expires_utc=$expiresText}
    # Provenance first: an interrupted creation leaves an unused audit line, never a usable override without one.
    $audit=Write-MapItemDbAudit -Runtime $Runtime -Action 'OVERRIDE_CREATED' -Key $Check.key -Data @{id=$id;chain_sha256=$doc.chain_sha256;created_utc=$created;expires_utc=$expiresText;waive=@($Waive);waive_csv=(Get-ItemDbWaiveCsv $Waive);reason=$Reason;approved_by=$ApprovedBy}
    Add-MapItemDbLedgerEntry -Runtime $Runtime -Entry ([pscustomobject]@{id=$id;kind='override';key=$Check.key;created_utc=$created;expires_utc=$expiresText;outcome='CREATED';outcome_utc=$null})
    Write-ItemDbJson -Path $path -Value $doc -MaxBytes 65536
    return [pscustomobject]@{id=$id;key=$Check.key;waive=@($Waive);expires_utc=$expiresText;seq=$audit.seq;audit_head_sha256=$audit.audit_head_sha256}
  }finally{Exit-ItemDbStateWriter -Handle $lock}
}

function Retire-MapItemDbStateDoc {
  # Renames the active doc to <stem>.<kind>-<id>.json, settles the ledger entry when it is still CREATED, audits it.
  param([string]$Runtime,[string]$Stem,$Doc,[ValidateSet('used','expired','rejected')][string]$Kind,[string]$AuditAction,[string[]]$Codes=@(),[string]$Key)
  $path=Join-Path $Runtime ($Stem+'.json')
  $id=[string](Get-ItemDbStateField $Doc 'id')
  $valid=($id -match '^[a-f0-9]{32}$')
  $target=if($valid){Join-Path $Runtime ($Stem+'.'+$Kind+'-'+$id+'.json')}else{Join-Path $Runtime ($Stem+'.rejected-invalid.json')}
  if([IO.File]::Exists($path)){Move-ItemDbStateFile -From $path -To $target}
  if($valid){
    $entry=@(Read-MapItemDbLedger -Runtime $Runtime|Where-Object {$_.id -ceq $id})
    if($entry.Count -eq 1 -and $entry[0].outcome -ceq 'CREATED'){
      $outcome=@{used='USED';expired='EXPIRED';rejected='REJECTED'}[$Kind]
      Set-MapItemDbLedgerOutcome -Runtime $Runtime -Id $id -Outcome $outcome
    }
  }
  return Write-MapItemDbAudit -Runtime $Runtime -Action $AuditAction -Key $Key -Codes $Codes -Data @{id=$(if($valid){$id}else{'invalid'})}
}

function Use-MapItemDbOverride {
  # Re-validates everything (4.2) and, only when all hold, records USED before the caller spawns.
  # Never throws for a bad override: a rejected override is renamed, recorded and simply does not waive.
  param([Parameter(Mandatory=$true)][string]$Runtime,[Parameter(Mandatory=$true)]$Identity,[Parameter(Mandatory=$true)]$Slot,[Parameter(Mandatory=$true)]$Check,
    # -DryRun runs every check but writes nothing (preflight reports whether the override would be usable).
    [switch]$DryRun)
  $none={param($Reason)[pscustomobject]@{used=$false;id=$null;waive=@();provisional=$false;reason=$Reason;ttl_remaining_s=0}}
  $lock=Enter-ItemDbStateWriter -Runtime $Runtime
  try{
    $path=Join-Path $Runtime 'itemdb-override.json'
    if(-not [IO.File]::Exists($path)){return (& $none $null)}
    $doc=Read-ItemDbJson -Path $path -MaxBytes 65536
    $reject={
      param($Reason,$Id)
      if(-not $DryRun){Retire-MapItemDbStateDoc -Runtime $Runtime -Stem 'itemdb-override' -Doc $doc -Kind rejected -AuditAction 'OVERRIDE_REJECTED' -Codes @($Reason) -Key $Check.key|Out-Null}
      return (& $none $Reason)
    }
    if(-not (Test-ItemDbOverrideDoc $doc)){return (& $reject 'OVERRIDE_INVALID')}
    $now=Get-ItemDbNowUtc;$created=[datetimeoffset]::MinValue;$expires=[datetimeoffset]::MinValue
    [void](TryConvertFrom-ItemDbStateTimestamp $doc.created_utc ([ref]$created));[void](TryConvertFrom-ItemDbStateTimestamp $doc.expires_utc ([ref]$expires))
    if($expires -le $now){
      if(-not $DryRun){Retire-MapItemDbStateDoc -Runtime $Runtime -Stem 'itemdb-override' -Doc $doc -Kind expired -AuditAction 'OVERRIDE_EXPIRED' -Key $Check.key|Out-Null}
      return (& $none 'OVERRIDE_EXPIRED')
    }
    # 1. ledger
    $entry=@(Read-MapItemDbLedger -Runtime $Runtime|Where-Object {$_.id -ceq $doc.id})
    if($entry.Count -ne 1 -or $entry[0].kind -cne 'override'){return (& $reject 'OVERRIDE_NOT_IN_LEDGER')}
    if($entry[0].outcome -cne 'CREATED'){return (& $reject 'OVERRIDE_REPLAYED')}
    # 2. file equals ledger and audit provenance (verified to the chain head)
    if($doc.key -cne $entry[0].key -or $doc.created_utc -cne $entry[0].created_utc -or $doc.expires_utc -cne $entry[0].expires_utc){return (& $reject 'OVERRIDE_PROVENANCE_MISMATCH')}
    $line=Test-MapItemDbAuditLine -Runtime $Runtime -Action 'OVERRIDE_CREATED' -Match @{id=$doc.id;key=$doc.key;chain_sha256=$doc.chain_sha256;created_utc=$doc.created_utc;expires_utc=$doc.expires_utc;waive_csv=(Get-ItemDbWaiveCsv $doc.waive)}
    if($null -eq $line){return (& $reject 'OVERRIDE_PROVENANCE_MISMATCH')}
    # 3. TTL cap from policy
    $policy=Get-ItemDbStateField $Slot 'policy'
    if($null -eq $policy -or $expires -le $created -or ($expires-$created).TotalMinutes -gt [int]$policy.override_ttl_max_min){return (& $reject 'OVERRIDE_TTL_INVALID')}
    # 4. clock
    if(-not (Test-ItemDbClockNotRegressed -Runtime $Runtime)){return (& $reject 'OVERRIDE_CLOCK_REGRESSED')}
    # 5. quota counted from USED outcomes
    $window=[int]$policy.override_quota.window_days;$limit=[int]$policy.override_quota.per_key
    $used=@(Read-MapItemDbLedger -Runtime $Runtime|Where-Object {$_.kind -ceq 'override' -and $_.key -ceq $doc.key -and $_.outcome -ceq 'USED' -and ([datetimeoffset]::Parse($_.outcome_utc,[Globalization.CultureInfo]::InvariantCulture)) -gt $now.AddDays(-$window)})
    if($used.Count -ge $limit){return (& $reject 'OVERRIDE_QUOTA_EXCEEDED')}
    # 6. key, chain, waive conditions, identity
    if($doc.key -cne $Check.key -or $doc.chain_sha256 -cne $Check.chain.chain_sha256){return (& $reject 'OVERRIDE_KEY_MISMATCH')}
    try{Assert-MapItemDbAdminAllowed -Identity $Identity -Class waiver}catch{return (& $reject 'OVERRIDE_IDENTITY')}
    try{Test-MapItemDbWaiveRequest -Waive $doc.waive -Check $Check -Slot $Slot -N1SuspendActive (Test-MapItemDbN1SuspendActive -Runtime $Runtime) -RegisteredIds (Get-MapItemDbRegisteredIds -Runtime $Runtime -Slot $Slot)}
    catch{return (& $reject 'OVERRIDE_WAIVE_NOT_ALLOWED')}
    if($DryRun){return [pscustomobject]@{used=$true;id=$doc.id;waive=@($doc.waive);provisional=$true;reason=$null;ttl_remaining_s=[int][Math]::Floor(($expires-$now).TotalSeconds)}}
    # Ledger USED first, then rename, then audit; the override is spent whether or not the start succeeds.
    Set-MapItemDbLedgerOutcome -Runtime $Runtime -Id $doc.id -Outcome USED
    Move-ItemDbStateFile -From $path -To (Join-Path $Runtime ('itemdb-override.used-'+$doc.id+'.json'))
    Write-MapItemDbAudit -Runtime $Runtime -Action 'OVERRIDE_USED' -Key $doc.key -Data @{id=$doc.id;waive_csv=(Get-ItemDbWaiveCsv $doc.waive)}|Out-Null
    return [pscustomobject]@{used=$true;id=$doc.id;waive=@($doc.waive);provisional=$true;reason=$null;ttl_remaining_s=[int][Math]::Floor(($expires-$now).TotalSeconds)}
  }finally{Exit-ItemDbStateWriter -Handle $lock}
}

# ---- n1-suspend (4.4)
function Test-ItemDbSuspendDoc {
  param($Doc)
  try{
    if((Get-ItemDbStateField $Doc 'id') -notmatch '^[a-f0-9]{32}$'){return $false}
    foreach($n in @('reason','approved_by')){if(-not (Test-ItemDbStateString (Get-ItemDbStateField $Doc $n))){return $false}}
    $t=[datetimeoffset]::MinValue
    foreach($n in @('created_utc','expires_utc')){if(-not (TryConvertFrom-ItemDbStateTimestamp (Get-ItemDbStateField $Doc $n) ([ref]$t))){return $false}}
    return $true
  }catch{return $false}
}

function New-MapItemDbN1Suspend {
  param([Parameter(Mandatory=$true)][string]$Runtime,[Parameter(Mandatory=$true)]$Identity,[Parameter(Mandatory=$true)]$Slot,[Parameter(Mandatory=$true)][string]$Reason,[Parameter(Mandatory=$true)][string]$ApprovedBy,[Parameter(Mandatory=$true)][int]$Hours)
  Assert-MapItemDbAdminAllowed -Identity $Identity -Class waiver
  if(-not (Test-ItemDbStateString $Reason) -or -not (Test-ItemDbStateString $ApprovedBy)){throw 'N1_SUSPEND_INVALID:reason_or_approver'}
  if($Hours -lt 1 -or $Hours -gt 24){throw 'N1_SUSPEND_TTL_INVALID'}
  $policy=Get-ItemDbStateField $Slot 'policy'
  if($null -eq $policy){throw 'ITEMDB_POLICY_MISSING'}
  $lock=Enter-ItemDbStateWriter -Runtime $Runtime
  try{
    $path=Join-Path $Runtime 'itemdb-n1-suspend.json';$now=Get-ItemDbNowUtc
    if([IO.File]::Exists($path)){
      $existing=Read-ItemDbJson -Path $path -MaxBytes 65536
      $expires=[datetimeoffset]::MinValue
      if((Test-ItemDbSuspendDoc $existing) -and (TryConvertFrom-ItemDbStateTimestamp $existing.expires_utc ([ref]$expires)) -and $expires -gt $now){throw 'N1_SUSPEND_ALREADY_ACTIVE'}
      Retire-MapItemDbStateDoc -Runtime $Runtime -Stem 'itemdb-n1-suspend' -Doc $existing -Kind expired -AuditAction 'N1_SUSPEND_EXPIRED'|Out-Null
    }
    $window=[int]$policy.override_quota.window_days;$limit=[int]$policy.override_quota.per_key
    $recent=@(Read-MapItemDbLedger -Runtime $Runtime|Where-Object {$_.kind -ceq 'n1-suspend' -and ([datetimeoffset]::Parse($_.created_utc,[Globalization.CultureInfo]::InvariantCulture)) -gt $now.AddDays(-$window)})
    if($recent.Count -ge $limit){throw 'N1_SUSPEND_QUOTA_EXCEEDED'}
    $id=[guid]::NewGuid().ToString('N');$created=$now.UtcDateTime.ToString('o');$expiresText=$now.AddHours($Hours).UtcDateTime.ToString('o')
    $doc=[pscustomobject]@{id=$id;reason=$Reason;approved_by=$ApprovedBy;created_utc=$created;expires_utc=$expiresText}
    $audit=Write-MapItemDbAudit -Runtime $Runtime -Action 'N1_SUSPEND_CREATED' -Key 'N1SUSPEND' -Data @{id=$id;created_utc=$created;expires_utc=$expiresText;reason=$Reason;approved_by=$ApprovedBy}
    Add-MapItemDbLedgerEntry -Runtime $Runtime -Entry ([pscustomobject]@{id=$id;kind='n1-suspend';key='N1SUSPEND';created_utc=$created;expires_utc=$expiresText;outcome='CREATED';outcome_utc=$null})
    Write-ItemDbJson -Path $path -Value $doc -MaxBytes 65536
    return [pscustomobject]@{id=$id;expires_utc=$expiresText;seq=$audit.seq;audit_head_sha256=$audit.audit_head_sha256}
  }finally{Exit-ItemDbStateWriter -Handle $lock}
}

function Use-MapItemDbN1Suspend {
  # Valid suspend: reusable until expiry; writes only an APPLIED audit line (ledger stays CREATED, file keeps its name).
  param([Parameter(Mandatory=$true)][string]$Runtime,[Parameter(Mandatory=$true)]$Identity,[Parameter(Mandatory=$true)]$Slot,[string]$Key='')
  $none={param($Reason)[pscustomobject]@{active=$false;id=$null;reason=$Reason}}
  $lock=Enter-ItemDbStateWriter -Runtime $Runtime
  try{
    $path=Join-Path $Runtime 'itemdb-n1-suspend.json'
    if(-not [IO.File]::Exists($path)){return (& $none $null)}
    $doc=Read-ItemDbJson -Path $path -MaxBytes 65536
    $reject={
      param($Reason)
      Retire-MapItemDbStateDoc -Runtime $Runtime -Stem 'itemdb-n1-suspend' -Doc $doc -Kind rejected -AuditAction 'N1_SUSPEND_REJECTED' -Codes @($Reason) -Key $Key|Out-Null
      return (& $none $Reason)
    }
    if(-not (Test-ItemDbSuspendDoc $doc)){return (& $reject 'N1_SUSPEND_INVALID')}
    $now=Get-ItemDbNowUtc;$created=[datetimeoffset]::MinValue;$expires=[datetimeoffset]::MinValue
    [void](TryConvertFrom-ItemDbStateTimestamp $doc.created_utc ([ref]$created));[void](TryConvertFrom-ItemDbStateTimestamp $doc.expires_utc ([ref]$expires))
    if($expires -le $now){
      Retire-MapItemDbStateDoc -Runtime $Runtime -Stem 'itemdb-n1-suspend' -Doc $doc -Kind expired -AuditAction 'N1_SUSPEND_EXPIRED' -Key $Key|Out-Null
      return (& $none 'N1_SUSPEND_EXPIRED')
    }
    $entry=@(Read-MapItemDbLedger -Runtime $Runtime|Where-Object {$_.id -ceq $doc.id})
    if($entry.Count -ne 1 -or $entry[0].kind -cne 'n1-suspend'){return (& $reject 'N1_SUSPEND_NOT_IN_LEDGER')}
    if($entry[0].outcome -cne 'CREATED'){return (& $reject 'N1_SUSPEND_REPLAYED')}
    if($doc.created_utc -cne $entry[0].created_utc -or $doc.expires_utc -cne $entry[0].expires_utc){return (& $reject 'N1_SUSPEND_PROVENANCE_MISMATCH')}
    $line=Test-MapItemDbAuditLine -Runtime $Runtime -Action 'N1_SUSPEND_CREATED' -Match @{id=$doc.id;created_utc=$doc.created_utc;expires_utc=$doc.expires_utc}
    if($null -eq $line){return (& $reject 'N1_SUSPEND_PROVENANCE_MISMATCH')}
    if($expires -le $created -or ($expires-$created).TotalHours -gt 24){return (& $reject 'N1_SUSPEND_TTL_INVALID')}
    if(-not (Test-ItemDbClockNotRegressed -Runtime $Runtime)){return (& $reject 'N1_SUSPEND_CLOCK_REGRESSED')}
    try{Assert-MapItemDbAdminAllowed -Identity $Identity -Class waiver}catch{return (& $reject 'N1_SUSPEND_IDENTITY')}
    Write-MapItemDbAudit -Runtime $Runtime -Action 'N1_SUSPEND_APPLIED' -Key $Key -Data @{id=$doc.id}|Out-Null
    return [pscustomobject]@{active=$true;id=$doc.id;reason=$null}
  }finally{Exit-ItemDbStateWriter -Handle $lock}
}

# ---- clear-refusal and policy-install (human actions; caller holds lifecycle + exclusive guard)
function Clear-MapItemDbRefusal {
  param([Parameter(Mandatory=$true)][string]$Runtime,[Parameter(Mandatory=$true)]$Identity,[Parameter(Mandatory=$true)][string]$Key,[Parameter(Mandatory=$true)][string]$Reason,[Parameter(Mandatory=$true)][string]$ApprovedBy)
  Assert-MapItemDbAdminAllowed -Identity $Identity -Class recovery
  if(-not (Test-ItemDbStateString $Reason) -or -not (Test-ItemDbStateString $ApprovedBy)){throw 'REFUSAL_CLEAR_INVALID:reason_or_approver'}
  $lock=Enter-ItemDbStateWriter -Runtime $Runtime
  try{
    $list=@(Read-ItemDbRefusalList -Runtime $Runtime)
    $hit=@($list|Where-Object {$_.key -ceq $Key})
    if($hit.Count -eq 0){throw 'REFUSAL_NOT_FOUND'}
    $audit=Write-MapItemDbAudit -Runtime $Runtime -Action 'REFUSAL_CLEARED' -Key $Key -Codes @($hit[0].code) -Data @{reason=$Reason;approved_by=$ApprovedBy}
    $rest=@($list|Where-Object {$_.key -cne $Key})
    Write-ItemDbJson -Path (Join-Path $Runtime 'itemdb-refused.json') -Value $rest -MaxBytes 65536
    return [pscustomobject]@{key=$Key;seq=$audit.seq;audit_head_sha256=$audit.audit_head_sha256}
  }finally{Exit-ItemDbStateWriter -Handle $lock}
}

function Install-MapItemDbPolicy {
  # Policy is written only by this human action (2.4). Validated before any write; the audit line (with the prior hash) precedes the file.
  param([Parameter(Mandatory=$true)][string]$Runtime,[Parameter(Mandatory=$true)]$Identity,[Parameter(Mandatory=$true)]$Policy,[Parameter(Mandatory=$true)][string]$Reason,[Parameter(Mandatory=$true)][string]$ApprovedBy,[string]$Receipt='')
  Assert-MapItemDbAdminAllowed -Identity $Identity -Class baseline
  if(-not (Test-ItemDbStateString $Reason) -or -not (Test-ItemDbStateString $ApprovedBy)){throw 'POLICY_INSTALL_INVALID:reason_or_approver'}
  if(-not (Test-ItemDbStatePolicy $Policy)){throw 'ITEMDB_POLICY_INCOMPLETE'}
  $lock=Enter-ItemDbStateWriter -Runtime $Runtime
  try{
    $path=Join-Path $Runtime 'itemdb-guard-policy.json'
    $data=@{reason=$Reason;approved_by=$ApprovedBy;receipt=$Receipt;policy_sha256=(Get-ItemDbStateHash (ConvertTo-Json -InputObject (ConvertTo-ItemDbCanonicalValue $Policy) -Depth 64 -Compress))}
    $prior=Read-ItemDbStateText -Path $path -MaxBytes 65536
    if($null -ne $prior){$data.previous_sha256=Get-ItemDbStateHash $prior}
    $audit=Write-MapItemDbAudit -Runtime $Runtime -Action 'POLICY_INSTALLED' -Data $data
    Write-ItemDbJson -Path $path -Value $Policy -MaxBytes 65536
    return [pscustomobject]@{seq=$audit.seq;audit_head_sha256=$audit.audit_head_sha256;policy_sha256=$data.policy_sha256}
  }finally{Exit-ItemDbStateWriter -Handle $lock}
}
