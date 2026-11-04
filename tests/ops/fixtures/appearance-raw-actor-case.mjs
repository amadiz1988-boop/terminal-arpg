import assert from 'node:assert/strict';
import { createRawAppearanceActor } from '../../../ops/ro-stack/dashboard/appearance-raw-loader.mjs';

// Scripted loader: with autoPass off every scene RPC stays pending until the test
// lets it through, so "a miss holds the last frame" is observed without timers.
function scriptedLoader({counts={ATTACK1:3,HURT:2,SKILL:2,DIE:2},autoPass=true,failAction=null}={}) {
  const calls=[],released=[],waiting=[],batches=[];let serial=0,revision=0,pending=0,paletteGate=null;
  const answer=o=>{
    if(o.action===failAction)throw Error('MISSING_RO_ASSET fixture');
    const count=counts[o.action];
    return {count,paletteRevision:revision,palettePending:pending,items:o.frames.map(frame=>({image:{id:`${o.action}/${o.dir}/${Math.min(frame,count-1)}/r${revision}`},bounds:{left:-1,top:-2},lease:`lease:${++serial}`}))};
  };
  return {calls,released,waiting,batches,
    setPalette(n){pending=n;},
    finishPalette(){revision++;pending=0;paletteGate?.({revision,errors:[]});paletteGate=null;},
    passOne(){waiting.shift()();},
    async scenes(options,how={}){calls.push({...options,prefetch:Boolean(how.prefetch)});if(!autoPass)await new Promise(resolve=>waiting.push(resolve));return answer(options);},
    readyPalettes(){return new Promise(resolve=>{paletteGate=resolve;});},
    async release(scene){released.push(scene.image.id);},
    async releaseAll(scenes){batches.push(scenes.length);for(const scene of scenes)released.push(scene.image.id);} };
}
function fakeContext() {
  const drawn=[];
  return {drawn,save(){},restore(){},translate(x,y){this.at=[x,y];},scale(){},drawImage(image,x,y){drawn.push({id:image.id,x,y,at:this.at});}};
}
let taskQueue;
const microtasks=async()=>{for(let i=0;i<32;i++)await Promise.resolve();};
// Drive the browser task contract explicitly; a flush is not permission for the
// product to replace a task boundary with a microtask (R6c tests forbid that).
const flush=async()=>{await microtasks();for(let n=0;taskQueue?.length;n++){assert(n<512,'finite actor task queue');taskQueue.shift()();await microtasks();}};
function watchMapWrites(){
  const originals=['set','delete'].map(name=>[name,Object.getOwnPropertyDescriptor(Map.prototype,name)]);let writes=0;
  for(const [name,d] of originals)Object.defineProperty(Map.prototype,name,{...d,value(...args){writes++;return d.value.apply(this,args);}});
  return {stop(){for(const [name,d] of originals)Object.defineProperty(Map.prototype,name,d);return writes;}};
}
const appearance={parts:[{role:'body',need:{kind:'body',job:'novice',sex:'male'}}],appearanceHash:'f'.repeat(16)};

