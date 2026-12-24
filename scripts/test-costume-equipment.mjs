// Real Dashboard functions and transport, isolated from startup SQL and services.
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import vm from 'node:vm';
import { test } from 'node:test';
import { createHash } from 'node:crypto';
import { allocationPayload } from '../ops/ro-stack/command-admission.mjs';
import { ITEM_ACTIONS } from '../ops/ro-stack/command-table.mjs';
import { SERVER_AGENT_OWNER } from '../ops/ro-stack/persistent-agent/web-canary.mjs';
import { generate, generateEntries, appendMissing, readPool, costumeLocations } from './generate-gacha-costume-index.mjs';
import { resolveItemAsset, resolveEquipmentAsset } from '../ops/ro-stack/ro-asset-resolver.mjs';
import { handleGachaRequest } from '../ops/ro-stack/gacha-transaction.mjs';
import { assertHandlerNativeWaitAllowed, withLegacyHandlerNativeWaitPermit } from '../ops/ro-stack/persistent-agent/handler-native-wait-context.mjs';
import { randomUUID } from 'node:crypto';
import { activeRequestIntent } from '../ops/ro-stack/command-request-intent.mjs';
import { databaseQueueFull } from '../ops/ro-stack/dashboard-query-monitor.mjs';
import { buildCommandView, createCommandResultPush } from '../ops/ro-stack/command-result-push.mjs';
import { enqueueCommand } from '../ops/ro-stack/command-queue-writer.mjs';
import { commandWriteGrant, createCommandGate } from '../ops/ro-stack/command-gate.mjs';
import { playerPageSource } from './lib/player-page-source.mjs';
const gate = createCommandGate({ mode: 'enforce' });

const read = (file) => fs.readFileSync(new URL('../' + file, import.meta.url), 'utf8');
const source = read('ops/ro-stack/dashboard.mjs') + '\n' + read('ops/ro-stack/character-query.mjs');
const client = playerPageSource();
const record = JSON.parse(read('docs/project-control/world-tree-gacha-v1-private-assets.json'));
const pool = readPool(read('docs/ro-asset-index/gacha-costume-pool.tsv'));
const plain = (value) => JSON.parse(JSON.stringify(value));
function actual(text, name) {
  const match = text.match(new RegExp(`^(?:async )?function ${name}\\([^]*?^}`, 'm'));
  assert.ok(match, name);
  return match[0];
}
function constant(text, name, shape = '\\[') {
  const match = text.match(new RegExp(`^const ${name} = ${shape}[^]*?^[}\\]];`, 'm'));
  assert.ok(match, name);
  return match[0];
}
class HttpError extends Error {
  constructor(status, code) { super(code); this.status = status; }
}
// B2 (D31): the equipment command is admitted with the push-mirror revision (STATE_REVISION, dashboard.mjs:3868), written by
// the one production writer (command-queue-writer.mjs enqueueCommand behind command-gate.mjs commandWriteGrant) and its first
// view is the QUEUED row built by command-result-push.mjs buildCommandView; Native's pushed row moves it on (rAthena clif.cpp
// packet_db dispatch). getOwnershipCommand is the const alias of readOwnershipCommand (dashboard.mjs:3795, 3845).
// Only the SQL text channel and the push-mirror state are fixture inputs.
function dashboard({ mirror = { epoch: 'e1', f: { rev: 100 } } } = {}) {
  const wakes = [];
  const broker = { settings: { commandSource: 'web' }, byCharacter: new Map(), // pa-notify-relay.mjs:350 default
    relay: { get healthy() { return mirror !== null; }, position: () => mirror }, live: { mirror: () => mirror },
    expectWake: (charId, commandId) => wakes.push(['expect', charId, commandId]),
    clearWake: (charId, commandId) => wakes.push(['clear', charId, commandId]) };
  const context = vm.createContext({
    // Real guard API (no HTTP scope here, so legal): the extracted Dashboard source calls it at wait entries.
    assertHandlerNativeWaitAllowed, withLegacyHandlerNativeWaitPermit,
    ITEM_ACTIONS,
    resolveItemAsset, localizedItemName: (_id, name) => name,
    createHash, randomUUID, HttpError, runtimeMode: 'production',
    instanceId: () => 'isolated-costume',
    farmOperations: { assertCurrent() {} }, notifyPersistentAgentCommand() { wakes.push(['notify']); },
    ownershipActions: new Set(['equip_item', 'unequip_item']), rolloutGatedActions: new Set(),
    nativeSupplyPolicyCommandEnabled: false, isKafraAction: () => false, isGachaAction: () => false,
    CHAT_ACTIONS: new Set(), EMOTION_ACTIONS: new Set(), AUCTION_ACTIONS: {},
    worldTree: { ownsAction: () => false }, escapeSql: (value) => String(value).replaceAll("'", "''"),
    commandIdPattern: /^[a-f0-9]{8}-[a-f0-9]{4}-[a-f0-9]{4}-[a-f0-9]{4}-[a-f0-9]{12}$/,
    stateSseBroker: broker, serviceEntryAdmission: Symbol('service-entry-admission'),
    activeRequestIntent, databaseQueueFull, buildCommandView, enqueueCommand, commandWriteGrant, allocationPayload, SERVER_AGENT_OWNER,
    wakes,
  });
  context.commandResultPush = createCommandResultPush({ sql: (...args) => context.sql(...args), broker, log() {} });
  vm.runInContext([
    constant(source, 'equipmentCatalog', '\\{'), constant(source, 'inventoryCatalog', '\\{'),
    constant(source, 'equipSlots'),
    'const noviceOnlyEquipmentIds = new Set([1243,2112,2352,2414,2510,5055]);',
    'const noviceEquipmentJobIds = new Set([0,23,4190]);',
    source.match(/^const STATE_REVISION = Symbol\('push-mirror\.revision'\);$/m)[0],
    ...['indexedCatalogEntry', 'catalogEntry', 'inventoryItemFacts', 'equipmentRestriction', 'equipmentSlot',
      'serverAgentInventoryItems', 'liveEquipment', 'findInventoryEntry', 'queueItemAction',
      'parseOwnershipCommandRow', 'readOwnershipCommand', 'buildAgentCommandInsertSql',
      'queueOwnershipCommand'].map((name) => actual(source, name)),
    source.match(/^const getOwnershipCommand = readOwnershipCommand;$/m)[0],
    'globalThis.getOwnershipCommand = getOwnershipCommand;', // a script const is not a context property
  ].join('\n'), context, { timeout: 2000 });
  return context;
}

