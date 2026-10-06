import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import os from 'node:os';
import { once } from 'node:events';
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
  const count=fn=>{const readBytes=fs.readFileSync;let reads=0;fs.readFileSync=function(file,...args){
    if(typeof file==='string'&&copies.includes(path.resolve(file)))reads++;return readBytes.call(this,file,...args);};
    try{fn();return reads;}finally{fs.readFileSync=readBytes;}};
  const legacy=count(()=>inspectAppliedRolloverHistory(x.f.root,x.b,x.j,x.lease,x.bundleHash,x.id,{testMode:true,objectFormat:true}));
  const scoped=count(()=>currentHistory(x));assert.ok(scoped<legacy,'same content is parsed once within one inspection');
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
  const x=await appliedHub(t),preflight=at(x.base,x.b.preflight.path),before=collectorReads(x);let after=before;
  if(process.env.G104_COLLECTOR_PROBE==='paired') {
    const emit=(phase,r)=>{fs.writeFileSync(process.env.G104_COLLECTOR_PROBE_EVIDENCE+'.'+phase+'.json',JSON.stringify(r,null,2)+'\n',{flag:'wx'});
      console.log('G104_PROBE_'+phase.toUpperCase()+'='+JSON.stringify({read_calls:r.read_calls,bytes:r.bytes,elapsed_ms:r.elapsed_ms,reference_count:r.refs.length,fixture_root:x.f.base}));};
    emit('before',before);assert.equal(before.reads.filter(r=>r.path===preflight).length,3,'two immediate hashes plus JSON read');process.stdin.resume();
    try {await once(process.stdin,'data',{signal:t.signal});} finally {process.stdin.pause();}
    const {inspectAppliedRolloverHistory:inspect}=await import(new URL('../krm-rollover-admission.mjs?g104-after='+Date.now(),import.meta.url));
    x.inspect=(over={})=>inspect(x.f.root,over.b??x.b,over.j??x.j,over.lease??x.lease,over.bundleHash??x.bundleHash,over.id??x.id,{testMode:true});
    after=collectorReads(x);assert.deepEqual(after.refs,before.refs);assert.ok(after.read_calls<before.read_calls && after.bytes<before.bytes);
    emit('after',after);
  }
  assert.equal(after.reads.filter(r=>r.path===preflight).length,2,'one hash plus unchanged governance JSON read');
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
async function thirdGeneration(t) {
  const f=await flatFixture(t);
  assert.equal((await executeKrm({...f.opts,action:'rollover'})).result,'APPLIED_AWAITING_ACCEPTANCE');
  await executeKrm({...f.opts,action:'finalize',...f.acceptance()});
  const prevOpts={...f.opts},prevTx=at(f.root,'.local/ro-stack/krm-transactions/'+prevOpts.transactionId),
    previous=read(at(prevTx,'bundle/bundle.json')),journal=read(at(prevTx,'journal.json'));
  assert.equal(previous.schema_version,BUNDLE_V2);
  const nextRoot=at(f.base,'third-generation'),source=at(f.base,'third-source');fs.mkdirSync(nextRoot);fs.mkdirSync(source);
  const configPath=previous.config[0].path,launcher=previous.config[1].path;
  for(const p of [configPath,launcher])f.put(source,p,fs.readFileSync(at(f.root,p)));
  KRM.rollover={...KRM.rollover,config:{...KRM.rollover.config,mode:'ADOPT',source_sha256:hash(at(source,configPath)),
    preimage_sha256:previous.config[0].sha256,sha256:previous.config[0].sha256,launcher_sha256:hash(at(source,launcher))},
    predecessor:{transaction_id:prevOpts.transactionId,bundle_sha256:prevOpts.bundleSha256,
      journal_sha256:hash(at(prevTx,'journal.json')),lease_id:journal.lease.lease_id,release:previous.release,
      terminal:'FINALIZED',final_receipt_sha256:hash(at(prevTx,'final-receipt.json'))}};
  const next=structuredClone(previous),m=read(at(prevTx,'bundle/manifest.json'));
  next.sql_adoption_count=previous.sql.length;delete next.config_launcher_update;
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
  const p={transaction_id:prevOpts.transactionId,bundle_sha256:prevOpts.bundleSha256,
    journal:reference(f.root,at(prevTx,'journal.json')),lease:null,pending:null,state:reference(f.root,at(f.root,STATE)),
    history:[reference(f.root,at(prevTx,'bundle/bundle.json')),
      ...inspectAppliedRolloverHistory(f.root,previous,journal,journal.lease,prevOpts.bundleSha256,prevOpts.transactionId,{testMode:true})],
    terminal};
  Object.assign(next,{schema_version:BUNDLE_V2},sealPredecessorObjects({productionRoot:f.root,output:nextRoot,predecessor:p,testMode:true}));
  next.rollback=rolloverRollback({bundle:previous,predecessor:p},m,config,KRM,f.root);
  for(const [name,value,key] of [['manifest.json',m,'manifest'],['baseline.json',read(at(f.root,STATE)),'baseline']]){
    atomic(at(nextRoot,name),value);next[key]=reference(nextRoot,at(nextRoot,name));}
  next.baseline_sha256=next.baseline.sha256;
  const proof=read(at(prevTx,'bundle/'+previous.preflight.path));
  atomic(at(nextRoot,'preflight.json'),{...proof,predecessor:p,admission_manifest_sha256:next.manifest.sha256,rollback_plan:next.rollback});
  next.preflight=reference(nextRoot,at(nextRoot,'preflight.json'));
  Object.assign(f.opts,{transactionId:'isolated-third-generation',bundleFile:at(nextRoot,'bundle.json')});
  atomic(f.opts.bundleFile,next);f.opts.bundleSha256=hash(f.opts.bundleFile);
  verifyBundle(f.opts.bundleFile,f.opts.bundleSha256,f.root,true);
  const nested=next.predecessor.history.filter(r=>r.original_path.startsWith('.local/ro-stack/krm-transactions/'+prevOpts.transactionId+'/bundle/predecessor-evidence/'));
  assert.ok(nested.length>0,'third generation must carry nested alias history');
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
