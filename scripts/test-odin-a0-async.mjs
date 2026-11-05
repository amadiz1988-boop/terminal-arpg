import assert from 'node:assert/strict';
import test from 'node:test';
import { createOdinCombatView } from '../ops/ro-stack/dashboard/odin-combat-view.mjs';
import { createCombatTimeline } from '../ops/ro-stack/dashboard/combat-timeline.mjs';
import { createCombatActProfile } from '../ops/ro-stack/dashboard/combat-act-profile.mjs';
import { appearanceCase, composeA0, rawLoaderCase, deferred, runAppStatePush, until } from './fixtures/odin-a0-case.mjs';
import * as odinA0 from '../ops/ro-stack/dashboard/odin-a0-combat.mjs';
import { createHash } from 'node:crypto';
import { registerHooks } from 'node:module';
import { createLookAssets } from '../ops/ro-stack/dashboard/ro-look-assets.mjs';
import { atMs, item } from './fixtures/g285-combat-frame.mjs';
import { numbers, page, settle } from './fixtures/odin-combat-page.mjs';

const look={job:0,hair:0,weapon:0,shield:0,headBottom:0,headTop:0,headMid:0,hairColor:0,clothesColor:0,robe:0,sex:1,body:0};
for(const dependency of ['worker','adoption','heads','palettes'])for(const timing of ['ready','later-start','midflight','failed'])
  test(`M58 real raw loader ${dependency} ${timing}: timeline paint obeys base readiness`,{timeout:15000},async t => {
    const canvas=Object.getOwnPropertyDescriptor(globalThis,'OffscreenCanvas');
    Object.defineProperty(globalThis,'OffscreenCanvas',{configurable:true,value:class{getContext(){return {drawImage(){}};}}});
    t.after(() => {if(canvas)Object.defineProperty(globalThis,'OffscreenCanvas',canvas);else delete globalThis.OffscreenCanvas;});
    const gate=deferred(),assets=rawLoaderCase({dependency,gate:gate.promise}),frames=[];
    let current=timing==='later-start'?null:look,now=1000,fallback=0,paints=0;
    const ctx={save(){},restore(){},transform(){},drawImage(){paints++;}};
    const timeline=createCombatTimeline({clock:{now:() => now,requestFrame:fn => frames.push(fn)},profile:createCombatActProfile({lookOf:() => look,weaponTypeOf:() => 0})});
    const view=createOdinCombatView({timeline,identity:() => ({charId:1,heroId:1,session:'raw'}),now:() => now,loadMonsters:async () => ({monsters:{}}),heroOptions:{lookOf:() => current,appearanceOptions:assets.appearanceOptions}});
    t.after(() => view.destroy());
    const draw=() => view.draw(ctx,now,() => {fallback++;});
    if(timing==='ready')gate.resolve();view.setActive(true);
    const event=item(1,{eventType:'ATTACK_ACT',atMs,source:'rathena.clif.damage',facts:{s:1,t:2,sk:'pc',tk:'mob',sc:0,tc:1002,amo:864,dmo:300,dmg:100,dmg2:0,div:1,ty:0,skl:0,lv:0}});
    timeline.ingest({frameTs:atMs,receivedAt:1000,events:[{event}]});now=1300;for(const fn of frames.splice(0))fn(now);
    if(!current){draw();assert.equal(fallback,1);current=look;}
    const task=view.updateAppearance();
    if(dependency!=='worker'){assert.equal(await task,true);draw();await settle();}
    await assets.reached;draw();
    const optional=dependency==='heads'||dependency==='palettes';
    if(timing!=='ready')assert.equal(paints>0,optional,'only optional work may stay pending after base is painted');
    if(timing==='failed')gate.reject(Error('controlled '+dependency+' failure'));else gate.resolve();
    const prepared=await task;await assets.settled();await settle();draw();await settle();
    const before=fallback;draw();
    if(timing==='failed'&&!optional){assert.equal(paints,0);assert.equal(fallback,before+1);if(dependency==='worker')assert.equal(prepared,false);}
    else{assert.equal(prepared,true);assert.ok(paints>0);assert.equal(fallback,before,'base remains painted even when optional work fails');}
    view.destroy();assert.ok(assets.loaders.every(loader => loader.disposed===1));
  });
