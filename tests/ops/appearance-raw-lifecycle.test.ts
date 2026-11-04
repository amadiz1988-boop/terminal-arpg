import { expect, it } from 'vitest';
import { spawnSync } from 'node:child_process';

const loaderUrl = new URL('../../ops/ro-stack/dashboard/appearance-raw-loader.mjs', import.meta.url).href;

function runLoader(from = '', to = '') {
  return spawnSync(process.execPath, ['--max-old-space-size=512', '--unhandled-rejections=strict', '--input-type=module', '-e', `
    import assert from 'node:assert/strict';
    import {registerHooks} from 'node:module';
    const target=${JSON.stringify(loaderUrl)},from=${JSON.stringify(from)},to=${JSON.stringify(to)};
    if(from)registerHooks({load(url,context,next){const r=next(url,context);if(url===target){const s=String(r.source);assert.equal(s.split(from).length,2,'ANCHOR_DRIFT');r.source=s.replace(from,to);console.log('MUTATION_APPLIED');}return r;}});
    const {createRawAppearanceLoader}=await import(target);
    for(const mode of ['dispose','init-error','worker-error','message-error','post-throw']) {
      const worker={postMessage({id,method}){if(method==='init'){if(mode==='post-throw')throw Error('init post failed');}else queueMicrotask(()=>this.onmessage({data:{id,value:{}}}));},terminate(){this.terminated=(this.terminated??0)+1;}};
      const loader=createRawAppearanceLoader({rootUrl:'https://fixture.invalid/root.json',workerFactory:()=>worker});
      const message=mode==='dispose'?'Appearance raw loader disposed':mode==='init-error'?'init rejected':mode==='worker-error'?'worker failed':mode==='message-error'?'Appearance raw worker message failed':'init post failed';
      if(mode==='dispose'){loader.dispose();loader.dispose();}
      if(mode==='init-error')worker.onmessage({data:{id:1,error:message}});
      if(mode==='worker-error')worker.onerror({message});
      if(mode==='message-error')worker.onmessageerror();
      // Cross Node's rejection checkpoint without a rejection listener or timer/retry.
      await new Promise(resolve=>setImmediate(resolve));
      for(const api of [()=>loader.scene({}),()=>loader.snapshot(),()=>loader.readyPalettes()])
        await assert.rejects(api,{message});
      loader.dispose();assert.equal(worker.terminated,1);
      console.log('LOADER_CASE_PASS '+mode);
    }
    // At most one prefetch batch is in the worker's queue; a requested frame never waits for the prefetch queue.
    {
      const posted=[];const worker={postMessage(message){posted.push(message);if(message.method!=='scenes')queueMicrotask(()=>this.onmessage({data:{id:message.id,value:true}}));},terminate(){}};
      const loader=createRawAppearanceLoader({rootUrl:'https://fixture.invalid/root.json',workerFactory:()=>worker});
      const flush=async()=>{for(let i=0;i<32;i++)await Promise.resolve();};
      const batches=()=>posted.filter(m=>m.method==='scenes').map(m=>m.args.tag);
      const reply=(tag,value)=>{const m=posted.find(m=>m.args?.tag===tag);worker.onmessage({data:{id:m.id,...value}});};
      const item=name=>({image:{closed:0,close(){this.closed++;},name},lease:'lease:'+name,bounds:{}});
      const a=loader.scenes({tag:'a'},{prefetch:true}),b=loader.scenes({tag:'b'},{prefetch:true}),c=loader.scenes({tag:'c'},{prefetch:true});await flush();
      assert.deepEqual(batches(),['a'],'second prefetch waits for the first reply');
      const now=loader.scenes({tag:'now'});await flush();assert.deepEqual(batches(),['a','now'],'a requested frame goes straight to the worker');
      reply('now',{value:{items:[item('now')],count:1}});await now;
      reply('a',{error:'prefetch fixture'});await assert.rejects(a,{message:'prefetch fixture'});await flush();
      assert.deepEqual(batches(),['a','now','b'],'a failed prefetch does not stall the queue');
      reply('b',{value:{items:[item('b')],count:1}});const got=await b;await flush();assert.deepEqual(batches(),['a','now','b','c']);
      reply('c',{value:{items:[],count:1}});await c;
      const owned=got.items[0];await loader.releaseAll([owned]);assert.equal(owned.image.closed,1,'batch items are leases the loader closes on release');
      const held=item('held'),pending=loader.scenes({tag:'held'});await flush();reply('held',{value:{items:[held],count:1}});await pending;
      loader.dispose();assert.equal(held.image.closed,1,'dispose closes batch items still leased');
    }
    console.log('LIFECYCLE_LOADER_PASS');
  `], { encoding: 'utf8', timeout: 30000, windowsHide: true, maxBuffer: 1048576 });
}

