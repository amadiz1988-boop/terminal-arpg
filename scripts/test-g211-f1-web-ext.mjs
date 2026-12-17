// G8L-211 F1 (Web): withdraw from the extension storages 1..8 + supply.field push.
// Rule: a withdraw takes from exactly one storage — the main storage (storId 0) or an extension storage 1..8 that has an
// exported row — and carries that storage's own generation; a deposit is always storId 0; any other storId is refused at every
// layer (payload, selection, receipt, readback). With storId 0 every output is byte-for-byte what origin/main produced.
// Expected values come from the Native interface (E:/codex-task-data/g211-f287-a-withdraw/REPORT.md「給 Web 的對接欄位」,
// Native #384 8679431b: persistent_agent_service.cpp:302-307, persistent_agent_store_service.cpp:414-415,
// persistent_agent_notify.cpp:448-458) and the origin/main 68cfa3d04 golden hashes below, not from the code under test.
// No DB, no secrets, no Native runtime: pure functions, a vm-cut readKafraSnapshot with fake SQL, and the real controller.
import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { createHash } from 'node:crypto';
import { runInNewContext } from 'node:vm';
import { kafraSnapshot, kafraStorage, kafraCommandPayload, normalizeKafraPayload, validateKafraSelection, parseKafraReceipt,
  receiptMatchesIntent, kafraReadbackReady } from '../ops/ro-stack/dashboard/kafra-contract.mjs';
import * as kafra from '../ops/ro-stack/dashboard/kafra-ui.mjs';
import { snapshot as fixture, identity, commandId, syntheticTransfer } from './kafra-test-data.mjs';
import { loadDashboardCore } from './lib/load-dashboard-core.mjs';

const read = rel => readFileSync(new URL(`../${rel}`, import.meta.url), 'utf8');
const sha = value => createHash('sha256').update(JSON.stringify(value)).digest('hex');
const NOW = 1_800_000_000_000;
// Native #384 writes the row's storage_generation; these fixtures use 40 + storId.
const extEntries = (rows) => rows.map(([storageIndex, amount, itemId = 501, refine = 0]) => ({ storageIndex, itemId, amount, itemIdentity: identity(itemId, refine) }));
const extRow = (storId, entries = extEntries([[5, 3]]), patch = {}) => ({ storId, generation: 40 + storId, activeCommandId: '',
  snapshot: { schemaVersion: 1, accountId: 8, storId, capacity: 600, usedSlots: entries.length, entries }, ...patch });
function input(extensionRows) {
  const s = fixture();
  return { accountId: 8, charId: 7, now: NOW, service: s.service, extensionRows,
    state: { accountId: 8, charId: 7, revision: 20, agentEnabled: true, controlOwner: 'SERVER_AGENT', ownershipState: 'SERVER_AGENT', agentMode: 'PERSISTENT_IDLE' },
    live: { accountId: 8, fresh: true, revision: 20, map: 'prontera' },
    model: { character: { revision: 20, inventoryGeneration: 10 }, inventory: s.inventory },
    storageRow: { revision: 20, generation: 30, updatedAt: NOW, available: true, activeCommandId: '',
      snapshot: { schemaVersion: 1, accountId: 8, storId: 0, capacity: 600, usedSlots: 2, entries: s.storage } } };
}
const snap = (rows = [extRow(3), extRow(5, extEntries([[0, 2, 4001]]))]) => kafraSnapshot(input(rows));
// M70 input range for every storId parameter: missing / null / undefined / 0 / '' / false / prototype keys / out of range / non-integers.
const BAD_STOR_IDS = [9, 10, -1, 1.5, NaN, Infinity, '1', '0', '', null, undefined, false, true, [], {}, 'toString', '__proto__', 'constructor'];

