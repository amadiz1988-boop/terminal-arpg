import test from 'node:test';
import assert from 'node:assert/strict';
import {summarizeTimings,timedSync,timedAsync} from '../krm-timing.mjs';
test('gaps cover startup, intermediate and final idle without double counting',()=>{
 const s=summarizeTimings([{start_ms:2,end_ms:6},{start_ms:3,end_ms:4},{start_ms:8,end_ms:9},{start_ms:0,end_ms:10,total:true}],10);
 assert.equal(s.measured_union_ms,5);assert.equal(s.unmeasured_ms,5);
 assert.deepEqual(s.gaps.map(x=>[x.start_ms,x.end_ms]),[[0,2],[6,8],[9,10]]);
});
test('sync and async instrumentation preserve values and the exact thrown error',async()=>{
 const value={},error=Error('original');assert.equal(timedSync('sync',()=>value),value);
 assert.equal(await timedAsync('async',async()=>value),value);
 assert.throws(()=>timedSync('failed',()=>{throw error}),e=>e===error);
 await assert.rejects(timedAsync('failed-async',async()=>{throw error}),e=>e===error);
});
