# G8L-211 I-41 item_db guard: static rules S1-S6, guard key and load-time rule L (design v7 2.1, 2.2).
# Side-effect-free on import. Loads identity, state and launch helpers so callers dot-source one file.
. (Join-Path $PSScriptRoot 'slot-identity.lib.ps1')
. (Join-Path $PSScriptRoot 'itemdb-guard-state.lib.ps1')
. (Join-Path $PSScriptRoot 'itemdb-guard-launch.lib.ps1')
. (Join-Path $PSScriptRoot 'itemdb-guard-ledger.lib.ps1')
. (Join-Path $PSScriptRoot 'itemdb-guard-ticket.lib.ps1')
. (Join-Path $PSScriptRoot 'itemdb-guard-register.lib.ps1')

function Get-ItemDbDefaultRequiredFiles {return @('db/re/item_db_usable.yml','db/re/item_db_equip.yml','db/re/item_db_etc.yml')}

function Get-Sha256Hex {
  param([Parameter(Mandatory=$true)][AllowEmptyString()][string]$Text)
  $sha=[Security.Cryptography.SHA256]::Create()
  try{return [BitConverter]::ToString($sha.ComputeHash([Text.UTF8Encoding]::new($false).GetBytes($Text))).Replace('-','')}finally{$sha.Dispose()}
}

function Get-TextLineNumber {param([string]$Text,[int]$Index);return ([regex]::Matches($Text.Substring(0,[Math]::Max(0,$Index)),"`n").Count)}

