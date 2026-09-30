import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import {webFixture} from './krm-web-only-fixture.mjs';
import {precheckG95FailedClosure,closeG95FailedTransaction,verifyG95FailedClosureTerminal,verifyFailedClosureTerminal,failedClosurePacket,verifyFailedClosurePacket,consumedFailureCount} from '../krm-g95-failed-closure.mjs';
import {lockExecutor} from '../krm-release-executor.mjs';
import {STATE,at,hash,read,verifyReference,assertNoLiveTransaction,assertCompositeState} from '../krm-executor-contract.mjs';
import {KRM_LEASE,KRM_PENDING} from '../krm-successor-contract.mjs';
async function fixture(t){
  const f=await webFixture(t);await f.admit();f.adapter.cut=n=>{if(n==='journal.json')throw Error('test pre-dispatch interruption');};
  await assert.rejects(f.apply(),/test pre-dispatch/);delete f.adapter.cut;
  const j=read(at(f.newTx,'journal.json')),a=read(at(f.newTx,'admission.json'));
  const processes={actors:[],dashboard:[{pid:123}],mariadb:[{pid:456}],openkore:[]};
  const failure=f.write(f.stage,'failure.json',{result:'STOP_RECOVER',error:'fetch failed'}),health=f.write(f.stage,'health.json',{processes});
  const pins={transaction:f.args.transactionId,owner:f.args.owner,leaseId:j.lease.lease_id,fence:14,tooling:a.source.tooling.sha,ui:a.source.source.sha,
    ...Object.fromEntries(['journal','plan','admission','manifest'].map(n=>[n,hash(at(f.newTx,n==='plan'?'web-only-plan.json':n+'.json'))])),
    state:hash(at(f.root,STATE)),lease:hash(at(f.root,KRM_LEASE)),pending:hash(at(f.root,KRM_PENDING)),
    failure:{path:failure,sha256:hash(failure)},health:{path:health,sha256:hash(health)}};
  const args={root:f.root,owner:pins.owner,transactionId:pins.transaction,testMode:true,pins,adapter:{...f.adapter,processes:()=>processes},execute:true};
  return {...f,args,pins,close:()=>closeG95FailedTransaction(args,{lock:lockExecutor}),precheck:()=>precheckG95FailedClosure(args)};
}
test('G95 pre-dispatch closure preserves product, consumes fence, releases lease exactly once',async t=>{
  const f=await fixture(t),original=read(at(f.root,STATE));const p=await f.precheck();assert.equal(p.result,'PASS');
  assert.equal(read(at(f.root,KRM_LEASE)).status,'ACTIVE');const r=await f.close();assert.equal(r.result,'FAILED_CLOSED');
  assert.equal(f.counters.deploy,0);assert.equal(r.product_mutated,false);assert.equal(r.runtime_restarted,false);
  const s=read(at(f.root,STATE));assert.equal(s.current_deploy_id,original.current_deploy_id);assert.equal(s.current_web_git_sha,original.current_web_git_sha);
  assert.equal(s.fencing_generation,14);assert.equal(s.production_drift,'CLOSED');assert.equal(s.pending_krm_transaction,null);
  assert.equal(fs.existsSync(at(f.root,KRM_LEASE)),false);assert.equal(fs.existsSync(at(f.root,KRM_PENDING)),false);
  assert.equal((await f.close()).result,'ALREADY_FAILED_CLOSED');
});
for(const cut of ['intent','receipt','terminal','journal','state','pending','release-intent','lease','lease-released'])test('closure ordered interruption '+cut,async t=>{
  const f=await fixture(t);f.args.afterDurable=n=>{if(n===cut)throw Error('cut');};await assert.rejects(f.close(),/cut/);
  delete f.args.afterDurable;assert.match((await f.close()).result,/FAILED_CLOSED/);assert.equal(f.counters.deploy,0);
});
for(const [name,mutate]of [
  ['owner',f=>f.args.owner='foreign'],['fence',f=>{const s=read(at(f.root,STATE));s.fencing_generation++;f.write(f.root,STATE,s);}],
  ['lease',f=>{const l=read(at(f.root,KRM_LEASE));l.lease_id='foreign';f.write(f.root,KRM_LEASE,l);}],
  ['journal',f=>{const j=read(at(f.newTx,'journal.json'));j.revision=2;f.write(f.newTx,'journal.json',j);}],
  ['pending missing',f=>fs.unlinkSync(at(f.root,KRM_PENDING))],
  ['web intent',f=>f.write(f.newTx,'web.intent.json',{})],['web attempt',f=>f.write(f.newTx,'web.attempt.json',{})],
  ['web dispatch',f=>f.write(f.newTx,'web.dispatch.json',{})],['unknown evidence',f=>f.write(f.newTx,'unexpected.json',{})],
  ['deploy receipt',f=>f.write(f.root,'.local/ro-stack/dashboard/deploy-receipts/manifest-'+ 'a'.repeat(32)+'/deploy-receipt.json',{transaction_id:f.pins.transaction})],
  ['web mutation',f=>fs.writeFileSync(at(f.root,'ops/ro-stack/dashboard/app.js'),'foreign')],
  ['new UI file',f=>fs.writeFileSync(at(f.root,'ops/ro-stack/dashboard/game-glass.css'),'new')],
  ['native bytes',f=>fs.writeFileSync(at(f.root,'.local/ro-stack/rathena/map-server.exe'),'changed')],
  ['unhealthy',f=>f.args.adapter.web=async()=>({ok:false})],
  ['dashboard restart',f=>f.args.adapter.processes=()=>({actors:[],dashboard:[{pid:999}],mariadb:[{pid:456}],openkore:[]})],
  ['competing lock',f=>f.write(f.root,'.local/ro-stack/dashboard-deploy.lock',{})],
  ['live executor',f=>f.write(f.newTx,'executor.lock.json',{pid:process.pid,transaction_id:f.pins.transaction})],
  ['failure tamper',f=>fs.writeFileSync(f.pins.failure.path,'{}')],['plan tamper',f=>f.write(f.newTx,'web-only-plan.json',{})],
  ['no execute',f=>f.args.execute=false],
])test('closure rejects '+name,async t=>{const f=await fixture(t);mutate(f);await assert.rejects(f.close());assert.equal(f.counters.deploy,0);
  assert.equal(fs.existsSync(at(f.newTx,'failed-closure/intent.json')),false);});
