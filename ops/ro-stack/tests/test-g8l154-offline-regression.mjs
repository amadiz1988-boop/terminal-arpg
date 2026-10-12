import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import {spawnSync} from 'node:child_process';
import {fixture} from './krm-executor-fixture.mjs';
import {verifyBundle as current} from '../krm-release-bundle.mjs';
import {executeKrm} from '../krm-release-executor.mjs';
import {FiniteArchiveSeal} from '../krm-finite-archive.mjs';
const baseline=process.env.G8L154_BASELINE_MODULE?await import(process.env.G8L154_BASELINE_MODULE):null;
const fixtures=[];
const make=()=>{const f=fixture();fixtures.push(f.base);return f;};
const args=f=>[f.opts.bundleFile,f.opts.bundleSha256,f.root,true];
const outcome=fn=>{try{return {ok:true,value:fn()};}catch(e){return {ok:false,error:e.message};}};
test('real bundle success matches baseline and repeated verification returns cached result',{skip:!baseline},()=>{
 const f=make(),a=current(...args(f));assert.equal(current(...args(f)),a);
 if(baseline)assert.deepEqual(a,baseline.verifyBundle(...args(f)));
});
test('wrong bundle hash and changed payload reject with baseline error codes',{skip:!baseline},()=>{
 for(const kind of ['hash','payload']){
  const f=make(),input=args(f);
  if(kind==='hash')input[1]='0'.repeat(64);else fs.appendFileSync(path.join(f.bundleRoot,f.bundle.files[0].source),'changed');
  const result=outcome(()=>current(...input));assert.equal(result.ok,false);
  if(baseline)assert.deepEqual(result,outcome(()=>baseline.verifyBundle(...input)));
 }
});
test('another Node process revalidates payload after the parent cached success',()=>{
 const f=make();current(...args(f));fs.appendFileSync(path.join(f.bundleRoot,f.bundle.files[0].source),'changed');
 const code=`import {verifyBundle} from ${JSON.stringify(new URL('../krm-release-bundle.mjs',import.meta.url).href)};try{verifyBundle(...${JSON.stringify(args(f))});process.exitCode=8;}catch(e){console.log(e.message);}`;
 const result=spawnSync(process.execPath,['--input-type=module','-e',code],{encoding:'utf8',windowsHide:true});
 assert.equal(result.status,0);assert.match(result.stdout,/KRM_STAGED_BYTES_CHANGED/);
});
test('formal finite seal enforces original exact caps without an external plan-only run',()=>{
 const makeSeal=()=>{const a=new FiniteArchiveSeal();a.value('preflight.json',{});return a;};
 // A tiny test-only baseline supplies the exact expected cap, no Production inputs.
 const initial=makeSeal().finish({},[],undefined,{planOnly:true}).plan;
 const limits={objects:initial.objects,references:initial.references,physical_bytes:initial.physical_bytes+initial.metadata_reserve_bytes};
 assert.ok(makeSeal().finish({},[],limits).bundle.archive_plan);
 assert.throws(()=>makeSeal().finish({},[],{...limits,physical_bytes:1}),/CAP:physical_bytes/);
 assert.throws(()=>makeSeal().finish({},[],{...limits,objects:limits.objects+1}),/CAP_PLAN_UNRELATED/);
 assert.throws(()=>makeSeal().finish({},[],{...limits,physical_bytes:limits.physical_bytes+1}),/CAP_PLAN_UNRELATED/);
});
process.once('exit',()=>console.error('G8L154_ISOLATED_FIXTURES_RETAINED '+JSON.stringify(fixtures)));


test('forced second verification rejects changed referenced payload in the same process',()=>{
 const f=make();current(...args(f));
 fs.appendFileSync(path.join(f.bundleRoot,f.bundle.files[0].source),'changed');
 assert.throws(()=>current(...args(f),undefined,{forceFull:true}),/KRM_STAGED_BYTES_CHANGED/);
});

test('apply rejects cached bundle with changed payload before initialization or adapter writes',async()=>{
 const f=make();current(...args(f));
 const before=fs.readFileSync(path.join(f.root,f.bundle.files[0].path));
 fs.appendFileSync(path.join(f.bundleRoot,f.bundle.files[0].source),'changed');
 let adapterCalls=0;
 await assert.rejects(executeKrm({...f.opts,action:'apply',adapterFactory:()=>{adapterCalls++;throw Error('must not reach adapter');}}),/KRM_STAGED_BYTES_CHANGED/);
 assert.equal(adapterCalls,0);
 assert.equal(fs.existsSync(path.join(f.root,'.local/ro-stack/krm-transactions',f.opts.transactionId)),false);
 assert.deepEqual(fs.readFileSync(path.join(f.root,f.bundle.files[0].path)),before);
});


test('real cached and forced bundle results are deeply frozen',()=>{
 const f=make();
 for(const options of [{},{forceFull:true}]){
  const result=current(...args(f),undefined,options);
  assert.ok(Object.isFrozen(result));assert.ok(Object.isFrozen(result.bundle.files[0]));
  assert.throws(()=>{result.bundle.files[0].sha256='tampered';},TypeError);
 }
});


test('isolated valid apply succeeds with frozen verification objects',async()=>{
 const f=make();current(...args(f));
 const result=await executeKrm({...f.opts,action:'apply'});
 assert.equal(result.result,'APPLIED_AWAITING_ACCEPTANCE');
 assert.deepEqual(fs.readFileSync(path.join(f.root,f.bundle.files[0].path)),fs.readFileSync(path.join(f.bundleRoot,f.bundle.files[0].source)));
});

test('resume rejects changed transaction payload after prior cached validation',async()=>{
 const f=make();
 await assert.rejects(executeKrm({...f.opts,action:'apply',afterDurable:async point=>{if(point==='initial-journal')throw Error('TEST_PAUSE');}}),/TEST_PAUSE/);
 const tx=path.join(f.root,'.local/ro-stack/krm-transactions',f.opts.transactionId),file=path.join(tx,'bundle/bundle.json');
 current(file,f.opts.bundleSha256,f.root,true);
 fs.appendFileSync(path.join(tx,'bundle',f.bundle.files[0].source),'changed');
 const journal=fs.readFileSync(path.join(tx,'journal.json'));
 await assert.rejects(executeKrm({...f.opts,action:'resume'}),/KRM_STAGED_BYTES_CHANGED/);
 assert.deepEqual(fs.readFileSync(path.join(tx,'journal.json')),journal);
});
