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
