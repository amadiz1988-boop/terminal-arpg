[CmdletBinding()]
param([string]$StackScript,[string]$LibraryRoot,[string]$EvidencePath,[string]$CaseFilter)
# I-41 setup gate in the real ro-stack.ps1 (design 2.0.5, 3.8, 6.1: T23, T23c, T29 rows 17-30, T32 for setup -ReinitializeSlot).
# The script under test runs as a real hidden powershell.exe child in a fixture project; git, MSBuild, the MariaDB client, services,
# ports and host facts are recorders (itemdb-ro-stack-hook.ps1). Refusal rows assert 0 file writes and 0 git/MSBuild/SQL/service effects.
$ErrorActionPreference='Stop'
if(-not $LibraryRoot){$LibraryRoot=Split-Path -Parent $PSScriptRoot}
if(-not $StackScript){$StackScript=Join-Path $LibraryRoot 'ro-stack.ps1'}
$results=[Collections.Generic.List[object]]::new()
function Require([bool]$Condition,[string]$Message){if(-not $Condition){throw $Message}}
function Case([string]$Name,[scriptblock]$Check){
  if($CaseFilter -and $Name -notmatch $CaseFilter){return}
  try{& $Check;$results.Add([pscustomobject]@{name=$Name;passed=$true;error=$null})}
  catch{$results.Add([pscustomobject]@{name=$Name;passed=$false;error=$_.Exception.Message;at=$_.ScriptStackTrace})}
}
. (Join-Path $PSScriptRoot 'itemdb-ro-stack-harness.lib.ps1')
$fixtures=[Collections.Generic.List[object]]::new()
function Add-Fx($fx){$fixtures.Add($fx);return $fx}
$effectKinds=@('git','msbuild','find_msbuild','sql','find_mariadb_client','get_service','start_service','stop_service','checkout','spawn')
function Effects($fx){return @(Get-RoStackEvents $fx|Where-Object {$_.kind -in $effectKinds})}
$DevPsd1=@{MariaDbService="'dev_mariadb'";MariaDbPort='3309';MainDatabase="'devdb'";LogDatabase="'devdb_log'";DatabaseUser="'devuser'";LoginPort='7001';CharacterPort='7002';MapPort='7003'}
$hostProd={ # production host with a good marker; the marker body is generated from the library constants (no file is read or written)
  $m=New-ProductionMarkerContent -Receipt 'fixture' -ApprovedBy 'fixture' -AuditHead 'fixture'
  return @{root=$true;rathena_root=$true;task=$true;marker_state='OK';marker=$m}
}
function Prepare-SetupTree($fx){
  # What setup needs on disk besides its own writes (the pinned checkouts are recorders, so the directories are pre-made).
  foreach($d in @('conf\import','db\import','npc\custom','src\map')){[IO.Directory]::CreateDirectory((Join-Path $fx.Rathena $d))|Out-Null}
  foreach($d in @('tables','src\Interface')){[IO.Directory]::CreateDirectory((Join-Path (Join-Path $fx.Runtime 'openkore') $d))|Out-Null}
  Write-RoStackFixtureFile (Join-Path $fx.Rathena 'src\map\pc.hpp') "// fixture`n"
  Write-RoStackFixtureFile (Join-Path $fx.Rathena 'npc\scripts_custom.conf') "// fixture`n"
  foreach($n in @('login-server.exe','char-server.exe','map-server.exe')){if(-not [IO.File]::Exists((Join-Path $fx.Rathena $n))){[IO.File]::WriteAllText((Join-Path $fx.Rathena $n),'fixture, not executable')}}
}
function New-SetupFx {
  param([ValidateSet('Iso','NonIso')][string]$Place='Iso',[hashtable]$Psd1=(Get-RoStackIsolatedPsd1),[hashtable]$Scenario=@{},[switch]$Protected,[switch]$Prepared,[switch]$NoRathena)
  $fx=Add-Fx (New-RoStackFixture -StackScript $StackScript -Place $Place -Psd1 $Psd1 -Scenario $Scenario -Protected:$Protected -SetupAssets -NoRathena:$NoRathena)
  if($Prepared){Prepare-SetupTree $fx}
  return $fx
}
function Run-Setup($fx,[string[]]$Arguments=@('setup'),[switch]$Password){
  $envs=@{};if($Password){$envs['RO_DB_ROOT_PASSWORD']='fixture-root-pw'}
  $r=Invoke-RoStack -Fx $fx -Arguments $Arguments -Env $envs
  Require (-not $r.timed_out) 'setup timed out'
  return $r
}
function Assert-Refused($fx,$r,[string]$Reason,$Before){
  Require ($r.exit -eq 5) ('exit '+$r.exit+' '+$r.out+$r.err)
  $line=@($r.out -split "`r?`n"|Where-Object {$_ -like 'SETUP_REFUSED_PRODUCTION*'})
  Require ($line.Count -eq 1) ('refusal line count '+$line.Count+': '+$r.out+$r.err)
  Require ($line[0] -ceq ('SETUP_REFUSED_PRODUCTION reason='+$Reason+' root='+$fx.Root+' db_port='+$script:expectedPort)) ('refusal line: '+$line[0])
  $eff=@(Effects $fx);Require ($eff.Count -eq 0) ('effects: '+(($eff|ForEach-Object kind) -join ','))
  $diff=@(Compare-RoStackTree $Before (Get-RoStackTree $fx));Require ($diff.Count -eq 0) ('files written: '+($diff -join ','))
}
function Refusal-Row($fx,[string]$Reason,[int]$Port,[switch]$Password){
  $before=Get-RoStackTree $fx;$script:expectedPort=$Port
  $r=Run-Setup $fx -Password:$Password
  Assert-Refused $fx $r $Reason $before
}
try{
  . (Join-Path $LibraryRoot 'itemdb-guard.lib.ps1')

  # ---- T29 rows 17-24, 30: the identity gate decides before any effect
  Case 'T29-17 production host, non-isolated checkout, default psd1, no conf yet -> production_target, 0 effects, 0 files' {
    $fx=New-SetupFx -Place NonIso -Psd1 @{} -Scenario @{host_facts=(& $hostProd)} -NoRathena
    Refusal-Row $fx 'production_target' 3307
  }
  Case 'T29-17b the refusal needs no RO_DB_ROOT_PASSWORD (and still refuses with it set)' {
    $fx=New-SetupFx -Place NonIso -Psd1 @{} -Scenario @{host_facts=(& $hostProd)}
    Refusal-Row $fx 'production_target' 3307
    Refusal-Row $fx 'production_target' 3307 -Password
  }
  Case 'T29-18 existing isolated conf next to a default psd1: refused and the existing conf is never opened (exclusively locked files)' {
    $fx=New-SetupFx -Place NonIso -Psd1 @{} -Scenario @{host_facts=(& $hostProd)}
    Write-GuardFixtureRathena $fx.Rathena
    Write-RoStackIsolatedConf $fx (Get-RoStackIsolatedPsd1)
    $before=Get-RoStackTree $fx;$script:expectedPort=3307
    $handles=@()
    try{
      foreach($n in @('inter_athena.conf','map_athena.conf','char_athena.conf','login_athena.conf','battle_athena.conf')){
        $handles+=[IO.File]::Open((Join-Path $fx.Rathena "conf\$n"),[IO.FileMode]::Open,[IO.FileAccess]::ReadWrite,[IO.FileShare]::None)
      }
      $r=Run-Setup $fx
    }finally{foreach($h in $handles){$h.Dispose()}}
    Assert-Refused $fx $r 'production_target' $before
  }
  Case 'T29-19 production host, isolated psd1 values but a checkout outside the isolated paths -> unclassified' {
    $fx=New-SetupFx -Place NonIso -Scenario @{host_facts=(& $hostProd)}
    Refusal-Row $fx 'unclassified' 3308
  }
  Case 'T29-20 isolated path and values but MariaDbService is the production service -> production_target' {
    $psd1=Get-RoStackIsolatedPsd1;$psd1.MariaDbService="'GhostIslandROMariaDB'"
    $fx=New-SetupFx -Psd1 $psd1 -Scenario @{host_facts=(& $hostProd);service_name='GhostIslandROMariaDB'}
    Refusal-Row $fx 'production_target' 3308
  }
  Case 'T29-21 isolated path, 3308, DatabaseUser is not test_* -> refused' {
    $psd1=Get-RoStackIsolatedPsd1;$psd1.DatabaseUser="'rathena_local'"
    $fx=New-SetupFx -Psd1 $psd1 -Scenario @{host_facts=(& $hostProd)}
    Refusal-Row $fx 'unclassified' 3308
  }
  Case 'T29-23 non-production host with the default psd1 (3307) -> production_target' {
    $fx=New-SetupFx -Psd1 @{}
    Refusal-Row $fx 'production_target' 3307
  }
  Case 'T29-27 an exception while the gate judges the setup identity -> reason=identity_error (never a relaxation), 0 effects, 0 files' {
    $fx=New-SetupFx -Scenario @{host_facts=(& $hostProd);setup_conf_throws=$true}
    Refusal-Row $fx 'identity_error' 3308 -Password
  }
  Case 'T29-30 template rewritten to hard-code map_server_port: 3307 while psd1 says 3308 -> production_target (the expanded conf is checked)' {
    $fx=New-SetupFx -Scenario @{host_facts=(& $hostProd)}
    $t=Join-Path $fx.Ops 'templates\inter_conf.txt'
    $text=[IO.File]::ReadAllText($t)
    Require ($text.Contains('map_server_port: {{DB_PORT}}')) 'template shape changed'
    [IO.File]::WriteAllText($t,$text.Replace('map_server_port: {{DB_PORT}}','map_server_port: 3307'),[Text.UTF8Encoding]::new($false))
    Refusal-Row $fx 'production_target' 3308
  }
  Case 'U1 slot inside the production root (even with -ReinitializeSlot and all arguments) -> production_slot, 0 effects, 0 files' {
    $fx=New-SetupFx -Scenario @{host_facts=(& $hostProd)}
    Set-RoStackScenario $fx @{production_root=$fx.Root}
    $before=Get-RoStackTree $fx;$script:expectedPort=3308
    $r=Run-Setup $fx @('setup','-ReinitializeSlot','-Reason','x','-ApprovedBy','y') -Password
    Assert-Refused $fx $r 'production_slot' $before
  }
  foreach($row in @(@('absent','ABSENT'),@('unreadable','UNREADABLE'),@('invalid','INVALID'))){
    Case ("U-M marker $($row[1]) on a production host: even a perfect isolated slot is refused (reason=marker_$($row[0])), 0 effects, 0 files") {
      $fx=New-SetupFx -Scenario @{host_facts=@{root=$true;rathena_root=$true;task=$true;marker_state=$row[1]}}
      Refusal-Row $fx ('marker_'+$row[0]) 3308 -Password
    }
  }
  Case 'T23 protected isolated slot on a production host without a marker: setup is refused by U-M first (marker_absent), with every argument, 0 writes' {
    $fx=New-SetupFx -Protected -Scenario @{host_facts=@{root=$true;rathena_root=$true;task=$true;marker_state='ABSENT'}}
    $before=Get-RoStackTree $fx;$script:expectedPort=3308
    $r=Run-Setup $fx @('setup','-ReinitializeSlot','-Reason','x','-ApprovedBy','y') -Password
    Assert-Refused $fx $r 'marker_absent' $before
  }

  # ---- T29-22 / 24: allowed rows run the whole setup through the recorders
  Case 'T29-22 isolated path + isolated psd1 on a production host with a good marker: setup runs; every SQL call is --no-defaults ... -P 3308; no guard state files' {
    $fx=New-SetupFx -Scenario @{host_facts=(& $hostProd)} -Prepared
    $r=Run-Setup $fx -Password
    Require ($r.exit -eq 0 -and $r.out -match 'RO local stack setup completed') ('exit '+$r.exit+' '+$r.out+$r.err)
    $sql=@(Get-RoStackEvents $fx 'sql');Require ($sql.Count -gt 10) ('sql calls '+$sql.Count)
    foreach($e in $sql){
      $a=@($e.args);Require ($a[0] -ceq '--no-defaults') ('first argument is '+$a[0])
      $ix=[Array]::IndexOf($a,'-P');Require ($ix -ge 0 -and $a[$ix+1] -ceq '3308') 'port argument'
      Require (($a -join ' ') -notmatch '3307') 'a production port reached the client'
    }
    Require (@(Get-RoStackEvents $fx 'git').Count -gt 0 -and @(Get-RoStackEvents $fx 'msbuild').Count -eq 1) 'git/msbuild recorders were not reached'
    $inter=[IO.File]::ReadAllText((Join-Path $fx.Rathena 'conf\import\inter_conf.txt'))
    Require ($inter -match '(?m)^map_server_port: 3308\s*$' -and $inter -match '(?m)^log_db_db: test_log\s*$') 'conf written from the snapshot'
    Require (@(Get-RoStackStateFileNames $fx).Count -eq 0) 'setup on an unprotected slot must not write guard state'
    Require (@(Get-RoStackEvents $fx 'host_facts').Count -ge 1) 'host facts were never consulted'
  }
  Case 'T29-22b the root-password check comes after the gate: allowed slot without the password -> password error, 0 SQL, 0 git' {
    $fx=New-SetupFx -Scenario @{host_facts=(& $hostProd)} -Prepared
    $r=Run-Setup $fx
    Require ($r.exit -ne 0 -and ($r.out+$r.err) -match 'Set RO_DB_ROOT_PASSWORD before running setup') ('exit '+$r.exit+' '+$r.out+$r.err)
    Require (@(Effects $fx).Count -eq 0) 'effects before the password check'
    Require (@(Get-RoStackEvents $fx 'host_facts').Count -ge 1) 'gate did not run first'
  }
  Case 'T29-24 non-production host, dev psd1 (3309/devdb, other service, 7xxx ports), non-isolated checkout -> DEV, continues with -P 3309' {
    $fx=New-SetupFx -Place NonIso -Psd1 $DevPsd1 -Scenario @{service_name='dev_mariadb'} -Prepared
    $r=Run-Setup $fx -Password
    Require ($r.exit -eq 0 -and $r.out -match 'RO local stack setup completed') ('exit '+$r.exit+' '+$r.out+$r.err)
    $sql=@(Get-RoStackEvents $fx 'sql');Require ($sql.Count -gt 10) 'sql calls'
    foreach($e in $sql){$a=@($e.args);Require ($a[0] -ceq '--no-defaults' -and $a[[Array]::IndexOf($a,'-P')+1] -ceq '3309') 'dev port'}
  }
  Case 'T29-29 the config port changes after the gate -> next Invoke-MariaDb throws SETUP_TARGET_CHANGED, 0 SQL; conf was still written from the snapshot' {
    $fx=New-SetupFx -Scenario @{host_facts=(& $hostProd);mutate_port_after_assert=3307} -Prepared
    $r=Run-Setup $fx -Password
    Require ($r.exit -ne 0 -and ($r.out+$r.err) -match 'SETUP_TARGET_CHANGED') ('exit '+$r.exit+' '+$r.out+$r.err)
    Require (@(Get-RoStackEvents $fx 'sql').Count -eq 0 -and @(Get-RoStackEvents $fx 'find_mariadb_client').Count -eq 0) 'SQL was attempted after the target changed'
    Require (@(Get-RoStackEvents $fx 'checkout').Count -ge 1) 'the mutation hook did not fire'
    $inter=[IO.File]::ReadAllText((Join-Path $fx.Rathena 'conf\import\inter_conf.txt'))
    Require ($inter -match '(?m)^map_server_port: 3308\s*$' -and $inter -notmatch '3307') 'conf must be expanded from the frozen snapshot, not from the live config'
  }
  Case 'T29-29 unit: Invoke-MariaDb (extracted from the script under test) puts --no-defaults first, uses only the snapshot port and refuses a changed config before the client is even located' {
    $tokens=$null;$errs=$null
    $ast=[Management.Automation.Language.Parser]::ParseFile($StackScript,[ref]$tokens,[ref]$errs)
    $fn=$ast.Find({param($n)$n -is [Management.Automation.Language.FunctionDefinitionAst] -and $n.Name -eq 'Invoke-MariaDb'},$true)
    Require ($null -ne $fn) 'Invoke-MariaDb not found'
    Invoke-Expression $fn.Extent.Text
    $script:calls=@();$script:located=0
    function Find-MariaDbClient {$script:located++;return 'Invoke-UnitFakeClient'}
    function Invoke-UnitFakeClient {$script:calls+=,@($args|ForEach-Object {[string]$_});$global:LASTEXITCODE=0}
    $script:SetupTarget=[pscustomobject]@{MariaDbPort=3308}
    $config=@{MariaDbPort=3308}
    Invoke-MariaDb 'pw' 'SELECT 1;' 'test_main'|Out-Null
    Invoke-MariaDb 'pw' 'SELECT 2;'|Out-Null
    Require ($script:calls.Count -eq 2) 'two calls expected'
    foreach($c in $script:calls){Require ($c[0] -ceq '--no-defaults' -and $c[[Array]::IndexOf($c,'-P')+1] -ceq '3308') ('arguments '+($c -join ' '))}
    $config.MariaDbPort=3307
    $msg=$null;try{Invoke-MariaDb 'pw' 'SELECT 3;'|Out-Null}catch{$msg=$_.Exception.Message}
    Require ($msg -and $msg.StartsWith('SETUP_TARGET_CHANGED')) ('changed config gave '+$msg)
    Require ($script:calls.Count -eq 2 -and $script:located -eq 2) 'a changed config must stop before locating or running the client'
  }

  Case 'psd1 that contains code is never executed on the setup path either (no marker file, no setup effects)' {
    $fx=New-SetupFx -Scenario @{host_facts=(& $hostProd)} -Prepared
    $marker=Join-Path $fx.Root 'psd1-code-ran-in-setup.txt'
    $p=Join-Path $fx.Ops 'stack.config.psd1'
    [IO.File]::WriteAllText($p,[IO.File]::ReadAllText($p).Replace('StackVersion =',"Injected = `$([IO.File]::WriteAllText('$marker','ran'))`n  StackVersion ="),[Text.UTF8Encoding]::new($false))
    $r=Run-Setup $fx -Password
    Require (-not [IO.File]::Exists($marker)) 'psd1 code was executed'
    Require ($r.exit -ne 0 -and @(Effects $fx).Count -eq 0) ('exit '+$r.exit+' effects '+@(Effects $fx).Count)
  }

  # ---- T23 / T23c / T32: protected isolated slot
  function New-ProtectedSetupFx([hashtable]$Extra=@{}){
    $sc=@{host_facts=(& $hostProd)};foreach($k in $Extra.Keys){$sc[$k]=$Extra[$k]}
    return (New-SetupFx -Protected -Scenario $sc -Prepared)
  }
  Case 'T23 protected isolated slot without -ReinitializeSlot -> SETUP_REFUSED_PROTECTED_SLOT, exit 5, 0 effects, 0 files, no password needed' {
    $fx=New-ProtectedSetupFx
    $before=Get-RoStackTree $fx
    $r=Run-Setup $fx
    Require ($r.exit -eq 5 -and $r.out -match '(?m)^SETUP_REFUSED_PROTECTED_SLOT root=\S.* db_port=3308\s*$') ('exit '+$r.exit+' '+$r.out+$r.err)
    Require (@(Effects $fx).Count -eq 0) 'effects'
    $diff=@(Compare-RoStackTree $before (Get-RoStackTree $fx));Require ($diff.Count -eq 0) ('files written: '+($diff -join ','))
  }
  Case 'T23 -ReinitializeSlot without -Reason / -ApprovedBy is refused before any effect' {
    $fx=New-ProtectedSetupFx
    $before=Get-RoStackTree $fx
    foreach($args2 in @(@('setup','-ReinitializeSlot'),@('setup','-ReinitializeSlot','-Reason','why'),@('setup','-ReinitializeSlot','-ApprovedBy','who'))){
      $r=Run-Setup $fx $args2 -Password
      Require ($r.exit -eq 5 -and $r.out -match '(?m)^SETUP_REFUSED_PROTECTED_SLOT reason=reinit_needs_reason_and_approver ') (($args2 -join ' ')+' -> '+$r.exit+' '+$r.out+$r.err)
    }
    Require (@(Effects $fx).Count -eq 0) 'effects';$diff=@(Compare-RoStackTree $before (Get-RoStackTree $fx));Require ($diff.Count -eq 0) ('files written: '+($diff -join ','))
  }
  Case 'T23c -ReinitializeSlot with reason and approver: runs the setup under both locks, audits SETUP_REINIT_BEGIN/END (hashes recomputed at the end), writes no registration or pending, releases everything' {
    $fx=New-ProtectedSetupFx @{msbuild_rewrites_exe=$true}
    $exeBefore=(Get-FileHash -LiteralPath $fx.MapExe -Algorithm SHA256).Hash
    $r=Run-Setup $fx @('setup','-ReinitializeSlot','-Reason','rebuild fixture','-ApprovedBy','tester') -Password
    Require ($r.exit -eq 0 -and $r.out -match 'RO local stack setup completed') ('exit '+$r.exit+' '+$r.out+$r.err)
    $recs=@((Read-MapItemDbAuditChain -Runtime $fx.Runtime).records|ForEach-Object {$_.value})
    $b=@($recs|Where-Object action -ceq 'SETUP_REINIT_BEGIN');$e=@($recs|Where-Object action -ceq 'SETUP_REINIT_END')
    Require ($b.Count -eq 1 -and $e.Count -eq 1 -and $b[0].seq -lt $e[0].seq) 'BEGIN/END audit lines'
    Require ($b[0].reason -ceq 'rebuild fixture' -and $b[0].approved_by -ceq 'tester') 'audit reason/approver'
    Require ($b[0].exe_sha256 -ceq $exeBefore) ('BEGIN exe hash '+$b[0].exe_sha256+' expected '+$exeBefore)
    $exeAfter=(Get-FileHash -LiteralPath $fx.MapExe -Algorithm SHA256).Hash
    Require ($exeAfter -cne $exeBefore -and $e[0].exe_sha256 -ceq $exeAfter) 'END exe hash must be recomputed after the build'
    foreach($n in @('chain_sha256','guard_conf_sha256')){Require ($b[0].$n -and $e[0].$n) ($n+' missing in BEGIN/END')}
    foreach($n in @('itemdb-registered.json','itemdb-pending.json','itemdb-lastlaunch.json')){Require (-not [IO.File]::Exists((Join-Path $fx.Runtime $n))) ($n+' must not be written by setup')}
    Require (-not [IO.File]::Exists($fx.LockPath)) 'lifecycle.lock left behind'
    $g=Enter-ItemDbGuardExclusive -Runtime $fx.Runtime;Exit-ItemDbGuard -Handle $g
    Require (@(Get-RoStackEvents $fx 'sql').Count -gt 10) 'setup body did not run'
  }
  Case 'T23c map running (listening on the snapshot MapPort) -> SETUP_MAP_RUNNING, exit 5, no audit line, 0 effects' {
    $fx=New-ProtectedSetupFx
    [IO.File]::WriteAllText((Join-Path $fx.HookDir 'procs.jsonl'),((ConvertTo-Json -InputObject ([pscustomobject]@{id=900001;name='map-server';path=$fx.MapExe;start_ms=[DateTimeOffset]::UtcNow.ToUnixTimeMilliseconds();alive=$true}) -Compress)+"`n"))
    $before=Get-RoStackTree $fx
    $r=Run-Setup $fx @('setup','-ReinitializeSlot','-Reason','x','-ApprovedBy','y') -Password
    Require ($r.exit -eq 5 -and $r.out -match '(?m)^SETUP_MAP_RUNNING') ('exit '+$r.exit+' '+$r.out+$r.err)
    Require (@(Effects $fx|Where-Object {$_.kind -ne 'get_service'}).Count -eq 0) 'effects'
    # The protected slot's own guard lock file is created by the exclusive open; nothing else may appear (in particular no audit file).
    $diff=@(Compare-RoStackTree $before (Get-RoStackTree $fx)|Where-Object {$_ -notlike '*itemdb-guard.lock'});Require ($diff.Count -eq 0) ('files written: '+($diff -join ','))
    Require (-not [IO.File]::Exists((Join-Path $fx.Runtime 'itemdb-audit.jsonl'))) 'an audit line was written before the map check'
  }
  Case 'T32 setup -ReinitializeSlot while another owner holds the lifecycle lock (live ro-stack json pid / open handle) or the guard lock: LIFECYCLE_BUSY, exit 3, 0 files changed, 0 effects' {
    $fx=New-ProtectedSetupFx
    $args3=@('setup','-ReinitializeSlot','-Reason','x','-ApprovedBy','y')
    # (1) a live ro-stack json lock
    [IO.File]::WriteAllText($fx.LockPath,(ConvertTo-Json -InputObject ([ordered]@{mode='STARTING';pid=$PID;startedAt=1}) -Compress))
    $before=Get-RoStackTree $fx
    $r=Run-Setup $fx $args3 -Password;Require ($r.exit -eq 3 -and $r.out -match 'LIFECYCLE_BUSY') ('json lock: '+$r.exit+' '+$r.out+$r.err)
    Require (@(Compare-RoStackTree $before (Get-RoStackTree $fx)).Count -eq 0) 'json-lock case changed files'
    [IO.File]::Delete($fx.LockPath)
    # (2) an open handle (restart-map style)
    [IO.File]::WriteAllText($fx.LockPath,'')
    $h=[IO.File]::Open($fx.LockPath,[IO.FileMode]::Open,[IO.FileAccess]::ReadWrite,[IO.FileShare]::None)
    try{$r=Run-Setup $fx $args3 -Password}finally{$h.Dispose()}
    Require ($r.exit -eq 3 -and $r.out -match 'LIFECYCLE_BUSY') ('handle lock: '+$r.exit+' '+$r.out+$r.err)
    [IO.File]::Delete($fx.LockPath)
    # (3) a launcher holding the shared guard
    $before=Get-RoStackTree $fx
    $g=Enter-ItemDbGuardShared -Runtime $fx.Runtime
    try{$r=Run-Setup $fx $args3 -Password}finally{Exit-ItemDbGuard -Handle $g}
    Require ($r.exit -eq 3 -and $r.out -match 'LIFECYCLE_BUSY:guard') ('guard lock: '+$r.exit+' '+$r.out+$r.err)
    $after=Get-RoStackTree $fx;$diff=@(Compare-RoStackTree $before $after|Where-Object {$_ -notlike '*itemdb-guard.lock'})
    Require ($diff.Count -eq 0) ('guard case changed files: '+($diff -join ','))
    Require (-not [IO.File]::Exists($fx.LockPath)) 'the lifecycle handle must be released and its file removed when the guard is busy'
    Require (@(Effects $fx|Where-Object {$_.kind -ne 'get_service'}).Count -eq 0) 'effects'
  }
  Case 'T23 an unprotected ISOLATED slot ignores -ReinitializeSlot: plain setup, no lock file, no audit' {
    $fx=New-SetupFx -Scenario @{host_facts=(& $hostProd)} -Prepared
    $r=Run-Setup $fx @('setup','-ReinitializeSlot','-Reason','x','-ApprovedBy','y') -Password
    Require ($r.exit -eq 0) ('exit '+$r.exit+' '+$r.out+$r.err)
    Require (@(Get-RoStackStateFileNames $fx).Count -eq 0 -and -not [IO.File]::Exists($fx.LockPath)) 'guard files appeared in an unprotected slot'
  }

  # ---- static contracts for the setup path
  Case 'Static: Assert-SetupAllowed is the first statement of Setup-Stack; the password check follows it; no -HostFacts is passed by production code' {
    $tokens=$null;$errs=$null
    $ast=[Management.Automation.Language.Parser]::ParseFile($StackScript,[ref]$tokens,[ref]$errs)
    $setup=$ast.Find({param($n)$n -is [Management.Automation.Language.FunctionDefinitionAst] -and $n.Name -eq 'Setup-Stack'},$true)
    Require ($null -ne $setup) 'Setup-Stack missing'
    $statements=@($setup.Body.EndBlock.Statements)
    # Statement 1 freezes the snapshot, statement 2 is the gate: nothing else may come before it.
    Require ($statements[0].Extent.Text -match 'New-SetupTargetSnapshot') 'first statement must freeze the snapshot'
    Require ($statements[1].Extent.Text -match 'Assert-SetupAllowed') ('second statement is: '+$statements[1].Extent.Text.Substring(0,[Math]::Min(80,$statements[1].Extent.Text.Length)))
    $text=[IO.File]::ReadAllText($StackScript)
    $iAssert=$text.IndexOf('Assert-SetupAllowed');$iPw=$text.IndexOf('Set RO_DB_ROOT_PASSWORD before running setup')
    Require ($iAssert -ge 0 -and $iPw -gt $iAssert) 'password check must come after Assert-SetupAllowed'
    Require ($text -notmatch '-HostFacts') 'HostFacts passed by production code'
    # No function on the setup path may read the DB/service/port targets from the live config (only the frozen snapshot).
    $targetKeys=@('MainDatabase','LogDatabase','DatabaseUser','MariaDbService','MariaDbPort','LoginPort','CharacterPort','MapPort')
    $reads=@($ast.FindAll({param($n)$n -is [Management.Automation.Language.MemberExpressionAst] -and $n.Expression -is [Management.Automation.Language.VariableExpressionAst] -and
      $n.Expression.VariablePath.UserPath -eq 'config' -and $n.Member.Value -in $targetKeys},$true))
    $setupFns=@('Setup-Stack','Invoke-SetupSteps','Expand-Template')
    foreach($r in $reads){
      $p=$r.Parent;$owner=$null
      while($p){if($p -is [Management.Automation.Language.FunctionDefinitionAst]){$owner=$p.Name;break};$p=$p.Parent}
      Require ($owner -notin $setupFns) ('function '+$owner+' reads $config.'+$r.Member.Value+' at line '+$r.Extent.StartLineNumber)
    }
    $mariadb=@($reads|Where-Object {$p=$_.Parent;while($p -and $p -isnot [Management.Automation.Language.FunctionDefinitionAst]){$p=$p.Parent};$p -and $p.Name -eq 'Invoke-MariaDb'})
    Require ($mariadb.Count -eq 1 -and $mariadb[0].Member.Value -eq 'MariaDbPort') 'Invoke-MariaDb may read the live config only once, to compare the port with the snapshot'
  }
}finally{
  foreach($fx in $fixtures){try{Remove-RoStackFixture $fx}catch{}}
  $failed=@($results|Where-Object {-not $_.passed})
  $doc=[ordered]@{suite='itemdb-setup';scope='Component subset (real ro-stack.ps1 setup under a recorder hook), not T1-T38 acceptance';stack_script=$StackScript;passed=@($results|Where-Object passed).Count;failed=$failed.Count;cases=$results}
  if($EvidencePath){[IO.File]::WriteAllText($EvidencePath,($doc|ConvertTo-Json -Depth 6),[Text.UTF8Encoding]::new($false))}
  $doc|ConvertTo-Json -Depth 6
  if($failed.Count){exit 1}
}
