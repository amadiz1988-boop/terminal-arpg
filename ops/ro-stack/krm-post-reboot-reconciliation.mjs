// Evidence contract only. The canonical KRM executor owns locking and publication.
import path from 'node:path';
import {check,equal,sameHash,hash,at,assertFiles} from './krm-executor-contract.mjs';
import {dataHash} from './krm-release-data.mjs';
import {verifyDashboardCallerProof} from './krm-launch-ownership.mjs';

export const REBOOT_SCHEMA='krm-post-reboot-runtime-reconciliation-v1';
export const REBOOT_AUTH_SCHEMA='krm-post-reboot-continuation-authority-v1';
export const REBOOT_POLICY_SCHEMA='HOST_REBOOT_IDENTITY_RECONCILIATION_V1';
export const REBOOT_ACTIONS=['post-reboot-preflight','post-reboot-lifecycle','post-reboot-reconcile','health','acceptance','finalize'];
export const LIFECYCLE_SCHEMA='krm-post-reboot-lifecycle-v1';
export const LIFECYCLE_MAX_ATTEMPTS=3;
export const DASHBOARD_OWNERSHIP_SCHEMA='krm-post-reboot-dashboard-ownership-v1';
const names=['login','char','map'];
const time=x=>Date.parse(x);
const sha=x=>typeof x==='string'&&/^[a-f0-9]{64}$/i.test(x);
const samePath=(x,y)=>typeof x==='string'&&typeof y==='string'&&path.resolve(x).toLowerCase()===path.resolve(y).toLowerCase();

// G8L-69 contract: Dashboard authority is exact caller-job exclusion plus caller-end
// survival (dashboard-caller-job-v1), verified by the canonical verifyDashboardCallerProof.
// NO_JOB and SELF_OWNED_JOB are both valid only through that proof; this adds the binding
// of the proven node to the current process and never rewrites the observed job bit.
export function continuationDashboardOwnership(ctx,proof,current){
  check(proof&&current,'REBOOT_DASHBOARD_OWNERSHIP_PROOF_REQUIRED');
  verifyDashboardCallerProof(ctx,{caller_job_proof:proof,services:{dashboard:proof.node},launcher:proof.launcher},{DashboardPid:current.pid});
  const n=proof.node,digest=current.sha256??current.executable_sha256;
  check(current.pid===n.pid&&current.started_at===n.started_at&&current.account===n.account&&
    samePath(current.executable_path,n.executable_path)&&sameHash(digest,n.executable_sha256)&&
    sameHash(hash(current.executable_path),digest)&&current.parent_pid===n.parent_pid&&
    typeof current.in_any_job==='boolean'&&n.in_any_job===current.in_any_job&&
    proof.ownership_state===(current.in_any_job?'SELF_OWNED_JOB':'NO_JOB'),'REBOOT_DASHBOARD_OWNERSHIP_BINDING');
  return {schema_version:DASHBOARD_OWNERSHIP_SCHEMA,ownership_state:proof.ownership_state,
    caller_job_exclusion:'PASS',caller_end_survival:'PASS',caller_job:proof.caller_job.name,
    identity:{pid:current.pid,started_at:current.started_at,executable_path:current.executable_path,sha256:digest,
      parent_pid:current.parent_pid,account:current.account,in_any_job:current.in_any_job}};
}
export function validateRebootAuthorization(d,auth,facts,action){
  // Retained transaction-specific authority wins. A generic policy is adopted
  // once in source authority; no new per-boot authority or admission is created.
  if(!auth?.runtime_continuations?.[d.release_id]&&auth?.reboot_policy)
    return validateRebootPolicy(d,auth,facts,action);
  const q=auth?.runtime_continuations?.[d.release_id],old=auth?.release_admissions?.[d.release_id];
  check(REBOOT_ACTIONS.includes(action)&&q?.schema_version===REBOOT_AUTH_SCHEMA&&q.status==='ACTIVE'&&
    d.kind==='WEB_ONLY'&&old?.status==='ACTIVE'&&old.owner_task_id===d.owner_task_id&&
    old.manifest_digest===d.digest&&old.product_version===d.cutover?.product_version,'REBOOT_CONTINUATION_NOT_AUTHORIZED');
  check(q.transaction_id===d.release_id&&q.owner_task_id===d.owner_task_id&&q.release_manifest_digest===d.digest&&
    q.historical_executor_sha===d.cutover.executor_exact_sha&&q.historical_executor_fingerprint===d.executor.sha256&&
    old.executor_sha===q.historical_executor_sha&&old.executor_fingerprint===q.historical_executor_fingerprint&&
    q.successor_executor_sha===auth.tooling_sha&&q.successor_executor_sha!==q.historical_executor_sha&&
    facts.head===q.successor_executor_sha&&facts.remote_tooling_sha===q.successor_executor_sha&&facts.clean===true&&
    facts.fingerprint===q.successor_executor_fingerprint&&auth.executor_fingerprint===q.successor_executor_fingerprint&&
    sha(q.successor_executor_fingerprint),
    'REBOOT_EXECUTOR_COMPATIBILITY_REQUIRED');
  check(sha(q.admission_sha256)&&sha(q.manifest_sha256)&&Number.isSafeInteger(q.fence)&&q.fence>0&&
    typeof q.lease_id==='string'&&q.lease_id.length>0&&typeof q.host_id==='string'&&q.host_id.length>0&&
    Number.isFinite(time(q.boot_utc))&&Number.isSafeInteger(q.recovery_window_seconds)&&
    q.recovery_window_seconds>0&&q.recovery_window_seconds<=86400&&q.max_reconciliations===1&&
    equal(q.allowed_actions,REBOOT_ACTIONS)&&Number.isSafeInteger(q.complete_file_count)&&q.complete_file_count>0&&
    Number.isSafeInteger(q.mutation_file_count)&&q.mutation_file_count===d.changes.length&&
    Number.isSafeInteger(q.inherited_mp4_count)&&q.inherited_mp4_count>=0,'REBOOT_AUTHORITY_CONTRACT');
  return q;
}

