import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import {spawn,spawnSync} from 'node:child_process';

const moduleURL=new URL('../krm-release-executor.mjs',import.meta.url).href;
const worker=`
import fs from 'node:fs';
import path from 'node:path';
import {lockExecutor} from ${JSON.stringify(moduleURL)};
const ctx={txRoot:process.argv[1],transactionId:'G95_LOCK_ISOLATED'};
const file=path.join(ctx.txRoot,'executor.lock.json');
let release;
process.send({phase:'observed',value:fs.existsSync(file)?fs.readFileSync(file,'utf8'):null});
process.on('message',message=>{
  if(message==='acquire'){
    try{release=lockExecutor(ctx,{reclaimStale:false});
      process.send({phase:'result',ok:true,claim:release.claim,pid:process.pid,actual:JSON.parse(fs.readFileSync(file))});
    }catch(e){process.send({phase:'result',ok:false,error:e.message});}
  }else if(message==='release'){
    release?.();process.disconnect();
  }
});`;
function child(t,root){
  const p=spawn(process.execPath,['--input-type=module','-e',worker,root],{stdio:['ignore','pipe','pipe','ipc'],windowsHide:true});
  t.after(()=>{if(p.exitCode===null)p.kill();});
  const queue=[],waiting=[];let stderr='';p.stderr.on('data',b=>stderr+=b);
  p.on('message',m=>{const next=waiting.shift();if(next)next.resolve(m);else queue.push(m);});
  p.on('error',e=>{for(const next of waiting.splice(0))next.reject(e);});
  p.on('exit',code=>{for(const next of waiting.splice(0))next.reject(Error('worker exited '+code+' '+stderr));});
  return {p,next:()=>queue.length?Promise.resolve(queue.shift()):new Promise((resolve,reject)=>waiting.push({resolve,reject}))};
}
for(const stale of [true,false])test('adoption lock synchronized two-process '+(stale?'stale observation fails closed':'empty claim has one creator'),{timeout:20000},async t=>{
  const root=fs.mkdtempSync(path.join(os.tmpdir(),'g95-lock-race-'));
  t.after(()=>fs.rmSync(root,{recursive:true,force:true}));
  const file=path.join(root,'executor.lock.json');
  if(stale){
    const dead=spawnSync(process.execPath,['-e',''],{windowsHide:true});assert.equal(dead.status,0);
    fs.writeFileSync(file,JSON.stringify({transaction_id:'G95_LOCK_ISOLATED',pid:dead.pid,token:'original-dead-claim'}));
  }
  const before=stale?fs.readFileSync(file,'utf8'):null,a=child(t,root),b=child(t,root);
  // Both contenders have observed the same old file before either may acquire.
  const observations=await Promise.all([a.next(),b.next()]);
  assert.deepEqual(observations.map(x=>x.value),[before,before]);
  a.p.send('acquire');b.p.send('acquire');
  const results=await Promise.all([a.next(),b.next()]);
  if(stale){
    assert.deepEqual(results.map(r=>r.ok),[false,false]);
    assert.ok(results.every(r=>r.error==='KRM_EXECUTOR_BUSY'));
    assert.equal(fs.readFileSync(file,'utf8'),before);
    assert.deepEqual(fs.readdirSync(root),['executor.lock.json']);
  }else{
    const winners=results.filter(r=>r.ok);assert.equal(winners.length,1);
    const winner=winners[0];assert.equal(winner.claim.pid,winner.pid);
    assert.deepEqual(winner.claim,winner.actual);
    assert.deepEqual(JSON.parse(fs.readFileSync(file)),winner.claim);
  }
  const exited=[a,b].map(({p})=>new Promise(resolve=>p.once('exit',resolve)));
  a.p.send('release');b.p.send('release');await Promise.all(exited);
  assert.equal(fs.existsSync(file),stale);
});
