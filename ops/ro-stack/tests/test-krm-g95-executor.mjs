import fs from 'node:fs';
import path from 'node:path';
import os from 'node:os';
import vm from 'node:vm';
import assert from 'node:assert/strict';
import test from 'node:test';
import {createHash} from 'node:crypto';
import {failedClosureFixture} from './support/s16-failed-closure-fixture.mjs';
import {G95} from '../krm-web-only-admission.mjs';
import {executeG95,g95PayloadGate,g106ServiceGate,runG106ServiceChild,g106RollbackEvidence} from '../krm-web-only-executor.mjs';
import {STATE,at,hash,read,reference,writeNew,assertFiles,webOverlayReferences,verifyReference,verifyWebOverlayChain} from '../krm-executor-contract.mjs';
import {KRM_LEASE,KRM_PENDING} from '../krm-successor-contract.mjs';
import {manifestDigest} from '../web-complete-manifest.mjs';
import {G106_RECOVERY,G106_SERVICE,G106_SERVICE_RECONCILIATION,G106_ROLLBACK_CONTINUATION,G106_RECOVERY_ACTIONS,validateG106RecoveryAuthority} from '../krm-v2-authority.mjs';
function recoveryAuthority(){
  const p=G106_RECOVERY,d={release_id:p.transaction,owner_task_id:p.owner,digest:p.digest,
    sources:{web:{sha:p.ui}},executor:{sha256:p.fingerprint},cutover:{executor_exact_sha:p.tooling}};
  const x={schema_version:p.schema_version,status:'ACTIVE',allowed_actions:[...G106_RECOVERY_ACTIONS],
    producer:{sha:p.tooling,fingerprint:p.fingerprint},verifier:{sha:'a'.repeat(40),fingerprint:'B'.repeat(64)},diff_sha256:'C'.repeat(64),
    anchors:Object.fromEntries(['admission','manifest','appliedJournal','state','applyReceipt'].map(k=>[k,p[k]])),
    tuple:{transaction_id:p.transaction,owner_task_id:p.owner,lease_id:p.leaseId,fencing_generation:p.fence},
    failure_evidence:p.failureHashes.map((sha256,i)=>({path:path.resolve('isolated-failure-'+i),sha256}))};
  const a={tooling_sha:x.verifier.sha,executor_fingerprint:x.verifier.fingerprint,release_admissions:{[p.transaction]:{recovery_continuation:x}}};
  const facts={head:x.verifier.sha,remote_tooling_sha:x.verifier.sha,clean:true,repository:'https://github.com/amadiz1988-boop/terminal-arpg.git',fingerprint:x.verifier.fingerprint,g106_diff_sha256:x.diff_sha256};
  return{d,x,a,facts,verify:action=>validateG106RecoveryAuthority(d,a,facts,action)};
}
for(const action of ['rollback','postapply-precheck','close-failed'])test('G106 authority admits only exact recovery '+action,()=>{
  const f=recoveryAuthority();assert.equal(f.verify(action),f.x);assert.notEqual(f.x.producer.sha,f.x.verifier.sha);
});
for(const action of [undefined,'apply','resume','seal','finalize','web','health','post-reboot-lifecycle'])test('G106 authority refuses action '+action,()=>{
  assert.throws(()=>recoveryAuthority().verify(action),/G106_RECOVERY_ACTION/);
});
for(const [name,mutate]of [
  ['owner',f=>f.d.owner_task_id='foreign'],['producer',f=>f.x.producer.sha='f'.repeat(40)],
  ['digest',f=>f.d.digest='D'.repeat(64)],['lease',f=>f.x.tuple.lease_id='foreign'],['fence',f=>f.x.tuple.fencing_generation++],
  ['sealed hash',f=>f.x.anchors.manifest='D'.repeat(64)],['dirty tool',f=>f.facts.clean=false],
  ['unpublished verifier',f=>f.facts.remote_tooling_sha='f'.repeat(40)],['verifier fingerprint',f=>f.facts.fingerprint='D'.repeat(64)],
  ['unreviewed diff',f=>f.facts.g106_diff_sha256='D'.repeat(64)],['failure evidence',f=>f.x.failure_evidence[0].sha256='D'.repeat(64)],
  ['expanded actions',f=>f.x.allowed_actions.push('finalize')],
])test('G106 authority rejects '+name,()=>{const f=recoveryAuthority();mutate(f);assert.throws(()=>f.verify('rollback'),/G106_RECOVERY_/);});
const sha=b=>createHash('sha256').update(b).digest('hex').toUpperCase();
const put=(f,s)=>{fs.mkdirSync(path.dirname(f),{recursive:true});fs.writeFileSync(f,s);};
import {webFixture as fixture} from './krm-web-only-fixture.mjs';
test('read-only admission, one Web apply, duplicate resume, finalize and duplicate finalize',async t=>{
  const f=await fixture(t),before=hash(at(f.root,STATE)),pids=structuredClone(f.runtime.pids);
  await f.admit();assert.equal(hash(at(f.root,STATE)),before);assert.ok(!fs.existsSync(at(f.root,KRM_LEASE)));
  assert.equal((await f.apply()).result,'APPLIED');assert.equal((await f.resume()).replayed,false);f.accept();
  const r=await f.finish();assert.equal(r.result,'FINALIZED');assert.equal((await f.finish()).result,'FINALIZED');
  assert.equal(f.counters.deploy,1);assert.deepEqual(f.runtime.pids,pids);assertFiles(f.root,[...f.b.native,...f.b.config]);
  assert.ok(!fs.existsSync(at(f.root,KRM_LEASE)));assert.ok(!fs.existsSync(at(f.root,KRM_PENDING)));assert.equal(read(at(f.root,STATE)).fencing_generation,14);
});
for(const step of ['plan','lease','krm-successor.pending.json','state','journal.json','web-intent','web-receipt','applied'])test('resume after '+step+' does not replay completed Web',async t=>{
  const f=await fixture(t);await f.admit();let used=false;f.adapter.cut=s=>{if(s===step&&!used){used=true;throw Error('POWER_CUT');}};
  await assert.rejects(f.apply,/POWER_CUT/);assert.ok(used);await f.resume();assert.equal(f.counters.deploy,1);
});
for(const step of ['terminal-intent','final-final-receipt.json','final-journal.json','final-'+STATE,'final-closed.json','final-'+KRM_PENDING,'final-'+KRM_LEASE,'final-lease-released.json'])test('finalize resumes durable prefix '+step,async t=>{
  const f=await fixture(t);await f.admit();await f.apply();f.accept();let used=false;
  f.adapter.cut=s=>{if(s===step&&!used){used=true;throw Error('POWER_CUT');}};
  await assert.rejects(f.finish,/POWER_CUT/);assert.ok(used);assert.equal((await f.finish()).result,'FINALIZED');assert.equal(f.counters.deploy,1);
});
test('unknown Web attempt never replayed',async t=>{const f=await fixture(t);await f.admit();f.adapter.deploy=()=>{throw Error('INTERRUPTED');};await assert.rejects(f.apply,/INTERRUPTED/);await assert.rejects(f.resume,/AMBIGUOUS/);assert.equal(f.counters.deploy,0);});
for(const [name,change] of [
  ['wrong owner',f=>f.args.owner='foreign'],['stale fence',f=>f.write(f.root,STATE,{...f.b.state,fencing_generation:12})],
  ['foreign active lease',f=>f.write(f.root,KRM_LEASE,{status:'ACTIVE',owner_task_id:'foreign'})],
  ['changed failed closure hash',f=>fs.appendFileSync(at(f.tx,'failed-closure/receipt.json'),' ')],
  ['Native binary drift',f=>fs.appendFileSync(at(f.root,f.b.native[0].path),'drift')],
  ['Native restart',f=>f.runtime.processes.map.started_at='2026-09-30T23:00:00Z'],
  ['SQL unknown',f=>f.adapter.sql=async()=>({pass:true})],
  ['candidate byte drift',f=>fs.appendFileSync(at(f.stage,G95.added[0]),'drift')],
  ['unhealthy runtime',f=>f.runtime.pass=false]
])test(name+' fails before Web mutation',async t=>{const f=await fixture(t);await f.admit();change(f);await assert.rejects(f.apply);assert.equal(f.counters.deploy,0);});
test('direct underlying gate requires canonical executor dispatch',async t=>{const f=await fixture(t);await f.admit();assert.throws(()=>g95PayloadGate({...f.args,phase:'web'}));assert.equal(f.counters.deploy,0);});
test('missing actual Browser acceptance fails closed while retaining lease',async t=>{const f=await fixture(t);await f.admit();await f.apply();await assert.rejects(f.finish);assert.equal(read(at(f.root,KRM_LEASE)).status,'ACTIVE');});
test('governed rollback restores six ABSENT additions once and retains recovery hold',async t=>{
  const f=await fixture(t);await f.admit();await f.apply();
  for(let n=0;n<2;n++)assert.equal((await executeG95({...f.args,action:'rollback'})).result,'ROLLBACK_RESTORED');
  assert.equal(f.counters.deploy,1);assert.equal(f.counters.rollback,1);assertFiles(f.root,f.b.baseline);
  for(const p of G95.added)assert.ok(!fs.existsSync(at(f.root,p)));assert.equal(read(at(f.root,KRM_LEASE)).status,'ACTIVE');
  await assert.rejects(f.resume,/JOURNAL_STATE/);
});
test('binary Hub history is hash verified without JSON parsing',async t=>{
  const f=await fixture(t),p='.local/ro-stack/krm-transactions/HISTORY/bundle/hub-package/db/import/map_cache.dat';
  put(at(f.root,p),Buffer.from([255,0,1,254]));f.b.history.push(reference(f.root,at(f.root,p)));
  await f.admit();assert.equal(f.counters.deploy,0);
});
for(const [name,change] of [
  ['foreign lease',f=>f.write(f.root,KRM_LEASE,{status:'ACTIVE',owner_task_id:'other'})],
  ['early pending removal',f=>fs.unlinkSync(at(f.root,KRM_PENDING))],
  ['forged terminal Native identity',f=>{const p=read(at(f.newTx,'terminal.intent.json'));p.state.current_native_git_sha='forged';f.write(f.newTx,'terminal.intent.json',p);}]
])test('terminal prefix rejects '+name+' before further metadata writes',async t=>{
  const f=await fixture(t);await f.admit();await f.apply();f.accept();f.adapter.cut=s=>{if(s==='terminal-intent')throw Error('CUT');};
  await assert.rejects(f.finish,/CUT/);f.adapter.cut=()=>{};change(f);await assert.rejects(f.finish);
  assert.ok(!fs.existsSync(at(f.newTx,'final-receipt.json')));
});
async function promoted(t){const f=await fixture(t);await f.admit();await f.apply();f.accept();await f.finish();
  const o=webOverlayReferences(f.root,f.args.transactionId);
  const options={spec:{final_receipt_sha256:f.pins.productReceipt,web_overlays:[{transaction_id:o.transaction_id,final_receipt_sha256:o.final_receipt.sha256}]},
    overlays:[o],base:f.pins.productId,baseFence:12,baseRelease:f.b.release,baseFiles:f.b.baseline,
    load:r=>verifyReference(f.root,r),closureOptions:{testMode:true,pins:f.pins}};
  return {...f,o,options};}
