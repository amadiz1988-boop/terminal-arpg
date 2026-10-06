import test from 'node:test';
import assert from 'node:assert/strict';
import {profileValidation} from '../krm-accelerator-evidence.mjs';
import {bytesHash} from '../krm-release-data.mjs';

for(const asyncMode of [false,true])test(`validation cost records failed work and safe reuse (${asyncMode?'async':'sync'})`,async()=>{
  const p=profileValidation(),bytes=Buffer.from('{"value":7}'),ref={sha256:bytesHash(bytes)};
  const original=Error('private failure detail');let reads=0,parses=0;
  const invoke=(read,parse)=>asyncMode?p.immutable(ref,'history',read,parse):p.immutableSync(ref,'history',read,parse);
  const reject=async fn=>{try{await fn();assert.fail('expected rejection');}catch(e){assert.equal(e,original);}};
  await reject(()=>invoke(()=>{throw original;},JSON.parse));
  await reject(()=>invoke(()=>bytes,()=>{parses++;throw original;}));
  const read=()=>{reads++;return bytes;},parse=b=>{parses++;return JSON.parse(b);};
  const first=await invoke(read,parse);first.value=99;
  assert.deepEqual(await invoke(read,parse),{value:7});
  assert.equal(reads,2);assert.equal(parses,2);
  await assert.rejects(async()=>invoke(()=>Buffer.from('changed'),parse),/PROFILE_IMMUTABLE_BYTES_CHANGED/);
  const r=p.report();
  assert.equal(r.rows.length,5);
  assert.deepEqual(r.rows.map(x=>x.status),['FAIL','FAIL','PASS','PASS','FAIL']);
  assert.equal(r.summary[0].calls,5);assert.equal(r.summary[0].failed_calls,3);
  assert.equal(r.summary[0].reused_calls,1);
  assert.equal(r.summary[0].bytes_verified,bytes.length*3);
  assert.ok(r.summary[0].failed_elapsed_ms>=0);
  assert.ok(!JSON.stringify(r).includes(original.message));
  assert.equal(r.production_speedup,'NOT_MEASURED');
});

test('cost ranking includes ordinary failures and labels overlapping call totals',async()=>{
  const p=profileValidation(),original=Error('same error');
  assert.throws(()=>p.measureSync('outer',()=>p.measureSync('inner',()=>{throw original;})),e=>e===original);
  await assert.rejects(p.measure('async',async()=>{throw original;}),e=>e===original);
  assert.equal(p.measureSync('success',()=>42),42);
  assert.equal(await p.measure('success',async()=>43),43);
  const r=p.report();
  assert.equal(r.rows.length,5);
  assert.equal(r.summary.find(x=>x.operation==='success').calls,2);
  assert.equal(r.summary.reduce((sum,x)=>sum+x.failed_calls,0),3);
  assert.ok(r.summary.every((x,i,a)=>i===0||a[i-1].elapsed_ms>=x.elapsed_ms));
  assert.equal(r.summary_scope,'INCLUSIVE_CALL_TIME_NOT_DEPLOYMENT_TOTAL');
  assert.ok(r.observation_elapsed_ms>=0);
  r.rows[0].status='PASS';r.rows.length=0;
  assert.equal(p.report().rows.length,5);assert.equal(p.report().rows[0].status,'FAIL');
});
