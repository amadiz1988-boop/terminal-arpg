import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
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
  const f=await rolloverFixture();t.after(f.restoreSpec);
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
