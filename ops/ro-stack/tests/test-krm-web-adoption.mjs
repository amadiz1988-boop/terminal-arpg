import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import os from 'node:os';
import {executeKrm} from '../krm-release-executor.mjs';
import {rolloverFixture} from './krm-executor-fixture.mjs';
import {KRM} from '../krm-release-identity.mjs';
import {manifestDigest} from '../web-complete-manifest.mjs';
import {sealPredecessorObjects,verifyBundle} from '../krm-release-bundle.mjs';
import {inspectAppliedRolloverHistory} from '../krm-rollover-admission.mjs';
import {at,read,hash,atomic,reference,STATE,BUNDLE_V2,identities,verifyAdoption,
  unchangedWebMatches,verifyKrmFinalReceipt} from '../krm-executor-contract.mjs';
import {KRM_LEASE,KRM_PENDING,verifyKrmRollbackBackups} from '../krm-successor-contract.mjs';
import {batchTimeBudget} from '../krm-deploy-plan.mjs';

const run=(f,action,more={})=>executeKrm({...f.opts,action,...more});
test('thirty-minute budget includes cumulative elapsed and recovery and never admits UNKNOWN or fixture estimates',()=>{
  const target=batchTimeBudget({elapsed_ms:0,remaining_normal_ms:16*60000,recovery_ms:14*60000});
  assert.equal(target.result,'ESTIMATE_FITS');assert.equal(target.required_ms,1800000);assert.equal(target.production_admission,false);
  const retry=batchTimeBudget({elapsed_ms:60001,remaining_normal_ms:16*60000,recovery_ms:14*60000});
  assert.equal(retry.result,'BUDGET_EXCEEDED');assert.equal(retry.deficit_ms,60001);
  for(const v of [undefined,null,-1,NaN,Infinity,0.5,'10'])for(const key of ['elapsed_ms','remaining_normal_ms','recovery_ms']){
    const r=batchTimeBudget({elapsed_ms:0,remaining_normal_ms:0,recovery_ms:0,[key]:v});
    assert.equal(r.result,'BUDGET_UNKNOWN');assert.equal(r.budget_fits,false);assert.deepEqual(r.missing,[key]);
  }
  assert.equal(batchTimeBudget({elapsed_ms:Number.MAX_SAFE_INTEGER,remaining_normal_ms:1,recovery_ms:0}).result,'BUDGET_UNKNOWN');
  console.log('G104_BATCH_BUDGET '+JSON.stringify({target,retry,current:batchTimeBudget({elapsed_ms:0})}));
});
async function prepared(t,{changedWeb=false}={}) {
  const f=await rolloverFixture();t.after(()=>{
    f.restoreSpec();assert.equal(path.dirname(f.base),fs.realpathSync.native(os.tmpdir()));
    assert.match(path.basename(f.base),/^krm-executor-/);fs.rmSync(f.base,{recursive:true});
  });
  await run(f,'rollover');
  const oldId=f.opts.transactionId,oldTx=at(f.root,'.local/ro-stack/krm-transactions/'+oldId),
    old=read(at(oldTx,'bundle/bundle.json')),j=read(at(oldTx,'journal.json')),lease=read(at(f.root,KRM_LEASE)),
    dir=at(f.base,'web-adoption');fs.mkdirSync(dir);
  const b=structuredClone(old);
  for(const r of [...b.native,...b.sql,...b.files,...b.config]){
    const dest=at(dir,r.source);if(!fs.existsSync(dest)){
      fs.mkdirSync(path.dirname(dest),{recursive:true});fs.copyFileSync(at(oldTx,'bundle/'+r.source),dest);
    }
    if(b.native.includes(r)||b.files.includes(r))r.preimage_sha256=hash(at(f.root,r.path));
  }
  delete b.native_mode;delete b.asset_delta;delete b.asset_component;
  b.schema_version=BUNDLE_V2;b.sql_adoption_count=old.sql.length;b.config_mode='ADOPT';
  // Use the same legal legacy predecessor as the existing Native adoption suite.
  // Nested V2 rollover reproduction belongs to G108's separate alias fix.
  const history=inspectAppliedRolloverHistory(f.root,old,j,lease,f.opts.bundleSha256,oldId,{testMode:true});
  const p={transaction_id:oldId,bundle_sha256:f.opts.bundleSha256,
    journal:reference(f.root,at(oldTx,'journal.json')),lease:reference(f.root,at(f.root,KRM_LEASE)),
    pending:reference(f.root,at(f.root,KRM_PENDING)),state:reference(f.root,at(f.root,STATE)),
    history:[reference(f.root,at(oldTx,'bundle/bundle.json')),...history]};
  Object.assign(b,sealPredecessorObjects({productionRoot:f.root,output:dir,predecessor:p,testMode:true}));
  b.rollback={...b.rollback,previous_web_sha:old.release.web_sha,previous_native_sha:old.release.native_sha,
    previous_receipt:p.journal,predecessor_bundle_sha256:p.bundle_sha256,
    native_preimages:b.native.map(({path,preimage_sha256})=>({path,sha256:preimage_sha256})),
    web_preimages:b.files.map(({path,preimage_sha256})=>({path,sha256:preimage_sha256,action:'RESTORE_PREIMAGE'})),
    config_preimages:b.config.map(({path,sha256})=>({path,sha256,action:'RESTORE_PREIMAGE'}))};
  if(changedWeb){const r=b.files.find(r=>r.path.endsWith('/app.js'));fs.appendFileSync(at(dir,r.source),'changed');r.sha256=hash(at(dir,r.source));}
  else b.web_mode='ADOPT';
  const m=read(at(oldTx,'bundle/manifest.json'));m.files=b.files.map(r=>({path:r.path,relative_path:r.path,
    sha256:r.sha256,candidate_sha256:r.sha256,source_class:r.source_class,size:fs.statSync(at(dir,r.source)).size,
    production_preimage:'PRESENT',production_preimage_sha256:r.preimage_sha256}));
  m.total_payload_bytes=m.files.reduce((n,r)=>n+r.size,0);m.manifest_digest=manifestDigest(m);atomic(at(dir,'manifest.json'),m);
  b.manifest=reference(dir,at(dir,'manifest.json'));atomic(at(dir,'baseline.json'),read(at(f.root,STATE)));
  b.baseline=reference(dir,at(dir,'baseline.json'));b.baseline_sha256=b.baseline.sha256;
  const proof={eligible:true,...identities(),entry:'GOVERNED_PREDECESSOR_ROLLOVER',predecessor:p,
    admission_manifest_sha256:b.manifest.sha256,rollback_plan:b.rollback,
    ...(!changedWeb?{web_adoption:{pass:true,mode:'ADOPT',replay:false}}:{})};
  atomic(at(dir,'preflight.json'),proof);b.preflight=reference(dir,at(dir,'preflight.json'));
  const flush=()=>{atomic(at(dir,'bundle.json'),b);f.opts.bundleSha256=hash(at(dir,'bundle.json'));};
  KRM.rollover={...KRM.rollover,config:{...KRM.rollover.config,mode:'ADOPT',
      preimage_sha256:b.config[0].sha256,sha256:b.config[0].sha256,launcher_sha256:b.config[1].sha256},
    predecessor:{...KRM.rollover.predecessor,transaction_id:oldId,bundle_sha256:p.bundle_sha256,
      journal_sha256:p.journal.sha256,journal_revision:j.revision,lease_id:lease.lease_id,release:old.release}};
  Object.assign(f.opts,{transactionId:'isolated-web-adoption',bundleFile:at(dir,'bundle.json')});flush();
  return {...f,dir,b,old,j,p,flush};
}

