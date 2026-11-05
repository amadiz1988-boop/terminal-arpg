import { RAW_ACTIONS } from './appearance-raw-binary.mjs';
import { createRawLedger } from './appearance-raw-runtime.mjs';
import { rawProgramBytes, RAW_ROW_STRIDE } from './appearance-raw-program.mjs';
export { RAW_ACTIONS } from './appearance-raw-binary.mjs';

const UNUSED_MS=30000,WORKER_ALLOWANCE=1048576,RPC_LIMIT=128,BUILD_MS=20000,CANCEL_MS=2000;
const buildError=code=>Object.assign(Error(code),{code});
const closeReply=value=>{for(const page of value?.pages??[])page.image?.close?.();};

/** prepare is called on appearance changes, outside RAF. It resolves at the first,
 * unmerged program; handle.settled resolves after head optimization / PAL refresh.
 * A prepared handle is shared; retain/release are synchronous main-thread ownership.
 * One loader owns the 96MiB total ledger, including in-flight worker reservations.
 * @param {{rootUrl?:string,budgetBytes?:number,workerFactory?:()=>Pick<Worker,'postMessage'|'terminate'> & Partial<Pick<Worker,'onmessage'|'onerror'|'onmessageerror'>>,now?:()=>number,autoCollect?:boolean}} options */
