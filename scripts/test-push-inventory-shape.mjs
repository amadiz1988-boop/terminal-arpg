import { commandWriteGrant, enqueueCommand, registeredQueue } from './fixtures/command-gate-runtime.mjs';
// G8L-211 P-EQUIP: Native inventory slots (eq/rf/c) and the worn list reach the /api/state item shapes, on the
// server read model (queueItemAction equip/unequip rules, /api/state equipment) and in the browser project().
// One table drives both sides. Real dashboard.mjs / app.js functions, isolated from startup SQL and services.
import assert from 'node:assert/strict';
import fs from 'node:fs';
import vm from 'node:vm';
import { createHash } from 'node:crypto';
import test from 'node:test';
import { createPushReadModel } from '../ops/ro-stack/dashboard-push-read-model.mjs';
import { activeRequestIntent } from '../ops/ro-stack/command-request-intent.mjs';
import { buildCommandView } from '../ops/ro-stack/command-result-push.mjs';
import { mergeFields } from '../ops/ro-stack/pa-live-projection.mjs';
import { allocationPayload } from '../ops/ro-stack/command-admission.mjs';
import { ITEM_ACTIONS } from '../ops/ro-stack/command-table.mjs';
import { SERVER_AGENT_OWNER } from '../ops/ro-stack/persistent-agent/web-canary.mjs';
import { resolveItemAsset, resolveEquipmentAsset } from '../ops/ro-stack/ro-asset-resolver.mjs';
import { assertHandlerNativeWaitAllowed, withLegacyHandlerNativeWaitPermit } from '../ops/ro-stack/persistent-agent/handler-native-wait-context.mjs';
import {loadDashboardCore} from './lib/load-dashboard-core.mjs';
import { playerPageSource } from './lib/player-page-source.mjs';

const read = (file) => fs.readFileSync(new URL('../' + file, import.meta.url), 'utf8');
const source = read('ops/ro-stack/dashboard.mjs') + '\n' + read('ops/ro-stack/character-query.mjs');
const client = playerPageSource();
const plain = (value) => (value === undefined ? undefined : JSON.parse(JSON.stringify(value)));
const pick = (item, keys) => Object.fromEntries(keys.map((key) => [key, plain(item?.[key])]));
function actual(text, name, optional = false) {
  const match = text.match(new RegExp(`^(?:async )?function ${name}\\([^]*?^}`, 'm'));
  if (!match && optional) return '';
  assert.ok(match, name);
  return match[0];
}
function constant(text, name, shape = '\\[') {
  const match = text.match(new RegExp(`^const ${name} = ${shape}[^]*?^[}\\]];`, 'm'));
  assert.ok(match, name);
  return match[0];
}
const line = (text, prefix) => text.split(/\r?\n/).find((row) => row.startsWith(prefix)) ?? assert.fail(prefix);

