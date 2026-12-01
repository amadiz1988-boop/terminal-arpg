// G8L-211 Odin K6a: the FX engine draws SPR rows and every 2D row (RBL Renderer/EffectManager.js:791-822 type switch).
// Legacy differential (M71): the real 00018f7 loaders, TwoDEffect, EntityAttachments and EntityRender.renderLayer against the product scripts.
// Run: node --test scripts/test-g211-odin-fx-k6a.mjs   (LOG=<file> appends the frame-by-frame comparison lines)
import assert from 'node:assert/strict';
import { appendFileSync, existsSync, readFileSync } from 'node:fs';
import test from 'node:test';
import { batchLayers, mountEngine, realData, settled } from './lib/odin-fx-k6a-host.mjs';
import { legacyFiles, legacyMissing, legacyScene, loadLegacy } from './lib/odin-fx-k6a-legacy.mjs';
import { sampleSprite } from './lib/odin-fx-k6a-files.mjs';

const SPRITE = globalThis.roOdinFxSprite;
const LOG = process.env.LOG;
const log = line => { if (LOG) appendFileSync(LOG, line + '\n'); };
const missing = legacyMissing();
if (missing) console.log(`SKIP ${missing}`);
const T0 = 1000, CELL = 35, ORIGIN = { x: 400, y: 400 }, PX = 0.5, ALPHA = 1 / 255;
// The private client files (C:/Users/.../ROIMG, the CI runner's asset source too). Without them the SPR rows use sampleSprite bytes.
const ASSET_ROOT = (process.env.ODIN_FX_ASSET_ROOT || 'C:/Users/Administrator/Pictures/ROIMG/odin-fx-v3-20261112-g211/public').replaceAll('\\', '/');
function spriteAssets(ids, fallback = true) {
  const assets = new Map(), source = new Map();
  for (const id of ids) for (const d of realData.effects[id]) if (d.type === 'SPR') {
    const paths = SPRITE.paths(d), spr = realData.assets[paths.spr], act = realData.assets[paths.act];
    if (!spr || !act) continue;
    const real = existsSync(ASSET_ROOT + spr) && existsSync(ASSET_ROOT + act);
    if (!real && !fallback) continue;
    const sample = sampleSprite(Number(id));
    assets.set(spr, real ? new Uint8Array(readFileSync(ASSET_ROOT + spr)) : sample.spr);
    assets.set(act, real ? new Uint8Array(readFileSync(ASSET_ROOT + act)) : sample.act);
    source.set(id, real ? 'client' : 'sample');
  }
  return { assets, source };
}
// SpriteRenderer.vs:56-58 with SpriteRenderer.js:84-99 (rotateZ(-angle), size and offset / 175 * 5): the four corners Legacy's shader puts on the eye's
// fixed top-down camera (+x right, map y and height up, offset y down). Corner order TL, TR, BL, BR = the vertex order of SpriteRenderer.js:664-666.
function legacyCorners(r, entity) {
  const rad = -r.angle * Math.PI / 180, c = Math.cos(rad), s = Math.sin(rad), unit = CELL / 35;
  const cx = ORIGIN.x + (r.position[0] - entity[0]) * CELL + r.offset[0] * unit;
  const cy = ORIGIN.y - (r.position[1] - entity[1]) * CELL - (r.position[2] - entity[2]) * CELL + r.offset[1] * unit;
  return [[-0.5, 0.5], [0.5, 0.5], [-0.5, -0.5], [0.5, -0.5]].map(([ax, ay]) => {
    const x = ax * r.size[0] * unit, y = ay * r.size[1] * unit;
    return [cx + x * c - y * s, cy - (x * s + y * c)];
  });
}
function compareQuad(label, ours, legacy, color, legacyColor) {
  let worst = 0;
  for (let k = 0; k < 4; k++) for (let a = 0; a < 2; a++) worst = Math.max(worst, Math.abs(ours[k][a] - legacy[k][a]));
  const tint = Math.max(...[0, 1, 2, 3].map(k => Math.abs(color[k] - legacyColor[k])));
  log(`${label} corners=${JSON.stringify(ours.map(p => p.map(v => +v.toFixed(3))))} legacy=${JSON.stringify(legacy.map(p => p.map(v => +v.toFixed(3))))} dpx=${worst.toFixed(4)} rgba=${JSON.stringify(color.map(v => +v.toFixed(4)))} drgba=${tint.toFixed(5)}`);
  assert.ok(worst <= PX, `${label}: corner off by ${worst} px`);
  assert.ok(tint <= ALPHA, `${label}: colour off by ${tint}`);
}