export function createRawAppearanceLoader({rootUrl,budgetBytes=96*1048576,workerFactory=()=>new Worker(new URL('./appearance-raw-worker.mjs',import.meta.url),{type:'module'}),now=()=>performance.now(),autoCollect=true}={}) {
  const ledger=createRawLedger(budgetBytes),pending=new Map(),looks=new Map(),pages=new Map(),builds=new Set(),buildQueue=[],admissions=new Set();
  let worker,ready,disposed=false,sequence=0,buildSequence=0,failure,timer,idleTimer,idleNative=false;
  ledger.reserve('worker-palettes',Math.min(WORKER_ALLOWANCE,Math.floor(budgetBytes/16)));
  function clearDeadline(row){clearTimeout(row.deadline);clearTimeout(row.ackTimer);}
  function retireWorker(owner){
    owner.terminate();if(worker===owner){worker=null;ready=null;}
    for(const [id,row] of pending)if(row.owner===owner){clearDeadline(row);pending.delete(id);row.reject(buildError('APPEARANCE_BUILD_TIMEOUT'));}
  }
  // Keep the RPC (and its reservation/borrow pins) until ACK or termination.
  function cancelBuild(id,row){
    if(pending.get(id)!==row)return;row.cancelling=true;
    row.ackTimer=setTimeout(()=>retireWorker(row.owner),CANCEL_MS);
    try{row.owner.postMessage({id,method:'cancel',args:{id}});}catch{retireWorker(row.owner);}
  }
  function call(method,args,onStage){if(disposed)return Promise.reject(failure??Error('Appearance raw loader disposed'));if(pending.size>=RPC_LIMIT)return Promise.reject(Error('Appearance raw RPC budget'));
    return new Promise((resolve,reject)=>{const id=++sequence,row={resolve,reject,onStage,owner:worker};pending.set(id,row);
      if(method==='buildLook')row.deadline=setTimeout(()=>cancelBuild(id,row),BUILD_MS);
      try{worker.postMessage({id,method,args});}catch(error){clearDeadline(row);pending.delete(id);reject(error);}});
  }
  function initialize(){
    if(ready)return ready;worker=workerFactory();const owner=worker,stop=error=>{if(owner===worker)shutdown(error);};
    worker.onmessage=({data})=>{
      const row=pending.get(data.id);
      if(owner!==worker||!row){closeReply(data.stage);closeReply(data.value);return;}
      if(row.cancelling){closeReply(data.stage);closeReply(data.value);if(data.cancelled===true){clearDeadline(row);pending.delete(data.id);row.reject(buildError('APPEARANCE_BUILD_TIMEOUT'));}return;}
      if(data.stage){if(row.stageError){closeReply(data.stage);return;}try{row.onStage(data.stage);}catch(error){row.stageError=error;}return;}
      clearDeadline(row);pending.delete(data.id);if(data.error||row.stageError)row.reject(row.stageError??Error(data.error));else row.resolve(data.value);
    };
    worker.onerror=event=>{if(owner===worker)stop(Error(event.message??'Appearance raw worker failed'));};
    worker.onmessageerror=()=>stop(Error('Appearance raw worker message failed'));
    ready=call('init',{rootUrl});ready.catch(()=>{});return ready;
  }
  initialize();
  function releaseView(view,time=now()){if(!view)return;ledger.remove(view.key);for(const page of view.resources){page.refs--;if(!page.refs)page.unusedAt=time;}}
  function removeLook(row){if(row.refs||row.loading)return false;looks.delete(row.key);releaseView(row.optimized,row.unusedAt);releaseView(row.base,row.unusedAt);row.current=null;return true;}
  function collect(time=now(),limit=5){limit=Math.min(5,Math.max(0,limit|0));let removed=0;
    const closeUnused=resources=>{for(const page of resources)if(time-page.unusedAt>=UNUSED_MS&&!page.refs){pages.delete(page.key);ledger.remove('page:'+page.key);}};
    // A look variant and all its now-unowned pages are one collection unit, not
    // one unit per page. Shared or borrowed pages remain pinned independently.
    for(const row of looks.values()){
      if(removed>=limit)break;
      if(!row.refs&&!row.loading&&time-row.unusedAt>=UNUSED_MS){
        const resources=new Set([...(row.base?.resources??[]),...(row.optimized?.resources??[])]);
        if(removeLook(row)){closeUnused(resources);removed++;}
      }
    }
    // Pages whose final pin was a build borrow can outlive their look row.
    // Group those by the SPR/PAL/tint (or head direction) prefix of the page key.
    const variants=new Map();
    for(const page of pages.values())if(!page.refs&&time-page.unusedAt>=UNUSED_MS){
      const group=page.key.split('|',1)[0];let resources=variants.get(group);
      if(!resources)variants.set(group,resources=[]);resources.push(page);
    }
    for(const resources of variants.values()){if(removed>=limit)break;for(const page of resources){pages.delete(page.key);ledger.remove('page:'+page.key);}removed++;}
    return removed;
  }
  function scheduleCollect(){
    if(disposed||idleTimer!==undefined)return;
    const run=deadline=>{idleTimer=undefined;if(disposed)return;if(!deadline||deadline.timeRemaining()>0){if(collect()<5)return;}scheduleCollect();};
    idleNative=typeof globalThis.requestIdleCallback==='function';
    idleTimer=idleNative?globalThis.requestIdleCallback(run):setTimeout(run,0);
  }
  function dropHeads(){for(const row of looks.values())if(row.optimized){const old=row.optimized;row.current=row.base;row.optimized=null;releaseView(old);}
    // Optional heads have no 30-second retention requirement under pressure.
    for(const [key,page] of pages)if(page.head&&!page.refs){pages.delete(key);ledger.remove('page:'+key);}
  }
  function drainBuilds(){
    while(!disposed&&buildQueue.length){
      collect();while(budgetBytes-ledger.snapshot().totalBytes<48*1048576&&collect()){}
      let free=budgetBytes-ledger.snapshot().totalBytes;
      const reserved=[...builds].reduce((sum,tx)=>sum+tx.remaining,0);
      // Only retained resources are pressure. Another build's unused reservation
      // is not a reason to discard heads or reject an otherwise affordable look.
      if(free+reserved<48*1048576){dropHeads();free=budgetBytes-ledger.snapshot().totalBytes;}
      const bytes=Math.min(48*1048576,free+reserved);
      if(builds.size&&free<bytes)return;
      const next=buildQueue.shift();
      if(bytes<1048576){next.reject(Error('MEMORY_BUDGET'));continue;}
      const key='build:'+ ++buildSequence,tx={key,bytes,remaining:bytes,task:next.task};ledger.reserve(key,bytes);builds.add(tx);next.task.tx=tx;next.resolve(tx);
    }
  }
  function admit(task){
    if(admissions.size>=RPC_LIMIT){
      const oldest=[...admissions].find(candidate=>!candidate.tx),error=buildError('APPEARANCE_QUEUE_DROPPED');
      if(!oldest)throw error;
      oldest.error=error;oldest.dropped=true;admissions.delete(oldest);
      // Evict the build, not a delivered or retained look's resource ownership.
      const row=oldest.row;
      if(!row.delivered&&!row.refs){row.reject(error);looks.delete(row.key);}
      const index=buildQueue.findIndex(next=>next.task===oldest);if(index>=0)buildQueue.splice(index,1)[0].reject(error);
    }
    admissions.add(task);
  }
  function reserveBuild(task){return new Promise((resolve,reject)=>{buildQueue.push({resolve,reject,task});drainBuilds();});}
  function releaseBuild(tx){ledger.remove(tx.key);builds.delete(tx);tx.task.tx=null;admissions.delete(tx.task);drainBuilds();}
  function spend(tx,key,bytes,close){if(bytes>tx.remaining)throw Error('MEMORY_BUDGET');tx.remaining-=bytes;ledger.settle(tx.key,tx.remaining);ledger.reserve(key,bytes,true,close);}
  function install(row,result,tx){
    if(disposed||!looks.has(row.key)){closeReply(result);return;}
    const inserted=[],handled=new Set(),warmKey='warmup:'+tx.key;
    let warmCanvas;
    try {
      for(const incoming of result.pages){
        if(pages.has(incoming.key)){incoming.image.close();handled.add(incoming.image);continue;}
        const page={...incoming,refs:0,unusedAt:now(),head:incoming.key.startsWith('head:')};
        spend(tx,'page:'+page.key,page.bytes+page.key.length*2,()=>page.image.close());pages.set(page.key,page);inserted.push(page);handled.add(page.image);
      }
      // Worker messages are tasks outside RAF. Touch each new bitmap before the
      // program becomes visible; shared pages have already been warmed by adoption.
      if(inserted.length){
        spend(tx,warmKey,4,()=>{if(warmCanvas){warmCanvas.width=0;warmCanvas.height=0;}});
        warmCanvas=new OffscreenCanvas(1,1);const warmContext=warmCanvas.getContext('2d');
        if(!warmContext)throw Error('Appearance raw warmup context unavailable');
        for(const page of inserted)warmContext.drawImage(page.image,0,0,1,1);
      }
      const resources=result.pageKeys.map(key=>{const page=pages.get(key);if(!page)throw Error('missing atlas page');return page;});
      const key=`program:${row.key}:${++sequence}`;spend(tx,key,rawProgramBytes(result.program));
      const view={key,program:result.program,pages:resources.map(p=>p.image),resources,paletteRevision:result.paletteRevision,palettePending:result.palettePending,paletteKeys:result.paletteKeys,stage:result.stage};
      for(const page of resources)page.refs++;
      if(result.stage==='base'){
        const oldBase=row.base,oldOptimized=row.optimized;
        row.base=view;row.optimized=null;row.current=view;
        releaseView(oldOptimized);releaseView(oldBase);
      }else{const old=row.optimized;row.optimized=view;row.current=view;releaseView(old);}
      row.resolve(row);row.delivered=true;
    }catch(error){for(const page of inserted)if(!page.refs){pages.delete(page.key);ledger.remove('page:'+page.key);}for(const page of result.pages)if(!handled.has(page.image))page.image.close();throw error;}
    finally{ledger.remove(warmKey);}
  }
  function start(row){
    const task={row,loading:true,dropped:false,error:null,tx:null,palettePending:0,settled:null};row.task=task;
    let tx;
    const settled=(async()=>{
      try {
        admit(task);
        await initialize();if(disposed)throw failure??Error('Appearance raw loader disposed');if(task.dropped)throw task.error;
        tx=await reserveBuild(task);if(disposed)throw failure??Error('Appearance raw loader disposed');
        await initialize();
        // A known page is a borrowed worker dependency until every stage arrives.
        // Collection must not close it between advertising its key and adoption.
        const borrowed=[...pages.values()];for(const page of borrowed)page.refs++;
        let result;
        try{result=await call('buildLook',{...row.look,reservationBytes:tx.bytes,knownPages:borrowed.map(p=>p.key)},stage=>install(row,stage,tx));}
        finally{for(const page of borrowed)page.refs--;}
        if(disposed)throw failure??Error('Appearance raw loader disposed');
        if(!row.delivered)throw Error('Appearance raw build returned no program');
        row.workerPeakBytes=Math.max(row.workerPeakBytes??0,result.workerPeakBytes??0);
        releaseBuild(tx);tx=null;
        // Refresh only this look's PAL dependencies, not all PAL tasks in the worker.
        const view=row.current;task.palettePending=view.palettePending;
        if(task.palettePending){
          const readyPal=await call('readyPalettes',view.paletteKeys);task.palettePending=0;
          if(!disposed&&readyPal.revision!==view.paletteRevision&&!readyPal.errors.some(([key])=>view.paletteKeys.includes(key))){
            return await start(row);
          }
        }
        return row;
      }catch(error){task.error=error;if(!row.delivered){row.reject(error);if(looks.get(row.key)===row)looks.delete(row.key);}throw error;}
      finally{if(tx)releaseBuild(tx);admissions.delete(task);task.loading=false;row.unusedAt=now();}
    })();
    // Base remains usable if optional work fails. Observe failures without turning
    // an explicit settled() wait into success. Each build owns its terminal state.
    settled.catch(()=>{});task.settled=settled;return settled;
  }
  function prepare(look){
    if(disposed)return Promise.reject(failure??Error('Appearance raw loader disposed'));
    const key=JSON.stringify([look.appearanceHash,look.parts]);let row=looks.get(key);
    if(row?.delivered&&row.task.dropped&&!row.loading)start(row);
    if(row){row.unusedAt=now();return row.promise;}
    row={key,look:{parts:look.parts,appearanceHash:look.appearanceHash,mergeHeads:look.mergeHeads},refs:0,unusedAt:now(),task:null,get loading(){return this.task?.loading??false;},get settled(){return this.task?.settled;},current:null,base:null,optimized:null,delivered:false};
    row.promise=new Promise((resolve,reject)=>{row.resolve=resolve;row.reject=reject;});looks.set(key,row);start(row);return row.promise;
  }
  function retain(row){if(disposed||looks.get(row.key)!==row)throw Error('Appearance raw handle unavailable');row.refs++;return row;}
  function release(row){if(!row||looks.get(row.key)!==row||!row.refs)return;row.refs--;if(!row.refs)row.unusedAt=now();}
  function shutdown(error){if(disposed)return;disposed=true;failure=error;clearInterval(timer);
    if(idleTimer!==undefined){if(idleNative)globalThis.cancelIdleCallback?.(idleTimer);else clearTimeout(idleTimer);idleTimer=undefined;}
    for(const next of buildQueue)next.reject(error);buildQueue.length=0;builds.clear();
    for(const row of looks.values()){row.reject(error);row.current=null;}looks.clear();
    for(const row of pending.values()){clearDeadline(row);row.reject(error);}pending.clear();admissions.clear();pages.clear();ledger.clear();worker?.terminate();
  }
  if(autoCollect){timer=setInterval(()=>scheduleCollect(),10000);timer.unref?.();}
  return {prepare,retain,release,collect,
    snapshot:()=>({...ledger.snapshot(),looks:looks.size,pages:pages.size,liveLooks:[...looks.values()].filter(r=>r.refs>0).length,workerPeakBytes:Math.max(0,...[...looks.values()].map(r=>r.workerPeakBytes??0))}),
    async readyPalettes(keys){if(disposed)throw failure??Error('Appearance raw loader disposed');await initialize();return call('readyPalettes',keys);},
    dispose(){shutdown(Error('Appearance raw loader disposed'));}};
}

