import fs from 'node:fs';
import assert from 'node:assert/strict';
import nodeTest from 'node:test';
import path from 'node:path';
import {fileURLToPath} from 'node:url';
import {createHash} from 'node:crypto';
import {recoverySuccessor} from './test-krm-g95-consumed-fence.mjs';
import {bindFixtureCutover} from './test-krm-g95-postapply-closure.mjs';
import {HUNT_RECOVERY,validateHuntRecoveryAuthority,assertG111BClosureAction} from '../krm-v2-authority.mjs';
import {precheckPostapplyClosure,closePostapply,postapplyPins} from '../krm-g95-postapply-closure.mjs';
import {verifyFailedClosureTerminal,failedClosurePacket,verifyFailedClosurePacket,consumedFailureCount} from '../krm-g95-failed-closure.mjs';
import {STATE,at,hash,read,reference,verifyReference,assertCompositeState,assertNoLiveTransaction} from '../krm-executor-contract.mjs';
import {KRM_LEASE,KRM_PENDING} from '../krm-successor-contract.mjs';
import {executeG95} from '../krm-web-only-executor.mjs';
import {lockExecutor} from '../krm-release-executor.mjs';
import {verifyInheritedControl} from '../krm-web-only-admission.mjs';
const digest=b=>createHash('sha256').update(b).digest('hex').toUpperCase();
const test=(...args)=>path.resolve(process.argv[1]||'')===fileURLToPath(import.meta.url)?nodeTest(...args):undefined;
export async function fixture(t){
  const f=await recoverySuccessor(t),previousPostPins=f.pins;
  f.configure(HUNT_RECOVERY.transaction,'b'.repeat(40));bindFixtureCutover(f);
  await f.admit();await f.apply();
  const tx=at(f.root,'.local/ro-stack/krm-transactions/'+f.args.transactionId),j=read(at(tx,'journal.json')),a=read(at(tx,'admission.json'));
  const intent=read(at(tx,'web.intent.json')),d=read(at(f.root,intent.receipt_path));
  const md={sddl:'fixture',created:'2026-01-01',modified:'2026-01-01',attributes:32};
  const rows=f.m.release_data.changes.filter(r=>r.before_sha256!==null).map(r=>({path:r.path,
    sha256:hash(f.write(f.root,intent.run_root+'/backup/'+r.path+'.metadata.json',md))}));
  d.rollback_metadata_sha256=hash(f.write(f.root,intent.run_root+'/rollback-metadata.json',{files:rows}));
  f.write(f.root,intent.receipt_path,d);j.stages.web=reference(f.root,at(f.root,intent.receipt_path));f.write(tx,'journal.json',j);
  const pins={schema_version:'hunt-web-recovery-v1',transaction:j.transaction_id,owner:j.owner_task_id,leaseId:j.lease.lease_id,fence:28,
    tooling:a.source.tooling.sha,ui:a.source.source.sha,admission:hash(at(tx,'admission.json')),manifest:hash(at(tx,'manifest.json')),
    appliedJournal:hash(at(tx,'journal.json')),state:hash(at(f.root,STATE)),applyReceipt:hash(at(f.root,intent.receipt_path)),
    product:f.b.product.transaction_id,productFence:26,productReceipt:f.b.product.final_receipt.sha256,
    predecessor:structuredClone(f.b.failed_closure),control:structuredClone(f.b.transaction)};
  await executeG95({...f.args,action:'rollback'});
  const jr=read(at(tx,'journal.json')),rb=read(at(f.root,jr.rollback.path));rb.files=d.files;f.write(f.root,jr.rollback.path,rb);
  jr.rollback=reference(f.root,at(f.root,jr.rollback.path));f.write(tx,'journal.json',jr);pins.rollbackReceipt=jr.rollback.sha256;
  const failure=f.write(f.stage,'hunt-fail.json',{schema_version:'v2-live-acceptance-v1',transaction_id:pins.transaction,
    owner_task_id:pins.owner,web_sha:pins.ui,manifest_sha256:pins.manifest,pass:false,desktop:{browser_observed:true,pass:false}});
  pins.failureHashes=[hash(failure)];
  const options={...f.options,postPins:pins,previousPostPins};
  const closeArgs={root:f.root,transactionId:pins.transaction,owner:pins.owner,testMode:true,pins,execute:true,
    adapter:{...f.adapter,metadata:()=>md,failureEvidence:[{path:failure,sha256:hash(failure)}],historyOptions:options}};
  const proof=await precheckPostapplyClosure(closeArgs);closeArgs.proofFile=f.write(f.stage,'hunt-post-proof.json',proof);closeArgs.proofSha256=hash(closeArgs.proofFile);
  return {...f,tx,pins,options,closeArgs,close:()=>closePostapply(closeArgs,{lock:lockExecutor})};
}
const verify=f=>verifyFailedClosureTerminal(f.root,f.tx,read(at(f.tx,'journal.json')),f.options);
test('HUNT authentic failed control chain closes and reads successor fence29 without promoting product',async t=>{
  const f=await fixture(t);assert.equal((await f.close()).result,'FAILED_CLOSED');const receipt=verify(f);
  assert.equal(receipt.consumed_fence_count,2);assert.equal(receipt.product_promoted,false);
  assert.equal(read(at(f.tx,'journal.json')).revision,4);assert.equal(fs.existsSync(at(f.root,KRM_LEASE)),false);
  assert.equal(fs.existsSync(at(f.root,KRM_PENDING)),false);const state=read(at(f.root,STATE));
  assert.equal(state.production_drift,'CLOSED');assert.equal(state.deployment_lease,'RELEASED');assert.equal(state.pending_krm_transaction,null);
  assert.equal(assertCompositeState(f.root,state,{chain:{last:f.b.product},baseRelease:f.b.release,closureOptions:f.options}).next_fence,29);
  assertNoLiveTransaction(f.root,null,f.options);
  const packet=failedClosurePacket(f.root,f.pins.transaction,f.options);assert.equal(consumedFailureCount(packet),2);
  const load=r=>verifyReference(f.root,r);assert.equal(verifyFailedClosurePacket(packet,load,f.options).consumed_fence_count,2);
  for(let i=0;i<packet.length;i++)assert.throws(()=>verifyFailedClosurePacket(packet.filter((_,n)=>n!==i),load,f.options));
  assert.throws(()=>verifyFailedClosurePacket([...packet,packet[0]],load,f.options));
  const aliases=packet.map((r,i)=>({...r,original_path:r.path,path:'objects/'+i+'.json'}));
  assert.equal(verifyFailedClosurePacket(aliases,r=>load({...r,path:r.original_path}),f.options).consumed_fence_count,2);
  const j=read(at(f.tx,'journal.json'));Object.assign(f.b,{state,state_sha256:hash(at(f.root,STATE)),current_fence:28,
    failed_closure:{transaction_id:j.transaction_id,receipt:j.failed_closure,terminal_receipt:j.terminal_receipt},
    transaction:{transaction_id:j.transaction_id,status:'FAILED_CLOSED',fence:28,revision:4,receipt_sha256:j.terminal_receipt.sha256}});
  f.adapter.historyOptions=f.options;f.configure('HUNT_CORRECTIVE_SUCCESSOR','c'.repeat(40));bindFixtureCutover(f);
  assert.deepEqual(verifyInheritedControl(f.root,f.m.release_data,{transaction_id:f.pins.product,fence:26,receipt_sha256:f.pins.productReceipt},
    {release:f.b.release,files:f.b.baseline},f.options),f.b.transaction);
  await f.admit();assert.equal(read(f.args.admissionFile).scope.next_fence,29);
});
for(const point of ['intent','receipt','terminal','journal','state','pending','release-intent','lease','lease-released'])test('HUNT exact CAS resume and replay '+point,async t=>{
  const f=await fixture(t);f.closeArgs.afterDurable=n=>{if(n===point)throw Error('CUT')};await assert.rejects(f.close(),/CUT/);
  const intent=fs.readFileSync(at(f.tx,'failed-closure/intent.json'));delete f.closeArgs.afterDurable;
  await f.close();assert.deepEqual(fs.readFileSync(at(f.tx,'failed-closure/intent.json')),intent);assert.equal(verify(f).consumed_fence_count,2);
  assert.equal((await f.close()).result,'FAILED_CLOSED');
});
const reject={
  owner:f=>f.closeArgs.owner='foreign',
  fence:f=>f.pins.fence++,
  'rollback receipt':f=>fs.appendFileSync(at(f.root,read(at(f.tx,'journal.json')).rollback.path),' '),
  'apply receipt':f=>fs.appendFileSync(at(f.root,read(at(f.tx,'journal.json')).stages.web.path),' '),
  'previous control':f=>f.pins.control.receipt_sha256='0'.repeat(64),
  'failure bytes':f=>fs.appendFileSync(f.closeArgs.adapter.failureEvidence[0].path,' '),
  'foreign executor':f=>f.write(f.root,'.local/ro-stack/krm-transactions/FOREIGN/executor.lock.json',{pid:process.pid}),
  'live own executor':f=>f.write(f.tx,'executor.lock.json',{pid:process.pid,transaction_id:f.pins.transaction}),
};
for(const [name,change]of Object.entries(reject))test('HUNT rejects '+name+' before durable close',async t=>{
  const f=await fixture(t),state=hash(at(f.root,STATE)),lease=hash(at(f.root,KRM_LEASE));change(f);
  await assert.rejects(f.close());assert.equal(fs.existsSync(at(f.tx,'failed-closure/intent.json')),false);
  assert.equal(hash(at(f.root,STATE)),state);assert.equal(hash(at(f.root,KRM_LEASE)),lease);
});
test('production HUNT authority admits exact verifier solely for failed closure',()=>{
  const p=HUNT_RECOVERY,sha='d'.repeat(40),fp='E'.repeat(64),diff='F'.repeat(64);
  const x={schema_version:p.schema_version,status:'ACTIVE',allowed_actions:['postapply-precheck','close-failed'],
    producer:{sha:p.tooling,fingerprint:p.fingerprint},verifier:{sha,fingerprint:fp},diff_sha256:diff,
    anchors:Object.fromEntries(['admission','manifest','appliedJournal','state','applyReceipt','rollbackReceipt'].map(k=>[k,p[k]])),
    tuple:{transaction_id:p.transaction,owner_task_id:p.owner,lease_id:p.leaseId,fencing_generation:28},
    failure_evidence:p.failureHashes.map((sha256,i)=>({path:at(process.cwd(),'failure-'+i),sha256}))};
  const d={release_id:p.transaction,owner_task_id:p.owner,digest:p.digest,sources:{web:{sha:p.ui}},cutover:{executor_exact_sha:p.tooling},executor:{sha256:p.fingerprint}};
  const authority={tooling_sha:sha,executor_fingerprint:fp,release_admissions:{[p.transaction]:{recovery_continuation:x}}};
  const facts={head:sha,remote_tooling_sha:sha,clean:true,repository:'https://github.com/amadiz1988-boop/terminal-arpg.git',fingerprint:fp,hunt_recovery_diff_sha256:diff};
  for(const action of x.allowed_actions){assert.equal(validateHuntRecoveryAuthority(d,authority,facts,action),x);assert.doesNotThrow(()=>assertG111BClosureAction({hunt_recovery:x,hunt_technical_closure:x},action));}
  for(const action of ['apply','rollback','health','finalize','mutation-entry'])assert.throws(()=>validateHuntRecoveryAuthority(d,authority,facts,action));
  for(const patch of [{clean:false},{head:p.tooling},{remote_tooling_sha:p.tooling},{fingerprint:'0'.repeat(64)},{hunt_recovery_diff_sha256:'0'.repeat(64)}])assert.throws(()=>validateHuntRecoveryAuthority(d,authority,{...facts,...patch},'close-failed'));
  for(const field of ['manifest','rollbackReceipt','state']){const bad=structuredClone(authority);bad.release_admissions[p.transaction].recovery_continuation.anchors[field]='0'.repeat(64);assert.throws(()=>validateHuntRecoveryAuthority(d,bad,facts,'close-failed'));}
  assert.throws(()=>assertG111BClosureAction({hunt_technical_closure:{}},'close-failed'));
  assert.equal(postapplyPins(p.transaction),p);
});
import vm from 'node:vm';
import {loadRelease} from '../krm-v2-authority.mjs';
test('HUNT published recovery proof uses HUNT authority evidence and canonical CLI closure action',async t=>{
  const f=await fixture(t),source=fs.readFileSync(new URL('../krm-release-executor.mjs',import.meta.url),'utf8');
  const body=source.slice(source.indexOf('async function main(validationProfile)'),source.indexOf('if(process.argv[1] && path.resolve(process.argv[1])==='))
    .replace("await import('./krm-g95-postapply-closure.mjs')",'postapplyTransport');
  const release=f.write(f.stage,'cli-release.json',f.m.release_data),identity={hunt_recovery:{failure_evidence:f.closeArgs.adapter.failureEvidence},hunt_technical_closure:{}};
  const closureSource=fs.readFileSync(new URL('../krm-g95-postapply-closure.mjs',import.meta.url),'utf8');
  const publicationBody=closureSource.slice(closureSource.indexOf('function publication(c){'),closureSource.indexOf('function metadata(c,'));
  const pub=vm.runInNewContext(publicationBody+';publication(c)',{c:{pins:f.pins,txRoot:f.tx,action:'postapply-precheck'},
    current:()=>true,hunt:()=>true,schema:()=> 'krm-hunt-postapply-closure-v1',pinned:()=>f.m,at,
    canonicalLiveAuthority:()=>identity,check:(ok,code)=>assert.ok(ok,code)});
  assert.equal(pub.recovery,identity.hunt_recovery);
  const run=async action=>{
    const box={process:{argv:['node','executor','--action','v2-'+action,'--production-root',f.root,'--transaction',f.pins.transaction,
      '--owner',f.pins.owner,'--release',release,'--release-sha256',hash(release),'--proof',f.closeArgs.proofFile,
      '--proof-sha256',f.closeArgs.proofSha256,'--execute','true']},path,loadRelease,lockExecutor,assertG111BClosureAction,
      check:(ok,code)=>assert.ok(ok,code),canonicalLiveAuthority:()=>identity,
      postapplyTransport:{precheckPostapplyClosure:args=>precheckPostapplyClosure({...args,testMode:true,pins:f.pins,adapter:f.closeArgs.adapter}),
        closePostapply:(args,locks)=>closePostapply({...args,testMode:true,pins:f.pins,adapter:f.closeArgs.adapter},locks)}};
    return vm.runInNewContext(body+';main({phaseSync:(_name,fn)=>fn()})',box);
  };
  assert.equal((await run('postapply-precheck')).result,'PASS');assert.equal((await run('close-failed')).result,'FAILED_CLOSED');
});