function Test-ItemDbFileStructure {
  # S2 for one file. Returns codes; also the static entry count and Id list. Patterns are anchored on a literal
  # newline (text is scanned with one leading "`n") because multiline ^ is several times slower on 6 MB files.
  param([string]$Rel,[string]$Text)
  $codes=[Collections.Generic.List[string]]::new()
  $T="`n"+$Text
  $line={param([int]$Index)Get-TextLineNumber $T $Index}
  $tab=$T.IndexOf([char]9)
  if($tab -ge 0){$codes.Add(('ITEMDB_SYNTAX:{0}:{1}' -f $Rel,(& $line $tab)))}
  foreach($m in [regex]::Matches($T,'\n([^\s#][^\r\n]*)')){
    if($m.Groups[1].Value -notmatch '^(Header|Body|Footer):[ ]*$'){$codes.Add(('ITEMDB_SYNTAX:{0}:{1}' -f $Rel,(& $line ($m.Index+1))));break}
  }
  $sections=@{}
  foreach($m in [regex]::Matches($T,'\n(Header|Body|Footer):[ ]*\r?(?=\n|$)')){
    $key=$m.Groups[1].Value
    if($sections.ContainsKey($key)){$codes.Add(('ITEMDB_SYNTAX:{0}:{1}:duplicate_{2}' -f $Rel,(& $line ($m.Index+1)),$key))}
    $sections[$key]=$m
  }
  $topLevel=[regex]::new('\n[^\s#]')
  $sectionText={
    param($m)
    $start=$m.Index+$m.Length;$next=$topLevel.Match($T,$start)
    $end=if($next.Success){$next.Index}else{$T.Length}
    return [pscustomobject]@{start=$start;text=$T.Substring($start,$end-$start)}
  }
  if(-not $sections.ContainsKey('Header')){$codes.Add('ITEMDB_HEADER_KEY:'+$Rel+':Header')}
  else{
    $h=& $sectionText $sections['Header'];$keys=@{}
    foreach($raw in $h.text.Split("`n")){
      $row=$raw.TrimEnd("`r");if([string]::IsNullOrWhiteSpace($row) -or $row -match '^ *#'){continue}
      $k=[regex]::Match($row,'^  ([A-Za-z_][A-Za-z0-9_]*):[ ]*([^#\r\n]*?)[ ]*$')
      if(-not $k.Success){$codes.Add('ITEMDB_HEADER_KEY:'+$Rel+':syntax');continue}
      $name=$k.Groups[1].Value
      if($keys.ContainsKey($name)){$codes.Add('ITEMDB_HEADER_KEY:'+$Rel+':duplicate_'+$name)}
      $keys[$name]=$k.Groups[2].Value
    }
    foreach($k in $keys.Keys){if($k -cnotin @('Type','Version')){$codes.Add('ITEMDB_HEADER_KEY:'+$Rel+':'+$k)}}
    if($keys['Type'] -cne 'ITEM_DB'){$codes.Add('ITEMDB_HEADER_KEY:'+$Rel+':Type')}
    if($keys['Version'] -cne '3'){$codes.Add('ITEMDB_HEADER_KEY:'+$Rel+':Version')}
  }
  if($sections.ContainsKey('Footer')){
    $f=& $sectionText $sections['Footer']
    $importsSeen=$false;$entrySeen=$false;$entryKeys=@{};$rowOffset=$f.start+1
    foreach($raw in $f.text.Split("`n")){
      $row=$raw.TrimEnd("`r");$valid=$true
      if([string]::IsNullOrWhiteSpace($row) -or $row -match '^ *#'){}
      elseif($row -cmatch '^  Imports: *$'){$valid=-not $importsSeen;$importsSeen=$true}
      elseif($row -cmatch '^    - Path: +(db/[A-Za-z0-9_./-]+) *$'){$valid=$importsSeen;$entrySeen=$true;$entryKeys=@{Path=$true}}
      elseif($row -cmatch '^      (Mode|Generator): +([A-Za-z0-9_./-]+) *$'){
        $name=$Matches[1];$valid=$importsSeen -and $entrySeen -and -not $entryKeys.ContainsKey($name);$entryKeys[$name]=$true
      }else{$valid=$false}
      if(-not $valid){$codes.Add(('ITEMDB_SYNTAX:{0}:{1}' -f $Rel,(& $line $rowOffset)))}
      $rowOffset+=$raw.Length+1
    }
  }
  $ids=[Collections.Generic.List[int]]::new()
  if($sections.ContainsKey('Body')){
    # The strict entry form (a trailing # comment is allowed) must account for every "- Id:" line.
    $strict=[regex]::Matches($T,'\n  - Id:[ ]*(\d{1,9})[ ]*(?:#[^\r\n]*)?\r?(?=\n|$)')
    foreach($m in $strict){$ids.Add([int]$m.Groups[1].Value)}
    if([regex]::Matches($T,'-[ ]*Id[ ]*:').Count -ne $strict.Count){
      foreach($m in [regex]::Matches($T,'\n([ ]*-[ ]*Id[ ]*:[^\r\n]*)')){
        if($m.Groups[1].Value -notmatch '^  - Id:[ ]*\d{1,9}[ ]*(?:#.*)?$'){$codes.Add(('ITEMDB_SYNTAX:{0}:{1}' -f $Rel,(& $line ($m.Index+1))));break}
      }
    }
    $other=[regex]::Match($T,'\n  - (?!Id:)')
    if($other.Success){$codes.Add(('ITEMDB_SYNTAX:{0}:{1}' -f $Rel,(& $line ($other.Index+1))))}
    if($Rel -like 'db/re/*' -and $ids.Count){
      # Validate each entry: duplicate keys in one item cannot compensate for missing keys in another.
      $cur=0;$hasA=$false;$hasN=$false
      foreach($m in [regex]::Matches($T,'\n(  - Id:|    AegisName:|    Name:)')){
        $v=$m.Groups[1].Value
        if($v -eq '  - Id:'){
          if($cur -and -not ($hasA -and $hasN)){$codes.Add(('ITEMDB_MAIN_ENTRY_INCOMPLETE:{0}:{1}' -f $Rel,(& $line $cur)))}
          $cur=$m.Index+1;$hasA=$false;$hasN=$false
        }elseif($v -eq '    AegisName:'){$hasA=$true}else{$hasN=$true}
      }
      if($cur -and -not ($hasA -and $hasN)){$codes.Add(('ITEMDB_MAIN_ENTRY_INCOMPLETE:{0}:{1}' -f $Rel,(& $line $cur)))}
    }
  }
  return [pscustomobject]@{codes=$codes;ids=$ids;has_body=$sections.ContainsKey('Body')}
}

