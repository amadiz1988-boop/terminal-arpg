// fix6 independent-review regressions: real controller scopes, no runtime/network.
import test from 'node:test';
import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
import {runInNewContext} from 'node:vm';
import {RefineController} from '../ops/ro-stack/dashboard/refine-session.mjs';
import {MerchantController} from '../ops/ro-stack/dashboard/merchant-ui.mjs';
import {CardSynthesisController} from '../ops/ro-stack/dashboard/card-synthesis-session.mjs';
import {KafraController} from '../ops/ro-stack/dashboard/kafra-ui.mjs';
import {WorldTreeServiceController} from '../ops/ro-stack/dashboard/world-tree/core.mjs';
import {snapshot,syntheticTransfer,commandId} from './kafra-test-data.mjs';
import {kafraCommandPayload} from '../ops/ro-stack/dashboard/kafra-contract.mjs';
import {loadDashboardCore} from './lib/load-dashboard-core.mjs';
const src=name=>readFileSync(new URL('../ops/ro-stack/dashboard/'+name,import.meta.url),'utf8');
const ctx={setTimeout,clearTimeout};ctx.globalThis=ctx;loadDashboardCore({files: ['state-delta'], autoRequires: false, context: ctx});
const flush=async()=>{for(let n=0;n<12;n++)await new Promise(r=>setImmediate(r));};
const memory=()=>{const rows=new Map();return {rows,getItem:k=>rows.get(k)??null,setItem:(k,v)=>rows.set(k,v),removeItem:k=>rows.delete(k)};};
for(const [kind,Class]of [['refine',RefineController],['card-synthesis',CardSynthesisController],['kafra',KafraController],['merchant',MerchantController],['world-tree',WorldTreeServiceController]])test(`${kind}: reentry loads only current character pending while preserving previous persistent ID`,async()=>{
 const storage=memory(),old={charId:9,accountId:3,commandId},key=kind==='world-tree'?'world-tree-pending-test-9':`${kind}-pending-9`;
 storage.setItem(key,JSON.stringify(old));const c=new Class({storage,request:async()=>({charId:10,accountId:4}),service:{serviceId:'test',kind:'TEST'}});
 c.pending=old;c.detach();await(kind==='kafra'?c.open():c.resume());
 assert.equal(c.pending,null,'character B cannot inherit character A in-memory pending');assert.ok(storage.getItem(key),'A is still recoverable');
});
test('refine: detached refresh cannot emit into reopened scope',async()=>{
 let release;const events=[],c=new RefineController({storage:memory(),update:s=>events.push(s),request:()=>new Promise(r=>release=r)});
 const running=c.refresh();c.detach();c.snapshot={charId:10};release({charId:9});await running;assert.equal(c.snapshot.charId,10);assert.deepEqual(events,[]);
});
test('kafra: terminal observer cannot restore an obsolete busy=true after submit unwinds',async()=>{
 const before=snapshot(),intent=kafraCommandPayload(before,before.inventory[1],'DEPOSIT',2,commandId),data=syntheticTransfer(before,intent),bus=ctx.StateDelta.createCommandBus();
 let reads=0,release;const held=new Promise(resolve=>release=resolve);
 const final={commandId,charId:intent.charId,action:intent.action,status:'CONFIRMED',receipt:data.receipt,resultingRevision:data.receipt.resultingRevision};
 const c=new KafraController({storage:memory(),results:bus,newId:()=>commandId,
  update:state=>{if(state==='UNCERTAIN')queueMicrotask(()=>bus.deliver({command:final}));},
  request:async(path,options)=>options?.method==='POST'?{command:{...final,status:'ACCEPTED',reasonCode:'STORAGE_RESULT_UNKNOWN'}}:++reads===1?data.after:held});
 c.snapshot=before;await c.submit(before.inventory[1],'DEPOSIT',2);assert.equal(c.busy,true,'terminal observer owns busy while its readback is pending');assert.equal(reads,2);
 release(data.after);await flush();assert.equal(c.state,'CONFIRMED');assert.equal(c.pending,null);assert.equal(c.busy,false,'late observer must not relock finished UI');
});
for(const [file,start,fn,kind]of [
 ['refine-frozen-ui.mjs','export function mountRefine','mountRefine','REFINE'],
 ['card-synthesis-ui.mjs','export function mountCardSynthesis','mountCardSynthesis','CARD_SYNTHESIS'],
 ['world-tree/loader.mjs','export function openServices','mountWorldTreeServices','TEST']
])test(`${kind}: actual launcher suppresses rejected resume after close`,async()=>{
 let binding,reject,emits=0;class Controller{constructor(){this.generation=0;}listenWindows(){}detach(){this.generation++;}resume(){return new Promise((_,r)=>reject=r);}emit(){emits++;}pendingVerification(){emits++;}}
 const services=[{kind:'TEST',handlerId:'test'}],handlers={test:{HANDLER:{status:'READY'}}};
 const context={RefineController:Controller,CardSynthesisController:Controller,WorldTreeServiceController:Controller,
  registerServiceEntry:(k,b)=>binding=b,availability:()=> 'OPEN',WORLD_TREE_SERVICES:services,WORLD_TREE_HANDLERS:handlers,
  loadWorldTreeUi:async()=>({}),refineSurface:()=>({render(){}}),cardSynthesisSurface:()=>({render(){}}),serviceSurface:()=>({render(){}}),openSurface(){},closeSurface(){},loadStyle(){}};
 let text=src(file).slice(src(file).indexOf(start)).replaceAll('export function','function').replaceAll('export async function','async function').replace(/import\.meta\.url/g,JSON.stringify('file:///loader.mjs')).replace(/if \(typeof document[^\n]+\);/g,'');
 if(kind==='TEST')text+=`;globalThis.mounted=${fn}({loadUi:async()=>({})});`;else text+=`;${fn}();`;
 runInNewContext(text,context);if(context.mounted)await context.mounted;
 binding.mount({host:{},snapshot:{charId:9},isCurrent:()=>true});assert.equal(typeof reject,'function');binding.close();reject(Error('old read failed'));await flush();assert.equal(emits,0,'late catch must be scope guarded');
});
