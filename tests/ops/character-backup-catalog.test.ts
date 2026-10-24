import { it, expect } from 'vitest';
import { mkdtemp, readFile, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { spawnSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import { runCharacterBackup } from '../../ops/ro-stack/character-backup.mjs';
import { fixture, target } from '../../scripts/lib/character-backup-fixture.mjs';

// DDL/ownership sources: dashboard.mjs web_account_reauth and permanent release
// ledger; voice-message-service.mjs VOICE_SCHEMA_SQL. None are rewindable state.
const excluded = {
  web_account_reauth: { account_id: '10', provider: 'fixture', verified_at: '1' },
  web_character_releases: { char_id: '101', account_id: '10', char_name: 'A', previous_char_num: '0', released_char_num: '64' },
  web_social_blocks: { account_id: '10', blocked_char_id: '102' },
  web_social_voice: { voice_id: 'voice', account_id: '10', char_id: '101' },
  web_voice_reports: { voice_id: 'voice', reporter_account_id: '10', reporter_char_id: '101', sender_char_id: '102' },
};

const table = (name: string, columns = ['char_id'], engine = 'InnoDB') => ({
  name, engine, columns: columns.map(name => ({ name, type: 'int', extra: '' })),
  indexes: columns.map(name => [name]), unique: [],
});
const metadata = () => ({ tables: [table('char'), table('inventory'), table('cart_inventory'),
  ...Object.entries(excluded).map(([name, row]) => table(name, Object.keys(row)))], triggers: [], foreign: [] });
const dataUrl = (source: string) => 'data:text/javascript;base64,' + Buffer.from(source).toString('base64');
const driver = dataUrl(`
const catalog = JSON.parse(process.env.CATALOG_FIXTURE);
const queries = [];
export default { async createConnection() { return {
  async query(sql) {
    if (!/^SELECT .* FROM information_schema\\./.test(sql)) throw Error('NON_METADATA_SQL');
    queries.push(sql);
    if (sql.includes('information_schema.TABLES')) return [catalog.tables.map(t => [t.name,t.engine,'BASE TABLE'])];
    if (sql.includes('information_schema.COLUMNS')) return [catalog.tables.flatMap(t => t.columns.map(c => [t.name,c.name,c.type,c.extra,null,'NO',null]))];
    if (sql.includes('information_schema.STATISTICS')) return [catalog.tables.flatMap(t => t.indexes.map((i,n) => [t.name,'ix'+n,i[0],null,'1']))];
    return [[]];
  },
  destroy() { console.error(JSON.stringify({queries})); }
}; } };
`);
const hook = dataUrl(`import {registerHooks} from 'node:module';
registerHooks({resolve(specifier, context, next) {
  return specifier === 'mysql2/promise' ? {url: ${JSON.stringify(driver)}, shortCircuit: true} : next(specifier, context);
}});`);
const cli = (catalog = metadata(), extra: string[] = []) => {
  const env = { ...process.env, RO_DB_PASSWORD: 'fixture-only', CATALOG_FIXTURE: JSON.stringify(catalog) };
  delete env.NODE_TEST_CONTEXT;
  return spawnSync(process.execPath, ['--max-old-space-size=512', '--import', hook,
    fileURLToPath(new URL('../../ops/ro-stack/character-backup.mjs', import.meta.url)), '--check-catalog',
    '--host=fixture.invalid', '--port=1', '--database=fixture', '--user=fixture', ...extra],
  { env, encoding: 'utf8', windowsHide: true, timeout: 10000 });
};

it('check-catalog CLI classifies every table using metadata SELECTs only, without identity or files', () => {
  const result = cli();
  expect(result.status, result.stderr).toBe(0);
  const report = JSON.parse(result.stdout);
  expect(report.status).toBe('CATALOG_OK');
  expect(report.unknownScope).toEqual([]);
  expect(report.engineMismatches).toEqual([]);
  expect(report.issues).toEqual([]);
  expect(report.tables).toHaveLength(8);
  for (const name of Object.keys(excluded))
    expect(report.tables.find((t: {name: string}) => t.name === name).classification).toBe('EXCLUDED');
  const audit = JSON.parse(result.stderr);
  expect(audit.queries).toHaveLength(5);
  expect(audit.queries.every((q: string) => /^SELECT .* FROM information_schema\./.test(q))).toBe(true);
});

it('source catalog guard scans real runtime and SQL sources without a database', () => {
  const result = spawnSync(process.execPath, ['--max-old-space-size=512',
    fileURLToPath(new URL('../../scripts/check-character-backup-catalog.mjs', import.meta.url))],
  { encoding: 'utf8', windowsHide: true, timeout: 15000 });
  expect(result.status, result.stderr).toBe(0);
  const report = JSON.parse(result.stdout);
  expect(report.unknownScope).toEqual([]);
  expect(report.issues).toEqual([]);
  for (const name of Object.keys(excluded)) expect(report.tables.map((t: {name: string}) => t.name)).toContain(name);
});

it('five Web auth/social/safety tables neither block backup nor rewind on restore', async () => {
  const f = fixture();
  const dir = await mkdtemp(join(tmpdir(), 'charbackup-catalog-'));
  try {
    for (const [name, row] of Object.entries(excluded))
      f.add(name, [row], [Object.keys(row)[0]]);
    const file = join(dir, 'before.json');
    const options = { db: f.db, target, charId: 101, accountId: 10, file };
    const backup = await runCharacterBackup({ ...options, action: 'backup' });
    const saved = JSON.parse(await readFile(file, 'utf8'));
    for (const name of Object.keys(excluded)) {
      expect(saved.rows).not.toHaveProperty(name);
      const column = Object.keys(excluded[name as keyof typeof excluded])[0];
      f.sql.exec(`UPDATE ${name} SET ${column}='changed'`);
    }
    f.sql.exec("UPDATE skill SET lv='5' WHERE char_id='101'");
    const result = await runCharacterBackup({ ...options, action: 'restore', expectedSha256: backup.sha256, preimage: join(dir, 'preimage.json') });
    expect(result.status).toBe('RESTORED');
    expect(f.all('skill')[0].lv).toBe('2');
    for (const name of Object.keys(excluded)) {
      const column = Object.keys(excluded[name as keyof typeof excluded])[0];
      expect(f.all(name)[0][column]).toBe('changed');
      expect(f.queries.some(q => q.sql.includes('`' + name + '`'))).toBe(false);
    }
  } finally { f.close(); await rm(dir, { recursive: true, force: true }); }
});
