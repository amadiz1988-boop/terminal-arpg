import assert from 'node:assert/strict';
import {test} from 'node:test';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import {spawnSync} from 'node:child_process';
import {fileURLToPath} from 'node:url';
import {windowsPowerShellEnv} from '../legacy-production-baseline.mjs';

const script=path.resolve(path.dirname(fileURLToPath(import.meta.url)),'../deploy-dashboard-manifest.ps1');
// Load only the named function from the real deploy script through the AST,
// then evaluate cases in Windows PowerShell 5.1 (the payload runtime).
function evaluate(t,cases){
  const dir=fs.mkdtempSync(path.join(os.tmpdir(),'krm-dash-gen-'));
  t.after(()=>{assert.equal(path.dirname(dir),path.resolve(os.tmpdir()));fs.rmSync(dir,{recursive:true,force:true});});
  const input=path.join(dir,'cases.json'),runner=path.join(dir,'run.ps1');fs.writeFileSync(input,JSON.stringify(cases));
  fs.writeFileSync(runner,[
    '$ErrorActionPreference="Stop"','$errors=$null',
    '$ast=[System.Management.Automation.Language.Parser]::ParseFile($args[0],[ref]$null,[ref]$errors)',
    'if($errors.Count){throw "PARSE_ERRORS:$($errors.Count)"}',
    '$fn=$ast.FindAll({param($n) $n -is [System.Management.Automation.Language.FunctionDefinitionAst] -and $n.Name -eq "Test-DashboardStateGeneration"},$true)',
    'if(@($fn).Count -ne 1){throw "FUNCTION_NOT_FOUND"}','. ([scriptblock]::Create($fn[0].Extent.Text))',
    '$out=@();foreach($c in (Get-Content -Raw $args[1] | ConvertFrom-Json)){$out+=[bool](Test-DashboardStateGeneration $c.state $c.identity)}',
    'ConvertTo-Json -Compress @($out)'].join('\n'));
  const r=spawnSync('powershell.exe',['-NoProfile','-ExecutionPolicy','Bypass','-File',runner,script,input],{encoding:'utf8',windowsHide:true});
  assert.equal(r.status,0,r.stderr);return JSON.parse(r.stdout.trim());
}
const created='2026-10-06T00:57:51.6638887Z',createdMs=Date.parse('2026-10-06T00:57:51.663Z');
const id={pid:26540,started_at:created};
test('numeric Unix-ms startedAt within 0..5000 ms after creation and same PID passes',t=>{
  assert.deepEqual(evaluate(t,[{state:{pid:26540,startedAt:1791248271672},identity:id},
    {state:{pid:26540,startedAt:createdMs+1},identity:id},{state:{pid:26540,startedAt:createdMs+5000},identity:id}]),[true,true,true]);
});
test('out-of-range, negative delta, other PID or missing values reject',t=>{
  assert.deepEqual(evaluate(t,[{state:{pid:26540,startedAt:createdMs+5001},identity:id},
    {state:{pid:26540,startedAt:createdMs-1},identity:id},{state:{pid:26541,startedAt:1791248271672},identity:id},
    {state:{pid:26540},identity:id},{state:{pid:26540,startedAt:1791248271672},identity:{pid:26540}},
    {state:{pid:26540,startedAt:true},identity:id}]),[false,false,false,false,false,false]);
});
test('legacy date-string startedAt keeps exact equality semantics',t=>{
  assert.deepEqual(evaluate(t,[{state:{pid:26540,startedAt:created},identity:id},
    {state:{pid:26540,startedAt:'2026-10-06T00:57:51.6738887Z'},identity:id}]),[true,false]);
});
test('pre-fix expression misreads Unix ms as ticks (documents the G111 stop)',()=>{
  const r=spawnSync('powershell.exe',['-NoProfile','-Command','([DateTime]1791248271672).Year'],{encoding:'utf8',windowsHide:true});
  assert.equal(r.stdout.trim(),'1');
  assert.doesNotMatch(fs.readFileSync(script,'utf8'),/\[DateTime\]\$state\.startedAt/);
});
// Windows component fixture: real parser/producer/clock/drain functions; only
// process/watchdog/ownership observations are isolated. No service is started.
function recoveryFunctions(t,body,timeout=15000){
  const dir=fs.mkdtempSync(path.join(os.tmpdir(),'g106-service-clock-'));
  t.after(()=>{assert.equal(path.dirname(dir),path.resolve(os.tmpdir()));fs.rmSync(dir,{recursive:true,force:true});});
  const runner=path.join(dir,'run.ps1');
  fs.writeFileSync(runner,`$ErrorActionPreference='Stop'
$errors=$null
$ast=[System.Management.Automation.Language.Parser]::ParseFile($args[0],[ref]$null,[ref]$errors)
if($errors.Count){throw 'PARSE_ERROR'}
$names=@('Get-RecoveryClock','Assert-PayloadBudget','Get-DashboardProducerSnapshot','Assert-ReauthDrainClock','Wait-ReauthOldStart','Assert-ReauthOldStart')
foreach($fn in $ast.FindAll({param($n) $n -is [System.Management.Automation.Language.FunctionDefinitionAst] -and $n.Name -in $names},$true)){. ([scriptblock]::Create($fn.Extent.Text))}
$TestMode=$false;$PayloadBudgetMilliseconds=1740000;$script:fixtureDrainMilliseconds=0
$script:payloadTimer=[Diagnostics.Stopwatch]::StartNew();$plan=@{Production='C:\\isolated-g106'}
$script:oldStartFault=$false;$script:oldStartDrain=$null
function Get-CimInstance {param($ClassName,$Filter,$OperationTimeoutSec) return @()}
function Get-NetTCPConnection {param($State,$ErrorAction) return @()}
function Assert-ReauthQuiescence {$s=Get-DashboardProducerSnapshot;if(@($s.pids).Count -ne 0 -or $s.listeners -ne 0){throw 'REAUTH_PRODUCER_NOT_STOPPED'}}
${body}`);
  const result=spawnSync('powershell.exe',['-NoProfile','-NonInteractive','-File',runner,script],{encoding:'utf8',windowsHide:true,timeout});
  assert.equal(result.status,0,result.stdout+result.stderr);return result.stdout.trim();
}
test('G106 service real producer rejects opaque node and preserves offender identity',t=>{
  assert.equal(recoveryFunctions(t,`function Get-CimInstance {param($ClassName,$Filter,$OperationTimeoutSec) return @{ProcessId=712;ParentProcessId=42;CreationDate='fixture';ExecutablePath='node.exe';CommandLine=$null}}
try {Get-DashboardProducerSnapshot;throw 'MISSED'}catch {if($_.Exception.Message -ne 'REAUTH_NODE_IDENTITY_UNKNOWN'){throw}}
if($script:reauthOpaqueNode.pid -ne 712 -or $script:reauthOpaqueNode.parent_pid -ne 42){throw 'IDENTITY_NOT_SAVED'}
'PASS'`),'PASS');
  assert.match(fs.readFileSync(script,'utf8'),/producer_identity_failure = \$script:reauthOpaqueNode/);
});
test('G106 service real producer rejects foreign path and live producer during drain',t=>{
  assert.equal(recoveryFunctions(t,`function Get-CimInstance {param($ClassName,$Filter,$OperationTimeoutSec) return @{ProcessId=712;ExecutablePath='node.exe';CommandLine='node C:\\other\\dashboard.mjs'}}
try {Get-DashboardProducerSnapshot;throw 'MISSED'}catch {if($_.Exception.Message -ne 'REAUTH_FOREIGN_DASHBOARD_PRODUCER'){throw}}
function Get-CimInstance {param($ClassName,$Filter,$OperationTimeoutSec) return @{ProcessId=712;ExecutablePath='node.exe';CommandLine='node C:\\isolated-g106\\ops\\ro-stack\\dashboard.mjs'}}
try {Assert-ReauthQuiescence;throw 'MISSED'}catch {if($_.Exception.Message -ne 'REAUTH_PRODUCER_NOT_STOPPED'){throw}}
'PASS'`),'PASS');
});
test('G106 service rejects expired old gate, backward wall clock and unpassed launch',t=>{
  assert.equal(recoveryFunctions(t,`$script:oldStartDrain=@{passed=$false;start_attempted=$false;expiry_utc='2000-01-01T00:00:00Z'}
try {Wait-ReauthOldStart;throw 'MISSED'}catch {if($_.Exception.Message -ne 'REAUTH_DRAIN_SECOND_ATTEMPT_DENIED'){throw}}
try {Assert-ReauthOldStart;throw 'MISSED'}catch {if($_.Exception.Message -ne 'REAUTH_OLD_START_NOT_AUTHORIZED'){throw}}
$clock=Get-RecoveryClock;$script:oldStartDrain=@{stop_ms=$clock.ms;stop_utc=$clock.utc.ToString('o');last_utc=$clock.utc.AddMinutes(1).ToString('o')}
try {Assert-ReauthDrainClock;throw 'MISSED'}catch {if($_.Exception.Message -ne 'REAUTH_RECOVERY_CLOCK_CHANGED'){throw}}
'PASS'`),'PASS');
});
test('G106 service full real monotonic 600000ms drain and one launch authorization', {skip:process.env.G106_REAL_DRAIN!=='1',timeout:660000},t=>{
  const record=JSON.parse(recoveryFunctions(t,`Wait-ReauthOldStart
Assert-ReauthOldStart
try {Assert-ReauthOldStart;throw 'MISSED'}catch {if($_.Exception.Message -ne 'REAUTH_OLD_START_NOT_AUTHORIZED'){throw}}
$script:oldStartDrain | ConvertTo-Json -Compress`,650000));
  assert.equal(record.passed,true);assert.equal(record.start_attempted,true);assert.ok(record.elapsed_ms>=600000);
  assert.ok(Date.parse(record.last_utc)-Date.parse(record.stop_utc)>=600000);
  console.log('G106_REAL_DRAIN_EVIDENCE '+JSON.stringify(record));
});

