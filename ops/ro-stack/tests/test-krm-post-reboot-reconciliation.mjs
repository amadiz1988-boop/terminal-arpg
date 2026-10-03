import {collectDeploymentState} from '../krm-live-state-collector.mjs';
import {validationEvidence,profileValidation} from '../krm-accelerator-evidence.mjs';
import {deployPlan,validationReuse,oauthBinding} from '../krm-deploy-plan.mjs';
import {FAILURE_CATALOG,FAILURE_CATALOG_VERSION,failureSignature} from '../krm-deployment-failures.mjs';
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import {fileURLToPath} from 'node:url';
import {spawnSync} from 'node:child_process';
import {randomUUID} from 'node:crypto';
import {recoverG95StaleExecutorLock} from '../krm-g95-stale-lock-recovery.mjs';
import {G95_TERMINAL_RESUME_SCHEMA,TERMINAL_RESUME_LOCK_RECEIPT,TERMINAL_RESUME_CLAIM} from '../krm-g95-terminal-resume.mjs';
import {fixture} from './krm-release-data-fixture.mjs';
import {webFixture} from './krm-web-only-fixture.mjs';
import {G95_ADOPTION_SCHEMA,G95_ADOPTION_TUPLE,G95_BRIDGE_AUTHORITY,G95_BRIDGE_TOOLING,adoptionWrites} from '../krm-g95-tooling-adoption.mjs';
import {executeG95,verifyRebootDashboardOwnership} from '../krm-web-only-executor.mjs';
import {STATE,at,hash,read,writeNew,reference} from '../krm-executor-contract.mjs';
import {KRM_LEASE,KRM_PENDING} from '../krm-successor-contract.mjs';
import {sealReleaseData,dataHash,bytesHash,fixedExecutorIdentity} from '../krm-release-data.mjs';
import {KRM} from '../krm-release-identity.mjs';
import {manifestDigest} from '../web-complete-manifest.mjs';
import {TOOLING_REF,AUTHORITY_REF,AUTHORITY_PATH,G104_MONITOR_SCOPE,REPOSITORY,validateContinuationAuthority,validateToolingAuthority} from '../krm-v2-authority.mjs';
import {REBOOT_SCHEMA,REBOOT_AUTH_SCHEMA,REBOOT_POLICY_SCHEMA,REBOOT_ACTIONS,LIFECYCLE_SCHEMA,continuationDashboardOwnership} from '../krm-post-reboot-reconciliation.mjs';
const root=fileURLToPath(new URL('../../..',import.meta.url)),oldSHA='e'.repeat(40),newSHA='f'.repeat(40);
const tree=r=>fs.readdirSync(r,{withFileTypes:true}).flatMap(e=>e.isDirectory()?tree(at(r,e.name)):[[at(r,e.name),hash(at(r,e.name))]]);
// Isolated stand-in for the sealed complete-manifest dashboard-service.ps1 row.
const DASHBOARD_SERVICE={path:'ops/ro-stack/dashboard-service.ps1',sha256:'D'.repeat(64)};
const dashboardCtx=()=>({root,bundle:{dashboard_ownership:'krm-dashboard-caller-ownership-v2',
  dashboard_caller_helper:{path:'ops/ro-stack/dashboard-caller-job.ps1',sha256:hash(at(root,'ops/ro-stack/dashboard-caller-job.ps1'))},files:[DASHBOARD_SERVICE]}});
// dashboard-caller-job-v1 proof shape as emitted by Start-DashboardWithCallerJob.
function callerProof(node,{token='c'.repeat(32),state,service=DASHBOARD_SERVICE}={}){
  const v={pid:node.pid,started_at:node.started_at,executable_path:node.executable_path,executable_sha256:node.sha256,
    parent_pid:node.parent_pid,account:node.account,in_any_job:node.in_any_job};
  const owner={pid:7001,started_at:'2026-10-01T15:30:00.0000000Z',account:node.account,in_any_job:true};
  return {schema_version:'dashboard-caller-job-v1',token,caller:{pid:7000,account:node.account},
    caller_job:{name:'Local\\CI824_DashboardCaller_'+token,limit_flags:8192,kill_on_job_close:true,owner,known_member:true,closed:true,owner_terminated:true},
    launcher:{caller:{pid:owner.pid,started_at:owner.started_at,account:node.account},worker:{pid:7002,account:node.account,in_any_job:false},
      child:{pid:node.parent_pid,account:node.account,in_any_job:false}},
    service_sha256:service.sha256,helper_sha256:dashboardCtx().bundle.dashboard_caller_helper.sha256,
    node:{...v},before:{...v},after_activity:{...v},caller_job_member_before:false,caller_job_member_after:false,caller_job_member:false,
    caller_end_survival:'PASS',ownership_state:state??(node.in_any_job?'SELF_OWNED_JOB':'NO_JOB'),
    health_uri:'http://127.0.0.1:8788/api/health',request_sha256:'b'.repeat(64)};
}
async function applied(t,options={}){
  const {adoption=false,executorSHA=oldSHA,validationProfile}=typeof options==='string'?{executorSHA:options}:options;
  const f=await fixture(t,adoption?(t,profile)=>webFixture(t,{...profile,fixtureOwner:G95_ADOPTION_TUPLE.owner_task_id,
    fixtureRetainedPaths:[DASHBOARD_SERVICE.path]}):webFixture);
  if(validationProfile)f.args.validationProfile=validationProfile;
  if(adoption){
    f.b.current_fence=16;f.b.transaction.fence=16;f.b.state.fencing_generation=16;
    f.write(f.root,STATE,f.b.state);f.b.state_sha256=hash(at(f.root,STATE));
    f.configure(G95_ADOPTION_TUPLE.transaction_id,f.profile.sha);
    f.newTx=at(f.root,'.local/ro-stack/krm-transactions/'+f.args.transactionId);
    f.runtime.dashboard_pid=12412;
  }
  const historicalSHA=adoption?'06bb48e0f355f6aad6aff82442900c17749d95c3':executorSHA,producerSHA=adoption?G95_BRIDGE_TOOLING:newSHA;
  const producerFP=adoption?'E63CDF0A32B9E07451F69FD5E948590A8AAA8264B6B7C9EBC2B1CE48F00765D6':fixedExecutorIdentity(root).sha256;
  const d=structuredClone(f.m.release_data);
  d.cutover={schema_version:'krm-canonical-cutover-v2',product_version:'test-'+d.release_id,executor_exact_sha:historicalSHA,
    sql_identity:dataHash(f.b.sql),config_identity:dataHash(f.b.config||[]),
    web_overlay_chain:[{transaction_id:d.predecessor.product.deploy_id,final_receipt_sha256:d.predecessor.product.receipt_sha256}],
    mutation_scope:['WEB'],bundle_sha256:null,rollback:{strategy:'EXACT_OWNED_PREIMAGES_RETAIN_SQL',automatic_destructive_sql:false,
      preimages_sha256:dataHash(d.changes.map(({path,before_sha256})=>({path,before_sha256})))}};
  f.m.release_data=sealReleaseData(d);f.args.releaseAuthority.manifest_digest=f.m.release_data.digest;
  f.m.manifest_digest=manifestDigest(f.m);f.write(f.stage,'manifest.json',f.m);f.args.manifestSha256=hash(f.args.manifestFile);
  f.runtime.services={};
  for(const [i,n] of ['dashboard','database'].entries()){
    const exe=at(f.root,n+'.exe');fs.writeFileSync(exe,'accepted '+n);
    f.runtime.counts[n]=1;f.runtime.services[n]={pid:n==='dashboard'?f.runtime.dashboard_pid:f.runtime.database_pid,
      executable_path:exe,sha256:hash(exe),started_at:'2026-09-29T12:00:00Z',parent_pid:4,
      account:'NT AUTHORITY\\SYSTEM',in_any_job:false};
  }
  const service=adoption?f.b.baseline.find(r=>r.path===DASHBOARD_SERVICE.path):DASHBOARD_SERVICE;
  if(adoption){
    const deploy=f.adapter.deploy;
    f.adapter.deploy=async intent=>{
      await deploy(intent);f.runtime.dashboard_pid=11380;f.runtime.services.dashboard.pid=11380;
      const receipt=read(at(f.root,intent.receipt_path));
      Object.assign(receipt,{dashboard_pid_before:12412,dashboard_pid_after:11380,
        dashboard_caller_job_proof:callerProof(f.runtime.services.dashboard,{service})});
      f.write(f.root,intent.receipt_path,receipt);
    };
  }
  await f.admit();
  if(adoption){
    await executeG95({...f.args,action:'seal'});
    // Synthetic setup only: bind the isolated lease to the exact authorized tuple.
    for(const [dir,name] of [[f.newTx,'web-only-plan.json'],[f.newTx,'journal.json'],[f.root,KRM_LEASE],[f.root,KRM_PENDING]]){
      const v=read(at(dir,name));(v.lease||v).lease_id=G95_ADOPTION_TUPLE.lease_id;f.write(dir,name,v);
    }
  }
  await f.apply();f.accept();
  f.history=Object.fromEntries(['admission.json','manifest.json','journal.json','web-only-plan.json','web.intent.json'].map(n=>[n,hash(at(f.newTx,n))]));
  f.j=read(at(f.newTx,'journal.json'));f.oldNative=structuredClone(f.runtime.processes);
  f.oldProduct=read(at(f.root,STATE)).current_deploy_id;
  f.adapter.dashboardService=service;
  // A completed prior lifecycle attempt whose exact caller-job proof binds the current Dashboard.
  f.priorLifecycle=(n=1)=>{
    const dir=at(f.newTx,'post-reboot-lifecycle');fs.mkdirSync(dir,{recursive:true});
    const res=at(dir,'attempt-'+n+'.dashboard.json');
    writeNew(at(dir,'attempt-'+n+'.intent.json'),{schema_version:LIFECYCLE_SCHEMA,attempt:n,fixture:'PRIOR_LIFECYCLE'});
    writeNew(res,{schema_version:'krm-post-reboot-lifecycle-dashboard-v1',attempt:n,result:'DETACHED',proof:callerProof(f.runtime.services.dashboard,{service})});
    writeNew(at(dir,'attempt-'+n+'.receipt.json'),{schema_version:LIFECYCLE_SCHEMA,result:'DETACHED',attempt:n,dashboard_ownership:{proof:reference(f.root,res)}});
  };
  f.reboot=({priorLifecycle=true}={})=>{
    const boot=new Date(Date.parse(read(at(f.newTx,'admission.json')).admitted_at)+1000).toISOString();
    f.runtime.host_boot={source:'Win32_OperatingSystem.LastBootUpTime',host_id:'isolated-host',boot_utc:boot};
    const start=new Date(Date.parse(boot)+60000).toISOString();f.adapter.clock=()=>new Date(Date.parse(boot)+120000).toISOString();
    for(const [i,n] of ['login','char','map'].entries()){
      f.runtime.pids[n]=4100+i;f.runtime.processes[n].pid=4100+i;f.runtime.processes[n].started_at=start;
      f.runtime.native_port_owners[n]=[4100+i];
    }
    for(const [i,n] of ['dashboard','database'].entries()){
      const pid=adoption&&n==='dashboard'?9140:5100+i;
      f.runtime.services[n].pid=pid;f.runtime.services[n].started_at=start;
      f.runtime[n==='dashboard'?'dashboard_pid':'database_pid']=pid;
    }
    f.runtime.procdump_receipt={procdumpAttachStatus:'ATTACHED',mapPid:f.runtime.pids.map,procdumpAttachedPid:f.runtime.pids.map,
      procdumpProcessId:6100,mapStartTimeUtc:start};
    f.runtime.procdump_process_identity={PROCESS_IDENTITY_MATCH:'YES',target_pid:f.runtime.pids.map,
      procdump_target_pid:f.runtime.pids.map,procdump_pid:6100,process_alive:true};
    f.runtime.procdump_account='NT AUTHORITY\\SYSTEM';
    const q={schema_version:REBOOT_AUTH_SCHEMA,status:'ACTIVE',transaction_id:f.args.transactionId,owner_task_id:f.args.owner,
      release_manifest_digest:f.m.release_data.digest,historical_executor_sha:historicalSHA,historical_executor_fingerprint:f.m.release_data.executor.sha256,
      successor_executor_sha:producerSHA,successor_executor_fingerprint:producerFP,
      admission_sha256:f.history['admission.json'],manifest_sha256:f.history['manifest.json'],
      fence:f.j.lease.fencing_generation,lease_id:f.j.lease.lease_id,host_id:'isolated-host',boot_utc:boot,
      recovery_window_seconds:86400,max_reconciliations:1,allowed_actions:REBOOT_ACTIONS,
      complete_file_count:f.m.files.length,mutation_file_count:f.m.release_data.changes.length,inherited_mp4_count:0,
      service_baselines:structuredClone(f.runtime.services)};
    const authority={schema_version:'canonical-deployment-authority-v2',status:'ACTIVE',repository:REPOSITORY,tooling_ref:TOOLING_REF,
      tooling_sha:producerSHA,executor_fingerprint:q.successor_executor_fingerprint,
      executor_schema:f.m.release_data.executor.schema_version,release_manifest_schema:f.m.release_data.schema_version,
      release_admissions:{[f.args.transactionId]:{status:'ACTIVE',owner_task_id:f.args.owner,manifest_digest:f.m.release_data.digest,
        product_version:f.m.release_data.cutover.product_version,executor_sha:historicalSHA,
        executor_fingerprint:q.historical_executor_fingerprint}},runtime_continuations:{[f.args.transactionId]:q}};
    f.args.postRebootContinuation=true;f.args.continuationAuthority={authority,authoritySha:adoption?G95_BRIDGE_AUTHORITY:'d'.repeat(40),
      facts:{head:producerSHA,remote_tooling_sha:producerSHA,clean:true,repository:REPOSITORY,fingerprint:producerFP}};
    f.q=q;if(priorLifecycle)f.priorLifecycle();return f;
  };
  f.preflight=()=>executeG95({...f.args,action:'post-reboot-preflight',execute:false});
  f.reconcile=()=>executeG95({...f.args,action:'post-reboot-reconcile'});
  return f;
}

