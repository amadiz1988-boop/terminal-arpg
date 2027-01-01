import assert from 'node:assert/strict';import {join} from 'node:path';import test from 'node:test';
import vm from 'node:vm';import fs from 'node:fs';import {createHash} from 'node:crypto';
// node --experimental-vm-modules check-hunt-release.mjs <dashboard> [overlay-dashboard]
const [, ,base,overlay]=process.argv;
const hash=s=>createHash('sha256').update(s).digest('hex');
function get(f){
 const p=overlay&&join(overlay,f);
 return fs.readFileSync(p&&fs.existsSync(p)?p:join(base,f),'utf8');
}
test('player entry pins actual module and script bytes',()=>{
 for(const f of ['app.js','odin-eye-post.js','hunt-settings.js']){
  const key='/'+f+'?v='+hash(get(f)).slice(0,16);
  assert.ok(get('index.html').includes('src="'+key+'"'),f+' entry pin mismatch');
 }
 new vm.Script(get('odin-eye-post.js'));
});
const el=()=>({dataset:{},style:{},children:[],hidden:false,setAttribute(k,v){this[k]=v},append(...ns){for(const n of ns){this.children.push(n);n.parentNode=this}},after(n){this.parentNode.children.splice(1,0,n);n.parentNode=this}});
const panel=el(),win=el(),supply=el(),bar=el(),doc={createElement:el},st={};win.dataset.subtabGroup='monitor';supply.dataset.subtabGroup='settings';supply.hidden=true;panel.append(win,supply);
const buttons=['monitor','settings'].map(subtab=>({...el(),dataset:{subtab},classList:{toggle(){}}}));
bar.closest=()=>panel;bar.querySelectorAll=()=>buttons;panel.querySelectorAll=sel=>{if(sel!==':scope > [data-subtab-group]')throw Error();return panel.children.filter(e=>e.dataset.subtabGroup)};
const post=get('odin-eye-post.js'),tabs=get('panel-subtabs.js');
const sim=vm.createContext({win,doc,st,statsOf:()=>({offsetHeight:350}),log:{},maxRows:40,bar});

