import test from 'node:test';
import assert from 'node:assert/strict';
import {nativeNotStarted,isSuccessor10Recovery,S10_TRANSACTION,S10_BUNDLE} from '../krm-successor10-recovery.mjs';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import {spawnSync} from 'node:child_process';
import {fileURLToPath} from 'node:url';
import {G108_PINS,G108_RECOVERY_REF,G108_RECOVERY_PATHS,validateG108Authority,isG108Recovery,
  claimG108NativeAttempt,claimG108NativeAction} from '../krm-successor16-recovery.mjs';
import {hash,read,at} from '../krm-executor-contract.mjs';
import {nativeCallerTimeout} from '../deploy-native-candidate.mjs';
import {G108_DASHBOARD_PARENT,G108_DASHBOARD_PATHS,G108_DASHBOARD_RECOVERY,G108_DASHBOARD_CONTINUATION_PARENT,G108_DASHBOARD_CONTINUATION,G108_DASHBOARD_PARENT_PATH_PARENT,G108_DASHBOARD_PARENT_PATH_PATHS} from '../krm-successor16-recovery.mjs';
import {inspectG108DashboardRecovery,inspectG108DashboardReconciliation,recoverG108Dashboard,g108DashboardEnvironment} from '../krm-release-executor.mjs';
import {G108_DASHBOARD_RECONCILE_PARENT,G108_DASHBOARD_RECONCILE_PATHS,G108_DASHBOARD_RECONCILE,G108_DASHBOARD_RECONCILE_RETRY_PARENT,G108_DASHBOARD_RECONCILE_RETRY_PATHS,G108_DASHBOARD_RECONCILE_RETRY} from '../krm-successor16-recovery.mjs';
import {validateRunnerTask,validateRunnerResumeBinding} from '../krm-session-runner.mjs';

test('G108 actual PS functions preserve exact identity, prior watchdog state and partial-stop hold',()=>{
  const dir=fileURLToPath(new URL('../',import.meta.url));
  const ps=String.raw`
$ErrorActionPreference='Stop'
$source=Get-Content -LiteralPath '${dir.replaceAll("'","''")}deploy-dashboard-manifest.ps1' -Raw
$tokens=$null;$errors=$null;$ast=[Management.Automation.Language.Parser]::ParseInput($source,[ref]$tokens,[ref]$errors)
if($errors.Count){throw 'SYNTAX'}
foreach($name in @('Assert-G108DashboardIdentity','Suspend-WebWatchdog','Resume-WebWatchdog')){
 $fn=$ast.Find({param($x) $x -is [Management.Automation.Language.FunctionDefinitionAst] -and $x.Name -eq $name},$true)
 Invoke-Expression $fn.Extent.Text
}
function Get-KrmBoundedPath($root,$path){return $path}
function Get-Sha256($file){if($script:drift){return 'CHANGED'};return 'SHA'}
function Read-LaunchEvidence($file){return @{pid=9140}}
$KrmTransaction='ISOLATED';$KrmPhase='assets';$plan=@{Production='TEMP'}
$identity=@{pid=9140;started_at='2026-10-02T02:41:39.8228265Z';executable_path='node';executable_sha256='EXE';parent_pid=42;account='TEST'}
$proof=@{transaction_id=$KrmTransaction;phase=$KrmPhase;lease_id='LEASE';fencing_generation=18;bundle_sha256='BUNDLE';identity=$identity;state=@{path='state'};refs=@(@{path='native';sha256='SHA'})}
$gate=@{lease_id='LEASE';fencing_generation=18;bundle_sha256='BUNDLE';g108_dashboard=$proof};$script:krmRestoreGate=$gate
$proof=$proof | ConvertTo-Json -Depth 10 | ConvertFrom-Json
$gate.g108_dashboard=$proof
Assert-G108DashboardIdentity $proof $identity
$wrong=$identity.Clone();$wrong.started_at='changed';$rejected=$false
try{Assert-G108DashboardIdentity $proof $wrong}catch{$rejected=$true};if(-not $rejected){throw 'IDENTITY_NOT_REJECTED'}
$wrong=$identity.Clone();$wrong.started_at='2026-10-02T02:41:39.8228266Z';$rejected=$false
try{Assert-G108DashboardIdentity $proof $wrong}catch{$rejected=$true};if(-not $rejected){throw 'ONE_TICK_DRIFT_NOT_REJECTED'}
$script:drift=$true;$rejected=$false;try{Assert-G108DashboardIdentity $proof $identity}catch{$rejected=$true};if(-not $rejected){throw 'HASH_NOT_REJECTED'};$script:drift=$false
function Assert-KrmPayloadOwnership($a,$b){}
function Get-Topology{return @{DashboardPid=9140}}
function Assert-Topology($a,$b){}
function Get-LaunchProcessIdentity($pidValue){return $identity}
$phase=Get-Content -LiteralPath '${dir.replaceAll("'","''")}krm-dashboard-phase.ps1' -Raw
$start=$phase.IndexOf('    if ($dashboardStopped -and $gate.g108_dashboard');$end=$phase.IndexOf('    if ($dashboardStopped) {',$start)
$block=$phase.Substring($start,$end-$start);$before=@{DashboardPid=9140;NativePids=@(1,2,3)};$attempted=@();$failurePhase='DASHBOARD_STOP'
$dashboardStopped=$true;$script:dashboardStopAttempted=$false;Invoke-Expression $block
if($dashboardStopped -or $recovery -ne 'PROVEN_BEFORE_STOP_UNCHANGED'){throw 'BEFORE_STOP_NOT_PROVEN'}
$dashboardStopped=$true;$script:dashboardStopAttempted=$true;Invoke-Expression $block
if(-not $dashboardStopped){throw 'PARTIAL_STOP_LOST'}
$dashboardStopped=$true;$script:dashboardStopAttempted=$false;$script:drift=$true;Invoke-Expression $block
if(-not $dashboardStopped){throw 'UNKNOWN_STOP_LOST'};$script:drift=$false
$TestMode=$false;$KrmPhase=$null;$runRoot=$null;$script:krmRestoreGate=$null;$watchdogName='ISOLATED';$script:enabled=$true;$script:watchdogChanged=$false;$script:watchdogStateCaptured=$false;$script:oldStartHold=$false
function Get-ScheduledTask {return @{Settings=@{Enabled=$script:enabled}}}
function Disable-ScheduledTask {$script:enabled=$false}
function Enable-ScheduledTask {$script:enabled=$true}
Suspend-WebWatchdog;Suspend-WebWatchdog
if(-not $script:watchdogWasEnabled){throw 'PRIOR_OVERWRITTEN'}
$script:oldStartHold=$true;Resume-WebWatchdog;if($script:enabled){throw 'HOLD_BYPASSED'}
$script:oldStartHold=$false;Resume-WebWatchdog;if(-not $script:enabled){throw 'PRIOR_NOT_RESTORED'}
$script:enabled=$false;$script:watchdogChanged=$false;$script:watchdogStateCaptured=$false;$proof | Add-Member -NotePropertyName watchdog_desired_enabled -NotePropertyValue $false;$script:krmRestoreGate=$gate
Suspend-WebWatchdog;Resume-WebWatchdog;if($script:enabled){throw 'PC_DISABLED_CHANGED'}
Write-Output 'ACTUAL_PS_FUNCTIONS_PASS'
`;
  const r=spawnSync('pwsh',['-NoProfile','-Command',ps],{encoding:'utf8',windowsHide:true,timeout:10000});assert.equal(r.status,0,r.stdout+r.stderr);assert.match(r.stdout,/ACTUAL_PS_FUNCTIONS_PASS/);
});

const proc=(pid,at)=>({pid,executable_path:'C:\\p\\x.exe',started_at:at,in_any_job:false});
const runtime=()=>({pass:true,counts:{login:1,char:1,map:1},pids:{login:1,char:2,map:3},
  processes:{login:proc(1,'2026-09-29T07:14:55.335879Z'),char:proc(2,'2026-09-29T07:14:57.394704Z'),map:proc(3,'2026-09-29T07:15:00.561954Z')},
  openkore_runtime_count:0,launcher_pids:[],lifecycle_lock_present:false,measured_at:'a'});
const files=()=>[{path:'map-server.exe',sha256:'A'.repeat(64)}];
const snap=()=>({files:files(),runtime:runtime()});