test('all 2767 pool IDs resolve as costume equipment with recorded private icons', () => {
  assert.equal(pool.length, 2767);
  const icons = new Map(record.files.map((entry) => [entry.path, entry]));
  for (const [id, name] of pool) {
    const item = resolveItemAsset(id), equipment = resolveEquipmentAsset(id);
    assert.equal(item.category, 'equipment', String(id));
    assert.equal(equipment.itemId, id);
    assert.equal(item.name, /^\d+$/.test(name) || !name ? item.aegisName : name);
    assert.ok(item.equipLocations.length > 0);
    assert.ok(item.equipLocations.every((location) => costumeLocations[location]));
    assert.equal(item.asset.webPath, `/api/gacha/assets/gods/item-icons/${id}.png`);
    assert.equal(item.asset.webSha256, icons.get(`gods/item-icons/${id}.png`).sha256);
  }
});

test('catalogEntry 20516 / 20521 and Native inventory projection permit equipment actions', () => {
  const context = dashboard();
  for (const id of [20516, 20521]) {
    const item = context.catalogEntry(id);
    assert.equal(item.category, 'equipment');
    assert.deepEqual(plain(item.equipLocations), ['Costume_Garment']);
    assert.ok(item.name);
    const projected = context.serverAgentInventoryItems({ inventory: [{ itemId: id,
      inventoryIndex: 7, inventoryGeneration: 40, amount: 1, equipMask: 0, identified: true }] }, 0)[0];
    assert.equal(projected.canEquip, true);
    assert.equal(projected.equippable, true);
    assert.equal(projected.equipTarget, 8192);
    assert.equal(projected.equipMask, 0, 'target slot does not imply the item is equipped');
  }
  assert.equal(context.catalogEntry(99999999), null);
});

test('four costume bits match server, client and functional equipment markup', () => {
  const context = dashboard();
  const front = vm.createContext({});
  vm.runInContext(constant(client, 'equipmentSlotBits') + '\n' + actual(client, 'itemEquipmentEntry'), front);
  const html = read('ops/ro-stack/dashboard/index.html');
  for (const [bit, slot] of Object.values(costumeLocations)) {
    assert.equal(context.equipmentSlot(bit), slot);
    assert.equal(front.itemEquipmentEntry({ equipMask: bit }).slot, slot);
    assert.match(html, new RegExp(`class="equip-slot"[^>]*data-slot="${slot}"`));
  }
  assert.equal(context.equipmentSlot(256), 'headTop');
  assert.equal(context.equipmentSlot(0), 'unknown');
});

