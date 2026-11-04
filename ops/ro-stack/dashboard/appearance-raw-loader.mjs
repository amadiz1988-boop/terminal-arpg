export { RAW_ACTIONS } from './appearance-raw-binary.mjs';

/** Binary parsing, palette conversion, LRU and rasterization live only in this worker.
 * One loader per browser shares ONE 96MiB ledger. Release each scene after use.
 * parts: [{role:'body',need:{kind:'body',job:'novice',sex:'male',color:0}}, ...]
 * Equipment need.name is the upstream suffix, NOT a numeric item id.
 * @param {{rootUrl:string,budgetBytes?:number,workerFactory?:()=>Worker}} options
 */
export function createRawAppearanceLoader({rootUrl,budgetBytes,workerFactory=()=>new Worker(new URL('./appearance-raw-worker.mjs',import.meta.url),{type:'module'})}) {
  const worker=workerFactory(),pending=new Map(),leases=new Set(),releasing=new Map();let sequence=0,controls=0,disposed=false,background=Promise.resolve(),reclamation=Promise.resolve();
  const fail=error=>{for(const row of pending.values())row.reject(error);pending.clear();controls=0;};
  worker.onmessage=({data})=>{const row=pending.get(data.id);if(!row)return;pending.delete(data.id);if(row.control)controls--;if(data.error)row.reject(Error(data.error));else row.resolve(data.value);};
  function closeScene(scene){scene.image?.close?.();for(const image of scene.images??[])image.close?.();}
  function stop(error){for(const scene of leases)closeScene(scene);leases.clear();disposed=true;fail(error);worker.terminate();}
  worker.onerror=event=>stop(Error(event.message??'Appearance raw worker failed'));
  worker.onmessageerror=()=>stop(Error('Appearance raw worker message failed'));
  // One reserved reclamation RPC is independent of the 128 ordinary admissions.
  function call(method,args){if(disposed)return Promise.reject(Error('Appearance raw loader disposed'));const control=method==='release'||method==='releaseMany';if(control?controls>=1:pending.size-controls>=128)return Promise.reject(Error('Appearance raw RPC budget'));return new Promise((resolve,reject)=>{const id=++sequence;pending.set(id,{resolve,reject,control});if(control)controls++;try{worker.postMessage({id,method,args});}catch(error){pending.delete(id);if(control)controls--;reject(error);}});}
  const ready=call('init',{rootUrl,budgetBytes});
  // Observe eager init failures even when no API is awaited; keep ready rejected.
  ready.catch(()=>{});
  // One prefetch batch in the worker's queue at a time: a new action's first frame waits behind one batch, not behind every actor's.
  function queued(task){const run=background.then(task);background=run.catch(()=>{});return run;}
  // Separate from prefetch: one reclamation RPC in flight. Waiting entries each
  // own a distinct live lease, so the worker's 2048-row ledger also bounds this queue.
  function reclaimed(task){const run=reclamation.then(task);reclamation=run.catch(()=>{});return run;}
  async function releaseOwned(scenes,batch){
    const unique=[...new Set(scenes)],owned=unique.filter(scene=>leases.has(scene)&&!releasing.has(scene));
    const waiting=[...new Set(unique.map(scene=>releasing.get(scene)).filter(Boolean))];
    if(owned.length){
      const task=reclaimed(()=>call(batch?'releaseMany':'release',batch?owned.map(scene=>scene.lease):owned[0].lease)).then(()=>{
        // A rejection must leave the only owner intact so a later call can retry.
        for(const scene of owned)if(leases.delete(scene))closeScene(scene);
      }).finally(()=>{for(const scene of owned)releasing.delete(scene);});
      for(const scene of owned)releasing.set(scene,task);waiting.push(task);
    }
    await Promise.all(waiting);
  }
  function release(scene){return releaseOwned([scene],false);}
  // One RPC for a whole evicted action; duplicates share an in-flight confirmation.
  function releaseAll(scenes){return releaseOwned(scenes,true);}
  return {async scene(options){await ready;const scene=await call('scene',options);if(disposed){closeScene(scene);throw Error('Appearance raw loader disposed');}leases.add(scene);return scene;},
    async scenes(options,{prefetch=false}={}){await ready;const send=async()=>{const batch=await call('scenes',options);if(disposed){for(const scene of new Set(batch.items))closeScene(scene);throw Error('Appearance raw loader disposed');}for(const scene of batch.items)leases.add(scene);return batch;};return prefetch?queued(send):send();},
    release,releaseAll,
    async readyPalettes(){await ready;return call('readyPalettes');},async snapshot(){await ready;return call('snapshot');},
    dispose(){if(!disposed)stop(Error('Appearance raw loader disposed'));} };
}

