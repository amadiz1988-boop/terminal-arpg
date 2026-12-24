import {serviceDialog} from '../ops/ro-stack/dashboard/service-shell.mjs';
import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
import vm from 'node:vm';
import {jobChangePayload, parseJobChangeOptions, parseJobChangeReceipt, jobChangeReadback, jobChangeSnapshot, jobChangeCatalogCurrent} from '../ops/ro-stack/dashboard/job-change-contract.mjs';
import {JobChangeSession} from '../ops/ro-stack/dashboard/job-change-session.mjs';
import {parseServiceEntryReceipt, serviceEntryReady} from '../ops/ro-stack/dashboard/service-entry-contract.mjs';
import {ServiceEntrySession, serviceCommandScope} from '../ops/ro-stack/dashboard/service-entry-session.mjs';
import {jobChangeSurface, levelGaps, jobName} from '../ops/ro-stack/dashboard/job-change-ui.mjs';
import {ReasonText} from '../ops/ro-stack/dashboard/reason-text.generated.mjs';
import {waitJoinPastDeadline} from '../ops/ro-stack/dashboard/command-wait.mjs';
import {loadDashboardCore} from './lib/load-dashboard-core.mjs';
import { playerPageSource } from './lib/player-page-source.mjs';
let checks = 0;
const test = async (name, fn) => { await fn(); ++checks; console.log('PASS', name); };
const id = '11111111-2222-4333-8444-555555555555';
const otherId = 'aaaaaaaa-bbbb-4ccc-8ddd-eeeeeeeeeeee';
const intent = {action:'service_job_change',commandId:id,expectedRevision:4,currentJob:6,nextJob:12};
const scopedIntent = {...intent,charId:9,accountId:3};
const receipt = {operation:'JOB_CHANGE',status:'CONFIRMED',commandId:id,charId:9,accountId:3,npcName:'G8L_HubJobChange',targetMap:'g8l_hub',policyVersion:'TEST',currentJob:6,requestedNextJob:12,resultingJobId:12,readback:true,reason:'OK',resultingRevision:7,baseLevelBefore:40,jobLevelBefore:40,baseLevelAfter:40,jobLevelAfter:1};
const command = {action:'service_job_change',commandId:id,charId:9,status:'CONFIRMED',resultingRevision:7,receipt};
const entry = {operation:'SERVICE_ENTER',status:'CONFIRMED',commandId:id,serviceKind:'JOB_CHANGE',npcName:'G8L_HubJobChange',targetMap:'g8l_hub',resultingRevision:4,ready:true,entryMode:'SAME_MAP',originMap:'g8l_hub',travelMode:'HUB_DIRECT',x:2,y:2,
  jobChange:{policyVersion:'TEST',available:true,currentJob:6,baseLevel:40,jobLevel:40,skillPoint:0,options:[{nextJob:12,displayNameZh:'刺客'},{nextJob:17,displayNameZh:'流氓'}],missing:[],reason:'OK'}};
const entryIntent = {charId:9,accountId:3,action:'service_enter',commandId:id,expectedRevision:3,serviceKind:'JOB_CHANGE'};
const entered = {...command,action:'service_enter',resultingRevision:4,receipt:entry};
const live = {map:'g8l_hub',rev:4,owner:'SERVER_AGENT',own:'SERVER_AGENT',resident:true,job:6,lv:[40,40],skp:0};
const readback = {...live,rev:7,job:12,lv:[40,1]}; // accepted live, never a DB character model
const snapshot = jobChangeSnapshot({command:entered,intent:entryIntent,live});
const controller={charId:9,revision:4,available:true,controller:'SERVER_AGENT',ownershipState:'SERVER_AGENT',agentEnabled:true,
  liveStatus:{fresh:true,resident:true,revision:4,map:'g8l_hub'}};
