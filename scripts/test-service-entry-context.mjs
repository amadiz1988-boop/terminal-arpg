// DOM lifecycle simulation, not Browser/UI acceptance.
import test from 'node:test';
import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
import {runInNewContext} from 'node:vm';
import {ServiceEntrySession, standingAtHub} from '../ops/ro-stack/dashboard/service-entry-session.mjs';
import {createServiceMedia} from '../ops/ro-stack/dashboard/service-entry-heimdall.mjs';
import {serviceEntryMessage} from '../ops/ro-stack/dashboard/service-entry-messages.mjs';
import {COMMAND_OUTCOME_TEXT} from '../ops/ro-stack/dashboard/command-outcome.mjs';
import {WORLD_TREE_SERVICES, WORLD_TREE_ENTRY_KINDS} from '../ops/ro-stack/dashboard/world-tree/registry.generated.mjs';
import {serviceAhead} from '../ops/ro-stack/dashboard/service-ahead.mjs';
import {readAhead, readResponseJson} from '../ops/ro-stack/dashboard/http-read.mjs';
import {loadDashboardCore} from './lib/load-dashboard-core.mjs';
// G8L-211 push model: the command row Dashboard returns carries no snapshot/controller; the Native result arrives on StateDelta.commands.
const stateDelta={setTimeout,clearTimeout};loadDashboardCore({files: ['state-delta'], autoRequires: false, context: stateDelta});
// The teleport lock itself is covered by test-world-tree-teleport-lock.mjs.
const teleportLock={held:false,claim:()=>({}),owns:()=>true,acquire(){},release(){},addEntries(){}};
class Element extends EventTarget {
  constructor(tag){super();this.tag=tag;this.children=[];this.className='';this.dataset={};this.style={};this.hidden=false;this.readyState=3;}
  get classList(){return {contains:c=>this.className.split(' ').includes(c),add:c=>{if(!this.classList.contains(c))this.className+=` ${c}`;},remove:c=>{this.className=this.className.split(' ').filter(x=>x!==c).join(' ');}};}
  matches(s){if(s.startsWith('#'))return this.id===s.slice(1);if(s.startsWith('.'))return this.classList.contains(s.slice(1));const m=/^\[data-tab="(.*)"\]$/.exec(s);return m?this.dataset.tab===m[1]:this.tag===s;}
  querySelector(s){for(const c of this.children){if(c.matches(s))return c;const n=c.querySelector(s);if(n)return n;}return null;}
  querySelectorAll(s){const out=[];for(const c of this.children){if(c.matches(s))out.push(c);out.push(...c.querySelectorAll(s));}return out;}
  append(...nodes){for(const n of nodes){n.remove();n.parent=this;this.children.push(n);}}
  remove(){if(this.parent){this.parent.children=this.parent.children.filter(n=>n!==this);this.parent=null;}}
  replaceWith(n){const parent=this.parent,i=parent.children.indexOf(this);n.remove();parent.children[i]=n;n.parent=parent;this.parent=null;}
  replaceChildren(...nodes){for(const n of [...this.children])n.remove();this.append(...nodes);}
  setAttribute(name,value){this[name]=value;}
  get isConnected(){let p=this;while(p){if(p.tag==='document')return true;p=p.parent;}return false;}
  click(){this.dispatchEvent(new Event('click'));}pause(){}load(){}play(){return Promise.resolve();}
}
const tick=()=>new Promise(r=>setImmediate(r));
const source=readFileSync(process.env.SERVICE_ENTRY_CONTEXT_SOURCE??new URL('../ops/ro-stack/dashboard/service-entry.mjs',import.meta.url),'utf8')
  .replace(/^import .*;\r?\n/gm,'').replace('export function registerServiceEntry','function registerServiceEntry');
