// G8L-211 the portable storage and shop: Native's strict payloads (CONTRACT.md P1/P2), the window built from the pushed content while the character hunts, the notice instead
// of the content in the page's stream, and the page's controllers (portable-session.mjs) against Native's own answers.
import test from 'node:test';
import {createTradeQueue} from '../ops/ro-stack/dashboard/trade-queue.mjs';
import assert from 'node:assert/strict';
import {loadDashboardCore} from './lib/load-dashboard-core.mjs';
import {portableWorld, CID, AID} from './lib/portable-service-data.mjs';
import {portablePayload, portableWindow} from '../ops/ro-stack/persistent-agent/portable-window.mjs';
import {serviceWindowEvent} from '../ops/ro-stack/persistent-agent/service-window-push.mjs';
import {createServiceSnapshots} from '../ops/ro-stack/persistent-agent/service-snapshots.mjs';
import {projectMerchantCategory} from '../ops/ro-stack/merchant-category-projection.mjs';
import {PortableStorage, PortableShop, liveBag, say} from '../ops/ro-stack/dashboard/portable-session.mjs';
import {ReasonText} from '../ops/ro-stack/dashboard/reason-text.generated.mjs';

const context = {setTimeout, clearTimeout}; context.globalThis = context;
const flush = async () => { for (let n = 0; n < 30; n++) await new Promise(r => setImmediate(r)); };
const ids = {charId: CID, accountId: AID};

test('the payloads are exactly the ones Native takes', () => {
  const w = portableWorld(), own = w.body('KAFRA').inventory[2].itemIdentity;
  assert.deepEqual(portablePayload('portable_open', {serviceKind: 'KAFRA', commandId: 'x', charId: 9}), {serviceKind: 'KAFRA'});
  assert.equal(portablePayload('portable_open', {serviceKind: 'REFINE'}), null);
  const deposit = {operation: 'DEPOSIT', storId: 0, inputs: [{inventoryIndex: 3, itemId: 909, quantity: 5}, {inventoryIndex: 4, itemId: 1201, quantity: 1, itemIdentity: own}]};
  assert.deepEqual(portablePayload('portable_transact', {...deposit, action: 'x', npcName: 'y', inputs: deposit.inputs.map(line => ({...line, extra: 1}))}), deposit);
  assert.deepEqual(portablePayload('portable_transact', {operation: 'SELL', storId: 0, inputs: deposit.inputs}), {operation: 'SELL', inputs: deposit.inputs});
  assert.deepEqual(portablePayload('portable_transact', {operation: 'BUY', itemId: 501, quantity: 9, inputs: []}), {operation: 'BUY', itemId: 501, quantity: 9});
  for (const bad of [{...deposit, storId: 9}, {...deposit, storId: undefined}, {...deposit, inputs: []}, {...deposit, operation: 'WITHDRAW'}, {...deposit, inputs: [deposit.inputs[0], deposit.inputs[0]]}, {...deposit, operation: 'GIVE'},
    {...deposit, inputs: Array.from({length: 51}, (_, i) => ({inventoryIndex: i, itemId: 909, quantity: 1}))}, {...deposit, inputs: [{inventoryIndex: 3, itemId: 909, quantity: 0}]}, {...deposit, inputs: [{inventoryIndex: 4, itemId: 1201, quantity: 1, itemIdentity: {itemId: 1201}}]},
    {operation: 'BUY', itemId: 501, quantity: 30001}, {operation: 'BUY', itemId: 501}]) assert.equal(portablePayload('portable_transact', bad), null, JSON.stringify(bad).slice(0, 90));
});

