import assert from 'node:assert/strict';
import { createRawAppearanceActor,createRawAppearanceLoader } from '../../../ops/ro-stack/dashboard/appearance-raw-loader.mjs';
const flush=async()=>{for(let n=0;n<16;n++)await Promise.resolve();};
export const appearance={parts:[{role:'body',need:{kind:'body',job:'novice',sex:'male'}}],appearanceHash:'a'.repeat(16)};
export function simpleProgram(){
  const indexStart=new Uint32Array(104),indexCount=new Uint32Array(104),starts=new Uint32Array(209),rows=new Float64Array(208*13);
  for(let i=0;i<104;i++){indexStart[i]=i*2;indexCount[i]=2;}
  for(let i=0;i<208;i++){starts[i]=i;rows.set([0,0,0,2,1,i,0,0,1,0,0,1,1],i*13);}starts[208]=208;
  return {indexStart,indexCount,starts,rows};
}
export function scriptedWorker({automatic=true,optimize=false,shared=true}={}){
  globalThis.OffscreenCanvas??=class{constructor(width,height){this.width=width;this.height=height;}getContext(){return {drawImage(image){assert.equal(image.closed,0,'warmup bitmap cannot be closed');}};}};
  const posted=[],images=[],waiting=[];let serial=0;
  function stage(request,kind='base'){
    const key=kind==='base'?(shared?'component:shared':'component:'+request.args.appearanceHash):'head:'+request.args.appearanceHash;
    const image={id:key,closed:0,close(){this.closed++;}};images.push(image);
    const keys=kind==='base'?[key]:[(shared?'component:shared':'component:'+request.args.appearanceHash),key],program=simpleProgram();
    if(kind!=='base')for(let i=0;i<program.rows.length;i+=13)program.rows[i]=1;
    const pages=request.args.knownPages.includes(key)?[]:[{key,image,width:512,height:512,bytes:1048576}];
    worker.onmessage({data:{id:request.id,stage:{stage:kind,pageKeys:keys,pages,program,paletteRevision:0,palettePending:0,paletteKeys:[]}}});return image;
  }
  const finish=request=>worker.onmessage({data:{id:request.id,value:{workerPeakBytes:2*1048576}}});
  const worker={posted,images,waiting,stage,finish,terminated:0,postMessage(message){posted.push(message);
    if(message.method==='init'||message.method==='readyPalettes')queueMicrotask(()=>this.onmessage({data:{id:message.id,value:message.method==='init'?true:{revision:0,errors:[]}}}));
    else if(message.method==='buildLook'){message.serial=++serial;waiting.push(message);if(automatic)queueMicrotask(()=>{stage(message);if(optimize)stage(message,'optimized');finish(message);});}
  },terminate(){this.terminated++;}};return worker;
}
export function fakeContext(){return {drawn:[],save(){},restore(){},transform(){},drawImage(image,...args){assert.equal(image.closed,0,'visible bitmap cannot be closed');this.drawn.push({image,args});}};}
export async function actorAssertions(){
  const worker=scriptedWorker(),loader=createRawAppearanceLoader({rootUrl:'https://fixture.invalid/root.aaaaaaaaaaaaaaaa.json',workerFactory:()=>worker,autoCollect:false});
  const ctx=fakeContext(),actor=createRawAppearanceActor({loader,ctx,...appearance});
  try{
    assert.equal(actor.draw(),false);await actor.settled();const before=worker.posted.length;
    const getDescriptor=Object.getOwnPropertyDescriptor(Map.prototype,'get'),setDescriptor=Object.getOwnPropertyDescriptor(Map.prototype,'set');let maps=0;
    Map.prototype.get=function(...args){maps++;return Reflect.apply(getDescriptor.value,this,args);};Map.prototype.set=function(...args){maps++;return Reflect.apply(setDescriptor.value,this,args);};
    try{for(let i=0;i<100;i++){assert.equal(actor.update({action:(i%13)*8,dir:i%8,frame:i%2}),true,'update returns a primitive');assert.equal(actor.draw({x:10,y:20}),true);}}
    finally{Object.defineProperty(Map.prototype,'get',getDescriptor);Object.defineProperty(Map.prototype,'set',setDescriptor);}
    assert.equal(maps,0,'draw/update do no Map work');await flush();assert.equal(worker.posted.length,before,'action changes never load or RPC');
    actor.draw({action:40,dir:0,frame:99});assert.equal(ctx.drawn.at(-1).args[4],80,'frame overflow clamps to the last authored frame');
    actor.setVisible(false);assert.equal(actor.draw(),false);actor.setVisible(true);assert.equal(actor.draw(),true);assert.equal(worker.posted.length,before,'showing again does not load');
    actor.destroy();assert.equal(actor.draw(),false);
  }finally{actor.destroy();loader.dispose();}
}
export async function lifecycleAssertions(){
  let clock=0;const worker=scriptedWorker({automatic:false,shared:false}),loader=createRawAppearanceLoader({rootUrl:'https://fixture.invalid/root.aaaaaaaaaaaaaaaa.json',workerFactory:()=>worker,now:()=>clock,autoCollect:false});
  const ctx=fakeContext(),actor=createRawAppearanceActor({loader,ctx});
  try{
    const p=actor.prepare(appearance);await flush();const first=worker.waiting[0];assert.ok(first,'preparation RPC sent');assert.ok(loader.snapshot().totalBytes>=first.args.reservationBytes,'reserve before RPC');
    const original=worker.stage(first);await p;assert.equal(actor.draw(),true,'base stage is immediately usable before optimization');
    worker.stage(first,'optimized');worker.finish(first);await actor.settled();assert.equal(actor.draw(),true);assert.ok(ctx.drawn.at(-1).image.id.startsWith('head:'));
    const next=actor.prepare({...appearance,appearanceHash:'b'.repeat(16)});await flush();assert.equal(actor.draw(),true,'old look stays until new base');
    assert.equal(original.closed,0,'old pages are retained until the atomic swap');const request=worker.waiting[1],newImage=worker.stage(request);await next;worker.finish(request);await actor.settled();
    assert.equal(actor.draw(),true);assert.equal(ctx.drawn.at(-1).image,newImage,'new program and new pages switch together');
    clock=29999;for(let i=0;i<3;i++)loader.collect(clock);assert.equal(original.closed,0,'30 second retention');
    clock=30000;for(let i=0;i<3;i++)loader.collect(clock);assert.equal(original.closed,1,'unused old pages close after 30 seconds');assert.equal(newImage.closed,0,'live page never reclaimed');
    actor.destroy();clock+=30000;for(let i=0;i<4;i++)loader.collect(clock);assert.equal(newImage.closed,1);assert.equal(loader.snapshot().totalBytes,1048576,'only bounded worker PAL allowance remains');
    loader.dispose();assert.equal(loader.snapshot().totalBytes,0,'dispose clears the complete ledger');assert.equal(newImage.closed,1,'idempotent close');
  }finally{actor.destroy();loader.dispose();}
}
export async function sharingAssertions(){
  let clock=0;const worker=scriptedWorker(),loader=createRawAppearanceLoader({rootUrl:'https://fixture.invalid/root.aaaaaaaaaaaaaaaa.json',workerFactory:()=>worker,now:()=>clock,autoCollect:false});
  try{
    const one=loader.prepare(appearance),duplicate=loader.prepare({...appearance});one.catch(()=>{});duplicate.catch(()=>{});assert.equal(one,duplicate,'same look prepare coalesces');
    const a=await one;await a.settled;loader.retain(a);loader.retain(a);
    const b=await loader.prepare({...appearance,appearanceHash:'b'.repeat(16)});await b.settled;loader.retain(b);
    assert.equal(worker.posted.filter(m=>m.method==='buildLook').length,2);assert.equal(loader.snapshot().pages,1,'file-level atlas shared across looks');
    loader.release(a);clock=30000;for(let i=0;i<4;i++)loader.collect(clock);assert.equal(worker.images[0].closed,0,'second owner pins same look');
    loader.release(a);clock=60000;for(let i=0;i<4;i++)loader.collect(clock);assert.equal(worker.images[0].closed,0,'other look pins common page');
    loader.release(b);clock=90000;for(let i=0;i<4;i++)loader.collect(clock);assert.equal(worker.images[0].closed,1,'last owner releases common page exactly once');
  }finally{loader.dispose();}
}
export async function inFlightSharingAssertions(){
  let clock=0;const worker=scriptedWorker({automatic:false}),loader=createRawAppearanceLoader({rootUrl:'https://fixture.invalid/root.aaaaaaaaaaaaaaaa.json',workerFactory:()=>worker,now:()=>clock,autoCollect:false});
  try{
    const first=loader.prepare(appearance);await flush();const image=worker.stage(worker.waiting[0]);worker.finish(worker.waiting[0]);const a=await first;await a.settled;
    loader.retain(a);loader.release(a);clock=29999;
    const next=loader.prepare({...appearance,appearanceHash:'b'.repeat(16)});next.catch(()=>{});await flush();const request=worker.waiting[1];assert.ok(request.args.knownPages.includes(image.id));
    clock=30000;for(let i=0;i<4;i++)loader.collect(clock);
    assert.equal(image.closed,0,'a page advertised to an in-flight build stays owned until its reply');
    worker.stage(request);worker.finish(request);const b=await next;await b.settled;loader.retain(b);
    assert.equal(image.closed,0,'the new look adopts the shared page before the build pin is released');
  }finally{loader.dispose();}
}
export async function lateAssertions(){
  for(const mode of ['pending','resolved']){
    const worker=scriptedWorker({automatic:false}),loader=createRawAppearanceLoader({rootUrl:'https://fixture.invalid/root.aaaaaaaaaaaaaaaa.json',workerFactory:()=>worker,autoCollect:false});
    const preparing=loader.prepare(appearance);preparing.catch(()=>{});await flush();const request=worker.waiting[0];let image;
    if(mode==='resolved')image=worker.stage(request);
    loader.dispose();if(mode==='pending')image=worker.stage(request);
    if(mode==='pending')await assert.rejects(preparing,/disposed/);else await preparing;
    assert.equal(image.closed,1,'late/disposed reply closes its bitmap');assert.equal(loader.snapshot().totalBytes,0);loader.dispose();assert.equal(image.closed,1);
  }
  const worker=scriptedWorker({automatic:false}),loader=createRawAppearanceLoader({rootUrl:'https://fixture.invalid/root.aaaaaaaaaaaaaaaa.json',workerFactory:()=>worker,autoCollect:false});
  const actor=createRawAppearanceActor({loader,ctx:fakeContext()}),p=actor.prepare(appearance);await flush();actor.destroy();const image=worker.stage(worker.waiting[0]);worker.finish(worker.waiting[0]);await p;
  assert.equal(actor.draw(),false,'destroy while preparing never resurrects actor');loader.dispose();assert.equal(image.closed,1);
}
export async function stageFailureAssertions(){
  for(const hasBase of [false,true]){
    const worker=scriptedWorker({automatic:false}),loader=createRawAppearanceLoader({rootUrl:'https://fixture.invalid/root.aaaaaaaaaaaaaaaa.json',workerFactory:()=>worker,autoCollect:false});
    const actor=createRawAppearanceActor({loader,ctx:fakeContext()}),preparing=actor.prepare(appearance);preparing.catch(()=>{});await flush();const request=worker.waiting[0];let base;
    if(hasBase){base=worker.stage(request);await preparing;}
    const images=[0,1].map(id=>({id,closed:0,close(){this.closed++;}}));
    worker.onmessage({data:{id:request.id,stage:{stage:hasBase?'optimized':'base',pageKeys:['fail:0','fail:1'],pages:images.map((image,i)=>({key:'fail:'+i,image,width:512,height:512,bytes:i?64*1048576:1048576})),program:simpleProgram(),paletteRevision:0,palettePending:0,paletteKeys:[]}}});
    worker.finish(request);await assert.rejects(actor.settled(),/MEMORY_BUDGET/);
    assert.deepEqual(images.map(i=>i.closed),[1,1],'partial stage adoption closes every failed bitmap exactly once');
    if(hasBase){assert.equal(base.closed,0);assert.equal(actor.draw(),true,'optional failure preserves prior base');}
    actor.destroy();loader.dispose();assert.equal(loader.snapshot().totalBytes,0);
  }
}
export async function pressureAssertions(){
  const worker=scriptedWorker({optimize:true}),loader=createRawAppearanceLoader({rootUrl:'https://fixture.invalid/root.aaaaaaaaaaaaaaaa.json',budgetBytes:5*1048576,workerFactory:()=>worker,autoCollect:false});
  const ctx=fakeContext(),actor=createRawAppearanceActor({loader,ctx,...appearance});
  try{
    await actor.settled();const before=loader.snapshot();assert.equal(before.pages,2);
    // A second preparation discards optional heads before reducing admission.
    const other=await loader.prepare({...appearance,appearanceHash:'b'.repeat(16)});await other.settled;
    assert.equal(actor.draw(),true,'budget pressure never evicts visible base pages');assert.equal(worker.images[0].closed,0);
    assert.equal(worker.images[1].closed,1,'pressure discards the old optional head page');assert.ok(ctx.drawn.at(-1).image.id.startsWith('component:'),'live actor atomically falls back to its base program');
    assert.ok(loader.snapshot().totalBytes<=5*1048576);assert.ok(loader.snapshot().peakBytes<=5*1048576);
    assert.throws(()=>createRawAppearanceLoader({rootUrl:'x',budgetBytes:96*1048576+1,workerFactory:()=>scriptedWorker()}),/memory budget/,'hard 96MiB cap');
  }finally{actor.destroy();loader.dispose();}
}
export async function warmupAssertions(){
  const descriptor=Object.getOwnPropertyDescriptor(globalThis,'OffscreenCanvas'),warmed=new Map(),canvases=[];
  let receiving=false;
  Object.defineProperty(globalThis,'OffscreenCanvas',{configurable:true,writable:true,value:class{
    constructor(width,height){assert.equal(width,1);assert.equal(height,1);this.width=width;this.height=height;canvases.push(this);}
    getContext(kind){assert.equal(kind,'2d');return {drawImage(image,...args){assert.equal(receiving,true,'warmup runs in the worker message task, not RAF');assert.equal(image.closed,0);assert.deepEqual(args,[0,0,1,1]);warmed.set(image,(warmed.get(image)??0)+1);}};}
  }});
  const worker=scriptedWorker({automatic:false}),loader=createRawAppearanceLoader({rootUrl:'https://fixture.invalid/root.aaaaaaaaaaaaaaaa.json',workerFactory:()=>worker,autoCollect:false});
  const ctx=fakeContext(),draw=Object.getOwnPropertyDescriptor(ctx,'drawImage').value;ctx.drawImage=function(image,...args){assert.equal(warmed.get(image),1,'each new atlas page is warmed exactly once before first display');return Reflect.apply(draw,this,[image,...args]);};
  const actor=createRawAppearanceActor({loader,ctx});
  const deliver=(request,kind)=>{receiving=true;try{return worker.stage(request,kind);}finally{receiving=false;}};
  try{
    const preparing=actor.prepare(appearance);await flush();const request=worker.waiting[0];
    const base=deliver(request,'base');await preparing;assert.equal(actor.draw(),true);assert.equal(warmed.get(base),1);
    const head=deliver(request,'optimized');assert.equal(actor.draw(),true);assert.equal(warmed.get(head),1);worker.finish(request);await actor.settled();
    const other=actor.prepare({...appearance,appearanceHash:'b'.repeat(16)});await flush();const shared=worker.waiting[1];
    assert.ok(shared.args.knownPages.includes(base.id));deliver(shared,'base');worker.finish(shared);await other;await actor.settled();assert.equal(actor.draw(),true);
    assert.equal(warmed.size,2,'known shared pages do not need another upload');assert.deepEqual([...warmed.values()],[1,1]);
    assert.ok(canvases.length>0);assert.ok(canvases.every(canvas=>canvas.width===0&&canvas.height===0),'temporary warmup surfaces are released after preparation');
  }finally{actor.destroy();loader.dispose();if(descriptor)Object.defineProperty(globalThis,'OffscreenCanvas',descriptor);else delete globalThis.OffscreenCanvas;}
}
export async function initAssertions(){
  for(const mode of ['dispose','init-error','worker-error','message-error','post-throw']){
    const worker={postMessage({id}){if(mode==='post-throw')throw Error('post failed');this.id=id;},terminate(){this.terminated=(this.terminated??0)+1;}};
    const loader=createRawAppearanceLoader({rootUrl:'https://fixture.invalid/root.aaaaaaaaaaaaaaaa.json',workerFactory:()=>worker,autoCollect:false});
    if(mode==='dispose')loader.dispose();if(mode==='init-error')worker.onmessage({data:{id:worker.id,error:'init rejected'}});if(mode==='worker-error')worker.onerror({message:'fatal'});if(mode==='message-error')worker.onmessageerror();
    await new Promise(resolve=>setImmediate(resolve));await assert.rejects(loader.prepare(appearance));loader.dispose();assert.equal(worker.terminated,1);
  }
}
export const r6F2Assertions=async()=>{await lifecycleAssertions();await sharingAssertions();await inFlightSharingAssertions();await lateAssertions();};

