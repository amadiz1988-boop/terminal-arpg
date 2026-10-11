import test from 'node:test';import assert from 'node:assert/strict';import fs from 'node:fs';import path from 'node:path';import os from 'node:os';
import {CF970 as p,CF970_SCHEMA,CF970_PATHS,validateCF970Continuation,cf970ReleaseFromSealed,assertCF970RetainedTooling} from '../krm-hunt-cf970-continuation.mjs';
import {executeKrm} from '../krm-release-executor.mjs';
import {rolloverFixture} from './krm-executor-fixture.mjs';
import {at,hash,read} from '../krm-executor-contract.mjs';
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
