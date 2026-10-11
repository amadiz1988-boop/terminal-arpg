import assert from 'node:assert/strict';
import {execFileSync} from 'node:child_process';
import {dataHash,bytesHash,fixedExecutorIdentity} from '../krm-release-data.mjs';
import fs from 'node:fs';
import { test } from 'node:test';
import { executeKrm,executorGate,correctG108JobWeb } from '../krm-release-executor.mjs';
import { STAGES,STATE,hash,read,at,atomic,assertFiles,writeNew } from '../krm-executor-contract.mjs';
import { KRM_LEASE,KRM_PENDING } from '../krm-successor-contract.mjs';
import { fixture } from './krm-executor-fixture.mjs';
const tx=f=>at(f.root,'.local/ro-stack/krm-transactions/'+f.opts.transactionId);
const run=(f,action='apply',more={})=>executeKrm({...f.opts,action,...more});
const once=f=>{assert.deepEqual(f.calls.sql,f.sqlState.map(()=>1));for(const s of ['native','assets','web'])assert.equal(f.calls[s],1,s);assert.equal(f.calls.start,1);};

import {G108_HUB_CORRECTION as HP,G108_HUB_RISK_ACCEPTANCE as RISK,validateG108QualifiedShutdown,assertG108HubCorrectionIdentity,g108HubEffectiveConfig,validateG108HubLifecycle} from '../krm-executor-contract.mjs';
import {verifyG108ShutdownSave} from '../krm-authority-adapter.mjs';
import {validateG108HubAuthority,G108_HUB_PATHS,G108_HUB_QUALIFIED_PARENT,G108_HUB_QUALIFIED_PATHS,G108_HUB_REPRESENTATION,G108_PINS,G108_RECOVERY_REF} from '../krm-successor16-recovery.mjs';
import {validateRunnerTask,validateRunnerResumeBinding,liveRepresentation,validateRetainedRepresentation,G108_SERVICE_INDEX_REPRESENTATION} from '../krm-session-runner.mjs';
import {g108HubAmendment,G108_HUB_RECONCILIATION as RECON,validateG108ReconciliationRuntime,verifyG108ReconciliationEvidence} from '../krm-executor-contract.mjs';
import {verifyStartOwnership} from '../krm-launch-ownership.mjs';
import {krmDigest} from '../krm-release-identity.mjs';
import {G108_JOB_WEB as JP,g108JobWebManifest,g108JobEffectiveFiles,verifyG108JobWebRecord,g108JobWebAmendment,
  validateG108JobWebRuntime,g108JobEffectiveContract} from '../krm-executor-contract.mjs';
import {G108_JOB_WEB_PATHS} from '../krm-successor16-recovery.mjs';

const jobRecordFixture=()=>{
  const base='.local/ro-stack/krm-transactions/'+HP.transaction_id+'/',dir=base+JP.directory+'/';
  const records=new Map(),put=(name,value)=>{const ref={path:name,sha256:krmDigest(JSON.stringify(value))};records.set(name,value);return ref;};
  const load=ref=>{const v=records.get(ref.path);assert.equal(krmDigest(JSON.stringify(v)),ref.sha256);return v;};
  const bound={transaction_id:HP.transaction_id,lease_id:HP.lease_id,owner_task_id:HP.owner,fencing_generation:HP.fence,bundle_sha256:HP.bundle_sha256};
  const runtime={pass:true,counts:{login:1,char:1,map:1,dashboard:1,database:1},
    pids:Object.fromEntries(Object.entries(RECON.generation).map(([n,g])=>[n,g.pid])),
    processes:Object.fromEntries(Object.entries(RECON.generation).map(([n,g])=>[n,{...g,in_any_job:false}])),
    database_pid:RECON.database_pid,dashboard_pid:RECON.dashboard_pid,openkore_runtime_count:0,
    procdump_process_identity:{PROCESS_IDENTITY_MATCH:'YES'}};
  // These two authoritative historical pins are independent of fixture hashes.
  const hub={path:base+HP.directory+'/result.json',sha256:JP.hub_result_sha256},stage={path:base+'stages/web.json',sha256:HP.stages.web};
  const manifest=put(dir+'manifest.json',g108JobWebManifest());
  const intent=put(dir+'intent.json',{...bound,schema_version:JP.schema_version,manifest,hub_result:hub,original_web_stage:stage,
    source_authority:{g108_amendment:{amendment:{job_web:JP}}},runtime_before:runtime});
  const bundle={release:{web_sha:JP.web_parent,native_sha:HP.native_sha},manifest:{sha256:'A'.repeat(64)},
    files:[{path:JP.row.path,sha256:JP.row.preimage_sha256},{path:'retained-file',sha256:'B'.repeat(64)}]};
  const payload=put(dir+'payload/web/deploy-receipt.json',{...bound,schema_version:'krm-payload-receipt-v1',result:'COMPLETE',phase:'web',
    manifest_sha256:bundle.manifest.sha256,amendment_manifest:manifest,
    files:[{...JP.row,backup_path:dir+'payload/web/backup/'+JP.row.path}],
    runtime_before:{DashboardPid:runtime.dashboard_pid},runtime_after:{DashboardPid:999}});
  const ref=put(dir+'result.json',{...bound,schema_version:JP.schema_version,result:'COMPLETE',web_sha:JP.web_sha,manifest,intent,
    receipt:payload,runtime_after:{...runtime,dashboard_pid:999},health_confirmed:true,native_lifecycle_actions:0,sql_mutations:0});
  const loader=r=>r.path===hub.path?(assert.deepEqual(r,hub),{result:'COMPLETE'}):r.path===stage.path?(assert.deepEqual(r,stage),{result:'COMPLETE'}):load(r);
  return {records,put,load:loader,ref,bundle,lease:{lease_id:HP.lease_id,fencing_generation:HP.fence},runtime};
};
test('G108 Job Web appended receipt preserves original stage and exposes exactly one effective file',()=>{
  const f=jobRecordFixture(),before=structuredClone(f.bundle),r=verifyG108JobWebRecord(f.load,f.ref,f.bundle,f.lease);
  assert.equal(r.files[0].sha256,JP.row.sha256);assert.deepEqual(r.files[1],before.files[1]);assert.deepEqual(f.bundle,before);
  assert.equal(r.intent.original_web_stage.sha256,HP.stages.web);
  assert.throws(()=>g108JobEffectiveFiles([{...JP.row,sha256:'0'.repeat(64)}]),/ORIGINAL_ROW/);
  const K={web:{accepted_source_sha:JP.web_parent},native:{accepted_source_sha:HP.native_sha}};
  assert.equal(g108JobEffectiveContract(K,r).web.accepted_source_sha,JP.web_sha);assert.equal(K.web.accepted_source_sha,JP.web_parent);
});
test('G108 Job Web refuses wrong lease, source, manifest, receipt or changed Native generation',()=>{
  for(const change of [f=>f.lease.fencing_generation++,f=>f.bundle.release.web_sha='f'.repeat(40),
    f=>f.records.get(f.ref.path).web_sha=JP.web_parent,f=>f.records.get(f.ref.path).native_lifecycle_actions=1,
    f=>f.records.get(f.ref.path).health_confirmed=false,f=>f.records.get(f.ref.path).runtime_after.pids.map++,
    f=>f.records.get(f.ref.path).runtime_after.database_pid++,f=>f.records.get(f.ref.path).runtime_after.dashboard_pid=RECON.dashboard_pid]){
    const f=jobRecordFixture();change(f);f.ref=f.put(f.ref.path,f.records.get(f.ref.path));
    assert.throws(()=>verifyG108JobWebRecord(f.load,f.ref,f.bundle,f.lease));
  }
  const f=jobRecordFixture();assert.throws(()=>verifyG108JobWebRecord(ref=>{
    const value=structuredClone(f.load(ref));if(ref.path.endsWith('/manifest.json'))value.files.push(value.files[0]);return value;
  },f.ref,f.bundle,f.lease),/MANIFEST/);
  const changed=structuredClone(f.runtime);changed.processes.map.started_at='different';assert.throws(()=>validateG108JobWebRuntime(changed),/CONTINUITY/);
  assert.equal(validateG108JobWebRuntime({...f.runtime,dashboard_pid:999}).dashboard_pid,999);
  assert.throws(()=>validateG108JobWebRuntime({...f.runtime,dashboard_pid:999},{before:true}),/CONTINUITY/);
});
test('G108 Job Web partial and completed attempts refuse mutation replay and ordinary transaction remains unchanged',async t=>{
  const root=fs.mkdtempSync(path.join(os.tmpdir(),'g108-job-web-'));t.after(()=>fs.rmSync(root,{recursive:true,force:true}));
  const ctx={root,txRoot:root,transactionId:HP.transaction_id};assert.equal(g108JobWebAmendment(ctx),null);
  fs.mkdirSync(at(root,JP.directory),{recursive:true});assert.throws(()=>g108JobWebAmendment(ctx),/INCOMPLETE/);
  assert.equal(g108JobWebAmendment({...ctx,transactionId:'ordinary'}),null);
  atomic(at(root,'journal.json'),{status:'APPLIED',revision:10});
  const applyCtx={...hubContext(),...ctx,assertOwned:()=>{}};
  const adapter={snapshot:()=>{throw Error('MUTATION_PATH_ENTERED');}};
  await assert.rejects(()=>correctG108JobWeb(applyCtx,adapter,{}),/ATTEMPT_USED/);
  atomic(at(root,JP.directory+'/result.json'),{result:'COMPLETE'});
  await assert.rejects(()=>correctG108JobWeb(applyCtx,adapter,{}),/ATTEMPT_USED/);
});
test('G108 Job Web authority and runner require exact amendment and four unchanged representation exceptions',()=>{
  assert.equal(G108_HUB_REPRESENTATION.files.length,4);
  assert.equal(G108_HUB_REPRESENTATION.files.some(f=>f.path.endsWith('krm-dashboard-phase.ps1')),false);
  assert.equal(G108_JOB_WEB_PATHS.length,8);
  assert.deepEqual(liveRepresentation({g108_amendment:{amendment:{schema_version:HP.schema_version,job_web:JP}}}),G108_HUB_REPRESENTATION);
  const args={'--action':'v2-g108-job-web-correct','--execute':'true','--production-root':process.cwd(),'--release':process.cwd()+'/release.json',
    '--release-sha256':'A'.repeat(64),'--transaction':HP.transaction_id,'--owner':HP.owner,'--lease-id':HP.lease_id,'--fence':'18','--revision':'10'};
  const task={action:'canonical-operation',argv:Object.entries(args).flat()};validateRunnerTask(task);
  const lease={transaction_id:HP.transaction_id,owner_task_id:HP.owner,lease_id:HP.lease_id,fencing_generation:18,status:'ACTIVE'};
  validateRunnerResumeBinding(task,{...lease,revision:10},lease);
  assert.throws(()=>validateRunnerResumeBinding(task,{...lease,revision:11},lease),/BINDING/);
});

