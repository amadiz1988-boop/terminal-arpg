export { RAW_ACTIONS } from './appearance-raw-binary.mjs';

/** Binary parsing, palette conversion, LRU and rasterization live only in this worker.
 * One loader per browser shares ONE 96MiB ledger. Release each scene after use.
 * parts: [{role:'body',need:{kind:'body',job:'novice',sex:'male',color:0}}, ...]
 * Equipment need.name is the upstream suffix, NOT a numeric item id.
 * @param {{rootUrl:string,budgetBytes?:number,workerFactory?:()=>Worker}} options
 */
export function createRawAppearanceLoader({rootUrl,budgetBytes,workerFactory=()=>new Worker(new URL('./appearance-raw-worker.mjs',import.meta.url),{type:'module'})}) {
  const worker=workerFactory(),pending=new Map(),leases=new Set();let sequence=0,disposed=false;
  const fail=error=>{for(const row of pending.values())row.reject(error);pending.clear();};
  worker.onmessage=({data})=>{const row=pending.get(data.id);if(!row)return;pending.delete(data.id);if(data.error)row.reject(Error(data.error));else row.resolve(data.value);};
  function closeScene(scene){scene.image?.close?.();for(const image of scene.images??[])image.close?.();}
  function stop(error){for(const scene of leases)closeScene(scene);leases.clear();disposed=true;fail(error);worker.terminate();}
  worker.onerror=event=>stop(Error(event.message??'Appearance raw worker failed'));
  worker.onmessageerror=()=>stop(Error('Appearance raw worker message failed'));
  function call(method,args){if(disposed)return Promise.reject(Error('Appearance raw loader disposed'));if(pending.size>=128)return Promise.reject(Error('Appearance raw RPC budget'));return new Promise((resolve,reject)=>{const id=++sequence;pending.set(id,{resolve,reject});try{worker.postMessage({id,method,args});}catch(error){pending.delete(id);reject(error);}});}
  const ready=call('init',{rootUrl,budgetBytes});
  // Observe eager init failures even when no API is awaited; keep ready rejected.
  ready.catch(()=>{});
  async function release(scene){if(!leases.delete(scene))return;closeScene(scene);await call('release',scene.lease);}
  return {async scene(options){await ready;const scene=await call('scene',options);leases.add(scene);return scene;},release,
    async readyPalettes(){await ready;return call('readyPalettes');},async snapshot(){await ready;return call('snapshot');},
    dispose(){if(!disposed)stop(Error('Appearance raw loader disposed'));} };
}

/** Optional explicit-frame controller for S10; no RAF or game-state integration.
 * Draws the worker's cached raster, without another main-thread decoded cache.
 */
export function createRawAppearanceScene({loader,canvas}={}) {
  const ctx=canvas.getContext('2d');let current,generation=0,destroyed=false;
  return {async update(options){
    const g=++generation;let next;
    try {next=await loader.scene(options);}
    catch(error){if(g===generation){const old=current;current=null;ctx.clearRect(0,0,canvas.width,canvas.height);if(old)await loader.release(old);}throw error;}
    if(destroyed||g!==generation){await loader.release(next);return null;}const old=current;current=next;if(old)await loader.release(old);return next;
  },
    draw({x=0,y=0,scale=1}={}){ctx.clearRect(0,0,canvas.width,canvas.height);if(!current||destroyed)return;ctx.save();ctx.imageSmoothingEnabled=false;ctx.translate(x,y);ctx.scale(scale,scale);ctx.drawImage(current.image,current.bounds.left,current.bounds.top);ctx.restore();},
    async destroy(){destroyed=true;generation++;if(current){const old=current;current=null;await loader.release(old);}} };
}
