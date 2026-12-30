import test from 'node:test';
import assert from 'node:assert/strict';
import {pickOutfit} from '../ops/ro-stack/dashboard/wardrobe-random.mjs';
import {costumeSlots} from '../ops/ro-stack/dashboard/wardrobe-slots.generated.mjs';

const base = {owned: [5909, 5911, 5914, 15926, 19503], canWear: () => true, slotsOf: costumeSlots, roll: () => 0};

test('至少三件不同且有部位、能穿；三格套裝不會被拆開', () => {
  assert.equal(pickOutfit({...base, owned: [5909, 5909, 5911, 501, 5914], canWear: id => id !== 5914}), null);
  assert.deepEqual(pickOutfit({...base, owned: [19503, 5909, 5911]}), [19503]);
});