it('immediate dispose without an API await observes init rejection but later APIs still reject', () => {
  const result = runLoader();
  expect(result.error).toBeUndefined();
  expect(result.signal).toBeNull();
  expect(result.status, result.stderr).toBe(0);
  expect(result.stdout).toContain('LIFECYCLE_LOADER_PASS');
}, 30000);

const workerUrl = new URL('../../ops/ro-stack/dashboard/appearance-raw-worker.mjs', import.meta.url).href;
const runtimeUrl = new URL('../../ops/ro-stack/dashboard/appearance-raw-runtime.mjs', import.meta.url).href;

// Real worker handler, isolated from rendering/parsing: injected runtime and closeable
// bitmap doubles expose ownership. This is not browser structured-clone coverage.
function runWorker(from = '', to = '') {
  return spawnSync(process.execPath, ['--max-old-space-size=512', '--unhandled-rejections=strict', '--input-type=module', '-e', `
    import assert from 'node:assert/strict';
    import {registerHooks} from 'node:module';
    const target=${JSON.stringify(workerUrl)},dependency=${JSON.stringify(runtimeUrl)},from=${JSON.stringify(from)},to=${JSON.stringify(to)};
    registerHooks({load(url,context,next){
      if(url===dependency)return {format:'module',shortCircuit:true,source:'export const createRawRuntime=()=>globalThis.testRuntime;'};
      const r=next(url,context);if(url===target&&from){const s=String(r.source);assert.equal(s.split(from).length,2,'ANCHOR_DRIFT');r.source=s.replace(from,to);console.log('MUTATION_APPLIED');}return r;
    }});
    const leases=new Set(),events=[],requests=new Map();let sequence=0,transferFails=true,last;
    function bitmap(name){return {closed:false,close(){assert.equal(this.closed,false,'double close');this.closed=true;events.push('close:'+name);}};}
    globalThis.testRuntime={
      scene(){const lease='lease:'+sequence;leases.add(lease);last={lease,image:bitmap('composite'),images:[bitmap('layer0'),bitmap('layer1')]};return last;},
      release(lease){assert.equal(leases.delete(lease),true,'release original lease');events.push('release:'+lease);},
      scenes(){const items=['a','b'].map(name=>{const lease='lease:'+name;leases.add(lease);return {lease,image:bitmap(name),bounds:{}};});return {items,count:2};},
      snapshot(){return {leases:leases.size};},dispose(){leases.clear();}
    };
    globalThis.self={postMessage(data,transfer=[]){
      if(data.value?.image){assert.deepEqual(transfer,[data.value.image,...data.value.images]);if(transferFails)throw new DOMException('injected transfer failure','DataCloneError');}
      if(data.value?.items){assert.deepEqual(transfer,data.value.items.map(item=>item.image),'a batch transfers every bitmap in one message');if(transferFails)throw new DOMException('injected transfer failure','DataCloneError');}
      if(data.error)events.push('report:'+data.error);
      const resolve=requests.get(data.id);assert.ok(resolve,'RPC response id');requests.delete(data.id);resolve(data);
    }};
    await import(target);
    function rpc(method,args){const id=++sequence;return new Promise(resolve=>{requests.set(id,resolve);self.onmessage({data:{id,method,args}});});}
    assert.deepEqual(await rpc('init',{}),{id:1,value:true});
    for(let i=0;i<3;i++){
      events.length=0;
      const response=await rpc('scene',{});
      assert.equal(response.error,'injected transfer failure');
      assert.deepEqual(events,['close:composite','close:layer0','close:layer1','release:'+last.lease,'report:injected transfer failure'],'cleanup before reporting');
      assert.equal(last.image.closed,true);assert.ok(last.images.every(image=>image.closed));
      assert.deepEqual((await rpc('snapshot')).value,{leases:0});
    }
    events.length=0;
    const failedBatch=await rpc('scenes',{});
    assert.equal(failedBatch.error,'injected transfer failure');
    assert.deepEqual(events,['close:a','release:lease:a','close:b','release:lease:b','report:injected transfer failure'],'cleanup before reporting');
    assert.deepEqual((await rpc('snapshot')).value,{leases:0});
    transferFails=false;events.length=0;
    const delivered=(await rpc('scenes',{})).value;
    assert.deepEqual(events,[]);assert.equal(leases.size,2,'successful batch retains its leases for the caller');
    for(const item of delivered.items)await rpc('release',item.lease);
    events.length=0;
    const scene=(await rpc('scene',{})).value;
    assert.equal(scene.image.closed,false);assert.ok(scene.images.every(image=>!image.closed));
    assert.equal(leases.has(scene.lease),true,'successful transfer retains lease for caller');
    assert.deepEqual(events,[]);
    await rpc('release',scene.lease);
    assert.deepEqual((await rpc('snapshot')).value,{leases:0});
    await rpc('dispose');assert.equal(requests.size,0);
    console.log('LIFECYCLE_WORKER_PASS');
  `], { encoding: 'utf8', timeout: 30000, windowsHide: true, maxBuffer: 1048576 });
}

