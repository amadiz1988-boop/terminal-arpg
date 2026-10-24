import { it, expect } from 'vitest';
import { mkdtemp, rm, writeFile } from 'node:fs/promises';
import { createHash } from 'node:crypto';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { spawnSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import { runCharacterBackup } from '../../ops/ro-stack/character-backup.mjs';
import { fixture, target } from '../../scripts/lib/character-backup-fixture.mjs';

// Diagnostic metadata collection is the catalog preflight only. Backup and restore
// must keep the fail-fast inspect (rAthena char_delete returns before any DELETE).
type Catalog = { tables: unknown; triggers: unknown; foreign: unknown; metadataIssues?: unknown[] };
const unread = (catalog: Catalog) => async (options?: object) => {
  void options;
  return structuredClone(catalog);
};

it('backup and restore refuse before any row read when inspect ignores diagnostic=false', async () => {
  const f = fixture();
  const dir = await mkdtemp(join(tmpdir(), 'charbackup-diag-'));
  f.db.inspect = unread(f.catalog);
  f.db.transaction = async (fn: () => Promise<unknown>) => fn();
  try {
    const file = join(dir, 'before.json');
    const bytes = JSON.stringify({ format: 'offline-character-rows-v3', target, charId: 101, accountId: 10, includeAccount: false });
    await writeFile(file, bytes);
    const options = { db: f.db, target, charId: 101, accountId: 10, file };
    await expect(runCharacterBackup({ ...options, action: 'backup' })).rejects.toThrow('DIAGNOSTIC_FORBIDDEN');
    await expect(runCharacterBackup({
      ...options, action: 'restore', expectedSha256: createHash('sha256').update(bytes).digest('hex'), preimage: join(dir, 'preimage.json'),
    })).rejects.toThrow('DIAGNOSTIC_FORBIDDEN');
    expect(f.queries).toEqual([]);
  } finally { f.close(); await rm(dir, { recursive: true, force: true }); }
});

const dataUrl = (source: string) => 'data:text/javascript;base64,' + Buffer.from(source).toString('base64');
const driver = dataUrl(`
const catalog = JSON.parse(process.env.CATALOG_FIXTURE);
export default { async createConnection() { return {
  async query(sql) {
    if (sql.startsWith('SET ') || sql === 'START TRANSACTION' || sql === 'COMMIT' || sql === 'ROLLBACK') return [[]];
    if (!sql.includes('information_schema.')) return [[]];
    if (sql.includes('information_schema.TABLES')) return [catalog.tables.map(t => [t.name, t.engine, 'BASE TABLE'])];
    if (sql.includes('information_schema.COLUMNS')) return [catalog.tables.flatMap(t => t.columns.map(c => [t.name, c.name, c.type, c.extra, null, 'NO', null]))];
    if (sql.includes('information_schema.STATISTICS')) return [catalog.tables.flatMap(t => t.indexes.map((i, n) => [t.name, 'ix' + n, i[0], null, '1']))];
    return [[]];
  },
  destroy() {}
}; } };
`);
const hook = dataUrl(`import {registerHooks} from 'node:module';
registerHooks({resolve(specifier, context, next) {
  return specifier === 'mysql2/promise' ? {url: ${JSON.stringify(driver)}, shortCircuit: true} : next(specifier, context);
}});`);

const flags = ['--host=fixture.invalid', '--port=1', '--database=fixture', '--user=fixture',
  '--char-id=101', '--account-id=10'];

it('backup and restore CLI refuse before a metadata query when the diagnostic read is removed', () => {
  const mutation = dataUrl(`import {registerHooks} from 'node:module';
registerHooks({load(url, context, next) {
  const loaded = next(url, context);
  const path = String(url).split(String.fromCharCode(92)).join('/');
  if (!path.endsWith('/ops/ro-stack/character-backup.mjs')) return loaded;
  const source = String(loaded.source).split(String.fromCharCode(13, 10)).join(String.fromCharCode(10));
  const needle = 'seen = false;';
  if (source.split(needle).length !== 2) throw Error('MUTATION_ANCHOR_' + source.split(needle).length);
  return {...loaded, source: source.replace(needle, '')};
}});`);
  const catalog = { tables: ['char', 'inventory', 'cart_inventory'].map(name => ({
    name, engine: 'InnoDB', columns: [{ name: 'char_id', type: 'int', extra: '' }], indexes: [['char_id']],
  })) };
  const env: NodeJS.ProcessEnv = { ...process.env, RO_DB_PASSWORD: 'fixture-only', CATALOG_FIXTURE: JSON.stringify(catalog) };
  delete env.NODE_TEST_CONTEXT;
  const plain = spawnSync(process.execPath, ['--max-old-space-size=512', '--import', hook,
    fileURLToPath(new URL('../../ops/ro-stack/character-backup.mjs', import.meta.url)), 'backup', ...flags, '--file=unused.json'],
  { env, encoding: 'utf8', windowsHide: true, timeout: 10000 });
  expect(JSON.parse(plain.stderr).code, 'unmutated').not.toBe('DIAGNOSTIC_FORBIDDEN');
  const result = spawnSync(process.execPath, ['--max-old-space-size=512', '--import', hook, '--import', mutation,
    fileURLToPath(new URL('../../ops/ro-stack/character-backup.mjs', import.meta.url)), 'backup', ...flags, '--file=unused.json'],
  { env, encoding: 'utf8', windowsHide: true, timeout: 10000 });
  expect(result.status, result.stderr).toBe(1);
  expect(result.stdout).toBe('');
  expect(JSON.parse(result.stderr).code).toBe('DIAGNOSTIC_FORBIDDEN');
});
