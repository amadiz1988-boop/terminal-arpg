import test from 'node:test';
import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
import {runInNewContext} from 'node:vm';
const createCommandBus = runInNewContext(readFileSync(new URL('../ops/ro-stack/dashboard/state-delta.js', import.meta.url), 'utf8')
  + '; StateDelta.createCommandBus', {setTimeout, clearTimeout, AbortController});
import { MerchantController } from '../ops/ro-stack/dashboard/merchant-ui.mjs';
import { merchantCatalogIdentity } from '../ops/ro-stack/dashboard/merchant-contract.mjs';
import { projectMerchantCategory } from '../ops/ro-stack/merchant-category-projection.mjs';
import { categoryFixture } from './fixtures/merchant-category.mjs';

const commandId = '123e4567-e89b-42d3-a456-426614174000';
const defer = () => { let resolve; const promise = new Promise(r => { resolve = r; }); return { promise, resolve }; };
function harness() {
  const h = { native: categoryFixture(), accountId: 2000163, sessionScope: 'session-a', calls: [], gates: new Map(), fail: null };
  const values = new Map();
  h.bus = createCommandBus();
  h.project = params => projectMerchantCategory(structuredClone(h.native), {
    accountId: h.accountId, sessionScope: h.sessionScope, params,
  });
  h.controller = new MerchantController({ storage: { getItem: k => values.get(k) ?? null,
    setItem: (k,v) => values.set(k,v), removeItem: k => values.delete(k) }, newId: () => commandId, results: h.bus,
    request: async (path, options) => {
      h.calls.push(path);
      if (options?.method === 'POST') {
        const payload = JSON.parse(options.body), row = h.native.shops[0][payload.action.endsWith('buy') ? 'buy' : 'sell'].find(r => r.itemId === payload.itemId);
        h.payload = payload;
        h.receipt = { commandId, status: 'CONFIRMED', operation: payload.action.endsWith('buy') ? 'BUY' : 'SELL',
          npcName: payload.npcName, targetMap: payload.targetMap, itemId: payload.itemId, quantity: payload.quantity,
          inventoryIndex: payload.inventoryIndex ?? -1, unitPrice: row.unitPrice, totalAmount: row.unitPrice * payload.quantity,
          zenyBefore: h.native.zeny, inventoryGenerationBefore: h.native.inventoryGeneration,
          resultingRevision: ++h.native.revision, inventoryGenerationAfter: ++h.native.inventoryGeneration,
          zenyAfter: h.native.zeny + (payload.action.endsWith('buy') ? -1 : 1) * row.unitPrice * payload.quantity };
        h.native.zeny = h.receipt.zenyAfter;
        for (const item of h.native.inventory) item.inventoryGeneration = h.native.inventoryGeneration;
        for (const item of h.native.shops[0].sell) item.inventoryGeneration = h.native.inventoryGeneration;
        h.bus.deliver({command: {...payload, charId: h.native.charId, status: 'CONFIRMED',
          resultingRevision: h.receipt.resultingRevision, receipt: h.receipt}});
        return { command: {...payload, charId: h.native.charId, status: 'QUEUED'} };
      }
      if (path.includes('/commands/')) assert.fail('submitted trades must consume pushed results, not GET commands');
      const params = new URL(path, 'http://fixture').searchParams, category = params.get('category');
      if (h.fail && h.fail === category) { h.fail = null; throw Error('fixture_failure'); }
      const result = h.project(params);
      if (h.gates.has(category)) await h.gates.get(category).promise;
      return result;
    },
  });
  h.count = category => h.calls.filter(p => new URL(p, 'http://fixture').searchParams.get('category') === category).length;
  return h;
}

