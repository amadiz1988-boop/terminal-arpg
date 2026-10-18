# G8L-211 I-41 state primitives (design v7 sections 2.4, 3.3, 3.9, 4.6).
# Import defines functions only. Mutating callers must first establish protected-slot
# identity and hold lifecycle + exclusive guard for administrative writes. Launch
# observations/refusals use the independent bounded writer mutex, not guard upgrade.

. (Join-Path $PSScriptRoot 'io-failure.lib.ps1')

function Get-ItemDbNowUtc {return [datetimeoffset]::UtcNow}

function Get-ItemDbStateField {
  param($Value,[string]$Name)
  if($null -eq $Value){return $null}
  if($Value -is [Collections.IDictionary]){return ,($Value[$Name])}
  $p=$Value.PSObject.Properties[$Name];if($null -ne $p){return ,($p.Value)}
  return $null
}

function Get-ItemDbStateNames {
  param($Value)
  if($Value -is [Collections.IDictionary]){return @($Value.Keys)}
  if($null -ne $Value){return @($Value.PSObject.Properties.Name)}
  return @()
}

function Test-ItemDbStateInteger {
  param($Value,[long]$Minimum=0,[long]$Maximum=[long]::MaxValue)
  return (($Value -is [byte] -or $Value -is [int16] -or $Value -is [int32] -or $Value -is [int64]) -and $Value -ge $Minimum -and $Value -le $Maximum)
}

function Test-ItemDbStateString {
  param($Value,[int]$MaxLength=2048)
  return ($Value -is [string] -and -not [string]::IsNullOrWhiteSpace($Value) -and $Value.Length -le $MaxLength -and $Value -notmatch '[\x00-\x1f]')
}

function TryConvertFrom-ItemDbStateTimestamp {
  param($Value,[ref]$Timestamp)
  # State timestamps require ISO8601 with an explicit zone, never local defaults.
  if($Value -isnot [string] -or $Value -cnotmatch '\A[0-9]{4}-[0-9]{2}-[0-9]{2}T[0-9]{2}:[0-9]{2}:[0-9]{2}(?:\.[0-9]{1,7})?(?:Z|[+-][0-9]{2}:[0-9]{2})\z'){return $false}
  $formats=[string[]]@("yyyy-MM-dd'T'HH:mm:ss'Z'","yyyy-MM-dd'T'HH:mm:ss.FFFFFFF'Z'","yyyy-MM-dd'T'HH:mm:sszzz","yyyy-MM-dd'T'HH:mm:ss.FFFFFFFzzz")
  return [datetimeoffset]::TryParseExact($Value,$formats,[Globalization.CultureInfo]::InvariantCulture,[Globalization.DateTimeStyles]::AssumeUniversal,$Timestamp)
}

function Test-ItemDbStateRelativePath {
  param($Value)
  # Canonical forward-slash paths only: no traversal, ADS, wildcard or rooted path.
  if(-not (Test-ItemDbStateString $Value 512)){return $false}
  if($Value -notmatch '^(db|conf)/[A-Za-z0-9_.-]+(?:/[A-Za-z0-9_.-]+)*$'){return $false}
  foreach($part in $Value.Split('/')){
    if($part -in @('.','..') -or $part.EndsWith('.') -or $part -match '^(?i:CON|PRN|AUX|NUL|COM[0-9]|LPT[0-9])(?:\.|$)'){return $false}
  }
  return $true
}

function Get-ItemDbStateHash {
  param([AllowEmptyString()][string]$Text)
  $sha=[Security.Cryptography.SHA256]::Create()
  try{return [BitConverter]::ToString($sha.ComputeHash([Text.UTF8Encoding]::new($false,$true).GetBytes($Text))).Replace('-','')}
  finally{$sha.Dispose()}
}

function Read-ItemDbStateText {
  param([string]$Path,[ValidateRange(1,16777216)][int]$MaxBytes=1048576)
  # A writer's File.Replace opens a short window in which the target cannot be opened (sharing violation). Lock-free readers retry that and
  # only that: at most 3 attempts with a 5 ms / 15 ms backoff (never a loop without a cap). A file held by someone else for longer still
  # reads as UNREADABLE, never as absent.
  for($attempt=1;;$attempt++){
    $stream=$null
    try{
      # Delete sharing lets an atomic File.Replace by a writer succeed while this reader still holds the old bytes (no lock-free reader may block a writer).
      $stream=[IO.File]::Open($Path,[IO.FileMode]::Open,[IO.FileAccess]::Read,([IO.FileShare]::ReadWrite -bor [IO.FileShare]::Delete))
      if($stream.Length -gt $MaxBytes){throw 'ITEMDB_STATE_TOO_LARGE'}
      $bytes=[byte[]]::new([int]$stream.Length);$offset=0
      while($offset -lt $bytes.Length){$n=$stream.Read($bytes,$offset,$bytes.Length-$offset);if($n -eq 0){throw 'ITEMDB_STATE_UNREADABLE:short_read'};$offset+=$n}
      try{return [Text.UTF8Encoding]::new($false,$true).GetString($bytes)}catch{throw 'ITEMDB_STATE_INVALID:utf8'}
    }catch{
      $k=Get-IoFailureKind $_
      if($k.kind -ceq 'SHARING' -and $attempt -lt 3){Start-Sleep -Milliseconds @(5,15)[$attempt-1];continue}
      if($k.kind -ceq 'NOTFOUND'){return $null}
      if($_.Exception.Message -like 'ITEMDB_STATE_*'){throw}
      throw ('ITEMDB_STATE_UNREADABLE:'+ $k.type)
    }finally{if($null -ne $stream){$stream.Dispose()}}
  }
}

