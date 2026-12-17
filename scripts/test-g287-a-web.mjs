// G8L-287 A (Web): field supply + 9 storages. Display and data safety only; Native (ghost-island-rathena #374) owns the rules.
// Rule: Web shows exactly what Native pushes/exports. Without extension storage rows and with pa_field_supply off (or a Native
// that does not push the flag), every screen is what it was before; extension storages are read only.
// Expected values come from the Native PR body "給 Web 包的對接" (E:/codex-task-data/g211-f287-a-field-supply/PR-BODY.md) and
// the work order, not from the code under test.
import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { mkdtemp, readFile, rm } from 'node:fs/promises';
import { join } from 'node:path';
import { tmpdir } from 'node:os';
import { runInNewContext } from 'node:vm';
import { createCombatLog, combatEventLine } from '../ops/ro-stack/dashboard/combat-log-push.mjs';
import { kafraSnapshot, kafraCommandPayload } from '../ops/ro-stack/dashboard/kafra-contract.mjs';
import * as kafra from '../ops/ro-stack/dashboard/kafra-ui.mjs';
import * as huntModel from '../ops/ro-stack/dashboard/hunt-settings-model.mjs';
import { playerPageSource } from './lib/player-page-source.mjs';
const supplyCopy = value => huntModel.supplyCopy(value);
import { createRescueStorage } from '../ops/ro-stack/dashboard/admin-rescue.mjs';
import { fixedDbRead } from '../ops/ro-stack/dev-console/providers.mjs';
import { runCharacterBackup, inspectCharacterCatalog } from '../ops/ro-stack/character-backup.mjs';
import { fixture, target } from './lib/character-backup-fixture.mjs';
import { base, events, item, epoch } from './fixtures/g285-combat-frame.mjs';
import { snapshot as kafraFixture, identity, commandId } from './kafra-test-data.mjs';
import { loadDashboardCore } from './lib/load-dashboard-core.mjs';

const read = rel => readFileSync(new URL(`../${rel}`, import.meta.url), 'utf8');
const NO_ENGLISH = /[A-Za-z]/;

