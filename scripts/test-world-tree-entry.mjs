import test from 'node:test';
import assert from 'node:assert/strict';
import {ServiceEntrySession} from '../ops/ro-stack/dashboard/service-entry-session.mjs';
import {parseServiceEntryReceipt, serviceEntryPresentation} from '../ops/ro-stack/dashboard/service-entry-contract.mjs';
import {kafraServiceProjection} from '../ops/ro-stack/dashboard/kafra-contract.mjs';

const id='123e4567-e89b-42d3-a456-426614174000';
const endpoints={MERCHANT:'G8L_HubMerchant',REFINE:'G8L_HubRefine',KAFRA:'#G8L_HubStorage',AUCTION:'G8L_HubAuction'};
const controller=(map,revision=20)=>({charId:7,available:true,controller:'SERVER_AGENT',ownershipState:'SERVER_AGENT',agentEnabled:true,revision,
  liveStatus:{map,revision,fresh:true,resident:true,x:19,y:16}});
function fixture({kind='MERCHANT',origin='g8l_hub',initialMap=origin,storage,readiness=true,postFailure=false}={}) {
  const values=new Map();storage??={getItem:k=>values.get(k)??null,setItem:(k,v)=>values.set(k,v),removeItem:k=>values.delete(k)};
  let posts=0,films=0,initial=true;const requests=[],events=[];
  const receipt={operation:'SERVICE_ENTER',status:'CONFIRMED',commandId:id,serviceKind:kind,npcName:endpoints[kind],targetMap:'g8l_hub',x:14,y:19,
    travelMode:origin==='g8l_hub'?'WALK_FALLBACK':'TELEPORT',entryMode:origin==='g8l_hub'?'SAME_MAP':'CROSS_MAP',originMap:origin,ready:readiness,resultingRevision:21};
  const snapshot={charId:7,revision:21,consistent:true,available:true,map:'g8l_hub',shops:[{npcName:endpoints[kind],targetMap:'g8l_hub'}],
    services:[{npcName:endpoints[kind],targetMap:'g8l_hub'}],service:{npc:endpoints[kind],map:'g8l_hub'}};
  const request=async(path,options)=>{
    requests.push({path,options});
    if(path.endsWith('/ownership'))return {ownership:{charId:7,owner:'SERVER_AGENT',ownershipState:'SERVER_AGENT',agentEnabled:true,revision:20}};
    if(path.endsWith('/controller')){const map=initial?initialMap:'g8l_hub';initial=false;return controller(map,posts?21:20);}
    if(options?.method==='POST'){posts++;if(postFailure){postFailure=false;throw Error('network');}return {};}
    if(path.includes('/commands/'))return {command:{charId:7,commandId:id,action:'service_enter',status:'CONFIRMED',resultingRevision:21,receipt}};
    return snapshot;
  };
  const session=new ServiceEntrySession({request,storage,newId:()=>id,wait:async()=>{},attempts:2,update:(state,detail)=>events.push({state,detail})});
  return {session,storage,receipt,requests,events,play:async()=>{films++;return 'ended';},get posts(){return posts;},get films(){return films;}};
}
for(const kind of Object.keys(endpoints))test(`${kind} inside Hub uses Native SAME_MAP readiness without a film or client route`,async()=>{
  const f=fixture({kind});assert.equal(await f.session.enter(kind,7,f.play),true);
  assert.equal(f.films,0);assert.equal(f.posts,1);assert.equal(f.events.at(-1).detail.mediaResult,'local');
  const payload=JSON.parse(f.requests.find(r=>r.options?.method==='POST').options.body);
  assert.deepEqual(Object.keys(payload).sort(),['action','commandId','expectedRevision','serviceKind']);
  f.session.leave(7);assert.equal(f.requests.filter(r=>r.options).length,1); // closing never sends farm/return/cancel
});
for(const kind of Object.keys(endpoints))test(`${kind} outside Hub waits for full ended playback`,async()=>{
  const f=fixture({kind,origin:'alberta'});let end;
  const run=f.session.enter(kind,7,()=>new Promise(resolve=>{end=resolve;}));
  await new Promise(r=>setImmediate(r));assert.equal(f.session.state,'WAITING_MEDIA');assert.equal(f.session.busy,true);
  assert.equal(await f.session.enter('KAFRA',7,f.play),false);
  end('ended');assert.equal(await run,true);
});
test('stale local hint cannot waive authoritative CROSS_MAP playback',async()=>{
  const f=fixture({initialMap:'g8l_hub',origin:'alberta'});
  assert.equal(await f.session.enter('MERCHANT',7,f.play),true);assert.equal(f.films,1);
});
test('unready SAME_MAP receipt never mounts despite skipping the film',async()=>{
  const f=fixture({readiness:false});assert.equal(await f.session.enter('MERCHANT',7,f.play),false);
  assert.equal(f.films,0);assert.equal(f.session.state,'ERROR');assert.ok(f.events.every(e=>e.state!=='READY'));
});

test('same-Hub final readback can recover freshness without inventing an animation failure',async()=>{
  const f=fixture();let reads=0;const original=f.session.request;
  f.session.request=async(p,o)=>{
    const result=await original(p,o);
    if(p==='/api/merchant?view=state' && ++reads===2)return {...result,consistent:false};
    return result;
  };
  assert.equal(await f.session.enter('MERCHANT',7,f.play),true);
  assert.equal(f.films,0);assert.equal(f.posts,1);
  assert.ok(f.events.some(e=>e.state==='WAITING_ARRIVAL'));
});
test('100 alternating local entry calls retain one command and no film',async()=>{
  const f=fixture();const run=f.session.enter('MERCHANT',7,f.play);
  const results=await Promise.all(Array.from({length:100},(_,i)=>f.session.enter(Object.keys(endpoints)[i%3],7,f.play)));
  assert.ok(results.every(r=>r===false));assert.equal(await run,true);assert.equal(f.posts,1);assert.equal(f.films,0);
});
test('local ambiguous POST retry retains same command and no film',async()=>{
  const f=fixture({postFailure:true});assert.equal(await f.session.enter('MERCHANT',7,f.play),false);
  assert.equal(JSON.parse(f.storage.getItem('service-entry-pending-7')).commandId,id);
  assert.equal(await f.session.enter('MERCHANT',7,f.play),true);assert.equal(f.posts,1);assert.equal(f.films,0);
});
test('persisted cross-map entry still plays after reload when character is already in Hub',async()=>{
  const f=fixture({origin:'alberta',initialMap:'g8l_hub'});
  f.storage.setItem('service-entry-pending-7',JSON.stringify({charId:7,presentation:'FULL',action:'service_enter',commandId:id,expectedRevision:20,serviceKind:'MERCHANT'}));
  // This fixture has no POST on restoration, so make readback revisions explicit.
  const original=f.session.request;f.session.request=async(p,o)=>p.endsWith('/controller')?controller('g8l_hub',21):original(p,o);
  assert.equal(await f.session.enter('MERCHANT',7,f.play),true);assert.equal(f.posts,0);assert.equal(f.films,1);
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