/** All action/direction/frame changes are integer table lookups. No action cache,
 * async work, Map, string keys, returned objects, or resource accounting in draw.
 * Caller owns the frame state and clears the shared canvas once per frame. */
export function createRawAppearanceActor({loader,ctx,parts,appearanceHash}={}) {
  let current=null,destroyed=false,generation=0,action=0,dir=0,frame=0,visible=true,preparation=Promise.resolve();
  function prepare(look){const g=++generation;
    const task=loader.prepare(look).then(next=>{
      if(destroyed||g!==generation)return null;
      loader.retain(next);const old=current;current=next;loader.release(old);return next;
    });preparation=task;task.catch(()=>{});return task;
  }
  if(parts)prepare({parts,appearanceHash});
  return {prepare,
    update(state){action=typeof state.action==='number'?state.action:RAW_ACTIONS[state.action??'stand'];dir=state.dir??0;frame=state.frame??0;return Boolean(current?.current)&&!destroyed;},
    draw(state){
      if(destroyed||!visible||!current?.current)return false;
      const view=current.current,P=view.program,F=P.starts,R=P.rows,A=view.pages;
      const act=state?.action===undefined?action:typeof state.action==='number'?state.action:RAW_ACTIONS[state.action];
      const direction=state?.dir??dir,requested=state?.frame??frame,i=act+direction,count=P.indexCount[i];
      if(!count||requested<0)return false;
      const f=P.indexStart[i]+(requested<count?requested:count-1),x=state?.x??0,y=state?.y??0,scale=state?.scale??1;
      ctx.save();ctx.imageSmoothingEnabled=false;
      for(let r=F[f]*RAW_ROW_STRIDE,end=F[f+1]*RAW_ROW_STRIDE;r<end;r+=RAW_ROW_STRIDE){
        const w=R[r+3],h=R[r+4];ctx.globalAlpha=R[r+12];
        if(R[r+7]===0)ctx.drawImage(A[R[r]],R[r+1],R[r+2],w,h,x+(R[r+5]-w/2)*scale,y+(R[r+6]-h/2)*scale,w*scale,h*scale);
        else{ctx.save();ctx.transform(R[r+8]*scale,R[r+9]*scale,R[r+10]*scale,R[r+11]*scale,x+R[r+5]*scale,y+R[r+6]*scale);ctx.drawImage(A[R[r]],R[r+1],R[r+2],w,h,-w/2,-h/2,w,h);ctx.restore();}
      }
      ctx.restore();return true;
    },
    setVisible(value){visible=Boolean(value);},
    async settled(){await preparation;const row=current;if(row)await row.settled;},
    destroy(){if(destroyed)return;destroyed=true;generation++;const old=current;current=null;loader.release(old);}};
}
