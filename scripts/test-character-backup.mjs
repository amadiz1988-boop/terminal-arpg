import assert from 'node:assert/strict';
import { test } from 'node:test';
import { mkdtemp, readFile, writeFile, rm } from 'node:fs/promises';
import { createHash } from 'node:crypto';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { runCharacterBackup, scopes, selected, mysqlAdapter, parseArgs } from '../ops/ro-stack/character-backup.mjs';

const hex = value => value === null ? null : Buffer.from(String(value)).toString('hex').toUpperCase();
const row = value => Object.fromEntries(Object.entries(value).map(([k, v]) => [k, hex(v)]));
const hash = bytes => createHash('sha256').update(bytes).digest('hex');
const target = { host: 'fixture.invalid', port: 3307, database: 'fixture', user: 'fixture' };
const root = fileURLToPath(new URL('../../', import.meta.url));
function fixture() {
  const data = {
    char: [row({ char_id: 101, account_id: 10, online: 0, name: '測試', zeny: '9007199254740993', homun_id: 8, party_id: 0 }),
      row({ char_id: 102, account_id: 10, online: 0, name: '同帳鄰角', zeny: 5, homun_id: 0, party_id: 0 }),
      row({ char_id: 103, account_id: 11, online: 0, name: '別帳鄰角', zeny: 7, homun_id: 0, party_id: 0 })],
    web_account_flags: [row({ account_id: 10, is_test: 1 }), row({ account_id: 11, is_test: 0 })],
    inventory: [row({ id: 1, char_id: 101, card0: 256, card1: 9, card2: 0, value: '蛋\n\t\0\\' }), row({ id: 2, char_id: 102, card0: 0, card1: 0, card2: 0, value: null })],
    cart_inventory: [], pet: [row({ pet_id: 9, char_id: 0, account_id: 10, name: '蛋寵' })],
    homunculus: [row({ homun_id: 8, char_id: 101, level: 10 })],
    skill_homunculus: [row({ homun_id: 8, id: 7, lv: 2 })],
    mercenary: [row({ mer_id: 6, char_id: 101, hp: 20 })],
    skillcooldown_mercenary: [row({ mer_id: 6, skill: 1, tick: 100 })],
    mail: [row({ id: 20, dest_id: 101, send_id: 102, zeny: 50 }), row({ id: 21, dest_id: 102, send_id: 101, zeny: 60 })],
    mail_attachments: [row({ id: 20, index: 0, amount: 1 }), row({ id: 21, index: 0, amount: 2 })],
    friends: [row({ char_id: 101, friend_id: 102 }), row({ char_id: 102, friend_id: 101 })],
    storage: [row({ id: 3, account_id: 10, amount: 88 })],
    login: [row({ account_id: 10, user_pass: 'secret-not-in-backup' })],
    persistent_agent_command: [row({ command_id: 'pending', char_id: 101, command_status: 'QUEUED' })],
  };
  for (const name of ['memo', 'skill', 'hotkey', 'char_reg_num', 'char_reg_str', 'sc_data', 'bonus_script', 'quest', 'achievement', 'skillcooldown', 'mercenary_owner', 'elemental', 'skillcooldown_homunculus', 'persistent_agent_state'])
    data[name] = [row({ char_id: 101, id: 1, value: 'before' }), row({ char_id: 102, id: 2, value: 'neighbor' })];
  const tables = Object.entries(data).map(([name, rows]) => ({ name, engine: 'MyISAM',
    columns: Object.keys(rows[0] ?? { id: 0, char_id: 0 }).map(name => ({ name, type: 'varchar(255)', extra: '' })), unique: [] }));
  tables.find(t => t.name === 'inventory').unique = [['id']];
  const catalog = { tables, triggers: [], foreign: [] };
  const db = { data, catalog, writes: 0, locks: 0,
    async locked(fn) { this.locks++; return fn(this); },
    async inspect() { return structuredClone(this.catalog); },
    async scan() { return structuredClone(this.data); },
    async replace(plan, saved) {
      this.writes++;
      for (const [name, conditions] of Object.entries(plan))
        this.data[name] = [...this.data[name].filter(r => !selected(r, conditions)), ...structuredClone(saved[name])];
    },
  };
  return db;
}
async function setup(fn) {
  const dir = await mkdtemp(join(root, 'c-fixture-'));
  try {
    const db = fixture();
    const options = { db, target, charId: 101, accountId: 10, confirmWritersStopped: true, file: join(dir, 'backup.json') };
    const result = await runCharacterBackup({ ...options, action: 'backup' });
    const restore = { ...options, action: 'restore', expectedSha256: result.sha256, preimage: join(dir, 'preimage.json') };
    await fn({ db, options, restore, result, dir });
  } finally { await rm(dir, { recursive: true, force: true }); }
}

test('is_test fixture: file backup → mutations across all owned tables → restore; neighbors/shared unchanged', async () => setup(async ({ db, restore, options }) => {
  const original = structuredClone(db.data);
  const plan = scopes(db.catalog, db.data, 101, 10);
  for (const [name, conditions] of Object.entries(plan)) {
    const first = db.data[name].find(r => selected(r, conditions));
    if (first) {
      const key = Object.keys(first).find(k => ['value', 'zeny', 'lv', 'hp', 'amount', 'level', 'tick', 'name'].includes(k));
      if (key) first[key] = hex('changed');
    }
  }
  db.data.inventory.push(row({ id: 4, char_id: 101, card0: 0, card1: 0, card2: 0, value: 'extra' }));
  await runCharacterBackup(restore);
  const normalized = obj => Object.fromEntries(Object.entries(obj).map(([k, v]) => [k, v.map(r => JSON.stringify(r)).sort()]));
  assert.deepEqual(normalized(db.data), normalized(original));
  assert.ok(await readFile(restore.preimage));
  const bytes = await readFile(options.file, 'utf8');
  assert.ok(!bytes.includes(hex('secret-not-in-backup')));
  assert.equal(db.writes, 1);
}));