const backSource=readFileSync(new URL('../ops/ro-stack/dashboard/service-back.mjs',import.meta.url),'utf8').replace(/^export /gm,'');
const prtController={charId:7,available:true,controller:'SERVER_AGENT',ownershipState:'SERVER_AGENT',agentEnabled:true,revision:21,liveStatus:{fresh:true,resident:true,revision:21,map:'prt_in',x:126,y:76}};
function setup({identity=7,view=null,pending=null,ready=null,timers={setTimeout,clearTimeout},requestOverride=null,data=new Map(),push=null,controllerHint=null,channel=true,page={}}={}){
  const document=new Element('document'),window=new EventTarget(),posts=[];
  document.body=document;
  const storage={getItem:k=>data.get(k)||null,setItem:(k,v)=>data.set(k,v),removeItem:k=>data.delete(k)};
  document.createElement=tag=>new Element(tag);document.createComment=()=>new Element('comment');
  const farm=new Element('section');farm.id='hunt';farm.className='panel active';const log=new Element('div');log.id='log';farm.append(log);document.append(farm);
  const panels={},tabs={};
  for(const kind of ['hunt','merchant','refine','kafra','card_synthesis','job_change','auction','quests']){
    const tab=new Element('button');tab.dataset.tab=kind;document.append(tab);tabs[kind]=tab;
    let panel=kind==='hunt'?farm:new Element('section');panel.id=kind;panel.className='panel';if(kind!=='hunt')document.append(panel);panels[kind]=panel;
    tab.addEventListener('click',()=>{if(window.ServiceEntryContext.navigate(kind)===false)return;for(const p of Object.values(panels))p.classList.remove('active');for(const t of Object.values(tabs))t.classList.remove('active');tab.classList.add('active');panel.classList.add('active');});
  }
  window.getServiceEntryIdentity=()=>identity;
  if(view)storage.setItem('service-entry-view-7',view);
  if(pending)storage.setItem('service-entry-pending-7',JSON.stringify(pending));
  if(ready)storage.setItem('service-entry-ready-7',JSON.stringify(ready));
  const snapshot={charId:7,revision:21,map:'prt_in',consistent:true,available:true,shops:[{npcName:'Tool Dealer',targetMap:'prt_in'}],
    services:[{npcName:'Tool Dealer',targetMap:'prt_in'}],service:{npc:'Tool Dealer',map:'prt_in'}};
  let entryBody, nextId=0;
  // Same shape as the controller the page renders: the pushed result vouches for the live arrival.
  const controller=prtController;
  const raw=stateDelta.StateDelta.createCommandBus({setTimer:(fn,ms)=>{const t=setTimeout(fn,ms);t.unref();return t;},clearTimer:clearTimeout});
  if(channel)globalThis.StateDelta={commands:raw};else delete globalThis.StateDelta;
  // G8L-211 W2-B (指令結果推送合約 v0.4 §6): a test "push" {command, snapshot, controller} becomes what is really sent: the
  // controller's live fields on the state stream, a command frame, and the snapshot as the ONE service read after READY.
  let serviceSnapshot=null;
  const bus={...raw,deliver(value){
    const c=value?.controller;
    if(c)raw.observe(7,'full',{map:c.liveStatus?.map,mode:c.agentMode??'PERSISTENT_IDLE',rev:c.liveStatus?.revision??c.revision,
      owner:c.controller,own:c.ownershipState,resident:c.liveStatus?.resident});
    if(value?.snapshot)serviceSnapshot=value.snapshot;
    return raw.deliver({command:value?.command});
  }};
  const queued=body=>({charId:7,commandId:body.commandId,action:'service_enter',status:'QUEUED',resultingRevision:null,receipt:null});
  // push(body) may answer another pushed row, or null for "Native has not answered"; default is the CONFIRMED result.
  const pushResult=body=>{const other=push?.(body);if(other!==null)bus.deliver(other??confirmed(body));};
  const confirmed=body=>({command:{...queued(body),status:'CONFIRMED',resultingRevision:21,receipt:{operation:'SERVICE_ENTER',status:'CONFIRMED',commandId:body.commandId,serviceKind:body.serviceKind,npcName:'Tool Dealer',targetMap:'prt_in',x:126,y:76,travelMode:'TELEPORT',ready:true,resultingRevision:21}},snapshot,controller});
  class Session extends ServiceEntrySession{
    // The page hands over where Native last pushed the character (standingAtHub); a test without such a push gives its own.
    enter(kind,charId,play,options={}){return super.enter(kind,charId,play,{...options,...(controllerHint?{controllerHint}:{})});}
    constructor({update}){super({update,storage,newId:()=> `123e4567-e89b-42d3-a456-${String(426614174000+nextId++)}`,request:async(p,o)=>{
      if(requestOverride){const value=await requestOverride(p,o);if(value!==undefined)return value;}
      // Dashboard answers POST and GET /commands/:id with the bare command row; the result is pushed.
      if(o){entryBody=JSON.parse(o.body);posts.push(entryBody);pushResult(entryBody);return {command:queued(entryBody)};}
      if(p.endsWith('/ownership'))return {ownership:{charId:7,owner:'SERVER_AGENT',ownershipState:'SERVER_AGENT',agentEnabled:true,revision:20}};
      if(p.includes('/commands/')){const body=entryBody??JSON.parse(storage.getItem('service-entry-pending-7')??storage.getItem('service-entry-ready-7'));
        pushResult(body);return {command:queued(body)};}
      if(/^\/api\/(?:merchant\?view=state|refine|kafra|card_synthesis|job_change|auction)$/.test(p)&&serviceSnapshot)return serviceSnapshot;
      throw Error(`unexpected read ${p}: the push model never polls`);
    }});}
  }
  const register=runInNewContext(`${backSource}\n${source}\nregisterServiceEntry`,{document,window,sessionStorage:storage,ServiceEntrySession:Session,standingAtHub,picture:async()=>{},stillBehind(){},createServiceMedia:(video,options)=>createServiceMedia(video,{...options,whole:async url=>url}),paintFilmShare:()=>{},serviceEntryMessage,COMMAND_OUTCOME_TEXT,teleportLock,queueMicrotask,Number,Promise,Map,Error,Object,...timers,WORLD_TREE_SERVICES,WORLD_TREE_ENTRY_KINDS,serviceAhead,...page});
  let mounts=0,closed=0;
  register('MERCHANT',{close:()=>closed++,mount:({host,isCurrent})=>{assert.equal(isCurrent(),true);const scene=new Element('scene');host.append(scene);mounts++;}});
  return {document,window,farm,log,panels,tabs,storage,posts,bus,confirmed,register,setIdentity:id=>{identity=id;},get mounts(){return mounts;},get closed(){return closed;}};
}

test('G8L-227 F2 Medium: three failed receipt checks survive navigation but reload resets the budget',async()=>{
  // G8L-211: a new intent consumes its POST result and never re-reads it, so the first failure is a lost POST
  // (the command id is kept); the next attempts are the one explicit receipt read each (GET /commands/:id).
  const data=new Map();let checks=0,sent=0;
  const requestOverride=(path,options)=>{if(options||path.includes('/commands/')){checks++;if(options)sent++;throw Error('NETWORK_DOWN');}};
  // No result stream while offline: explicit receipt checks consume the failure budget.
  const f=setup({data,requestOverride,channel:false});
  f.tabs.quests.click();f.tabs.merchant.click();await tick();
  f.document.querySelector('video').dispatchEvent(new Event('ended'));await tick();
  for(let i=0;i<2;i++){
    f.document.querySelector('.service-entry-retry').click();await tick();
    f.document.querySelector('video').dispatchEvent(new Event('ended'));await tick();
  }
  assert.equal(checks,3);assert.equal(sent,1);
  assert.equal(f.document.querySelector('.service-entry-retry').hidden,true);
  f.document.querySelector('.service-entry-back').click();f.tabs.hunt.click();
  f.tabs.merchant.click();await tick();
  assert.equal(checks,3);assert.equal(sent,1);
  assert.equal(f.document.querySelector('.service-entry-retry').hidden,true);
  f.document.querySelector('.service-entry-retry').click();await tick();assert.equal(checks,3);
  const reloaded=setup({data,requestOverride,channel:false});reloaded.tabs.merchant.click();await tick();
  reloaded.document.querySelector('video').dispatchEvent(new Event('ended'));await tick();
  assert.equal(checks,4);assert.equal(sent,1);
  assert.equal(reloaded.document.querySelector('.service-entry-retry').hidden,false);
  assert.equal(JSON.parse(f.storage.getItem('service-entry-pending-7')).commandId,'123e4567-e89b-42d3-a456-426614174000');
});

for(const reason of ['SERVICE_ENTRY_COMBAT_RESTRICTED','SERVICE_ENTRY_DUEL_RESTRICTED','SERVICE_ENTRY_PK_RESTRICTED'])
test(`G8L-227 Medium: repeated ${reason} refusals leave the failure budget available`,async()=>{
  let rejected=true;
  // Native's refusal is a pushed result, like every other outcome.
  const f=setup({push:body=>rejected?{command:{charId:7,commandId:body.commandId,action:'service_enter',status:'REJECTED',reasonCode:reason}}:undefined});
  for(let attempt=0;attempt<4;attempt++){
    f.tabs.quests.click();f.tabs.merchant.click();await tick();
    f.document.querySelector('video').dispatchEvent(new Event('ended'));await tick();
    assert.equal(f.posts.length,attempt+1);assert.equal(f.panels.merchant.dataset.serviceError,reason);
    assert.equal(f.storage.getItem('service-entry-failures-7-MERCHANT'),null);
    assert.equal(f.document.querySelector('.service-entry-retry').hidden,true);
    f.document.querySelector('.service-entry-back').click();
    assert.equal(f.panels.quests.classList.contains('active'),true);
  }
  rejected=false;f.tabs.merchant.click();await tick();
  f.document.querySelector('video').dispatchEvent(new Event('ended'));await tick();
  assert.equal(f.posts.length,5);assert.equal(f.mounts,1);
});

