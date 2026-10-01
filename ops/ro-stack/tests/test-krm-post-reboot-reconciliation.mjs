import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import {fileURLToPath} from 'node:url';
import {spawnSync} from 'node:child_process';
import {fixture} from './krm-release-data-fixture.mjs';
import {executeG95} from '../krm-web-only-executor.mjs';
import {STATE,at,hash,read} from '../krm-executor-contract.mjs';
import {KRM_LEASE,KRM_PENDING} from '../krm-successor-contract.mjs';
import {sealReleaseData,dataHash,fixedExecutorIdentity} from '../krm-release-data.mjs';
import {manifestDigest} from '../web-complete-manifest.mjs';
import {TOOLING_REF,REPOSITORY,validateContinuationAuthority,validateToolingAuthority} from '../krm-v2-authority.mjs';
import {REBOOT_SCHEMA,REBOOT_AUTH_SCHEMA,REBOOT_ACTIONS} from '../krm-post-reboot-reconciliation.mjs';
const root=fileURLToPath(new URL('../../..',import.meta.url)),oldSHA='e'.repeat(40),newSHA='f'.repeat(40);
const tree=r=>fs.readdirSync(r,{withFileTypes:true}).flatMap(e=>e.isDirectory()?tree(at(r,e.name)):[[at(r,e.name),hash(at(r,e.name))]]);
async function applied(t){
  const f=await fixture(t),d=structuredClone(f.m.release_data);
  d.cutover={schema_version:'krm-canonical-cutover-v2',product_version:'test-'+d.release_id,executor_exact_sha:oldSHA,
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
  await f.admit();await f.apply();f.accept();
  f.history=Object.fromEntries(['admission.json','manifest.json','journal.json','web-only-plan.json','web.intent.json'].map(n=>[n,hash(at(f.newTx,n))]));
  f.j=read(at(f.newTx,'journal.json'));f.oldNative=structuredClone(f.runtime.processes);
  f.oldProduct=read(at(f.root,STATE)).current_deploy_id;
  f.reboot=()=>{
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
      release_manifest_digest:f.m.release_data.digest,historical_executor_sha:oldSHA,historical_executor_fingerprint:f.m.release_data.executor.sha256,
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
        product_version:f.m.release_data.cutover.product_version,executor_sha:oldSHA,
        executor_fingerprint:q.historical_executor_fingerprint}},runtime_continuations:{[f.args.transactionId]:q}};
    f.args.postRebootContinuation=true;f.args.continuationAuthority={authority,authoritySha:'d'.repeat(40),
      facts:{head:newSHA,remote_tooling_sha:newSHA,clean:true,repository:REPOSITORY,fingerprint:fixedExecutorIdentity(root).sha256}};
    f.q=q;return f;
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
  assert.equal(r.status,0,r.stdout+r.stderr);assert.match(r.stdout,/LIFECYCLE_REBOOT_SELECTION_PASS checks=3/);
});