const hubContext=()=>({transactionId:HP.transaction_id,bundleHash:HP.bundle_sha256,
  lease:{lease_id:HP.lease_id,owner_task_id:HP.owner,fencing_generation:HP.fence},
  bundle:{owner_task_id:HP.owner,release:{native_sha:HP.native_sha},native:[{path:'map-server.exe',sha256:'A'.repeat(64)}],
    config:[...HP.rows.map(r=>({path:r.path,sha256:r.before})),...Array.from({length:8},(_,i)=>({path:'retained/'+i,sha256:String(i).repeat(64)}))]}});
const qualifiedSaved=()=>({schema_version:'g108-native-qualified-shutdown-readback-v1',confirmed:false,
  lifecycle_confirmed:true,persistence_status:'UNPROVEN',risk_acceptance:RISK,before:RISK.character_ids.map(char_id=>({char_id}))});
test('G108 Hub correction replaces exactly two config hashes without mutating original rows',()=>{
  const c=hubContext(),before=structuredClone(c.bundle);assertG108HubCorrectionIdentity(c);
  const effective=g108HubEffectiveConfig(c.bundle,HP.rows);
  assert.deepEqual(c.bundle,before);assert.deepEqual(effective.slice(2),before.config.slice(2));
  assert.equal(effective[0].sha256,HP.rows[0].after);assert.equal(effective[1].sha256,HP.rows[1].after);
  for(const change of [c=>c.lease.lease_id='other',c=>c.lease.fencing_generation++,c=>c.transactionId='other',
    c=>c.bundle.release.native_sha='f'.repeat(40),c=>c.bundle.config[0].sha256='0'.repeat(64),c=>c.bundle.config.push(c.bundle.config[0])]){
    const bad=hubContext();change(bad);assert.throws(()=>assertG108HubCorrectionIdentity(bad),/KRM_G108_HUB/);
  }
  assert.throws(()=>g108HubEffectiveConfig(c.bundle,[...HP.rows].reverse()),/HUB_ROWS/);
});
test('G108 Hub correction lifecycle refuses changed identity, partial state and a duplicate start',()=>{
  const ctx=hubContext(),claim={pid:process.pid,transaction_id:HP.transaction_id,token:'owned'};
  const intent={schema_version:HP.schema_version,rows:HP.rows,native_sha:HP.native_sha,transaction_id:HP.transaction_id,
    lease_id:HP.lease_id,fencing_generation:HP.fence,bundle_sha256:HP.bundle_sha256,
    stages:Object.fromEntries(Object.entries(HP.stages).map(([s,sha256])=>[s,{sha256}])),native_files:ctx.bundle.native,
    source_authority:{g108_amendment:{amendment:{schema_version:HP.schema_version,risk_acceptance:RISK}}},risk_acceptance:RISK,executor_claim:claim};
  const input={ctx,journal:{status:'APPLIED',revision:10},journalHash:HP.journal_sha256,intent,claim,action:'stop',
    claimed:false,saved:false,completed:false,failed:false};
  assert.equal(validateG108HubLifecycle(input),true);
  assert.equal(validateG108HubLifecycle({...input,action:'start',saved:qualifiedSaved()}),true);
  for(const change of [v=>v.journal.revision++,v=>v.journalHash='0'.repeat(64),v=>v.claim.token='foreign',
    v=>v.claimed=true,v=>v.failed=true,v=>v.completed=true,v=>v.action='start',v=>v.intent.native_files[0].sha256='B'.repeat(64),
    v=>v.intent.rows[0].path='arbitrary',v=>v.intent.source_authority.g108_amendment.amendment.schema_version='other']){
    const bad=structuredClone(input); // Keep the independent bundle as authority when a receipt row changes.
    bad.ctx=structuredClone(ctx);bad.claim=structuredClone(claim);change(bad);assert.throws(()=>validateG108HubLifecycle(bad),/KRM_G108_HUB/);
  }
});
test('G108 Hub correction records lifecycle coverage without claiming persistence confirmation',()=>{
  const before=[{char_id:1,runtime_state:'ACTIVE',runtime_instance_id:'runtime-a',revision:20,online:1,clean_shutdown_at:null}];
  const after=[{...before[0],runtime_state:'CLEAN_SHUTDOWN',revision:22,online:0,clean_shutdown_at:'2026-10-06'}];
  const actual=verifyG108ShutdownSave(before,after);
  assert.equal(actual.confirmed,false);assert.equal(actual.lifecycle_confirmed,true);assert.equal(actual.persistence_status,'UNPROVEN');
  for(const patch of [{online:1},{revision:20},{runtime_state:'SHUTDOWN_PENDING'},{runtime_instance_id:'other'},{clean_shutdown_at:null}])
    assert.throws(()=>verifyG108ShutdownSave(before,[{...after[0],...patch}]),/KRM_G108/);
  assert.throws(()=>verifyG108ShutdownSave(before,[]),/KRM_G108/);
  assert.throws(()=>verifyG108ShutdownSave(before,[after[0],after[0]]),/KRM_G108/);
});
test('G108 Hub correction binds exact new tooling and retains the preceding authority',()=>{
  const sha='a'.repeat(40),fp='B'.repeat(64),previous={tooling_sha:'1d8c006262b15aeffdf189ebb89d8afe4f44e009',release_admissions:{original:true}};
  const a={schema_version:HP.schema_version,status:'ACTIVE',correction:HP,original:G108_PINS,parent:HP.source_parent,
    authority_parent:HP.authority_parent,retained_representation:G108_HUB_REPRESENTATION,changed_paths:G108_HUB_PATHS,
    risk_acceptance:RISK,qualified_parent:G108_HUB_QUALIFIED_PARENT,qualified_paths:G108_HUB_QUALIFIED_PATHS,reconciliation:RECON,
    executor:{git_sha:sha,ref:G108_RECOVERY_REF,fingerprint:fp}};
  const authority={...previous,tooling_sha:sha,g108_hub_config_amendment:a};
  const facts={head:sha,remote_tooling_sha:sha,g108_ref_sha:sha,fingerprint:fp,clean:true,g108_previous_authority:previous};
  const release={release_id:HP.transaction_id,owner_task_id:HP.owner,digest:G108_PINS.release_digest,
    cutover:{bundle_sha256:HP.bundle_sha256,executor_exact_sha:G108_PINS.producer},executor:{sha256:G108_PINS.producer_fingerprint}};
  assert.equal(validateG108HubAuthority(release,authority,facts).executor_sha,sha);
  const jobAuthority=structuredClone(authority);jobAuthority.g108_hub_config_amendment.job_web=JP;
  jobAuthority.g108_hub_config_amendment.job_web_paths=G108_JOB_WEB_PATHS;
  assert.equal(validateG108HubAuthority(release,jobAuthority,facts).executor_sha,sha);
  const badJob=structuredClone(jobAuthority);badJob.g108_hub_config_amendment.job_web.web_sha='f'.repeat(40);
  assert.throws(()=>validateG108HubAuthority(release,badJob,facts),/JOB_AUTHORITY/);
  for(const change of [v=>v.tooling_sha='b'.repeat(40),v=>v.release_admissions.original=false,
    v=>v.g108_hub_config_amendment.correction.rows[0].after='0'.repeat(64),v=>v.g108_hub_config_amendment.changed_paths.pop(),
    v=>delete v.g108_hub_config_amendment.risk_acceptance,v=>v.g108_hub_config_amendment.risk_acceptance.message_id='other',
    v=>v.g108_hub_config_amendment.qualified_parent='f'.repeat(40),
    v=>delete v.g108_hub_config_amendment.reconciliation,v=>v.g108_hub_config_amendment.reconciliation.runner_sha256='0'.repeat(64)]){
    const bad=structuredClone(authority);change(bad);assert.throws(()=>validateG108HubAuthority(release,bad,facts),/KRM_G108_(HUB|RECONCILIATION)/);
  }
});

