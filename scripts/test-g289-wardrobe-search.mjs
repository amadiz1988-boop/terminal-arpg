import test from 'node:test';
import assert from 'node:assert/strict';
import {COLORS, WORDS, loadSearch, searchCostumes} from '../ops/ro-stack/dashboard/wardrobe-search.mjs';
import {wardrobeLooks} from '../ops/ro-stack/dashboard/wardrobe-search-data.generated.mjs';
import {costumeIds} from '../ops/ro-stack/dashboard/wardrobe-slots.generated.mjs';

// 自編品名與標籤；9 沒有標籤（新時裝）。
const names = ['', '紅色貓耳帽', '小喵', '天使羽翼', '惡魔翅膀', '騎士頭盔', '公主頭冠', '藍圍巾', '貓咪', '粉紅鬆餅'];
const looks = {1: ['紅色', '帽子'], 2: ['粉色 紅色', '動物 可愛'], 3: ['白色', '羽毛'], 4: ['紅色 黑色', '羽毛'], 5: ['灰色', '金屬'], 6: ['黃色', '華麗'], 7: ['藍色', '溫暖'], 8: ['黑色', '動物']};
const look = id => looks[id] ? {colors: looks[id][0].split(' '), tags: looks[id][1].split(' ')} : null;
const ids = names.map((_, id) => id).slice(1), owned = new Set([4]);
const find = (query, extra) => searchCostumes({query, ids, nameOf: id => names[id], look, owned, ...extra});

for (const [query, want, near = false] of [
  ['红色', [1, 4, 2]], ['红色 翅膀', [4]], ['红 羽毛', [4]], ['白色 翅膀', [3]], ['猫耳', [1]], ['猫咪', [8, 2, 1]], ['喵', [2, 8, 1]], ['貓', [8, 1, 2]],
  ['帽子', [1]], ['帽', [1]], ['头盔', [5]], ['头冠', [6]], ['王冠', [6]], ['公主', [6]], ['骑士', [5]], ['恶魔', [4]], ['围巾', [7]], ['蓝色', [7]], ['藍', [7]],
  ['粉红色', [9, 2]], ['可爱', [2]], ['动物', [8, 2]], ['可愛　粉色', [2]], ['羽毛', [4, 3]], ['温暖', [7]], ['黄色', [6]], ['金属', [5]],
  ['松饼', [9]], ['粉色 松饼', [9]], // 沒有標籤也找得到
  ['天史羽翼', 3, true], ['骑土头盔', 5, true], ['公主大頭冠', 6, true], ['红色 可爱', [2]], ['蓝色 可爱', 7, true], ['蓝色 恶魔', 4, true], ['xyz', [], true], ['  ', ids],
]) test(`搜尋「${query}」`, async () => {
  assert.ok(await loadSearch());
  const result = find(query);
  console.log(`「${query}」→`, result.near ? '接近' : '符合', result.ids.map(id => names[id]).join('、') || '（無）');
  assert.equal(result.near, near);
  if (typeof want === 'number') assert.equal(result.ids[0], want);
  else assert.deepEqual(result.ids, want);
});

test('標籤還沒載到時只靠名字；同分已擁有在前、再來編號大的在前', () => {
  assert.deepEqual(find('翅膀', {look: null}), {ids: [4, 3], near: false});
  assert.deepEqual(searchCostumes({query: '帽', ids: [1, 2, 3], nameOf: () => '帽', look: null, owned: new Set([2])}).ids, [2, 3, 1]);
});

test('正式資料：編號都在清單、每件 1～3 色加 5～10 詞、顏色與常找的詞都有東西', async () => {
  const known = new Set(costumeIds()), look = await loadSearch(), hues = new Set(COLORS.map(({name}) => name + '色'));
  assert.ok(wardrobeLooks.size > 2900 && look(-1) === null);
  for (const [id, {colors, tags}] of wardrobeLooks) {
    assert.ok(known.has(id) && colors.length >= 1 && colors.length <= 3 && colors.every(c => hues.has(c)), `顏色 ${id}`);
    assert.ok(tags.length >= 5 && tags.length <= 10 && !tags.some(t => hues.has(t)), `標籤 ${id}`);
  }
  for (const query of [...hues, ...WORDS]) {
    const found = searchCostumes({query, ids: [...known], nameOf: () => '時裝', look, owned: new Set()});
    assert.ok(!found.near && found.ids.length >= 20, `${query} ${found.ids.length}`);
  }
});