// R8: the transport only supplies authored stages; admission and ownership are the real loader.
/** @param {{pageCount?:number,pageBytes?:number,optimize?:boolean,automatic?:boolean,autoCollect?:boolean,now?:()=>number}} options */
export function r8Harness({pageCount=1,pageBytes=1048576,optimize=false,automatic=true,autoCollect=false,now=()=>0}={}){
  scriptedWorker({automatic:false});
  const images=[],requests=[];
  const worker={postMessage(request){
    if(request.method==='init')queueMicrotask(()=>this.onmessage({data:{id:request.id,value:true}}));
    else if(request.method==='buildLook'){requests.push(request);if(automatic)queueMicrotask(()=>{stage(request);if(optimize)stage(request,'optimized',1);finish(request);});}
  },terminate(){}};
  function stage(request,kind='base',count=pageCount,bytes=pageBytes,keys){
    keys??=Array.from({length:count},(_,i)=>(kind==='base'?'component:':'head:')+request.args.appearanceHash+':'+i);
    const incoming=keys.map(key=>{const image={id:key,closed:0,close(){this.closed++;}};images.push(image);return {key,image,width:512,height:512,bytes};});
    worker.onmessage({data:{id:request.id,stage:{stage:kind,pageKeys:keys,pages:incoming,program:simpleProgram(),paletteRevision:0,palettePending:0,paletteKeys:[]}}});return incoming;
  }
  function finish(request,error){worker.onmessage({data:{id:request.id,...(error?{error}:{value:{workerPeakBytes:0}})}});}
  const loader=createRawAppearanceLoader({rootUrl:'https://fixture.invalid/root.aaaaaaaaaaaaaaaa.json',workerFactory:()=>worker,autoCollect,now});
  const look=n=>({...appearance,appearanceHash:n.toString(16).padStart(16,'0')});
  return {worker,loader,look,images,requests,stage,finish};
}
export async function concurrentReservationAssertions(cases=[[3,1],[4,10]]){
  for(const [count,pageCount] of cases){
    const h=r8Harness({pageCount});
    try{
      const results=await Promise.all(Array.from({length:count},(_,i)=>h.loader.prepare(h.look(i)).then(async row=>{await row.settled;return 'ok';},error=>error.message)));
      assert.deepEqual(results,Array(count).fill('ok'),'in-flight reservations are queued, not reported as MEMORY_BUDGET');
      assert.deepEqual(h.requests.map(r=>r.args.appearanceHash),Array.from({length:count},(_,i)=>h.look(i).appearanceHash),'build admission is FIFO');
      assert.equal(h.loader.snapshot().pages,count*pageCount);assert.ok(h.loader.snapshot().peakBytes<=96*1048576);
    }finally{h.loader.dispose();}
  }
}
export async function expiredCapacityAssertions(){
  let clock=0;const h=r8Harness({automatic:false,now:()=>clock});
  try{
    for(let i=0;i<6;i++){
      const p=h.loader.prepare(h.look(i));await flush();const request=h.requests.at(-1);h.stage(request,'base',i===5?14:16);h.finish(request);const row=await p;await row.settled;
    }
    assert.equal(h.loader.snapshot().pages,94);clock=30001;
    const p=h.loader.prepare(h.look(6)).then(row=>row,error=>error.message);await flush();
    assert.equal(h.requests.length,7,'expired variants must be reclaimed until a real build fits');
    h.stage(h.requests[6]);h.finish(h.requests[6]);const row=await p;assert.notEqual(typeof row,'string');await row.settled;
    assert.ok(h.loader.snapshot().peakBytes<=96*1048576);
  }finally{h.loader.dispose();}
}
export async function churnAssertions(){
  let clock=0;const h=r8Harness({automatic:false,pageCount:53,pageBytes:300000,now:()=>clock});
  try{
    for(let i=0;i<20;i++){
      const p=h.loader.prepare(h.look(i)).then(row=>row,error=>error.message);await flush();
      assert.equal(h.requests.length,i+1,'20 second / 53 page churn admits all twenty appearances');
      h.stage(h.requests[i]);h.finish(h.requests[i]);const row=await p;assert.notEqual(typeof row,'string');await row.settled;
      assert.equal(h.loader.snapshot().liveLooks,0);assert.ok(h.loader.snapshot().totalBytes<=96*1048576);
      for(let t=0;t<2;t++){clock+=10000;h.loader.collect();}
    }
    assert.equal(h.requests.length,20);assert.ok(h.loader.snapshot().peakBytes<=96*1048576);
  }finally{h.loader.dispose();}
}
export async function borrowedExpiryAssertions(){
  let clock=0;const h=r8Harness({automatic:false,now:()=>clock});
  try{
    const p=h.loader.prepare(h.look(0));await flush();const first=h.stage(h.requests[0]);h.finish(h.requests[0]);const row=await p;await row.settled;
    clock=29999;const q=h.loader.prepare(h.look(1));await flush();clock=30000;h.loader.collect();
    assert.equal(first[0].image.closed,0,'borrowed page remains pinned');
    h.stage(h.requests[1]);h.finish(h.requests[1]);const other=await q;await other.settled;clock=30001;
    for(let i=0;i<3;i++)h.loader.collect();
    assert.equal(first[0].image.closed,1,'borrow return preserves the original idle deadline');
  }finally{h.loader.dispose();}
}
export async function duplicateIncomingAssertions(){
  const h=r8Harness({automatic:false});
  try{
    const a=h.loader.prepare(h.look(0));await flush();const original=h.stage(h.requests[0],'base',1,1048576,['shared']);h.finish(h.requests[0]);const first=await a;await first.settled;h.loader.retain(first);
    const b=h.loader.prepare(h.look(1));await flush();const incoming=h.stage(h.requests[1],'base',1,1048576,['shared']);h.finish(h.requests[1]);const second=await b;await second.settled;
    assert.equal(incoming[0].image.closed,1,'an unadopted duplicate bitmap is closed exactly once');
    assert.equal(original[0].image.closed,0,'the adopted shared bitmap remains usable');assert.equal(h.loader.snapshot().pages,1);
  }finally{h.loader.dispose();}
}
export async function failedReservationAssertions(){
  const h=r8Harness({automatic:false});
  try{
    const initial=h.loader.snapshot().totalBytes,p=h.loader.prepare(h.look(0));p.catch(()=>{});await flush();h.finish(h.requests[0],'fixture build failed');
    await assert.rejects(p,/fixture build failed/);await flush();
    assert.equal(h.loader.snapshot().totalBytes,initial,'a rejected build releases its entire transaction reservation');
    assert.equal(h.loader.snapshot().looks,0);
  }finally{h.loader.dispose();}
}
export async function idleChunkAssertions(){
  const originalInterval=globalThis.setInterval,originalClear=globalThis.clearInterval,idleDescriptor=Object.getOwnPropertyDescriptor(globalThis,'requestIdleCallback');
  let interval,clock=0;const callbacks=[];
  globalThis.setInterval=callback=>{interval=callback;return 1;};globalThis.clearInterval=()=>{};
  Object.defineProperty(globalThis,'requestIdleCallback',{configurable:true,writable:true,value:callback=>{callbacks.push(callback);return callbacks.length;}});
  const h=r8Harness({pageCount:8,autoCollect:true,now:()=>clock});
  try{
    for(let i=0;i<7;i++){const row=await h.loader.prepare(h.look(i));await row.settled;}
    clock=30000;interval();assert.equal(callbacks.length,1,'collection starts in idle time');
    callbacks.shift()({timeRemaining:()=>10});assert.equal(h.loader.snapshot().looks,2,'one idle chunk collects at most five whole variants');
    assert.equal(h.images.filter(image=>image.closed).length,40,'a variant releases all eight unshared pages together');
    assert.equal(callbacks.length,1,'more expired variants continue in the next idle chunk');callbacks.shift()({timeRemaining:()=>10});
    assert.equal(h.loader.snapshot().pages,0);assert.equal(h.loader.snapshot().looks,0);
  }finally{h.loader.dispose();globalThis.setInterval=originalInterval;globalThis.clearInterval=originalClear;if(idleDescriptor)Object.defineProperty(globalThis,'requestIdleCallback',idleDescriptor);else delete globalThis.requestIdleCallback;}
}
export async function queuedDisposalAssertions(){
  for(const mode of ['dispose','error','post-error']){
    const h=r8Harness({automatic:false}),results=[];
    try{
      for(let i=0;i<4;i++)h.loader.prepare(h.look(i)).then(()=>results.push('resolved'),()=>results.push('rejected'));
      await flush();assert.equal(h.requests.length,1,'only a fully funded build enters the worker');
      if(mode==='dispose')h.loader.dispose();else if(mode==='error')h.worker.onerror({message:'fixture worker failed'});
      else{h.worker.postMessage=()=>{throw Error('fixture post failed');};h.finish(h.requests[0],'fixture build failed');}
      await flush();assert.deepEqual(results,Array(4).fill('rejected'),'shutdown and failed admission settle every queued obligation');
      if(mode!=='post-error')assert.equal(h.loader.snapshot().totalBytes,0);
      else assert.equal(h.loader.snapshot().totalBytes,1048576);
    }finally{h.loader.dispose();}
  }
}
// D7 probes share public loader inputs with Vitest and the registerHooks runner.
export function r9Harness({ack=true,budgetBytes}={}){
  const workers=[];
  const loader=createRawAppearanceLoader({rootUrl:'https://fixture.invalid/root.aaaaaaaaaaaaaaaa.json',budgetBytes,autoCollect:false,workerFactory:()=>{
    const worker=scriptedWorker({automatic:false,shared:false}),post=worker.postMessage.bind(worker);
    worker.postMessage=function(message){post.call(this,message);if(message.method==='cancel'&&ack)queueMicrotask(()=>this.onmessage({data:{id:message.id,cancelled:true}}));};
    workers.push(worker);return worker;
  }});
  const look=n=>({...appearance,appearanceHash:n.toString(16).padStart(16,'0')});
  return {loader,workers,look};
}
export async function timeoutAckAssertions(advance){
  const h=r9Harness({ack:false});
  try{
    const first=h.loader.prepare(h.look(0)).then(()=>null,e=>e),second=h.loader.prepare(h.look(1));second.catch(()=>{});await flush();
    const worker=h.workers[0],request=worker.waiting[0],reserved=h.loader.snapshot().totalBytes;
    await advance(19999);assert.equal(worker.posted.filter(m=>m.method==='cancel').length,0);
    await advance(1);assert.equal(worker.posted.filter(m=>m.method==='cancel').length,1,'20 second deadline sends cancel');
    assert.equal(h.loader.snapshot().totalBytes,reserved,'reservation remains until cancel ACK');assert.equal(worker.waiting.length,1,'no new worker allocation before ACK');
    const late=worker.stage(request);worker.finish(request);await flush();
    assert.equal(late.closed,1,'cancelled stage is closed without adoption');assert.equal(h.loader.snapshot().pages,0);
    assert.equal(h.loader.snapshot().totalBytes,reserved,'late success is not cancellation ACK');assert.equal(worker.waiting.length,1);
    worker.onmessage({data:{id:request.id,cancelled:true}});await flush();
    assert.equal((await first).code,'APPEARANCE_BUILD_TIMEOUT');assert.equal(worker.waiting.length,2,'ACK releases FIFO');
    worker.stage(worker.waiting[1]);worker.finish(worker.waiting[1]);const row=await second;await row.settled;
    const after=h.loader.snapshot().totalBytes;worker.onmessage({data:{id:request.id,cancelled:true}});worker.finish(request);await flush();
    assert.equal(h.loader.snapshot().totalBytes,after,'duplicate ACK/result never releases twice');assert.equal(h.loader.snapshot().looks,1);
  }finally{h.loader.dispose();}
}
export async function timeoutTerminateAssertions(advance){
  const h=r9Harness({ack:false});
  try{
    const results=[0].map(n=>h.loader.prepare(h.look(n)).then(()=>null,e=>e));await flush();
    const old=h.workers[0],post=old.postMessage;assert.equal(old.waiting.length,1,'fixture holds the in-flight build');
    old.postMessage=function(message){if(message.method==='readyPalettes')this.posted.push(message);else post.call(this,message);};
    results.push(h.loader.readyPalettes().then(()=>null,e=>e));await flush();
    await advance(20000);assert.equal(old.terminated,0);await advance(1999);assert.equal(old.terminated,0);
    await advance(1);assert.equal(old.terminated,1,'no ACK in two seconds terminates the worker');
    assert.deepEqual((await Promise.all(results)).map(e=>e.code),['APPEARANCE_BUILD_TIMEOUT','APPEARANCE_BUILD_TIMEOUT']);
    assert.equal(h.loader.snapshot().totalBytes,1048576);assert.equal(h.workers.length,1,'replacement is lazy');
    const next=h.loader.prepare(h.look(2));await flush();assert.equal(h.workers.length,2,'next prepare creates a new worker');
    const late=old.stage(old.waiting[0]);old.finish(old.waiting[0]);await flush();assert.equal(late.closed,1);assert.equal(h.loader.snapshot().pages,0);
    const fresh=h.workers[1];fresh.stage(fresh.waiting[0]);fresh.finish(fresh.waiting[0]);const row=await next;await row.settled;assert.equal(h.loader.snapshot().looks,1);
  }finally{h.loader.dispose();}
}
export async function queueBoundAssertions(){
  const h=r9Harness();
  try{
    const results=[],promises=[];
    for(let i=0;i<300;i++){promises.push(h.loader.prepare(h.look(i)).then(row=>row,error=>{results.push([i,error.code]);return error;}));await flush();assert.ok(h.loader.snapshot().looks<=128,'queued + in-flight admission never exceeds 128');}
    assert.equal(h.workers[0].waiting.length,1);assert.deepEqual(results,Array.from({length:172},(_,i)=>[i+1,'APPEARANCE_QUEUE_DROPPED']),'oldest queued is rejected, in-flight is never dropped');
    h.loader.dispose();await Promise.all(promises);
  }finally{h.loader.dispose();}
}