test('rejects forged terminal and out-of-order metadata',async t=>{const f=await fixture(t);f.args.afterDurable=n=>{if(n==='intent')throw Error('cut');};
  await assert.rejects(f.close());delete f.args.afterDurable;fs.unlinkSync(at(f.root,KRM_LEASE));await assert.rejects(f.close(),/PREFIX/);});
test('terminal verifier rejects changed receipt',async t=>{const f=await fixture(t);await f.close();f.write(f.newTx,'failed-closure/receipt.json',{});
  assert.throws(()=>verifyG95FailedClosureTerminal(f.root,f.newTx,read(at(f.newTx,'journal.json')),{testMode:true,pins:f.pins}));});
test('Production injection cannot select fixture authority',async()=>{await assert.rejects(precheckG95FailedClosure({root:'C:/Users/Administrator/ghost-island-production/ro-stack',pins:{}}),/PINS_TEST_ONLY/);});
test('two failed fences remain verifiable live and in sealed history without advancing product',async t=>{
  const f=await fixture(t);await f.close();const options={testMode:true,pins:f.adapter.closurePins,g95Pins:f.pins};
  const j=read(at(f.newTx,'journal.json')),r=verifyFailedClosureTerminal(f.root,f.newTx,j,options);assert.equal(r.consumed_fence_count,2);
  assertNoLiveTransaction(f.root,null,options);
  const packet=failedClosurePacket(f.root,f.pins.transaction,options),sealed=verifyFailedClosurePacket(packet,r=>verifyReference(f.root,r),options);
  assert.equal(sealed.fencing_generation,14);assert.equal(sealed.consumed_fence_count,2);
  const s=read(at(f.root,STATE)),last={...f.b.product,web_sha:s.current_web_git_sha};
  assert.equal(assertCompositeState(f.root,s,{chain:{last},baseRelease:{native_sha:s.current_native_git_sha,asset_sha:s.current_asset_git_sha},closureOptions:options}).next_fence,15);
  const missing=packet.filter(r=>!r.path.endsWith('/lease-released.json'));assert.throws(()=>verifyFailedClosurePacket(missing,r=>verifyReference(f.root,r),options));
});
test('arbitrary or duplicate terminal filenames cannot inflate consumed fence count',()=>{
  assert.equal(consumedFailureCount([]),0);
  const fake=[{path:'foreign/failed-closure/terminal.json'},{path:'foreign/failed-closure/terminal.json'}];assert.equal(consumedFailureCount(fake),1);
  const p='.local/ro-stack/krm-transactions/G95_GLASS_20260930T161414Z_39bb4b80/';
  assert.equal(consumedFailureCount([...fake,{path:p+'journal.json'},{path:p+'failed-closure/terminal.json'}]),2);
});
