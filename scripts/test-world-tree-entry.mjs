import test from 'node:test';
import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
import {runInNewContext} from 'node:vm';
import {ServiceEntrySession} from '../ops/ro-stack/dashboard/service-entry-session.mjs';
import {parseServiceEntryReceipt, serviceEntryPresentation} from '../ops/ro-stack/dashboard/service-entry-contract.mjs';
import {kafraServiceProjection} from '../ops/ro-stack/dashboard/kafra-contract.mjs';

// B2 (D31): service entry is admission (POST -> QUEUED row) + Native's pushed CONFIRMED row joined with the pushed live fields
// (rAthena clif.cpp packet_db dispatch owns the result; roBrowser NetworkManager hookPacket reacts to the push). The shipped
// state-delta command bus (fake timers) carries rows and live fields; command-wait.mjs installs the real CommandTracking.
// Retired here: the per-entry GET /controller and the empty POST {} answer standing in for a result.
const busCtx = {setTimeout, clearTimeout, AbortController};
busCtx.globalThis = busCtx;
runInNewContext(readFileSync(new URL('../ops/ro-stack/dashboard/state-delta.js', import.meta.url), 'utf8'), busCtx);
const id='123e4567-e89b-42d3-a456-426614174000';
const endpoints={MERCHANT:'G8L_HubMerchant',REFINE:'G8L_HubRefine',KAFRA:'#G8L_HubStorage',AUCTION:'G8L_HubAuction'};
const controller=(map,revision=20)=>({charId:7,available:true,controller:'SERVER_AGENT',ownershipState:'SERVER_AGENT',agentEnabled:true,revision,
  liveStatus:{map,revision,fresh:true,resident:true,x:19,y:16}});