// Native item_json samples (persistent_agent_notify.hpp): since #67 eq is always sent (an older map omits it at 0);
// rf/at/b/c only when non-zero. Absent = 0; a slot object replaces the whole slot.
const GEN = 41, CID = 150069;
const TABLE = [
  { slot: { i: 2, id: 1201, n: 1 }, category: 'equipment',
    want: { inventoryIndex: 2, itemId: 1201, amount: 1, equipped: false, equipMask: 0, refine: 0, cardIds: [] } },
  { slot: { i: 3, id: 1201, n: 1, eq: 2 }, category: 'equipment',
    want: { inventoryIndex: 3, itemId: 1201, amount: 1, equipped: true, equipMask: 2, refine: 0, cardIds: [] } },
  { slot: { i: 4, id: 2302, n: 1, rf: 7, c: [4006, 0, 0, 0] }, category: 'equipment',
    want: { inventoryIndex: 4, itemId: 2302, amount: 1, equipped: false, equipMask: 0, refine: 7, cardIds: [4006, 0, 0, 0] } },
  { slot: { i: 5, id: 501, n: 12 }, category: 'consumable',
    want: { inventoryIndex: 5, itemId: 501, amount: 12, equipped: false, equipMask: 0, refine: 0, cardIds: [] } },
  { slot: { i: 6, id: 2101, n: 1, rf: 4, at: 1, b: 4, eq: 32 }, category: 'equipment',
    want: { inventoryIndex: 6, itemId: 2101, amount: 1, equipped: true, equipMask: 32, refine: 4, cardIds: [] } },
  { slot: { i: 7, id: 4006, n: 2 }, category: 'card',
    want: { inventoryIndex: 7, itemId: 4006, amount: 2, equipped: false, equipMask: 0, refine: 0, cardIds: [] } },
  { slot: { i: 8, id: 20516, n: 1 }, category: 'equipment',
    want: { inventoryIndex: 8, itemId: 20516, amount: 1, equipped: false, equipMask: 0, refine: 0, cardIds: [] } },
];
const WANT_KEYS = Object.keys(TABLE[0].want);
const WORN = [[2, 1201, 0], [32, 2101, 4]];

class HttpError extends Error {
  constructor(status, code) { super(code); this.status = status; }
}
// Server side: the real pushReadModel wiring line of dashboard.mjs over a relay mirror holding one frame.
function dashboard(frame) {
  const context = vm.createContext({ commandWriteGrant, enqueueCommand, allocationPayload, SERVER_AGENT_OWNER,
    // Real guard API (no HTTP scope here, so legal): the extracted Dashboard source calls it at wait entries.
    assertHandlerNativeWaitAllowed, withLegacyHandlerNativeWaitPermit,
    ITEM_ACTIONS,
    resolveItemAsset, localizedItemName: (_id, name) => name, createHash, HttpError, runtimeMode: 'production',
    instanceId: () => 'isolated-p-equip', createPushReadModel, activeRequestIntent, buildCommandView,
    // G8L-211 P-ASYNC-Q: names the sliced code now uses (mirror revision symbol, W2 view builder).
    stateSseBroker: { relay: { healthy: true, position: (id) => (id === CID ? frame : null) }, live: { mirror: (id) => (id === CID ? frame : null) }, expectWake() {} },
    farmOperations: { assertCurrent() {} }, notifyPersistentAgentCommand() {},
    ownershipActions: new Set(['equip_item', 'unequip_item']), rolloutGatedActions: new Set(),
    nativeSupplyPolicyCommandEnabled: false, isKafraAction: () => false, isGachaAction: () => false,
    CHAT_ACTIONS: new Set(), EMOTION_ACTIONS: new Set(), AUCTION_ACTIONS: {},
    worldTree: { ownsAction: () => false }, escapeSql: (value) => String(value).replaceAll("'", "''"),
    commandIdPattern: /^[a-f0-9]{8}-[a-f0-9]{4}-[a-f0-9]{4}-[a-f0-9]{4}-[a-f0-9]{12}$/,
  });
  // G8L-211 W2-A: queue registers the command with the result push; the browser view reads it through readView.
  context.commandResultPush = { register() {}, unregister() {}, has: () => false,
    readView: (viewer, charId, commandId) => context.readOwnershipCommand(viewer, charId, commandId) };
  vm.runInContext([
    constant(source, 'equipmentCatalog', '\\{'), constant(source, 'inventoryCatalog', '\\{'),
    constant(source, 'equipSlots'),
    'const noviceOnlyEquipmentIds = new Set([1243,2112,2352,2414,2510,5055]);',
    'const noviceEquipmentJobIds = new Set([0,23,4190]);',
    actual(source, 'inventoryItemFacts'),
    ...['indexedCatalogEntry', 'catalogEntry', 'equipmentRestriction', 'serverAgentInventoryItems', 'equipmentSlot', 'mergeLiveInventory',
      'liveEquipment', 'findInventoryEntry', 'currentCharacterLiveSnapshot', 'queueItemAction',
      'parseOwnershipCommandRow', 'readOwnershipCommand', 'getOwnershipCommandView', 'ownershipCommandReadback', 'buildAgentCommandInsertSql',
      'queueOwnershipCommand'].map((name) => actual(source, name)),
    line(source, 'const getOwnershipCommand = readOwnershipCommand;'),
    line(source, 'const STATE_REVISION = '),
    line(source, 'const pushReadModel = createPushReadModel('),
  ].join('\n'), context, { timeout: 2000 });
  context.queueOwnershipCommand = registeredQueue(context.queueOwnershipCommand);
  return context;
}
const nativeFrame = (slots, equip = WORN) => ({ epoch: 'e1', seq: 9, updatedAt: 1, sentAt: {},
  f: { job: 0, rev: 9, inv: { gen: GEN, n: slots.length, d: slots }, equip } });