test('G108 post-start reconciliation accepts only the retained healthy generation',()=>{
  const runtime={pass:true,counts:{login:1,char:1,map:1,dashboard:1,database:1},
    pids:Object.fromEntries(Object.entries(RECON.generation).map(([n,g])=>[n,g.pid])),
    processes:Object.fromEntries(Object.entries(RECON.generation).map(([n,g])=>[n,{...g,in_any_job:false}])),
    database_pid:RECON.database_pid,dashboard_pid:RECON.dashboard_pid,openkore_runtime_count:0,
    procdump_process_identity:{PROCESS_IDENTITY_MATCH:'YES'}};
  assert.equal(validateG108ReconciliationRuntime(runtime),runtime);
  for(const change of [v=>v.pids.map++,v=>v.processes.map.started_at='new generation',v=>v.processes.map.in_any_job=true,
    v=>v.database_pid++,v=>v.dashboard_pid++,v=>v.counts.login=2,v=>v.openkore_runtime_count=1,
    v=>v.procdump_process_identity.PROCESS_IDENTITY_MATCH='NO']){
    const bad=structuredClone(runtime);change(bad);assert.throws(()=>validateG108ReconciliationRuntime(bad));
  }
});
test('G108 post-start reconciliation refuses partial or unrelated failure evidence',t=>{
  const root=fs.mkdtempSync(path.join(os.tmpdir(),'g108-reconcile-'));
  t.after(()=>fs.rmSync(root,{recursive:true}));
  const ctx={...hubContext(),root,txRoot:at(root,'transaction')};
  const dir=at(ctx.txRoot,HP.directory);fs.mkdirSync(dir,{recursive:true});
  assert.throws(()=>verifyG108ReconciliationEvidence(ctx));
  atomic(at(dir,'applied-journal.json'),{status:'APPLIED',revision:10});
  atomic(at(dir,'failure.json'),{result:'STOP_RECOVER',error:'fetch failed'});
  assert.throws(()=>verifyG108ReconciliationEvidence(ctx),/RECONCILIATION_EVIDENCE/);
});
test('G108 qualified shutdown rejects false saved proof and wrong human authorization',()=>{
  assert.equal(validateG108QualifiedShutdown(qualifiedSaved(),RISK),true);
  for(const change of [v=>v.confirmed=true,v=>v.persistence_status='PASS',v=>v.lifecycle_confirmed=false,
    v=>v.risk_acceptance.message_id='other',v=>v.risk_acceptance.lease_id='other',v=>v.risk_acceptance.rows.pop(),
    v=>v.before.pop(),v=>v.before[0].char_id=999]){
    const s=structuredClone(qualifiedSaved());change(s);assert.throws(()=>validateG108QualifiedShutdown(s,RISK),/KRM_G108_HUB/);
  }
  assert.throws(()=>validateG108QualifiedShutdown(qualifiedSaved(),null),/RISK_AUTHORIZATION/);
  assert.throws(()=>validateG108QualifiedShutdown({confirmed:true},RISK),/QUALIFIED_SHUTDOWN/);
});
test('G108 service index runner binds unchanged EOL exceptions to the new exact operation',()=>{
  // Pure validator fixture, using real retained raw/blob bytes; no operational admission.
  const retained=G108_SERVICE_INDEX_REPRESENTATION,sha='a'.repeat(40),digest='D'.repeat(64);
  assert.deepEqual(retained.files.map(f=>f.path),['ops/ro-stack/web-complete-manifest.mjs']);
  const byteRows=retained.files.map(f=>({path:f.path,raw:fs.readFileSync(f.path),blob:execFileSync('git',['cat-file','blob',f.blob_oid],{windowsHide:true})}));
  const files=fixedExecutorIdentity(process.cwd()).files.map(row=>{
    const pin=retained.files.find(f=>f.path===row.path),bytes=byteRows.find(f=>f.path===row.path);
    return {path:row.path,worktree_sha256:row.sha256,attributes:[],checkout_filtered_equal:!pin,difference_class:pin?'EOL_ONLY':'EXACT',
      ...(pin?{blob_oid:pin.blob_oid,blob_sha256:bytesHash(bytes.blob),git_blob_eol:'LF',worktree_eol:'MIXED'}:{})};
  });
  const fingerprint=dataHash(files.map(f=>({path:f.path,sha256:f.worktree_sha256})).sort((a,b)=>a.path.localeCompare(b.path)));
  const task={action:'canonical-operation',argv:['--action','v2-apply','--execute','true','--transaction','G108_SERVICE_INDEX_20261006_bfd4c1a','--owner','G108-index-fixture']};
  const authority={authority_sha:'b'.repeat(40),executor_sha:sha,release_manifest_digest:digest,
    release_id:'G108_SERVICE_INDEX_20261006_bfd4c1a',owner_task_id:'G108-index-fixture',native_sha:'bfd4c1a161617e0f55f099e354928cd945bfd74a',
    service_index_representation:{schema_version:'g108-service-index-representation-v1',release_id:'G108_SERVICE_INDEX_20261006_bfd4c1a',owner_task_id:'G108-index-fixture',
      manifest_digest:digest,executor_sha:sha,fingerprint,task_hashes:[dataHash(task)],retained_representation:retained}};
  const m={source_sha:sha,fingerprint,result:'BLOCK',clean_tree:true,files,errors:retained.files.map(f=>({path:f.path,error:'MATERIALIZATION_BYTES_CHANGED'}))};
  const sealedRows=retained.files.filter(f=>f.provenance==='ORIGINAL_SEALED_EXECUTOR_ROW_MATCH').map(f=>({path:f.path,sha256:f.raw_sha256}));
  const verify=(t=task,v=m,a=authority,b=byteRows)=>validateRetainedRepresentation(t,v,a,sealedRows,b);
  assert.deepEqual(liveRepresentation(authority),retained);assert.equal(verify().actual_raw_execution_identity,fingerprint);
  for(const change of [a=>a.service_index_representation.release_id='foreign',a=>a.service_index_representation.owner_task_id='foreign',
    a=>a.service_index_representation.executor_sha='0'.repeat(40),a=>a.service_index_representation.manifest_digest='0'.repeat(64),
    a=>a.service_index_representation.fingerprint='0'.repeat(64),a=>a.service_index_representation.task_hashes=[],
    a=>a.service_index_representation.retained_representation=G108_HUB_REPRESENTATION,a=>a.native_sha='0'.repeat(40),a=>a.authority_sha='']){
    const bad=structuredClone(authority);change(bad);assert.throws(()=>verify(task,m,bad),/SERVICE_INDEX_AUTHORITY/);
  }
  const exact=structuredClone(m),identity=exact.files.find(f=>f.path==='ops/ro-stack/krm-release-identity.mjs');
  const raw=fs.readFileSync(identity.path),blob=execFileSync('git',['cat-file','blob','180416752621663a409bfc818a4ea799a5403ba5'],{windowsHide:true});
  Object.assign(identity,{raw_equal:true,checkout_filtered_equal:false,difference_class:'EXACT',git_blob_eol:'LF',worktree_eol:'LF',
    blob_oid:'180416752621663a409bfc818a4ea799a5403ba5',blob_sha256:bytesHash(blob)});
  exact.errors.push({path:identity.path,error:'MATERIALIZATION_BYTES_CHANGED'});
  const exactBytes=[...byteRows,{path:identity.path,raw,blob}];
  assert.equal(verify(task,exact,authority,exactBytes).actual_raw_execution_identity,fingerprint);
  for(const change of [f=>f.raw_equal=false,f=>f.blob_oid='0'.repeat(40),f=>f.blob_sha256='0'.repeat(64),
    f=>f.worktree_sha256='0'.repeat(64),f=>f.worktree_eol='CRLF',f=>f.attributes=['x: filter: custom'],
    f=>f.attributes=['x: working-tree-encoding: UTF-16'],f=>f.attributes=['x: ident: set']]){
    const bad=structuredClone(exact);change(bad.files.find(f=>f.path===identity.path));assert.throws(()=>verify(task,bad,authority,exactBytes));
  }
  const foreign=structuredClone(exact);foreign.source_sha='0'.repeat(40);assert.throws(()=>verify(task,foreign,authority,exactBytes),/SERVICE_INDEX_AUTHORITY/);
  const tampered=exactBytes.map(f=>({...f,raw:f.path===identity.path?Buffer.concat([f.raw,Buffer.from('x')]):f.raw}));
  assert.throws(()=>verify(task,exact,authority,tampered),/RAW_GIT_IDENTITY/);
  const mixedTamper=exactBytes.map(f=>({...f,raw:f.path===retained.files[0].path?Buffer.concat([f.raw,Buffer.from('x')]):f.raw}));
  assert.throws(()=>verify(task,exact,authority,mixedTamper),/RETAINED_BYTES/);
  const taskChanged=structuredClone(task);taskChanged.argv[1]='v2-finalize';assert.throws(()=>verify(taskChanged),/SERVICE_INDEX_AUTHORITY/);
  const badM=structuredClone(m);badM.errors.push({path:'ops/ro-stack/krm-release-precheck.mjs',error:'MATERIALIZATION_BYTES_CHANGED'});assert.throws(()=>verify(task,badM),/RETAINED_SCOPE/);
  const badBytes=byteRows.map(b=>({...b,raw:Buffer.concat([b.raw,Buffer.from('x')])}));assert.throws(()=>verify(task,m,authority,badBytes),/RETAINED_BYTES/);
  const badFile=structuredClone(m);badFile.files.find(f=>!retained.files.some(p=>p.path===f.path)).checkout_filtered_equal=false;assert.throws(()=>verify(task,badFile),/RETAINED_OTHER_FILE/);
});

test('G108 Hub runner selects four retained exceptions for actual materialization path',()=>{
  assert.deepEqual(liveRepresentation({g108_amendment:{amendment:{schema_version:HP.schema_version}}}),G108_HUB_REPRESENTATION);
  assert.equal(liveRepresentation({}).files.length,6);
  assert.equal(liveRepresentation({g108_amendment:{amendment:{schema_version:'krm-g108-closure-amendment-v1'}}}).files.length,5);
});
test('G108 Hub correction runner retains same lease and APPLIED revision arguments',()=>{
  const args={'--action':'v2-g108-hub-correct','--execute':'true','--production-root':process.cwd(),'--release':process.cwd()+'/release.json',
    '--release-sha256':'A'.repeat(64),'--transaction':HP.transaction_id,'--owner':HP.owner,'--lease-id':HP.lease_id,'--fence':'18','--revision':'10'};
  const task={action:'canonical-operation',argv:Object.entries(args).flat()};validateRunnerTask(task);
  const lease={transaction_id:HP.transaction_id,owner_task_id:HP.owner,lease_id:HP.lease_id,fencing_generation:18,status:'ACTIVE'};
  validateRunnerResumeBinding(task,{...lease,revision:10},lease);
  assert.throws(()=>validateRunnerResumeBinding(task,{...lease,revision:7},lease),/RUNNER_RESUME_BINDING_CHANGED/);
});

