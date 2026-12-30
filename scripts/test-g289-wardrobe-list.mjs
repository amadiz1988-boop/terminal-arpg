// G8L-289 圖鑑畫面的計算：分類、排序、只畫看得到的、換上以後的樣子、「新」的記號。
import test from 'node:test';
import assert from 'node:assert/strict';
import {CATEGORIES, categoryOf, listItems, totalOf, visibleRange, wornLook, readSeen, writeSeen} from '../ops/ro-stack/dashboard/wardrobe-list.mjs';
import {costumeIds, costumeSlots, COSTUME_COUNT} from '../ops/ro-stack/dashboard/wardrobe-slots.generated.mjs';
import {costumeLook} from '../ops/ro-stack/dashboard/wardrobe-looks.generated.mjs';

const LOOK = {job: 7, hair: 3, weapon: 1, shield: 0, headBottom: 11, headTop: 12, headMid: 13, hairColor: 2, clothesColor: 0, robe: 14, sex: 1, body: 0};
const first = slots => costumeIds().find(id => costumeSlots(id).join() === slots && costumeLook(id) > 0);

test('每件時裝剛好在一個分類裡，占兩格以上的是套裝', () => {
  assert.equal(CATEGORIES.reduce((n, {id}) => n + totalOf(id, new Set()), 0), COSTUME_COUNT);
  assert.deepEqual([first('1'), first('2'), first('3'), first('4'), first('2,3'), first('1,2,3'), 501].map(categoryOf), ['top', 'mid', 'low', 'back', 'set', 'set', null]);
});

test('更衣：穿著的、星號、新的在前，其餘照編號新到舊；圖鑑連沒有的也列，沒圖又沒有的不列', () => {
  const [a, b, c, d, e] = costumeIds().filter(id => categoryOf(id) === 'top'), owned = new Set([a, b, c, d]), base = {owned, stars: new Set([b]), fresh: new Set([a]), worn: [c, 0, 0, 0], category: 'top'};
  assert.deepEqual(listItems(base), [c, b, a, d]); assert.deepEqual(listItems({...base, sort: 'number'}), [c, b, a, d]); assert.deepEqual(listItems({...base, onlyStar: true}), [b]);
  assert.deepEqual(listItems({...base, worn: [], stars: new Set(), sort: 'name', nameOf: id => ({[a]: '丁', [b]: '丙', [c]: '乙', [d]: '甲'})[id]}).length, 4);
  const book = listItems({...base, book: true, known: id => id !== e}); assert.deepEqual(book.slice(0, 4).sort((x, y) => x - y), [a, b, c, d]); assert.ok(!book.includes(e));
  assert.equal(book.length, totalOf('top', owned, id => id !== e)); assert.deepEqual(listItems({...base, category: 'back'}), []);
});

test('只畫看得到的：3,243 件也只有幾十格', () => {
  const at = (top, count = 3243) => visibleRange({top, height: 224, rowHeight: 112, columns: 3, count});
  assert.deepEqual(at(0), {from: 0, to: 12, rows: 1081}); const middle = at(56000); assert.deepEqual([middle.from, middle.to], [498 * 3, 504 * 3]);
  assert.deepEqual([at(1081 * 112 - 224).to, at(9e6).to, at(0, 0).to, at(0, 2).to], [3243, 3243, 0, 2]);
});

test('換上的樣子：占好幾格的只畫最上面那格，空的照伺服器，藏起來不蓋', () => {
  const top = first('1'), set = first('1,2,3'), low = first('2,3');
  assert.deepEqual(wornLook(LOOK, {worn: [top, 0, 0, 0]}), {...LOOK, headTop: costumeLook(top)});
  assert.deepEqual(wornLook(LOOK, {worn: [set, set, set, 0]}), {...LOOK, headTop: costumeLook(set), headMid: 0, headBottom: 0});
  assert.deepEqual(wornLook(LOOK, {worn: [0, low, low, 0]}), {...LOOK, headMid: costumeLook(low), headBottom: 0});
  assert.deepEqual(wornLook(LOOK, {worn: [0, 0, 0, 0], bare: new Set([1])}), {...LOOK, headTop: 0});
  assert.deepEqual(wornLook(LOOK, {worn: [top, 0, 0, 0], bare: new Set([1])}), {...LOOK, headTop: costumeLook(top)});
  assert.equal(wornLook(LOOK, {worn: [top, 0, 0, 0], show: false}), LOOK); assert.deepEqual(wornLook(LOOK, {worn: [top, 0, 0, 0], blocked: [1]}), LOOK); assert.equal(wornLook(null, {worn: [top, 0, 0, 0]}), null);
});

test('看過的記在這台裝置：3,243 件不到 6 KB，壞掉就當第一次', () => {
  const text = writeSeen(costumeIds()); assert.ok(text.length < 6000, String(text.length)); assert.deepEqual([...readSeen(text)].sort((a, b) => a - b), costumeIds());
  for (const bad of [null, '', '{', '[[1]]', '[[1,"zz"]]']) assert.equal(readSeen(bad), null);
});
