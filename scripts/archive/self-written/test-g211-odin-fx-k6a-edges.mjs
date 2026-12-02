// G8L-211 Odin K6a edges: what the frame-by-frame Legacy comparison (test-g211-odin-fx-k6a.mjs) does not reach. File limits and lying headers,
// every SPR/ACT version branch, the atlas layout, the GL batch's failure and context-loss paths, draw order across programs and pooled reuse.
// Each case names the RBL line it holds us to, or says that the rule is ours (a limit RBL does not have).
import assert from 'node:assert/strict';
import test from 'node:test';
import { countingGl, mountEngine, realData, settled } from './lib/odin-fx-k6a-host.mjs';
import { actBytes, sampleSprite, sprBytes } from './lib/odin-fx-k6a-files.mjs';
import { legacyFiles, legacyMissing, loadLegacy } from './lib/odin-fx-k6a-legacy.mjs';

const SPRITE = globalThis.roOdinFxSprite, LIMIT = SPRITE.LIMIT, T0 = 1000;
const missing = legacyMissing();
const one = (width, height, index = 1) => ({ width, height, pixels: new Array(width * height).fill(index) });
const act = (extra = {}) => actBytes({ version: 2.0, actions: [{ animations: [[{ x: 0, y: 0, index: 0, mirror: false }]] }], ...extra });
const spr = (extra = {}) => sprBytes({ version: 2.0, indexed: [one(2, 2)], ...extra });
const throwsLike = (run, pattern, why) => assert.throws(run, error => pattern.test(error.message), why);
// Every frame box sits inside the atlas with its 1 px clear gutter, and no two boxes (with gutters) overlap.
function assertLayout(label, d) {
  const boxes = d.frames.map(f => ({ x: Math.round(f.u0 * d.width), y: Math.round(f.v0 * d.height), w: f.w, h: f.h }));
  boxes.forEach((b, i) => {
    assert.ok(b.x >= 1 && b.y >= 1 && b.x + b.w + 1 <= d.width && b.y + b.h + 1 <= d.height, `${label} frame ${i} ${JSON.stringify(b)} inside ${d.width}x${d.height}`);
    for (let j = 0; j < i; j++) {
      const o = boxes[j], apart = b.x - 1 >= o.x + o.w + 1 || o.x - 1 >= b.x + b.w + 1 || b.y - 1 >= o.y + o.h + 1 || o.y - 1 >= b.y + b.h + 1;
      assert.ok(apart || !b.w || !b.h || !o.w || !o.h, `${label} frames ${j} and ${i} overlap`);
    }
  });
}

