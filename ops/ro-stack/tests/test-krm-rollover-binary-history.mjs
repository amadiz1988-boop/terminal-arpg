import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import os from 'node:os';
import zlib from 'node:zlib';
import { executeKrm } from '../krm-release-executor.mjs';
import { rolloverFixture } from './krm-executor-fixture.mjs';
import { at,read,hash,atomic,reference,verifyReference,verifyHistoryReference,isSealedHubPayload,
  BUNDLE_V2,STATE,verifyPredecessorObjects,verifyAdoption,predecessorReferenceBase,predecessorEvidence,
  resolveEvidenceFile } from '../krm-executor-contract.mjs';
import {sealPredecessorObjects,verifyBundle,assertNewSealEvidenceClosure} from '../krm-release-bundle.mjs';
import { HUB_FILES,inspectAppliedRolloverHistory,prepareRolloverConfig,rolloverRollback,inspectRolloverAssetDelta } from '../krm-rollover-admission.mjs';
import { KRM_LEASE,KRM_PENDING } from '../krm-successor-contract.mjs';
import { KRM,krmDigest } from '../krm-release-identity.mjs';
import { manifestDigest } from '../web-complete-manifest.mjs';
import * as executorContract from '../krm-executor-contract.mjs';
import {predecessorProductionResolver} from '../krm-rollover.mjs';

test('rollover resolves both prefixed and flattened ancestor aliases with fresh byte verification',t=>{
  const f=tinyHistory(t),oldRoot=at(f.root,'old'),base=at(oldRoot,'bundle');
  const logical='.local/ro-stack/krm-transactions/ANCESTOR/bundle/predecessor-evidence/.local/ro-stack/krm-transactions/G105/journal.json';
  f.ref.original_path=logical;f.bundle.predecessor_evidence.aliases[0].path=logical;
  const file=at(base,f.ref.path);fs.mkdirSync(path.dirname(file),{recursive:true});fs.writeFileSync(file,f.bytes);
  const resolve=predecessorProductionResolver(f.root,oldRoot,f.bundle),ref={original_path:logical,sha256:f.ref.sha256};
  const prefixed={...ref,original_path:'old/bundle/predecessor-evidence/'+logical};
  const counted=countReads(file,()=>[resolve(ref),resolve(prefixed),resolve(ref)]);
  assert.deepEqual(counted.value,[file,file,file]);assert.equal(counted.calls,4,'one table scan and three fresh object reads');
  for(const bad of [{...ref,sha256:'0'.repeat(64)},{...ref,original_path:logical+'/missing'},
    {...ref,original_path:'old/bundle/predecessor-evidence/../outside'}])assert.throws(()=>resolve(bad),/KRM_/);
  assert.throws(()=>predecessorProductionResolver(f.root,at(f.root,'wrong'),f.bundle)(ref),/ENOENT|KRM_/);
  const missing=structuredClone(f.bundle);missing.predecessor_evidence.aliases=[];
  assert.throws(()=>predecessorProductionResolver(f.root,oldRoot,missing)(ref),/KRM_/);
  fs.writeFileSync(file,Buffer.from('{"value":2}\n'));assert.throws(()=>resolve(ref),/KRM_EVIDENCE_HASH_CHANGED/);
  fs.writeFileSync(file,f.bytes);
  assert.equal(predecessorProductionResolver(f.root,oldRoot,{schema_version:'krm-admitted-bundle-v1'})(ref),at(f.root,logical));
  const direct={original_path:path.relative(f.root,f.source).replaceAll('\\','/'),sha256:f.ref.sha256};
  assert.equal(resolve(direct),f.source,'ordinary physical evidence remains physical');
});

test('single-call context removes repeated table scans but retains each requested byte read',t=>{
  const f=tinyHistory(t),ref={path:f.ref.original_path,sha256:f.ref.sha256},n=4;
  f.bundle.predecessor.journal=f.ref;
  const before=countReads(f.file,()=>Array.from({length:n},()=>predecessorEvidence(f.bundle,f.root,ref).value));
  const after=countReads(f.file,()=>{const context=verifyPredecessorObjects(f.bundle,f.root);
    return Array.from({length:n},()=>predecessorEvidence(f.bundle,context,ref).value);});
  assert.deepEqual(after.value,before.value);assert.equal(before.calls,2*n);assert.equal(after.calls,1+n);
  console.log('G104_SINGLE_CALL_COUNTERS '+JSON.stringify({tableObjects:1,lookups:n,beforeScans:n,afterScans:1,
    beforeLogicalReadBytes:before.calls*f.bytes.length,afterLogicalReadBytes:after.calls*f.bytes.length,physicalBytes:'NOT_MEASURED'}));
});

test('history index keeps exact paths hash casing duplicates and linear reference visits',()=>{
  assert.equal(typeof executorContract.indexPredecessorHistory,'function');
  const sha='A'.repeat(64),other='B'.repeat(64),first={original_path:'Case/path',path:'one',sha256:sha};
  const rows=[first,{...first,path:'two',sha256:sha.toLowerCase()},{...first,path:'three',sha256:other}];
  const index=executorContract.indexPredecessorHistory(rows);
  assert.deepEqual(index.matches({path:first.original_path,sha256:sha.toLowerCase()}),rows.slice(0,2));
  assert.equal(index.find({path:first.original_path,sha256:sha}),first);
  for(const ref of [{path:'case/path',sha256:sha},{path:first.original_path,sha256:'bad'},{path:'missing',sha256:sha}])assert.deepEqual(index.matches(ref),[]);
  for(const count of [100,1000,10000]){
    let visits=0;const refs=Array.from({length:count},(_,i)=>({get original_path(){visits++;return 'history/'+i;},sha256:sha}));
    const start=performance.now(),lookup=executorContract.indexPredecessorHistory(refs);
    for(let i=0;i<count;i++)assert.ok(lookup.find({path:'history/'+i,sha256:sha.toLowerCase()}));
    assert.equal(visits,count,'one source-path visit per index row, no rescan per lookup');
    console.log('G104_HISTORY_INDEX_TIMING '+JSON.stringify({refs:count,source_path_visits:visits,lookups:count,elapsed_ms:performance.now()-start}));
  }
});

function tinyHistory(t,bytes=Buffer.from('{"value":1}\n')) {
  const root=fs.realpathSync.native(fs.mkdtempSync(path.join(os.tmpdir(),'krm-history-fast-')));
  t.after(()=>{assert.equal(path.dirname(root),fs.realpathSync.native(os.tmpdir()));assert.match(path.basename(root),/^krm-history-fast-/);fs.rmSync(root,{recursive:true});});
  const source=at(root,'.local/ro-stack/source.json');fs.mkdirSync(path.dirname(source),{recursive:true});fs.writeFileSync(source,bytes);
  const digest=hash(source),objectPath=executorContract.predecessorObjectPath(digest),file=at(root,objectPath);
  fs.mkdirSync(path.dirname(file),{recursive:true});fs.copyFileSync(source,file);
  const logical='.local/ro-stack/krm-transactions/T/bundle/preflight.json',ref={path:objectPath,sha256:digest,original_path:logical};
  const bundle={schema_version:BUNDLE_V2,predecessor:{history:[ref]},predecessor_evidence:{schema_version:'krm-predecessor-objects-v2',
    objects:[{path:objectPath,sha256:digest,bytes:bytes.length}],aliases:[{path:logical,sha256:digest}]}};
  return {root,file,source,ref,bundle,bytes};
}

function countReads(file,fn) {
  const original=fs.readFileSync;let calls=0;
  fs.readFileSync=function(p,...args){if(path.resolve(String(p))===file)calls++;return original.call(this,p,...args);};
  try{return {value:fn(),calls};}finally{fs.readFileSync=original;}
}

test('history JSON hashes and decodes the same single read in v1 and v2',t=>{
  const f=tinyHistory(t),context=verifyPredecessorObjects(f.bundle,f.root);
  for(const [root,ref,file]of [[context,f.ref,f.file],[f.root,{path:path.relative(f.root,f.source).replaceAll('\\','/'),sha256:f.ref.sha256},f.source]]){
    const result=countReads(file,()=>verifyReference(root,ref));
    assert.deepEqual(result.value,{value:1});assert.equal(result.calls,1,'one fresh read for hash and JSON decode');
  }
});

