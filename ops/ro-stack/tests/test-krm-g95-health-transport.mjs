import test from 'node:test';
import assert from 'node:assert/strict';
import {Worker} from 'node:worker_threads';
import {once} from 'node:events';
import {setImmediate as immediate} from 'node:timers/promises';
import {probeG95Health} from '../krm-web-only-executor.mjs';
async function server(t,mode='ok'){
  const counts=new SharedArrayBuffer(12),v=new Int32Array(counts);
  const w=new Worker(new URL('./support/g95-health-http-worker.mjs',import.meta.url),{workerData:{counts,mode}});
  t.after(async()=>{w.postMessage('close');await once(w,'exit');});
  const [{port}]=await once(w,'message');return {url:'http://127.0.0.1:'+port,counts:v};
}
const block=()=>Atomics.wait(new Int32Array(new SharedArrayBuffer(4)),0,0,400);
test('real pooled keep-alive fails after synchronous block, fresh close probes survive',async t=>{
  const s=await server(t),first=await fetch(s.url+'/api/health');assert.equal(first.ok,true);await first.json();await immediate();
  block();assert.ok(Atomics.load(s.counts,2)>=1,'server actually expired the original socket');
  await assert.rejects(fetch(s.url+'/api/health'),e=>e.message==='fetch failed'&&['ECONNRESET','UND_ERR_SOCKET'].includes(e.cause?.code));
  await probeG95Health(s.url);await immediate();block();await probeG95Health(s.url);
  assert.equal(Atomics.load(s.counts,1),4,'all four actual fixed probes requested Connection: close');
});
for(const mode of ['status','json','false'])test('probe retains rejection semantics: '+mode,async t=>{
  const s=await server(t,mode);await assert.rejects(probeG95Health(s.url));assert.equal(Atomics.load(s.counts,0),1,'failed probe is never retried');
});
test('probe retains 10 second deadline and performs no retry',async t=>{
  const s=await server(t,'hang'),start=Date.now();await assert.rejects(probeG95Health(s.url),e=>e.name==='TimeoutError');
  assert.ok(Date.now()-start>=9900);assert.equal(Atomics.load(s.counts,0),1);
});