for(const error of ['NETWORK_DOWN','SERVICE_ENTRY_COMBAT_RESTRICTED'])
test(`G8L-227 Medium: reload discards legacy sessionStorage lock ${error} and restores World Tree return`,async()=>{
  const data=new Map([
    ['service-entry-failures-7-MERCHANT',JSON.stringify({count:3,error})],
    ['service-entry-view-7',JSON.stringify({kind:'MERCHANT',sourceTab:'quests'})],
  ]);
  const f=setup({data,controllerHint:prtController});await tick();
  assert.equal(f.posts.length,1);
  f.document.querySelector('video').dispatchEvent(new Event('ended'));await tick();
  assert.equal(f.mounts,1);assert.equal(f.storage.getItem('service-entry-failures-7-MERCHANT'),null);
  f.window.ServiceEntryContext.close();
  assert.equal(f.panels.quests.classList.contains('active'),true);
});

test('G8L-227 Medium: success resets the budget before another three failures',async()=>{
  let reject=true,calls=0;
  const f=setup({requestOverride:path=>{if(path.endsWith('/ownership')){calls++;if(reject)return {ownership:{charId:7,owner:'CLIENT'}};}}});
  f.tabs.merchant.click();await tick();f.document.querySelector('.service-entry-retry').click();await tick();
  assert.equal(calls,2);reject=false;f.document.querySelector('.service-entry-retry').click();await tick();
  f.document.querySelector('video').dispatchEvent(new Event('ended'));await tick();assert.equal(f.mounts,1);
  f.document.querySelector('.service-entry-back').click();reject=true;f.bus.observe(7,'gone'); // no pushed ownership: each press asks for it
  f.tabs.merchant.click();await tick();
  for(let attempt=1;attempt<=3;attempt++){
    assert.equal(calls,3+attempt);assert.equal(f.document.querySelector('.service-entry-retry').hidden,attempt===3);
    f.document.querySelector('.service-entry-retry').click();await tick();
  }
  assert.equal(calls,6);
});

test('G8L-227 Medium Low4: rapid retry clicks while busy retain one attempt',async()=>{
  let fail=true,release,calls=0;
  const waiting=new Promise(resolve=>{release=resolve;});
  const f=setup({requestOverride:async path=>{if(path.endsWith('/ownership')){calls++;if(fail)return {ownership:{charId:7,owner:'CLIENT'}};await waiting;}}});
  f.tabs.merchant.click();await tick();fail=false;
  const retry=f.document.querySelector('.service-entry-retry');retry.click();
  for(let i=0;i<30;i++)retry.click();await tick();assert.equal(calls,2);
  release();await tick();f.document.querySelector('video').dispatchEvent(new Event('ended'));await tick();
  assert.equal(f.posts.length,1);assert.equal(f.mounts,1);assert.equal(f.tabs.merchant.disabled,false);
});

test('G8L-227 F2: failure budgets are independent per character and service',async()=>{
  const calls=[];
  const f=setup({requestOverride:path=>{
    if(path.endsWith('/ownership')){calls.push(path);return {ownership:{charId:Number(/agents\/(\d+)/.exec(path)[1]),owner:'CLIENT'}};}
  }});
  f.register('KAFRA',{mount:()=>{throw Error('unexpected mount');}});
  f.tabs.merchant.click();await tick();
  for(let i=0;i<2;i++){f.document.querySelector('.service-entry-retry').click();await tick();}
  assert.equal(calls.length,3);
  f.document.querySelector('.service-entry-back').click();f.tabs.kafra.click();await tick();
  assert.equal(calls.length,4);assert.equal(f.document.querySelector('.service-entry-retry').hidden,false);
  f.document.querySelector('.service-entry-back').click();f.setIdentity(8);f.tabs.merchant.click();await tick();
  assert.equal(calls.at(-1),'/api/ro/agents/8/ownership');
  assert.equal(calls.length,5);assert.equal(f.document.querySelector('.service-entry-retry').hidden,false);
});

test('G8L-227 F2: back-out after each failure preserves the partial budget across screens',async()=>{
  let calls=0;
  const f=setup({requestOverride:path=>{if(path.endsWith('/ownership')){calls++;return {ownership:{charId:7,owner:'CLIENT'}};}}});
  for(const [i,origin] of ['quests','hunt','quests'].entries()){
    f.tabs[origin].click();f.tabs.merchant.click();await tick();
    assert.equal(calls,i+1);assert.equal(f.document.querySelector('.service-entry-retry').hidden,i===2);
    f.document.querySelector('.service-entry-back').click();
    assert.equal(f.panels.quests.classList.contains('active'),true);
  }
  f.tabs.merchant.click();await tick();assert.equal(calls,3);
});

test('G8L-227 F2: a successful authoritative entry clears only its failure budget',async()=>{
  let reject=true;
  const f=setup({requestOverride:path=>reject&&path.endsWith('/ownership')?{ownership:{charId:7,owner:'CLIENT'}}:undefined});
  f.tabs.merchant.click();await tick();
  assert.equal(f.document.querySelector('.service-entry-retry').hidden,false);
  reject=false;f.document.querySelector('.service-entry-retry').click();await tick();
  f.document.querySelector('video').dispatchEvent(new Event('ended'));await tick();
  assert.equal(f.panels.merchant.dataset.serviceState,'READY');
  assert.equal(f.storage.getItem('service-entry-failures-7-MERCHANT'),null);
});

test('G8L-227 F2: READY receipts with a failing service mount still stop at three attempts',async()=>{
  const requests=[];let mounts=0,ready;
  const f=setup({requestOverride:path=>{requests.push(path);}});
  f.register('MERCHANT',{mount:()=>{mounts++;throw Error('MOUNT_FAILED');}});
  f.tabs.merchant.click();
  for(let i=0;i<3;i++){
    await tick();f.document.querySelector('video').dispatchEvent(new Event('ended'));await tick();
    assert.equal(f.panels.merchant.dataset.serviceError,'MOUNT_FAILED');
    assert.equal(mounts,i+1);assert.equal(f.posts.length,1);
    if(i===0)ready=f.storage.getItem('service-entry-ready-7');
    assert.ok(ready);assert.equal(f.storage.getItem('service-entry-ready-7'),ready);
    assert.equal(JSON.parse(ready).commandId,f.posts[0].commandId);
    assert.deepEqual(requests.filter(path=>path.includes('/commands/')),Array(i).fill(`/api/ro/agents/7/ownership/commands/${f.posts[0].commandId}`));
    assert.equal(requests.filter(path=>path==='/api/merchant?view=state').length,i);
    assert.equal(f.document.querySelector('.service-entry-retry').hidden,i===2);
    if(i<2)f.document.querySelector('.service-entry-retry').click();
  }
  assert.equal(f.posts.length,1);assert.equal(f.document.querySelector('.service-entry-retry').hidden,true);
  const reads=requests.length;
  f.document.querySelector('.service-entry-back').click();f.tabs.merchant.click();await tick();
  assert.equal(f.posts.length,1);assert.equal(f.document.querySelector('.service-entry-retry').hidden,true);
  f.document.querySelector('.service-entry-retry').click();await tick();
  assert.equal(requests.length,reads);assert.equal(mounts,3);
});

