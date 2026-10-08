import test from 'node:test';
import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
import {parseRefineCatalog,refineSnapshot,refinePayload,validateRefineIntent,parseRefineReceipt,refineReadbackReady,
 exchangePayload,validateExchangeIntent,parseExchangeReceipt,exchangeReceiptMatches,exchangeReadbackReady} from '../ops/ro-stack/dashboard/refine-contract.mjs';
import {RefineController} from '../ops/ro-stack/dashboard/refine-session.mjs';
import {ExchangeController} from '../ops/ro-stack/dashboard/ore-exchange-session.mjs';
import {readRefineSnapshot} from '../ops/ro-stack/persistent-agent/refine-read-model.mjs';
import {input,receipt,afterInput,commandId,service} from './fixtures/refine.mjs';
const snapshot=()=>refineSnapshot(input());
const intent=()=>{const s=snapshot();return refinePayload(s,s.items[0],s.items[0].options[0],false,s.services[0],commandId);};
const pending=()=>({...intent(),charId:7,accountId:8});
const storage=()=>{const m=new Map();return {getItem:k=>m.get(k)||null,setItem:(k,v)=>m.set(k,v),removeItem:k=>m.delete(k)};};
test('Native options parsed without JS cost or legality tables',()=>{
 const v=input();assert.ok(parseRefineCatalog(v.row.catalog));assert.equal(snapshot().items[0].options[1].zeny,125);
 v.row.catalog.items[0].options[0].zeny='50';assert.equal(parseRefineCatalog(v.row.catalog),null);
});
// Ore exchange: Native-projected offers, one command per batch count, receipt plus bag readback.
const exchangeInput=(rough=12,refined=1)=>{
 const v=input();const add=(inventoryIndex,itemId,amount)=>{v.model.inventory.push({inventoryIndex,itemId,inventoryGeneration:10,amount,refine:0});
  v.row.catalog.items.push({inventoryIndex,itemId,inventoryGeneration:'10',currentRefine:0,identity:{nameid:itemId},eligible:false,reason:'REFINE_LEVEL_UNAVAILABLE',options:[]});};
 add(6,757,rough);add(7,985,refined);
 v.row.catalog.exchanges=[{fromItemId:757,toItemId:985,ratio:5,maxBatches:Math.floor(rough/5),reason:''},{fromItemId:756,toItemId:984,ratio:5,maxBatches:0,reason:'EXCHANGE_MATERIAL_INSUFFICIENT'}];
 return v;
};
const exchangeIntent=(s,batches=2)=>exchangePayload(s,s.exchanges[0],batches,s.services[0],commandId);
const exchangeReceipt=(batches=2,id=commandId)=>({status:'CONFIRMED',operation:'ORE_EXCHANGE',commandId:id,npcName:service.npcName,targetMap:service.targetMap,
 fromItemId:757,toItemId:985,ratio:5,batches,fromAmountBefore:12,fromAmountAfter:12-5*batches,toAmountBefore:1,toAmountAfter:1+batches,
 inventoryGenerationBefore:10,inventoryGenerationAfter:11,resultingRevision:23});
const exchangeAfter=r=>{const v=exchangeInput(r.fromAmountAfter,r.toAmountAfter);v.state.revision=v.live.revision=v.model.character.revision=23;
 v.row.revision=v.row.catalog.revision='23';v.row.inventoryGeneration=v.row.catalog.inventoryGeneration='11';v.model.character.inventoryGeneration=11;
 for(const i of v.model.inventory)i.inventoryGeneration=11;for(const i of v.row.catalog.items)i.inventoryGeneration='11';return v;};
