# G8L-211 I-41: rAthena conf and item_db import walkers. Side-effect-free on import.
# Each dialect mirrors the Native reader of that file kind (design v7 2.0.6):
#   Battle battle_config_read  sscanf("%1023[^:]:%1023s"), column-0 // skipped, import recurses in place
#   Map    map_config_read     column-0 //, any // strips the rest, "%31[^:]: %1023[^\t\r\n]", trailing spaces trimmed
#   Inter  inter_config_read   column-0 //, "%1023[^:]: %1023[^\r\n]" (no comment strip), renewal- prefix dropped
#   Char   char_config_read    "%1023[^:]: %1023[^\r\n]" then control characters removed
#   Login  login_config_read   "%31[^:]: %1023[^\r\n]" (only used to make identity stricter)
# Key names are compared case-insensitively (Native strcmpi); the last write of a key wins.
# Only the requested keys are kept; other values (passwords, user ids) never leave this function.

function ConvertTo-RathenaAtoi {
  param([AllowNull()][string]$Value)
  if($null -eq $Value){return $null}
  $m=[regex]::Match($Value,'^\s*([+-]?\d{1,18})')
  if(-not $m.Success){return $null}
  return [long]$m.Groups[1].Value
}

function Split-RathenaConfLines {
  # One pass over a file's lines with the dialect's Native cut. Returns applied entries (watched keys and import)
  # and ambiguous line numbers. Inlined per line: this runs before every guarded map start.
  param([string[]]$Lines,[string]$Dialect,$Want)
  $entries=[Collections.Generic.List[object]]::new();$ambiguous=[Collections.Generic.List[int]]::new()
  $max=if($Dialect -eq 'Map' -or $Dialect -eq 'Login'){31}else{1023}
  for($n=0;$n -lt $Lines.Length;$n++){
    $line=$Lines[$n]
    $colonRaw=$line.IndexOf(':')
    if($colonRaw -lt 0){continue}
    $trimmed=$line.Trim()
    $tk=$trimmed.Substring(0,[Math]::Max(0,$trimmed.IndexOf(':'))).Trim()
    if($Dialect -eq 'Inter' -and $tk.StartsWith('renewal-',[StringComparison]::OrdinalIgnoreCase)){$tk=$tk.Substring(8)}
    $watched=($tk -ieq 'import' -or $Want.Contains($tk))
    if(-not $watched){continue}
    $key=$null;$value=$null
    if(-not $line.StartsWith('//')){
      $cutLine=$line
      if($Dialect -eq 'Map'){$i=$cutLine.IndexOf('//');if($i -ge 0){$cutLine=$cutLine.Substring(0,$i)}}
      $colon=$cutLine.IndexOf(':')
      if($colon -ge 1 -and $colon -le $max){
        $key=$cutLine.Substring(0,$colon);$rest=$cutLine.Substring($colon+1)
        if($Dialect -eq 'Battle' -and $key -ieq 'item_db_required_files'){
          # N1 reads this setting from the complete logical line, not sscanf's first token.
          $value=$rest.Trim()
        }else{
          $pattern=switch($Dialect){'Battle'{'^(?>\s*)(\S{1,1023})'}'Map'{'^(?>\s*)([^\t\r\n]{1,1023})'}default{'^(?>\s*)([^\r\n]{1,1023})'}}
          $m=[regex]::Match($rest,$pattern)
          if($m.Success){
            $value=$m.Groups[1].Value
            if($Dialect -eq 'Map'){$value=$value.TrimEnd(' ')}
            elseif($Dialect -eq 'Char'){$value=$value -replace '[\x00-\x1f\x7f]',''}
          }
        }
        if($Dialect -eq 'Inter' -and $key.StartsWith('renewal-',[StringComparison]::OrdinalIgnoreCase)){$key=$key.Substring(8)}
      }
    }elseif($trimmed.StartsWith('//')){continue}
    # Watched (or import) by its trimmed key, but Native would not apply it as that key: fail-closed.
    if($null -eq $value -or $key -cne $key.Trim() -or $key -ine $tk){
      if(-not $trimmed.StartsWith('//')){$ambiguous.Add($n+1)}
      continue
    }
    $entries.Add([pscustomobject]@{key=$key;value=$value;line=($n+1);import=($key -ieq 'import')})
  }
  return [pscustomobject]@{entries=$entries;ambiguous=$ambiguous}
}

