import fs from 'node:fs';
import path from 'node:path';
import {spawnSync} from 'node:child_process';
import {fileURLToPath} from 'node:url';
import {krmDigest} from './krm-release-identity.mjs';
import {windowsPowerShellEnv,boundedPath} from './legacy-production-baseline.mjs';
import {WEB_RECOVERY_DIR} from './krm-web-recovery.mjs';
import {G108_HUB_CORRECTION,G108_JOB_WEB,assertG108HubCorrectionIdentity,g108HubEffectiveConfig} from './krm-executor-contract.mjs';

const check=(ok,code)=>{if(!ok)throw Error('KRM_START_OWNERSHIP_'+code);};
const sameHash=(a,b)=>/^[a-f0-9]{64}$/i.test(a||'') && a.toLowerCase()===String(b).toLowerCase();
const samePath=(a,b)=>!!a && !!b && path.resolve(a).toLowerCase()===path.resolve(b).toLowerCase();

// Historical receipts stay historical. New sealed bundles opt into the stricter
// ownership contract, including on resume; a missing proof never means PASS.
export function verifyStartOwnership(ctx,ref,role,runtime,{load}={}) {
  if(ctx.bundle.launch_ownership!=='krm-start-ownership-v1')return null;
  const recovery=role==='dashboard' && !!ctx.webRecoveryTooling;
  const callerOwnership=role==='dashboard' && (recovery || ctx.bundle.dashboard_ownership==='krm-dashboard-caller-ownership-v2');
  const hub=role==='native'&&ctx.g108HubCorrection;
  const job=role==='dashboard'&&ctx.g108JobWebCorrection===true;
  if(job)check(ctx.transactionId===G108_HUB_CORRECTION.transaction_id&&ctx.lease.lease_id===G108_HUB_CORRECTION.lease_id&&
    ctx.lease.fencing_generation===G108_HUB_CORRECTION.fence&&sameHash(ctx.bundleHash,G108_HUB_CORRECTION.bundle_sha256)&&
    ctx.bundle.release.web_sha===G108_JOB_WEB.web_parent,'G108_JOB_IDENTITY');
  if(hub){
    const p=assertG108HubCorrectionIdentity(ctx);
    check(!ctx.abortOperation&&JSON.stringify(hub.intent.rows)===JSON.stringify(p.rows)&&
      sameHash(hub.effective_config_identity,krmDigest(JSON.stringify(g108HubEffectiveConfig(ctx.bundle,p.rows)))),'G108_HUB_CONFIG');
  }
  const expected='.local/ro-stack/krm-transactions/'+ctx.transactionId+'/'+
    (role==='native'?(hub?G108_HUB_CORRECTION.directory+'/native-start-ownership.json':ctx.abortOperation?'abort/authority/native-start-ownership.json':'authority/native-start-ownership.json'):(job?G108_JOB_WEB.directory+'/payload/web/dashboard-start-ownership.json':recovery?WEB_RECOVERY_DIR+'/payload/web/dashboard-start-ownership.json':'payload/web/dashboard-start-ownership.json'));
  check(ref?.path===expected,'REFERENCE_PATH');
  let p;
  if(load)p=load(ref); // Sealed adoption resolver verifies the exact reference bytes.
  else {
    const bytes=fs.readFileSync(boundedPath(ctx.root,ref.path));
    check(sameHash(krmDigest(bytes),ref.sha256),'HASH');p=JSON.parse(bytes.toString('utf8'));
  }
  check(p.schema_version===(callerOwnership?'krm-dashboard-caller-ownership-v2':'krm-start-ownership-v1') && p.role===role &&
    p.transaction_id===ctx.transactionId && p.lease_id===ctx.lease.lease_id &&
    p.fencing_generation===ctx.lease.fencing_generation && sameHash(p.bundle_sha256,ctx.bundleHash) &&
    sameHash(p.config_identity_sha256,ctx.bundle.config_identity_sha256),'IDENTITY');
  if(hub)check(sameHash(p.effective_config_identity,hub.effective_config_identity),'G108_EFFECTIVE_IDENTITY');
  const launch=p.launcher,helper=ctx.bundle.executor_tooling?.find(r=>r.path==='ops/ro-stack/job-breakaway-launch.ps1');
  check(launch?.mechanism==='LOCAL_CIM_WIN32_PROCESS_CREATE' && sameHash(launch.helper_sha256,helper?.sha256) &&
    launch.worker?.in_any_job===false && launch.child?.in_any_job===false &&
    Number.isSafeInteger(launch.worker.pid) && launch.worker.pid>0 &&
    Number.isSafeInteger(launch.child.pid) && launch.child.pid>0 &&
    launch.caller?.account && [launch.worker,launch.child].every(r=>r.account===launch.caller.account),'LAUNCHER');
  const names=role==='native'?['login','char','map']:['dashboard'];
  check(Object.keys(p.services||{}).sort().join(',')===names.slice().sort().join(','),'SERVICE_SET');
  for(const name of names) {
    const s=p.services[name],pid=role==='native'?runtime?.pids?.[name]:runtime?.DashboardPid;
    check((callerOwnership?typeof s?.in_any_job==='boolean':s?.in_any_job===false) && Number.isSafeInteger(s.pid) && s.pid===pid &&
      Number.isFinite(Date.parse(s.started_at)),'PROCESS');
    if(role==='native') {
      check(runtime.processes?.[name]?.in_any_job===false && s.started_at===runtime.processes[name].started_at &&
        samePath(s.executable_path,path.join(ctx.root,'.local/ro-stack/rathena/'+name+'-server.exe')),'NATIVE_PROCESS');
    } else {
      check(s.account===launch.caller.account && sameHash(s.executable_sha256,
        krmDigest(fs.readFileSync(s.executable_path))),'DASHBOARD_PROCESS');
    }
  }
  if(callerOwnership)verifyDashboardCallerProof(ctx,p,runtime);
  return ref;
}


