import assert from 'node:assert/strict';
import { test } from 'node:test';
import { mkdtemp, readFile, writeFile, rm, symlink, unlink } from 'node:fs/promises';
import { createHash } from 'node:crypto';
import { join } from 'node:path';
import { tmpdir } from 'node:os';
import { runCharacterBackup } from '../ops/ro-stack/character-backup.mjs';
import { fixture, target } from './lib/character-backup-fixture.mjs';

// REVIEW F1: catalog registration, not a guessed char_id spelling, defines scope.
test('unregistered dest_char_id table fails closed instead of disappearing', async () => setup(async f => {
  f.add('unknown_mail', [{ id: '1', dest_char_id: '101' }], ['id']);
  await assert.rejects(runCharacterBackup({ ...f.options, action: 'backup' }), /UNKNOWN_SCOPE/);
  assert.equal(f.queries.some(q => q.sql.startsWith('DELETE')), false);
}));

function addColumn(f, name, key, value = '0') {
  f.sql.exec(`ALTER TABLE \`${name}\` ADD \`${key}\` TEXT DEFAULT '${value}'`);
  f.catalog.tables.find(t => t.name === name).columns.push({ name: key, type: 'text', extra: '', nullable: 'YES' });
}
function index(f, name, key) {
  f.sql.exec(`CREATE INDEX \`review_${name}_${key}\` ON \`${name}\` (\`${key}\`)`);
  f.catalog.tables.find(t => t.name === name).indexes.push([key]);
}

test('saved unique_id in another character inventory refuses restore', async () => setup(async f => {
  addColumn(f, 'inventory', 'unique_id');
  f.sql.exec("UPDATE inventory SET unique_id='777' WHERE char_id='101'");
  const result = await runCharacterBackup({ ...f.options, action: 'backup' });
  f.sql.exec("UPDATE inventory SET unique_id='0' WHERE char_id='101'; UPDATE inventory SET unique_id='777' WHERE char_id='102'");
  await assert.rejects(runCharacterBackup({ ...f.options, action: 'restore', expectedSha256: result.sha256, preimage: join(f.dir, 'preimage.json') }), /VALUE_MOVED_OUTSIDE_SCOPE/);
  assert.equal(f.queries.some(q => q.sql.startsWith('DELETE')), false);
}));

test('incoming mail with attached zeny cannot disappear on restore', async () => setup(async f => {
  f.add('mail', [{ id: '20', dest_id: '102', send_id: '102', zeny: '1000' }], ['id']); index(f, 'mail', 'dest_id'); index(f, 'mail', 'send_id');
  const result = await runCharacterBackup({ ...f.options, action: 'backup' });
  f.sql.exec("UPDATE mail SET dest_id='101'");
  await assert.rejects(runCharacterBackup({ ...f.options, action: 'restore', expectedSha256: result.sha256, preimage: join(f.dir, 'preimage.json') }), /MAIL_ATTACHMENTS_CHANGED/);
  assert.equal(f.queries.some(q => q.sql.startsWith('DELETE')), false);
}));

test('outgoing mail with 500 zeny to B refuses restore without changing either side', async () => setup(async f => {
  f.add('mail', [{ id: '9', send_id: '0', dest_id: '102', zeny: '0' }], ['id']);
  index(f, 'mail', 'dest_id'); index(f, 'mail', 'send_id');
  const result = await runCharacterBackup({ ...f.options, action: 'backup' });
  f.sql.exec("INSERT INTO mail VALUES ('10','101','102','500'); UPDATE `char` SET zeny='9007199254740493' WHERE char_id='101'");
  const before = f.all('char'), mail = f.all('mail');
  const preimage = join(f.dir, 'preimage.json');
  await assert.rejects(runCharacterBackup({ ...f.options, action: 'restore', expectedSha256: result.sha256, preimage }), /VALUE_BOUNDARY_CHANGED/);
  assert.deepEqual(f.all('char'), before);
  assert.deepEqual(f.all('mail'), mail);
  assert.equal(f.queries.some(q => q.sql.startsWith('DELETE')), false);
  await assert.rejects(readFile(preimage), { code: 'ENOENT' });
}));

test('outgoing mail sender key requires its own leading index', async () => setup(async f => {
  f.add('mail', [{ id: '9', send_id: '101', dest_id: '102', zeny: '500' }], ['id']);
  index(f, 'mail', 'dest_id');
  await assert.rejects(runCharacterBackup({ ...f.options, action: 'backup' }), /SCOPE_INDEX_REQUIRED/);
  await assert.rejects(readFile(f.options.file), { code: 'ENOENT' });
  assert.equal(f.queries.some(q => q.sql.startsWith('DELETE')), false);
}));

test('PA append-only records and administrator settings survive restore', async () => setup(async f => {
  f.add('persistent_agent_rollout_event', [{ event_id: '1', char_id: '101', reason: 'before' }], ['event_id']);
  f.add('persistent_life_event', [{ event_id: '1', char_id: '101', reason: 'before' }], ['event_id']);
  f.add('persistent_agent_rollout_allowlist', [{ id: '1', char_id: '101', enabled: '1' }], ['id']);
  f.add('character_meta', [{ char_id: '101', character_role: 'TEST' }]);
  const result = await runCharacterBackup({ ...f.options, action: 'backup' });
  f.sql.exec("INSERT INTO persistent_agent_rollout_event VALUES ('2','101','after'); INSERT INTO persistent_life_event VALUES ('2','101','after'); INSERT INTO persistent_agent_command VALUES ('c','101','CONFIRMED'); UPDATE persistent_agent_rollout_allowlist SET enabled='0'; UPDATE character_meta SET character_role='PRODUCTION'");
  await runCharacterBackup({ ...f.options, action: 'restore', expectedSha256: result.sha256, preimage: join(f.dir, 'preimage.json') });
  assert.equal(f.all('persistent_agent_rollout_event').length, 2);
  assert.equal(f.all('persistent_life_event').length, 2);
  assert.equal(f.all('persistent_agent_command').length, 3);
  assert.equal(f.all('persistent_agent_rollout_allowlist')[0].enabled, '0');
  assert.equal(f.all('character_meta')[0].character_role, 'PRODUCTION');
  assert.equal(f.queries.some(q => /^DELETE FROM `(persistent_agent_command|persistent_agent_rollout_event|persistent_life_event|persistent_agent_rollout_allowlist|character_meta)`/.test(q.sql)), false);
}));

