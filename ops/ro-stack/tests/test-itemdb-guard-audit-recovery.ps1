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
}finally{
  if([IO.Directory]::Exists($root)){[IO.Directory]::Delete($root,$true)}
}
$failed=@($results|Where-Object {-not $_.passed}).Count
$report=[ordered]@{suite='itemdb-audit-recovery';scope='Component fault injection, not T1-T38 acceptance';passed=($results.Count-$failed);failed=$failed;cases=@($results)}
$json=$report|ConvertTo-Json -Depth 8
if($EvidencePath){[IO.File]::WriteAllText($EvidencePath,$json,[Text.UTF8Encoding]::new($false))}
Write-Output $json
if($failed){exit 1}
