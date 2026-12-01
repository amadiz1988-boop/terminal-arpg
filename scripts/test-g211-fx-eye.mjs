// S14a: exercise the public eye controller with timed ATTACK_ACT facts, never a renderer helper.
import assert from 'node:assert/strict';
import test from 'node:test';
import { readFileSync } from 'node:fs';
import vm from 'node:vm';
import ts from 'typescript';
import { mountFx, realData, settled, deferred, image, assertBalanced, customData, sprite, strFixture } from './lib/odin-fx-fixture.mjs';
import { ODIN_EFFECT_TABLE } from '../ops/ro-stack/dashboard/effect-table.generated.mjs';
import { renderOdinFxData, generate } from './generate-odin-fx-data.mjs';
import { createEffectSound, createSoundOutput } from '../ops/ro-stack/dashboard/combat-audio.mjs';
import { dashboardAssetVersions } from './gen-dashboard-asset-versions.mjs';
import { attachOdinApp } from './lib/odin-fx-app-fixture.mjs';
import { registerSharedGlCases } from './lib/odin-fx-shared-gl-cases.mjs';
import { registerReviewCases } from './lib/odin-fx-review-cases.mjs';
import { registerFaultCases } from './lib/odin-fx-fault-cases.mjs';
import { registerHookCases } from './lib/odin-fx-hook-cases.mjs';
import { registerHookLifeCases } from './lib/odin-fx-hook-life-cases.mjs';

const fixtureModule = { exports: {} };
vm.runInNewContext(ts.transpileModule(readFileSync(new URL('../tests/ops/odin-eye-fixture.ts', import.meta.url), 'utf8'), {
  compilerOptions: { target: ts.ScriptTarget.ES2022, module: ts.ModuleKind.CommonJS },
}).outputText, { exports: fixtureModule.exports, module: fixtureModule });
await import('../ops/ro-stack/dashboard/odin-eye-post.js');
await import('../ops/ro-stack/dashboard/odin-eye-damage.js');
await import('../ops/ro-stack/dashboard/odin-eye-text.js');
await import('../ops/ro-stack/dashboard/odin-eye.js');

void test('ATTACK_ACT has a public eye cue entry without touching the numeric layer', () => {
  const p = fixtureModule.exports.fixture();
  Object.assign(globalThis, p.globals);
  const eye = globalThis.roOdinEye.mount(p.options);
  try {
    assert.equal(typeof eye.onCombatCue, 'function', 'eye must consume timed ATTACK_ACT cues');
    eye.open(false); p.step();
    const layer = eye.damageLayer();
    eye.onCombatCue({ kind: 'hit', t: p.options.now(), eventId: 'attack-1', entity: 20, segment: 0, hand: 'right', damage: 120,
      facts: { s: 10, t: 20, sk: 'pc', tk: 'mob', ty: 0, skl: 0, dmg: 120, amo: 1 } });
    assert.equal(eye.damageLayer(), layer, 'the existing numeric layer is not replaced');
  } finally { eye.destroy(); }
});

// Matrix: Native facts -> real combat-timeline -> public eye -> real FX engine/GL -> recorded host output.
// All clocks are manual. Only the independent STR/cap/snapshot probes inject options.fx.data;
// F11/F12 and missing/undefined cases always use the actual generated S9 descriptors.
const behavior = (name, fn) => {
  void test(name, { timeout: 15000 }, async t => {
    const hosts = [];
    const mount = options => { const h = mountFx(options); hosts.push(h); return h; };
    t.after(() => { for (const h of hosts.reverse()) h.cleanup(); });
    await fn(mount, t);
  });
};
const counts = h => [0, 1].map(id => h.stats().effects.filter(effect => effect.effectId === id).length);
const hit = h => h.cues.find(cue => cue.kind === 'hit');
async function visibleAttack(h, facts) { h.attack(facts); h.step(1); await settled(); h.step(1); }
function uvOf(draw) { return [2, 3, 6, 7, 10, 11, 14, 15].map(index => draw.vertices[index]); }
function xyOf(draw) { return [0, 1, 4, 5, 8, 9, 12, 13].map(index => draw.vertices[index]); }
function near(actual, expected, message) {
  assert.equal(actual.length, expected.length, message);
  actual.forEach((n, index) => assert.ok(Math.abs(n - expected[index]) < .0001, `${message}[${index}]: ${n} != ${expected[index]}`));
}

behavior('FX normal ATTACK_ACT creates four F11 quads without F12 or effect sound', async mount => {
  const h = mount();
  await visibleAttack(h);
  assert.equal(hit(h).facts.ty, 0);
  assert.deepEqual(counts(h), [4, 0], 'public ATTACK_ACT must reach fx.onCue');
  assert.equal(h.gpu.draws.length, 4);
  assert.equal(h.sounds.length, 0);
  assert.equal(h.stats().gl.textures, 3, 'pok3 and the two preheated F12 lenses');
  assert.equal(h.stats().gl.references, 4);
  assert.equal(h.stats().snapshot.after, 4);
  for (const draw of h.gpu.draws) {
    assert.match(draw.image.url, /pok3\.tga\.png$/);
    near(uvOf(draw), [0, 0, 1, 0, 0, 1, 1, 1], 'F11 UV');
    near(draw.color.slice(0, 3), [1, 1, 1], 'F11 RGB');
    assert.deepEqual(draw.blend, [h.gpu.gl.SRC_ALPHA, h.gpu.gl.ONE_MINUS_SRC_ALPHA, h.gpu.gl.ONE, h.gpu.gl.ONE_MINUS_SRC_ALPHA]);
  }
  assert.equal(h.eyeNumbers()[0].dataset.damageText, '120');
  assert.equal(h.eyeNumbers()[0].style.visibility, '');
});

for (const ty of [10, 13]) behavior(`FX critical ty${ty} has 12 instances and ef_hit2 once at the numeric hit tick`, async mount => {
  const h = mount();
  await visibleAttack(h, { ty });
  assert.deepEqual(counts(h), [4, 8]);
  assert.equal(h.gpu.draws.length, 12);
  assert.equal(h.sounds.length, 1);
  assert.equal(h.sounds[0].wav, 'effect/ef_hit2');
  assert.equal(h.sounds[0].when, hit(h).t);
  assert.equal(h.sounds[0].valid(), true);
  assert.equal(h.stats().gl.textures, 3);
  assert.equal(h.stats().gl.references, 12);
  assert.deepEqual(h.stats().effects.map(effect => effect.end - effect.start), [300, 300, 300, 300, 275, 275, 275, 275, 275, 275, 275, 275]); // ef_hit2 rows roll durationRand 200..350 (TwoDEffect.js:440-441); random .5 -> 275
  assert.equal(h.eyeNumbers()[0].dataset.damageKind, 'critical');
  assert.deepEqual(h.stats().effects.map(effect => effect.start), Array(12).fill(hit(h).t));
});

behavior('FX multihit event dedupes F11 once but F12 once for each real timeline hit', async mount => {
  const h = mount();
  const event = h.attack({ ty: 13 });
  h.step(1); await settled(); h.step(1);
  const first = hit(h);
  h.eye.onCombatCue(first); // duplicate delivery at the public boundary, not a helper invocation
  assert.deepEqual(counts(h), [4, 8]);
  h.step(199); await settled(); h.step(1);
  assert.equal(h.cues.filter(cue => cue.kind === 'hit').length, 2);
  assert.deepEqual(counts(h), [4, 16]);
  assert.equal(h.sounds.length, 2);
  const second = h.cues.filter(cue => cue.kind === 'hit')[1];
  h.eye.onCombatCue(second);
  assert.deepEqual(counts(h), [4, 16]);
  assert.equal(h.sounds.length, 2);
  h.timeline.ingest({ frameTs: h.now(), events: [{ event }] }); h.step(1);
  assert.equal(h.sounds.length, 2, 're-ingesting one Native event must not retrigger');
});