function fixture({kind='MERCHANT',origin='g8l_hub',initialMap=origin,storage,readiness=true,postFailure=false,autoPush=true}={}) {
  const values=new Map();storage??={getItem:k=>values.get(k)??null,setItem:(k,v)=>values.set(k,v),removeItem:k=>values.delete(k)};
  const timers=new Map();let nextTimer=1;
  const bus=busCtx.StateDelta.createCommandBus({setTimer:(fn,ms)=>{timers.set(nextTimer,{fn,ms});return nextTimer++;},clearTimer:t=>timers.delete(t)});
  globalThis.StateDelta={commands:bus};
  let posts=0,films=0;const requests=[],events=[];
  const receipt={operation:'SERVICE_ENTER',status:'CONFIRMED',commandId:id,serviceKind:kind,npcName:endpoints[kind],targetMap:'g8l_hub',x:14,y:19,
    travelMode:origin==='g8l_hub'?'WALK_FALLBACK':'TELEPORT',entryMode:origin==='g8l_hub'?'SAME_MAP':'CROSS_MAP',originMap:origin,ready:readiness,resultingRevision:21};
  const row=(status,extra={})=>({charId:7,commandId:id,action:'service_enter',status,reasonCode:null,expectedRevision:20,resultingRevision:null,receipt:null,...extra});
  const confirmed=()=>row('CONFIRMED',{resultingRevision:21,receipt});
  const snapshot={charId:7,revision:21,consistent:true,available:true,map:'g8l_hub',shops:[{npcName:endpoints[kind],targetMap:'g8l_hub'}],
    services:[{npcName:endpoints[kind],targetMap:'g8l_hub'}],service:{npc:endpoints[kind],map:'g8l_hub'}};
  // Native's push after the admission: the live fields move to the Hub at the receipt revision, then the CONFIRMED row.
  const push=()=>{bus.observe(7,'delta',{map:'g8l_hub',mode:'SERVICE_INTERACTION',rev:21});bus.deliver({command:confirmed()});};
  const request=async(path,options)=>{
    requests.push({path,options});
    if(path.endsWith('/ownership'))return {ownership:{charId:7,owner:'SERVER_AGENT',ownershipState:'SERVER_AGENT',agentEnabled:true,revision:20,agentMode:'PERSISTENT_IDLE'}};
    if(path.endsWith('/controller'))assert.fail('service entry never reads the controller');
    if(options?.method==='POST'){posts++;if(autoPush)setImmediate(push);if(postFailure){postFailure=false;throw Error('network');}return {command:row('QUEUED')};}
    if(path.includes('/commands/'))return {command:confirmed()};
    return snapshot;
  };
  bus.observe(7,'full',{map:initialMap,mode:'PERSISTENT_IDLE',rev:20,owner:'SERVER_AGENT',own:'SERVER_AGENT',resident:true});
  const session=new ServiceEntrySession({request,storage,newId:()=>id,update:(state,detail)=>events.push({state,detail})});
  // The caller passes its already-rendered controller as the first-frame hint (app.js serviceEntryController).
  const enter=(k,play,options={})=>session.enter(k,7,play,{controllerHint:controller(initialMap),...options});
  return {session,enter,storage,receipt,requests,events,bus,timers,push,play:async()=>{films++;return 'ended';},get posts(){return posts;},get films(){return films;}};
}
const flush=async(n=8)=>{for(let i=0;i<n;i+=1)await new Promise(r=>setImmediate(r));};
for(const kind of Object.keys(endpoints))test(`${kind} inside Hub uses Native SAME_MAP readiness without a film or client route`,async()=>{
  const f=fixture({kind});assert.equal(await f.enter(kind,f.play),true);
  assert.equal(f.films,0);assert.equal(f.posts,1);assert.equal(f.events.at(-1).detail.mediaResult,'local');
  assert.equal(f.events.at(-1).state,'READY');
  const payload=JSON.parse(f.requests.find(r=>r.options?.method==='POST').options.body);
  assert.deepEqual(Object.keys(payload).sort(),['action','commandId','expectedRevision','serviceKind']);
  f.session.leave(7);assert.equal(f.requests.filter(r=>r.options).length,1); // closing never sends farm/return/cancel
});
for(const kind of Object.keys(endpoints))test(`${kind} outside Hub waits for full ended playback`,async()=>{
  const f=fixture({kind,origin:'alberta'});let end;
  const run=f.enter(kind,()=>new Promise(resolve=>{end=resolve;}));
  await flush();
  // the film plays in the TRANSITION state (service-entry-session.mjs); READY only after it ended
  assert.equal(f.session.state,'TRANSITION');assert.equal(f.session.busy,true);
  assert.ok(f.events.every(e=>e.state!=='READY'));
  assert.equal(await f.enter('KAFRA',f.play),false);
  end('ended');assert.equal(await run,true);assert.equal(f.session.state,'READY');
});
for(const kind of Object.keys(endpoints))test(`${kind} authoritative receipt starts deferred playback before service data mounts`,async()=>{
  // A stale local first-frame hint cannot decide the server's CROSS_MAP obligation.
  const f=fixture({kind,origin:'alberta',initialMap:'g8l_hub',autoPush:false});let end,plays=0;
  const run=f.enter(kind,()=>{plays++;return new Promise(resolve=>{end=resolve;});});
  await flush();
  // service-entry-session.mjs serviceSnapshotPath: only MERCHANT has ?view=state.
  const snapshotPath=`/api/${kind.toLowerCase()}${kind==='MERCHANT'?'?view=state':''}`;
  const serviceReads=()=>f.requests.filter(r=>r.path===snapshotPath).length;
  assert.equal(plays,0,'the local hint and QUEUED admission cannot start playback');
  assert.equal(serviceReads(),0);assert.equal(f.posts,1);
  f.push();await flush();
  assert.equal(plays,1,'the matching pushed receipt was consumed and started CROSS_MAP playback');
  assert.equal(typeof end,'function');
  assert.equal(serviceReads(),0,'receipt consumption cannot mount service data before playback ends');
  assert.equal(f.session.busy,true);assert.ok(f.events.every(e=>e.state!=='READY'));
  assert.equal(await f.enter('KAFRA',f.play),false);
  end('ended');assert.equal(await run,true);assert.equal(f.session.state,'READY');
  // PR #372 (be0f8adeb): a new entry's CONFIRMED receipt plus pushed live opens READY; the later service list cannot veto it.
  assert.equal(serviceReads(),0,'a new entry reads no service snapshot');
  assert.equal(f.events.at(-1).detail.snapshot,undefined,'READY carries the receipt, not a snapshot');
  assert.deepEqual(f.events.at(-1).detail.receipt,f.receipt);
  assert.equal(f.events.at(-1).detail.mediaResult,'ended');
  assert.equal(plays,1);assert.equal(f.posts,1);
});
test('stale local hint cannot waive authoritative CROSS_MAP playback',async()=>{
  const f=fixture({initialMap:'g8l_hub',origin:'alberta'});
  assert.equal(await f.enter('MERCHANT',f.play),true);assert.equal(f.films,1);
});
test('unready SAME_MAP receipt never mounts despite skipping the film',async()=>{
  const f=fixture({readiness:false});assert.equal(await f.enter('MERCHANT',f.play),false);
  assert.equal(f.films,0);assert.equal(f.session.state,'ERROR');assert.ok(f.events.every(e=>e.state!=='READY'));
});

