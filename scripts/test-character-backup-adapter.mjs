import assert from 'node:assert/strict';
import { test } from 'node:test';
import { mysqlAdapter, parseArgs, scopes } from '../ops/ro-stack/character-backup.mjs';
const hex = n => Buffer.from(String(n)).toString('hex').toUpperCase();
const row = o => Object.fromEntries(Object.entries(o).map(([k, v]) => [k, hex(v)]));
function petFixture() {
  const data = { char: [row({ char_id: 101, homun_id: 8 })], inventory: [row({ char_id: 101, card0: 256, card1: 9, card2: 0 })],
    cart_inventory: [], web_account_flags: [], storage: [], pet: [row({ pet_id: 9, char_id: 0, account_id: 10 })],
    homunculus: [row({ homun_id: 8, char_id: 101 })] };
  const catalog = { tables: Object.entries(data).map(([name, rows]) => ({ name, engine: 'InnoDB',
    columns: Object.keys(rows[0] ?? {}).map(name => ({ name, type: 'int', extra: '' })), unique: [] })), triggers: [], foreign: [] };
  return { data, catalog };
}
test('pet egg shared with account storage is not exclusively character owned', () => {
  const { data, catalog } = petFixture();
  data.storage.push(row({ account_id: 10, card0: 256, card1: 9, card2: 0 }));
  assert.throws(() => scopes(catalog, data, 101, 10), /SCOPE_PET_SHARED/);
});
test('homunculus link cannot point to neighbor-owned entity', () => {
  const { data, catalog } = petFixture(); data.homunculus[0].char_id = hex(102);
  assert.throws(() => scopes(catalog, data, 101, 10), /SCOPE_COMPANION/);
});
test('cross-database incoming FK rejected even if target mail names match', () => {
  const { data, catalog } = petFixture();
  catalog.foreign.push({ database: 'other', table: 'mail_attachments', column: 'id', parentDatabase: 'target', parent: 'mail', parentColumn: 'id' });
  assert.throws(() => scopes(catalog, data, 101, 10), /FOREIGN_KEY/);
});
test('real adapter locks every catalog table and unlocks on exception; pins UTC and strict mode', async () => {
  const queries = [];
  const db = mysqlAdapter({ async query(sql) { queries.push(sql); return [[]]; } });
  const { catalog } = petFixture(); db.inspect = async () => catalog;
  await assert.rejects(db.locked(async () => { throw new Error('fixture failure'); }), /fixture failure/);
  const lock = queries.find(q => q.startsWith('LOCK TABLES'));
  for (const t of catalog.tables) assert.ok(lock.includes(`\`${t.name}\` WRITE`));
  assert.ok(queries.includes("SET SESSION time_zone='+00:00'"));
  assert.ok(queries.includes("SET SESSION sql_mode='STRICT_ALL_TABLES,NO_AUTO_VALUE_ON_ZERO'"));
  assert.equal(queries.at(-1), 'UNLOCK TABLES');
});
test('real adapter mail FK order and NULL roundtrip bind values without executing input SQL', async () => {
  const queries = [];
  const db = mysqlAdapter({ async query(sql, args) { queries.push({ sql, args }); return [[]]; } });
  await db.replace({ mail: [{ dest_id: [hex(101)] }], mail_attachments: [{ id: [hex(5)] }] },
    { mail: [row({ id: 5, dest_id: 101 })], mail_attachments: [{ id: hex(5), index: hex(0), value: null }] });
  assert.match(queries[0].sql, /DELETE FROM `mail_attachments`/);
  assert.match(queries[1].sql, /DELETE FROM `mail`/);
  assert.match(queries[2].sql, /INSERT INTO `mail`/);
  assert.match(queries[3].sql, /INSERT INTO `mail_attachments`/);
  assert.ok(queries[3].args.includes(null));
});
test('real adapter bounds scan and rejects excess per-table rows', async () => {
  const db = mysqlAdapter({ async query(sql) {
    assert.match(sql, /LIMIT 20001$/); return [Array.from({ length: 20001 }, () => [hex(1)])];
  } });
  await assert.rejects(db.scan({ tables: [{ name: 'char', columns: [{ name: 'char_id' }] }] }), /LIMIT/);
});
test('adapter hex encodes numeric text bytes, binary, dates and NULL rather than numeric base16', async () => {
  const raw = [0, 10, Buffer.from([0, 255]), '2026-10-23 12:34:56', null];
  const names = ['online', 'char_id', 'data', 'created_at', 'optional'];
  const db = mysqlAdapter({ async query(sql) {
    assert.equal(sql, 'SELECT ' + names.map(name => `HEX(CAST(\`${name}\` AS BINARY))`).join(',') + ' FROM `char` LIMIT 20001');
    return [[raw.map(value => value === null ? null : Buffer.from(Buffer.isBuffer(value) ? value : String(value)).toString('hex').toUpperCase())]];
  }});
  const data = await db.scan({tables: [{name: 'char', columns: names.map(name => ({name}))}]});
  assert.deepEqual(data.char[0], {online: '30', char_id: '3130', data: '00FF', created_at: hex(raw[3]), optional: null});
});
test('positive CLI parse explicitly pins every target/identity; no credential flag', () => {
  const args = ['backup', '--host=fixture.invalid', '--port=3307', '--database=fixture', '--user=fixture',
    '--char-id=101', '--account-id=10', '--file=fixture.json', '--confirm-writers-stopped=true'];
  assert.equal(parseArgs(args).charId, 101);
  assert.throws(() => parseArgs([...args, '--password=secret']), /INPUT/);
  assert.throws(() => parseArgs(['restore', ...args.slice(1)]), /INPUT_RESTORE/);
});
