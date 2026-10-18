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
function Put([string]$Rel,[string]$Text){
  $p=Join-Path $root $Rel
  [IO.Directory]::CreateDirectory((Split-Path -Parent $p))|Out-Null
  [IO.File]::WriteAllText($p,$Text,[Text.UTF8Encoding]::new($false))
}
function Host-Fixture([string]$State='ABSENT',[bool]$Present=$true){
  [pscustomobject]@{root=$Present;rathena_root=$Present;task=$Present;marker_state=$State;marker=$null;marker_retries=0;query_errors=@();warnings=@();production_host=($Present -or $State -ne 'ABSENT');marker_lost=($Present -and $State -ne 'OK')}
}
try{
  Case 'foundation modules exist and import without host queries' {
    foreach($name in @('slot-identity.lib.ps1','rathena-conf.lib.ps1','itemdb-guard.lib.ps1')){
      Require ([IO.File]::Exists((Join-Path $LibraryRoot $name))) ('missing module: '+$name)
    }
  }
  if(@($results|Where-Object {-not $_.passed}).Count -eq 0){
    # Stub every host-fact query used by these tests; never read the production marker or conf.
    function Get-ScheduledTask {throw 'TEST_MUST_NOT_QUERY_REAL_TASK'}
    . (Join-Path $LibraryRoot 'itemdb-guard.lib.ps1')
    $header="Header:`n  Type: ITEM_DB`n  Version: 3`n"
    Put 'db/item_db.yml' ($header+"Footer:`n  Imports:`n    - Path: db/re/item_db_usable.yml`n    - Path: db/re/item_db_equip.yml`n    - Path: db/re/item_db_etc.yml`n")
    $index=500
    foreach($kind in @('usable','equip','etc')){
      Put ('db/re/item_db_'+$kind+'.yml') ($header+"Body:`n  - Id: $index`n    AegisName: Item_$index`n    Name: Item $index`n")
      $index++
    }
    $inter="use_sql_db: no`n"
    foreach($g in @('map_server','log_db','char_server','login_server','ipban_db','web_server')){$inter+="${g}_ip: 127.0.0.1`n${g}_port: 3308`n${g}_db: test_guard`n"}
    Put 'conf/inter_athena.conf' $inter
    Put 'conf/map_athena.conf' "map_port: 49161`nchar_port: 49162`nchar_ip: 127.0.0.1`nconsole_silent: 0`n"
    Put 'conf/battle_athena.conf' "item_db_health_mode: 2`nimport: conf/extra.conf`n"
    Put 'conf/extra.conf' "item_db_required_files: db/re/item_db_usable.yml,db/re/item_db_equip.yml,db/re/item_db_etc.yml`n"
    # All physical counterparts are inside the fixture, never under the real production tree.
    $anchors=Get-SlotAnchors
    $anchors.ProductionRoot=Join-Path $root 'fictional-production'
    $anchors.ProductionRathenaRoot=Join-Path $anchors.ProductionRoot 'rathena'
    $anchors.ProductionMarker=Join-Path $root 'marker.json'
    $runtime=Join-Path $root 'state'
    Case 'T29 isolated path and explicit isolated targets' {
      $id=Get-MapSlotIdentityCore -RathenaRoot $root -RuntimeRoot $runtime -Anchors $anchors -HostFacts (Host-Fixture)
      Require ($id.mode -eq 'ISOLATED' -and -not $id.protected) ($id|ConvertTo-Json -Depth 5 -Compress)
    }
    foreach($state in @('ABSENT','UNREADABLE','INVALID')){
      Case ('T29 production precedes host failure '+$state) {
        $id=Get-MapSlotIdentityCore -RathenaRoot $anchors.ProductionRathenaRoot -RuntimeRoot $runtime -Anchors $anchors -HostFacts (Host-Fixture $state)
        Require ($id.mode -eq 'STRICT' -and $id.reason -eq 'PRODUCTION' -and -not $id.identity_error) 'production identity changed'
        Require ($id.protected -and -not $id.baseline_writable) 'missing marker did not freeze baseline'
      }
    }
    Case 'T29 PA1 decision survives throwing host facts' {
      $id=Get-MapSlotIdentityCore -RathenaRoot $anchors.ProductionRathenaRoot -RuntimeRoot $runtime -Anchors $anchors -HostFacts {throw 'host query denied'}
      Require ($id.reason -eq 'PRODUCTION' -and -not $id.identity_error -and -not $id.baseline_writable) 'host failure replaced PA1'
    }
    foreach($state in @('UNREADABLE','INVALID')){
      Case ('T29 unreadable marker cannot relax '+$state) {
        $id=Get-MapSlotIdentityCore -RathenaRoot $root -RuntimeRoot $runtime -Anchors $anchors -HostFacts (Host-Fixture $state)
        Require ($id.mode -eq 'STRICT' -and -not $id.baseline_writable) 'marker relaxed identity'
      }
    }
    Case 'T29 uppercase inter key is last effective value' {
      try{
        Put 'conf/inter_athena.conf' ($inter+"MAP_SERVER_PORT: 3307`n")
        $id=Get-MapSlotIdentityCore -RathenaRoot $root -RuntimeRoot $runtime -Anchors $anchors -HostFacts (Host-Fixture)
        Require ($id.reason -eq 'IMPERSONATION') 'uppercase production port ignored'
      }finally{Put 'conf/inter_athena.conf' $inter}
    }
    Case 'T29 inter retains comments; map removes them' {
      $i=Read-RathenaConfText -Text 'renewal-MAP_SERVER_DB: test_a // retained' -Keys @('map_server_db') -Dialect Inter
      Require ((Get-RathenaConfValue $i 'map_server_db').value -eq 'test_a // retained') 'inter cut differs'
      $m=Read-RathenaConfText -Text 'Map_Port:5122 // removed' -Keys @('map_port') -Dialect Map
      Require ((Get-RathenaConfValue $m 'map_port').value -eq '5122') 'map cut differs'
    }
    Case 'T29 char_ip must be explicit loopback' {
      $conf=Get-SlotIdentityConf $root
      $conf.map.values.Remove('char_ip')
      Require (@(Get-SlotProductionHits $conf $anchors $null).Contains('PA4:map.char_ip')) 'missing char_ip accepted'
    }
    Case 'T31 complete import graph and case-insensitive last value' {
      try{
        Put 'conf/extra.conf' "ITEM_DB_HEALTH_MODE: 0`n"
        $g=Get-MapItemDbGuardConf $root
        Require ($g.mode -eq 0 -and $g.mode_source -eq 'conf/extra.conf:1' -and $g.files.Count -eq 2) 'effective graph incorrect'
      }finally{Put 'conf/extra.conf' "item_db_required_files: db/re/item_db_usable.yml,db/re/item_db_equip.yml,db/re/item_db_etc.yml`n"}
    }
    foreach($entry in @(@('cycle','import: conf/battle_athena.conf',':import_cycle'),@('missing','import: conf/missing.conf',':import_missing'),@('outside','import: ../outside.conf',':import_outside_root'),@('ambiguous',' item_db_health_mode: 0',':ambiguous_line'))){
      Case ('T31 '+$entry[0]) {
        try{
          Put 'conf/extra.conf' ($entry[1]+"`n")
          $g=Get-MapItemDbGuardConf $root
          Require ([bool](@($g.faults|Where-Object {$_.StartsWith($entry[2])}).Count)) 'graph fault missing'
        }finally{Put 'conf/extra.conf' "item_db_required_files: db/re/item_db_usable.yml,db/re/item_db_equip.yml,db/re/item_db_etc.yml`n"}
      }
    }
    Case 'S1-S3 healthy chain expected size includes dummy 499' {
      $c=Get-MapItemDbChain $root
      Require ($c.codes.Count -eq 0 -and $c.unique_ids -eq 3 -and $c.expected_size -eq 4) ($c|ConvertTo-Json -Depth 4 -Compress)
    }
    Case 'S2 rejects Header Clear' {
      $s=Test-ItemDbFileStructure 'db/re/item_db_usable.yml' ($header+"  Clear: true`n")
      Require ($s.codes -contains 'ITEMDB_HEADER_KEY:db/re/item_db_usable.yml:Clear') 'Clear accepted'
    }
    Case 'S2 every main entry needs its own name, not aggregate counts' {
      $s=Test-ItemDbFileStructure 'db/re/item_db_usable.yml' ($header+"Body:`n  - Id: 500`n    AegisName: A`n    Name: A`n    Name: Duplicate`n  - Id: 501`n    AegisName: B`n")
      Require ([bool](@($s.codes|Where-Object {$_.StartsWith('ITEMDB_MAIN_ENTRY_INCOMPLETE:')}).Count)) 'aggregate name count hid missing name'
    }
    Case 'S2 rejects duplicate top-level Header' {
      $s=Test-ItemDbFileStructure 'db/item_db.yml' ($header+$header)
      Require ($s.codes.Count -gt 0) 'duplicate Header accepted'
    }
    Case 'L healthy load finishes before char login' {
      $c=Get-MapItemDbChain $root;$s=New-MapItemDbLoadState $c
      $lines=@($c.files|Where-Object has_body|ForEach-Object {"[Status]: Done reading '1' entries in '$($_.rel)'"})
      $lines+="[Status]: Loading '1' entries in 'db/re/item_noequip.txt'"
      Require (Update-MapItemDbLoad $s -StdoutLines $lines) 'healthy log refused'
      Require ($s.verdict -eq 'PASS') 'no PASS'
    }
    Case 'L early char login cannot be waived' {
      $s=New-MapItemDbLoadState (Get-MapItemDbChain $root)
      Expect-Code 'MAP_ITEMDB_VERDICT_LATE' {Update-MapItemDbLoad $s -StdoutLines @('[Status]: Successfully logged on to Char Server') -Waive @('MAP_ITEMDB_VERDICT_LATE')}
    }
    Case 'L load error must fail before end marker' {
      $s=New-MapItemDbLoadState (Get-MapItemDbChain $root)
      Expect-Code 'MAP_ITEMDB_LOAD_ERRORS' {Update-MapItemDbLoad $s -StderrLines @("Occurred in file 'db/re/item_db_usable.yml'")}
    }
    Case 'L a failed verdict never becomes success on next update' {
      $s=New-MapItemDbLoadState (Get-MapItemDbChain $root)
      Expect-Code 'MAP_ITEMDB_LINES_MISSING' {Complete-MapItemDbLoad $s}
      Expect-Code 'MAP_ITEMDB_LINES_MISSING' {Update-MapItemDbLoad $s}
    }
    Case 'T35 generated marker anchors equal constants' {
      $a=Get-SlotAnchors;$m=New-ProductionMarkerContent -Receipt 'fixture' -ApprovedBy 'fixture' -AuditHead ('a'*64)
      Require (($m.ports -join ',') -eq ($a.ProductionPorts -join ',')) 'marker ports drift'
      Require ($m.production_root -eq $a.ProductionRoot -and $m.db.port -eq $a.ProductionDb.port) 'marker roots/db drift'
    }
    Case 'T35 fixture marker reader states and size bound' {
      $path=Join-Path $root 'marker.json'
      Require ((Read-ProductionMarker $path).state -eq 'ABSENT') 'absent differs'
      Put 'marker.json' '{broken'
      Require ((Read-ProductionMarker $path).state -eq 'INVALID') 'broken JSON accepted'
      Put 'marker.json' ('x'*65537)
      Require ((Read-ProductionMarker $path).state -eq 'INVALID') 'oversized marker accepted'
      $content=New-ProductionMarkerContent -Receipt 'fixture' -ApprovedBy 'fixture' -AuditHead ('a'*64)
      Put 'marker.json' ($content|ConvertTo-Json -Depth 6)
      Require ((Read-ProductionMarker $path).state -eq 'OK') 'valid marker rejected'
    }
  }
}finally{
  if([IO.Directory]::Exists($root)){[IO.Directory]::Delete($root,$true)}
  $failed=@($results|Where-Object {-not $_.passed}).Count
  $report=[ordered]@{suite='itemdb-foundation';scope='Component subset, not T1-T38 acceptance';passed=($results.Count-$failed);failed=$failed;cases=@($results)}
  $json=$report|ConvertTo-Json -Depth 8
  if($EvidencePath){[IO.File]::WriteAllText($EvidencePath,$json,[Text.UTF8Encoding]::new($false))}
  Write-Output $json
}
if($failed){exit 1}