test('disabled SERVER_AGENT fixture_unload endpoint is safe to backup and restore', async () => setup(async f => {
  f.sql.exec("UPDATE persistent_agent_state SET control_owner='SERVER_AGENT',ownership_state='SERVER_AGENT' WHERE char_id='101'");
  let result;
  await assert.doesNotReject(async () => { result = await runCharacterBackup({ ...f.options, action: 'backup' }); });
  await assert.doesNotReject(runCharacterBackup({ ...f.options, action: 'restore', expectedSha256: result.sha256, preimage: join(f.dir, 'preimage.json') }));
}));

test('restored PA revision exceeds both saved and current revisions exactly', async () => setup(async f => {
  addColumn(f, 'persistent_agent_state', 'revision', '9007199254740993');
  const result = await runCharacterBackup({ ...f.options, action: 'backup' });
  f.sql.exec("UPDATE persistent_agent_state SET revision='9007199254740999' WHERE char_id='101'");
  const restored = await runCharacterBackup({ ...f.options, action: 'restore', expectedSha256: result.sha256, preimage: join(f.dir, 'preimage.json') });
  assert.equal(f.all('persistent_agent_state')[0].revision, '9007199254741000');
  await runCharacterBackup({ ...f.options, action: 'restore', file: restored.preimage, expectedSha256: restored.preimageSha256, preimage: join(f.dir, 'second-preimage.json') });
  assert.equal(f.all('persistent_agent_state')[0].revision, '9007199254741001');
  assert.equal(f.all('persistent_agent_state')[1].revision, '9007199254740993');
}));

for (const { name, prepare, code } of [
  { name: 'foreign key', prepare: f => f.catalog.foreign.push({ table: 'inventory', column: 'char_id', parent: 'char', parentColumn: 'char_id' }), code: /SCHEMA_FOREIGN_KEY/ },
  { name: 'account column', prepare: f => { addColumn(f, 'inventory', 'account_id', '11'); }, code: /SCOPE_ACCOUNT/ },
  { name: 'companion link', prepare: f => f.sql.exec("UPDATE `char` SET homun_id='8' WHERE char_id='101'"), code: /SCOPE_COMPANION/ },
  { name: 'pet owner', prepare: f => f.add('pet', [{ pet_id: '8', char_id: '101', account_id: '11' }], ['pet_id']), code: /SCOPE_PET_OWNER/ },
  { name: 'generated column', prepare: f => { f.catalog.tables.find(t => t.name === 'inventory').columns[0].extra = 'STORED GENERATED'; }, code: /SCHEMA_GENERATED/ },
  { name: 'live resident', prepare: f => f.add('persistent_agent_live_status', [{ char_id: '101', resident: '1' }]), code: /PA_RESIDENT/ },
  { name: 'PA instance', prepare: f => f.sql.exec("UPDATE persistent_agent_state SET runtime_instance_id='live' WHERE char_id='101'"), code: /PA_RESIDENT/ },
  { name: 'PA empty not NULL', prepare: f => f.sql.exec("UPDATE persistent_agent_state SET runtime_instance_id='' WHERE char_id='101'"), code: /PA_RESIDENT/ },
  { name: 'PA queued', prepare: f => f.sql.exec("UPDATE persistent_agent_command SET command_status='QUEUED' WHERE char_id='101'"), code: /PENDING_COMMAND/ },
  { name: 'PA running', prepare: f => f.sql.exec("UPDATE persistent_agent_command SET command_status='RUNNING' WHERE char_id='101'"), code: /PENDING_COMMAND/ },
]) test(`review guard refuses ${name}`, async () => setup(async f => {
  prepare(f);
  await assert.rejects(runCharacterBackup({ ...f.options, action: 'backup' }), code);
  assert.equal(f.queries.some(q => q.sql.startsWith('DELETE')), false);
}));

test('review identity account mismatch has an explicit identity rejection', async () => setup(async f => {
  await assert.rejects(runCharacterBackup({ ...f.options, accountId: 11, action: 'backup' }), /IDENTITY_MISMATCH/);
}));

test('review first locking read is the target char before PA or snapshot reads', async () => setup(async f => {
  await runCharacterBackup({ ...f.options, action: 'backup' });
  const first = f.queries.find(q => q.sql.startsWith('SELECT '));
  assert.match(first.sql, /FROM `char` WHERE \(`char_id` IN \(UNHEX\(\?\)\)\) LIMIT 20001 FOR UPDATE$/);
  assert.deepEqual(first.args, ['313031']);
}));

test('review preimage equal to input rejects INPUT_PATH before durable file I/O', async () => setup(async f => {
  const result = await runCharacterBackup({ ...f.options, action: 'backup' });
  await assert.rejects(runCharacterBackup({ ...f.options, action: 'restore', expectedSha256: result.sha256, preimage: f.options.file }), /INPUT_PATH/);
}));