// ---------- main storage: byte-for-byte unchanged (golden from origin/main 68cfa3d04, same fixture) ----------
test('main storage: withdraw/deposit payload, normalized payload and receipt hash exactly as origin/main', () => {
  const s = fixture();
  const withdraw = kafraCommandPayload(s, s.storage[1], 'WITHDRAW', 3, commandId);
  const deposit = kafraCommandPayload(s, s.inventory[0], 'DEPOSIT', 2, commandId);
  assert.equal(sha(withdraw), '17217e680e75feebd696e7b87cc63bc4c257188dbc8dc6659251a2615b628062');
  assert.equal(sha(deposit), '768e27b25100aa7c4edfb7730702707ce90b79654ea91191c6d83c254a43e1d1');
  assert.equal(sha(normalizeKafraPayload(withdraw, 8, 7)), 'ce5627930da62642f0a0a0b0bb8a5c5d0f365403c809a2d360e938d77140cf80');
  assert.equal(sha(parseKafraReceipt(syntheticTransfer(s, withdraw).receipt)), '50f3e4dc08432b041024c74fb18f0027da53110304ef5aa44252c0fc6f6fe10a');
  // The extension storages next to it change nothing about a main-storage command.
  const withExt = snap();
  assert.equal(sha(kafraCommandPayload(withExt, withExt.storage[1], 'WITHDRAW', 3, commandId)), sha(withdraw));
});

// ---------- payload validation (dashboard admission: normalizeKafraPayload → 422 KAFRA_INTENT_INVALID) ----------
test('payload: withdraw accepts storId 0..8 and keeps it; deposit only 0; every other storId is refused', () => {
  const s = fixture(), base = kafraCommandPayload(s, s.storage[1], 'WITHDRAW', 1, commandId);
  const dep = kafraCommandPayload(s, s.inventory[0], 'DEPOSIT', 1, commandId);
  for (let storId = 0; storId <= 8; storId++)
    assert.equal(normalizeKafraPayload({ ...base, storId }, 8, 7).storId, storId, `withdraw ${storId}`);
  assert.equal(normalizeKafraPayload(dep, 8, 7).storId, 0);
  for (let storId = 1; storId <= 8; storId++)
    assert.throws(() => normalizeKafraPayload({ ...dep, storId }, 8, 7), /KAFRA_INTENT_INVALID/, `deposit ${storId}`);
  for (const storId of BAD_STOR_IDS) {
    assert.throws(() => normalizeKafraPayload({ ...base, storId }, 8, 7), /KAFRA_INTENT_INVALID/, `withdraw ${String(storId)}`);
    assert.throws(() => normalizeKafraPayload({ ...dep, storId }, 8, 7), /KAFRA_INTENT_INVALID/, `deposit ${String(storId)}`);
  }
  const { storId: _omit, ...missing } = base;
  assert.throws(() => normalizeKafraPayload(missing, 8, 7), /KAFRA_INTENT_INVALID/, 'storId missing');
});

// ---------- the command the window builds ----------
test('command: an extension row withdraws with its storage id and generation; unusable storages and rows are refused', () => {
  const s = snap();
  const row = s.extensions[0].storage[0];
  const p = kafraCommandPayload(s, row, 'WITHDRAW', 2, commandId);
  assert.deepEqual([p.action, p.storId, p.storageGeneration, p.storageIndex, p.quantity, p.inventoryGeneration], ['service_storage_withdraw', 3, 43, 5, 2, 10]);
  assert.equal(kafraCommandPayload(s, s.extensions[1].storage[0], 'WITHDRAW', 1, commandId).storId, 5);
  assert.throws(() => kafraCommandPayload(s, row, 'WITHDRAW', 4, commandId), /KAFRA_SELECTION_STALE/, 'more than the row holds');
  assert.throws(() => kafraCommandPayload(s, row, 'DEPOSIT', 1, commandId), /KAFRA_SELECTION_STALE/, 'a storage row is no deposit');
  assert.throws(() => kafraCommandPayload(s, structuredClone(row), 'WITHDRAW', 1, commandId), /KAFRA_SELECTION_STALE/, 'a copy is not a listed row');
  // A row Native is moving items in, or one without a generation, is shown but not usable.
  for (const [name, bad] of [['active command', { activeCommandId: 'abc' }], ['no generation', { generation: undefined }],
    ['generation 0', { generation: 0 }], ['generation NaN', { generation: NaN }]]) {
    const t = snap([extRow(3, undefined, bad)]);
    assert.equal(t.extensions[0].available, false, name);
    assert.throws(() => kafraCommandPayload(t, t.extensions[0].storage[0], 'WITHDRAW', 1, commandId), /KAFRA_SELECTION_STALE/, name);
  }
  // The window as a whole unavailable (service, agent mode, main row busy) blocks extension withdraws too.
  assert.throws(() => kafraCommandPayload({ ...s, available: false }, row, 'WITHDRAW', 1, commandId), /KAFRA_SELECTION_STALE/);
  assert.throws(() => kafraCommandPayload({ ...s, consistent: false }, row, 'WITHDRAW', 1, commandId), /KAFRA_SELECTION_STALE/);
});