test('actual equip/unequip queue retains identity and Native-confirmed costume slot', async () => {
  const context = dashboard();
  const account = { accountId: 2000102, characterId: 150069 };
  const commandId = '17100000-0000-4000-8000-000000000001';
  let row, stored, status = 'QUEUED', writes = 0;
  context.readAgentStateRow = async () => assert.fail('the equipment revision comes from the push mirror, not a state SELECT');
  context.currentCharacterLiveSnapshot = async () => ({ serverAgentReadModel: true, jobId: 0,
    inventory: context.serverAgentInventoryItems({ inventory: [row] }, 0) });
  context.sql = async (query) => {
    if (query.startsWith('INSERT IGNORE INTO persistent_agent_command ')) {
      const m = query.match(/VALUES \('([^']+)',(\d+),'([^']+)','([^']+)','([^']+)',(\d+),'QUEUED',CURRENT_TIMESTAMP\(3\)\); SELECT ROW_COUNT\(\), LAST_INSERT_ID\(\);$/);
      assert.ok(m, 'one INSERT with its row count in the same call'); writes++;
      stored = { id: m[1], charId: Number(m[2]), action: m[3], payload: JSON.parse(m[4]), hash: m[5], revision: Number(m[6]) };
      return `1\t${50 + writes}`;
    }
    if (query.startsWith('SELECT c.command_id,'))
      return [stored.id, stored.charId, stored.action, stored.revision, status, '', status === 'CONFIRMED' ? 101 : '', '', ''].join('\t');
    assert.fail('unexpected SQL double query');
  };
  for (const [location, [bit, slot]] of Object.entries(costumeLocations)) {
    const itemId = resolveItemAsset(pool.find(([id]) => resolveItemAsset(id).equipLocations.includes(location))[0]).itemId;
    row = { itemId, inventoryIndex: 7, inventoryGeneration: 40, amount: 1, equipMask: 0, identified: true };
    // The real front door (command-gate.mjs, enforce): POST /api/item-action {action} grants only its registered write.
    const request = (action, changes = {}) => gate.dispatch({ method: 'POST', path: '/api/item-action', body: { action } },
      () => context.queueItemAction(account,
        { action, inventoryIndex: 7, inventoryGeneration: 39, commandId, itemId: 909, equipMask: 16, ...changes }));
    const wakesBefore = context.wakes.length;
    const queued = await request('equip');
    assert.equal(queued.status, 'QUEUED');
    assert.equal(queued.commandId, commandId);
    assert.equal(queued.resultingRevision, null, 'admission is not a result');
    assert.equal(stored.action, 'equip_item');
    assert.equal(stored.revision, 100, 'expected revision is the push-mirror revision');
    assert.deepEqual(stored.payload, { itemId, inventoryIndex: 7, inventoryGeneration: 39 });
    assert.deepEqual(context.wakes.slice(wakesBefore), [['expect', 150069, commandId], ['notify']], 'the storing request wakes Native once');
    assert.equal(context.commandResultPush.has(150069, commandId), true, 'registered for the pushed row');
    assert.equal(row.equipMask, 0, 'queue acceptance does not equip');
    status = 'CONFIRMED';
    assert.equal((await context.getOwnershipCommand(account, account.characterId, commandId)).resultingRevision, 101);
    row.equipMask = bit; // authoritative readback fixture, not a Web mutation
    assert.equal(context.liveEquipment(context.serverAgentInventoryItems({ inventory: [row] }, 0))[0].slot, slot);
    status = 'QUEUED';
    await request('unequip');
    assert.equal(stored.action, 'unequip_item');
    assert.deepEqual(stored.payload, { itemId, inventoryIndex: 7, inventoryGeneration: 39 });
    const before = writes;
    await assert.rejects(request('equip'), /目前無法穿上/);
    row.equipMask = 0;
    await assert.rejects(request('unequip'), /目前未穿戴/);
    await assert.rejects(request('equip', { inventoryIndex: 99 }), /尚未同步/);
    assert.equal(writes, before);
  }
  // Outside the registered route no grant exists: the writer refuses before SQL.
  row.equipMask = 0;
  const before = writes;
  await assert.rejects(context.queueItemAction(account, { action: 'equip', inventoryIndex: 7, inventoryGeneration: 39, commandId }),
    /COMMAND_WRITE_UNGRANTED/);
  assert.equal(writes, before);
});

