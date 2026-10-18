[CmdletBinding()]
param([string]$ScriptRoot,[string]$EvidencePath)
# I-41 demo-watchdog.ps1 auto recovery (design 3.5, v4 T22): after `ro-stack start` an item_db refusal (exit 42, or a fresh
# ro-stack-result.json outcome=REFUSED_ITEMDB) writes maintenance.lock, logs the code and stops all further automatic stop/start.
# This runs the REAL `demo-watchdog.ps1 run` loop body in a hidden child. The test seam (-TestSeam, off by default) only replaces
# the tool paths, the clock, the sleep and the round limit; ro-stack, dashboard-service and demo-tunnel are fixture mocks, so no
# rathena, MariaDB, tunnel or network service is ever started.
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
. (Join-Path $PSScriptRoot 'itemdb-tools-fixture.lib.ps1')
$watchdog=Join-Path $ScriptRoot 'demo-watchdog.ps1'
$roots=[Collections.Generic.List[string]]::new()

$mockRoStack=@'
param([Parameter(Position=0)][string]$Action)
$dir=Split-Path -Parent $PSCommandPath
Add-Content -LiteralPath (Join-Path $dir 'calls.txt') -Value $Action
$mode=(Get-Content -LiteralPath (Join-Path $dir 'mode.txt') -Raw).Trim()
if($Action -eq 'health'){ if(Test-Path (Join-Path $dir 'up.flag')){exit 0}else{exit 1} }
if($Action -eq 'stop'){ Remove-Item -LiteralPath (Join-Path $dir 'up.flag') -ErrorAction SilentlyContinue; exit 0 }
if($Action -eq 'start'){
  $result=Join-Path $dir 'ro-stack-result.json'
  switch($mode){
    'exit42' { exit 42 }
    'exit42-with-result' { Set-Content -LiteralPath $result -Value '{"run_id":"r","action":"start","utc":"2030-01-01T00:10:00Z","outcome":"REFUSED_ITEMDB","code":"ITEMDB_CHAIN_UNREGISTERED"}'; exit 42 }
    'result-only-exit1' { Set-Content -LiteralPath $result -Value '{"run_id":"r","action":"start","utc":"2030-01-01T00:10:00Z","outcome":"REFUSED_ITEMDB","code":"ITEMDB_NOT_REGISTERED"}'; exit 1 }
    'stale-result-exit1' { Set-Content -LiteralPath $result -Value '{"run_id":"old","action":"start","utc":"2029-12-31T23:00:00Z","outcome":"REFUSED_ITEMDB","code":"ITEMDB_STALE"}'; exit 1 }
    'failed-result-exit1' { Set-Content -LiteralPath $result -Value '{"run_id":"r","action":"start","utc":"2030-01-01T00:10:00Z","outcome":"FAILED","code":"START_FAILED"}'; exit 1 }
    'ok' { Set-Content -LiteralPath (Join-Path $dir 'up.flag') -Value '1'; Set-Content -LiteralPath $result -Value '{"run_id":"r","action":"start","utc":"2030-01-01T00:10:00Z","outcome":"OK","code":null}'; exit 0 }
    default { exit 1 }
  }
}
exit 0
'@
$mockOk="param([Parameter(Position=0)][string]`$Action)`nAdd-Content -LiteralPath (Join-Path (Split-Path -Parent `$PSCommandPath) 'calls-other.txt') -Value `$Action`nexit 0`n"