test('history verification rechecks bytes with cached JSON and keeps strict decoding and path guards',t=>{
  const f=tinyHistory(t),context=verifyPredecessorObjects(f.bundle,f.root),options={jsonCache:new Map()};
  assert.deepEqual(verifyReference(context,f.ref,options),{value:1});
  const oldTime=fs.statSync(f.file).mtime;
  fs.writeFileSync(f.file,Buffer.from('{"value":2}\n'));fs.utimesSync(f.file,oldTime,oldTime);
  assert.throws(()=>verifyReference(context,f.ref,options),/KRM_EVIDENCE_HASH_CHANGED/);
  assert.throws(()=>resolveEvidenceFile(context,f.ref),/KRM_EVIDENCE_HASH_CHANGED/);
  fs.writeFileSync(f.file,f.bytes);assert.deepEqual(verifyReference(context,f.ref,options),{value:1});
  for(const ref of [{...f.ref,original_path:'.local/ro-stack/missing'},{...f.ref,path:'../outside'}])assert.throws(()=>verifyReference(context,ref),/KRM_/);
  for(const bytes of [Buffer.from([0xff]),Buffer.from('\ufeff{}'),Buffer.from('{')]){
    fs.writeFileSync(f.source,bytes);assert.throws(()=>verifyReference(f.root,{path:'.local/ro-stack/source.json',sha256:hash(f.source)}),/utf-8|JSON/i);
  }
});

test('opaque history payload uses one fresh read and rejects changed bytes',t=>{
  const f=tinyHistory(t,binaryCache()),logical='.local/ro-stack/krm-transactions/T/bundle/native/map-server.exe';
  f.ref.original_path=logical;f.bundle.predecessor_evidence.aliases[0].path=logical;
  const context=verifyPredecessorObjects(f.bundle,f.root),result=countReads(f.file,()=>verifyHistoryReference(context,f.ref));
  assert.equal(result.value,null);assert.equal(result.calls,1);
  const changed=Buffer.from(f.bytes);changed[changed.length-1]^=1;fs.writeFileSync(f.file,changed);
  assert.throws(()=>verifyHistoryReference(context,f.ref),/KRM_EVIDENCE_HASH_CHANGED/);
});

const g106LogRoot='.local/ro-stack/krm-transactions/G106_WORLD_TREE_UI_20261008/recovery/g106-dashboard-service-2/';
const g106LogName='caller-job-85700bf647104bf08b3e9c70e9722ab5.owner.';
const g106Nested='.local/ro-stack/krm-transactions/HUNT_SETTINGS_V3_R2_20261009/bundle/predecessor-evidence/';

test('G106 raw recovery logs retain hash verification through legal nested history aliases',t=>{
  const f=tinyHistory(t,Buffer.alloc(0));
  for(const prefix of ['',g106Nested,g106Nested.repeat(2)])for(const stream of ['err','out']){
    const logical=prefix+g106LogRoot+g106LogName+stream+'.log';
    f.ref.original_path=logical;f.bundle.predecessor_evidence.aliases[0].path=logical;
    const context=verifyPredecessorObjects(f.bundle,f.root);
    assert.equal(executorContract.isG106RawRecoveryEvidence(f.ref),true,logical);
    for(const base of [f.root,context]){
      const result=countReads(f.file,()=>verifyHistoryReference(base,f.ref));
      assert.equal(result.value,null);assert.equal(result.calls,1);
    }
    fs.writeFileSync(f.file,'changed');
    try {assert.throws(()=>verifyHistoryReference(context,f.ref),/KRM_EVIDENCE_HASH_CHANGED/);}
    finally {fs.writeFileSync(f.file,f.bytes);}
  }
});

test('G106 raw recovery classification rejects unknown logs empty JSON and malformed nested paths',t=>{
  const f=tinyHistory(t,Buffer.alloc(0)),log=g106LogRoot+g106LogName+'err.log';
  for(const logical of [
    log.replace('G106_WORLD_TREE_UI_20261008','OTHER'),
    log.replace('85700bf647104bf08b3e9c70e9722ab5','unknown'),
    log+'.json',g106Nested+log+'.json',g106Nested+g106LogRoot+'journal.json',
    g106Nested+g106LogRoot+'unknown.log',g106Nested+log.replace('.owner.err.log','.owner.log'),
    g106Nested.replace('/bundle/','/other/')+log,
    g106Nested.replace('HUNT_SETTINGS_V3_R2_20261009','..')+log,
    g106Nested+'../'+log,g106Nested.replaceAll('/','\\')+log,
    'untrusted/'+g106Nested+log,log.toUpperCase()
  ]){
    const ref={...f.ref,original_path:logical};
    assert.equal(executorContract.isG106RawRecoveryEvidence(ref),false,logical);
    assert.throws(()=>verifyHistoryReference(f.root,ref),/JSON/,logical);
  }
});

// A real map cache is binary: deflated tiles behind a little-endian header.
function binaryCache() {
  const encoded=zlib.deflateSync(Buffer.from([0,1,1,0,0xff,0xfe])),b=Buffer.alloc(28+encoded.length);
  b.writeUInt32LE(b.length,0);b.writeUInt16LE(1,4);b.write('g8l_hub',8,'ascii');
  b.writeInt16LE(2,20);b.writeInt16LE(2,22);b.writeInt32LE(encoded.length,24);encoded.copy(b,28);
  return Buffer.concat([b,Buffer.from([0xc3,0x28,0xa0,0xa1,0xff])]);
}
const payload=name=>name==='db/import/map_cache.dat'?binaryCache():
  Buffer.from(name.endsWith('.json')?JSON.stringify({name})+'\n':'# '+name+'\n');

// An applied governed transaction whose sealed bundle also carries a Hub package.
async function appliedHub(t) {
  const f=await rolloverFixture();t.after(()=>{
    try {f.restoreSpec();} finally {
      assert.equal(path.dirname(f.base),fs.realpathSync.native(os.tmpdir()));assert.match(path.basename(f.base),/^krm-executor-/);
      try {fs.rmSync(f.base,{recursive:true});} catch(error) {
        const size=p=>fs.lstatSync(p).isDirectory()?fs.readdirSync(p).reduce((n,s)=>n+size(path.join(p,s)),0):fs.lstatSync(p).size;
        let bytes='UNKNOWN';try {bytes=size(f.base);} catch {}
        console.error(JSON.stringify({fixture_cleanup:'FAIL',path:f.base,bytes,owner:'G8L-104'}));throw error;
      }
    }
  });
  assert.equal((await executeKrm({...f.opts,action:'rollover'})).result,'APPLIED_AWAITING_ACCEPTANCE');
  const id=f.opts.transactionId,tx=at(f.root,'.local/ro-stack/krm-transactions/'+id),base=at(tx,'bundle');
  const j=read(at(tx,'journal.json')),b=read(at(base,'bundle.json')),lease=read(at(f.root,KRM_LEASE));
  const files=HUB_FILES.map(name=>{
    const bytes=payload(name),file=at(base,'hub-package/'+name);
    fs.mkdirSync(path.dirname(file),{recursive:true});fs.writeFileSync(file,bytes);
    return {path:name,sha256:hash(file).toLowerCase(),bytes:bytes.length};
  });
  const manifest={schemaVersion:1,mode:'ISOLATED_SOURCE_PACKAGE',productionAdmission:false,map:'g8l_hub',mapIndex:1990,files};
  atomic(at(base,'hub-package/manifest.json'),manifest);
  b.hub_package={schema_version:'krm-hub-package-seal-v1',manifest:reference(base,at(base,'hub-package/manifest.json')),
    files:files.map(r=>({path:'hub-package/'+r.path,sha256:r.sha256}))};
  const x={f,id,base,b,j,lease,bundleHash:f.opts.bundleSha256,tx};
  x.inspect=(over={})=>inspectAppliedRolloverHistory(f.root,over.b??x.b,over.j??x.j,over.lease??x.lease,
    over.bundleHash??x.bundleHash,over.id??x.id,{testMode:true});
  x.rewriteManifest=change=>{const m=read(at(base,'hub-package/manifest.json'));change(m);
    atomic(at(base,'hub-package/manifest.json'),m);x.b.hub_package.manifest=reference(base,at(base,'hub-package/manifest.json'));};
  return x;
}
const cacheRef=x=>x.b.hub_package.files.find(r=>r.path.endsWith('map_cache.dat'));