// ---------- decode: the real Sprite.js / Action.js on the same bytes ----------
void test('K6a legacy: SPR/ACT decode equals Loaders/Sprite.js (to_rgba + compile) and Action.js frame for frame', { skip: missing, timeout: 60000 }, async () => {
  const L = await loadLegacy();
  const files = [['sample spr2.1/act2.4', sampleSprite(1)], ['sample spr2.0/act2.0', sampleSprite(2, { version: 2.0, act: 2.0 })],
    ['sample spr2.1/act2.5', sampleSprite(3, { act: 2.5 })], ['sample spr2.1/act2.2', sampleSprite(4, { act: 2.2 })]];
  const { assets, source } = spriteAssets(Object.keys(realData.effects), false);
  for (const [id, kind] of source) {
    const d = realData.effects[id].find(row => row.type === 'SPR'), p = SPRITE.paths(d);
    files.push([`client ${id} ${d.file} (${kind})`, { spr: assets.get(realData.assets[p.spr]), act: assets.get(realData.assets[p.act]) }]);
  }
  for (const [label, file] of files) {
    const ours = SPRITE.decode(file.spr, file.act), legacy = legacyFiles(L, file.spr, file.act);
    assert.equal(ours.frames.length, legacy.spr.frames.length, label);
    assert.equal(ours.rgbaBase, legacy.spr.old_rgba_index, `${label} old_rgba_index`);
    ours.frames.forEach((box, i) => {
      const want = legacy.spr.frames[i], x0 = Math.round(box.u0 * ours.width), y0 = Math.round(box.v0 * ours.height);
      assert.deepEqual([box.w, box.h], [want.width, want.height], `${label} frame ${i} box`);
      for (let y = 0; y < want.height; y++) for (let x = 0; x < want.width; x++) {
        const a = ((y0 + y) * ours.width + x0 + x) * 4, b = (y * want.width + x) * 4;
        for (let k = 0; k < 4; k++) if (ours.rgba[a + k] !== want.data[b + k]) assert.fail(`${label} frame ${i} pixel ${x},${y}.${k}: ${ours.rgba[a + k]} != ${want.data[b + k]}`);
      }
    });
    assert.equal(ours.actions.length, legacy.act.actions.length, label);
    ours.actions.forEach((action, a) => {
      const want = legacy.act.actions[a];
      assert.equal(action.delay, want.delay, `${label} action ${a} delay`);
      assert.equal(action.animations.length, want.animations.length);
      action.animations.forEach((layers, n) => layers.forEach((l, k) => {
        const w = want.animations[n].layers[k];
        assert.deepEqual([l.x, l.y, l.index, l.mirror, l.sx, l.sy, l.angle, l.type, l.r, l.g, l.b, l.a],
          [w.pos[0], w.pos[1], w.index, w.is_mirror, w.scale[0], w.scale[1], w.angle, w.spr_type, ...w.color], `${label} ${a}/${n}/${k}`);
      }));
    });
    log(`DECODE ${label} frames=${ours.frames.length} actions=${ours.actions.length} atlas=${ours.width}x${ours.height} PASS`);
  }
});

