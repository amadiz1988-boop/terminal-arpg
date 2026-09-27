import assert from 'node:assert/strict';
import fs from 'node:fs';
import { spawnSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import { SOURCE_ROOT_EXCEPTION as e, HEALTH_FIXTURE_SOURCE_ROOT_EXCEPTION as health, CANONICAL_ROOT, classifyRoot,
  exceptionRequestReason, exceptionSnapshotReason, nativeSourceAuthorityPreflight
} from '../native-source-authority-preflight.mjs';

let count = 0;
const test = async (name, fn) => { await fn(); console.log(`PASS ${++count} ${name}`); };
const request = { root: e.root, exceptionId: e.id, workline: e.workline,
  baton: e.baton, expectedHead: e.base };
const snapshot = { realpath: e.root, top: e.root, ref: e.ref, origin: e.remote,
  head: e.base, trackedClean: true, baseAncestor: true, commits: [] };
await test('complete entry tuple', () => assert.equal(exceptionSnapshotReason(request, snapshot), null));
for (const [field, value] of [['exceptionId', 'OTHER'], ['workline', 'OTHER'],
  ['baton', 'OTHER'], ['root', `${e.root}-sibling`], ['expectedHead', ''],
  ['startFromCurrentMain', true]]) {
  await test(`deny request ${field}`, () => assert.ok(exceptionRequestReason({ ...request, [field]: value })));
}
for (const [field, value] of [['realpath', CANONICAL_ROOT], ['top', CANONICAL_ROOT],
  ['ref', 'refs/heads/main'], ['origin', e.remote.replace('https:', 'http:')],
  ['head', 'a'.repeat(40)], ['trackedClean', false], ['baseAncestor', false]]) {
  await test(`deny snapshot ${field}`, () => assert.ok(exceptionSnapshotReason(request, { ...snapshot, [field]: value })));
}
await test('canonical classifier unchanged', () => assert.equal(classifyRoot(CANONICAL_ROOT), null));
await test('exception is opt in, not global authority', async () => {
  assert.equal(classifyRoot(e.root), 'NON_CANONICAL_NATIVE_ROOT');
  assert.equal((await nativeSourceAuthorityPreflight({ root: e.root })).REASON, 'NON_CANONICAL_NATIVE_ROOT');
});
await test('tmp denial unchanged', () => assert.equal(classifyRoot('C:/Users/Administrator/source/.tmp-old'), 'TMP_WORKTREE_SELECTED'));
const next = 'a'.repeat(40);
const successorRequest = { ...request, expectedHead: next };
const commit = { sha: next, parent: e.base, trailers:
  `Workline-Id: ${e.workline}\nProject-Control-Baton: ${e.baton}\nSource-Root-Exception: ${e.id}` };
await test('bounded workline-attested successor', () => assert.equal(exceptionSnapshotReason(successorRequest,
  { ...snapshot, head: next, commits: [commit] }), null));
for (const commits of [[], [{ ...commit, trailers: '' }],
  [{ ...commit, parent: `${e.base} ${next}` }], [{ ...commit, trailers: commit.trailers.replace(e.baton, 'WRONG') }],
  [{ ...commit, parent: 'b'.repeat(40) }], Array(33).fill(commit)]) {
  await test('deny unattributed/nonlinear/unbounded descendant', () => assert.ok(exceptionSnapshotReason(successorRequest,
    { ...snapshot, head: next, commits })));
}
const script = fileURLToPath(new URL('../native-source-authority-preflight.mjs', import.meta.url));
await test('CLI unknown/partial tuple fails closed', () => {
  const out = spawnSync(process.execPath, [script, '--root', e.root, '--baton', e.baton], { encoding: 'utf8' });
  assert.equal(out.status, 1);
  assert.equal(JSON.parse(out.stdout).REASON, 'SOURCE_ROOT_EXCEPTION_ID_MISMATCH');
});
await test('historical exception cannot admit the current release head', async () => {
  const result = await nativeSourceAuthorityPreflight(request);
  assert.equal(result.NATIVE_SOURCE_AUTHORITY_PREFLIGHT, 'FAIL', JSON.stringify(result));
  assert.equal(result.REASON, 'SOURCE_ROOT_EXCEPTION_HEAD_MISMATCH');
  assert.equal(result.CANONICAL_PATH, CANONICAL_ROOT);
  assert.equal(result.GLOBAL_CANONICAL_NATIVE_SOURCE_CHANGED, false);
});
const healthRequest = { root: health.root, exceptionId: health.id,
  workline: health.workline, baton: health.baton, expectedHead: health.base };
const healthSnapshot = { ...snapshot, head: health.base };
await test('health fixture exact accepted-entry tuple', () => {
  assert.equal(exceptionSnapshotReason(healthRequest, healthSnapshot), null);
  assert.equal(exceptionRequestReason(healthRequest), null);
});
for (const [field, value] of [['exceptionId', e.id], ['workline', e.workline],
  ['baton', 'OTHER'], ['root', `${health.root}-sibling`], ['expectedHead', '']]) {
  await test(`health fixture denies mismatched ${field}`, () =>
    assert.ok(exceptionRequestReason({ ...healthRequest, [field]: value })));
}
const healthSuccessor = 'b'.repeat(40);
const healthCommit = { sha: healthSuccessor, parent: health.base, trailers:
  `Workline-Id: ${health.workline}\nProject-Control-Baton: ${health.baton}\nSource-Root-Exception: ${health.id}` };
await test('health fixture exact attested successor', () =>
  assert.equal(exceptionSnapshotReason({ ...healthRequest, expectedHead: healthSuccessor },
    { ...healthSnapshot, head: healthSuccessor, commits: [healthCommit] }), null));
await test('health fixture denies untrailerered successor', () =>
  assert.equal(exceptionSnapshotReason({ ...healthRequest, expectedHead: healthSuccessor },
    { ...healthSnapshot, head: healthSuccessor, commits: [{ ...healthCommit, trailers: '' }] }),
  'SOURCE_ROOT_EXCEPTION_DESCENDANT_UNATTESTED'));
const separatedSha = 'ac00001cb53bb013e52712329bbfae4539739380';
const separatedMessage = `Add exact M1 test-player health fixture\n\nWorkline-Id: ${health.workline}\n\nProject-Control-Baton: ${health.baton}\n\nSource-Root-Exception: ${health.id}`;
const separatedCommit = { sha: separatedSha, parent: health.base, body: separatedMessage,
  trailers: `Source-Root-Exception: ${health.id}` };
const separatedRequest = { ...healthRequest, expectedHead: separatedSha };
const separatedSnapshot = { ...healthSnapshot, head: separatedSha, commits: [separatedCommit] };
await test('one exact pushed fixture commit with paragraph-separated fields admitted', () =>
  assert.equal(exceptionSnapshotReason(separatedRequest, separatedSnapshot), null));
for (const changed of [
  { body: separatedMessage.replace(health.workline, 'OTHER') },
  { body: `${separatedMessage}\n\nExtra: unapproved` },
  { trailers: '' },
  { parent: 'c'.repeat(40) },
  { sha: 'c'.repeat(40) }
]) {
  await test('separated-field exception denies every altered attestation', () =>
    assert.equal(exceptionSnapshotReason(separatedRequest,
      { ...separatedSnapshot, commits: [{ ...separatedCommit, ...changed }] }),
    'SOURCE_ROOT_EXCEPTION_DESCENDANT_UNATTESTED'));
}
await test('health fixture real release root read-only admission', async () => {
  const result = await nativeSourceAuthorityPreflight(separatedRequest);
  assert.equal(result.NATIVE_SOURCE_AUTHORITY_PREFLIGHT, 'PASS', JSON.stringify(result));
  assert.equal(result.EXCEPTION_REQUIRED_ANCESTOR, health.base);
  assert.equal(result.GLOBAL_CANONICAL_NATIVE_SOURCE_CHANGED, false);
  assert.equal(result.TRACKED_WORKTREE_STATUS, 'CLEAN');
  if (process.argv[2]) fs.writeFileSync(process.argv[2], JSON.stringify({
    observedAt: new Date().toISOString(), scope: 'READ_ONLY_SOURCE_ADMISSION', result
  }, null, 2) + '\n', { flag: 'wx' });
});
console.log(`EXACT_NATIVE_SOURCE_ROOT_ADMISSION_TESTS=${count} PASS`);