async function adoptionFixture(t){
  const f=(await applied(t,{adoption:true})).reboot();await f.reconcile();
  const prior=f.args.continuationAuthority,oldBytes=JSON.stringify(prior.authority,null,2)+'\n';
  const x={schema_version:G95_ADOPTION_SCHEMA,status:'ACTIVE',tuple:{...G95_ADOPTION_TUPLE},deployment_root:f.root,
    open_drift:{production_drift:'OPEN',drift_reason:'KRM_WEB_ONLY_PENDING'},allowed_writes:adoptionWrites(),
    release_manifest_digest:f.m.release_data.digest,bridge:reference(f.root,at(f.newTx,'post-reboot-reconciliation.json')),
    deploy_receipt:f.j.stages.web,
    anchors:{admission_sha256:hash(at(f.newTx,'admission.json')),manifest_sha256:hash(at(f.newTx,'manifest.json')),
      journal_sha256:hash(at(f.newTx,'journal.json')),lease_sha256:hash(at(f.root,KRM_LEASE)),pending_sha256:hash(at(f.root,KRM_PENDING)),
      production_state_sha256:hash(at(f.root,STATE))},
    producer:{tooling_sha:G95_BRIDGE_TOOLING,fingerprint:prior.facts.fingerprint,authority_sha:G95_BRIDGE_AUTHORITY,
      authority_file_sha256:bytesHash(oldBytes),continuation_sha256:dataHash(f.q)},
    verifier:{tooling_sha:'1'.repeat(40),fingerprint:fixedExecutorIdentity(root).sha256},allowed_actions:['health','acceptance','finalize']};
  const authority={...structuredClone(prior.authority),tooling_sha:x.verifier.tooling_sha,executor_fingerprint:x.verifier.fingerprint,g95_tooling_adoption:x};
  f.args.continuationAuthority={authority,authoritySha:'2'.repeat(40),facts:{...prior.facts,head:x.verifier.tooling_sha,
    remote_tooling_sha:x.verifier.tooling_sha,fingerprint:x.verifier.fingerprint,historical_authority_bytes:oldBytes}};
  f.adoption=x;f.sealed=Object.fromEntries(['admission.json','manifest.json','web-only-plan.json','web.intent.json',
    'post-reboot-reconciliation.json','post-reboot.intent.json'].map(n=>[at(f.newTx,n),hash(at(f.newTx,n))]));
  f.sealed[at(f.root,f.j.stages.web.path)]=hash(at(f.root,f.j.stages.web.path));
  f.assertSealed=()=>{for(const [file,digest] of Object.entries(f.sealed))assert.equal(hash(file),digest);assert.equal(f.counters.deploy,1);};
  return f;
}
test('sealed G95 adoption whole executor finalizes three independent identities and consumes once',async t=>{
  const f=await adoptionFixture(t);
  assert.equal(read(at(f.newTx,'admission.json')).runtime.dashboard_pid,12412);
  assert.equal(read(at(f.root,f.j.stages.web.path)).dashboard_pid_after,11380);assert.equal(f.runtime.dashboard_pid,9140);
  assert.equal((await executeG95({...f.args,action:'health'})).result,'HEALTH_PASS');
  assert.equal((await executeG95({...f.args,action:'acceptance'})).product_promoted,false);
  assert.equal((await f.finish()).result,'FINALIZED');f.assertSealed();
  const receipt=read(at(f.newTx,'final-receipt.json'));
  assert.equal(receipt.executor_sha,f.m.release_data.cutover.executor_exact_sha);
  assert.equal(receipt.tooling_adoption.executing_tooling.tooling_sha,f.adoption.verifier.tooling_sha);
  assert.equal(receipt.tooling_adoption.authorization_sha256,dataHash(f.adoption));
  assert.equal(receipt.tooling_adoption.bridge_producer.tooling_sha,G95_BRIDGE_TOOLING);
  assert.equal(read(at(f.root,STATE)).production_drift,'CLOSED');
  await assert.rejects(f.finish,/G95_ADOPTION_ALREADY_CONSUMED/);f.assertSealed();
});
const adoptionAuthorityFailures=[
  ['missing authorization',f=>delete f.args.continuationAuthority.authority.g95_tooling_adoption],
  ['disabled authorization',f=>f.adoption.status='SOURCE_ONLY_REVIEW_NOT_AUTHORITY'],
  ['wrong deployment root',f=>f.adoption.deployment_root=at(f.root,'other')],
  ['wrong transaction',f=>f.adoption.tuple.transaction_id='OTHER'],
  ['wrong owner',f=>f.adoption.tuple.owner_task_id='OTHER'],
  ['wrong lease',f=>f.adoption.tuple.lease_id='OTHER'],
  ['wrong fence',f=>f.adoption.tuple.fence++],
  ['wrong release',f=>f.adoption.release_manifest_digest='0'.repeat(64)],
  ['broader writes',f=>f.adoption.allowed_writes.push('payload')],
  ['wrong drift reason',f=>f.adoption.open_drift.drift_reason='OTHER'],
  ['wrong producer tooling',f=>f.adoption.producer.tooling_sha='3'.repeat(40)],
  ['wrong producer fingerprint',f=>f.adoption.producer.fingerprint='0'.repeat(64)],
  ['wrong producer authority',f=>f.adoption.producer.authority_sha='3'.repeat(40)],
  ['wrong authority blob hash',f=>f.adoption.producer.authority_file_sha256='0'.repeat(64)],
  ['wrong continuation hash',f=>f.adoption.producer.continuation_sha256='0'.repeat(64)],
  ['wrong verifier head',f=>f.args.continuationAuthority.facts.head='3'.repeat(40)],
  ['wrong canonical advertised head',f=>f.args.continuationAuthority.facts.remote_tooling_sha='3'.repeat(40)],
  ['dirty verifier',f=>f.args.continuationAuthority.facts.clean=false],
  ['wrong code closure',f=>f.args.continuationAuthority.facts.fingerprint='0'.repeat(64)],
  ['wrong repository',f=>f.args.continuationAuthority.facts.repository='OTHER'],
  ['untrusted root',f=>f.args.continuationAuthority.authority.status='DRAFT'],
  ['unknown extension',f=>f.adoption.next_successor='3'.repeat(40)],
  ['chained producer',f=>f.adoption.producer.tooling_sha=f.adoption.verifier.tooling_sha],
  ['recursive historical authority',f=>{const r=f.args.continuationAuthority,o=JSON.parse(r.facts.historical_authority_bytes);
    o.g95_tooling_adoption={};r.facts.historical_authority_bytes=JSON.stringify(o);f.adoption.producer.authority_file_sha256=bytesHash(r.facts.historical_authority_bytes);}],
  ['wrong bridge hash',f=>f.adoption.bridge.sha256='0'.repeat(64)],
  ['wrong deploy receipt hash',f=>f.adoption.deploy_receipt.sha256='0'.repeat(64)],
  ['default invocation',f=>f.args.postRebootContinuation=false],
  ...['admission','manifest','journal','lease','pending','production_state'].map(n=>['wrong '+n+' anchor',f=>f.adoption.anchors[n+'_sha256']='0'.repeat(64)])
];
for(const [name,change] of adoptionAuthorityFailures)test('sealed G95 adoption rejects '+name,async t=>{
  const f=await adoptionFixture(t);change(f);const before=tree(f.root);
  await assert.rejects(f.finish);assert.deepEqual(tree(f.root),before);f.assertSealed();
});
test('sealed G95 adoption permits only explicit health acceptance finalize',async t=>{
  const f=await adoptionFixture(t),before=tree(f.root);
  for(const action of ['prepare','admit','seal','apply','resume','rollback','post-reboot-preflight','post-reboot-reconcile','post-reboot-lifecycle'])
    await assert.rejects(()=>executeG95({...f.args,action}));
  assert.deepEqual(tree(f.root),before);f.assertSealed();
});
for(const point of ['terminal-intent','final-final-receipt.json','final-journal.json','final-'+STATE,
  'final-closed.json','final-'+KRM_PENDING,'final-'+KRM_LEASE,'final-lease-released.json'])
