import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import os from 'node:os';
import { executeKrm } from '../krm-release-executor.mjs';
import { rolloverFixture } from './krm-executor-fixture.mjs';
import { KRM,krmDigest,loadKrmSealBinding } from '../krm-release-identity.mjs';
import {precheckKrmRelease} from '../krm-release-precheck.mjs';
import {sealReleaseData,RELEASE_SCHEMA,EXECUTOR_SCHEMA} from '../krm-release-data.mjs';
import { manifestDigest } from '../web-complete-manifest.mjs';
import { at,read,hash,atomic,reference,identities,STATE,verifyKrmFinalReceipt,predecessorNativeRecovery,assertAdoptedNativeCurrent } from '../krm-executor-contract.mjs';
import { inspectAppliedRolloverHistory } from '../krm-rollover-admission.mjs';
import { KRM_LEASE,KRM_PENDING } from '../krm-successor-contract.mjs';

const names=['login','char','map'];
const run=(f,action,more={})=>executeKrm({...f.opts,action,...more});

async function prepared(t,{completed=false}={}) {
  const f=await rolloverFixture();t.after(()=>{try{f.restoreSpec();}finally{
    assert.equal(path.dirname(f.base),fs.realpathSync.native(os.tmpdir()));assert.match(path.basename(f.base),/^krm-executor-/);
    fs.rmSync(f.base,{recursive:true});
  }});
  if(completed){
    const prior=f.opts.adapterFactory;
    const snapshot=()=>{
      f.runtime.processes=Object.fromEntries(names.map(n=>[n,{pid:f.runtime.pids[n],executable_path:path.join(f.root,'.local/ro-stack/rathena',n+'-server.exe'),started_at:'2026-10-11T14:29:00.000Z'}]));
      f.runtime.native_port_owners=Object.fromEntries(names.map(n=>[n,[f.runtime.pids[n]]]));
      f.runtime.procdump_receipt={runtimeGenerationId:'fixture-completed-native-generation'};
    };
    snapshot();f.opts.adapterFactory=ctx=>({...prior(ctx),applyNative:async()=>{
      const actual=await prior(ctx).applyNative();snapshot();return {...actual,transaction_id:ctx.transactionId,lease_id:ctx.lease.lease_id,runtime_after:structuredClone(f.runtime)};
    }});
  }
  await run(f,'rollover');
  if(completed)return f;
  const prior=f.opts.adapterFactory;
  Object.assign(f.runtime,{pass:false,counts:{login:0,char:0,map:0},pids:{},processes:{},
    native_port_owners:{login:[],char:[],map:[]},launcher_pids:[],lifecycle_lock_present:false,
    procdump_process_identity:{PROCESS_IDENTITY_MATCH:'NO'}});
  f.opts.adapterFactory=ctx=>({...prior(ctx),recoveryProbe:async()=>true,recoverRuntime:async()=>{
    const pids={login:101,char:102,map:103};
    Object.assign(f.runtime,{pass:true,counts:{login:1,char:1,map:1},pids,
      processes:Object.fromEntries(names.map(n=>[n,{pid:pids[n],
        executable_path:path.join(f.root,'.local/ro-stack/rathena',n+'-server.exe'),
        started_at:'2026-09-28T09:00:00.000Z'}])),
      native_port_owners:Object.fromEntries(names.map(n=>[n,[pids[n]]])),
      procdump_process_identity:{PROCESS_IDENTITY_MATCH:'YES'}});
  }});
  assert.equal((await run(f,'recover-runtime')).result,'RECOVERED');
  f.opts.adapterFactory=prior;
  return f;
}

