# G8L-211 I-41 guarded map launch. Importing this file performs no IO.
function Test-MapLifecycleOwnership {
  # A handle-held lock is accepted only against a ticket issued by the live restart-map of -ProjectRoot (3.3 step 2).
  # The ticket's hashes are confirmed (and the ticket consumed) later, once the guarded S1-S7 pass has hashed the disk.
  param([Parameter(Mandatory=$true)][string]$Runtime,[string]$ProjectRoot)
  $handle=$null
  try{
    try{$handle=[IO.File]::Open((Join-Path $Runtime 'lifecycle.lock'),[IO.FileMode]::Open,[IO.FileAccess]::Read,[IO.FileShare]::Read)}
    catch{
      # One plain catch + classifier: sibling typed catch clauses mis-match under Windows PowerShell 5.1 (io-failure.lib.ps1).
      $k=Get-IoFailureKind $_
      if($k.kind -ceq 'NOTFOUND'){return [pscustomobject]@{allowed=$true;owner='FREE'}}
      if($k.kind -ceq 'SHARING'){
        $ticket=Resolve-MapLaunchTicketOwner -Runtime $Runtime -ProjectRoot $ProjectRoot
        return [pscustomobject]@{allowed=$true;owner='TICKET';ticket=$ticket}
      }
      throw 'MAP_LAUNCH_LIFECYCLE_UNREADABLE'
    }
    if($handle.Length -gt 65536){throw 'MAP_LAUNCH_LIFECYCLE_UNREADABLE:oversized'}
    $reader=[IO.StreamReader]::new($handle,[Text.UTF8Encoding]::new($false),$true,1024,$true)
    try{$text=$reader.ReadToEnd()}finally{$reader.Dispose()}
    try{$owner=$text|ConvertFrom-Json -ErrorAction Stop}catch{$owner=$null}
    if($owner -and $owner.pid){
      if([string]$owner.pid -eq [string]$PID -and $owner.mode -in @('STARTING','RESTARTING')){
        return [pscustomobject]@{allowed=$true;owner='SELF'}
      }
      $ownerId=0
      if([int]::TryParse([string]$owner.pid,[ref]$ownerId) -and $ownerId -gt 0){
        $live=$null
        try{$live=[Diagnostics.Process]::GetProcessById($ownerId)}catch [ArgumentException]{}
        if($live){try{if(-not $live.HasExited){throw ('MAP_LAUNCH_LIFECYCLE_BUSY:pid='+$ownerId)}}finally{$live.Dispose()}}
      }
    }
    return [pscustomobject]@{allowed=$true;owner='FREE'}
  }finally{if($handle){$handle.Dispose()}}
}

function Get-MapItemDbVerdictTimeoutMs {
  # Deadline for the item_db verdict after spawn: explicit caller value, else the protected slot's policy, else 30 s (the policy maximum is 60 s).
  # Unprotected ISOLATED/DEV slots have no policy; a short deadline there would kill a healthy map that is merely slow to load.
  param($Slot,[int]$ExplicitMilliseconds=0)
  if($ExplicitMilliseconds -gt 0){return $ExplicitMilliseconds}
  if($Slot.protected -and $Slot.policy){return [int]$Slot.policy.verdict_timeout_ms}
  return 30000
}

