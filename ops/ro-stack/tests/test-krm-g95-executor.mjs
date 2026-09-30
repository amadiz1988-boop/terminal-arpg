import fs from 'node:fs';
import path from 'node:path';
import os from 'node:os';
import assert from 'node:assert/strict';
import test from 'node:test';
import {createHash} from 'node:crypto';
import {failedClosureFixture} from './support/s16-failed-closure-fixture.mjs';
import {G95} from '../krm-web-only-admission.mjs';
import {executeG95,g95PayloadGate} from '../krm-web-only-executor.mjs';
import {STATE,at,hash,read,reference,writeNew,assertFiles,webOverlayReferences,verifyReference,verifyWebOverlayChain} from '../krm-executor-contract.mjs';
import {KRM_LEASE,KRM_PENDING} from '../krm-successor-contract.mjs';
import {manifestDigest} from '../web-complete-manifest.mjs';
const sha=b=>createHash('sha256').update(b).digest('hex').toUpperCase();
const put=(f,s)=>{fs.mkdirSync(path.dirname(f),{recursive:true});fs.writeFileSync(f,s);};
import {webFixture as fixture} from './krm-web-only-fixture.mjs';
test('read-only admission, one Web apply, duplicate resume, finalize and duplicate finalize',async t=>{
  const f=await fixture(t),before=hash(at(f.root,STATE)),pids=structuredClone(f.runtime.pids);
  await f.admit();assert.equal(hash(at(f.root,STATE)),before);assert.ok(!fs.existsSync(at(f.root,KRM_LEASE)));
  assert.equal((await f.apply()).result,'APPLIED');assert.equal((await f.resume()).replayed,false);f.accept();
  const r=await f.finish();assert.equal(r.result,'FINALIZED');assert.equal((await f.finish()).result,'FINALIZED');
  assert.equal(f.counters.deploy,1);assert.deepEqual(f.runtime.pids,pids);assertFiles(f.root,[...f.b.native,...f.b.config]);
  assert.ok(!fs.existsSync(at(f.root,KRM_LEASE)));assert.ok(!fs.existsSync(at(f.root,KRM_PENDING)));assert.equal(read(at(f.root,STATE)).fencing_generation,14);
});
for(const step of ['plan','lease','krm-successor.pending.json','state','journal.json','web-intent','web-receipt','applied'])test('resume after '+step+' does not replay completed Web',async t=>{
  const f=await fixture(t);await f.admit();let used=false;f.adapter.cut=s=>{if(s===step&&!used){used=true;throw Error('POWER_CUT');}};
  await assert.rejects(f.apply,/POWER_CUT/);assert.ok(used);await f.resume();assert.equal(f.counters.deploy,1);
});
for(const step of ['terminal-intent','final-final-receipt.json','final-journal.json','final-'+STATE,'final-closed.json','final-'+KRM_PENDING,'final-'+KRM_LEASE,'final-lease-released.json'])test('finalize resumes durable prefix '+step,async t=>{
  const f=await fixture(t);await f.admit();await f.apply();f.accept();let used=false;
  f.adapter.cut=s=>{if(s===step&&!used){used=true;throw Error('POWER_CUT');}};
  await assert.rejects(f.finish,/POWER_CUT/);assert.ok(used);assert.equal((await f.finish()).result,'FINALIZED');assert.equal(f.counters.deploy,1);
});
test('unknown Web attempt never replayed',async t=>{const f=await fixture(t);await f.admit();f.adapter.deploy=()=>{throw Error('INTERRUPTED');};await assert.rejects(f.apply,/INTERRUPTED/);await assert.rejects(f.resume,/AMBIGUOUS/);assert.equal(f.counters.deploy,0);});
for(const [name,change] of [
  ['wrong owner',f=>f.args.owner='foreign'],['stale fence',f=>f.write(f.root,STATE,{...f.b.state,fencing_generation:12})],
  ['foreign active lease',f=>f.write(f.root,KRM_LEASE,{status:'ACTIVE',owner_task_id:'foreign'})],
  ['changed failed closure hash',f=>fs.appendFileSync(at(f.tx,'failed-closure/receipt.json'),' ')],
  ['Native binary drift',f=>fs.appendFileSync(at(f.root,f.b.native[0].path),'drift')],
  ['Native restart',f=>f.runtime.processes.map.started_at='2026-09-30T23:00:00Z'],
  ['SQL unknown',f=>f.adapter.sql=async()=>({pass:true})],
  ['candidate byte drift',f=>fs.appendFileSync(at(f.stage,G95.added[0]),'drift')],
  ['unhealthy runtime',f=>f.runtime.pass=false]
])test(name+' fails before Web mutation',async t=>{const f=await fixture(t);await f.admit();change(f);await assert.rejects(f.apply);assert.equal(f.counters.deploy,0);});
test('direct underlying gate requires canonical executor dispatch',async t=>{const f=await fixture(t);await f.admit();assert.throws(()=>g95PayloadGate({...f.args,phase:'web'}));assert.equal(f.counters.deploy,0);});
test('missing actual Browser acceptance fails closed while retaining lease',async t=>{const f=await fixture(t);await f.admit();await f.apply();await assert.rejects(f.finish);assert.equal(read(at(f.root,KRM_LEASE)).status,'ACTIVE');});
test('governed rollback restores six ABSENT additions once and retains recovery hold',async t=>{
  const f=await fixture(t);await f.admit();await f.apply();
  for(let n=0;n<2;n++)assert.equal((await executeG95({...f.args,action:'rollback'})).result,'ROLLBACK_RESTORED');
  assert.equal(f.counters.deploy,1);assert.equal(f.counters.rollback,1);assertFiles(f.root,f.b.baseline);
  for(const p of G95.added)assert.ok(!fs.existsSync(at(f.root,p)));assert.equal(read(at(f.root,KRM_LEASE)).status,'ACTIVE');
  await assert.rejects(f.resume,/JOURNAL_STATE/);
});
test('binary Hub history is hash verified without JSON parsing',async t=>{
  const f=await fixture(t),p='.local/ro-stack/krm-transactions/HISTORY/bundle/hub-package/db/import/map_cache.dat';
  put(at(f.root,p),Buffer.from([255,0,1,254]));f.b.history.push(reference(f.root,at(f.root,p)));
  await f.admit();assert.equal(f.counters.deploy,0);
});
for(const [name,change] of [
  ['foreign lease',f=>f.write(f.root,KRM_LEASE,{status:'ACTIVE',owner_task_id:'other'})],
  ['early pending removal',f=>fs.unlinkSync(at(f.root,KRM_PENDING))],
  ['forged terminal Native identity',f=>{const p=read(at(f.newTx,'terminal.intent.json'));p.state.current_native_git_sha='forged';f.write(f.newTx,'terminal.intent.json',p);}]
])test('terminal prefix rejects '+name+' before further metadata writes',async t=>{
  const f=await fixture(t);await f.admit();await f.apply();f.accept();f.adapter.cut=s=>{if(s==='terminal-intent')throw Error('CUT');};
  await assert.rejects(f.finish,/CUT/);f.adapter.cut=()=>{};change(f);await assert.rejects(f.finish);
  assert.ok(!fs.existsSync(at(f.newTx,'final-receipt.json')));
});
async function promoted(t){const f=await fixture(t);await f.admit();await f.apply();f.accept();await f.finish();
  const o=webOverlayReferences(f.root,f.args.transactionId);
  const options={spec:{final_receipt_sha256:f.pins.productReceipt,web_overlays:[{transaction_id:o.transaction_id,final_receipt_sha256:o.final_receipt.sha256}]},
    overlays:[o],base:f.pins.productId,baseFence:12,baseRelease:f.b.release,baseFiles:f.b.baseline,
    load:r=>verifyReference(f.root,r),closureOptions:{testMode:true,pins:f.pins}};
  return {...f,o,options};}
