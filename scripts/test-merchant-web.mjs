import test from 'node:test';
import assert from 'node:assert/strict';
import {
  merchantCommandPayload, merchantReadbackReady, merchantSnapshot,
  parseMerchantCatalog, parseMerchantReceipt,
} from '../ops/ro-stack/dashboard/merchant-contract.mjs';
import { MerchantController } from '../ops/ro-stack/dashboard/merchant-ui.mjs';

const commandId = '123e4567-e89b-42d3-a456-426614174000';
const catalog = {
  schemaVersion: 1, available: true, map: 'prontera', zeny: 1000,
  shops: [{ npcName: 'ToolDealer', targetMap: 'prontera', shopType: 'NORMAL_ZENY',
    buy: [{ itemId: 501, unitPrice: 50, maxQuantityPerCommand: 30000 }],
    sell: [{ inventoryIndex: 4, inventoryGeneration: 10, itemId: 501,
      amount: 2, unitPrice: 25 }] }],
};
const snapshot = {
  charId: 7, revision: 20, inventoryGeneration: 10, zeny: 1000,
  map: 'prontera', available: true, consistent: true,
  inventory: [{ inventoryIndex: 4, inventoryGeneration: 10, itemId: 501, amount: 2 }],
  shops: catalog.shops,
};
const receipt = {
  commandId, npcName: 'ToolDealer', targetMap: 'prontera', operation: 'BUY',
  itemId: 501, inventoryIndex: -1, quantity: 1, unitPrice: 50,
  totalAmount: 50, zenyBefore: 1000, zenyAfter: 950,
  inventoryGenerationBefore: 10, inventoryGenerationAfter: 11,
  resultingRevision: 21, status: 'CONFIRMED',
};
const after = { ...snapshot, revision: 21, inventoryGeneration: 11, zeny: 950,
  inventory: [{ inventoryIndex: 4, inventoryGeneration: 11, itemId: 501, amount: 3 }] };
function storage() {
  const values = new Map();
  return { getItem: (key) => values.get(key) ?? null,
    setItem: (key, value) => values.set(key, value),
    removeItem: (key) => values.delete(key) };
}

test('catalog rejects malformed rows and preserves Native offers', () => {
  assert.equal(parseMerchantCatalog(catalog), catalog);
  assert.equal(parseMerchantCatalog({ ...catalog, shops: [{ ...catalog.shops[0], buy: [null] }] }), null);
  assert.equal(parseMerchantCatalog({ ...catalog, shops: [{ ...catalog.shops[0], sell: [{ ...catalog.shops[0].sell[0], inventoryGeneration: null }] }] }), null);
});

test('snapshot requires one fresh matching Native generation, revision, and owner', () => {
  const input = { charId: 7, accountId: 8,
    state: { charId: 7, accountId: 8, agentEnabled: true, controlOwner: 'SERVER_AGENT',
      ownershipState: 'SERVER_AGENT', revision: 20 },
    live: { accountId: 8, fresh: true, revision: 20, zeny: 1000, map: 'prontera' },
    model: { character: { revision: 20, inventoryGeneration: 10 }, inventory: snapshot.inventory },
    catalogRow: { revision: 20, inventoryGeneration: 10, catalog },
  };
  assert.equal(merchantSnapshot(input).consistent, true);
  assert.equal(merchantSnapshot({ ...input, live: { ...input.live, fresh: false } }).consistent, false);
  assert.equal(merchantSnapshot({ ...input, catalogRow: { ...input.catalogRow, inventoryGeneration: 9 } }).consistent, false);
  assert.equal(merchantSnapshot({ ...input, live: { ...input.live, accountId: 9 } }).consistent, false);
});

test('BUY sends intent without price; SELL carries exact slot and generation', () => {
  const [shop] = snapshot.shops;
  assert.deepEqual(merchantCommandPayload(snapshot, shop, shop.buy[0], 'BUY', 1, commandId), {
    action: 'service_shop_buy', commandId, expectedRevision: 20,
    npcName: 'ToolDealer', targetMap: 'prontera', itemId: 501, quantity: 1,
  });
  assert.deepEqual(merchantCommandPayload(snapshot, shop, shop.sell[0], 'SELL', 1, commandId), {
    action: 'service_shop_sell', commandId, expectedRevision: 20,
    npcName: 'ToolDealer', targetMap: 'prontera', itemId: 501, quantity: 1,
    inventoryIndex: 4, inventoryGeneration: 10,
  });
  assert.throws(() => merchantCommandPayload(
    { ...snapshot, inventoryGeneration: 11 }, shop, shop.sell[0], 'SELL', 1, commandId),
  /MERCHANT_SELECTION_STALE/);
  assert.throws(() => merchantCommandPayload(
    { ...snapshot, inventory: [{ ...snapshot.inventory[0], itemId: 502 }] },
    shop, shop.sell[0], 'SELL', 1, commandId), /MERCHANT_SELECTION_STALE/);
});