test('exchange offers are optional Native data and malformed offers fail closed',()=>{
 assert.deepEqual(snapshot().exchanges,[]);
 assert.equal(refineSnapshot(exchangeInput()).exchanges[0].maxBatches,2);
 for(const change of [e=>e.ratio=0,e=>e.maxBatches=-1,e=>e.fromItemId='757',e=>delete e.reason]){const v=exchangeInput();change(v.row.catalog.exchanges[0]);assert.equal(refineSnapshot(v).consistent,false);}
 const v=exchangeInput();v.row.catalog.exchanges.push({...v.row.catalog.exchanges[0]});assert.equal(refineSnapshot(v).consistent,false);
});
test('exchange intent admits one offered batch count and nothing else',()=>{
 const s=refineSnapshot(exchangeInput());const p=exchangeIntent(s);
 assert.deepEqual(validateExchangeIntent(s,p),p);assert.equal(exchangeIntent(s,2).batches,2);
 assert.throws(()=>exchangeIntent(s,3));assert.throws(()=>exchangeIntent(s,0));
 assert.throws(()=>exchangePayload(s,s.exchanges[1],1,s.services[0],commandId));
 for(const bad of [{...p,ratio:1},{...p,expectedRevision:19},{...p,inventoryGeneration:9},{...p,toItemId:984},{...p,batches:3},{...p,npcName:'Other'}])
  assert.throws(()=>validateExchangeIntent(s,bad));
});
test('exchange receipt arithmetic, identity and bag readback',()=>{
 const s=refineSnapshot(exchangeInput()),pending={...exchangeIntent(s),charId:7,accountId:8},r=exchangeReceipt();
 assert.ok(parseExchangeReceipt(r));
 for(const bad of [{...r,fromAmountAfter:3},{...r,toAmountAfter:2},{...r,operation:'REFINE'},{...r,inventoryGenerationAfter:10}])assert.equal(parseExchangeReceipt(bad),null);
 assert.equal(exchangeReceiptMatches({...r,batches:1,fromAmountAfter:7,toAmountAfter:2},pending),false);
 const after=refineSnapshot(exchangeAfter(r));assert.ok(exchangeReadbackReady(after,r,pending));
 assert.equal(exchangeReadbackReady(s,r,pending),false);
 const wrong=exchangeAfter({...r,fromAmountAfter:7});assert.equal(exchangeReadbackReady(refineSnapshot(wrong),r,pending),false);
});
const exchangeHarness=(script)=>{const posts=[];let current=exchangeInput();const request=async(path,options={})=>{
  if(path==='/api/refine')return refineSnapshot(structuredClone(current));
  if(options.method==='POST'){posts.push(JSON.parse(options.body));if(script.post)throw script.post;return {command:{status:'QUEUED'}};}
  const c=script.command(posts.at(-1));if(c.status==='CONFIRMED')current=exchangeAfter(c.receipt);return {command:c};};
 return {posts,controller:new ExchangeController({request,storage:storage(),wait:async()=>{},newId:()=>commandId})};};
test('exchange controller confirms from receipt plus readback and sends one command',async()=>{
 const h=exchangeHarness({command:p=>({commandId:p.commandId,action:'service_ore_exchange',status:'CONFIRMED',receipt:exchangeReceipt(p.batches)})});
 const s=refineSnapshot(exchangeInput());await h.controller.submit(s.exchanges[0],2,s.services[0]);
 assert.equal(h.controller.state,'CONFIRMED');assert.equal(h.posts.length,1);assert.equal(h.posts[0].batches,2);assert.equal(h.controller.pending,null);
});
test('exchange rejection unlocks; ambiguous POST keeps the command and never retries',async()=>{
 let h=exchangeHarness({command:p=>({commandId:p.commandId,action:'service_ore_exchange',status:'REJECTED',reasonCode:'EXCHANGE_CAPACITY'})});
 let s=refineSnapshot(exchangeInput());await h.controller.submit(s.exchanges[0],1,s.services[0]);
 assert.equal(h.controller.state,'REJECTED');assert.equal(h.controller.pending,null);
 h=exchangeHarness({post:Object.assign(Error('network'),{status:502}),command:()=>{throw Error('unused');}});
 await h.controller.submit(s.exchanges[0],1,s.services[0]);
 assert.equal(h.controller.state,'UNCERTAIN');assert.ok(h.controller.pending);
 assert.equal(await h.controller.submit(s.exchanges[0],1,s.services[0]),false);assert.equal(h.posts.length,1);
});
test('Dashboard admits and parses service_ore_exchange only through the refine snapshot',()=>{
 const source=readFileSync('ops/ro-stack/dashboard.mjs','utf8').replaceAll('\r\n','\n');
 assert.match(source,/action === 'service_ore_exchange'\) \{\n\s+\/\/ Native re-validates[^\n]*\n\s+const snapshot = await readRefineSnapshot\(account\);/);
 assert.match(source,/'service_ore_exchange' \? parseExchangeReceipt/);
});
test('optional Native success rate must be an integer within 0~10000',()=>{
 for(const [chance,ok] of [[6000,true],[0,true],[10000,true],[10001,false],['6000',false],[-1,false],[60.5,false]]){
  const v=input();v.row.catalog.items[0].options[0].chance=chance;assert.equal(Boolean(parseRefineCatalog(v.row.catalog)),ok,String(chance));
 }
});
for(const [name,change] of [
 ['stale generation',v=>v.row.catalog.inventoryGeneration='9'],['stale revision',v=>v.state.revision=21],
 ['stale timestamp',v=>v.row.ageMs=15001],['future timestamp',v=>v.row.ageMs=-1],
 ['wrong account',v=>v.row.catalog.accountId=9],['offline',v=>v.live.resident=false],
 ['owner conflict',v=>v.state.controlOwner='CLIENT'],['unsafe uint64',v=>v.row.catalog.revision='9007199254740993'],
 ['slot replaced',v=>v.model.inventory[0].itemId=1202],['refine changed',v=>v.model.inventory[0].refine=9],
 ['missing inventory row',v=>v.model.inventory.pop()]])test(name,()=>{const v=input();change(v);assert.equal(refineSnapshot(v).consistent,false);});
