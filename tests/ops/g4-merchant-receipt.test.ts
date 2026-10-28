import {afterEach, expect, it, vi} from 'vitest';
import {createRequire} from 'node:module';
import {readFileSync} from 'node:fs';
import vm from 'node:vm';

const require = createRequire(import.meta.url);
const {MerchantController} = require('../../ops/ro-stack/dashboard/merchant-ui.mjs');
const {parseMerchantReceipt} = require('../../ops/ro-stack/dashboard/merchant-contract.mjs');
const dashboard = new URL('../../ops/ro-stack/dashboard/', import.meta.url);
const commandId = '123e4567-e89b-42d3-a456-426614174000';
const controllers: {detach: () => void}[] = [];
afterEach(() => {for (const controller of controllers.splice(0)) controller.detach(); vi.unstubAllGlobals();});
function deferred() {
  let resolve!: (value: unknown) => void;
  const promise = new Promise(r => {resolve = r;});
  return {promise, resolve};
}
function fixture(operation = 'BUY') {
  const context = vm.createContext({AbortController, setTimeout, clearTimeout});
  vm.runInContext(readFileSync(new URL('command-tracking.js', dashboard), 'utf8'), context);
  vm.runInContext(readFileSync(new URL('state-delta.js', dashboard), 'utf8'), context);
  vi.stubGlobal('CommandTracking', context.CommandTracking);
  const bus = context.StateDelta.createCommandBus();
  const shop = {npcName: 'ToolDealer', targetMap: 'prontera', shopType: 'NORMAL_ZENY',
    buy: [{itemId: 501, unitPrice: 50, maxQuantityPerCommand: 30000}],
    sell: [{inventoryIndex: 4, inventoryGeneration: 10, itemId: 501, amount: 2, unitPrice: 25}]};
  const snapshot = {charId: 7, revision: 20, inventoryGeneration: 10, zeny: 1000,
    map: 'prontera', available: true, consistent: true,
    inventory: [{inventoryIndex: 4, inventoryGeneration: 10, itemId: 501, amount: 2}],
    shops: [shop]};
  const receipt = {commandId, npcName: 'ToolDealer', targetMap: 'prontera', operation,
    itemId: 501, inventoryIndex: operation === 'SELL' ? 4 : -1, quantity: 1,
    unitPrice: operation === 'SELL' ? 25 : 50, totalAmount: operation === 'SELL' ? 25 : 50,
    zenyBefore: 1000, zenyAfter: operation === 'SELL' ? 1025 : 950,
    inventoryGenerationBefore: 10, inventoryGenerationAfter: 11, resultingRevision: 21, status: 'CONFIRMED'};
  const row = {commandId, charId: 7, action: operation === 'SELL' ? 'service_shop_sell' : 'service_shop_buy', status: 'CONFIRMED', receipt};
  const saved = new Map<string, string>(), requests: string[] = [], events: string[] = [];
  const post = deferred();
  const controller = new MerchantController({results: bus, newId: () => commandId,
    storage: {getItem: (key: string) => saved.get(key) ?? null,
      setItem: (key: string, value: string) => saved.set(key, value), removeItem: (key: string) => saved.delete(key)},
    update: (state: string) => events.push(state),
    request: async (path: string, options?: {method?: string}) => {
      requests.push(path);
      if (options?.method === 'POST') return post.promise;
      if (path === '/api/merchant?view=state') return snapshot;
      return {command: row};
    }});
  controller.snapshot = snapshot;
  controllers.push(controller);
  const nativeInventory = (gen: number, revision: number, amount: number, charId = 7) => context.StateDelta.project(
    {rev: revision, zeny: 1000 + (gen - 10) * 25, inv: {gen, d: amount ? [{i: 4, id: 501, n: amount}] : []}},
    charId, null, true, 'merchant-native');
  return {controller, shop, snapshot, receipt, row, bus, saved, requests, events, post, nativeInventory};
}

