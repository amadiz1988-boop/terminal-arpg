import fs from 'node:fs';
import path from 'node:path';
import {krmDigest} from './krm-release-identity.mjs';
import {boundedPath} from './legacy-production-baseline.mjs';

const check=(ok,code)=>{if(!ok)throw Error('KRM_START_OWNERSHIP_'+code);};
const sameHash=(a,b)=>/^[a-f0-9]{64}$/i.test(a||'') && a.toLowerCase()===String(b).toLowerCase();
const samePath=(a,b)=>!!a && !!b && path.resolve(a).toLowerCase()===path.resolve(b).toLowerCase();

// Historical receipts stay historical. New sealed bundles opt into the stricter
// ownership contract, including on resume; a missing proof never means PASS.
export function verifyStartOwnership(ctx,ref,role,runtime) {
  if(ctx.bundle.launch_ownership!=='krm-start-ownership-v1')return null;
  const expected='.local/ro-stack/krm-transactions/'+ctx.transactionId+'/'+
    (role==='native'?'authority/native-start-ownership.json':'payload/web/dashboard-start-ownership.json');
  check(ref?.path===expected,'REFERENCE_PATH');
  const bytes=fs.readFileSync(boundedPath(ctx.root,ref.path));
  check(sameHash(krmDigest(bytes),ref.sha256),'HASH');
  const p=JSON.parse(bytes.toString('utf8'));
  check(p.schema_version==='krm-start-ownership-v1' && p.role===role &&
    p.transaction_id===ctx.transactionId && p.lease_id===ctx.lease.lease_id &&
    p.fencing_generation===ctx.lease.fencing_generation && sameHash(p.bundle_sha256,ctx.bundleHash) &&
    sameHash(p.config_identity_sha256,ctx.bundle.config_identity_sha256),'IDENTITY');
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
    check(s?.in_any_job===false && Number.isSafeInteger(s.pid) && s.pid===pid &&
      Number.isFinite(Date.parse(s.started_at)),'PROCESS');
    if(role==='native') {
      check(runtime.processes?.[name]?.in_any_job===false && s.started_at===runtime.processes[name].started_at &&
        samePath(s.executable_path,path.join(ctx.root,'.local/ro-stack/rathena/'+name+'-server.exe')),'NATIVE_PROCESS');
    } else {
      check(s.account===launch.caller.account && sameHash(s.executable_sha256,
        krmDigest(fs.readFileSync(s.executable_path))),'DASHBOARD_PROCESS');
    }
  }
  return ref;
}
