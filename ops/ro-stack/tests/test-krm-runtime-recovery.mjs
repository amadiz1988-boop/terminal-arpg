import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { executeKrm,executorGate,preflightOperationalRecovery } from '../krm-release-executor.mjs';
import { rolloverFixture } from './krm-executor-fixture.mjs';
import { at,read,hash,atomic,STATE,verifyKrmFinalReceipt } from '../krm-executor-contract.mjs';
import { KRM_LEASE,KRM_PENDING } from '../krm-successor-contract.mjs';
import { assertRecoveryVacant,assertRecoveryLive,assertGenerationCurrent,assertJobIndependence } from '../krm-runtime-recovery.mjs';
import { assertRecoveryAuthority,assertRecoveryActors,assertNoCompetingSuccessor,RECOVERY_TRANSACTION,RECOVERY_BUNDLE,RECOVERY_LEASE,SEALED_TOOLING_HEAD } from '../krm-runtime-recovery.mjs';

const names=['login','char','map'];
const tx=f=>at(f.root,'.local/ro-stack/krm-transactions/'+f.opts.transactionId);
const run=(f,action='recover-runtime',other={})=>executeKrm({...f.opts,action,...other});

test('sealed historical transaction names are allowed; unsealed successor and unknown names reject',()=>{
  const old='CI824_KRM_SUCCESSOR_20260928_02';
  const bundle={predecessor:{history:[{original_path:'.local/ro-stack/krm-transactions/'+old+'/journal.json'}]}};
  assert.equal(assertNoCompetingSuccessor([old,RECOVERY_TRANSACTION],bundle),true);
  for(const unknown of ['CI824_KRM_SERVICE_SUCCESSOR_20260928_06','aaa-unknown'])
    assert.throws(()=>assertNoCompetingSuccessor([old,RECOVERY_TRANSACTION,unknown],bundle),/COMPETING_SUCCESSOR/);
  assert.throws(()=>assertNoCompetingSuccessor([old,RECOVERY_TRANSACTION],{}),/COMPETING_SUCCESSOR/);
});

test('Successor05 exact authority and competing actor checks fail closed',()=>{
  const common={transaction_id:RECOVERY_TRANSACTION,lease_id:RECOVERY_LEASE,bundle_sha256:RECOVERY_BUNDLE,fencing_generation:4};
  const good={journal:{...common,status:'APPLIED',revision:10},lease:{...common,status:'ACTIVE'},pending:{...common},
    state:{production_drift:'OPEN',pending_krm_transaction:RECOVERY_TRANSACTION,fencing_generation:4},
    bundleHash:RECOVERY_BUNDLE,bundle:{tooling:{git_sha:SEALED_TOOLING_HEAD}}};
  assert.equal(assertRecoveryAuthority(good),true);
  for(const mutate of [x=>x.journal.transaction_id='Successor03',x=>x.journal.status='READY',x=>x.journal.revision=9,
    x=>x.lease.lease_id='wrong',x=>x.lease.status='RELEASED',x=>x.lease.fencing_generation=3,
    x=>x.pending.fencing_generation=3,x=>x.state.fencing_generation=5,x=>x.state.production_drift='CLOSED',
    x=>x.bundleHash='a'.repeat(64),x=>x.bundle.tooling.git_sha='wrong']) {
    const x=structuredClone(good);mutate(x);assert.throws(()=>assertRecoveryAuthority(x),/IDENTITY_INVALID/);
  }
  assert.equal(assertRecoveryActors({recovery_actor_pids:[],canonical_map_task_state:'Ready'}),true);
  assert.equal(assertRecoveryActors({recovery_actor_pids:[12],canonical_map_task_state:'Ready'},12),true);
  for(const x of [{recovery_actor_pids:[13],canonical_map_task_state:'Ready'},
    {recovery_actor_pids:[],canonical_map_task_state:'Running'},{}])assert.throws(()=>assertRecoveryActors(x,12),/COMPETING_ACTOR/);
});

test('read-only recovery preflight verifies receipts without lock, attempt or writes',async t=>{
  const {f,calls}=await ready(t);
  const before=Object.fromEntries([STATE,KRM_LEASE,KRM_PENDING,
    path.relative(f.root,at(tx(f),'journal.json')).replaceAll('\\','/')].map(p=>[p,hash(at(f.root,p))]));
  const result=await preflightOperationalRecovery(f.opts);
  assert.equal(result.result,'RECOVERY_ELIGIBLE_READ_ONLY');
  assert.equal(result.production_mutated,false);assert.equal(calls.recover,0);
  assert.equal(fs.existsSync(at(tx(f),'executor.lock.json')),false);
  assert.equal(fs.existsSync(at(tx(f),'operational-recovery')),false);
  for(const [p,h] of Object.entries(before))assert.equal(hash(at(f.root,p)),h);
  const map=f.successorBundle.native.find(r=>r.path.endsWith('/map-server.exe'));
  fs.appendFileSync(at(f.root,map.path),'drift');
  await assert.rejects(preflightOperationalRecovery(f.opts),/DRIFT|CHANGED/);
  assert.equal(calls.recover,0);
});

test('job-independence receipt rejects membership, missing proof and changed identities',()=>{
  const digest='a'.repeat(64),config='b'.repeat(64);
  const processes=Object.fromEntries(names.map((n,i)=>[n,{pid:i+10,started_at:'2026-09-29T00:00:00Z',executable_path:n+'.exe',in_any_job:false}]));
  const proof={launcher:{mechanism:'LOCAL_CIM_WIN32_PROCESS_CREATE',caller:{pid:1,in_any_job:true},
    worker:{pid:2,in_any_job:false},child:{pid:3,in_any_job:false},helper_sha256:digest},
    launcher_script:{sha256:digest},config_identity:config,services:structuredClone(processes)};
  const bundle={config:[{path:'ops/ro-stack/ro-stack.ps1',sha256:digest}],config_identity_sha256:config};
  assert.equal(assertJobIndependence(proof,{processes},bundle),proof);
  assert.throws(()=>assertJobIndependence(null,{processes},bundle),/UNPROVEN/);
  for(const mutate of [p=>p.launcher.worker.in_any_job=true,p=>p.launcher.child.in_any_job=null,
    p=>p.services.map.in_any_job=true,p=>p.services.char.pid=99,p=>p.services.login.started_at='different',
    p=>p.launcher_script.sha256='c'.repeat(64),p=>p.config_identity='c'.repeat(64)]) {
    const changed=structuredClone(proof);mutate(changed);
    assert.throws(()=>assertJobIndependence(changed,{processes},bundle),/UNPROVEN|CHANGED/);
  }
});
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
