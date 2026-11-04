import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { brotliCompressSync } from 'node:zlib';
import { PROFILE, LIMITS } from '../../../ops/ro-stack/dashboard/appearance-pack.mjs';
import { decodeAct } from '../../../scripts/lib/ro-client-image.mjs';
import { createRawRuntime, createRawLedger } from '../../../ops/ro-stack/dashboard/appearance-raw-runtime.mjs';
import { inspectRawSpr, inspectRawAct, convertRawFrame, rawLayerFrame } from '../../../ops/ro-stack/dashboard/appearance-raw-binary.mjs';
import { packRawCells, compileRawProgram, buildRawProgram, planRawHeadMerges } from '../../../ops/ro-stack/dashboard/appearance-raw-program.mjs';

// Hand-encoded, unlicensed SPR2.1 / ACT2.5; action/anchor expectations use
// the independently implemented offline decoder, never the product planner.
export function binaries(anchorOffset=0,{actions=104,oob=null,varied=false}={}) {
  const height=varied?2:1,cellBytes=6+2*height,spr=Buffer.alloc(8+3*cellBytes+1024);spr.write('SP');spr[2]=1;spr[3]=2;spr.writeUInt16LE(3,4);
  for(let i=0;i<3;i++){const p=8+i*cellBytes;spr.writeUInt16LE(2,p);spr.writeUInt16LE(height,p+2);spr.writeUInt16LE(2*height,p+4);spr[p+6]=1;spr[p+7]=i+1;if(varied){spr[p+8]=3;spr[p+9]=4;}}
  spr.set([11,22,33,0],spr.length-1024+4);spr.set([44,55,66,0],spr.length-1024+8);spr.set([233,147,9,0],spr.length-1024+12);spr.set([31,211,178,0],spr.length-1024+16);
  const chunks=[],header=Buffer.alloc(16);header.write('AC');header[2]=5;header[3]=2;header.writeUInt16LE(actions,4);chunks.push(header);
  for(let a=0;a<actions;a++) {
    const count=2+(a%2),n=Buffer.alloc(4);n.writeUInt32LE(count);chunks.push(n);
    for(let f=0;f<count;f++) {
      const layers=[...(oob===a?[99]:[]),f%2];
      const b=Buffer.alloc(36+44*layers.length+8+16);b.writeUInt32LE(layers.length,32);let p=36;
      for(const index of layers){
        for(const v of [varied?3+(a%7):3+a,varied?(a%3===0?80:4+f):4+f,index,varied?(a%2):0]){b.writeInt32LE(v,p);p+=4;}
        b.set(varied?[a%2?113:255,79,187,f%2?129:255]:[255,255,255,255],p);p+=4;
        b.writeFloatLE(varied&&a%4===1?1.5:1,p);p+=4;b.writeFloatLE(varied&&a%5===1?2:1,p);p+=4;
        b.writeInt32LE(varied?(a%4===2?90:a%8===3?37:0):0,p);p+=4;p+=12;
      }
      b.writeInt32LE(-1,p);p+=4;b.writeInt32LE(1,p);p+=4;p+=4;
      b.writeInt32LE(a+anchorOffset,p);p+=4;b.writeInt32LE(f+10+anchorOffset,p);chunks.push(b);
    }
  }
  chunks.push(Buffer.alloc(4));const intervals=Buffer.alloc(actions*4);for(let a=0;a<actions;a++)intervals.writeFloatLE(4+a/8,a*4);chunks.push(intervals);
  return {spr,act:Buffer.concat(chunks)};
}
const hash=b=>createHash('sha256').update(b).digest('hex').slice(0,16);
export function rawBrowserStore({deferPalette=false,bodyBinary={},distinctHairPalette=false,bodySprite=null}={}) {
  const files=new Map(),calls=[],body={...binaries(0,bodyBinary),...(bodySprite?{spr:bodySprite}:{})},head=binaries(bodyBinary.varied?1:7,bodyBinary),palette=bodySprite?Buffer.alloc(1024):Buffer.from(body.spr.subarray(-1024));palette[4]=199;
  if(bodyBinary.varied){head.spr=Buffer.from(head.spr);head.spr.set([89,170,223,0],head.spr.length-1024+4);head.spr.set([211,39,17,0],head.spr.length-1024+8);}
  const put=(bytes,type,family)=>{const rel=type==='json'?`shard/r-${family}.${hash(bytes)}.json`:`raw/${hash(bytes)}.${type}`;const enc=brotliCompressSync(bytes).length;files.set(rel,{bytes,enc});return {rel,hash:hash(bytes),enc};};
  const s=put(body.spr,'spr'),hs=put(head.spr,'spr'),a=put(body.act,'act'),ha=put(head.act,'act'),pal=put(palette,'pal');
  const hairBytes=Buffer.from(palette);hairBytes[4]=177;const hairPal=distinctHairPalette?put(hairBytes,'pal'):pal;
  const entry={s:s.hash,se:s.enc,a:a.hash,ae:a.enc},headEntry={s:hs.hash,se:hs.enc,a:ha.hash,ae:ha.enc};
  const families=[['js-novice-male',{body:entry,p1:{p:pal.hash,e:pal.enc},r1:{...entry,spr:'shared',topLayer:0}}],['hair',{'1-male':headEntry,'1-male-p1':{p:hairPal.hash,e:hairPal.enc}}],['head',{'1-male':headEntry}],...['weapon','shield','trail'].map(k=>[`${k}-novice-male`,{'검':entry}])];
  const raw=families.map(([family,entries])=>{const keys=Object.keys(entries),s=put(Buffer.from(JSON.stringify({schema:'ro-appearance-raw-shard-v1',family,entries})),'json',family);return [s.rel,keys[0],keys.at(-1)];});
  const root={schema:'ro-appearance-root-v3',assetSet:'a'.repeat(64),client:'b'.repeat(64),generator:'ro-appearance-gen-v1',profile:PROFILE,jobs:['novice'],jobMap:{0:'novice'},hairMap:{M:{0:1},F:{0:1}},shards:{jobsex:{},hair:[],head:[],weapon:null,shield:null},limits:LIMITS,raw};
  const rb=Buffer.from(JSON.stringify(root)),rootRel=`root.${hash(rb)}.json`;files.set(rootRel,{bytes:rb,enc:brotliCompressSync(rb).length});
  let unblock;const blocked=deferPalette?new Promise(resolve=>{unblock=resolve;}):Promise.resolve();
  let unblockHair;const hairBlocked=distinctHairPalette?new Promise(resolve=>{unblockHair=resolve;}):blocked;
  const fetch=async url=>{const rel=new URL(url).pathname.split('/appearance/')[1];calls.push(rel);if(rel.endsWith('.pal'))await (distinctHairPalette&&rel===hairPal.rel?hairBlocked:blocked);const file=files.get(rel);return file?new Response(file.bytes,{headers:{'content-length':String(file.enc),'content-encoding':'br'}}):new Response(null,{status:404});};
  const parts=['body','hair','headMid','headTop','headBottom','robe','weapon','weapon_trail','shield'].map(role=>({role,need:{kind:role.startsWith('head')?'head':role,sex:'male',...(['hair','headMid','headTop','headBottom','robe'].includes(role)?{id:1}:{}),...(['body','robe','weapon','weapon_trail','shield'].includes(role)?{job:'novice'}:{}),...(['weapon','weapon_trail','shield'].includes(role)?{name:'검'}:{})}}));
  return {files,root,rootRel,rootUrl:`https://assets.example/appearance/${rootRel}`,fetch,calls,body,head,parts,unblock:()=>unblock?.(),unblockHair:()=>unblockHair?.()};
}
export function probeRuntime(store,{onBuild}={}) {
  const plans=[],stages=[];
  const runtime=createRawRuntime({...store,async buildAtlas(plan,ledger,options,publish){
    plans.push(plan);const packing=packRawCells(plan.cells),program=compileRawProgram(plan,packing.placements);
    const pages=packing.pages.map(p=>({key:p.key,width:p.width,height:p.height,bytes:p.width*p.height*4,image:{closed:0,close(){this.closed++;}}}));
    const stage={stage:'base',pages,pageKeys:packing.pages.map(p=>p.key),program};stages.push(stage);
    await onBuild?.(plan,stage,runtime);await publish(stage);
  }});
  return {runtime,plans,stages};
}
export async function abortDownloadAssertions(){
  for(const mode of ['fetch','reader']){
    const store=rawBrowserStore(),controller=new AbortController();let requestSignal,cancelled=0,released=0,outcome;
    const fetch=(_url,options)=>{requestSignal=options?.signal;if(mode==='fetch')return new Promise((_resolve,reject)=>requestSignal?.addEventListener('abort',()=>reject(requestSignal.reason),{once:true}));
      let finish;const pending=new Promise(resolve=>{finish=resolve;});
      return Promise.resolve({ok:true,headers:new Headers({'content-length':'1','content-encoding':'br'}),body:{getReader:()=>({read:()=>pending,cancel(){cancelled++;finish({done:true});return Promise.resolve();},releaseLock(){released++;}})}});
    };
    const runtime=createRawRuntime({...store,fetch,buildAtlas(){assert.fail('aborted download must not rasterize');}});
    const task=runtime.buildLook({parts:[store.parts[0]],appearanceHash:'a'.repeat(16),signal:controller.signal}).then(()=>{outcome='success';},error=>{outcome=error;});
    for(let i=0;i<16;i++)await Promise.resolve();controller.abort(Error('cancel fixture'));
    for(let i=0;i<32;i++)await Promise.resolve();
    assert.equal(requestSignal?.aborted,true,'build cancellation reaches fetch');assert.equal(outcome?.message,'cancel fixture','abort settles download before releasing its reservation');
    if(mode==='reader'){assert.ok(cancelled>0,'abort cancels pending reader.read');assert.equal(released,1);}
    await task;assert.equal(runtime.snapshot().totalBytes,0);runtime.dispose();
  }
}