test('kafraStorage: 0 is the main storage, 1..8 only a listed storage, anything else none', () => {
  const s = snap();
  assert.deepEqual(kafraStorage(s, 0), { storId: 0, storage: s.storage, storageGeneration: 30, available: true });
  assert.equal(kafraStorage(s, 3), s.extensions[0]);
  assert.equal(kafraStorage(s, 5), s.extensions[1]);
  for (const storId of [1, 2, 4, 6, 7, 8, ...BAD_STOR_IDS]) assert.equal(kafraStorage(s, storId), null, String(storId));
  assert.equal(kafraStorage({ ...s, consistent: false }, 0), null);
  assert.equal(kafraStorage(null, 0), null);
});

// ---------- server-side selection check (dashboard: validateKafraSelection → 409 KAFRA_SELECTION_STALE) ----------
test('selection: the named storage must exist and its own generation must match', () => {
  const s = snap(), row = s.extensions[0].storage[0];
  const body = kafraCommandPayload(s, row, 'WITHDRAW', 2, commandId);
  validateKafraSelection(s, body);
  const CASES = [
    ['main storage generation instead', { storageGeneration: 30 }], ['older generation', { storageGeneration: 42 }],
    ['storage without a row', { storId: 2 }], ['other listed storage', { storId: 5 }], ['main storage', { storId: 0 }],
    ...BAD_STOR_IDS.map(storId => [`storId ${String(storId)}`, { storId }]),
  ];
  for (const [name, patch] of CASES) assert.throws(() => validateKafraSelection(s, { ...body, ...patch }), /KAFRA_SELECTION_STALE/, name);
  // A storage that left the snapshot (row gone) refuses the old selection.
  assert.throws(() => validateKafraSelection(snap([extRow(5)]), body), /KAFRA_SELECTION_STALE/);
  // Main storage selection still works with extensions present.
  validateKafraSelection(s, kafraCommandPayload(s, s.storage[0], 'WITHDRAW', 1, commandId));
});