function successor(f,{completed=false}={}) {
  const oldId=f.opts.transactionId,oldTx=at(f.root,'.local/ro-stack/krm-transactions/'+oldId);
  const oldJournal=read(at(oldTx,'journal.json')),oldBundle=read(at(oldTx,'bundle/bundle.json'));
  if(!completed)assert.equal(oldJournal.revision,10);
  const dir=at(f.base,'native-adoption');fs.cpSync(at(oldTx,'bundle'),dir,{recursive:true});
  const b=structuredClone(oldBundle),lease=read(at(f.root,KRM_LEASE));
  const original={journal:reference(f.root,at(oldTx,'journal.json')),
    lease:reference(f.root,at(f.root,KRM_LEASE)),pending:reference(f.root,at(f.root,KRM_PENDING)),
    state:reference(f.root,at(f.root,STATE))};
  const history=[reference(f.root,at(oldTx,'bundle/bundle.json')),
    ...inspectAppliedRolloverHistory(f.root,oldBundle,oldJournal,lease,
      f.opts.bundleSha256,oldId,{testMode:true,...(completed?{evidenceClosure:'CURRENT_BASELINE_V1'}:{})})];
  const seal=r=>{const dest='predecessor-evidence/'+r.path,target=at(dir,dest);
    fs.mkdirSync(path.dirname(target),{recursive:true});fs.copyFileSync(at(f.root,r.source_path||r.path),target);
    return {path:dest,sha256:r.sha256,original_path:r.path};};
  const p={transaction_id:oldId,bundle_sha256:f.opts.bundleSha256,...(completed?{evidence_closure:'CURRENT_BASELINE_V1'}:{}),
    ...Object.fromEntries(Object.entries(original).map(([k,v])=>[k,seal(v)])),history:history.map(seal)};
  b.predecessor=p;b.sql_adoption_count=oldBundle.sql.length;b.config_mode='ADOPT';b.native_mode='ADOPT';
  for(const r of b.native)r.preimage_sha256=r.sha256;
  b.config_identity_sha256=krmDigest(JSON.stringify(b.config));
  for(const r of b.files)r.preimage_sha256=hash(at(f.root,r.path));
  const app=b.files.find(r=>r.path==='ops/ro-stack/dashboard/app.js');
  fs.writeFileSync(at(dir,app.source),'next-web-only');app.sha256=hash(at(dir,app.source));
  const manifest=read(at(dir,'manifest.json'));
  manifest.files=b.files.map(r=>({path:r.path,relative_path:r.path,sha256:r.sha256,candidate_sha256:r.sha256,
    source_class:r.source_class,size:fs.statSync(at(dir,r.source)).size,production_preimage:'PRESENT',
    production_preimage_sha256:r.preimage_sha256}));
  manifest.total_payload_bytes=manifest.files.reduce((n,r)=>n+r.size,0);
  manifest.manifest_digest=manifestDigest(manifest);atomic(at(dir,'manifest.json'),manifest);
  b.manifest=reference(dir,at(dir,'manifest.json'));
  atomic(at(dir,'baseline.json'),read(at(f.root,STATE)));
  b.baseline=reference(dir,at(dir,'baseline.json'));b.baseline_sha256=b.baseline.sha256;
  b.rollback={...b.rollback,previous_web_sha:oldBundle.release.web_sha,previous_native_sha:oldBundle.release.native_sha,
    previous_receipt:original.journal,predecessor_bundle_sha256:p.bundle_sha256,
    native_preimages:b.native.map(({path,preimage_sha256})=>({path,sha256:preimage_sha256})),
    web_preimages:b.files.map(({path,preimage_sha256})=>({path,sha256:preimage_sha256,action:'RESTORE_PREIMAGE'})),
    config_preimages:b.config.map(({path,sha256})=>({path,sha256,action:'RESTORE_PREIMAGE'}))};
  const proof={eligible:true,...identities(),entry:'GOVERNED_PREDECESSOR_ROLLOVER',predecessor:{...original,history,...(completed?{evidence_closure:'CURRENT_BASELINE_V1'}:{})},
    native_adoption:{pass:true},admission_manifest_sha256:b.manifest.sha256,rollback_plan:b.rollback};
  atomic(at(dir,'preflight.json'),proof);b.preflight=reference(dir,at(dir,'preflight.json'));
  atomic(at(dir,'bundle.json'),b);
  KRM.rollover={...KRM.rollover,...(completed?{evidence_closure:'CURRENT_BASELINE_V1'}:{}),native_mode:'ADOPT',config:{...KRM.rollover.config,mode:'ADOPT',
      preimage_sha256:b.config[0].sha256,sha256:b.config[0].sha256,
      launcher_sha256:b.config[1].sha256},
    predecessor:{...KRM.rollover.predecessor,transaction_id:oldId,bundle_sha256:p.bundle_sha256,
      journal_sha256:original.journal.sha256,lease_id:lease.lease_id,release:oldBundle.release}};
  Object.assign(f.opts,{transactionId:'isolated-native-adoption',bundleFile:at(dir,'bundle.json'),
    bundleSha256:hash(at(dir,'bundle.json'))});
  return {dir,b,oldTx,save:()=>{atomic(at(dir,'bundle.json'),b);f.opts.bundleSha256=hash(at(dir,'bundle.json'));}};
}

