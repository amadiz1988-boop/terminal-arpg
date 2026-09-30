import fs from 'node:fs';
import assert from 'node:assert/strict';
import test from 'node:test';
import {failedClosureFixture} from './support/s16-failed-closure-fixture.mjs';
import {STATE,at,hash,read,assertCompositeState} from '../krm-executor-contract.mjs';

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
const rejected={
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
};
for(const [name,change] of Object.entries(rejected))test(name+' fails closed',async t=>{
  const f=await ready(t);change(f);assert.throws(f.verify);
});
