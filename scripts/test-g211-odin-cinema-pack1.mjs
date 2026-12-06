// G8L-211 沉浸模式 包 1 (DESIGN-CINEMA v3 §9.1): the pure parts of the overlay and the depth of field. The degrade rule of odin-dof.mjs (a 5 s
// window with more than 10 % of its frames over 25 ms steps the level down once: both -> tilt only -> none; nothing steps it up), and the slanted
// bars of odin-film.mjs (normalised to the panel: they cover the edges only, never the middle; `shut` closes the 對決斜線 bars onto one slanted line).
import assert from 'node:assert/strict';
import test from 'node:test';
import { badWindow, nextLevel, median, LEVEL, DOF } from '../ops/ro-stack/dashboard/odin-dof.mjs';
import { barPolys } from '../ops/ro-stack/dashboard/odin-film.mjs';

void test('odin-dof: a window is bad past 10 % of its frames over 25 ms; an empty one is not', () => {
  assert.deepEqual([DOF.slowMs, DOF.slowShare, DOF.windowMs], [25, 0.1, 5000]);
  const frames = (n, slow) => [...Array(n - slow).fill(16.7), ...Array(slow).fill(40)];
  assert.equal(badWindow(frames(100, 10)), false, '10 % is still fine');
  assert.equal(badWindow(frames(100, 11)), true, '11 %');
  assert.equal(badWindow([...Array(100).fill(16.7), 25]), false, '25 ms is not slow');
  assert.equal(badWindow([]), false);
});

void test('odin-dof: one bad window steps down once (both -> tilt -> none); a good one never steps back up', () => {
  assert.equal(nextLevel(LEVEL.BOTH, true), LEVEL.TILT);
  assert.equal(nextLevel(LEVEL.TILT, true), LEVEL.NONE);
  assert.equal(nextLevel(LEVEL.NONE, true), LEVEL.NONE);
  for (const level of Object.values(LEVEL)) assert.equal(nextLevel(level, false), level);
});

void test('odin-dof: median', () => {
  assert.deepEqual([median([]), median([3]), median([5, 1, 3]), median([4, 1, 3, 2])], [0, 3, 3, 2.5]);
});

void test('odin-film: the bars cover the edges only; none at p 0; flip mirrors; shut meets on one slanted line', () => {
  for (const shape of ['wedge', 'para', 'trap']) {
    const open = barPolys(shape, 1);
    assert.ok(open.every(poly => poly.every(([x, y]) => x >= 0 && x <= 1 && y >= -0.02 && y <= 1.02)), `${shape}: inside the panel`);
    const [top, bottom] = open;
    assert.ok(Math.max(...top.map(([, y]) => y)) <= 0.22 && Math.min(...bottom.map(([, y]) => y)) >= 0.78, `${shape}: the middle stays clear`);
    const shut = barPolys(shape, 0);
    assert.ok(Math.max(...shut[0].map(([, y]) => y)) <= 0 && Math.min(...shut[1].map(([, y]) => y)) >= 1, `${shape}: nothing in at p 0`);
  }
  assert.ok(Math.abs(barPolys('wedge', 1)[0][2][1] - barPolys('wedge', 1)[0][3][1]) > 0.05, 'wedge: slanted');
  const [a, b] = [barPolys('para', 1), barPolys('para', 1, { flip: true })];
  assert.deepEqual(b.map(poly => poly.map(([x, y]) => [1 - x, y])), a, 'flip is the mirror image');
  const closed = barPolys('para', 1, { shut: 1 });
  assert.ok(Math.abs(closed[0][3][1] - closed[1][3][1]) < 1e-9 && Math.abs(closed[0][2][1] - closed[1][2][1]) < 1e-9, 'shut: the two edges on one line');
  assert.notEqual(closed[0][3][1], closed[0][2][1], 'a slanted line');
});