function Resolve-RathenaRelativePath {
  # Native opens import paths relative to the working directory (the rAthena root).
  param([string]$RathenaRoot,[string]$Value)
  $root=[IO.Path]::GetFullPath($RathenaRoot).TrimEnd('\')
  try{$full=[IO.Path]::GetFullPath([IO.Path]::Combine($root,$Value.Replace('/','\')))}catch{return [pscustomobject]@{full=$null;rel=$Value;inside=$false}}
  $inside=$full.StartsWith($root+'\',[StringComparison]::OrdinalIgnoreCase)
  $rel=if($inside){$full.Substring($root.Length+1).Replace('\','/')}else{$Value}
  return [pscustomobject]@{full=$full;rel=$rel;inside=$inside}
}

function Test-RathenaPhysicalPath {
  # Metadata only: a lexical child can still be a junction pointing outside the slot.
  param([string]$RathenaRoot,[string]$Path)
  $root=(Get-SlotFinalPath $RathenaRoot).TrimEnd('\')
  $final=Get-SlotFinalPath $Path
  return $final.StartsWith($root+'\',[StringComparison]::OrdinalIgnoreCase)
}

function Read-RathenaConfGraph {
  param(
    [Parameter(Mandatory=$true)][string]$RathenaRoot,
    [Parameter(Mandatory=$true)][string]$RootFile,
    [string[]]$Keys=@(),
    [Parameter(Mandatory=$true)][ValidateSet('Battle','Map','Inter','Char','Login')][string]$Dialect,
    [ValidateRange(1,64)][int]$MaxDepth=16
  )
  $want=[Collections.Generic.HashSet[string]]::new([StringComparer]::OrdinalIgnoreCase)
  foreach($k in $Keys){[void]$want.Add($k)}
  $result=[pscustomobject]@{
    dialect=$Dialect;root_file=$RootFile
    values=[ordered]@{};files=[Collections.Generic.List[string]]::new();blocked_files=[Collections.Generic.List[string]]::new();faults=[Collections.Generic.List[string]]::new()
  }
  $stack=[Collections.Generic.List[string]]::new()
  $visit=$null
  $visit={
    param([string]$Value,[int]$Depth)
    $p=Resolve-RathenaRelativePath -RathenaRoot $RathenaRoot -Value $Value
    if(-not $p.inside){$result.faults.Add(':import_outside_root:'+$Value);return}
    if($Depth -gt $MaxDepth -or $stack.Contains($p.rel.ToLowerInvariant())){$result.faults.Add(':import_cycle:'+$p.rel);return}
    if(-not [IO.File]::Exists($p.full)){$result.faults.Add(':import_missing:'+$p.rel);return}
    if(-not (Test-RathenaPhysicalPath $RathenaRoot $p.full)){
      $result.blocked_files.Add($p.rel);$result.faults.Add(':import_outside_root:'+$p.rel);return
    }
    $result.files.Add($p.rel)
    $stack.Add($p.rel.ToLowerInvariant())
    try{
      $cut=Split-RathenaConfLines -Lines ([IO.File]::ReadAllText($p.full).Split("`n")) -Dialect $Dialect -Want $want
      foreach($a in $cut.ambiguous){$result.faults.Add((':ambiguous_line:{0}:{1}' -f $p.rel,$a))}
      foreach($e in $cut.entries){
        if($e.import){& $visit $e.value ($Depth+1);continue}
        $result.values[$e.key.ToLowerInvariant()]=[pscustomobject]@{key=$e.key;value=$e.value;file=$p.rel;line=$e.line}
      }
    }finally{$stack.RemoveAt($stack.Count-1)}
  }
  & $visit $RootFile 0
  return $result
}

function Get-RathenaConfValue {
  param($Graph,[string]$Key)
  $k=$Key.ToLowerInvariant()
  if($Graph.values.Contains($k)){return $Graph.values[$k]}
  return $null
}

function Read-RathenaConfText {
  # Same cut as Read-RathenaConfGraph for one in-memory text (setup's expanded templates); imports are not followed.
  param([string]$Text,[string[]]$Keys,[ValidateSet('Battle','Map','Inter','Char','Login')][string]$Dialect,[string]$Name='<memory>')
  $want=[Collections.Generic.HashSet[string]]::new([StringComparer]::OrdinalIgnoreCase)
  foreach($k in $Keys){[void]$want.Add($k)}
  $result=[pscustomobject]@{values=[ordered]@{};faults=[Collections.Generic.List[string]]::new();files=@($Name)}
  $cut=Split-RathenaConfLines -Lines ($Text.Split("`n")) -Dialect $Dialect -Want $want
  foreach($a in $cut.ambiguous){$result.faults.Add((':ambiguous_line:{0}:{1}' -f $Name,$a))}
  foreach($e in $cut.entries){if(-not $e.import){$result.values[$e.key.ToLowerInvariant()]=[pscustomobject]@{key=$e.key;value=$e.value;file=$Name;line=$e.line}}}
  return $result
}

function Get-ItemDbImportList {
  # S1 walk (database.cpp:176-224): from db/item_db.yml follow Footer Imports; Mode must be Renewal when given;
  # entries with Generator are skipped. Returns the ordered relative file list and structural faults.
  param([Parameter(Mandatory=$true)][string]$RathenaRoot,[string]$RootFile='db/item_db.yml',[hashtable]$Overlay=@{},[ValidateRange(1,64)][int]$MaxDepth=16)
  $out=[pscustomobject]@{files=[Collections.Generic.List[object]]::new();blocked_files=[Collections.Generic.List[string]]::new();faults=[Collections.Generic.List[string]]::new()}
  $stack=[Collections.Generic.List[string]]::new()
  $walk=$null
  $walk={
    param([string]$Value,[int]$Depth)
    $p=Resolve-RathenaRelativePath -RathenaRoot $RathenaRoot -Value $Value
    if(-not $p.inside){$out.faults.Add('ITEMDB_SYNTAX:'+$Value+':import_outside_root');return}
    $key=$p.rel.ToLowerInvariant()
    if($Depth -gt $MaxDepth -or $stack.Contains($key)){$out.faults.Add('ITEMDB_SYNTAX:'+$p.rel+':import_cycle');return}
    $source=if($Overlay.ContainsKey($p.rel)){$Overlay[$p.rel]}else{$p.full}
    if(-not [IO.File]::Exists($source)){$out.faults.Add('ITEMDB_IMPORTS_MISSING:'+$p.rel);return}
    if(-not (Test-RathenaPhysicalPath $RathenaRoot $p.full)){
      $out.blocked_files.Add($p.rel);$out.faults.Add('ITEMDB_SYNTAX:'+$p.rel+':import_outside_root');return
    }
    $bytes=[IO.File]::ReadAllBytes($source)
    $sha=[Security.Cryptography.SHA256]::Create()
    try{$hash=-join ($sha.ComputeHash($bytes)|ForEach-Object {$_.ToString('X2')})}finally{$sha.Dispose()}
    $text=[Text.Encoding]::UTF8.GetString($bytes)
    $out.files.Add([pscustomobject]@{rel=$p.rel;path=$source;sha256=$hash;bytes=$bytes.Length;text=$text})
    $stack.Add($key)
    try{
      foreach($import in @(Get-ItemDbFooterImports -Text $text)){
        if($import.generator){continue}
        if($import.mode -and $import.mode -ine 'Renewal'){continue}
        & $walk $import.path ($Depth+1)
      }
    }finally{$stack.RemoveAt($stack.Count-1)}
  }
  & $walk $RootFile 0
  return $out
}

function Get-ItemDbFooterImports {
  param([string]$Text)
  $m=[regex]::Match($Text,'(?m)^Footer:[ ]*\r?$')
  if(-not $m.Success){return @()}
  $section=$Text.Substring($m.Index+$m.Length)
  $next=[regex]::Match($section,'(?m)^[^\s#][^\r\n]*$')
  if($next.Success){$section=$section.Substring(0,$next.Index)}
  $items=@();$cur=$null
  foreach($line in $section.Split("`n")){
    $t=$line.TrimEnd("`r")
    $item=[regex]::Match($t,'^\s*-\s+Path:\s*(\S+)\s*$')
    if($item.Success){if($cur){$items+=$cur};$cur=[pscustomobject]@{path=$item.Groups[1].Value;mode=$null;generator=$false};continue}
    if(-not $cur){continue}
    $mode=[regex]::Match($t,'^\s+Mode:\s*(\S+)\s*$');if($mode.Success){$cur.mode=$mode.Groups[1].Value;continue}
    if($t -match '^\s+Generator:'){$cur.generator=$true}
  }
  if($cur){$items+=$cur}
  return $items
}