test('receipt and readback require final identity plus authoritative revision', () => {
  assert.deepEqual(parseMerchantReceipt(receipt), receipt);
  assert.equal(parseMerchantReceipt({ ...receipt, totalAmount: '50' }), null);
  assert.equal(merchantReadbackReady(snapshot, receipt, commandId), false);
  assert.equal(merchantReadbackReady(after, receipt, commandId), true);
  assert.equal(merchantReadbackReady({ ...after, zeny: 951 }, receipt, commandId), false);
  assert.equal(merchantReadbackReady({ ...after, consistent: false }, receipt, commandId), false);
  assert.equal(merchantReadbackReady(after, receipt, 'another'), false);
});

test('double click posts once and waits for final receipt and readback', async () => {
  const events = [];
  const saved = storage();
  let posts = 0;
  let releasePost;
  const postPending = new Promise((resolve) => { releasePost = resolve; });
  // G8L-211 W2-B C12: the POST response is the first row; the final row is pushed (stub of StateDelta.commands).
  const controller = new MerchantController({ storage: saved, newId: () => commandId,
    results: { wait: async () => ({ commandId, action: 'service_shop_buy', status: 'CONFIRMED', receipt }) },
    wait: async () => {}, update: (state) => events.push(state),
    request: async (path, options) => {
      if (options?.method === 'POST') { posts += 1; await postPending; return { command: { commandId, action: 'service_shop_buy', status: 'QUEUED' } }; }
      if (path === '/api/merchant?view=state') return after;
      return { command: { commandId, action: 'service_shop_buy', status: 'CONFIRMED', receipt } };
    } });
  controller.snapshot = snapshot;
  const first = controller.submit(snapshot.shops[0], snapshot.shops[0].buy[0], 'BUY');
  assert.equal(await controller.submit(snapshot.shops[0], snapshot.shops[0].buy[0], 'BUY'), false);
  assert.equal(posts, 1);
  assert.equal(saved.getItem('merchant-pending-7') !== null, true);
  releasePost();
  assert.equal(await first, true);
  assert.equal(controller.state, 'CONFIRMED');
  assert.equal(controller.snapshot.zeny, 950);
  assert.equal(saved.getItem('merchant-pending-7'), null);
  assert.deepEqual(events.includes('SUBMITTING'), true);
});

test('stale revision is visibly rejected before queue; network uncertainty keeps identity', async () => {
  const staleStorage = storage();
  const stale = new MerchantController({ storage: staleStorage, newId: () => commandId,
    // W2 fix15: the server says "refused before anything was stored" in one field (dashboard.mjs marks the stale revision);
    // the page keeps no status / code list. The same 409 without the field is 結果未定 (below).
    request: async () => { const error = new Error('stale_revision'); error.status = 409; error.data = { admission: 'refused' }; throw error; } });
  stale.snapshot = snapshot;
  await stale.submit(snapshot.shops[0], snapshot.shops[0].buy[0], 'BUY');
  assert.equal(stale.state, 'REJECTED');
  assert.equal(stale.pending, null);
  const unmarked = new MerchantController({ storage: storage(), newId: () => commandId,
    request: async () => { const error = new Error('stale_revision'); error.status = 409; throw error; } });
  unmarked.snapshot = snapshot;
  await unmarked.submit(snapshot.shops[0], snapshot.shops[0].buy[0], 'BUY');
  assert.equal(unmarked.state, 'UNCERTAIN');
  const uncertainStorage = storage();
  const uncertain = new MerchantController({ storage: uncertainStorage, newId: () => commandId,
    request: async () => { throw new Error('network'); } });
  uncertain.snapshot = snapshot;
  await uncertain.submit(snapshot.shops[0], snapshot.shops[0].buy[0], 'BUY');
  assert.equal(uncertain.state, 'UNCERTAIN');
  assert.equal(uncertainStorage.getItem('merchant-pending-7') !== null, true);
  assert.equal(await uncertain.submit(snapshot.shops[0], snapshot.shops[0].buy[0], 'BUY'), false);
});

test('Native rejection stays rejected and never changes displayed balance', async () => {
  const saved = storage();
  const controller = new MerchantController({ storage: saved, newId: () => commandId,
    results: { wait: async () => ({ commandId, action: 'service_shop_buy', status: 'REJECTED', reasonCode: 'INSUFFICIENT_ZENY' }) },
    request: async (path, options) => options?.method === 'POST'
      ? { command: { commandId, action: 'service_shop_buy', status: 'QUEUED' } }
      : { command: { commandId, action: 'service_shop_buy', status: 'REJECTED', reasonCode: 'INSUFFICIENT_ZENY' } } });
  controller.snapshot = snapshot;
  await controller.submit(snapshot.shops[0], snapshot.shops[0].buy[0], 'BUY');
  assert.equal(controller.state, 'REJECTED');
  assert.equal(controller.snapshot.zeny, 1000);
  assert.equal(saved.getItem('merchant-pending-7'), null);
});

