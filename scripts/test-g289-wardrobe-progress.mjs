import test from 'node:test';
import assert from 'node:assert/strict';
import {wardrobeProgress} from '../ops/ro-stack/dashboard/wardrobe-progress.mjs';
import {costumeIds} from '../ops/ro-stack/dashboard/wardrobe-slots.generated.mjs';

test('已絕版但持有也列入分母；去重、排除非時裝、套裝只計一次', () => {
  const result = wardrobeProgress({catalog: [5909, 5911, 5911, 5914, 19503, 501], owned: new Set([19503, 5911, 501]), available: new Set([5909, 5911])});
  const full = {have: 1, left: 0, total: 1, percent: 100, label: '100%', done: true};
  const zero = {have: 0, left: 0, total: 0, percent: 0, label: '0%', done: false};
  assert.deepEqual(result, {all: {have: 2, left: 1, total: 3, percent: 66, label: '66%', done: false},
    top: {...zero, total: 1, left: 1}, mid: full, low: zero, back: zero, set: full});
});
