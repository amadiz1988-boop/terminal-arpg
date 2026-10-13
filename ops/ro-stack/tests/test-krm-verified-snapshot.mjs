// G8L-183: per-process verify-once-then-diff of sealed predecessor evidence, the
// synchronous-run path guard memo and the unmanaged-file report. Every tamper
// (modify, replace, delete, add, link swap) of a production or sealed file must
// still be caught.
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import {createHash,randomBytes} from 'node:crypto';
import {verifyPredecessorObjects,resolveEvidenceFile,at} from '../krm-executor-contract.mjs';
import {setVerifiedSnapshot,verifiedSnapshotStats,withFullVerification,reuseSealedHistory} from '../krm-verified-snapshot.mjs';
import {boundedPath} from '../legacy-production-baseline.mjs';
import {unmanagedFiles} from '../krm-unmanaged-files.mjs';
import {runRehearsal} from '../krm-rehearsal.mjs';

const sha=b=>createHash('sha256').update(b).digest('hex').toUpperCase();
function fixture(n=6){
  const root=fs.realpathSync.native(fs.mkdtempSync(path.join(os.tmpdir(),'krm-snapshot-')));
  const dir=path.join(root,'.local/ro-stack/krm-transactions/TX_SNAPSHOT/bundle'),objects=[],aliases=[],history=[];
  fs.mkdirSync(path.join(dir,'predecessor-objects'),{recursive:true});
  for(let i=0;i<n;i++){
    const bytes=randomBytes(512),h=sha(bytes),p='predecessor-objects/'+h+'.bin',original='.local/ro-stack/krm-transactions/OLD_TX/payload/web/'+i+'.bin';
    fs.writeFileSync(path.join(dir,p),bytes);objects.push({path:p,sha256:h,bytes:512});
    aliases.push({path:original,sha256:h});history.push({path:p,sha256:h,original_path:original});
  }
  const bundle={schema_version:'krm-admitted-bundle-v2',predecessor:{history,journal:null,lease:null,pending:null,state:null},
    predecessor_evidence:{schema_version:'krm-predecessor-objects-v2',objects,aliases}};
  return {root,dir,bundle,file:i=>path.join(dir,objects[i].path),cleanup:()=>fs.rmSync(root,{recursive:true,force:true})};
}
const stage=(f)=>{const ctx=verifyPredecessorObjects(f.bundle,f.dir);
  return reuseSealedHistory(ctx,f.bundle.predecessor.history,ref=>resolveEvidenceFile(ctx,ref),at);};
// Same size, original mtime restored: only ctime/file id can tell.
function modifyInPlace(file){const st=fs.statSync(file),b=fs.readFileSync(file);b[0]^=1;fs.writeFileSync(file,b);fs.utimesSync(file,st.atime,st.mtime);}
function replace(file){const st=fs.statSync(file),b=fs.readFileSync(file);b[b.length-1]^=1;fs.unlinkSync(file);fs.writeFileSync(file,b);fs.utimesSync(file,st.atime,st.mtime);}

test('first check in a process is full, later checks are a diff that returns the same context',()=>{
  const f=fixture();setVerifiedSnapshot(true);
  try{
    const a=verifyPredecessorObjects(f.bundle,f.dir);stage(f);stage(f);
    const b=verifyPredecessorObjects(f.bundle,f.dir);
    assert.equal(a,b);
    const s=verifiedSnapshotStats();assert.equal(s.full,1);assert.ok(s.diff>=3);assert.equal(s.history_full,1);assert.equal(s.history_reused,1);
  }finally{setVerifiedSnapshot(false);f.cleanup();}
});

for(const [name,tamper] of [['modified in place (same size, mtime restored)',modifyInPlace],['replaced by a new file (same size, mtime restored)',replace],
  ['deleted',file=>fs.unlinkSync(file)]]){
  test('sealed object '+name+' after the first check is caught by the next check in the same process',()=>{
    const f=fixture();setVerifiedSnapshot(true);
    try{
      stage(f);tamper(f.file(2));
      assert.throws(()=>stage(f),/KRM_EVIDENCE_HASH_CHANGED/);
      assert.ok(verifiedSnapshotStats().changed>=1);
    }finally{setVerifiedSnapshot(false);f.cleanup();}
  });
}

test('an object directory swapped for a junction to the same files is rejected by the reparse guard',async()=>{
  const f=fixture();setVerifiedSnapshot(true);
  try{
    stage(f);
    const objects=path.join(f.dir,'predecessor-objects'),moved=path.join(f.root,'moved-objects');
    fs.renameSync(objects,moved);fs.symlinkSync(moved,objects,'junction');
    await new Promise(r=>setImmediate(r));
    assert.throws(()=>stage(f),/BASELINE_REPARSE_PATH/);
  }finally{setVerifiedSnapshot(false);f.cleanup();}
});

