// audit 71/72. Public runCharacterBackup only; rAthena logs.sql + char_delete pet egg mapping.
import assert from 'node:assert/strict';
import { test } from 'node:test';
import { mkdtemp, readFile, rm } from 'node:fs/promises';
import { join } from 'node:path';
import { tmpdir } from 'node:os';
import { runCharacterBackup, inspectCharacterCatalog } from '../ops/ro-stack/character-backup.mjs';
import { fixture, target } from './lib/character-backup-fixture.mjs';

// logs.sql tables that share a catalog with character state. Classification only; never restored.
const LOGS = [
  ['feedinglog', ['id', 'char_id']],
  ['mvplog', ['mvp_id', 'kill_char_id']],
  ['picklog', ['id', 'char_id']],
  ['zenylog', ['id', 'char_id']],
  ['atcommandlog', ['atcommand_id', 'char_id', 'char_name']],
  ['branchlog', ['branch_id', 'char_id', 'char_name']],
  ['cashlog', ['id', 'char_id']],
  ['chatlog', ['id', 'src_charid']],
  ['loginlog', ['time', 'user']],
  ['npclog', ['npc_id', 'char_id', 'char_name']],
];

function addLog(f, name, columns) {
  f.add(name, [Object.fromEntries(columns.map((column, index) => [column, String(index + 1)]))], [columns[0]]);
}

async function setup(fn) {
  const dir = await mkdtemp(join(tmpdir(), 'character-backup-audit7172-'));
  const f = fixture();
  try {
    await fn({ ...f, dir, options: { db: f.db, target, charId: 101, accountId: 10, file: join(dir, 'backup.json') } });
  } finally {
    f.close();
    await rm(dir, { recursive: true, force: true });
  }
}

test('registered rAthena log tables are classified and do not block a character backup', { timeout: 20000 }, async () => setup(async f => {
  for (const [name, columns] of LOGS) addLog(f, name, columns);
  const before = Object.fromEntries(LOGS.map(([name]) => [name, f.all(name)]));
  const inspected = inspectCharacterCatalog(structuredClone(f.catalog));
  assert.equal(inspected.status, 'CATALOG_OK');
  for (const [name] of LOGS) {
    assert.equal(inspected.tables.find(row => row.name === name).classification, 'EXCLUDED');
    assert.equal(inspected.unknownScope.includes(name), false);
  }
  const result = await runCharacterBackup({ ...f.options, action: 'backup' });
  const saved = JSON.parse(await readFile(f.options.file));
  assert.equal(result.status, 'BACKED_UP');
  for (const [name] of LOGS) {
    assert.equal(saved.rows[name], undefined);
    assert.deepEqual(f.all(name), before[name]);
  }
  f.sql.exec("UPDATE skill SET lv='9' WHERE char_id='101'");
  await runCharacterBackup({ ...f.options, action: 'restore', expectedSha256: result.sha256, preimage: join(f.dir, 'preimage.json') });
  assert.equal(f.all('skill').find(row => row.char_id === '101').lv, '2');
  for (const [name] of LOGS) assert.deepEqual(f.all(name), before[name]);
  assert.equal(f.queries.some(query => LOGS.some(([name]) => query.sql.includes(`\`${name}\``) && /DELETE|INSERT/.test(query.sql))), false);
}));

test('a log table omitted from the registry is still UNKNOWN_SCOPE', { timeout: 20000 }, async () => setup(async f => {
  addLog(f, 'not_a_registered_log', ['id', 'char_id']);
  const inspected = inspectCharacterCatalog(structuredClone(f.catalog));
  assert.equal(inspected.status, 'CATALOG_REJECTED');
  assert.deepEqual(inspected.unknownScope, ['not_a_registered_log']);
  await assert.rejects(runCharacterBackup({ ...f.options, action: 'backup' }), /UNKNOWN_SCOPE/);
  assert.equal(f.queries.some(query => query.sql.startsWith('DELETE')), false);
}));

function egg(f, table, id, card1, card2) {
  f.sql.exec(`UPDATE \`${table}\` SET card0='256', card1='${card1}', card2='${card2}' WHERE id='${id}'`);
}

