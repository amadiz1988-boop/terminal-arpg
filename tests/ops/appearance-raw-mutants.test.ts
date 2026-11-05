import { expect,it,vi } from 'vitest';
import assert from 'node:assert/strict';
import { registerHooks } from 'node:module';
import { constants,runInThisContext } from 'node:vm';
import { spawnSync } from 'node:child_process';
const fixture=new URL('./fixtures/appearance-raw-browser-case.mjs',import.meta.url).href;
const actorFixture=new URL('./fixtures/appearance-raw-actor-case.mjs',import.meta.url).href;
const workerTest=new URL('./appearance-raw-worker.test.ts',import.meta.url).href;
const moduleUrl=(name:string)=>new URL('../../ops/ro-stack/dashboard/appearance-raw-'+name+'.mjs',import.meta.url).href;
// DESIGN §6.5's 23 behavior mutants plus ownership, partial-alpha and warmup regressions.
// Product sources are never written.
// Pixel cases execute the same real Worker/all-frame independent oracle as CI.
const mutations=[
  ['01 draw sends RPC','loader','if(destroyed||!visible||!current?.current)return false;','loader.readyPalettes().catch(()=>{});if(destroyed||!visible||!current?.current)return false;','actorAssertions'],
  ['02 update allocates return object','loader','return Boolean(current?.current)&&!destroyed;','return {ready:Boolean(current?.current)&&!destroyed};','actorAssertions'],
  ['03 action change reloads appearance','loader','update(state){action=','update(state){if(current)loader.prepare({...current.look,appearanceHash:String(frame).padStart(16,"0")}).catch(()=>{});action=','actorAssertions'],
  ['04 head merge crosses weapon depth','program','commands.sort((a,b)=>a.depth-b.depth);','commands.sort((a,b)=>(HEAD.has(a.role)?300:a.depth)-(HEAD.has(b.role)?300:b.depth));','pixels'],
  ['05 omit robe height correction','program',"if(height('robe')&&height('body')&&height('robe')+(action==='sit'?0:25)>height('body')+64)","if(false)",'pixels'],
  ['06 matrix has wrong rotation sign','program','c:-sin*scaleY','c:sin*scaleY','pixels'],
  ['07 nonplain layer takes plain path','loader','if(R[r+7]===0)ctx.drawImage','if(true)ctx.drawImage','pixels'],
  ['08 cell identity omits color','program','group=`${p.sprHash}:${p.palKey}:${color.join(\',\')}`','group=`${p.sprHash}:${p.palKey}`','pixels'],
  ['09 remove type1 offset F3','binary','index + (type === 1 ? spr.indexedCount : 0)','index','r6F3Assertions'],
  ['10 missing layer rejects whole part','program','if(i<0){if(index!==-1)skippedLayers++;continue;}','if(i<0){throw Error("missing sprite frame");}','skipAssertions'],
  ['11 frame overflow does not clamp','loader','(requested<count?requested:count-1)','(requested<count?requested:0)','actorAssertions'],
  ['12 ordinary pages exceed one MiB','program','export const RAW_PAGE_EDGE = 512;','export const RAW_PAGE_EDGE = 1024;','programAssertions'],
  ['13 head pages mix directions','program','group=`head:${identity}:dir:${frame.dir}`','group=`head:${identity}`','programAssertions'],
  ['14 appearance preparation closes visible old page','loader','function prepare(look){const g=++generation;','function prepare(look){for(const image of current?.current?.pages??[])image.close();const g=++generation;','lifecycleAssertions'],
  ['15 unused page is never closed','runtime','total-=r.bytes;r.close?.();','total-=r.bytes;','lifecycleAssertions'],
  ['16 shared page refcount undercounts owners','loader','for(const page of resources)page.refs++;','for(const page of resources)if(!page.refs)page.refs++;','sharingAssertions'],
  ['17 collection evicts live page','loader','if(!page.refs&&time-page.unusedAt>=UNUSED_MS)','if(time-page.unusedAt>=UNUSED_MS)','lifecycleAssertions'],
  ['18 ledger accepts bytes beyond 96 MiB','runtime',"check(total+bytes<=budget&&rows.size<2048,'MEMORY_BUDGET');","check(rows.size<2048,'MEMORY_BUDGET');",'programAssertions'],
  ['19 slow PAL blocks base and unrelated work F1','runtime','paletteTask(ref);assets.push','paletteTask(ref);if(ref.palette)await pendingPalettes.get(rawPath(ref.palette.p,"pal"));assets.push','r6F1Assertions'],
  ['20 old pixels marked with new revision F4','runtime','result.paletteRevision=paletteRevision;','result.paletteRevision=revision;','r6F4Assertions'],
  ['21 late disposed bitmap leaks F2','loader','for(const page of value?.pages??[])page.image?.close?.();','void value;','lateAssertions'],
  ['22 duplicate preparation is not coalesced','loader','if(row){row.unusedAt=now();return row.promise;}','if(false){row.unusedAt=now();return row.promise;}','sharingAssertions'],
  ['23 loosen decoded binary caps F5','binary','bytes.length <= RAW_DECODED_LIMITS[type]','bytes.length <= RAW_DECODED_LIMITS[type]*2','r6F5Assertions'],
  ['24 in-flight shared page is not pinned','loader','for(const page of borrowed)page.refs++;','for(const page of borrowed)void page;','inFlightSharingAssertions'],
  ['25 partial alpha cell is packed into shared page','program','const isolated=cell.color?.[3]>0&&cell.color[3]<255;','const isolated=false;','pixels'],
  ['26 new pages are displayed without warmup','loader','for(const page of inserted)warmContext.drawImage(page.image,0,0,1,1);','for(const page of inserted)void page;','warmupAssertions'],
  ['27 reservation contention rejects instead of queueing','loader','if(builds.size&&free<bytes)return;','if(builds.size&&free<bytes){buildQueue.shift().reject(Error("MEMORY_BUDGET"));continue;}','concurrentReservationAssertions'],
  ['28 reservation admission is not FIFO','loader','const next=buildQueue.shift();','const next=buildQueue.pop();','concurrentReservationAssertions'],
  ['29 in-flight reservations discard optional heads','loader','if(free+reserved<48*1048576)','if(free<48*1048576)','concurrentHeadAssertions'],
  ['30 duplicate incoming shared bitmap leaks','loader','incoming.image.close();handled.add(incoming.image);continue;','handled.add(incoming.image);continue;','duplicateIncomingAssertions'],
  ['31 error finally leaks build reservation','loader','finally{if(tx)releaseBuild(tx);','finally{if(tx)void tx;','failedReservationAssertions'],
  ['32 borrow return resets idle expiry','loader','finally{for(const page of borrowed)page.refs--;}','finally{for(const page of borrowed){page.refs--;if(!page.refs)page.unusedAt=now();}}','borrowedExpiryAssertions'],
  ['33 variant removal leaves its unowned pages behind','loader','if(removeLook(row)){closeUnused(resources);removed++;}','if(removeLook(row)){removed++;}','idleChunkAssertions'],
  ['34 idle chunks stop before completing collection','loader','if(collect()<5)return;}scheduleCollect();','if(collect()<5)return;}','idleChunkAssertions'],
  ['35 collection chunk ignores the five variant bound','loader','limit=Math.min(5,Math.max(0,limit|0));','limit=1000;','idleChunkAssertions'],
  ['36 pressure admission omits expired collection','loader','collect();while(budgetBytes-ledger.snapshot().totalBytes<48*1048576&&collect()){}','void 0;','expiredCapacityAssertions'],
  ['43 queued refresh eviction deletes delivered look','loader','if(!row.delivered&&!row.refs){row.reject(error);looks.delete(row.key);}','{row.reject(error);looks.delete(row.key);}','refreshEvictionAssertions'],
  ['45 evicted terminal state is reused by a new build','loader','const task={row,loading:true,dropped:false,error:null,tx:null,palettePending:0,settled:null};','const task={row,loading:true,dropped:row.task?.dropped??false,error:row.task?.error??null,tx:null,palettePending:0,settled:null};','refreshRecoveryAssertions'],
  ['46 explicit prepare never restarts dropped refresh','loader','if(row?.delivered&&row.task.dropped&&!row.loading)start(row);','','refreshRecoveryAssertions'],
  ['42 ACK precedes reader cancellation cleanup','runtime','await cancellation;reader.releaseLock();','reader.releaseLock();','workerCancelAssertions'],
];
const r9Mutations=[
  ['37 remove build deadline',"if(method==='buildLook')row.deadline=setTimeout(()=>cancelBuild(id,row),BUILD_MS);",'','timeoutAckAssertions'],
  ['38 release reservation before ACK','row.cancelling=true;','row.cancelling=true;pending.delete(id);row.reject(buildError("APPEARANCE_BUILD_TIMEOUT"));','timeoutAckAssertions'],
  ['39 omit worker termination','owner.terminate();','void owner;','timeoutTerminateAssertions'],
  ['40 disable admission bound','if(admissions.size>=RPC_LIMIT)','if(false)','queueBoundAssertions'],
  ['41 drop newest queued','[...admissions].find(candidate=>!candidate.tx)','[...admissions].reverse().find(candidate=>!candidate.tx)','queueBoundAssertions'],
];
for(const [name,from,to,probe] of [['baseline','','','timeoutAckAssertions'],...r9Mutations])it(`raw R9 registerHooks ${name}`,async()=>{
  vi.useFakeTimers();let applied=0;
  const nativeGlobal=runInThisContext('globalThis'),saved={setTimeout:nativeGlobal.setTimeout,clearTimeout:nativeGlobal.clearTimeout};
  nativeGlobal.setTimeout=globalThis.setTimeout;nativeGlobal.clearTimeout=globalThis.clearTimeout;
  const tag=encodeURIComponent(name),actor=actorFixture+'?r9='+tag,target=moduleUrl('loader')+'?r9='+tag;
  const hook=registerHooks({load(url,context,next){
    const result=next(url,context);
    const source=typeof result.source==='string'?result.source:new TextDecoder().decode(result.source);
    if(url===actor)result.source=source.replace("appearance-raw-loader.mjs'",`appearance-raw-loader.mjs?r9=${tag}'`);
    if(url===target&&from){assert.equal(source.split(from).length,2,'ANCHOR_DRIFT R9');result.source=source.replace(from,to);applied++;}
    return result;
  }});
  try{
    // Native import lets Node's registerHooks exercise product modules, not Vite copies.
    const nativeImport=runInThisContext('url=>import(url)',{importModuleDynamically:constants.USE_MAIN_CONTEXT_DEFAULT_LOADER});
    const fixture=await nativeImport(actor);assert.equal(applied,from?1:0,'mutation must apply exactly once');
    let failure;
    try{await fixture[probe]((ms:number)=>vi.advanceTimersByTimeAsync(ms));}catch(error){failure=error;}
    if(!from)assert.equal(failure,undefined);
    else{assert.ok(failure instanceof assert.AssertionError,String(failure));assert.doesNotMatch(failure.message,/ANCHOR_DRIFT|SyntaxError|TypeError|ReferenceError/);process.stdout.write('KILLED AssertionError '+name+'\n');}
  }finally{hook.deregister();Object.assign(nativeGlobal,saved);vi.useRealTimers();}
},65000);