function Get-MapItemDbChain {
  # S1-S3: the import chain from db/item_db.yml, per-file hash/static count/Id list, chain/Id-set hashes, expected size.
  param([Parameter(Mandatory=$true)][string]$RathenaRoot,[hashtable]$Overlay=@{},[string[]]$RequiredFiles=(Get-ItemDbDefaultRequiredFiles))
  $walk=Get-ItemDbImportList -RathenaRoot $RathenaRoot -Overlay $Overlay
  $codes=[Collections.Generic.List[string]]::new();foreach($f in $walk.faults){$codes.Add($f)}
  $files=@();$all=[Collections.Generic.HashSet[int]]::new()
  foreach($f in $walk.files){
    $s=Test-ItemDbFileStructure -Rel $f.rel -Text $f.text
    foreach($c in $s.codes){$codes.Add($c)}
    foreach($id in $s.ids){[void]$all.Add($id)}
    $files+=[pscustomobject]@{rel=$f.rel;sha256=$f.sha256;bytes=$f.bytes;static=$s.ids.Count;has_body=$s.has_body;ids=$s.ids}
  }
  $rels=@($files|ForEach-Object rel)
  foreach($req in $RequiredFiles){if($rels -notcontains $req){$codes.Add('ITEMDB_IMPORTS_MISSING:'+$req)}}
  $sorted=[int[]]@($all);[Array]::Sort($sorted)
  $perFile=[ordered]@{};foreach($f in $files){if($f.has_body){$perFile[$f.rel]=$f.static}}
  return [pscustomobject]@{
    files=$files;codes=$codes
    chain_sha256=(Get-Sha256Hex (($files|ForEach-Object {$_.rel+"`t"+$_.sha256}) -join "`n"))
    id_set_sha256=(Get-Sha256Hex ($sorted -join ','))
    ids=$sorted;unique_ids=$sorted.Length
    expected_size=($sorted.Length+$(if($all.Contains(499)){0}else{1}))
    per_file=$perFile
  }
}

function ConvertFrom-RathenaSwitch {
  # Native config_switch uses localized switches or strtol(base 0); Windows long is signed 32-bit.
  param([string]$Value)
  if($Value -iin @('on','yes','oui','ja','si','sim')){return 1}
  if($Value -iin @('off','no','non','nein','nao')){return 0}
  $m=[regex]::Match($Value,'^[ \t\r\n\v\f]*([+-]?)(0[xX][0-9a-fA-F]+|0[0-7]*|[1-9][0-9]*)')
  if(-not $m.Success){return 0}
  $digits=$m.Groups[2].Value;$base=10;$start=0
  if($digits.StartsWith('0x',[StringComparison]::OrdinalIgnoreCase)){$base=16;$start=2}
  elseif($digits.StartsWith('0',[StringComparison]::Ordinal)){$base=8}
  $negative=$m.Groups[1].Value -ceq '-';$limit=if($negative){[long]2147483648}else{[long]2147483647};$n=[long]0
  for($i=$start;$i -lt $digits.Length;$i++){
    $digit=[Convert]::ToInt32([string]$digits[$i],$base)
    if($n -gt [Math]::Floor(($limit-$digit)/$base)){$n=$limit;break}
    $n=$n*$base+$digit
  }
  if($negative){return -$n};return $n
}

