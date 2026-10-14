import test from 'node:test';
import assert from 'node:assert/strict';
import { MERCHANT_CATEGORIES, projectMerchantCategory, merchantSessionScope } from '../ops/ro-stack/merchant-category-projection.mjs';

import { mapping, categoryFixture } from './fixtures/merchant-category.mjs';
const options = query => ({ accountId: 2000163, sessionScope: 'test-session', params: new URLSearchParams(query) });
test('348 Native offers yield exactly popular8, ten G8L-28 counts and state-only zero BUY', () => {
  const native = categoryFixture(), before = structuredClone(native);
  const result = projectMerchantCategory(native, options(''));
  assert.equal(result.shops[0].buy.length, 8);
  assert.deepEqual(result.categories.map(c => c.label), ['熱門補給','消耗／恢復','彈藥／投射物','武器','防具／裝備',
    '技能／職業用品','食物／料理／材料','寵物用品','雜貨／生活／收藏','全部商品']);
  assert.deepEqual(result.categories.map(c => c.count), [8,15,10,106,73,25,27,29,55,348]);
  assert.equal(result.shops[0].displayName, 'Donald J. Trump');
  assert.equal(projectMerchantCategory(native, options('view=state')).shops[0].buy.length, 0);
  for (const c of MERCHANT_CATEGORIES) {
    const selected = projectMerchantCategory(native, options(`category=${c.id}`));
    assert.equal(selected.shops[0].buy.length, result.categories.find(row => row.id === c.id).count);
    assert.ok(selected.shops[0].buy.every(row => c.id === 'all' || mapping.items[row.itemId] === c.id));
    assert.ok(selected.shops[0].buy.every(row => native.shops[0].buy.some(offer => offer.itemId === row.itemId && offer.unitPrice === row.unitPrice)));
  }
  assert.deepEqual(native, before, 'internal Native admission retains the untouched full catalog');
});
test('every item belongs to exactly one assignable category and appears once under 全部商品', () => {
  const ids = new Set(MERCHANT_CATEGORIES.map(c => c.id));
  assert.equal(MERCHANT_CATEGORIES.length, 10);
  assert.ok(Object.values(mapping.items).every(id => ids.has(id) && id !== 'all'));
  const native = categoryFixture();
  native.shops[0].buy.push({ ...native.shops[0].buy[0], unitPrice: 1 });
  const all = projectMerchantCategory(native, options('category=all')).shops[0].buy;
  assert.equal(all.length, new Set(all.map(row => row.itemId)).size);
  assert.equal(all.find(row => row.itemId === native.shops[0].buy[0].itemId).unitPrice, native.shops[0].buy[0].unitPrice);
  const placed = MERCHANT_CATEGORIES.filter(c => c.id !== 'all')
    .flatMap(c => projectMerchantCategory(native, options(`category=${c.id}`)).shops[0].buy.map(row => row.itemId));
  assert.deepEqual([...placed].sort((a, b) => a - b), all.map(row => row.itemId));
});
test('empty categories report zero while 全部商品 still lists the remaining offers', () => {
  const native = categoryFixture();
  native.shops[0].buy = native.shops[0].buy.filter(row => mapping.items[row.itemId] !== 'pets');
  const result = projectMerchantCategory(native, options('category=all'));
  assert.equal(result.categories.find(c => c.id === 'pets').count, 0);
  assert.equal(result.shops[0].buy.length, 348 - 29);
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
test('unknown/duplicate selector, wrong NPC/map and missing classification fail closed', () => {
  for (const query of ['category=unknown', 'view=all', 'view=state&category=popular',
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

test('visible names and icon content invalidate cache; unrelated index timestamps do not', () => {
  let name='admitted item', iconHash='a'.repeat(64), indexVersion='first';
  const opts={...options('category=popular'),resolveMetadata:id=>({name,version:indexVersion,
    asset:{webPath:`/ro/items/${id}.png`,outputSha256:iconHash}})};
  const source=categoryFixture(), first=projectMerchantCategory(source,opts);
  assert.equal(first.shops[0].buy.length,8);assert.equal(first.shops[0].buy[0].name,name);
  indexVersion='updated-mtime';assert.equal(projectMerchantCategory(source,opts).contentVersion,first.contentVersion);
  name='changed admitted name';assert.notEqual(projectMerchantCategory(source,opts).contentVersion,first.contentVersion);
  name='admitted item';iconHash='b'.repeat(64);assert.notEqual(projectMerchantCategory(source,opts).contentVersion,first.contentVersion);
  const state=projectMerchantCategory(source,{...opts,params:new URLSearchParams('view=state')});
  assert.equal(state.shops[0].buy.length,0);assert.equal(JSON.stringify(state).includes(name),false);
});

test('accepted index webSha256 invalidates contentVersion at an unchanged icon URL', () => {
  const native=categoryFixture();
  const projected=hash=>projectMerchantCategory(native,{...options(''),resolveMetadata:id=>({
    name:'item '+id,asset:{webPath:'/ro/client/items/stable.png',webSha256:hash}})});
  assert.notEqual(projected('a'.repeat(64)).contentVersion,projected('b'.repeat(64)).contentVersion);
});