for(const mutate of [false,true])it(`raw R10 registerHooks ${mutate?'44 unconditional AbortSignal.any':'compatibility baseline'}`,async()=>{
  vi.useFakeTimers();let applied=0;
  const nativeGlobal=runInThisContext('globalThis'),saved={setTimeout:nativeGlobal.setTimeout,clearTimeout:nativeGlobal.clearTimeout};
  nativeGlobal.setTimeout=globalThis.setTimeout;nativeGlobal.clearTimeout=globalThis.clearTimeout;
  const tag=String(mutate),browser=fixture+'?r10='+tag,target=moduleUrl('runtime')+'?r10='+tag,loader=moduleUrl('loader')+'?r10='+tag;
  const hook=registerHooks({load(url,context,next){
    const result=next(url,context);if(result.source==null)return result;let source=typeof result.source==='string'?result.source:new TextDecoder().decode(result.source);
    if(url===browser||url===loader)for(const name of ['runtime','loader'])source=source.replaceAll(`appearance-raw-${name}.mjs'`,`appearance-raw-${name}.mjs?r10=${tag}'`);
    if(url===target&&mutate){const from='signal=controller.signal,abort=';assert.equal(source.split(from).length,2,'ANCHOR_DRIFT R10');source=source.replace(from,'signal=options.signal?AbortSignal.any([options.signal,controller.signal]):controller.signal,abort=');applied++;}
    result.source=source;return result;
  }});
  try{
    const nativeImport=runInThisContext('url=>import(url)',{importModuleDynamically:constants.USE_MAIN_CONTEXT_DEFAULT_LOADER}),browserFixture=await nativeImport(browser);
    assert.equal(applied,mutate?1:0,'mutation must apply exactly once');let failure;
    try{await browserFixture.signalCompatibilityAssertions((ms:number)=>vi.advanceTimersByTimeAsync(ms));}catch(error){failure=error;}
    if(!mutate)assert.equal(failure,undefined);
    else{assert.ok(failure instanceof assert.AssertionError,String(failure));assert.doesNotMatch(failure.message,/ANCHOR_DRIFT|SyntaxError|TypeError|ReferenceError/);process.stdout.write('KILLED AssertionError 44 unconditional AbortSignal.any\n');}
  }finally{hook.deregister();Object.assign(nativeGlobal,saved);vi.useRealTimers();}
},65000);