const CURRENT_BASELINE='CURRENT_BASELINE_V1';
const currentHistory=x=>inspectAppliedRolloverHistory(x.f.root,x.b,x.j,x.lease,x.bundleHash,x.id,
  {testMode:true,objectFormat:true,evidenceClosure:CURRENT_BASELINE});

test('G108 current-baseline retains current rollback and hashed history without ancestral payload expansion',async t=>{
  const x=await appliedHub(t),oldFile=at(x.f.oldTx,'bundle/bundle.json'),oldHash=hash(oldFile),old=read(oldFile);
  const retiredPayload=at(x.f.oldTx,'bundle/'+old.files[0].source);
  fs.rmSync(retiredPayload);
  assert.throws(()=>inspectAppliedRolloverHistory(x.f.root,x.b,x.j,x.lease,x.bundleHash,x.id,
    {testMode:true,objectFormat:true}),/ENOENT|KRM_OFFLINE_CLOSURE/);
  const history=currentHistory(x),tx='.local/ro-stack/krm-transactions/'+x.id;
  assert.equal(hash(oldFile),oldHash,'historical bundle metadata bytes stay unchanged');
  assert.ok(history.some(r=>r.path.endsWith('/bundle/bundle.json') && r.sha256===oldHash));
  for(const row of [...x.b.native,...x.b.sql,...x.b.files,...x.b.config])
    if(row.source)assert.ok(history.some(r=>r.path===tx+'/bundle/'+row.source && r.sha256===row.sha256.toUpperCase()));
  assert.ok(!history.some(r=>r.path.endsWith(old.files[0].source) && r.path.includes(x.f.oldOpts.transactionId)));
  const rollback=verifyReference(x.f.root,x.j.rollback),backup=rollback.native_preimages[0],bytes=fs.readFileSync(at(x.f.root,backup.backup_path));
  assert.ok(history.some(r=>r.path===backup.backup_path && r.sha256===backup.sha256.toUpperCase()));
  const output=at(x.f.base,'current-baseline-seal');fs.mkdirSync(output);
  const p={transaction_id:x.id,bundle_sha256:x.bundleHash,evidence_closure:CURRENT_BASELINE,history,
    journal:reference(x.f.root,at(x.tx,'journal.json')),lease:reference(x.f.root,at(x.f.root,KRM_LEASE)),
    pending:reference(x.f.root,at(x.f.root,KRM_PENDING)),state:reference(x.f.root,at(x.f.root,STATE))};
  const sealed=sealPredecessorObjects({productionRoot:x.f.root,output,predecessor:p,testMode:true});
  assert.equal(sealed.predecessor.evidence_closure,CURRENT_BASELINE);
  const context=verifyPredecessorObjects({schema_version:BUNDLE_V2,...sealed},output);
  assert.ok(x.f.root.startsWith(x.f.base+path.sep));fs.rmSync(x.f.root,{recursive:true});
  for(const ref of sealed.predecessor.history)verifyHistoryReference(context,ref);
  assert.deepEqual(fs.readFileSync(resolveEvidenceFile(context,{path:backup.backup_path,sha256:backup.sha256})),bytes);
});

test('G108 current-baseline duplicate metadata reuses parsing while each copied file retains its hash gate',async t=>{
  const x=await appliedHub(t),source=x.b.predecessor.history.find(r=>r.original_path.endsWith('/bundle/bundle.json'));
  const copies=[1,2].map(i=>{
    const original='.local/ro-stack/krm-transactions/alias-'+i+'/bundle/predecessor-evidence/'+source.original_path,
      name='predecessor-evidence/'+original,originalFile=at(x.f.root,original);
    fs.mkdirSync(path.dirname(originalFile),{recursive:true});fs.copyFileSync(at(x.base,source.path),originalFile);
    const file=at(x.base,name);fs.mkdirSync(path.dirname(file),{recursive:true});fs.copyFileSync(at(x.base,source.path),file);
    x.b.predecessor.history.push({...source,path:name,original_path:original});return file;
  });
  const metadata=fs.readFileSync(copies[0],'utf8');
  const count=fn=>{const readBytes=fs.readFileSync,parse=JSON.parse;let reads=0,parses=0;fs.readFileSync=function(file,...args){
    if(typeof file==='string'&&copies.includes(path.resolve(file)))reads++;return readBytes.call(this,file,...args);};
    JSON.parse=function(text,...args){if(text===metadata)parses++;return parse.call(this,text,...args);};
    try{fn();return {reads,parses};}finally{fs.readFileSync=readBytes;JSON.parse=parse;}};
  const legacy=count(()=>inspectAppliedRolloverHistory(x.f.root,x.b,x.j,x.lease,x.bundleHash,x.id,{testMode:true,objectFormat:true}));
  const scoped=count(()=>currentHistory(x));
  assert.equal(scoped.reads,legacy.reads,'each physical copy retains a fresh hash read');
  assert.ok(scoped.parses<legacy.parses,'same content is parsed once within one inspection');
  fs.appendFileSync(copies[1],' ');assert.throws(()=>currentHistory(x),/KRM_EVIDENCE_HASH_CHANGED/);
});

test('G108 current-baseline rejects unknown scope, current payload drift and historical metadata drift',async t=>{
  const x=await appliedHub(t);
  assert.throws(()=>inspectAppliedRolloverHistory(x.f.root,x.b,x.j,x.lease,x.bundleHash,x.id,
    {testMode:true,objectFormat:true,evidenceClosure:'UNKNOWN_SCOPE'}),/KRM_EVIDENCE_CLOSURE_INVALID/);
  const bundleFile=x.f.opts.bundleFile,bundleBytes=fs.readFileSync(bundleFile),forged=read(bundleFile);
  forged.predecessor.evidence_closure=CURRENT_BASELINE;atomic(bundleFile,forged);
  assert.throws(()=>verifyBundle(bundleFile,hash(bundleFile),x.f.root,true),/KRM_EVIDENCE_CLOSURE_BINDING_INVALID/);
  fs.writeFileSync(bundleFile,bundleBytes);
  const file=at(x.base,x.b.native[0].source),bytes=fs.readFileSync(file);
  fs.appendFileSync(file,'changed');assert.throws(()=>currentHistory(x),/KRM_OFFLINE_CLOSURE_HASH_CHANGED/);
  fs.writeFileSync(file,bytes);
  const copied=x.b.predecessor.history.find(r=>r.original_path.endsWith('/bundle/bundle.json'));
  fs.appendFileSync(at(x.base,copied.path),' ');assert.throws(()=>currentHistory(x),/KRM_EVIDENCE_HASH_CHANGED/);
});

function collectorReads(x) {
  const reader=fs.readFileSync,reads=[],start=performance.now();
  fs.readFileSync=function(file,...args){const bytes=reader.call(this,file,...args);
    if(typeof file==='string' && path.resolve(file).startsWith(x.f.base+path.sep))reads.push({path:path.resolve(file),bytes:Buffer.byteLength(bytes)});
    return bytes;};
  try {const refs=x.inspect();return {refs,reads,read_calls:reads.length,bytes:reads.reduce((n,r)=>n+r.bytes,0),elapsed_ms:performance.now()-start};}
  finally {fs.readFileSync=reader;}
}

