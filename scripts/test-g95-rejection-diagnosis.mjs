// Diagnostic characterization of the sealed candidate. No live requests.
import test from 'node:test';
import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
import {runInNewContext} from 'node:vm';
import {ServiceEntrySession} from '../ops/ro-stack/dashboard/service-entry-session.mjs';
import {ENTRY_COOLDOWN_MS, createServiceEntryAdmission} from '../ops/ro-stack/service-entry-admission.mjs';
test('characterization: a real novice render, a stage-3 redraw and a character switch send 0 advance or graduate POSTs',()=>{
  const app=readFileSync(new URL('../ops/ro-stack/dashboard/app.js',import.meta.url),'utf8');
  const start=app.indexOf('function renderOnboarding(onboarding, character, running, live) {');
  const code=app.slice(start,app.indexOf('\nconst equipmentSlotBits',start));
  const posts=[];
  const node=()=>({textContent:'',hidden:false,dataset:{},className:'',classList:{add(){},toggle(){}},setAttribute(){},replaceChildren(){},append(){}});
  const context={performance:{now:()=>1000},api:(url,options)=>{posts.push([url,options?.method??'GET']);return Promise.resolve({});},
    resumeOnboarding(){},renderTaskActionLog(){},questStatusNames:{},mapNames:{},setCompletedQuestSource(){},sortQuestEntriesByStatus:rows=>rows,
    document:{querySelector:()=>({hidden:false}),querySelectorAll:()=>[],createElement:()=>node()},$:()=>node()};
  const {renderOnboarding}=runInNewContext(code+'\n({renderOnboarding})',context);
  const novice={classId:0,id:150105,charId:150105,map:'g8l_hub'};
  const onboarding={stage:0,complete:false,graduated:false,quests:[{id:'a',title:'報到',status:'locked'}]};
  renderOnboarding(onboarding,novice,false,{});
  renderOnboarding({...onboarding,stage:3},novice,false,{});
  renderOnboarding(onboarding,{...novice,id:150106,charId:150106},false,{});
  assert.deepEqual(posts.filter(([url])=>String(url).includes('/api/onboarding/')),[]);
});
// B2 (D31): the historical 8 s cooldown is retired. Current admission (service-entry-admission.mjs) is a 750 ms window of 8 requests
// per account; the window is a rate limit, never cooldown authority. Exercised through the real module with a fake clock.
test('admission: 8 requests per 750 ms window per account, then SERVICE_ENTRY_RATE_LIMIT; the window resets',async()=>{
  assert.equal(ENTRY_COOLDOWN_MS,750);
  class HttpError extends Error{constructor(status,code,seconds){super(code);this.status=status;this.retryAfter=seconds;}}
  let time=1000;const admission=createServiceEntryAdmission({HttpError,now:()=>time});
  const run=(n,accountId=1)=>admission.run({accountId,charId:7,commandId:'c'+n,payloadHash:'h'+n},async()=>n);
  for(let n=0;n<8;n+=1)assert.equal(await run(n),n);
  await assert.rejects(run(8),e=>e.status===429&&e.message==='SERVICE_ENTRY_RATE_LIMIT'&&e.retryAfter===1);
  assert.equal(await run(9,2),9,'another account has its own window');
  time+=749;await assert.rejects(run(10),e=>e.message==='SERVICE_ENTRY_RATE_LIMIT');
  time+=1;assert.equal(await run(11),11,'a new window after 750 ms');
});
test('characterization: rejected429 persists ID; reopen404 triggers existing same-ID replay',async()=>{
  const id='123e4567-e89b-42d3-a456-426614174000',m=new Map(),posts=[];
  const storage={getItem:k=>m.get(k)||null,setItem:(k,v)=>m.set(k,v),removeItem:k=>m.delete(k)};
  let firstPost=true,firstGet=true;const resends=[];
  const session=new ServiceEntrySession({storage,newId:()=>id,wait:async()=>{},attempts:1,request:async(path,options)=>{
    if(path.endsWith('/ownership'))return{ownership:{charId:7,owner:'SERVER_AGENT',ownershipState:'SERVER_AGENT',agentEnabled:true,revision:20}};
    if(path.endsWith('/controller'))return{};
    if(options?.method==='POST'){
      posts.push(JSON.parse(options.body));resends.push(options.headers?.['x-command-resend']??null);
      if(firstPost){firstPost=false;throw Object.assign(Error('SERVICE_ENTRY_COOLDOWN'),{status:429})}
      return{};
    }
    if(firstGet){firstGet=false;throw Object.assign(Error('command_not_found'),{status:404})}
    return{command:{charId:7,commandId:id,action:'service_enter',status:'QUEUED'}};
  }});
  await session.enter('MERCHANT',7,async()=>'ended');assert.equal(session.state,'ERROR');assert.equal(posts.length,1);
  assert.equal(JSON.parse(storage.getItem('service-entry-pending-7')).commandId,id);
  await session.enter('MERCHANT',7,async()=>'ended');assert.equal(posts.length,2);assert.deepEqual(posts[0],posts[1]);
  assert.deepEqual(resends,[null,'1'],'only the explicit second press replays, and it says it is a resend');
  // Diagnostic evidence only. The new harness must stop and read back, never
  // exercise this reopen path after ambiguous admission in Production.
});