test('G106 service PS5.1 actual phase orders durable claims and rejects guard failures',t=>{
  const dir=fs.mkdtempSync(path.join(os.tmpdir(),'g106-phase-'));
  t.after(()=>{assert.equal(path.dirname(dir),path.resolve(os.tmpdir()));fs.rmSync(dir,{recursive:true,force:true});});
  fs.writeFileSync(path.join(dir,'dashboard-caller-job.ps1'),`function Assert-DashboardStartDependencies {}
function Get-LaunchProcessIdentity {param($ProcessId) return @{pid=$ProcessId;started_at='2026-10-08T00:00:00Z';in_any_job=$(if($script:case -eq 'selfjob'){$true}elseif($script:case -eq 'unknown'){$null}else{$false})}}
`);
  fs.writeFileSync(path.join(dir,'run.ps1'),`$ErrorActionPreference='Stop'
$errors=$null;$ast=[System.Management.Automation.Language.Parser]::ParseFile($args[0],[ref]$null,[ref]$errors)
if($errors.Count){throw 'PARSE_ERROR'}
$names=@('Get-G106DashboardCallerCheck','Invoke-G106DashboardRecovery','Assert-G106ServiceOwnership','Write-KrmDurableRecord','Get-KrmBoundedPath','Assert-KrmNoReparse')
$definitions=@($ast.FindAll({param($n) $n -is [System.Management.Automation.Language.FunctionDefinitionAst] -and $n.Name -in $names},$true)|ForEach-Object {$_.Extent.Text})
$functions=Join-Path $PSScriptRoot 'functions.ps1';[IO.File]::WriteAllText($functions,($definitions -join [Environment]::NewLine));. $functions
function Write-Receipt {param($Path,$Value) $stream=[IO.File]::Open($Path,[IO.FileMode]::CreateNew);try{$b=[Text.Encoding]::UTF8.GetBytes(($Value|ConvertTo-Json -Depth 16));$stream.Write($b,0,$b.Length)}finally{$stream.Dispose()}}
function Get-Sha256 {param($Path) return (Get-FileHash -LiteralPath $Path).Hash}
function node {if($script:case -eq 'gate'){ $global:LASTEXITCODE=1;return 'DENIED' };$global:LASTEXITCODE=0;return ($script:inputGate|ConvertTo-Json -Depth 16)}
function Get-CimInstance {param($ClassName,$Filter,$ErrorAction) return @{Name='node.exe';CommandLine='fixture';ParentProcessId=$(if($script:case -eq 'parent'){99}else{123})}}
function Assert-DashboardStartDependencies {}
function Assert-G106ServiceFiles {Assert-G106ServiceOwnership}
function Get-Topology {return @{DashboardPid=$(if($script:started){9101}else{0});NativePids=@(11,12,13);Counts=@(1,1,1,$(if($script:started){1}else{0}));Health=($script:case -ne 'health')}}
function Assert-Topology {param($State,$ExpectedNativePids,[switch]$AllowDashboardDown) if($script:started -and -not $State.Health){throw 'RUNTIME_HEALTH_FAILED'}}
function Wait-ReauthOldStart {if($script:case -eq 'opaque'){$script:reauthOpaqueNode=@{pid=712};throw 'REAUTH_NODE_IDENTITY_UNKNOWN'};$script:oldStartRequired=$true;$script:oldStartDrain=@{passed=$true;start_attempted=$false;elapsed_ms=600000}}
function Invoke-DashboardStart {if(-not(Test-Path (Join-Path $runRoot 'launch-claim.json'))){throw 'CLAIM_ORDER'};$script:started=$true;$script:oldStartDrain.start_attempted=$true;$script:krmCallerJobProof=@{caller_job_member=($script:case -eq 'caller');caller_job_member_before=$(if($script:case -eq 'before'){$null}else{$false});caller_job_member_after=($script:case -eq 'after');caller_end_survival=$(if($script:case -eq 'survival'){'FAIL'}else{'PASS'});ownership_state=$(if($script:case -eq 'class'){'UNKNOWN'}elseif($script:case -eq 'selfjob'){'SELF_OWNED_JOB'}else{'NO_JOB'});after_activity=@{in_any_job=($script:case -eq 'selfjob')};node=@{pid=$(if($script:case -eq 'pid'){99}else{9101});started_at=$(if($script:case -eq 'stamp'){'other'}else{'2026-10-08T00:00:00Z'})}}}
function Get-DashboardProducerSnapshot {return @{pids=$(if($script:case -eq 'duplicate'){@(9101,9102)}else{@(9101)});listeners=1}}
function Get-ScheduledTask {return @{Settings=@{Enabled=$false}}}
function Confirm-ReauthRecovery {}
$V2Transaction='G106_WORLD_TREE_UI_20261008';$OwnerTaskId='WORLD_TREE_INSTANT_SWITCH_20261008'
$expect=@{gate='G106_SERVICE_ADMISSION_FAILED:DENIED';parent='G106_SERVICE_PARENT_CHANGED';control='G106_SERVICE_CONTROL_CHANGED';opaque='REAUTH_NODE_IDENTITY_UNKNOWN';caller='G106_SERVICE_CALLER_SURVIVAL_UNPROVEN';health='RUNTIME_HEALTH_FAILED';duplicate='G106_SERVICE_SINGLE_PRODUCER'}
foreach($n in @('before','after','survival','class','pid','stamp','unknown')){$expect[$n]='G106_SERVICE_CALLER_SURVIVAL_UNPROVEN'}
foreach($case in @('success','selfjob','gate','parent','control','opaque','caller','before','after','survival','class','pid','stamp','unknown','health','duplicate')){
 $script:case=$case;$script:started=$false;$script:oldStartRequired=$false;$script:reauthOpaqueNode=$null
 $canonicalProduction=Join-Path $PSScriptRoot $case;$ProductionRoot=$canonicalProduction
 $dest=Join-Path $ProductionRoot ('.local/ro-stack/krm-transactions/'+$V2Transaction+'/recovery/g106-dashboard-service-2')
 New-Item -ItemType Directory -Path $dest -Force|Out-Null
 $control=Join-Path $ProductionRoot 'control.json';[IO.File]::WriteAllText($control,'original')
 $script:inputGate=@{transaction_id=$V2Transaction;owner_task_id=$OwnerTaskId;lease_id='fixture';fencing_generation=27;executor_claim=@{pid=123};control_files=@(@{path='control.json';sha256=(Get-Sha256 $control)});native_identity=@{login=@{pid=11};char=@{pid=12};map=@{pid=13}}}
 $admission=Join-Path $dest 'admission.json';[IO.File]::WriteAllText($admission,($script:inputGate|ConvertTo-Json -Depth 16));$RecoveryAdmissionSha256=Get-Sha256 $admission
 if($case -eq 'control'){[IO.File]::WriteAllText($control,'changed')}
 try{$result=Invoke-G106DashboardRecovery;if($case -notin @('success','selfjob')){throw 'MISSED_FAILURE'};if($result.result -ne 'DASHBOARD_SERVICE_RESTORED_RELEASE_INCOMPLETE'){throw 'BAD_RESULT'}}
 catch{if($case -in @('success','selfjob') -or $_.Exception.Message -ne $expect[$case]){throw}}
 if($case -notin @('success','selfjob') -and (Test-Path (Join-Path $dest 'result.json'))){throw 'FALSE_SUCCESS'}
 if($expect[$case] -eq 'G106_SERVICE_CALLER_SURVIVAL_UNPROVEN'){$f=Get-Content -Raw (Join-Path $dest 'failure.json')|ConvertFrom-Json;if(-not $f.caller_verification.current_identity -or @($f.caller_verification.checks.PSObject.Properties|Where-Object Value -eq $false).Count -eq 0){throw 'OPERANDS_MISSING'}}
 if($case -eq 'opaque'){$f=Get-Content -Raw (Join-Path $dest 'failure.json')|ConvertFrom-Json;if($f.producer_identity_failure.pid -ne 712 -or (Test-Path (Join-Path $dest 'launch-claim.json'))){throw 'OPAQUE_NOT_SAFE'}}
}
'PASS 16 isolated actual phase cases'
`);
  const result=spawnSync('powershell.exe',['-NoProfile','-NonInteractive','-File',path.join(dir,'run.ps1'),path.resolve(path.dirname(script),'krm-dashboard-phase.ps1')],{encoding:'utf8',env:windowsPowerShellEnv(),windowsHide:true,timeout:30000});
  assert.equal(result.status,0,result.stdout+result.stderr);assert.match(result.stdout,/PASS 16/);
});