test('initial/resume only state + popular8; unclicked categories zero requests', async () => {
  const h = harness(); await h.controller.resume();
  assert.equal(h.controller.snapshot.shops[0].buy.length, 8);
  assert.equal(h.count('popular'), 1);
  for (const c of h.controller.snapshot.categories.filter(c => c.id !== 'popular')) assert.equal(h.count(c.id), 0);
  assert.equal(h.calls[0], '/api/merchant?view=state');
});
test('cached switch and unchanged reopen make zero repeated category requests', async () => {
  const h = harness(); await h.controller.resume(); await h.controller.selectCategory('weapons');
  await h.controller.selectCategory('popular'); await h.controller.selectCategory('weapons');
  assert.equal(h.count('weapons'), 1); assert.equal(h.count('popular'), 1);
  h.controller.detach(); await h.controller.resume();
  assert.equal(h.controller.category, 'popular'); assert.equal(h.count('popular'), 1);
  assert.equal(h.calls.filter(p => p.includes('view=state')).length, 2);
});
test('volatile Native revision/Zeny/generation refresh preserves cached rows', async () => {
  const h = harness(); await h.controller.resume();
  Object.assign(h.native, { revision: 23, zeny: 7777, inventoryGeneration: 12 });
  await h.controller.refresh();
  assert.equal(h.count('popular'), 1); assert.equal(h.controller.snapshot.revision, 23);
  assert.equal(h.controller.snapshot.zeny, 7777);
});
test('changed content invalidates every category; only selected category refetches', async () => {
  const h = harness(); await h.controller.resume(); await h.controller.selectCategory('weapons');
  h.native.shops[0].buy[0].unitPrice++;
  await h.controller.refresh();
  assert.equal(h.count('weapons'), 2); assert.equal(h.count('popular'), 1);
  assert.equal(h.controller.cache.size, 1);
  await h.controller.selectCategory('popular'); assert.equal(h.count('popular'), 2);
});
test('account, character, session, NPC and map are independent cache scopes', async () => {
  for (const change of [h => h.accountId++, h => h.native.charId++, h => h.sessionScope = 'session-b',
    h => h.native.shops[0].npcName = 'OtherMerchant', h => { h.native.map = 'prontera'; h.native.shops[0].targetMap = 'prontera'; }]) {
    const h = harness(); await h.controller.resume(); await h.controller.selectCategory('weapons');
    change(h); await h.controller.refresh();
    assert.equal(h.controller.category, 'popular'); assert.equal(h.controller.cache.size, 1);
    assert.equal(h.count('popular'), 2); assert.equal(h.count('weapons'), 1);
  }
});
test('logout/reset empties caches and prevents a late category from reviving them', async () => {
  const h = harness(); await h.controller.resume(); const gate = defer(); h.gates.set('weapons', gate);
  let visible; h.controller.update = (state, snapshot) => { visible = snapshot; };
  const pending = h.controller.selectCategory('weapons'); h.controller.reset(); gate.resolve();
  assert.equal(await pending, false); assert.equal(h.controller.snapshot, null); assert.equal(h.controller.cache.size, 0);
  assert.equal(visible, null, 'identity reset immediately clears the mounted merchant surface');
});
test('failed category can retry and does not poison or prefetch cache', async () => {
  const h = harness(); await h.controller.resume(); h.fail = 'armor';
  assert.equal(await h.controller.selectCategory('armor'), false);
  assert.equal(h.controller.categoryError, 'fixture_failure'); assert.equal(h.controller.snapshot.shops[0].buy.length, 0);
  assert.equal(await h.controller.selectCategory('armor'), true);
  assert.equal(h.count('armor'), 2); assert.equal(h.controller.snapshot.shops[0].buy.length, 73);
});
test('duplicate category requests coalesce into one GET', async () => {
  const h = harness(); await h.controller.resume(); const gate = defer(); h.gates.set('weapons', gate);
  const a = h.controller.selectCategory('weapons'), b = h.controller.selectCategory('weapons');
  assert.equal(h.count('weapons'), 1); gate.resolve();
  assert.deepEqual(await Promise.all([a,b]), [false,true]); assert.equal(h.controller.snapshot.shops[0].buy.length, 106);
});
test('quick category switches cache a late response without replacing current rows or state', async () => {
  const h = harness(); await h.controller.resume(); const gate = defer(); h.gates.set('weapons', gate);
  const a = h.controller.selectCategory('weapons'); h.native.revision++;
  await h.controller.selectCategory('armor'); gate.resolve(); assert.equal(await a, false);
  assert.equal(h.controller.category, 'armor'); assert.equal(h.controller.snapshot.shops[0].buy.length, 73);
  assert.equal(h.controller.snapshot.revision, 21);
  await h.controller.selectCategory('weapons'); assert.equal(h.count('weapons'), 1);
});
test('late category from an invalidated version cannot pollute new cache', async () => {
  const h = harness(); await h.controller.resume(); const gate = defer(); h.gates.set('weapons', gate);
  const a = h.controller.selectCategory('weapons'); h.native.shops[0].buy[0].unitPrice++;
  const refresh = h.controller.refresh({ category: 'popular' }); await refresh; gate.resolve();
  assert.equal(await a, false); assert.equal(h.controller.cache.size, 1); assert.equal(h.controller.category, 'popular');
});
test('category detects version changes during a request and fails closed until state refresh', async () => {
  const h = harness(); await h.controller.resume(); h.native.shops[0].buy[0].unitPrice++;
  assert.equal(await h.controller.selectCategory('armor'), false);
  assert.equal(h.controller.scopeKey, null); assert.equal(h.controller.cache.size, 0);
  await h.controller.refresh(); assert.equal(h.controller.snapshot.shops[0].buy.length, 8);
});
for (const operation of ['BUY','SELL']) test(`${operation} receipt updates Zeny/inventory, state-only readback and cached category`, async () => {
  const h = harness(); await h.controller.resume(); await h.controller.selectCategory('weapons');
  const before = h.calls.length, shop = h.controller.snapshot.shops[0], row = shop[operation.toLowerCase()][0];
  await h.controller.submit(shop, row, operation);
  assert.equal(h.controller.state, 'CONFIRMED'); assert.equal(h.controller.pending, null);
  assert.equal(h.count('weapons'), 1); assert.equal(h.count('popular'), 1);
  assert.deepEqual(h.calls.slice(before).filter(p => p.startsWith('/api/merchant')), ['/api/merchant?view=state']);
  assert.equal(h.payload.expectedRevision, 20); assert.equal('unitPrice' in h.payload, false);
  assert.equal(h.controller.snapshot.zeny, h.receipt.zenyAfter);
  assert.equal(h.controller.snapshot.inventoryGeneration, 11);
  assert.equal(h.calls.filter(p => p.includes('/commands/')).length, 0);
  if (operation === 'SELL') assert.equal(h.payload.inventoryGeneration, 10);
});
test('pending transaction finishing after logout cannot replace new identity state', async () => {
  const h = harness(); await h.controller.resume();
  const original = h.controller.request, gate = defer();
  h.controller.request = async (path, options) => { const result = await original(path, options); if (options?.method === 'POST') await gate.promise; return result; };
  const shop = h.controller.snapshot.shops[0], p = h.controller.submit(shop, shop.buy[0], 'BUY');
  h.controller.reset(); h.sessionScope = 'new'; await h.controller.refresh(); gate.resolve(); await p;
  assert.equal(h.controller.snapshot.catalogScope.sessionScope, 'new'); assert.equal(h.controller.pending, null);
  assert.equal(h.calls.filter(p => p.includes('/commands/')).length, 0);
});
test('malformed available catalog scope cannot admit cached rows', () => {
  assert.equal(merchantCatalogIdentity({ consistent: true, available: true }), null);
});
test('obsolete failed refresh after identity reset cannot overwrite or reject the new state', async () => {
  const h = harness(); await h.controller.resume();
  h.controller.emit('CONFIRMED', h.controller.snapshot, { commandId });
  const original = h.controller.request, gate = defer(); let first = true;
  h.controller.request = async (path, options) => {
    if (path.includes('view=state') && first) { first = false; await gate.promise; throw Error('old_session_failure'); }
    return original(path, options);
  };
  const pending = h.controller.refresh(); h.controller.reset();
  assert.equal(h.controller.state, 'IDLE'); assert.equal(h.controller.detail, null);
  h.sessionScope = 'new-session'; await h.controller.refresh(); gate.resolve();
  assert.equal(await pending, h.controller.snapshot);
  assert.equal(h.controller.snapshot.catalogScope.sessionScope, 'new-session');
  assert.equal(h.controller.categoryError, null); assert.equal(h.controller.state, 'IDLE');
});

