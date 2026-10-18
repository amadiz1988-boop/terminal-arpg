[CmdletBinding()]
param([string]$LibraryRoot,[string]$EvidencePath)
$ErrorActionPreference='Stop'
if(-not $LibraryRoot){$LibraryRoot=Split-Path -Parent $PSScriptRoot}
$results=[Collections.Generic.List[object]]::new()
function Require([bool]$Condition,[string]$Message){if(-not $Condition){throw $Message}}
function Case([string]$Name,[scriptblock]$Check){
  try{& $Check;$results.Add([pscustomobject]@{name=$Name;passed=$true;error=$null})}
  catch{$results.Add([pscustomobject]@{name=$Name;passed=$false;error=$_.Exception.Message;at=$_.ScriptStackTrace})}
}
function Expect-Code([string]$Code,[scriptblock]$Check){
  try{& $Check|Out-Null}catch{Require ($_.Exception.Message.StartsWith($Code)) ('wrong code: '+$_.Exception.Message);return}
  throw ('missing error: '+$Code)
}
$repo=Split-Path -Parent (Split-Path -Parent (Split-Path -Parent $PSScriptRoot))
$root=Join-Path $repo ('.local\itemdb-guard-fixtures\'+[guid]::NewGuid().ToString('N'))
$runtime=Join-Path $root 'state'
function Put([string]$Rel,[string]$Text){
  $p=Join-Path $root $Rel
  [IO.Directory]::CreateDirectory((Split-Path -Parent $p))|Out-Null
  [IO.File]::WriteAllText($p,$Text,[Text.UTF8Encoding]::new($false))
}
try{
  . (Join-Path $LibraryRoot 'itemdb-guard.lib.ps1')
  # Every authority below is fixture-only. Never query the real host, tasks or production state.
  function Resolve-MapSlotIdentity {return $script:identity}
  function Get-MapItemDbSlot {return $script:slot}
  function Write-MapItemDbAudit {param($Runtime,$Action,$Key,$Codes,$Data);$script:audit.Add($Action)}
  function Write-MapItemDbRefusal {param($Runtime,$Key,$Code);$script:refusals.Add($Code)}
  function Get-MapItemDbRefusal {return $null}
  $header="Header:`n  Type: ITEM_DB`n  Version: 3`n"
  Put 'db/item_db.yml' ($header+"Footer:`n  Imports:`n    - Path: db/re/item_db_usable.yml`n    - Path: db/re/item_db_equip.yml`n    - Path: db/re/item_db_etc.yml`n")
  $index=500
  foreach($kind in @('usable','equip','etc')){
    Put ('db/re/item_db_'+$kind+'.yml') ($header+"Body:`n  - Id: $index`n    AegisName: Item_$index`n    Name: Item $index`n")
    $index++
  }
  Put 'conf/inter_athena.conf' "use_sql_db: no`n"
  Put 'conf/map_athena.conf' "console_silent: 0`n"
  Put 'conf/battle_athena.conf' "item_db_health_mode: 0`n"
  Put 'map-server.exe' 'fixture, not executable'
  [IO.Directory]::CreateDirectory($runtime)|Out-Null
  $chain=Get-MapItemDbChain $root
  $good=@($chain.files|Where-Object has_body|ForEach-Object {"[Status]: Done reading '1' entries in '$($_.rel)'"})
  $good+="[Status]: Loading '1' entries in 'db/re/item_noequip.txt'"
  $script:identity=[pscustomobject]@{mode='ISOLATED';reason=$null;protected=$false;warnings=@();baseline_writable=$false}
  $script:slot=[pscustomobject]@{protected=$false;policy=$null;registration=$null;pending=$null;policy_code=$null;pending_code=$null}
  $out=Join-Path $root 'map.out.log';$err=Join-Path $root 'map.err.log'
  $script:spawnCount=0;$script:kills=0;$script:created=0;$script:validated=0
  $script:audit=[Collections.Generic.List[string]]::new();$script:refusals=[Collections.Generic.List[string]]::new()
  function Reset-Launch {
    $script:spawnCount=0;$script:kills=0;$script:created=0;$script:validated=0;$script:audit.Clear();$script:refusals.Clear()
    Put 'map.out.log' '';Put 'map.err.log' ''
    $script:child=[pscustomobject]@{Id=31415;HasExited=$false;StartTime=[datetime]::UtcNow}
    $script:child|Add-Member ScriptMethod Refresh {}
    $script:child|Add-Member ScriptMethod Kill {$script:kills++;$this.HasExited=$true}
  }
  $spawn={
    $script:spawnCount++
    [IO.File]::WriteAllText($out,($script:lines -join "`n")+"`n")
    [IO.File]::WriteAllText($err,$script:errors)
    return $script:child
  }
  $launchArgs=@{Runtime=$runtime;RathenaRoot=$root;ExePath=(Join-Path $root 'map-server.exe');StdoutPath=$out;StderrPath=$err;Spawn=$spawn;TimeoutMilliseconds=150;
    OnCreated={param($p);$script:created++};OnValidated={param($p);$script:validated++}}
  Case 'T25 missing lifecycle is free without creating a file' {
    Require ((Test-MapLifecycleOwnership -Runtime $runtime).allowed) 'missing lock refused'
    Require (-not [IO.File]::Exists((Join-Path $runtime 'lifecycle.lock'))) 'reader created lifecycle lock'
  }
  Case 'T25 nonexistent runtime is free without creating directory' {
    $missing=Join-Path $root 'not-created'
    Require ((Test-MapLifecycleOwnership -Runtime $missing).allowed) 'missing directory refused'
    Require (-not [IO.Directory]::Exists($missing)) 'reader created runtime'
  }
  Case 'T17c own STARTING lifecycle JSON is allowed' {
    try{
      Put 'state/lifecycle.lock' (@{mode='STARTING';pid=$PID}|ConvertTo-Json)
      Require ((Test-MapLifecycleOwnership -Runtime $runtime).allowed) 'self lock refused'
    }finally{[IO.File]::Delete((Join-Path $runtime 'lifecycle.lock'))}
  }
  Case 'T25 live other PID lifecycle JSON is refused' {
    $other=[Diagnostics.Process]::GetCurrentProcess()
    try{
      Put 'state/lifecycle.lock' (@{mode='STOPPING';pid=$other.Id}|ConvertTo-Json)
      Expect-Code 'MAP_LAUNCH_LIFECYCLE_BUSY' {Test-MapLifecycleOwnership -Runtime $runtime}
    }finally{[IO.File]::Delete((Join-Path $runtime 'lifecycle.lock'));$other.Dispose()}
  }
  Case 'T25 exclusive lifecycle handle without ticket is refused' {
    $h=[IO.File]::Open((Join-Path $runtime 'lifecycle.lock'),'OpenOrCreate','ReadWrite','None')
    try{Expect-Code 'MAP_LAUNCH_LIFECYCLE_BUSY:handle' {Test-MapLifecycleOwnership -Runtime $runtime}}
    finally{$h.Dispose();[IO.File]::Delete((Join-Path $runtime 'lifecycle.lock'))}
  }
  Case 'T25 held lifecycle prevents actual launch before spawn' {
    Reset-Launch;$script:lines=$good;$script:errors=''
    $h=[IO.File]::Open((Join-Path $runtime 'lifecycle.lock'),'OpenOrCreate','ReadWrite','None')
    try{
      Expect-Code 'MAP_LAUNCH_LIFECYCLE_BUSY:handle' {Invoke-MapGuardedLaunch @launchArgs}
      Require ($script:spawnCount -eq 0) 'launch bypassed lifecycle holder'
    }finally{$h.Dispose();[IO.File]::Delete((Join-Path $runtime 'lifecycle.lock'))}
  }
  Case 'T16 unprotected healthy launch has no guard state files' {
    Reset-Launch;$script:lines=$good;$script:errors=''
    $r=Invoke-MapGuardedLaunch @launchArgs
    Require ($r.load.verdict -eq 'PASS' -and $script:spawnCount -eq 1 -and $script:created -eq 1 -and $script:validated -eq 1 -and $script:kills -eq 0) 'healthy launch lifecycle wrong'
    Require (@(Get-ChildItem -LiteralPath $runtime -File).Count -eq 0) 'unprotected guard wrote files'
    Require ($script:audit.Count -eq 0) 'unprotected launch wrote audit'
  }
  Case 'T1 bad Imports refuses before spawn' {
    Reset-Launch;$script:lines=$good;$script:errors=''
    try{
      Put 'db/item_db.yml' $header
      Expect-Code 'ITEMDB_IMPORTS_MISSING' {Invoke-MapGuardedLaunch @launchArgs}
      Require ($script:spawnCount -eq 0 -and $script:kills -eq 0) 'bad static data spawned or killed a child'
    }finally{Put 'db/item_db.yml' ($header+"Footer:`n  Imports:`n    - Path: db/re/item_db_usable.yml`n    - Path: db/re/item_db_equip.yml`n    - Path: db/re/item_db_etc.yml`n")}
  }
  Case 'L bad RD immediately kills only new child' {
    Reset-Launch;$script:lines=@("[Status]: Done reading '0' entries in 'db/re/item_db_usable.yml'",$good[-1]);$script:errors=''
    Expect-Code 'MAP_ITEMDB_COUNT_MISMATCH' {Invoke-MapGuardedLaunch @launchArgs}
    Require ($script:kills -eq 1 -and $script:validated -eq 0) 'unvalidated child survived'
  }
  Case 'L publication failure also kills new child' {
    Reset-Launch;$script:lines=$good;$script:errors=''
    $copy=$launchArgs.Clone();$copy.OnCreated={throw 'FIXTURE_PUBLICATION_FAILED'}
    Expect-Code 'FIXTURE_PUBLICATION_FAILED' {Invoke-MapGuardedLaunch @copy}
    Require ($script:kills -eq 1) 'publication exception leaked child'
  }
  Case 'L timeout is bounded and kills new child' {
    Reset-Launch;$script:lines=@('still loading');$script:errors=''
    $watch=[Diagnostics.Stopwatch]::StartNew()
    Expect-Code 'MAP_ITEMDB_VERDICT_TIMEOUT' {Invoke-MapGuardedLaunch @launchArgs}
    Require ($script:kills -eq 1 -and $watch.ElapsedMilliseconds -lt 2000) 'timeout unbounded or leaked child'
  }
  Case 'L stderr hard error wins over already exited child' {
    Reset-Launch;$script:child.HasExited=$true;$script:lines=@();$script:errors="ITEMDB_HEALTH_FAIL`n"
    Expect-Code 'ITEMDB_HEALTH_FAIL' {Invoke-MapGuardedLaunch @launchArgs}
  }
  Case 'L ready before verdict is never waived' {
    Reset-Launch;$script:lines=@("[Status]: Server is 'ready' and listening");$script:errors=''
    Expect-Code 'MAP_ITEMDB_VERDICT_LATE' {Invoke-MapGuardedLaunch @launchArgs}
    Require ($script:kills -eq 1) 'late verdict did not kill'
  }
  Case 'L cursor rejects unbounded unterminated lines' {
    Put 'map.out.log' ('x'*65537)
    Expect-Code 'MAP_ITEMDB_LOG_LINE_TOO_LONG' {Read-MapLogCursor (New-MapLogCursor $out)}
  }
  Case 'L cursor detects truncation rather than keeping stale offset' {
    Put 'map.out.log' "first`n"
    $c=New-MapLogCursor $out;Read-MapLogCursor $c|Out-Null
    Put 'map.out.log' ''
    Expect-Code 'MAP_ITEMDB_LOG_TRUNCATED' {Read-MapLogCursor $c}
  }
  Case 'L stale healthy logs cannot validate a new child' {
    Reset-Launch;$script:lines=$good;$script:errors=''
    Put 'map.out.log' (($good -join "`n")+"`n")
    Expect-Code 'MAP_ITEMDB_LOG_NOT_FRESH' {Invoke-MapGuardedLaunch @launchArgs}
    Require ($script:spawnCount -eq 0 -and $script:kills -eq 0) 'stale log reached spawn'
  }
  Case 'L stdout observation drains already preceding stderr before verdict' {
    Reset-Launch;$script:lines=$good;$script:errors=''
    $original=${function:Read-MapLogCursor};$script:cursorReader=$original;$script:injected=$false
    try{
      function Read-MapLogCursor {
        param($Cursor)
        if($Cursor.path -eq $out -and -not $script:injected){
          $script:injected=$true;[IO.File]::WriteAllText($err,"ITEMDB_HEALTH_FAIL`n")
        }
        & $script:cursorReader -Cursor $Cursor
      }
      Expect-Code 'ITEMDB_HEALTH_FAIL' {Invoke-MapGuardedLaunch @launchArgs}
      Require ($script:kills -eq 1 -and $script:validated -eq 0) 'cross-stream failure validated'
    }finally{Set-Item Function:Read-MapLogCursor -Value $original}
  }
  Case 'L process exit drains final Native content failure' {
    Reset-Launch;$script:lines=@();$script:errors=''
    $script:child|Add-Member ScriptMethod Refresh {
      if(-not $this.HasExited){[IO.File]::WriteAllText($err,"ITEMDB_HEALTH_FAIL`n");$this.HasExited=$true}
    } -Force
    Expect-Code 'ITEMDB_HEALTH_FAIL' {Invoke-MapGuardedLaunch @launchArgs}
    Require ($script:validated -eq 0) 'exited child validated'
  }
  Case 'L log cursor caps per-read bytes independently of line length' {
    Put 'map.out.log' ((('x'*63)+"`n")*5000)
    $c=New-MapLogCursor $out;$lines=@(Read-MapLogCursor $c)
    Require ($c.offset -gt 0 -and $c.offset -le 256KB) 'log read exceeds per-read processing bound'
    Require ($lines.Count -le 4096) 'line count exceeds bounded input'
  }
  Case 'L log cursor rejects cumulative byte overflow without allocation' {
    Put 'map.out.log' "next`n";$c=New-MapLogCursor $out;$c.bytes_read=8MB
    Expect-Code 'MAP_ITEMDB_LOG_TOO_LARGE' {Read-MapLogCursor $c}
  }
  # A valid registered item_db is allowed for every STRICT reason (v7 section 0).
  $script:slot.protected=$true
  $script:slot.policy=[pscustomobject]@{native_mode_required=0;bootstrap_err_max=0;required_files=(Get-ItemDbDefaultRequiredFiles);approved_baseline=@{size=4}}
  $script:slot.registration=[pscustomobject]@{chain_sha256=$chain.chain_sha256;itemdb_err_lines=0;approved_baseline=@{size=4}}
  foreach($reason in @('PRODUCTION','UNCLASSIFIED','IDENTITY_ERROR','IMPERSONATION')){
    Case ('T38 STRICT '+$reason+' does not refuse healthy item_db') {
      Reset-Launch;$script:lines=$good;$script:errors=''
      $script:identity=[pscustomobject]@{mode='STRICT';reason=$reason;protected=$true;warnings=@('fixture-warning');baseline_writable=$false}
      $r=Invoke-MapGuardedLaunch @launchArgs
      Require ($script:spawnCount -eq 1 -and $r.load.verdict -eq 'PASS') 'identity prevented launch'
      Require (@($script:audit|Where-Object {$_ -eq 'IDENTITY_WARNING'}).Count -eq 1) 'identity warning not audited once'
      $exclusive=Enter-ItemDbGuardExclusive -Runtime $runtime
      Exit-ItemDbGuard -Handle $exclusive
    }
  }
  Case 'T38 slot loader cannot relax STRICT protection' {
    Reset-Launch;$script:lines=$good;$script:errors='';$script:slot.protected=$false
    try{
      Expect-Code 'ITEMDB_POLICY_INCOMPLETE' {Invoke-MapGuardedLaunch @launchArgs}
      Require ($script:spawnCount -eq 0) 'strict protection relaxed by slot loader'
    }finally{$script:slot.protected=$true}
  }
  Case 'T38 warning audit failure does not block healthy item_db' {
    Reset-Launch;$script:lines=$good;$script:errors='';$original=${function:Write-MapItemDbAudit}
    try{
      function Write-MapItemDbAudit {param($Runtime,$Action,$Key,$Codes,$Data);throw 'FIXTURE_AUDIT_UNWRITABLE'}
      $r=Invoke-MapGuardedLaunch @launchArgs
      Require ($r.itemdb_ok -and $script:validated -eq 1 -and $script:kills -eq 0) 'audit-only failure blocked healthy data'
      Require (@($r.warnings|Where-Object {$_ -like 'ITEMDB_AUDIT_WRITE_FAILED:*'}).Count -gt 0) 'audit loss not surfaced'
    }finally{Set-Item Function:Write-MapItemDbAudit -Value $original}
  }
  Case 'L refusal audit failure preserves content code and attempts refusal record' {
    Reset-Launch;$script:lines=@();$script:errors="ITEMDB_HEALTH_FAIL`n";$original=${function:Write-MapItemDbAudit}
    try{
      function Write-MapItemDbAudit {param($Runtime,$Action,$Key,$Codes,$Data);throw 'FIXTURE_AUDIT_UNWRITABLE'}
      Expect-Code 'ITEMDB_HEALTH_FAIL' {Invoke-MapGuardedLaunch @launchArgs}
      Require ($script:kills -eq 1 -and $script:refusals.Count -eq 1) 'audit failure skipped kill/refusal'
    }finally{Set-Item Function:Write-MapItemDbAudit -Value $original}
  }
  Case 'T25 guard exclusive blocks protected launch before spawn' {
    Reset-Launch;$script:lines=$good;$script:errors=''
    $h=Enter-ItemDbGuardExclusive -Runtime $runtime
    try{
      Expect-Code 'MAP_LAUNCH_LIFECYCLE_BUSY:guard' {Invoke-MapGuardedLaunch @launchArgs}
      Require ($script:spawnCount -eq 0) 'spawned during writer lock'
    }finally{Exit-ItemDbGuard -Handle $h}
  }
  Case 'T25 guard shared stays held from static check through L' {
    Reset-Launch;$script:lines=$good;$script:errors=''
    $copy=$launchArgs.Clone();$copy.OnCreated={
      param($p)
      Expect-Code 'LIFECYCLE_BUSY:guard' {Enter-ItemDbGuardExclusive -Runtime $runtime}
      $script:created++
    }
    Invoke-MapGuardedLaunch @copy|Out-Null
    Require ($script:created -eq 1 -and $script:validated -eq 1) 'guard lifetime wrong'
  }
  Case 'L protected content failure records refusal and releases shared lock' {
    Reset-Launch;$script:lines=@();$script:errors="Occurred in file 'db/re/item_db_usable.yml'`n"
    Expect-Code 'MAP_ITEMDB_LOAD_ERRORS' {Invoke-MapGuardedLaunch @launchArgs}
    Require ($script:kills -eq 1 -and $script:refusals.Count -eq 1) 'content failure not remembered'
    $exclusive=Enter-ItemDbGuardExclusive -Runtime $runtime;Exit-ItemDbGuard -Handle $exclusive
  }
  Case 'L protected deadline is not a permanent content refusal' {
    Reset-Launch;$script:lines=@();$script:errors=''
    Expect-Code 'MAP_ITEMDB_VERDICT_TIMEOUT' {Invoke-MapGuardedLaunch @launchArgs}
    Require ($script:kills -eq 1 -and $script:refusals.Count -eq 0) 'timeout permanently refused content'
  }
}finally{
  if([IO.Directory]::Exists($root)){[IO.Directory]::Delete($root,$true)}
  $failed=@($results|Where-Object {-not $_.passed}).Count
  $json=[ordered]@{suite='itemdb-launch';scope='Component subset, not T1-T38 acceptance';passed=($results.Count-$failed);failed=$failed;cases=@($results)}|ConvertTo-Json -Depth 8
  if($EvidencePath){[IO.File]::WriteAllText($EvidencePath,$json,[Text.UTF8Encoding]::new($false))}
  Write-Output $json
}
if($failed){exit 1}