test('completed APPLIED Native stage adopts without recovery or Native lifecycle through finalize',async t=>{
  const f=await prepared(t,{completed:true}),x=successor(f,{completed:true}),before=structuredClone(f.calls),runtime=structuredClone(f.runtime);
  assert.equal(fs.existsSync(at(x.oldTx,'operational-recovery')),false);
  const inherited=predecessorNativeRecovery(x.b,x.dir);
  assert.equal(inherited.attempt,null);assert.equal(inherited.generation.original_path,read(at(x.oldTx,'journal.json')).stages.native.path);
  assert.equal(inherited.value.runtime_generation_id,runtime.procdump_receipt.runtimeGenerationId);
  assert.equal((await run(f,'rollover')).result,'APPLIED_AWAITING_ACCEPTANCE');
  assert.equal((await run(f,'resume')).result,'APPLIED_AWAITING_ACCEPTANCE');
  assert.equal((await run(f,'finalize',f.acceptance())).result,'FINALIZED');
  const tx=at(f.root,'.local/ro-stack/krm-transactions/'+f.opts.transactionId),final=read(at(tx,'final-receipt.json'));
  assert.equal(verifyKrmFinalReceipt(final,f.root),true);
  assert.equal(f.calls.native,before.native);assert.equal(f.calls.stop,before.stop);assert.equal(f.calls.start,before.start);
  assert.deepEqual(f.calls.sql,before.sql);assert.equal(f.calls.assets,before.assets);assert.equal(f.calls.web,before.web+1);
  assert.deepEqual(f.runtime.pids,runtime.pids);assert.deepEqual(f.runtime.processes,runtime.processes);
  assert.equal(fs.existsSync(at(x.oldTx,'operational-recovery')),false);
  assert.equal(final.runtime_generation.sha256,inherited.generation.sha256);
});

test('completed APPLIED precheck reuses stage generation without recovery files',async t=>{
  const f=await prepared(t,{completed:true}),x=successor(f,{completed:true}),proof=read(at(x.dir,'preflight.json')),old=read(at(x.oldTx,'bundle/bundle.json'));
  const manifest=read(at(x.dir,'manifest.json'));manifest.candidate_root=x.dir;atomic(at(x.dir,'manifest.json'),manifest);
  const config=KRM.rollover.config;config.source_sha256=config.sha256;
  const source=at(x.dir,config.path);fs.mkdirSync(path.dirname(source),{recursive:true});fs.copyFileSync(at(f.root,config.path),source);
  const baseline={bundle:old,predecessor:{...proof.predecessor,evidence_closure:'CURRENT_BASELINE_V1',transaction_id:x.b.predecessor.transaction_id,bundle_sha256:x.b.predecessor.bundle_sha256},state:read(at(f.root,STATE)),stateHash:hash(at(f.root,STATE))};
  const adapters={baseline:()=>baseline,web:()=>({PRESTAGE_COMPLETE:true}),build:()=>({}),nativeSource:()=>({}),tooling:()=>({}),capabilities:()=>({pass:true}),sql:()=>({pass:true}),runtime:()=>structuredClone(f.runtime)};
  const result=await precheckKrmRelease({manifestPath:at(x.dir,'manifest.json'),productionRoot:f.root,nativeRoot:f.base,owner:KRM.owner,rollover:true,testMode:true,testAdapters:adapters});
  assert.equal(result.native_adoption?.pass,true,JSON.stringify(result.errors));
  assert.equal(result.native_adoption.generation.path,read(at(x.oldTx,'journal.json')).stages.native.path);
});

