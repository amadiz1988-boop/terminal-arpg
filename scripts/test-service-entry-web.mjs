import {AUCTION_ACTIONS} from '../ops/ro-stack/dashboard/auction-contract.mjs';
import {isGachaAction} from '../ops/ro-stack/gacha-transaction.mjs';
import {assertG95AppIdentity} from './lib/g95-app-pin.mjs';
import test from 'node:test';
import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
import {execFileSync} from 'node:child_process';
import {runInNewContext} from 'node:vm';
import {ServiceEntrySession} from '../ops/ro-stack/dashboard/service-entry-session.mjs';
import {serviceEntryPayload, parseServiceEntryReceipt, serviceEntryReady} from '../ops/ro-stack/dashboard/service-entry-contract.mjs';
import {createWorldTreeServer} from '../ops/ro-stack/dashboard/world-tree/server.mjs';
import {createServiceMedia, HEIMDALL_ASSETS, LEGACY_HEIMDALL_ASSETS, pickServiceFilm} from '../ops/ro-stack/dashboard/service-entry-heimdall.mjs';
// G8L-86: service entry plays the Heim-Musk-dall films (random ending per transfer).
const MUSK_FILMS = [...Object.values(HEIMDALL_ASSETS.videos), ...Object.values(HEIMDALL_ASSETS.wideVideos)].map(a => a.url);
const SERVICE_FILM = HEIMDALL_ASSETS.videos.stern.url;
import {serveServiceEntryMedia} from '../ops/ro-stack/dashboard/service-entry-media-http.mjs';
const commandId='123e4567-e89b-42d3-a456-426614174000';
const body={action:'service_enter',commandId,expectedRevision:20,serviceKind:'MERCHANT'};
const intent={charId:7,...body};
const receipt={operation:'SERVICE_ENTER',status:'CONFIRMED',commandId,serviceKind:'MERCHANT',npcName:'Tool Dealer',targetMap:'prt_in',x:126,y:76,travelMode:'TELEPORT',ready:true,resultingRevision:21};
const command={charId:7,commandId,action:'service_enter',status:'CONFIRMED',resultingRevision:21,receipt};
const snapshot={charId:7,revision:21,consistent:true,available:true,map:'prt_in',shops:[{npcName:'Tool Dealer',targetMap:'prt_in'}]};
const controller={charId:7,available:true,controller:'SERVER_AGENT',ownershipState:'SERVER_AGENT',agentEnabled:true,revision:21,liveStatus:{fresh:true,resident:true,revision:21,map:'prt_in',x:126,y:76}};
const store=()=>{const m=new Map();return {getItem:k=>m.get(k)||null,setItem:(k,v)=>m.set(k,v),removeItem:k=>m.delete(k)};};
const deferred=()=>{let resolve;const promise=new Promise(r=>resolve=r);return {promise,resolve};};
const flush=()=>new Promise(r=>setImmediate(r));
function fixture(overrides={}) {
  const events=[],requests=[],storage=overrides.storage||store();
  const request=async(path,options)=>{
    requests.push({path,options});
    if(overrides.request){const r=await overrides.request(path,options);if(r!==undefined)return r;}
    if(path.endsWith('/controller'))return controller;
    if(path.endsWith('/ownership'))return {ownership:{charId:7,owner:'SERVER_AGENT',ownershipState:'SERVER_AGENT',agentEnabled:true,revision:20}};
    if(options?.method==='POST')return {command:{...command,status:'QUEUED',receipt:null}};
    if(path.includes('/commands/'))return {command};
    return snapshot;
  };
  const session=new ServiceEntrySession({request,storage,newId:()=>commandId,wait:async()=>{},attempts:3,update:(state,detail)=>events.push({state,detail}),...overrides,request});
  return {session,events,requests,storage,posts:()=>requests.filter(r=>r.options?.method==='POST')};
}

