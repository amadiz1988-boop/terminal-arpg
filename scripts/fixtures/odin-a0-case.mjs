import { rawBrowserStore, probeRuntime } from '../../tests/ops/fixtures/appearance-raw-browser-case.mjs';
import { createLookAssets } from '../../ops/ro-stack/dashboard/ro-look-assets.mjs';

export function deferred(){let resolve,reject;const promise=new Promise((yes,no) => {resolve=yes;reject=no;});promise.catch(() => {});return {promise,resolve,reject};}
export function appearanceCase({dependency=null,gate=Promise.resolve()}={}){
  const store=rawBrowserStore(),api=createLookAssets({}),loaders=[];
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