test('same itemId preserves exact slot; stale option and injected cost rejected',()=>{
 const s=snapshot();const p=refinePayload(s,s.items[1],s.items[1].options[0],false,s.services[0],commandId);assert.equal(p.inventoryIndex,3);
 assert.throws(()=>validateRefineIntent(s,{...p,inventoryGeneration:9}));assert.throws(()=>validateRefineIntent(s,{...p,expectedRevision:19}));
 assert.throws(()=>validateRefineIntent(s,{...p,costType:9}));assert.throws(()=>validateRefineIntent(s,{...p,zeny:0}));
});
test('blessing eligibility is Native data',()=>{const s=snapshot();s.items[0].options[0].blessingEligible=false;
 assert.throws(()=>refinePayload(s,s.items[0],s.items[0].options[0],true,s.services[0],commandId));
 assert.equal(refinePayload(s,s.items[0],s.items[0].options[0],false,s.services[0],commandId).useBlessing,false);});
for(const outcome of ['SUCCESS','FAILURE','DOWNGRADE','BREAK','PRESERVED'])test(`receipt + inventory + Zeny ${outcome}`,()=>{
 const r=receipt(outcome);assert.ok(parseRefineReceipt(r));const s=refineSnapshot(afterInput(r));assert.ok(refineReadbackReady(s,r,pending()));
 assert.equal(refineReadbackReady({...s,zeny:999},r,pending()),false);assert.equal(refineReadbackReady(snapshot(),r,pending()),false);
 assert.equal(refineReadbackReady(s,{...r,inventoryIndex:3},pending()),false);
});
test('read model uses account-scoped SELECT and fails closed without schema',async()=>{
 let calls=[];const v=input();const deps={readState:async()=>v.state,readLive:async()=>v.live,readModel:async()=>v.model,maxAgeMs:15000,
 sql:async q=>{calls.push(q);return q.includes('information_schema')?'1\t1':`20\t10\t${Buffer.from(JSON.stringify(v.row.catalog)).toString('hex')}\t0`;}};
 assert.equal((await readRefineSnapshot({accountId:8,characterId:7},deps)).consistent,true);
 assert.match(calls[1],/char_id=7 AND account_id=8/);
 assert.equal((await readRefineSnapshot({accountId:8,characterId:7},{...deps,sql:async()=>'0\t1'})).consistent,false);
});

test('Hub Refine service must be present in the current Native projection',async()=>{
 const v=input();v.live.map='g8l_hub';
 const service={npcName:'G8L_HubRefine',targetMap:'g8l_hub',displayName:'Sindri and Brok'};
 v.row.catalog.services=[service];
 const deps={readState:async()=>v.state,readLive:async()=>v.live,readModel:async()=>v.model,maxAgeMs:15000,
 sql:async q=>q.includes('information_schema')?'1\t1':`20\t10\t${Buffer.from(JSON.stringify(v.row.catalog)).toString('hex')}\t0`};
 const account={accountId:8,characterId:7};
 const s=await readRefineSnapshot(account,deps);assert.deepEqual(s.services,[service]);
 assert.equal(refinePayload(s,s.items[0],s.items[0].options[0],false,s.services[0],commandId).npcName,'G8L_HubRefine');
 for(const services of [undefined,[],[{...service,npcName:'Hollgrehenn'}],[{...service,targetMap:'prt_in'}]]){
   v.row.catalog.services=services;assert.deepEqual((await readRefineSnapshot(account,deps)).services,[]);
 }
});
function harness(mode='SUCCESS',store=storage()) {
 let posts=0,polled=0,done=false;const states=[];
 const c=new RefineController({storage:store,newId:()=>commandId,wait:async()=>{},update:s=>states.push(s),request:async(path,options)=>{
  if(path==='/api/refine')return done?refineSnapshot(afterInput(receipt(mode))):snapshot();
  if(options?.method==='POST'){posts++;return {command:{status:'QUEUED'}};}
  polled++;if(polled===1)return {command:{commandId,action:'service_refine_item',status:'ACCEPTED'}};
  if(mode==='UNKNOWN')return {command:{commandId,action:'service_refine_item',status:'ACCEPTED',reasonCode:'REFINE_RESULT_UNKNOWN'}};
  done=true;return {command:{commandId,action:'service_refine_item',status:'CONFIRMED',resultingRevision:23,receipt:receipt(mode)}};
 }});return {c,store,states,posts:()=>posts};
}
test('double submit one POST; queued never confirms',async()=>{const h=harness();await h.c.resume();const s=h.c.snapshot;h.c.select(s.items[0],s.items[0].options[0],false,s.services[0]);
 await Promise.all([h.c.submit(),h.c.submit()]);assert.equal(h.posts(),1);assert.ok(h.states.includes('WAITING_CONFIRMATION'));assert.equal(h.c.state,'CONFIRMED');});