test('completed APPLIED producer binding admits only unchanged Native ADOPT',async t=>{
  const f=await prepared(t,{completed:true}),x=successor(f,{completed:true}),contract=structuredClone(KRM),j=read(at(x.oldTx,'journal.json'));
  const put=(name,value)=>{const file=at(f.base,name);atomic(file,value);return file;};
  const manifest={...read(at(x.dir,'manifest.json')),web_git_sha:contract.web.accepted_source_sha,candidate_commit:contract.web.accepted_source_sha,
    candidate_native_commit:contract.native.accepted_source_sha,asset_git_sha:contract.assets.git_sha,asset_release:contract.assets.release_tag,
    asset_package_sha256:contract.assets.package_sha256,asset_manifest_sha256:contract.assets.manifest_sha256};
  const build={native_git_sha:contract.native.accepted_source_sha,canonical_repository:contract.native.repository,
    canonical_branch:contract.native.release_ref.slice(11),native_build:contract.native_build,
    artifacts:x.b.native.map(r=>({path:r.path.slice('.local/ro-stack/rathena/'.length),sha256:r.sha256})),config_artifacts:[]};
  const pred={product:{deploy_id:'FINAL_PRODUCT',fence:j.lease.fencing_generation-1,receipt_sha256:'8'.repeat(64),inventory_sha256:'9'.repeat(64),
    native_sha:'7'.repeat(40),asset_sha:contract.assets.git_sha},transaction:{transaction_id:x.b.predecessor.transaction_id,fence:j.lease.fencing_generation,
    revision:j.revision,status:'APPLIED',receipt_sha256:x.b.predecessor.journal.sha256}};
  const inventory=[...manifest.files.map(({path,sha256,size,source_class})=>({path,sha256,size,source_class})),
    ...x.b.native.map(r=>({path:r.path,sha256:r.sha256,size:fs.statSync(at(x.dir,r.source)).size,source_class:'NATIVE_BINARY'}))];
  const release=sealReleaseData({schema_version:RELEASE_SCHEMA,release_id:'APPLIED_ADOPT_BINDING',owner_task_id:contract.owner,kind:'NATIVE_SUCCESSOR',
    executor:{schema_version:EXECUTOR_SCHEMA,sha256:'1'.repeat(64),adapter:'canonical-krm-native'},
    sources:Object.fromEntries(['web','native','assets'].map(k=>[k,{repository:k==='assets'?'https://github.com/'+contract.assets.repository+'.git':contract[k].repository,
      ref:contract[k].release_ref,sha:k==='assets'?contract.assets.git_sha:contract[k].accepted_source_sha}])),predecessor:pred,inventory,
    changes:inventory.map(r=>({path:r.path,operation:'REPLACE',before_sha256:'2'.repeat(64),after_sha256:r.sha256})),
    private_assets:{manifest_sha256:contract.assets.manifest_sha256,package_sha256:contract.assets.package_sha256,
      required_paths:inventory.filter(r=>r.source_class==='PRIVATE_ASSET_RELEASE').map(r=>r.path)},
    database:{policy:'RETAIN',schema_before:'3'.repeat(64),schema_after:'3'.repeat(64),old_code_compatible:true,automatic_destructive_rollback:false},
    acceptance:{profile:'player-web-controls-v1',required_gates:['health','desktop','mobile']}});
  const manifestPath=put('binding-manifest.json',manifest),buildReceipt=put('binding-build.json',build),releaseFile=put('binding-release.json',release);
  contract.binding={manifest_sha256:hash(manifestPath),native_build_sha256:hash(buildReceipt),predecessor:pred,release_manifest_digest:release.digest};
  Object.assign(contract.rollover.predecessor,{terminal:'APPLIED',owner_task_id:contract.owner,journal_revision:j.revision});
  contract.rollover.evidence_closure='CURRENT_BASELINE_V1';
  const contractFile=put('binding-contract.json',contract),inputs={contractFile,contractSha256:hash(contractFile),releaseFile,releaseSha256:hash(releaseFile),
    manifestPath,manifestSha256:hash(manifestPath),buildReceipt,buildSha256:hash(buildReceipt),owner:contract.owner};
  assert.equal(loadKrmSealBinding(inputs).contract.rollover.native_mode,'ADOPT');
  contract.rollover.predecessor.release.native_sha='4'.repeat(40);put('binding-contract.json',contract);inputs.contractSha256=hash(contractFile);
  assert.throws(()=>loadKrmSealBinding(inputs),/KRM_SEAL_BINDING_PREDECESSOR/);
});