test('identical generation and bytes are NOT_STARTED even with a new measurement time',()=>{
  const now=snap();now.runtime.measured_at='b';assert.equal(nativeNotStarted(snap(),now),true);
});
for(const [name,edit] of [
  ['pid changed',s=>{s.runtime.pids.map=9;s.runtime.processes.map.pid=9;}],
  ['start time changed',s=>{s.runtime.processes.char.started_at='2026-09-29T09:00:00Z';}],
  ['process missing',s=>{s.runtime.counts.login=0;delete s.runtime.processes.login;}],
  ['file changed',s=>{s.files[0].sha256='B'.repeat(64);}],
  ['launcher present',s=>{s.runtime.launcher_pids=[5];}],
  ['lifecycle lock',s=>{s.runtime.lifecycle_lock_present=true;}],
  ['openkore',s=>{s.runtime.openkore_runtime_count=1;}],
  ['unhealthy',s=>{s.runtime.pass=false;}],
])test('ambiguous when '+name,()=>{const now=snap();edit(now);assert.equal(nativeNotStarted(snap(),now),false);});
test('recovery applies only to the exact Successor10 transaction and bundle outside test mode',()=>{
  assert.equal(isSuccessor10Recovery({transactionId:S10_TRANSACTION,bundleHash:S10_BUNDLE.toLowerCase(),testMode:false}),true);
  assert.equal(isSuccessor10Recovery({transactionId:S10_TRANSACTION,bundleHash:'0'.repeat(64),testMode:false}),false);
  assert.equal(isSuccessor10Recovery({transactionId:'other',bundleHash:S10_BUNDLE,testMode:false}),false);
  assert.equal(isSuccessor10Recovery({transactionId:S10_TRANSACTION,bundleHash:S10_BUNDLE,testMode:true}),false);
});

function g108Fixture(t){
  const root=fs.realpathSync.native(fs.mkdtempSync(path.join(os.tmpdir(),'krm-g108-')));
  t.after(()=>{assert.equal(path.dirname(root).toLowerCase(),fs.realpathSync.native(os.tmpdir()).toLowerCase());assert.match(path.basename(root),/^krm-g108-/);fs.rmSync(root,{recursive:true});});
  const p=structuredClone(G108_PINS),txRoot=at(root,'tx'),put=(file,v)=>{fs.mkdirSync(path.dirname(file),{recursive:true});fs.writeFileSync(file,typeof v==='string'?v:JSON.stringify(v,null,2)+'\n');};
  const observed=snap();observed.files=[];const artifacts=[];
  for(let i=0;i<6;i++){const name='native/'+i;if(i<4)put(at(root,name),'old-'+i);const sha256=i<4?hash(at(root,name)):null;
    observed.files.push({path:name,sha256});artifacts.push({path:name,sha256,backup:i<4?'preimages/'+i:null});if(i<4)put(at(txRoot,'native-authority/preimages/'+i),'old-'+i);}
  put(at(txRoot,'native-authority/preimages.json'),{transaction_id:p.transaction_id,artifacts});
  for(const file of Object.keys(p.history))put(at(txRoot,file),{fixture:file});
  put(at(txRoot,'journal.json'),{status:'READY',revision:6});put(at(txRoot,'stages/native.intent.json'),{expected:observed});
  for(const file of Object.keys(p.history))p.history[file]=hash(at(txRoot,file));
  const claim={transaction_id:p.transaction_id,pid:process.pid,token:'isolated-token'};put(at(txRoot,'executor.lock.json'),claim);
  const ctx={root,txRoot,testMode:true,g108TestPins:p,transactionId:p.transaction_id,bundleHash:p.bundle_sha256,
    bundle:{tooling:{git_sha:p.producer},owner_task_id:p.owner},lease:{owner_task_id:p.owner,lease_id:p.lease_id,
      fencing_generation:p.fence,executor_sha:p.producer,release_manifest_digest:p.release_digest},assertOwned(){},
    g108RecoveryTooling:{git_sha:'a'.repeat(40),ref:G108_RECOVERY_REF,changed:[...G108_RECOVERY_PATHS]}};
  return {ctx,observed,claim,put};
}
test('G108 exact amendment authority separates original producer from published executor',()=>{
  const p=G108_PINS,d={release_id:p.transaction_id,owner_task_id:p.owner,digest:p.release_digest,
    cutover:{bundle_sha256:p.bundle_sha256,executor_exact_sha:p.producer},executor:{sha256:p.producer_fingerprint}};
  const executor={git_sha:'a'.repeat(40),ref:G108_RECOVERY_REF,fingerprint:'B'.repeat(64)};
  const authority={tooling_sha:executor.git_sha,g108_not_started_amendment:{schema_version:'krm-g108-not-started-amendment-v1',status:'ACTIVE',original:structuredClone(p),executor,changed_paths:[...G108_RECOVERY_PATHS]}};
  const facts={head:executor.git_sha,remote_tooling_sha:executor.git_sha,g108_ref_sha:executor.git_sha,fingerprint:executor.fingerprint,clean:true};
  assert.equal(validateG108Authority(d,authority,facts).producer_sha,p.producer);
  for(const edit of [x=>x.d.cutover.bundle_sha256='C'.repeat(64),x=>x.d.cutover.executor_exact_sha='c'.repeat(40),
    x=>x.d.owner_task_id='foreign',x=>x.d.digest='C'.repeat(64),x=>x.facts.g108_ref_sha='c'.repeat(40),
    x=>x.facts.fingerprint='C'.repeat(64),x=>x.facts.clean=false,x=>x.authority.g108_not_started_amendment.original.fence=19,
    x=>x.authority.g108_not_started_amendment.changed_paths.push('other'),x=>x.authority.g108_not_started_amendment.status='CLOSED']){
    const x=structuredClone({d,authority,facts});edit(x);assert.throws(()=>validateG108Authority(x.d,x.authority,x.facts),/KRM_G108_/);
  }
  assert.equal(isG108Recovery({transactionId:p.transaction_id,bundleHash:p.bundle_sha256,testMode:false}),true);
  assert.equal(isSuccessor10Recovery({transactionId:p.transaction_id,bundleHash:p.bundle_sha256,testMode:false}),false);
});
test('G108 four existing plus two absent preimages allow only one attempt and one stop/start',t=>{
  const f=g108Fixture(t);claimG108NativeAttempt(f.ctx,f.observed);
  assert.throws(()=>claimG108NativeAttempt(f.ctx,f.observed),/REPLAY_FORBIDDEN/);
  assert.throws(()=>claimG108NativeAction(f.ctx,f.claim,'start'));
  claimG108NativeAction(f.ctx,f.claim,'stop');assert.throws(()=>claimG108NativeAction(f.ctx,f.claim,'stop'),/ALREADY_CLAIMED/);
  claimG108NativeAction(f.ctx,f.claim,'start');assert.throws(()=>claimG108NativeAction(f.ctx,f.claim,'start'),/ALREADY_CLAIMED/);
  assert.equal(read(at(f.ctx.txRoot,'recovery/g108-native-reissue-attempt.json')).max_attempts,1);
});
for(const [label,edit] of [
  ['bundle',f=>{f.ctx.bundleHash='C'.repeat(64);}],['producer',f=>{f.ctx.bundle.tooling.git_sha='c'.repeat(40);}],
  ['owner',f=>{f.ctx.lease.owner_task_id='foreign';}],['lease',f=>{f.ctx.lease.lease_id='foreign';}],
  ['fence',f=>{f.ctx.lease.fencing_generation++;}],['revision',f=>f.put(at(f.ctx.txRoot,'journal.json'),{status:'READY',revision:7})],
  ['generation',f=>{f.observed.runtime.processes.map.started_at='changed';}],
  ['file',f=>{f.observed.files[0].sha256='C'.repeat(64);}],
  ['previous progress',f=>f.put(at(f.ctx.txRoot,'authority/native.json'),{result:'COMPLETE'})],
  ['started lifecycle',f=>f.put(at(f.ctx.txRoot,'authority/native-start-ownership.json'),{})],
  ['absent path appeared',f=>f.put(at(f.ctx.root,'native/5'),'foreign')],
  ['backup drift',f=>f.put(at(f.ctx.txRoot,'native-authority/preimages/0'),'foreign')],
  ['original intent drift',f=>fs.appendFileSync(at(f.ctx.txRoot,'stages/native.intent.json'),' ')],
])test('G108 refuses '+label+' before any durable launch claim',t=>{
  const f=g108Fixture(t);edit(f);assert.throws(()=>claimG108NativeAttempt(f.ctx,f.observed),/KRM_G108_/);
  assert.equal(fs.existsSync(at(f.ctx.txRoot,'recovery/g108-native-reissue-attempt.json')),false);
});
test('G108 finite timeout includes one inner gate and unchanged lifecycle with drain; other releases unchanged',()=>{
  const p=G108_PINS,lease={transaction_id:p.transaction_id,owner_task_id:p.owner,lease_id:p.lease_id,fencing_generation:p.fence,status:'ACTIVE',bundle_sha256:p.bundle_sha256};
  for(const action of ['stop','start'])assert.equal(nativeCallerTimeout(action,lease,p.owner,p.lease_id),1500000);
  assert.equal(nativeCallerTimeout('snapshot',lease,p.owner,p.lease_id),180000);
  assert.equal(nativeCallerTimeout('recover',lease,p.owner,p.lease_id),600000);
  assert.equal(nativeCallerTimeout('stop',{...lease,fencing_generation:17},p.owner,p.lease_id),600000);
  const source=fs.readFileSync(fileURLToPath(new URL('../native-runtime-adapter.ps1',import.meta.url)),'utf8');
  const block=source.slice(source.indexOf('      $gateTimeoutMs = 300000'),source.indexOf('      if (-not $process.WaitForExit($gateTimeoutMs))'));
  const run=spawnSync('powershell.exe',['-NoProfile','-Command',`$Action='stop';$Owner='${p.owner}';$LeaseId='${p.lease_id}';$lease=@{transaction_id='${p.transaction_id}';fencing_generation=18;bundle_sha256='${p.bundle_sha256}'};${block};Write-Output $gateTimeoutMs`],{encoding:'utf8',windowsHide:true,timeout:10000});
  assert.equal(run.status,0,run.stderr);assert.equal(Number(run.stdout.trim()),1200000);
  assert.ok(1500000>=1200000+150000+150000);assert.match(source,/\[int\]\$TimeoutSeconds = 150/);
});