// ---------- receipt and reconciliation ----------
function extReceipt(intent, patch = {}) {
  return { commandId: intent.commandId, operation: 'WITHDRAW', accountId: 8, charId: 7, storId: intent.storId,
    sourceIndex: intent.storageIndex, destinationIndex: 0, itemId: 501, amount: intent.quantity, itemIdentity: intent.itemIdentity,
    inventoryGenerationBefore: 10, inventoryGenerationAfter: 11, storageGenerationBefore: 43, storageGenerationAfter: 44,
    sourceAmountBefore: 3, sourceAmountAfter: 3 - intent.quantity, destinationAmountBefore: 5, destinationAmountAfter: 5 + intent.quantity,
    capacityBefore: 600, capacityAfter: 600, resultingRevision: 21, zenyBefore: 100, zenyAfter: 100,
    storageTicketsBefore: 0, storageTicketsAfter: 0, outcome: 'CONFIRMED', reason: 'OK', ...patch };
}
// The storages after Native moved `quantity` from extension storage 3 slot 5 into bag slot 0 (same identity).
function afterExt(quantity, { extGeneration = 44, extAmount = 3 - quantity, mainGeneration = 30, drop = false } = {}) {
  const rows = drop ? [] : [extRow(3, extAmount ? extEntries([[5, extAmount]]) : [], { generation: extGeneration })];
  const i = input(rows);
  i.state.revision = i.live.revision = i.storageRow.revision = i.model.character.revision = 21;
  i.model.character.inventoryGeneration = 11; i.storageRow.generation = mainGeneration;
  i.model.inventory = i.model.inventory.map(r => ({ ...r, inventoryGeneration: 11, amount: r.inventoryIndex === 0 ? r.amount + quantity : r.amount }));
  return kafraSnapshot(i);
}
test('receipt: storId 0..8 for a withdraw, 0 for a deposit; it must name the intent\'s storage', () => {
  const s = snap(), intent = kafraCommandPayload(s, s.extensions[0].storage[0], 'WITHDRAW', 2, commandId);
  const r = extReceipt(intent);
  assert.equal(parseKafraReceipt(r), r);
  assert.equal(receiptMatchesIntent(r, intent), true);
  for (let storId = 0; storId <= 8; storId++) assert.ok(parseKafraReceipt({ ...r, storId }), `withdraw ${storId}`);
  for (const storId of BAD_STOR_IDS) assert.equal(parseKafraReceipt({ ...r, storId }), null, `withdraw ${String(storId)}`);
  for (let storId = 1; storId <= 8; storId++) assert.equal(parseKafraReceipt({ ...r, operation: 'DEPOSIT', storId }), null, `deposit ${storId}`);
  // REJECTED / UNCERTAIN rows follow the same storId rule (an old Native names 0 for any refusal: store_service.cpp:413 at f6586b5f).
  assert.ok(parseKafraReceipt({ commandId, operation: 'WITHDRAW', accountId: 8, charId: 7, storId: 0, outcome: 'REJECTED', reason: 'invalid_payload' }));
  assert.ok(parseKafraReceipt({ commandId, operation: 'WITHDRAW', accountId: 8, charId: 7, storId: 3, outcome: 'UNCERTAIN', reason: 'STORAGE_RESULT_UNKNOWN' }));
  assert.equal(parseKafraReceipt({ commandId, operation: 'WITHDRAW', accountId: 8, charId: 7, storId: 9, outcome: 'REJECTED', reason: 'x' }), null);
  for (const storId of [0, 5]) assert.equal(receiptMatchesIntent({ ...r, storId }, intent), false, `receipt of storage ${storId}`);
});

test('readback: success is checked on the bag and the storage withdrawn from, by its own generation', () => {
  const s = snap(), intent = kafraCommandPayload(s, s.extensions[0].storage[0], 'WITHDRAW', 2, commandId);
  const r = extReceipt(intent);
  assert.equal(kafraReadbackReady(afterExt(2), r, intent), true);
  assert.equal(kafraReadbackReady(afterExt(3, { extAmount: 0 }), extReceipt({ ...intent, quantity: 3 }), { ...intent, quantity: 3 }), true, 'slot emptied');
  const NOT = [
    ['extension generation not advanced', afterExt(2, { extGeneration: 43 })],
    ['main storage advanced, extension not', afterExt(2, { extGeneration: 43, mainGeneration: 31 })],
    ['extension slot not updated', afterExt(2, { extAmount: 3 })],
    ['extension storage gone', afterExt(2, { drop: true })],
    ['unverified snapshot', { ...afterExt(2), consistent: false }],
  ];
  for (const [name, after] of NOT) assert.equal(kafraReadbackReady(after, r, intent), false, name);
  // A newer generation of that storage proves the readback without slot comparison (same as the main storage).
  assert.equal(kafraReadbackReady(afterExt(2, { extGeneration: 45, extAmount: 3 }), r, intent), true);
});