test('review symbolic input link is rejected without following it', async () => setup(async f => {
  const result = await runCharacterBackup({ ...f.options, action: 'backup' });
  const link = join(f.dir, 'linked.json');
  await symlink(f.options.file, link, 'file');
  try {
    await assert.rejects(runCharacterBackup({ ...f.options, file: link, action: 'restore', expectedSha256: result.sha256, preimage: join(f.dir, 'preimage.json') }), /LINK_FORBIDDEN/);
  } finally { await unlink(link); }
}));

async function rewriteBackup(f, change) {
  const saved = JSON.parse(await readFile(f.options.file)); change(saved);
  const bytes = JSON.stringify(saved); await writeFile(f.options.file, bytes);
  return { ...f.options, action: 'restore', expectedSha256: createHash('sha256').update(bytes).digest('hex'), preimage: join(f.dir, 'preimage.json') };
}
test('review saved rows are validated before scope and statistics', async () => setup(async f => {
  await runCharacterBackup({ ...f.options, action: 'backup' });
  const restore = await rewriteBackup(f, saved => { saved.rows.inventory[0].value = 'ZZ'; });
  await assert.rejects(runCharacterBackup(restore), /HEX_INVALID/);
}));
test('review saved table set is complete before any DELETE', async () => setup(async f => {
  await runCharacterBackup({ ...f.options, action: 'backup' });
  const restore = await rewriteBackup(f, saved => { delete saved.rows.skill; });
  await assert.rejects(runCharacterBackup(restore), /SCOPE_TABLE/);
  assert.equal(f.queries.some(q => q.sql.startsWith('DELETE')), false);
}));

for (const guard of ['readback', 'precommit schema']) test(`review ${guard} failure rolls back writes`, async () => setup(async f => {
  const result = await runCharacterBackup({ ...f.options, action: 'backup' });
  f.sql.exec("UPDATE inventory SET value='current' WHERE char_id='101'");
  const before = f.all('inventory');
  if (guard === 'readback') {
    const replace = f.db.replace;
    f.db.replace = async (...args) => { await replace(...args); f.sql.exec("UPDATE inventory SET value='corrupt' WHERE char_id='101'"); };
  } else {
    const inspect = f.db.inspect; let count = 0;
    f.db.inspect = async () => { const catalog = await inspect(); if (++count === 2) catalog.tables[0].columns[0].type = 'bigint'; return catalog; };
  }
  await assert.rejects(runCharacterBackup({ ...f.options, action: 'restore', expectedSha256: result.sha256, preimage: join(f.dir, 'preimage.json') }), guard === 'readback' ? /READBACK_MISMATCH/ : /SCHEMA_MISMATCH/);
  assert.deepEqual(f.all('inventory'), before);
  assert.equal(f.queries.at(-1).sql, 'ROLLBACK');
}));

test('review indirect DELETE uses current companion IDs, not saved IDs', async () => setup(async f => {
  f.add('homunculus', [{ homun_id: '8', char_id: '101' }, { homun_id: '10', char_id: '102' }], ['homun_id']);
  f.add('skill_homunculus', [{ homun_id: '8', id: '1', lv: '1' }, { homun_id: '10', id: '1', lv: '2' }], ['homun_id', 'id']);
  f.sql.exec("UPDATE `char` SET homun_id='8' WHERE char_id='101'");
  const result = await runCharacterBackup({ ...f.options, action: 'backup' });
  f.sql.exec("UPDATE homunculus SET homun_id='9' WHERE char_id='101'; UPDATE skill_homunculus SET homun_id='9' WHERE homun_id='8'; UPDATE `char` SET homun_id='9' WHERE char_id='101'");
  await runCharacterBackup({ ...f.options, action: 'restore', expectedSha256: result.sha256, preimage: join(f.dir, 'preimage.json') });
  assert.deepEqual(f.all('skill_homunculus'), [{ homun_id: '10', id: '1', lv: '2' }, { homun_id: '8', id: '1', lv: '1' }]);
}));

for (const { name, fields } of [
  { name: 'auction', fields: ['seller_id', 'buyer_id'] },
  { name: 'g8l_auction_listing', fields: ['seller_char_id', 'buyer_char_id'] },
  { name: 'g8l_boundary_intent', fields: ['char_id'] },
]) for (const key of fields)
  test(`auction seller and buyer escrow changes through ${name}.${key} refuse restore`, async () => setup(async f => {
    f.add(name, [{ id: '1', ...Object.fromEntries(fields.map(field => [field, field === key ? '101' : '102'])), amount: '1' }], ['id']);
    for (const field of fields) index(f, name, field);
    const result = await runCharacterBackup({ ...f.options, action: 'backup' });
    f.sql.exec(`UPDATE \`${name}\` SET amount='2'`);
    const before = f.all(name);
    await assert.rejects(runCharacterBackup({ ...f.options, action: 'restore', expectedSha256: result.sha256, preimage: join(f.dir, 'preimage.json') }), /VALUE_BOUNDARY_CHANGED/);
    assert.deepEqual(f.all(name), before);
    assert.equal(f.queries.some(q => q.sql.startsWith('DELETE')), false);
  }));

