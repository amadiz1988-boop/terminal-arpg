import { validateAppearanceRoot, parseJson } from './appearance-pack.mjs';
import { rawCheck as check, RAW_DECODED_LIMITS, rawEncodedLimit, rawPath, rawShardRelsFor, validateRawDescriptors, validateRawShard, resolveRawReference } from './appearance-raw-schema.mjs';
import { inspectRawSpr, inspectRawAct, RAW_ACTIONS } from './appearance-raw-binary.mjs';
import { buildRawProgram } from './appearance-raw-program.mjs';

// Worker transient allocations and main-thread resources use the same bounded primitive.
export function createRawLedger(budget = 96 * 1048576) {
  check(Number.isSafeInteger(budget)&&budget>0&&budget<=96*1048576,'memory budget');
  const rows=new Map();let total=0,peak=0;
  function remove(key){const r=rows.get(key);if(!r)return;rows.delete(key);total-=r.bytes;r.close?.();}
  function reserve(key,bytes,pinned=true,close){check(!rows.has(key)&&Number.isSafeInteger(bytes)&&bytes>=0,'memory reservation');check(total+bytes<=budget&&rows.size<2048,'MEMORY_BUDGET');rows.set(key,{bytes,pinned,close});total+=bytes;peak=Math.max(peak,total);}
  return {reserve,remove,get:key=>rows.get(key),pin(key,value){const row=rows.get(key);check(row,'evicted resource');row.pinned=value;},
    settle(key,bytes){const row=rows.get(key);check(row&&Number.isSafeInteger(bytes)&&bytes>=0,'memory settlement');check(total-row.bytes+bytes<=budget,'MEMORY_BUDGET');total+=bytes-row.bytes;row.bytes=bytes;peak=Math.max(peak,total);},
    clear(){for(const key of rows.keys())remove(key);},snapshot:()=>({totalBytes:total,peakBytes:peak,budgetBytes:budget,entries:rows.size})};
}
const ROLES=['body','hair','headTop','headMid','headBottom','robe','weapon','shield','weapon_trail'];

/** File-level preparation. No scene/composite cache, transferred leases or action RPCs.
 * buildAtlas(plan, ledger, options, deliver) owns temporary surfaces, not returned pixels.
 * PAL downloads are detached: a slow palette never occupies another look's build. */