export async function refreshEvictionAssertions(){
  let clock=0,paletteRequest;const h=r8Harness({automatic:false,now:()=>clock}),ctx=fakeContext(),actor=createRawAppearanceActor({loader:h.loader,ctx});
  const post=h.worker.postMessage.bind(h.worker),receive=h.worker.onmessage;
  h.worker.postMessage=function(request){if(request.method==='readyPalettes')paletteRequest=request;else post(request);};
  h.worker.onmessage=event=>{if(event.data.stage&&event.data.id===h.requests[0]?.id){event.data.stage.palettePending=1;event.data.stage.paletteKeys=['raw/palette.pal'];}receive(event);};
  const pending=[];
  try{
    const prepared=actor.prepare(h.look(0));await flush();const original=h.stage(h.requests[0])[0].image;h.finish(h.requests[0]);await prepared;await flush();
    const row=await h.loader.prepare(h.look(0));assert.ok(paletteRequest,'delivered retained look waits only for its PAL');assert.equal(actor.draw(),true);
    pending.push(h.loader.prepare(h.look(1)).catch(error=>error));await flush();assert.equal(h.requests.length,2,'another build holds the reservation');
    h.worker.onmessage({data:{id:paletteRequest.id,value:{revision:1,errors:[]}}});await flush();
    const refresh=row.settled.then(()=>null,error=>error);
    for(let n=2;n<=128;n++){pending.push(h.loader.prepare(h.look(n)).catch(error=>error));await flush();}
    assert.equal((await refresh)?.code,'APPEARANCE_QUEUE_DROPPED','only the queued refresh is rejected');
    assert.equal(actor.draw(),true,'evicted refresh preserves the delivered base');assert.equal(original.closed,0);
    const same=h.loader.prepare(h.look(0));same.catch(()=>{});assert.equal(same,row.promise,'same key keeps the retained row instead of creating a second owner');assert.equal(await same,row);
    assert.equal(h.loader.snapshot().liveLooks,1);
    // Reject unrelated builds so their borrow pins settle before collecting A.
    for(let i=1;i<h.requests.length;i++){h.finish(h.requests[i],'fixture unrelated build failed');await flush();}
    await Promise.all(pending);actor.destroy();clock=30001;
    for(let i=0;i<4;i++)h.loader.collect();
    assert.equal(h.loader.snapshot().looks,0);assert.equal(h.loader.snapshot().pages,0);assert.equal(h.loader.snapshot().entries,1,'all program and bitmap ledger entries released');
    assert.equal(h.loader.snapshot().totalBytes,1048576,'only fixed worker allowance remains');assert.equal(original.closed,1,'base bitmap closes exactly once');
    h.loader.dispose();assert.equal(h.loader.snapshot().totalBytes,0);
  }finally{actor.destroy();h.loader.dispose();}
}