export async function workerCancelAssertions(){
  for(const mode of ['fetch','reader','reader-cleanup']){
    const store=rawBrowserStore(),messages=[];let signal,finish,finishCancel,cancelled=0;
    const pending=new Promise(resolve=>{finish=resolve;}),cleanup=new Promise(resolve=>{finishCancel=resolve;});
    globalThis.self={postMessage:message=>messages.push(message)};
    globalThis.fetch=(_url,options)=>{signal=options.signal;
      if(mode==='fetch')return pending.then(()=>{signal.throwIfAborted();assert.fail('cancelled fetch');});
      return Promise.resolve({ok:true,headers:new Headers({'content-length':'1','content-encoding':'br'}),body:{getReader:()=>({read:()=>pending,cancel(){cancelled++;return mode==='reader-cleanup'?cleanup:pending;},releaseLock(){}})}});
    };
    await import('../../../ops/ro-stack/dashboard/appearance-raw-worker.mjs?cancel='+mode);
    await self.onmessage({data:{id:1,method:'init',args:{rootUrl:store.rootUrl}}});
    const task=self.onmessage({data:{id:2,method:'buildLook',args:{parts:[store.parts[0]],appearanceHash:'a'.repeat(16)}}});
    for(let i=0;i<16;i++)await Promise.resolve();
    const cancel=self.onmessage({data:{id:2,method:'cancel',args:{id:2}}});
    for(let i=0;i<16;i++)await Promise.resolve();
    assert.equal(signal?.aborted,true,'real Worker cancel aborts runtime fetch');
    assert.equal(messages.some(m=>m.cancelled),false,'ACK waits for actual download cleanup');
    await self.onmessage({data:{id:3,method:'snapshot'}});
    assert.ok(messages.find(m=>m.id===3)?.value.totalBytes>0,'unsettled download keeps its reservation');
    finish({done:true});
    if(mode==='reader-cleanup'){
      for(let i=0;i<32;i++)await Promise.resolve();
      assert.equal(messages.some(m=>m.cancelled),false,'ACK waits for reader.cancel cleanup even after read settles');
      await self.onmessage({data:{id:6,method:'snapshot'}});
      assert.ok(messages.find(m=>m.id===6)?.value.totalBytes>0,'reader cancellation cleanup still owns its reservation');
    }
    finishCancel();await Promise.all([task,cancel]);
    assert.equal(messages.filter(m=>m.id===2&&m.cancelled===true).length,1,'one ACK after runtime settles');
    assert.equal(messages.some(m=>m.id===2&&(m.stage||m.value||m.error)),false,'cancelled task has no normal terminal or stages');
    if(mode==='reader')assert.ok(cancelled>0,'real Worker cancels reader.read');
    await self.onmessage({data:{id:4,method:'snapshot'}});
    assert.equal(messages.find(m=>m.id===4)?.value.totalBytes,0,'ACK follows ledger cleanup');
    await self.onmessage({data:{id:5,method:'dispose'}});delete globalThis.self;
  }
}

