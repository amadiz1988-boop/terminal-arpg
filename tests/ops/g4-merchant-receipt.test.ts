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
  return {controller, shop, snapshot, receipt, row, bus, saved, requests, events, post};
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