test('collector fixed-fixture read probe preserves references and independent byte gates',{timeout:120000},async t=>{
  const x=await appliedHub(t),preflight=at(x.base,x.b.preflight.path),after=collectorReads(x);
  console.log('G104_COLLECTOR_READ_TIMING '+JSON.stringify({read_calls:after.read_calls,bytes:after.bytes,elapsed_ms:after.elapsed_ms,reference_count:after.refs.length}));
  assert.equal(after.reads.filter(r=>r.path===preflight).length,1,'one fresh read for hash and governance JSON decode');
  const copied=x.b.predecessor.history.find(r=>r.original_path.endsWith('/bundle/preflight.json')),
    copyFile=at(x.base,copied.path),originalFile=at(x.f.root,copied.original_path),copyPath=path.relative(x.f.root,copyFile).replaceAll('\\','/');
  assert.notEqual(copyFile,originalFile);
  for(const p of [copyPath,copied.original_path])assert.ok(after.refs.some(r=>r.path===p && r.sha256.toUpperCase()===copied.sha256.toUpperCase()));
  for(const file of [copyFile,originalFile]) {
    assert.ok(after.reads.some(r=>r.path===file));const bytes=fs.readFileSync(file);
    try {fs.appendFileSync(file,' ');assert.throws(()=>x.inspect(),/KRM_(EVIDENCE_HASH_CHANGED|PREDECESSOR_HISTORY_CHANGED)/);
      const ref=after.refs.find(r=>at(x.f.root,r.path)===file);assert.throws(()=>verifyHistoryReference(x.f.root,ref),/KRM_EVIDENCE_HASH_CHANGED/);
    } finally {fs.writeFileSync(file,bytes);}
  }
  const bad=structuredClone(x.b);bad.preflight.path='../bundle.json';assert.throws(()=>x.inspect({b:bad}),/KRM_PATH_ESCAPE/);
});

test('binary Hub payload with the exact hash is admitted by bytes and never JSON-parsed',async t=>{
  const x=await appliedHub(t),ref=cacheRef(x),file=at(x.base,ref.path);
  // The same bytes are invalid UTF-8 JSON: the previous reader failed here.
  assert.throws(()=>verifyReference(x.base,ref),/utf-8|JSON/i);
  const history=x.inspect();
  for(const name of HUB_FILES)assert.ok(history.some(r=>r.path===x.tx.replace(x.f.root+path.sep,'').replaceAll('\\','/')+'/bundle/hub-package/'+name ||
    r.path.endsWith('/bundle/hub-package/'+name) && r.sha256.toLowerCase()===hash(at(x.base,'hub-package/'+name)).toLowerCase()),name);
  assert.ok(history.some(r=>r.path.endsWith('/bundle/hub-package/manifest.json')));
  assert.equal(hash(file).toLowerCase(),ref.sha256);
});

test('binary Hub payload one-byte change, missing file or size drift fails closed',async t=>{
  const x=await appliedHub(t),file=at(x.base,cacheRef(x).path),old=fs.readFileSync(file);
  const changed=Buffer.from(old);changed[changed.length-1]^=1;fs.writeFileSync(file,changed);
  assert.throws(()=>x.inspect(),/KRM_EVIDENCE_HASH_CHANGED/);
  fs.rmSync(file);assert.throws(()=>x.inspect(),/KRM_EVIDENCE_HASH_CHANGED/);
  fs.writeFileSync(file,old);assert.ok(x.inspect().length>0);
  x.rewriteManifest(m=>{m.files[0].bytes+=1;});
  assert.throws(()=>x.inspect(),/KRM_EVIDENCE_HASH_CHANGED/);
});

test('Hub payload path swap, unexpected identity and listing changes fail closed',async t=>{
  const x=await appliedHub(t),files=x.b.hub_package.files;
  const swapped=structuredClone(x.b);[swapped.hub_package.files[0].path,swapped.hub_package.files[1].path]=[files[1].path,files[0].path];
  assert.throws(()=>x.inspect({b:swapped}),/KRM_PREDECESSOR_HUB_PACKAGE_INVALID/);
  const identity=structuredClone(x.b);identity.hub_package.files[2].sha256=files[3].sha256;
  assert.throws(()=>x.inspect({b:identity}),/KRM_PREDECESSOR_HUB_PACKAGE_INVALID/);
  const dropped=structuredClone(x.b);dropped.hub_package.files.pop();
  assert.throws(()=>x.inspect({b:dropped}),/KRM_PREDECESSOR_HUB_PACKAGE_INVALID/);
  const escaped=structuredClone(x.b);escaped.hub_package.files[0].path='hub-package/../bundle.json';
  assert.throws(()=>x.inspect({b:escaped}),/KRM_PREDECESSOR_HUB_PACKAGE_INVALID/);
  // Tampering with the sealed manifest without updating the seal is a hash failure.
  const m=at(x.base,'hub-package/manifest.json');fs.appendFileSync(m,' ');
  assert.throws(()=>x.inspect(),/KRM_EVIDENCE_HASH_CHANGED/);
});

test('Hub manifest remains governance JSON: malformed or semantically changed manifest fails closed',async t=>{
  const x=await appliedHub(t),m=at(x.base,'hub-package/manifest.json'),old=fs.readFileSync(m);
  fs.writeFileSync(m,'{"files":[');x.b.hub_package.manifest=reference(x.base,m);
  assert.throws(()=>x.inspect(),/JSON/);
  fs.writeFileSync(m,old);x.b.hub_package.manifest=reference(x.base,m);assert.ok(x.inspect().length>0);
  for(const change of [m=>{m.productionAdmission=true;},m=>{m.map='prontera';},m=>{m.mode='PRODUCTION';},
    m=>{m.files.push({path:'extra.dat',sha256:'0'.repeat(64),bytes:1});},m=>{m.files[0].sha256='0'.repeat(64);}]) {
    x.rewriteManifest(change);assert.throws(()=>x.inspect(),/KRM_PREDECESSOR_HUB_PACKAGE_INVALID/);
    fs.writeFileSync(m,old);x.b.hub_package.manifest=reference(x.base,m);
  }
  const seal=structuredClone(x.b);seal.hub_package.schema_version='krm-hub-package-seal-v0';
  assert.throws(()=>x.inspect({b:seal}),/KRM_PREDECESSOR_HUB_PACKAGE_INVALID/);
});

test('other governance JSON stays parsed and semantically validated',async t=>{
  const x=await appliedHub(t);
  const preflight=at(x.base,x.b.preflight.path),old=fs.readFileSync(preflight);
  fs.writeFileSync(preflight,'{not json');const bad=structuredClone(x.b);bad.preflight=reference(x.base,preflight);
  assert.throws(()=>x.inspect({b:bad}),/JSON/);
  fs.writeFileSync(preflight,old);
  const stage=Object.keys(x.j.stages).find(s=>!read(at(x.f.root,x.j.stages[s].path)).actual?.reused_from);
  const stageFile=at(x.f.root,x.j.stages[stage].path),receipt=read(stageFile);
  const j=structuredClone(x.j);atomic(stageFile,{...receipt,owner_task_id:'OTHER_OWNER'});j.stages[stage]=reference(x.f.root,stageFile);
  assert.throws(()=>x.inspect({j}),/KRM_PREDECESSOR_STAGE_INVALID/);
  atomic(stageFile,receipt);
});

test('predecessor transaction, bundle, lease fence and config identity drift fail closed',async t=>{
  const x=await appliedHub(t);
  assert.throws(()=>x.inspect({bundleHash:'a'.repeat(64)}),/KRM_PREDECESSOR_STAGE_INVALID/);
  assert.throws(()=>x.inspect({lease:{...x.lease,lease_id:'other-lease'}}),/KRM_PREDECESSOR_STAGE_INVALID/);
  assert.throws(()=>x.inspect({lease:{...x.lease,fencing_generation:x.lease.fencing_generation+1}}),/KRM_PREDECESSOR/);
  assert.throws(()=>x.inspect({id:'CI824_OTHER_TRANSACTION'}));
  const config=structuredClone(x.b);config.config_identity_sha256='b'.repeat(64);
  assert.throws(()=>x.inspect({b:config}),/KRM_PREDECESSOR/);
  const sql=structuredClone(x.b);sql.sql[0].path='sql-files/upgrades/other.sql';
  assert.throws(()=>x.inspect({b:sql}),/KRM_(ADOPTED|PREDECESSOR)_SQL/);
});