behavior('FX ef_hit2 life is rolled per row inside durationRand 200..350', async mount => {
  for (const [random, life] of [[() => 0, 200], [() => 0.999999, 350]]) {
    const h = mount({ random });
    await visibleAttack(h, { ty: 10 });
    assert.deepEqual(h.stats().effects.filter(effect => effect.effectId === 1).map(effect => effect.end - effect.start), Array(8).fill(life));
  }
});

behavior('FX zero-damage critical keeps MISS and plays ef_hit2 but not ef_hit1 on a monster anchor', async mount => {
  const h = mount();
  await visibleAttack(h, { s: 20, t: 10, sk: 'mob', tk: 'pc', sc: 1002, tc: 0, dmg: 0, ty: 10 });
  assert.deepEqual(counts(h), [0, 8]); // Damage.js:369-398 spams ef_hit2 before its zero-damage return (:421); the miss sits on the attacker (Entity.js:705)
  assert.deepEqual(h.sounds.map(sound => sound.wav), ['effect/ef_hit2']); assert.equal(h.eyeNumbers()[0].dataset.damageText, 'MISS');
});

behavior('FX zero-damage non-critical hit and zero-damage player-anchored critical leave only the MISS numeric path', async mount => {
  for (const facts of [{ dmg: 0, ty: 0 }, { dmg: 0, ty: 10 }]) {
    const h = mount();
    await visibleAttack(h, facts);
    assert.equal(h.stats().active + h.sounds.length + h.gpu.draws.length, 0); assert.equal(h.eyeNumbers()[0].dataset.damageText, 'MISS');
  }
});
for (const mode of ['closed', 'hidden', 'destroyed']) behavior(`FX ${mode} eye rejects ATTACK_ACT and explicit public effects`, async mount => {
  const h = mount({ open: mode !== 'closed' });
  if (mode === 'hidden') { h.document.visibilityState = 'hidden'; h.listeners.get('visibilitychange')?.(); }
  if (mode === 'destroyed') h.eye.destroy();
  await visibleAttack(h, { ty: 10 });
  assert.equal(h.stats().active, 0); assert.equal(h.sounds.length, 0); assert.equal(h.gpu.draws.length, 0);
  assert.equal(h.eye.effect(0, 20), 0);
  assert.equal(h.eye.damageLayer(), null);
});
for (const options of [{ webgl: false }, { missingApi: 'createVertexArray' }]) behavior(`FX WebGL2 unavailable (${JSON.stringify(options)}) preserves eye and actual numeric rendering`, async mount => {
  const h = mount(options);
  await visibleAttack(h, { ty: 10 });
  assert.equal(h.stats().enabled, false);
  assert.equal(h.stats().active, 0); assert.equal(h.sounds.length, 0); assert.equal(h.gpu.draws.length, 0);
  assert.equal(h.eye.isOpen(), true); assert.equal(h.eye.state().running, true);
  // Q3: the number is a GL quad too, so without WebGL2 it is counted and timed but not drawn (Legacy has no renderer without WebGL).
  // Was: a DOM number, visible with a scale() transform.
  const [number] = h.eyeNumbers();
  assert.equal(number.dataset.damageText, '120'); assert.equal(number.style.visibility, 'hidden');
  assert.equal(h.numberGpu.draws.length, 0);
  assert.ok(h.eye.projectDamage(20, [0, 0, 0]));
});
behavior('FX skill and incoming-PC hits do not acquire F11 or F12', async mount => {
  const h = mount();
  await visibleAttack(h, { skl: 5, lv: 1, ty: 10 });
  await visibleAttack(h, { s: 20, t: 10, sk: 'mob', tk: 'pc', sc: 1002, tc: 0, ty: 10 });
  assert.equal(h.stats().active, 0); assert.equal(h.sounds.length, 0); assert.equal(h.gpu.draws.length, 0);
});

for (const phase of ['cached-before-trigger', 'resolve-after-trigger', 'resolve-after-expiry', 'load-failure']) {
  behavior(`FX async matrix ${phase}`, async mount => {
    const pending = deferred(), loaded = image('late-pok3'), requests = [];
    // The preheat's own cells are in lib/odin-fx-review-cases.mjs; this table counts one texture from nothing.
    const h = mount({ preheat: [], loadImage: url => {
      requests.push(url);
      if (phase === 'cached-before-trigger') return image(url);
      if (phase === 'load-failure') return Promise.reject(new Error('fixture decode failed'));
      return pending.promise;
    } });
    if (phase === 'cached-before-trigger') {
      await visibleAttack(h); assert.equal(h.gpu.draws.length, 4);
      h.step(300); assert.equal(h.stats().active, 0); assert.equal(h.stats().gl.references, 0);
      assert.equal(h.stats().gl.textures, 1); assert.equal(h.stats().assets, 1);
    }
    const baseline = h.gpu.draws.length;
    h.attack(); h.step(1); await settled();
    if (phase === 'cached-before-trigger') {
      h.step(1); assert.deepEqual(counts(h), [4, 0]); assert.equal(requests.length, 1);
      assert.equal(h.gpu.draws.length - baseline, 4, 'cached texture drawn for a new instance');
      assert.equal(h.gpu.resources.Texture.created, 1, 'a cached texture is not uploaded again');
    } else if (phase === 'load-failure') {
      h.step(1); assert.equal(h.stats().active, 0); assert.equal(h.stats().pending, 0);
      assert.equal(h.gpu.draws.length, 0); assert.equal(h.diagnoses.filter(([code]) => code === 'asset-load').length, 1);
      assert.equal(h.eyeNumbers().filter(number => number.style.visibility === '').length, 1); h.eye.close(); assertBalanced(h);
    } else {
      h.step(1); assert.equal(h.gpu.draws.length, 0); assert.equal(h.stats().pending, 1);
      assert.equal(h.eyeNumbers().filter(number => number.style.visibility === '').length, 1, 'a held texture must not block numbers');
      if (phase === 'resolve-after-expiry') h.step(300);
      pending.resolve(loaded); await settled(); h.step(1);
      if (phase === 'resolve-after-trigger') {
        assert.deepEqual(counts(h), [4, 0]); assert.equal(h.gpu.draws.length, 4);
        assert.equal(h.stats().effects[0].start, hit(h).t, 'loading must not restart the lifetime');
      } else {
        // RBL Core/MemoryItem.js:80-87: the load outlives the effect, is kept, and the next hit uses it without another request.
        assert.equal(h.stats().active, 0); assert.equal(h.gpu.draws.length, 0); assert.equal(loaded.closed, 0);
        assert.equal(h.stats().assets, 1); assert.equal(h.stats().pending, 0); assert.equal(h.stats().gl.textures, 1);
        h.attack(); h.step(1); h.step(1);
        assert.equal(requests.length, 1); assert.equal(h.gpu.draws.length, 4);
        h.step(300); h.eye.close(); assert.equal(loaded.closed, 1); assertBalanced(h);
      }
    }
  });
}
behavior('FX pending F11 never blocks ready F12 or damageLayer', async mount => {
  const held = deferred();
  const h = mount({ loadImage: url => url.includes('pok3') ? held.promise : image(url) });
  await visibleAttack(h, { ty: 10 });
  assert.deepEqual(counts(h), [4, 8]); assert.equal(h.stats().pending, 1);
  assert.equal(h.stats().effects.filter(effect => effect.ready).length, 8);
  assert.equal(h.gpu.draws.length, 8); assert.equal(h.eyeNumbers().filter(number => number.style.visibility === '').length, 1);
  held.resolve(image('pok3')); await settled();
  const before = h.gpu.draws.length; h.step(1); assert.equal(h.gpu.draws.length - before, 12);
});

