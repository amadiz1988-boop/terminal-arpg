import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import {spawnSync} from 'node:child_process';
import {createHash,randomUUID} from 'node:crypto';
import {fileURLToPath} from 'node:url';
import {setVerifiedDigestMode,registerVerifiedScope,verifiedDigest,flushVerifiedDigests,verifiedDigestStats,cacheDirectory,
  defaultCacheDirectory,secureCacheDirectory,ownerOnlyDirectory,withFullDigests,VERIFIED_DIGEST_SCHEMA} from '../krm-verified-digest-cache.mjs';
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
// Cache directories are never under %TEMP%; tests use ignored tool state in this checkout.
const CACHE_BASE=fileURLToPath(new URL('../../../.local/krm-vdc-test/',import.meta.url));
function cachePath(t){const d=path.join(CACHE_BASE,randomUUID());t.after(()=>fs.rmSync(d,{recursive:true,force:true}));return d;}
const win=process.platform==='win32';
// Cache keys are bundle-relative paths, case-folded only where the file system is (Windows).
const fold=k=>win?k.toLowerCase():k;
const icacls=(dir,...args)=>assert.equal(spawnSync(path.join(process.env.SystemRoot||'C:\\Windows','System32','icacls.exe'),[dir,...args,'/q'],{windowsHide:true}).status,0);
// Breaks the owner-only ACL: an extra reader (Windows: BUILTIN\Users) or group/other bits (POSIX).
const openUp=dir=>win?icacls(dir,'/grant','*S-1-5-32-545:(OI)(CI)R'):fs.chmodSync(dir,0o755);
function poison(cache,match){
  for(const n of fs.readdirSync(cache)){
    const full=path.join(cache,n),x=JSON.parse(fs.readFileSync(full,'utf8'));
    for(const [k,e] of Object.entries(x.entries))if(match(k))e.sha256='A'.repeat(64);
    x.entries_sha256=sha(JSON.stringify(x.entries));fs.writeFileSync(full,JSON.stringify(x));
  }
}
function withCache(t){
  const cache=cachePath(t),old=process.env.KRM_VERIFY_CACHE_DIR;process.env.KRM_VERIFY_CACHE_DIR=cache;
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
  const prod={KRM_VERIFY_CACHE_DIR:path.join(cache,'ghost-island-production','x'),LOCALAPPDATA:CACHE_BASE};
  assert.equal(cacheDirectory(f.root,prod),defaultCacheDirectory(prod));
  assert.equal(cacheDirectory(f.root,{KRM_VERIFY_CACHE_DIR:cache}),cache);
});
test('off mode, unregistered files and KRM_VERIFY_CACHE=off never reuse or persist',t=>{
  const cache=withCache(t),f=sealed(t);
  action(f,'off');assert.equal(fs.existsSync(cache),false);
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
      // Precondition: the cache is on (owner-only directory) and apply recorded this object, so health could reuse it.
      assert.equal(ownerOnlyDirectory(cache),true,'cache directory is owner-only');
      const recorded=fs.readdirSync(cache).flatMap(n=>Object.keys(JSON.parse(fs.readFileSync(path.join(cache,n),'utf8')).entries));
      assert.ok(recorded.includes(fold('predecessor-objects/'+path.basename(object))),'apply recorded the object');
      tamper(object);}}});
  assert.ok(object);
  const h=r.stages.find(s=>s.stage==='health');assert.equal(h.status,'FAIL');
  assert.match(r.failures.find(x=>x.stage==='health').error_code,/HASH_CHANGED|FILE_CHANGED|STAGED_BYTES_CHANGED/);
});
test('the cache directory is created owner-only and checked; a bad ACL or owner turns the cache off',t=>{
  const cache=withCache(t),f=sealed(t);
  assert.equal(setVerifiedDigestMode('record'),'record');assert.equal(ownerOnlyDirectory(cache),true);setVerifiedDigestMode('off');
  action(f,'record');assert.ok(action(f,'reuse').hits>0);
  openUp(cache);assert.equal(ownerOnlyDirectory(cache),false);
  const s=action(f,'reuse');assert.deepEqual([s.mode,s.hits],['off',0],'bad ACL: off, everything hashed');
  // An existing directory is only checked, never repaired.
  assert.equal(secureCacheDirectory(cache,{create:true}),false);assert.equal(ownerOnlyDirectory(cache),false);
  const plain=cachePath(t);fs.mkdirSync(plain,{recursive:true});if(!win)fs.chmodSync(plain,0o755);
  process.env.KRM_VERIFY_CACHE_DIR=plain;assert.equal(setVerifiedDigestMode('reuse'),'off','inherited ACL');
  if(win){
    const other=cachePath(t);process.env.KRM_VERIFY_CACHE_DIR=other;assert.equal(setVerifiedDigestMode('reuse'),'reuse');setVerifiedDigestMode('off');
    icacls(other,'/setowner','*S-1-5-32-544');assert.equal(setVerifiedDigestMode('reuse'),'off','owner is Administrators, not this account');
  }
});
test('one ACL admission per action; changed security still blocks later loads and writes',t=>{
  const cache=withCache(t),f=sealed(t);action(f,'record');
  setVerifiedDigestMode('reuse');openUp(cache);registerVerifiedScope(f.dir,f.bundleSha,f.root);
  verifiedDigest(f.object);assert.equal(verifiedDigestStats().hits,0,'not loaded');setVerifiedDigestMode('off');
  const fresh=withCache(t);setVerifiedDigestMode('record');registerVerifiedScope(f.dir,f.bundleSha,f.root);verifiedDigest(f.object);openUp(fresh);
  assert.deepEqual(flushVerifiedDigests(),[{error:'KRM_VERIFY_CACHE_DIRECTORY_NOT_OWNER_ONLY'}]);assert.deepEqual(fs.readdirSync(fresh),[]);
  assert.equal(verifiedDigestStats().acl_checks,1);
});

