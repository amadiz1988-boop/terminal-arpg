import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import {createHash} from 'node:crypto';
import {setVerifiedDigestMode,registerVerifiedScope,verifiedDigest,flushVerifiedDigests,verifiedDigestStats,cacheDirectory,
  VERIFIED_DIGEST_SCHEMA} from '../krm-verified-digest-cache.mjs';
import {verifyPredecessorObjects,resolveEvidenceFile} from '../krm-executor-contract.mjs';
import {runRehearsal} from '../krm-rehearsal.mjs';

const sha=b=>createHash('sha256').update(b).digest('hex').toUpperCase();
const BUNDLE='.local/ro-stack/krm-transactions/TX_CACHE/bundle',T=1700000000;
function temp(t,name){const d=fs.realpathSync.native(fs.mkdtempSync(path.join(os.tmpdir(),name)));t.after(()=>fs.rmSync(d,{recursive:true,force:true}));return d;}
// A sealed predecessor-object table, the shape verifyAdoption re-verifies per stage.
function sealed(t,n=4){
  const root=temp(t,'krm-vdc-root-'),dir=path.join(root,BUNDLE),objects=[],aliases=[],history=[];
  fs.mkdirSync(path.join(dir,'predecessor-objects'),{recursive:true});
  for(let i=0;i<n;i++){
    const bytes=Buffer.from('object-'+i+'-'.repeat(64)),h=sha(bytes),p='predecessor-objects/'+h+'.bin',original='.local/ro-stack/krm-transactions/OLD/payload/web/'+i+'.bin';
    fs.writeFileSync(path.join(dir,p),bytes);fs.utimesSync(path.join(dir,p),T,T);objects.push({path:p,sha256:h,bytes:bytes.length});
    aliases.push({path:original,sha256:h});history.push({path:p,sha256:h,original_path:original});
  }
  const bundle={schema_version:'krm-admitted-bundle-v2',predecessor:{history,journal:null,lease:null,pending:null,state:null},
    predecessor_evidence:{schema_version:'krm-predecessor-objects-v2',objects,aliases}};
  fs.writeFileSync(path.join(dir,'bundle.json'),JSON.stringify(bundle));
  return {root,dir,bundle,bundleSha:sha(fs.readFileSync(path.join(dir,'bundle.json'))),object:path.join(dir,objects[0].path)};
}
function withCache(t){
  const cache=temp(t,'krm-vdc-cache-'),old=process.env.KRM_VERIFY_CACHE_DIR;process.env.KRM_VERIFY_CACHE_DIR=cache;
  t.after(()=>{setVerifiedDigestMode('off');if(old===undefined)delete process.env.KRM_VERIFY_CACHE_DIR;else process.env.KRM_VERIFY_CACHE_DIR=old;});
  return cache;
}
// One executor process: register after the bundle digest matched, verify, flush.
function action(f,mode){
  setVerifiedDigestMode(mode);registerVerifiedScope(f.dir,f.bundleSha,f.root);
  try{const ctx=verifyPredecessorObjects(f.bundle,f.dir);for(const r of f.bundle.predecessor.history)resolveEvidenceFile(ctx,r);
    return verifiedDigestStats();}
  finally{flushVerifiedDigests();setVerifiedDigestMode('off');}
}
// Same size, same file id, the exact original mtime restored: only content (and ctime) changes.
function tamper(file){
  const big=()=>fs.statSync(file,{bigint:true});fs.utimesSync(file,T,T);const s=big(),b=fs.readFileSync(file);b[0]^=1;
  fs.writeFileSync(file,b);fs.utimesSync(file,T,T);const x=big();
  assert.deepEqual([x.size,x.mtimeNs,x.ino,x.dev],[s.size,s.mtimeNs,s.ino,s.dev]);
}