const battle=post.slice(post.indexOf('function showBattle()'),post.indexOf('// 已崩碎片'))+tabs.slice(tabs.indexOf('function select('),tabs.indexOf('function reset('));
vm.runInContext(battle,sim);
test('eye full before/after selection; repeated switches and no duplicate battle',()=>{
 for(const mode of ['monitor','settings']){
  panel.children=[win,supply];st.battle=null;sim.select(bar,mode);sim.showBattle();sim.showBattle();
  assert.equal(panel.children.length,3);const box=panel.children[1];assert.equal(box.hidden,mode==='settings');
  for(const tab of ['settings','monitor','settings']){
   sim.select(bar,tab);assert.equal(box.hidden,tab==='settings');assert.equal(supply.hidden,tab!=='settings');
  }
 }
});
const html=get('index.html'),map=JSON.parse(html.match(/<script type="importmap"[^>]*>([\s\S]*?)<\/script>/)[1]).imports;
function node(){
 const e=Object.assign(new EventTarget(),{dataset:{},isConnected:true,innerHTML:'',querySelector:()=>null,querySelectorAll:()=>[],remove(){},replaceChildren(){this.innerHTML=''}});
 e.click=d=>{const event=new Event('click');e.closest=()=>({dataset:d});e.dispatchEvent(event)};
 return e;
}
async function setup(){
 const root=node(),w=new EventTarget(),requests=[],jobs=[],cache=new Map();
 const sheets=new Set(),tag=new EventTarget(),doc=Object.assign(new EventTarget(),{
  readyState:'interactive',querySelector:sel=>{assert.equal(sel,'script[type="module"][src^="/hunt-settings.js?v="]');return tag},
  createElement:node,body:{append(s){sheets.add(s);s.remove=()=>sheets.delete(s)}}
 });
 const ctx=vm.createContext({window:w,Event,AbortController,console,URL,structuredClone,document:doc,CommandTracking:{readClassicAsset:async()=>null},$:()=>root,fetch(){throw Error('network forbidden')}});
 function mod(s,m){
  const f=new URL(s,m?.identifier??'https://local/').pathname;
  if(cache.has(f))return cache.get(f);
  const src=get(f.slice(1));assert.equal(map[f],f+'?v='+hash(src).slice(0,16));
  const o=new vm.SourceTextModule(src,{identifier:'https://local'+f,context:ctx});cache.set(f,o);return o;
 }
 const h=mod('./hunt-settings.js');await h.link(mod);await h.evaluate();
 const config=cache.get('/config-schema.mjs').namespace.defaultCanonicalConfig(7);
 const payload={config,execution:{applied:true,capabilities:{'supply.weightTriggerPercent':'SUPPORTED','combat.huntSafety':'SUPPORTED'}}};
 const module=w.GhostIslandHuntSettings;delete w.GhostIslandHuntSettings;
 const adapter={getConfig:scope=>new Promise(resolve=>requests.push({resolve,scope})),putConfig:body=>new Promise(resolve=>jobs.push({body,resolve}))};
 const loads=[];
 function ready(){w.GhostIslandHuntSettings={unmount:module.unmount,mount:(r,o)=>loads.push(module.mount(r,{...o,adapter}))};w.dispatchEvent(new Event('ghost-island-hunt-settings-ready'))}
 const app=get('app.js');
 ctx.lastState={character:{charId:1},derived:{}};ctx.skillTreeData=null;ctx.huntBuffIcon={};ctx.finiteNumber=Number.isFinite;
 ctx.stateStreamSession={generation:()=>ctx.gen,isTaken:()=>ctx.stale};ctx.gen=1;
 vm.runInContext(app.slice(app.indexOf('let classicAuthEpoch'),app.indexOf('function beginClassicAuthIntent'))+app.slice(app.indexOf('let configEditorMount'),app.indexOf('// G8L-112: prod mobile-nav')),ctx);
 const mount=(id=1)=>{ctx.lastState.character.charId=id;ctx.mountCharacterConfigEditor(id)};
 const done=async(i,data=payload)=>{requests[i].resolve(data);await loads[i]};
 const expire=()=>vm.runInContext('classicAuthLifetime.abort();classicAuthLifetime=new AbortController();classicAuthEpoch++',ctx);
 return {root,ready,requests,jobs,ctx,mount,done,expire,tag,sheets,doc,w};
}
test('expired initial scope, detached root, readiness and duplicate pushes',async()=>{
 const a=await setup();a.ctx.stale=true;a.mount();a.ctx.stale=false;a.root.isConnected=false;a.mount();a.root.isConnected=true;
 a.mount();a.mount();a.ctx.gen++;a.ready();assert.equal(a.requests.length,0);
 a.mount();a.mount();assert.equal(a.requests.length,1);await a.done(0);a.mount();
 assert.match(a.root.innerHTML,/data-tab="combat"/);assert.equal(a.requests.length,1);
});
test('late response cannot overwrite fresh same-character editor',async()=>{
 const a=await setup();a.ready();a.mount();a.expire();a.mount();a.mount();
 assert.equal(a.requests.length,2);assert(a.requests[0].scope.signal.aborted);await a.done(1);
 const html=a.root.innerHTML;await a.done(0,{});assert.equal(a.root.innerHTML,html);
});
function edit(a){
 const step=a.root.innerHTML.match(/data-step="(\d+)" data-k="([^"]+)" data-min="(\d+)" data-max="(\d+)"/);
 assert(step);const [,delta,k,min,max]=step;a.root.click({step:delta,k,min,max});assert.match(a.root.innerHTML,/尚未儲存/);
}
test('dirty same-role editor stays editable, no duplicate reads or writes, switch isolates draft',async()=>{
 const a=await setup();a.ready();a.mount();await a.done(0);edit(a);const dirty=a.root.innerHTML;a.mount();assert.equal(a.root.innerHTML,dirty);
 a.expire();a.mount();assert.match(a.root.innerHTML,/已保留尚未儲存/);assert.equal(a.requests.length,1);
 const restored=a.root.innerHTML;edit(a);assert.notEqual(a.root.innerHTML,restored);assert.equal(a.jobs.length,0);a.mount(2);assert.equal(a.requests.length,2);await a.done(1);
 assert.doesNotMatch(a.root.innerHTML,/尚未儲存/);
});