test('sealed G95 adoption interruption '+point+' preserves reservation and exact recovery',async t=>{
  const f=await adoptionFixture(t);f.adapter.cut=p=>{if(p===point)throw Error('isolated crash');};
  await assert.rejects(f.finish,/isolated crash/);const intent=hash(at(f.newTx,'terminal.intent.json'));
  delete f.adapter.cut;
  if(point==='final-lease-released.json')await assert.rejects(f.finish,/ALREADY_CONSUMED/);else assert.equal((await f.finish()).result,'FINALIZED');
  assert.equal(hash(at(f.newTx,'terminal.intent.json')),intent);f.assertSealed();
});
for(const point of adoptionWrites())test('sealed G95 adoption rechecks state at write boundary '+point,async t=>{
  const f=await adoptionFixture(t);let before;
  f.adapter.cut=p=>{if(p==='adoption-before-'+point){const state=read(at(f.root,STATE));state.fencing_generation++;
    f.write(f.root,STATE,state);before=tree(f.root).filter(([file])=>!file.endsWith('executor.lock.json'));}};
  await assert.rejects(f.finish);assert.ok(before,'write boundary was reached');
  assert.deepEqual(tree(f.root),before);f.assertSealed();
});
const adoptionBoundaryFailures=[
  ['PID reuse start time',f=>f.runtime.services.dashboard.started_at=new Date(Date.parse(f.runtime.services.dashboard.started_at)+1).toISOString()],
  ['host boot',f=>f.runtime.host_boot.boot_utc=new Date(Date.parse(f.q.boot_utc)+1).toISOString()],
  ['executable bytes',f=>fs.appendFileSync(f.runtime.services.dashboard.executable_path,'drift')],
  ['endpoint health',f=>f.runtime.counts.dashboard=0],
  ['lease identity',f=>{const v=read(at(f.root,KRM_LEASE));v.lease_id='OTHER';f.write(f.root,KRM_LEASE,v);}],
  ['pending identity',f=>{const v=read(at(f.root,KRM_PENDING));v.owner_task_id='OTHER';f.write(f.root,KRM_PENDING,v);}],
  ['competing deployment',f=>writeNew(at(f.root,'.local/ro-stack/dashboard-deploy.lock'),{pid:process.pid})],
  ['executor lock ownership',f=>{const v=read(at(f.newTx,'executor.lock.json'));v.token='OTHER';f.write(f.newTx,'executor.lock.json',v);}],
  ['authority changes after validation',f=>f.args.continuationAuthority.authoritySha='4'.repeat(40)],
  ['closure changes after validation',f=>f.args.continuationAuthority.facts.fingerprint='0'.repeat(64)],
  ['sealed bridge changes',f=>fs.appendFileSync(at(f.newTx,'post-reboot-reconciliation.json'),' ')],
  ['receipt changes',f=>fs.appendFileSync(at(f.root,f.j.stages.web.path),' ')],
  ['acceptance changes',f=>fs.appendFileSync(f.args.acceptanceFile,' ')]
];
for(const [name,change] of adoptionBoundaryFailures)test('sealed G95 adoption rejects boundary '+name,async t=>{
  const f=await adoptionFixture(t);let hit=false;
  f.adapter.cut=p=>{if(p==='adoption-before-terminal.intent.json'){hit=true;change(f);}};
  await assert.rejects(f.finish);assert.equal(hit,true);assert.equal(fs.existsSync(at(f.newTx,'terminal.intent.json')),false);
  assert.equal(fs.existsSync(at(f.newTx,'final-receipt.json')),false);assert.equal(f.counters.deploy,1);
});
test('sealed G95 adoption competing executor cannot reserve and changed successor cannot resume',async t=>{
  const f=await adoptionFixture(t);writeNew(at(f.newTx,'executor.lock.json'),{transaction_id:f.args.transactionId,pid:process.pid,token:'other'});
  await assert.rejects(f.finish,/KRM_EXECUTOR_BUSY/);fs.unlinkSync(at(f.newTx,'executor.lock.json'));
  f.adapter.cut=p=>{if(p==='terminal-intent')throw Error('isolated crash');};await assert.rejects(f.finish,/isolated crash/);delete f.adapter.cut;
  const before=tree(f.root),r=f.args.continuationAuthority;
  f.adoption.verifier.tooling_sha='3'.repeat(40);r.authority.tooling_sha='3'.repeat(40);r.facts.head='3'.repeat(40);r.facts.remote_tooling_sha='3'.repeat(40);
  await assert.rejects(f.finish,/TERMINAL_INTENT_CHANGED/);assert.deepEqual(tree(f.root),before);
});
for(const name of ['terminal.intent.json','web-only-plan.json'])test('sealed G95 adoption rechecks reserved artifact '+name,async t=>{
  const f=await adoptionFixture(t);let changed=false;
  f.adapter.cut=p=>{if(p==='adoption-before-final-receipt.json'){
    const v=read(at(f.newTx,name));v.unexpected='changed after initial validation';f.write(f.newTx,name,v);changed=true;
  }};
  await assert.rejects(f.finish,/G95_ADOPTION_ARTIFACT_CHANGED|G95_TERMINAL_INTENT_CHANGED/);
  assert.equal(changed,true);assert.equal(fs.existsSync(at(f.newTx,'final-receipt.json')),false);assert.equal(f.counters.deploy,1);
});
for(const change of ['runtime','authority'])test('sealed G95 adoption partial commit resume rejects changed '+change,async t=>{
  const f=await adoptionFixture(t);
  f.adapter.cut=p=>{if(p==='final-final-receipt.json')throw Error('partial commit');};
  await assert.rejects(f.finish,/partial commit/);delete f.adapter.cut;
  if(change==='runtime')f.runtime.services.dashboard.started_at=new Date(Date.parse(f.runtime.services.dashboard.started_at)+1).toISOString();
  else f.args.continuationAuthority.authoritySha='4'.repeat(40);
  const before=tree(f.root);await assert.rejects(f.finish);assert.deepEqual(tree(f.root),before);f.assertSealed();
});
test('valid reboot bridges immutable history and permits acceptance/finalize using the same KRM engine',async t=>{
  const f=(await applied(t)).reboot(),before=tree(f.root);
  const one=await f.preflight(),two=await f.preflight();assert.deepEqual(one,two);assert.deepEqual(tree(f.root),before);
  assert.equal(one.result,'POST_REBOOT_PREFLIGHT_PASS');assert.equal(one.evidence.created_at,null);
  assert.equal((await f.reconcile()).result,'POST_REBOOT_RECONCILED');
  assert.equal(read(at(f.root,STATE)).current_deploy_id,f.oldProduct);
  for(const [p,h] of Object.entries(f.history))assert.equal(hash(at(f.newTx,p)),h);
  assert.equal(f.counters.deploy,1);assert.equal((await executeG95({...f.args,action:'health'})).result,'HEALTH_PASS');
  assert.equal((await executeG95({...f.args,action:'acceptance'})).product_promoted,false);
  await f.finish();await f.finish();
  const r=read(at(f.newTx,'final-receipt.json'));
  assert.equal(r.executor_sha,oldSHA);assert.equal(r.runtime_reconciliation.sha256,hash(at(f.newTx,'post-reboot-reconciliation.json')));
  assert.deepEqual(r.native_identity,read(at(f.newTx,'admission.json')).native_identity);
  assert.equal(r.continuation_native_identity.map.pid,4102);assert.equal(f.counters.deploy,1);
  assert.equal(read(at(f.newTx,'post-reboot-reconciliation.json')).schema_version,REBOOT_SCHEMA);
  assert.equal(read(at(f.root,STATE)).current_deploy_id,f.args.transactionId);
});
const failures=[
  ['A PID changed without reboot proof',f=>delete f.runtime.host_boot],
  ['B binary bytes changed',f=>fs.appendFileSync(f.runtime.processes.map.executable_path,'drift')],
  ['C executable path changed',f=>f.runtime.processes.map.executable_path=at(f.root,'wrong.exe')],
  ['D manifest bytes changed',f=>fs.appendFileSync(at(f.newTx,'manifest.json'),' ')],
  ['E configuration bytes changed',f=>fs.appendFileSync(at(f.root,f.b.config[0].path),'drift')],
  ['F SQL identity changed',f=>f.classifications[0].state='BEFORE'],
  ['G private asset bytes changed',f=>fs.appendFileSync(at(f.root,f.m.files.find(x=>x.source_class==='PRIVATE_ASSET_RELEASE').path),'drift')],
  ['H duplicate Native runtime',f=>f.runtime.counts.login=2],
  ['I OpenKore process present',f=>f.runtime.openkore_runtime_count=1],
  ['J ProcDump missing',f=>f.runtime.procdump_receipt=null],
  ['K ProcDump targets old PID',f=>f.runtime.procdump_process_identity.procdump_target_pid=24776],
  ['L Native still job owned',f=>f.runtime.processes.map.in_any_job=true],
  ['M wrong owner',f=>f.args.owner='OTHER_OWNER'],
  ['N wrong transaction',f=>f.args.transactionId='OTHER_TX'],
  ['O wrong fence',f=>{const s=read(at(f.root,STATE));s.fencing_generation++;f.write(f.root,STATE,s);}],
  ['P wrong lease',f=>{const s=read(at(f.root,KRM_LEASE));s.lease_id='another';f.write(f.root,KRM_LEASE,s);}],
  ['Q journal is not APPLIED revision 2',f=>{const s=read(at(f.newTx,'journal.json'));s.revision=3;f.write(f.newTx,'journal.json',s);}],
  ['R original admission bytes changed',f=>fs.appendFileSync(at(f.newTx,'admission.json'),' ')],
  ['S stale receipt',async f=>{await f.reconcile();f.runtime.services.dashboard.pid++;f.runtime.dashboard_pid++;}],
  ['T receipt for another boot',async f=>{await f.reconcile();f.runtime.host_boot.boot_utc=new Date(Date.parse(f.q.boot_utc)+1000).toISOString();}],
  ['U second reconciliation with unsupported process identity',async f=>{await f.reconcile();f.runtime.processes.map.started_at=new Date(Date.parse(f.q.boot_utc)+61000).toISOString();}],
  ['V normal continuity gate still rejects PID/start changes',f=>{f.args.postRebootContinuation=false;f.preflight=()=>executeG95({...f.args,action:'health'});}]
];
for(const [name,change] of failures)test('negative '+name,async t=>{
  const f=(await applied(t)).reboot();await change(f);const before=tree(f.root);
  await assert.rejects(f.preflight);assert.deepEqual(tree(f.root),before);
  assert.equal(read(at(f.root,STATE)).current_deploy_id,f.oldProduct);assert.equal(f.counters.deploy,1);
});
for(const n of ['dashboard','database'])test('duplicate '+n+' and transient job ownership fail closed',async t=>{
  const f=(await applied(t)).reboot();f.runtime.counts[n]=2;await assert.rejects(f.preflight);
  f.runtime.counts[n]=1;f.runtime.services[n].in_any_job=true;await assert.rejects(f.preflight);
});
test('pre-reboot exact PID/start health and finalize remain unchanged',async t=>{
  const f=await applied(t);assert.equal((await executeG95({...f.args,action:'health'})).result,'HEALTH_PASS');
  await f.finish();assert.ok(!fs.existsSync(at(f.newTx,'post-reboot-reconciliation.json')));
  assert.equal(read(at(f.newTx,'final-receipt.json')).executor_sha,oldSHA);
});
test('historical service omissions require explicit authority pins, never inferred hashes',async t=>{
  const f=(await applied(t)).reboot();const a=read(at(f.newTx,'admission.json'));delete a.runtime.services;
  f.write(f.newTx,'admission.json',a);const p=read(at(f.newTx,'web-only-plan.json'));p.admission.sha256=hash(at(f.newTx,'admission.json'));
  f.write(f.newTx,'web-only-plan.json',p);f.q.admission_sha256=p.admission.sha256;
  assert.equal((await f.preflight()).eligible,true);delete f.q.service_baselines;await assert.rejects(f.preflight,/SERVICE_BASELINE/);
});
test('changed executor/authority identity and forbidden continuation actions fail closed',async t=>{
  const f=(await applied(t)).reboot(),{authority,facts}=f.args.continuationAuthority;
  for(const key of ['head','remote_tooling_sha','fingerprint','repository','clean']){
    assert.throws(()=>validateContinuationAuthority(f.m.release_data,authority,{...facts,[key]:'wrong'},'health'));
  }
  assert.throws(()=>validateToolingAuthority(f.m.release_data,authority,facts));
  for(const key of ['executor_sha','executor_fingerprint']){
    const changed=structuredClone(authority);changed.release_admissions[f.args.transactionId][key]='wrong';
    assert.throws(()=>validateContinuationAuthority(f.m.release_data,changed,facts,'health'),/COMPATIBILITY/);
  }
  assert.throws(()=>validateContinuationAuthority(f.m.release_data,{...authority,executor_fingerprint:'0'.repeat(64)},facts,'health'),/COMPATIBILITY/);
  for(const action of ['apply','seal','resume','rollback','prepare','admit'])await assert.rejects(()=>executeG95({...f.args,action}),/REBOOT_ACTION/);
  f.q.historical_executor_fingerprint='0'.repeat(64);await assert.rejects(f.preflight,/COMPATIBILITY/);
});
for(const cut of ['post-reboot.intent.json','post-reboot-reconciliation.json'])test('interruption '+cut+' resumes without payload replay or history rewrite',async t=>{
  const f=(await applied(t)).reboot();f.adapter.cut=s=>{if(s===cut)throw Error('isolated interruption');};
  await assert.rejects(f.reconcile,/interruption/);delete f.adapter.cut;await f.reconcile();
  assert.equal(f.counters.deploy,1);for(const [p,h] of Object.entries(f.history))assert.equal(hash(at(f.newTx,p)),h);
});
for(const cut of ['terminal-intent','final-final-receipt.json','final-journal.json','final-'+STATE,'final-closed.json','final-'+KRM_PENDING,'final-'+KRM_LEASE,'final-lease-released.json'])
test('reboot continuation terminal prefix interruption '+cut+' remains recoverable',async t=>{
  const f=(await applied(t)).reboot();await f.reconcile();f.adapter.cut=s=>{if(s===cut)throw Error('isolated interruption');};
  await assert.rejects(f.finish,/interruption/);delete f.adapter.cut;await f.finish();assert.equal(f.counters.deploy,1);
});
test('boot precedes admission, recovery outside window, and unauthorized SYSTEM evidence are rejected',async t=>{
  const f=(await applied(t)).reboot();f.q.boot_utc='2026-09-28T00:00:00Z';f.runtime.host_boot.boot_utc=f.q.boot_utc;
  await assert.rejects(f.preflight,/HOST_PROOF/);
  const g=(await applied(t)).reboot();g.runtime.processes.map.started_at=new Date(Date.parse(g.q.boot_utc)+86401000).toISOString();
  await assert.rejects(g.preflight,/NATIVE_RUNTIME/);g.runtime.processes.map.started_at=g.runtime.processes.login.started_at;
  g.runtime.procdump_account='Administrator';await assert.rejects(g.preflight,/PROCDUMP/);
});
test('canonical lifecycle selection sends start/restart to existing detached helper and leaves stop bounded',()=>{
  const r=spawnSync('powershell.exe',['-NoProfile','-File',at(root,'ops/ro-stack/tests/test-krm-post-reboot-lifecycle.ps1')],
    {encoding:'utf8',windowsHide:true,timeout:30000});
  assert.equal(r.status,0,r.stdout+r.stderr);assert.match(r.stdout,/LIFECYCLE_REBOOT_COMMAND_FIXTURE_PASS checks=66/);
});
// Lifecycle fixture: job-owned post-reboot runtime, the bounded adapter actions
// and a sentinel that re-attaches ProcDump after a configurable number of polls.
function jobOwned(f){
  for(const n of ['login','char','map'])f.runtime.processes[n].in_any_job=true;
  f.runtime.services.dashboard.in_any_job=true;
  f.calls=[];f.attachAfter=null;f.dashboardJob=false;f.nativeThrows=0;
  const base=f.adapter.snapshot.bind(f.adapter);
  f.adapter.snapshot=async()=>{
    if(f.attachAfter!==null&&--f.attachAfter<=0){f.attachAfter=null;attach(f);}
    return base();
  };
  f.adapter.lifecycle=async(action,n,file)=>{
    f.calls.push(action+':'+n);
    if(action==='post-reboot-native'){
      if(f.nativeThrows>0){f.nativeThrows--;throw Error('isolated native failure');}
      const start=new Date(Date.parse(f.q.boot_utc)+90000).toISOString();
      for(const [i,k] of ['login','char','map'].entries()){
        f.runtime.pids[k]=4200+i;Object.assign(f.runtime.processes[k],{pid:4200+i,started_at:start,in_any_job:false});f.runtime.native_port_owners[k]=[4200+i];
      }
      f.attachAfter=f.sentinelPolls??2;
    }else{
      const start=new Date(Date.parse(f.q.boot_utc)+120000).toISOString();
      Object.assign(f.runtime.services.dashboard,{pid:5200,started_at:start,in_any_job:f.dashboardJob});f.runtime.dashboard_pid=5200;
    }
    if(action==='post-reboot-native')writeNew(file,{result:'DETACHED',action,attempt:n});
    else{const proof=callerProof(f.runtime.services.dashboard);f.proofMutate?.(proof);
      writeNew(file,{schema_version:'krm-post-reboot-lifecycle-dashboard-v1',attempt:n,result:'DETACHED',proof});}
  };
  f.lifecycle=(extra={})=>executeG95({...f.args,action:'post-reboot-lifecycle',...extra});
  f.durable=()=>[at(f.newTx,'journal.json'),at(f.root,KRM_LEASE),at(f.root,KRM_PENDING),at(f.root,STATE)].map(hash);
  return f;
}
function attach(f){
  const map=f.runtime.pids.map;
  f.runtime.procdump_receipt={...f.runtime.procdump_receipt,mapPid:map,procdumpAttachedPid:map,procdumpProcessId:6200};
  f.runtime.procdump_process_identity={...f.runtime.procdump_process_identity,target_pid:map,procdump_target_pid:map,procdump_pid:6200};
}
const lifeFile=(f,n,k)=>at(f.newTx,'post-reboot-lifecycle/attempt-'+n+'.'+k+'.json');
test('lifecycle detaches job-owned Native and Dashboard, waits for sentinel ProcDump, then bridge and finalize proceed',async t=>{
  const f=jobOwned((await applied(t)).reboot({priorLifecycle:false})),durable=f.durable();
  // The existing exact Native job gate rejects before the bridge is considered.
  await assert.rejects(f.preflight,/G95_NATIVE_PROCESS_IDENTITY_CHANGED/);
  const r=await f.lifecycle();
  assert.equal(r.result,'LIFECYCLE_DETACHED');assert.equal(r.product_promoted,false);assert.equal(r.payload_reapplied,false);
  assert.deepEqual(f.calls,['post-reboot-native:1','post-reboot-dashboard:1']);
  assert.deepEqual(f.durable(),durable);assert.equal(read(at(f.root,STATE)).current_deploy_id,f.oldProduct);assert.equal(f.counters.deploy,1);
  for(const [p,h] of Object.entries(f.history))assert.equal(hash(at(f.newTx,p)),h);
  const receipt=read(lifeFile(f,1,'receipt'));
  assert.equal(receipt.result,'DETACHED');assert.equal(receipt.after.services.dashboard.in_any_job,false);
  assert.equal(receipt.procdump.receipt.mapPid,4202);assert.ok(!fs.existsSync(lifeFile(f,1,'failed')));
  assert.equal((await f.lifecycle()).result,'LIFECYCLE_NOT_REQUIRED');
  assert.equal((await f.preflight()).result,'POST_REBOOT_PREFLIGHT_PASS');
  assert.equal((await f.reconcile()).result,'POST_REBOOT_RECONCILED');
  await assert.rejects(()=>f.lifecycle(),/REBOOT_LIFECYCLE_AFTER_BRIDGE_FORBIDDEN/);
  await f.finish();assert.equal(read(at(f.root,STATE)).current_deploy_id,f.args.transactionId);assert.equal(f.counters.deploy,1);
});
test('lifecycle requires explicit continuation and execute; stale anchors reject before any command',async t=>{
  const f=jobOwned((await applied(t)).reboot({priorLifecycle:false}));
  await assert.rejects(()=>f.lifecycle({execute:false}),/EXPLICIT_CANONICAL_EXECUTION/);
  await assert.rejects(()=>f.lifecycle({postRebootContinuation:false}),/REBOOT_EXPLICIT_CONTINUATION_REQUIRED/);
  const cases=[
    ['stale fence',g=>{const s=read(at(g.root,STATE));s.fencing_generation++;g.write(g.root,STATE,s);}],
    ['competing lease',g=>{const s=read(at(g.root,KRM_LEASE));s.lease_id='competitor';g.write(g.root,KRM_LEASE,s);}],
    ['wrong owner',g=>g.args.owner='OTHER_OWNER'],
    ['journal revision',g=>{const s=read(at(g.newTx,'journal.json'));s.revision=3;g.write(g.newTx,'journal.json',s);}],
    ['another host boot',g=>g.runtime.host_boot.boot_utc=new Date(Date.parse(g.q.boot_utc)+5000).toISOString()],
    ['binary drift',g=>fs.appendFileSync(g.runtime.processes.map.executable_path,'drift')],
    ['private asset drift',g=>fs.appendFileSync(at(g.root,g.m.files.find(x=>x.source_class==='PRIVATE_ASSET_RELEASE').path),'drift')],
    ['database job owned',g=>g.runtime.services.database.in_any_job=true],
    ['OpenKore present',g=>g.runtime.openkore_runtime_count=1]];
  for(const [name,change] of cases){
    const g=jobOwned((await applied(t)).reboot({priorLifecycle:false}));change(g);
    await assert.rejects(()=>g.lifecycle(),Error,name);
    assert.deepEqual(g.calls,[],name);assert.ok(!fs.existsSync(lifeFile(g,1,'intent')),name);
  }
});
test('missing ProcDump reattachment fails closed; the next attempt resumes without a second Native restart',async t=>{
  const f=jobOwned((await applied(t)).reboot({priorLifecycle:false}));f.sentinelPolls=99;
  await assert.rejects(()=>f.lifecycle(),/REBOOT_LIFECYCLE_PROCDUMP_NOT_ATTACHED/);
  assert.equal(read(lifeFile(f,1,'failed')).stage,'procdump');assert.ok(!fs.existsSync(lifeFile(f,1,'receipt')));
  f.attachAfter=null;attach(f);
  assert.equal((await f.lifecycle()).result,'LIFECYCLE_DETACHED');
  assert.deepEqual(f.calls,['post-reboot-native:1','post-reboot-dashboard:2']);
  assert.equal(read(lifeFile(f,2,'intent')).plan.native,'KEEP');
});
test('interrupted and failed attempts are counted and bounded at three without replaying history',async t=>{
  const f=jobOwned((await applied(t)).reboot({priorLifecycle:false})),durable=f.durable();
  f.adapter.cut=s=>{if(s==='lifecycle-intent')throw Error('isolated interruption');};
  await assert.rejects(()=>f.lifecycle(),/isolated interruption/);delete f.adapter.cut;
  assert.ok(fs.existsSync(lifeFile(f,1,'intent'))&&!fs.existsSync(lifeFile(f,1,'failed')));
  f.nativeThrows=2;
  for(const n of [2,3]){await assert.rejects(()=>f.lifecycle(),/isolated native failure/);assert.equal(read(lifeFile(f,n,'failed')).stage,'native');}
  await assert.rejects(()=>f.lifecycle(),/REBOOT_LIFECYCLE_ATTEMPTS_EXHAUSTED/);
  assert.ok(!fs.existsSync(lifeFile(f,4,'intent')));assert.deepEqual(f.durable(),durable);
  assert.equal(read(at(f.root,STATE)).current_deploy_id,f.oldProduct);assert.equal(f.counters.deploy,1);
});
test('SELF_OWNED_JOB Dashboard with exact caller proof passes lifecycle, preflight and bridge with its real job bit',async t=>{
  const f=jobOwned((await applied(t)).reboot({priorLifecycle:false}));f.dashboardJob=true;
  assert.equal((await f.lifecycle()).result,'LIFECYCLE_DETACHED');
  const receipt=read(lifeFile(f,1,'receipt'));
  assert.equal(receipt.dashboard_ownership.ownership_state,'SELF_OWNED_JOB');assert.equal(receipt.dashboard_ownership.identity.in_any_job,true);
  const pre=await f.preflight();assert.equal(pre.result,'POST_REBOOT_PREFLIGHT_PASS');
  assert.equal(pre.evidence.services.dashboard.in_any_job,true);assert.equal(pre.evidence.services.dashboard.ownership_state,'SELF_OWNED_JOB');
  assert.equal(pre.evidence.services.dashboard.caller_job_exclusion,'PASS');assert.equal(pre.evidence.services.dashboard.caller_end_survival,'PASS');
  assert.equal(pre.evidence.services.database.in_any_job,false);
  for(const n of ['login','char','map'])assert.equal(pre.evidence.job_object_evidence[n].in_any_job,false);
});
test('Dashboard without exact caller exclusion fails the final gate and never writes a receipt',async t=>{
  const f=jobOwned((await applied(t)).reboot({priorLifecycle:false}));f.dashboardJob=true;f.proofMutate=p=>{p.caller_job_member_after=true;};
  // The canonical G8L-69 verifier reports the exact broken clause.
  await assert.rejects(()=>f.lifecycle(),/KRM_START_OWNERSHIP_CALLER_EXCLUSION_AND_SURVIVAL/);
  assert.equal(read(lifeFile(f,1,'failed')).stage,'health');assert.ok(!fs.existsSync(lifeFile(f,1,'receipt')));
  await assert.rejects(f.preflight,/REBOOT_DASHBOARD_OWNERSHIP_PROOF_REQUIRED/);
});
test('generic job bit is not authority: an unproven SELF_OWNED or NO_JOB Dashboard blocks the bridge',async t=>{
  const f=(await applied(t)).reboot({priorLifecycle:false});
  await assert.rejects(f.preflight,/REBOOT_DASHBOARD_OWNERSHIP_PROOF_REQUIRED/);
  f.runtime.services.dashboard.in_any_job=true;await assert.rejects(f.preflight,/REBOOT_DASHBOARD_OWNERSHIP_PROOF_REQUIRED/);
});
test('already continued runtime with current ProcDump and proven Dashboard needs no lifecycle attempt',async t=>{
  const f=(await applied(t)).reboot();f.adapter.lifecycle=async()=>{throw Error('must not run');};
  const r=await executeG95({...f.args,action:'post-reboot-lifecycle'});
  assert.equal(r.result,'LIFECYCLE_NOT_REQUIRED');assert.equal(r.production_touched,false);
  assert.ok(!fs.existsSync(at(f.newTx,'post-reboot-lifecycle/attempt-2.intent.json')));
});
// PC 41b584eb: Dashboard continuation follows the accepted G8L-69 caller-job contract.
function ownershipCase(t,{state,job=false}={}){
  const dir=fs.mkdtempSync(path.join(os.tmpdir(),'krm-dash-own-'));t.after(()=>fs.rmSync(dir,{recursive:true,force:true}));
  const exe=path.join(dir,'node.exe');fs.writeFileSync(exe,'node bytes');
  const current={pid:5200,started_at:'2026-10-02T01:00:00.0000000Z',executable_path:exe,sha256:hash(exe),parent_pid:7003,account:'HOST\\Administrator',in_any_job:job};
  return {ctx:dashboardCtx(),current,proof:callerProof(current,{state})};
}
const ownershipFailures=[
  ['C SELF_OWNED_JOB without caller proof',c=>{c.proof=null;c.current.in_any_job=true;}],
  ['D CALLER_JOB_MEMBER',c=>{c.proof.ownership_state='CALLER_JOB_MEMBER';c.proof.caller_job_member=c.proof.caller_job_member_after=true;}],
  ['E caller_job_member_before=true',c=>c.proof.caller_job_member_before=true],
  ['F caller_job_member_after=true',c=>c.proof.caller_job_member_after=true],
  ['G caller owner not terminated',c=>c.proof.caller_job.owner_terminated=false],
  ['H caller Job not closed',c=>c.proof.caller_job.closed=false],
  ['I node did not survive caller close',c=>c.proof.caller_end_survival='FAIL'],
  ['J PID changed during proof',c=>c.proof.after_activity.pid=5201],
  ['K started_at changed',c=>c.current.started_at='2026-10-02T01:00:01.0000000Z'],
  ['L node path/hash changed',c=>fs.appendFileSync(c.current.executable_path,'drift')],
  ['M SELF_OWNED_JOB but in_any_job=false',c=>c.proof.ownership_state='SELF_OWNED_JOB'],
  ['N NO_JOB but in_any_job=true',c=>{c.current.in_any_job=true;for(const k of ['node','before','after_activity'])c.proof[k].in_any_job=true;}],
  ['O UNKNOWN ownership',c=>{c.proof.ownership_state='UNKNOWN';c.proof.after_activity.in_any_job=null;}],
  ['P helper hash mismatch',c=>c.proof.helper_sha256='0'.repeat(64)],
  ['P service hash mismatch',c=>c.proof.service_sha256='1'.repeat(64)],
  ['Q foreign caller Job token',c=>c.proof.caller_job.name='Local\\CI824_DashboardCaller_'+'f'.repeat(32)],
  ['Q non-hex token',c=>{c.proof.token='Z'.repeat(32);c.proof.caller_job.name='Local\\CI824_DashboardCaller_'+c.proof.token;}],
  ['launcher child is not the node parent',c=>c.proof.launcher.child.pid=9999]];
test('A NO_JOB with exact caller proof and B SELF_OWNED_JOB with exclusion and survival pass; the real job bit is kept',t=>{
  const a=ownershipCase(t),b=ownershipCase(t,{job:true});
  const ra=continuationDashboardOwnership(a.ctx,a.proof,a.current),rb=continuationDashboardOwnership(b.ctx,b.proof,b.current);
  assert.equal(ra.ownership_state,'NO_JOB');assert.equal(ra.identity.in_any_job,false);
  assert.equal(rb.ownership_state,'SELF_OWNED_JOB');assert.equal(rb.identity.in_any_job,true);
  for(const r of [ra,rb]){assert.equal(r.caller_job_exclusion,'PASS');assert.equal(r.caller_end_survival,'PASS');}
});
for(const [name,mutate] of ownershipFailures)test('dashboard ownership negative '+name,t=>{
  const c=ownershipCase(t);mutate(c);assert.throws(()=>continuationDashboardOwnership(c.ctx,c.proof,c.current));
});

