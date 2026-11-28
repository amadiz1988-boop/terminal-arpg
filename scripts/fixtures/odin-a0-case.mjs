import { rawBrowserStore, probeRuntime } from '../../tests/ops/fixtures/appearance-raw-browser-case.mjs';
import { createLookAssets } from '../../ops/ro-stack/dashboard/ro-look-assets.mjs';
import { createRawAppearanceLoader } from '../../ops/ro-stack/dashboard/appearance-raw-loader.mjs';
import { createHash } from 'node:crypto';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import vm from 'node:vm';
import ts from 'typescript';
import { dashboard } from './odin-combat-page.mjs';
import { brotliCompressSync } from 'node:zlib';
import { createEntityStore } from '../../ops/ro-stack/dashboard/odin-entities.js';
import { createLegacyWorld } from '../lib/rbl-entity-legacy.mjs';
import { readFixture } from '../gen-rbl-entity-vendor.mjs';

function equipmentStore(store){
  const put=(rel,bytes) => {store.files.set(rel,{bytes,enc:brotliCompressSync(bytes).length});return rel;};
  const hash=bytes => createHash('sha256').update(bytes).digest('hex').slice(0,16);
  const names={weapon:'검',trail:'검_검광',shield:'가드'};
  store.root.raw=store.root.raw.map(([rel,min,max]) => {
    const type=Object.keys(names).find(kind => rel.includes('/r-'+kind+'-'));if(!type)return [rel,min,max];
    const shard=JSON.parse(store.files.get(rel).bytes),name=names[type];shard.entries={[name]:Object.values(shard.entries)[0]};
    const bytes=Buffer.from(JSON.stringify(shard)),next=put(`shard/r-${shard.family}.${hash(bytes)}.json`,bytes);return [next,name,name];
  });
  const bytes=Buffer.from(JSON.stringify(store.root));store.rootRel=put(`root.${hash(bytes)}.json`,bytes);store.rootUrl=`https://assets.example/appearance/${store.rootRel}`;
  return store;
}

// Only the Worker transport is a boundary replacement: loader, parser, runtime,
// program and actor remain the real implementations.
export function rawLoaderCase({dependency,gate=Promise.resolve()}={}){
  const assets=appearanceCase(),reached=deferred(),loaders=[],jobs=[];
  const wait=async kind => {if(dependency===kind){reached.resolve();await gate;}};
  assets.appearanceOptions.createLoader=options => {
    const probe=probeRuntime(assets.store);let stopped=false;
    const worker={postMessage(request){
      const reply=data => {if(!stopped)queueMicrotask(() => {if(!stopped)this.onmessage({data:{id:request.id,...data}});});};
      const task=(async () => {
        if(request.method==='init'){await wait('worker');return true;}
        if(request.method==='readyPalettes'){await wait('palettes');return {revision:0,errors:[]};}
        if(request.method==='buildLook'){
          await probe.runtime.buildLook(request.args,stage => {
            for(const page of stage.pages)page.image.a0=true;
            reply({stage:{...stage,paletteRevision:0,palettePending:dependency==='palettes'?1:0,paletteKeys:['fixture']}});
          });
          await wait('heads');
          if(dependency==='heads')reply({stage:{...probe.stages[0],stage:'heads',pages:[],palettePending:0,paletteKeys:[]}});
          return {workerPeakBytes:probe.runtime.snapshot().peakBytes};
        }
        throw Error('Unexpected Worker method '+request.method);
      })();
      jobs.push(task.then(value => reply({value}),error => reply({error:error.message})));
    },terminate(){stopped=true;probe.runtime.dispose();}};
    const real=createRawAppearanceLoader({...options,workerFactory:() => worker,autoCollect:false});let calls=0;
    const loader={...real,prepares:0,disposed:0,prepare(look){
      this.prepares++;const task=real.prepare(look);calls++;
      return dependency==='adoption'&&calls>1?task.then(async row => {await wait('adoption');return row;}):task;
    },dispose(){if(this.disposed)return;this.disposed++;real.dispose();}};
    loaders.push(loader);return loader;
  };
  return {...assets,loaders,reached:reached.promise,async settled(){await Promise.all(jobs);}};
}

