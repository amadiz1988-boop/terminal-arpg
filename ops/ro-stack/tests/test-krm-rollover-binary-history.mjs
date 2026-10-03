import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import os from 'node:os';
import { once } from 'node:events';
import zlib from 'node:zlib';
import { executeKrm } from '../krm-release-executor.mjs';
import { rolloverFixture } from './krm-executor-fixture.mjs';
import { at,read,hash,atomic,reference,verifyReference,verifyHistoryReference,isSealedHubPayload } from '../krm-executor-contract.mjs';
import { HUB_FILES,inspectAppliedRolloverHistory } from '../krm-rollover-admission.mjs';
import { KRM_LEASE } from '../krm-successor-contract.mjs';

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
