import {AUCTION_ACTIONS} from '../ops/ro-stack/dashboard/auction-contract.mjs';
import {ownershipActionsFrom} from '../ops/ro-stack/command-table.mjs';
import {CHAT_ACTIONS} from '../ops/ro-stack/dashboard/public-chat-contract.mjs';
import {VOICE_ACTION} from '../ops/ro-stack/dashboard/voice-message-contract.mjs';
import {isGachaAction} from '../ops/ro-stack/gacha-transaction.mjs';
import test from 'node:test';
import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
import {execFileSync} from 'node:child_process';
import {runInNewContext} from 'node:vm';
import {ServiceEntrySession} from '../ops/ro-stack/dashboard/service-entry-session.mjs';
import {serviceEntryPayload, parseServiceEntryReceipt, serviceEntryReady} from '../ops/ro-stack/dashboard/service-entry-contract.mjs';
import {createWorldTreeServer} from '../ops/ro-stack/dashboard/world-tree/server.mjs';
import {createServiceMedia, HEIMDALL_ASSETS, LEGACY_HEIMDALL_ASSETS, SERVICE_HEIMDALL_MEDIA, pickServiceFilm} from '../ops/ro-stack/dashboard/service-entry-heimdall.mjs';
// G8L-86: service entry plays the Heim-Musk-dall films (random ending per transfer).
const MUSK_FILMS = [...Object.values(HEIMDALL_ASSETS.videos), ...Object.values(HEIMDALL_ASSETS.wideVideos)].map(a => a.url);
const SERVICE_FILM = HEIMDALL_ASSETS.videos.stern.url;
import {serveServiceEntryMedia, verifyServiceMedia} from '../ops/ro-stack/dashboard/service-entry-media-http.mjs';
import {createHash} from 'node:crypto';
import {loadDashboardCore} from './lib/load-dashboard-core.mjs';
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
// G8L-211 push model (W2-B, 指令結果推送合約 v0.4 §6): Dashboard answers POST and GET /commands/:id with the bare command row;
// the Native result arrives as a pushed `command` frame (raw receipt, no snapshot/controller) and the Native live fields
// (map/mode/rev/owner/resident) arrive on the state stream. The fixture's `push` keeps the old {command, snapshot, controller}
// shape as test data and turns it into what is really sent: the controller becomes pushed live fields (bus.observe), the
// command becomes a command frame, and the snapshot is what the ONE service read after READY returns (/api/<service>).
// Every POST / GET of the command row makes `push` available (a result may overtake the POST response). Unexpected reads
// (/controller, /snapshot) fail the test; serviceReads() counts the one allowed service read. `push: null` withholds the push until f.deliver(); `instantTimeout` lets the 90 s / 12 s
// wait for a push expire at once so "no push arrives" paths finish; `channel: false` removes StateDelta altogether.
const stateDelta={setTimeout,clearTimeout};loadDashboardCore({files: ['state-delta'], autoRequires: false, context: stateDelta});
const pushedResult={command,snapshot,controller};
const readbackPath=path=>/\/controller$|\/snapshot$/.test(path);
const servicePath=path=>/^\/api\/(?:merchant\?view=state|refine|kafra|card_synthesis|job_change|auction)$/.test(path);
const liveOf=c=>c?{map:c.liveStatus?.map,mode:c.agentMode??'PERSISTENT_IDLE',rev:c.liveStatus?.revision??c.revision,
  owner:c.controller,own:c.ownershipState,resident:c.liveStatus?.resident}:null;
function fixture(overrides={}) {
  const {request:requestOverride,push=pushedResult,instantTimeout=false,channel=true,storage=store(),...sessionOptions}=overrides;
  const events=[],requests=[];
  const bus=stateDelta.StateDelta.createCommandBus({setTimer:(fn,ms)=>{const t=setTimeout(fn,instantTimeout?0:ms);t.unref();return t;},clearTimer:clearTimeout});
  if(channel)globalThis.StateDelta={commands:bus};else delete globalThis.StateDelta;
  let requestedId=commandId,serial=0;
  const nextId=()=>`123e4567-e89b-42d3-a456-${String(426614174000+serial++)}`;
  const pushed=()=>{
    const value=typeof push==='function'?push():push;
    if(!value?.command||value.command.commandId!==commandId)return value;
    return {...value,command:{...value.command,commandId:requestedId,
      ...(value.command.receipt?{receipt:{...value.command.receipt,commandId:requestedId}}:{})}};
  };
  let serviceSnapshot=null;
  const deliver=data=>{
    const value=data??pushed();if(!value)return false;
    if(value.controller)bus.observe(7,'full',liveOf(value.controller));
    if(value.snapshot)serviceSnapshot=value.snapshot;
    return bus.deliver({command:value.command});
  };
  const request=async(path,options)=>{
    requests.push({path,options});
    if(options?.method==='POST'&&path.endsWith('/commands'))requestedId=JSON.parse(options.body).commandId;
    else if(path.includes('/commands/'))requestedId=path.split('/').at(-1);
    if(requestOverride){const r=await requestOverride(path,options);if(r!==undefined)return r;}
    if(path.endsWith('/ownership'))return {ownership:{charId:7,owner:'SERVER_AGENT',ownershipState:'SERVER_AGENT',agentEnabled:true,revision:20}};
    if(options?.method==='POST'||path.includes('/commands/')){const data=pushed();if(data)deliver(data);
      return {command:path.includes('/commands/')&&data?.command?data.command:{...command,commandId:requestedId,status:'QUEUED',receipt:null}};}
    if(servicePath(path)&&serviceSnapshot)return serviceSnapshot;
    throw Error(`unexpected read ${path}: the push model never polls`);
  };
  const session=new ServiceEntrySession({request,storage,newId:nextId,update:(state,detail)=>events.push({state,detail}),...sessionOptions});
  // The page hands the already-rendered controller to enter(); a fresh controller means the full transition film.
  const enter=session.enter.bind(session);
  session.enter=(kind,charId,play,options={})=>enter(kind,charId,play,{controllerHint:controller,...options});
  return {session,events,requests,storage,bus,deliver,connect:()=>{globalThis.StateDelta={commands:bus};},posts:()=>requests.filter(r=>r.options?.method==='POST'),
    readbacks:()=>requests.filter(r=>readbackPath(r.path)),serviceReads:()=>requests.filter(r=>servicePath(r.path))};
}