function validateRebootPolicy(d,auth,facts,action){
  const p=auth.reboot_policy,old=auth.release_admissions?.[d.release_id];
  check(p.schema_version===REBOOT_POLICY_SCHEMA&&p.status==='ACTIVE'&&p.version===1&&
    equal(Object.keys(p).sort(),['accepted_historical_executors','allowed_actions','max_reconciliations_per_boot',
      'recovery_window_seconds','schema_version','status','version'].sort())&&
    p.max_reconciliations_per_boot===1&&Number.isSafeInteger(p.recovery_window_seconds)&&
    p.recovery_window_seconds>0&&p.recovery_window_seconds<=86400&&equal(p.allowed_actions,REBOOT_ACTIONS)&&
    REBOOT_ACTIONS.includes(action)&&d.kind==='WEB_ONLY','REBOOT_POLICY_CONTRACT');
  check(old?.status==='ACTIVE'&&old.owner_task_id===d.owner_task_id&&old.manifest_digest===d.digest&&
    old.product_version===d.cutover.product_version&&old.executor_sha===d.cutover.executor_exact_sha&&
    old.executor_fingerprint===d.executor.sha256,'REBOOT_POLICY_ADMISSION');
  check(/^[a-f0-9]{40}$/i.test(auth.tooling_sha||'')&&sha(auth.executor_fingerprint)&&
    facts.head===auth.tooling_sha&&facts.remote_tooling_sha===auth.tooling_sha&&facts.clean===true&&
    facts.fingerprint===auth.executor_fingerprint,'REBOOT_EXECUTOR_COMPATIBILITY_REQUIRED');
  check(Array.isArray(p.accepted_historical_executors)&&p.accepted_historical_executors.length<=32&&
    p.accepted_historical_executors.every(e=>equal(Object.keys(e).sort(),['fingerprint','sha'])&&
      /^[a-f0-9]{40}$/i.test(e.sha||'')&&sha(e.fingerprint))&&
    ((old.executor_sha===auth.tooling_sha&&old.executor_fingerprint===facts.fingerprint)||
      p.accepted_historical_executors.some(e=>e.sha===old.executor_sha&&e.fingerprint===old.executor_fingerprint)),
    'REBOOT_EXECUTOR_COMPATIBILITY_REQUIRED');
  return {...p,policy_sha256:dataHash(p),historical_executor_sha:old.executor_sha,
    historical_executor_fingerprint:old.executor_fingerprint,successor_executor_sha:auth.tooling_sha,
    successor_executor_fingerprint:facts.fingerprint,
    service_baselines:auth.runtime_service_baselines?.[d.release_id]??null};
}