// Exercise the production ownership branch itself, without TestMode or a live
// process. The receipt is the already-verified dashboardReceipt boundary;
// executor-level tests below separately exercise its hash/owner/lease binding.
function historicalOwnershipCase(t){
  const f=ownershipCase(t,{job:true}),dir=path.dirname(f.current.executable_path),txRoot=at(dir,'transaction');
  fs.mkdirSync(at(txRoot,'post-reboot-lifecycle'),{recursive:true});
  Object.assign(f.current,{pid:9140});
  const deployed={...f.current,pid:11380,started_at:'2026-10-01T12:00:00.0000000Z'};
  const r={dashboard_pid_after:11380,dashboard_caller_job_proof:callerProof(deployed)};
  const c={root:dir,txRoot,postRebootContinuation:true,testMode:false};
  const a={runtime:{dashboard_pid:12412},baseline:{baseline:[DASHBOARD_SERVICE]}};
  const h={runtime:{dashboard_pid:9140,services:{dashboard:f.current}}};
  writeNew(at(txRoot,'manifest.json'),{files:[DASHBOARD_SERVICE]});
  const proofFile=at(txRoot,'post-reboot-lifecycle/attempt-1.dashboard.json');
  writeNew(proofFile,{schema_version:'krm-post-reboot-lifecycle-dashboard-v1',result:'DETACHED',proof:callerProof(f.current)});
  writeNew(at(txRoot,'post-reboot-lifecycle/attempt-1.intent.json'),{attempt:1});
  writeNew(at(txRoot,'post-reboot-lifecycle/attempt-1.receipt.json'),{dashboard_ownership:{proof:reference(dir,proofFile)}});
  return {c,a,r,h,proofFile,run:async()=>verifyRebootDashboardOwnership(c,a,r,h)};
}
test('historical deploy 11380 survives admission 12412 and accepted current bridge 9140',async t=>{
  const f=historicalOwnershipCase(t),before=tree(f.c.root);
  await f.run();assert.deepEqual(tree(f.c.root),before);
});
test('read-only verifier cannot enter ordinary ownership or bypass history using TestMode',async t=>{
  const f=historicalOwnershipCase(t),before=tree(f.c.root);
  f.c.postRebootContinuation=false;
  await assert.rejects(f.run,/REBOOT_EXPLICIT_CONTINUATION_REQUIRED/);
  f.c.postRebootContinuation=true;f.c.testMode=true;delete f.r.dashboard_caller_job_proof;
  await assert.rejects(f.run,/G95_HISTORICAL_DASHBOARD_IDENTITY_INVALID/);
  assert.deepEqual(tree(f.c.root),before);
  assert.ok(!fs.existsSync(at(f.c.txRoot,'dashboard-ownership.json')));
});
for(const [name,mutate] of [
  ['receipt PID is admission PID',f=>f.r.dashboard_pid_after=12412],
  ['receipt PID is current PID',f=>f.r.dashboard_pid_after=9140],
  ['receipt PID missing',f=>delete f.r.dashboard_pid_after],
  ['invalid historical start',f=>{for(const k of ['node','before','after_activity'])f.r.dashboard_caller_job_proof[k].started_at='invalid';}],
  ['historical job state inconsistent',f=>f.r.dashboard_caller_job_proof.node.in_any_job=false],
  ['historical start changed',f=>f.r.dashboard_caller_job_proof.before.started_at='2026-10-01T12:00:01Z'],
  ['historical account changed',f=>f.r.dashboard_caller_job_proof.before.account='OTHER'],
  ['historical executable path changed',f=>f.r.dashboard_caller_job_proof.before.executable_path+='-other'],
  ['historical executable hash changed',f=>f.r.dashboard_caller_job_proof.before.executable_sha256='0'.repeat(64)],
  ['historical parent changed',f=>f.r.dashboard_caller_job_proof.before.parent_pid++],
  ['historical helper hash changed',f=>f.r.dashboard_caller_job_proof.helper_sha256='0'.repeat(64)],
  ['historical service hash changed',f=>f.r.dashboard_caller_job_proof.service_sha256='0'.repeat(64)],
  ['historical caller not terminated',f=>f.r.dashboard_caller_job_proof.caller_job.owner_terminated=false],
  ['current PID changed',f=>f.h.runtime.services.dashboard.pid++],
  ['current start changed',f=>f.h.runtime.services.dashboard.started_at='2026-10-02T01:00:01Z'],
  ['current proof hash changed',f=>fs.appendFileSync(f.proofFile,' ')],
  ['current proof missing',f=>fs.unlinkSync(f.proofFile)]
])test('historical/current separation rejects '+name,async t=>{
  const f=historicalOwnershipCase(t);mutate(f);const before=tree(f.c.root);
  const expected=name.startsWith('current ')?/REBOOT_DASHBOARD_OWNERSHIP_PROOF_REQUIRED/:
    ['receipt PID missing','invalid historical start','historical job state inconsistent'].includes(name)?
      /G95_HISTORICAL_DASHBOARD_IDENTITY_INVALID/:/KRM_START_OWNERSHIP_/;
  await assert.rejects(f.run,expected);assert.deepEqual(tree(f.c.root),before);
});

for(const [name,mutate,rehash] of [
  ['owner',r=>r.owner_task_id='OTHER',true],
  ['lease',r=>r.lease_id='OTHER',true],
  ['fence',r=>r.fencing_generation++,true],
  ['transaction',r=>r.transaction_id='OTHER',true],
  ['manifest binding',r=>r.manifest_sha256='0'.repeat(64),true],
  ['candidate binding',r=>r.candidate_commit='0'.repeat(40),true],
  ['raw receipt hash',r=>r.dashboard_pid_after=999,false]
])test('historical deploy receipt rejects '+name+' before continuation',async t=>{
  const f=await applied(t),j=read(at(f.newTx,'journal.json')),ref=j.stages.web,receipt=read(at(f.root,ref.path));
  mutate(receipt);f.write(f.root,ref.path,receipt);
  // Rebinding this isolated fixture's journal tests semantic gates separately
  // from the raw hash gate. No sealed/live evidence is used or rewritten.
  if(rehash){ref.sha256=hash(at(f.root,ref.path));f.write(f.newTx,'journal.json',j);}
  f.reboot();const before=tree(f.root);
  await assert.rejects(f.preflight,rehash?/G95_DEPLOY_RECEIPT_INVALID/:/KRM_/);assert.deepEqual(tree(f.root),before);
});

// Adoption feasibility: run the actual executor from an APPLIED rev2 fixture
// with an existing sealed bridge. These are rejection evidence, not a new
// authority implementation or permission to replace historical receipts.
test('adoption baseline reaches health and acceptance before finalize without changing sealed bridge',async t=>{
  const f=(await applied(t)).reboot();await f.reconcile();
  const before=tree(f.root);
  assert.equal((await executeG95({...f.args,action:'health'})).result,'HEALTH_PASS');
  assert.equal((await executeG95({...f.args,action:'acceptance'})).result,'ACCEPTANCE_VERIFIED');
  assert.deepEqual(tree(f.root),before);
  assert.ok(!fs.existsSync(at(f.newTx,'terminal.intent.json')));
  assert.ok(!fs.existsSync(at(f.newTx,'final-receipt.json')));
});
for(const [name,change,expected] of [
  ['new checkout with old authority',r=>{r.facts.head='1'.repeat(40);r.facts.remote_tooling_sha='1'.repeat(40);},/REBOOT_EXECUTOR_COMPATIBILITY_REQUIRED/],
  ['new authority tooling without continuation update',r=>{r.authority.tooling_sha='1'.repeat(40);r.facts.head=r.facts.remote_tooling_sha='1'.repeat(40);},/REBOOT_EXECUTOR_COMPATIBILITY_REQUIRED/],
  ['new SHA pair with preserved bridge',r=>{r.authority.tooling_sha=r.facts.head=r.facts.remote_tooling_sha='1'.repeat(40);Object.values(r.authority.runtime_continuations)[0].successor_executor_sha='1'.repeat(40);},/REBOOT_RECEIPT_STALE_OR_CHANGED/],
  ['new fingerprint with preserved bridge',r=>{r.authority.executor_fingerprint=r.facts.fingerprint='1'.repeat(64);Object.values(r.authority.runtime_continuations)[0].successor_executor_fingerprint='1'.repeat(64);},/REBOOT_RECEIPT_STALE_OR_CHANGED/],
  ['authority commit alone changes',r=>{r.authoritySha='1'.repeat(40);},/REBOOT_RECEIPT_STALE_OR_CHANGED/],
  ['new full pair with preserved bridge',r=>{r.authority.tooling_sha=r.facts.head=r.facts.remote_tooling_sha='1'.repeat(40);r.authority.executor_fingerprint=r.facts.fingerprint='1'.repeat(64);r.authoritySha='2'.repeat(40);Object.assign(Object.values(r.authority.runtime_continuations)[0],{successor_executor_sha:'1'.repeat(40),successor_executor_fingerprint:'1'.repeat(64)});},/REBOOT_RECEIPT_STALE_OR_CHANGED/]
])test('adoption conflict: '+name,async t=>{
  const f=(await applied(t)).reboot();await f.reconcile();change(f.args.continuationAuthority);
  const before=tree(f.root);
  for(const action of ['health','acceptance'])await assert.rejects(()=>executeG95({...f.args,action}),expected);
  assert.deepEqual(tree(f.root),before);
  assert.ok(!fs.existsSync(at(f.newTx,'terminal.intent.json')));
  assert.ok(!fs.existsSync(at(f.newTx,'final-receipt.json')));
});

// G95_TERMINAL_PREFIX_RESUME_V1: frozen intent produced by the historical
// verifier, dead executor claim left after terminal.intent, successor resumes.
async function frozenResume(t){
  const f=await adoptionFixture(t);
  f.adapter.cut=p=>{if(p==='terminal-intent')throw Error('isolated crash');};
  await assert.rejects(f.finish,/isolated crash/);delete f.adapter.cut;
  const intent=hash(at(f.newTx,'terminal.intent.json')),acc=hash(at(f.newTx,'acceptance.json'));
  const lock={pid:2147483000,token:randomUUID(),transaction_id:f.args.transactionId,started_at:'2026-10-02T07:20:29.084Z'};
  writeNew(at(f.newTx,'executor.lock.json'),lock);
  const r=f.args.continuationAuthority;
  const historical={tooling_sha:f.adoption.verifier.tooling_sha,authority_sha:r.authoritySha,fingerprint:f.adoption.verifier.fingerprint};
  const successor={tooling_sha:'3'.repeat(40),fingerprint:r.facts.fingerprint};
  f.adoption.verifier={...successor};r.authority.tooling_sha=successor.tooling_sha;r.authority.executor_fingerprint=successor.fingerprint;
  r.facts.head=successor.tooling_sha;r.facts.remote_tooling_sha=successor.tooling_sha;r.authoritySha='4'.repeat(40);
  f.resume=r.authority.g95_terminal_prefix_resume={schema_version:G95_TERMINAL_RESUME_SCHEMA,status:'ACTIVE',tuple:{...G95_ADOPTION_TUPLE},
    terminal_intent_sha256:intent,acceptance_sha256:acc,historical,successor,
    stale_lock:{sha256:hash(at(f.newTx,'executor.lock.json')),pid:lock.pid,token:lock.token},
    allowed_action:'terminal-prefix-resume',allowed_recovery_count:1,allowed_resume_count:1};
  f.intent=intent;
  f.recover=(o={})=>recoverG95StaleExecutorLock({root:f.root,transactionId:f.args.transactionId,owner:f.args.owner,
    contract:{tuple:f.resume.tuple,stale_lock:f.resume.stale_lock,allowed_next_action:f.resume.allowed_action},adoption:f.adoption,
    otherLocks:['dashboard-deploy.lock'],isAlive:()=>false,execute:true,receiptName:TERMINAL_RESUME_LOCK_RECEIPT,
    exactPrefix:{'acceptance.json':f.resume.acceptance_sha256,'terminal.intent.json':f.resume.terminal_intent_sha256},...o});
  return f;
}
test('terminal resume A frozen intent with dead stale lock is eligible',async t=>{
  const f=await frozenResume(t),before=tree(f.root);
  assert.equal(f.recover({execute:false}).result,'STALE_LOCK_RECOVERY_ELIGIBLE');assert.deepEqual(tree(f.root),before);
});
test('terminal resume L exact successor recovers once and resumes the remaining CAS steps once',async t=>{
  const f=await frozenResume(t);
  assert.equal(f.recover().result,'STALE_LOCK_RECOVERED');
  assert.throws(()=>f.recover(),/G95_STALE_LOCK_RECOVERY_CONSUMED/);
  assert.equal((await f.finish()).result,'FINALIZED');f.assertSealed();
  assert.equal(hash(at(f.newTx,'terminal.intent.json')),f.intent);
  const receipt=read(at(f.newTx,'final-receipt.json')),claim=read(at(f.newTx,TERMINAL_RESUME_CLAIM));
  assert.deepEqual(receipt.tooling_adoption.executing_tooling,{tooling_sha:f.resume.historical.tooling_sha,fingerprint:f.resume.historical.fingerprint});
  assert.equal(claim.prefix_index_before,0);assert.deepEqual(claim.successor,f.resume.successor);
  assert.equal(read(at(f.newTx,'journal.json')).status,'FINALIZED');assert.equal(read(at(f.root,STATE)).production_drift,'CLOSED');
  assert.equal(fs.existsSync(at(f.root,KRM_PENDING)),false);assert.equal(fs.existsSync(at(f.root,KRM_LEASE)),false);
  assert.equal(fs.existsSync(at(f.newTx,'executor.lock.json')),false);
  await assert.rejects(f.finish,/ALREADY_CONSUMED/);
});
const resumeFailures=[
  ['B terminal intent hash mismatch',f=>f.resume.terminal_intent_sha256='0'.repeat(64),/INTENT_HASH/],
  ['C historical tooling mismatch',f=>f.resume.historical.tooling_sha='5'.repeat(40),/HISTORICAL_PRODUCER/],
  ['D historical authority mismatch',f=>f.resume.historical.authority_sha='5'.repeat(40),/HISTORICAL_PRODUCER/],
  ['E historical fingerprint mismatch',f=>f.resume.historical.fingerprint='0'.repeat(64),/HISTORICAL_PRODUCER/],
  ['H terminal prefix not exact',f=>writeNew(at(f.newTx,'final-receipt.json'),{forged:true}),/TERMINAL_CAS_CHANGED/],
  ['I planned final receipt modified',f=>{const v=read(at(f.newTx,'terminal.intent.json'));v.receipt.result='FORGED';
    f.write(f.newTx,'terminal.intent.json',v);},/INTENT_HASH|ADOPTION_ARTIFACT/],
  ['K successor regenerates intent',f=>fs.unlinkSync(at(f.newTx,'terminal.intent.json')),/INTENT_REQUIRED/],
  ['successor identity drift',f=>{f.args.continuationAuthority.facts.head='6'.repeat(40);},/./],
  ['resume authorizes health only via finalize',null,/ACTION_ONLY/]
];
for(const [name,change,code] of resumeFailures)test('terminal resume '+name+' fails closed',async t=>{
  const f=await frozenResume(t);f.recover();change?.(f);const before=tree(f.root);
  await assert.rejects(change?f.finish:()=>executeG95({...f.args,action:'health'}),code);
  assert.deepEqual(tree(f.root),before);assert.equal(fs.existsSync(at(f.newTx,TERMINAL_RESUME_CLAIM)),false);
});
const lockFailures=[
  ['F stale lock PID alive',f=>({isAlive:()=>true}),/OWNER_ALIVE/],
  ['F2 stale lock PID unknown',f=>({isAlive:()=>{throw Error('G95_STALE_LOCK_PID_UNKNOWN:EPERM');}}),/PID_UNKNOWN/],
  ['G stale lock token mismatch',f=>({contract:{tuple:f.resume.tuple,stale_lock:{...f.resume.stale_lock,token:'other'},allowed_next_action:'terminal-prefix-resume'}}),/IDENTITY/],
  ['G2 stale lock hash mismatch',f=>({contract:{tuple:f.resume.tuple,stale_lock:{...f.resume.stale_lock,sha256:'0'.repeat(64)},allowed_next_action:'terminal-prefix-resume'}}),/LOCK_HASH/],
  ['H2 later terminal prefix present',f=>{writeNew(at(f.newTx,'closed.json'),{});return {};},/PREFIX_PRESENT/],
  ['H3 intent differs from authorized prefix',f=>({exactPrefix:{'acceptance.json':f.resume.acceptance_sha256,'terminal.intent.json':'0'.repeat(64)}}),/PREFIX_MISMATCH/],
  ['J lease anchor drift',f=>{const v=read(at(f.root,KRM_LEASE));v.drift=true;f.write(f.root,KRM_LEASE,v);return {};},/ANCHORS_CHANGED/],
  ['J2 state anchor drift',f=>{const v=read(at(f.root,STATE));v.drift=true;f.write(f.root,STATE,v);return {};},/ANCHORS_CHANGED/]
];
for(const [name,opts,code] of lockFailures)test('terminal resume lock recovery '+name+' fails closed',async t=>{
  const f=await frozenResume(t),o=opts(f),before=tree(f.root);
  assert.throws(()=>f.recover(o),code);assert.deepEqual(tree(f.root),before);
  await assert.rejects(f.finish,/KRM_EXECUTOR_BUSY/);
});
test('terminal resume is single use after an interrupted resume',async t=>{
  const f=await frozenResume(t);f.recover();
  f.adapter.cut=p=>{if(p==='final-journal.json')throw Error('isolated crash');};
  await assert.rejects(f.finish,/isolated crash/);delete f.adapter.cut;
  await assert.rejects(f.finish,/G95_TERMINAL_RESUME_CONSUMED/);
});

