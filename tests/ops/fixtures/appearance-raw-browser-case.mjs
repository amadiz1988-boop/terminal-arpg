import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { brotliCompressSync } from 'node:zlib';
import { PROFILE, LIMITS } from '../../../ops/ro-stack/dashboard/appearance-pack.mjs';
import { decodeAct, decodeSpr } from '../../../scripts/lib/ro-client-image.mjs';
import { createRawRuntime, createRawLedger } from '../../../ops/ro-stack/dashboard/appearance-raw-runtime.mjs';
import { inspectRawSpr, inspectRawAct, convertRawFrame } from '../../../ops/ro-stack/dashboard/appearance-raw-binary.mjs';
// Independent hand-encoded SPR2.1 / ACT2.5. Three sprites, only the first two
// are referenced; every action has distinct anchors/counts. No licensed bytes.
/** @param {number} [anchorOffset] @param {{actions?:number,oob?:number|null}} [options] */
export function binaries(anchorOffset=0,{actions=104,oob=null}={}) {
  const spr=Buffer.alloc(8+3*8+1024);spr.write('SP');spr[2]=1;spr[3]=2;spr.writeUInt16LE(3,4);
  for(let i=0;i<3;i++){const p=8+i*8;spr.writeUInt16LE(2,p);spr.writeUInt16LE(1,p+2);spr.writeUInt16LE(2,p+4);spr[p+6]=1;spr[p+7]=i+1;}
  spr.set([11,22,33,0],spr.length-1024+4);spr.set([44,55,66,0],spr.length-1024+8);
  const chunks=[],header=Buffer.alloc(16);header.write('AC');header[2]=5;header[3]=2;header.writeUInt16LE(actions,4);chunks.push(header);
  for(let a=0;a<actions;a++) {
    const count=2+(a%2),n=Buffer.alloc(4);n.writeUInt32LE(count);chunks.push(n);
    for(let f=0;f<count;f++) {
      // oob prepends one layer whose sprite index the three-frame SPR cannot satisfy.
      const layers=[...(oob===a?[99]:[]),f%2];
      const b=Buffer.alloc(36+44*layers.length+8+16);b.writeUInt32LE(layers.length,32);let p=36;
      for(const index of layers){
        for(const v of [3+a,4+f,index,0]){b.writeInt32LE(v,p);p+=4;}
        b.set([255,255,255,255],p);p+=4;b.writeFloatLE(1,p);p+=4;b.writeFloatLE(1,p);p+=4;p+=16;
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
  const files=new Map(),calls=[],body={...binaries(0,bodyBinary),...(bodySprite?{spr:bodySprite}:{})},head=binaries(7),palette=bodySprite?Buffer.alloc(1024):Buffer.from(body.spr.subarray(-1024));palette[4]=199;
  const put=(bytes,type,family)=>{const rel=type==='json'?`shard/r-${family}.${hash(bytes)}.json`:`raw/${hash(bytes)}.${type}`;const enc=brotliCompressSync(bytes).length;files.set(rel,{bytes,enc});return {rel,hash:hash(bytes),enc};};
  const s=put(body.spr,'spr'),a=put(body.act,'act'),ha=put(head.act,'act'),pal=put(palette,'pal');
  const hairBytes=Buffer.from(palette);hairBytes[4]=177;
  const hairPal=distinctHairPalette?put(hairBytes,'pal'):pal;
  const entry={s:s.hash,se:s.enc,a:a.hash,ae:a.enc},headEntry={...entry,a:ha.hash,ae:ha.enc};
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
export function probeRuntime(store) {
  let rasters=0;const runtime=createRawRuntime({...store,composite(commands){rasters++;return {bytes:16,bounds:{left:0,top:0,right:2,bottom:2},pixels:commands.map(c=>Array.from(c.sprite.rgba)),close(){}};},cloneComposite:r=>({image:{pixels:r.pixels}})});
  return {runtime,rasters:()=>rasters};
}
export async function browserAssertions() {
  const store=rawBrowserStore({deferPalette:true}),{runtime,rasters}=probeRuntime(store),oracle=decodeAct(store.body.act),headOracle=decodeAct(store.head.act);
  // Independent upstream action numbers, deliberately not imported from product.
  const actions={stand:0,walk:8,sit:16,PICKUP:24,attack:32,ATTACK1:40,HURT:48,FREEZE:56,DIE:64,FREEZE2:72,ATTACK2:80,ATTACK3:88,SKILL:96};
  const first=await runtime.scene({parts:store.parts,appearanceHash:'a'.repeat(16),frame:0});runtime.release(first.lease);
  for(const [action,base] of Object.entries(actions))for(const dir of [0,5]) {
    const scene=await runtime.scene({parts:store.parts,appearanceHash:'a'.repeat(16),action,dir,frame:1});
    const expected=oracle.actions[base+dir].frames;
    assert.equal(scene.frames.body.count,expected.length);assert.deepEqual(scene.frames.body.anchor,[expected[1].anchors[0].offsetX,expected[1].anchors[0].offsetY]);
    assert.equal(scene.frames.hair.count,headOracle.actions[base+dir].frames.length);
    const hair=scene.commands.find(c=>c.role==='hair'),weapon=scene.commands.find(c=>c.role==='weapon');
    assert.equal(hair.x,3+base+dir-7);assert.equal(hair.y,5-7);assert.equal(weapon.x,3+base+dir);assert.equal(weapon.y,5);
    assert.deepEqual(scene.commands.map(c=>c.role),dir===0?['robe','body','hair','headMid','headTop','weapon','weapon_trail','headBottom','shield']:['shield','body','hair','headMid','headTop','weapon','weapon_trail','headBottom','robe']);
    runtime.release(scene.lease);
  }
  assert.equal(runtime.snapshot().conversions,2,'only used sprites convert, once across actions');
  const options={parts:store.parts,appearanceHash:'a'.repeat(16),action:'ATTACK1',dir:0,frame:1};
  const before=rasters(),bytes=runtime.snapshot().totalBytes,s1=await runtime.scene(options),s2=await runtime.scene(options);assert.equal(rasters(),before);assert.equal(runtime.snapshot().hits,2);assert.equal(runtime.snapshot().totalBytes,bytes+48,'both transferred leases share the cache ledger');runtime.release(s1.lease);runtime.release(s2.lease);assert.equal(runtime.snapshot().totalBytes,bytes);
  const colored=store.parts.map(p=>p.role==='body'?{...p,need:{...p.need,color:1}}:p);
  const initial=await runtime.scene({...options,parts:colored});assert.equal(initial.image.pixels[1][0],11);assert.equal(initial.palettePending,1);runtime.release(initial.lease);
  store.unblock();await runtime.readyPalettes();const revised=await runtime.scene({...options,parts:colored});assert.equal(revised.image.pixels[1][0],199);assert.equal(revised.paletteRevision,1);runtime.release(revised.lease);
  const decoded=decodeSpr(store.body.spr),spr=inspectRawSpr(store.body.spr);assert.deepEqual(Array.from(convertRawFrame(spr,0).rgba),Array.from(decoded.frames[0].rgba));
  assert.throws(()=>inspectRawAct(store.body.act.subarray(0,-1),spr),/boundary/);
  runtime.dispose();assert.equal(runtime.snapshot().totalBytes,0);
  const ledger=createRawLedger(32);ledger.reserve('lease',16,true);ledger.reserve('frame',16);ledger.reserve('composite',16);assert.equal(ledger.get('frame'),undefined);assert.equal(ledger.snapshot().totalBytes,32);assert.equal(ledger.snapshot().evictions,1);assert.throws(()=>ledger.reserve('other',17),/MEMORY_BUDGET/);ledger.clear();assert.equal(ledger.snapshot().totalBytes,0);
}
// RBL Loaders/Action.js reads whatever count the header declares; EntityRender.js renderLayer
// drops a layer whose frame is absent. Expected values are hand-counted from binaries() above.
export async function skipAssertions() {
  const {spr,act}=binaries(0,{oob:40}),sprite=inspectRawSpr(spr);
  assert.equal(inspectRawAct(binaries(0,{actions:109}).act,inspectRawSpr(binaries(0,{actions:109}).spr)).actions.length,109);
  assert.equal(inspectRawAct(act,sprite).skippedLayers,2,'action 40 has two frames with one absent layer each');
  const forged=Buffer.from(binaries().act);forged.writeUInt16LE(65535,4);assert.throws(()=>inspectRawAct(forged,sprite),/ACT action count/);
  const store=rawBrowserStore({bodyBinary:{oob:40}}),{runtime}=probeRuntime(store);
  const scene=await runtime.scene({parts:store.parts.slice(0,1),appearanceHash:'d'.repeat(16),action:'ATTACK1',dir:0,frame:0});
  assert.deepEqual(scene.commands.map(c=>[c.role,c.x,c.y]),[['body',43,4]],'the sibling layer still draws');
  assert.equal(scene.skippedLayers,1);assert.equal(runtime.snapshot().skippedLayers,1);
  runtime.dispose();
  // Composite-only leases bill the composite alone: a 16 byte raster moves the ledger by 16.
  const store2=rawBrowserStore();let lastLease=0;
  const billed=createRawRuntime({...store2,composite:()=>({bytes:16,bounds:{left:0,top:0,right:2,bottom:2},close(){}}),cloneComposite:()=>({image:{}})});
  const warm=await billed.scene({parts:store2.parts.slice(0,1),appearanceHash:'8'.repeat(16),compositeOnly:true});billed.release(warm.lease);lastLease=billed.snapshot().totalBytes;
  const leased=await billed.scene({parts:store2.parts.slice(0,1),appearanceHash:'8'.repeat(16),compositeOnly:true});
  assert.equal(billed.snapshot().totalBytes-lastLease,16);billed.release(leased.lease);billed.dispose();
  // A batch is one reply carrying only what a drawn frame needs; every lease is billed; a failure leaks nothing.
  const store3=rawBrowserStore();let clones=0,failAt=Infinity;const bitmaps=[];
  const batching=createRawRuntime({...store3,composite:()=>({bytes:16,bounds:{left:0,top:0,right:2,bottom:2},close(){}}),cloneComposite(){if(++clones===failAt)throw Error('clone fixture');const image={closed:false,close(){this.closed=true;}};bitmaps.push(image);return {image};}});
  const one={parts:store3.parts.slice(0,1),appearanceHash:'9'.repeat(16),action:'ATTACK1',dir:0};
  const idle=batching.snapshot().totalBytes;
  const warmBatch=await batching.scenes({...one,frames:[1,0]});for(const item of warmBatch.items)batching.release(item.lease);
  const single=await batching.scenes({...one,frames:[1]});assert.equal(single.count,2,'a one-frame batch still reports the authored length');batching.release(single.items[0].lease);
  const resting=batching.snapshot().totalBytes,batch=await batching.scenes({...one,frames:[1,0]});
  assert.equal(batch.count,2,'authored ATTACK1 length, not the batch length');assert.equal(batch.items.length,2);assert(idle<resting);
  assert.deepEqual(Object.keys(batch.items[0]).sort(),['bounds','image','lease'],'no per-frame layer data in the reply');
  assert.equal(batching.snapshot().totalBytes-resting,32,'both leases billed');for(const item of batch.items)batching.release(item.lease);assert.equal(batching.snapshot().totalBytes,resting);
  clones=0;failAt=2;bitmaps.length=0;await assert.rejects(batching.scenes({...one,frames:[0,1]}),/clone fixture/);
  assert.equal(bitmaps.length,1);assert.equal(bitmaps[0].closed,true,'the frame done before the failure is closed');assert.equal(batching.snapshot().totalBytes,resting,'and its lease returned');
  failAt=Infinity;await assert.rejects(batching.scenes({...one,frames:[]}),/frame batch/);await assert.rejects(batching.scenes({...one,frames:Array(9).fill(0)}),/frame batch/);
  batching.dispose();
  // The LRU stops at 95% so a pinned download lands inside the budget; only pinned work may pass that line.
  const roomy=createRawLedger(1000);roomy.reserve('old',500);roomy.reserve('newer',400);roomy.reserve('download',100,true);
  assert.equal(roomy.snapshot().totalBytes,500);assert.equal(roomy.snapshot().evictions,1);assert.equal(roomy.snapshot().peakBytes,900);assert.equal(roomy.get('old'),undefined,'1000 would ride the budget, the line is 950');
  const edge=createRawLedger(1000);edge.reserve('a',500);edge.reserve('b',450);assert.equal(edge.snapshot().evictions,0,'exactly on the line evicts nothing');assert.equal(edge.snapshot().totalBytes,950);
  const held=createRawLedger(1000);held.reserve('a',980,true);assert.equal(held.snapshot().totalBytes,980,'pinned work may use the last 5%');held.reserve('b',20,true);assert.equal(held.snapshot().totalBytes,1000);assert.throws(()=>held.reserve('c',1,true),/MEMORY_BUDGET/);
  assert.equal(createRawLedger().snapshot().budgetBytes,96*1048576,'the budget itself stays 96 MiB');assert.equal(createRawLedger().snapshot().evictAtBytes,95630131);
}

const flushR6=async()=>{for(let i=0;i<64;i++)await Promise.resolve();};

export async function r6F5Assertions() {
  const fs=await import('node:fs'),{join}=await import('node:path');
  const {serveAppearanceStatic}=await import('../../../ops/ro-stack/dashboard/appearance-static.mjs');
  const dir=fs.mkdtempSync('E:/codex-task-data/g211-odin-a0v3/r6-static-');
  const request=async(bytes,type,encoding='identity')=>{
    const rel='/ro/client/appearance/raw/'+hash(bytes)+'.'+type;fs.mkdirSync(join(dir,'ro/client/appearance/raw'),{recursive:true});
    fs.writeFileSync(join(dir,rel+'.br'),brotliCompressSync(bytes));
    let status,content;
    const served=await serveAppearanceStatic(rel,dir,{writeHead(n){status=n;},end(b){content=b;}},{url:rel,method:'GET',headers:{'accept-encoding':encoding}},{});
    return {served,status,content};
  };
  try {
    const spr=Buffer.alloc(8+5*(4+512*512*4));spr.write('SP');spr[3]=2;spr.writeUInt16LE(5,6);
    for(let i=0;i<5;i++){const at=8+i*(4+512*512*4);spr.writeUInt16LE(512,at);spr.writeUInt16LE(512,at+2);}
    assert.equal(inspectRawSpr(spr).frames.length,5);
    const identity=await request(spr,'spr'),br=await request(spr,'spr','br');
    assert.equal(identity.status,200,'legal 5MiB SPR must serve identity as well as br');assert.equal(br.status,200);assert.deepEqual(identity.content,spr);
    const store=rawBrowserStore({bodySprite:spr}),{runtime}=probeRuntime(store);
    try {let scene;await assert.doesNotReject(async()=>{scene=await runtime.scene({parts:[store.parts[0]],appearanceHash:'c'.repeat(16)});},'runtime also accepts the legal 5MiB SPR');assert.equal(scene.skippedLayers,0);runtime.release(scene.lease);}finally{runtime.dispose();}
    const oversize=Buffer.alloc(8*1048576+1);assert.throws(()=>inspectRawSpr(oversize),/binary size/);assert.throws(()=>inspectRawAct(oversize,inspectRawSpr(spr)),/binary size/);
    for(const [type,limit] of [['spr',8*1048576],['act',8*1048576],['pal',1024]]) {
      const exact=await request(Buffer.alloc(limit),type);assert.equal(exact.status,200,type+' exact decoded cap');assert.equal(exact.content.length,limit);
      const over=await request(Buffer.alloc(limit+1),type);assert.equal(over.served,false,type+' over decoded cap rejected');
    }
    const {r6PipelineCaps}=await import('./ro-appearance-raw-case.mjs');await r6PipelineCaps();
  } finally {fs.rmSync(dir,{recursive:true,force:true});}
}

// Readiness metadata must describe all returned pixels, not the clock after an await.
export async function r6F4Assertions() {
  for(const mode of ['scene-clone','batch-clone','batch-between','between-assets']) {
    const store=rawBrowserStore({deferPalette:true});let clones=0;
    const fetch=async url=>{if(mode==='between-assets'&&url.endsWith(hash(store.head.act)+'.act')){store.unblock();await runtime.readyPalettes();}return store.fetch(url);};
    const runtime=createRawRuntime({...store,fetch,composite(commands){return {bytes:16,bounds:{},pixels:commands.map(c=>[...c.sprite.rgba]),close(){}};},async cloneComposite(r){
      if((['scene-clone','batch-between'].includes(mode)&&++clones===1)||(mode==='batch-clone'&&++clones===2)){store.unblock();await runtime.readyPalettes();}
      return {image:{pixels:r.pixels,close(){}},images:[]};
    }});
    const options={parts:[{...store.parts[0],need:{...store.parts[0].need,color:1}},...(mode==='between-assets'?[store.parts[1]]:[])],appearanceHash:'a'.repeat(16)};
    try {
      const result=mode.startsWith('batch')?await runtime.scenes({...options,frames:[0,1]}):await runtime.scene(options);
      const items=result.items??[result];assert.equal(items[0].image.pixels[0][0],11,'first raster really used embedded PAL');
      assert.equal(result.paletteRevision,0,'old pixels must retain their generation across every await');
      assert.ok(result.palettePending>0,'a completed PAL race must still signal refresh');
      assert.equal(runtime.snapshot().paletteRevision,1);assert.equal(runtime.snapshot().palettePending,0);
      for(const item of items)runtime.release(item.lease);
      const ready=await runtime.readyPalettes();assert.equal(ready.revision,1);
      const refreshed=await runtime.scenes({...options,frames:[0,1]});
      assert.equal(refreshed.paletteRevision,1);assert.equal(refreshed.palettePending,0);assert.ok(refreshed.items.every(i=>i.image.pixels[0][0]===199));
      for(const item of refreshed.items)runtime.release(item.lease);
    } finally {store.unblock();await runtime.readyPalettes();runtime.dispose();}
  }
  // Clones completing after disposal cannot return unowned images or resurrect leases.
  const store=rawBrowserStore();let disposeAtClone=false,throwAtClone=false,closes=0;
  const runtime=createRawRuntime({...store,composite:()=>({bytes:16,bounds:{},close(){}}),async cloneComposite(){if(throwAtClone)throw Error('clone failure');if(disposeAtClone){await Promise.resolve();runtime.dispose();}return {image:{close(){closes++;}},images:[{close(){closes++;}}]};}});
  const options={parts:[store.parts[0]],appearanceHash:'b'.repeat(16)};
  const warm=await runtime.scene(options);runtime.release(warm.lease);const resting=runtime.snapshot().totalBytes;
  throwAtClone=true;await assert.rejects(runtime.scene(options),/clone failure/);assert.equal(runtime.snapshot().totalBytes,resting,'failed clone returns its reservation');
  throwAtClone=false;disposeAtClone=true;await assert.rejects(runtime.scene(options),/disposed/);assert.equal(closes,2,'post-disposal clone closes all newly made images');assert.equal(runtime.snapshot().totalBytes,0);
}

// EntityRender:1073-1092 offsets only type 1, then checks the actual SPR frames.
export async function r6F3Assertions() {
  const {rawLayerFrame}=await import('../../../ops/ro-stack/dashboard/appearance-raw-binary.mjs');
  const rgba=Buffer.alloc(16);rgba.write('SP');rgba[3]=2;rgba.writeUInt16LE(1,6);rgba.writeUInt16LE(1,8);rgba.writeUInt16LE(1,10);rgba.set([255,33,22,11],12);
  const mixed=Buffer.alloc(8+5+8+1024);mixed.write('SP');mixed[3]=2;mixed.writeUInt16LE(1,4);mixed.writeUInt16LE(1,6);mixed.writeUInt16LE(1,8);mixed.writeUInt16LE(1,10);mixed[12]=1;mixed.writeUInt16LE(1,13);mixed.writeUInt16LE(1,15);mixed.set([255,66,55,44],17);mixed.set([77,88,99,0],mixed.length-1024+4);
  for(const [bytes,rows] of [[rgba,[[0,0,0],[0,1,0],[1,0,-1],[1,1,-1],[-1,0,-1]]],[mixed,[[0,0,0],[1,0,1],[0,1,1],[1,1,-1],[2,0,-1]]]]) {
    const spr=inspectRawSpr(bytes);
    for(const [index,type,expected] of rows)assert.equal(rawLayerFrame(spr,index,type),expected,'RBL actual frame bounds, including pure RGBA type0');
  }
  const store=rawBrowserStore({bodySprite:rgba}),{runtime}=probeRuntime(store);
  try {const scene=await runtime.scene({parts:[store.parts[0]],appearanceHash:'a'.repeat(16)});assert.equal(scene.skippedLayers,0);assert.equal(scene.commands.length,1);assert.deepEqual(scene.image.pixels[0],[11,22,33,255]);runtime.release(scene.lease);}finally{runtime.dispose();}
}


export async function r6F2Assertions() {
  const {createRawAppearanceLoader}=await import('../../../ops/ro-stack/dashboard/appearance-raw-loader.mjs');
  for(const batch of [false,true])for(const failure of ['saturated','post-throw','rpc-error']) {
    const posted=[];let closed=0,mode='ok',serial=0;
    const item=()=>({lease:'lease:'+ ++serial,image:{close(){closed++;}},images:[]});
    const worker={postMessage(message){
      if(mode==='post-throw'&&['release','releaseMany'].includes(message.method))throw Error('release post failed');
      posted.push(message);
      if(message.method==='init'||message.method==='scene')queueMicrotask(()=>this.onmessage({data:{id:message.id,value:message.method==='scene'?item():true}}));
    },terminate(){}};
    const loader=createRawAppearanceLoader({rootUrl:'https://fixture.invalid/root.json',workerFactory:()=>worker});
    const a=await loader.scene({}),b=batch?await loader.scene({}):null;
    const list=batch?[a,a,b,b]:[a];
    const free=()=>batch?loader.releaseAll(list):loader.release(a);
    const replies=()=>posted.filter(m=>['release','releaseMany'].includes(m.method));
    const ack=(message,error)=>worker.onmessage({data:{id:message.id,...(error?{error}:{value:true})}});
    try {
      const pending=failure==='saturated'?Array.from({length:128},()=>loader.snapshot()):[];await flushR6();
      if(failure==='saturated'){
        await assert.rejects(loader.snapshot(),/RPC budget/,'ordinary work remains bounded');
        const release=free();await flushR6();
        assert.equal(replies().length,1,'reclamation has bounded reserved admission with 128 ordinary RPCs');
        assert.equal(closed,0,'ownership and bitmaps survive until worker confirmation');
        // Duplicate/overlapping public release calls share the original operation.
        const duplicate=free();duplicate.catch(()=>{});await flushR6();assert.equal(replies().length,1,'no duplicate in-flight release');
        ack(replies().at(-1));await flushR6();assert.equal(replies().length,1,'no duplicate queued release after confirmation');await assert.doesNotReject(Promise.all([release,duplicate]),'duplicate release must share worker confirmation');
        for(const message of posted.filter(m=>m.method==='snapshot'))ack(message);await Promise.all(pending);
      } else {
        mode=failure;
        const release=free();await flushR6();
        if(failure==='rpc-error')ack(replies().at(-1),'worker release rejected');
        await assert.rejects(release,/release (post failed|rejected)/);
        assert.equal(closed,0,'failed release retains ownership and open bitmaps for retry');
        mode='ok';const retry=free();await flushR6();assert.ok(replies().length>0,'retry posts the retained lease');ack(replies().at(-1));await retry;
      }
      assert.equal(closed,batch?2:1,'each object closes exactly once after confirmation');
      if(batch)assert.equal(replies().at(-1).args.length,2,'duplicate batch entries release only two leases');
      const n=replies().length;await free();assert.equal(replies().length,n,'confirmed release is idempotent');
    } finally {loader.dispose();}
  }
  // Replies already resolved by the transport can cross dispose before the API
  // continuation admits their ownership. Such late images still need closing.
  for(const batch of [false,true]) {
    const posted=[];let closed=0;
    const worker={postMessage(m){posted.push(m);if(m.method==='init')queueMicrotask(()=>this.onmessage({data:{id:m.id,value:true}}));},terminate(){}};
    const loader=createRawAppearanceLoader({rootUrl:'https://fixture.invalid/root.json',workerFactory:()=>worker});
    const pending=batch?loader.scenes({}):loader.scene({});await flushR6();
    const item={lease:'lease:late',image:{close(){closed++;}},images:[]},message=posted.at(-1);
    worker.onmessage({data:{id:message.id,value:batch?{items:[item],count:1}:item}});loader.dispose();
    await assert.rejects(pending,/disposed/,'disposed owner must reject a resolved-but-unadmitted reply');assert.equal(closed,1,'late reply bitmap is closed once');loader.dispose();assert.equal(closed,1);
  }
  // Reclamation queues only owned leases, separately from normal/prefetch work.
  // One failed control must not strand the next control or block ordinary RPCs.
  {
    const posted=[];let closed=0,serial=0;
    const worker={postMessage(m){posted.push(m);if(!['release','releaseMany'].includes(m.method))queueMicrotask(()=>this.onmessage({data:{id:m.id,value:m.method==='scene'?{lease:'lease:q'+ ++serial,image:{close(){closed++;}}}:true}}));},terminate(){}};
    const loader=createRawAppearanceLoader({rootUrl:'https://fixture.invalid/root.json',workerFactory:()=>worker});
    const a=await loader.scene({}),b=await loader.scene({});
    const first=loader.release(a),second=loader.releaseAll([b,b]);first.catch(()=>{});second.catch(()=>{});await flushR6();
    const messages=()=>posted.filter(m=>['release','releaseMany'].includes(m.method));
    assert.equal(messages().length,1,'one reclamation RPC in flight, the next waits');assert.equal(await loader.snapshot(),true,'ordinary work never joins the reclamation queue');
    worker.onmessage({data:{id:messages()[0].id,error:'first control rejected'}});await assert.rejects(first,/first control rejected/);await flushR6();
    assert.equal(messages().length,2,'a rejected control does not stall later reclamation');assert.equal(closed,0);
    worker.onmessage({data:{id:messages()[1].id,value:true}});await assert.doesNotReject(second,'second reclamation remains admitted');assert.equal(closed,1);
    const retry=loader.release(a);await flushR6();worker.onmessage({data:{id:messages()[2].id,value:true}});await retry;assert.equal(closed,2);loader.dispose();
  }
  // A fatal transport error ends the owner and closes all leases, including an in-flight release.
  const posted=[];let closed=0,terminated=0;
  const worker={postMessage(m){posted.push(m);if(m.method==='init'||m.method==='scene')queueMicrotask(()=>this.onmessage({data:{id:m.id,value:m.method==='scene'?{lease:'lease:fatal',image:{close(){closed++;}}}:true}}));},terminate(){terminated++;}};
  const loader=createRawAppearanceLoader({rootUrl:'https://fixture.invalid/root.json',workerFactory:()=>worker});const s=await loader.scene({}),release=loader.release(s);await flushR6();worker.onerror({message:'transport fatal'});
  await assert.rejects(release,/transport fatal/);assert.equal(closed,1);loader.dispose();assert.equal(closed,1);assert.equal(terminated,1);
}

// RBL EntityRender:753-763: only the requested PAL may delay its readiness notice,
// never fallback rendering or resource reclamation for another scene.
export async function r6F1Assertions() {
  const {registerHooks}=await import('node:module');
  const store=rawBrowserStore({deferPalette:true,distinctHairPalette:true});
  const {runtime}=probeRuntime(store),dependency=new URL('../../../ops/ro-stack/dashboard/appearance-raw-runtime.mjs',import.meta.url).href;
  globalThis.r6Runtime=runtime;
  const hook=registerHooks({resolve(specifier,ctx,next){if(specifier==='./appearance-raw-runtime.mjs'&&ctx.parentURL?.includes('appearance-raw-worker.mjs'))return {url:dependency+'?r6-backend',shortCircuit:true};return next(specifier,ctx);},load(url,ctx,next){if(url===dependency+'?r6-backend')return {format:'module',shortCircuit:true,source:'export const createRawRuntime=()=>globalThis.r6Runtime;'};return next(url,ctx);}});
  const answers=new Map(),waiting=new Map();let sequence=0;
  globalThis.self={postMessage(data){answers.set(data.id,data);waiting.get(data.id)?.(data);waiting.delete(data.id);}};
  await import('../../../ops/ro-stack/dashboard/appearance-raw-worker.mjs');
  const rpc=(method,args)=>{const id=++sequence;return {id,task:new Promise(resolve=>{waiting.set(id,resolve);self.onmessage({data:{id,method,args}});})};};
  const options={parts:[{...store.parts[0],need:{...store.parts[0].need,color:1}}],appearanceHash:'a'.repeat(16)};
  try {
    await rpc('init',{}).task;
    const first=(await rpc('scene',options).task).value;assert.equal(first.palettePending,1);
    const ready=rpc('readyPalettes'),snapshot=rpc('snapshot'),release=rpc('release',first.lease);
    const other=rpc('scene',{...options,parts:[store.parts[0]]});
    // An event-loop turn lets the real fetch/digest complete; no wall-clock polling.
    await new Promise(resolve=>setImmediate(resolve));
    assert.ok(answers.has(snapshot.id),'snapshot must not wait for unrelated PAL');
    assert.ok(answers.has(release.id),'release must not wait for unrelated PAL');
    assert.ok(answers.has(other.id),'unrelated scene must render with PAL held');
    assert.ok(!answers.has(ready.id),'the original PAL is still held');
    const hair=rpc('scene',{...options,parts:[store.parts[0],{...store.parts[1],need:{...store.parts[1].need,color:1}}]});
    const hairScene=(await hair.task).value;assert.equal(hairScene.palettePending,2);
    store.unblock();await ready.task;
    assert.equal(runtime.snapshot().palettePending,1,'ready captures only PAL tasks present at its admission');
    await rpc('release',hairScene.lease).task;await rpc('release',answers.get(other.id).value.lease).task;
    await Promise.all([snapshot.task,release.task,other.task]);
  } finally {store.unblock();store.unblockHair();await runtime.readyPalettes();runtime.dispose();hook.deregister();delete globalThis.self;delete globalThis.r6Runtime;}
}