// Resolve only from the sealed plan/admission, canonical journal and fresh boot
// observation. The caller cannot substitute owner, fence, manifest or baseline.
export function resolveRebootPolicy({policy,p,a,m,j,runtime,anchors}){
  check(policy.schema_version===REBOOT_POLICY_SCHEMA&&j.status==='APPLIED'&&j.revision===2&&
    j.transaction_id===a.transaction_id&&j.owner_task_id===a.owner_task_id&&equal(j.lease,p.lease)&&
    equal(j.manifest,a.manifest)&&equal(Object.keys(j.stages||{}),['web']), 'REBOOT_APPLIED_REV2_REQUIRED');
  const b=runtime.host_boot;
  check(b?.source==='Win32_OperatingSystem.LastBootUpTime'&&typeof b.host_id==='string'&&b.host_id.length>0&&
    Number.isFinite(time(b.boot_utc))&&time(b.boot_utc)>time(a.admitted_at)&&
    names.every(n=>time(b.boot_utc)>time(a.native_identity[n].started_at)),'REBOOT_HOST_PROOF_REQUIRED');
  return {schema_version:REBOOT_AUTH_SCHEMA,status:'ACTIVE',transaction_id:a.transaction_id,owner_task_id:a.owner_task_id,
    release_manifest_digest:m.release_data.digest,historical_executor_sha:policy.historical_executor_sha,
    historical_executor_fingerprint:policy.historical_executor_fingerprint,successor_executor_sha:policy.successor_executor_sha,
    successor_executor_fingerprint:policy.successor_executor_fingerprint,admission_sha256:p.admission.sha256,
    manifest_sha256:p.manifest.sha256,fence:p.lease.fencing_generation,lease_id:p.lease.lease_id,
    host_id:b.host_id,boot_utc:b.boot_utc,recovery_window_seconds:policy.recovery_window_seconds,
    max_reconciliations:1,allowed_actions:policy.allowed_actions,complete_file_count:m.files.length,
    mutation_file_count:m.release_data.changes.length,inherited_mp4_count:m.files.filter(r=>r.path.toLowerCase().endsWith('.mp4')).length,
    service_baselines:policy.service_baselines,policy_sha256:policy.policy_sha256,anchor_sha256:anchors};
}

