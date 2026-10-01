import test from 'node:test';
import assert from 'node:assert/strict';
import {AcceptanceBarrier,assertAcceptanceIdentity,sanitize} from './lib/g95-acceptance-harness.mjs';
import {ServiceEntrySession} from '../ops/ro-stack/dashboard/service-entry-session.mjs';
const id='123e4567-e89b-42d3-a456-426614174000';
const identity={isTest:true,canLogin:true,groupId:0,accountId:1,charId:2,onboarding:{complete:true},restorable:true};
test('onboarding prerequisite permits only existing eligible test players',()=>{
 assert.equal(assertAcceptanceIdentity(identity),identity);
 for(const delta of [{isTest:false},{canLogin:false},{groupId:99},{restorable:false},{onboarding:{}},{onboarding:{complete:false,graduated:false}},{charId:0}])assert.throws(()=>assertAcceptanceIdentity({...identity,...delta}));
});
test('terminal receipt plus readback precede full8000ms barrier',async()=>{
 let time=4000;const waits=[];const b=new AcceptanceBarrier({now:()=>time,wait:async ms=>{waits.push(ms);time+=ms}});
 b.begin(id);await assert.rejects(()=>b.beforeAction(),/OPERATION_IN_FLIGHT/);
 const c={commandId:id,charId:2,status:'CONFIRMED',resultingRevision:20,receipt:{status:'CONFIRMED',commandId:id}};
 assert.throws(()=>b.observeTerminal(c,{charId:2,revision:19,verified:true}),/STALE/);
 b.observeTerminal(c,{charId:2,revision:20,verified:true});time+=50;await b.beforeAction();assert.deepEqual(waits,[7950]);assert.equal(time,12000);
});
for(const reason of ['HTTP_429','HTTP_404','TIMEOUT','AMBIGUOUS'])test(reason+' permanently stops sweep and queries only same ID',async()=>{
 const b=new AcceptanceBarrier();b.begin(id);b.halt(reason);const queries=[];
 await b.reconcile(async i=>{queries.push(i);return {status:'CONFIRMED'}});assert.deepEqual(queries,[id]);
 await assert.rejects(()=>b.beforeAction(),/SWEEP_STOPPED/);assert.throws(()=>b.begin(id),/SWEEP_STOPPED/);
});
test('secrets are redacted recursively without dropping status evidence',()=>{
 const s=sanitize({status:429,token:'secret',nested:{Authorization:'Bearer aaa',cookie:'x',password:'p'},list:[{commandId:id}]});
 assert.equal(s.status,429);assert.equal(s.token,'[REDACTED]');assert.equal(s.nested.password,'[REDACTED]');assert.equal(s.list[0].commandId,id);
});
test('real service entry same-tab in-flight double call sends one POST',async()=>{
 let release;const gate=new Promise(r=>release=r),posts=[];
 const mem=new Map();const storage={getItem:k=>mem.get(k)??null,setItem:(k,v)=>mem.set(k,v),removeItem:k=>mem.delete(k)};
 const s=new ServiceEntrySession({storage,newId:()=>id,wait:async()=>{},attempts:1,request:async(path,o)=>{
 if(path.endsWith('/ownership'))return {ownership:{charId:2,owner:'SERVER_AGENT',ownershipState:'SERVER_AGENT',agentEnabled:true,revision:20}};
 if(o?.method==='POST'){posts.push(o.body);await gate;return{}};
 return{command:{commandId:id,status:'QUEUED'}};
 }});
 const first=s.enter('MERCHANT',2,async()=>'ended');await new Promise(r=>setImmediate(r));
 const second=s.enter('MERCHANT',2,async()=>'ended');release();await Promise.all([first,second]);assert.equal(posts.length,1);
});
