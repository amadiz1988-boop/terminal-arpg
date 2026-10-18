[CmdletBinding()]
param([string]$LibraryRoot,[string]$EvidencePath)
# Test-first component tests for item_db guard fail-closed behaviour (S2 Footer/Header, S4 graph faults, junction
# escape, bounded opt-in policy, scheduled-task query). Fixture only: never reads the real host, conf, DB or tasks.
$ErrorActionPreference='Stop'
if(-not $LibraryRoot){$LibraryRoot=Split-Path -Parent $PSScriptRoot}
$results=[Collections.Generic.List[object]]::new()
function Require([bool]$Condition,[string]$Message){if(-not $Condition){throw $Message}}
function Case([string]$Name,[scriptblock]$Check){
  try{& $Check;$results.Add([pscustomobject]@{name=$Name;passed=$true;error=$null})}
  catch{$results.Add([pscustomobject]@{name=$Name;passed=$false;error=$_.Exception.Message})}
}
function Has-Prefix($List,[string]$Prefix){return [bool](@($List|Where-Object {([string]$_).StartsWith($Prefix)}).Count)}
$repo=Split-Path -Parent (Split-Path -Parent (Split-Path -Parent $PSScriptRoot))
$fixtureParent=Join-Path $repo '.local\itemdb-guard-fixtures'
$root=Join-Path $fixtureParent ([guid]::NewGuid().ToString('N'))
$links=[Collections.Generic.List[string]]::new()
$script:seq=0
function Put([string]$Base,[string]$Rel,[string]$Text){
  $p=Join-Path $Base $Rel
  [IO.Directory]::CreateDirectory((Split-Path -Parent $p))|Out-Null
  [IO.File]::WriteAllText($p,$Text,[Text.UTF8Encoding]::new($false))
}
$header="Header:`n  Type: ITEM_DB`n  Version: 3`n"
$std3="    - Path: db/re/item_db_usable.yml`n    - Path: db/re/item_db_equip.yml`n"
function Footer-Of([string]$ImportsBlock){return "Footer:`n  Imports:`n"+$ImportsBlock}
function New-Tree([string]$Footer="Footer:`n  Imports:`n    - Path: db/re/item_db_usable.yml`n    - Path: db/re/item_db_equip.yml`n    - Path: db/re/item_db_etc.yml`n"){
  $script:seq++
  $base=Join-Path $root ('t'+$script:seq)
  Put $base 'db/item_db.yml' ($header+$Footer)
  $i=500
  foreach($kind in @('usable','equip','etc')){Put $base ('db/re/item_db_'+$kind+'.yml') ($header+"Body:`n  - Id: $i`n    AegisName: Item_$i`n    Name: Item $i`n");$i++}
  Put $base 'conf/inter_athena.conf' "use_sql_db: no`n"
  Put $base 'conf/map_athena.conf' "console_silent: 0`n"
  Put $base 'conf/battle_athena.conf' "item_db_health_mode: 0`n"
  return $base
}
function New-Slot([bool]$Protected){[pscustomobject]@{protected=$Protected;policy=$null;registration=$null;pending=$null;policy_code=$null;pending_code=$null}}
function Host-Fixture {
  [pscustomobject]@{root=$false;rathena_root=$false;task=$false;marker_state='ABSENT';marker=$null;marker_retries=0;query_errors=@();warnings=@();production_host=$false;marker_lost=$false}
}
function New-IdResult {
  [ordered]@{mode='ISOLATED';reason=$null;identity_error=$null;warnings=[Collections.Generic.List[string]]::new();root=$null;final_root=$null;hits=@();linked_file=$null;
    host=$null;marker_state=$null;marker_lost=$false;baseline_writable=$false;baseline_frozen_reason=$null;protected=$false}
}
try{
  [IO.Directory]::CreateDirectory($root)|Out-Null
  # Never query the real task scheduler.
  function Get-ScheduledTask {throw 'TEST_MUST_NOT_QUERY_REAL_TASK'}
  . (Join-Path $LibraryRoot 'itemdb-guard.lib.ps1')

  # ---- S4: inter/map graph faults. Protected slots block, unprotected slots only warn (existing code prefixes).
  $s4=@(
    @{n='inter import missing';file='conf/inter_athena.conf';text="use_sql_db: no`nimport: conf/missing_inter.conf`n";prefix='ITEMDB_SQL_SOURCE'},
    @{n='inter import cycle';file='conf/inter_athena.conf';text="use_sql_db: no`nimport: conf/inter_athena.conf`n";prefix='ITEMDB_SQL_SOURCE'},
    @{n='inter import outside root';file='conf/inter_athena.conf';text="use_sql_db: no`nimport: ../outside_inter.conf`n";prefix='ITEMDB_SQL_SOURCE'},
    @{n='inter ambiguous line';file='conf/inter_athena.conf';text=" use_sql_db: no`n";prefix='ITEMDB_SQL_SOURCE'},
    @{n='map import missing';file='conf/map_athena.conf';text="console_silent: 0`nimport: conf/missing_map.conf`n";prefix='ITEMDB_STATUS_SILENCED'},
    @{n='map import cycle';file='conf/map_athena.conf';text="console_silent: 0`nimport: conf/map_athena.conf`n";prefix='ITEMDB_STATUS_SILENCED'},
    @{n='map ambiguous line';file='conf/map_athena.conf';text=" console_silent: 0`n";prefix='ITEMDB_STATUS_SILENCED'}
  )
  foreach($c in $s4){
    Case ('S4 protected blocks: '+$c.n) {
      $b=New-Tree;Put $b $c.file $c.text
      $r=Test-MapItemDbFiles -RathenaRoot $b -Slot (New-Slot $true)
      Require (Has-Prefix $r.codes $c.prefix) ('no blocking '+$c.prefix+': '+(@($r.codes) -join ','))
    }
  }
  foreach($c in @($s4[0],$s4[3],$s4[4],$s4[6])){
    Case ('S4 unprotected only warns: '+$c.n) {
      $b=New-Tree;Put $b $c.file $c.text
      $r=Test-MapItemDbFiles -RathenaRoot $b -Slot (New-Slot $false)
      Require (Has-Prefix $r.warnings $c.prefix) ('no warning '+$c.prefix+': '+(@($r.warnings) -join ','))
      Require (-not (Has-Prefix $r.codes $c.prefix)) ('unprotected slot blocked by '+$c.prefix)
    }
  }
  Case 'S4 control: healthy inter/map graphs raise neither code' {
    $b=New-Tree
    $r=Test-MapItemDbFiles -RathenaRoot $b -Slot (New-Slot $true)
    Require (-not (Has-Prefix $r.codes 'ITEMDB_SQL_SOURCE') -and -not (Has-Prefix $r.codes 'ITEMDB_STATUS_SILENCED')) (@($r.codes) -join ',')
  }

  # ---- Footer unsupported syntax is fail-closed (ITEMDB_SYNTAX), never silently skipped.
  $footers=@(
    @{n='trailing-comment Path';block=$std3+"    - Path: db/re/item_db_etc.yml # note`n"},
    @{n='inline map import';block=$std3+"    - {Path: db/re/item_db_etc.yml}`n"},
    @{n='trailing-comment Mode';block=$std3+"    - Path: db/re/item_db_etc.yml`n      Mode: Prerenewal # skipped?`n"},
    @{n='unknown field';block=$std3+"    - Path: db/re/item_db_etc.yml`n      Unknown: yes`n"}
  )
  foreach($f in $footers){
    Case ('Footer fail-closed: '+$f.n) {
      $b=New-Tree (Footer-Of $f.block)
      $c=Get-MapItemDbChain $b
      Require (Has-Prefix $c.codes 'ITEMDB_SYNTAX:') ('no ITEMDB_SYNTAX: '+(@($c.codes) -join ','))
    }
  }
  Case 'Footer control: whole-line comment and Mode Renewal stay valid' {
    $block=$std3+"    # Mode: Prerenewal`n    - Path: db/re/item_db_etc.yml`n      Mode: Renewal`n"
    $b=New-Tree (Footer-Of $block)
    $c=Get-MapItemDbChain $b
    Require (-not (Has-Prefix $c.codes 'ITEMDB_SYNTAX:')) (@($c.codes) -join ',')
  }

  # ---- Header malformed fields.
  $headers=@(
    @{n='key without colon';text="Header:`n  Type: ITEM_DB`n  Version: 3`n  Extra`n"},
    @{n='over-indented field';text="Header:`n  Type: ITEM_DB`n    Version: 3`n"},
    @{n='duplicate Type';text="Header:`n  Type: ITEM_DB`n  Type: OTHER`n  Version: 3`n"},
    @{n='list item field';text="Header:`n  Type: ITEM_DB`n  Version: 3`n  - Clear`n"}
  )
  foreach($h in $headers){
    Case ('Header fail-closed: '+$h.n) {
      $s=Test-ItemDbFileStructure 'db/re/item_db_usable.yml' ($h.text+"Body:`n  - Id: 500`n    AegisName: A`n    Name: A`n")
      Require ((Has-Prefix $s.codes 'ITEMDB_HEADER_KEY:') -or (Has-Prefix $s.codes 'ITEMDB_SYNTAX:')) ('accepted: '+(@($s.codes) -join ','))
    }
  }

  # ---- Physical junction escape: links stay inside the fixture and are only ever removed as links.
  Case 'junction in conf graph escaping the rathena root is a graph fault' {
    $b=New-Tree;$out=Join-Path $root 'outside-conf'
    Put $out 'extra.conf' "item_db_health_mode: 0`n"
    $link=Join-Path $b 'conf\linked';New-Item -ItemType Junction -Path $link -Target $out|Out-Null;$links.Add($link)
    Put $b 'conf/battle_athena.conf' "import: conf/linked/extra.conf`n"
    $g=Read-RathenaConfGraph -RathenaRoot $b -RootFile 'conf/battle_athena.conf' -Keys @('item_db_health_mode') -Dialect Battle
    Require ($g.faults.Count -gt 0) 'junction escape followed silently'
  }
  Case 'junction in item_db chain escaping the root blocks a protected slot' {
    $b=New-Tree;$out=Join-Path $root 'outside-db'
    $i=500;foreach($kind in @('usable','equip','etc')){Put $out ('item_db_'+$kind+'.yml') ($header+"Body:`n  - Id: $i`n    AegisName: Item_$i`n    Name: Item $i`n");$i++}
    [IO.Directory]::Delete((Join-Path $b 'db\re'),$true)
    $link=Join-Path $b 'db\re';New-Item -ItemType Junction -Path $link -Target $out|Out-Null;$links.Add($link)
    $r=Test-MapItemDbFiles -RathenaRoot $b -Slot (New-Slot $true)
    Require (Has-Prefix $r.codes 'ITEMDB_SYNTAX:') ('junction escape accepted: '+(@($r.codes) -join ','))
  }

  # ---- Bounded opt-in policy (fixture RuntimeRoot only, no real discovery).
  function Policy-Case([string]$Name,[scriptblock]$Write,[bool]$ExpectProtected,[bool]$ExpectWarning){
    Case $Name {
      $script:seq++;$rt=Join-Path $root ('rt'+$script:seq);[IO.Directory]::CreateDirectory($rt)|Out-Null
      $path=Join-Path $rt 'itemdb-guard-policy.json'
      $lock=$null
      try{
        $lock=& $Write $path
        $res=Complete-SlotIdentity -Result (New-IdResult) -HostFacts (Host-Fixture) -RuntimeRoot $rt
      }finally{if($lock){$lock.Dispose()}}
      Require ([bool]$res.protected -eq $ExpectProtected) ('protected='+$res.protected)
      Require ((Has-Prefix $res.warnings 'POLICY_') -eq $ExpectWarning) ('warnings='+(@($res.warnings) -join ','))
    }
  }
  Policy-Case 'policy control: absent file leaves isolated slot unprotected' {$null} $false $false
  Policy-Case 'policy control: valid opt-in protects' {[IO.File]::WriteAllText($args[0],'{"protected_slot":true}')} $true $false
  Policy-Case 'policy corrupt JSON fails strict with warning' {[IO.File]::WriteAllText($args[0],'{broken');$null} $true $true
  Policy-Case 'policy oversize fails strict with warning' {[IO.File]::WriteAllText($args[0],('{"protected_slot":false,"pad":"'+('x'*(256KB))+'"}'));$null} $true $true
  Policy-Case 'policy denied (exclusively locked) fails strict with warning' {
    [IO.File]::WriteAllText($args[0],'{"protected_slot":false}')
    [IO.File]::Open($args[0],[IO.FileMode]::Open,[IO.FileAccess]::ReadWrite,[IO.FileShare]::None)
  } $true $true

  # ---- Get-ScheduledTask CommandNotFound must fail strict (task assumed present), using fixture anchors only.
  function New-FixtureAnchors {
    $a=Get-SlotAnchors
    $a.ProductionRoot=Join-Path $root 'fictional-production'
    $a.ProductionRathenaRoot=Join-Path $a.ProductionRoot 'rathena'
    $a.ProductionMarker=Join-Path $root 'no-marker.json'
    return $a
  }
  Case 'Get-ScheduledTask CommandNotFound is a task-query error, not task absent' {
    function Get-ScheduledTask {[CmdletBinding()]param($TaskName)& 'Get-ScheduledTask-Absent-Fixture-Cmd'}
    $f=Get-ProductionHostFacts -Anchors (New-FixtureAnchors)
    Require ($f.task -eq $true) 'missing cmdlet treated as task absent'
    Require ($f.query_errors -contains 'task') ('query_errors='+(@($f.query_errors) -join ','))
    Require (Has-Prefix $f.warnings 'HOST_FACT_QUERY_ERROR:task') 'no query-error warning'
  }
  Case 'Get-ScheduledTask CommandNotFound makes the slot STRICT' {
    function Get-ScheduledTask {[CmdletBinding()]param($TaskName)& 'Get-ScheduledTask-Absent-Fixture-Cmd'}
    $b=New-Tree;$a=New-FixtureAnchors;$a.IsoPath1='^NEVER$';$a.IsoPath2='^NEVER$'
    $db=@(foreach($g in (Get-SlotDbGroups)){"${g}_ip: 127.0.0.1";"${g}_port: 3308";"${g}_db: test_safety"})
    Put $b 'conf/inter_athena.conf' (($db -join "`n")+"`nuse_sql_db: no`n")
    Put $b 'conf/map_athena.conf' "map_port: 25123`nchar_port: 26123`nchar_ip: 127.0.0.1`nconsole_silent: 0`n"
    $id=Get-MapSlotIdentityCore -RathenaRoot $b -RuntimeRoot (Join-Path $root 'rt-sched') -Anchors $a
    Require ($id.mode -eq 'STRICT' -and $id.protected) ($id.mode+' protected='+$id.protected)
  }
  Case 'Get-ScheduledTask genuine not-found message still means task absent' {
    function Get-ScheduledTask {[CmdletBinding()]param($TaskName)throw 'No MSFT_ScheduledTask objects found with property TaskName'}
    $f=Get-ProductionHostFacts -Anchors (New-FixtureAnchors)
    Require ($f.task -eq $false -and @($f.query_errors).Count -eq 0) ('task='+$f.task)
  }
  Case 'Get-ScheduledTask not-found is recognised by error category, not by the English message (localized Windows)' {
    # Real Windows PowerShell on a zh-TW host: CimJobException, category ObjectNotFound, FQID CmdletizationQuery_NotFound_TaskName, translated text.
    function Get-ScheduledTask {[CmdletBinding()]param($TaskName)
      $ex=[Management.Automation.ItemNotFoundException]::new('translated: no such task')
      throw ([Management.Automation.ErrorRecord]::new($ex,'CmdletizationQuery_NotFound_TaskName,Get-ScheduledTask',[Management.Automation.ErrorCategory]::ObjectNotFound,$TaskName))
    }
    $f=Get-ProductionHostFacts -Anchors (New-FixtureAnchors)
    Require ($f.task -eq $false -and @($f.query_errors).Count -eq 0 -and -not ($f.warnings -contains 'HOST_FACT_QUERY_ERROR:task')) ('localized not-found read as present: task='+$f.task+' errors='+($f.query_errors -join ','))
  }
  Case 'Get-ScheduledTask permission or other failures still count as a present task with a query error' {
    function Get-ScheduledTask {[CmdletBinding()]param($TaskName)
      $ex=[UnauthorizedAccessException]::new('denied')
      throw ([Management.Automation.ErrorRecord]::new($ex,'AccessDenied,Get-ScheduledTask',[Management.Automation.ErrorCategory]::PermissionDenied,$TaskName))
    }
    $f=Get-ProductionHostFacts -Anchors (New-FixtureAnchors)
    Require ($f.task -eq $true -and @($f.query_errors) -contains 'task') ('a denied query must be a production fact: task='+$f.task)
  }
}finally{
  # Remove links as links first; never recurse into a link target.
  foreach($l in $links){
    try{
      if([IO.Directory]::Exists($l) -and (([IO.File]::GetAttributes($l)) -band [IO.FileAttributes]::ReparsePoint)){[IO.Directory]::Delete($l,$false)}
    }catch{}
  }
  $safe=([IO.Path]::GetFullPath($root)).StartsWith([IO.Path]::GetFullPath($fixtureParent)+'\',[StringComparison]::OrdinalIgnoreCase)
  if($safe -and [IO.Directory]::Exists($root)){
    $left=@($links|Where-Object {[IO.Directory]::Exists($_)})
    if($left.Count -eq 0){[IO.Directory]::Delete($root,$true)}
  }
  $failed=@($results|Where-Object {-not $_.passed}).Count
  $report=[ordered]@{suite='itemdb-safety';scope='Component subset (S2 Footer/Header, S4 graph, junction, opt-in policy, task query), not T1-T38 acceptance';passed=($results.Count-$failed);failed=$failed;cases=@($results)}
  $json=$report|ConvertTo-Json -Depth 8
  if($EvidencePath){[IO.File]::WriteAllText($EvidencePath,$json,[Text.UTF8Encoding]::new($false))}
  Write-Output $json
}
if($failed){exit 1}