// ---------- decode: headers, truncation, limits (ours: LIMIT, RBL has none) ----------
void test('K6a decode: a wrong magic, a short file or a negative size is refused by name, never read past its end', () => {
  const good = spr(), badSpr = Uint8Array.from(good); badSpr[1] = 88;
  throwsLike(() => SPRITE.decode(badSpr, act()), /SPR header/, "'SX' is not a sprite");
  const firstBad = Uint8Array.from(good); firstBad[0] = 88;
  throwsLike(() => SPRITE.decode(firstBad, act()), /SPR header/, "'XP' is not a sprite");
  const badAct = Uint8Array.from(act()); badAct[1] = 88;
  throwsLike(() => SPRITE.decode(good, badAct), /ACT header/);
  const firstAct = Uint8Array.from(act()); firstAct[0] = 88;
  throwsLike(() => SPRITE.decode(good, firstAct), /ACT header/);
  // 2.0 raw frame of 5x7 with 10 bytes, then nothing: the frame read is past the end.
  throwsLike(() => SPRITE.decode(Uint8Array.from([83, 80, 0, 2, 1, 0, 0, 0, 5, 0, 7, 0, ...new Array(10).fill(1)]), act()), /truncated/);
  // An ACT 2.2 missing the last byte of its last delay.
  const delay = actBytes({ version: 2.2, actions: [{ animations: [[{ x: 0, y: 0, index: 0, mirror: false }]] }] });
  throwsLike(() => SPRITE.decode(good, delay.subarray(0, delay.length - 1)), /truncated/);
  // An RGBA frame of -2 x 3: a negative byte count is refused, not read backwards.
  const negative = sprBytes({ version: 2.1, rgba: [{ width: -2, height: 3, abgr: [] }] });
  throwsLike(() => SPRITE.decode(negative, act()), /truncated/);
});
void test('K6a decode: frame, action, animation, layer, anchor and sound counts stop at their limit and not one before', () => {
  const frames = n => sprBytes({ version: 2.0, indexed: Array.from({ length: n }, () => one(1, 1)) });
  assert.equal(SPRITE.decode(frames(LIMIT.frames), act()).frames.length, LIMIT.frames);
  throwsLike(() => SPRITE.decode(frames(LIMIT.frames + 1), act()), /frame count/);
  const mixed = sprBytes({ version: 2.1, indexed: Array.from({ length: LIMIT.frames }, () => one(1, 1)), rgba: [{ width: 1, height: 1, abgr: [255, 1, 2, 3] }] });
  throwsLike(() => SPRITE.decode(mixed, act()), /frame count/, 'indexed and RGBA frames count together');
  const actions = n => actBytes({ version: 2.0, actions: Array.from({ length: n }, () => ({ animations: [[]] })) });
  assert.equal(SPRITE.decode(spr(), actions(LIMIT.actions)).actions.length, LIMIT.actions);
  throwsLike(() => SPRITE.decode(spr(), actions(LIMIT.actions + 1)), /action count/);
  const animations = n => actBytes({ version: 2.0, actions: [{ animations: Array.from({ length: n }, () => []) }] });
  assert.equal(SPRITE.decode(spr(), animations(LIMIT.animations)).actions[0].animations.length, LIMIT.animations);
  throwsLike(() => SPRITE.decode(spr(), animations(LIMIT.animations + 1)), /animation count/);
  const layers = n => actBytes({ version: 2.0, actions: [{ animations: [Array.from({ length: n }, () => ({ x: 0, y: 0, index: 0, mirror: false }))] }] });
  assert.equal(SPRITE.decode(spr(), layers(LIMIT.layers)).actions[0].animations[0].length, LIMIT.layers);
  throwsLike(() => SPRITE.decode(spr(), layers(LIMIT.layers + 1)), /layer count/);
  const at = extra => actBytes({ version: 2.4, actions: [{ animations: [[{ x: 0, y: 0, index: 0, mirror: false }]] }], ...extra });
  assert.equal(SPRITE.decode(spr(), at({ anchors: LIMIT.layers })).actions.length, 1);
  assert.equal(SPRITE.decode(spr(), at({ anchors: 0 })).actions.length, 1);
  throwsLike(() => SPRITE.decode(spr(), at({ anchors: LIMIT.layers + 1 })), /anchors/);
  throwsLike(() => SPRITE.decode(spr(), at({ anchors: -1, bytes: false })), /anchors/);
  assert.equal(SPRITE.decode(spr(), at({ sounds: LIMIT.actions })).actions.length, 1);
  assert.equal(SPRITE.decode(spr(), at({ sounds: 0 })).actions.length, 1);
  throwsLike(() => SPRITE.decode(spr(), at({ sounds: LIMIT.actions + 1 })), /sounds/);
  throwsLike(() => SPRITE.decode(spr(), at({ version: 2.2, sounds: -1, bytes: false })), /sounds/);
  throwsLike(() => SPRITE.decode(spr(), at({ version: 2.1, sounds: -1, bytes: false })), /sounds/, 'a 2.1 ACT ends with its sounds, and they are checked too');
  throwsLike(() => SPRITE.decode(spr(), actBytes({ version: 2.0, actions: [] })), /no action/, 'an ACT with no action has nothing to draw');
});
void test('K6a decode: SPR 1.0 has no palette (an indexed frame is refused), 1.1 has no RGBA count; an RGBA-only file needs none', () => {
  throwsLike(() => SPRITE.decode(sprBytes({ version: 1.0, indexed: [one(2, 2)] }), act()), /palette/);
  const old = SPRITE.decode(sprBytes({ version: 1.1, indexed: [one(2, 2, 3)], palette: Array.from({ length: 256 }, (_, i) => [i, 2, 1, 0]) }), act());
  assert.equal(old.frames.length, 1);
  assert.deepEqual(Array.from(old.rgba.subarray(((1 * old.width) + 1) * 4, ((1 * old.width) + 1) * 4 + 4)), [3, 2, 1, 255], 'index 3 from the palette, opaque');
  const rgbaOnly = SPRITE.decode(sprBytes({ version: 2.1, rgba: [{ width: 1, height: 1, abgr: [200, 1, 2, 3] }] }), act());
  assert.equal(rgbaOnly.rgbaBase, 0);
  assert.deepEqual(Array.from(rgbaOnly.rgba.subarray(((1 * rgbaOnly.width) + 1) * 4, ((1 * rgbaOnly.width) + 1) * 4 + 4)), [3, 2, 1, 200]);
});
void test('K6a legacy: SPR 1.1/2.0/2.1 (with a literal 0 0 pair) and ACT 2.0-2.5 decode as Sprite.js / Action.js do', { skip: missing, timeout: 60000 }, async () => {
  const L = await loadLegacy();
  // RLE '0 0' (Sprite.js:139-147): a zero whose count is zero writes one zero; '0 3' three.
  const rle = { width: 3, height: 3, pixels: [], rle: [7, 0, 0, 9, 0, 3, 5, 6, 8] };
  const cases = [['spr1.1', sprBytes({ version: 1.1, indexed: [one(3, 2, 4), one(1, 1, 9)] })], ['spr2.1 0-0', sprBytes({ version: 2.1, indexed: [rle, one(1, 1, 2)] })],
    ['spr2.0', sprBytes({ version: 2.0, indexed: [one(1, 1), one(3, 1, 0)] })]];
  for (const [label, bytes] of cases) for (const version of [2.0, 2.1, 2.2, 2.3, 2.4, 2.5]) {
    const actFile = sampleSprite(7, { act: version }).act, ours = SPRITE.decode(bytes, actFile), legacy = legacyFiles(L, bytes, actFile);
    ours.frames.forEach((box, i) => {
      const want = legacy.spr.frames[i], x0 = Math.round(box.u0 * ours.width), y0 = Math.round(box.v0 * ours.height);
      assert.deepEqual([box.w, box.h], [want.width, want.height], `${label} frame ${i}`);
      for (let y = 0; y < want.height; y++) for (let x = 0; x < want.width; x++) for (let k = 0; k < 4; k++) {
        assert.equal(ours.rgba[((y0 + y) * ours.width + x0 + x) * 4 + k], want.data[(y * want.width + x) * 4 + k], `${label} frame ${i} ${x},${y}.${k}`);
      }
    });
    assert.deepEqual(ours.actions.map(a => [a.delay, a.animations.map(layers => layers.map(l => [l.x, l.y, l.index, l.mirror, l.sx, l.sy, l.angle, l.type, l.r, l.g, l.b, l.a]))]),
      legacy.act.actions.map(a => [a.delay, a.animations.map(n => n.layers.map(w => [w.pos[0], w.pos[1], w.index, w.is_mirror, w.scale[0], w.scale[1], w.angle, w.spr_type, ...w.color]))]), `${label} act ${version}`);
  }
});

