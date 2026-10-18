// W2 fix15 (整合預演 r3 §4「卡普拉交易」、DECISIONS「整合預演 r3 失敗的裁定」): when a transaction ends, the page must be drawn once
// more with the controller free again. fix10 (f34d40cb3) made the last emit of Kafra / merchant / refine / card synthesis
// conditional on the pending id, and a finished or refused transaction has already cleared it: the last drawing was made while
// the controller was still busy (buttons disabled), and nothing drew it again (r3: 15/15 Kafra trades stayed disabled).
// Real controllers and the real command bus; no runtime, SQL or network. `renders` records controller.busy at every update().
import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { runInNewContext } from 'node:vm';
import { kafraCommandPayload } from '../ops/ro-stack/dashboard/kafra-contract.mjs';
import { KafraController } from '../ops/ro-stack/dashboard/kafra-ui.mjs';
import { MerchantController } from '../ops/ro-stack/dashboard/merchant-ui.mjs';
import { RefineController } from '../ops/ro-stack/dashboard/refine-session.mjs';
import { CardSynthesisController } from '../ops/ro-stack/dashboard/card-synthesis-session.mjs';
import { refineSnapshot } from '../ops/ro-stack/dashboard/refine-contract.mjs';
import { parsePools, cardSynthesisSnapshot, cardSynthesisPayload } from '../ops/ro-stack/dashboard/card-synthesis-contract.mjs';
import { input, receipt as refineReceipt, afterInput, commandId as refineId } from './fixtures/refine.mjs';
import { snapshot as kafraSnapshot, syntheticTransfer } from './kafra-test-data.mjs';

const vm = { setTimeout, clearTimeout };
vm.globalThis = vm;
runInNewContext(readFileSync(new URL('../ops/ro-stack/dashboard/state-delta.js', import.meta.url), 'utf8'), vm);
const flush = async (n = 10) => { for (let i = 0; i < n; i += 1) await new Promise((resolve) => setImmediate(resolve)); };
const memory = () => { const m = new Map(); return { m, getItem: (k) => m.get(k) ?? null, setItem: (k, v) => m.set(k, String(v)), removeItem: (k) => m.delete(k) }; };
const refused = (message) => Object.assign(new Error(message), { status: 409, data: { error: message, admission: 'refused' } });
const lastRender = (renders) => renders.at(-1);

// ---- Kafra ---------------------------------------------------------------------------------------------------------
const OMIT = ['inventoryBefore', 'inventoryAfter', 'storageBefore', 'storageAfter', 'reconciliation'];
const view = (intent, status, reasonCode, receipt, resultingRevision = null) => {
  const stripped = receipt ? Object.fromEntries(Object.entries(receipt).filter(([k]) => !OMIT.includes(k))) : null;
  return { commandId: intent.commandId, charId: intent.charId, action: intent.action, status, reasonCode,
    expectedRevision: intent.expectedRevision, resultingRevision, confirmedAt: status === 'ACCEPTED' ? null : 1,
    receipt: stripped, ...(stripped ? { rx: [...OMIT] } : {}) };
};
function kafra({ postError = null } = {}) {
  const store = memory(), bus = vm.StateDelta.createCommandBus(), renders = [], posts = [];
  let current = kafraSnapshot(), nextId = '123e4567-e89b-42d3-a456-426614174000';
  const request = async (path, options) => {
    if (path === '/api/kafra') return structuredClone(current);
    if (options?.method === 'POST') {
      posts.push(JSON.parse(options.body));
      if (postError) throw postError;
      return { command: view(posts.at(-1), 'QUEUED', null, null) };
    }
    throw new Error(`unexpected ${path}`);
  };
  const c = new KafraController({ request, results: bus, storage: store, newId: () => nextId,
    update: (state, _snapshot, detail) => renders.push({ state, detail, busy: c.busy }) });
  c.snapshot = current;
  // One whole deposit: submit, the pushed CONFIRMED row with its receipt, then the single /api/kafra readback.
  async function deposit(id, quantity) {
    nextId = id;
    const submitted = c.submit(c.snapshot.inventory[1], 'DEPOSIT', quantity);
    await flush();
    const body = posts.at(-1), { after, receipt } = syntheticTransfer(current, body);
    current = after;
    bus.deliver({ command: view(body, 'CONFIRMED', null, receipt, receipt.resultingRevision) });
    await flush();
    return submitted;
  }
  return { c, renders, posts, store, deposit };
}

test('Kafra: after a confirmed trade the last drawing is made with the controller free (buttons enabled)', async () => {
  const h = kafra();
  assert.equal(await h.deposit('123e4567-e89b-42d3-a456-426614174000', 2), true);
  assert.equal(h.c.state, 'CONFIRMED'); assert.equal(h.c.pending, null);
  assert.equal(h.c.busy, false);
  assert.equal(lastRender(h.renders).busy, false, JSON.stringify(h.renders.slice(-3)));
});