export async function workerCompatibilityAssertions(){
  const any=Object.getOwnPropertyDescriptor(AbortSignal,'any');delete AbortSignal.any;
  try{await workerCancelAssertions();}
  finally{if(any)Object.defineProperty(AbortSignal,'any',any);}
}

export async function signalCompatibilityAssertions(advance){
  const any=Object.getOwnPropertyDescriptor(AbortSignal,'any'),ownAdd=Object.getOwnPropertyDescriptor(AbortSignal.prototype,'addEventListener'),ownRemove=Object.getOwnPropertyDescriptor(AbortSignal.prototype,'removeEventListener');
  const add=ownAdd??Object.getOwnPropertyDescriptor(EventTarget.prototype,'addEventListener'),remove=ownRemove??Object.getOwnPropertyDescriptor(EventTarget.prototype,'removeEventListener'),listeners=new Map(),tracked=new Set();
  delete AbortSignal.any;
  AbortSignal.prototype.addEventListener=function(type,listener,options){if(type==='abort'&&tracked.has(this)){if(!listeners.has(this))listeners.set(this,new Set());listeners.get(this).add(listener);}return Reflect.apply(add.value,this,[type,listener,options]);};
  AbortSignal.prototype.removeEventListener=function(type,listener,options){if(type==='abort')listeners.get(this)?.delete(listener);return Reflect.apply(remove.value,this,[type,listener,options]);};
  let loader,runtime,heldSignal,hold=false;const controllers=new Map(),messages=[],canvas=Object.getOwnPropertyDescriptor(globalThis,'OffscreenCanvas');
  Object.defineProperty(globalThis,'OffscreenCanvas',{configurable:true,writable:true,value:class{constructor(width,height){this.width=width;this.height=height;}getContext(){return {drawImage(image){assert.equal(image.closed,0);}};}}});
  try{
    const {createRawAppearanceLoader}=await import('../../../ops/ro-stack/dashboard/appearance-raw-loader.mjs');
    const store=rawBrowserStore(),fetch=async(url,options)=>{
      tracked.add(options.signal);if(!hold)return store.fetch(url);
      heldSignal=options.signal;
      let abort;try{return await new Promise((_resolve,reject)=>{abort=()=>reject(heldSignal.reason);heldSignal.addEventListener('abort',abort,{once:true});});}
      finally{heldSignal.removeEventListener('abort',abort);}
    };
    runtime=probeRuntime({...store,fetch}).runtime;
    const worker={postMessage(request){messages.push(request);const reply=data=>queueMicrotask(()=>this.onmessage({data:{id:request.id,...data}}));
      if(request.method==='init'){reply({value:true});return;}
      if(request.method==='buildLook'){
        const controller=new AbortController(),job={controller};tracked.add(controller.signal);controllers.set(request.id,job);
        job.task=runtime.buildLook({...request.args,signal:controller.signal},stage=>this.onmessage({data:{id:request.id,stage}})).then(value=>{if(!controller.signal.aborted)reply({value});},error=>{if(!controller.signal.aborted)reply({error:error.message});}).finally(()=>controllers.delete(request.id));
      }else if(request.method==='cancel'){
        const job=controllers.get(request.id);job.controller.abort(Error('APPEARANCE_BUILD_TIMEOUT'));job.task.then(()=>reply({cancelled:true}));
      }
    },terminate(){runtime.dispose();}};
    loader=createRawAppearanceLoader({rootUrl:store.rootUrl,workerFactory:()=>worker,autoCollect:false});
    const parts=[store.parts[0]],first=await loader.prepare({parts,appearanceHash:'a'.repeat(16)}).then(row=>row,error=>error);
    assert.ok(!(first instanceof Error),'prepare succeeds without AbortSignal.any: '+first?.message);await first.settled;
    assert.equal([...listeners.values()].reduce((n,set)=>n+set.size,0),0,'successful build removes forwarding and reader listeners');
    hold=true;const cancelled=loader.prepare({parts,appearanceHash:'b'.repeat(16)}).then(()=>null,error=>error);
    for(let i=0;i<32;i++)await Promise.resolve();assert.ok(heldSignal,'second prepare reaches held fetch');
    await advance(19999);assert.equal(heldSignal.aborted,false);await advance(1);
    assert.equal((await cancelled)?.code,'APPEARANCE_BUILD_TIMEOUT');assert.equal(heldSignal.aborted,true,'20 second cancel propagates without AbortSignal.any');
    assert.equal(messages.filter(message=>message.method==='cancel').length,1);
    assert.equal(runtime.snapshot().totalBytes,0);assert.equal([...listeners.values()].reduce((n,set)=>n+set.size,0),0,'cancelled build leaves no abort listeners');
    // The runtime's dispose owner must still cancel a build without an external signal.
    let outcome;const disposing=runtime.buildLook({parts,appearanceHash:'c'.repeat(16)}).catch(error=>{outcome=error;});
    for(let i=0;i<16;i++)await Promise.resolve();runtime.dispose();await disposing;
    assert.equal(outcome?.message,'loader disposed');assert.equal(runtime.snapshot().totalBytes,0);
    assert.equal([...listeners.values()].reduce((n,set)=>n+set.size,0),0,'dispose also leaves no abort listeners');
  }finally{loader?.dispose();runtime?.dispose();if(canvas)Object.defineProperty(globalThis,'OffscreenCanvas',canvas);else delete globalThis.OffscreenCanvas;if(any)Object.defineProperty(AbortSignal,'any',any);if(ownAdd)Object.defineProperty(AbortSignal.prototype,'addEventListener',ownAdd);else delete AbortSignal.prototype.addEventListener;if(ownRemove)Object.defineProperty(AbortSignal.prototype,'removeEventListener',ownRemove);else delete AbortSignal.prototype.removeEventListener;}
}

