// Bounded source backend. Native execution remains locked for PC execution-package review.
import fs from 'node:fs/promises';
import { createReadStream, constants } from 'node:fs';
import path from 'node:path';
import { createHash } from 'node:crypto';
import { spawn } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import { controlBackupChild, requireLockAdmission } from './lock-controller.mjs';

const sha = b => createHash('sha256').update(b).digest('hex');
const digest = /^[a-f0-9]{64}$/;
const need = (v, code) => { if (!v) throw Error(code); };
const within = (root, p) => { const r = path.relative(root, p); return r && !r.startsWith('..') && !path.isAbsolute(r); };
const equal = (a, b) => path.resolve(a).toLowerCase() === path.resolve(b).toLowerCase();
const roots = { database: ['E:/GhostIsland/Backups/Database', 'D:/GhostIsland/Backups/Database', 'C:/GhostIslandBackups/Database'],
  server: ['E:/GhostIsland/Backups/Server', 'D:/GhostIsland/Backups/Server'] };

export function validatePlan(p, { fixture = false } = {}) {
  need(p?.schema === 'backup-plan-v1', 'PLAN_SCHEMA');
  need(/^[a-zA-Z0-9_-]{1,80}$/.test(p.id ?? ''), 'RUN_ID');
  need(/^[a-f0-9]{40}$/.test(p.sourceSha ?? ''), 'SOURCE_SHA');
  need(['database', 'server', 'both'].includes(p.scope), 'EXACT_SCOPE');
  need(path.isAbsolute(p.stageRoot ?? '') && path.parse(p.stageRoot).root !== p.stageRoot, 'STAGE_ROOT');
  for (const k of ['maxArtifactBytes', 'maxDumpBytes']) need(Number.isSafeInteger(p[k]) && p[k] > 0 && p[k] <= 5 * 2**30, 'BYTE_BUDGET');
  const kinds = p.scope === 'both' ? ['database', 'server'] : [p.scope], outputs = [p.stageRoot];
  for (const kind of kinds) {
    const ds = p.destinations?.[kind];
    need(Array.isArray(ds) && ds.length === roots[kind].length, 'DESTINATION_COUNT');
    ds.forEach((d, i) => {
      need(path.isAbsolute(d.root ?? '') && d.locality === 'LOCAL_ONLY', 'DESTINATION_LOCALITY');
      if (!fixture) need(equal(d.root, path.join(roots[kind][i], p.id)), 'DESTINATION_LOCK');
      outputs.push(d.root);
    });
  }
  outputs.forEach((a, i) => {
    need(!/ghost-island-production|ghost-island-rathena|krm-transactions/i.test(a), 'OUTPUT_PRODUCTION_DENIED');
    for (const b of outputs.slice(i + 1)) need(!equal(a, b) && !within(a, b) && !within(b, a), 'OUTPUT_OVERLAP');
  });
  if (kinds.includes('database')) {
    need(p.database?.host === '127.0.0.1' && p.database.port === 3307, 'DATABASE_SCOPE');
    if (p.database.consistency === 'GLOBAL_LOCK_MAIN_LOG_V1')
      need(JSON.stringify(p.database.schemas) === '["ragnarok","ragnarok_log"]' && !p.database.schema, 'DATABASE_SCOPE');
    else need(!p.database.consistency && p.database.schema === 'ragnarok', 'DATABASE_SCOPE');
  }
  if (kinds.includes('server')) {
    need(Array.isArray(p.serverFiles) && p.serverFiles.length > 0 && p.serverFiles.length <= 100000, 'SERVER_EXACT_FILES');
    const seen = new Set();
    for (const f of p.serverFiles) {
      need(path.isAbsolute(f.path ?? '') && digest.test(f.sha256 ?? '') && Number.isSafeInteger(f.bytes) && f.bytes >= 0, 'SERVER_FILE');
      need(!/(?:^|[\\/])(?:node_modules|backups?|staging|predecessor-evidence|krm-transactions|worktrees|\.tmp[^\\/]*)(?:[\\/]|$)/i.test(f.path), 'SERVER_EXCLUDED_PATH');
      need(!seen.has(f.path.toLowerCase()), 'SERVER_DUPLICATE'); seen.add(f.path.toLowerCase());
      need(['runtime', 'configuration', 'private_assets', 'release_receipt'].includes(f.category), 'SERVER_CATEGORY');
    }
    for (const c of ['runtime', 'configuration', 'private_assets', 'release_receipt']) need(p.serverFiles.some(f => f.category === c), 'SERVER_REQUIRED_CATEGORY');
  }
  return kinds;
}
export async function hashFile(p) {
  const h = createHash('sha256'); for await (const b of createReadStream(p)) h.update(b); return h.digest('hex');
}
async function noLinks(p, absent = false) {
  let cursor = path.resolve(p);
  for (;;) {
    try { need(!(await fs.lstat(cursor)).isSymbolicLink(), 'REPARSE_DENIED'); }
    catch (e) { if (!(absent && e.code === 'ENOENT')) throw e; }
    const parent = path.dirname(cursor); if (parent === cursor) return; cursor = parent;
  }
}
async function fresh(p) {
  await noLinks(p, true);
  try { await fs.lstat(p); throw Error('OUTPUT_EXISTS'); } catch (e) { if (e.code !== 'ENOENT') throw e; }
}
export async function repositoryManifest(root, maxBytes) {
  const files = [], dirs = [root]; let bytes = 0, entries = 0;
  await noLinks(root);
  while (dirs.length) {
    const dir = dirs.pop();
    for (const entry of await fs.readdir(dir, { withFileTypes: true })) {
      const full = path.join(dir, entry.name);
      const rel = path.relative(root, full).replaceAll('\\', '/');
      need(++entries <= 100000, 'REPOSITORY_FILE_LIMIT'); await noLinks(full);
      if (entry.isDirectory()) { dirs.push(full); continue; }
      const s = await fs.lstat(full); need(s.isFile() && s.nlink === 1, 'REPOSITORY_SPECIAL_FILE');
      need(!rel.startsWith('locks/'), 'REPOSITORY_ACTIVE_LOCK');
      bytes += s.size; need(bytes <= maxBytes, 'ARTIFACT_BUDGET_EXCEEDED');
      files.push({ path: rel, bytes: s.size, sha256: await hashFile(full) });
    }
  }
  files.sort((a, b) => a.path.localeCompare(b.path, 'en'));
  need(files.length > 0 && files.some(f => f.path === 'config'), 'REPOSITORY_EMPTY');
  return { files, bytes, sha256: sha(JSON.stringify(files)) };
}
async function verifySources(files) {
  for (const f of files) {
    await noLinks(f.path); const s = await fs.lstat(f.path);
    need(s.isFile() && s.nlink === 1 && s.size === f.bytes && await hashFile(f.path) === f.sha256, 'SERVER_SOURCE_DRIFT');
  }
}
async function distribute(repo, manifest, root) {
  const startedAt = new Date().toISOString();
  await fresh(root); await fs.mkdir(root); const out = path.join(root, 'repository'); await fs.mkdir(out);
  for (const f of manifest.files) {
    const dest = path.join(out, f.path); need(within(out, dest), 'REPOSITORY_PATH_ESCAPE');
    await fs.mkdir(path.dirname(dest), { recursive: true });
    await fs.copyFile(path.join(repo, f.path), dest, constants.COPYFILE_EXCL);
  }
  const actual = await repositoryManifest(out, manifest.bytes);
  need(actual.sha256 === manifest.sha256, 'DESTINATION_HASH_MISMATCH');
  return { root, locality: 'LOCAL_ONLY', status: 'HASH_VERIFIED', sha256: actual.sha256,
    bytes: actual.bytes, startedAt, completedAt: new Date().toISOString() };
}
async function sampledBytes(sql, repo) {
  let dumpBytes = 0, artifactBytes = 0, entries = 0; const dirs = [repo];
  try { await noLinks(sql); const s = await fs.lstat(sql); need(s.isFile() && s.nlink === 1, 'SQL_SPECIAL_FILE'); dumpBytes = s.size; }
  catch (e) { if (e.code !== 'ENOENT') throw e; }
  while (dirs.length) {
    const dir = dirs.pop(); let list;
    try { await noLinks(dir); list = await fs.readdir(dir, { withFileTypes: true }); }
    catch (e) { if (e.code === 'ENOENT') continue; throw e; }
    for (const f of list) {
      need(++entries <= 100000, 'REPOSITORY_FILE_LIMIT'); const full = path.join(dir, f.name); await noLinks(full);
      if (f.isDirectory()) dirs.push(full);
      else { const s = await fs.lstat(full); need(s.isFile() && s.nlink === 1, 'REPOSITORY_SPECIAL_FILE'); artifactBytes += s.size; }
    }
  }
  return { dumpBytes, artifactBytes };
}

