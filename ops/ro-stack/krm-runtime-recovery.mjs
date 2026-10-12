import fs from 'node:fs';
import path from 'node:path';
import { spawnSync } from 'node:child_process';
import { createHash } from 'node:crypto';
import { git } from './web-complete-manifest.mjs';

export const RECOVERY_TRANSACTION = 'CI824_KRM_SERVICE_SUCCESSOR_20260928_03';
export const RECOVERY_BUNDLE = '2B03125875C707BEED69B7D42658D226EA34A245FEC356CCBF023BA6D46DB1CE';
export const SEALED_TOOLING_HEAD = '03a454471644558ae9cb1cc6d46ec793ca158e5d';
export const RECOVERY_REF = 'refs/tags/ci824-g8l32-operational-recovery-v1';
const originalRoot='C:/Users/Administrator/.codex/worktrees/krm-service-release/terminal-arpg';
const canonicalRemote='https://github.com/amadiz1988-boop/terminal-arpg.git';
const allowed = new Set([
  'ops/ro-stack/krm-release-executor.mjs',
  'ops/ro-stack/krm-release-bundle.mjs',
  'ops/ro-stack/krm-authority-adapter.mjs',
  'ops/ro-stack/krm-executor-contract.mjs',
  'ops/ro-stack/krm-runtime-recovery.mjs',
  'ops/ro-stack/native-runtime-adapter.ps1',
  'ops/ro-stack/tests/krm-executor-fixture.mjs',
  'ops/ro-stack/tests/test-krm-runtime-recovery.mjs',
  'docs/project-control/krm-operational-runtime-recovery-v1.md',
]);
const check=(condition,code)=>{if(!condition)throw Error(code);};
const sha=bytes=>createHash('sha256').update(bytes).digest('hex').toUpperCase();
const same=(a,b)=>/^[A-F0-9]{64}$/i.test(a||'')&&a.toUpperCase()===String(b).toUpperCase();