// ---------- 1. combat LOG: two new sentences, through the real frame -> projection -> line path ----------
const field = (cs, eventType, facts, patch = {}) => item(cs, { eventType, source: 'rathena.pa.field_supply', facts, ...patch });
function logLines(evs, lineOptions) {
  const rows = [];
  const log = createCombatLog({ renderBatch: entries => rows.push(...entries.filter(e => e.kind === 'event').map(e => e.row)),
    lineForEvent: event => combatEventLine(event, lineOptions) });
  const context = { characterId: 150001, generation: 1, taken: false };
  log.handle(base(), context);
  assert.equal(log.handle(events(evs), context), 'ev');
  return rows;
}
const LINE_CASES = [
  // [name, event facts, expected line | null (dropped)]
  ['deposit main', ['FIELD_STORAGE_DEPOSIT', { amount: 12, storId: 0 }], '隨身倉庫：存入 12 件'],
  ['deposit ext 8', ['FIELD_STORAGE_DEPOSIT', { amount: 1, storId: 8 }], '隨身倉庫：存入 1 件'],
  ['buy with name', ['FIELD_SUPPLY_BUY', { itemId: 501, amount: 30 }], '補給：紅色藥水 ×30'],
  ['deposit storId 9', ['FIELD_STORAGE_DEPOSIT', { amount: 1, storId: 9 }], null],
  ['deposit storId -1', ['FIELD_STORAGE_DEPOSIT', { amount: 1, storId: -1 }], null],
  ['deposit storId missing', ['FIELD_STORAGE_DEPOSIT', { amount: 1 }], null],
  ['deposit storId string', ['FIELD_STORAGE_DEPOSIT', { amount: 1, storId: '1' }], null],
  ['deposit amount 0', ['FIELD_STORAGE_DEPOSIT', { amount: 0, storId: 0 }], null],
  ['deposit amount 1.5', ['FIELD_STORAGE_DEPOSIT', { amount: 1.5, storId: 0 }], null],
  ['buy itemId 0', ['FIELD_SUPPLY_BUY', { itemId: 0, amount: 3 }], null],
  ['buy amount missing', ['FIELD_SUPPLY_BUY', { itemId: 501 }], null],
  ['buy amount null', ['FIELD_SUPPLY_BUY', { itemId: 501, amount: null }], null],
];
test('1 combat LOG: FIELD_STORAGE_DEPOSIT / FIELD_SUPPLY_BUY sentences, invalid facts never shown', () => {
  for (const [name, [type, facts], expected] of LINE_CASES) {
    const rows = logLines([field(1, type, facts)], { itemName: id => (id === 501 ? '紅色藥水' : `道具 #${id}`) });
    assert.deepEqual(rows.map(r => r.line), expected === null ? [] : [expected], name);
  }
  // Wrong source for the field events, and the field source on another event type, are refused.
  assert.deepEqual(logLines([field(1, 'FIELD_SUPPLY_BUY', { itemId: 501, amount: 3 }, { source: 'rathena.mob.drop' })]), []);
  // Only the contract fields reach the row; prototype keys and extras are dropped.
  const [row] = logLines([field(1, 'FIELD_STORAGE_DEPOSIT', JSON.parse('{"amount":2,"storId":3,"extra":"x","__proto__":{"storId":1}}'))]);
  assert.deepEqual(Object.keys(row.facts).sort(), ['amount', 'storId']);
  assert.equal(row.source, 'rathena.pa.field_supply');
  // Default item name resolver (no catalog): the fallback is Chinese, never an English name.
  const [buy] = logLines([field(1, 'FIELD_SUPPLY_BUY', { itemId: 645, amount: 2 })]);
  assert.equal(buy.line, '補給：道具 #645 ×2');
  // Existing lines unchanged in the same frame (order kept).
  const mixed = logLines([item(1, { eventType: 'LOOT_ACQUIRED', source: 'rathena.inventory.pickup',
    facts: { itemId: 909, amount: 1, floorId: 3, evidenceKind: 'PA_PICKUP_INVENTORY_CONFIRMED' } }),
  field(2, 'FIELD_STORAGE_DEPOSIT', { amount: 5, storId: 2 })], { itemName: () => '果實' });
  assert.deepEqual(mixed.map(r => r.line), ['拾取 果實 (909) × 1', '隨身倉庫：存入 5 件']);
});
test('1 registration: flow-registry and the pinned Native contract carry both kinds', () => {
  const registry = JSON.parse(read('docs/g211/flow-registry.json'));
  const contract = JSON.parse(read('docs/g211/native-contract/notify-events.json'));
  for (const kind of ['FIELD_STORAGE_DEPOSIT', 'FIELD_SUPPLY_BUY']) {
    assert.deepEqual(registry.nativeEvents[`combat.eventType.${kind}`],
      { flow: 'F001', consumer: ['ops/ro-stack/dashboard/combat-frame.mjs'] });
    assert.ok(contract.frames.combat.events.some(e => e.kind === `eventType.${kind}`), kind);
  }
});

// ---------- 2. storage window: main + extension 1..8, read only ----------
const NOW = 1_800_000_000_000;
function kafraInput(extensionRows) {
  const s = kafraFixture();
  return { accountId: 8, charId: 7, now: NOW, service: s.service, ...(extensionRows === undefined ? {} : { extensionRows }),
    state: { accountId: 8, charId: 7, revision: 20, agentEnabled: true, controlOwner: 'SERVER_AGENT', ownershipState: 'SERVER_AGENT', agentMode: 'PERSISTENT_IDLE' },
    live: { accountId: 8, fresh: true, revision: 20, map: 'prontera' },
    model: { character: { revision: 20, inventoryGeneration: 10 }, inventory: s.inventory },
    storageRow: { revision: 20, generation: 30, updatedAt: NOW, available: true, activeCommandId: '',
      snapshot: { schemaVersion: 1, accountId: 8, storId: 0, capacity: 600, usedSlots: 2, entries: s.storage } } };
}
const extEntries = (n, itemId = 909) => Array.from({ length: n }, (_, i) => ({ storageIndex: i, itemId, amount: 3, itemIdentity: identity(itemId) }));
// G8L-211 F1 (D31): rows carry their own generation, as Native #384 exports them (persistent_agent_live_storage.storage_generation).
const extRow = (storId, used = 1, patch = {}) => ({ storId, generation: 40 + storId, activeCommandId: '', snapshot: { schemaVersion: 1, accountId: 8, storId, capacity: 600,
  usedSlots: used, entries: extEntries(used), ...patch } });