test('confirmed receipt without matching readback remains uncertain with same ID', async () => {
  const saved = storage();
  const controller = new MerchantController({ storage: saved, newId: () => commandId,
    wait: async () => {}, request: async (path, options) => {
      if (options?.method === 'POST') return { command: { commandId, action: 'service_shop_buy', status: 'QUEUED' } };
      if (path === '/api/merchant?view=state') return snapshot;
      return { command: { commandId, action: 'service_shop_buy', status: 'CONFIRMED', receipt } };
    } });
  controller.snapshot = snapshot;
  await controller.submit(snapshot.shops[0], snapshot.shops[0].buy[0], 'BUY');
  assert.equal(controller.state, 'UNCERTAIN');
  assert.equal(controller.snapshot.zeny, 1000);
  assert.equal(saved.getItem('merchant-pending-7') !== null, true);
});

test('reload resumes pending identity by GET without replaying POST', async () => {
  const saved = storage();
  saved.setItem('merchant-pending-7', JSON.stringify({ charId: 7, commandId, operation: 'BUY' }));
  let posts = 0;
  const reads = [];
  const controller = new MerchantController({ storage: saved, wait: async () => {},
    request: async (path, options) => {
      if (options?.method === 'POST') { posts += 1; throw new Error('unexpected POST'); }
      reads.push(path);
      if (path === '/api/merchant?view=state') return after;
      return { command: { commandId, action: 'service_shop_buy', status: 'CONFIRMED', receipt } };
    } });
  await controller.resume();
  assert.equal(posts, 0);
  assert.equal(controller.state, 'CONFIRMED');
  assert.equal(saved.getItem('merchant-pending-7'), null);
  assert.deepEqual(reads, ['/api/merchant?view=state',
    `/api/ro/agents/7/ownership/commands/${commandId}`, '/api/merchant?view=state']);
});

test('verified service entry readback avoids the extra catalog GET without a pending transaction', async () => {
  const reads = [];
  const controller = new MerchantController({ storage: storage(),
    request: async path => { reads.push(path); return after; } });
  controller.snapshot = snapshot;
  await controller.resume(after);
  assert.deepEqual(reads, []);
  assert.deepEqual(controller.snapshot, { ...after, category:'popular', shops:after.shops.map(shop=>({...shop,buy:[]})) });
  assert.equal(controller.state, 'IDLE');
  assert.equal(controller.busy, false);
  for (const invalid of [{ ...after, charId: 8 }, { ...after, charId: 0 },
    { ...after, consistent: false }])
    await assert.rejects(controller.resume(invalid), /MERCHANT_SNAPSHOT_STALE/);
  assert.deepEqual(reads, []);
  assert.deepEqual(controller.snapshot, { ...after, category:'popular', shops:after.shops.map(shop=>({...shop,buy:[]})) });
  const reloadReads = [];
  const reload = new MerchantController({ storage: storage(),
    request: async path => { reloadReads.push(path); return after; } });
  await reload.resume();
  assert.deepEqual(reloadReads, ['/api/merchant?view=state']);
  assert.deepEqual([reloadReads.length, reads.length], [1, 0]);
});

test('verified entry resume preserves pending command identity and waits for receipt readback', async () => {
  const saved = storage(), reads = [], waits = [], events = [];
  saved.setItem('merchant-pending-7', JSON.stringify({ charId: 7, commandId, operation: 'BUY' }));
  let catalogReads = 0;
  const controller = new MerchantController({ storage: saved,
    wait: async ms => {
      waits.push(ms);
      assert.equal(controller.pending.commandId, commandId);
      assert.notEqual(saved.getItem('merchant-pending-7'), null);
      assert.equal(controller.state, 'WAITING_CONFIRMATION');
    }, update: state => events.push(state),
    request: async (path, options) => {
      assert.notEqual(options?.method, 'POST');
      reads.push(path);
      if (path === '/api/merchant?view=state') return catalogReads++ === 0 ? snapshot : after;
      return { command: { commandId, action: 'service_shop_buy', status: 'CONFIRMED', receipt } };
    } });
  controller.snapshot = snapshot;
  await controller.resume(snapshot);
  // v0.4.1 + connection rules 1/2/8 replace the historical automatic 1000ms readback retry.
  assert.deepEqual(reads, [`/api/ro/agents/7/ownership/commands/${commandId}`, '/api/merchant?view=state']);
  assert.deepEqual(waits, []);
  assert.equal(controller.state, 'UNCERTAIN');
  assert.equal(controller.pending.commandId, commandId);
  assert.notEqual(saved.getItem('merchant-pending-7'), null, 'stale readback still blocks completion');
  await controller.checkResult(); // explicit player check, never an automatic refresh
  assert.deepEqual(reads, [`/api/ro/agents/7/ownership/commands/${commandId}`, '/api/merchant?view=state',
    `/api/ro/agents/7/ownership/commands/${commandId}`, '/api/merchant?view=state']);
  assert.ok(events.includes('IDLE'));assert.equal(events.at(-1), 'CONFIRMED');
  assert.deepEqual(controller.snapshot, { ...after, category:'popular', shops:after.shops.map(shop=>({...shop,buy:[]})) });
  assert.equal(controller.pending, null);
  assert.equal(saved.getItem('merchant-pending-7'), null);
});
