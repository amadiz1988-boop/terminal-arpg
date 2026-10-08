import fs from 'node:fs';
import assert from 'node:assert/strict';
import nodeTest from 'node:test';
import path from 'node:path';
import {fileURLToPath} from 'node:url';
import {failedClosureFixture} from './support/s16-failed-closure-fixture.mjs';
import {STATE,at,hash,read,assertCompositeState,verifyReference,webOverlayReferences,verifyWebOverlayChain,predecessorNextFence,assertNoLiveTransaction} from '../krm-executor-contract.mjs';
import {recoveryFixture,bindFixtureCutover} from './test-krm-g95-postapply-closure.mjs';
import {failedClosurePacket,verifyFailedClosurePacket,consumedFailureCount} from '../krm-g95-failed-closure.mjs';
import {executeG95} from '../krm-web-only-executor.mjs';
const test=(...args)=>path.resolve(process.argv[1]||'')===fileURLToPath(import.meta.url)?nodeTest(...args):undefined;

export async function recoverySuccessor(t){
  const f=await recoveryFixture(t);await f.close();const j=read(at(f.tx,'journal.json'));
  const options={testMode:true,postPins:f.pins,pins:f.adapter.closurePins};
  Object.assign(f.b,{state:read(at(f.root,STATE)),state_sha256:hash(at(f.root,STATE)),current_fence:27,
    failed_closure:{transaction_id:j.transaction_id,receipt:j.failed_closure,terminal_receipt:j.terminal_receipt},
    transaction:{transaction_id:j.transaction_id,status:'FAILED_CLOSED',revision:4,fence:27,receipt_sha256:j.terminal_receipt.sha256}});
  delete f.args.recoveryPins;f.adapter.historyOptions=options;f.adapter.sources=()=>({source:{sha:f.profile.sha},tooling:{sha:'a'.repeat(40)}});
  const app=f.m.files.find(r=>r.path==='ops/ro-stack/dashboard/app.js');fs.writeFileSync(at(f.stage,app.path),'corrected Basic entry');
  app.sha256=app.candidate_sha256=hash(at(f.stage,app.path));app.size=fs.statSync(at(f.stage,app.path)).size;
  f.profile.replaced=[...f.profile.replaced,app.path];f.profile.paths=f.profile.replaced;
  f.configure('G106_CORRECTIVE_SUCCESSOR','b'.repeat(40));bindFixtureCutover(f);return {...f,options};
}

test('G106 packet verifies from sealed offline objects, rejects omissions, aliases and tampering',async t=>{
  const f=await recoverySuccessor(t),packet=failedClosurePacket(f.root,f.pins.transaction,f.options);
  const bytes=new Map(packet.map(r=>[r.path,fs.readFileSync(at(f.root,r.path))]));
  const load=r=>{const raw=bytes.get(r.original_path??r.path);assert.equal(hashBytes(raw),r.sha256.toUpperCase());return JSON.parse(raw);};
  assert.equal(verifyFailedClosurePacket(packet,load,f.options).consumed_fence_count,1);assert.equal(consumedFailureCount(packet),1);
  for(let i=0;i<packet.length;i++)assert.throws(()=>verifyFailedClosurePacket(packet.filter((_,n)=>n!==i),load,f.options));
  assert.throws(()=>verifyFailedClosurePacket([...packet,packet[0]],load,f.options));
  const tampered=structuredClone(packet);tampered[0].sha256='0'.repeat(64);assert.throws(()=>verifyFailedClosurePacket(tampered,load,f.options));
  const aliases=packet.map((r,i)=>({...r,original_path:r.path,path:'objects/'+i+'.json'}));assert.equal(verifyFailedClosurePacket(aliases,load,f.options).consumed_fence_count,1);
  const s=read(at(f.root,STATE)),verify=state=>assertCompositeState(f.root,state,{chain:{last:f.b.product},baseRelease:f.b.release,closureOptions:f.options});
  assert.equal(verify(s).next_fence,28);assertNoLiveTransaction(f.root,null,f.options);
  for(const patch of [{fencing_generation:26},{fencing_generation:28},{current_deploy_id:f.pins.transaction},{last_deploy_receipt_sha256:'0'.repeat(64)}])assert.throws(()=>verify({...s,...patch}));
});
import {createHash} from 'node:crypto';
const hashBytes=b=>createHash('sha256').update(b).digest('hex').toUpperCase();

