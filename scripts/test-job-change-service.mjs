import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
import vm from 'node:vm';
import {createLiveStatusView} from '../ops/ro-stack/persistent-agent/web-canary.mjs';
import {jobChangePayload, parseJobChangeOptions, parseJobChangeReceipt, jobChangeReadback, jobChangeSnapshot} from '../ops/ro-stack/dashboard/job-change-contract.mjs';
import {JobChangeSession} from '../ops/ro-stack/dashboard/job-change-session.mjs';
import {readJobChangeModel, readJobChangeReadback} from '../ops/ro-stack/dashboard/job-change-server.mjs';
import {parseServiceEntryReceipt, serviceEntryReady} from '../ops/ro-stack/dashboard/service-entry-contract.mjs';
import {ServiceEntrySession} from '../ops/ro-stack/dashboard/service-entry-session.mjs';
let checks = 0;
const test = async (name, fn) => { await fn(); ++checks; console.log('PASS', name); };
const id = '11111111-2222-4333-8444-555555555555';
const intent = {action:'service_job_change',commandId:id,expectedRevision:4,currentJob:6,nextJob:12};
const receipt = {operation:'JOB_CHANGE',status:'CONFIRMED',commandId:id,charId:9,accountId:3,npcName:'G8L_HubJobChange',targetMap:'g8l_hub',policyVersion:'TEST',currentJob:6,requestedNextJob:12,resultingJobId:12,readback:true,reason:'OK',resultingRevision:7,baseLevelBefore:40,jobLevelBefore:40,baseLevelAfter:40,jobLevelAfter:1};
const command = {action:'service_job_change',commandId:id,charId:9,status:'CONFIRMED',resultingRevision:7,receipt};
const snapshot = {charId:9,accountId:3,revision:4,available:true,consistent:true,currentJob:6,options:[{nextJob:12,displayNameZh:'刺客'},{nextJob:17,displayNameZh:'流氓'}]};
const readback = {fresh:true,consistent:true,character:{revision:7,classId:12,baseLevel:40,jobLevel:1}};
const entry = {operation:'SERVICE_ENTER',status:'CONFIRMED',commandId:id,serviceKind:'JOB_CHANGE',npcName:'G8L_HubJobChange',targetMap:'g8l_hub',resultingRevision:4,ready:true,entryMode:'SAME_MAP',originMap:'g8l_hub',travelMode:'HUB_DIRECT',x:2,y:2,
  jobChange:{policyVersion:'TEST',available:true,currentJob:6,baseLevel:40,jobLevel:40,options:snapshot.options,missing:[],reason:'OK'}};
