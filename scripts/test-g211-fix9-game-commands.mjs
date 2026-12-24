// G8L-211 fix9: execute real classic handlers; no Native/runtime/SQL.
import test from 'node:test';
import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
import {runInNewContext} from 'node:vm';
import {ServiceEntrySession} from '../ops/ro-stack/dashboard/service-entry-session.mjs';
import {createHubReturn} from '../ops/ro-stack/dashboard/world-tree-return.mjs';
import {loadDashboardCore} from './lib/load-dashboard-core.mjs';
import { ITEM_ACTIONS } from '../ops/ro-stack/command-table.mjs';
import { playerPageSource } from './lib/player-page-source.mjs';
const dash = new URL('../ops/ro-stack/dashboard/', import.meta.url);
const read = name => readFileSync(new URL(name, dash), 'utf8');
const app = playerPageSource();
const between = (start, end) => {const a=app.indexOf(start),b=app.indexOf(end,a+start.length);assert.ok(a>=0&&b>a,start);return app.slice(a,b);};
const fn = name => {const a=app.indexOf(`function ${name}(`);assert.ok(a>=0,name);return app.slice(a,app.indexOf('\n}',a)+2);};
const flush=async()=>{for(let i=0;i<8;i++)await new Promise(r=>setImmediate(r));};
const id='11111111-2222-4333-8444-555555555555';
function harness(){
 const nodes=new Map(),requests=[],notices=[],listeners={},refreshes=[];let callback,taken=false,next=0;
 const node=k=>{if(!nodes.has(k))nodes.set(k,{textContent:'',disabled:false,classList:{add(){},remove(){},contains(){return false;}},dataset:{}});return nodes.get(k);};
 const timers=new Map();
 const c={GhostIslandItemActions:Object.freeze([...ITEM_ACTIONS]),console,AbortController,Headers,URL,performance,crypto:{randomUUID:()=>id},setTimeout:(f,ms)=>{timers.set(++next,{f,ms});return next;},clearTimeout:k=>timers.delete(k),setInterval(){},clearInterval(){},
  document:{addEventListener:(type,f)=>{if(type==='dblclick')callback=f;}},addEventListener:(type,f)=>(listeners[type]??=[]).push(f),
  $:node,window:{},location:{href:'http://fixture.invalid/'},stateStreamSession:{isTaken:()=>taken,generation:()=>1,connect:()=>({token:'owner'})},
  inventoryLoading:false,connectionLock:null,nonConsumableTravelItemIds:new Set(),localizedItemDisplayName:item=>item.name,pendingItemCommands:new Set(),optimisticItemActions:new Map(),
  inventoryItems:[{binId:1,itemId:501,amount:3}],inventoryIdentityKey:()=> 'slot',nodeInventoryIdentity:()=>({binId:1}),hasInventoryIdentity:()=>true,selectedCardIdentity:()=>null,
  inventoryMatchesIdentity:(a,b)=>a.binId===b.binId,clearTimeout:k=>timers.delete(k),closeCardArtPreview(){},inventoryItemClickTimer:null,
  beginExperienceTrace:()=>null,markExperienceRequest(){},markExperienceResponse(){},markExperienceAuthoritative(){},settleExperienceTrace:async()=>{},
  playCombatSound(){},equipSoundKey:()=>'',setCharacter(){},setInventory(){},setEquipment(){},equippedItemEntries:()=>[],itemEquipmentEntry:x=>x,authoritativePositionOf:()=>null,
  setItemActionNotice:s=>{node('#itemNotice').textContent=s;notices.push(s);},
  api:(path,options={})=>new Promise((resolve,reject)=>requests.push({path,options,body:JSON.parse(options.body??'{}'),resolve,reject})),
  renderStatQueueProjection(){},stopStatHold(){},
  resetRemainingSeconds:()=>0,confirmCharacterReset:async()=>true,renderCharacterResetState(){},applyCharacterResetInfo(){},
  refresh:()=>refreshes.push('full'),taskInProgress:()=>false,beginLatencyInteraction:()=>null,completeLatencyInteraction(){},setAfkStatus(){},afkStatusLabel:()=>'',applyAutomationController(){},syncAutomationControls(){},
 };
 c.globalThis=c;runInNewContext(read('item-optimistic.js'),c);loadDashboardCore({files: ['state-delta', 'state-delta-view', 'command-tracking', 'state-delta-commands'], autoRequires: false, context: c});
 runInNewContext(`let lastState={character:{charId:7},inventory:[{binId:1,itemId:501,amount:3}],equipment:[],derived:{}};
 const stateDeltaClient=StateDelta.createDeltaClient({getState:()=>lastState,apply:p=>{lastState={...lastState,...p,character:{...lastState.character,...p.character},derived:{...lastState.derived,...p.derived}};},fullState(){},reconnect(){throw Error('unexpected reconnect');}});
 stateDeltaClient.handle('full',{v:1,t:'full',cid:7,epoch:'native.idle',seq:1,f:{phase:'IDLE'}});
 ${between('const afkStatusSupplyPhases','// G8L-211: supply is a fixed part')}
 let appCommandController=null, appCommandCharId=null, appCommandPageHidden=false;
 const statCommandQueue=[],statCommandQueueLimit=8;const skillCommandProjections=new Map(),itemCommandObservers=new Map();let statAuthoritativeState=null,statCharacterId=null;
 ${fn('appCommandLaneFull')} ${fn('allocationReceipt')} ${fn('waitAllocationResult')}
 ${fn('resetAppCommandScope')} ${fn('appCommandScope')}
 ${fn('deliverAppCommand')} ${fn('rejectAppCommand')} async ${fn('waitAppCommandAcrossPages')}
 ${between("globalThis.addEventListener?.('pagehide', () => { appCommandPageHidden = true; });",'\nconst statHoldTiming')}
 function characterCommandMeta(){return {commandId:crypto.randomUUID()};}
 const pushedStateWaiters=new Set();
 async ${fn('act')} this.act=act;
 let characterResetBusy=false,characterResetPending=null,characterResetDialogResolve=null,characterResetPendingCommandId=null,characterResetCharId=7,characterResetReadSerial=0;
 ${fn('settleResetCommand')} ${fn('supplyTravelRefused')} async ${fn('submitCharacterReset')} this.reset=submitCharacterReset; // supplyTravelRefused: the real P-ASYNC-1 補給中 check (no guard script loaded here = not supplying)
 ${fn('skillRefusalText')}
 ${fn('settleStatIntent')} async ${fn('sendStatIntent')} ${fn('isStatCommandRejection')} async ${fn('processStatCommandQueue')}
 this.startStat=()=>{statAuthoritativeState={hasStatRevision:false};const intent={commandId:crypto.randomUUID(),characterId:7,stat:'str',resolve(){}};statCommandQueue.push(intent);
 void StateDelta.followResult(intent.commandId,{...appCommandScope(7),charId:7,deadlineMs:null});return processStatCommandQueue(intent);};
 ${between("$('#skillList').onclick =", "\n$('#firstJobChoices').onclick")}
 async ${fn('confirmItemAction')}
 ${between("document.addEventListener('dblclick', async (event) => {",'\n});')+'\n});'}
 this.cancel=()=>{taken=true;resetAppCommandScope();};
 `,c);
 return {c,node,requests,notices,timers,refreshes,item(){const item={dataset:{action:'use',name:'potion'},textContent:'potion',classList:{add(){},remove(){}}};return callback({target:{closest:()=>item}});},skill(){const button={dataset:{skillId:'1'},disabled:false};return node('#skillList').onclick({target:{closest:()=>button}});},push(status){c.StateDelta.commands.deliver({command:{commandId:id,charId:7,status}});},fire(ms){for(const[k,v]of [...timers])if(v.ms===ms){timers.delete(k);v.f();}},emit(type,event={}){for(const f of listeners[type]??[])f(event);},cancel(){taken=true;c.cancel();}};
}
test('item watches original id before POST returns and C8 can recover it',async()=>{
 const h=harness();void h.item();await flush();assert.deepEqual([...h.c.StateDelta.commands.pending()],[id]);assert.equal(h.requests[0].options.command,true);assert.equal(h.requests[0].body.commandId,id);h.cancel();await flush();
});
test('item terminal push finishes before hung POST; late transport failure cannot roll it back',async()=>{
 const h=harness();let done=false;const work=h.item().then(()=>done=true);await flush();h.push('CONFIRMED');h.fire(7000);await flush();assert.equal(done,true,'terminal push must not wait for HTTP');const notice=h.node('#itemNotice').textContent;h.requests[0].reject(Object.assign(Error('unknown'),{code:'REQUEST_TIMEOUT'}));await flush();assert.equal(h.node('#itemNotice').textContent,notice);assert.equal(h.refreshes.length,0);await work;
});
test('item exhausted transport uncertainty keeps projection and pending id until terminal',async()=>{
 const h=harness();void h.item();await flush();h.requests[0].reject(Object.assign(Error('unknown'),{code:'REQUEST_TIMEOUT'}));await flush();assert.equal(h.c.optimisticItemActions.size,1);assert.equal(h.c.pendingItemCommands.size,1);assert.deepEqual([...h.c.StateDelta.commands.pending()],[id]);assert.equal(h.refreshes.length,0);h.push('REJECTED');await flush();assert.equal(h.c.pendingItemCommands.size,0);assert.equal(h.c.optimisticItemActions.size,0);
});
test('item stale catch/finally cannot clear a replacement owner projection',async()=>{
 const h=harness();void h.item();await flush();h.cancel();await flush();h.c.optimisticItemActions.set('slot',{newOwner:true});h.c.pendingItemCommands.add('slot');const notice=h.node('#itemNotice').textContent;h.requests[0].reject(Error('late'));await flush();assert.deepEqual(h.c.optimisticItemActions.get('slot'),{newOwner:true},'stale finally must preserve replacement projection');assert.equal(h.c.pendingItemCommands.has('slot'),true);assert.equal(h.node('#itemNotice').textContent,notice);
});
for(const change of ['writer','token','generation'])test(`item parent rejects silent ${change} replacement through late catch and finally`,async()=>{
 const h=harness();let token='old',generation=1;h.c.stateWriter={token:()=>token};h.c.stateStreamSession.generation=()=>generation;
 const work=h.item();await flush();
 try {if(change==='writer')h.c.stateWriter={token:()=>token};else if(change==='token')token='new';else generation++;
  h.c.optimisticItemActions.set('slot',{newOwner:true});const notice=h.node('#itemNotice').textContent;
  h.requests[0].reject(Error('late transport'));await flush();assert.equal(h.node('#itemNotice').textContent,notice,'old owner catch cannot repaint checking feedback');
  h.push('REJECTED');await work;assert.deepEqual(h.c.optimisticItemActions.get('slot'),{newOwner:true},'old owner finally cannot clear replacement projection');
 }finally{h.cancel();await work;}
});
test('item BFCache preserves original pending/projection and resumes observation without resubmitting',async()=>{
 const h=harness();void h.item();await flush();h.emit('pagehide');await flush();assert.equal(h.c.pendingItemCommands.size,1,'pagehide is not a terminal result');assert.equal(h.c.optimisticItemActions.size,1);h.emit('pageshow',{persisted:true});await flush();assert.deepEqual([...h.c.StateDelta.commands.pending()],[id]);assert.equal(h.requests.length,1);h.push('REJECTED');await flush();assert.equal(h.c.pendingItemCommands.size,0);
});
test('AFK watches client id before hung POST and terminal push settles without HTTP',async()=>{
 const h=harness();let done=false;const work=h.c.act('start').then(()=>done=true);await flush();assert.equal(h.requests[0].body.commandId,id);assert.deepEqual([...h.c.StateDelta.commands.pending()],[id]);h.push('CONFIRMED');await flush();assert.equal(done,true);h.requests[0].reject(Error('late transport'));await flush();assert.match(h.node('#automationNotice').textContent,/確認/);await work;
});
for(const kind of ['AFK','reset'])test(`${kind} BFCache restores original observer without repost or pending-id replacement`,async()=>{
 const h=harness();void(kind==='AFK'?h.c.act('start'):h.c.reset('stat'));await flush();assert.deepEqual([...h.c.StateDelta.commands.pending()],[id]);h.emit('pagehide');await flush();h.emit('pageshow',{persisted:true});await flush();assert.deepEqual([...h.c.StateDelta.commands.pending()],[id]);assert.equal(h.requests.length,1);h.push('REJECTED');await flush();
});
for(const mismatch of ['character','command','error-character'])test(`skill ignores foreign nested HTTP terminal (${mismatch}) and still observes original ID`,async()=>{
 const h=harness(),work=h.skill();await flush();
 const foreign={commandId:mismatch==='command'?'aaaaaaaa-bbbb-4ccc-8ddd-eeeeeeeeeeee':id,charId:mismatch==='command'?7:8,status:'REJECTED',reasonCode:'DENIED'};
 try {if(mismatch==='error-character')h.requests[0].reject(Object.assign(Error('foreign'),{status:409,payload:{command:foreign}}));else h.requests[0].resolve({command:foreign});await flush();assert.deepEqual([...h.c.StateDelta.commands.pending()],[id],'foreign receipt must not become this command terminal');h.push('CONFIRMED');await work;}finally{h.cancel();await work;}
});
for(const phase of ['response','catch'])test(`stat parent rejects silent writer replacement through ${phase}`,async()=>{
 const h=harness();h.c.stateWriter={token:()=> 'old'};const work=h.c.startStat();await flush();
 try {const notice=h.node('#statNotice').textContent;h.c.stateWriter={token:()=> 'new'};
  if(phase==='response')h.requests[0].resolve({accepted:true});else h.requests[0].reject(Error('late transport'));
  await work;assert.equal(h.node('#statNotice').textContent,notice,'old stat parent cannot repaint');assert.equal(h.c.StateDelta.commands.isTerminal(h.c.StateDelta.commands.latest(id,7)),false,'old stat response cannot publish terminal');
 }finally{h.cancel();await work;}
});
test('stat resend refusal with unknown first acceptance preserves original pending observer',async()=>{
 const h=harness(),work=h.c.startStat();await flush();
 try {h.requests[0].reject(Object.assign(Error('OWNER_TOKEN_REQUIRED'),{status:409,payload:{error:'OWNER_TOKEN_REQUIRED'},acceptanceUnknown:true}));await work;
  assert.deepEqual([...h.c.StateDelta.commands.pending()],[id],'resend refusal cannot terminalize first POST');assert.equal(h.c.StateDelta.commands.isTerminal(h.c.StateDelta.commands.latest(id,7)),false);
 }finally{h.cancel();await work;}
});
for(const phase of ['deadline','body'])test(`travel child rejects silent writer replacement during ${phase}`,async()=>{
 const h=harness(),reads=[];h.c.stateWriter={token:()=> 'old'};
 h.c.readTransport={readResponseJson:(...args)=>new Promise(resolve=>reads.push({args,resolve}))};h.c.fetch=()=>{};
 runInNewContext(`const worldMapTravelLifetime=new AbortController();let farmMapAvailabilityData=null,farmMapAvailabilityLoadedAt=0;
 function pushedPlayerView(){return {currentMap:'prontera'};}
 async ${fn('waitForWorldMapAuthority').replace("await import('/http-read.mjs?v=g211-w2-fix11')",'globalThis.readTransport')}
 this.waitTravel=waitForWorldMapAuthority;this.travelData=()=>farmMapAvailabilityData;`,h.c);
 const work=h.c.waitTravel(()=>phase==='body',30000,{commandId:id,charId:7}).catch(()=>null);await flush();
 try {h.c.stateWriter={token:()=> 'new'};
  if(phase==='deadline'){const notice=h.node('#worldMapStatus').textContent;h.fire(30000);await flush();assert.equal(h.node('#worldMapStatus').textContent,notice,'stale child deadline must not repaint');assert.equal(reads.length,0);}
  else {assert.equal(reads.length,1);reads[0].resolve({response:{ok:true},data:{player:{},towns:[]}});await work;assert.equal(h.c.travelData(),null,'stale child body must not replace availability');}
 }finally{h.cancel();await work;}
});
const storage=()=>{const rows=new Map();return {rows,getItem:k=>rows.get(k)??null,setItem:(k,v)=>rows.set(k,v),removeItem:k=>rows.delete(k)};};
function bus(){const c={AbortController,setTimeout,clearTimeout};c.globalThis=c;loadDashboardCore({files: ['state-delta'], autoRequires: false, context: c});return c.StateDelta.createCommandBus();}
test('service_enter registers join before POST and rejects from push without waiting for HTTP',async()=>{
 const results=bus(),store=storage(),requests=[];globalThis.StateDelta={commands:results};
 const session=new ServiceEntrySession({storage:store,newId:()=>id,request:(path,options)=>{requests.push([path,options]);if(path.endsWith('/ownership'))return Promise.resolve({ownership:{charId:7,owner:'SERVER_AGENT',ownershipState:'SERVER_AGENT',agentEnabled:true,revision:4,agentMode:'PERSISTENT_IDLE'}});return new Promise(()=>{});}});
 let done=false;const work=session.enter('KAFRA',7,async()=> 'ended').then(v=>{done=true;return v;});await flush();assert.deepEqual([...results.pending()],[id]);assert.equal(requests[1][1].command,true);results.deliver({command:{commandId:id,charId:7,action:'service_enter',status:'REJECTED',reasonCode:'DENIED'}});await flush();assert.equal(done,true);assert.equal(await work,false);assert.equal(store.rows.size,0);session.detach();
});
test('return hub registers original-id join before POST and authoritative arrival wins hung HTTP',async()=>{
 const results=bus(),store=storage(),requests=[];const back=createHubReturn({results,storage:store,newId:()=>id,request:(path,options)=>{requests.push([path,options]);return options?.method==='POST'?new Promise(()=>{}):Promise.resolve({liveStatus:{fresh:true,map:'prontera'}});}});
 let done=false;const work=back.run(7).then(v=>{done=true;return v;});await flush();assert.deepEqual([...results.pending()],[id]);assert.equal(requests[1][1].command,true);results.observe(7,'fields',{map:'g8l_hub',mode:'PERSISTENT_IDLE',rev:8});await flush();assert.equal(done,true);assert.equal((await work).status,'ARRIVED');assert.equal(store.rows.size,0);back.detach();
});
test('no-bus hub fallback retains original ID when resend refusal cannot settle first acceptance',async()=>{
 const store=storage(),back=createHubReturn({results:{},storage:store,newId:()=>id,
  request:(_path,options)=>options?.method==='POST'?Promise.reject(Object.assign(Error('WORLD_MAP_BUSY'),{status:409,acceptanceUnknown:true})):Promise.resolve({liveStatus:{fresh:true,map:'prontera'}})});
 try {await back.run(7);assert.equal(back.pending(7)?.requestId,id,'unknown first acceptance must retain original ID even without a bus');}finally{back.detach();}
});
test('service parent ownership invalidates full catch after writer replacement, without GET or stale UI',async()=>{
 const results=bus(),store=storage(),requests=[],events=[];globalThis.StateDelta={commands:results};
 const previous=globalThis.stateWriter;globalThis.stateWriter={token:()=> 'old'};let rejectPost;
 const session=new ServiceEntrySession({storage:store,newId:()=>id,update:(...event)=>events.push(event),request:(path,options)=>{requests.push([path,options]);if(path.endsWith('/ownership'))return Promise.resolve({ownership:{charId:7,owner:'SERVER_AGENT',ownershipState:'SERVER_AGENT',agentEnabled:true,revision:4,agentMode:'PERSISTENT_IDLE'}});return new Promise((_,reject)=>rejectPost=reject);}});
 try {void session.enter('KAFRA',7,async()=> 'ended');await flush();const count=events.length;globalThis.stateWriter={token:()=> 'new'};rejectPost(Error('late network'));await flush();assert.equal(events.length,count,'old writer catch cannot emit CHECKING/ERROR');assert.equal(requests.length,2);assert.equal(store.rows.size,1);}finally{session.detach();globalThis.stateWriter=previous;}
});
test('all current game command POST opt in; non-command requests keep a bounded deadline',()=>{
 for(const path of ['item-action','status-point','skill-point','character-reset','automation','grind-target','world-map-teleport']){
  const calls=[...app.matchAll(new RegExp(`api\\('/api/${path}', \\{([\\s\\S]*?)\\n\\s*\\}\\)`,'g'))];assert.ok(calls.length,path);
  for(const call of calls)assert.match(call[1],/command:\s*true/,path);
 }
 assert.match(between('const api = async','\nconst characterBaseStatKeys'),/requestCommandResponseJson|CommandTracking\.post/);
 assert.match(between('const api = async','\nconst characterBaseStatKeys'),/timeoutMs = requestOptions\.timeoutMs \?\? 12000/);
});
