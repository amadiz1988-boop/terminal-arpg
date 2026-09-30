import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import { executeKrm,cancelAbandonedHandoff } from '../krm-release-executor.mjs';
import { rolloverFixture } from './krm-executor-fixture.mjs';
import { at,read,hash,writeNew,STATE } from '../krm-executor-contract.mjs';
import { KRM_LEASE,KRM_PENDING } from '../krm-successor-contract.mjs';

// An abandoned rollover (handoff intent written, executor died, nothing
// committed) is cancelled canonically: evidence moves under cancelled/.
const crash=name=>async point=>{if(point===name)throw Error('CRASH:'+name);};
const tx=f=>at(f.root,'.local/ro-stack/krm-transactions/'+f.opts.transactionId);
async function abandoned(t,point='rollover:intent') {
  const f=await rolloverFixture({terminal:true});t.after(f.restoreSpec);
  await assert.rejects(executeKrm({...f.opts,action:'rollover',afterDurable:crash(point)}),/CRASH/);
  // The executor died holding its claim: a pid that no longer exists.
  writeNew(at(tx(f),'executor.lock.json'),{pid:2147483000,token:'dead',transaction_id:f.opts.transactionId,started_at:'x'});
  return f;
}
const shared=f=>({state:hash(at(f.root,STATE)),lease:fs.existsSync(at(f.root,KRM_LEASE)),pending:fs.existsSync(at(f.root,KRM_PENDING))});

test('precheck reports eligibility without touching anything',async t=>{
  const f=await abandoned(t),before=shared(f);
  const r=cancelAbandonedHandoff({root:f.root,transactionId:f.opts.transactionId,testMode:true});
  assert.equal(r.result,'CANCEL_ELIGIBLE');assert.equal(r.committed_cuts,0);assert.equal(r.production_touched,false);
  assert.ok(fs.existsSync(at(tx(f),'handoff.intent.json')));assert.ok(fs.existsSync(at(tx(f),'executor.lock.json')));
  assert.deepEqual(shared(f),before);
});

test('cancel preserves intent and claim under cancelled/, leaves shared records, and blocks any resume',async t=>{
  const f=await abandoned(t),before=shared(f),intent=hash(at(tx(f),'handoff.intent.json'));
  const r=await executeKrm({...f.opts,action:'cancel-handoff'});
  assert.equal(r.result,'CANCELLED');assert.deepEqual(shared(f),before);
  assert.equal(fs.existsSync(at(tx(f),'handoff.intent.json')),false);assert.equal(fs.existsSync(at(tx(f),'executor.lock.json')),false);
  assert.equal(hash(at(tx(f),'cancelled/handoff.intent.json')),intent);
  const receipt=read(at(tx(f),'cancelled.json'));
  assert.equal(receipt.disposition,'CANCELLED_ABANDONED_HANDOFF');assert.equal(receipt.intent.sha256,intent);
  for(const action of ['rollover','resume'])await assert.rejects(executeKrm({...f.opts,action}),/KRM_TRANSACTION_CANCELLED/);
  assert.equal((await executeKrm({...f.opts,action:'cancel-handoff'})).result,'ALREADY_CANCELLED');
});

test('a live executor claim refuses cancellation',async t=>{
  const f=await abandoned(t);
  fs.rmSync(at(tx(f),'executor.lock.json'));
  writeNew(at(tx(f),'executor.lock.json'),{pid:process.pid,token:'live',transaction_id:f.opts.transactionId,started_at:'x'});
  await assert.rejects(executeKrm({...f.opts,action:'cancel-handoff'}),/KRM_EXECUTOR_BUSY/);
  assert.ok(fs.existsSync(at(tx(f),'handoff.intent.json')));
});

test('a handoff that already wrote its journal cannot be cancelled',async t=>{
  const f=await abandoned(t,'rollover:journal');
  await assert.rejects(executeKrm({...f.opts,action:'cancel-handoff'}),/KRM_CANCEL_TRANSACTION_PROGRESSED/);
});

test('a committed shared cut cannot be cancelled',async t=>{
  const f=await abandoned(t);
  writeNew(at(f.root,KRM_LEASE),{...read(at(tx(f),'handoff.intent.json')).next.lease});
  await assert.rejects(executeKrm({...f.opts,action:'cancel-handoff'}),/KRM_CANCEL_HANDOFF_COMMITTED/);
});

