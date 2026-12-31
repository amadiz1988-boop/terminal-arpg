// G8L-289 P0: the quick exchange. Real client functions, real adapter, real dialogs on a small fake DOM. No server, no DB.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import cardPools from '../ops/ro-stack/dashboard/card-synthesis-pools.json' with { type: 'json' };
import { kafraSnapshot } from '../ops/ro-stack/dashboard/kafra-contract.mjs';
import { GACHA_BATCH, GACHA_POLICY, confirmPreciousRedeem, createGachaClient, gachaBatchPayload, gachaBatchPlan, gachaBatchRows, gachaRedeemChoices, gachaRedeemPayload, gachaRowsReached, openRedeemQuick,
  runGachaBatch, validGachaBatchReceipt } from '../ops/ro-stack/dashboard/poc/gacha-v1/gacha-client.mjs';
import { admitGachaIntent, normalizeGachaIntent, parseGachaReceipt } from '../ops/ro-stack/gacha-transaction.mjs';

const app = fs.readFileSync(new URL('../ops/ro-stack/dashboard/poc/gacha-v1/app.js', import.meta.url), 'utf8');
const identity = (itemId, extra = {}) => ({ internalId: itemId, itemId, equip: 0, identify: 1, refine: 0, attribute: 0, expireTime: 0, favorite: 0, bound: 0,
  equipSwitch: 0, enchantGrade: 0, uniqueId: '0', cards: [0, 0, 0, 0], options: Array.from({ length: 5 }, () => ({ id: 0, value: 0, param: 0 })), ...extra });
const bag = (itemId, amount, inventoryIndex, extra) => ({ itemId, amount, inventoryIndex, name: 'i' + itemId, itemIdentity: identity(itemId, extra) });
const box = (itemId, amount, storageIndex, extra) => ({ itemId, amount, storageIndex, name: 'i' + itemId, itemIdentity: identity(itemId, extra) });
const snap = (inventory, storage = []) => ({ consistent: true, inventoryGeneration: 9, storageGeneration: 5, inventory, storage });
const N = i => 100000 + i, B = 200000, M = 300000, D = 400000, E = 400001;
// The real catalog's shape (709 cards) with synthetic ids: gachaCardTiers refuses a wrong count.
const cards = (from, n) => Array.from({ length: n }, (_, i) => from + i);
const counts = GACHA_POLICY.confirmedCounts;
const catalog = { schema: 'ghost-island-card-synthesis-pools/2', pools: { NORMAL: { cards: cards(N(0), counts.NORMAL) }, BOSS: { cards: cards(B, counts.BOSS) }, MVP: { cards: cards(M, counts.MVP) } } };
const pools = { machines: { head_top_a: { A: [{ id: 400009 }], D: [{ id: D }], E: [{ id: E }] } } };
const rowsOf = s => gachaBatchRows(s, catalog, pools);
const all = new Set(['NORMAL', 'BOSS', 'MVP', 'COSTUME']);

test('only what Native accepts is offered', () => {
  const rows = rowsOf(snap([bag(N(0), 5, 1), bag(N(1), 5, 2, { favorite: 1 }), bag(N(2), 5, 3, { bound: 1 }), bag(N(3), 5, 4, { expireTime: 9 }), bag(D, 1, 5),
    bag(D, 1, 6, { equip: 1024 }), bag(D, 1, 7, { refine: 1 }), bag(D, 1, 8, { enchantGrade: 1 }), bag(D, 1, 9, { cards: [0, 0, 0, 4001] }),
    bag(D, 1, 10, { options: [{ id: 3, value: 1, param: 0 }, ...identity(1).options.slice(1)] }), bag(E, 1, 11, { equipSwitch: 1 }), bag(400009, 1, 12), bag(501, 9, 13), bag(B, 2, 14), bag(M, 2, 15)], [box(B, 2, 0), box(E, 1, 1), box(N(5), 7, 2), box(M, 2, 3)]));
  assert.deepEqual(rows.map(r => [r.source, r.index, r.tier, r.rate]), [[0, 1, 'NORMAL', 1], [0, 5, 'COSTUME', 3], [1, 1, 'COSTUME', 1], [1, 2, 'NORMAL', 1]]); // 倉庫一般卡進快速兌換；BOSS/MVP 不論背包倉庫都不進
  assert.deepEqual(gachaBatchRows({ ...snap([bag(N(0), 5, 1)]), consistent: false }, catalog, pools), []);
  assert.deepEqual(gachaBatchRows(snap([bag(N(0), 5, 1)]), null, pools), []);
});

