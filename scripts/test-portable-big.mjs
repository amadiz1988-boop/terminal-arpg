// G8L-211 the portable storage and shop with as much as a player can have (user, 12/25: 407 slots did not open, 48 kinds did not sell). The real storage of that day, and the
// longest rows a slot can hold (fullRow): every limit on the way is held here, so a field added later that no longer fits turns this red.
// Limits: a content 188,160 bytes (Native svcsnap 32 x 5,880), a request 8,192 (command-gate.mjs, dashboard.mjs requestBody), a pushed result 3,584 / 4,096 (Native
// COMMAND_RECEIPT_MAX_BYTES / COMMAND_LINE_MAX_BYTES).
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import {Readable} from 'node:stream';
import {rig, flush, ids, context} from './lib/portable-service-rig.mjs';
import {portableWorld, received, wireBytes, compactRow, fullRow, richRow, fullRows, real407, CID} from './lib/portable-service-data.mjs';
import {createTradeQueue} from '../ops/ro-stack/dashboard/trade-queue.mjs';
import {say} from '../ops/ro-stack/dashboard/portable-session.mjs';
import {itemRow, expandServiceBody, SVCSNAP_BYTES_MAX} from '../ops/ro-stack/persistent-agent/svcsnap-rows.mjs';
import {portablePayload, portableWindow, PORTABLE_LINES_MAX} from '../ops/ro-stack/persistent-agent/portable-window.mjs';
import {createServiceSnapshots} from '../ops/ro-stack/persistent-agent/service-snapshots.mjs';
import {serviceWindowEvent, attachServiceWindowPush} from '../ops/ro-stack/persistent-agent/service-window-push.mjs';
import {PaNotifyRelay, SVCSNAP_PARTS_MAX} from '../ops/ro-stack/pa-notify-relay.mjs';
import {createCommandGate} from '../ops/ro-stack/command-gate.mjs';
import {merchantBuyPayload, merchantBuyInputs, merchantSellPayload, parseMerchantReceipt} from '../ops/ro-stack/dashboard/merchant-contract.mjs';
import {kafraBatchPayload} from '../ops/ro-stack/dashboard/kafra-contract.mjs';
import {kafraLines, kafraRow} from '../ops/ro-stack/dashboard/kafra-surface.mjs';

globalThis.window ??= {}; // kafra-surface.mjs asks it for the item table
const REQUEST_MAX = 8192, RECEIPT_MAX = 3584, uuid = '00000000-0000-4000-8000-000000000001';
const fullWorld = (o = {}) => portableWorld({paged: true, bag: fullRows(100, 'inventoryIndex'), pages: Object.fromEntries(Array.from({length: 9}, (_, page) => [page, fullRows(600, 'storageIndex')])), ...o});

test('the real storage of 12/25: as the older Native sent it, it does not fit one content; as rows it does, and says the same', () => {
  const before = portableWorld(real407()), after = portableWorld({...real407(), paged: true});
  assert.ok(wireBytes(before.body('KAFRA')) > SVCSNAP_BYTES_MAX, 'this is why the window did not open');
  assert.ok(wireBytes(after.body('KAFRA')) < SVCSNAP_BYTES_MAX / 4, `${wireBytes(after.body('KAFRA'))} bytes`);
  const old = portableWindow(before.body('KAFRA'), ids), now = portableWindow(received(after.body('KAFRA')), ids);
  assert.deepEqual([now.storage.length, now.inventory.length, now.usedSlots, now.capacity], [407, 89, 407, 600]);
  assert.deepEqual(now.storage, old.storage); assert.deepEqual(now.inventory, old.inventory);
  console.log('MEASURE', JSON.stringify({beforeBytes: wireBytes(before.body('KAFRA')), afterBytes: wireBytes(after.body('KAFRA')), pageOnlyBytes: wireBytes(after.body('KAFRA', {page: 1, bag: false}))}));
});