function Read-ItemDbJson {
  # -StripBom is for operator-supplied files written by Windows PowerShell 5.1 (Set-Content -Encoding UTF8 adds a BOM); state files never need it.
  param([Parameter(Mandatory=$true)][string]$Path,[ValidateRange(1,16777216)][int]$MaxBytes=1048576,[switch]$StripBom)
  $text=Read-ItemDbStateText -Path $Path -MaxBytes $MaxBytes
  if($null -eq $text){return $null}
  if($StripBom){$text=$text.TrimStart([char]0xFEFF)}
  try{
    if([string]::IsNullOrWhiteSpace($text)){throw 'empty'}
    # Public reads use normal pipeline enumeration; list callers collect with @(...).
    $value=ConvertFrom-Json -InputObject $text -ErrorAction Stop
    return $value
  }catch{throw 'ITEMDB_STATE_INVALID:json'}
}

function Write-ItemDbStateText {
  param([string]$Path,[AllowEmptyString()][string]$Text,[ValidateRange(1,16777216)][int]$MaxBytes=1048576)
  $bytes=[Text.UTF8Encoding]::new($false,$true).GetBytes($Text)
  if($bytes.Length -gt $MaxBytes){throw 'ITEMDB_STATE_TOO_LARGE'}
  $full=[IO.Path]::GetFullPath($Path);$directory=[IO.Path]::GetDirectoryName($full)
  $temp=$full+'.'+[guid]::NewGuid().ToString('N')+'.pending';$stream=$null
  try{
    [void][IO.Directory]::CreateDirectory($directory)
    $stream=[IO.File]::Open($temp,[IO.FileMode]::CreateNew,[IO.FileAccess]::Write,[IO.FileShare]::None)
    $stream.Write($bytes,0,$bytes.Length);$stream.Flush($true);$stream.Dispose();$stream=$null
    if([IO.File]::Exists($full)){[IO.File]::Replace($temp,$full,[System.Management.Automation.Language.NullString]::Value)}else{[IO.File]::Move($temp,$full)}
  }catch{
    if($_.Exception.Message -like 'ITEMDB_STATE_*'){throw}
    throw ('ITEMDB_STATE_UNWRITABLE:'+ $_.Exception.GetType().Name)
  }finally{
    if($null -ne $stream){$stream.Dispose()}
    if([IO.File]::Exists($temp)){[IO.File]::Delete($temp)}
  }
}

function Write-ItemDbJson {
  param([Parameter(Mandatory=$true)][string]$Path,[Parameter(Mandatory=$true)][AllowNull()]$Value,[ValidateRange(1,16777216)][int]$MaxBytes=1048576)
  try{$text=ConvertTo-Json -InputObject $Value -Depth 64 -Compress -WarningAction Stop -ErrorAction Stop}
  catch{throw 'ITEMDB_STATE_INVALID:serialization'}
  Write-ItemDbStateText -Path $Path -Text $text -MaxBytes $MaxBytes
}

function Test-ItemDbStatePolicy {
  param($Policy)
  try{
    if((Get-ItemDbStateField $Policy 'protected_slot') -isnot [bool]){return $false}
    $required=Get-ItemDbStateField $Policy 'required_files'
    if($required -isnot [array] -or $required.Count -lt 3 -or $required.Count -gt 128){return $false}
    $seen=[Collections.Generic.HashSet[string]]::new([StringComparer]::OrdinalIgnoreCase)
    foreach($rel in $required){if(-not (Test-ItemDbStateRelativePath $rel) -or -not $rel.StartsWith('db/') -or -not $seen.Add($rel)){return $false}}
    foreach($rel in @('db/re/item_db_usable.yml','db/re/item_db_equip.yml','db/re/item_db_etc.yml')){if(-not $seen.Contains($rel)){return $false}}
    $mode=Get-ItemDbStateField $Policy 'native_mode_required'
    if(-not (Test-ItemDbStateInteger $mode 0 2) -or $mode -notin @(0,2)){return $false}
    if(-not (Test-ItemDbStateInteger (Get-ItemDbStateField $Policy 'bootstrap_err_max') 0 0)){return $false}
    if(-not (Test-ItemDbStateInteger (Get-ItemDbStateField $Policy 'verdict_timeout_ms') 1 60000)){return $false}
    if(-not (Test-ItemDbStateInteger (Get-ItemDbStateField $Policy 'override_ttl_max_min') 1 60)){return $false}
    $b=Get-ItemDbStateField $Policy 'approved_baseline'
    if(-not (Test-ItemDbStateInteger (Get-ItemDbStateField $b 'size') 1 2147483647) -or -not (Test-ItemDbStateInteger (Get-ItemDbStateField $b 'unique_ids') 0 2147483647)){return $false}
    if((Get-ItemDbStateField $b 'unique_ids') -gt (Get-ItemDbStateField $b 'size')){return $false}
    foreach($name in @('receipt','approved_by','utc')){if(-not (Test-ItemDbStateString (Get-ItemDbStateField $b $name))){return $false}}
    $date=[datetimeoffset]::MinValue;if(-not (TryConvertFrom-ItemDbStateTimestamp (Get-ItemDbStateField $b 'utc') ([ref]$date))){return $false}
    $per=Get-ItemDbStateField $b 'per_file';$names=@(Get-ItemDbStateNames $per)
    if($names.Count -eq 0 -or $names.Count -gt 1024){return $false}
    foreach($name in $names){if(-not (Test-ItemDbStateRelativePath $name) -or -not (Test-ItemDbStateInteger (Get-ItemDbStateField $per $name) 0 2147483647)){return $false}}
    foreach($rel in $required){if($names -notcontains $rel){return $false}}
    $task=Get-ItemDbStateField $Policy 'task_expect';$triggers=Get-ItemDbStateField $task 'triggers'
    if($triggers -isnot [array] -or $triggers.Count -ne 1 -or $triggers[0] -cne 'Boot'){return $false}
    if(-not (Test-ItemDbStateInteger (Get-ItemDbStateField $task 'restart_count_max') 0 3) -or (Get-ItemDbStateField $task 'restart_interval') -cne 'PT1M'){return $false}
    $q=Get-ItemDbStateField $Policy 'override_quota'
    if(-not (Test-ItemDbStateInteger (Get-ItemDbStateField $q 'per_key') 1 3) -or -not (Test-ItemDbStateInteger (Get-ItemDbStateField $q 'window_days') 7 7)){return $false}
    return $true
  }catch{return $false}
}

