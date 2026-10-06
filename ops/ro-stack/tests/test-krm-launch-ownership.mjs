import {test} from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import {krmDigest} from '../krm-release-identity.mjs';
import {verifyStartOwnership,assertDashboardCurrentIdentity} from '../krm-launch-ownership.mjs';

function fixture(t,role='native') {
  const root=fs.mkdtempSync(path.join(os.tmpdir(),'krm-start-proof-'));
  t.after(()=>{assert.equal(path.dirname(root),path.resolve(os.tmpdir()));fs.rmSync(root,{recursive:true,force:true});});
  const h='a'.repeat(64),ctx={root,transactionId:'tx-start',bundleHash:h,lease:{lease_id:'lease',fencing_generation:5},
    bundle:{launch_ownership:'krm-start-ownership-v1',config_identity_sha256:h,executor_tooling:[{path:'ops/ro-stack/job-breakaway-launch.ps1',sha256:h}]}};
  const runtime={pids:{},processes:{},DashboardPid:14};
  const proof={schema_version:'krm-start-ownership-v1',role,transaction_id:ctx.transactionId,lease_id:'lease',fencing_generation:5,
    bundle_sha256:h,config_identity_sha256:h,launcher:{mechanism:'LOCAL_CIM_WIN32_PROCESS_CREATE',helper_sha256:h,
      caller:{account:'TEST'},worker:{pid:1,account:'TEST',in_any_job:false},child:{pid:2,account:'TEST',in_any_job:false}},services:{}};
  for(const [i,name] of (role==='native'?['login','char','map']:['dashboard']).entries()) {
    const s={pid:role==='native'?11+i:14,started_at:'2026-09-28T17:13:00.000Z',in_any_job:false,
      executable_path:path.join(root,role==='native'?'.local/ro-stack/rathena/'+name+'-server.exe':'node.exe')};
    fs.mkdirSync(path.dirname(s.executable_path),{recursive:true});fs.writeFileSync(s.executable_path,'isolated executable identity');
    if(role==='dashboard'){s.account='TEST';s.executable_sha256=krmDigest(fs.readFileSync(s.executable_path));}
    proof.services[name]=s;runtime.pids[name]=s.pid;runtime.processes[name]=structuredClone(s);
  }
  const ref={path:'.local/ro-stack/krm-transactions/tx-start/'+(role==='native'?'authority/native-start-ownership.json':'payload/web/dashboard-start-ownership.json')};
  const write=()=>{const f=path.join(root,ref.path);fs.mkdirSync(path.dirname(f),{recursive:true});const bytes=JSON.stringify(proof);fs.writeFileSync(f,bytes);ref.sha256=krmDigest(bytes);};
  write();return {ctx,proof,ref,runtime,write,run:()=>verifyStartOwnership(ctx,ref,role,runtime)};
}
for(const role of ['native','dashboard'])test(role+' receipt binds exact generation/fence/helper and outside-job identities',t=>{
  const f=fixture(t,role);assert.deepEqual(f.run(),f.ref);
});
for(const [name,mutate] of [
  ['wrong transaction',f=>f.proof.transaction_id='other'],['wrong lease',f=>f.proof.lease_id='other'],
  ['wrong fence',f=>f.proof.fencing_generation=4],['wrong bundle',f=>f.proof.bundle_sha256='b'.repeat(64)],
  ['config drift',f=>f.proof.config_identity_sha256='b'.repeat(64)],['helper drift',f=>f.proof.launcher.helper_sha256='b'.repeat(64)],
  ['launcher in job',f=>f.proof.launcher.child.in_any_job=true],['worker in job',f=>f.proof.launcher.worker.in_any_job=true],
  ['wrong account',f=>f.proof.launcher.worker.account='other'],['native in job',f=>f.proof.services.map.in_any_job=true],
  ['current native in job',f=>f.runtime.processes.map.in_any_job=true],['PID changed',f=>f.proof.services.map.pid=99],
  ['PID reused',f=>f.proof.services.map.started_at='2026-09-28T17:14:00Z'],
  ['path changed',f=>f.proof.services.map.executable_path='C:/arbitrary/map-server.exe'],
  ['missing identity',f=>delete f.proof.services.char]
])test('fail closed: '+name,t=>{const f=fixture(t);mutate(f);f.write();assert.throws(f.run,/KRM_START_OWNERSHIP_/);});
test('missing reference, byte drift and path swap rejected',t=>{
  const f=fixture(t);assert.throws(()=>verifyStartOwnership(f.ctx,null,'native',f.runtime),/REFERENCE_PATH/);
  fs.appendFileSync(path.join(f.ctx.root,f.ref.path),' ');assert.throws(f.run,/HASH/);
  f.ref.path='../arbitrary';assert.throws(f.run,/REFERENCE_PATH/);
});
test('historical receipt remains readable without inventing ownership proof',t=>{
  const f=fixture(t);delete f.ctx.bundle.launch_ownership;assert.equal(verifyStartOwnership(f.ctx,null,'native',null),null);
});

