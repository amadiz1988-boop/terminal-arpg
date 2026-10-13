import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import {rolloverFixture} from './krm-executor-fixture.mjs';
import {KRM} from '../krm-release-identity.mjs';
import {executeKrm} from '../krm-release-executor.mjs';
import {verifyBundle,krmCopyPlanSink,sealPredecessorObjects,writeCopySeal} from '../krm-release-bundle.mjs';
import {FiniteArchiveSeal,COPY_SEAL_PLAN} from '../krm-finite-archive.mjs';
import {hash,read,at,reference,STATE,BUNDLE_V2} from '../krm-executor-contract.mjs';
import {inspectAppliedRolloverHistory} from '../krm-rollover-admission.mjs';

// CURRENT_BASELINE_V1 copy mode, temp root only: materialize (production sink,
// predecessor objects, copy_plan, write) -> authority full verify -> v2
// precheck/admit/seal verify -> apply -> health -> acceptance -> finalize.
const CURRENT='CURRENT_BASELINE_V1',limits={objects:8192,references:8192,physical_bytes:1073741824};
const fixtures=[];
test.after(()=>{for(const dir of fixtures)fs.rmSync(dir,{recursive:true,force:true});});

async function copyModeFixture(){
  const f=await rolloverFixture();fixtures.push(f.base);
  try{return copyModeSeal(f);}catch(error){f.restoreSpec();throw error;}
}
function copyModeSeal(f){
  const b=f.successorBundle,dir=f.successorRoot,proof=read(at(dir,'preflight.json'));
  KRM.rollover={...KRM.rollover,evidence_closure:CURRENT,archive_limits:limits,
    predecessor:{...KRM.rollover.predecessor,journal_revision:f.oldJournal.revision}};
  // Same history assembly as inspectRolloverPredecessor for an APPLIED predecessor
  // under CURRENT_BASELINE_V1 (TestMode only relaxes the fixture SQL blob pins).
  const j=f.oldJournal,history=[reference(f.root,at(f.oldTx,'journal.json')),reference(f.root,at(f.oldTx,'bundle/bundle.json')),
    ...inspectAppliedRolloverHistory(f.root,read(at(f.oldTx,'bundle/bundle.json')),j,j.lease,f.oldOpts.bundleSha256,
      f.oldOpts.transactionId,{testMode:true,objectFormat:true,evidenceClosure:CURRENT,contract:KRM}),j.rollback];
  const predecessor={...proof.predecessor,history,evidence_closure:CURRENT};
  // Same sink and write order as constructKrmBundle: every source byte hashed in full.
  const seal=krmCopyPlanSink(null,false,true,CURRENT,KRM.rollover.archive_limits);
  assert.ok(seal instanceof FiniteArchiveSeal);
  seal.value('preflight.json',{...proof,predecessor});
  for(const name of ['manifest.json','baseline.json'])seal.source(name,at(dir,name),hash(at(dir,name)));
  for(const r of [...b.native,...b.sql,...b.files,...b.config])seal.source(r.source,at(dir,r.source),r.sha256);
  const output=path.join(f.base,'sealed-copy');
  const sealed=sealPredecessorObjects({productionRoot:f.root,output,predecessor,testMode:true,archive:seal});
  const bundle={...b,schema_version:BUNDLE_V2,preflight:seal.reference('preflight.json'),
    manifest:seal.reference('manifest.json'),baseline:seal.reference('baseline.json'),...sealed};
  return {f,seal,bundle,output,predecessor,proof};
}
const materialize=x=>{
  const plan=writeCopySeal(x.seal,x.bundle,KRM.rollover.archive_limits,x.output),file=at(x.output,'bundle.json');
  return {plan,file,sha256:hash(file)};
};
const fullVerify=(file,sha,root)=>verifyBundle(file,sha,root,true,undefined,{forceFull:true});

