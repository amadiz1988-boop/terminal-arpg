[CmdletBinding()]
param([string]$LibraryRoot,[string]$EvidencePath)
# I-41 cross-process locks and launch tickets (design 3.3, 3.9; T25 9-12, T32). Real child processes, no host/DB/rathena.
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
$children=[Collections.Generic.List[object]]::new()
$libEntry=Join-Path $LibraryRoot 'itemdb-guard.lib.ps1'
function New-Event([string]$Tag){return [Threading.EventWaitHandle]::new($false,[Threading.EventResetMode]::ManualReset,('Local\G211T_'+$Tag+'_'+[guid]::NewGuid().ToString('N')))}
function Start-Child {
  # Hidden child powershell running a script file; records it so the finally block can stop only what this test started.
  param([string]$ScriptPath,[string[]]$Arguments=@())
  $psi=[Diagnostics.ProcessStartInfo]::new('powershell.exe')
  $psi.UseShellExecute=$false;$psi.CreateNoWindow=$true;$psi.RedirectStandardOutput=$true;$psi.RedirectStandardError=$true
  $quoted=($Arguments|ForEach-Object {'"'+$_+'"'}) -join ' '
  $psi.Arguments='-NoProfile -NonInteractive -ExecutionPolicy Bypass -File "'+$ScriptPath+'" '+$quoted
  $p=[Diagnostics.Process]::Start($psi)
  # Drain asynchronously so a chatty child can never block on a full pipe.
  $null=$p.StandardOutput.ReadToEndAsync();$null=$p.StandardError.ReadToEndAsync()
  $children.Add($p)
  return $p
}
function Put([string]$Path,[string]$Text){[IO.Directory]::CreateDirectory((Split-Path -Parent $Path))|Out-Null;[IO.File]::WriteAllText($Path,$Text,[Text.UTF8Encoding]::new($false))}
function New-Fixture {
  $root=New-GuardFixtureRoot;$roots.Add($root)
  $runtime=Join-Path $root '.local\ro-stack';$rathena=Join-Path $runtime 'rathena'
  Write-GuardFixtureRathena $rathena
  Write-ItemDbJson (Join-Path $runtime 'itemdb-guard-policy.json') (Get-GuardFixturePolicy)
  [IO.Directory]::CreateDirectory((Join-Path $root 'ops\ro-stack'))|Out-Null
  return [pscustomobject]@{root=$root;runtime=$runtime;rathena=$rathena;exe=(Join-Path $rathena 'map-server.exe')}
}
try{
  . $libEntry
  $script:clock=$null
  function Get-ItemDbNowUtc {if($null -ne $script:clock){return $script:clock};return [datetimeoffset]::UtcNow}
  # ---- T25-10: lifecycle lock catch order
  Case 'T25-10 missing lock file and missing runtime directory are FREE and create nothing' {
    $f=New-Fixture
    $r=Test-MapLifecycleOwnership -Runtime $f.runtime;Require ($r.allowed -and $r.owner -ceq 'FREE') 'missing lock not free'
    Require (-not [IO.File]::Exists((Join-Path $f.runtime 'lifecycle.lock'))) 'launcher created lifecycle.lock'
    $gone=Join-Path $f.root 'no-such-runtime'
    $r2=Test-MapLifecycleOwnership -Runtime $gone;Require ($r2.owner -ceq 'FREE' -and -not [IO.Directory]::Exists($gone)) 'missing runtime dir not free or created'
  }
  Case 'T25-10 ACL-denied lock is UNREADABLE, never free' {
    $f=New-Fixture;$p=Join-Path $f.runtime 'lifecycle.lock';Put $p '{}'
    $acl=[IO.File]::GetAccessControl($p);$me=[Security.Principal.WindowsIdentity]::GetCurrent().User
    $rule=[Security.AccessControl.FileSystemAccessRule]::new($me,[Security.AccessControl.FileSystemRights]::ReadData,[Security.AccessControl.AccessControlType]::Deny)
    $acl.AddAccessRule($rule);[IO.File]::SetAccessControl($p,$acl)
    try{Expect-Code 'MAP_LAUNCH_LIFECYCLE_UNREADABLE' {Test-MapLifecycleOwnership -Runtime $f.runtime}}
    finally{$acl.RemoveAccessRule($rule)|Out-Null;[IO.File]::SetAccessControl($p,$acl)}
  }
  Case 'T25-10 handle-held lock without a ticket is BUSY:handle' {
    $f=New-Fixture;$h=[IO.File]::Open((Join-Path $f.runtime 'lifecycle.lock'),'OpenOrCreate','ReadWrite','None')
    try{Expect-Code 'MAP_LAUNCH_LIFECYCLE_BUSY:handle' {Test-MapLifecycleOwnership -Runtime $f.runtime -ProjectRoot $f.root}}finally{$h.Dispose()}
  }

  Case 'PS5.1 sibling-catch defect: a held lock/state file is never mistaken for a missing one over hundreds of repeated reads' {
    $f=New-Fixture
    $lockPath=Join-Path $f.runtime 'lifecycle.lock'
    $hold=[IO.File]::Open($lockPath,'OpenOrCreate','ReadWrite','None')
    $statePath=Join-Path $f.runtime 'itemdb-registered.json'
    $stateHold=$null
    try{
      Write-ItemDbJson $statePath ([pscustomobject]@{a=1})
      $stateHold=[IO.File]::Open($statePath,'Open','ReadWrite','None')
      $busy=0;$unreadable=0;$wrong=@()
      for($i=0;$i -lt 300;$i++){
        try{$r=Test-MapLifecycleOwnership -Runtime $f.runtime -ProjectRoot $f.root;$wrong+=('lifecycle '+$i+' returned '+$r.owner)}
        catch{if($_.Exception.Message -ceq 'MAP_LAUNCH_LIFECYCLE_BUSY:handle'){$busy++}else{$wrong+=('lifecycle '+$i+': '+$_.Exception.Message)}}
        try{$t=Read-ItemDbStateText -Path $statePath;$wrong+=('state '+$i+' read as '+$(if($null -eq $t){'absent'}else{'text'}))}
        catch{if($_.Exception.Message -like 'ITEMDB_STATE_UNREADABLE*'){$unreadable++}else{$wrong+=('state '+$i+': '+$_.Exception.Message)}}
        if($i%3 -eq 0){[void](Read-ItemDbStateText -Path (Join-Path $f.runtime 'no-such-file.json'))}
      }
      Require ($wrong.Count -eq 0 -and $busy -eq 300 -and $unreadable -eq 300) ('misclassified: busy='+$busy+' unreadable='+$unreadable+' '+($wrong|Select-Object -First 3) -join '; ')
    }finally{if($stateHold){$stateHold.Dispose()};$hold.Dispose()}
  }
  Case 'lock-free state reads and Replace-based writers never block each other (concurrent read/write race, zero failures on both sides)' {
    $f=New-Fixture
    $path=Join-Path $f.runtime 'itemdb-lastlaunch.json'
    Write-ItemDbJson $path ([pscustomobject]@{n=0;pad=('x'*2000)})
    $reader=[powershell]::Create()
    [void]$reader.AddScript({param($lib,$file,$count)
      . $lib
      $errors=0;$last=$null
      for($i=0;$i -lt $count;$i++){
        try{$t=Read-ItemDbStateText -Path $file;if($null -ne $t -and $t.Length -lt 100){$errors++}}catch{$errors++;$last=$_.Exception.Message}
      }
      [pscustomobject]@{errors=$errors;last=$last}
    }).AddArgument($libEntry).AddArgument($path).AddArgument(6000)
    $async=$reader.BeginInvoke()
    $writeFailures=0;$lastWrite=$null
    try{
      for($i=1;$i -le 400;$i++){
        try{Write-ItemDbJson $path ([pscustomobject]@{n=$i;pad=('x'*2000)})}catch{$writeFailures++;$lastWrite=$_.Exception.Message}
      }
      $result=$reader.EndInvoke($async)
    }finally{$reader.Dispose()}
    Require ($writeFailures -eq 0) ('a concurrent reader made '+$writeFailures+' writes fail: '+$lastWrite)
    Require ($result[0].errors -eq 0) ('a concurrent writer made '+$result[0].errors+' reads fail: '+$result[0].last)
  }
  # ---- tickets with a real holder process
  $holderScript=Join-Path (Get-GuardFixtureRepo) '.local\itemdb-guard-fixtures\holder-lifecycle.ps1'
  Put $holderScript @'
param([string]$Action,[string]$LockPath,[string]$Held,[string]$Release)
$h=[IO.File]::Open($LockPath,'OpenOrCreate','ReadWrite','None')
try{
  $e=[Threading.EventWaitHandle]::OpenExisting($Held);$e.Set()
  $r=[Threading.EventWaitHandle]::OpenExisting($Release);[void]$r.WaitOne(60000)
}finally{$h.Dispose()}
'@
  function Start-Holder {
    # A process whose command line contains <root>\ops\ro-stack\restart-map.ps1 and which owns lifecycle.lock exclusively.
    param($F,[string]$Action='restart')
    $script=Join-Path $F.root 'ops\ro-stack\restart-map.ps1'
    Copy-Item -LiteralPath $holderScript -Destination $script -Force
    $heldName=('Local\G211H_'+[guid]::NewGuid().ToString('N'));$relName=('Local\G211R_'+[guid]::NewGuid().ToString('N'))
    $held=[Threading.EventWaitHandle]::new($false,[Threading.EventResetMode]::ManualReset,$heldName)
    $rel=[Threading.EventWaitHandle]::new($false,[Threading.EventResetMode]::ManualReset,$relName)
    $p=Start-Child -ScriptPath $script -Arguments @('-Action',$Action,'-LockPath',(Join-Path $F.runtime 'lifecycle.lock'),'-Held',$heldName,'-Release',$relName)
    Require ($held.WaitOne(20000)) 'holder child never took the lock'
    $cim=Get-CimInstance Win32_Process -Filter ("ProcessId="+$p.Id)
    return [pscustomobject]@{process=$p;release=$rel;held=$held;pid=$p.Id;ticks=([datetime]$cim.CreationDate).ToUniversalTime().Ticks}
  }
  function Stop-Holder($h){try{$h.release.Set()|Out-Null}catch{};try{if(-not $h.process.HasExited){[void]$h.process.WaitForExit(15000)}}catch{};try{$h.release.Dispose();$h.held.Dispose()}catch{}}
  function Issue-Ticket {
    param($F,$H,[string]$Chain,[string]$Exe,[string]$Guard,[string[]]$Waived=@(),[int]$TtlSeconds=120,[long]$TicksSkew=0)
    return New-MapLaunchTicket -Runtime $F.runtime -RunId ([guid]::NewGuid().ToString('N')) -HolderPid $H.pid -HolderCreationTicks ($H.ticks+$TicksSkew) -ReceiptPath (Join-Path $F.runtime 'logs\receipt.json') -ChainSha256 $Chain -ExeSha256 $Exe -GuardConfSha256 $Guard -Waived $Waived -ExpiresUtc ([datetimeoffset]::UtcNow.AddSeconds($TtlSeconds))
  }
  function Disk-Hashes($F){
    $slot=Get-MapItemDbSlot -Runtime $F.runtime -Identity (New-GuardFixtureIdentity)
    $c=Test-MapItemDbFiles -RathenaRoot $F.rathena -Slot $slot -ExePath $F.exe
    return [pscustomobject]@{chain=$c.chain.chain_sha256;exe=$c.exe_sha256;guard=$c.guard.guard_conf_sha256}
  }
  Case 'T25-2 valid ticket from the real restart-map process is accepted once and then consumed' {
    $f=New-Fixture;$d=Disk-Hashes $f;$h=Start-Holder $f
    try{
      $t=Issue-Ticket $f $h $d.chain $d.exe $d.guard
      $own=Test-MapLifecycleOwnership -Runtime $f.runtime -ProjectRoot $f.root
      Require ($own.allowed -and $own.owner -ceq 'TICKET' -and $own.ticket.ticket_id -ceq $t.ticket_id) 'valid ticket not accepted'
      $used=Confirm-MapLaunchTicket -Runtime $f.runtime -Ticket $own.ticket -ChainSha256 $d.chain -ExeSha256 $d.exe -GuardConfSha256 $d.guard
      Require ($used.ticket_id -ceq $t.ticket_id) 'confirm returned wrong ticket'
      Require (-not [IO.File]::Exists((Join-Path $f.runtime 'map-launch-ticket.json')) -and [IO.File]::Exists((Join-Path $f.runtime ('map-launch-ticket.used-'+$t.ticket_id+'.json')))) 'ticket not renamed on use'
      Require (Test-MapLaunchTicketUsed -Runtime $f.runtime -TicketId $t.ticket_id) 'used state not visible to restart-map'
      Expect-Code 'MAP_LAUNCH_LIFECYCLE_BUSY:handle' {Test-MapLifecycleOwnership -Runtime $f.runtime -ProjectRoot $f.root}
    }finally{Stop-Holder $h}
  }
  Case 'T25-11 reused pid (audited ticket, wrong creation ticks) and expired ticket are BUSY:handle' {
    $f=New-Fixture;$d=Disk-Hashes $f;$h=Start-Holder $f
    try{
      $t=Issue-Ticket $f $h $d.chain $d.exe $d.guard -TicksSkew 10000000
      Expect-Code 'MAP_LAUNCH_LIFECYCLE_BUSY:handle' {Test-MapLifecycleOwnership -Runtime $f.runtime -ProjectRoot $f.root}
      $t2=Issue-Ticket $f $h $d.chain $d.exe $d.guard
      Require ((Test-MapLifecycleOwnership -Runtime $f.runtime -ProjectRoot $f.root).owner -ceq 'TICKET') 'control: fresh audited ticket should be accepted'
      $script:clock=[datetimeoffset]::UtcNow.AddSeconds(200)
      try{Expect-Code 'MAP_LAUNCH_LIFECYCLE_BUSY:handle' {Test-MapLifecycleOwnership -Runtime $f.runtime -ProjectRoot $f.root}}finally{$script:clock=$null}
    }finally{Stop-Holder $h}
  }
  Case 'T25-11 ticket outliving its holder: lock held by someone else is BUSY:handle' {
    $f=New-Fixture;$d=Disk-Hashes $f;$h=Start-Holder $f
    $t=Issue-Ticket $f $h $d.chain $d.exe $d.guard
    Stop-Holder $h
    Require ($h.process.WaitForExit(20000)) 'holder did not exit'
    $lock=[IO.File]::Open((Join-Path $f.runtime 'lifecycle.lock'),'OpenOrCreate','ReadWrite','None')
    try{Expect-Code 'MAP_LAUNCH_LIFECYCLE_BUSY:handle' {Test-MapLifecycleOwnership -Runtime $f.runtime -ProjectRoot $f.root}}finally{$lock.Dispose()}
  }
  Case 'T25-11 ticket handwritten while an administrative restart-map action holds the lock is refused' {
    $f=New-Fixture;$d=Disk-Hashes $f;$h=Start-Holder $f 'itemdb-register'
    try{
      # Everything the holder check can see is right (live powershell, restart-map.ps1 command line, true creation ticks); only issuance provenance is missing.
      $doc=[pscustomobject]@{ticket_id=[guid]::NewGuid().ToString('N');run_id=[guid]::NewGuid().ToString('N');holder_pid=$h.pid;holder_creation_ticks=$h.ticks;receipt_path=(Join-Path $f.runtime 'logs\r.json');chain_sha256=$d.chain;exe_sha256=$d.exe;guard_conf_sha256=$d.guard;override_id=$null;waived=@();expires_utc=[datetimeoffset]::UtcNow.AddMinutes(2).UtcDateTime.ToString('o')}
      Write-ItemDbJson (Join-Path $f.runtime 'map-launch-ticket.json') $doc
      Expect-Code 'MAP_LAUNCH_LIFECYCLE_BUSY:handle' {Test-MapLifecycleOwnership -Runtime $f.runtime -ProjectRoot $f.root}
    }finally{Stop-Holder $h}
  }
  Case 'T25-11 holder whose command line is not this project restart-map.ps1 is refused' {
    $f=New-Fixture;$d=Disk-Hashes $f
    $other=New-Fixture
    $h=Start-Holder $other
    try{
      # Same generation and a real restart-map-shaped command line, but for another project root.
      $t=New-MapLaunchTicket -Runtime $f.runtime -RunId ([guid]::NewGuid().ToString('N')) -HolderPid $h.pid -HolderCreationTicks $h.ticks -ReceiptPath (Join-Path $f.runtime 'logs\r.json') -ChainSha256 $d.chain -ExeSha256 $d.exe -GuardConfSha256 $d.guard -Waived @() -ExpiresUtc ([datetimeoffset]::UtcNow.AddMinutes(2))
      $lock=[IO.File]::Open((Join-Path $f.runtime 'lifecycle.lock'),'OpenOrCreate','ReadWrite','None')
      try{Expect-Code 'MAP_LAUNCH_LIFECYCLE_BUSY:handle' {Test-MapLifecycleOwnership -Runtime $f.runtime -ProjectRoot $f.root}}finally{$lock.Dispose()}
    }finally{Stop-Holder $h}
  }
  Case 'T25-11 holder that is not a PowerShell host is refused even with a right command line and generation' {
    $f=New-Fixture;$d=Disk-Hashes $f;$h=Start-Holder $f
    try{
      $t=Issue-Ticket $f $h $d.chain $d.exe $d.guard
      $real=Get-MapTicketHolderProcess -ProcessId $h.pid
      Require ($real.Name -ceq 'powershell.exe') 'control: real holder should be powershell.exe'
      function Get-MapTicketHolderProcess {param([int]$ProcessId);$x=Get-CimInstance Win32_Process -Filter ("ProcessId="+$ProcessId);[pscustomobject]@{Name='notepad.exe';CreationDate=$x.CreationDate;CommandLine=$x.CommandLine}}
      try{Expect-Code 'MAP_LAUNCH_LIFECYCLE_BUSY:handle' {Test-MapLifecycleOwnership -Runtime $f.runtime -ProjectRoot $f.root}}
      finally{Remove-Item Function:\Get-MapTicketHolderProcess}
      . $libEntry
      Require ((Test-MapLifecycleOwnership -Runtime $f.runtime -ProjectRoot $f.root).owner -ceq 'TICKET') 'control after restoring the real seam'
    }finally{Stop-Holder $h}
  }
  Case 'T25-3 ticket hashes must equal what the launcher computes now; mismatch never consumes the ticket' {
    foreach($which in @('chain','exe','guard')){
      $f=New-Fixture;$d=Disk-Hashes $f;$h=Start-Holder $f
      try{
        $args=@{chain=$d.chain;exe=$d.exe;guard=$d.guard};$args[$which]=('0'*64)
        $t=Issue-Ticket $f $h $args.chain $args.exe $args.guard
        $own=Test-MapLifecycleOwnership -Runtime $f.runtime -ProjectRoot $f.root
        Expect-Code 'MAP_LAUNCH_LIFECYCLE_BUSY:handle' {Confirm-MapLaunchTicket -Runtime $f.runtime -Ticket $own.ticket -ChainSha256 $d.chain -ExeSha256 $d.exe -GuardConfSha256 $d.guard}
        Require ([IO.File]::Exists((Join-Path $f.runtime 'map-launch-ticket.json')) -and -not (Test-MapLaunchTicketUsed -Runtime $f.runtime -TicketId $t.ticket_id)) ($which+' mismatch consumed the ticket')
      }finally{Stop-Holder $h}
    }
  }
  Case 'ticket creation is bounded: one unused ticket, at most the previous used one, waived list validated' {
    $f=New-Fixture;$d=Disk-Hashes $f;$h=Start-Holder $f
    try{
      $a=Issue-Ticket $f $h $d.chain $d.exe $d.guard
      $own=Test-MapLifecycleOwnership -Runtime $f.runtime -ProjectRoot $f.root
      Confirm-MapLaunchTicket -Runtime $f.runtime -Ticket $own.ticket -ChainSha256 $d.chain -ExeSha256 $d.exe -GuardConfSha256 $d.guard|Out-Null
      $b=Issue-Ticket $f $h $d.chain $d.exe $d.guard
      $own=Test-MapLifecycleOwnership -Runtime $f.runtime -ProjectRoot $f.root
      Confirm-MapLaunchTicket -Runtime $f.runtime -Ticket $own.ticket -ChainSha256 $d.chain -ExeSha256 $d.exe -GuardConfSha256 $d.guard|Out-Null
      $c=Issue-Ticket $f $h $d.chain $d.exe $d.guard
      $used=@([IO.Directory]::GetFiles($f.runtime,'map-launch-ticket.used-*.json'))
      Require ($used.Count -le 2) ('used tickets unbounded: '+$used.Count)
      Require (-not [IO.File]::Exists((Join-Path $f.runtime ('map-launch-ticket.used-'+$a.ticket_id+'.json')))) 'oldest used ticket kept'
      Expect-Code 'MAP_LAUNCH_TICKET_INVALID' {Issue-Ticket $f $h $d.chain $d.exe $d.guard -Waived @('x'*200)}
      Expect-Code 'MAP_LAUNCH_TICKET_INVALID' {Issue-Ticket $f $h $d.chain $d.exe $d.guard -TtlSeconds 100000}
    }finally{Stop-Holder $h}
  }
  Case 'ticket issuance is audited so a ticket without its audit line cannot be accepted' {
    $f=New-Fixture;$d=Disk-Hashes $f;$h=Start-Holder $f
    try{
      $t=Issue-Ticket $f $h $d.chain $d.exe $d.guard
      Require ($null -ne (Test-MapItemDbAuditLine -Runtime $f.runtime -Action 'LAUNCH_TICKET_ISSUED' -Match @{ticket_id=$t.ticket_id})) 'issuance not audited'
    }finally{Stop-Holder $h}
  }

  # ---- cross-process state writer mutex (audit reader/writer)
  $mutexScript=Join-Path (Get-GuardFixtureRepo) '.local\itemdb-guard-fixtures\child-mutex.ps1'
  Put $mutexScript @'
param([string]$Lib,[string]$Runtime,[string]$Mode,[string]$Started,[string]$Gate,[string]$Out)
. $Lib
$s=[Threading.EventWaitHandle]::OpenExisting($Started)
$g=[Threading.EventWaitHandle]::OpenExisting($Gate)
switch($Mode){
  'hold'{ $m=Enter-ItemDbStateWriter -Runtime $Runtime; [void]$s.Set(); [void]$g.WaitOne(60000); Exit-ItemDbStateWriter -Handle $m }
  'read'{ [void]$s.Set(); $w=[Diagnostics.Stopwatch]::StartNew(); $r='ok'
          try{ $c=Read-MapItemDbAuditChain -Runtime $Runtime; $r='seq='+$c.seq }catch{ $r='error='+$_.Exception.Message }
          [IO.File]::WriteAllText($Out,($w.ElapsedMilliseconds.ToString()+'|'+$r)) }
  'read-then-wait'{ try{ Read-MapItemDbAuditChain -Runtime $Runtime | Out-Null }catch{ [IO.File]::WriteAllText($Out,'threw:'+$_.Exception.Message) }
          [void]$s.Set(); [void]$g.WaitOne(60000) }
  'append'{ [void]$g.WaitOne(60000); for($i=0;$i -lt 25;$i++){ Write-MapItemDbAudit -Runtime $Runtime -Action 'CHILD' -Data @{n=$i;who=$Out} | Out-Null }; [void]$s.Set() }
}
'@
  function New-ChildEvents{return [pscustomobject]@{started=('Local\G211S_'+[guid]::NewGuid().ToString('N'));gate=('Local\G211G_'+[guid]::NewGuid().ToString('N'))}}
  function Open-Events($n){return [pscustomobject]@{started=[Threading.EventWaitHandle]::new($false,[Threading.EventResetMode]::ManualReset,$n.started);gate=[Threading.EventWaitHandle]::new($false,[Threading.EventResetMode]::ManualReset,$n.gate)}}
  function Start-MutexChild($F,[string]$Mode,$Names,[string]$Out='x'){
    return Start-Child -ScriptPath $mutexScript -Arguments @('-Lib',$libEntry,'-Runtime',$F.runtime,'-Mode',$Mode,'-Started',$Names.started,'-Gate',$Names.gate,'-Out',$Out)
  }
  function Seed-Audit($F){Write-MapItemDbAudit -Runtime $F.runtime -Action 'SEED' -Key 'k'|Out-Null}
  Case 'cross-process: audit reader waits for a writer in another process, then reads a whole chain' {
    $f=New-Fixture;Seed-Audit $f
    $out=Join-Path $f.root 'reader.txt'
    $names=New-ChildEvents;$ev=Open-Events $names
    $mine=Enter-ItemDbStateWriter -Runtime $f.runtime
    try{
      $p=Start-MutexChild $f 'read' $names $out
      Require ($ev.started.WaitOne(20000)) 'reader child did not start'
      [void][Threading.Thread]::Sleep(900)
      Require (-not [IO.File]::Exists($out)) 'reader finished while the writer mutex was held by another process'
    }finally{Exit-ItemDbStateWriter -Handle $mine}
    Require ($p.WaitForExit(20000)) 'reader child never finished after release'
    $text=[IO.File]::ReadAllText($out);$ms=[int]($text.Split('|')[0])
    Require ($text -match '\|seq=1$' -and $ms -ge 600) ('reader result/time wrong: '+$text)
    $ev.started.Dispose();$ev.gate.Dispose()
  }
  Case 'cross-process: writer in another process holding the mutex past the bound yields ITEMDB_STATE_BUSY:writer and changes nothing' {
    $f=New-Fixture;Seed-Audit $f
    $names=New-ChildEvents;$ev=Open-Events $names
    $before=[IO.File]::ReadAllText((Join-Path $f.runtime 'itemdb-audit.jsonl'))
    $p=Start-MutexChild $f 'hold' $names
    try{
      Require ($ev.started.WaitOne(20000)) 'holder child did not take the mutex'
      Expect-Code 'ITEMDB_STATE_BUSY:writer' {Write-MapItemDbAudit -Runtime $f.runtime -Action 'BLOCKED'}
      Expect-Code 'ITEMDB_STATE_BUSY:writer' {Read-MapItemDbAuditChain -Runtime $f.runtime}
    }finally{[void]$ev.gate.Set();[void]$p.WaitForExit(20000);$ev.started.Dispose();$ev.gate.Dispose()}
    Require ([IO.File]::ReadAllText((Join-Path $f.runtime 'itemdb-audit.jsonl')) -ceq $before) 'blocked writer changed the audit file'
    Write-MapItemDbAudit -Runtime $f.runtime -Action 'AFTER'|Out-Null
  }
  Case 'cross-process: a reader that throws releases the mutex while its process is still alive' {
    $f=New-Fixture;Seed-Audit $f
    [IO.File]::AppendAllText((Join-Path $f.runtime 'itemdb-audit.jsonl'),"not-json`n")
    $out=Join-Path $f.root 'threw.txt';$names=New-ChildEvents;$ev=Open-Events $names
    $p=Start-MutexChild $f 'read-then-wait' $names $out
    try{
      Require ($ev.started.WaitOne(20000)) 'child did not reach the post-exception point'
      Require ([IO.File]::ReadAllText($out) -like 'threw:AUDIT_UNREADABLE*') ('child reader did not fail closed: '+[IO.File]::ReadAllText($out))
      Require (-not $p.HasExited) 'child exited; the test would not prove release in a live process'
      $m=Enter-ItemDbStateWriter -Runtime $f.runtime;Exit-ItemDbStateWriter -Handle $m
    }finally{[void]$ev.gate.Set();[void]$p.WaitForExit(20000);$ev.started.Dispose();$ev.gate.Dispose()}
  }
  Case 'cross-process: a holder killed while owning the mutex does not deadlock the next writer' {
    $f=New-Fixture;Seed-Audit $f
    $names=New-ChildEvents;$ev=Open-Events $names
    $p=Start-MutexChild $f 'hold' $names
    # A kernel mutex is only 'abandoned' while another handle to it is open; hold a non-owning one like a waiting launcher would.
    $mutexName='Global\G211ItemDbState_'+(Get-ItemDbStateHash ([IO.Path]::GetFullPath($f.runtime).TrimEnd('\','/').ToUpperInvariant()))
    $observer=[Threading.Mutex]::new($false,$mutexName)
    try{
      Require ($ev.started.WaitOne(20000)) 'holder child did not take the mutex'
      $p.Kill();[void]$p.WaitForExit(20000)
      $a=Write-MapItemDbAudit -Runtime $f.runtime -Action 'AFTER_KILL'
      Require ($a.seq -eq 2) 'append after abandoned mutex failed'
    }finally{$observer.Dispose();$ev.started.Dispose();$ev.gate.Dispose()}
  }
  Case 'cross-process: two writer processes racing produce one contiguous authenticated chain' {
    $f=New-Fixture;Seed-Audit $f
    $n1=New-ChildEvents;$n2=New-ChildEvents;$e1=Open-Events $n1;$e2=Open-Events $n2
    $a=Start-MutexChild $f 'append' $n1 'A';$b=Start-MutexChild $f 'append' $n2 'B'
    # Both children wait on their own gate; release them together.
    [void]$e1.gate.Set();[void]$e2.gate.Set()
    Require ($a.WaitForExit(60000) -and $b.WaitForExit(60000)) 'append children timed out'
    Require ($a.ExitCode -eq 0 -and $b.ExitCode -eq 0) ('child exit '+$a.ExitCode+'/'+$b.ExitCode)
    $chain=Read-MapItemDbAuditChain -Runtime $f.runtime
    Require ($chain.seq -eq 51) ('expected 51 lines, got '+$chain.seq)
    $seq=@($chain.records|ForEach-Object {$_.value.seq});for($i=0;$i -lt $seq.Count;$i++){Require ($seq[$i] -eq $i+1) 'gap'}
    $e1.started.Dispose();$e1.gate.Dispose();$e2.started.Dispose();$e2.gate.Dispose()
  }

  # ---- cross-process guard / lifecycle lock handles
  $handleScript=Join-Path (Get-GuardFixtureRepo) '.local\itemdb-guard-fixtures\child-handle.ps1'
  Put $handleScript @'
param([string]$Lib,[string]$Runtime,[string]$Kind,[string]$Started,[string]$Gate)
. $Lib
$s=[Threading.EventWaitHandle]::OpenExisting($Started);$g=[Threading.EventWaitHandle]::OpenExisting($Gate)
switch($Kind){
  'guard-shared'{$h=Enter-ItemDbGuardShared -Runtime $Runtime}
  'guard-exclusive'{$h=Enter-ItemDbGuardExclusive -Runtime $Runtime}
  'lifecycle'{$h=Enter-MapLifecycleLock -Runtime $Runtime}
}
[void]$s.Set();[void]$g.WaitOne(60000)
$h.Dispose()
'@
  function Start-HandleChild($F,[string]$Kind,$Names){return Start-Child -ScriptPath $handleScript -Arguments @('-Lib',$libEntry,'-Runtime',$F.runtime,'-Kind',$Kind,'-Started',$Names.started,'-Gate',$Names.gate)}
  Case 'cross-process: exclusive guard writer vs shared launcher in both directions, and release on process death' {
    $f=New-Fixture
    foreach($kind in @('guard-shared','guard-exclusive')){
      $names=New-ChildEvents;$ev=Open-Events $names;$p=Start-HandleChild $f $kind $names
      try{
        Require ($ev.started.WaitOne(20000)) ($kind+' child did not hold')
        if($kind -eq 'guard-shared'){
          Expect-Code 'LIFECYCLE_BUSY:guard' {Enter-ItemDbGuardExclusive -Runtime $f.runtime}
          $second=Enter-ItemDbGuardShared -Runtime $f.runtime;Exit-ItemDbGuard -Handle $second
          # Even a writer that offers to share cannot open while a launcher holds the guard shared.
          $blocked=$false;try{$rogue=[IO.File]::Open((Join-Path $f.runtime 'itemdb-guard.lock'),'Open','ReadWrite','ReadWrite');$rogue.Dispose()}catch [IO.IOException]{$blocked=$true}
          Require $blocked 'write access was granted next to a shared launcher guard'
        }else{
          Expect-Code 'MAP_LAUNCH_LIFECYCLE_BUSY:guard' {Enter-ItemDbGuardShared -Runtime $f.runtime}
          Expect-Code 'LIFECYCLE_BUSY:guard' {Enter-ItemDbGuardExclusive -Runtime $f.runtime}
        }
        $p.Kill();[void]$p.WaitForExit(20000)
        $x=Enter-ItemDbGuardExclusive -Runtime $f.runtime;Exit-ItemDbGuard -Handle $x
      }finally{$ev.started.Dispose();$ev.gate.Dispose()}
    }
  }
  Case 'T32 R3/R4-style admin lock order: lifecycle held in another process blocks a second admin with BUSY:handle and launcher ticket path' {
    $f=New-Fixture;$names=New-ChildEvents;$ev=Open-Events $names;$p=Start-HandleChild $f 'lifecycle' $names
    try{
      Require ($ev.started.WaitOne(20000)) 'lifecycle child did not hold'
      Expect-Code 'LIFECYCLE_BUSY:handle' {Enter-MapLifecycleLock -Runtime $f.runtime}
      Expect-Code 'MAP_LAUNCH_LIFECYCLE_BUSY:handle' {Test-MapLifecycleOwnership -Runtime $f.runtime -ProjectRoot $f.root}
    }finally{[void]$ev.gate.Set();[void]$p.WaitForExit(20000);$ev.started.Dispose();$ev.gate.Dispose()}
    $again=Enter-MapLifecycleLock -Runtime $f.runtime;Exit-MapLifecycleLock -Handle $again
  }
}finally{
  foreach($c in $children){try{if(-not $c.HasExited){$c.Kill()}}catch{};try{$c.Dispose()}catch{}}
  foreach($r in $roots){try{Remove-GuardFixtureRoot $r}catch{}}
  foreach($s in @('holder-lifecycle.ps1','child-mutex.ps1','child-handle.ps1')){$p=Join-Path (Get-GuardFixtureRepo) ('.local\itemdb-guard-fixtures\'+$s);try{if([IO.File]::Exists($p)){[IO.File]::Delete($p)}}catch{}}
  $failed=@($results|Where-Object {-not $_.passed})
  $doc=[ordered]@{suite='itemdb-locks';scope='Component subset, not T1-T38 acceptance';passed=@($results|Where-Object passed).Count;failed=$failed.Count;cases=$results}
  if($EvidencePath){[IO.File]::WriteAllText($EvidencePath,($doc|ConvertTo-Json -Depth 6),[Text.UTF8Encoding]::new($false))}
  $doc|ConvertTo-Json -Depth 6
  if($failed.Count){exit 1}
}