// Only stable process fields enter the receipt; observation clocks never affect preflight output.
// MariaDB stays strictly outside any Job. Dashboard records its real job bit and must carry
// the continuation caller-job ownership proof bound to the same process.
function serviceIdentity(root,s,n,old,boot,window,q,dashboardOwnership){
  const p=s.services?.[n];
  check(s.counts?.[n]===1&&p?.pid===(n==='dashboard'?s.dashboard_pid:s.database_pid)&&p.pid>0&&
    Number.isFinite(time(p.started_at))&&time(p.started_at)>=boot&&time(p.started_at)<=boot+window&&
    typeof p.executable_path==='string'&&path.isAbsolute(p.executable_path)&&
    typeof p.account==='string'&&p.account.length>0&&Number.isSafeInteger(p.parent_pid)&&p.parent_pid>=0&&
    (n==='database'?p.in_any_job===false:typeof p.in_any_job==='boolean')&&sha(p.sha256)&&sameHash(hash(p.executable_path),p.sha256),
    'REBOOT_SERVICE_IDENTITY_'+n.toUpperCase());
  // Legacy omissions require explicit authority pins; caller overrides are forbidden.
  const before=old.runtime.services?.[n]||q.service_baselines?.[n];
  check(before&&path.resolve(before.executable_path).toLowerCase()===path.resolve(p.executable_path).toLowerCase()&&
    sameHash(before.sha256,p.sha256)&&before.account===p.account,'REBOOT_SERVICE_BASELINE_'+n.toUpperCase());
  const identity={pid:p.pid,started_at:p.started_at,executable_path:p.executable_path,sha256:p.sha256,
    parent_pid:p.parent_pid,account:p.account,in_any_job:p.in_any_job};
  if(n==='database')return identity;
  check(dashboardOwnership&&equal(dashboardOwnership.identity,identity),'REBOOT_DASHBOARD_OWNERSHIP_PROOF_REQUIRED');
  return {...identity,ownership_state:dashboardOwnership.ownership_state,ownership_proof:dashboardOwnership.proof,
    caller_job_exclusion:dashboardOwnership.caller_job_exclusion,caller_end_survival:dashboardOwnership.caller_end_survival};
}
export function rebootProductEvidence(root,a,m,q){
  check(m.files.length===q.complete_file_count&&m.release_data.changes.length===q.mutation_file_count&&
    m.files.filter(x=>x.path.toLowerCase().endsWith('.mp4')).length===q.inherited_mp4_count&&
    equal(m.release_data.inventory,m.files.map(({path,sha256,size,source_class})=>({path,sha256,size,source_class}))),
    'REBOOT_COMPLETE_INVENTORY_CHANGED');
  assertFiles(root,[...m.files,...(m.removed_files||[]).map(x=>({path:x.path,sha256:null})),...a.baseline.native,...a.baseline.config]);
  check(dataHash(a.baseline.config||[])===m.release_data.cutover.config_identity&&
    dataHash(a.baseline.sql)===m.release_data.cutover.sql_identity&&
    m.asset_manifest_sha256===m.release_data.private_assets.manifest_sha256&&
    m.asset_package_sha256===m.release_data.private_assets.package_sha256&&
    Object.entries(a.baseline.asset_identity).every(([k,v])=>m[k]===v),'REBOOT_PRODUCT_IDENTITY_CHANGED');
}
export function rebootEvidence({root,p,a,m,j,h,authorization:q,anchors,tooling,dashboardOwnership=null,createdAt=null}){
  if(q.policy_sha256)check(equal(q.anchor_sha256,anchors),'REBOOT_POLICY_ANCHOR_CHANGED');
  check(j.status==='APPLIED'&&j.revision===2&&j.transaction_id===a.transaction_id&&j.owner_task_id===a.owner_task_id&&
    equal(j.lease,p.lease),'REBOOT_APPLIED_REV2_REQUIRED');
  check(q.transaction_id===a.transaction_id&&q.owner_task_id===a.owner_task_id&&q.fence===p.lease.fencing_generation&&
    q.lease_id===p.lease.lease_id&&sameHash(q.admission_sha256,p.admission.sha256)&&
    sameHash(q.manifest_sha256,p.manifest.sha256)&&q.release_manifest_digest===m.release_data.digest,
    'REBOOT_TRANSACTION_ANCHOR_CHANGED');
  const s=h.runtime,b=s.host_boot,boot=time(b?.boot_utc),window=q.recovery_window_seconds*1000;
  check(b?.source==='Win32_OperatingSystem.LastBootUpTime'&&b.host_id===q.host_id&&b.boot_utc===q.boot_utc&&
    Number.isFinite(boot)&&boot>time(a.admitted_at)&&names.every(n=>boot>time(a.native_identity[n].started_at)),
    'REBOOT_HOST_PROOF_REQUIRED');
  check(s.pass===true&&s.openkore_runtime_count===0&&s.launcher_pids?.length===0&&s.lifecycle_lock_present===false&&
    names.every(n=>s.counts?.[n]===1&&s.processes[n].in_any_job===false&&
      time(h.native[n].started_at)>=boot&&time(h.native[n].started_at)<=boot+window&&
      path.resolve(h.native[n].executable_path).toLowerCase()===path.resolve(a.native_identity[n].executable_path).toLowerCase()&&
      sameHash(h.native[n].sha256,a.native_identity[n].sha256)&&
      equal(s.native_port_owners?.[n],[h.native[n].pid])),'REBOOT_NATIVE_RUNTIME_PROOF');
  check(!equal(h.native,a.native_identity),'REBOOT_NEW_IDENTITY_REQUIRED');
  const dump=s.procdump_process_identity;
  check(s.procdump_receipt?.procdumpAttachStatus==='ATTACHED'&&dump?.PROCESS_IDENTITY_MATCH==='YES'&&
    dump.target_pid===h.native.map.pid&&dump.procdump_target_pid===h.native.map.pid&&dump.procdump_pid>0&&
    s.procdump_account==='NT AUTHORITY\\SYSTEM'&&s.procdump_receipt.mapPid===h.native.map.pid&&
    s.procdump_receipt.procdumpAttachedPid===h.native.map.pid,
    'REBOOT_PROCDUMP_CURRENT_MAP_REQUIRED');
  rebootProductEvidence(root,a,m,q);
  const services=Object.fromEntries(['dashboard','database'].map(n=>[n,serviceIdentity(root,s,n,a,boot,window,q,dashboardOwnership)]));
  return {schema_version:REBOOT_SCHEMA,transaction_id:a.transaction_id,owner_task_id:a.owner_task_id,
    release_id:m.release_data.release_id,fence:p.lease.fencing_generation,lease_id:p.lease.lease_id,
    old_native_identity:a.native_identity,new_native_identity:h.native,host_reboot_proof:b,
    anchors,release_data_identity:{digest:m.release_data.digest,sha256:dataHash(m.release_data),
      executor_sha:m.release_data.cutover.executor_exact_sha,executor_fingerprint:m.release_data.executor.sha256},
    manifest_identity:{sha256:p.manifest.sha256,digest:m.manifest_digest,inventory_sha256:dataHash(m.release_data.inventory),
      complete_file_count:m.files.length,mutation_file_count:m.release_data.changes.length,inherited_mp4_count:q.inherited_mp4_count},
    config_identity:dataHash(a.baseline.config||[]),sql_identity:m.release_data.cutover.sql_identity,
    private_assets_identity:m.release_data.private_assets,openkore_runtime_count:0,runtime_health:'PASS',
    services,procdump_evidence:{receipt:s.procdump_receipt,identity:dump,account:s.procdump_account},
    job_object_evidence:Object.fromEntries(names.map(n=>[n,{pid:h.native[n].pid,in_any_job:false}])),
    tooling_source_sha:tooling.executor_sha,authority_source_sha:tooling.authority_sha,
    continuation_authorization_sha256:dataHash(q),created_at:createdAt,
    ...(q.policy_sha256?{classification:'HOST_REBOOT_IDENTITY_ONLY',policy_sha256:q.policy_sha256,
      service_baseline_basis:Object.fromEntries(['dashboard','database'].map(n=>[n,a.runtime.services?.[n]?
        'HISTORICAL_ADMISSION':'SUPPLEMENTAL_POST_REBOOT_ONLY_NO_PRE_REBOOT_EQUALITY_PROOF']))}:{} )};
}
export function assertRebootReceipt(receipt,fresh){
  check(typeof receipt.created_at==='string'&&Number.isFinite(time(receipt.created_at))&&
    time(receipt.created_at)>=time(receipt.host_reboot_proof?.boot_utc)&&
    equal({...receipt,created_at:null},{...fresh,created_at:null}),'REBOOT_RECEIPT_STALE_OR_CHANGED');
  return receipt;
}

