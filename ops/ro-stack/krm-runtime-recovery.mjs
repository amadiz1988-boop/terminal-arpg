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