test('G106 Native identity compares CIM microseconds while preserving exact generation and binary guards',t=>{
  const dir=fs.mkdtempSync(path.join(os.tmpdir(),'g106-native-time-'));
  t.after(()=>{assert.equal(path.dirname(dir),path.resolve(os.tmpdir()));fs.rmSync(dir,{recursive:true,force:true});});
  const runner=path.join(dir,'run.ps1');fs.writeFileSync(runner,`$ErrorActionPreference='Stop'
$ast=[System.Management.Automation.Language.Parser]::ParseFile($args[0],[ref]$null,[ref]$null)
$fn=$ast.FindAll({param($n) $n -is [System.Management.Automation.Language.FunctionDefinitionAst] -and $n.Name -eq 'Assert-G106ServiceFiles'},$true)
. ([scriptblock]::Create($fn[0].Extent.Text))
function Assert-G106ServiceOwnership {}
function Get-LaunchProcessIdentity {return $script:identity}
function Get-CimInstance {return @{CreationDate=$script:created}}
$TestMode=$false
foreach($ticks in @(3,5,3)) {
 $expected=@{pid=123;executable_path='fixture.exe';sha256='ABC';started_at='2026-10-07T19:40:31.644768Z'}
 $script:identity=@{in_any_job=$false;executable_path='fixture.exe';executable_sha256='ABC';started_at=([DateTimeOffset]$expected.started_at).AddTicks($ticks).ToString('o')}
 $script:created=[DateTime]$expected.started_at
 $script:g106Gate=@{control_files=@();protected_files=@();absent_files=@();native_identity=@{login=$expected;char=$expected;map=$expected}}
 if(([DateTimeOffset]$identity.started_at) -eq ([DateTimeOffset]$expected.started_at)){throw 'OLD_BUG_NOT_REPRODUCED'}
 Assert-G106ServiceFiles
 foreach($case in @('generation','missing','job','path','hash')) {
  $saved=$script:identity.Clone();$stamp=$script:created
  switch($case){generation{$script:created=$stamp.AddTicks(10)} missing{$script:created=$null} job{$script:identity.in_any_job=$true} path{$script:identity.executable_path='other.exe'} hash{$script:identity.executable_sha256='DEF'}}
  try{Assert-G106ServiceFiles;throw 'MISSED'}catch{if($_.Exception.Message -ne 'G106_SERVICE_NATIVE_CHANGED'){throw}}
  $script:identity=$saved;$script:created=$stamp
 }
}
'PASS 3 precision cases and 15 identity rejections'
`);
  const result=spawnSync('powershell.exe',['-NoProfile','-NonInteractive','-File',runner,path.resolve(path.dirname(script),'krm-dashboard-phase.ps1')],{encoding:'utf8',env:windowsPowerShellEnv(),windowsHide:true,timeout:15000});
  assert.equal(result.status,0,result.stdout+result.stderr);assert.match(result.stdout,/PASS 3 precision cases/);
});