behavior('FX before/after passes consume one update snapshot and never duplicate a quad', async mount => {
  const held = deferred(); let releaseOnDraw = false;
  const data = customData({ 700: [sprite({ file: 'first.tga', renderBeforeEntities: true })], 701: [sprite()],
    702: [sprite({ file: 'held.tga' })] }, { 'data/texture/first.tga': '/fixture/first.png', 'data/texture/held.tga': '/fixture/held.png' });
  const h = mount({ data, loadImage: url => url.includes('held') ? held.promise : image(url),
    onDraw: () => { if (releaseOnDraw) { releaseOnDraw = false; held.resolve(image('/fixture/held.png')); } } });
  h.eye.effect(701, 20); h.eye.effect(700, 20); h.eye.effect(702, 20);
  await settled(); releaseOnDraw = true;
  const clears = () => h.gpu.calls.filter(([name]) => name === 'clear').length, clearsBefore = clears();
  h.step(1);
  assert.equal(h.gpu.draws.length, 2, 'one ready quad in each pass; pending stays out of this snapshot');
  assert.equal(h.gpu.draws[0].image.url, '/fixture/first.png', 'the before pass paints first on the shared layer');
  assert.equal(clears() - clearsBefore, 1, 'two passes share one cleared frame');
  assert.equal(h.composites(), 0, 'the layer is composited by the browser, never copied into 2D');
  assert.deepEqual(h.stats().snapshot, { before: 1, after: 1 });
  await settled();
  assert.deepEqual(h.stats().snapshot, { before: 1, after: 1 }, 'async publication cannot mutate an update snapshot');
  h.step(1);
  assert.equal(h.gpu.draws.length, 5);
  assert.deepEqual(h.stats().snapshot, { before: 1, after: 2 });
  // Three identical sprites at one anchor: one draw per quad, and only the first sends state (Renderer/SpriteRenderer.js:41-79,107-110).
  assert.equal(h.gpu.calls.filter(([name]) => name === 'drawArrays').length, 5);
  assert.equal(h.gpu.calls.filter(([name]) => name === 'bufferSubData').length, 1);
  assert.equal(h.gpu.calls.filter(([name]) => name === 'uniform4fv').length, 1);
  assert.equal(h.gpu.calls.filter(([name]) => name === 'blendFuncSeparate').length, 1);
});

// R6: the render path follows RBL. No layout read, one lookup per anchor, reused instances, unchanged GL state not resent.
function countLayoutReads(log) {
  const counter = { reads: 0 }, value = { offsetWidth: log.offsetWidth, offsetHeight: log.offsetHeight, offsetLeft: 0, offsetTop: 0 };
  for (const key of Object.keys(value)) Object.defineProperty(log, key, { configurable: true,
    get() { counter.reads++; return value[key]; }, set(next) { value[key] = next; } });
  return counter;
}
behavior('FX frames and cues read no LOG layout and a resize still reaches them', async mount => {
  const h = mount();
  const layout = countLayoutReads(h.log);
  await visibleAttack(h, { ty: 10 });
  h.step(16); h.step(16);
  assert.deepEqual(counts(h), [4, 8], 'the cue reached the engine');
  assert.ok(h.gpu.draws.length > 0, 'frames drew');
  assert.ok(h.eye.damageLayer(), 'the number layer is available');
  assert.ok(h.eye.projectDamage(20, [0, 0, 0]), 'numbers can project');
  assert.equal(h.sounds[0].valid(), true, 'the sound owner is valid');
  assert.equal(layout.reads, 0, 'frame, cue, number and sound paths must use the cached layout');
  h.log.offsetWidth = 0;
  h.resize();
  assert.ok(layout.reads > 0, 'ResizeObserver refreshes the cache');
  assert.equal(h.eye.damageLayer(), null, 'the cached zero size hides the layer');
  assert.equal(h.stats().active, 0, 'hiding released live effects');
});
behavior('FX a resize reaches the scene size without a frame reading layout', async mount => {
  const data = customData({ 700: [sprite({ attachedEntity: true })] });
  const h = mount({ data });
  h.eye.effect(700, 20); await settled(); h.step(1);
  const viewport = () => h.gpu.calls.filter(([name]) => name === 'uniform2f').at(-1)[1].slice(1), before = viewport();
  h.log.offsetWidth = 500; h.log.offsetHeight = 600; h.resize(); h.step(1);
  assert.deepEqual(before, [195, 205]);
  assert.deepEqual(viewport(), [250, 300]);
});
behavior('FX looks up one anchor once per frame for F11 and F12 of a hit', async mount => {
  let lookups = 0;
  const h = mount({ numbers: false, onLive: () => { lookups++; } });
  const frame = () => { lookups = 0; h.step(1); return lookups; };
  const idle = frame();
  h.attack({ ty: 10 }); h.step(1); await settled(); h.step(1);
  assert.deepEqual(counts(h), [4, 8]);
  assert.equal(frame() - idle, 1, 'twelve quads at one world position take one lookup');
});
behavior('FX fixed axes place a sprite exactly where the eye projects that world offset', async mount => {
  const data = customData({ 700: [sprite({ posx: 2, posy: 3, posz: 1, attachedEntity: true })] });
  const h = mount({ data });
  h.eye.effect(700, 20); await settled(); h.step(1);
  const xy = xyOf(h.gpu.draws.at(-1)), expected = h.eye.projectDamage(20, [2, 3, 1]), zoom = 2;
  assert.ok(Math.abs((xy[0] + xy[2] + xy[4] + xy[6]) / 4 - expected.x / zoom) < .001, 'x');
  assert.ok(Math.abs((xy[1] + xy[3] + xy[5] + xy[7]) / 4 - expected.y / zoom) < .001, 'y');
  assert.ok(Math.abs(xy[2] - xy[0] - 6) < .001, 'size 35 is one cell');
});
behavior('FX a reused instance starts clean after a full cap of STR layers', async mount => {
  const { data, json } = strFixture();
  data.effects[901] = [sprite({ attachedEntity: true })];
  const h = mount({ data, loadJson: async () => json });
  for (let n = 0; n < 96; n++) h.eye.effect(900, 20);
  await settled(); h.step(1); await settled(); h.step(1);
  assert.equal(h.stats().active, 96);
  for (let n = 0; n < 12; n++) h.eye.effect(901, 20);
  assert.equal(h.stats().active, 96); assert.equal(h.stats().dropped, 12, 'the oldest twelve were dropped');
  await settled();
  h.gpu.draws.length = 0; h.step(1);
  assert.equal(h.gpu.draws.filter(draw => draw.image.url === '/fixture/unit.png').length, 12, 'the new sprites play on the reused instances');
  assert.equal(h.gpu.draws.length, 96, 'the reused instances keep no STR layer');
});
behavior('FX retired instances return to the free list and the next hit takes them', async mount => {
  const h = mount();
  assert.equal(h.stats().free, 96, 'the full cap is allocated at eye open, outside any frame');
  await visibleAttack(h, { ty: 10 });
  assert.equal(h.stats().free, 84);
  h.step(400);
  assert.equal(h.stats().active, 0); assert.equal(h.stats().free, 96, 'expiry keeps the instances');
  await visibleAttack(h, { ty: 10 });
  assert.equal(h.stats().active, 12); assert.equal(h.stats().free, 84, 'the next critical takes them instead of allocating');
  h.step(400);
  assert.equal(h.stats().free, 96, 'the pool never grows past the cap');
  h.eye.close();
  assert.equal(h.stats().free, 0, 'closing the eye drops the pool');
});
behavior('FX still plays critical hits normally after the cap is full', async mount => {
  const h = mount();
  for (let n = 0; n < 8; n++) h.attack({ ty: 10 });
  h.step(1); await settled(); h.step(1);
  assert.equal(h.stats().active, 96); assert.equal(h.stats().dropped, 0);
  const first = h.sounds[0];
  assert.equal(first.valid(), true);
  h.attack({ ty: 10 }); h.step(1); await settled();
  h.gpu.draws.length = 0; h.step(1);
  assert.equal(h.stats().active, 96); assert.equal(h.stats().dropped, 12);
  assert.equal(h.gpu.draws.length, 96);
  assert.equal(h.gpu.draws.filter(draw => /pok3/.test(draw.image.url)).length, 32);
  assert.equal(h.gpu.draws.filter(draw => /lens/.test(draw.image.url)).length, 64);
  assert.equal(h.sounds.length, 9, 'the ninth critical still has its sound');
  assert.equal(h.sounds[8].valid(), true);
  assert.equal(first.valid(), true, 'dropping an effect does not cancel its sound');
});
behavior('FX resends GL state only when it changes and again for a rebuilt program', async mount => {
  const data = customData({ 700: [sprite({ attachedEntity: true, posx: 1, alphaMax: .5 })], 701: [sprite({ attachedEntity: true, posx: 2, alphaMax: .25, blendMode: 2 })] });
  const h = mount({ data });
  const sent = name => h.gpu.calls.filter(([call]) => call === name).length;
  h.eye.effect(700, 20); h.eye.effect(700, 20); h.eye.effect(701, 20);
  await settled(); h.step(1);
  assert.equal(sent('drawArrays'), 3, 'each quad is still its own draw');
  assert.equal(sent('bufferSubData'), 2, 'the repeated quad reuses the buffer');
  assert.equal(sent('uniform4fv'), 2, 'the repeated colour is not resent');
  assert.equal(sent('blendFuncSeparate'), 2, 'the repeated blend is not resent');
  assert.deepEqual(h.gpu.draws.map(draw => draw.color[3]), [.5, .5, .25]);
  assert.deepEqual(h.gpu.draws.map(draw => draw.blend[1]), [h.gpu.gl.ONE_MINUS_SRC_ALPHA, h.gpu.gl.ONE_MINUS_SRC_ALPHA, h.gpu.gl.ONE]);
  assert.ok(xyOf(h.gpu.draws[2])[0] !== xyOf(h.gpu.draws[0])[0], 'the third quad has its own vertices');
  h.eye.close(); h.step(1000);
  h.eye.open(false); h.step(1);
  const [buffers, uniforms] = [sent('bufferSubData'), sent('uniform4fv')];
  h.eye.effect(701, 20); await settled(); h.step(1);
  assert.equal(sent('bufferSubData'), buffers + 1, 'a new buffer gets its vertices');
  assert.equal(sent('uniform4fv'), uniforms + 1, 'a new program gets its colour');
});