test('G108 Hub correction preserves original ownership proof and verifies a separate exact generation',t=>{
  const root=fs.mkdtempSync(path.join(os.tmpdir(),'g108-hub-proof-'));
  t.after(()=>{assert.equal(path.dirname(path.resolve(root)),path.resolve(os.tmpdir()));fs.rmSync(root,{recursive:true});});
  const ctx={...hubContext(),root};ctx.bundle.launch_ownership='krm-start-ownership-v1';
  ctx.bundle.config_identity_sha256='C'.repeat(64);
  ctx.bundle.executor_tooling=[{path:'ops/ro-stack/job-breakaway-launch.ps1',sha256:'D'.repeat(64)}];
  const original='.local/ro-stack/krm-transactions/'+ctx.transactionId+'/authority/native-start-ownership.json';
  fs.mkdirSync(path.dirname(at(root,original)),{recursive:true});fs.writeFileSync(at(root,original),'original proof stays unchanged');
  const originalHash=hash(at(root,original)),runtime={pids:{},processes:{}},services={};
  for(const [i,n]of ['login','char','map'].entries()){
    runtime.pids[n]=101+i;runtime.processes[n]={started_at:'2026-10-06T01:02:03Z',in_any_job:false};
    services[n]={...runtime.processes[n],pid:101+i,executable_path:at(root,'.local/ro-stack/rathena/'+n+'-server.exe')};
  }
  const identity=krmDigest(JSON.stringify(g108HubEffectiveConfig(ctx.bundle,HP.rows)));
  const context={...ctx,g108HubCorrection:{intent:{rows:HP.rows},effective_config_identity:identity}};
  const proof={schema_version:'krm-start-ownership-v1',role:'native',transaction_id:ctx.transactionId,
    lease_id:HP.lease_id,fencing_generation:HP.fence,bundle_sha256:HP.bundle_sha256,
    config_identity_sha256:ctx.bundle.config_identity_sha256,effective_config_identity:identity,services,
    launcher:{mechanism:'LOCAL_CIM_WIN32_PROCESS_CREATE',helper_sha256:'D'.repeat(64),caller:{account:'test'},
      worker:{pid:1,in_any_job:false,account:'test'},child:{pid:2,in_any_job:false,account:'test'}}};
  const file=at(root,'.local/ro-stack/krm-transactions/'+ctx.transactionId+'/'+HP.directory+'/native-start-ownership.json');
  fs.mkdirSync(path.dirname(file),{recursive:true});atomic(file,proof);
  const ref=reference(root,file);assert.deepEqual(verifyStartOwnership(context,ref,'native',runtime),ref);
  assert.throws(()=>verifyStartOwnership(ctx,ref,'native',runtime),/REFERENCE_PATH/);
  assert.throws(()=>verifyStartOwnership(context,reference(root,at(root,original)),'native',runtime),/REFERENCE_PATH/);
  assert.throws(()=>verifyStartOwnership(context,ref,'native',{...runtime,pids:{...runtime.pids,map:999}}),/PROCESS/);
  atomic(file,{...proof,effective_config_identity:'0'.repeat(64)});
  assert.throws(()=>verifyStartOwnership(context,reference(root,file),'native',runtime),/G108_EFFECTIVE_IDENTITY/);
  assert.equal(hash(at(root,original)),originalHash);
});

test('G108 Hub correction partial evidence cannot become a healthy amendment',t=>{
  const root=fs.mkdtempSync(path.join(os.tmpdir(),'g108-hub-incomplete-'));
  t.after(()=>{assert.equal(path.dirname(path.resolve(root)),path.resolve(os.tmpdir()));fs.rmSync(root,{recursive:true});});
  const ctx={...hubContext(),root,txRoot:at(root,'.local/ro-stack/krm-transactions/'+HP.transaction_id)};
  assert.equal(g108HubAmendment(ctx),null);
  const dir=at(ctx.txRoot,HP.directory);fs.mkdirSync(dir,{recursive:true});
  assert.throws(()=>g108HubAmendment(ctx),/HUB_INCOMPLETE/);
  atomic(at(dir,'intent.json'),{schema_version:HP.schema_version});
  assert.throws(()=>g108HubAmendment(ctx),/HUB_INCOMPLETE/);
  atomic(at(dir,'result.json'),{result:'COMPLETE'});atomic(at(dir,'failure.json'),{result:'STOP_RECOVER'});
  assert.throws(()=>g108HubAmendment(ctx),/HUB_INCOMPLETE/);
});