/** One-shot preview: every update is a worker round trip. Per-frame drawing uses createRawAppearanceActor.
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

const PREFETCH_BATCH=3;

// A real task boundary, never a Promise/microtask fallback. One pending callback
// owns its abort signal or two ports; cancellation settles it and closes both ports.
function appearanceTask(run){
  let resolve,reject,closed=false,channel,controller;
  const promise=new Promise((yes,no)=>{resolve=yes;reject=no;});
  const close=()=>{channel?.port1.close();channel?.port2.close();};
  const invoke=()=>{if(closed)return;closed=true;close();try{resolve(run());}catch(error){reject(error);}};
  if(globalThis.scheduler?.postTask){
    controller=new AbortController();
    globalThis.scheduler.postTask(invoke,{signal:controller.signal}).catch(error=>{if(!closed){closed=true;reject(error);}});
  }else{
    channel=new MessageChannel();channel.port1.onmessage=invoke;channel.port2.postMessage(null);
  }
  return {promise,cancel(){if(closed)return;closed=true;controller?.abort();close();resolve();}};
}

/** Per-frame actor for S10. update/draw are synchronous and never wait on the worker, like RBL
 * EntityRender.js renderElement drawing already-loaded files each frame. Composites are held by
 * (action,dir,frame); the first request for an action sends that frame alone, then prefetches the rest in small batches.
 * A miss keeps the last frame on screen. Leases stay in the worker's single 96MiB ledger.
 * Caller clears the canvas once per frame, then update()+draw() per actor; one actor per appearance.
 * @param {{loader:object,ctx:CanvasRenderingContext2D,parts:object[],appearanceHash:string,maxActions?:number}} options
 */