// ---------- the atlas (ours: RBL keeps a texture per frame) ----------
void test('K6a atlas: boxes keep their gutter inside the atlas, never overlap, and the atlas is no taller than wide below the edge', () => {
  const files = [['sample', sampleSprite(1).spr], ['255 wide', spr({ indexed: [one(255, 3), one(2, 2)] })],
    ['43 narrow', spr({ indexed: Array.from({ length: 50 }, () => one(4, 4)) })], ['two shelves', spr({ indexed: [one(100, 30), one(100, 70), one(100, 5), one(1, 1)] })],
    ['300 small', spr({ indexed: Array.from({ length: 300 }, () => one(16, 16)) })], ['1 px and empty', spr({ indexed: [one(1, 1), one(0, 0), one(1, 5), one(3, 0)] })]];
  for (const [label, bytes] of files) {
    const d = SPRITE.decode(bytes, act());
    assertLayout(label, d);
    assert.ok(d.height <= d.width, `${label}: ${d.width}x${d.height}`);
  }
  // Rows of 130 + 66 + 34 + 18 + 4 + 4 = 256 at 256 wide: square, so it stays 256.
  const square = SPRITE.decode(spr({ indexed: [one(128, 128), one(128, 64), one(128, 32), one(128, 16), one(128, 2), one(128, 2)] }), act());
  assert.deepEqual([square.width, square.height], [256, 256]);
  const tiny = SPRITE.decode(spr({ indexed: [one(1, 1), one(0, 0)] }), act());
  assert.deepEqual(tiny.frames.map(f => [f.w, f.h]), [[1, 1], [0, 0]], 'Sprite.js compile: a 1 px frame is a 1 px box, an empty one is empty');
});
void test('K6a atlas: past 4096 px either way the file is refused (every WebGL2 device takes 4096)', () => {
  throwsLike(() => SPRITE.decode(spr({ indexed: [one(4095, 1)] }), act()), /atlas size/, 'a 4096 box and its gutter need 4098');
  throwsLike(() => SPRITE.decode(spr({ indexed: [one(1, 4000)] }), act()), /atlas size/, 'a 4096 tall box and its gutter need 4098');
});

// ---------- load, paths, the 2D helpers against TwoDEffect.js's own ----------
void test('K6a load: a failed fetch is refused with its status; a good one decodes', async () => {
  const fetch = globalThis.fetch, bytes = sampleSprite(2);
  try {
    globalThis.fetch = async url => url.endsWith('.spr') ? { ok: true, arrayBuffer: async () => bytes.spr.slice().buffer } : { ok: false, status: 404 };
    await assert.rejects(SPRITE.load('/a.spr', '/a.act'), /HTTP 404/);
    globalThis.fetch = async url => ({ ok: true, arrayBuffer: async () => (url.endsWith('.spr') ? bytes.spr : bytes.act).slice().buffer });
    assert.equal((await SPRITE.load('/a.spr', '/a.act')).actions.length, 2);
  } finally { globalThis.fetch = fetch; }
});
void test('K6a paths: a row is worked out once (the same object every spawn) and lowercased as the asset record keys it', () => {
  const d = { file: 'Effect/A' };
  assert.equal(SPRITE.paths(d), SPRITE.paths(d));
  assert.deepEqual({ ...SPRITE.paths(d) }, { spr: 'data/sprite/\uc774\ud329\ud2b8/effect/a.spr', act: 'data/sprite/\uc774\ud329\ud2b8/effect/a.act' });
});
void test('K6a legacy: fade and pulse are TwoDEffect.js twoDAlpha / twoDPulse (alphaMax 1) on every boundary', { skip: missing }, async () => {
  await loadLegacy();
  const mod = await import('file:///' + (process.env.ODIN_LEGACY_ROOT || 'E:/codex-task-data/upstream/roBrowserLegacy').replaceAll('\\', '/') + '/src/Renderer/Effects/TwoDEffect.js');
  let checked = 0;
  for (const fadeInMs of [undefined, 0, 100, -5]) for (const fadeOutStartMs of [undefined, -1, 0, 200, 999.5, 1000.5]) for (const span of [1000, 150]) {
    for (const age of [0, 50, 99.5, 100, 150, 199, 200, 201, 999.75, 1000, 1001]) {
      const d = { fadeInMs, fadeOutStartMs }, ours = SPRITE.fade(d, age, span), want = mod.twoDAlpha({ alphaMax: 1, fadeInMs, fadeOutStartMs }, age, span);
      assert.ok(Math.abs((ours < 0 ? 1 : Math.min(Math.max(ours, 0), 1)) - want) < 1e-12, `fade ${JSON.stringify(d)} age=${age} span=${span}: ${ours} vs ${want}`);
      checked++;
    }
  }
  for (const sizePulse of [undefined, null, { amount: 0.05, degPerTick: 3 }, { amount: 0.3, degPerTick: -7 }]) for (const phase of [0, 90, 359]) for (const age of [0, 16, 1000]) {
    assert.ok(Math.abs(SPRITE.pulse({ sizePulse }, phase, age) - mod.twoDPulse({ sizePulse, pulsePhase: phase }, age)) < 1e-12, `pulse ${JSON.stringify(sizePulse)} ${phase} ${age}`);
    checked++;
  }
  assert.ok(checked > 500);
});

// ---------- the engine around SPR rows ----------
const rowData = (rows, assets = {}) => ({ ...realData, effects: { ...realData.effects, ...rows }, assets: { ...realData.assets, ...assets }, missing: [] });
const FOLDER = 'data/sprite/\uc774\ud329\ud2b8/';
const SAMPLE = sampleSprite(9), SPR_ASSETS = { [`${FOLDER}k6a.spr`]: '/k6a.spr', [`${FOLDER}k6a.act`]: '/k6a.act' };
const sampleAssets = (sample = SAMPLE) => new Map([['/k6a.spr', sample.spr], ['/k6a.act', sample.act]]);
const sprRow = extra => ({ type: 'SPR', file: 'K6A', attachedEntity: true, ...extra });
const twoD = extra => ({ type: '2D', file: 'effect/lens1.tga', duration: 3000, size: 50, alphaMax: 1, ...extra });
const threeD = extra => ({ type: '3D', file: 'effect/lens1.tga', duration: 3000, size: 50, alphaMax: 1, ...extra });
const CYL = { type: 'CYLINDER', textureName: 'ring_blue', duration: 3000, alphaMax: 1, height: 2, topSize: 1, bottomSize: 1 };
const ready = async () => { await settled(); await settled(); };
const programs = draws => draws.map(d => `${d.kind}/${d.program}`);