test('successful G95 overlay carries complete S16 failed-fence proof and six additions into next baseline',async t=>{
  const f=await promoted(t),chain=verifyWebOverlayChain(f.options);
  assert.equal(chain.last.fence,14);assert.equal(chain.last.web_sha,G95.sha);assert.equal(chain.files.length,f.b.baseline.length+6);
  for(const r of f.m.files)assert.equal(chain.files.find(x=>x.path===r.path).sha256,r.sha256);
  // Offline sealed copies preserve both raw hashes and original logical paths.
  const copies=new Map();for(const ref of [f.o.final_receipt,f.o.closed,f.o.lease_released,f.o.dashboard_receipt,f.o.complete_manifest,...f.o.consumed_failed_evidence]){
    const p='sealed/'+ref.path;put(at(f.stage,p),fs.readFileSync(at(f.root,ref.path)));copies.set(ref.path,{path:p,sha256:ref.sha256,original_path:ref.path});}
  const overlay={...f.o,...Object.fromEntries(['final_receipt','closed','lease_released','dashboard_receipt','complete_manifest'].map(k=>[k,copies.get(f.o[k].path)])),
    consumed_failed_evidence:f.o.consumed_failed_evidence.map(r=>copies.get(r.path))};
  assert.equal(verifyWebOverlayChain({...f.options,overlays:[overlay],load:r=>verifyReference(f.stage,r)}).last.fence,14);
});
for(const [name,change] of [
  ['missing failed receipt',f=>f.o.consumed_failed_evidence.pop()],
  ['wrong failed receipt hash',f=>f.o.consumed_failed_evidence[0].sha256='f'.repeat(64)],
  ['wrong complete manifest hash',f=>f.o.complete_manifest.sha256='f'.repeat(64)],
  ['wrong dashboard receipt hash',f=>fs.appendFileSync(at(f.root,f.o.dashboard_receipt.path),' ')],
  ['stale predecessor fence',f=>f.options.baseFence=11]
])test('future baseline rejects '+name,async t=>{const f=await promoted(t);change(f);assert.throws(()=>verifyWebOverlayChain(f.options));});

import {KRM} from '../krm-release-identity.mjs';
import {fixture as serviceFixture} from './krm-release-data-fixture.mjs';

