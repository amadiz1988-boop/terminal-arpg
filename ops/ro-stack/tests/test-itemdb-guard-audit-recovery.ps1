[CmdletBinding()]
param([string]$LibraryRoot,[string]$EvidencePath)
# Fault injection stays inside fixture state: no runtime, scheduled task, DB or production reads.
$ErrorActionPreference='Stop'
if(-not $LibraryRoot){$LibraryRoot=Split-Path -Parent $PSScriptRoot}
$results=[Collections.Generic.List[object]]::new()
function Require([bool]$Condition,[string]$Message){if(-not $Condition){throw $Message}}
function Case([string]$Name,[scriptblock]$Check){
  try{& $Check;$results.Add([pscustomobject]@{name=$Name;passed=$true;error=$null})}
  catch{$results.Add([pscustomobject]@{name=$Name;passed=$false;error=$_.Exception.Message})}
}
function Hash([string]$Text){
  $sha=[Security.Cryptography.SHA256]::Create()
  try{return [BitConverter]::ToString($sha.ComputeHash([Text.Encoding]::UTF8.GetBytes($Text))).Replace('-','')}
  finally{$sha.Dispose()}
}
$repo=Split-Path -Parent (Split-Path -Parent (Split-Path -Parent $PSScriptRoot))
$parent=Join-Path $repo '.local\itemdb-guard-fixtures'
$root=Join-Path $parent ([guid]::NewGuid().ToString('N'))
function New-AuditFixture([int]$Retained){
  $runtime=Join-Path $root ([guid]::NewGuid().ToString('N'))
  [IO.Directory]::CreateDirectory($runtime)|Out-Null
  $seq=0L;$previous='0'*64;$oldestHash=$null
  for($file=$Retained;$file -ge 0;$file--){
    $lines=[Collections.Generic.List[string]]::new()
    for($row=0;$row -le 8;$row++){
      $action=if($seq -eq 0){'FIRST'}elseif($row -eq 0){'ROTATE'}else{'FILL'}
      $record=[ordered]@{seq=(++$seq);utc=[datetime]::UtcNow.ToString('o');action=$action;key='fixture';codes=@();prev_sha256=$previous}
      if($row){$record.padding='x'*120000}
      $line=ConvertTo-Json -InputObject $record -Compress
      $previous=Hash $line;$lines.Add($line)
    }
    $text=($lines -join "`n")+"`n"
    $name=if($file){'itemdb-audit.'+$file+'.jsonl'}else{'itemdb-audit.jsonl'}
    [IO.File]::WriteAllText((Join-Path $runtime $name),$text,[Text.UTF8Encoding]::new($false))
    if($file -eq $Retained){$oldestHash=Hash $text}
  }
  try{$chain=Read-MapItemDbAuditChain -Runtime $runtime}catch{throw ('INVALID_FAULT_FIXTURE:'+ $_.Exception.Message)}
  Require ($chain.seq -eq $seq -and $chain.sha256 -eq $previous) 'invalid fault-injection fixture'
  return [pscustomobject]@{runtime=$runtime;seq=$seq;head=$previous;oldest_hash=$oldestHash}
}
function Fail-NewActiveWrite($Fixture){
  $original=${function:Write-ItemDbStateText};$script:stateWriter=$original;$script:injected=$false
  $script:activePath=Join-Path $Fixture.runtime 'itemdb-audit.jsonl'
  try{
    function Write-ItemDbStateText {
      param($Path,$Text,$MaxBytes=1048576)
      if($Path -eq $script:activePath){$script:injected=$true;throw 'FIXTURE_ACTIVE_WRITE_FAILED'}
      & $script:stateWriter -Path $Path -Text $Text -MaxBytes $MaxBytes
    }
    $failed=$false
    try{Write-MapItemDbAudit -Runtime $Fixture.runtime -Action 'ROTATION_TRIGGER' -Data @{padding=('x'*120000)}|Out-Null}
    catch{Require ($_.Exception.Message -eq 'FIXTURE_ACTIVE_WRITE_FAILED') ('unexpected failure: '+$_.Exception.Message);$failed=$true}
    Require ($failed -and $script:injected) 'rotation fault was not reached'
  }finally{Set-Item Function:Write-ItemDbStateText -Value $original}
}
function Snapshot-AuditFiles([string]$Runtime){
  $files=@([IO.Directory]::GetFiles($Runtime)|Sort-Object)
  return (($files|ForEach-Object {([IO.Path]::GetFileName($_))+':'+(Hash ([IO.File]::ReadAllText($_)))}) -join '|')
}
function Interrupt-AuditStep($Fixture,[string]$Target,[bool]$After){
  $writer=${function:Write-ItemDbStateText};$script:cutWriter=$writer
  $script:cutPath=Join-Path $Fixture.runtime $Target;$script:cutAfter=$After;$script:cutReached=$false
  $complete=Get-Item Function:Complete-ItemDbAuditRotation -ErrorAction SilentlyContinue
  if($complete){$script:cutComplete=$complete.ScriptBlock}
  try{
    function Write-ItemDbStateText {
      param($Path,$Text,$MaxBytes=1048576)
      if($Path -eq $script:cutPath -and -not $script:cutAfter){$script:cutReached=$true;throw 'FIXTURE_ROTATION_CUT'}
      & $script:cutWriter -Path $Path -Text $Text -MaxBytes $MaxBytes
      if($Path -eq $script:cutPath -and $script:cutAfter){$script:cutReached=$true;throw 'FIXTURE_ROTATION_CUT'}
    }
    function Complete-ItemDbAuditRotation {
      param($Runtime)
      if($script:cutPath.EndsWith('commit') -and -not $script:cutAfter){$script:cutReached=$true;throw 'FIXTURE_ROTATION_CUT'}
      & $script:cutComplete -Runtime $Runtime
      if($script:cutPath.EndsWith('commit') -and $script:cutAfter){$script:cutReached=$true;throw 'FIXTURE_ROTATION_CUT'}
    }
    $failed=$false
    try{Write-MapItemDbAudit -Runtime $Fixture.runtime -Action 'ROTATION_TRIGGER' -Data @{padding=('x'*120000)}|Out-Null}
    catch{Require ($_.Exception.Message -eq 'FIXTURE_ROTATION_CUT') ('unexpected cut failure: '+$_.Exception.Message);$failed=$true}
    Require ($failed -and $script:cutReached) 'rotation cut was not reached'
  }finally{
    Set-Item Function:Write-ItemDbStateText -Value $writer
    if($complete){Set-Item Function:Complete-ItemDbAuditRotation -Value $complete.ScriptBlock}
    else{Remove-Item Function:Complete-ItemDbAuditRotation}
  }
}
function Verify-AuditCut($Fixture,[bool]$Committed){
  $before=Snapshot-AuditFiles $Fixture.runtime
  $chain=Read-MapItemDbAuditChain -Runtime $Fixture.runtime
  Require ((Snapshot-AuditFiles $Fixture.runtime) -ceq $before) 'reader modified interrupted state'
  Require (@($chain.records|Where-Object sha256 -eq $Fixture.head).Count -eq 1) 'cut lost authenticated prior anchor'
  $expected=if($Committed){$Fixture.seq+3}else{$Fixture.seq}
  Require ($chain.seq -eq $expected) 'cut did not expose exactly committed sequence'
  if($Committed){
    Require (@($chain.records|Where-Object {$_.value.action -eq 'AUDIT_DROPPED' -and $_.value.file_sha256 -eq $Fixture.oldest_hash}).Count -eq 1) 'cut lost authenticated drop'
  }
  $entry=Write-MapItemDbAudit -Runtime $Fixture.runtime -Action 'AFTER_CUT'
  $next=Read-MapItemDbAuditChain -Runtime $Fixture.runtime
  Require ($entry.seq -eq $expected+1 -and $next.seq -eq $entry.seq) 'cut recovery reset or replayed sequence'
  Require (@($next.records|Where-Object sha256 -eq $Fixture.head).Count -eq 1) 'next append lost authenticated prior anchor'
  Require (-not [IO.File]::Exists((Join-Path $Fixture.runtime 'itemdb-audit.rotation.pending'))) 'completed recovery left journal'
  $files=@([IO.Directory]::GetFiles($Fixture.runtime,'itemdb-audit*.jsonl'))
  Require ($files.Count -eq 5) 'cut recovery retention is not active plus four'
  foreach($path in $files){Require (([IO.FileInfo]$path).Length -le 1MB) 'cut recovery file exceeds 1MB'}
}
try{
  . (Join-Path $LibraryRoot 'itemdb-guard-state.lib.ps1')
  Case 'interrupted first rotation preserves a readable authenticated prior head' {
    $f=New-AuditFixture 0
    Fail-NewActiveWrite $f
    $chain=Read-MapItemDbAuditChain -Runtime $f.runtime
    Require ($chain.seq -ge $f.seq) 'interruption discarded authenticated records'
    Require (@($chain.records|Where-Object sha256 -eq $f.head).Count -eq 1) 'prior head lost after interrupted rotation'
  }
  Case 'interrupted fifth rotation never silently deletes oldest audit bytes' {
    $f=New-AuditFixture 4
    Fail-NewActiveWrite $f
    $preserved=$false;$traced=$false
    foreach($path in [IO.Directory]::GetFiles($f.runtime,'itemdb-audit*.jsonl')){
      $text=[IO.File]::ReadAllText($path)
      if((Hash $text) -eq $f.oldest_hash){$preserved=$true}
      foreach($line in $text.Split("`n")){
        if(-not $line){continue}
        $entry=ConvertFrom-Json -InputObject $line
        if($entry.action -eq 'AUDIT_DROPPED' -and $entry.file_sha256 -eq $f.oldest_hash){$traced=$true}
      }
    }
    Require ($preserved -or $traced) 'oldest audit removed before AUDIT_DROPPED was durable'
    $chain=Read-MapItemDbAuditChain -Runtime $f.runtime
    Require ($chain.seq -ge $f.seq) 'interrupted rotation lost authenticated sequence'
    if(-not $preserved){
      Require (@($chain.records|Where-Object {$_.value.action -eq 'AUDIT_DROPPED' -and $_.value.file_sha256 -eq $f.oldest_hash}).Count -eq 1) 'drop trace is not authenticated to head'
    }
  }
  Case 'unfaulted fifth rotation authenticates drop and keeps bounded retention' {
    $f=New-AuditFixture 4
    Write-MapItemDbAudit -Runtime $f.runtime -Action 'ROTATION_TRIGGER' -Data @{padding=('x'*120000)}|Out-Null
    $chain=Read-MapItemDbAuditChain -Runtime $f.runtime
    Require ($chain.seq -eq $f.seq+3) 'rotation sequence does not include ROTATE/drop/trigger'
    Require (@($chain.records|Where-Object {$_.value.action -eq 'AUDIT_DROPPED' -and $_.value.file_sha256 -eq $f.oldest_hash}).Count -eq 1) 'missing authenticated drop'
    $files=@([IO.Directory]::GetFiles($f.runtime,'itemdb-audit*.jsonl'))
    Require ($files.Count -eq 5) 'retention is not active plus four'
    foreach($path in $files){Require (([IO.FileInfo]$path).Length -le 1MB) 'audit file exceeds 1MB'}
  }
  Case 'explicit next append after interrupted rotation recovers without resetting seq' {
    $f=New-AuditFixture 0
    Fail-NewActiveWrite $f
    $entry=Write-MapItemDbAudit -Runtime $f.runtime -Action 'AFTER_INTERRUPTION'
    $chain=Read-MapItemDbAuditChain -Runtime $f.runtime
    Require ($entry.seq -gt $f.seq -and $chain.seq -eq $entry.seq) 'recovery reset or lost sequence'
    Require (@($chain.records|Where-Object sha256 -eq $f.head).Count -eq 1) 'recovery lost prior authenticated head'
    Require ($chain.records[$chain.records.Count-1].value.action -eq 'AFTER_INTERRUPTION') 'next append not authenticated'
  }
  foreach($target in @('itemdb-audit.rotation.pending','itemdb-audit.jsonl','itemdb-audit.1.jsonl','itemdb-audit.2.jsonl','itemdb-audit.3.jsonl','itemdb-audit.4.jsonl','commit')){
    foreach($after in @($false,$true)){
      Case (('rotation cut '+$(if($after){'after '}else{'before '}))+$target) {
        $f=New-AuditFixture 4
        Interrupt-AuditStep $f $target $after
        Verify-AuditCut $f ($target -ne 'itemdb-audit.rotation.pending' -or $after)
      }
    }
  }
  Case 'public audit read serializes with writer without changing files' {
    $f=New-AuditFixture 0;$before=Snapshot-AuditFiles $f.runtime
    $original=${function:Enter-ItemDbStateWriter};$script:readEnter=$original;$script:readLocks=0
    try{
      function Enter-ItemDbStateWriter {param($Runtime);$script:readLocks++;& $script:readEnter -Runtime $Runtime}
      $chain=Read-MapItemDbAuditChain -Runtime $f.runtime
      Require ($script:readLocks -eq 1 -and $chain.seq -eq $f.seq) 'public reader did not serialize snapshot with writer'
      Require ((Snapshot-AuditFiles $f.runtime) -ceq $before) 'serialized reader wrote files'
    }finally{Set-Item Function:Enter-ItemDbStateWriter -Value $original}
  }
  foreach($after in @($false,$true)){
    Case ('recovery itself interrupted '+$(if($after){'after'}else{'before'})+' retained write') {
      $f=New-AuditFixture 4
      Interrupt-AuditStep $f 'itemdb-audit.jsonl' $false
      Interrupt-AuditStep $f 'itemdb-audit.2.jsonl' $after
      Verify-AuditCut $f $true
    }
  }
  Case 'staging cleanup removes only exact unpublished audit temp names' {
    $f=New-AuditFixture 0
    $orphan=Join-Path $f.runtime ('itemdb-audit.rotation.pending.'+('a'*32)+'.pending')
    $activeOrphan=Join-Path $f.runtime ('itemdb-audit.jsonl.'+('b'*32)+'.pending')
    $other=Join-Path $f.runtime 'itemdb-audit.rotation.pending.keep.pending'
    foreach($path in @($orphan,$activeOrphan,$other)){[IO.File]::WriteAllText($path,'unpublished')}
    Write-MapItemDbAudit -Runtime $f.runtime -Action 'CLEAN_STAGING'|Out-Null
    Require (-not [IO.File]::Exists($orphan) -and -not [IO.File]::Exists($activeOrphan)) 'exact audit staging orphan not cleaned'
    Require ([IO.File]::ReadAllText($other) -ceq 'unpublished') 'unrelated staging file deleted'
  }
  foreach($kind in @('schema','head','base64','link','utf8','file_bound')){
    Case ('journal validation rejects '+$kind) {
      $f=New-AuditFixture 0
      Interrupt-AuditStep $f 'itemdb-audit.jsonl' $false
      $path=Join-Path $f.runtime 'itemdb-audit.rotation.pending'
      $j=ConvertFrom-Json ([IO.File]::ReadAllText($path))
      switch($kind){
        schema {$j.schema='unknown'}
        head {$j.head_sha256='F'*64}
        base64 {$j.files[0]='not-base64!'}
        link {$text=[Text.Encoding]::UTF8.GetString([Convert]::FromBase64String($j.files[0]));$text=$text.Replace('"prev_sha256":"','"prev_sha256":"F');$j.files[0]=[Convert]::ToBase64String([Text.Encoding]::UTF8.GetBytes($text))}
        utf8 {$j.files[0]=[Convert]::ToBase64String([byte[]]@(255,10))}
        file_bound {$j.files[0]='A'*1398108}
      }
      [IO.File]::WriteAllText($path,(ConvertTo-Json -InputObject $j -Depth 8 -Compress),[Text.UTF8Encoding]::new($false))
      $before=Snapshot-AuditFiles $f.runtime;$readFailed=$false;$writeFailed=$false
      try{Read-MapItemDbAuditChain -Runtime $f.runtime|Out-Null}catch{$readFailed=$_.Exception.Message -like 'AUDIT_UNREADABLE:*'}
      try{Write-MapItemDbAudit -Runtime $f.runtime -Action 'MUST_NOT_WRITE'|Out-Null}catch{$writeFailed=$_.Exception.Message -like 'AUDIT_UNREADABLE:*'}
      Require ($readFailed -and $writeFailed) ('invalid journal accepted: '+$kind)
      Require ((Snapshot-AuditFiles $f.runtime) -ceq $before) 'journal validation changed files'
    }
  }
  Case 'invalid journal is fail closed for reads and explicit append' {
    $f=New-AuditFixture 0
    $path=Join-Path $f.runtime 'itemdb-audit.rotation.pending'
    [IO.File]::WriteAllText($path,'not-json',[Text.UTF8Encoding]::new($false))
    $before=Snapshot-AuditFiles $f.runtime
    $readFailed=$false;$writeFailed=$false
    try{Read-MapItemDbAuditChain -Runtime $f.runtime|Out-Null}catch{$readFailed=$_.Exception.Message -like 'AUDIT_UNREADABLE:*'}
    try{Write-MapItemDbAudit -Runtime $f.runtime -Action 'MUST_NOT_WRITE'|Out-Null}catch{$writeFailed=$_.Exception.Message -like 'AUDIT_UNREADABLE:*'}
    Require ($readFailed -and $writeFailed) 'invalid journal was ignored'
    Require ((Snapshot-AuditFiles $f.runtime) -ceq $before) 'invalid journal or audit was changed'
  }
}finally{
  if([IO.Directory]::Exists($root)){[IO.Directory]::Delete($root,$true)}
}
$failed=@($results|Where-Object {-not $_.passed}).Count
$report=[ordered]@{suite='itemdb-audit-recovery';scope='Component fault injection, not T1-T38 acceptance';result=$(if($failed){'FAIL'}else{'PASS'});first_failed_layer=$(if($failed){'DEPLOYMENT'}else{$null});passed=($results.Count-$failed);failed=$failed;cases=@($results)}
$json=$report|ConvertTo-Json -Depth 8
if($EvidencePath){[IO.File]::WriteAllText($EvidencePath,$json,[Text.UTF8Encoding]::new($false))}
Write-Output $json
if($failed){exit 1}