test('2 kafraSnapshot: no extension rows = the old snapshot exactly; valid rows listed by storId, bad rows dropped alone', () => {
  const old = kafraSnapshot(kafraInput());
  for (const none of [undefined, null, [], [null], 'x', 0, false, {}])
    assert.deepEqual(kafraSnapshot(kafraInput(none)), old, String(none));
  assert.equal('extensions' in old, false);
  const got = kafraSnapshot(kafraInput([extRow(3, 2), extRow(1, 600)]));
  assert.deepEqual(got.extensions.map(e => [e.storId, e.usedSlots, e.capacity, e.storage.length]), [[1, 600, 600, 600], [3, 2, 600, 2]]);
  assert.deepEqual({ ...got, extensions: undefined }, { ...old, extensions: undefined }, 'main storage untouched');
  const BAD = [
    ['storId 0', extRow(0)], ['storId 9', extRow(9)], ['storId 1.5', { ...extRow(1), storId: 1.5 }],
    ['snapshot storId differs', extRow(2, 1, { storId: 3 })], ['other account', extRow(2, 1, { accountId: 9 })],
    ['schemaVersion 2', extRow(2, 1, { schemaVersion: 2 })], ['capacity 0', extRow(2, 1, { capacity: 0 })],
    ['used != entries', extRow(2, 1, { usedSlots: 2 })], ['entries not array', extRow(2, 0, { entries: null })],
    ['bad identity', extRow(2, 1, { entries: [{ storageIndex: 0, itemId: 909, amount: 3, itemIdentity: identity(501) }] })],
    ['no snapshot', { storId: 2 }], ['proto key', JSON.parse('{"storId":2,"__proto__":{"snapshot":{}}}')],
  ];
  for (const [name, bad] of BAD)
    assert.deepEqual(kafraSnapshot(kafraInput([bad, extRow(4)])).extensions.map(e => e.storId), [4], name);
  assert.deepEqual(kafraSnapshot(kafraInput([extRow(2), extRow(2, 3)])).extensions.map(e => [e.storId, e.usedSlots]), [[2, 1]], 'duplicate storId kept once');
  // An inconsistent main storage shows nothing, extension rows or not.
  const stale = kafraInput([extRow(1)]); stale.storageRow.revision = 19;
  assert.deepEqual(kafraSnapshot(stale), { accountId: 8, charId: 7, available: false, consistent: false, reason: 'KAFRA_READBACK_STALE' });
});
// G8L-211 F1 (D31, 規格與舊測試衝突直接遷移): extension rows now withdraw from their own storage, never as a main-storage command.
test('2 extension rows withdraw from their own storage, never as a main-storage command', () => {
  const s = kafraSnapshot(kafraInput([extRow(1, 2)]));
  for (const row of s.extensions[0].storage) {
    const p = kafraCommandPayload(s, row, 'WITHDRAW', 1, commandId);
    assert.deepEqual([p.storId, p.storageGeneration, p.storageIndex], [1, 41, row.storageIndex]);
  }
  assert.equal(kafraCommandPayload(s, s.storage[0], 'WITHDRAW', 1, commandId).storId, 0);
});