function New-WatchdogRun {
  param([Parameter(Mandatory=$true)][string]$Mode,[int]$Rounds=12,[switch]$PreLock,[switch]$NoSwitch,[string]$SwitchValue='1')
  $root=New-GuardFixtureRoot;$roots.Add($root)
  if($PreLock){[IO.File]::WriteAllText((Join-Path $root 'maintenance.lock'),'{"pausedAt":1}')}
  [IO.File]::WriteAllText((Join-Path $root 'mock-ro-stack.ps1'),$mockRoStack)
  [IO.File]::WriteAllText((Join-Path $root 'mock-ok.ps1'),$mockOk)
  [IO.File]::WriteAllText((Join-Path $root 'mode.txt'),$Mode)
  $fx=$root.Replace("'","''")
  $seam=@"
# test seam: tool paths, clock, sleep and round limit only
Set-Content -LiteralPath '$fx\seam-ran.txt' -Value ran
`$runtime='$fx'
`$statePath='$fx\watchdog-state.json'
`$logPath='$fx\watchdog.log'
`$maintenancePath='$fx\maintenance.lock'
`$roStackScript='$fx\mock-ro-stack.ps1'
`$roStackResultPath='$fx\ro-stack-result.json'
`$dashboardServiceScript='$fx\mock-ok.ps1'
`$demoTunnelScript='$fx\mock-ok.ps1'
`$watchdogMaxRounds=$Rounds
`$script:clock=[DateTimeOffset]::Parse('2030-01-01T00:00:00Z')
function Get-WatchdogNow {return `$script:clock}
function Wait-WatchdogRound {`$script:clock=`$script:clock.AddSeconds(30)}
"@
  $seamPath=Join-Path $root 'seam.ps1';[IO.File]::WriteAllText($seamPath,$seam)
  # The seam is honoured only while this test process has switched it on in the child's environment (control ruling 2026-10-19).
  Remove-Item Env:\ITEMDB_WATCHDOG_TEST_SEAM -ErrorAction SilentlyContinue
  if(-not $NoSwitch){$env:ITEMDB_WATCHDOG_TEST_SEAM=$SwitchValue}
  try{$r=Invoke-ToolsChild -File $watchdog -Arguments @('run','-TestSeam',$seamPath) -TimeoutSeconds 90 -WorkDir $root}finally{Remove-Item Env:\ITEMDB_WATCHDOG_TEST_SEAM -ErrorAction SilentlyContinue}
  $calls=@();$p=Join-Path $root 'calls.txt';if([IO.File]::Exists($p)){$calls=@([IO.File]::ReadAllLines($p)|Where-Object {$_})}
  $log='';$lp=Join-Path $root 'watchdog.log';if([IO.File]::Exists($lp)){$log=[IO.File]::ReadAllText($lp)}
  return [pscustomobject]@{root=$root;exit=$r.exit;out=$r.out;err=$r.err;calls=$calls;log=$log;lock=[IO.File]::Exists((Join-Path $root 'maintenance.lock'))
    lockText=$(if([IO.File]::Exists((Join-Path $root 'maintenance.lock'))){[IO.File]::ReadAllText((Join-Path $root 'maintenance.lock'))}else{''})}
}
function Count-Calls($run,[string]$Action){return @($run.calls|Where-Object {$_ -eq $Action}).Count}
function After-Start($run){
  $i=[Array]::IndexOf(@($run.calls),'start')
  Require ($i -ge 0) 'ro-stack start was never called'
  return @($run.calls[($i+1)..($run.calls.Count-1)])
}
function Assert-Finished($run){Require ($run.exit -eq 0) ("watchdog loop did not end cleanly: exit=$($run.exit) err=$($run.err) out=$($run.out)")}
try{
  Case 'seam is off by default: the loop sleeps 15 s, has no round limit, reads the real clock, and the seam file is only loaded on request' {
    $src=[IO.File]::ReadAllText($watchdog)
    Require ($src -match 'function Wait-WatchdogRound \{[^}]*Start-Sleep -Seconds 15') 'default sleep is not 15 s'
    Require ($src -match '\$watchdogMaxRounds=0') 'default round limit is not unlimited'
    Require ($src -match 'function Get-WatchdogNow \{[^}]*\[DateTimeOffset\]::Now') 'default clock is not the real clock'
    Require ($src -match 'if\(\$TestSeam\)\{\s*if\(\$env:ITEMDB_WATCHDOG_TEST_SEAM -cne ''1''\)\{\s*throw ''WATCHDOG_TEST_SEAM_DISABLED''\s*\}\s*;?\s*\.\s*\$TestSeam\s*\}') 'seam is not guarded by the -TestSeam parameter AND the environment switch'
    $e=$null;[void][Management.Automation.Language.Parser]::ParseFile($watchdog,[ref]$null,[ref]$e);Require (-not $e) 'parse errors'
  }
  Case 'T22 -TestSeam without the environment switch (unset, 0, true, empty, 11, leading space) is refused before the seam runs: nothing is loaded, no tool is called' {
    foreach($value in @($null,'0','true','','11',' 1')){
      $r=if($null -eq $value){New-WatchdogRun 'ok' -Rounds 2 -NoSwitch}else{New-WatchdogRun 'ok' -Rounds 2 -SwitchValue $value}
      Require ($r.exit -ne 0 -and ($r.err+$r.out) -match 'WATCHDOG_TEST_SEAM_DISABLED') ("value '"+$value+"' was not refused: exit="+$r.exit+' '+$r.err)
      Require (-not [IO.File]::Exists((Join-Path $r.root 'seam-ran.txt')) -and $r.calls.Count -eq 0) ("value '"+$value+"' loaded the seam or ran a tool: "+($r.calls -join ','))
    }
  }
  Case 'T22 -TestSeam with the exact switch value 1 loads the seam (control for the refusal case)' {
    $r=New-WatchdogRun 'ok' -Rounds 2
    Assert-Finished $r
    Require ([IO.File]::Exists((Join-Path $r.root 'seam-ran.txt'))) 'seam not loaded with the switch on'
  }
  Case 'T22 ro-stack start exits 42 -> maintenance.lock written, code logged, no further automatic stop/start' {
    $r=New-WatchdogRun 'exit42'
    Assert-Finished $r
    Require $r.lock 'maintenance.lock not written after exit 42'
    Require ($r.log -match 'rAthena recovery paused: item_db refused code=') ('pause not logged: '+$r.log)
    Require ((Count-Calls $r 'stop') -eq 1 -and (Count-Calls $r 'start') -eq 1) ('stop/start calls: '+($r.calls -join ','))
    $after=After-Start $r
    Require (@($after|Where-Object {$_ -eq 'health'}).Count -ge 10) ('fewer than 10 failing health rounds after the pause: '+$after.Count)
    Require (@($after|Where-Object {$_ -in @('start','stop')}).Count -eq 0) 'stop/start called after the pause'
  }
  Case 'T22 exit 42 with a fresh result file: the logged code is the one from ro-stack-result.json' {
    $r=New-WatchdogRun 'exit42-with-result'
    Assert-Finished $r
    Require ($r.lock -and $r.log -match 'rAthena recovery paused: item_db refused code=ITEMDB_CHAIN_UNREGISTERED') ('log: '+$r.log)
    Require ((Count-Calls $r 'start') -eq 1) ('start calls: '+(Count-Calls $r 'start'))
  }
  Case 'T22 only the result file says REFUSED_ITEMDB (exit code 1) -> maintenance.lock written all the same' {
    $r=New-WatchdogRun 'result-only-exit1'
    Assert-Finished $r
    Require $r.lock 'maintenance.lock not written from the result file alone'
    Require ($r.log -match 'rAthena recovery paused: item_db refused code=ITEMDB_NOT_REGISTERED') ('log: '+$r.log)
    $after=After-Start $r
    Require (@($after|Where-Object {$_ -eq 'health'}).Count -ge 10 -and @($after|Where-Object {$_ -in @('start','stop')}).Count -eq 0) ('calls after pause: '+($after -join ','))
  }
  Case 'T22 a result file written BEFORE this recovery started (stale REFUSED_ITEMDB, exit 1) does not pause recovery' {
    $r=New-WatchdogRun 'stale-result-exit1' -Rounds 14
    Assert-Finished $r
    Require (-not $r.lock) 'stale result file paused recovery'
    Require ($r.log -notmatch 'recovery paused') ('log: '+$r.log)
    Require ((Count-Calls $r 'start') -ge 2) ('automatic recovery should keep trying; start calls='+(Count-Calls $r 'start'))
  }
  Case 'T22 a fresh result file with another outcome (FAILED, exit 1) does not pause recovery' {
    $r=New-WatchdogRun 'failed-result-exit1' -Rounds 14
    Assert-Finished $r
    Require (-not $r.lock -and (Count-Calls $r 'start') -ge 2) ('lock='+$r.lock+' start calls='+(Count-Calls $r 'start'))
  }
  Case 'T22 a normal recovery (start exit 0, health comes back) is untouched: no lock, completed logged' {
    $r=New-WatchdogRun 'ok' -Rounds 6
    Assert-Finished $r
    Require (-not $r.lock) 'maintenance.lock written after a good recovery'
    Require ($r.log -match 'rAthena recovery completed') ('log: '+$r.log)
    Require ((Count-Calls $r 'start') -eq 1) ('start calls: '+(Count-Calls $r 'start'))
  }
  Case 'T22 an existing maintenance.lock still blocks recovery: 0 stop/start calls while the watchdog keeps checking' {
    $r=New-WatchdogRun 'exit42' -Rounds 8 -PreLock
    Assert-Finished $r
    Require ((Count-Calls $r 'start') -eq 0 -and (Count-Calls $r 'stop') -eq 0) ('calls: '+($r.calls -join ','))
    Require ((Count-Calls $r 'health') -ge 8) ('health rounds: '+(Count-Calls $r 'health'))
    Require ($r.log -match 'automatic recovery paused for maintenance') ('log: '+$r.log)
  }
}finally{
  foreach($r in $roots){try{Remove-GuardFixtureRoot $r}catch{}}
  $failed=@($results|Where-Object {-not $_.passed}).Count
  $json=[ordered]@{suite='itemdb-tools-watchdog';scope='H: demo-watchdog.ps1 auto recovery pause on item_db refusal (T22), real loop body in a hidden child with mocked tools and clock';passed=($results.Count-$failed);failed=$failed;cases=@($results)}|ConvertTo-Json -Depth 8
  if($EvidencePath){[IO.File]::WriteAllText($EvidencePath,$json,[Text.UTF8Encoding]::new($false))}
  Write-Output $json
}
if($failed){exit 1}