export async function runBackup(p, { execute = false, ack, tools = nativeTools(p) } = {}) {
  const fixture = tools.kind === 'FILE_FIXTURE_ONLY', kinds = validatePlan(p, { fixture });
  const report = { schema: 'backup-run-v1', id: p.id, mode: execute ? 'EXECUTE' : 'DRY_RUN',
    evidenceClass: fixture ? 'FILE_FIXTURE_ONLY' : 'NATIVE_TOOLS', sourceSha: p.sourceSha,
    status: 'DRY_RUN', startedAt: new Date().toISOString(), completedAt: null, error: null,
    backup: 'NOT_RUN', restore: 'NOT_VERIFIED', retention: 'OFF', offsite: false,
    consistency: 'NOT_MEASURED', artifacts: [], cleanup: 'NOT_NEEDED',
    targets: kinds.flatMap(kind => p.destinations[kind].map(d => ({ kind, root: d.root,
      locality: 'LOCAL_ONLY', status: 'NOT_RUN', bytes: null, sha256: null, startedAt: null, completedAt: null }))),
    capabilities: { nativeBackup: false, databaseRestore: false, persistentJobStatus: false } };
  if (!execute) return report;
  need(ack === 'PC9_BACKUP_EXECUTE_V1', 'EXPLICIT_EXECUTION_ACK_REQUIRED');
  await tools.admit(); // Dependencies/capacity before writes and before DB connection.
  const globalLock = kinds.includes('database') && p.database.consistency === 'GLOBAL_LOCK_MAIN_LOG_V1';
  if (globalLock) requireLockAdmission(p, tools);
  await fresh(p.stageRoot);
  for (const kind of kinds) for (const d of p.destinations[kind]) await fresh(d.root);
  await fs.mkdir(p.stageRoot);
  const sql = path.join(p.stageRoot, 'database.sql'); let successful = false, safeCleanup = true;
  const controlled = (phase, start, repo) => controlBackupChild({ phase, start,
    sampleBytes: () => sampledBytes(sql, repo), readOwnedSession: tools.readOwnedSession,
    principal: p.lockAdmission.principal, maxDumpBytes: p.maxDumpBytes, maxArtifactBytes: p.maxArtifactBytes,
    now: tools.now, wait: tools.wait });
  try {
    await tools.protectStage(p.stageRoot);
    for (const kind of kinds) {
      const repo = path.join(p.stageRoot, kind + '-repository'); let metadata = null, payload = null;
      if (kind === 'database') {
        metadata = await tools.metadata();
        if (globalLock) {
          need(JSON.stringify(metadata.schemas) === '["ragnarok","ragnarok_log"]' && metadata.tableCount > 0 &&
            metadata.engines.length > 0 && metadata.engines.every(e => ['InnoDB', 'MyISAM'].includes(e)), 'MAIN_LOG_METADATA_REQUIRED');
          await fresh(sql);
          const result = await controlled('DUMP_GLOBAL_LOCK', () => tools.startDump(sql), repo);
          report.lockControl = result.receipt;
        } else {
          need(metadata.tableCount > 0 && metadata.engines.length === 1 && metadata.engines[0] === 'InnoDB', 'NON_TRANSACTIONAL_OR_UNKNOWN_ENGINE');
          await tools.dump(sql);
        }
        const s = await fs.lstat(sql);
        need(s.isFile() && s.size > 0 && s.size <= p.maxDumpBytes, 'DUMP_SIZE');
        payload = { bytes: s.size, sha256: await hashFile(sql) };
        report.consistency = globalLock ? 'FILE_FIXTURE_GLOBAL_LOCK_CONTRACT_ONLY' : 'INNODB_SNAPSHOT_DDL_NOT_VERIFIED';
      } else await verifySources(p.serverFiles);
      const files = kind === 'database' ? [sql] : p.serverFiles.map(f => f.path);
      const sealed = globalLock && kind === 'database' ? await controlled('SEAL_REPOSITORY', () => tools.startSeal(repo, files), repo) : null;
      if (sealed) report.repositoryControl = sealed.receipt;
      const snapshotId = sealed ? sealed.value : await tools.seal(repo, files);
      need(digest.test(snapshotId), 'SNAPSHOT_ID');
      if (kind === 'server') await verifySources(p.serverFiles);
      await tools.check(repo);
      const manifest = await repositoryManifest(repo, p.maxArtifactBytes), destinations = [];
      report.artifacts.push({ kind, snapshotId, ...manifest, payload, metadata,
        integrity: fixture ? 'FILE_FIXTURE_ONLY' : 'RESTIC_READ_DATA_PASS',
        consistency: kind === 'database' ? report.consistency : 'EXACT_FILES_HASH_STABLE_COMPLETENESS_UNVERIFIED', destinations });
      for (const d of p.destinations[kind]) {
        const target = report.targets.find(t => t.kind === kind && t.root === d.root);
        target.startedAt = new Date().toISOString(); target.status = 'COPYING';
        try {
          const verified = await distribute(repo, manifest, d.root);
          Object.assign(target, verified); destinations.push(verified);
        } catch (e) { target.status = 'FAILED'; throw e; }
      }
    }
    report.backup = fixture ? 'FILE_FIXTURE_PASS' : 'INTEGRITY_VERIFIED_RESTORE_UNVERIFIED';
    report.status = 'COMPLETED'; report.completedAt = new Date().toISOString(); successful = true;
  } catch (e) {
    report.status = 'FAILED'; report.error = /^[A-Z0-9_]+$/.test(e.message) ? e.message : 'BACKUP_IO_FAILED';
    if (e.controlReceipt) report.failedControl = e.controlReceipt;
    if (e.safeCleanup === false) safeCleanup = false;
  }
  finally {
    try {
      if (!safeCleanup) throw Error('OWNED_PROCESS_OR_SESSION_HOLD');
      await noLinks(p.stageRoot); await fs.rm(sql, { force: true });
      if (successful) { await fs.rm(path.resolve(p.stageRoot), { recursive: true }); report.cleanup = 'OWN_STAGING_REMOVED'; }
      else report.cleanup = 'SQL_REMOVED_ENCRYPTED_PARTIAL_PRESERVED';
    } catch { report.status = 'FAILED'; report.cleanup = 'FAILED_PRIVATE_STAGING_HOLD'; }
  }
  try {
    for (const a of report.artifacts) for (const d of a.destinations)
      await fs.writeFile(path.join(d.root, 'manifest.json'), JSON.stringify(report, null, 2) + '\n', { flag: 'wx' });
  } catch { report.status = 'FAILED'; report.error = 'RECEIPT_WRITE_FAILED'; }
  return report;
}
function command(exe, args, env = process.env) {
  return new Promise((resolve, reject) => {
    const child = spawn(exe, args, { env, shell: false, windowsHide: true, stdio: ['ignore', 'pipe', 'pipe'] });
    let text = '', count = 0, failed = false;
    const timer = setTimeout(() => { failed = true; child.kill(); }, 120000);
    child.stdout.on('data', b => { count += b.length; if (count > 8 * 2**20) { failed = true; child.kill(); } else text += b; });
    child.stderr.on('data', () => {}); // Protected DB/restic output is never printed.
    child.on('error', () => { clearTimeout(timer); reject(Error('TOOL_START_FAILED')); });
    child.on('close', code => { clearTimeout(timer); code === 0 && !failed ? resolve(text) : reject(Error('TOOL_FAILED_OR_TIMEOUT')); });
  });
}
export function dumpArguments(p, out, user) {
  if (p.database.consistency === 'GLOBAL_LOCK_MAIN_LOG_V1') {
    need(JSON.stringify(p.database.schemas) === '["ragnarok","ragnarok_log"]', 'DATABASE_SCOPE');
    return ['--no-defaults', '--ssl=OFF', '--host=127.0.0.1', '--port=3307', '--protocol=tcp', '--user=' + user,
      '--quick', '--routines', '--events', '--triggers', '--hex-blob', '--max-statement-time=5',
      '--lock-all-tables', '--result-file=' + out, '--databases', ...p.database.schemas];
  }
  return ['--no-defaults', '--host=127.0.0.1', '--port=3307', '--protocol=tcp', '--user=' + user,
    '--single-transaction', '--quick', '--routines', '--events', '--skip-lock-tables',
    '--result-file=' + out, p.database.schema]; // Positional schema; no --databases/CREATE DATABASE.
}
function nativeTools(p) {
  const dbEnv = () => ({ ...process.env, MYSQL_PWD: process.env.GI_MARIADB_PASSWORD });
  const restic = (repo, args) => command(p.tools.restic.path, ['--no-cache', '-r', repo, ...args]);
  return { kind: 'NATIVE_TOOLS',
    async admit() {
      need(process.platform === 'win32', 'WINDOWS_REQUIRED');
      for (const name of ['dump', 'client', 'restic', 'storageGuard']) {
        const t = p.tools?.[name]; need(path.isAbsolute(t?.path ?? '') && digest.test(t.sha256 ?? ''), 'EXACT_TOOL_IDENTITY');
        try { await noLinks(t.path); need(await hashFile(t.path) === t.sha256, 'TOOL_HASH_DRIFT'); }
        catch (e) { if (e.code === 'ENOENT') throw Error(name === 'restic' ? 'RESTIC_MISSING' : 'TOOL_MISSING'); throw e; }
      }
      need(process.env.RESTIC_PASSWORD || process.env.RESTIC_PASSWORD_FILE, 'RESTIC_PASSWORD_MISSING');
      if (p.scope !== 'server') need(process.env.GI_MARIADB_USER && process.env.GI_MARIADB_PASSWORD, 'DATABASE_CREDENTIALS_MISSING');
      need(Array.isArray(p.storagePlans) && p.storagePlans.length === 3, 'EXACT_STORAGE_PLANS_REQUIRED');
      for (let i = 0; i < 3; i++) {
        const sp = p.storagePlans[i]; await noLinks(sp);
        const data = JSON.parse(await fs.readFile(sp, 'utf8'));
      need(data.operation === 'backup' && data.scope === 'NON_PRODUCTION' && equal(data.outputRoot,
          ['E:/GhostIsland/Backups', 'D:/GhostIsland/Backups', 'C:/GhostIslandBackups'][i]), 'STORAGE_SCOPE');
        const result = JSON.parse(await command(process.execPath, [p.tools.storageGuard.path, '--plan', sp]));
        need(result.result === 'PASS', 'STORAGE_PREFLIGHT_BLOCKED');
      }
      throw Error('EXECUTION_PACKAGE_PC_REVIEW_REQUIRED'); // No CLI native execution in this source phase.
    },
    protectStage: root => command('icacls.exe', [root, '/inheritance:r', '/grant:r', '*S-1-5-18:(OI)(CI)F', '*S-1-5-32-544:(OI)(CI)F']),
    async metadata() {
      const sql = "SELECT COALESCE(ENGINE,'VIEW'),COUNT(*),COALESCE(SUM(DATA_LENGTH+INDEX_LENGTH),0) FROM information_schema.TABLES WHERE TABLE_SCHEMA='ragnarok' AND TABLE_TYPE='BASE TABLE' GROUP BY ENGINE";
      const out = await command(p.tools.client.path, ['--no-defaults', '--host=127.0.0.1', '--port=3307', '--protocol=tcp',
        '--user=' + process.env.GI_MARIADB_USER, '--batch', '--skip-column-names', '--execute=' + sql], dbEnv());
      const rows = out.trim().split(/\r?\n/).filter(Boolean).map(s => s.split('\t'));
      need(rows.every(r => r.length === 3 && /^\d+$/.test(r[1]) && /^\d+$/.test(r[2])), 'DB_METADATA_INVALID');
      return { engines: rows.map(r => r[0]), tableCount: rows.reduce((s, r) => s + Number(r[1]), 0),
        estimatedBytes: rows.reduce((s, r) => s + Number(r[2]), 0) };
    },
    dump: out => command(p.tools.dump.path, dumpArguments(p, out, process.env.GI_MARIADB_USER), dbEnv()),
    async seal(repo, files) {
      await restic(repo, ['init']); await restic(repo, ['backup', '--tag', p.id, '--', ...files]);
      const snapshots = JSON.parse(await restic(repo, ['snapshots', '--json']));
      need(snapshots.length === 1, 'SNAPSHOT_COUNT'); return snapshots[0].id;
    },
    check: repo => restic(repo, ['check', '--read-data'])
  };
}
if (process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  try {
    const args = process.argv.slice(2);
    need(args[0] === '--plan' && [2, 5].includes(args.length), 'USAGE_PLAN_EXECUTE_ACK');
    need(args.length === 2 || (args[2] === '--execute' && args[3] === '--ack'), 'USAGE_PLAN_EXECUTE_ACK');
    need((await fs.stat(args[1])).size <= 16 * 2**20, 'PLAN_SIZE');
    const p = JSON.parse((await fs.readFile(args[1], 'utf8')).replace(/^\uFEFF/, ''));
    const report = await runBackup(p, { execute: args.length === 5, ack: args[4] });
    console.log(JSON.stringify(report, null, 2)); process.exitCode = report.status === 'FAILED' ? 2 : 0;
  } catch (e) {
    console.log(JSON.stringify({ schema: 'backup-run-v1', status: 'BLOCKED', id: null,
      mode: process.argv.includes('--execute') ? 'EXECUTE' : 'DRY_RUN', evidenceClass: 'NATIVE_TOOLS',
      sourceSha: null, startedAt: new Date().toISOString(), completedAt: null, targets: [], artifacts: [],
      consistency: 'NOT_MEASURED', offsite: false, cleanup: 'NOT_NEEDED',
      capabilities: { nativeBackup: false, databaseRestore: false, persistentJobStatus: false },
      error: /^[A-Z0-9_]+$/.test(e.message) ? e.message : 'BACKUP_INPUT_OR_IO_FAILED',
      backup: 'NOT_RUN', restore: 'NOT_VERIFIED', retention: 'OFF' })); process.exitCode = 2;
  }
}