test('equipment admission without a push-mirror revision is refused before any write', async () => {
  const context = dashboard({ mirror: null });
  const row = { itemId: 20516, inventoryIndex: 7, inventoryGeneration: 40, amount: 1, equipMask: 0, identified: true };
  context.currentCharacterLiveSnapshot = async () => ({ serverAgentReadModel: true, jobId: 0,
    inventory: context.serverAgentInventoryItems({ inventory: [row] }, 0) });
  context.sql = async () => assert.fail('no SQL before the mirror revision exists');
  await assert.rejects(context.queueItemAction({ accountId: 2000102, characterId: 150069 },
    { action: 'equip', inventoryIndex: 7, inventoryGeneration: 40, commandId: '17100000-0000-4000-8000-000000000002' }),
  (error) => error.status === 503);
  assert.deepEqual(context.wakes, []);
});

const roAssetResolver = {
  resolveEquipmentAsset,
  resolveItemIcon: (itemId) => resolveItemAsset(itemId)?.asset?.webPath,
  resolveItemName: (item, aliases) => aliases[item.name] ?? item.name ?? resolveItemAsset(item.itemId)?.name ?? '',
  bindItemName(node, item, format, aliases) {
    node.textContent = format(this.resolveItemName(item, aliases));
  },
};
const itemDetailClient = [
  constant(client, 'names', '\\{'),
  client.match(/^function localizedItemDisplayName\(.*\}$/m)[0],
  client.match(/^const bindItemName = .*;$/m)[0],
  ...['descriptionArtOf', 'attachItemDetailData'].map((name) => actual(client, name)),
].join('\n');