for(const boundary of ['close','identity','destroy'])test(`M58 ${boundary} discards old asynchronous appearance generation`,{timeout:15000},async () => {
  const first=deferred(),frames=[],paints=[];let current=look,session='old',now=1000,fallback=0,oldDisposed=0,newDisposed=0;
  const ready=(label,dispose) => ({label,dispose,cadence:Array.from({length:104},() => ({count:6,intervalMs:100})),profile:{motions:{attack:{action:44}}},loader:{}});
  const old=ready('old',() => {oldDisposed++;}),next=ready('new',() => {newDisposed++;});
  const timeline=createCombatTimeline({clock:{now:() => now,requestFrame:fn => frames.push(fn)},profile:createCombatActProfile({lookOf:() => look,weaponTypeOf:() => 0})});
  const view=createOdinCombatView({timeline,identity:() => ({charId:1,heroId:1,session}),now:() => now,loadMonsters:async () => ({monsters:{}}),loadHero:async () => odinA0,heroOptions:{lookOf:() => current,prepare:async copied => copied.hairColor===0?first.promise:next,
    createActor:() => {let snapshot;return {prepare:async value => {snapshot=value;},draw:state => {paints.push({label:snapshot.label,...state});return true;},destroy(){}};}}});
  const draw=() => view.draw({},now,() => {fallback++;});view.setActive(true);const stale=view.updateAppearance();await settle();draw();assert.equal(fallback,1);
  const event=item(1,{eventType:'ATTACK_ACT',atMs,source:'rathena.clif.damage',facts:{s:1,t:2,sk:'pc',tk:'mob',sc:0,tc:1002,amo:864,dmo:300,dmg:100,dmg2:0,div:1,ty:0,skl:0,lv:0}});
  timeline.ingest({frameTs:atMs,receivedAt:1000,events:[{event}]});now=1300;for(const fn of frames.splice(0))fn(now);
  if(boundary==='destroy')view.destroy();
  else{
    current={...look,hairColor:1};
    if(boundary==='close'){view.setActive(false);view.setActive(true);}else{session='new';draw();}
    assert.equal(await view.updateAppearance(),true);draw();assert.equal(paints.at(-1).label,'new');assert.equal(paints.at(-1).action,0,'a new session/open must not replay the old accepted motion');
  }
  first.resolve(old);assert.equal(await stale,false);draw();assert.equal(oldDisposed,1);
  if(boundary==='destroy')assert.equal(paints.length,0);else assert.equal(paints.at(-1).label,'new');
  view.destroy();assert.equal(newDisposed,boundary==='destroy'?0:1);
});

for(const dependency of ['look','lookApi','root','shard','bodySPR','bodyACT','base'])for(const timing of ['ready','later-start','midflight','failed'])
  test(`M58 ${dependency} ${timing}: public timeline keeps showcase until atomic A0 readiness`,{timeout:15000},async () => {
    const gate=deferred(),assets=appearanceCase({dependency,gate:gate.promise});
    let current=timing==='later-start'||dependency==='look'&&timing!=='ready'?null:{...look},now=1000,fallback=0;
    const frames=[],paints=[],ctx={};
    const profile=createCombatActProfile({lookOf:() => look,weaponTypeOf:() => 0});
    const timeline=createCombatTimeline({clock:{now:() => now,requestFrame:fn => frames.push(fn)},profile});
    const view=createOdinCombatView({timeline,identity:() => ({charId:1,heroId:1,session:'one'}),now:() => now,
      loadMonsters:async () => ({monsters:{}}),heroOptions:{lookOf:() => current,appearanceOptions:assets.appearanceOptions,
        createActor:() => ({prepare:async () => {},draw:state => {paints.push(state);return true;},destroy(){}})}});
    const draw=() => view.draw(ctx,now,() => {fallback++;});
    if(timing==='ready')gate.resolve();
    view.setActive(true);
    if(timing==='ready')assert.equal(await view.updateAppearance(),true);
    const event=item(1,{eventType:'ATTACK_ACT',atMs,source:'rathena.clif.damage',facts:{s:1,t:2,sk:'pc',tk:'mob',sc:0,tc:1002,amo:864,dmo:300,dmg:100,dmg2:0,div:1,ty:0,skl:0,lv:0}});
    timeline.ingest({frameTs:atMs,receivedAt:1000,events:[{event}]});now=1300;
    for(const fn of frames.splice(0))fn(now);draw();
    if(timing!=='ready'){assert.ok(fallback>0);assert.equal(paints.length,0);}
    if(timing==='failed'){
      if(dependency!=='look')gate.reject(Error('fixture dependency failure'));
      assert.equal(await view.updateAppearance(),false);draw();assert.equal(paints.length,0);
    }else{
      current={...look};const task=view.updateAppearance();gate.resolve();
      assert.equal(await task,true);await settle();now=1400;draw();
      assert.equal(paints.at(-1)?.action,40,'late readiness samples the accepted cue, not an idle replacement');
      assert.equal(typeof view.acceptDamageCue({occurredAt:new Date(atMs).toISOString()}),'boolean');
      const before=fallback;draw();assert.equal(fallback,before,'successful A0 must not double paint showcase');
    }
    view.destroy();assert.equal(view.acceptDamageCue({occurredAt:new Date(atMs).toISOString()}),false);
    assert.ok(assets.loaders.every(loader => loader.disposed===1));
  });