function reconciliationAuthority(){const f=serviceAuthority();f.x.allowed_actions.push('reconcile-dashboard');f.x.service_reconciliation=structuredClone(G106_SERVICE_RECONCILIATION);return f;}
test('G106 reconcile authority binds exact service2 pins and requires new explicit capability',()=>{
  const f=reconciliationAuthority();assert.equal(f.verify('reconcile-dashboard'),f.x);
  assert.throws(()=>serviceAuthority().verify('reconcile-dashboard'),/RECONCILIATION_AUTHORITY/);
  for(const key of Object.keys(G106_SERVICE_RECONCILIATION)){const x=reconciliationAuthority();x.x.service_reconciliation[key]='changed';assert.throws(()=>x.verify('reconcile-dashboard'),/RECONCILIATION_AUTHORITY/);}
});
async function consumedService(t){
  const f=await stoppedService(t,true),pin=structuredClone(G106_SERVICE_RECONCILIATION),token=pin.token;
  const node={...pin.generation,pid:9101,executable_path:at(f.root,'node.exe')};put(node.executable_path,'isolated node');node.executable_sha256=hash(node.executable_path);
  pin.generation=node;f.args.reconciliationPins=pin;
  f.adapter.recoverDashboard=async(gate,dir)=>{
    gate.verifier={executor_sha:pin.original_verifier.executor_sha,authority_sha:pin.original_verifier.authority_sha,g106_recovery:{verifier:{fingerprint:pin.original_verifier.fingerprint}}};
    f.write(dir,'admission.json',gate);const admissionSha=hash(at(dir,'admission.json'));
    const rec={schema_version:'g106-dashboard-service-result-v1',transaction_id:f.args.transactionId,lease_id:gate.lease_id,fencing_generation:gate.fencing_generation,admission_sha256:admissionSha,executor_claim:gate.executor_claim};
    f.write(dir,'attempt.json',rec);f.write(dir,'launch-claim.json',rec);
    f.write(dir,'failure.json',{...rec,result:'STOP_RECOVER',error:'G106_SERVICE_CALLER_SURVIVAL_UNPROVEN',failure_phase:'START',reauth_old_start_gate:{passed:true,start_attempted:true,elapsed_ms:637576}});
    f.write(dir,'child-result.json',{pid:2147483646,status:1,error:null,signal:null,admission:reference(f.root,at(dir,'admission.json'))});
    const request={token,service:at(f.root,'ops/ro-stack/dashboard-service.ps1'),script:at(f.root,'ops/ro-stack/dashboard.mjs'),state:at(f.root,'.local/ro-stack/dashboard/state.json')};
    request.arguments=['-NoProfile','-File',request.service,'-Action','start'];f.write(dir,'caller-job-'+token+'.request.json',request);pin.request_sha256=hash(at(dir,'caller-job-'+token+'.request.json'));
    const owner={pid:2147483645,started_at:node.started_at,account:node.account,in_any_job:true};
    const launcher={mechanism:'LOCAL_CIM_WIN32_PROCESS_CREATE',helper_sha256:pin.launch_helper_sha256,caller:owner,worker:{pid:30980,in_any_job:false},child:{pid:node.parent_pid,in_any_job:false}};
    const proof={schema_version:'dashboard-caller-job-v1',token,helper_sha256:pin.caller_helper_sha256,service_sha256:hash(request.service),request_sha256:pin.request_sha256,
      caller:{account:node.account},caller_job:{name:'Local\\CI824_DashboardCaller_'+token,limit_flags:8192,kill_on_job_close:true,known_member:true,closed:true,owner_terminated:true,owner},
      caller_job_member:false,caller_job_member_before:false,caller_job_member_after:false,caller_end_survival:'PASS',ownership_state:'SELF_OWNED_JOB',
      node,before:node,after_activity:node,launcher,health_uri:'http://127.0.0.1:8788/api/health'};
    f.write(dir,'caller-job-'+token+'.proof.json',proof);
    for(const name of Object.keys(pin.files))pin.files[name]=hash(at(dir,name));
    f.runtime.pass=true;f.runtime.dashboard_pid=node.pid;f.runtime.counts.dashboard=1;throw Error('SYNTHETIC_POSTSTART_FAILURE');
  };
  await assert.rejects(f.run,/SYNTHETIC_POSTSTART_FAILURE/);
  const dir=at(f.tx,pin.directory),preserved=[...Object.keys(pin.files).map(n=>at(dir,n)),at(dir,'caller-job-'+token+'.request.json'),...f.preserved.map(r=>r.file),
    ...[KRM_LEASE,KRM_PENDING,STATE].map(n=>at(f.root,n)),...f.m.files.map(r=>at(f.root,r.path))].map(file=>({file,hash:hash(file)}));
  let callbacks=0;const forbidden=()=>{callbacks++;throw Error('FORBIDDEN_LIFECYCLE')};
  for(const name of ['recoverDashboard','deploy','rollback','start','stop','drain','lifecycle'])f.adapter[name]=forbidden;
  const observation={identity:structuredClone(node),actors_ended:true,watchdog_disabled:true,producer_pids:[node.pid],listener_pids:[node.pid]};
  f.adapter.reconcileObservation=async()=>structuredClone(observation);
  const intact=()=>{assert.equal(callbacks,0);for(const r of preserved)assert.equal(hash(r.file),r.hash,r.file);assert.equal(fs.existsSync(at(dir,'result.json')),false);};
  const rewrite=(name,fn)=>{const r=read(at(dir,name));fn(r);f.write(dir,name,r);pin.files[name]=hash(at(dir,name));};
  return {...f,dir,pin,observation,intact,rewrite,callbacks:()=>callbacks,adopt:()=>executeG95({...f.args,action:'reconcile-dashboard'})};
}
test('G106 reconcile adopts same generation with zero lifecycle calls and append-only replay',async t=>{
  const f=await consumedService(t),r=await f.adopt();assert.equal(r.result,'DASHBOARD_SERVICE_RESTORED_RELEASE_INCOMPLETE');assert.equal(r.replayed,false);
  const before=hash(at(f.dir,'adoption.json'));assert.equal((await f.adopt()).replayed,true);assert.equal(hash(at(f.dir,'adoption.json')),before);f.intact();
  const saved=read(at(f.dir,'adoption.json'));assert.equal(saved.core.max_new_launches,0);assert.equal(saved.core.original_child_exit,1);assert.equal(saved.core.lease_released,false);
});
for(const step of ['g106-reconciliation-ownership','g106-reconciliation-adoption'])test('G106 reconcile resumes only verification after '+step,async t=>{
  const f=await consumedService(t);f.adapter.cut=n=>{if(n===step)throw Error('CUT')};await assert.rejects(f.adopt,/CUT/);delete f.adapter.cut;
  assert.equal((await f.adopt()).replayed,step==='g106-reconciliation-adoption');f.intact();
});
for(const [name,mutate]of [
  ['caller member',f=>f.rewrite('caller-job-'+f.pin.token+'.proof.json',p=>p.caller_job_member=true)],
  ['missing proof',f=>fs.unlinkSync(at(f.dir,'caller-job-'+f.pin.token+'.proof.json'))],
  ['request changed',f=>fs.appendFileSync(at(f.dir,'caller-job-'+f.pin.token+'.request.json'),' ')],
  ['foreign request target',f=>{const n='caller-job-'+f.pin.token+'.request.json',r=read(at(f.dir,n));r.script=at(f.root,'foreign.mjs');f.write(f.dir,n,r);f.pin.request_sha256=hash(at(f.dir,n));f.rewrite('caller-job-'+f.pin.token+'.proof.json',p=>p.request_sha256=f.pin.request_sha256)}],
  ['launcher helper',f=>f.pin.launch_helper_sha256='A'.repeat(64)],['caller helper',f=>f.pin.caller_helper_sha256='A'.repeat(64)],
  ['wrong failure phase',f=>f.rewrite('failure.json',r=>r.failure_phase='DRAIN')],
  ['foreign fence',f=>f.rewrite('attempt.json',r=>r.fencing_generation++)],
  ['claim changed',f=>f.rewrite('launch-claim.json',r=>r.executor_claim.token='other')],
  ['original verifier',f=>f.rewrite('admission.json',r=>r.verifier.executor_sha='0'.repeat(40))],
  ['child outcome',f=>f.rewrite('child-result.json',r=>r.status=0)],['drain unpassed',f=>f.rewrite('failure.json',r=>r.reauth_old_start_gate.passed=false)],
  ['old executor alive',f=>f.observation.actors_ended=false],['watchdog enabled',f=>f.observation.watchdog_disabled=false],
  ['duplicate producer',f=>f.observation.producer_pids.push(9199)],['different listener',f=>f.observation.listener_pids=[9199]],
  ['unhealthy',f=>f.runtime.pass=false],['database identity',f=>f.runtime.services.database.started_at='other'],
  ['SQL unknown',f=>f.adapter.sql=async()=>({pass:true})],['Native restarted',f=>f.runtime.processes.map.started_at='other'],
  ['config drift',f=>fs.appendFileSync(at(f.root,f.b.config[0].path),'other')],['candidate drift',f=>fs.appendFileSync(at(f.root,f.m.files[0].path),'other')],
  ['backup drift',f=>{const intent=read(at(f.tx,'web.intent.json')),row=f.m.files.find(r=>r.production_preimage==='PRESENT'&&f.profile.paths.includes(r.path));fs.appendFileSync(at(f.root,intent.run_root+'/backup/'+row.path),'other')}],
  ['competing executor',f=>f.write(f.tx,'executor.lock.json',{pid:process.pid,token:'other',transaction_id:f.args.transactionId,started_at:new Date().toISOString()})],
  ['partial adoption',f=>put(at(f.dir,'adoption.json'),'{')],['conflicting result',f=>f.write(f.dir,'result.json',{})],
  ...['pid','started_at','account','parent_pid','executable_path','executable_sha256','in_any_job'].map(k=>['current '+k,f=>f.observation.identity[k]=null]),
])test('G106 reconcile rejects '+name+' without lifecycle callbacks',async t=>{
  const f=await consumedService(t);mutate(f);await assert.rejects(f.adopt);assert.equal(f.callbacks(),0);
  if(name!=='partial adoption')assert.equal(fs.existsSync(at(f.dir,'adoption.json')),false);
});
for(const state of ['generation','lease','native','database','candidate','lock token'])test('G106 reconcile final boundary rejects changed '+state,async t=>{
  const f=await consumedService(t);f.adapter.cut=n=>{if(n==='g106-reconciliation-ownership'){
    if(state==='generation')f.observation.identity.started_at='other';
    if(state==='lock token')f.write(f.tx,'executor.lock.json',{...read(at(f.tx,'executor.lock.json')),token:'replaced'});
    if(state==='lease')f.write(f.root,KRM_LEASE,{...read(at(f.root,KRM_LEASE)),fencing_generation:99});
    if(state==='native')f.runtime.processes.map.started_at='other';
    if(state==='database')f.runtime.services.database.started_at='other';
    if(state==='candidate')fs.appendFileSync(at(f.root,f.m.files[0].path),'other');
  }};await assert.rejects(f.adopt);assert.equal(f.callbacks(),0);assert.equal(fs.existsSync(at(f.dir,'adoption.json')),false);
});
test('G106 reconcile replay requires unchanged receipt and same current generation',async t=>{
  const f=await consumedService(t);await f.adopt();const original=fs.readFileSync(at(f.dir,'adoption.json'));
  const receipt=JSON.parse(original);receipt.core.original_child_exit=0;f.write(f.dir,'adoption.json',receipt);await assert.rejects(f.adopt,/RECEIPT_CHANGED/);
  fs.writeFileSync(at(f.dir,'adoption.json'),original);f.observation.identity.started_at='reusedPID';await assert.rejects(f.adopt,/CURRENT_DASHBOARD_IDENTITY/);f.intact();
});