// The longest a slot can be still fits (Native's own count: test-service-window-wire.py P4); with numbers as long as the game's own get there is a quarter to spare, for what is added later.
test('the most a page can be fits: 600 slots and 200 rows of bag, every field at its longest', () => {
  for (const [kind, make, most] of [['KAFRA', fullRow, 1], ['KAFRA', richRow, 0.75], ['MERCHANT', fullRow, 0.75]]) {
    const name = `${kind} ${make.name}`, world = portableWorld({paged: true, bag: fullRows(200, 'inventoryIndex', undefined, make), pages: {0: fullRows(600, 'storageIndex', undefined, make)}});
    const body = world.body(kind);
    if (kind === 'MERCHANT') { // Native's own caps: 512 offers, every slot sellable
      body.shop.shops[0].buy = Array.from({length: 512}, () => ({displayItemId: 4294967295, itemId: 4294967295, maxQuantityPerCommand: 30000, unitPrice: 2147483647}));
      body.shop.shops[0].sell = body.inventory.map((_row, i) => ({amount: 30000, inventoryGeneration: 9007199254740991, inventoryIndex: i, itemId: 4294967295, unitPrice: 2147483647}));
    }
    const bytes = wireBytes(body); console.log('MEASURE', name, bytes); assert.ok(bytes < SVCSNAP_BYTES_MAX * most, `${name}: ${bytes} bytes`);
    if (kind === 'KAFRA') assert.equal(portableWindow(received(body), ids).storage.length, 600);
  }
});

test('a row put back is the slot, field by field, in the order of the keys; one that cannot be read loses the content', () => {
  const full = fullRow(7), back = itemRow(full, 'storageIndex'); assert.deepEqual(compactRow(7, 1, back.itemIdentity), full);
  assert.deepEqual(Object.keys(back.itemIdentity), [...Object.keys(back.itemIdentity)].sort()); assert.deepEqual(Object.keys(back.itemIdentity.options[0]), ['id', 'param', 'value']);
  assert.deepEqual(itemRow([3, 909, 40], 'inventoryIndex'), {amount: 40, cardIds: [0, 0, 0, 0], equipMask: 0, identified: false, inventoryIndex: 3, itemId: 909, refine: 0,
    itemIdentity: {attribute: 0, bound: 0, cards: [0, 0, 0, 0], enchantGrade: 0, equip: 0, equipSwitch: 0, expireTime: 0, favorite: 0, identify: 0, internalId: 0, itemId: 909, options: Array.from({length: 5}, () => ({id: 0, param: 0, value: 0})), refine: 0, uniqueId: '0'}});
  for (const bad of [[1, 2], [...full, 1], [1, 909, -1], [1, 909, 1, 1, '0', 0, 1, 0, 0, 5]]) assert.throws(() => expandServiceBody({inventory: [bad]}), /SVCSNAP_ROW_INVALID/);
});

test('through the relay: the parts of a full page make the window; what does not fit is said at once and written down', () => {
  const events = [], relay = new PaNotifyRelay({transport: {onEvent() {}, onState() {}, subscribe() {}, requestSnapshot() {}, unsubscribe() {}, svc: true}, setTimer: () => 0, clearTimer() {}});
  relay.onEvent(event => events.push(event)); const channel = {cid: CID, epoch: 'e1', awaitingFull: false, gone: false}; relay.channels.set(CID, channel);
  const bytes = Buffer.from(JSON.stringify(fullWorld().body('KAFRA'))), parts = Math.ceil(bytes.length / 5880); assert.ok(parts <= SVCSNAP_PARTS_MAX);
  const head = {v: 1, t: 'svcsnap', cid: CID, epoch: 'e1', serviceKind: 'KAFRA', sid: 4, rev: 1, gen: 1, ts: 1};
  for (let i = 0; i < parts; i++) relay.handle({...head, part: i + 1, parts, d: bytes.subarray(i * 5880, (i + 1) * 5880).toString('base64')});
  assert.equal(portableWindow(events.at(-1).body, ids).storage.at(-1).itemIdentity.uniqueId, '18446744073709551016');
  relay.handle({...head, sid: 5, part: 0, parts: 0, lost: 213886}); const frames = [], lines = []; let push;
  attachServiceWindowPush({relay: {onEvent: fn => { push = fn; }}, broker: {byCharacter: new Map([[CID, new Set([1])]]), publish: frame => frames.push(frame)}, maxAgeMs: 1, log: line => lines.push(line)}); push(events.at(-1));
  assert.deepEqual([frames[0].lost, frames[0].tooLarge], [true, true]); assert.match(lines[0], /SERVICE_SNAPSHOT_LOST cid=9 kind=KAFRA bytes=213886/);
  assert.equal(serviceWindowEvent({...events.at(-1), lost: 9}, 1).tooLarge, undefined);
});