function cutoverFixture(f,executorSHA=oldSHA){
  const d=structuredClone(f.m.release_data);
  d.cutover={schema_version:'krm-canonical-cutover-v2',product_version:'test-'+d.release_id,executor_exact_sha:executorSHA,
    sql_identity:dataHash(f.b.sql),config_identity:dataHash(f.b.config||[]),
    web_overlay_chain:[{transaction_id:d.predecessor.product.deploy_id,final_receipt_sha256:d.predecessor.product.receipt_sha256}],
    mutation_scope:['WEB'],bundle_sha256:null,rollback:{strategy:'EXACT_OWNED_PREIMAGES_RETAIN_SQL',automatic_destructive_sql:false,
      preimages_sha256:dataHash(d.changes.map(({path,before_sha256})=>({path,before_sha256})))}};
  f.m.release_data=sealReleaseData(d);f.args.releaseAuthority.manifest_digest=f.m.release_data.digest;
  f.m.manifest_digest=manifestDigest(f.m);f.write(f.stage,'manifest.json',f.m);f.args.manifestSha256=hash(f.args.manifestFile);
}

function genericPolicy(f){
  const auth=f.args.continuationAuthority.authority;
  delete auth.runtime_continuations;
  auth.reboot_policy={schema_version:REBOOT_POLICY_SCHEMA,status:'ACTIVE',version:1,allowed_actions:REBOOT_ACTIONS,
    recovery_window_seconds:86400,max_reconciliations_per_boot:1,
    accepted_historical_executors:[{sha:f.q.historical_executor_sha,fingerprint:f.q.historical_executor_fingerprint}]};
  auth.runtime_service_baselines={[f.args.transactionId]:f.q.service_baselines};
  return f;
}
const genericBridge=f=>at(f.newTx,'post-reboot-reconciliations/'+dataHash(f.runtime.host_boot.host_id?
  {host_id:f.runtime.host_boot.host_id,boot_utc:f.runtime.host_boot.boot_utc}:null)+'/post-reboot-reconciliation.json');

test('G104 G95 historical reboot trace: Native KEEP, attached sentinel KEEP, SELF_OWNED Dashboard, immutable same-transaction bridge',async t=>{
  const f=genericPolicy(jobOwned((await applied(t,'06bb48e0f355f6aad6aff82442900c17749d95c3')).reboot({priorLifecycle:false})));
  for(const n of ['login','char','map'])f.runtime.processes[n].in_any_job=false;
  f.dashboardJob=true;const before=f.durable(),authHash=dataHash(f.args.continuationAuthority.authority);
  await assert.rejects(f.preflight,/OWNERSHIP_PROOF_REQUIRED/);
  assert.equal((await f.lifecycle()).result,'LIFECYCLE_DETACHED');assert.deepEqual(f.calls,['post-reboot-dashboard:1']);
  const p=await f.preflight();assert.equal(p.evidence.classification,'HOST_REBOOT_IDENTITY_ONLY');
  assert.equal(p.evidence.services.dashboard.ownership_state,'SELF_OWNED_JOB');assert.equal(p.evidence.services.database.in_any_job,false);
  assert.equal((await f.reconcile()).result,'POST_REBOOT_RECONCILED');assert.deepEqual(f.durable(),before);
  assert.equal(read(genericBridge(f)).release_data_identity.executor_sha,'06bb48e0f355f6aad6aff82442900c17749d95c3');
  for(const [p,h] of Object.entries(f.history))assert.equal(hash(at(f.newTx,p)),h);
  assert.equal(dataHash(f.args.continuationAuthority.authority),authHash);assert.equal(f.counters.deploy,1);
  assert.equal((await f.reconcile()).replayed,false);await f.finish();await f.finish();
  assert.equal(read(at(f.newTx,'final-receipt.json')).runtime_reconciliation.sha256,hash(genericBridge(f)));
});

test('G104 same accepted executor handles successive boots without authority edits or tooling evolution',async t=>{
  const f=genericPolicy((await applied(t,newSHA)).reboot());
  f.args.continuationAuthority.authority.reboot_policy.accepted_historical_executors=[];
  const authHash=dataHash(f.args.continuationAuthority.authority);
  await f.reconcile();const first=genericBridge(f),firstHash=hash(first);
  const boot=new Date(Date.parse(f.runtime.host_boot.boot_utc)+3600000).toISOString();f.runtime.host_boot.boot_utc=boot;
  const start=new Date(Date.parse(boot)+60000).toISOString();f.q.boot_utc=boot;
  for(const n of ['login','char','map']){f.runtime.pids[n]+=1000;Object.assign(f.runtime.processes[n],{pid:f.runtime.pids[n],started_at:start});f.runtime.native_port_owners[n]=[f.runtime.pids[n]];}
  for(const n of ['dashboard','database']){f.runtime.services[n].pid+=1000;f.runtime.services[n].started_at=start;f.runtime[n+'_pid']=f.runtime.services[n].pid;}
  attach(f);f.priorLifecycle(2);f.adapter.clock=()=>new Date(Date.parse(boot)+120000).toISOString();
  await f.reconcile();assert.notEqual(genericBridge(f),first);assert.equal(hash(first),firstHash);
  assert.equal(dataHash(f.args.continuationAuthority.authority),authHash);assert.equal(f.counters.deploy,1);
});

for(const [name,mutate] of failures.filter(([name])=>!['S','T','U','V'].includes(name[0])))
test('G104 generic fail-closed '+name,async t=>{
  const f=genericPolicy((await applied(t)).reboot());await mutate(f);const before=tree(f.root);
  await assert.rejects(f.preflight);assert.deepEqual(tree(f.root),before);assert.equal(f.counters.deploy,1);
});
test('G104 competing executor, stale lock and dirty source reject without cleanup or commands',async t=>{
  const f=genericPolicy(jobOwned((await applied(t)).reboot({priorLifecycle:false})));
  const lock=at(f.newTx,'executor.lock.json');
  for(const pid of [process.pid,99999999]){writeNew(lock,{transaction_id:f.args.transactionId,pid,token:'foreign'});
    const h=hash(lock);await assert.rejects(f.preflight,/COMPETING_EXECUTOR_OR_STALE_LOCK/);await assert.rejects(f.lifecycle,/COMPETING_EXECUTOR_OR_STALE_LOCK/);
    assert.equal(hash(lock),h);fs.unlinkSync(lock);}
  f.args.continuationAuthority.facts.clean=false;await assert.rejects(f.preflight,/COMPATIBILITY/);assert.deepEqual(f.calls,[]);
});
test('G104 SQL drift rejects before any detached lifecycle command',async t=>{
  const f=genericPolicy(jobOwned((await applied(t)).reboot({priorLifecycle:false})));
  f.classifications[0].state='BEFORE';await assert.rejects(f.lifecycle,/SQL_CLASSIFICATION/);assert.deepEqual(f.calls,[]);
  assert.ok(!fs.existsSync(lifeFile(f,1,'intent')));
});
test('G104 generic policy reuses bounded detached recovery and keeps job gates until verified health',async t=>{
  const f=genericPolicy(jobOwned((await applied(t)).reboot({priorLifecycle:false}))),durable=f.durable();
  await assert.rejects(f.preflight,/G95_NATIVE_PROCESS_IDENTITY_CHANGED/);
  assert.equal((await f.lifecycle()).result,'LIFECYCLE_DETACHED');
  assert.deepEqual(f.calls,['post-reboot-native:1','post-reboot-dashboard:1']);assert.deepEqual(f.durable(),durable);
  assert.equal(read(lifeFile(f,1,'receipt')).product_promoted,false);assert.equal(f.counters.deploy,1);
  assert.equal((await f.reconcile()).result,'POST_REBOOT_RECONCILED');
});
test('G104 failed sentinel stage never emits success; resumes without repeating completed Native restart',async t=>{
  const f=genericPolicy(jobOwned((await applied(t)).reboot({priorLifecycle:false}))),durable=f.durable();f.sentinelPolls=99;
  await assert.rejects(f.lifecycle,/REBOOT_LIFECYCLE_PROCDUMP_NOT_ATTACHED/);
  assert.equal(read(lifeFile(f,1,'failed')).stage,'procdump');assert.ok(!fs.existsSync(lifeFile(f,1,'receipt')));
  f.attachAfter=null;attach(f);assert.equal((await f.lifecycle()).result,'LIFECYCLE_DETACHED');
  assert.deepEqual(f.calls,['post-reboot-native:1','post-reboot-dashboard:2']);assert.deepEqual(f.durable(),durable);
});
test('G104 generic policy rejects unreviewed version, historical executor or extra actions before commands',async t=>{
  for(const mutate of [p=>p.version=2,p=>p.accepted_historical_executors=[],p=>p.allowed_actions=[...p.allowed_actions,'apply']]){
    const f=genericPolicy(jobOwned((await applied(t)).reboot({priorLifecycle:false})));
    mutate(f.args.continuationAuthority.authority.reboot_policy);await assert.rejects(f.lifecycle);assert.deepEqual(f.calls,[]);
  }
});
test('G104 generic policy refuses changed pending and journal stages without resetting either',async t=>{
  for(const [file,mutate] of [[KRM_PENDING,p=>p.lease_id='foreign'],['journal.json',j=>j.stages.native={result:'PASS'}]]){
    const f=genericPolicy((await applied(t)).reboot()),base=file==='journal.json'?f.newTx:f.root;
    const changed=read(at(base,file));mutate(changed);f.write(base,file,changed);const before=tree(f.root);
    await assert.rejects(f.preflight);assert.deepEqual(tree(f.root),before);
  }
});
test('G104 86400 seconds constrains started_at relative to boot and does not expire operation authorization',async t=>{
  const f=genericPolicy((await applied(t)).reboot());
  f.adapter.clock=()=>new Date(Date.parse(f.q.boot_utc)+172800000).toISOString();
  assert.equal((await f.preflight()).result,'POST_REBOOT_PREFLIGHT_PASS');
  f.runtime.services.database.started_at=new Date(Date.parse(f.q.boot_utc)+86401000).toISOString();
  await assert.rejects(f.preflight,/REBOOT_SERVICE_IDENTITY_DATABASE/);
});
test('G104 historical service omissions remain explicitly supplemental and unpinned observations block',async t=>{
  const f=(await applied(t)).reboot(),a=read(at(f.newTx,'admission.json'));delete a.runtime.services;
  f.write(f.newTx,'admission.json',a);const p=read(at(f.newTx,'web-only-plan.json'));p.admission.sha256=hash(at(f.newTx,'admission.json'));
  f.write(f.newTx,'web-only-plan.json',p);genericPolicy(f);
  const out=await f.preflight();assert.deepEqual(Object.values(out.evidence.service_baseline_basis),
    ['SUPPLEMENTAL_POST_REBOOT_ONLY_NO_PRE_REBOOT_EQUALITY_PROOF','SUPPLEMENTAL_POST_REBOOT_ONLY_NO_PRE_REBOOT_EQUALITY_PROOF']);
  delete f.args.continuationAuthority.authority.runtime_service_baselines;await assert.rejects(f.preflight,/SERVICE_BASELINE/);
});
for(const cut of ['post-reboot.intent.json','post-reboot-reconciliation.json','terminal-intent','final-journal.json','final-'+KRM_LEASE])
test('G104 generic bridge/terminal interruption '+cut+' resumes with immutable historical identity',async t=>{
  const f=genericPolicy((await applied(t)).reboot()),bridge=genericBridge(f);
  const bridgeCut=cut.startsWith('post-reboot');if(!bridgeCut)await f.reconcile();
  f.adapter.cut=s=>{if(s===cut||s.endsWith('/'+cut))throw Error('G104 interruption');};
  await assert.rejects(bridgeCut?f.reconcile:f.finish,/G104 interruption/);delete f.adapter.cut;
  if(bridgeCut)await f.reconcile();else await f.finish();
  assert.equal(read(bridge).classification,'HOST_REBOOT_IDENTITY_ONLY');assert.equal(f.counters.deploy,1);
});

const oauthAcceptedAuthoritySHA='12c12dd21a75f9475c5f3b309d16d2dbb3006f84';
function oauthCapabilityFixture(t){
  const git=(commit,file)=>{const r=spawnSync('git',['show',commit+':'+file],{cwd:root,encoding:'utf8',windowsHide:true});
    assert.equal(r.status,0,r.stderr);return r.stdout;};
  const authority=JSON.parse(git(oauthAcceptedAuthoritySHA,AUTHORITY_PATH));
  const entry=Object.values(authority.release_admissions).find(r=>r.sources?.web.sha==='f4659c266266bb3d6055fc41446e8615510d8fac');
  assert.deepEqual(entry.product_scope,G104_MONITOR_SCOPE);
  const release={release_id:entry.release_id,owner_task_id:entry.owner_task_id,kind:'WEB_ONLY',sources:structuredClone(entry.sources),
    cutover:{product_version:entry.product_version,mutation_scope:['WEB']},changes:entry.changed_paths.map((path,i)=>({path,operation:i===3?'ADD':'REPLACE'}))};
  const planning={canonical_authority:{sha:oauthAcceptedAuthoritySHA,ref:AUTHORITY_REF},oauth:null},snapshot={authority_sha:oauthAcceptedAuthoritySHA};
  const sources=new Map(entry.changed_paths.map(file=>[file,git(entry.sources.web.sha,file)]));
  const stage=fs.mkdtempSync(path.join(os.tmpdir(),'g104-oauth-gate-'));
  assert.ok(path.resolve(stage).startsWith(path.resolve(os.tmpdir())+path.sep));
  t.after(()=>fs.rmSync(stage,{recursive:true,force:true}));
  const config=path.join(stage,'oauth-evidence.json');fs.writeFileSync(config,JSON.stringify({oauth_callback:'https://fixture.invalid/callback'}));
  const evidence=()=>({config_path:config,config_sha256:hash(config),callback:'https://fixture.invalid/callback',accepted_callback:'https://fixture.invalid/callback'});
  const readGit=(commit,file)=>{if(commit===planning.canonical_authority.sha&&file===AUTHORITY_PATH)return JSON.stringify(authority);
    assert.equal(commit,release.sources.web.sha);assert.ok(sources.has(file));return sources.get(file);};
  const enable=()=>{entry.product_scope={...entry.product_scope,capability:'DISCORD_OAUTH'};planning.oauth=evidence();};
  return {authority,entry,release,planning,snapshot,sources,stage,config,evidence,enable,
    verify:()=>oauthBinding({release,planning,snapshot,readGit})};
}
test('G104 OAuth A exact admitted current Product source has no OAuth and needs no invented evidence',t=>{
  const f=oauthCapabilityFixture(t),before=tree(f.stage);
  // Real immutable admission and Product Git blobs, not a runtime/environment assertion.
  const result=oauthBinding({release:f.release,planning:f.planning,snapshot:f.snapshot});
  assert.equal(result.result,'NOT_APPLICABLE');assert.equal(result.applicable,false);
  assert.equal(result.proof.source_sha,'f4659c266266bb3d6055fc41446e8615510d8fac');
  assert.deepEqual(result.proof.product_paths,[...G104_MONITOR_SCOPE.product_paths].sort());assert.equal(f.planning.oauth,null);
  assert.deepEqual(tree(f.stage),before);
});
test('G104 OAuth B admitted OAuth capability requires exact evidence',t=>{
  const f=oauthCapabilityFixture(t);f.enable();assert.deepEqual(f.verify(),{applicable:true,result:'PASS',proof:null});
});
test('G104 OAuth C admitted OAuth capability with missing evidence blocks',t=>{
  const f=oauthCapabilityFixture(t);f.enable();f.planning.oauth=null;assert.throws(f.verify,/PLAN_OAUTH_BINDING/);
});
test('G104 OAuth D config SHA mismatch blocks',t=>{
  const f=oauthCapabilityFixture(t);f.enable();f.planning.oauth.config_sha256='0'.repeat(64);assert.throws(f.verify,/PLAN_OAUTH_BINDING/);
});
test('G104 OAuth E callback mismatch blocks',t=>{
  const f=oauthCapabilityFixture(t);f.enable();f.planning.oauth.callback='https://fixture.invalid/other';assert.throws(f.verify,/PLAN_OAUTH_BINDING/);
});
test('G104 OAuth F accepted callback non-HTTPS blocks',t=>{
  const f=oauthCapabilityFixture(t);f.enable();f.planning.oauth.accepted_callback=f.planning.oauth.callback='http://fixture.invalid/callback';assert.throws(f.verify,/PLAN_OAUTH_BINDING/);
});
test('G104 OAuth G DB secrets never substitute for OAuth evidence',t=>{
  const f=oauthCapabilityFixture(t);f.enable();const secrets=path.join(f.stage,'secrets.json');fs.writeFileSync(secrets,JSON.stringify({databasePassword:'OFFLINE_SENTINEL'}));
  f.planning.secret_presence={required_keys:['databasePassword'],observed_keys:['databasePassword']};f.planning.oauth=null;
  assert.throws(f.verify,/PLAN_OAUTH_BINDING/);
  f.planning.oauth={...f.evidence(),config_path:secrets,config_sha256:hash(secrets)};assert.throws(f.verify,/PLAN_OAUTH_CONFIG_READBACK/);
});
test('G104 OAuth callback JSON readback tampering blocks despite a rebound file hash',t=>{
  const f=oauthCapabilityFixture(t);f.enable();fs.writeFileSync(f.config,JSON.stringify({oauth_callback:'https://fixture.invalid/tampered'}));
  f.planning.oauth.config_sha256=hash(f.config);assert.throws(f.verify,/PLAN_OAUTH_CONFIG_READBACK/);
});
for(const marker of ['DISCORD_REDIRECT_URI','createDiscordOAuth','discord-oauth','/auth/discord/callback'])
test('G104 OAuth future accepted monitor source marker requires OAuth: '+marker,t=>{
  const f=oauthCapabilityFixture(t);f.release.sources.web.sha=f.entry.sources.web.sha='9'.repeat(40);
  f.sources.set(G104_MONITOR_SCOPE.product_paths[0],'future accepted OAuth Product '+marker);
  assert.throws(f.verify,/PLAN_OAUTH_BINDING/);f.planning.oauth=f.evidence();assert.equal(f.verify().applicable,true);
});
for(const [label,change] of [
  ['authority SHA',f=>f.snapshot.authority_sha='0'.repeat(40)],['foreign admission owner',f=>f.entry.owner_task_id='foreign'],
  ['foreign workline',f=>f.entry.workline_id='G8L-105'],
  ['unadmitted release',f=>f.release.release_id='UNADMITTED'],['source mismatch',f=>f.entry.sources.web.ref='refs/heads/foreign'],
  ['wildcard scope',f=>f.entry.product_scope.product_paths=['ops/ro-stack/*']],
  ['fifth Product path',f=>f.release.changes.push({path:'ops/ro-stack/dashboard/fifth.js',operation:'ADD'})],
  ['missing source',f=>f.sources.delete(G104_MONITOR_SCOPE.product_paths[0])]
])test('G104 OAuth unproved no-OAuth applicability stays fail-closed: '+label,t=>{
  const f=oauthCapabilityFixture(t);change(f);assert.throws(f.verify,/PLAN_OAUTH_BINDING/);
});
test('G104 OAuth applicability does not depend on one release ID or process environment',t=>{
  const f=oauthCapabilityFixture(t);delete f.authority.release_admissions[f.release.release_id];
  f.release.release_id=f.entry.release_id=f.entry.product_version=f.release.cutover.product_version='G104_MONITOR_ANOTHER_RELEASE';
  f.authority.release_admissions[f.release.release_id]=f.entry;
  f.planning.oauth_evidence={environment_present:true,DISCORD_REDIRECT_URI:'https://unaccepted.invalid/callback'};
  assert.equal(f.verify().result,'NOT_APPLICABLE');
});