const storage = () => { const rows = new Map(); return {rows,getItem:k=>rows.get(k)??null,setItem:(k,v)=>rows.set(k,v),removeItem:k=>rows.delete(k)}; };
const deferred = () => {let resolve;const promise=new Promise(r=>resolve=r);return {promise,resolve};};
const flush = () => new Promise(r=>setImmediate(r));
function pushed(fields = live, busOptions = {}) {
  const context = {setTimeout,clearTimeout};
  loadDashboardCore({files: ['state-delta'], autoRequires: false, context: context});
  const bus=context.StateDelta.createCommandBus(busOptions);context.StateDelta.commands=bus;
  globalThis.StateDelta={commands:bus};
  const client=context.StateDelta.createDeltaClient({apply:()=>{},fullState:()=>{},getState:()=>null,reconnect:()=>assert.fail('unexpected reconnect')});
  let seq=1;
  if(fields)assert.equal(client.handle('full',{cid:9,epoch:'job-proof',seq,f:fields}),'full');
  return {bus,client,delta:(f,cid=9)=>client.handle('delta',{cid,epoch:'job-proof',seq:++seq,f})};
}
function transaction({fields=readback,store=storage(),row=command,update=()=>{},...options}={}) {
  const h=pushed(fields===readback?live:fields),paths=[];
  const session=new JobChangeSession({storage:store,newId:()=>id,results:h.bus,update,
    request:async(path,opts)=>{paths.push([path,opts]);
      if(opts?.method==='POST'){assert.equal(store.rows.size,1);assert.equal(JSON.parse(store.getItem('job-change-pending-9')).commandId,JSON.parse(opts.body).commandId);}
      if(fields===readback)h.delta(readback);return {command:row};},...options});
  return {...h,paths,store,session};
}
async function opening({catalog=entry.jobChange,row=null,fields=live,store=storage(),jobStorage=storage(),options={}}={}) {
  const h=pushed(fields),paths=[],events=[];
  const session=new ServiceEntrySession({storage:store,jobStorage,newId:()=>id,update:(state,detail)=>events.push({state,detail}),
    request:async(path,opts)=>{paths.push([path,opts]);
      if(path.endsWith('/ownership'))return {ownership:{charId:9,accountId:3,owner:'SERVER_AGENT',ownershipState:'SERVER_AGENT',agentEnabled:true,revision:3}};
      if(opts?.method==='POST'||path.includes('/commands/'))return {command:row??{...entered,receipt:{...entry,jobChange:catalog}}};
      throw Error(`Unexpected request: ${path}`);
    }});
  const ok=await session.enter('JOB_CHANGE',9,async()=>assert.fail('same Hub must not play film'),options);
  return {...h,paths,events,session,ok};
}
const serviceGets=paths=>paths.filter(([path,opts])=>!opts?.method&&/^\/api\/job_change(?:\/readback)?$/.test(path));
await test('accepted Native full and delta expose job lv skp to joins',async()=>{
  const h=pushed({...live,skp:2});
  assert.equal(h.bus.live(9).job,6);assert.deepEqual(Array.from(h.bus.live(9).lv),[40,40]);assert.equal(h.bus.live(9).skp,2);
  const joined=h.bus.waitJoin(id,(_row,l)=>l?.job===12&&l?.lv?.[1]===1&&l?.skp===0,{charId:9,timeoutMs:1000});
  assert.equal(h.delta({job:12,lv:[40,1],skp:0}),'applied');
  const hit=await joined;assert.equal(hit.live.job,12);assert.deepEqual(Array.from(hit.live.lv),[40,1]);assert.equal(hit.live.skp,0);
  assert.equal(h.client.handle('delta',{cid:9,epoch:'job-proof',seq:2,f:{job:17,lv:[99,99],skp:8}}),'dup');
  assert.equal(h.bus.live(9).job,12);assert.equal(h.bus.live(10),null);
});
await test('T5 receipt without pushed job stays pending without GET readback',async()=>{
  const pending=deferred(),h=transaction({fields:null,update:state=>{if(state==='PENDING_VERIFICATION')pending.resolve();}});
  let settled=false;const run=h.session.confirm(snapshot,12);void run.then(()=>settled=true);
  await pending.promise;await flush();
  assert.equal(settled,false);assert.equal(serviceGets(h.paths).length,0,'JOB_CHANGE must not GET /api/job_change/readback');
  assert.equal(h.store.rows.size,1);assert.equal(h.bus.live(9),null);
  h.session.detach();assert.equal(await run,false);assert.equal(h.bus.pending().length,0);assert.equal(h.store.rows.size,1);
});
await test('T1 same Hub entry uses this Native receipt without GET job_change',async()=>{
  const h=await opening();assert.equal(h.ok,true);assert.equal(serviceGets(h.paths).length,0,'JOB_CHANGE must not GET /api/job_change');
  assert.equal(h.session.state,'READY');assert.deepEqual(h.events.at(-1).detail.snapshot.options,entry.jobChange.options);
});
await test('M1 entry joins the same receipt with late catalog fields across film and restore',async()=>{
  for(const rev of [3,4])for(const stale of [{map:'prontera'},{job:1},{lv:[39,40]},{skp:1}]){
    for(const order of ['fields-first','receipt-first','film-first','dispose']){
      for(const restore of [false,true]){
        const h=pushed({...live,rev,...stale}),store=storage(),paths=[],events=[],film=deferred();
        const cross=stale.map!==undefined,row=cross?{...entered,receipt:{...entry,entryMode:'CROSS_MAP',originMap:'prontera',travelMode:'TELEPORT'}}:entered;
        if(restore)store.setItem('service-entry-pending-9',JSON.stringify({...entryIntent,presentation:cross?'FULL':'LOCAL'}));
        const s=new ServiceEntrySession({storage:store,jobStorage:storage(),newId:()=>id,update:(state,detail)=>events.push({state,detail}),
          request:async(path,opts)=>{paths.push([path,opts]);
            if(path.endsWith('/ownership'))return {ownership:{charId:9,accountId:3,owner:'SERVER_AGENT',ownershipState:'SERVER_AGENT',agentEnabled:true,revision:3}};
            return {command:row};}});
        if(order==='fields-first')h.delta(live);
        let settled=false,plays=0;const run=s.enter('JOB_CHANGE',9,()=>{plays++;return film.promise;},{restore,
          controllerHint:cross?{...controller,liveStatus:{...controller.liveStatus,map:'prontera'}}:null});void run.then(()=>settled=true);
        if(order==='film-first')film.resolve('ended');
        await flush();
        if(order!=='fields-first'){
          assert.equal(settled,false,`${JSON.stringify(stale)} ${order} restore=${restore}: late fields must keep waiting`);
          assert.equal(JSON.parse(store.getItem('service-entry-pending-9'))?.commandId,id,'late fields must retain the original entry ID');
          assert.equal(events.some(e=>e.state==='ERROR'||e.state==='READY'),false);
        }
        if(order==='dispose'){
          s.detach();film.resolve('ended');assert.equal(await run,false);const count=events.length;
          h.delta(live);await flush();assert.equal(events.length,count);assert.equal(store.rows.size,1);
        }else{
          h.delta(live);film.resolve('ended');assert.equal(await run,true);
          assert.equal(events.at(-1).state,'READY');assert.equal(events.at(-1).detail.receipt.commandId,id);assert.equal(store.rows.size,0);
        }
        assert.equal(plays,cross?1:0);assert.equal(serviceGets(paths).length,0);assert.equal(paths.filter(([,o])=>o?.method==='POST').length,restore?0:1);
        assert.equal(paths.filter(([p])=>p.includes('/commands/')).length,restore?1:0);
      }
    }
  }
});
await test('M1 film completion rechecks late fields; current invalid menus still refuse',async()=>{
  for(const stale of [{map:'prontera'},{job:1},{lv:[39,40]},{skp:1}]){
    const h=pushed({...live,rev:3}),store=storage(),film=deferred(),playing=deferred(),events=[];
    const row={...entered,receipt:{...entry,entryMode:'CROSS_MAP',originMap:'prontera',travelMode:'TELEPORT'}};
    store.setItem('service-entry-pending-9',JSON.stringify({...entryIntent,presentation:'LOCAL'}));
    const s=new ServiceEntrySession({storage:store,jobStorage:storage(),request:async()=>({command:row}),update:state=>events.push(state)});
    let settled=false;const run=s.enter('JOB_CHANGE',9,()=>{playing.resolve();return film.promise;},{restore:true});void run.then(()=>settled=true);
    await playing.promise;h.delta({rev:3,...stale});film.resolve('ended');await flush();
    assert.equal(settled,false);assert.equal(store.rows.size,1);assert.equal(events.includes('ERROR'),false);
    h.delta(live);assert.equal(await run,true);assert.equal(events.at(-1),'READY');assert.equal(store.rows.size,0);
  }
  for(const fields of [{...live,rev:5,job:1},{...live,rev:5,lv:[41,40]},{...live,rev:5,skp:1},{...live,rev:5,map:'prontera'},
    {...live,rev:3,resident:false},{...live,rev:3,owner:'CLIENT'},{...live,rev:3,own:'CLIENT'}]){
    const h=await opening({fields});assert.equal(h.ok,false);assert.equal(h.session.state,'ERROR');assert.equal(serviceGets(h.paths).length,0);
  }
});
await test('M1 missing baseline and deadline preserve entry until accepted full; no channel retains ID',async()=>{
  const timers=[],h=pushed(null,{setTimer:fn=>{timers.push(fn);return fn;},clearTimer:()=>{}}),store=storage(),events=[];
  store.setItem('service-entry-pending-9',JSON.stringify({...entryIntent,presentation:'LOCAL'}));
  const s=new ServiceEntrySession({storage:store,jobStorage:storage(),request:async()=>({command:entered}),update:state=>events.push(state)});
  let settled=false;const run=s.enter('JOB_CHANGE',9,async()=>assert.fail('same map'),{restore:true});void run.then(()=>settled=true);
  await flush();for(const fire of timers.splice(0))fire();await flush();
  assert.equal(settled,false);assert.equal(events.at(-1),'CHECKING');assert.equal(store.rows.size,1);
  assert.equal(h.client.handle('full',{cid:9,epoch:'job-proof',seq:1,f:live}),'full');assert.equal(await run,true);assert.equal(store.rows.size,0);
  globalThis.StateDelta={commands:null};const pending=storage(),paths=[];
  pending.setItem('service-entry-pending-9',JSON.stringify({...entryIntent,presentation:'LOCAL'}));
  const offline=new ServiceEntrySession({storage:pending,jobStorage:storage(),request:async path=>{paths.push(path);return {command:entered};}});
  assert.equal(await offline.enter('JOB_CHANGE',9,async()=>assert.fail('no baseline film'),{restore:true}),false);
  assert.equal(offline.state,'CHECKING');assert.equal(JSON.parse(pending.getItem('service-entry-pending-9')).commandId,id);
  assert.deepEqual(paths,[`/api/ro/agents/9/ownership/commands/${id}`]);
});
await test('M2 original completed transaction restores on any map without reopening admission',async()=>{
  for(const map of ['g8l_hub','prontera','payon']){
    assert.equal(jobChangeCatalogCurrent(snapshot,{...live,map}),map==='g8l_hub');
    for(const order of ['fields-first','receipt-first','dispose']){
      const store=storage(),events=[];store.setItem('job-change-pending-9',JSON.stringify(scopedIntent));
      const h=transaction({store,fields:{...live,rev:8,map},update:state=>events.push(state)});
      if(order==='fields-first')h.delta({...readback,rev:8,map});
      let settled=false;const run=h.session.confirm({charId:9,accountId:3},null);void run.then(()=>settled=true);
      try {
        await flush();
        if(order!=='fields-first'){
          assert.equal(settled,false);assert.equal(store.rows.size,1);assert.equal(events.includes('CONFIRMED'),false);
          if(order==='dispose'){
            h.session.detach();assert.equal(await run,false);const count=events.length;
            h.delta({...readback,rev:8,map});await flush();assert.equal(events.length,count);assert.equal(store.rows.size,1);continue;
          }
          h.delta({...readback,rev:8,map});await flush();
        }
        assert.equal(settled,true,`${map} ${order}: completed original ID must converge without returning to Hub`);
        assert.equal(await run,true);assert.equal(events.filter(s=>s==='CONFIRMED').length,1);assert.equal(store.rows.size,0);
      }finally{h.session.detach();await run;}
      assert.equal(h.paths.length,1);assert.equal(h.paths[0][0],`/api/ro/agents/9/ownership/commands/${id}`);assert.equal(h.paths[0][1],undefined);assert.equal(serviceGets(h.paths).length,0);
    }
    if(map!=='g8l_hub'){
      const h=transaction({fields:{...live,map}});assert.equal(await h.session.confirm(snapshot,12),false);assert.equal(h.paths.length,0);
    }
  }
});
await test('intent carries only current job and chosen next job',()=>assert.deepEqual(jobChangePayload(intent),{currentJob:6,nextJob:12}));
await test('browser thresholds/quest/raw NPC rejected',()=>{for(const key of ['requiredBaseLv','questId','npcName','skillPoint','material'])assert.throws(()=>jobChangePayload({...intent,[key]:1}));});
await test('Chinese legal branches preserved from Native',()=>assert.equal(parseJobChangeOptions(entry.jobChange).options[1].displayNameZh,'流氓'));
await test('wrong NPC rejected',()=>assert.equal(parseJobChangeReceipt({...receipt,npcName:'OtherNpc'}),null));
await test('wrong map rejected',()=>assert.equal(parseJobChangeReceipt({...receipt,targetMap:'prontera'}),null));
await test('success requires resulting job readback',()=>assert.equal(parseJobChangeReceipt({...receipt,resultingJobId:17}),null));
await test('queued does not become confirmed',()=>assert.equal(jobChangeReadback({...command,status:'QUEUED'},readback,scopedIntent),false));
await test('receipt + authoritative readback match',()=>assert.equal(jobChangeReadback(command,readback,scopedIntent),true));
await test('stale readback stays pending',()=>assert.equal(jobChangeReadback(command,{...readback,gone:true},scopedIntent),false));
await test('wrong identity stays pending',()=>assert.equal(jobChangeReadback(command,readback,{...scopedIntent,charId:10}),false));
await test('level changes invalidate cached options',()=>{
  const h=pushed();assert.equal(jobChangeCatalogCurrent(snapshot,h.bus.live(9)),true);
  for(const f of [{lv:[41,40]},{lv:[40,41]},{job:1},{skp:1}]){
    const p=pushed();p.delta(f);assert.equal(jobChangeCatalogCurrent(snapshot,p.bus.live(9)),false,JSON.stringify(f));
  }
});
await test('same Hub options use Native receipt',()=>assert.equal(jobChangeSnapshot({command:entered,intent:entryIntent,live}).options.length,2));
await test('Hub direct receipt requires origin Hub',()=>assert.equal(parseServiceEntryReceipt({...entry,originMap:'prontera'}),null));
await test('job exact service readiness independent of NPC distance',()=>assert.equal(serviceEntryReady(entered,snapshot,entryIntent,controller),true));
await test('rapid ten confirmations send one transaction',async()=>{
  const h=transaction();const results=await Promise.all(Array.from({length:10},()=>h.session.confirm(snapshot,12)));
  assert.equal(h.paths.filter(([,o])=>o?.method==='POST').length,1);assert.equal(results.filter(Boolean).length,1);assert.equal(h.store.rows.size,0);
});
await test('network ambiguity resumes original ID without resending',async()=>{
  let posts=0;const store=storage();const s=new JobChangeSession({storage:store,newId:()=>id,results:null,request:async(_p,o)=>{if(o?.method==='POST')posts++;throw Error('timeout');}});
  assert.equal(await s.confirm(snapshot,12),false);assert.equal(store.rows.size,1);
  const h=transaction({store});assert.equal(await h.session.confirm(snapshot,null),true);assert.equal(posts,1);
  assert.equal(h.paths.length,1);assert.equal(h.paths[0][1],undefined);assert.equal(h.paths[0][0],`/api/ro/agents/9/ownership/commands/${id}`);
});
await test('ambiguity followed by ordinary rejection remains pending',async()=>{
  const store=storage();store.setItem('job-change-pending-9',JSON.stringify({...scopedIntent,ambiguous:true}));
  const s=new JobChangeSession({storage:store,results:null,request:async()=>({command:{...command,status:'REJECTED',reasonCode:'OTHER'}})});
  assert.equal(await s.confirm(snapshot,12),false);assert.equal(store.rows.size,1);
});
await test('Knight outside Thief branches is never submitted',async()=>{let calls=0;const s=new JobChangeSession({storage:storage(),results:null,request:async()=>{calls++;}});assert.equal(await s.confirm(snapshot,7),false);assert.equal(calls,0);});
await test('read model uses scoped account and native options',async()=>{
  const s=jobChangeSnapshot({command:entered,intent:entryIntent,live});assert.equal(s.available,true);assert.equal(s.accountId,3);assert.equal(s.charId,9);assert.equal(s.services[0].npcName,entry.npcName);
  for(const accountId of [4,0,undefined])assert.equal(jobChangeSnapshot({command:{...entered,accountId:3},intent:{...entryIntent,accountId},live}).consistent,false);
});
await test('actual Dashboard Job readers preserve Native account identity through shared readiness',async()=>{
  const h=await opening();const s=h.events.at(-1).detail.snapshot;
  assert.equal(s.accountId,3);assert.equal(s.charId,9);assert.equal(serviceEntryReady(entered,s,entryIntent,controller),true);
  // SERVICE_ENTER has no Native account/char identity: retain the original ownership identity in the pending intent.
  assert.equal('accountId' in entry,false);assert.equal('charId' in entry,false);
  for(const change of [{accountId:4},{charId:10}])assert.equal(jobChangeSnapshot({command:{...entered,...change},intent:entryIntent,live}).consistent,false);
});
await test('readback denies another account',()=>{
  for(const accountId of [4,0,undefined])assert.equal(jobChangeReadback(command,readback,{...scopedIntent,accountId}),false);
  assert.equal(jobChangeReadback({...command,receipt:{...receipt,accountId:4}},readback,scopedIntent),false);
});
await test('snapshot carries live map so shared service readiness can match it',()=>{
  const s=jobChangeSnapshot({command:entered,intent:entryIntent,live});assert.equal(s.map,'g8l_hub');assert.equal(serviceEntryReady(entered,s,entryIntent,controller),true);
});
await test('transaction POST uses the command endpoint',async()=>{
  const h=transaction();assert.equal(await h.session.confirm(snapshot,12),true);assert.deepEqual([h.paths[0][0],h.paths[0][1]?.method],['/api/ro/agents/9/ownership/commands','POST']);
  assert.equal(serviceGets(h.paths).length,0);assert.equal(JSON.parse(h.paths[0][1].body).commandId,id);
});
await test('level gaps come from Native thresholds only',()=>{
  assert.deepEqual(levelGaps({baseLevel:8,jobLevel:10,requiredBaseLv:10,requiredJobLv:10}).map(g=>g.text),['Base Lv 還需要 2 級']);
  assert.deepEqual(levelGaps({baseLevel:40,jobLevel:33,requiredBaseLv:40,requiredJobLv:40}).map(g=>g.text),[]); // job level is not shown to players (12/24)
  assert.equal(parseJobChangeOptions({...entry.jobChange,options:[],requiredBaseLv:0}),null);
});
await test('Native point blocker is preserved and browser cannot submit zero',()=>{
  const blocked={...entry.jobChange,skillPoint:3,options:[],reason:'JOB_CHANGE_SKILL_POINTS_UNSPENT',missing:['還有 3 點技能點數，請先配點再轉職']};
  assert.equal(parseJobChangeOptions(blocked).skillPoint,3);assert.equal(parseJobChangeOptions({...blocked,skillPoint:-1}),null);assert.throws(()=>jobChangePayload({...intent,skillPoint:0}));
});
await test('fresh receipt transition is distinguished from reload reconciliation',async()=>{
  const events=[],store=storage(),h=transaction({store,update:(s,d)=>{if(s==='CONFIRMED')events.push(d);}});
  assert.equal(await h.session.confirm(snapshot,12),true);assert.equal(events[0].freshTransition,true);
  store.setItem('job-change-pending-9',JSON.stringify(scopedIntent));assert.equal(await h.session.confirm(snapshot,null),true);assert.equal(events[1].freshTransition,false);
});
await test('failed transaction produces no successful sound transition',async()=>{
  const events=[],h=transaction({row:{...command,status:'REJECTED',reasonCode:'JOB_CHANGE_SKILL_POINTS_UNSPENT'},update:s=>events.push(s)});
  await h.session.confirm(snapshot,12);assert.equal(events.includes('CONFIRMED'),false);assert.equal(events.at(-1),'REJECTED');
});
await test('T2 missing or malformed catalog never opens or falls back to GET',async()=>{
  for(const catalog of [undefined,null,{...entry.jobChange,options:[{nextJob:6,displayNameZh:'盜賊'}]},{...entry.jobChange,baseLevel:0}]){
    const h=await opening({row:{...entered,receipt:{...entry,jobChange:catalog}}});assert.equal(h.ok,false);assert.equal(h.events.some(e=>e.state==='READY'),false);assert.equal(serviceGets(h.paths).length,0);
  }
});
await test('receipt and push safety table rejects every mismatched scope and unsafe projection',()=>{
  for(const change of [{commandId:otherId},{charId:10},{accountId:4},{action:'stop_farm'},{status:'QUEUED'},{resultingRevision:8}])
    assert.equal(jobChangeReadback({...command,...change},readback,scopedIntent),false,JSON.stringify(change));
  for(const change of [{commandId:otherId},{charId:10},{accountId:4},{currentJob:1},{requestedNextJob:17}])
    assert.equal(jobChangeReadback({...command,receipt:{...receipt,...change}},readback,scopedIntent),false,JSON.stringify(change));
  for(const change of [{job:17},{lv:[41,1]},{lv:[40,2]},{lv:[40]},{lv:[40,1,1]},{skp:-1},{skp:1.2},{skp:undefined},{gone:true},{resident:false},{owner:'CLIENT'},{own:'CLIENT'}])
    assert.equal(jobChangeReadback(command,{...readback,...change},scopedIntent),false,JSON.stringify(change));
  for(const change of [{commandId:otherId},{charId:10},{accountId:4},{action:'service_job_change'},{status:'QUEUED'},{resultingRevision:8}])
    assert.equal(jobChangeSnapshot({command:{...entered,...change},intent:entryIntent,live}).consistent,false,JSON.stringify(change));
});
await test('T4 rejected service entry never opens or fetches catalog',async()=>{
  const h=await opening({row:{...entered,status:'REJECTED',receipt:null,reasonCode:'JOB_CHANGE_SERVICE_UNAVAILABLE'}});
  assert.equal(h.ok,false);assert.equal(h.session.state,'ERROR');assert.equal(serviceGets(h.paths).length,0);
});
await test('T7 UNCERTAIN and deadline keep original ID without GET or second POST',async()=>{
  const timers=[],pending=deferred(),checking=deferred();const h=pushed(live,{setTimer:fn=>{timers.push(fn);return fn;},clearTimer:()=>{}}),paths=[],store=storage();
  const s=new JobChangeSession({results:h.bus,storage:store,newId:()=>id,timeoutMs:1,update:state=>{if(state==='PENDING_VERIFICATION')pending.resolve();if(state==='CHECKING')checking.resolve();},
    request:async(path,opts)=>{paths.push([path,opts]);return {command:{...command,status:'ACCEPTED',receipt:null,reasonCode:'JOB_CHANGE_RESULT_UNKNOWN'}};}});
  const run=s.confirm(snapshot,12);await pending.promise;await flush();
  for(const fire of timers.splice(0))fire();await checking.promise;
  assert.equal(paths.length,1);assert.equal(paths[0][1].method,'POST');assert.equal(JSON.parse(store.getItem('job-change-pending-9')).commandId,id);
  h.delta({job:12,lv:[40,1],skp:0});h.bus.deliver({command});assert.equal(await run,true);assert.equal(paths.length,1);assert.equal(h.bus.pending().length,0);
});
await test('receipt-first join ignores foreign and mismatched fields, then confirms once',async()=>{
  const pending=deferred(),events=[],h=transaction({fields:live,update:(s,d)=>{events.push([s,d]);if(s==='PENDING_VERIFICATION')pending.resolve();}});
  const run=h.session.confirm(snapshot,12);await pending.promise;await flush();
  h.bus.observe(10,'full',readback);assert.equal(events.some(([s])=>s==='CONFIRMED'),false);
  h.delta({job:12,lv:[40,2],skp:0});assert.equal(events.some(([s])=>s==='CONFIRMED'),false);
  h.delta({lv:[40,1]});assert.equal(await run,true);assert.equal(events.filter(([s])=>s==='CONFIRMED').length,1);assert.equal(h.paths.length,1);assert.equal(h.store.rows.size,0);
});
await test('without a results channel receipt alone returns pending false with no readback',async()=>{
  const events=[],paths=[],store=storage(),s=new JobChangeSession({storage:store,newId:()=>id,results:null,
    update:state=>events.push(state),request:async(path,opts)=>{paths.push([path,opts]);return {command};}});
  assert.equal(await s.confirm(snapshot,12),false);assert.equal(events.at(-1),'PENDING_VERIFICATION');assert.equal(paths.length,1);assert.equal(store.rows.size,1);assert.equal(serviceGets(paths).length,0);
});
await test('T9 accepted reconnect full never reopens settled job catalog or GETs history',async()=>{
  const store=storage();store.setItem('service-entry-ready-9',JSON.stringify(entryIntent));
  const h=await opening({store,fields:readback,options:{restore:true}});assert.equal(h.ok,false);assert.equal(h.session.state,'CLOSED');assert.equal(h.paths.length,0);assert.equal(store.rows.size,0);
});
await test('T10 pending-job restore carries only original identity, not historical menu',async()=>{
  const jobs=storage();jobs.setItem('job-change-pending-9',JSON.stringify(scopedIntent));
  const h=await opening({jobStorage:jobs,fields:readback,options:{restore:true}});assert.equal(h.ok,true);assert.equal(h.paths.length,0);
  const s=h.events.at(-1).detail.snapshot;assert.equal(s.charId,9);assert.equal(s.accountId,3);assert.equal(s.entryCommandId,id);assert.equal(s.consistent,false);assert.equal(s.options,undefined);
  const t=transaction({store:jobs});assert.equal(await t.session.confirm(s,null),true);assert.equal(t.paths.length,1);assert.equal(t.paths[0][0],`/api/ro/agents/9/ownership/commands/${id}`);
});
await test('stored entry and job identities cannot cross accounts or characters',async()=>{
  for(const change of [{charId:10},{accountId:4}]){
    const store=storage();store.setItem('job-change-pending-9',JSON.stringify({...scopedIntent,...change}));const h=transaction({store});
    assert.equal(await h.session.confirm(snapshot,null),false);assert.equal(h.paths.length,0);assert.equal(store.rows.size,1);
  }
  for(const change of [{charId:10},{accountId:0}]){
    const store=storage();store.setItem('service-entry-pending-9',JSON.stringify({...entryIntent,...change,presentation:'LOCAL'}));
    const h=await opening({store});assert.equal(h.ok,false);assert.equal(h.paths.some(([,o])=>o?.method==='POST'),false);
  }
});
await test('legacy pending entry binds authenticated ownership and resumes the original ID',async()=>{
  for(const ownership of [
    {charId:9,accountId:3,owner:'SERVER_AGENT',ownershipState:'SERVER_AGENT',agentEnabled:true},
    {charId:10,accountId:3,owner:'SERVER_AGENT',ownershipState:'SERVER_AGENT',agentEnabled:true},
    {charId:9,accountId:3,owner:'CLIENT',ownershipState:'SERVER_AGENT',agentEnabled:true},
    {charId:9,accountId:3,owner:'SERVER_AGENT',ownershipState:'SERVER_AGENT',agentEnabled:false}
  ]){
    const store=storage(),paths=[],events=[];pushed();
    const {accountId:ignoredAccount,...legacy}=entryIntent;
    store.setItem('service-entry-pending-9',JSON.stringify({...legacy,presentation:'LOCAL'}));
    const s=new ServiceEntrySession({storage:store,jobStorage:storage(),newId:()=>assert.fail('must keep original ID'),
      update:(state,detail)=>events.push({state,detail}),request:async(path,opts)=>{
        paths.push([path,opts]);
        if(path.endsWith('/ownership'))return {ownership};
        assert.equal(path,`/api/ro/agents/9/ownership/commands/${id}`);return {command:entered};
      }});
    const valid=ownership.charId===9&&ownership.owner==='SERVER_AGENT'&&ownership.agentEnabled;
    assert.equal(await s.enter('JOB_CHANGE',9,async()=>assert.fail('local recovery plays no film'),{restore:true}),valid);
    assert.equal(paths[0][0],'/api/ro/agents/9/ownership');
    assert.equal(paths.filter(([,opts])=>opts?.method==='POST').length,0);
    assert.equal(serviceGets(paths).length,0);
    if(valid){assert.equal(paths.length,2);assert.equal(events.at(-1).detail.snapshot.accountId,3);assert.equal(events.at(-1).detail.receipt.commandId,id);}
    else {assert.equal(paths.length,1);assert.equal(store.rows.size,1);}
  }
});
await test('browser fixture emits native-shaped receipts and accepted full/delta without job GETs',async()=>{
  const {createFixture}=await import('./world-tree-browser-fixture.mjs');
  const fixture=createFixture({realPage:{index:'',registry:''}});Object.assign(fixture.state,{job:{classId:6,baseLevel:40,jobLevel:40,skillPoint:0},delayMs:0});
  const h=pushed(null),abort=new AbortController(),full=deferred(),paths=[];
  await new Promise(resolve=>fixture.server.listen(0,'127.0.0.1',resolve));const base=`http://127.0.0.1:${fixture.server.address().port}`;
  let pump;
  try {
    const response=await fetch(base+'/api/state-stream',{signal:abort.signal});assert.equal(response.headers.get('content-type'),'text/event-stream');
    pump=(async()=>{let text='';const decoder=new TextDecoder();
      for await(const chunk of response.body){text+=decoder.decode(chunk,{stream:true});let end;
        while((end=text.indexOf('\n\n'))>=0){const frame=text.slice(0,end);text=text.slice(end+2);
          const type=frame.match(/^event: (.+)$/m)?.[1],raw=frame.match(/^data: (.+)$/m)?.[1];if(!raw)continue;const data=JSON.parse(raw);
          if(type==='command')h.bus.deliver(data);else if(type==='full'||type==='delta'){assert.equal(h.client.handle(type,data),type==='full'?'full':'applied');if(type==='full')full.resolve();}
        }
      }
    })();
    await full.promise;
    const request=async(path,opts)=>{paths.push([path,opts]);const res=await fetch(base+path,opts);const body=await res.json();assert.equal(res.ok,true,JSON.stringify(body));return body;};
    let opened;const entrySession=new ServiceEntrySession({storage:storage(),jobStorage:storage(),request,newId:()=>otherId,update:(s,d)=>{if(s==='READY')opened=d.snapshot;}});
    assert.equal(await entrySession.enter('JOB_CHANGE',9,async()=>assert.fail('Hub entry plays no film')),true);
    assert.equal(opened.accountId,3);assert.equal(opened.charId,9);assert.equal(opened.options[0].nextJob,12);
    const s=new JobChangeSession({storage:storage(),request,results:h.bus,newId:()=>id});assert.equal(await s.confirm(opened,12),true);
    assert.equal(h.bus.live(9).job,12);assert.deepEqual(Array.from(h.bus.live(9).lv),[40,1]);assert.equal(h.bus.live(9).skp,0);
    assert.equal(fixture.metrics.jobPosts.length,1);assert.equal(fixture.metrics.executions[id],1);assert.equal(fixture.metrics.jobServiceGets.length,0);assert.equal(serviceGets(paths).length,0);
  } finally {
    try { abort.abort();await pump?.catch(error=>{if(error.name!=='AbortError')throw error;}); }
    finally { fixture.server.closeAllConnections();await new Promise(resolve=>fixture.server.close(resolve)); }
  }
});
// Minimal DOM adapter; execute the real surface and real bus predicates, never duplicate their validation.
class Element {
  constructor(tag,className='',text=''){Object.assign(this,{tag,className,text,children:[],dataset:{},listeners:{},disabled:false,hidden:false});this.classList={add:c=>{this.className+=' '+c;}};}
  append(...nodes){for(const n of nodes){n.parent=this;this.children.push(n);}}
  replaceChildren(...nodes){this.children=[];this.text='';this.append(...nodes);}
  setAttribute(k,v){this[k]=v;}
  addEventListener(k,fn){this.listeners[k]=fn;}
  remove(){if(this.parent)this.parent.children=this.parent.children.filter(n=>n!==this);}
  focus(){}
  get textContent(){return this.text+this.children.map(n=>n.textContent).join('');}
  set textContent(s){this.text=s;this.children=[];}
  querySelectorAll(selector){const out=[];const match=n=>selector.startsWith('.')?n.className.split(' ').includes(selector.slice(1)):n.tag===selector;
    for(const n of this.children){if(match(n))out.push(n);out.push(...n.querySelectorAll(selector));}return out;}
  querySelector(s){return this.querySelectorAll(s)[0]??null;}
  click(){if(!this.disabled)this.listeners.click?.({preventDefault(){}});}
}
function surface(s=snapshot,h=pushed()) {
  const create=(tag,cls='',text='')=>new Element(tag,cls,text);let shocks=0,disposals=0,posts=0;
  const session={results:h.bus,busy:false,confirm:async()=>{posts++;}};
  const code=jobChangeSurface.toString();
  // The frame is a stand-in (its own tests: test-service-shell-exit-browser.mjs); the confirm sheet is the real one.
  globalThis.document={createElement:tag=>new Element(tag)};
  const createServiceShell=({stage})=>{const root=create('div','svc'),body=create('div'),foot=create('div');root.append(body,foot);return {root,body,foot,stage:stage(create('div')),setPlate(){},dispose(){}};};
  const ctx={create,createServiceShell,serviceDialog,valkyrieStage:()=>({pick:{label:'玄武'},shock:()=>shocks++,dispose:()=>disposals++}),
    commandResults:()=>h.bus,waitJoinPastDeadline,serviceCommandScope,jobChangeCatalogCurrent,levelGaps,
    jobName,reasonText:r=>ReasonText.known(r,'jobChange')??'轉職未完成，職業沒有變更'};
  const scene=vm.runInNewContext(code+';jobChangeSurface',ctx)(s,session);
  return {scene,h,session,shocks:()=>shocks,disposals:()=>disposals,posts:()=>posts};
}
await test('T3 empty and unavailable catalogs open with Native blockers and no submit',async()=>{
  for(const [catalog,text] of [
    [{...entry.jobChange,options:[],baseLevel:8,jobLevel:10,requiredBaseLv:10,requiredJobLv:10,missing:[],reason:'LEVEL_REQUIRED'},'Base Lv 還需要 2 級'],
    [{...entry.jobChange,options:[],baseLevel:62,jobLevel:33,requiredBaseLv:40,requiredJobLv:40,missing:['Job Lv 還需要 7 級'],reason:'LEVEL_REQUIRED'},'還要再練一下'],
    [{...entry.jobChange,options:[],skillPoint:3,missing:['還有 3 點技能點數，請先配點再轉職'],reason:'JOB_CHANGE_SKILL_POINTS_UNSPENT'},'還有 3 點技能點數'],
    [{...entry.jobChange,options:[],reason:'NO_NEXT_JOB'},'目前職業尚無可轉職職業'],
    [{...entry.jobChange,available:false,options:[],reason:'JOB_CHANGE_RULES_UNCONFIRMED'},'轉職服務尚未開放']]){
    const fields={...live,lv:[catalog.baseLevel,catalog.jobLevel],skp:catalog.skillPoint};const h=await opening({catalog,fields});assert.equal(h.ok,true);
    const ui=surface(h.events.at(-1).detail.snapshot,h);assert.ok(ui.scene.textContent.includes(text));assert.doesNotMatch(ui.scene.textContent,/Job Lv|職業等級/);assert.equal(ui.scene.querySelector('.job-change-confirm').disabled,true);assert.equal(ui.posts(),0);assert.equal(serviceGets(h.paths).length,0);ui.scene.dispose();
  }
});
await test('T6 every Native refusal is readable and never confirms or reads service state',async()=>{
  for(const reasonCode of ['JOB_CHANGE_BASE_LEVEL_REQUIRED','JOB_CHANGE_JOB_LEVEL_REQUIRED','JOB_CHANGE_SKILL_POINTS_UNSPENT','JOB_CHANGE_BRANCH_INVALID','JOB_CHANGE_CURRENT_JOB_CHANGED','JOB_CHANGE_NATIVE_REJECTED','JOB_CHANGE_SERVICE_UNAVAILABLE']){
    const events=[],h=transaction({fields:live,row:{...command,status:'REJECTED',reasonCode,receipt:null},update:(s,d)=>events.push([s,d])});
    assert.equal(await h.session.confirm(snapshot,12),false);assert.equal(events.at(-1)[0],'REJECTED');assert.equal(h.bus.live(9).job,6);assert.equal(serviceGets(h.paths).length,0);
    const ui=surface(snapshot,h);ui.scene.render(...events.at(-1));assert.equal(ui.scene.dataset.state,'REJECTED');assert.ok(ui.scene.textContent.includes('轉職未完成'));assert.equal(ui.scene.textContent.includes(reasonCode),false);
    assert.match(ui.scene.querySelector('.town-service-notice').textContent,/轉職未完成：.*[一-鿿]/);ui.scene.dispose();
  }
});
await test('T11 pushed job or levels invalidate open dialog; dispose removes observer',()=>{
  for(const change of [{job:1},{lv:[41,40]},{lv:[40,41]},{skp:1},{gone:true},{owner:'CLIENT'}]){
    const ui=surface();const choice=ui.scene.querySelector('.job-change-choice');choice.click();ui.scene.querySelector('.job-change-confirm').click();
    const dialog=ui.scene.querySelector('.job-change-confirm-dialog');assert.ok(dialog);assert.equal(ui.h.bus.pending().length,1);
    if(change.gone)ui.h.client.handle('gone',{cid:9,epoch:'job-proof',seq:2,r:'NOT_RESIDENT'});else ui.h.delta(change);
    assert.equal(ui.scene.querySelector('.job-change-confirm').disabled,true);assert.equal(ui.scene.querySelector('.job-change-confirm-dialog'),null);
    dialog.listeners.submit({preventDefault(){}});assert.equal(ui.posts(),0);ui.scene.dispose();assert.equal(ui.h.bus.pending().length,0);assert.equal(ui.disposals(),1);
  }
});
await test('confirmation cancel and Escape never POST; success updates lv without replay',()=>{
  const ui=surface();ui.scene.querySelector('.job-change-choice').click();ui.scene.querySelector('.job-change-confirm').click();
  ui.scene.querySelector('.job-change-confirm-dialog').listeners.keydown({key:'Escape',preventDefault(){}});assert.equal(ui.posts(),0);assert.equal(ui.scene.querySelector('.job-change-confirm-dialog'),null);
  ui.scene.render('CONFIRMED',{receipt,live:readback,freshTransition:true});assert.equal(ui.shocks(),1);assert.ok(ui.scene.querySelector('.job-change-stats').textContent.includes('刺客'));
  ui.h.delta({job:12,lv:[41,2],skp:1});assert.ok(ui.scene.querySelector('.job-change-stats').textContent.includes('Base Lv41'));
  ui.scene.render('CONFIRMED',{receipt,live:readback,freshTransition:true});assert.equal(ui.shocks(),1);ui.scene.dispose();assert.equal(ui.h.bus.pending().length,0);
  const restored=surface();restored.scene.render('CONFIRMED',{receipt,live:readback,freshTransition:false});assert.equal(restored.shocks(),0);restored.scene.dispose();
});
const source=playerPageSource();
const soundCode=source.slice(source.indexOf('let pendingJobChangeSound ='),source.indexOf('function preloadShowcaseSource('));
const listeners={},sounds=[];
const audio=vm.createContext({document:{addEventListener:(name,fn)=>listeners[name]=fn},playCombatSound:(...args)=>sounds.push(args)});
vm.runInContext(soundCode,audio);
await test('receipt waits for exact updated model and sounds once',()=>{
  listeners['ro-job-change-readback']({detail:{receipt,freshTransition:true}});
  vm.runInContext('playConfirmedJobChangeSound({charId:9,classId:6},true);playConfirmedJobChangeSound({charId:9,classId:12},false)',audio);assert.equal(sounds.length,0);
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
  vm.runInContext('playConfirmedJobChangeSound({charId:10,classId:12},true);playConfirmedJobChangeSound({charId:9,classId:12},true)',audio);assert.equal(sounds.length,1);
});
console.log(`PASS ${checks} functional component checks; no Browser or live runtime`);