import {G108_ASSETS_PARENT,G108_ASSETS_PATHS,G108_ASSETS_PINS,G108_WIRE_PARENT,G108_WIRE_PATHS,G108_RUNNER_PARENT,G108_RUNNER_PATHS,G108_REPRESENTATION_PARENT,G108_REPRESENTATION,G108_HASH_CASE_PARENT,G108_HASH_CASE_PATHS,claimG108AssetsAttempt,g108DashboardProof} from '../krm-successor16-recovery.mjs';
import {reference} from '../krm-executor-contract.mjs';
function assetsFixture(t){
  const f=g108Fixture(t),c=f.ctx,p=structuredClone(G108_ASSETS_PINS),base=c.g108TestPins;
  const bound={transaction_id:c.transactionId,owner_task_id:base.owner,lease_id:base.lease_id,fencing_generation:base.fence,bundle_sha256:c.bundleHash};
  const identity={pid:9140,started_at:'2026-10-02T02:41:39.8228265Z',executable_path:'C:/isolated/node.exe',executable_sha256:'A'.repeat(64),parent_pid:42,account:'ISOLATED'};
  f.observed.runtime.services={dashboard:identity};f.observed.files=[{path:'assets/one',sha256:null}];
  f.put(at(c.root,'.local/ro-stack/dashboard/state.json'),{pid:9140,startedAt:1790908899832});
  f.put(at(c.txRoot,'stages/native.json'),{...bound,stage:'native',result:'COMPLETE',actual:{runtime_after:f.observed.runtime}});
  f.put(at(c.txRoot,'journal.json'),{status:'READY',revision:7,stages:{native:reference(c.root,at(c.txRoot,'stages/native.json'))}});
  f.put(at(c.txRoot,'stages/assets.intent.json'),{...bound,stage:'assets',expected:f.observed});
  f.put(at(c.txRoot,'payload/assets/staged/assets/one'),'NEW ASSET');
  const row={path:'assets/one',sha256:hash(at(c.txRoot,'payload/assets/staged/assets/one')),preimage_sha256:null};
  c.bundle.manifest={sha256:'B'.repeat(64)};
  const child={...bound,phase:'assets',manifest_sha256:c.bundle.manifest.sha256,files:[{...row,backup_path:null}],runtime_before:{DashboardPid:9140},runtime_after:{DashboardPid:9140}};
  f.put(at(c.txRoot,'payload/assets/deploy-intent.json'),{...child,result:'INTENT'});
  f.put(at(c.txRoot,p.failure),{...child,result:'FAILED',failure_phase:'DASHBOARD_STOP',error:'DASHBOARD_STOP_GENERATION_CHANGED',files_mutated:[],files_restored:[]});
  for(const name of Object.keys(p.history))p.history[name]=hash(at(c.txRoot,name));
  p.state_sha256=hash(at(c.root,'.local/ro-stack/dashboard/state.json'));c.g108TestAssets=p;c.g108RecoveryTooling.assets_parent=G108_ASSETS_PARENT;
  return {...f,rows:[row],p};
}
test('G108 assets one attempt preserves old evidence and rejects each exact drift',t=>{
  const good=assetsFixture(t);claimG108AssetsAttempt(good.ctx,good.observed,good.rows);
  const proof=g108DashboardProof(good.ctx,'assets',true);assert.equal(proof.identity.pid,9140);assert.equal(proof.watchdog_desired_enabled,false);
  assert.ok(fs.existsSync(at(good.ctx.txRoot,'payload/assets.superseded-g108-1/deploy-intent.json')));
  assert.throws(()=>claimG108AssetsAttempt(good.ctx,good.observed,good.rows),/REPLAY_FORBIDDEN/);
  for(const edit of [
    f=>{f.observed.runtime.services.dashboard.started_at='new';},
    f=>{f.observed.runtime.services.dashboard.parent_pid++;},
    f=>{f.ctx.lease.fencing_generation++;},
    f=>fs.appendFileSync(at(f.ctx.root,'.local/ro-stack/dashboard/state.json'),' '),
    f=>fs.appendFileSync(at(f.ctx.txRoot,'stages/native.json'),' '),
    f=>fs.appendFileSync(at(f.ctx.txRoot,'stages/assets.intent.json'),' '),
    f=>fs.appendFileSync(at(f.ctx.txRoot,f.p.failure),' '),
    f=>f.put(at(f.ctx.root,'assets/one'),'FOREIGN'),
    f=>f.put(at(f.ctx.txRoot,'payload/assets/staged/assets/one'),'FOREIGN'),
    f=>f.put(at(f.ctx.txRoot,'stages/web.intent.json'),{}),
  ]){const f=assetsFixture(t);edit(f);assert.throws(()=>claimG108AssetsAttempt(f.ctx,f.observed,f.rows));assert.equal(fs.existsSync(at(f.ctx.txRoot,'recovery/g108-assets-reissue-attempt.json')),false);}
});
test('G108 assets digest casing accepts the same bytes and rejects different digests',t=>{
  const good=assetsFixture(t);good.rows[0].sha256=good.rows[0].sha256.toLowerCase();
  claimG108AssetsAttempt(good.ctx,good.observed,good.rows);
  assert.ok(fs.existsSync(at(good.ctx.txRoot,'recovery/g108-assets-reissue-attempt.json')));
  for(const edit of [f=>{f.rows[0].sha256='0'.repeat(64);},f=>{f.rows[0].preimage_sha256='0'.repeat(64);},
    f=>{f.observed.files[0].sha256='0'.repeat(64);}]){
    const bad=assetsFixture(t);edit(bad);
    assert.throws(()=>claimG108AssetsAttempt(bad.ctx,bad.observed,bad.rows),/KRM_G108_ASSETS_(PREIMAGE|RUNTIME)_CHANGED/);
    assert.equal(fs.existsSync(at(bad.ctx.txRoot,'recovery/g108-assets-reissue-attempt.json')),false);
  }
});
test('G108 assets next authority keeps old producer and separately pins the second amendment',()=>{
  const p=G108_PINS,executor={git_sha:'c'.repeat(40),ref:G108_RECOVERY_REF,fingerprint:'D'.repeat(64)};
  const d={release_id:p.transaction_id,owner_task_id:p.owner,digest:p.release_digest,cutover:{bundle_sha256:p.bundle_sha256,executor_exact_sha:p.producer},executor:{sha256:p.producer_fingerprint}};
  const authority={tooling_sha:executor.git_sha,g108_not_started_amendment:{executor:{git_sha:G108_ASSETS_PARENT}},g108_assets_amendment:{schema_version:'krm-g108-assets-amendment-v1',status:'ACTIVE',original:structuredClone(p),assets:structuredClone(G108_ASSETS_PINS),executor,changed_paths:[...G108_ASSETS_PATHS]}};
  const facts={head:executor.git_sha,remote_tooling_sha:executor.git_sha,g108_ref_sha:executor.git_sha,fingerprint:executor.fingerprint,clean:true};
  assert.equal(validateG108Authority(d,authority,facts).executor_sha,executor.git_sha);
  for(const edit of [x=>x.authority.g108_assets_amendment.assets.revision++,x=>x.authority.g108_assets_amendment.assets.state_sha256='0'.repeat(64),x=>x.authority.g108_not_started_amendment.executor.git_sha='f'.repeat(40),x=>x.facts.g108_ref_sha='f'.repeat(40),x=>x.authority.g108_assets_amendment.changed_paths.push('other')]){
    const x=structuredClone({d,authority,facts});edit(x);assert.throws(()=>validateG108Authority(x.d,x.authority,x.facts));
  }
  authority.g108_assets_wire_amendment={...structuredClone(authority.g108_assets_amendment),schema_version:'krm-g108-assets-wire-amendment-v1',parent:G108_WIRE_PARENT,changed_paths:[...G108_WIRE_PATHS]};
  authority.g108_assets_amendment.executor={...executor,git_sha:G108_WIRE_PARENT};
  assert.equal(validateG108Authority(d,authority,facts).executor_sha,executor.git_sha);
  for(const edit of [x=>x.g108_assets_wire_amendment.parent='e'.repeat(40),x=>x.g108_assets_wire_amendment.assets.watchdog_desired_enabled=true,
    x=>x.g108_assets_wire_amendment.changed_paths.push('other'),x=>x.g108_assets_amendment.executor.git_sha='e'.repeat(40)]){
    const x=structuredClone(authority);edit(x);assert.throws(()=>validateG108Authority(d,x,facts));
  }
  authority.g108_runner_amendment={...structuredClone(authority.g108_assets_wire_amendment),schema_version:'krm-g108-runner-amendment-v1',parent:G108_RUNNER_PARENT,changed_paths:[...G108_RUNNER_PATHS]};
  authority.g108_assets_wire_amendment.executor={...executor,git_sha:G108_RUNNER_PARENT};
  assert.equal(validateG108Authority(d,authority,facts).executor_sha,executor.git_sha);
  for(const edit of [x=>x.g108_runner_amendment.parent='e'.repeat(40),x=>x.g108_runner_amendment.changed_paths.push('other'),
    x=>x.g108_assets_wire_amendment.executor.git_sha='e'.repeat(40)]){
    const x=structuredClone(authority);edit(x);assert.throws(()=>validateG108Authority(d,x,facts));
  }
  authority.g108_representation_amendment={...structuredClone(authority.g108_runner_amendment),schema_version:'krm-g108-representation-amendment-v1',parent:G108_REPRESENTATION_PARENT,retained_representation:structuredClone(G108_REPRESENTATION)};
  authority.g108_runner_amendment.executor={...executor,git_sha:G108_REPRESENTATION_PARENT};
  assert.equal(validateG108Authority(d,authority,facts).executor_sha,executor.git_sha);
  for(const edit of [x=>x.g108_representation_amendment.parent='e'.repeat(40),x=>x.g108_representation_amendment.retained_representation.files.pop(),
    x=>x.g108_representation_amendment.retained_representation.files[1].raw_sha256='E'.repeat(64)]){
    const x=structuredClone(authority);edit(x);assert.throws(()=>validateG108Authority(d,x,facts));
  }
  authority.g108_hash_case_amendment={...structuredClone(authority.g108_representation_amendment),schema_version:'krm-g108-hash-case-amendment-v1',parent:G108_HASH_CASE_PARENT,changed_paths:[...G108_HASH_CASE_PATHS]};
  authority.g108_representation_amendment.executor={...executor,git_sha:G108_HASH_CASE_PARENT};
  assert.equal(validateG108Authority(d,authority,facts).executor_sha,executor.git_sha);
  for(const edit of [x=>x.g108_hash_case_amendment.parent='e'.repeat(40),x=>x.g108_hash_case_amendment.retained_representation.files.pop(),
    x=>x.g108_representation_amendment.executor.git_sha='e'.repeat(40),x=>x.g108_hash_case_amendment.changed_paths.push('other')]){
    const x=structuredClone(authority);edit(x);assert.throws(()=>validateG108Authority(d,x,facts));
  }
  authority.g108_dashboard_amendment={...structuredClone(authority.g108_hash_case_amendment),schema_version:'krm-g108-dashboard-amendment-v1',
    parent:G108_DASHBOARD_PARENT,recovery:structuredClone(G108_DASHBOARD_RECOVERY),changed_paths:[...G108_DASHBOARD_PATHS]};
  authority.g108_hash_case_amendment.executor={...executor,git_sha:G108_DASHBOARD_PARENT};
  assert.equal(validateG108Authority(d,authority,facts).executor_sha,executor.git_sha);
  for(const edit of [x=>x.g108_dashboard_amendment.parent='e'.repeat(40),x=>x.g108_dashboard_amendment.recovery.failure_sha256='E'.repeat(64),
    x=>x.g108_dashboard_amendment.changed_paths.push('other'),x=>x.g108_hash_case_amendment.executor.git_sha='e'.repeat(40)]){
    const x=structuredClone(authority);edit(x);assert.throws(()=>validateG108Authority(d,x,facts));
  }
  authority.g108_dashboard_continuation_amendment={...structuredClone(authority.g108_dashboard_amendment),
    schema_version:'krm-g108-dashboard-continuation-amendment-v1',parent:G108_DASHBOARD_CONTINUATION_PARENT,continuation:structuredClone(G108_DASHBOARD_CONTINUATION)};
  authority.g108_dashboard_amendment.executor={...executor,git_sha:G108_DASHBOARD_CONTINUATION_PARENT};
  assert.equal(validateG108Authority(d,authority,facts).executor_sha,executor.git_sha);
  for(const edit of [x=>x.g108_dashboard_continuation_amendment.continuation.history['recovery/g108-dashboard-restored-start/failure.json']='E'.repeat(64),
    x=>x.g108_dashboard_continuation_amendment.continuation.parent_shell.path='other.exe',x=>x.g108_dashboard_continuation_amendment.parent='e'.repeat(40),
    x=>x.g108_dashboard_amendment.executor.git_sha='e'.repeat(40)]){
    const x=structuredClone(authority);edit(x);assert.throws(()=>validateG108Authority(d,x,facts));
  }
  authority.g108_dashboard_parent_path_amendment={...structuredClone(authority.g108_dashboard_continuation_amendment),
    schema_version:'krm-g108-dashboard-continuation-amendment-v1',parent:G108_DASHBOARD_PARENT_PATH_PARENT,changed_paths:[...G108_DASHBOARD_PARENT_PATH_PATHS]};
  authority.g108_dashboard_continuation_amendment.executor={...executor,git_sha:G108_DASHBOARD_PARENT_PATH_PARENT};
  assert.equal(validateG108Authority(d,authority,facts).executor_sha,executor.git_sha);
  const wrong=structuredClone(authority);wrong.g108_dashboard_parent_path_amendment.changed_paths.push('other');assert.throws(()=>validateG108Authority(d,wrong,facts));
  authority.g108_dashboard_reconcile_amendment={...structuredClone(authority.g108_dashboard_parent_path_amendment),
    parent:G108_DASHBOARD_RECONCILE_PARENT,reconciliation:structuredClone(G108_DASHBOARD_RECONCILE),changed_paths:[...G108_DASHBOARD_RECONCILE_PATHS]};
  authority.g108_dashboard_parent_path_amendment.executor={...executor,git_sha:G108_DASHBOARD_RECONCILE_PARENT};
  assert.equal(validateG108Authority(d,authority,facts).executor_sha,executor.git_sha);
  for(const edit of [x=>x.g108_dashboard_reconcile_amendment.reconciliation.generation.pid++,x=>x.g108_dashboard_reconcile_amendment.parent='e'.repeat(40),
    x=>x.g108_dashboard_reconcile_amendment.reconciliation.history={},x=>x.g108_dashboard_parent_path_amendment.executor.git_sha='e'.repeat(40)]){
    const bad=structuredClone(authority);edit(bad);assert.throws(()=>validateG108Authority(d,bad,facts));
  }
  authority.g108_dashboard_reconcile_retry_amendment={...structuredClone(authority.g108_dashboard_reconcile_amendment),
    parent:G108_DASHBOARD_RECONCILE_RETRY_PARENT,reconciliation:structuredClone(G108_DASHBOARD_RECONCILE_RETRY),changed_paths:[...G108_DASHBOARD_RECONCILE_RETRY_PATHS]};
  authority.g108_dashboard_reconcile_amendment.executor={...executor,git_sha:G108_DASHBOARD_RECONCILE_RETRY_PARENT};
  assert.equal(validateG108Authority(d,authority,facts).executor_sha,executor.git_sha);
  for(const edit of [x=>x.g108_dashboard_reconcile_retry_amendment.reconciliation.prior_generations[0].started_at='changed',
    x=>x.g108_dashboard_reconcile_retry_amendment.reconciliation.directory='recovery/g108-dashboard-live-reconciliation',
    x=>x.g108_dashboard_reconcile_retry_amendment.reconciliation.history={},x=>x.g108_dashboard_reconcile_amendment.executor.git_sha='e'.repeat(40)]){
    const bad=structuredClone(authority);edit(bad);assert.throws(()=>validateG108Authority(d,bad,facts));
  }
  authority.g108_closure_amendment={...structuredClone(authority.g108_dashboard_reconcile_retry_amendment),schema_version:'krm-g108-closure-amendment-v1',
    parent:G108_CLOSURE_PARENT,closure:structuredClone(G108_CLOSURE),retained_representation:structuredClone(G108_CLOSURE_REPRESENTATION),changed_paths:[...G108_CLOSURE_PATHS]};
  authority.g108_dashboard_reconcile_retry_amendment.executor={...executor,git_sha:G108_CLOSURE_PARENT};
  assert.equal(validateG108Authority(d,authority,facts).executor_sha,executor.git_sha);
  for(const edit of [x=>x.g108_closure_amendment.closure.qualified_sha256='0'.repeat(64),x=>x.g108_closure_amendment.retained_representation=G108_REPRESENTATION,
    x=>x.g108_closure_amendment.changed_paths.pop(),x=>x.g108_dashboard_reconcile_retry_amendment.executor.git_sha='e'.repeat(40)]){
    const bad=structuredClone(authority);edit(bad);assert.throws(()=>validateG108Authority(d,bad,facts));
  }
});