const fullLook={...look,hair:0};
const atlas={monsters:{1002:{file:'poring.png',actions:Object.fromEntries(['stand','attack','hurt','die'].map((name,n) => [name,{delayMs:Array(8).fill(100),rects:Array.from({length:8},() => [[n*10,0,10,12,5,10]])}]))}}};
const showcase=p => p.calls.filter(([kind,args]) => kind==='drawImage' && args[0]?.url?.includes('/showcase/')).length;
const a0Paints=p => p.calls.filter(([kind,args]) => kind==='drawImage' && args[0]?.a0).length;
const mobs=p => p.calls.filter(([kind,args]) => kind==='drawImage' && args[0]?.monster).length;
const scene={loadMonsters:async () => atlas,loadImage:url => ({monster:url})};
function counted(assets){let fetches=0;const {fetch}=assets.appearanceOptions;assets.appearanceOptions.fetch=(...args) => {fetches++;return fetch(...args);};return () => fetches;}
async function showsSceneWithoutA0(p){
  p.send({dmg:100,div:1});await p.step(300);
  assert.ok(showcase(p)>=1,'showcase keeps painting');assert.ok(mobs(p)>=1,'monster keeps painting');assert.equal(a0Paints(p),0);
  await p.step(500);assert.ok(numbers(p).includes('100'),'damage numbers keep flowing');
}

// M58 optional import: open is the only entry, and it captures this open's result once.
test('M58 A0 import ready before open: the second open reuses it',{timeout:60000},async () => {
  const p=page(),assets=appearanceCase();let imports=0;p.state.character.look=fullLook;
  const a=await composeA0(p,assets,{view:{...scene,loadHero:async () => {imports++;return odinA0;}}});
  p.eye().open(false);await settle();assert.equal(await a.view.updateAppearance(),true);
  p.eye().close();await p.step(1000);
  p.eye().open(false);await settle();assert.equal(await a.view.updateAppearance(),true);assert.equal(imports,1);
  p.send();await p.step(300);assert.ok(a0Paints(p)>0);assert.equal(showcase(p),0);p.eye().destroy();
});

test('M58 A0 import starting after open: showcase first, then the accepted cue in A0',{timeout:60000},async () => {
  const p=page(),assets=appearanceCase(),gate=deferred(),paints=[];p.state.character.look=fullLook;
  const a=await composeA0(p,assets,{view:{...scene,loadHero:() => gate.promise.then(() => odinA0)},
    hero:{createActor:() => ({prepare:async () => {},draw:state => {paints.push(state);return true;},destroy(){}})}});
  p.eye().open(false);await settle();const task=a.view.updateAppearance();
  p.send();await p.step(300);assert.ok(showcase(p)>=1,'import pending draws showcase');assert.ok(mobs(p)>=1);assert.equal(assets.loaders.length,0);
  gate.resolve();assert.strictEqual(await task,true);await p.step(16);
  assert.equal(paints.at(-1)?.action,40,'a cue accepted before the module arrived is not lost');p.eye().destroy();
});