// ---------- 2D rows: TwoDEffect.js render, frame by frame ----------
// spamEffect's own start/end arithmetic (EffectManager.js:651-655 startTick + timeBetweenDupli * j, :776-785 endTick = start + duration); a fresh row per
// instance, because TwoDEffect.js:440-442 writes durationRand into the shared row after :785 used it (a first spawn keeps the row's duration, as here).
async function compare2D(id, r, data = realData) {
  const L = await loadLegacy(), scene = legacyScene(), entity = [10, 20, 0], rows = data.effects[id];
  const legacy = [];
  const random = Math.random;
  Math.random = () => r;
  try {
    for (const d of rows) if (d.type === '2D') {
      const dup = d.duplicate === -1 ? 999 : d.duplicate ? Math.min(d.duplicate, 999) : 1, gap = Number.isFinite(d.timeBetweenDupli) ? d.timeBetweenDupli : 200;
      for (let j = 0; j < dup; j++) {
        const start = T0 + gap * j + (d.delayStart || 0), effect = structuredClone(d);
        legacy.push(new L.TwoDEffect(effect, { position: entity, startTick: start, endTick: d.duration > 0 ? start + d.duration : -1 }, { ownerAID: 1, ownerEntity: null }));
      }
    }
  } finally { Math.random = random; }
  const m = mountEngine({ data, random: () => r });
  const placed = m.fx.spawn(id, 1, T0, false);
  assert.equal(placed, legacy.length, `${id}: one instance per Legacy TwoDEffect`);
  await settled(); await settled();
  const gl = { blendFunc() {}, SRC_ALPHA: 1, ONE_MINUS_SRC_ALPHA: 2 };
  let frames = 0;
  const last = Math.max(...legacy.map(e => e.endTick));
  for (let t = T0; t <= last; t += 16) {
    const draws = m.frame(t).filter(draw => draw.kind === 'quad');
    const live = legacy.filter(e => e.startTick <= t && t <= e.endTick);
    assert.equal(draws.length, live.length, `${id} r=${r} t=${t}: drawn instances`);
    live.forEach((effect, n) => {
      scene.rendered.length = 0; effect.render(gl, t);
      const want = scene.rendered[0], q = draws[n].quad, ours = [0, 1, 2, 3].map(k => [q[k * 4], q[k * 4 + 1]]);
      compareQuad(`2D id=${id} r=${r} t=${t - T0} #${n}`, ours, legacyCorners(want, entity), draws[n].color, want.color);
    });
    frames++;
  }
  log(`2D id=${id} r=${r} frames=${frames} instances=${legacy.length} PASS`);
  return frames;
}
for (const id of [1, 274, 309]) void test(`K6a legacy: 2D effect ${id} matches TwoDEffect.js frame by frame (position, size, angle, alpha)`, { skip: missing, timeout: 60000 }, async () => {
  for (const r of [0, 0.37, 0.5, 0.999]) assert.ok(await compare2D(id, r) > 3);
});