test('the last content pushed is the window, though the hunting character has moved on; the page only hears that it came', () => {
  const w = portableWorld(); let listener, epoch = 'e1';
  const snapshots = createServiceSnapshots({relay: {onEvent: fn => { listener = fn; }, position: () => ({epoch, rev: 999}), onStatus() {}}, accountOf: () => AID});
  const event = (kind, o = {}) => ({type: 'svcsnap', cid: CID, epoch: 'e1', serviceKind: kind, sid: 1, rev: w.revision, gen: w.generation, ts: 1, body: w.body(kind), ...o});
  listener(event('KAFRA'));
  const storage = portableWindow(snapshots.latest(CID, 'KAFRA'), ids);
  assert.equal(storage.consistent && storage.available, true); assert.equal(storage.service.batchMax, 50);
  assert.deepEqual([storage.storage.length, storage.extensions.length, storage.inventory[2].itemIdentity.uniqueId], [2, 1, '71']);
  assert.equal(portableWindow(snapshots.latest(CID, 'KAFRA'), {charId: CID, accountId: 4}).consistent, false, 'another account gets nothing');
  epoch = 'e2'; assert.equal(snapshots.latest(CID, 'KAFRA'), null, 'nor does a content of an earlier connection');
  const shop = portableWindow(w.body('MERCHANT'), ids); assert.equal(shop.shops[0].sell.length, 4); assert.equal(shop.inventory[2].itemIdentity.uniqueId, '71');
  for (const kind of ['KAFRA', 'MERCHANT']) {
    assert.deepEqual(serviceWindowEvent(event(kind), 15000), {type: 'service', cid: CID, epoch: 'e1', serviceKind: kind, sid: 1});
    assert.deepEqual(serviceWindowEvent(event(kind, {body: undefined, lost: 9}), 15000), {type: 'service', cid: CID, epoch: 'e1', serviceKind: kind, sid: 1, lost: true});
  }
  assert.equal(serviceWindowEvent(event('AUCTION'), 15000), null);
});

test('every code Native can answer has its sentence, without a word about weight', () => {
  for (const [code, text] of Object.entries(ReasonText.scope('portable'))) { assert.match(text, /[一-鿿]/); assert.doesNotMatch(text, /負重|[A-Z]{3,}/, code); }
  for (const code of ['PORTABLE_SERVICE_OFF', 'PORTABLE_BUSY', 'STORAGE_NOT_READY', 'INVENTORY_CAPACITY_REJECTED', 'BUY_ITEM_OR_CAPACITY_REJECTED', 'ITEM_LOCKED', 'STORAGE_RESULT_UNKNOWN', 'STORAGE_LOADING']) assert.match(ReasonText.known(code, 'portable') ?? '', /[一-鿿]/, code);
});

// The page: what it sends goes through the server's own check, the answer comes as a pushed row, the content as a notice and one read.
function rig(kind, {lazyNotice = false} = {}) {
  loadDashboardCore({files: ['state-delta'], autoRequires: false, context});
  const w = portableWorld(), results = context.StateDelta.createCommandBus?.() ?? context.StateDelta.commands, seen = {posts: [], reads: [], states: []}; let next = 0, bag = w.state(), pushed = w.body(kind);
  const answer = (id, action, extra) => results.deliver({command: {commandId: id, charId: CID, action, reasonCode: null, ...extra}});
  const notice = (o = {}) => { pushed = w.body(kind); view.flow.notice({cid: CID, serviceKind: kind, sid: 1, ...o}); };
  const request = async (path, {body} = {}) => {
    if (!body) { seen.reads.push(path); const params = new URL(path, 'http://x').searchParams, window = portableWindow(pushed, ids); return kind === 'KAFRA' ? window : projectMerchantCategory(window, {accountId: AID, sessionScope: 's', params}); }
    const {action, commandId, ...rest} = JSON.parse(body), payload = portablePayload(action, rest); assert.ok(payload, body); seen.posts.push(payload);
    const extra = o.reply?.(action, payload); if (extra?.throw) throw extra.throw;
    const done = action === 'portable_open' ? o.open ?? {} : extra ?? w.transact(payload);
    setImmediate(() => {
      answer(commandId, action, done.status ? done : done.reason ? {status: 'REJECTED', reasonCode: done.reason} : {status: 'CONFIRMED', receipt: done.receipt ?? null, resultingRevision: w.revision});
      if (action === 'portable_transact') bag = w.state();
      if (!done.reason && !done.status && !o.quiet) (lazyNotice ? o.later = () => notice() : notice());
    });
    return {command: {commandId, charId: CID, action, status: 'QUEUED', reasonCode: null}};
  };
  const o = {}, view = new (kind === 'KAFRA' ? PortableStorage : PortableShop)({charId: CID, live: () => bag, request, results, noticeMs: 60, newId: () => `00000000-0000-4000-8000-${String(++next).padStart(12, '0')}`, update: state => seen.states.push(state)});
  return {w, view, seen, o, notice, answer, loot: row => { w.loot(row); bag = w.state(); view.applyInventory(); }};
}
const last = seen => seen.posts.at(-1);