test('keep counts the bag and the storage together; a costume always leaves one', () => {
  const rows = rowsOf(snap([bag(N(0), 3, 1), bag(N(1), 1, 2), bag(D, 1, 3), bag(D, 1, 4), bag(E, 1, 5)], [box(N(0), 4, 0)]));
  assert.deepEqual(gachaBatchPlan(rows, all, 1), { cards: 7, coins: 9, picks: [
    { itemId: N(0), name: 'i' + N(0), tier: 'NORMAL', rate: 1, amount: 6, keep: 1 }, { itemId: D, name: 'i' + D, tier: 'COSTUME', rate: 3, amount: 1, keep: 1 }] });
  assert.equal(gachaBatchPlan(rows, all, 0).picks.find(p => p.itemId === D).amount, 1);
  assert.equal(gachaBatchPlan(rows, new Set(['NORMAL']), 0).cards, 8);
  assert.equal(gachaBatchPlan(rows, all, 99).cards, 0);
});

test('quick exchange: storage normal cards count, BOSS/MVP never do, locks and keep still hold', () => {
  const rows = rowsOf(snap([bag(B, 5, 1), bag(M, 5, 2), bag(N(1), 3, 3), bag(N(2), 5, 4, { favorite: 1 })],
    [box(N(0), 7, 0), box(B, 5, 1), box(M, 5, 2)]));
  assert.deepEqual(gachaBatchPlan(rows, all, 1), { cards: 8, coins: 8, picks: [
    { itemId: N(1), name: 'i' + N(1), tier: 'NORMAL', rate: 1, amount: 2, keep: 1 },
    { itemId: N(0), name: 'i' + N(0), tier: 'NORMAL', rate: 1, amount: 6, keep: 1 }] });
  assert.equal(gachaBatchPlan(rows, new Set(['BOSS', 'MVP']), 0).cards, 0);
});

test('1,000 cards of 300 kinds take 3 commands and keep one of each', async () => {
  const amount = i => i < 100 ? 4 : 3; // 1,000 cards
  const world = snap(Array.from({ length: 300 }, (_, i) => bag(N(i), amount(i), i + 1)));
  const { picks, cards: total } = gachaBatchPlan(rowsOf(world), new Set(['NORMAL']), 1), sent = [], before = [];
  assert.equal(total, 700);
  const out = await runGachaBatch({ picks, slots: 100, readRows: async () => ({ snapshot: world, rows: rowsOf(world) }), transact: async (p, so) => {
    before.push(so.cards); assert.equal(p.inventoryGeneration, world.inventoryGeneration); assert.ok(JSON.stringify(p).length < 8192);
    for (const [, index, itemId, n] of p.items) { const row = world.inventory.find(r => r.inventoryIndex === index); assert.equal(row.itemId, itemId); row.amount -= n; }
    world.inventoryGeneration++; sent.push(p); return { ok: true, delta: p.expectedCurrency };
  } });
  assert.deepEqual(sent.map(p => p.items.length), [100, 100, 100]);
  assert.deepEqual(before, [0, 300, 500]); // the page shows these while each command runs
  assert.deepEqual(out, { done: 3, cards: 700, coins: 700, stopped: '', expired: false });
  assert.ok(world.inventory.every(r => r.amount === 1));
});

