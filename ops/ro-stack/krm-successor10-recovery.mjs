import { spawnSync } from 'node:child_process';
import { git } from './web-complete-manifest.mjs';

// G8L-86: Successor10's first Native attempt stopped when the native gate hit
// its 30 s limit before any stop. The sealed bundle stays byte-for-byte; this
// single transaction may run a separately published, pinned tooling tag whose
// delta is bounded to the gate limit and a proven NOT_STARTED Native reissue.
export const S10_TRANSACTION = 'CI824_KRM_SERVICE_SUCCESSOR_20260929_10';
export const S10_BUNDLE = '813067E5CECCEC81E31482E20FCF56411B6D605331F4327600AE0192FCE1121A';
export const S10_SEALED_TOOLING = '75153b4c6a9d4624019b36b60db9fa6daff96de3';
export const S10_RECOVERY_REF = 'refs/tags/ci824-g8l86-native-gate-recovery-v1';
const canonicalRemote = 'https://github.com/amadiz1988-boop/terminal-arpg.git';
const allowed = new Set([
  'ops/ro-stack/native-runtime-adapter.ps1',
  'ops/ro-stack/krm-release-executor.mjs',
  'ops/ro-stack/krm-release-bundle.mjs',
  'ops/ro-stack/krm-successor10-recovery.mjs',
  'ops/ro-stack/tests/test-krm-successor10-recovery.mjs',
]);
const check = (condition, code) => { if (!condition) throw Error(code); };
const sameHash = (a, b) => /^[a-f0-9]{64}$/i.test(a || '') && a.toUpperCase() === String(b).toUpperCase();

export const isSuccessor10Recovery = ctx => !ctx.testMode && ctx.transactionId === S10_TRANSACTION &&
  String(ctx.bundleHash).toUpperCase() === S10_BUNDLE;

export function verifySuccessor10Amendment({bundle, bundleHash, toolingRoot, executorFiles, hashFile}) {
  check(String(bundleHash).toUpperCase() === S10_BUNDLE && bundle.tooling?.git_sha === S10_SEALED_TOOLING,
    'KRM_S10_AMENDMENT_NOT_AUTHORIZED');
  check(git(toolingRoot, 'status', '--porcelain=v1', '--untracked-files=all') === '', 'KRM_S10_TOOLING_DIRTY');
  const head = git(toolingRoot, 'rev-parse', 'HEAD');
  check(head !== S10_SEALED_TOOLING && git(toolingRoot, 'rev-parse', S10_RECOVERY_REF + '^{commit}') === head,
    'KRM_S10_CHECKPOINT_NOT_PINNED');
  check(git(toolingRoot, 'remote', 'get-url', 'origin') === canonicalRemote, 'KRM_S10_REMOTE_CHANGED');
  const remote = spawnSync('git', ['ls-remote', 'origin', S10_RECOVERY_REF + '^{}', S10_RECOVERY_REF],
    {cwd: toolingRoot, encoding: 'utf8', windowsHide: true, timeout: 30000});
  check(remote.status === 0 && remote.stdout.split(/\r?\n/).some(line => line.startsWith(head + '\t')),
    'KRM_S10_REF_NOT_PUBLISHED');
  check(git(toolingRoot, 'merge-base', S10_SEALED_TOOLING, head) === S10_SEALED_TOOLING, 'KRM_S10_BASE_CHANGED');
  const changed = git(toolingRoot, 'diff', '--name-only', S10_SEALED_TOOLING, head).split(/\r?\n/).filter(Boolean);
  check(changed.length > 0 && changed.every(p => allowed.has(p)) && changed.includes('ops/ro-stack/krm-successor10-recovery.mjs'),
    'KRM_S10_SCOPE_CHANGED');
  const isChanged = p => changed.includes(p) || changed.includes('ops/ro-stack/' + p);
  check(bundle.executor_tooling?.length === executorFiles.length && bundle.executor_tooling.every((r, i) =>
    r.path === executorFiles[i] && (isChanged(r.path) || sameHash(hashFile(r.path), r.sha256))), 'KRM_S10_SEALED_TOOLING_CHANGED');
  check(bundle.abort_tooling?.length === 2 && bundle.abort_tooling.every(r => !isChanged(r.path) && sameHash(hashFile(r.path), r.sha256)),
    'KRM_S10_ABORT_TOOLING_CHANGED');
  check(bundle.dashboard_caller_helper && !isChanged(bundle.dashboard_caller_helper.path) &&
    sameHash(hashFile(bundle.dashboard_caller_helper.path), bundle.dashboard_caller_helper.sha256), 'KRM_S10_DASHBOARD_HELPER_CHANGED');
  return {git_sha: head, ref: S10_RECOVERY_REF, changed};
}

// NOT_STARTED only when the exact Native generation and every Native byte are
// still those captured in the durable intent. Any difference stays ambiguous.
export function nativeNotStarted(expected, current) {
  const e = expected?.runtime, c = current?.runtime;
  const same = n => {
    const a = e?.processes?.[n], b = c?.processes?.[n];
    return e.counts?.[n] === 1 && c.counts?.[n] === 1 && a && b && a.pid === b.pid && e.pids?.[n] === c.pids?.[n] &&
      a.pid === e.pids[n] && Date.parse(a.started_at) === Date.parse(b.started_at) &&
      String(a.executable_path).toLowerCase() === String(b.executable_path).toLowerCase();
  };
  return !!(e && c && e.pass === true && c.pass === true && ['login', 'char', 'map'].every(same) &&
    c.openkore_runtime_count === 0 && Array.isArray(c.launcher_pids) && c.launcher_pids.length === 0 &&
    c.lifecycle_lock_present === false && JSON.stringify(expected.files) === JSON.stringify(current.files));
}