test('G106 reconciliation actual PS observer retains opaque producer watchdog and actor checks',t=>{
  const dir=fs.mkdtempSync(path.join(os.tmpdir(),'g106-reconcile-observer-'));t.after(()=>fs.rmSync(dir,{recursive:true,force:true}));
  const runner=path.join(dir,'run.ps1');fs.writeFileSync(runner,`$ErrorActionPreference='Stop'
$errors=$null;$ast=[System.Management.Automation.Language.Parser]::ParseFile($args[0],[ref]$null,[ref]$errors)
if($errors.Count){throw 'PARSE_ERROR'}
$fn=$ast.FindAll({param($n) $n -is [System.Management.Automation.Language.FunctionDefinitionAst] -and $n.Name -eq 'Get-G106ReconciliationObservation'},$true)
if(@($fn).Count -ne 1){throw 'FUNCTION_COUNT'};. ([scriptblock]::Create($fn[0].Extent.Text))
function Get-CimInstance {param($ClassName,$Filter,$OperationTimeoutSec)
 if($Filter -like 'ProcessId=*'){if($script:case -eq 'actor'){return @{ProcessId=42}};return @()}
 $cmd=if($script:case -eq 'opaque'){$null}elseif($script:case -eq 'foreign'){'node C:/foreign/dashboard.mjs'}else{'node C:/isolated/ops/ro-stack/dashboard.mjs'}
 $r=@(@{ProcessId=9101;ExecutablePath='node.exe';CommandLine=$cmd});if($script:case -eq 'duplicate'){$r+=@{ProcessId=9102;ExecutablePath='node.exe';CommandLine=$cmd}};return $r
}
function Get-LaunchProcessIdentity {param($ProcessId) return @{pid=$ProcessId;in_any_job=$true}}
function Get-NetTCPConnection {param($State,$ErrorAction) return @{LocalPort=8788;OwningProcess=9101}}
function Get-ScheduledTask {param($TaskName,$ErrorAction) return @{TaskName=$TaskName;TaskPath='/';Settings=@{Enabled=($script:case -eq 'enabled')}}}
function New-Object {param($ComObject)
 $x=[pscustomobject]@{};$x|Add-Member ScriptMethod Connect {};$x|Add-Member ScriptMethod GetRunningTasks {param($flags) if($script:case -eq 'running'){return @{Path='/GhostIslandRO-WebInfraWatchdog'}};return @()};return $x
}
$expect=@{opaque='REAUTH_NODE_IDENTITY_UNKNOWN:9101';foreign='REAUTH_FOREIGN_DASHBOARD_PRODUCER';enabled='REAUTH_WATCHDOG_NOT_DISABLED';running='REAUTH_WATCHDOG_STILL_RUNNING'}
foreach($case in @('valid','opaque','foreign','enabled','running','actor','duplicate')){
 $script:case=$case
 try{$o=Get-G106ReconciliationObservation -Root C:/isolated -DashboardPid 9101 -OriginalParent 42 -OriginalChild 43;if($expect.ContainsKey($case)){throw 'MISSED_FAILURE'}}catch{if($_.Exception.Message -ne $expect[$case]){throw};continue}
 if($o.identity.pid -ne 9101 -or -not $o.watchdog_disabled -or $o.listener_pids[0] -ne 9101){throw 'OBSERVATION_BAD'}
 if($case -eq 'actor' -and $o.actors_ended){throw 'ACTOR_MISSED'}
 if($case -eq 'duplicate' -and $o.producer_pids.Count -ne 2){throw 'PRODUCER_MISSED'}
}
'PASS 7 readonly actual observer cases'
`);
  const r=spawnSync('powershell.exe',['-NoProfile','-NonInteractive','-File',runner,path.resolve(path.dirname(script),'krm-dashboard-phase.ps1')],{encoding:'utf8',env:windowsPowerShellEnv(),windowsHide:true,timeout:30000});
  assert.equal(r.status,0,r.stdout+r.stderr);assert.match(r.stdout,/PASS 7/);
});