async function planFixture(t){
  const f=await fixture(t),webSHA='b'.repeat(40),final=at(f.stage,'plan-finalized.json');
  // This sentinel is a legacy no-amendment product, not the pinned live login
  // overlay. Do not borrow its real transaction identity for unrelated bytes.
  const d=structuredClone(f.m.release_data);d.predecessor.product.deploy_id='PLAN_LEGACY_FINALIZED';
  f.write(f.stage,'plan-finalized.json',{result:'PROMOTED',transaction_id:d.predecessor.product.deploy_id,web_git_sha:webSHA});
  d.predecessor.product.receipt_sha256=hash(final);f.m.release_data=sealReleaseData(d);cutoverFixture(f);
  const snap=f.snapshot();snap.product=f.m.release_data.predecessor.product;snap.state={...snap.state,current_deploy_id:snap.product.deploy_id};
  const inventory=f.b.baseline.map(({path,sha256,source_class})=>({path,sha256,source_class}));
  const dash=ownershipCase(t,{job:true});
  const db=at(f.stage,'plan-db.exe');fs.writeFileSync(db,'offline accepted db');
  const runtime=structuredClone(f.runtime);Object.assign(runtime,{pass:true,lifecycle_lock_present:false,launcher_pids:[],openkore_runtime_count:0,
    dashboard_pid:dash.current.pid,database_pid:9000,services:{dashboard:dash.current,database:{pid:9000,executable_path:db,sha256:hash(db),account:'NT AUTHORITY\\SYSTEM',in_any_job:false}},
    counts:{...f.runtime.counts,dashboard:1,database:1}});
  snap.service_baselines={database:{executable_path:db,sha256:hash(db),account:'NT AUTHORITY\\SYSTEM',
    evidence_basis:'SUPPLEMENTAL_POST_REBOOT_ONLY_NO_PRE_REBOOT_EQUALITY_PROOF'}};
  const oauth=at(f.stage,'plan-oauth.json');f.write(f.stage,'plan-oauth.json',{oauth_callback:'https://fixture.invalid/callback'});
  const dependencies={source_sha:f.m.release_data.sources.web.sha,executor_fingerprint:fixedExecutorIdentity(root).sha256,
    authority_sha:'d'.repeat(40),fixture_version:'g104-offline-v1'};
  snap.authority_sha=dependencies.authority_sha;
  const tests=[{test_id:'web-controls',files:[{path:'ops/ro-stack/dashboard/app.js',sha256:f.m.files.find(x=>x.path.endsWith('/app.js')).sha256}]}];
  const testReceipt={test_id:'web-controls',result:'PASS',dependencies:{...dependencies,files:tests[0].files}},testEvidence=at(f.stage,'plan-test-receipt.json');
  f.write(f.stage,path.basename(testEvidence),testReceipt);
  const planning={schema_version:'krm-deploy-planning-input-v1',source_sha:f.m.release_data.sources.web.sha,
    base:{web_sha:webSHA,inventory},current:{web_sha:webSHA,inventory,final_receipt:{path:final,sha256:hash(final)}},
    overlay_receipts:[{transaction_id:snap.product.deploy_id,path:final,sha256:hash(final)}],
    rollback:f.m.release_data.changes.map(c=>c.before_sha256===null?{path:c.path,before_absent:true}:
      {path:c.path,before_sha256:c.before_sha256,backup_path:at(f.root,c.path)}),
    secret_presence:{required_keys:['FIXTURE_KEY'],observed_keys:['FIXTURE_KEY']},
    oauth:{config_path:oauth,config_sha256:hash(oauth),callback:'https://fixture.invalid/callback',accepted_callback:'https://fixture.invalid/callback'},
    database:f.m.release_data.database,runtime,dashboard_ownership:{context:dash.ctx,proof:dash.proof},
    browser:{required_gates:f.m.release_data.acceptance.required_gates,controls:['login','character-select'],
      viewports:[{name:'desktop',width:1920,height:1080},{name:'mobile',width:390,height:844}]},failure_signatures:[],
    validation:{current:dependencies,tests,receipts:[{...testReceipt,evidence:{path:testEvidence,sha256:hash(testEvidence)}}],graph_complete:true}};
  return {...f,planning,plan:()=>deployPlan({release:f.m.release_data,authority:f.args.releaseAuthority,snapshot:snap,
    candidateRoot:f.stage,executorSha256:fixedExecutorIdentity(root).sha256,planning}),planSnapshot:snap};
}

function rebindOverlayPlan(f,d){
  f.m.release_data=sealReleaseData(d);f.args.releaseAuthority.manifest_digest=f.m.release_data.digest;
  f.planSnapshot.product=f.m.release_data.predecessor.product;
}
async function amendmentPlanFixture(t){
  const f=await planFixture(t),pinned=KRM.rollover.predecessor.web_overlays.find(r=>r.live_amendment);
  const ref=f.planning.current.final_receipt,final=read(ref.path);
  // The canonical amendment is followed by an overlay which consumed a failed
  // fence, matching the existing composite verifier's amendment-position rule.
  f.write(f.stage,path.basename(ref.path),{...final,consumed_failed_evidence:[{path:'fixture-failed-receipt.json',sha256:'e'.repeat(64)}]});
  ref.sha256=hash(ref.path);f.planning.overlay_receipts[0].sha256=ref.sha256;
  const first=at(f.stage,'plan-amendment-receipt.json');
  f.write(f.stage,path.basename(first),{transaction_id:pinned.transaction_id,result:'PROMOTED',
    files:pinned.live_amendment.files.map(r=>({path:r.path,sha256:r.receipt_sha256}))});
  const d=structuredClone(f.m.release_data);d.predecessor.product.receipt_sha256=ref.sha256;
  d.cutover.web_overlay_chain[0].final_receipt_sha256=ref.sha256;
  d.cutover.web_overlay_chain.unshift({transaction_id:pinned.transaction_id,final_receipt_sha256:hash(first),
    live_amendment:structuredClone(pinned.live_amendment)});
  f.planning.overlay_receipts.unshift({transaction_id:pinned.transaction_id,path:first,sha256:hash(first)});
  rebindOverlayPlan(f,d);return f;
}
test('G104 overlay binding legitimate inherited canonical amendment passes without mutation',async t=>{
  const f=await amendmentPlanFixture(t),before=[...tree(f.root),...tree(f.stage)],predecessor=structuredClone(f.m.release_data.predecessor);
  const plan=f.plan();assert.equal(plan.result,'PASS',JSON.stringify(plan.errors));
  assert.deepEqual(f.plan(),plan);assert.deepEqual([...tree(f.root),...tree(f.stage)],before);
  assert.deepEqual(f.m.release_data.predecessor,predecessor);assert.equal(plan.next_fence,predecessor.transaction.fence+1);
  assert.deepEqual(plan.OVERLAY_CHAIN,f.m.release_data.cutover.web_overlay_chain);
  assert.equal(plan.production_touched,false);assert.equal(plan.lease_acquired,false);
});
for(const [name,mutate] of [
  ['transaction identity',f=>f.planning.overlay_receipts[0].transaction_id='WRONG_TRANSACTION'],
  ['receipt hash projection',f=>f.planning.overlay_receipts[0].sha256='0'.repeat(64)],
  ['receipt bytes',f=>fs.appendFileSync(f.planning.overlay_receipts[0].path,' ')],
  ['row reorder',f=>f.planning.overlay_receipts.reverse()],
  ['unexpected release field',f=>{const d=structuredClone(f.m.release_data);d.cutover.web_overlay_chain[0].arbitrary=true;rebindOverlayPlan(f,d);}],
  ['unexpected planning field',f=>f.planning.overlay_receipts[0].arbitrary=true],
  ['duplicate identity',f=>{const d=structuredClone(f.m.release_data);d.cutover.web_overlay_chain.push(d.cutover.web_overlay_chain[0]);f.planning.overlay_receipts.push(f.planning.overlay_receipts[0]);rebindOverlayPlan(f,d);}]
])test('G104 overlay binding rejects '+name,async t=>{
  const f=await amendmentPlanFixture(t);mutate(f);const plan=f.plan();
  assert.equal(plan.result,'BLOCK');assert.equal(plan.FIRST_BROKEN_TRANSITION,'PREDECESSOR_OVERLAY_FENCE');
  assert.equal(plan.errors[0].error_code,'PLAN_OVERLAY_BINDING');
});
for(const [name,mutate] of [
  ['malformed amendment',d=>d.cutover.web_overlay_chain[0].live_amendment.schema_version='INVALID'],
  ['wrong amendment owner',d=>d.cutover.web_overlay_chain[0].live_amendment.overlay_transaction_id='FOREIGN'],
  ['null amendment',d=>d.cutover.web_overlay_chain[0].live_amendment=null]
])test('G104 overlay binding rejects '+name+' at existing amendment validator',async t=>{
  const f=await amendmentPlanFixture(t),d=structuredClone(f.m.release_data);mutate(d);rebindOverlayPlan(f,d);
  const plan=f.plan();assert.equal(plan.result,'BLOCK');assert.equal(plan.errors[0].error_code,'KRM_WEB_OVERLAY_AMENDMENT_INVALID');
});
for(const [name,mutate] of [
  ['tampered amendment',d=>d.cutover.web_overlay_chain[0].live_amendment.live_canonical_sha='0'.repeat(40)],
  ['missing pinned amendment',d=>delete d.cutover.web_overlay_chain[0].live_amendment],
  ['unexpected amendment field',d=>d.cutover.web_overlay_chain[0].live_amendment.arbitrary=true]
])test('G104 overlay binding rejects '+name+' at authoritative binding',async t=>{
  const f=await amendmentPlanFixture(t),d=structuredClone(f.m.release_data);mutate(d);rebindOverlayPlan(f,d);
  const plan=f.plan();assert.equal(plan.result,'BLOCK');assert.equal(plan.errors[0].error_code,'KRM_WEB_OVERLAY_AMENDMENT_BINDING_INVALID');
});
test('G104 overlay binding rejects an amendment on an unauthorized chain position',async t=>{
  const f=await amendmentPlanFixture(t),ref=f.planning.current.final_receipt,receipt=read(ref.path);
  receipt.consumed_failed_evidence=[];f.write(f.stage,path.basename(ref.path),receipt);ref.sha256=hash(ref.path);
  f.planning.overlay_receipts[1].sha256=ref.sha256;const d=structuredClone(f.m.release_data);
  d.predecessor.product.receipt_sha256=ref.sha256;d.cutover.web_overlay_chain[1].final_receipt_sha256=ref.sha256;rebindOverlayPlan(f,d);
  const plan=f.plan();assert.equal(plan.result,'BLOCK');assert.equal(plan.errors[0].error_code,'KRM_WEB_OVERLAY_AMENDMENT_INVALID');
});
test('G104 overlay binding preserves legacy no-amendment contract',async t=>{
  const f=await planFixture(t),before=structuredClone(f.m.release_data),plan=f.plan();
  assert.equal(plan.result,'PASS',JSON.stringify(plan.errors));assert.deepEqual(f.m.release_data,before);
});
test('G104 overlay binding preserves composite finalized fence17 to next18',async t=>{
  const f=await amendmentPlanFixture(t),d=structuredClone(f.m.release_data);
  d.predecessor.product.fence=17;d.predecessor.transaction={transaction_id:d.predecessor.product.deploy_id,
    fence:17,revision:3,status:'FINALIZED',receipt_sha256:d.predecessor.product.receipt_sha256};
  rebindOverlayPlan(f,d);f.planSnapshot.transaction=d.predecessor.transaction;f.planSnapshot.state.fencing_generation=17;
  const plan=f.plan();assert.equal(plan.result,'PASS',JSON.stringify(plan.errors));assert.equal(plan.next_fence,18);
  assert.equal(f.planSnapshot.lease,null);assert.equal(f.planSnapshot.pending,null);
});
test('G104 overlay binding cannot bypass a stale composite predecessor fence',async t=>{
  const f=await amendmentPlanFixture(t);f.planSnapshot.transaction={...f.planSnapshot.transaction,fence:14};
  const plan=f.plan();assert.equal(plan.result,'BLOCK');assert.equal(plan.errors[0].error_code,'V2_STALE_PREDECESSOR');
});