test('a list older than the bag never costs the copy that was to stay', async () => {
  const old = snap([bag(M, 2, 1), bag(N(0), 5, 2)]), now = snap([bag(M, 1, 1), bag(N(0), 3, 2)]), picks = gachaBatchPlan(rowsOf(old), all, 1).picks, sent = [];
  const out = await runGachaBatch({ picks, slots: 100, readRows: async () => ({ snapshot: now, rows: rowsOf(now) }), transact: async p => {
    sent.push(p.items); now.inventory[1].amount -= p.items[0][3]; return { ok: true, delta: p.expectedCurrency }; } });
  assert.deepEqual(sent, [[[0, 2, N(0), 2]]]);
  assert.deepEqual(out, { done: 1, cards: 2, coins: 2, stopped: '卡片數量已變動', expired: false });
});

test('a refusal, a failed read and moved rows each stop the rest and report what was done', async () => {
  const s = snap([bag(N(0), 2, 1), bag(N(1), 2, 2)]), picks = gachaBatchPlan(rowsOf(s), all, 0).picks, read = async () => ({ snapshot: s, rows: rowsOf(s) });
  let calls = 0;
  assert.deepEqual(await runGachaBatch({ picks, slots: 1, readRows: read, transact: async p => ++calls === 1 ? { ok: true, delta: p.expectedCurrency } : { ok: false, reason: 'NO' } }),
    { done: 1, cards: 2, coins: 2, stopped: 'NO', expired: false });
  assert.equal(calls, 2);
  assert.match((await runGachaBatch({ picks, slots: 1, readRows: async () => { throw Error('x'); }, transact: () => assert.fail() })).stopped, /讀取卡片失敗/);
  assert.match((await runGachaBatch({ picks, slots: 1, readRows: async () => ({ snapshot: s, rows: [] }), transact: () => assert.fail() })).stopped, /已變動/);
  assert.equal((await runGachaBatch({ picks, slots: 1, readRows: async () => null, transact: () => assert.fail() })).done, 0);
});

test('one command stays under the coin limit and names the storage only when it is used', () => {
  const s = snap([bag(N(0), 20000, 1)], [box(N(0), 20000, 0)]), rows = rowsOf(s);
  const first = gachaBatchPayload(s, rows, new Map([[N(0), 40000]]));
  assert.deepEqual(first.payload, { inventoryGeneration: 9, expectedCurrency: 30000, items: [[0, 1, N(0), 20000], [1, 0, N(0), 10000]], storageGeneration: 5 });
  assert.equal('storageGeneration' in gachaBatchPayload(s, rows, new Map([[N(0), 5]])).payload, false);
  assert.equal(gachaBatchPayload(s, rows, new Map([[M, 5]])), null);
});

const id = '12345678-1234-4234-8234-123456789abc', ACCOUNT = 2000001, CHAR = 150001;
const body = { inventoryGeneration: 9, expectedCurrency: 7, items: [[0, 1, N(0), 6], [1, 4, N(1), 1]], storageGeneration: 5 };
const receipt = (request = body, extra = {}) => { const amount = request.items.reduce((n, i) => n + i[3], 0), storage = 'storageGeneration' in request;
  return { schema: 'g8l125-gacha-receipt/1', commandId: id, requestId: id, operation: 'GACHA_REDEEM', accountId: ACCOUNT, charId: CHAR, resultingRevision: 7,
    status: 'CONFIRMED', outcome: 'CONFIRMED', reason: 'OK', mutated: true, currencyItemId: 60000, currencySpent: 0, currencyDelta: request.expectedCurrency, currencyBefore: 100,
    currencyAfter: 100 + request.expectedCurrency, inventoryGenerationBefore: 9, inventoryGenerationAfter: 10, weekStartUtc: null, weeklyCountBefore: null, weeklyCountAfter: null, prices: [], rewards: [],
    request, redeem: { source: 'batch', slots: request.items.length, amount, inventoryGenerationBefore: 9, storageGenerationBefore: storage ? 5 : null, sourceAmountBefore: 20,
      sourceAmountAfter: 20 - amount, storageGenerationAfter: storage ? 6 : null },
    picklog: [{ slots: request.items.length, amount: -amount, type: 'N' }, { itemId: 60000, amount: request.expectedCurrency, type: 'N' }], ...extra }; };

