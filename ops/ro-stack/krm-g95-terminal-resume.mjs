// G95_TERMINAL_PREFIX_RESUME_V1: a successor authorization that resumes the
// existing immutable terminal plan. The frozen intent keeps its historical
// producer identity; the successor is admitted as resumer only.
import {check,equal,sameHash} from './krm-executor-contract.mjs';
import {bytesHash} from './krm-release-data.mjs';
import {G95_ADOPTION_TUPLE} from './krm-g95-tooling-adoption.mjs';
export const G95_TERMINAL_RESUME_SCHEMA='krm-g95-terminal-prefix-resume-v1';
export const TERMINAL_RESUME_LOCK_RECEIPT='terminal-resume-lock-recovery.json';
export const TERMINAL_RESUME_CLAIM='terminal-resume.claim.json';
const keys=(v,names)=>v&&typeof v==='object'&&equal(Object.keys(v).sort(),[...names].sort());
const sha=(v,n=64)=>typeof v==='string'&&new RegExp('^[a-f0-9]{'+n+'}$','i').test(v);
export function validateG95TerminalResume(auth,facts,action,adoption){
  const x=auth.g95_terminal_prefix_resume;
  check(keys(x,['schema_version','status','tuple','terminal_intent_sha256','acceptance_sha256','historical','successor',
    'stale_lock','allowed_action','allowed_recovery_count','allowed_resume_count'])&&
    keys(x.historical,['tooling_sha','authority_sha','fingerprint'])&&keys(x.successor,['tooling_sha','fingerprint'])&&
    keys(x.stale_lock,['sha256','pid','token']),'G95_TERMINAL_RESUME_SCHEMA');
  check(x.schema_version===G95_TERMINAL_RESUME_SCHEMA&&x.status==='ACTIVE'&&equal(x.tuple,G95_ADOPTION_TUPLE)&&
    x.allowed_action==='terminal-prefix-resume'&&x.allowed_recovery_count===1&&x.allowed_resume_count===1&&
    sha(x.terminal_intent_sha256)&&sha(x.acceptance_sha256)&&sha(x.historical.tooling_sha,40)&&sha(x.historical.authority_sha,40)&&
    sha(x.historical.fingerprint)&&sha(x.successor.tooling_sha,40)&&sha(x.successor.fingerprint)&&sha(x.stale_lock.sha256)&&
    Number.isInteger(x.stale_lock.pid)&&x.stale_lock.pid>0&&typeof x.stale_lock.token==='string'&&x.stale_lock.token.length>0,
    'G95_TERMINAL_RESUME_NOT_AUTHORIZED');
  check(adoption&&equal(adoption.verifier,x.successor)&&x.successor.tooling_sha!==x.historical.tooling_sha&&
    auth.tooling_sha===x.successor.tooling_sha&&auth.executor_fingerprint===x.successor.fingerprint&&
    facts.head===x.successor.tooling_sha&&facts.remote_tooling_sha===x.successor.tooling_sha&&
    facts.fingerprint===x.successor.fingerprint&&facts.clean===true,'G95_TERMINAL_RESUME_SUCCESSOR_IDENTITY');
  check(action==='finalize','G95_TERMINAL_RESUME_ACTION_ONLY');
  return x;
}
// Verifies the frozen plan itself; it is never recomputed with live tooling.
export function verifyFrozenTerminalIntent(t,intentSha256,x){
  const r=t?.receipt,a=r?.tooling_adoption,T=x.tuple,rf=r?bytesHash(JSON.stringify(r,null,2)+'\n'):null;
  check(sameHash(intentSha256,x.terminal_intent_sha256),'G95_TERMINAL_RESUME_INTENT_HASH');
  check(sameHash(t.acceptance?.sha256,x.acceptance_sha256),'G95_TERMINAL_RESUME_ACCEPTANCE');
  check(a&&a.authority_sha===x.historical.authority_sha&&
    equal(a.executing_tooling,{tooling_sha:x.historical.tooling_sha,fingerprint:x.historical.fingerprint}),
    'G95_TERMINAL_RESUME_HISTORICAL_PRODUCER');
  check(r.transaction_id===T.transaction_id&&r.deploy_id===T.transaction_id&&r.owner_task_id===T.owner_task_id&&
    r.lease_id===T.lease_id&&r.fencing_generation===T.fence&&r.result==='PROMOTED','G95_TERMINAL_RESUME_TUPLE');
  check(t.journal?.status==='FINALIZED'&&t.journal.revision===3&&sameHash(t.journal.final_receipt?.sha256,rf)&&
    t.state?.current_deploy_id===T.transaction_id&&t.state.production_drift==='CLOSED'&&sameHash(t.state.last_deploy_receipt_sha256,rf)&&
    sameHash(t.closed?.final_receipt_sha256,rf)&&sameHash(t.released?.final_receipt_sha256,rf)&&t.released.lease_id===T.lease_id&&
    t.expected_lease?.lease_id===T.lease_id&&t.expected_lease.fencing_generation===T.fence&&
    t.expected_journal?.status==='APPLIED'&&t.expected_journal.revision===2,'G95_TERMINAL_RESUME_PLAN_SEMANTICS');
  return rf;
}
