import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { executeKrm,executorGate } from '../krm-release-executor.mjs';
import { rolloverFixture } from './krm-executor-fixture.mjs';
import { at,read,hash,atomic,STATE,verifyKrmFinalReceipt } from '../krm-executor-contract.mjs';
import { KRM_LEASE,KRM_PENDING } from '../krm-successor-contract.mjs';
import { assertRecoveryVacant,assertRecoveryLive,assertGenerationCurrent } from '../krm-runtime-recovery.mjs';

const names=['login','char','map'];
const tx=f=>at(f.root,'.local/ro-stack/krm-transactions/'+f.opts.transactionId);
const run=(f,action='recover-runtime',other={})=>executeKrm({...f.opts,action,...other});
async function ready(t) {
  const f=await rolloverFixture();t.after(f.restoreSpec);
  await run(f,'rollover');
  const j=read(at(tx(f),'journal.json'));assert.equal(j.status,'APPLIED');assert.equal(j.revision,10);
  const base=f.opts.adapterFactory,calls={recover:0,probe:0};
  Object.assign(f.runtime,{pass:false,counts:{login:0,char:0,map:0},pids:{},processes:{},
    native_port_owners:{login:[],char:[],map:[]},launcher_pids:[],lifecycle_lock_present:false,
    procdump_process_identity:{PROCESS_IDENTITY_MATCH:'NO'}});
  const recover=()=>{
    calls.recover++;
    const pids={login:101,char:102,map:103};
    f.runtime.pass=true;f.runtime.counts={login:1,char:1,map:1};f.runtime.pids=pids;
    f.runtime.processes=Object.fromEntries(names.map(n=>[n,{pid:pids[n],
      executable_path:path.join(f.root,'.local/ro-stack/rathena',n+'-server.exe'),started_at:'2026-09-28T09:00:00.000Z'}]));
    f.runtime.native_port_owners=Object.fromEntries(names.map(n=>[n,[pids[n]]]));
    f.runtime.procdump_process_identity={PROCESS_IDENTITY_MATCH:'YES'};
  };
  f.opts.adapterFactory=ctx=>{
    const a=base(ctx);
    return {...a,recoveryProbe:async()=>{calls.probe++;return true;},
      recoverRuntime:async()=>{recover();},
      verifyNative:async(r,g)=>{
        assert.equal(r.result,'COMPLETE');
        if(g)assert.equal(g.runtime.pids.map,f.runtime.pids.map);
        return true;
      }};
  };
  return {f,calls,recover,setRecovery:fn=>{const prior=f.opts.adapterFactory;
    f.opts.adapterFactory=ctx=>({...prior(ctx),recoverRuntime:fn});}};
}

test('one durable attempt creates a new generation and resume/finalize use it without stage replay',async t=>{
  const {f,calls}=await ready(t),j=read(at(tx(f),'journal.json'));
  const mutationCalls=structuredClone(f.calls);
  const old=Object.fromEntries(Object.entries(j.stages).map(([s,r])=>[s,r.sha256]));
  const stateBefore=hash(at(f.root,STATE)),leaseBefore=hash(at(f.root,KRM_LEASE)),pendingBefore=hash(at(f.root,KRM_PENDING));
  const stale=at(f.root,'.local/ro-stack/state.json');fs.writeFileSync(stale,'{"dead":"old pid"}\n');
  const result=await run(f);assert.equal(result.result,'RECOVERED');assert.equal(calls.recover,1);
  assert.deepEqual(f.calls,mutationCalls);
  assert.equal(fs.readFileSync(stale,'utf8'),'{"dead":"old pid"}\n');
  const generation=read(at(tx(f),'operational-recovery/generation.json'));
  assert.equal(generation.runtime_generation_id,result.runtime_generation_id);
  assert.equal(generation.runtime_generation_id,read(at(tx(f),'operational-recovery/attempt.json')).runtime_generation_id);
  assert.equal(generation.services.map.pid,103);
  assert.equal(hash(at(tx(f),'operational-recovery/stale-state.json')),hash(stale));
  assert.equal((await run(f)).result,'ALREADY_RECOVERED');assert.equal(calls.recover,1);
  assert.equal((await run(f,'resume')).result,'APPLIED_AWAITING_ACCEPTANCE');
  for(const [s,sha] of Object.entries(old))assert.equal(hash(at(f.root,j.stages[s].path)),sha);
  assert.equal(hash(at(f.root,STATE)),stateBefore);assert.equal(hash(at(f.root,KRM_LEASE)),leaseBefore);
  assert.equal(hash(at(f.root,KRM_PENDING)),pendingBefore);
  const done=await run(f,'finalize',f.acceptance());assert.equal(done.result,'FINALIZED');
  const receipt=read(at(tx(f),'final-receipt.json'));
  assert.equal(receipt.runtime_generation.sha256,hash(at(tx(f),'operational-recovery/generation.json')));
  assert.equal(verifyKrmFinalReceipt(receipt,f.root),true);
  assert.deepEqual(f.calls.sql,[1,1,1,1]);assert.equal(f.calls.native,2);assert.equal(f.calls.assets,1);assert.equal(f.calls.web,2);
});