// ---------- server read: readKafraSnapshot (dashboard.mjs) cut out and run with fake SQL ----------
function readKafra(extOut, sqls = []) {
  const source = read('ops/ro-stack/dashboard.mjs').replaceAll('\r\n', '\n');
  const start = source.indexOf('async function readKafraSnapshot(');
  const fn = source.slice(start, source.indexOf('\n}\n', start) + 2);
  const s = input();
  const hex = value => Buffer.from(JSON.stringify(value)).toString('hex');
  const main = ['20', '30', '1', '', String(NOW), hex(s.storageRow.snapshot)].join('\t');
  const context = { Number, String, JSON, Promise, SyntaxError, Date: { now: () => NOW },
    HttpError: class extends Error {}, LIVE_STATUS_MAX_AGE_MS: 15000, SUPPLY_TOWN_STORAGE: { prontera: s.service },
    sql: async q => { sqls.push(q); return q.includes('information_schema') ? '1\t1' : q.includes('stor_id=0') ? main : extOut(hex); },
    readAgentStateRow: async () => s.state, readPersistentAgentLiveStatusRow: async () => ({ accountId: 8 }), readServerAgentReadModel: async () => s.model,
    createLiveStatusView: () => s.live, decodeHexText: v => Buffer.from(String(v), 'hex').toString('utf8'),
    kafraSnapshot: value => kafraSnapshot({ ...value, now: NOW }), kafraServiceProjection: (_map, _snapshot, legacy) => legacy,
    catalogEntry: id => ({ name: `目錄${id}` }), kafraItemStorable: () => true, resolveItemAsset: () => null,
    persistentAgentReadModelSchemaUnavailable: () => false,
    windowReaders: () => ({ snapshot: null }) }; // PK-N5 1c: no pushed snapshot, the export read under test
  return runInNewContext(`(${fn})`, context)({ characterId: 7, accountId: 8 }).then(value => JSON.parse(JSON.stringify(value)));
}
test('server read: each extension row brings its generation and command; a busy row is listed but not usable; still one query', async () => {
  const sqls = [];
  const got = await readKafra(hex => [`3\t43\t\t${hex(extRow(3).snapshot)}`, `4\t44\tcmd-1\t${hex(extRow(4).snapshot)}`, `6\t\t\t${hex(extRow(6).snapshot)}`].join('\n'), sqls);
  assert.deepEqual(got.extensions.map(e => [e.storId, e.storageGeneration, e.available]), [[3, 43, true], [4, 44, false], [6, 0, false]]);
  const ext = sqls.filter(q => /stor_id BETWEEN 1 AND 8/.test(q));
  assert.equal(ext.length, 1);
  assert.match(ext[0], /^SELECT stor_id,storage_generation,COALESCE\(active_command_id,''\),HEX\(snapshot_json\) FROM persistent_agent_live_storage WHERE account_id=8 AND stor_id BETWEEN 1 AND 8 AND available=1 ORDER BY stor_id LIMIT 8;$/);
  // Withdraw works off the read as served to the browser (JSON round trip).
  const s = { ...got, available: true };
  assert.equal(kafraCommandPayload(s, s.extensions[0].storage[0], 'WITHDRAW', 1, commandId).storageGeneration, 43);
  assert.throws(() => kafraCommandPayload(s, s.extensions[1].storage[0], 'WITHDRAW', 1, commandId), /KAFRA_SELECTION_STALE/);
});

// ---------- the real controller: STALE re-reads once (extension only), an old Native's refusal is a refusal ----------
const vm = { setTimeout, clearTimeout };
vm.globalThis = vm;
loadDashboardCore({ files: ['state-delta'], autoRequires: false, context: vm });
const flush = async (n = 6) => { for (let i = 0; i < n; i += 1) await new Promise(resolve => setImmediate(resolve)); };
const view = (intent, status, reasonCode, receipt = null, resultingRevision = null) => ({ commandId: intent.commandId, charId: intent.charId,
  action: intent.action, status, reasonCode, expectedRevision: intent.expectedRevision, resultingRevision, confirmedAt: 1, receipt });