test('a batch receipt is checked against its own request', () => {
  assert.equal(validGachaBatchReceipt(receipt()), true);
  for (const [name, patch] of [['coins', r => { r.currencyDelta++; r.currencyAfter++; r.picklog[1].amount++; }], ['balance', r => { r.currencyAfter++; }], ['slots', r => { r.redeem.slots++; }], ['amount', r => { r.redeem.amount++; }],
    ['source', r => { r.redeem.sourceAmountAfter++; }], ['generation', r => { r.inventoryGenerationAfter = 9; }], ['storage', r => { r.redeem.storageGenerationAfter = 5; }],
    ['picklog', r => { r.picklog[0].amount++; }], ['outcome', r => { r.outcome = 'UNCERTAIN'; }]]) {
    const r = structuredClone(receipt()); patch(r); assert.equal(validGachaBatchReceipt(r), false, name);
  }
});

test('the client settles a confirmed batch, frees the next one, and does not take a wrong receipt', async () => {
  const store = new Map(), storage = { getItem: k => store.get(k) ?? null, setItem: (k, v) => store.set(k, v), removeItem: k => store.delete(k) };
  const entry = { available: true, accountId: ACCOUNT, charId: CHAR, native: { revision: 7, admission: { service_gacha_redeem: true } } };
  const c = createGachaClient({ storage, uuid: () => id, request: async () => { throw Error('timeout'); } });
  await assert.rejects(c.submit('redeem', entry, body)); assert.ok(c.pending);
  const command = r => ({ commandId: c.pending.body.commandId, charId: CHAR, action: 'service_gacha_redeem', expectedRevision: c.pending.body.expectedRevision, resultingRevision: 7,
    status: 'CONFIRMED', reasonCode: null, confirmedAt: 'x', receipt: { ...r, commandId: c.pending.body.commandId, requestId: c.pending.body.commandId } });
  assert.equal(c.settle(command(receipt(body, { currencyAfter: 1 })), ACCOUNT, null, { terminalOnly: true }), false);
  assert.equal(gachaRowsReached({ consistent: true, inventoryGeneration: 10, storageGeneration: 5 }, { receipt: receipt() }), false);
  assert.equal(gachaRowsReached({ consistent: true, inventoryGeneration: 10, storageGeneration: 6 }, { receipt: receipt() }), true);
  assert.equal(c.settle(command(receipt()), ACCOUNT, null, { terminalOnly: true }), true); assert.equal(c.pending, null);
});

const postRedeem = payload => normalizeGachaIntent('service_gacha_redeem', { commandId: id, expectedRevision: 7, ...payload });

