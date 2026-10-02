import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import {fileURLToPath} from 'node:url';
import {spawnSync} from 'node:child_process';
import {fixture} from './krm-release-data-fixture.mjs';
import {executeG95} from '../krm-web-only-executor.mjs';
import {STATE,at,hash,read,writeNew,reference} from '../krm-executor-contract.mjs';
import {KRM_LEASE,KRM_PENDING} from '../krm-successor-contract.mjs';
import {sealReleaseData,dataHash,fixedExecutorIdentity} from '../krm-release-data.mjs';
import {manifestDigest} from '../web-complete-manifest.mjs';
import {TOOLING_REF,REPOSITORY,validateContinuationAuthority,validateToolingAuthority} from '../krm-v2-authority.mjs';
import {REBOOT_SCHEMA,REBOOT_AUTH_SCHEMA,REBOOT_POLICY_SCHEMA,REBOOT_ACTIONS,LIFECYCLE_SCHEMA,continuationDashboardOwnership} from '../krm-post-reboot-reconciliation.mjs';
import {deployPlan,validationReuse} from '../krm-deploy-plan.mjs';
import {FAILURE_CATALOG,FAILURE_CATALOG_VERSION,failureSignature} from '../krm-deployment-failures.mjs';
const root=fileURLToPath(new URL('../../..',import.meta.url)),oldSHA='e'.repeat(40),newSHA='f'.repeat(40);
const tree=r=>fs.readdirSync(r,{withFileTypes:true}).flatMap(e=>e.isDirectory()?tree(at(r,e.name)):[[at(r,e.name),hash(at(r,e.name))]]);
// Isolated stand-in for the sealed complete-manifest dashboard-service.ps1 row.
const DASHBOARD_SERVICE={path:'ops/ro-stack/dashboard-service.ps1',sha256:'D'.repeat(64)};
const dashboardCtx=()=>({root,bundle:{dashboard_ownership:'krm-dashboard-caller-ownership-v2',
  dashboard_caller_helper:{path:'ops/ro-stack/dashboard-caller-job.ps1',sha256:hash(at(root,'ops/ro-stack/dashboard-caller-job.ps1'))},files:[DASHBOARD_SERVICE]}});