test('opening reads the window once; a stack picked up while it is open can be stored at once, a new piece of equipment waits for 更新', async () => {
  const {view, seen, loot} = rig('KAFRA'); await view.open(); await flush();
  assert.deepEqual([view.state, view.busy, seen.reads.length, seen.posts], ['READY', false, 1, [{serviceKind: 'KAFRA'}]]);
  loot({inventoryIndex: 9, itemId: 938, amount: 3}); loot({inventoryIndex: 10, itemId: 1201, amount: 1, unique: '99'});
  assert.deepEqual([view.missing, view.snapshot.inventory.length], [1, 6]); assert.equal(seen.reads.length, 1, 'a kill reads nothing');
  await view.submit(view.snapshot.inventory.find(row => row.itemId === 938), 'DEPOSIT', 3); await flush();
  assert.deepEqual(last(seen), {operation: 'DEPOSIT', storId: 0, inputs: [{inventoryIndex: 9, itemId: 938, quantity: 3}]});
  assert.deepEqual([view.state, view.missing, view.snapshot.usedSlots], ['CONFIRMED', 0, 3], 'the content after the save has the new piece too');
  await view.submit(view.snapshot.inventory.find(row => row.inventoryIndex === 10), 'DEPOSIT', 1); await flush();
  assert.equal(last(seen).inputs[0].itemIdentity.uniqueId, '99'); assert.equal(view.state, 'CONFIRMED');
});

test('taking out names the storage of the row; nothing more is sent until the storage is saved and its content came', async () => {
  const {view, seen, o} = rig('KAFRA', {lazyNotice: true}); const opening = view.open(); await flush(); o.later(); await opening;
  view.flow.noticeMs = 5000;
  const done = view.submit(view.snapshot.extensions[0].storage[0], 'WITHDRAW', 2); await flush();
  assert.deepEqual([last(seen).storId, last(seen).inputs[0].storageIndex, view.busy], [1, 0, true]);
  assert.equal(await view.submit(view.snapshot.storage[0], 'WITHDRAW', 1), false); assert.equal(seen.posts.length, 2);
  o.later(); await done; assert.deepEqual([view.state, view.busy, view.snapshot.extensions[0].storage[0].amount], ['CONFIRMED', false, 5]);
});

test('no content after a trade: it says so, sends nothing on old rows, and 更新 brings it back', async () => {
  const {view, seen, o} = rig('KAFRA'); await view.open(); o.quiet = true;
  await view.submit(view.snapshot.inventory[0], 'DEPOSIT', 1); await flush();
  assert.equal(view.state, 'CONFIRMED'); assert.match(view.staleSnapshot.reason, /讀取失敗/); assert.equal(await view.submit(view.snapshot.inventory[0], 'DEPOSIT', 1), false);
  o.quiet = false; await view.open(); assert.equal(view.staleSnapshot, null); assert.equal(seen.posts.length, 3);
});

test('a slot that changed: refused, opened once more, never sent again', async () => {
  const {view, seen, w} = rig('KAFRA'); await view.open(); const row = view.snapshot.inventory.find(r => r.itemId === 1201); w.bag.find(r => r.inventoryIndex === 4).unique = '500';
  await view.submit(row, 'DEPOSIT', 1); await flush();
  assert.equal(view.state, 'REJECTED'); assert.equal(view.detail, '道具已經變動，請重新選擇'); assert.deepEqual(seen.posts.map(p => p.operation ?? 'open'), ['open', 'DEPOSIT', 'open']);
  assert.equal(view.snapshot.inventory.find(r => r.itemId === 1201).itemIdentity.uniqueId, '500');
});

