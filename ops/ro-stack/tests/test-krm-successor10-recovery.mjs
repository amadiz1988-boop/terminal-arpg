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
});
