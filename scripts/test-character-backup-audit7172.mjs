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

test('an inventory pet egg restores with its pet and SCOPE_PET_OWNER refuses a pet owned by someone else', { timeout: 20000 }, async () => setup(async f => {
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

  // The successful restore above put A's egg and pet back. Move that pet to another character
  // before the mismatch check, and snapshot it before the later foreign-account update.
  f.sql.exec("UPDATE pet SET char_id='102', account_id='10' WHERE pet_id='9'");
  const ownedByOther = f.all('pet').find(row => row.pet_id === '9');
  const logged = f.queries.length;
  await assert.rejects(runCharacterBackup({ ...f.options, action: 'backup', file: join(f.dir, 'other.json') }), /SCOPE_PET_OWNER|PET_EGG_OWNER_MISMATCH/);
  assert.deepEqual(f.all('pet').find(row => row.pet_id === '9'), ownedByOther);
  assert.equal(f.queries.slice(logged).filter(query => query.sql.startsWith('DELETE')).length, 0);
  // The egg still points at pet 9, and that pet row is now another character's hatched pet.
  // The egg lookup loads it; it is not the incubating egg, so SCOPE_PET_OWNER refuses.
  f.sql.exec("UPDATE pet SET char_id='102', account_id='10', incubate='0' WHERE pet_id='9'");
  let scopeRefusal;
  try { await runCharacterBackup({ ...f.options, action: 'backup', file: join(f.dir, 'scope-pet.json') }); }
  catch (error) { scopeRefusal = error.message; }
  assert.match(scopeRefusal ?? '', /SCOPE_PET_OWNER/);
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

// An incubating pet has char_id 0 and account_id 0. The egg item is the only owner.
// rAthena main.sql card0..3 holders: inventory, cart_inventory, storage, guild_storage,
// mail_attachments, auction. guild_storage_log has the columns and stays EXCLUDED (append-only).
function cards(f, table) {
  if (f.catalog.tables.find(row => row.name === table).columns.some(column => column.name === 'card0')) return;
  f.sql.exec(`ALTER TABLE \`${table}\` ADD card0 TEXT DEFAULT '0'; ALTER TABLE \`${table}\` ADD card1 TEXT DEFAULT '0'; ALTER TABLE \`${table}\` ADD card2 TEXT DEFAULT '0'; ALTER TABLE \`${table}\` ADD card3 TEXT DEFAULT '0'`);
  for (const name of ['card0', 'card1', 'card2', 'card3'])
    f.catalog.tables.find(row => row.name === table).columns.push({ name, type: 'text', extra: '', nullable: 'YES' });
}

function holder(f, table, row, primary, index) {
  f.add(table, [row], primary);
  if (index && index !== primary[0]) {
    f.sql.exec(`CREATE INDEX \`ix_${table}_${index}\` ON \`${table}\` (\`${index}\`)`);
    f.catalog.tables.find(entry => entry.name === table).indexes.push([index]);
  }
}

test('restoring A refuses when the egg now belongs to B and leaves B pet progress untouched', { timeout: 20000 }, async () => setup(async f => {
  egg(f, 'inventory', '1', '9', '0');
  f.add('pet', [{ pet_id: '9', account_id: '0', char_id: '0', incubate: '1', name: '舊' }], ['pet_id']);
  let backed;
  try { backed = await runCharacterBackup({ ...f.options, action: 'backup' }); }
  catch (error) { assert.fail(error.message); }
  // Egg moved to B. B's pet row has progress. A's inventory no longer holds that egg.
  f.sql.exec("UPDATE inventory SET char_id='102', card0='256', card1='9', card2='0' WHERE id='1'; UPDATE pet SET name='B進度' WHERE pet_id='9'");
  const before = f.all('pet').find(row => row.pet_id === '9');
  const logged = f.queries.length;
  await assert.rejects(
    runCharacterBackup({ ...f.options, action: 'restore', expectedSha256: backed.sha256, preimage: join(f.dir, 'preimage.json') }),
    /PET_EGG_HELD_ELSEWHERE/,
  );
  assert.deepEqual(f.all('pet').find(row => row.pet_id === '9'), before);
  assert.equal(f.queries.slice(logged).filter(query => query.sql.startsWith('DELETE') || query.sql.startsWith('INSERT')).length, 0);
}));

test('backup refuses when two characters each hold an egg for the same pet_id', { timeout: 20000 }, async () => setup(async f => {
  egg(f, 'inventory', '1', '9', '0');
  egg(f, 'inventory', '2', '9', '0');
  f.add('pet', [{ pet_id: '9', account_id: '0', char_id: '0', incubate: '1', name: '共' }], ['pet_id']);
  const logged = f.queries.length;
  await assert.rejects(runCharacterBackup({ ...f.options, action: 'backup' }), /PET_EGG_HELD_ELSEWHERE/);
  assert.equal(f.all('pet').find(row => row.pet_id === '9').name, '共');
  assert.equal(f.queries.slice(logged).filter(query => query.sql.startsWith('DELETE') || query.sql.startsWith('INSERT')).length, 0);
}));

test('an egg held in another character cart, account storage, guild storage, or mail attachment refuses backup', { timeout: 20000 }, async () => setup(async f => {
  egg(f, 'inventory', '1', '9', '0');
  f.add('pet', [{ pet_id: '9', account_id: '0', char_id: '0', incubate: '1', name: '蛋' }], ['pet_id']);
  cards(f, 'cart_inventory');
  cards(f, 'storage');
  // char.guild_id is added only for the guild-storage plant. Leaving it set makes the existing
  // shared-storage guard scan guild_storage again, which is a different check and not this test.
  f.sql.exec("ALTER TABLE `char` ADD guild_id TEXT DEFAULT '0'");
  f.catalog.tables.find(row => row.name === 'char').columns.push({ name: 'guild_id', type: 'text', extra: '', nullable: 'YES' });
  holder(f, 'guild_storage', { id: '20', guild_id: '7', card0: '0', card1: '0', card2: '0', card3: '0' }, ['id'], 'guild_id');
  const guild = f.catalog.tables.find(entry => entry.name === 'guild_storage');
  if (!guild.indexes.some(index => index[0] === 'guild_id')) {
    f.sql.exec('CREATE INDEX `ix_guild_storage_guild_id` ON `guild_storage` (`guild_id`)');
    guild.indexes.push(['guild_id']);
  }
  // main.sql mail is PRIMARY KEY(id) only. BOUNDARY scans mail.send_id and has no index, so the
  // fixture gives send_id an index solely to let that existing guard run. The egg check uses
  // mail_attachments.id, the real primary-key prefix, for this character's inbox.
  holder(f, 'mail', { id: '30', dest_id: '101', send_id: '102' }, ['id'], 'dest_id');
  f.sql.exec('CREATE INDEX `ix_mail_send_id` ON `mail` (`send_id`)');
  f.catalog.tables.find(entry => entry.name === 'mail').indexes.push(['send_id']);
  holder(f, 'mail_attachments', { id: '30', idx: '0', card0: '0', card1: '0', card2: '0', card3: '0' }, ['id', 'idx'], null);
  f.catalog.foreign = [{ database: 'fixture', table: 'mail_attachments', column: 'id', parentDatabase: 'fixture', parent: 'mail', parentColumn: 'id' }];
  const places = [
    ["UPDATE cart_inventory SET char_id='102', card0='256', card1='9', card2='0' WHERE id='3'", "UPDATE cart_inventory SET card0='0', card1='0', card2='0' WHERE id='3'"],
    ["UPDATE storage SET card0='256', card1='9', card2='0' WHERE id='4'", "UPDATE storage SET card0='0', card1='0', card2='0' WHERE id='4'"],
    ["UPDATE `char` SET guild_id='7'; UPDATE guild_storage SET card0='256', card1='9', card2='0' WHERE id='20'", "UPDATE guild_storage SET card0='0', card1='0', card2='0' WHERE id='20'; UPDATE `char` SET guild_id='0'"],
    ["UPDATE mail_attachments SET card0='256', card1='9', card2='0' WHERE id='30'", "UPDATE mail_attachments SET card0='0', card1='0', card2='0' WHERE id='30'"],
  ];
  for (const [plant, clear] of places) {
    f.sql.exec(plant);
    const logged = f.queries.length;
    await assert.rejects(runCharacterBackup({ ...f.options, action: 'backup', file: join(f.dir, `held-${logged}.json`) }), /PET_EGG_HELD_ELSEWHERE/);
    assert.equal(f.queries.slice(logged).filter(query => query.sql.startsWith('DELETE') || query.sql.startsWith('INSERT')).length, 0);
    f.sql.exec(clear);
  }
  let backed;
  try { backed = await runCharacterBackup({ ...f.options, action: 'backup', file: join(f.dir, 'clear.json') }); }
  catch (error) { assert.fail(error.message); }
  assert.equal(backed.status, 'BACKED_UP');
}));

// Ownership is the egg, and the egg can sit on any account, cart, guild, or auction row.
// The scan must not stop at this account, this guild, or this inbox.
test('an egg on another account inventory, another account cart, another guild storage, or an auction row refuses restore and leaves that row unchanged', { timeout: 20000 }, async () => setup(async f => {
  // Tables and the other character exist before the snapshot. Adding them later changes the
  // catalog and restore fails SCHEMA_MISMATCH before the egg check can run.
  f.sql.exec("ALTER TABLE `char` ADD guild_id TEXT DEFAULT '0'");
  f.catalog.tables.find(row => row.name === 'char').columns.push({ name: 'guild_id', type: 'text', extra: '', nullable: 'YES' });
  f.sql.exec("INSERT INTO `char` (char_id, account_id, online, name, zeny, homun_id, party_id, guild_id) VALUES ('201','20','0','他帳','1','0','0','0')");
  cards(f, 'cart_inventory');
  holder(f, 'guild_storage', { id: '21', guild_id: '8', card0: '0', card1: '0', card2: '0', card3: '0' }, ['id'], 'guild_id');
  holder(f, 'auction', { auction_id: '40', seller_id: '201', buyer_id: '0', card0: '0', card1: '0', card2: '0', card3: '0' }, ['auction_id'], 'seller_id');
  f.sql.exec('CREATE INDEX `ix_auction_buyer_id` ON `auction` (`buyer_id`)');
  f.catalog.tables.find(entry => entry.name === 'auction').indexes.push(['buyer_id']);
  egg(f, 'inventory', '1', '9', '0');
  f.add('pet', [{ pet_id: '9', account_id: '0', char_id: '0', incubate: '1', name: '舊' }], ['pet_id']);
  let backed;
  try { backed = await runCharacterBackup({ ...f.options, action: 'backup' }); }
  catch (error) { assert.fail(error.message); }
  f.sql.exec("UPDATE inventory SET card0='0', card1='0', card2='0' WHERE id='1'");
  const places = [
    ['inventory', "INSERT INTO inventory (id, char_id, card0, card1, card2, value) VALUES ('11','201','256','9','0','他帳蛋')", "DELETE FROM inventory WHERE id='11'"],
    ['cart', "UPDATE cart_inventory SET char_id='201', card0='256', card1='9', card2='0' WHERE id='3'", "UPDATE cart_inventory SET char_id='101', card0='0', card1='0', card2='0' WHERE id='3'"],
    ['guild', "UPDATE guild_storage SET card0='256', card1='9', card2='0' WHERE id='21'", "UPDATE guild_storage SET card0='0', card1='0', card2='0' WHERE id='21'"],
    ['auction', "UPDATE auction SET card0='256', card1='9', card2='0' WHERE auction_id='40'", "UPDATE auction SET card0='0', card1='0', card2='0' WHERE auction_id='40'"],
  ];
  for (const [name, plant, clear] of places) {
    f.sql.exec(plant);
    const before = {
      inventory: f.all('inventory'),
      cart: f.all('cart_inventory'),
      guild: f.all('guild_storage'),
      auction: f.all('auction'),
      pet: f.all('pet'),
    };
    const logged = f.queries.length;
    await assert.rejects(
      runCharacterBackup({ ...f.options, action: 'restore', expectedSha256: backed.sha256, preimage: join(f.dir, `pre-${name}.json`) }),
      /PET_EGG_HELD_ELSEWHERE/,
    );
    assert.deepEqual(f.all('inventory'), before.inventory);
    assert.deepEqual(f.all('cart_inventory'), before.cart);
    assert.deepEqual(f.all('guild_storage'), before.guild);
    assert.deepEqual(f.all('auction'), before.auction);
    assert.deepEqual(f.all('pet'), before.pet);
    assert.equal(f.queries.slice(logged).filter(query => query.sql.startsWith('DELETE') || query.sql.startsWith('INSERT')).length, 0);
    const eggLock = f.queries.slice(logged).filter(query => /WHERE card0 = UNHEX\(\?\)/.test(query.sql) && query.sql.includes('FOR UPDATE'));
    assert.ok(eggLock.length > 0, `${name} locks the egg predicate`);
    assert.equal(eggLock.some(query => /WHERE[\s\S]*\b(account_id|guild_id|char_id)\b/.test(query.sql)), false);
    f.sql.exec(clear);
  }
}));

test('restoring A refuses when B already hatched the pet and leaves B pet row unchanged', { timeout: 20000 }, async () => setup(async f => {
  egg(f, 'inventory', '1', '9', '0');
  f.add('pet', [{ pet_id: '9', account_id: '0', char_id: '0', incubate: '1', name: '舊' }], ['pet_id']);
  let backed;
  try { backed = await runCharacterBackup({ ...f.options, action: 'backup' }); }
  catch (error) { assert.fail(error.message); }
  // The egg is gone. B hatched it: the pet row is no longer the unowned incubating egg.
  f.sql.exec("UPDATE inventory SET card0='0', card1='0', card2='0' WHERE id='1'; UPDATE pet SET char_id='102', account_id='10', incubate='0', name='B孵出' WHERE pet_id='9'");
  const before = f.all('pet').find(row => row.pet_id === '9');
  // The incubating DELETE predicate does not match a hatched row. INSERT then hits pet_id and the
  // transaction rolls back, so B's row stays. Widening that DELETE to pet_id alone would commit.
  await assert.rejects(
    runCharacterBackup({ ...f.options, action: 'restore', expectedSha256: backed.sha256, preimage: join(f.dir, 'hatched.json') }),
  );
  assert.deepEqual(f.all('pet').find(row => row.pet_id === '9'), before);
}));
