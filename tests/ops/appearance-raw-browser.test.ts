import { expect, it } from 'vitest';
import { browserAssertions, rawBrowserStore, probeRuntime, binaries } from './fixtures/appearance-raw-browser-case.mjs';
import { inspectRawSpr, inspectRawAct } from '../../ops/ro-stack/dashboard/appearance-raw-binary.mjs';
import { validateAppearanceRoot } from '../../ops/ro-stack/dashboard/appearance-pack.mjs';
import { createRawRuntime } from '../../ops/ro-stack/dashboard/appearance-raw-runtime.mjs';

it('exposes an isolated browser raw loader without replacing legacy paperdoll', async () => {
  const api = await import('../../ops/ro-stack/dashboard/appearance-raw-loader.mjs');
  expect(typeof api.createRawAppearanceLoader).toBe('function');
  expect(typeof api.createRawAppearanceScene).toBe('function');
});
it('compares every action in two directions to independently decoded ACT anchors/counts; lazy palette and shared ledger', browserAssertions, 30000);
it('reports raw absence and corruption instead of substituting a humanoid', async () => {
  for (const mode of ['missing','sha','size']) {
    const store=rawBrowserStore(),rel=[...store.files.keys()].find(k=>k.endsWith('.spr'))!,row=store.files.get(rel)!;
    if(mode==='missing')store.files.delete(rel);
    if(mode==='sha'){row.bytes=Buffer.from(row.bytes);row.bytes[20]^=1;}
    if(mode==='size')row.enc++;
    const {runtime}=probeRuntime(store);
    await expect(runtime.scene({parts:store.parts,appearanceHash:'a'.repeat(16)})).rejects.toThrow(mode==='missing'?'MISSING_RO_ASSET':mode==='sha'?'SHA mismatch':'encoded bytes mismatch');
    runtime.dispose();expect(runtime.snapshot().totalBytes).toBe(0);
  }
});
it('rejects malformed SPR/ACT before allocating lazy pixels', () => {
  const {spr,act}=binaries();
  const view=(b:Uint8Array)=>new DataView(b.buffer,b.byteOffset,b.byteLength);
  for(const mutate of [(b:Uint8Array)=>view(b).setUint16(4,65535,true),(b:Uint8Array)=>view(b).setUint16(8,1025,true),(b:Uint8Array)=>{b[14]=0;b[15]=9;}]) {
    const bad=Buffer.from(spr);mutate(bad);expect(()=>inspectRawSpr(bad)).toThrow();
  }
  for(const mutate of [(b:Uint8Array)=>view(b).setUint32(16,0xffffffff,true),(b:Uint8Array)=>view(b).setUint32(52,65,true),(b:Uint8Array)=>view(b).setInt32(64,99,true),(b:Uint8Array)=>view(b).setFloat32(76,NaN,true)]) {
    const bad=Buffer.from(act);mutate(bad);expect(()=>inspectRawAct(bad,inspectRawSpr(spr))).toThrow();
  }
});
it('evicts real runtime composites and rebuilds after bounded LRU pressure without losing leases', async () => {
  const store=rawBrowserStore();let rasters=0;
  const runtime=createRawRuntime({...store,budgetBytes:32*1048576,composite(){rasters++;return {bytes:1048576,bounds:{left:0,top:0,right:512,bottom:512},close(){}};},cloneComposite:()=>({image:{}})});
  try {
    for(let i=0;i<40;i++) {const result=await runtime.scene({parts:store.parts.slice(0,1),appearanceHash:i.toString(16).padStart(16,'0')});runtime.release(result.lease);expect(runtime.snapshot().totalBytes).toBeLessThanOrEqual(32*1048576);}
    expect(runtime.snapshot().evictions).toBeGreaterThan(0);const previous=rasters;
    const rebuilt=await runtime.scene({parts:store.parts.slice(0,1),appearanceHash:'0'.repeat(16)});expect(rasters).toBe(previous+1);runtime.release(rebuilt.lease);
  } finally {runtime.dispose();expect(runtime.snapshot().totalBytes).toBe(0);}
},30000);
it('legacy root validation accepts v1/v2 unchanged and the v3 legacy view', () => {
  const {root}=rawBrowserStore();expect(validateAppearanceRoot(root).size).toBe(0);
  const {raw:_raw,...old}=root;expect(validateAppearanceRoot({...old,schema:'ro-appearance-root-v2'}).size).toBe(0);
  expect(validateAppearanceRoot({...old,schema:'ro-appearance-root-v1',hairMap:{0:1}}).size).toBe(0);
  expect(()=>validateAppearanceRoot({...root,raw:[]})).toThrow();
});