function harness(pickRow, gate = null) {
  const before = snap();
  let current = before;
  const counts = { kafra: 0, post: 0 }, store = new Map(), posted = [], updates = [];
  const bus = vm.StateDelta.createCommandBus();
  const request = async (path, options) => {
    if (path === '/api/kafra') { counts.kafra += 1; if (gate) await gate; return structuredClone(current); }
    if (options?.method === 'POST') { counts.post += 1; const body = JSON.parse(options.body); posted.push(body); return { command: view(body, 'QUEUED', null) }; }
    throw new Error(`unexpected ${path}`);
  };
  const c = new kafra.KafraController({ request, results: bus, newId: () => commandId,
    update: (state, snapshot) => updates.push({ state, available: snapshot?.available }),
    storage: { getItem: k => store.get(k) ?? null, setItem: (k, v) => store.set(k, v), removeItem: k => store.delete(k) } });
  c.snapshot = before;
  const row = pickRow(before);
  return { c, bus, counts, posted, updates, row, setCurrent: v => { current = v; },
    async send(quantity = 1) { const done = c.submit(row, 'WITHDRAW', quantity); await flush(); return done; },
    async push(status, reasonCode, receipt, rev) { bus.deliver({ command: view(this.posted.at(-1), status, reasonCode, receipt, rev) }); await flush(); } };
}
test('controller: an extension STALE_STORAGE_GENERATION reads the storages once and frees the window; the main storage keeps 核對', async () => {
  const ext = harness(s => s.extensions[0].storage[0]);
  const sent = ext.send();
  await ext.push('REJECTED', 'STALE_STORAGE_GENERATION');
  await sent; await flush();
  assert.equal(ext.posted[0].storId, 3);
  assert.equal(ext.c.state, 'REJECTED');
  assert.equal(ext.counts.kafra, 1, 'exactly one read, triggered by the refusal');
  assert.equal(ext.c.staleSnapshot, null, 'an authoritative available read lifts the stale lock');
  assert.equal(ext.c.snapshot.available, true);
  assert.deepEqual(ext.updates.at(-1), { state: 'REJECTED', available: true }, 'the window is redrawn with the fresh read');
  await flush(20);
  assert.equal(ext.counts.kafra, 1, 'no further reads (no polling)');
  // Same for the Web's own stale refusal (409 KAFRA_SELECTION_STALE is read at admission): one read, extension only.
  const main = harness(s => s.storage[0]);
  const mainSent = main.send();
  await main.push('REJECTED', 'STALE_STORAGE_GENERATION');
  await mainSent; await flush(20);
  assert.equal(main.posted[0].storId, 0);
  assert.equal(main.counts.kafra, 0, 'main storage behaviour unchanged: waits for 核對');
  assert.equal(main.c.staleSnapshot?.reason, 'STALE_STORAGE_GENERATION');
});
test('controller: a slow stale re-read still redraws the window when it lands', async () => {
  let open; const gate = new Promise(resolve => { open = resolve; });
  const h = harness(s => s.extensions[0].storage[0], gate);
  const sent = h.send();
  await h.push('REJECTED', 'STALE_STORAGE_GENERATION');
  await sent; await flush();
  assert.deepEqual(h.updates.at(-1), { state: 'REJECTED', available: false }, 'locked while the read is out');
  open(); await flush(20);
  assert.deepEqual(h.updates.at(-1), { state: 'REJECTED', available: true });
  assert.equal(h.c.staleSnapshot, null);
});
test('controller: a stale re-read that lands after the window closed draws nothing', async () => {
  let open; const gate = new Promise(resolve => { open = resolve; });
  const h = harness(s => s.extensions[0].storage[0], gate);
  const sent = h.send();
  await h.push('REJECTED', 'STALE_STORAGE_GENERATION');
  await sent; await flush();
  assert.equal(h.counts.kafra, 1);
  h.c.detach();
  const drawn = h.updates.length;
  open(); await flush(20);
  assert.equal(h.updates.length, drawn, 'no drawing for a closed window');
});
test('controller: an old Native refusing storId 3 (invalid_payload) is a refusal with its existing Chinese reason, never success', async () => {
  const h = harness(s => s.extensions[0].storage[0]);
  const sent = h.send();
  await h.push('REJECTED', 'invalid_payload');
  await sent;
  assert.equal(h.c.state, 'REJECTED');
  assert.equal(h.c.detail, 'invalid_payload');
  assert.equal(h.counts.kafra, 0, 'a refusal changes nothing and reads nothing');
  assert.equal(h.c.pending, null);
  const text = kafra.kafraReasonMessage(h.c.detail);
  assert.match(text, /[一-鿿]/); assert.doesNotMatch(text, /[A-Za-z]/);
  for (const code of ['STORAGE_NOT_READY', 'SERVICE_TIMEOUT', 'STALE_STORAGE_GENERATION', 'INVENTORY_CAPACITY_REJECTED', 'STORAGE_OPEN_REJECTED', 'STORAGE_RESULT_UNKNOWN'])
    assert.doesNotMatch(kafra.kafraReasonMessage(code), /[A-Za-z]|服務尚未就緒，請重試核對/, code);
});
test('controller: an extension withdraw CONFIRMED reads once and checks the bag and that storage', async () => {
  const h = harness(s => s.extensions[0].storage[0]);
  const sent = h.send(2);
  const intent = h.posted[0];
  h.setCurrent(afterExt(2));
  const receipt = extReceipt(intent);
  await h.push('CONFIRMED', null, receipt, 21);
  await sent;
  assert.equal(h.c.state, 'CONFIRMED');
  assert.equal(h.counts.kafra, 1);
  assert.equal(h.c.snapshot.extensions[0].storage[0].amount, 1);
  assert.deepEqual(h.c.snapshot.storage, snap().storage, 'main storage rows as before');
});

