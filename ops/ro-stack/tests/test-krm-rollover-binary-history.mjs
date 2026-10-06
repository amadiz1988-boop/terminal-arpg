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
import {sealPredecessorObjects,verifyBundle} from '../krm-release-bundle.mjs';
import { HUB_FILES,inspectAppliedRolloverHistory,prepareRolloverConfig,rolloverRollback } from '../krm-rollover-admission.mjs';
import { KRM_LEASE,KRM_PENDING } from '../krm-successor-contract.mjs';
import { KRM,krmDigest } from '../krm-release-identity.mjs';
import { manifestDigest } from '../web-complete-manifest.mjs';
import * as executorContract from '../krm-executor-contract.mjs';
import {profileValidation} from '../krm-accelerator-evidence.mjs';
import {assertDashboardCurrentIdentity} from '../krm-launch-ownership.mjs';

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

// Execute the actual post-staging file recheck with the existing isolated byte
// fixture. This component test does not claim correction admission or rollover E2E.
function postStagingFiles(root,oldBundle,effective,bundle) {
  const source=fs.readFileSync(new URL('../krm-rollover.mjs',import.meta.url),'utf8');
  const section=source.slice(source.indexOf('// Recheck after lengthy staging.'));
  const match=section.match(/\n\s*(assertFiles[^\n]+)\r?\n\s*const staged=/);
  assert.ok(match,'actual post-staging file recheck must remain testable');
  return Function('assertFiles','configPreimages','root','oldBundle','effective','bundle',match[1])(
    executorContract.assertFiles,executorContract.configPreimages,root,oldBundle,effective,bundle);
}

for(const drift of [false,true])test('effective config post-staging '+(drift?'rejects genuine byte drift':'accepts corrected bytes over historical config'),t=>{
  const f=tinyHistory(t),relative=path.relative(f.root,f.source).replaceAll('\\','/');
  const historical={path:relative,sha256:f.ref.sha256};
  fs.writeFileSync(f.source,'{"value":2}\n');
  const corrected={path:relative,sha256:hash(f.source)};
  const oldBundle={native:[],config:[historical]},effective={files:[],config:[corrected],chain:null};
  const bundle={config_mode:'ADOPT',config:[corrected]};
  assert.notEqual(historical.sha256,corrected.sha256);
  assert.throws(()=>executorContract.assertFiles(f.root,oldBundle.config),/KRM_FILE_STATE_CHANGED/);
  assert.doesNotThrow(()=>executorContract.assertFiles(f.root,effective.config),
    'the pre-staging effective config gate already accepts these bytes');
  if(drift){
    fs.appendFileSync(f.source,'!');
    assert.throws(()=>postStagingFiles(f.root,oldBundle,effective,bundle),/KRM_FILE_STATE_CHANGED/);
  }else assert.doesNotThrow(()=>postStagingFiles(f.root,oldBundle,effective,bundle));
});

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
  const cost=profileValidation(),copy=fs.copyFileSync;let calls=0;
  fs.copyFileSync=function(...args){if(++calls===2)throw Error('ISOLATED_OBJECT_COPY_INTERRUPT');return copy.apply(this,args);};
  try{assert.throws(()=>cost.measureSync('seal:predecessor-objects',()=>sealPredecessorObjects({productionRoot:f.root,output,predecessor:p,testMode:true})),
    /ISOLATED_OBJECT_COPY_INTERRUPT/);}finally{fs.copyFileSync=copy;}
  assert.equal(fs.existsSync(at(output,'bundle.json')),false);
  assert.equal(fs.existsSync(at(output,'final-receipt.json')),false);
  for(const r of f.legacy)assert.equal(hash(at(f.root,r.path)),r.sha256);
  assert.equal(cost.report().rows[0].status,'FAIL');
  console.log('G104_SEAL_FAILURE_COST='+JSON.stringify(cost.report()));
});