for (const boundary of ['close', 'hidden', 'destroy']) behavior(`FX lifecycle ${boundary} balances texture buffer and program resources`, async mount => {
  const h = mount(); await visibleAttack(h, { ty: 10 });
  assert.equal(h.gpu.resources.Texture.created, 3); assert.equal(h.gpu.resources.Buffer.created, 1); assert.equal(h.gpu.resources.Program.created, 1);
  const valid = h.sounds[0].valid;
  if (boundary === 'close') h.eye.close();
  if (boundary === 'hidden') { h.document.visibilityState = 'hidden'; h.listeners.get('visibilitychange')?.(); }
  if (boundary === 'destroy') h.eye.destroy(); // no close() call: tests destroy's own release path
  assertBalanced(h); assert.equal(valid(), false, 'a delayed effect sound must not cross the lifetime boundary');
  const draws = h.gpu.draws.length; h.step(1); assert.equal(h.gpu.draws.length, draws);
});
registerSharedGlCases(behavior);
registerReviewCases(behavior);
registerFaultCases(behavior);
registerHookCases();
registerHookLifeCases();
behavior('FX lifecycle expiry drops the instance and keeps its textures for reuse', async mount => {
  const h = mount(); await visibleAttack(h, { ty: 10 });
  const valid = h.sounds[0].valid;
  h.step(300);
  assert.equal(h.stats().active, 0); assert.equal(h.stats().gl.references, 0); assert.equal(h.stats().assetReferences, 0);
  assert.equal(h.stats().gl.textures, 3, 'expiry alone releases no texture');
  assert.equal(h.stats().gl.programs, 1); assert.equal(h.gpu.resources.Texture.deleted, 0);
  assert.equal(valid(), true, 'the sound is not tied to the effect instance');
  const draws = h.gpu.draws.length; h.step(1); assert.equal(h.gpu.draws.length, draws);
  await visibleAttack(h, { ty: 10 });
  assert.equal(h.gpu.draws.length - draws, 12); assert.equal(h.gpu.resources.Texture.created, 3, 'reused, not uploaded again');
});
behavior('FX expired effects leave the visible layer blank exactly once', async mount => {
  const h = mount(), clears = () => h.gpu.calls.filter(([name]) => name === 'clear').length;
  await visibleAttack(h, { ty: 10 });
  const before = clears();
  h.step(300); assert.equal(clears(), before + 1, 'the last frame must not stay on screen');
  h.step(1); h.step(1); assert.equal(clears(), before + 1, 'an idle layer issues no GL work');
});
behavior('FX idle textures are released after 30 seconds unused and load again on next use', async mount => {
  const decoded = [], h = mount({ loadImage: url => { const value = image(url); decoded.push(value); return value; } });
  await visibleAttack(h, { ty: 10 }); h.step(300);
  h.step(29000); h.drainIdle(); // 29 s unused, and a sweep just ran
  assert.equal(h.stats().gl.textures, 3); assert.equal(h.stats().assets, 3);
  h.step(10000); // past 30 s, and past the 10 s sweep interval
  assert.equal(h.stats().gl.textures, 3, 'cleanup waits for an idle period, it never runs in the frame');
  assert.equal(h.stats().assets, 3);
  h.drainIdle();
  assert.equal(h.stats().gl.textures, 0); assert.equal(h.stats().assets, 0);
  assert.equal(h.gpu.resources.Texture.deleted, 3); assert.equal(h.stats().gl.programs, 1, 'the program lives until the eye closes');
  assert.ok(decoded.every(value => value.closed === 1));
  const draws = h.gpu.draws.length;
  await visibleAttack(h, { ty: 10 });
  assert.equal(decoded.length, 6); assert.equal(h.gpu.resources.Texture.created, 6); assert.equal(h.gpu.draws.length - draws, 12);
});
behavior('FX a texture in use is never idle-released', async mount => {
  const h = mount({ numbers: false, data: customData({ 900: [sprite({ duration: 4900 })] }) });
  h.eye.effect(900, 20); await settled(); h.step(1);
  h.step(4800); assert.equal(h.stats().gl.textures, 1); assert.equal(h.stats().active, 1);
  h.step(200); assert.equal(h.stats().active, 0); // released about 5 s after upload
  for (const ms of [5500, 10000, 10000]) { h.step(ms); h.drainIdle(); } // over 30 s since upload, 25.5 s since release; a sweep just ran
  assert.equal(h.stats().gl.textures, 1, 'the idle clock starts at release');
  h.step(10000); h.drainIdle(); assert.equal(h.stats().gl.textures, 0);
});
behavior('FX idle cleanup takes at most five per idle period and honors the deadline', async mount => {
  const effects = {}, assets = {};
  for (let n = 0; n < 7; n++) { effects[1000 + n] = [sprite({ file: `s${n}.tga`, duration: 3 })]; assets[`data/texture/s${n}.tga`] = `/fixture/s${n}.png`; }
  const h = mount({ numbers: false, data: customData(effects, assets) });
  for (let n = 0; n < 7; n++) h.eye.effect(1000 + n, 20);
  await settled(); h.step(1); h.step(3);
  h.step(30000);
  assert.equal(h.idleOnce(0), 1); // no idle time left: nothing removed, asks for another period
  assert.equal(h.stats().gl.textures, 7); assert.equal(h.stats().assets, 7);
  assert.equal(h.idleOnce(), 1);
  assert.equal(h.stats().assets, 2, 'five of seven in one period'); assert.equal(h.stats().gl.textures, 2, 'a released entry takes its texture with it');
  assert.equal(h.idleOnce(), 1);
  assert.equal(h.stats().assets, 0); assert.equal(h.stats().gl.textures, 0);
  assert.equal(h.idleOnce(), 0, 'finished: nothing further is scheduled');
});
behavior('FX a texture used again after the sweep is not released by its idle cleanup', async mount => {
  const h = mount();
  await visibleAttack(h, { ty: 10 }); h.step(300);
  h.step(30000); // sweep scheduled, not yet run
  h.attack({ ty: 10 }); h.step(1); h.step(1); // in use again
  assert.equal(h.gpu.draws.length, 24);
  h.step(300); assert.equal(h.stats().assetReferences, 0, 'and let go before the cleanup runs');
  h.drainIdle();
  assert.equal(h.stats().gl.textures, 3); assert.equal(h.gpu.resources.Texture.deleted, 0);
});
behavior('FX an idle cleanup still pending at close or destroy does nothing later', async mount => {
  const h = mount();
  await visibleAttack(h, { ty: 10 }); h.step(300); h.step(30000);
  h.eye.close(); assertBalanced(h);
  h.eye.open(false); await visibleAttack(h, { ty: 10 });
  h.drainIdle();
  assert.equal(h.stats().gl.textures, 3, 'the old sweep cannot touch the new session');
  h.step(300); h.step(30000); h.eye.destroy(); h.drainIdle(); assertBalanced(h);
});
const bigImage = url => ({ ...image(url), width: 2048, height: 1024 }); // 8 MiB of RGBA; two fill the 16 MiB budget
const bigData = duration => customData({ 1100: [sprite({ file: 'a.tga', duration })], 1101: [sprite({ file: 'b.tga', duration })], 1102: [sprite({ file: 'c.tga', duration })] },
  { 'data/texture/a.tga': '/fixture/a.png', 'data/texture/b.tga': '/fixture/b.png', 'data/texture/c.tga': '/fixture/c.png' });