// The real kafraSurface with a minimal DOM (same harness shape as test-kafra-rejection.mjs).
class Element {
  constructor(tag, className = '', text = '') { Object.assign(this, { tag, className, textContent: text, children: [], dataset: {}, handlers: {}, style: {}, attributes: {}, classList: { add() {} } }); }
  append(...nodes) { this.children.push(...nodes); }
  replaceChildren(...nodes) { this.children = nodes; }
  setAttribute(name, value) { this.attributes[name] = value; }
  addEventListener(name, fn) { this.handlers[name] = fn; }
}
const nodes = node => [node, ...node.children.flatMap(nodes)];
function surface(snapshot) {
  const source = read('ops/ro-stack/dashboard/kafra-surface.mjs');
  const create = (...args) => new Element(...args);
  const start = source.indexOf('export function kafraSurface'), end = source.indexOf('export function mountKafra');
  const categories = source.slice(source.indexOf('const categories='), source.indexOf('const readPreference='));
  const mount = runInNewContext(categories + source.slice(start, end).replace('export ', '') + '\nkafraSurface', {
    ...kafra, create, roWindow: () => create('section'), resizeKafraBag: () => () => {},
    resolveKafraTheme: () => null, readPreference: () => null, savePreference() {},
    KAFRA_ROTATION_STORAGE_KEY: 'fixture', isKafraFilmTheme: () => false, takeKafraImage: () => null,
    window: { roAssetResolver: { resolveItemAsset: row => ({ type: row?.itemId === 4001 ? 'Card' : 'Healing' }) } }, requestAnimationFrame() {},
    displayItem: row => ({ ...row, name: `品${row.itemId}` }), itemIcon: () => create('img'),
  });
  const controller = { state: 'READY', snapshot, busy: false, pending: null, staleSnapshot: null, detail: null, open() {}, check() {}, submit() { throw Error('no submit'); } };
  const scene = mount(controller, {});
  const all = nodes(scene);
  return { scene, all, list: all.find(e => e.className === 'town-service-storage-list'),
    count: all.find(e => e.tag === 'span' && /^數量 /.test(e.textContent)) ?? all.find(e => e.tag === 'span'),
    breakdown: all.find(e => e.className === 'kafra-storage-breakdown') };
}
test('2 surface: extensions merged read only with total and per-storage usage; without them the window is unchanged', () => {
  const plain = surface(kafraSnapshot(kafraInput()));
  assert.equal(plain.count.textContent, '數量 2 / 600');
  assert.equal(plain.breakdown?.hidden ?? true, true);
  assert.equal(plain.breakdown?.textContent ?? '', '');
  assert.deepEqual(plain.list.children.map(e => [e.tag, e.dataset.operation]), [['button', 'WITHDRAW'], ['button', 'WITHDRAW']]);
  const merged = surface(kafraSnapshot(kafraInput([extRow(1, 600), extRow(5, 2)])));
  assert.equal(merged.count.textContent, '數量 604 / 1800');
  assert.equal(merged.breakdown.hidden, false);
  assert.equal(merged.breakdown.textContent, '主倉 2/600・擴充倉 1 600/600・擴充倉 5 2/600');
  // Category 'item' (Healing): the 2 main rows and (G8L-211 F1, D31) the 602 extension rows are withdraw buttons.
  const rows = merged.list.children;
  assert.equal(rows.length, 604);
  assert.deepEqual(rows.slice(0, 2).map(e => [e.tag, e.dataset.operation]), [['button', 'WITHDRAW'], ['button', 'WITHDRAW']]);
  for (const row of rows.slice(2)) {
    assert.equal(row.tag, 'button'); assert.equal(row.dataset.operation, 'WITHDRAW'); assert.equal(typeof row.handlers.click, 'function');
    assert.match(row.title, /^擴充倉 [15]｜/);
  }
  assert.deepEqual([...new Set(rows.slice(2).map(e => e.dataset.storId))], ['1', '5']);
  assert.equal(nodes(merged.scene).filter(e => e.dataset.operation === 'WITHDRAW').length, 604, 'every storage row withdraws');
  assert.equal(nodes(merged.scene).filter(e => e.dataset.operation === 'DEPOSIT' && e.dataset.storId).length, 0, 'no deposit into an extension storage');
  assert.doesNotMatch(merged.breakdown.textContent + merged.count.textContent, NO_ENGLISH);
});

test('2 surface: extension rows follow the category tab; an unverified snapshot shows no extension storage', () => {
  const mixed = surface(kafraSnapshot(kafraInput([extRow(1, 2), extRow(2, 1, { entries: extEntries(1, 4001) })])));
  assert.equal(mixed.count.textContent, '數量 5 / 1800');
  assert.deepEqual(mixed.list.children.filter(e => e.dataset.storId).map(e => e.dataset.storId), ['1', '1'], 'the card in 擴充倉 2 is not a 消耗 row');
  const unverified = surface({ ...kafraSnapshot(kafraInput([extRow(1, 2)])), consistent: false });
  assert.equal(unverified.all.filter(e => e.dataset.storId).length, 0);
  assert.equal(unverified.breakdown.hidden, true);
  assert.doesNotMatch(unverified.count.textContent, /^數量 /);
});

