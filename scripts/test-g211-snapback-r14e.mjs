// G8L-211 r14e: strict read classification; isolated broker/relay/client only.
import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
import {EventEmitter} from 'node:events';
import vm from 'node:vm';
import test from 'node:test';
import {runClassicAppInContext} from './lib/classic-app-fixture.mjs';
import {PaNotifyRelay} from '../ops/ro-stack/pa-notify-relay.mjs';
import {FakeTransport, full} from './g211-notify-fixtures.mjs';
import {findRemovedReads, checkAll, scanAll} from './check-no-state-polling.mjs';
import {followCommand, readbackAfterConfirm} from '../ops/ro-stack/dashboard/command-wait.mjs';
const {StateSseBroker}=await import(process.env.G211_STATE_SSE ?? '../ops/ro-stack/state-sse.mjs');
const ctx={setTimeout,clearTimeout};vm.runInNewContext(readFileSync(new URL(process.env.G211_STATE_DELTA ?? '../ops/ro-stack/dashboard/state-delta.js',import.meta.url),'utf8'),ctx);
const sleep=ms=>new Promise(r=>setTimeout(r,ms));
async function rig(delta=true){
 let now=1_000_000,reads=0,checks=0;
 const transport=new FakeTransport(), relay=new PaNotifyRelay({transport,clock:()=>now});transport.up();
 const broker=new StateSseBroker({relay,clock:()=>now,heartbeatMs:600000,changeCheckMs:600000,minimumLoadIntervalMs:0,
  loadState:async()=>{reads++;return {status:200,body:{character:{charId:7}}};},
  checkSessions:async()=>{checks++;return new Set();},checkChanges:async ids=>new Map(ids.map(id=>[id,String(now)])),log(){}
 });broker.applySettings({delta,safetyNetMs:5000});
 const response=Object.assign(new EventEmitter(),{writes:[],writeHead(){},write(x){this.writes.push(String(x));return true;},end(){this.writableEnded=true;}});
 broker.subscribe({response,accountId:1,characterId:7,optIn:delta,token:'page.7',sessionHash:'expired'});
 transport.emit(full(1,{map:'field',x:1,y:2}));await sleep(20);
 return {broker,transport,relay,response,reads:()=>reads,checks:()=>checks,advance:async()=>{now+=5000;await broker.tick();},close:()=>{for(const v of [...broker.viewers])broker.close(v);relay.stop();}};
}
test('r14e: safety ticks never validate sessions',async()=>{const h=await rig();try{for(let i=0;i<20;i++)await h.advance();assert.equal(h.checks(),0);assert.equal(h.response.writableEnded,undefined);}finally{h.close();}});
test('r14e: Native full forwards without a load (including drain)',async()=>{const h=await rig();try{const before=h.reads();h.transport.emit(full(2,{hp:[4,10]}));await sleep(20);h.response.emit('drain');await sleep(20);assert.equal(h.reads(),before);assert.ok(h.response.writes.some(x=>x.includes('"seq":2')));}finally{h.close();}});
test('r14e: legacy fingerprint changes cannot reread',async()=>{const h=await rig(false);try{const before=h.reads();for(let i=0;i<20;i++)await h.advance();assert.equal(h.reads(),before);}finally{h.close();}});
test('r14e: reserved position push follows freshness and character gates without any request',()=>{
 let state={character:{charId:7}},applies=0;
 const client=ctx.StateDelta.createDeltaClient({getState:()=>state,apply:p=>{state={...state,character:{...state.character,...p.character},derived:{...state.derived,...p.derived}};applies++;},fullState:s=>{state=s;},reconnect(){}});
 client.handle('full',{...full(1,{map:'field',x:1,y:1}),pt:1000});
 assert.equal(client.handle('position',{characterId:7,map:'field',x:8,y:9,sentAt:2000}),'position');
 assert.equal(state.derived.playerX,8);
 const count=applies;
 assert.equal(client.handle('position',{characterId:7,map:'field',x:2,y:2,sentAt:1500}),'stale');
 assert.equal(client.handle('position',{characterId:8,map:'field',x:2,y:2,sentAt:3000}),'ignored');
 assert.equal(applies,count);
 const source=readFileSync(new URL(process.env.G211_APP_JS ?? '../ops/ro-stack/dashboard/app.js',import.meta.url),'utf8');
 assert.ok(!/['"`]\/api\/live-position/.test(source));
});
test('r14e: result overtakes POST, one command read and one readback only',async()=>{
 const bus=ctx.StateDelta.createCommandBus();let reads=0,readbacks=0;
 bus.deliver({command:{commandId:'id',status:'CONFIRMED'}});
 const result=await followCommand({read:async()=>{reads++;return {commandId:'id',status:'QUEUED'};},results:bus,commandId:'id',timeoutMs:100,decide:c=>c.status==='CONFIRMED'?'done':'wait'});
 assert.equal(result.verdict,'done');assert.equal(reads,1);
 assert.equal(await readbackAfterConfirm({read:async()=>{readbacks++;},ready:()=>false,results:{nextPush(){throw Error('must not refetch after a push');}}}),false);
 assert.equal(readbacks,1);
});
test('r14e: command push crosses relay and broker with zero DB reads; unrelated character ignored',async()=>{
 const h=await rig();try{h.relay.setCommandSource('native');const id='00000000-0000-4000-8000-000000000001';const before=h.reads();const command={commandId:id,charId:7,status:'CONFIRMED',resultingRevision:3,receipt:{commandId:id}}; // W2-A: Native command frames pass once commandSource is both/native
 h.transport.emit({v:1,t:'command',cid:7,epoch:'e1',command});
 h.transport.emit({v:1,t:'position',cid:7,epoch:'e1',map:'field',x:4,y:5,sentAt:2000});
 h.transport.emit({v:1,t:'command',cid:8,epoch:'e1',command});await sleep(10);
 assert.equal(h.response.writes.filter(x=>x.includes('event: command')).length,1);
 assert.equal(h.response.writes.filter(x=>x.includes('event: position')).length,1);assert.equal(h.reads(),before);
 const pushed = h.response.writes.find(x=>x.includes('event: command'));
 assert.equal(JSON.parse(pushed.split('\n').find(x=>x.startsWith('data: ')).slice(6)).command.commandId, id);
 }finally{h.close();}
});
test('r14e: strict guard rejects removed reads independently of timer allowlists',()=>{
 for(const [file,text]of [['app.js',"fetch('/api/live-position')"],['state-sse.mjs','revalidateSessions(now)'],['dashboard.mjs','startBackgroundInterval(reconcileRelocations, 1000)']])
  assert.ok(findRemovedReads(text,'ops/ro-stack/'+(file==='app.js'?'dashboard/':'')+file).length);
 assert.deepEqual(checkAll(scanAll(new URL('..',import.meta.url).pathname.replace(/^\/(\w:)/,'$1'))),[]);
});
test('r14e: identified result admits exactly one read per explicit action',async()=>{
 const h=await rig();try{
  assert.equal(h.broker.consumeActionWake(7),false);
  h.broker.expectWake(7,'command-one');
  assert.equal(h.broker.consumeActionWake(7),true);
  for(let i=0;i<100;i++)assert.equal(h.broker.consumeActionWake(7),false);
  h.broker.expectWake(7,'command-two');assert.equal(h.broker.consumeActionWake(7),true);
 }finally{h.close();}
});
test('r14e: missing Native full retries snapshots from cache, never rereads API',async()=>{
 const h=await rig();try{
  h.broker.checkSessions = null; // Isolate snapshot retry from the old session-expiry implementation.
  h.transport.up(false);h.relay.channels.get(7).awaitingFull=true;
  const viewer=[...h.broker.viewers][0];h.broker.requireFull(viewer,'resubscribe');
  viewer.dirty=false;const before=h.reads();
  for(let i=0;i<50;i++)await h.advance();
  assert.equal(h.reads(),before);
 }finally{h.close();}
});
test('r14e: hub return preserves uncertain intent and clears definitive refusal without retrying',async()=>{
 const {createHubReturn,hubReturnPendingKey}=await import('../ops/ro-stack/dashboard/world-tree-return.mjs');
 for(const status of [409,503]){
  const values=new Map(),calls=[];
  const storage={getItem:k=>values.get(k)??null,setItem:(k,v)=>values.set(k,v),removeItem:k=>values.delete(k)};
  const control=createHubReturn({storage,newId:()=> 'same-request',request:async(path)=>{
   calls.push(path);if(path.endsWith('/controller'))return {liveStatus:{fresh:true,map:'field'}};
   throw Object.assign(Error('WORLD_MAP_BUSY'),{status});
  }});
  const result=await control.run(7);assert.equal(result.status,'FAILED');
  assert.equal(calls.length,2,'one initial controller read and one POST, no retry');
  assert.equal(Boolean(storage.getItem(hubReturnPendingKey(7))),status===503);
 }
});
test('r14e: telemetry aggregation never sends a timer/background session request',async()=>{
 const listeners=new Map();let requests=0;const bodies=[];const intervals=[];
 const deadlines=new Map();let deadlineId=0;
 const c={AbortController,setTimeout(fn,ms){assert.ok(ms>0 && ms<=12000,'only finite request cleanup deadlines');deadlines.set(++deadlineId,fn);return deadlineId;},setInterval:fn=>intervals.push(fn),clearTimeout:id=>deadlines.delete(id),requestAnimationFrame(){},clearInterval(){},
  sessionStorage:{getItem:()=>null,setItem(){}},location:{pathname:'/',hash:''},document:{visibilityState:'visible'},performance:{getEntriesByType:()=>[]},
  addEventListener:(name,fn)=>{const list=listeners.get(name)??[];list.push(fn);listeners.set(name,list);},fetch:async(url,init)=>{requests++;bodies.push(init.body);},
  __webExperienceTelemetryConfig:{enabled:true,eligible:true}};
 const source=readFileSync(new URL(process.env.G211_OBSERVABILITY ?? '../ops/ro-stack/dashboard/player-web-observability.js',import.meta.url),'utf8');
 vm.runInNewContext(readFileSync(new URL('../ops/ro-stack/dashboard/command-tracking.js',import.meta.url),'utf8'),c);
 runClassicAppInContext(source,c,source);
 for(let i=0;i<100;i++)c.playerWebObservability.record('SSE','received',1);
 for(const tick of intervals)for(let i=0;i<100;i++)tick();
 assert.equal(requests,0,'Native events, queue pressure and timer ticks only buffer locally');
 listeners.get('click')[0]();await new Promise(resolve=>setImmediate(resolve));
 assert.ok(requests>0,'explicit input uploads bounded batches');
 assert.ok(bodies.every(body=>Buffer.byteLength(body)<=8192),'every batch fits the server byte limit');
 assert.equal(bodies.reduce((n,body)=>n+JSON.parse(body).events.length,0),64,'all queued events are handed off once');
});