test('complete unchanged Web representation matches and deltas or unsupported ownership fall back to APPLY',()=>{
  const r={path:'ops/ro-stack/dashboard/a.js',source_class:'GIT_SOURCE',sha256:'A'.repeat(64),preimage_sha256:'A'.repeat(64)},
    b={predecessor:{},release:{web_sha:'a'.repeat(40)},config:[],files:[r]},
    e={release:b.release,config:[],files:[r],chain:null};
  assert.equal(unchangedWebMatches(b,e),true);
  for(const edit of [x=>{x.release.web_sha='b'.repeat(40);},x=>{x.files[0].sha256='B'.repeat(64);},
    x=>{x.files[0].preimage_sha256='B'.repeat(64);},x=>{x.files[0].source_class='GENERATED';},
    x=>{x.files=[];},x=>{x.files.push({...r});},x=>{x.config=[{path:r.path}];},
    x=>{x.removed_files=[{path:'deleted',sha256:null}];},x=>{x.asset_delta={};}]){
    const changed=structuredClone(b);edit(changed);assert.equal(unchangedWebMatches(changed,e),false);
  }
  assert.equal(unchangedWebMatches(b,{...e,chain:{}}),false);
  assert.equal(unchangedWebMatches(b,{...e,receipt_supported:false}),false);
});

test('unchanged Web adopts full receipt through apply resume finalize with zero Web payload operations',async t=>{
  const f=await prepared(t),before={...f.calls},pid=f.runtime.dashboard_pid;
  assert.equal((await run(f,'rollover')).result,'APPLIED_AWAITING_ACCEPTANCE');
  const tx=at(f.root,'.local/ro-stack/krm-transactions/'+f.opts.transactionId),stage=read(at(tx,'stages/web.json'));
  assert.equal(stage.actual.reused_from.transaction_id,f.p.transaction_id);
  assert.equal(f.calls.web,before.web);assert.equal(f.runtime.dashboard_pid,pid);
  assert.equal(f.calls.native,before.native+1,'Native still executes its required stage');
  assert.ok(!fs.existsSync(at(tx,'payload/web')),'no Web intent, write, stop or start transport');
  assert.equal((await run(f,'resume')).result,'APPLIED_AWAITING_ACCEPTANCE');
  assert.equal(f.calls.web,before.web);assert.equal(f.calls.native,before.native+1);
  verifyKrmRollbackBackups(f.root,read(at(tx,'rollback.json')),read(at(tx,'bundle/manifest.json')));
  assert.equal((await run(f,'finalize',f.acceptance())).result,'FINALIZED');
  const final=read(at(tx,'final-receipt.json'));assert.equal(verifyKrmFinalReceipt(final,f.root),true);
  assert.equal((await run(f,'finalize')).result,'ALREADY_FINALIZED');assert.equal(f.calls.web,before.web);
  fs.appendFileSync(at(f.root,'ops/ro-stack/dashboard/app.js'),'next-release');
  assert.equal(verifyKrmFinalReceipt(final,f.root,{currentBytes:false}),true);
});

