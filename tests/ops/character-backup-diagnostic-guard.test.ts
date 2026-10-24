import { it, expect } from 'vitest';
import { mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { mkdtemp, rm, writeFile } from 'node:fs/promises';
import { createHash } from 'node:crypto';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { spawnSync } from 'node:child_process';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { parseArgs, runCharacterBackup } from '../../ops/ro-stack/character-backup.mjs';
import { fixture, target } from '../../scripts/lib/character-backup-fixture.mjs';

it('restore CLI accepts its required SHA-256 flag without accepting unknown numeric flags', () => {
  const flags = ['restore', '--host=fixture.invalid', '--port=1', '--database=fixture', '--user=fixture',
    '--char-id=101', '--account-id=10', '--file=before.json', '--preimage=preimage.json', '--expected-sha256=' + 'a'.repeat(64)];
  expect(parseArgs(flags).expectedSha256).toBe('a'.repeat(64));
  expect(() => parseArgs([...flags, '--unknown256=value'])).toThrow('INPUT_FLAGS');
});

// Diagnostic metadata collection is the catalog preflight only. Backup and restore
// refuse diagnostic:true before any row read (rAthena char_delete returns before DELETE).
it('backup and restore reject diagnostic:true before any row read', async () => {
  const f = fixture();
  const dir = await mkdtemp(join(tmpdir(), 'charbackup-diag-'));
  f.db.transaction = async (fn: () => Promise<unknown>) => fn();
  try {
    const file = join(dir, 'before.json');
    const bytes = JSON.stringify({ format: 'offline-character-rows-v3', target, charId: 101, accountId: 10, includeAccount: false });
    await writeFile(file, bytes);
    const options = { db: f.db, target, charId: 101, accountId: 10, file, diagnostic: true };
    await expect(runCharacterBackup({ ...options, action: 'backup' })).rejects.toThrow('DIAGNOSTIC_FORBIDDEN');
    await expect(runCharacterBackup({
      ...options, action: 'restore', expectedSha256: createHash('sha256').update(bytes).digest('hex'), preimage: join(dir, 'preimage.json'),
    })).rejects.toThrow('DIAGNOSTIC_FORBIDDEN');
    expect(f.queries).toEqual([]);
  } finally { f.close(); await rm(dir, { recursive: true, force: true }); }
});

for (const action of ['backup', 'restore']) {
  it(`${action} explicitly requests fail-fast inspection`, async () => {
    const f = fixture();
    const dir = await mkdtemp(join(tmpdir(), 'charbackup-failfast-'));
    try {
      const file = join(dir, 'before.json');
      const options = { db: f.db, target, charId: 101, accountId: 10, file };
      const backup = await runCharacterBackup({ ...options, action: 'backup' });
      const inspect = f.db.inspect.bind(f.db);
      let calls = 0;
      f.db.inspect = async (options: { diagnostic?: boolean }) => {
        expect(options).toEqual({ diagnostic: false });
        calls += 1;
        return inspect(options);
      };
      const result = await runCharacterBackup({ ...options, action,
        file: action === 'backup' ? join(dir, 'next.json') : file,
        expectedSha256: backup.sha256, preimage: join(dir, 'preimage.json') });
      expect(result.status).toBe(action === 'backup' ? 'BACKED_UP' : 'RESTORED');
      expect(calls).toBe(action === 'backup' ? 1 : 2);
    } finally { f.close(); await rm(dir, { recursive: true, force: true }); }
  });

  for (const metadataIssues of [[], [{ code: 'SCHEMA_VIEW' }]]) {
    it(`${action} rejects an adapter ignoring diagnostic:false (issues=${metadataIssues.length}) before row reads`, async () => {
      const f = fixture();
      const dir = await mkdtemp(join(tmpdir(), 'charbackup-ignored-'));
      try {
        const file = join(dir, 'before.json');
        const options = { db: f.db, target, charId: 101, accountId: 10, file };
        const backup = await runCharacterBackup({ ...options, action: 'backup' });
        f.queries.length = 0;
        f.db.transaction = async (fn: () => Promise<unknown>) => fn();
        f.db.inspect = async () => ({ ...structuredClone(f.catalog), metadataIssues });
        await expect(runCharacterBackup({ ...options, action,
          file: action === 'backup' ? join(dir, 'next.json') : file,
          expectedSha256: backup.sha256, preimage: join(dir, 'preimage.json') }))
          .rejects.toThrow('DIAGNOSTIC_FORBIDDEN');
        expect(f.queries).toEqual([]);
      } finally { f.close(); await rm(dir, { recursive: true, force: true }); }
    });
  }
}

it('restore rejects diagnostic collection at the final inspection and rolls back', async () => {
  const f = fixture();
  const dir = await mkdtemp(join(tmpdir(), 'charbackup-final-'));
  try {
    const file = join(dir, 'before.json');
    const options = { db: f.db, target, charId: 101, accountId: 10, file };
    const backup = await runCharacterBackup({ ...options, action: 'backup' });
    f.sql.exec("UPDATE skill SET lv='5' WHERE char_id='101'");
    let calls = 0;
    f.db.inspect = async () => (++calls === 1 ? structuredClone(f.catalog) : { ...structuredClone(f.catalog), metadataIssues: [] });
    await expect(runCharacterBackup({ ...options, action: 'restore', expectedSha256: backup.sha256,
      preimage: join(dir, 'preimage.json') })).rejects.toThrow('DIAGNOSTIC_FORBIDDEN');
    expect(calls).toBe(2);
    expect(f.all('skill')[0].lv).toBe('5');
    expect(f.queries.at(-1)?.sql).toBe('ROLLBACK');
  } finally { f.close(); await rm(dir, { recursive: true, force: true }); }
});

// Node registers --import before the module loads, so the in-memory edit is what backup runs.
// Removing both `options.diagnostic === true` assertions lets the row read start.
const hook = `import {registerHooks} from 'node:module';
registerHooks({load(url, context, next) {
  const loaded = next(url, context);
  if (!String(url).split(String.fromCharCode(92)).join('/').endsWith('/ops/ro-stack/character-backup.mjs')) return loaded;
  const source = String(loaded.source).split(String.fromCharCode(13, 10)).join(String.fromCharCode(10));
  const needle = "if (options.diagnostic === true) fail('DIAGNOSTIC_FORBIDDEN');";
  if (source.split(needle).length !== 3) throw Error('MUTATION_ANCHOR_' + (source.split(needle).length - 1));
  return {...loaded, source: source.split(needle).join('')};
}});`;
const child = `
import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { runCharacterBackup } from './ops/ro-stack/character-backup.mjs';
const target = { host: 'fixture.invalid', port: 1, database: 'fixture', user: 'fixture' };
const dir = await mkdtemp(join(tmpdir(), 'charbackup-diag-mut-'));
let queries = 0;
const db = { inspect: async () => { queries += 1; return { tables: [] }; }, transaction: async (fn) => fn() };
try {
  await runCharacterBackup({ db, target, charId: 101, accountId: 10, file: join(dir, 'before.json'), action: 'backup', diagnostic: true });
  console.log(JSON.stringify({ code: null, queries }));
} catch (error) {
  console.log(JSON.stringify({ code: error.message, queries }));
} finally { await rm(dir, { recursive: true, force: true }); }
`;

it('backup no longer rejects diagnostic:true once both entry assertions are removed', () => {
  const cwd = fileURLToPath(new URL('../..', import.meta.url));
  const dir = mkdtempSync(join(tmpdir(), 'charbackup-hook-'));
  const hookFile = join(dir, 'hook.mjs');
  writeFileSync(hookFile, hook);
  try {
    const plain = spawnSync(process.execPath, ['--max-old-space-size=512', '--eval', child],
      { encoding: 'utf8', windowsHide: true, timeout: 10000, cwd });
    const mutated = spawnSync(process.execPath, ['--max-old-space-size=512', '--import', pathToFileURL(hookFile).href, '--eval', child],
      { encoding: 'utf8', windowsHide: true, timeout: 10000, cwd });
    expect(plain.status, plain.stderr).toBe(0);
    expect(JSON.parse(plain.stdout)).toEqual({ code: 'DIAGNOSTIC_FORBIDDEN', queries: 0 });
    expect(mutated.status, mutated.stderr).toBe(0);
    const body = JSON.parse(mutated.stdout);
    expect(body.code).not.toBe('DIAGNOSTIC_FORBIDDEN');
    expect(body.queries).toBeGreaterThan(0);
  } finally { rmSync(dir, { recursive: true, force: true }); }
}, 20000);

const dataUrl = (source: string) => 'data:text/javascript;base64,' + Buffer.from(source).toString('base64');
const driver = dataUrl(`
const queries = [];
export default { async createConnection() { return {
  async query(sql) {
    queries.push(sql);
    if (sql.startsWith('SET ') || ['START TRANSACTION', 'ROLLBACK', 'COMMIT'].includes(sql)) return [[]];
    const names = ['char', 'inventory', 'cart_inventory'];
    if (sql.includes('information_schema.TABLES')) return [names.map(name => [name, 'InnoDB', 'BASE TABLE'])];
    if (sql.includes('information_schema.COLUMNS')) return [names.map(name => [name, 'char_id', 'int', '', null, 'NO', null])];
    if (sql.includes('information_schema.STATISTICS')) return [names.map(name => [name, 'PRIMARY', 'char_id', null, '0'])];
    if (sql.includes('information_schema.')) return [[]];
    throw Error('ROW_READ_STARTED');
  },
  destroy() { console.error('AUDIT:' + JSON.stringify(queries)); }
}; } };
`);
const transportHook = dataUrl(`import {registerHooks} from 'node:module';
registerHooks({resolve(specifier, context, next) {
  return specifier === 'mysql2/promise' ? {url: ${JSON.stringify(driver)}, shortCircuit: true} : next(specifier, context);
}});`);
const diagnosticAdapterHook = dataUrl(`import {registerHooks} from 'node:module';
registerHooks({load(url, context, next) {
  const loaded = next(url, context);
  if (!url.endsWith('/ops/ro-stack/character-backup.mjs')) return loaded;
  const source = String(loaded.source);
  const needle = 'const diagnostic = options.diagnostic === true;';
  if (source.split(needle).length !== 2) throw Error('MUTATION_ANCHOR');
  return {...loaded, source: source.replace(needle, 'const diagnostic = true;')};
}});`);

for (const action of ['backup', 'restore']) it(`${action} real CLI rejects an adapter forcing diagnostic collection before row SQL`, async () => {
  const dir = await mkdtemp(join(tmpdir(), 'charbackup-cli-diag-'));
  try {
    const file = join(dir, 'before.json');
    const bytes = JSON.stringify({ format: 'offline-character-rows-v3', target: { ...target, port: 1 },
      charId: 101, accountId: 10, includeAccount: false });
    await writeFile(file, bytes);
    const env: NodeJS.ProcessEnv = { ...process.env, RO_DB_PASSWORD: 'fixture-only' };
    delete env.NODE_TEST_CONTEXT;
    const args = [fileURLToPath(new URL('../../ops/ro-stack/character-backup.mjs', import.meta.url)), action,
      '--host=fixture.invalid', '--port=1', '--database=fixture', '--user=fixture', '--char-id=101', '--account-id=10',
      '--file=' + (action === 'backup' ? join(dir, 'next.json') : file),
      ...(action === 'restore' ? ['--expected-sha256=' + createHash('sha256').update(bytes).digest('hex'), '--preimage=' + join(dir, 'preimage.json')] : [])];
    for (const diagnostic of [false, true]) {
      const result = spawnSync(process.execPath, ['--max-old-space-size=512', '--import', transportHook,
        ...(diagnostic ? ['--import', diagnosticAdapterHook] : []), ...args],
      { env, encoding: 'utf8', windowsHide: true, timeout: 10000 });
      expect(result.status, result.stderr).toBe(1);
      expect(result.stdout).toBe('');
      const lines = result.stderr.trim().split('\n');
      const error = JSON.parse(lines.find(line => line.startsWith('{'))!);
      const audit = lines.find(line => line.startsWith('AUDIT:'));
      expect(audit, result.stderr).toBeDefined();
      const queries: string[] = JSON.parse(audit!.slice(6));
      if (diagnostic) {
        expect(error.code).toBe('DIAGNOSTIC_FORBIDDEN');
        expect(queries.every(sql => sql.includes('information_schema.') || sql.startsWith('SET ') || ['START TRANSACTION', 'ROLLBACK'].includes(sql))).toBe(true);
        expect(queries).toContain('ROLLBACK');
      } else expect(error.code).not.toBe('DIAGNOSTIC_FORBIDDEN');
    }
  } finally { await rm(dir, { recursive: true, force: true }); }
}, 30000);