for (const name of ['cart_inventory', 'storage', 'vip_storage', 'guild_storage', 'mail_attachments', 'auction', 'g8l_auction_listing', 'g8l_mail_attachment', 'g8l_auction_item_hold'])
  test(`saved unique_id outside scope in ${name} refuses restore`, async () => setup(async f => {
    addColumn(f, 'inventory', 'unique_id'); f.sql.exec("UPDATE inventory SET unique_id='777' WHERE char_id='101'");
    if (['cart_inventory', 'storage'].includes(name)) {
      addColumn(f, name, 'unique_id');
      if (name === 'cart_inventory') f.sql.exec("INSERT INTO cart_inventory VALUES ('99','102',NULL,'0')");
    } else {
      const owner = name === 'g8l_auction_listing' ? { listing_id: '99', seller_char_id: '102', buyer_char_id: '102' } : name === 'auction' ? { auction_id: '99', seller_id: '102', buyer_id: '102' } : name === 'g8l_auction_item_hold' ? {} : name === 'g8l_mail_attachment' ? { mail_id: '99' } : name === 'mail_attachments' ? { id: '99' } : name === 'guild_storage' ? { id: '99', guild_id: '8' } : { id: '99', account_id: '11' };
      f.add(name, [{ ...owner, unique_id: '0' }], [Object.keys(owner)[0] ?? 'unique_id']);
      for (const key of Object.keys(owner).filter(k => /seller|buyer/.test(k))) index(f, name, key);
      if (name === 'guild_storage') { addColumn(f, 'char', 'guild_id', '7'); index(f, name, 'guild_id'); }
    }
    if (name === 'mail_attachments') {
      f.add('mail', [{ id: '99', dest_id: '102', send_id: '102' }], ['id']); index(f, 'mail', 'dest_id'); index(f, 'mail', 'send_id');
    }
    if (name === 'g8l_mail_attachment') {
      f.add('g8l_mail', [{ mail_id: '99', dest_char_id: '102' }], ['mail_id']); index(f, 'g8l_mail', 'dest_char_id');
    }
    const result = await runCharacterBackup({ ...f.options, action: 'backup' });
    f.sql.exec(`UPDATE inventory SET unique_id='0' WHERE char_id='101'; UPDATE \`${name}\` SET unique_id='777'${name === 'cart_inventory' ? " WHERE char_id='102'" : ''}`);
    await assert.rejects(runCharacterBackup({ ...f.options, action: 'restore', expectedSha256: result.sha256, preimage: join(f.dir, 'preimage.json') }), /VALUE_MOVED_OUTSIDE_SCOPE/);
    assert.equal(f.queries.some(q => q.sql.startsWith('DELETE')), false);
  }));

for (const name of ['mail', 'g8l_mail']) for (const direction of ['added', 'removed'])
  test(`attached inbox ${name} ${direction} refuses restore`, async () => setup(async f => {
    const g8l = name === 'g8l_mail', key = g8l ? 'mail_id' : 'id', dest = g8l ? 'dest_char_id' : 'dest_id', child = g8l ? 'g8l_mail_attachment' : 'mail_attachments';
    f.add(name, [{ [key]: '20', [dest]: direction === 'added' ? '102' : '101', ...(!g8l ? { send_id: '102' } : {}) }], [key]); index(f, name, dest);
    if (!g8l) index(f, name, 'send_id');
    f.add(child, [{ [key]: '20', index: '0', unique_id: '0', amount: '1' }], [key, 'index']);
    const result = await runCharacterBackup({ ...f.options, action: 'backup' });
    f.sql.exec(`UPDATE \`${name}\` SET \`${dest}\`='${direction === 'added' ? '101' : '102'}'`);
    await assert.rejects(runCharacterBackup({ ...f.options, action: 'restore', expectedSha256: result.sha256, preimage: join(f.dir, 'preimage.json') }), /MAIL_ATTACHMENTS_CHANGED/);
    assert.equal(f.queries.some(q => q.sql.startsWith('DELETE')), false);
  }));

test('g8l received mail and attachment restore A while retaining B mail', async () => setup(async f => {
  f.add('g8l_mail', [{ mail_id: '20', dest_char_id: '101', title: 'before' }, { mail_id: '21', dest_char_id: '102', title: 'B' }], ['mail_id']); index(f, 'g8l_mail', 'dest_char_id');
  f.add('g8l_mail_attachment', [{ mail_id: '20', kind: 'ZENY', zeny: '1000', state: 'PENDING' }, { mail_id: '21', kind: 'ZENY', zeny: '2000', state: 'PENDING' }], ['mail_id', 'kind']);
  const result = await runCharacterBackup({ ...f.options, action: 'backup' });
  f.sql.exec("UPDATE g8l_mail_attachment SET state='CLAIMED'; UPDATE `char` SET zeny='9007199254741993' WHERE char_id='101'");
  await runCharacterBackup({ ...f.options, action: 'restore', expectedSha256: result.sha256, preimage: join(f.dir, 'preimage.json') });
  assert.equal(f.all('g8l_mail_attachment')[0].state, 'PENDING');
  assert.equal(f.all('g8l_mail_attachment')[1].state, 'CLAIMED');
  assert.equal(f.all('char')[0].zeny, '9007199254740993');
}));