behavior('FX texture bytes evict the least recently used and an evicted texture uploads again', async mount => {
  const h = mount({ data: bigData(3), numbers: false, loadImage: bigImage });
  const show = async id => { assert.equal(h.eye.effect(id, 20), 1); await settled(); h.step(1); const url = h.gpu.draws.at(-1).image.url; h.step(3); return url; };
  const mib16 = 16 * 1024 * 1024;
  await show(1100); await show(1101);
  assert.equal(h.stats().gl.textureBytes, mib16); assert.equal(h.stats().evicted, 0);
  await show(1100); // a is used again, so b becomes the least recently used
  assert.equal(h.gpu.resources.Texture.created, 2);
  assert.equal(await show(1102), '/fixture/c.png');
  assert.equal(h.stats().evicted, 1); assert.equal(h.stats().gl.textures, 2); assert.equal(h.stats().gl.textureBytes, mib16);
  assert.equal(h.gpu.resources.Texture.created, 3);
  assert.equal(await show(1100), '/fixture/a.png'); assert.equal(h.gpu.resources.Texture.created, 3, 'a survived');
  assert.equal(await show(1101), '/fixture/b.png', 'evicted b draws again');
  assert.equal(h.gpu.resources.Texture.created, 4, 'evicted b was uploaded again');
  assert.equal(h.stats().evicted, 2); assert.equal(h.stats().gl.textureBytes, mib16);
  h.eye.close(); assertBalanced(h); assert.equal(h.stats().gl.textureBytes, 0);
});
behavior('FX textures in use are never evicted and an effect that cannot fit is skipped with one diagnostic', async mount => {
  const h = mount({ data: bigData(1000), numbers: false, loadImage: bigImage });
  for (const id of [1100, 1101, 1102]) assert.equal(h.eye.effect(id, 20), 1);
  await settled(); h.step(1);
  assert.equal(h.stats().active, 2); assert.equal(h.stats().evicted, 0); assert.equal(h.gpu.draws.length, 2);
  assert.equal(h.eye.effect(1102, 20), 1); await settled(); h.step(1);
  assert.equal(h.stats().active, 2);
  assert.equal(h.diagnoses.filter(([code]) => code === 'texture-budget').length, 1);
  assert.equal(h.eye.isOpen(), true);
});
for (const boundary of ['close', 'hidden', 'destroy']) behavior(`FX idle cached textures are released at ${boundary}`, async mount => {
  const h = mount(); await visibleAttack(h, { ty: 10 }); h.step(300);
  assert.equal(h.stats().gl.textures, 3);
  if (boundary === 'close') h.eye.close();
  if (boundary === 'hidden') { h.document.visibilityState = 'hidden'; h.listeners.get('visibilitychange')?.(); }
  if (boundary === 'destroy') h.eye.destroy();
  assertBalanced(h); assert.equal(h.stats().assets, 0);
});
behavior('FX eye open uploads F11/F12 in their load callbacks so no frame and no first critical uploads', async mount => {
  const h = mount({ preheat: 'product' });
  await settled();
  assert.equal(h.gpu.resources.Texture.created, 3, 'uploaded by the load callbacks, before any frame ran them');
  for (let n = 0; n < 5; n++) { h.step(1); await settled(); }
  assert.equal(h.gpu.resources.Texture.created, 3, 'frames upload nothing');
  assert.equal(h.stats().active, 0); assert.equal(h.stats().gl.references, 0); assert.equal(h.gpu.draws.length, 0);
  assert.equal(h.gpu.resources.Program.created, 1, 'the program is ready before the first use too');
  h.attack({ ty: 10 }); h.step(1); h.step(1);
  assert.equal(h.gpu.draws.length, 12, 'drawn on its first update, no asynchronous wait');
  assert.equal(h.gpu.resources.Texture.created, 3);
  h.eye.close(); assertBalanced(h);
});
behavior('FX a preheat answered long after the eye opened still uploads in its load callback', async mount => {
  const held = deferred();
  const h = mount({ preheat: 'product', loadImage: url => url.includes('pok3') ? held.promise : image(url) });
  await settled();
  for (let n = 0; n < 40; n++) { h.step(1); await settled(); }
  assert.equal(h.stats().gl.textures, 2);
  held.resolve(image('pok3')); await settled();
  assert.equal(h.stats().gl.textures, 3, 'no frame ran since the answer');
  await visibleAttack(h);
  assert.equal(h.gpu.resources.Texture.created, 3); assert.equal(h.gpu.draws.length, 4);
});
behavior('FX preheated textures unused for 30 seconds are released and reopening preheats again', async mount => {
  const h = mount({ preheat: 'product' });
  await settled();
  for (let n = 0; n < 4; n++) { h.step(1); await settled(); }
  assert.equal(h.stats().gl.textures, 3);
  for (let n = 0; n < 5; n++) { h.step(10000); h.drainIdle(); }
  assert.equal(h.stats().gl.textures, 0);
  h.eye.close(); h.eye.open(false); h.step(1); await settled();
  for (let n = 0; n < 3; n++) { h.step(1); await settled(); }
  assert.equal(h.stats().gl.textures, 3);
});
behavior('FX draws on a visible layer between the world and the numbers without any 2D composite', async mount => {
  const h = mount({ open: false }), order = node => h.win.children.indexOf(node);
  h.eye.open(true); h.step(16);
  const under = h.win.children.find(node => node.className.includes('odin-eye-under')), layer = h.eye.damageLayer();
  const c = h.fxCanvas();
  assert.ok(order(under) >= 0 && order(c) === order(under) + 1 && order(c) < order(layer) && order(layer) < order(h.log), 'world, FX, numbers, LOG');
  assert.ok(c.className.split(' ').includes('odin-eye-layer'));
  assert.equal(c.getAttribute('aria-hidden'), 'true'); assert.equal(c.style.pointerEvents, 'none');
  for (const key of ['left', 'top', 'width', 'height']) assert.equal(c.style[key], under.style[key]);
  assert.deepEqual([c.width, c.height], [under.width, under.height], 'same size and DPR as the 2D layer');
  assert.ok(layer.style.clipPath); assert.equal(c.style.clipPath, layer.style.clipPath);
  assert.ok(layer.style.maskImage, 'mid-transition reveal front'); assert.equal(c.style.maskImage, layer.style.maskImage);
  h.step(5000); assert.equal(layer.style.maskImage, ''); assert.equal(c.style.maskImage, '', 'revealed like the numbers');
  await visibleAttack(h, { ty: 10 });
  assert.equal(h.gpu.draws.length, 12); assert.equal(h.composites(), 0);
  const last = name => h.gpu.calls.filter(call => call[0] === name).at(-1)[1];
  assert.deepEqual(last('viewport'), [0, 0, c.width, c.height]);
  assert.deepEqual(last('uniform2f').slice(1), [195, 205], 'vertices stay in scene units: log size / zoom');
  h.eye.close(); assert.equal(c.hidden, true, 'closing hides the layer at once');
  h.eye.open(false); h.step(1); assert.equal(c.hidden, false, 'reopen during closing shows it again');
  h.eye.destroy(); assert.equal(order(c), -1, 'destroy removes the layer');
});
for (const boundary of ['close', 'hidden', 'destroy']) behavior(`FX ${boundary} late decode is closed and never resurrects resources`, async mount => {
  const held = deferred(), decoded = image('late');
  const h = mount({ loadImage: () => held.promise });
  h.attack({ ty: 10 }); h.step(1); await settled();
  assert.equal(h.stats().pending, 3);
  if (boundary === 'close') h.eye.close();
  if (boundary === 'hidden') { h.document.visibilityState = 'hidden'; h.listeners.get('visibilitychange')?.(); }
  if (boundary === 'destroy') h.eye.destroy();
  held.resolve(decoded); await settled(); h.step(1);
  assert.equal(decoded.closed, 3, 'each outstanding cache entry releases its decoded value');
  assert.equal(h.stats().assets, 0); assert.equal(h.stats().active, 0); assert.equal(h.gpu.draws.length, 0); assertBalanced(h);
  for (const sound of h.sounds) assert.equal(sound.valid(), false);
});

