import assert from 'node:assert/strict';
import { test } from 'node:test';
import { mysqlAdapter } from '../ops/ro-stack/character-backup.mjs';
import { fixture, hex, row } from './lib/character-backup-fixture.mjs';

test('real inspect accepts mysql2 string NON_UNIQUE and rejects prefix unique indexes', async () => {
  let prefix = null;
  const db = mysqlAdapter({ async query(sql) {
    if (sql.includes('information_schema.TABLES')) return [[['char', 'InnoDB', 'BASE TABLE']]];
    if (sql.includes('information_schema.COLUMNS')) return [[['char', 'char_id', 'int unsigned', '', null, 'NO', null]]];
    if (sql.includes('information_schema.STATISTICS')) return [[['char', 'PRIMARY', 'char_id', prefix, '0'], ['char', 'ordinary', 'char_id', null, '1']]];
    return [[]];
  } });
  const catalog = await db.inspect();
  assert.deepEqual(catalog.tables[0].unique, [['char_id']]);
  prefix = '4';
  await assert.rejects(db.inspect(), /SCHEMA_PREFIX_UNIQUE/);
});

test('real transaction uses repeatable read, UTC, strict mode, commit and rollback without table locks', async () => {
  const queries = [];
  const db = mysqlAdapter({ async query(sql) { queries.push(sql); return [[]]; } });
  await db.transaction(async () => 'done');
  assert.ok(queries.includes('SET TRANSACTION ISOLATION LEVEL REPEATABLE READ'));
  assert.ok(queries.includes("SET SESSION time_zone='+00:00'"));
  assert.ok(queries.includes("SET SESSION sql_mode='STRICT_ALL_TABLES,NO_AUTO_VALUE_ON_ZERO'"));
  assert.ok(queries.includes('START TRANSACTION'));
  assert.equal(queries.at(-1), 'COMMIT');
  await assert.rejects(db.transaction(async () => { throw new Error('fixture failure'); }), /fixture failure/);
  assert.equal(queries.at(-1), 'ROLLBACK');
  assert.equal(queries.some(q => /LOCK TABLES|UNLOCK TABLES|FOREIGN_KEY_CHECKS/.test(q)), false);
});

test('real adapter mail FK order and NULL roundtrip bind values without executing input SQL', async () => {
  const queries = [];
  const db = mysqlAdapter({ async query(sql, args) { queries.push({ sql, args }); return [[]]; } });
  await db.replace({ mail: [{ dest_id: [hex(101)] }], mail_attachments: [{ id: [hex(5)] }] },
    { mail: [row({ id: 5, dest_id: 101 })], mail_attachments: [{ id: hex(5), index: hex(0), value: null }] });
  assert.match(queries[0].sql, /DELETE FROM `mail_attachments` WHERE/);
  assert.match(queries[1].sql, /DELETE FROM `mail` WHERE/);
  assert.match(queries[2].sql, /INSERT INTO `mail`/);
  assert.match(queries[3].sql, /INSERT INTO `mail_attachments`/);
  assert.ok(queries[3].args.includes(null));
  await assert.rejects(db.replace({ inventory: [{}] }, { inventory: [] }), /SCOPE_WHERE_REQUIRED/);
});

test('real adapter bounds target rows, never unfiltered schema scans', async () => {
  const db = mysqlAdapter({ async query(sql, args) {
    assert.match(sql, /FROM `char` WHERE \(`char_id` IN \(UNHEX\(\?\)\)\) LIMIT 20001$/);
    assert.deepEqual(args, [hex(101)]);
    return [Array.from({ length: 20001 }, () => [hex(1)])];
  } });
  await assert.rejects(db.scan({ tables: [{ name: 'char', columns: [{ name: 'char_id' }], indexes: [['char_id']] }] }, { char: [{ char_id: [hex(101)] }] }), /SCOPE_LIMIT/);
});

test('adapter hex encodes numeric text bytes, binary, dates and NULL rather than numeric base16', async () => {
  const raw = [0, 10, Buffer.from([0, 255]), '2026-10-23 12:34:56', null];
  const names = ['online', 'char_id', 'data', 'created_at', 'optional'];
  const db = mysqlAdapter({ async query(sql) {
    assert.equal(sql, 'SELECT ' + names.map(name => `HEX(CAST(\`${name}\` AS BINARY))`).join(',') + ' FROM `char` WHERE (`char_id` IN (UNHEX(?))) LIMIT 20001');
    return [[raw.map(value => value === null ? null : Buffer.from(Buffer.isBuffer(value) ? value : String(value)).toString('hex').toUpperCase())]];
  } });
  const data = await db.scan({ tables: [{ name: 'char', columns: names.map(name => ({ name })), indexes: [['char_id']] }] }, { char: [{ char_id: [hex(10)] }] });
  assert.deepEqual(data.char[0], { online: '30', char_id: '3130', data: '00FF', created_at: hex(raw[3]), optional: null });
});

test('scoped PA reads ignore arbitrary unrelated table size; every application SELECT is indexed and bounded', async () => {
  const f = fixture();
  try {
    f.add('unrelated_history', [{ id: '1', value: 'never-read' }], ['id']);
    f.sql.exec("WITH RECURSIVE n(x) AS (SELECT 2 UNION ALL SELECT x+1 FROM n WHERE x<100001) INSERT INTO unrelated_history SELECT CAST(x AS TEXT),'other' FROM n");
    const data = await f.db.readScope(f.catalog, 101, 10, false);
    assert.equal(data.persistent_agent_command.length, 1);
    assert.equal(data.unrelated_history, undefined);
    assert.ok(f.queries.every(q => q.sql.includes(' WHERE ') && q.sql.includes(' LIMIT 20001') && q.sql.endsWith(' FOR UPDATE')));
    assert.equal(f.queries.some(q => /unrelated_history|storage|login/.test(q.sql)), false);
  } finally { f.close(); }
});

test('indirect companions and received mail are read through scoped SQL without neighbor entities', async () => {
  const f = fixture();
  try {
    f.add('homunculus', [{ homun_id: '8', char_id: '101', level: '9' }, { homun_id: '9', char_id: '102', level: '10' }], ['homun_id']);
    f.add('skill_homunculus', [{ homun_id: '8', id: '7', lv: '2' }, { homun_id: '9', id: '7', lv: '3' }], ['homun_id', 'id']);
    f.add('mail', [{ id: '20', dest_id: '101', send_id: '102', zeny: '1' }, { id: '21', dest_id: '102', send_id: '101', zeny: '2' }], ['id']);
    f.sql.exec('CREATE INDEX mail_dest ON mail(dest_id)'); f.catalog.tables.find(t => t.name === 'mail').indexes.push(['dest_id']);
    f.add('mail_attachments', [{ id: '20', index: '0', amount: '1' }, { id: '21', index: '0', amount: '2' }], ['id', 'index']);
    const data = await f.db.readScope(f.catalog, 101, 10, false);
    assert.equal(data.skill_homunculus.length, 1);
    assert.equal(data.mail.length, 1);
    assert.equal(data.mail_attachments.length, 1);
    assert.equal(data.mail[0].id, hex(20));
  } finally { f.close(); }
});