// Third generation over a finalized object-format predecessor whose own nested
// predecessor evidence exists only as aliases behind predecessor-objects/.
async function thirdGeneration(t,{bounded=false,adoptWeb=false,withOwnership=false,existing=null,generation=3,cost=null}={}) {
  const f=existing||await flatFixture(t);
  if(withOwnership) {
    const helper='ops/ro-stack/job-breakaway-launch.ps1',exe=at(f.base,'isolated-node.exe');f.put(f.base,'isolated-node.exe','fixture-node');
    Object.assign(f.successorBundle,{launch_ownership:'krm-start-ownership-v1',executor_tooling:[{path:helper,sha256:'A'.repeat(64)}]});f.reseal();
    const factory=f.opts.adapterFactory;f.opts.adapterFactory=ctx=>{const a=factory(ctx),apply=a.applyPayload;
      return {...a,applyPayload:async phase=>{const result=await apply(phase);if(phase==='web') {
        const proofFile=at(ctx.txRoot,'payload/web/dashboard-start-ownership.json'),payload=read(at(ctx.root,result.receipt.path)),
          service={pid:f.runtime.dashboard_pid,started_at:'2026-10-06T00:00:00Z',account:'fixture',executable_path:exe,
            executable_sha256:hash(exe),parent_pid:8000,in_any_job:false};
        atomic(proofFile,{schema_version:'krm-start-ownership-v1',role:'dashboard',transaction_id:ctx.transactionId,
          lease_id:ctx.lease.lease_id,fencing_generation:ctx.lease.fencing_generation,bundle_sha256:ctx.bundleHash,
          config_identity_sha256:ctx.bundle.config_identity_sha256,services:{dashboard:service},launcher:{
            mechanism:'LOCAL_CIM_WIN32_PROCESS_CREATE',helper_sha256:'A'.repeat(64),caller:{account:'fixture'},
            worker:{pid:7000,account:'fixture',in_any_job:false},child:{pid:8000,account:'fixture',in_any_job:false}}});
        atomic(at(ctx.root,result.receipt.path),{...payload,job_independence:reference(ctx.root,proofFile),runtime_after:{DashboardPid:service.pid}});
        result.receipt=reference(ctx.root,at(ctx.root,result.receipt.path));
      }return result;}};};
  }
  if(!existing){assert.equal((await executeKrm({...f.opts,action:'rollover'})).result,'APPLIED_AWAITING_ACCEPTANCE');
    await executeKrm({...f.opts,action:'finalize',...f.acceptance()});}
  const prevOpts={...f.opts},prevTx=at(f.root,'.local/ro-stack/krm-transactions/'+prevOpts.transactionId),
    previous=read(at(prevTx,'bundle/bundle.json')),journal=read(at(prevTx,'journal.json'));
  assert.equal(previous.schema_version,BUNDLE_V2);
  const nextRoot=at(f.base,'generation-'+generation),source=at(f.base,'source-'+generation);fs.mkdirSync(nextRoot);fs.mkdirSync(source);
  const configPath=previous.config[0].path,launcher=previous.config[1].path;
  for(const p of [configPath,launcher])f.put(source,p,fs.readFileSync(at(f.root,p)));
  KRM.rollover={...KRM.rollover,...(bounded?{evidence_closure:'ACCEPTED_BASELINE_V1'}:{}),config:{...KRM.rollover.config,mode:'ADOPT',source_sha256:hash(at(source,configPath)),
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
  m.candidate_root=source;m.files=next.files.map(r=>({path:r.path,relative_path:r.path,source_class:r.source_class,
    sha256:r.sha256,candidate_sha256:r.sha256,size:fs.statSync(at(nextRoot,r.source)).size,
    production_preimage:'PRESENT',production_preimage_sha256:r.preimage_sha256}));
  m.total_payload_bytes=m.files.reduce((n,r)=>n+r.size,0);m.manifest_digest=manifestDigest(m);
  const config=prepareRolloverConfig(f.root,source,m,{bundle:previous});
  next.config=config.rows;next.config_mode='ADOPT';next.config_identity_sha256=krmDigest(JSON.stringify(config.rows));
  for(const p of config.payloads)f.put(nextRoot,p.source,p.bytes);
  const terminal={final_receipt:reference(f.root,at(prevTx,'final-receipt.json')),
    closed:reference(f.root,at(prevTx,'closed.json')),lease_released:reference(f.root,at(prevTx,'lease-released.json'))};
  const p={transaction_id:prevOpts.transactionId,bundle_sha256:prevOpts.bundleSha256,...(bounded?{evidence_closure:'ACCEPTED_BASELINE_V1'}:{}),
    journal:reference(f.root,at(prevTx,'journal.json')),lease:null,pending:null,state:reference(f.root,at(f.root,STATE)),
    history:[reference(f.root,at(prevTx,'bundle/bundle.json')),
      ...inspectAppliedRolloverHistory(f.root,previous,journal,journal.lease,prevOpts.bundleSha256,prevOpts.transactionId,{testMode:true,...(bounded?{evidenceClosure:'ACCEPTED_BASELINE_V1'}:{})})],
    terminal};
  const seal=()=>sealPredecessorObjects({productionRoot:f.root,output:nextRoot,predecessor:p,testMode:true});
  Object.assign(next,{schema_version:BUNDLE_V2},cost?cost.measureSync('seal:predecessor-objects:g'+generation,seal):seal());
  next.rollback=rolloverRollback({bundle:previous,predecessor:p},m,config,KRM,f.root);
  for(const [name,value,key] of [['manifest.json',m,'manifest'],['baseline.json',read(at(f.root,STATE)),'baseline']]){
    atomic(at(nextRoot,name),value);next[key]=reference(nextRoot,at(nextRoot,name));}
  next.baseline_sha256=next.baseline.sha256;
  const proof=read(at(prevTx,'bundle/'+previous.preflight.path));
  atomic(at(nextRoot,'preflight.json'),{...proof,...(adoptWeb?{web_adoption:{pass:true,mode:'ADOPT',replay:false}}:{}),predecessor:p,admission_manifest_sha256:next.manifest.sha256,rollback_plan:next.rollback});
  next.preflight=reference(nextRoot,at(nextRoot,'preflight.json'));
  Object.assign(f.opts,{transactionId:'isolated-generation-'+generation,bundleFile:at(nextRoot,'bundle.json')});
  atomic(f.opts.bundleFile,next);f.opts.bundleSha256=hash(f.opts.bundleFile);
  verifyBundle(f.opts.bundleFile,f.opts.bundleSha256,f.root,true);
  const nested=next.predecessor.history.filter(r=>r.original_path.startsWith('.local/ro-stack/krm-transactions/'+prevOpts.transactionId+'/bundle/predecessor-evidence/'));
  if(bounded)assert.equal(nested.length,0,'accepted baseline must not inherit audit aliases');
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
  const {f,next}=await thirdGeneration(t,{bounded:true});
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
  const auditRoot=path.resolve(prevTx,'bundle/predecessor-objects')+path.sep;
  fs.readFileSync=function(file,...args){if(typeof file==='string'&&path.resolve(file).startsWith(auditRoot)){
    auditReads++;throw Error('AUDIT_ANCESTOR_MUST_NOT_BE_READ');}return originalRead.call(this,file,...args);};
  try{
    for(let i=0;i<25;i++)f.put(f.root,'.local/ro-stack/krm-transactions/'+id+'/failures/audit-'+i+'.json','{invalid audit');
    assert.deepEqual(collect(),expected);assert.equal(auditReads,0);
    verifyBundle(f.opts.bundleFile,f.opts.bundleSha256,f.root,true);
  }finally{fs.readFileSync=originalRead;}
  const payload=at(prevTx,'bundle/'+previous.native[0].source),bytes=fs.readFileSync(payload);
  try{fs.appendFileSync(payload,'!');assert.throws(collect,/KRM_OFFLINE_CLOSURE_HASH_CHANGED/);}finally{fs.writeFileSync(payload,bytes);}
  const rb=read(at(f.root,j.rollback.path)),row=rb.native_preimages.find(r=>r.backup_path),backup=at(f.root,row.backup_path),saved=fs.readFileSync(backup);
  try{fs.appendFileSync(backup,'!');assert.throws(collect,/KRM_OFFLINE_CLOSURE_HASH_CHANGED/);}finally{fs.writeFileSync(backup,saved);}
  const spec=KRM.rollover.predecessor;
  try{KRM.rollover.predecessor={...spec,final_receipt_sha256:'0'.repeat(64)};assert.throws(collect,/KRM_ACCEPTED_BASELINE_NOT_BOUND/);
    assert.throws(()=>verifyBundle(f.opts.bundleFile,f.opts.bundleSha256,f.root,true),/KRM_ACCEPTED_BASELINE_NOT_BOUND|KRM_TERMINAL/);
  }finally{KRM.rollover.predecessor=spec;}
  const live=next.native[0],livePath=at(f.root,live.path),liveBytes=fs.readFileSync(livePath);
  try{fs.appendFileSync(livePath,'!');await assert.rejects(executeKrm({...f.opts,action:'rollover'}),/CHANGED|DRIFT|MISMATCH/);
    assert.equal(fs.existsSync(at(f.root,KRM_LEASE)),false);
  }finally{fs.writeFileSync(livePath,liveBytes);}
});

test('accepted baseline Web adoption retains Dashboard without replay',async t=>{
  const {f}=await thirdGeneration(t,{bounded:true,adoptWeb:true}),calls=f.calls.web,pid=f.runtime.dashboard_pid;
  assert.equal((await executeKrm({...f.opts,action:'rollover'})).result,'APPLIED_AWAITING_ACCEPTANCE');
  assert.equal(f.calls.web,calls);assert.equal(f.runtime.dashboard_pid,pid);
  assert.equal((await executeKrm({...f.opts,action:'health'})).result,'HEALTH_PASS');
  assert.equal((await executeKrm({...f.opts,action:'finalize',...f.acceptance()})).result,'FINALIZED');
});

test('accepted baseline consecutive Web adoption preserves original start proof and current binding without ancestor reads',async t=>{
  const started=performance.now(),cost=profileValidation();
  const {f}=await cost.measure('prepare:g3',()=>thirdGeneration(t,{bounded:true,adoptWeb:true,withOwnership:true,cost})),calls=f.calls.web,pid=f.runtime.dashboard_pid;
  await cost.measure('apply:g3',()=>executeKrm({...f.opts,action:'rollover',validationProfile:cost}));
  const stage=read(at(f.root,'.local/ro-stack/krm-transactions/'+f.opts.transactionId+'/stages/web.json'));
  {
    // g3 is the first accepted-baseline Web ADOPT: verifyCompleted has no current
    // binding and Production runs the live check on the inherited proof. Testing
    // skips that live call, so resolve the exact proof it would read here.
    const tx3=at(f.root,'.local/ro-stack/krm-transactions/'+f.opts.transactionId),b3=read(at(tx3,'bundle/bundle.json'));
    const first=structuredClone(stage.actual);delete first.current_ownership;
    const inherited=verifyAdoption(b3,at(tx3,'bundle'),'web',first,KRM);
    for(const ownership of [inherited.web_ownership,{ref:inherited.web_ownership.ref}]){
      const ref=executorContract.adoptedWebOwnershipReference(f.root,ownership),file=at(f.root,ref.path);
      if(!ownership.file&&!fs.existsSync(file))continue; // original live path is optional in the fixture
      assert.equal(hash(file).toUpperCase(),ref.sha256.toUpperCase());
      assert.ok(Number.isSafeInteger(JSON.parse(fs.readFileSync(file,'utf8')).services?.dashboard?.pid));
    }
    for(const bad of [undefined,{},{ref:{original_path:'../escape',sha256:'0'.repeat(64)}}])
      assert.throws(()=>executorContract.adoptedWebOwnershipReference(f.root,bad),/KRM_ADOPTED_WEB_OWNERSHIP_REQUIRED/);
  }
  assert.equal(stage.actual.current_ownership.mode,'ADOPT');
  assert.notEqual(stage.actual.current_ownership.original_start.transactionId,f.opts.transactionId);
  const tx=at(f.root,'.local/ro-stack/krm-transactions/'+f.opts.transactionId),bundle=read(at(tx,'bundle/bundle.json')),
    j=read(at(tx,'journal.json')),load=ref=>({value:verifyReference(f.root,ref),file:at(f.root,ref.path)}),
    verify=r=>executorContract.verifyWebAdoptionObservation(bundle,f.opts.transactionId,f.opts.bundleSha256,j.lease,r,load);
  const direct=verify(stage),expected=direct.web_ownership.value.services.dashboard;
  assert.equal(assertDashboardCurrentIdentity(direct.web_ownership.value,expected,f.runtime),true);
  for(const edit of [r=>{r.actual.current_ownership.fencing_generation++;},r=>{r.actual.current_ownership.transaction_id='foreign';},
    r=>{r.actual.current_ownership.original_start.transactionId='foreign';},r=>{r.actual.current_ownership.original_start.bundle.launch_ownership=null;}]) {
    const wrong=structuredClone(stage);edit(wrong);assert.throws(()=>verify(wrong),/KRM_(WEB_ADOPTION|START_OWNERSHIP)/);
  }
  assert.throws(()=>assertDashboardCurrentIdentity(direct.web_ownership.value,{...expected,started_at:'2026-10-06T00:00:01Z'},f.runtime),
    /CURRENT_DASHBOARD_IDENTITY/);
  await cost.measure('finalize:g3',()=>executeKrm({...f.opts,action:'finalize',...f.acceptance(),validationProfile:cost}));
  const fourth=await cost.measure('prepare:g4',()=>thirdGeneration(t,{bounded:true,adoptWeb:true,existing:f,generation:4,cost}));
  const original=fs.readFileSync,ancestor=path.resolve(fourth.prevTx,'bundle/predecessor-objects')+path.sep;
  fs.readFileSync=function(file,...args){if(typeof file==='string'&&path.resolve(file).startsWith(ancestor))throw Error('ANCESTOR_READ_FORBIDDEN');
    return original.call(this,file,...args);};
  try {
    assert.equal((await cost.measure('apply:g4',()=>executeKrm({...f.opts,action:'rollover',validationProfile:cost}))).result,'APPLIED_AWAITING_ACCEPTANCE');
    assert.equal((await cost.measure('health:g4',()=>executeKrm({...f.opts,action:'health',validationProfile:cost}))).result,'HEALTH_PASS');
    assert.equal((await cost.measure('finalize:g4',()=>executeKrm({...f.opts,action:'finalize',...f.acceptance(),validationProfile:cost}))).result,'FINALIZED');
  }finally{fs.readFileSync=original;}
  assert.equal(f.calls.web,calls);assert.equal(f.runtime.dashboard_pid,pid);
  for(const operation of ['seal:predecessor-objects:g3','seal:predecessor-objects:g4','apply:g4','health:g4','finalize:g4'])
    assert.ok(cost.report().rows.some(r=>r.operation===operation&&r.status==='PASS'));
  console.log('G104_COMPLETE_FIXTURE_COST='+JSON.stringify({...cost.report(),scope:'ISOLATED_PREDECESSOR_OBJECT_SEAL_AND_EXECUTOR_NOT_FULL_RELEASE_PRODUCER'}));
  console.log('G104_WEB_ADOPTION_FIXED_FIXTURE '+JSON.stringify({elapsed_ms:performance.now()-started,web_payload_replays:f.calls.web-calls,
    references:fourth.next.predecessor.history.length,production_admission:false}));
});
