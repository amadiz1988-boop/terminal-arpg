import test from 'node:test';
import assert from 'node:assert/strict';
import { createRefineSession } from '../ops/ro-stack/dashboard/refine-session.mjs';
import { createServiceIntent, advanceServiceIntent, closeServiceIntent } from '../ops/ro-stack/dashboard/refine-service-zones.mjs';
const item = { inventoryIndex: 3, itemId: 1201, refine: 4 };
const initial = () => ({ items: [{...item}], inventoryGeneration: 7, zeny: 1000 });
async function setup(execute, readAfter) {
  let reads=0, calls=0;
  const session=createRefineSession({ available:true,
    read:async()=> (++reads===1 || !readAfter) ? initial() : readAfter(),
    execute:async(selection)=>{calls++;return execute(selection);} });
  await session.refresh();
  return { session, selection:session.select(item), calls:()=>calls };
}
test('default adapter fails closed',async()=>{
  const s=createRefineSession(); await s.refresh(); assert.equal(s.available,false);
  assert.equal((await s.submit({})).state,'BLOCKED');
});
test('selection requires exact index, item and generation',async()=>{
  const s=createRefineSession(); assert.throws(()=>s.select(item),/IDENTITY/);
});
test('stale selection cannot call transport',async()=>{
  const t=await setup(()=>assert.fail('called'));
  assert.equal((await t.session.submit({...t.selection,inventoryGeneration:6})).state,'REJECTED');
  assert.equal(t.calls(),0);
});
test('same item id in a different slot cannot be substituted',async()=>{
  const t=await setup(()=>assert.fail('called'));
  assert.equal((await t.session.submit({...t.selection,inventoryIndex:4})).state,'REJECTED');
  assert.equal(t.calls(),0);
});
test('double click submits once while pending',async()=>{
  let resolve;
  const t=await setup(()=>new Promise(r=>{resolve=r;}));
  const pending=t.session.submit(t.selection);
  assert.equal(t.session.pending,true);
  assert.equal((await t.session.submit(t.selection)).state,'BLOCKED');
  resolve({state:'REJECTED',reason:'no material'}); await pending;
  assert.equal(t.calls(),1);
});
test('success displays readback rather than local plus one',async()=>{
  const t=await setup(()=>({state:'EXECUTED',refineResult:0}),()=>({items:[{...item,refine:9}],inventoryGeneration:8,zeny:950}));
  const result=await t.session.submit(t.selection);
  assert.equal(result.item.refine,9); assert.equal(result.snapshot.zeny,950);
});
test('failure preserving an item does not destroy it locally',async()=>{
  const t=await setup(()=>({state:'EXECUTED',refineResult:3}),()=>({items:[{...item}],inventoryGeneration:8,zeny:950}));
  assert.equal((await t.session.submit(t.selection)).item.refine,4);
});
test('destroyed item disappears only through readback',async()=>{
  const t=await setup(()=>({state:'EXECUTED',refineResult:1}),()=>({items:[],inventoryGeneration:8,zeny:950}));
  assert.equal((await t.session.submit(t.selection)).item,null);
});
test('rejection carries no success or failure animation result',async()=>{
  const t=await setup(()=>({state:'REJECTED',reason:'insufficient material'}));
  const result=await t.session.submit(t.selection);
  assert.equal(result.state,'REJECTED'); assert.equal(result.refineResult,undefined);
});
test('unknown response and readback timeout never retry automatically',async()=>{
  for(const kind of ['unknown','timeout']) {
    const t=await setup(()=>kind==='unknown'?{}:{state:'EXECUTED',refineResult:0},()=>{throw Error('timeout');});
    assert.equal((await t.session.submit(t.selection)).state,'UNKNOWN');
    assert.equal((await t.session.submit(t.selection)).state,'BLOCKED'); assert.equal(t.calls(),1);
  }
});
test('stale readback cannot produce a success presentation',async()=>{
  const t=await setup(()=>({state:'EXECUTED',refineResult:0}));
  assert.equal((await t.session.submit(t.selection)).state,'UNKNOWN');
});
test('close during pending prevents a late result',async()=>{
  let resolve; const t=await setup(()=>new Promise(r=>{resolve=r;}));
  const pending=t.session.submit(t.selection); t.session.dispose();
  resolve({state:'EXECUTED',refineResult:0});
  assert.equal((await pending).state,'CLOSED');
});
test('fresh and reloaded intent requires service-zone arrival',()=>{
  for(let reload=0;reload<3;reload++) {
    const intent=createServiceIntent('prontera.refinery',{map:'prontera',x:156,y:191});
    assert.equal(advanceServiceIntent(intent,{map:'prontera',x:63,y:60}).status,'NAVIGATING');
    const opened=advanceServiceIntent(intent,{map:'prt_in',x:60,y:63});
    assert.equal(opened.status,'OPEN'); assert.equal(closeServiceIntent(opened).status,'CLOSED');
  }
});