for (const mode of ['mixed', 'all-self']) behavior(`FX cap96 ${mode} evicts the oldest eligible start tick immediately`, async mount => {
  const h = mount({ numbers: false });
  const start = h.now() - 200;
  for (let index = 0; index < 24; index++) assert.equal(h.eye.effect(0, 20, start + index, mode === 'all-self' || index === 0), 4);
  await settled(); h.step(1);
  assert.equal(h.stats().active, 96); assert.equal(h.stats().gl.references, 96);
  const earliestVictim = mode === 'mixed' ? start + 1 : start;
  const oldStats = h.stats();
  assert.equal(h.eye.effect(0, 20, h.now(), true), 4);
  const after = h.stats();
  assert.equal(after.active, 96); assert.equal(after.dropped, 4);
  assert.equal(after.effects.filter(effect => effect.start === earliestVictim).length, 0, 'oldest eligible group must be gone, not newest');
  if (mode === 'mixed') assert.equal(after.effects.filter(effect => effect.start === start).length, 4, 'older self-related group is retained');
  assert.equal(after.gl.references, oldStats.gl.references - 4, 'evicted GPU references release before next update');
  assert.equal(after.assetReferences, oldStats.assetReferences, 'four removed and four added CPU refs balance');
  h.step(1); assert.equal(h.stats().gl.references, 96);
  h.eye.close(); assertBalanced(h);
});

behavior('FX dedupe maps stay bounded and clear on close without losing per-hit critical identity', async mount => {
  const h = mount({ numbers: false });
  // Exactly one past the published bound, not a throughput/stress measurement.
  for (let index = 0; index < 129; index++) { h.attack({ ty: 10 }); h.step(1); }
  assert.deepEqual(h.stats().dedupe, { events: 128, hits: 128 });
  assert.equal(h.stats().active, 96);
  h.eye.close(); assert.deepEqual(h.stats().dedupe, { events: 0, hits: 0 }); assert.equal(h.stats().assets, 0); assertBalanced(h);
});
behavior('FX cache128 retains ready CPU values boundedly and closes evicted and cleared images', async mount => {
  const effects = {}, assets = {}, decoded = [];
  for (let id = 0; id < 129; id++) { effects[1000 + id] = [sprite({ file: `cache${id}.tga`, duration: 3 })]; assets[`data/texture/cache${id}.tga`] = `/fixture/cache${id}.png`; }
  const h = mount({ data: customData(effects, assets), numbers: false, loadImage: url => { const value = image(url); decoded.push(value); return value; } });
  for (let id = 0; id < 129; id++) {
    h.eye.effect(1000 + id, 20); await settled(); h.step(1); h.step(3);
    assert.equal(h.stats().assets, Math.min(id + 1, 128));
    assert.equal(h.stats().assetReferences, 0);
  }
  assert.equal(decoded.length, 129); assert.equal(decoded[0].closed, 1);
  assert.equal(decoded.slice(1).filter(value => value.closed).length, 0);
  h.eye.close(); assert.ok(decoded.every(value => value.closed === 1)); assertBalanced(h);
});