for(const phase of ['mount','activate'])test(`G8L-227 R1 F2: local preview ${phase} failure counts once and remounts on retry`,async()=>{
  const controller={charId:7,available:true,controller:'SERVER_AGENT',ownershipState:'SERVER_AGENT',agentEnabled:true,revision:21,
    liveStatus:{fresh:true,resident:true,revision:21,map:'g8l_hub',x:126,y:76}};
  const hubSnapshot={charId:7,revision:21,map:'g8l_hub',consistent:true,available:true,
    shops:[{npcName:'Tool Dealer',targetMap:'g8l_hub'}],services:[{npcName:'Tool Dealer',targetMap:'g8l_hub'}],service:{npc:'Tool Dealer',map:'g8l_hub'}};
  const requests=[];
  const f=setup({controllerHint:controller,requestOverride:path=>{requests.push(path);},push:body=>({command:{charId:7,commandId:body.commandId,action:'service_enter',status:'CONFIRMED',resultingRevision:21,
      receipt:{operation:'SERVICE_ENTER',status:'CONFIRMED',commandId:body.commandId,serviceKind:'MERCHANT',npcName:'Tool Dealer',targetMap:'g8l_hub',x:126,y:76,
        travelMode:'ALREADY_NEAR',entryMode:'SAME_MAP',originMap:'g8l_hub',ready:true,resultingRevision:21}},snapshot:hubSnapshot,controller})});
  let mounts=0,ready;
  f.register('MERCHANT',{preview:true,mount:()=>{
    mounts++;
    if(phase==='mount')throw Error('PREVIEW_FAILED');
    return ()=>{throw Error('PREVIEW_FAILED');};
  }});
  f.tabs.merchant.click();
  for(let attempt=1;attempt<=3;attempt++){
    await tick();await tick();
    assert.equal(f.panels.merchant.dataset.serviceState,'ERROR');
    assert.equal(mounts,attempt);assert.equal(f.posts.length,1);
    if(attempt===1)ready=f.storage.getItem('service-entry-ready-7');
    assert.ok(ready);assert.equal(f.storage.getItem('service-entry-ready-7'),ready);
    assert.equal(JSON.parse(ready).commandId,f.posts[0].commandId);
    assert.deepEqual(requests.filter(path=>path.includes('/commands/')),Array(attempt-1).fill(`/api/ro/agents/7/ownership/commands/${f.posts[0].commandId}`));
    assert.equal(requests.filter(path=>path==='/api/merchant?view=state').length,attempt-1);
    assert.equal(f.document.querySelector('.service-entry-retry').hidden,attempt===3);
    f.document.querySelector('.service-entry-retry').click();
  }
  await tick();assert.equal(mounts,3);assert.equal(f.posts.length,1);
  const reads=requests.length;
  f.document.querySelector('.service-entry-back').click();f.tabs.merchant.click();await tick();
  assert.equal(f.document.querySelector('.service-entry-retry').hidden,true);
  f.document.querySelector('.service-entry-retry').click();await tick();
  assert.equal(requests.length,reads);assert.equal(mounts,3);assert.equal(f.posts.length,1);
});

for(const origin of ['quests','hunt'])test(`12/24 開服務失敗：從 ${origin} 進來也一律回世界樹，掛機畫面放回原位`,async()=>{
  const f=setup({requestOverride:path=>path.endsWith('/ownership')?{ownership:{charId:7,owner:'CLIENT'}}:undefined});
  f.tabs[origin].click();f.tabs.merchant.click();await tick();
  assert.equal(f.panels.merchant.dataset.serviceState,'ERROR');
  f.document.querySelector('.service-entry-back').click();
  assert.equal(f.panels.quests.classList.contains('active'),true);
  assert.equal(f.document.querySelector('#hunt'),f.farm);
  assert.equal(f.storage.getItem('service-entry-view-7'),null);
});

for(const origin of ['quests','hunt'])test(`12/24 開服務失敗後重新載入：從 ${origin} 進來也一律回世界樹`,async()=>{
  const data=new Map(),requestOverride=path=>path.endsWith('/ownership')?{ownership:{charId:7,owner:'CLIENT'}}:undefined;
  const original=setup({data,requestOverride});
  original.tabs[origin].click();original.tabs.merchant.click();await tick();
  assert.deepEqual(JSON.parse(original.storage.getItem('service-entry-view-7')),{kind:'MERCHANT'});
  original.window.dispatchEvent(new Event('pagehide'));
  const restored=setup({data,requestOverride});await tick();
  assert.equal(restored.panels.merchant.dataset.serviceState,'ERROR');
  assert.equal(restored.document.querySelector('.service-entry-back').textContent,'返回世界樹');
  restored.document.querySelector('.service-entry-back').click();
  assert.equal(restored.panels.quests.classList.contains('active'),true);
  assert.equal(restored.storage.getItem('service-entry-view-7'),null);
});

for(const recovery of ['reload','bfcache','identity-timeout'])test(`G8L-227 R2 F3: ${recovery} preserves the READY service return to World Tree`,async()=>{
  const data=new Map(),original=setup({data});
  original.tabs.quests.click();original.tabs.merchant.click();await tick();
  original.document.querySelector('video').dispatchEvent(new Event('ended'));await tick();
  assert.equal(original.mounts,1);original.window.dispatchEvent(new Event('pagehide'));
  let expire;
  const restored=recovery==='bfcache'?original:setup({data,identity:recovery==='identity-timeout'?null:7,
    timers:{setTimeout:cb=>{expire=cb;return 1;},clearTimeout:()=>{}}});
  if(recovery==='bfcache'){const show=new Event('pageshow');show.persisted=true;restored.window.dispatchEvent(show);}
  if(recovery==='identity-timeout'){restored.window.ServiceEntryContext.restore(7);expire();}
  await tick();
  if(recovery==='identity-timeout')assert.equal(restored.panels.merchant.dataset.serviceError,'SERVICE_IDENTITY_WAIT_TIMEOUT');
  else{assert.equal(restored.panels.merchant.dataset.serviceState,'READY');restored.window.ServiceEntryContext.close();}
  assert.equal(restored.posts.length,recovery==='bfcache'?1:0);
  restored.document.querySelector('.service-entry-back')?.click(); // the error page's own key; a READY service was closed above
  assert.equal(restored.panels.quests.classList.contains('active'),true);
  assert.equal(restored.storage.getItem('service-entry-view-7'),null);
});

test('12/24 換過服務再返回：回世界樹，不是前一個服務',async()=>{
  const f=setup({requestOverride:path=>path.endsWith('/ownership')?{ownership:{charId:7,owner:'CLIENT'}}:undefined});
  f.register('KAFRA',{mount:()=>{throw Error('unexpected mount');}});
  f.tabs.quests.click();f.tabs.merchant.click();await tick();f.tabs.kafra.click();await tick();
  f.document.querySelector('.service-entry-back').click();await tick();
  assert.equal(f.panels.merchant.classList.contains('active'),false);
  assert.equal(f.panels.quests.classList.contains('active'),true);
});