export function verifyDashboardCallerProof(ctx,p,runtime) {
  const proof=p.caller_job_proof,job=proof?.caller_job,node=p.services?.dashboard;
  if(ctx.webRecoveryTooling)check(ctx.webRecoveryTooling.git_sha===p.admitted_tooling_sha,'ADMITTED_TOOLING');
  else check(ctx.bundle.dashboard_ownership==='krm-dashboard-caller-ownership-v2','ORDINARY_CALLER_CONTRACT');
  const helper=ctx.webRecoveryTooling
    ? ctx.webRecoveryTooling.files.find(r=>r.path==='ops/ro-stack/dashboard-caller-job.ps1')
    : ctx.bundle.dashboard_caller_helper;
  check(helper?.path==='ops/ro-stack/dashboard-caller-job.ps1','CALLER_HELPER_IDENTITY');
  const service=ctx.bundle.files.find(r=>r.path==='ops/ro-stack/dashboard-service.ps1');
  check(proof?.schema_version==='dashboard-caller-job-v1' &&
    sameHash(proof.helper_sha256,helper?.sha256) && sameHash(proof.service_sha256,service?.sha256),'CALLER_PROOF_SOURCE');
  check(/^[a-f0-9]{32}$/.test(proof.token||'') && job?.name==='Local\\CI824_DashboardCaller_'+proof.token &&
    job.limit_flags===8192 && job.kill_on_job_close===true && job.known_member===true &&
    job.closed===true && job.owner_terminated===true && job.owner?.pid>0 &&
    job.owner.in_any_job===true && Number.isFinite(Date.parse(job.owner.started_at)), 'EXACT_CALLER_JOB');
  check(proof.caller_job_member===false && proof.caller_job_member_before===false &&
    proof.caller_job_member_after===false && proof.caller_end_survival==='PASS','CALLER_EXCLUSION_AND_SURVIVAL');
  check(['NO_JOB','SELF_OWNED_JOB'].includes(proof.ownership_state) &&
    proof.ownership_state===(proof.after_activity?.in_any_job===true?'SELF_OWNED_JOB':
      proof.after_activity?.in_any_job===false?'NO_JOB':'UNKNOWN'),'OWNERSHIP_CLASS');
  check(proof.launcher?.caller?.pid===job.owner.pid &&
    proof.launcher.caller.started_at===job.owner.started_at &&
    JSON.stringify(proof.launcher)===JSON.stringify(p.launcher) &&
    job.owner.account===p.launcher.caller.account && proof.caller?.account===job.owner.account,'CALLER_CHAIN');
  for(const value of [proof.before,proof.after_activity,proof.node])check(value?.pid===node.pid &&
    value.started_at===node.started_at && value.account===node.account &&
    samePath(value.executable_path,node.executable_path) && sameHash(value.executable_sha256,node.executable_sha256) &&
    typeof value.in_any_job==='boolean' && value.parent_pid===p.launcher.child.pid && node.pid!==job.owner.pid && node.pid===runtime.DashboardPid,'SURVIVOR_IDENTITY');
  check(proof.health_uri==='http://127.0.0.1:8788/api/health' &&
    sameHash(proof.request_sha256,proof.request_sha256),'CALLER_HEALTH_PROOF');
  return true;
}

export function assertDashboardCurrentIdentity(proof,current,runtime) {
  const expected=proof.services.dashboard;
  check(current?.pid===expected.pid && runtime?.dashboard_pid===expected.pid &&
    current.started_at===expected.started_at && current.account===expected.account &&
    samePath(current.executable_path,expected.executable_path) &&
    sameHash(current.executable_sha256,expected.executable_sha256) &&
    current.parent_pid===expected.parent_pid && typeof current.in_any_job==='boolean','CURRENT_DASHBOARD_IDENTITY');
  return true;
}
export function verifyLiveDashboardOwnership(ctx,ref,runtime) {
  const proof=JSON.parse(fs.readFileSync(boundedPath(ctx.root,ref.path),'utf8'));
  check(sameHash(krmDigest(fs.readFileSync(boundedPath(ctx.root,ref.path))),ref.sha256),'HASH');
  const pid=proof.services?.dashboard?.pid;
  check(Number.isSafeInteger(pid)&&pid>0,'CURRENT_DASHBOARD_PID');
  const helper=fileURLToPath(new URL('./job-breakaway-launch.ps1',import.meta.url)).replaceAll("'","''");
  const code=`. '${helper}'; Get-LaunchProcessIdentity ${pid} | ConvertTo-Json -Depth 8 -Compress`;
  const r=spawnSync('powershell.exe',['-NoProfile','-EncodedCommand',Buffer.from(code,'utf16le').toString('base64')],
    {encoding:'utf8',windowsHide:true,env:windowsPowerShellEnv(),timeout:15000});
  check(r.status===0&&!r.error,'CURRENT_DASHBOARD_OBSERVATION');
  return assertDashboardCurrentIdentity(proof,JSON.parse(r.stdout.trim()),runtime);
}