test('the forced full pass and the off switch never reuse',()=>{
  const f=fixture();
  try{
    setVerifiedSnapshot(true);stage(f);
    withFullVerification(()=>{stage(f);stage(f);});
    assert.equal(verifiedSnapshotStats().diff,0);
    modifyInPlace(f.file(0));
    assert.throws(()=>withFullVerification(()=>stage(f)),/KRM_EVIDENCE_HASH_CHANGED/);
    process.env.KRM_VERIFY_SNAPSHOT='off';
    assert.equal(setVerifiedSnapshot(true),false);
    assert.throws(()=>stage(f),/KRM_EVIDENCE_HASH_CHANGED/);
  }finally{delete process.env.KRM_VERIFY_SNAPSHOT;setVerifiedSnapshot(false);f.cleanup();}
});

test('path guard memo: a link created after a synchronous run is rejected on the next run',async()=>{
  const root=fs.realpathSync.native(fs.mkdtempSync(path.join(os.tmpdir(),'krm-guard-')));
  try{
    fs.mkdirSync(path.join(root,'a/b'),{recursive:true});fs.writeFileSync(path.join(root,'a/b/f.txt'),'x');
    assert.equal(boundedPath(root,'a/b/f.txt'),path.join(root,'a','b','f.txt'));
    assert.equal(boundedPath(root,'a/missing/deeper/f.txt'),path.join(root,'a','missing','deeper','f.txt'));
    await new Promise(r=>setImmediate(r));
    fs.renameSync(path.join(root,'a/b'),path.join(root,'real-b'));fs.symlinkSync(path.join(root,'real-b'),path.join(root,'a/b'),'junction');
    assert.throws(()=>boundedPath(root,'a/b/f.txt'),/BASELINE_REPARSE_PATH/);
  }finally{fs.rmSync(root,{recursive:true,force:true});}
});

test('unmanaged files: an added file and an added link next to managed files are listed, managed rows are not',()=>{
  const root=fs.realpathSync.native(fs.mkdtempSync(path.join(os.tmpdir(),'krm-unmanaged-')));
  try{
    fs.mkdirSync(path.join(root,'web/sub'),{recursive:true});
    for(const p of ['web/a.js','web/b.css','web/sub/c.html'])fs.writeFileSync(path.join(root,p),'x');
    const bundle={files:[{path:'web/a.js'},{path:'web/B.css'},{path:'web/sub/c.html'}]};
    assert.deepEqual(unmanagedFiles(root,bundle),{count:0,directories:2,sample:[]});
    fs.writeFileSync(path.join(root,'web/added.js'),'y');
    const r=unmanagedFiles(root,bundle);assert.equal(r.count,1);assert.deepEqual(r.sample,['web/added.js']);
  }finally{fs.rmSync(root,{recursive:true,force:true});}
});

// Production files through the real executor health on the HP60-shaped rehearsal.
async function healthAfter(kind){
  let result,target;
  const tamper=s=>{
    const b=JSON.parse(fs.readFileSync(s.f.opts.bundleFile,'utf8'));
    if(kind==='sealed object'){
      const dir=path.join(s.f.root,'.local/ro-stack/krm-transactions',s.f.opts.transactionId,'bundle');
      target=b.predecessor_evidence.objects[0].path;modifyInPlace(path.join(dir,target));return;}
    const row=b.files.find(r=>/\.(js|css|html)$/.test(r.path));target=row.path;const file=path.join(s.f.root,row.path);
    if(kind==='modify')modifyInPlace(file);
    if(kind==='replace')replace(file);
    if(kind==='delete')fs.unlinkSync(file);
    if(kind==='add'){target=path.posix.dirname(row.path)+'/g183-added.js';fs.writeFileSync(path.join(s.f.root,target),'console.log(1)\n');}
  };
  const r=await runRehearsal({stages:['pin','pin_facts','seal','bind','continuation','authority','precheck','admit','apply','health'],
    faults:{continuation:s=>{s.realDiff=()=>({status:'SKIPPED_TEST'});},health:async s=>{
      tamper(s);const {executeKrm}=await import('../krm-release-executor.mjs');
      try{result=await executeKrm({...s.f.opts,action:'health',releaseFile:s.release.file,releaseSha256:s.release.sha256,isolatedAuthority:s.isolated});}
      catch(e){result={error:e.message};}}}});
  assert.equal(r.stages.find(x=>x.stage==='apply').status,'PASS');
  return {result,target,stage:r.stages.find(x=>x.stage==='health').status};
}
for(const kind of ['modify','replace','delete']){
  test('production file '+kind+' after apply: health fails',async()=>{
    const {result,target,stage}=await healthAfter(kind);
    assert.equal(stage,'FAIL');assert.equal(result.error,'KRM_FILE_STATE_CHANGED:'+target);
  });
}
test('production file add after apply: health lists it as unmanaged',async()=>{
  const {result,target}=await healthAfter('add');
  assert.equal(result.result,'HEALTH_PASS');assert.ok(result.unmanaged_files.count>=1);assert.ok(result.unmanaged_files.sample.includes(target));
});
test('sealed predecessor object modified after apply: health fails',async()=>{
  const {result,stage}=await healthAfter('sealed object');
  assert.equal(stage,'FAIL');assert.equal(result.error,'KRM_EVIDENCE_HASH_CHANGED');
});