it('worker RPC transfer failure closes all outgoing bitmaps and releases the scene lease before reporting', () => {
  const result = runWorker();
  expect(result.error).toBeUndefined();
  expect(result.signal).toBeNull();
  expect(result.status, result.stderr).toBe(0);
  expect(result.stdout).toContain('LIFECYCLE_WORKER_PASS');
}, 30000);

const mutations = [
  { name: 'delete init rejection observer', run: runLoader, from: 'ready.catch(()=>{});', to: '', failure: 'Appearance raw loader disposed' },
  { name: 'recover ready instead of retaining rejection', run: runLoader, from: "const ready=call('init',{rootUrl,budgetBytes});", to: "const ready=call('init',{rootUrl,budgetBytes}).catch(()=>{});", failure: 'Missing expected rejection' },
  { name: 'delete failed-transfer composite close', run: runWorker, from: 'value.image.close();', to: '', failure: 'cleanup before reporting' },
  { name: 'delete failed-transfer layer closes', run: runWorker, from: 'for(const image of value.images)image.close();', to: '', failure: 'cleanup before reporting' },
  { name: 'delete failed-transfer lease release', run: runWorker, from: 'runtime.release(value.lease);', to: '', failure: 'cleanup before reporting' },
  { name: 'failed batch transfer leaks its bitmaps and leases', run: runWorker, from: 'for(const item of value?.items??[]){item.image.close();runtime.release(item.lease);}', to: '', failure: 'cleanup before reporting' },
  { name: 'batch reply transfers nothing', run: runWorker, from: 'value?.items?value.items.map(item=>item.image):', to: '', failure: 'a batch transfers every bitmap' },
  { name: 'worker refuses the batch method', run: runWorker, from: "'scene','scenes',", to: "'scene',", failure: 'RPC method' },
  { name: 'prefetch batches are not queued', run: runLoader, from: 'return prefetch?queued(send):send();', to: 'return send();', failure: 'second prefetch waits' },
  { name: 'requested frames join the prefetch queue', run: runLoader, from: 'return prefetch?queued(send):send();', to: 'return queued(send);', failure: 'a requested frame goes straight' },
  { name: 'a failed prefetch stalls the queue', run: runLoader, from: 'background=run.catch(()=>{});', to: 'background=run;', failure: 'a failed prefetch does not stall' },
  { name: 'batch items are not tracked as leases', run: runLoader, from: 'for(const scene of batch.items)leases.add(scene);', to: '', failure: 'batch items are leases' },
];
for (const { name, run, from, to, failure } of mutations) it(`lifecycle registerHooks ${name}`, () => {
  const result = run(from, to);
  expect(result.error).toBeUndefined();
  expect(result.signal).toBeNull();
  expect(result.stderr).not.toMatch(/SyntaxError|ReferenceError|TypeError|ERR_MODULE_NOT_FOUND|ANCHOR_DRIFT/);
  expect(result.stdout).toContain('MUTATION_APPLIED');
  expect(result.status, result.stderr).toBe(1);
  expect(result.stderr).toContain(failure);
  expect(result.stdout).not.toMatch(/LIFECYCLE_(?:LOADER|WORKER)_PASS/);
  process.stdout.write('KILLED lifecycle ' + name + '\n');
}, 30000);

