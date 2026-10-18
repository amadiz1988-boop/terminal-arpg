# G8L-211 I-41 slot identity (design v7 2.0). Side-effect-free on import.
# Identity only decides how strict the guard is; it never decides whether a map may start (design 0.2).
# Every relaxation (ISOLATED/DEV) needs fixed anchors; rewritable sources (conf, psd1, env, policy) can only add strictness.
. (Join-Path $PSScriptRoot 'rathena-conf.lib.ps1')
. (Join-Path $PSScriptRoot 'io-failure.lib.ps1')

# BEGIN SLOT ANCHORS (fixed constants; T34 keeps them in sync with the other production references)
function Get-SlotAnchors {
  $productionRoot='C:\Users\Administrator\ghost-island-production\ro-stack'
  return @{
    ProductionRoot=$productionRoot
    ProductionRathenaRoot=(Join-Path $productionRoot '.local\ro-stack\rathena')
    ProductionDb=@{ip='127.0.0.1';port=3307;schemas=@('ragnarok','ragnarok_log');service='GhostIslandROMariaDB';user='rathena_local'}
    ProductionPorts=@(3307,5122,6122,6901,8788,39110,39111,39112)
    RetiredPorts=@(6902,6123,5123,8792,6904,6124,5124,6905,6125,5125)
    ProductionTask='GhostIslandRO-CanonicalMap'
    ProductionMarker='C:\ProgramData\GhostIsland\production-slot.json'
    IsolatedDb=@{ip='127.0.0.1';port=3308;schema='^test_[a-z0-9_]*$'}
    IsoPath1='^E:\\codex-task-data\\[A-Za-z0-9._-]+\\runtime(\\.*)?$'
    IsoPath2='^[A-Za-z]:\\.+\\\.local\\itemdb-guard-fixtures\\[0-9a-f]{32}(\\.*)?$'
  }
}
# END SLOT ANCHORS

function Get-SlotDbGroups {return @('map_server','log_db','char_server','login_server','ipban_db','web_server')}
# Native defaults when a key is absent (map.cpp:64-68,105-109; char/login use the same 3306/ragnarok defaults).
function Get-SlotDbDefault([string]$Key){if($Key -eq 'log_db_db'){return 'log'};return 'ragnarok'}

