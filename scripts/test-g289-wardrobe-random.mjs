import test from 'node:test';
import assert from 'node:assert/strict';
import {pickOutfit} from '../ops/ro-stack/dashboard/wardrobe-random.mjs';
import {costumeIds, costumeSlots} from '../ops/ro-stack/dashboard/wardrobe-slots.generated.mjs';

const base = {owned: [5909, 5911, 5914, 15926, 19503], canWear: () => true, slotsOf: costumeSlots, roll: () => 0};

test('至少三件不同且有部位、能穿；三格套裝不會被拆開', () => {
  let calls = 0;
  const roll = () => { assert.ok(++calls <= 6); return 0; };
  assert.equal(pickOutfit({...base, roll, owned: [5909, 5909, 5911, 501, 5914], canWear: id => id !== 5914}), null);
  assert.deepEqual(pickOutfit({...base, roll, owned: [19503, 5909, 5911]}), [19503]);
  assert.deepEqual(pickOutfit({...base, owned: [19503, 5909, 5911]}), [19503]);
  assert.deepEqual(pickOutfit({...base, owned: [19503, 5909, 5911], roll: () => 0.99}), [5911, 5909]);
});

test('同色或同主題優先；三成不看標籤，沒有資料也能挑', () => {
  const owned = [5909, 5911, 5912, 5914];
  for (const field of ['colors', 'tags']) {
    const look = id => id === 5911 ? null : {colors: [], tags: [], [field]: ['紅']};
    for (const [chance, second] of [[0.6999, 5912], [0.7, 5911]]) {
      const rolls = [0, chance, 0, 0, 0.9];
      assert.deepEqual(pickOutfit({...base, owned, look, roll: () => rolls.shift()}), [5909, second, 5914]);
    }
  }
  assert.deepEqual(pickOutfit({...base, owned, look: () => null}), [5909]);
  for (const [gap, length] of [[0, 2], [0.1, 3], [0.3, 4]]) {
    const rolls = [0, 0, 0, 0, 0, gap];
    assert.deepEqual(pickOutfit({...base, roll: () => rolls.shift()}), base.owned.slice(0, length));
  }
  const rolls = [0, 0, 0, 0];
  assert.deepEqual(pickOutfit({...base, owned: [15926, 19503, 5911], roll: () => rolls.shift()}), [15926, 19503]);
});

test('固定亂數仍能找完所有合法套；不看順序，只排除尾十套', () => {
  const recent = [];
  for (let i = 0; i < 11; i++) {
    const ids = pickOutfit({...base, recent});
    assert.ok(ids.length);
    const sorted = [...ids].sort();
    assert.ok(!recent.some(row => String(row) === String(sorted)));
    recent.push(sorted);
  }
  const single = { ...base, owned: [5911, 5912, 5913] };
  const ten = Array.from({length: 10}, (_, i) => [i + 100]);
  assert.deepEqual(pickOutfit({...single, recent: [[5911], ...ten]}), [5911]);
  assert.deepEqual(pickOutfit({...single, recent: [[5911], ...ten.slice(1)]}), [5912]);
  assert.deepEqual(pickOutfit({...single, recent: single.owned.map(id => [id])}), [5911]);
  assert.notDeepEqual(pickOutfit({...base, roll: () => 0.99, recent: [[15926, 19503]]}), [19503, 15926]);
});

test('兩萬套：用真實部位表檢查持有、禁穿、衝突、搭配與空格', () => {
  const owned = new Set([1, 2, 3, 4].flatMap(slot => costumeIds().filter(id => String(costumeSlots(id)) === String(slot)).slice(0, 16)));
  owned.add(19502); owned.add(19503);
  const canWear = id => id !== 5911;
  let seed = 289, styled = 0, matched = 0, conflicts = 0, missing = 0, blocked = 0, multi = 0;
  const roll = () => ((seed = (Math.imul(seed, 1664525) + 1013904223) >>> 0) / 2 ** 32);
  const gaps = [0, 0, 0, 0], recent = [];
  for (let i = 0; i < 20000; i++) {
    let used = false;
    const look = id => { used = true; return {colors: [String(id % 2)], tags: []}; };
    const ids = pickOutfit({owned, slotsOf: costumeSlots, canWear, look, recent, roll});
    const slots = ids.flatMap(costumeSlots);
    assert.ok(ids.length > 0);
    conflicts += Number(slots.length !== new Set(slots).size);
    missing += Number(ids.some(id => !owned.has(id)));
    blocked += Number(ids.includes(5911));
    multi += Number(slots.length > ids.length);
    styled += Number(used);
    matched += Number(used && ids.every(id => id % 2 === ids[0] % 2));
    gaps[4 - slots.length]++;
    const key = [...ids].sort().join();
    assert.ok(!recent.some(row => row.join() === key));
    recent.push([...ids].sort());
    if (recent.length > 10) recent.shift();
  }
  console.log({conflicts, missing, blocked, multi, styled, random: 20000 - styled, matched, gaps});
  assert.equal(conflicts + missing + blocked, 0);
  assert.ok(multi > 0 && styled > 13600 && styled < 14400 && matched > styled * 0.98);
  assert.ok(gaps[0] > 13600 && gaps[0] < 14400 && gaps[1] > 3600 && gaps[2] > 1600);
});
