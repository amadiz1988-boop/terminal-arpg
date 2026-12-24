#!/usr/bin/env node
// 整理背包 (user, 12/24): what may be sold, one trade at a time, and where it stops.
import {ReasonText} from '../ops/ro-stack/dashboard/reason-text.generated.mjs';
import {noStorageIds} from './gen-no-storage-items.mjs';
import {NO_STORAGE_ITEMS} from '../ops/ro-stack/dashboard/no-storage-items.mjs';
import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
import {test} from 'node:test';

const D = '../ops/ro-stack/dashboard/';
const {isJunk, junkRows, sellLines, totalOf, GROUPS} = await import(D + 'bag-junk.mjs'), {JUNK_ITEMS} = await import(D + 'bag-junk-items.mjs');
const {createTradeQueue, stopWhenAway} = await import(D + 'trade-queue.mjs'), {merchantSnapshot} = await import(D + 'merchant-contract.mjs');
const junk = {inventoryIndex: 3, itemId: 914, amount: 145, category: 'etc', equipMask: 0, equipped: false, refine: 0, cardIds: []};
const row = (over = {}) => ({...junk, ...over});

test('junk: only an allowlisted plain stack', () => {
  assert.ok(isJunk(junk));
  for (const [name, over] of Object.entries({
    worn: {equipMask: 2}, 'worn (flag)': {equipped: true}, bound: {b: 1}, 'bound identity': {itemIdentity: {bound: 1}},
    rental: {itemIdentity: {expireTime: 5}}, refined: {refine: 4}, 'refined identity': {itemIdentity: {refine: 1}}, broken: {at: 1}, carded: {cardIds: [0, 4009, 0, 0]},
    'not etc': {category: 'equipment'}, card: {category: 'card', itemId: 4009}, 'no category': {category: undefined}, none: {amount: 0}, 'no amount': {amount: undefined},
    'an item nobody listed (a new skill card)': {itemId: 999999},
  })) assert.equal(isJunk(row(over)), false, name);
  assert.equal(isJunk(null), false); assert.deepEqual(junkRows(undefined), []);
  assert.deepEqual(junkRows([row({fv: 0}), row({fv: 1})]).length, 1, 'locked is not counted');
});
test('junk: nothing a service uses is on the list', () => {
  // refine / forge / ore / gem / gacha coin / gemstones / cards; Jellopy is forge material here
  for (const id of [909, 919, 984, 985, 1010, 1011, 756, 757, 998, 999, 1002, 1003, 715, 716, 717, 7033, 713, 4001, 4009, 6417, 6418]) assert.ok(!JUNK_ITEMS.has(id), String(id));
  assert.ok(JUNK_ITEMS.size > 400);
});
test('sell lines: everything with a price, dearest first; only plain unlocked junk is ticked', () => {
  const bag = [row(), row({inventoryIndex: 4, itemId: 935, amount: 2}), row({inventoryIndex: 5, itemId: 938}), row({inventoryIndex: 6, itemId: 949}), row({inventoryIndex: 7, itemId: 955})];
  const quote = (inventoryIndex, itemId, unitPrice, over) => ({inventoryIndex, itemId, amount: 145, unitPrice, locked: false, plain: true, ...over});
  const lines = sellLines(bag, [quote(3, 914, 4), quote(4, 935, 900), quote(5, 914, 9), quote(6, 949, 5, {locked: true}), quote(7, 955, 1, {locked: undefined, plain: undefined})]);
  assert.deepEqual(lines.map(l => [l.itemId, l.quantity, l.unitPrice, l.locked, l.unsure, l.ticked]),
    [[935, 2, 900, false, false, true], [949, 145, 5, true, false, false], [914, 145, 4, false, false, true], [955, 145, 1, false, true, false]]);
  assert.equal(totalOf(lines), 1800 + 725 + 580 + 145); assert.deepEqual(sellLines(bag, undefined), []);
  const one = (over, q = {}) => sellLines([row(over)], [quote(3, over.itemId ?? 914, 4, q)])[0];
  assert.deepEqual([one({fv: 1}).locked, one({fv: 0}, {locked: true}).locked], [true, false], 'the pushed lock is newer than the snapshot');
  assert.equal(one({equipMask: 2}), undefined, 'worn is not on the list'); assert.equal(one({}, {plain: false}).ticked, false, 'bound: shown, not ticked');
  for (const [over, group, valuable] of [[{itemId: 999999, category: 'card'}, '卡片', true], [{itemId: 1201, category: 'equipment', refine: 4}, '裝備', true], [{itemId: 501, category: 'consumable'}, '消耗', false], [{itemId: 984}, '其他', false]])
    { const l = one(over); assert.deepEqual([l.group, l.valuable, l.ticked], [group, valuable, false]); assert.ok(GROUPS.includes(l.group)); }
});
test('a shop just opened: a row without its kind takes it from the page\'s own bag; with no word at all it is asked about', async () => {
  const {withLock} = await import('../ops/ro-stack/dashboard/item-lock.mjs'), bare = {inventoryIndex: 4, itemId: 1505, amount: 1}, before = globalThis.lastState;
  try {
    globalThis.lastState = {inventory: [{inventoryIndex: 4, itemId: 1505, category: 'equipment', fv: 1}, {inventoryIndex: 5, itemId: 1505, category: 'card'}]};
    assert.deepEqual(withLock(bare), {...bare, category: 'equipment', fv: 1}); assert.equal(withLock({...bare, fv: 0}).fv, 0, 'a pushed lock is not overwritten');
    globalThis.lastState = undefined; const row = withLock(bare); assert.deepEqual(row, bare);
    const [line] = sellLines([row], [{inventoryIndex: 4, itemId: 1505, amount: 1, unitPrice: 9, locked: false, plain: true}]); assert.deepEqual([line.valuable, line.ticked], [true, false]);
  } finally { globalThis.lastState = before; }
});
test('merchant snapshot: the lock travels on the sell row, the identity stays home', () => {
  const inv = (inventoryIndex, id) => ({inventoryIndex, inventoryGeneration: 7, itemId: 914, amount: 1, ...(id ? {itemIdentity: {itemId: 914, favorite: 0, bound: 0, expireTime: 0, ...id}} : {})});
  const sell = i => ({inventoryIndex: i, inventoryGeneration: 7, itemId: 914, amount: 1, unitPrice: 4});
  const catalog = {schemaVersion: 1, available: true, truncated: false, map: 'g8l_hub', zeny: 5, shops: [{npcName: 'm', targetMap: 'g8l_hub', x: 1, y: 1, shopType: 'NORMAL_ZENY', stockPolicy: 'UNLIMITED', buy: [], sell: [0, 1, 2, 3, 4].map(sell)}]};
  const out = merchantSnapshot({charId: 9, accountId: 3, state: {charId: 9, accountId: 3, agentEnabled: true, controlOwner: 'SERVER_AGENT', ownershipState: 'SERVER_AGENT', revision: 2},
    live: {fresh: true, accountId: 3, revision: 2, zeny: 5, map: 'g8l_hub'}, catalogRow: {revision: 2, inventoryGeneration: 7, catalog},
    model: {character: {revision: 2, inventoryGeneration: 7}, inventory: [inv(0, {}), inv(1, {favorite: 1}), inv(2, {bound: 1}), inv(3, {expireTime: 9}), inv(4)]}});
  assert.equal(out.available, true, out.reason);
  assert.deepEqual(out.shops[0].sell.map(r => [r.locked, r.plain]), [[false, true], [true, true], [false, false], [false, false], [undefined, undefined]]);
  assert.ok(out.inventory.every(r => !('itemIdentity' in r)));
  // only the pushed window snapshot has the identity; the reader asks for it
  assert.match(readFileSync(new URL('../ops/ro-stack/dashboard.mjs', import.meta.url), 'utf8'), /windowReaders\(charId, 'MERCHANT'\);[\s\S]{0,260}readers\.readModel\(charId, true\)/);
});