function Enter-ItemDbStateWriter {
  param([string]$Runtime)
  # Global namespace spans interactive and scheduled-task sessions. No spin/retry;
  # a bounded kernel wait serializes the complete read/verify/rotate/append operation.
  $name='Global\G211ItemDbState_'+(Get-ItemDbStateHash ([IO.Path]::GetFullPath($Runtime).TrimEnd('\','/').ToUpperInvariant()))
  $mutex=[Threading.Mutex]::new($false,$name);$held=$false
  try{
    try{$held=$mutex.WaitOne(3000)}catch [Threading.AbandonedMutexException]{$held=$true}
    if(-not $held){throw 'ITEMDB_STATE_BUSY:writer'}
    return $mutex
  }catch{$mutex.Dispose();throw}
}

function Exit-ItemDbStateWriter {
  param($Handle)
  if($null -ne $Handle){try{$Handle.ReleaseMutex()}finally{$Handle.Dispose()}}
}

function Get-ItemDbAuditFileName {
  param([ValidateRange(0,4)][int]$Index)
  if($Index -eq 0){return 'itemdb-audit.jsonl'}
  return ('itemdb-audit.'+$Index+'.jsonl')
}

function Read-ItemDbAuditFiles {
  param([string]$Runtime)
  $files=[object[]]::new(5)
  for($i=0;$i -le 4;$i++){$files[$i]=Read-ItemDbStateText -Path (Join-Path $Runtime (Get-ItemDbAuditFileName $i))}
  return ,$files
}

function ConvertFrom-ItemDbAuditFiles {
  param([object[]]$Files)
  $records=[Collections.Generic.List[object]]::new();$previous=$null;$lastSeq=0L;$oldestFound=$false
  try{
    if($Files.Count -ne 5){throw 'file_count'}
    # Physical files and the committed journal use exactly the same chain checks.
    for($i=4;$i -ge 0;$i--){
      $text=$Files[$i]
      if($null -ne $text -and ($text -isnot [string] -or [Text.Encoding]::UTF8.GetByteCount($text) -gt 1048576)){throw 'file_bound'}
      if($null -eq $text){if($oldestFound){throw 'gap'};continue}
      $oldestFound=$true
      if($text.Length -eq 0 -or -not $text.EndsWith("`n")){throw 'incomplete_line'}
      $lines=$text.Split([char]10)
      for($j=0;$j -lt $lines.Length-1;$j++){
        $line=$lines[$j];if($line.EndsWith("`r")){$line=$line.Substring(0,$line.Length-1)}
        if($line.Length -eq 0 -or [Text.Encoding]::UTF8.GetByteCount($line) -gt 131072){throw 'line_bound'}
        $v=ConvertFrom-Json -InputObject $line -ErrorAction Stop
        if(-not (Test-ItemDbStateInteger $v.seq 1 ([long]::MaxValue-1)) -or -not (Test-ItemDbStateString $v.action 128) -or $v.prev_sha256 -notmatch '^[a-fA-F0-9]{64}$'){throw 'record_schema'}
        $utc=[datetimeoffset]::MinValue;if(-not (TryConvertFrom-ItemDbStateTimestamp $v.utc ([ref]$utc))){throw 'record_utc'}
        if($null -ne $previous){if($v.seq -ne $lastSeq+1 -or $v.prev_sha256 -ine $previous){throw 'broken_link'}}
        elseif($v.seq -eq 1){if($v.prev_sha256 -ne ('0'*64)){throw 'genesis'}}
        elseif($v.action -cne 'ROTATE'){throw 'retained_start'}
        if($j -eq 0 -and $null -ne $previous -and $v.action -cne 'ROTATE'){throw 'rotation_header'}
        $previous=Get-ItemDbStateHash $line;$lastSeq=[long]$v.seq
        $records.Add([pscustomobject]@{value=$v;line=$line;sha256=$previous})
      }
    }
    return [pscustomobject]@{records=$records;seq=$lastSeq;sha256=$(if($null -eq $previous){'0'*64}else{$previous})}
  }catch{throw ('AUDIT_UNREADABLE:'+ $_.Exception.Message)}
}

function Read-ItemDbAuditRotation {
  param([string]$Runtime)
  try{
    $text=Read-ItemDbStateText -Path (Join-Path $Runtime 'itemdb-audit.rotation.pending') -MaxBytes 8388608
    if($null -eq $text){return $null}
    $journal=ConvertFrom-Json -InputObject $text -ErrorAction Stop
    if($journal.schema -cne 'itemdb-audit-rotation-v1' -or $journal.files -isnot [array] -or $journal.files.Count -ne 5){throw 'schema'}
    if(-not (Test-ItemDbStateInteger $journal.seq 1 ([long]::MaxValue-1)) -or $journal.head_sha256 -notmatch '^[A-Fa-f0-9]{64}$'){throw 'head_schema'}
    $files=[object[]]::new(5)
    for($i=0;$i -le 4;$i++){
      $encoded=$journal.files[$i]
      if($null -eq $encoded){continue}
      if($encoded -isnot [string] -or $encoded.Length -gt 1398104){throw 'file_bound'}
      $bytes=[Convert]::FromBase64String($encoded)
      if($bytes.Length -gt 1048576){throw 'file_bound'}
      $files[$i]=[Text.UTF8Encoding]::new($false,$true).GetString($bytes)
    }
    $chain=ConvertFrom-ItemDbAuditFiles -Files $files
    if($chain.seq -ne $journal.seq -or $chain.sha256 -ine $journal.head_sha256){throw 'head_mismatch'}
    return [pscustomobject]@{files=$files;chain=$chain}
  }catch{throw ('AUDIT_UNREADABLE:journal:'+ $_.Exception.Message)}
}

function Read-MapItemDbAuditChain {
  param([string]$Runtime)
  # Serialize the snapshot with writers, but never repair in a read path.
  # Atomic journal publication commits the view; only explicit writers materialize it.
  $lock=Enter-ItemDbStateWriter -Runtime $Runtime
  try{
    $rotation=Read-ItemDbAuditRotation -Runtime $Runtime
    if($null -ne $rotation){return $rotation.chain}
    return ConvertFrom-ItemDbAuditFiles -Files (Read-ItemDbAuditFiles -Runtime $Runtime)
  }finally{Exit-ItemDbStateWriter -Handle $lock}
}

function Complete-ItemDbAuditRotation {
  param([string]$Runtime)
  [IO.File]::Delete((Join-Path $Runtime 'itemdb-audit.rotation.pending'))
}

function Restore-ItemDbAuditRotation {
  param([string]$Runtime,$Rotation)
  # Active (with the durable drop trace) always precedes replacement of retained .4.
  for($i=0;$i -le 4;$i++){
    $path=Join-Path $Runtime (Get-ItemDbAuditFileName $i)
    if($null -ne $Rotation.files[$i]){Write-ItemDbStateText -Path $path -Text $Rotation.files[$i]}
    elseif([IO.File]::Exists($path)){[IO.File]::Delete($path)}
  }
  Complete-ItemDbAuditRotation -Runtime $Runtime
}

function Remove-ItemDbAuditStaging {
  param([string]$Runtime)
  # A killed atomic writer can leave one unpublished temp. Only exact audit temp
  # names are removed, under the mutex, before producing another; never the journal.
  if(-not [IO.Directory]::Exists($Runtime)){return}
  foreach($path in [IO.Directory]::EnumerateFiles($Runtime,'itemdb-audit.*.pending')){
    if([IO.Path]::GetFileName($path) -cmatch '^itemdb-audit(?:\.[1-4])?\.jsonl\.[a-f0-9]{32}\.pending$|^itemdb-audit\.rotation\.pending\.[a-f0-9]{32}\.pending$'){[IO.File]::Delete($path)}
  }
}

function New-ItemDbAuditRecord {
  param([long]$Seq,[string]$Previous,[string]$Action,[string]$Key,[string[]]$Codes=@(),$Data)
  $v=[ordered]@{seq=$Seq;utc=(Get-ItemDbNowUtc).UtcDateTime.ToString('o');action=$Action;key=$Key;codes=@($Codes);prev_sha256=$Previous}
  foreach($name in @(Get-ItemDbStateNames $Data)){$v[$name]=Get-ItemDbStateField $Data $name}
  try{$line=ConvertTo-Json -InputObject $v -Depth 64 -Compress -WarningAction Stop -ErrorAction Stop}catch{throw 'AUDIT_INVALID:serialization'}
  if([Text.Encoding]::UTF8.GetByteCount($line) -gt 131072){throw 'AUDIT_TOO_LARGE'}
  return [pscustomobject]@{value=[pscustomobject]$v;line=$line;sha256=(Get-ItemDbStateHash $line)}
}

function Write-MapItemDbAudit {
  param([Parameter(Mandatory=$true)][string]$Runtime,[Parameter(Mandatory=$true)][string]$Action,[string]$Key,[string[]]$Codes=@(),$Data)
  foreach($name in @(Get-ItemDbStateNames $Data)){if($name -in @('seq','utc','action','key','codes','prev_sha256','audit_head_sha256')){throw ('AUDIT_RESERVED_FIELD:'+ $name)}}
  if(-not (Test-ItemDbStateString $Action 128) -or $Key.Length -gt 2048 -or $Codes.Count -gt 128){throw 'AUDIT_INVALID:metadata'}
  foreach($code in $Codes){if(-not (Test-ItemDbStateString $code 2048)){throw 'AUDIT_INVALID:code'}}
  $lock=Enter-ItemDbStateWriter -Runtime $Runtime
  try{
    $rotation=Read-ItemDbAuditRotation -Runtime $Runtime
    if($null -ne $rotation){Restore-ItemDbAuditRotation -Runtime $Runtime -Rotation $rotation}
    Remove-ItemDbAuditStaging -Runtime $Runtime
    $chain=Read-MapItemDbAuditChain -Runtime $Runtime
    $record=New-ItemDbAuditRecord -Seq ($chain.seq+1) -Previous $chain.sha256 -Action $Action -Key $Key -Codes $Codes -Data $Data
    $path=Join-Path $Runtime 'itemdb-audit.jsonl';$text=Read-ItemDbStateText -Path $path -MaxBytes 1048576
    if($null -eq $text){$text=''}
    if([Text.Encoding]::UTF8.GetByteCount($text)+[Text.Encoding]::UTF8.GetByteCount($record.line)+1 -gt 1048576){
      $seq=$chain.seq;$prev=$chain.sha256
      $rotate=New-ItemDbAuditRecord -Seq (++$seq) -Previous $prev -Action 'ROTATE' -Data @{previous_head_sha256=$prev}
      $newText=$rotate.line+"`n";$prev=$rotate.sha256
      $oldest=Join-Path $Runtime 'itemdb-audit.4.jsonl'
      $dropped=$null
      if([IO.File]::Exists($oldest)){
        $oldText=Read-ItemDbStateText -Path $oldest -MaxBytes 1048576
        $dropped=New-ItemDbAuditRecord -Seq (++$seq) -Previous $prev -Action 'AUDIT_DROPPED' -Data @{file='itemdb-audit.4.jsonl';bytes=[Text.Encoding]::UTF8.GetByteCount($oldText);file_sha256=(Get-ItemDbStateHash $oldText)}
        $newText+=$dropped.line+"`n";$prev=$dropped.sha256
      }
      $record=New-ItemDbAuditRecord -Seq (++$seq) -Previous $prev -Action $Action -Key $Key -Codes $Codes -Data $Data
      $newText+=$record.line+"`n"
      # Validate/serialize every new line before touching existing rotations.
      if([Text.Encoding]::UTF8.GetByteCount($newText) -gt 1048576){throw 'AUDIT_TOO_LARGE'}
      $oldFiles=Read-ItemDbAuditFiles -Runtime $Runtime
      $files=[object[]]::new(5);$files[0]=$newText
      for($i=1;$i -le 4;$i++){$files[$i]=$oldFiles[$i-1]}
      $nextChain=ConvertFrom-ItemDbAuditFiles -Files $files
      $encoded=[object[]]::new(5)
      for($i=0;$i -le 4;$i++){if($null -ne $files[$i]){$encoded[$i]=[Convert]::ToBase64String([Text.UTF8Encoding]::new($false,$true).GetBytes($files[$i]))}}
      $journal=[ordered]@{schema='itemdb-audit-rotation-v1';seq=$nextChain.seq;head_sha256=$nextChain.sha256;files=$encoded}
      # Single commit point, <=8MB encoded / <=5MB decoded. No old bytes are
      # overwritten until ROTATE + AUDIT_DROPPED + the triggering row are durable.
      Write-ItemDbJson -Path (Join-Path $Runtime 'itemdb-audit.rotation.pending') -Value $journal -MaxBytes 8388608
      Restore-ItemDbAuditRotation -Runtime $Runtime -Rotation ([pscustomobject]@{files=$files})
    }else{Write-ItemDbStateText -Path $path -Text ($text+$record.line+"`n")}
    $result=$record.value
    $result|Add-Member -NotePropertyName audit_head_sha256 -NotePropertyValue $record.sha256
    return $result
  }finally{Exit-ItemDbStateWriter -Handle $lock}
}

function Test-MapItemDbAuditLine {
  param([Parameter(Mandatory=$true)][string]$Runtime,[string]$Action,[hashtable]$Match=@{})
  $lock=Enter-ItemDbStateWriter -Runtime $Runtime
  try{
    $chain=Read-MapItemDbAuditChain -Runtime $Runtime;$found=$null
    foreach($entry in $chain.records){
      $v=$entry.value;if($Action -and $v.action -cne $Action){continue};$matches=$true
      foreach($name in $Match.Keys){if((Get-ItemDbStateField $v $name) -cne $Match[$name]){$matches=$false;break}}
      if($matches){$found=$v}
    }
    return $found
  }finally{Exit-ItemDbStateWriter -Handle $lock}
}

function ConvertTo-ItemDbCanonicalValue {
  param($Value,[int]$Depth=0)
  if($Depth -gt 48){throw 'ITEMDB_PENDING_INVALID:depth'}
  if($null -eq $Value){return $null}
  if($Value -is [Collections.IDictionary] -or $Value -is [pscustomobject]){
    $names=[string[]]@(Get-ItemDbStateNames $Value);[Array]::Sort($names,[StringComparer]::Ordinal)
    $ordered=[ordered]@{};foreach($name in $names){$ordered[$name]=ConvertTo-ItemDbCanonicalValue (Get-ItemDbStateField $Value $name) ($Depth+1)}
    return ,$ordered
  }
  if($Value -is [array]){$items=@(foreach($item in $Value){ConvertTo-ItemDbCanonicalValue $item ($Depth+1)});return ,$items}
  if($Value -is [string] -or $Value -is [bool] -or $Value -is [ValueType]){return $Value}
  throw 'ITEMDB_PENDING_INVALID:type'
}

function Get-ItemDbPendingHash {
  param($Pending)
  $canonical=ConvertTo-ItemDbCanonicalValue $Pending
  return Get-ItemDbStateHash (ConvertTo-Json -InputObject $canonical -Depth 64 -Compress -WarningAction Stop)
}

function Assert-ItemDbPending {
  param($Pending)
  try{
    foreach($name in @('pending_id','receipt','reason','approved_by','approval_ref','created_utc','expires_utc')){if(-not (Test-ItemDbStateString (Get-ItemDbStateField $Pending $name))){throw $name}}
    if((Get-ItemDbStateField $Pending 'pending_id') -notmatch '^[A-Za-z0-9_-]{1,128}$'){throw 'pending_id'}
    if((Get-ItemDbStateField $Pending 'origin') -cnotin @('DEPLOY','REGISTER')){throw 'origin'}
    foreach($name in @('manifest_sha256','chain_sha256','id_set_sha256')){if((Get-ItemDbStateField $Pending $name) -notmatch '^[a-fA-F0-9]{64}$'){throw $name}}
    $created=[datetimeoffset]::MinValue;$expires=[datetimeoffset]::MinValue
    if(-not (TryConvertFrom-ItemDbStateTimestamp (Get-ItemDbStateField $Pending 'created_utc') ([ref]$created)) -or -not (TryConvertFrom-ItemDbStateTimestamp (Get-ItemDbStateField $Pending 'expires_utc') ([ref]$expires))){throw 'timestamp'}
    $now=[datetimeoffset]::UtcNow
    if($created -gt $now -or $expires -le $now -or $expires -le $created -or ($expires-$created).TotalHours -gt 24){throw 'ttl'}
    $files=Get-ItemDbStateField $Pending 'files'
    if($files -isnot [array] -or $files.Count -eq 0 -or $files.Count -gt 1024){throw 'files'}
    $seen=[Collections.Generic.HashSet[string]]::new([StringComparer]::OrdinalIgnoreCase)
    foreach($f in $files){
      $rel=Get-ItemDbStateField $f 'rel'
      if(-not (Test-ItemDbStateRelativePath $rel) -or -not $rel.StartsWith('db/') -or -not $seen.Add($rel)){throw 'path'}
      if((Get-ItemDbStateField $f 'sha256') -notmatch '^[a-fA-F0-9]{64}$' -or -not (Test-ItemDbStateInteger (Get-ItemDbStateField $f 'static') 0 2147483647)){throw 'file_hash_count'}
    }
    $names=@(Get-ItemDbStateNames $Pending)
    foreach($name in @('approve_baseline','allow_item_count_drop')){if($names -contains $name -and (Get-ItemDbStateField $Pending $name) -isnot [bool]){throw $name}}
    if($names -contains 'approve_err_lines' -and -not (Test-ItemDbStateInteger (Get-ItemDbStateField $Pending 'approve_err_lines') 0 2147483647)){throw 'approve_err_lines'}
    # Includes every optional approval, path, timestamp and hash, not just chain/id.
    $payload=ConvertTo-Json -InputObject $Pending -Depth 64 -Compress -WarningAction Stop
    if([Text.Encoding]::UTF8.GetByteCount($payload) -gt 1048576){throw 'size'}
  }catch{throw ('ITEMDB_PENDING_INVALID:'+ $_.Exception.Message)}
}

function New-MapItemDbPending {
  param([Parameter(Mandatory=$true)][string]$Runtime,[Parameter(Mandatory=$true)]$Pending)
  Assert-ItemDbPending $Pending
  $hash=Get-ItemDbPendingHash $Pending
  $lock=Enter-ItemDbStateWriter -Runtime $Runtime
  try{
    # Write provenance first: interrupted creation can leave an unused audit record,
    # never a pending authorized without provenance. Caller holds administrative locks.
    $data=@{pending_id=$Pending.pending_id;chain_sha256=$Pending.chain_sha256;manifest_sha256=$Pending.manifest_sha256;expires_utc=$Pending.expires_utc;created_utc=$Pending.created_utc;payload_sha256=$hash;receipt=$Pending.receipt;reason=$Pending.reason;approved_by=$Pending.approved_by}
    $audit=Write-MapItemDbAudit -Runtime $Runtime -Action ($Pending.origin+'_PENDING_CREATED') -Data $data
    Write-ItemDbJson -Path (Join-Path $Runtime 'itemdb-pending.json') -Value $Pending
    return $audit
  }finally{Exit-ItemDbStateWriter -Handle $lock}
}

function Assert-ItemDbRegistration {
  param($Registration,$Policy)
  if($Registration -isnot [pscustomobject] -and $Registration -isnot [Collections.IDictionary]){throw 'ITEMDB_NOT_REGISTERED:invalid_record'}
  foreach($name in @('exe_sha256','chain_sha256','guard_conf_sha256','id_set_sha256')){
    if((Get-ItemDbStateField $Registration $name) -notmatch '^[a-fA-F0-9]{64}$'){throw ('ITEMDB_NOT_REGISTERED:'+ $name)}
  }
  foreach($name in @('expected_size','native_size','itemdb_err_lines')){
    if(-not (Test-ItemDbStateInteger (Get-ItemDbStateField $Registration $name) 0 2147483647)){throw ('ITEMDB_NOT_REGISTERED:'+ $name)}
  }
  $files=Get-ItemDbStateField $Registration 'files'
  if($files -isnot [array] -or $files.Count -eq 0 -or $files.Count -gt 1024){throw 'ITEMDB_NOT_REGISTERED:files'}
  $seen=[Collections.Generic.HashSet[string]]::new([StringComparer]::OrdinalIgnoreCase)
  foreach($f in $files){
    $rel=Get-ItemDbStateField $f 'rel'
    if(-not (Test-ItemDbStateRelativePath $rel) -or -not $rel.StartsWith('db/') -or -not $seen.Add($rel) -or (Get-ItemDbStateField $f 'sha256') -notmatch '^[a-fA-F0-9]{64}$'){throw 'ITEMDB_NOT_REGISTERED:file'}
    if(-not (Test-ItemDbStateInteger (Get-ItemDbStateField $f 'static') 0 2147483647)){throw 'ITEMDB_NOT_REGISTERED:static'}
  }
  $baselinePolicy=@{};foreach($name in @(Get-ItemDbStateNames $Policy)){$baselinePolicy[$name]=Get-ItemDbStateField $Policy $name}
  $baselinePolicy.approved_baseline=Get-ItemDbStateField $Registration 'approved_baseline'
  if(-not (Test-ItemDbStatePolicy $baselinePolicy)){throw 'ITEMDB_NOT_REGISTERED:baseline'}
}

function Get-MapItemDbSlot {
  param([Parameter(Mandatory=$true)][string]$Runtime,[Parameter(Mandatory=$true)]$Identity)
  # Invalid/missing identity is never a relaxation to an unprotected slot.
  $strict=((Get-ItemDbStateField $Identity 'mode') -cnotin @('ISOLATED','DEV')) -or ((Get-ItemDbStateField $Identity 'protected') -eq $true)
  $slot=[pscustomobject]@{protected=$strict;identity=$Identity;policy=$null;registration=$null;pending=$null;policy_code=$null;pending_code=$null;warnings=@()}
  try{$policy=Read-ItemDbJson -Path (Join-Path $Runtime 'itemdb-guard-policy.json') -MaxBytes 65536}
  catch{$slot.protected=$true;$slot.policy_code='ITEMDB_POLICY_INCOMPLETE';return $slot}
  if(-not $strict -and (Get-ItemDbStateField $policy 'protected_slot') -ne $true){return $slot}
  $slot.protected=$true
  if($null -eq $policy){$slot.policy_code='ITEMDB_POLICY_MISSING';return $slot}
  if(-not (Test-ItemDbStatePolicy $policy)){$slot.policy_code='ITEMDB_POLICY_INCOMPLETE';return $slot}
  $slot.policy=$policy
  if($strict -and -not $policy.protected_slot){$slot.warnings+= 'POLICY_FIELD_IGNORED'}
  try{
    $slot.registration=Read-ItemDbJson -Path (Join-Path $Runtime 'itemdb-registered.json')
    if($null -ne $slot.registration){Assert-ItemDbRegistration -Registration $slot.registration -Policy $policy}
  }catch{throw ('ITEMDB_NOT_REGISTERED:'+ $_.Exception.Message)}
  try{
    $pending=Read-ItemDbJson -Path (Join-Path $Runtime 'itemdb-pending.json')
    if($null -ne $pending){
      Assert-ItemDbPending $pending
      $match=@{pending_id=$pending.pending_id;chain_sha256=$pending.chain_sha256;manifest_sha256=$pending.manifest_sha256;created_utc=$pending.created_utc;expires_utc=$pending.expires_utc;payload_sha256=(Get-ItemDbPendingHash $pending)}
      if($null -eq (Test-MapItemDbAuditLine -Runtime $Runtime -Action ($pending.origin+'_PENDING_CREATED') -Match $match)){throw 'provenance'}
      $slot.pending=$pending
    }
  }catch{$slot.pending=$null;$slot.pending_code='ITEMDB_PENDING_UNVERIFIED:'+ $_.Exception.Message}
  return $slot
}

function Enter-ItemDbGuardShared {
  param([Parameter(Mandatory=$true)][string]$Runtime)
  try{return [IO.File]::Open((Join-Path $Runtime 'itemdb-guard.lock'),[IO.FileMode]::OpenOrCreate,[IO.FileAccess]::Read,[IO.FileShare]::Read)}
  catch{throw 'MAP_LAUNCH_LIFECYCLE_BUSY:guard'}
}

function Enter-ItemDbGuardExclusive {
  param([Parameter(Mandatory=$true)][string]$Runtime)
  try{return [IO.File]::Open((Join-Path $Runtime 'itemdb-guard.lock'),[IO.FileMode]::OpenOrCreate,[IO.FileAccess]::ReadWrite,[IO.FileShare]::None)}
  catch{throw 'LIFECYCLE_BUSY:guard'}
}

function Exit-ItemDbGuard {param($Handle);if($null -ne $Handle){$Handle.Dispose()}}

function Enter-MapLifecycleLock {
  param([Parameter(Mandatory=$true)][string]$Runtime)
  $handle=$null
  try{$handle=[IO.File]::Open((Join-Path $Runtime 'lifecycle.lock'),[IO.FileMode]::OpenOrCreate,[IO.FileAccess]::ReadWrite,[IO.FileShare]::None)}
  catch{
    if((Get-IoFailureKind $_).kind -cin @('NOTFOUND','IO','SHARING')){throw 'LIFECYCLE_BUSY:handle'}
    throw 'LIFECYCLE_UNREADABLE:handle'
  }
  try{
    if($handle.Length -gt 65536){throw 'LIFECYCLE_UNREADABLE:oversized'}
    $reader=[IO.StreamReader]::new($handle,[Text.UTF8Encoding]::new($false,$true),$false,1024,$true)
    try{$text=$reader.ReadToEnd()}finally{$reader.Dispose()}
    $owner=$null;try{$owner=ConvertFrom-Json -InputObject $text -ErrorAction Stop}catch{}
    $ownerPid=Get-ItemDbStateField $owner 'pid'
    if(Test-ItemDbStateInteger $ownerPid 1 2147483647){
      $process=$null
      # One plain catch (sibling typed catches mis-match on Windows PowerShell 5.1, see io-failure.lib.ps1): ArgumentException = no such process.
      try{$process=[Diagnostics.Process]::GetProcessById([int]$ownerPid)}
      catch{
        $x=$_.Exception;while($x -is [Management.Automation.RuntimeException] -and $null -ne $x.InnerException){$x=$x.InnerException}
        if($x -isnot [ArgumentException]){throw ('LIFECYCLE_UNREADABLE:pid='+$ownerPid)}
      }
      if($null -ne $process){try{throw ('LIFECYCLE_BUSY:pid='+$ownerPid)}finally{$process.Dispose()}}
    }
    $handle.Position=0;return $handle
  }catch{$handle.Dispose();throw}
}

function Exit-MapLifecycleLock {param($Handle);if($null -ne $Handle){$Handle.Dispose()}}

function Test-ItemDbRefusalCode {
  param([string]$Code)
  return ($Code -match '^(?:MAP_ITEMDB_(?:LINES_MISSING|COUNT_MISMATCH|SIZE_MISMATCH|CLEAR_SEEN|LOAD_ERRORS|NATIVE_GUARD_OFF|HARD_ERROR|HEALTH_FAIL)|ITEMDB_(?:HEALTH_FAIL|DEGRADED))(?:[:=]|$)')
}

function Read-ItemDbRefusalList {
  param([string]$Runtime)
  $text=Read-ItemDbStateText -Path (Join-Path $Runtime 'itemdb-refused.json') -MaxBytes 65536
  if($null -eq $text){return}
  try{
    if(-not $text.TrimStart().StartsWith('[')){throw 'not_array'}
    $parsed=ConvertFrom-Json -InputObject $text -ErrorAction Stop
    $list=@();if($null -ne $parsed){$list=@($parsed)}
    if($list.Count -gt 16){throw 'bound'}
    foreach($v in $list){
      if(-not (Test-ItemDbStateString (Get-ItemDbStateField $v 'key')) -or -not (Test-ItemDbRefusalCode (Get-ItemDbStateField $v 'code'))){throw 'entry'}
      $utc=[datetimeoffset]::MinValue
      if(-not (TryConvertFrom-ItemDbStateTimestamp (Get-ItemDbStateField $v 'utc') ([ref]$utc))){throw 'utc'}
    }
    return $list
  }catch{throw ('ITEMDB_STATE_INVALID:refusals:'+ $_.Exception.Message)}
}

function Write-MapItemDbRefusal {
  param([Parameter(Mandatory=$true)][string]$Runtime,[Parameter(Mandatory=$true)][string]$Key,[Parameter(Mandatory=$true)][string]$Code,[string]$Receipt)
  if(-not (Test-ItemDbRefusalCode $Code)){return}
  if(-not (Test-ItemDbStateString $Key) -or -not (Test-ItemDbStateString $Code)){throw 'ITEMDB_STATE_INVALID:refusal'}
  $lock=Enter-ItemDbStateWriter -Runtime $Runtime
  try{
    $path=Join-Path $Runtime 'itemdb-refused.json';$list=@(Read-ItemDbRefusalList -Runtime $Runtime)
    # One refusal per key; refreshing it moves it to the newest end.
    $list=@($list|Where-Object {$_.key -cne $Key})
    $list+=,[pscustomobject]@{key=$Key;code=$Code;receipt=$Receipt;utc=[datetime]::UtcNow.ToString('o')}
    if($list.Count -gt 16){Write-MapItemDbAudit -Runtime $Runtime -Action 'REFUSAL_DROPPED' -Key $list[0].key -Codes @($list[0].code) -Data @{receipt=$list[0].receipt}|Out-Null;$list=@($list[1..16])}
    Write-ItemDbJson -Path $path -Value $list -MaxBytes 65536
  }finally{Exit-ItemDbStateWriter -Handle $lock}
}

function Get-MapItemDbRefusal {
  param([Parameter(Mandatory=$true)][string]$Runtime,[Parameter(Mandatory=$true)][string]$Key)
  $list=@(Read-ItemDbRefusalList -Runtime $Runtime)
  $found=$null
  foreach($v in $list){if($v.key -ceq $Key){$found=$v}}
  return $found
}

function Write-MapItemDbLastLaunch {
  param([Parameter(Mandatory=$true)][string]$Runtime,[Parameter(Mandatory=$true)]$Value)
  # Observation only. Caller releases every shared/exclusive guard handle first.
  Write-ItemDbJson -Path (Join-Path $Runtime 'itemdb-lastlaunch.json') -Value $Value -MaxBytes 65536
}
