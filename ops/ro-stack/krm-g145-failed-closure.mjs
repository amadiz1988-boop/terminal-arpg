// Exact G145 closure admission. Payload rollback remains with its sealed 4eadd producer.
import {createHash} from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import {isDeepStrictEqual as equal} from 'node:util';
export const G145_VERIFIER_REF='refs/heads/codex/pc9-g145-failed-closure-tooling-20261011';
export const G145_CLOSURE_ACTIONS=Object.freeze(['postapply-precheck','close-failed']);
export const G145_CLOSURE=Object.freeze({
  schema_version:'g145-failed-closure-v1',transaction:'G145_APP_ICON_F35_20261010',owner:'HUNT_SETTINGS_V3_COMBAT_SUPPLY_REFACTOR_V1',
  leaseId:'3170c47d-9db7-42cc-b655-3d41bdf2dfe0',fence:36,tooling:'4eaddc277b540bb8b062a0735a763a80be7a5d70',
  authority:'82db6e49b39ef9f3e5afad3d4c27213da956e56e',authorityHash:'aad5bb74c1b96c3b4248c9954042190ffc007d72b2b61160e87b98a0da185df0',
  fingerprint:'42D52DC3F01E420F17C34343A4A4F5A8CA47317BAC332CADB8A9CD4ECAC4F06A',ui:'85fc947c3b0fd3ceb48c33e5047b6226e0f3b6bd',
  digest:'8971A0B778E9CB9DD3A1169106DFFD129FB9C1EB24FE806B646E5948024571D2',
  admission:'1538AB23D787D3F3747029D6A0F0D8304292A7C954A961E0D7B864455D35562A',
  manifest:'36B7D379018BAE86E3518C2D02FC3530DDED4E78C185B28419E6EA2FADC029D9',
  appliedJournal:'ad01a1b91f21ff14877d454e8395621c8b7f206e134c27c2461bbaae77b6fe5b',
  state:'e0acfd2fb0b50d9960d07fb2fe0e5b994c72d5f342ee4bc42d84f89d219dedff',
  applyReceipt:'ee3ecec7903a1dc3022d5a7f47da19a69b8757719f15002b56ef4e1b76ca4789',
  product:'G121_WORLD_TREE_FIVE_TRACKS_F33_20261010',productFence:35,
  productReceipt:'82DA780DC2E0E8324591A2FF63D1ED2137A2F38EA522C8B5D59CE826A65B2284',
  rollbackPath:'.local/ro-stack/dashboard/deploy-receipts/manifest-edba8bf1c4564fd6bd84b28c10a5b41a/rollback-receipt.json',
  failureHashes:Object.freeze(['cd5ad22a40cf3a8a7acc80f0a0a8a4d5065612fb254330c2195924b2f25f7969'])
});
export const G145_FAILURE=Object.freeze({path:'C:/Users/Administrator/.codex/visualizations/2026/10/07/01a1166b-d3f9-7210-af5d-893ef57d6ba1/next-release-readonly-20261010/g145-rollback-corrected-run/live-acceptance.json',sha256:G145_CLOSURE.failureHashes[0]});
const check=(ok,code)=>{if(!ok)throw Error(code);};
const hash=bytes=>createHash('sha256').update(bytes).digest('hex');
const sameHash=(a,b)=>typeof a==='string'&&typeof b==='string'&&a.toLowerCase()===b.toLowerCase();
const hex=(s,n)=>typeof s==='string'&&new RegExp('^[a-f0-9]{'+n+'}$','i').test(s);
export const isG145Pins=p=>p?.schema_version===G145_CLOSURE.schema_version&&p.transaction===G145_CLOSURE.transaction;
export function g145ClosureContinuation({sha,fingerprint,diff_sha256}){
  const p=G145_CLOSURE;
  return {schema_version:'g145-failed-closure-continuation-v1',status:'ACTIVE',allowed_actions:[...G145_CLOSURE_ACTIONS],
    producer:{sha:p.tooling,fingerprint:p.fingerprint,authority_sha:p.authority,authority_sha256:p.authorityHash},
    tuple:{transaction_id:p.transaction,owner_task_id:p.owner,lease_id:p.leaseId,fencing_generation:p.fence},
    anchors:Object.fromEntries(['admission','manifest','appliedJournal','state','applyReceipt'].map(k=>[k,p[k]])),
    verifier:{sha,fingerprint,ref:G145_VERIFIER_REF},diff_sha256,failure_evidence:[{...G145_FAILURE}]};
}
export function validateG145ClosureAuthority(d,authority,facts,action){
  if(authority.release_admissions?.[G145_CLOSURE.transaction]?.recovery_continuation?.schema_version===G145_INCIDENT_SCHEMA)return validateG145IncidentAuthority(d,authority,facts,action);
  const p=G145_CLOSURE,x=authority.release_admissions?.[p.transaction]?.recovery_continuation;
  check(x?.schema_version==='g145-failed-closure-continuation-v1'&&x.status==='ACTIVE'&&G145_CLOSURE_ACTIONS.includes(action),'G145_CLOSURE_ACTION');
  check(d.release_id===p.transaction&&d.owner_task_id===p.owner&&sameHash(d.digest,p.digest)&&d.sources.web.sha===p.ui&&
    d.cutover.executor_exact_sha===p.tooling&&sameHash(d.executor.sha256,p.fingerprint),'G145_CLOSURE_PRODUCER');
  check(hex(x.verifier?.sha,40)&&x.verifier.sha!==p.tooling&&hex(x.verifier.fingerprint,64)&&hex(x.diff_sha256,64)&&
    equal(x,g145ClosureContinuation(x.verifier?{...x.verifier,diff_sha256:x.diff_sha256}:{})),'G145_CLOSURE_CONTRACT');
  check(typeof facts.g145_original_authority_bytes==='string'&&sameHash(hash(facts.g145_original_authority_bytes),p.authorityHash),'G145_ORIGINAL_AUTHORITY_HASH');
  const original=JSON.parse(facts.g145_original_authority_bytes),retained=structuredClone(authority);
  delete retained.release_admissions[p.transaction].recovery_continuation;
  check(equal(retained,original)&&authority.tooling_sha===p.tooling&&sameHash(authority.executor_fingerprint,p.fingerprint)&&
    facts.remote_tooling_sha===p.tooling,'G145_CANONICAL_BASELINE_CHANGED');
  check(facts.repository===original.repository&&facts.clean===true&&facts.head===x.verifier.sha&&facts.g145_verifier_remote_sha===x.verifier.sha&&
    sameHash(facts.fingerprint,x.verifier.fingerprint)&&sameHash(facts.g145_diff_sha256,x.diff_sha256),'G145_CLOSURE_VERIFIER');
  return x;
}
// A separate verifier ref retains the already published closure verifier and producer.
export const G145_INCIDENT_SCHEMA='g145-incident-recovery-continuation-v1';
export const G145_INCIDENT_REF='refs/heads/codex/pc9-g145-incident-recovery-tooling-20261011';
export const G145_INCIDENT_ACTIONS=Object.freeze(['recover-dashboard','reconcile-dashboard','resume-rollback',...G145_CLOSURE_ACTIONS]);
export const G145_SERVICE=Object.freeze({
  profile:'G145_INCIDENT_V1',directory:'recovery/g145-dashboard-service-1',previous:null,
  failure:'.local/ro-stack/dashboard/deploy-receipts/manifest-edba8bf1c4564fd6bd84b28c10a5b41a/failure-f2614e00afec43b5b9e20752ea911035.json',
  failureSha256:'cc7934f5b901362d9a5bedce204817936128da8e7d722bdd932b590613d2a6bc',
  attemptSha256:'f478392e66211eefca5fc2808cfa784495fe01ea7220a1f81c8729ec015c3036',
  dispatchSha256:'5adb422876d136aeb27c98d96eafc8162b69b1847dc4dadb8c459be36d964042',
  minDrainMs:600000,maxAttempts:1,watchdog:'DISABLED_BY_PC_DECISION',
  caller_helper_sha256:'B0BB77FD76DEBBCD30464B94401A94AD8B14652667D4D6E25F3C93A706BB401E',
  launch_helper_sha256:'CE26EFABBD4BD60278BEABB197BECBBB3574D824FF324CECE150075A68A586D1'
});
export const G145_ROLLBACK=Object.freeze({directory:'recovery/g145-interrupted-rollback-1'});
export const G145_INCIDENT=Object.freeze({
  failure_bytes:4873,attempt_bytes:181,dispatch_bytes:298,original_executor_pid:1760,original_wrapper_pid:19316,
  original_executor_token:'311e2b6e-1951-450d-8ea1-03a95108764d',original_started_at:'2026-10-11T05:37:05.943Z',
  opaque_pid:12856,opaque_parent_pid:27556,opaque_observed_at:'2026-10-11T05:45:45.1704794Z',
  watchdog_task:'GhostIslandRO-WebInfraWatchdog',opaque_rule:'SUCCESSFUL_FRESH_SAME_PID_QUERY_ABSENT_ONLY',
  historical_drain_reuse:false,original_claims:'PRESERVE_RAW_BYTES'
});
export const isG145Incident=c=>c.transactionId===G145_CLOSURE.transaction||(c.testMode===true&&c.servicePins?.profile===G145_SERVICE.profile);
export const g145ClosurePhase=c=>isG145Incident(c)&&G145_CLOSURE_ACTIONS.includes(c.action);
export const g145VerifierRef=x=>x?.schema_version===G145_INCIDENT_SCHEMA?G145_INCIDENT_REF:G145_VERIFIER_REF;
export function g145IncidentContinuation(identity){
  const base=g145ClosureContinuation(identity);
  return {...base,schema_version:G145_INCIDENT_SCHEMA,allowed_actions:[...G145_INCIDENT_ACTIONS],
    verifier:{...base.verifier,ref:G145_INCIDENT_REF},incident:{...G145_INCIDENT},
    service_continuation:{...G145_SERVICE},interrupted_rollback:{...G145_ROLLBACK}};
}
export function validateG145IncidentAuthority(d,authority,facts,action){
  const p=G145_CLOSURE,x=authority.release_admissions?.[p.transaction]?.recovery_continuation;
  check(x?.schema_version===G145_INCIDENT_SCHEMA&&x.status==='ACTIVE'&&G145_INCIDENT_ACTIONS.includes(action),'G145_INCIDENT_ACTION');
  check(hex(x.verifier?.sha,40)&&x.verifier.sha!==p.tooling&&hex(x.verifier.fingerprint,64)&&hex(x.diff_sha256,64)&&
    equal(x,g145IncidentContinuation({...x.verifier,diff_sha256:x.diff_sha256})),'G145_INCIDENT_CONTRACT');
  // Reuse the original authority/producer verification without replacing its contract.
  const closureAuthority=structuredClone(authority);
  closureAuthority.release_admissions[p.transaction].recovery_continuation=g145ClosureContinuation({...x.verifier,diff_sha256:x.diff_sha256});
  validateG145ClosureAuthority(d,closureAuthority,facts,'close-failed');
  return x;
}
export function verifyG145IncidentActors(probe=pid=>process.kill(pid,0)){
  for(const pid of [G145_INCIDENT.original_executor_pid,G145_INCIDENT.original_wrapper_pid]){
    let absent=false;try{probe(pid);}catch(e){if(e.code==='ESRCH')absent=true;else throw e;}
    check(absent,'G145_ORIGINAL_ACTOR_ALIVE');
  }
}
export function verifyG145ServiceIncident(c,failure,attempt){
  if(c.testMode===true)return; // Synthetic bytes are admitted by the temp-only fixture contract.
  check(attempt.executor_pid===G145_INCIDENT.original_executor_pid&&attempt.executor_token===G145_INCIDENT.original_executor_token&&
    attempt.started_at===G145_INCIDENT.original_started_at&&failure.producer_identity_failure?.pid===G145_INCIDENT.opaque_pid&&
    failure.producer_identity_failure.parent_pid===G145_INCIDENT.opaque_parent_pid&&
    failure.producer_identity_failure.observed_at===G145_INCIDENT.opaque_observed_at,'G145_INCIDENT_IDENTITY');
  verifyG145IncidentActors();
}
// Closure advances only the existing nine-CAS prefix. Its original snapshot and
// exact target remain the two permitted states; no guessed or wildcard state.
export function g145RecoveryState(c,pin,stateHash){
  if(sameHash(stateHash,pin.state))return true;
  if(!g145ClosurePhase(c))return false;
  const file=path.join(c.txRoot,'failed-closure','intent.json');if(!fs.existsSync(file))return false;
  const intent=JSON.parse(fs.readFileSync(file,'utf8'));
  const serial=v=>JSON.stringify(v,null,2)+'\n';
  return intent.transaction_id===c.transactionId&&intent.owner_task_id===c.owner&&intent.lease_id===pin.leaseId&&
    intent.fencing_generation===pin.fence&&sameHash(intent.originals?.state?.sha256,pin.state)&&
    sameHash(hash(serial(intent.originals.state.value)),pin.state)&&sameHash(hash(serial(intent.targets?.state)),stateHash);
}
export function verifyG145FailedAcceptance(p,f){
  check(isG145Pins(p)&&f?.schema_version==='g106-failed-acceptance-v1'&&f.result==='BLOCKED'&&f.transaction_id===p.transaction&&
    f.web_sha===p.ui&&sameHash(f.manifest_sha256,p.manifest)&&f.evidence?.length===1,'G145_FAILED_ACCEPTANCE_CHANGED');
  const r=f.evidence[0],raw=Buffer.from(r.raw_base64??'','base64');
  check(raw.toString('base64')===r.raw_base64&&sameHash(hash(raw),r.sha256)&&sameHash(r.sha256,p.failureHashes[0]),'G145_FAILED_EVIDENCE_HASH');
  const live=JSON.parse(raw.toString('utf8'));
  check(live.schema_version==='v2-live-acceptance-v1'&&live.pass===false&&live.transaction_id===p.transaction&&
    live.owner_task_id===p.owner&&live.web_sha===p.ui&&sameHash(live.manifest_sha256,p.manifest)&&
    live.desktop?.browser_observed===true&&live.desktop.pass===false,'G145_FAILED_LIVE_ACCEPTANCE_REQUIRED');
}