test('M58 A0 import finishing after close starts neither drawing nor download',{timeout:60000},async () => {
  const p=page(),assets=appearanceCase(),gate=deferred(),fetches=counted(assets);let imports=0;p.state.character.look=fullLook;
  const a=await composeA0(p,assets,{view:{...scene,loadHero:() => {imports++;return gate.promise.then(() => odinA0);}}});
  p.eye().open(false);await settle();const task=a.view.updateAppearance();
  p.eye().close();gate.resolve();assert.strictEqual(await task,false);
  await p.step(1000);await p.step(3000);
  assert.equal(fetches(),0,'no download');assert.equal(assets.loaders.length,0,'no loader');assert.equal(p.calls.length,0,'no canvas work');
  p.eye().open(false);await settle();assert.strictEqual(await a.view.updateAppearance(),true,'a later open still works');assert.equal(imports,1,'the module itself is kept');p.eye().destroy();
});

test('M58 A0 import failure is this open\'s null: showcase, monster and numbers stay, next open retries',{timeout:60000},async () => {
  const p=page(),assets=appearanceCase(),fetches=counted(assets);let imports=0,broken=true;p.state.character.look=fullLook;
  const a=await composeA0(p,assets,{view:{...scene,loadHero:async () => {imports++;if(broken)throw Error('controlled module failure');return odinA0;}}});
  p.eye().open(false);await settle();assert.strictEqual(await a.view.updateAppearance(),false);
  await showsSceneWithoutA0(p);
  assert.strictEqual(await a.view.updateAppearance(),false);assert.equal(imports,1,'one import per open, failure included');assert.equal(fetches(),0);
  p.eye().close();await p.step(1000);broken=false;
  p.eye().open(false);await settle();assert.strictEqual(await a.view.updateAppearance(),true);assert.equal(imports,2);p.eye().destroy();
});

// A real module graph failure, for the view module as the app imports it: any static edge to A0 would reject the view.
const graph={requested:0};
registerHooks({resolve(specifier,context,next){
  if(specifier.endsWith('odin-a0-combat.mjs') && context.parentURL?.includes('a0-graph')){
    graph.requested++;
    throw Error('controlled A0 module graph failure');
  }
  return next(specifier,context);
}});
test('M58 A0 module graph failure leaves the scene: view loads, showcase, monster and numbers stay',{timeout:60000},async () => {
  const p=page(),warn=console.warn;p.state.character.look=fullLook;console.warn=() => {};
  try{
    const a=await composeA0(p,appearanceCase(),{view:scene,importView:url => import(url+'?a0-graph')});
    assert.ok(a.view,'the scene view must not need the optional graph');assert.equal(graph.requested,0,'nothing is imported before the eye opens');
    p.eye().open(false);await settle();assert.strictEqual(await a.view.updateAppearance(),false);assert.equal(graph.requested,1);
    await showsSceneWithoutA0(p);p.eye().destroy();
  }finally{console.warn=warn;}
});