test('clean apply, one finalize, lease release, closed drift and historical evidence retained',async t=>{
  const f=fixture();t.after(()=>{
    assert.equal(fs.realpathSync.native(path.dirname(f.base)),fs.realpathSync.native(os.tmpdir()));
    assert.ok(path.basename(f.base).startsWith('krm-executor-'));fs.rmSync(f.base,{recursive:true});
  });assert.equal((await run(f)).result,'APPLIED_AWAITING_ACCEPTANCE');once(f);
  assert.equal(read(at(f.root,STATE)).production_drift,'OPEN');assert.ok(fs.existsSync(at(f.root,KRM_LEASE)));
  const result=await run(f,'finalize',f.acceptance());assert.equal(result.result,'FINALIZED');
  assert.equal(read(at(f.root,STATE)).production_drift,'CLOSED');assert.equal(fs.existsSync(at(f.root,KRM_LEASE)),false);
  assert.equal(fs.existsSync(at(f.root,KRM_PENDING)),false);
  assert.deepEqual(read(at(f.root,STATE)).failed_attempt_history,['preserved-failure']);
  assert.equal(read(at(f.root,STATE)).first_promotion_phase,'HISTORICAL_KEEP');
  once(f);assertFiles(f.root,[...f.bundle.native,...f.bundle.files]);
});
for(const s of STAGES)for(const boundary of ['receipt','stage'])test('resume only incomplete stages after '+boundary+':'+s,async()=>{
  const f=fixture();await assert.rejects(run(f,'apply',{afterDurable:async at=>{if(at===boundary+':'+s)throw Error('INTERRUPTED');}}),/INTERRUPTED/);
  await run(f,'resume');await run(f,'resume');await run(f,'upgrade');once(f);
  assert.ok(fs.readdirSync(at(tx(f),'failures')).length>0);
});
for(const s of STAGES)test('ambiguous intent '+s+' stops without replay',async()=>{
  const f=fixture();await assert.rejects(run(f,'apply',{afterDurable:async at=>{if(at==='intent:'+s)throw Error('INTERRUPTED');}}));
  const calls=structuredClone(f.calls);await assert.rejects(run(f,'resume'),/AMBIGUOUS_STAGE_STOP_RECOVER/);
  assert.deepEqual(f.calls,calls);assert.equal(read(at(f.root,STATE)).production_drift,'OPEN');
  assert.ok(fs.existsSync(at(f.root,KRM_LEASE)));
});
for(const point of ['final-receipt','final-state','released-state','pending-closed','lease-released'])test('finalize resumes after '+point+' and duplicate finalize is read-only',async()=>{
  const f=fixture();await run(f);const acceptance=f.acceptance();
  await assert.rejects(run(f,'finalize',{...acceptance,afterDurable:async at=>{if(at===point)throw Error('INTERRUPTED_FINAL');}}),/INTERRUPTED_FINAL/);
  await run(f,'resume');const stateHash=hash(at(f.root,STATE)),receiptHash=hash(at(tx(f),'final-receipt.json'));
  assert.equal((await run(f,'finalize')).result,'ALREADY_FINALIZED');
  assert.equal(hash(at(f.root,STATE)),stateHash);assert.equal(hash(at(tx(f),'final-receipt.json')),receiptHash);once(f);
});
for(const point of ['init-record','lease-acquired','bundle-file:0','bundle-file:5','bundle-copied','initial-journal'])
test('initialization resumes after '+point+' without changing lease identity',async()=>{
  const f=fixture();await assert.rejects(run(f,'apply',{afterDurable:async p=>{if(p===point)throw Error('INIT_CRASH');}}),/INIT_CRASH/);
  const initial=read(at(tx(f),'initialization.json'));
  await run(f,'resume',{bundleFile:undefined,bundleSha256:undefined});once(f);
  assert.equal(read(at(f.root,KRM_LEASE)).lease_id,initial.lease.lease_id);
});
test('missing accepted evidence blocks interrupted finalize and drift closure',async()=>{
  const f=fixture();await run(f);await assert.rejects(run(f,'finalize',{...f.acceptance(),
    afterDurable:async p=>{if(p==='final-receipt')throw Error('STOP');}}));
  const file=at(tx(f),'acceptance/browser.json');fs.renameSync(file,file+'.missing');
  await assert.rejects(run(f,'resume'));assert.equal(read(at(f.root,STATE)).production_drift,'OPEN');
});
test('successor shared state is never overwritten after lease release',async()=>{
  const f=fixture();await run(f);await run(f,'finalize',{...f.acceptance(),afterDurable:async p=>{
    if(p==='lease-released') {
      atomic(at(f.root,KRM_LEASE),{lease_id:'successor',status:'ACTIVE'});
      atomic(at(f.root,STATE),{...read(at(f.root,STATE)),production_drift:'OPEN',deployment_lease:'ACTIVE',pending_krm_transaction:'successor'});
    }
  }});
  assert.equal(read(at(f.root,KRM_LEASE)).lease_id,'successor');assert.equal(read(at(f.root,STATE)).deployment_lease,'ACTIVE');
  assert.equal(read(at(f.root,STATE)).production_drift,'OPEN');
});
test('unpublished partial receipt is preserved and durable child receipt reconciles without replay',async()=>{
  const f=fixture();const factory=f.opts.adapterFactory;
  f.opts.adapterFactory=ctx=>{const a=factory(ctx),apply=a.applyPayload;a.applyPayload=async phase=>{
    const r=await apply(phase);if(phase==='web'){
      fs.writeFileSync(at(ctx.txRoot,'stages/web.json.interrupted.partial'),'{');throw Error('PARENT_CRASH');}
    return r;};return a;};
  await assert.rejects(run(f),/PARENT_CRASH/);await run(f,'resume');once(f);
  assert.equal(fs.readFileSync(at(tx(f),'stages/web.json.interrupted.partial'),'utf8'),'{');
});
test('resume after lease release finishes history while successor owns runtime',async()=>{
  const f=fixture();await run(f);await assert.rejects(run(f,'finalize',{...f.acceptance(),afterDurable:async p=>{
    if(p==='lease-released') {
      atomic(at(f.root,KRM_LEASE),{lease_id:'successor',status:'ACTIVE'});
      atomic(at(f.root,STATE),{...read(at(f.root,STATE)),current_deploy_id:'successor',production_drift:'OPEN',deployment_lease:'ACTIVE'});
      throw Error('CRASH_AFTER_RELEASE');
    }
  }}));
  const before=hash(at(f.root,STATE));assert.equal((await run(f,'resume')).result,'FINALIZED');
  assert.equal(hash(at(f.root,STATE)),before);assert.equal(read(at(f.root,KRM_LEASE)).lease_id,'successor');once(f);
});
test('canonical deployment state recognizes KRM final receipt and rejects missing evidence',async()=>{
  const {receiptComplete}=await import('../production-deployment-state.mjs');
  const f=fixture();await run(f);await run(f,'finalize',f.acceptance());
  const receipt=read(at(tx(f),'final-receipt.json'));assert.equal(receiptComplete(receipt,f.root),true);
  const evidence=at(tx(f),'acceptance/browser.json');fs.renameSync(evidence,evidence+'.absent');
  assert.equal(receiptComplete(receipt,f.root),false);
});
for(const published of [false,true])test('lease claim partial survives recovery outside global lease, published='+published,async()=>{
  const f=fixture();await assert.rejects(run(f,'apply',{afterDurable:async(p,ctx)=>{
    if(p==='init-record') {
      const claim=at(ctx.txRoot,'lease-claim');fs.mkdirSync(claim);
      fs.writeFileSync(at(claim,'lease.json.00000000-0000-0000-0000-000000000000.partial'),published?'{}':'{');
      if(published)writeNew(at(claim,'lease.json'),ctx.lease);
      throw Error('CLAIM_INTERRUPTED');
    }
  }}));
  await run(f,'resume');assert.deepEqual(fs.readdirSync(at(f.root,'.local/ro-stack/production-deployment-lease')),['lease.json']);
  await run(f,'finalize',f.acceptance());assert.ok(fs.readdirSync(at(tx(f),'initialization-evidence')).length===1);
  assert.equal(fs.existsSync(at(f.root,'.local/ro-stack/production-deployment-lease')),false);once(f);
});
test('preflight failure before mutation leaves runtime, lease and state unchanged',async()=>{
  const f=fixture(),before=hash(at(f.root,STATE));f.runtime.counts.map=2;
  await assert.rejects(run(f),/SINGLE_RUNTIME_REQUIRED/);assert.equal(hash(at(f.root,STATE)),before);
  assert.equal(fs.existsSync(at(f.root,KRM_LEASE)),false);assert.deepEqual(f.calls.sql,f.sqlState.map(()=>0));
});
test('Native interruption never starts a second runtime or retries unknown replacement',async()=>{
  const f=fixture();f.failNative=true;await assert.rejects(run(f),/NATIVE_INTERRUPTION/);
  await assert.rejects(run(f,'resume'),/AMBIGUOUS_STAGE/);assert.equal(f.calls.native,1);assert.equal(f.calls.start,0);
});
test('completed SQL drift fails closed instead of rerunning SQL',async()=>{
  const f=fixture();await run(f);f.sqlState[0]='AMBIGUOUS';await assert.rejects(run(f,'resume'),/COMPLETED_SQL_DRIFT/);once(f);
});
test('changed completed asset stops without applying Web',async()=>{
  const f=fixture();await assert.rejects(run(f,'apply',{afterDurable:async p=>{if(p==='stage:assets')throw Error('STOP');}}));
  f.put(f.root,'public/ro/fixture.png','drift');await assert.rejects(run(f,'resume'),/FILE_STATE_CHANGED/);
  assert.equal(f.calls.assets,1);assert.equal(f.calls.web,0);
});
test('rollback backs up every previous file, new paths remove, SQL retained',async()=>{
  const f=fixture();await run(f);const r=read(at(tx(f),'rollback.json'));
  assert.equal(r.automatic_destructive_sql,false);assert.equal(r.web_preimages.find(r=>r.path.endsWith('created.png')).action,'REMOVE_CREATED_PATH');
  for(const row of [...r.native_preimages,...r.web_preimages.filter(r=>r.sha256)])assert.equal(hash(at(f.root,row.backup_path)),row.sha256);
});
test('replacement owner lease is never removed',async()=>{
  const f=fixture();await run(f);const lease=read(at(f.root,KRM_LEASE));atomic(at(f.root,KRM_LEASE),{...lease,lease_id:'foreign'});
  await assert.rejects(run(f,'finalize',f.acceptance()),/LEASE_NOT_OWNED/);assert.equal(read(at(f.root,KRM_LEASE)).lease_id,'foreign');
});
test('missing acceptance does not close transaction',async()=>{
  const f=fixture();await run(f);await assert.rejects(run(f,'finalize'),/ACCEPTANCE_REQUIRED/);
  assert.equal(read(at(f.root,STATE)).production_drift,'OPEN');
});
test('payload gate binds exact transaction, intent and phase',async()=>{
  const f=fixture();await run(f,'apply',{afterDurable:async(p)=>{
    if(p==='intent:assets'){
      const args={root:f.root,transactionId:f.opts.transactionId,owner:f.opts.owner,phase:'assets',testMode:true};
      const gate=executorGate(args);assert.equal(gate.files.length,2);
      assert.throws(()=>executorGate({...args,phase:'web'}),/STAGE_NOT_AUTHORIZED/);
      assert.throws(()=>executorGate({...args,owner:'foreign'}),/OWNER_MISMATCH/);
    }
  }});
});
test('tampered sealed bundle and traversal transaction blocked before lease',async()=>{
  const f=fixture();fs.appendFileSync(f.opts.bundleFile,' ');await assert.rejects(run(f),/BUNDLE_IDENTITY_CHANGED/);
  await assert.rejects(executeKrm({...f.opts,action:'apply',transactionId:'../escape'}),/TRANSACTION_ID_INVALID/);
  assert.equal(fs.existsSync(at(f.root,KRM_LEASE)),false);
});
test('resume relies on pinned transaction, original bundle may be unavailable',async()=>{
  const f=fixture();await run(f);fs.renameSync(f.opts.bundleFile,f.opts.bundleFile+'.unavailable');
  await run(f,'resume',{bundleFile:undefined,bundleSha256:undefined});once(f);
});

import os from 'node:os';
import path from 'node:path';
import {verifyAcceptanceGates,G108_VISUAL_DEFERRAL,reference} from '../krm-executor-contract.mjs';
test('G108 exact overnight deferral requires actual technical browser and screenshot evidence',t=>{
  const dir=fs.mkdtempSync(path.join(os.tmpdir(),'g108-visual-contract-'));t.after(()=>fs.rmSync(dir,{recursive:true,force:true}));
  const d=G108_VISUAL_DEFERRAL,K={web:{accepted_source_sha:d.release.web_sha},native:{accepted_source_sha:d.release.native_sha},assets:{git_sha:d.release.asset_sha}};
  const make=()=>{
    fs.writeFileSync(at(dir,'desktop.png'),'isolated screenshot bytes');fs.writeFileSync(at(dir,'mobile.png'),'isolated screenshot bytes');
    const technical={pass:true,transaction_id:d.transaction_id,release:d.release};
    const values={functional:technical,browser:{...technical,mode:'TEST_PLAYER_REAL_APP',horizontal_overflow:false,
      desktop:{pass:true,width:1440,height:1000,screenshot:reference(dir,at(dir,'desktop.png'))},mobile:{pass:true,width:390,height:844,screenshot:reference(dir,at(dir,'mobile.png'))}},
      user_visual:{pass:false,observed:false,transaction_id:d.transaction_id,release:d.release,authorization:d,status:d.status,disposition:d.disposition}};
    const a={transaction_id:d.transaction_id,lease_id:d.lease_id,bundle_sha256:d.bundle_sha256,release:d.release,gates:{}};
    for(const [key,value] of Object.entries(values)){atomic(at(dir,key+'.json'),value);a.gates[key]={pass:value.pass,evidence:reference(dir,at(dir,key+'.json'))};}
    return {a,values};
  };
  const good=make();assert.deepEqual(verifyAcceptanceGates(good.a,dir,K),{pass:true,technical_pass:true,user_visual:{pass:false,observed:false,status:d.status,disposition:d.disposition,authorization_id:d.authorization_id}});
  for(const edit of [x=>x.a.transaction_id='other',x=>x.a.bundle_sha256='0'.repeat(64),x=>x.a.lease_id='other',
    x=>delete x.values.user_visual.authorization,x=>x.values.user_visual.observed=true,x=>x.values.user_visual.pass=true,
    x=>x.values.browser.pass=false,x=>x.values.browser.mobile.width=400,x=>x.values.browser.mode='ISOLATED',x=>x.values.browser.desktop.pass=false,
    x=>x.values.browser.horizontal_overflow=true,x=>x.values.functional.pass=false]){
    const x=make();edit(x);for(const [key,value] of Object.entries(x.values)){atomic(at(dir,key+'.json'),value);x.a.gates[key].evidence=reference(dir,at(dir,key+'.json'));}
    assert.throws(()=>verifyAcceptanceGates(x.a,dir,K));
  }
  const missing=make();fs.unlinkSync(at(dir,'mobile.png'));assert.throws(()=>verifyAcceptanceGates(missing.a,dir,K));
  const normal=make();normal.values.user_visual={pass:true,release:d.release};atomic(at(dir,'user_visual.json'),normal.values.user_visual);
  normal.a.gates.user_visual={pass:true,evidence:reference(dir,at(dir,'user_visual.json'))};assert.deepEqual(verifyAcceptanceGates(normal.a,dir,K),{pass:true});
  const amended=make(),effective={...d.release,web_sha:JP.web_sha},newK=g108JobEffectiveContract(K,{});
  amended.a.release=effective;
  assert.throws(()=>verifyAcceptanceGates(amended.a,dir,newK),/EVIDENCE_INVALID/);
  for(const [key,value]of Object.entries(amended.values)){
    value.release=effective;if(key==='user_visual')value.authorization={...d,release:effective};
    atomic(at(dir,key+'.json'),value);amended.a.gates[key].evidence=reference(dir,at(dir,key+'.json'));
  }
  assert.equal(verifyAcceptanceGates(amended.a,dir,newK).technical_pass,true);
});