// Independent authority: prompt Q20 / agents-connection.md rules 2, 8, 11;
// rAthena clif_npc_buy_result and roBrowser Store.onBuyResult finish on the receipt.
it.each(['BUY', 'SELL'])('Q20 %s: pushed receipt finishes while POST and stale projection are not completion prerequisites', async operation => {
  const h = fixture(operation), {controller} = h;
  expect(parseMerchantReceipt(h.receipt)).not.toBeNull();
  const work = controller.submit(h.shop, operation === 'SELL' ? h.shop.sell[0] : h.shop.buy[0], operation);
  expect(controller.busy).toBe(true);
  expect(h.events).toContain('SUBMITTING');
  expect(await controller.submit(h.shop, h.shop.buy[0], 'BUY')).toBe(false);
  h.bus.deliver({command: h.row});
  await work;
  expect(controller.state).toBe('CONFIRMED');
  expect(controller.busy).toBe(false);
  expect(controller.pending).toBeNull();
  expect(h.saved.has('merchant-pending-7')).toBe(false);
  expect(controller.detail).toEqual(h.receipt);
  expect(controller.snapshot.zeny).toBe(h.receipt.zenyAfter);
  expect(controller.snapshot.revision).toBe(21);
  expect(controller.snapshot.inventoryGeneration).toBe(11);
  expect(controller.snapshot.inventory).toEqual(h.snapshot.inventory); // no invented inventory delta
  expect(h.requests).toEqual(['/api/ro/agents/7/ownership/commands']);
  await controller.checkResult();
  expect(h.requests).toHaveLength(1);
  h.post.resolve({command: {...h.row, status: 'QUEUED'}});
});

const required = ['status', 'commandId', 'operation', 'npcName', 'targetMap', 'itemId', 'quantity',
  'inventoryIndex', 'unitPrice', 'totalAmount', 'zenyBefore', 'zenyAfter',
  'inventoryGenerationBefore', 'inventoryGenerationAfter', 'resultingRevision'];
it.each(['absent', ...required])('Q20 malformed receipt (%s) keeps pending and never invents success', async field => {
  const h = fixture();
  h.controller.results = null;
  const receipt: Record<string, unknown> = {...h.receipt};
  delete receipt[field];
  h.post.resolve({command: {...h.row, receipt: field === 'absent' ? null : receipt}});
  await h.controller.submit(h.shop, h.shop.buy[0], 'BUY');
  expect(h.controller.state).toBe('UNCERTAIN');
  expect(h.controller.pending.commandId).toBe(commandId);
  expect(h.saved.has('merchant-pending-7')).toBe(true);
  expect(h.controller.snapshot.zeny).toBe(1000);
  expect(h.requests).toEqual(['/api/ro/agents/7/ownership/commands']);
});

it.each(['receiptId', 'operation', 'commandId', 'action'])('Q20 mismatched %s cannot confirm the pending trade', async field => {
  const h = fixture();
  h.controller.results = null;
  const row = {...h.row, receipt: {...h.receipt}};
  if (field === 'receiptId') row.receipt.commandId = '00000000-0000-4000-8000-000000000007';
  if (field === 'operation') row.receipt.operation = 'SELL';
  if (field === 'commandId') row.commandId = '00000000-0000-4000-8000-000000000007';
  if (field === 'action') row.action = 'service_shop_sell';
  h.post.resolve({command: row});
  await h.controller.submit(h.shop, h.shop.buy[0], 'BUY');
  expect(h.controller.state).toBe('UNCERTAIN');
  expect(h.controller.pending.commandId).toBe(commandId);
  expect(h.saved.has('merchant-pending-7')).toBe(true);
  expect(h.requests).toHaveLength(1);
});

it('Q20 delayed receipt completes without overwriting newer Native values or cached categories', async () => {
  const h = fixture();
  const work = h.controller.submit(h.shop, h.shop.buy[0], 'BUY');
  const newer = {...h.snapshot, revision: 30, zeny: 2500, inventoryGeneration: 20};
  h.controller.snapshot = newer;
  h.controller.category = 'weapons';
  h.controller.cache.set('fixture:weapons', h.shop.buy);
  h.bus.deliver({command: h.row});
  await work;
  expect(h.controller.state).toBe('CONFIRMED');
  expect(h.controller.snapshot).toBe(newer);
  expect(h.controller.category).toBe('weapons');
  expect(h.controller.cache.get('fixture:weapons')).toBe(h.shop.buy);
  expect(h.requests).toHaveLength(1);
  expect(h.controller.pending).toBeNull();
  h.post.resolve({command: {...h.row, status: 'QUEUED'}});
});

