// Diagnostic characterization of the sealed candidate. No live requests.
import test from 'node:test';
import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
import {runInNewContext} from 'node:vm';
import {ServiceEntrySession} from '../ops/ro-stack/dashboard/service-entry-session.mjs';
import {ENTRY_COOLDOWN_MS} from '../ops/ro-stack/service-entry-admission.mjs';
test('characterization: automatic novice intent ignores locked quests and unsupported map',async()=>{
  const app=readFileSync(new URL('../ops/ro-stack/dashboard/app.js',import.meta.url),'utf8');
  const code=app.slice(app.indexOf('let autoFirstJobAttempt ='),app.indexOf('function renderOnboarding('));
  const calls=[];
  runInNewContext(code+`maybeAutoFirstJob({stage:0,complete:false,graduated:false,quests:[{status:'locked'}]},{id:150105,classId:0,map:'g8l_hub'});`,{
    performance:{now:()=>40000},api:(...args)=>{calls.push(args);return Promise.resolve({})}
  });
  assert.equal(calls.length,1);assert.equal(calls[0][0],'/api/onboarding/advance');
  // This proves intent, not the original server's specific 409 reason.
});
test('characterization: admission cooldown remains 8 seconds',()=>assert.equal(ENTRY_COOLDOWN_MS,8000));
test('characterization: rejected429 persists ID; reopen404 triggers existing same-ID replay',async()=>{
  const id='123e4567-e89b-42d3-a456-426614174000',m=new Map(),posts=[];
  const storage={getItem:k=>m.get(k)||null,setItem:(k,v)=>m.set(k,v),removeItem:k=>m.delete(k)};
  let firstPost=true,firstGet=true;
  const session=new ServiceEntrySession({storage,newId:()=>id,wait:async()=>{},attempts:1,request:async(path,options)=>{
    if(path.endsWith('/ownership'))return{ownership:{charId:7,owner:'SERVER_AGENT',ownershipState:'SERVER_AGENT',agentEnabled:true,revision:20}};
    if(path.endsWith('/controller'))return{};
    if(options?.method==='POST'){
      posts.push(JSON.parse(options.body));
      if(firstPost){firstPost=false;throw Object.assign(Error('SERVICE_ENTRY_COOLDOWN'),{status:429})}
      return{};
    }
    if(firstGet){firstGet=false;throw Object.assign(Error('command_not_found'),{status:404})}
    return{command:{charId:7,commandId:id,action:'service_enter',status:'QUEUED'}};
  }});
  await session.enter('MERCHANT',7,async()=>'ended');assert.equal(session.state,'ERROR');assert.equal(posts.length,1);
  assert.equal(JSON.parse(storage.getItem('service-entry-pending-7')).commandId,id);
  await session.enter('MERCHANT',7,async()=>'ended');assert.equal(posts.length,2);assert.deepEqual(posts[0],posts[1]);
  // Diagnostic evidence only. The new harness must stop and read back, never
  // exercise this reopen path after ambiguous admission in Production.
});
