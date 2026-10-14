// G95-only, single-use recovery of a dead executor claim left before any
// terminal write. Authority comes only from the canonical authority blob; the
// stale lock bytes are archived unchanged and the only next action is finalize.
import fs from 'node:fs';
import {withExecutorAllocation,assertExecutorAllocationGates} from './krm-durable-record.mjs';
import path from 'node:path';
import {spawnSync} from 'node:child_process';
import {check,equal,sameHash,hash,read,at,now,writeNew,transactionPath,verifyReference,STATE} from './krm-executor-contract.mjs';
import {KRM_LEASE,KRM_PENDING} from './krm-successor-contract.mjs';
import {bytesHash} from './krm-release-data.mjs';
import {G95_ADOPTION_TUPLE} from './krm-g95-tooling-adoption.mjs';
import {AUTHORITY_PATH,TOOL_ROOT} from './krm-v2-authority.mjs';
import {completeDeadLockRecovery,verifyRecoveryContract} from './krm-accelerator-evidence.mjs';
export const G95_STALE_LOCK_SCHEMA='krm-g95-stale-executor-lock-recovery-v1';
export const STALE_LOCK_RECEIPT='stale-executor-lock-recovery.json';
const PREFIX=['terminal.intent.json','final-receipt.json','closed.json','lease-released.json','acceptance.json'];
const keys=(v,names)=>v&&typeof v==='object'&&equal(Object.keys(v).sort(),[...names].sort());
export function validateG95StaleLockRecovery(auth){
  const x=auth?.g95_stale_lock_recovery;
  check(x!==undefined,'G95_STALE_LOCK_RECOVERY_NOT_AUTHORIZED');
  check(keys(x,['schema_version','status','tuple','stale_lock','allowed_recovery_count','allowed_next_action'])&&
    keys(x.stale_lock,['sha256','pid','token']),'G95_STALE_LOCK_RECOVERY_SCHEMA');
  check(x.schema_version===G95_STALE_LOCK_SCHEMA&&x.status==='ACTIVE'&&auth.status==='ACTIVE'&&
    equal(x.tuple,G95_ADOPTION_TUPLE)&&x.allowed_recovery_count===1&&x.allowed_next_action==='finalize'&&
    /^[a-f0-9]{64}$/i.test(x.stale_lock.sha256)&&Number.isInteger(x.stale_lock.pid)&&x.stale_lock.pid>0&&
    /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/.test(x.stale_lock.token),'G95_STALE_LOCK_RECOVERY_NOT_AUTHORIZED');
  return x;
}
// Only ESRCH proves death. EPERM or any other error is UNKNOWN and stops.
export function processAlive(pid){
  try{process.kill(pid,0);return true;}
  catch(e){if(e.code==='ESRCH')return false;throw Error('G95_STALE_LOCK_PID_UNKNOWN:'+(e.code||'ERROR'));}
}
export function liveStaleLockContract(authoritySha){
  const r=spawnSync('git',['show',authoritySha+':'+AUTHORITY_PATH],{cwd:TOOL_ROOT,encoding:'utf8',windowsHide:true,timeout:30000,maxBuffer:8*1024*1024});
  check(r.status===0&&!r.error,'GIT_AUTHORITY_UNAVAILABLE');
  return validateG95StaleLockRecovery(JSON.parse(r.stdout));
}
export function recoverG95StaleExecutorLock({root,transactionId,owner,contract,adoption,execute=false,otherLocks,isAlive=processAlive,tooling={},
  receiptName=STALE_LOCK_RECEIPT,exactPrefix={}}){
  const t=contract.tuple;
  check(adoption&&equal(adoption.tuple,t)&&transactionId===t.transaction_id&&owner===t.owner_task_id,'G95_STALE_LOCK_TUPLE');
  const tx=transactionPath(root,transactionId),rel=f=>path.relative(root,f).replaceAll('\\','/');
  assertExecutorAllocationGates(tx);
  const lockFile=at(tx,'executor.lock.json'),receiptFile=at(tx,receiptName);
  const archive=at(tx,'recovered-executor-lock-'+contract.stale_lock.sha256.toUpperCase()+'.json');
  check(!fs.existsSync(receiptFile),'G95_STALE_LOCK_RECOVERY_CONSUMED');
  check(!fs.existsSync(archive),'G95_STALE_LOCK_RECOVERY_PARTIAL');
  check(PREFIX.filter(f=>!(f in exactPrefix)).every(f=>!fs.existsSync(at(tx,f))),'G95_STALE_LOCK_TERMINAL_PREFIX_PRESENT');
  check(Object.entries(exactPrefix).every(([f,s])=>PREFIX.includes(f)&&fs.existsSync(at(tx,f))&&sameHash(hash(at(tx,f)),s)),
    'G95_STALE_LOCK_PREFIX_MISMATCH');
  check(fs.existsSync(lockFile),'G95_STALE_LOCK_ABSENT');
  const bytes=fs.readFileSync(lockFile);
  check(sameHash(bytesHash(bytes),contract.stale_lock.sha256),'G95_STALE_LOCK_HASH');
  const old=JSON.parse(bytes.toString('utf8'));
  check(keys(old,['pid','token','transaction_id','started_at'])&&old.transaction_id===t.transaction_id&&
    old.pid===contract.stale_lock.pid&&old.token===contract.stale_lock.token,'G95_STALE_LOCK_IDENTITY');
  check(Array.isArray(otherLocks)&&otherLocks.length>0&&otherLocks.every(p=>!fs.existsSync(at(root,'.local/ro-stack/'+p))),
    'G95_STALE_LOCK_COMPETING_DEPLOYMENT');
  const anchors={admission_sha256:hash(at(tx,'admission.json')),manifest_sha256:hash(at(tx,'manifest.json')),
    journal_sha256:hash(at(tx,'journal.json')),lease_sha256:hash(at(root,KRM_LEASE)),
    pending_sha256:hash(at(root,KRM_PENDING)),production_state_sha256:hash(at(root,STATE))};
  check(equal(anchors,adoption.anchors),'G95_STALE_LOCK_ANCHORS_CHANGED');
  verifyReference(root,adoption.bridge);verifyReference(root,adoption.deploy_receipt);
  const j=read(at(tx,'journal.json')),l=read(at(root,KRM_LEASE)),p=read(at(root,KRM_PENDING)),s=read(at(root,STATE));
  check(j.status==='APPLIED'&&j.revision===2&&l.status==='ACTIVE'&&l.lease_id===t.lease_id&&l.owner_task_id===t.owner_task_id&&
    l.fencing_generation===t.fence&&p.lease_id===t.lease_id&&p.transaction_id===t.transaction_id&&p.fencing_generation===t.fence&&
    s.fencing_generation===t.fence&&s.production_drift==='OPEN'&&s.drift_reason==='KRM_WEB_ONLY_PENDING','G95_STALE_LOCK_TRANSACTION_STATE');
  check(isAlive(old.pid)===false,'G95_STALE_LOCK_OWNER_ALIVE');
  // The existing authority adapter supplies the tuple and fresh durable anchors.
  // The shared verifier grants no additional authority or recovery attempt.
  const shared={tuple:t,anchors,lock:contract.stale_lock,prefix:Object.entries(exactPrefix)};
  verifyRecoveryContract({contract:{schema_version:'krm-governed-recovery-v1',allowed_recovery_count:1,...shared,
    next_action:Object.keys(exactPrefix).length?'RESUME_IMMUTABLE_TERMINAL_PLAN':'RESUME_EXISTING_PHASE'},
    observed:{...shared,liveness:'DEAD',competing_executor:false,consumed:false,mutation_started:true},
  });
  const proof={method:'process.kill(pid,0)',result:'ESRCH',pid:old.pid,checked_at:now()};
  const summary={transaction_id:t.transaction_id,old_lock_sha256:contract.stale_lock.sha256.toUpperCase(),old_pid:old.pid,old_token:old.token};
  if(!execute)return {eligible:true,result:'STALE_LOCK_RECOVERY_ELIGIBLE',...summary,pid_dead_proof:proof,production_touched:false};
  return withExecutorAllocation(tx,()=>{
  completeDeadLockRecovery({lockFile,archiveFile:archive,receiptFile,sha256:contract.stale_lock.sha256,pid:old.pid,isAlive,
    verifyBoundary:()=>{
      check(equal(anchors,{admission_sha256:hash(at(tx,'admission.json')),manifest_sha256:hash(at(tx,'manifest.json')),
        journal_sha256:hash(at(tx,'journal.json')),lease_sha256:hash(at(root,KRM_LEASE)),pending_sha256:hash(at(root,KRM_PENDING)),
        production_state_sha256:hash(at(root,STATE))}),'G95_STALE_LOCK_ANCHORS_CHANGED');
      check(otherLocks.every(p=>!fs.existsSync(at(root,'.local/ro-stack/'+p))),'G95_STALE_LOCK_COMPETING_DEPLOYMENT');
      check(PREFIX.filter(f=>!(f in exactPrefix)).every(f=>!fs.existsSync(at(tx,f)))&&
        Object.entries(exactPrefix).every(([f,s])=>sameHash(hash(at(tx,f)),s)),'G95_STALE_LOCK_PREFIX_MISMATCH');
      verifyReference(root,adoption.bridge);verifyReference(root,adoption.deploy_receipt);
    },receipt:()=>({schema_version:G95_STALE_LOCK_SCHEMA,transaction_id:t.transaction_id,owner_task_id:t.owner_task_id,
    lease_id:t.lease_id,fence:t.fence,old_lock_path:rel(lockFile),old_lock_sha256:summary.old_lock_sha256,old_pid:old.pid,
    old_token:old.token,pid_dead_proof:proof,archive:{path:rel(archive),sha256:hash(archive)},
    journal_sha256:anchors.journal_sha256,lease_sha256:anchors.lease_sha256,pending_sha256:anchors.pending_sha256,
    state_sha256:anchors.production_state_sha256,bridge_sha256:adoption.bridge.sha256,deploy_receipt_sha256:adoption.deploy_receipt.sha256,
    authority_sha:tooling.authority_sha??null,tooling_sha:tooling.executor_sha??null,allowed_next_action:contract.allowed_next_action,
    recovered_at:now(),result:'STALE_LOCK_RECOVERED'})});
  return {result:'STALE_LOCK_RECOVERED',...summary,receipt:{path:rel(receiptFile),sha256:hash(receiptFile)},
    archive:{path:rel(archive),sha256:hash(archive)},executor_lock_present:fs.existsSync(lockFile),production_touched:true};
  });
}