void test('K6a engine: FUNC and other untyped rows still draw nothing; an SPR whose ACT is there but not its SPR names the SPR', () => {
  const m = mountEngine({ data: rowData({ 900: [{ type: 'FUNC' }], 901: [{ type: 'QuadHorn', file: 'x' }], 902: [sprRow({ file: 'onlyact' })] }, { [`${FOLDER}onlyact.act`]: '/o.act' }) });
  assert.equal(m.fx.spawn(900, 1, T0), 0);
  assert.equal(m.fx.spawn(901, 1, T0), 0);
  assert.equal(m.fx.spawn(902, 1, T0), 0);
  assert.deepEqual(m.diagnoses.filter(([code]) => code === 'missing-asset').map(([, path]) => path), [`${FOLDER}onlyact.spr`]);
});
void test('K6a engine: one draw order through three programs: SPR, 2D, cylinder, SPR each draw by their own program, steady frames switch only where the kind changes', async () => {
  const data = rowData({ 900: [sprRow({ repeat: true, stackable: true })], 901: [twoD()], 902: [CYL] }, SPR_ASSETS);
  const m = mountEngine({ data, assets: sampleAssets() });
  m.fx.spawn(900, 1, T0); m.fx.spawn(901, 1, T0); m.fx.spawn(902, 1, T0); m.fx.spawn(900, 1, T0);
  await ready();
  for (let t = T0; t < T0 + 200; t += 16) assert.deepEqual(programs(m.frame(t)), ['batch/batch', 'quad/sprite', 'cylinder/cylinder', 'batch/batch'], `t=${t}`);
  // A cylinder straight after a batch, then a batch again: each switches to its own program.
  const n = mountEngine({ data, assets: sampleAssets() });
  n.fx.spawn(900, 1, T0); n.fx.spawn(902, 1, T0); n.fx.spawn(900, 1, T0);
  await ready();
  for (let t = T0; t < T0 + 100; t += 16) assert.deepEqual(programs(n.frame(t)), ['batch/batch', 'cylinder/cylinder', 'batch/batch'], `t=${t}`);
  const before = m.double.total(['useProgram']);
  m.frame(T0 + 300);
  assert.ok(m.double.total(['useProgram']) - before <= 5, 'begin() back to the sprite program, then one switch per change of kind');
});
void test('K6a engine: 2D quads after an SPR is placed (and before it is drawn) still draw with the sprite program; a 2D-only frame switches no program', async () => {
  const m = mountEngine({ data: rowData({ 900: [sprRow({ repeat: true })], 901: [twoD()] }, SPR_ASSETS), assets: sampleAssets() });
  m.fx.spawn(901, 1, T0);
  await ready();
  m.frame(T0); m.frame(T0 + 16);
  const steady = m.double.total(['useProgram']);
  m.frame(T0 + 32); m.frame(T0 + 48);
  assert.equal(m.double.total(['useProgram']), steady, 'a 2D-only frame sends no program');
  m.fx.spawn(900, 1, T0 + 50); // builds the batch program here, between frames
  assert.deepEqual(programs(m.frame(T0 + 64)), ['quad/sprite'], 'the SPR file is still loading; the quad keeps its own program');
  await ready();
  assert.deepEqual(programs(m.frame(T0 + 80)), ['quad/sprite', 'batch/batch']);
  m.fx.spawn(901, 1, T0 + 90);
  await ready();
  assert.deepEqual(programs(m.frame(T0 + 96)), ['quad/sprite', 'batch/batch', 'quad/sprite'], 'a quad after a batch switches back');
});
void test('K6a engine: the viewport uniform goes to the program it belongs to when the scene is resized after an SPR-only frame', async () => {
  const m = mountEngine({ data: rowData({ 900: [sprRow({ repeat: true })] }, SPR_ASSETS), assets: sampleAssets() });
  m.fx.spawn(900, 1, T0);
  await ready();
  m.frame(T0);
  m.double.uniforms.length = 0;
  m.resize(640);
  m.frame(T0 + 16);
  const viewport = m.double.uniforms.filter(u => u.name === 'uViewport');
  assert.ok(viewport.length >= 1);
  assert.equal(viewport[0].program, 'sprite', 'begin() sizes the sprite program, not the batch program the last frame ended on');
});
void test('K6a engine: an SPR owner out of view draws nothing but keeps its clock; an owner that is gone draws nothing and does not throw', async () => {
  const anchors = new Map([[1, { x: -9000, y: 400 }]]);
  const m = mountEngine({ data: rowData({ 900: [sprRow()] }, SPR_ASSETS), assets: sampleAssets(), anchors });
  m.fx.spawn(900, 1, T0);
  await ready();
  assert.deepEqual(m.frame(T0), []);
  assert.equal(m.fx.stats().active, 1);
  m.frame(T0 + 225);
  m.frame(T0 + 226);
  assert.equal(m.fx.stats().active, 0, 'renderAttachment advances an unseen attachment too: it ends after its last frame');
  anchors.set(1, { x: 400, y: 400 });
  assert.equal(m.fx.spawn(900, 1, T0 + 300), 1);
  await ready();
  anchors.delete(1); // the owner leaves after the row is placed
  assert.deepEqual(m.frame(T0 + 300), []);
  assert.equal(m.fx.stats().active, 1, 'its clock still runs');
});
void test('K6a engine: a clock before the SPR start draws nothing and keeps the attachment (EntityAttachments.js:241); forward again it draws', async () => {
  const m = mountEngine({ data: rowData({ 900: [sprRow({ repeat: true })] }, SPR_ASSETS), assets: sampleAssets() });
  m.fx.spawn(900, 1, T0);
  await ready();
  assert.equal(m.frame(T0 + 100).length, 1);
  assert.equal(m.frame(T0 + 50).length, 0);
  assert.equal(m.fx.stats().active, 1);
  assert.equal(m.frame(T0 + 116).length, 1);
});
void test('K6a engine: a held SPR without repeat loops like a persistent attachment (EntityAttachments.js:214) until a duration it has (:324)', async () => {
  const m = mountEngine({ data: rowData({ 900: [sprRow()], 901: [sprRow({ duration: 300 })], 902: [sprRow({ repeat: false })] }, SPR_ASSETS), assets: sampleAssets() });
  for (const id of [900, 901, 902]) m.fx.hold(id, 1, T0, false, undefined, undefined, true);
  await ready();
  const alive = t => { m.frame(t); return m.fx.stats().effects.map(e => e.effectId); };
  assert.deepEqual(alive(T0), [900, 901, 902]);
  alive(T0 + 250);
  assert.deepEqual(alive(T0 + 299), [900, 901], 'repeat: false on the row wins over the holder (EffectManager.js:716-721): it ends after its last frame');
  for (let t = T0 + 300; t < T0 + 1500; t += 50) assert.deepEqual(alive(t), [900], `t=${t}: a held row with no duration keeps looping; 300 ms was the other's`);
});
void test('K6a engine: duplicates, other rows of the effect and other effects are not the uid an SPR replaces (EffectManager.js:206-207)', async () => {
  const m = mountEngine({ data: rowData({ 900: [sprRow({ duplicate: 2, timeBetweenDupli: 0 })], 901: [twoD({ attachedEntity: true }), sprRow()], 903: [sprRow()] }, SPR_ASSETS), assets: sampleAssets() });
  assert.equal(m.fx.spawn(900, 1, T0), 2);
  assert.equal(m.fx.spawn(901, 1, T0), 2);
  assert.equal(m.fx.spawn(903, 1, T0), 1);
  await ready();
  m.frame(T0);
  assert.deepEqual(m.fx.stats().effects.map(e => e.effectId).sort(), [900, 900, 901, 901, 903]);
});
void test('K6a engine: an SPR action with no animation draws nothing and the attachment goes (RBL would throw on animations[-1], EntityAttachments.js:332-333)', async () => {
  const empty = { spr: SAMPLE.spr, act: actBytes({ version: 2.0, actions: [{ animations: [] }] }) };
  const m = mountEngine({ data: rowData({ 900: [sprRow()], 901: [sprRow({ repeat: true })] }, SPR_ASSETS), assets: sampleAssets(empty) });
  m.fx.spawn(900, 1, T0); m.fx.spawn(901, 1, T0);
  await ready();
  assert.deepEqual(m.frame(T0), []);
  m.frame(T0 + 16);
  assert.equal(m.fx.stats().active, 0);
});
void test('K6a engine: a repeat SPR with duration 0 runs until its holder ends it, not for 0 ms (EntityAttachments.js:324)', async () => {
  const m = mountEngine({ data: rowData({ 900: [sprRow({ repeat: true, duration: 0 })] }, SPR_ASSETS), assets: sampleAssets() });
  m.fx.spawn(900, 1, T0);
  await ready();
  for (const t of [T0, T0 + 400, T0 + 2000]) assert.equal(m.frame(t).length, 1, `t=${t}`);
});
void test('K6a engine: layer UVs are the atlas box of the frame each layer names, an RGBA layer counted after the indexed frames', async () => {
  const d = SPRITE.decode(SAMPLE.spr, SAMPLE.act);
  const m = mountEngine({ data: rowData({ 900: [sprRow({ frame: 1, repeat: true })], 901: [sprRow({ repeat: true, stackable: true })] }, SPR_ASSETS), assets: sampleAssets() });
  m.fx.spawn(900, 1, T0);
  await ready();
  const uv = (draw, n) => [0, 1, 2, 5].map(k => [draw.corners[n * 48 + k * 8 + 2], draw.corners[n * 48 + k * 8 + 3]].map(v => +v.toFixed(5)));
  const box = f => [[f.u0, f.v0], [f.u1, f.v0], [f.u0, f.v1], [f.u1, f.v1]].map(p => p.map(v => +Math.fround(v).toFixed(5)));
  assert.deepEqual(uv(m.frame(T0)[0], 0), box(d.frames[1]), 'action 1 is one layer of frame 1');
  m.fx.clear(); m.fx.preload();
  m.fx.spawn(901, 1, T0 + 200);
  await ready();
  m.frame(T0 + 200);
  const third = m.frame(T0 + 200 + 150)[0]; // action 0 animation 2: frame 2, two skipped (-1), the RGBA layer
  assert.equal(third.corners.length / 48, 2);
  assert.deepEqual(uv(third, 0), box(d.frames[2]));
  assert.deepEqual(uv(third, 1), box(d.frames[d.rgbaBase]));
  assert.deepEqual(m.frame(T0 + 200 + 225), [], 'animation 3 names only a missing frame: no draw at all, not an empty one');
});
void test('K6a engine: an SPR replaced or stopped after it drew leaves nothing behind for the next row placed on its instance', async () => {
  const m = mountEngine({ data: rowData({ 900: [sprRow({ repeat: true })], 901: [twoD()] }, SPR_ASSETS), assets: sampleAssets() });
  m.fx.spawn(900, 1, T0);
  await ready();
  assert.deepEqual(programs(m.frame(T0)), ['batch/batch']);
  m.fx.spawn(900, 1, T0 + 10); // replaces the first (same uid), which is retired without another draw
  m.frame(T0 + 16);
  const held = m.fx.hold(900, 1, T0 + 20, false, undefined, undefined, true);
  await ready();
  m.frame(T0 + 32);
  m.fx.stop(held.token);
  m.frame(T0 + 36);
  for (let n = 0; n < 3; n++) m.fx.spawn(901, 1, T0 + 40);
  await ready();
  assert.deepEqual(programs(m.frame(T0 + 48)), ['quad/sprite', 'quad/sprite', 'quad/sprite'], 'every reused instance draws its 2D quad');
});
void test('K6a engine: a pooled instance keeps its vertex array across SPR lives and a later 2D on it draws a quad, not a stale batch', async () => {
  const m = mountEngine({ data: rowData({ 900: [sprRow()], 901: [twoD({ duration: 500 })], 902: [threeD({ duration: 500 })] }, SPR_ASSETS), assets: sampleAssets() });
  m.fx.spawn(900, 1, T0);
  await ready();
  const first = m.frame(T0)[0].array;
  m.frame(T0 + 300); m.frame(T0 + 316);
  assert.equal(m.fx.stats().active, 0);
  m.fx.spawn(900, 1, T0 + 400);
  await ready();
  assert.equal(m.frame(T0 + 400)[0].array, first, 'the same Float32Array: a spawn after the first allocates none');
  m.frame(T0 + 700);
  m.fx.spawn(901, 1, T0 + 800); m.fx.spawn(902, 1, T0 + 800);
  await ready();
  const draws = m.frame(T0 + 900);
  assert.deepEqual(programs(draws), ['quad/sprite', 'quad/sprite']);
  for (const q of draws) {
    assert.ok(q.color[3] > 0, 'a 3D row keeps its own alpha (no 2D fade factor)');
    assert.ok(Math.hypot(q.quad[4] - q.quad[0], q.quad[5] - q.quad[1]) > 1, 'and its own size (no 2D pulse factor)');
  }
});
void test('K6a engine: rotateToTarget and sizePulse belong to 2D rows: a 3D row with them draws and rolls as one without', async () => {
  const random = () => { let n = 0; return () => [0.1, 0.7, 0.3, 0.9, 0.5][n++ % 5]; };
  const extra = { posxStart: -2, posxEnd: 3, posyStart: 1, posyEnd: 4, angleRand: undefined, duplicate: 2, timeBetweenDupli: 0, sizeRand: 20, sizeX: 40, sizeY: 90 };
  const look = async row => {
    const m = mountEngine({ data: rowData({ 900: [threeD({ ...extra, ...row })] }), random: random() });
    m.fx.spawn(900, 1, T0);
    await ready();
    const quads = m.frame(T0 + 100).map(q => q.quad.map(v => +v.toFixed(4)));
    assert.ok(quads.length === 2 && quads.flat().every(Number.isFinite), JSON.stringify(quads));
    return quads;
  };
  assert.deepEqual(await look({ rotateToTarget: true, sizePulse: { amount: 0.3, degPerTick: 5 } }), await look({}));
});