it.each([false, true])('Q20 two consecutive SELLs use Native inventory pushes, not GET (inventory first=%s)', async inventoryFirst => {
  const h = fixture('SELL');
  const first = h.controller.submit(h.shop, h.shop.sell[0], 'SELL');
  if (inventoryFirst) expect(h.controller.applyInventory(h.nativeInventory(11, 21, 1))).toBe(true);
  h.bus.deliver({command: h.row});
  await first;
  expect(h.controller.state).toBe('CONFIRMED');
  if (!inventoryFirst) expect(h.controller.applyInventory(h.nativeInventory(11, 21, 1))).toBe(true);
  const nextId = '00000000-0000-4000-8000-000000000008';
  h.controller.newId = () => nextId;
  const shop = h.controller.snapshot.shops[0];
  expect(shop.sell[0].amount).toBe(1);
  expect(shop.sell[0].inventoryGeneration).toBe(11);
  const second = h.controller.submit(shop, shop.sell[0], 'SELL');
  h.bus.deliver({command: {...h.row, commandId: nextId, receipt: {...h.receipt, commandId: nextId,
    zenyBefore: 1025, zenyAfter: 1050, inventoryGenerationBefore: 11, inventoryGenerationAfter: 12, resultingRevision: 22}}});
  await second;
  expect(h.controller.state).toBe('CONFIRMED');
  expect(h.controller.pending).toBeNull();
  expect(h.controller.applyInventory(h.nativeInventory(12, 22, 0))).toBe(true);
  expect(h.controller.snapshot.inventory).toEqual([]);
  expect(h.controller.snapshot.shops[0].sell).toEqual([]);
  expect(h.controller.snapshot.zeny).toBe(1050);
  expect(h.requests).toEqual(['/api/ro/agents/7/ownership/commands', '/api/ro/agents/7/ownership/commands']);
  h.post.resolve({command: {...h.row, status: 'QUEUED'}});
});

it.each(['character', 'generation', 'revision', 'mixed rows', 'missing inventory'])('Q20 rejects %s inventory pushes without changing the confirmed trade', async kind => {
  const h = fixture('SELL');
  const work = h.controller.submit(h.shop, h.shop.sell[0], 'SELL');
  h.bus.deliver({command: h.row}); await work;
  const before = h.controller.snapshot, events = h.events.length;
  const state = h.nativeInventory(11, 21, 1);
  if (kind === 'character') state.character.charId = 8;
  if (kind === 'generation') {state.inventoryGeneration = 10; state.inventory[0].inventoryGeneration = 10;}
  if (kind === 'revision') state.automationNative.revision = 20;
  if (kind === 'mixed rows') state.inventory[0].inventoryGeneration = 10;
  if (kind === 'missing inventory') delete state.inventory;
  expect(h.controller.applyInventory(state)).toBe(false);
  expect(h.controller.snapshot).toBe(before);
  expect(h.events).toHaveLength(events);
  expect(h.controller.state).toBe('CONFIRMED');
  expect(h.controller.detail).toEqual(h.receipt);
  expect(h.controller.pending).toBeNull();
  expect(h.requests).toHaveLength(1);
  h.post.resolve({command: {...h.row, status: 'QUEUED'}});
});

it('Q20 inventory pushes update amounts but never transfer a Native quote to a different item or slot', () => {
  const h = fixture('SELL');
  h.controller.emit('CONFIRMED', h.snapshot, h.receipt);
  const state = h.nativeInventory(11, 21, 1);
  state.inventory.push({...state.inventory[0], inventoryIndex: 5, amount: 7});
  expect(h.controller.applyInventory(state)).toBe(true);
  expect(h.controller.snapshot.shops[0].sell).toEqual([
    {...h.shop.sell[0], inventoryGeneration: 11, amount: 1},
  ]);
  const replacement = h.nativeInventory(12, 22, 1);
  replacement.inventory[0].itemId = 502;
  expect(h.controller.applyInventory(replacement)).toBe(true);
  expect(h.controller.snapshot.inventory[0].itemId).toBe(502);
  expect(h.controller.snapshot.shops[0].sell).toEqual([]);
  expect(h.controller.state).toBe('CONFIRMED');
  expect(h.controller.detail).toBe(h.receipt);
  expect(h.requests).toEqual([]);
});

it('Q20 detach discards a late receipt without clearing the stored unresolved identity', async () => {
  const h = fixture();
  const work = h.controller.submit(h.shop, h.shop.buy[0], 'BUY');
  h.controller.detach();
  h.bus.deliver({command: h.row});
  await work;
  expect(h.events).not.toContain('CONFIRMED');
  expect(h.saved.has('merchant-pending-7')).toBe(true);
  expect(h.requests).toHaveLength(1);
  h.post.resolve({command: {...h.row, status: 'QUEUED'}});
});