export async function actorAssertions() {
  const original=Object.getOwnPropertyDescriptor(globalThis,'scheduler');taskQueue=[];
  Object.defineProperty(globalThis,'scheduler',{configurable:true,value:{postTask(run,{signal}){return new Promise((resolve,reject)=>{
    let cancelled=false;signal.addEventListener('abort',()=>{cancelled=true;reject(new DOMException('cancelled','AbortError'));},{once:true});
    taskQueue.push(()=>{if(!cancelled)resolve(run());});
  });}}});
  try{await actorCases();}finally{if(original)Object.defineProperty(globalThis,'scheduler',original);else delete globalThis.scheduler;taskQueue=null;}
}
async function actorCases() {
  // Fills the whole action starting from the requested frame, then serves frames with no RPC.
  let loader=scriptedLoader(),ctx=fakeContext(),actor=createRawAppearanceActor({loader,ctx,...appearance});
  assert.equal(actor.update({action:'ATTACK1',dir:5,frame:1}).hit,false,'cold frame is a miss');
  assert.equal(actor.draw({x:10,y:20}),false,'nothing to draw yet is not an invented frame');assert.equal(ctx.drawn.length,0);
  await flush();await actor.settled();
  assert.deepEqual(loader.calls.map(c=>c.frames),[[1],[2,0]],'requested frame alone first, then the rest of the action as one batch');
  assert.deepEqual(loader.calls.map(c=>c.prefetch),[false,true],'only the requested frame skips the prefetch queue');
  assert(loader.calls.every(c=>c.action==='ATTACK1'&&c.dir===5&&c.appearanceHash===appearance.appearanceHash&&c.parts===appearance.parts));
  actor.update({action:'ATTACK1',dir:5,frame:0});
  const mapWrites=watchMapWrites();
  for(let n=0;n<90;n++){
    const state=actor.update({action:'ATTACK1',dir:5,frame:n%3});
    assert.deepEqual([state.hit,state.count,state.error],[true,3,null]);assert.equal(actor.draw({x:10,y:20}),true);
    assert.deepEqual(ctx.drawn.at(-1),{id:`ATTACK1/5/${n%3}/r0`,x:-1,y:-2,at:[10,20]});
  }
  assert.equal(mapWrites.stop(),0,'staying on one action writes no Map entry per frame');
  assert.equal(loader.calls.length,2,'cached frames never round-trip to the worker');assert.deepEqual(loader.released,[],'no per-frame release');
  assert.equal(actor.update({action:'ATTACK1',dir:5,frame:99}).hit,true);actor.draw();assert.equal(ctx.drawn.at(-1).id,'ATTACK1/5/2/r0','frames past the end clamp');
  assert.deepEqual(actor.snapshot(),{hits:92,misses:1,rpcs:2,actions:1});
  await actor.destroy();assert.equal(loader.released.length,3);assert.deepEqual(loader.batches,[3],'destroy releases at once in one RPC');assert.equal(actor.draw(),false);

  // Action change: the previous frame stays on screen until the new one exists.
  loader=scriptedLoader({autoPass:false});ctx=fakeContext();actor=createRawAppearanceActor({loader,ctx,...appearance});
  actor.update({action:'ATTACK1',dir:0,frame:0});await flush();loader.passOne();await flush();
  assert.equal(actor.update({action:'ATTACK1',dir:0,frame:0}).hit,true);actor.draw();
  assert.equal(actor.update({action:'ATTACK1',dir:0,frame:1}).hit,false,'frame still filling');
  assert.equal(actor.draw(),true);assert.equal(ctx.drawn.at(-1).id,'ATTACK1/0/0/r0','frame miss keeps the last frame');
  assert.equal(actor.update({action:'HURT',dir:0,frame:0}).hit,false);
  assert.equal(actor.draw(),true);assert.equal(ctx.drawn.at(-1).id,'ATTACK1/0/0/r0','action miss keeps the last frame');await flush();
  while(loader.waiting.length){loader.passOne();await flush();}
  assert.equal(actor.update({action:'HURT',dir:0,frame:0}).hit,true);actor.draw();assert.equal(ctx.drawn.at(-1).id,'HURT/0/0/r0');
  const beforeReturn=loader.calls.length;assert.equal(actor.update({action:'ATTACK1',dir:0,frame:2}).hit,true);assert.equal(loader.calls.length,beforeReturn,'returning to a cached action needs no RPC');
  await actor.destroy();

  // A whole evicted action is one release RPC, sent after the frame that evicted it.
  loader=scriptedLoader();ctx=fakeContext();actor=createRawAppearanceActor({loader,ctx,...appearance,maxActions:1});
  actor.update({action:'HURT',dir:0,frame:0});await flush();await actor.settled();actor.update({action:'HURT',dir:0,frame:0});
  actor.update({action:'ATTACK1',dir:0,frame:0});await flush();await actor.settled();actor.update({action:'ATTACK1',dir:0,frame:0});await flush();
  loader.batches.length=0;loader.released.length=0;actor.update({action:'SKILL',dir:0,frame:0});
  assert.deepEqual(loader.released,[],'closing bitmaps waits until after the frame');await flush();
  assert.deepEqual(loader.batches,[2],'off-screen frames of the evicted action share one release');
  await actor.destroy();

  // LRU releases evicted actions, but never closes the bitmap still on screen.
  loader=scriptedLoader();ctx=fakeContext();actor=createRawAppearanceActor({loader,ctx,...appearance,maxActions:2});
  actor.update({action:'HURT',dir:0,frame:0});await flush();await actor.settled();actor.update({action:'HURT',dir:0,frame:0});actor.draw();
  actor.update({action:'SKILL',dir:0,frame:0});await flush();await actor.settled();
  loader.released.length=0;actor.update({action:'DIE',dir:0,frame:0});await flush();
  assert.deepEqual(loader.released,['HURT/0/1/r0'],'evicted frames are released except the one on screen');
  assert.deepEqual(loader.batches,[1],'an evicted action is one release RPC');
  assert.equal(actor.draw(),true);assert.equal(ctx.drawn.at(-1).id,'HURT/0/0/r0','evicted on-screen frame still draws');
  await flush();await actor.settled();assert.equal(actor.update({action:'DIE',dir:0,frame:0}).hit,true);
  assert.deepEqual(loader.released,['HURT/0/1/r0'],'replacing the on-screen orphan does not release inside update');
  await flush();assert.deepEqual(loader.released,['HURT/0/1/r0','HURT/0/0/r0'],'on-screen frame released once replaced');
  assert.equal(actor.snapshot().actions,2);
  await actor.destroy();

  // Long actions prefetch in small batches, so one reply stays cheap and a new action's first frame waits behind little.
  loader=scriptedLoader({counts:{ATTACK1:8}});ctx=fakeContext();actor=createRawAppearanceActor({loader,ctx,...appearance});
  actor.update({action:'ATTACK1',dir:0,frame:6});await flush();await actor.settled();
  assert.deepEqual(loader.calls.map(c=>c.frames),[[6],[7,0,1],[2,3,4],[5]],'wraps from the requested frame in batches of at most 3');
  for(let frame=0;frame<8;frame++){assert.equal(actor.update({action:'ATTACK1',dir:0,frame}).hit,true,`batch frame ${frame} landed`);actor.draw();assert.equal(ctx.drawn.at(-1).id,`ATTACK1/0/${frame}/r0`,'each bitmap is stored under its own frame');}
  await actor.destroy();

  // A frame asked for past the end clamps to the last frame instead of adding a phantom entry.
  loader=scriptedLoader({counts:{HURT:2}});ctx=fakeContext();actor=createRawAppearanceActor({loader,ctx,...appearance});
  actor.update({action:'HURT',dir:0,frame:9});await flush();await actor.settled();
  assert.deepEqual(loader.calls.map(c=>c.frames),[[9],[0]]);
  assert.equal(actor.update({action:'HURT',dir:0,frame:1}).hit,true);actor.draw();assert.equal(ctx.drawn.at(-1).id,'HURT/0/1/r0');
  await actor.destroy();

  // Palette ready: refresh the action in place, with no blank frame.
  loader=scriptedLoader();ctx=fakeContext();actor=createRawAppearanceActor({loader,ctx,...appearance});
  loader.setPalette(1);actor.update({action:'HURT',dir:0,frame:0});await flush();await actor.settled();actor.update({action:'HURT',dir:0,frame:0});actor.draw();
  assert.equal(ctx.drawn.at(-1).id,'HURT/0/0/r0');loader.setPalette(0);loader.finishPalette();await flush();await flush();await actor.settled();
  assert.equal(actor.draw(),true);assert.equal(ctx.drawn.at(-1).id,'HURT/0/0/r0','old raster stays until update swaps');
  assert.equal(actor.update({action:'HURT',dir:0,frame:0}).hit,true);actor.draw();assert.equal(ctx.drawn.at(-1).id,'HURT/0/0/r1','palette revision reaches the screen');await flush();
  assert(loader.released.includes('HURT/0/1/r0')&&loader.released.includes('HURT/0/0/r0'),'superseded rasters are released');
  await actor.destroy();

  // Missing assets report explicitly, hold the last real frame and do not retry per frame.
  loader=scriptedLoader({failAction:'SKILL'});ctx=fakeContext();actor=createRawAppearanceActor({loader,ctx,...appearance});
  actor.update({action:'HURT',dir:0,frame:0});await flush();await actor.settled();actor.update({action:'HURT',dir:0,frame:0});actor.draw();
  const beforeFail=loader.calls.length;actor.update({action:'SKILL',dir:0,frame:0});await flush();await actor.settled();
  const failed=actor.update({action:'SKILL',dir:0,frame:0});assert.equal(failed.hit,false);assert.match(failed.error,/MISSING_RO_ASSET/);
  for(let n=0;n<5;n++)actor.update({action:'SKILL',dir:0,frame:0});assert.equal(loader.calls.length,beforeFail+1,'no per-frame retry');
  actor.draw();assert.equal(ctx.drawn.at(-1).id,'HURT/0/0/r0');await actor.destroy();

  // A frame that lands after destroy is released, not leaked.
  loader=scriptedLoader({autoPass:false});ctx=fakeContext();actor=createRawAppearanceActor({loader,ctx,...appearance});
  actor.update({action:'HURT',dir:0,frame:0});await flush();const closing=actor.destroy();loader.passOne();await closing;await flush();
  assert.deepEqual(loader.released,['HURT/0/0/r0']);
}