function dashboardFixture(t){
  const f=assetsFixture(t),c=f.ctx;
  claimG108AssetsAttempt(c,f.observed,f.rows);
  c.g108RecoveryTooling.dashboard_parent=G108_DASHBOARD_PARENT;c.g108RecoveryTooling.dashboard_continuation_parent=G108_DASHBOARD_CONTINUATION_PARENT;c.contract={owner:G108_PINS.owner};
  c.bundle.native=[];c.bundle.config=[];c.bundle.predecessor={};c.g108TestPins.history={};
  const r=structuredClone(G108_DASHBOARD_RECOVERY);r.file_count=1;r.prior_pids=[];r.service={path:'service.ps1'};
  f.put(at(c.root,r.service.path),'test service');r.service.sha256=hash(at(c.root,r.service.path));c.g108TestDashboard=r;
  const old=structuredClone(f.observed.runtime);old.database_pid=4;old.services.database={pid:4,started_at:'old-db'};
  old.counts.dashboard=1;old.dashboard_pid=9140;
  const nr=read(at(c.txRoot,'stages/native.json'));nr.actual.runtime_after=old;f.put(at(c.txRoot,'stages/native.json'),nr);
  c.g108TestAssets.history['stages/native.json']=hash(at(c.txRoot,'stages/native.json'));
  const failed={transaction_id:c.transactionId,bundle_sha256:c.bundleHash,result:'FAILED',failure_phase:'DASHBOARD_START',phase:'assets',
    recovery_required:true,automatic_rollback_attempted:true,files:[{...f.rows[0],backup_path:null}],files_mutated:['assets/one'],files_restored:['assets/one'],predeploy_baseline:'OLD'};
  f.put(at(c.txRoot,r.failure),failed);r.failure_sha256=hash(at(c.txRoot,r.failure));
  const used=read(at(c.txRoot,'recovery/g108-assets-reissue-attempt.json'));used.admitted_tooling.git_sha=G108_DASHBOARD_PARENT;
  f.put(at(c.txRoot,'recovery/g108-assets-reissue-attempt.json'),used);
  const current=structuredClone(old);current.dashboard_pid=0;current.counts.dashboard=0;delete current.services.dashboard;
  const next=structuredClone(G108_DASHBOARD_CONTINUATION);next.run_root=at(c.root,'old-run');next.prior_pids=[];
  for(const key of Object.keys(next.history)){
    f.put(at(c.txRoot,key),key.endsWith('failure.json')?{error:'REAUTH_NODE_IDENTITY_UNKNOWN',reauth_old_start_gate:{passed:false,start_attempted:false}}:{spent:true});
    next.history[key]=hash(at(c.txRoot,key));
  }
  for(const key of Object.keys(next.run_files)){
    f.put(at(next.run_root,key),key==='result.json'?{status:'EXITED',exit_code:1,product_success:false}:{});
    next.run_files[key]=hash(at(next.run_root,key));
  }
  c.g108TestDashboardContinuation=next;
  return {...f,current,r,next};
}
function reconcileFixture(t){
  const f=dashboardFixture(t),c=f.ctx,previous=inspectG108DashboardRecovery(c,f.current),r=structuredClone(G108_DASHBOARD_RECONCILE);
  c.g108RecoveryTooling.dashboard_reconcile_parent=G108_DASHBOARD_RECONCILE_PARENT;
  r.history={};r.external=[];r.prior_pids=[];r.generation.executable_path=path.resolve(c.root,'node.exe');
  const values={source_admission:previous,failure:{error:'CALLER_START_FAILED:DASHBOARD_START_NOT_NEW',reauth_old_start_gate:{passed:true,start_attempted:true}},
    request:{token:r.caller_token,node:r.generation.executable_path,script:at(c.root,'ops/ro-stack/dashboard.mjs'),started_at:r.generation.started_at},
    launcher:{token:'launch',child:{pid:r.generation.parent_pid,executable_sha256:G108_DASHBOARD_RECOVERY.shell.sha256}},done:{token:'launch',exit_code:0}};
  for(const [key,value] of Object.entries(values)){r[key]='history/'+key+'.json';f.put(at(c.root,r[key]),value);r.history[r[key]]=hash(at(c.root,r[key]));}
  r.state_sha256=hash(at(c.root,'.local/ro-stack/dashboard/state.json'));
  c.g108TestReconcile=r;f.current.dashboard_pid=r.generation.pid;f.current.counts.dashboard=1;f.current.services.dashboard={...r.generation,sha256:r.generation.executable_sha256};
  return {...f,reconcile:r};
}
test('G108 qualified reconciliation records current generation without lifecycle or payload replay',async t=>{
  const f=reconcileFixture(t),c=f.ctx,calls=[];
  const original=new Map(Object.entries(f.reconcile.history));
  const a={snapshot:async()=>f.current,reconcileDashboard:async file=>{
    calls.push('observe');const admission=read(file);
    f.put(at(c.txRoot,f.reconcile.directory+'/result.json'),{...admission,result:'CURRENT_CALLER_JOB_ABSENT_AND_GENERATION_SURVIVES',
      admission_sha256:hash(file),generation:f.reconcile.generation,formal_caller_proof:'UNPROVEN'});
  }};
  for(const key of ['applyNative','applySql','applyConfig','applyAssets','applyWeb','recoverRuntime','recoverDashboard'])a[key]=()=>{throw Error('FORBIDDEN '+key);};
  const result=await recoverG108Dashboard(c,a);assert.deepEqual(calls,['observe']);assert.equal(result.assets_complete,false);assert.equal(result.lease_released,false);
  assert.equal(read(at(c.txRoot,'journal.json')).revision,7);
  for(const [file,sha] of original)assert.equal(hash(at(c.root,file)),sha);
  await assert.rejects(recoverG108Dashboard(c,a),/RECONCILE_USED/);
});
test('G108 qualified reconciliation rejects identity history ownership and stale admission before writing',t=>{
  for(const edit of [f=>{f.current.services.dashboard.started_at='changed';},f=>{f.current.services.dashboard.parent_pid++;},
    f=>{f.ctx.lease.fencing_generation++;},f=>{f.ctx.assertOwned=()=>{throw Error('LOST_OWNER');};},
    f=>{f.current.processes.map.started_at='changed';},f=>{f.current.services.database.pid++;},
    f=>f.put(at(f.ctx.root,f.reconcile.request),{}),f=>{f.reconcile.caller_token='wrong';},
    f=>{f.reconcile.generation.parent_pid++;},f=>{f.reconcile.state_sha256='0'.repeat(64);},
    f=>{f.current.launcher_pids=[99];},f=>f.put(at(f.ctx.txRoot,'journal.json'),{status:'READY',revision:8})]){
    const f=reconcileFixture(t);edit(f);assert.throws(()=>inspectG108DashboardReconciliation(f.ctx,f.current));
    assert.equal(fs.existsSync(at(f.ctx.txRoot,f.reconcile.directory)),false);
  }
});
test('G108 Dashboard recovery restores only Dashboard and preserves spent assets claim',async t=>{
  const f=dashboardFixture(t),c=f.ctx,claim=hash(at(c.txRoot,'recovery/g108-assets-reissue-attempt.json'));
  const calls=[];const a={snapshot:async()=>f.current,recoverDashboard:async file=>{
    calls.push('dashboard');const admission=read(file);
    f.put(at(c.txRoot,f.next.directory+'/result.json'),{...admission,result:'DASHBOARD_RESTORED',admission_sha256:hash(file)});
  }};
  for(const key of ['applyNative','applySql','applyConfig','applyAssets','applyWeb','recoverRuntime'])a[key]=()=>{throw Error('FORBIDDEN '+key);};
  const result=await recoverG108Dashboard(c,a);assert.equal(result.assets_complete,false);assert.equal(result.lease_released,false);
  assert.deepEqual(calls,['dashboard']);assert.equal(read(at(c.txRoot,'journal.json')).revision,7);
  assert.equal(hash(at(c.txRoot,'recovery/g108-assets-reissue-attempt.json')),claim);
  await assert.rejects(recoverG108Dashboard(c,a),/ATTEMPT_USED/);
});
test('G108 Dashboard recovery rejects wrong failure binding preimage producer and used attempt before start',t=>{
  for(const edit of [f=>f.ctx.lease.fencing_generation++,f=>{f.r.failure_sha256='0'.repeat(64);},
    f=>f.put(at(f.ctx.root,'assets/one'),'foreign'),f=>{f.current.dashboard_pid=9;},
    f=>{f.current.launcher_pids=[99];},f=>{f.current.processes.map.started_at='changed';},
    f=>{f.current.services.database.pid=8;},f=>f.put(at(f.ctx.txRoot,f.next.directory+'/attempt.json'),{}),
    f=>f.put(at(f.ctx.txRoot,'stages/web.json'),{}),f=>f.put(at(f.ctx.root,'service.ps1'),'foreign'),
    f=>{f.ctx.assertOwned=()=>{throw Error('LOST_OWNER');};},
    f=>f.put(at(f.ctx.txRoot,f.r.directory+'/launch-claim.json'),{}),f=>f.put(at(f.ctx.txRoot,f.r.directory+'/failure.json'),{}),
    f=>f.put(at(f.next.run_root,'result.json'),{}),f=>{f.ctx.g108RecoveryTooling.dashboard_continuation_parent='wrong';}]){
    const f=dashboardFixture(t);edit(f);assert.throws(()=>inspectG108DashboardRecovery(f.ctx,f.current));
    assert.equal(fs.existsSync(at(f.ctx.txRoot,f.next.directory+'/launch-claim.json')),false);
  }
});
test('G108 Dashboard child environment resolves pinned existing executables without inherited PATH',()=>{
  const env=g108DashboardEnvironment({SystemRoot:process.env.SystemRoot,PATH:'',PSModulePath:'invalid'});
  assert.equal(env.PSModulePath,undefined);
  const r=spawnSync(G108_DASHBOARD_CONTINUATION.parent_shell.path,['-NoProfile','-Command',"(Get-Command pwsh.exe).Source; (Get-Command node.exe).Source; $v=('{\"started_at\":\"2026-10-05T12:04:35.0717667Z\"}' | ConvertFrom-Json).started_at; if ($v -isnot [string] -or $v -cne '2026-10-05T12:04:35.0717667Z') {throw 'WIRE_IDENTITY'}"],{env,encoding:'utf8',windowsHide:true,timeout:15000});
  assert.equal(r.status,0,r.stderr);const rows=r.stdout.trim().split(/\r?\n/);
  assert.equal(rows[0].toLowerCase(),path.resolve(G108_DASHBOARD_RECOVERY.shell.path).toLowerCase());
  assert.equal(rows[1].toLowerCase(),path.resolve(G108_DASHBOARD_RECOVERY.node.path).toLowerCase());
});
test('G108 Dashboard runner requires explicit exact lease fence and revision',()=>{
  const p=G108_PINS,task={action:'canonical-operation',argv:['--action','v2-g108-dashboard-recover','--execute','true',
    '--production-root','C:/isolated','--release','C:/isolated/release.json','--release-sha256','A'.repeat(64),
    '--transaction',p.transaction_id,'--owner',p.owner,'--lease-id',p.lease_id,'--fence','18','--revision','7']};
  const l={transaction_id:p.transaction_id,owner_task_id:p.owner,lease_id:p.lease_id,fencing_generation:18,status:'ACTIVE'};
  validateRunnerTask(task);validateRunnerResumeBinding(task,{...l,revision:7},l);
  assert.throws(()=>validateRunnerResumeBinding(task,{...l,revision:8},l));
  const bad=structuredClone(task);bad.argv[1]='v2-generic-dashboard-recover';assert.throws(()=>validateRunnerTask(bad));
});

