import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import { decodePng, diagnoseMerchantCatalog } from './diagnose-merchant-catalog.mjs';

const png = await readFile(new URL('../public/ro/client/items/Red_Potion.png', import.meta.url));
assert.deepEqual([decodePng(png).width, decodePng(png).height], [24, 24]);
assert.throws(() => decodePng(Buffer.from('not an image')), /NOT_PNG/);

const item = (itemId, category = '熱門補給') => ({ itemId, category, classificationRule: 'source_rule',
  basePrice: 50, admittedSources: [{ CLASSIFICATION: 'SOURCE_CONFIRMED_CANDIDATE' }] });
const catalog = { sourceSha: 'test', categoryOrder: ['熱門補給', '武器', '全部商品'], items: [item(501), item(502, '武器')] };
const merchant = { charId: 150105, map: 'g8l_hub', revision: 3, available: true, consistent: true,
  shops: [{ buy: [{ itemId: 501, unitPrice: 50 }, { itemId: 502, unitPrice: 100 }] }] };
const asset = (itemId) => ({ itemId, zhHantName: '測試名稱', translationStatus: 'verified-zh-hant',
  assetStatus: 'ready', icon: { webPath: '/ro/client/items/test.png' } });
const assets = { indexes: { items: [asset(501), asset(502)] } };
const inspect = async () => ({ status: 'READY', file: true, decoded: true });
const pass = await diagnoseMerchantCatalog({ catalog, merchant, assets, expected: 2, inspect });
assert.equal(pass.result, 'PASS');
assert.equal(pass.summary.CATEGORY_RESOLVED, 2);
assert.equal(pass.summary.ICON_RESOLVED, 2);
assert.deepEqual(pass.summary.MISSING, []);

const changed = { ...merchant, shops: [{ buy: [{ itemId: 501, unitPrice: 50 },
  { itemId: 501, unitPrice: 50 }, { itemId: 999, unitPrice: 5 }] }] };
const fail = await diagnoseMerchantCatalog({ catalog, merchant: changed, assets,
  expected: 2, inspect: async () => ({ status: 'ICON_INDEX_MISSING', file: false, decoded: false }) });
assert.equal(fail.result, 'FAIL');
assert.deepEqual(fail.summary.MISSING, [502]);
assert.deepEqual(fail.summary.EXTRA, [999]);
assert.deepEqual(fail.summary.DUPLICATE, [501]);
assert.equal(fail.summary.ICON_RESOLVED, 0);
console.log('MERCHANT_CATALOG_DIAGNOSTIC_TEST_PASS checks=11');