for(const kind of ['MERCHANT','REFINE','KAFRA','CARD_SYNTHESIS','JOB_CHANGE','AUCTION']){
  test(`G8L-227 F1: ${kind} enters during persistent supply and combat without stop or supply polling`,async()=>{
    const npcName=kind==='AUCTION'?'G8L_HubAuction':kind==='JOB_CHANGE'?'G8L_HubJobChange':'FixtureService';
    const hubController={...controller,liveStatus:{...controller.liveStatus,map:'g8l_hub',supplyPhase:'BUY_SUPPLIES',inCombat:true,targetId:123}};
    const hubReceipt={...receipt,serviceKind:kind,npcName,targetMap:'g8l_hub',originMap:'g8l_hub',entryMode:'SAME_MAP',travelMode:'ALREADY_NEAR'};
    const hubSnapshot={...snapshot,map:'g8l_hub',shops:[{npcName,targetMap:'g8l_hub'}],services:[{npcName,targetMap:'g8l_hub'}],service:{npc:npcName,map:'g8l_hub'}};
    let waits=0,films=0;
    const f=fixture({wait:async()=>{waits++;},request:async(path,options)=>{
      if(path==='/api/automation')throw Error('supply must be interrupted by service_enter');
      if(path.endsWith('/ownership'))return {ownership:{charId:7,owner:'SERVER_AGENT',ownershipState:'SERVER_AGENT',agentEnabled:true,revision:20,agentMode:'AUTO_FARM_SUPPLY'}};
      if(path.endsWith('/controller'))return hubController;
      if(options?.method==='POST')return {};
      if(path.includes('/commands/'))return {command:{...command,receipt:hubReceipt}};
      return hubSnapshot;
    }});
    assert.equal(await f.session.enter(kind,7,async()=>{films++;return 'ended';}),true);
    assert.equal(f.session.state,'READY');assert.equal(waits,0);assert.equal(films,0);
    assert.equal(f.posts().length,1);assert.equal(f.posts()[0].path,'/api/ro/agents/7/ownership/commands');
    assert.equal(JSON.parse(f.posts()[0].options.body).serviceKind,kind);
    assert.equal(f.requests.some(r=>r.path==='/api/automation'),false);
  });
}