const say = code => ReasonText.display(code, 'portable', code);
function rig({fail = 0, lose = 0, most, inOrder} = {}) {
  const sent = [], controller = {state: 'IDLE', detail: null, busy: false, pending: null, stateLoading: false, categoryLoading: false, snapshot: {inventoryGeneration: 1}};
  const queue = createTradeQueue({controller, rowOf: line => (line.gone ? null : {...line, inventoryGeneration: controller.snapshot.inventoryGeneration}),
    most, inOrder, say, submit: async picks => { sent.push(...picks.map(pick => pick.row.itemId)); controller.state = 'SUBMITTING'; controller.busy = true; return true; }});
  const tick = () => new Promise(resolve => setImmediate(resolve));
  const settle = async (state = sent.length === fail ? 'REJECTED' : sent.length === lose ? 'UNCERTAIN' : 'CONFIRMED', detail = null) => {
    controller.state = state; controller.detail = detail; controller.busy = false; controller.snapshot = {inventoryGeneration: controller.snapshot.inventoryGeneration + 1}; queue.step(); await tick(); };
  return {sent, controller, queue, tick, settle};
}
const lines = n => Array.from({length: n}, (_, i) => ({itemId: i + 1, inventoryIndex: i, quantity: 1, unitPrice: 1}));