behavior('FX all 44 generated undefined IDs skip without fallback and diagnose once each', async mount => {
  const h = mount();
  assert.equal(realData.undefinedEffects.length, 44);
  for (const id of realData.undefinedEffects) { assert.equal(h.eye.effect(id, 20), 0); assert.equal(h.eye.effect(id, 20), 0); }
  assert.equal(h.diagnoses.length, 44);
  assert.deepEqual(h.diagnoses, realData.undefinedEffects.map(id => ['undefined-effect', id]));
  assert.equal(h.stats().active, 0); assert.equal(h.sounds.length, 0); assert.equal(h.gpu.draws.length, 0);
});
// Counted by hand from the generated rows, not by the engine's rules (RBL EffectManager.js:738: a missing wav fails alone; :791: a row without its files draws nothing).
// 145 is one SPR row that names a wav; 257 one STR row whose own wav is the missing file; 628 a wav-only row with the missing file, then two CYLINDER rows of 6.
const MISSING_CLOSURE = { 145: { drawn: 0, sounding: 1 }, 257: { drawn: 1, sounding: 0 }, 628: { drawn: 12, sounding: 0 } };
for (const missing of realData.missing) behavior(`FX missing closure ${missing.path} costs only that file and diagnoses once`, async mount => {
  const { json } = strFixture(), [binding] = json.bindings, texture = 'data/texture/effect/alpha_center.tga';
  binding.texturePath = ''; binding.str.layers[0].texname = [texture, texture];
  const h = mount({ loadJson: () => json });
  // The shared double accepts only the sprite draw; a cylinder is the one other draw.
  const { gl, draws } = h.gpu, strip = gl.drawArrays;
  Object.assign(gl, { TRIANGLES: 4000, REPEAT: 4001, STATIC_DRAW: 4002 });
  gl.drawArrays = (mode, first, count) => { if (mode === gl.TRIANGLES) draws.push({ first, count }); else strip(mode, first, count); };
  const id = Number(missing.refs[0].split('/')[0]), { drawn, sounding } = MISSING_CLOSURE[id];
  assert.equal(h.eye.effect(id, 20), drawn, 'a missing wav costs its sound, a missing sprite its row');
  assert.equal(h.eye.effect(id, 20), drawn);
  assert.equal(h.sounds.length, 2 * sounding);
  await settled(); h.step(1); await settled(); h.step(1);
  assert.equal(h.stats().active, 2 * drawn);
  if (drawn > 0) assert.ok(h.gpu.draws.length > 0, 'it really draws'); else assert.equal(h.gpu.draws.length, 0);
  assert.equal(h.sounds.length, 2 * sounding, 'and a frame adds no sound');
  assert.equal(h.diagnoses.filter(([, detail]) => detail === missing.path).length, 1, 'each missing asset needs one diagnostic, including unsupported descriptor types and WAV-only descriptors');
});

async function loadedStr(mount) {
  const f = strFixture(), h = mount({ data: f.data, loadJson: () => f.json });
  assert.equal(h.eye.effect(900, 20), 1); await settled();
  h.step(1); await settled(); // JSON first establishes image requests; no second update hidden in the loader
  return h;
}
behavior('FX STR source+delta arbitrary quad color blend and texture animation have independent hand expectations', async mount => {
  const h = await loadedStr(mount);
  const origin = h.eye.projectDamage(20, [0, 0, 0]), up = h.eye.projectDamage(20, [0, 0, 1]);
  // Eye halves its 2x numeric projection into the offscreen canvas. At key=1:
  // xy source+delta => X=[1,2,7,-2], Y=[0,2,3,5]; strip order=0,1,3,2; pos-320=[4,3].
  const unit = Math.hypot(up.x - origin.x, up.y - origin.y) / 70, x = origin.x / 2, y = origin.y / 2;
  h.step(99);
  const first = h.gpu.draws.at(-1);
  assert.ok(first, 'loaded STR must reach real GL');
  near(xyOf(first), [x + 5 * unit, y + 3 * unit, x + 6 * unit, y + 5 * unit,
    x + 2 * unit, y + 8 * unit, x + 11 * unit, y + 6 * unit], 'key1 arbitrary quad');
  near(first.color, [.3, .35, .3, .6], 'source + one delta RGBA');
  assert.deepEqual(first.blend, [h.gpu.gl.ONE, h.gpu.gl.SRC_COLOR, h.gpu.gl.ONE, h.gpu.gl.ONE_MINUS_SRC_ALPHA]);
  assert.equal(first.image.url, '/fixture/b.png', 'key1 repeat animation chooses texture 1');
  h.step(100); assert.equal(h.gpu.draws.at(-1).image.url, '/fixture/a.png', 'key2 wraps back to texture 0');
  near(h.gpu.draws.at(-1).color, [.4, .4, .2, .7], 'source + two deltas');
  h.step(200); const next = h.gpu.draws.at(-1);
  assert.equal(next.image.url, '/fixture/b.png', 'next source resets animation');
  near(next.color, [.8, .2, .1, 1], 'next source color');
  assert.deepEqual(next.blend, [h.gpu.gl.SRC_ALPHA, h.gpu.gl.ONE_MINUS_SRC_ALPHA, h.gpu.gl.ONE, h.gpu.gl.ONE_MINUS_SRC_ALPHA]);
  h.step(600); assert.equal(h.stats().active, 0); h.eye.close(); assertBalanced(h);
});
behavior('FX STR each key UV includes its source+delta rather than a unit-quad substitute', async mount => {
  const h = await loadedStr(mount);
  h.step(99); const first = h.gpu.draws.at(-1); assert.ok(first);
  // Original animation records store per-corner UV pairs. Same 0,1,3,2 strip order as arbitrary xy.
  near(uvOf(first), [.15, .2, .75, .2, .15, .85, .75, .85], 'key1 UV source + delta');
  h.step(100); near(uvOf(h.gpu.draws.at(-1)), [.2, .2, .7, .2, .2, .8, .7, .8], 'key2 UV');
  h.step(200); near(uvOf(h.gpu.draws.at(-1)), [.25, .25, .75, .25, .25, .75, .75, .75], 'next source UV');
});

