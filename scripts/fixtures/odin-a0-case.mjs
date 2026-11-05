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

// RBL Renderer/Entity/Entity.js:634-697, copied word for word; new entity 4 / 0 (:233, :767).
export function legacyLookTo(self,to_x,to_y){
  const x=Math.round(to_x-self.position[0]),y=Math.round(to_y-self.position[1]);let dir;
  if(x>=1)dir=y>=1?5:y===0?6:7;
  if(x===0)dir=y>=1?4:0;
  if(x<=-1)dir=y>=1?3:y===0?2:1;
  const prevDirection=self.direction;
  if(prevDirection===dir){self.headDir=0;return;}
  /* eslint-disable no-fallthrough */
  switch(((prevDirection-dir+8)%8)-4){
    case -3: if(self.headDir===2){self.direction=dir;self.headDir=0;break;}
    case -2: case -1: self.direction=(dir+9)%8;self.headDir=2;break;
    case 3: if(self.headDir===1){self.direction=dir;self.headDir=0;break;}
    case 2: case 1: self.direction=(dir+7)%8;self.headDir=1;break;
    case 0: switch(self.headDir){case 2:self.direction=(dir+9)%8;break;case 1:self.direction=(dir+7)%8;break;default:self.direction=dir;self.headDir=0;}break;
    default: self.direction=dir;
  }
}

// The real app composition: real resolver wait, real positionOf; only the store is a fixture.
export async function composeA0(p,assets,{view:viewOptions={},hero:heroOptions={},importView=url => import(url)}={}){
  const holder={view:null,resolver:p.ctx.roAssetResolver},{lookApi:_fixtureLookApi,...store}=assets.appearanceOptions;
  const createElement=p.document.createElement;
  p.document.createElement=tag => {const element=createElement(tag);if(tag==='canvas'){const ctx=element.getContext('2d');element.getContext=() => ctx;}return element;};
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
