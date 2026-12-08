// G8L-211 沉浸模式 包 1 (DESIGN-CINEMA v3 §9.1): the pure parts of the overlay and the depth of field. The degrade rule of odin-dof.mjs (a 5 s
// window with more than 10 % of its frames over 25 ms steps the level down once: both -> tilt only -> none; nothing steps it up), and the slanted
// bars of odin-film.mjs (normalised to the panel: they cover the edges only, never the middle; `shut` closes the 對決斜線 bars onto one slanted line).
import assert from 'node:assert/strict';
import test from 'node:test';
import { badWindow, nextLevel, median, LEVEL, DOF, installDof } from '../ops/ro-stack/dashboard/odin-dof.mjs';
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

// 包 2 天降: the iris — four bars, the middle clear when open; shut closes it to a slit through the middle (y 0.45..0.55, x 0.2..0.8), never all dark.
void test('odin-film 包 2: the iris frames all four sides, clear in the middle; shut narrows it to a slit, never shut tight', () => {
  const open = barPolys('iris', 1), none = barPolys('iris', 0);
  assert.equal(open.length, 4);
  const [top, bottom, left, right] = open, inner = poly => poly.map(([x, y]) => [x, y]);
  assert.ok(Math.max(...inner(top).map(([, y]) => y)) <= 0.22 && Math.min(...inner(bottom).map(([, y]) => y)) >= 0.78, 'open: top and bottom at the edges');
  assert.ok(Math.max(...inner(left).map(([x]) => x)) <= 0.1 && Math.min(...inner(right).map(([x]) => x)) >= 0.9, 'open: the sides at the edges');
  assert.ok(Math.max(...none[0].map(([, y]) => y)) <= 0 && Math.max(...none[2].map(([x]) => x)) <= 0, 'p 0: nothing in');
  const [t, b, l, r] = barPolys('iris', 1, { shut: 1 });
  assert.deepEqual([Math.max(...t.map(([, y]) => y)), Math.min(...b.map(([, y]) => y)), Math.max(...l.map(([x]) => x)), Math.min(...r.map(([x]) => x))].map(v => +v.toFixed(6)), [0.45, 0.55, 0.2, 0.8], 'shut: a slit');
});

// 包 2 暖機 (R17: the first execution stalled one frame, 542.9 ms in the R17 replay before the fix): the browser compiles a program on its first
// draw. Switching on draws the blur and both composite paths (depth, then tilt) once, at strength 0 (the picture unchanged); then nothing until a
// look is wanted. Off and on again warms again. A fake context records the draws (installDof only calls WebGL methods and reads constants).
void test('odin-dof 包 2: switching on draws the blur, the depth path and the tilt path once at strength 0, then nothing; again after off / on', () => {
  const calls = [];
  const gl = new Proxy({ drawingBufferWidth: 390, drawingBufferHeight: 844 }, {
    get(t, k) {
      if (k in t) return t[k];
      if (typeof k !== 'string' || /^[A-Z0-9_]+$/.test(k)) return k; // constants: their own names
      if (k === 'checkFramebufferStatus') return () => 'FRAMEBUFFER_COMPLETE';
      if (k === 'isTexture') return () => true;
      return (...args) => { calls.push([k, ...args]); return { id: calls.length }; };
    },
  });
  let module = null;
  const PostProcess = { createFramebuffer: () => ({ framebuffer: {}, texture: { colour: 1 }, rbo: {} }), register: m => { module = m; }, restartModules() {}, beforeRenderPass() {}, afterRenderPass() {} };
  const programs = [];
  const dof = installDof({ gl, PostProcess, createProgram: () => { const p = { attribute: { aPosition: 0 }, uniform: new Proxy({}, { get: (_, k) => `u:${String(k)}` }) }; programs.push(p); return p; } });
  module.init(gl);
  const [blurP] = programs, fbo = PostProcess.createFramebuffer(gl, 390, 844, null); // through the wrapper: a depth texture for this colour
  const frame = () => {
    calls.length = 0; module.render(gl, fbo.texture, null);
    const u = name => calls.filter(c => c[0].startsWith('uniform') && c[1] === `u:${name}`).at(-1)?.[2];
    return { blur: calls.some(c => c[0] === 'useProgram' && c[1] === blurP), mode: u('uMode'), strength: u('uStrength') };
  };
  // the texture unit 1 (uBlur) holds after the composite's binds: the blurred half buffer while warming, not the sharp input
  const blurUnit = () => { let unit = null, bound = null; for (const c of calls) { if (c[0] === 'activeTexture') unit = c[1]; if (c[0] === 'bindTexture' && unit === 'TEXTURE1' && c[2] !== null) bound = c[2]; } return bound; };
  assert.deepEqual(frame(), { blur: false, mode: 0, strength: 0 }, 'off: no warming');
  dof.set(true);
  { // a frame whose input has no depth texture (Legacy's own buffer kept): the depth path is not taken, the tilt path is
    const plain = { other: 1 }; calls.length = 0; module.render(gl, plain, null);
    assert.equal(calls.filter(c => c[0] === 'uniform1i' && c[1] === 'u:uMode').at(-1)[2], 1, 'no depth texture: warmed as tilt');
    assert.ok(blurUnit() !== null && blurUnit() !== plain, 'warming composites the blurred buffer');
    dof.set(false); dof.set(true);
  }
  const first = frame(), depthBound = calls.some((c, i) => c[0] === 'bindTexture' && c[2] !== null && calls.slice(0, i).filter(d => d[0] === 'activeTexture').at(-1)?.[1] === 'TEXTURE2');
  assert.ok(depthBound, 'the depth path warmed with its depth texture bound');
  assert.deepEqual([first, frame(), frame(), frame()], [{ blur: true, mode: 2, strength: 0 }, { blur: true, mode: 1, strength: 0 }, { blur: false, mode: 0, strength: 0 }, { blur: false, mode: 0, strength: 0 }]);
  dof.set(false); dof.set(true);
  assert.deepEqual([frame(), frame(), frame()].map(f => f.mode), [2, 1, 0], 'off and on: warmed again');
  dof.set(true); dof.aim({ mode: 1, strength: 0.8 });
  assert.deepEqual(frame(), { blur: true, mode: 1, strength: 0.8 }, 'a look wanted while warming is the look, its strength');
  dof.aim({ mode: 0, strength: 0 });
  assert.deepEqual([frame(), frame(), frame()].map(f => f.mode), [2, 1, 0], 'a look does not use up the warming: the paths it did not draw are warmed after it');
  dof.set(false); dof.set(true); dof.aim({ mode: 0, strength: 0.8 });
  assert.deepEqual([frame(), frame()].map(f => f.strength), [0, 0], 'warming draws at strength 0 whatever strength is wanted without a look');
});
