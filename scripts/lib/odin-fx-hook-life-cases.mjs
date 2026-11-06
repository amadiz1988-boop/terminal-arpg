// Second half of the FX-HOOK cases of scripts/test-g211-fx-eye.mjs: ground positions, the closed-eye invariant, GL failures and the performance gate (user ruling 11/06: simulation only).
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { settled, customData, assertBalanced, sprite, image, typedGl, realData } from './odin-fx-fixture.mjs';
import { ZOOM, CELL, near, ring, rows, host, aged, named, hookCase } from './odin-fx-hook-cases.mjs';

export function registerHookLifeCases(behavior = hookCase) {
  // Rule: position goes all the way to the projection; an actor is only followed when there is one.
  behavior('FX hook a ground position with no entity draws at that cell for both call forms', async mount => {
    const { h, c, feet } = host(mount);
    const cell = { x: 105, y: 98 }, until = h.now() + 3000;
    const made = h.eye.effect(12, null, h.now(), false, { position: cell, until });
    await settled(); h.step(1);
    assert.equal(made.count, 1);
    const expected = h.eye.projectDamage(20, [4, -3, 0]);
    near([c.draws[0].x, c.draws[0].y], [expected.x / ZOOM, expected.y / ZOOM], 'the cell, projected');
    assert.notEqual(c.draws[0].x, feet().x);
    h.eye.stop(made.token);
    h.step(1);
    c.draws.length = 0;
    assert.equal(h.eye.effect(12, null, h.now(), false, { x: 105, y: 98 }), 1, 'a bare cell returns the count');
    await settled(); h.step(1);
    assert.equal(c.draws.length, 1);
    near([c.draws[0].x, c.draws[0].y], [expected.x / ZOOM, expected.y / ZOOM], 'the same cell');
  });
  behavior('FX hook an entity\'s named call without position still anchors on the entity', async mount => {
    const { h, c, feet } = host(mount);
    await aged(h, 12, 1, { position: null, until: h.now() + 1000 });
    near([c.draws[0].x, c.draws[0].y], [feet().x, feet().y], 'null is no position');
    h.step(1000);
    c.draws.length = 0;
    await aged(h, 12, 1, { until: h.now() + 1000 });
    near([c.draws[0].x, c.draws[0].y], [feet().x, feet().y], 'absent is no position');
    assert.equal(h.eye.effect(12, 20, h.now(), false, null), 1, 'a null last argument is the old call');
  });
  behavior('FX hook a ground effect stays on its cell as the camera moves and leaves with its map', async mount => {
    const { h, c } = host(mount);
    h.eye.effect(12, null, h.now(), false, { position: { x: 105, y: 98 }, until: h.now() + 3000 });
    await settled(); h.step(1);
    const before = c.draws.at(-1);
    h.sink.live = live => ({ ...live, playerX: 102, playerY: 100 });
    h.step(1);
    near([c.draws.at(-1).x, c.draws.at(-1).y], [before.x - 2 * CELL, before.y], 'the camera moved two cells');
    h.sink.live = live => ({ ...live, map: 'other' });
    const draws = c.draws.length;
    h.step(1);
    assert.equal(c.draws.length, draws, 'a ground effect stays on its own map');
  });
  behavior('FX hook an attached row with an entity and a position follows the entity', async mount => {
    const { h, c, feet } = host(mount);
    h.eye.effect(12, 20, h.now(), false, { position: { x: 105, y: 98 }, until: h.now() + 3000 });
    await settled(); h.step(1);
    near([c.draws[0].x, c.draws[0].y], [feet().x, feet().y], 'attached wins');
    c.draws.length = 0;
    const cell = h.eye.projectDamage(20, [4, -3, 0]);
    h.eye.effect(12, undefined, h.now(), false, { position: { x: 105, y: 98 }, until: h.now() + 3000 });
    h.step(1);
    near([c.draws.at(-1).x, c.draws.at(-1).y], [cell.x / ZOOM, cell.y / ZOOM], 'no entity at all: the cell');
  });
  behavior('FX hook a cylinder off the scene or without its actor draws nothing and still expires', async mount => {
    const { h, c } = host(mount);
    await aged(h, 12, 1, { until: h.now() + 1000 });
    assert.equal(c.draws.length, 1);
    h.sink.live = live => ({ ...live, monsters: [{ id: 20, x: 500, y: 500 }] });
    h.step(1);
    assert.equal(c.draws.length, 1, 'out of view');
    assert.equal(h.stats().active, 1);
    h.sink.live = live => ({ ...live, monsters: [] });
    h.step(1);
    assert.equal(c.draws.length, 1, 'actor gone');
    assert.equal(h.stats().active, 1);
    h.step(1000);
    assert.equal(h.stats().active, 0, 'expired all the same');
  });
  behavior('FX hook a pooled instance that drew a cylinder draws a sprite next', async mount => {
    const { h, c } = host(mount, { data: customData({ 800: [ring({ duration: 1000 })], 801: [sprite({ attachedEntity: true })] }, { 'data/texture/effect/unit.tga': '/fixture/ring.png' }) });
    const made = await aged(h, 800, 1, { persistent: true });
    assert.equal(h.eye.stop(made.token), 1);
    const draws = c.draws.length;
    h.eye.effect(801, 20);
    await settled(); h.step(1);
    assert.equal(c.draws.length, draws, 'no cylinder draw');
    assert.equal(h.gpu.draws.length, 1, 'the sprite');
  });
  behavior('FX hook an eye with no engine answers both call forms and stop', async mount => {
    const engine = globalThis.roOdinFxEngine;
    globalThis.roOdinFxEngine = undefined;
    try {
      const h = mount();
      assert.equal(h.eye.effect(12, 20), 0);
      assert.deepEqual(h.eye.effect(12, 20, 1, false, { persistent: true }), { count: 0, token: null });
      assert.equal(h.eye.stop(1), 0);
    } finally { globalThis.roOdinFxEngine = engine; }
  });
  behavior('FX hook an unattached row holds where it started', async mount => {
    const { h, c } = host(mount, { data: rows(ring({ attachedEntity: false, duration: 1000 })) });
    h.eye.effect(800, 20);
    await settled(); h.step(1);
    const at = c.draws[0];
    h.sink.live = live => ({ ...live, monsters: [{ id: 20, x: 104, y: 101 }] });
    h.step(1);
    near([c.draws[1].x, c.draws[1].y], [at.x, at.y], 'does not follow');
  });
  behavior('FX hook a ground position that cannot project starts nothing', async mount => {
    const { h } = host(mount);
    for (const position of [{ x: Number.NaN, y: 1 }, { x: 1 }, { x: 'a', y: 2 }, { x: 1e308, y: 1 }]) {
      assert.deepEqual(h.eye.effect(12, 20, h.now(), false, { position }), { count: 0, token: null });
    }
    assert.equal(h.eye.effect(12, 20, h.now(), false, { x: Number.NaN, y: 1 }), 0, 'never falls back on the entity');
    assert.equal(h.eye.effect(12, null), 0, 'no actor and no cell');
    assert.equal(h.eye.effect(12, 20, h.now(), false, 5), 0, 'a last argument that is no object is no cell');
    assert.deepEqual(h.eye.effect(12, undefined, h.now(), false, {}), { count: 0, token: null });
    h.sink.live = () => { throw new Error('no world'); };
    assert.equal(h.eye.effect(12, null, h.now(), false, { x: 100, y: 100 }), 0, 'no world yet');
    assert.equal(h.stats().active, 0);
  });
  // Rule (S11 2.4, PLAN 2.3): closing ends everything; only an open eye does per-frame work.
  for (const [label, shut] of [
    ['close', h => { h.eye.close(); }],
    ['the button', h => { h.button.click(); }],
    ['hidden', h => { h.document.visibilityState = 'hidden'; h.listeners.get('visibilitychange')?.(); }],
  ]) behavior(`FX hook ${String(label)} ends a persistent effect and frees everything, and reopening does not revive it`, async mount => {
    const { h, c } = host(mount);
    const made = await aged(h, 12, 1, { persistent: true });
    assert.equal(c.draws.length, 1);
    shut(h);
    assert.equal(h.stats().active, 0, 'at once');
    for (let n = 0; n < 80 && h.frames.size; n++) h.step(16); // The closing animation runs 900 ms.
    assert.equal(h.frames.size, 0, 'rAF stopped');
    const stats = h.stats();
    assert.equal(stats.gl.textures, 0, 'textures released');
    assert.equal(stats.gl.programs, 0, 'programs released');
    assert.equal(stats.gl.programsDeleted, stats.gl.programsCreated, 'stats count both programs both ways');
    assert.equal(stats.gl.buffersDeleted, stats.gl.buffersCreated, 'and every mesh');
    assert.equal(stats.gl.buffers, 0, 'meshes released');
    assert.equal(h.gpu.resources.Program.deleted, h.gpu.resources.Program.created);
    assert.equal(h.gpu.resources.Buffer.deleted, h.gpu.resources.Buffer.created);
    assert.equal(h.gpu.resources.VertexArray.deleted, h.gpu.resources.VertexArray.created);
    const calls = h.gpu.calls.length, draws = c.draws.length;
    for (let n = 0; n < 5; n++) h.step(16);
    assert.equal(h.gpu.calls.length, calls, 'no GL work');
    assert.equal(c.draws.length, draws);
    assert.equal(h.eye.stop(made.token), 0, 'nothing to stop');
    assert.equal(h.eye.effect(12, 20), 0);
    assert.deepEqual(h.eye.effect(12, 20, h.now(), false, { persistent: true }), { count: 0, token: null });
    h.diagnoses.length = 0;
    h.eye.effect(987654, 20);
    assert.deepEqual(h.diagnoses, [], 'a closed eye does not even look the id up');
    h.document.visibilityState = 'visible'; h.listeners.get('visibilitychange')?.();
    if (!h.eye.isOpen()) h.eye.open(false);
    h.step(1); await settled(); h.step(1);
    assert.equal(h.eye.isOpen(), true);
    assert.equal(h.stats().active, 0, 'not revived');
    assert.equal(c.draws.length, draws, 'and not drawn');
    assert.equal(await aged(h, 12, 1), 1, 'the eye works again');
    assert.equal(c.draws.length, draws + 1, 'a new mesh and program');
  });
  behavior('FX hook a sound queued while the first prepare paused goes void when the retry fails', async mount => {
    const h = mount({ data: customData({ 800: [{ wav: 'late', delayWav: 5000 }] }), open: false });
    const isContextLost = h.gpu.gl.isContextLost;
    h.gpu.gl.createProgram = () => null;
    h.gpu.gl.isContextLost = () => true;
    h.eye.open(false); h.step(1);
    h.eye.effect(800, 20);
    assert.equal(h.sounds[0].valid(), true, 'a pause leaves FX on');
    h.gpu.gl.isContextLost = isContextLost;
    h.resize(); h.step(1);
    assert.equal(h.stats().enabled, false, 'the retry really failed, with no reset to move the generation');
    assert.equal(h.sounds[0].valid(), false);
  });
  behavior('FX hook an effect fired from inside destroy starts nothing', async mount => {
    const { h } = host(mount);
    const made = [], cancel = h.options.cancelAnimationFrame;
    // finishClose cancels the frame before it marks the eye closed: the one moment a destroyed eye still reads as open.
    h.options.cancelAnimationFrame = id => { made.push(h.eye.effect(12, 20, h.now(), false, { persistent: true })); return cancel?.(id); };
    h.eye.destroy();
    assert.equal(made.length, 1, 'the host was called inside destroy');
    assert.equal(made[0].count, 0);
    assert.equal(made[0].token, null);
    assert.equal(h.sounds.length, 0);
  });
  behavior('FX hook close during the closing animation does no frame work and destroy returns nothing', async mount => {
    const { h, c } = host(mount);
    await aged(h, 12, 1, { persistent: true });
    h.eye.close();
    const calls = h.gpu.calls.length, draws = c.draws.length;
    assert.ok(h.frames.size > 0, 'the closing animation runs');
    for (let n = 0; n < 10; n++) h.step(16);
    assert.equal(h.eye.state().phase, 'closing');
    assert.equal(h.gpu.calls.length, calls, 'no GL inside the 0.9 s');
    assert.equal(c.draws.length, draws);
    h.eye.onCombatCue({ kind: 'hit', t: h.now(), eventId: 'closing', entity: 20, damage: 1, segment: 0, hand: 'right', facts: { s: 10, t: 20, tk: 'mob', ty: 10, skl: 0 } });
    assert.equal(h.stats().active, 0);
    const layer = h.fxCanvas();
    assert.equal(layer.parentNode !== null, true, 'the layer is in the document until destroy');
    h.eye.destroy();
    assert.equal(layer.parentNode === null, true, 'T3: destroy takes it out');
    assert.equal(h.eye.effect(12, 20), 0);
    assert.deepEqual(h.eye.effect(12, 20, h.now(), false, { persistent: true }), { count: 0, token: null });
    assert.equal(h.eye.stop(1), 0);
    assertBalanced(h);
    assert.equal(h.gpu.draws.length, 0);
  });
  behavior('FX hook T4 a sight frame on a closed eye parses nothing and draws no cast bar', async mount => {
    const { h, c } = host(mount, { open: false });
    const parse = JSON.parse;
    let parsed = 0;
    JSON.parse = (...args) => { parsed++; return parse(...args); };
    try {
      const frame = JSON.stringify({ events: [{ event: { eventType: 'cast', facts: { ms: 800, el: 0 } } }] });
      h.eye.onCombatCue({ kind: 'cast', t: h.now(), entity: 20, frame });
      assert.deepEqual(h.eye.effect(12, 20, h.now(), false, { until: h.now() + 800 }), { count: 0, token: null });
      for (let n = 0; n < 5; n++) h.step(16);
    } finally { JSON.parse = parse; }
    assert.equal(parsed, 0);
    assert.equal(h.frames.size, 0);
    assert.equal(c.draws.length, 0);
    assert.equal(h.stats().active, 0);
    assert.equal(h.gpu.calls.length, 0, 'the context is not even made');
  });
  // Mesh failures cost that effect only.
  for (const [label, fail] of [
    ['first shader', gl => { let calls = 0; const raw = gl.getShaderParameter; gl.getShaderParameter = (...args) => ++calls === 1 ? false : raw(...args); return /shader compile/; }],
    ['second shader', gl => { let calls = 0; const raw = gl.getShaderParameter; gl.getShaderParameter = (...args) => ++calls === 2 ? false : raw(...args); return /shader compile/; }],
    ['program allocation', gl => { gl.createProgram = () => null; return /program allocation/; }],
    ['aPosition', gl => { const raw = gl.getAttribLocation; gl.getAttribLocation = (program, name) => name === 'aPosition' ? -1 : raw(program, name); return /shader attributes/; }],
    ['aUv', gl => { const raw = gl.getAttribLocation; gl.getAttribLocation = (program, name) => name === 'aUv' ? -1 : raw(program, name); return /shader attributes/; }],
  ]) behavior(`FX hook a cylinder ${String(label)} failure reports its own reason and leaves nothing live`, async mount => {
    const { h } = host(mount);
    const before = { shaders: h.gpu.resources.Shader.created - h.gpu.resources.Shader.deleted, programs: h.gpu.resources.Program.created - h.gpu.resources.Program.deleted, buffers: h.gpu.resources.Buffer.created - h.gpu.resources.Buffer.deleted };
    const reason = fail(h.gpu.gl);
    assert.equal(h.eye.effect(12, 20), 0);
    const codes = h.diagnoses.filter(([code]) => code === 'webgl2');
    assert.equal(codes.length, 1);
    assert.match(codes[0][1], reason);
    assert.equal(h.gpu.resources.Shader.created - h.gpu.resources.Shader.deleted, before.shaders, 'shaders');
    assert.equal(h.gpu.resources.Buffer.created - h.gpu.resources.Buffer.deleted, before.buffers, 'buffers');
    assert.equal(h.stats().gl.buffersCreated - h.stats().gl.buffersDeleted, before.buffers, 'buffer stats');
  });
  behavior('FX hook a mesh failure on a context just lost pauses without a report', async mount => {
    const { h } = host(mount);
    h.gpu.gl.isContextLost = () => true;
    h.gpu.gl.createBuffer = () => null;
    assert.equal(h.eye.effect(12, 20), 0);
    assert.deepEqual(h.diagnoses.filter(([code]) => code === 'webgl2'), []);
  });
  for (const [label, name, value] of [['buffer', 'createBuffer', null], ['vertex array', 'createVertexArray', null]]) {
    behavior(`FX hook a mesh ${label} that cannot be made loses the cylinder and keeps the sprites`, async mount => {
      const { h, c } = host(mount);
      const real = h.gpu.gl[name];
      h.gpu.gl[name] = () => value;
      assert.equal(h.eye.effect(12, 20), 0, 'no mesh, no effect');
      assert.equal(h.diagnoses.filter(([code]) => code === 'webgl2').length, 1);
      h.gpu.gl[name] = real;
      assert.equal(h.eye.effect(0, 20), 4, 'sprites keep playing');
      await settled(); h.step(1);
      assert.equal(h.gpu.draws.length, 4);
      assert.equal(h.stats().gl.buffers, 1, 'the failure left only the sprite buffer');
      assert.equal(h.stats().gl.buffersCreated - h.stats().gl.buffersDeleted, 1, 'and stats count what was really made');
      assert.equal(c.draws.length, 0);
    });
  }
  behavior('FX hook a program that cannot link loses the cylinder and keeps the sprites', async mount => {
    const { h } = host(mount);
    const { getProgramParameter } = h.gpu.gl;
    h.gpu.gl.getProgramParameter = () => false;
    assert.equal(h.eye.effect(12, 20), 0);
    assert.equal(h.gpu.resources.Program.created - h.gpu.resources.Program.deleted, 1, 'the failed program is deleted');
    assert.equal(h.gpu.resources.Shader.created, h.gpu.resources.Shader.deleted, 'its shaders too');
    h.gpu.gl.getProgramParameter = getProgramParameter;
    assert.equal(h.eye.effect(0, 20), 4);
    assert.equal(h.stats().gl.programs, 1);
  });
  behavior('FX hook a cylinder program with no vertex input is refused', async mount => {
    const { h } = host(mount);
    const { getAttribLocation } = h.gpu.gl;
    h.gpu.gl.getAttribLocation = () => -1;
    assert.equal(h.eye.effect(12, 20), 0);
    assert.equal(h.gpu.resources.Buffer.created - h.gpu.resources.Buffer.deleted, 1, 'only the sprite buffer remains');
    assert.equal(h.gpu.resources.VertexArray.created - h.gpu.resources.VertexArray.deleted, 1);
    h.gpu.gl.getAttribLocation = getAttribLocation;
    assert.equal(h.eye.effect(12, 20), 1, 'the next try builds it');
  });
  behavior('FX hook a row with no sides makes no mesh', async mount => {
    const { h } = host(mount, { data: customData({ 800: [ring({ totalCircleSides: 0 })], 801: [ring({ circleSides: 0 })], 802: [ring({ totalCircleSides: 0, circleSides: 5 })] }, { 'data/texture/effect/unit.tga': '/fixture/ring.png' }) });
    const created = h.gpu.resources.Buffer.created;
    assert.equal(h.eye.effect(800, 20), 0);
    assert.equal(h.eye.effect(801, 20), 0);
    assert.equal(h.eye.effect(802, 20), 0);
    assert.equal(h.gpu.resources.Buffer.created, created);
  });
  behavior('FX hook a lost context forgets the meshes and the next effect builds them again', async mount => {
    const { h, c } = host(mount);
    await aged(h, 12, 1, { persistent: true });
    const created = h.gpu.resources.Buffer.created, programs = h.gpu.resources.Program.created, deleted = [h.gpu.resources.Buffer.deleted, h.gpu.resources.Program.deleted];
    h.fxCanvas().fire('webglcontextlost');
    assert.deepEqual([h.gpu.resources.Buffer.deleted, h.gpu.resources.Program.deleted], deleted, 'every handle died with the context, nothing is deleted');
    assert.equal(h.stats().active, 0);
    assert.equal(h.stats().gl.buffers, 0);
    assert.equal(h.eye.effect(0, 20), 0, 'nothing starts on a lost context');
    h.fxCanvas().fire('webglcontextrestored');
    await settled();
    c.viewports.length = 0;
    const made = await aged(h, 12, 1, { persistent: true });
    assert.equal(made.count, 1);
    assert.equal(h.gpu.resources.Program.created, programs + 2, 'both programs again');
    assert.equal(h.gpu.resources.Buffer.created, created + 2, 'both buffers again');
    assert.equal(c.draws.length, 2);
    near(c.draws[1].viewport, c.draws[0].viewport, 'the new program gets its scene size');
    assert.equal(new Set(c.viewports.map(({ program }) => program)).size, 2, 'sent afresh to both new programs');
  });
  behavior('FX hook close balances every cylinder resource', async mount => {
    const { h } = host(mount);
    h.eye.effect(336, 20, h.now(), false, { persistent: true });
    h.eye.effect(12, 20, h.now(), false, { persistent: true });
    await settled(); h.step(1);
    h.eye.close();
    for (let n = 0; n < 80 && h.frames.size; n++) h.step(16);
    assertBalanced(h);
  });
  // Performance gate (user ruling 11/06: simulation only). A = open eye + F11/F12, B = A + one persistent CYLINDER.
  function counters(h) {
    const reads = { count: 0 }, size = { offsetWidth: h.log.offsetWidth, offsetHeight: h.log.offsetHeight };
    for (const key of Object.keys(size)) Object.defineProperty(h.log, key, { configurable: true, get() { reads.count++; return size[key]; } });
    // odin-eye-text.js:11 measures the log for its own text capture on every open frame, cylinder or not. That is A's cost: B may not add to it.
    const rect = h.log.getBoundingClientRect?.bind(h.log);
    h.log.getBoundingClientRect = () => { reads.rect++; return rect?.() ?? { left: 0, top: 0, right: size.offsetWidth, bottom: size.offsetHeight, width: size.offsetWidth, height: size.offsetHeight }; };
    reads.rect = 0;
    return reads;
  }
  const ONCE = ['createTexture', 'createBuffer', 'createProgram', 'createShader', 'createVertexArray', 'compileShader', 'linkProgram', 'texImage2D', 'bufferData'];
  // The engine under a silent double, as the frame guard in odin-fx-shared-gl-cases: the eye's own frame and the recording double allocate for their own reasons.
  behavior('FX hook performance: frames with a persistent cylinder build no Map table, promise, array copy or typed array', async () => {
    let guarding = false, clock = 1000, cylinders = 0;
    const counts = {}, restore = [], gpu = typedGl({ quiet: () => guarding });
    const strip = gpu.gl.drawArrays;
    gpu.gl.TRIANGLES = 4000;
    gpu.gl.drawArrays = (mode, first, count) => { if (mode === gpu.gl.TRIANGLES) cylinders++; else strip(mode, first, count); };
    const fx = globalThis.roOdinFxEngine.create({ data: realData, now: () => clock, random: () => .5, requestIdle: () => {}, selfId: () => 10, cell: CELL,
      makeCanvas: () => ({ width: 1, height: 1, getContext: kind => kind === 'webgl2' ? gpu.gl : null }), loadImage: url => image(url),
      project: entity => ({ x: 50, y: 50, held: { entity } }) });
    const watched = (proto, name, only = () => true) => {
      const raw = proto[name];
      proto[name] = function (...args) { if (guarding && only(args)) counts[name] = (counts[name] ?? 0) + 1; return raw.apply(this, args); };
      restore.push(() => { proto[name] = raw; });
    };
    for (const name of ['clear', 'set', 'delete']) watched(Map.prototype, name);
    for (const name of ['map', 'filter', 'splice', 'slice', 'concat', 'flat', 'flatMap']) watched(Array.prototype, name);
    watched(Array.prototype, 'push', ([value]) => !!value?.owner);
    watched(Promise.prototype, 'then');
    const RealFloat32Array = globalThis.Float32Array;
    try {
      fx.preload(); await settled();
      const run = () => { clock += 16; fx.update(clock, 400, 400); fx.draw(true); fx.draw(false); };
      const made = fx.hold(12, 20, clock, false, undefined, undefined, true);
      await settled();
      for (let n = 0; n < 5; n++) { run(); await settled(); }
      const cue = n => ({ kind: 'hit', eventId: 'e' + n, entity: 20, damage: 120, t: clock, segment: 0, hand: 0, facts: { ty: 10, tk: 'mob', s: 10, t: 20, skl: 0 } });
      globalThis.Float32Array = new Proxy(RealFloat32Array, { construct(target, args) { if (guarding) counts.Float32Array = (counts.Float32Array ?? 0) + 1; return new target(...args); } });
      for (let n = 0; n < 3; n++) {
        fx.onCue(cue(n));
        guarding = true;
        const before = cylinders;
        for (let f = 0; f < 30; f++) run();
        guarding = false;
        assert.equal(cylinders - before, 30, 'one cylinder draw in every guarded frame');
      }
      assert.ok(gpu.quietDraws.count > 0, 'the guarded frames drew the hits as well');
      assert.equal(fx.stats().active, 1, 'the hits retired and the cylinder stayed');
      assert.deepEqual(counts, {});
      assert.equal(fx.stop(made.token), 1);
    } finally { guarding = false; globalThis.Float32Array = RealFloat32Array; for (const undo of restore) undo(); fx.destroy(); }
  });
  for (const [phase, animate] of [['opening', true], ['steady', false]]) behavior(`FX hook performance ${phase}: a persistent cylinder adds one draw and no creation, layout read or allocation`, async mount => {
    const scenes = [false, true].map(() => { const { h, c } = host(mount, { open: false, numbers: false }); h.eye.open(animate); h.step(1); return { h, c, reads: counters(h) }; });
    await settled();
    const [a, b] = scenes;
    const orderedDraws = ({ c }) => c.order.length;
    b.h.eye.effect(12, 20, b.h.now(), false, { persistent: true });
    await settled(); b.h.step(1); a.h.step(1); await settled();
    assert.equal(b.c.draws.length, 1, 'the cylinder is drawing');
    const fill = async ({ h }) => { h.attack({ ty: 10 }); h.step(1); await settled(); h.step(1); };
    await fill(a); await fill(b);
    assert.equal(a.h.stats().active + 1, b.h.stats().active);
    for (const scene of scenes) scene.reads.count = scene.reads.rect = 0; // Open and the first resize measure once, outside the frames under test.
    for (let frame = 0; frame < 5; frame++) {
      const before = scenes.map(scene => [orderedDraws(scene), Object.fromEntries(ONCE.map(name => [name, named(name)(scene.h)]))]);
      for (const scene of scenes) scene.h.step(1);
      const added = scenes.map((scene, index) => orderedDraws(scene) - before[index][0]);
      assert.ok(added[0] > 0, `frame ${frame}: A does draw`);
      assert.equal(added[1], added[0] + 1, `frame ${frame}: exactly one draw more than A`);
      scenes.forEach((scene, index) => assert.deepEqual(Object.fromEntries(ONCE.map(name => [name, named(name)(scene.h)])), before[index][1], `frame ${frame} scene ${index}: no GL resource built`));
    }
    assert.equal(a.reads.count, 0, 'A reads no layout');
    assert.equal(b.reads.count, 0, 'B reads no layout');
    assert.equal(b.reads.rect, a.reads.rect, 'the cylinder adds no DOM read to what the open eye already does');
    for (const { h } of scenes) h.eye.close();
    const closing = scenes.map(scene => [orderedDraws(scene), scene.h.gpu.calls.length]);
    for (let n = 0; n < 80 && scenes.some(({ h }) => h.frames.size); n++) for (const { h } of scenes) h.step(16);
    scenes.forEach((scene, index) => {
      assert.equal(orderedDraws(scene), closing[index][0], `scene ${index}: no draw in the closing phase`);
      assert.equal(scene.h.gpu.calls.length, closing[index][1], `scene ${index}: no GL call in the closing phase`);
      assert.equal(scene.h.frames.size, 0, `scene ${index}: rAF stopped`);
    });
    for (const scene of scenes) { for (let n = 0; n < 5; n++) scene.h.step(16); assert.equal(orderedDraws(scene), closing[scenes.indexOf(scene)][0]); }
  });
  behavior('FX hook the per-frame cylinder path holds no literal, closure or allocation in its source', async () => {
    const source = file => readFileSync(new URL(`../../ops/ro-stack/dashboard/${file}`, import.meta.url), 'utf8');
    const body = (text, name) => {
      const start = text.indexOf(`function ${name}(`);
      assert.ok(start >= 0, name);
      let depth = 0, at = text.indexOf('{', start);
      const open = at;
      for (; at < text.length; at++) {
        if (text[at] === '{') depth++;
        if (text[at] === '}' && --depth === 0) break;
      }
      return text.slice(open + 1, at).replace(/\/\/.*$/gm, '');
    };
    const forbidden = /\bnew\b|=>|\.\.\.|\[\s*\]|[=(,]\s*\[|[=(,]\s*\{|\.(?:map|filter|slice|concat|splice|flat|flatMap|from|keys|values|entries)\(|`/;
    for (const [file, names] of [['odin-fx-engine.mjs', ['cylinderFrame', 'turn', 'update']], ['odin-fx-gl.mjs', ['drawCylinder', 'paint']]]) {
      for (const name of names) assert.doesNotMatch(body(source(file), name), forbidden, `${name} allocates`);
    }
  });
  behavior('FX hook a real image load gives the cylinder its texture and a missing one drops it', async mount => {
    const requests = [];
    const { h, c } = host(mount, { loadImage: url => { requests.push(url); return image(url); } });
    h.eye.effect(12, 20, h.now(), false, { until: h.now() + 1000 });
    assert.ok(requests.some(url => /ring_yellow/.test(url)) || (await settled(), requests.some(url => /ring_yellow/.test(url))), 'loaded at spawn, not in a frame');
    h.step(1);
    assert.equal(c.draws.length, 1);
    const bad = rows(ring({ textureName: 'nothing', duration: 1000 }));
    const other = host(mount, { data: bad });
    assert.equal(other.h.eye.effect(800, 20), 0, 'an unknown texture is a missing asset');
    assert.deepEqual(other.h.diagnoses, [['missing-asset', 'data/texture/effect/nothing.tga']]);
    assert.equal(other.h.stats().gl.references, 0);
    assert.equal(other.h.stats().active, 0);
  });
}