for(const reason of ['SERVICE_ENTRY_DUEL_RESTRICTED','SERVICE_ENTRY_PK_RESTRICTED'])test(`G8L-227 F3: ${reason} keeps a working return to World Tree`,async()=>{
  const f=setup({push:body=>({command:{charId:7,commandId:body.commandId,action:'service_enter',status:'REJECTED',reasonCode:reason}})});
  f.tabs.quests.click();f.tabs.merchant.click();await tick();
  f.document.querySelector('video').dispatchEvent(new Event('ended'));await tick();
  assert.equal(f.panels.merchant.dataset.serviceError,reason);
  assert.equal(f.document.querySelector('.service-entry-retry').hidden,true);
  f.document.querySelector('.service-entry-back').click();
  assert.equal(f.panels.quests.classList.contains('active'),true);
});
test('bootstrap render waits until authoritative getter matches before restoring persisted Merchant once',async()=>{
  const f=setup({identity:null,view:'MERCHANT',controllerHint:prtController});
  f.window.ServiceEntryContext.restore(7);await tick();
  assert.equal(f.panels.merchant.dataset.serviceError,undefined);
  assert.equal(f.posts.length,0);assert.equal(f.farm.isConnected,true);
  f.setIdentity(7);f.window.ServiceEntryContext.restore(7);f.window.ServiceEntryContext.restore(7);await tick();
  assert.equal(f.posts.length,1);assert.equal(f.panels.merchant.dataset.serviceError,undefined);
  f.document.querySelector('video').dispatchEvent(new Event('ended'));await tick();assert.equal(f.mounts,1);
});
test('fresh bootstrap with no persisted service never restores or activates',async()=>{
  const f=setup({identity:null});f.window.ServiceEntryContext.restore(7);await tick();
  f.setIdentity(7);f.window.ServiceEntryContext.restore(7);await tick();
  assert.equal(f.posts.length,0);assert.equal(f.farm.isConnected,true);assert.equal(f.mounts,0);
});
for(const kind of ['KAFRA','REFINE','CARD_SYNTHESIS'])test(`${kind} uses the same delayed-identity restore seam exactly once`,async()=>{
  const f=setup({identity:null,view:kind,controllerHint:prtController});let mounts=0;
  f.register(kind,{mount:()=>mounts++});f.window.ServiceEntryContext.restore(7);await tick();
  assert.equal(f.posts.length,0);assert.equal(f.farm.isConnected,true);
  f.setIdentity(7);for(let i=0;i<4;i++)f.window.ServiceEntryContext.restore(7);await tick();
  assert.equal(f.posts.length,1);assert.equal(f.posts[0].serviceKind,kind);
  f.document.querySelector('video').dispatchEvent(new Event('ended'));await tick();assert.equal(mounts,1);
});
test('identity timeout stays in the service error page; late identity requires explicit retry',async()=>{
  let expire;const f=setup({identity:null,view:'MERCHANT',controllerHint:prtController,timers:{setTimeout:cb=>{expire=cb;return 1;},clearTimeout:()=>{}}});
  f.window.ServiceEntryContext.restore(7);await tick();assert.equal(f.posts.length,0);
  expire();await tick();assert.equal(f.panels.merchant.dataset.serviceError,'SERVICE_IDENTITY_WAIT_TIMEOUT');
  assert.equal(f.panels.merchant.classList.contains('active'),true);
  assert.equal(f.farm.isConnected,false);assert.equal(f.document.querySelector('#log'),null);
  f.document.querySelector('.service-entry-retry').click();await tick();assert.equal(f.posts.length,0);
  f.setIdentity(7);f.window.ServiceEntryContext.restore(7);await tick();assert.equal(f.posts.length,0);
  f.document.querySelector('.service-entry-retry').click();await tick();assert.equal(f.posts.length,1);
  f.document.querySelector('video').dispatchEvent(new Event('ended'));await tick();assert.equal(f.mounts,1);
});
test('explicit navigation cancels waiting restore so its timeout cannot reopen the old service',async()=>{
  let expire;const f=setup({identity:null,view:'MERCHANT',timers:{setTimeout:cb=>{expire=cb;return 1;},clearTimeout:()=>{}}});
  f.window.ServiceEntryContext.restore(7);f.tabs.quests.click();expire();await tick();
  assert.equal(f.panels.quests.classList.contains('active'),true);
  assert.equal(f.panels.merchant.dataset.serviceError,undefined);assert.equal(f.posts.length,0);
  f.setIdentity(7);f.window.ServiceEntryContext.restore(7);await tick();assert.equal(f.posts.length,0);
});
test('retry after identity timeout reconciles the saved READY receipt without a new command or film',async()=>{
  let expire;const ready={charId:7,action:'service_enter',serviceKind:'MERCHANT',expectedRevision:20,
    commandId:'123e4567-e89b-42d3-a456-426614174000',presentation:'FULL'};
  const f=setup({identity:null,view:'MERCHANT',ready,timers:{setTimeout:cb=>{expire=cb;return 1;},clearTimeout:()=>{}}});
  f.window.ServiceEntryContext.restore(7);expire();await tick();
  f.setIdentity(7);f.window.ServiceEntryContext.restore(7);await tick();assert.equal(f.posts.length,0);
  f.document.querySelector('.service-entry-retry').click();await tick();
  assert.equal(f.mounts,1);assert.equal(f.posts.length,0);
  assert.equal(JSON.parse(f.storage.getItem('service-entry-ready-7')).commandId,ready.commandId);
  assert.equal(f.document.classList.contains('service-entry-film-active'),false);
});
test('character switch and a getter change in the queued microtask cannot restore old service',async()=>{
  const f=setup({identity:null,view:'MERCHANT'});f.window.ServiceEntryContext.restore(7);
  f.setIdentity(7);f.window.ServiceEntryContext.restore(7);f.setIdentity(8);
  f.window.ServiceEntryContext.restore(8);await tick();
  assert.equal(f.posts.length,0);assert.equal(f.mounts,0);assert.equal(f.farm.isConnected,true);
  assert.equal(f.storage.getItem('service-entry-view-7'),'MERCHANT');
});
test('READY pagehide and repeated BFCache pageshow reconcile once with no film or new POST',async()=>{
  const f=setup();f.tabs.merchant.click();await tick();
  f.document.querySelector('video').dispatchEvent(new Event('ended'));await tick();assert.equal(f.mounts,1);
  f.window.dispatchEvent(new Event('pagehide'));const show=new Event('pageshow');show.persisted=true;
  for(let i=0;i<4;i++)f.window.dispatchEvent(show);await tick();
  assert.equal(f.mounts,2);assert.equal(f.posts.length,1);
  assert.equal(f.document.classList.contains('service-entry-film-active'),false);
});
test('Farm is disconnected throughout service; visibility/PA updates cannot redirect; explicit navigation restores same DOM',async()=>{
  const f=setup();f.tabs.merchant.click();f.tabs.merchant.click();await tick();
  assert.equal(f.document.querySelector('#hunt'),null);assert.equal(f.farm.isConnected,false);
  assert.equal(f.window.ServiceEntryContext.query('#log'),f.log);assert.equal(f.posts.length,1);assert.equal(f.mounts,0);
  f.window.ServiceEntryContext.restore(7);f.document.dispatchEvent(new Event('visibilitychange'));await tick();
  assert.equal(f.mounts,0);assert.equal(f.panels.merchant.classList.contains('active'),true);
  f.document.querySelector('video').dispatchEvent(new Event('ended'));await tick();assert.equal(f.mounts,1);
  f.tabs.quests.click();assert.equal(f.document.querySelector('#hunt'),f.farm);assert.equal(f.farm.isConnected,true);
  assert.equal(f.panels.quests.classList.contains('active'),true);assert.equal(f.posts.length,1);
});
test('pagehide detaches presentation only; persisted pageshow restores same receipt without POST',async()=>{
  const f=setup();f.tabs.merchant.click();await tick();f.window.dispatchEvent(new Event('pagehide'));await tick();
  assert.equal(f.mounts,0);assert.equal(f.farm.isConnected,true);assert.ok(f.storage.getItem('service-entry-pending-7'));
  const show=new Event('pageshow');show.persisted=true;f.window.dispatchEvent(show);await tick();
  assert.equal(f.farm.isConnected,false);f.document.querySelector('video').dispatchEvent(new Event('ended'));await tick();
  assert.equal(f.mounts,1);assert.equal(f.posts.length,1);
});