// ---------- SPR rows: EntityAttachments.renderAttachment + EntityRender.renderLayer ----------
const SPR_IDS = [39, 42, 53, 212, 215, 302, 584, 604, 607, 633, 634, 666];
// sample: true for sampleSprite(id) bytes, or { data, bytes } for a made-up row (effect id in data) on given bytes.
async function compareSpr(id, sample) {
  const L = await loadLegacy(), scene = legacyScene(), position = [10, 20, 0], data = sample?.data ?? realData;
  const { assets, source } = sample ? { assets: new Map(), source: new Map([[id, sample.bytes ? 'made-up row' : 'sample']]) } : spriteAssets([id]);
  const d = data.effects[id].find(row => row.type === 'SPR'), paths = SPRITE.paths(d);
  if (sample) { const s = sample.bytes ?? sampleSprite(id); assets.set(data.assets[paths.spr], s.spr); assets.set(data.assets[paths.act], s.act); }
  // Entity.js stand-in with the fields renderLayer reads; attachments and renderLayer are RBL's own (EntityAttachments.js:357-359, EntityRender.js:1164-1166).
  const entity = { position, direction: 0, effectColor: new Float32Array([1, 1, 1, 1]), objecttype: 0, constructor: { TYPE_EFFECT: 3 }, xSize: 5, ySize: 5,
    boundingRect: { x1: 0, y1: 0, x2: 0, y2: 0 }, remove() {} };
  L.attachments.call(entity); L.render.call(entity);
  const files = legacyFiles(L, assets.get(data.assets[paths.spr]), assets.get(data.assets[paths.act]));
  scene.Renderer.tick = T0;
  // EffectManager.js:209-224, spamSprite's attachment for this row (uid = effect id, duplicate 0).
  const attachment = { uid: id, file: d.file, head: !!d.head, direction: !!d.direction, repeat: d.repeat || false, duration: d.duration, stackable: !!d.stackable,
    stopAtEnd: d.stopAtEnd, xOffset: d.xOffset, yOffset: d.yOffset, frame: d.frame, delay: d.delayFrame, renderBefore: !!d.renderBeforeEntities };
  scene.files.set('data/sprite/\xc0\xcc\xc6\xd1\xc6\xae/' + d.file + '.spr', files.spr);
  scene.files.set('data/sprite/\xc0\xcc\xc6\xd1\xc6\xae/' + d.file + '.act', files.act);
  entity.attachments.add(attachment);
  const m = mountEngine({ data, assets });
  assert.equal(m.fx.spawn(id, 1, T0, false) > 0, true);
  await settled(); await settled();
  let frames = 0, gone = false, layers = 0;
  const warn = console.warn;
  console.warn = () => {}; // renderLayer's own warning for the sample's missing frame 7 (EntityRender.js:1088-1091)
  try { for (let t = T0; t <= T0 + 4800; t += 16) {
    const all = m.frame(t), draws = all.filter(draw => draw.kind === 'batch');
    // An SPR-only effect draws through its batch only; any draw goes through the program made for it (a quad never through the batch program).
    if (data.effects[id].every(row => row.type === 'SPR')) assert.equal(all.length, draws.length, `${id} t=${t - T0}: an SPR row draws through its batch only`);
    for (const draw of all) assert.equal(draw.program, draw.kind === 'quad' ? 'sprite' : draw.kind, `${id} t=${t - T0}: ${draw.kind} drawn by the ${draw.program} program`);
    // EntityRender.js renderElement places SpriteRenderer at the entity before its attachments draw.
    scene.SpriteRenderer.position.set(position); scene.rendered.length = 0; entity.attachments.render(t);
    if (!entity.attachments.list.length && !scene.rendered.length) gone = true;
    const ours = draws.flatMap(batchLayers);
    assert.equal(ours.length, scene.rendered.length, `${id} t=${t - T0}: layers drawn`);
    assert.ok(draws.length <= 1, 'one draw for the whole SPR instance');
    ours.forEach((layer, n) => {
      // Two triangles TL TR BL / TR BL BR: vertices 3 and 4 repeat 1 and 2 (position and UV).
      for (const [a, b] of [[3, 1], [4, 2]]) for (let k = 0; k < 4; k++) assert.equal(draws[0].corners[n * 48 + a * 8 + k], draws[0].corners[n * 48 + b * 8 + k], `${id} layer ${n} vertex ${a}`);
      const at = n * 48, corners = [0, 1, 2, 5].map(k => [draws[0].corners[at + k * 8], draws[0].corners[at + k * 8 + 1]]);
      compareQuad(`SPR id=${id} (${source.get(id)}) t=${t - T0} layer ${n}`, corners, legacyCorners(scene.rendered[n], position), layer.color, scene.rendered[n].color);
    });
    frames++; layers += ours.length;
    if (gone && !draws.length) break;
  } } finally { console.warn = warn; }
  assert.ok(layers > 0, `${id}: some layer was compared`);
  log(`SPR id=${id} (${source.get(id)}) frames=${frames} layers=${layers} ended=${gone} PASS`);
  return { frames, gone };
}
for (const id of SPR_IDS) void test(`K6a legacy: SPR effect ${id} matches renderAttachment/renderLayer frame by frame (client file, else sample bytes)`, { skip: missing, timeout: 60000 }, async () => {
  const { frames } = await compareSpr(id, false);
  assert.ok(frames > 3);
});
for (const id of [53, 42, 604]) void test(`K6a legacy: SPR effect ${id} on sample bytes (mirror, scale, turn, tint, RGBA layer) matches frame by frame`, { skip: missing, timeout: 60000 }, async () => {
  const { frames } = await compareSpr(id, true);
  assert.ok(frames > 3);
});

// ---------- the engine's dispatch, life and cost (no Legacy needed) ----------
const rowData = (rows, assets = {}) => ({ ...realData, effects: { ...realData.effects, ...rows }, assets: { ...realData.assets, ...assets }, missing: [] });
const SAMPLE = sampleSprite(9), SPR_ASSETS = { 'data/sprite/\uc774\ud329\ud2b8/k6a.spr': '/k6a.spr', 'data/sprite/\uc774\ud329\ud2b8/k6a.act': '/k6a.act' };
const sampleAssets = () => new Map([['/k6a.spr', SAMPLE.spr], ['/k6a.act', SAMPLE.act]]);
const sprRow = extra => ({ type: 'SPR', file: 'K6A', attachedEntity: true, ...extra });
const twoD = extra => ({ type: '2D', file: 'effect/lens1.tga', duration: 500, size: 50, ...extra });

void test('K6a engine: a 2D row on any effect and an SPR row draw; a second position is not theirs to need (only ThreeDEffect.js:285,304 reads it)', async () => {
  const m = mountEngine({ data: rowData({ 900: [twoD({ fromSrc: true })], 901: [sprRow({ toSrc: true })], 902: [{ type: '3D', file: 'effect/lens1.tga', fromSrc: true, duration: 500 }] }, SPR_ASSETS), assets: sampleAssets() });
  assert.equal(m.fx.spawn(900, 1, T0), 1, '2D outside effect 1');
  assert.equal(m.fx.spawn(901, 1, T0), 1, 'SPR');
  assert.equal(m.fx.spawn(902, 1, T0), 0, 'a 3D row with a second position still waits for K6b');
  assert.deepEqual(m.diagnoses.filter(([code]) => code === 'secondary-position-required').map(([, id]) => id), [902]);
  await settled(); await settled();
  const kinds = m.frame(T0 + 50).map(draw => draw.kind).sort();
  assert.deepEqual(kinds, ['batch', 'quad']);
});

