// Cases of scripts/test-g211-fx-eye.mjs: the shared GL resources, where loading happens, and what invalidates them. Registered there, so the mutation runner reaches them by name.
import assert from 'node:assert/strict';
import { typedGl, realData, settled, deferred, image, assertBalanced, customData, sprite, strFixture } from './odin-fx-fixture.mjs';

export function registerSharedGlCases(behavior) {
  // R8: RBL shape (Renderer/EffectManager.js:508-511, Effects/StrEffect.js:278-296,332-337). One shared GL resource set; load and parse outside frames.
  behavior('FX 100 criticals create one texture per effect file, one program and one buffer', async mount => {
    const h = mount({ preheat: 'product' });
    await settled();
    for (let n = 0; n < 5; n++) { h.step(1); await settled(); }
    const uploads = () => h.gpu.calls.filter(([name]) => name === 'texImage2D').length, compiles = () => h.gpu.calls.filter(([name]) => name === 'compileShader').length;
    assert.equal(h.gpu.resources.Texture.created, 3); assert.equal(uploads(), 3);
    for (let n = 0; n < 100; n++) { h.attack({ ty: 10 }); h.step(1); h.step(1); h.step(30); }
    assert.ok(h.gpu.draws.length >= 1200, 'all hundred criticals drew');
    assert.equal(h.gpu.resources.Texture.created, 3, 'pok3, lens1 and lens2, shared by every instance');
    assert.equal(uploads(), 3); assert.equal(compiles(), 2);
    assert.equal(h.gpu.resources.Program.created, 1); assert.equal(h.gpu.resources.Buffer.created, 1); assert.equal(h.gpu.resources.VertexArray.created, 1);
    h.step(400); h.eye.close(); assertBalanced(h);
  });
  behavior('FX eye open builds GL state and starts its loads outside any frame', async mount => {
    const requests = [], h = mount({ preheat: 'product', open: false, loadImage: url => { requests.push(url); return image(url); } });
    assert.equal(h.gpu.resources.Program.created, 0);
    h.eye.open(false);
    assert.equal(h.gpu.resources.Program.created, 1, 'compiled before the first frame');
    assert.equal(h.stats().free, 96);
    await settled();
    assert.equal(requests.length, 3, 'requested before the first frame');
    assert.equal(h.gpu.resources.Texture.created, 0, 'uploads stay in the open transition, one per frame');
    h.step(1); assert.equal(h.gpu.resources.Texture.created, 1);
  });
  behavior('FX a cue starts its load outside any frame and frames only read the cache', async mount => {
    const requests = [], held = deferred(), h = mount({ loadImage: url => { requests.push(url); return held.promise; } });
    h.attack(); h.step(1); // The step's eye frame runs before the timeline's dispatch, so no frame follows the cue yet.
    assert.equal(h.stats().active, 4);
    await settled();
    assert.equal(requests.length, 1, 'spawn requested it');
    for (let n = 0; n < 3; n++) { h.step(1); await settled(); }
    assert.equal(requests.length, 1, 'frames add no request');
    assert.equal(h.gpu.draws.length, 0, 'an unready texture skips the frame');
  });
  behavior('FX a STR resolves its texture requests when its JSON arrives, not in a frame', async mount => {
    const { data, json } = strFixture(), requests = [];
    const h = mount({ data, loadJson: async () => json, loadImage: url => { requests.push(url); return image(url); } });
    h.eye.effect(900, 20, h.now());
    await settled();
    assert.deepEqual([...requests].sort((x, y) => x.localeCompare(y)), ['/fixture/a.png', '/fixture/b.png'], 'no frame has run since the effect started');
    assert.equal(h.stats().effects[0].end, h.stats().effects[0].start + 1000, 'the STR lifetime is known before the first frame');
  });
  behavior('FX frames after a critical build no Map table, promise or array copy', async () => {
    let guarding = false, clock = 1000;
    const counts = {}, restore = [], gpu = typedGl({ quiet: () => guarding });
    const fx = globalThis.roOdinFxEngine.create({ data: realData, now: () => clock, random: () => .5, requestIdle: () => {}, selfId: () => 10, cell: 16,
      makeCanvas: () => ({ width: 1, height: 1, getContext: kind => kind === 'webgl2' ? gpu.gl : null }), loadImage: url => image(url),
      project: entity => ({ x: 50, y: 50, held: { entity } }) });
    const watch = (proto, name, name2 = name, only = () => true) => {
      const raw = proto[name];
      proto[name] = function (...args) { if (guarding && only(args)) counts[name2] = (counts[name2] ?? 0) + 1; return raw.apply(this, args); };
      restore.push(() => { proto[name] = raw; });
    };
    for (const name of ['clear', 'set', 'delete']) watch(Map.prototype, name, 'Map.' + name);
    for (const name of ['map', 'filter', 'splice', 'slice', 'concat']) watch(Array.prototype, name, 'Array.' + name);
    watch(Array.prototype, 'push', 'push(command)', ([value]) => !!value?.owner);
    watch(Promise.prototype, 'then', 'Promise.then');
    try {
      fx.preload(); await settled();
      const run = () => { clock += 16; fx.update(clock, 400, 400); fx.draw(true); fx.draw(false); };
      for (let n = 0; n < 5; n++) { run(); await settled(); }
      const cue = n => ({ kind: 'hit', eventId: 'e' + n, entity: 20, damage: 120, t: clock, segment: 0, hand: 0, facts: { ty: 10, tk: 'mob', s: 10, t: 20, skl: 0 } });
      for (let n = 0; n < 3; n++) {
        fx.onCue(cue(n));
        guarding = true;
        for (let f = 0; f < 30; f++) run(); // Long enough for every instance to draw, expire and retire.
        guarding = false;
      }
      assert.ok(gpu.quietDraws.count > 0, 'the guarded frames did draw');
      assert.equal(fx.stats().active, 0, 'the guarded frames did retire');
      assert.deepEqual(counts, {});
    } finally { guarding = false; for (const undo of restore) undo(); fx.destroy(); }
  });
  // R8 M54: the shared resources' invalidation points. Eye close is 'FX idle cached textures are released at close'.
  behavior('FX context lost drops every handle without deleting and restored rebuilds them', async mount => {
    const requests = [], h = mount({ preheat: 'product', loadImage: url => { requests.push(url); return image(url); } });
    await settled();
    for (let n = 0; n < 5; n++) { h.step(1); await settled(); }
    h.attack({ ty: 10 }); h.step(1); h.step(1);
    assert.equal(h.stats().active, 12);
    const canvas = h.fxCanvas(), before = new Set(h.gpu.draws.map(draw => draw.texture));
    let prevented = 0;
    canvas.fire('webglcontextlost', { preventDefault() { prevented++; } });
    assert.equal(prevented, 1, 'without preventDefault the browser never restores');
    assert.equal(h.stats().active, 0); assert.equal(h.stats().gl.textures, 0); assert.equal(h.stats().gl.programs, 0);
    assert.equal(h.gpu.resources.Texture.deleted, 0, 'a lost handle is not deleted'); assert.equal(h.gpu.resources.Program.deleted, 0);
    const draws = h.gpu.draws.length;
    h.attack({ ty: 10 }); h.step(1); h.step(1);
    assert.equal(h.stats().active, 0, 'nothing spawns while lost'); assert.equal(h.gpu.draws.length, draws);
    assert.equal(h.gpu.resources.Texture.created, 3); assert.equal(h.gpu.resources.Program.created, 1);
    canvas.fire('webglcontextrestored');
    assert.equal(h.gpu.resources.Program.created, 2, 'rebuilt outside any frame');
    await settled();
    assert.equal(requests.length, 6, 'assets reload fresh');
    for (let n = 0; n < 5; n++) { h.step(1); await settled(); }
    assert.equal(h.gpu.resources.Texture.created, 6);
    h.gpu.draws.length = 0;
    h.attack({ ty: 10 }); h.step(1); h.step(1);
    assert.equal(h.gpu.draws.length, 12);
    assert.ok(h.gpu.draws.every(draw => !before.has(draw.texture)), 'only new handles are drawn');
  });
  behavior('FX context restored after the eye closed stays closed', async mount => {
    const h = mount({ preheat: 'product' });
    await settled();
    const canvas = h.fxCanvas();
    canvas.fire('webglcontextlost');
    h.eye.close();
    canvas.fire('webglcontextrestored');
    assert.equal(h.gpu.resources.Program.created, 1, 'no rebuild for a closed eye');
    assert.equal(h.stats().gl.programs, 0); assert.equal(h.stats().free, 0);
  });
  behavior('FX destroy stops listening to the context', async mount => {
    const h = mount();
    const canvas = h.fxCanvas();
    assert.equal(canvas.listeners.size, 2);
    h.eye.destroy();
    assert.equal(canvas.listeners.size, 0);
  });
  behavior('FX a changed asset URL takes effect at the next spawn', async mount => {
    const data = customData({ 900: [sprite()] }), requests = [];
    const h = mount({ data, loadImage: url => { requests.push(url); return image(url); } });
    h.eye.effect(900, 20, h.now()); await settled(); h.step(1);
    assert.equal(h.gpu.draws.at(-1).image.url, '/fixture/unit.png');
    h.step(1100);
    data.assets['data/texture/unit.tga'] = '/fixture/unit-new.png';
    h.eye.effect(900, 20, h.now()); await settled(); h.step(1);
    assert.deepEqual(requests, ['/fixture/unit.png', '/fixture/unit-new.png']);
    assert.equal(h.gpu.draws.at(-1).image.url, '/fixture/unit-new.png');
  });
}