test('G108 Dashboard actual PS recovery orders durable fresh drain and rejects replay or preflight failure',()=>{
  const dir=fileURLToPath(new URL('../',import.meta.url));
  const ps=String.raw`
$ErrorActionPreference='Stop'
$source=Get-Content -LiteralPath '${dir.replaceAll("'","''")}krm-dashboard-phase.ps1' -Raw
$tokens=$null;$errors=$null;$ast=[Management.Automation.Language.Parser]::ParseInput($source,[ref]$tokens,[ref]$errors)
if($errors.Count){throw 'SYNTAX'}
$fn=$ast.Find({param($n)$n -is [Management.Automation.Language.FunctionDefinitionAst] -and $n.Name -eq 'Invoke-G108DashboardRecovery'},$true)
Invoke-Expression $fn.Extent.Text
$canonicalProduction='C:\Users\Administrator\ghost-island-production\ro-stack';$ProductionRoot=$canonicalProduction
$KrmTransaction='G108_NATIVE_20261005_ed57c4af_0695955e_0014a0b2';$OwnerTaskId='G8L-108';$RecoveryAdmissionSha256='A'*64
$script:gate=@{schema_version='krm-g108-dashboard-recovery-admission-v1';transaction_id=$KrmTransaction;lease_id='90a7785d-c967-40e0-963e-249b3ec2a6b9';fencing_generation=18;bundle_sha256='9599C3F0B52C913AC903D225D84CF1DFDA3F725099EA28A593A05FA2E6F026FA';failure=@{sha256='EECB527C312D9DA388E7B132EC2AB28B780087B807C10310E47C69B128B3FB23'};dependencies=@{parent_shell=@{path='C:/Windows/System32/WindowsPowerShell/v1.0/powershell.exe';sha256='A'*64};shell=@{path='C:\fake\pwsh.exe';sha256='A'*64};node=@{path='C:\fake\node.exe';sha256='A'*64}}}
$script:identity=@{pid=123;started_at='2026-10-05T12:04:35.0717667Z'}
$script:records=@{};$script:events=@();$script:badPreflight=$false;$script:badResolution=$false
function Get-KrmBoundedPath($root,$relative){return Join-Path $root $relative}
function Get-Sha256($file){return 'A'*64}
function Read-GovernanceJson($file){return $script:gate}
function Get-Command {param($Name,$ErrorAction) return @{Source=$(if($script:badResolution){'C:\wrong.exe'}else{'C:\fake\'+$Name})}}
function Assert-G108RestoredDashboard($g,[switch]$Live){$script:events+=$(if($Live){'live'}else{'vacant'});if($script:badPreflight){throw 'PREFLIGHT'} }
function Write-KrmDurableRecord($file,$value){$key=Split-Path -Leaf $file;if($script:records.ContainsKey($key)){throw 'USED'};$script:records[$key]=$value.Clone();$script:events+=$key}
function Wait-ReauthOldStart {$script:events+='fresh-drain'}
function Invoke-DashboardStart {$script:events+='start';$script:krmCallerJobProof=@{caller_job_member=$false;caller_end_survival='PASS';node=$script:identity}}
function Confirm-ReauthRecovery {$script:events+='confirmed'}
function Get-LaunchProcessIdentity($id){return $script:identity}
function Get-Topology {return @{DashboardPid=123}}
$result=Invoke-G108DashboardRecovery
if($result.result -ne 'DASHBOARD_RESTORED' -or $result.assets_complete -ne $false){throw 'RESULT'}
if(($script:events -join ',') -ne 'vacant,attempt.json,fresh-drain,vacant,launch-claim.json,start,live,confirmed,result.json'){throw ('ORDER '+($script:events -join ','))}
$script:events=@();$rejected=$false;try{Invoke-G108DashboardRecovery}catch{$rejected=$_.Exception.Message -eq 'USED'}
if(-not $rejected -or $script:events -contains 'start'){throw 'REPLAY'}
foreach($reason in @('preflight','resolution','parentpath')){
 $script:records=@{};$script:events=@();$script:badPreflight=$reason -eq 'preflight';$script:badResolution=$reason -eq 'resolution'
 $script:gate.dependencies.parent_shell.path=if($reason -eq 'parentpath'){'C:/wrong/powershell.exe'}else{'C:/Windows/System32/WindowsPowerShell/v1.0/powershell.exe'}
 $rejected=$false;try{Invoke-G108DashboardRecovery}catch{$rejected=$true}
 if(-not $rejected -or $script:records.Count -ne 0 -or $script:events -contains 'start'){throw 'CLAIM_BEFORE_PREFLIGHT'}
}
Write-Output 'ACTUAL_PS_RECOVERY_PASS'
`;
  const r=spawnSync(G108_DASHBOARD_CONTINUATION.parent_shell.path,['-NoProfile','-Command',ps],{encoding:'utf8',windowsHide:true,timeout:10000});
  assert.equal(r.status,0,r.stdout+r.stderr);assert.match(r.stdout,/ACTUAL_PS_RECOVERY_PASS/);
});


