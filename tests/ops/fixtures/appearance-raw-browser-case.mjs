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
export function rawBrowserStore({deferPalette=false,bodyBinary={}}={}) {
  const files=new Map(),calls=[],body=binaries(0,bodyBinary),head=binaries(7),palette=Buffer.from(body.spr.subarray(-1024));palette[4]=199;
  const put=(bytes,type,family)=>{const rel=type==='json'?`shard/r-${family}.${hash(bytes)}.json`:`raw/${hash(bytes)}.${type}`;const enc=brotliCompressSync(bytes).length;files.set(rel,{bytes,enc});return {rel,hash:hash(bytes),enc};};
  const s=put(body.spr,'spr'),a=put(body.act,'act'),ha=put(head.act,'act'),pal=put(palette,'pal');
  const entry={s:s.hash,se:s.enc,a:a.hash,ae:a.enc},headEntry={...entry,a:ha.hash,ae:ha.enc};
  const families=[['js-novice-male',{body:entry,p1:{p:pal.hash,e:pal.enc},r1:{...entry,spr:'shared',topLayer:0}}],['hair',{'1-male':headEntry,'1-male-p1':{p:pal.hash,e:pal.enc}}],['head',{'1-male':headEntry}],...['weapon','shield','trail'].map(k=>[`${k}-novice-male`,{'검':entry}])];
  const raw=families.map(([family,entries])=>{const keys=Object.keys(entries),s=put(Buffer.from(JSON.stringify({schema:'ro-appearance-raw-shard-v1',family,entries})),'json',family);return [s.rel,keys[0],keys.at(-1)];});
  const root={schema:'ro-appearance-root-v3',assetSet:'a'.repeat(64),client:'b'.repeat(64),generator:'ro-appearance-gen-v1',profile:PROFILE,jobs:['novice'],jobMap:{0:'novice'},hairMap:{M:{0:1},F:{0:1}},shards:{jobsex:{},hair:[],head:[],weapon:null,shield:null},limits:LIMITS,raw};
  const rb=Buffer.from(JSON.stringify(root)),rootRel=`root.${hash(rb)}.json`;files.set(rootRel,{bytes:rb,enc:brotliCompressSync(rb).length});
  let unblock;const blocked=deferPalette?new Promise(resolve=>{unblock=resolve;}):Promise.resolve();
  const fetch=async url=>{const rel=new URL(url).pathname.split('/appearance/')[1];calls.push(rel);if(rel.endsWith('.pal'))await blocked;const file=files.get(rel);return file?new Response(file.bytes,{headers:{'content-length':String(file.enc),'content-encoding':'br'}}):new Response(null,{status:404});};
  const parts=['body','hair','headMid','headTop','headBottom','robe','weapon','weapon_trail','shield'].map(role=>({role,need:{kind:role.startsWith('head')?'head':role,sex:'male',...(['hair','headMid','headTop','headBottom','robe'].includes(role)?{id:1}:{}),...(['body','robe','weapon','weapon_trail','shield'].includes(role)?{job:'novice'}:{}),...(['weapon','weapon_trail','shield'].includes(role)?{name:'검'}:{})}}));
  return {files,root,rootRel,rootUrl:`https://assets.example/appearance/${rootRel}`,fetch,calls,body,head,parts,unblock:()=>unblock?.()};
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