import {G111_VISUAL_FOLLOWUP} from '../krm-executor-contract.mjs';
import {G111B_TECHNICAL_CLOSURE,assertG111BClosureBinding} from '../krm-executor-contract.mjs';
import {G111B_CLOSURE_CONTINUATION,validateG111AssetsContinuationAuthority,assertG111BClosureAction,REPOSITORY} from '../krm-v2-authority.mjs';
import {ACCEPTANCE_CONTINUATION_SCHEMA,ACCEPTANCE_ACTIONS,ACCEPTANCE_PATHS,validateAcceptanceContinuation,
  assertAcceptanceRetainedTooling,assertAcceptanceContinuationState,acceptanceVerifierIdentity,validateAcceptanceVerifierProvenance} from '../krm-v2-authority.mjs';
import {sealAcceptanceEvidence} from '../krm-release-executor.mjs';

function notificationProofs(dir,release,transaction_id='arbitrary-notification-transaction'){
  fs.mkdirSync(dir,{recursive:true});
  for(const viewport of ['desktop','mobile'])fs.writeFileSync(at(dir,viewport+'.png'),'isolated screenshot bytes '+viewport);
  const technical={pass:true,transaction_id,release},values={functional:technical,
    browser:{...technical,mode:'TEST_PLAYER_REAL_APP',horizontal_overflow:false,
      desktop:{pass:true,width:1440,height:1000,screenshot:reference(dir,at(dir,'desktop.png'))},
      mobile:{pass:true,width:390,height:844,screenshot:reference(dir,at(dir,'mobile.png'))}},
    user_visual:{pass:false,observed:false,transaction_id,release,status:'NOT_OBSERVED',disposition:'NOTIFICATION_ONLY'}};
  const a={schema_version:'krm-acceptance-v1',transaction_id,lease_id:'fixture-lease',bundle_sha256:'a'.repeat(64),release,gates:{}};
  const save=()=>{for(const [key,v]of Object.entries(values)){atomic(at(dir,key+'.json'),v);a.gates[key]={pass:v.pass,evidence:reference(dir,at(dir,key+'.json'))};}
    atomic(at(dir,'acceptance.json'),a);return {acceptanceFile:at(dir,'acceptance.json'),acceptanceSha256:hash(at(dir,'acceptance.json'))};};
  save();return {a,values,save};
}
const notificationContract={web:{accepted_source_sha:'1'.repeat(40)},native:{accepted_source_sha:'2'.repeat(40)},assets:{git_sha:'3'.repeat(40)}};
const notificationRelease={web_sha:'1'.repeat(40),native_sha:'2'.repeat(40),asset_sha:'3'.repeat(40)};
test('notification closure keeps human false and verifies relocated screenshots',t=>{
  const dir=fs.mkdtempSync(path.join(os.tmpdir(),'notification-'));t.after(()=>fs.rmSync(dir,{recursive:true,force:true}));
  const f=notificationProofs(dir,notificationRelease),result=verifyAcceptanceGates(f.a,dir,notificationContract);
  assert.deepEqual(result,{pass:true,technical_pass:true,user_visual:{pass:false,observed:false,status:'NOT_OBSERVED',disposition:'NOTIFICATION_ONLY'}});
  const ctx={root:dir,txRoot:at(dir,'transaction'),contract:notificationContract};
  const {copied}=sealAcceptanceEvidence(ctx,f.a,at(dir,'acceptance.json'));
  assert.deepEqual(verifyAcceptanceGates(copied,ctx.txRoot,notificationContract),result);
  fs.writeFileSync(at(ctx.txRoot,'acceptance/mobile.png'),'tampered');
  assert.throws(()=>verifyAcceptanceGates(copied,ctx.txRoot,notificationContract),/SCREENSHOT_REQUIRED/);
});
test('notification closure independently rejects missing browser or untruthful human evidence',t=>{
  const dir=fs.mkdtempSync(path.join(os.tmpdir(),'notification-'));t.after(()=>fs.rmSync(dir,{recursive:true,force:true}));
  const edits=[f=>f.values.functional.pass=false,f=>f.values.browser.pass=false,f=>f.values.browser.mode='ISOLATED',
    f=>f.values.browser.desktop.pass=false,f=>f.values.browser.mobile.pass=false,
    f=>f.values.browser.desktop.width=1000,f=>f.values.browser.desktop.height=900,
    f=>f.values.browser.mobile.width=400,f=>f.values.browser.mobile.height=900,
    f=>f.values.browser.horizontal_overflow=true,f=>delete f.values.browser.desktop.screenshot,
    f=>f.values.browser.mobile.screenshot.sha256='0'.repeat(64),f=>f.values.user_visual.observed=true,
    f=>f.values.user_visual.status='OBSERVED',f=>f.values.user_visual.disposition='BYPASS',
    f=>f.values.user_visual.transaction_id='another',f=>f.values.user_visual.release={...notificationRelease,web_sha:'9'.repeat(40)},
    f=>f.values.user_visual.pass=true];
  for(const edit of edits){const f=notificationProofs(dir,notificationRelease);edit(f);f.save();assert.throws(()=>verifyAcceptanceGates(f.a,dir,notificationContract));}
  const missing=notificationProofs(dir,notificationRelease);fs.unlinkSync(at(dir,'mobile.png'));
  assert.throws(()=>verifyAcceptanceGates(missing.a,dir,notificationContract),/ENOENT/);
});
test('notification closure finalizes an applied fixture without replay and preserves outer identity',async t=>{
  const f=fixture();t.after(()=>fs.rmSync(f.base,{recursive:true,force:true}));await run(f);const before=structuredClone(f.calls);
  const dir=at(f.base,'notification'),p=notificationProofs(dir,f.bundle.release,f.opts.transactionId),j=read(at(tx(f),'journal.json'));
  p.a.lease_id=j.lease.lease_id;p.a.bundle_sha256=f.opts.bundleSha256;
  for(const edit of [a=>a.transaction_id='wrong',a=>a.lease_id='wrong',a=>a.bundle_sha256='0'.repeat(64),a=>a.release=notificationRelease]){
    const original=structuredClone(p.a);edit(p.a);await assert.rejects(run(f,'acceptance',p.save()),/ACCEPTANCE_IDENTITY_INVALID/);
    Object.assign(p.a,original);
  }
  p.a.transaction_id=f.opts.transactionId;p.a.lease_id=j.lease.lease_id;p.a.bundle_sha256=f.opts.bundleSha256;p.a.release=f.bundle.release;
  const inputs=p.save();assert.equal((await run(f,'acceptance',inputs)).result,'ACCEPTANCE_VERIFIED');
  assert.equal((await run(f,'finalize',inputs)).result,'FINALIZED');
  assert.deepEqual(f.calls,before);const receipt=read(at(tx(f),'final-receipt.json'));
  assert.equal(receipt.live_acceptance_results.user_visual.pass,false);assert.equal(receipt.live_acceptance_results.user_visual.status,'NOT_OBSERVED');
  assert.equal(read(at(f.root,STATE)).deployment_lease,'RELEASED');assert.equal(fs.existsSync(at(f.root,KRM_LEASE)),false);
});
function acceptanceAuthorityFixture(){
  const old='1'.repeat(40),next='2'.repeat(40),oldFp='3'.repeat(64),nextFp='4'.repeat(64),transaction_id='generic-closure-fixture';
  const d={kind:'NATIVE_SUCCESSOR',release_id:transaction_id,owner_task_id:'fixture-owner',digest:'5'.repeat(64),
    cutover:{executor_exact_sha:old,bundle_sha256:'6'.repeat(64)},executor:{sha256:oldFp}};
  const admission={status:'ACTIVE',owner_task_id:d.owner_task_id,manifest_digest:d.digest,product_version:transaction_id};
  const historical={schema_version:'canonical-deployment-authority-v2',status:'ACTIVE',repository:REPOSITORY,
    tooling_sha:old,executor_fingerprint:oldFp,release_admissions:{[transaction_id]:admission}};
  const x={schema_version:ACCEPTANCE_CONTINUATION_SCHEMA,original:{transaction_id,owner_task_id:d.owner_task_id,executor_sha:old,
    fingerprint:oldFp,authority_sha:'7'.repeat(40),release_digest:d.digest,bundle_sha256:d.cutover.bundle_sha256,
    release_sha256:'8'.repeat(64),producer_release_sha256:'9'.repeat(64)},executor_sha:next,fingerprint:nextFp,
    changed_paths:[...ACCEPTANCE_PATHS].sort(),diff_sha256:'a'.repeat(64),
    closure:{production_root:path.resolve(os.tmpdir(),'closure-root'),lease_id:'fixture-lease',fencing_generation:37,journal_revision:12,allowed_actions:[...ACCEPTANCE_ACTIONS]}};
  const authority={...historical,tooling_sha:next,executor_fingerprint:nextFp,release_admissions:{[transaction_id]:{...admission,executor_continuation:x}}};
  const facts={repository:REPOSITORY,head:next,remote_tooling_sha:next,clean:true,fingerprint:nextFp,
    acceptance_changed_paths:x.changed_paths,acceptance_diff_sha256:x.diff_sha256,acceptance_original_authority_bytes:JSON.stringify(historical)};
  return {d,x,authority,facts};
}
test('notification closure admits only exact verifier delta and closure actions',()=>{
  const f=acceptanceAuthorityFixture();for(const action of ACCEPTANCE_ACTIONS){assert.deepEqual(validateAcceptanceContinuation(f.d,f.authority,f.facts,action),f.x);
    assert.doesNotThrow(()=>assertG111BClosureAction({acceptance_continuation:f.x},action));}
  for(const action of ['apply','upgrade','rollover','resume','abort','recover-runtime','recover-web','mutation-entry']){
    assert.throws(()=>validateAcceptanceContinuation(f.d,f.authority,f.facts,action),/ACTION/);
    assert.throws(()=>assertG111BClosureAction({acceptance_continuation:f.x},action),/ACTION/);}
  for(const edit of [f=>f.x.original.executor_sha='0'.repeat(40),f=>f.x.original.fingerprint='0'.repeat(64),
    f=>f.x.original.bundle_sha256='0'.repeat(64),f=>f.x.original.release_digest='0'.repeat(64),f=>f.x.original.owner_task_id='wrong',
    f=>f.facts.head='0'.repeat(40),f=>f.facts.remote_tooling_sha='0'.repeat(40),f=>f.facts.clean=false,
    f=>f.facts.fingerprint='0'.repeat(64),f=>f.x.changed_paths.push('ops/ro-stack/dashboard/app.js'),
    f=>f.facts.acceptance_diff_sha256='0'.repeat(64),f=>f.authority.release_admissions[f.d.release_id].manifest_digest='0'.repeat(64),
    f=>f.x.closure.allowed_actions.push('apply')]){const f=acceptanceAuthorityFixture();edit(f);assert.throws(()=>validateAcceptanceContinuation(f.d,f.authority,f.facts,'finalize'));}
});
test('notification closure preserves every unchanged tool and abort or helper hash',()=>{
  const f=acceptanceAuthorityFixture(),changed=ACCEPTANCE_PATHS[0],unchanged='ops/ro-stack/krm-abort.mjs';
  const bundle={executor_tooling:[{path:changed,sha256:'1'.repeat(64)},{path:unchanged,sha256:'2'.repeat(64)}],
    abort_tooling:[{path:unchanged,sha256:'2'.repeat(64)},{path:'ops/ro-stack/krm-abort-lineage.mjs',sha256:'3'.repeat(64)}],
    dashboard_caller_helper:{path:'ops/ro-stack/dashboard-caller-job.ps1',sha256:'4'.repeat(64)}};
  const hashes=Object.fromEntries([...bundle.executor_tooling,...bundle.abort_tooling,bundle.dashboard_caller_helper].map(r=>[r.path,r.sha256]));hashes[changed]='9'.repeat(64);
  assert.equal(assertAcceptanceRetainedTooling(bundle,bundle.executor_tooling.map(r=>r.path),p=>hashes[p],[changed]),true);
  for(const p of [unchanged,'ops/ro-stack/krm-abort-lineage.mjs',bundle.dashboard_caller_helper.path]){
    const h={...hashes,[p]:'0'.repeat(64)};assert.throws(()=>assertAcceptanceRetainedTooling(bundle,bundle.executor_tooling.map(r=>r.path),p=>h[p],[changed]),/RETAINED_TOOLING/);}
});
test('notification closure checks fresh applied anchors and refuses existing terminal markers',t=>{
  const root=fs.mkdtempSync(path.join(os.tmpdir(),'closure-anchors-'));t.after(()=>fs.rmSync(root,{recursive:true,force:true}));
  const f=acceptanceAuthorityFixture(),txRoot=at(root,'.local/ro-stack/krm-transactions/'+f.d.release_id),lease={lease_id:'fixture-lease',fencing_generation:37};
  const bundle={sql:[{}],native:[],files:[]};fs.mkdirSync(txRoot,{recursive:true});
  const stages=Object.fromEntries(['sql-0','native','assets','web'].map(s=>{const p=at(txRoot,'stages/'+s+'.json');atomic(p,{result:'COMPLETE'});return [s,reference(root,p)];}));
  const rollbackFile=at(txRoot,'rollback.json'),handoffFile=at(txRoot,'handoff.complete.json');atomic(rollbackFile,{});atomic(handoffFile,{});
  const rollback=reference(root,rollbackFile),j={status:'APPLIED',revision:12,lease,stages,rollback};atomic(at(txRoot,'journal.json'),j);
  const controls={journal:reference(root,at(txRoot,'journal.json'))};
  for(const [key,p]of Object.entries({state:STATE,lease:KRM_LEASE,pending:KRM_PENDING})){atomic(at(root,p),{});controls[key]=reference(root,at(root,p));}
  fs.writeFileSync(at(txRoot,'release-data.json'),'isolated release bytes');f.x.original.release_sha256=hash(at(txRoot,'release-data.json'));
  Object.assign(f.x.closure,{production_root:root,controls,stages,rollback,handoff:reference(root,handoffFile)});
  const ctx={root,txRoot,transactionId:f.d.release_id,lease,bundle};assert.doesNotThrow(()=>assertAcceptanceContinuationState(ctx,{acceptance_continuation:f.x}));
  for(const marker of ['terminal.intent.json','final-receipt.json','closed.json','lease-released.json']){atomic(at(txRoot,marker),{});
    assert.throws(()=>assertAcceptanceContinuationState(ctx,{acceptance_continuation:f.x}),/TERMINAL_OR_RELEASE/);fs.unlinkSync(at(txRoot,marker));}
  for(const key of Object.keys(controls)){const p=at(root,controls[key].path),bytes=fs.readFileSync(p);fs.appendFileSync(p,' ');
    assert.throws(()=>assertAcceptanceContinuationState(ctx,{acceptance_continuation:f.x}));fs.writeFileSync(p,bytes);}
  for(const edit of [j=>j.revision++,j=>j.status='READY',j=>j.lease={...lease,fencing_generation:38},j=>j.stages={}]){
    const changed=structuredClone(j);edit(changed);atomic(at(txRoot,'journal.json'),changed);assert.throws(()=>assertAcceptanceContinuationState(ctx,{acceptance_continuation:f.x}));}
});
test('notification closure terminal provenance binds verifier authority and continuation',()=>{
  const f=acceptanceAuthorityFixture(),authorityHash='b'.repeat(64),identity={executor_sha:f.x.executor_sha,executor_fingerprint:f.x.fingerprint,
    authority_sha:'c'.repeat(40),authority_file_sha256:authorityHash,acceptance_continuation:f.x};
  const receipt={transaction_id:f.d.release_id,owner_task_id:f.d.owner_task_id,lease_id:f.x.closure.lease_id,fencing_generation:37,
    bundle:{sha256:f.d.cutover.bundle_sha256},...acceptanceVerifierIdentity(identity)};
  assert.equal(validateAcceptanceVerifierProvenance(receipt,f.d,f.authority,authorityHash,f.facts),true);
  for(const edit of [r=>delete r.verifier_provenance,r=>r.verifier_provenance.executor_sha='0'.repeat(40),
    r=>r.verifier_provenance.fingerprint='0'.repeat(64),r=>r.verifier_provenance.authority_file_sha256='0'.repeat(64),
    r=>r.verifier_provenance.continuation_sha256='0'.repeat(64),r=>r.verifier_provenance.continuation.original.executor_sha='0'.repeat(40),
    r=>r.lease_id='wrong',r=>r.fencing_generation=38]){const r=structuredClone(receipt);edit(r);assert.throws(()=>validateAcceptanceVerifierProvenance(r,f.d,f.authority,authorityHash,f.facts));}
});
test('G111B executor continuation preserves sealed producer and only permits closure actions',()=>{
  const p=G111B_CLOSURE_CONTINUATION;
  const d={release_id:p.transaction_id,owner_task_id:p.owner,digest:p.release_digest,
    cutover:{executor_exact_sha:p.producer,bundle_sha256:p.bundle_sha256},executor:{sha256:p.producer_fingerprint}};
  const continuation={schema_version:'g111b-technical-closure-continuation-v1',original:p,executor_sha:'a'.repeat(40),fingerprint:'B'.repeat(64)};
  const authority={tooling_sha:continuation.executor_sha,release_admissions:{[p.transaction_id]:{executor_continuation:continuation}}};
  const facts={head:continuation.executor_sha,remote_tooling_sha:continuation.executor_sha,clean:true,repository:REPOSITORY,fingerprint:continuation.fingerprint};
  assert.deepEqual(validateG111AssetsContinuationAuthority(d,authority,facts),continuation);
  for(const change of [x=>x.d.release_id='other',x=>x.d.owner_task_id='other',x=>x.d.digest='0'.repeat(64),
    x=>x.d.cutover.bundle_sha256='0'.repeat(64),x=>x.d.cutover.executor_exact_sha='f'.repeat(40),
    x=>x.d.executor.sha256='0'.repeat(64),x=>x.facts.clean=false,x=>x.facts.fingerprint='0'.repeat(64),
    x=>x.facts.remote_tooling_sha='f'.repeat(40),x=>x.authority.tooling_sha='f'.repeat(40)]){
    const x=structuredClone({d,authority,facts});change(x);assert.throws(()=>validateG111AssetsContinuationAuthority(x.d,x.authority,x.facts));
  }
  const identity={g111b_technical_closure:continuation};
  for(const action of ['health','acceptance','finalize'])assertG111BClosureAction(identity,action);
  for(const action of ['apply','resume','rollover','abort','recover-runtime','recover-web','mutation-entry'])
    assert.throws(()=>assertG111BClosureAction(identity,action),/CLOSURE_ONLY/);
});
test('G111B exact technical closure preserves partial gameplay and human truth',t=>{
  const dir=fs.mkdtempSync(path.join(os.tmpdir(),'g111b-closure-'));
  t.after(()=>fs.rmSync(dir,{recursive:true,force:true}));
  const d=G111B_TECHNICAL_CLOSURE,K={web:{accepted_source_sha:d.release.web_sha},native:{accepted_source_sha:d.release.native_sha},assets:{git_sha:d.release.asset_sha}};
  const make=()=>{
    const fact=data=>({data,sha256:krmDigest(JSON.stringify(data))});
    const bound={transaction_id:d.transaction_id,release:d.release};
    fs.writeFileSync(at(dir,'desktop.jpg'),'isolated desktop fixture');fs.writeFileSync(at(dir,'mobile.jpg'),'isolated mobile fixture');
    const values={functional:{...bound,pass:false,status:'GAMEPLAY_OPEN',
      unresolved:[[150069,'FAIL','SUPPLY_REQUIRED'],[150075,'BLOCKED','HP1'],[150105,'OPEN','SUSTAINED_COMBAT_RECOVERY_UNVERIFIED']].map(([character_id,status,reason])=>
        ({character_id,status,reason,evidence:fact({character_id,status,reason,isolated:true})})),
      followup:{owner:'G8L-108',workline:'G112',evidence:fact({scope:'supply policy and recovery',isolated:true})}},
      browser:{...bound,pass:true,scope:'MAP_LIST_TELEPORT_COOLDOWN_UI',mode:'TEST_PLAYER_REAL_APP',horizontal_overflow:false,
        desktop:{pass:true,width:1440,height:1000,screenshot:reference(dir,at(dir,'desktop.jpg'))},
        mobile:{pass:true,width:390,height:844,screenshot:reference(dir,at(dir,'mobile.jpg'))}},
      user_visual:{...bound,pass:false,observed:false,status:'FRESH_HUMAN_NOT_OBSERVED',
        history:{observed:true,pass:false,transaction_id:G111_VISUAL_FOLLOWUP.transaction_id,user_words:G111_VISUAL_FOLLOWUP.user_report}},
      health:{...bound,pass:true,record:{exit:0,phase:'health',result:{result:'HEALTH_PASS'}}}};
    const a={schema_version:'krm-acceptance-v1',...structuredClone(d),authorization:structuredClone(d),gates:{}};
    return {a,values};
  };
  const save=x=>{for(const [key,value]of Object.entries(x.values)){
    atomic(at(dir,key+'.json'),value);x.a.gates[key]={pass:value.pass,evidence:reference(dir,at(dir,key+'.json'))};
  }return x;};
  const good=save(make()),result=verifyAcceptanceGates(good.a,dir,K);
  assert.equal(result.technical_pass,true);assert.equal(result.pass,false);assert.equal(result.product_pass,false);
  assert.equal(result.disposition,'PARTIAL_UI_PASS_GAMEPLAY_OPEN');assert.equal(result.functional.pass,false);
  assert.equal(result.user_visual.observed,false);assert.equal(result.user_visual.pass,false);assert.equal(result.user_visual.history.pass,false);
  assert.equal(result.functional.unresolved.length,3);assert.equal(result.functional.followup.owner,'G8L-108');
  assertG111BClosureBinding(good.a,d);
  const edits=[x=>x.a.transaction_id='other',x=>x.a.fencing_generation=20,x=>x.a.owner_task_id='other',x=>x.a.lease_id='other',
    x=>x.a.release.web_sha='f'.repeat(40),x=>x.a.release_digest='F'.repeat(64),x=>x.a.bundle_sha256='0'.repeat(64),
    x=>delete x.a.authorization,x=>x.a.disposition='PRODUCT_PASS',x=>x.values.functional.pass=true,
    x=>x.values.functional.status='PASS',x=>x.values.functional.unresolved.pop(),x=>x.values.functional.followup.owner='other',
    x=>x.values.functional.unresolved[0].evidence.data.status='PASS',x=>delete x.values.functional.followup.evidence,
    x=>x.values.user_visual.pass=true,x=>x.values.user_visual.observed=true,x=>x.values.user_visual.history.pass=true,
    x=>delete x.values.user_visual.history,x=>x.values.browser.scope='FULL_PLAYER_E2E',x=>x.values.browser.pass=false,
    x=>x.values.browser.mobile.width=400,x=>x.values.browser.horizontal_overflow=true,x=>x.values.browser.mode='ISOLATED',
    x=>delete x.values.health,x=>x.values.health.pass=false,x=>x.values.health.record.exit=1,
    x=>x.values.health.record.result.result='FAIL',x=>x.values.health.transaction_id='other'];
  for(const edit of edits){const x=make();edit(x);save(x);assert.throws(()=>verifyAcceptanceGates(x.a,dir,K));}
  for(const key of ['transaction_id','owner_task_id','lease_id','fencing_generation','bundle_sha256','release_digest']){
    const live={...d,[key]:key==='fencing_generation'?20:'wrong'};
    assert.throws(()=>assertG111BClosureBinding(good.a,live),/LIVE_BINDING/);
  }
  const missing=save(make());fs.unlinkSync(at(dir,'mobile.jpg'));assert.throws(()=>verifyAcceptanceGates(missing.a,dir,K));
  const tampered=save(make());fs.appendFileSync(at(dir,'desktop.jpg'),'changed');assert.throws(()=>verifyAcceptanceGates(tampered.a,dir,K));
});
test('G111B shared finalize guards still reject live health, stage and content drift',async t=>{
  for(const failure of ['health','stage','bytes']){
    const f=fixture();t.after(()=>fs.rmSync(f.base,{recursive:true,force:true}));
    await run(f);const acceptance=f.acceptance();
    if(failure==='health')f.runtime.counts.map=0;
    if(failure==='stage'){const file=at(tx(f),'journal.json'),j=read(file);delete j.stages.web;atomic(file,j);}
    if(failure==='bytes')fs.appendFileSync(at(f.root,'ops/ro-stack/dashboard/app.js'),'drift');
    await assert.rejects(run(f,'finalize',acceptance));
    assert.equal(fs.existsSync(at(f.root,KRM_LEASE)),true);
    assert.equal(fs.existsSync(at(tx(f),'final-receipt.json')),false);
  }
});
test('G111 visual follow-up records the human FAIL and only closes with technical PASS',t=>{
  const dir=fs.mkdtempSync(path.join(os.tmpdir(),'g111-visual-followup-'));t.after(()=>fs.rmSync(dir,{recursive:true,force:true}));
  const d=G111_VISUAL_FOLLOWUP,K={web:{accepted_source_sha:d.release.web_sha},native:{accepted_source_sha:d.release.native_sha},assets:{git_sha:d.release.asset_sha}};
  const make=()=>{
    fs.writeFileSync(at(dir,'desktop.png'),'isolated screenshot bytes');fs.writeFileSync(at(dir,'mobile.png'),'isolated screenshot bytes');
    const technical={pass:true,transaction_id:d.transaction_id,release:d.release};
    const values={functional:technical,browser:{...technical,mode:'TEST_PLAYER_REAL_APP',horizontal_overflow:false,
      desktop:{pass:true,width:1440,height:1000,screenshot:reference(dir,at(dir,'desktop.png'))},mobile:{pass:true,width:390,height:844,screenshot:reference(dir,at(dir,'mobile.png'))}},
      user_visual:{pass:false,observed:true,transaction_id:d.transaction_id,release:d.release,authorization:d,user_words:d.user_report,
        classification:d.classification,status:d.status,disposition:d.disposition}};
    const a={transaction_id:d.transaction_id,lease_id:d.lease_id,bundle_sha256:d.bundle_sha256,release:d.release,gates:{}};
    for(const [key,value] of Object.entries(values)){atomic(at(dir,key+'.json'),value);a.gates[key]={pass:value.pass,evidence:reference(dir,at(dir,key+'.json'))};}
    return {a,values};
  };
  const good=make();
  assert.deepEqual(verifyAcceptanceGates(good.a,dir,K),{pass:true,technical_pass:true,user_visual:{pass:false,observed:true,status:d.status,disposition:d.disposition,authorization_id:d.authorization_id}});
  for(const edit of [x=>x.a.transaction_id='other',x=>x.a.bundle_sha256='0'.repeat(64),x=>x.a.lease_id='other',x=>x.a.release={...d.release,web_sha:'f'.repeat(40)},
    x=>delete x.values.user_visual.authorization,x=>x.values.user_visual.authorization={...d,fencing_generation:21},
    x=>x.values.user_visual.observed=false,x=>x.values.user_visual.pass=true,x=>x.values.user_visual.user_words='OK',
    x=>x.values.user_visual.status='HUMAN_VISUAL_PASS',x=>x.values.user_visual.disposition='NON_BLOCKING_BY_EXPLICIT_USER_DIRECTION',
    x=>delete x.values.user_visual.classification,
    x=>x.values.browser.pass=false,x=>x.values.browser.mobile.width=400,x=>x.values.browser.mode='ISOLATED',x=>x.values.browser.desktop.pass=false,
    x=>x.values.browser.horizontal_overflow=true,x=>x.values.functional.pass=false,x=>x.values.functional.transaction_id='other']){
    const x=make();edit(x);for(const [key,value] of Object.entries(x.values)){atomic(at(dir,key+'.json'),value);x.a.gates[key].evidence=reference(dir,at(dir,key+'.json'));}
    assert.throws(()=>verifyAcceptanceGates(x.a,dir,K));
  }
  const missing=make();fs.unlinkSync(at(dir,'desktop.png'));assert.throws(()=>verifyAcceptanceGates(missing.a,dir,K));
  // A G108-shaped unobserved deferral cannot borrow the G111 disposition.
  const borrowed=make();borrowed.values.user_visual={pass:false,observed:false,transaction_id:d.transaction_id,release:d.release,
    authorization:G108_VISUAL_DEFERRAL,status:G108_VISUAL_DEFERRAL.status,disposition:G108_VISUAL_DEFERRAL.disposition};
  atomic(at(dir,'user_visual.json'),borrowed.values.user_visual);borrowed.a.gates.user_visual.evidence=reference(dir,at(dir,'user_visual.json'));
  assert.throws(()=>verifyAcceptanceGates(borrowed.a,dir,K),/G111_VISUAL_FOLLOWUP/);
});