// Browser side: state-delta.js as index.html loads it, in a sandbox.
function stateDelta() {
  const sandbox = vm.createContext({ setTimeout, clearTimeout, console });
  loadDashboardCore({files: ['state-delta'], autoRequires: false, context: sandbox});
  return sandbox.StateDelta;
}

test('server snapshot maps Native eq/rf/c and catalog class onto every table row', async () => {
  const context = dashboard(nativeFrame(TABLE.map((row) => row.slot)));
  const snapshot = await context.currentCharacterLiveSnapshot({ characterId: CID, accountId: 2000102 });
  for (const row of TABLE) {
    const item = snapshot.inventory.find((entry) => entry.inventoryIndex === row.slot.i);
    assert.deepEqual(pick(item, WANT_KEYS), row.want, `slot ${row.slot.i}`);
    assert.equal(item.inventoryGeneration, GEN);
    assert.equal(item.equippable, row.category === 'equipment', `equippable ${row.slot.i}`);
    assert.equal(item.usable, row.category === 'consumable', `usable ${row.slot.i}`);
    assert.equal(item.mergeable, row.category === 'card', `mergeable ${row.slot.i}`);
  }
  // The catalog equip target (costume garment) places an optimistic equip before Native confirms.
  assert.equal(snapshot.inventory.find((entry) => entry.inventoryIndex === 8).equipTarget, 8192);
  // /api/state builds its equipment from the merged inventory.
  const equipment = context.liveEquipment(context.mergeLiveInventory([], snapshot, 0));
  assert.deepEqual(plain(equipment.map((entry) => [entry.slot, entry.itemId, entry.inventoryIndex, entry.refine])),
    [['rightHand', 1201, 3, 0], ['leftHand', 2101, 6, 4]]);
});