// ---------- the GL batch itself (odin-fx-gl.mjs, through its module entry) ----------
function glWith(hooks = {}) {
  const double = countingGl(hooks), diagnoses = [], listeners = new Map();
  const canvas = { width: 1, height: 1, getContext: () => double.gl, addEventListener: (name, run) => listeners.set(name, run), removeEventListener() {} };
  const gl = globalThis.roOdinFxGl.create({ makeCanvas: () => canvas, diagnose: (code, detail) => diagnoses.push([code, detail]) });
  const lose = () => { double.lose(); listeners.get('webglcontextlost')?.({ preventDefault() {} }); listeners.get('webglcontextrestored')?.({}); };
  return { gl, double, diagnoses, lose };
}
const handles = double => [...double.live.values()].filter(kind => kind === 'Program' || kind === 'Buffer' || kind === 'VertexArray').length;
void test('K6a gl: no batch before the sprite program exists; one batch program and buffer, made once; stats count them; clear frees both', () => {
  const { gl, double } = glWith();
  assert.equal(gl.batch(SPRITE.BATCH), false, 'nothing to batch beside before prepare');
  assert.equal(double.total(['createProgram']), 0);
  assert.equal(gl.prepare(), true);
  const base = gl.stats();
  assert.equal(gl.batch(SPRITE.BATCH), true);
  assert.equal(gl.batch(SPRITE.BATCH), true);
  assert.equal(double.total(['createProgram']), 2, 'sprite + batch, the second call builds nothing');
  assert.deepEqual([gl.stats().programs - base.programs, gl.stats().buffers - base.buffers], [1, 1]);
  assert.equal(gl.draw({ count: 1, batch: new Float32Array(SPRITE.BATCH), texture: {}, src: 5, dst: 6 }), true);
  gl.clear();
  const stats = gl.stats();
  assert.deepEqual([stats.programs, stats.buffers, stats.buffersCreated - stats.buffersDeleted, stats.programsCreated - stats.programsDeleted], [0, 0, 0, 0]);
  assert.equal(handles(double), 0);
});
void test('K6a gl: a batch draw without a batch program draws nothing and does not throw', () => {
  const { gl, double } = glWith();
  gl.prepare();
  assert.equal(gl.draw({ count: 2, batch: new Float32Array(SPRITE.BATCH), texture: {}, src: 5, dst: 6 }), false);
  assert.equal(double.total(['drawArrays']), 0);
});
void test('K6a gl: a batch that cannot be built (no vertex array, no buffer, no attribute) frees what it made, says why, and stops after three tries until cleared', () => {
  for (const [label, fail, why] of [['vertex array', { kind: 'VertexArray' }, /allocation/], ['buffer', { kind: 'Buffer' }, /allocation/], ['attribute', { attrib: 'aColor' }, /attributes/]]) {
    const state = { on: false }; // the fault starts once the sprite program exists
    const { gl, double, diagnoses } = glWith({ create: kind => !(state.on && kind === fail.kind), attrib: name => !(state.on && name === fail.attrib) });
    gl.prepare();
    state.on = true;
    const base = handles(double), stats = gl.stats();
    for (let n = 0; n < 5; n++) assert.equal(gl.batch(SPRITE.BATCH), false, `${label} try ${n}`);
    assert.equal(handles(double), base, `${label}: nothing it made is left`);
    const after = gl.stats();
    assert.equal(after.buffersCreated - after.buffersDeleted, stats.buffersCreated - stats.buffersDeleted, `${label}: buffer counts balance`);
    assert.equal(after.programsCreated - after.programsDeleted, stats.programsCreated - stats.programsDeleted, `${label}: program counts balance`);
    assert.deepEqual(diagnoses.map(([code]) => code), ['webgl2', 'webgl2', 'webgl2'], `${label}: three tries, each said once`);
    assert.ok(diagnoses.every(([, detail]) => why.test(detail)), `${label}: ${diagnoses.map(([, d]) => d)}`);
    assert.equal(gl.stats().programs, 1);
    state.on = false; gl.clear(); gl.prepare(); state.on = true;
    gl.batch(SPRITE.BATCH);
    assert.equal(diagnoses.length, 4, `${label}: a clear (the eye closing) allows another try`);
  }
});
void test('K6a gl: a batch failing while the context is lost says nothing and costs no try', () => {
  const state = { on: false, lost: false };
  const { gl, diagnoses } = glWith({ contextLost: () => state.lost, attrib: name => !(state.on && name === 'aColor') });
  gl.prepare();
  state.on = state.lost = true;
  for (let n = 0; n < 4; n++) assert.equal(gl.batch(SPRITE.BATCH), false);
  assert.deepEqual(diagnoses, []);
  state.lost = false;
  for (let n = 0; n < 4; n++) gl.batch(SPRITE.BATCH);
  assert.equal(diagnoses.length, 3);
});
void test('K6a gl: an SPR atlas uploads as bytes (9-argument texImage2D) and its CPU copy is dropped; an image uploads as an image', () => {
  const { gl, double } = glWith();
  gl.prepare();
  const atlas = { width: 2, height: 2, rgba: new Uint8Array(16) };
  assert.equal(gl.warm('atlas', atlas, 0), true);
  assert.equal(atlas.rgba, null);
  assert.ok([...double.live.values()].some(v => v?.kind === 'Texture' && v.width === 2 && v.height === 2), 'uploaded with its own size');
  const before = [...double.live.values()].filter(v => v?.kind === 'Texture').length;
  assert.equal(gl.warm('image', { width: 4, height: 4 }, 0), true);
  assert.equal([...double.live.values()].filter(v => v?.kind === 'Texture').length, before, 'an image goes by the 6-argument form');
});
void test('K6a engine: after a lost and restored context an SPR row builds a new batch and draws through live handles only', async () => {
  const m = mountEngine({ data: rowData({ 900: [sprRow({ repeat: true })] }, SPR_ASSETS), assets: sampleAssets() });
  m.fx.spawn(900, 1, T0);
  await ready();
  assert.deepEqual(programs(m.frame(T0)), ['batch/batch']);
  const made = m.double.total(['createProgram']);
  m.lose(); m.restore();
  m.fx.spawn(900, 1, T0 + 100);
  await ready();
  assert.deepEqual(programs(m.frame(T0 + 116)), ['batch/batch'], 'never a dead program');
  assert.ok(m.double.total(['createProgram']) >= made + 2, 'sprite and batch programs made again');
});
void test('K6a gl: a lost context forgets the batch: after it, the module builds a new one and draws through it, not the dead handles', () => {
  const { gl, double, lose } = glWith();
  gl.prepare(); assert.equal(gl.batch(SPRITE.BATCH), true);
  lose();
  assert.equal(gl.prepare(), true);
  const made = double.total(['createProgram']);
  assert.equal(gl.batch(SPRITE.BATCH), true);
  assert.equal(double.total(['createProgram']), made + 1, 'a new batch program');
  double.draws.length = 0;
  gl.begin(800, 800);
  assert.equal(gl.draw({ count: 1, batch: new Float32Array(SPRITE.BATCH), texture: {}, src: 5, dst: 6 }), true);
  assert.deepEqual(double.draws.map(d => d.program), ['batch']);
});