void test('K6a engine: an SPR row with no file in the record sounds, reports the file and places nothing; a missing ACT is named too', () => {
  const m = mountEngine({ data: rowData({ 900: [sprRow({ file: 'gone', wav: 'effect/a' })], 901: [sprRow({ file: 'half' })] }, { 'data/sprite/\uc774\ud329\ud2b8/half.spr': '/half.spr' }) });
  assert.equal(m.fx.spawn(900, 1, T0), 0);
  assert.equal(m.fx.spawn(901, 1, T0), 0);
  assert.deepEqual(m.sounds, [['effect/a', T0]]);
  assert.deepEqual(m.diagnoses.filter(([code]) => code === 'missing-asset').map(([, path]) => path), ['data/sprite/\uc774\ud329\ud2b8/gone.spr', 'data/sprite/\uc774\ud329\ud2b8/half.act']);
  assert.equal(m.fx.stats().active, 0);
});

void test('K6a engine: SPR life follows renderAttachment: starts when placed, ends after its last frame; repeat ends at duration; stopAtEnd holds', async () => {
  // sample action 0: 4 animations, delay 75 -> last frame from 225 ms.
  const m = mountEngine({ data: rowData({ 900: [sprRow({ delayStart: 400 })], 901: [sprRow({ repeat: true, duration: 500 })], 902: [sprRow({ stopAtEnd: true })] }, SPR_ASSETS), assets: sampleAssets() });
  for (const id of [900, 901, 902]) m.fx.spawn(id, 1, T0 + 300);
  await settled(); await settled();
  const alive = t => { m.frame(t); return m.fx.stats().effects.map(e => e.effectId); };
  assert.deepEqual(alive(T0), [900, 901, 902], 'spamSprite does not read Inst.startTick: drawn now');
  assert.deepEqual(alive(T0 + 224), [900, 901, 902]);
  assert.deepEqual(alive(T0 + 225), [900, 901, 902], 'the last frame is drawn once');
  assert.deepEqual(alive(T0 + 226), [901, 902], 'then it is gone');
  assert.deepEqual(alive(T0 + 499), [901, 902]);
  assert.deepEqual(alive(T0 + 500), [902], 'a repeat ends when elapsed reaches duration');
  assert.deepEqual(alive(T0 + 4999), [902], 'stopAtEnd stays on its last frame');
  assert.deepEqual(alive(T0 + 5301), [], 'until the engine lifetime (spawn) ends it');
});

void test('K6a engine: a non-stackable SPR on its owner replaces the last one of its uid; a stackable one or another owner does not', async () => {
  const anchors = new Map([[1, { x: 400, y: 400 }], [2, { x: 300, y: 300 }]]);
  const m = mountEngine({ data: rowData({ 900: [sprRow()], 901: [sprRow({ stackable: true })], 902: [sprRow({ attachedEntity: false })] }, SPR_ASSETS), assets: sampleAssets(), anchors });
  m.fx.spawn(900, 1, T0); m.fx.spawn(900, 2, T0); m.fx.spawn(900, 1, T0);
  m.fx.spawn(901, 1, T0); m.fx.spawn(901, 1, T0);
  m.fx.spawn(902, 1, T0); m.fx.spawn(902, 1, T0);
  await settled(); await settled();
  m.frame(T0);
  assert.deepEqual(m.fx.stats().effects.map(e => `${e.effectId}@${e.entity}`).sort(), ['900@1', '900@2', '901@1', '901@1', '902@1', '902@1']);
});

