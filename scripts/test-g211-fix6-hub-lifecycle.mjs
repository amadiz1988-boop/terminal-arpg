// G8L-211 fix6: command observers are view-scoped; leaving never cancels Native intent.
import test from 'node:test';
import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
import {runInNewContext} from 'node:vm';
import {ServiceEntrySession} from '../ops/ro-stack/dashboard/service-entry-session.mjs';
import {createHubReturn,hubReturnPendingKey} from '../ops/ro-stack/dashboard/world-tree-return.mjs';
import {createTeleportLock} from '../ops/ro-stack/dashboard/world-tree-teleport-lock.mjs';
import {loadDashboardCore} from './lib/load-dashboard-core.mjs';
const context={AbortController,setTimeout,clearTimeout};context.globalThis=context;
loadDashboardCore({files: ['state-delta'], autoRequires: false, context: context});
const flush=async()=>{for(let i=0;i<10;i++)await new Promise(resolve=>setImmediate(resolve));};
const within=async promise=>{let timer;try{return await Promise.race([promise,new Promise((_,reject)=>timer=setTimeout(()=>reject(Error('scope did not settle')),500))]);}finally{clearTimeout(timer);}};
const id='11111111-2222-4333-8444-555555555555';
const storage=()=>{const rows=new Map();return {rows,getItem:k=>rows.get(k)??null,setItem:(k,v)=>rows.set(k,v),removeItem:k=>rows.delete(k)};};
function busHarness(){const timers=new Map();let next=0;const bus=context.StateDelta.createCommandBus({setTimer:(fn,ms)=>{const k=++next;timers.set(k,{fn,ms});return k;},clearTimer:k=>timers.delete(k)});return {bus,timers,fire:()=>{for(const [k,{fn}]of [...timers]){timers.delete(k);fn();}}};}
const root=()=>({querySelectorAll:()=>[],addEventListener:()=>{}});
function entry(){
 const h=busHarness(),store=storage(),events=[],reads=[];globalThis.StateDelta={commands:h.bus};
 const c=new ServiceEntrySession({storage:store,newId:()=>id,update:(s,d)=>events.push([s,d]),request:async(path,options)=>{reads.push(path);
  if(path.endsWith('/ownership'))return {ownership:{charId:7,owner:'SERVER_AGENT',ownershipState:'SERVER_AGENT',agentEnabled:true,revision:4,agentMode:'PERSISTENT_IDLE'}};
  if(options?.method==='POST')return {command:{commandId:id,charId:7,action:'service_enter',status:'QUEUED'}};
  throw Error('unexpected read '+path);
 }});
 return {...h,c,store,events,reads};
}
for(const late of [false,true])test(`entry: detach ${late?'after':'before'} deadline removes waitJoin immediately`,async()=>{
 const h=entry(),running=h.c.enter('KAFRA',7,async()=> 'ended');await flush();assert.equal(h.bus.pending().length,1);
 if(late){h.fire();await flush();assert.equal(h.c.state,'CHECKING');assert.equal(h.timers.size,0);}
 const events=h.events.length,reads=h.reads.length;h.c.detach();assert.equal(h.bus.pending().length,0,'detach removes observer synchronously');assert.equal(await within(running),false);
 h.bus.deliver({command:{commandId:id,charId:7,action:'service_enter',status:'REJECTED',reasonCode:'DENIED'}});await flush();
 assert.equal(h.events.length,events);assert.equal(h.reads.length,reads);assert.equal(h.store.rows.size,1,'same persisted id survives');
});
test('entry: UNCERTAIN keeps same join until REJECTED, no additional read',async()=>{
 const h=entry(),running=h.c.enter('KAFRA',7,async()=> 'ended');await flush();
 h.bus.deliver({command:{commandId:id,charId:7,action:'service_enter',status:'ACCEPTED',reasonCode:'SERVICE_ENTRY_RESULT_UNKNOWN'}});await flush();
 assert.equal(h.bus.pending().length,1);assert.notEqual(h.c.state,'ERROR');
 h.bus.deliver({command:{commandId:id,charId:7,action:'service_enter',status:'REJECTED',reasonCode:'DENIED'}});
 assert.equal(await within(running),false);assert.equal(h.c.state,'ERROR');assert.equal(h.events.at(-1)[1],'DENIED');assert.equal(h.reads.length,2);
});
test('lock release aborts token signal; releasing unrelated holder does not cancel owner',()=>{
 const lock=createTeleportLock({root:root()}),token=lock.claim('entry');assert.ok(token.signal);lock.release('unrelated');assert.equal(token.signal.aborted,false);lock.release(token);assert.equal(token.signal.aborted,true);
});
function returning(){
 const h=busHarness(),store=storage(),lock=createTeleportLock({root:root()}),notes=[],overlay=[];
 let token;const claim=lock.claim;lock.claim=(...args)=>(token=claim(...args));
 const back=createHubReturn({storage:store,lock,results:h.bus,newId:()=>id,notify:(...args)=>notes.push(args),overlay:{show:s=>overlay.push(s),hide:()=>overlay.push('hide')},request:async(path)=>path==='/api/world-map-teleport'?{command:{commandId:id,charId:7,action:'world_map_teleport',status:'QUEUED'}}:{liveStatus:{fresh:true,map:'prontera'}}});
 return {...h,store,lock,back,notes,overlay,get token(){return token;}};
}
for(const cancel of ['detach','release'])test(`hub return: ${cancel} after deadline releases observer, retains id, no stale toast`,async()=>{
 const h=returning(),running=h.back.run(7);await flush();h.fire();await flush();assert.equal(h.bus.pending().length,1);const notes=h.notes.length;
 if(cancel==='detach'){assert.equal(typeof h.back.detach,'function');h.back.detach();}else h.lock.release(h.token);
 const result=await within(running);assert.equal(result.status,'CANCELLED');assert.equal(h.bus.pending().length,0);assert.equal(h.lock.held,false);assert.equal(h.notes.length,notes);assert.ok(h.store.getItem(hubReturnPendingKey(7)));
 h.bus.observe(7,'fields',{map:'g8l_hub',mode:'PERSISTENT_IDLE',rev:8});await flush();assert.equal(h.notes.length,notes);
});
test('entry actual launcher threads teleport token signal into enter',()=>{
 const src=readFileSync(new URL('../ops/ro-stack/dashboard/service-entry.mjs',import.meta.url),'utf8');assert.match(src,/signal:\s*serviceLock\?\.signal/);
});
test('hub actual pagehide and identity-reset lifecycle call detach',()=>{
 const src=readFileSync(new URL('../ops/ro-stack/dashboard/world-tree-return.mjs',import.meta.url),'utf8');
 let callbacks={};const fn=src.slice(src.indexOf('if (worldTreeReturn) {')).replace('if (worldTreeReturn) {','{');let detached=0;
 runInNewContext(fn,{worldTreeReturn:{detach:()=>detached++,busy:false},window:{addEventListener:(name,cb)=>callbacks[name]=cb},document:{querySelector:()=>null,querySelectorAll:()=>[]},teleportLock:{held:false}});
 for(const event of ['pagehide','merchant-scope-reset']){assert.equal(typeof callbacks[event],'function');callbacks[event]();}assert.equal(detached,2);
});
