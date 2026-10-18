# G8L-211 I-41 registration flows (design 2.6, 4.3, 2.0.3): snapshots, promotion, R1/R3 pending, R2 from a running map,
# R4 restore, production marker install/repair. Import defines functions only. Administrative callers hold
# lifecycle.lock + exclusive itemdb-guard.lock first (3.9); promotion takes the exclusive guard itself for one attempt.
# Nothing here retries, sleeps or polls: the bounded retry of a DEPLOY promotion belongs to restart-map (3.2).

# ---- snapshots (<= 2 chains, 4.3 / 2.4)
function Get-ItemDbSnapshotRoot {param([string]$Runtime);return (Join-Path $Runtime 'itemdb-registered')}

function Save-MapItemDbSnapshot {
  param([Parameter(Mandatory=$true)][string]$Runtime,[Parameter(Mandatory=$true)][string]$RathenaRoot,[Parameter(Mandatory=$true)]$Chain,[Parameter(Mandatory=$true)]$Record)
  $root=Get-ItemDbSnapshotRoot $Runtime;$dir=Join-Path $root ([string]$Chain.chain_sha256)
  $tmp=$dir+'.'+[guid]::NewGuid().ToString('N')+'.building'
  try{
    [IO.Directory]::CreateDirectory((Join-Path $tmp 'files'))|Out-Null
    foreach($f in $Chain.files){
      $src=Join-Path $RathenaRoot ($f.rel.Replace('/','\'));$dst=Join-Path $tmp ('files\'+$f.rel.Replace('/','\'))
      [IO.Directory]::CreateDirectory((Split-Path -Parent $dst))|Out-Null
      [IO.File]::Copy($src,$dst,$false)
      if((Get-FileHash -LiteralPath $dst -Algorithm SHA256).Hash -ine $f.sha256){throw ('SNAPSHOT_COPY_MISMATCH:'+$f.rel)}
    }
    $meta=[ordered]@{};foreach($name in @(Get-ItemDbStateNames $Record)){$meta[$name]=Get-ItemDbStateField $Record $name}
    $meta.ids=@($Chain.ids)
    Write-ItemDbJson -Path (Join-Path $tmp 'meta.json') -Value ([pscustomobject]$meta) -MaxBytes 4194304
    if([IO.Directory]::Exists($dir)){[IO.Directory]::Delete($dir,$true)}
    [IO.Directory]::Move($tmp,$dir)
  }finally{if([IO.Directory]::Exists($tmp)){[IO.Directory]::Delete($tmp,$true)}}
}

function Remove-StaleMapItemDbSnapshots {
  # Keeps the current chain plus the newest others, at most -Keep in total; drops are audited. Unfinished .building dirs go too.
  param([Parameter(Mandatory=$true)][string]$Runtime,[Parameter(Mandatory=$true)][string]$KeepChain,[int]$Keep=2)
  $root=Get-ItemDbSnapshotRoot $Runtime
  if(-not [IO.Directory]::Exists($root)){return}
  foreach($d in [IO.Directory]::GetDirectories($root,'*.building')){[IO.Directory]::Delete($d,$true)}
  $dirs=@([IO.Directory]::GetDirectories($root)|Where-Object {[IO.Path]::GetFileName($_) -match '^[A-Fa-f0-9]{64}$'}|ForEach-Object {[IO.DirectoryInfo]$_})
  $others=@($dirs|Where-Object {$_.Name -ine $KeepChain}|Sort-Object @{Expression={$_.CreationTimeUtc};Descending=$true},@{Expression={$_.Name};Descending=$false})
  foreach($d in @($others|Select-Object -Skip ([Math]::Max(0,$Keep-1)))){
    Write-MapItemDbAudit -Runtime $Runtime -Action 'SNAPSHOT_DROPPED' -Key $d.Name -Data @{chain_sha256=$d.Name}|Out-Null
    [IO.Directory]::Delete($d.FullName,$true)
  }
}

function Test-MapItemDbSnapshotIntact {
  # Every registered file must exist in the snapshot with the registered hash; throws RESTORE_SNAPSHOT_MISMATCH:<rel>.
  param([string]$Runtime,$Registration)
  $dir=Join-Path (Get-ItemDbSnapshotRoot $Runtime) ([string]$Registration.chain_sha256)
  if(-not [IO.Directory]::Exists($dir)){throw 'RESTORE_SNAPSHOT_MISMATCH:missing'}
  foreach($f in @($Registration.files)){
    $p=Join-Path $dir ('files\'+$f.rel.Replace('/','\'))
    if(-not [IO.File]::Exists($p) -or (Get-FileHash -LiteralPath $p -Algorithm SHA256).Hash -ine $f.sha256){throw ('RESTORE_SNAPSHOT_MISMATCH:'+$f.rel)}
  }
  return $dir
}

function Get-ItemDbSnapshotRels {
  # The snapshot's own listing: forward-slash names of every file it holds under <dir>\files (ordinal set). R4 writes only these.
  param([Parameter(Mandatory=$true)][string]$Dir)
  $set=[Collections.Generic.HashSet[string]]::new([StringComparer]::Ordinal)
  $base=Join-Path $Dir 'files'
  if(-not [IO.Directory]::Exists($base)){return ,$set}
  $prefix=[IO.Path]::GetFullPath($base).TrimEnd('\')+'\'
  foreach($p in [IO.Directory]::EnumerateFiles($base,'*',[IO.SearchOption]::AllDirectories)){
    $full=[IO.Path]::GetFullPath($p)
    if($full.StartsWith($prefix,[StringComparison]::OrdinalIgnoreCase)){[void]$set.Add($full.Substring($prefix.Length).Replace('\','/'))}
  }
  return ,$set
}

function Resolve-ItemDbRestoreTarget {
  # Runtime check at the R4 write site (control ruling 2026-10-19, T17b any:true): the path written must be a file the snapshot holds,
  # spelled exactly like the snapshot spells it (ordinal), canonical, and inside <rathena>\db\. Throws RESTORE_TARGET_NOT_IN_SNAPSHOT:<rel>.
  param([Parameter(Mandatory=$true)][string]$RathenaRoot,[Parameter(Mandatory=$true)][Collections.Generic.HashSet[string]]$SnapshotRels,[AllowEmptyString()][string]$Rel)
  if(-not (Test-ItemDbStateRelativePath $Rel) -or -not $Rel.StartsWith('db/') -or -not $SnapshotRels.Contains($Rel)){throw ('RESTORE_TARGET_NOT_IN_SNAPSHOT:'+$Rel)}
  $dbRoot=[IO.Path]::GetFullPath($RathenaRoot).TrimEnd('\')+'\db\'
  $target=[IO.Path]::GetFullPath((Join-Path $RathenaRoot ($Rel.Replace('/','\'))))
  if(-not $target.StartsWith($dbRoot,[StringComparison]::OrdinalIgnoreCase)){throw ('RESTORE_TARGET_NOT_IN_SNAPSHOT:'+$Rel)}
  return $target
}

# ---- registration record
function New-ItemDbBaselineFromChain {
  param($Chain,[string]$Receipt,[string]$ApprovedBy)
  $per=[ordered]@{};foreach($k in $Chain.per_file.Keys){$per[$k]=[int]$Chain.per_file[$k]}
  return [pscustomobject]@{size=[int]$Chain.expected_size;unique_ids=[int]$Chain.unique_ids;per_file=[pscustomobject]$per;receipt=$Receipt;approved_by=$ApprovedBy;utc=(Get-ItemDbNowUtc).UtcDateTime.ToString('o')}
}

function New-MapItemDbRegistrationRecord {
  param([Parameter(Mandatory=$true)]$Check,[Parameter(Mandatory=$true)]$Load,[Parameter(Mandatory=$true)][string]$Origin,[string]$PendingId,[string]$Receipt,[string]$ApprovedBy,[string]$Reason,
    [Parameter(Mandatory=$true)]$ApprovedBaseline,[int]$ErrLines=0,[int]$NativeSize=0)
  $files=@()
  foreach($f in $Check.chain.files){
    $loaded=$f.static;if($null -ne $Load -and $Load.rd -and $Load.rd.ContainsKey($f.rel)){$loaded=[int]$Load.rd[$f.rel]}
    $files+=[pscustomobject]@{rel=$f.rel;sha256=$f.sha256;static=[int]$f.static;loaded=[int]$loaded}
  }
  if($NativeSize -le 0){$NativeSize=[int]$Check.expected_size}
  return [pscustomobject][ordered]@{written_utc=(Get-ItemDbNowUtc).UtcDateTime.ToString('o');origin=$Origin;pending_id=$PendingId;receipt=$Receipt;approved_by=$ApprovedBy;reason=$Reason
    exe_sha256=$Check.exe_sha256;chain_sha256=$Check.chain.chain_sha256;guard_conf_sha256=$Check.guard.guard_conf_sha256;guard_conf_files=@($Check.guard.files)
    files=$files;id_set_sha256=$Check.chain.id_set_sha256;expected_size=[int]$Check.expected_size;native_size=$NativeSize;itemdb_err_lines=$ErrLines
    approved_baseline=$ApprovedBaseline;snapshot=$Check.chain.chain_sha256}
}

function Write-MapItemDbRegistrationFile {
  param([string]$Runtime,$Record)
  Write-ItemDbJson -Path (Join-Path $Runtime 'itemdb-registered.json') -Value $Record -MaxBytes 1048576
}

# ---- pending builders (R1 deploy, R3 register)
function New-MapItemDbPendingRecord {
  param([Parameter(Mandatory=$true)][string]$Runtime,[Parameter(Mandatory=$true)]$Check,[Parameter(Mandatory=$true)][ValidateSet('DEPLOY','REGISTER')][string]$Origin,
    [Parameter(Mandatory=$true)][string]$Receipt,[Parameter(Mandatory=$true)][string]$ApprovedBy,[Parameter(Mandatory=$true)][string]$Reason,[Parameter(Mandatory=$true)][string]$ApprovalRef,
    [Parameter(Mandatory=$true)][datetimeoffset]$ExpiresUtc,[switch]$AllowItemCountDrop,[switch]$ApproveBaseline,[object]$ApproveErrLines=$null)
  $files=@();foreach($f in $Check.chain.files){$files+=[pscustomobject]@{rel=$f.rel;sha256=$f.sha256;static=[int]$f.static}}
  $manifest=Get-ItemDbStateHash (($files|ForEach-Object {$_.rel+"`t"+$_.sha256}) -join "`n")
  $p=[ordered]@{pending_id=[guid]::NewGuid().ToString('N');origin=$Origin;receipt=$Receipt;manifest_sha256=$manifest;chain_sha256=$Check.chain.chain_sha256;id_set_sha256=$Check.chain.id_set_sha256
    files=$files;reason=$Reason;approved_by=$ApprovedBy;approval_ref=$ApprovalRef;created_utc=(Get-ItemDbNowUtc).UtcDateTime.ToString('o');expires_utc=$ExpiresUtc.UtcDateTime.ToString('o')}
  if($AllowItemCountDrop){$p.allow_item_count_drop=$true}
  if($ApproveBaseline){$p.approve_baseline=$true}
  if($null -ne $ApproveErrLines){$p.approve_err_lines=[int]$ApproveErrLines}
  $pending=[pscustomobject]$p
  $audit=New-MapItemDbPending -Runtime $Runtime -Pending $pending
  return [pscustomobject]@{pending_id=$pending.pending_id;origin=$Origin;expires_utc=$pending.expires_utc;seq=$audit.seq;audit_head_sha256=$audit.audit_head_sha256}
}

function Get-ItemDbS7OnlyCodes {param($Codes);return @($Codes|Where-Object {$_ -notmatch '^(ITEMDB_NOT_REGISTERED|ITEMDB_CHAIN_UNREGISTERED|ITEMDB_PENDING_UNVERIFIED)'})}

function New-MapItemDbRegisterPending {
  # R3 (4.3): keep files that are on disk but not registered. Needs a registration; additions only until PR C ships removals.
  param([Parameter(Mandatory=$true)][string]$Runtime,[Parameter(Mandatory=$true)][string]$RathenaRoot,[Parameter(Mandatory=$true)][string]$ExePath,[Parameter(Mandatory=$true)]$Identity,
    [Parameter(Mandatory=$true)][AllowEmptyString()][string]$Reason,[Parameter(Mandatory=$true)][AllowEmptyString()][string]$ApprovedBy,[Parameter(Mandatory=$true)][AllowEmptyString()][string]$ApprovalRef,
    [object]$ApproveErrLines=$null,[string]$AllowItemCountDrop,[switch]$ApproveBaseline,[switch]$ClearRefusal,[string]$Receipt)
  Assert-MapItemDbAdminAllowed -Identity $Identity -Class baseline
  foreach($v in @($Reason,$ApprovedBy,$ApprovalRef)){if(-not (Test-ItemDbStateString $v)){throw 'REGISTER_INVALID:reason_approver_or_approval_ref'}}
  $slot=Get-MapItemDbSlot -Runtime $Runtime -Identity $Identity
  if($slot.policy_code){throw $slot.policy_code}
  if($null -eq $slot.registration){throw 'ITEMDB_NOT_REGISTERED'}
  $chain=Get-MapItemDbChain -RathenaRoot $RathenaRoot -RequiredFiles @($slot.policy.required_files)
  $manifest=@{chain_sha256=$chain.chain_sha256;allow_item_count_drop=[bool]$AllowItemCountDrop}
  $check=Test-MapItemDbFiles -RathenaRoot $RathenaRoot -Slot $slot -ExePath $ExePath -Manifest $manifest
  if($check.codes.Count){throw ('REGISTER_SOURCE_INVALID:'+($check.codes -join '|'))}
  $registered=Get-MapItemDbRegisteredIds -Runtime $Runtime -Slot $slot
  if($null -eq $registered){throw 'REGISTER_SOURCE_INVALID:registered_ids_unavailable'}
  $have=[Collections.Generic.HashSet[int]]::new([int[]]@($check.chain.ids))
  foreach($id in $registered){if(-not $have.Contains([int]$id)){throw 'REGISTER_REMOVAL_NEEDS_MAPDATA'}}
  $refusal=Get-MapItemDbRefusal -Runtime $Runtime -Key $check.key
  if($refusal){
    if(-not $ClearRefusal){throw 'REGISTER_REFUSAL_PRESENT'}
    Clear-MapItemDbRefusal -Runtime $Runtime -Identity $Identity -Key $check.key -Reason $Reason -ApprovedBy $ApprovedBy|Out-Null
  }
  if(-not $Receipt){$Receipt='register-'+[guid]::NewGuid().ToString('N')}
  $expires=(Get-ItemDbNowUtc).AddHours(24).AddMinutes(-1)
  return New-MapItemDbPendingRecord -Runtime $Runtime -Check $check -Origin REGISTER -Receipt $Receipt -ApprovedBy $ApprovedBy -Reason $Reason -ApprovalRef $ApprovalRef -ExpiresUtc $expires `
    -AllowItemCountDrop:([bool]$AllowItemCountDrop) -ApproveBaseline:$ApproveBaseline -ApproveErrLines $ApproveErrLines
}

# ---- promotion (2.6): pending -> registration. One attempt, never throws for an expected non-promotion.
function Complete-MapItemDbRegistration {
  param([Parameter(Mandatory=$true)][string]$Runtime,[Parameter(Mandatory=$true)][string]$RathenaRoot,[Parameter(Mandatory=$true)][string]$ExePath,
    [Parameter(Mandatory=$true)][ValidateSet('DEPLOY','REGISTER')][string]$Origin,[Parameter(Mandatory=$true)]$Observation)
  $skip={param($c)[pscustomobject]@{promoted=$false;code=$c;chain_sha256=$null;audit_head_sha256=$null}}
  $guard=$null
  try{
    if(@($Observation.waived).Count){return (& $skip 'PROMOTION_SKIPPED:waived')}
    if($Observation.n1_suspend_id){return (& $skip 'PROMOTION_SKIPPED:n1_suspend')}
    $load=$Observation.load
    if($null -eq $load -or $load.verdict -cne 'PASS' -or @($Observation.check.codes).Count){return (& $skip 'PROMOTION_SKIPPED:verdict')}
    # The health baseline must still be writable right now (identity and marker re-read once, 2.0.8).
    $identity=Resolve-MapSlotIdentity -RathenaRoot $RathenaRoot
    if((Get-ItemDbStateField $identity 'protected') -ne $true){return (& $skip 'PROMOTION_SKIPPED:unprotected')}
    if((Get-ItemDbStateField $identity 'baseline_writable') -ne $true){return (& $skip ('PROMOTION_FROZEN:'+[string](Get-ItemDbStateField $identity 'baseline_frozen_reason')))}
    try{$guard=Enter-ItemDbGuardExclusive -Runtime $Runtime}catch{return (& $skip 'PROMOTION_DEFERRED_BUSY')}
    $slot=Get-MapItemDbSlot -Runtime $Runtime -Identity $identity
    if($slot.policy_code){return (& $skip ('PROMOTION_SKIPPED:policy:'+$slot.policy_code))}
    $pending=$slot.pending
    if($null -eq $pending){return (& $skip ('PROMOTION_SKIPPED:pending'+$(if($slot.pending_code){':'+$slot.pending_code}else{''})))}
    if($pending.origin -cne $Origin){return (& $skip 'PROMOTION_SKIPPED:pending_origin')}
    $now=Test-MapItemDbFiles -RathenaRoot $RathenaRoot -Slot $slot -ExePath $ExePath
    if($now.chain.chain_sha256 -cne $pending.chain_sha256 -or $now.chain.chain_sha256 -cne $Observation.check.chain.chain_sha256 -or $now.key -cne $Observation.check.key){return (& $skip 'PROMOTION_SKIPPED:chain_changed')}
    if([int]$slot.policy.native_mode_required -eq 2){
      $rh=$load.rh;if($null -eq $rh -or [string]$rh['mode'] -cne '2'){return (& $skip 'PROMOTION_SKIPPED:native_mode')}
    }
    $reg0=$slot.registration
    $names=@(Get-ItemDbStateNames $pending)
    $baseline=if($names -contains 'approve_baseline' -and $pending.approve_baseline -eq $true){New-ItemDbBaselineFromChain -Chain $now.chain -Receipt $pending.receipt -ApprovedBy $pending.approved_by}
      elseif($reg0){$reg0.approved_baseline}else{$slot.policy.approved_baseline}
    $errLines=if($names -contains 'approve_err_lines'){[int]$pending.approve_err_lines}elseif($reg0){[int]$reg0.itemdb_err_lines}else{0}
    $nativeSize=0;if($load.rh -and $load.rh.ContainsKey('size')){$nativeSize=[int]$load.rh['size']}
    $record=New-MapItemDbRegistrationRecord -Check $now -Load $load -Origin $Origin -PendingId $pending.pending_id -Receipt $pending.receipt -ApprovedBy $pending.approved_by -Reason $pending.reason -ApprovedBaseline $baseline -ErrLines $errLines -NativeSize $nativeSize
    # Snapshot first (harmless if later steps fail), then the audit proof, then the registration, then the pending is retired.
    Save-MapItemDbSnapshot -Runtime $Runtime -RathenaRoot $RathenaRoot -Chain $now.chain -Record $record
    $audit=Write-MapItemDbAudit -Runtime $Runtime -Action 'REGISTRATION_PROMOTED' -Key $now.key -Data @{chain_sha256=$now.chain.chain_sha256;expected_size=[int]$now.expected_size;id_set_sha256=$now.chain.id_set_sha256;approved_baseline=$baseline;itemdb_err_lines=$errLines;origin=$Origin;pending_id=$pending.pending_id;receipt=$pending.receipt;snapshot=$now.chain.chain_sha256}
    Write-MapItemDbRegistrationFile -Runtime $Runtime -Record $record
    $pendingPath=Join-Path $Runtime 'itemdb-pending.json';if([IO.File]::Exists($pendingPath)){[IO.File]::Delete($pendingPath)}
    Remove-StaleMapItemDbSnapshots -Runtime $Runtime -KeepChain $now.chain.chain_sha256
    return [pscustomobject]@{promoted=$true;code=$null;chain_sha256=$now.chain.chain_sha256;audit_head_sha256=$audit.audit_head_sha256;seq=$audit.seq}
  }catch{return (& $skip ('PROMOTION_FAILED:'+$_.Exception.Message))}
  finally{Exit-ItemDbGuard -Handle $guard}
}

# ---- R2: register from the running map
function Test-MapItemDbRunningLog {
  # A / A2 / C against the whole logs of a map that is already running. Throws the L code; returns the load state.
  param([Parameter(Mandatory=$true)]$Check,[Parameter(Mandatory=$true)]$Slot,[Parameter(Mandatory=$true)][string]$StdoutPath,[Parameter(Mandatory=$true)][string]$StderrPath,[Parameter(Mandatory=$true)][int]$ErrMax)
  $nativeRequired=if($Slot.policy){[int]$Slot.policy.native_mode_required}else{0}
  $load=New-MapItemDbLoadState -Chain $Check.chain -NativeModeRequired $nativeRequired -EffectiveMode $Check.guard.mode -ErrLinesMax $ErrMax
  $out=New-MapLogCursor -Path $StdoutPath;$err=New-MapLogCursor -Path $StderrPath
  do{
    $o=@(Read-MapLogCursor -Cursor $out);$e=@(Read-MapLogCursor -Cursor $err)
    [void](Update-MapItemDbLoad -State $load -StdoutLines $o -StderrLines $e)
  }while($out.pending_bytes -gt 0 -or $err.pending_bytes -gt 0)
  if(-not $load.done){throw 'REGISTER_SOURCE_UNVERIFIED:log_incomplete'}
  return $load
}

function Test-MapItemDbFirstInstallAudit {
  # R2 first install (design 4.3, control ruling 2026-10-19): the audit may hold ONLY the infrastructure lines IN-1 writes
  # (production-marker-install/-repair: PRODUCTION_MARKER_*; itemdb-policy-install: POLICY_INSTALLED). Any other action, an
  # unreadable chain or more than the retained window (ROTATE/AUDIT_DROPPED) is not a first install: fail closed.
  param([Parameter(Mandatory=$true)][string]$Runtime)
  try{
    foreach($r in @((Read-MapItemDbAuditChain -Runtime $Runtime).records)){
      $a=[string]$r.value.action
      if($a -cnotmatch '^PRODUCTION_MARKER_[A-Z]+$' -and $a -cne 'POLICY_INSTALLED'){return $false}
    }
    return $true
  }catch{return $false}
}

function Register-MapItemDbFromRunningMap {
  param([Parameter(Mandatory=$true)][string]$Runtime,[Parameter(Mandatory=$true)][string]$RathenaRoot,[Parameter(Mandatory=$true)][string]$ExePath,[Parameter(Mandatory=$true)]$Identity,
    [Parameter(Mandatory=$true)][string]$Reason,[Parameter(Mandatory=$true)][string]$ApprovedBy,[Parameter(Mandatory=$true)]$MapProcess,[string]$ExpectedChainManifest,[string]$Receipt)
  Assert-MapItemDbAdminAllowed -Identity $Identity -Class baseline
  if(-not (Test-ItemDbStateString $Reason) -or -not (Test-ItemDbStateString $ApprovedBy)){throw 'REGISTER_INVALID:reason_or_approver'}
  if(-not $Receipt){$Receipt='register-'+[guid]::NewGuid().ToString('N')}
  $slot=Get-MapItemDbSlot -Runtime $Runtime -Identity $Identity
  if($slot.policy_code){throw $slot.policy_code}
  if($MapProcess.ExecutablePath -ine $ExePath){throw 'REGISTER_SOURCE_UNVERIFIED:process_path'}
  $chain=Get-MapItemDbChain -RathenaRoot $RathenaRoot -RequiredFiles @($slot.policy.required_files)
  $check=Test-MapItemDbFiles -RathenaRoot $RathenaRoot -Slot $slot -ExePath $ExePath -Manifest @{chain_sha256=$chain.chain_sha256}
  if($check.codes.Count){throw ('REGISTER_SOURCE_INVALID:'+($check.codes -join '|'))}
  $snapshots=Get-ItemDbSnapshotRoot $Runtime
  $firstInstall=($null -eq $slot.registration -and (Test-MapItemDbFirstInstallAudit -Runtime $Runtime) -and -not [IO.File]::Exists((Join-Path $Runtime 'itemdb-lastlaunch.json')) -and -not ([IO.Directory]::Exists($snapshots) -and @([IO.Directory]::GetDirectories($snapshots)).Count))
  if($firstInstall){
    if(-not $ExpectedChainManifest){throw 'BOOTSTRAP_CHAIN_NOT_ORIGIN:manifest_required'}
    $m=Read-ItemDbJson -Path $ExpectedChainManifest -MaxBytes 262144 -StripBom
    $expect=@{};foreach($f in @($m.files)){$expect[[string]$f.rel]=[string]$f.sha256}
    if($expect.Count -ne @($check.chain.files).Count){throw 'BOOTSTRAP_CHAIN_NOT_ORIGIN:file_set'}
    $started=[datetime]::new([long]$MapProcess.CreationTicks,[DateTimeKind]::Utc)
    foreach($f in $check.chain.files){
      if(-not $expect.ContainsKey($f.rel) -or $expect[$f.rel] -ine $f.sha256){throw ('BOOTSTRAP_CHAIN_NOT_ORIGIN:hash:'+$f.rel)}
      if([IO.File]::GetLastWriteTimeUtc((Join-Path $RathenaRoot ($f.rel.Replace('/','\')))) -gt $started){throw ('BOOTSTRAP_CHAIN_NOT_ORIGIN:mtime:'+$f.rel)}
    }
    $b=$slot.policy.approved_baseline
    $same=([int]$b.size -eq [int]$check.expected_size -and [int]$b.unique_ids -eq [int]$check.chain.unique_ids)
    foreach($k in $check.chain.per_file.Keys){if(([int](Get-ItemDbStateField $b.per_file $k)) -ne [int]$check.chain.per_file[$k]){$same=$false}}
    if(-not $same){throw 'BASELINE_DIFFERS_FROM_MEASURED'}
    $load=Test-MapItemDbRunningLog -Check $check -Slot $slot -StdoutPath $MapProcess.StdoutPath -StderrPath $MapProcess.StderrPath -ErrMax ([int]$slot.policy.bootstrap_err_max)
    $record=New-MapItemDbRegistrationRecord -Check $check -Load $load -Origin BOOTSTRAP -Receipt $Receipt -ApprovedBy $ApprovedBy -Reason $Reason -ApprovedBaseline $slot.policy.approved_baseline -ErrLines 0
    $action='REGISTRATION_BOOTSTRAP';$baseline=$slot.policy.approved_baseline;$errLines=0
  }else{
    $ll=Read-ItemDbJson -Path (Join-Path $Runtime 'itemdb-lastlaunch.json') -MaxBytes 65536
    if($null -eq $ll -or [long]$ll.pid -ne [long]$MapProcess.ProcessId -or [long]$ll.creation_ticks -ne [long]$MapProcess.CreationTicks -or $ll.chain_sha256 -cne $check.chain.chain_sha256 -or $ll.verdict -cne 'PASS'){throw 'REGISTER_SOURCE_UNVERIFIED:lastlaunch'}
    if($ll.provisional -eq $true){throw 'REGISTER_SOURCE_PROVISIONAL'}
    if($ll.s7_basis -cnotin @('REGISTERED','PENDING')){throw 'REGISTER_SOURCE_UNVERIFIED:s7_basis'}
    $proof=$null
    foreach($r in @((Read-MapItemDbAuditChain -Runtime $Runtime).records)){
      $v=$r.value
      if($v.action -cin @('REGISTRATION_PROMOTED','REGISTRATION_BOOTSTRAP','REGISTRATION_RECOVERED') -and $v.chain_sha256 -ceq $check.chain.chain_sha256 -and [int]$v.expected_size -eq [int]$check.expected_size){$proof=$v}
    }
    if($null -eq $proof){throw 'REGISTER_SOURCE_UNVERIFIED:audit_proof'}
    if($slot.registration -and $slot.registration.chain_sha256 -ceq $check.chain.chain_sha256){throw 'REGISTER_NOT_NEEDED'}
    $baseline=$proof.approved_baseline;$errLines=[int]$proof.itemdb_err_lines
    $load=Test-MapItemDbRunningLog -Check $check -Slot $slot -StdoutPath $MapProcess.StdoutPath -StderrPath $MapProcess.StderrPath -ErrMax $errLines
    $record=New-MapItemDbRegistrationRecord -Check $check -Load $load -Origin RECOVERED -Receipt $Receipt -ApprovedBy $ApprovedBy -Reason $Reason -ApprovedBaseline $baseline -ErrLines $errLines
    $action='REGISTRATION_RECOVERED'
  }
  Save-MapItemDbSnapshot -Runtime $Runtime -RathenaRoot $RathenaRoot -Chain $check.chain -Record $record
  $audit=Write-MapItemDbAudit -Runtime $Runtime -Action $action -Key $check.key -Data @{chain_sha256=$check.chain.chain_sha256;expected_size=[int]$check.expected_size;id_set_sha256=$check.chain.id_set_sha256;approved_baseline=$baseline;itemdb_err_lines=$errLines;receipt=$Receipt;reason=$Reason;approved_by=$ApprovedBy;pid=[int]$MapProcess.ProcessId}
  Write-MapItemDbRegistrationFile -Runtime $Runtime -Record $record
  Remove-StaleMapItemDbSnapshots -Runtime $Runtime -KeepChain $check.chain.chain_sha256
  return [pscustomobject]@{registered=$true;origin=$record.origin;chain_sha256=$check.chain.chain_sha256;code=$action;seq=$audit.seq;audit_head_sha256=$audit.audit_head_sha256}
}

# ---- R4: restore the registered files from the snapshot (map may be running; no restart)
function Restore-MapItemDbRegistered {
  param([Parameter(Mandatory=$true)][string]$Runtime,[Parameter(Mandatory=$true)][string]$RathenaRoot,[Parameter(Mandatory=$true)][string]$ExePath,[Parameter(Mandatory=$true)]$Identity,
    [Parameter(Mandatory=$true)][string]$Reason,[string]$ApprovedBy='operator',[switch]$MapRunning)
  Assert-MapItemDbAdminAllowed -Identity $Identity -Class recovery
  if(-not (Test-ItemDbStateString $Reason)){throw 'RESTORE_INVALID:reason'}
  $slot=Get-MapItemDbSlot -Runtime $Runtime -Identity $Identity
  if($slot.policy_code){throw $slot.policy_code}
  $reg=$slot.registration
  if($null -eq $reg){throw 'ITEMDB_NOT_REGISTERED'}
  $dir=Test-MapItemDbSnapshotIntact -Runtime $Runtime -Registration $reg
  $replaced=@()
  try{
    # All write targets are resolved and checked against the snapshot's own listing before the first write (all or nothing).
    $snapRels=Get-ItemDbSnapshotRels -Dir $dir
    $targets=@{}
    foreach($f in @($reg.files)){$targets[[string]$f.rel]=Resolve-ItemDbRestoreTarget -RathenaRoot $RathenaRoot -SnapshotRels $snapRels -Rel ([string]$f.rel)}
    foreach($f in @($reg.files)){
      $target=$targets[[string]$f.rel]
      if([IO.File]::Exists($target) -and (Get-FileHash -LiteralPath $target -Algorithm SHA256).Hash -ieq $f.sha256){continue}
      $source=Join-Path $dir ('files\'+$f.rel.Replace('/','\'))
      [IO.Directory]::CreateDirectory((Split-Path -Parent $target))|Out-Null
      $stage=$target+'.'+[guid]::NewGuid().ToString('N')+'.pending'
      try{
        [IO.File]::Copy($source,$stage,$false)
        if((Get-FileHash -LiteralPath $stage -Algorithm SHA256).Hash -ine $f.sha256){throw ('RESTORE_SNAPSHOT_MISMATCH:'+$f.rel)}
        if([IO.File]::Exists($target)){[IO.File]::Replace($stage,$target,($target+'.'+[guid]::NewGuid().ToString('N')+'.unregistered'))}
        else{[IO.File]::Move($stage,$target)}
      }finally{if([IO.File]::Exists($stage)){[IO.File]::Delete($stage)}}
      $replaced+=$f.rel
    }
    $again=Get-MapItemDbChain -RathenaRoot $RathenaRoot -RequiredFiles @($slot.policy.required_files)
    if($again.chain_sha256 -cne $reg.chain_sha256){throw 'RESTORE_VERIFY_FAILED'}
  }catch{
    Write-MapItemDbAudit -Runtime $Runtime -Action 'RESTORE_FAILED' -Codes @($_.Exception.Message) -Data @{replaced=@($replaced);reason=$Reason}|Out-Null
    throw
  }
  # Bound the displaced-file backups (design 4.3 keeps them; the count is capped, oldest dropped and audited).
  $backups=@(Get-ChildItem -LiteralPath (Join-Path $RathenaRoot 'db') -Recurse -File -Filter '*.unregistered'|Sort-Object LastWriteTimeUtc -Descending)
  $dropped=0;foreach($b in @($backups|Select-Object -Skip 8)){[IO.File]::Delete($b.FullName);$dropped++}
  $audit=Write-MapItemDbAudit -Runtime $Runtime -Action 'RESTORE_OK' -Key $reg.chain_sha256 -Data @{chain_sha256=$reg.chain_sha256;replaced=@($replaced);backups_dropped=$dropped;map_running=[bool]$MapRunning;reason=$Reason;approved_by=$ApprovedBy}
  return [pscustomobject]@{restored=$true;chain_sha256=$reg.chain_sha256;replaced=@($replaced);map_running=[bool]$MapRunning;restart_needed=$false;seq=$audit.seq;audit_head_sha256=$audit.audit_head_sha256}
}

# ---- production marker install / repair (2.0.3). MarkerPath/Anchors are test-only parameters (T17d keeps production callers from passing them).
function Install-ProductionMarker {
  param([Parameter(Mandatory=$true)][string]$Runtime,[Parameter(Mandatory=$true)]$Identity,[Parameter(Mandatory=$true)][string]$Reason,[Parameter(Mandatory=$true)][string]$ApprovedBy,
    [Parameter(Mandatory=$true)][string]$Receipt,[switch]$Repair,[Parameter(Mandatory=$true)][scriptblock]$TaskCheck,[string]$MarkerPath,$Anchors=(Get-SlotAnchors))
  Assert-MapItemDbAdminAllowed -Identity $Identity -Class marker
  if(-not (Test-ItemDbStateString $Reason) -or -not (Test-ItemDbStateString $ApprovedBy) -or -not (Test-ItemDbStateString $Receipt)){throw 'PRODUCTION_MARKER_PRECONDITION:reason_approver_or_receipt'}
  $ok=$false;try{$ok=[bool](& $TaskCheck)}catch{$ok=$false}
  if(-not $ok){throw 'PRODUCTION_MARKER_PRECONDITION:task'}
  $path=if($MarkerPath){$MarkerPath}else{$Anchors.ProductionMarker}
  $current=Read-ProductionMarker -Path $path
  $broken=$null;$oldInfo=@{}
  if($Repair){
    if($current.state -cin @('OK','ABSENT')){return [pscustomobject]@{code='PRODUCTION_MARKER_REPAIR_NOT_NEEDED';path=$path;broken=$null;state=$current.state}}
    $broken=Join-Path (Split-Path -Parent $path) ('production-slot.broken-'+$Receipt+'.json')
    try{
      $oldInfo.bytes=([IO.FileInfo]$path).Length
      try{$oldInfo.sha256=(Get-FileHash -LiteralPath $path -Algorithm SHA256).Hash}catch{$oldInfo.sha256=$null}
      [IO.File]::SetAttributes($path,[IO.FileAttributes]::Normal)
      [IO.File]::Move($path,$broken)
    }catch{
      try{if([IO.File]::Exists($path)){[IO.File]::SetAttributes($path,[IO.FileAttributes]::ReadOnly)}}catch{}
      throw 'PRODUCTION_MARKER_REPAIR_FAILED'
    }
  }elseif($current.state -cne 'ABSENT'){throw ('PRODUCTION_MARKER_EXISTS state='+$current.state)}
  $data=@{receipt=$Receipt;reason=$Reason;approved_by=$ApprovedBy;path=$path}
  if($Repair){$data.broken_path=$broken;$data.old_bytes=$oldInfo.bytes;$data.old_sha256=$oldInfo.sha256;$data.previous_state=$current.state}
  $action=if($Repair){'PRODUCTION_MARKER_REPAIRED'}else{'PRODUCTION_MARKER_CREATED'}
  $audit=Write-MapItemDbAudit -Runtime $Runtime -Action $action -Data $data
  $content=New-ProductionMarkerContent -Receipt $Receipt -ApprovedBy $ApprovedBy -AuditHead $audit.audit_head_sha256 -Anchors $Anchors
  New-ProductionMarker -Content $content -Path $path
  return [pscustomobject]@{code=$action;path=$path;broken=$broken;audit_head_sha256=$audit.audit_head_sha256;seq=$audit.seq}
}

function New-MapItemDbInitialPolicy {
  # Initial policy for the production install (design 2.3). Sizes are the measured/derived values; R2 re-measures and refuses a mismatch.
  param([Parameter(Mandatory=$true)][string]$Receipt,[Parameter(Mandatory=$true)][string]$ApprovedBy,[ValidateSet(0,2)][int]$NativeModeRequired=0)
  return [pscustomobject]@{protected_slot=$true
    required_files=@('db/re/item_db_usable.yml','db/re/item_db_equip.yml','db/re/item_db_etc.yml');native_mode_required=$NativeModeRequired
    approved_baseline=[pscustomobject]@{size=29358;unique_ids=29357;per_file=[pscustomobject]@{'db/re/item_db_usable.yml'=6415;'db/re/item_db_equip.yml'=12982;'db/re/item_db_etc.yml'=9959;'db/import/item_db.yml'=63};receipt=$Receipt;approved_by=$ApprovedBy;utc=(Get-ItemDbNowUtc).UtcDateTime.ToString('o')}
    bootstrap_err_max=0;verdict_timeout_ms=30000;override_ttl_max_min=60
    task_expect=[pscustomobject]@{triggers=@('Boot');restart_count_max=3;restart_interval='PT1M'};override_quota=[pscustomobject]@{per_key=3;window_days=7}}
}