function Initialize-SlotFs {
  if('SlotFs' -as [type]){return}
  Add-Type -TypeDefinition @'
using System;
using System.IO;
using System.Runtime.InteropServices;
using System.Text;
using Microsoft.Win32.SafeHandles;
public static class SlotFs {
  [DllImport("kernel32.dll",CharSet=CharSet.Unicode,SetLastError=true)]
  static extern SafeFileHandle CreateFileW(string name,uint access,uint share,IntPtr sa,uint disposition,uint flags,IntPtr template);
  [DllImport("kernel32.dll",CharSet=CharSet.Unicode,SetLastError=true)]
  static extern uint GetFinalPathNameByHandleW(SafeFileHandle h,StringBuilder buf,uint len,uint flags);
  [StructLayout(LayoutKind.Sequential)] struct Info { public uint attrs,c1,c2,a1,a2,w1,w2,volume,sizeHigh,sizeLow,links,indexHigh,indexLow; }
  [DllImport("kernel32.dll",SetLastError=true)] static extern bool GetFileInformationByHandle(SafeFileHandle h,out Info info);
  static SafeFileHandle Open(string path) {
    // FILE_READ_ATTRIBUTES only: never reads file content. BACKUP_SEMANTICS opens directories too; links are followed.
    SafeFileHandle h=CreateFileW(path,0x80,7,IntPtr.Zero,3,0x02000000,IntPtr.Zero);
    if(h.IsInvalid) throw new IOException("SLOT_FS_OPEN_FAILED:"+Marshal.GetLastWin32Error());
    return h;
  }
  public static string FinalPath(string path) {
    using(SafeFileHandle h=Open(path)) {
      StringBuilder sb=new StringBuilder(1024);
      uint n=GetFinalPathNameByHandleW(h,sb,(uint)sb.Capacity,0);
      if(n==0||n>=sb.Capacity) throw new IOException("SLOT_FS_FINAL_PATH_FAILED:"+Marshal.GetLastWin32Error());
      string s=sb.ToString();
      if(s.StartsWith(@"\\?\UNC\")) return @"\\"+s.Substring(8);
      if(s.StartsWith(@"\\?\")) return s.Substring(4);
      return s;
    }
  }
  public static string[] Identity(string path) {
    using(SafeFileHandle h=Open(path)) {
      Info i;
      if(!GetFileInformationByHandle(h,out i)) throw new IOException("SLOT_FS_FILE_ID_FAILED:"+Marshal.GetLastWin32Error());
      return new string[]{ i.volume.ToString("x8")+":"+i.indexHigh.ToString("x8")+i.indexLow.ToString("x8"), i.links.ToString() };
    }
  }
}
'@
}

function Get-SlotFinalPath {
  # Final physical path (junctions/symlinks resolved). A path that does not exist yet resolves its nearest existing parent.
  param([Parameter(Mandatory=$true)][string]$Path)
  Initialize-SlotFs
  $full=[IO.Path]::GetFullPath($Path).TrimEnd('\')
  $tail=@();$probe=$full
  while(-not ([IO.File]::Exists($probe) -or [IO.Directory]::Exists($probe))){
    $parent=[IO.Path]::GetDirectoryName($probe)
    if(-not $parent -or $parent -eq $probe){throw 'SLOT_FS_NO_EXISTING_PARENT'}
    $tail=@([IO.Path]::GetFileName($probe))+$tail;$probe=$parent
  }
  $final=[SlotFs]::FinalPath($probe).TrimEnd('\')
  foreach($t in $tail){$final=Join-Path $final $t}
  return $final
}

function Get-SlotFileIdentity {
  param([Parameter(Mandatory=$true)][string]$Path)
  Initialize-SlotFs
  $r=[SlotFs]::Identity($Path)
  return [pscustomobject]@{id=$r[0];links=[int]$r[1]}
}

function Test-SlotUnder {
  param([string]$Path,[string]$Root)
  if(-not $Path -or -not $Root){return $false}
  $p=$Path.TrimEnd('\');$r=$Root.TrimEnd('\')
  return ($p -ieq $r -or $p.StartsWith($r+'\',[StringComparison]::OrdinalIgnoreCase))
}

function Test-SlotIsolatedPath {
  param([string]$FinalPath,$Anchors)
  return ($FinalPath -match $Anchors.IsoPath1 -or $FinalPath -match $Anchors.IsoPath2)
}

function Read-ProductionMarker {
  # Never throws (design v7 2.0.3): ABSENT | UNREADABLE | INVALID | OK. Opened with ReadWrite|Delete sharing;
  # only a sharing/lock violation is re-read, at most twice (100/200 ms), and the count is reported (review r7 m4).
  param([Parameter(Mandatory=$true)][string]$Path)
  $out=[pscustomobject]@{state='ABSENT';content=$null;retries=0;error=$null}
  for($attempt=0;$attempt -le 2;$attempt++){
    $stream=$null
    try{
      $stream=[IO.File]::Open($Path,[IO.FileMode]::Open,[IO.FileAccess]::Read,([IO.FileShare]::ReadWrite -bor [IO.FileShare]::Delete))
      if($stream.Length -gt 65536){$out.state='INVALID';$out.error='TOO_LARGE';return $out}
      $buffer=New-Object byte[] ([int]$stream.Length);$read=0
      while($read -lt $buffer.Length){$n=$stream.Read($buffer,$read,$buffer.Length-$read);if($n -le 0){break};$read+=$n}
      $text=[Text.UTF8Encoding]::new($false,$true).GetString($buffer,0,$read)
      try{$json=$text|ConvertFrom-Json -ErrorAction Stop}catch{$out.state='INVALID';$out.error='NOT_JSON';return $out}
      if(-not (Test-ProductionMarkerContent $json)){$out.state='INVALID';$out.error='SCHEMA';return $out}
      $out.state='OK';$out.content=$json;return $out
    }catch{
      $k=Get-IoFailureKind $_
      if($k.kind -ceq 'NOTFOUND'){$out.state='ABSENT';return $out}
      if($k.kind -cin @('IO','SHARING')){
        $out.state='UNREADABLE';$out.error='IO_'+$k.hresult
        if($k.kind -cne 'SHARING' -or $attempt -ge 2){return $out}
        $out.retries++;Start-Sleep -Milliseconds (100*[Math]::Pow(2,$attempt))
      }else{$out.state='UNREADABLE';$out.error=$k.type;return $out}
    }finally{if($stream){$stream.Dispose()}}
  }
  return $out
}

function Test-ProductionMarkerContent {
  param($Json)
  try{
    if($Json -isnot [pscustomobject] -or $Json.schema -ne 1){return $false}
    foreach($f in @('production_root','rathena_root','task','receipt','approved_by','created_utc','audit_head_sha256')){if($Json.$f -isnot [string] -or -not $Json.$f){return $false}}
    $db=$Json.db
    if($db -isnot [pscustomobject] -or $db.ip -isnot [string] -or $db.service -isnot [string]){return $false}
    if(-not ($db.port -is [int] -or $db.port -is [long])){return $false}
    foreach($s in @($db.schemas)){if($s -isnot [string]){return $false}}
    foreach($p in @($Json.ports)){if(-not ($p -is [int] -or $p -is [long])){return $false}}
    return (@($Json.ports).Count -gt 0 -and @($db.schemas).Count -gt 0)
  }catch{return $false}
}

function Get-ProductionHostFacts {
  # PA5: production root, production rathena root, production task, production marker. Never throws;
  # a failed query counts as "present" (stricter) and adds HOST_FACT_QUERY_ERROR:<item>.
  param($Anchors=(Get-SlotAnchors))
  $facts=[ordered]@{root=$false;rathena_root=$false;task=$false;marker_state='ABSENT';marker=$null;marker_retries=0;marker_error=$null;query_errors=@();warnings=@()}
  foreach($item in @(@('root',$Anchors.ProductionRoot),@('rathena_root',$Anchors.ProductionRathenaRoot))){
    try{[void][IO.File]::GetAttributes($item[1]);$facts[$item[0]]=$true}
    catch{if((Get-IoFailureKind $_).kind -ceq 'NOTFOUND'){$facts[$item[0]]=$false}else{$facts[$item[0]]=$true;$facts.query_errors+=$item[0]}}
  }
  try{
    $task=Get-ScheduledTask -TaskName $Anchors.ProductionTask -ErrorAction Stop
    $facts.task=[bool]$task
  }catch{
    # "No such task" is recognised by the error category/id (language independent: the message is translated on localized Windows).
    $notFound=($_.CategoryInfo.Category -eq [Management.Automation.ErrorCategory]::ObjectNotFound) -or ($_.FullyQualifiedErrorId -like 'CmdletizationQuery_NotFound*') -or ($_.Exception.Message -match 'No MSFT_ScheduledTask objects found')
    if($_.Exception -isnot [Management.Automation.CommandNotFoundException] -and $notFound){$facts.task=$false}
    else{$facts.task=$true;$facts.query_errors+='task'}
  }
  try{$marker=Read-ProductionMarker -Path $Anchors.ProductionMarker}catch{$marker=[pscustomobject]@{state='UNREADABLE';content=$null;retries=0;error='READER_THREW'}}
  $facts.marker_state=$marker.state;$facts.marker=$marker.content;$facts.marker_retries=$marker.retries;$facts.marker_error=$marker.error
  foreach($q in $facts.query_errors){$facts.warnings+=('HOST_FACT_QUERY_ERROR:'+$q)}
  $facts.production_host=($facts.root -or $facts.rathena_root -or $facts.task -or $facts.marker_state -ne 'ABSENT')
  $facts.marker_lost=(($facts.root -or $facts.rathena_root -or $facts.task) -and $facts.marker_state -ne 'OK')
  if($facts.marker_lost){$facts.warnings+=('PRODUCTION_MARKER_'+$facts.marker_state)}
  return [pscustomobject]$facts
}

function Invoke-SlotHostFacts {
  param($HostFacts,$Anchors)
  try{
    if($HostFacts -is [scriptblock]){$f=& $HostFacts}elseif($null -ne $HostFacts){$f=$HostFacts}else{$f=Get-ProductionHostFacts -Anchors $Anchors}
    if($null -eq $f){throw 'HOST_FACTS_NULL'}
    return $f
  }catch{
    # Unknown host facts are treated as a production host whose marker is unreadable (only stricter).
    return [pscustomobject]@{root=$true;rathena_root=$true;task=$true;marker_state='UNREADABLE';marker=$null;marker_retries=0;marker_error='HOST_FACTS_THREW';
      query_errors=@('root','rathena_root','task');warnings=@('HOST_FACT_QUERY_ERROR:root','HOST_FACT_QUERY_ERROR:rathena_root','HOST_FACT_QUERY_ERROR:task','PRODUCTION_MARKER_UNREADABLE');
      production_host=$true;marker_lost=$true}
  }
}

function Get-SlotIdentityConf {
  # Reads only port/ip/db keys (and the S4 keys) of the map, inter, char and login conf graphs.
  param([string]$RathenaRoot)
  $interKeys=@('use_sql_db');foreach($g in (Get-SlotDbGroups)){$interKeys+=@(($g+'_ip'),($g+'_port'),($g+'_db'))}
  $conf=[ordered]@{
    inter=(Read-RathenaConfGraph -RathenaRoot $RathenaRoot -RootFile 'conf/inter_athena.conf' -Keys $interKeys -Dialect Inter)
    map=(Read-RathenaConfGraph -RathenaRoot $RathenaRoot -RootFile 'conf/map_athena.conf' -Keys @('map_port','char_port','char_ip','console_silent') -Dialect Map)
  }
  foreach($extra in @(@('char','conf/char_athena.conf','Char',@('login_port','char_port')),@('login','conf/login_athena.conf','Login',@('login_port')))){
    if([IO.File]::Exists((Join-Path $RathenaRoot $extra[1]))){$conf[$extra[0]]=Read-RathenaConfGraph -RathenaRoot $RathenaRoot -RootFile $extra[1] -Keys $extra[3] -Dialect $extra[2]}
  }
  return $conf
}

function Get-SlotProductionHits {
  # PA3 (DB targets) and PA4 (ports, char target). Missing keys use Native defaults; unparsable values count as hits.
  param($Conf,$Anchors,$Marker)
  $prodSchemas=@($Anchors.ProductionDb.schemas);$prodPorts=@($Anchors.ProductionPorts)+@($Anchors.RetiredPorts)
  if($Marker){$prodSchemas+=@($Marker.db.schemas);$prodPorts+=@($Marker.ports)+@([int]$Marker.db.port)}
  $hits=[Collections.Generic.List[string]]::new()
  foreach($g in (Get-SlotDbGroups)){
    $ip=Get-RathenaConfValue $Conf.inter ($g+'_ip');$port=Get-RathenaConfValue $Conf.inter ($g+'_port');$db=Get-RathenaConfValue $Conf.inter ($g+'_db')
    $ipValue=if($ip){$ip.value}else{'127.0.0.1'}
    if($ipValue -cne '127.0.0.1'){$hits.Add('PA3:'+$g+'_ip')}
    $portValue=if($port){ConvertTo-RathenaAtoi $port.value}else{3306}
    if($null -eq $portValue -or $portValue -lt 1 -or $portValue -gt 65535 -or $portValue -eq $Anchors.ProductionDb.port -or ($Marker -and $portValue -eq [int]$Marker.db.port)){$hits.Add('PA3:'+$g+'_port')}
    $dbValue=if($db){$db.value.Trim()}else{(Get-SlotDbDefault ($g+'_db'))}
    if(-not $dbValue -or @($prodSchemas|Where-Object {$_ -ieq $dbValue}).Count){$hits.Add('PA3:'+$g+'_db')}
  }
  $portKeys=@(@('map','map_port',5121),@('map','char_port',6121),@('char','login_port',6900),@('char','char_port',6121),@('login','login_port',6900))
  foreach($pk in $portKeys){
    if(-not $Conf.Contains($pk[0])){continue}
    $v=Get-RathenaConfValue $Conf[$pk[0]] $pk[1]
    $n=if($v){ConvertTo-RathenaAtoi $v.value}else{$pk[2]}
    if($null -eq $n -or $n -lt 1 -or $n -gt 65535 -or $prodPorts -contains [int]$n){$hits.Add('PA4:'+$pk[0]+'.'+$pk[1])}
  }
  $charIp=Get-RathenaConfValue $Conf.map 'char_ip'
  if(-not $charIp -or $charIp.value -cne '127.0.0.1'){$hits.Add('PA4:map.char_ip')}
  return $hits
}

function Test-SlotIsolatedConf {
  # I4 2/3: every DB group explicitly 127.0.0.1 / 3308 / test_*; map_port, char_port explicit and non-production; char_ip literal.
  param($Conf,$Anchors)
  $prodPorts=@($Anchors.ProductionPorts)+@($Anchors.RetiredPorts)
  foreach($g in (Get-SlotDbGroups)){
    $ip=Get-RathenaConfValue $Conf.inter ($g+'_ip');$port=Get-RathenaConfValue $Conf.inter ($g+'_port');$db=Get-RathenaConfValue $Conf.inter ($g+'_db')
    if(-not $ip -or $ip.value -cne $Anchors.IsolatedDb.ip){return $false}
    if(-not $port -or (ConvertTo-RathenaAtoi $port.value) -ne $Anchors.IsolatedDb.port){return $false}
    if(-not $db -or $db.value -notmatch $Anchors.IsolatedDb.schema){return $false}
  }
  foreach($k in @('map_port','char_port')){
    $v=Get-RathenaConfValue $Conf.map $k
    if(-not $v){return $false}
    $n=ConvertTo-RathenaAtoi $v.value
    if($null -eq $n -or $prodPorts -contains [int]$n){return $false}
  }
  $charIp=Get-RathenaConfValue $Conf.map 'char_ip'
  return [bool]($charIp -and $charIp.value -ceq '127.0.0.1')
}

function Get-SlotReadFiles {
  # Every file the slot's map would read that identity can see: item_db chain, battle/map/inter conf graphs, exe.
  param([string]$RathenaRoot,$Conf)
  $files=[Collections.Generic.List[string]]::new()
  $items=Get-ItemDbImportList -RathenaRoot $RathenaRoot
  foreach($f in $items.files){$files.Add($f.rel)}
  foreach($f in $items.blocked_files){$files.Add($f)}
  $battle=Read-RathenaConfGraph -RathenaRoot $RathenaRoot -RootFile 'conf/battle_athena.conf' -Keys @() -Dialect Battle
  foreach($f in @($battle.files)+@($battle.blocked_files)){$files.Add($f)}
  foreach($g in $Conf.Values){foreach($f in @($g.files)+@($g.blocked_files)){$files.Add($f)}}
  if([IO.File]::Exists((Join-Path $RathenaRoot 'map-server.exe'))){$files.Add('map-server.exe')}
  return @($files|Select-Object -Unique)
}

function Test-SlotLinkedToProduction {
  # PA2: a read file resolves under the production root, or is the same NTFS file as the production file with the
  # same relative path. The production counterpart is only opened when the slot file has more than one link.
  param([string]$RathenaRoot,[string[]]$Files,$Anchors)
  foreach($rel in $Files){
    $path=Join-Path $RathenaRoot ($rel.Replace('/','\'))
    if(Test-SlotUnder (Get-SlotFinalPath $path) $Anchors.ProductionRoot){return $rel}
    $id=Get-SlotFileIdentity $path
    if($id.links -gt 1){
      $counterpart=Join-Path $Anchors.ProductionRathenaRoot ($rel.Replace('/','\'))
      if([IO.File]::Exists($counterpart) -and (Get-SlotFileIdentity $counterpart).id -eq $id.id){return $rel}
    }
  }
  return $null
}

function Get-SlotOptInPolicy {
  param([string]$RuntimeRoot)
  $path=Join-Path $RuntimeRoot 'itemdb-guard-policy.json'
  $stream=$null
  try{
    $stream=[IO.File]::Open($path,[IO.FileMode]::Open,[IO.FileAccess]::Read,([IO.FileShare]::Read -bor [IO.FileShare]::Delete))
    if($stream.Length -gt 65536){throw 'POLICY_TOO_LARGE'}
    $bytes=[byte[]]::new([int]$stream.Length);$read=0
    while($read -lt $bytes.Length){$n=$stream.Read($bytes,$read,$bytes.Length-$read);if($n -eq 0){throw 'POLICY_SHORT_READ'};$read+=$n}
    $text=[Text.UTF8Encoding]::new($false,$true).GetString($bytes)
    $policy=ConvertFrom-Json -InputObject $text -ErrorAction Stop
    if($policy -isnot [pscustomobject] -or $policy.protected_slot -isnot [bool]){throw 'POLICY_INVALID'}
    return [pscustomobject]@{protected_slot=$policy.protected_slot;policy_warning=$null}
  }catch{
    if((Get-IoFailureKind $_).kind -ceq 'NOTFOUND'){return $null}
    return [pscustomobject]@{protected_slot=$true;policy_warning='POLICY_UNREADABLE_OR_INVALID'}
  }
  finally{if($stream){$stream.Dispose()}}
}

function Complete-SlotIdentity {
  param($Result,$HostFacts,[string]$RuntimeRoot)
  $Result.host=$HostFacts
  $Result.marker_state=$HostFacts.marker_state;$Result.marker_lost=[bool]$HostFacts.marker_lost
  foreach($w in @($HostFacts.warnings)){if($w -and -not $Result.warnings.Contains($w)){$Result.warnings.Add($w)}}
  if($Result.mode -eq 'STRICT'){
    $Result.protected=$true
    $Result.baseline_writable=($Result.reason -in @('PRODUCTION','UNCLASSIFIED') -and -not $Result.marker_lost)
    $Result.baseline_frozen_reason=if($Result.reason -eq 'IDENTITY_ERROR'){'identity_error'}elseif($Result.reason -eq 'IMPERSONATION'){'impersonation'}elseif($Result.marker_lost){'marker_'+$Result.marker_state.ToLowerInvariant()}else{$null}
    $policy=Get-SlotOptInPolicy $RuntimeRoot
    if($policy -and $policy.protected_slot -eq $false){$Result.warnings.Add('POLICY_FIELD_IGNORED:protected_slot')}
  }else{
    $policy=Get-SlotOptInPolicy $RuntimeRoot
    $Result.protected=[bool]($policy -and $policy.protected_slot -eq $true)
    $Result.baseline_writable=$Result.protected
    $Result.baseline_frozen_reason=if($Result.protected){$null}else{'unprotected'}
  }
  # An unreadable policy file only warns (item_db checks fail closed with ITEMDB_POLICY_*). It must not freeze baseline writes:
  # itemdb-policy-install is the repair tool and needs the baseline class (design 2.0.3 / 2.0.8: policy is not an identity condition).
  if($policy -and $policy.policy_warning){$Result.warnings.Add($policy.policy_warning)}
  return [pscustomobject]$Result
}

function Get-MapSlotIdentityCore {
  # Pure decision (design 2.0.4). Tests pass fixture anchors/host facts; production code goes through Resolve-MapSlotIdentity.
  param([Parameter(Mandatory=$true)][string]$RathenaRoot,$Anchors=(Get-SlotAnchors),$HostFacts,[string]$RuntimeRoot)
  if(-not $RuntimeRoot){$RuntimeRoot=Split-Path -Parent ([IO.Path]::GetFullPath($RathenaRoot).TrimEnd('\'))}
  $r=[ordered]@{mode=$null;reason=$null;identity_error=$null;warnings=[Collections.Generic.List[string]]::new();root=$RathenaRoot;final_root=$null;hits=@();linked_file=$null;
    host=$null;marker_state=$null;marker_lost=$false;baseline_writable=$false;baseline_frozen_reason=$null;protected=$false}
  $setError={param($e)$r.mode='STRICT';$r.reason='IDENTITY_ERROR';$r.identity_error=$e.Exception.GetType().Name;$r.warnings.Add('IDENTITY_UNDETERMINED:'+$r.identity_error)}
  # I1 / I1e: physical location. A literal production path decides before any handle is opened.
  $literal=$false
  try{
    $full=[IO.Path]::GetFullPath($RathenaRoot).TrimEnd('\')
    $literal=Test-SlotUnder $full $Anchors.ProductionRoot
    if($literal){$r.mode='STRICT';$r.reason='PRODUCTION'}
    else{
      $final=Get-SlotFinalPath $full;$r.final_root=$final
      $prodFinal=$null;try{if([IO.Directory]::Exists($Anchors.ProductionRoot)){$prodFinal=Get-SlotFinalPath $Anchors.ProductionRoot}}catch{}
      if((Test-SlotUnder $final $Anchors.ProductionRoot) -or ($prodFinal -and (Test-SlotUnder $final $prodFinal))){$r.mode='STRICT';$r.reason='PRODUCTION'}
    }
  }catch{if($literal){$r.mode='STRICT';$r.reason='PRODUCTION'}else{& $setError $_}}
  $conf=$null
  # I2 / I2e: links to production files.
  if(-not $r.mode){
    try{
      $conf=Get-SlotIdentityConf -RathenaRoot $r.final_root
      $linked=Test-SlotLinkedToProduction -RathenaRoot $r.final_root -Files (Get-SlotReadFiles -RathenaRoot $r.final_root -Conf $conf) -Anchors $Anchors
      if($linked){$r.mode='STRICT';$r.reason='PRODUCTION';$r.linked_file=$linked;$r.warnings.Add('SLOT_LINKED_TO_PRODUCTION:'+$linked)}
    }catch{& $setError $_}
  }
  # Host facts are queried only now; they never change a decision already made above.
  $facts=Invoke-SlotHostFacts -HostFacts $HostFacts -Anchors $Anchors
  if(-not $r.mode){
    try{
      $marker=if($facts.marker_state -eq 'OK'){$facts.marker}else{$null}
      $hits=@(Get-SlotProductionHits -Conf $conf -Anchors $Anchors -Marker $marker);$r.hits=$hits
      $faults=@();foreach($g in $conf.Values){$faults+=@($g.faults)}
      $noQueryErrors=(@($facts.query_errors).Count -eq 0)
      if($hits.Count){$r.mode='STRICT';$r.reason=if($facts.production_host){'IMPERSONATION'}else{'UNCLASSIFIED'}}
      else{
        $markerClear=($facts.marker_state -eq 'ABSENT' -or ($facts.marker_state -eq 'OK' -and -not (Test-SlotUnder $r.final_root ([string]$facts.marker.production_root)) -and -not (Test-SlotUnder $r.final_root ([string]$facts.marker.rathena_root))))
        if((Test-SlotIsolatedPath -FinalPath $r.final_root -Anchors $Anchors) -and (Test-SlotIsolatedConf -Conf $conf -Anchors $Anchors) -and $markerClear -and $faults.Count -eq 0){$r.mode='ISOLATED'}
        elseif(-not $facts.production_host -and $noQueryErrors -and $facts.marker_state -eq 'ABSENT' -and $faults.Count -eq 0){$r.mode='DEV'}
        else{$r.mode='STRICT';$r.reason='UNCLASSIFIED'}
      }
      if($faults.Count){$r.warnings.Add('IDENTITY_CONF_FAULT:'+$faults[0])}
    }catch{& $setError $_}
  }
  return Complete-SlotIdentity -Result $r -HostFacts $facts -RuntimeRoot $RuntimeRoot
}

function Resolve-MapSlotIdentity {
  # Production wrapper: constants and host facts come only from code and the system. Never throws.
  param([Parameter(Mandatory=$true)][string]$RathenaRoot)
  try{return Get-MapSlotIdentityCore -RathenaRoot $RathenaRoot}
  catch{
    $r=[ordered]@{mode='STRICT';reason='IDENTITY_ERROR';identity_error=$_.Exception.GetType().Name;warnings=[Collections.Generic.List[string]]::new();root=$RathenaRoot;final_root=$null;hits=@();linked_file=$null;
      host=$null;marker_state='UNREADABLE';marker_lost=$true;baseline_writable=$false;baseline_frozen_reason='identity_error';protected=$true}
    $r.warnings.Add('IDENTITY_UNDETERMINED:'+$r.identity_error)
    return [pscustomobject]$r
  }
}

function Format-SlotIdentity {
  param($Identity)
  $mode=if($Identity.mode -eq 'STRICT'){'STRICT/'+$Identity.reason}else{$Identity.mode}
  $h=$Identity.host
  $hostText=if($h){'root={0},rathena_root={1},task={2}' -f [int][bool]$h.root,[int][bool]$h.rathena_root,[int][bool]$h.task}else{'unknown'}
  $frozen=if($Identity.baseline_writable){'ALLOWED'}else{'FROZEN:'+$Identity.baseline_frozen_reason}
  return ('SLOT_IDENTITY={0} root={1} host={2} marker={3} baseline_writes={4} warnings={5}' -f $mode,$Identity.root,$hostText,$Identity.marker_state,$frozen,(@($Identity.warnings) -join ','))
}

# ---- setup identity (design 2.0.5 / 3.8): never reads the slot's existing conf, secrets, state or policy.
function Get-SetupTemplateConf {
  param($Snapshot,[string]$TemplateRoot)
  $expand={
    param([string]$Name)
    $c=[IO.File]::ReadAllText((Join-Path $TemplateRoot $Name))
    $c=$c.Replace('{{DB_PORT}}',[string]$Snapshot.MariaDbPort).Replace('{{LOGIN_PORT}}',[string]$Snapshot.LoginPort).Replace('{{CHARACTER_PORT}}',[string]$Snapshot.CharacterPort)
    $c=$c.Replace('{{MAP_PORT}}',[string]$Snapshot.MapPort).Replace('{{DB_USER}}',[string]$Snapshot.DatabaseUser).Replace('{{MAIN_DATABASE}}',[string]$Snapshot.MainDatabase)
    $c=$c.Replace('{{LOG_DATABASE}}',[string]$Snapshot.LogDatabase).Replace('{{DB_PASSWORD}}','SETUP_IDENTITY_PLACEHOLDER').Replace('{{INTER_USER}}','SETUP_IDENTITY_PLACEHOLDER').Replace('{{INTER_PASSWORD}}','SETUP_IDENTITY_PLACEHOLDER')
    return $c
  }
  $interKeys=@();foreach($g in (Get-SlotDbGroups)){$interKeys+=@(($g+'_ip'),($g+'_port'),($g+'_db'))}
  return [ordered]@{
    inter=(Read-RathenaConfText -Text (& $expand 'inter_conf.txt') -Keys $interKeys -Dialect Inter -Name 'templates/inter_conf.txt')
    map=(Read-RathenaConfText -Text (& $expand 'map_conf.txt') -Keys @('map_port','char_port','char_ip') -Dialect Map -Name 'templates/map_conf.txt')
    char=(Read-RathenaConfText -Text (& $expand 'char_conf.txt') -Keys @('login_port','char_port') -Dialect Char -Name 'templates/char_conf.txt')
    login=(Read-RathenaConfText -Text (& $expand 'login_conf.txt') -Keys @('login_port') -Dialect Login -Name 'templates/login_conf.txt')
  }
}

function Get-SetupSlotIdentity {
  param([Parameter(Mandatory=$true)]$Snapshot,[Parameter(Mandatory=$true)][string]$ProjectRoot,[Parameter(Mandatory=$true)][string]$RathenaRoot,
    [Parameter(Mandatory=$true)][string]$TemplateRoot,$Anchors=(Get-SlotAnchors),$HostFacts)
  $out=[ordered]@{allowed=$false;mode=$null;reason=$null;identity_error=$null;hits=@();marker_state=$null;host=$null;root=$ProjectRoot;db_port=$Snapshot.MariaDbPort}
  try{
    # U1: physical location of the checkout and of anything already inside its rathena root.
    $projectFinal=Get-SlotFinalPath $ProjectRoot;$rathenaFinal=Get-SlotFinalPath $RathenaRoot
    if((Test-SlotUnder $projectFinal $Anchors.ProductionRoot) -or (Test-SlotUnder $rathenaFinal $Anchors.ProductionRoot) -or
       (Test-SlotUnder ([IO.Path]::GetFullPath($ProjectRoot)) $Anchors.ProductionRoot)){$out.reason='production_slot';return [pscustomobject]$out}
    if([IO.Directory]::Exists($RathenaRoot)){
      $rels=@()
      foreach($sub in @('conf','db')){
        $dir=Join-Path $RathenaRoot $sub
        if([IO.Directory]::Exists($dir)){$rels+=@(Get-ChildItem -LiteralPath $dir -Recurse -File -Force|ForEach-Object {$_.FullName.Substring($RathenaRoot.TrimEnd('\').Length+1).Replace('\','/')})}
      }
      if([IO.File]::Exists((Join-Path $RathenaRoot 'map-server.exe'))){$rels+='map-server.exe'}
      if(Test-SlotLinkedToProduction -RathenaRoot $RathenaRoot -Files $rels -Anchors $Anchors){$out.reason='production_slot';return [pscustomobject]$out}
    }
    $facts=Invoke-SlotHostFacts -HostFacts $HostFacts -Anchors $Anchors;$out.host=$facts;$out.marker_state=$facts.marker_state
    # U-M: a production host without a readable marker never runs setup, whatever the slot.
    if($facts.marker_lost){$out.reason='marker_'+$facts.marker_state.ToLowerInvariant();return [pscustomobject]$out}
    $conf=Get-SetupTemplateConf -Snapshot $Snapshot -TemplateRoot $TemplateRoot
    $marker=if($facts.marker_state -eq 'OK'){$facts.marker}else{$null}
    $hits=[Collections.Generic.List[string]]::new()
    foreach($h in @(Get-SlotProductionHits -Conf $conf -Anchors $Anchors -Marker $marker)){$hits.Add($h)}
    $prodPorts=@($Anchors.ProductionPorts)+@($Anchors.RetiredPorts);if($marker){$prodPorts+=@($marker.ports)}
    $schemas=@($Anchors.ProductionDb.schemas);if($marker){$schemas+=@($marker.db.schemas)}
    if([int]$Snapshot.MariaDbPort -eq $Anchors.ProductionDb.port -or $prodPorts -contains [int]$Snapshot.MariaDbPort){$hits.Add('PA3:snapshot.MariaDbPort')}
    foreach($k in @('MainDatabase','LogDatabase')){$v=([string]$Snapshot.$k).Trim();if(-not $v -or @($schemas|Where-Object {$_ -ieq $v}).Count){$hits.Add('PA3:snapshot.'+$k)}}
    if([string]$Snapshot.MariaDbService -ieq $Anchors.ProductionDb.service -or ($marker -and [string]$Snapshot.MariaDbService -ieq [string]$marker.db.service)){$hits.Add('PA3:snapshot.MariaDbService')}
    foreach($k in @('LoginPort','CharacterPort','MapPort')){if($prodPorts -contains [int]$Snapshot.$k){$hits.Add('PA4:snapshot.'+$k)}}
    $out.hits=@($hits)
    $faults=@();foreach($g in $conf.Values){$faults+=@($g.faults)}
    if($hits.Count){$out.reason='production_target';return [pscustomobject]$out}
    $markerClear=($facts.marker_state -eq 'ABSENT' -and -not $facts.marker_lost) -or ($facts.marker_state -eq 'OK' -and -not (Test-SlotUnder $projectFinal ([string]$marker.production_root)))
    $isoDb=$Anchors.IsolatedDb.schema
    if((Test-SlotIsolatedPath -FinalPath $projectFinal -Anchors $Anchors) -and [int]$Snapshot.MariaDbPort -eq $Anchors.IsolatedDb.port -and
       [string]$Snapshot.MainDatabase -match $isoDb -and [string]$Snapshot.LogDatabase -match $isoDb -and [string]$Snapshot.DatabaseUser -match $isoDb -and
       [string]$Snapshot.MariaDbService -ine $Anchors.ProductionDb.service -and (Test-SlotIsolatedConf -Conf $conf -Anchors $Anchors) -and $markerClear -and $faults.Count -eq 0){
      $out.allowed=$true;$out.mode='ISOLATED';return [pscustomobject]$out
    }
    if(-not $facts.production_host -and @($facts.query_errors).Count -eq 0 -and $facts.marker_state -eq 'ABSENT' -and $faults.Count -eq 0){$out.allowed=$true;$out.mode='DEV';return [pscustomobject]$out}
    $out.reason='unclassified';return [pscustomobject]$out
  }catch{$out.allowed=$false;$out.reason='identity_error';$out.identity_error=$_.Exception.GetType().Name;return [pscustomobject]$out}
}

function Assert-SetupAllowed {
  # First statement of Setup-Stack. -HostFacts is internal (tests only; T17d keeps production callers from passing it).
  param([Parameter(Mandatory=$true)]$Snapshot,[Parameter(Mandatory=$true)][string]$ProjectRoot,[Parameter(Mandatory=$true)][string]$RathenaRoot,
    [Parameter(Mandatory=$true)][string]$TemplateRoot,$HostFacts)
  $identity=Get-SetupSlotIdentity -Snapshot $Snapshot -ProjectRoot $ProjectRoot -RathenaRoot $RathenaRoot -TemplateRoot $TemplateRoot -HostFacts $HostFacts
  if(-not $identity.allowed){throw ('SETUP_REFUSED_PRODUCTION reason={0} root={1} db_port={2}' -f $identity.reason,$ProjectRoot,$Snapshot.MariaDbPort)}
  return $identity
}

function New-SetupTargetSnapshot {
  param($Config)
  return [pscustomobject]@{MariaDbPort=$Config.MariaDbPort;MainDatabase=$Config.MainDatabase;LogDatabase=$Config.LogDatabase;DatabaseUser=$Config.DatabaseUser;
    MariaDbService=$Config.MariaDbService;LoginPort=$Config.LoginPort;CharacterPort=$Config.CharacterPort;MapPort=$Config.MapPort}
}

# ---- production marker (design 2.0.3). Written only by restart-map production-marker-install (and its -Repair).
function New-ProductionMarkerContent {
  # Content comes only from the 2.0.2 constants (review r7 m3): deleting the marker can never relax identity.
  param([string]$Receipt,[string]$ApprovedBy,[string]$AuditHead,$Anchors=(Get-SlotAnchors))
  return [ordered]@{schema=1;production_root=$Anchors.ProductionRoot;rathena_root=$Anchors.ProductionRathenaRoot
    db=[ordered]@{ip=$Anchors.ProductionDb.ip;port=$Anchors.ProductionDb.port;schemas=@($Anchors.ProductionDb.schemas);service=$Anchors.ProductionDb.service}
    ports=@($Anchors.ProductionPorts);task=$Anchors.ProductionTask;receipt=$Receipt;approved_by=$ApprovedBy
    created_utc=[datetime]::UtcNow.ToString('o');audit_head_sha256=$AuditHead}
}

function Get-ProductionMarkerAclSpec {
  $sid={param($s)[Security.Principal.SecurityIdentifier]::new($s)}
  return @{system=(& $sid 'S-1-5-18');admins=(& $sid 'S-1-5-32-544');everyone=(& $sid 'S-1-1-0')}
}

function Set-ProductionMarkerAcl {
  # No inheritance; SYSTEM and Administrators full control; Everyone read. The marker holds no secret, it only must not be written.
  param([string]$Path,[switch]$Directory)
  $s=Get-ProductionMarkerAclSpec
  if($Directory){$acl=[Security.AccessControl.DirectorySecurity]::new()}else{$acl=[Security.AccessControl.FileSecurity]::new()}
  $acl.SetAccessRuleProtection($true,$false)
  $acl.SetOwner($s.admins)
  $inherit=if($Directory){[Security.AccessControl.InheritanceFlags]'ContainerInherit,ObjectInherit'}else{[Security.AccessControl.InheritanceFlags]::None}
  $read=if($Directory){[Security.AccessControl.FileSystemRights]::ReadAndExecute}else{[Security.AccessControl.FileSystemRights]::Read}
  foreach($rule in @(@($s.system,[Security.AccessControl.FileSystemRights]::FullControl),@($s.admins,[Security.AccessControl.FileSystemRights]::FullControl),@($s.everyone,$read))){
    $acl.AddAccessRule([Security.AccessControl.FileSystemAccessRule]::new($rule[0],$rule[1],$inherit,[Security.AccessControl.PropagationFlags]::None,[Security.AccessControl.AccessControlType]::Allow))
  }
  if($Directory){[IO.Directory]::SetAccessControl($Path,$acl)}else{[IO.File]::SetAccessControl($Path,$acl)}
}

function Test-ProductionMarkerAcl {
  # Review r7 m7: owner must be Administrators or SYSTEM, inheritance off, and only SYSTEM/Administrators may write.
  param([string]$Path,[switch]$Directory)
  $issues=@()
  try{
    $acl=if($Directory){[IO.Directory]::GetAccessControl($Path)}else{[IO.File]::GetAccessControl($Path)}
    $s=Get-ProductionMarkerAclSpec
    $owner=$acl.GetOwner([Security.Principal.SecurityIdentifier])
    if($owner -ne $s.admins -and $owner -ne $s.system){$issues+='owner'}
    if(-not $acl.AreAccessRulesProtected){$issues+='inherited'}
    $write=[Security.AccessControl.FileSystemRights]'WriteData,AppendData,WriteExtendedAttributes,WriteAttributes,Delete,DeleteSubdirectoriesAndFiles,ChangePermissions,TakeOwnership'
    foreach($rule in $acl.GetAccessRules($true,$true,[Security.Principal.SecurityIdentifier])){
      if($rule.AccessControlType -ne 'Allow'){continue}
      if($rule.IdentityReference -in @($s.system,$s.admins)){continue}
      if(([int]$rule.FileSystemRights -band [int]$write) -ne 0){$issues+=('writer:'+$rule.IdentityReference.Value)}
    }
  }catch{$issues+=('unreadable:'+$_.Exception.GetType().Name)}
  return [pscustomobject]@{ok=($issues.Count -eq 0);issues=$issues}
}

function New-ProductionMarker {
  # Internal writer. Production callers never pass -Path (T17d); tests write fixture markers only.
  param([Parameter(Mandatory=$true)]$Content,[string]$Path=(Get-SlotAnchors).ProductionMarker)
  $dir=Split-Path -Parent $Path
  if(-not [IO.Directory]::Exists($dir)){[IO.Directory]::CreateDirectory($dir)|Out-Null;Set-ProductionMarkerAcl -Path $dir -Directory}
  $pending=$Path+'.'+[guid]::NewGuid().ToString('N')+'.pending'
  try{
    [IO.File]::WriteAllText($pending,($Content|ConvertTo-Json -Depth 6),[Text.UTF8Encoding]::new($false))
    Set-ProductionMarkerAcl -Path $pending
    [IO.File]::Move($pending,$Path)
    [IO.File]::SetAttributes($Path,[IO.FileAttributes]::ReadOnly)
  }finally{if([IO.File]::Exists($pending)){[IO.File]::Delete($pending)}}
}