for(const kind of ['MERCHANT','REFINE','KAFRA','CARD_SYNTHESIS','JOB_CHANGE','AUCTION']){
  test(`G8L-227 F1: ${kind} enters during persistent supply and combat without stop or supply polling`,async()=>{
    const npcName=kind==='AUCTION'?'G8L_HubAuction':kind==='JOB_CHANGE'?'G8L_HubJobChange':'FixtureService';
    const hubController={...controller,liveStatus:{...controller.liveStatus,map:'g8l_hub',supplyPhase:'BUY_SUPPLIES',inCombat:true,targetId:123}};
    const hubReceipt={...receipt,serviceKind:kind,npcName,targetMap:'g8l_hub',originMap:'g8l_hub',entryMode:'SAME_MAP',travelMode:'ALREADY_NEAR',
      ...(kind==='JOB_CHANGE'?{jobChange:{policyVersion:'TEST',available:true,currentJob:6,baseLevel:40,jobLevel:40,skillPoint:0,
        options:[{nextJob:12,displayNameZh:'刺客'}],missing:[],reason:'OK'}}:{})};
    const hubSnapshot={...snapshot,map:'g8l_hub',shops:[{npcName,targetMap:'g8l_hub'}],services:[{npcName,targetMap:'g8l_hub'}],service:{npc:npcName,map:'g8l_hub'}};
    let films=0;
    const f=fixture({push:{command:{...command,receipt:hubReceipt},snapshot:hubSnapshot,controller:hubController},request:async path=>{
      if(path==='/api/automation')throw Error('supply must be interrupted by service_enter');
      if(path.endsWith('/ownership'))return {ownership:{charId:7,owner:'SERVER_AGENT',ownershipState:'SERVER_AGENT',agentEnabled:true,revision:20,agentMode:'AUTO_FARM_SUPPLY',...(kind==='JOB_CHANGE'?{accountId:3}:{})}};
    }});
    assert.equal(await f.session.enter(kind,7,async()=>{films++;return 'ended';},{controllerHint:hubController}),true);
    assert.equal(f.session.state,'READY');assert.equal(f.readbacks().length,0);assert.equal(films,0);
    assert.equal(f.posts().length,1);assert.equal(f.posts()[0].path,'/api/ro/agents/7/ownership/commands');
    assert.equal(JSON.parse(f.posts()[0].options.body).serviceKind,kind);
    if(kind==='JOB_CHANGE')assert.equal(f.serviceReads().length,0,'job catalog comes only from this entry receipt');
    assert.equal(f.requests.some(r=>r.path==='/api/automation'),false);
  });
}

