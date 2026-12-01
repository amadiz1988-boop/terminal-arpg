/* eslint-disable no-undef -- page.evaluate bodies run in the page, where f and roOdinEye are globals */
// FX-HOOK in real Chromium WebGL2: the eye page is opened and closed with its button, frames come from a stand-in clock and rAF, pixels are read back from the real layer.
// No rathena: the actor is a stand-in live() table. The clock is manual, so no assertion depends on machine speed; the only real wait is an image load, a condition with an upper bound.
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { readFileSync } from 'node:fs';
import test from 'node:test';
import { fileURLToPath } from 'node:url';
import { chromium } from 'playwright';
import { classify, ENVIRONMENT_CHILDREN, HOOK_INPUTS, HOOK_MUTANTS, runControl, runMutants } from './lib/odin-fx-hook-mutants.mjs';
import { missingInputs, scopeDecision } from './lib/mutation-scope.mjs';

const SCRIPTS = ['archive/self-written/odin-ground.js', 'odin-fx-data.generated.js', 'odin-fx-gl.mjs', 'archive/self-written/odin-fx-engine.mjs', 'odin-eye-post.js', 'odin-eye-damage.js', 'odin-eye-text.js', 'odin-eye.js'];
const WAIT = { timeout: 30000 };
const CELL = 6, ZOOM = 2;
const THROTTLE = Number(process.env.G211_FX_HOOK_CPU_THROTTLE) || 1;

