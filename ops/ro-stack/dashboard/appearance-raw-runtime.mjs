import { validateAppearanceRoot, parseJson } from './appearance-pack.mjs';
import { rawCheck as check, RAW_DECODED_LIMITS, rawEncodedLimit, rawPath, rawShardRelsFor, validateRawDescriptors, validateRawShard, resolveRawReference } from './appearance-raw-schema.mjs';
import { RAW_ACTIONS, inspectRawSpr, inspectRawAct, convertRawFrame, rawLayerFrame } from './appearance-raw-binary.mjs';

// A single LRU covers source bytes, conservative parsed-metadata reservations,
// lazy RGBA frames, raster composites AND outstanding transferred image leases.
// The LRU stops at 95% of the budget, so a pinned 24 MiB download lands inside the budget
// instead of on its edge. Only pinned work may use the last 5%.
export function createRawLedger(budget = 96 * 1048576) {
  check(Number.isSafeInteger(budget) && budget > 0 && budget <= 96 * 1048576, 'memory budget');
  const rows = new Map(), evictAt = Math.floor(budget * .95); let total = 0, peak = 0, evictions = 0;
  function remove(key) { const r = rows.get(key); if (!r) return; rows.delete(key); total -= r.bytes; r.close?.(); }
  function reserve(key, bytes, pinned = false, close) {
    check(!rows.has(key) && Number.isSafeInteger(bytes) && bytes >= 0 && bytes <= budget, 'memory reservation');
    for (const [k,r] of rows) { if (total + bytes <= evictAt && rows.size < 2048) break; if (!r.pinned) { remove(k); evictions++; } }
    check(total + bytes <= budget && rows.size < 2048, 'MEMORY_BUDGET');
    rows.set(key,{bytes,pinned,close});total+=bytes;peak=Math.max(peak,total);
  }
  return { reserve, remove, get(key) { const r=rows.get(key);if(r){rows.delete(key);rows.set(key,r);}return r; },
    pin(key,value) { const r=rows.get(key);check(r,'evicted resource');r.pinned=value; },
    clear() { for(const key of rows.keys()) remove(key); },
    snapshot:() => ({totalBytes:total,peakBytes:peak,budgetBytes:budget,evictAtBytes:evictAt,entries:rows.size,evictions}) };
}
const ROLES = ['body','hair','headTop','headMid','headBottom','robe','weapon','shield','weapon_trail'];
/** @param {{rootUrl:string,fetch?:typeof globalThis.fetch,budgetBytes?:number,composite:(commands:object[],ledger:ReturnType<typeof createRawLedger>)=>{bytes:number,bounds:object,close?:()=>void},cloneComposite:(raster:object,options:{compositeOnly:boolean})=>{image:unknown,images?:unknown[]}|Promise<{image:unknown,images?:unknown[]}>}} options */
export function createRawRuntime({rootUrl,fetch:fetchFn = globalThis.fetch,budgetBytes,composite,cloneComposite}) {
  const base = new URL(rootUrl); check(/^root\.[a-f0-9]{16}\.json$/.test(base.pathname.split('/').pop()),'root URL');
  check(typeof composite === 'function' && typeof cloneComposite === 'function', 'worker raster backend required');
  const ledger = createRawLedger(budgetBytes), cache = new Map(), pendingPalettes = new Map(), paletteErrors = new Map();
  let root, descriptors, rootEnc = 0, revision = 0, sequence = 0, hits = 0, conversions = 0, skippedLayers = 0, closed = false;
  const cached = key => { if (!ledger.get(key)) return; return cache.get(key); };
  function put(key,bytes,value,pinned=false) { check(!closed,'loader disposed');ledger.reserve(key,bytes,pinned,() => { cache.delete(key);value?.close?.(); });cache.set(key,value);return value; }
  async function download(rel,maxEncoded,maxRaw,expectedEnc) {
    check(!closed,'loader disposed');
    // Reserve before stream/chunk allocation. Fetch transparently decodes br.
    const key = `network:${++sequence}`; ledger.reserve(key,maxRaw*3,true);
    try {
      const response = await fetchFn(new URL(rel,base).href); check(response.ok,`MISSING_RO_ASSET ${rel} HTTP ${response.status}`);
      const coding = response.headers.get('content-encoding') ?? 'identity', length = response.headers.get('content-length');
      check(['br','identity'].includes(coding) && length !== null && /^\d+$/.test(length), 'response headers');
      const n=Number(length), enc=coding==='br'?n:expectedEnc;
      check(Number.isSafeInteger(n) && n>0 && Number.isSafeInteger(enc) && enc>0 && enc<=maxEncoded && (expectedEnc===undefined || enc===expectedEnc),'encoded bytes mismatch');
      check(coding==='br' || n<=maxRaw,'raw size'); check(typeof response.body?.getReader==='function','streaming response required');
      const reader=response.body.getReader(), chunks=[];let size=0;
      try { for(;;) { const {value,done}=await reader.read();if(done)break;size+=value.byteLength;check(size<=maxRaw,'raw size');chunks.push(value); } }
      catch(error) { await reader.cancel().catch(()=>{});throw error; } finally {reader.releaseLock();}
      check(coding==='br' || size===n,'raw bytes mismatch');
      const bytes=new Uint8Array(size);let p=0;for(const chunk of chunks){bytes.set(chunk,p);p+=chunk.length;}
      const hash=[...new Uint8Array(await crypto.subtle.digest('SHA-256',bytes))].map(b=>b.toString(16).padStart(2,'0')).join('').slice(0,16);
      check(rel.includes(hash),'SHA mismatch'); return {bytes,enc};
    } finally {ledger.remove(key);}
  }
  async function loadRoot() {
    if(root)return root;
    const file=await download(base.pathname.split('/').pop(),16384,1048576);
    const value=parseJson(file.bytes);validateAppearanceRoot(value);descriptors=validateRawDescriptors(value);
    put('root',file.bytes.length*8,value,true);root=value;rootEnc=file.enc;return root;
  }
  async function references(parts,locks) {
    await loadRoot();const selected=new Map();let encoded=rootEnc;
    for(const rel of new Set(parts.flatMap(p=>rawShardRelsFor(root,p.need)))) {
      let row=cached(rel);
      if(!row){const file=await download(rel,8192,4*1048576);const shard=parseJson(file.bytes);validateRawShard(shard,descriptors.get(rel));row=put(rel,file.bytes.length*8,{shard,enc:file.enc});}
      ledger.pin(rel,true);locks.add(rel);
      encoded+=row.enc;check(encoded<=65536,'first-paint index budget');selected.set(rel,row.shard);
    }
    return parts.map(part=>({...part,ref:resolveRawReference(selected,part.need)}));
  }
  async function source(hash,type,enc) {
    const key=rawPath(hash,type);let row=cached(key);
    if(!row){const {bytes}=await download(key,rawEncodedLimit(hash,type),RAW_DECODED_LIMITS[type],enc);row=put(key,bytes.length,{bytes,enc});}
    check(row.enc===enc,'conflicting raw accounting');return {key,...row};
  }
  function paletteTask(ref) {
    if(!ref.palette)return;
    const {p,e}=ref.palette,key=rawPath(p,'pal');
    if(cached(key)||pendingPalettes.has(key)||paletteErrors.has(key))return;
    const task=source(p,'pal',e).then(row=>{check(row.bytes.length===RAW_DECODED_LIMITS.pal,'PAL size');revision++;}).catch(error=>{paletteErrors.set(key,error.message);if(paletteErrors.size>128)paletteErrors.delete(paletteErrors.keys().next().value);}).finally(()=>pendingPalettes.delete(key));
    pendingPalettes.set(key,task);
  }
  async function asset(ref,locks) {
    const s=await source(ref.entry.s,'spr',ref.entry.se);ledger.pin(s.key,true);locks.add(s.key);
    const a=await source(ref.entry.a,'act',ref.entry.ae);ledger.pin(a.key,true);locks.add(a.key);
    const key=`parsed:${ref.entry.s}:${ref.entry.a}`;let parsed=cached(key);
    if(!parsed) {
      // ACT objects at 16x wire bytes; reserve all 2048 possible SPR frame records
      // before parsing, including tiny/empty frames whose metadata dominates pixels.
      ledger.reserve(key,s.bytes.length + 2048*256 + a.bytes.length*16,true,()=>cache.delete(key));
      try {const spr=inspectRawSpr(s.bytes);parsed={spr,act:inspectRawAct(a.bytes,spr)};cache.set(key,parsed);}catch(error){ledger.remove(key);throw error;}
    }
    ledger.pin(key,true);locks.add(key);paletteTask(ref);
    const pal=ref.palette?cached(rawPath(ref.palette.p,'pal')):null;
    if(pal){const key=rawPath(ref.palette.p,'pal');ledger.pin(key,true);locks.add(key);}
    return {...parsed,palette:pal?.bytes ?? parsed.spr.palette,palKey:pal?ref.palette.p:'embedded',paletteRevision:revision};
  }
  /** @param {{parts:Array<{role:string,need:object}>,action?:string,dir?:number,frame?:number,appearanceHash:string,compositeOnly?:boolean}} options */
  async function scene({parts,action='stand',dir=0,frame=0,appearanceHash,compositeOnly=false}) {
    check(!closed,'loader disposed');check(Array.isArray(parts)&&parts.length>0&&parts.length<=9,'parts count');
    check(parts.every(p=>ROLES.includes(p.role)) && new Set(parts.map(p=>p.role)).size===parts.length && parts.some(p=>p.role==='body'),'parts roles/body');
    check(Object.hasOwn(RAW_ACTIONS,action)&&Number.isInteger(dir)&&dir>=0&&dir<8&&Number.isSafeInteger(frame)&&frame>=0,'action/direction/frame');
    check(typeof appearanceHash==='string'&&/^[a-f0-9]{16,64}$/.test(appearanceHash),'appearance hash');
    check(parts.every(p=>p.need?.kind===(p.role.startsWith('head')?'head':p.role)), 'role/kind mismatch');
    const locks=new Set();
    try {
      const selected=await references(parts,locks);
      const assets=[];for(const part of selected) assets.push({...part,...await asset(part.ref,locks)});
      // Only a needed PAL can stale these pixels. An unrelated revision must not
      // poison a fully-current cache entry and cause repeated refreshes.
      const stalePart=p=>p.ref.palette&&p.palKey!==p.ref.palette.p&&cached(rawPath(p.ref.palette.p,'pal'));
      const paletteRevision=assets.reduce((rev,p)=>stalePart(p)?Math.min(rev,p.paletteRevision):rev,revision);
      const key=JSON.stringify(['composite',base.href,appearanceHash,parts,action,dir,frame,revision,assets.map(p=>p.palKey)]);
      let result=cached(key);
      if(result)hits++;
      else {
        const main=p=>!['hair','headTop','headMid','headBottom'].includes(p.role);
        const rows=assets.map(p=>{const a=p.act.actions[(RAW_ACTIONS[action]+dir)%p.act.actions.length];check(a?.frames.length,'ACTION_MISSING');return {...p,count:a.frames.length,interval:a.interval,index:Math.min(frame,a.frames.length-1),frame:a.frames[Math.min(frame,a.frames.length-1)]};});
        // RBL main elements update the shared anchor in render order; head layers
        // alone align to it (EntityRender:786-789,872-875). Weapons are NOT head-anchored.
        const behind=dir>1&&dir<6,robeFront=dir>=3&&dir<=5;
        const order=[...(behind?['shield']:[]),...(!robeFront?['robe']:[]),'body','hair','headMid','headTop','headBottom',...(robeFront?['robe']:[]),'weapon','weapon_trail',...(!behind?['shield']:[])];
        const depth={body:150,hair:300,headMid:350,headTop:450,headBottom:550,weapon:500,weapon_trail:500,shield:behind?-1:550,robe:robeFront?(action==='sit'?800:650):(action==='sit'?-100:1)};
        const height=role=>{const p=rows.find(p=>p.role===role),l=p?.frame.l.filter(l=>rawLayerFrame(p.spr,l[0],l[1])>=0).at(-1);return l?p.spr.frames[rawLayerFrame(p.spr,l[0],l[1])].height*l[6]+(role==='robe'?l[3]:0):0;};
        if(height('robe')&&height('body')&&height('robe')+(action==='sit'?0:25)>height('body')+64) depth.robe=robeFront?(action==='sit'?150:251):(action==='sit'?-450:-300);
        const commands=[],frames={};let anchor=null,skipped=0;
        for(const role of order) {
          const p=rows.find(p=>p.role===role);if(!p)continue;frames[role]={index:p.index,count:p.count,anchor:p.frame.a,interval:p.interval};
          for(const l of p.frame.l) {
            const [idx,type,x,y,mirror,scaleX,scaleY,rotation,color]=l,i=rawLayerFrame(p.spr,idx,type);
            // RBL EntityRender.js renderLayer: nothing to draw for this layer, siblings still draw.
            if(i<0){if(idx!==-1)skipped++;continue;}
            const f=p.spr.frames[i];if(!f.width||!f.height)continue;
            const fk=`rgba:${p.ref.entry.s}:${i}:${p.palKey}`;let sprite=cached(fk);
            if(!sprite){ledger.reserve(fk,f.width*f.height*4,true,()=>cache.delete(fk));try{sprite=convertRawFrame(p.spr,i,p.palette);conversions++;cache.set(fk,sprite);}catch(error){ledger.remove(fk);throw error;}}
            ledger.pin(fk,true);locks.add(fk);
            const own=!main(p)&&p.frame.a&&anchor?p.frame.a:null;
            commands.push({role,frame:p.index,sprite,x:x+(own?anchor[0]-own[0]:0),y:y+(own?anchor[1]-own[1]:0),mirror:Boolean(mirror),scaleX,scaleY,rotation,color});
          }
          if(main(p)&&p.frame.a)anchor=p.frame.a;
        }
        commands.sort((a,b)=>depth[a.role]-depth[b.role]);
        // Raster backend must reserve surfaces before allocating them.
        const raster=composite(commands,ledger);
        const sprites=[...new Set(commands.map(c=>c.sprite))],imageBytes=raster.bytes+sprites.reduce((n,s)=>n+s.rgba.byteLength,0);
        const bytes=imageBytes+key.length*2+256+commands.length*384+Object.keys(frames).length*128;
        skippedLayers+=skipped;
        try {result=put(key,bytes,{...raster,bytes,imageBytes,rasterBytes:raster.bytes,paletteRevision,skippedLayers:skipped,sprites,frames,commands:commands.map(({sprite,...c})=>({...c,imageIndex:sprites.indexOf(sprite),sprite:{width:sprite.width,height:sprite.height}}))});}
        catch(error){raster.close?.();throw error;}
      }
      ledger.pin(key,true);locks.add(key);
      const lease=`lease:${++sequence}`;ledger.reserve(lease,compositeOnly?result.rasterBytes:result.imageBytes,true);
      try {
        const {image,images=[]}=await cloneComposite(result,{compositeOnly});
        if(closed){image.close?.();for(const image of images)image.close?.();check(false,'loader disposed');}
        // Recheck after cloning: pending can be zero even though these pixels
        // predate the now-ready PAL. A synthetic pending flag requests one refresh.
        return {image,images,lease,frames:result.frames,commands:compositeOnly?[]:result.commands.map(c=>({...c,image:images[c.imageIndex]})),bounds:result.bounds,skippedLayers:result.skippedLayers,paletteRevision:result.paletteRevision,palettePending:pendingPalettes.size||Number(result.paletteRevision!==revision&&assets.some(stalePart))};
      }
      catch(error){ledger.remove(lease);throw error;}
    } finally {for(const key of locks)if(ledger.get(key))ledger.pin(key,false);}
  }
  function release(lease){check(typeof lease==='string'&&lease.startsWith('lease:'),'lease');ledger.remove(lease);}
  /** One reply for several frames of one action, carrying only what drawing a frame needs.
   * @param {{parts:object[],action?:string,dir?:number,appearanceHash:string,frames:number[]}} options */
  async function scenes({frames,...options}) {
    check(Array.isArray(frames)&&frames.length>0&&frames.length<=8,'frame batch');
    const items=[];let count=0,paletteRevision=Infinity,palettePending=0;
    try {
      for(const frame of frames){const s=await scene({...options,frame,compositeOnly:true});items.push({image:s.image,lease:s.lease,bounds:s.bounds});count=Math.max(...Object.values(s.frames).map(f=>f.count));paletteRevision=Math.min(paletteRevision,s.paletteRevision);palettePending=Math.max(palettePending,s.palettePending);}
      return {items,count,paletteRevision,palettePending:Math.max(palettePending,pendingPalettes.size)};
    } catch(error){for(const item of items){item.image.close?.();release(item.lease);}throw error;}
  }
  return {scene,scenes,async readyPalettes(){await Promise.all(pendingPalettes.values());return {revision,errors:[...paletteErrors]};},
    release,releaseMany(list){check(Array.isArray(list),'leases');for(const lease of list)release(lease);},
    snapshot:()=>({...ledger.snapshot(),hits,conversions,skippedLayers,paletteRevision:revision,palettePending:pendingPalettes.size,paletteErrors:[...paletteErrors],root}),
    dispose(){closed=true;ledger.clear();cache.clear();} };
}