// The real readKafraSnapshot (dashboard.mjs) with fake SQL: one extra read of stor_id 1..8, a damaged row is dropped alone.
function readKafra(extOut, sqls = []) {
  const source = read('ops/ro-stack/dashboard.mjs');
  const start = source.indexOf('async function readKafraSnapshot(');
  const fn = source.slice(start, source.indexOf('\n}\n', start) + 2);
  const s = kafraInput();
  const hex = value => Buffer.from(JSON.stringify(value)).toString('hex');
  const main = ['20', '30', '1', '', String(NOW), hex(s.storageRow.snapshot)].join('\t');
  const context = { Number, String, JSON, Promise, SyntaxError, Date: { now: () => NOW },
    HttpError: class extends Error {}, LIVE_STATUS_MAX_AGE_MS: 15000, SUPPLY_TOWN_STORAGE: { prontera: s.service },
    sql: async q => { sqls.push(q); return q.includes('information_schema') ? '1\t1' : q.includes('stor_id=0') ? main : extOut(hex); },
    readAgentStateRow: async () => s.state, readPersistentAgentLiveStatusRow: async () => ({ accountId: 8 }), readServerAgentReadModel: async () => s.model,
    createLiveStatusView: () => s.live, decodeHexText: v => Buffer.from(String(v), 'hex').toString('utf8'),
    kafraSnapshot: input => kafraSnapshot({ ...input, now: NOW }), kafraServiceProjection: (_map, _snapshot, legacy) => legacy,
    catalogEntry: id => ({ name: `目錄${id}` }), kafraItemStorable: () => true, resolveItemAsset: () => null,
    persistentAgentReadModelSchemaUnavailable: () => false,
    windowReaders: () => ({ snapshot: null }) }; // PK-N5 1c: no pushed snapshot, the export read under test
  return runInNewContext(`(${fn})`, context)({ characterId: 7, accountId: 8 }).then(value => JSON.parse(JSON.stringify(value)));
}
test('2 readKafraSnapshot: reads extension rows 1..8 once, names them, survives a damaged row and an empty result', async () => {
  const sqls = [];
  const none = await readKafra(() => '', sqls);
  assert.equal(none.consistent, true); assert.equal('extensions' in none, false);
  assert.deepEqual(sqls.filter(q => /stor_id BETWEEN 1 AND 8/.test(q)).length, 1);
  assert.match(sqls.find(q => /stor_id BETWEEN 1 AND 8/.test(q)), /account_id=8 AND stor_id BETWEEN 1 AND 8 AND available=1 ORDER BY stor_id LIMIT 8;/);
  // G8L-211 F1 (D31): each line also carries storage_generation and active_command_id.
  const two = await readKafra(hex => [`2\t42\t\t${hex(extRow(2, 1).snapshot)}`, '3\t43\t\tZZ', `4\t44\t\t${hex(extRow(4, 2).snapshot)}`, '5\t45\t\t'].join('\n'));
  assert.deepEqual(two.extensions.map(e => e.storId), [2, 4]);
  assert.deepEqual([...new Set(two.extensions.flatMap(e => e.storage.map(r => r.name)))], ['目錄909']);
  assert.equal(two.storage.length, 2, 'main storage unchanged');
});