test('an inventory pet egg restores with its pet and refuses a pet owned by someone else', { timeout: 20000 }, async () => setup(async f => {
  f.sql.exec('ALTER TABLE cart_inventory ADD card0 TEXT DEFAULT \'0\'; ALTER TABLE cart_inventory ADD card1 TEXT DEFAULT \'0\'; ALTER TABLE cart_inventory ADD card2 TEXT DEFAULT \'0\'');
  for (const name of ['card0', 'card1', 'card2'])
    f.catalog.tables.find(row => row.name === 'cart_inventory').columns.push({ name, type: 'text', extra: '', nullable: 'YES' });
  egg(f, 'inventory', '1', '9', '0');
  f.add('pet', [
    { pet_id: '9', account_id: '0', char_id: '0', incubate: '1', name: '蛋' },
    { pet_id: '8', account_id: '10', char_id: '102', incubate: '0', name: '別人' },
  ], ['pet_id']);
  let result;
  try { result = await runCharacterBackup({ ...f.options, action: 'backup' }); }
  catch (error) { assert.fail(error.message); }
  const saved = JSON.parse(await readFile(f.options.file));
  assert.equal(saved.rows.pet.length, 1);
  assert.equal(saved.rows.pet[0].pet_id, Buffer.from('9').toString('hex').toUpperCase());
  f.sql.exec("UPDATE inventory SET card0='0', card1='0' WHERE id='1'; UPDATE pet SET name='改過' WHERE pet_id='9'; UPDATE skill SET lv='9' WHERE char_id='101'");
  let restored;
  try { restored = await runCharacterBackup({ ...f.options, action: 'restore', expectedSha256: result.sha256, preimage: join(f.dir, 'preimage.json') }); }
  catch (error) { assert.fail(error.message); }
  assert.equal(restored.status, 'RESTORED');
  assert.equal(f.all('inventory').find(row => row.id === '1').card0, '256');
  assert.equal(f.all('pet').find(row => row.pet_id === '9').name, '蛋');
  assert.equal(f.all('pet').find(row => row.pet_id === '8').name, '別人');
  assert.equal(f.all('skill').find(row => row.char_id === '101').lv, '2');

  f.sql.exec("UPDATE pet SET char_id='102', account_id='10' WHERE pet_id='9'");
  const logged = f.queries.length;
  await assert.rejects(runCharacterBackup({ ...f.options, action: 'backup', file: join(f.dir, 'other.json') }), /PET_EGG_OWNER_MISMATCH/);
  assert.equal(f.all('pet').find(row => row.pet_id === '9').char_id, '102');
  assert.equal(f.queries.slice(logged).filter(query => query.sql.startsWith('DELETE')).length, 0);
}));

test('a pet egg in the cart is restored and a storage egg stays refused', { timeout: 20000 }, async () => setup(async f => {
  f.sql.exec('ALTER TABLE cart_inventory ADD card0 TEXT DEFAULT \'0\'; ALTER TABLE cart_inventory ADD card1 TEXT DEFAULT \'0\'; ALTER TABLE cart_inventory ADD card2 TEXT DEFAULT \'0\'; ALTER TABLE storage ADD card0 TEXT DEFAULT \'0\'; ALTER TABLE storage ADD card1 TEXT DEFAULT \'0\'; ALTER TABLE storage ADD card2 TEXT DEFAULT \'0\'');
  for (const table of ['cart_inventory', 'storage']) for (const name of ['card0', 'card1', 'card2'])
    f.catalog.tables.find(row => row.name === table).columns.push({ name, type: 'text', extra: '', nullable: 'YES' });
  egg(f, 'cart_inventory', '3', '0', '1');
  f.add('pet', [{ pet_id: '65536', account_id: '0', char_id: '0', incubate: '1', name: '車蛋' }], ['pet_id']);
  let result;
  try { result = await runCharacterBackup({ ...f.options, action: 'backup' }); }
  catch (error) { assert.fail(error.message); }
  f.sql.exec("UPDATE pet SET name='改過' WHERE pet_id='65536'");
  let restored;
  try { restored = await runCharacterBackup({ ...f.options, action: 'restore', expectedSha256: result.sha256, preimage: join(f.dir, 'preimage.json') }); }
  catch (error) { assert.fail(error.message); }
  assert.equal(restored.status, 'RESTORED');
  assert.equal(f.all('pet')[0].name, '車蛋');

  f.sql.exec("UPDATE `char` SET online='0'; UPDATE persistent_agent_state SET agent_enabled='0',control_owner='OPENKORE',ownership_state='OPENKORE',runtime_state='INACTIVE',runtime_instance_id=NULL; UPDATE persistent_agent_command SET command_status='CONFIRMED'; UPDATE cart_inventory SET card0='0'; UPDATE storage SET card0='256', card1='9', card2='0'");
  await assert.rejects(runCharacterBackup({ ...f.options, action: 'backup', includeAccount: true, file: join(f.dir, 'storage.json') }), /PET_EGG_ACCOUNT_SCOPE_UNSUPPORTED/);
}));