test('copied predecessor history verifies Hub payload bytes by hash and all other evidence as JSON',async t=>{
  const x=await appliedHub(t),dir=at(x.f.base,'sealed-history');
  const seal=r=>{const dest='predecessor-evidence/'+r.path,target=at(dir,dest);
    fs.mkdirSync(path.dirname(target),{recursive:true});fs.copyFileSync(at(x.f.root,r.path),target);
    return {path:dest,sha256:r.sha256,original_path:r.path};};
  const history=x.inspect().map(seal);
  const binary=history.find(r=>r.original_path.endsWith('/bundle/hub-package/db/import/map_cache.dat'));
  const manifest=history.find(r=>r.original_path.endsWith('/bundle/hub-package/manifest.json'));
  assert.ok(binary && manifest && isSealedHubPayload(binary.original_path) && !isSealedHubPayload(manifest.original_path));
  for(const ref of history)verifyHistoryReference(dir,ref);
  assert.equal(typeof verifyHistoryReference(dir,manifest),'object');
  assert.throws(()=>verifyHistoryReference(dir,{...binary,original_path:'.local/ro-stack/krm-transactions/x/journal.json'}),/utf-8|JSON/i);
  const file=at(dir,binary.path),bytes=fs.readFileSync(file);fs.writeFileSync(file,Buffer.concat([bytes,Buffer.from([0])]));
  assert.throws(()=>verifyHistoryReference(dir,binary),/KRM_EVIDENCE_HASH_CHANGED/);
  const governance=history.find(r=>r.original_path.endsWith('/journal.json'));
  fs.writeFileSync(at(dir,governance.path),'{broken');
  assert.throws(()=>verifyHistoryReference(dir,{...governance,sha256:hash(at(dir,governance.path))}),/JSON/);
  for(const p of ['hub-package/manifest.json','hub-package/../x.dat','other/hub-package/a.dat','.local/ro-stack/krm-transactions/a/b/hub-package/x'])
    assert.equal(isSealedHubPayload(p),false,p);
  const nested='.local/ro-stack/krm-transactions/S6/bundle/predecessor-evidence/.local/ro-stack/krm-transactions/S5/bundle/';
  const deeper='.local/ro-stack/krm-transactions/S7/bundle/predecessor-evidence/.local/ro-stack/krm-transactions/S6/bundle/predecessor-evidence/.local/ro-stack/krm-transactions/S5/bundle/';
  for(const p of [nested+'hub-package/db/import/map_cache.dat',deeper+'hub-package/service-item-ids.txt'])
    assert.equal(isSealedHubPayload(p),true,p);
  for(const p of [nested+'hub-package/manifest.json',nested+'hub-package/../journal.json',nested+'journal.json',
    nested.replace('/bundle/predecessor-evidence','/other/predecessor-evidence')+'hub-package/x.dat',
    '.local/ro-stack/krm-transactions/S6/bundle/predecessor-evidence/other/hub-package/x.dat'])
    assert.equal(isSealedHubPayload(p),false,p);
});

function measuredSeal(args) {
  const copy=fs.copyFileSync,copies=new Map();
  fs.copyFileSync=function(source,target,...rest){
    if(path.resolve(target).startsWith(path.resolve(args.output)+path.sep))
      copies.set(path.basename(target),(copies.get(path.basename(target))||0)+1);
    return copy.call(this,source,target,...rest);
  };
  let result;try{result=sealPredecessorObjects(args);}finally{fs.copyFileSync=copy;}
  assert.ok([...copies.values()].every(n=>n===1));
  const table=result.predecessor_evidence,byHash=new Map(table.objects.map(o=>[o.sha256,o.bytes]));
  assert.equal(copies.size,table.objects.length);
  return {result,stats:{objects:table.objects.length,aliases:table.aliases.length,
    history_rows:result.predecessor.history.length,copy_calls:copies.size,
    object_bytes:table.objects.reduce((n,o)=>n+o.bytes,0),
    alias_referenced_bytes:table.aliases.reduce((n,a)=>n+byHash.get(a.sha256),0)}};
}
async function flatFixture(t) {
  const f=await rolloverFixture();t.after(()=>{try{f.restoreSpec();}finally{
    assert.equal(path.dirname(f.base),fs.realpathSync.native(os.tmpdir()));
    assert.match(path.basename(f.base),/^krm-executor-/);fs.rmSync(f.base,{recursive:true});}});
  const b=f.successorBundle,proof=read(at(f.successorRoot,'preflight.json')),p=proof.predecessor,
    original=read(at(f.oldTx,'bundle/bundle.json')),
    extra=inspectAppliedRolloverHistory(f.root,original,f.oldJournal,f.oldJournal.lease,
      f.oldOpts.bundleSha256,f.oldOpts.transactionId,{testMode:true,objectFormat:true});
  for(const r of extra)if(!p.history.some(x=>x.path===r.path))p.history.push(r);
  const opaque='.local/ro-stack/krm-transactions/'+f.oldOpts.transactionId+'/bundle/hub-package/db/import/map_cache.dat';
  fs.mkdirSync(path.dirname(at(f.root,opaque)),{recursive:true});fs.writeFileSync(at(f.root,opaque),binaryCache());
  p.history.push(reference(f.root,at(f.root,opaque)));
  const legacy=[reference(f.root,at(f.oldTx,'bundle/bundle.json')),reference(f.root,at(f.oldTx,'journal.json'))],
    sealed=measuredSeal({productionRoot:f.root,output:f.successorRoot,predecessor:p,testMode:true});
  Object.assign(b,{schema_version:BUNDLE_V2},sealed.result);
  atomic(at(f.successorRoot,'preflight.json'),proof);b.preflight=reference(f.successorRoot,at(f.successorRoot,'preflight.json'));
  const intermediate=at(f.successorRoot,'predecessor-evidence');
  assert.ok(intermediate.startsWith(f.base+path.sep));fs.rmSync(intermediate,{recursive:true});f.reseal();
  verifyBundle(f.opts.bundleFile,f.opts.bundleSha256,f.root,true);
  for(const r of legacy)assert.equal(hash(at(f.root,r.path)),r.sha256);
  return {...f,firstStats:sealed.stats,legacy};
}

test('v2 two successor generations copy distinct hashes once and recover fully offline',async t=>{
  const f=await flatFixture(t);
  assert.equal((await executeKrm({...f.opts,action:'rollover'})).result,'APPLIED_AWAITING_ACCEPTANCE');
  const id=f.opts.transactionId,tx='.local/ro-stack/krm-transactions/'+id,
    base=at(f.root,tx+'/bundle'),b=read(at(base,'bundle.json')),j=read(at(f.root,tx+'/journal.json')),
    lease=read(at(f.root,KRM_LEASE)),history=[reference(f.root,at(base,'bundle.json')),
      ...inspectAppliedRolloverHistory(f.root,b,j,lease,f.opts.bundleSha256,id,{testMode:true})];
  const p={transaction_id:id,bundle_sha256:f.opts.bundleSha256,history,
    journal:reference(f.root,at(f.root,tx+'/journal.json')),lease:reference(f.root,at(f.root,KRM_LEASE)),
    pending:reference(f.root,at(f.root,KRM_PENDING)),state:reference(f.root,at(f.root,STATE))};
  const output=at(f.base,'second-generation');fs.mkdirSync(output);
  const second=measuredSeal({productionRoot:f.root,output,predecessor:p,testMode:true}),
    next={...b,...second.result,config_mode:'ADOPT'};
  assert.deepEqual(next.predecessor.history.map(r=>({path:r.original_path,sha256:r.sha256})),
    history.map(r=>({path:r.path,sha256:r.sha256.toUpperCase()})));
  assert.ok(second.stats.aliases>second.stats.objects);
  assert.ok(second.stats.alias_referenced_bytes>second.stats.object_bytes);
  for(const r of f.legacy)assert.equal(hash(at(f.root,r.path)),r.sha256);
  const oldManifest=predecessorEvidence(next,output,{path:tx+'/bundle/bundle.json',sha256:p.bundle_sha256}),
    context=verifyPredecessorObjects(next,output),relativeBase=predecessorReferenceBase(context,oldManifest.ref);
  assert.deepEqual(verifyReference(relativeBase,oldManifest.value.manifest),read(at(base,b.manifest.path)));
  assert.throws(()=>verifyReference(relativeBase,{path:'../outside.json',sha256:'A'.repeat(64)}),/KRM_/);
  const rollback=verifyReference(context,next.predecessor.history.find(r=>r.original_path===j.rollback.path)),
    backup=rollback.native_preimages[0],expectedBackup=fs.readFileSync(at(f.root,backup.backup_path));
  // Remove the original temp runtime. The sealed output stays outside that root.
  assert.ok(f.root.startsWith(f.base+path.sep));fs.rmSync(f.root,{recursive:true});
  for(const r of next.predecessor.history)verifyHistoryReference(context,r);
  for(const stage of ['sql-0','assets','config']) {
    const actual={reused_from:{transaction_id:id,bundle_sha256:p.bundle_sha256,receipt:j.stages[stage]}};
    assert.equal(verifyAdoption(next,output,stage,actual).result,'COMPLETE');
  }
  assert.deepEqual(fs.readFileSync(resolveEvidenceFile(context,{path:backup.backup_path,sha256:backup.sha256})),expectedBackup);
  const binary=next.predecessor.history.find(r=>r.original_path.endsWith('/hub-package/db/import/map_cache.dat'));
  assert.equal(verifyHistoryReference(context,binary),null);
  assert.throws(()=>verifyReference(context,{path:tx+'/missing.json',sha256:'A'.repeat(64)}),/KRM_EVIDENCE_ALIAS_NOT_SEALED/);
  console.log('G104_V2_FIXTURE_GROWTH='+JSON.stringify({first:f.firstStats,second:second.stats,
    offline_recovery:'PASS',legacy_source_bytes:'UNCHANGED_BEFORE_OWNED_FIXTURE_CLEANUP',production_capacity:'NOT_MEASURED'}));
});

