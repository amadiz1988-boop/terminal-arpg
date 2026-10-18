# G8L-211 I-41 restart-map V3 helpers (design 3.2). Import defines functions only; callers dot-source itemdb-guard.lib.ps1 first.
# Nothing here polls or schedules: waits belong to restart-map's phase deadlines, retries to its bounded promotion schedule.

# ---- data candidate (R1): interim manifest contract, PR C extends it
function Read-RestartDataManifest {
  param([Parameter(Mandatory=$true)][string]$Path,[Parameter(Mandatory=$true)][string]$RathenaRoot)
  $doc=Read-ItemDbJson -Path $Path -MaxBytes 262144 -StripBom
  if($null -eq $doc -or $doc.schema -cne 'itemdb-candidate-v1'){throw 'CANDIDATE_DATA_MANIFEST_INVALID:schema'}
  foreach($n in @('receipt','approved_by','reason','approval_ref')){if(-not (Test-ItemDbStateString (Get-ItemDbStateField $doc $n))){throw ('CANDIDATE_DATA_MANIFEST_INVALID:'+$n)}}
  $files=@($doc.files)
  if($files.Count -lt 1 -or $files.Count -gt 256){throw 'CANDIDATE_DATA_MANIFEST_INVALID:files'}
  $seen=[Collections.Generic.HashSet[string]]::new([StringComparer]::OrdinalIgnoreCase);$plan=@()
  # The write set is fixed here, from the verified manifest: rel -> the one full target path (ordinal). Every write below is checked against it.
  $root=[IO.Path]::GetFullPath($RathenaRoot).TrimEnd('\')
  $allowed=[Collections.Generic.Dictionary[string,string]]::new([StringComparer]::Ordinal)
  foreach($f in $files){
    $rel=[string]$f.rel
    if(-not (Test-ItemDbStateRelativePath $rel) -or -not $rel.StartsWith('db/') -or -not $rel.EndsWith('.yml') -or -not $seen.Add($rel)){throw ('CANDIDATE_DATA_MANIFEST_INVALID:rel:'+$rel)}
    if([string]$f.sha256 -notmatch '^[A-Fa-f0-9]{64}$'){throw ('CANDIDATE_DATA_MANIFEST_INVALID:sha256:'+$rel)}
    $source=[string]$f.source
    if(-not [IO.File]::Exists($source)){throw ('CANDIDATE_DATA_SOURCE_MISSING:'+$rel)}
    if((Get-FileHash -LiteralPath $source -Algorithm SHA256).Hash -ine $f.sha256){throw ('CANDIDATE_DATA_HASH_MISMATCH:'+$rel)}
    $target=[IO.Path]::GetFullPath((Join-Path $root ($rel.Replace('/','\'))))
    if(-not $target.StartsWith($root+'\db\',[StringComparison]::OrdinalIgnoreCase)){throw ('CANDIDATE_DATA_MANIFEST_INVALID:rel:'+$rel)}
    $allowed[$rel]=$target
    $plan+=[pscustomobject]@{rel=$rel;source=$source;sha256=([string]$f.sha256).ToUpperInvariant();target=$target;staged=$null;existed=$false;touched=$false}
  }
  return [pscustomobject]@{doc=$doc;files=$plan;root=$root;allowed=$allowed}
}

function Assert-RestartDataWrite {
  # Runtime check at the write site (control ruling 2026-10-19, T17b any:true): a plan entry may be written (target), staged next to its target
  # (<target>.<32hex>.pending) or backed up under -BackupDir only when the path is exactly the one derived from a rel the verified manifest named.
  # A forged or mutated plan, an extra entry, another spelling or another tree is refused before anything is written or deleted.
  param([Parameter(Mandatory=$true)]$Plan,[Parameter(Mandatory=$true)]$File,[Parameter(Mandatory=$true)][ValidateSet('target','staged','backup')][string]$Kind,[string]$BackupDir)
  $refuse={param($why)throw ('DATA_WRITE_TARGET_NOT_IN_MANIFEST:'+$why)}
  $allowed=$Plan.allowed
  if($null -eq $allowed -or $allowed -isnot [Collections.Generic.Dictionary[string,string]]){& $refuse 'plan'}
  $rel=[string]$File.rel
  if(-not $allowed.ContainsKey($rel)){& $refuse ('rel:'+$rel)}
  $want=$allowed[$rel]
  switch($Kind){
    'target'{if([string]$File.target -cne $want){& $refuse ('target:'+[string]$File.target)}}
    'staged'{if([string]$File.staged -cnotmatch ('^'+[regex]::Escape($want)+'\.[0-9a-f]{32}\.pending$')){& $refuse ('staged:'+[string]$File.staged)}}
    'backup'{
      if([string]::IsNullOrWhiteSpace($BackupDir)){& $refuse 'backup_dir'}
      $b=[IO.Path]::GetFullPath((Join-Path $BackupDir ($rel.Replace('/','\'))))
      if(-not $b.StartsWith([IO.Path]::GetFullPath($BackupDir).TrimEnd('\')+'\',[StringComparison]::Ordinal)){& $refuse ('backup:'+$b)}
    }
  }
}

function Initialize-RestartDataStage {
  # Copies each candidate next to its target and verifies the copy; nothing is replaced yet (done before the old map stops).
  param([Parameter(Mandatory=$true)]$Plan)
  foreach($f in $Plan.files){Assert-RestartDataWrite -Plan $Plan -File $f -Kind target}
  foreach($f in $Plan.files){
    [IO.Directory]::CreateDirectory((Split-Path -Parent $f.target))|Out-Null
    $f.staged=$f.target+'.'+[guid]::NewGuid().ToString('N')+'.pending'
    Assert-RestartDataWrite -Plan $Plan -File $f -Kind staged
    [IO.File]::Copy($f.source,$f.staged,$false)
    if((Get-FileHash -LiteralPath $f.staged -Algorithm SHA256).Hash -ine $f.sha256){throw ('STAGED_DATA_HASH_MISMATCH:'+$f.rel)}
  }
}

function Remove-RestartDataStage {
  param($Plan)
  if($null -eq $Plan){return}
  foreach($f in $Plan.files){if($f.staged){Assert-RestartDataWrite -Plan $Plan -File $f -Kind staged}}
  foreach($f in $Plan.files){if($f.staged -and [IO.File]::Exists($f.staged)){[IO.File]::Delete($f.staged)}}
}

function Invoke-RestartDataReplace {
  # Backs up what is there (copy, verified) then swaps each staged file in atomically. Returns the backup directory.
  param([Parameter(Mandatory=$true)]$Plan,[Parameter(Mandatory=$true)][string]$BackupDir)
  foreach($f in $Plan.files){
    Assert-RestartDataWrite -Plan $Plan -File $f -Kind target
    Assert-RestartDataWrite -Plan $Plan -File $f -Kind staged
    Assert-RestartDataWrite -Plan $Plan -File $f -Kind backup -BackupDir $BackupDir
  }
  [IO.Directory]::CreateDirectory($BackupDir)|Out-Null
  # Record what exists before anything is touched: a failure at file k must leave files k+1.. recognisable as untouched live originals.
  foreach($f in $Plan.files){$f.existed=[IO.File]::Exists($f.target);$f.touched=$false}
  foreach($f in $Plan.files){
    if((Get-FileHash -LiteralPath $f.staged -Algorithm SHA256).Hash -ine $f.sha256){throw ('STAGED_DATA_HASH_MISMATCH:'+$f.rel)}
    if($f.existed){
      $b=Join-Path $BackupDir ($f.rel.Replace('/','\'))
      [IO.Directory]::CreateDirectory((Split-Path -Parent $b))|Out-Null
      [IO.File]::Copy($f.target,$b,$true)
      if((Get-FileHash -LiteralPath $b -Algorithm SHA256).Hash -ine (Get-FileHash -LiteralPath $f.target -Algorithm SHA256).Hash){throw ('DATA_BACKUP_MISMATCH:'+$f.rel)}
      $f.touched=$true
      [IO.File]::Replace($f.staged,$f.target,[NullString]::Value)
    }else{$f.touched=$true;[IO.File]::Move($f.staged,$f.target)}
    $f.staged=$null
  }
}

function Restore-RestartData {
  # Puts the backed-up files back, removes files the candidate created, and checks the hashes.
  param([Parameter(Mandatory=$true)]$Plan,[Parameter(Mandatory=$true)][string]$BackupDir)
  foreach($f in $Plan.files){
    Assert-RestartDataWrite -Plan $Plan -File $f -Kind target
    Assert-RestartDataWrite -Plan $Plan -File $f -Kind backup -BackupDir $BackupDir
  }
  foreach($f in $Plan.files){
    if(-not $f.touched){continue}
    if($f.existed){
      $b=Join-Path $BackupDir ($f.rel.Replace('/','\'))
      $tmp=$f.target+'.'+[guid]::NewGuid().ToString('N')+'.restore.pending'
      try{
        [IO.File]::Copy($b,$tmp,$false)
        if([IO.File]::Exists($f.target)){[IO.File]::Replace($tmp,$f.target,[NullString]::Value)}else{[IO.File]::Move($tmp,$f.target)}
      }finally{if([IO.File]::Exists($tmp)){[IO.File]::Delete($tmp)}}
      if((Get-FileHash -LiteralPath $f.target -Algorithm SHA256).Hash -ine (Get-FileHash -LiteralPath $b -Algorithm SHA256).Hash){throw ('RECOVERY_DATA_HASH_MISMATCH:'+$f.rel)}
    }elseif([IO.File]::Exists($f.target)){[IO.File]::Delete($f.target)}
  }
}

function Remove-OldRestartDataBackups {
  param([string]$Root,[string]$KeepRunId,[int]$Keep=2)
  if(-not [IO.Directory]::Exists($Root)){return}
  $dirs=@([IO.Directory]::GetDirectories($Root)|ForEach-Object {[IO.DirectoryInfo]$_}|Where-Object {$_.Name -ne $KeepRunId}|Sort-Object CreationTimeUtc -Descending)
  foreach($d in @($dirs|Select-Object -Skip ([Math]::Max(0,$Keep-1)))){[IO.Directory]::Delete($d.FullName,$true)}
}

# ---- launch ticket and telemetry
function Get-RestartMapOwnCreationTicks {
  $p=Get-CimInstance Win32_Process -Filter ("ProcessId="+$PID)
  if($null -eq $p -or -not $p.CreationDate){throw 'MAP_TICKET_HOLDER_IDENTITY_UNAVAILABLE'}
  return ([datetime]$p.CreationDate).ToUniversalTime().Ticks
}

function New-RestartMapTicket {
  # One ticket per trigger (start, recovery_start): hashes are computed from the disk as it is right now.
  param([Parameter(Mandatory=$true)][string]$Runtime,[Parameter(Mandatory=$true)][string]$RathenaRoot,[Parameter(Mandatory=$true)][string]$ExePath,[Parameter(Mandatory=$true)]$Identity,
    [Parameter(Mandatory=$true)][string]$RunId,[Parameter(Mandatory=$true)][string]$ReceiptPath,[string[]]$Waived=@(),[string]$OverrideId,[Parameter(Mandatory=$true)][datetimeoffset]$ExpiresUtc)
  $guard=Enter-ItemDbGuardShared -Runtime $Runtime
  try{
    $slot=Get-MapItemDbSlot -Runtime $Runtime -Identity $Identity
    $check=Test-MapItemDbFiles -RathenaRoot $RathenaRoot -Slot $slot -ExePath $ExePath
  }finally{Exit-ItemDbGuard -Handle $guard}
  $max=(Get-ItemDbNowUtc).AddMinutes(14)
  if($ExpiresUtc -gt $max){$ExpiresUtc=$max}
  $ticket=New-MapLaunchTicket -Runtime $Runtime -RunId $RunId -HolderPid $PID -HolderCreationTicks (Get-RestartMapOwnCreationTicks) -ReceiptPath $ReceiptPath `
    -ChainSha256 $check.chain.chain_sha256 -ExeSha256 $check.exe_sha256 -GuardConfSha256 $check.guard.guard_conf_sha256 -OverrideId $OverrideId -Waived $Waived -ExpiresUtc $ExpiresUtc
  return [pscustomobject]@{ticket=$ticket;check=$check;slot=$slot}
}

function Assert-RestartMapGroupLock {
  # start-map under restart-group (E9): the group worker already holds lifecycle.lock by handle for its whole run, so start-map takes
  # none. It proves that claim instead: the lock must be held right now, and the holder it names must be its own parent, a PowerShell
  # host running restart-group.ps1 of this root. The launcher then accepts this process's ticket exactly as for restart (ticket holder
  # = a live restart-map.ps1). One CIM read each for self and parent; no waiting.
  param([Parameter(Mandatory=$true)][string]$Runtime,[Parameter(Mandatory=$true)][string]$ProductionRoot,[Parameter(Mandatory=$true)][int]$GroupLockPid)
  $probe=$null
  try{$probe=[IO.File]::Open((Join-Path $Runtime 'lifecycle.lock'),[IO.FileMode]::OpenOrCreate,[IO.FileAccess]::ReadWrite,[IO.FileShare]::None)}
  catch{
    if((Get-IoFailureKind $_).kind -cne 'SHARING'){throw 'START_MAP_GROUP_LOCK_UNREADABLE'}
  }
  if($null -ne $probe){$probe.Dispose();throw 'START_MAP_GROUP_LOCK_NOT_HELD'}
  $mismatch='START_MAP_GROUP_PARENT_MISMATCH'
  $me=$null;$parent=$null
  try{
    $me=Get-CimInstance Win32_Process -Filter ('ProcessId='+$PID)
    $parent=Get-CimInstance Win32_Process -Filter ('ProcessId='+$GroupLockPid)
  }catch{throw $mismatch}
  if($null -eq $me -or $null -eq $parent -or [int]$me.ParentProcessId -ne $GroupLockPid -or [int]$parent.ProcessId -ne $GroupLockPid){throw $mismatch}
  if([string]$parent.Name -notin @('powershell.exe','pwsh.exe')){throw $mismatch}
  $script=[IO.Path]::GetFullPath((Join-Path $ProductionRoot 'ops\ro-stack\restart-group.ps1'))
  if([string]$parent.CommandLine -notmatch ('(?i)(?:^|[\s"''])'+[regex]::Escape($script)+'(?:["'']|\s|$)')){throw $mismatch}
}

function New-RestartTelemetryCursor {
  # Starts at the current end of the launcher telemetry so only this run's new lines are read.
  param([string]$Path)
  $c=New-MapLogCursor -Path $Path
  if([IO.File]::Exists($Path)){$c.offset=([IO.FileInfo]$Path).Length}
  return $c
}

function Read-RestartLauncherRefusal {
  # Returns the refusal code of the launcher run that used this restart's ticket, or $null. Incremental, bounded by the cursor.
  param([Parameter(Mandatory=$true)]$Cursor,[Parameter(Mandatory=$true)][string]$RunId)
  foreach($line in @(Read-MapLogCursor -Cursor $Cursor)){
    if($line -match ('restart_run='+[regex]::Escape($RunId)+'\b.*MAP_LAUNCH_REFUSED_ITEMDB code=(\S+)')){return $Matches[1]}
  }
  return $null
}

# ---- promotion with the bounded schedule of design 3.2 / iron rule 10
function Invoke-DeployPromotionWithRetry {
  # Up to 4 attempts, 200/400/800 ms (+0..20% jitter) between them, never past -DeadlineMilliseconds of the caller's phase stopwatch.
  param([Parameter(Mandatory=$true)][scriptblock]$Attempt,[Parameter(Mandatory=$true)][Diagnostics.Stopwatch]$Watch,[Parameter(Mandatory=$true)][int]$TimeoutMilliseconds)
  $delays=@(200,400,800);$times=@();$result=$null
  for($n=1;$n -le 4;$n++){
    $times+=[DateTimeOffset]::UtcNow.ToString('o')
    $result=& $Attempt
    if($result.promoted -or $result.code -cne 'PROMOTION_DEFERRED_BUSY'){break}
    if($n -ge 4){break}
    $wait=[int]($delays[$n-1]*(1+((Get-Random -Minimum 0 -Maximum 21)/100.0)))
    if($Watch.ElapsedMilliseconds+$wait -ge $TimeoutMilliseconds){break}
    Start-Sleep -Milliseconds $wait
  }
  return [pscustomobject]@{result=$result;attempts=$times.Count;times=$times}
}

# ---- preflight (before the old map is touched)
function Test-RestartMapItemDbPreflight {
  param([Parameter(Mandatory=$true)][string]$Runtime,[Parameter(Mandatory=$true)][string]$RathenaRoot,[Parameter(Mandatory=$true)][string]$ExePath,[Parameter(Mandatory=$true)]$Identity,[switch]$HasCandidateData)
  $slot=Get-MapItemDbSlot -Runtime $Runtime -Identity $Identity
  if($slot.policy_code){throw $slot.policy_code}
  if($null -eq $slot.registration){throw 'ITEMDB_NOT_REGISTERED'}
  if($HasCandidateData -and $Identity.baseline_writable -ne $true){throw ('ITEMDB_BASELINE_FROZEN:'+[string]$Identity.baseline_frozen_reason)}
  $guard=Enter-ItemDbGuardShared -Runtime $Runtime
  # Design 4.4: an active n1-suspend (a mode-0 conf the operator accepted for a bounded time) applies to restart-map as well as to the launcher.
  $n1=Test-MapItemDbN1SuspendActive -Runtime $Runtime
  try{$check=Test-MapItemDbFiles -RathenaRoot $RathenaRoot -Slot $slot -ExePath $ExePath -N1SuspendActive:$n1}finally{Exit-ItemDbGuard -Handle $guard}
  if($check.codes.Count){throw ($check.codes -join '|')}
  return [pscustomobject]@{slot=$slot;check=$check;n1_suspend_active=$n1}
}

function Test-RestartMapOverrideUsable {
  # Everything Use-MapItemDbOverride checks, without spending it (preflight, T20 e1).
  param([Parameter(Mandatory=$true)][string]$Runtime,[Parameter(Mandatory=$true)]$Identity,[Parameter(Mandatory=$true)]$Slot,[Parameter(Mandatory=$true)]$Check)
  $path=Join-Path $Runtime 'itemdb-override.json'
  if(-not [IO.File]::Exists($path)){return [pscustomobject]@{usable=$false;ttl_remaining_s=0;id=$null;reason=$null}}
  $r=Use-MapItemDbOverride -Runtime $Runtime -Identity $Identity -Slot $Slot -Check $Check -DryRun
  return [pscustomobject]@{usable=[bool]$r.used;ttl_remaining_s=$r.ttl_remaining_s;id=$r.id;reason=$r.reason}
}

function Complete-RestartDeployPromotion {
  # After ready, for a data deploy only: wait for the launcher's lastlaunch of THIS ticket (inside the ready phase, with a sub-deadline so a
  # late lastlaunch can never fail an otherwise good restart), verify it, then promote with the bounded schedule.
  param([Parameter(Mandatory=$true)][string]$Runtime,[Parameter(Mandatory=$true)][string]$RathenaRoot,[Parameter(Mandatory=$true)][string]$ExePath,[Parameter(Mandatory=$true)]$Identity,
    [Parameter(Mandatory=$true)][string]$TicketId,[Parameter(Mandatory=$true)]$Load,[Parameter(Mandatory=$true)][Diagnostics.Stopwatch]$Watch,[Parameter(Mandatory=$true)][int]$TimeoutMilliseconds)
  $skip={param($c)[pscustomobject]@{promoted=$false;code=$c;attempts=0;times=@()}}
  $remaining=[Math]::Max(0,$TimeoutMilliseconds-$Watch.ElapsedMilliseconds)
  $limit=$Watch.ElapsedMilliseconds+[int]($remaining*0.5)
  $script:deployLastLaunch=$null
  try{
    Wait-MapCondition -Watch $Watch -TimeoutMilliseconds $limit -ErrorCode 'MAP_LASTLAUNCH_TIMEOUT' -Probe {
      $v=Read-ItemDbJson -Path (Join-Path $Runtime 'itemdb-lastlaunch.json') -MaxBytes 65536
      if($null -ne $v -and $v.ticket_id -ceq $TicketId){$script:deployLastLaunch=$v;return $true}
      return $false
    }|Out-Null
  }catch{
    # Only the wait deadline is a timeout; an unreadable or invalid lastlaunch is reported as such (promotion is skipped either way, never fatal).
    if($_.Exception.Message -ceq 'MAP_LASTLAUNCH_TIMEOUT'){return (& $skip 'PROMOTION_SKIPPED:lastlaunch_timeout')}
    return (& $skip 'PROMOTION_SKIPPED:lastlaunch_error')
  }
  $ll=$script:deployLastLaunch
  $slot=Get-MapItemDbSlot -Runtime $Runtime -Identity $Identity
  $pending=$slot.pending
  if($null -eq $pending -or $pending.origin -cne 'DEPLOY'){return (& $skip 'PROMOTION_SKIPPED:pending')}
  if($ll.verdict -cne 'PASS' -or @($ll.waived).Count -or $ll.n1_suspend_id -or $ll.chain_sha256 -cne $pending.chain_sha256){return (& $skip 'PROMOTION_SKIPPED:lastlaunch_mismatch')}
  $check=Test-MapItemDbFiles -RathenaRoot $RathenaRoot -Slot $slot -ExePath $ExePath
  if($check.codes.Count -or [int]$ll.native_size -ne [int]$check.expected_size){return (& $skip 'PROMOTION_SKIPPED:native_size')}
  $obs=[pscustomobject]@{check=$check;load=$Load;slot=$slot;waived=@();override_id=$null;n1_suspend_id=$null;pid=[int]$ll.pid;creation_ticks=[long]$ll.creation_ticks}
  $run=Invoke-DeployPromotionWithRetry -Watch $Watch -TimeoutMilliseconds $TimeoutMilliseconds -Attempt {Complete-MapItemDbRegistration -Runtime $Runtime -RathenaRoot $RathenaRoot -ExePath $ExePath -Origin DEPLOY -Observation $obs}
  return [pscustomobject]@{promoted=[bool]$run.result.promoted;code=$run.result.code;attempts=$run.attempts;times=@($run.times)}
}