test('refusals before the queue, 倉庫開啟中, a late answer and a closed one', async () => {
  const {view, seen, o, answer, notice, w} = rig('KAFRA'); await view.open();
  o.reply = () => ({throw: Object.assign(Error('x'), {code: 'PORTABLE_BUSY', data: {admission: 'refused'}})});
  await view.submit(view.snapshot.inventory[0], 'DEPOSIT', 1); assert.deepEqual([view.state, view.detail, view.pending], ['REJECTED', '角色正在補給或使用其他服務，請稍後再試', null]);
  o.reply = () => ({status: 'ACCEPTED', reasonCode: 'STORAGE_LOADING'});
  const line = view.snapshot.inventory[0], waiting = view.submit(line, 'DEPOSIT', 1); await flush();
  assert.deepEqual([view.state, view.detail, view.busy], ['WAITING_CONFIRMATION', '倉庫開啟中…', true]);
  const id = view.flow.commandId; w.transact(last(seen)); answer(id, 'portable_transact', {status: 'CONFIRMED', receipt: {stoppedAt: null}}); notice(); await waiting; assert.equal(view.state, 'CONFIRMED');
  o.reply = () => ({status: 'CANCELLED', reasonCode: 'STORAGE_RESULT_UNKNOWN'}); await view.submit(view.snapshot.inventory[0], 'DEPOSIT', 1); await flush();
  assert.equal(view.state, 'CLOSED'); assert.match(view.detail, /請看目前的背包和倉庫/); assert.equal(view.pending, null);
  const count = seen.states.length; o.reply = null; void view.submit(view.snapshot.inventory[0], 'DEPOSIT', 1); view.close(); const at = seen.states.length; await flush(); await new Promise(r => setTimeout(r, 90)); assert.equal(seen.states.length, at, 'a closed window hears nothing'); assert.ok(at >= count);
});

test('the content may come before the result; a refusal and an unknown result wait for none', async () => {
  const {view, seen, o, answer, notice, w} = rig('KAFRA'); await view.open(); view.flow.noticeMs = 60000; // a wait would time the test out
  o.reply = () => ({status: 'ACCEPTED', reasonCode: null}); const waiting = view.submit(view.snapshot.inventory[0], 'DEPOSIT', 30); await flush();
  w.transact(last(seen)); notice(); await flush(); assert.equal(view.busy, true, 'the content alone is no result');
  answer(view.flow.commandId, 'portable_transact', {status: 'CONFIRMED', receipt: {stoppedAt: null}}); await waiting; assert.deepEqual([view.state, view.busy, view.staleSnapshot], ['CONFIRMED', false, null]);
  for (const reasonCode of ['INVENTORY_CAPACITY_REJECTED', 'STORAGE_NOT_READY']) { o.reply = () => ({status: 'REJECTED', reasonCode}); await view.submit(view.snapshot.storage[0], 'WITHDRAW', 1); assert.deepEqual([view.state, view.busy, view.staleSnapshot], ['REJECTED', false, null], reasonCode); }
  o.open = {status: 'REJECTED', reasonCode: 'PORTABLE_BUSY'}; o.reply = () => ({status: 'CANCELLED', reasonCode: 'RUNTIME_RESTARTED_RESULT_UNKNOWN'}); await view.submit(view.snapshot.storage[0], 'WITHDRAW', 1);
  assert.deepEqual([view.state, view.busy, Boolean(view.staleSnapshot)], ['CLOSED', false, true]); assert.match(view.detail, /結果無法確認/);
});