test('v2 interrupted object sealing cannot publish a success bundle or receipt',async t=>{
  const f=await flatFixture(t),p=read(at(f.successorRoot,'preflight.json')).predecessor,
    output=at(f.base,'interrupted-generation');fs.mkdirSync(output);
  const copy=fs.copyFileSync;let calls=0;
  fs.copyFileSync=function(...args){if(++calls===2)throw Error('ISOLATED_OBJECT_COPY_INTERRUPT');return copy.apply(this,args);};
  try{assert.throws(()=>sealPredecessorObjects({productionRoot:f.root,output,predecessor:p,testMode:true}),
    /ISOLATED_OBJECT_COPY_INTERRUPT/);}finally{fs.copyFileSync=copy;}
  assert.equal(fs.existsSync(at(output,'bundle.json')),false);
  assert.equal(fs.existsSync(at(output,'final-receipt.json')),false);
  for(const r of f.legacy)assert.equal(hash(at(f.root,r.path)),r.sha256);
});

// Third generation over a finalized object-format predecessor whose own nested
// predecessor evidence exists only as aliases behind predecessor-objects/.
// Baseline asset manifest for the fixture's two private rows (contents fixed by krm-executor-fixture).
const assetRow=(relative_path,text)=>({relative_path,size:Buffer.byteLength(text),sha256:krmDigest(Buffer.from(text))});
const priorAssets=()=>({assets:[assetRow('public/ro/created.png','new-image'),assetRow('public/ro/fixture.png','image-new')]});
async function thirdGeneration(t,{bounded=false,adoptWeb=false,assetDelta=false}={}) {
  if(assetDelta){
    const saved=structuredClone(KRM.assets);t.after(()=>{KRM.assets=saved;});
    KRM.assets={...KRM.assets,manifest_sha256:krmDigest(JSON.stringify(priorAssets(),null,2)+'\n')};
  }
  const f=await flatFixture(t);
  assert.equal((await executeKrm({...f.opts,action:'rollover'})).result,'APPLIED_AWAITING_ACCEPTANCE');
  await executeKrm({...f.opts,action:'finalize',...f.acceptance()});
  return sealNextGeneration(f,{bounded,adoptWeb,assetDelta,label:'third'});
}
// Seals the next generation over f's current FINALIZED transaction and points
// f.opts at it. Repeated calls build an N-generation chain in one fixture.
function sealNextGeneration(f,{bounded=false,adoptWeb=false,assetDelta=false,label='third',
  closure=bounded?'ACCEPTED_BASELINE_V1':null}={}) {
  const prevOpts={...f.opts},prevTx=at(f.root,'.local/ro-stack/krm-transactions/'+prevOpts.transactionId),
    previous=read(at(prevTx,'bundle/bundle.json')),journal=read(at(prevTx,'journal.json'));
  assert.equal(previous.schema_version,BUNDLE_V2);
  const nextRoot=at(f.base,label+'-generation'),source=at(f.base,label+'-source');fs.mkdirSync(nextRoot);fs.mkdirSync(source);
  const configPath=previous.config[0].path,launcher=previous.config[1].path;
  for(const p of [configPath,launcher])f.put(source,p,fs.readFileSync(at(f.root,p)));
  const {evidence_closure:_priorClosure,...priorRollover}=KRM.rollover;
  KRM.rollover={...priorRollover,...(closure?{evidence_closure:closure}:{}),config:{...KRM.rollover.config,mode:'ADOPT',source_sha256:hash(at(source,configPath)),
    preimage_sha256:previous.config[0].sha256,sha256:previous.config[0].sha256,launcher_sha256:hash(at(source,launcher))},
    predecessor:{transaction_id:prevOpts.transactionId,bundle_sha256:prevOpts.bundleSha256,
      journal_sha256:hash(at(prevTx,'journal.json')),lease_id:journal.lease.lease_id,release:previous.release,
      terminal:'FINALIZED',final_receipt_sha256:hash(at(prevTx,'final-receipt.json'))}};
  const next=structuredClone(previous),m=read(at(prevTx,'bundle/manifest.json'));
  next.sql_adoption_count=previous.sql.length;delete next.config_launcher_update;
  if(adoptWeb)next.web_mode='ADOPT';
  for(const row of [...next.native,...next.sql,...next.files]) {
    if(!next.sql.includes(row))row.preimage_sha256=hash(at(f.root,row.path));
    f.put(nextRoot,row.source,fs.readFileSync(at(prevTx,'bundle/'+row.source)));
  }
  let added=null;
  if(assetDelta){
    added={path:'public/ro/added.png',source:'payload/public/ro/added.png',source_class:'PRIVATE_ASSET_RELEASE',
      sha256:f.put(nextRoot,'payload/public/ro/added.png','added-image'),preimage_sha256:null};
    next.files.push(added);
    KRM.assets.additional_paths=[...KRM.assets.additional_paths,assetRow(added.path,'added-image')];
  }
  m.candidate_root=source;m.files=next.files.map(r=>({path:r.path,relative_path:r.path,source_class:r.source_class,
    sha256:r.sha256,candidate_sha256:r.sha256,size:fs.statSync(at(nextRoot,r.source)).size,
    ...(r.preimage_sha256===null?{production_preimage:'ABSENT'}:{production_preimage:'PRESENT',production_preimage_sha256:r.preimage_sha256})}));
  if(assetDelta){
    const prior=priorAssets(),candidate={assets:[...prior.assets,assetRow(added.path,'added-image')]
      .sort((a,b)=>a.relative_path<b.relative_path?-1:1)};
    f.put(nextRoot,'assets/previous-manifest.json',JSON.stringify(prior,null,2)+'\n');
    f.put(nextRoot,'assets/candidate-manifest.json',JSON.stringify(candidate,null,2)+'\n');
    next.asset_component={previous:reference(nextRoot,at(nextRoot,'assets/previous-manifest.json')),
      candidate:reference(nextRoot,at(nextRoot,'assets/candidate-manifest.json'))};
    KRM.assets.manifest_sha256=next.asset_component.candidate.sha256.toLowerCase();m.asset_manifest_sha256=KRM.assets.manifest_sha256;
    KRM.rollover={...KRM.rollover,asset_additions:[added.path]};
    next.asset_delta=inspectRolloverAssetDelta(previous.files,next.files,KRM);
  }
  m.file_count=m.files.length;m.total_payload_bytes=m.files.reduce((n,r)=>n+r.size,0);m.manifest_digest=manifestDigest(m);
  const config=prepareRolloverConfig(f.root,source,m,{bundle:previous});
  next.config=config.rows;next.config_mode='ADOPT';next.config_identity_sha256=krmDigest(JSON.stringify(config.rows));
  for(const p of config.payloads)f.put(nextRoot,p.source,p.bytes);
  const terminal={final_receipt:reference(f.root,at(prevTx,'final-receipt.json')),
    closed:reference(f.root,at(prevTx,'closed.json')),lease_released:reference(f.root,at(prevTx,'lease-released.json'))};
  const p={transaction_id:prevOpts.transactionId,bundle_sha256:prevOpts.bundleSha256,...(closure?{evidence_closure:closure}:{}),
    journal:reference(f.root,at(prevTx,'journal.json')),lease:null,pending:null,state:reference(f.root,at(f.root,STATE)),
    history:[reference(f.root,at(prevTx,'bundle/bundle.json')),
      ...inspectAppliedRolloverHistory(f.root,previous,journal,journal.lease,prevOpts.bundleSha256,prevOpts.transactionId,{testMode:true,...(closure?{evidenceClosure:closure}:{})})],
    terminal};
  Object.assign(next,{schema_version:BUNDLE_V2},sealPredecessorObjects({productionRoot:f.root,output:nextRoot,predecessor:p,testMode:true}));
  next.rollback=rolloverRollback({bundle:previous,predecessor:p},m,config,KRM,f.root);
  for(const [name,value,key] of [['manifest.json',m,'manifest'],['baseline.json',read(at(f.root,STATE)),'baseline']]){
    atomic(at(nextRoot,name),value);next[key]=reference(nextRoot,at(nextRoot,name));}
  next.baseline_sha256=next.baseline.sha256;
  const proof=read(at(prevTx,'bundle/'+previous.preflight.path));
  atomic(at(nextRoot,'preflight.json'),{...proof,...(adoptWeb?{web_adoption:{pass:true,mode:'ADOPT',replay:false}}:{}),
    ...(assetDelta?{asset_delta:next.asset_delta,asset_component:next.asset_component}:{}),
    predecessor:p,admission_manifest_sha256:next.manifest.sha256,rollback_plan:next.rollback});
  next.preflight=reference(nextRoot,at(nextRoot,'preflight.json'));
  Object.assign(f.opts,{transactionId:'isolated-'+label+'-generation',bundleFile:at(nextRoot,'bundle.json')});
  atomic(f.opts.bundleFile,next);f.opts.bundleSha256=hash(f.opts.bundleFile);
  verifyBundle(f.opts.bundleFile,f.opts.bundleSha256,f.root,true);
  const nested=next.predecessor.history.filter(r=>r.original_path.startsWith('.local/ro-stack/krm-transactions/'+prevOpts.transactionId+'/bundle/predecessor-evidence/'));
  if(closure==='ACCEPTED_BASELINE_V1')assert.equal(nested.length,0,'accepted baseline must not inherit audit aliases');
  else assert.ok(nested.length>0,'third generation must carry nested alias history');
  for(const r of nested)assert.equal(fs.existsSync(at(f.root,r.original_path)),false,'nested alias must not exist physically');
  return {f,next,prevTx,previous,nested};
}