test('successful G95 overlay carries complete S16 failed-fence proof and six additions into next baseline',async t=>{
  const f=await promoted(t),chain=verifyWebOverlayChain(f.options);
  assert.equal(chain.last.fence,14);assert.equal(chain.last.web_sha,G95.sha);assert.equal(chain.files.length,f.b.baseline.length+6);
  for(const r of f.m.files)assert.equal(chain.files.find(x=>x.path===r.path).sha256,r.sha256);
  // Offline sealed copies preserve both raw hashes and original logical paths.
  const copies=new Map();for(const ref of [f.o.final_receipt,f.o.closed,f.o.lease_released,f.o.dashboard_receipt,f.o.complete_manifest,...f.o.consumed_failed_evidence]){
    const p='sealed/'+ref.path;put(at(f.stage,p),fs.readFileSync(at(f.root,ref.path)));copies.set(ref.path,{path:p,sha256:ref.sha256,original_path:ref.path});}
  const overlay={...f.o,...Object.fromEntries(['final_receipt','closed','lease_released','dashboard_receipt','complete_manifest'].map(k=>[k,copies.get(f.o[k].path)])),
    consumed_failed_evidence:f.o.consumed_failed_evidence.map(r=>copies.get(r.path))};
  assert.equal(verifyWebOverlayChain({...f.options,overlays:[overlay],load:r=>verifyReference(f.stage,r)}).last.fence,14);
});
for(const [name,change] of [
  ['missing failed receipt',f=>f.o.consumed_failed_evidence.pop()],
  ['wrong failed receipt hash',f=>f.o.consumed_failed_evidence[0].sha256='f'.repeat(64)],
  ['wrong complete manifest hash',f=>f.o.complete_manifest.sha256='f'.repeat(64)],
  ['wrong dashboard receipt hash',f=>fs.appendFileSync(at(f.root,f.o.dashboard_receipt.path),' ')],
  ['stale predecessor fence',f=>f.options.baseFence=11]
])test('future baseline rejects '+name,async t=>{const f=await promoted(t);change(f);assert.throws(()=>verifyWebOverlayChain(f.options));});