for (const { name, fields } of [
  { name: 'g8l_auction_listing', fields: ['seller_char_id', 'buyer_char_id'] },
  { name: 'g8l_auction_order', fields: ['buyer_char_id'] },
  { name: 'g8l_auction_order_fill', fields: ['seller_char_id'] },
])
  for (const role of fields) test(`declared ${name}.${role} requires scoped indexes or explicit refusal`, async () => setup(async f => {
    f.add(name, [{ id: '1', ...Object.fromEntries(fields.map(key => [key, key === role ? '101' : '102'])) }], ['id']);
    await assert.rejects(runCharacterBackup({ ...f.options, action: 'backup' }), /SCOPE_INDEX_REQUIRED/);
    for (const key of fields) index(f, name, key);
    const result = await runCharacterBackup({ ...f.options, action: 'backup' });
    const saved = JSON.parse(await readFile(f.options.file));
    assert.equal(saved.guards.boundary[name].count, 1);
    assert.equal(saved.rows[name], undefined);
    f.sql.exec(`UPDATE \`${name}\` SET id='2'`);
    await assert.rejects(runCharacterBackup({ ...f.options, action: 'restore', expectedSha256: result.sha256, preimage: join(f.dir, 'preimage.json') }), /VALUE_BOUNDARY_CHANGED/);
  }));

for (const key of ['seller_char_id', 'buyer_char_id', 'character_id', 'effective_char_id'])
  test(`unclassified ${key} is UNKNOWN_SCOPE even on a known table`, async () => setup(async f => {
    addColumn(f, 'inventory', key, '101');
    await assert.rejects(runCharacterBackup({ ...f.options, action: 'backup' }), /UNKNOWN_SCOPE/);
  }));

test('unregistered table without a char column is also UNKNOWN_SCOPE', async () => setup(async f => {
  f.add('not_registered', [{ id: '1', value: 'x' }], ['id']);
  await assert.rejects(runCharacterBackup({ ...f.options, action: 'backup' }), /UNKNOWN_SCOPE/);
}));

test('registered g8l attachment without its declared parent fails closed', async () => setup(async f => {
  f.add('g8l_mail_attachment', [{ mail_id: '20', kind: 'ITEM', unique_id: '0' }], ['mail_id', 'kind']);
  await assert.rejects(runCharacterBackup({ ...f.options, action: 'backup' }), /SCHEMA_REQUIRED/);
}));

// Per-test cleanup, no runtime or network database.
async function setup(fn) {
  const dir = await mkdtemp(join(tmpdir(), 'character-backup-'));
  const f = fixture();
  try { await fn({ ...f, dir, options: { db: f.db, target, charId: 101, accountId: 10, file: join(dir, 'backup.json') } }); }
  finally { f.close(); await rm(dir, { recursive: true, force: true }); }
}

test('guild stackable count or hash changes refuse restore before any writes', async () => setup(async f => {
  addColumn(f, 'char', 'guild_id', '7');
  f.add('guild_storage', [{ id: '50', guild_id: '7', nameid: '501', amount: '1', unique_id: '0' },
    { id: '60', guild_id: '8', nameid: '501', amount: '1', unique_id: '0' }], ['id']);
  index(f, 'guild_storage', 'guild_id');
  const result = await runCharacterBackup({ ...f.options, action: 'backup' });
  const restore = { ...f.options, action: 'restore', expectedSha256: result.sha256, preimage: join(f.dir, 'preimage.json') };
  f.sql.exec("UPDATE guild_storage SET amount='2' WHERE guild_id='8'");
  await assert.doesNotReject(runCharacterBackup({ ...restore, preimage: join(f.dir, 'unchanged-preimage.json') }));
  f.sql.exec("UPDATE guild_storage SET amount='100' WHERE guild_id='7'; UPDATE inventory SET value='potions-gone' WHERE char_id='101'");
  f.queries.length = 0;
  const before = f.all('inventory');
  await assert.rejects(runCharacterBackup(restore), /SHARED_STORAGE_CHANGED/);
  f.sql.exec("UPDATE guild_storage SET amount='1' WHERE guild_id='7'; INSERT INTO guild_storage VALUES ('51','7','501','100','0')");
  await assert.rejects(runCharacterBackup(restore), /SHARED_STORAGE_CHANGED/);
  assert.deepEqual(f.all('inventory'), before);
  assert.equal(f.all('guild_storage').find(r => r.id === '51').amount, '100');
  assert.equal(f.queries.some(q => q.sql.startsWith('DELETE')), false);
  await assert.rejects(readFile(restore.preimage), { code: 'ENOENT' });
}));

for (const includeAccount of [false, true])
  test(`VIP stackable count or hash changes refuse restore with IncludeAccount=${includeAccount}`, async () => setup(async f => {
    f.sql.exec("UPDATE `char` SET online='0'; UPDATE persistent_agent_state SET agent_enabled='0',control_owner='OPENKORE',ownership_state='OPENKORE',runtime_state='INACTIVE',runtime_instance_id=NULL; UPDATE persistent_agent_command SET command_status='CONFIRMED'");
    f.add('vip_storage', [{ id: '50', account_id: '10', amount: '1', unique_id: '0' },
      { id: '60', account_id: '11', amount: '1', unique_id: '0' }], ['id']);
    const options = { ...f.options, includeAccount };
    const result = await runCharacterBackup({ ...options, action: 'backup' });
    const restore = { ...options, action: 'restore', expectedSha256: result.sha256, preimage: join(f.dir, 'preimage.json') };
    f.sql.exec("UPDATE vip_storage SET amount='2' WHERE account_id='11'");
    await assert.doesNotReject(runCharacterBackup({ ...restore, preimage: join(f.dir, 'unchanged-preimage.json') }));
    f.queries.length = 0;
    f.sql.exec("UPDATE vip_storage SET amount='100' WHERE account_id='10'");
    await assert.rejects(runCharacterBackup(restore), /SHARED_STORAGE_CHANGED/);
    f.sql.exec("UPDATE vip_storage SET amount='1' WHERE account_id='10'; INSERT INTO vip_storage VALUES ('51','10','100','0')");
    await assert.rejects(runCharacterBackup(restore), /SHARED_STORAGE_CHANGED/);
    assert.equal(f.all('vip_storage').find(r => r.id === '51').amount, '100');
    assert.equal(f.queries.some(q => q.sql.startsWith('DELETE')), false);
    await assert.rejects(readFile(restore.preimage), { code: 'ENOENT' });
  }));

