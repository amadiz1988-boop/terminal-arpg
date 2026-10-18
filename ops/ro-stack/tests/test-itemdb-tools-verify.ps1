[CmdletBinding()]
param([string]$ScriptRoot,[string]$EvidencePath)
# I-41 deploy-211/verify.ps1: map_item_totals = A/A2, map_itemdb_errors = C, map_itemdb_registered = S7 (design 3.7, T9).
# Real child process per case against a fixture ProductionRoot. -Origin points at a closed local port so no real service is contacted.
$ErrorActionPreference='Stop'
$libRoot=Split-Path -Parent $PSScriptRoot
if(-not $ScriptRoot){$ScriptRoot=$libRoot}
$results=[Collections.Generic.List[object]]::new()
function Require([bool]$Condition,[string]$Message){if(-not $Condition){throw $Message}}
function Case([string]$Name,[scriptblock]$Check){
  try{& $Check;$results.Add([pscustomobject]@{name=$Name;passed=$true;error=$null})}
  catch{$results.Add([pscustomobject]@{name=$Name;passed=$false;error=$_.Exception.Message;at=$_.ScriptStackTrace})}
}
. (Join-Path $PSScriptRoot 'itemdb-guard-fixture.lib.ps1')
. (Join-Path $libRoot 'itemdb-guard.lib.ps1')
. (Join-Path $PSScriptRoot 'itemdb-tools-fixture.lib.ps1')
$verify=Join-Path $ScriptRoot 'deploy-211\verify.ps1'
$roots=[Collections.Generic.List[string]]::new()
$outDir=Join-Path ([IO.Path]::GetTempPath()) ('verify-tools-'+[guid]::NewGuid().ToString('N'))
[IO.Directory]::CreateDirectory($outDir)|Out-Null
function New-Root {$r=New-GuardFixtureRoot;$roots.Add($r);return $r}
function Write-MapLogs($slot,[string[]]$Out,[string[]]$Err=@()){
  $logs=Join-Path $slot.root 'logs';[IO.Directory]::CreateDirectory($logs)|Out-Null
  $o=Join-Path $logs 'map.out.log';$e=Join-Path $logs 'map.err.log'
  [IO.File]::WriteAllText($o,(($Out -join "`r")+"`r"));[IO.File]::WriteAllText($e,(($Err -join "`n")))
  $state=[ordered]@{processes=@([ordered]@{name='map';id=1;path=$slot.exe;stdout=$o;stderr=$e})}
  [IO.File]::WriteAllText((Join-Path $slot.runtime 'state.json'),($state|ConvertTo-Json -Depth 5),[Text.UTF8Encoding]::new($false))
}
function Good-Out($slot,[string]$Rh=$null){
  $lines=@("[Status]: Loading '1' entries in 'db/re/item_db_usable.yml'...")
  foreach($f in @('usable','equip','etc')){$lines+="[Status]: Done reading '1' entries in 'db/re/item_db_$f.yml'."}
  $lines+="[Status]: Loading '9' entries in 'db/re/item_noequip.txt'."
  if($Rh){$lines+="[Status]: ITEMDB_HEALTH $Rh"}
  return $lines
}
function Run-Verify($slot,[string]$Baseline){
  $out=Join-Path $outDir ([guid]::NewGuid().ToString('N')+'.json')
  $a=@('-ProductionRoot',$slot.root,'-Origin','http://127.0.0.1:9','-OutFile',$out,'-Label','tools-test')
  if($Baseline){$a+=@('-BaselineFile',$Baseline)}
  $r=Invoke-ToolsChild -File $verify -Arguments $a -TimeoutSeconds 180
  $json=$null;try{$json=[IO.File]::ReadAllText($out)|ConvertFrom-Json}catch{}
  Require ($null -ne $json) ('verify produced no JSON: exit='+$r.exit+' out='+$r.out+' err='+$r.err)
  return [pscustomobject]@{exit=$r.exit;json=$json;checks=$json.checks;raw=$r}
}
function Snapshot([string]$Root){return @(Get-ChildItem -LiteralPath $Root -Recurse -Force -File|Sort-Object FullName|ForEach-Object {$_.FullName+'|'+$_.Length+'|'+$_.LastWriteTimeUtc.Ticks}) -join "`n"}
try{
  Case 'verify.ps1 parses and keeps its existing check names' {
    $e=$null;[void][Management.Automation.Language.Parser]::ParseFile($verify,[ref]$null,[ref]$e)
    Require (-not $e) ('parse errors: '+($e|ForEach-Object Message))
    $s=New-ToolsSlot (New-Root) -Isolated -Protected -Registered;Write-MapLogs $s (Good-Out $s)
    $v=Run-Verify $s
    foreach($k in @('udp_39110','tcp_3307','tcp_5122','tcp_6122','tcp_6901','tcp_8788','health','active_chars','map_item_totals')){Require ($null -ne $v.checks.$k) ('check missing: '+$k)}
    Require ($v.json.read_only -eq $true) 'read_only flag lost'
  }
  Case 'A: every file loaded exactly its static count -> map_item_totals PASS, no errors, registered' {
    $s=New-ToolsSlot (New-Root) -Isolated -Protected -Registered;Write-MapLogs $s (Good-Out $s)
    $v=Run-Verify $s
    Require ($v.checks.map_item_totals.status -eq 'PASS') ($v.checks.map_item_totals|ConvertTo-Json -Depth 5 -Compress)
    Require ($v.checks.map_itemdb_errors.status -eq 'PASS') ($v.checks.map_itemdb_errors|ConvertTo-Json -Depth 5 -Compress)
    Require ($v.checks.map_itemdb_registered.status -eq 'PASS') ($v.checks.map_itemdb_registered|ConvertTo-Json -Depth 5 -Compress)
    Require ($v.json.map_log.total -eq 3) ('legacy map_log.total not kept: '+$v.json.map_log.total)
  }
  Case 'A: one file loaded more than its static count -> FAIL MAP_ITEMDB_COUNT_MISMATCH' {
    $s=New-ToolsSlot (New-Root) -Isolated -Protected -Registered
    $o=@(Good-Out $s)|ForEach-Object {$_ -replace "Done reading '1' entries in 'db/re/item_db_equip.yml'","Done reading '2' entries in 'db/re/item_db_equip.yml'"}
    Write-MapLogs $s $o
    $v=Run-Verify $s
    Require ($v.checks.map_item_totals.status -eq 'FAIL' -and ($v.checks.map_item_totals.detail|ConvertTo-Json -Compress) -match 'MAP_ITEMDB_COUNT_MISMATCH:db/re/item_db_equip.yml:1:2') ($v.checks.map_item_totals|ConvertTo-Json -Depth 5 -Compress)
    Require ($v.json.result -eq 'FAIL') 'overall result not FAIL'
  }
  Case 'A: a main file never reported loaded -> FAIL MAP_ITEMDB_LINES_MISSING' {
    $s=New-ToolsSlot (New-Root) -Isolated -Protected -Registered
    $o=@(Good-Out $s)|Where-Object {$_ -notmatch 'item_db_etc'}
    Write-MapLogs $s $o
    $v=Run-Verify $s
    Require ($v.checks.map_item_totals.status -eq 'FAIL' -and ($v.checks.map_item_totals.detail|ConvertTo-Json -Compress) -match 'MAP_ITEMDB_LINES_MISSING:db/re/item_db_etc.yml') ($v.checks.map_item_totals|ConvertTo-Json -Depth 5 -Compress)
  }
  Case 'A: a baseline file with a different total no longer fails a legitimate item addition' {
    $s=New-ToolsSlot (New-Root) -Isolated -Protected -Registered;Write-MapLogs $s (Good-Out $s)
    $b=Join-Path $outDir 'baseline.json';[IO.File]::WriteAllText($b,'{"map_log":{"total":99}}')
    $v=Run-Verify $s $b
    Require ($v.checks.map_item_totals.status -eq 'PASS') ($v.checks.map_item_totals|ConvertTo-Json -Depth 5 -Compress)
  }
  Case 'A: no map log at all -> map_item_totals UNKNOWN (never PASS)' {
    $s=New-ToolsSlot (New-Root) -Isolated -Protected -Registered
    $v=Run-Verify $s
    Require ($v.checks.map_item_totals.status -eq 'UNKNOWN') ($v.checks.map_item_totals|ConvertTo-Json -Depth 5 -Compress)
    Require ($v.checks.map_itemdb_errors.status -eq 'UNKNOWN') ($v.checks.map_itemdb_errors|ConvertTo-Json -Depth 5 -Compress)
  }
  Case 'A2: N1 on, ITEMDB_HEALTH size equals the static expectation -> PASS' {
    $s=New-ToolsSlot (New-Root) -Isolated -Protected -Registered -NativeMode 2
    Write-MapLogs $s (Good-Out $s 'ok=1 clear=0 size=4 mode=2')
    $v=Run-Verify $s
    Require ($v.checks.map_item_totals.status -eq 'PASS') ($v.checks.map_item_totals|ConvertTo-Json -Depth 5 -Compress)
  }
  Case 'A2: N1 on, ITEMDB_HEALTH size differs from S3 -> FAIL MAP_ITEMDB_SIZE_MISMATCH' {
    $s=New-ToolsSlot (New-Root) -Isolated -Protected -Registered -NativeMode 2
    Write-MapLogs $s (Good-Out $s 'ok=1 clear=0 size=3 mode=2')
    $v=Run-Verify $s
    Require ($v.checks.map_item_totals.status -eq 'FAIL' -and ($v.checks.map_item_totals.detail|ConvertTo-Json -Compress) -match 'MAP_ITEMDB_SIZE_MISMATCH:4:3') ($v.checks.map_item_totals|ConvertTo-Json -Depth 5 -Compress)
  }
  Case 'A2: N1 on but the log has no ITEMDB_HEALTH line -> FAIL' {
    $s=New-ToolsSlot (New-Root) -Isolated -Protected -Registered -NativeMode 2
    Write-MapLogs $s (Good-Out $s)
    $v=Run-Verify $s
    Require ($v.checks.map_item_totals.status -eq 'FAIL') ($v.checks.map_item_totals|ConvertTo-Json -Depth 5 -Compress)
  }
  Case 'A2: N1 on, clear=1 -> FAIL MAP_ITEMDB_CLEAR_SEEN' {
    $s=New-ToolsSlot (New-Root) -Isolated -Protected -Registered -NativeMode 2
    Write-MapLogs $s (Good-Out $s 'ok=1 clear=1 size=4 mode=2')
    $v=Run-Verify $s
    Require ($v.checks.map_item_totals.status -eq 'FAIL' -and ($v.checks.map_item_totals.detail|ConvertTo-Json -Compress) -match 'MAP_ITEMDB_CLEAR_SEEN') ($v.checks.map_item_totals|ConvertTo-Json -Depth 5 -Compress)
  }
  Case 'A2: N1 on, native guard reported mode=0 -> FAIL MAP_ITEMDB_NATIVE_GUARD_OFF' {
    $s=New-ToolsSlot (New-Root) -Isolated -Protected -Registered -NativeMode 2
    Write-MapLogs $s (Good-Out $s 'ok=1 clear=0 size=4 mode=0')
    $v=Run-Verify $s
    Require ($v.checks.map_item_totals.status -eq 'FAIL' -and ($v.checks.map_item_totals.detail|ConvertTo-Json -Compress) -match 'MAP_ITEMDB_NATIVE_GUARD_OFF') ($v.checks.map_item_totals|ConvertTo-Json -Depth 5 -Compress)
  }
  Case 'A2: N1 off needs no ITEMDB_HEALTH line' {
    $s=New-ToolsSlot (New-Root) -Isolated -Protected -Registered
    Write-MapLogs $s (Good-Out $s)
    $v=Run-Verify $s
    Require ($v.checks.map_item_totals.status -eq 'PASS') ($v.checks.map_item_totals|ConvertTo-Json -Depth 5 -Compress)
  }
  Case 'A: static S1-S6 problem in the chain (missing main file) -> map_item_totals FAIL' {
    $s=New-ToolsSlot (New-Root) -Isolated -Protected -Registered;Write-MapLogs $s (Good-Out $s)
    [IO.File]::Delete((Join-Path $s.rathena 'db\re\item_db_etc.yml'))
    $v=Run-Verify $s
    Require ($v.checks.map_item_totals.status -eq 'FAIL' -and ($v.checks.map_item_totals.detail|ConvertTo-Json -Compress) -match 'ITEMDB_IMPORTS_MISSING') ($v.checks.map_item_totals|ConvertTo-Json -Depth 5 -Compress)
  }
  Case 'C: a registered slot allows exactly its registered number of item_db error lines' {
    $s=New-ToolsSlot (New-Root) -Isolated -Protected -Registered
    $reg=Join-Path $s.runtime 'itemdb-registered.json'
    $r=Read-ItemDbJson -Path $reg;$r.itemdb_err_lines=1;Write-ItemDbJson -Path $reg -Value $r
    Write-MapLogs $s (Good-Out $s) @("Occurred in file 'db/re/item_db_usable.yml'")
    $v=Run-Verify $s
    Require ($v.checks.map_itemdb_errors.status -eq 'PASS') ($v.checks.map_itemdb_errors|ConvertTo-Json -Depth 5 -Compress)
    Write-MapLogs $s (Good-Out $s) @("Occurred in file 'db/re/item_db_usable.yml'","Occurred in file 'db/re/item_db_etc.yml'")
    $v=Run-Verify $s
    Require ($v.checks.map_itemdb_errors.status -eq 'FAIL') ('two lines vs one allowed: '+($v.checks.map_itemdb_errors|ConvertTo-Json -Depth 5 -Compress))
  }
  Case 'C: with no registration record a single item_db error line fails (allowance is 0)' {
    $s=New-ToolsSlot (New-Root) -Isolated -Protected
    Write-MapLogs $s (Good-Out $s) @("Occurred in file 'db/re/item_db_usable.yml'")
    $v=Run-Verify $s
    Require ($v.checks.map_itemdb_errors.status -eq 'FAIL') ($v.checks.map_itemdb_errors|ConvertTo-Json -Depth 5 -Compress)
  }
  Case 'C: error lines for other files do not count; an empty stderr passes' {
    $s=New-ToolsSlot (New-Root) -Isolated -Protected -Registered
    Write-MapLogs $s (Good-Out $s) @("Occurred in file 'conf/import/groups.yml'")
    $v=Run-Verify $s
    Require ($v.checks.map_itemdb_errors.status -eq 'PASS') ($v.checks.map_itemdb_errors|ConvertTo-Json -Depth 5 -Compress)
  }
  Case 'S7: protected slot whose chain differs from the registration -> map_itemdb_registered FAIL' {
    $s=New-ToolsSlot (New-Root) -Isolated -Protected -Registered;Write-MapLogs $s (Good-Out $s)
    [IO.File]::AppendAllText((Join-Path $s.rathena 'db\re\item_db_etc.yml'),"  - Id: 777`n    AegisName: Added_777`n    Name: Added 777`n")
    $v=Run-Verify $s
    Require ($v.checks.map_itemdb_registered.status -eq 'FAIL' -and ($v.checks.map_itemdb_registered.detail|ConvertTo-Json -Compress) -match 'ITEMDB_CHAIN_UNREGISTERED') ($v.checks.map_itemdb_registered|ConvertTo-Json -Depth 5 -Compress)
  }
  Case 'S7: protected slot without any registration -> FAIL ITEMDB_NOT_REGISTERED' {
    $s=New-ToolsSlot (New-Root) -Isolated -Protected;Write-MapLogs $s (Good-Out $s)
    $v=Run-Verify $s
    Require ($v.checks.map_itemdb_registered.status -eq 'FAIL' -and ($v.checks.map_itemdb_registered.detail|ConvertTo-Json -Compress) -match 'ITEMDB_NOT_REGISTERED') ($v.checks.map_itemdb_registered|ConvertTo-Json -Depth 5 -Compress)
  }
  Case 'S7: unprotected slot without registration only warns (check PASS, warning in detail)' {
    $s=New-ToolsSlot (New-Root) -Isolated;Write-MapLogs $s (Good-Out $s)
    $v=Run-Verify $s
    Require ($v.checks.map_itemdb_registered.status -eq 'PASS') ($v.checks.map_itemdb_registered|ConvertTo-Json -Depth 5 -Compress)
    Require (($v.checks.map_itemdb_registered.detail|ConvertTo-Json -Compress) -match 'ITEMDB_NOT_REGISTERED') 'warning not reported'
  }
  Case 'S7: a valid pending for the current chain counts as registered (basis PENDING)' {
    $s=New-ToolsSlot (New-Root) -Isolated -Protected;Write-MapLogs $s (Good-Out $s)
    $chain=Get-MapItemDbChain -RathenaRoot $s.rathena
    $now=[datetimeoffset]::UtcNow
    $files=@($chain.files|ForEach-Object {[pscustomobject]@{rel=$_.rel;sha256=$_.sha256;static=$_.static}})
    $p=[pscustomobject]@{pending_id='verify-tools-1';origin='REGISTER';receipt='fixture';manifest_sha256=('a'*64);chain_sha256=$chain.chain_sha256;id_set_sha256=$chain.id_set_sha256;files=$files
      reason='fixture';approved_by='fixture';approval_ref='fixture';created_utc=$now.AddMinutes(-1).ToString('o');expires_utc=$now.AddHours(1).ToString('o')}
    [void](New-MapItemDbPending -Runtime $s.runtime -Pending $p)
    $v=Run-Verify $s
    Require ($v.checks.map_itemdb_registered.status -eq 'PASS' -and ($v.checks.map_itemdb_registered.detail|ConvertTo-Json -Compress) -match 'PENDING') ($v.checks.map_itemdb_registered|ConvertTo-Json -Depth 5 -Compress)
  }
  Case 'read-only: verify leaves the fixture production tree byte-identical' {
    $s=New-ToolsSlot (New-Root) -Isolated -Protected -Registered;Write-MapLogs $s (Good-Out $s)
    $before=Snapshot $s.root
    [void](Run-Verify $s)
    Require ($before -ceq (Snapshot $s.root)) 'verify changed files under the production root'
  }
}finally{
  foreach($r in $roots){try{Remove-GuardFixtureRoot $r}catch{}}
  if([IO.Directory]::Exists($outDir)){[IO.Directory]::Delete($outDir,$true)}
  $failed=@($results|Where-Object {-not $_.passed}).Count
  $json=[ordered]@{suite='itemdb-tools-verify';scope='B: deploy-211/verify.ps1 map_item_totals A/A2, map_itemdb_errors C, map_itemdb_registered S7 (T9)';passed=($results.Count-$failed);failed=$failed;cases=@($results)}|ConvertTo-Json -Depth 8
  if($EvidencePath){[IO.File]::WriteAllText($EvidencePath,$json,[Text.UTF8Encoding]::new($false))}
  Write-Output $json
}
if($failed){exit 1}
