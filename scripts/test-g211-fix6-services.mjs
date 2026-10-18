// G8L-211 fix6: real controllers + real command bus; no runtime, SQL or network.
import test from 'node:test';
import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
import {runInNewContext} from 'node:vm';
import {RefineController} from '../ops/ro-stack/dashboard/refine-session.mjs';
import {CardSynthesisController} from '../ops/ro-stack/dashboard/card-synthesis-session.mjs';
import {JobChangeSession} from '../ops/ro-stack/dashboard/job-change-session.mjs';
import {MerchantController} from '../ops/ro-stack/dashboard/merchant-ui.mjs';
import {KafraController} from '../ops/ro-stack/dashboard/kafra-ui.mjs';
import {WorldTreeServiceController} from '../ops/ro-stack/dashboard/world-tree/core.mjs';
import {refineSnapshot,refinePayload} from '../ops/ro-stack/dashboard/refine-contract.mjs';
import {input,receipt,afterInput,commandId as refineId} from './fixtures/refine.mjs';
import {snapshot as kafraSnapshot,commandId as kafraId,syntheticTransfer} from './kafra-test-data.mjs';
import {kafraCommandPayload} from '../ops/ro-stack/dashboard/kafra-contract.mjs';
const dash = new URL('../ops/ro-stack/dashboard/',import.meta.url);
const source = name => readFileSync(new URL(name,dash),'utf8');
const context={setTimeout,clearTimeout,AbortController}; context.globalThis=context;
runInNewContext(source('state-delta.js'),context);
const flush=async()=>{for(let i=0;i<12;i++)await new Promise(r=>setImmediate(r));};
const within=p=>Promise.race([p,new Promise((_,reject)=>setTimeout(()=>reject(Error('wait did not settle')),700).unref())]);
const memory=()=>{const rows=new Map();return {rows,getItem:k=>rows.get(k)??null,setItem:(k,v)=>rows.set(k,v),removeItem:k=>rows.delete(k)};};
const id='11111111-2222-4333-8444-555555555555';
const actions={refine:'service_refine_item',card:'service_card_synthesis',job:'service_job_change',merchant:'service_shop_buy',tree:'service_item_exchange'};
function harness(kind){
 const storage=memory(),bus=context.StateDelta.createCommandBus(),events=[],reads=[];
 globalThis.StateDelta={commands:bus};
 const pending={charId:9,accountId:3,commandId:id,action:actions[kind],operation:'BUY',expectedRevision:4,currentJob:6,nextJob:12};
 const row=(status,reasonCode=null)=>({commandId:id,charId:9,action:actions[kind],status,reasonCode});
 const unknown=row('ACCEPTED',kind==='refine'?'REFINE_RESULT_UNKNOWN':kind==='card'?'CARD_SYNTHESIS_RESULT_UNKNOWN':kind==='tree'?'SERVICE_ENTRY_RESULT_UNKNOWN':kind==='merchant'?'MERCHANT_RESULT_UNKNOWN':'JOB_CHANGE_RESULT_UNKNOWN');
 const request=async path=>{reads.push(path);if(path.includes('/commands/'))return {command:unknown};throw Error('unexpected '+path);};
 const options={request,storage,results:bus,update:(state)=>events.push(state)};
 let c;
 if(kind==='refine')c=new RefineController(options);
 if(kind==='card')c=new CardSynthesisController(options);
 if(kind==='job'){delete pending.operation;c=new JobChangeSession(options);storage.setItem('job-change-pending-9',JSON.stringify(pending));}
 if(kind==='merchant')c=new MerchantController(options);
 if(kind==='tree')c=new WorldTreeServiceController({...options,service:{serviceId:'test',kind:'TEST'},handler:{HANDLER:{action:actions.tree}}});
 c.pending=pending;c.snapshot={charId:9};
 const start=()=>kind==='job'?c.confirm({charId:9,accountId:3},12):c.checkResult(unknown);
 return {c,bus,events,storage,reads,row,start,pending};
}
for(const kind of Object.keys(actions))for(const terminal of ['REJECTED','CANCELLED'])test(`${kind}: UNCERTAIN continues same id to ${terminal}`,async()=>{
 const h=harness(kind);let done=false;const running=h.start();void running.then(()=>done=true);await flush();
 assert.ok(h.events.includes(kind==='job'||kind==='tree'?'PENDING_VERIFICATION':'UNCERTAIN'));
 assert.equal(done,false,'UNCERTAIN is not a tracking endpoint');
 assert.equal(h.bus.pending().length,1,'same id remains watched for reconnect');
 h.bus.deliver({command:{...h.row(terminal),reasonCode:terminal==='CANCELLED'?'RUNTIME_RESTARTED_RESULT_UNKNOWN':'DENIED'}});
 await within(running);assert.equal(h.c.pending,kind==='job'?h.pending:null);
 assert.equal(h.events.at(-1),terminal==='CANCELLED'?'CLOSED':'REJECTED');
 assert.equal(h.bus.pending().length,0);assert.ok(h.reads.every(p=>p.includes('/commands/')),'non-confirmed flow does not reread service');
});
for(const kind of Object.keys(actions))test(`${kind}: detach aborts observer and suppresses late side effects`,async()=>{
 const h=harness(kind),running=h.start();await flush();
 assert.equal(typeof h.c.detach,'function');assert.equal(h.bus.pending().length,1);
 const before=h.events.length;h.c.detach();await within(running);
 assert.equal(h.bus.pending().length,0,'unwatch old scope immediately');
 h.bus.deliver({command:h.row('REJECTED')});await flush();
 assert.equal(h.events.length,before);assert.ok(h.c.pending,'detach does not cancel Native intent');
});
test('refine: UNCERTAIN then CONFIRMED validates receipt once and finishes',async()=>{
 const bus=context.StateDelta.createCommandBus(),storage=memory();let reads=0;
 const s=refineSnapshot(input()),p={...refinePayload(s,s.items[0],s.items[0].options[0],false,s.services[0],refineId),charId:7,accountId:8};
 const r=receipt(),c=new RefineController({storage,results:bus,request:async()=>{reads++;return refineSnapshot(afterInput(r));}});c.pending=p;
 const running=c.checkResult({commandId:refineId,charId:7,action:p.action,status:'ACCEPTED',reasonCode:'REFINE_RESULT_UNKNOWN'});await flush();
 assert.equal(c.state,'UNCERTAIN');assert.equal(reads,0);
 bus.deliver({command:{commandId:refineId,charId:7,action:p.action,status:'CONFIRMED',resultingRevision:r.resultingRevision,receipt:r}});
 await within(running);assert.equal(c.state,'CONFIRMED');assert.equal(c.pending,null);assert.equal(reads,1);
});
test('refine: detached in-flight confirmation readback cannot finish or overwrite new scope',async()=>{
 const h=harness('refine');const s=refineSnapshot(input()),r=receipt();
 h.c.pending={...refinePayload(s,s.items[0],s.items[0].options[0],false,s.services[0],refineId),charId:7,accountId:8};
 let release;h.c.request=()=>new Promise(resolve=>release=resolve);
 const running=h.c.checkResult({commandId:refineId,charId:7,action:actions.refine,status:'CONFIRMED',resultingRevision:r.resultingRevision,receipt:r});await flush();
 assert.equal(typeof h.c.detach,'function');const before=h.events.length;h.c.detach();h.c.snapshot={charId:10};release(refineSnapshot(afterInput(r)));await within(running);
 assert.equal(h.c.snapshot.charId,10);assert.equal(h.events.length,before);assert.ok(h.c.pending);
});
function kafraHarness(){
 const bus=context.StateDelta.createCommandBus(),storage=memory(),before=kafraSnapshot();
 const intent=kafraCommandPayload(before,before.inventory[1],'DEPOSIT',2,kafraId),{after,receipt}=syntheticTransfer(before,intent);
 let reads=0,hold=null;const events=[];
 const c=new KafraController({results:bus,storage,update:s=>events.push(s),request:async()=>{reads++;return hold?await hold:after;}});c.pending=intent;c.snapshot=before;
 const row=(status,reasonCode=null)=>({commandId:kafraId,charId:intent.charId,action:intent.action,status,reasonCode,receipt:status==='CONFIRMED'?receipt:null,resultingRevision:receipt.resultingRevision});
 return {c,bus,events,row,reads:()=>reads,hold:p=>hold=p};
}
test('kafra: UNCERTAIN returns UI but busy does not discard later terminal',async()=>{
 const h=kafraHarness();await h.c.poll(h.row('ACCEPTED','STORAGE_RESULT_UNKNOWN'));
 assert.equal(h.c.state,'UNCERTAIN');assert.equal(h.reads(),1);h.c.busy=true;
 h.bus.deliver({command:h.row('CONFIRMED')});await flush();
 assert.equal(h.c.state,'CONFIRMED');assert.equal(h.c.pending,null);assert.equal(h.reads(),2);
});
test('kafra: detach aborts post-UNCERTAIN observer without clearing persisted intent',async()=>{
 const h=kafraHarness();await h.c.poll(h.row('ACCEPTED','STORAGE_RESULT_UNKNOWN'));assert.equal(h.bus.pending().length,1);
 assert.equal(typeof h.c.detach,'function');const before=h.events.length;h.c.detach();await flush();assert.equal(h.bus.pending().length,0);
 h.bus.deliver({command:h.row('CANCELLED','STORAGE_RESULT_UNKNOWN')});await flush();assert.equal(h.events.length,before);assert.ok(h.c.pending);
});
// Execute actual launcher close bindings, rather than merely checking that detach exists.
for(const [file,start,fn,kind] of [
 ['refine-frozen-ui.mjs','export function mountRefine','mountRefine','REFINE'],
 ['card-synthesis-ui.mjs','export function mountCardSynthesis','mountCardSynthesis','CARD_SYNTHESIS'],
 ['job-change-ui.mjs','export function mountJobChange','mountJobChange','JOB_CHANGE'],
 ['kafra-surface.mjs','export function mountKafra','mountKafra','KAFRA'],
 ['merchant-frozen-ui.mjs','export function mountMerchant','mountMerchant','MERCHANT']
])test(`${kind}: actual launcher close calls detach`,()=>{
 let binding,detached=0;class Controller{detach(){detached++;}}
 const ctx={registerServiceEntry:(k,b)=>{assert.equal(k,kind);binding=b;},RefineController:Controller,CardSynthesisController:Controller,JobChangeSession:Controller,KafraController:Controller,MerchantController:Controller,
 serviceRequest:async()=>{},closeSurface:()=>{},document:{querySelector:()=>({})},window:{addEventListener:()=>{}},fetch:()=>Promise.resolve({ok:true,json:()=>({})})};
 let text=source(file).slice(source(file).indexOf(start)).replace('export function','function');
 text=text.replace(/if \(typeof document[^\n]+/g,'');runInNewContext(text+`;${fn}();`,ctx);binding.close();assert.equal(detached,1);
});
