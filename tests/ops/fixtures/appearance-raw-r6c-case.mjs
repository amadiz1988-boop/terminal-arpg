import assert from 'node:assert/strict';
import {createRawAppearanceActor,createRawAppearanceLoader} from '../../../ops/ro-stack/dashboard/appearance-raw-loader.mjs';

// A controllable browser task source, not a microtask shim. Both production branches
// execute their real callback; the fallback additionally exposes port ownership.
function taskSource(mode){
  const queued=[],ports=new Set();let posted=0;
  const scheduler={postTask(run,{signal}){posted++;return new Promise((resolve,reject)=>{
    const row={run:()=>resolve(run()),cancelled:false};queued.push(row);
    signal.addEventListener('abort',()=>{row.cancelled=true;reject(new DOMException('cancelled','AbortError'));},{once:true});
  });}};
  class MessageChannel {
    constructor(){
      posted++;const a={onmessage:null,closed:false,close(){a.closed=true;ports.delete(a);}},b={close(){ports.delete(b);},postMessage(){queued.push({run:()=>{if(!a.closed)a.onmessage?.({data:null});},get cancelled(){return a.closed;}});}};
      this.port1=a;this.port2=b;ports.add(a);ports.add(b);
    }
  }
  return {scheduler:mode==='scheduler'?scheduler:undefined,MessageChannel,ports,
    get pending(){return queued.filter(row=>!row.cancelled).length;},get posted(){return posted;},
    async step(){const row=queued.shift();assert.ok(row,'a real task is queued');if(!row.cancelled)row.run();await microtasks();},
    async drain(){for(let n=0;queued.length;n++){assert.ok(n<300,'bounded finite task drain');await this.step();}}
  };
}
const microtasks=async()=>{for(let n=0;n<48;n++)await Promise.resolve();};
const ctx={save(){},restore(){},translate(){},scale(){},drawImage(image){this.last=image.id;}};

export async function r6cTaskAssertions(){
  const originalScheduler=Object.getOwnPropertyDescriptor(globalThis,'scheduler'),originalChannel=Object.getOwnPropertyDescriptor(globalThis,'MessageChannel');
  try{for(const mode of ['scheduler','channel']){
    const tasks=taskSource(mode);Object.defineProperty(globalThis,'scheduler',{configurable:true,value:tasks.scheduler});Object.defineProperty(globalThis,'MessageChannel',{configurable:true,value:tasks.MessageChannel});
    const posted=[],closed=[];let lease=0;
    const worker={terminate(){},postMessage(message){
      posted.push(message);let value=true;
      if(message.method==='scenes')value={count:8,palettePending:0,paletteRevision:0,items:message.args.frames.map(frame=>({image:{id:`${message.args.action}:${frame}`,close(){closed.push(this.id);}},bounds:{left:0,top:0},lease:`lease:${++lease}`}))};
      queueMicrotask(()=>this.onmessage({data:{id:message.id,value}}));
    }};
    const loader=createRawAppearanceLoader({rootUrl:'https://fixture.invalid/root.json',workerFactory:()=>worker});await microtasks();
    const actor=createRawAppearanceActor({loader,ctx,parts:[],appearanceHash:'a'.repeat(16),maxActions:1});
    const batches=()=>posted.filter(row=>row.method==='scenes');
    actor.update({action:'HURT'});await microtasks();
    assert.equal(batches().length,0,'first preparation RPC must not run in update or its microtasks');
    assert.equal(tasks.pending,1,'one pending preparation task');
    for(let n=0;n<4;n++){
      const before=batches().length;await tasks.step();
      assert.equal(batches().length-before,1,'each preparation task admits one bounded batch');
      assert.ok(batches().at(-1).args.frames.length<=3,'at most three frames prepared per task');
    }
    await actor.settled();assert.deepEqual(batches().map(row=>row.args.frames),[[0],[1,2,3],[4,5,6],[7]]);
    assert.equal(actor.update({action:'HURT'}).hit,true);assert.equal(actor.draw(),true);assert.equal(ctx.last,'HURT:0');
    const previous=batches().length,originalValues=Object.getOwnPropertyDescriptor(Map.prototype,'values'),originalEntries=Object.getOwnPropertyDescriptor(Map.prototype,'entries');let enumerated=0;
    // Supplementary work observation: no source-text assertion. The independent
    // public task-backlog bound below also kills eager eviction enumeration.
    function observe(original){return function(...args){if(typeof this.keys().next().value==='number')enumerated++;return original.apply(this,args);};}
    Object.defineProperty(Map.prototype,'values',{...originalValues,value:observe(originalValues.value)});Object.defineProperty(Map.prototype,'entries',{...originalEntries,value:observe(originalEntries.value)});
    try{actor.update({action:'ATTACK1'});await microtasks();assert.ok(tasks.pending<=2,'switch queues only startup and one bounded eviction task, not an eager eviction cascade');assert.equal(enumerated,0,'evicted action frame enumeration must not run in update or its microtasks');}
    finally{Object.defineProperty(Map.prototype,'values',originalValues);Object.defineProperty(Map.prototype,'entries',originalEntries);}
    assert.equal(batches().length,previous,'action change admits no preparation RPC in the switch-frame microtasks');
    assert.equal(closed.length,0,'switch-frame microtasks do not reclaim any bitmap');assert.equal(actor.draw(),true);assert.equal(ctx.last,'HURT:0','last bitmap survives deferred eviction');
    await tasks.drain();await actor.settled();assert.ok(!closed.includes('HURT:0'),'on-screen evicted bitmap remains owned');
    assert.equal(actor.update({action:'ATTACK1'}).hit,true);await microtasks();assert.ok(!closed.includes('HURT:0'),'replacement cleanup also crosses a task boundary');
    await tasks.drain();assert.equal(closed.filter(id=>id==='HURT:0').length,1,'orphan closes once after replacement');
    // Repeated changes before dispatch cannot create an unbounded task backlog.
    const beforeBurst=batches().length;
    for(let n=0;n<100;n++)actor.update({action:`BURST${n}`});await microtasks();
    assert.equal(batches().length,beforeBurst);assert.ok(tasks.pending<=3,'coalesced startup plus bounded leased eviction cleanup');
    const closing=actor.destroy();await tasks.drain();await closing;
    assert.equal(batches().length,beforeBurst,'destroy cancels preparation before it can post');
    assert.equal(tasks.ports.size,0,'MessageChannel ports close after dispatch or cancellation');
    assert.equal(new Set(closed).size,closed.length,'every bitmap is closed once');
    loader.dispose();assert.equal(tasks.ports.size,0);console.log('R6C_TASK_BRANCH_PASS '+mode);
  }}finally{
    if(originalScheduler)Object.defineProperty(globalThis,'scheduler',originalScheduler);else delete globalThis.scheduler;
    if(originalChannel)Object.defineProperty(globalThis,'MessageChannel',originalChannel);else delete globalThis.MessageChannel;
  }
}
