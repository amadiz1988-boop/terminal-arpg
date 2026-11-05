import { rawBrowserStore, probeRuntime } from '../../tests/ops/fixtures/appearance-raw-browser-case.mjs';
import { createLookAssets } from '../../ops/ro-stack/dashboard/ro-look-assets.mjs';
import { createRawAppearanceLoader } from '../../ops/ro-stack/dashboard/appearance-raw-loader.mjs';
import { createHash } from 'node:crypto';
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
