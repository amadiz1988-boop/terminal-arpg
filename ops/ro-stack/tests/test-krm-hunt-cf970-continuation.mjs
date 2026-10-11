import test from 'node:test';import assert from 'node:assert/strict';import fs from 'node:fs';import path from 'node:path';import os from 'node:os';
import {CF970 as p,CF970_SCHEMA,CF970_PATHS,validateCF970Continuation,cf970ReleaseFromSealed,assertCF970RetainedTooling} from '../krm-hunt-cf970-continuation.mjs';
import {executeKrm} from '../krm-release-executor.mjs';
import {rolloverFixture} from './krm-executor-fixture.mjs';
import {recoveryFixture} from './test-krm-g95-postapply-closure.mjs';
import {at,hash,read,atomic,reference,STATE} from '../krm-executor-contract.mjs';
import {KRM} from '../krm-release-identity.mjs';
test('CF970 continuation binds exact producer, executor, admission, diff and actions',()=>{
  const d={release_id:p.transaction_id,owner_task_id:p.owner,digest:p.release_digest,cutover:{bundle_sha256:p.bundle_sha256,executor_exact_sha:p.producer},executor:{sha256:p.fingerprint}};
  const entry={status:'ACTIVE',owner_task_id:p.owner,manifest_digest:d.digest,product_version:p.transaction_id};
  const old={schema_version:'authority-v2',status:'ACTIVE',repository:'https://github.com/amadiz1988-boop/terminal-arpg.git',tooling_sha:p.producer,executor_fingerprint:p.fingerprint,release_admissions:{[p.transaction_id]:entry}};
  const x={schema_version:CF970_SCHEMA,original:p,executor_sha:'a'.repeat(40),fingerprint:'B'.repeat(64),changed_paths:[...CF970_PATHS].sort(),diff_sha256:'C'.repeat(64)};
  const authority={...old,tooling_sha:x.executor_sha,executor_fingerprint:x.fingerprint,release_admissions:{[p.transaction_id]:{...entry,executor_continuation:x}}};
  const facts={head:x.executor_sha,remote_tooling_sha:x.executor_sha,repository:old.repository,clean:true,fingerprint:x.fingerprint,cf970_changed_paths:x.changed_paths,cf970_diff_sha256:x.diff_sha256,cf970_original_authority_bytes:JSON.stringify(old)};
  for(const action of ['admit','apply','health','acceptance','finalize'])assert.deepEqual(validateCF970Continuation(d,authority,facts,action),x);
  for(const action of ['abort','resume','recover-web','close-failed'])assert.throws(()=>validateCF970Continuation(d,authority,facts,action),/ACTION/);
  for(const mutate of [a=>a.release_admissions[p.transaction_id].executor_continuation.original.bundle_sha256='F'.repeat(64),a=>a.executor_fingerprint='F'.repeat(64),a=>a.release_admissions[p.transaction_id].manifest_digest='F'.repeat(64),a=>a.release_admissions[p.transaction_id].executor_continuation.changed_paths.pop(),a=>a.release_admissions[p.transaction_id].executor_continuation.diff_sha256='F'.repeat(64)]){
    const a=structuredClone(authority);mutate(a);assert.throws(()=>validateCF970Continuation(d,a,facts,'apply'));
  }
  for(const mutate of [f=>f.clean=false,f=>f.head=p.producer,f=>f.remote_tooling_sha=p.producer,f=>f.cf970_original_authority_bytes=JSON.stringify({...old,tooling_sha:x.executor_sha})]){
    const f=structuredClone(facts);mutate(f);assert.throws(()=>validateCF970Continuation(d,authority,f,'apply'));
  }
});
test('real rollover safely reenters a failure-only directory through health and finalize',async t=>{
  const f=await rolloverFixture({terminal:true});t.after(()=>{try{f.restoreSpec();}finally{
    assert.equal(path.dirname(f.base),fs.realpathSync.native(os.tmpdir()));assert.match(path.basename(f.base),/^krm-executor-/);fs.rmSync(f.base,{recursive:true});}});
  const tx=at(f.root,'.local/ro-stack/krm-transactions/'+f.opts.transactionId),failure=at(tx,'failures/retained-first-handoff.json');
  fs.mkdirSync(path.dirname(failure),{recursive:true});fs.writeFileSync(failure,JSON.stringify({transaction_id:f.opts.transactionId,bundle_sha256:f.opts.bundleSha256,error:'KRM_TERMINAL_FAILED_FENCE_CONTEXT'}));
  const before=hash(failure);assert.equal(fs.existsSync(at(tx,'journal.json')),false);
  assert.equal((await executeKrm({...f.opts,action:'rollover'})).result,'APPLIED_AWAITING_ACCEPTANCE');
  assert.equal(hash(failure),before);assert.equal(read(at(tx,'journal.json')).lease.fencing_generation,(f.oldJournal.lease.fencing_generation??0)+1);
  assert.equal((await executeKrm({...f.opts,action:'health'})).result,'HEALTH_PASS');
  assert.equal((await executeKrm({...f.opts,action:'finalize',...f.acceptance()})).result,'FINALIZED');assert.equal(hash(failure),before);
});
test('CF970 original sealed producer reconstructs the exact immutable cutover', {skip:!process.env.G124_CF970_BUNDLE},()=>{
  const b=JSON.parse(fs.readFileSync(process.env.G124_CF970_BUNDLE)),base=path.dirname(process.env.G124_CF970_BUNDLE),producer=JSON.parse(fs.readFileSync(at(base,b.producer_binding.release.path)));
  assert.equal(cf970ReleaseFromSealed(b,p.bundle_sha256,producer).digest,p.release_digest);
  const source='C:/Users/Administrator/.codex/worktrees/struct-w1-bounded-release-baseline',files=b.executor_tooling.map(r=>r.path);
  assert.equal(assertCF970RetainedTooling(b,files,r=>hash(at(source,r))),true);
  assert.throws(()=>assertCF970RetainedTooling(b,files,r=>r===b.abort_tooling[0].path?'F'.repeat(64):hash(at(source,r))),/RETAINED_TOOLING/);
  assert.throws(()=>cf970ReleaseFromSealed({...b,owner_task_id:'foreign'},p.bundle_sha256,producer),/BUNDLE/);
});
test('actual rollover authenticates retained failed closure with zero overlays and preserved failure-only evidence',async t=>{
  const r=await recoveryFixture(t);await r.close();
  const f=await rolloverFixture({terminal:true,initialFence:30});t.after(()=>{try{f.restoreSpec();}finally{
    assert.equal(path.dirname(f.base),fs.realpathSync.native(os.tmpdir()));assert.match(path.basename(f.base),/^krm-executor-/);fs.rmSync(f.base,{recursive:true});}});
  const transactions='.local/ro-stack/krm-transactions/';
  for(const id of new Set([r.pins.transaction,r.pins.product,r.adapter.closurePins.transaction])){
    const from=at(r.root,transactions+id);if(fs.existsSync(from))fs.cpSync(from,at(f.root,transactions+id),{recursive:true,errorOnExist:true,force:false});
  }
  const dashboard='.local/ro-stack/dashboard/deploy-receipts';fs.cpSync(at(r.root,dashboard),at(f.root,dashboard),{recursive:true,errorOnExist:true,force:false});
  const marker=read(at(r.root,STATE)).last_failed_transaction_closure;
  const old=read(at(f.oldTx,'bundle/bundle.json')),j=read(at(f.oldTx,'journal.json'));
  atomic(at(f.oldTx,'bundle/'+old.baseline.path),read(at(r.root,STATE)));old.baseline=reference(at(f.oldTx,'bundle'),at(f.oldTx,'bundle/'+old.baseline.path));old.baseline_sha256=old.baseline.sha256;
  atomic(at(f.oldTx,'bundle/bundle.json'),old);const bh=hash(at(f.oldTx,'bundle/bundle.json'));
  j.bundle_sha256=bh;j.lease.bundle_sha256=bh;j.fencing_generation=j.lease.fencing_generation=30;
  for(const [stage,ref]of Object.entries(j.stages)){
    const value=read(at(f.root,ref.path));value.bundle_sha256=bh;value.fencing_generation=30;
    if(value.actual.receipt){const payload=read(at(f.root,value.actual.receipt.path));payload.bundle_sha256=bh;atomic(at(f.root,value.actual.receipt.path),payload);value.actual.receipt=reference(f.root,at(f.root,value.actual.receipt.path));}
    atomic(at(f.root,ref.path),value);j.stages[stage]=reference(f.root,at(f.root,ref.path));
  }
  const frFile=at(f.oldTx,'final-receipt.json'),fr=read(frFile);fr.bundle_sha256=bh;fr.fencing_generation=30;fr.bundle=reference(f.root,at(f.oldTx,'bundle/bundle.json'));fr.stages=j.stages;
  atomic(frFile,fr);j.final_receipt=reference(f.root,frFile);atomic(at(f.oldTx,'journal.json'),j);
  for(const [name,key]of [['closed.json','receipt'],['lease-released.json','terminal_receipt']]){const file=at(f.oldTx,name),value=read(file);value.bundle_sha256=bh;value.fencing_generation=30;value[key]=j.final_receipt;atomic(file,value);}
  const state=read(at(f.root,STATE));state.last_failed_transaction_closure=marker;state.last_deploy_receipt_sha256=j.final_receipt.sha256;
  state.latest_deployment_transaction_state={transaction_id:j.transaction_id,status:'FINALIZED',fence:j.lease.fencing_generation,revision:j.revision,receipt_sha256:j.final_receipt.sha256};atomic(at(f.root,STATE),state);
  const b=f.successorBundle,dir=f.successorRoot,pred=b.predecessor;
  const rebind=ref=>{const source=at(f.root,ref.original_path),target=at(dir,ref.path);fs.copyFileSync(source,target);return {...ref,sha256:hash(source)};};
  pred.bundle_sha256=bh;pred.journal=rebind(pred.journal);pred.state=rebind(pred.state);pred.history=pred.history.map(rebind);
  pred.terminal=Object.fromEntries(Object.entries(pred.terminal).map(([k,v])=>[k,rebind(v)]));
  const spec=KRM.rollover.predecessor;spec.bundle_sha256=bh;spec.journal_sha256=pred.journal.sha256;spec.final_receipt_sha256=pred.terminal.final_receipt.sha256;
  const raw=ref=>ref?{path:ref.original_path,sha256:ref.sha256}:null;
  const proof=read(at(dir,b.preflight.path));proof.predecessor={...proof.predecessor,bundle_sha256:bh,journal:raw(pred.journal),state:raw(pred.state),history:pred.history.map(raw),terminal:Object.fromEntries(Object.entries(pred.terminal).map(([k,v])=>[k,raw(v)]))};
  b.rollback.predecessor_bundle_sha256=bh;b.rollback.previous_receipt=raw(pred.journal);proof.rollback_plan=b.rollback;
  atomic(at(dir,b.baseline.path),state);b.baseline=reference(dir,at(dir,b.baseline.path));b.baseline_sha256=b.baseline.sha256;
  atomic(at(dir,b.preflight.path),proof);b.preflight=reference(dir,at(dir,b.preflight.path));f.reseal();
  const tx=at(f.root,transactions+f.opts.transactionId),failure=at(tx,'failures/first.json');fs.mkdirSync(path.dirname(failure),{recursive:true});fs.writeFileSync(failure,'retained original handoff refusal');const before=hash(failure);
  const args={...f.opts,closurePins:r.adapter.closurePins,closureAdapter:{postPins:r.pins}};
  assert.equal((await executeKrm({...args,action:'rollover'})).result,'APPLIED_AWAITING_ACCEPTANCE');
  assert.equal(read(at(tx,'journal.json')).lease.fencing_generation,31);assert.equal(hash(failure),before);
  assert.equal((await executeKrm({...args,action:'health'})).result,'HEALTH_PASS');
  assert.equal((await executeKrm({...args,action:'finalize',...f.acceptance()})).result,'FINALIZED');assert.equal(hash(failure),before);
});