test('v2 third generation rolls over a finalized object-format predecessor through health and finalize',async t=>{
  const {f,next}=await thirdGeneration(t);
  assert.equal((await executeKrm({...f.opts,action:'rollover'})).result,'APPLIED_AWAITING_ACCEPTANCE');
  assert.equal((await executeKrm({...f.opts,action:'health'})).result,'HEALTH_PASS');
  const done=await executeKrm({...f.opts,action:'finalize',...f.acceptance()});
  assert.equal(done.result,'FINALIZED');
  for(const r of next.predecessor.history.filter(r=>!r.original_path.includes('/bundle/predecessor-evidence/')))
    assert.equal(hash(at(f.root,r.original_path)),r.sha256);
});

test('v2 third generation rejects a changed nested predecessor object before lease and recovers after restore',async t=>{
  const {f,prevTx,nested}=await thirdGeneration(t);
  const object=at(prevTx,'bundle/predecessor-objects/'+nested[0].sha256.toUpperCase()+'.bin'),original=fs.readFileSync(object);
  fs.appendFileSync(object,'!');
  await assert.rejects(executeKrm({...f.opts,action:'rollover'}),/KRM_EVIDENCE_HASH_CHANGED|KRM_PREDECESSOR_HISTORY_CHANGED/);
  assert.equal(fs.existsSync(at(f.root,KRM_LEASE)),false);
  assert.equal(read(at(f.root,STATE)).pending_krm_transaction,null);
  fs.writeFileSync(object,original);
  assert.equal((await executeKrm({...f.opts,action:'rollover'})).result,'APPLIED_AWAITING_ACCEPTANCE');
});

test('accepted baseline seals only current dependencies then rolls over and finalizes offline evidence',async t=>{
  const measured=await measureReads(()=>thirdGeneration(t,{bounded:true})),{f,next}=measured.value;
  console.log('G124_FINITE_SEAL_MEASURED '+JSON.stringify({read_bytes:measured.bytes,read_calls:measured.calls,ms:measured.ms,aliases:next.predecessor_evidence.aliases.length}));
  console.log('G104_ACCEPTED_BASELINE_COUNTS '+JSON.stringify({references:next.predecessor.history.length,
    objects:next.predecessor_evidence.objects.length,bytes:next.predecessor_evidence.objects.reduce((n,r)=>n+r.bytes,0)}));
  assert.equal((await executeKrm({...f.opts,action:'rollover'})).result,'APPLIED_AWAITING_ACCEPTANCE');
  assert.equal((await executeKrm({...f.opts,action:'health'})).result,'HEALTH_PASS');
  assert.equal((await executeKrm({...f.opts,action:'finalize',...f.acceptance()})).result,'FINALIZED');
});

test('accepted baseline ignores unavailable audit objects and unrelated history but rejects required drift',async t=>{
  const {f,next,prevTx,previous}=await thirdGeneration(t,{bounded:true});
  const j=read(at(prevTx,'journal.json')),id=j.transaction_id,bh=j.bundle_sha256;
  const collect=(options={})=>inspectAppliedRolloverHistory(f.root,previous,j,j.lease,bh,id,
    {testMode:true,objectFormat:true,evidenceClosure:'ACCEPTED_BASELINE_V1',...options});
  assert.throws(()=>collect({contract:{...KRM,rollover:{...KRM.rollover,evidence_closure:null}}}),/KRM_ACCEPTED_BASELINE_NOT_BOUND/);
  const expected=collect(),originalRead=fs.readFileSync;let auditReads=0;
  assert.ok(!expected.some(r=>/(^|\/)\.local\/ro-stack\/dashboard\/state\.json$/.test(r.path)),'live Dashboard state is never sealed as baseline history');
  const auditRoot=path.resolve(prevTx,'bundle/predecessor-objects')+path.sep;
  fs.readFileSync=function(file,...args){if(typeof file==='string'&&path.resolve(file).startsWith(auditRoot)){
    auditReads++;throw Error('AUDIT_ANCESTOR_MUST_NOT_BE_READ');}return originalRead.call(this,file,...args);};
  try{
    for(let i=0;i<25;i++)f.put(f.root,'.local/ro-stack/krm-transactions/'+id+'/failures/audit-'+i+'.json','{invalid audit');
    assert.deepEqual(collect(),expected);assert.equal(auditReads,0);
    verifyBundle(f.opts.bundleFile,f.opts.bundleSha256,f.root,true);
  }finally{fs.readFileSync=originalRead;}
  const payload=at(prevTx,'bundle/'+previous.native[0].source),bytes=fs.readFileSync(payload);
  try{fs.appendFileSync(payload,'!');assert.deepEqual(collect(),expected,'finalized install payload is audit-only');}finally{fs.writeFileSync(payload,bytes);}
  const rb=read(at(f.root,j.rollback.path)),row=rb.native_preimages.find(r=>r.backup_path),backup=at(f.root,row.backup_path),saved=fs.readFileSync(backup);
  try{fs.appendFileSync(backup,'!');assert.deepEqual(collect(),expected,'finalized rollback bytes are audit-only');}finally{fs.writeFileSync(backup,saved);}
  const required=at(f.root,j.stages.native.path),stageBytes=fs.readFileSync(required);
  try{fs.appendFileSync(required,'!');assert.throws(collect,/KRM_EVIDENCE_HASH_CHANGED/);}finally{fs.writeFileSync(required,stageBytes);}
  const spec=KRM.rollover.predecessor;
  try{KRM.rollover.predecessor={...spec,final_receipt_sha256:'0'.repeat(64)};assert.throws(collect,/KRM_ACCEPTED_BASELINE_NOT_BOUND/);
    assert.throws(()=>verifyBundle(f.opts.bundleFile,f.opts.bundleSha256,f.root,true),/KRM_ACCEPTED_BASELINE_NOT_BOUND|KRM_TERMINAL/);
  }finally{KRM.rollover.predecessor=spec;}
  const live=next.native[0],livePath=at(f.root,live.path),liveBytes=fs.readFileSync(livePath);
  try{fs.appendFileSync(livePath,'!');await assert.rejects(executeKrm({...f.opts,action:'rollover'}),/CHANGED|DRIFT|MISMATCH/);
    assert.equal(fs.existsSync(at(f.root,KRM_LEASE)),false);
  }finally{fs.writeFileSync(livePath,liveBytes);}
});