test('G8L-227 F1: cross-map supply submits service_enter immediately and still requires receipt and arrival',async()=>{
  let films=0;
  const busy={...controller,liveStatus:{...controller.liveStatus,supplyPhase:'BUY_SUPPLIES',inCombat:true}};
  const f=fixture({push:{command,snapshot,controller:busy},request:async path=>{
    if(path==='/api/automation')throw Error('unexpected stop');
  }});
  assert.equal(await f.session.enter('MERCHANT',7,async()=>{films++;return 'ended';},{controllerHint:busy}),true);
  assert.equal(f.readbacks().length,0);assert.equal(films,1);assert.equal(f.posts().length,1);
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
  await flush();// the pushed CONFIRMED result is already in; the film still gates READY
  assert.equal(f.session.state,'TRANSITION');assert.equal(f.events.some(e=>e.state==='READY'),false);assert.equal(f.posts().length,1);
  media.resolve('ended');await run;assert.equal(f.session.state,'READY');assert.equal(f.readbacks().length,0);
  assert.deepEqual(JSON.parse(f.posts()[0].options.body),body);
});
test('media first stays loading until authoritative arrival; 202 is never ready',async()=>{
  const f=fixture({push:null,request:(_p,o)=>o?.method==='POST'?{command:{...command,status:'ACCEPTED',receipt:null}}:undefined});
  const run=f.session.enter('MERCHANT',7,async()=>'ended');await flush();
  // 202 / ACCEPTED is never ready: the session waits for the push, with no readback requests.
  assert.equal(f.session.busy,true);assert.equal(f.session.state,'TRANSITION');assert.equal(f.events.some(e=>e.state==='READY'),false);
  assert.equal(f.readbacks().length,0);assert.equal(f.requests.filter(r=>r.path.includes('/commands/')).length,0);
  f.deliver(pushedResult);await run;assert.equal(f.session.state,'READY');assert.equal(f.readbacks().length,0);
});
test('stale service data after film cannot veto a confirmed new arrival',async()=>{
  // Snapshot-race PLAN B1/E1: entry uses the receipt plus pushed live, not the later opening-time list.
  const f=fixture({instantTimeout:true,push:{command,snapshot:{...snapshot,map:'wrong'},controller}});
  await f.session.enter('MERCHANT',7,async()=>'ended');assert.equal(f.session.state,'READY');
  assert.equal(f.events.at(-1).detail.snapshot,undefined);assert.equal(f.serviceReads().length,0);
  assert.equal(JSON.parse(f.storage.getItem('service-entry-ready-7')).commandId,commandId);
  assert.equal(f.readbacks().length,0);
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
  const media=deferred(),f=fixture({push:{command:{...command,status:'REJECTED',reasonCode:'NO_ROUTE',receipt:null}}});
  const run=f.session.enter('MERCHANT',7,()=>media.promise);await flush();
  assert.equal(f.session.busy,true);assert.equal(f.events.some(x=>x.state==='ERROR'),false);
  media.resolve('ended');await run;assert.equal(f.session.state,'ERROR');assert.equal(f.events.at(-1).detail,'NO_ROUTE');
  assert.equal(f.posts().length,1);
});
test('429 keeps identity because an identical request may already be queued',async()=>{
  // Offline has no result channel to await; reconnection enables the same-ID receipt check below.
  const media=deferred(),f=fixture({channel:false,request:(_p,o)=>{if(o?.method==='POST')throw Object.assign(Error('SERVICE_ENTRY_RATE_LIMITED'),{status:429});}});
  const run=f.session.enter('MERCHANT',7,()=>media.promise);await flush();
  assert.equal(f.session.busy,true);assert.equal(JSON.parse(f.storage.getItem('service-entry-pending-7')).commandId,commandId);
  media.resolve('ended');await run;assert.equal(f.session.state,'ERROR');assert.equal(f.posts().length,1);
  f.connect();
  await f.session.enter('MERCHANT',7,async()=>'ended');assert.equal(f.session.state,'READY');assert.equal(f.posts().length,1);
});
test('failed arrival produces service error; explicit retry is a new intent after rejection',async()=>{
  let reject=true;const f=fixture({push:()=>reject?{command:{...command,status:'REJECTED',reasonCode:'NO_ROUTE',receipt:null}}:pushedResult});
  await f.session.enter('MERCHANT',7,async()=>'ended');assert.equal(f.session.state,'ERROR');
  assert.equal(f.storage.getItem('service-entry-pending-7'),null);
  reject=false;await f.session.enter('MERCHANT',7,async()=>'ended');assert.equal(f.session.state,'READY');
});
test('lost POST response retains command ID; retry GET resolves without another POST',async()=>{
  let fail=true;const f=fixture({channel:false,request:(_p,o)=>{if(fail&&o?.method==='POST'){fail=false;throw Error('network');}}});
  await f.session.enter('MERCHANT',7,async()=>'ended');assert.equal(f.session.state,'ERROR');
  f.connect();
  await f.session.enter('MERCHANT',7,async()=>'ended');assert.equal(f.session.state,'READY');assert.equal(f.posts().length,1);
});
for(const status of [429,null])test(`online ${status??'lost'} POST reply retains the live observer until the original terminal is pushed`,async()=>{
  const f=fixture({request:(_path,options)=>{if(options?.method==='POST')throw Object.assign(Error('reply_lost'),status?{status}:{});}});
  const work=f.session.enter('MERCHANT',7,async()=>'ended');await flush();
  assert.equal(f.session.state,'CHECKING');assert.equal(f.session.busy,true);
  assert.equal(f.events.some(event=>event.state==='ERROR'),false);
  assert.equal(JSON.parse(f.storage.getItem('service-entry-pending-7')).commandId,commandId);
  assert.equal(f.requests.filter(row=>row.path.includes('/commands/')).length,0);
  f.deliver(pushedResult);assert.equal(await work,true);assert.equal(f.session.state,'READY');
  assert.equal(f.posts().length,1);assert.equal(f.storage.getItem('service-entry-pending-7'),null);
});
test('lost pre-admission POST replays same persisted ID and body once on 404',async()=>{
  const storage=store();storage.setItem('service-entry-pending-7',JSON.stringify(intent));let missing=true;
  const f=fixture({storage,request:path=>{if(path.includes('/commands/')&&missing){missing=false;throw Object.assign(Error('command_not_found'),{status:404});}}});
  await f.session.enter('MERCHANT',7,async()=>'ended');assert.equal(f.session.state,'READY');assert.equal(f.posts().length,1);
  assert.deepEqual(JSON.parse(f.posts()[0].options.body),body);
});
test('detached session never mounts or sends cancellation; restored session reads the same ID once, no polling',async()=>{
  const media=deferred(),f=fixture();const run=f.session.enter('MERCHANT',7,()=>media.promise);await flush();
  f.session.detach();media.resolve('ended');await run;assert.equal(f.events.some(e=>e.state==='READY'),false);
  const restored=fixture({storage:f.storage});await restored.session.enter('MERCHANT',7,async()=>'ended');
  assert.equal(restored.session.state,'READY');assert.equal(restored.posts().length,0);
  assert.equal(restored.requests.filter(r=>r.path.includes('/commands/')).length,1);assert.equal(restored.readbacks().length,0);
  assert.ok([...f.requests,...restored.requests].every(r=>!r.options||JSON.parse(r.options.body).action==='service_enter'));
});
test('storage failure prevents POST, while stale admission permits refreshed retry',async()=>{
  const f=fixture({storage:{getItem:()=>null,setItem:()=>{throw Error('denied');}}});
  await f.session.enter('MERCHANT',7,async()=>'ended');assert.equal(f.posts().length,0);assert.equal(f.session.state,'ERROR');
  const g=fixture({request:(_p,o)=>{if(o?.method==='POST')throw Object.assign(Error('stale_revision'),{status:409,data:{error:'stale_revision',admission:'refused'}});}});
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
  // The pushed result must belong to the new REFINE intent, otherwise it is (correctly) never accepted.
  const refineResult={command:{...command,receipt:{...receipt,serviceKind:'REFINE'}},snapshot:{...snapshot,services:snapshot.shops},controller};
  const reloaded=fixture({storage:f.storage,push:refineResult});await reloaded.session.enter('REFINE',7,async()=>'ended');
  assert.equal(reloaded.session.state,'READY');assert.equal(reloaded.posts().length,1);assert.equal(JSON.parse(reloaded.posts()[0].options.body).serviceKind,'REFINE');
});
test('READY refresh revalidates original command and current readback with no POST or film',async()=>{
  const f=fixture();await f.session.enter('MERCHANT',7,async()=>'ended');
  assert.equal(JSON.parse(f.storage.getItem('service-entry-ready-7')).commandId,commandId);
  const restored=fixture({storage:f.storage});let films=0;
  assert.equal(await restored.session.enter('MERCHANT',7,async()=>{films++;return 'ended';},{restore:true}),true);
  assert.equal(restored.posts().length,0);assert.equal(films,0);
  assert.equal(restored.readbacks().length,0);
  assert.equal(restored.requests.filter(r=>r.path.endsWith(`/commands/${commandId}`)).length,1);
});
test('settled restore cannot POST on missing receipt or bypass changed character/owner/revision/map',async()=>{
  for(const failure of ['missing','character','owner','revision','map']){
    const storage=store();storage.setItem('service-entry-ready-7',JSON.stringify(intent));
    const pushed={character:{command:{...command,charId:8},snapshot,controller},
      owner:{command,snapshot,controller:{...controller,controller:'CLIENT'}},
      revision:{command,snapshot:{...snapshot,revision:20},controller},
      map:{command,snapshot:{...snapshot,map:'prontera'},controller}}[failure];
    const f=fixture({storage,instantTimeout:true,push:pushed??null,request:path=>{
      if(path.includes('/commands/')&&failure==='missing')throw Object.assign(Error('missing'),{status:404});
    }});
    await f.session.enter('MERCHANT',7,async()=>'ended',{restore:true});
    const staleEntry = ['revision','map'].includes(failure);
    assert.equal(f.session.state,staleEntry?'CHECKING':'ERROR',failure);assert.equal(f.posts().length,0,failure);
    if(staleEntry)assert.equal(JSON.parse(f.storage.getItem('service-entry-ready-7')).commandId,commandId,failure);
    assert.equal(f.events.some(e=>e.state==='READY'),false,failure);assert.equal(f.readbacks().length,0,failure);
  }
});
test('cross-map pending refresh keeps original commandId, full transition and authoritative arrival gates',async()=>{
  const storage=store();storage.setItem('service-entry-pending-7',JSON.stringify({...intent,presentation:'FULL'}));let films=0;
  const hubReceipt={...receipt,targetMap:'g8l_hub',originMap:'prontera',entryMode:'CROSS_MAP'};
  const hubSnapshot={...snapshot,map:'g8l_hub',shops:[{npcName:receipt.npcName,targetMap:'g8l_hub'}]};
  const f=fixture({storage,push:{command:{...command,receipt:hubReceipt},snapshot:hubSnapshot,controller:{...controller,liveStatus:{...controller.liveStatus,map:'g8l_hub'}}}});
  assert.equal(await f.session.enter('MERCHANT',7,async()=>{films++;return 'ended';},{restore:true}),true);
  assert.equal(f.posts().length,0);assert.equal(films,1);assert.equal(f.readbacks().length,0);
  assert.equal(f.requests.some(r=>r.path.endsWith(`/commands/${commandId}`)),true);
});
test('fresh restoration refuses unavailable or foreign controller before command admission',async()=>{
  // The rendered controller is the only input (no /controller read exists any more); none at all is also refused.
  for(const hint of [...[{available:false},{charId:8},{controller:'CLIENT'},{liveStatus:{...controller.liveStatus,fresh:false}}].map(change=>({...controller,...change})),null]){
    const f=fixture();
    await f.session.enter('MERCHANT',7,async()=>'ended',{restore:true,controllerHint:hint});
    assert.equal(f.posts().length,0);assert.equal(f.events.at(-1).detail,'SERVICE_CONTROLLER_UNAVAILABLE');assert.equal(f.readbacks().length,0);
  }
});
const stopId='223e4567-e89b-42d3-a456-426614174001';
const idleController={charId:7,available:true,controller:'SERVER_AGENT',ownershipState:'SERVER_AGENT',agentEnabled:true,agentMode:'PERSISTENT_IDLE',revision:31};
const stopQueued={charId:7,commandId:stopId,action:'stop_farm',status:'QUEUED'};
test('SERVICE_FAILED is released by the player stop command before a fresh entry (G8L-86)',async()=>{
  let mode='SERVICE_FAILED',revision=30,f;const ids=[stopId,commandId];
  f=fixture({newId:()=>ids.shift(),request:(path,options)=>{
    if(path.endsWith('/ownership'))return {ownership:{charId:7,owner:'SERVER_AGENT',ownershipState:'SERVER_AGENT',agentEnabled:true,revision,agentMode:mode}};
    if(path==='/api/automation'){assert.equal(JSON.parse(options.body).action,'stop');mode='PERSISTENT_IDLE';revision=31;
      // The settled projection arrives as the pushed stop result, never as a re-read of ownership.
      f.deliver({command:{...stopQueued,status:'CONFIRMED',resultingRevision:31},controller:idleController});
      return {command:stopQueued};}
  }});
  await f.session.enter('MERCHANT',7,async()=>'ended');assert.equal(f.session.state,'READY');
  const posts=f.posts();assert.equal(posts[0].path,'/api/automation');
  const entry=JSON.parse(posts[1].options.body);assert.equal(entry.action,'service_enter');assert.equal(entry.expectedRevision,31);
  assert.equal(f.requests.filter(r=>r.path.endsWith('/ownership')).length,1);assert.equal(f.readbacks().length,0);
});
// W2 fix5 (連線鐵律 8): with a push channel the stop deadline shows 結果確認中 and keeps waiting (no entry is sent meanwhile);
// only without a channel is there nothing to await, and the stop that did not release ends with a service error.
test('SERVICE_FAILED that does not release stops with a service error and no entry',async()=>{
  for(const channel of [false,true]){
    const ids=[stopId,commandId];
    const f=fixture({newId:()=>ids.shift(),instantTimeout:true,push:null,channel,request:path=>{
      if(path.endsWith('/ownership'))return {ownership:{charId:7,owner:'SERVER_AGENT',ownershipState:'SERVER_AGENT',agentEnabled:true,revision:30,agentMode:'SERVICE_FAILED'}};
      if(path==='/api/automation')return {command:stopQueued};
    }});
    if(channel){
      void f.session.enter('MERCHANT',7,async()=>'ended');await new Promise(r=>setTimeout(r,20));
      assert.equal(f.session.state,'CHECKING');assert.equal(f.events.some(e=>e.state==='ERROR'),false);
    }else{
      await f.session.enter('MERCHANT',7,async()=>'ended');assert.equal(f.session.state,'ERROR');
      assert.equal(f.events.at(-1).detail,'SERVICE_PREVIOUS_FAILURE_UNRESOLVED');
    }
    assert.equal(f.posts().filter(p=>p.path.includes('/ownership/commands')).length,0);
  }
});
// G8L-211: without a pushed result nothing can complete the entry. It must say so, keep the identity and never poll.
// W2 fix5 (連線鐵律 8): with a push channel the deadline is not a failure: 結果確認中 (CHECKING), the same command keeps waiting.
test('no pushed result: CHECKING with a channel, explicit SERVICE_ENTRY_WAIT_TIMEOUT without; identity kept, never READY, no readback requests',async()=>{
  for(const channel of [true,false]){
    const f=fixture({push:null,channel,instantTimeout:true});
    if(channel){
      void f.session.enter('MERCHANT',7,async()=>'ended');await new Promise(r=>setTimeout(r,20));
      assert.equal(f.session.state,'CHECKING');assert.equal(f.events.some(e=>e.state==='ERROR'),false);
    }else{
      assert.equal(await f.session.enter('MERCHANT',7,async()=>'ended'),false);assert.ok(f.events.some(e=>e.state==='WAITING_ARRIVAL'));
      assert.equal(f.session.state,'ERROR');assert.equal(f.events.at(-1).detail,'SERVICE_ENTRY_WAIT_TIMEOUT');
    }
    assert.equal(f.events.some(e=>e.state==='READY'),false);
    assert.equal(JSON.parse(f.storage.getItem('service-entry-pending-7')).commandId,commandId);
    assert.equal(f.posts().length,1);assert.equal(f.readbacks().length,0);
  }
});
class Video extends EventTarget {
  constructor(){super();this.readyState=3;this.hidden=true;this.loads=0;this.dataset={};this.attrs={};this.classList={add(){},remove(){}};}
  setAttribute(k,v){this.attrs[k]=v;} removeAttribute(k){delete this.attrs[k];if(k==='src')this.src='';}
  load(){if(this.src)this.loads++;}pause(){}play(){return Promise.resolve();}
}
// phone-std 8e: the film's bytes come from here (heimdall-media.mjs filmReel); films: what was asked for.
const films=[],reelOff={fetchImpl:url=>{films.push(url);return Promise.resolve({ok:true,blob:async()=>new Blob([url])});},idle:()=>{},turn:()=>{},covered:()=>false};
test('narrow A2 media uses one preload and waits for real ended; bounded stall fails',async()=>{
  const v=new Video(),m=createServiceMedia(v,{...reelOff,timing:{readiness:2,load:5,playback:20}});
  const p=m.play();const firstFilm=v.src;await flush();assert.equal(v.hidden,false);v.dispatchEvent(new Event('ended'));assert.equal(await p,'ended');
  assert.ok(MUSK_FILMS.includes(firstFilm));assert.equal(v.src,'','out as soon as it ends: no decoder stays');
  // Each finished transfer plays another random ending; a stalled play still fails bounded.
  const q=m.play(),second=v.src;assert.equal(await q,'failed');assert.equal(v.loads,2);assert.ok(MUSK_FILMS.includes(second));assert.notEqual(second,firstFilm);assert.equal(v.src,'');
});
// G8L-211 load-opt 5 R2 (使用者 12/15): the film plays out; its one skip shows only when the server confirmed arrival AND nothing is left to load.
const skipFake=()=>Object.assign(new EventTarget(),{hidden:true});
test('service film skip: hidden before arrival and while data is pending; shown when both hold; a press ends the film as ended; the next film starts clean',async()=>{
  const button=skipFake();let pending=1;
  const v=new Video(),m=createServiceMedia(v,{...reelOff,timing:{readiness:2,load:5,playback:50},skipButton:button,pending:()=>pending});
  const p=m.play();await flush();v.dispatchEvent(new Event('timeupdate'));assert.equal(button.hidden,true,'playing, server not confirmed');
  m.arrived();assert.equal(button.hidden,true,'arrived but data pending');
  pending=0;v.dispatchEvent(new Event('timeupdate'));assert.equal(button.hidden,false,'arrived and nothing pending');
  button.dispatchEvent(new Event('click'));assert.equal(await p,'ended');assert.equal(button.hidden,true);assert.equal(v.hidden,true);
  const q=m.play();await flush();v.dispatchEvent(new Event('timeupdate'));assert.equal(button.hidden,true,'arrival does not leak into the next film');
  v.dispatchEvent(new Event('ended'));assert.equal(await q,'ended');m.dispose();
});
test('service film skip: arrival confirmed before the film starts shows it when the film starts; a film nobody skips plays to its real end',async()=>{
  const button=skipFake(),v=new Video(),m=createServiceMedia(v,{...reelOff,timing:{readiness:2,load:5,playback:50},skipButton:button});
  m.arrived();assert.equal(button.hidden,true,'no film yet');
  const p=m.play();await flush();assert.equal(button.hidden,false);
  v.dispatchEvent(new Event('ended'));assert.equal(await p,'ended','not pressed: plays out');assert.equal(button.hidden,true);
  const w=new Video(),n=createServiceMedia(w,{...reelOff,timing:{readiness:2,load:5,playback:50}});
  const q=n.play();await flush();n.arrived();w.dispatchEvent(new Event('ended'));assert.equal(await q,'ended','no skip wired: arrived() is harmless');
});
test('session tells the film the server confirmed arrival, only when a film plays for a new teleporting entry',async()=>{
  let arrivals=0;const f=fixture();
  assert.equal(await f.session.enter('MERCHANT',7,async()=>'ended',{arrived:()=>{arrivals++;}}),true);assert.equal(arrivals,1);
  const sameMap={...receipt,targetMap:'g8l_hub',originMap:'g8l_hub',entryMode:'SAME_MAP',travelMode:'ALREADY_NEAR'};
  const g=fixture({push:{command:{...command,receipt:sameMap},snapshot:{...snapshot,map:'g8l_hub'},controller:{...controller,liveStatus:{...controller.liveStatus,map:'g8l_hub'}}}});
  const hub={...controller,liveStatus:{...controller.liveStatus,map:'g8l_hub'}};
  assert.equal(await g.session.enter('MERCHANT',7,async()=>'ended',{controllerHint:hub,arrived:()=>{arrivals++;}}),true);assert.equal(arrivals,1,'a local SAME_MAP entry plays no film, so no skip');
});
test('service film follows layout and never repeats the previous ending',()=>{
  for(const wide of [true,false])for(const previous of ['stern','wave','salute']){
    const film=pickServiceFilm(wide,previous);assert.notEqual(film.ending,previous);
    assert.equal(film.url,(wide?HEIMDALL_ASSETS.wideVideos:HEIMDALL_ASSETS.videos)[film.ending].url);
  }
  assert.ok(!MUSK_FILMS.includes(LEGACY_HEIMDALL_ASSETS.video.url));
});
test('media load/play rejection and detach settle without affecting server',async()=>{
  const v=new Video();v.play=()=>Promise.reject(Error('autoplay'));const m=createServiceMedia(v,reelOff);
  assert.equal(await m.play(),'failed');
  v.play=()=>Promise.resolve();const p=m.play();await flush();m.stop();assert.equal(await p,'cancelled');
});
test('media play is single-flight and ignores a premature ended event',async()=>{
  const v=new Video();let plays=0;v.play=()=>{plays++;return Promise.resolve();};
  const m=createServiceMedia(v,reelOff);const p=m.play();
  for(let i=0;i<100;i++)assert.equal(m.play(),p);
  await flush();assert.equal(plays,1);v.currentTime=2;v.ended=false;
  v.dispatchEvent(new Event('ended'));await flush();assert.equal(v.hidden,false);assert.equal(v.currentTime,2);
  v.ended=true;v.dispatchEvent(new Event('ended'));assert.equal(await p,'ended');m.dispose();
});
test('slow first media load waits for readiness and explicit retry reloads only after failure',async()=>{
  const v=new Video();v.readyState=0;const m=createServiceMedia(v,{...reelOff,timing:{readiness:1,load:100,playback:100}});
  const first=m.play();await flush();assert.equal(v.loads,1);v.dispatchEvent(new Event('error'));
  assert.equal(await first,'failed');const retry=m.play();assert.equal(v.loads,2);
  for(let i=0;i<30;i++)assert.equal(m.play(),retry);
  v.dispatchEvent(new Event('canplay'));await flush();v.dispatchEvent(new Event('ended'));
  assert.equal(await retry,'ended');m.dispose();
});
test('stable UI preload requests once; repeated gestures and play reuse that request',async()=>{
  const v=new Video(),m=createServiceMedia(v,{...reelOff,timing:{login:2,readiness:2,load:5,playback:50}});
  m.scheduleLogin({effectiveType:'4g'});m.scheduleLogin({effectiveType:'4g'});
  films.length=0;await new Promise(r=>setTimeout(r,8));assert.deepEqual([films.length,v.loads],[1,0],'the bytes once, nothing in the element');
  m.unlock();m.unlock();const p=m.play();await flush();v.dispatchEvent(new Event('ended'));
  assert.equal(await p,'ended');assert.deepEqual([films.length,v.loads],[1,1]);m.dispose();
});
test('SaveData and weak connections defer idle preload until explicit gesture',async()=>{
  for(const connection of [{saveData:true},{effectiveType:'slow-2g'},{effectiveType:'2g'},{effectiveType:'3g'}]){
    const v=new Video(),m=createServiceMedia(v,{...reelOff,timing:{login:1,readiness:2,load:5,playback:10}});
    films.length=0;m.scheduleLogin(connection);await new Promise(r=>setTimeout(r,3));assert.deepEqual([films.length,v.loads],[0,0]);
    m.unlock();assert.ok(MUSK_FILMS.includes(v.src),'the press itself asks for the file');m.dispose();
  }
});
test('mobile audible-play rejection retries muted once and still waits for ended',async()=>{
  const v=new Video();let plays=0;v.play=()=>{plays++;return v.muted?Promise.resolve():Promise.reject(Error('NotAllowedError'));};
  const m=createServiceMedia(v,{...reelOff,getAudio:()=>({muted:false,volume:1})});
  const p=m.play();await flush();assert.equal(plays,2);assert.equal(v.muted,true);assert.equal(v.hidden,false);
  v.dispatchEvent(new Event('ended'));assert.equal(await p,'ended');m.dispose();
});
test('gesture calls play synchronously; blocked audio AND muted playback fails closed',async()=>{
  const v=new Video();let plays=0;v.play=()=>{plays++;return Promise.reject(Error('blocked'));};
  const m=createServiceMedia(v,{...reelOff,getAudio:()=>({muted:false,volume:1})});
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
    // G8L-211 W2-B C13 (指令結果推送合約 v0.4 §1.1) adds only the CLOSED (UNKNOWN_CLOSED) notice; it is folded back here.
    // G4 Q20 preserves the composition; receipt notices and inventory lifecycle are tested behaviorally.
    const current=f==='merchant-frozen-ui.mjs'?read(p).replaceAll('\r\n','\n')
      .replace("WAITING_CONFIRMATION:'等待伺服器確認',CONFIRMED:'伺服器已確認交易'", "WAITING_CONFIRMATION:'等待伺服器確認與資料更新',CONFIRMED:'伺服器已確認，資料已更新'")
      .replace("  const inventoryChanged=event=>controller.applyInventory(event.detail);\n  window.addEventListener?.('inventory-state',inventoryChanged);\n  scene.dispose=()=>window.removeEventListener?.('inventory-state',inventoryChanged);\n", '')
      // G8L-211 U3/U4 (12/05): quick sale/purchase confirm and the bag multi-sell are new behaviour (test-g211-merchant-quick-trade); folded back here.
      .replace("  // G8L-211 U3/U4 (Legacy NpcStore.js:1022): a single or non-stackable item skips the quantity step; unknown stackability keeps it.\n  const single=(itemId,amount)=>amount===1||window.roAssetResolver?.resolveItemAsset?.(itemId)?.stackable===false;\n  const sellRow=item=>shop?.sell.find(r=>r.inventoryIndex===item.inventoryIndex&&r.itemId===item.itemId);\n  const stop=()=>{queue.length=0;queueAwait=false;paintMulti();};\n  const submit=(row,operation,quantity)=>void controller.submit(shop,row,operation,quantity).then(sent=>{if(sent===false)stop();},e=>{stop();notice.textContent=e.message;});\n  // U3 multi-sell: Native sells one row per command, so the picked rows go out one after another, each after the previous\n  // trade is confirmed and the pushed bag has refreshed the sell rows; a refusal or an unsure result stops the rest.\n  const picked=new Map(),queue=[];let multi=false,queueAwait=false;\n  const pickKey=item=>`${item.inventoryIndex}:${item.itemId}`;\n  const pump=()=>{\n    if(!queue.length||pending()||loading())return;\n    if(queueAwait){\n      if(controller.state==='CONFIRMED'){queueAwait=false;}\n      else if(['REJECTED','UNCERTAIN','CLOSED','CHECKING'].includes(controller.state)){notice.textContent+=`（其餘 ${queue.length} 項未賣出）`;queue.length=0;queueAwait=false;return;}\n      else return;\n    }\n    const next=queue[0],row=sellRow(next);\n    if(row&&row.inventoryGeneration!==lastSnapshot?.inventoryGeneration)return; // wait for the pushed bag after the last trade\n    queue.shift();\n    if(!row){pump();return;}\n    queueAwait=true;submit(row,'SELL',Math.min(next.amount,row.amount));\n  };\n", "")
      .replace("    const row=sellRow(item);\n", "    const row=shop?.sell.find(r=>r.inventoryIndex===item.inventoryIndex&&r.itemId===item.itemId);\n")
      .replace("    if(single(row.itemId,row.amount)){tradeConfirmDialog(scene,'販賣',[{item,quantity:row.amount,unitPrice:row.unitPrice}],()=>submit(row,'SELL',row.amount));return;}\n", "")
      .replace("  },()=>mode==='sell'?'雙擊選擇販賣數量':'道具',{categories:true,select:{active:()=>multi&&mode==='sell',has:item=>picked.has(pickKey(item)),\n    toggle:item=>{const key=pickKey(item);if(picked.has(key))picked.delete(key);else if(sellRow(item))picked.set(key,item);paintMulti();}}});\n  const multiBar=create('div','town-service-foot town-service-multi'),multiToggle=create('button','','多選'),multiSell=create('button','primary','賣出所選');\n  multiToggle.type='button';multiSell.type='button';multiBar.append(multiToggle,multiSell);\n  const paintMulti=()=>{multiBar.hidden=mode!=='sell';multiToggle.setAttribute('aria-pressed',String(multi));multiToggle.textContent=multi?'取消多選':'多選';\n    multiSell.hidden=!multi;multiSell.textContent=`賣出所選（${picked.size}）`;multiSell.disabled=!picked.size||pending()||loading()||queue.length>0;multiToggle.disabled=queue.length>0;};\n  multiToggle.addEventListener('click',()=>{multi=!multi;picked.clear();paintMulti();bagWindow.render();});\n  multiSell.addEventListener('click',()=>{\n    const lines=[...picked.values()].flatMap(item=>{const row=sellRow(item);return row?[{item,row,quantity:row.amount,unitPrice:row.unitPrice}]:[];});\n    if(!lines.length||pending())return;\n    tradeConfirmDialog(scene,'販賣',lines,()=>{\n      queue.splice(0,queue.length,...lines.map(({row})=>({inventoryIndex:row.inventoryIndex,itemId:row.itemId,amount:row.amount})));\n      queueAwait=false;multi=false;picked.clear();paintMulti();bagWindow.render();pump();\n    });\n  });\n  bagWindow.frame.append(multiBar);\n", "  },()=>mode==='sell'?'雙擊選擇販賣數量':'道具',{categories:true});\n")
      .replace("      // U4: a non-stackable offer (equipment) is bought one at a time: double-click goes straight to the confirm window.\n      if(mode==='buy'&&window.roAssetResolver?.resolveItemAsset?.(row.itemId)?.stackable===false){\n        line.title='雙擊購買';\n        bindDoubleActivate(line,()=>{if(!pending()&&!loading()&&shop)tradeConfirmDialog(scene,'購買',[{item,quantity:1,unitPrice:row.unitPrice}],()=>submit(row,'BUY',1));});\n      }\n", "")
      .replace("  const tabbar=tabs([['buy','購買'],['sell','販賣']],id=>{mode=id;multi=false;picked.clear();paintMulti();categories.hidden=mode!=='buy';categories.style.display=mode==='buy'?stripLayout():'none';quantities.clear();paintRows();});\n", "  const tabbar=tabs([['buy','購買'],['sell','販賣']],id=>{mode=id;categories.hidden=mode!=='buy';categories.style.display=mode==='buy'?stripLayout():'none';quantities.clear();paintRows();});\n")
      .replace("    paintRows();paintMulti();pump();\n", "    paintRows();\n"):read(p);
    const a=current.replaceAll('\r\n','\n')
      .replace("roWindow('精煉','Sindri and Brok')", "roWindow('精煉','辛德里與布羅克')")
      // G8L-211 W2 fix4 (連線鐵律 8) adds only the CHECKING (結果確認中) notice; it is folded back here.
      .replace(",CHECKING:'結果確認中'", '')
      .replace("['REJECTED','UNCERTAIN','CHECKING','RECONCILING'", "['REJECTED','UNCERTAIN','RECONCILING'")
      .replace(":state==='CHECKING'?'結果確認中':state==='REJECTED'", ":state==='REJECTED'")
      .replace(",CLOSED:'結果未定（已結案），請以目前的背包、倉庫與金錢為準'};", '};')
      .replace("['REJECTED','UNCERTAIN','RECONCILING','WAITING_CONFIRMATION','CLOSED']", "['REJECTED','UNCERTAIN','RECONCILING','WAITING_CONFIRMATION']")
      // G8L-211 fix7 (96a1bf8f9) adds only the bounded-read refusal text; fold it before the CLOSED prefix.
      .replace("state==='REJECTED'&&detail==='讀取逾時，請手動重新讀取'?detail:", '')
      .replace("notice.textContent=state==='CLOSED'?String(detail||''):state==='REJECTED'", "notice.textContent=state==='REJECTED'")
      .replace("if(state==='REJECTED'||state==='CLOSED')setPhase", "if(state==='REJECTED')setPhase")
      // G8L-211 W2-B r1 (b2): an unknown refusal code shows a generic Chinese line; folded back here.
      .replace("`精煉遭拒絕：${/[一-鿿]/.test(String(detail||''))?detail:'請重新選擇後再試'}`", "`精煉遭拒絕：${detail||''}`");
    assert.equal(a.slice(a.indexOf(start),a.indexOf(end)),b.slice(b.indexOf(start),b.indexOf(end)),f);
  }
  // Full reviewed app identity replaces the obsolete pre-G95 whole-app pin.
});
test('existing API admission handles service_enter before generic NPC payload path',()=>{
  const source=read('ops/ro-stack/dashboard.mjs');
  assert.ok(source.indexOf("} else if (action === 'service_enter')")<source.indexOf("} else if (action.startsWith('service_')"));
  assert.match(source,/command\.receipt = parseServiceEntryReceipt/);
  // ownershipActions is built from the command table (command-table.mjs); rolloutGatedActions is still a literal in dashboard.mjs.
  assert.match(source,/const ownershipActions = new Set\(ownershipActionsFrom\(/);
  assert.ok(ownershipActionsFrom({AUCTION_ACTIONS,CHAT_ACTIONS,VOICE_ACTION}).includes('service_enter'));
  assert.match(source.slice(source.indexOf('const rolloutGatedActions'),source.indexOf(']);',source.indexOf('const rolloutGatedActions'))),/'service_enter'/);
  const a=source.indexOf('async function readOwnershipCommand('),b=source.indexOf('\n// TODO(G8L-211): the manual-travel block',a);// G8L-211 W2-A renamed the server-internal reader (getOwnershipCommand is now its alias, followed by the browser view); end the slice before the alias so only the reader is evaluated
  const fn=runInNewContext(`(${source.slice(a,b).trim()})`,{Number,commandIdPattern:/^[0-9a-f-]{36}$/,HttpError:Error,escapeSql:s=>s,parseOwnershipCommandRow:()=>({...command}),
    sql:async s=>s.includes('HEX(')?JSON.stringify(receipt):'row',decodeHexText:s=>s,parseServiceEntryReceipt,isKafraAction:()=>false,
    AUCTION_ACTIONS,isGachaAction,worldTree:createWorldTreeServer({HttpError:Error}),
    stateSseBroker:{clearWake(){}}});// G8L-211: a ended command clears its push wake hint
  return fn({characterId:7,accountId:8},7,commandId).then(c=>assert.deepEqual(JSON.parse(JSON.stringify(c.receipt)),receipt));
});
// Heimdall URLs get public immutable only after the startup check matched the bytes to the sha. These file names carry the
// hash of the fixture bytes, so the same verifyServiceMedia that checks the real manifest admits them.
const FIXTURE_BYTES=Buffer.from('0123456789'),FIXTURE_SHA=createHash('sha256').update(FIXTURE_BYTES).digest('hex');
const bound=url=>url.replace(/.[0-9a-f]{12}./,'.'+FIXTURE_SHA.slice(0,12)+'.');
const heimdallRow=(url,file)=>({file:file.slice(1),hashed:true,cache:'public-immutable',sha256:FIXTURE_SHA,bytes:FIXTURE_BYTES.length,
  type:url.endsWith('.mp4')?'video/mp4':'image/webp'});
verifyServiceMedia(SERVICE_HEIMDALL_MEDIA.map(a=>heimdallRow(a.url,bound(a.url))),()=>FIXTURE_BYTES);
function http(range,method='GET',pathname=bound(SERVICE_FILM),extra={}){
  const result={},content=FIXTURE_BYTES;
  result.handled=serveServiceEntryMedia(pathname,content,{writeHead:(status,headers)=>Object.assign(result,{status,headers}),end:body=>result.body=body},{method,headers:{...(range?{range}:{}),...extra}});return result;
}
test('exact Heimdall immutable URLs serve correct MIME, length, full GET and HEAD',()=>{
  const r=http();assert.equal(r.status,200);assert.equal(r.headers['content-type'],'video/mp4');assert.equal(r.headers['content-length'],10);
  assert.equal(r.headers['cache-control'],'public, max-age=31536000, immutable');assert.equal(http(null,'HEAD').body,undefined);
  assert.equal(http(null,'GET',bound(HEIMDALL_ASSETS.art.url)).headers['content-type'],'image/webp');assert.equal(http(null,'GET','/other.mp4').handled,false);
});
test('MP4 bounded, open and suffix ranges return exact 206 bytes and lengths',()=>{
  for(const [range,want,cr] of [['bytes=2-5','2345','bytes 2-5/10'],['bytes=7-','789','bytes 7-9/10'],['bytes=-3','789','bytes 7-9/10']]){
    const r=http(range);assert.equal(r.status,206);assert.equal(r.body.toString(),want);assert.equal(r.headers['content-length'],want.length);assert.equal(r.headers['content-range'],cr);
  }
  for(const range of ['bytes=99-','bytes=4-2','bytes=-0','bytes=-','bytes=1-2,4-5'])assert.equal(http(range).status,416);
  assert.equal(http('bytes=1-2','GET',bound(SERVICE_FILM),{'if-range':'other'}).status,200);
  for(const url of [...MUSK_FILMS,LEGACY_HEIMDALL_ASSETS.video.url])assert.equal(http('bytes=2-5','GET',bound(url)).status,206);
});
test('Heimdall URLs whose bytes do not match the sha are not immutable, for every manifest-listed Heimdall file',()=>{
  const logs=[];
  verifyServiceMedia(SERVICE_HEIMDALL_MEDIA.map(a=>heimdallRow(a.url,a.url)),()=>FIXTURE_BYTES,line=>logs.push(line));
  assert.equal(logs.length,SERVICE_HEIMDALL_MEDIA.length);
  for(const a of SERVICE_HEIMDALL_MEDIA){
    assert.ok(logs.some(line=>line.startsWith('SERVICE_MEDIA_NOT_IMMUTABLE '+a.url.slice(1)+' ')),a.url);
    for(const method of ['GET','HEAD'])assert.equal(http(null,method,a.url).handled,false,method+' '+a.url);
    assert.equal(http('bytes=2-5','GET',a.url).handled,false);
  }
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