test('save uses original revision; scope loss neither retries nor replays late success',async()=>{
 const a=await setup();a.ready();a.mount();await a.done(0);edit(a);a.expire();a.mount();
 a.root.click({save:''});assert.equal(a.jobs.length,1);assert.equal(a.jobs[0].body.expectedRevision,7);
 a.expire();a.mount();a.root.click({save:''});a.mount();assert.equal(a.jobs.length,1);assert.equal(a.requests.length,1);
 assert.match(a.root.innerHTML,/設定結果未定/);a.jobs[0].resolve({config:a.jobs[0].body.config});
 await new Promise(r=>setImmediate(r));assert.match(a.root.innerHTML,/設定結果未定/);
});
test('late module ready after account scope replacement only mounts latest character once',async()=>{
 const a=await setup();a.mount();a.expire();a.mount(2);a.mount(2);a.ready();
 assert.equal(a.requests.length,1);await a.done(0);assert.match(a.root.innerHTML,/data-tab="combat"/);
});
test('switch clears dirty editor and sheet before showing game even while module is absent',async()=>{
 const body=get('app.js').split('async function enterGameUnguarded(')[1];
 assert(body.indexOf('clearOtherCharacterEditor(gameEntryBootstrap?.character?.charId)')>=0);
 assert(body.indexOf('clearOtherCharacterEditor(')<body.indexOf("show($('#game'))"));
 const a=await setup();a.ready();a.mount();await a.done(0);edit(a);
 assert.equal(a.sheets.size,1);const sheet=[...a.sheets][0];sheet.innerHTML='old sheet';
 a.ctx.clearOtherCharacterEditor(1);assert.match(a.root.innerHTML,/尚未儲存/);assert.equal(a.sheets.size,1);
 delete a.w.GhostIslandHuntSettings;
 a.ctx.clearOtherCharacterEditor(2);
 assert.equal(a.sheets.size,0);assert(a.requests[0].scope.signal.aborted);
 assert.match(a.root.innerHTML,/正在讀取狩獵設定/);assert.doesNotMatch(a.root.innerHTML,/data-save|尚未儲存/);
 a.root.click({save:''});a.mount(2);a.mount(2);assert.equal(a.requests.length,1);assert.equal(a.jobs.length,0);
 a.ready();assert.equal(a.requests.length,2);await a.done(1);assert.doesNotMatch(a.root.innerHTML,/尚未儲存/);
});
test('module failure is visible before or after app; stale ready is inert, valid scope mounts once',async()=>{
 const css=get('hunt-settings.css');
 assert(css.includes("#configEditor:not([data-hunt-settings-mounted='true'])")&&css.includes('#configEditor:empty'));
 for(const early of [false,true]){
  const a=await setup();if(early)a.doc.dispatchEvent(new Event('DOMContentLoaded'));
  a.mount();if(!early)a.tag.dispatchEvent(new Event('error'));a.mount();
  assert.equal(a.root.dataset.huntSettingsMounted,'true');
  assert.match(a.root.innerHTML,/role="alert">狩獵設定載入失敗，請重新整理/);
  assert.equal(a.requests.length,0);assert.equal(a.jobs.length,0);
  if(early)a.ctx.gen++;
  a.ready();assert.equal(a.requests.length,early?0:1);
  a.mount();a.mount();a.ready();assert.equal(a.requests.length,1);await a.done(0);
  a.doc.dispatchEvent(new Event('DOMContentLoaded'));assert.match(a.root.innerHTML,/data-tab="combat"/);
  assert.equal(a.jobs.length,0);
 }
});


