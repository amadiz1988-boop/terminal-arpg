[CmdletBinding()]
param([string]$LibraryRoot,[string]$EvidencePath)
# I-41 static rules S1-S7 and load rule L, scenario level (v4 T2/T2b/T3/T3b/T3c, v3 T4-T7d/T8d, v7 T31 rows).
# Fixture trees only; the "map" is a fake process object whose logs the test writes.
$ErrorActionPreference='Stop'
if(-not $LibraryRoot){$LibraryRoot=Split-Path -Parent $PSScriptRoot}
$results=[Collections.Generic.List[object]]::new()
function Require([bool]$Condition,[string]$Message){if(-not $Condition){throw $Message}}
function Case([string]$Name,[scriptblock]$Check){
  try{& $Check;$results.Add([pscustomobject]@{name=$Name;passed=$true;error=$null})}
  catch{$results.Add([pscustomobject]@{name=$Name;passed=$false;error=$_.Exception.Message;at=$_.ScriptStackTrace})}
}
function Expect-Code([string]$Code,[scriptblock]$Check){
  try{& $Check|Out-Null}catch{Require ($_.Exception.Message.StartsWith($Code)) ('wrong code: '+$_.Exception.Message+' (wanted '+$Code+')');return}
  throw ('missing error: '+$Code)
}
. (Join-Path $PSScriptRoot 'itemdb-guard-fixture.lib.ps1')
$roots=[Collections.Generic.List[string]]::new()
try{
  . (Join-Path $LibraryRoot 'itemdb-guard.lib.ps1')
  $script:identity=$null
  function Resolve-MapSlotIdentity {param([string]$RathenaRoot);return $script:identity}
  function Put([string]$Path,[string]$Text){[IO.Directory]::CreateDirectory((Split-Path -Parent $Path))|Out-Null;[IO.File]::WriteAllText($Path,$Text,[Text.UTF8Encoding]::new($false))}
  $header="Header:`n  Type: ITEM_DB`n  Version: 3`n"
  function Body([int]$From,[int]$Count){$b="Body:`n";for($i=0;$i -lt $Count;$i++){$id=$From+$i;$b+="  - Id: $id`n    AegisName: I_$id`n    Name: I $id`n"};return $b}
  function New-Tree([int]$Usable=10,[int]$Equip=10,[int]$Etc=10){
    $root=New-GuardFixtureRoot;$roots.Add($root);$r=Join-Path $root '.local\ro-stack\rathena'
    Put (Join-Path $r 'db/item_db.yml') ($header+"Footer:`n  Imports:`n    - Path: db/re/item_db_usable.yml`n    - Path: db/re/item_db_equip.yml`n    - Path: db/re/item_db_etc.yml`n")
    Put (Join-Path $r 'db/re/item_db_usable.yml') ($header+(Body 1000 $Usable))
    Put (Join-Path $r 'db/re/item_db_equip.yml') ($header+(Body 2000 $Equip))
    Put (Join-Path $r 'db/re/item_db_etc.yml') ($header+(Body 3000 $Etc))
    Put (Join-Path $r 'conf/inter_athena.conf') "use_sql_db: no`n"
    Put (Join-Path $r 'conf/map_athena.conf') "console_silent: 0`n"
    Put (Join-Path $r 'conf/battle_athena.conf') "item_db_health_mode: 0`n"
    Put (Join-Path $r 'map-server.exe') 'fixture'
    return [pscustomobject]@{root=$root;rathena=$r;runtime=(Join-Path $root '.local\ro-stack');exe=(Join-Path $r 'map-server.exe')}
  }
  function Policy-For($chain){
    $p=Get-GuardFixturePolicy -Size $chain.expected_size -Unique $chain.unique_ids
    $per=[ordered]@{};foreach($k in $chain.per_file.Keys){$per[$k]=[int]$chain.per_file[$k]}
    $p.approved_baseline.per_file=[pscustomobject]$per
    return $p
  }
  function Register-Tree($t,$policy){
    [IO.Directory]::CreateDirectory($t.runtime)|Out-Null
    Write-ItemDbJson (Join-Path $t.runtime 'itemdb-guard-policy.json') $policy
    Write-GuardFixtureRegistration -Runtime $t.runtime -RathenaRoot $t.rathena -Policy $policy -ExePath $t.exe -WithSnapshot|Out-Null
  }
  function Check($t){
    $slot=Get-MapItemDbSlot -Runtime $t.runtime -Identity $script:identity
    return Test-MapItemDbFiles -RathenaRoot $t.rathena -Slot $slot -ExePath $t.exe
  }
  function Good-Lines($chain,[hashtable]$Override=@{}){
    $lines=@();foreach($f in $chain.files|Where-Object has_body){$n=$f.static;if($Override.ContainsKey($f.rel)){$n=$Override[$f.rel]};$lines+="[Status]: Loading '"+$n+"' entries in '"+$f.rel+"'";$lines+="[Status]: Done reading '"+$n+"' entries in '"+$f.rel+"'"}
    return $lines+"[Status]: Done reading '1' entries in 'db/re/item_noequip.txt'."
  }
  function Run-Load($chain,[string[]]$Out,[string[]]$Err=@(),[int]$ErrMax=0){
    $load=New-MapItemDbLoadState -Chain $chain -ErrLinesMax $ErrMax
    return @{load=$load;result=(Update-MapItemDbLoad -State $load -StdoutLines $Out -StderrLines $Err)}
  }
  $script:identity=New-GuardFixtureIdentity

  # ---- S5 total drop (T2, T2b)
  Case 'T2 equip cut to a fraction: ITEMDB_TOTAL_DROP; exactly at 95% is allowed, one below is not' {
    $t=New-Tree 100 100 100;$chain=Get-MapItemDbChain -RathenaRoot $t.rathena;Register-Tree $t (Policy-For $chain)
    $min=[Math]::Ceiling($chain.expected_size*0.95)
    Put (Join-Path $t.rathena 'db/re/item_db_equip.yml') ($header+(Body 2000 3))
    Require (@((Check $t).codes|Where-Object {$_ -like 'ITEMDB_TOTAL_DROP*'}).Count -eq 1) 'a cut to 3 entries was not a total drop'
    $keep=[int]($chain.unique_ids-($chain.unique_ids+1-$min))   # unique ids that give expected_size == min
    Put (Join-Path $t.rathena 'db/re/item_db_equip.yml') ($header+(Body 2000 (100-(300-$keep))))
    $at=Check $t;Require ($at.expected_size -eq $min -and @($at.codes|Where-Object {$_ -like 'ITEMDB_TOTAL_DROP*'}).Count -eq 0) ('boundary should pass: size '+$at.expected_size+' min '+$min)
    Put (Join-Path $t.rathena 'db/re/item_db_equip.yml') ($header+(Body 2000 (100-(300-$keep)-1)))
    $below=Check $t;Require (@($below.codes|Where-Object {$_ -like 'ITEMDB_TOTAL_DROP*'}).Count -eq 1) 'one below the boundary must be a drop'
  }
  Case 'T2b three successive 2% removals (6 of 300 each): the third is blocked because the baseline stays the approved one' {
    $t=New-Tree 100 100 100;$chain=Get-MapItemDbChain -RathenaRoot $t.rathena;$policy=Policy-For $chain;Register-Tree $t $policy
    $codes=@()
    foreach($n in @(94,88,82)){
      Put (Join-Path $t.rathena 'db/re/item_db_equip.yml') ($header+(Body 2000 $n))
      $codes+=,@((Check $t).codes|Where-Object {$_ -like 'ITEMDB_TOTAL_DROP*'}).Count
      # the step is registered, but the approved baseline does not move
      Write-GuardFixtureRegistration -Runtime $t.runtime -RathenaRoot $t.rathena -Policy $policy -ExePath $t.exe|Out-Null
    }
    Require ($codes[0] -eq 0 -and $codes[1] -eq 0 -and $codes[2] -eq 1) ('drop pattern '+($codes -join ','))
  }

  # ---- S2/S4 launcher refusals with no process created (T3, T3b, T3c, T1)
  $mutations=@(
    @{n='missing AegisName';f='db/re/item_db_etc.yml';t=($header+"Body:`n  - Id: 3000`n    Name: NoAegis`n");code='ITEMDB_MAIN_ENTRY_INCOMPLETE'},
    @{n='tab character';f='db/re/item_db_etc.yml';t=($header+"Body:`n  - Id: 3000`n`tAegisName: Tabbed`n    Name: T`n");code='ITEMDB_SYNTAX'},
    @{n='extra top-level key';f='db/re/item_db_etc.yml';t=($header+"Extra:`n  A: 1`n"+(Body 3000 2));code='ITEMDB_SYNTAX'},
    @{n='Header Clear';f='db/re/item_db_etc.yml';t=("Header:`n  Type: ITEM_DB`n  Version: 3`n  Clear: true`n"+(Body 3000 2));code='ITEMDB_HEADER_KEY'},
    @{n='accident file as db/re/item_db.yml without Footer Imports';f='db/item_db.yml';t=($header+(Body 500 63));code='ITEMDB_IMPORTS_MISSING'},
    @{n='use_sql_db yes';f='conf/inter_athena.conf';t="use_sql_db: yes`n";code='ITEMDB_SQL_SOURCE'},
    @{n='console_silent 2';f='conf/map_athena.conf';t="console_silent: 2`n";code='ITEMDB_STATUS_SILENCED'}
  )
  foreach($m in $mutations){
    Case ('T1/T3 '+$m.n+' is refused by a protected slot before any process is created') {
      $t=New-Tree;$chain=Get-MapItemDbChain -RathenaRoot $t.rathena;Register-Tree $t (Policy-For $chain)
      Put (Join-Path $t.rathena $m.f) $m.t
      $spawns=0
      $spawn={$script:spawnCount++;throw 'a process must not be created'}
      $script:spawnCount=0
      $msg=$null
      try{Invoke-MapGuardedLaunch -Spawn $spawn -Runtime $t.runtime -RathenaRoot $t.rathena -ExePath $t.exe -StdoutPath (Join-Path $t.root 'o.log') -StderrPath (Join-Path $t.root 'e.log') -OnCreated {} -OnValidated {} -TimeoutMilliseconds 500|Out-Null}catch{$msg=$_.Exception.Message}
      Require ($msg -and $msg -like ('*'+$m.code+'*') -and $script:spawnCount -eq 0) ('expected '+$m.code+' before spawn, got: '+$msg)
    }
  }

  # ---- L (T4-T7d, T8d, T11)
  Case 'T4 per-entry writes with the end marker but not every file: LINES_MISSING at the end-marker round' {
    $t=New-Tree;$chain=Get-MapItemDbChain -RathenaRoot $t.rathena
    $out=@("[Status]: Done reading '10' entries in 'db/re/item_db_usable.yml'","[Status]: Done reading '1' entries in 'db/re/item_noequip.txt'.")
    Expect-Code 'MAP_ITEMDB_LINES_MISSING' {Run-Load $chain $out}
  }
  Case 'T5 loaded count differs from the static count: COUNT_MISMATCH before any char login line' {
    $t=New-Tree;$chain=Get-MapItemDbChain -RathenaRoot $t.rathena
    Expect-Code 'MAP_ITEMDB_COUNT_MISMATCH' {Run-Load $chain (Good-Lines $chain @{'db/re/item_db_equip.yml'=7})}
  }
  Case 'T5b Native health line: clear=1 and a wrong size are separate failures' {
    $t=New-Tree;$chain=Get-MapItemDbChain -RathenaRoot $t.rathena
    foreach($case in @(@{rh="mode=2 ok=1 size=$($chain.expected_size) skipped=0 errors=0 clear=1 required_ok=1";code='MAP_ITEMDB_CLEAR_SEEN'},@{rh="mode=2 ok=1 size=9 skipped=0 errors=0 clear=0 required_ok=1";code='MAP_ITEMDB_SIZE_MISMATCH'})){
      $load=New-MapItemDbLoadState -Chain $chain -NativeModeRequired 2 -EffectiveMode 2
      $lines=@(Good-Lines $chain|Where-Object {$_ -notlike '*item_noequip*'})+("[Status]: ITEMDB_HEALTH "+$case.rh)
      Expect-Code $case.code {Update-MapItemDbLoad -State $load -StdoutLines $lines}
    }
  }
  Case 'T5c under Native mode 2 the end marker does not conclude the load; only the health line does' {
    $t=New-Tree;$chain=Get-MapItemDbChain -RathenaRoot $t.rathena
    $load=New-MapItemDbLoadState -Chain $chain -NativeModeRequired 2 -EffectiveMode 2
    $first=Update-MapItemDbLoad -State $load -StdoutLines (Good-Lines $chain)
    Require ($first -eq $false -and -not $load.done) 'the item_noequip line concluded an N1 load before the health line'
    $second=Update-MapItemDbLoad -State $load -StdoutLines @("[Status]: ITEMDB_HEALTH mode=2 ok=1 size=$($chain.expected_size) skipped=0 errors=0 clear=0 required_ok=1")
    Require ($second -eq $true -and $load.verdict -ceq 'PASS') 'health line did not finish the load'
  }
  Case 'T6 stderr item_db error lines (with ANSI colour) are counted and fail past the budget' {
    $t=New-Tree;$chain=Get-MapItemDbChain -RathenaRoot $t.rathena
    $esc=[string][char]27
    Expect-Code 'MAP_ITEMDB_LOAD_ERRORS' {Run-Load $chain (Good-Lines $chain) @(($esc+"[31m[Error]: Occurred in file 'db/re/item_db_etc.yml'"+$esc+'[0m'))}
    $ok=Run-Load $chain (Good-Lines $chain) @(("[Error]: Occurred in file 'db/re/item_db_etc.yml'")) 1
    Require ($ok.result -eq $true) 'a budget of one registered error line should pass'
  }
  Case 'T7 healthy variants pass: normal, +8 entries, 50 moved between files, 20 removed' {
    foreach($shape in @(@(10,10,10),@(10,10,18),@(60,10,10),@(10,10,0))){
      $t=New-Tree $shape[0] $shape[1] $shape[2]
      if($shape[2] -eq 0){Put (Join-Path $t.rathena 'db/re/item_db_etc.yml') ($header+"Body:`n")}
      $chain=Get-MapItemDbChain -RathenaRoot $t.rathena
      $r=Run-Load $chain (Good-Lines $chain);Require ($r.result -eq $true -and $r.load.verdict -ceq 'PASS') ('shape '+($shape -join '/')+' did not pass')
    }
  }
  Case 'T7b/T7d real-log byte shapes: lone CR terminators, ANSI, trailing period, no Loading line for the root file' {
    $t=New-Tree;$chain=Get-MapItemDbChain -RathenaRoot $t.rathena
    $esc=[string][char]27
    $text=''
    foreach($f in $chain.files|Where-Object has_body){$text+=($esc+"[0m[Status]: Loading '"+$f.static+"' entries in '"+$f.rel+"'"+$esc+"[0m`r")+("[Status]: Done reading '"+$f.static+"' entries in '"+$f.rel+"'.`r")}
    $text+="[Status]: Done reading '1' entries in 'db/re/item_noequip.txt'.`r`n"
    $p=Join-Path $t.root 'real.out.log';[IO.File]::WriteAllText($p,$text)
    $cursor=New-MapLogCursor -Path $p;$lines=@(Read-MapLogCursor -Cursor $cursor)
    Require ($lines.Count -ge 7) ('cursor produced '+$lines.Count+' lines')
    Require ((Run-Load $chain $lines).result -eq $true) 'real byte shapes were not accepted'
  }
  Case 'T7c timestamp-format prefix on every line does not change the verdict' {
    $t=New-Tree;$chain=Get-MapItemDbChain -RathenaRoot $t.rathena
    $stamped=@(Good-Lines $chain|ForEach-Object {'[2026-10-18 12:00:00] '+$_})
    Require ((Run-Load $chain $stamped).result -eq $true) 'timestamp prefix broke the parser'
  }
  Case 'T8d no verdict before the deadline, exit before the item_db, and a char login before the verdict: each kills, none leaves a refusal mark' {
    foreach($shape in @('timeout','exit','late')){
      $t=New-Tree;$chain=Get-MapItemDbChain -RathenaRoot $t.rathena;Register-Tree $t (Policy-For $chain)
      $script:kills=0;$script:spawned=0
      $spawn={
        $script:spawned++
        $c=[pscustomobject]@{Id=77;HasExited=$false}
        $c|Add-Member ScriptMethod Refresh {};$c|Add-Member ScriptMethod Kill {$script:kills++;$this.HasExited=$true}
        if($shape -eq 'exit'){$c.HasExited=$true;Put (Join-Path $t.root 'e.log') "[Error]: conf problem not about item_db`n"}
        if($shape -eq 'late'){Put (Join-Path $t.root 'o.log') "Successfully logged on to Char Server`nServer is 'ready' and listening`n"}
        return $c
      }
      $expect=@{timeout='MAP_ITEMDB_VERDICT_TIMEOUT';exit='MAP_ITEMDB_EXITED';late='MAP_ITEMDB_VERDICT_LATE'}[$shape]
      Put (Join-Path $t.root 'o.log') '';Put (Join-Path $t.root 'e.log') ''
      $msg=$null;try{Invoke-MapGuardedLaunch -Spawn $spawn -Runtime $t.runtime -RathenaRoot $t.rathena -ExePath $t.exe -StdoutPath (Join-Path $t.root 'o.log') -StderrPath (Join-Path $t.root 'e.log') -OnCreated {} -OnValidated {} -TimeoutMilliseconds 300|Out-Null}catch{$msg=$_.Exception.Message}
      Require ($msg -like ($expect+'*')) ($shape+': '+$msg)
      Require (@(Read-ItemDbRefusalList -Runtime $t.runtime).Count -eq 0) ($shape+' left a refusal mark')
      if($shape -ne 'exit'){Require ($script:kills -eq 1) ($shape+': kill count '+$script:kills)}
      # the same files are judged again from scratch on the next start
      Require ($null -eq (Get-MapItemDbRefusal -Runtime $t.runtime -Key (Check $t).key)) ($shape+' key was marked')
    }
  }

  # ---- T31 import graph rows not covered by the foundation suite (v7 rows 8, 9 and f via the guard conf reader)
  Case 'T31 uppercase ITEM_DB_HEALTH_MODE and IMPORT keys are honoured exactly like Native (strcmpi)' {
    $t=New-Tree
    Put (Join-Path $t.rathena 'conf/battle_athena.conf') "item_db_health_mode: 2`nIMPORT: conf/extra.conf`n"
    Put (Join-Path $t.rathena 'conf/extra.conf') "ITEM_DB_HEALTH_MODE: 0`n"
    $g=Get-MapItemDbGuardConf $t.rathena
    Require ($g.mode -eq 0 -and $g.mode_source -ceq 'conf/extra.conf:1' -and @($g.files).Count -eq 2) ('mode '+$g.mode+' from '+$g.mode_source+' files '+(@($g.files) -join ','))
  }
  Case 'T31 a mode line that Native would not parse is an ambiguous_line fault, a commented one is ignored' {
    $t=New-Tree
    foreach($case in @(@("item_db_health_mode : 2`n",$true),@(" item_db_health_mode: 2`n",$true),@("//item_db_health_mode: 2`n",$false))){
      Put (Join-Path $t.rathena 'conf/battle_athena.conf') $case[0]
      $g=Get-MapItemDbGuardConf $t.rathena
      $has=[bool](@($g.faults|Where-Object {$_ -like '*:ambiguous_line:*'}).Count)
      Require ($has -eq $case[1]) ('ambiguity for ['+$case[0].Trim()+'] was '+$has)
    }
  }
}finally{
  foreach($r in $roots){try{Remove-GuardFixtureRoot $r}catch{}}
  $failed=@($results|Where-Object {-not $_.passed})
  $doc=[ordered]@{suite='itemdb-rules';scope='Component subset, not T1-T38 acceptance';passed=@($results|Where-Object passed).Count;failed=$failed.Count;cases=$results}
  if($EvidencePath){[IO.File]::WriteAllText($EvidencePath,($doc|ConvertTo-Json -Depth 6),[Text.UTF8Encoding]::new($false))}
  $doc|ConvertTo-Json -Depth 6
  if($failed.Count){exit 1}
}