test('Kafra: two trades in a row both go out and both end with a drawing that has the controller free', async () => {
  const h = kafra();
  assert.equal(await h.deposit('123e4567-e89b-42d3-a456-426614174000', 2), true);
  assert.equal(lastRender(h.renders).busy, false, 'first trade');
  assert.equal(await h.deposit('223e4567-e89b-42d3-a456-426614174000', 1), true, 'the second submit is accepted');
  assert.equal(h.posts.length, 2);
  assert.equal(h.c.state, 'CONFIRMED');
  assert.equal(lastRender(h.renders).busy, false, JSON.stringify(h.renders.slice(-3)));
  assert.equal(h.store.m.size, 0);
});

test('Kafra: a refused POST (REJECTED, the stored id dropped) is also drawn with the controller free', async () => {
  const h = kafra({ postError: refused('KAFRA_SELECTION_STALE') });
  const submitted = h.c.submit(h.c.snapshot.inventory[1], 'DEPOSIT', 2);
  await flush();
  assert.equal(await submitted, true);
  assert.equal(h.c.state, 'REJECTED'); assert.equal(h.c.pending, null);
  assert.equal(lastRender(h.renders).busy, false, JSON.stringify(h.renders.slice(-3)));
  assert.equal(lastRender(h.renders).state, 'REJECTED');
});

test('Kafra: an unanswered trade (結果未定) keeps its drawing and stays locked by the pending id, not by busy', async () => {
  const h = kafra({ postError: Object.assign(new Error('stream lost'), { acceptanceUnknown: true }) });
  const submitted = h.c.submit(h.c.snapshot.inventory[1], 'DEPOSIT', 2);
  await flush();
  assert.equal(await submitted, true);
  assert.equal(h.c.state, 'UNCERTAIN'); assert.ok(h.c.pending);
  assert.equal(lastRender(h.renders).busy, false);
});

// ---- merchant ------------------------------------------------------------------------------------------------------
const merchantId = '123e4567-e89b-42d3-a456-426614174000';
const shops = [{ npcName: 'ToolDealer', targetMap: 'prontera', shopType: 'NORMAL_ZENY',
  buy: [{ itemId: 501, unitPrice: 50, maxQuantityPerCommand: 30000 }],
  sell: [{ inventoryIndex: 4, inventoryGeneration: 10, itemId: 501, amount: 2, unitPrice: 25 }] }];
const merchantBefore = { charId: 7, revision: 20, inventoryGeneration: 10, zeny: 1000, map: 'prontera', available: true, consistent: true,
  inventory: [{ inventoryIndex: 4, inventoryGeneration: 10, itemId: 501, amount: 2 }], shops };
const merchantReceipt = { commandId: merchantId, npcName: 'ToolDealer', targetMap: 'prontera', operation: 'BUY', itemId: 501, inventoryIndex: -1,
  quantity: 1, unitPrice: 50, totalAmount: 50, zenyBefore: 1000, zenyAfter: 950, inventoryGenerationBefore: 10, inventoryGenerationAfter: 11,
  resultingRevision: 21, status: 'CONFIRMED' };
const merchantAfter = { ...merchantBefore, revision: 21, inventoryGeneration: 11, zeny: 950,
  inventory: [{ inventoryIndex: 4, inventoryGeneration: 11, itemId: 501, amount: 3 }] };
function merchant({ postError = null } = {}) {
  const renders = [], store = memory();
  const c = new MerchantController({ storage: store, newId: () => merchantId,
    results: { wait: async () => ({ commandId: merchantId, action: 'service_shop_buy', status: 'CONFIRMED', receipt: merchantReceipt }) },
    wait: async () => {}, update: (state) => renders.push({ state, busy: c.busy }),
    request: async (path, options) => {
      if (options?.method === 'POST') { if (postError) throw postError; return { command: { commandId: merchantId, action: 'service_shop_buy', status: 'QUEUED' } }; }
      if (path === '/api/merchant?view=state') return merchantAfter;
      return { command: { commandId: merchantId, action: 'service_shop_buy', status: 'CONFIRMED', receipt: merchantReceipt } };
    } });
  c.snapshot = merchantBefore;
  return { c, renders, store };
}

test('merchant: a confirmed trade is drawn last with the controller free', async () => {
  const h = merchant();
  assert.equal(await h.c.submit(shops[0], shops[0].buy[0], 'BUY'), true);
  assert.equal(h.c.state, 'CONFIRMED'); assert.equal(h.c.pending, null);
  assert.equal(lastRender(h.renders).busy, false, JSON.stringify(h.renders.slice(-3)));
});