test('guild storage cannot be backed up without the character guild ownership key', async () => setup(async f => {
  f.add('guild_storage', [{ id: '50', guild_id: '7', amount: '1' }], ['id']); index(f, 'guild_storage', 'guild_id');
  await assert.rejects(runCharacterBackup({ ...f.options, action: 'backup' }), /SCHEMA_REQUIRED/);
  await assert.rejects(readFile(f.options.file), { code: 'ENOENT' });
}));

for (const name of ['guild_storage', 'vip_storage'])
  test(`shared storage ${name} requires an indexed ownership key`, async () => setup(async f => {
    addColumn(f, 'char', 'guild_id', '7');
    const key = name === 'guild_storage' ? 'guild_id' : 'account_id';
    f.add(name, [{ id: '50', [key]: '7', amount: '1' }], ['id']);
    f.catalog.tables.find(t => t.name === name).indexes = [['id']];
    await assert.rejects(runCharacterBackup({ ...f.options, action: 'backup' }), /SCOPE_INDEX_REQUIRED/);
    await assert.rejects(readFile(f.options.file), { code: 'ENOENT' });
  }));

test('restore refuses an older v3 file without shared storage evidence', async () => setup(async f => {
  await runCharacterBackup({ ...f.options, action: 'backup' });
  const restore = await rewriteBackup(f, saved => { delete saved.guards.sharedStorage; });
  await assert.rejects(runCharacterBackup(restore), /SHARED_STORAGE_CHANGED/);
  assert.equal(f.queries.some(q => q.sql.startsWith('DELETE')), false);
}));

test('storage count or hash changes refuse restore without IncludeAccount', async () => setup(async f => {
  const result = await runCharacterBackup({ ...f.options, action: 'backup' });
  const restore = { ...f.options, action: 'restore', expectedSha256: result.sha256, preimage: join(f.dir, 'preimage.json') };
  f.sql.exec("UPDATE storage SET value='deposit without unique_id'");
  await assert.rejects(runCharacterBackup(restore), /STORAGE_CHANGED/);
  f.sql.exec("UPDATE storage SET value='shared'; INSERT INTO storage VALUES ('5','10','new stack')");
  await assert.rejects(runCharacterBackup(restore), /STORAGE_CHANGED/);
  assert.equal(f.queries.some(q => q.sql.startsWith('DELETE')), false);
}));

test('backup A, change A and online B, restore A only through real adapter SQL', async () => setup(async f => {
  const a = f.all('char')[0], inventory = f.all('inventory')[0];
  const result = await runCharacterBackup({ ...f.options, action: 'backup' });
  f.sql.exec("UPDATE `char` SET zeny='99' WHERE char_id='101'; UPDATE `char` SET zeny='77' WHERE char_id='102'; UPDATE inventory SET value='changed'");
  const b = f.all('char')[1], bi = f.all('inventory')[1];
  const preimage = join(f.dir, 'preimage.json');
  await runCharacterBackup({ ...f.options, action: 'restore', expectedSha256: result.sha256, preimage });
  assert.deepEqual(f.all('char')[0], a);
  assert.deepEqual(f.all('inventory')[0], inventory);
  assert.deepEqual(f.all('char')[1], b);
  assert.deepEqual(f.all('inventory')[1], bi);
  assert.equal(f.all('storage')[0].value, 'shared');
  const saved = JSON.parse(await readFile(f.options.file));
  assert.equal(saved.rows.char.length, 1);
  assert.equal(saved.rows.storage, undefined);
  assert.equal(saved.rows.login, undefined);
  const before = JSON.parse(await readFile(preimage));
  assert.equal(before.rows.char[0].zeny, '3939');
  assert.equal(f.queries.some(q => q.sql.startsWith('LOCK TABLES')), false);
}));

for (const [name, sql, code] of [
  ['online target', "UPDATE `char` SET online='1' WHERE char_id='101'", /ONLINE_NOT_OFFLINE/],
  ['PA enabled', "UPDATE persistent_agent_state SET agent_enabled='1' WHERE char_id='101'", /PA_RESIDENT/],
  ['PA runtime', "UPDATE persistent_agent_state SET runtime_state='ACTIVE' WHERE char_id='101'", /PA_RESIDENT/],
  ['PA owner', "UPDATE persistent_agent_state SET control_owner='CLIENT' WHERE char_id='101'", /PA_RESIDENT/],
  ['PA pending', "UPDATE persistent_agent_command SET command_status='ACCEPTED' WHERE char_id='101'", /PENDING_COMMAND/],
]) test(`fail closed: ${name} before any file or DELETE`, async () => setup(async f => {
  f.sql.exec(sql);
  await assert.rejects(runCharacterBackup({ ...f.options, action: 'backup' }), code);
  await assert.rejects(readFile(f.options.file), { code: 'ENOENT' });
  assert.equal(f.queries.some(q => q.sql.startsWith('DELETE')), false);
}));

test('schema mismatch is rejected before preimage or DELETE', async () => setup(async f => {
  const result = await runCharacterBackup({ ...f.options, action: 'backup' });
  f.catalog.tables[0].columns[0].type = 'bigint';
  const preimage = join(f.dir, 'preimage.json');
  await assert.rejects(runCharacterBackup({ ...f.options, action: 'restore', expectedSha256: result.sha256, preimage }), /SCHEMA_MISMATCH/);
  assert.equal(f.queries.some(q => q.sql.startsWith('DELETE')), false);
  await assert.rejects(readFile(preimage), { code: 'ENOENT' });
}));