export function deferred(){let resolve,reject;const promise=new Promise((yes,no) => {resolve=yes;reject=no;});promise.catch(() => {});return {promise,resolve,reject};}
export function appearanceCase({dependency=null,gate=Promise.resolve(),equipment=false}={}){
  const store=equipment?equipmentStore(rawBrowserStore()):rawBrowserStore(),api=createLookAssets({}),loaders=[];
  const fetch=async (...args) => {
    const path=new URL(args[0]).pathname;
    const kind=path.includes('/root.')?'root':path.includes('/shard/')?'shard':path.endsWith('.spr')?'bodySPR':path.endsWith('.act')?'bodyACT':'other';
    if(kind===dependency)await gate;
    return store.fetch(...args);
  };
  function createLoader(){
    const probe=probeRuntime(store);let disposed=false,task=null;
    const loader={prepares:0,refs:0,disposed:0,prepare(look){
      this.prepares++;
      return task??=Promise.resolve().then(async () => {
        await probe.runtime.buildLook(look);
        if(dependency==='base')await gate;
        if(disposed)throw Error('fixture loader disposed');
        const stage=probe.stages[0];
        for(const page of stage.pages)page.image.a0=true;
        return {current:{program:stage.program,pages:stage.pages.map(page => page.image)}};
      });
    },retain(row){this.refs++;return row;},release(){this.refs--;},dispose(){if(disposed)return;disposed=true;this.disposed++;probe.runtime.dispose();}};
    loaders.push(loader);return loader;
  }
  return {store,api,loaders,appearanceOptions:{rootUrl:store.rootUrl,fetch,lookApi:async () => {if(dependency==='lookApi')await gate;return api;},createLoader}};
}

// Bounded condition wait: real downloads and digests finish on later turns of the loop.
export async function until(check,label,limitMs=30000){
  const end=Date.now()+limitMs;
  for(;;){
    if(check())return;
    if(Date.now()>end)assert.fail(`condition never held: ${label}`);
    await new Promise(resolve => setImmediate(resolve));
  }
}

// G8L-211 P1 (D31 b): the hero's facing and action are its own sight entity's (odin-entities OdinEntity). A sight lane for the tests:
// the real entity store (createEntityStore, rift-core's own) fed the sight events Native pushes; only the transport is a fixture.
export const sightUnit=(id,kd,x,y,extra={}) => ({id,kd,cls:kd==='pc'?0:1002,x,y,dir:0,st:0,spd:150,opt:0,lv:1,src:'sight',...extra});
export function heroSight({self,mobs=[],at=1000,map='fixture'}){
  const store=createEntityStore();
  const lane={store,open:true,
    // A new open or session is a new sight base (rift-core createSightSession setOpen(false) -> timeline.reset(), then Native's base frame).
    base(ts=at){store.base({map,ts,self});for(const mob of mobs)store.apply({e:'in',at:ts,...mob});return lane;},
    entity:() => store.get(self.id),
    event:e => store.apply(e),
    // rift-core view(localTime) shape (rift-viewer/rift-core.js:109-113); here local time is sight's at (offset 0).
    view:t => lane.open?{open:true,map:store.map,selfId:store.selfId,at:t,entities:store.values(t),units:[],recovery:null,blocked:false,lost:0,nativeLost:0}:undefined,
    // app.js roOdinSight: isOpen / tick / view are what the eye and the scene ask (app.js:4915-4930).
    app:{isOpen:() => lane.open,tick(){},view:t => lane.view(t),accepting:() => lane.open,diagnostics:() => null,states:() => null}};
  return lane.base();
}