test('one storage at a time: the first comes with the bag, the next one when it is chosen and without it', async () => {
  const pages = {0: real407().storage, 1: [{storageIndex: 0, itemId: 60112, amount: 25}], 2: fullRows(600, 'storageIndex')}, {view, seen} = rig('KAFRA', {world: {paged: true, bag: real407().bag, pages}});
  await view.open(); await flush(); assert.deepEqual([view.state, view.snapshot.storage.length, view.snapshot.extensions, view.snapshot.inventory.length], ['READY', 407, undefined, 89]);
  assert.deepEqual(view.snapshot.pages.map(page => page.usedSlots), [407, 1, 600]);
  assert.equal(await view.selectPage(1), true); assert.deepEqual(seen.posts.at(-1), {serviceKind: 'KAFRA', storId: 1, bag: false});
  assert.deepEqual([view.snapshot.storId, view.snapshot.storage.map(row => [row.itemId, row.amount]), view.snapshot.inventory.length], [1, [[60112, 25]], 89]); assert.ok(seen.bytes.at(-1) < 2000, `${seen.bytes.at(-1)} bytes`);
  const line = kafraLines(view.snapshot, 'WITHDRAW', row => row)[0]; assert.deepEqual([line.storId, line.tag, kafraRow(view.snapshot, line, 'WITHDRAW')], [1, '擴充倉 1', view.snapshot.storage[0]]);
  await view.submit(view.snapshot.storage[0], 'WITHDRAW', 25); await flush(); assert.deepEqual([view.state, seen.posts.at(-1).storId, view.snapshot.storage.length, view.snapshot.storId], ['CONFIRMED', 1, 0, 1]);
  assert.equal(await view.selectPage(2), true); assert.equal(view.snapshot.storage.length, 600);
});

test('the bag changes while the page turns (the hunt goes on): the old bag beside the new page moves nothing wrong, and the page opens again', async () => {
  const {view, seen, w, o, loot} = rig('KAFRA', {world: {paged: true}}); await view.open(); await flush(); const swords = () => [...w.bag, ...w.storage].filter(row => row.itemId === 1201).map(row => row.unique);
  // Slot 4 held sword 71; when the answer to the page comes it holds another sword, 99.
  o.reply = (action, payload) => { if (action === 'portable_open' && payload.bag === false) { w.bag.splice(w.bag.findIndex(row => row.inventoryIndex === 4), 1); loot({inventoryIndex: 4, itemId: 1201, amount: 1, unique: '99'}); } };
  assert.equal(await view.selectPage(1), true); await flush(); const sword = () => view.snapshot.inventory.find(row => row.inventoryIndex === 4);
  assert.deepEqual([view.snapshot.storId, sword().itemIdentity.uniqueId], [1, '71'], 'the page shows the piece it knew');
  await view.submit(sword(), 'DEPOSIT', 1); await flush();
  assert.equal(seen.posts.at(-2).inputs[0].itemIdentity.uniqueId, '71', 'Native is told which piece was meant'); assert.deepEqual([view.state, view.staleSnapshot, swords()], ['REJECTED', null, ['99']], 'refused; the other sword is where it was');
  assert.deepEqual(seen.posts.at(-1), {serviceKind: 'KAFRA', storId: 1}, 'opened again by itself, the bag with it'); assert.deepEqual([view.snapshot.storId, sword().itemIdentity.uniqueId], [1, '99']);
  await view.submit(sword(), 'DEPOSIT', 1); await flush(); assert.deepEqual([view.state, w.storage.at(-1).unique, swords()], ['CONFIRMED', '99', ['99']]);
});

test('a page that Native does not give now: the one on screen stays and can be used', async () => {
  const {view, o} = rig('KAFRA', {world: {paged: true}}); await view.open(); o.open = {status: 'REJECTED', reasonCode: 'PORTABLE_BUSY'};
  assert.equal(await view.selectPage(1), false); assert.deepEqual([view.state, view.detail, view.page, view.staleSnapshot, view.snapshot.storage.length], ['REJECTED', say('PORTABLE_BUSY'), 0, null, 2]);
});