function callerFixture(t,{selfJob=true,ordinary=false}={}) {
  const f=fixture(t,'dashboard'),h='a'.repeat(64),stamp=f.proof.services.dashboard.started_at;
  f.ctx.webRecoveryTooling={git_sha:'b'.repeat(40),files:[{path:'ops/ro-stack/dashboard-caller-job.ps1',sha256:h}]};
  f.ctx.bundle.files=[{path:'ops/ro-stack/dashboard-service.ps1',sha256:h}];
  f.ref.path=f.ref.path.replace('/payload/web/','/web-recovery/attempt-1/payload/web/');
  f.proof.schema_version='krm-dashboard-caller-ownership-v2';
  f.proof.admitted_tooling_sha=f.ctx.webRecoveryTooling.git_sha;
  Object.assign(f.proof.launcher.caller,{pid:10,started_at:stamp,in_any_job:true});
  f.proof.services.dashboard.in_any_job=selfJob;f.proof.services.dashboard.parent_pid=2;
  const node=structuredClone(f.proof.services.dashboard),token='a'.repeat(32);
  f.proof.caller_job_proof={schema_version:'dashboard-caller-job-v1',token,
    helper_sha256:h,service_sha256:h,request_sha256:h,caller:{account:'TEST'},
    caller_job:{name:'Local\\CI824_DashboardCaller_'+token,limit_flags:8192,kill_on_job_close:true,
      known_member:true,closed:true,owner_terminated:true,owner:structuredClone(f.proof.launcher.caller)},
    launcher:structuredClone(f.proof.launcher),node:structuredClone(node),before:{...node,in_any_job:false},after_activity:structuredClone(node),
    caller_job_member:false,caller_job_member_before:false,caller_job_member_after:false,caller_end_survival:'PASS',
    ownership_state:selfJob?'SELF_OWNED_JOB':'NO_JOB',health_uri:'http://127.0.0.1:8788/api/health'};
  if(ordinary){
    f.ctx.bundle.dashboard_ownership='krm-dashboard-caller-ownership-v2';
    f.ctx.bundle.dashboard_caller_helper=f.ctx.webRecoveryTooling.files[0];
    delete f.ctx.webRecoveryTooling;delete f.proof.admitted_tooling_sha;
    f.ref.path=f.ref.path.replace('/web-recovery/attempt-1/payload/web/','/payload/web/');
  }
  f.write();return f;
}
for(const ordinary of [false,true])for(const selfJob of [false,true])test((ordinary?'ordinary':'recovery')+' Dashboard exact caller exclusion and survival accepts '+(selfJob?'SELF_OWNED_JOB':'NO_JOB'),t=>{
  const f=callerFixture(t,{selfJob,ordinary});assert.deepEqual(f.run(),f.ref);
});