const r6cFixture=new URL('./fixtures/appearance-raw-r6c-case.mjs',import.meta.url).href;
function runR6c(from='',to='') {
  return spawnSync(process.execPath,['--max-old-space-size=512','--unhandled-rejections=strict','--input-type=module','-e',`
    import assert from 'node:assert/strict';import {registerHooks} from 'node:module';
    const target=${JSON.stringify(loaderUrl)},from=${JSON.stringify(from)},to=${JSON.stringify(to)};
    if(from)registerHooks({load(url,ctx,next){const r=next(url,ctx);if(url===target){const source=String(r.source);assert.equal(source.split(from).length,2,'ANCHOR_DRIFT');r.source=source.replace(from,to);console.log('MUTATION_APPLIED');}return r;}});
    const {r6cTaskAssertions}=await import(${JSON.stringify(r6cFixture)});await r6cTaskAssertions();console.log('R6C_ASSERTIONS_PASS');
  `],{encoding:'utf8',timeout:30000,windowsHide:true,maxBuffer:1048576});
}
it('R6c action preparation and eviction cross a real bounded cancellable task boundary',()=>{
  const r=runR6c();expect(r.error).toBeUndefined();expect(r.signal).toBeNull();expect(r.status,r.stderr).toBe(0);expect(r.stdout).toContain('R6C_ASSERTIONS_PASS');
},30000);

for(const [name,from,to] of [
  ['move preparation back into switch frame','set.start=defer(()=>fill(set,frame));','set.start={promise:fill(set,frame),cancel(){}};'],
  ['move eviction enumeration back into switch frame','retired.add(set);defer(()=>drainSet(set));','retired.add(set);drainSet(set);'],
  ['run all prefetch batches in one task','await defer(async()=>{if(!set.dead&&!destroyed)await fetchFrames(set,rest.slice(n,n+PREFETCH_BATCH),true);}).promise;','await fetchFrames(set,rest.slice(n,n+PREFETCH_BATCH),true);'],
  ['reclaim a replaced bitmap in switch-frame microtasks','defer(run);','run();'],
  ['keep evicted preparation queued','set.start?.cancel();',''],
  ['leak fallback task ports','channel?.port1.close();channel?.port2.close();',''],
  ['do not cancel pending tasks on destroy','for(const job of jobs)job.cancel();',''],
])it('R6c registerHooks '+name,()=>{
  const r=runR6c(from,to);expect(r.error).toBeUndefined();expect(r.signal).toBeNull();expect(r.stdout).toContain('MUTATION_APPLIED');expect(r.stderr).not.toMatch(/SyntaxError|ReferenceError|TypeError|ERR_MODULE_NOT_FOUND|ANCHOR_DRIFT/);expect(r.status,r.stderr).toBe(1);expect(r.stderr).toContain('AssertionError');process.stdout.write('KILLED R6c '+name+' | '+r.stderr.split('\n').find(line=>line.startsWith('AssertionError'))+'\n');
},30000);