test('backup contains schema fingerprint and independent literal row count/hash', async () => setup(async f => {
  const result = await runCharacterBackup({ ...f.options, action: 'backup' });
  const saved = JSON.parse(await readFile(f.options.file));
  assert.match(saved.schemaVersion, /^[a-f0-9]{64}$/);
  assert.equal(result.schemaVersion, saved.schemaVersion);
  assert.deepEqual(saved.tables.skill, { count: 1, sha256: '9f72ef87317789632548ddbef169e29c95d78bf8c852785673eb91edb48c3617' });
  assert.equal(saved.rows.persistent_agent_command.length, 1);
  assert.equal(saved.rows.persistent_agent_command[0].command_id, '61');
}));

test('IncludeAccount explicitly restores only storage and account registries; all siblings must be offline', async () => setup(async f => {
  await assert.rejects(runCharacterBackup({ ...f.options, action: 'backup', includeAccount: true }), /ONLINE|PA_RESIDENT/);
  f.sql.exec("UPDATE `char` SET online='0'; UPDATE persistent_agent_state SET agent_enabled='0',control_owner='OPENKORE',ownership_state='OPENKORE',runtime_state='INACTIVE',runtime_instance_id=NULL");
  await assert.rejects(runCharacterBackup({ ...f.options, action: 'backup', includeAccount: true }), /PENDING_COMMAND/);
  f.sql.exec("UPDATE persistent_agent_command SET command_status='CONFIRMED'");
  const result = await runCharacterBackup({ ...f.options, action: 'backup', includeAccount: true });
  const saved = JSON.parse(await readFile(f.options.file));
  assert.equal(saved.rows.storage.length, 1);
  assert.equal(saved.rows.acc_reg_num.length, 1);
  assert.equal(saved.rows.login, undefined);
  f.sql.exec("UPDATE storage SET value='new'; UPDATE acc_reg_num SET value='9'");
  const restore = { ...f.options, action: 'restore', expectedSha256: result.sha256, preimage: join(f.dir, 'preimage.json') };
  await assert.rejects(runCharacterBackup(restore), /ACCOUNT_OPT_IN/);
  await runCharacterBackup({ ...restore, includeAccount: true });
  assert.equal(f.all('storage')[0].value, 'shared');
  assert.equal(f.all('acc_reg_num')[0].value, '7');
}));

test('insert failure rolls back earlier scoped DELETEs and leaves durable current preimage', async () => setup(async f => {
  const result = await runCharacterBackup({ ...f.options, action: 'backup' });
  f.sql.exec("UPDATE inventory SET id='9' WHERE char_id='101'; UPDATE inventory SET id='1' WHERE char_id='102'; UPDATE `char` SET zeny='66' WHERE char_id='101'");
  const before = f.all('inventory'), chars = f.all('char');
  const preimage = join(f.dir, 'preimage.json');
  await assert.rejects(runCharacterBackup({ ...f.options, action: 'restore', expectedSha256: result.sha256, preimage }), /UNIQUE constraint failed/);
  assert.deepEqual(f.all('inventory'), before);
  assert.deepEqual(f.all('char'), chars);
  assert.equal(f.queries.at(-1).sql, 'ROLLBACK');
  assert.equal(JSON.parse(await readFile(preimage)).rows.char[0].zeny, '3636');
}));

test('preimage is a usable rollback backup for the changed A state', async () => setup(async f => {
  const first = await runCharacterBackup({ ...f.options, action: 'backup' });
  f.sql.exec("UPDATE `char` SET zeny='42' WHERE char_id='101'");
  const restored = await runCharacterBackup({ ...f.options, action: 'restore', expectedSha256: first.sha256, preimage: join(f.dir, 'preimage.json') });
  await runCharacterBackup({ ...f.options, action: 'restore', file: restored.preimage, expectedSha256: restored.preimageSha256, preimage: join(f.dir, 'second-preimage.json') });
  assert.equal(f.all('char')[0].zeny, '42');
}));

for (const [name, change, code] of [
  ['hash', f => { f.restore.expectedSha256 = '0'.repeat(64); }, /HASH_MISMATCH/],
  ['target', f => { f.restore.target = { ...target, database: 'other' }; }, /TARGET_MISMATCH/],
  ['identity', f => { f.restore.charId = 102; }, /IDENTITY_MISMATCH/],
  ['relations', f => { f.sql.exec("UPDATE `char` SET party_id='7' WHERE char_id='101'"); }, /RELATION_CHANGED/],
  ['online restore', f => { f.sql.exec("UPDATE `char` SET online='1' WHERE char_id='101'"); }, /ONLINE_NOT_OFFLINE/],
]) test(`restore fail closed: ${String(name)}`, async () => setup(async f => {
  const result = await runCharacterBackup({ ...f.options, action: 'backup' });
  f.restore = { ...f.options, action: 'restore', expectedSha256: result.sha256, preimage: join(f.dir, 'preimage.json') };
  change(f);
  await assert.rejects(runCharacterBackup(f.restore), code);
  assert.equal(f.queries.some(q => q.sql.startsWith('DELETE')), false);
}));