// The oracle side of the same hero: roBrowserLegacy 00018f7's REAL code from the pinned fixture (scripts/lib/rbl-entity-legacy.mjs: Entity set /
// lookTo, EntityAction setAction, EntityRender calcAnimation, onEntitySpam), entered with the same sight units and the same cues.
// MapEngine/Entity.js statements are taken verbatim from the fixture by line: :848-885 (the attack's setAction), :2817-2834 (impendingAttack);
// a skill cue is the oracle's whole onEntityUseSkillToAttack (:1547-1741, no turn). DB is a leaf: getWeaponAction / getAttackSlice answer the look's row of the
// generated WeaponAction / AttackSlice tables (combat-act-profile, DECISIONS:1403), as DBManager's tables do in Legacy.
const LEGACY=readFixture().text,ENGINE='Engine/MapEngine/Entity.js';
const legacyLines=(file,from,to,first) => {
  const text=LEGACY[file].split('\n').slice(from-1,to).join('\n');
  if(!text.trimStart().startsWith(first))throw Error(`Legacy ${file}:${from} is not "${first}"`);
  return text;
};
const attackBlock=new Function('srcEntity','pkt','animSpeed','delayTime','Renderer','JobId',legacyLines(ENGINE,848,885,'if (pkt.leftDamage) {'));
const impending=new Function('dstEntity','pkt',legacyLines(ENGINE,2817,2834,'function impendingAttack() {')+'\nimpendingAttack();');
const JOB_ID={KAGEROU:4211,OBORO:4212,KAGEROU_B:4223,OBORO_B:4224}; // DB/Jobs/JobConst.js
const actionInit=(DB,now) => {
  class LegacyDate extends Date{static now(){return now();}}
  const body=LEGACY['Renderer/Entity/EntityAction.js'].replace(/^import\s+(\w+)\s+from\s+'[^']+';?\s*$/gm,'').replace(/^export default\s+/m,'return ');
  return new Function('DB','Date',body)(DB,LegacyDate);
};
// The look's DB row: ATTACK index (EntityAction.js:102 [ATTACK1, ATTACK2, ATTACK3]) and AttackSlice, from the profile's generated tables.
export function legacyWeapon(profile){
  const attack=profile?.motions?.attack;
  if(!attack)return null;
  return {attack:Math.max(0,[5,10,11].indexOf(attack.action>>3)),slice:attack.length?{frame:attack.frame??0,length:attack.length}:null};
}
export function legacyHero({self,mobs=[],at=1000,weapon=null}){
  const L=createLegacyWorld();
  // The packets Legacy receives for sight's in (0x9fd / 0x9ff, PacketStructure.js:12749-12877 field order), as scripts/test-g211-odin-entity-port.mjs.
  const spam=(u,ts) => {
    L.setClock(ts,ts);
    const pkt={objecttype:u.kd==='pc'?0:5,GID:u.id,speed:u.spd,job:u.cls};
    if(u.w)Object.assign(pkt,{moveStartTime:u.w.t0,MoveData:[u.x,u.y,u.w.tx,u.w.ty]});else Object.assign(pkt,{PosDir:[u.x,u.y,u.dir],state:u.st});
    L.handlers.onEntitySpam(pkt);
  };
  const init=actionInit({getWeaponAction:w => w?.attack ?? 0,getAttackSlice:(job,w) => w?.slice ?? null},L.now),holder=Object.create(L.Entity.prototype);
  init.call(holder);
  let hero=null;
  // A new base: every entity is new (EntityManager empty), as in a new map / session.
  function base(ts){
    L.hosts.clear();spam(self,ts);for(const mob of mobs)spam(mob,ts);
    hero=L.EntityManager.get(self.id);L.Session.Entity=hero;hero.setAction=holder.setAction;hero.weapon=weapon;
  }
  base(at);
  const Renderer={get tick(){return L.now();}};
  let sampled=null;
  return {L,get hero(){return hero;},base,
    // A sight event after the base: in = onEntitySpam; own mv = Main.js onPlayerMove; another's mv = onEntitySpam with MoveData.
    event(e){
      L.setClock(e.at,e.at);
      if(e.e==='in')spam(e,e.at);
      else if(e.e==='mv' && e.id===self.id)L.handlers.onPlayerMove({MoveData:[e.fx,e.fy,e.tx,e.ty],moveStartTime:e.t0});
      else if(e.e==='stop')L.handlers.onEntityStopMove({AID:e.id,xPos:e.x,yPos:e.y});
      else if(e.e==='mv'){const u=L.EntityManager.get(e.id);L.handlers.onEntitySpam({objecttype:u.objecttype,GID:e.id,job:u._job,moveStartTime:e.t0,MoveData:[e.fx,e.fy,e.tx,e.ty]});}
    },
    // One cue of combat-timeline, at its own time: the motion of the hero (onEntityAction :695-700 lookTo, :848-885 setAction; a skill is
    // onEntityUseSkillToAttack :1547-1741) or its hurt (onEntityWillBeHitSub's impendingAttack). pkt.attackMT is the cue's until, animSpeed its speed.
    onCue(cue){
      if(cue.entity!==self.id || cue.late || cue.historical)return;
      L.setClock(cue.t,cue.t);
      const target=L.EntityManager.get(cue.facts?.t);
      if(cue.kind==='motion' && cue.action==='skill'){
        // Our skill cue is ZC_NOTIFY_SKILL: onEntityUseSkillToAttack:1547-1741, which turns no one. Its SkillActionTable action is P3, so
        // the hero gets its action back and only its facing is compared (as scripts/test-g211-odin-entity-port.mjs).
        const action=hero.action,animation={...hero.animation};
        L.handlers.onEntityUseSkillToAttack({SKID:cue.facts?.skl,AID:self.id,targetID:cue.facts?.t,level:cue.facts?.lv,attackMT:Number(cue.facts?.amo)||0,attackedMT:0,damage:0,count:1,action:6});
        hero.action=action;Object.assign(hero.animation,animation);
      }
      else if(cue.kind==='motion'){
        if(target)hero.lookTo(target.position[0],target.position[1]);
        attackBlock(hero,{leftDamage:cue.hand==='left'?1:0,attackMT:Number(cue.until)||0},Number(cue.speed)||0,0,Renderer,JOB_ID);
      }else if(cue.kind==='hurt')impending(hero,{attackedMT:Number(cue.next)||0});
    },
    // One rendered frame at t (EntityRender.js:117,120,350-352, once per t) and the hero's body as A0 would draw it from the ACT index
    // action * 8 + direction (EntityRender.js:796-800, an action it cannot draw as IDLE :365) with calcAnimation's frame.
    sample(t,count,intervalMs){
      L.setClock(t,t);
      if(sampled!==t){sampled=t;for(const entity of L.hosts.values())L.frame(entity);}
      const action=(hero.action<0?hero.ACTION.IDLE:hero.action)*8;
      return {action,dir:hero.direction,frame:L.calcAnimation(hero,L.act(count,intervalMs),'body',L.now()-hero.animation.tick)};
    }};
}