test('G106 ordinary nine-file successor promotes fence28 and retained failed packet verifies after promotion',async t=>{
  const f=await recoverySuccessor(t);await f.admit();assert.equal(read(f.args.admissionFile).scope.next_fence,28);
  assert.equal(f.m.release_data.changes.length,9);assert.ok(f.m.release_data.changes.every(r=>r.operation==='REPLACE'));
  await f.apply();f.accept();await f.finish();
  const refs=webOverlayReferences(f.root,f.args.transactionId),r=verifyReference(f.root,refs.final_receipt);
  assert.equal(r.fencing_generation,28);assert.equal(r.product_fence,26);assert.equal(consumedFailureCount(r.consumed_failed_evidence),1);
  assert.equal(verifyFailedClosurePacket(r.consumed_failed_evidence,x=>verifyReference(f.root,x),f.options).consumed_fence_count,1);
  const chain=verifyWebOverlayChain({spec:{final_receipt_sha256:f.b.product.final_receipt.sha256,web_overlays:[{transaction_id:f.args.transactionId,final_receipt_sha256:refs.final_receipt.sha256}]},overlays:[refs],load:x=>verifyReference(f.root,x),base:f.b.product.transaction_id,baseRelease:f.b.release,baseFence:26,baseFiles:f.b.baseline,closureOptions:f.options});
  assert.equal(chain.last.fence,28);assert.equal(predecessorNextFence({web_overlays:[refs]},{fencing_generation:26}),29);
});

async function ready(t) {
  const f=failedClosureFixture(t),state=read(at(f.root,STATE));
  state.deployment_disposition='PROMOTED';state.current_asset_git_sha=f.b.release.asset_sha;
  state.last_deploy_receipt_sha256=f.pins.productReceipt;
  f.write(f.root,STATE,state);f.pins.state=hash(at(f.root,STATE));
  await f.close();
  const chain={last:{transaction_id:f.pins.productId,fence:12,web_sha:state.current_web_git_sha,
    final_receipt:{path:state.last_deploy_receipt,sha256:f.pins.productReceipt}}};
  const baseRelease={native_sha:state.current_native_git_sha,asset_sha:state.current_asset_git_sha};
  const verify=()=>assertCompositeState(f.root,read(at(f.root,STATE)),{chain,baseRelease,scan:false,
    closureOptions:{testMode:true,pins:f.pins}});
  return {...f,chain,verify};
}
test('S15 product fence remains 12 while verified failed S16 consumes fence 13',async t=>{
  const f=await ready(t),before=hash(at(f.root,STATE));
  assert.doesNotThrow(f.verify);assert.equal(hash(at(f.root,STATE)),before);
  assert.equal(f.chain.last.fence,12);assert.equal(read(at(f.root,STATE)).fencing_generation,13);
});

