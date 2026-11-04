import { expect,it } from 'vitest';
import { spawnSync } from 'node:child_process';
const fixture=new URL('./fixtures/appearance-raw-browser-case.mjs',import.meta.url).href;
const actor=new URL('./fixtures/appearance-raw-actor-case.mjs',import.meta.url).href;
for(const [name,url,fn] of [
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
  ['prepared actor uses neither task scheduler nor MessageChannel',new URL('./fixtures/appearance-raw-r6c-case.mjs',import.meta.url).href,'r7NoTaskAssertions'],
])it(name,()=>{
  const script=`const fixture=await import(${JSON.stringify(url)});await fixture[${JSON.stringify(fn)}]();console.log('ASSERTIONS_PASS');`;
  const result=spawnSync(process.execPath,['--max-old-space-size=2048','--unhandled-rejections=strict','--input-type=module','-e',script],{encoding:'utf8',timeout:60000,windowsHide:true,maxBuffer:1048576});
  expect(result.error).toBeUndefined();expect(result.signal).toBeNull();expect(result.status,result.stderr).toBe(0);expect(result.stdout).toContain('ASSERTIONS_PASS');
},65000);
