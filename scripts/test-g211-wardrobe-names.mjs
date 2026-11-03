// G8L-211 wardrobe-names (r6 user ruling): the gacha costume pool carries the audited 2776 names, 63 duplicate-look items
// left the pool (items stay in the item index), 20135/20136 are A prizes. Reads tracked files only; the private
// gods/pools.json side is scripts/test-g211-wardrobe-names-private.mjs.
import assert from 'node:assert/strict';
import fs from 'node:fs';
import { test } from 'node:test';
import { readPool } from './generate-gacha-costume-index.mjs';
import { apply, readNames, renameEntry } from './apply-gacha-costume-names.mjs';

const read = (file) => fs.readFileSync(new URL('../' + file, import.meta.url), 'utf8');
const fx = JSON.parse(read('scripts/fixtures/g211-wardrobe-names-r6.json'));
const table = readNames(read('docs/ro-asset-index/gacha-costume-names-r6.tsv'));
const pool = new Map(readPool(read('docs/ro-asset-index/gacha-costume-pool.tsv')));
const record = JSON.parse(read('docs/project-control/world-tree-gacha-v1-private-assets.json'));
const index = (name) => new Map(JSON.parse(read(`docs/ro-asset-index/${name}.json`)).entries.map((e) => [e.itemId, e]));
const items = index('items');
const equipment = index('equipment');
const removed = new Map(fx.removed.map(([id, keep, group]) => [id, { keep, group }]));
const partOf = { Costume_Head_Top: '上', Costume_Head_Mid: '中', Costume_Head_Low: '下', Costume_Garment: '披肩' };

test('the name table is the audited 2776 and every name follows the rules', () => {
  assert.equal(table.size, fx.tableRows);
  for (const [id, name] of table) {
    assert.doesNotMatch(name, /[A-Za-z]/, `${id} english: ${name}`);
    assert.doesNotMatch(name, /租賃|租借|租用|一日|一天|永久|版本/, `${id} lease/version wording: ${name}`);
    assert.match(name, /\p{Script=Han}/u, `${id} no Han`);
    const marker = name.match(/〔[^〕]*〕/g);
    assert.equal(marker?.length, 1, `${id} marker count: ${name}`);
    assert.ok(name.endsWith(marker[0]), `${id} marker not at the end: ${name}`);
  }
});

test('part marker equals the Native equip locations of the item (independent of the table)', () => {
  for (const [id, name] of table) {
    const entry = equipment.get(id);
    assert.ok(entry, `equipment entry ${id}`);
    const expected = '〔' + ['Costume_Head_Top', 'Costume_Head_Mid', 'Costume_Head_Low', 'Costume_Garment']
      .filter((key) => entry.equipLocations.includes(key)).map((key) => partOf[key]).join('') + '〕';
    assert.ok(name.endsWith(expected), `${id} ${name} vs ${expected}`);
  }
});

test('63 duplicate-look items left the pool, the other 2713 are exactly the pool; names are unique inside the pool', () => {
  assert.equal(removed.size, 63);
  assert.equal(pool.size, fx.poolRows);
  for (const id of removed.keys()) assert.ok(!pool.has(id) && table.has(id), `removed ${id}`);
  assert.deepEqual([...pool.keys()].sort((a, b) => a - b), [...table.keys()].filter((id) => !removed.has(id)).sort((a, b) => a - b));
  for (const [id, { keep }] of removed) assert.ok(pool.has(keep), `kept ${keep} of ${id} must stay in the pool`);
  assert.equal(new Set(pool.values()).size, pool.size, 'duplicate names inside the pool');
  for (const [id, name] of pool) assert.equal(table.get(id), name, `pool name ${id}`);
});

test('30 different-look duplicate pairs are all kept', () => {
  assert.equal(fx.keptDifferent.length, 30);
  for (const [group, a, b] of fx.keptDifferent) {
    assert.ok(pool.has(a) && pool.has(b), `${group} both stay in the pool`);
    assert.notEqual(pool.get(a), pool.get(b), `${group} names differ`);
  }
});

test('user ruling names: 30 confirmed mistranslations, 31577 rooster, 20477 ribbon', () => {
  assert.equal(fx.confirmedMistranslation.length, 30);
  for (const [id, name] of fx.confirmedMistranslation) assert.equal(table.get(id), name, `confirmed ${id}`);
  assert.equal(table.get(31577), '(服飾)公雞頭套〔上〕');
  assert.equal(table.get(20477), '(服飾)包裝緞帶〔上〕');
  for (const [id, name] of Object.entries(fx.fixedNames)) assert.equal(table.get(Number(id)), name);
});

test('items.json and equipment.json carry the table name for all 2776 entries (also the removed ones)', () => {
  for (const [id, name] of table) {
    for (const entry of [items.get(id), equipment.get(id)]) {
      assert.ok(entry, `index entry ${id}`);
      assert.equal(entry.zhHantName, name);
      assert.equal(entry.canonicalZhHant, name);
      assert.ok(entry.aliases.includes(name), `alias ${id}`);
      assert.equal(entry.description.split('\n')[0], name);
      assert.equal(entry.costume, true);
    }
  }
});

test('the generator is idempotent on the committed tree and fills the english-fallback entries', () => {
  assert.deepEqual(apply({ check: true }).map((r) => r.changed), [false, false]);
  const fallback = { itemId: 1, zhHantName: null, canonicalZhHant: null, enName: 'C_Hat', aliases: ['C_Hat', 'Costume Hat'],
    translationStatus: 'english-fallback', description: 'C_Hat\n裝備部位：Costume_Head_Top\n要求等級：1' };
  const renamed = renameEntry(fallback, '(服飾)帽〔上〕');
  assert.equal(renamed.zhHantName, '(服飾)帽〔上〕');
  assert.equal(renamed.translationStatus, 'audit-zh-hant');
  assert.deepEqual(renamed.aliases, ['C_Hat', 'Costume Hat', '(服飾)帽〔上〕']);
  assert.equal(renamed.description.split('\n')[0], '(服飾)帽〔上〕');
  assert.throws(() => renameEntry({ ...fallback, description: 'other\nx' }, 'x'), /DESCRIPTION_HEAD_NOT_NAME/);
});

test('the private asset record pins the new pools.json bytes', () => {
  const row = record.files.find((f) => f.path === 'gods/pools.json');
  assert.equal(row.sha256, fx.poolsSha256);
});