function serviceAuthority(){const f=recoveryAuthority();f.x.allowed_actions.push('recover-dashboard');f.x.service_continuation=structuredClone(G106_SERVICE);return f;}
test('G106 service authority binds exact incident and only one new action',()=>{
  const f=serviceAuthority();assert.equal(f.verify('recover-dashboard'),f.x);
  assert.throws(()=>recoveryAuthority().verify('recover-dashboard'),/G106_SERVICE_AUTHORITY/);
  for(const key of Object.keys(G106_SERVICE)){const x=serviceAuthority();x.x.service_continuation[key]='changed';assert.throws(()=>x.verify('recover-dashboard'),/G106_SERVICE_AUTHORITY/);}
  assert.throws(()=>f.verify('recover-everything'),/G106_RECOVERY_ACTION/);
});
async function stoppedService(t,withCaller=false){
  const f=await serviceFixture(t,async(t,p)=>{if(withCaller)p.fixtureRetainedPaths=['ops/ro-stack/dashboard-service.ps1'];const b=await fixture(t,p);
    Object.assign(b.m,{asset_release:KRM.assets.release_tag,asset_package_sha256:KRM.assets.package_sha256,asset_manifest_sha256:KRM.assets.manifest_sha256});
    b.b.asset_identity=Object.fromEntries(['asset_release','asset_package_sha256','asset_manifest_sha256'].map(k=>[k,b.m[k]]));return b;});await f.admit();await f.apply();
  const tx=at(f.root,'.local/ro-stack/krm-transactions/'+f.args.transactionId),j=read(at(tx,'journal.json')),a=read(at(tx,'admission.json'));
  const intent=read(at(tx,'web.intent.json'));
  f.args.recoveryPins={transaction:f.args.transactionId,owner:f.args.owner,leaseId:j.lease.lease_id,fence:j.lease.fencing_generation,
    tooling:a.source.tooling.sha,ui:a.source.source.sha,admission:hash(at(tx,'admission.json')),manifest:hash(at(tx,'manifest.json')),
    appliedJournal:hash(at(tx,'journal.json')),state:hash(at(f.root,STATE)),applyReceipt:j.stages.web.sha256,
    digest:f.m.release_data.digest,fingerprint:f.m.release_data.executor.sha256};
  const attempt=f.write(tx,'rollback.attempt.json',{transaction_id:f.args.transactionId,executor_pid:2147483647,executor_token:'old',started_at:'2026-10-08T00:00:00Z'});
  const dispatch=f.write(tx,'rollback.dispatch.json',{transaction_id:f.args.transactionId,attempt:reference(f.root,attempt)});
  const failure=f.write(f.root,intent.run_root+'/failure.json',{failure_phase:'ROLLBACK_DASHBOARD_STOP',error:'REAUTH_NODE_IDENTITY_UNKNOWN',
    reauth_old_start_gate:{passed:false,start_attempted:false,expiry_utc:'2000-01-01T00:00:00Z'},dashboard_pid_after:0,rollback_performed:false,
    files_mutated:[],files_changed:[],files_restored:[]});
  f.args.servicePins={...G106_SERVICE,previous:null,failure:reference(f.root,failure).path,failureSha256:hash(failure),attemptSha256:hash(attempt),dispatchSha256:hash(dispatch)};
  f.runtime.dashboard_pid=0;f.runtime.counts.dashboard=0;f.runtime.pass=false;f.runtime.counts.database=1;f.runtime.services={database:{pid:f.runtime.database_pid,started_at:'2026-10-08T00:00:00Z'}};
  const preserved=['journal.json','rollback.attempt.json','rollback.dispatch.json'].map(n=>({file:at(tx,n),hash:hash(at(tx,n))}));
  let launches=0;
  f.adapter.recoverDashboard=async(gate,dir,admissionSha)=>{
    f.adapter.beforeServiceGate?.(gate,dir);
    const admitted=g106ServiceGate({...f.args,admissionSha256:admissionSha});assert.deepEqual(admitted,gate);
    const record={schema_version:'g106-dashboard-service-result-v1',transaction_id:f.args.transactionId,lease_id:j.lease.lease_id,
      fencing_generation:j.lease.fencing_generation,admission_sha256:admissionSha,executor_claim:gate.executor_claim};
    f.write(dir,'attempt.json',record);f.adapter.cut?.('service-attempt');f.write(dir,'launch-claim.json',record);f.adapter.cut?.('service-launch');
    launches++;f.runtime.pass=true;f.runtime.dashboard_pid=9101;f.runtime.counts.dashboard=1;
    const result={...record,result:'DASHBOARD_SERVICE_RESTORED_RELEASE_INCOMPLETE',watchdog_disposition:'DISABLED_BY_PC_DECISION',
      generation:{pid:9101},reauth_old_start_gate:{passed:true,start_attempted:true,elapsed_ms:600000},
      caller_job_proof:{caller_job_member:false,caller_end_survival:'PASS'}};
    // Synthetic external observation only; the actual clock is covered in PS5.1.
    f.adapter.modifyServiceResult?.(result);f.write(dir,'result.json',result);f.adapter.cut?.('service-result');
  };
  return {...f,tx,preserved,launches:()=>launches,run:()=>executeG95({...f.args,action:'recover-dashboard'})};
}
test('G106 service restores once and preserves original attempt journal lease and files',async t=>{
  const f=await stoppedService(t),before=f.m.files.map(r=>hash(at(f.root,r.path))),lease=hash(at(f.root,KRM_LEASE));
  const result=await f.run();assert.equal(result.result,'DASHBOARD_SERVICE_RESTORED_RELEASE_INCOMPLETE');assert.equal(result.journal_revision,2);
  assert.equal((await f.run()).replayed,true);assert.equal(f.launches(),1);assert.equal(hash(at(f.root,KRM_LEASE)),lease);
  for(const x of f.preserved)assert.equal(hash(x.file),x.hash);
  assert.deepEqual(f.m.files.map(r=>hash(at(f.root,r.path))),before);
  assert.equal(fs.existsSync(at(f.tx,'rollback-receipt.json')),false);
});
for(const point of ['g106-service-admission','service-attempt','service-launch','service-result'])test('G106 service interrupted '+point+' never re-launches',async t=>{
  const f=await stoppedService(t);f.adapter.cut=n=>{if(n===point)throw Error('CUT')};await assert.rejects(f.run,/CUT/);delete f.adapter.cut;
  const before=f.launches();if(point==='service-result')assert.equal((await f.run()).replayed,true);else await assert.rejects(f.run,/G106_SERVICE_ATTEMPT_USED/);
  assert.equal(f.launches(),before);for(const x of f.preserved)assert.equal(hash(x.file),x.hash);
});
for(const [name,change]of [
 ['candidate',f=>fs.appendFileSync(at(f.root,f.m.files[0].path),'changed')],
 ['incident',f=>fs.appendFileSync(at(f.root,f.args.servicePins.failure),' ')],
 ['original attempt',f=>fs.appendFileSync(at(f.tx,'rollback.attempt.json'),' ')],
 ['dispatch',f=>fs.appendFileSync(at(f.tx,'rollback.dispatch.json'),' ')],
 ['journal',f=>{const j=read(at(f.tx,'journal.json'));j.revision++;f.write(f.tx,'journal.json',j)}],
 ['lease',f=>{const j=read(at(f.root,KRM_LEASE));j.fencing_generation++;f.write(f.root,KRM_LEASE,j)}],
 ['native generation',f=>f.runtime.processes.map.started_at='2026-10-08T00:00:00Z'],
 ['native port owner',f=>f.runtime.native_port_owners.map=[77]],
 ['database missing identity',f=>f.runtime.services.database=null],
 ['SQL state',f=>f.adapter.sql=async()=>({pass:true})],
 ['dashboard already up',f=>{f.runtime.dashboard_pid=222;f.runtime.counts.dashboard=1}],
 ['backup',f=>{const intent=read(at(f.tx,'web.intent.json')),row=f.m.files.find(r=>f.profile.paths.includes(r.path)&&r.production_preimage==='PRESENT');fs.appendFileSync(at(f.root,intent.run_root+'/backup/'+row.path),'changed')}]
])test('G106 service rejects '+name+' before start',async t=>{const f=await stoppedService(t);change(f);await assert.rejects(f.run);assert.equal(f.launches(),0);});
for(const [name,change]of [
 ['drain incomplete',r=>r.reauth_old_start_gate.elapsed_ms=599999],['drain not passed',r=>r.reauth_old_start_gate.passed=false],
 ['caller job',r=>r.caller_job_proof.caller_job_member=true],['survival',r=>r.caller_job_proof.caller_end_survival='UNKNOWN'],
 ['wrong receipt',r=>r.admission_sha256='F'.repeat(64)],['wrong fence',r=>r.fencing_generation++],['wrong generation',r=>r.generation.pid++],
])test('G106 service invalid '+name+' cannot produce reconciled success',async t=>{
  const f=await stoppedService(t);f.adapter.modifyServiceResult=change;await assert.rejects(f.run);
  assert.equal(fs.existsSync(at(f.tx,G106_SERVICE.directory+'/reconciled.json')),false);for(const x of f.preserved)assert.equal(hash(x.file),x.hash);
});