function Invoke-MapGuardedLaunch {
  # Callbacks publish the new child's state (false on creation, true only after L).
  # Ready/promotion/lastlaunch belong to the caller (Complete-MapGuardedLaunch), after this function releases the shared guard.
  param(
    [Parameter(Mandatory=$true)][scriptblock]$Spawn,
    [Parameter(Mandatory=$true)][string]$Runtime,
    [Parameter(Mandatory=$true)][string]$RathenaRoot,
    [Parameter(Mandatory=$true)][string]$ExePath,
    [Parameter(Mandatory=$true)][string]$StdoutPath,
    [Parameter(Mandatory=$true)][string]$StderrPath,
    [Parameter(Mandatory=$true)][scriptblock]$OnCreated,
    [Parameter(Mandatory=$true)][scriptblock]$OnValidated,
    [ValidateRange(0,60000)][int]$TimeoutMilliseconds=0,
    [string]$ProjectRoot
  )
  $identity=Resolve-MapSlotIdentity -RathenaRoot $RathenaRoot
  $owner=Test-MapLifecycleOwnership -Runtime $Runtime -ProjectRoot $ProjectRoot
  $slot=Get-MapItemDbSlot -Runtime $Runtime -Identity $identity
  $guardHandle=$null;$child=$null;$validated=$false;$check=$null;$load=$null
  $ticket=$null;$waive=@();$overrideId=$null;$n1Id=$null
  $warnings=[Collections.Generic.List[string]]::new()
  $auditObservation={
    param($Action,$Key,$Data,$Codes=@())
    try{Write-MapItemDbAudit -Runtime $Runtime -Action $Action -Key $Key -Data $Data -Codes $Codes|Out-Null}
    catch{$warnings.Add('ITEMDB_AUDIT_WRITE_FAILED:'+$Action)}
  }
  try{
    if(($identity.mode -eq 'STRICT' -or $identity.protected) -and -not $slot.protected){throw 'ITEMDB_POLICY_INCOMPLETE:protection_downgrade'}
    if($slot.protected){
      $guardHandle=Enter-ItemDbGuardShared -Runtime $Runtime
      # Reload under the guard: opt-in/policy and pending must not race an exclusive writer.
      $slot=Get-MapItemDbSlot -Runtime $Runtime -Identity $identity
      if(-not $slot.protected){throw 'ITEMDB_POLICY_CHANGED_DURING_LAUNCH'}
      if(@($identity.warnings).Count){
        & $auditObservation 'IDENTITY_WARNING' '' @{identity_mode=$identity.mode;identity_reason=$identity.reason;warnings=@($identity.warnings)}
      }
    }
    $check=Test-MapItemDbFiles -RathenaRoot $RathenaRoot -Slot $slot -ExePath $ExePath
    $nativeRequired=if($slot.policy){[int]$slot.policy.native_mode_required}else{0}
    # A valid n1-suspend lets a mode-0 conf start (4.4); the suspend is re-validated, never consumed.
    if($slot.protected -and $nativeRequired -eq 2 -and [IO.File]::Exists((Join-Path $Runtime 'itemdb-n1-suspend.json'))){
      $suspend=Use-MapItemDbN1Suspend -Runtime $Runtime -Identity $identity -Slot $slot -Key $check.key
      if($suspend.active){
        $n1Id=$suspend.id
        $check=Test-MapItemDbFiles -RathenaRoot $RathenaRoot -Slot $slot -ExePath $ExePath -N1SuspendActive
      }
    }
    # restart-map's ticket: the hashes just computed must be the ones it named. It then speaks for the waiver it consumed.
    if($owner.owner -ceq 'TICKET'){
      $ticket=Confirm-MapLaunchTicket -Runtime $Runtime -Ticket $owner.ticket -ChainSha256 $check.chain.chain_sha256 -ExeSha256 $check.exe_sha256 -GuardConfSha256 $check.guard.guard_conf_sha256
      $waive=@($ticket.waived);$overrideId=$ticket.override_id
      if($waive.Count){
        try{Test-MapItemDbWaiveRequest -Waive $waive -Check $check -Slot $slot -N1SuspendActive ([bool]$n1Id) -RegisteredIds (Get-MapItemDbRegisteredIds -Runtime $Runtime -Slot $slot)}
        catch{throw 'MAP_LAUNCH_TICKET_WAIVE_INVALID'}
      }
    }
    $codes=[Collections.Generic.List[string]]::new();foreach($c in $check.codes){$codes.Add($c)}
    if($slot.protected -and $null -ne (Get-MapItemDbRefusal -Runtime $Runtime -Key $check.key)){$codes.Add('MAP_ITEMDB_REFUSED:'+$check.key)}
    # Direct start (boot, scheduler, ro-stack): an active override is spent here, before the spawn (4.2).
    if($owner.owner -cne 'TICKET' -and $slot.protected -and [IO.File]::Exists((Join-Path $Runtime 'itemdb-override.json'))){
      $used=Use-MapItemDbOverride -Runtime $Runtime -Identity $identity -Slot $slot -Check $check
      if($used.used){$waive=@($used.waive);$overrideId=$used.id}
    }
    $remaining=@($codes|Where-Object {(Get-ItemDbBaseCode $_) -cnotin $waive})
    if($remaining.Count){throw ($remaining -join '|')}
    $errMax=if($slot.registration){[int]$slot.registration.itemdb_err_lines}elseif($slot.policy){[int]$slot.policy.bootstrap_err_max}else{0}
    $load=New-MapItemDbLoadState -Chain $check.chain -NativeModeRequired $nativeRequired -EffectiveMode $check.guard.mode -ErrLinesMax $errMax -N1SuspendActive:([bool]$n1Id)
    foreach($path in @($StdoutPath,$StderrPath)){
      if([IO.File]::Exists($path) -and ([IO.FileInfo]$path).Length -gt 0){throw 'MAP_ITEMDB_LOG_NOT_FRESH'}
    }
    $timeout=Get-MapItemDbVerdictTimeoutMs -Slot $slot -ExplicitMilliseconds $TimeoutMilliseconds
    $stdout=New-MapLogCursor -Path $StdoutPath;$stderr=New-MapLogCursor -Path $StderrPath
    $observe={
      # Snapshot stdout first, then drain the errors that preceded its verdict. Evaluation still gives stderr priority.
      $outLines=@(Read-MapLogCursor -Cursor $stdout)
      $errLines=@(Read-MapLogCursor -Cursor $stderr)
      Update-MapItemDbLoad -State $load -StdoutLines $outLines -StderrLines $errLines -Waive $waive
    }
    $watch=[Diagnostics.Stopwatch]::StartNew()
    $child=& $Spawn
    if($null -eq $child){throw 'MAP_ITEMDB_SPAWN_NO_PROCESS'}
    & $OnCreated $child|Out-Null
    while($true){
      $passed=& $observe
      $child.Refresh()
      $exited=$child.HasExited;$expired=$watch.ElapsedMilliseconds -ge $timeout
      # A verdict that already passed stands even if the child is gone by the time it is looked at; exit/deadline only matter without one.
      if($passed -and $stderr.pending_bytes -eq 0){
        & $OnValidated $child|Out-Null
        $validated=$true
        if($slot.protected){& $auditObservation 'LAUNCH_VALIDATED' $check.key @{pid=$child.Id;chain_sha256=$check.chain.chain_sha256}}
        return [pscustomobject]@{process=$child;identity=$identity;slot=$slot;check=$check;load=$load;itemdb_ok=$true;elapsed_ms=$watch.ElapsedMilliseconds;stdout_cursor=$stdout;stderr_cursor=$stderr;warnings=$warnings.ToArray()
          owner=$owner.owner;ticket=$ticket;waived=@($waive);override_id=$overrideId;n1_suspend_id=$n1Id}
      }
      if($exited -or $expired){
        # A terminal process/deadline gets one final bounded drain; content failures retain their own code.
        do{$passed=& $observe}while($stdout.pending_bytes -gt 0 -or $stderr.pending_bytes -gt 0)
        if($stderr.partial){Update-MapItemDbLoad -State $load -StderrLines @($stderr.partial) -Waive $waive|Out-Null}
        if($exited){throw 'MAP_ITEMDB_EXITED'}
        throw 'MAP_ITEMDB_VERDICT_TIMEOUT'
      }
      if($stdout.pending_bytes -gt 0 -or $stderr.pending_bytes -gt 0){continue}
      # Bounded, deployment-only log cursor observation; no Web/API/DB/CIM/TCP reads.
      Start-Sleep -Milliseconds ([Math]::Min(50,[Math]::Max(1,$timeout-$watch.ElapsedMilliseconds)))
    }
  }catch{
    $failure=$_;$code=($failure.Exception.Message -split ':|\|',2)[0]
    if($child -and -not $validated){
      try{$child.Refresh();if(-not $child.HasExited){$child.Kill()}}catch{throw ('MAP_ITEMDB_KILL_FAILED:original='+$failure.Exception.Message+';kill='+$_.Exception.Message)}
    }
    if($slot.protected -and $guardHandle){
      & $auditObservation 'LAUNCH_REFUSED' $(if($check){$check.key}else{''}) $null @($failure.Exception.Message)
      if($child -and $code -in (Get-MapItemDbContentCodes)){
        try{Write-MapItemDbRefusal -Runtime $Runtime -Key $check.key -Code $failure.Exception.Message|Out-Null}
        catch{$warnings.Add('ITEMDB_REFUSAL_WRITE_FAILED')}
      }
    }
    if($warnings.Count){$failure.Exception.Data['itemdb_warnings']=$warnings.ToArray()}
    if($ticket){$failure.Exception.Data['itemdb_restart_run']=[string]$ticket.run_id;$failure.Exception.Data['itemdb_ticket_id']=[string]$ticket.ticket_id}
    if($check){$failure.Exception.Data['itemdb_key']=[string]$check.key}
    throw $failure
  }finally{Exit-ItemDbGuard -Handle $guardHandle}
}