test('G108 actual PS prior producer guard distinguishes same generation reused PID and opaque identity',()=>{
  const dir=fileURLToPath(new URL('../',import.meta.url));
  const ps=String.raw`
$ErrorActionPreference='Stop'
$tokens=$null;$errors=$null;$ast=[Management.Automation.Language.Parser]::ParseFile('${dir.replaceAll("'","''")}krm-dashboard-phase.ps1',[ref]$tokens,[ref]$errors)
if($errors.Count){throw 'SYNTAX'}
$fn=$ast.Find({param($n)$n -is [Management.Automation.Language.FunctionDefinitionAst] -and $n.Name -eq 'Assert-G108PriorProducers'},$true)
Invoke-Expression $fn.Extent.Text
$old='2026-10-05T16:54:10.7105557Z';$same=([DateTimeOffset]'2026-10-05T16:54:10.7105550Z').UtcDateTime
$new=([DateTimeOffset]'2026-10-05T17:47:22.1282240Z').UtcDateTime
$g=@{prior_pids=@(8716);reconciliation=@{prior_generations=@(@{pid=8716;started_at=$old;executable_path='node.exe';role='executor'})}}
$script:mode='absent';$script:disposed=0
function Get-Process {if($script:mode -eq 'absent'){return $null};$start=if($script:mode -eq 'same'){$same.AddTicks(7)}elseif($script:mode -eq 'race'){$new.AddSeconds(1)}else{$new};$p=[pscustomobject]@{Handle=1;HasExited=$false;StartTime=$start};$p | Add-Member ScriptMethod Dispose {$script:disposed++};return $p}
function Get-CimInstance {return @{CreationDate=$(if($script:mode -eq 'same'){$same}else{$new});ExecutablePath='ChatGPT.exe';CommandLine=$(if($script:mode -eq 'opaque'){$null}else{'known command'})}}
Assert-G108PriorProducers $g
$script:mode='reused';Assert-G108PriorProducers $g
if($script:g108PriorGenerationObservations.Count -ne 1 -or $script:g108PriorGenerationObservations[0].result -cne 'DIFFERENT_GENERATION'){throw 'REUSE_NOT_RECORDED'}
foreach($mode in @('same','opaque','race','missing-history')){
 $script:mode=$mode;if($mode -eq 'missing-history'){$g.reconciliation.prior_generations=@()};$caught=$false
 try{Assert-G108PriorProducers $g}catch{$caught=$_.Exception.Message -in @('G108_PRIOR_PRODUCER_ACTIVE','G108_PRIOR_GENERATION_UNKNOWN')}
 if(-not $caught){throw ('UNSAFE_ACCEPT '+$mode)}
}
if($script:disposed -ne 5){throw 'HANDLE_LEAK'}
Write-Output 'GENERATION_GUARD_PASS'
`;
  const r=spawnSync(G108_DASHBOARD_CONTINUATION.parent_shell.path,['-NoProfile','-Command',ps],{encoding:'utf8',windowsHide:true,timeout:10000});
  assert.equal(r.status,0,r.stdout+r.stderr);assert.match(r.stdout,/GENERATION_GUARD_PASS/);
});
test('G108 qualified named-job query distinguishes actual absence from an existing job',()=>{
  const dir=fileURLToPath(new URL('../',import.meta.url));
  const ps=String.raw`
$ErrorActionPreference='Stop'
$tokens=$null;$errors=$null;$ast=[Management.Automation.Language.Parser]::ParseFile('${dir.replaceAll("'","''")}krm-dashboard-phase.ps1',[ref]$tokens,[ref]$errors)
if($errors.Count){throw 'SYNTAX'}
$fn=$ast.Find({param($n)$n -is [Management.Automation.Language.FunctionDefinitionAst] -and $n.Name -eq 'Get-G108CallerJobAbsence'},$true)
Invoke-Expression $fn.Extent.Text
. '${dir.replaceAll("'","''")}dashboard-caller-job.ps1'
$name='Local\CI824_ISOLATED_QUERY_'+[Guid]::NewGuid().ToString('N')
if((Get-G108CallerJobAbsence $name).win32_error -ne 2){throw 'ABSENCE'}
$handle=[GhostIsland.CallerJob]::Create($name)
try{$caught=$false;try{Get-G108CallerJobAbsence $name}catch{$caught=$_.Exception.Message -ceq 'G108_CALLER_JOB_STILL_EXISTS'};if(-not $caught){throw 'EXISTING_JOB_ACCEPTED'}}
finally{[GhostIsland.CallerJob]::Close($handle)}
Write-Output 'ACTUAL_JOB_QUERY_PASS'
`;
  const r=spawnSync(G108_DASHBOARD_CONTINUATION.parent_shell.path,['-NoProfile','-Command',ps],{encoding:'utf8',windowsHide:true,timeout:10000});
  assert.equal(r.status,0,r.stdout+r.stderr);assert.match(r.stdout,/ACTUAL_JOB_QUERY_PASS/);
});
test('G108 qualified actual PS reconciliation preserves service on all observation failures',()=>{
  const dir=fileURLToPath(new URL('../',import.meta.url));
  const ps=String.raw`
$ErrorActionPreference='Stop'
$tokens=$null;$errors=$null;$ast=[Management.Automation.Language.Parser]::ParseFile('${dir.replaceAll("'","''")}krm-dashboard-phase.ps1',[ref]$tokens,[ref]$errors)
if($errors.Count){throw 'SYNTAX'}
$fn=$ast.Find({param($n)$n -is [Management.Automation.Language.FunctionDefinitionAst] -and $n.Name -eq 'Invoke-G108DashboardReconciliation'},$true)
# Load only this real function; its immutable identity library is replaced by the isolated fixture below.
Invoke-Expression ($fn.Extent.Text.Replace('. (Join-Path $PSScriptRoot ''dashboard-caller-job.ps1'')',''))
$canonicalProduction='C:\Users\Administrator\ghost-island-production\ro-stack';$ProductionRoot=$canonicalProduction
$KrmTransaction='G108_NATIVE_20261005_ed57c4af_0695955e_0014a0b2';$OwnerTaskId='G8L-108';$RecoveryAdmissionSha256='A'*64
$sid=[Security.Principal.WindowsIdentity]::GetCurrent();$session=(Get-Process -Id $PID).SessionId
$script:identity=@{pid=37920;started_at='2026-10-05T17:16:15.9636551Z';executable_path='node';executable_sha256='SHA';parent_pid=29684;account=$sid.Name;in_any_job=$true}
$r=@{caller_token='4f544e9751454bc0b13a0f5374048bbd';generation=$script:identity;windows_sid=$sid.User.Value;session_id=$session;request='request.json';state_sha256='STATE'}
$script:gate=@{schema_version='krm-g108-postlaunch-reconciliation-admission-v1';transaction_id=$KrmTransaction;lease_id='90a7785d-c967-40e0-963e-249b3ec2a6b9';fencing_generation=18;bundle_sha256='BUNDLE';reconciliation=$r}
$script:bad='';$script:records=@{};$script:events=@();$script:reads=0
function Get-KrmBoundedPath($root,$relative){return Join-Path $root $relative}
function Get-Sha256($file){return 'A'*64}
function Read-GovernanceJson($file){if($file.EndsWith('request.json')){return @{token=$r.caller_token}};return $script:gate}
function Assert-G108RestoredDashboard($g,[switch]$Live){$script:events+='guard';if($script:bad -eq 'owner'){throw 'LOST_OWNER'}}
function Assert-DashboardProcessIdentity($expected,$scriptPath){$h=[pscustomobject]@{Id=37920;SessionId=$session;HasExited=$false};$h|Add-Member ScriptMethod Dispose {$script:events+='dispose'};return $h}
function Get-CimInstance {if($script:bad -eq 'opaque'){return @{CommandLine=$null}};if($script:bad -eq 'request'){return @{CommandLine=$r.caller_token}};return @{CommandLine='unrelated'}}
function Get-G108CallerJobAbsence($name){if($script:bad -in @('jobunknown','jobexists')){throw $script:bad};return @{name=$name;status='NOT_FOUND';win32_error=2}}
function Get-LaunchProcessIdentity($id){$script:reads++;$v=$script:identity.Clone();if($script:bad -eq 'generation' -or ($script:bad -eq 'survival' -and $script:reads -gt 1)){$v.started_at='different'};return $v}
function Get-DashboardProducerSnapshot {return @{pids=@(37920);listeners=1}}
function Get-NetTCPConnection {return @{OwningProcess=$(if($script:bad -eq 'listener'){1}else{37920});LocalAddress='127.0.0.1'}}
function Invoke-RestMethod {return @{services=@{database=$true;login=$true;character=$true;map=($script:bad -ne 'health')}}}
function Write-KrmDurableRecord($file,$value){$key=Split-Path -Leaf $file;$script:records[$key]=$value.Clone()}
function Invoke-DashboardStart {throw 'FORBIDDEN_START'}
function Invoke-DashboardStop {throw 'FORBIDDEN_STOP'}
$value=Invoke-G108DashboardReconciliation
if($value.result -cne 'CURRENT_CALLER_JOB_ABSENT_AND_GENERATION_SURVIVES' -or $value.formal_caller_proof -cne 'UNPROVEN' -or
   $value.generation.in_any_job -ne $true -or $null -ne $value.historical_caller_membership_before -or $value.other_job_ownership -cne 'UNKNOWN' -or
   $value.no_lifecycle_action -ne $true -or ($script:events -join ',') -ne 'guard,guard,dispose'){throw 'QUALIFIED_RESULT'}
foreach($bad in @('owner','opaque','request','jobunknown','jobexists','generation','survival','listener','health')){
 $script:bad=$bad;$script:reads=0;$script:records=@{};$caught=$false
 try{Invoke-G108DashboardReconciliation}catch{$caught=$true}
 if(-not $caught -or $script:records.ContainsKey('result.json') -or $script:records['failure.json'].result -cne 'RECONCILE_BLOCKED_SERVICE_PRESERVED'){throw ('FAIL_CLOSED '+$bad)}
}
Write-Output 'QUALIFIED_ACTUAL_PS_PASS'
`;
  const r=spawnSync(G108_DASHBOARD_CONTINUATION.parent_shell.path,['-NoProfile','-Command',ps],{encoding:'utf8',windowsHide:true,timeout:10000});
  assert.equal(r.status,0,r.stdout+r.stderr);assert.match(r.stdout,/QUALIFIED_ACTUAL_PS_PASS/);
});
test('G108 Dashboard opaque producer remains blocked and records exact observed identity',()=>{
  const dir=fileURLToPath(new URL('../',import.meta.url));
  const ps=String.raw`
$ErrorActionPreference='Stop'
$tokens=$null;$errors=$null;$ast=[Management.Automation.Language.Parser]::ParseFile('${dir.replaceAll("'","''")}deploy-dashboard-manifest.ps1',[ref]$tokens,[ref]$errors)
if($errors.Count){throw 'SYNTAX'}
$fn=$ast.Find({param($n)$n -is [Management.Automation.Language.FunctionDefinitionAst] -and $n.Name -eq 'Get-DashboardProducerSnapshot'},$true)
Invoke-Expression $fn.Extent.Text
$TestMode=$false;$plan=@{Production='C:\test'};$script:rows=@()
function Get-CimInstance {return $script:rows}
function Get-NetTCPConnection {return @()}
if((Get-DashboardProducerSnapshot).listeners -ne 0){throw 'EMPTY'}
$script:rows=@(@{ProcessId=123;ParentProcessId=456;CreationDate=[DateTime]::UtcNow;ExecutablePath='C:\node.exe';CommandLine=$null})
$rejected=$false;try{Get-DashboardProducerSnapshot}catch{$rejected=$_.Exception.Message -eq 'REAUTH_NODE_IDENTITY_UNKNOWN'}
if(-not $rejected -or $script:reauthOpaqueNode.pid -ne 123 -or $script:reauthOpaqueNode.parent_pid -ne 456){throw 'OPAQUE_NOT_BLOCKED'}
$script:rows[0].CommandLine='node C:\foreign\dashboard.mjs';$rejected=$false
try{Get-DashboardProducerSnapshot}catch{$rejected=$_.Exception.Message -eq 'REAUTH_FOREIGN_DASHBOARD_PRODUCER'}
if(-not $rejected){throw 'FOREIGN_NOT_BLOCKED'}
$script:rows[0].CommandLine='node C:\test\ops\ro-stack\dashboard.mjs'
if((Get-DashboardProducerSnapshot).pids[0] -ne 123){throw 'PRODUCER_NOT_FOUND'}
Write-Output 'OPAQUE_FAIL_CLOSED_PASS'
`;
  const r=spawnSync(G108_DASHBOARD_CONTINUATION.parent_shell.path,['-NoProfile','-Command',ps],{encoding:'utf8',windowsHide:true,timeout:10000});
  assert.equal(r.status,0,r.stdout+r.stderr);assert.match(r.stdout,/OPAQUE_FAIL_CLOSED_PASS/);
});

