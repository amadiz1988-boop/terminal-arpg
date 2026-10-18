[CmdletBinding()]
param([string]$LibraryRoot,[string]$EvidencePath)
$ErrorActionPreference='Stop'
if(-not $LibraryRoot){$LibraryRoot=Split-Path -Parent $PSScriptRoot}
$results=[Collections.Generic.List[object]]::new()
function Require([bool]$Condition,[string]$Message){if(-not $Condition){throw $Message}}
function Case([string]$Name,[scriptblock]$Check){
  try{& $Check;$results.Add([pscustomobject]@{name=$Name;passed=$true;error=$null})}
  catch{$results.Add([pscustomobject]@{name=$Name;passed=$false;error=$_.Exception.Message})}
}
function Expect-Code([string]$Code,[scriptblock]$Check){
  try{& $Check|Out-Null}catch{Require ($_.Exception.Message.StartsWith($Code)) ('wrong code: '+$_.Exception.Message);return}
  throw ('missing error: '+$Code)
}
$repo=Split-Path -Parent (Split-Path -Parent (Split-Path -Parent $PSScriptRoot))
$root=Join-Path $repo ('.local\itemdb-guard-fixtures\'+[guid]::NewGuid().ToString('N'))
function Fresh { $p=Join-Path $root ([guid]::NewGuid().ToString('N'));[IO.Directory]::CreateDirectory($p)|Out-Null;return $p }
function Put([string]$Path,[string]$Text){[IO.File]::WriteAllText($Path,$Text,[Text.UTF8Encoding]::new($false))}
function Hash([string]$Text){$s=[Security.Cryptography.SHA256]::Create();try{return [BitConverter]::ToString($s.ComputeHash([Text.Encoding]::UTF8.GetBytes($Text))).Replace('-','')}finally{$s.Dispose()}}
function Policy {
  return [pscustomobject]@{protected_slot=$true;required_files=@('db/re/item_db_usable.yml','db/re/item_db_equip.yml','db/re/item_db_etc.yml');native_mode_required=2;approved_baseline=@{size=4;unique_ids=3;per_file=@{'db/re/item_db_usable.yml'=1;'db/re/item_db_equip.yml'=1;'db/re/item_db_etc.yml'=1};receipt='fixture';approved_by='fixture';utc='2026-10-18T00:00:00Z'};bootstrap_err_max=0;verdict_timeout_ms=5000;override_ttl_max_min=60;task_expect=@{triggers=@('Boot');restart_count_max=3;restart_interval='PT1M'};override_quota=@{per_key=3;window_days=7}}
}
function Identity([string]$Mode='STRICT'){return [pscustomobject]@{mode=$Mode;reason='PRODUCTION';protected=($Mode -eq 'STRICT');baseline_writable=$true;warnings=@()}}
function Pending {
  return [pscustomobject]@{pending_id=[guid]::NewGuid().ToString('N');origin='REGISTER';receipt='fixture';manifest_sha256=('a'*64);chain_sha256=('b'*64);id_set_sha256=('c'*64);files=@(@{rel='db/item_db.yml';sha256=('d'*64);static=0});reason='fixture';approved_by='fixture';approval_ref='fixture';created_utc=[datetime]::UtcNow.AddMinutes(-1).ToString('o');expires_utc=[datetime]::UtcNow.AddHours(1).ToString('o')}
}
try{
  . (Join-Path $LibraryRoot 'itemdb-guard-state.lib.ps1')
  Case 'atomic JSON creates and replaces, no pending residue' {
    $r=Fresh;$p=Join-Path $r 'state.json'
    Write-ItemDbJson -Path $p -Value @{version=1}
    Write-ItemDbJson -Path $p -Value @{version=2}
    Require ((Read-ItemDbJson -Path $p).version -eq 2) 'replacement lost'
    Require (@([IO.Directory]::GetFiles($r,'*.pending')).Count -eq 0) 'pending residue'
  }
  Case 'bounded IO rejects oversized input before parse and oversized output before replace' {
    $r=Fresh;$p=Join-Path $r 'state.json';Put $p (' '*129)
    Expect-Code 'ITEMDB_STATE_TOO_LARGE' {Read-ItemDbJson -Path $p -MaxBytes 128}
    Put $p '{"old":true}';$before=[IO.File]::ReadAllText($p)
    Expect-Code 'ITEMDB_STATE_TOO_LARGE' {Write-ItemDbJson -Path $p -Value @{blob=('x'*129)} -MaxBytes 128}
    Require ([IO.File]::ReadAllText($p) -eq $before) 'oversized write changed destination'
  }
  Case 'JSON malformed and denied read fail closed; absent returns null' {
    $r=Fresh;$p=Join-Path $r 'state.json';Require ($null -eq (Read-ItemDbJson -Path $p)) 'missing state not null'
    Put $p '{broken';Expect-Code 'ITEMDB_STATE_INVALID' {Read-ItemDbJson -Path $p}
    $h=[IO.File]::Open($p,'Open','ReadWrite','None')
    try{Expect-Code 'ITEMDB_STATE_UNREADABLE' {Read-ItemDbJson -Path $p}}finally{$h.Dispose()}
  }
  Case 'protected missing and incomplete policy are explicit refusal codes' {
    $r=Fresh;$slot=Get-MapItemDbSlot -Runtime $r -Identity (Identity)
    Require ($slot.protected -and $slot.policy_code -eq 'ITEMDB_POLICY_MISSING') 'missing policy relaxed protection'
    Put (Join-Path $r 'itemdb-guard-policy.json') '{"protected_slot":false}'
    Require ((Get-MapItemDbSlot -Runtime $r -Identity (Identity)).policy_code -eq 'ITEMDB_POLICY_INCOMPLETE') 'incomplete policy accepted'
  }
  Case 'valid policy loads; strict false cannot relax identity; slot read is read-only' {
    $r=Fresh;$p=Policy;$p.protected_slot=$false;Write-ItemDbJson (Join-Path $r 'itemdb-guard-policy.json') $p
    $slot=Get-MapItemDbSlot -Runtime $r -Identity (Identity)
    Require ($slot.protected -and -not $slot.policy_code -and $slot.policy.native_mode_required -eq 2) 'strict policy invalid'
    Require (@([IO.Directory]::GetFiles($r)).Count -eq 1) 'slot read wrote state'
  }
  foreach($mutation in @('error_budget','native_mode','negative_count','invalid_timeout','ttl','required_files','baseline_metadata','task','quota','boolean')){
    Case ('policy rejects invalid '+$mutation) {
      $r=Fresh;$p=Policy
      switch($mutation){
        'error_budget'{$p.bootstrap_err_max=1};'native_mode'{$p.native_mode_required=1};'negative_count'{$p.approved_baseline.size=-1};'invalid_timeout'{$p.verdict_timeout_ms='later'};'ttl'{$p.override_ttl_max_min=61};'required_files'{$p.required_files=@('../outside')};'baseline_metadata'{$p.approved_baseline.Remove('receipt')};'task'{$p.task_expect.restart_count_max=999};'quota'{$p.override_quota.per_key=999};'boolean'{$p.protected_slot='true'}
      }
      Write-ItemDbJson (Join-Path $r 'itemdb-guard-policy.json') $p
      Require ((Get-MapItemDbSlot -Runtime $r -Identity (Identity)).policy_code -eq 'ITEMDB_POLICY_INCOMPLETE') ('invalid '+$mutation+' accepted')
    }
  }
  foreach($bad in @('corrupt','oversize','sharing_denied')){
    Case ('ISOLATED/DEV policy '+$bad+' is protected with ITEMDB_POLICY_INCOMPLETE') {
      foreach($mode in @('ISOLATED','DEV')){
        $r=Fresh;$p=Join-Path $r 'itemdb-guard-policy.json';$h=$null
        switch($bad){'corrupt'{Put $p '{broken'};'oversize'{Put $p ('{"protected_slot":true,"pad":"'+('x'*65536)+'"}')};'sharing_denied'{Put $p '{"protected_slot":true}';$h=[IO.File]::Open($p,'Open','ReadWrite','None')}}
        try{$s=Get-MapItemDbSlot -Runtime $r -Identity (Identity $mode)}finally{if($h){$h.Dispose()}}
        Require ($s.protected -and $s.policy_code -eq 'ITEMDB_POLICY_INCOMPLETE' -and $null -eq $s.policy) ($mode+' '+$bad+' policy relaxed protection')
      }
    }
  }
  Case 'unprotected slot ignores corrupt state and creates nothing' {
    $r=Fresh;Put (Join-Path $r 'itemdb-registered.json') '{bad';Put (Join-Path $r 'itemdb-audit.jsonl') 'bad'
    $before=@([IO.Directory]::GetFiles($r)|ForEach-Object {[IO.File]::ReadAllText($_)}) -join '|'
    $s=Get-MapItemDbSlot -Runtime $r -Identity (Identity 'ISOLATED')
    Require (-not $s.protected -and $null -eq $s.registration -and $null -eq $s.pending -and $null -eq $s.policy) 'unprotected loaded guard state'
    Require ((@([IO.Directory]::GetFiles($r)|ForEach-Object {[IO.File]::ReadAllText($_)}) -join '|') -eq $before) 'ignored state changed'
    Require (@([IO.Directory]::GetFiles($r)).Count -eq 2) 'unprotected created guard file'
  }
  Case 'valid opt-in protects isolated slot' {
    $r=Fresh;Write-ItemDbJson (Join-Path $r 'itemdb-guard-policy.json') (Policy)
    $s=Get-MapItemDbSlot -Runtime $r -Identity (Identity 'ISOLATED')
    Require ($s.protected -and -not $s.policy_code) 'opt-in not protected'
  }
  Case 'audit hashes exact prior UTF8 line, seq contiguous and match verified to head' {
    $r=Fresh;$a=Write-MapItemDbAudit -Runtime $r -Action 'FIRST' -Key 'key' -Codes @('CODE') -Data @{pending_id='one'}
    $b=Write-MapItemDbAudit -Runtime $r -Action 'SECOND'
    $lines=[IO.File]::ReadAllLines((Join-Path $r 'itemdb-audit.jsonl'))
    $next=$lines[1]|ConvertFrom-Json
    Require ($a.seq -eq 1 -and $b.seq -eq 2 -and $next.prev_sha256 -eq (Hash $lines[0])) 'audit link incorrect'
    Require ($null -ne (Test-MapItemDbAuditLine -Runtime $r -Action 'FIRST' -Match @{pending_id='one'})) 'verified line missing'
    Require ($null -eq (Test-MapItemDbAuditLine -Runtime $r -Action 'FIRST' -Match @{pending_id='other'})) 'mismatched line returned'
  }
  Case 'audit reserved fields cannot be overwritten by caller data' {
    $r=Fresh;Expect-Code 'AUDIT_RESERVED_FIELD' {Write-MapItemDbAudit -Runtime $r -Action 'FIRST' -Data @{seq=9}}
    Require (-not [IO.File]::Exists((Join-Path $r 'itemdb-audit.jsonl'))) 'rejected audit changed file'
  }
  Case 'broken downstream link rejects earlier authenticated line and blocks append' {
    $r=Fresh;Write-MapItemDbAudit -Runtime $r -Action 'FIRST'|Out-Null;Write-MapItemDbAudit -Runtime $r -Action 'SECOND'|Out-Null
    $p=Join-Path $r 'itemdb-audit.jsonl';$lines=[IO.File]::ReadAllLines($p);$v=$lines[1]|ConvertFrom-Json;$v.prev_sha256='f'*64;$lines[1]=$v|ConvertTo-Json -Compress;Put $p (($lines -join "`n")+"`n")
    Expect-Code 'AUDIT_UNREADABLE' {Test-MapItemDbAuditLine -Runtime $r -Action 'FIRST'}
    $before=[IO.File]::ReadAllText($p);Expect-Code 'AUDIT_UNREADABLE' {Write-MapItemDbAudit -Runtime $r -Action 'THIRD'}
    Require ([IO.File]::ReadAllText($p) -eq $before) 'corrupt audit appended'
  }
  Case 'audit rotates at 1MB and authenticates records across rotation' {
    $r=Fresh;Write-MapItemDbAudit -Runtime $r -Action 'TARGET' -Data @{pending_id='retained'}|Out-Null
    for($i=0;$i -lt 18;$i++){Write-MapItemDbAudit -Runtime $r -Action 'FILL' -Data @{padding=('x'*60000)}|Out-Null}
    Require ([IO.File]::Exists((Join-Path $r 'itemdb-audit.1.jsonl'))) 'audit did not rotate'
    Require (([IO.FileInfo](Join-Path $r 'itemdb-audit.jsonl')).Length -le 1MB) 'active audit exceeds bound'
    $first=([IO.File]::ReadAllLines((Join-Path $r 'itemdb-audit.jsonl')))[0]|ConvertFrom-Json
    Require ($first.action -eq 'ROTATE') 'new audit lacks ROTATE link'
    Require ($null -ne (Test-MapItemDbAuditLine -Runtime $r -Action 'TARGET' -Match @{pending_id='retained'})) 'rotation lost valid provenance'
  }
  Case 'pending requires audit provenance; creation emits matching authenticated record' {
    $r=Fresh;Write-ItemDbJson (Join-Path $r 'itemdb-guard-policy.json') (Policy);$p=Pending
    Write-ItemDbJson (Join-Path $r 'itemdb-pending.json') $p
    $s=Get-MapItemDbSlot -Runtime $r -Identity (Identity)
    Require ($null -eq $s.pending -and $s.pending_code.StartsWith('ITEMDB_PENDING_UNVERIFIED')) 'handwritten pending accepted'
    New-MapItemDbPending -Runtime $r -Pending $p|Out-Null
    $s=Get-MapItemDbSlot -Runtime $r -Identity (Identity)
    Require ($s.pending.pending_id -eq $p.pending_id -and -not $s.pending_code) 'created pending not verified'
    $p.chain_sha256='f'*64;Write-ItemDbJson (Join-Path $r 'itemdb-pending.json') $p
    Require ($null -eq (Get-MapItemDbSlot -Runtime $r -Identity (Identity)).pending) 'tampered pending accepted'
  }
  Case 'pending expires, max 24h registration TTL, invalid paths and origin rejected' {
    $r=Fresh;Write-ItemDbJson (Join-Path $r 'itemdb-guard-policy.json') (Policy)
    foreach($bad in @('expired','ttl','path','origin')){
      $p=Pending
      switch($bad){'expired'{$p.expires_utc=[datetime]::UtcNow.AddMinutes(-2).ToString('o')};'ttl'{$p.expires_utc=[datetime]::UtcNow.AddHours(25).ToString('o')};'path'{$p.files[0].rel='../outside'};'origin'{$p.origin='BOOTSTRAP'}}
      Expect-Code 'ITEMDB_PENDING_INVALID' {New-MapItemDbPending -Runtime $r -Pending $p}
    }
    Require (-not [IO.File]::Exists((Join-Path $r 'itemdb-audit.jsonl'))) 'invalid pending wrote audit'
  }
  Case 'pending approval flags reject truthy strings before writing provenance' {
    $r=Fresh;$p=Pending;$p|Add-Member NoteProperty allow_item_count_drop 'false'
    Expect-Code 'ITEMDB_PENDING_INVALID' {New-MapItemDbPending -Runtime $r -Pending $p}
    Require (-not [IO.File]::Exists((Join-Path $r 'itemdb-audit.jsonl'))) 'invalid approval wrote audit'
  }
  foreach($flag in @('approve_baseline','allow_item_count_drop')){
    Case ('pending optional '+$flag+' null or non-bool is rejected before provenance') {
      foreach($v in @($null,0,1,'true')){
        $r=Fresh;$p=Pending;$p|Add-Member NoteProperty $flag $v
        Expect-Code 'ITEMDB_PENDING_INVALID' {New-MapItemDbPending -Runtime $r -Pending $p}
        Require (-not [IO.File]::Exists((Join-Path $r 'itemdb-audit.jsonl'))) ($flag+' invalid value wrote audit')
      }
    }
  }
  foreach($field in @('created_utc','expires_utc')){
    Case ('pending offsetless '+$field+' is rejected before provenance') {
      $r=Fresh;$p=Pending
      $p.$field=[datetime]::Now.AddMinutes($(if($field -eq 'created_utc'){-1}else{60})).ToString('yyyy-MM-ddTHH:mm:ss')
      Expect-Code 'ITEMDB_PENDING_INVALID' {New-MapItemDbPending -Runtime $r -Pending $p}
      Require (-not [IO.File]::Exists((Join-Path $r 'itemdb-audit.jsonl'))) 'offsetless timestamp wrote audit'
    }
  }
  Case 'pending consumption revalidates expiration and optional approval hash' {
    $r=Fresh;Write-ItemDbJson (Join-Path $r 'itemdb-guard-policy.json') (Policy)
    $p=Pending;New-MapItemDbPending -Runtime $r -Pending $p|Out-Null
    $p|Add-Member NoteProperty allow_item_count_drop $true
    Write-ItemDbJson (Join-Path $r 'itemdb-pending.json') $p
    Require ($null -eq (Get-MapItemDbSlot -Runtime $r -Identity (Identity)).pending) 'tampered approval accepted'
    $p=Pending;New-MapItemDbPending -Runtime $r -Pending $p|Out-Null
    $p.expires_utc=[datetime]::UtcNow.AddMinutes(-1).ToString('o')
    Write-ItemDbJson (Join-Path $r 'itemdb-pending.json') $p
    Require ($null -eq (Get-MapItemDbSlot -Runtime $r -Identity (Identity)).pending) 'expired pending accepted'
  }
  Case 'audit fifth retained file is dropped with linked trace and bounded retention' {
    $r=Fresh;Write-MapItemDbAudit -Runtime $r -Action 'OLDEST'|Out-Null
    for($i=0;$i -lt 95;$i++){Write-MapItemDbAudit -Runtime $r -Action 'FILL' -Data @{padding=('x'*60000)}|Out-Null}
    $files=@(Get-ChildItem -LiteralPath $r -Filter 'itemdb-audit*.jsonl')
    Require ($files.Count -eq 5) 'audit retention not active plus four'
    Require (@($files|Where-Object {$_.Length -gt 1MB}).Count -eq 0) 'audit file too large'
    Require ($null -ne (Test-MapItemDbAuditLine -Runtime $r -Action 'AUDIT_DROPPED')) 'fifth drop silent'
    Require ($null -eq (Test-MapItemDbAuditLine -Runtime $r -Action 'OLDEST')) 'discarded provenance still accepted'
  }
  Case 'shared guards coexist and exclude writer without retries; exclusive excludes shared' {
    $r=Fresh;$a=Enter-ItemDbGuardShared -Runtime $r;$b=$null;$x=$null
    try{$b=Enter-ItemDbGuardShared -Runtime $r;Expect-Code 'LIFECYCLE_BUSY:guard' {Enter-ItemDbGuardExclusive -Runtime $r}}finally{Exit-ItemDbGuard -Handle $a;Exit-ItemDbGuard -Handle $b}
    try{$x=Enter-ItemDbGuardExclusive -Runtime $r;Expect-Code 'MAP_LAUNCH_LIFECYCLE_BUSY:guard' {Enter-ItemDbGuardShared -Runtime $r}}finally{Exit-ItemDbGuard -Handle $x}
    Require ([IO.File]::Exists((Join-Path $r 'itemdb-guard.lock'))) 'guard lock deleted'
  }
  Case 'lifecycle exclusive held handle and live JSON owner both reject' {
    $r=Fresh;$h=Enter-MapLifecycleLock -Runtime $r
    try{Expect-Code 'LIFECYCLE_BUSY:handle' {Enter-MapLifecycleLock -Runtime $r}}finally{Exit-MapLifecycleLock -Handle $h}
    Put (Join-Path $r 'lifecycle.lock') ('{"mode":"STARTING","pid":'+$PID+'}')
    Expect-Code ('LIFECYCLE_BUSY:pid='+$PID) {Enter-MapLifecycleLock -Runtime $r}
    Put (Join-Path $r 'lifecycle.lock') '{"mode":"STARTING","pid":2147483647}'
    $h=Enter-MapLifecycleLock -Runtime $r;Exit-MapLifecycleLock -Handle $h
  }
  Case 'refusal list keeps latest 16 and audits evicted entries; transient L failure not recorded' {
    $r=Fresh
    for($i=0;$i -lt 17;$i++){Write-MapItemDbRefusal -Runtime $r -Key ('key'+$i) -Code 'MAP_ITEMDB_LOAD_ERRORS:1' -Receipt 'fixture'}
    $list=@(Read-ItemDbJson (Join-Path $r 'itemdb-refused.json'))
    Require ($list.Count -eq 16 -and $list[0].key -eq 'key1' -and $list[15].key -eq 'key16') 'refusal retention incorrect'
    Require ($null -ne (Test-MapItemDbAuditLine -Runtime $r -Action 'REFUSAL_DROPPED')) 'eviction silent'
    $before=[IO.File]::ReadAllText((Join-Path $r 'itemdb-refused.json'))
    Write-MapItemDbRefusal -Runtime $r -Key 'transient' -Code 'MAP_ITEMDB_VERDICT_TIMEOUT' -Receipt 'fixture'
    Require ([IO.File]::ReadAllText((Join-Path $r 'itemdb-refused.json')) -eq $before) 'transient failure recorded'
  }
  Case 'lastlaunch atomic write remains observation only' {
    $r=Fresh;Write-MapItemDbLastLaunch -Runtime $r -Value @{pid=123;chain_sha256=('a'*64);verdict='PASS'}
    Require ((Read-ItemDbJson (Join-Path $r 'itemdb-lastlaunch.json')).pid -eq 123) 'lastlaunch missing'
    Require (-not [IO.File]::Exists((Join-Path $r 'itemdb-registered.json'))) 'lastlaunch promoted registration'
  }
}finally{
  if([IO.Directory]::Exists($root)){Remove-Item -LiteralPath $root -Recurse -Force}
}
$report=[pscustomobject]@{passed=@($results|Where-Object passed).Count;failed=@($results|Where-Object {-not $_.passed}).Count;cases=@($results)}
if($EvidencePath){[IO.File]::WriteAllText($EvidencePath,($report|ConvertTo-Json -Depth 8),[Text.UTF8Encoding]::new($false))}
$report|ConvertTo-Json -Depth 8
if($report.failed){exit 1}
