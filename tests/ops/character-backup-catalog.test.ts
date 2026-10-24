import { it, expect } from 'vitest';
import { mkdtemp, readFile, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { spawnSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import { freemem } from 'node:os';
import { checkSchemaSources } from '../../scripts/check-character-backup-catalog.mjs';
import { inspectCharacterCatalog, runCharacterBackup } from '../../ops/ro-stack/character-backup.mjs';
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
    if (sql.includes('information_schema.TABLES')) return [catalog.tables.map(t => [t.name,t.engine,t.tableType ?? 'BASE TABLE'])];
    if (sql.includes('information_schema.COLUMNS')) return [catalog.tables.flatMap(t => t.columns.map(c => [t.name,c.name,c.type,c.extra,null,'NO',null]))];
    if (sql.includes('information_schema.STATISTICS')) return [catalog.tables.flatMap(t => t.indexes.map((i,n) => [t.name,'ix'+n,i[0],t.prefixUnique ? '4' : null,t.prefixUnique ? '0' : '1']))];
    return [[]];
  },
  destroy() { console.error(JSON.stringify({queries})); }
}; } };
`);
const hook = dataUrl(`import {registerHooks} from 'node:module';
registerHooks({resolve(specifier, context, next) {
  return specifier === 'mysql2/promise' ? {url: ${JSON.stringify(driver)}, shortCircuit: true} : next(specifier, context);
}});`);
const mutationHook = (from: string, to: string) => dataUrl(`import {registerHooks} from 'node:module';
registerHooks({load(url, context, next) {
  const loaded = next(url, context);
  if (!url.endsWith('/ops/ro-stack/character-backup.mjs')) return loaded;
  const source = String(loaded.source).replace(/\\r\\n/g, '\\n');
  const from = ${JSON.stringify(from)};
  if (source.split(from).length !== 2) throw Error('MUTATION_ANCHOR');
  return {...loaded, source: source.replace(from, ${JSON.stringify(to)})};
}});`);
const cli = (catalog = metadata(), extra: string[] = [], mutation?: [string, string]) => {
  const env: NodeJS.ProcessEnv = { ...process.env, RO_DB_PASSWORD: 'fixture-only', CATALOG_FIXTURE: JSON.stringify(catalog) };
  delete env.NODE_TEST_CONTEXT;
  return spawnSync(process.execPath, ['--max-old-space-size=512', '--import', hook,
    ...(mutation ? ['--import', mutationHook(...mutation)] : []),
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

it('catalog reports all unknown tables/columns and required engine mismatches together', () => {
  const catalog = metadata();
  catalog.tables[0].engine = 'MyISAM';
  catalog.tables[1].engine = 'Aria';
  catalog.tables.push(table('future_world', ['id']));
  catalog.tables.find(t => t.name === 'web_voice_reports')!.columns.push({ name: 'unregistered_char_id', type: 'int', extra: '' });
  const result = cli(catalog);
  expect(result.status).toBe(1);
  const report = JSON.parse(result.stdout);
  expect(report.status).toBe('CATALOG_REJECTED');
  expect(report.tables).toHaveLength(9);
  expect(report.unknownScope).toEqual(['web_voice_reports', 'future_world']);
  expect(report.engineMismatches).toEqual([
    { table: 'char', engine: 'MyISAM', required: 'InnoDB' },
    { table: 'inventory', engine: 'Aria', required: 'InnoDB' },
  ]);
  expect(report.issues.map((i: {code: string}) => i.code)).toEqual([
    'TRANSACTIONAL_ENGINE_REQUIRED', 'TRANSACTIONAL_ENGINE_REQUIRED', 'UNKNOWN_SCOPE', 'UNKNOWN_SCOPE',
  ]);
});

it('catalog reports view and prefix-unique hazards without hiding unknowns or engine mismatches', () => {
  const catalog = metadata();
  Object.assign(catalog.tables[0], { engine: 'MyISAM', prefixUnique: true });
  catalog.tables.push({ ...table('new_view', ['id']), tableType: 'VIEW' } as ReturnType<typeof table>);
  const result = cli(catalog);
  expect(result.status).toBe(1);
  expect(result.stdout).not.toBe('');
  const report = JSON.parse(result.stdout);
  expect(report.tables).toHaveLength(9);
  expect(report.unknownScope).toEqual(['new_view']);
  expect(report.engineMismatches).toEqual([{ table: 'char', engine: 'MyISAM', required: 'InnoDB' }]);
  expect(report.issues.map((i: {code: string}) => i.code)).toEqual([
    'SCHEMA_VIEW', 'SCHEMA_PREFIX_UNIQUE', 'TRANSACTIONAL_ENGINE_REQUIRED', 'UNKNOWN_SCOPE',
  ]);
});

it('catalog uses backup engine semantics for account opt-in, value evidence and excluded tables', () => {
  const catalog = metadata();
  catalog.tables.push(table('acc_reg_num', ['account_id'], 'MyISAM'), table('guild_storage', ['guild_id'], 'MyISAM'));
  catalog.tables.find(t => t.name === 'web_account_reauth')!.engine = 'MyISAM';
  const normal = JSON.parse(cli(catalog).stdout);
  const account = JSON.parse(cli(catalog, ['-IncludeAccount']).stdout);
  expect(normal.engineMismatches.map((t: {table: string}) => t.table)).toEqual(['guild_storage']);
  expect(account.engineMismatches.map((t: {table: string}) => t.table)).toEqual(['acc_reg_num', 'guild_storage']);
});

it('catalog still rejects structural hazards without reading character rows', () => {
  for (const [change, code] of [
    [(c: ReturnType<typeof metadata>) => { c.tables = []; }, 'SCHEMA_LIMIT'],
    [(c: ReturnType<typeof metadata>) => { c.tables = c.tables.filter(t => t.name !== 'char'); }, 'SCHEMA_REQUIRED'],
    [(c: ReturnType<typeof metadata>) => { c.tables.push(table('mail_attachments', ['id'])); }, 'SCHEMA_REQUIRED'],
    [(c: ReturnType<typeof metadata>) => { c.tables[1].columns[0].extra = 'STORED GENERATED'; }, 'SCHEMA_GENERATED'],
    [(c: ReturnType<typeof metadata>) => { c.triggers.push('fixture_trigger' as never); }, 'TRIGGER_UNSUPPORTED'],
    [(c: ReturnType<typeof metadata>) => { c.foreign.push({table: 'inventory'} as never); }, 'SCHEMA_FOREIGN_KEY'],
  ] as const) {
    const catalog = metadata(); change(catalog);
    expect(inspectCharacterCatalog(catalog).issues.map((i: {code: string}) => i.code)).toContain(code);
  }
});

it('catalog rejects write/identity flags, credentials, missing targets and mixed modes before connect', () => {
  for (const extra of ['--file=unexpected.json', '--preimage=unexpected.json', '--char-id=101', '--account-id=10', '--password=secret', '--host=duplicate', '--include-account=maybe', 'backup']) {
    const result = cli(metadata(), [extra]);
    expect(result.status).toBe(1);
    expect(result.stdout).toBe('');
    expect(JSON.parse(result.stderr).code).toBe('INPUT_FLAGS');
  }
});

it('source guard recognizes SQL and JS/template DDL, ignores comments, and rejects unregistered additions', () => {
  const report = checkSchemaSources([
    { file: 'new.sql', text: '-- CREATE TABLE ignored (id INT);\nCREATE TABLE `unregistered_sql` (id INT); CREATE TABLE char (char_id INT);' },
    { file: 'runtime.mjs', text: '// CREATE TABLE ignored_js (id INT)\nconst ddl = `create table IF NOT EXISTS unregistered_js (id INT)`; const prose = "CREATE TABLE IF NOT EXISTS or new";' },
    { file: 'dynamic.mjs', text: 'const ddl = `CREATE TABLE ${name} (id INT)`;' },
  ]);
  // Even an ambiguous description starting with CREATE TABLE fails closed.
  expect(report.tables.map((t: {name: string}) => t.name)).toEqual(['unregistered_sql', 'char', 'unregistered_js', 'or']);
  expect(report.unknownScope).toEqual(['unregistered_sql', 'unregistered_js', 'or']);
  expect(report.issues.at(-1)?.code).toBe('DYNAMIC_OR_QUALIFIED_TABLE');
});

it('source guard rejects SELECT/table options, partial concatenation and executable comment DDL', () => {
  for (const text of [
    'CREATE TABLE future_a SELECT 1;', 'CREATE TABLE future_b ENGINE=InnoDB AS SELECT 1;',
    'CREATE TABLE future_c IGNORE SELECT 1;', '/*!50000 CREATE TABLE future_d (id INT) */;',
    '/*M!100100 CREATE TABLE future_e (id INT) */;',
  ]) {
    const report = checkSchemaSources([{ file: 'new.sql', text }]);
    expect(report.issues.length).toBeGreaterThan(0);
    expect(report.unknownScope).toHaveLength(1);
  }
  for (const text of ['const ddl = "CREATE TABLE web_" + name + " (id INT)";', 'const ddl = "CREATE TABLE char" + suffix + " (id INT)";']) {
    const report = checkSchemaSources([{ file: 'new.mjs', text }]);
    expect(report.issues.map((i: {code: string}) => i.code)).toContain('UNRESOLVED_CREATE_TABLE');
  }
});

it('catalog collects invalid identifiers rather than hiding the rest of the catalog', () => {
  const catalog = metadata();
  catalog.tables.push(table('bad-name', ['bad-column']), table('other_unknown', ['id']));
  const result = cli(catalog);
  expect(result.status).toBe(1);
  expect(result.stdout).not.toBe('');
  const report = JSON.parse(result.stdout);
  expect(report.tables).toHaveLength(10);
  expect(report.issues.map((i: {code: string}) => i.code)).toContain('SCHEMA_IDENTIFIER');
  expect(report.unknownScope).toEqual(['bad-name', 'other_unknown']);
});

it('source guard fails closed on split CREATE prefixes and OR REPLACE tables', () => {
  const report = checkSchemaSources([
    { file: 'replace.sql', text: 'CREATE OR REPLACE TABLE replacement_missing (id INT);' },
    { file: 'split.mjs', text: 'const ddl = "CREATE TABLE IF NOT EXISTS " + name + " (id INT)";' },
  ]);
  expect(report.unknownScope).toEqual(['replacement_missing']);
  expect(report.issues.map((i: {code: string}) => i.code)).toEqual(['UNKNOWN_SCOPE', 'UNRESOLVED_CREATE_TABLE']);
});

for (const name of Object.keys(excluded)) it(`mutation: removing ${name} rejects both CLI and source guard`, () => {
  expect(freemem()).toBeGreaterThanOrEqual(4 * 2 ** 30);
  const mutation: [string, string] = [' ' + name + ' ', ' '];
  const result = cli(metadata(), [], mutation);
  expect(result.status).toBe(1);
  expect(JSON.parse(result.stdout).unknownScope).toContain(name);
  const sourceResult = spawnSync(process.execPath, ['--max-old-space-size=512', '--import', mutationHook(...mutation),
    fileURLToPath(new URL('../../scripts/check-character-backup-catalog.mjs', import.meta.url))],
  { encoding: 'utf8', windowsHide: true, timeout: 15000 });
  expect(sourceResult.status).toBe(1);
  expect(JSON.parse(sourceResult.stdout).unknownScope).toContain(name);
  expect(freemem()).toBeGreaterThanOrEqual(3 * 2 ** 30);
});

for (const [name, column] of [['web_character_releases', 'released_char_num'], ['web_social_blocks', 'blocked_char_id'], ['web_social_voice', 'char_id'], ['web_voice_reports', 'sender_char_id']])
  it(`mutation: missing ${name} character-column declaration rejects check-catalog`, () => {
    const declaration = name + ': [';
    const result = cli(metadata(), [], [declaration, name + '_unregistered: [']);
    expect(result.status).toBe(1);
    expect(JSON.parse(result.stdout).unknownScope).toContain(name);
    const catalog = metadata();
    catalog.tables.find(t => t.name === name)!.columns.push({ name: 'new_' + column, type: 'int', extra: '' });
    expect(inspectCharacterCatalog(catalog).unknownScope).toContain(name);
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