test('22 main storage card kinds survive Kafra projection, keep two across sources and skip protected slots', () => {
  const ids = cardPools.pools.NORMAL.cards.slice(0, 22);
  const entries = ids.map((itemId, i) => box(itemId, 3, i, { internalId: 800 + i }));
  entries.push(box(ids[0], 9, 22, { favorite: 1 }), box(ids[1], 9, 23, { equipSwitch: 1024 }),
    box(D, 1, 24), box(D, 1, 25, { equip: 1024 }), box(D, 1, 26, { enchantGrade: 1 }),
    box(D, 1, 27, { cards: [0, 0, 0, 4001] }), box(D, 1, 28, { options: [{ id: 3, value: -1, param: 0 }, ...identity(D).options.slice(1)] }));
  const inventory = [bag(ids[0], 2, 1), bag(D, 1, 2)].map(row => ({ ...row, inventoryGeneration: 9 }));
  const owner = { accountId: ACCOUNT, charId: CHAR, revision: 7 };
  const snapshot = kafraSnapshot({ ...owner, now: 1000, live: { ...owner, fresh: true },
    state: { ...owner, agentEnabled: true, controlOwner: 'SERVER_AGENT', ownershipState: 'SERVER_AGENT' },
    model: { character: { revision: 7, inventoryGeneration: 9 }, inventory },
    storageRow: { revision: 7, generation: 5, updatedAt: 1000,
      snapshot: { schemaVersion: 1, accountId: ACCOUNT, storId: 0, capacity: 600, usedSlots: entries.length, entries } } });
  assert.equal(snapshot.consistent, true);
  const rows = gachaBatchRows(snapshot, cardPools, pools);
  assert.deepEqual(rows.filter(r => r.source === 1).map(r => r.index), [...ids.keys(), 24]);
  const plan = gachaBatchPlan(rows, all, 2);
  assert.deepEqual(plan.picks.map(p => [p.itemId, p.amount]), ids.map((itemId, i) => [itemId, i ? 1 : 3]));
  const { payload } = gachaBatchPayload(snapshot, rows, new Map(plan.picks.map(p => [p.itemId, p.amount])));
  assert.deepEqual(payload.items, [[0, 1, ids[0], 2], ...ids.map((itemId, i) => [1, i, itemId, 1])]);
  assert.deepEqual(postRedeem(payload).payload, payload);
  const duplicate = gachaBatchPlan(rows, new Set(['COSTUME']), 0);
  assert.deepEqual([duplicate.cards, duplicate.coins], [1, 3]);
});

test('reject mixed precious cards from either source at both reported and actual rates', () => {
  const { NORMAL, BOSS, MVP } = cardPools.pools;
  for (const [pool, rate] of [[BOSS, 10], [MVP, 50]]) {
    for (const itemId of pool.cards) for (const source of [0, 1]) {
      const items = [[1 - source, 0, NORMAL.cards[0], 25], [source, 1, itemId, 1]];
      // Even the correct total fits under 3 coins per item.
      for (const expectedCurrency of [26, 25 + rate]) {
        assert.throws(() => postRedeem({ ...body, items, expectedCurrency }),
          { message: 'GACHA_PAYLOAD_INVALID', status: 422, admission: 'refused' });
      }
    }
  }
  const mixed = { ...body, items: [[0, 1, NORMAL.cards[0], 4], [1, 0, D, 1]] };
  assert.deepEqual(postRedeem(mixed).payload, mixed);
});

test('manual precious cards still reach the warning and single-slot adapter', () => {
  const snapshot = snap([bag(cardPools.pools.BOSS.cards[0], 1, 1)], [box(cardPools.pools.MVP.cards[0], 1, 0)]);
  const choices = gachaRedeemChoices(snapshot, cardPools);
  assert.deepEqual(choices.map(c => c.tier), ['BOSS', 'MVP']);
  for (const choice of choices) {
    const page = dom(), { row, tier } = choice;
    confirmPreciousRedeem(page, [{ ...row, tier }], () => assert.fail('confirmation required'));
    assert.ok(page.host.querySelector('.iosx-danger'));
    const payload = gachaRedeemPayload(snapshot, choice, 1);
    assert.deepEqual(postRedeem(payload).payload, payload);
  }
});