test('G104 H exact four-path monitor compiles under candidate admission to deterministic offline DEPLOY_PLAN',async t=>{
  const {G104_MONITOR_SCOPE,validateToolingAuthority,TOOLING_REF,REPOSITORY}=await import('../krm-v2-authority.mjs');
  const f=await planFixture(t),d=structuredClone(f.m.release_data),p=f.planning;
  // Reuse the accepted planner fixture. Sentinel files are offline inputs only;
  // no Product transaction, native process, live connection or Browser is created.
  const inventory=f.b.baseline.map(r=>{
    const source=at(f.root,r.path),target=at(f.stage,r.path);fs.copyFileSync(source,target);
    return {path:r.path,sha256:r.sha256,size:fs.statSync(source).size,source_class:r.source_class};
  });
  const current=[...p.current.inventory],changes=[];
  for(const [i,name] of G104_MONITOR_SCOPE.product_paths.entries()){
    const target=at(f.stage,name),backup=at(f.root,name);
    fs.mkdirSync(path.dirname(target),{recursive:true});fs.mkdirSync(path.dirname(backup),{recursive:true});
    const before=i===3?null:'offline predecessor '+name;
    if(before!==null){fs.writeFileSync(backup,before);const row={path:name,sha256:hash(backup),source_class:'GIT_SOURCE'};
      const index=current.findIndex(r=>r.path===name);if(index===-1)current.push(row);else current[index]=row;}
    fs.writeFileSync(target,'offline monitor '+name);
    const row={path:name,sha256:hash(target),size:fs.statSync(target).size,source_class:'GIT_SOURCE'};
    const index=inventory.findIndex(r=>r.path===name);if(index===-1)inventory.push(row);else inventory[index]=row;
    changes.push({path:name,operation:before===null?'ADD':'REPLACE',before_sha256:before===null?null:hash(backup),after_sha256:row.sha256});
  }
  d.release_id='G104_MONITOR_FIXTURE';d.cutover.product_version=d.release_id;
  d.sources.web.sha='f4659c266266bb3d6055fc41446e8615510d8fac';
  d.inventory=inventory;d.changes=changes;d.predecessor.product.inventory_sha256=dataHash(current.sort((a,b)=>a.path.localeCompare(b.path)));
  d.cutover.rollback.preimages_sha256=dataHash(changes.map(({path,before_sha256})=>({path,before_sha256})));
  f.m.release_data=sealReleaseData(d);f.args.releaseAuthority={...f.args.releaseAuthority,sources:d.sources,
    release_id:d.release_id,manifest_digest:f.m.release_data.digest};
  f.planSnapshot.product=f.m.release_data.predecessor.product;
  p.source_sha=d.sources.web.sha;p.base.inventory=current;p.current.inventory=current;
  p.rollback=changes.map(c=>c.before_sha256===null?{path:c.path,before_absent:true}:
    {path:c.path,before_sha256:c.before_sha256,backup_path:at(f.root,c.path)});
  p.validation.current.source_sha=d.sources.web.sha;
  p.validation.tests=[{test_id:'g104-monitor-contract',files:G104_MONITOR_SCOPE.product_paths.map(name=>
    ({path:name,sha256:inventory.find(r=>r.path===name).sha256}))}];
  p.validation.receipts=[];
  const entry={status:'ACTIVE',release_id:d.release_id,owner_task_id:d.owner_task_id,manifest_digest:f.m.release_data.digest,
    product_version:d.cutover.product_version,workline_id:'G8L-104',product_scope:structuredClone(G104_MONITOR_SCOPE),
    sources:d.sources,changed_paths:[...G104_MONITOR_SCOPE.product_paths],mutation_scope:['WEB']};
  const authority={schema_version:'canonical-deployment-authority-v2',status:'ACTIVE',repository:REPOSITORY,
    tooling_ref:TOOLING_REF,tooling_sha:d.cutover.executor_exact_sha,executor_schema:d.executor.schema_version,
    release_manifest_schema:d.schema_version,release_admissions:{[d.release_id]:entry}};
  const facts={head:authority.tooling_sha,remote_tooling_sha:authority.tooling_sha,repository:REPOSITORY,
    clean:true,fingerprint:d.executor.sha256};
  assert.equal(validateToolingAuthority(f.m.release_data,authority,facts).release_manifest_digest,f.m.release_data.digest);
  const before=[...tree(f.root),...tree(f.stage)],one=f.plan(),two=f.plan();
  assert.equal(one.result,'PASS',JSON.stringify(one.errors));assert.deepEqual(one,two);
  assert.deepEqual([...tree(f.root),...tree(f.stage)],before);assert.equal(one.production_touched,false);
  assert.equal(one.lease_acquired,false);assert.equal(one.production_admission,false);assert.equal(one.browser_acceptance,'NOT_RUN');
  assert.equal(one.validation.FULL_REGRESSION_REQUIRED,false);assert.deepEqual(one.TESTS_REQUIRED,['g104-monitor-contract']);
  if(process.env.G104_MONITOR_PLAN_OUTPUT)fs.writeFileSync(process.env.G104_MONITOR_PLAN_OUTPUT,JSON.stringify({
    schema_version:'g104-monitor-candidate-contract-proof-v1',evidence_scope:'OFFLINE_SENTINEL_FIXTURE',
    product_source_sha:d.sources.web.sha,exact_product_paths:[...G104_MONITOR_SCOPE.product_paths],
    tooling_admission:'PASS',deterministic:true,read_only:true,DEPLOY_PLAN:one},null,2)+'\n');
});
test('G104 deterministic read-only full-chain plan emits dependency reuse and never attests live Browser/Production',async t=>{
  const f=await planFixture(t),before=[...tree(f.root),...tree(f.stage)],one=f.plan(),two=f.plan();
  assert.equal(one.result,'PASS',JSON.stringify(one.errors));assert.deepEqual(one,two);assert.deepEqual([...tree(f.root),...tree(f.stage)],before);
  assert.equal(one.browser_acceptance,'NOT_RUN');assert.equal(one.production_touched,false);assert.equal(one.lease_acquired,false);
  assert.equal(one.production_admission,false);assert.equal(one.STALE_BASE,'NO');assert.deepEqual(one.TESTS_REUSABLE,['web-controls']);
});
test('G104 existing canonical CLI produces a hash-bound offline DEPLOY_PLAN and rejects changed input bytes',async t=>{
  const f=await planFixture(t),args=['ops/ro-stack/krm-release-executor.mjs','--action','v2-deploy-plan','--candidate-root',f.stage];
  for(const [key,data] of Object.entries({release:f.m.release_data,authority:f.args.releaseAuthority,snapshot:f.planSnapshot,planning:f.planning})){
    const file=at(f.stage,'plan-input-'+key+'.json');f.write(f.stage,path.basename(file),data);args.push('--'+key,file,'--'+key+'-sha256',hash(file));
  }
  const before=[...tree(f.root),...tree(f.stage)],r=spawnSync(process.execPath,args,{cwd:root,encoding:'utf8',windowsHide:true,timeout:30000});
  assert.equal(r.status,0,r.stderr);const plan=JSON.parse(r.stdout);assert.equal(plan.result,'PASS',JSON.stringify(plan.errors));
  assert.deepEqual([...tree(f.root),...tree(f.stage)],before);
  if(process.env.G104_PLAN_OUTPUT)fs.writeFileSync(process.env.G104_PLAN_OUTPUT,JSON.stringify(plan,null,2)+'\n');
  fs.appendFileSync(at(f.stage,'plan-input-planning.json'),' ');
  const bad=spawnSync(process.execPath,args,{cwd:root,encoding:'utf8',windowsHide:true,timeout:30000});
  assert.notEqual(bad.status,0);assert.match(bad.stdout,/V2_INPUT_HASH_CHANGED/);
});
test('G104 stale candidate blocks whole branch overwrite and exposes current protected/conflicting paths',async t=>{
  const f=await planFixture(t);f.planning.base.web_sha='9'.repeat(40);
  f.planning.base.inventory=f.planning.base.inventory.map(r=>r.path.endsWith('/app.js')?{...r,sha256:'8'.repeat(64)}:r);
  const p=f.plan();assert.equal(p.result,'BLOCK');assert.equal(p.STALE_BASE,'YES');assert.equal(p.REBASE_OR_CHERRYPICK_REQUIRED,true);
  assert.ok(p.CURRENT_PROTECTED_PATHS.includes('ops/ro-stack/dashboard/app.js'));assert.ok(p.CONFLICT_PATHS.includes('ops/ro-stack/dashboard/app.js'));
  assert.equal(p.REMEDIATION_ID,'REBASE_OR_CHERRYPICK_ON_CURRENT_PROTECTED_BASE');
});
const planFailures=[
  ['source binding',f=>f.planning.source_sha='0'.repeat(40)],
  ['finalized receipt changed',f=>fs.appendFileSync(f.planning.current.final_receipt.path,' ')],
  ['foreign lease',f=>f.planSnapshot.lease={owner_task_id:'foreign'}],
  ['candidate bytes',f=>fs.appendFileSync(at(f.stage,f.m.files[0].path),'drift')],
  ['overlay',f=>f.planning.overlay_receipts=[]],
  ['rollback preimage',f=>f.planning.rollback=[]],
  ['missing secret',f=>f.planning.secret_presence.observed_keys=[]],
  ['secret values forbidden',f=>f.planning.secret_presence.secret_values='DO_NOT_PRINT'],
  ['OAuth config',f=>f.planning.oauth.config_sha256='0'.repeat(64)],
  ['destructive schema',f=>f.planning.database={...f.planning.database,policy:'DESTROY'}],
  ['Native job gate',f=>f.planning.runtime.processes.map.in_any_job=true],
  ['Native wrong path same bytes',f=>{const p=at(f.stage,'foreign-native.exe');fs.copyFileSync(f.planning.runtime.processes.map.executable_path,p);f.planning.runtime.processes.map.executable_path=p;}],
  ['MariaDB wrong account',f=>f.planning.runtime.services.database.account='foreign-account'],
  ['MariaDB unpinned identity',f=>delete f.planSnapshot.service_baselines],
  ['empty dependency graph',f=>f.planning.validation.tests=[]],
  ['duplicate dependency test',f=>f.planning.validation.tests.push(f.planning.validation.tests[0])],
  ['wrong validation executor',f=>f.planning.validation.current.executor_fingerprint='0'.repeat(64)],
  ['wrong validation file',f=>f.planning.validation.tests[0].files[0].sha256='0'.repeat(64)],
  ['missing caller proof',f=>f.planning.dashboard_ownership.proof=null],
  ['responsive acceptance',f=>f.planning.browser.viewports=f.planning.browser.viewports.slice(0,1)],
  ['known failure cannot be resolved by caller assertion',f=>f.planning.failure_signatures=[{error_code:'BROWSER_CLICK_OCCLUDED',resolved:true}]],
  ['unknown failure',f=>f.planning.failure_signatures=[{error_code:'UNREGISTERED_FAILURE'}]]
];
for(const [name,mutate] of planFailures)test('G104 plan BLOCK '+name,async t=>{
  const f=await planFixture(t);mutate(f);const before=[...tree(f.root),...tree(f.stage)];assert.equal(f.plan().result,'BLOCK');
  assert.deepEqual([...tree(f.root),...tree(f.stage)],before);assert.ok(!JSON.stringify(f.plan()).includes('DO_NOT_PRINT'));
});
test('G104 catalog has sixteen immutable nine-field rules; unknown errors require bounded diagnosis',()=>{
  assert.equal(FAILURE_CATALOG.length,16);assert.equal(FAILURE_CATALOG_VERSION,'krm-failure-signatures-v2');
  const fields=['error_code','cause_class','first_broken_transition','affected_paths','required_evidence','remediation_id','required_tests','safe_auto_continue','hard_stop_class'].sort();
  for(const r of FAILURE_CATALOG){assert.deepEqual(Object.keys(r).sort(),fields);assert.ok(Object.isFrozen(r));assert.ok(Object.isFrozen(r.required_tests));}
  assert.throws(()=>{FAILURE_CATALOG[0].remediation_id='bypass';});assert.equal(failureSignature('unknown').safe_auto_continue,false);
});
test('G104 dependency map invalidates exact source/executor/authority/files/fixture keys and full-contract gates',t=>{
  const dir=fs.mkdtempSync(at(os.tmpdir(),'g104-dependency-'));t.after(()=>fs.rmSync(dir,{recursive:true,force:true}));
  const receiptFile=at(dir,'receipt.json');
  const current={source_sha:'a'.repeat(40),executor_fingerprint:'b'.repeat(64),authority_sha:'c'.repeat(40),fixture_version:'v1'},
    files=[{path:'ops/ro-stack/dashboard/app.js',sha256:'d'.repeat(64)}],tests=[{test_id:'A',files}],
    receipt={test_id:'A',result:'PASS',dependencies:{...current,files}};
  fs.writeFileSync(receiptFile,JSON.stringify(receipt));
  const receipts=[{...receipt,evidence:{path:receiptFile,sha256:hash(receiptFile)}}],input={current,tests,receipts,graph_complete:true};
  assert.deepEqual(validationReuse(input).REUSE,['A']);
  for(const key of ['source_sha','executor_fingerprint','authority_sha','fixture_version'])
    assert.deepEqual(validationReuse({...input,current:{...current,[key]:'changed'}}).RERUN,['A']);
  assert.deepEqual(validationReuse({...input,tests:[{test_id:'A',files:[{...files[0],sha256:'e'.repeat(64)}]}]}).RERUN,['A']);
  for(const [key,value] of [['contract_change',true],['authority_semantic_change',true],['certification',true],['graph_complete',false]]){
    const r=validationReuse({...input,[key]:value});assert.equal(r.FULL_REGRESSION_REQUIRED,true);assert.deepEqual(r.RERUN,['A']);}
  assert.deepEqual(validationReuse({...input,receipts:[receipt]}).RERUN,['A']);
  fs.appendFileSync(receiptFile,' ');assert.deepEqual(validationReuse(input).RERUN,['A']);
});

async function hardenedPlanFixture(t){
  const f=await planFixture(t),p=f.planning,fp=fixedExecutorIdentity(root).sha256;
  p.schema_version='krm-deploy-planning-input-v2';p.canonical_tooling={sha:f.m.release_data.cutover.executor_exact_sha};p.canonical_authority={sha:f.planSnapshot.authority_sha};
  const files=f.m.files.slice(0,3).map(r=>({path:r.path,materialized_sha256:r.sha256}));
  p.materialization_identity={result:'PASS',source_sha:p.canonical_tooling.sha,clean_tree:true,fingerprint:fp,executor_file_count:files.length,checkout_filtered_match_count:files.length,execution_identity:dataHash(files),errors:[],files};
  const material=at(f.stage,'materialization.json');f.write(f.stage,'materialization.json',p.materialization_identity);p.materialization_evidence={path:material,sha256:hash(material)};
  const test={test_id:'web-controls',graph_complete:true,dependency_closure:p.validation.tests[0].files.map(r=>r.path),fixture_version:'g104-v2',depends_on:['executor_fingerprint','authority_semantic_identity','environment_identity','materialization_identity']};
  const current={schema_version:'krm-validation-context-v2',source_sha:p.source_sha,executor_fingerprint:fp,authority_sha:f.planSnapshot.authority_sha,authority_semantic_identity:dataHash(f.args.releaseAuthority),environment_identity:dataHash({fixture:true}),materialization_identity:p.materialization_identity.execution_identity,file_hashes:Object.fromEntries(f.m.files.map(r=>[r.path,r.sha256]))};
  const evidence=at(f.stage,'validation-v2.json');f.write(f.stage,'validation-v2.json',validationEvidence({test,current,result:'PASS'}));p.validation={current,tests:[test],receipts:[{test_id:test.test_id,path:evidence,sha256:hash(evidence)}]};
  const resume=at(f.stage,'resume-proof.json');f.write(f.stage,'resume-proof.json',{result:'PASS',executor_fingerprint:fp,scope:'ISOLATED_FIXTURE'});
  p.resume_capability={schema_version:'krm-resume-capability-v1',journal_authority:'EXISTING_KRM',immutable_phase_receipts:true,governed_stale_lock:true,immutable_terminal_plan:true,session_independent_runner:true,executor_sources:files.map(r=>({path:r.path,sha256:r.materialized_sha256})),test_evidence:{path:resume,sha256:hash(resume)}};
  return f;
}
test('G104 v2 full-chain plan binds materialization closure and resume proof',async t=>{const f=await hardenedPlanFixture(t),a=f.plan();assert.equal(a.result,'PASS',JSON.stringify(a.errors));assert.deepEqual(a,f.plan());assert.deepEqual(a.REUSE_TESTS,['web-controls']);});
const toolingContractPath='docs/project-control/ci824-krm-release-contract.json';
async function rootBindingFixture(t,certification=false,productSha){
  const f=await (certification?certificationFixture(t,productSha):hardenedPlanFixture(t)),v=f.planning.validation;
  const q=v.tests[0],json={root:'CANONICAL_TOOLING',path:toolingContractPath,sha256:hash(at(root,toolingContractPath))};
  q.dependency_closure=q.dependency_closure.map(p=>({root:'PRODUCT_CANDIDATE',path:p,sha256:v.current.file_hashes[p]}));
  q.dependency_closure.push(json);
  const candidate=path.dirname(v.receipts[0].path);
  const proof=at(candidate,'root-aware-validation.json');
  fs.writeFileSync(proof,JSON.stringify(validationEvidence({test:q,current:v.current,result:'PASS'}))+'\n');
  v.receipts=[{test_id:q.test_id,path:proof,sha256:hash(proof)}];
  return {...f,candidate,json,productDependency:q.dependency_closure[0]};
}
for(const certification of [false,true])test('G104 dependency roots bind canonical JSON outside Product '+(certification?'certification':'Web')+' candidate',async t=>{
  const f=await rootBindingFixture(t,certification),before=tree(f.candidate),p=f.plan();
  assert.equal(fs.existsSync(at(f.candidate,toolingContractPath)),false);
  assert.equal(p.result,'PASS',JSON.stringify(p.errors));assert.deepEqual(p.REUSE_TESTS,[f.planning.validation.tests[0].test_id]);
  assert.deepEqual(tree(f.candidate),before);assert.equal(p.production_touched,false);assert.equal(p.lease_acquired,false);
});
for(const [label,mutate,code] of [
  ['wrong Product root',f=>f.json.root='PRODUCT_CANDIDATE',/ENOENT/],
  ['tooling hash mismatch',f=>f.json.sha256='0'.repeat(64),/PLAN_VALIDATION_FILE_BINDING/],
  ['Product hash mismatch',f=>f.productDependency.sha256='0'.repeat(64),/PLAN_VALIDATION_FILE_BINDING/],
  ['unknown root',f=>f.json.root='OTHER',/DEPENDENCY_ROOT/],
  ['missing root',f=>delete f.json.root,/DEPENDENCY_SHAPE/],
  ['traversal',f=>f.json.path='../'+toolingContractPath,/PATH_INVALID/],
  ['legacy no tooling fallback',f=>{
    const v=f.planning.validation;v.tests[0].dependency_closure[1]=toolingContractPath;
    v.current.file_hashes[toolingContractPath]=f.json.sha256;
  },/ENOENT/]
])test('G104 dependency roots reject '+label,async t=>{
  const f=await rootBindingFixture(t);mutate(f);const p=f.plan();
  assert.equal(p.FIRST_BROKEN_TRANSITION,'VALIDATION_DEPENDENCIES');assert.match(p.errors[0].error_code,code);
});
test('G104 dependency roots never fall back from tooling to identical Product bytes',async t=>{
  const f=await rootBindingFixture(t),p='root-binding-only-product.json',file=at(f.candidate,p);
  fs.writeFileSync(file,fs.readFileSync(at(root,toolingContractPath)));
  Object.assign(f.json,{path:p,sha256:hash(file)});
  assert.equal(fs.existsSync(at(root,p)),false);
  const plan=f.plan();assert.equal(plan.FIRST_BROKEN_TRANSITION,'VALIDATION_DEPENDENCIES');assert.match(plan.errors[0].error_code,/ENOENT/);
});
test('G104 dependency roots preserve distinct roots when same-path bytes exist in both',async t=>{
  const f=await rootBindingFixture(t),file=at(f.candidate,toolingContractPath);
  fs.mkdirSync(path.dirname(file),{recursive:true});fs.writeFileSync(file,fs.readFileSync(at(root,toolingContractPath)));
  assert.equal(f.plan().result,'PASS');f.json.root='PRODUCT_CANDIDATE';
  const plan=f.plan();assert.deepEqual(plan.RERUN_TESTS,[f.planning.validation.tests[0].test_id]);assert.deepEqual(plan.REUSE_TESTS,[]);
});

