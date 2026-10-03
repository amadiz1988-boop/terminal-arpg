import test from 'node:test';
import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
import {ServiceEntrySession} from '../ops/ro-stack/dashboard/service-entry-session.mjs';
import {parseServiceEntryReceipt,serviceEntryReady} from '../ops/ro-stack/dashboard/service-entry-contract.mjs';
import {ENTRY_COOLDOWN_MS} from '../ops/ro-stack/service-entry-admission.mjs';
import {diagnose} from './diagnose-world-tree-service-switch.mjs';
const endpoints={MERCHANT:'G8L_HubMerchant',REFINE:'G8L_HubRefine',KAFRA:'#G8L_HubStorage',CARD_SYNTHESIS:'G8L_HubCardSynth'};
const id='123e4567-e89b-42d3-a456-426614174000';
for(const [kind,npc] of Object.entries(endpoints))test(`${kind} direct receipt opens only after matching authority readback`,async()=>{
  const receipt={operation:'SERVICE_ENTER',status:'CONFIRMED',commandId:id,serviceKind:kind,npcName:npc,
    targetMap:'g8l_hub',originMap:'g8l_hub',entryMode:'SAME_MAP',travelMode:'HUB_DIRECT',ready:true,x:10,y:10,resultingRevision:21};
  const command={commandId:id,charId:7,action:'service_enter',status:'CONFIRMED',resultingRevision:21,receipt};
  const snapshot={charId:7,revision:21,consistent:true,available:true,map:'g8l_hub',shops:[{npcName:npc,targetMap:'g8l_hub'}],
    services:[{npcName:npc,targetMap:'g8l_hub'}],service:{npc,map:'g8l_hub'}};
  const controller={charId:7,available:true,controller:'SERVER_AGENT',ownershipState:'SERVER_AGENT',agentEnabled:true,revision:21,
    liveStatus:{revision:21,map:'g8l_hub',x:10,y:10,fresh:true,resident:true}};
  let posts=0,films=0,reads=0;const storage=new Map();
  const session=new ServiceEntrySession({newId:()=>id,wait:async()=>{},attempts:2,
    storage:{getItem:k=>storage.get(k)??null,setItem:(k,v)=>storage.set(k,v),removeItem:k=>storage.delete(k)},
    request:async(p,o)=>{
      if(p.endsWith('/ownership'))return {ownership:{charId:7,owner:'SERVER_AGENT',ownershipState:'SERVER_AGENT',agentEnabled:true,revision:20}};
      if(p.endsWith('/controller'))return controller;
      if(o?.method==='POST'){posts++;return {command:{...command,status:'QUEUED',receipt:null}};}
      if(p.includes('/commands/'))return {command};reads++;return snapshot;
    }});
  assert.equal(await session.enter(kind,7,async()=>{films++;return 'ended';}),true);
  assert.equal(posts,1);assert.equal(films,0);assert.equal(reads,2);
  const intent={commandId:id,charId:7,serviceKind:kind};
  assert.equal(serviceEntryReady(command,snapshot,intent,controller),true);
  for(const change of [{status:'ACCEPTED'},{receipt:{...receipt,ready:false}},{receipt:{...receipt,npcName:'G8L_HubMerchant_evil'}}])
    assert.equal(serviceEntryReady({...command,...change},snapshot,intent,controller),false);
  for(const change of [{fresh:false},{revision:20},{map:'prontera'}])
    assert.equal(serviceEntryReady(command,snapshot,intent,{...controller,liveStatus:{...controller.liveStatus,...change}}),false);
  for(const change of [{originMap:'prontera'},{targetMap:'prontera'},{entryMode:'CROSS_MAP'},{entryMode:undefined}])
    assert.equal(parseServiceEntryReceipt({...receipt,...change}),null);
});
test('750ms reuses the existing Dashboard and Native authority seam',()=>assert.equal(ENTRY_COOLDOWN_MS,750));
for(const local of [true,false])test(`${local?'Hub':'outside Hub'} polling keeps the original total budget and pending command`,async()=>{
  const delays=[],values=new Map();let polls=0,posts=0;
  const session=new ServiceEntrySession({newId:()=>id,wait:async ms=>delays.push(ms),
    storage:{getItem:k=>values.get(k)??null,setItem:(k,v)=>values.set(k,v),removeItem:k=>values.delete(k)},
    request:async(p,o)=>{
      if(p.endsWith('/ownership'))return {ownership:{charId:7,owner:'SERVER_AGENT',ownershipState:'SERVER_AGENT',agentEnabled:true,revision:20}};
      if(p.endsWith('/controller'))return {charId:7,available:true,controller:'SERVER_AGENT',ownershipState:'SERVER_AGENT',agentEnabled:true,revision:20,
        liveStatus:{revision:20,map:local?'g8l_hub':'prontera',fresh:true,resident:true}};
      if(o?.method==='POST'){posts++;return {};}
      polls++;return {command:{charId:7,commandId:id,action:'service_enter',status:'QUEUED'}};
    }});
  assert.equal(await session.enter('MERCHANT',7,async()=>'ended'),false);
  assert.equal(polls,local?93:90);assert.equal(posts,1);
  assert.equal(delays.reduce((a,b)=>a+b,0),90000);
  assert.deepEqual(delays.slice(0,4),Array(4).fill(local?250:1000));
  assert.equal(delays.at(-1),1000);assert.equal(JSON.parse(values.get('service-entry-pending-7')).commandId,id);
});
test('diagnostic distinguishes unconditional NPC approach from guarded Hub direct entry',()=>{
  const common='void tick_service_entry( service_entry_npc_valid( persistent_agent_state_complete_service(';
  const before=common+' if (!service_approach_ready(runtime, nd)) return; static TIMER_FUNC(persistent_agent_service_tick)';
  const after=common+' runtime.service_entry_origin_map == pa_service_hub::map_name '+
    'mapindex_id2name(sd->mapindex) == pa_service_hub::map_name && nd->m == sd->m '+
    'if (!hub_direct && !service_approach_ready(runtime, nd)) return; static TIMER_FUNC(persistent_agent_service_tick)';
  const data={state:'INTERVAL 750000 MICROSECOND INTERVAL 750000 MICROSECOND',webCooldown:'ENTRY_COOLDOWN_MS = 750;'};
  assert.deepEqual(diagnose({...data,native:before}).rootCause,['PA_MOVE_TO_NPC','NPC_RANGE_GATE']);
  assert.equal(diagnose({...data,native:after}).hubDirect,true);
  assert.equal(diagnose({...data,native:after}).cooldownParity,true);
  assert.throws(()=>diagnose({...data,native:after,entryEvidence:{result:'PASS',source_sha256:'wrong'}}),/PROVENANCE/);
});
test('entry cooldown is isolated from service transaction and pending-verification code',()=>{
  for(const file of ['merchant-contract.mjs','refine-contract.mjs','kafra-contract.mjs','card-synthesis-contract.mjs']){
    const text=readFileSync(new URL(`../ops/ro-stack/dashboard/${file}`,import.meta.url),'utf8');
    assert.doesNotMatch(text,/ENTRY_COOLDOWN_MS|HUB_DIRECT/);
  }
});
