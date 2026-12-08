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
  let pass = null;
  const PostProcess = { createFramebuffer: () => ({ framebuffer: {}, texture: { colour: 1 }, rbo: {} }), register: m => { pass = m; }, restartModules() {}, beforeRenderPass() {}, afterRenderPass() {} };
  const programs = [];
  const dof = installDof({ gl, PostProcess, createProgram: () => { const p = { attribute: { aPosition: 0 }, uniform: new Proxy({}, { get: (_, k) => `u:${String(k)}` }) }; programs.push(p); return p; } });
  pass.init(gl);
  const [blurP] = programs, fbo = PostProcess.createFramebuffer(gl, 390, 844, null); // through the wrapper: a depth texture for this colour
  const frame = () => {
    calls.length = 0; pass.render(gl, fbo.texture, null);
    const u = name => calls.filter(c => c[0].startsWith('uniform') && c[1] === `u:${name}`).at(-1)?.[2];
    return { blur: calls.some(c => c[0] === 'useProgram' && c[1] === blurP), mode: u('uMode'), strength: u('uStrength') };
  };
  // the texture unit 1 (uBlur) holds after the composite's binds: the blurred half buffer while warming, not the sharp input
  const blurUnit = () => { let unit = null, bound = null; for (const c of calls) { if (c[0] === 'activeTexture') unit = c[1]; if (c[0] === 'bindTexture' && unit === 'TEXTURE1' && c[2] !== null) bound = c[2]; } return bound; };
  assert.deepEqual(frame(), { blur: false, mode: 0, strength: 0 }, 'off: no warming');
  dof.set(true);
  { // a frame whose input has no depth texture (Legacy's own buffer kept): the depth path is not taken, the tilt path is
    const plain = { other: 1 }; calls.length = 0; pass.render(gl, plain, null);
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

// R19 (使用者 12/08「沉浸模式上面的中文字、連殺那些中文字都拿掉」): the overlay draws no text at all — every mark it has (each gun's shot, a
// critical, a kill, an execution's kill with its streak, the bars and their slam, the duel's split and its burst, the impact frame, the warm-up)
// is driven through frames of a fake clock, and the 2D contexts it makes record every call: no fillText / strokeText / measureText, no font set,
// no font loaded (FontFace, document.fonts), no element but canvases. The stage and the director write no text node either.
void test('odin-film R19: no text drawn, no font loaded, nothing but canvases made, whatever the overlay shows', async () => {
  const { createFilm, GUNS } = await import('../ops/ro-stack/dashboard/odin-film.mjs');
  const texty = [], made = [], drawn = new Set();
  const context = () => new Proxy({}, {
    get: (_, k) => (...args) => { if (/text/i.test(String(k))) texty.push(String(k)); if (/^(fill|stroke|fillRect|drawImage)$/.test(String(k))) drawn.add(String(k)); return { addColorStop() {} }; },
    set: (_, k) => { if (k === 'font') texty.push('font'); return true; },
  });
  const canvas = () => ({ style: {}, width: 0, height: 0, hidden: false, getContext: () => context(), remove() {} });
  const fonts = { add: () => texty.push('document.fonts.add') };
  const doc = { createElement: tag => { made.push(tag); return canvas(); }, fonts, baseURI: 'https://example.test/' };
  const savedFace = globalThis.FontFace;
  globalThis.FontFace = function FontFace() { texty.push('FontFace'); this.load = () => Promise.resolve(); };
  try {
    let t = 0;
    const source = { ...canvas(), width: 390, height: 844, parentNode: null, nextSibling: null };
    const film = createFilm({ source, doc, now: () => t });
    const run = ms => { for (const end = t + ms; t < end; t += 16) film.frame(); };
    film.set(true); film.warm(); run(100);
    assert.deepEqual(texty, [], 'switched on and warmed: no glyph rasterised, no font asked for');
    for (const gun of Object.keys(GUNS)) { film.shot(gun, [120, 640], [260, 300], 1, 0); run(50); }
    assert.deepEqual(texty, [], 'a plain shot of each gun: no sound word');
    for (const gun of Object.keys(GUNS)) for (let combo = 0; combo <= 12; combo += 4) { film.shot(gun, [120, 640], [260, 300], 3, combo); run(50); }
    film.hit('crit', [260, 300], { combo: 8 }); run(200);
    film.hit('kill', [260, 300], { combo: 12, lines: true }); run(200);
    film.bars('para'); run(150); film.shut(1); run(80); film.shut(0); run(150);
    film.snap(0, false, { at: [200, 300], tall: 80 }); run(20); film.snap(1, true, { at: [200, 560], tall: 120 }); run(400);
    film.hit('kill', [260, 300], { combo: 12, big: true, streak: 0.6, flash: false }); film.impact(2); film.splitEnd(true); film.barsOut(); run(1500);
    film.bars('iris'); film.snap(0, false, null); film.snap(1, true, null); run(300); film.splitEnd(false); film.abort(); run(600);
    assert.deepEqual([...drawn].sort((a, b) => a.localeCompare(b)), ['drawImage', 'fill', 'fillRect', 'stroke'], 'the overlay did draw its marks');
    assert.deepEqual(film.diagnostics().log.map(([, what]) => what.split(' ')[0]).filter((w, i, a) => a.indexOf(w) === i).sort((a, b) => a.localeCompare(b)), ['abort', 'bars', 'crit', 'impact', 'kill', 'split'], 'every kind of mark');
    assert.deepEqual(texty, [], 'no text, no font');
    assert.deepEqual([...new Set(made)], ['canvas'], 'canvases only');
  } finally { globalThis.FontFace = savedFace; }
  const { readFile } = await import('node:fs/promises');
  for (const file of ['odin-film.mjs', 'odin-cinema-stage.mjs', 'odin-immersive.mjs']) {
    const src = await readFile(new URL(`../ops/ro-stack/dashboard/${file}`, import.meta.url), 'utf8');
    // comments may speak of what was removed; showProbe is the ?odinPerf measuring card (a developer's URL flag, never on a player's screen)
    const code = src.split('\n').map(line => line.replace(/\/\/.*$/, '')).join('\n').replace(/\n {2}function showProbe\(r\) \{[\s\S]*?\n {2}\}\n/, '\n');
    assert.doesNotMatch(code, /fillText|strokeText|FontFace|\.font\s*=|textContent|innerText|innerHTML|createTextNode|\.woff2/, `${file}: no text, no font`);
  }
});
