# G8L-211 I-41 guarded map launch. Importing this file performs no IO.
function Test-MapLifecycleOwnership {
  # A handle-held lock is accepted only against a ticket issued by the live restart-map of -ProjectRoot (3.3 step 2).
  # The ticket's hashes are confirmed (and the ticket consumed) later, once the guarded S1-S7 pass has hashed the disk.
  param([Parameter(Mandatory=$true)][string]$Runtime,[string]$ProjectRoot)
  $handle=$null
  try{
    try{$handle=[IO.File]::Open((Join-Path $Runtime 'lifecycle.lock'),[IO.FileMode]::Open,[IO.FileAccess]::Read,[IO.FileShare]::Read)}
    catch [IO.FileNotFoundException]{return [pscustomobject]@{allowed=$true;owner='FREE'}}
    catch [IO.DirectoryNotFoundException]{return [pscustomobject]@{allowed=$true;owner='FREE'}}
    catch [IO.IOException]{
      if(($_.Exception.HResult -band 0xffff) -in @(32,33)){
        $ticket=Resolve-MapLaunchTicketOwner -Runtime $Runtime -ProjectRoot $ProjectRoot
        return [pscustomobject]@{allowed=$true;owner='TICKET';ticket=$ticket}
      }
      throw 'MAP_LAUNCH_LIFECYCLE_UNREADABLE'
    }
    catch [UnauthorizedAccessException]{throw 'MAP_LAUNCH_LIFECYCLE_UNREADABLE'}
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

function Invoke-MapGuardedLaunch {
  # Callbacks publish the new child's state (false on creation, true only after L).
  # Ready/promotion/lastlaunch belong to the caller, after this function releases the shared guard.
  param(
    [Parameter(Mandatory=$true)][scriptblock]$Spawn,
    [Parameter(Mandatory=$true)][string]$Runtime,
    [Parameter(Mandatory=$true)][string]$RathenaRoot,
    [Parameter(Mandatory=$true)][string]$ExePath,
    [Parameter(Mandatory=$true)][string]$StdoutPath,
    [Parameter(Mandatory=$true)][string]$StderrPath,
    [Parameter(Mandatory=$true)][scriptblock]$OnCreated,
    [Parameter(Mandatory=$true)][scriptblock]$OnValidated,
    [ValidateRange(1,60000)][int]$TimeoutMilliseconds=5000
  )
  $identity=Resolve-MapSlotIdentity -RathenaRoot $RathenaRoot
  Test-MapLifecycleOwnership -Runtime $Runtime|Out-Null
  $slot=Get-MapItemDbSlot -Runtime $Runtime -Identity $identity
  $guardHandle=$null;$child=$null;$validated=$false;$check=$null;$load=$null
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
    if($check.codes.Count){throw ($check.codes -join '|')}
    if($slot.protected){
      $refusal=Get-MapItemDbRefusal -Runtime $Runtime -Key $check.key
      if($refusal){throw ('MAP_ITEMDB_REFUSED:'+ $check.key)}
    }
    $nativeRequired=if($slot.policy){[int]$slot.policy.native_mode_required}else{0}
    $errMax=if($slot.registration){[int]$slot.registration.itemdb_err_lines}elseif($slot.policy){[int]$slot.policy.bootstrap_err_max}else{0}
    $load=New-MapItemDbLoadState -Chain $check.chain -NativeModeRequired $nativeRequired -EffectiveMode $check.guard.mode -ErrLinesMax $errMax
    foreach($path in @($StdoutPath,$StderrPath)){
      if([IO.File]::Exists($path) -and ([IO.FileInfo]$path).Length -gt 0){throw 'MAP_ITEMDB_LOG_NOT_FRESH'}
    }
    $stdout=New-MapLogCursor -Path $StdoutPath;$stderr=New-MapLogCursor -Path $StderrPath
    $observe={
      # Snapshot stdout first, then drain the errors that preceded its verdict. Evaluation still gives stderr priority.
      $outLines=@(Read-MapLogCursor -Cursor $stdout)
      $errLines=@(Read-MapLogCursor -Cursor $stderr)
      Update-MapItemDbLoad -State $load -StdoutLines $outLines -StderrLines $errLines
    }
    $watch=[Diagnostics.Stopwatch]::StartNew()
    $child=& $Spawn
    if($null -eq $child){throw 'MAP_ITEMDB_SPAWN_NO_PROCESS'}
    & $OnCreated $child|Out-Null
    while($true){
      $passed=& $observe
      $child.Refresh()
      $exited=$child.HasExited;$expired=$watch.ElapsedMilliseconds -ge $TimeoutMilliseconds
      if($exited -or $expired){
        # A terminal process/deadline gets one final bounded drain; content failures retain their own code.
        do{$passed=& $observe}while($stdout.pending_bytes -gt 0 -or $stderr.pending_bytes -gt 0)
        if($stderr.partial){Update-MapItemDbLoad -State $load -StderrLines @($stderr.partial)|Out-Null}
        if($exited){throw 'MAP_ITEMDB_EXITED'}
        throw 'MAP_ITEMDB_VERDICT_TIMEOUT'
      }
      if($passed -and $stderr.pending_bytes -eq 0){
        & $OnValidated $child|Out-Null
        $validated=$true
        if($slot.protected){& $auditObservation 'LAUNCH_VALIDATED' $check.key @{pid=$child.Id;chain_sha256=$check.chain.chain_sha256}}
        return [pscustomobject]@{process=$child;identity=$identity;slot=$slot;check=$check;load=$load;itemdb_ok=$true;elapsed_ms=$watch.ElapsedMilliseconds;stdout_cursor=$stdout;stderr_cursor=$stderr;warnings=$warnings.ToArray()}
      }
      if($stdout.pending_bytes -gt 0 -or $stderr.pending_bytes -gt 0){continue}
      # Bounded, deployment-only log cursor observation; no Web/API/DB/CIM/TCP reads.
      Start-Sleep -Milliseconds ([Math]::Min(50,[Math]::Max(1,$TimeoutMilliseconds-$watch.ElapsedMilliseconds)))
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
    throw $failure
  }finally{Exit-ItemDbGuard -Handle $guardHandle}
}
