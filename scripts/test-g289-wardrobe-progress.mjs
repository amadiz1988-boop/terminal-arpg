import test from 'node:test';
import assert from 'node:assert/strict';
import {wardrobeProgress} from '../ops/ro-stack/dashboard/wardrobe-progress.mjs';
import {costumeIds} from '../ops/ro-stack/dashboard/wardrobe-slots.generated.mjs';

test('百分比邊界：空、不到一、剛好一、差一件、全收', () => {
  for (const [total, have, percent, label, done] of [
    [0, 0, 0, '0%', false], [101, 0, 0, '0%', false], [101, 1, 0, '不到 1%', false],
    [100, 1, 1, '1%', false], [3243, 3242, 99, '99%', false], [3243, 3243, 100, '100%', true],
  ]) {
    const catalog = costumeIds().slice(0, total);
    const result = wardrobeProgress({catalog, owned: new Set(catalog.slice(0, have)), available: new Set(catalog)});
    assert.deepEqual(result.all, {have, left: total - have, total, percent, label, done});
  }
});

test('已絕版但持有也列入分母；去重、排除非時裝、套裝只計一次', () => {
  const result = wardrobeProgress({catalog: [5909, 5911, 5911, 5914, 19503, 501], owned: new Set([19503, 5911, 501]), available: new Set([5909, 5911])});
  const full = {have: 1, left: 0, total: 1, percent: 100, label: '100%', done: true};
  assert.deepEqual(wardrobeProgress({catalog: [], owned: new Set([15926]), available: new Set()}).back, full);
  const zero = {have: 0, left: 0, total: 0, percent: 0, label: '0%', done: false};
  assert.deepEqual(result, {all: {have: 2, left: 1, total: 3, percent: 66, label: '66%', done: false},
    top: {...zero, total: 1, left: 1}, mid: full, low: zero, back: zero, set: full});
});
