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
function setup({identity=7,view=null,pending=null,ready=null,timers={setTimeout,clearTimeout}}={}){
  const document=new Element('document'),window=new EventTarget(),data=new Map(),posts=[];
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