test('refresh pending queries same commandId without POST',async()=>{const h=harness();h.store.setItem('refine-pending-7',JSON.stringify(pending()));await h.c.resume();assert.equal(h.posts(),0);assert.equal(h.c.state,'CONFIRMED');});
test('unknown blocks new transaction and retains pending',async()=>{const h=harness('UNKNOWN');h.store.setItem('refine-pending-7',JSON.stringify(pending()));await h.c.resume();assert.equal(h.c.state,'UNCERTAIN');assert.equal(await h.c.submit(),false);assert.ok(h.store.getItem('refine-pending-7'));});
test('receipt with stale readback remains reconciling',async()=>{const h=harness();h.c.request=async path=>path==='/api/refine'?snapshot():{command:{commandId,action:'service_refine_item',status:'CONFIRMED',resultingRevision:23,receipt:receipt()}};
 h.store.setItem('refine-pending-7',JSON.stringify(pending()));await h.c.resume();assert.equal(h.c.state,'RECONCILING');assert.ok(h.c.pending);});
test('NO_BROWSER_RNG and Dashboard integration canaries',()=>{
 for(const file of ['refine-ui.mjs','refine-frozen-ui.mjs','refine-session.mjs','refine-contract.mjs','ore-exchange-session.mjs'])assert.doesNotMatch(readFileSync(new URL(`../ops/ro-stack/dashboard/${file}`,import.meta.url),'utf8'),/Math\.random\s*\(/);
 const source=readFileSync(new URL('../ops/ro-stack/dashboard.mjs',import.meta.url),'utf8').replaceAll('\r\n','\n');assert.match(source,/validateRefineIntent\(snapshot, body\)/);assert.match(source,/'service_refine_item' \? parseRefineReceipt :/);
 const html=readFileSync(new URL('../ops/ro-stack/dashboard/index.html',import.meta.url),'utf8');assert.match(html,/data-tab="refine"/);assert.match(html,/refine-ui.mjs/);
});

test('fresh pre-submit revision change prevents transmission',async()=>{
 const h=harness();await h.c.resume();const s=h.c.snapshot;h.c.select(s.items[0],s.items[0].options[0],false,s.services[0]);
 h.c.request=async()=>({...snapshot(),revision:21});assert.equal(await h.c.submit(),false);assert.equal(h.c.state,'REJECTED');assert.equal(h.posts(),0);
});
test('expired local selection requires refresh',async()=>{
 let time=0;const h=harness();h.c.now=()=>time;await h.c.resume();const s=h.c.snapshot;h.c.select(s.items[0],s.items[0].options[0],false,s.services[0]);time=15001;
 assert.equal(await h.c.submit(),false);assert.equal(h.posts(),0);
});
test('storage failure prevents POST',async()=>{
 const h=harness();await h.c.resume();const s=h.c.snapshot;h.c.select(s.items[0],s.items[0].options[0],false,s.services[0]);h.c.storage.setItem=()=>{throw Error('storage unavailable');};
 assert.equal(await h.c.submit(),false);assert.equal(h.posts(),0);assert.equal(h.c.state,'UNCERTAIN');
});
test('ambiguous network failure never retries POST',async()=>{
 const h=harness();await h.c.resume();const s=h.c.snapshot;h.c.select(s.items[0],s.items[0].options[0],false,s.services[0]);let posts=0;
 h.c.request=async(path,o)=>{if(o){posts++;throw Error('network');}return snapshot();};await h.c.submit();await h.c.submit();assert.equal(posts,1);assert.ok(h.c.pending);assert.equal(h.c.state,'UNCERTAIN');
});
test('malformed or mismatched receipt cannot confirm',()=>{
 const r=receipt();assert.equal(parseRefineReceipt({...r,refineLevelAfter:null}),null);assert.equal(parseRefineReceipt({...r,zenyAfter:'950'}),null);
 assert.equal(refineReadbackReady(refineSnapshot(afterInput(r)),r,{...pending(),costType:1}),false);
});
test('API auth, rollout and receipt wiring remain scoped',()=>{
 const source=readFileSync(new URL('../ops/ro-stack/dashboard.mjs',import.meta.url),'utf8').replaceAll('\r\n','\n');
 assert.equal((source.match(/'service_refine_item',/g)||[]).length,2);
 assert.match(source,/url.pathname === '\/api\/refine'[\s\S]{0,130}login_required/);
 assert.match(source,/c.char_id=\$\{charId\} AND s.account_id=\$\{Number\(account.accountId\)\}/);
});
