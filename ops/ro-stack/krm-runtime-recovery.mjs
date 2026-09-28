import fs from 'node:fs';
import path from 'node:path';
import { spawnSync } from 'node:child_process';
import { createHash } from 'node:crypto';
import { git } from './web-complete-manifest.mjs';

// G8L-58: the currently applied predecessor. The bundle identity is copied
// from the Successor05 journal, lease and sealed bundle.json, whose hashes the
// executor re-verifies on every open; it is never derived from source.
export const RECOVERY_TRANSACTION = 'CI824_KRM_SERVICE_SUCCESSOR_20260928_05';
export const RECOVERY_BUNDLE = '1D9DDA90AE8412EF7436DE69C3A8014F7C2EE0223C46DE83D207E5389753BE98';
export const RECOVERY_LEASE = '90a7785d-c967-40e0-963e-249b3ec2a6b9';
export const RECOVERY_FENCE = 4;
export const RECOVERY_JOURNAL_REVISION = 10;
export const SEALED_TOOLING_HEAD = '371576b80367c33c972bc947d659318ae4118dbe';
export const RECOVERY_REF = 'refs/tags/ci824-g8l58-operational-recovery-v2';
const originalRoot='C:/Users/Administrator/.codex/worktrees/krm-successor05-sealed-tooling/terminal-arpg';
const canonicalRemote='https://github.com/amadiz1988-boop/terminal-arpg.git';
const allowed = new Set([
  'ops/ro-stack/krm-release-executor.mjs',
  'ops/ro-stack/krm-release-bundle.mjs',
  'ops/ro-stack/krm-authority-adapter.mjs',
  'ops/ro-stack/krm-executor-contract.mjs',
  'ops/ro-stack/krm-runtime-recovery.mjs',
  'ops/ro-stack/native-runtime-adapter.ps1',
  'ops/ro-stack/job-breakaway-launch.ps1',
  'ops/ro-stack/tests/krm-executor-fixture.mjs',
  'ops/ro-stack/tests/test-krm-runtime-recovery.mjs',
  'ops/ro-stack/tests/test-job-breakaway-launch.ps1',
  'ops/ro-stack/tests/test-native-runtime-adapter.ps1',
  'docs/project-control/krm-operational-runtime-recovery-v1.md',
  'docs/project-control/krm-operational-runtime-recovery-v2.md',
]);
const check=(condition,code)=>{if(!condition)throw Error(code);};
const sha=bytes=>createHash('sha256').update(bytes).digest('hex').toUpperCase();
const same=(a,b)=>/^[A-F0-9]{64}$/i.test(a||'')&&a.toUpperCase()===String(b).toUpperCase();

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
  return assertRecoveryVacantSnapshot(s);
}

// Read-only eligibility for the one permitted sequence. Every identity comes
// from the Production journal, lease, pending record and sealed bundle bytes.
export function inspectRecoveryTarget(root,snapshot,{executorPid=null}={}) {
  const tx=path.join(root,'.local/ro-stack/krm-transactions',RECOVERY_TRANSACTION);
  const readJson=file=>JSON.parse(fs.readFileSync(file,'utf8'));
  const journal=readJson(path.join(tx,'journal.json')),lease=readJson(path.join(root,'.local/ro-stack/production-deployment-lease/lease.json'));
  const pending=readJson(path.join(root,'.local/ro-stack/krm-successor.pending.json')),state=readJson(path.join(root,'.local/ro-stack/production-deployment-state.json'));
  const bundleFile=path.join(tx,'bundle/bundle.json'),bundleHash=sha(fs.readFileSync(bundleFile)),bundle=readJson(bundleFile);
  assertRecoveryAuthority({journal,lease,pending,state,bundleHash,bundle});
  for(const p of ['final-receipt.json','closed.json','lease-released.json','operational-recovery/attempt.json'])
    check(!fs.existsSync(path.join(tx,p)),'KRM_RECOVERY_TRANSACTION_STATE_INVALID:'+p);
  assertNoCompetingSuccessor(fs.readdirSync(path.join(root,'.local/ro-stack/krm-transactions')),bundle);
  assertRecoveryActors(snapshot,executorPid);
  const payload=[...bundle.native,...bundle.files,...(bundle.config||[])];
  const drift=payload.filter(r=>!fs.existsSync(path.join(root,r.path)) || !same(sha(fs.readFileSync(path.join(root,r.path))),r.sha256)).map(r=>r.path);
  check(drift.length===0,'KRM_RECOVERY_PAYLOAD_DRIFT:'+drift.slice(0,5).join(','));
  assertRecoveryVacantSnapshot(snapshot);
  return {transaction_id:RECOVERY_TRANSACTION,bundle_sha256:bundleHash,lease_id:lease.lease_id,fencing_generation:lease.fencing_generation,
    journal_revision:journal.revision,payload_files:payload.length,release:bundle.release};
}

