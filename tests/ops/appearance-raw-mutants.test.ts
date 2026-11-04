import { expect, it } from 'vitest';
import { spawnSync } from 'node:child_process';
const fixture=new URL('./fixtures/appearance-raw-browser-case.mjs',import.meta.url).href;
const runtime=new URL('../../ops/ro-stack/dashboard/appearance-raw-runtime.mjs',import.meta.url).href;
const binary=new URL('../../ops/ro-stack/dashboard/appearance-raw-binary.mjs',import.meta.url).href;
const loaderModule=new URL('../../ops/ro-stack/dashboard/appearance-raw-loader.mjs',import.meta.url).href;
const actorFixture=new URL('./fixtures/appearance-raw-actor-case.mjs',import.meta.url).href;
const mutations=[
  ['delete palette scheduling call',runtime,'locks.add(key);paletteTask(ref);','locks.add(key);'],
  ['delete composite cache read',runtime,'let result=cached(key);','ledger.remove(key);let result;'],
  ['omit SKILL action',binary,', SKILL:96',''],
  ['omit ATTACK3 action',binary,', ATTACK3:88',''],
  ['delete used-frame conversion call',runtime,'sprite=convertRawFrame(p.spr,i,p.palette);','sprite={width:f.width,height:f.height,rgba:new Uint8ClampedArray(f.width*f.height*4)};'],
  ['delete ACT decode call',runtime,'inspectRawAct(a.bytes,spr)','{actions:[]}'],
  ['remove head anchor adjustment',runtime,'x:x+(own?anchor[0]-own[0]:0)','x:x'],
  ['restore the 104 action ceiling',binary,'count*RAW_ACT_ACTION_BYTES<=bytes.length-c.pos-10','count<=104'],
  ['delete the declared action length bound',binary,'check(count>0&&count*RAW_ACT_ACTION_BYTES<=bytes.length-c.pos-10,','check(count>0,'],
  ['draw a missing frame instead of skipping',binary,'return i<limit?i:-1;','return i;'],
  ['reject the whole pair on a missing frame',binary,'if(index!==-1&&rawLayerFrame(spr,index,type)<0)skipped++;',"if(index!==-1&&rawLayerFrame(spr,index,type)<0)check(false,'ACT sprite index');"],
  ['stop counting parser-skipped layers',binary,'if(index!==-1&&rawLayerFrame(spr,index,type)<0)skipped++;',''],
  ['stop counting scene-skipped layers',runtime,'if(idx!==-1)skipped++;',''],
  ['drop every sibling layer after a skip',runtime,'if(idx!==-1)skipped++;continue;','if(idx!==-1)skipped++;break;'],
  ['composite-only lease bills the sprites too',runtime,'compositeOnly?result.rasterBytes:result.imageBytes','result.imageBytes'],
  ['actor misses every cached frame',loaderModule,'const scene=set.count?set.frames.get(Math.min(frame,set.count-1)):null;','const scene=null;'],
  ['actor round-trips on every frame',loaderModule,'if(set){sets.delete(key);sets.set(key,set);}','if(set){sets.delete(key);closeSet(set);set=open(action,dir,frame);sets.set(key,set);}'],
  ['actor rewrites its LRU on every frame',loaderModule,'let set=active;if(!set||set.action!==action||set.dir!==dir){','let set=null;if(!set||set.action!==action||set.dir!==dir){'],
  ['actor stops after the requested frame',loaderModule,'for(let n=0;n<rest.length&&!set.dead&&!destroyed;n+=PREFETCH_BATCH)','for(let n=0;n<0;n+=PREFETCH_BATCH)'],
  ['actor prefetches the whole action in one batch',loaderModule,'const PREFETCH_BATCH=3;','const PREFETCH_BATCH=1e9;'],
  ['actor prefetch skips the queue',loaderModule,'await fetchFrames(set,rest.slice(n,n+PREFETCH_BATCH),true);','await fetchFrames(set,rest.slice(n,n+PREFETCH_BATCH),false);'],
  ['actor queues the requested frame behind prefetch',loaderModule,'await fetchFrames(set,[start],false);','await fetchFrames(set,[start],true);'],
  ['actor stores every batch bitmap under one frame',loaderModule,'const index=Math.min(frames[n],set.count-1),old','const index=Math.min(frames[0],set.count-1),old'],
  ['actor does not clamp a frame past the end',loaderModule,'const index=Math.min(frames[n],set.count-1),old','const index=frames[n],old'],
  ['ledger evicts only at the hard budget',runtime,'if (total + bytes <= evictAt && rows.size < 2048) break;','if (total + bytes <= budget && rows.size < 2048) break;'],
  ['ledger evicts one byte early',runtime,'if (total + bytes <= evictAt && rows.size < 2048) break;','if (total + bytes < evictAt && rows.size < 2048) break;'],
  ['ledger refuses pinned work past the eviction line',runtime,"check(total + bytes <= budget && rows.size < 2048, 'MEMORY_BUDGET');","check(total + bytes <= evictAt && rows.size < 2048, 'MEMORY_BUDGET');"],
  ['ledger uses a 90% eviction line',runtime,'Math.floor(budget * .95)','Math.floor(budget * .9)'],
  ['batch reply carries layer data',runtime,'items.push({image:s.image,lease:s.lease,bounds:s.bounds});','items.push(s);'],
  ['batch reports its own length as the action length',runtime,'count=Math.max(...Object.values(s.frames).map(f=>f.count));','count=frames.length;'],
  ['failed batch leaks earlier frames',runtime,'for(const item of items){item.image.close?.();release(item.lease);}',''],
  ['batch accepts any length',runtime,"check(Array.isArray(frames)&&frames.length>0&&frames.length<=8,'frame batch');",''],
  ['actor blanks on a miss',loaderModule,'else misses++;','else{misses++;current=null;}'],
  ['actor closes the frame still on screen',loaderModule,'if(scene===current){scene.orphan=true;return false;}',''],
  ['actor releases an evicted action frame by frame',loaderModule,'if(scenes.length)free(scenes);','for(const scene of scenes)free([scene]);'],
  ['actor closes bitmaps inside the frame',loaderModule,'else queueMicrotask(run);','else run();'],
  ['actor leaks the replaced on-screen frame',loaderModule,'if(old?.orphan)free([old]);',''],
  ['actor ignores the LRU cap',loaderModule,'if(sets.size<=maxActions)break;','break;'],
  ['actor retries a failed action every frame',loaderModule,'let set=active;if(!set||set.action!==action||set.dir!==dir){const key=`${action}:${dir}`;set=sets.get(key);','let set=null;{const key=`${action}:${dir}`;set=sets.get(key);if(set?.error){sets.delete(key);set=null;}'],
  ['actor ignores palette readiness',loaderModule,'if(batch.palettePending)watchPalette(batch.paletteRevision);',''],
  ['actor leaks a frame landing after destroy',loaderModule,'if(set.dead||destroyed){loader.releaseAll(batch.items).catch(()=>{});return;}','if(set.dead||destroyed)return;'],
];
for(const [name,url,from,to] of [['baseline','','',''],...mutations])it(`raw registerHooks ${name}`,()=>{
  const script=`import assert from 'node:assert/strict';import {registerHooks} from 'node:module';
  const target=${JSON.stringify(url)},from=${JSON.stringify(from)},to=${JSON.stringify(to)};
  if(target)registerHooks({load(url,context,next){const r=next(url,context);if(url===target){const s=String(r.source);assert.equal(s.split(from).length,2,'ANCHOR_DRIFT');r.source=s.replace(from,to);console.log('MUTATION_APPLIED');}return r;}});
  const {browserAssertions,skipAssertions}=await import(${JSON.stringify(fixture)});const {actorAssertions}=await import(${JSON.stringify(actorFixture)});await browserAssertions();await skipAssertions();await actorAssertions();console.log('RAW_ASSERTIONS_PASS');`;
  const result=spawnSync(process.execPath,['--max-old-space-size=512','--input-type=module','-e',script],{encoding:'utf8',timeout:30000,windowsHide:true,maxBuffer:1048576});
  expect(result.error).toBeUndefined();expect(result.signal).toBeNull();expect(result.stderr).not.toMatch(/SyntaxError|ReferenceError|TypeError|ERR_MODULE_NOT_FOUND|ANCHOR_DRIFT/);
  if(name==='baseline'){expect(result.status,result.stderr).toBe(0);expect(result.stdout).toContain('RAW_ASSERTIONS_PASS');}
  else {expect(result.stdout).toContain('MUTATION_APPLIED');expect(result.status,result.stderr).toBe(1);expect(result.stdout).not.toContain('RAW_ASSERTIONS_PASS');process.stdout.write('KILLED '+name+'\n');}
},30000);