void test('K6a cost: open, each live SPR/2D instance is at most one draw a frame and frames create no GL resource; closed, a frame does no GL work and every texture is gone', async () => {
  const data = rowData({ 900: [sprRow({ repeat: true, stackable: true })], 901: [twoD({ duration: 3000 })], 902: [sprRow({ repeat: true, attachedEntity: false })] }, SPR_ASSETS);
  const m = mountEngine({ data, assets: sampleAssets() }), creates = ['createTexture', 'createBuffer', 'createProgram', 'createVertexArray', 'createShader', 'texImage2D', 'bufferData'];
  for (let n = 0; n < 5; n++) { m.fx.hold(900, 1, T0, false, undefined, undefined, true); m.fx.spawn(901, 1, T0); m.fx.spawn(902, 1, T0); }
  await settled(); await settled();
  m.frame(T0); // first frame after the loads: references only (attach)
  const built = m.double.total(creates);
  let maxDraws = 0;
  for (let t = T0 + 16; t < T0 + 2000; t += 16) {
    const before = m.double.total(['drawArrays']);
    const live = m.fx.stats().active, drawn = m.frame(t).length;
    assert.equal(m.double.total(['drawArrays']) - before, drawn);
    assert.ok(drawn <= live, `t=${t}: ${drawn} draws for ${live} live instances`);
    maxDraws = Math.max(maxDraws, drawn);
  }
  assert.equal(maxDraws, 15, 'five of each, one draw each');
  assert.equal(m.double.total(creates), built, 'no GL resource or upload is made inside a frame');
  assert.equal(m.fx.stats().gl.programs, 2, 'the sprite program and one SPR batch program, made when the first SPR row was placed');
  m.fx.clear();
  const stats = m.fx.stats().gl;
  assert.equal(stats.textures, 0); assert.equal(stats.texturesDeleted, stats.texturesCreated); assert.equal(stats.programs, 0); assert.equal(stats.buffers, 0);
  const after = new Map(m.double.calls);
  for (let t = T0 + 2000; t < T0 + 3000; t += 16) m.frame(t);
  assert.deepEqual(new Map(m.double.calls), after, 'a closed eye does no GL call at all');
  assert.equal(m.fx.stats().active, 0);
  assert.deepEqual([...m.double.live.values()].filter(kind => kind === 'Texture' || kind?.kind === 'Texture'), [], 'no live texture handle');
});

// ---------- made-up rows: every attachment field spamSprite passes, and TwoDEffect's per-row options, against Legacy ----------
const SPR_ROWS = [{}, { delayFrame: 30 }, { delayFrame: 0.5 }, { delayFrame: -10 }, { xOffset: 7 }, { yOffset: -9 }, { xOffset: 4, yOffset: 6 }, { head: true }, { head: true, yOffset: 5 },
  { frame: 1 }, { frame: 3 }, { repeat: true, duration: 700 }, { repeat: true }, { stopAtEnd: true }];
for (const [n, extra] of SPR_ROWS.entries()) void test(`K6a legacy: a made-up SPR row ${JSON.stringify(extra)} matches renderAttachment/renderLayer`, { skip: missing, timeout: 60000 }, async () => {
  const { frames } = await compareSpr(950, { data: rowData({ 950: [sprRow(extra)] }, SPR_ASSETS), bytes: sampleSprite(20 + n) });
  assert.ok(frames >= 1);
});
void test('K6a legacy: an ACT whose delay is 0 takes the 100 ms default (EntityAttachments.js:311), like Legacy', { skip: missing, timeout: 60000 }, async () => {
  const { frames } = await compareSpr(950, { data: rowData({ 950: [sprRow()] }, SPR_ASSETS), bytes: sampleSprite(5, { act: 2.2, delays: [0, 0] }) });
  assert.ok(frames > 17, 'the last of four animations starts at 300 ms (75 ms each would be 225)');
});
const LENS = { type: '2D', file: 'effect/lens1.tga', duration: 600, size: 50, alphaMax: 1 };
const TWO_D_ROWS = [{ posxStart: -2, posxEnd: 3, posyStart: 1, posyEnd: 4, rotateToTarget: true }, { posxStart: 2, posxEnd: -3, posyStart: 0, posyEnd: -1, rotateToTarget: true, angle: 20 },
  { posxStart: -2, posxEnd: 3, posyStart: 1, posyEnd: 4, rotateToTarget: true, angleRand: [10, 50] }, { fadeInMs: 100, fadeOutStartMs: 450, sizePulse: { amount: 0.2, degPerTick: 7 } },
  { fadeInMs: 0, fadeOutStartMs: 0, alphaMax: 0.5 }, { fadeIn: true, fadeOut: true, sizePulse: { amount: 0.1, degPerTick: -4 }, duplicate: 2, timeBetweenDupli: 50 }];
for (const extra of TWO_D_ROWS) void test(`K6a legacy: a made-up 2D row ${JSON.stringify(extra)} matches TwoDEffect.js frame by frame`, { skip: missing, timeout: 60000 }, async () => {
  for (const r of [0, 0.37, 0.999]) assert.ok(await compare2D(950, r, rowData({ 950: [{ ...LENS, ...extra }] })) > 3);
});
