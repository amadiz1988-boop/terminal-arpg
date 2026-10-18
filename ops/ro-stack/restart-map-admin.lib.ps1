# G8L-211 I-41 restart-map human actions (design 3.2 last row, 3.9, 4.2-4.5). Import defines functions only.
# Each action decides by the 2.0.8 matrix first (no lock), then holds lifecycle.lock + exclusive itemdb-guard.lock (never waits, never retries).

function Get-RestartMapLauncherRoot {
  # Project root the scheduled task's launcher belongs to (map-launcher.ps1 sits in <root>\ops\ro-stack). $null when it cannot be read.
  param([string]$TaskName='GhostIslandRO-CanonicalMap')
  try{
    $task=Get-ScheduledTask -TaskName $TaskName -ErrorAction Stop
    $args=[string]@($task.Actions)[0].Arguments
    if($args -match '(?i)-File\s+"?([^"]*?map-launcher\.ps1)"?'){return [IO.Path]::GetFullPath((Join-Path (Split-Path -Parent $Matches[1]) '..\..'))}
  }catch{}
  return $null
}

function Get-RestartMapStatus {
  param([Parameter(Mandatory=$true)][string]$ProductionRoot)
  $runtime=Join-Path $ProductionRoot '.local\ro-stack';$rathena=Join-Path $runtime 'rathena'
  $launcherRoot=Get-RestartMapLauncherRoot
  $roots=[ordered]@{restart_map=$ProductionRoot;launcher=$(if($launcherRoot){$launcherRoot}else{$null});ro_stack=$ProductionRoot}
  $ids=[ordered]@{}
  foreach($k in $roots.Keys){
    if($null -eq $roots[$k]){$ids[$k]=[pscustomobject]@{mode='UNKNOWN';reason='UNREADABLE';root=$null;warnings=@()};continue}
    $i=Resolve-MapSlotIdentity -RathenaRoot (Join-Path $roots[$k] '.local\ro-stack\rathena')
    $ids[$k]=[pscustomobject]@{mode=$i.mode;reason=$i.reason;root=$roots[$k];warnings=@($i.warnings)}
  }
  $main=Resolve-MapSlotIdentity -RathenaRoot $rathena
  $same=(@($ids.Values|ForEach-Object {[string]$_.root}|ForEach-Object {$_.TrimEnd('\').ToUpperInvariant()}|Select-Object -Unique).Count -eq 1)
  $allProd=(@($ids.Values|Where-Object {$_.mode -ceq 'STRICT' -and $_.reason -ceq 'PRODUCTION'}).Count -eq 3)
  $out=[ordered]@{action='itemdb-status';identity=$ids;diverged=(-not ($same -and $allProd));marker_state=$main.marker_state;marker_lost=[bool]$main.marker_lost
    baseline_writes=$(if($main.baseline_writable){'ALLOWED'}else{'FROZEN:'+$main.baseline_frozen_reason});host=$main.host;exit_code=0}
  if($out.diverged){$out.code='IDENTITY_DIVERGED';$out.exit_code=2}
  try{
    $slot=Get-MapItemDbSlot -Runtime $runtime -Identity $main
    $out.protected=[bool]$slot.protected
    if($slot.protected){
      if($slot.policy_code){$out.chain='UNKNOWN:'+$slot.policy_code}
      else{
        $check=Test-MapItemDbFiles -RathenaRoot $rathena -Slot $slot -ExePath (Join-Path $rathena 'map-server.exe')
        $out.chain=switch($check.s7_basis){'REGISTERED'{'REGISTERED'}'PENDING'{'PENDING'}default{'UNREGISTERED'}}
        $out.codes=@($check.codes);$out.changed_files=@($check.s7_detail.changed)
      }
      $out.pending=$(if($slot.pending){[pscustomobject]@{pending_id=$slot.pending.pending_id;origin=$slot.pending.origin;expires_utc=$slot.pending.expires_utc}}else{$null})
      $out.pending_code=$slot.pending_code
      $out.override_file=[IO.File]::Exists((Join-Path $runtime 'itemdb-override.json'))
      $out.n1_suspend_file=[IO.File]::Exists((Join-Path $runtime 'itemdb-n1-suspend.json'))
      $out.refusals=@(Read-ItemDbRefusalList -Runtime $runtime).Count
      $ll=Read-ItemDbJson -Path (Join-Path $runtime 'itemdb-lastlaunch.json') -MaxBytes 65536
      $out.lastlaunch=$(if($ll){[pscustomobject]@{utc=$ll.utc;verdict=$ll.verdict;s7_basis=$ll.s7_basis;ticket_id=$ll.ticket_id;provisional=$ll.provisional}}else{$null})
      $chain=Read-MapItemDbAuditChain -Runtime $runtime
      $out.audit_head_sha256=$chain.sha256;$out.audit_seq=$chain.seq
    }
  }catch{$out.status_error=$_.Exception.Message}
  return [pscustomobject]$out
}

function Invoke-RestartMapAdminLocked {
  # lifecycle.lock then the exclusive guard (3.9). A busy lock is an immediate LIFECYCLE_BUSY, never a wait.
  param([Parameter(Mandatory=$true)][string]$Runtime,[Parameter(Mandatory=$true)][scriptblock]$Body)
  [IO.Directory]::CreateDirectory($Runtime)|Out-Null
  $life=Enter-MapLifecycleLock -Runtime $Runtime
  try{
    $guard=Enter-ItemDbGuardExclusive -Runtime $Runtime
    try{return (& $Body)}finally{Exit-ItemDbGuard -Handle $guard}
  }finally{Exit-MapLifecycleLock -Handle $life}
}

function Get-RestartMapRunningMap {
  param([Parameter(Mandatory=$true)][string]$Runtime,[Parameter(Mandatory=$true)][string]$ExePath)
  $state=Read-ItemDbJson -Path (Join-Path $Runtime 'state.json') -MaxBytes 4194304
  $entries=@($state.processes|Where-Object name -eq 'map')
  $live=@(Get-CimInstance Win32_Process -Filter "Name='map-server.exe'")
  if($entries.Count -ne 1 -or $live.Count -ne 1 -or $live[0].ProcessId -ne $entries[0].id -or $live[0].ExecutablePath -ine $ExePath -or -not $live[0].CreationDate){return $null}
  return [pscustomobject]@{ProcessId=[int]$live[0].ProcessId;CreationTicks=([datetime]$live[0].CreationDate).ToUniversalTime().Ticks;ExecutablePath=$live[0].ExecutablePath;StdoutPath=[string]$entries[0].stdout;StderrPath=[string]$entries[0].stderr}
}

function Invoke-RestartMapAdminAction {
  param([Parameter(Mandatory=$true)][string]$Action,[Parameter(Mandatory=$true)][string]$ProductionRoot,[Parameter(Mandatory=$true)][hashtable]$Arguments)
  if($Action -ceq 'itemdb-status'){return (Get-RestartMapStatus -ProductionRoot $ProductionRoot)}
  $runtime=Join-Path $ProductionRoot '.local\ro-stack';$rathena=Join-Path $runtime 'rathena';$exe=Join-Path $rathena 'map-server.exe'
  $launcher=Join-Path $ProductionRoot 'ops\ro-stack\map-launcher.ps1'
  $identity=Resolve-MapSlotIdentity -RathenaRoot $rathena
  $classes=@{'itemdb-override'='waiver';'itemdb-n1-suspend'='waiver';'itemdb-register'='baseline';'itemdb-restore-registered'='recovery';'itemdb-clear-refusal'='recovery';'itemdb-policy-install'='baseline';'production-marker-install'='marker'}
  # Matrix first (no lock needed): refusals by identity are decided before anything is opened.
  if($Action -ceq 'production-marker-install'){
    # Design 2.0.3 precondition: -ProductionRoot is the default production root itself (a path merely under it would still resolve to PA1 PRODUCTION).
    if([IO.Path]::GetFullPath($ProductionRoot).TrimEnd('\') -ine ([string](Get-SlotAnchors).ProductionRoot).TrimEnd('\')){throw 'PRODUCTION_MARKER_PRECONDITION:production_root'}
    # A marker is not an item_db baseline: the matrix row for it only needs a production identity (2.0.8); the 'marker' class encodes that.
    Assert-MapItemDbAdminAllowed -Identity $identity -Class marker
  }else{Assert-MapItemDbAdminAllowed -Identity $identity -Class $classes[$Action]}
  $reason=[string]$Arguments['Reason'];$approvedBy=[string]$Arguments['ApprovedBy']
  if(-not (Test-ItemDbStateString $reason) -or -not (Test-ItemDbStateString $approvedBy)){throw 'ADMIN_ACTION_NEEDS_REASON_AND_APPROVER'}
  $receipt='admin-'+$Action+'-'+[guid]::NewGuid().ToString('N')
  $result=Invoke-RestartMapAdminLocked -Runtime $runtime -Body {
    switch -Exact ($Action) {
      'itemdb-override' {
        $slot=Get-MapItemDbSlot -Runtime $runtime -Identity $identity
        if($slot.policy_code){throw $slot.policy_code}
        $check=Test-MapItemDbFiles -RathenaRoot $rathena -Slot $slot -ExePath $exe
        $r=New-MapItemDbOverride -Runtime $runtime -Identity $identity -Slot $slot -Check $check -Waive @($Arguments['Waive']) -Reason $reason -ApprovedBy $approvedBy -TtlMinutes ([int]$Arguments['TtlMinutes'])
        return [pscustomobject]@{code='OVERRIDE_CREATED';id=$r.id;expires_utc=$r.expires_utc;seq=$r.seq;audit_head_sha256=$r.audit_head_sha256}
      }
      'itemdb-n1-suspend' {
        $slot=Get-MapItemDbSlot -Runtime $runtime -Identity $identity
        if($slot.policy_code){throw $slot.policy_code}
        $r=New-MapItemDbN1Suspend -Runtime $runtime -Identity $identity -Slot $slot -Reason $reason -ApprovedBy $approvedBy -Hours ([int]$Arguments['Hours'])
        return [pscustomobject]@{code='N1_SUSPEND_CREATED';id=$r.id;expires_utc=$r.expires_utc;seq=$r.seq;audit_head_sha256=$r.audit_head_sha256}
      }
      'itemdb-clear-refusal' {
        $r=Clear-MapItemDbRefusal -Runtime $runtime -Identity $identity -Key ([string]$Arguments['Key']) -Reason $reason -ApprovedBy $approvedBy
        return [pscustomobject]@{code='REFUSAL_CLEARED';key=$r.key;seq=$r.seq;audit_head_sha256=$r.audit_head_sha256}
      }
      'itemdb-restore-registered' {
        $mapRunning=($null -ne (Get-RestartMapRunningMap -Runtime $runtime -ExePath $exe))
        $r=Restore-MapItemDbRegistered -Runtime $runtime -RathenaRoot $rathena -ExePath $exe -Identity $identity -Reason $reason -ApprovedBy $approvedBy -MapRunning:$mapRunning
        return [pscustomobject]@{code='RESTORE_OK';chain_sha256=$r.chain_sha256;map_running=$r.map_running;restart_needed=$r.restart_needed;replaced=@($r.replaced);seq=$r.seq;audit_head_sha256=$r.audit_head_sha256}
      }
      'itemdb-register' {
        if($Arguments['FromRunningMap'] -eq $true -and $Arguments['FromCurrentFiles'] -eq $true){throw 'REGISTER_INVALID:choose_one_source'}
        if($Arguments['FromRunningMap'] -eq $true){
          $mp=Get-RestartMapRunningMap -Runtime $runtime -ExePath $exe
          if($null -eq $mp){throw 'REGISTER_SOURCE_UNVERIFIED:map_not_running'}
          $r=Register-MapItemDbFromRunningMap -Runtime $runtime -RathenaRoot $rathena -ExePath $exe -Identity $identity -Reason $reason -ApprovedBy $approvedBy -MapProcess $mp -ExpectedChainManifest ([string]$Arguments['ExpectedChainManifest']) -Receipt $receipt
          return [pscustomobject]@{code=$r.code;origin=$r.origin;chain_sha256=$r.chain_sha256;seq=$r.seq;audit_head_sha256=$r.audit_head_sha256}
        }
        if($Arguments['FromCurrentFiles'] -eq $true){
          $errLines=$null;if($Arguments['ApproveErrLines']){$errLines=[int]$Arguments['ApproveErrLines']}
          $r=New-MapItemDbRegisterPending -Runtime $runtime -RathenaRoot $rathena -ExePath $exe -Identity $identity -Reason $reason -ApprovedBy $approvedBy -ApprovalRef ([string]$Arguments['ApprovalRef']) `
            -ApproveErrLines $errLines -AllowItemCountDrop ([string]$Arguments['AllowItemCountDrop']) -ApproveBaseline:([bool]$Arguments['ApproveBaseline']) -ClearRefusal:([bool]$Arguments['ClearRefusal']) -Receipt $receipt
          return [pscustomobject]@{code='PENDING_CREATED';id=$r.pending_id;expires_utc=$r.expires_utc;seq=$r.seq;audit_head_sha256=$r.audit_head_sha256}
        }
        throw 'REGISTER_INVALID:source_required'
      }
      'itemdb-policy-install' {
        # Installs while the launcher may still be V2: only IgnoreNew, principal and the launcher path are checked (contract Any).
        $task=Get-ScheduledTask -TaskName 'GhostIslandRO-CanonicalMap' -ErrorAction Stop
        Assert-MapTask -Task $task -LauncherPath $launcher -ExpectedContract Any
        $policy=if($Arguments['PolicyFile']){Read-ItemDbJson -Path ([string]$Arguments['PolicyFile']) -MaxBytes 65536 -StripBom}else{New-MapItemDbInitialPolicy -Receipt $receipt -ApprovedBy $approvedBy}
        $r=Install-MapItemDbPolicy -Runtime $runtime -Identity $identity -Policy $policy -Reason $reason -ApprovedBy $approvedBy -Receipt $receipt
        return [pscustomobject]@{code='POLICY_INSTALLED';policy_sha256=$r.policy_sha256;seq=$r.seq;audit_head_sha256=$r.audit_head_sha256}
      }
      'production-marker-install' {
        $r=Install-ProductionMarker -Runtime $runtime -Identity $identity -Reason $reason -ApprovedBy $approvedBy -Receipt $receipt -Repair:([bool]$Arguments['Repair']) -TaskCheck {
          $task=Get-ScheduledTask -TaskName 'GhostIslandRO-CanonicalMap' -ErrorAction Stop
          Assert-MapTask -Task $task -LauncherPath $launcher -ExpectedContract Any
          return $true
        }
        return [pscustomobject]@{code=$r.code;path=$r.path;broken=$r.broken;seq=$r.seq;audit_head_sha256=$r.audit_head_sha256}
      }
      default {throw ('ADMIN_ACTION_UNKNOWN:'+$Action)}
    }
  }
  $result|Add-Member -NotePropertyName action -NotePropertyValue $Action -Force
  $result|Add-Member -NotePropertyName identity_warnings -NotePropertyValue @($identity.warnings) -Force
  $result|Add-Member -NotePropertyName exit_code -NotePropertyValue 0 -Force
  try{
    $logs=Join-Path $runtime 'logs';[IO.Directory]::CreateDirectory($logs)|Out-Null
    $path=Join-Path $logs ('map-admin-'+$Action+'-'+[guid]::NewGuid().ToString('N')+'.json')
    [IO.File]::WriteAllText($path,($result|ConvertTo-Json -Depth 6),[Text.UTF8Encoding]::new($false))
    $result|Add-Member -NotePropertyName receipt_path -NotePropertyValue $path -Force
  }catch{$result|Add-Member -NotePropertyName receipt_error -NotePropertyValue $_.Exception.Message -Force}
  return $result
}
