import fs from 'node:fs';
import path from 'node:path';
import { spawnSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';

export const CANONICAL_ROOT = 'C:\\Users\\Administrator\\source\\ghost-island-rathena';
export const LEGACY_ARCHIVE = 'C:\\Users\\Administrator\\source\\ghost-island-rathena-legacy-931cd598';
export const GITHUB_REPOSITORY = 'amadiz1988-boop/ghost-island-rathena';
const GITHUB_API = 'https://api.github.com/repos/' + GITHUB_REPOSITORY;
const SHA = /^[0-9a-f]{40}$/i;

// PC attachment 9d7d054e: one temporary source-worktree admission, not a
// canonical-root replacement or a Production promotion authorization.
export const SOURCE_ROOT_EXCEPTION = Object.freeze({
  id: 'CI824-M1-RRQR-B593-01',
  workline: 'M1_RECOVERY_RESPAWN_QUARANTINE_REGRESSION_V1',
  baton: 'CI-824-TW',
  root: 'C:\\Users\\Administrator\\source\\ghost-island-rathena-m1-ammo-safe-block-release-v1',
  base: 'b5938a67832c4f6826b3718ec9cf1ff7c35095bb',
  ref: 'refs/heads/codex/m1-world-map-teleport-contract-v1',
  remote: 'https://github.com/amadiz1988-boop/ghost-island-rathena.git'
});
// PC attachment 3defe953: opt-in fixture-only successor from the accepted
// running Native SHA. This does not change the global canonical source root.
export const HEALTH_FIXTURE_SOURCE_ROOT_EXCEPTION = Object.freeze({
  id: 'CI824-M1-TEST-PLAYER-HEALTH-6B87-01',
  workline: 'M1_TEST_PLAYER_HEALTH_FIXTURE_V1',
  baton: 'CI-824-TW',
  root: SOURCE_ROOT_EXCEPTION.root,
  base: '6b87b345f18049d4cbba6d68cc1fee0447f6081e',
  ref: SOURCE_ROOT_EXCEPTION.ref,
  remote: SOURCE_ROOT_EXCEPTION.remote
});
const sourceException = id => id === HEALTH_FIXTURE_SOURCE_ROOT_EXCEPTION.id
  ? HEALTH_FIXTURE_SOURCE_ROOT_EXCEPTION : SOURCE_ROOT_EXCEPTION;
const HEALTH_FIXTURE_SEPARATED_TRAILER_COMMIT = 'ac00001cb53bb013e52712329bbfae4539739380';
const healthFixtureSeparatedMessage = `Add exact M1 test-player health fixture\n\nWorkline-Id: ${HEALTH_FIXTURE_SOURCE_ROOT_EXCEPTION.workline}\n\nProject-Control-Baton: ${HEALTH_FIXTURE_SOURCE_ROOT_EXCEPTION.baton}\n\nSource-Root-Exception: ${HEALTH_FIXTURE_SOURCE_ROOT_EXCEPTION.id}`;

const normalizePath = value => path.win32.normalize(path.resolve(value))
  .replace(/^\\\\\?\\/, '').replace(/[\\/]$/, '').toLowerCase();

export function exceptionRequestReason({ root, exceptionId, workline, baton, expectedHead,
  startFromCurrentMain = false }) {
  const e = sourceException(exceptionId);
  if (exceptionId !== e.id) return 'SOURCE_ROOT_EXCEPTION_ID_MISMATCH';
  if (workline !== e.workline) return 'SOURCE_ROOT_EXCEPTION_WORKLINE_MISMATCH';
  if (baton !== e.baton) return 'SOURCE_ROOT_EXCEPTION_BATON_MISMATCH';
  if (!root || normalizePath(root) !== normalizePath(e.root)) return 'NON_CANONICAL_NATIVE_ROOT';
  if (!SHA.test(expectedHead || '')) return 'SOURCE_ROOT_EXCEPTION_EXACT_HEAD_REQUIRED';
  if (startFromCurrentMain) return 'SOURCE_ROOT_EXCEPTION_MAIN_MODE_CONFLICT';
  return null;
}

// Every post-entry commit must explicitly carry this workline's provenance.
// Ancestry alone, an arbitrary expected SHA, or a branch name is insufficient.
export function exceptionSnapshotReason(request, snapshot) {
  const reason = exceptionRequestReason(request);
  if (reason) return reason;
  const e = sourceException(request.exceptionId);
  if (!snapshot.realpath || !snapshot.top ||
      normalizePath(snapshot.realpath) !== normalizePath(e.root) ||
      normalizePath(snapshot.top) !== normalizePath(e.root)) return 'SOURCE_ROOT_EXCEPTION_PATH_MISMATCH';
  if (snapshot.ref !== e.ref) return 'SOURCE_ROOT_EXCEPTION_REF_MISMATCH';
  if (snapshot.origin !== e.remote) return 'SOURCE_ROOT_EXCEPTION_REMOTE_MISMATCH';
  if (snapshot.head !== request.expectedHead) return 'SOURCE_ROOT_EXCEPTION_HEAD_MISMATCH';
  if (snapshot.trackedClean !== true) return 'SOURCE_ROOT_EXCEPTION_TRACKED_DIRTY';
  if (snapshot.baseAncestor !== true) return 'SOURCE_ROOT_EXCEPTION_BASE_NOT_ANCESTOR';
  if (snapshot.head !== e.base) {
    const commits = snapshot.commits;
    if (!Array.isArray(commits) || !commits.length || commits.length > 32 ||
        commits[0].sha !== snapshot.head) return 'SOURCE_ROOT_EXCEPTION_DESCENDANT_UNATTESTED';
    for (let i = 0; i < commits.length; i++) {
      const c = commits[i];
      const expectedTrailers = `Workline-Id: ${e.workline}\nProject-Control-Baton: ${e.baton}\nSource-Root-Exception: ${e.id}`;
      // This one pushed fixture commit placed blank paragraphs between the
      // exact governance fields, so Git parses only its final trailer.
      const exactSeparatedFixtureMessage = e.id === HEALTH_FIXTURE_SOURCE_ROOT_EXCEPTION.id &&
        c.sha === HEALTH_FIXTURE_SEPARATED_TRAILER_COMMIT && c.parent === e.base &&
        c.body === healthFixtureSeparatedMessage &&
        c.trailers === `Source-Root-Exception: ${e.id}`;
      if (!SHA.test(c.sha || '') || c.parent !== (commits[i + 1]?.sha ?? e.base) ||
          (c.trailers !== expectedTrailers && !exactSeparatedFixtureMessage))
        return 'SOURCE_ROOT_EXCEPTION_DESCENDANT_UNATTESTED';
    }
  }
  return null;
}

function readExceptionSnapshot(root, e) {
  const head = git(root, ['rev-parse', '--verify', 'HEAD^{commit}']);
  const tracked = git(root, ['status', '--porcelain=v1', '--untracked-files=no']);
  const range = git(root, ['rev-list', '--max-count=33', `${e.base}..HEAD`]);
  const commits = [];
  if (range.ok) for (const sha of range.text.split(/\r?\n/).filter(Boolean)) {
    const parent = git(root, ['show', '-s', '--format=%P', sha]);
    const body = git(root, ['show', '-s', '--format=%B', sha]);
    const trailers = body.ok ? git(root, ['interpret-trailers', '--parse'], body.text) : { text: '' };
    commits.push({ sha, parent: parent.text, body: body.text.replace(/\r\n/g, '\n'),
      trailers: trailers.text.replace(/\r\n/g, '\n') });
  }
  return {
    realpath: fs.realpathSync.native(root), top: git(root, ['rev-parse', '--show-toplevel']).text,
    ref: git(root, ['symbolic-ref', '-q', 'HEAD']).text,
    origin: git(root, ['remote', 'get-url', 'origin']).text, head: head.text,
    trackedClean: tracked.ok && !tracked.text,
    baseAncestor: git(root, ['merge-base', '--is-ancestor', e.base, 'HEAD']).ok,
    commits: range.ok ? commits : null
  };
}

export function classifyRoot(root) {
  const selected = normalizePath(root);
  if (selected === normalizePath(LEGACY_ARCHIVE)) return 'LEGACY_ARCHIVE_SELECTED';
  if (selected.split(/[\\/]/).some(part => part.startsWith('.tmp-')))
    return 'TMP_WORKTREE_SELECTED';
  if (selected !== normalizePath(CANONICAL_ROOT)) return 'NON_CANONICAL_NATIVE_ROOT';
  return null;
}

export function classifyOrigin(origin) {
  const value = String(origin || '').trim();
  if (/\.bundle(?:[?#].*)?$/i.test(value) ||
      /^(?:[a-z]:[\\/]|\\\\|\/|file:|\.\.?[\\/])/i.test(value))
    return 'LOCAL_BUNDLE_REMOTE';
  if (/^https:\/\/github\.com\/amadiz1988-boop\/ghost-island-rathena(?:\.git)?\/?$/i.test(value) ||
      /^git@github\.com:amadiz1988-boop\/ghost-island-rathena(?:\.git)?$/i.test(value) ||
      /^ssh:\/\/git@github\.com\/amadiz1988-boop\/ghost-island-rathena(?:\.git)?\/?$/i.test(value))
    return null;
  return 'WRONG_REMOTE';
}

function git(root, args, input) {
  const result = spawnSync('git', ['-C', root, ...args], {
    input, encoding: 'utf8', windowsHide: true, timeout: 20000,
    env: { ...process.env, GIT_OPTIONAL_LOCKS: '0', GIT_TERMINAL_PROMPT: '0', GCM_INTERACTIVE: 'never' }
  });
  return { ok: result.status === 0 && !result.error, text: (result.stdout || '').trim() };
}

function credential() {
  const result = spawnSync('git', ['credential', 'fill'], {
    input: 'protocol=https\nhost=github.com\n\n',
    encoding: 'utf8', windowsHide: true, timeout: 15000,
    env: { ...process.env, GIT_TERMINAL_PROMPT: '0', GCM_INTERACTIVE: 'never' }
  });
  if (result.status !== 0 || result.error) return null;
  const line = (result.stdout || '').split(/\r?\n/).find(row => row.startsWith('password='));
  return line ? line.slice('password='.length) : null;
}

async function githubJson(url, token) {
  const response = await fetch(url, {
    method: 'GET',
    headers: {
      Authorization: 'Bearer ' + token,
      Accept: 'application/vnd.github+json',
      'User-Agent': 'ghost-island-native-source-authority-preflight'
    },
    signal: AbortSignal.timeout(15000)
  });
  if (!response.ok) return null;
  return response.json();
}

export function assessLocalLineage(root) {
  const originMain = git(root, ['rev-parse', '--verify', 'refs/remotes/origin/main^{commit}']);
  if (!originMain.ok || !SHA.test(originMain.text))
    return { ok: false, reason: 'GITHUB_MAIN_NOT_REACHABLE' };
  const common = git(root, ['merge-base', 'HEAD', 'refs/remotes/origin/main']);
  const headRoots = git(root, ['rev-list', '--max-parents=0', 'HEAD']);
  const mainRoots = git(root, ['rev-list', '--max-parents=0', 'refs/remotes/origin/main']);
  if (!common.ok || !SHA.test(common.text) || !headRoots.ok || !mainRoots.ok)
    return { ok: false, reason: 'UNRELATED_HISTORY', originMain: originMain.text };
  const roots = headRoots.text.split(/\r?\n/).filter(Boolean);
  const canonicalRoots = new Set(mainRoots.text.split(/\r?\n/).filter(Boolean));
  if (roots.length === 0 || roots.some(rootSha => !canonicalRoots.has(rootSha)))
    return { ok: false, reason: 'UNRELATED_HISTORY', originMain: originMain.text };
  return { ok: true, originMain: originMain.text, mergeBase: common.text };
}

export function mainRelationAccepted(status) {
  return status === 'identical' || status === 'ahead';
}

function initialReport(root) {
  return {
    NATIVE_SOURCE_AUTHORITY_PREFLIGHT: 'FAIL',
    REASON: null,
    CANONICAL_PATH: CANONICAL_ROOT,
    SELECTED_PATH: root,
    CANONICAL_PATH_EXISTS: false,
    IS_GIT_REPOSITORY: false,
    REMOTE_ORIGIN_MATCHES_PRIVATE_GITHUB: false,
    REMOTE_IS_LOCAL_BUNDLE: null,
    CURRENT_BRANCH: null,
    CURRENT_HEAD: null,
    LOCAL_ORIGIN_MAIN_HEAD: null,
    REMOTE_MAIN_HEAD: null,
    HEAD_REACHABLE_FROM_REMOTE_MAIN_LINEAGE: false,
    NO_UNRELATED_HISTORY: false,
    LEGACY_ARCHIVE_NOT_ACTIVE_SOURCE: false,
    CANONICAL_PATH_NOT_TMP_WORKTREE: false,
    WORKTREE_STATUS_REPORTED: false,
    WORKTREE_STATUS: null,
    WORKTREE_CHANGE_COUNT: null
  };
}

const failed = (report, reason) => ({ ...report, REASON: reason });

export async function nativeSourceAuthorityPreflight({
  root = CANONICAL_ROOT, startFromCurrentMain = false,
  exceptionId, workline, baton, expectedHead
} = {}) {
  const report = initialReport(root);
  const exception = [exceptionId, workline, baton, expectedHead].some(value => value !== undefined);
  const request = { root, startFromCurrentMain, exceptionId, workline, baton, expectedHead };
  const selectedException = sourceException(exceptionId);
  const selectedAuthority = exception ? selectedException.root : CANONICAL_ROOT;
  if (exception) Object.assign(report, {
    SOURCE_ROOT_EXCEPTION_ID: exceptionId,
    SOURCE_ROOT_EXCEPTION_VALID: false,
    GLOBAL_CANONICAL_NATIVE_SOURCE_CHANGED: false,
    SOURCE_AUTHORITY_CLASSIFICATION: 'PROJECT_CONTROL_TEMPORARY_ADMITTED_NATIVE_WORKTREE'
  });
  const pathReason = exception ? exceptionRequestReason(request) : classifyRoot(root);
  if (pathReason) return failed(report, pathReason);
  report.LEGACY_ARCHIVE_NOT_ACTIVE_SOURCE = true;
  report.CANONICAL_PATH_NOT_TMP_WORKTREE = true;
  if (!fs.existsSync(root) || !fs.statSync(root).isDirectory())
    return failed(report, 'CANONICAL_PATH_MISSING');
  report.CANONICAL_PATH_EXISTS = true;
  if (normalizePath(fs.realpathSync.native(root)) !== normalizePath(selectedAuthority))
    return failed(report, 'NON_CANONICAL_NATIVE_ROOT');

  const inside = git(root, ['rev-parse', '--is-inside-work-tree']);
  const top = git(root, ['rev-parse', '--show-toplevel']);
  if (!inside.ok || inside.text !== 'true' || !top.ok ||
      normalizePath(top.text) !== normalizePath(selectedAuthority))
    return failed(report, 'NOT_GIT_REPOSITORY');
  report.IS_GIT_REPOSITORY = true;

  const branch = git(root, ['branch', '--show-current']);
  const head = git(root, ['rev-parse', '--verify', 'HEAD^{commit}']);
  if (!branch.ok || !branch.text || !head.ok || !SHA.test(head.text))
    return failed(report, 'DETACHED_OR_INVALID_HEAD');
  report.CURRENT_BRANCH = branch.text;
  report.CURRENT_HEAD = head.text;

  const status = git(root, ['status', '--porcelain=v1', '-uall']);
  if (!status.ok) return failed(report, 'WORKTREE_STATUS_UNAVAILABLE');
  report.WORKTREE_STATUS_REPORTED = true;
  report.WORKTREE_STATUS = status.text ? 'DIRTY' : 'CLEAN';
  report.WORKTREE_CHANGE_COUNT = status.text ? status.text.split(/\r?\n/).length : 0;

  if (exception) {
    const reason = exceptionSnapshotReason(request, readExceptionSnapshot(root, selectedException));
    if (reason) return failed(report, reason);
  }

  const origin = git(root, ['remote', 'get-url', 'origin']);
  if (!origin.ok) return failed(report, 'WRONG_REMOTE');
  const originReason = classifyOrigin(origin.text);
  report.REMOTE_IS_LOCAL_BUNDLE = originReason === 'LOCAL_BUNDLE_REMOTE';
  if (originReason) return failed(report, originReason);

  const token = credential();
  if (!token) return failed(report, 'PRIVATE_GITHUB_IDENTITY_UNVERIFIED');
  let metadata;
  try { metadata = await githubJson(GITHUB_API, token); }
  catch { return failed(report, 'PRIVATE_GITHUB_IDENTITY_UNVERIFIED'); }
  if (metadata?.full_name?.toLowerCase() !== GITHUB_REPOSITORY ||
      metadata?.private !== true || metadata?.default_branch !== 'main')
    return failed(report, 'PRIVATE_GITHUB_IDENTITY_UNVERIFIED');
  report.REMOTE_ORIGIN_MATCHES_PRIVATE_GITHUB = true;

  if (exception) {
    const authorizedRef = git(root, ['ls-remote', 'origin', selectedException.ref]);
    const rows = authorizedRef.text.split(/\r?\n/).filter(Boolean);
    const [remoteHead, ref] = (rows[0] || '').split(/\s+/);
    if (!authorizedRef.ok || rows.length !== 1 || ref !== selectedException.ref ||
        !SHA.test(remoteHead || '') ||
        !git(root, ['merge-base', '--is-ancestor', selectedException.base, remoteHead]).ok ||
        !git(root, ['merge-base', '--is-ancestor', remoteHead, expectedHead]).ok)
      return failed(report, 'SOURCE_ROOT_EXCEPTION_REMOTE_REF_MISMATCH');
    report.EXCEPTION_REMOTE_REF_HEAD = remoteHead;
  }

  const remote = git(root, ['ls-remote', 'origin', 'refs/heads/main']);
  const match = remote.text.match(/^([0-9a-f]{40})\s+refs\/heads\/main$/i);
  if (!remote.ok || !match) return failed(report, 'GITHUB_MAIN_NOT_REACHABLE');
  report.REMOTE_MAIN_HEAD = match[1].toLowerCase();

  const lineage = assessLocalLineage(root);
  report.LOCAL_ORIGIN_MAIN_HEAD = lineage.originMain || null;
  if (!lineage.ok) return failed(report, lineage.reason);
  report.NO_UNRELATED_HISTORY = true;

  if (lineage.originMain.toLowerCase() !== report.REMOTE_MAIN_HEAD) {
    const remoteObject = git(root, ['cat-file', '-e', report.REMOTE_MAIN_HEAD + '^{commit}']);
    if (remoteObject.ok) {
      const ancestor = git(root, ['merge-base', '--is-ancestor',
        lineage.originMain, report.REMOTE_MAIN_HEAD]);
      if (!ancestor.ok) return failed(report, 'GITHUB_MAIN_NOT_REACHABLE');
    } else {
      let comparison;
      try {
        comparison = await githubJson(GITHUB_API + '/compare/' +
          lineage.originMain + '...' + report.REMOTE_MAIN_HEAD, token);
      } catch { return failed(report, 'GITHUB_MAIN_NOT_REACHABLE'); }
      if (!mainRelationAccepted(comparison?.status))
        return failed(report, 'GITHUB_MAIN_NOT_REACHABLE');
    }
  }
  report.HEAD_REACHABLE_FROM_REMOTE_MAIN_LINEAGE = true;

  if (startFromCurrentMain &&
      (report.CURRENT_BRANCH !== 'main' || report.CURRENT_HEAD.toLowerCase() !== report.REMOTE_MAIN_HEAD))
    return failed(report, 'START_FROM_CURRENT_MAIN_REQUIRED');
  if (exception) {
    const reason = exceptionSnapshotReason(request, readExceptionSnapshot(root, selectedException));
    if (reason) return failed(report, reason);
    report.SOURCE_ROOT_EXCEPTION_VALID = true;
    report.EXCEPTION_REQUIRED_ANCESTOR = selectedException.base;
    report.EXCEPTION_WORKLINE_ID = workline;
    report.EXCEPTION_BATON = baton;
    report.TRACKED_WORKTREE_STATUS = 'CLEAN';
  }
  report.NATIVE_SOURCE_AUTHORITY_PREFLIGHT = 'PASS';
  return report;
}

function options(argv) {
  let root = null;
  let startFromCurrentMain = false;
  const extra = {};
  const fields = { '--source-root-exception': 'exceptionId', '--workline': 'workline',
    '--baton': 'baton', '--expected-head': 'expectedHead' };
  for (let i = 0; i < argv.length; i++) {
    if (argv[i] === '--root' && argv[i + 1] && !argv[i + 1].startsWith('--'))
      root = argv[++i];
    else if (argv[i] === '--start-from-current-main') startFromCurrentMain = true;
    else if (fields[argv[i]] && argv[i + 1] && !argv[i + 1].startsWith('--') &&
        extra[fields[argv[i]]] === undefined) extra[fields[argv[i]]] = argv[++i];
    else throw Error('INVALID_ARGUMENT');
  }
  if (!root) throw Error('NATIVE_ROOT_ARGUMENT_REQUIRED');
  return { root, startFromCurrentMain, ...extra };
}

if (process.argv[1] && normalizePath(process.argv[1]) === normalizePath(fileURLToPath(import.meta.url))) {
  let result;
  try { result = await nativeSourceAuthorityPreflight(options(process.argv.slice(2))); }
  catch (error) {
    const reason = ['INVALID_ARGUMENT', 'NATIVE_ROOT_ARGUMENT_REQUIRED'].includes(error.message)
      ? error.message : 'PREFLIGHT_EXECUTION_ERROR';
    result = failed(initialReport(process.cwd()), reason);
  }
  process.stdout.write(JSON.stringify(result, null, 2) + '\n');
  if (result.NATIVE_SOURCE_AUTHORITY_PREFLIGHT !== 'PASS') process.exitCode = 1;
}