async function openPage(browser) {
  const page = await browser.newPage({ viewport: { width: 390, height: 844 } });
  const errors = [];
  page.on('pageerror', error => errors.push(error.message));
  if (THROTTLE > 1) await (await page.context().newCDPSession(page)).send('Emulation.setCPUThrottlingRate', { rate: THROTTLE });
  await page.setContent('<section class="combat-window" style="position:relative"><button id="toggle"></button><div id="log" style="width:390px;height:410px"></div></section>');
  await page.emulateMedia({ reducedMotion: 'reduce' });
  for (const name of SCRIPTS) await page.addScriptTag({ content: readFileSync(new URL('../ops/ro-stack/dashboard/' + name, import.meta.url), 'utf8') });
  await page.evaluate(() => {
    const makeCanvas = (w, h) => { const c = document.createElement('canvas'); c.width = Math.max(1, Math.ceil(w)); c.height = Math.max(1, Math.ceil(h)); return c; };
    const counts = { drawArrays: 0, createTexture: 0, createBuffer: 0, createProgram: 0, createShader: 0, createVertexArray: 0, deleteTexture: 0, bufferData: 0, texImage2D: 0, raf: 0 };
    for (const name of Object.keys(counts)) {
      const raw = WebGL2RenderingContext.prototype[name];
      if (raw) WebGL2RenderingContext.prototype[name] = function (...args) { counts[name]++; return raw.apply(this, args); };
    }
    const queue = new Map();
    let serial = 0;
    const state = { clock: 1000, fill: '#fff', split: false, map: 'prt_fild08', sounds: [], loaded: 0 };
    const CLEAR = '/fixture/clear.png';
    const loadImage = url => {
      state.loaded++;
      // A texel with colour and no alpha: only ImageData keeps it, a canvas premultiplies it away.
      if (url === CLEAR) { const pixels = new ImageData(16, 16); pixels.data.fill(255); for (let n = 3; n < pixels.data.length; n += 4) pixels.data[n] = 0; return pixels; }
      const c = makeCanvas(16, 16), g = c.getContext('2d');
      g.fillStyle = state.split ? '#f00' : state.fill; g.fillRect(0, 0, 16, 16);
      if (state.split) { g.fillStyle = '#00f'; g.fillRect(8, 0, 8, 16); }
      return c;
    };
    const tube = { type: 'CYLINDER', textureName: 'ring_yellow', attachedEntity: true, bottomSize: 2, topSize: 2, height: 4, duration: 10000, blendMode: 2 };
    const data = { ...globalThis.roOdinFxData, assets: { ...globalThis.roOdinFxData.assets, 'data/texture/effect/clearglass.tga': CLEAR }, effects: { ...globalThis.roOdinFxData.effects,
      900: [tube], 901: [{ ...tube, angleX: 45 }], 902: [{ ...tube, angleX: -90, fixedPerspective: true, posZ: 1.5 }],
      903: [{ ...tube, blendMode: 8 }, { ...tube, textureName: 'clearglass', blendMode: 1 }] } };
    const eye = roOdinEye.mount({ document, window: document.querySelector('.combat-window'), log: document.querySelector('#log'), button: document.querySelector('#toggle'), storage: null,
      requestAnimationFrame: fn => { queue.set(++serial, fn); counts.raf++; return serial; }, cancelAnimationFrame: id => queue.delete(id), now: () => state.clock, selfId: () => 10, makeCanvas,
      live: () => ({ map: state.map, playerX: 100, playerY: 100, monsters: state.sight ? null : [{ id: 20, classId: 1002, x: 101, y: 100 }], players: [] }),
      observed: () => !state.sight, sight: () => state.sight ?? null,
      playEffect: (wav, when, valid) => state.sounds.push({ wav, when, valid }),
      fx: { data, loadImage, random: () => .5 } });
    const layer = () => document.querySelector('.odin-eye-fx');
    const context = () => layer().getContext('webgl2');
    // The drawing buffer is only readable in the task that drew it, so one call steps and reads.
    function box() {
      const c = layer(), gl = context(), pixels = new Uint8Array(c.width * c.height * 4);
      gl.readPixels(0, 0, c.width, c.height, gl.RGBA, gl.UNSIGNED_BYTE, pixels);
      let left = Infinity, right = -Infinity, top = Infinity, bottom = -Infinity, painted = 0;
      for (let y = 0; y < c.height; y++) for (let x = 0; x < c.width; x++) {
        if (!pixels[((c.height - 1 - y) * c.width + x) * 4 + 3]) continue;
        painted++; left = Math.min(left, x); right = Math.max(right, x + 1); top = Math.min(top, y); bottom = Math.max(bottom, y + 1);
      }
      return { painted, left, right, top, bottom, width: c.width, height: c.height };
    }
    const step = ms => { state.clock += ms; const due = [...queue.values()]; queue.clear(); for (const fn of due) fn(); };
    // Red and blue either side of a column, and the brightest colour anywhere, from the frame just drawn.
    function colours(middle, gap) {
      const c = layer(), gl = context(), pixels = new Uint8Array(c.width * c.height * 4), out = { left: [0, 0], right: [0, 0], brightest: 0 };
      gl.readPixels(0, 0, c.width, c.height, gl.RGBA, gl.UNSIGNED_BYTE, pixels);
      for (let y = 0; y < c.height; y++) for (let x = 0; x < c.width; x++) {
        const at = (y * c.width + x) * 4;
        out.brightest = Math.max(out.brightest, pixels[at], pixels[at + 1], pixels[at + 2]);
        if (!pixels[at + 3]) continue;
        const side = x < middle - gap ? out.left : x > middle + gap ? out.right : null;
        if (side) { side[0] += pixels[at]; side[1] += pixels[at + 2]; }
      }
      return out;
    }
    globalThis.f = { eye, state, counts, queue, step, box, context, layer, stats: () => eye.fxStats(),
      feet: () => { const p = eye.projectDamage(20, [0, 0, 0]); return { x: p.x / 2, y: p.y / 2 }; },
      stepBox: ms => { step(ms); return box(); }, stepColours: (ms, middle, gap) => { step(ms); return colours(middle, gap); }, now: () => state.clock };
  });
  return { page, errors };
}
async function withEye(fn, { open = true } = {}) {
  const browser = await chromium.launch({ headless: true });
  try {
    const { page, errors } = await openPage(browser);
    assert.equal(await page.evaluate(() => f.stats().enabled), false, 'no context before the eye first opens');
    if (open) await openEye(page);
    await fn(page);
    assert.deepEqual(errors, [], 'no page error');
    assert.equal(await page.evaluate(() => f.layer()?.getContext('webgl2').getError() ?? 0), 0, 'no GL error');
  } finally { await browser.close(); }
}
async function openEye(page) {
  await page.click('#toggle');
  await page.waitForFunction(() => f.eye.isOpen() && f.stats().enabled && f.stats().gl.programs >= 1, null, WAIT);
  await page.evaluate(() => { for (let n = 0; n < 200 && f.eye.state().phase !== 'open'; n++) f.step(16); f.step(16); });
}
const loaded = (page, count = 1) => page.waitForFunction(value => f.stats().pending === 0 && f.stats().assets >= value, count, WAIT);
const nearly = (actual, expected, message) => assert.ok(Math.abs(actual - expected) <= 1.5, `${message}: ${actual} != ${expected}`);
const behavior = (name, fn) => { void test(name, { timeout: 120000 }, fn); };