export async function browserAssertions() {
  const store=rawBrowserStore(),{runtime,plans}=probeRuntime(store),stages=[];
  await runtime.buildLook({parts:store.parts,appearanceHash:'a'.repeat(16)},s=>stages.push(s));
  const plan=plans[0],oracle=decodeAct(store.body.act),headOracle=decodeAct(store.head.act);
  const actions={stand:0,walk:8,sit:16,PICKUP:24,attack:32,ATTACK1:40,HURT:48,FREEZE:56,DIE:64,FREEZE2:72,ATTACK2:80,ATTACK3:88,SKILL:96};
  for(const [action,base] of Object.entries(actions))for(let dir=0;dir<8;dir++) {
    const expected=oracle.actions[base+dir].frames,count=plan.indexCount[base+dir];assert.equal(count,expected.length);
    for(let f=0;f<count;f++) {
      const commands=plan.frames[plan.indexStart[base+dir]+f].commands;
      const hair=commands.find(c=>c.role==='hair'),weapon=commands.find(c=>c.role==='weapon');
      assert.equal(hair.x,3+base+dir-7);assert.equal(hair.y,4+f-7);assert.equal(weapon.x,3+base+dir);assert.equal(weapon.y,4+f);
      assert.deepEqual(commands.map(c=>c.role),dir>1&&dir<6?(dir>=3&&dir<=5?['shield','body','hair','headMid','headTop','weapon','weapon_trail','headBottom','robe']:(action==='sit'?['robe','shield','body','hair','headMid','headTop','weapon','weapon_trail','headBottom']:['shield','robe','body','hair','headMid','headTop','weapon','weapon_trail','headBottom'])):['robe','body','hair','headMid','headTop','weapon','weapon_trail','headBottom','shield']);
      assert.equal(headOracle.actions[base+dir].frames.length,count);
    }
  }
  assert.equal(stages.length,1);assert.equal(runtime.snapshot().totalBytes,0,'worker retains no parsed data or pixels after delivery');runtime.dispose();
}
export async function skipAssertions() {
  const store=rawBrowserStore({bodyBinary:{oob:40}}),{runtime,plans}=probeRuntime(store);
  await assert.doesNotReject(runtime.buildLook({parts:[store.parts[0]],appearanceHash:'b'.repeat(16)}),'missing layer skips only itself');
  const plan=plans[0];assert.equal(plan.skippedLayers,2);assert.equal(plan.frames[plan.indexStart[40]].commands.length,1,'missing layer cannot discard its sibling');
  const {spr,act}=binaries(0,{actions:109});assert.equal(inspectRawAct(act,inspectRawSpr(spr)).actions.length,109);
  const bad=Buffer.from(act);bad.writeUInt16LE(65535,4);assert.throws(()=>inspectRawAct(bad,inspectRawSpr(spr)),/ACT action count/);runtime.dispose();
}
export async function r6F3Assertions() {
  const rgba=Buffer.alloc(16);rgba.write('SP');rgba[3]=2;rgba.writeUInt16LE(1,6);rgba.writeUInt16LE(1,8);rgba.writeUInt16LE(1,10);rgba.set([255,33,22,11],12);
  const mixed=Buffer.alloc(8+5+8+1024);mixed.write('SP');mixed[3]=2;mixed.writeUInt16LE(1,4);mixed.writeUInt16LE(1,6);mixed.writeUInt16LE(1,8);mixed.writeUInt16LE(1,10);mixed[12]=1;mixed.writeUInt16LE(1,13);mixed.writeUInt16LE(1,15);mixed.set([255,66,55,44],17);mixed.set([77,88,99,0],mixed.length-1024+4);
  for(const [bytes,rows] of [[rgba,[[0,0,0],[0,1,0],[1,0,-1],[1,1,-1],[-1,0,-1]]],[mixed,[[0,0,0],[1,0,1],[0,1,1],[1,1,-1],[2,0,-1]]]]){
    const spr=inspectRawSpr(bytes);for(const [index,type,expected] of rows)assert.equal(rawLayerFrame(spr,index,type),expected,'RBL frame selection');
  }
  const store=rawBrowserStore({bodySprite:rgba}),{runtime,plans}=probeRuntime(store);await runtime.buildLook({parts:[store.parts[0]],appearanceHash:'c'.repeat(16)});
  const cell=plans[0].cells[0];assert.equal(plans[0].frames[0].commands.length,1);assert.deepEqual([...convertRawFrame(cell.spr,cell.index,cell.palette).rgba],[11,22,33,255]);runtime.dispose();
}
export async function r6F4Assertions() {
  const store=rawBrowserStore({deferPalette:true});let first=true;
  const {runtime}=probeRuntime(store,{async onBuild(_plan,stage,runtime){if(first){first=false;store.unblock();await runtime.readyPalettes();}}});
  const parts=[{...store.parts[0],need:{...store.parts[0].need,color:1}}],stages=[];
  await runtime.buildLook({parts,appearanceHash:'d'.repeat(16)},s=>stages.push(s));
  assert.equal(stages[0].paletteRevision,0,'old pixels retain old revision after atlas awaits');assert.equal(stages[0].palettePending,1,'completed PAL race still requests refresh');
  const next=[];await runtime.buildLook({parts,appearanceHash:'d'.repeat(16)},s=>next.push(s));assert.equal(next[0].paletteRevision,1);assert.equal(next[0].palettePending,0);runtime.dispose();
}
export async function r6F1Assertions() {
  const store=rawBrowserStore({deferPalette:true,distinctHairPalette:true}),{runtime}=probeRuntime(store),stages=[];
  const parts=[{...store.parts[0],need:{...store.parts[0].need,color:1}}];
  let deadline;try{await Promise.race([runtime.buildLook({parts,appearanceHash:'e'.repeat(16)},s=>stages.push(s)),new Promise((_resolve,reject)=>{deadline=setTimeout(()=>{try{assert.fail('slow PAL must not block first base');}catch(error){reject(error);}},2000);})]);}finally{clearTimeout(deadline);}
  assert.equal(stages[0].palettePending,1);
  let ready=false;const wait=runtime.readyPalettes(stages[0].paletteKeys).then(()=>{ready=true;});
  const other=[];await runtime.buildLook({parts:[store.parts[0]],appearanceHash:'f'.repeat(16)},s=>other.push(s));assert.equal(other.length,1,'other look is not blocked by slow PAL');assert.equal(ready,false);
  const hair=[];await runtime.buildLook({parts:[store.parts[0],{...store.parts[1],need:{...store.parts[1].need,color:1}}],appearanceHash:'1'.repeat(16)},s=>hair.push(s));
  store.unblock();await wait;assert.equal(runtime.snapshot().palettePending,1,'per-look readiness does not wait for a later unrelated PAL');store.unblockHair();await runtime.readyPalettes();runtime.dispose();
}
export async function r6F5Assertions() {
  const fs=await import('node:fs'),{join}=await import('node:path');const {serveAppearanceStatic}=await import('../../../ops/ro-stack/dashboard/appearance-static.mjs');
  const dir=fs.mkdtempSync('E:/codex-task-data/g211-odin-a0v3/r7-static-');
  const request=async(bytes,type,encoding='identity')=>{const rel='/ro/client/appearance/raw/'+hash(bytes)+'.'+type;fs.mkdirSync(join(dir,'ro/client/appearance/raw'),{recursive:true});fs.writeFileSync(join(dir,rel+'.br'),brotliCompressSync(bytes));let status,content;const served=await serveAppearanceStatic(rel,dir,{writeHead(n){status=n;},end(b){content=b;}},{url:rel,method:'GET',headers:{'accept-encoding':encoding}},{});return {served,status,content};};
  try {
    const spr=Buffer.alloc(8+5*(4+512*512*4));spr.write('SP');spr[3]=2;spr.writeUInt16LE(5,6);for(let i=0;i<5;i++){const at=8+i*(4+512*512*4);spr.writeUInt16LE(512,at);spr.writeUInt16LE(512,at+2);}
    assert.equal(inspectRawSpr(spr).frames.length,5);const identity=await request(spr,'spr'),br=await request(spr,'spr','br');assert.equal(identity.status,200);assert.equal(br.status,200);assert.deepEqual(identity.content,spr);
    const store=rawBrowserStore({bodySprite:spr}),{runtime}=probeRuntime(store);await assert.doesNotReject(runtime.buildLook({parts:[store.parts[0]],appearanceHash:'a'.repeat(16)}));runtime.dispose();
    const oversize=Buffer.alloc(8*1048576+1);assert.throws(()=>inspectRawSpr(oversize),/binary size/);assert.throws(()=>inspectRawAct(oversize,inspectRawSpr(spr)),/binary size/);
    for(const [type,limit] of [['spr',8*1048576],['act',8*1048576],['pal',1024]]){const exact=await request(Buffer.alloc(limit),type);assert.equal(exact.status,200,type+' exact cap');assert.equal(exact.content.length,limit);assert.equal((await request(Buffer.alloc(limit+1),type)).served,false,type+' over cap');}
    const {r6PipelineCaps}=await import('./ro-appearance-raw-case.mjs');await r6PipelineCaps();
  }finally{fs.rmSync(dir,{recursive:true,force:true});}
}
export function programAssertions() {
  const store=rawBrowserStore({bodyBinary:{varied:true}}),body=binaries(0,{varied:true}),head=binaries(7,{varied:true}),spr=inspectRawSpr(body.spr);
  const assets=store.parts.map(p=>({...p,sprHash:'a',palKey:'embedded',spr,palette:spr.palette,act:inspectRawAct(p.role.startsWith('head')||p.role==='hair'?head.act:body.act,spr)}));
  const plan=buildRawProgram(assets),merged=planRawHeadMerges(plan,'test'),packed=packRawCells(plan.cells);
  for(const frame of merged.frames){const weapon=frame.commands.findIndex(c=>c.role==='weapon'),bottom=frame.commands.findIndex(c=>c.role==='headBottom');if(bottom>=0)assert.ok(bottom>weapon,'weapon separates head segments');}
  const heads=packRawCells(merged.mergedCells);for(const page of heads.pages){const dirs=new Set(page.cells.map(c=>merged.mergedCells[c.index].group));assert.equal(dirs.size,1,'merged page has one direction');}
  assert.ok(heads.pages.length>0,'lossless head runs are optimized');for(const page of heads.pages)assert.match(page.group,/:dir:[0-7]$/,'each optimized head page belongs to exactly one direction');
  const hair={...assets[1],sprHash:'hair-file',act:{actions:assets[1].act.actions.map(a=>({...a,frames:a.frames.map(f=>({...f,l:[...f.l,...f.l]}))}))}};
  const paletteHeads=palKey=>packRawCells(planRawHeadMerges(buildRawProgram([assets[0],{...hair,palKey}]),'same-look').mergedCells).pages.map(p=>p.key);
  assert.notDeepEqual(paletteHeads('embedded'),paletteHeads('new-palette'),'a PAL update cannot reuse stale merged head pixels under the same appearance hash');
  assert.ok(plan.cells.length>2,'cell identity includes tint and alpha');
  const corrected=plan.frames[plan.indexStart[0]].commands.map(c=>c.role);assert.ok(corrected.indexOf('robe')<corrected.indexOf('body'));
  for(const page of packed.pages)assert.ok(page.width*page.height*4<=1048576||page.cells.length===1,'page cap');
  const differentAct=index=>({...assets[0],act:{actions:assets[0].act.actions.map(a=>({...a,frames:a.frames.map(f=>({...f,l:f.l.map(l=>[index,...l.slice(1)])}))}))}});
  const filePages=index=>packRawCells(buildRawProgram([differentAct(index)]).cells).pages.map(p=>p.key).sort((a,b)=>a.localeCompare(b));
  assert.deepEqual(filePages(0),filePages(2),'same SPR/PAL shares file pages even when ACT uses disjoint sprite frames');
  const small=Array.from({length:6},(_,i)=>({key:String(i),group:'g',width:300,height:300}));assert.equal(packRawCells(small).pages.length,6,'fixed 1MiB pages');
  const big=packRawCells([{key:'huge',group:'g',width:600,height:500}]);assert.equal(big.pages[0].width,600);assert.equal(big.pages[0].cells.length,1,'oversize cell owns exact page');
  const ledger=createRawLedger();assert.equal(ledger.snapshot().budgetBytes,96*1048576);ledger.reserve('held',96*1048576);assert.throws(()=>ledger.reserve('over',1),/MEMORY_BUDGET/);ledger.settle('held',12);assert.equal(ledger.snapshot().totalBytes,12);ledger.clear();assert.equal(ledger.snapshot().totalBytes,0);
}