test('G106 service child independently rejects changed admission before launch',async t=>{
  const f=await stoppedService(t);f.adapter.beforeServiceGate=(gate,dir)=>{gate.protected_files=[];f.write(dir,'admission.json',gate)};
  await assert.rejects(f.run,/G95_INPUT_HASH_CHANGED/);assert.equal(f.launches(),0);
});

test('G106 service real Node parent to PS5.1 file entry independently validates admitted context and records pre-attempt stop',async t=>{
  const f=await stoppedService(t);f.write(f.root,'ops/ro-stack/dashboard-service.ps1','# isolated, never executed');
  f.adapter.recoverDashboard=(gate,dir)=>runG106ServiceChild(f.args,dir);
  await assert.rejects(f.run,/G106_SERVICE_EXECUTION_STOP_RECOVER/);
  const dir=at(f.tx,G106_SERVICE.directory),child=read(at(dir,'child-result.json')),failure=read(at(dir,'failure.json'));
  console.log('G106_REAL_ENTRY '+JSON.stringify({childPid:child.pid,status:child.status,phase:failure.failure_phase,error:failure.error,stack:failure.stack}));
  assert.equal(child.status,1);assert.equal(child.error,null);assert.match(child.stdout,/G106_SERVICE_ISOLATED_ENTRY_STOP/);
  assert.equal(failure.failure_phase,'FILES');assert.equal(failure.executor_claim.pid,process.pid);
  assert.equal(failure.error,'G106_SERVICE_ISOLATED_ENTRY_STOP');assert.ok(failure.stack);
  assert.equal(fs.existsSync(at(dir,'attempt.json')),false);assert.equal(fs.existsSync(at(dir,'launch-claim.json')),false);
  await assert.rejects(f.run,/G106_SERVICE_ATTEMPT_USED/);assert.equal(f.launches(),0);
});
for(const state of ['changed lock','changed payload','foreign parent'])test('G106 real entry persists '+state+' rejection before attempt',async t=>{
  const f=await stoppedService(t);f.write(f.root,'ops/ro-stack/dashboard-service.ps1','# isolated, never executed');
  f.adapter.recoverDashboard=(gate,dir)=>{
    if(state==='changed payload')fs.appendFileSync(at(f.root,f.m.files[0].path),'changed');
    else {
      const file=at(f.tx,'executor.lock.json'),lock=read(file);
      if(state==='changed lock')lock.token='changed';
      else lock.pid=process.ppid;
      f.write(f.tx,'executor.lock.json',lock);
      if(state==='foreign parent'){
        gate.executor_claim=lock;gate.control_files[gate.control_files.length-1]=reference(f.root,file);f.write(dir,'admission.json',gate);
      }
    }
    runG106ServiceChild(f.args,dir);
  };
  await assert.rejects(f.run,/G106_SERVICE_EXECUTION_STOP_RECOVER/);
  const dir=at(f.tx,G106_SERVICE.directory),child=read(at(dir,'child-result.json')),failure=read(at(dir,'failure.json'));
  assert.equal(child.status,1);assert.ok(failure.stack);assert.match(child.stdout,/STOP_RECOVER/);
  assert.match(failure.error,state==='foreign parent'?/G106_SERVICE_PARENT_CHANGED/:/G106_SERVICE_ADMISSION_FAILED/);
  assert.equal(fs.existsSync(at(dir,'attempt.json')),false);assert.equal(fs.existsSync(at(dir,'launch-claim.json')),false);
});