for (const [name, change, error] of [
  ['writers stop confirmation', x => { x.restore.confirmWritersStopped = false; }, /WRITERS/],
  ['hash', x => { x.restore.expectedSha256 = '0'.repeat(64); }, /HASH/],
  ['target', x => { x.restore.target = { ...target, database: 'other' }; }, /TARGET/],
  ['identity', x => { x.restore.charId = 102; }, /IDENTITY/],
  ['is_test', x => { x.db.data.web_account_flags[0].is_test = hex(0); }, /IS_TEST/],
  ['online target', x => { x.db.data.char[0].online = hex(1); }, /ONLINE/],
  ['online neighbor', x => { x.db.data.char[1].online = hex(1); }, /ONLINE/],
  ['shared account drift', x => { x.db.data.storage[0].amount = hex(89); }, /GUARD/],
  ['same-account neighbor drift', x => { x.db.data.char[1].zeny = hex(6); }, /GUARD/],
  ['outgoing mail drift', x => { x.db.data.mail[1].zeny = hex(70); }, /GUARD/],
  ['social relation drift', x => { x.db.data.char[0].party_id = hex(7); }, /RELATION/],
  ['schema drift', x => { x.db.catalog.tables[0].columns.push({ name: 'new', type: 'int', extra: '' }); }, /SCHEMA/],
  ['unique neighbor collision', x => { x.db.data.inventory[0].id = hex(2); }, /UNIQUE/],
]) test(`fail closed: ${String(name)}`, async () => setup(async x => {
  change(x);
  await assert.rejects(runCharacterBackup(x.restore), error);
  assert.equal(x.db.writes, 0);
}));

for (const variant of ['neighbor', 'missing', 'extra', 'sql', 'online', 'not-test'])
  test(`rehashed malicious file rejected: ${variant}`, async () => setup(async x => {
    const file = JSON.parse(await readFile(x.options.file, 'utf8'));
    if (variant === 'neighbor') file.rows.inventory.push(structuredClone(x.db.data.inventory[1]));
    if (variant === 'missing') delete file.rows.skill;
    if (variant === 'extra') file.rows.storage = structuredClone(x.db.data.storage);
    if (variant === 'sql') file.rows.inventory[0].value = "');DELETE FROM char;--";
    if (variant === 'online') file.rows.char[0].online = hex(1);
    if (variant === 'not-test') file.isTest = false;
    const bytes = JSON.stringify(file);
    await writeFile(x.options.file, bytes);
    x.restore.expectedSha256 = hash(bytes);
    await assert.rejects(runCharacterBackup(x.restore), /SCOPE|HEX|ONLINE|IS_TEST/);
    assert.equal(x.db.writes, 0);
  }));

test('unknown char table and triggers rejected; no overwrite backup or preimage', async () => setup(async x => {
  await assert.rejects(runCharacterBackup({ ...x.options, action: 'backup' }), /EEXIST/);
  await writeFile(x.restore.preimage, 'keep');
  await assert.rejects(runCharacterBackup(x.restore), /EEXIST/);
  assert.equal(x.db.writes, 0);
  x.db.catalog.tables.push({ name: 'unmapped', engine: 'InnoDB', columns: [{ name: 'char_id', type: 'int', extra: '' }], unique: [] });
  await assert.rejects(runCharacterBackup({ ...x.options, action: 'backup', file: join(x.dir, 'other') }), /UNKNOWN_SCOPE/);
  x.db.catalog.tables.pop(); x.db.catalog.triggers.push({ name: 'unsafe' });
  await assert.rejects(runCharacterBackup({ ...x.options, action: 'backup', file: join(x.dir, 'other') }), /TRIGGER/);
}));

test('partial failure leaves durable preimage + failure marker; no automatic retry', async () => setup(async x => {
  x.db.replace = async () => { x.db.writes++; throw new Error('simulated MyISAM error'); };
  await assert.rejects(runCharacterBackup(x.restore), /RESTORE_FAILED/);
  assert.ok(await readFile(x.restore.preimage));
  assert.equal(JSON.parse(await readFile(`${x.restore.preimage}.FAILED.json`)).status, 'MANUAL_RECOVERY_REQUIRED');
  assert.equal(x.db.writes, 1);
}));

test('real MariaDB adapter uses bound bytes, scoped DELETE, no REPLACE/IGNORE or FK disable', async () => {
  const queries = [];
  const connection = { async query(sql, args) { queries.push({ sql, args }); return [[]]; } };
  const db = mysqlAdapter(connection);
  await db.replace({ inventory: [{ char_id: [hex(101)] }] }, { inventory: [row({ id: 1, char_id: 101, value: "a'\n\\\0" })] });
  assert.match(queries[0].sql, /DELETE FROM `inventory` WHERE/);
  assert.ok(queries[0].args.includes(hex(101)));
  assert.match(queries[1].sql, /INSERT INTO `inventory`/);
  assert.ok(queries[1].args.includes(hex("a'\n\\\0")));
  assert.ok(!queries.some(q => /REPLACE|IGNORE|FOREIGN_KEY_CHECKS/.test(q.sql)));
});

test('CLI strict flags: no defaults, unknown/duplicate/missing flags fail before connection', () => {
  assert.throws(() => parseArgs([]), /INPUT/);
  assert.throws(() => parseArgs(['backup', '--confirm-writers-stopped=false']), /INPUT/);
  assert.throws(() => parseArgs(['backup', '--host=x', '--host=y']), /INPUT/);
});