const baseline=['browserAssertions','skipAssertions','programAssertions','r6F1Assertions','r6F3Assertions','r6F4Assertions','r6F5Assertions','actorAssertions','lifecycleAssertions','sharingAssertions','inFlightSharingAssertions','lateAssertions','pressureAssertions','initAssertions','warmupAssertions','refreshRecoveryAssertions'];
for(const [name,module,from,to,probe] of [['baseline','','','',''],...mutations])it(`raw R7 registerHooks ${name}`,()=>{
  const script=`import assert from 'node:assert/strict';import {registerHooks,stripTypeScriptTypes} from 'node:module';import {readFileSync} from 'node:fs';
  const target=${JSON.stringify(module?moduleUrl(module):'')},from=${JSON.stringify(from)},to=${JSON.stringify(to)},testUrl=${JSON.stringify(workerTest)};
  globalThis.__r7Sources=new Map();
  registerHooks({load(url,context,next){
    if(url===testUrl){let source=readFileSync(new URL(url),'utf8');
      source=source.replace("import { expect,it } from 'vitest';",'const expect=(actual,message)=>({toBe:expected=>assert.equal(actual,expected,message),toBeGreaterThan:expected=>assert.ok(actual>expected),toBeLessThanOrEqual:expected=>assert.ok(actual<=expected)});const it=(_name,run)=>{(globalThis.__r7Tests??=[]).push(run());};');
      const route="readFileSync(new URL('../../ops/ro-stack/dashboard'+path,import.meta.url))";assert.equal(source.split(route).length,3,'ANCHOR_DRIFT routes');
      source=source.replaceAll(route,"globalThis.__r7Sources.get(path.slice(1))??"+route);
      return {format:'module',shortCircuit:true,source:stripTypeScriptTypes(source)};
    }
    const result=next(url,context);if(url===target){let source=String(result.source);assert.equal(source.split(from).length,2,'ANCHOR_DRIFT');source=source.replace(from,to);result.source=source;globalThis.__r7Sources.set(new URL(url).pathname.split('/').pop(),source);console.log('MUTATION_APPLIED');}return result;
  }});
  try{
    if(target)await import(target);
    if(${JSON.stringify(probe)}==='pixels'){await import(testUrl);await Promise.all(globalThis.__r7Tests);}
    else{const browser=await import(${JSON.stringify(fixture)}),actor=await import(${JSON.stringify(actorFixture)});for(const name of ${JSON.stringify(probe?[probe]:baseline)})await (browser[name]??actor[name])();}
    console.log('RAW_ASSERTIONS_PASS');
  }catch(error){if(error instanceof assert.AssertionError){console.error('VERIFIED_ASSERTION_FAILURE '+error.message);process.exitCode=1;}else{console.error(error);process.exitCode=2;}}
  `;
  const result=spawnSync(process.execPath,['--max-old-space-size=2048','--unhandled-rejections=strict','--input-type=module','-e',script],{encoding:'utf8',timeout:60000,windowsHide:true,maxBuffer:4194304});
  expect(result.error).toBeUndefined();expect(result.signal).toBeNull();
  expect(result.stderr).not.toMatch(/SyntaxError|ReferenceError|TypeError|ERR_MODULE_NOT_FOUND|ANCHOR_DRIFT/);
  if(name==='baseline'){expect(result.status,result.stderr).toBe(0);expect(result.stdout).toContain('RAW_ASSERTIONS_PASS');}
  else{expect(result.stdout).toContain('MUTATION_APPLIED');expect(result.status,result.stderr).toBe(1);expect(result.stderr).toContain('VERIFIED_ASSERTION_FAILURE');expect(result.stdout).not.toContain('RAW_ASSERTIONS_PASS');process.stdout.write('KILLED AssertionError '+name+'\n');}
},65000);