// The real app composition: real resolver wait, real positionOf; only the store is a fixture.
export async function composeA0(p,assets,{view:viewOptions={},hero:heroOptions={},importView=url => import(url)}={}){
  const holder={view:null,resolver:p.ctx.roAssetResolver},{lookApi:_fixtureLookApi,...store}=assets.appearanceOptions;
  const createElement=p.document.createElement;
  p.document.createElement=tag => {const element=createElement(tag);if(tag==='canvas'){const ctx=element.getContext('2d'),getContext=element.getContext;element.getContext=kind => kind==='webgl2'?getContext(kind):ctx;}return element;}; // Q3: 'webgl2' stays the page's own answer (the damage numbers' GL double), not the 2D recorder
  p.ctx.roAssetResolver={...holder.resolver,appearanceLookAssets:async () => assets.api};
  await p.compose(async url => {
    const real=await importView(url);
    return {createOdinCombatView:options => (holder.view=real.createOdinCombatView({...options,loadMonsters:async () => ({monsters:{}}),...viewOptions,
      heroOptions:{...options.heroOptions,...heroOptions,appearanceOptions:{...options.heroOptions.appearanceOptions,...store}}}))};
  });
  await p.ctx.roOdinScene;
  return holder;
}

// Runs the real app.js function up to its first statement after the state publish point.
// Everything past that point belongs to other panels; a stub stands in for what it reads.
export function runAppStatePush(p,name,incoming){
  const source=ts.createSourceFile('app.js',fs.readFileSync(new URL('app.js',dashboard),'utf8'),ts.ScriptTarget.Latest,true);
  const fn=source.statements.find(node => ts.isFunctionDeclaration(node) && node.name?.text===name);
  const stop=Symbol('publish point passed'),stub=new Proxy(function(){},{get:(_,key) => key===Symbol.toPrimitive?() => '':stub,apply:() => stub,construct:() => stub});
  Object.assign(p.ctx,{mergeDashboardState:(previous,next) => ({...previous,...next}),StateDelta:{removePaths(){}},stateDeltaClient:{authoritative:value => value},taskInProgress:() => false});
  const known=new Set(Object.getOwnPropertyNames(vm.runInContext('globalThis',p.ctx)));
  p.ctx.a0Scope=new Proxy({},{has:(_,key) => typeof key==='string' && !known.has(key),get:(_,key) => key===Symbol.unscopables?undefined:stub,set(_,key){if(key==='sessionStartedAt')throw stop;return true;}});
  try{vm.runInContext(`with(a0Scope){(${fn.getText(source)})(${JSON.stringify(incoming)});}`,p.ctx);assert.fail(`${name} never reached the publish point`);}
  catch(error){if(error!==stop)throw error;}
}