behavior('FX hook browser effect 12 draws at the caster\'s feet and stop empties the next frame', () => withEye(async page => {
  const made = await page.evaluate(() => f.eye.effect(12, 20, f.now(), false, { until: f.now() + 3000 }));
  assert.equal(made.count, 1);
  await loaded(page);
  const seen = await page.evaluate(() => ({ box: f.stepBox(1500), feet: f.feet() }));
  assert.ok(seen.box.painted > 100, 'the ring is on the layer');
  // Animation 2 at full size: bottom ring radius 1 cell at the feet, top ring radius 5 cells, 4 cells up. Scene units; the backing store matches the scene.
  const scale = seen.box.width / (390 / ZOOM);
  nearly(seen.box.left / scale, seen.feet.x - 5 * CELL, 'left edge');
  nearly(seen.box.right / scale, seen.feet.x + 5 * CELL, 'right edge');
  nearly(seen.box.bottom / scale, seen.feet.y + CELL, 'the near side of the bottom ring is one cell below the feet');
  nearly(seen.box.top / scale, seen.feet.y - 9 * CELL, 'top ring: 5 cells of radius on 4 of height');
  assert.equal(await page.evaluate(token => f.eye.stop(token), made.token), 1);
  assert.equal((await page.evaluate(() => f.stepBox(1))).painted, 0, 'stop: nothing in the next frame');
  assert.equal(await page.evaluate(() => f.stats().active), 0);
  assert.deepEqual(await page.evaluate(() => f.state.sounds.map(sound => sound.wav)), ['effect/ef_beginspell']);
}));
behavior('FX hook browser production page: observed false, no monster list, sight holds the monster: real pixels at its cell', () => withEye(async page => {
  await page.evaluate(() => { f.state.sight = { map: 'prt_fild08', selfId: 10, entities: [{ id: 10, x: 100, y: 100 }, { id: 20, x: 99, y: 100 }], units: [], blocked: false }; f.step(16); });
  const made = await page.evaluate(() => f.eye.effect(12, 20, f.now(), false, { persistent: true }));
  assert.equal(made.count, 1, 'placed through sight');
  await loaded(page);
  const seen = await page.evaluate(() => { const before = f.counts.drawArrays, box = f.stepBox(1500), { win } = f.eye.field(); return { box, draws: f.counts.drawArrays - before, centre: win.x / 2 - 17.5 }; });
  assert.ok(seen.draws > 0, 'draw > 0');
  assert.ok(seen.box.painted > 100, 'non-transparent pixels on the layer');
  // One cell at 35 px (SpriteRenderer.js:88-89), 17.5 scene units, left of the window's centre: the ring is centred there and not 6 units off at the minimap's scale, and all of it fits inside the layer.
  const scale = seen.box.width / (390 / ZOOM);
  nearly((seen.box.left + seen.box.right) / 2 / scale, seen.centre, 'the ring is centred on the monster sight has');
}));
behavior('FX hook browser bottom and top size the cone the right way round', () => withEye(async page => {
  await page.evaluate(() => f.eye.effect(900, 20, f.now(), false, { until: f.now() + 3000 }));
  await loaded(page);
  const seen = await page.evaluate(() => ({ box: f.stepBox(100), feet: f.feet() }));
  const scale = seen.box.width / (390 / ZOOM);
  nearly(seen.box.left / scale, seen.feet.x - 2 * CELL, 'a straight tube of radius 2');
  nearly(seen.box.right / scale, seen.feet.x + 2 * CELL, 'a straight tube of radius 2');
  nearly(seen.box.bottom / scale, seen.feet.y + 2 * CELL, 'bottom ring near side');
  nearly(seen.box.top / scale, seen.feet.y - 6 * CELL, 'far side of the top ring, 4 cells up');
}));
behavior('FX hook browser until ends the effect on its own', () => withEye(async page => {
  const made = await page.evaluate(() => f.eye.effect(900, 20, f.now(), false, { until: f.now() + 800 }));
  assert.equal(made.count, 1);
  await loaded(page);
  assert.ok((await page.evaluate(() => f.stepBox(400))).painted > 0, 'alive before until');
  assert.ok((await page.evaluate(() => f.stepBox(400))).painted > 0, 'the end tick still draws (RBL EffectManager.js:547, Effects/Cylinder.js:370)');
  const after = await page.evaluate(() => { const box = f.stepBox(1); return { box, active: f.stats().active }; });
  assert.equal(after.active, 0);
  assert.equal(after.box.painted, 0, 'gone past until with no stop');
}));
behavior('FX hook browser persistent stays until stop', () => withEye(async page => {
  const made = await page.evaluate(() => f.eye.effect(900, 20, f.now(), false, { persistent: true }));
  await loaded(page);
  const later = await page.evaluate(() => { const painted = []; for (let n = 0; n < 12; n++) painted.push(f.stepBox(5000).painted); return painted; });
  assert.ok(later.every(painted => painted > 0), `sixty seconds on and still drawn: ${later}`);
  assert.equal(await page.evaluate(token => f.eye.stop(token), made.token), 1);
  assert.equal((await page.evaluate(() => f.stepBox(1))).painted, 0);
}));
behavior('FX hook browser a sound-only row plays and an old call keeps its count', () => withEye(async page => {
  const seen = await page.evaluate(() => {
    const start = f.now(), wavOnly = f.eye.effect(120, 20), sounds = f.state.sounds.map(({ wav, when, valid }) => ({ wav, when: when - start, valid: valid() }));
    return { wavOnly, sounds, ring: f.eye.effect(12, 20), spark: f.eye.effect(0, 20), guard: f.eye.effect(336, 20), nobody: f.eye.effect(12, 99), unknown: f.eye.effect(987654, 20), active: f.stats().active };
  });
  assert.equal(seen.wavOnly, 0, 'a sound is not an instance');
  assert.deepEqual(seen.sounds, [{ wav: 'effect/assasin_cloaking', when: 0, valid: true }]);
  assert.deepEqual([seen.ring, seen.spark, seen.guard, seen.nobody, seen.unknown], [1, 4, 3, 0, 0]);
  assert.equal(seen.active, 8);
}));
behavior('FX hook browser a ground position with no entity appears at its cell', () => withEye(async page => {
  const made = await page.evaluate(() => f.eye.effect(900, null, f.now(), false, { position: { x: 98, y: 99 }, until: f.now() + 3000 }));
  assert.equal(made.count, 1);
  await loaded(page);
  const seen = await page.evaluate(() => ({ box: f.stepBox(100), feet: f.feet() }));
  const scale = seen.box.width / (390 / ZOOM), ground = { x: seen.feet.x - 3 * CELL, y: seen.feet.y + CELL };
  assert.ok(seen.box.painted > 0);
  nearly(seen.box.left / scale, ground.x - 2 * CELL, 'three cells left of the actor');
  nearly(seen.box.bottom / scale, ground.y + 2 * CELL, 'one cell below the actor');
  assert.equal(await page.evaluate(() => f.eye.effect(900, null, f.now(), false, { x: 98, y: 99 })), 1, 'the bare cell form');
  assert.deepEqual(await page.evaluate(() => f.eye.effect(900, null, f.now())), 0, 'no actor and no cell');
}));
behavior('FX hook browser black texels are discarded like RBL\'s fragment shader', () => withEye(async page => {
  await page.evaluate(() => { f.state.fill = '#000'; f.eye.effect(900, 20, f.now(), false, { until: f.now() + 3000 }); });
  await loaded(page);
  assert.equal((await page.evaluate(() => f.stepBox(100))).painted, 0);
}));
behavior('FX hook browser sprites still draw and rows with repeat and tilt build in real GL', () => withEye(async page => {
  const seen = await page.evaluate(() => {
    f.eye.effect(12, 20, f.now(), false, { persistent: true });
    return { guard: f.eye.effect(336, 20), bash: f.eye.effect(16, 20), spark: f.eye.effect(0, 20) };
  });
  assert.deepEqual(seen, { guard: 3, bash: 19, spark: 4 });
  await loaded(page, 5);
  const frames = await page.evaluate(() => { const before = f.counts.drawArrays, one = f.stepBox(50), draws = f.counts.drawArrays - before; return { painted: one.painted, draws, active: f.stats().active }; });
  assert.ok(frames.painted > 0);
  assert.equal(frames.draws, frames.active, 'one draw per instance');
}));
// Effects/Cylinder.vs:32-33 multiplies a row vector by the matrix, so each screen axis is a dot with one column; Effects/Cylinder.js:315-347 builds the matrix with gl-matrix. Hand results, in cells:
// angleX 45: y' - z' = height * (cos + sin) and the ring's own z cancels. Screen up 4 * 1.4142 and nothing below the feet.
behavior('FX hook browser angleX turns the tube as RBL\'s matrix does', () => withEye(async page => {
  await page.evaluate(() => f.eye.effect(901, 20, f.now(), false, { until: f.now() + 3000 }));
  await loaded(page);
  const seen = await page.evaluate(() => ({ box: f.stepBox(100), feet: f.feet() }));
  const scale = seen.box.width / (390 / ZOOM);
  assert.ok(seen.box.painted > 0);
  nearly(seen.box.left / scale, seen.feet.x - 2 * CELL, 'radius 2 on x');
  nearly(seen.box.right / scale, seen.feet.x + 2 * CELL, 'radius 2 on x');
  nearly(seen.box.top / scale, seen.feet.y - 4 * Math.SQRT2 * CELL, 'height 4 stretched by the turn');
  nearly(seen.box.bottom / scale, seen.feet.y, 'nothing below the feet');
}));
// Effect 16's shape: angleX -90 then the camera's 60 is a turn of -30. y' - z' = -4 * .3660 - 2 * cos(a) * 1.3660 at the top, +/- 2 * 1.3660 at the bottom, lifted by posZ * cos 60 = .75.
behavior('FX hook browser angleX with fixedPerspective lands where RBL\'s camera tilt puts it', () => withEye(async page => {
  await page.evaluate(() => f.eye.effect(902, 20, f.now(), false, { until: f.now() + 3000 }));
  await loaded(page);
  const seen = await page.evaluate(() => ({ box: f.stepBox(100), feet: f.feet() }));
  const scale = seen.box.width / (390 / ZOOM), c = Math.cos(Math.PI / 6), s = .5;
  assert.ok(seen.box.painted > 0);
  nearly(seen.box.left / scale, seen.feet.x - 2 * CELL, 'radius 2 on x');
  nearly(seen.box.right / scale, seen.feet.x + 2 * CELL, 'radius 2 on x');
  nearly(seen.box.top / scale, seen.feet.y - (.75 + 4 * (c - s) + 2 * (c + s)) * CELL, 'far side of the top ring');
  nearly(seen.box.bottom / scale, seen.feet.y + (2 * (c + s) - .75) * CELL, 'near side of the bottom ring');
}));
// Effects/Cylinder.js:44-81: u runs with the angle, sin(2 pi u) is x, so the first half of the texture is the right of the ring. Effects/Cylinder.js:225-226: u, v follow the three position floats.
behavior('FX hook browser a texture wraps round the ring from RBL\'s UV', () => withEye(async page => {
  await page.evaluate(() => { f.state.split = true; f.eye.effect(900, 20, f.now(), false, { until: f.now() + 3000 }); });
  await loaded(page);
  const seen = await page.evaluate(() => { const p = f.feet(), width = f.layer().width, scale = width / (390 / 2), colours = f.stepColours(100, p.x * scale, 3 * scale); return { colours }; });
  const { left, right } = seen.colours;
  assert.ok(right[0] > 0, 'the first half of the texture, red, on the right');
  assert.equal(right[1], 0, 'no blue on the right');
  assert.ok(left[1] > 0, 'the second half, blue, on the left');
  assert.equal(left[0], 0, 'no red on the left');
}));
// Effects/Cylinder.fs:18-30 discards a texel with no alpha whatever its colour. Only a destination factor of zero (blendMode 1) can show the difference: it would black out what is under it.
behavior('FX hook browser a texel with no alpha is discarded whatever its colour', () => withEye(async page => {
  await page.evaluate(() => f.eye.effect(903, 20, f.now(), false, { until: f.now() + 3000 }));
  await loaded(page, 2);
  const seen = await page.evaluate(() => f.stepColours(100, 0, 0));
  assert.ok(seen.brightest > 200, `the row under it keeps its colour: ${seen.brightest}`);
}));
// MapRenderer.js:240 -> EffectManager.js:451-470.
behavior('FX hook browser a new map empties the layer, keeps the eye and does not come back', () => withEye(async page => {
  const made = await page.evaluate(() => f.eye.effect(900, 20, f.now(), false, { persistent: true }));
  assert.equal(made.count, 1);
  await loaded(page);
  assert.ok((await page.evaluate(() => f.stepBox(16))).painted > 0);
  const away = await page.evaluate(() => { f.state.map = 'other'; const box = f.stepBox(16); return { box, active: f.stats().active, enabled: f.stats().enabled, programs: f.stats().gl.programs }; });
  assert.equal(away.box.painted, 0);
  assert.deepEqual([away.active, away.enabled, away.programs >= 1], [0, true, true]);
  const back = await page.evaluate(() => { f.state.map = 'prt_fild08'; const box = f.stepBox(16); return { box, active: f.stats().active, again: f.eye.effect(900, 20, f.now(), false, { until: f.now() + 1000 }).count }; });
  assert.deepEqual([back.box.painted, back.active, back.again], [0, 0, 1]);
}));
behavior('FX hook browser the button closes everything: no rAF, no draw, no texture, no revival', () => withEye(async page => {
  const made = await page.evaluate(() => f.eye.effect(12, 20, f.now(), false, { persistent: true }));
  await loaded(page);
  await page.evaluate(() => f.step(16));
  await page.click('#toggle');
  const closing = await page.evaluate(() => { const before = f.counts.drawArrays; for (let n = 0; n < 40 && f.queue.size; n++) f.step(32); return { draws: f.counts.drawArrays - before, queue: f.queue.size, phase: f.eye.state().phase, stats: f.stats() }; });
  assert.equal(closing.draws, 0, 'no draw inside the 0.9 s');
  assert.equal(closing.queue, 0, 'rAF stopped');
  assert.equal(closing.phase, 'closed');
  assert.deepEqual([closing.stats.active, closing.stats.gl.textures, closing.stats.gl.programs, closing.stats.gl.buffers], [0, 0, 0, 0]);
  const idle = await page.evaluate(token => {
    const raf = f.counts.raf, draws = f.counts.drawArrays;
    for (let n = 0; n < 5; n++) f.step(16);
    return { raf: f.counts.raf - raf, draws: f.counts.drawArrays - draws, effect: f.eye.effect(12, 20), held: f.eye.effect(12, 20, f.now(), false, { persistent: true }), stop: f.eye.stop(token) };
  }, made.token);
  assert.deepEqual(idle, { raf: 0, draws: 0, effect: 0, held: { count: 0, token: null }, stop: 0 });
  await openEye(page);
  const reopened = await page.evaluate(() => { f.step(16); return { active: f.stats().active, phase: f.eye.state().phase }; });
  assert.deepEqual(reopened, { active: 0, phase: 'open' }, 'not revived');
  assert.equal((await page.evaluate(() => f.stepBox(16))).painted, 0, 'and not on the layer');
  assert.equal(await page.evaluate(() => f.eye.effect(12, 20)), 1, 'the eye works again');
}));
behavior('FX hook browser performance: a persistent cylinder adds one draw and builds nothing per frame', () => withEye(async page => {
  const hits = () => page.evaluate(() => { f.eye.effect(0, 20); f.eye.effect(1, 20); });
  const frame = () => page.evaluate(() => {
    const names = ['createTexture', 'createBuffer', 'createProgram', 'createShader', 'createVertexArray', 'bufferData', 'texImage2D'];
    const before = { ...f.counts };
    f.step(1);
    return { draws: f.counts.drawArrays - before.drawArrays, built: names.reduce((sum, name) => sum + f.counts[name] - before[name], 0), active: f.stats().active };
  });
  await hits();
  await loaded(page, 2);
  const a = await frame();
  assert.ok(a.draws > 0, 'A draws');
  assert.equal(a.built, 0);
  const made = await page.evaluate(() => f.eye.effect(900, 20, f.now(), false, { persistent: true }));
  await loaded(page, 3);
  const b = await frame();
  assert.equal(b.draws, a.draws + 1, 'one more draw');
  assert.equal(b.built, 0, 'no resource built in a frame');
  assert.equal(b.active, a.active + 1);
  await page.evaluate(token => f.eye.stop(token), made.token);
  await page.click('#toggle');
  const closed = await page.evaluate(() => { const before = f.counts.drawArrays; for (let n = 0; n < 40 && f.queue.size; n++) f.step(32); return { draws: f.counts.drawArrays - before, queue: f.queue.size }; });
  assert.deepEqual(closed, { draws: 0, queue: 0 });
}));