test('accepted baseline with asset_delta adopts prior assets, adds only the new row and finalizes',async t=>{
  const {f,next,prevTx}=await thirdGeneration(t,{bounded:true,assetDelta:true});
  assert.deepEqual(next.asset_delta.added.map(r=>r.path),['public/ro/added.png']);
  assert.equal(next.asset_delta.adopted.length,2);
  // The adoption proof binds the accepted baseline; a contract without that
  // closure (the historical executor default) must reject it.
  const j=read(at(prevTx,'journal.json')),actual={reused_from:{transaction_id:j.transaction_id,bundle_sha256:j.bundle_sha256,receipt:j.stages.assets}};
  const base=path.dirname(f.opts.bundleFile);
  verifyAdoption(next,base,'assets',actual,KRM);
  assert.throws(()=>verifyAdoption(next,base,'assets',actual,{...KRM,rollover:{...KRM.rollover,evidence_closure:null}}),/KRM_ACCEPTED_BASELINE_NOT_BOUND/);
  assert.equal(fs.existsSync(at(f.root,'public/ro/added.png')),false);
  assert.equal((await executeKrm({...f.opts,action:'rollover'})).result,'APPLIED_AWAITING_ACCEPTANCE');
  assert.equal(hash(at(f.root,'public/ro/added.png')),hash(at(base,'payload/public/ro/added.png')));
  assert.equal((await executeKrm({...f.opts,action:'health'})).result,'HEALTH_PASS');
  assert.equal((await executeKrm({...f.opts,action:'finalize',...f.acceptance()})).result,'FINALIZED');
});

test('accepted baseline Web adoption retains Dashboard without replay',async t=>{
  const {f}=await thirdGeneration(t,{bounded:true,adoptWeb:true}),calls=f.calls.web,pid=f.runtime.dashboard_pid;
  assert.equal((await executeKrm({...f.opts,action:'rollover'})).result,'APPLIED_AWAITING_ACCEPTANCE');
  assert.equal(f.calls.web,calls);assert.equal(f.runtime.dashboard_pid,pid);
  assert.equal((await executeKrm({...f.opts,action:'health'})).result,'HEALTH_PASS');
  assert.equal((await executeKrm({...f.opts,action:'finalize',...f.acceptance()})).result,'FINALIZED');
});

// R1 guard. Every KRM hash and JSON read goes through fs.readFileSync.
async function measureReads(fn) {
  const original=fs.readFileSync;let bytes=0,calls=0;
  fs.readFileSync=function(...args){const v=original.apply(this,args);
    bytes+=typeof v==='string'?Buffer.byteLength(v):v.length;calls++;return v;};
  const start=process.hrtime.bigint();
  try{const value=await fn();return {value,bytes,calls,ms:Math.round(Number(process.hrtime.bigint()-start)/1e6)};}
  finally{fs.readFileSync=original;}
}
async function generationChain(t,closure,checkpoints) {
  const f=await flatFixture(t),samples=[];
  assert.equal((await executeKrm({...f.opts,action:'rollover'})).result,'APPLIED_AWAITING_ACCEPTANCE');
  await executeKrm({...f.opts,action:'finalize',...f.acceptance()});
  for(let g=1;g<=checkpoints.at(-1);g++) {
    // g FINALIZED generations stand behind the bundle sealed in this step.
    const seal=await measureReads(()=>sealNextGeneration(f,{closure,label:'g'+String(g).padStart(3,'0')}));
    const {next,prevTx}=seal.value,j=read(at(prevTx,'journal.json'));
    const adopt=await measureReads(()=>verifyAdoption(next,path.dirname(f.opts.bundleFile),'sql-0',
      {reused_from:{transaction_id:j.transaction_id,bundle_sha256:j.bundle_sha256,receipt:j.stages['sql-0']}},KRM));
    const admit=await measureReads(()=>executeKrm({...f.opts,action:'rollover'}));
    assert.equal(admit.value.result,'APPLIED_AWAITING_ACCEPTANCE');
    assert.equal((await executeKrm({...f.opts,action:'finalize',...f.acceptance()})).result,'FINALIZED');
    if(checkpoints.includes(g))samples.push({generation:g,references:next.predecessor.history.length,
      objects:next.predecessor_evidence.objects.length,object_bytes:next.predecessor_evidence.objects.reduce((n,o)=>n+o.bytes,0),
      seal_read_bytes:seal.bytes,adoption_read_bytes:adopt.bytes,admission_read_bytes:admit.bytes,
      seal_ms:seal.ms,adoption_ms:adopt.ms,admission_ms:admit.ms});
  }
  console.log('STRUCT_W1_GENERATION_COUNTS '+JSON.stringify({closure,samples}));
  return samples;
}
test('accepted baseline seal, admission and adoption stay flat across 1, 4, 16 and 64 generations',{timeout:30*60*1000},async t=>{
  const samples=await generationChain(t,'ACCEPTED_BASELINE_V1',[1,4,16,64]),at4=samples[1];
  for(const s of samples)assert.equal(s.references,at4.references,'references at generation '+s.generation);
  // Generation 1 starts from the fixture's own successor shape. From 4 on only
  // counter digits in governance JSON may change, never a per-ancestor read.
  for(const s of samples.slice(2))for(const k of ['objects','object_bytes','seal_read_bytes','adoption_read_bytes','admission_read_bytes'])
    assert.ok(s[k]<=at4[k]*1.01,k+' grew at generation '+s.generation+': '+s[k]+' > '+at4[k]);
});
test('a new seal over a FINALIZED predecessor must bind the accepted baseline',()=>{
  const contract=(terminal,evidence_closure)=>({rollover:{predecessor:{terminal},...(evidence_closure===undefined?{}:{evidence_closure})}});
  for(const closure of [undefined,null,'CURRENT_BASELINE_V1'])
    assert.throws(()=>assertNewSealEvidenceClosure(contract('FINALIZED',closure),true),/KRM_NEW_SEAL_ACCEPTED_BASELINE_REQUIRED/);
  assertNewSealEvidenceClosure(contract('FINALIZED','ACCEPTED_BASELINE_V1'),true);
  // No terminal receipt exists for an APPLIED predecessor; its mode is unchanged.
  assertNewSealEvidenceClosure(contract('APPLIED','CURRENT_BASELINE_V1'),true);
  assertNewSealEvidenceClosure(contract('FINALIZED',null),false);
});
// Opt-in measurement of the modes a new seal may no longer choose.
test('old evidence closure modes measured on the same generation fixture',
  {skip:!process.env.KRM_GENERATION_COMPARE,timeout:60*60*1000},async t=>{
  for(const closure of ['CURRENT_BASELINE_V1',null])
    await t.test(String(closure),async tt=>{await generationChain(tt,closure,[1,4,6]);});
});

test('finite accepted baseline keeps closure counts across 1 and 4 ancestors',async t=>{
  const samples=await generationChain(t,'ACCEPTED_BASELINE_V1',[1,4]);
  assert.equal(samples[0].references,samples[1].references);
  assert.equal(samples[0].objects,samples[1].objects);
});