const unworn = rows => { for (const row of rows) row.identity.equipSwitch = 0; return rows; }; // a piece in the switch set is not offered
const hundred = () => ({paged: true, bag: unworn(fullRows(100, 'inventoryIndex', 1201)), pages: {0: fullRows(500, 'storageIndex', 1201)}});
for (const [name, kind, operation] of [['sell', 'MERCHANT', 'SELL'], ['store', 'KAFRA', 'DEPOSIT'], ['take', 'KAFRA', 'WITHDRAW']])
  test(`${name} 100 pieces of equipment, each with everything on it: one request, one answer`, async () => {
    const {view, seen, w} = rig(kind, {world: hundred()}); if (operation === 'WITHDRAW') w.bag.length = 0; await view.open(); await flush();
    const rows = () => (operation === 'SELL' ? view.snapshot.shops[0].sell : operation === 'DEPOSIT' ? view.snapshot.inventory : view.snapshot.storage), slot = operation === 'WITHDRAW' ? 'storageIndex' : 'inventoryIndex';
    let queue; const update = view.update; view.update = (...args) => { update(...args); queue?.step(); };
    queue = createTradeQueue({controller: view, say, inOrder: kind === 'KAFRA', most: () => (kind === 'KAFRA' ? view.snapshot.service.batchMax : view.snapshot.batchMax), rowOf: line => rows().find(row => row[slot] === line[slot]) ?? null,
      submit: picks => (kind === 'KAFRA' ? view.submit(picks, operation) : view.submit(view.snapshot.shops[0], picks, 'SELL'))});
    const at = performance.now(); queue.start(rows().slice(0, 100).map(row => ({[slot]: row[slot], quantity: 1, storId: 0, item: {name: 'x'}}))); while (queue.running) await flush(); const ms = performance.now() - at;
    const trades = seen.posts.filter(post => post.operation); assert.deepEqual([queue.done, queue.reason, trades.length, trades[0]?.inputs.length], [100, '', 1, 100]);
    assert.equal(trades[0].inputs[99].itemIdentity.cards[3], 4294967295, 'the server put the identity in'); assert.ok(!seen.bodies.at(-1).includes('itemIdentity'), 'the page sent none');
    assert.ok(Buffer.byteLength(seen.bodies.at(-1)) < REQUEST_MAX, `${Buffer.byteLength(seen.bodies.at(-1))} bytes`); assert.ok(ms < 2000, `${ms} ms`);
    console.log('MEASURE', name, JSON.stringify({requestBytes: Buffer.byteLength(seen.bodies.at(-1)), oldRequestBytes: Buffer.byteLength(JSON.stringify({...trades[0], action: 'portable_transact', charId: 150075, commandId: uuid})), ms: Math.round(ms)}));
  });

test('buy 100 kinds in one purchase; the older Native is asked for one at a time', async () => {
  const {view, seen, w} = rig('MERCHANT', {world: {paged: true}}); w.zeny = 1e9; await view.open(); await flush(); assert.equal(view.snapshot.buyBatchMax, 100);
  const row = {itemId: 501}; await view.submit(view.snapshot.shops[0], Array.from({length: 100}, (_, i) => ({row: {itemId: i % 2 ? 501 : 1201}, quantity: 1})), 'BUY'); await flush();
  assert.deepEqual([view.state, seen.posts.at(-1).inputs.length, view.detail.lines[0], view.detail.lines.length], ['CONFIRMED', 100, [1201, 1, 50], 100]);
  await view.submit(view.snapshot.shops[0], [{row, quantity: 3}], 'BUY'); await flush(); assert.deepEqual(seen.posts.at(-1), {operation: 'BUY', itemId: 501, quantity: 3});
  const old = rig('MERCHANT'); await old.view.open(); assert.equal(old.view.snapshot.buyBatchMax, undefined);
});

