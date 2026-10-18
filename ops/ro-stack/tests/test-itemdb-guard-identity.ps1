[CmdletBinding()]
param([string]$LibraryRoot,[string]$EvidencePath)
# I-41 slot identity matrix (design 2.0.4, 6.1 T29 rows 1-16 and 25-37 for map identity; setup rows live in the ro-stack/setup suite).
# Pure decision function with fixture anchors and host facts: the real host, scheduler and ProgramData are never queried.
$ErrorActionPreference='Stop'
if(-not $LibraryRoot){$LibraryRoot=Split-Path -Parent $PSScriptRoot}
$results=[Collections.Generic.List[object]]::new()
function Require([bool]$Condition,[string]$Message){if(-not $Condition){throw $Message}}
function Case([string]$Name,[scriptblock]$Check){
  try{& $Check;$results.Add([pscustomobject]@{name=$Name;passed=$true;error=$null})}
  catch{$results.Add([pscustomobject]@{name=$Name;passed=$false;error=$_.Exception.Message;at=$_.ScriptStackTrace})}
}
. (Join-Path $PSScriptRoot 'itemdb-guard-fixture.lib.ps1')
$roots=[Collections.Generic.List[string]]::new()
try{
  function Get-ScheduledTask {throw 'TEST_MUST_NOT_QUERY_REAL_TASK'}
  . (Join-Path $LibraryRoot 'itemdb-guard.lib.ps1')
  function Put([string]$Path,[string]$Text){[IO.Directory]::CreateDirectory((Split-Path -Parent $Path))|Out-Null;[IO.File]::WriteAllText($Path,$Text,[Text.UTF8Encoding]::new($false))}
  function Host([string]$State='ABSENT',[bool]$Present=$true,[object]$Marker=$null){
    # Same shape as Get-ProductionHostFacts, including the warning it adds when a production host has lost its marker.
    $lost=($Present -and $State -ne 'OK')
    [pscustomobject]@{root=$Present;rathena_root=$Present;task=$Present;marker_state=$State;marker=$Marker;marker_retries=0;query_errors=@();warnings=@($(if($lost){'PRODUCTION_MARKER_'+$State}));production_host=($Present -or $State -ne 'ABSENT');marker_lost=$lost}
  }
  $base=New-GuardFixtureRoot;$roots.Add($base)
  $anchors=Get-SlotAnchors
  $anchors.ProductionRoot=Join-Path $base 'fictional-production'
  $anchors.ProductionRathenaRoot=Join-Path $anchors.ProductionRoot 'rathena'
  $anchors.ProductionMarker=Join-Path $base 'marker.json'
  $header="Header:`n  Type: ITEM_DB`n  Version: 3`n"
  function Write-Tree([string]$Root,[hashtable]$Inter=@{},[string]$MapConf="map_port: 49161`nchar_port: 49162`nchar_ip: 127.0.0.1`nconsole_silent: 0`n",[string]$InterExtra='',[switch]$ProductionLike){
    Put (Join-Path $Root 'db/item_db.yml') ($header+"Footer:`n  Imports:`n    - Path: db/re/item_db_usable.yml`n")
    Put (Join-Path $Root 'db/re/item_db_usable.yml') ($header+"Body:`n  - Id: 500`n    AegisName: A`n    Name: A`n")
    $i="use_sql_db: no`n"
    foreach($g in @('map_server','log_db','char_server','login_server','ipban_db','web_server')){
      $ip='127.0.0.1';$port='3308';$db='test_matrix'
      if($ProductionLike){$port='3307';$db='ragnarok'}
      if($Inter.ContainsKey($g+'_ip')){$ip=$Inter[$g+'_ip']};if($Inter.ContainsKey($g+'_port')){$port=$Inter[$g+'_port']};if($Inter.ContainsKey($g+'_db')){$db=$Inter[$g+'_db']}
      if($Inter.ContainsKey($g+'_skip_db')){continue}
      $i+=($g+"_ip: "+$ip+"`n"+$g+"_port: "+$port+"`n"+$g+"_db: "+$db+"`n")
    }
    Put (Join-Path $Root 'conf/inter_athena.conf') ($i+$InterExtra)
    Put (Join-Path $Root 'conf/map_athena.conf') $MapConf
    Put (Join-Path $Root 'conf/battle_athena.conf') "item_db_health_mode: 0`n"
    Put (Join-Path $Root 'map-server.exe') 'fixture'
  }
  # a fictional production tree (kept inside the fixture) for the path/link rows
  Write-Tree $anchors.ProductionRathenaRoot -ProductionLike -MapConf "map_port: 5122`nchar_port: 6122`nchar_ip: 127.0.0.1`n"
  $slotCount=0
  function New-Slot([switch]$ProductionLike,[hashtable]$Inter=@{},[string]$MapConf="map_port: 49161`nchar_port: 49162`nchar_ip: 127.0.0.1`nconsole_silent: 0`n",[string]$InterExtra=''){
    $script:slotCount++
    $r=Join-Path $base ('slot'+$script:slotCount+'\.local\ro-stack\rathena')
    Write-Tree $r -Inter $Inter -MapConf $MapConf -InterExtra $InterExtra -ProductionLike:$ProductionLike
    return $r
  }
  function Id($rathena,$hostFacts=$null){
    if($null -eq $hostFacts){$hostFacts=Host}
    return Get-MapSlotIdentityCore -RathenaRoot $rathena -Anchors $anchors -HostFacts $hostFacts -RuntimeRoot (Join-Path (Split-Path -Parent $rathena) 'state-none')
  }
  function Expect($id,[string]$Mode,[string]$Reason,[string]$Label){
    Require ($id.mode -ceq $Mode -and ([string]$id.reason) -ceq $Reason) ($Label+': got '+$id.mode+'/'+$id.reason+' hits='+($id.hits -join ',')+' warn='+($id.warnings -join ','))
  }

  Case 'T29-1 production path -> STRICT/PRODUCTION, conf not read' { Expect (Id $anchors.ProductionRathenaRoot) STRICT PRODUCTION 'row 1' }
  Case 'T29-2 case change, trailing slash and .. still resolve to production' {
    $p=$anchors.ProductionRathenaRoot
    foreach($v in @($p.ToUpperInvariant(),($p+'\'),(Join-Path $p '..\rathena'),(Join-Path $p 'db\..'))){Expect (Id $v) STRICT PRODUCTION ('row 2 '+$v)}
  }
  Case 'T29-3 a junction pointing at the production rathena is production' {
    $link=Join-Path $base 'junction-slot';& cmd.exe /c mklink /J $link $anchors.ProductionRathenaRoot|Out-Null
    try{Expect (Id $link) STRICT PRODUCTION 'row 3'}finally{& cmd.exe /c rmdir $link|Out-Null}
  }
  Case 'T29-4 only db/re being a junction into production makes the slot production-linked' {
    $r=New-Slot;$re=Join-Path $r 'db\re'
    Put (Join-Path $anchors.ProductionRathenaRoot 'db/re/item_db_usable.yml') ($header+"Body:`n  - Id: 500`n    AegisName: A`n    Name: A`n")
    [IO.Directory]::Delete($re,$true);& cmd.exe /c mklink /J $re (Join-Path $anchors.ProductionRathenaRoot 'db\re')|Out-Null
    try{Expect (Id $r) STRICT PRODUCTION 'row 4'}finally{& cmd.exe /c rmdir $re|Out-Null}
  }
  Case 'T29-5 a chain file that is a hard link of the production file is production' {
    $r=New-Slot;$f=Join-Path $r 'db\re\item_db_usable.yml';[IO.File]::Delete($f)
    Put (Join-Path $anchors.ProductionRathenaRoot 'db/re/item_db_usable.yml') ($header+"Body:`n  - Id: 500`n    AegisName: A`n    Name: A`n")
    & cmd.exe /c mklink /H $f (Join-Path $anchors.ProductionRathenaRoot 'db\re\item_db_usable.yml')|Out-Null
    Require ([IO.File]::Exists($f)) 'hard link could not be created in the fixture'
    Expect (Id $r) STRICT PRODUCTION 'row 5'
  }
  Case 'T29-6 production host, other checkout, template conf (3307/5122) -> IMPERSONATION' {
    $r=New-Slot -ProductionLike -MapConf "map_port: 5122`nchar_port: 6122`nchar_ip: 127.0.0.1`n"
    $id=Id $r;Expect $id STRICT IMPERSONATION 'row 6'
    Require ($id.protected -and -not $id.baseline_writable -and $id.baseline_frozen_reason -ceq 'impersonation') ('impersonation must freeze the baseline: '+$id.baseline_writable+'/'+$id.baseline_frozen_reason)
  }
  Case 'T29-7a production host, isolated path, isolated conf -> ISOLATED (not protected without opt-in)' {
    $id=Id (New-Slot);Expect $id ISOLATED '' 'row 7a';Require (-not $id.protected) 'isolated slot protected without opt-in'
  }
  Case 'T29-7b production host, path outside the isolated roots, isolated conf -> STRICT/UNCLASSIFIED' {
    $saved1=$anchors.IsoPath1;$saved2=$anchors.IsoPath2
    $anchors.IsoPath1='^NEVER$';$anchors.IsoPath2='^NEVER$'
    try{Expect (Id (New-Slot)) STRICT UNCLASSIFIED 'row 7b'}finally{$anchors.IsoPath1=$saved1;$anchors.IsoPath2=$saved2}
  }
  Case 'T29-8/9/16 production DB targets in an isolated-looking slot -> IMPERSONATION (explicit and defaulted)' {
    Expect (Id (New-Slot -Inter @{log_db_port='3307'})) STRICT IMPERSONATION 'row 8'
    Expect (Id (New-Slot -Inter @{map_server_db='ragnarok'})) STRICT IMPERSONATION 'row 9'
    Expect (Id (New-Slot -Inter @{map_server_db='RAGNAROK'})) STRICT IMPERSONATION 'row 9 (schema names are case-insensitive)'
    $r=New-Slot -Inter @{map_server_skip_db=$true;log_db_skip_db=$true}
    $i=[IO.File]::ReadAllText((Join-Path $r 'conf\inter_athena.conf'))
    Put (Join-Path $r 'conf/inter_athena.conf') (($i -split "`n"|Where-Object {$_ -notmatch '^(map_server_(port|db)|log_db_db)'}) -join "`n")
    Expect (Id $r) STRICT IMPERSONATION 'row 16 (defaults 3306/ragnarok)'
  }
  Case 'T29-10 missing log_db_db is not explicit -> STRICT/UNCLASSIFIED' {
    $r=New-Slot;$i=[IO.File]::ReadAllText((Join-Path $r 'conf\inter_athena.conf'))
    Put (Join-Path $r 'conf/inter_athena.conf') (($i -split "`n"|Where-Object {$_ -notmatch '^log_db_db'}) -join "`n")
    Expect (Id $r) STRICT UNCLASSIFIED 'row 10'
  }
  Case 'T29-11/11b/12 non-production host: template conf is UNCLASSIFIED, plain dev conf is DEV; production host with DB 3309 is UNCLASSIFIED' {
    $saved1=$anchors.IsoPath1;$saved2=$anchors.IsoPath2;$anchors.IsoPath1='^NEVER$';$anchors.IsoPath2='^NEVER$'
    try{
      Expect (Id (New-Slot -ProductionLike) (Host ABSENT $false)) STRICT UNCLASSIFIED 'row 11'
      $dev=New-Slot -Inter @{map_server_port='3309';log_db_port='3309';char_server_port='3309';login_server_port='3309';ipban_db_port='3309';web_server_port='3309';map_server_db='devdb';log_db_db='devdb';char_server_db='devdb';login_server_db='devdb';ipban_db_db='devdb';web_server_db='devdb'} -MapConf "map_port: 7001`nchar_port: 7002`nchar_ip: 127.0.0.1`n"
      Expect (Id $dev (Host ABSENT $false)) DEV '' 'row 11b'
      Expect (Id $dev (Host ABSENT $true)) STRICT UNCLASSIFIED 'row 12'
    }finally{$anchors.IsoPath1=$saved1;$anchors.IsoPath2=$saved2}
  }
  Case 'T29-13 RO_RUNTIME_MODE and TEMP/TMP never relax identity' {
    $oldMode=$env:RO_RUNTIME_MODE;$oldTemp=$env:TEMP;$oldTmp=$env:TMP
    try{
      $env:RO_RUNTIME_MODE='isolated-test'
      Expect (Id $anchors.ProductionRathenaRoot) STRICT PRODUCTION 'row 13'
      $saved1=$anchors.IsoPath1;$saved2=$anchors.IsoPath2;$anchors.IsoPath1='^NEVER$';$anchors.IsoPath2='^NEVER$'
      $env:TEMP=$base;$env:TMP=$base
      try{Expect (Id (New-Slot)) STRICT UNCLASSIFIED 'row 13b'}finally{$anchors.IsoPath1=$saved1;$anchors.IsoPath2=$saved2}
    }finally{$env:RO_RUNTIME_MODE=$oldMode;$env:TEMP=$oldTemp;$env:TMP=$oldTmp}
  }
  Case 'T29-15 a host-fact query that throws is a production fact with a warning, never IDENTITY_ERROR' {
    function Get-ScheduledTask {throw [InvalidOperationException]::new('task query denied')}
    try{$f=Get-ProductionHostFacts -Anchors $anchors}finally{function Get-ScheduledTask {throw 'TEST_MUST_NOT_QUERY_REAL_TASK'}}
    Require ($f.task -and @($f.query_errors) -contains 'task' -and @($f.warnings) -contains 'HOST_FACT_QUERY_ERROR:task') 'query error not reported as production fact'
    Require ($f.marker_lost -and @($f.warnings) -contains 'PRODUCTION_MARKER_ABSENT') 'a production host without a marker must carry the marker warning'
    $id=Get-MapSlotIdentityCore -RathenaRoot (New-Slot) -Anchors $anchors -HostFacts $f -RuntimeRoot $base
    Require ($id.reason -cne 'IDENTITY_ERROR' -and @($id.warnings) -contains 'HOST_FACT_QUERY_ERROR:task') 'host query error became an identity error'
  }
  Case 'T29-25 marker INVALID with an isolated slot: STRICT/UNCLASSIFIED with the marker warning' {
    $id=Id (New-Slot) (Host INVALID)
    Expect $id STRICT UNCLASSIFIED 'row 25'
    Require ($id.marker_state -ceq 'INVALID' -and @($id.warnings) -contains 'PRODUCTION_MARKER_INVALID') 'marker state/warning missing'
  }
  Case 'T29-6b with a valid marker only PRODUCTION and UNCLASSIFIED may write the baseline; IMPERSONATION never' {
    $marker=[pscustomobject]@{schema=1;production_root=$anchors.ProductionRoot;rathena_root=$anchors.ProductionRathenaRoot;task='GhostIslandRO-CanonicalMap';ports=@(5122);db=[pscustomobject]@{ip='127.0.0.1';port=3307;schemas=@('ragnarok');service='GhostIslandROMariaDB'}}
    $ok=Host OK $true $marker
    $imp=Id (New-Slot -ProductionLike -MapConf "map_port: 5122`nchar_port: 6122`nchar_ip: 127.0.0.1`n") $ok
    Expect $imp STRICT IMPERSONATION 'row 6b'
    Require (-not $imp.marker_lost -and -not $imp.baseline_writable -and $imp.baseline_frozen_reason -ceq 'impersonation') ('impersonation with an intact marker: writable='+$imp.baseline_writable+' reason='+$imp.baseline_frozen_reason)
    $prod=Id $anchors.ProductionRathenaRoot $ok
    Expect $prod STRICT PRODUCTION 'row 1b'
    Require ($prod.baseline_writable -and -not $prod.baseline_frozen_reason) 'production with an intact marker must keep a writable baseline'
  }
  Case 'T29-2b the literal production-path match ignores case even when the production tree does not exist on disk' {
    $saved=$anchors.ProductionRoot;$savedR=$anchors.ProductionRathenaRoot
    $anchors.ProductionRoot=Join-Path $base 'never-created-production';$anchors.ProductionRathenaRoot=Join-Path $anchors.ProductionRoot 'rathena'
    try{
      Require (-not [IO.Directory]::Exists($anchors.ProductionRoot)) 'fixture production root must not exist'
      foreach($v in @($anchors.ProductionRathenaRoot,$anchors.ProductionRathenaRoot.ToUpperInvariant(),$anchors.ProductionRathenaRoot.ToLowerInvariant())){Expect (Id $v) STRICT PRODUCTION ('row 2b '+$v)}
    }finally{$anchors.ProductionRoot=$saved;$anchors.ProductionRathenaRoot=$savedR}
  }
  Case 'T29-2c an unreadable or invalid policy file warns but never freezes baseline writes (itemdb-policy-install must be able to replace it)' {
    $marker=[pscustomobject]@{schema=1;production_root=$anchors.ProductionRoot;rathena_root=$anchors.ProductionRathenaRoot;task='GhostIslandRO-CanonicalMap';ports=@(5122);db=[pscustomobject]@{ip='127.0.0.1';port=3307;schemas=@('ragnarok');service='GhostIslandROMariaDB'}}
    $ok=Host OK $true $marker
    foreach($case in @(@{n='production';slot={$anchors.ProductionRathenaRoot}},@{n='isolated opt-in';slot={New-Slot}})){
      $rathena=& $case.slot
      $runtime=Join-Path $base ('policy-runtime-'+[guid]::NewGuid().ToString('N'));[IO.Directory]::CreateDirectory($runtime)|Out-Null
      Put (Join-Path $runtime 'itemdb-guard-policy.json') '{ not json at all'
      $id=Get-MapSlotIdentityCore -RathenaRoot $rathena -Anchors $anchors -HostFacts $ok -RuntimeRoot $runtime
      Require (@($id.warnings) -contains 'POLICY_UNREADABLE_OR_INVALID') ($case.n+': no policy warning: '+($id.warnings -join ','))
      Require ($id.baseline_writable -eq $true -and -not $id.baseline_frozen_reason) ($case.n+': baseline frozen by an invalid policy file: '+$id.baseline_frozen_reason)
      Require ($id.protected -eq $true) ($case.n+': an invalid policy file must keep the slot protected (fail closed)')
    }
  }
  Case 'T29-26 valid marker but production root gone and task absent: still a production host' {
    $marker=[pscustomobject]@{schema=1;production_root=$anchors.ProductionRoot;rathena_root=$anchors.ProductionRathenaRoot;task='GhostIslandRO-CanonicalMap';ports=@(5122);db=[pscustomobject]@{ip='127.0.0.1';port=3307;schemas=@('ragnarok');service='GhostIslandROMariaDB'}}
    $h=Host OK $false $marker;$h.production_host=$true
    $id=Id (New-Slot) $h;Require ($id.marker_state -ceq 'OK' -and -not $id.marker_lost) 'marker OK state lost'
    Require ($h.production_host) 'fixture should be a production host via the marker'
  }
  Case 'T29-27 an exception inside any decision stage becomes STRICT/IDENTITY_ERROR with a warning and a frozen baseline' {
    $slot=New-Slot
    $stages=@(
      @{n='PA1 final path';f={function Get-SlotFinalPath {throw [IO.IOException]::new('final path denied')}}},
      @{n='PA2 conf graph';f={function Get-SlotIdentityConf {throw [UnauthorizedAccessException]::new('conf graph denied')}}},
      @{n='PA2 file id';f={function Get-SlotFileIdentity {throw [IO.IOException]::new('file id denied')}}},
      @{n='I3-I5 isolated test';f={function Test-SlotIsolatedConf {throw [InvalidOperationException]::new('regex stage failed')}}}
    )
    foreach($st in $stages){
      $id=& {
        . $st.f
        # Nested scope: the override lives only for this one decision.
        Id $slot
      }
      Expect $id STRICT IDENTITY_ERROR ('row 27 '+$st.n)
      Require ($id.identity_error -and @($id.warnings|Where-Object {$_ -like 'IDENTITY_UNDETERMINED:*'}).Count -eq 1 -and -not $id.baseline_writable -and $id.protected) ('row 27 fields '+$st.n)
    }
    $bad=Id ((Join-Path $base 'slot-bad')+[char]0+'x')
    Expect $bad STRICT IDENTITY_ERROR 'row 27 invalid path'
    $r=New-Slot;[IO.File]::Delete((Join-Path $r 'conf\map_athena.conf'));[IO.Directory]::CreateDirectory((Join-Path $r 'conf\map_athena.conf'))|Out-Null
    $d=Id $r;Require ($d.mode -ceq 'STRICT' -and -not $d.baseline_writable) 'an unreadable conf must never relax the identity'
  }
  Case 'T29-28 conf cutting rules: inter keeps comments, map strips them, renewal- prefix, leading space' {
    Expect (Id (New-Slot -Inter @{map_server_db='test_a // x'})) STRICT UNCLASSIFIED 'row 28.1'
    Expect (Id (New-Slot -MapConf "map_port: 5122 // old`nchar_port: 49162`nchar_ip: 127.0.0.1`n")) STRICT IMPERSONATION 'row 28.2'
    Expect (Id (New-Slot -InterExtra "renewal-map_server_db: ragnarok`n")) STRICT IMPERSONATION 'row 28.3'
    Expect (Id (New-Slot -InterExtra " map_server_port: 3307`n")) STRICT UNCLASSIFIED 'row 28.4'
  }
  Case 'T29-31 a non-loopback map_server_ip is a production-class DB target on a production host' {
    Expect (Id (New-Slot -Inter @{map_server_ip='10.0.0.5'})) STRICT IMPERSONATION 'row 31'
  }
  Case 'T29-32/33/34 production path with unreadable/invalid/absent marker: STRICT/PRODUCTION, frozen baseline; isolated slot unaffected by an absent marker' {
    foreach($s in @('UNREADABLE','INVALID','ABSENT')){
      $id=Id $anchors.ProductionRathenaRoot (Host $s)
      Expect $id STRICT PRODUCTION ('row 32-34 '+$s)
      Require ($id.marker_state -ceq $s -and $id.marker_lost -and -not $id.baseline_writable -and -not $id.identity_error -and @($id.warnings) -contains ('PRODUCTION_MARKER_'+$s)) ('marker fields '+$s)
    }
    $iso=Id (New-Slot) (Host ABSENT)
    Expect $iso ISOLATED '' 'row 34 isolated unaffected';Require $iso.marker_lost 'marker loss not flagged'
  }
  Case 'T29-35 key names are case-insensitive: inter MAP_SERVER_PORT, map Map_Port, Renewal-Map_Server_DB' {
    Expect (Id (New-Slot -InterExtra "MAP_SERVER_PORT: 3307`n")) STRICT IMPERSONATION 'row 35.1'
    Expect (Id (New-Slot -MapConf "Map_Port: 5122`nchar_port: 49162`nchar_ip: 127.0.0.1`n")) STRICT IMPERSONATION 'row 35.2'
    Expect (Id (New-Slot -InterExtra "Renewal-Map_Server_DB: ragnarok`n")) STRICT IMPERSONATION 'row 35.3'
  }
  Case 'T29-36 char_ip must be the literal 127.0.0.1: other address, missing, and localhost are production-class' {
    Expect (Id (New-Slot -MapConf "map_port: 49161`nchar_port: 49162`nchar_ip: 10.0.0.5`n")) STRICT IMPERSONATION 'row 36.1'
    Expect (Id (New-Slot -MapConf "map_port: 49161`nchar_port: 49162`n")) STRICT IMPERSONATION 'row 36.2'
    Expect (Id (New-Slot -MapConf "map_port: 49161`nchar_port: 49162`nchar_ip: localhost`n")) STRICT IMPERSONATION 'row 36.3'
  }
  Case 'T29-37 production path with every host query throwing: PA1 decided first, no identity error' {
    $id=Get-MapSlotIdentityCore -RathenaRoot $anchors.ProductionRathenaRoot -Anchors $anchors -HostFacts {throw 'everything is denied'} -RuntimeRoot $base
    Expect $id STRICT PRODUCTION 'row 37'
    Require (-not $id.identity_error -and -not $id.baseline_writable -and $id.marker_lost) 'row 37 fields'
  }
}finally{
  foreach($r in $roots){try{Remove-GuardFixtureRoot $r}catch{}}
  $failed=@($results|Where-Object {-not $_.passed})
  $doc=[ordered]@{suite='itemdb-identity';scope='Component subset, not T1-T38 acceptance';passed=@($results|Where-Object passed).Count;failed=$failed.Count;cases=$results}
  if($EvidencePath){[IO.File]::WriteAllText($EvidencePath,($doc|ConvertTo-Json -Depth 6),[Text.UTF8Encoding]::new($false))}
  $doc|ConvertTo-Json -Depth 6
  if($failed.Count){exit 1}
}