for(const [name,key,mutate]of [
  ['journal status','journal',j=>{j.status='READY';}],
  ['lease identity','lease',l=>{l.lease_id='wrong';}],
  ['stage transaction','stage',r=>{r.transaction_id='wrong';}],
  ['stage fence','stage',r=>{r.fencing_generation++;}],
  ['stage source','stage',r=>{r.actual.artifacts[0].sha256='1'.repeat(64);}],
  ['stage generation','stage',r=>{delete r.actual.runtime_after.procdump_receipt;}],
  ['pending fence','pending',p=>{p.fencing_generation++;}],
])test('completed APPLIED adoption rejects '+name,async t=>{
  const f=await prepared(t,{completed:true}),x=successor(f,{completed:true});
  const j=read(at(x.dir,x.b.predecessor.journal.path));
  const ref=key==='stage'?x.b.predecessor.history.find(r=>r.original_path===j.stages.native.path):x.b.predecessor[key];
  const file=at(x.dir,ref.path),v=read(file);mutate(v);atomic(file,v);ref.sha256=hash(file);
  if(key==='stage'){j.stages.native.sha256=ref.sha256;atomic(at(x.dir,x.b.predecessor.journal.path),j);x.b.predecessor.journal.sha256=hash(at(x.dir,x.b.predecessor.journal.path));}
  assert.throws(()=>predecessorNativeRecovery(x.b,x.dir),/KRM_.*(?:INVALID|CHANGED)/);
});

for(const [name,mutate]of [
  ['PID',f=>{f.runtime.pids.map++;f.runtime.processes.map.pid=f.runtime.pids.map;f.runtime.native_port_owners.map=[f.runtime.pids.map];}],
  ['generation',f=>{f.runtime.procdump_receipt.runtimeGenerationId='different';}],
  ['binary',f=>fs.appendFileSync(at(f.root,'.local/ro-stack/rathena/map-server.exe'),'drift')],
])test('completed APPLIED adoption rejects live '+name+' before handoff',async t=>{
  const f=await prepared(t,{completed:true});successor(f,{completed:true});const calls=structuredClone(f.calls),lease=read(at(f.root,KRM_LEASE));mutate(f);
  await assert.rejects(run(f,'rollover'),/CHANGED|GENERATION/);assert.deepEqual(read(at(f.root,KRM_LEASE)),lease);
  assert.equal(f.calls.native,calls.native);assert.equal(f.calls.stop,calls.stop);assert.equal(f.calls.start,calls.start);
});

test('unchanged Native adopts recovered generation without stop or start through resume and finalize',async t=>{
  const f=await prepared(t),{oldTx}=successor(f),before={...f.calls};
  const result=await run(f,'rollover');assert.equal(result.result,'APPLIED_AWAITING_ACCEPTANCE');
  assert.equal(f.calls.native,before.native);assert.equal(f.calls.stop,before.stop);
  assert.equal(f.calls.start,before.start);
  const tx=at(f.root,'.local/ro-stack/krm-transactions/'+f.opts.transactionId);
  const stage=read(at(tx,'stages/native.json'));
  assert.equal(stage.actual.recovery.generation.sha256,hash(at(oldTx,'operational-recovery/generation.json')));
  assert.equal((await run(f,'resume')).result,'APPLIED_AWAITING_ACCEPTANCE');
  assert.equal(f.calls.native,before.native);
  assert.equal((await run(f,'finalize',f.acceptance())).result,'FINALIZED');
  const final=read(at(tx,'final-receipt.json'));
  assert.equal(final.runtime_generation.sha256,stage.actual.recovery.generation.sha256);
  assert.equal(verifyKrmFinalReceipt(final,f.root),true);
  assert.equal((await run(f,'finalize')).result,'ALREADY_FINALIZED');
  assert.equal(f.calls.native,before.native);assert.equal(f.calls.stop,before.stop);
  assert.equal(f.calls.start,before.start);
  fs.appendFileSync(at(f.root,'.local/ro-stack/rathena/map-server.exe'),'later-release');
  assert.equal(verifyKrmFinalReceipt(final,f.root,{currentBytes:false}),true);
});

