import test from 'node:test';
import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
import {execFileSync} from 'node:child_process';
import vm from 'node:vm';
import {ServiceEntrySession} from '../ops/ro-stack/dashboard/service-entry-session.mjs';

// The isolated-index runner reads exact staged blobs; a normal checkout reads its files.
const source = path => process.env.G90_TEST_SOURCE_REF
  ? execFileSync('git',['show',`${process.env.G90_TEST_SOURCE_REF}:${path}`],{
    cwd:process.env.G90_TEST_SOURCE_ROOT,encoding:'utf8',maxBuffer:8*1024*1024})
  : readFileSync(new URL('../'+path,import.meta.url),'utf8');
const storage=()=>{const values=new Map();return {getItem:k=>values.get(k)??null,
  setItem:(k,v)=>values.set(k,v),removeItem:k=>values.delete(k)};};
const commandId='123e4567-e89b-42d3-a456-426614174000';
const createCommandBus=vm.runInNewContext(source('ops/ro-stack/dashboard/state-delta.js')
  + '; StateDelta.createCommandBus',{setTimeout,clearTimeout,AbortController});
function entryFixture(kind='MERCHANT') {
  const calls=[],events=[],saved=storage(),charId=7,map='g8l_hub';
  const receipt={operation:'SERVICE_ENTER',status:'CONFIRMED',commandId,serviceKind:kind,
    npcName:'G8L_HubMerchant',targetMap:map,originMap:map,x:100,y:100,
    travelMode:'HUB_DIRECT',entryMode:'SAME_MAP',ready:true,resultingRevision:21};
  const command={charId,commandId,action:'service_enter',status:'CONFIRMED',resultingRevision:21,receipt};
  const snapshot={charId,revision:21,consistent:true,available:true,map,
    [kind==='MERCHANT'?'shops':'services']:[{npcName:receipt.npcName,targetMap:map,buy:[]}]};
  const controller={charId,revision:21,available:true,controller:'SERVER_AGENT',ownershipState:'SERVER_AGENT',agentEnabled:true,
    liveStatus:{fresh:true,resident:true,revision:21,map,x:100,y:100}};
  let plays=0;
  const bus=createCommandBus();globalThis.StateDelta={commands:bus};
  const session=new ServiceEntrySession({storage:saved,newId:()=>commandId,
    update:(state,detail)=>events.push({state,detail}),request:async(path,options)=>{
      calls.push({path,method:options?.method??'GET'});
      if(path.endsWith('/controller'))return controller;
      if(path.endsWith('/ownership'))return {ownership:{charId,owner:'SERVER_AGENT',ownershipState:'SERVER_AGENT',agentEnabled:true,revision:20}};
      if(options?.method==='POST'){
        bus.observe(charId,'full',{rev:21,map,mode:'PERSISTENT_IDLE'});bus.deliver({command});
        return {command:{charId,commandId,action:'service_enter',status:'QUEUED'}};
      }
      if(path.includes('/commands/'))return {command};
      return snapshot;
    }});
  return {session,calls,events,saved,snapshot,play:async()=>{plays++;return 'ended';},get plays(){return plays;}};
}
test('merchant entry uses state-only reads and accepted READY receipt gating',async()=>{
  const h=entryFixture();assert.equal(await h.session.enter('MERCHANT',7,h.play),true);
  assert.equal(h.plays,0);assert.equal(h.events[0].state,'TRANSITION');
  assert.equal(h.events.at(-1).detail.receipt.commandId,commandId);
  // PR #372: a new entry opens from the CONFIRMED receipt and the pushed live fields. The service list is read
  // once when the window opens, so READY carries no snapshot and this entry reads no merchant endpoint.
  assert.equal(h.events.at(-1).detail.snapshot,undefined);
  assert.equal(h.events.at(-1).state,'READY');
  assert.deepEqual(h.calls.filter(c=>c.path.startsWith('/api/merchant')).map(c=>c.path),[]);
  assert.equal(h.calls.filter(c=>c.path.includes('/commands/')).length,0,'new intent waits for push, not command GET');
  assert.equal(h.calls.filter(c=>c.method==='POST').length,1);
  assert.equal(h.saved.getItem('service-entry-pending-7'),null);
  assert.ok(h.saved.getItem('service-entry-ready-7'));
});
test('settled merchant restore revalidates the same command without POST or film',async()=>{
  const h=entryFixture();await h.session.enter('MERCHANT',7,h.play);h.calls.length=0;
  assert.equal(await h.session.enter('MERCHANT',7,h.play,{restore:true}),true);
  assert.equal(h.plays,0);assert.equal(h.calls.some(c=>c.method==='POST'),false);
  assert.ok(h.calls.some(c=>c.path.endsWith('/commands/'+commandId)));
  assert.equal(h.events.at(-1).detail.mediaResult,'restored');
});
test('refine entry endpoint is unchanged by merchant state projection',async()=>{
  // The merchant list projection never leaks into refine: a new refine entry also reads no service endpoint.
  const h=entryFixture('REFINE');assert.equal(await h.session.enter('REFINE',7,h.play),true);
  assert.equal(h.events.at(-1).state,'READY');
  assert.equal(h.events.at(-1).detail.snapshot,undefined);
  assert.deepEqual(h.calls.filter(c=>c.path.startsWith('/api/refine')).map(c=>c.path),[]);
  assert.deepEqual(h.calls.filter(c=>c.path.startsWith('/api/merchant')).map(c=>c.path),[]);
});
test('accepted READY mount resumes verified state and ignores stale callbacks',async()=>{
  let registered,instance,current=true,opened=0,closed=0;
  const listeners=new Map(),resumes=[];
  class Controller {
    constructor(){instance=this;this.snapshot=null;}
    resume(snapshot){resumes.push(snapshot);return Promise.resolve();}
    detach(){this.detached=true;}
    reset(){this.resetCalled=true;}
  }
  const code=source('ops/ro-stack/dashboard/merchant-frozen-ui.mjs').split('export function mountMerchant(){')[1];
  assert.ok(code);
  vm.runInNewContext('function mountMerchant(){'+code+'\nmountMerchant();',{
    MerchantController:Controller,window:{addEventListener:(key,fn)=>listeners.set(key,fn)},
    registerServiceEntry:(kind,entry)=>{assert.equal(kind,'MERCHANT');registered=entry;},
    merchantSurface:()=>({isConnected:true,render(){},querySelector:()=>({})}),
    openSurface:()=>opened++,closeSurface:()=>closed++,takeWish:()=>false,
  });
  assert.equal(registered.preview,true); // G8L-197 main keeps the preview mount
  const fresh={charId:7,consistent:true};current=false;
  assert.equal(registered.mount({host:{},snapshot:fresh,isCurrent:()=>current}),undefined);
  assert.equal(opened,0);assert.deepEqual(resumes,[]);current=true;
  await registered.mount({host:{},snapshot:fresh,isCurrent:()=>current});
  assert.equal(opened,1);
  assert.equal(resumes.length,1);assert.equal(resumes[0],fresh);
  listeners.get('merchant-scope-reset')();assert.equal(instance.resetCalled,true);
  current=false;registered.close();
  assert.equal(registered.mount({host:{},snapshot:fresh,isCurrent:()=>current}),undefined);
  assert.equal(instance.detached,true);assert.equal(closed,1);assert.equal(resumes.length,1);
});