const acceptedFixtureProduct='f4659c266266bb3d6055fc41446e8615510d8fac';
async function fixtureSourcePlan(t,certification,productSha=acceptedFixtureProduct){
  const f=await rootBindingFixture(t,certification,productSha),v=f.planning.validation,q=v.tests[0];
  if(!certification){
    const d=structuredClone(f.m.release_data);d.sources.web.sha=acceptedFixtureProduct;rebindOverlayPlan(f,d);
    f.args.releaseAuthority.sources=structuredClone(d.sources);f.planning.source_sha=v.current.source_sha=acceptedFixtureProduct;
    v.current.authority_semantic_identity=dataHash(f.args.releaseAuthority);
  }
  const files=['test-deployment-status-read-model.mjs','test-krm-accelerator-hardening.mjs'].map(name=>{
    const p='ops/ro-stack/tests/'+name,r=spawnSync('git',['cat-file','--filters',acceptedFixtureProduct+':'+p],{cwd:root,windowsHide:true,timeout:30000});
    assert.equal(r.status,0);return {path:p,sha256:bytesHash(r.stdout)};
  });
  q.fixture_source={schema_version:'krm-fixture-source-v1',source_sha:acceptedFixtureProduct,files};q.fixture_version=dataHash(files);
  const proof=at(f.candidate,'fixture-source-validation.json');writeNew(proof,validationEvidence({test:q,current:v.current,result:'PASS'}));
  v.receipts=[{test_id:q.test_id,path:proof,sha256:hash(proof)}];
  return {...f,q,files};
}
for(const certification of [false,true]){
  const mode=certification?'certification':'Web';
  test('G104 fixture source exact accepted Git materialization passes '+mode,async t=>{
    const f=await fixtureSourcePlan(t,certification),before=tree(f.candidate),p=f.plan();
    for(const row of f.files)assert.equal(fs.existsSync(at(f.candidate,row.path)),false);
    assert.equal(p.result,'PASS',JSON.stringify(p.errors));assert.deepEqual(p.REUSE_TESTS,[f.q.test_id]);assert.deepEqual(tree(f.candidate),before);
    assert.equal(p.production_touched,false);assert.equal(p.lease_acquired,false);
    assert.notEqual(f.files[1].sha256,hash(at(root,f.files[1].path)),'same-named Tooling is not the executed Product suite');
  });
  for(const [label,mutate,code] of [
    ['wrong SHA',f=>f.q.fixture_source.source_sha='e6591cd203bda6fb8eb97a5e958a48f706c34635',/PLAN_FIXTURE_SOURCE_SHA/],
    ['wrong path',f=>f.files[0].path='ops/ro-stack/tests/test-absent-source.mjs',/PLAN_FIXTURE_SOURCE_GIT/],
    ['wrong hash',f=>f.files[0].sha256='0'.repeat(64),/PLAN_FIXTURE_SOURCE_HASH/],
    ['same-named Tooling bytes',f=>f.files[1].sha256=hash(at(root,f.files[1].path)),/PLAN_FIXTURE_SOURCE_HASH/],
    ['traversal',f=>f.files[0].path='../ops/ro-stack/tests/test-product.mjs',/PATH_INVALID/],
    ['payload drift',f=>f.productDependency.sha256='0'.repeat(64),/PLAN_VALIDATION_FILE_BINDING/],
    ['Product no source fallback',f=>f.q.dependency_closure.push({root:'PRODUCT_CANDIDATE',...f.files[0]}),/ENOENT/],
    ['Tooling no source fallback',f=>f.q.dependency_closure.push({root:'CANONICAL_TOOLING',...f.files[0]}),/ENOENT/]
  ])test('G104 fixture source rejects '+label+' '+mode,async t=>{
    const f=await fixtureSourcePlan(t,certification);mutate(f);f.q.fixture_version=dataHash(f.files);
    const p=f.plan();assert.equal(p.FIRST_BROKEN_TRANSITION,'VALIDATION_DEPENDENCIES');assert.match(p.errors[0].error_code,code);
  });
}
test('G104 fixture source certification rejects absent authoritative Product SHA',async t=>{
  const f=await fixtureSourcePlan(t,true,null),p=f.plan();
  assert.equal(p.FIRST_BROKEN_TRANSITION,'VALIDATION_DEPENDENCIES');assert.equal(p.errors[0].error_code,'PLAN_FIXTURE_SOURCE_SHA');
});
test('G104 fixture source cannot bypass verification through legacy planner mode',async t=>{
  const f=await fixtureSourcePlan(t,false);f.planning.schema_version='krm-deploy-planning-input-v1';
  const p=f.plan();assert.equal(p.FIRST_BROKEN_TRANSITION,'VALIDATION_DEPENDENCIES');assert.equal(p.errors[0].error_code,'PLAN_FIXTURE_SOURCE_REQUIRES_V2');
});
for(const [name,mutate] of [
 ['materialized source',f=>f.planning.materialization_identity.source_sha='0'.repeat(40)],
 ['dirty source',f=>f.planning.materialization_identity.clean_tree=false],
 ['materialization receipt',f=>fs.appendFileSync(f.planning.materialization_evidence.path,' ')],
 ['authority',f=>f.planning.canonical_authority.sha='0'.repeat(40)],
 ['dependency bytes',f=>fs.appendFileSync(at(f.stage,f.planning.validation.tests[0].dependency_closure[0]),'drift')],
 ['resume proof',f=>fs.appendFileSync(f.planning.resume_capability.test_evidence.path,' ')],
 ['resume source',f=>f.planning.resume_capability.executor_sources[0].sha256='0'.repeat(64)]
])test('G104 v2 hardened plan rejects '+name,async t=>{const f=await hardenedPlanFixture(t);mutate(f);assert.equal(f.plan().result,'BLOCK');});
function collectorFixture(t,productSha){
  const f=historicalOwnershipCase(t),r=f.c.root,tx='COLLECTOR',td=at(r,'.local/ro-stack/krm-transactions/'+tx);
  fs.mkdirSync(path.dirname(td),{recursive:true});fs.renameSync(f.c.txRoot,td);f.c.txRoot=td;
  fs.mkdirSync(path.dirname(at(r,DASHBOARD_SERVICE.path)),{recursive:true});fs.copyFileSync(at(root,DASHBOARD_SERVICE.path),at(r,DASHBOARD_SERVICE.path));
  const service={...DASHBOARD_SERVICE,sha256:hash(at(r,DASHBOARD_SERVICE.path))};
  const manifest=at(td,'manifest.json');fs.writeFileSync(manifest,JSON.stringify({files:[service],removed_files:[]}));
  const proofFile=at(td,'post-reboot-lifecycle/attempt-1.dashboard.json');fs.writeFileSync(proofFile,JSON.stringify({schema_version:'krm-post-reboot-lifecycle-dashboard-v1',result:'DETACHED',proof:callerProof(f.h.runtime.services.dashboard,{service})}));
  fs.writeFileSync(at(td,'post-reboot-lifecycle/attempt-1.receipt.json'),JSON.stringify({dashboard_ownership:{proof:reference(r,proofFile)}}));
  const receipt=at(td,'final-receipt.json');writeNew(receipt,{transaction_id:tx,result:'PROMOTED',product_version:tx,complete_manifest:reference(r,manifest),...(productSha?{web_git_sha:productSha}:{})});
  writeNew(at(td,'journal.json'),{transaction_id:tx,status:'FINALIZED',revision:3,owner_task_id:'G104',final_receipt:reference(r,receipt)});
  writeNew(at(r,STATE),{current_deploy_id:tx,last_successful_product_version:{deploy_id:tx,receipt_sha256:hash(receipt)},fencing_generation:17,production_drift:'CLOSED'});
  const runtime={pass:true,host_boot:{boot_utc:'2026-10-02T00:00:00Z'},counts:{login:1,char:1,map:1,dashboard:1,database:1},processes:{},services:{dashboard:f.h.runtime.services.dashboard},native_port_owners:{},openkore_runtime_count:0,lifecycle_lock_present:false,launcher_pids:[],procdump_process_identity:{PROCESS_IDENTITY_MATCH:'YES'},procdump_receipt:{current:true},procdump_account:'NT AUTHORITY\\SYSTEM'};
  for(const [i,n] of ['login','char','map','database'].entries()){const file=at(r,n+'.exe');fs.writeFileSync(file,n);const identity={pid:9000+i,started_at:'2026-10-02T01:00:00Z',executable_path:file,sha256:hash(file),in_any_job:false,account:'NT AUTHORITY\\SYSTEM'};
    if(n==='database')runtime.services.database=identity;else{runtime.processes[n]=identity;runtime.native_port_owners[n]=[identity.pid];}}
  return {root:r,runtime,read:()=>collectDeploymentState({root:r,fixtureRoot:r,runtimeReader:async()=>runtime})};
}
test('G104 live collector isolated fixture verifies all payload and current ownership without writes',async t=>{const f=collectorFixture(t),before=tree(f.root),r=await f.read();assert.equal(r.result,'PASS',JSON.stringify(r.errors));assert.deepEqual(tree(f.root),before);assert.equal(r.payload_unchanged,true);assert.equal(r.identities.database.hash_scope,'POST_REBOOT_SUPPLEMENTAL_OBSERVATION');});
test('G104 collector compares lowercase historical baseline hashes by digest and rejects changed config',async t=>{
  const f=collectorFixture(t),td=at(f.root,'.local/ro-stack/krm-transactions/COLLECTOR'),config=at(f.root,'config.txt');fs.writeFileSync(config,'config');
  const admission=at(td,'admission.json');writeNew(admission,{baseline:{native:[],config:[{path:'config.txt',sha256:hash(config).toLowerCase()}],absent:[]}});
  const receipt=at(td,'final-receipt.json'),r=read(receipt);r.admission=reference(f.root,admission);fs.writeFileSync(receipt,JSON.stringify(r));
  for(const [file,key] of [[at(f.root,STATE),'last_successful_product_version'],[at(td,'journal.json'),'final_receipt']]){const v=read(file);if(key==='final_receipt')v[key]=reference(f.root,receipt);else v[key].receipt_sha256=hash(receipt);fs.writeFileSync(file,JSON.stringify(v));}
  assert.equal((await f.read()).result,'PASS');fs.appendFileSync(config,'changed');assert.ok((await f.read()).errors.some(e=>e==='COLLECTOR_PAYLOAD_CHANGED:config.txt'));
});
for(const [name,mutate] of [
 ['payload drift',f=>fs.appendFileSync(at(f.root,DASHBOARD_SERVICE.path),'drift')],
 ['Native job',f=>f.runtime.processes.map.in_any_job=true],
 ['duplicate runtime',f=>f.runtime.counts.login=2],
 ['OpenKore',f=>f.runtime.openkore_runtime_count=1],
 ['port owner',f=>f.runtime.native_port_owners.map=[]],
 ['unknown boot',f=>delete f.runtime.host_boot],
 ['missing caller proof',f=>fs.unlinkSync(at(f.root,'.local/ro-stack/krm-transactions/COLLECTOR/post-reboot-lifecycle/attempt-1.dashboard.json'))]
])test('G104 live collector fixture rejects '+name,async t=>{const f=collectorFixture(t);mutate(f);assert.equal((await f.read()).result,'BLOCK');});

async function certificationFixture(t,productSha){
  const f=collectorFixture(t,productSha),snapshot=await f.read(),candidate=fs.mkdtempSync(path.join(os.tmpdir(),'g104-certification-'));
  t.after(()=>fs.rmSync(candidate,{recursive:true,force:true}));
  const save=(name,value)=>{const file=at(candidate,name);fs.writeFileSync(file,JSON.stringify(value,null,2)+'\n');return {path:file,sha256:hash(file)};};
  const source='f'.repeat(40),tooling='e'.repeat(40),auth='d'.repeat(40),fp=fixedExecutorIdentity(root).sha256;
  const files=['executor.mjs','runner.ps1','resume.mjs'].map(p=>{fs.writeFileSync(at(candidate,p),p);return {path:p,materialized_sha256:hash(at(candidate,p))};});
  const materialization={result:'PASS',source_sha:source,clean_tree:true,fingerprint:fp,executor_file_count:files.length,checkout_filtered_match_count:files.length,execution_identity:dataHash(files),errors:[],files};
  const value={status:'ACTIVE',tooling_sha:tooling},authority={source_sha:auth,value,evidence:save('authority.json',value)};
  const current={schema_version:'krm-validation-context-v2',source_sha:source,executor_fingerprint:fp,authority_sha:auth,authority_semantic_identity:dataHash(value),environment_identity:dataHash({isolated:true}),materialization_identity:materialization.execution_identity,file_hashes:Object.fromEntries(files.map(r=>[r.path,r.materialized_sha256]))};
  const test={test_id:'certification-fixture',graph_complete:true,dependency_closure:files.map(r=>r.path),fixture_version:'g104-certification-v1',depends_on:['executor_fingerprint','authority_semantic_identity','environment_identity','materialization_identity']};
  const p={schema_version:'krm-deploy-planning-input-v2',mode:'TOOLING_CERTIFICATION',production_root:f.root,collector_evidence:save('collector.json',snapshot),candidate_tooling:{sha:source},canonical_tooling:{sha:tooling},canonical_authority:{sha:auth},materialization_identity:materialization,materialization_evidence:save('materialization.json',materialization),
    validation:{current,tests:[test],receipts:[{test_id:test.test_id,...save('validation.json',validationEvidence({test,current,result:'PASS'}))}]},
    resume_capability:{schema_version:'krm-resume-capability-v1',journal_authority:'EXISTING_KRM',immutable_phase_receipts:true,governed_stale_lock:true,immutable_terminal_plan:true,session_independent_runner:true,executor_sources:files.map(r=>({path:r.path,sha256:r.materialized_sha256})),test_evidence:save('resume-proof.json',{result:'PASS',executor_fingerprint:fp})},failure_signatures:[]};
  const release={schema_version:'krm-tooling-certification-scope-v1',product_id:'COLLECTOR',product_receipt_sha256:snapshot.monitor.last_successful_product.receipt.sha256};
  return {...f,planning:p,snapshot,authority,release,plan:()=>deployPlan({release,authority,snapshot,candidateRoot:candidate,executorSha256:fp,planning:p})};
}
test('G104 tooling certification plan observes unchanged finalized product without admission',async t=>{const f=await certificationFixture(t),before=tree(f.root),a=f.plan();assert.equal(a.result,'PASS',JSON.stringify(a.errors));assert.deepEqual(a,f.plan());assert.deepEqual(tree(f.root),before);assert.equal(a.next_fence,18);assert.equal(a.lease_acquired,false);assert.equal(a.production_admission,false);assert.deepEqual(a.SEMANTIC_DELTA,[]);});
for(const [name,mutate] of [
 ['product bytes',f=>fs.appendFileSync(at(f.root,DASHBOARD_SERVICE.path),'changed')],
 ['state anchor',f=>fs.appendFileSync(at(f.root,STATE),' ')],
 ['collector receipt',f=>fs.appendFileSync(f.planning.collector_evidence.path,' ')],
 ['candidate dirty',f=>f.planning.materialization_identity.clean_tree=false],
 ['canonical authority',f=>f.authority.value.tooling_sha='0'.repeat(40)],
 ['authority dependency',f=>f.planning.validation.current.authority_semantic_identity='0'.repeat(64)],
 ['validation receipt',f=>fs.appendFileSync(f.planning.validation.receipts[0].path,' ')],
 ['resume sources',f=>f.planning.resume_capability.executor_sources=[]],
 ['active lease',f=>{f.snapshot.monitor.transaction.lease_present=true;fs.writeFileSync(f.planning.collector_evidence.path,JSON.stringify(f.snapshot));f.planning.collector_evidence.sha256=hash(f.planning.collector_evidence.path);}],
 ['failure signature',f=>f.planning.failure_signatures=['UNKNOWN']]
])test('G104 tooling certification rejects '+name,async t=>{const f=await certificationFixture(t);mutate(f);assert.equal(f.plan().result,'BLOCK');});

test('G104 actual KRM boundary profile measures eight operations and safely reuses immutable validation',async t=>{
  const profile=profileValidation(),f=genericPolicy((await applied(t,{validationProfile:profile})).reboot());
  await f.preflight();await f.preflight();await f.reconcile();await f.finish();
  const result=profile.report(),operations=new Set(result.rows.map(r=>r.operation));
  for(const name of ['complete_file_hashing','history_reconstruction','ownership_verification','git_materialization_checks','acceptance_evidence_hashing','manifest_validation','runtime_observation','authority_reload'])assert.ok(operations.has(name),name);
  assert.ok(result.rows.some(r=>r.operation==='manifest_validation'&&r.reused));assert.equal(result.production_speedup,'NOT_MEASURED');
  if(process.env.G104_PROFILE_OUTPUT)fs.writeFileSync(process.env.G104_PROFILE_OUTPUT,JSON.stringify({...result,evidence_scope:'ACTUAL_EXECUTOR_ISOLATED_FIXTURE'},null,2)+'\n');
});