const r6Fixture=new URL('./fixtures/appearance-raw-browser-case.mjs',import.meta.url).href;
function runR6(name:string,url='',from='',to='') {
  return spawnSync(process.execPath,['--max-old-space-size=512','--unhandled-rejections=strict','--input-type=module','-e',`
    import assert from 'node:assert/strict';import {registerHooks} from 'node:module';
    const target=${JSON.stringify(url)},from=${JSON.stringify(from)},to=${JSON.stringify(to)};
    if(target)registerHooks({load(url,ctx,next){const r=next(url,ctx);if(url===target){const source=String(r.source);assert.equal(source.split(from).length,2,'ANCHOR_DRIFT');r.source=source.replace(from,to);console.log('MUTATION_APPLIED');}return r;}});
    const fixture=await import(${JSON.stringify(r6Fixture)});await fixture[${JSON.stringify(name)}]();console.log('R6_ASSERTIONS_PASS');
  `],{encoding:'utf8',timeout:30000,windowsHide:true,maxBuffer:1048576});
}
function r6Pass(name:string){const r=runR6(name);expect(r.error).toBeUndefined();expect(r.signal).toBeNull();expect(r.status,r.stderr).toBe(0);expect(r.stdout).toContain('R6_ASSERTIONS_PASS');}
it('R6 F1 PAL readiness does not lock unrelated worker RPCs',()=>r6Pass('r6F1Assertions'),30000);
it('R6 F2 releases retain ownership until acknowledged and have reserved bounded admission',()=>r6Pass('r6F2Assertions'),30000);
it('R6 F3 pure RGBA and mixed SPR layers follow actual upstream frame selection',()=>r6Pass('r6F3Assertions'),30000);
it('R6 F4 scene and batch metadata retain pixel generations across await races',()=>r6Pass('r6F4Assertions'),30000);
it('R6 F5 raw HTTP and pipeline share SPR ACT 8MiB and PAL 1024 decoded caps',()=>r6Pass('r6F5Assertions'),30000);
const staticUrl=new URL('../../ops/ro-stack/dashboard/appearance-static.mjs',import.meta.url).href;
const buildUrl=new URL('../../scripts/lib/ro-appearance-raw-build.mjs',import.meta.url).href;
const consumerUrl=new URL('../../scripts/lib/ro-appearance-raw-consumer.mjs',import.meta.url).href;
it('R6 F5 registerHooks restore raw HTTP 4MiB cap',()=>r6Killed('r6F5Assertions',staticUrl,'raw ? RAW_DECODED_LIMITS[raw[2]] : ','raw ? 4 * 1048576 : '),30000);
it('R6 F5 registerHooks widen PAL cap to 8MiB',()=>r6Killed('r6F5Assertions',staticUrl,'raw ? RAW_DECODED_LIMITS[raw[2]] : ','raw ? 8 * 1048576 : '),30000);
it('R6 F5 registerHooks delete producer decoded bound',()=>r6Killed('r6F5Assertions',buildUrl,'rawCheck(bytes.length <= RAW_DECODED_LIMITS[type], `decoded budget ${type}`);',''),30000);
it('R6 F5 registerHooks restore reader 64MiB raw cap',()=>r6Killed('r6F5Assertions',consumerUrl,"RAW_DECODED_LIMITS[rel.split('.').at(-1)]",'64 * 1048576'),30000);
it('R6 F5 registerHooks restore runtime 4MiB raw cap',()=>r6Killed('r6F5Assertions',runtimeUrl,'RAW_DECODED_LIMITS[type]','4 * 1048576'),30000);
it('R6 F4 registerHooks read current revision after clone',()=>r6Killed('r6F4Assertions',runtimeUrl,'paletteRevision:result.paletteRevision,','paletteRevision:revision,'),30000);
it('R6 F4 registerHooks delete post-clone refresh signal',()=>r6Killed('r6F4Assertions',runtimeUrl,'||Number(result.paletteRevision!==revision&&assets.some(stalePart))',''),30000);
it('R6 F4 registerHooks ignore between-asset generation',()=>r6Killed('r6F4Assertions',runtimeUrl,'stalePart(p)?Math.min(rev,p.paletteRevision):rev','rev'),30000);
it('R6 F4 registerHooks batch forgets oldest pixel revision',()=>r6Killed('r6F4Assertions',runtimeUrl,'paletteRevision=Math.min(paletteRevision,s.paletteRevision);','paletteRevision=s.paletteRevision;'),30000);
it('R6 F4 registerHooks batch forgets earlier refresh signal',()=>r6Killed('r6F4Assertions',runtimeUrl,'palettePending=Math.max(palettePending,s.palettePending);','palettePending=s.palettePending;'),30000);
it('R6 F4 registerHooks delete post-disposal clone cleanup',()=>r6Killed('r6F4Assertions',runtimeUrl,"if(closed){image.close?.();for(const image of images)image.close?.();check(false,'loader disposed');}",''),30000);
const binaryUrl=new URL('../../ops/ro-stack/dashboard/appearance-raw-binary.mjs',import.meta.url).href;
it('R6 F3 registerHooks restore indexed-only type0 bound',()=>r6Killed('r6F3Assertions',binaryUrl,'limit = spr.frames.length;','limit = type ? spr.frames.length : spr.indexedCount;'),30000);
function r6Killed(name:string,url:string,from:string,to:string){const r=runR6(name,url,from,to);expect(r.error).toBeUndefined();expect(r.signal).toBeNull();expect(r.stdout).toContain('MUTATION_APPLIED');expect(r.stderr).not.toMatch(/SyntaxError|ReferenceError|TypeError|ERR_MODULE_NOT_FOUND|ANCHOR_DRIFT/);expect(r.status,r.stderr).toBe(1);expect(r.stderr).toContain('AssertionError');process.stdout.write('KILLED R6 '+name+' '+from+' | '+r.stderr.split('\n').find(line=>line.startsWith('AssertionError'))+'\n');}
it('R6 F1 registerHooks delete detached PAL wait',()=>r6Killed('r6F1Assertions',workerUrl,"if(method==='readyPalettes'){runtime.readyPalettes().then(value=>self.postMessage({id,value}),error=>self.postMessage({id,error:error.message}));return;}",''),30000);
it('R6 F2 registerHooks restore premature ownership deletion',()=>r6Killed('r6F2Assertions',loaderUrl,"const task=reclaimed(()=>call(batch?'releaseMany':'release',","for(const scene of owned)if(leases.delete(scene))closeScene(scene);const task=reclaimed(()=>call(batch?'releaseMany':'release',"),30000);
it('R6 F2 registerHooks delete reserved reclamation admission',()=>r6Killed('r6F2Assertions',loaderUrl,'control?controls>=1:pending.size-controls>=128','pending.size>=128'),30000);
it('R6 F2 registerHooks delete duplicate release coalescing',()=>r6Killed('r6F2Assertions',loaderUrl,'leases.has(scene)&&!releasing.has(scene)','leases.has(scene)'),30000);
it('R6 F2 registerHooks remove the single-control queue',()=>r6Killed('r6F2Assertions',loaderUrl,'const run=reclamation.then(task);','const run=Promise.resolve().then(task);'),30000);
it('R6 F2 registerHooks failed control stalls reclamation',()=>r6Killed('r6F2Assertions',loaderUrl,'reclamation=run.catch(()=>{});','reclamation=run;'),30000);
it('R6 F2 registerHooks admit late single reply after dispose',()=>r6Killed('r6F2Assertions',loaderUrl,"if(disposed){closeScene(scene);throw Error('Appearance raw loader disposed');}",''),30000);
it('R6 F2 registerHooks admit late batch reply after dispose',()=>r6Killed('r6F2Assertions',loaderUrl,"if(disposed){for(const scene of new Set(batch.items))closeScene(scene);throw Error('Appearance raw loader disposed');}",''),30000);
