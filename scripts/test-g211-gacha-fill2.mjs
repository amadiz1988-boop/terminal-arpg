// G8L-211 gacha-fill2: the 147 second-batch costumes are present in the tracked Web indexes with Chinese names and
// recorded private icons, and the 2623 earlier pool IDs (v2 = first batch included) are untouched. Reads tracked
// files only (no private bytes). Machine/tier membership and the 24x24 icon bytes need the private pools/icons:
// scripts/test-g211-gacha-fill2-private.mjs.
import assert from 'node:assert/strict';
import fs from 'node:fs';
import { test } from 'node:test';
import { readPool } from './generate-gacha-costume-index.mjs';
import { readNames } from './apply-gacha-costume-names.mjs';
import { resolveItemAsset, resolveEquipmentAsset } from '../ops/ro-stack/ro-asset-resolver.mjs';

const read = (file) => fs.readFileSync(new URL('../' + file, import.meta.url), 'utf8');
const fill = JSON.parse(read('scripts/fixtures/g211-gacha-fill2.json'));
// The intentionally invisible 6 sit on top of this batch (own commit, own test): scripts/test-g211-gacha-fill2-invisible.mjs.
const invisible = new Set(JSON.parse(read('scripts/fixtures/g211-gacha-fill2-invisible.json')).items.map((r) => r[0]));
// D31 (DECISIONS 11/03 換裝全池名稱覆核 r6 使用者裁定): names are read from the r6 name table; the 63 duplicate-look items left the pool (items stay in the indexes).
const table = readNames(read('docs/ro-asset-index/gacha-costume-names-r6.tsv'));
const removed = new Set(JSON.parse(read('scripts/fixtures/g211-wardrobe-names-r6.json')).removed.map((r) => r[0]));
const record = JSON.parse(read('docs/project-control/world-tree-gacha-v1-private-assets.json'));
const pool = new Map(readPool(read('docs/ro-asset-index/gacha-costume-pool.tsv')));
const equipment = new Map(JSON.parse(read('docs/ro-asset-index/equipment.json')).entries.map((e) => [e.itemId, e]));
const items = new Map(JSON.parse(read('docs/ro-asset-index/items.json')).entries.map((e) => [e.itemId, e]));
const icons = new Map(record.files.map((f) => [f.path, f]));
const slotOf = { head_top_a: ['Costume_Head_Top'], head_top_b: ['Costume_Head_Top'], head_mid: ['Costume_Head_Mid'],
  head_low: ['Costume_Head_Low'], garment: ['Costume_Garment'] };
const counts = (rows) => Object.fromEntries([...rows.reduce((m, r) => m.set(r, (m.get(r) ?? 0) + 1), new Map())].sort());

test('fixture is the audited 147: per-machine/tier and shared counts', () => {
  assert.equal(fill.poolVersion, 'g8l125-pools-v3');
  assert.equal(fill.items.length, 147);
  assert.equal(new Set(fill.items.map((r) => r[0])).size, 147);
  assert.deepEqual(counts(fill.items.map((r) => r[2])),
    { garment: 7, head_low: 45, head_mid: 31, head_top_a: 29, head_top_b: 32, multi: 2, shared: 1 });
  assert.deepEqual(counts(fill.items.filter((r) => r[2] !== 'shared').map((r) => `${r[2]}:${r[3]}`)),
    { 'garment:D': 1, 'garment:E': 6, 'head_low:D': 3, 'head_low:E': 42, 'head_mid:E': 31,
      'head_top_a:E': 29, 'head_top_b:E': 32, 'multi:E': 2 });
  assert.deepEqual(fill.items.filter((r) => r[2] === 'shared'), [[400434, '(服飾)失落的墮天使', 'shared', 'C', 20]]);
});

test('the 2623 earlier pool IDs are all still listed, and the table is exactly old + new', () => {
  assert.equal(fill.previousIds.length, 2623);
  for (const id of fill.previousIds) assert.equal(pool.has(id), !removed.has(id), `pool membership of ${id}`);
  assert.equal(pool.size, 2770 + invisible.size - removed.size);
  assert.deepEqual([...pool.keys()].filter((id) => !invisible.has(id)).sort((a, b) => a - b),
    [...fill.previousIds, ...fill.items.map((r) => r[0])].filter((id) => !removed.has(id)).sort((a, b) => a - b));
});

test('each new item has a Chinese, non-English name in the pool table, items.json and equipment.json', () => {
  for (const [id] of fill.items) {
    const name = table.get(id);
    assert.match(name, /\p{Script=Han}/u, `${id} has no Han characters`);
    assert.doesNotMatch(name, /[A-Za-z]/, `${id} name contains English: ${name}`);
    if (!removed.has(id)) assert.equal(pool.get(id), name, `pool name ${id}`);
    else assert.ok(!pool.has(id), `removed ${id} still in the pool`);
    for (const entry of [equipment.get(id), items.get(id)]) {
      assert.ok(entry, `index entry ${id}`);
      assert.equal(entry.zhHantName, name);
      assert.equal(entry.canonicalZhHant, name);
      assert.equal(entry.costume, true);
    }
    assert.equal(resolveItemAsset(id)?.entry?.zhHantName ?? resolveItemAsset(id)?.zhHantName, name);
    assert.ok(resolveEquipmentAsset(id), `equipment route ${id}`);
  }
});

test('each new item points at a recorded private icon and a slot matching its machine', () => {
  for (const [id, , machine] of fill.items) {
    const entry = equipment.get(id);
    const recorded = icons.get(`gods/item-icons/${id}.png`);
    assert.ok(recorded, `icon not recorded ${id}`);
    assert.equal(entry.icon.webPath, `/api/gacha/assets/gods/item-icons/${id}.png`);
    assert.equal(entry.icon.webSha256, recorded.sha256);
    assert.equal(entry.icon.bytes, recorded.bytes);
    if (slotOf[machine]) assert.deepEqual(entry.equipLocations, slotOf[machine], `slot of ${id} (${machine})`);
    else if (machine === 'multi') assert.ok(entry.equipLocations.length >= 2, `multi slots ${id}`);
  }
});
