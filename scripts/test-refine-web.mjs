import test from 'node:test';
import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
const busContext={setTimeout,clearTimeout};busContext.globalThis=busContext;
loadDashboardCore({files: ['state-delta'], autoRequires: false, context: busContext});
const flush=async()=>{for(let n=0;n<10;n++)await new Promise(r=>setImmediate(r));};
import {parseRefineCatalog,refineSnapshot,refinePayload,validateRefineIntent,parseRefineReceipt,refineReadbackReady} from '../ops/ro-stack/dashboard/refine-contract.mjs';
import {RefineController} from '../ops/ro-stack/dashboard/refine-session.mjs';
import {ownershipActionsFrom} from '../ops/ro-stack/command-table.mjs';
import {AUCTION_ACTIONS} from '../ops/ro-stack/dashboard/auction-contract.mjs';
import {CHAT_ACTIONS} from '../ops/ro-stack/dashboard/public-chat-contract.mjs';
import {VOICE_ACTION} from '../ops/ro-stack/dashboard/voice-message-contract.mjs';
import {readRefineSnapshot} from '../ops/ro-stack/persistent-agent/refine-read-model.mjs';
import {input,receipt,afterInput,commandId} from './fixtures/refine.mjs';
import {loadDashboardCore} from './lib/load-dashboard-core.mjs';
const snapshot=()=>refineSnapshot(input());
const intent=()=>{const s=snapshot();return refinePayload(s,s.items[0],s.items[0].options[0],false,s.services[0],commandId);};
const pending=()=>({...intent(),charId:7,accountId:8});
const storage=()=>{const m=new Map();return {getItem:k=>m.get(k)||null,setItem:(k,v)=>m.set(k,v),removeItem:k=>m.delete(k)};};
test('Native options parsed without JS cost or legality tables',()=>{
 const v=input();assert.ok(parseRefineCatalog(v.row.catalog));assert.equal(snapshot().items[0].options[1].zeny,125);
 v.row.catalog.items[0].options[0].zeny='50';assert.equal(parseRefineCatalog(v.row.catalog),null);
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
 let posts=0,polled=0,done=false;const states=[],results=busContext.StateDelta.createCommandBus();
 const confirm=()=>setImmediate(()=>{if(mode!=='UNKNOWN'){done=true;results.deliver({command:{commandId,charId:7,action:'service_refine_item',status:'CONFIRMED',resultingRevision:23,receipt:receipt(mode)}});}});
 const c=new RefineController({storage:store,results,newId:()=>commandId,update:s=>states.push(s),request:async(path,options)=>{
  if(path==='/api/refine')return done?refineSnapshot(afterInput(receipt(mode))):snapshot();
  if(options?.method==='POST'){posts++;confirm();return {command:{commandId,charId:7,action:'service_refine_item',status:'QUEUED'}};}
  polled++;assert.equal(polled,1,'resume reads the command only once, then waits for push');
  confirm();
  return {command:{commandId,charId:7,action:'service_refine_item',status:'ACCEPTED',...(mode==='UNKNOWN'?{reasonCode:'REFINE_RESULT_UNKNOWN'}:{})}};
 }});return {c,store,states,results,posts:()=>posts};
}
test('double submit one POST; queued never confirms',async()=>{const h=harness();await h.c.resume();const s=h.c.snapshot;h.c.select(s.items[0],s.items[0].options[0],false,s.services[0]);
 await Promise.all([h.c.submit(),h.c.submit()]);assert.equal(h.posts(),1);assert.ok(h.states.includes('WAITING_CONFIRMATION'));assert.equal(h.c.state,'CONFIRMED');});
test('refresh pending queries same commandId without POST',async()=>{const h=harness();h.store.setItem('refine-pending-7',JSON.stringify(pending()));await h.c.resume();assert.equal(h.posts(),0);assert.equal(h.c.state,'CONFIRMED');});
test('unknown blocks new transaction and retains pending',async()=>{const h=harness('UNKNOWN');h.store.setItem('refine-pending-7',JSON.stringify(pending()));const running=h.c.resume();await flush();assert.equal(h.c.state,'UNCERTAIN');assert.equal(await h.c.submit(),false);assert.ok(h.store.getItem('refine-pending-7'));h.results.deliver({command:{commandId,charId:7,action:'service_refine_item',status:'REJECTED',reasonCode:'DENIED'}});await running;assert.equal(h.c.state,'REJECTED');});
test('receipt with stale readback remains reconciling',async()=>{const h=harness();h.c.request=async path=>path==='/api/refine'?snapshot():{command:{commandId,action:'service_refine_item',status:'CONFIRMED',resultingRevision:23,receipt:receipt()}};
 h.store.setItem('refine-pending-7',JSON.stringify(pending()));await h.c.resume();assert.equal(h.c.state,'RECONCILING');assert.ok(h.c.pending);});
test('fix26 ② r5 N4 (refine) → W-C-16/17: CONFIRMED receipt whose GET would be stale -> the window Native pushes finishes it without a readback',async()=>{
 const results=busContext.StateDelta.createCommandBus(),store=storage();let reads=0;
 const c=new RefineController({storage:store,results,newId:()=>commandId,request:async path=>{
  if(path==='/api/refine'){reads++;return reads>=3?refineSnapshot(afterInput(receipt())):snapshot();}
  return {command:{commandId,charId:7,action:'service_refine_item',status:'CONFIRMED',resultingRevision:23,receipt:receipt()}};}});
 const page=new EventTarget();c.listenWindows(page);
 store.setItem('refine-pending-7',JSON.stringify(pending()));
 const running=c.resume();await flush();
 // Native: the window of the committed state first, then the revision push (one relay chunk, service-window-push.mjs)
 page.dispatchEvent(new CustomEvent('native:service',{detail:{type:'service',serviceKind:'REFINE',window:refineSnapshot(afterInput(receipt()))}}));
 results.observe(7,'delta',{rev:23});await running;
 assert.equal(c.state,'CONFIRMED');assert.equal(reads,1,'only the opening read; no readback after the result');assert.equal(store.getItem('refine-pending-7'),null);
});
test('NO_BROWSER_RNG and Dashboard integration canaries',()=>{
 for(const file of ['refine-ui.mjs','refine-frozen-ui.mjs','refine-session.mjs','refine-contract.mjs'])assert.doesNotMatch(readFileSync(new URL(`../ops/ro-stack/dashboard/${file}`,import.meta.url),'utf8'),/Math\.random\s*\(/);
 const source=readFileSync(new URL('../ops/ro-stack/dashboard.mjs',import.meta.url),'utf8');assert.match(source,/validateRefineIntent\(snapshot, body\)/);assert.match(source,/parseRefineReceipt : parseMerchantReceipt/);
 const html=readFileSync(new URL('../ops/ro-stack/dashboard/index.html',import.meta.url),'utf8');assert.match(html,/data-tab="refine"/);assert.match(html,/refine-ui.mjs/);
});

test('fresh pre-submit revision change prevents transmission',async()=>{
 const h=harness();await h.c.resume();const s=h.c.snapshot;h.c.select(s.items[0],s.items[0].options[0],false,s.services[0]);
 h.c.request=async()=>({...snapshot(),revision:21});assert.equal(await h.c.submit(),false);assert.equal(h.c.state,'REJECTED');assert.equal(h.posts(),0);
});
test('a selection made 60 s after the window opened is read again and sent once; content that changed meanwhile is refused',async()=>{
 let time=0;const h=harness();h.c.now=()=>time;await h.c.resume();const s=h.c.snapshot;h.c.select(s.items[0],s.items[0].options[0],false,s.services[0]);time=60000;
 assert.equal(await h.c.submit(),true);assert.equal(h.posts(),1);assert.equal(h.c.state,'CONFIRMED');
 let later=0;const old=harness();old.c.now=()=>later;await old.c.resume();const o=old.c.snapshot;old.c.select(o.items[0],o.items[0].options[0],false,o.services[0]);later=60000;
 old.c.request=async()=>({...snapshot(),revision:21});assert.equal(await old.c.submit(),false);assert.equal(old.posts(),0);assert.equal(old.c.state,'REJECTED');
});
test('storage failure prevents POST',async()=>{
 const h=harness();await h.c.resume();const s=h.c.snapshot;h.c.select(s.items[0],s.items[0].options[0],false,s.services[0]);h.c.storage.setItem=()=>{throw Error('storage unavailable');};
 assert.equal(await h.c.submit(),false);assert.equal(h.posts(),0);assert.equal(h.c.state,'UNCERTAIN');
});
test('ambiguous network failure never retries POST',async()=>{
 const h=harness();await h.c.resume();const s=h.c.snapshot;h.c.select(s.items[0],s.items[0].options[0],false,s.services[0]);let posts=0;
 h.c.request=async(path,o)=>{if(o?.method==='POST'){posts++;throw Error('network');}return snapshot();};await h.c.submit();await h.c.submit();assert.equal(posts,1);assert.ok(h.c.pending);assert.equal(h.c.state,'UNCERTAIN');
});
test('malformed or mismatched receipt cannot confirm',()=>{
 const r=receipt();assert.equal(parseRefineReceipt({...r,refineLevelAfter:null}),null);assert.equal(parseRefineReceipt({...r,zenyAfter:'950'}),null);
 assert.equal(refineReadbackReady(refineSnapshot(afterInput(r)),r,{...pending(),costType:1}),false);
});
test('API auth, rollout and receipt wiring remain scoped',()=>{
 const source=readFileSync(new URL('../ops/ro-stack/dashboard.mjs',import.meta.url),'utf8');
 assert.match(source,/const ownershipActions = new Set\(ownershipActionsFrom\(/);
 const rollout=source.slice(source.indexOf('const rolloutGatedActions = new Set(['),source.indexOf('// CI-824-TW World Tree generated services'));
 assert.equal([...ownershipActionsFrom({AUCTION_ACTIONS,CHAT_ACTIONS,VOICE_ACTION})].filter(action=>action==='service_refine_item').length,1);
 assert.equal((rollout.match(/'service_refine_item',/g)||[]).length,1);
 assert.match(source,/url.pathname === '\/api\/refine'[\s\S]{0,130}login_required/);
 assert.match(source,/c.char_id=\$\{charId\} AND s.account_id=\$\{Number\(account.accountId\)\}/);
});