const state = {charId:9,accountId:3,agentEnabled:true,controlOwner:'SERVER_AGENT',ownershipState:'SERVER_AGENT',revision:4};
const live = {accountId:3,revision:4,fresh:true,resident:true,map:'g8l_hub'};
const model = {character:{revision:4,classId:6,baseLevel:40,jobLevel:40}};
const storage = () => { const rows = new Map(); return {rows,getItem:k=>rows.get(k)??null,setItem:(k,v)=>rows.set(k,v),removeItem:k=>rows.delete(k)}; };
await test('accepted Native full and delta expose job lv skp to joins', async () => {
  const context = {setTimeout, clearTimeout};
  vm.runInNewContext(readFileSync(new URL('../ops/ro-stack/dashboard/state-delta.js', import.meta.url), 'utf8'), context);
  const bus = context.StateDelta.commands;
  const client = context.StateDelta.createDeltaClient({apply: () => {}, fullState: () => {},
    reconnect: () => {throw Error('unexpected reconnect');}, getState: () => null});
  assert.equal(client.handle('full', {cid:9, epoch:'job-proof', seq:1,
    f:{map:'g8l_hub', job:6, lv:[40,40], skp:2}}), 'full');
  assert.equal(bus.live(9).job, 6, 'accepted full must expose job to the command join');
  assert.deepEqual(Array.from(bus.live(9).lv), [40,40]);
  assert.equal(bus.live(9).skp, 2);
  const joined = bus.waitJoin(id, (_command, live) => live?.job === 12 && live?.lv?.[1] === 1 && live?.skp === 0,
    {charId:9, timeoutMs:1000});
  assert.equal(client.handle('delta', {cid:9, epoch:'job-proof', seq:2,
    f:{job:12, lv:[40,1], skp:0}}), 'applied');
  const hit = await joined;
  assert.equal(hit.live.job, 12);
  assert.deepEqual(Array.from(hit.live.lv), [40,1]);
  assert.equal(hit.live.skp, 0);
  assert.equal(client.handle('delta', {cid:9, epoch:'job-proof', seq:2,
    f:{job:17, lv:[99,99], skp:8}}), 'duplicate');
  assert.equal(bus.live(9).job, 12);
  assert.equal(bus.live(10), null);
});
await test('T5 receipt without pushed job stays pending without GET readback', async () => {
  const context = {setTimeout, clearTimeout};
  vm.runInNewContext(readFileSync(new URL('../ops/ro-stack/dashboard/state-delta.js', import.meta.url), 'utf8'), context);
  const bus = context.StateDelta.createCommandBus();
  const paths = [];
  const session = new JobChangeSession({storage:storage(), newId:() => id, results:bus,
    request:async (path, options) => {
      paths.push(path);
      if (options?.method === 'POST') { bus.deliver({command}); return {command}; }
      if (path === '/api/job_change/readback') return readback;
      throw Error(`Unexpected request: ${path}`);
    }});
  const confirmed = await session.confirm(snapshot, 12);
  assert.equal(paths.filter(path => path === '/api/job_change/readback').length, 0, 'JOB_CHANGE must not GET /api/job_change/readback');
  assert.equal(confirmed, false);
});
await test('T1 same Hub entry uses this Native receipt without GET job_change', async () => {
  const context = {setTimeout, clearTimeout};
  vm.runInNewContext(readFileSync(new URL('../ops/ro-stack/dashboard/state-delta.js', import.meta.url), 'utf8'), context);
  const bus = context.StateDelta.createCommandBus();
  const previous = globalThis.StateDelta;
  globalThis.StateDelta = {commands: bus};
  const paths = [], events = [];
  const entered = {...command, action:'service_enter', resultingRevision:4, receipt:entry};
  try {
    const session = new ServiceEntrySession({storage:storage(), newId:() => id,
      update:(state, detail) => events.push({state, detail}), request:async (path, options) => {
        paths.push(path);
        if (path.endsWith('/ownership')) return {ownership:{...state, owner:'SERVER_AGENT'}};
        if (options?.method === 'POST') {
          bus.observe(9, 'full', {map:'g8l_hub', rev:4, owner:'SERVER_AGENT', own:'SERVER_AGENT', resident:true, job:6});
          bus.deliver({command:entered});
          return {command:entered};
        }
        if (path === '/api/job_change') return {...jobChangeSnapshot({charId:9, accountId:3, state, live, model, entry}),
          services:[{npcName:entry.npcName, targetMap:entry.targetMap}]};
        throw Error(`Unexpected request: ${path}`);
      }});
    await session.enter('JOB_CHANGE', 9, async () => 'ended');
    assert.equal(paths.filter(path => path === '/api/job_change').length, 0, 'JOB_CHANGE must not GET /api/job_change');
    assert.equal(session.state, 'READY');
    assert.deepEqual(events.at(-1).detail.snapshot.options, entry.jobChange.options);
  } finally {
    if (previous === undefined) delete globalThis.StateDelta; else globalThis.StateDelta = previous;
  }
});
await test('intent carries only current job and chosen next job',()=>assert.deepEqual(jobChangePayload(intent),{currentJob:6,nextJob:12}));
await test('browser thresholds/quest/raw NPC rejected',()=>{for(const key of ['requiredBaseLv','questId','npcName','skillPoint','material'])assert.throws(()=>jobChangePayload({...intent,[key]:1}));});
await test('Chinese legal branches preserved from Native',()=>assert.equal(parseJobChangeOptions(entry.jobChange).options[1].displayNameZh,'流氓'));
await test('wrong NPC rejected',()=>assert.equal(parseJobChangeReceipt({...receipt,npcName:'OtherNpc'}),null));
await test('wrong map rejected',()=>assert.equal(parseJobChangeReceipt({...receipt,targetMap:'prontera'}),null));
await test('success requires resulting job readback',()=>assert.equal(parseJobChangeReceipt({...receipt,resultingJobId:17}),null));
await test('queued does not become confirmed',()=>assert.equal(jobChangeReadback({...command,status:'QUEUED'},readback,{...intent,charId:9,accountId:3}),false));
await test('receipt + authoritative readback match',()=>assert.equal(jobChangeReadback(command,readback,{...intent,charId:9,accountId:3}),true));
await test('stale readback stays pending',()=>assert.equal(jobChangeReadback(command,{...readback,fresh:false},{...intent,charId:9,accountId:3}),false));
await test('wrong identity stays pending',()=>assert.equal(jobChangeReadback(command,readback,{...intent,charId:10,accountId:3}),false));
await test('level changes invalidate cached options',()=>assert.equal(jobChangeSnapshot({charId:9,accountId:3,state,live,model:{character:{...model.character,baseLevel:41}},entry}).available,false));
await test('same Hub options use Native receipt',()=>assert.equal(jobChangeSnapshot({charId:9,accountId:3,state,live,model,entry}).options.length,2));
await test('Hub direct receipt requires origin Hub',()=>assert.equal(parseServiceEntryReceipt({...entry,originMap:'prontera'}),null));
await test('job exact service readiness independent of NPC distance',()=>{
  const s={charId:9,revision:4,consistent:true,available:true,map:'g8l_hub',services:[{npcName:entry.npcName,targetMap:'g8l_hub'}]};
  const controller={charId:9,revision:4,available:true,controller:'SERVER_AGENT',ownershipState:'SERVER_AGENT',agentEnabled:true,liveStatus:live};
  assert.equal(serviceEntryReady({commandId:id,charId:9,action:'service_enter',status:'CONFIRMED',resultingRevision:4,receipt:entry},s,{commandId:id,charId:9,serviceKind:'JOB_CHANGE'},controller),true);
});
await test('rapid ten confirmations send one transaction',async()=>{
  let posts=0;const store=storage();const session=new JobChangeSession({storage:store,newId:()=>id,wait:async()=>{},request:async(path,opts)=>{
    if(opts?.method==='POST'){posts++;assert.equal(store.rows.size,1);return {};}
    return path.endsWith('/readback')?readback:{command};
  }});const results=await Promise.all(Array.from({length:10},()=>session.confirm(snapshot,12)));
  assert.equal(posts,1);assert.equal(results.filter(Boolean).length,1);assert.equal(store.rows.size,0);
});
await test('network ambiguity resumes original ID without resending',async()=>{
  let posts=0; const store=storage(); const session=new JobChangeSession({storage:store,newId:()=>id,attempts:0,request:async(path,options)=>{if(options?.method==='POST')posts++;throw Error('timeout');}});
  assert.equal(await session.confirm(snapshot,12),false);assert.equal(store.rows.size,1);
  const resumed=new JobChangeSession({storage:store,wait:async()=>{},request:async(path,opts)=>{assert.equal(opts,undefined);return path.endsWith('/readback')?readback:{command};}});
  assert.equal(await resumed.confirm(snapshot,12),true);assert.equal(posts,1);
});
await test('ambiguity followed by ordinary rejection remains pending',async()=>{
  const store=storage();store.setItem('job-change-pending-9',JSON.stringify({...intent,charId:9,accountId:3,ambiguous:true}));
  const s=new JobChangeSession({storage:store,attempts:1,wait:async()=>{},request:async()=>({command:{...command,status:'REJECTED',reasonCode:'OTHER'}})});
  assert.equal(await s.confirm(snapshot,12),false);assert.equal(store.rows.size,1);
});
await test('Knight outside Thief branches is never submitted',async()=>{let calls=0;const s=new JobChangeSession({storage:storage(),request:async()=>{calls++;}});assert.equal(await s.confirm(snapshot,7),false);assert.equal(calls,0);});
await test('read model uses scoped account and native options',async()=>{
  const s=await readJobChangeModel({characterId:9,accountId:3},{readState:async()=>state,readLive:async()=>live,readModel:async()=>model,decodeHex:s=>s,sql:async(query)=>{assert.match(query,/s.account_id=3/);return JSON.stringify(entry);}});
  assert.equal(s.available,true);assert.equal(s.services[0].npcName,entry.npcName);
});
await test('actual Dashboard Job readers preserve Native account identity through shared readiness',async()=>{
  const dashboard=readFileSync(new URL('../ops/ro-stack/dashboard.mjs',import.meta.url),'utf8');
  const wiring=dashboard.slice(dashboard.indexOf('const jobChangeReaders = {'),dashboard.indexOf('async function readJobChangeSnapshot('));
  let accountId=3;
  const row=()=>({accountId,charId:9,revision:4,resident:true,map:'g8l_hub',ageMs:0});
  const context=vm.createContext({sql:async()=>JSON.stringify(entry),readAgentStateRow:async()=>state,
    readPersistentAgentLiveStatusRow:async()=>row(),readPersistentAgentLiveStatusView:async()=>createLiveStatusView(row()),
    createLiveStatusView,LIVE_STATUS_MAX_AGE_MS:15000,readServerAgentReadModel:async()=>model,decodeHexText:s=>s});
  const readers=vm.runInContext(wiring+';jobChangeReaders',context);
  const snapshot=await readJobChangeModel({characterId:9,accountId:3},readers);
  const controller={charId:9,revision:4,available:true,controller:'SERVER_AGENT',ownershipState:'SERVER_AGENT',agentEnabled:true,liveStatus:live};
  assert.equal(serviceEntryReady({commandId:id,charId:9,action:'service_enter',status:'CONFIRMED',resultingRevision:4,receipt:entry},
    snapshot,{commandId:id,charId:9,serviceKind:'JOB_CHANGE'},controller),true);
  accountId=4;assert.equal((await readJobChangeModel({characterId:9,accountId:3},readers)).consistent,false);
});
await test('readback denies another account',async()=>{
  const s=await readJobChangeReadback({characterId:9,accountId:4},{readState:async()=>state,readLive:async()=>live,readModel:async()=>model});assert.equal(s.consistent,false);
});
await test('snapshot carries live map so shared service readiness can match it',()=>{
  const s=jobChangeSnapshot({charId:9,accountId:3,state,live,model,entry});assert.equal(s.map,'g8l_hub');
  const controller={charId:9,revision:4,available:true,controller:'SERVER_AGENT',ownershipState:'SERVER_AGENT',agentEnabled:true,liveStatus:live};
  assert.equal(serviceEntryReady({commandId:id,charId:9,action:'service_enter',status:'CONFIRMED',resultingRevision:4,receipt:entry},
    {...s,services:[{npcName:s.npcName,targetMap:s.targetMap}]},{commandId:id,charId:9,serviceKind:'JOB_CHANGE'},controller),true);
});
await test('transaction POST uses the command endpoint',async()=>{
  const paths=[];const s=new JobChangeSession({storage:storage(),newId:()=>id,wait:async()=>{},attempts:1,request:async(path,opts)=>{
    paths.push([path,opts?.method]);if(opts?.method==='POST')return {};return path.endsWith('/readback')?readback:{command};}});
  assert.equal(await s.confirm(snapshot,12),true);assert.deepEqual(paths[0],['/api/ro/agents/9/ownership/commands','POST']);
});
await test('level gaps come from Native thresholds only',async()=>{
  const {levelGaps}=await import('../ops/ro-stack/dashboard/job-change-ui.mjs');
  assert.deepEqual(levelGaps({baseLevel:8,jobLevel:10,requiredBaseLv:10,requiredJobLv:10}).map(g=>g.text),['Base Lv 還需要 2 級']);
  assert.deepEqual(levelGaps({baseLevel:40,jobLevel:33,requiredBaseLv:40,requiredJobLv:40}).map(g=>g.text),['Job Lv 還需要 7 級']);
  assert.equal(parseJobChangeOptions({...entry.jobChange,options:[],requiredBaseLv:0}),null);
});
await test('Native point blocker is preserved and browser cannot submit zero', () => {
  const blocked = {...entry.jobChange, skillPoint:3, options:[], reason:'JOB_CHANGE_SKILL_POINTS_UNSPENT', missing:['還有 3 點技能點數，請先配點再轉職']};
  assert.equal(parseJobChangeOptions(blocked).skillPoint,3);
  assert.equal(parseJobChangeOptions({...blocked,skillPoint:-1}),null);
  assert.throws(()=>jobChangePayload({...intent,skillPoint:0}));
});
await test('fresh receipt transition is distinguished from reload reconciliation', async () => {
  const events=[];const store=storage();
  const request=async(path,opts)=>opts?.method==='POST'?{}:path.endsWith('/readback')?readback:{command};
  const s=new JobChangeSession({storage:store,newId:()=>id,request,update:(state,d)=>{if(state==='CONFIRMED')events.push(d);}});
  await s.confirm(snapshot,12);assert.equal(events[0].freshTransition,true);
  store.setItem('job-change-pending-9',JSON.stringify({...intent,charId:9,accountId:3}));
  await new JobChangeSession({storage:store,request,update:(state,d)=>{if(state==='CONFIRMED')events.push(d);}}).confirm(snapshot,null);
  assert.equal(events[1].freshTransition,false);
});
await test('failed transaction produces no successful sound transition', async () => {
  const events=[];const s=new JobChangeSession({storage:storage(),newId:()=>id,request:async(path,opts)=>opts?{}:{command:{...command,status:'REJECTED',reasonCode:'JOB_CHANGE_SKILL_POINTS_UNSPENT'}},update:(state)=>events.push(state)});
  await s.confirm(snapshot,12);assert.equal(events.includes('CONFIRMED'),false);assert.equal(events.at(-1),'REJECTED');
});
const source=readFileSync(new URL('../ops/ro-stack/dashboard/app.js',import.meta.url),'utf8');
const soundCode=source.slice(source.indexOf('let pendingJobChangeSound ='),source.indexOf('function preloadShowcaseSource('));
const listeners={},sounds=[];
const audio=vm.createContext({document:{addEventListener:(name,fn)=>listeners[name]=fn},playCombatSound:(...args)=>sounds.push(args)});
vm.runInContext(soundCode,audio);
await test('receipt waits for exact updated model and sounds once',()=>{
  listeners['ro-job-change-readback']({detail:{receipt,freshTransition:true}});
  vm.runInContext('playConfirmedJobChangeSound({charId:9,classId:6},true);playConfirmedJobChangeSound({charId:9,classId:12},false)',audio);
  assert.equal(sounds.length,0);
  vm.runInContext('playConfirmedJobChangeSound({charId:9,classId:12},true);playConfirmedJobChangeSound({charId:9,classId:12},true)',audio);
  assert.deepEqual(sounds[0],['levelUp',0,id,0,0.65]);assert.equal(sounds.length,1);
});
await test('duplicate and restored receipt never replay',()=>{
  for(const freshTransition of [true,false])listeners['ro-job-change-readback']({detail:{receipt,freshTransition}});
  vm.runInContext('playConfirmedJobChangeSound({charId:9,classId:12},true)',audio);assert.equal(sounds.length,1);
});
await test('pending/failed receipts and character switch cannot sound',()=>{
  for(const status of ['QUEUED','REJECTED'])listeners['ro-job-change-readback']({detail:{receipt:{...receipt,status,commandId:status},freshTransition:true}});
  listeners['ro-job-change-readback']({detail:{receipt:{...receipt,commandId:'another'},freshTransition:true}});
  vm.runInContext('playConfirmedJobChangeSound({charId:10,classId:12},true);playConfirmedJobChangeSound({charId:9,classId:12},true)',audio);
  assert.equal(sounds.length,1);
});
console.log(`PASS ${checks} functional component checks; no Browser or live runtime`);
