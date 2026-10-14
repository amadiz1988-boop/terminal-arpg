// DOM lifecycle simulation, not Browser/UI acceptance.
import test from 'node:test';
import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
import {runInNewContext} from 'node:vm';
import {ServiceEntrySession} from '../ops/ro-stack/dashboard/service-entry-session.mjs';
import {createServiceMedia} from '../ops/ro-stack/dashboard/service-entry-heimdall.mjs';
import {serviceEntryMessage} from '../ops/ro-stack/dashboard/service-entry-messages.mjs';
import {WORLD_TREE_SERVICES, WORLD_TREE_ENTRY_KINDS} from '../ops/ro-stack/dashboard/world-tree/registry.generated.mjs';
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
function setup({identity=7,view=null,pending=null,ready=null,timers={setTimeout,clearTimeout},requestOverride=null,data=new Map()}={}){
  const document=new Element('document'),window=new EventTarget(),posts=[];
  document.body=document;
  const storage={getItem:k=>data.get(k)||null,setItem:(k,v)=>data.set(k,v),removeItem:k=>data.delete(k)};
  document.createElement=tag=>new Element(tag);document.createComment=()=>new Element('comment');
  const farm=new Element('section');farm.id='hunt';farm.className='panel active';const log=new Element('div');log.id='log';farm.append(log);document.append(farm);
  const panels={},tabs={};
  for(const kind of ['hunt','merchant','refine','kafra','card_synthesis','quests']){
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
  let entryBody;
  class Session extends ServiceEntrySession{
    constructor({update}){super({update,storage,newId:()=> '123e4567-e89b-42d3-a456-426614174000',request:async(p,o)=>{
      if(requestOverride){const value=await requestOverride(p,o);if(value!==undefined)return value;}
      if(o){entryBody=JSON.parse(o.body);posts.push(entryBody);return {};}
      if(p.endsWith('/ownership'))return {ownership:{charId:7,owner:'SERVER_AGENT',ownershipState:'SERVER_AGENT',agentEnabled:true,revision:20}};
      if(p.endsWith('/controller'))return {charId:7,available:true,controller:'SERVER_AGENT',ownershipState:'SERVER_AGENT',agentEnabled:true,revision:21,liveStatus:{fresh:true,resident:true,revision:21,map:'prt_in',x:126,y:76}};
      if(p.includes('/commands/')){const body=entryBody??JSON.parse(storage.getItem('service-entry-pending-7')??storage.getItem('service-entry-ready-7'));
        return {command:{charId:7,commandId:body.commandId,action:'service_enter',status:'CONFIRMED',resultingRevision:21,receipt:{operation:'SERVICE_ENTER',status:'CONFIRMED',commandId:body.commandId,serviceKind:body.serviceKind,npcName:'Tool Dealer',targetMap:'prt_in',x:126,y:76,travelMode:'TELEPORT',ready:true,resultingRevision:21}}};}
      return snapshot;
    }});}
  }
  const register=runInNewContext(`${source}\nregisterServiceEntry`,{document,window,sessionStorage:storage,ServiceEntrySession:Session,createServiceMedia,serviceEntryMessage,teleportLock,queueMicrotask,Number,Promise,Map,Error,Object,...timers,WORLD_TREE_SERVICES,WORLD_TREE_ENTRY_KINDS});
  let mounts=0,closed=0;
  register('MERCHANT',{close:()=>closed++,mount:({host,isCurrent})=>{assert.equal(isCurrent(),true);const scene=new Element('scene');host.append(scene);mounts++;}});
  return {document,window,farm,log,panels,tabs,storage,posts,register,setIdentity:id=>{identity=id;},get mounts(){return mounts;},get closed(){return closed;}};
}

test('G8L-227 F2 Medium: three failed receipt checks survive navigation but reload resets the budget',async()=>{
  const data=new Map();let checks=0;
  const requestOverride=path=>{if(path.includes('/commands/')){checks++;throw Error('NETWORK_DOWN');}};
  const f=setup({data,requestOverride});
  f.tabs.quests.click();f.tabs.merchant.click();await tick();
  f.document.querySelector('video').dispatchEvent(new Event('ended'));await tick();
  for(let i=0;i<2;i++){
    f.document.querySelector('.service-entry-retry').click();await tick();
    f.document.querySelector('video').dispatchEvent(new Event('ended'));await tick();
  }
  assert.equal(checks,3);assert.equal(f.posts.length,1);
  assert.equal(f.document.querySelector('.service-entry-retry').hidden,true);
  f.document.querySelector('.service-entry-back').click();f.tabs.hunt.click();
  f.tabs.merchant.click();await tick();
  assert.equal(checks,3);assert.equal(f.posts.length,1);
  assert.equal(f.document.querySelector('.service-entry-retry').hidden,true);
  f.document.querySelector('.service-entry-retry').click();await tick();assert.equal(checks,3);
  const reloaded=setup({data,requestOverride});reloaded.tabs.merchant.click();await tick();
  reloaded.document.querySelector('video').dispatchEvent(new Event('ended'));await tick();
  assert.equal(checks,4);assert.equal(reloaded.posts.length,0);
  assert.equal(reloaded.document.querySelector('.service-entry-retry').hidden,false);
  assert.equal(JSON.parse(f.storage.getItem('service-entry-pending-7')).commandId,'123e4567-e89b-42d3-a456-426614174000');
});

for(const reason of ['SERVICE_ENTRY_COMBAT_RESTRICTED','SERVICE_ENTRY_DUEL_RESTRICTED','SERVICE_ENTRY_PK_RESTRICTED'])
test(`G8L-227 Medium: repeated ${reason} refusals leave the failure budget available`,async()=>{
  let rejected=true;
  const f=setup({requestOverride:path=>rejected&&path.includes('/commands/')?{command:{charId:7,
    commandId:'123e4567-e89b-42d3-a456-426614174000',action:'service_enter',status:'REJECTED',reasonCode:reason}}:undefined});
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
  const f=setup({data});await tick();
  assert.equal(f.posts.length,1);
  f.document.querySelector('video').dispatchEvent(new Event('ended'));await tick();
  assert.equal(f.mounts,1);assert.equal(f.storage.getItem('service-entry-failures-7-MERCHANT'),null);
  f.window.ServiceEntryContext.close();f.document.querySelector('.service-entry-back').click();
  assert.equal(f.panels.quests.classList.contains('active'),true);
});

test('G8L-227 Medium: success resets the budget before another three failures',async()=>{
  let reject=true,calls=0;
  const f=setup({requestOverride:path=>{if(path.endsWith('/ownership')){calls++;if(reject)return {ownership:{charId:7,owner:'CLIENT'}};}}});
  f.tabs.merchant.click();await tick();f.document.querySelector('.service-entry-retry').click();await tick();
  assert.equal(calls,2);reject=false;f.document.querySelector('.service-entry-retry').click();await tick();
  f.document.querySelector('video').dispatchEvent(new Event('ended'));await tick();assert.equal(f.mounts,1);
  f.document.querySelector('.service-entry-back').click();reject=true;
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
    assert.equal(f.panels[origin].classList.contains('active'),true);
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
  const f=setup();f.register('MERCHANT',{mount:()=>{throw Error('MOUNT_FAILED');}});
  f.tabs.merchant.click();
  for(let i=0;i<3;i++){
    await tick();f.document.querySelector('video').dispatchEvent(new Event('ended'));await tick();
    assert.equal(f.panels.merchant.dataset.serviceError,'MOUNT_FAILED');
    assert.equal(f.document.querySelector('.service-entry-retry').hidden,i===2);
    if(i<2)f.document.querySelector('.service-entry-retry').click();
  }
  assert.equal(f.posts.length,3);assert.equal(f.document.querySelector('.service-entry-retry').hidden,true);
  f.document.querySelector('.service-entry-back').click();f.tabs.merchant.click();await tick();
  assert.equal(f.posts.length,3);assert.equal(f.document.querySelector('.service-entry-retry').hidden,true);
});

for(const phase of ['mount','activate'])test(`G8L-227 R1 F2: local preview ${phase} failure counts once and remounts on retry`,async()=>{
  const controller={charId:7,available:true,controller:'SERVER_AGENT',ownershipState:'SERVER_AGENT',agentEnabled:true,revision:21,
    liveStatus:{fresh:true,resident:true,revision:21,map:'g8l_hub',x:126,y:76}};
  const f=setup({requestOverride:path=>{
    if(path.endsWith('/controller'))return controller;
    if(path.includes('/commands/'))return {command:{charId:7,commandId:'123e4567-e89b-42d3-a456-426614174000',action:'service_enter',status:'CONFIRMED',resultingRevision:21,
      receipt:{operation:'SERVICE_ENTER',status:'CONFIRMED',commandId:'123e4567-e89b-42d3-a456-426614174000',serviceKind:'MERCHANT',npcName:'Tool Dealer',targetMap:'g8l_hub',x:126,y:76,
        travelMode:'ALREADY_NEAR',entryMode:'SAME_MAP',originMap:'g8l_hub',ready:true,resultingRevision:21}}};
    if(path.startsWith('/api/merchant'))return {charId:7,revision:21,map:'g8l_hub',consistent:true,available:true,
      shops:[{npcName:'Tool Dealer',targetMap:'g8l_hub'}],services:[{npcName:'Tool Dealer',targetMap:'g8l_hub'}],service:{npc:'Tool Dealer',map:'g8l_hub'}};
  }});
  f.window.getServiceEntryController=()=>controller;
  let mounts=0;
  f.register('MERCHANT',{preview:true,mount:()=>{
    mounts++;
    if(phase==='mount')throw Error('PREVIEW_FAILED');
    return ()=>{throw Error('PREVIEW_FAILED');};
  }});
  f.tabs.merchant.click();
  for(let attempt=1;attempt<=3;attempt++){
    await tick();await tick();
    assert.equal(f.panels.merchant.dataset.serviceState,'ERROR');
    assert.equal(mounts,attempt);assert.equal(f.posts.length,attempt);
    assert.equal(f.document.querySelector('.service-entry-retry').hidden,attempt===3);
    f.document.querySelector('.service-entry-retry').click();
  }
  await tick();assert.equal(mounts,3);assert.equal(f.posts.length,3);
});

for(const origin of ['quests','hunt'])test(`G8L-227 F3: error back restores ${origin} and the retained Farm DOM`,async()=>{
  const f=setup({requestOverride:path=>path.endsWith('/ownership')?{ownership:{charId:7,owner:'CLIENT'}}:undefined});
  f.tabs[origin].click();f.tabs.merchant.click();await tick();
  assert.equal(f.panels.merchant.dataset.serviceState,'ERROR');
  f.document.querySelector('.service-entry-back').click();
  assert.equal(f.panels[origin].classList.contains('active'),true);
  assert.equal(f.document.querySelector('#hunt'),f.farm);
  assert.equal(f.storage.getItem('service-entry-view-7'),null);
});

for(const origin of ['quests','hunt'])test(`G8L-227 R2 F3: reload preserves the error return to ${origin}`,async()=>{
  const data=new Map(),requestOverride=path=>path.endsWith('/ownership')?{ownership:{charId:7,owner:'CLIENT'}}:undefined;
  const original=setup({data,requestOverride});
  original.tabs[origin].click();original.tabs.merchant.click();await tick();
  assert.deepEqual(JSON.parse(original.storage.getItem('service-entry-view-7')),{kind:'MERCHANT',sourceTab:origin});
  original.window.dispatchEvent(new Event('pagehide'));
  const restored=setup({data,requestOverride});await tick();
  assert.equal(restored.panels.merchant.dataset.serviceState,'ERROR');
  assert.equal(restored.document.querySelector('.service-entry-back').textContent,origin==='quests'?'返回世界樹':'返回上一頁');
  restored.document.querySelector('.service-entry-back').click();
  assert.equal(restored.panels[origin].classList.contains('active'),true);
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
  restored.document.querySelector('.service-entry-back').click();
  assert.equal(restored.panels.quests.classList.contains('active'),true);
  assert.equal(restored.storage.getItem('service-entry-view-7'),null);
});

test('G8L-227 F3: switching services retains the immediately previous service screen',async()=>{
  const f=setup({requestOverride:path=>path.endsWith('/ownership')?{ownership:{charId:7,owner:'CLIENT'}}:undefined});
  f.register('KAFRA',{mount:()=>{throw Error('unexpected mount');}});
  f.tabs.quests.click();f.tabs.merchant.click();await tick();f.tabs.kafra.click();await tick();
  f.document.querySelector('.service-entry-back').click();await tick();
  assert.equal(f.panels.merchant.classList.contains('active'),true);
  assert.equal(f.panels.quests.classList.contains('active'),false);
});

for(const reason of ['SERVICE_ENTRY_DUEL_RESTRICTED','SERVICE_ENTRY_PK_RESTRICTED'])test(`G8L-227 F3: ${reason} keeps a working return to World Tree`,async()=>{
  const f=setup({requestOverride:path=>path.includes('/commands/')?{command:{charId:7,commandId:'123e4567-e89b-42d3-a456-426614174000',action:'service_enter',status:'REJECTED',reasonCode:reason}}:undefined});
  f.tabs.quests.click();f.tabs.merchant.click();await tick();
  f.document.querySelector('video').dispatchEvent(new Event('ended'));await tick();
  assert.equal(f.panels.merchant.dataset.serviceError,reason);
  assert.equal(f.document.querySelector('.service-entry-retry').hidden,true);
  f.document.querySelector('.service-entry-back').click();
  assert.equal(f.panels.quests.classList.contains('active'),true);
});
test('bootstrap render waits until authoritative getter matches before restoring persisted Merchant once',async()=>{
  const f=setup({identity:null,view:'MERCHANT'});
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
  const f=setup({identity:null,view:kind});let mounts=0;
  f.register(kind,{mount:()=>mounts++});f.window.ServiceEntryContext.restore(7);await tick();
  assert.equal(f.posts.length,0);assert.equal(f.farm.isConnected,true);
  f.setIdentity(7);for(let i=0;i<4;i++)f.window.ServiceEntryContext.restore(7);await tick();
  assert.equal(f.posts.length,1);assert.equal(f.posts[0].serviceKind,kind);
  f.document.querySelector('video').dispatchEvent(new Event('ended'));await tick();assert.equal(mounts,1);
});
test('identity timeout stays in the service error page; late identity requires explicit retry',async()=>{
  let expire;const f=setup({identity:null,view:'MERCHANT',timers:{setTimeout:cb=>{expire=cb;return 1;},clearTimeout:()=>{}}});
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
  assert.equal(f.panels.merchant.dataset.serviceState,'CLOSED');
  assert.equal(f.document.querySelector('#hunt'),null);assert.equal(f.posts.length,1);
  assert.equal(f.storage.getItem('service-entry-pending-7'),null);
  assert.match(f.document.querySelector('.service-entry-status').textContent,/角色保留/);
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