for (const variant of ['neighbor', 'missing', 'account', 'sql', 'online', 'statistics'])
  test(`rehashed malicious file rejected: ${variant}`, async () => setup(async f => {
    await runCharacterBackup({ ...f.options, action: 'backup' });
    const saved = JSON.parse(await readFile(f.options.file));
    if (variant === 'neighbor') saved.rows.inventory[0].char_id = '313032';
    if (variant === 'missing') delete saved.rows.skill;
    if (variant === 'account') saved.rows.storage = [];
    if (variant === 'sql') saved.rows.inventory[0].value = "');DELETE FROM char;--";
    if (variant === 'online') saved.rows.char[0].online = '31';
    if (variant === 'statistics') saved.tables.skill.count = 3;
    const bytes = JSON.stringify(saved); await writeFile(f.options.file, bytes);
    await assert.rejects(runCharacterBackup({ ...f.options, action: 'restore', expectedSha256: createHash('sha256').update(bytes).digest('hex'), preimage: join(f.dir, 'preimage.json') }), /SCOPE|HEX|ONLINE|TABLE_HASH/);
    assert.equal(f.queries.some(q => q.sql.startsWith('DELETE')), false);
  }));

test('unknown character table, nontransactional scope, missing index and triggers fail closed', async () => setup(async f => {
  f.catalog.tables[0].engine = 'MyISAM';
  await assert.rejects(runCharacterBackup({ ...f.options, action: 'backup' }), /TRANSACTIONAL_ENGINE_REQUIRED/);
  f.catalog.tables[0].engine = 'InnoDB';
  f.catalog.tables[0].indexes = [];
  await assert.rejects(runCharacterBackup({ ...f.options, action: 'backup' }), /SCOPE_INDEX_REQUIRED/);
  f.catalog.tables[0].indexes = [['char_id']];
  f.add('unmapped', [{ char_id: '101', value: 'x' }]);
  await assert.rejects(runCharacterBackup({ ...f.options, action: 'backup' }), /UNKNOWN_SCOPE/);
  f.catalog.tables.pop(); f.catalog.triggers.push(['unsafe']);
  await assert.rejects(runCharacterBackup({ ...f.options, action: 'backup' }), /TRIGGER/);
}));

test('IncludeAccount refuses incubating pet eggs in shared storage', async () => setup(async f => {
  f.sql.exec("UPDATE `char` SET online='0'; UPDATE persistent_agent_state SET agent_enabled='0',control_owner='OPENKORE',ownership_state='OPENKORE',runtime_state='INACTIVE',runtime_instance_id=NULL; UPDATE persistent_agent_command SET command_status='CONFIRMED'; ALTER TABLE storage ADD card0 TEXT DEFAULT '256'");
  f.catalog.tables.find(t => t.name === 'storage').columns.push({ name: 'card0', type: 'text', extra: '', nullable: 'YES' });
  await assert.rejects(runCharacterBackup({ ...f.options, action: 'backup', includeAccount: true }), /PET_EGG_ACCOUNT_SCOPE_UNSUPPORTED/);
}));

test('character-keyed PA gacha rows restore without touching online neighbor rows', async () => setup(async f => {
  f.add('persistent_agent_live_gacha', [{ char_id: '101', account_id: '10', snapshot_json: 'before A' }, { char_id: '102', account_id: '10', snapshot_json: 'before B' }]);
  let result;
  await assert.doesNotReject(async () => { result = await runCharacterBackup({ ...f.options, action: 'backup' }); });
  f.sql.exec("UPDATE persistent_agent_live_gacha SET snapshot_json='changed'");
  await runCharacterBackup({ ...f.options, action: 'restore', expectedSha256: result.sha256, preimage: join(f.dir, 'preimage.json') });
  assert.equal(f.all('persistent_agent_live_gacha')[0].snapshot_json, 'before A');
  assert.equal(f.all('persistent_agent_live_gacha')[1].snapshot_json, 'changed');
}));

test('upstream bonus_script without a primary key preserves duplicate target rows', async () => setup(async f => {
  f.sql.exec("CREATE TABLE bonus_script (char_id TEXT,script TEXT); CREATE INDEX bonus_char ON bonus_script(char_id); INSERT INTO bonus_script VALUES ('101','same'),('101','same'),('102','other')");
  f.catalog.tables.push({ name: 'bonus_script', engine: 'InnoDB', columns: ['char_id', 'script'].map(name => ({ name, type: 'text', extra: '', nullable: 'YES' })), unique: [], indexes: [['char_id']] });
  let result;
  await assert.doesNotReject(async () => { result = await runCharacterBackup({ ...f.options, action: 'backup' }); });
  f.sql.exec("UPDATE bonus_script SET script='changed'");
  await runCharacterBackup({ ...f.options, action: 'restore', expectedSha256: result.sha256, preimage: join(f.dir, 'preimage.json') });
  const rows = f.sql.prepare('SELECT char_id,script FROM bonus_script ORDER BY char_id').all().map(r => ({ ...r }));
  assert.deepEqual(rows, [{ char_id: '101', script: 'same' }, { char_id: '101', script: 'same' }, { char_id: '102', script: 'changed' }]);
}));

test('backup and preimage never overwrite existing artifacts', async () => setup(async f => {
  const result = await runCharacterBackup({ ...f.options, action: 'backup' });
  await assert.rejects(runCharacterBackup({ ...f.options, action: 'backup' }), { code: 'EEXIST' });
  const preimage = join(f.dir, 'preimage.json'); await writeFile(preimage, 'keep');
  await assert.rejects(runCharacterBackup({ ...f.options, action: 'restore', expectedSha256: result.sha256, preimage }), { code: 'EEXIST' });
  assert.equal(await readFile(preimage, 'utf8'), 'keep');
  assert.equal(f.queries.some(q => q.sql.startsWith('DELETE')), false);
}));