test('same-Hub inconsistent service list cannot veto a confirmed new entry',async()=>{
  // PR #372: the list is read once when the window opens, after READY. A new entry never asks for it,
  // so a list that would have been inconsistent cannot turn a confirmed arrival into an error.
  const f=fixture();let reads=0;const original=f.session.request;
  f.session.request=async(p,o)=>{
    const result=await original(p,o);
    if(p==='/api/merchant?view=state'){reads++;return {...result,consistent:false};}
    return result;
  };
  assert.equal(await f.enter('MERCHANT',f.play),true);
  assert.equal(reads,0,'a new entry never reads the service list');
  assert.equal(f.films,0);assert.equal(f.posts,1);
  assert.equal(f.events.at(-1).state,'READY');
  assert.equal(f.events.at(-1).detail.snapshot,undefined);
  assert.equal(f.storage.getItem('service-entry-pending-7'),null);
  assert.ok(f.storage.getItem('service-entry-ready-7'),'the confirmed intent is kept for an explicit reopen');
});
test('100 alternating local entry calls retain one command and no film',async()=>{
  const f=fixture();const run=f.enter('MERCHANT',f.play);
  const results=await Promise.all(Array.from({length:100},(_,i)=>f.enter(Object.keys(endpoints)[i%3],f.play)));
  assert.ok(results.every(r=>r===false));assert.equal(await run,true);assert.equal(f.posts,1);assert.equal(f.films,0);
});
test('local ambiguous POST keeps the same command and its join; the pushed result decides with no resend or film',async()=>{
  const f=fixture({postFailure:true,autoPush:false});const run=f.enter('MERCHANT',f.play);
  await flush();
  assert.equal(f.session.state,'CHECKING','unknown acceptance shows 結果確認中');
  assert.equal(JSON.parse(f.storage.getItem('service-entry-pending-7')).commandId,id);
  f.push();
  assert.equal(await run,true);assert.equal(f.posts,1);assert.equal(f.films,0);
  assert.ok(!f.requests.some(r=>r.path.includes('/commands/')),'no GET of the command');
});
test('persisted cross-map entry still plays after reload when character is already in Hub',async()=>{
  const f=fixture({origin:'alberta',initialMap:'g8l_hub'});
  f.storage.setItem('service-entry-pending-7',JSON.stringify({charId:7,presentation:'FULL',action:'service_enter',commandId:id,expectedRevision:20,serviceKind:'MERCHANT'}));
  assert.equal(await f.enter('MERCHANT',f.play),true);assert.equal(f.posts,0);assert.equal(f.films,1);
  assert.equal(f.requests.filter(r=>r.path.includes('/commands/')).length,1,'a resumed intent gets one lookup');
});
test('presentation hint requires fresh character-bound authority',()=>{
  assert.equal(serviceEntryPresentation(controller('g8l_hub'),7),'LOCAL');
  for(const c of [{...controller('g8l_hub'),charId:8},{...controller('g8l_hub'),controller:'CLIENT'},
    {...controller('g8l_hub'),liveStatus:{...controller('g8l_hub').liveStatus,fresh:false}},
    {...controller('g8l_hub'),revision:19}])assert.equal(serviceEntryPresentation(c,7),'DEFERRED');
});
test('invalid same-Hub receipt cannot waive a transfer or change its destination',()=>{
  const f=fixture();assert.ok(parseServiceEntryReceipt(f.receipt));
  for(const delta of [{originMap:'alberta'},{targetMap:'alberta'},{travelMode:'TELEPORT'},{entryMode:'CLIENT_LOCAL'}])
    assert.equal(parseServiceEntryReceipt({...f.receipt,...delta}),null);
});
test('Hub Kafra endpoint requires the Native descriptor; map alone never creates readiness',()=>{
  const service={map:'g8l_hub',npc:'#G8L_HubStorage',storageMenuIndex:1};
  assert.equal(kafraServiceProjection('g8l_hub',{service}),service);
  assert.equal(kafraServiceProjection('g8l_hub',{},service),null);
  for(const change of [{map:'prontera'},{npc:'client-selected'},{storageMenuIndex:2}])
    assert.equal(kafraServiceProjection('g8l_hub',{service:{...service,...change}}),null);
  const legacy={map:'alberta',npc:'kaf_alberta2',storageMenuIndex:2};
  assert.equal(kafraServiceProjection('alberta',{service},legacy),legacy);
});