export function createRawRuntime({rootUrl,fetch:fetchFn=globalThis.fetch,buildAtlas}) {
  const base=new URL(rootUrl);check(/^root\.[a-f0-9]{16}\.json$/.test(base.pathname.split('/').pop()),'root URL');
  check(typeof buildAtlas==='function','worker atlas backend required');
  const palettes=new Map(),pendingPalettes=new Map(),paletteErrors=new Map(),builds=new Set(),controllers=new Set(),lifetime=new AbortController();
  let closed=false,revision=0,sequence=0,peak=0;
  async function download(rel,maxEncoded,maxRaw,expectedEnc,ledger,signal) {
    check(!closed,'loader disposed');const key=`network:${++sequence}`;ledger.reserve(key,maxRaw*3);
    try {
      signal?.throwIfAborted();const response=await fetchFn(new URL(rel,base).href,{signal});signal?.throwIfAborted();check(response.ok,`MISSING_RO_ASSET ${rel} HTTP ${response.status}`);
      const coding=response.headers.get('content-encoding')??'identity',length=response.headers.get('content-length');
      check(['br','identity'].includes(coding)&&length!==null&&/^\d+$/.test(length),'response headers');
      const n=Number(length),enc=coding==='br'?n:expectedEnc;
      check(Number.isSafeInteger(n)&&n>0&&Number.isSafeInteger(enc)&&enc>0&&enc<=maxEncoded&&(expectedEnc===undefined||enc===expectedEnc),'encoded bytes mismatch');
      check(coding==='br'||n<=maxRaw,'raw size');check(typeof response.body?.getReader==='function','streaming response required');
      const reader=response.body.getReader(),chunks=[];let size=0;
      /** @type {Promise<void>|undefined} */let cancellation;
      const abort=()=>{cancellation=reader.cancel(signal.reason).catch(()=>{});};signal?.addEventListener('abort',abort,{once:true});
      try{for(;;){const {value,done}=await reader.read();if(done)break;size+=value.byteLength;check(size<=maxRaw,'raw size');chunks.push(value);}}
      catch(error){await (cancellation??reader.cancel()).catch(()=>{});throw error;}finally{signal?.removeEventListener('abort',abort);await cancellation;reader.releaseLock();}
      signal?.throwIfAborted();check(coding==='br'||size===n,'raw bytes mismatch');
      const bytes=new Uint8Array(size);let at=0;for(const chunk of chunks){bytes.set(chunk,at);at+=chunk.length;}
      const hash=[...new Uint8Array(await crypto.subtle.digest('SHA-256',bytes))].map(b=>b.toString(16).padStart(2,'0')).join('').slice(0,16);
      signal?.throwIfAborted();check(rel.includes(hash),'SHA mismatch');check(!closed,'loader disposed');return {bytes,enc};
    }finally{ledger.remove(key);}
  }
  function paletteTask(ref) {
    if(!ref.palette)return;
    const {p,e}=ref.palette,key=rawPath(p,'pal');
    if(palettes.has(key)||pendingPalettes.has(key)||paletteErrors.has(key))return;
    // Retained PAL bytes + all concurrent 3KiB downloads fit the loader's fixed 1MiB worker allowance.
    check(palettes.size+pendingPalettes.size+paletteErrors.size<128,'PAL cache budget');
    const ledger=createRawLedger(4096);
    const task=download(key,rawEncodedLimit(p,'pal'),RAW_DECODED_LIMITS.pal,e,ledger,lifetime.signal).then(({bytes})=>{
      check(bytes.length===RAW_DECODED_LIMITS.pal,'PAL size');if(!closed){palettes.set(key,{bytes,revision:++revision});}
    }).catch(error=>{if(!closed)paletteErrors.set(key,error.message);}).finally(()=>{ledger.clear();pendingPalettes.delete(key);});
    pendingPalettes.set(key,task);
  }
  async function buildLook(options,deliver=()=>{}) {
    const {parts,appearanceHash,reservationBytes=48*1048576}=options;
    check(!closed,'loader disposed');check(Array.isArray(parts)&&parts.length>0&&parts.length<=9,'parts count');
    check(parts.every(p=>ROLES.includes(p.role))&&new Set(parts.map(p=>p.role)).size===parts.length&&parts.some(p=>p.role==='body'),'parts roles/body');
    check(parts.every(p=>p.need?.kind===(p.role.startsWith('head')?'head':p.role)),'role/kind mismatch');
    check(typeof appearanceHash==='string'&&/^[a-f0-9]{16,64}$/.test(appearanceHash),'appearance hash');
    // One controller owns both the Worker cancellation and runtime disposal.
    const controller=new AbortController(),signal=controller.signal,abort=()=>controller.abort(options.signal.reason);
    const ledger=createRawLedger(reservationBytes);controllers.add(controller);builds.add(ledger);const sources=new Map(),parsed=new Map();
    const getSource=async(hash,type,enc)=>{
      const key=rawPath(hash,type);let task=sources.get(key);
      if(!task){task=download(key,rawEncodedLimit(hash,type),RAW_DECODED_LIMITS[type],enc,ledger,signal).then(row=>{ledger.reserve(key,row.bytes.length);return row;});sources.set(key,task);}
      const row=await task;check(row.enc===enc,'conflicting raw accounting');return row;
    };
    try {
      if(options.signal?.aborted)abort();else options.signal?.addEventListener('abort',abort,{once:true});
      const file=await download(base.pathname.split('/').pop(),16384,1048576,undefined,ledger,signal),root=parseJson(file.bytes);
      validateAppearanceRoot(root);const descriptors=validateRawDescriptors(root);ledger.reserve('root',file.bytes.length*8);
      const selected=new Map();let encoded=file.enc;
      for(const rel of new Set(parts.flatMap(p=>rawShardRelsFor(root,p.need)))) {
        const file=await download(rel,8192,4*1048576,undefined,ledger,signal),shard=parseJson(file.bytes);validateRawShard(shard,descriptors.get(rel));
        ledger.reserve(rel,file.bytes.length*8);encoded+=file.enc;check(encoded<=65536,'first-paint index budget');selected.set(rel,shard);
      }
      const assets=[];
      for(const part of parts) {
        const ref=resolveRawReference(selected,part.need),s=await getSource(ref.entry.s,'spr',ref.entry.se),a=await getSource(ref.entry.a,'act',ref.entry.ae),key=`${ref.entry.s}:${ref.entry.a}`;
        let value=parsed.get(key);
        if(!value){ledger.reserve('parsed:'+key,s.bytes.length+2048*256+a.bytes.length*16);const spr=inspectRawSpr(s.bytes);value={spr,act:inspectRawAct(a.bytes,spr)};parsed.set(key,value);}
        paletteTask(ref);assets.push({...part,...value,ref,sprHash:ref.entry.s});
      }
      // Snapshot every relevant PAL together, before making any pixels. The revision
      // belongs to this snapshot, never the clock after an async bitmap operation (F4).
      for(const p of assets){const pal=p.ref.palette&&palettes.get(rawPath(p.ref.palette.p,'pal'));p.palette=pal?.bytes??p.spr.palette;p.palKey=pal?p.ref.palette.p:'embedded';}
      const paletteRevision=revision;
      let commands=0;
      for(const base of Object.values(RAW_ACTIONS))for(let dir=0;dir<8;dir++){
        const rows=assets.map(p=>p.act.actions[(base+dir)%p.act.actions.length]);check(rows.every(a=>a?.frames.length),'ACTION_MISSING');
        const n=Math.max(...rows.map(a=>a.frames.length));for(let f=0;f<n;f++)for(const a of rows)commands+=a.frames[Math.min(f,a.frames.length-1)].l.length;
      }
      ledger.reserve('expanded-program',commands*512+104*16);
      // Reserve whole-file tint-cell metadata before the pure planner allocates it.
      const variants=new Set();
      for(const p of assets)for(const base of Object.values(RAW_ACTIONS))for(let dir=0;dir<8;dir++)for(const frame of p.act.actions[(base+dir)%p.act.actions.length].frames)for(const l of frame.l){
        if(l[0]<0)continue;const key=`${p.sprHash}:${p.palKey}:${l[8].join(',')}`;
        if(!variants.has(key)){ledger.reserve('cells:'+key,p.spr.frames.length*512+key.length*2);variants.add(key);}
      }
      const plan=buildRawProgram(assets);
      const stale=()=>assets.some(p=>p.ref.palette&&p.palKey!==p.ref.palette.p&&palettes.has(rawPath(p.ref.palette.p,'pal')));
      const publish=async result=>{
        // The atlas backend retains ownership until deliver resolves, including
        // disposal races and transfer failures, so it performs the single close.
        signal.throwIfAborted();check(!closed,'loader disposed');
        result.paletteRevision=paletteRevision;
        result.palettePending=Number(stale()||assets.some(p=>p.ref.palette&&pendingPalettes.has(rawPath(p.ref.palette.p,'pal'))));
        result.paletteKeys=assets.filter(p=>p.ref.palette).map(p=>rawPath(p.ref.palette.p,'pal'));
        await Promise.resolve(deliver(result));
      };
      signal.throwIfAborted();await buildAtlas(plan,ledger,{...options,signal},publish);signal.throwIfAborted();
      return {paletteRevision,palettePending:Number(stale()),skippedLayers:plan.skippedLayers,workerPeakBytes:ledger.snapshot().peakBytes};
    }finally{options.signal?.removeEventListener('abort',abort);peak=Math.max(peak,ledger.snapshot().peakBytes);ledger.clear();sources.clear();parsed.clear();builds.delete(ledger);controllers.delete(controller);}
  }
  return {buildLook,async readyPalettes(keys){const tasks=keys?keys.map(k=>pendingPalettes.get(k)).filter(Boolean):[...pendingPalettes.values()];await Promise.all(tasks);return {revision,errors:[...paletteErrors]};},
    snapshot:()=>({paletteRevision:revision,palettePending:pendingPalettes.size,paletteErrors:[...paletteErrors],workerPeakBytes:peak,totalBytes:[...builds].reduce((n,l)=>n+l.snapshot().totalBytes,0)+palettes.size*1024}),
    dispose(){closed=true;lifetime.abort(Error('loader disposed'));for(const controller of controllers)controller.abort(Error('loader disposed'));palettes.clear();paletteErrors.clear();for(const ledger of builds)ledger.clear();}};
}
