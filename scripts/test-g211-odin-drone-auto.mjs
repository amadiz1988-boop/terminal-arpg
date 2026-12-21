// G8L-211 城鎮自動探索（g211-town-auto）：純計算（odin-drone-auto.mjs 導演、odin-rail.mjs 滑軌、odin-drone.mjs 的自動幀與視角交還、烘焙的門洞）的規則。
// 規則表在 scripts/lib/odin-drone-auto-rules.mjs（同一張表殺 test-g211-odin-drone-auto-mutations.mjs 的變異體）。假時鐘：沒有瀏覽器、沒有牆鐘。
import test from 'node:test';
import { readFileSync } from 'node:fs';
import * as auto from '../ops/ro-stack/dashboard/odin-drone-auto.mjs';
import * as drone from '../ops/ro-stack/dashboard/odin-drone.mjs';
import * as rail from '../ops/ro-stack/dashboard/odin-rail.mjs';
import * as bake from './lib/odin-drone-auto-bake.mjs';
import { AUTO_RULES } from './lib/odin-drone-auto-rules.mjs';

const real = { auto, drone, rail, bake };
for (const [name, rule] of AUTO_RULES) void test(name, { timeout: 120000 }, () => rule(real));

void test('烘好的表：28 張城鎮地圖都在、都解得開、主體都有名字、清單的雜湊與檔案一致', async () => {
  const assert = (await import('node:assert/strict')).default, { createHash } = await import('node:crypto'), root = new URL('../public/ro/client/drone-bake/', import.meta.url);
  const { maps } = JSON.parse(readFileSync(new URL('manifest.json', root), 'utf8')); assert.equal(Object.keys(maps).length, 28);
  for (const [map, row] of Object.entries(maps)) { const text = readFileSync(new URL(row.file, root), 'utf8'), t = auto.decodeTable(JSON.parse(text)); assert.equal(createHash('sha256').update(text).digest('hex'), row.sha256, map); assert.ok(t.subjects.length >= 1 && t.subjects.every(s => s.label && Number.isFinite(s.x + s.y + s.z + s.R + s.H)), map); }
});
// 烘焙端的主體分類（scripts/lib/odin-drone-auto-bake.mjs classify；r4 工作單 1：只挑有意義的地標，民宅、樹、牆不當主體）
void test('B1 分類：民宅、樹、城牆／宮牆不是主體；噴水池、教堂、鐘樓、拱門、宮殿是重要度 3；市集棚 2', async () => {
  const { classify } = await import('./lib/odin-drone-auto-bake.mjs');
  const assert = (await import('node:assert/strict')).default;
  for (const n of ['민가01', '민가집2', '나무01', '뉴궁외벽', '성벽', '울타리3']) assert.equal(classify(n), null, n);
  for (const [n, kind] of [['분수', 'fountain'], ['대성당', 'church'], ['시계탑', 'clock'], ['다리입구', 'arch'], ['궁2', 'palace']]) assert.deepEqual([classify(n)?.kind, classify(n)?.tier], [kind, 3], n);
  assert.equal(classify('상점01').tier, 2);
});

// r5（中控 12/10：民宅仍被當主體）：只收「全城唯一的模型」且（體積前 3 大、至少民宅中位 2.5 倍，或名稱屬地標類）；重複 ≥ 2 次的房屋模型一律不收；
// 地標類同款最多 4 座（成對的鐘樓、三座城門），超過是街景小物。出處：r5 工作單第 1 點。
void test('B2 主體判定：民宅、重複房屋、唯一但不夠大的店不收；最大的 6 棟唯一大建物（town-auto；r5 是 3 棟）、地標（≤ 4 座）收；同款市集棚 ≥ 2 個不收；每個模型名都有收／不收理由', async () => {
  const { selectModels } = await import('./lib/odin-drone-auto-bake.mjs');
  const assert = (await import('node:assert/strict')).default;
  const at = (name, x, s, h) => ({ name, box: [x, 0, x + s, s, 0, h] }), inst = [];
  for (let k = 0; k < 6; k++) inst.push(at('민가01', k * 20, 10, 10)); // 民宅 1000
  inst.push(at('민가02', 200, 12, 10)); // 民宅 1440（中位 = 1440）
  inst.push(at('주점', 300, 15, 15), at('주점', 340, 15, 15)); // 酒館：重複 2 次（3375）
  inst.push(at('무기점', 400, 30, 20), at('기사단', 450, 28, 20), at('도구점', 500, 27, 20), at('직업소개소', 550, 26, 20)); // 唯一：18000、15680、14580、13520（第 4 名）
  inst.push(at('교역소', 600, 12, 12)); // 唯一但小：1728 < 1.8 × 1440（town-auto 門檻）
  inst.push(at('시계탑', 700, 5, 20), at('시계탑', 720, 5, 20), at('분수대', 740, 10, 8));
  for (let k = 0; k < 6; k++) inst.push(at('다리3', 800 + k * 20, 8, 8)); // 地標類但 6 座
  inst.push(at('상점01', 950, 5, 4), at('상점01', 960, 5, 4), at('천막', 980, 6, 4)); // 市集棚：同款 2 個不收（r5）、唯一的收
  // 已有 6 個以上主體，不觸發「太少由大到小補」
  const r = selectModels({ inst }, { cellG: () => 0 }), v = Object.fromEntries(r.table.map(t => [t.name, t.verdict]));
  assert.deepEqual(v, { 민가01: '不收', 민가02: '不收', 주점: '不收', 무기점: '收', 기사단: '收', 도구점: '收', 직업소개소: '收', 교역소: '不收', 시계탑: '收', 분수대: '收', 다리3: '不收', 상점01: '不收', 천막: '收' });
  assert.equal(r.houseMed, 1440);
  assert.ok(r.table.every(t => t.why && t.why.length > 1), '每個模型名都要有理由');
  assert.deepEqual([...new Set(r.picks.map(p => p.inst.name))].sort((a, b) => a.localeCompare(b)), ['기사단', '도구점', '무기점', '분수대', '시계탑', '직업소개소', '천막'].sort((a, b) => a.localeCompare(b)));
});