// native:reenter has no character payload. Use the current context and the instance lifetime.
const reenter=a=>a.w.dispatchEvent(new Event('native:reenter'));
async function failRead(a,i=0){
 a.requests[i].resolve(Promise.reject(new Error('offline dropped GET')));
 await new Promise(r=>setImmediate(r));
 assert.match(a.root.innerHTML,/設定讀取失敗/);
}
test('reenter: one GET after initial failure, repeated events while busy and after success do nothing',async()=>{
 const a=await setup();a.ready();a.mount();assert.equal(a.requests.length,1);
 await failRead(a);a.mount();assert.equal(a.requests.length,1);
 reenter(a);reenter(a);assert.equal(a.requests.length,2);
 assert.match(a.root.innerHTML,/正在讀取角色設定/);
 await a.done(1);await new Promise(r=>setImmediate(r));assert.match(a.root.innerHTML,/data-tab="combat"/);
 reenter(a);assert.equal(a.requests.length,2);assert.equal(a.jobs.length,0);
});
test('reenter: second failure is terminal for this instance',async()=>{
 const a=await setup();a.ready();a.mount();await failRead(a);reenter(a);await failRead(a,1);
 reenter(a);reenter(a);a.mount();assert.equal(a.requests.length,2);assert.equal(a.jobs.length,0);
});
test('reenter: wrong character, stale scope, disconnected and disposed instance never read or submit',async()=>{
 for(const invalidate of [a=>a.ctx.lastState.character.charId=2,a=>a.ctx.gen++,a=>a.root.isConnected=false,a=>a.expire(),a=>a.w.dispatchEvent(new Event('pagehide')),a=>a.ctx.clearOtherCharacterEditor(2)]){
  const a=await setup();a.ready();a.mount();await failRead(a);invalidate(a);reenter(a);
  assert.equal(a.requests.length,1);assert.equal(a.jobs.length,0);
 }
});
test('reenter: loaded view, unsaved edits and pending save remain intact',async()=>{
 const a=await setup();a.ready();a.mount();await a.done(0);reenter(a);edit(a);
 const dirty=a.root.innerHTML;reenter(a);assert.equal(a.root.innerHTML,dirty);assert.equal(a.jobs.length,0);
 a.root.click({save:''});const pending=a.root.innerHTML;reenter(a);reenter(a);
 assert.equal(a.requests.length,1);assert.equal(a.jobs.length,1);assert.equal(a.root.innerHTML,pending);
});
test('reenter: late result from disposed retry cannot overwrite new character',async()=>{
 const a=await setup();a.ready();a.mount();await failRead(a);reenter(a);a.mount(2);
 assert.equal(a.requests.length,3);assert(a.requests[1].scope.signal.aborted);
 a.requests[2].resolve({config:null});await new Promise(r=>setImmediate(r));const newer=a.root.innerHTML;
 a.requests[1].resolve({config:null,farmWarnings:['stale']});await new Promise(r=>setImmediate(r));
 assert.match(newer,/data-tab="combat"/);assert.equal(a.root.innerHTML,newer);assert.equal(a.jobs.length,0);
});

test('reenter during initial GET: wait for failure, recover once, never save',async()=>{
 const a=await setup();a.ready();a.mount();reenter(a);reenter(a);assert.equal(a.requests.length,1);
 a.requests[0].resolve(Promise.reject(new Error('drop')));await new Promise(r=>setImmediate(r));
 assert.equal(a.requests.length,2);await a.done(1);await new Promise(r=>setImmediate(r));reenter(a);assert.equal(a.requests.length,2);
 assert.match(a.root.innerHTML,/data-tab="combat"/);assert.equal(a.jobs.length,0);
});