// The real queueItemAction over a stubbed command table; seen.stored is the last queued row.
function commandQueue(context) {
  const account = { accountId: 2000102, characterId: CID };
  const commandId = '17100000-0000-4000-8000-000000000002';
  const seen = { stored: null, writes: 0 };
  context.readAgentStateRow = async () => ({ revision: 100 });
  context.commandResultPush.readAdmission = async (_account, charId, commandId, hash) => {
    const { stored } = seen;
    assert.equal(stored.hash, hash);
    return { commandId: stored.id, charId: stored.charId, action: stored.action, expectedRevision: stored.revision, status: 'QUEUED' };
  };
  context.sql = async (query) => {
    if (query.startsWith('INSERT IGNORE INTO persistent_agent_command ')) {
      const m = query.match(/VALUES \('([^']+)',(\d+),'([^']+)','([^']+)','([^']+)',(\d+),'QUEUED',/);
      assert.ok(m); seen.writes++;
      seen.stored = { id: m[1], charId: Number(m[2]), action: m[3], payload: JSON.parse(m[4]), hash: m[5], revision: Number(m[6]) };
      assert.ok(query.trimEnd().endsWith('SELECT ROW_COUNT(), LAST_INSERT_ID();'), 'one write that reports the affected rows and the new command_seq');
      return '1	' + seen.writes;
    }
    const { stored } = seen;
    if (query.startsWith('SELECT c.command_id,'))
      return [stored.id, stored.charId, stored.action, stored.revision, 'QUEUED', '', '', '', ''].join('\t');
    if (query.startsWith('SELECT payload_hash FROM ')) return stored.hash;
    assert.fail('unexpected SQL ' + query.slice(0, 40));
  };
  return { seen, request: (action, inventoryIndex) => context.queueItemAction(account, { action, inventoryIndex, commandId }) };
}

test('queueItemAction equip/unequip follows the pushed eq (Native decides; Web only names the row)', async () => {
  const context = dashboard(nativeFrame(TABLE.map((row) => row.slot)));
  const { seen, request } = commandQueue(context);
  assert.equal((await request('unequip', 3)).status, 'QUEUED');
  assert.equal(seen.stored.action, 'unequip_item');
  assert.deepEqual(seen.stored.payload, { itemId: 1201, inventoryIndex: 3, inventoryGeneration: GEN });
  assert.equal((await request('equip', 4)).status, 'QUEUED');
  assert.equal(seen.stored.action, 'equip_item');
  assert.deepEqual(seen.stored.payload, { itemId: 2302, inventoryIndex: 4, inventoryGeneration: GEN });
  const before = seen.writes;
  await assert.rejects(request('equip', 3), /目前無法穿上/);
  await assert.rejects(request('unequip', 4), /目前未穿戴/);
  await assert.rejects(request('equip', 5), /目前無法穿上/);
  assert.equal(seen.writes, before);
});

// Native item_json is the only writer of an inv slot object: i/id/n always, the other fields from the slot's current
// state, absent = 0. Before Native #67 eq was omitted at 0, so an old map's unequip frame is {i,id,n}.
const mirrored = (...frames) => frames.reduce((f, slots, k) => mergeFields(f, { inv: { gen: GEN + k, d: slots } }), {});
const mirrorFrame = (f) => ({ epoch: 'e1', seq: 9, updatedAt: 1, sentAt: {}, f: { job: 0, rev: 9, ...f, equip: [] } });

test('relay mirror replaces the whole slot: an old map unequip ({i,id,n}) lets the next equip queue', async () => {
  const f = mirrored([{ i: 3, id: 1201, n: 1, eq: 2 }], [{ i: 3, id: 1201, n: 1 }]);
  const context = dashboard(mirrorFrame(f));
  const { seen, request } = commandQueue(context);
  assert.equal((await request('equip', 3)).status, 'QUEUED');
  assert.deepEqual(seen.stored.payload, { itemId: 1201, inventoryIndex: 3, inventoryGeneration: GEN + 1 });
  const item = (await context.currentCharacterLiveSnapshot({ characterId: CID })).inventory[0];
  assert.deepEqual(pick(item, ['equipped', 'equipMask', 'inventoryGeneration']), { equipped: false, equipMask: 0, inventoryGeneration: GEN + 1 });
  assert.deepEqual(f.inv.d, [{ i: 3, id: 1201, n: 1 }]);
});

test('relay mirror replaces the whole slot: a slot frame without rf after rf:3 is refine 0', async () => {
  const f = mirrored([{ i: 3, id: 1201, n: 1, eq: 0, rf: 3, c: [4006, 0, 0, 0] }], [{ i: 3, id: 1201, n: 1, eq: 0 }]);
  const item = (await dashboard(mirrorFrame(f)).currentCharacterLiveSnapshot({ characterId: CID })).inventory[0];
  assert.deepEqual(pick(item, ['refine', 'cardIds', 'rf', 'c']), { refine: 0, cardIds: [], rf: undefined, c: undefined });
});

test('browser project() replaces the whole Native slot too: no rf/eq/c carried from the previous slot', () => {
  const { project } = stateDelta();
  const full = project({ inv: { gen: GEN, d: [{ i: 3, id: 1201, n: 1, eq: 2, rf: 3, c: [4006, 0, 0, 0] }] } }, CID, null, true, 'e1');
  const shown = { ...full, inventory: full.inventory.map((item) => ({ ...item, category: 'equipment', name: '短劍' })) };
  const knife = project({ inv: { gen: GEN + 1, d: [{ i: 3, id: 1201, n: 1 }] } }, CID, shown, false, 'e1').inventory[0];
  assert.deepEqual(pick(knife, ['equipped', 'equipMask', 'refine', 'cardIds', 'eq', 'rf', 'c', 'category', 'name']),
    { equipped: false, equipMask: 0, refine: 0, cardIds: [], eq: undefined, rf: undefined, c: undefined, category: 'equipment', name: '短劍' });
});

test('equipTarget: the catalog equip mask, else the worn mask, on /api/state and on a pushed slot', async () => {
  const rows = [{ i: 3, id: 1201, n: 1, eq: 2 }, { i: 8, id: 20516, n: 1 }, { i: 9, id: 99999990, n: 1, eq: 16 }];
  const context = dashboard(nativeFrame(rows, []));
  const pushed = (await context.currentCharacterLiveSnapshot({ characterId: CID })).inventory;
  const api = context.serverAgentInventoryItems({ inventory: rows.map((row) => ({ itemId: row.id, inventoryIndex: row.i,
    inventoryGeneration: GEN, amount: row.n, equipMask: row.eq ?? 0, identified: true, refine: 0, cardIds: [] })) }, 0);
  assert.deepEqual(plain(pushed.map((item) => item.equipTarget)), [2, 8192, 16]);
  assert.deepEqual(plain(api.map((item) => item.equipTarget)), [2, 8192, 16]);
});

test('browser project() maps the same table, and an old map delta without eq is an unequip', () => {
  const { project } = stateDelta();
  const full = project({ inv: { gen: GEN, d: TABLE.map((row) => row.slot) }, equip: WORN }, CID, null, true, 'e1');
  for (const row of TABLE) {
    const item = full.inventory.find((entry) => entry.inventoryIndex === row.slot.i);
    assert.deepEqual(pick(item, WANT_KEYS), row.want, `slot ${row.slot.i}`);
    assert.equal(item.inventoryGeneration, GEN);
  }
  // A /api/state item at the same index keeps its catalog fields; Native owns equipped/refine/cards.
  const previous = { ...full, inventory: full.inventory.map((item) => ({ ...item, category: 'equipment', name: '短劍' })) };
  const delta = project({ inv: { gen: GEN + 1, d: [{ i: 3, id: 1201, n: 1 }] }, equip: [[32, 2101, 4]] }, CID, previous, false, 'e1');
  const knife = delta.inventory.find((entry) => entry.inventoryIndex === 3);
  assert.deepEqual(pick(knife, ['equipped', 'equipMask', 'category', 'name', 'inventoryGeneration']),
    { equipped: false, equipMask: 0, category: 'equipment', name: '短劍', inventoryGeneration: GEN + 1 });
  assert.deepEqual(plain(delta.equipment.map((entry) => [entry.slot, entry.itemId, entry.equipMask, entry.refine, entry.inventoryIndex])),
    [['leftHand', 2101, 32, 4, 6]]);
});

test('server and browser agree on every table row', async () => {
  const slots = TABLE.map((row) => row.slot);
  const server = (await dashboard(nativeFrame(slots)).currentCharacterLiveSnapshot({ characterId: CID })).inventory;
  const browser = stateDelta().project({ inv: { gen: GEN, d: slots } }, CID, null, true, 'e1').inventory;
  for (const row of TABLE) {
    const shown = pick(browser.find((item) => item.inventoryIndex === row.slot.i), WANT_KEYS);
    assert.deepEqual(shown, pick(server.find((item) => item.inventoryIndex === row.slot.i), WANT_KEYS), `slot ${row.slot.i}`);
    assert.deepEqual(shown, row.want, `slot ${row.slot.i}`);
  }
});

test('pushed equip list fills the paper doll with unequip identity (real setEquipment)', () => {
  const pushed = stateDelta().project({ inv: { gen: GEN, d: TABLE.map((row) => row.slot) }, equip: WORN }, CID, null, true, 'e1');
  const names = ['rightHand', 'leftHand', 'headTop', 'armor'];
  const slots = new Map(names.map((name) => [name, {
    dataset: {}, classList: { add() { this.on = true; }, remove() {} }, label: {},
    querySelector(selector) { return selector === 'b' ? this.label : null; },
    querySelectorAll: () => [], removeAttribute() {}, prepend() {},
  }]));
  const labels = new Map();
  const context = vm.createContext({
    window: { roAssetResolver: { resolveEquipmentAsset } }, characterShowcase: {},
    jobNames: { 0: '初心者' }, preloadCharacterShowcase: async () => {}, inventoryItems: pushed.inventory,
    $: (key) => { if (!labels.has(key)) labels.set(key, {}); return labels.get(key); },
    document: { querySelectorAll: () => [...slots.values()],
      querySelector: (selector) => slots.get(selector.match(/data-slot="([^"]+)"/)[1]), createElement: () => ({}) },
    equipmentTooltip: () => '裝備資訊', localizedItemDisplayName: (item) => item?.name ?? '', bindItemName: (node, _item, text) => { node.textContent = typeof text === 'function' ? text(_item?.name ?? '') : _item?.name ?? ''; },
    inventoryIdentityOf: (entry) => entry ?? {}, hasInventoryIdentity: (entry) => Number.isInteger(entry.inventoryIndex),
  });
  vm.runInContext(constant(client, 'equipmentSlotBits') + '\n' +
    ['descriptionArtOf', 'attachItemDetailData', 'setEquipment'].map((name) => actual(client, name)).join('\n'), context);
  context.setEquipment({ classId: 0, name: 'fixture' }, pushed.equipment, {});
  for (const [name, index] of [['rightHand', '3'], ['leftHand', '6']]) {
    assert.equal(slots.get(name).dataset.action, 'unequip', name);
    assert.equal(slots.get(name).dataset.inventoryIndex, index, name);
  }
  assert.equal(slots.get('leftHand').label.textContent.startsWith('+4 '), true);
  assert.equal(slots.get('headTop').dataset.action, undefined);
});

test('the server read model converts with the browser state-delta.js function (one converter)', () => {
  const browser = stateDelta();
  assert.equal(typeof globalThis.StateDelta?.nativeSlot, 'function', 'read model imports state-delta.js');
  assert.equal(globalThis.StateDelta.nativeSlot.toString(), browser.nativeSlot.toString());
  assert.match(read('ops/ro-stack/dashboard-push-read-model.mjs'), /^import '\.\/dashboard\/state-delta\.js';$/m);
});

test('a confirmed equip keeps the pushed inventory generation, so the next unequip is not stale (real confirmItemAction)', async () => {
  // Live run 2026-10-17: equip CONFIRMED, then unequip REJECTED stale_inventory with the pre-equip generation 15.
  const context = vm.createContext({
    markExperienceAuthoritative() {}, playCombatSound() {}, renderInventory() {},
    setEquipment() {}, setItemActionNotice() {}, localizedItemDisplayName: (item) => item?.name ?? '', refresh() {}, optimisticItemActions: new Map(), setTimeout, clearTimeout, AbortController,
    $: () => ({}), inventoryLoading: false, stateStreamSession: { isTaken: () => false },
    statCommandQueue: [], skillCommandProjections: new Map(),
  });
  // G8L-211 R3: confirmItemAction ends on its own commandId's pushed row (StateDelta.settleItemCommand, index.html load order) and shows
  // the latest pushed inventory through setInventory; the pushed generation is what the next action sends.
  for (const file of ['item-optimistic.js', 'state-delta.js', 'command-tracking.js', 'state-delta-commands.js']) vm.runInContext(read('ops/ro-stack/dashboard/' + file), context);
  vm.runInContext(['var inventoryItems, lastState, selectedCardBinId, selectedCardItemKey, selectedCardInventoryIndex;',
    'let appCommandController = null, appCommandCharId = null, statAuthoritativeState = null, statCharacterId = null;',
    'const nonConsumableTravelItemIds = new Set([601, 602]);', constant(client, 'equipmentSlotBits'),
    ...['resetAppCommandScope', 'appCommandScope', 'inventoryMatchesIdentity', 'itemEquipmentEntry',
      'equippedItemEntries', 'setInventory', 'confirmItemAction'].map((name) => actual(client, name))].join('\n'), context);
  const pushed = [{ inventoryIndex: 0, itemId: 501, amount: 12, category: 'consumable', inventoryGeneration: 16 },
    { inventoryIndex: 1, itemId: 1201, amount: 1, category: 'equipment', equipped: true, equipMask: 2, inventoryGeneration: 16 }];
  context.lastState = { inventory: pushed, derived: { inventoryGeneration: 16 }, character: { charId: CID } };
  context.inventoryItems = pushed.map((item) => ({ ...item, equipped: false, equipMask: 0, inventoryGeneration: 15 }));
  const identity = { itemKey: '', binId: null, inventoryIndex: 1 };
  const settling = context.confirmItemAction('equip', identity, context.inventoryItems[1], null, null, 'cmd-equip');
  context.StateDelta.commands.deliver({ command: { commandId: 'cmd-equip', charId: CID, action: 'equip_item', status: 'CONFIRMED' } });
  assert.equal(await settling, true);
  assert.deepEqual(plain(context.inventoryItems.map((item) => [item.inventoryIndex, item.inventoryGeneration])), [[0, 16], [1, 16]]);
  assert.deepEqual(plain(context.lastState.inventory.map((item) => [item.inventoryIndex, item.inventoryGeneration])), [[0, 16], [1, 16]]);
  assert.equal(context.inventoryItems[1].equipped, true);
});

test('catalog fields of a known item survive a full (reconnect / map change): the bag rows stay double-clickable', () => {
  // Live run 2026-10-17: after a map restart the full's d:[] emptied the bag, the slot deltas had no category and the
  // equipment list rendered nothing.
  const { project } = stateDelta();
  const shown = { inventory: [{ inventoryIndex: 1, itemId: 1201, amount: 1, category: 'equipment', name: '短劍', equippable: true,
    usable: false, equipTarget: 2, inventoryGeneration: 7 }] };
  const full = project({ inv: { gen: 8, d: [] } }, CID, shown, true, 'e2');
  assert.deepEqual(plain(full.inventory), []);
  const delta = project({ inv: { gen: 8, d: [{ i: 4, id: 1201, n: 1 }] } }, CID, full, false, 'e2');
  assert.deepEqual(pick(delta.inventory[0], ['inventoryIndex', 'category', 'name', 'equippable', 'equipTarget', 'equipped']),
    { inventoryIndex: 4, category: 'equipment', name: '短劍', equippable: true, equipTarget: 2, equipped: false });
});

// G8L-211 U2 (12/05): a Both_Accessory ring (2609 Skul_Ring, db/re/item_db_equip.yml: Locations Both_Accessory, no job/level/sex
// limit) on a Gunslinger (class 24) is double-click equippable with both accessory slots free, one taken and both taken; rAthena
// pc_equipitem picks the slot (pc.cpp:12223-12226), the Web only names the row. Push read model, /api/state rows and the browser node.
const RING = { i: 10, id: 2609, n: 1, eq: 0 };
const ACCESSORY_CASES = [
  { name: 'both free', worn: [], slots: [] },
  { name: 'right taken', worn: [[8, 2612, 0]], slots: [{ i: 11, id: 2612, n: 1, eq: 8 }] },
  { name: 'both taken', worn: [[8, 2612, 0], [128, 2612, 0]], slots: [{ i: 11, id: 2612, n: 1, eq: 8 }, { i: 12, id: 2612, n: 1, eq: 128 }] },
];
function itemNode(item) {
  const context = vm.createContext({ window: { roAssetResolver: { resolveEquipmentAsset } }, localizedItemDisplayName: (entry) => entry.name ?? '' });
  vm.runInContext(['descriptionArtOf', 'attachItemDetailData'].map((name) => actual(client, name)).join('\n'), context);
  const node = { dataset: {} };
  context.attachItemDetailData(node, item, resolveEquipmentAsset(item));
  return node.dataset.itemAction;
}
test('merchant equipment in existing slots appears as gear and queues the ordinary equip action', async () => {
  const bag = [{i: 10, id: 1701, n: 1}, {i: 11, id: 2403, n: 1, eq: 64}];
  const worn = [[64, 2403, 0]];
  const context = dashboard(nativeFrame(bag, worn));
  const snapshot = await context.currentCharacterLiveSnapshot({characterId: CID});
  assert.deepEqual(pick(snapshot.inventory[0], ['category', 'equipTarget', 'equippable']),
    {category: 'equipment', equipTarget: 34, equippable: true});
  assert.equal(itemNode(snapshot.inventory[0]), 'equip');
  assert.equal(itemNode(snapshot.inventory[1]), 'unequip');
  const {seen, request} = commandQueue(context);
  assert.equal((await request('equip', 10)).status, 'QUEUED');
  assert.deepEqual(seen.stored.payload, {itemId: 1701, inventoryIndex: 10, inventoryGeneration: GEN});
  const {nativeEquipment} = stateDelta();
  assert.equal(nativeEquipment(worn, snapshot.inventory)[0].slot, 'shoes');
  assert.equal(nativeEquipment(worn, snapshot.inventory)[0].inventoryIndex, 11);
});

for (const { name, worn, slots } of ACCESSORY_CASES) {
  test(`U2 accessory ring equips with accessory slots ${name}: push read model, /api/state and browser node`, async () => {
    const frame = { epoch: 'e1', seq: 9, updatedAt: 1, sentAt: {}, f: { job: 24, rev: 9, inv: { gen: GEN, n: slots.length + 1, d: [RING, ...slots] }, equip: worn } };
    const context = dashboard(frame);
    const snapshot = await context.currentCharacterLiveSnapshot({ characterId: CID });
    const pushed = snapshot.inventory.find((entry) => entry.inventoryIndex === RING.i);
    assert.deepEqual(pick(pushed, ['itemId', 'category', 'equippable', 'equipped']), { itemId: 2609, category: 'equipment', equippable: true, equipped: false });
    const api = context.mergeLiveInventory([], snapshot, 24).find((entry) => entry.inventoryIndex === RING.i);
    assert.deepEqual(pick(api, ['equippable', 'canEquip', 'equipRestriction']), { equippable: true, canEquip: true, equipRestriction: '' });
    assert.equal(itemNode(api), 'equip', '/api/state row offers 穿上裝備');
    // The pushed browser slot: Native's slot with the item facts the broker sends (the same inventoryItemFacts).
    const browser = stateDelta().nativeSlot(RING, GEN, context.inventoryItemFacts(RING.id));
    assert.equal(itemNode(browser), 'equip', 'pushed slot offers 穿上裝備');
    const { seen, request } = commandQueue(context);
    assert.equal((await request('equip', RING.i)).status, 'QUEUED');
    assert.equal(seen.stored.action, 'equip_item');
    assert.deepEqual(seen.stored.payload, { itemId: 2609, inventoryIndex: RING.i, inventoryGeneration: GEN });
  });
}