// M58 resolver: the app's lookApi waits for loadRoAssetResolver, every consumer's rule (app.js:75).
async function resolverCase(ready){
  const p=page(),assets=appearanceCase(),gate=deferred(),fetches=counted(assets);p.state.character.look=fullLook;
  const a=await composeA0(p,assets,{view:scene});
  p.ctx.roAssetResolver={...a.resolver,appearanceLookAssets:undefined};
  let calls=0;p.ctx.loadRoAssetResolver=async () => {
    calls++;await (ready?null:gate.promise);
    p.ctx.roAssetResolver={...a.resolver,appearanceLookAssets:async () => assets.api};
  };
  return {p,assets,gate,a,fetches,calls:() => calls};
}
test('M58 resolver loaded before open: A0 prepares',{timeout:60000},async () => {
  const c=await resolverCase(true);c.p.eye().open(false);await settle();
  assert.strictEqual(await c.a.view.updateAppearance(),true);assert.equal(c.calls(),1);c.p.eye().destroy();
});
test('M58 resolver loading after open: showcase until its index arrives, no failure to remember',{timeout:60000},async () => {
  const c=await resolverCase(false);c.p.eye().open(false);await settle();const task=c.a.view.updateAppearance();
  await until(() => c.calls()===1,'lookApi waits on the resolver');
  c.p.send();await c.p.step(300);assert.ok(showcase(c.p)>=1);assert.equal(c.assets.loaders.length,0);
  c.gate.resolve();assert.strictEqual(await task,true);await c.p.step(16);assert.ok(a0Paints(c.p)>0);c.p.eye().destroy();
});
test('M58 resolver finishing after close starts no further download or loader',{timeout:60000},async () => {
  const c=await resolverCase(false);c.p.eye().open(false);await settle();const task=c.a.view.updateAppearance();
  await until(() => c.calls()===1,'lookApi waits on the resolver');
  c.p.eye().close();const seen=c.fetches();c.gate.resolve();assert.strictEqual(await task,false);
  for(let i=0;i<5;i++)await new Promise(resolve => setImmediate(resolve));
  assert.equal(c.fetches(),seen,'closed: no shard or atlas download');assert.equal(c.assets.loaders.length,0);c.p.eye().destroy();
});
test('M58 resolver load failure keeps showcase; a later same-look push retries after the backoff only',{timeout:60000},async () => {
  const c=await resolverCase(false);c.gate.reject(Error('controlled resolver failure'));
  c.p.eye().open(false);await settle();assert.strictEqual(await c.a.view.updateAppearance(),false);
  await c.p.step(16);assert.ok(showcase(c.p)>=1);assert.equal(c.calls(),1);
  runAppStatePush(c.p,'applyStateBody',{});assert.strictEqual(await c.a.view.updateAppearance(),false);assert.equal(c.calls(),1,'no retry storm inside the backoff');
  c.p.ctx.loadRoAssetResolver=async () => {c.p.ctx.roAssetResolver={...c.a.resolver,appearanceLookAssets:async () => c.assets.api};};
  await c.p.step(1000);runAppStatePush(c.p,'applyStateBody',{});
  assert.strictEqual(await c.a.view.updateAppearance(),true,'the same look is not stuck on its old failure');c.p.eye().destroy();
});
test('M58 resolver index empty, then filled: the same look with a headgear retries and prepares',{timeout:60000},async () => {
  const p=page(),assets=appearanceCase();p.state.character.look={...fullLook,headTop:1};
  const a=await composeA0(p,assets,{view:scene});
  const filled={lookAsset:(kind,value,options) => kind==='headTop'?{valid:true,found:true,spriteId:value}:assets.api.lookAsset(kind,value,options)};
  p.ctx.roAssetResolver={...a.resolver,appearanceLookAssets:async () => createLookAssets({})};
  p.eye().open(false);await settle();assert.strictEqual(await a.view.updateAppearance(),false,'empty index keeps showcase');
  await p.step(16);assert.ok(showcase(p)>=1);
  p.ctx.roAssetResolver={...a.resolver,appearanceLookAssets:async () => filled};
  await p.step(1000);runAppStatePush(p,'applyStateBody',{});
  assert.strictEqual(await a.view.updateAppearance(),true);p.eye().destroy();
});

// Store failures past fetch reject: each fetched body would be accepted if its check were gone.
function storeFailure(kind,assets){
  const {fetch}=assets.appearanceOptions,store=assets.store;
  if(kind==='http')assets.appearanceOptions.fetch=async url => {const response=await fetch(url);return new Response(await response.arrayBuffer(),{status:500});};
  if(kind==='sha')assets.appearanceOptions.fetch=async url => {const response=await fetch(url);return new Response(Buffer.concat([Buffer.from(await response.arrayBuffer()),Buffer.from(' ')]));};
  if(kind==='budget'){
    const bytes=Buffer.from(JSON.stringify(store.root)+' '.repeat(1048577)),hash=createHash('sha256').update(bytes).digest('hex').slice(0,16),rel=`root.${hash}.json`;
    store.files.set(rel,{bytes,enc:bytes.length});
    assets.appearanceOptions.rootUrl=`https://assets.example/appearance/${rel}`;
  }
}
for(const kind of ['http','sha','budget'])test(`M58 A0 store ${kind} failure keeps showcase`,{timeout:60000},async () => {
  const p=page(),assets=appearanceCase();p.state.character.look=fullLook;storeFailure(kind,assets);
  const a=await composeA0(p,assets,{view:scene});
  p.eye().open(false);await settle();assert.strictEqual(await a.view.updateAppearance(),false);
  await showsSceneWithoutA0(p);assert.equal(assets.loaders.length,0,'a rejected root builds no loader');p.eye().destroy();
});