test('G106 verified activation fetches popular only and unchanged reopen reuses it', async () => {
  const h=harness(), fresh=h.project(new URLSearchParams('view=state'));
  h.controller.snapshot=fresh;await h.controller.resume(fresh);
  assert.equal(h.count('popular'),1);assert.equal(h.calls.some(p=>p.includes('view=state')),false);
  assert.equal(h.controller.snapshot.shops[0].buy.length,8);
  await h.controller.selectCategory('weapons');h.controller.detach();
  h.controller.snapshot=fresh;await h.controller.resume(fresh);
  assert.equal(h.controller.category,'popular');assert.equal(h.count('popular'),1);
  assert.equal(h.count('weapons'),1);assert.equal(h.controller.stateLoading,false);
});
test('G106 activation invalidates changed scope and does not publish a detached late response', async () => {
  const h=harness();await h.controller.resume();h.sessionScope='replacement';
  const fresh=h.project(new URLSearchParams('view=state')),gate=defer();h.gates.set('popular',gate);
  h.controller.snapshot=fresh;const activation=h.controller.resume(fresh);
  assert.equal(h.controller.cache.size,0);assert.equal(h.controller.stateLoading,true);
  h.controller.reset();gate.resolve();await activation;
  assert.equal(h.controller.snapshot,null);assert.equal(h.controller.cache.size,0);
});
test('a selected row from the previous category cannot submit after switching or cache reuse', async () => {
  const h=harness();await h.controller.resume();
  const oldShop=h.controller.snapshot.shops[0],oldRow=oldShop.buy[0];
  await h.controller.selectCategory('weapons');
  await assert.rejects(h.controller.submit(oldShop,oldRow,'BUY'),/MERCHANT_SELECTION_STALE/);
  await h.controller.selectCategory('popular');
  await assert.rejects(h.controller.submit(oldShop,oldRow,'BUY'),/MERCHANT_SELECTION_STALE/);
  assert.equal(h.payload,undefined);assert.equal(h.controller.pending,null);
});