function Get-MapItemDbGuardConf {
  # S6: effective N1 settings from the full conf/battle_athena.conf import graph, with source file:line.
  param([Parameter(Mandatory=$true)][string]$RathenaRoot)
  $g=Read-RathenaConfGraph -RathenaRoot $RathenaRoot -RootFile 'conf/battle_athena.conf' -Keys @('item_db_health_mode','item_db_required_files') -Dialect Battle
  $hashes=@()
  foreach($rel in $g.files){$hashes+=($rel+"`t"+(Get-FileHash -LiteralPath (Join-Path $RathenaRoot $rel.Replace('/','\')) -Algorithm SHA256).Hash)}
  $mode=Get-RathenaConfValue $g 'item_db_health_mode';$req=Get-RathenaConfValue $g 'item_db_required_files'
  $effective=if($mode){ConvertFrom-RathenaSwitch $mode.value}else{0}
  if($effective -lt 0 -or $effective -gt 2){$effective=0}
  $required=[Collections.Generic.List[string]]::new()
  if($req){
    $raw=$req.value.Trim()
    if($raw.Length -ge 2 -and $raw[0] -ceq '"' -and $raw[$raw.Length-1] -ceq '"'){$raw=$raw.Substring(1,$raw.Length-2)}
    foreach($entry in $raw.Split(',')){
      $path=$entry.Trim().Replace('\','/')
      while($path.StartsWith('./',[StringComparison]::Ordinal)){$path=$path.Substring(2)}
      if($path.Length){$required.Add($path)}
    }
  }
  return [pscustomobject]@{
    mode=[int]$effective;mode_source=$(if($mode){'{0}:{1}' -f $mode.file,$mode.line}else{'default'})
    required_files=@($required);required_source=$(if($req){'{0}:{1}' -f $req.file,$req.line}else{'default'})
    files=@($g.files);faults=@($g.faults);guard_conf_sha256=(Get-Sha256Hex ($hashes -join "`n"))
  }
}

function Get-MapItemDbGuardKey {
  param([string]$ExeSha256,[string]$ChainSha256,[string]$GuardConfSha256)
  return Get-Sha256Hex ($ExeSha256+'|'+$ChainSha256+'|'+$GuardConfSha256)
}

function Test-MapItemDbFiles {
  # S1-S7. Blocking codes for protected slots; unprotected slots get S7 as a warning only (design 2.0.8).
  param([Parameter(Mandatory=$true)][string]$RathenaRoot,[Parameter(Mandatory=$true)]$Slot,[hashtable]$Overlay=@{},$Manifest,[switch]$N1SuspendActive,[string]$ExePath)
  $policy=$Slot.policy
  $required=if($policy -and $policy.required_files){@($policy.required_files)}else{Get-ItemDbDefaultRequiredFiles}
  $chain=Get-MapItemDbChain -RathenaRoot $RathenaRoot -Overlay $Overlay -RequiredFiles $required
  $codes=[Collections.Generic.List[string]]::new();$warnings=[Collections.Generic.List[string]]::new()
  foreach($c in $chain.codes){$codes.Add($c)}
  if($Slot.protected -and $Slot.policy_code){$codes.Add($Slot.policy_code)}
  # S4: item source and status output (P-INTER / P-MAP).
  $inter=Read-RathenaConfGraph -RathenaRoot $RathenaRoot -RootFile 'conf/inter_athena.conf' -Keys @('use_sql_db') -Dialect Inter
  $map=Read-RathenaConfGraph -RathenaRoot $RathenaRoot -RootFile 'conf/map_athena.conf' -Keys @('console_silent') -Dialect Map
  foreach($source in @(@($inter,'ITEMDB_SQL_SOURCE'),@($map,'ITEMDB_STATUS_SILENCED'))){
    foreach($fault in $source[0].faults){
      if($Slot.protected){$codes.Add($source[1]+$fault)}else{$warnings.Add($source[1]+$fault)}
    }
  }
  $sql=Get-RathenaConfValue $inter 'use_sql_db';if($sql -and (ConvertFrom-RathenaSwitch $sql.value) -ne 0){$codes.Add('ITEMDB_SQL_SOURCE')}
  $silent=Get-RathenaConfValue $map 'console_silent';if($silent -and (([long](ConvertTo-RathenaAtoi $silent.value)) -band 2)){$codes.Add('ITEMDB_STATUS_SILENCED')}
  # S5: total drop against the approved baseline (registration first, then policy).
  $baseline=if($Slot.registration -and $Slot.registration.approved_baseline){$Slot.registration.approved_baseline}elseif($policy){$policy.approved_baseline}else{$null}
  $allowDrop=($Manifest -and $Manifest.allow_item_count_drop) -or ($Slot.pending -and $Slot.pending.allow_item_count_drop -and $Slot.pending.chain_sha256 -eq $chain.chain_sha256)
  if($baseline -and $baseline.size -and $chain.expected_size -lt [Math]::Ceiling([double]$baseline.size*0.95) -and -not $allowDrop){$codes.Add('ITEMDB_TOTAL_DROP')}
  # S6: effective N1 settings.
  $guard=Get-MapItemDbGuardConf -RathenaRoot $RathenaRoot
  foreach($fault in $guard.faults){if($Slot.protected){$codes.Add('ITEMDB_GUARD_CONF_MISMATCH'+$fault)}else{$warnings.Add('ITEMDB_GUARD_CONF_MISMATCH'+$fault)}}
  $nativeRequired=if($policy){[int]$policy.native_mode_required}else{0}
  if($nativeRequired -eq 2){
    $modeOk=($guard.mode -eq 2) -or ($N1SuspendActive -and $guard.mode -eq 0)
    if(-not $modeOk){$codes.Add(('ITEMDB_GUARD_CONF_MISMATCH:item_db_health_mode:{0}:{1}' -f $guard.mode,$guard.mode_source))}
    elseif($guard.mode -eq 2){foreach($req in $required){if($guard.required_files -notcontains $req){$codes.Add(('ITEMDB_GUARD_CONF_MISMATCH:item_db_required_files:{0}:{1}' -f ($guard.required_files -join ','),$guard.required_source));break}}}
  }
  # S7: registration, a valid pending, or this run's manifest.
  $basis=$null;$detail=$null
  if($Slot.registration -and $Slot.registration.chain_sha256 -eq $chain.chain_sha256){$basis='REGISTERED'}
  elseif($Slot.pending -and $Slot.pending.chain_sha256 -eq $chain.chain_sha256){$basis='PENDING'}
  elseif($Manifest -and $Manifest.chain_sha256 -eq $chain.chain_sha256){$basis='MANIFEST'}
  else{
    $s7=if($Slot.pending_code){$Slot.pending_code}elseif(-not $Slot.registration){'ITEMDB_NOT_REGISTERED'}else{'ITEMDB_CHAIN_UNREGISTERED'}
    if($Slot.registration){$detail=Get-MapItemDbChainDiff -Registration $Slot.registration -Chain $chain;$s7+=':'+$detail.text}
    if($Slot.protected){$codes.Add($s7)}else{$warnings.Add($s7)}
  }
  $exeSha=if($ExePath -and [IO.File]::Exists($ExePath)){(Get-FileHash -LiteralPath $ExePath -Algorithm SHA256).Hash}else{'ABSENT'}
  return [pscustomobject]@{codes=$codes;warnings=$warnings;chain=$chain;guard=$guard;s7_basis=$basis;s7_detail=$detail;exe_sha256=$exeSha
    key=(Get-MapItemDbGuardKey $exeSha $chain.chain_sha256 $guard.guard_conf_sha256);expected_size=$chain.expected_size;baseline=$baseline}
}

function Get-MapItemDbChainDiff {
  param($Registration,$Chain)
  $old=@{};foreach($f in @($Registration.files)){$old[$f.rel]=$f.sha256}
  $changed=@($Chain.files|Where-Object {$old[$_.rel] -ne $_.sha256}|ForEach-Object rel)
  $added=0;$removed=0
  if($Registration.snapshot_ids){$prev=[Collections.Generic.HashSet[int]]::new([int[]]@($Registration.snapshot_ids));$now=[Collections.Generic.HashSet[int]]::new([int[]]@($Chain.ids))
    foreach($i in $Chain.ids){if(-not $prev.Contains($i)){$added++}};foreach($i in $prev){if(-not $now.Contains($i)){$removed++}}}
  return [pscustomobject]@{changed=$changed;added=$added;removed=$removed;text=('files={0};ids_added={1};ids_removed={2}' -f ($changed -join ','),$added,$removed)}
}

# ---- L: load-time verdict from the map's own log (design 2.2). Reads only appended bytes.
function New-MapLogCursor {
  param([Parameter(Mandatory=$true)][string]$Path)
  return [pscustomobject]@{path=$Path;offset=[long]0;partial='';decoder=[Text.UTF8Encoding]::new($false).GetDecoder();bytes_read=[long]0;pending_bytes=[long]0}
}

function Read-MapLogCursor {
  # Complete lines appended since the last read; \r\n, \r and \n all end a line; ANSI sequences removed.
  param([Parameter(Mandatory=$true)]$Cursor)
  $stream=$null
  try{
    try{$stream=[IO.File]::Open($Cursor.path,[IO.FileMode]::Open,[IO.FileAccess]::Read,([IO.FileShare]::ReadWrite -bor [IO.FileShare]::Delete))}
    catch{
      if((Get-IoFailureKind $_).kind -cne 'NOTFOUND'){throw}
      if($Cursor.offset){throw 'MAP_ITEMDB_LOG_TRUNCATED:missing'}
      return @()
    }
    if($stream.Length -lt $Cursor.offset){throw 'MAP_ITEMDB_LOG_TRUNCATED'}
    if($stream.Length -eq $Cursor.offset){$Cursor.pending_bytes=0;return @()}
    [void]$stream.Seek($Cursor.offset,[IO.SeekOrigin]::Begin)
    if($Cursor.bytes_read -ge 8MB){throw 'MAP_ITEMDB_LOG_TOO_LARGE'}
    $count=[int][Math]::Min([Math]::Min($stream.Length-$Cursor.offset,256KB),8MB-$Cursor.bytes_read)
    $buffer=New-Object byte[] $count;$read=0
    while($read -lt $count){$n=$stream.Read($buffer,$read,$count-$read);if($n -le 0){break};$read+=$n}
    # Bound complete lines as well as bytes. Unconsumed bytes stay in the file, not an in-memory queue.
    $ends=0
    for($i=0;$i -lt $read;$i++){
      if($buffer[$i] -eq 10 -or $buffer[$i] -eq 13){$ends++;if($ends -ge 4096){$read=$i+1;break}}
    }
    $Cursor.offset+=$read;$Cursor.bytes_read+=$read;$Cursor.pending_bytes=$stream.Length-$Cursor.offset
    $chars=New-Object char[] ([Text.Encoding]::UTF8.GetMaxCharCount($read))
    $decoded=$Cursor.decoder.GetChars($buffer,0,$read,$chars,0)
    $text=$Cursor.partial+[string]::new($chars,0,$decoded)
    $parts=[regex]::Split($text,"\r\n|\r|\n")
    foreach($part in $parts){if($part.Length -gt 65536){throw 'MAP_ITEMDB_LOG_LINE_TOO_LONG'}}
    $Cursor.partial=$parts[$parts.Length-1]
    $lines=[Collections.Generic.List[string]]::new()
    for($i=0;$i -lt $parts.Length-1;$i++){$lines.Add(([regex]::Replace($parts[$i],'\x1b\[[0-9;?]*[A-Za-z]','')).TrimEnd())}
    return $lines.ToArray()
  }finally{if($stream){$stream.Dispose()}}
}

function New-MapItemDbLoadState {
  param([Parameter(Mandatory=$true)]$Chain,[int]$NativeModeRequired=0,[int]$EffectiveMode=0,[switch]$N1SuspendActive,[int]$ErrLinesMax=0)
  $rels=[Collections.Generic.HashSet[string]]::new([StringComparer]::OrdinalIgnoreCase)
  $static=@{};foreach($f in $Chain.files){[void]$rels.Add($f.rel);if($f.has_body){$static[$f.rel]=$f.static}}
  return [pscustomobject]@{chain=$rels;static=$static;expected_size=$Chain.expected_size;n1=($NativeModeRequired -eq 2);effective_mode=$EffectiveMode
    suspend=[bool]$N1SuspendActive;err_max=$ErrLinesMax;started=$false;done=$false;rd=@{};rh=$null;err_lines=0;records=0;verdict=$null;failure=$null}
}

function Get-MapItemDbContentCodes {
  return @('MAP_ITEMDB_LINES_MISSING','MAP_ITEMDB_COUNT_MISMATCH','MAP_ITEMDB_SIZE_MISMATCH','MAP_ITEMDB_CLEAR_SEEN','MAP_ITEMDB_LOAD_ERRORS','MAP_ITEMDB_NATIVE_GUARD_OFF','MAP_ITEMDB_HARD_ERROR','ITEMDB_HEALTH_FAIL')
}

function Update-MapItemDbLoad {
  # Feeds new stderr then stdout lines. Returns $true once the verdict passed; throws the verdict code on failure.
  param([Parameter(Mandatory=$true)]$State,[string[]]$StdoutLines=@(),[string[]]$StderrLines=@(),[string[]]$Waive=@())
  if($State.failure){throw $State.failure}
  try{
  foreach($line in $StderrLines){
    if($line -match "Occurred in file '([^']*item_db[^']*)'"){$State.err_lines++}
    if($line -match 'ITEMDB_HEALTH_FAIL'){throw 'ITEMDB_HEALTH_FAIL'}
    $hardWaived=($Waive -contains 'MAP_ITEMDB_HARD_ERROR')
    if($line -match 'ITEMDB_DEGRADED' -and -not $hardWaived){throw 'MAP_ITEMDB_HARD_ERROR:degraded'}
    if($line -match 'Failed to (open|load) ITEM_DB' -and -not $hardWaived){throw ('MAP_ITEMDB_HARD_ERROR:'+$Matches[1])}
    if($line -match 'Failed to verify compatibility with ITEM_DB' -and -not $hardWaived){throw 'MAP_ITEMDB_HARD_ERROR:compatibility'}
  }
  if($State.err_lines -gt $State.err_max -and $Waive -notcontains 'MAP_ITEMDB_LOAD_ERRORS'){throw ('MAP_ITEMDB_LOAD_ERRORS:'+$State.err_lines)}
  if($State.done){return $true}
  foreach($line in $StdoutLines){
    $rc=[regex]::Match($line,"\[Status\]:\s*Loading '(\d+)' entries in '([^']+)'$")
    $rd=[regex]::Match($line,"\[Status\]:\s*Done reading '(\d+)' entries in '([^']+)'\.?$")
    $rh=[regex]::Match($line,'\[Status\]:\s*ITEMDB_HEALTH (.+)$')
    $hit=if($rd.Success){$rd}elseif($rc.Success){$rc}else{$null}
    if($hit){
      $State.records++
      $path=$hit.Groups[2].Value
      if($State.chain.Contains($path)){$State.started=$true;if($rd.Success){$State.rd[$path]=[long]$rd.Groups[1].Value}}
      elseif($State.started -and -not $State.n1){return (Complete-MapItemDbLoad -State $State -Waive $Waive)}
      continue
    }
    if($rh.Success -and $State.n1){
      $fields=@{};foreach($kv in ($rh.Groups[1].Value -split '\s+')){$pair=$kv -split '=',2;if($pair.Count -eq 2){$fields[$pair[0]]=$pair[1]}}
      $State.rh=$fields;return (Complete-MapItemDbLoad -State $State -Waive $Waive)
    }
    if($line.Contains('Successfully logged on to Char Server') -or $line.Contains("Server is 'ready' and listening")){throw 'MAP_ITEMDB_VERDICT_LATE'}
  }
  return $false
  }catch{$State.failure=$_.Exception.Message;$State.verdict='FAIL';throw}
}

function Complete-MapItemDbLoad {
  param($State,[string[]]$Waive=@())
  if($State.failure){throw $State.failure}
  if($State.done){return $true}
  try{
  foreach($rel in $State.static.Keys){
    if(-not $State.rd.ContainsKey($rel)){if($Waive -contains 'MAP_ITEMDB_LINES_MISSING'){continue};throw ('MAP_ITEMDB_LINES_MISSING:'+$rel)}
    if($State.rd[$rel] -ne $State.static[$rel] -and $Waive -notcontains 'MAP_ITEMDB_COUNT_MISMATCH'){throw ('MAP_ITEMDB_COUNT_MISMATCH:{0}:{1}:{2}' -f $rel,$State.static[$rel],$State.rd[$rel])}
  }
  if($State.n1){
    $rh=$State.rh
    $wantMode=if($State.suspend){@(0,2)}else{@(2)}
    if([int]$rh['mode'] -notin $wantMode -or [int]$rh['mode'] -ne $State.effective_mode){throw ('MAP_ITEMDB_NATIVE_GUARD_OFF:mode='+$rh['mode'])}
    if($rh['clear'] -ne '0' -and $Waive -notcontains 'MAP_ITEMDB_CLEAR_SEEN'){throw ('MAP_ITEMDB_CLEAR_SEEN:'+$rh['clear'])}
    if($rh['ok'] -ne '1' -and [int]$rh['mode'] -ne 0){throw 'ITEMDB_HEALTH_FAIL'}
    if([long]$rh['size'] -ne $State.expected_size -and $Waive -notcontains 'MAP_ITEMDB_SIZE_MISMATCH'){throw ('MAP_ITEMDB_SIZE_MISMATCH:{0}:{1}' -f $State.expected_size,$rh['size'])}
  }
  if($State.err_lines -gt $State.err_max -and $Waive -notcontains 'MAP_ITEMDB_LOAD_ERRORS'){throw ('MAP_ITEMDB_LOAD_ERRORS:'+$State.err_lines)}
  $State.verdict='PASS';$State.done=$true
  return $true
  }catch{$State.failure=$_.Exception.Message;$State.verdict='FAIL';throw}
}