// ---------- the window: same rows, same transfer() and quantity dialog, no deposit into an extension ----------
class Element {
  constructor(tag, className = '', text = '') { Object.assign(this, { tag, className, textContent: text, children: [], dataset: {}, handlers: {}, style: {}, attributes: {}, classList: { add() {} } }); }
  append(...nodes) { this.children.push(...nodes); }
  replaceChildren(...nodes) { this.children = nodes; }
  setAttribute(name, value) { this.attributes[name] = value; }
  addEventListener(name, fn) { this.handlers[name] = fn; }
  querySelector() { return this.dialog ??= new Element('div', 'town-service-quantity-body'); }
}
const nodes = node => [node, ...node.children.flatMap(nodes)];
function surface(snapshot, controllerPatch = {}) {
  const source = read('ops/ro-stack/dashboard/kafra-surface.mjs');
  const create = (...args) => new Element(...args), dialogs = [], submits = [];
  const start = source.indexOf('export function kafraSurface'), end = source.indexOf('export function mountKafra');
  const categories = source.slice(source.indexOf('const categories='), source.indexOf('const readPreference='));
  const mount = runInNewContext(categories + source.slice(start, end).replace('export ', '') + '\nkafraSurface', {
    ...kafra, create, roWindow: () => create('section'), resizeKafraBag: () => () => {},
    resolveKafraTheme: () => null, readPreference: () => null, savePreference() {},
    KAFRA_ROTATION_STORAGE_KEY: 'fixture', isKafraFilmTheme: () => false, takeKafraImage: () => null,
    window: { roAssetResolver: { resolveItemAsset: row => ({ type: row?.itemId === 4001 ? 'Card' : 'Healing' }) } }, requestAnimationFrame() {},
    displayItem: row => ({ ...row, name: `品${row.itemId}` }), itemIcon: () => create('img'),
    quantityDialog: (_scene, verb, item, done) => dialogs.push({ verb, item, done }),
  });
  const controller = { state: 'READY', snapshot, busy: false, pending: null, staleSnapshot: null, detail: null, open() {}, check() {},
    submit: (row, operation, amount) => { submits.push([row, operation, amount]); return Promise.resolve(true); }, ...controllerPatch };
  const scene = mount(controller, {});
  return { scene, all: nodes(scene), dialogs, submits };
}
test('window: an extension row opens the same quantity dialog and submits that row; busy rows disabled; no extension deposit', () => {
  const s = snap([extRow(3), extRow(4, undefined, { activeCommandId: 'busy' })]);
  const w = surface(s);
  const rows = w.all.filter(e => e.dataset.storId);
  assert.deepEqual(rows.map(e => [e.tag, e.dataset.storId, e.dataset.operation, e.dataset.index, e.disabled]),
    [['button', '3', 'WITHDRAW', '5', false], ['button', '4', 'WITHDRAW', '5', true]]);
  rows[0].handlers.click();
  assert.equal(w.dialogs.length, 1);
  assert.equal(w.dialogs[0].verb, '領出');
  assert.match(w.scene.querySelector().children.at(-1).textContent, /^擴充倉 3｜品501 × 3｜欄位 5/);
  w.dialogs[0].done(2);
  assert.deepEqual(w.submits, [[s.extensions[0].storage[0], 'WITHDRAW', 2]]);
  // The bag only deposits (into the main storage); nothing names an extension storage for a deposit.
  const deposits = w.all.filter(e => e.dataset.operation === 'DEPOSIT');
  assert.equal(deposits.length, s.inventory.length);
  assert.ok(deposits.every(e => e.dataset.storId === undefined && !/擴充倉/.test(e.attributes['aria-label'])));
  // Player text names storages only as 主倉 / 擴充倉 N / 擴N (the names the read-only package set), never storId.
  for (const e of w.all) for (const text of [e.textContent, e.title, e.attributes['aria-label']].filter(Boolean))
    assert.doesNotMatch(String(text), /stor_?id|storage_ext|premium/i);
  // Busy / stale / unavailable windows disable every extension row like the main rows.
  for (const patch of [{ busy: true }, { pending: { commandId } }, { staleSnapshot: s }, { state: 'UNCERTAIN' }]) {
    const busy = surface(s, patch);
    assert.ok(busy.all.filter(e => e.dataset.operation === 'WITHDRAW').every(e => e.disabled), JSON.stringify(Object.keys(patch)));
  }
  const empty = surface(snap([]));
  assert.equal(empty.all.filter(e => e.dataset.storId).length, 0, 'no extension storage, no extension rows');
});

