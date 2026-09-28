import {test} from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import {krmDigest} from '../krm-release-identity.mjs';
import {verifyStartOwnership} from '../krm-launch-ownership.mjs';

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
