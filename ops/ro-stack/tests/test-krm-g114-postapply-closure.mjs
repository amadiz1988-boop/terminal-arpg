// Target: ops/ro-stack/tests/test-krm-g114-postapply-closure.mjs
// Isolated closure tests start at the existing legal ROLLBACK_RESTORED fixture.
import test from 'node:test';import assert from 'node:assert/strict';import fs from 'node:fs';
import {recoveryFixture} from './test-krm-g95-postapply-closure.mjs';
import {at,hash,read,reference,STATE} from '../krm-executor-contract.mjs';
import {KRM_LEASE,KRM_PENDING} from '../krm-successor-contract.mjs';
import {precheckPostapplyClosure,postapplyPins} from '../krm-g95-postapply-closure.mjs';
import {verifyFailedClosureTerminal,failedClosurePacket,verifyFailedClosurePacket} from '../krm-g95-failed-closure.mjs';
import {G114_RECOVERY,G114_CLOSURE,G114_CLOSURE_ACTIONS,G114_RECOVERY_ACTIONS,G114_SERVICE,REPOSITORY,validateG114RecoveryAuthority} from '../krm-v2-authority.mjs';

async function fixture(t){
  const f=await recoveryFixture(t),p=f.pins;
  p.schema_version='g114-f30-recovery-v1';p.closure_status='ACTIVE';p.closure_schema_version='g114-f30-failed-close-v1';
  p.serviceVerifier={sha:'a'.repeat(40),authority:'b'.repeat(40)};
  const dir='recovery/g114-dashboard-service-1/';
  const gate={schema_version:'g106-dashboard-service-admission-v1',transaction_id:p.transaction,owner_task_id:p.owner,
    lease_id:p.leaseId,fencing_generation:p.fence,min_drain_ms:600000,max_attempts:1,
    verifier:{executor_sha:p.serviceVerifier.sha,authority_sha:p.serviceVerifier.authority,g114_recovery:{producer:{sha:p.tooling}}}};
  f.write(f.tx,dir+'admission.json',gate);p.serviceAdmission=reference(f.root,at(f.tx,dir+'admission.json'));
  const attempt=f.write(f.tx,'recovery/g114-interrupted-rollback-1/attempt.json',{transaction_id:p.transaction,lease_id:p.leaseId});
  const attemptRef=reference(f.root,attempt),dispatch=f.write(f.tx,'recovery/g114-interrupted-rollback-1/dispatch.json',{transaction_id:p.transaction,attempt:attemptRef});
  p.recoveryHistory=[p.serviceAdmission,attemptRef,reference(f.root,dispatch)];
  const j=read(at(f.tx,'journal.json')),rb=read(at(f.root,j.rollback.path));
  rb.rollback_continuation={attempt:attemptRef};f.write(f.root,j.rollback.path,rb);j.rollback=reference(f.root,at(f.root,j.rollback.path));f.write(f.tx,'journal.json',j);p.rollbackReceipt=j.rollback.sha256;
  const proof=await precheckPostapplyClosure(f.closeArgs);f.write(f.stage,'g114-post-proof.json',proof);
  f.closeArgs.proofFile=at(f.stage,'g114-post-proof.json');f.closeArgs.proofSha256=hash(f.closeArgs.proofFile);return f;
}
test('G114 closure canonical pin dispatch and exact action set',()=>{
  assert.equal(postapplyPins(G114_RECOVERY.transaction),G114_CLOSURE);
  assert.deepEqual(G114_CLOSURE_ACTIONS,['postapply-precheck','close-failed']);
  assert.equal(G114_CLOSURE.productFence+1,G114_CLOSURE.fence);
});
function authorityFixture(){
 const p=G114_RECOVERY,sha='a'.repeat(40),fp='B'.repeat(64),diff='C'.repeat(64);
 const d={release_id:p.transaction,owner_task_id:p.owner,digest:p.digest,sources:{web:{sha:p.ui}},cutover:{executor_exact_sha:p.tooling},executor:{sha256:p.fingerprint}};
 const x={schema_version:p.schema_version,status:'ACTIVE',allowed_actions:[...G114_RECOVERY_ACTIONS,...G114_CLOSURE_ACTIONS],producer:{sha:p.tooling,fingerprint:p.fingerprint},verifier:{sha,fingerprint:fp},diff_sha256:diff,
 anchors:Object.fromEntries(['admission','manifest','appliedJournal','state','applyReceipt'].map(k=>[k,p[k]])),tuple:{transaction_id:p.transaction,owner_task_id:p.owner,lease_id:p.leaseId,fencing_generation:p.fence},service_continuation:G114_SERVICE,
 failure_evidence:[{path:at(process.cwd(),'isolated-failure.json'),sha256:p.failureHashes[0]}],interrupted_rollback:{directory:'recovery/g114-interrupted-rollback-1'},closure_continuation:structuredClone(G114_CLOSURE)};
 return {d,x,a:{tooling_sha:sha,executor_fingerprint:fp,release_admissions:{[p.transaction]:{recovery_continuation:x}}},f:{head:sha,remote_tooling_sha:sha,clean:true,repository:REPOSITORY,fingerprint:fp,g114_diff_sha256:diff}};
}
test('G114 closure authority permits two exact closure actions',()=>{
 const {d,a,f}=authorityFixture();for(const action of G114_CLOSURE_ACTIONS)assert.ok(validateG114RecoveryAuthority(d,a,f,action));
});
for(const [name,change]of [
 ['rollback',x=>x.x.closure_continuation.rollbackReceipt='F'.repeat(64)],
 ['history',x=>x.x.closure_continuation.recoveryHistory=[]],
 ['producer',x=>x.x.closure_continuation.serviceVerifier.sha='c'.repeat(40)],
 ['product',x=>x.x.closure_continuation.product='foreign'],
 ['unadmitted action',x=>delete x.x.closure_continuation],
 ['dirty source',x=>x.f.clean=false],
 ['diff drift',x=>x.f.g114_diff_sha256='E'.repeat(64)]
])test('G114 closure authority rejects '+name,()=>{const x=authorityFixture();change(x);assert.throws(()=>validateG114RecoveryAuthority(x.d,x.a,x.f,'close-failed'));});
test('G114 closure terminal and packet preserve product after rollback',async t=>{
  const f=await fixture(t);await f.close();const j=read(at(f.tx,'journal.json'));
  const options={testMode:true,postPins:f.pins},r=verifyFailedClosureTerminal(f.root,f.tx,j,options);
  assert.equal(j.status,'FAILED_CLOSED');assert.equal(j.revision,4);assert.equal(r.consumed_fence_count,1);
  assert.equal(r.schema_version,'krm-g114-postapply-closure-v1');assert.equal(r.product_promoted,false);
  assert.equal(read(at(f.root,STATE)).current_deploy_id,f.pins.product);
  assert.equal(read(at(f.root,STATE)).drift_reason,'G114_FAILED_ROLLED_BACK_VERIFIED');
  assert.equal(fs.existsSync(at(f.root,KRM_LEASE)),false);assert.equal(fs.existsSync(at(f.root,KRM_PENDING)),false);
  const packet=failedClosurePacket(f.root,f.pins.transaction,options);
  assert.equal(verifyFailedClosurePacket(packet,r=>read(at(f.root,r.path)),options).result,'FAILED_ROLLED_BACK');
  assert.equal(f.counters.rollback,1);
});
for(const point of ['intent','receipt','terminal','journal','state','pending','release-intent','lease','lease-released'])
test('G114 closure resumes exact CAS prefix '+point,async t=>{
  const f=await fixture(t);f.closeArgs.afterDurable=n=>{if(n===point)throw Error('CUT')};await assert.rejects(f.close(),/CUT/);
  delete f.closeArgs.afterDurable;await f.close();await f.close();assert.equal(f.counters.rollback,1);
  assert.equal(read(at(f.tx,'journal.json')).revision,4);assert.equal(fs.existsSync(at(f.root,KRM_LEASE)),false);
});
for(const [name,change]of [
 ['recovery bytes',f=>fs.appendFileSync(at(f.root,f.pins.serviceAdmission.path),'changed')],
 ['recovery identity',f=>f.pins.serviceVerifier.sha='f'.repeat(40)],
 ['rollback receipt',f=>f.pins.rollbackReceipt='0'.repeat(64)],
 ['product identity',f=>f.pins.product='foreign'],
 ['lease identity',f=>f.pins.leaseId='foreign'],
 ['recovery omitted',f=>f.pins.recoveryHistory=[]],
 ['metadata',f=>f.closeArgs.adapter.metadata=()=>({})],
 ['native bytes',f=>fs.appendFileSync(at(f.root,'.local/ro-stack/rathena/map-server.exe'),'changed')]
])test('G114 closure rejects '+name,async t=>{
 const f=await fixture(t);change(f);await assert.rejects(f.close());assert.ok(fs.existsSync(at(f.root,KRM_LEASE)));
 assert.equal(fs.existsSync(at(f.tx,'failed-closure/receipt.json')),false);
});