test('a later process reuses a stat-bound digest and keeps every comparison',t=>{
  withCache(t);const f=sealed(t);
  assert.deepEqual([action(f,'record').hits,action(f,'record').hits],[0,0]);
  const s=action(f,'reuse');assert.equal(s.misses,0);assert.ok(s.hits>=8);
});
test('a production file changed after caching is detected even with its mtime restored',t=>{
  withCache(t);const f=sealed(t);action(f,'record');assert.ok(action(f,'reuse').hits>0);
  tamper(f.object);
  assert.throws(()=>action(f,'reuse'),/KRM_EVIDENCE_HASH_CHANGED/);
  setVerifiedDigestMode('reuse');registerVerifiedScope(f.dir,f.bundleSha,f.root);
  assert.notEqual(verifiedDigest(f.object).sha256,f.bundle.predecessor_evidence.objects[0].sha256);
});
test('a replaced file (new file id, same bytes length and mtime) is rehashed',t=>{
  withCache(t);const f=sealed(t);action(f,'record');
  const copy=f.object+'.new',b=fs.readFileSync(f.object);b[1]^=1;
  fs.writeFileSync(copy,b);fs.utimesSync(copy,T,T);fs.rmSync(f.object);fs.renameSync(copy,f.object);
  assert.throws(()=>action(f,'reuse'),/KRM_EVIDENCE_HASH_CHANGED/);
});
test('bundle digest, tool fingerprint and a corrupt cache each mean a full rehash',t=>{
  const cache=withCache(t),f=sealed(t);action(f,'record');
  const [file]=fs.readdirSync(cache),full=path.join(cache,file),x=JSON.parse(fs.readFileSync(full,'utf8'));
  assert.equal(x.schema_version,VERIFIED_DIGEST_SCHEMA);assert.equal(x.bundle_sha256,f.bundleSha);assert.match(x.tool_fingerprint,/^[A-F0-9]{64}$/);
  const entry=Object.values(x.entries)[0];for(const k of ['size','mtime_ns','ctime_ns','birthtime_ns','ino','dev','sha256'])assert.ok(entry[k],k);
  setVerifiedDigestMode('reuse');registerVerifiedScope(f.dir,'0'.repeat(64),f.root);
  verifiedDigest(f.object);assert.equal(verifiedDigestStats().hits,0,'other bundle digest');setVerifiedDigestMode('off');
  const rewrite=m=>{const y=structuredClone(x);m(y);fs.writeFileSync(full,JSON.stringify(y));};
  rewrite(y=>{y.tool_fingerprint='F'.repeat(64);});assert.equal(action(f,'reuse').misses,4,'tool fingerprint');
  action(f,'record');rewrite(y=>{Object.values(y.entries)[0].sha256='A'.repeat(64);});assert.equal(action(f,'reuse').misses,4,'entries hash');
  fs.writeFileSync(full,'{not json');assert.equal(action(f,'reuse').misses,4,'corrupt');
});
test('cache writes are atomic, live in tool state and never in the production root',t=>{
  const cache=withCache(t),f=sealed(t);action(f,'record');
  assert.deepEqual(fs.readdirSync(cache).filter(n=>n.endsWith('.tmp')),[]);assert.equal(fs.readdirSync(cache).length,1);
  assert.equal(fs.readdirSync(f.root).includes('krm-verified-digests'),false);
  assert.equal(cacheDirectory(f.root,{KRM_VERIFY_CACHE_DIR:path.join(f.root,'.local','cache')}),null);
  assert.equal(cacheDirectory(f.root,{KRM_VERIFY_CACHE_DIR:path.join(cache,'ghost-island-production','x')}),
    path.join(os.tmpdir(),'krm-verified-digests'));
  assert.equal(cacheDirectory(f.root,{KRM_VERIFY_CACHE_DIR:cache}),cache);
});
test('off mode, unregistered files and KRM_VERIFY_CACHE=off never reuse or persist',t=>{
  const cache=withCache(t),f=sealed(t);
  action(f,'off');assert.deepEqual(fs.readdirSync(cache),[]);
  setVerifiedDigestMode('reuse');const outside=path.join(f.root,'loose.bin');fs.writeFileSync(outside,'x');
  verifiedDigest(outside);verifiedDigest(outside);assert.deepEqual([verifiedDigestStats().hits,verifiedDigestStats().uncached],[0,2]);
  setVerifiedDigestMode('off');process.env.KRM_VERIFY_CACHE='off';t.after(()=>{delete process.env.KRM_VERIFY_CACHE;});
  assert.equal(setVerifiedDigestMode('reuse'),'off');
});
test('rehearsal: a sealed object tampered after apply recorded it fails health',async t=>{
  const cache=withCache(t);let object;
  const r=await runRehearsal({stages:['pin','seal','bind','precheck','admit','continuation','authority','apply','health'],faults:{
    continuation:s=>{s.realDiff=()=>({status:'SKIPPED_TEST'});},
    health:s=>{
      const objects=path.join(s.f.root,'.local/ro-stack/krm-transactions',s.f.opts.transactionId,'bundle/predecessor-objects');
      object=path.join(objects,fs.readdirSync(objects).sort()[0]);
      const recorded=fs.readdirSync(cache).flatMap(n=>Object.keys(JSON.parse(fs.readFileSync(path.join(cache,n),'utf8')).entries));
      assert.ok(recorded.includes('predecessor-objects/'+path.basename(object).toLowerCase()),'apply recorded the object');
      tamper(object);}}});
  assert.ok(object);
  const h=r.stages.find(s=>s.stage==='health');assert.equal(h.status,'FAIL');
  assert.match(r.failures.find(x=>x.stage==='health').error_code,/HASH_CHANGED|FILE_CHANGED|STAGED_BYTES_CHANGED/);
});
