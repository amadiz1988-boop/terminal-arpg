import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import {fixture} from './krm-executor-fixture.mjs';
import {executeKrm} from '../krm-release-executor.mjs';
import {profileValidation} from '../krm-accelerator-evidence.mjs';

function setup(t,p){
  const f=p.measureSync('fixture_setup',()=>fixture());
  t.after(()=>{
    const root=path.resolve(f.base),temp=fs.realpathSync.native(os.tmpdir())+path.sep;
    assert.ok(root.startsWith(temp)&&path.basename(root).startsWith('krm-executor-'));
    fs.rmSync(root,{recursive:true,force:true});
  });
  return f;
}
test('isolated executor reports actual SQL Native payload and verification calls without replay',async t=>{
  const p=profileValidation(),f=setup(t,p),opts={...f.opts,validationProfile:p};
  await p.measure('isolated_executor_flow',async()=>{
    const applied=await executeKrm({...opts,action:'apply'});
    assert.equal(applied.result,'APPLIED_AWAITING_ACCEPTANCE');
    assert.equal((await executeKrm({...opts,action:'health'})).result,'HEALTH_PASS');
    const before=structuredClone(f.calls);
    const accepted=f.acceptance();
    assert.equal((await executeKrm({...opts,...accepted,action:'finalize'})).result,'FINALIZED');
    assert.deepEqual(f.calls,before);
  });
  const r=p.report();
  for(const op of ['prepare','apply:sql-0','apply:native','apply:assets','apply:web','verify:native','verify:web','finalize']){
    const rows=r.rows.filter(x=>x.operation===op);
    assert.ok(rows.length>0,op);assert.ok(rows.every(x=>x.status==='PASS'&&x.elapsed_ms>=0),op);
  }
  assert.equal(r.rows.filter(x=>x.operation==='apply:web').length,1);
  assert.equal(r.rows.filter(x=>x.operation==='apply:native').length,1);
  console.log('ISOLATED_EXECUTOR_COST='+JSON.stringify({...r,evidence_scope:'PREBUILT_FIXTURE_APPLY_HEALTH_FINALIZE_NOT_PRODUCTION'}));
});
test('isolated failed Native apply retains its measured failure and original error',async t=>{
  const p=profileValidation(),f=setup(t,p);f.failNative=true;
  await assert.rejects(p.measure('isolated_failed_flow',()=>executeKrm({...f.opts,action:'apply',validationProfile:p})),/ISOLATED_NATIVE_INTERRUPTION/);
  const r=p.report();
  assert.equal(r.rows.find(x=>x.operation==='apply:native').status,'FAIL');
  assert.equal(r.rows.find(x=>x.operation==='apply:sql-0').status,'PASS');
  assert.equal(r.rows.some(x=>x.operation==='apply:web'),false);
  assert.equal(f.calls.native,1);assert.equal(f.calls.web,0);
  console.log('ISOLATED_FAILED_EXECUTOR_COST='+JSON.stringify({...r,evidence_scope:'ISOLATED_FAILURE_NOT_PRODUCTION'}));
});