// M36: what only real pixels can see. The engine and eye decisions die in scripts/test-g211-fx-mutations.mjs, through the fixture's recording GL.
const self = fileURLToPath(import.meta.url), glFile = 'odin-fx-gl.mjs';
const TURNED = 'vec3 w = vec3(dot(v, uTurn[0].xyz), dot(v, uTurn[1].xyz), dot(v, uTurn[2].xyz));';
const TRANSPOSED = 'vec3 w = vec3(dot(v, vec3(uTurn[0].x, uTurn[1].x, uTurn[2].x)), dot(v, vec3(uTurn[0].y, uTurn[1].y, uTurn[2].y)), dot(v, vec3(uTurn[0].z, uTurn[1].z, uTurn[2].z)));';
const SHADER_MUTANTS = [
  { name: 'vertex-up-flipped', test: 'FX hook browser effect 12 draws at the caster\'s feet and stop empties the next frame', edits: [['uShape.w * vec2(w.x, w.y - w.z)', 'uShape.w * vec2(w.x, w.z - w.y)']] },
  { name: 'vertex-x-flipped', test: 'FX hook browser a ground position with no entity appears at its cell', edits: [['uShape.w * vec2(w.x, w.y - w.z)', 'uShape.w * vec2(-w.x - 8.0, w.y - w.z)']] },
  { name: 'vertex-ignores-cell', test: 'FX hook browser effect 12 draws at the caster\'s feet and stop empties the next frame', edits: [['uPlace + uShape.w * vec2', 'uPlace + vec2']] },
  { name: 'vertex-ignores-place', test: 'FX hook browser effect 12 draws at the caster\'s feet and stop empties the next frame', edits: [['vec2 p = uPlace + uShape.w', 'vec2 p = uShape.w']] },
  { name: 'vertex-bottom-top-swapped', test: 'FX hook browser effect 12 draws at the caster\'s feet and stop empties the next frame', edits: [['mix(uShape.x, uShape.y, aPosition.z)', 'mix(uShape.y, uShape.x, aPosition.z)']] },
  { name: 'vertex-height-dropped', test: 'FX hook browser bottom and top size the cone the right way round', edits: [['- vec3(0.0, uShape.z * aPosition.z, 0.0)', '']] },
  { name: 'vertex-height-on-bottom', test: 'FX hook browser effect 12 draws at the caster\'s feet and stop empties the next frame', edits: [['uShape.z * aPosition.z, 0.0)', 'uShape.z * (1.0 - aPosition.z), 0.0)']] },
  { name: 'fragment-black-kept', test: 'FX hook browser black texels are discarded like RBL\'s fragment shader', edits: [[' || all(lessThan(texel.rgb, vec3(0.01)))', '']] },
  { name: 'mesh-program-restore-deleted', test: 'FX hook browser sprites still draw and rows with repeat and tilt build in real GL', edits: [['if (cmd.mesh) return drawCylinder(cmd);\n      if (onCylinder) restoreSprite();', 'if (cmd.mesh) return drawCylinder(cmd);']] },
  { name: 'draw-as-strip', test: 'FX hook browser effect 12 draws at the caster\'s feet and stop empties the next frame', edits: [['gl.drawArrays(gl.TRIANGLES, 0, cmd.mesh.count)', 'gl.drawArrays(gl.TRIANGLE_STRIP, 0, 4)']] },
  { name: 's-ignores-turn', test: 'FX hook browser angleX turns the tube as RBL\'s matrix does', edits: [[TURNED, 'vec3 w = v;']] },
  { name: 's-ignores-turn-with-tilt', test: 'FX hook browser angleX with fixedPerspective lands where RBL\'s camera tilt puts it', edits: [[TURNED, 'vec3 w = v;']] },
  { name: 's-turn-transposed', test: 'FX hook browser angleX turns the tube as RBL\'s matrix does', edits: [[TURNED, TRANSPOSED]] },
  { name: 's-turn-transposed-with-tilt', test: 'FX hook browser angleX with fixedPerspective lands where RBL\'s camera tilt puts it', edits: [[TURNED, TRANSPOSED]] },
  { name: 's-mesh-uv-offset', test: 'FX hook browser a texture wraps round the ring from RBL\'s UV', edits: [['gl.vertexAttribPointer(uv, 2, gl.FLOAT, false, 20, 12);', 'gl.vertexAttribPointer(uv, 2, gl.FLOAT, false, 20, 0);']] },
  { name: 's-mesh-position-size', test: 'FX hook browser effect 12 draws at the caster\'s feet and stop empties the next frame', edits: [['gl.vertexAttribPointer(position, 3, gl.FLOAT, false, 20, 0);', 'gl.vertexAttribPointer(position, 2, gl.FLOAT, false, 20, 0);']] },
  { name: 's-fragment-keeps-transparent', test: 'FX hook browser a texel with no alpha is discarded whatever its colour', edits: [['uColor.a == 0.0 || texel.a == 0.0 || ', 'uColor.a == 0.0 || ']] },
];
function runMutant(mutant) {
  const hook = `
    import { syncBuiltinESMExports } from 'node:module';
    import fs from 'node:fs';
    const edits = ${JSON.stringify(mutant.edits)}, read = fs.readFileSync;
    fs.readFileSync = function (file, ...rest) {
      let out = read.call(this, file, ...rest);
      const name = (file instanceof URL ? file.pathname : String(file));
      if (typeof out === 'string' && name.endsWith(${JSON.stringify(glFile)})) {
        for (const [from, to] of edits) {
          if (out.split(from).length !== 2) { console.log('MUTANT_ANCHOR_DRIFT'); process.exit(3); }
          out = out.replace(from, () => to);
        }
        console.log('MUTANT_APPLIED');
      }
      return out;
    };
    syncBuiltinESMExports();`;
  const pattern = `^${mutant.test.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')}$`;
  const env = { ...process.env, NODE_OPTIONS: '--max-old-space-size=1024' };
  delete env.NODE_TEST_CONTEXT;
  return spawnSync(process.execPath, ['--import', 'data:text/javascript,' + encodeURIComponent(hook), '--test-name-pattern', pattern, self], { encoding: 'utf8', windowsHide: true, timeout: 90000, maxBuffer: 4 * 1024 * 1024, env });
}
void test('FX hook browser every shader and state mutant dies on real pixels', { timeout: 1200000 }, () => {
  const survivors = [];
  // One at a time: never more than one mutant browser next to the tests' own.
  for (const mutant of SHADER_MUTANTS) {
    const child = runMutant(mutant), output = child.stdout + child.stderr;
    const killed = child.status === 1 && !child.error && !child.signal && output.includes('MUTANT_APPLIED') && /AssertionError/.test(output) && !/MUTANT_ANCHOR_DRIFT|SyntaxError|ReferenceError/.test(output);
    console.log(`${killed ? 'KILLED' : child.signal || child.error ? 'TIMEOUT' : 'NOT_KILLED'} browser:${mutant.name} status=${child.status}`);
    if (!killed) survivors.push(`${mutant.name}\n${output.slice(-1500)}`);
  }
  assert.deepEqual(survivors, []);
});
const REPO = fileURLToPath(new URL('../', import.meta.url));
void test('FX hook every engine, GL and eye mutant dies from a public entry', { timeout: 1800000 }, async () => {
  const scope = scopeDecision({ inputs: HOOK_INPUTS, cwd: REPO });
  if (scope.skip) { console.log(`SKIP_NOT_TOUCHED ${scope.files}`); return; }
  console.log(`MUTATION_TABLE_RUNS ${scope.reason} ${scope.touched.join(' ')}`);
  const control = await runControl();
  assert.equal(control.status, 0, `the cases must be green before a failure can count as a kill\n${control.output.slice(-3000)}`);
  // A recorder that writes nothing leaves nothing to miss (review R3 MINOR-3): it must have seen a module through the loader and a classic script through readFileSync.
  const seen = control.loaded.map(item => String(item).replaceAll('\\', '/'));
  assert.ok(seen.some(item => item.startsWith('file:') && item.endsWith('/ops/ro-stack/dashboard/archive/self-written/odin-fx-engine.mjs')), 'the module loader was recorded');
  assert.ok(seen.some(item => !item.startsWith('file:') && item.endsWith('/ops/ro-stack/dashboard/app.js')), 'readFileSync was recorded');
  assert.deepEqual(missingInputs({ loaded: control.loaded, inputs: HOOK_INPUTS, root: REPO }), [], 'HOOK_INPUTS must cover every file the cases load, or the skip above can be wrong');
  // R3 MINOR-9: G211_FX_HOOK_PART=k/n runs every n-th row from k, so a table that does not fit one time limit can be run in parts (every row is in exactly one part).
  const [k, n] = (process.env.G211_FX_HOOK_PART ?? '0/1').split('/').map(Number);
  assert.ok(Number.isInteger(k) && Number.isInteger(n) && n >= 1 && k >= 0 && k < n, 'G211_FX_HOOK_PART is k/n with 0 <= k < n');
  const rows = HOOK_MUTANTS.filter((_, index) => index % n === k);
  const results = await runMutants(rows, result => console.log(`${result.verdict} ${result.name} status=${result.status} by=${result.by} quick=${result.quick}`));
  assert.equal(results.length, rows.length);
  assert.deepEqual(results.filter(result => result.verdict !== 'KILLED').map(result => `${result.verdict} ${result.name}`), []);
});
// Review R3 MAJOR-2: a case that failed for its machine's reasons is no kill. Each row is a real child running one real case of the table.
void test('FX hook the table counts a failed case as a kill only when the mutant failed it', { timeout: 300000 }, async () => {
  const scope = scopeDecision({ inputs: HOOK_INPUTS, cwd: REPO });
  if (scope.skip) { console.log(`SKIP_NOT_TOUCHED ${scope.files}`); return; }
  const wrong = [];
  for (const row of ENVIRONMENT_CHILDREN) {
    const got = classify(row.mutant, await row.run());
    console.log(`${got.verdict} ${row.mutant.name} ${got.reason}`);
    if (got.verdict !== row.verdict || !row.reason.test(got.reason)) wrong.push(`${row.label}: ${got.verdict} ${got.reason}`);
  }
  assert.deepEqual(wrong, []);
});