for(const [name,mutate,pattern] of [
  ['PID',f=>{f.runtime.pids.map=999;f.runtime.processes.map.pid=999;f.runtime.native_port_owners.map=[999];},/GENERATION_CHANGED/],
  ['start time',f=>{f.runtime.processes.map.started_at='2026-09-28T09:00:01.000Z';},/GENERATION_CHANGED/],
  ['executable identity',f=>{f.runtime.processes.map.executable_path=path.join(f.root,'foreign-map-server.exe');},/PROCESS_OR_PORT_INVALID/],
  ['stopped Native',f=>{f.runtime.pass=false;f.runtime.counts.map=0;f.runtime.pids.map=0;
    f.runtime.native_port_owners.map=[];},/RECOVERY_HEALTH_INVALID|SINGLE_RUNTIME_REQUIRED/],
  ['Native hash',f=>{fs.appendFileSync(at(f.root,'.local/ro-stack/rathena/map-server.exe'),'tamper');},/NATIVE_BYTES_CHANGED|FILE_STATE_CHANGED/],
  ['config',f=>{fs.appendFileSync(at(f.root,'ops/ro-stack/stack.config.psd1'),'tamper');},/FILE_STATE_CHANGED/],
  ['recovery generation',f=>{const tx=at(f.root,'.local/ro-stack/krm-transactions/'+f.opts.transactionId);
    fs.appendFileSync(at(tx,'bundle/predecessor-evidence/.local/ro-stack/krm-transactions/isolated-successor/operational-recovery/generation.json'),' ');},/EVIDENCE_HASH_CHANGED/],
])test('native adoption rejects '+name+' drift on resume',async t=>{
  const f=await prepared(t);successor(f);await run(f,'rollover');const before={...f.calls};mutate(f);
  await assert.rejects(run(f,'resume'),pattern);
  assert.equal(f.calls.native,before.native);assert.equal(f.calls.stop,before.stop);
  assert.equal(f.calls.start,before.start);
});

test('stopped Native blocks rollover before lease handoff without a restart',async t=>{
  const f=await prepared(t);successor(f);const before={...f.calls};
  const lease=read(at(f.root,KRM_LEASE));
  f.runtime.pass=false;f.runtime.counts.map=0;f.runtime.pids.map=0;f.runtime.native_port_owners.map=[];
  await assert.rejects(run(f,'rollover'),/SINGLE_RUNTIME_REQUIRED|RECOVERY_HEALTH_INVALID/);
  assert.deepEqual(read(at(f.root,KRM_LEASE)),lease);
  assert.equal(f.calls.native,before.native);assert.equal(f.calls.stop,before.stop);
  assert.equal(f.calls.start,before.start);
});

test('finalize rechecks the inherited Native generation',async t=>{
  const f=await prepared(t);successor(f);await run(f,'rollover');const before={...f.calls};
  f.runtime.processes.char.started_at='2026-09-28T09:00:02.000Z';
  await assert.rejects(run(f,'finalize',f.acceptance()),/GENERATION_CHANGED/);
  assert.equal(f.calls.native,before.native);assert.equal(f.calls.stop,before.stop);
  assert.equal(f.calls.start,before.start);
});

test('unresolved predecessor recovery blocks native adoption before handoff',async t=>{
  const f=await prepared(t),oldTx=at(f.root,'.local/ro-stack/krm-transactions/'+f.opts.transactionId);
  fs.unlinkSync(at(oldTx,'operational-recovery/result.json'));
  assert.throws(()=>successor(f),/RECOVERY_UNRESOLVED/);
});