function effectAudio(h, buffer) {
  const starts = [], gains = [], loads = [];
  let volume = .4;
  const context = { state: 'running', currentTime: 5, destination: {},
    createBufferSource() { return { connect() {}, start(when) { starts.push({ source: this, when }); } }; },
    createGain() { const node = { gain: { value: 0 }, connect() {}, disconnect() {} }; gains.push(node); return node; } };
  const output = createSoundOutput({ context: () => context, loadBuffer: file => { loads.push(file); return buffer; },
    now: h.now, volume: () => volume });
  const sound = createEffectSound({ output, assets: realData.assets });
  h.options.playEffect = (wav, when, valid) => sound.play(wav, when, valid);
  return { starts, gains, loads, output, context, mute() { volume = 0; } };
}
behavior('FX ef_hit2 uses the shared sound output gain mute and same-file limiter', async mount => {
  const h = mount(), audio = effectAudio(h, { duration: .25 });
  await visibleAttack(h, { ty: 10 });
  assert.equal(audio.starts.length, 1); assert.equal(audio.loads.length, 1);
  assert.equal(audio.loads[0], realData.assets['data/wav/effect/ef_hit2.wav']);
  assert.equal(audio.gains[0].gain.value, .4);
  audio.output.playAt(audio.loads[0], hit(h).t); await settled();
  assert.equal(audio.starts.length, 1, 'ordinary and effect sounds share the same file limiter');
  audio.mute(); await visibleAttack(h, { ty: 10 });
  assert.equal(audio.starts.length, 1, 'effect output honors the existing master mute');
  audio.starts[0].source.onended();
});
for (const boundary of ['close', 'hidden', 'destroy']) behavior(`FX audio async decode after ${boundary} cannot start a source`, async mount => {
  const held = deferred(), h = mount(), audio = effectAudio(h, held.promise);
  h.attack({ ty: 10 }); h.step(1);
  assert.equal(audio.loads.length, 1); assert.equal(audio.starts.length, 0);
  if (boundary === 'close') { h.eye.close(); h.eye.open(false); }
  if (boundary === 'hidden') { h.document.visibilityState = 'hidden'; h.listeners.get('visibilitychange')?.(); }
  if (boundary === 'destroy') h.eye.destroy();
  held.resolve({ duration: .25 }); await settled();
  assert.equal(audio.starts.length, 0, 'async resolve must recheck the fifth valid guard, not only the enqueue-time eye state');
});
behavior('FX audio decode outlives an expired or evicted effect and a failed texture', async mount => {
  // RBL Renderer/EffectManager.js:725-741: the sound knows nothing of the effect's textures or lifetime.
  const held = deferred(), h = mount({ loadImage: () => Promise.reject(new Error('fixture')) }), audio = effectAudio(h, held.promise);
  await settled();
  h.attack({ ty: 10 }); h.step(1);
  assert.equal(audio.loads.length, 1);
  for (let n = 0; n < 8; n++) h.attack({ ty: 10 });
  h.step(1); h.step(300);
  assert.equal(h.stats().active, 0);
  held.resolve({ duration: .25 }); await settled();
  assert.ok(audio.starts.length >= 1, 'the sound still plays');
});
// Real app.js fragments (presentCombatCue, mount onMount/playEffect, connectCombatCues, combatSoundBuffer) + real
// combat-audio output, feeding the real timeline and eye. Only the page host is faked (see lib/odin-fx-app-fixture.mjs).
const appHits = app => app.forwarded.filter(cue => cue.kind === 'hit').length;
behavior('FX real app cue wiring normal ATTACK_ACT hands the cue to the eye and plays no effect sound', async mount => {
  const h = mount({ numbers: false }), app = attachOdinApp(h);
  await visibleAttack(h); await settled();
  assert.equal(appHits(app), 1, 'app presentCombatCue must hand the hit to the eye');
  assert.deepEqual(counts(h), [4, 0]);
  assert.equal(app.fxStarts().length, 0);
  assert.ok(!app.urls.some(url => url.startsWith('/ro/client/fx/wav/') || url.endsWith('/ef_hit2.wav')));
});
for (const ty of [10, 13]) behavior(`FX real app cue wiring critical ty${ty} reaches ef_hit2 once through shared volume and mute`, async mount => {
  const h = mount({ numbers: false }), app = attachOdinApp(h);
  await visibleAttack(h, { ty }); await settled();
  assert.equal(appHits(app), 1, 'app presentCombatCue must hand the hit to the eye');
  assert.deepEqual(counts(h), [4, 8]);
  assert.equal(app.fxUrl, '/ro/client/damage/ef_hit2.wav', 'ef_hit2 is read from the damage tree that owns the bytes (shared, 11/29)');
  assert.equal(app.urls.filter(url => url === app.fxUrl).length, 1, 'combatSoundBuffer keeps the FX wav URL unchanged');
  assert.equal(app.fxStarts().length, 1, 'ef_hit2 starts once through the app output');
  const started = app.fxStarts()[0];
  assert.equal(started.whenMs, hit(h).t);
  assert.equal(started.volume, .4, 'soundVolume 80 x master .5 from the shared preferences');
  assert.ok(app.gains.some(node => node.gain.value === .4));
  h.step(300); await settled();
  const before = app.fxStarts().length, hitsBefore = appHits(app); // ty13 legitimately replays at +200 ms
  app.prefs.muted = true;
  await visibleAttack(h, { ty }); await settled();
  assert.equal(app.fxStarts().length, before, 'the shared mute silences the effect sound');
  assert.ok(appHits(app) > hitsBefore, 'the muted attack still reached the eye');
});
behavior('FX real app cue wiring closed eye receives the cue but neither draws nor plays', async mount => {
  const h = mount({ open: false, numbers: false }), app = attachOdinApp(h);
  await visibleAttack(h, { ty: 10 }); await settled();
  assert.equal(appHits(app), 1);
  assert.equal(h.stats().active, 0); assert.equal(h.gpu.draws.length, 0);
  assert.equal(app.fxStarts().length, 0);
  assert.ok(!app.urls.some(url => url.startsWith('/ro/client/fx/wav/') || url.endsWith('/ef_hit2.wav')));
});

behavior('FX even a long injected STR is forcibly expired at five seconds', async mount => {
  const f = strFixture(); f.json.bindings[0].str.maxKey = 1000;
  const h = mount({ data: f.data, loadJson: () => f.json });
  assert.equal(h.eye.effect(900, 20), 1); await settled(); h.step(1); await settled(); h.step(1);
  assert.equal(h.stats().effects[0].end - h.stats().effects[0].start, 5000);
  h.step(4998); assert.equal(h.stats().active, 0); h.eye.close(); assertBalanced(h);
});

behavior('FX classic mjs entries receive content versions just like classic js entries', () => {
  const html = '<script src="/odin-fx-gl.mjs" defer></script><script src="/archive/self-written/odin-fx-engine.mjs" defer></script>';
  const built = dashboardAssetVersions(html, name => Buffer.from(name));
  assert.equal(built.assets, 2);
  assert.match(built.html, /odin-fx-gl\.mjs\?v=[a-f0-9]{16}/);
  assert.match(built.html, /odin-fx-engine\.mjs\?v=[a-f0-9]{16}/);
});
behavior('FX sprite blend enum is translated separately from STR D3DBLEND', async mount => {
  const h = mount({ data: customData({ 900: [sprite({ blendMode: 5 })] }) });
  h.eye.effect(900, 20); await settled(); h.step(1);
  assert.equal(h.gpu.draws.at(-1).blend[1], h.gpu.gl.DST_COLOR);
});

behavior('FX generated browser data matches S9 table and private closure without mutating shared inputs', async () => {
  const record = JSON.parse(readFileSync(new URL('../docs/project-control/odin-fx-v1-private-assets.json', import.meta.url), 'utf8'));
  assert.deepEqual(realData.effects, ODIN_EFFECT_TABLE.effects);
  assert.deepEqual(realData.undefinedEffects, ODIN_EFFECT_TABLE.undefinedEffects);
  assert.deepEqual(realData.missing, record.missing);
  for (const file of record.files) assert.equal(realData.assets[file.sourceGrfPath.replaceAll('\\', '/').toLowerCase()], file.sharedFrom ? (await import('./lib/private-asset-owners.mjs')).ownerUrl(file.sharedFrom) : '/ro/client/fx/' + file.path); // shared bytes (11/29): the url is the owner's
  for (const missing of record.missing) assert.equal(realData.assets[missing.path], undefined, 'missing assets never gain a fallback URL');
  const before = JSON.stringify(ODIN_EFFECT_TABLE), recordBefore = JSON.stringify(record);
  const output = renderOdinFxData(ODIN_EFFECT_TABLE, record), sandbox = {};
  vm.runInNewContext(output, sandbox);
  assert.deepEqual(JSON.parse(JSON.stringify(sandbox.roOdinFxData)), realData);
  assert.equal(JSON.stringify(ODIN_EFFECT_TABLE), before); assert.equal(JSON.stringify(record), recordBefore);
  assert.ok(Object.isFrozen(realData)); assert.ok(Object.isFrozen(realData.effects[0][0])); assert.ok(Object.isFrozen(realData.effects[1]));
  assert.throws(() => { realData.effects[0][0].duration = 1; }, TypeError);
  assert.throws(() => { realData.assets['made-up'] = '/fallback.png'; }, TypeError);
  const check = generate({ mode: '--check' }); assert.equal(check.missing, 4);
});