test('closing a ready service leaves the character context and reopens with a new entry',async()=>{
  const f=setup();f.tabs.merchant.click();await tick();
  f.document.querySelector('video').dispatchEvent(new Event('ended'));await tick();
  assert.equal(f.mounts,1);f.window.ServiceEntryContext.close();
  // 12/24 (user): X goes back to the World Tree's seven cards at once; no closed page in between.
  assert.equal(f.panels.quests.classList.contains('active'),true);assert.equal(f.panels.merchant.children.length,0);
  assert.equal(f.document.querySelector('#hunt'),f.farm);assert.equal(f.posts.length,1);
  assert.equal(f.storage.getItem('service-entry-pending-7'),null);
  f.tabs.merchant.click();await tick();assert.equal(f.posts.length,2);
  f.document.querySelector('video').dispatchEvent(new Event('ended'));await tick();
  assert.equal(f.mounts,2);
});
test('300 alternating service clicks and navigation attempts preserve one command and film',async()=>{
  const f=setup();f.tabs.merchant.click();await tick();const film=f.document.querySelector('video');film.currentTime=3;
  for(let i=0;i<100;i++){f.tabs.kafra.click();f.tabs.refine.click();f.tabs.merchant.click();f.tabs.quests.click();}
  await tick();assert.equal(f.posts.length,1);assert.equal(f.mounts,0);assert.equal(film.currentTime,3);
  assert.equal(f.document.querySelector('video'),film);assert.equal(f.panels.merchant.classList.contains('active'),true);
  assert.equal(f.document.querySelector('#hunt'),null);
  for(const kind of ['merchant','refine','kafra'])assert.equal(f.tabs[kind].disabled,true);
  film.dispatchEvent(new Event('ended'));await tick();assert.equal(f.mounts,1);
  for(const kind of ['merchant','refine','kafra'])assert.equal(f.tabs[kind].disabled,false);
});

// G8L-211 push model, view level: READY only after the pushed result; the 90 s no-push timeout is covered in test-service-entry-web.mjs.
test('G8L-211: Merchant stays unmounted until the Native result is pushed; no readback requests',async()=>{
  const requests=[];
  const f=setup({push:()=>null,requestOverride:path=>{requests.push(path);}});
  f.tabs.merchant.click();await tick();
  assert.equal(f.posts.length,1);assert.equal(f.mounts,0);
  assert.equal(f.panels.merchant.dataset.serviceState,'TRANSITION');
  // The transition video ends BEFORE any push: still no mount, still not READY (only the push may finish the entry).
  f.document.querySelector('video').dispatchEvent(new Event('ended'));await tick();
  assert.equal(f.mounts,0);assert.notEqual(f.panels.merchant.dataset.serviceState,'READY');
  assert.deepEqual(requests.filter(path=>/\/controller$|\/snapshot$|\?view=state/.test(path)),[]);
  assert.equal(f.panels.merchant.dataset.serviceError,undefined);
  // The Native result arrives by push: only now does the entry finish.
  f.bus.deliver(f.confirmed(f.posts[0]));await tick();
  f.document.querySelector('video').dispatchEvent(new Event('ended'));await tick();
  assert.equal(f.mounts,1);assert.equal(f.panels.merchant.dataset.serviceState,'READY');assert.equal(f.posts.length,1);
});

test('no pushed position yet: a fresh restore refuses with SERVICE_CONTROLLER_UNAVAILABLE and posts nothing',async()=>{
  const f=setup({view:'MERCHANT'});f.window.ServiceEntryContext.restore(7);await tick();
  assert.equal(f.posts.length,0);assert.equal(f.mounts,0);
  assert.equal(f.panels.merchant.dataset.serviceError,'SERVICE_CONTROLLER_UNAVAILABLE');
});
// G8L-211（使用者 12/29）：人已在世界樹，按下就是服務頁自己的外框，中間沒有遮罩；伺服器確認前整頁鎖住。
const HUB_LIVE={map:'g8l_hub',mode:'PERSISTENT_IDLE',rev:20,owner:'SERVER_AGENT',own:'SERVER_AGENT',resident:true};
function atHub(){
  const f=setup({push:()=>null}),seen={mounts:[],activated:0};f.bus.observe(7,'full',HUB_LIVE);
  f.register('REFINE',{preview:true,close(){},mount:({host,snapshot,pending})=>{seen.mounts.push({snapshot,pending,inert:host.inert});const page=new Element('page');host.append(page);seen.page=page;
    return ()=>{seen.activated++;};}});
  f.host=()=>f.document.querySelector('.service-entry-host');f.cover=()=>f.document.querySelector('.service-entry-transition');
  f.confirm=()=>{f.bus.observe(7,'full',{...HUB_LIVE,rev:21});const row=f.confirmed(f.posts[0]).command;
    f.bus.deliver({command:{...row,receipt:{...row.receipt,targetMap:'g8l_hub',originMap:'g8l_hub',entryMode:'SAME_MAP',travelMode:'ALREADY_NEAR'}}});};
  return {f,seen};
}
test('on the World Tree the press opens the page itself, locked until Native confirms; nothing covers it and nothing but the entry goes out',async()=>{
  const {f,seen}=atHub();f.tabs.refine.click();
  assert.equal(f.host().inert,true,'locked in the same turn as the press');
  for(let i=0;i<8;i++)await Promise.resolve(); // microtasks only: the browser has drawn nothing yet
  assert.equal(f.cover().hidden,true,'no cover');
  assert.deepEqual(seen.mounts,[{snapshot:null,pending:true,inert:true}],'mounted before the next frame, already locked');
  for(let i=0;i<4;i++)await tick();
  assert.equal(f.host().inert,true);assert.equal(f.host()['aria-busy'],'true');assert.equal(seen.activated,0);
  assert.deepEqual(f.posts.map(p=>p.action),['service_enter']);assert.equal(f.document.querySelector('video').hidden,true,'no film');
  assert.equal(f.window.ServiceEntryContext.navigate('quests'),false,'an entry on its way is not left');
  f.confirm();for(let i=0;i<4;i++)await tick();
  assert.equal(seen.activated,1);assert.equal(seen.mounts.length,1,'the same page fills in');assert.equal(seen.page.isConnected,true);
  assert.equal(f.host().inert,false);assert.equal(f.host()['aria-busy'],'false');assert.equal(f.cover().hidden,true);assert.equal(f.posts.length,1);
});
test('refused on the World Tree: the page stays locked under the same frame, which says why and has 重試、返回、×',async()=>{
  const {f}=atHub();f.tabs.refine.click();for(let i=0;i<3;i++)await tick();
  f.bus.deliver({command:{charId:7,commandId:f.posts[0].commandId,action:'service_enter',status:'REJECTED',reasonCode:'SERVICE_ENTRY_COMBAT_RESTRICTED',receipt:null}});for(let i=0;i<4;i++)await tick();
  assert.equal(f.cover().hidden,false);assert.equal(f.host().inert,true,'what is behind cannot be pressed');
  assert.ok(f.cover().classList.contains('svc'));assert.equal(f.cover().querySelector('h2').textContent,'精煉');
  assert.equal(f.cover().querySelector('.service-entry-back').hidden,false);const shut=f.cover().querySelector('.svc-x');assert.equal(shut.disabled,false);
  shut.click();assert.equal(f.cover(),null,'× goes back to the World Tree');assert.equal(f.posts.length,1);
});