import {G108_CLOSURE,G108_CLOSURE_PARENT,G108_CLOSURE_PATHS,G108_CLOSURE_REPRESENTATION,g108RetainedStaging} from '../krm-successor16-recovery.mjs';
function restoredAssetsFixture(t){
  const f=assetsFixture(t),c=f.ctx;
  claimG108AssetsAttempt(c,f.observed,f.rows);
  const k=structuredClone(G108_CLOSURE),r=structuredClone(G108_DASHBOARD_RECOVERY),q=structuredClone(G108_DASHBOARD_RECONCILE_RETRY);
  const bound={transaction_id:c.transactionId,owner_task_id:c.lease.owner_task_id,lease_id:c.lease.lease_id,fencing_generation:c.lease.fencing_generation,bundle_sha256:c.bundleHash};
  f.put(at(c.txRoot,'payload/assets/staged/assets/one'),'NEW ASSET');
  const child=read(at(c.txRoot,'payload/assets.superseded-g108-1/deploy-intent.json'));
  f.put(at(c.txRoot,'payload/assets/deploy-intent.json'),child);
  f.put(at(c.txRoot,r.failure),{...bound,phase:'assets',result:'FAILED',failure_phase:'DASHBOARD_START',automatic_rollback_attempted:true,
    files:child.files,files_mutated:['assets/one'],files_restored:['assets/one']});
  r.failure_sha256=hash(at(c.txRoot,r.failure));r.file_count=1;c.g108TestDashboard=r;
  k.prior_attempt_sha256=hash(at(c.txRoot,'recovery/g108-assets-reissue-attempt.json'));
  q.generation={...f.observed.runtime.services.dashboard,pid:37920,in_any_job:true};
  f.observed.runtime.services.dashboard=q.generation;
  f.put(at(c.root,'.local/ro-stack/dashboard/state.json'),{pid:37920});q.state_sha256=hash(at(c.root,'.local/ro-stack/dashboard/state.json'));
  f.put(at(c.txRoot,k.admission),{...bound,qualified:true});k.admission_sha256=hash(at(c.txRoot,k.admission));
  f.put(at(c.txRoot,k.qualified),{...bound,schema_version:'krm-g108-qualified-live-reconciliation-v1',
    admission_sha256:k.admission_sha256,result:'CURRENT_CALLER_JOB_ABSENT_AND_GENERATION_SURVIVES',formal_caller_proof:'UNPROVEN',no_lifecycle_action:true,assets_complete:false,
    request_instance:'CURRENT_REQUEST_INSTANCE_ABSENT',caller_job_observation:{status:'NOT_FOUND',win32_error:2},generation:q.generation,
    dashboard_state:{path:'.local/ro-stack/dashboard/state.json',sha256:q.state_sha256}});
  k.qualified_sha256=hash(at(c.txRoot,k.qualified));c.g108TestClosure=k;c.g108TestReconcile=q;c.g108RecoveryTooling.closure_parent=G108_CLOSURE_PARENT;
  return {...f,k,r};
}
test('G108 restored assets reuse staged bytes once and preserve prior attempts',t=>{
  const f=restoredAssetsFixture(t),c=f.ctx,old=hash(at(c.txRoot,'recovery/g108-assets-reissue-attempt.json'));
  claimG108AssetsAttempt(c,f.observed,f.rows);
  const proof=g108DashboardProof(c,'assets',true);assert.equal(proof.identity.pid,37920);
  assert.equal(read(at(c.txRoot,f.k.attempt)).result,'RESTORED_PREIMAGES_VERIFIED');
  assert.equal(hash(at(c.txRoot,'recovery/g108-assets-reissue-attempt.json')),old);
  assert.equal(hash(at(g108RetainedStaging(c),'assets/one')),f.rows[0].sha256);
  assert.equal(fs.existsSync(at(c.txRoot,'payload/assets')),false);
  assert.throws(()=>claimG108AssetsAttempt(c,f.observed,f.rows),/REPLAY_FORBIDDEN/);
});
test('G108 restored assets rejects changed evidence generation and incomplete restoration before claiming',t=>{
  for(const edit of [f=>f.observed.runtime.services.dashboard.pid++,f=>f.ctx.lease.fencing_generation++,
    f=>fs.appendFileSync(at(f.ctx.txRoot,f.k.qualified),' '),f=>fs.appendFileSync(at(f.ctx.txRoot,f.k.admission),' '),
    f=>fs.appendFileSync(at(f.ctx.txRoot,'recovery/g108-assets-reissue-attempt.json'),' '),f=>f.put(at(f.ctx.txRoot,'payload/assets/staged/assets/one'),'wrong'),
    f=>f.put(at(f.ctx.root,'assets/one'),'foreign'),f=>f.put(at(f.ctx.txRoot,'stages/web.intent.json'),{}),
    f=>{const failed=read(at(f.ctx.txRoot,f.r.failure));failed.files_restored=[];f.put(at(f.ctx.txRoot,f.r.failure),failed);f.r.failure_sha256=hash(at(f.ctx.txRoot,f.r.failure));}]){
    const f=restoredAssetsFixture(t);edit(f);assert.throws(()=>claimG108AssetsAttempt(f.ctx,f.observed,f.rows));assert.equal(fs.existsSync(at(f.ctx.txRoot,f.k.attempt)),false);
  }
});

