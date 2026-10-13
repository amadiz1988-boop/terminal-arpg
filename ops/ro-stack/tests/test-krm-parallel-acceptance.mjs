import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import {createHash} from 'node:crypto';
import {runParallelAcceptance} from '../krm-parallel-acceptance.mjs';
function fixture(t){
  const root=fs.mkdtempSync(path.join(os.tmpdir(),'krm-parallel-'));
  t.after(()=>fs.rmSync(root,{recursive:true,force:true}));
  const identity=path.join(root,'identity.json');fs.writeFileSync(identity,JSON.stringify({transaction_id:'TX_TEST'}));
  return {output:path.join(root,'output'),health:['--action','v2-health','--production-root',path.join(root,'runtime'),'--transaction','TX_TEST'],
    browser:['--production-root',path.join(root,'runtime'),'--identity',identity,'--identity-sha256',createHash('sha256').update(fs.readFileSync(identity)).digest('hex')]};
}
test('both checks start before either finishes; acceptance can only follow their join',async t=>{
  const plan=fixture(t),started=[],finish={};
  const running=runParallelAcceptance(plan,name=>{started.push(name);return new Promise(r=>{finish[name]=r;});});
  assert.deepEqual(started,['health','browser']);let done=false;running.then(()=>{done=true;});
  finish.browser({exit_code:0});await new Promise(setImmediate);assert.equal(done,false);
  finish.health({exit_code:0});const r=await running;assert.equal(r.result,'PASS');
  assert.equal(r.finalized,false);assert.equal(r.acceptance_generated,false);
  assert.deepEqual(JSON.parse(fs.readFileSync(path.join(plan.output,'result.json'))),r);
});
test('a failed check still joins its sibling and cannot report PASS',async t=>{
  const plan=fixture(t);let finish;
  const running=runParallelAcceptance(plan,name=>name==='health'?Promise.reject(Error('health failed')):new Promise(r=>{finish=r;}));
  let done=false;running.then(()=>{done=true;});await new Promise(setImmediate);assert.equal(done,false);
  finish({exit_code:0});assert.equal((await running).result,'BLOCKED');
});
test('mutation action, mismatched identity and reused output are rejected before children launch',async t=>{
  const plan=fixture(t),noRun=()=>{throw Error('unexpected child');};
  const mutate=structuredClone(plan);mutate.health[1]='v2-finalize';await assert.rejects(runParallelAcceptance(mutate,noRun),/HEALTH_ACTION/);
  const wrong=structuredClone(plan);wrong.health[5]='TX_OTHER';await assert.rejects(runParallelAcceptance(wrong,noRun),/IDENTITY/);
  fs.mkdirSync(plan.output);await assert.rejects(runParallelAcceptance(plan,noRun),/EEXIST/);
});

test('real child CLIs retain both failures and logs without executing a live action',async t=>{
  const plan=fixture(t);plan.health.push('--execute','false');plan.browser.push('--execute','false');
  const r=await runParallelAcceptance(plan);
  assert.equal(r.result,'BLOCKED');
  for(const name of ['health','browser']){
    assert.notEqual(r.results[name].exit_code,0);
    assert.ok(fs.existsSync(path.join(plan.output,name+'.stdout.log')));
    assert.ok(fs.existsSync(path.join(plan.output,name+'.stderr.log')));
  }
});