export function assertRuntime(r) {
  check(r?.pass===true && ['login','char','map'].every(x=>r.counts?.[x]===1 && r.pids?.[x]>0) &&
    r.dashboard_pid>0 && r.database_pid>0 && r.openkore_runtime_count===0 &&
    r.procdump_process_identity?.PROCESS_IDENTITY_MATCH==='YES','KRM_SINGLE_RUNTIME_REQUIRED');
  return r;
}
// Project verified receipt bytes into the existing adoption interface, retaining the original durable reference.
export function projectNativeGeneration(bundle,runtime,identity,{completed=false}={}) {
  assertRuntime(runtime);
  const services=Object.fromEntries(['login','char','map'].map(n=>{
    const process=runtime.processes?.[n],row=bundle.native.find(r=>r.path.endsWith('/'+n+'-server.exe'));
    check(process?.pid===runtime.pids[n] && Number.isFinite(Date.parse(process.started_at)) &&
      typeof process.executable_path==='string' && row && runtime.native_port_owners?.[n]?.length===1 &&
      runtime.native_port_owners[n][0]===process.pid,completed?'KRM_COMPLETED_NATIVE_GENERATION_INVALID':'KRM_TERMINAL_NATIVE_RUNTIME_INVALID');
    return [n,{pid:process.pid,start_time:process.started_at,exe_path:process.executable_path,exe_hash:row.sha256,config_identity:bundle.config_identity_sha256}];
  }));
  const generation=runtime.procdump_receipt?.runtimeGenerationId;
  if(completed)check(typeof generation==='string' && generation.length>0 && new Set(Object.values(services).map(x=>x.pid)).size===3,
    'KRM_COMPLETED_NATIVE_GENERATION_INVALID');
  return {schema_version:'krm-runtime-generation-v1',...identity,...(completed?{runtime_generation_id:generation}:{}),runtime,services};
}
export function completedNativeStageGeneration(bundle,{predecessor:p,journal:j,lease,state,pending,old,stage:r,owner,stageCount}) {
  const equal=(a,b)=>JSON.stringify(a)===JSON.stringify(b),stage=j.stages?.native;
  check(j.status==='APPLIED' && Number.isSafeInteger(j.revision) && j.revision>0 && j.transaction_id===p.transaction_id &&
    j.owner_task_id===owner && same(j.bundle_sha256,p.bundle_sha256) && equal(j.lease,lease) && lease.status==='ACTIVE' &&
    lease.transaction_id===p.transaction_id && lease.owner_task_id===owner && same(lease.bundle_sha256,p.bundle_sha256) &&
    pending.transaction_id===p.transaction_id && pending.lease_id===lease.lease_id && pending.owner_task_id===owner &&
    pending.fencing_generation===lease.fencing_generation && same(pending.bundle_sha256,p.bundle_sha256) && equal(pending.release,old.release) &&
    state.production_drift==='OPEN' && state.deployment_lease==='ACTIVE' && state.pending_krm_transaction===p.transaction_id &&
    state.fencing_generation===lease.fencing_generation && Object.keys(j.stages).length===stageCount,
    'KRM_COMPLETED_NATIVE_CONTROL_INVALID');
  check(stage.path==='.local/ro-stack/krm-transactions/'+p.transaction_id+'/stages/native.json' &&
    r.stage==='native' && r.result==='COMPLETE' && r.transaction_id===p.transaction_id && r.owner_task_id===owner &&
    r.lease_id===lease.lease_id && r.fencing_generation===lease.fencing_generation && same(r.bundle_sha256,p.bundle_sha256) &&
    same(r.config_identity_sha256,old.config_identity_sha256) && !r.actual?.reused_from && r.actual?.result==='COMPLETE' &&
    r.actual.transaction_id===p.transaction_id && r.actual.lease_id===lease.lease_id &&
    equal(r.actual.artifacts,old.native.map(({path,sha256,preimage_sha256})=>({path,sha256,preimage_sha256}))) &&
    bundle.release.native_sha===old.release.native_sha && bundle.config_mode==='ADOPT' &&
    same(bundle.config_identity_sha256,old.config_identity_sha256) && bundle.native.length===old.native.length &&
    bundle.native.every(x=>old.native.some(y=>x.path===y.path && same(x.sha256,y.sha256) && same(x.preimage_sha256,y.sha256))),
    'KRM_COMPLETED_NATIVE_STAGE_INVALID');
  return projectNativeGeneration(bundle,r.actual.runtime_after,{transaction_id:p.transaction_id,bundle_sha256:p.bundle_sha256,
    lease_id:lease.lease_id,fencing_generation:lease.fencing_generation,original_native_stage:stage},{completed:true});
}

// The release bundle stays byte-for-byte sealed. This single transaction can
// admit a separately published, immutable tooling tag whose delta is bounded.
export function verifyRecoveryToolingAmendment({bundle,bundleHash,toolingRoot,executorFiles}) {
  check(bundleHash?.toUpperCase()===RECOVERY_BUNDLE && bundle.tooling?.git_sha===SEALED_TOOLING_HEAD,
    'KRM_RECOVERY_AMENDMENT_NOT_AUTHORIZED');
  check(git(toolingRoot,'status','--porcelain=v1','--untracked-files=all')==='','KRM_RECOVERY_TOOLING_DIRTY');
  const head=git(toolingRoot,'rev-parse','HEAD');
  check(head!==SEALED_TOOLING_HEAD && git(toolingRoot,'rev-parse',RECOVERY_REF)===head,
    'KRM_RECOVERY_CHECKPOINT_NOT_PINNED');
  check(git(toolingRoot,'remote','get-url','origin')===canonicalRemote,
    'KRM_RECOVERY_REMOTE_CHANGED');
  const remote=spawnSync('git',['ls-remote','--refs','origin',RECOVERY_REF],
    {cwd:toolingRoot,encoding:'utf8',windowsHide:true,timeout:30000});
  check(remote.status===0 && remote.stdout.trim()===`${head}\t${RECOVERY_REF}`,
    'KRM_RECOVERY_REF_NOT_PUBLISHED');
  check(git(toolingRoot,'merge-base',SEALED_TOOLING_HEAD,head)===SEALED_TOOLING_HEAD,
    'KRM_RECOVERY_BASE_CHANGED');
  const changed=git(toolingRoot,'diff','--name-only',SEALED_TOOLING_HEAD,head).split(/\r?\n/).filter(Boolean);
  check(changed.length>0 && changed.every(p=>allowed.has(p)) && changed.includes('ops/ro-stack/krm-runtime-recovery.mjs'),
    'KRM_RECOVERY_SCOPE_CHANGED');
  check(git(originalRoot,'rev-parse','HEAD')===SEALED_TOOLING_HEAD &&
    git(originalRoot,'status','--porcelain=v1','--untracked-files=all')==='' &&
    git(originalRoot,'remote','get-url','origin')===canonicalRemote,
    'KRM_RECOVERY_SEALED_CHECKOUT_CHANGED');
  check(bundle.executor_tooling?.length===executorFiles.length && bundle.executor_tooling.every((r,i)=>{
    if(r.path!==executorFiles[i])return false;
    if(!same(sha(fs.readFileSync(path.join(originalRoot,r.path))),r.sha256))return false;
    return changed.includes(r.path)||
      git(toolingRoot,'rev-parse',`${head}:${r.path}`)===git(toolingRoot,'rev-parse',`${SEALED_TOOLING_HEAD}:${r.path}`);
  }),'KRM_RECOVERY_ORIGINAL_TOOLING_CHANGED');
  return {git_sha:head,ref:RECOVERY_REF,changed};
}