// dashboard-caller-job-v1 proof shape as emitted by Start-DashboardWithCallerJob.
function callerProof(node,{token='c'.repeat(32),state}={}){
  const v={pid:node.pid,started_at:node.started_at,executable_path:node.executable_path,executable_sha256:node.sha256,
    parent_pid:node.parent_pid,account:node.account,in_any_job:node.in_any_job};
  const owner={pid:7001,started_at:'2026-10-01T15:30:00.0000000Z',account:node.account,in_any_job:true};
  return {schema_version:'dashboard-caller-job-v1',token,caller:{pid:7000,account:node.account},
    caller_job:{name:'Local\\CI824_DashboardCaller_'+token,limit_flags:8192,kill_on_job_close:true,owner,known_member:true,closed:true,owner_terminated:true},
    launcher:{caller:{pid:owner.pid,started_at:owner.started_at,account:node.account},worker:{pid:7002,account:node.account,in_any_job:false},
      child:{pid:node.parent_pid,account:node.account,in_any_job:false}},
    service_sha256:DASHBOARD_SERVICE.sha256,helper_sha256:dashboardCtx().bundle.dashboard_caller_helper.sha256,
    node:{...v},before:{...v},after_activity:{...v},caller_job_member_before:false,caller_job_member_after:false,caller_job_member:false,
    caller_end_survival:'PASS',ownership_state:state??(node.in_any_job?'SELF_OWNED_JOB':'NO_JOB'),
    health_uri:'http://127.0.0.1:8788/api/health',request_sha256:'b'.repeat(64)};
}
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
async function applied(t,executorSHA=oldSHA){
  const f=await fixture(t);cutoverFixture(f,executorSHA);
  f.runtime.services={};
  for(const [i,n] of ['dashboard','database'].entries()){
    const exe=at(f.root,n+'.exe');fs.writeFileSync(exe,'accepted '+n);
    f.runtime.counts[n]=1;f.runtime.services[n]={pid:n==='dashboard'?f.runtime.dashboard_pid:f.runtime.database_pid,
      executable_path:exe,sha256:hash(exe),started_at:'2026-09-29T12:00:00Z',parent_pid:4,
      account:'NT AUTHORITY\\SYSTEM',in_any_job:false};
  }
  await f.admit();await f.apply();f.accept();
  f.history=Object.fromEntries(['admission.json','manifest.json','journal.json','web-only-plan.json','web.intent.json'].map(n=>[n,hash(at(f.newTx,n))]));
  f.j=read(at(f.newTx,'journal.json'));f.oldNative=structuredClone(f.runtime.processes);
  f.oldProduct=read(at(f.root,STATE)).current_deploy_id;
  f.adapter.dashboardService=DASHBOARD_SERVICE;
  // A completed prior lifecycle attempt whose exact caller-job proof binds the current Dashboard.
  f.priorLifecycle=(n=1)=>{
    const dir=at(f.newTx,'post-reboot-lifecycle');fs.mkdirSync(dir,{recursive:true});
    const res=at(dir,'attempt-'+n+'.dashboard.json');
    writeNew(at(dir,'attempt-'+n+'.intent.json'),{schema_version:LIFECYCLE_SCHEMA,attempt:n,fixture:'PRIOR_LIFECYCLE'});
    writeNew(res,{schema_version:'krm-post-reboot-lifecycle-dashboard-v1',attempt:n,result:'DETACHED',proof:callerProof(f.runtime.services.dashboard)});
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
      f.runtime.services[n].pid=5100+i;f.runtime.services[n].started_at=start;
      f.runtime[n==='dashboard'?'dashboard_pid':'database_pid']=5100+i;
    }
    f.runtime.procdump_receipt={procdumpAttachStatus:'ATTACHED',mapPid:f.runtime.pids.map,procdumpAttachedPid:f.runtime.pids.map,
      procdumpProcessId:6100,mapStartTimeUtc:start};
    f.runtime.procdump_process_identity={PROCESS_IDENTITY_MATCH:'YES',target_pid:f.runtime.pids.map,
      procdump_target_pid:f.runtime.pids.map,procdump_pid:6100,process_alive:true};
    f.runtime.procdump_account='NT AUTHORITY\\SYSTEM';
    const q={schema_version:REBOOT_AUTH_SCHEMA,status:'ACTIVE',transaction_id:f.args.transactionId,owner_task_id:f.args.owner,
      release_manifest_digest:f.m.release_data.digest,historical_executor_sha:f.m.release_data.cutover.executor_exact_sha,historical_executor_fingerprint:f.m.release_data.executor.sha256,
      successor_executor_sha:newSHA,successor_executor_fingerprint:fixedExecutorIdentity(root).sha256,
      admission_sha256:f.history['admission.json'],manifest_sha256:f.history['manifest.json'],
      fence:f.j.lease.fencing_generation,lease_id:f.j.lease.lease_id,host_id:'isolated-host',boot_utc:boot,
      recovery_window_seconds:86400,max_reconciliations:1,allowed_actions:REBOOT_ACTIONS,
      complete_file_count:f.m.files.length,mutation_file_count:f.m.release_data.changes.length,inherited_mp4_count:0,
      service_baselines:structuredClone(f.runtime.services)};
    const authority={schema_version:'canonical-deployment-authority-v2',status:'ACTIVE',repository:REPOSITORY,tooling_ref:TOOLING_REF,
      tooling_sha:newSHA,executor_fingerprint:q.successor_executor_fingerprint,
      executor_schema:f.m.release_data.executor.schema_version,release_manifest_schema:f.m.release_data.schema_version,
      release_admissions:{[f.args.transactionId]:{status:'ACTIVE',owner_task_id:f.args.owner,manifest_digest:f.m.release_data.digest,
        product_version:f.m.release_data.cutover.product_version,executor_sha:f.m.release_data.cutover.executor_exact_sha,
        executor_fingerprint:q.historical_executor_fingerprint}},runtime_continuations:{[f.args.transactionId]:q}};
    f.args.postRebootContinuation=true;f.args.continuationAuthority={authority,authoritySha:'d'.repeat(40),
      facts:{head:newSHA,remote_tooling_sha:newSHA,clean:true,repository:REPOSITORY,fingerprint:fixedExecutorIdentity(root).sha256}};
    f.q=q;if(priorLifecycle)f.priorLifecycle();return f;
  };
  f.preflight=()=>executeG95({...f.args,action:'post-reboot-preflight',execute:false});
  f.reconcile=()=>executeG95({...f.args,action:'post-reboot-reconcile'});
  return f;
}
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

async function planFixture(t){
  const f=await fixture(t),webSHA='b'.repeat(40),final=at(f.stage,'plan-finalized.json');
  f.write(f.stage,'plan-finalized.json',{result:'PROMOTED',transaction_id:f.m.release_data.predecessor.product.deploy_id,web_git_sha:webSHA});
  const d=structuredClone(f.m.release_data);d.predecessor.product.receipt_sha256=hash(final);f.m.release_data=sealReleaseData(d);cutoverFixture(f);
  const snap=f.snapshot();snap.product=f.m.release_data.predecessor.product;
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
test('G104 catalog has eleven immutable nine-field rules; unknown errors require bounded diagnosis',()=>{
  assert.equal(FAILURE_CATALOG.length,11);assert.equal(FAILURE_CATALOG_VERSION,'krm-failure-signatures-v1');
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