test('merchant: a refused POST (stale revision / selection) is drawn last with the controller free', async () => {
  const h = merchant({ postError: refused('MERCHANT_SELECTION_STALE') });
  assert.equal(await h.c.submit(shops[0], shops[0].buy[0], 'BUY'), true);
  assert.equal(h.c.state, 'REJECTED'); assert.equal(h.c.pending, null);
  assert.equal(lastRender(h.renders).busy, false, JSON.stringify(h.renders.slice(-3)));
});

// ---- refine ---------------------------------------------------------------------------------------------------------
function refine({ postError = null } = {}) {
  const renders = [], store = memory(), results = vm.StateDelta.createCommandBus();
  let done = false;
  const c = new RefineController({ storage: store, results, newId: () => refineId, update: (state) => renders.push({ state, busy: c.busy }),
    request: async (path, options) => {
      if (path === '/api/refine') return done ? refineSnapshot(afterInput(refineReceipt('SUCCESS'))) : refineSnapshot(input());
      if (options?.method === 'POST') {
        if (postError) throw postError;
        setImmediate(() => { done = true; results.deliver({ command: { commandId: refineId, charId: 7, action: 'service_refine_item', status: 'CONFIRMED', resultingRevision: 23, receipt: refineReceipt('SUCCESS') } }); });
        return { command: { status: 'QUEUED' } };
      }
      throw new Error(`unexpected ${path}`);
    } });
  return { c, renders, store };
}
async function refineSubmit(h) {
  await h.c.resume();
  const s = h.c.snapshot;
  h.c.select(s.items[0], s.items[0].options[0], false, s.services[0]);
  const ok = await h.c.submit();
  await flush();
  return ok;
}

test('refine: a confirmed refine is drawn last with the controller free', async () => {
  const h = refine();
  await refineSubmit(h);
  assert.equal(h.c.state, 'CONFIRMED'); assert.equal(h.c.pending, null);
  assert.equal(lastRender(h.renders).busy, false, JSON.stringify(h.renders.slice(-3)));
});

test('refine: a refused POST is drawn last with the controller free', async () => {
  const h = refine({ postError: refused('REFINE_SELECTION_STALE') });
  await refineSubmit(h);
  assert.equal(h.c.state, 'REJECTED'); assert.equal(h.c.pending, null);
  assert.equal(lastRender(h.renders).busy, false, JSON.stringify(h.renders.slice(-3)));
});

// ---- card synthesis ------------------------------------------------------------------------------------------------------
const poolsText = readFileSync(new URL('../ops/ro-stack/dashboard/card-synthesis-pools.json', import.meta.url), 'utf8');
const catalog = parsePools(JSON.parse(poolsText));
const [n1, n2] = catalog.pools.NORMAL.cards, b1 = catalog.pools.BOSS.cards[0], m1 = catalog.pools.MVP.cards[0];
const idn = (itemId) => ({ itemId, bound: 0, expireTime: 0, equip: 0 });
const cardRow = (inventoryIndex, gen, itemId, amount) => ({ inventoryIndex, inventoryGeneration: gen, itemId, amount, equipMask: 0, itemIdentity: idn(itemId) });
const cardBase = () => ({ charId: 9, accountId: 3, maxAgeMs: 5000, catalog,
  state: { charId: 9, accountId: 3, agentEnabled: true, controlOwner: 'SERVER_AGENT', ownershipState: 'SERVER_AGENT', revision: 40 },
  live: { resident: true, accountId: 3, ageMs: 100, zeny: 1000000, revision: 40, map: 'g8l_hub' },
  model: { character: { revision: 40, inventoryGeneration: 7 }, inventory: [cardRow(0, 7, n1, 3), cardRow(1, 7, n2, 4), cardRow(2, 7, b1, 3), cardRow(3, 7, m1, 1)] } });
const cardSnapshot = cardSynthesisSnapshot(cardBase());

test('card synthesis: a refused POST is drawn last with the controller free', async () => {
  const renders = [], store = memory();
  const c = new CardSynthesisController({ storage: store, newId: () => '11111111-2222-4333-8444-555555555555', wait: async () => {},
    update: (state) => renders.push({ state, busy: c.busy }),
    request: async (path, options) => {
      if (path === '/api/card_synthesis') return cardSnapshot;
      if (options?.method === 'POST') throw refused('CARD_SYNTHESIS_SELECTION_STALE');
      throw new Error(`unexpected ${path}`);
    } });
  await c.read();
  c.select('BOSS', [{ inventoryIndex: 2, itemId: b1, quantity: 3 }], c.snapshot.services[0]);
  assert.ok(cardSynthesisPayload(cardSnapshot, 'BOSS', [{ inventoryIndex: 2, itemId: b1, quantity: 3 }], cardSnapshot.services[0], '11111111-2222-4333-8444-555555555555'));
  await c.submit();
  await flush();
  assert.equal(c.state, 'REJECTED'); assert.equal(c.pending, null);
  assert.equal(lastRender(renders).busy, false, JSON.stringify(renders.slice(-3)));
});