test('G106 interrupted rollback PS claim and generation checker rejects altered evidence before stop',t=>{
 const dir=fs.mkdtempSync(path.join(os.tmpdir(),'g106-rollback-ps-'));t.after(()=>{assert.equal(path.dirname(dir),path.resolve(os.tmpdir()));fs.rmSync(dir,{recursive:true,force:true});});
 const runner=path.join(dir,'run.ps1');fs.writeFileSync(runner,`$ErrorActionPreference='Stop'
$errors=$null;$ast=[System.Management.Automation.Language.Parser]::ParseFile($args[0],[ref]$null,[ref]$errors);if($errors.Count){throw 'PARSE'}
foreach($f in $ast.FindAll({param($n)$n -is [System.Management.Automation.Language.FunctionDefinitionAst] -and $n.Name -eq 'Assert-G106RollbackContinuation'},$true)){. ([scriptblock]::Create($f.Extent.Text))}
$plan=@{Production='C:/fixture'};$V2Transaction='tx';$script:h='HASH';$script:l=@{pid=12;token='token';transaction_id='tx'}
function Get-Sha256($p){$script:h};function Get-KrmBoundedPath($r,$p){$p};function Read-GovernanceJson($p){$script:l}
$generation=@{pid=77;started_at='2026-10-08T00:00:00.0000001Z';executable_path='node';executable_sha256='hash';parent_pid=11;account='user';in_any_job=$true}
$gate=@{evidence=@(@{path='proof';sha256='HASH'});executor_claim=@{pid=12;token='token'};generation=$generation}
Assert-G106RollbackContinuation $gate $generation
foreach($key in $generation.Keys){$bad=$generation.Clone();$bad[$key]=$null;try{Assert-G106RollbackContinuation $gate $bad;throw 'MISSED'}catch{if($_.Exception.Message -ne 'G106_ROLLBACK_GENERATION_CHANGED'){throw}}}
$script:h='changed';try{Assert-G106RollbackContinuation $gate;throw 'MISSED'}catch{if($_.Exception.Message -ne 'G106_ROLLBACK_EVIDENCE_CHANGED'){throw}}
$script:h='HASH';$script:l.token='foreign';try{Assert-G106RollbackContinuation $gate;throw 'MISSED'}catch{if($_.Exception.Message -ne 'G106_ROLLBACK_PARENT_CHANGED'){throw}}
'PASS'`);
 const r=spawnSync('powershell.exe',['-NoProfile','-File',runner,path.resolve(path.dirname(script),'krm-dashboard-phase.ps1')],{encoding:'utf8',windowsHide:true});assert.equal(r.status,0,r.stdout+r.stderr);assert.equal(r.stdout.trim(),'PASS');
 const src=fs.readFileSync(script,'utf8');assert.match(src,/if\(\$V2RollbackContinuation\)\{'resume-rollback'\}/);assert.match(src,/Restore-All -Entries \$plan.Entries -RunRoot \$runRoot[\s\S]*Invoke-DashboardStart[\s\S]*G106_ROLLBACK_CALLER_UNPROVEN[\s\S]*rollback_continuation/);
});