test('the longest request of each trade of 100 rows fits, at the World Tree too', () => {
  const max = {itemId: 4294967295, quantity: 30000}, head = {action: 'portable_transact', commandId: uuid, charId: 4294967295, view: `${'f'.repeat(36)}:9007199254740991`}, list = (slot, own) => Array.from({length: PORTABLE_LINES_MAX}, (_, i) => ({[slot]: 500 + i, ...max, ...(own ? {own: 1} : {})}));
  const shop = {npcName: '#'.repeat(31), targetMap: 'm'.repeat(31), buy: [{itemId: max.itemId, maxQuantityPerCommand: 30000, unitPrice: 1}]}; shop.sell = list('inventoryIndex').map(row => ({...row, amount: 30000, inventoryGeneration: 9007199254740991}));
  const snapshot = {consistent: true, available: true, revision: 9007199254740991, inventoryGeneration: 9007199254740991, batchMax: 100, buyBatchMax: 100, shops: [shop], map: shop.targetMap, inventory: shop.sell, accountId: 4294967295, charId: 4294967295,
    storageGeneration: 9007199254740991, storId: 0, storage: list('storageIndex').map(row => ({...row, amount: 30000, itemIdentity: itemRow(fullRow(1), 'storageIndex').itemIdentity})), service: {npc: 'n'.repeat(64), map: 'm'.repeat(31), storageMenuIndex: 8, batchMax: 100}};
  const picks = rows => rows.map(row => ({row, quantity: 30000})), sizes = {
    portableSell: {...head, operation: 'SELL', inputs: list('inventoryIndex', true)}, portableStore: {...head, operation: 'DEPOSIT', storId: 0, inputs: list('inventoryIndex', true)}, portableTake: {...head, operation: 'WITHDRAW', storId: 8, inputs: list('storageIndex', true)}, portableBuy: {...head, operation: 'BUY', inputs: list('x').map(() => max)},
    sell: merchantSellPayload(snapshot, shop, picks(shop.sell), uuid), buy: merchantBuyPayload(snapshot, shop, picks(Array(100).fill(shop.buy[0])), uuid), take: kafraBatchPayload(snapshot, picks(snapshot.storage), 'WITHDRAW', uuid)};
  for (const [name, body] of Object.entries(sizes)) { sizes[name] = Buffer.byteLength(JSON.stringify(body)); assert.ok(sizes[name] < REQUEST_MAX, `${name}: ${sizes[name]} bytes`); }
  console.log('MEASURE requests', JSON.stringify(sizes));
  const buy = merchantBuyPayload(snapshot, shop, picks(Array(100).fill(shop.buy[0])), uuid); assert.equal(merchantBuyInputs(snapshot, buy, snapshot.revision).inputs.length, 100);
  assert.throws(() => merchantBuyInputs(snapshot, {...buy, inputs: [{itemId: 5, quantity: 1}, max]}, snapshot.revision), /STALE/); assert.throws(() => merchantBuyPayload({...snapshot, buyBatchMax: undefined}, shop, picks([shop.buy[0], shop.buy[0]]), uuid), /INVALID/);
  const receipt = {commandId: uuid, status: 'CONFIRMED', operation: 'BUY', npcName: 'n', targetMap: 'm', lines: Array.from({length: 100}, () => [4294967295, 30000, 7158]) /* all of it is 2,147,483,647 Zeny at most, so a row's amount and price have 9 digits together */, totalAmount: 2147483647, zenyBefore: 2147483647, zenyAfter: 0, inventoryGenerationBefore: 1, inventoryGenerationAfter: 2, resultingRevision: 9007199254740991};
  assert.ok(parseMerchantReceipt(receipt)); assert.equal(parseMerchantReceipt({...receipt, operation: 'SELL'}), null);
  for (const lines of [receipt.lines, receipt.lines.map((line, i) => [500 + i, ...line])]) { const bytes = wireBytes({...receipt, npcName: '#'.repeat(31), targetMap: 'm'.repeat(31), lines}); console.log('MEASURE receipt', bytes); assert.ok(bytes < RECEIPT_MAX, `${bytes} bytes`); }
});

test('a piece is named by what the player saw: another content, another item or none in the slot is not sent', () => {
  const body = received(portableWorld({paged: true}).body('KAFRA', {page: 1})), content = {body, view: 'e1:4'}, ask = (o, line = {}) => portablePayload('portable_transact', {operation: 'DEPOSIT', storId: 0, view: 'e1:4', inputs: [{inventoryIndex: 4, itemId: 1201, quantity: 1, own: 1, ...line}], ...o}, content);
  assert.equal(ask({}).inputs[0].itemIdentity.uniqueId, '71'); assert.equal(ask({}).inputs[0].own, undefined);
  for (const moved of [ask({view: 'e1:3'}), ask({view: undefined}), ask({}, {itemId: 1202}), ask({}, {inventoryIndex: 40}), portablePayload('portable_transact', {operation: 'WITHDRAW', storId: 0, view: 'e1:4', inputs: [{storageIndex: 0, itemId: 938, quantity: 1, own: 1}]}, content)]) assert.deepEqual(moved, {moved: true});
  assert.equal(portablePayload('portable_open', {serviceKind: 'MERCHANT', storId: 1}), null); assert.equal(portablePayload('portable_open', {serviceKind: 'KAFRA', storId: 9}), null);
});