test('multiple registered scopes share one ACL admission and the next action checks again',t=>{
  const cache=withCache(t),f=sealed(t),g=sealed(t);
  setVerifiedDigestMode('record');registerVerifiedScope(f.dir,f.bundleSha,f.root);registerVerifiedScope(g.dir,g.bundleSha,g.root);
  verifiedDigest(f.object);verifiedDigest(g.object);
  const writes=flushVerifiedDigests();assert.equal(writes.length,2);assert.ok(writes.every(x=>typeof x==='string'),JSON.stringify(writes));
  assert.equal(fs.readdirSync(cache).length,2);assert.equal(verifiedDigestStats().acl_checks,1);
  setVerifiedDigestMode('reuse');assert.equal(verifiedDigestStats().acl_checks,1);
  registerVerifiedScope(f.dir,f.bundleSha,f.root);registerVerifiedScope(g.dir,g.bundleSha,g.root);
  verifiedDigest(f.object);verifiedDigest(g.object);assert.equal(verifiedDigestStats().hits,2);assert.equal(verifiedDigestStats().misses,0);
});

test('forced full verification ignores a poisoned persistent digest and restores mode afterwards',t=>{
  const cache=withCache(t),f=sealed(t);action(f,'record');poison(cache,()=>true);
  setVerifiedDigestMode('reuse');registerVerifiedScope(f.dir,f.bundleSha,f.root);
  const expected=f.bundle.predecessor_evidence.objects[0].sha256;
  assert.equal(withFullDigests(()=>verifiedDigest(f.object)).sha256,expected);
  assert.throws(()=>withFullDigests(()=>{throw Error('test');}),/test/);
  assert.equal(verifiedDigest(f.object).sha256,'A'.repeat(64));
});
test('%TEMP% is rejected as a cache directory',t=>{
  const f=sealed(t),old=process.env.KRM_VERIFY_CACHE_DIR,tmp=path.join(os.tmpdir(),'krm-vdc-'+randomUUID());
  t.after(()=>{setVerifiedDigestMode('off');fs.rmSync(tmp,{recursive:true,force:true});
    if(old===undefined)delete process.env.KRM_VERIFY_CACHE_DIR;else process.env.KRM_VERIFY_CACHE_DIR=old;});
  assert.equal(cacheDirectory(null,{KRM_VERIFY_CACHE_DIR:tmp}),null);
  const alt=cachePath(t);assert.equal(cacheDirectory(null,{KRM_VERIFY_CACHE_DIR:path.join(alt,'c'),TEMP:alt}),null,'%TEMP% itself');
  assert.equal(cacheDirectory(null,{KRM_VERIFY_CACHE_DIR:path.join(alt,'c'),TMP:alt}),null,'%TMP%');
  assert.equal(defaultCacheDirectory().startsWith(os.tmpdir()),false);
  process.env.KRM_VERIFY_CACHE_DIR=tmp;assert.equal(setVerifiedDigestMode('reuse'),'off');assert.equal(fs.existsSync(tmp),false);
  assert.equal(action(f,'record').mode,'off');assert.equal(fs.existsSync(tmp),false);
});
test('an unreadable cache means a full verify and never changes the outcome',t=>{
  const cache=withCache(t),f=sealed(t);action(f,'record');
  const [file]=fs.readdirSync(cache),full=path.join(cache,file);fs.rmSync(full);fs.mkdirSync(full);
  // Every file is read and hashed once; later lookups in the same action reuse that fresh result.
  const s=action(f,'reuse');assert.deepEqual([s.mode,s.misses],['reuse',4]);
});
test('finalize always rehashes files the release changed; the cache serves only the rest',t=>{
  const cache=withCache(t),f=sealed(t);action(f,'record');poison(cache,()=>true);
  setVerifiedDigestMode('finalize');registerVerifiedScope(f.dir,f.bundleSha,f.root);
  assert.equal(verifiedDigest(f.object).sha256,'A'.repeat(64),'unchanged files may come from the cache');
  assert.equal(verifiedDigest(f.object,{changed:true}).sha256,f.bundle.predecessor_evidence.objects[0].sha256);
  assert.deepEqual([verifiedDigestStats().hits,verifiedDigestStats().changed_full],[1,1]);
  setVerifiedDigestMode('off');setVerifiedDigestMode('reuse');registerVerifiedScope(f.dir,f.bundleSha,f.root);
  assert.equal(verifiedDigest(f.object,{changed:true}).sha256,'A'.repeat(64),'health and acceptance may reuse');
});
test('rehearsal: finalize hashes the changed release files in full even with poisoned cache entries',async t=>{
  const cache=withCache(t);let poisoned=0;
  const r=await runRehearsal({stages:['pin','seal','bind','precheck','admit','continuation','authority','apply','health','browser','acceptance','finalize'],faults:{
    continuation:s=>{s.realDiff=()=>({status:'SKIPPED_TEST'});},
    finalize:s=>{
      const b=JSON.parse(fs.readFileSync(s.f.opts.bundleFile,'utf8'));
      const changed=new Set([...b.native,...b.sql,...b.files,...(b.config||[])].map(x=>fold(x.source)));
      poison(cache,k=>changed.has(k)&&++poisoned);}}});
  assert.ok(poisoned>0,'apply/health recorded the changed files');
  assert.deepEqual(r.failures,[]);assert.equal(r.stages.find(x=>x.stage==='finalize').status,'PASS');
});
