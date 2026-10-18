# G8L-211 I-41 launch ticket (design 2.4 map-launch-ticket.json, 3.2 start, 3.3 lifecycle check).
# restart-map issues a ticket while it holds lifecycle.lock; the launcher it triggers may start only against that ticket.
# Import defines functions only. No retries, timers or polling: a ticket is judged once, at launcher start.

function Get-MapLaunchTicketPath {param([string]$Runtime);return (Join-Path $Runtime 'map-launch-ticket.json')}

function Test-MapLaunchTicketDoc {
  param($Doc)
  try{
    foreach($n in @('ticket_id','run_id')){if((Get-ItemDbStateField $Doc $n) -notmatch '^[a-f0-9]{32}$'){return $false}}
    if(-not (Test-ItemDbStateInteger (Get-ItemDbStateField $Doc 'holder_pid') 1 2147483647)){return $false}
    if(-not (Test-ItemDbStateInteger (Get-ItemDbStateField $Doc 'holder_creation_ticks') 1)){return $false}
    if(-not (Test-ItemDbStateString (Get-ItemDbStateField $Doc 'receipt_path') 1024)){return $false}
    foreach($n in @('chain_sha256','exe_sha256','guard_conf_sha256')){if((Get-ItemDbStateField $Doc $n) -notmatch '^[A-Fa-f0-9]{64}$'){return $false}}
    $o=Get-ItemDbStateField $Doc 'override_id';if($null -ne $o -and $o -notmatch '^[a-f0-9]{32}$'){return $false}
    $w=Get-ItemDbStateField $Doc 'waived';if($w -isnot [array] -or $w.Count -gt 16){return $false}
    foreach($c in $w){if(-not (Test-ItemDbStateString $c 128)){return $false}}
    $t=[datetimeoffset]::MinValue
    return [bool](TryConvertFrom-ItemDbStateTimestamp (Get-ItemDbStateField $Doc 'expires_utc') ([ref]$t))
  }catch{return $false}
}

function Get-MapTicketHolderProcess {
  # Seam for tests: one CIM read of the process that claims to hold lifecycle.lock.
  param([int]$ProcessId)
  return Get-CimInstance Win32_Process -Filter ("ProcessId="+$ProcessId)
}

function New-MapLaunchTicket {
  # Called by restart-map while it holds lifecycle.lock. Audit line first (provenance), then the ticket file.
  param([Parameter(Mandatory=$true)][string]$Runtime,[Parameter(Mandatory=$true)][string]$RunId,[Parameter(Mandatory=$true)][int]$HolderPid,[Parameter(Mandatory=$true)][long]$HolderCreationTicks,
    [Parameter(Mandatory=$true)][string]$ReceiptPath,[Parameter(Mandatory=$true)][string]$ChainSha256,[Parameter(Mandatory=$true)][string]$ExeSha256,[Parameter(Mandatory=$true)][string]$GuardConfSha256,
    [string]$OverrideId,[string[]]$Waived=@(),[Parameter(Mandatory=$true)][datetimeoffset]$ExpiresUtc)
  $now=Get-ItemDbNowUtc
  $doc=[pscustomobject]@{ticket_id=[guid]::NewGuid().ToString('N');run_id=$RunId;holder_pid=$HolderPid;holder_creation_ticks=$HolderCreationTicks;receipt_path=$ReceiptPath
    chain_sha256=$ChainSha256;exe_sha256=$ExeSha256;guard_conf_sha256=$GuardConfSha256;override_id=$(if($OverrideId){$OverrideId}else{$null});waived=@($Waived);expires_utc=$ExpiresUtc.UtcDateTime.ToString('o')}
  if(-not (Test-MapLaunchTicketDoc $doc) -or $ExpiresUtc -le $now -or $ExpiresUtc -gt $now.AddMinutes(15)){throw 'MAP_LAUNCH_TICKET_INVALID'}
  $lock=Enter-ItemDbStateWriter -Runtime $Runtime
  try{
    # Bounded: no unused ticket survives a new issue, and only the newest used ticket is kept for restart-map to observe.
    $current=Get-MapLaunchTicketPath $Runtime
    if([IO.File]::Exists($current)){[IO.File]::Delete($current)}
    if([IO.Directory]::Exists($Runtime)){
      $used=@([IO.Directory]::GetFiles($Runtime,'map-launch-ticket.used-*.json')|ForEach-Object {[IO.FileInfo]$_}|Sort-Object LastWriteTimeUtc -Descending)
      foreach($old in @($used|Select-Object -Skip 1)){[IO.File]::Delete($old.FullName)}
    }
    Write-MapItemDbAudit -Runtime $Runtime -Action 'LAUNCH_TICKET_ISSUED' -Key $ChainSha256 -Data @{ticket_id=$doc.ticket_id;run_id=$RunId;holder_pid=$HolderPid;holder_creation_ticks=$HolderCreationTicks;chain_sha256=$ChainSha256;exe_sha256=$ExeSha256;guard_conf_sha256=$GuardConfSha256;expires_utc=$doc.expires_utc;waived_csv=(Get-ItemDbWaiveCsv $Waived);override_id=$doc.override_id}|Out-Null
    Write-ItemDbJson -Path $current -Value $doc -MaxBytes 65536
    return $doc
  }finally{Exit-ItemDbStateWriter -Handle $lock}
}

