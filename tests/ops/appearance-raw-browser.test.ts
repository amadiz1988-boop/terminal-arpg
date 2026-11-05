import { expect,it } from 'vitest';
import { browserAssertions,rawBrowserStore,probeRuntime,binaries,skipAssertions,programAssertions,r6F3Assertions } from './fixtures/appearance-raw-browser-case.mjs';
import { inspectRawSpr,inspectRawAct } from '../../ops/ro-stack/dashboard/appearance-raw-binary.mjs';
import { validateAppearanceRoot } from '../../ops/ro-stack/dashboard/appearance-pack.mjs';
import { actorAssertions } from './fixtures/appearance-raw-actor-case.mjs';

it('exposes an isolated browser raw loader without replacing legacy paperdoll',async()=>{
  const api=await import('../../ops/ro-stack/dashboard/appearance-raw-loader.mjs');
  const loader=api.createRawAppearanceLoader({rootUrl:'https://fixture.invalid/root.aaaaaaaaaaaaaaaa.json',workerFactory:()=>({postMessage(){},terminate(){}}),autoCollect:false});
  expect(typeof loader.prepare).toBe('function');expect(typeof api.createRawAppearanceActor).toBe('function');loader.dispose();
});
it('expands every action direction and frame using independently decoded ACT anchors and counts',browserAssertions,30000);
it('reports missing raw files and corruption without drawing substitute people',async()=>{
  for(const mode of ['missing','sha','size']){
    const store=rawBrowserStore(),rel=[...store.files.keys()].find(k=>k.endsWith('.spr'))!,row=store.files.get(rel)!;
    if(mode==='missing')store.files.delete(rel);if(mode==='sha'){row.bytes=Buffer.from(row.bytes);row.bytes[20]^=1;}if(mode==='size')row.enc++;
    const {runtime}=probeRuntime(store);
    await expect(runtime.buildLook({parts:store.parts,appearanceHash:'a'.repeat(16)})).rejects.toThrow(mode==='missing'?'MISSING_RO_ASSET':mode==='sha'?'SHA mismatch':'encoded bytes mismatch');
    runtime.dispose();expect(runtime.snapshot().totalBytes).toBe(0);
  }
},30000);
it('rejects malformed SPR and ACT before preparing any atlas',()=>{
  const {spr,act}=binaries(),view=(b:Uint8Array)=>new DataView(b.buffer,b.byteOffset,b.byteLength);
  for(const mutate of [(b:Uint8Array)=>view(b).setUint16(4,65535,true),(b:Uint8Array)=>view(b).setUint16(8,1025,true),(b:Uint8Array)=>{b[14]=0;b[15]=9;}]){const bad=Buffer.from(spr);mutate(bad);expect(()=>inspectRawSpr(bad)).toThrow();}
  for(const mutate of [(b:Uint8Array)=>view(b).setUint32(16,0xffffffff,true),(b:Uint8Array)=>view(b).setUint32(52,65,true),(b:Uint8Array)=>view(b).setFloat32(76,NaN,true)]){const bad=Buffer.from(act);mutate(bad);expect(()=>inspectRawAct(bad,inspectRawSpr(spr))).toThrow();}
});
it('legacy root v1 v2 and the v3 legacy view retain their validation',()=>{
  const {root}=rawBrowserStore();expect(validateAppearanceRoot(root).size).toBe(0);const {raw:_raw,...old}=root;
  expect(validateAppearanceRoot({...old,schema:'ro-appearance-root-v2'}).size).toBe(0);expect(validateAppearanceRoot({...old,schema:'ro-appearance-root-v1',hairMap:{0:1}}).size).toBe(0);expect(()=>validateAppearanceRoot({...root,raw:[]})).toThrow();
});
it('109 actions and absent layer frames retain R4 and F3 upstream semantics',async()=>{await skipAssertions();await r6F3Assertions();},30000);
it('program tint identity head depth page direction and the 96MiB limit are bounded',programAssertions);
it('synchronous action changes and frame clamping allocate no returned objects and do no Map or RPC work',actorAssertions,30000);
