import { expect,it } from 'vitest';
import { vi } from 'vitest';
import { r8Harness,timeoutAckAssertions,timeoutTerminateAssertions,queueBoundAssertions } from './fixtures/appearance-raw-actor-case.mjs';
import { spawnSync } from 'node:child_process';
import { signalCompatibilityAssertions } from './fixtures/appearance-raw-browser-case.mjs';
const fixture=new URL('./fixtures/appearance-raw-browser-case.mjs',import.meta.url).href;
const actor=new URL('./fixtures/appearance-raw-actor-case.mjs',import.meta.url).href;
for(const [name,url,fn] of [
  ['R11 explicit prepare after refresh eviction draws the new palette on the retained row and collects all resources',actor,'refreshRecoveryAssertions'],
  ['R10 queued PAL refresh eviction preserves retained base identity and collection',actor,'refreshEvictionAssertions'],
  ['R10 real Worker without AbortSignal.any aborts fetch and reader before ACK',fixture,'workerCompatibilityAssertions'],
  ['R9 abort interrupts fetch and reader with complete ledger cleanup',fixture,'abortDownloadAssertions'],
  ['R9 real Worker ACK waits for fetch and reader cleanup',fixture,'workerCancelAssertions'],
  ['F1 slow PAL never locks other looks',fixture,'r6F1Assertions'],
  ['F2 main ownership atomic swap refcounts 30 second collection late close',actor,'r6F2Assertions'],
  ['F3 pure RGBA type0 and mixed type1 offset',fixture,'r6F3Assertions'],
  ['F4 PAL arrives during atlas await without relabeling old pixels',fixture,'r6F4Assertions'],
  ['F5 HTTP producer parser and runtime retain the same decoded caps',fixture,'r6F5Assertions'],
  ['hard budget pressure drops optional heads but never visible component pages',actor,'pressureAssertions'],
  ['partial stage budget failure closes each incoming bitmap once and preserves base',actor,'stageFailureAssertions'],
  ['immediate dispose and init transport failures observe rejected initialization',actor,'initAssertions'],
  ['new base and optimized pages are warmed once before first display and shared pages are not redrawn',actor,'warmupAssertions'],
  ['R8 P1 P1b FIFO admission waits for reservations instead of false budget errors',actor,'concurrentReservationAssertions'],
  ['R8 P2 in-flight reservations never discard optimized heads',actor,'concurrentHeadAssertions'],
  ['R8 P3 reserve drains all collectible variants before reporting budget',actor,'expiredCapacityAssertions'],
  ['R8 churn twenty appearances fifty-three pages every twenty seconds',actor,'churnAssertions'],
  ['R8 borrow return does not reset the idle deadline',actor,'borrowedExpiryAssertions'],
  ['R8 duplicate incoming shared bitmap closes exactly once',actor,'duplicateIncomingAssertions'],
  ['R8 rejected build releases its transaction reservation',actor,'failedReservationAssertions'],
  ['R8 idle chunks collect at most five complete variants and continue',actor,'idleChunkAssertions'],
  ['R8 queued preparation settles on disposal worker and transport failure',actor,'queuedDisposalAssertions'],
  ['prepared actor uses neither task scheduler nor MessageChannel',new URL('./fixtures/appearance-raw-r6c-case.mjs',import.meta.url).href,'r7NoTaskAssertions'],
])it(name,()=>{
  const script=`const fixture=await import(${JSON.stringify(url)});await fixture[${JSON.stringify(fn)}]();console.log('ASSERTIONS_PASS');`;
  const result=spawnSync(process.execPath,['--max-old-space-size=2048','--unhandled-rejections=strict','--input-type=module','-e',script],{encoding:'utf8',timeout:60000,windowsHide:true,maxBuffer:1048576});
  expect(result.error).toBeUndefined();expect(result.signal).toBeNull();expect(result.status,result.stderr).toBe(0);expect(result.stdout).toContain('ASSERTIONS_PASS');
},65000);

for(const [name,probe] of [['timeout ACK ownership and stale stages',timeoutAckAssertions],['timeout terminate and lazy recovery',timeoutTerminateAssertions],['FIFO bound drops oldest queued',queueBoundAssertions]] as const)it(`R9 ${name}`,async()=>{
  vi.useFakeTimers();
  try{await probe((ms:number)=>vi.advanceTimersByTimeAsync(ms));}
  finally{vi.useRealTimers();}
},65000);

it('R10 missing AbortSignal.any prepares cancels at twenty seconds and removes listeners',async()=>{
  vi.useFakeTimers();
  try{await signalCompatibilityAssertions((ms:number)=>vi.advanceTimersByTimeAsync(ms));}
  finally{vi.useRealTimers();}
},65000);

for(const idleAvailable of [true,false])it(`R8 idle chunks drain complete variants with ${idleAvailable?'requestIdleCallback':'setTimeout fallback'}`,async()=>{
  vi.useFakeTimers();vi.setSystemTime(0);
  const idle:Array<IdleRequestCallback>=[];
  vi.stubGlobal('requestIdleCallback',idleAvailable?(callback:IdleRequestCallback)=>{idle.push(callback);return idle.length;}:undefined);
  vi.stubGlobal('cancelIdleCallback',()=>{});
  const h=r8Harness({pageCount:8,autoCollect:true,now:()=>Date.now()});
  try{
    for(let i=0;i<7;i++){const row=await h.loader.prepare(h.look(i));await row.settled;}
    expect(h.loader.snapshot().pages).toBe(56);await vi.advanceTimersByTimeAsync(29999);
    expect(h.images.filter(image=>image.closed).length).toBe(0);await vi.advanceTimersByTimeAsync(1);
    if(idleAvailable){
      expect(idle.length).toBe(1);idle.shift()!({timeRemaining:()=>10,didTimeout:false});
      expect(h.images.filter(image=>image.closed).length).toBe(40);
      expect(h.loader.snapshot().looks).toBe(2);expect(idle.length).toBe(1);
      idle.shift()!({timeRemaining:()=>10,didTimeout:false});
    }else await vi.advanceTimersByTimeAsync(10);
    expect(h.loader.snapshot().pages).toBe(0);expect(h.loader.snapshot().looks).toBe(0);
    expect(h.images.every(image=>image.closed===1)).toBe(true);expect(h.loader.snapshot().totalBytes).toBe(1048576);
    h.loader.dispose();await vi.advanceTimersByTimeAsync(10000);expect(h.loader.snapshot().totalBytes).toBe(0);
  }finally{h.loader.dispose();vi.unstubAllGlobals();vi.useRealTimers();}
},65000);