test('G108 actual PS staging consumes retained source without a third copy',()=>{
  // Parse and execute only the exact staging loop; no process/runtime helper is invoked.
  const text=fs.readFileSync(fileURLToPath(new URL('../krm-dashboard-phase.ps1',import.meta.url)),'utf8');
  const start=text.indexOf('    foreach ($entry in $entries) {',text.indexOf("    $failurePhase = 'STAGING'"));
  const block=text.slice(start,text.indexOf("    $failurePhase = 'DASHBOARD_STOP'",start));
  const code=String.raw`
$ErrorActionPreference='Stop';$copies=0;$gate=@{g108_staging_root='retained'};$stagingRoot='retained';$runRoot='new';$production='fixture'
$entries=@(@{Deleted=$false;Path='one';Source='candidate';Target='live';CandidateHash='HASH';PreimageAbsent=$true})
function Assert-KrmNoReparse($p){}
function Assert-KrmEntryPreimage($p){}
function Assert-KrmPayloadOwnership($p,$g){}
function Get-KrmBoundedPath($p,$r){return "$p/$r"}
function Get-Sha256($p){if($script:bad){return 'BAD'};if($p -ne 'retained/staged/one'){throw 'WRONG_SOURCE'};return 'HASH'}
function Copy-Validated($a,$b,$c){$script:copies++}
`+block+String.raw`
if($copies -ne 0){throw 'THIRD_COPY'}
$script:bad=$true;$rejected=$false
try {`+block+String.raw`}catch{$rejected=$true};if(-not $rejected){throw 'DRIFT_ACCEPTED'}
$gate=@{};$script:bad=$false
`+block+String.raw`
if($copies -ne 1){throw 'ORDINARY_COPY_CHANGED'}
'G108_STAGING_PS_PASS'
`;
  const result=spawnSync('powershell.exe',['-NoProfile','-Command',code],{encoding:'utf8',windowsHide:true,timeout:10000});
  assert.equal(result.status,0,result.stdout+result.stderr);assert.match(result.stdout,/G108_STAGING_PS_PASS/);
});