async function admissionOnlyService(t){
  const f=await stoppedService(t),pin=f.args.servicePins;pin.directory=G106_SERVICE.previous.directory;
  f.adapter.cut=n=>{if(n==='g106-service-admission')throw Error('CUT')};await assert.rejects(f.run,/CUT/);delete f.adapter.cut;
  const file=at(f.tx,pin.directory+'/admission.json'),old=read(file);old.executor_claim.pid=2147483646;
  f.write(path.dirname(file),'admission.json',old);
  pin.previous={directory:pin.directory,admissionSha256:hash(file),executorPid:old.executor_claim.pid,executorToken:old.executor_claim.token};
  pin.directory=G106_SERVICE.directory;return {...f,oldFile:file,oldHash:hash(file)};
}
test('G106 admission-only continuation preserves old bytes and launches at most once across runs',async t=>{
  const f=await admissionOnlyService(t);assert.equal((await f.run()).result,'DASHBOARD_SERVICE_RESTORED_RELEASE_INCOMPLETE');
  assert.equal((await f.run()).replayed,true);assert.equal(f.launches(),1);assert.equal(hash(f.oldFile),f.oldHash);
  assert.deepEqual(fs.readdirSync(path.dirname(f.oldFile)),['admission.json']);
});
for(const state of ['attempt.json','launch-claim.json','result.json','failure.json','changed admission','alive parent'])
test('G106 continuation refuses predecessor '+state,async t=>{
  const f=await admissionOnlyService(t);
  if(state==='changed admission')fs.appendFileSync(f.oldFile,' ');
  else if(state==='alive parent'){
    const old=read(f.oldFile);old.executor_claim.pid=process.pid;f.write(path.dirname(f.oldFile),'admission.json',old);
    Object.assign(f.args.servicePins.previous,{executorPid:process.pid,admissionSha256:hash(f.oldFile)});
  }else f.write(path.dirname(f.oldFile),state,{});
  await assert.rejects(f.run);assert.equal(f.launches(),0);
  assert.equal(fs.existsSync(at(f.tx,G106_SERVICE.directory)),false);
});

