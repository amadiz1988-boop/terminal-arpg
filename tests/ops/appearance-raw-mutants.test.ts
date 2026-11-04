import { expect, it } from 'vitest';
import { spawnSync } from 'node:child_process';
const fixture=new URL('./fixtures/appearance-raw-browser-case.mjs',import.meta.url).href;
const runtime=new URL('../../ops/ro-stack/dashboard/appearance-raw-runtime.mjs',import.meta.url).href;
const binary=new URL('../../ops/ro-stack/dashboard/appearance-raw-binary.mjs',import.meta.url).href;
const mutations=[
  ['delete palette scheduling call',runtime,'locks.add(key);paletteTask(ref);','locks.add(key);'],
  ['delete composite cache read',runtime,'let result=cached(key);','ledger.remove(key);let result;'],
  ['omit SKILL action',binary,', SKILL:96',''],
  ['omit ATTACK3 action',binary,', ATTACK3:88',''],
  ['delete used-frame conversion call',runtime,'sprite=convertRawFrame(p.spr,i,p.palette);','sprite={width:f.width,height:f.height,rgba:new Uint8ClampedArray(f.width*f.height*4)};'],
  ['delete ACT decode call',runtime,'inspectRawAct(a.bytes,spr)','{actions:[]}'],
  ['remove head anchor adjustment',runtime,'x:x+(own?anchor[0]-own[0]:0)','x:x'],
];
for(const [name,url,from,to] of [['baseline','','',''],...mutations])it(`raw registerHooks ${name}`,()=>{
  const script=`import assert from 'node:assert/strict';import {registerHooks} from 'node:module';
  const target=${JSON.stringify(url)},from=${JSON.stringify(from)},to=${JSON.stringify(to)};
  if(target)registerHooks({load(url,context,next){const r=next(url,context);if(url===target){const s=String(r.source);assert.equal(s.split(from).length,2,'ANCHOR_DRIFT');r.source=s.replace(from,to);console.log('MUTATION_APPLIED');}return r;}});
  const {browserAssertions}=await import(${JSON.stringify(fixture)});await browserAssertions();console.log('RAW_ASSERTIONS_PASS');`;
  const result=spawnSync(process.execPath,['--max-old-space-size=512','--input-type=module','-e',script],{encoding:'utf8',timeout:30000,windowsHide:true,maxBuffer:1048576});
  expect(result.error).toBeUndefined();expect(result.signal).toBeNull();expect(result.stderr).not.toMatch(/SyntaxError|ReferenceError|TypeError|ERR_MODULE_NOT_FOUND|ANCHOR_DRIFT/);
  if(name==='baseline'){expect(result.status,result.stderr).toBe(0);expect(result.stdout).toContain('RAW_ASSERTIONS_PASS');}
  else {expect(result.stdout).toContain('MUTATION_APPLIED');expect(result.status,result.stderr).toBe(1);expect(result.stdout).not.toContain('RAW_ASSERTIONS_PASS');process.stdout.write('KILLED '+name+'\n');}
},30000);
