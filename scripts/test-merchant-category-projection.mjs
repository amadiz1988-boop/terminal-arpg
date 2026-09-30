import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { MERCHANT_CATEGORIES, projectMerchantCategory, merchantSessionScope } from '../ops/ro-stack/merchant-category-projection.mjs';

const mapping = JSON.parse(readFileSync(new URL('../ops/ro-stack/merchant-category-map.json', import.meta.url)));
export function categoryFixture() {
  return { charId: 150105, map: 'g8l_hub', revision: 20, inventoryGeneration: 10,
    zeny: 1000, inventory: [], consistent: true, available: true,
    shops: [{ npcName: 'G8L_HubMerchant', targetMap: 'g8l_hub', shopType: 'NORMAL_ZENY',
      buy: Object.keys(mapping.items).map(Number).map(itemId => ({ itemId, unitPrice: itemId, maxQuantityPerCommand: 30000 })),
      sell: [] }] };
}
const options = query => ({ accountId: 2000163, sessionScope: 'test-session', params: new URLSearchParams(query) });
test('348 Native offers yield exactly popular8, nine counts and state-only zero BUY', () => {
  const native = categoryFixture(), before = structuredClone(native);
  const result = projectMerchantCategory(native, options(''));
  assert.equal(result.shops[0].buy.length, 8);
  assert.deepEqual(result.categories.map(c => c.count), [8,15,10,106,73,25,27,29,55]);
  assert.equal(JSON.stringify(result).includes('全部商品'), false);
  assert.equal(projectMerchantCategory(native, options('view=state')).shops[0].buy.length, 0);
  for (const c of MERCHANT_CATEGORIES) {
    const selected = projectMerchantCategory(native, options(`category=${c.id}`));
    assert.equal(selected.shops[0].buy.length, result.categories.find(row => row.id === c.id).count);
    assert.ok(selected.shops[0].buy.every(row => mapping.items[row.itemId] === c.id));
    assert.ok(selected.shops[0].buy.every(row => native.shops[0].buy.some(offer => offer.itemId === row.itemId && offer.unitPrice === row.unitPrice)));
  }
  assert.deepEqual(native, before, 'internal Native admission retains the untouched full catalog');
});
test('content hash survives export revision, clock, Zeny, inventory and row order changes', () => {
  const native = categoryFixture(), expected = projectMerchantCategory(native, options('')).contentVersion;
  const changed = structuredClone(native);
  Object.assign(changed, { revision: 21, updated_at: 'tomorrow', zeny: 999, inventoryGeneration: 11, inventory: [{ itemId: 501 }] });
  changed.shops[0].sell = [{ inventoryIndex: 1, inventoryGeneration: 11, itemId: 501, amount: 3, unitPrice: 2 }];
  changed.shops[0].buy.reverse();
  assert.equal(projectMerchantCategory(changed, options('category=weapons')).contentVersion, expected);
});
test('content hash changes with Native BUY price, quantity, offer, display and shop content', () => {
  const native = categoryFixture(), expected = projectMerchantCategory(native, options('')).contentVersion;
  for (const change of [n => n.shops[0].buy[0].unitPrice++, n => n.shops[0].buy[0].maxQuantityPerCommand--,
    n => n.shops[0].buy.pop(), n => n.shops[0].buy[0].displayItemId = 502,
    n => n.shops[0].displayName = 'changed']) {
    const n = structuredClone(native); change(n);
    assert.notEqual(projectMerchantCategory(n, options('')).contentVersion, expected);
  }
});
test('unknown/all/duplicate selector, wrong NPC/map and missing classification fail closed', () => {
  for (const query of ['category=all', 'category=unknown', 'view=all', 'view=state&category=popular',
    'category=popular&category=weapons', 'npcName=bad', 'targetMap=prontera'])
    assert.throws(() => projectMerchantCategory(categoryFixture(), options(query)), /MERCHANT_CATEGORY_INVALID|MERCHANT_SHOP_SCOPE_MISMATCH/);
  const n = categoryFixture(); n.shops[0].buy.push({ itemId: 999999, unitPrice: 1, maxQuantityPerCommand: 1 });
  assert.throws(() => projectMerchantCategory(n, options('')), /MERCHANT_CATEGORY_MAPPING_MISSING/);
  n.shops.push({ ...n.shops[0], npcName: 'second' });
  assert.throws(() => projectMerchantCategory(n, options('')), /MERCHANT_SHOP_SCOPE_MISMATCH/);
});
test('unavailable snapshots never expose BUY, cache scope or stale category content', () => {
  for (const flag of ['available', 'consistent']) {
    const n = categoryFixture(); n[flag] = false;
    assert.deepEqual(projectMerchantCategory(n, options('')).shops, []);
    assert.equal(projectMerchantCategory(n, options('')).catalogScope, null);
  }
});
test('opaque session scope is stable per token and isolated across login sessions', () => {
  assert.equal(merchantSessionScope('a'), merchantSessionScope('a'));
  assert.notEqual(merchantSessionScope('a'), merchantSessionScope('b'));
  assert.match(merchantSessionScope('a'), /^[a-f0-9]{64}$/);
  assert.throws(() => merchantSessionScope(''), /login_required/);
});