export async function refreshRecoveryAssertions(){
  let clock=0,paletteRequest;const h=r8Harness({automatic:false,now:()=>clock}),ctx=fakeContext(),actor=createRawAppearanceActor({loader:h.loader,ctx});
  const post=h.worker.postMessage.bind(h.worker),receive=h.worker.onmessage,pending=[];
  const embedded=[210,30,40,255],external=[20,180,70,255];let pixel;
  const draw=ctx.drawImage.bind(ctx);ctx.drawImage=(image,...args)=>{draw(image,...args);pixel=image.rgba;};
  h.worker.postMessage=function(request){if(request.method==='readyPalettes')paletteRequest=request;else post(request);};
  h.worker.onmessage=event=>{
    const stage=event.data.stage;
    if(stage){const first=event.data.id===h.requests[0]?.id;stage.palettePending=first?1:0;stage.paletteRevision=first?0:1;stage.paletteKeys=['raw/palette.pal'];for(const page of stage.pages)page.image.rgba=first?embedded:external;}
    receive(event);
  };
  try{
    const prepared=actor.prepare(h.look(0));await flush();h.stage(h.requests[0]);h.finish(h.requests[0]);const row=await prepared;await flush();
    assert.equal(actor.draw(),true);assert.deepEqual(pixel,embedded,'first display uses the embedded palette');
    pending.push(h.loader.prepare(h.look(1)).catch(error=>error));await flush();
    assert.ok(paletteRequest);h.worker.onmessage({data:{id:paletteRequest.id,value:{revision:1,errors:[]}}});await flush();
    const evicted=row.settled.then(()=>null,error=>error);
    for(let n=2;n<=128;n++){pending.push(h.loader.prepare(h.look(n)).catch(error=>error));await flush();}
    assert.equal((await evicted)?.code,'APPEARANCE_QUEUE_DROPPED');
    assert.equal(actor.draw(),true);assert.deepEqual(pixel,embedded,'dropping refresh leaves the visible base intact');
    for(let i=1;i<h.requests.length;i++){h.finish(h.requests[i],'fixture unrelated build failed');await flush();}
    await Promise.all(pending);assert.equal(h.loader.snapshot().looks,1,'pressure is gone with exactly the retained row remaining');
    const before=h.requests.length;
    assert.equal(await h.loader.prepare(h.look(0)),row,'explicit prepare reuses the retained identity');await flush();
    assert.equal(h.requests.length,before+1,'explicit prepare after eviction schedules a fresh build task');
    const refresh=h.requests.at(-1);assert.equal(refresh.args.appearanceHash,h.look(0).appearanceHash);
    h.stage(refresh,'base',1,1048576,['component:external-palette']);h.finish(refresh);await actor.settled();
    assert.equal(actor.draw(),true);assert.deepEqual(pixel,external,'draw receives the new palette bitmap, not merely a resolved promise');
    assert.equal(row.current.palettePending,0);assert.equal(row.current.paletteRevision,1);
    assert.equal(await h.loader.prepare(h.look(0)),row);await flush();assert.equal(h.requests.length,before+1,'successful refresh does not rebuild again');
    assert.equal(h.loader.snapshot().looks,1);assert.equal(h.loader.snapshot().liveLooks,1);
    actor.destroy();clock=30001;for(let n=0;n<4;n++)h.loader.collect();
    assert.equal(h.loader.snapshot().looks,0);assert.equal(h.loader.snapshot().pages,0);assert.equal(h.loader.snapshot().entries,1);
    assert.equal(h.loader.snapshot().totalBytes,1048576,'all program and bitmap bytes released, only fixed worker allowance remains');
    assert.ok(h.images.every(image=>image.closed===1),'every old and refreshed bitmap closes exactly once');
    h.loader.dispose();assert.equal(h.loader.snapshot().totalBytes,0);
  }finally{actor.destroy();h.loader.dispose();}
}

export async function concurrentHeadAssertions(){
  const h=r8Harness({optimize:true});
  try{
    const row=await h.loader.prepare(h.look(0));await row.settled;h.loader.retain(row);
    assert.equal(row.current.stage,'optimized');
    const b=h.loader.prepare(h.look(1)),c=h.loader.prepare(h.look(2));await flush();
    assert.equal(row.current.stage,'optimized','in-flight reservations are not real pressure on optional head pages');
    const rows=await Promise.all([b,c]);await Promise.all(rows.map(r=>r.settled));
    assert.equal(row.current.stage,'optimized');assert.equal(h.images.find(i=>i.id==='head:'+h.look(0).appearanceHash+':0').closed,0);
  }finally{h.loader.dispose();}
}