test('a batch over the real window: a kind the server does not take is skipped, each other one moves once', async () => {
  const run = async (view, lines, options) => { let queue; const step = () => queue?.step(); const update = view.update; view.update = (...args) => { update(...args); step(); };
    queue = createTradeQueue({controller: view, say, most: () => 50, ...options}); queue.start(lines); for (let i = 0; i < 400 && queue.running; i++) await flush(); assert.equal(queue.running, false); return queue; };
  for (const at of [0, 2]) { // refused as the first of the command, and on the way
    const {view, seen, w} = rig('KAFRA'); await view.open(); const rows = view.snapshot.inventory.filter(row => !row.itemIdentity.equip), bad = rows[at]; w.bag.find(row => row.inventoryIndex === bad.inventoryIndex).full = true; const before = w.bag.length;
    const lines = rows.map(row => ({row, quantity: row.amount, storId: 0, item: {name: `物${row.itemId}`}}));
    const queue = await run(view, lines, {inOrder: true, rowOf: line => view.snapshot.inventory.find(row => row.inventoryIndex === line.row.inventoryIndex) ?? null, submit: picks => view.submit(picks, 'DEPOSIT')});
    assert.deepEqual([queue.done, queue.left, queue.reason, queue.skipped.map(s => [s.line.row.itemId, s.reason])], [rows.length - 1, 0, '', [[bad.itemId, '這種道具在倉庫已經疊到上限']]]);
    assert.deepEqual([w.bag.length, seen.posts.filter(p => p.operation).length], [before - rows.length + 1, 2]);
  }
  const {view, seen, w} = rig('MERCHANT'); await view.open(); const sell = () => view.snapshot.shops[0].sell, bad = sell()[1].inventoryIndex; w.bag.find(row => row.inventoryIndex === bad).unsellable = true; const count = sell().filter(row => !row.locked).length;
  const queue = await run(view, sell().filter(row => !row.locked).map(row => ({inventoryIndex: row.inventoryIndex, quantity: row.amount, item: {name: 'x'}})), {rowOf: line => sell().find(row => row.inventoryIndex === line.inventoryIndex) ?? null, submit: picks => view.submit(view.snapshot.shops[0], picks, 'SELL')});
  assert.deepEqual([queue.done, queue.left, queue.reason, queue.skipped.map(s => s.line.inventoryIndex)], [count - 1, 0, '', [bad]]); assert.ok(w.bag.some(row => row.inventoryIndex === bad)); assert.ok(seen.posts.length <= 6);
});
test('a refused open says why and shows no rows', async () => {
  const {view} = rig('KAFRA'); const post = view.flow.request; view.flow.request = async (path, init) => { if (init?.body) throw Object.assign(Error('x'), {code: 'PORTABLE_SERVICE_OFF', data: {admission: 'refused'}}); return post(path, init); };
  await view.open(); assert.deepEqual([view.state, view.detail, view.snapshot], ['REJECTED', '隨身倉庫和商店目前沒有開放', null]);
});

test('the shop: a list in one sale with the identities, a price for what came since, a locked item never', async () => {
  const {view, seen, loot} = rig('MERCHANT'); await view.open(); await flush();
  assert.deepEqual([view.state, view.categoryError, view.snapshot.shops[0].sell.length], ['READY', null, 4]);
  loot({inventoryIndex: 11, itemId: 914, amount: 5}); loot({inventoryIndex: 12, itemId: 914, amount: 6, fv: 1}); loot({inventoryIndex: 13, itemId: 7000, amount: 2});
  const sell = view.snapshot.shops[0].sell, row = index => sell.find(r => r.inventoryIndex === index);
  assert.deepEqual([row(11).unitPrice, row(11).locked, row(12).locked, row(13), view.missing], [2, false, true, undefined, 1]);
  await view.submit(view.snapshot.shops[0], [{row: row(4), quantity: 1}, {row: row(11), quantity: 5}], 'SELL'); await flush();
  assert.deepEqual([last(seen).operation, last(seen).inputs.map(line => [line.inventoryIndex, line.quantity, line.itemIdentity?.uniqueId])], ['SELL', [[4, 1, '71'], [11, 5, undefined]]]);
  assert.deepEqual([view.state, view.snapshot.zeny], ['CONFIRMED', 1060]);
  await view.submit(view.snapshot.shops[0], {itemId: 501}, 'BUY', 2); await flush(); assert.deepEqual(last(seen), {operation: 'BUY', itemId: 501, quantity: 2}); assert.equal(view.snapshot.zeny, 960);
  await view.submit(view.snapshot.shops[0], {itemId: 501}, 'BUY', 200); assert.deepEqual([view.state, view.detail], ['REJECTED', 'Zeny 不夠']);
  assert.ok(seen.reads.every(path => path.startsWith('/api/portable?kind=MERCHANT&')));
});

test('the bag of now counts only when it is not older than the window', () => {
  const w = portableWorld(), old = w.state(); w.loot({inventoryIndex: 9, itemId: 938, amount: 3}); const window = portableWindow(w.body('KAFRA'), ids);
  assert.equal(liveBag(window, old).inventory.length, 6); assert.equal(liveBag(window, {...w.state(), character: {charId: 1}}).inventoryGeneration, w.generation);
});