export function createRawAppearanceActor({loader,ctx,parts,appearanceHash,maxActions=4}={}) {
  const sets=new Map(),retired=new Set(),garbage=new Set(),jobs=new Set();let current=null,active=null,destroyed=false,hits=0,misses=0,rpcs=0,watching=false;
  function defer(run){const job=appearanceTask(run);jobs.add(job);job.promise.then(()=>jobs.delete(job),()=>jobs.delete(job));return job;}
  function releasable(scene){if(scene===current){scene.orphan=true;return false;}return true;}
  // Retain ownership until dispatch/ack, including when destroy cancels dispatch.
  function free(scenes){for(const scene of scenes)garbage.add(scene);const run=()=>loader.releaseAll(scenes).then(()=>{for(const scene of scenes)garbage.delete(scene);}).catch(()=>{});defer(run);}
  function drop(scene){if(releasable(scene))free([scene]);}
  function drainSet(set){
    const scenes=[];
    for(let n=0;n<PREFETCH_BATCH;n++){const row=set.frames.entries().next();if(row.done)break;const [index,scene]=row.value;set.frames.delete(index);if(releasable(scene))scenes.push(scene);}
    if(scenes.length)free(scenes);
    if(set.frames.size)defer(()=>drainSet(set));else retired.delete(set);
  }
  function closeSet(set){set.dead=true;set.start?.cancel();if(set.frames.size){retired.add(set);defer(()=>drainSet(set));}}
  function watchPalette(revision){
    if(watching)return;watching=true;
    loader.readyPalettes().then(ready=>{
      watching=false;if(destroyed||ready.revision===revision)return;
      for(const [key,set] of sets)if(set!==active){sets.delete(key);closeSet(set);}
      if(active)active.task=refill(active).catch(error=>{active.error=error;});
    }).catch(()=>{watching=false;});
  }
  async function fetchFrames(set,frames,prefetch){
    rpcs++;const batch=await loader.scenes({parts,appearanceHash,action:set.action,dir:set.dir,frames},{prefetch});
    if(set.dead||destroyed){await loader.releaseAll(batch.items).catch(()=>{});return;}
    // RBL clamps each file's own frame count, so the action lasts as long as its longest part.
    set.count=batch.count;
    for(let n=0;n<frames.length;n++){const index=Math.min(frames[n],set.count-1),old=set.frames.get(index);set.frames.set(index,batch.items[n]);if(old)drop(old);}
    if(batch.palettePending)watchPalette(batch.paletteRevision);
  }
  async function fetchAll(set,rest){for(let n=0;n<rest.length&&!set.dead&&!destroyed;n+=PREFETCH_BATCH)await defer(async()=>{if(!set.dead&&!destroyed)await fetchFrames(set,rest.slice(n,n+PREFETCH_BATCH),true);}).promise;}
  async function fill(set,start){
    await fetchFrames(set,[start],false);
    const rest=[];for(let n=1;n<set.count;n++){const i=(Math.min(start,set.count-1)+n)%set.count;if(!set.frames.has(i))rest.push(i);}
    await fetchAll(set,rest);
  }
  function refill(set){return fetchAll(set,[...set.frames.keys()]);}
  function open(action,dir,frame){const set={action,dir,frames:new Map(),count:0,dead:false,error:null};set.start=defer(()=>fill(set,frame));set.task=set.start.promise.catch(error=>{set.error=error;});return set;}
  return {
    update({action='stand',dir=0,frame=0}={}){
      if(destroyed)return {hit:false,count:0,error:'Appearance raw actor destroyed'};
      // Same action as last frame: already newest in the LRU, so no key string and no Map write per frame.
      let set=active;if(!set||set.action!==action||set.dir!==dir){const key=`${action}:${dir}`;set=sets.get(key);
        if(set){sets.delete(key);sets.set(key,set);}
        else{
          set=open(action,dir,frame);sets.set(key,set);
          for(const [k,old] of sets){if(sets.size<=maxActions)break;if(old!==set){sets.delete(k);closeSet(old);}}
        }
        active=set;
      }
      const scene=set.count?set.frames.get(Math.min(frame,set.count-1)):null;
      if(scene){hits++;if(scene!==current){const old=current;current=scene;if(old?.orphan)free([old]);}}
      else misses++;
      return {hit:Boolean(scene),count:set.count,error:set.error?.message??null};
    },
    draw({x=0,y=0,scale=1}={}){
      if(!current||destroyed)return false;
      ctx.save();ctx.imageSmoothingEnabled=false;ctx.translate(x,y);ctx.scale(scale,scale);ctx.drawImage(current.image,current.bounds.left,current.bounds.top);ctx.restore();return true;
    },
    async settled(){await Promise.all([...sets.values()].map(set=>set.task));while(jobs.size)await Promise.allSettled([...jobs].map(job=>job.promise));},
    snapshot:()=>({hits,misses,rpcs,actions:sets.size}),
    async destroy(){
      destroyed=true;for(const job of jobs)job.cancel();const scenes=new Set(garbage);garbage.clear();if(current)scenes.add(current);current=null;
      for(const set of [...sets.values(),...retired]){set.dead=true;for(const scene of set.frames.values())scenes.add(scene);set.frames.clear();}sets.clear();retired.clear();active=null;
      await loader.releaseAll([...scenes]).catch(()=>{});
      while(jobs.size)await Promise.allSettled([...jobs].map(job=>job.promise));
    } };
}