test('sealed adoption loader retains Dashboard reference identity fence and caller checks',t=>{
  const f=callerFixture(t,{ordinary:true}),file=path.join(f.ctx.root,f.ref.path),bytes=fs.readFileSync(file);
  const load=ref=>{assert.deepEqual(ref,f.ref);assert.equal(krmDigest(bytes),ref.sha256);return JSON.parse(bytes.toString('utf8'));};
  fs.rmSync(file);
  assert.deepEqual(verifyStartOwnership(f.ctx,f.ref,'dashboard',f.runtime,{load}),f.ref);
  for(const mutate of [p=>p.fencing_generation++,p=>p.caller_job_proof.caller_job_member=true,
    p=>p.services.dashboard.pid++]){
    const proof=load(f.ref);mutate(proof);
    assert.throws(()=>verifyStartOwnership(f.ctx,f.ref,'dashboard',f.runtime,{load:()=>proof}),/KRM_START_OWNERSHIP_/);
  }
  assert.throws(()=>verifyStartOwnership(f.ctx,{...f.ref,path:'../foreign'},'dashboard',f.runtime,{load}),/REFERENCE_PATH/);
});
for(const ordinary of [false,true])
for(const [name,mutate] of [
  ['known caller member',p=>p.caller_job_member=true],
  ['unknown caller member',p=>p.caller_job_member=null],
  ['unknown before',p=>delete p.caller_job_member_before],
  ['caller member after child',p=>p.caller_job_member_after=true],
  ['unknown job handle identity',p=>p.caller_job.name='unknown'],
  ['no KILL_ON_JOB_CLOSE',p=>p.caller_job.limit_flags=0],
  ['caller still alive',p=>p.caller_job.owner_terminated=false],
  ['caller close unproven',p=>p.caller_job.closed=false],
  ['survival failed',p=>p.caller_end_survival='FAIL'],
  ['known member calibration absent',p=>p.caller_job.known_member=false],
  ['classification caller member',p=>p.ownership_state='CALLER_JOB_MEMBER'],
  ['classification unknown',p=>p.ownership_state='UNKNOWN'],
  ['same PID new generation',p=>p.node.started_at='2026-09-29T00:00:00Z'],
  ['different surviving PID',p=>p.node.pid=123],
  ['different parent',p=>p.node.parent_pid=999],
  ['changed executable',p=>p.node.executable_sha256='b'.repeat(64)],
  ['changed helper',p=>p.helper_sha256='b'.repeat(64)],
  ['changed service script',p=>p.service_sha256='b'.repeat(64)],
  ['launcher caller mismatch',p=>p.caller_job.owner.pid=99],
])test((ordinary?'ordinary':'recovery')+' Dashboard caller contract rejects '+name,t=>{
  const f=callerFixture(t,{ordinary});mutate(f.proof.caller_job_proof);f.write();assert.throws(f.run,/KRM_START_OWNERSHIP_/);
});
test('ordinary proof requires sealed helper identity and caller proof',t=>{
  const f=callerFixture(t,{ordinary:true});f.ctx.bundle.dashboard_caller_helper.sha256='c'.repeat(64);
  assert.throws(f.run,/CALLER_PROOF_SOURCE/);
  f.ctx.bundle.dashboard_caller_helper.sha256='a'.repeat(64);delete f.proof.caller_job_proof;
  f.write();assert.throws(f.run,/CALLER_PROOF_SOURCE/);
});
test('Dashboard amended receipt requires admitted tooling and exact recovery path',t=>{
  const f=callerFixture(t);f.proof.admitted_tooling_sha='c'.repeat(40);f.write();assert.throws(f.run,/ADMITTED_TOOLING/);
  delete f.ctx.webRecoveryTooling;assert.throws(f.run,/REFERENCE_PATH/);
});

test('current Dashboard retains exact surviving identity and permits self-owned Job',t=>{
  const f=callerFixture(t),current=structuredClone(f.proof.services.dashboard),runtime={dashboard_pid:current.pid};
  assert.equal(assertDashboardCurrentIdentity(f.proof,current,runtime),true);
  for(const patch of [{pid:999},{started_at:'2026-09-29T01:01:01Z'},{executable_sha256:'c'.repeat(64)},
    {account:'other'},{parent_pid:999},{in_any_job:null}])
    assert.throws(()=>assertDashboardCurrentIdentity(f.proof,{...current,...patch},runtime),/CURRENT_DASHBOARD_IDENTITY/);
});
