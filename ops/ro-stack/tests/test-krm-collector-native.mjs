import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import {bytesHash} from '../krm-release-data.mjs';
import {STATE} from '../krm-executor-contract.mjs';
import {KRM_LEASE,KRM_PENDING} from '../krm-successor-contract.mjs';
import {deploymentMonitor,payloadObservation,collectDeploymentState} from '../krm-live-state-collector.mjs';
function fixture(t,{applied=true,web=false}={}){
  const root=fs.realpathSync.native(fs.mkdtempSync(path.join(os.tmpdir(),'krm-collector-native-')));
  t.after(()=>fs.rmSync(root,{recursive:true,force:true}));
  const put=(p,b)=>{fs.mkdirSync(path.dirname(path.join(root,p)),{recursive:true});
    const bytes=Buffer.from(typeof b==='string'?b:JSON.stringify(b));fs.writeFileSync(path.join(root,p),bytes);return {path:p,sha256:bytesHash(bytes)};};
  const read=p=>JSON.parse(fs.readFileSync(path.join(root,p),'utf8'));
  const dir=id=>'.local/ro-stack/krm-transactions/'+id;
  const old='PRODUCT',id=applied?'APPLIED_NATIVE':old,tx=dir(id),owner='HUNT',leaseId='same-lease';
  const w=put('ops/ro-stack/dashboard/app.js','current web'),n=put('.local/ro-stack/rathena/map-server.exe','current native');
  const m={files:[w],removed_files:[{path:'public/retired.png'}]},manifest=put(tx+'/bundle/manifest.json',m);
  const b={schema_version:'krm-release-bundle-v2',owner_task_id:owner,sql:[],native:[n],files:[w],config:[],
    manifest:{path:'manifest.json',sha256:manifest.sha256}};
  const bundle=put(tx+'/bundle/bundle.json',b);
  const lease={status:'ACTIVE',transaction_id:id,owner_task_id:owner,lease_id:leaseId,fencing_generation:40,bundle_sha256:bundle.sha256};
  const stages=Object.fromEntries(['native','assets','web'].map(s=>[s,put(tx+'/'+s+'.json',{actual:{},stage:s})]));
  const rollback=put(tx+'/rollback.json',{strategy:'retained'});
  const receipt=put(dir(old)+'/final-receipt.json',{schema_version:web?'web-only-deployment-receipt-v1':'krm-deployment-receipt-v1',
    result:'PROMOTED',transaction_id:old,...(web?{complete_manifest:manifest}:{bundle})});
  const journal={schema_version:'krm-executor-journal-v1',transaction_id:id,owner_task_id:owner,lease,
    bundle_sha256:bundle.sha256,revision:12,status:applied?'APPLIED':'FINALIZED',stages,rollback,
    ...(!applied?{final_receipt:receipt}:{})};
  put(tx+'/journal.json',journal);
  put(STATE,{current_deploy_id:old,fencing_generation:40,production_drift:applied?'OPEN':'CLOSED',
    last_successful_product_version:{deploy_id:old,receipt_sha256:receipt.sha256}});
  if(applied){put(KRM_LEASE,lease);put(KRM_PENDING,lease);}
  const monitor=()=>deploymentMonitor(root,{runDirectories:[]});
  return {root,put,read,id,tx,journal,b,bundle,m,manifest,lease,monitor,observe:()=>payloadObservation(root,monitor())};
}
test('APPLIED Native payload follows current hash-bound bundle, keeping product success separate',t=>{
  const f=fixture(t);const before=f.read(STATE),p=f.observe();
  assert.equal(p.payload_basis,'CURRENT_APPLIED_KRM_BUNDLE');assert.equal(p.native.journal.status,'APPLIED');
  assert.equal(f.monitor().last_successful_product.id,'PRODUCT');assert.equal(f.monitor().transaction.id,'APPLIED_NATIVE');
  assert.equal(p.inventory.length,3);assert.deepEqual(f.read(STATE),before);
});
test('Native finalized receipt uses its bundle manifest without complete_manifest',t=>{
  const f=fixture(t,{applied:false});assert.equal(f.observe().payload_basis,'FINALIZED_KRM_BUNDLE');
});
test('Web-only finalized receipt still uses complete_manifest',t=>{
  const f=fixture(t,{applied:false,web:true});assert.equal(f.observe().payload_basis,'FINALIZED_WEB_MANIFEST');
});
for(const [name,change,error] of [
  ['map drift',f=>f.put('.local/ro-stack/rathena/map-server.exe','tampered'),/PAYLOAD_CHANGED/],
  ['manifest drift',f=>f.put(f.manifest.path,{files:[]}),/MANIFEST_CHANGED/],
  ['bundle drift',f=>f.put(f.bundle.path,{...f.b,native:[]}),/BUNDLE_CHANGED/],
  ['lease owner',f=>f.put(KRM_LEASE,{...f.lease,owner_task_id:'other'}),/OWNER_FENCE/],
  ['lease transaction',f=>f.put(KRM_LEASE,{...f.lease,transaction_id:'other'}),/OWNER_FENCE/],
  ['released lease',f=>f.put(KRM_LEASE,{...f.lease,status:'RELEASED'}),/OWNER_FENCE/],
  ['lease fence',f=>f.put(KRM_LEASE,{...f.lease,fencing_generation:41}),/OWNER_FENCE/],
  ['pending owner',f=>f.put(KRM_PENDING,{...f.lease,owner_task_id:'other'}),/OWNER_FENCE/],
  ['missing stage',f=>f.put(f.tx+'/journal.json',{...f.journal,stages:{}}),/APPLY_INCOMPLETE/],
  ['stage drift',f=>f.put(f.tx+'/web.json',{}),/STAGE_CHANGED/],
  ['rollback drift',f=>f.put(f.tx+'/rollback.json',{}),/ROLLBACK_CHANGED/],
  ['restored retired file',f=>f.put('public/retired.png','unexpected'),/PAYLOAD_CHANGED/],
])test('Native collector fails closed on '+name,t=>{const f=fixture(t);change(f);assert.throws(f.observe,error);});
test('missing Web manifest reference reports a named boundary error',t=>{
  const f=fixture(t,{applied:false,web:true}),state=f.read(STATE);
  const r=f.put('.local/ro-stack/krm-transactions/PRODUCT/final-receipt.json',
    {schema_version:'web-only-deployment-receipt-v1',transaction_id:'PRODUCT',result:'PROMOTED'});
  f.put(STATE,{...state,last_successful_product_version:{deploy_id:'PRODUCT',receipt_sha256:r.sha256}});
  assert.throws(f.observe,/COLLECTOR_MANIFEST_REFERENCE/);
});
test('full collector preserves payload observation and blocks absent runtime proof without undefined.path',async t=>{
  const f=fixture(t),r=await collectDeploymentState({root:f.root,fixtureRoot:f.root,runDirectories:[],runtimeReader:async()=>({})});
  assert.equal(r.result,'BLOCK');assert.equal(r.payload_unchanged,true);
  assert.equal(r.payload.payload_basis,'CURRENT_APPLIED_KRM_BUNDLE');
  assert.ok(r.errors.includes('HOST_BOOT_UNKNOWN'));
  assert.ok(r.errors.every(e=>!e.includes('undefined')&&!e.includes('Cannot read')));
});
function runtimeFixture(f){
  const time='2026-10-12T00:00:00Z',account='fixture',token='a'.repeat(32),helper='A'.repeat(64);
  const services=Object.fromEntries(['login','char','map','dashboard','database'].map((name,i)=>{
    const file=name==='map'?'.local/ro-stack/rathena/map-server.exe':'process/'+name+'.exe';
    const ref=name==='map'?f.b.native[0]:f.put(file,'fixture '+name);
    return [name,{pid:100+i,started_at:time,account,executable_path:path.join(f.root,file),executable_sha256:ref.sha256,
      parent_pid:50,in_any_job:false}];
  }));
  const runtime={pass:true,host_boot:{boot_utc:time},counts:Object.fromEntries(Object.keys(services).map(n=>[n,1])),
    processes:{login:services.login,char:services.char,map:services.map},services:{dashboard:services.dashboard,database:services.database},
    native_port_owners:{login:[100],char:[101],map:[102]},openkore_runtime_count:0,lifecycle_lock_present:false,launcher_pids:[],
    procdump_process_identity:{PROCESS_IDENTITY_MATCH:'YES'},procdump_receipt:{fixture:true},procdump_account:'NT AUTHORITY\\SYSTEM'};
  const service=f.put('ops/ro-stack/dashboard-service.ps1','fixture service');
  f.b.files.push(service);f.m.files.push(service);f.b.manifest.sha256=f.put(f.manifest.path,f.m).sha256;
  Object.assign(f.b,{launch_ownership:'krm-start-ownership-v1',dashboard_ownership:'krm-dashboard-caller-ownership-v2',
    config_identity_sha256:'C'.repeat(64),executor_tooling:[{path:'ops/ro-stack/job-breakaway-launch.ps1',sha256:helper}],
    dashboard_caller_helper:{path:'ops/ro-stack/dashboard-caller-job.ps1',sha256:helper}});
  const bundle=f.put(f.bundle.path,f.b);f.lease.bundle_sha256=bundle.sha256;
  const caller={pid:40,started_at:time,in_any_job:true,account};
  const launcher={mechanism:'LOCAL_CIM_WIN32_PROCESS_CREATE',helper_sha256:helper,caller,
    worker:{pid:45,in_any_job:false,account},child:{pid:50,in_any_job:false,account}};
  const proof={schema_version:'krm-dashboard-caller-ownership-v2',role:'dashboard',transaction_id:f.id,
    lease_id:f.lease.lease_id,fencing_generation:40,bundle_sha256:bundle.sha256,config_identity_sha256:f.b.config_identity_sha256,
    launcher,services:{dashboard:services.dashboard},caller_job_proof:{schema_version:'dashboard-caller-job-v1',helper_sha256:helper,
      service_sha256:service.sha256,token,caller_job:{name:'Local\\CI824_DashboardCaller_'+token,limit_flags:8192,
        kill_on_job_close:true,known_member:true,closed:true,owner_terminated:true,owner:caller},
      caller_job_member:false,caller_job_member_before:false,caller_job_member_after:false,caller_end_survival:'PASS',
      ownership_state:'NO_JOB',before:services.dashboard,after_activity:services.dashboard,node:services.dashboard,
      launcher,caller,health_uri:'http://127.0.0.1:8788/api/health',request_sha256:helper}};
  const proofRef=f.put(f.tx+'/payload/web/dashboard-start-ownership.json',proof);
  const payload=f.put(f.tx+'/payload/web/receipt.json',{job_independence:proofRef});
  f.journal.stages.web=f.put(f.tx+'/web.json',{actual:{receipt:payload}});
  f.put(f.tx+'/journal.json',{...f.journal,bundle_sha256:bundle.sha256,lease:f.lease});
  f.put(KRM_LEASE,f.lease);f.put(KRM_PENDING,f.lease);
  return {runtime,proof,proofRef};
}
test('full Native collector passes isolated current Dashboard caller proof and preserves all files',async t=>{
  const f=fixture(t),{runtime}=runtimeFixture(f),before=f.read(STATE);
  const r=await collectDeploymentState({root:f.root,fixtureRoot:f.root,runDirectories:[],runtimeReader:async()=>runtime});
  assert.equal(r.result,'PASS',JSON.stringify(r.errors));assert.equal(r.payload_unchanged,true);
  assert.equal(r.dashboard_ownership.source,'KRM_WEB_STAGE');assert.deepEqual(f.read(STATE),before);
  assert.equal(r.payload.native.bundle.value,undefined); // no historical bundle duplication in collector output
});
test('full Native collector rejects a replaced current Dashboard process',async t=>{
  const f=fixture(t),{runtime}=runtimeFixture(f);runtime.services.dashboard={...runtime.services.dashboard,pid:999};
  const r=await collectDeploymentState({root:f.root,fixtureRoot:f.root,runDirectories:[],runtimeReader:async()=>runtime});
  assert.equal(r.result,'BLOCK');assert.ok(r.errors.some(e=>/PROCESS|IDENTITY/.test(e)));
});
test('ADOPT web ownership requires existing KRM adoption proof',async t=>{
  const f=fixture(t),{runtime}=runtimeFixture(f);
  f.journal.stages.web=f.put(f.tx+'/web.json',{actual:{reused_from:{transaction_id:'unbound'}}});
  f.put(f.tx+'/journal.json',{...f.journal,bundle_sha256:f.lease.bundle_sha256});
  const r=await collectDeploymentState({root:f.root,fixtureRoot:f.root,runDirectories:[],runtimeReader:async()=>runtime});
  assert.equal(r.result,'BLOCK');assert.ok(r.errors.some(e=>/KRM_ADOPTION_IDENTITY_INVALID/.test(e)));
});
