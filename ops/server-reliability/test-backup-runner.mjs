import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs/promises';
import path from 'node:path';
import { spawnSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import { runBackup, validatePlan, repositoryManifest, hashFile, dumpArguments } from './config/backup/backup-runner.mjs';
import { controlBackupChild } from './config/backup/lock-controller.mjs';

// Caller must save a storage-budget-guard receipt for this exact small root before running.
const base = path.resolve(process.env.GI_BACKUP_FIXTURE_ROOT ?? '');
assert.ok(process.env.GI_BACKUP_FIXTURE_ROOT && path.isAbsolute(process.env.GI_BACKUP_FIXTURE_ROOT));
assert.ok(!/ghost-island-production|ghost-island-rathena|ProgramData/i.test(base));
let serial = 0;
test.after(async () => { if (await exists(base)) await fs.rmdir(base); }); // Empty root only.
async function fixture(fn) {
  const root = path.join(base, 'case-' + ++serial);
  await fs.mkdir(root, { recursive: true });
  const p = { schema: 'backup-plan-v1', id: 'fixture', sourceSha: 'a'.repeat(40), scope: 'database',
    stageRoot: path.join(root, 'stage'), maxArtifactBytes: 1024, maxDumpBytes: 1024,
    database: { host: '127.0.0.1', port: 3307, schema: 'ragnarok' },
    destinations: { database: ['E', 'D', 'C'].map(d => ({ root: path.join(root, d), locality: 'LOCAL_ONLY' })) } };
  const calls = [], tools = { kind: 'FILE_FIXTURE_ONLY',
    async admit() { calls.push('admit'); },
    async protectStage() { calls.push('protect'); },
    async metadata() { calls.push('metadata'); return { engines: ['InnoDB'], tableCount: 3, estimatedBytes: 128 }; },
    async dump(out) { calls.push('dump'); await fs.writeFile(out, 'fixture SQL, no private data'); },
    async seal(repo) {
      calls.push('seal'); await fs.mkdir(repo); await fs.mkdir(path.join(repo, 'data'));
      await fs.writeFile(path.join(repo, 'config'), 'FILE FIXTURE, NOT A RESTIC REPOSITORY');
      await fs.writeFile(path.join(repo, 'data', 'pack'), 'fixture encrypted-pack substitute');
      return 'b'.repeat(64);
    },
    async check() { calls.push('check'); }
  };
  try { return await fn(p, tools, calls, root); }
  finally {
    const rel = path.relative(base, root);
    assert.ok(rel && !rel.startsWith('..') && !path.isAbsolute(rel));
    await fs.rm(root, { recursive: true }); assert.equal(await exists(root), false);
  }
}
async function exists(p) { try { await fs.lstat(p); return true; } catch (e) { if (e.code === 'ENOENT') return false; throw e; } }
const execute = (p, tools) => runBackup(p, { execute: true, ack: 'PC9_BACKUP_EXECUTE_V1', tools });

test('dry-run performs no admission, dump, encryption or copy', () => fixture(async (p, tools, calls) => {
  const r = await runBackup(p, { tools });
  assert.equal(r.mode, 'DRY_RUN'); assert.equal(r.restore, 'NOT_VERIFIED');
  assert.deepEqual(calls, []); assert.equal(await exists(p.stageRoot), false);
  assert.ok(r.targets.every(t => t.bytes === null && t.completedAt === null && t.locality === 'LOCAL_ONLY'));
}));
test('execution requires explicit ack', () => fixture(async (p, tools, calls) => {
  await assert.rejects(runBackup(p, { execute: true, tools }), /EXPLICIT_EXECUTION_ACK_REQUIRED/);
  assert.deepEqual(calls, []); assert.equal(await exists(p.stageRoot), false);
}));
test('capacity rejection precedes files and DB access', () => fixture(async (p, tools, calls) => {
  tools.admit = async () => { throw Error('STORAGE_PREFLIGHT_BLOCKED'); };
  await assert.rejects(execute(p, tools), /STORAGE_PREFLIGHT_BLOCKED/);
  assert.deepEqual(calls, []); assert.equal(await exists(p.stageRoot), false);
}));
test('one dump, three exact artifact hashes; receipt is fixture only', () => fixture(async (p, tools, calls) => {
  const r = await execute(p, tools);
  assert.equal(r.status, 'COMPLETED'); assert.equal(r.backup, 'FILE_FIXTURE_PASS');
  assert.equal(r.restore, 'NOT_VERIFIED'); assert.equal(r.retention, 'OFF'); assert.equal(r.offsite, false);
  assert.equal(calls.filter(x => x === 'dump').length, 1);
  assert.deepEqual(calls, ['admit', 'protect', 'metadata', 'dump', 'seal', 'check']);
  assert.equal(r.artifacts[0].integrity, 'FILE_FIXTURE_ONLY');
  assert.ok(r.targets.every(t => t.status === 'HASH_VERIFIED' && t.sha256 === r.artifacts[0].sha256 && t.bytes > 0 && t.completedAt));
  assert.equal(await exists(p.stageRoot), false);
  for (const t of r.targets) {
    const receipt = JSON.parse(await fs.readFile(path.join(t.root, 'manifest.json'), 'utf8'));
    assert.equal(receipt.evidenceClass, 'FILE_FIXTURE_ONLY'); assert.equal(receipt.restore, 'NOT_VERIFIED');
    assert.equal(await exists(path.join(t.root, 'database.sql')), false);
  }
}));
test('nontransactional engines fail before dump; SQL cleaned', () => fixture(async (p, tools, calls) => {
  tools.metadata = async () => ({ engines: ['MyISAM'], tableCount: 1 });
  const r = await execute(p, tools);
  assert.equal(r.status, 'FAILED'); assert.equal(r.error, 'NON_TRANSACTIONAL_OR_UNKNOWN_ENGINE');
  assert.ok(!calls.includes('dump')); assert.equal(r.cleanup, 'SQL_REMOVED_ENCRYPTED_PARTIAL_PRESERVED');
}));
test('dump failure removes private SQL and never distributes', () => fixture(async (p, tools) => {
  tools.dump = async out => { await fs.writeFile(out, 'partial fixture SQL'); throw Error('DUMP_FAILED'); };
  const r = await execute(p, tools);
  assert.equal(r.error, 'DUMP_FAILED'); assert.equal(await exists(path.join(p.stageRoot, 'database.sql')), false);
  assert.ok(r.targets.every(t => t.status === 'NOT_RUN'));
}));
test('repository verification failure creates no replicas', () => fixture(async (p, tools) => {
  tools.check = async () => { throw Error('READ_DATA_FAILED'); };
  const r = await execute(p, tools); assert.equal(r.error, 'READ_DATA_FAILED');
  assert.ok(r.targets.every(t => t.status === 'NOT_RUN')); assert.equal(r.restore, 'NOT_VERIFIED');
}));
test('existing destination is preserved and blocks before dump', () => fixture(async (p, tools, calls) => {
  const d = p.destinations.database[1].root; await fs.mkdir(d); await fs.writeFile(path.join(d, 'foreign'), 'preserve');
  await assert.rejects(execute(p, tools), /OUTPUT_EXISTS/);
  assert.equal(await fs.readFile(path.join(d, 'foreign'), 'utf8'), 'preserve'); assert.ok(!calls.includes('dump'));
}));
test('local-only, overlap and exact scope validation reject unsafe plans', () => fixture(async (p) => {
  const opts = { fixture: true }, q = structuredClone(p);
  q.destinations.database[0].locality = 'OFFSITE'; assert.throws(() => validatePlan(q, opts), /DESTINATION_LOCALITY/);
  q.destinations = structuredClone(p.destinations); q.destinations.database[0].root = path.join(p.stageRoot, 'nested');
  assert.throws(() => validatePlan(q, opts), /OUTPUT_OVERLAP/);
  q.destinations = structuredClone(p.destinations); q.database.schema = 'mysql';
  assert.throws(() => validatePlan(q, opts), /DATABASE_SCOPE/);
  q.database = p.database; q.scope = 'restore'; assert.throws(() => validatePlan(q, opts), /EXACT_SCOPE/);
}));
test('dump arguments avoid CREATE/USE database mode and password arguments', () => {
  const args = dumpArguments({ database: { schema: 'ragnarok' } }, 'fixture.sql', 'fixture_user');
  assert.equal(args[0], '--no-defaults');
  assert.equal(args.at(-1), 'ragnarok'); assert.ok(args.includes('--single-transaction'));
  assert.ok(!args.some(x => /--databases|--all-databases|--password/.test(x)));
});
test('blocked CLI output has nullable typed GUI fields and no secret details', () => {
  const runner = fileURLToPath(new URL('./config/backup/backup-runner.mjs', import.meta.url));
  const child = spawnSync(process.execPath, [runner], { encoding: 'utf8', windowsHide: true });
  assert.equal(child.status, 2);
  const r = JSON.parse(child.stdout);
  assert.equal(r.schema, 'backup-run-v1'); assert.equal(r.status, 'BLOCKED');
  assert.equal(r.error, 'USAGE_PLAN_EXECUTE_ACK'); assert.equal(r.id, null); assert.equal(r.sourceSha, null);
  assert.equal(r.completedAt, null); assert.deepEqual(r.targets, []); assert.deepEqual(r.artifacts, []);
  assert.equal(r.capabilities.nativeBackup, false); assert.equal(r.restore, 'NOT_VERIFIED');
});
test('server exact required categories, stable sources and two replicas', () => fixture(async (p, tools, calls, root) => {
  p.scope = 'server'; p.destinations.server = ['serverE', 'serverD'].map(d => ({ root: path.join(root, d), locality: 'LOCAL_ONLY' }));
  p.serverFiles = [];
  for (const category of ['runtime', 'configuration', 'private_assets', 'release_receipt']) {
    const f = path.join(root, category + '.fixture'); await fs.writeFile(f, category);
    p.serverFiles.push({ path: f, category, bytes: Buffer.byteLength(category), sha256: await hashFile(f) });
  }
  const r = await execute(p, tools); assert.equal(r.status, 'COMPLETED'); assert.equal(r.targets.length, 2);
  assert.ok(!calls.includes('dump')); assert.equal(r.artifacts[0].consistency, 'EXACT_FILES_HASH_STABLE_COMPLETENESS_UNVERIFIED');
  p.serverFiles.pop(); assert.throws(() => validatePlan(p, { fixture: true }), /SERVER_REQUIRED_CATEGORY/);
}));
test('source drift after seal fails without server replicas', () => fixture(async (p, tools, calls, root) => {
  p.scope = 'server'; p.destinations.server = ['serverE', 'serverD'].map(d => ({ root: path.join(root, d), locality: 'LOCAL_ONLY' }));
  p.serverFiles = [];
  for (const category of ['runtime', 'configuration', 'private_assets', 'release_receipt']) {
    const f = path.join(root, category + '.fixture'); await fs.writeFile(f, category);
    p.serverFiles.push({ path: f, category, bytes: Buffer.byteLength(category), sha256: await hashFile(f) });
  }
  const seal = tools.seal; tools.seal = async repo => { const id = await seal(repo); await fs.appendFile(p.serverFiles[0].path, 'drift'); return id; };
  const r = await execute(p, tools); assert.equal(r.error, 'SERVER_SOURCE_DRIFT'); assert.ok(!calls.includes('check'));
}));
test('active repository locks and artifact budget block replication', () => fixture(async (p, tools) => {
  const seal = tools.seal;
  tools.seal = async repo => { const id = await seal(repo); await fs.mkdir(path.join(repo, 'locks')); await fs.writeFile(path.join(repo, 'locks', 'active'), 'lock'); return id; };
  const r = await execute(p, tools); assert.equal(r.error, 'REPOSITORY_ACTIVE_LOCK');
  await assert.rejects(repositoryManifest(path.join(p.stageRoot, 'database-repository'), 1), /ARTIFACT_BUDGET_EXCEEDED|REPOSITORY_ACTIVE_LOCK/);
}));
test('copy failure preserves verified target and marks failed destination', () => fixture(async (p, tools) => {
  const check = tools.check;
  tools.check = async repo => { await check(repo); await fs.mkdir(p.destinations.database[1].root); };
  const r = await execute(p, tools);
  assert.equal(r.status, 'FAILED'); assert.equal(r.error, 'OUTPUT_EXISTS');
  assert.deepEqual(r.targets.map(t => t.status), ['HASH_VERIFIED', 'FAILED', 'NOT_RUN']);
  assert.equal(r.artifacts[0].destinations.length, 1);
  const first = JSON.parse(await fs.readFile(path.join(p.destinations.database[0].root, 'manifest.json')));
  assert.equal(first.status, 'FAILED'); assert.equal(first.restore, 'NOT_VERIFIED');
}));

// Deterministic component contracts only; no DB, lock or real child process.
function fakeControl({ phase = 'DUMP_GLOBAL_LOCK', exitAt = 200, exitCode = 0, stubborn = false,
  sample = () => ({ dumpBytes: 10, artifactBytes: 10 }), session = s => s, identity = s => s } = {}) {
  let time = 0, stoppedAt = null; const stops = [], createdAt = '2026-10-03T00:00:00.000Z';
  const exited = () => time >= exitAt || (!stubborn && stoppedAt !== null && time >= stoppedAt + 100);
  const child = { pid: 31, createdAt, value: 'b'.repeat(64),
    identity: async () => identity({ pid: 31, createdAt }),
    status: async () => ({ exited: exited(), exitCode: stoppedAt === null ? exitCode : 2 }),
    terminate: async own => { stops.push(own); stoppedAt = time; } };
  const opts = { phase, start: async () => child, sampleBytes: async () => sample(time), principal: 'fixture_backup',
    maxDumpBytes: 100, maxArtifactBytes: 100, now: () => time, wait: async ms => { time += ms; },
    readOwnedSession: async () => session({ binding: 'OWNED_PID_CREATION_SESSION_V1', pid: 31, createdAt,
      principal: 'fixture_backup', sessionId: 77, observedAtMs: time, present: !exited(),
      globalLockHeld: !exited(), lockReleased: exited() }, time) };
  return { opts, child, stops, now: opts.now, wait: opts.wait };
}
function mainLogPlan(p) {
  p.database = { host: '127.0.0.1', port: 3307, consistency: 'GLOBAL_LOCK_MAIN_LOG_V1', schemas: ['ragnarok', 'ragnarok_log'] };
  p.lockAdmission = { principal: 'fixture_backup', reloadProven: true,
    userLockReceipt: { id: 'FILE_FIXTURE_RECEIPT_ONLY', runId: p.id, sourceSha: p.sourceSha,
      scope: 'GLOBAL_DATABASE_WRITE_PAUSE', abortAtMs: 25000, releaseDeadlineMs: 35000 } };
}
test('Main and Log are one exact global-lock dump with no password or other schemas', () => {
  const p = { database: { consistency: 'GLOBAL_LOCK_MAIN_LOG_V1', schemas: ['ragnarok', 'ragnarok_log'] } };
  const args = dumpArguments(p, 'fixture.sql', 'fixture_backup');
  assert.equal(args[0], '--no-defaults'); assert.deepEqual(args.slice(-3), ['--databases', 'ragnarok', 'ragnarok_log']);
  assert.ok(args.includes('--lock-all-tables') && !args.includes('--single-transaction'));
  assert.ok(!args.some(a => /password|all-databases/.test(a)));
});
test('mixed-engine contract uses one fake dump and one fake seal; three exact copies', () => fixture(async (p, tools, calls) => {
  mainLogPlan(p); const f = fakeControl(); tools.now = f.now; tools.wait = f.wait;
  tools.metadata = async () => ({ schemas: ['ragnarok', 'ragnarok_log'], engines: ['InnoDB', 'MyISAM'], tableCount: 112 });
  tools.startDump = async out => { await tools.dump(out); return f.child; }; tools.readOwnedSession = f.opts.readOwnedSession;
  tools.startSeal = async repo => { await tools.seal(repo); return { ...f.child, pid: 32 }; };
  const r = await execute(p, tools); assert.equal(r.status, 'COMPLETED');
  assert.equal(r.consistency, 'FILE_FIXTURE_GLOBAL_LOCK_CONTRACT_ONLY'); assert.equal(r.capabilities.nativeBackup, false);
  assert.equal(r.lockControl.releaseProven, true); assert.equal(r.lockControl.sessionId, 77);
  assert.equal(calls.filter(x => x === 'dump').length, 1); assert.equal(calls.filter(x => x === 'seal').length, 1);
  assert.ok(r.targets.every(t => t.status === 'HASH_VERIFIED')); assert.equal(await exists(p.stageRoot), false);
}));
test('global admission requires dedicated principal, RELOAD receipt and session transport before files', () => fixture(async (p, tools) => {
  mainLogPlan(p); tools.startDump = tools.dump; tools.startSeal = tools.seal; tools.readOwnedSession = async () => null;
  for (const [change, error] of [
    [q => { q.lockAdmission.principal = 'rathena_local'; }, /DEDICATED_BACKUP_PRINCIPAL_REQUIRED/],
    [q => { q.lockAdmission.reloadProven = false; }, /RELOAD_NOT_PROVEN/],
    [q => { q.lockAdmission.userLockReceipt.sourceSha = 'c'.repeat(40); }, /USER_LOCK_RECEIPT_REQUIRED/] ]) {
    const q = structuredClone(p); change(q); await assert.rejects(execute(q, tools), error);
    assert.equal(await exists(p.stageRoot), false);
  }
  delete tools.readOwnedSession; await assert.rejects(execute(p, tools), /OWNED_SESSION_TRANSPORT_NOT_ADMITTED/);
}));
for (const [phase, key, error] of [['DUMP_GLOBAL_LOCK', 'dumpBytes', 'SQL_CAP_EXCEEDED'],
  ['SEAL_REPOSITORY', 'artifactBytes', 'REPOSITORY_CAP_EXCEEDED']]) {
  test('continuous sampled cap stops own child: ' + key, async () => {
    const f = fakeControl({ phase, exitAt: 1000, sample: time => ({ dumpBytes: 10, artifactBytes: 10, [key]: time >= 100 ? 101 : 10 }) });
    await assert.rejects(controlBackupChild(f.opts), e => e.message === error && e.safeCleanup === true && e.controlReceipt.sampleCount > 1);
    assert.equal(f.stops.length, 1); assert.equal(f.stops[0].pid, 31); assert.equal(f.now(), 200);
  });
}
test('25 second deadline stops exactly owned PID and creation, without automatic rerun', async () => {
  const f = fakeControl({ exitAt: Infinity });
  await assert.rejects(controlBackupChild(f.opts), e => e.message === 'BACKUP_ABORT_DEADLINE' && e.controlReceipt.abortAtMs === 25000);
  assert.deepEqual(f.stops, [{ pid: 31, createdAt: f.child.createdAt, principal: 'fixture_backup' }]);
});
test('35 second deadline holds SQL when owned exit is unproven', async () => {
  const f = fakeControl({ exitAt: Infinity, stubborn: true });
  await assert.rejects(controlBackupChild(f.opts), e => e.message === 'OWNED_PROCESS_EXIT_UNPROVEN' && e.safeCleanup === false);
  assert.equal(f.now(), 35000); assert.equal(f.stops.length, 1);
});
test('exit alone cannot prove global lock release', async () => {
  const f = fakeControl({ session: s => ({ ...s, present: true, globalLockHeld: true, lockReleased: false }) });
  await assert.rejects(controlBackupChild(f.opts), e => e.message === 'LOCK_RELEASE_UNPROVEN' && e.safeCleanup === false);
  assert.equal(f.now(), 35000); assert.equal(f.stops.length, 0);
});
test('PID creation drift never terminates a foreign generation', async () => {
  const f = fakeControl({ identity: s => ({ ...s, createdAt: '2026-10-03T00:01:00.000Z' }) });
  await assert.rejects(controlBackupChild(f.opts), e => e.message === 'OWNED_PROCESS_IDENTITY_DRIFT' && e.safeCleanup === false);
  assert.equal(f.stops.length, 0);
});
test('missing or changed owned session identity fails closed', async () => {
  for (const session of [() => null, (s, time) => ({ ...s, sessionId: time ? 78 : 77 })]) {
    const f = fakeControl({ session });
    await assert.rejects(controlBackupChild(f.opts), e => e.safeCleanup === false && e.message === 'LOCK_RELEASE_UNPROVEN');
    assert.equal(f.stops.length, 1);
  }
});
test('five second acquisition target aborts without pretending a lock was acquired', async () => {
  const f = fakeControl({ exitAt: Infinity, session: s => ({ ...s, globalLockHeld: false }) });
  await assert.rejects(controlBackupChild(f.opts), e => e.safeCleanup === false && e.message === 'LOCK_RELEASE_UNPROVEN');
  assert.equal(f.stops.length, 1); assert.equal(f.now(), 35000);
});
test('failed controller preserves private staging and never distributes', () => fixture(async (p, tools) => {
  mainLogPlan(p); const f = fakeControl({ exitAt: Infinity, stubborn: true }); tools.now = f.now; tools.wait = f.wait;
  tools.metadata = async () => ({ schemas: p.database.schemas, engines: ['MyISAM'], tableCount: 1 });
  tools.startDump = async out => { await tools.dump(out); return f.child; };
  tools.startSeal = tools.seal; tools.readOwnedSession = f.opts.readOwnedSession;
  const r = await execute(p, tools); assert.equal(r.status, 'FAILED'); assert.equal(r.error, 'OWNED_PROCESS_EXIT_UNPROVEN');
  assert.equal(r.cleanup, 'FAILED_PRIVATE_STAGING_HOLD'); assert.equal(r.backup, 'NOT_RUN');
  assert.equal(await exists(path.join(p.stageRoot, 'database.sql')), true); assert.ok(r.targets.every(t => t.status === 'NOT_RUN'));
}));