// ---------- R1 (PR638 review MAJOR-1/2/3): the exported helpers on their edges, held SPR past the lifetime, a full layer batch ----------
void test('K6a decode: an RGBA frame with both sizes negative reads its w*h*4 bytes as Sprite.js:161-171 does, holds no pixel and moves no other frame', () => {
  // Loaders/Sprite.js:161-171 reads width/height as signed shorts and takes width*height*4 bytes: (-2)*(-2)*4 = 16. Ours: such a frame is an empty box
  // (it has no pixel to show) and the file goes on from the same byte, so the frame after it decodes where it is.
  const px = n => Array.from({ length: n * 4 }, (_, i) => [255, 30, 20, 10][i % 4]); // ABGR: alpha 255, b 30, g 20, r 10
  const only = SPRITE.decode(sprBytes({ version: 2.1, rgba: [{ width: 2, height: 2, abgr: px(4) }] }), act());
  for (const [label, negative] of [['-2x-2', { width: -2, height: -2, abgr: px(4) }], ['-1x-1', { width: -1, height: -1, abgr: px(1) }], ['-3x-1', { width: -3, height: -1, abgr: px(3) }]]) {
    const d = SPRITE.decode(sprBytes({ version: 2.1, rgba: [negative, { width: 2, height: 2, abgr: px(4) }] }), act());
    assert.deepEqual([d.width, d.height], [only.width, only.height], `${label}: the atlas is the one the good frame alone needs`);
    assert.deepEqual([d.frames[0].w, d.frames[0].h], [0, 0], `${label}: an empty box`);
    const good = d.frames[1];
    assert.ok([good.u0, good.v0, good.u1, good.v1].every(Number.isFinite), `${label}: ${JSON.stringify(good)}`);
    assert.deepEqual([good.w, good.h], [2, 2]);
    const x = Math.round(good.u0 * d.width), y = Math.round(good.v0 * d.height), at = (y * d.width + x) * 4;
    assert.deepEqual(Array.from(d.rgba.subarray(at, at + 4)), [10, 20, 30, 255], `${label}: the next frame's pixels, read from the right byte`);
    assertLayout(label, d);
  }
  // Negative first, then a second negative after a good frame: every box stays finite.
  const mixed = SPRITE.decode(sprBytes({ version: 2.1, rgba: [{ width: 2, height: 2, abgr: px(4) }, { width: -3, height: -1, abgr: px(3) }] }), act());
  assert.ok(mixed.frames.every(f => [f.w, f.h, f.u0, f.v0, f.u1, f.v1].every(Number.isFinite)) && Number.isFinite(mixed.height) && mixed.width === 256, JSON.stringify(mixed.frames));
});
void test('K6a atlas: a sprite with no frame still has a 1 px tall atlas (ours: a texture is never 0 px), 256 wide', () => {
  const d = SPRITE.decode(sprBytes({ version: 2.0, indexed: [] }), act());
  assert.deepEqual([d.width, d.height, d.frames.length, d.rgba.length], [256, 1, 0, 256 * 4]);
  const empty = SPRITE.decode(sprBytes({ version: 2.0, indexed: [one(0, 0)] }), act());
  assert.deepEqual([empty.width, empty.height], [256, 2], 'one empty box keeps its 1 px gutters');
});
void test('K6a fade: a missing or zero fadeInMs is no millisecond fade at any age, before the start too (twoDAlpha :25 tests it for truth)', () => {
  for (const fadeInMs of [0, -0, null, undefined, '', false]) for (const age of [-10, -0.5, 0, 50]) {
    assert.equal(SPRITE.fade({ fadeInMs }, age, 100), -1, `fadeInMs=${String(fadeInMs)} age=${age}`);
  }
  for (const age of [-10, 0]) assert.equal(SPRITE.fade({}, age, 100), -1, `no field, age=${age}`);
  assert.equal(SPRITE.fade({ fadeInMs: 40 }, 10, 100), 0.25, 'a set fadeInMs still fades');
});
void test('K6a draw: an SPR frame without a texture fills its layers but is not visible; with one it is', () => {
  const px = n => Array.from({ length: n * 4 }, (_, i) => (i % 4 === 0 ? 255 : 100));
  const spr = SPRITE.decode(sprBytes({ version: 2.0, rgba: [{ width: 2, height: 2, abgr: px(4) }] }), actBytes({ version: 2.0, actions: [{ animations: [[{ x: 0, y: 0, index: 0, mirror: false, type: 1 }]] }] }));
  for (const [label, texture, visible] of [['null', null, false], ['undefined', undefined, false], ['0', 0, false], ["''", '', false], ['false', false, false], ['a texture', {}, true]]) {
    const cmd = { batch: new Float32Array(SPRITE.BATCH), count: 0, begin: -1, done: false, visible: false, texture: 'stale' };
    const gone = SPRITE.draw({ d: { type: 'SPR', repeat: true }, commands: [cmd], files: [{ value: spr, texture }] }, T0, { x: 10, y: 10 }, 35, true);
    assert.deepEqual({ gone, visible: cmd.visible, count: cmd.count }, { gone: false, visible, count: 1 }, `texture ${label}`);
  }
});
void test('K6a engine: a held SPR (persistent, until Infinity, as odin-eye-damage.js:249 holds it) draws past the 5 s lifetime until stopped, and never asks for a missing file', async () => {
  const m = mountEngine({ data: rowData({ 900: [sprRow({ repeat: true })], 901: [sprRow()] }, SPR_ASSETS), assets: sampleAssets() });
  const a = m.fx.hold(900, 1, T0, false, undefined, Infinity, true), b = m.fx.hold(901, 1, T0, false, undefined, Infinity, true);
  assert.deepEqual([a.count, b.count], [1, 1]);
  await ready();
  for (let t = T0; t <= T0 + 12000; t += 500) assert.deepEqual(programs(m.frame(t)), ['batch/batch', 'batch/batch'], `t=${t - T0}`);
  assert.deepEqual(m.diagnoses.filter(([code]) => code === 'missing-asset'), []);
  m.fx.stop(a.token);
  assert.deepEqual(programs(m.frame(T0 + 12016)), ['batch/batch']);
  m.fx.stop(b.token);
  assert.deepEqual(m.frame(T0 + 12032), []);
  assert.equal(m.fx.stats().active, 0);
});
void test('K6a engine: an ACT frame of 64 layers (LIMIT.layers) is one batch draw of all 64, the whole of it in the batch buffer', async () => {
  const layers = Array.from({ length: LIMIT.layers }, (_, n) => ({ x: n, y: -n, index: 0, mirror: false }));
  const full = { spr: sprBytes({ version: 2.0, indexed: [one(2, 2)] }), act: actBytes({ version: 2.0, actions: [{ animations: [layers] }] }) };
  const m = mountEngine({ data: rowData({ 900: [sprRow({ repeat: true })] }, SPR_ASSETS), assets: sampleAssets(full) });
  m.fx.spawn(900, 1, T0);
  await ready();
  const [draw, ...rest] = m.frame(T0);
  assert.deepEqual(rest, []);
  assert.equal(draw.vertices, LIMIT.layers * 6);
  const last = draw.corners.slice((LIMIT.layers - 1) * 48, LIMIT.layers * 48);
  assert.ok(last.length === 48 && last.every(Number.isFinite), 'the 64th layer reached the GPU');
  assert.equal(+(last[0] + last[8]).toFixed(4) / 2, 400 + 63, 'layer 63 sits 63 px right of its owner');
});