test('the adapter admits the exact batch shape only, and only on a server that takes one', async () => {
  const post = postRedeem;
  assert.deepEqual(post(body).payload, body);
  // Each case is valid but for the one thing it names.
  const bagOnly = { inventoryGeneration: 9, expectedCurrency: 6, items: [[0, 1, N(0), 6]] }; assert.deepEqual(post(bagOnly).payload, bagOnly);
  const items = { empty: [], many: Array.from({ length: 101 }, (_, i) => [0, i, N(0), 1]), repeated: [[0, 1, N(0), 1], [0, 1, N(0), 1]], source: [[2, 1, N(0), 1]], zero: [[0, 1, N(0), 0]],
    short: [[0, 1, N(0)]], text: [[0, 1, 'x', 1]] };
  for (const [name, value] of Object.entries(items)) assert.throws(() => post({ ...bagOnly, items: value }), /GACHA_PAYLOAD_INVALID/, name);
  for (const coins of [0, GACHA_BATCH.maxCoins + 1, undefined]) assert.throws(() => post({ ...bagOnly, expectedCurrency: coins }), /GACHA_PAYLOAD_INVALID/, String(coins));
  assert.throws(() => post({ ...bagOnly, storageGeneration: 5 }), /GACHA_PAYLOAD_INVALID/); assert.throws(() => post({ ...bagOnly, items: [[1, 1, N(0), 6]] }), /GACHA_PAYLOAD_INVALID/);
  assert.throws(() => post({ ...bagOnly, source: 'inventory' }), /GACHA_PAYLOAD_INVALID/);
  // BOSS 計價（1 張 10 幣）與 MVP 計價（1 張 50 幣）的批次在伺服器端就被拒絕，不靠前端
  assert.throws(() => post({ inventoryGeneration: 9, expectedCurrency: 10, items: [[0, 1, B, 1]] }), /GACHA_PAYLOAD_INVALID/);
  assert.throws(() => post({ inventoryGeneration: 9, expectedCurrency: 50, items: [[1, 1, M, 1]], storageGeneration: 5 }), /GACHA_PAYLOAD_INVALID/);
  const admit = slots => admitGachaIntent({}, post(body), { readEntry: async () => ({ onHub: true, available: true, native: { revision: 7, inventoryGeneration: 9, admission: { service_gacha_redeem: true }, redeemBatchSlots: slots } }) });
  await admit(100); await admit(2);
  for (const slots of [undefined, 0, 1]) await assert.rejects(admit(slots), /GACHA_NATIVE_CONTRACT_PENDING/);
});

test('the adapter projects a batch receipt and refuses an inconsistent one', () => {
  const at = r => parseGachaReceipt(r, { command: { commandId: id, charId: CHAR, action: 'service_gacha_redeem', status: 'CONFIRMED', reasonCode: null, resultingRevision: 7, expectedRevision: 7, payload: body }, account: { accountId: ACCOUNT, characterId: CHAR } });
  assert.equal(at(receipt())?.redeem.source, 'batch');
  assert.equal(at(receipt(body, { currencyAfter: 1 })), null);
});

// The smallest DOM the two dialogs need.
class Node { constructor(tag) { Object.assign(this, { tag, children: [], attrs: {}, className: '', text: '', disabled: false, parent: null, inert: false }); }
  set textContent(v) { this.text = String(v); this.children = []; } get textContent() { return this.text + this.children.map(c => c.textContent).join(''); }
  append(...n) { for (const c of n) { c.parent = this; this.children.push(c); } } replaceChildren(...n) { this.children = []; this.append(...n); }
  setAttribute(k, v) { this.attrs[k] = v; } remove() { this.parent.children = this.parent.children.filter(c => c !== this); this.parent = null; }
  get isConnected() { let n = this; while (n.parent) n = n.parent; return n.tag === 'host'; } all() { return this.children.flatMap(c => [c, ...c.all()]); }
  querySelector(sel) { return this.all().find(n => n.className.split(' ').includes(sel.slice(1))) ?? null; }
  press(text) { const b = this.all().find(n => n.tag === 'button' && n.textContent.startsWith(text)); assert.ok(b, text); if (!b.disabled) b.onclick(); return b; } }