function rollbackAuthority(){const f=reconciliationAuthority();f.x.allowed_actions.push('resume-rollback');f.x.interrupted_rollback=structuredClone(G106_ROLLBACK_CONTINUATION);return f;}
test('G106 interrupted rollback explicit authority and immutable incident pins',()=>{
  assert.ok(rollbackAuthority().verify('resume-rollback'));assert.throws(()=>reconciliationAuthority().verify('resume-rollback'),/ROLLBACK_AUTHORITY/);
  const f=rollbackAuthority();f.x.interrupted_rollback.adoptionSha256='A'.repeat(64);assert.throws(()=>f.verify('resume-rollback'),/ROLLBACK_AUTHORITY/);
});
async function rollbackService(t){
  const f=await consumedService(t);await f.adopt();f.args.rollbackPins={...G106_ROLLBACK_CONTINUATION,ancillaryFiles:{},streamFiles:[],adoptionSha256:hash(at(f.dir,'adoption.json')),ownershipSha256:hash(at(f.dir,'ownership.json'))};
  let calls=0;f.adapter.deploy=async(intent,rollback,action)=>{
    assert.equal(rollback,true);assert.equal(action,'resume-rollback');calls++;
    const gate=g95PayloadGate({...f.args,phase:action});f.adapter.cut?.('g106-rollback-dispatch');
    assert.throws(()=>g95PayloadGate({...f.args,phase:action}),/ALREADY_DISPATCHED/);
    for(const r of f.m.files.filter(r=>f.profile.paths.includes(r.path))){if(r.production_preimage==='ABSENT')fs.unlinkSync(at(f.root,r.path));else put(at(f.root,r.path),fs.readFileSync(at(f.root,intent.run_root+'/backup/'+r.path)));}
    const r={mode:'ROLLBACK',result:'PREIMAGE_RESTORED',final_state:'ORIGINAL_PREIMAGE',rollback_performed:true,manifest_sha256:hash(at(f.tx,'manifest.json')),candidate_commit:f.profile.sha,health_after:true,native_pids_before:Object.values(f.runtime.pids),native_pids_after:Object.values(f.runtime.pids),files_changed:f.profile.paths,rollback_continuation:{attempt:gate.rollback_continuation.attempt}};
    f.adapter.receiptMutation?.(r);f.write(f.root,intent.run_root+'/rollback-receipt.json',r);
  };
  return {...f,continueRollback:()=>executeG95({...f.args,action:'resume-rollback'}),rollbackCalls:()=>calls,claimDir:at(f.tx,f.args.rollbackPins.directory)};
}
test('G106 interrupted rollback restores once, preserves original claims and verifies receipt before revision3',async t=>{
  const f=await rollbackService(t),old=f.preserved.filter(r=>!r.file.endsWith('journal.json')),lease=hash(at(f.root,KRM_LEASE));
  await assert.rejects(()=>executeG95({...f.args,action:'rollback'}),/AMBIGUOUS/);
  assert.equal((await f.continueRollback()).result,'ROLLBACK_RESTORED');assert.equal((await f.continueRollback()).result,'ROLLBACK_RESTORED');
  assert.equal(f.rollbackCalls(),1);for(const r of old)assert.equal(hash(r.file),r.hash);assert.equal(hash(at(f.root,KRM_LEASE)),lease);
  assert.equal(read(at(f.tx,'journal.json')).revision,3);assertFiles(f.root,f.b.baseline);
});
for(const point of ['g106-rollback-attempt','g106-rollback-dispatch','g106-rollback-receipt'])test('G106 interrupted rollback durable cut '+point,async t=>{
  const f=await rollbackService(t);f.adapter.cut=n=>{if(n===point)throw Error('CUT')};await assert.rejects(f.continueRollback,/CUT/);delete f.adapter.cut;
  if(point==='g106-rollback-receipt'){assert.equal((await f.continueRollback()).result,'ROLLBACK_RESTORED');assert.equal(f.rollbackCalls(),1);}
  else{await assert.rejects(f.continueRollback,/AMBIGUOUS/);assert.equal(read(at(f.tx,'journal.json')).revision,2);assert.equal(f.rollbackCalls(),point==='g106-rollback-attempt'?0:1);}
});
for(const [name,mutate]of [
 ['adoption hash',f=>fs.appendFileSync(at(f.dir,'adoption.json'),' ')],['ownership hash',f=>fs.appendFileSync(at(f.dir,'ownership.json'),' ')],
 ['adoption tuple',f=>{const r=read(at(f.dir,'adoption.json'));r.core.fencing_generation++;f.write(f.dir,'adoption.json',r);f.args.rollbackPins.adoptionSha256=hash(at(f.dir,'adoption.json'));}],
 ['foreign directory',f=>fs.mkdirSync(at(f.tx,'recovery/foreign'))],['unknown service record',f=>f.write(f.dir,'foreign.json',{})],
 ['old attempt',f=>fs.appendFileSync(at(f.tx,'rollback.attempt.json'),' ')],['old dispatch',f=>fs.appendFileSync(at(f.tx,'rollback.dispatch.json'),' ')],
 ['candidate',f=>fs.appendFileSync(at(f.root,f.m.files[0].path),'x')],['backup',f=>{const i=read(at(f.tx,'web.intent.json')),r=f.m.files.find(r=>f.profile.paths.includes(r.path));fs.appendFileSync(at(f.root,i.run_root+'/backup/'+r.path),'x');}],
 ['generation',f=>f.observation.identity.started_at='other'],['watchdog',f=>f.observation.watchdog_disabled=false],['native',f=>f.runtime.processes.map.started_at='other'],
 ['lease',f=>f.write(f.root,KRM_LEASE,{...read(at(f.root,KRM_LEASE)),fencing_generation:99})]
])test('G106 interrupted rollback rejects '+name+' before dispatch',async t=>{const f=await rollbackService(t);mutate(f);await assert.rejects(f.continueRollback);assert.equal(f.rollbackCalls(),0);assert.equal(read(at(f.tx,'journal.json')).revision,2);});
for(const field of ['result','health_after','rollback_performed','rollback_continuation'])test('G106 interrupted rollback invalid receipt '+field+' keeps revision2',async t=>{
 const f=await rollbackService(t);f.adapter.receiptMutation=r=>r[field]=null;await assert.rejects(f.continueRollback);assert.equal(read(at(f.tx,'journal.json')).revision,2);
});

test('G106 interrupted rollback actual canonical CLI routes explicit action into real isolated executor',async t=>{
 const f=await rollbackService(t),source=fs.readFileSync(new URL('../krm-release-executor.mjs',import.meta.url),'utf8');
 const body=source.slice(source.indexOf('async function main(validationProfile)'),source.indexOf('if(process.argv[1] && path.resolve(process.argv[1])==='))
  .replace("await import('./krm-web-only-executor.mjs')",'transport');
 const box={process:{argv:['node','executor','--action','v2-resume-rollback','--production-root',f.root,'--transaction',f.args.transactionId,'--owner',f.args.owner,'--release','isolated','--release-sha256','fixture','--execute','true']},path,
  check:(ok,code)=>assert.ok(ok,code),loadRelease:()=>f.m.release_data,
  canonicalLiveAuthority:(_d,o)=>{assert.equal(o.recoveryAction,'resume-rollback');return {g106_recovery:true};},
  transport:{executeG95:a=>{assert.equal(a.testMode,false);assert.equal(a.action,'resume-rollback');assert.equal(a.execute,true);return executeG95({...f.args,action:a.action});}}};
 vm.createContext(box);assert.equal((await vm.runInContext(body+';main({phaseSync:(_name,fn)=>fn()})',box)).result,'ROLLBACK_RESTORED');
});