// Lifecycle view before or after the bounded restart. Job ownership may still be
// wrong here; everything else that the bridge later pins must already be exact.
export function lifecycleView(root,a,q,s){
  const b=s.host_boot;
  check(b?.source==='Win32_OperatingSystem.LastBootUpTime'&&b.host_id===q.host_id&&b.boot_utc===q.boot_utc,'REBOOT_LIFECYCLE_HOST_BOOT_CHANGED');
  check(s.openkore_runtime_count===0&&s.counts?.database===1&&s.database_pid>0&&(s.counts?.dashboard??0)<=1,'REBOOT_LIFECYCLE_DEPENDENCY');
  const native=Object.fromEntries(names.map(n=>{
    check(s.counts?.[n]===0||s.counts?.[n]===1,'REBOOT_LIFECYCLE_DUPLICATE_'+n.toUpperCase());
    if(s.counts[n]===0){check((s.native_port_owners?.[n]||[]).length===0,'REBOOT_LIFECYCLE_PORT_'+n.toUpperCase());return [n,null];}
    const p=s.processes?.[n],old=a.native_identity[n];
    check(p&&equal(s.native_port_owners?.[n],[p.pid])&&
      path.resolve(p.executable_path||'').toLowerCase()===path.resolve(old.executable_path).toLowerCase()&&
      sameHash(hash(p.executable_path),old.sha256),'REBOOT_LIFECYCLE_NATIVE_IDENTITY_'+n.toUpperCase());
    return [n,{pid:p.pid,started_at:p.started_at,in_any_job:p.in_any_job}];
  }));
  const services=Object.fromEntries(['dashboard','database'].map(n=>{
    const v=s.services?.[n];
    if(n==='dashboard'&&(s.counts?.dashboard??0)===0)return [n,null];
    const pin=a.runtime?.services?.[n]||q.service_baselines?.[n];
    check(v&&pin&&path.resolve(v.executable_path).toLowerCase()===path.resolve(pin.executable_path).toLowerCase()&&
      sameHash(hash(v.executable_path),pin.sha256)&&v.account===pin.account,'REBOOT_LIFECYCLE_SERVICE_'+n.toUpperCase());
    return [n,{pid:v.pid,started_at:v.started_at,parent_pid:v.parent_pid,in_any_job:v.in_any_job}];
  }));
  check(services.database.in_any_job===false,'REBOOT_LIFECYCLE_DATABASE_JOB');
  return {native,services};
}
// Dashboard is kept only when an exact continuation caller-job proof already binds the
// current process; the job bit alone never decides KEEP.
export const lifecyclePlan=(v,dashboardProven)=>({
  native:names.every(n=>v.native[n]?.in_any_job===false)?'KEEP':'RESTART',
  dashboard:v.services.dashboard&&dashboardProven?'KEEP':'RESTART'});
export const procdumpAttached=s=>s.procdump_receipt?.procdumpAttachStatus==='ATTACHED'&&
  s.procdump_process_identity?.PROCESS_IDENTITY_MATCH==='YES'&&s.procdump_account==='NT AUTHORITY\\SYSTEM'&&
  s.pids?.map>0&&s.procdump_receipt.mapPid===s.pids.map&&s.procdump_receipt.procdumpAttachedPid===s.pids.map&&
  s.procdump_process_identity.procdump_target_pid===s.pids.map;
