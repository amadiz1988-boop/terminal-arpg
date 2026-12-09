// G8L-211 空拍機自動探索第 1 包：純計算（ops/ro-stack/dashboard/odin-drone-auto.mjs）＋odin-drone.mjs 接手／交還的規則（g211-drone-auto PLAN r3 §5、§6，r4 工作單 1～4）。
// 規則表在 scripts/lib/odin-drone-auto-rules.mjs（同一張表殺 test-g211-odin-drone-auto-mutations.mjs 的變異體）。純邏輯、假時鐘：沒有瀏覽器、沒有牆鐘。
import test from 'node:test';
import * as auto from '../ops/ro-stack/dashboard/odin-drone-auto.mjs';
import * as drone from '../ops/ro-stack/dashboard/odin-drone.mjs';
import { AUTO_RULES, droneAutoRules } from './lib/odin-drone-auto-rules.mjs';

for (const [name, rule] of AUTO_RULES) void test(name, () => rule(auto));
for (const [name, rule] of droneAutoRules(auto)) void test(name, () => rule(drone));

// 烘焙端的主體分類（scripts/lib/odin-drone-auto-bake.mjs classify；r4 工作單 1：只挑有意義的地標，民宅、樹、牆不當主體）
void test('B1 分類：民宅、樹、城牆／宮牆不是主體；噴水池、教堂、鐘樓、拱門、宮殿是重要度 3；市集棚 2', async () => {
  const { classify } = await import('./lib/odin-drone-auto-bake.mjs');
  const assert = (await import('node:assert/strict')).default;
  for (const n of ['민가01', '민가집2', '나무01', '뉴궁외벽', '성벽', '울타리3']) assert.equal(classify(n), null, n);
  for (const [n, kind] of [['분수', 'fountain'], ['대성당', 'church'], ['시계탑', 'clock'], ['다리입구', 'arch'], ['궁2', 'palace']]) assert.deepEqual([classify(n)?.kind, classify(n)?.tier], [kind, 3], n);
  assert.equal(classify('상점01').tier, 2);
});