test('changed Web retains ordinary payload deployment',async t=>{
  const f=await prepared(t,{changedWeb:true}),before=f.calls.web;
  assert.equal((await run(f,'rollover')).result,'APPLIED_AWAITING_ACCEPTANCE');assert.equal(f.calls.web,before+1);
});

for(const [name,edit,pattern]of [
  ['missing proof',f=>{const p=read(at(f.dir,'preflight.json'));delete p.web_adoption;atomic(at(f.dir,'preflight.json'),p);f.b.preflight=reference(f.dir,at(f.dir,'preflight.json'));},/WEB_ADOPTION_PROOF_CHANGED/],
  ['replay proof',f=>{const p=read(at(f.dir,'preflight.json'));p.web_adoption.replay=true;atomic(at(f.dir,'preflight.json'),p);f.b.preflight=reference(f.dir,at(f.dir,'preflight.json'));},/WEB_ADOPTION_PROOF_CHANGED/],
  ['changed Web byte',f=>{const r=f.b.files.find(r=>r.path.endsWith('/app.js'));fs.appendFileSync(at(f.dir,r.source),'!');},/STAGED_BYTES_CHANGED/],
  ['missing manifest row',f=>{f.b.files.splice(f.b.files.findIndex(r=>r.path.endsWith('/app.js')),1);},/WEB_ADOPTION_IDENTITY_CHANGED/],
  ['config boundary',f=>{f.b.config[0].path='foreign-config';},/CONFIG_ADOPTION_CHANGED|WEB_ADOPTION_IDENTITY_CHANGED/],
  ['copied receipt',f=>{const r=f.b.predecessor.history.find(r=>r.original_path.endsWith('/stages/web.json'));fs.appendFileSync(at(f.dir,r.path),' ');},/EVIDENCE_HASH_CHANGED/],
])test('Web adoption rejects '+name+' before lease handoff',async t=>{
  const f=await prepared(t),lease=read(at(f.root,KRM_LEASE)),before={...f.calls};edit(f);f.flush();
  await assert.rejects(run(f,'rollover'),pattern);assert.deepEqual(read(at(f.root,KRM_LEASE)),lease);
  assert.deepEqual(f.calls,before);
});

test('Web adoption resume detects live drift and receipt/fence changes without replay',async t=>{
  const f=await prepared(t);await run(f,'rollover');const before={...f.calls},file=at(f.root,'ops/ro-stack/dashboard/app.js'),bytes=fs.readFileSync(file);
  fs.appendFileSync(file,'!');await assert.rejects(run(f,'resume'),/FILE_STATE_CHANGED/);fs.writeFileSync(file,bytes);
  const stage=read(at(f.root,'.local/ro-stack/krm-transactions/'+f.opts.transactionId+'/stages/web.json')),
    opened=verifyBundle(f.opts.bundleFile,f.opts.bundleSha256,f.root,true),wrong=structuredClone(stage.actual);
  wrong.reused_from.receipt.sha256='F'.repeat(64);
  assert.throws(()=>verifyAdoption(opened.bundle,opened.bundleRoot,'web',wrong),/ADOPTION_IDENTITY_INVALID/);
  const lease=read(at(f.root,KRM_LEASE));atomic(at(f.root,KRM_LEASE),{...lease,fencing_generation:lease.fencing_generation+1});
  await assert.rejects(run(f,'resume'),/FENCE_NOT_OWNED/);assert.deepEqual(f.calls,before);
});

test('Native failure preserves unchanged Web and its exact rollback preimages',async t=>{
  const f=await prepared(t),before=f.calls.web,file=at(f.root,'ops/ro-stack/dashboard/app.js'),sha=hash(file);
  const factory=f.opts.adapterFactory;f.opts.adapterFactory=ctx=>({...factory(ctx),applyNative:async()=>{throw Error('NATIVE_TEST_FAILURE');}});
  await assert.rejects(run(f,'rollover'),/NATIVE_TEST_FAILURE/);assert.equal(f.calls.web,before);assert.equal(hash(file),sha);
  const tx=at(f.root,'.local/ro-stack/krm-transactions/'+f.opts.transactionId);
  verifyKrmRollbackBackups(f.root,read(at(tx,'rollback.json')),read(at(tx,'bundle/manifest.json')));
  assert.ok(!fs.existsSync(at(tx,'payload/web')));
});