test('rollover fence consumes authenticated tail closure and remains historical after shared state advances',async t=>{
  const f=await ready(t),state=read(at(f.root,STATE));
  const p={terminal:{},web_overlays:[{}]},lease={fencing_generation:11};
  const context={root:f.root,state,chain:f.chain,baseRelease:{native_sha:state.current_native_git_sha,
    asset_sha:state.current_asset_git_sha},closureOptions:{testMode:true,pins:f.pins}};
  assert.equal(predecessorNextFence(p,lease),13);
  assert.equal(predecessorNextFence(p,lease,context),14);
  f.write(f.root,STATE,{...state,fencing_generation:14,pending_krm_transaction:'SUCCESSOR',deployment_lease:'ACTIVE'});
  assert.equal(predecessorNextFence(p,lease,context),14);
  for(const patch of [{fencing_generation:12},{fencing_generation:14},{current_deploy_id:'foreign'}])
    assert.throws(()=>predecessorNextFence(p,lease,{...context,state:{...state,...patch}}));
  assert.throws(()=>predecessorNextFence(p,{fencing_generation:10},context),/KRM_TERMINAL_FAILED_FENCE_PRODUCT/);
  assert.throws(()=>predecessorNextFence({...p,terminal:null},lease,context),/KRM_TERMINAL_FAILED_FENCE_CONTEXT/);
  const noMarker={...state,fencing_generation:12};delete noMarker.last_failed_transaction_closure;
  assert.equal(predecessorNextFence(p,lease,{...context,state:noMarker}),13);
});
test('composite without failed marker retains product fence and requires isolated test root',async t=>{
  const f=await ready(t),state=read(at(f.root,STATE));delete state.last_failed_transaction_closure;state.fencing_generation=f.chain.last.fence;
  const options={chain:f.chain,baseRelease:{native_sha:state.current_native_git_sha,asset_sha:state.current_asset_git_sha},scan:false,closureOptions:{testMode:true}};
  assert.deepEqual(assertCompositeState(f.root,state,options),{product_fence:12,current_fence:12,next_fence:13,failed_closure:null});
  assert.throws(()=>assertCompositeState(path.dirname(f.root),state,options),/KRM_TEST_TEMP_ROOT_REQUIRED/);
});
const rejected={
  'missing terminal receipt':f=>fs.unlinkSync(at(f.tx,'failed-closure/terminal.json')),
  'failed closure receipt hash':f=>fs.appendFileSync(at(f.tx,'failed-closure/receipt.json'),' '),
  'terminal receipt hash':f=>fs.appendFileSync(at(f.tx,'failed-closure/terminal.json'),' '),
  'original failure hash':f=>fs.appendFileSync(at(f.tx,f.pins.failures[0][0]),' '),
  'adopted SQL receipt hash':f=>fs.appendFileSync(at(f.tx,'stages/sql-0.json'),' '),
  'lease-release chain':f=>f.write(f.tx,'failed-closure/lease-released.json',{result:'RELEASED'}),
  'unconsumed stale state fence':f=>f.write(f.root,STATE,{...read(at(f.root,STATE)),fencing_generation:12}),
  'unproven higher state fence':f=>f.write(f.root,STATE,{...read(at(f.root,STATE)),fencing_generation:14}),
  'wrong closure transaction':f=>{const s=read(at(f.root,STATE));s.last_failed_transaction_closure.transaction_id='foreign';f.write(f.root,STATE,s);},
  'missing closure linkage':f=>{const s=read(at(f.root,STATE));delete s.last_failed_transaction_closure;f.write(f.root,STATE,s);},
  'failed transaction substituted as product':f=>{f.chain.last.transaction_id=read(at(f.root,STATE)).last_failed_transaction_closure.transaction_id;},
  'wrong product receipt':f=>{f.chain.last.final_receipt.sha256='0'.repeat(64);},
  'Native identity drift':f=>f.write(f.root,STATE,{...read(at(f.root,STATE)),current_native_git_sha:'foreign'}),
  'unclosed tail journal':f=>f.write(f.tx,'journal.json',{...read(at(f.tx,'journal.json')),status:'APPLIED'}),
};
for(const [name,change] of Object.entries(rejected))test(name+' fails closed',async t=>{
  const f=await ready(t);change(f);assert.throws(f.verify);
  const state=read(at(f.root,STATE));
  if(state.last_failed_transaction_closure!==undefined)assert.throws(()=>predecessorNextFence(
    {terminal:{},web_overlays:[{}]},{fencing_generation:11},{root:f.root,state,chain:f.chain,
      baseRelease:{native_sha:state.current_native_git_sha,asset_sha:state.current_asset_git_sha},closureOptions:{testMode:true,pins:f.pins}}));
});