// ---------- 3. supply settings wording (Native supply.field) ----------
test('3 supply wording: off (and absent) is today\'s text; on says field supply, buy only, no sell control', () => {
  const off = { storeLootSub: '回世界樹時一併存入倉庫', zenySub: '買不起補給品就停止掛機，留在世界樹待機', zenyCtl: '待機',
    note: '自動補給只存倉、不販售。要賣東西請自行到商店。', summaryTail: '瓶回世界樹補給' };
  for (const value of [false, undefined, null, 0, 1, 'true', {}]) assert.deepEqual(supplyCopy(value), off, String(value));
  const on = supplyCopy(true);
  assert.match(on.note, /野外原地/); assert.match(on.note, /只買不賣/);
  assert.match(on.storeLootSub, /野外/); assert.doesNotMatch(on.storeLootSub, /回世界樹/);
  assert.match(on.zenySub, /回原地繼續掛機/); assert.doesNotMatch(on.zenySub, /停止掛機/);
  for (const text of Object.values(on)) assert.doesNotMatch(text, NO_ENGLISH);
  assert.equal(on.zenyCtl, '休息'); assert.doesNotMatch(on.summaryTail, /回世界樹/); assert.match(on.summaryTail, /就地/);
  // The page reads the flag per render and has no sell control in either mode.
  const page = read('ops/ro-stack/dashboard/hunt-settings.js');
  assert.equal((page.match(/supplyCopy\(ctx\(\)\.fieldSupply\)/g) ?? []).length, 2);
  for (const use of ['sub: copy.zenySub', 'ctl: copy.zenyCtl', 'sub: copy.storeLootSub', "'<p class=\"hs-note\">' + copy.note + '</p>'", '.summaryTail'])
    assert.ok(page.includes(use), use);
  for (const text of Object.values(supplyCopy(false)).filter(text => text.length > 2)) assert.ok(!page.includes(text), `no fixed copy left in the page: ${text}`);
  assert.doesNotMatch(page, /services\.sell|data-k="supply\.sell|sw\('supply\.sell/);
  assert.match(playerPageSource(), /fieldSupply: lastState\?\.derived\?\.fieldSupply === true,/);
});
function stateDelta() {
  const context = { setTimeout, clearTimeout, AbortController, console };
  context.globalThis = context;
  loadDashboardCore({ files: ['state-delta'], autoRequires: false, context });
  return context.StateDelta;
}
test('3 state-delta: supply.field is projected only when pushed, true only for boolean true', () => {
  const S = stateDelta();
  const field = f => S.project(f, 7, { character: { charId: 7 }, derived: {} }).derived.fieldSupply;
  // G8L-211 F1 (D31): Native #384 writes field in every supply object, so an older Native's supply object means off (false).
  assert.equal(field({ supply: { item: 501, amount: 3, required: false, reason: '' } }), false, 'older Native: no flag');
  assert.equal(field({ supply: { item: 501, amount: 3, field: true } }), true);
  for (const value of [false, 1, 'true', null]) assert.equal(field({ supply: { field: value } }), false, String(value));
  assert.equal(field({ hp: [1, 2] }), undefined, 'a frame without supply leaves it alone');
});

// ---------- 5. standby reason sentence ----------
function standbyNotice(S, code, fieldSupply) {
  const nodes = new Map();
  const query = selector => { if (!nodes.has(selector)) nodes.set(selector, { disabled: false, title: '', textContent: '' }); return nodes.get(selector); };
  const derived = { runtimePhase: 'IDLE', standbyReason: { code }, ...(fieldSupply === undefined ? {} : { fieldSupply }) };
  S.syncAutomationControls({ running: false, derived }, { query, taskInProgress: () => false, message: value => String(value), rejected: false });
  return query('#automationNotice').textContent;
}
test('5 standby: STORAGE_FULL speaks of 9 storages only with field supply on; every other code unchanged', () => {
  const S = stateDelta();
  for (const flag of [undefined, false]) assert.equal(standbyNotice(S, 'STORAGE_FULL', flag), '倉庫已滿，請整理倉庫');
  assert.equal(standbyNotice(S, 'STORAGE_FULL', true), '9 個倉庫都滿了，請整理倉庫');
  const contract = JSON.parse(read('docs/g211/native-contract/standby-reasons.json'));
  const changed = Object.keys(contract.codes).filter(code => standbyNotice(S, code, true) !== standbyNotice(S, code, false));
  assert.deepEqual(changed, ['STORAGE_FULL']);
  for (const code of ['INVENTORY_FULL_NO_STORAGE', 'INVENTORY_FULL_NOTHING_STORABLE', 'INVENTORY_MAJOR_OVERWEIGHT', 'OVERWEIGHT', 'SUPPLY_BUY_OVER_WEIGHT_NO_STORAGE'])
    assert.doesNotMatch(standbyNotice(S, code, true), /倉庫已滿/, code);
  assert.equal(S.knownReasonText('STORAGE_FULL'), '倉庫已滿，請整理倉庫', 'the one-argument callers keep the base sentence');
  assert.equal(S.knownReasonText('constructor', true), undefined);
});

// ---------- 4. data safety: every storage enumeration includes storage_ext1..8, absent tables never fail ----------
const EXT = Array.from({ length: 8 }, (_, i) => `storage_ext${i + 1}`);
async function backupSetup(fn) {
  const dir = await mkdtemp(join(tmpdir(), 'g287-backup-'));
  const f = fixture();
  try { await fn({ ...f, dir, options: { db: f.db, target, charId: 101, accountId: 10, file: join(dir, 'backup.json') } }); }
  finally { f.close(); await rm(dir, { recursive: true, force: true }); }
}
const offline = f => f.sql.exec("UPDATE `char` SET online='0'; UPDATE persistent_agent_state SET agent_enabled='0',control_owner='OPENKORE',ownership_state='OPENKORE',runtime_state='INACTIVE',runtime_instance_id=NULL; UPDATE persistent_agent_command SET command_status='CONFIRMED'");
test('4 character-backup: extension storages are account storages; absent tables change nothing', async () => {
  await backupSetup(async f => {
    const before = inspectCharacterCatalog(structuredClone(f.catalog), true);
    assert.equal(before.status, 'CATALOG_OK');
    f.add('storage_ext1', [{ id: '41', account_id: '10', value: 'e1' }], ['id']);
    f.add('storage_ext8', [{ id: '48', account_id: '10', value: 'e8' }, { id: '49', account_id: '11', value: 'other' }], ['id']);
    const after = inspectCharacterCatalog(structuredClone(f.catalog), true);
    assert.equal(after.status, 'CATALOG_OK');
    for (const name of ['storage_ext1', 'storage_ext8'])
      assert.deepEqual(after.tables.find(t => t.name === name), { name, classification: 'ACCOUNT', engine: 'InnoDB', engineRequired: true });
    offline(f);
    const result = await runCharacterBackup({ ...f.options, action: 'backup', includeAccount: true });
    const saved = JSON.parse(await readFile(f.options.file));
    assert.deepEqual(saved.rows.storage_ext1.map(r => Buffer.from(r.value, 'hex').toString()), ['e1']);
    assert.deepEqual(saved.rows.storage_ext8.map(r => Buffer.from(r.value, 'hex').toString()), ['e8'], 'only this account');
    assert.deepEqual(Object.keys(saved.guards.storage).sort(), ['storage', 'storage_ext1', 'storage_ext8']);
    // Restore puts the extension storage back like storage.
    f.sql.exec("UPDATE storage_ext1 SET value='moved'");
    await runCharacterBackup({ ...f.options, action: 'restore', includeAccount: true, expectedSha256: result.sha256, preimage: join(f.dir, 'pre.json') });
    assert.equal(f.all('storage_ext1')[0].value, 'e1');
  });
});
test('4 character-backup: a character-only restore refuses when an extension storage changed (like storage)', async () => {
  await backupSetup(async f => {
    f.add('storage_ext3', [{ id: '43', account_id: '10', value: 'e3' }], ['id']);
    offline(f);
    const result = await runCharacterBackup({ ...f.options, action: 'backup' });
    f.sql.exec("UPDATE storage_ext3 SET value='changed'");
    await assert.rejects(runCharacterBackup({ ...f.options, action: 'restore', expectedSha256: result.sha256, preimage: join(f.dir, 'pre.json') }), /STORAGE_CHANGED/);
  });
});
test('4 character-backup: a pet egg in an extension storage refuses the account scope like storage', async () => {
  await backupSetup(async f => {
    f.add('storage_ext2', [{ id: '42', account_id: '10', card0: '256', card1: '5', card2: '0' }], ['id']);
    offline(f);
    await assert.rejects(runCharacterBackup({ ...f.options, action: 'backup', includeAccount: true }), /PET_EGG_ACCOUNT_SCOPE_UNSUPPORTED/);
  });
});
test('4 character-backup: an extension storage is a value table that must be transactional, like storage', async () => {
  await backupSetup(async f => {
    f.add('storage_ext6', [{ id: '46', account_id: '10', value: 'e6' }], ['id']);
    const catalog = structuredClone(f.catalog);
    for (const t of catalog.tables) if (t.name === 'storage' || t.name === 'storage_ext6') t.engine = 'MyISAM';
    const tables = inspectCharacterCatalog(catalog, false).tables;
    for (const name of ['storage', 'storage_ext6']) assert.equal(tables.find(t => t.name === name).engineRequired, true, name);
  });
});
test('4 character-backup: an egg of this character held in another account\'s extension storage refuses backup, like storage', async () => {
  await backupSetup(async f => {
    f.sql.exec("UPDATE inventory SET card0='256', card1='9', card2='0' WHERE id='1'");
    f.add('pet', [{ pet_id: '9', account_id: '0', char_id: '0', incubate: '1', name: '蛋' }], ['pet_id']);
    f.add('storage_ext4', [{ id: '44', account_id: '11', card0: '256', card1: '9', card2: '0', card3: '0' }], ['id']);
    await assert.rejects(runCharacterBackup({ ...f.options, action: 'backup', file: join(f.dir, 'held.json') }), /PET_EGG_HELD_ELSEWHERE/);
    f.sql.exec("UPDATE storage_ext4 SET card0='0'");
    assert.equal((await runCharacterBackup({ ...f.options, action: 'backup', file: join(f.dir, 'clear.json') })).status, 'BACKED_UP');
  });
});
test('4 admin rescue backup: storage brings the existing extension tables by account; none exist = same tables as before', async () => {
  for (const [existing, expected] of [['', []], ['storage_ext2\nstorage_ext7', ['storage_ext2', 'storage_ext7']],
    ['storage_ext9\nstorage\nstorage_ext1; DROP', []]]) {
    const dir = await mkdtemp(join(tmpdir(), 'g287-rescue-'));
    try {
      const sqls = [];
      const sql = async q => { sqls.push(q); return q.includes('information_schema.TABLES') ? existing : q.includes('information_schema.COLUMNS') ? 'a' : '1'; };
      const store = createRescueStorage({ sql, instancesRoot: join(dir, 'i'), outputRoot: dir });
      await store.backup({ charId: 101, requestId: 'r1', beforeState: { accountId: 10 } });
      const saved = JSON.parse(await readFile(join(dir, 'backups', '101', 'r1.json'), 'utf8'));
      assert.deepEqual(Object.keys(saved.tables), ['char', 'persistent_agent_state', 'inventory', 'storage', 'persistent_agent_command', ...expected], existing);
      for (const name of expected) assert.ok(sqls.includes(`SELECT * FROM \`${name}\` WHERE account_id=10;`), name);
      // A caller-chosen list without storage (character lifecycle) is not widened.
      const lifecycle = createRescueStorage({ sql, instancesRoot: join(dir, 'i'), outputRoot: join(dir, 'l') });
      await lifecycle.backup({ charId: 101, requestId: 'r2', beforeState: { accountId: 10 }, tables: ['char', 'inventory'] });
      assert.deepEqual(Object.keys(JSON.parse(await readFile(join(dir, 'l', 'backups', '101', 'r2.json'), 'utf8')).tables), ['char', 'inventory']);
    } finally { await rm(dir, { recursive: true, force: true }); }
  }
});
// A root with no runtime folder and an empty env: even code that ignored `read` could never reach a secrets file or a DB.
const SANDBOX = { root: join(tmpdir(), 'g287-no-production-root'), env: {} };
test('4 dev-console economyState: potions in existing extension storages are summed; no tables = the old query', () => {
  const run = tables => {
    const queries = [];
    const readSql = q => { queries.push(q); return q.includes('information_schema') ? tables.map(t => [t]) : []; };
    fixedDbRead('economyState', 101, { read: readSql, ...SANDBOX });
    return queries.at(-1);
  };
  const old = run([]);
  assert.match(old, /\(SELECT COALESCE\(SUM\(amount\),0\) FROM storage WHERE account_id=c\.account_id AND nameid=502\),\(SELECT COALESCE\(SUM\(amount\),0\) FROM storage WHERE account_id=c\.account_id AND nameid=503\) FROM/);
  const withExt = run(['storage_ext1', 'storage_ext4', 'storage_ext9', 'login']);
  for (const id of [502, 503]) for (const table of ['storage', 'storage_ext1', 'storage_ext4'])
    assert.ok(withExt.includes(`(SELECT COALESCE(SUM(amount),0) FROM ${table} WHERE account_id=c.account_id AND nameid=${id})`), `${table} ${id}`);
  assert.doesNotMatch(withExt, /storage_ext9|FROM login/);
  // Other reads never look the tables up.
  const queries = [];
  fixedDbRead('commands', 101, { read: q => { queries.push(q); return []; }, ...SANDBOX });
  assert.equal(queries.length, 1);
  assert.deepEqual(EXT.length, 8);
});