function Complete-MapGuardedLaunch {
  # After ready, with no guard handle held (3.3 fixed order): REGISTER promotion first (it takes the exclusive guard for one
  # attempt and closes it), lastlaunch last. A DEPLOY pending is promoted by restart-map after it sees this lastlaunch.
  param([Parameter(Mandatory=$true)]$Launch,[Parameter(Mandatory=$true)][string]$Runtime,[Parameter(Mandatory=$true)][string]$RathenaRoot,[Parameter(Mandatory=$true)][string]$ExePath,[long]$CreationTicks)
  $out=[pscustomobject]@{promotion=$null;lastlaunch_written=$false;lastlaunch_error=$null}
  if(-not $Launch.slot.protected){return $out}
  $pending=$Launch.slot.pending
  if($pending -and $pending.origin -ceq 'REGISTER'){
    $obs=[pscustomobject]@{check=$Launch.check;load=$Launch.load;slot=$Launch.slot;waived=@($Launch.waived);override_id=$Launch.override_id;n1_suspend_id=$Launch.n1_suspend_id;pid=$Launch.process.Id;creation_ticks=$CreationTicks}
    $out.promotion=Complete-MapItemDbRegistration -Runtime $Runtime -RathenaRoot $RathenaRoot -ExePath $ExePath -Origin REGISTER -Observation $obs
  }
  $nativeSize=[int]$Launch.check.expected_size
  if($Launch.load.rh -and $Launch.load.rh.ContainsKey('size')){$nativeSize=[int]$Launch.load.rh['size']}
  $id=$Launch.identity
  $value=[ordered]@{utc=(Get-ItemDbNowUtc).UtcDateTime.ToString('o');pid=[int]$Launch.process.Id;creation_ticks=$CreationTicks;chain_sha256=$Launch.check.chain.chain_sha256
    s7_basis=$Launch.check.s7_basis;registered_chain_at_launch=$(if($Launch.slot.registration){$Launch.slot.registration.chain_sha256}else{$null})
    key=$Launch.check.key;verdict=$Launch.load.verdict;waived=@($Launch.waived);override_id=$Launch.override_id;n1_suspend_id=$Launch.n1_suspend_id
    provisional=([bool](@($Launch.waived).Count -or $Launch.n1_suspend_id));pending_id=$(if($pending){$pending.pending_id}else{$null})
    native_size=$nativeSize;err_lines=[int]$Launch.load.err_lines;ticket_id=$(if($Launch.ticket){$Launch.ticket.ticket_id}else{$null});restart_run_id=$(if($Launch.ticket){$Launch.ticket.run_id}else{$null})
    identity_mode=$id.mode;identity_reason=$id.reason;identity_warnings=@($id.warnings)}
  try{Write-MapItemDbLastLaunch -Runtime $Runtime -Value ([pscustomobject]$value);$out.lastlaunch_written=$true}
  catch{$out.lastlaunch_error='ITEMDB_LASTLAUNCH_WRITE_FAILED:'+$_.Exception.Message}
  return $out
}