test('durable reservation before launcher blocks retry after interruption',async t=>{
  const {f,calls}=await ready(t);
  await assert.rejects(run(f,'recover-runtime',{afterDurable:async point=>{
    if(point==='recovery-attempt')throw Error('INTERRUPTED_BEFORE_LAUNCH');
  }}),/INTERRUPTED_BEFORE_LAUNCH/);
  assert.equal(calls.recover,0);
  await assert.rejects(run(f),/ATTEMPT_UNRESOLVED_NO_RETRY/);assert.equal(calls.recover,0);
});

test('native gate consumes one launch claim bound to this executor PID and token',async t=>{
  const {f,calls}=await ready(t),lease=read(at(f.root,KRM_LEASE));
  await assert.rejects(run(f,'recover-runtime',{afterDurable:async point=>{
    if(point!=='recovery-attempt')return;
    const args={root:f.root,transactionId:f.opts.transactionId,owner:f.opts.owner,
      leaseId:lease.lease_id,nativeAction:'recover',testMode:true};
    const gate=executorGate(args);assert.equal(gate.eligible,true);
    assert.throws(()=>executorGate(args),/GATE_ATTEMPT_CHANGED/);
    const claim=read(at(tx(f),'operational-recovery/launch-claim.json'));
    const attempt=read(at(tx(f),'operational-recovery/attempt.json'));
    assert.deepEqual(claim.executor_claim,attempt.executor_claim);
    throw Error('GATE_CONSUMED_TEST_STOP');
  }}),/GATE_CONSUMED_TEST_STOP/);
  assert.equal(calls.recover,0);
  await assert.rejects(run(f),/ATTEMPT_UNRESOLVED_NO_RETRY/);
});

test('failed or partial launcher records evidence and never launches twice',async t=>{
  const {f,calls,setRecovery}=await ready(t);
  setRecovery(async()=>{calls.recover++;f.runtime.counts.login=1;throw Error('ISOLATED_LAUNCH_FAILURE');});
  await assert.rejects(run(f),/ISOLATED_LAUNCH_FAILURE/);
  const failure=read(at(tx(f),'operational-recovery/failure.json'));
  assert.equal(failure.retry_permitted,false);assert.equal(failure.partial_runtime.counts.login,1);
  assert.equal(failure.partial_generation.runtime_generation_id,
    read(at(tx(f),'operational-recovery/attempt.json')).runtime_generation_id);
  assert.equal(failure.partial_generation.result,'PARTIAL_UNVERIFIED');
  await assert.rejects(run(f),/ATTEMPT_UNRESOLVED_NO_RETRY/);assert.equal(calls.recover,1);
});