test('shared detail attachment carries costume image, facts and unequip action', () => {
  const context = vm.createContext({ window: { roAssetResolver } });
  vm.runInContext(itemDetailClient, context);
  const node = { dataset: {} };
  context.attachItemDetailData(node, { itemId: 20516, category: 'equipment', equipped: true }, resolveEquipmentAsset(20516));
  assert.equal(node.dataset.cardArtSource, '/api/gacha/assets/gods/item-icons/20516.png');
  assert.ok(node.dataset.itemDescription.includes('Costume_Garment'));
  assert.equal(node.dataset.itemAction, 'unequip');
  assert.match(actual(client, 'setEquipment'), /attachItemDetailData\(slot,/);
  assert.match(actual(client, 'setupCardArtPreview'), /\.equip-slot\[data-card-art-source\]/);
});

test('actual equipment renderer fills every occupied costume slot and clears stale details', () => {
  const slots = new Map(Object.values(costumeLocations).map(([, name]) => [name, {
    dataset: {}, classList: { add() {}, remove() {} }, label: {},
    querySelector(selector) { return selector === 'b' ? this.label : null; }, querySelectorAll: () => [],
    removeAttribute() {}, prepend(icon) { this.icon = icon; },
  }]));
  const labels = new Map();
  const item = { itemId: 20516, inventoryIndex: 7, inventoryGeneration: 40,
    equipMask: 1024 | 2048 | 4096 | 8192, equipped: true, category: 'equipment', name: '服飾', refine: 0 };
  const context = vm.createContext({
    window: { roAssetResolver }, characterShowcase: {},
    jobNames: { 0: '初心者' }, preloadCharacterShowcase: async () => {}, inventoryItems: [item],
    $: (key) => { if (!labels.has(key)) labels.set(key, {}); return labels.get(key); },
    document: { querySelectorAll: () => [...slots.values()],
      querySelector: (selector) => slots.get(selector.match(/data-slot="([^"]+)"/)[1]), createElement: () => ({}) },
    equipmentTooltip: () => '服飾資訊',
    inventoryIdentityOf: (entry) => entry ?? {}, hasInventoryIdentity: (entry) => Number.isInteger(entry.inventoryIndex),
  });
  vm.runInContext([constant(client, 'equipmentSlotBits'), itemDetailClient, actual(client, 'setEquipment')].join('\n'), context);
  context.setEquipment({ classId: 0, name: 'fixture' }, [item], {});
  for (const slot of slots.values()) {
    assert.equal(slot.dataset.action, 'unequip');
    assert.equal(slot.dataset.inventoryIndex, '7');
    assert.equal(slot.dataset.inventoryGeneration, '40');
    assert.equal(slot.__roItemDetail.item.inventoryIndex, 7);
    assert.equal(slot.icon.src, '/api/gacha/assets/gods/item-icons/20516.png');
    assert.ok(slot.dataset.cardArtSource);
  }
  context.setEquipment({ classId: 0, name: 'fixture' }, [], {});
  for (const slot of slots.values()) {
    assert.equal(slot.dataset.action, undefined);
    assert.equal(slot.dataset.cardArtSource, undefined);
    assert.equal(slot.__roItemDetail, undefined);
    assert.equal(slot.label.textContent, '未裝備');
  }
});

test('generator appends deterministically, preserves previous entries and validates Native locations', () => {
  const before = '{"schemaVersion":1,"kind":"items","updatedAt":"old","entries":[{"itemId":20521,"canonicalZhHant":"既有中文","keep":true}]}\n';
  const db = { Body: [20516, 20521].map((Id) => ({ Id, AegisName: `C_${Id}`, Name: `Costume ${Id}`, Type: 'Armor',
    Locations: { Costume_Garment: true }, EquipLevelMin: 7, Jobs: { Novice: true } })) };
  const entries = generateEntries([[20521, '稽核名稱'], [20516, '稽核名稱']], db, [JSON.parse(before)], record);
  assert.equal(entries[0].canonicalZhHant, '既有中文');
  assert.equal(entries[1].requiredLevel, 7);
  assert.deepEqual(entries[1].jobs, { Novice: true });
  const output = appendMissing(before, entries);
  assert.equal(output, appendMissing(output, entries));
  assert.deepEqual(JSON.parse(output).entries[0], JSON.parse(before).entries[0]);
  assert.ok(output.startsWith(before.slice(0, before.indexOf(']}'))));
  assert.throws(() => generateEntries([[9, '']], db, [], record), /NATIVE_ITEM_MISSING/);
  db.Body[0].Locations = { Armor: true };
  assert.throws(() => generateEntries([[20516, '']], db, [], record), /NOT_COSTUME/);
});

test('generator reads YAML and writes both schemas with repeatable bytes', () => {
  const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'g171-costume-index-'));
  try {
    const poolFile = path.join(tmp, 'pool.tsv'), itemDbFile = path.join(tmp, 'item_db_equip.yml');
    fs.writeFileSync(poolFile, 'itemId\tname\n20516\t稽核名稱\n');
    fs.writeFileSync(itemDbFile, 'Body:\n  - Id: 20516\n    AegisName: C_Wings_of_Michael\n    Type: Armor\n    Trade:\n      NoDrop: true\n    Trade:\n      NoSell: true\n    Locations:\n      Costume_Garment: true\n');
    for (const kind of ['items', 'equipment']) fs.writeFileSync(path.join(tmp, `${kind}.json`), JSON.stringify({ schemaVersion: 1, kind, entries: [] }));
    assert.equal(generate({ poolFile, itemDbFile, indexDir: tmp }).poolCount, 1);
    const first = fs.readFileSync(path.join(tmp, 'items.json'));
    generate({ poolFile, itemDbFile, indexDir: tmp });
    assert.deepEqual(first, fs.readFileSync(path.join(tmp, 'items.json')));
    assert.equal(JSON.parse(first).entries[0].equipMask, 8192);
  } finally { fs.rmSync(tmp, { recursive: true, force: true }); }
});

test('private inventory icon route authenticates and serves pinned bytes with transactions disabled', async () => {
  const request = { method: 'GET', headers: {} };
  const route = new URL('http://fixture/api/gacha/assets/gods/item-icons/20516.png');
  const dependencies = { HttpError };
  await assert.rejects(handleGachaRequest(request, {}, null, route, dependencies), (error) => error.status === 401);
  const missing = new URL('http://fixture/api/gacha/assets/gods/not-recorded.png');
  await assert.rejects(handleGachaRequest(request, {}, { accountId: 1 }, missing, dependencies), (error) => error.status === 404);
  if (!process.env.GACHA_PRIVATE_ASSET_ROOT) throw Error('GACHA_PRIVATE_ASSET_ROOT is required for the exact private icon check');
  for (const id of [20516, 20521]) {
    const url = new URL(`http://fixture${resolveItemAsset(id).asset.webPath}`);
    const response = { writeHead(status, headers) { this.status = status; this.headers = headers; }, end(body) { this.body = body; } };
    assert.equal(await handleGachaRequest(request, response, { accountId: 1 }, url, dependencies), true);
    assert.equal(response.status, 200);
    assert.equal(response.headers['Content-Type'], 'image/png');
    assert.equal(createHash('sha256').update(response.body).digest('hex'), resolveItemAsset(id).asset.webSha256);
  }
});