export function assertRecoveryAuthority({journal,lease,pending,state,bundleHash,bundle}) {
  check(journal.transaction_id===RECOVERY_TRANSACTION && journal.status==='APPLIED' && journal.revision===RECOVERY_JOURNAL_REVISION &&
    journal.fencing_generation===RECOVERY_FENCE && journal.lease_id===RECOVERY_LEASE && same(journal.bundle_sha256,RECOVERY_BUNDLE),
    'KRM_RECOVERY_JOURNAL_IDENTITY_INVALID');
  check(lease.status==='ACTIVE' && lease.lease_id===RECOVERY_LEASE && lease.transaction_id===RECOVERY_TRANSACTION &&
    lease.fencing_generation===RECOVERY_FENCE && same(lease.bundle_sha256,RECOVERY_BUNDLE) &&
    pending.transaction_id===RECOVERY_TRANSACTION && pending.lease_id===RECOVERY_LEASE && same(pending.bundle_sha256,RECOVERY_BUNDLE) &&
    pending.fencing_generation===RECOVERY_FENCE && state.fencing_generation===RECOVERY_FENCE &&
    state.production_drift==='OPEN' && state.pending_krm_transaction===RECOVERY_TRANSACTION,'KRM_RECOVERY_LEASE_IDENTITY_INVALID');
  check(same(bundleHash,RECOVERY_BUNDLE) && bundle.tooling?.git_sha===SEALED_TOOLING_HEAD,'KRM_RECOVERY_BUNDLE_IDENTITY_INVALID');
  return true;
}
export function assertRecoveryActors(snapshot,executorPid=null) {
  check(Array.isArray(snapshot.recovery_actor_pids) && snapshot.recovery_actor_pids.every(pid=>pid===executorPid) &&
    snapshot.canonical_map_task_state==='Ready','KRM_RECOVERY_COMPETING_ACTOR');
  return true;
}

export function assertNoCompetingSuccessor(entries,bundle) {
  // History names come only from the exact sealed bundle's reference listing.
  // Lexical sorting is invalid: the old SUCCESSOR_02 sorts after SERVICE_05.
  const allowed=new Set([RECOVERY_TRANSACTION]);
  for(const row of bundle.predecessor?.history||[]) {
    const match=row.original_path?.match(/\/krm-transactions\/([A-Za-z0-9_-]+)\/journal\.json$/);
    if(match)allowed.add(match[1]);
  }
  const unexpected=entries.filter(id=>!allowed.has(id));
  check(unexpected.length===0,'KRM_RECOVERY_COMPETING_SUCCESSOR:'+unexpected.join(','));
  return true;
}

export function assertJobIndependence(proof,snapshot,bundle) {
  check(proof?.launcher?.mechanism==='LOCAL_CIM_WIN32_PROCESS_CREATE' &&
    proof.launcher.caller?.pid>0 && typeof proof.launcher.caller.in_any_job==='boolean' &&
    proof.launcher.worker?.pid>0 && proof.launcher.worker.in_any_job===false &&
    proof.launcher.child?.pid>0 && proof.launcher.child.in_any_job===false &&
    /^[a-f0-9]{64}$/i.test(proof.launcher.helper_sha256||''),'KRM_RECOVERY_JOB_LAUNCH_UNPROVEN');
  const row=bundle.config.find(r=>r.path==='ops/ro-stack/ro-stack.ps1');
  check(row && same(row.sha256,proof.launcher_script?.sha256) &&
    same(proof.config_identity,bundle.config_identity_sha256),'KRM_RECOVERY_JOB_LAUNCHER_CHANGED');
  for(const name of ['login','char','map']) {
    const current=snapshot.processes?.[name],p=proof.services?.[name];
    check(p && current && p.pid===current.pid && p.started_at===current.started_at &&
      p.executable_path===current.executable_path && p.in_any_job===false && current.in_any_job===false,
      'KRM_RECOVERY_NATIVE_JOB_UNPROVEN');
  }
  return proof;
}

function assertRecoveryVacantSnapshot(s) {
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
    if(g.job_independence)check(current.in_any_job===false,'KRM_RUNTIME_GENERATION_JOB_CHANGED');
    check(p?.pid===current.pid && p.start_time===current.started_at &&
      path.resolve(p.exe_path||'').toLowerCase()===path.resolve(current.executable_path).toLowerCase() &&
      same(p.exe_hash,row?.sha256) && same(p.config_identity,bundle.config_identity_sha256),
      'KRM_RUNTIME_GENERATION_CHANGED');
  }
  return s;
}
