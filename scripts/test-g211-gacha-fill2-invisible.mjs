// G8L-211 gacha-fill2, intentionally invisible 6 (user approved; still its own last commit so it can be reverted whole):
// 19602 19603 19604 20506 20531 31292 are in the pool table, items.json and equipment.json with Chinese names and
// recorded private icons. Reads tracked files only; machine/tier and icon bytes: test-g211-gacha-fill2-invisible-private.mjs.
import assert from 'node:assert/strict';
import fs from 'node:fs';
import { test } from 'node:test';
import { readPool } from './generate-gacha-costume-index.mjs';
import { readNames } from './apply-gacha-costume-names.mjs';
import { resolveItemAsset, resolveEquipmentAsset } from '../ops/ro-stack/ro-asset-resolver.mjs';

const read = (file) => fs.readFileSync(new URL('../' + file, import.meta.url), 'utf8');
const fill = JSON.parse(read('scripts/fixtures/g211-gacha-fill2-invisible.json'));
const batch = JSON.parse(read('scripts/fixtures/g211-gacha-fill2.json'));
// D31 (DECISIONS 11/03 換裝全池名稱覆核 r6 使用者裁定): names are read from the r6 name table; the 63 duplicate-look items left the pool (items stay in the indexes).
const table = readNames(read('docs/ro-asset-index/gacha-costume-names-r6.tsv'));
const removed = new Set(JSON.parse(read('scripts/fixtures/g211-wardrobe-names-r6.json')).removed.map((r) => r[0]));
const record = JSON.parse(read('docs/project-control/world-tree-gacha-v1-private-assets.json'));
const pool = new Map(readPool(read('docs/ro-asset-index/gacha-costume-pool.tsv')));
const equipment = new Map(JSON.parse(read('docs/ro-asset-index/equipment.json')).entries.map((e) => [e.itemId, e]));
const items = new Map(JSON.parse(read('docs/ro-asset-index/items.json')).entries.map((e) => [e.itemId, e]));
const icons = new Map(record.files.map((f) => [f.path, f]));
const slotOf = { head_top_b: ['Costume_Head_Top'], head_mid: ['Costume_Head_Mid'], head_low: ['Costume_Head_Low'], garment: ['Costume_Garment'] };

test('fixture is exactly the six invisible items at E tier of their machine', () => {
  assert.equal(fill.poolVersion, 'g8l125-pools-v3');
  assert.deepEqual(fill.items.map((r) => [r[0], r[2], r[3]]),
    [[19602, 'head_top_b', 'E'], [19603, 'head_mid', 'E'], [19604, 'head_low', 'E'], [20506, 'garment', 'E'], [20531, 'garment', 'E'], [31292, 'head_low', 'E']]);
  for (const [id] of fill.items) assert.ok(!batch.items.some((r) => r[0] === id), `${id} is not part of the 163`);
});

test('the pool table is the 163-batch table plus exactly these six', () => {
  assert.equal(pool.size, 2770 + 6 - removed.size);
  for (const [id] of fill.items) assert.equal(pool.get(id), table.get(id), `pool name ${id}`);
});

test('each has a Chinese name in pool table, items.json and equipment.json and a recorded private icon', () => {
  for (const [id, , machine] of fill.items) {
    const name = table.get(id);
    assert.match(name, /\p{Script=Han}/u);
    assert.doesNotMatch(name, /[A-Za-z]/, `${id} name contains English: ${name}`);
    for (const entry of [equipment.get(id), items.get(id)]) {
      assert.ok(entry, `index entry ${id}`);
      assert.equal(entry.zhHantName, name);
      assert.equal(entry.costume, true);
    }
    assert.ok(resolveItemAsset(id) && resolveEquipmentAsset(id), `routes ${id}`);
    const recorded = icons.get(`gods/item-icons/${id}.png`);
    assert.ok(recorded, `icon not recorded ${id}`);
    assert.equal(equipment.get(id).icon.webSha256, recorded.sha256);
    assert.deepEqual(equipment.get(id).equipLocations, slotOf[machine], `slot of ${id}`);
  }
});