test('CURRENT_BASELINE_V1 copy mode passes materialize through finalize on a temp root',async()=>{
  const x=await copyModeFixture(),{f}=x;
  try{
    // materialize: copy_plan is recorded in the sealed bundle.
    const m=materialize(x),opened=fullVerify(m.file,m.sha256,f.root),plan=opened.bundle.copy_plan;
    assert.equal(plan.schema_version,COPY_SEAL_PLAN);assert.equal(plan.evidence_closure,CURRENT);
    assert.equal(opened.bundle.archive_plan,undefined);assert.deepEqual(plan,m.plan);
    const physical=fs.readdirSync(x.output,{recursive:true,withFileTypes:true}).filter(e=>e.isFile());
    assert.equal(plan.objects,physical.length);assert.equal(plan.references,plan.objects);
    assert.equal(plan.physical_bytes,physical.reduce((n,e)=>n+fs.statSync(path.join(e.parentPath,e.name)).size,0));
    for(const row of plan.files.filter(r=>r.path!=='bundle.json'))assert.equal(hash(at(x.output,row.path)).toUpperCase(),row.sha256);
    // authority prepare: the same forced full check that blocked f21.
    assert.equal(fullVerify(m.file,m.sha256,f.root).bundle.copy_plan.physical_bytes,plan.physical_bytes);
    // v2 precheck/admit/seal: cached verification plus the unchanged baseline gate.
    for(let i=0;i<3;i++)assert.equal(hash(at(f.root,STATE)),verifyBundle(m.file,m.sha256,f.root,true).bundle.baseline_sha256);
    Object.assign(f.opts,{bundleFile:m.file,bundleSha256:m.sha256});
    const applied=await executeKrm({...f.opts,action:'rollover'});
    assert.equal(applied.result,'APPLIED_AWAITING_ACCEPTANCE');
    // The transaction copy keeps the exact recorded write set.
    const tx=at(f.root,'.local/ro-stack/krm-transactions/'+f.opts.transactionId);
    assert.equal(fullVerify(at(tx,'bundle/bundle.json'),m.sha256,f.root).bundle.copy_plan.objects,plan.objects);
    assert.equal((await executeKrm({...f.opts,action:'health'})).result,'HEALTH_PASS');
    const acceptance=f.acceptance();
    assert.equal((await executeKrm({...f.opts,action:'acceptance',...acceptance})).result,'ACCEPTANCE_VERIFIED');
    const finalized=await executeKrm({...f.opts,action:'finalize',...acceptance});
    assert.equal(finalized.result,'FINALIZED');assert.equal(finalized.production_drift,'CLOSED');
    assert.equal(read(at(tx,'final-receipt.json')).bundle.sha256.toUpperCase(),m.sha256.toUpperCase());
  }finally{f.restoreSpec();}
});

test('tampered copy plan or sealed bundle fails closed',async()=>{
  const x=await copyModeFixture(),{f}=x;
  try{
    // Caps are enforced before the first output byte.
    assert.throws(()=>writeCopySeal(x.seal,x.bundle,{...limits,objects:2},x.output),/KRM_FINITE_ARCHIVE_CAP:objects/);
    assert.equal(fs.existsSync(x.output),false);
    const m=materialize(x);let n=0;
    const variant=(edit,re)=>{
      const dir=path.join(f.base,'tamper-'+n++);fs.cpSync(x.output,dir,{recursive:true});
      const file=at(dir,'bundle.json'),b=read(file);edit(b,dir);
      fs.writeFileSync(file,JSON.stringify(b,null,2)+'\n');
      assert.throws(()=>fullVerify(file,hash(file),f.root),re);
    };
    const plan=m.plan,payload=x.bundle.files[0].source;
    variant(b=>{delete b.copy_plan;},/KRM_FINITE_ARCHIVE_PLAN_REQUIRED/);
    variant(b=>{b.archive_plan=b.copy_plan;},/KRM_FINITE_ARCHIVE_PLAN_AMBIGUOUS/);
    variant(b=>{b.copy_plan.evidence_closure='ACCEPTED_BASELINE_V1';},/KRM_FINITE_ARCHIVE_COPY_SCHEMA/);
    variant(b=>{b.copy_plan.schema_version='krm-finite-archive-v1';},/KRM_FINITE_ARCHIVE_COPY_SCHEMA/);
    variant(b=>{b.copy_plan.files=b.copy_plan.files.filter(r=>r.path!==payload);},/KRM_FINITE_ARCHIVE_FILE_CLOSURE/);
    variant(b=>{b.copy_plan.files.find(r=>r.path===payload).sha256='0'.repeat(64);},/KRM_FINITE_ARCHIVE_FILE_CHANGED/);
    variant(b=>{b.copy_plan.physical_bytes+=1;},/KRM_FINITE_ARCHIVE_(TOTALS|FILE_CHANGED)/);
    variant(b=>{b.copy_plan.references+=1;},/KRM_FINITE_ARCHIVE_(TOTALS|FILE_CHANGED)/);
    variant(b=>{b.copy_plan.metadata_reserve_bytes+=1;},/KRM_FINITE_ARCHIVE_(METADATA_RESERVE|FILE_CHANGED)/);
    variant((b,dir)=>{fs.writeFileSync(at(dir,'extra.bin'),'x');},/KRM_FINITE_ARCHIVE_EXTRA_PHYSICAL_FILE/);
    // Same-size payload change keeps the bundle hash but fails the full check.
    variant((b,dir)=>{const p=at(dir,payload),bytes=fs.readFileSync(p);bytes[0]^=1;fs.writeFileSync(p,bytes);},/KRM_/);
    // Unchanged bytes beyond the pinned caps fail at verification too.
    KRM.rollover.archive_limits={...limits,physical_bytes:plan.physical_bytes-1};
    assert.throws(()=>fullVerify(m.file,m.sha256,f.root),/KRM_FINITE_ARCHIVE_CAP:physical_bytes/);
    KRM.rollover.archive_limits=limits;
    assert.ok(fullVerify(m.file,m.sha256,f.root).bundle.copy_plan);
  }finally{f.restoreSpec();}
});