function Resolve-MapLaunchTicketOwner {
  # The lifecycle lock is held by a handle. Accept only a ticket that is unexpired, unused, issued by an audited
  # restart-map for this runtime, and whose holder is the live restart-map process of this project root.
  param([string]$Runtime,[string]$ProjectRoot)
  $busy='MAP_LAUNCH_LIFECYCLE_BUSY:handle'
  if([string]::IsNullOrWhiteSpace($ProjectRoot)){throw $busy}
  try{$doc=Read-ItemDbJson -Path (Get-MapLaunchTicketPath $Runtime) -MaxBytes 65536}catch{throw $busy}
  if($null -eq $doc -or -not (Test-MapLaunchTicketDoc $doc)){throw $busy}
  $expires=[datetimeoffset]::MinValue;[void](TryConvertFrom-ItemDbStateTimestamp $doc.expires_utc ([ref]$expires))
  if($expires -le (Get-ItemDbNowUtc)){throw $busy}
  try{
    $line=Test-MapItemDbAuditLine -Runtime $Runtime -Action 'LAUNCH_TICKET_ISSUED' -Match @{ticket_id=$doc.ticket_id;run_id=$doc.run_id;chain_sha256=$doc.chain_sha256;exe_sha256=$doc.exe_sha256;guard_conf_sha256=$doc.guard_conf_sha256;expires_utc=$doc.expires_utc;holder_pid=[long]$doc.holder_pid;holder_creation_ticks=[long]$doc.holder_creation_ticks;waived_csv=(Get-ItemDbWaiveCsv $doc.waived)}
  }catch{throw $busy}
  if($null -eq $line){throw $busy}
  $holder=$null
  try{$holder=Get-MapTicketHolderProcess -ProcessId ([int]$doc.holder_pid)}catch{throw $busy}
  if($null -eq $holder -or -not $holder.CreationDate){throw $busy}
  if(([datetime]$holder.CreationDate).ToUniversalTime().Ticks -ne [long]$doc.holder_creation_ticks){throw $busy}
  if([string]$holder.Name -notin @('powershell.exe','pwsh.exe')){throw $busy}
  $script=[IO.Path]::GetFullPath((Join-Path $ProjectRoot 'ops\ro-stack\restart-map.ps1'))
  if([string]$holder.CommandLine -notmatch ('(?i)(?:^|[\s"''])'+[regex]::Escape($script)+'(?:["'']|\s|$)')){throw $busy}
  return $doc
}

function Confirm-MapLaunchTicket {
  # After S1-S7 hashed the disk (under the shared guard): the ticket must name exactly these hashes. Consume once.
  param([Parameter(Mandatory=$true)][string]$Runtime,[Parameter(Mandatory=$true)]$Ticket,[Parameter(Mandatory=$true)][string]$ChainSha256,[Parameter(Mandatory=$true)][string]$ExeSha256,[Parameter(Mandatory=$true)][string]$GuardConfSha256)
  $busy='MAP_LAUNCH_LIFECYCLE_BUSY:handle'
  if($Ticket.chain_sha256 -cne $ChainSha256 -or $Ticket.exe_sha256 -cne $ExeSha256 -or $Ticket.guard_conf_sha256 -cne $GuardConfSha256){throw $busy}
  $lock=Enter-ItemDbStateWriter -Runtime $Runtime
  try{
    $current=Get-MapLaunchTicketPath $Runtime
    $again=$null;try{$again=Read-ItemDbJson -Path $current -MaxBytes 65536}catch{throw $busy}
    if($null -eq $again -or $again.ticket_id -cne $Ticket.ticket_id){throw $busy}
    $expires=[datetimeoffset]::MinValue;[void](TryConvertFrom-ItemDbStateTimestamp $again.expires_utc ([ref]$expires))
    if($expires -le (Get-ItemDbNowUtc)){throw $busy}
    try{[IO.File]::Move($current,(Join-Path $Runtime ('map-launch-ticket.used-'+$Ticket.ticket_id+'.json')))}catch{throw $busy}
    return $again
  }finally{Exit-ItemDbStateWriter -Handle $lock}
}

function Test-MapLaunchTicketUsed {
  param([string]$Runtime,[string]$TicketId)
  return [IO.File]::Exists((Join-Path $Runtime ('map-launch-ticket.used-'+$TicketId+'.json')))
}