test('a page of the portable storage is no World Tree content; without a bag to go with it, it is nothing', () => {
  const w = portableWorld({paged: true}), relay = {serviceSnapshots: true, onEvent() {}, position: () => ({epoch: 'e1'})}, body = received(w.body('KAFRA')), mirror = {f: {rev: body.revision, zeny: body.status.zeny, map: body.status.map, weight: [body.status.weight, 9], inv: {gen: body.inventoryGeneration}, job: body.character.classId}};
  const snapshots = createServiceSnapshots({relay, live: {mirror: () => mirror}}), send = (b, sid) => snapshots.accept({type: 'svcsnap', cid: CID, epoch: 'e1', serviceKind: 'KAFRA', sid, body: b});
  send(received(w.body('KAFRA', {page: 1, bag: false})), 1); assert.equal(snapshots.latest(CID, 'KAFRA'), null); assert.equal(snapshots.view(CID, 'KAFRA'), null);
  send(body, 2); assert.equal(snapshots.current(CID, 'KAFRA'), null); assert.equal(snapshots.view(CID, 'KAFRA'), 'e1:2');
  const {page: _page, ...hub} = body; send(hub, 3); assert.ok(snapshots.current(CID, 'KAFRA'));
});

test('a request too large is refused at once, with its reason in Chinese', async () => {
  const gate = createCommandGate({mode: 'log'}), request = Object.assign(Readable.from([]), {method: 'POST', url: '/api/ro/agents/9/ownership/commands', headers: {}}), answers = [];
  await gate.request(request, {}, async () => { throw Object.assign(Error('請求內容過大'), {statusCode: 413}); }, (_response, status, body) => answers.push([status, body]), () => assert.fail('not handled'));
  assert.deepEqual(answers, [[413, {error: '請求內容過大', code: 'REQUEST_TOO_LARGE', admission: 'refused'}]]);
  const {view, o} = rig('MERCHANT'); await view.open(); o.reply = () => ({throw: Object.assign(Error('x'), {code: answers[0][1].code, data: answers[0][1]})});
  const at = performance.now(); await view.submit(view.snapshot.shops[0], [{row: view.snapshot.shops[0].sell[0], quantity: 1}], 'SELL'); assert.deepEqual([view.state, view.detail, view.pending], ['REJECTED', say('REQUEST_TOO_LARGE'), null]); assert.ok(performance.now() - at < 1000);
  assert.equal(context.StateDelta.knownReasonText('REQUEST_TOO_LARGE'), say('REQUEST_TOO_LARGE'));
});

test('the server reads no more than the limit, writes down what came, and marks it as not stored', async () => {
  const source = fs.readFileSync(new URL('../ops/ro-stack/dashboard.mjs', import.meta.url), 'utf8').replaceAll('\r\n', '\n'), at = source.indexOf('function requestBody('), lines = [];
  const requestBody = new Function('requestBodyCache', 'HttpError', 'console', 'Buffer', `${source.slice(at, source.indexOf('\n}\n', at) + 2)}; return requestBody;`)(new WeakMap(), class extends Error { constructor(status, message, _retry, publicCode, admission) { super(message); Object.assign(this, {statusCode: status, publicCode, admission}); } }, {warn: line => lines.push(line)}, Buffer);
  const send = (text, declared = true) => requestBody(Object.assign(Readable.from([Buffer.from(text)]), {method: 'POST', url: '/api/ro/agents/9/ownership/commands?x=1', headers: declared ? {'content-length': String(text.length)} : {}}));
  for (const declared of [true, false]) await assert.rejects(send(JSON.stringify({a: 'x'.repeat(20376)}), declared), {statusCode: 413, publicCode: 'REQUEST_TOO_LARGE', admission: 'invalid'});
  assert.deepEqual(lines, Array(2).fill('REQUEST_TOO_LARGE POST /api/ro/agents/9/ownership/commands bytes=20384 max=8192')); assert.deepEqual(await send('{"a":1}'), {a: 1});
});

test('a content too large says so at once', async () => {
  const {view, o, notice} = rig('KAFRA', {lazyNotice: true}); view.flow.noticeMs = 60000; const opening = view.open(); await flush(); notice({lost: true, tooLarge: true}); await opening;
  assert.deepEqual([view.state, view.detail], ['REJECTED', say('SNAPSHOT_TOO_LARGE')]); assert.match(view.detail, /太多/); assert.ok(o);
});