test('queue: twelve kinds, one at a time, in order, each once', async () => {
  const r = rig(); assert.ok(r.queue.start(lines(12))); await r.tick(); assert.equal(r.queue.start(lines(2)), false, 'a second press adds nothing');
  for (let i = 1; i <= 12; i++) { assert.equal(r.sent.length, i); r.queue.step(); await r.tick(); assert.equal(r.sent.length, i, 'updates before the result send nothing'); await r.settle(); }
  assert.deepEqual(r.sent, lines(12).map(l => l.itemId)); assert.deepEqual([r.queue.done, r.queue.left, r.queue.running, r.queue.reason], [12, 0, false, '']);
});
test('queue: a refusal at the sixth stops there and says so', async () => {
  const r = rig({fail: 6}); r.queue.start(lines(9)); await r.tick(); for (let i = 0; i < 6; i++) await r.settle(undefined, i === 5 ? '背包資料已更新' : null);
  assert.deepEqual([r.queue.done, r.queue.left, r.queue.running, r.queue.reason, r.sent.length], [5, 4, false, '背包資料已更新', 6]);
  await r.settle('CONFIRMED'); assert.equal(r.sent.length, 6);
});
test('queue: an English code is never shown; no answer, a changed price or a gone row stops', async () => {
  let r = rig({fail: 1}); r.queue.start(lines(2)); await r.tick(); await r.settle('REJECTED', 'MERCHANT_STALE'); assert.equal(r.queue.reason, '伺服器沒有接受');
  for (const state of ['UNCERTAIN', 'CLOSED', 'CHECKING']) { r = rig(); r.queue.start(lines(2)); await r.tick(); await r.settle(state); assert.equal(r.queue.running, false, state); assert.match(r.queue.reason, /以背包為準/); assert.equal(r.sent.length, 1); }
  r = rig(); r.queue.start([{...lines(1)[0], gone: true}]); await r.tick(); assert.deepEqual([r.sent.length, r.queue.running], [0, false]);
});
test('queue: waits for the pushed bag before the next one', async () => {
  const sent = [], controller = {state: 'IDLE', snapshot: {inventoryGeneration: 2}}; let generation = 2;
  const queue = createTradeQueue({controller, rowOf: line => ({...line, inventoryGeneration: generation}), submit: async ([pick]) => { sent.push(pick.row.itemId); }});
  queue.start(lines(2)); await new Promise(setImmediate); controller.state = 'CONFIRMED'; controller.snapshot = {inventoryGeneration: 3}; queue.step(); await new Promise(setImmediate);
  assert.equal(sent.length, 1); generation = 3; queue.step(); await new Promise(setImmediate); assert.equal(sent.length, 2);
});
test('closed, connection lost or switched away: stops at what is sold, and coming back sends nothing', async () => {
  for (const [name, away] of Object.entries({
    close: (r) => r.queue.stop('已停止'),
    'connection lost': (r, page) => { page.lockHidden = false; page.observed(); },
    'switched away': (r, page) => { page.hidden = true; page.listeners.visibilitychange(); },
  })) {
    const page = {hidden: false, lockHidden: true, listeners: {}, observed: null, off: 0};
    globalThis.document = {get hidden() { return page.hidden; }, querySelector: s => (s === '#connectionLock' ? {classList: {contains: () => page.lockHidden}} : null),
      addEventListener: (type, fn) => { page.listeners[type] = fn; }, removeEventListener: () => { page.off++; }};
    globalThis.MutationObserver = class { constructor(fn) { page.observed = fn; } observe() {} disconnect() { page.off++; } };
    const r = rig(), unwatch = stopWhenAway(r.queue); r.queue.start(lines(9)); await r.tick(); await r.settle(); await r.settle(); assert.equal(r.sent.length, 3);
    away(r, page);
    assert.deepEqual([r.queue.running, r.queue.done, r.queue.left], [false, 2, 7], name);
    page.hidden = false; page.lockHidden = true; page.observed(); page.listeners.visibilitychange(); await r.settle(); await r.settle(); // back again, and the late result arrives
    assert.equal(r.sent.length, 3, `${name}: nothing more is sent`); assert.equal(r.queue.running, false); unwatch(); assert.equal(page.off, 2);
  }
});
test('the list keeps nothing in storage, and both keys end at the World Tree services', () => {
  const tidy = readFileSync(new URL(D + 'bag-tidy.mjs', import.meta.url), 'utf8'), queue = readFileSync(new URL(D + 'trade-queue.mjs', import.meta.url), 'utf8');
  const list = readFileSync(new URL(D + 'trade-list.mjs', import.meta.url), 'utf8');
  for (const source of [tidy, queue, list]) assert.doesNotMatch(source, /(local|session)Storage|setInterval|fetch\(/);
  for (const source of [tidy, queue]) assert.doesNotMatch(source, /setTimeout/); // the list's one timer is the long press
  const kafra = readFileSync(new URL(D + 'kafra-surface.mjs', import.meta.url), 'utf8');
  for (const source of [tidy, kafra]) assert.match(source, /leave ?= ?\(\) ?=> ?window\.ServiceEntryContext\?\.close\(\)[^]*done: ?leave/); // the same way out as × of the shared frame
});

test('queue: a server that takes several rows gets them in batches of its size', async () => {
  const r = rig({most: () => 5}); r.queue.start(lines(12)); await r.tick(); assert.equal(r.sent.length, 5); r.queue.step(); await r.tick(); assert.equal(r.sent.length, 5, 'nothing before the result');
  await r.settle('CONFIRMED'); assert.deepEqual([r.sent.length, r.queue.done, r.queue.left], [10, 5, 7]); await r.settle('CONFIRMED'); await r.settle('CONFIRMED');
  assert.deepEqual(r.sent, lines(12).map(l => l.itemId)); assert.deepEqual([r.queue.done, r.queue.left, r.queue.running, r.queue.reason], [12, 0, false, '']);
});
test('queue: a batch that stopped on the way counts what moved and names the row', async () => {
  const r = rig({most: () => 50}), list = lines(6).map(l => ({...l, item: {name: `物${l.itemId}`}})); r.queue.start(list); await r.tick();
  r.controller.stoppedAt = {index: 2, itemId: 3, reason: '倉庫滿了'}; await r.settle('CONFIRMED');
  assert.deepEqual([r.queue.done, r.queue.left, r.queue.running, r.queue.reason, r.queue.doneLines.map(l => l.itemId), r.sent.length], [2, 4, false, '「物3」倉庫滿了', [1, 2], 6]);
});
test('queue: a refused sale of several moved nothing: the row it names is skipped, the rest go again; leaving mid-way says how many are open', async () => {
  const list = lines(4).map(l => ({...l, item: {name: `物${l.itemId}`}})), r = rig({most: () => 50}); r.queue.start(list); await r.tick();
  r.controller.stoppedAt = {inventoryIndex: 3, itemId: 4, reason: 'ITEM_LOCKED'}; await r.settle('REJECTED', 'ITEM_LOCKED'); r.controller.stoppedAt = null;
  assert.deepEqual([r.sent.slice(4), r.queue.left], [[1, 2, 3], 3]); await r.settle('CONFIRMED'); assert.deepEqual([r.queue.done, r.queue.left, r.queue.running, r.queue.reason, r.queue.skipped.map(s => s.line.itemId)], [3, 0, false, '', [4]]);
  const away = rig({most: () => 50}); away.queue.start(list); await away.tick(); away.queue.stop('連線中斷'); assert.match(away.queue.reason, /送出中的那 4 種以背包為準/); await away.settle('CONFIRMED'); assert.equal(away.sent.length, 4);
});
test('queue: an item the server does not take is skipped, the rest go on, each moved once', async () => {
  const list = lines(7).map(l => ({...l, item: {name: `物${l.itemId}`}})), bad = new Set([2, 3, 7]);
  // The storage goes in order: what came before the refused row moved; a refusal of the first row moved nothing and names none.
  const moved = [], r = rig({most: () => 5, inOrder: true}); r.queue.start(list); await r.tick(); let seen = 0;
  for (let n = 0; r.queue.running && n < 20; n++) {
    const batch = r.sent.slice(seen), at = batch.findIndex(id => bad.has(id)); seen = r.sent.length; moved.push(...(at < 0 ? batch : batch.slice(0, at)));
    r.controller.stoppedAt = at > 0 ? {index: batch[at] - 1, itemId: batch[at], reason: 'STORAGE_ITEM_REJECTED'} : null;
    await r.settle(at === 0 ? 'REJECTED' : 'CONFIRMED', at === 0 ? 'STORAGE_ITEM_REJECTED' : null);
  }
  assert.deepEqual([moved, r.queue.done, r.queue.left, r.queue.reason], [[1, 4, 5, 6], 4, 0, '']);
  assert.deepEqual(r.queue.skipped.map(s => [s.line.itemId, s.reason]), [[2, '這個道具不能存取'], [3, '這個道具不能存取'], [7, '這個道具不能存取']]);
});
test('queue: a sale refused without naming the row is halved until the item is alone', async () => {
  const r = rig({most: () => 50}), sold = []; r.queue.start(lines(50)); await r.tick(); let seen = 0, commands = 0;
  while (r.queue.running && commands < 40) {
    const batch = r.sent.slice(seen), bad = batch.includes(37); seen = r.sent.length; commands++; if (!bad) sold.push(...batch);
    await r.settle(bad ? 'REJECTED' : 'CONFIRMED', bad ? 'SELL_RESTRICTED_OR_INVALID' : null);
  }
  assert.deepEqual([sold.length, new Set(sold).size, r.queue.done, r.queue.left, r.queue.skipped.map(s => s.line.itemId)], [49, 49, 49, 0, [37]]); assert.ok(commands <= 14, `${commands} commands`);
});
test('queue: a full place, a stale window or an unknown result still stops the rest', async () => {
  for (const code of ['STORAGE_FULL', 'INVENTORY_CAPACITY_REJECTED', 'SELL_PRICE_OR_ZENY_CAP_REJECTED', 'STALE_STORAGE_GENERATION', 'INVENTORY_IDENTITY_MISMATCH']) {
    const r = rig({most: () => 5, inOrder: true}); r.queue.start(lines(7)); await r.tick(); await r.settle('REJECTED', code); assert.deepEqual([r.queue.running, r.queue.left, r.queue.skipped, r.sent.length], [false, 7, [], 5], code); assert.ok(r.queue.reason);
  }
});
test('the items nobody can store come from the item data: a later file changes only what it names', () => {
  const usable = 'Body:\n  - Id: 601\n    Name: a\n  - Id: 700\n    Trade:\n      NoStorage: true\n  - Id: 701\n    Trade:\n      NoStorage: true\n    Flags:\n      NoConsume: true\n  - Id: 702\n    Trade:\n      Override: 0\n      NoStorage: true\n#  - Id: 703\n#    Trade:\n#      NoStorage: true\n';
  const own = 'Body:\n  - Id: 601\n    Trade:\n      NoSell: true\n      NoStorage: true\n  - Id: 700\n    Trade:\n      NoStorage: false\n  - Id: 701\n    Weight: 0\n';
  assert.deepEqual(noStorageIds([usable, own]), [601, 701]);
  for (const id of [601, 602, 12323]) assert.ok(NO_STORAGE_ITEMS.has(id), `${id}`); for (const id of [501, 909, 1201]) assert.ok(!NO_STORAGE_ITEMS.has(id), `${id}`);
});
test('the first list: snapshot rows have no category, the page\'s own bag gives it; still unknown = asked about', async () => {
  const {withLock} = await import(D + 'item-lock.mjs'), bare = ({category, ...item}) => item;
  const own = [row({fv: 0}), row({inventoryIndex: 8, itemId: 4006, category: 'card', fv: 0}), row({inventoryIndex: 9, itemId: 1201, amount: 1, category: 'equipment', fv: 1})];
  const sell = own.map(item => ({inventoryIndex: item.inventoryIndex, itemId: item.itemId, amount: item.amount, unitPrice: 5, locked: false, plain: true}));
  const seen = bag => Object.fromEntries(sellLines(bag.map(withLock), sell).map(line => [line.itemId, [line.group, line.valuable, line.ticked, line.locked]]));
  globalThis.lastState = {inventory: own};
  try { assert.deepEqual(seen(own.map(bare)), {914: ['雜物', false, true, false], 4006: ['卡片', true, false, false], 1201: ['裝備', true, false, true]}); }
  finally { delete globalThis.lastState; }
  assert.deepEqual(seen([bare(own[1])].map(({fv, ...item}) => item)), {4006: ['其他', true, false, false]}, 'no bag yet: the sale still asks');
});