// G8L-211（使用者 12/29）：去服務頁這一趟，影片演的時候就把服務頁準備好；3D 世界樹（被服務頁蓋住）不管載多久都不擋「跳過」，影片也不會因此被切掉。
test('service trip: the list is asked for behind the film, 跳過 waits for the page and not for the 3D World Tree, the film is never cut',async()=>{
  const real=globalThis.fetch,asked=[];let answer;
  globalThis.fetch=async url=>{asked.push(String(url));await new Promise(r=>{answer=r;});return new Response('{"rows":1}',{status:200,headers:{'content-type':'application/json'}});};
  try{
    const f=setup({page:{roMapLoadPending:()=>1}});
    f.tabs.quests.click();f.tabs.merchant.click();for(let i=0;i<4;i++)await tick();
    const film=f.document.querySelector('video'),skip=f.document.querySelector('.heimdall-skip');
    assert.equal(film.hidden,false,'the film is on');assert.deepEqual(asked,['/api/merchant?view=state'],'its list is already asked for');
    film.dispatchEvent(new Event('timeupdate'));assert.equal(skip.hidden,true,'the page is not ready: no 跳過');
    answer();for(let i=0;i<6;i++)await tick();
    film.dispatchEvent(new Event('timeupdate'));assert.equal(skip.hidden,false,'the page is ready, the 3D World Tree is not: 跳過');
    assert.equal(film.hidden,false,'arrival and a ready page do not cut the film');assert.equal(f.mounts,0,'nothing opens or plays behind it');
    film.dispatchEvent(new Event('ended'));for(let i=0;i<4;i++)await tick();
    assert.equal(f.mounts,1,'the film is over: the page is open');
    const got=await readResponseJson(()=>{throw Error('asked twice');},'/api/merchant?view=state',{});
    assert.deepEqual(got.data,{rows:1},'the page\'s own first read takes the list that is already here');
    await assert.rejects(readResponseJson(async()=>{throw Error('second read');},'/api/merchant?view=state',{}),/second read/,'once');
  }finally{globalThis.fetch=real;}
});
// The four pages' own controllers, not the helper: each opens on the list asked for during the film and asks for none itself.
for(const [path,file,name,read] of [['/api/merchant?view=state','merchant-ui','MerchantController','refresh'],['/api/kafra','kafra-ui','KafraController','readback'],['/api/refine','refine-session','RefineController','read'],['/api/card_synthesis','card-synthesis-session','CardSynthesisController','read']])
test(`${name}: its opening read takes the list that is already here, its next one asks`,async()=>{
  const real=globalThis.fetch,asked=[],storage={getItem:()=>null,setItem(){},removeItem(){}};
  globalThis.fetch=async url=>{asked.push(String(url));return new Response('{"charId":9,"consistent":false}',{status:200});};
  try{
    const {[name]:Controller}=await import(`../ops/ro-stack/dashboard/${file}.mjs`),page=new Controller({storage,results:{},update(){}});
    await readAhead(globalThis.fetch,path,{});await page[read]();
    assert.deepEqual(asked,[path],'one GET');
    await page[read]();assert.deepEqual(asked,[path,path]);
  }finally{globalThis.fetch=real;}
});
test('service trip: a list the character has moved on from, or one that failed, is not used: the page reads its own',async()=>{
  const real=globalThis.fetch;let status=200;
  globalThis.fetch=async()=>new Response('{"old":true}',{status,headers:{'content-type':'application/json'}});
  const fresh=()=>readResponseJson(async()=>new Response('{"old":false}',{status:200}),'/api/refine',{}).then(got=>got.data.old);
  const bus=stateDelta.StateDelta.createCommandBus({});globalThis.StateDelta={commands:bus};
  try{
    const trip=async before=>{bus.observe(9,'full',{map:'g8l_hub',rev:5});const ahead=serviceAhead('REFINE',9);assert.equal(ahead.pending(),1);ahead.arrived();ahead.arrived();
      for(let i=0;i<6;i++)await tick();assert.equal(ahead.pending(),0);before?.();ahead.opening();return fresh();};
    assert.equal(await trip(),true);
    assert.equal(await trip(()=>bus.observe(9,'delta',{rev:6})),false,'a later revision');
    status=503;assert.equal(await trip(),false,'a failed read');status=200;
    assert.equal(await trip(()=>serviceAhead('KAFRA',9)),false,'another service');
    const clock=Date.now;try{assert.equal(await trip(()=>{Date.now=()=>clock()+29_000;}),true,'29 s old');Date.now=clock;
      assert.equal(await trip(()=>{Date.now=()=>clock()+31_000;}),false,'older than 30 s');}finally{Date.now=clock;}
    const page=globalThis.window=new EventTarget();await import('../ops/ro-stack/dashboard/service-ahead.mjs?with-page');delete globalThis.window;
    assert.equal(await trip(()=>page.dispatchEvent(new Event('native:service'))),false,'pushed contents are newer');
    const own=serviceAhead('AUCTION',9,()=>Promise.reject(Error('offline')));own.arrived();for(let i=0;i<4;i++)await tick();assert.equal(own.pending(),0,'a program that failed does not hide 跳過; the page reports it');
  }finally{globalThis.fetch=real;delete globalThis.StateDelta;}
});
// 使用者 12/29 定案：從野外去任何一種服務，角色一到就開服務頁；3D 世界樹只在背景載，誰都不准等它。這裡的 3D 世界樹永遠載不完。
// 轉蛋（沒有 service_enter、沒有影片）的同一條在 test-g211-service-wait.mjs。
for(const kind of ['MERCHANT','KAFRA','REFINE','CARD_SYNTHESIS','JOB_CHANGE','AUCTION'])for(const skipped of [false,true])
test(`${kind}: the 3D World Tree never finishes, the page still opens ${skipped?'on 跳過':'when the film ends'}; the press goes out first and asks nothing`,async()=>{
  const real=globalThis.fetch,writer=globalThis.stateWriter,sent=[],never=new Promise(()=>{});let mounts=0,files=null;
  globalThis.fetch=async()=>new Response('{}',{status:200,headers:{'content-type':'application/json'}});
  globalThis.stateWriter={token:()=>'t',recoveryScope:()=>({accountId:3,charId:7})};
  try{
    const npcName=kind==='AUCTION'?'G8L_HubAuction':kind==='JOB_CHANGE'?'G8L_HubJobChange':'FixtureService';
    const f=setup({page:{roMapLoadPending:()=>1,roWorldTreeReady:()=>never,roWorldTreeAhead:after=>{files=after;return never;}},
      requestOverride:(path,options)=>{sent.push(`${options?.method??'GET'} ${path}`);},
      push:body=>{f.bus.observe(7,'full',{map:'g8l_hub',mode:'PERSISTENT_IDLE',rev:21,owner:'SERVER_AGENT',own:'SERVER_AGENT',resident:true,job:6,lv:[40,40],skp:0});
        return {command:{charId:7,commandId:body.commandId,action:'service_enter',status:'CONFIRMED',resultingRevision:21,receipt:{operation:'SERVICE_ENTER',status:'CONFIRMED',commandId:body.commandId,
          serviceKind:kind,npcName,targetMap:'g8l_hub',x:126,y:76,travelMode:'TELEPORT',ready:true,resultingRevision:21,
          ...(kind==='JOB_CHANGE'?{jobChange:{policyVersion:'TEST',available:true,currentJob:6,baseLevel:40,jobLevel:40,skillPoint:0,options:[{nextJob:12,displayNameZh:'刺客'}],missing:[],reason:'OK'}}:{})}}};}});
    f.bus.observe(7,'full',{map:'prt_fild08',mode:'AUTO_FARM',rev:20,owner:'SERVER_AGENT',own:'SERVER_AGENT',resident:true,job:6,lv:[40,40],skp:0});
    f.register(kind,{close(){},mount:()=>{mounts++;}});
    f.tabs.quests.click();f.tabs[kind.toLowerCase()].click();await tick();
    assert.deepEqual(sent.slice(0,1),['POST /api/ro/agents/7/ownership/commands'],'the press itself sends the command');assert.equal(f.posts[0].expectedRevision,20);
    assert.ok(files instanceof Promise,'the 3D World Tree is told to wait for the page\'s files');
    for(let i=0;i<10;i++)await tick();
    const film=f.document.querySelector('video'),skip=f.document.querySelector('.heimdall-skip');
    assert.equal(film.hidden,false,'the film is on');assert.equal(mounts,0);
    film.dispatchEvent(new Event('timeupdate'));assert.equal(skip.hidden,false,'arrived and ready: 跳過');
    if(skipped)skip.click();else film.dispatchEvent(new Event('ended'));
    for(let i=0;i<6;i++)await tick();
    assert.equal(mounts,1,'the page is open');assert.equal(film.hidden,true,'no last frame left standing');
    assert.equal(f.panels[kind.toLowerCase()].dataset.serviceState,'READY');
  }finally{globalThis.fetch=real;globalThis.stateWriter=writer;}
});
test('a pushed revision the server no longer has: it is asked for once and a new command goes out; any other refusal is shown',async()=>{
  for(const [message,posts] of [['stale_revision',2],['agent_not_owner',1]]){
    const sent=[];
    const f=setup({requestOverride:(path,options)=>{sent.push(options?JSON.parse(options.body):path);
      if(options&&sent.filter(row=>row.commandId).length===1)throw Object.assign(Error(message),{status:409,data:{error:message,admission:'refused'},payload:{error:message,admission:'refused'}});}});
    f.bus.observe(7,'full',{map:'prt_fild08',mode:'AUTO_FARM',rev:12,owner:'SERVER_AGENT',own:'SERVER_AGENT',resident:true});
    f.tabs.merchant.click();for(let i=0;i<6;i++)await tick();
    const bodies=sent.filter(row=>row.commandId);
    assert.equal(bodies.length,posts,message);assert.equal(bodies[0].expectedRevision,12);
    if(posts===1){assert.equal(f.panels.merchant.dataset.serviceError,message);continue;}
    assert.deepEqual(sent.filter(row=>typeof row==='string'),['/api/ro/agents/7/ownership']);assert.equal(bodies[1].expectedRevision,20);assert.notEqual(bodies[1].commandId,bodies[0].commandId);
    f.document.querySelector('video').dispatchEvent(new Event('ended'));for(let i=0;i<4;i++)await tick();assert.equal(f.mounts,1);
  }
});
test('a failed service to release, or a job change whose account is not known yet: the ownership is asked for first',async()=>{
  for(const [kind,mode] of [['MERCHANT','SERVICE_FAILED'],['JOB_CHANGE','AUTO_FARM']]){
    const sent=[],f=setup({requestOverride:(path,options)=>{sent.push(`${options?.method??'GET'} ${path}`);}});
    f.bus.observe(7,'full',{map:'prt_fild08',mode,rev:20,owner:'SERVER_AGENT',own:'SERVER_AGENT',resident:true});
    if(kind!=='MERCHANT')f.register(kind,{close(){},mount(){}});
    f.tabs[kind.toLowerCase()].click();await tick();
    assert.equal(sent[0],'GET /api/ro/agents/7/ownership',kind);
  }
});
test('a service that was left keeps no list for another way in; one whose film failed opens with its list',async()=>{
  const real=globalThis.fetch;
  globalThis.fetch=async()=>new Response('{"old":true}',{status:200,headers:{'content-type':'application/json'}});
  const fresh=()=>readResponseJson(async()=>new Response('{"old":false}',{status:200}),'/api/merchant?view=state',{}).then(got=>got.data.old);
  try{
    for(const how of ['open','left','failed']){
      const f=setup();
      f.tabs.quests.click();f.tabs.merchant.click();for(let i=0;i<4;i++)await tick();
      f.document.querySelector('video').dispatchEvent(new Event(how==='failed'?'error':'ended'));for(let i=0;i<4;i++)await tick();
      assert.equal(f.panels.merchant.dataset.serviceState,'READY',how);
      if(how==='left')f.tabs.quests.click();
      assert.equal(await fresh(),how!=='left',how);
    }
  }finally{globalThis.fetch=real;}
});
