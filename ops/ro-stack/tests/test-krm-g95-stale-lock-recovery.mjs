import fs from 'node:fs';
import path from 'node:path';
import os from 'node:os';
import test from 'node:test';
import assert from 'node:assert/strict';
import {randomUUID} from 'node:crypto';
import {STATE,at,hash,transactionPath} from '../krm-executor-contract.mjs';
import {KRM_LEASE,KRM_PENDING} from '../krm-successor-contract.mjs';
import {G95_ADOPTION_TUPLE} from '../krm-g95-tooling-adoption.mjs';
import {recoverG95StaleExecutorLock,validateG95StaleLockRecovery,STALE_LOCK_RECEIPT,G95_STALE_LOCK_SCHEMA} from '../krm-g95-stale-lock-recovery.mjs';
import {lockExecutor} from '../krm-release-executor.mjs';
const T=G95_ADOPTION_TUPLE,LOCKS=['native-deploy.lock','dashboard-deploy.lock'];
const put=(f,v)=>{fs.mkdirSync(path.dirname(f),{recursive:true});fs.writeFileSync(f,typeof v==='string'?v:JSON.stringify(v,null,2)+'\n');};
function fixture(t){
  const root=fs.realpathSync.native(fs.mkdtempSync(path.join(os.tmpdir(),'g95-stale-lock-')));
  t.after(()=>fs.rmSync(root,{recursive:true,force:true}));
  const tx=transactionPath(root,T.transaction_id),token=randomUUID(),pid=16120;
  put(at(tx,'admission.json'),{a:1});put(at(tx,'manifest.json'),{m:1});
  put(at(tx,'post-reboot-reconciliation.json'),{bridge:1});put(at(root,'.local/ro-stack/dashboard/receipt.json'),{deploy:1});
  put(at(tx,'journal.json'),{status:'APPLIED',revision:2});
  put(at(root,KRM_LEASE),{lease_id:T.lease_id,owner_task_id:T.owner_task_id,transaction_id:T.transaction_id,status:'ACTIVE',fencing_generation:17});
  put(at(root,KRM_PENDING),{lease_id:T.lease_id,owner_task_id:T.owner_task_id,transaction_id:T.transaction_id,status:'ACTIVE',fencing_generation:17});
  put(at(root,STATE),{fencing_generation:17,production_drift:'OPEN',drift_reason:'KRM_WEB_ONLY_PENDING'});
  put(at(tx,'executor.lock.json'),{pid,token,transaction_id:T.transaction_id,started_at:'2026-10-02T06:49:11.729Z'});
  const anchors=()=>({admission_sha256:hash(at(tx,'admission.json')),manifest_sha256:hash(at(tx,'manifest.json')),
    journal_sha256:hash(at(tx,'journal.json')),lease_sha256:hash(at(root,KRM_LEASE)),pending_sha256:hash(at(root,KRM_PENDING)),
    production_state_sha256:hash(at(root,STATE))});
  const adoption={tuple:{...T},anchors:anchors(),
    bridge:{path:'.local/ro-stack/krm-transactions/'+T.transaction_id+'/post-reboot-reconciliation.json',sha256:hash(at(tx,'post-reboot-reconciliation.json'))},
    deploy_receipt:{path:'.local/ro-stack/dashboard/receipt.json',sha256:hash(at(root,'.local/ro-stack/dashboard/receipt.json'))}};
  const contract=validateG95StaleLockRecovery({status:'ACTIVE',g95_stale_lock_recovery:{schema_version:G95_STALE_LOCK_SCHEMA,status:'ACTIVE',
    tuple:{...T},stale_lock:{sha256:hash(at(tx,'executor.lock.json')),pid,token},allowed_recovery_count:1,allowed_next_action:'finalize'}});
  const run=(o={})=>recoverG95StaleExecutorLock({root,transactionId:T.transaction_id,owner:T.owner_task_id,contract,adoption,
    otherLocks:LOCKS,isAlive:()=>false,execute:true,...o});
  return {root,tx,contract,adoption,run};
}
const listing=dir=>fs.readdirSync(dir).sort();
test('A exact dead stale lock without terminal prefix recovers once',t=>{
  const f=fixture(t),lockSha=f.contract.stale_lock.sha256;
  const r=f.run();
  assert.equal(r.result,'STALE_LOCK_RECOVERED');assert.equal(r.executor_lock_present,false);
  assert.equal(fs.existsSync(at(f.tx,'executor.lock.json')),false);
  assert.equal(hash(at(f.tx,'recovered-executor-lock-'+lockSha.toUpperCase()+'.json')),lockSha.toUpperCase());
  const receipt=JSON.parse(fs.readFileSync(at(f.tx,STALE_LOCK_RECEIPT),'utf8'));
  assert.equal(receipt.result,'STALE_LOCK_RECOVERED');assert.equal(receipt.old_pid,16120);assert.equal(receipt.pid_dead_proof.result,'ESRCH');
  assert.equal(receipt.journal_sha256,f.adoption.anchors.journal_sha256);
});
test('A2 dry run is eligible and writes nothing',t=>{
  const f=fixture(t),before=listing(f.tx);
  assert.equal(f.run({execute:false}).result,'STALE_LOCK_RECOVERY_ELIGIBLE');assert.deepEqual(listing(f.tx),before);
});
const fails=(name,code,mutate,o={})=>test(name,t=>{
  const f=fixture(t);mutate?.(f);const before=listing(f.tx);
  assert.throws(()=>f.run(o(f)??{}),e=>e.message.startsWith(code));
  assert.deepEqual(listing(f.tx),before);
});
fails('B live PID fails','G95_STALE_LOCK_OWNER_ALIVE',null,()=>({isAlive:()=>true}));
fails('B2 unknown PID state fails','G95_STALE_LOCK_PID_UNKNOWN',null,()=>({isAlive:()=>{throw Error('G95_STALE_LOCK_PID_UNKNOWN:EPERM');}}));
fails('C wrong lock SHA fails','G95_STALE_LOCK_HASH',f=>put(at(f.tx,'executor.lock.json'),'{}'),()=>({}));
fails('D wrong token fails','G95_STALE_LOCK_IDENTITY',null,f=>({contract:{...f.contract,stale_lock:{...f.contract.stale_lock,token:randomUUID()}}}));
fails('E wrong transaction fails','G95_STALE_LOCK_TUPLE',null,()=>({transactionId:'G95_OTHER_TX'}));
fails('F terminal intent fails','G95_STALE_LOCK_TERMINAL_PREFIX_PRESENT',f=>put(at(f.tx,'terminal.intent.json'),{}),()=>({}));
fails('G final receipt fails','G95_STALE_LOCK_TERMINAL_PREFIX_PRESENT',f=>put(at(f.tx,'final-receipt.json'),{}),()=>({}));
fails('H anchor changed fails','G95_STALE_LOCK_ANCHORS_CHANGED',f=>put(at(f.tx,'manifest.json'),{m:2}),()=>({}));
fails('H2 bridge changed fails','KRM_EVIDENCE_HASH_CHANGED',f=>put(at(f.tx,'post-reboot-reconciliation.json'),{bridge:2}),()=>({}));
fails('I lease fence changed fails','G95_STALE_LOCK_ANCHORS_CHANGED',f=>put(at(f.root,KRM_LEASE),{lease_id:T.lease_id,status:'ACTIVE',fencing_generation:18}),()=>({}));
fails('I2 pending changed fails','G95_STALE_LOCK_ANCHORS_CHANGED',f=>put(at(f.root,KRM_PENDING),{transaction_id:'G95_OTHER_TX'}),()=>({}));
fails('J competing deployment lock fails','G95_STALE_LOCK_COMPETING_DEPLOYMENT',f=>put(at(f.root,'.local/ro-stack/dashboard-deploy.lock'),'x'),()=>({}));
test('K consumed recovery cannot run again',t=>{
  const f=fixture(t);f.run();const before=listing(f.tx);
  assert.throws(()=>f.run(),/G95_STALE_LOCK_RECOVERY_CONSUMED/);assert.deepEqual(listing(f.tx),before);
});
test('K2 contract allows exactly one recovery and finalize only',()=>{
  const base={schema_version:G95_STALE_LOCK_SCHEMA,status:'ACTIVE',tuple:{...T},stale_lock:{sha256:'A'.repeat(64),pid:1,token:randomUUID()},allowed_recovery_count:1,allowed_next_action:'finalize'};
  for(const bad of [{allowed_recovery_count:2},{allowed_next_action:'apply'},{tuple:{...T,fence:18}},{status:'DISABLED'}])
    assert.throws(()=>validateG95StaleLockRecovery({status:'ACTIVE',g95_stale_lock_recovery:{...base,...bad}}),/G95_STALE_LOCK_RECOVERY/);
  assert.throws(()=>validateG95StaleLockRecovery({status:'ACTIVE'}),/NOT_AUTHORIZED/);
});
test('L after recovery the fail-closed executor lock can be acquired',t=>{
  const f=fixture(t),ctx={txRoot:f.tx,transactionId:T.transaction_id};
  assert.throws(()=>lockExecutor(ctx,{reclaimStale:false}),/KRM_EXECUTOR_BUSY/);
  f.run();
  const release=lockExecutor(ctx,{reclaimStale:false});
  assert.equal(JSON.parse(fs.readFileSync(at(f.tx,'executor.lock.json'),'utf8')).pid,process.pid);
  release();assert.equal(fs.existsSync(at(f.tx,'executor.lock.json')),false);
});
