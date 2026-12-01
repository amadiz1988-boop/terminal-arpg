import assert from 'node:assert/strict';
import test from 'node:test';
import { createOdinCombatView } from '../ops/ro-stack/dashboard/archive/self-written/odin-combat-view.mjs';
import { createOdinSightLink } from '../ops/ro-stack/dashboard/odin-sight-link.mjs';
import { createCombatTimeline } from '../ops/ro-stack/dashboard/combat-timeline.mjs';
import { createCombatActProfile } from '../ops/ro-stack/dashboard/combat-act-profile.mjs';
import { appearanceCase, composeA0, rawLoaderCase, deferred, heroSight, runAppStatePush, sightUnit, until } from './fixtures/odin-a0-case.mjs';
import * as odinA0 from '../ops/ro-stack/dashboard/archive/self-written/odin-a0-combat.mjs';
import { createHash } from 'node:crypto';
import { registerHooks } from 'node:module';
import { createLookAssets } from '../ops/ro-stack/dashboard/ro-look-assets.mjs';
import { atMs, item } from './fixtures/g285-combat-frame.mjs';
import { numbers, page, settle, SELF, MOB } from './fixtures/odin-combat-page.mjs';

const look={job:0,hair:0,weapon:0,shield:0,headBottom:0,headTop:0,headMid:0,hairColor:0,clothesColor:0,robe:0,sex:1,body:0};
// G8L-211 P1 (D31 b): A0 draws the hero's own sight entity (draw(ctx, t, position, entity)); without one it draws nothing and the showcase
// stands in. The hero (heroId 1) and its monster (2) in sight, through the real entity store; a cue reaches the entity once sight is on screen.
const lane=() => heroSight({self:sightUnit(1,'pc',10,10),mobs:[sightUnit(2,'mob',11,10)]});
// The page's hero and monster (odin-combat-page SELF / MOB), through app.js's roOdinSight entry.
function withSight(p){const sight=heroSight({self:sightUnit(SELF,'pc',0,0),mobs:[sightUnit(MOB,'mob',1,0)]});p.ctx.roOdinSight=sight.app;return sight;}
for(const dependency of ['worker','adoption','heads','palettes'])for(const timing of ['ready','later-start','midflight','failed'])
  test(`M58 real raw loader ${dependency} ${timing}: timeline paint obeys base readiness`,{timeout:15000},async t => {
    const canvas=Object.getOwnPropertyDescriptor(globalThis,'OffscreenCanvas');
    Object.defineProperty(globalThis,'OffscreenCanvas',{configurable:true,value:class{getContext(){return {drawImage(){}};}}});
    t.after(() => {if(canvas)Object.defineProperty(globalThis,'OffscreenCanvas',canvas);else delete globalThis.OffscreenCanvas;});
    const gate=deferred(),assets=rawLoaderCase({dependency,gate:gate.promise}),frames=[];
    let current=timing==='later-start'?null:look,now=1000,fallback=0,paints=0;
    const ctx={save(){},restore(){},transform(){},drawImage(){paints++;}};
    const timeline=createCombatTimeline({clock:{now:() => now,requestFrame:fn => frames.push(fn)},profile:createCombatActProfile({lookOf:() => look,weaponTypeOf:() => 0})});
    const sight=lane();
    const view=createOdinCombatView({timeline,identity:() => ({charId:1,heroId:1,session:'raw'}),now:() => now,sight:t => sight.view(t),loadMonsters:async () => ({monsters:{}}),heroOptions:{lookOf:() => current,appearanceOptions:assets.appearanceOptions}});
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
  const ready=(label,dispose) => ({label,dispose,cadence:Array.from({length:104},() => ({count:6,intervalMs:100})),profile:{motions:{attack:{action:44},skill:{action:100}}},loader:{}});
  const old=ready('old',() => {oldDisposed++;}),next=ready('new',() => {newDisposed++;});
  const timeline=createCombatTimeline({clock:{now:() => now,requestFrame:fn => frames.push(fn)},profile:createCombatActProfile({lookOf:() => look,weaponTypeOf:() => 0})});
  const sight=lane();
  const view=createOdinCombatView({timeline,identity:() => ({charId:1,heroId:1,session}),now:() => now,sight:t => sight.view(t),loadMonsters:async () => ({monsters:{}}),loadHero:async () => odinA0,heroOptions:{lookOf:() => current,prepare:async copied => copied.hairColor===0?first.promise:next,
    createActor:() => {let snapshot;return {prepare:async value => {snapshot=value;},draw:state => {paints.push({label:snapshot.label,...state});return true;},destroy(){}};}}});
  const draw=() => view.draw({},now,() => {fallback++;});view.setActive(true);const stale=view.updateAppearance();await settle();draw();assert.equal(fallback,1);
  const event=item(1,{eventType:'ATTACK_ACT',atMs,source:'rathena.clif.damage',facts:{s:1,t:2,sk:'pc',tk:'mob',sc:0,tc:1002,amo:864,dmo:300,dmg:100,dmg2:0,div:1,ty:0,skl:0,lv:0}});
  timeline.ingest({frameTs:atMs,receivedAt:1000,events:[{event}]});now=1300;for(const fn of frames.splice(0))fn(now);
  assert.equal(sight.entity().action,5,'control: the old session\'s hero accepted the attack (ATTACK1, EntityAction.js:101-102)');
  if(boundary==='destroy')view.destroy();
  else{
    current={...look,hairColor:1};
    // The accepted motion is the old sight entity's: a new open or session is a new sight base (rift-core.js:131 setOpen(false) -> timeline.reset;
    // Native's base frame), and A0 keeps none of its own to replay.
    if(boundary==='close'){view.setActive(false);sight.open=false;sight.base(now);sight.open=true;view.setActive(true);}else{session='new';sight.base(now);draw();}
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
    const sight=lane();
    const view=createOdinCombatView({timeline,identity:() => ({charId:1,heroId:1,session:'one'}),now:() => now,sight:t => sight.view(t),
      loadMonsters:async () => ({monsters:{}}),heroOptions:{lookOf:() => current,appearanceOptions:assets.appearanceOptions,
        createActor:() => ({prepare:async () => {},draw:state => {paints.push(state);return true;},destroy(){}})}});
    const draw=() => view.draw(ctx,now,() => {fallback++;});
    if(timing==='ready')gate.resolve();
    view.setActive(true);
    if(timing==='ready')assert.equal(await view.updateAppearance(),true);
    const shown=paints.length;draw(); // the open eye's first frame: sight's entities on screen (MapEngine/Entity.js:591-596 EntityManager.get)
    assert.equal(paints.length,shown+(timing==='ready'?1:0),'only a ready A0 paints');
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
  const p=page(),assets=appearanceCase();let imports=0;p.state.character.look=fullLook;withSight(p);
  const a=await composeA0(p,assets,{view:{...scene,loadHero:async () => {imports++;return odinA0;}}});
  p.eye().open(false);await settle();assert.equal(await a.view.updateAppearance(),true);
  p.eye().close();await p.step(1000);
  p.eye().open(false);await settle();assert.equal(await a.view.updateAppearance(),true);assert.equal(imports,1);
  p.send();await p.step(300);assert.ok(a0Paints(p)>0);assert.equal(showcase(p),0);p.eye().destroy();
});

test('M58 A0 import starting after open: showcase first, then the accepted cue in A0',{timeout:60000},async () => {
  const p=page(),assets=appearanceCase(),gate=deferred(),paints=[];p.state.character.look=fullLook;withSight(p);
  // Sight draws its monsters on the ground's projection (odin-sight-view draw, index.html's classic odin-ground.js): the one test stub of it.
  const ground=globalThis.roOdinGround;globalThis.roOdinGround={project:(dx,dy,cell) => ({x:dx*cell*2,y:-dy*cell*.5})};
  try{
    const a=await composeA0(p,assets,{view:{...scene,makeCanvas:(width,height) => Object.assign(p.document.createElement('canvas'),{width,height}),loadHero:() => gate.promise.then(() => odinA0)},
      hero:{createActor:() => ({prepare:async () => {},draw:state => {paints.push(state);return true;},destroy(){}})}});
    p.eye().open(false);await settle();const task=a.view.updateAppearance();
    p.send();await p.step(300);assert.ok(showcase(p)>=1,'import pending draws showcase');assert.ok(mobs(p)>=1);assert.equal(assets.loaders.length,0);
    gate.resolve();assert.strictEqual(await task,true);await p.step(16);
    assert.equal(paints.at(-1)?.action,40,'a cue accepted before the module arrived is not lost');p.eye().destroy();
  }finally{globalThis.roOdinGround=ground;}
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
  if(specifier.endsWith('archive/self-written/odin-a0-combat.mjs') && context.parentURL?.includes('a0-graph')){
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
  const c=await resolverCase(false);withSight(c.p);c.p.eye().open(false);await settle();const task=c.a.view.updateAppearance();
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

// G8L-211 survivors of #583 (REVIEW.md:94-100, :375-383): store, view lifecycle and import buffer.
import { odinRawParts, prepareOdinA0Appearance } from '../ops/ro-stack/dashboard/archive/self-written/odin-a0-appearance.mjs';
const ready104=label => ({label,dispose(){},cadence:Array.from({length:104},() => ({count:6,intervalMs:100})),profile:{motions:{attack:{action:44},skill:{action:100}}},loader:{}});
const stubActor=() => ({prepare:async () => {},draw:() => true,destroy(){}});
function viewCase(options={}){
  const frames=[],clock={now:1000},state={look:{...look},session:'one'},sight=lane();
  const timeline=createCombatTimeline({clock:{now:() => clock.now,requestFrame:fn => frames.push(fn)},profile:createCombatActProfile({lookOf:() => look,weaponTypeOf:() => 0})});
  const view=createOdinCombatView({timeline,identity:() => ({charId:1,heroId:1,session:state.session}),now:() => clock.now,sight:t => sight.view(t),loadMonsters:async () => ({monsters:{}}),
    loadHero:async () => odinA0,...options.view,heroOptions:{lookOf:() => state.look,createActor:stubActor,...options.hero}});
  // ingest takes the events; deliver is the timeline's frame at 1300 that hands their cues out.
  const ingest=(...sequence) => timeline.ingest({frameTs:atMs,receivedAt:1000,events:sequence.map(cs => ({event:item(cs,{eventType:'ATTACK_ACT',atMs,source:'rathena.clif.damage',facts:{s:1,t:2,sk:'pc',tk:'mob',sc:0,tc:1002,amo:864,dmo:300,dmg:100,dmg2:0,div:1,ty:0,skl:0,lv:0}})}))});
  const deliver=() => {clock.now=1300;for(const fn of frames.splice(0))fn(clock.now);};
  const strike=(...sequence) => {ingest(...sequence);deliver();};
  return {view,timeline,clock,state,sight,ingest,deliver,strike,draw:ctx => view.draw(ctx??{},clock.now,() => {})};
}

// Expected: a closed eye owns no download (REVIEW.md MINOR 1: H9/H10/P3 hidden behind the generation check).
test('G8L-211 H9 P3 closing the eye aborts the in-flight preparation and releases its loader before it settles',{timeout:60000},async () => {
  const gate=deferred(),assets=appearanceCase({dependency:'base',gate:gate.promise});
  const c=viewCase({hero:{appearanceOptions:assets.appearanceOptions}});c.view.setActive(true);const task=c.view.updateAppearance();
  await until(() => assets.loaders[0]?.prepares===1,'loader preparing the base look',20000);
  assert.equal(assets.loaders[0].disposed,0);c.view.setActive(false);
  assert.equal(assets.loaders[0].disposed,1,'abort disposes the loader at once, not when the Worker finally answers');
  gate.resolve();assert.equal(await task,false);assert.equal(assets.loaders.length,1);c.view.destroy();
});
test('G8L-211 H9 a changed look releases the loader of the old look before it settles',{timeout:60000},async () => {
  const gate=deferred(),assets=appearanceCase({dependency:'base',gate:gate.promise});
  const c=viewCase({hero:{appearanceOptions:assets.appearanceOptions}});c.view.setActive(true);const stale=c.view.updateAppearance();
  await until(() => assets.loaders[0]?.prepares===1,'loader preparing the first look',20000);
  c.state.look={...look,hairColor:1};const fresh=c.view.updateAppearance();
  await until(() => assets.loaders[0].disposed===1,'old look aborted and released while its Worker is still busy',3000);
  gate.resolve();assert.equal(await stale,false);assert.equal(await fresh,true);c.view.destroy();
});
// P5: no abort involved; a failed preparation frees its own loader (destroy would hide it).
test('G8L-211 P5 a failed preparation disposes its loader without waiting for close or destroy',{timeout:60000},async () => {
  const gate=deferred(),assets=appearanceCase({dependency:'base',gate:gate.promise});
  const c=viewCase({hero:{appearanceOptions:assets.appearanceOptions}});c.view.setActive(true);const task=c.view.updateAppearance();
  await until(() => assets.loaders[0]?.prepares===1,'loader preparing the base look',20000);
  gate.reject(Error('controlled base failure'));assert.equal(await task,false);
  assert.equal(assets.loaders[0].disposed,1,'released by the failure itself');c.view.destroy();
});
test('G8L-211 P3 aborting the signal itself disposes a loader whose Worker is still preparing',{timeout:60000},async () => {
  const gate=deferred(),assets=appearanceCase({dependency:'base',gate:gate.promise}),abort=new AbortController();
  const task=prepareOdinA0Appearance({...look},{...assets.appearanceOptions,signal:abort.signal});task.catch(() => {});
  await until(() => assets.loaders[0]?.prepares===1,'loader preparing the base look',20000);
  abort.abort();assert.equal(assets.loaders[0].disposed,1);gate.resolve();await assert.rejects(task);
});
// Expected: #568 role/kind equality; an offhand weapon (assetKind weapon) is never drawn as a shield (odin-a0-appearance.mjs comment above the guard).
test('G8L-211 P1 an offhand weapon keeps the showcase instead of drawing as a shield',{timeout:60000},async () => {
  const assets=appearanceCase({equipment:true}),equipped={...look,hair:0,weapon:2,shield:1};
  const offhand={lookAsset:(kind,value,options) => kind==='shield'?{...assets.api.lookAsset(kind,value,options),assetKind:'weapon'}:assets.api.lookAsset(kind,value,options)};
  const control=await prepareOdinA0Appearance(equipped,{...assets.appearanceOptions,lookApi:async () => assets.api});
  assert.ok(control.parts.some(part => part.role==='shield'),'control: a real shield is composed');control.dispose();
  await assert.rejects(prepareOdinA0Appearance(equipped,{...assets.appearanceOptions,lookApi:async () => offhand}),/offhand raw composition unavailable/);
  assert.throws(() => odinRawParts(equipped,assets.store.root,offhand),/offhand raw composition unavailable/);
  assert.equal(assets.loaders.length,1,'the rejected look built no second loader');
});
// H13: the shell replaces its canvas (resize / context loss): the next frame draws into the new context with a fresh actor.
test('G8L-211 H13 a new canvas context gets its own actor and the old one is destroyed',{timeout:60000},async () => {
  const created=[],c=viewCase({hero:{prepare:async () => ready104('one'),createActor:({ctx}) => {
    const actor={ctx,draws:0,destroyed:0,prepare:async () => {},draw(){this.draws++;return true;},destroy(){this.destroyed++;}};created.push(actor);return actor;}}});
  c.view.setActive(true);assert.equal(await c.view.updateAppearance(),true);
  const first={},second={};c.draw(first);c.draw(second);c.draw(second);
  assert.equal(created.length,2);assert.equal(created[0].ctx,first);assert.equal(created[1].ctx,second);
  assert.equal(created[0].destroyed,1);assert.equal(created[0].draws,1,'the old context is not drawn into again');assert.equal(created[1].draws,2);c.view.destroy();
});
// L2: destroy is final. Reset alone would let the same view prepare again on the next open.
test('G8L-211 L2 a destroyed view never prepares or paints A0 again',{timeout:60000},async () => {
  let prepares=0,draws=0;
  const c=viewCase({hero:{prepare:async () => {prepares++;return ready104('one');},createActor:() => ({...stubActor(),draw:() => {draws++;return true;}})}});
  c.view.setActive(true);assert.equal(await c.view.updateAppearance(),true);c.draw();assert.equal(draws,1);
  c.view.destroy();c.view.setActive(true);assert.equal(await c.view.updateAppearance(),false);c.draw();
  assert.equal(prepares,1,'no preparation after destroy');assert.equal(draws,1,'no paint after destroy');
});
// N3: same open, new identity before the module arrives. Close/destroy are covered by the serial; only reset can drop these.
// D31 (b): there is no A0 cue buffer any more; the old identity's cue still pending at the identity change is dropped by the view
// (syncIdentity: activeSince moves to the change) and never reaches the hero entity A0 draws.
test('G8L-211 N3 an identity change drops the cues buffered for the old identity before the A0 module arrives',{timeout:60000},async () => {
  const gate=deferred(),paints=[];
  const c=viewCase({view:{loadHero:() => gate.promise.then(() => odinA0)},hero:{prepare:async () => ready104('one'),createActor:() => ({...stubActor(),draw:state => {paints.push(state);return true;}})}});
  c.view.setActive(true);c.draw();c.ingest(1);c.state.session='two';c.deliver();c.draw();
  gate.resolve();assert.equal(await c.view.updateAppearance(),true);c.draw();
  assert.equal(paints.at(-1).action,0,'the new identity must not replay the old identity\'s attack');c.view.destroy();
  const keep=viewCase({view:{loadHero:() => gate.promise.then(() => odinA0)},hero:{prepare:async () => ready104('one'),createActor:() => ({...stubActor(),draw:state => {paints.push(state);return true;}})}});
  keep.view.setActive(true);keep.draw();keep.ingest(1);keep.deliver();assert.equal(await keep.view.updateAppearance(),true);keep.draw();
  assert.equal(paints.at(-1).action,40,'control: without an identity change the buffered cue is replayed');keep.view.destroy();
});
// N3's premise (PR #618 review MINOR-3): a new identity is a new sight base, so a cue the old identity's hero entity already took is never
// the new identity's to draw. The identity's session is the state stream's token (app.js combatIdentity: stateWriter.token()): a new token is a
// new stream, and the old stream's end is the link's streamClosed (app.js roOdinSight.streamClosed). From there the link holds nothing of
// the old base: no entity in its view, no frame applied before the next base, and that base is a new hero entity in its entry pose.
test('G8L-211 N3 premise: a closed stream drops the sight base; no frame applies before the next base, which is a new hero entity',{timeout:60000},() => {
  const unit=(id,kd,x,y) => ({e:'in',at:1000,id,kd,cls:kd==='mob'?1002:0,x,y,dir:0,st:0,spd:150,opt:0,lv:7,src:'sight'});
  const frameOf=(k,ts,rest) => ({v:1,t:'sight',cid:99,aid:8,epoch:'a',k,ts,...rest});
  const l=createOdinSightLink({charId:() => 0,viewerToken:() => '',ready:() => false,closeView(){},changed(){},notify(){},trace(){},commands:undefined,
    mapCellsFetch:() => new Promise(() => {})});
  const hero=t => l.view(t).entities.find(row => row.id===10)?.identity ?? null;
  l.setWanted(true);l.state({eye:{on:true}});
  assert.equal(l.frame(frameOf('base',1000,{ss:0,map:'prt_fild08',self:unit(10,'pc',100,100),why:'OPEN'}),1000),true);
  l.tick(1500); // sight plays behind its at (rift-core's delay): the base is on screen by then
  const old=hero(1500);
  old.odinAttack(null,{t:1500,until:500,speed:0});
  assert.equal(old.action,old.ACTION.ATTACK1,'control: the old identity\'s hero entity took its attack (EntityAction.js:101-102)');
  l.streamClosed();
  assert.equal(l.view(1600).entities.length,0,'the closed stream\'s base is gone');
  assert.equal(l.frame(frameOf('ev',1600,{ss:1,ev:[{e:'mv',at:1600,id:10,fx:100,fy:100,tx:103,ty:100,t0:1600}]}),1600),false,'no frame applies on no base');
  l.state({eye:{on:true}}); // the next stream's full push, the eye still on at Native
  l.tick(2000);
  assert.equal(l.view(2000).entities.length,0,'the next stream shows nothing until its own base');
  assert.equal(l.frame(frameOf('base',2000,{ss:0,map:'prt_fild08',self:{...unit(10,'pc',100,100),at:2000},why:'OPEN'}),2000),true);
  l.tick(2600);
  const next=hero(2600);
  assert.ok(next && next!==old,'the next base is a new hero entity');
  assert.equal(next.action,next.ACTION.IDLE,'in the entry pose, not the old one\'s attack (Entity.js:229-438 set, st 0)');
});
// N4: a stuck import must not grow the buffer. D31 (b): A0 takes no cue at all, so nothing is buffered for it while it is pending: every
// accepted cue goes to the hero's sight entity at once, the newest one is what the arrived module draws.
test('G8L-211 N4 cues accepted while the A0 module is pending go to the hero entity at once, none buffered for A0',{timeout:60000},async () => {
  const gate=deferred(),heard=[],delivered=[],drawn=[];
  const module={createOdinA0Hero:() => ({onCue:cue => {heard.push(cue);},reset(){},destroy(){},refresh:async () => true,draw:(ctx,t,position,entity) => {drawn.push(entity);return false;}})};
  const c=viewCase({view:{loadHero:() => gate.promise.then(() => module)},hero:{}});
  c.timeline.subscribe(cue => delivered.push(cue));c.view.setActive(true);c.draw();
  const ticks=[],entity=c.sight.entity(),setAction=entity.setAction;
  entity.setAction=function(option){const result=setAction.call(this,option);ticks.push(this.action);return result;};
  c.strike(...Array.from({length:80},(_,n) => n+1));
  assert.ok(delivered.length>64,'control: more cues than the buffer holds were accepted');
  assert.equal(ticks.length,delivered.filter(cue => cue.kind==='motion').length,'every accepted swing is the hero entity\'s own setAction at once (MapEngine/Entity.js:867-883)');
  gate.resolve();assert.equal(await c.view.updateAppearance(),true);c.draw();
  assert.equal(heard.length,0,'nothing is held for the module');assert.equal(drawn.at(-1),entity,'the arrived module draws the hero entity');
  assert.equal(entity.action,5,'the newest swing is the one shown');c.view.destroy();
});