// G114 f30 uses the existing service/reconciliation/rollback state machine.
import {G114_RECOVERY,G114_SERVICE,G114_RECOVERY_ACTIONS,validateG114RecoveryAuthority} from '../krm-v2-authority.mjs';
function g114Authority(){
 const p=G114_RECOVERY,d={release_id:p.transaction,owner_task_id:p.owner,digest:p.digest,sources:{web:{sha:p.ui}},executor:{sha256:p.fingerprint},cutover:{executor_exact_sha:p.tooling}};
 const x={schema_version:p.schema_version,status:'ACTIVE',allowed_actions:[...G114_RECOVERY_ACTIONS],producer:{sha:p.tooling,fingerprint:p.fingerprint},verifier:{sha:'a'.repeat(40),fingerprint:'B'.repeat(64)},diff_sha256:'C'.repeat(64),
 anchors:Object.fromEntries(['admission','manifest','appliedJournal','state','applyReceipt'].map(k=>[k,p[k]])),tuple:{transaction_id:p.transaction,owner_task_id:p.owner,lease_id:p.leaseId,fencing_generation:p.fence},
 failure_evidence:[{path:path.resolve('isolated-failure'),sha256:p.failureHashes[0]}],service_continuation:structuredClone(G114_SERVICE),interrupted_rollback:{directory:'recovery/g114-interrupted-rollback-1'}};
 const a={tooling_sha:x.verifier.sha,executor_fingerprint:x.verifier.fingerprint,release_admissions:{[p.transaction]:{recovery_continuation:x}}};
 const facts={head:x.verifier.sha,remote_tooling_sha:x.verifier.sha,clean:true,repository:'https://github.com/amadiz1988-boop/terminal-arpg.git',fingerprint:x.verifier.fingerprint,g114_diff_sha256:x.diff_sha256};
 return {d,x,a,facts,verify:action=>validateG114RecoveryAuthority(d,a,facts,action)};
}
test('G114 exact recovery authority preserves producer and only three operations',()=>{
 const f=g114Authority();for(const a of G114_RECOVERY_ACTIONS)assert.equal(f.verify(a),f.x);
 for(const a of ['rollback','apply','finalize','close-failed','seal','health'])assert.throws(()=>f.verify(a),/G114_RECOVERY_ACTION/);
});
for(const [name,mutate]of [
 ['owner',f=>f.d.owner_task_id='other'],['old G106 tuple',f=>f.x.tuple.transaction_id=G106_RECOVERY.transaction],
 ['lease',f=>f.x.tuple.lease_id='bad'],['fence',f=>f.x.tuple.fencing_generation++],['manifest',f=>f.x.anchors.manifest='0'.repeat(64)],
 ['producer',f=>f.d.cutover.executor_exact_sha='0'.repeat(40)],['dirty',f=>f.facts.clean=false],['remote',f=>f.facts.remote_tooling_sha='0'.repeat(40)],
 ['fingerprint',f=>f.facts.fingerprint='0'.repeat(64)],['diff',f=>f.facts.g114_diff_sha256='0'.repeat(64)],
 ['failure',f=>f.x.failure_evidence[0].sha256='0'.repeat(64)],['old service',f=>f.x.service_continuation=G106_SERVICE],
 ['drain',f=>f.x.service_continuation.minDrainMs=0],['repeat',f=>f.x.service_continuation.maxAttempts=2],['action',f=>f.x.allowed_actions.push('finalize')]
])test('G114 recovery authority rejects '+name,()=>{const f=g114Authority();mutate(f);assert.throws(()=>f.verify('recover-dashboard'),/G114_RECOVERY_/);});
async function restoredG114(t){
 const f=await stoppedService(t,true),s=f.args.servicePins;
 Object.assign(s,{profile:'G114_F30_V1',caller_helper_sha256:G114_SERVICE.caller_helper_sha256,launch_helper_sha256:G114_SERVICE.launch_helper_sha256});
 const dir=at(f.tx,s.directory),node={...G106_SERVICE_RECONCILIATION.generation,pid:9101,executable_path:at(f.root,'node.exe')};put(node.executable_path,'isolated node');node.executable_sha256=hash(node.executable_path);
 f.adapter.modifyServiceResult=result=>{
  const token='1234567890abcdef1234567890abcdef',owner={pid:2147483645,started_at:node.started_at,account:node.account,in_any_job:true};
  const launcher={mechanism:'LOCAL_CIM_WIN32_PROCESS_CREATE',helper_sha256:s.launch_helper_sha256,caller:owner,worker:{pid:30980,in_any_job:false},child:{pid:node.parent_pid,in_any_job:false}};
  const proof={schema_version:'dashboard-caller-job-v1',token,helper_sha256:s.caller_helper_sha256,service_sha256:hash(at(f.root,'ops/ro-stack/dashboard-service.ps1')),request_sha256:'A'.repeat(64),
   caller:{account:node.account},caller_job:{name:'Local\\CI824_DashboardCaller_'+token,limit_flags:8192,kill_on_job_close:true,known_member:true,closed:true,owner_terminated:true,owner},
   caller_job_member:false,caller_job_member_before:false,caller_job_member_after:false,caller_end_survival:'PASS',ownership_state:'SELF_OWNED_JOB',node,before:node,after_activity:node,launcher,health_uri:'http://127.0.0.1:8788/api/health'};
  result.generation=node;result.caller_job_proof=proof;
  f.write(dir,'child-result.json',{pid:2147483646,status:0,error:null,signal:null,admission:reference(f.root,at(dir,'admission.json'))});
 };
 await f.run();
 const observation={identity:structuredClone(node),actors_ended:true,watchdog_disabled:true,producer_pids:[node.pid],listener_pids:[node.pid]};
 f.adapter.reconcileObservation=async()=>structuredClone(observation);
 const adopt=()=>executeG95({...f.args,action:'reconcile-dashboard'});
 let calls=0;f.adapter.deploy=async(intent,rollback,action)=>{
  assert.equal(action,'resume-rollback');assert.equal(rollback,true);calls++;
  const gate=g95PayloadGate({...f.args,phase:action});assert.throws(()=>g95PayloadGate({...f.args,phase:action}),/ALREADY_DISPATCHED/);
  for(const r of f.m.files.filter(r=>f.profile.paths.includes(r.path))){if(r.production_preimage==='ABSENT')fs.unlinkSync(at(f.root,r.path));else put(at(f.root,r.path),fs.readFileSync(at(f.root,intent.run_root+'/backup/'+r.path)));}
  f.write(f.root,intent.run_root+'/rollback-receipt.json',{mode:'ROLLBACK',result:'PREIMAGE_RESTORED',final_state:'ORIGINAL_PREIMAGE',rollback_performed:true,manifest_sha256:hash(at(f.tx,'manifest.json')),candidate_commit:f.profile.sha,health_after:true,
   native_pids_before:Object.values(f.runtime.pids),native_pids_after:Object.values(f.runtime.pids),files_changed:f.profile.paths,rollback_continuation:{attempt:gate.rollback_continuation.attempt}});
 };
 return {...f,dir,observation,adopt,continueRollback:()=>executeG95({...f.args,action:'resume-rollback'}),rollbackCalls:()=>calls};
}
test('G114 successful service reconciliation exact rollback and duplicate receipt preserve original claims',async t=>{
 const f=await restoredG114(t),lease=hash(at(f.root,KRM_LEASE)),old=f.preserved.filter(r=>!r.file.endsWith('journal.json'));
 assert.equal((await f.adopt()).replayed,false);assert.equal((await f.adopt()).replayed,true);
 assert.equal((await f.continueRollback()).result,'ROLLBACK_RESTORED');assert.equal((await f.continueRollback()).result,'ROLLBACK_RESTORED');
 assert.equal(f.rollbackCalls(),1);assert.equal(f.launches(),1);assert.equal(hash(at(f.root,KRM_LEASE)),lease);assertFiles(f.root,f.b.baseline);
 for(const r of old)assert.equal(hash(r.file),r.hash);assert.equal(read(at(f.tx,'journal.json')).revision,3);
});
for(const [name,change]of [
 ['unclosed actors',f=>f.observation.actors_ended=false],['extra producer',f=>f.observation.producer_pids.push(888)],
 ['generation',f=>f.observation.identity.started_at='bad'],['watchdog',f=>f.observation.watchdog_disabled=false],
 ['short drain',f=>{const r=read(at(f.dir,'result.json'));r.reauth_old_start_gate.elapsed_ms=1;f.write(f.dir,'result.json',r);}],
 ['child failed',f=>{const r=read(at(f.dir,'child-result.json'));r.status=1;f.write(f.dir,'child-result.json',r);}],
 ['changed lease',f=>f.write(f.root,KRM_LEASE,{status:'foreign'})]
])test('G114 restored service rejects '+name,async t=>{const f=await restoredG114(t);change(f);await assert.rejects(f.adopt);assert.equal(f.rollbackCalls(),0);});