test('G8L-227 F1: cross-map supply submits service_enter immediately and still requires receipt and arrival',async()=>{
  let waits=0,films=0;
  const f=fixture({wait:async()=>{waits++;},request:async path=>{
    if(path==='/api/automation')throw Error('unexpected stop');
    if(path.endsWith('/controller'))return {...controller,liveStatus:{...controller.liveStatus,supplyPhase:'BUY_SUPPLIES',inCombat:true}};
  }});
  assert.equal(await f.session.enter('MERCHANT',7,async()=>{films++;return 'ended';}),true);
  assert.equal(waits,0);assert.equal(films,1);assert.equal(f.posts().length,1);
  assert.equal(f.events.at(-1).state,'READY');
});
test('strict intent carries only serviceKind to Native; rejects client routing and invalid identity',()=>{
  assert.deepEqual(serviceEntryPayload(body),{serviceKind:'MERCHANT'});
  for(const extra of [{npcName:'x'},{targetMap:'prontera'},{x:1},{route:[]},{serviceKind:'FARM'},{commandId:''},{expectedRevision:'20'}])
    assert.throws(()=>serviceEntryPayload({...body,...extra}));
});
test('receipt rejects unknown readiness, mode, unsafe revision, wrong operation',()=>{
  assert.ok(parseServiceEntryReceipt(receipt));
  for(const change of [{ready:false},{status:'ACCEPTED'},{travelMode:'CLIENT_MOVE'},{resultingRevision:2**54},{x:-1},{operation:'BUY'}])
    assert.equal(parseServiceEntryReceipt({...receipt,...change}),null);
});
for(const serviceKind of ['MERCHANT','REFINE','KAFRA'])for(const travelMode of ['TELEPORT','WALK_FALLBACK','ALREADY_NEAR']) {
  test(`${serviceKind} accepts authoritative ${travelMode} with matching fresh service`,()=>{
    const s={...snapshot,services:snapshot.shops,service:{npc:receipt.npcName,map:receipt.targetMap}};
    assert.equal(serviceEntryReady({...command,receipt:{...receipt,serviceKind,travelMode}},s,{...intent,serviceKind},controller),true);
  });
}
test('receipt identity, revision and destination readback all fail closed',()=>{
  for(const s of [{...snapshot,charId:8},{...snapshot,revision:20},{...snapshot,consistent:false},{...snapshot,available:false},{...snapshot,map:'prontera'},{...snapshot,shops:[]}])
    assert.equal(serviceEntryReady(command,s,intent,controller),false);
  for(const c of [{...command,status:'ACCEPTED'},{...command,charId:8},{...command,commandId:'other'},{...command,resultingRevision:22},{...command,receipt:{...receipt,serviceKind:'KAFRA'}}])
    assert.equal(serviceEntryReady(c,snapshot,intent,controller),false);
});
test('Native-ready Merchant and Refine accept normalized live coordinates, but never unready receipts',()=>{
  for(const serviceKind of ['MERCHANT','REFINE']) {
    const s={...snapshot,services:snapshot.shops};
    const c={...command,receipt:{...receipt,serviceKind}};
    const i={...intent,serviceKind};
    const normalized={...controller,liveStatus:{...controller.liveStatus,x:receipt.x,y:receipt.y+1}};
    assert.equal(serviceEntryReady(c,s,i,normalized),true);
    assert.equal(serviceEntryReady({...c,receipt:{...c.receipt,ready:false}},s,i,controller),false);
  }
});
test('authoritative arrival still requires current map, revision, freshness and owner',()=>{
  for(const change of [{map:'prontera'},{revision:20},{fresh:false},{resident:false}])
    assert.equal(serviceEntryReady(command,snapshot,intent,{...controller,liveStatus:{...controller.liveStatus,...change}}),false);
  assert.equal(serviceEntryReady(command,snapshot,intent,{...controller,controller:'CLIENT'}),false);
});
test('arrival first waits for ended film; rapid clicks submit once',async()=>{
  const media=deferred(),f=fixture();const run=f.session.enter('MERCHANT',7,()=>media.promise);
  assert.equal(await f.session.enter('MERCHANT',7,()=>Promise.resolve('ended')),false);
  await flush();assert.equal(f.session.state,'WAITING_MEDIA');assert.equal(f.posts().length,1);
  media.resolve('ended');await run;assert.equal(f.session.state,'READY');
  assert.deepEqual(JSON.parse(f.posts()[0].options.body),body);
});
test('media first stays loading until authoritative arrival; 202 is never ready',async()=>{
  const gate=deferred();let polls=0;
  const f=fixture({wait:()=>gate.promise,request:path=>path.includes('/commands/')&&polls++===0?{command:{...command,status:'ACCEPTED',receipt:null}}:undefined});
  const run=f.session.enter('MERCHANT',7,async()=>'ended');await flush();assert.equal(f.session.state,'WAITING_ARRIVAL');
  gate.resolve();await run;assert.equal(f.session.state,'READY');
});
test('stale arrival after film does not mount',async()=>{
  let reads=0;const f=fixture({request:path=>path==='/api/merchant?view=state'&&++reads>1?{...snapshot,map:'wrong'}:undefined});
  await f.session.enter('MERCHANT',7,async()=>'ended');assert.equal(f.session.state,'ERROR');
  assert.equal(f.events.some(e=>e.state==='READY'),false);
});
test('media failure never opens service and retry reuses the confirmed command',async()=>{
  const f=fixture();await f.session.enter('MERCHANT',7,async()=>'fallback');
  assert.equal(f.session.state,'ERROR');assert.equal(f.events.at(-1).detail,'SERVICE_ANIMATION_INCOMPLETE');
  assert.equal(f.events.some(e=>e.state==='READY'),false);
  await f.session.enter('MERCHANT',7,async()=>'ended');assert.equal(f.session.state,'READY');assert.equal(f.posts().length,1);
});
test('100 parallel mixed-service calls share a single pending entry and media run',async()=>{
  const media=deferred(),f=fixture();let films=0;
  const play=()=>{films++;return media.promise;};
  const run=f.session.enter('MERCHANT',7,play);
  const repeated=await Promise.all(Array.from({length:100},(_,i)=>f.session.enter(['MERCHANT','REFINE','KAFRA'][i%3],7,play)));
  await flush();assert.ok(repeated.every(x=>x===false));assert.equal(f.posts().length,1);assert.equal(films,1);
  media.resolve('ended');assert.equal(await run,true);
});
test('early authoritative rejection still waits for the started film and does not cancel Native',async()=>{
  const media=deferred(),f=fixture({request:path=>path.includes('/commands/')?{command:{...command,status:'REJECTED',reasonCode:'NO_ROUTE'}}:undefined});
  const run=f.session.enter('MERCHANT',7,()=>media.promise);await flush();
  assert.equal(f.session.busy,true);assert.equal(f.events.some(x=>x.state==='ERROR'),false);
  media.resolve('ended');await run;assert.equal(f.session.state,'ERROR');assert.equal(f.events.at(-1).detail,'NO_ROUTE');
  assert.equal(f.posts().length,1);
});
test('429 keeps identity because an identical request may already be queued',async()=>{
  const media=deferred(),f=fixture({request:(_p,o)=>{if(o?.method==='POST')throw Object.assign(Error('SERVICE_ENTRY_RATE_LIMITED'),{status:429});}});
  const run=f.session.enter('MERCHANT',7,()=>media.promise);await flush();
  assert.equal(f.session.busy,true);assert.equal(JSON.parse(f.storage.getItem('service-entry-pending-7')).commandId,commandId);
  media.resolve('ended');await run;assert.equal(f.session.state,'ERROR');assert.equal(f.posts().length,1);
  await f.session.enter('MERCHANT',7,async()=>'ended');assert.equal(f.session.state,'READY');assert.equal(f.posts().length,1);
});
test('failed arrival produces service error; explicit retry is a new intent after rejection',async()=>{
  let reject=true;const f=fixture({request:path=>path.includes('/commands/')&&reject?{command:{...command,status:'REJECTED',reasonCode:'NO_ROUTE'}}:undefined});
  await f.session.enter('MERCHANT',7,async()=>'ended');assert.equal(f.session.state,'ERROR');
  assert.equal(f.storage.getItem('service-entry-pending-7'),null);
  reject=false;await f.session.enter('MERCHANT',7,async()=>'ended');assert.equal(f.session.state,'READY');
});
test('lost POST response retains command ID; retry GET resolves without another POST',async()=>{
  let fail=true;const f=fixture({request:(_p,o)=>{if(fail&&o?.method==='POST'){fail=false;throw Error('network');}}});
  await f.session.enter('MERCHANT',7,async()=>'ended');assert.equal(f.session.state,'ERROR');
  await f.session.enter('MERCHANT',7,async()=>'ended');assert.equal(f.session.state,'READY');assert.equal(f.posts().length,1);
});
test('lost pre-admission POST replays same persisted ID and body once on 404',async()=>{
  const storage=store();storage.setItem('service-entry-pending-7',JSON.stringify(intent));let missing=true;
  const f=fixture({storage,request:path=>{if(path.includes('/commands/')&&missing){missing=false;throw Object.assign(Error('command_not_found'),{status:404});}}});
  await f.session.enter('MERCHANT',7,async()=>'ended');assert.equal(f.session.state,'READY');assert.equal(f.posts().length,1);
  assert.deepEqual(JSON.parse(f.posts()[0].options.body),body);
});
test('detached session never mounts or sends cancellation; restored session polls same ID',async()=>{
  const media=deferred(),f=fixture();const run=f.session.enter('MERCHANT',7,()=>media.promise);await flush();
  f.session.detach();media.resolve('ended');await run;assert.equal(f.events.some(e=>e.state==='READY'),false);
  const restored=fixture({storage:f.storage});await restored.session.enter('MERCHANT',7,async()=>'ended');
  assert.equal(restored.session.state,'READY');assert.equal(restored.posts().length,0);
  assert.ok([...f.requests,...restored.requests].every(r=>!r.options||JSON.parse(r.options.body).action==='service_enter'));
});
test('storage failure prevents POST, while stale admission permits refreshed retry',async()=>{
  const f=fixture({storage:{getItem:()=>null,setItem:()=>{throw Error('denied');}}});
  await f.session.enter('MERCHANT',7,async()=>'ended');assert.equal(f.posts().length,0);assert.equal(f.session.state,'ERROR');
  const g=fixture({request:(_p,o)=>{if(o?.method==='POST')throw Object.assign(Error('stale_revision'),{status:409});}});
  await g.session.enter('MERCHANT',7,async()=>'ended');assert.equal(g.storage.getItem('service-entry-pending-7'),null);
});
test('pending identity cannot be replaced by another service or corrupted stored request',async()=>{
  const storage=store();storage.setItem('service-entry-pending-7',JSON.stringify(intent));const f=fixture({storage});
  await f.session.enter('KAFRA',7,async()=>'ended');assert.equal(f.posts().length,0);assert.equal(f.session.state,'ERROR');
  storage.setItem('service-entry-pending-7',JSON.stringify({...intent,npcName:'client-chosen'}));
  await f.session.enter('MERCHANT',7,async()=>'ended');assert.equal(f.posts().length,0);
});
test('READY clears the stored entry so a reload or another service starts fresh (G8L-86)',async()=>{
  const f=fixture();await f.session.enter('MERCHANT',7,async()=>'ended');
  assert.equal(f.session.state,'READY');assert.equal(f.storage.getItem('service-entry-pending-7'),null);
  const reloaded=fixture({storage:f.storage});await reloaded.session.enter('REFINE',7,async()=>'ended');
  assert.equal(reloaded.posts().length,1);assert.equal(JSON.parse(reloaded.posts()[0].options.body).serviceKind,'REFINE');
});
test('READY refresh revalidates original command and current readback with no POST or film',async()=>{
  const f=fixture();await f.session.enter('MERCHANT',7,async()=>'ended');
  assert.equal(JSON.parse(f.storage.getItem('service-entry-ready-7')).commandId,commandId);
  const restored=fixture({storage:f.storage});let films=0;
  assert.equal(await restored.session.enter('MERCHANT',7,async()=>{films++;return 'ended';},{restore:true}),true);
  assert.equal(restored.posts().length,0);assert.equal(films,0);
  assert.equal(restored.requests.filter(r=>r.path==='/api/merchant?view=state').length,2);
  assert.equal(restored.requests.some(r=>r.path.endsWith(`/commands/${commandId}`)),true);
});
test('settled restore cannot POST on missing receipt or bypass changed character/owner/revision/map',async()=>{
  for(const failure of ['missing','character','owner','revision','map']){
    const storage=store();storage.setItem('service-entry-ready-7',JSON.stringify(intent));
    const f=fixture({storage,request:path=>{
      if(path.includes('/commands/')&&failure==='missing')throw Object.assign(Error('missing'),{status:404});
      if(path.includes('/commands/')&&failure==='character')return {command:{...command,charId:8}};
      if(path.endsWith('/controller')&&failure==='owner')return {...controller,controller:'CLIENT'};
      if(path==='/api/merchant?view=state'&&failure==='revision')return {...snapshot,revision:20};
      if(path==='/api/merchant?view=state'&&failure==='map')return {...snapshot,map:'prontera'};
    }});
    await f.session.enter('MERCHANT',7,async()=>'ended',{restore:true});
    assert.equal(f.session.state,'ERROR',failure);assert.equal(f.posts().length,0,failure);
    assert.equal(f.events.some(e=>e.state==='READY'),false,failure);
  }
});
test('cross-map pending refresh keeps original commandId, full transition and authoritative arrival gates',async()=>{
  const storage=store();storage.setItem('service-entry-pending-7',JSON.stringify({...intent,presentation:'FULL'}));let films=0;
  const hubReceipt={...receipt,targetMap:'g8l_hub',originMap:'prontera',entryMode:'CROSS_MAP'};
  const hubSnapshot={...snapshot,map:'g8l_hub',shops:[{npcName:receipt.npcName,targetMap:'g8l_hub'}]};
  const f=fixture({storage,request:path=>path.includes('/commands/')?{command:{...command,receipt:hubReceipt}}:
    path==='/api/merchant?view=state'?hubSnapshot:path.endsWith('/controller')?{...controller,liveStatus:{...controller.liveStatus,map:'g8l_hub'}}:undefined});
  assert.equal(await f.session.enter('MERCHANT',7,async()=>{films++;return 'ended';},{restore:true}),true);
  assert.equal(f.posts().length,0);assert.equal(films,1);
  assert.equal(f.requests.some(r=>r.path.endsWith(`/commands/${commandId}`)),true);
});
test('fresh restoration refuses unavailable or foreign controller before command admission',async()=>{
  for(const change of [{available:false},{charId:8},{controller:'CLIENT'},{liveStatus:{...controller.liveStatus,fresh:false}}]){
    const f=fixture({request:path=>path.endsWith('/controller')?{...controller,...change}:undefined});
    await f.session.enter('MERCHANT',7,async()=>'ended',{restore:true});
    assert.equal(f.posts().length,0);assert.equal(f.events.at(-1).detail,'SERVICE_CONTROLLER_UNAVAILABLE');
  }
});
test('SERVICE_FAILED is released by the player stop command before a fresh entry (G8L-86)',async()=>{
  let mode='SERVICE_FAILED',revision=30;
  const f=fixture({request:(path,options)=>{
    if(path.endsWith('/ownership'))return {ownership:{charId:7,owner:'SERVER_AGENT',ownershipState:'SERVER_AGENT',agentEnabled:true,revision,agentMode:mode}};
    if(path==='/api/automation'){assert.equal(JSON.parse(options.body).action,'stop');mode='PERSISTENT_IDLE';revision=31;return {command:{status:'QUEUED'}};}
  }});
  await f.session.enter('MERCHANT',7,async()=>'ended');assert.equal(f.session.state,'READY');
  const posts=f.posts();assert.equal(posts[0].path,'/api/automation');
  const entry=JSON.parse(posts[1].options.body);assert.equal(entry.action,'service_enter');assert.equal(entry.expectedRevision,31);
});
test('SERVICE_FAILED that does not release stops with a service error and no entry',async()=>{
  const f=fixture({request:path=>{
    if(path.endsWith('/ownership'))return {ownership:{charId:7,owner:'SERVER_AGENT',ownershipState:'SERVER_AGENT',agentEnabled:true,revision:30,agentMode:'SERVICE_FAILED'}};
    if(path==='/api/automation')return {command:{status:'QUEUED'}};
  }});
  await f.session.enter('MERCHANT',7,async()=>'ended');assert.equal(f.session.state,'ERROR');
  assert.equal(f.events.at(-1).detail,'SERVICE_PREVIOUS_FAILURE_UNRESOLVED');
  assert.equal(f.posts().filter(p=>p.path.includes('/ownership/commands')).length,0);
});
class Video extends EventTarget {
  constructor(){super();this.readyState=3;this.hidden=true;this.loads=0;}
  load(){this.loads++;}pause(){}play(){return Promise.resolve();}
}
test('narrow A2 media uses one preload and waits for real ended; bounded stall fails',async()=>{
  const v=new Video(),m=createServiceMedia(v,{timing:{readiness:2,load:5,playback:20}});
  const p=m.play();await flush();assert.equal(v.hidden,false);v.dispatchEvent(new Event('ended'));assert.equal(await p,'ended');
  const firstFilm=v.src;assert.ok(MUSK_FILMS.includes(firstFilm));
  // Each finished transfer loads the next random ending once; a stalled play still fails bounded.
  assert.equal(await m.play(),'failed');assert.equal(v.loads,2);assert.ok(MUSK_FILMS.includes(v.src));assert.notEqual(v.src,firstFilm);
});
test('service film follows layout and never repeats the previous ending',()=>{
  for(const wide of [true,false])for(const previous of ['stern','wave','salute']){
    const film=pickServiceFilm(wide,previous);assert.notEqual(film.ending,previous);
    assert.equal(film.url,(wide?HEIMDALL_ASSETS.wideVideos:HEIMDALL_ASSETS.videos)[film.ending].url);
  }
  assert.ok(!MUSK_FILMS.includes(LEGACY_HEIMDALL_ASSETS.video.url));
});
test('media load/play rejection and detach settle without affecting server',async()=>{
  const v=new Video();v.play=()=>Promise.reject(Error('autoplay'));const m=createServiceMedia(v);
  assert.equal(await m.play(),'failed');
  v.play=()=>Promise.resolve();const p=m.play();await flush();m.stop();assert.equal(await p,'cancelled');
});
test('media play is single-flight and ignores a premature ended event',async()=>{
  const v=new Video();let plays=0;v.play=()=>{plays++;return Promise.resolve();};
  const m=createServiceMedia(v);const p=m.play();
  for(let i=0;i<100;i++)assert.equal(m.play(),p);
  await flush();assert.equal(plays,1);v.currentTime=2;v.ended=false;
  v.dispatchEvent(new Event('ended'));await flush();assert.equal(v.hidden,false);assert.equal(v.currentTime,2);
  v.ended=true;v.dispatchEvent(new Event('ended'));assert.equal(await p,'ended');m.dispose();
});
test('slow first media load waits for readiness and explicit retry reloads only after failure',async()=>{
  const v=new Video();v.readyState=0;const m=createServiceMedia(v,{timing:{readiness:1,load:100,playback:100}});
  const first=m.play();await flush();assert.equal(v.loads,1);v.dispatchEvent(new Event('error'));
  assert.equal(await first,'failed');const retry=m.play();assert.equal(v.loads,2);
  for(let i=0;i<30;i++)assert.equal(m.play(),retry);
  v.dispatchEvent(new Event('canplay'));await flush();v.dispatchEvent(new Event('ended'));
  assert.equal(await retry,'ended');m.dispose();
});
test('stable UI preload requests once; repeated gestures and play reuse that request',async()=>{
  const v=new Video(),m=createServiceMedia(v,{timing:{login:2,readiness:2,load:5,playback:50}});
  m.scheduleLogin({effectiveType:'4g'});m.scheduleLogin({effectiveType:'4g'});
  await new Promise(r=>setTimeout(r,8));assert.equal(v.loads,1);
  m.unlock();m.unlock();const p=m.play();await flush();v.dispatchEvent(new Event('ended'));
  assert.equal(await p,'ended');assert.equal(v.loads,1);m.dispose();
});
test('SaveData and weak connections defer idle preload until explicit gesture',async()=>{
  for(const connection of [{saveData:true},{effectiveType:'slow-2g'},{effectiveType:'2g'},{effectiveType:'3g'}]){
    const v=new Video(),m=createServiceMedia(v,{timing:{login:1,readiness:2,load:5,playback:10}});
    m.scheduleLogin(connection);await new Promise(r=>setTimeout(r,3));assert.equal(v.loads,0);
    m.unlock();assert.equal(v.loads,1);m.dispose();
  }
});
test('mobile audible-play rejection retries muted once and still waits for ended',async()=>{
  const v=new Video();let plays=0;v.play=()=>{plays++;return v.muted?Promise.resolve():Promise.reject(Error('NotAllowedError'));};
  const m=createServiceMedia(v,{getAudio:()=>({muted:false,volume:1})});
  const p=m.play();await flush();assert.equal(plays,2);assert.equal(v.muted,true);assert.equal(v.hidden,false);
  v.dispatchEvent(new Event('ended'));assert.equal(await p,'ended');m.dispose();
});
test('gesture calls play synchronously; blocked audio AND muted playback fails closed',async()=>{
  const v=new Video();let plays=0;v.play=()=>{plays++;return Promise.reject(Error('blocked'));};
  const m=createServiceMedia(v,{getAudio:()=>({muted:false,volume:1})});
  m.unlock();assert.equal(plays,1);await flush();
  assert.equal(await m.play(),'failed');assert.equal(plays,3);m.dispose();
});
const read=p=>readFileSync(p,'utf8');
test('route integration isolates real Farm DOM and never selects hunt from service surface',()=>{
  const shared=read('ops/ro-stack/dashboard/krm-frozen-shared.mjs'),entry=read('ops/ro-stack/dashboard/service-entry.mjs');
  assert.doesNotMatch(shared,/data-tab="hunt"|\.map-window \.minimap-wrap|visibilitychange/);
  assert.match(entry,/farm\.replaceWith\(marker\)/);assert.match(entry,/marker\.replaceWith\(farm\)/);
  assert.match(entry,/document\.body\.append\(cinematic\)/);
  assert.match(read('ops/ro-stack/dashboard/service-entry.css'),/service-entry-cinematic \{ position: fixed; z-index: 1250; inset: 0;/);
  for(const module of ['merchant-frozen-ui','refine-frozen-ui','kafra-surface'])assert.match(read(`ops/ro-stack/dashboard/${module}.mjs`),/registerServiceEntry/);
});
test('frozen CSS, media compositions, Task/Farm IA and combat presentation preserved from dispatch SHA',()=>{
  const base='42f2bd5d1035566ff9113c81fd3a3cbe954037f9';
  const merchantBase='55c76954a82c82b5fdc33bfbdb28ba62c9c58be8';
  const old=(p,pin=base)=>execFileSync('git',['show',`${pin}:${p}`],{encoding:'utf8',windowsHide:true}).replaceAll('\r\n','\n');
  // krm-frozen.css (refine glass stage), kafra-ui.css/kafraSurface (Jensen film) and styles.css (login lofi, Heimdall wide film):
  // user-authorized restyles 2026-09-28/29, integrated in CI824 Successor10.
  // Merchant includes the accepted G8L-28/90 categories; Refine retains the dispatch pin.
  for(const [f,start,end] of [['merchant-frozen-ui.mjs','export function merchantSurface','export function mountMerchant'],['refine-frozen-ui.mjs','export function refineSurface','export function mountRefine']]){
    const p=`ops/ro-stack/dashboard/${f}`,b=old(p,f==='merchant-frozen-ui.mjs'?merchantBase:base);
    // G8L-86 applies the Project Control Refine display name in the existing title slot only.
    const a=read(p).replaceAll('\r\n','\n')
      .replace("roWindow('精煉','Sindri and Brok')", "roWindow('精煉','辛德里與布羅克')");
    assert.equal(a.slice(a.indexOf(start),a.indexOf(end)),b.slice(b.indexOf(start),b.indexOf(end)),f);
  }
  // Full reviewed app identity replaces the obsolete pre-G95 whole-app pin.
  assertG95AppIdentity(read('ops/ro-stack/dashboard/app.js'));
});
test('existing API admission handles service_enter before generic NPC payload path',()=>{
  const source=read('ops/ro-stack/dashboard.mjs');
  assert.ok(source.indexOf("} else if (action === 'service_enter')")<source.indexOf("} else if (action.startsWith('service_')"));
  assert.match(source,/command\.receipt = parseServiceEntryReceipt/);
  for(const name of ['ownershipActions','rolloutGatedActions'])assert.match(source.slice(source.indexOf(`const ${name}`),source.indexOf(']);',source.indexOf(`const ${name}`))),/'service_enter'/);
  const a=source.indexOf('async function getOwnershipCommand('),b=source.indexOf('\nfunction buildAgentCommandInsertSql',a);// G8L-242 (PR #126, 79ad7b27) inserted buildAgentCommandInsertSql between getOwnershipCommand and queueOwnershipCommand; end the slice there so only getOwnershipCommand is evaluated
  const fn=runInNewContext(`(${source.slice(a,b).trim()})`,{Number,commandIdPattern:/^[0-9a-f-]{36}$/,HttpError:Error,escapeSql:s=>s,parseOwnershipCommandRow:()=>({...command}),
    sql:async s=>s.includes('HEX(')?JSON.stringify(receipt):'row',decodeHexText:s=>s,parseServiceEntryReceipt,isKafraAction:()=>false,
    AUCTION_ACTIONS,isGachaAction,worldTree:createWorldTreeServer({HttpError:Error})});
  return fn({characterId:7,accountId:8},7,commandId).then(c=>assert.deepEqual(JSON.parse(JSON.stringify(c.receipt)),receipt));
});
function http(range,method='GET',pathname=SERVICE_FILM,extra={}){
  const result={},content=Buffer.from('0123456789');
  result.handled=serveServiceEntryMedia(pathname,content,{writeHead:(status,headers)=>Object.assign(result,{status,headers}),end:body=>result.body=body},{method,headers:{...(range?{range}:{}),...extra}});return result;
}
test('exact Heimdall immutable URLs serve correct MIME, length, full GET and HEAD',()=>{
  const r=http();assert.equal(r.status,200);assert.equal(r.headers['content-type'],'video/mp4');assert.equal(r.headers['content-length'],10);
  assert.equal(r.headers['cache-control'],'public, max-age=31536000, immutable');assert.equal(http(null,'HEAD').body,undefined);
  assert.equal(http(null,'GET',HEIMDALL_ASSETS.art.url).headers['content-type'],'image/webp');assert.equal(http(null,'GET','/other.mp4').handled,false);
});
test('MP4 bounded, open and suffix ranges return exact 206 bytes and lengths',()=>{
  for(const [range,want,cr] of [['bytes=2-5','2345','bytes 2-5/10'],['bytes=7-','789','bytes 7-9/10'],['bytes=-3','789','bytes 7-9/10']]){
    const r=http(range);assert.equal(r.status,206);assert.equal(r.body.toString(),want);assert.equal(r.headers['content-length'],want.length);assert.equal(r.headers['content-range'],cr);
  }
  for(const range of ['bytes=99-','bytes=4-2','bytes=-0','bytes=-','bytes=1-2,4-5'])assert.equal(http(range).status,416);
  assert.equal(http('bytes=1-2','GET',SERVICE_FILM,{'if-range':'other'}).status,200);
  for(const url of [...MUSK_FILMS,LEGACY_HEIMDALL_ASSETS.video.url])assert.equal(http('bytes=2-5','GET',url).status,206);
});

test('Kafra Jensen hashed films serve video/mp4 with exact ranges; renamed bytes are refused',async()=>{
  const {serveServiceEntryMedia}=await import('../ops/ro-stack/dashboard/service-entry-media-http.mjs');
  const {createHash}=await import('node:crypto');
  const bytes=Buffer.from('kafra-film-bytes-0123456789'),h=createHash('sha256').update(bytes).digest('hex');
  const url=`/assets/ui-themes/kafra/JENSEN/jensen-k01.${h.slice(0,16)}.mp4`;
  const res=()=>{const r={status:0,headers:null,body:null,writeHead(s,h){r.status=s;r.headers=h;},end(b){r.body=b;}};return r;};
  let r=res();assert.equal(serveServiceEntryMedia(url,bytes,r,{method:'GET',headers:{range:'bytes=3-7'}}),true);
  assert.equal(r.status,206);assert.equal(r.headers['content-type'],'video/mp4');assert.equal(String(r.body),'ra-fi');
  r=res();assert.equal(serveServiceEntryMedia(url.replace('k01','k02').replace(h.slice(0,16),'0'.repeat(16)),bytes,r,{method:'GET',headers:{}}),false);
});