test('foreign fence, revision and unfinished stage block reservation',async t=>{
  const {f,calls}=await ready(t),lease=read(at(f.root,KRM_LEASE));
  atomic(at(f.root,KRM_LEASE),{...lease,fencing_generation:lease.fencing_generation+1});
  await assert.rejects(run(f),/FENCE_NOT_OWNED/);assert.equal(calls.recover,0);
  atomic(at(f.root,KRM_LEASE),lease);
  const file=at(tx(f),'journal.json'),j=read(file);atomic(file,{...j,revision:9});
  await assert.rejects(run(f),/APPLIED_REVISION_REQUIRED/);assert.equal(calls.recover,0);
  atomic(file,{...j,stages:{...j.stages,web:undefined}});
  await assert.rejects(run(f),/APPLIED_REVISION_REQUIRED/);assert.equal(calls.recover,0);
});

test('port, launcher and Native process collision reject before attempt',async t=>{
  const {f,calls}=await ready(t);
  for(const mutate of [s=>s.native_port_owners.map=[17],s=>s.launcher_pids=[77],
    s=>s.lifecycle_lock_present=true,s=>s.counts.char=1]) {
    const before=structuredClone(f.runtime);mutate(f.runtime);
    await assert.rejects(run(f),/RECOVERY_(NATIVE_NOT_VACANT|LAUNCHER_BUSY)/);
    assert.equal(fs.existsSync(at(tx(f),'operational-recovery/attempt.json')),false);
    Object.assign(f.runtime,before);
  }
  assert.equal(calls.recover,0);
});

test('generation tampering and changed process identity reject resume and duplicate invoke',async t=>{
  const {f,calls}=await ready(t);await run(f);
  f.runtime.processes.map.started_at='2026-09-28T09:00:01.000Z';
  await assert.rejects(run(f),/RUNTIME_GENERATION_CHANGED/);assert.equal(calls.recover,1);
  await assert.rejects(run(f,'resume'),/RUNTIME_GENERATION_CHANGED/);
  f.runtime.processes.map.started_at='2026-09-28T09:00:00.000Z';
  fs.appendFileSync(at(tx(f),'operational-recovery/generation.json'),' ');
  await assert.rejects(run(f,'resume'),/EVIDENCE_HASH_CHANGED/);assert.equal(calls.recover,1);
});

test('pure runtime gates require exact zero or exact one counts and port owners',async t=>{
  const {f}=await ready(t),vacant=structuredClone(f.runtime);
  assert.equal(assertRecoveryVacant(vacant),vacant);
  vacant.native_port_owners.login=[1];assert.throws(()=>assertRecoveryVacant(vacant),/NATIVE_NOT_VACANT/);
  const fake={...f.runtime,pass:true,counts:{login:1,char:1,map:1},pids:{login:1,char:2,map:3},
    processes:Object.fromEntries(names.map((n,i)=>[n,{pid:i+1,
      executable_path:path.join(f.root,'.local/ro-stack/rathena',n+'-server.exe'),started_at:'2026-09-28T09:00:00Z'}])),
    native_port_owners:{login:[1],char:[2],map:[3]},procdump_process_identity:{PROCESS_IDENTITY_MATCH:'YES'}};
  assert.equal(assertRecoveryLive(fake,f.root,f.successorBundle),fake);
  const gen={runtime:fake,services:Object.fromEntries(names.map(n=>[n,{pid:fake.pids[n],
    start_time:fake.processes[n].started_at,exe_path:fake.processes[n].executable_path,
    exe_hash:f.successorBundle.native.find(r=>r.path.endsWith('/'+n+'-server.exe')).sha256,
    config_identity:f.successorBundle.config_identity_sha256}]))};
  assert.equal(assertGenerationCurrent(fake,gen,f.root,f.successorBundle),fake);
  fake.native_port_owners.map=[2];assert.throws(()=>assertGenerationCurrent(fake,gen,f.root,f.successorBundle),/PROCESS_OR_PORT_INVALID/);
});