function dom() {
  const host = new Node('host'), main = new Node('div'); main.className = 'iosx-main'; host.append(main); const keys = new Set();
  return { host, main, keys, document: { createElement: t => new Node(t), addEventListener: (_, f) => keys.add(f), removeEventListener: (_, f) => keys.delete(f) } };
}
const precious = [{ itemId: N(0), name: '波利', tier: 'NORMAL', amount: 9 }, { itemId: B, name: '天使波利', tier: 'BOSS', amount: 2 }, { itemId: M, name: '巴風特', tier: 'MVP', amount: 1 }];

test('normal cards go straight on; BOSS and MVP cards are asked about again, in red, by name', () => {
  let page = dom(), yes = 0;
  confirmPreciousRedeem(page, precious.slice(0, 1), () => yes++); assert.equal(yes, 1); assert.equal(page.host.children.length, 1);
  let at = 0; page = dom(); yes = 0;
  confirmPreciousRedeem(page, precious, () => yes++, { now: () => at });
  const alert = page.host.querySelector('.iosx-danger'); assert.ok(alert); assert.equal(page.main.inert, true);
  assert.match(alert.textContent, /珍貴.*1 張 MVP 卡、2 張 BOSS 卡.*拿不回來.*巴風特.*×1.*天使波利.*×2/); assert.doesNotMatch(alert.textContent, /波利普通/);
  assert.equal(alert.all().filter(n => n.tag === 'li').length, 2);
  at = 1499; page.host.press('確定換掉'); assert.equal(yes, 0, 'a double tap does not land here');
  at = 1500; page.host.press('確定換掉'); assert.equal(yes, 1); assert.equal(page.host.children.length, 1); assert.equal(page.main.inert, false); assert.equal(page.keys.size, 0);
  page = dom(); yes = 0; confirmPreciousRedeem(page, precious, () => yes++, { now: () => 9e9 }); page.host.press('不要換'); assert.equal(yes, 0); assert.equal(page.host.children.length, 1);
  page = dom(); confirmPreciousRedeem(page, precious, () => yes++, { now: () => 0 }); for (const f of page.keys) f({ key: 'Escape', preventDefault() {}, stopPropagation() {} });
  assert.equal(yes, 0); assert.equal(page.host.children.length, 1);
});

test('the quick sheet starts with normal cards and one of each kept', () => {
  const rows = rowsOf(snap([bag(N(0), 5, 1), bag(B, 3, 2), bag(D, 1, 3), bag(D, 1, 4)])), page = dom(); let got = null, at = 0;
  const sheet = openRedeemQuick(page, rows, { onConfirm: p => { got = p; }, now: () => at });
  assert.equal(sheet.plan().cards, 4); assert.match(page.host.textContent, /共 4 張，換 4 個/);
  assert.match(page.host.textContent, /一般卡（背包＋倉庫）/); assert.match(page.host.textContent, /BOSS／MVP 卡不會被快速換掉/);
  assert.deepEqual(page.host.all().filter(n => n.tag === 'button' && /BOSS|MVP/.test(n.textContent)), [], 'no BOSS/MVP kind to pick');
  page.host.press('−'); assert.equal(sheet.plan().cards, 5); page.host.press('+');
  page.host.press('兌換'); assert.deepEqual([got.cards, got.coins], [4, 4], 'normal cards go straight on, BOSS card untouched');
  const plain = dom(); got = null; openRedeemQuick(plain, rows, { onConfirm: p => { got = p; } }); plain.host.press('兌換'); assert.equal(got.cards, 4);
});

test('the page: quick selection only on a server that takes batches; the manual exchange warns too', () => {
  assert.match(app, /onQuick: liveEntry\?\.native\?\.redeemBatchSlots > 0 &&/);
  assert.match(app, /onConfirm: picks => confirmPreciousRedeem\(/);
  assert.match(app, /res\.currency \? '重複，已換成代幣 ×' \+ res\.currency/); assert.match(app, /effect: metadata\?\.e, currency: v\.currency/);
  assert.match(app, /res\.registered \? '已進圖鑑，不佔背包' : res\.currency/); assert.match(app, /registered: v\.registered === true/);
});