export function assertRecoveryVacant(s) {
  check(s?.openkore_runtime_count===0 && s.dashboard_pid>0 && s.database_pid>0,
    'KRM_RECOVERY_DEPENDENCY_INVALID');
  for(const n of ['login','char','map'])check(s.counts?.[n]===0 && !s.pids?.[n] &&
    !s.processes?.[n] && Array.isArray(s.native_port_owners?.[n]) && s.native_port_owners[n].length===0,
    'KRM_RECOVERY_NATIVE_NOT_VACANT');
  check(Array.isArray(s.launcher_pids) && s.launcher_pids.length===0 && s.lifecycle_lock_present===false,
    'KRM_RECOVERY_LAUNCHER_BUSY');
  return s;
}

export function assertRecoveryLive(s,root,bundle) {
  check(s?.pass===true && s.openkore_runtime_count===0 && s.dashboard_pid>0 && s.database_pid>0,
    'KRM_RECOVERY_HEALTH_INVALID');
  const ids=[];
  for(const n of ['login','char','map']) {
    const p=s.processes?.[n],pid=s.pids?.[n],expected=path.join(root,'.local/ro-stack/rathena',n+'-server.exe');
    check(s.counts?.[n]===1 && Number.isSafeInteger(pid) && pid>0 && p?.pid===pid &&
      path.resolve(p.executable_path||'').toLowerCase()===path.resolve(expected).toLowerCase() &&
      Number.isFinite(Date.parse(p.started_at)) &&
      Array.isArray(s.native_port_owners?.[n]) && s.native_port_owners[n].length===1 && s.native_port_owners[n][0]===pid,
      'KRM_RECOVERY_PROCESS_OR_PORT_INVALID');
    ids.push(pid);
  }
  check(new Set(ids).size===3 && s.procdump_process_identity?.PROCESS_IDENTITY_MATCH==='YES',
    'KRM_RECOVERY_IDENTITY_INVALID');
  check(bundle.native.every(r=>same(sha(fs.readFileSync(path.join(root,r.path))),r.sha256)),
    'KRM_RECOVERY_NATIVE_BYTES_CHANGED');
  return s;
}

export function assertGenerationCurrent(s,g,root,bundle) {
  assertRecoveryLive(s,root,bundle);
  check(g?.runtime?.database_pid===s.database_pid && g.runtime.dashboard_pid===s.dashboard_pid &&
    g.runtime.openkore_runtime_count===0,'KRM_RUNTIME_GENERATION_DEPENDENCY_CHANGED');
  for(const n of ['login','char','map']) {
    const p=g.services?.[n],current=s.processes[n];
    const row=bundle.native.find(r=>r.path.endsWith('/'+n+'-server.exe'));
    check(p?.pid===current.pid && p.start_time===current.started_at &&
      path.resolve(p.exe_path||'').toLowerCase()===path.resolve(current.executable_path).toLowerCase() &&
      same(p.exe_hash,row?.sha256) && same(p.config_identity,bundle.config_identity_sha256),
      'KRM_RUNTIME_GENERATION_CHANGED');
  }
  return s;
}