// ---------- supply.field (Native #384 notify.cpp:448-458 writes field in every supply object) ----------
function stateDelta() {
  const context = { setTimeout, clearTimeout, AbortController, console };
  context.globalThis = context;
  loadDashboardCore({ files: ['state-delta'], autoRequires: false, context });
  return context.StateDelta;
}
test('supply.field: true/false follow the push; an old Native\'s supply object (no field) is false, even after true', () => {
  const S = stateDelta();
  let state = { character: { charId: 7 }, derived: {} };
  // project() returns the patch; the stream merges derived into the previous state (state-delta.js hot merge).
  const step = f => { const out = S.project(f, 7, state); state = { ...state, derived: { ...state.derived, ...out.derived } }; return state.derived.fieldSupply; };
  assert.equal(step({ supply: { item: 501, amount: 3, required: false, reason: '', field: true } }), true);
  assert.equal(step({ hp: [1, 2] }), true, 'a frame without supply keeps it');
  assert.equal(step({ supply: { item: 501, amount: 3, required: false, reason: '', field: false } }), false);
  assert.equal(step({ supply: { item: 501, amount: 3, required: false, reason: '', field: true } }), true);
  assert.equal(step({ supply: { item: 501, amount: 3, required: false, reason: '' } }), false, 'old exe: no field = off');
  for (const value of [1, 'true', null, {}, []]) assert.equal(step({ supply: { field: value } }), false, String(value));
  assert.doesNotThrow(() => step({ supply: null }));
  assert.equal(state.derived.fieldSupply, false);
});
