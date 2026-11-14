// Cases of scripts/test-g211-fx-eye.mjs for FX-HOOK (PLAN 2.2-2.3): CYLINDER and sound-only rows, until/persistent/stop, ground positions and the closed-eye invariant.
// Every case enters through eye.effect/eye.stop/open/close, so the mutation runner reaches them by name. Expected values are worked by hand from RBL Effects/Cylinder.js:210-306.
import assert from 'node:assert/strict';
import test from 'node:test';
import { settled, realData, customData, sprite, strFixture, mountFx } from './odin-fx-fixture.mjs';

// As the file's own behavior(), but a finished case gives its hosts up: node:test keeps every test's callbacks to the end, and over a hundred more open eyes would hold a gigabyte of heap.
export const hookCase = (name, fn) => {
  void test(name, { timeout: 15000 }, async t => {
    const hosts = [];
    t.after(() => { for (const h of hosts.reverse()) h.cleanup(); hosts.length = 0; });
    await fn(options => { const h = mountFx(options); hosts.push(h); return h; }, t);
  });
};
export const ZOOM = 2, CELL = 6;
export const near = (actual, expected, message) => {
  assert.equal(actual.length, expected.length, message);
  actual.forEach((n, index) => assert.ok(Math.abs(n - expected[index]) < .0001, `${message}[${index}]: ${n} != ${expected[index]}`));
};
export const close = (actual, expected, message) => assert.ok(Math.abs(actual - expected) < .0001, `${message}: ${actual} != ${expected}`);
export const ring = (extra = {}) => ({ type: 'CYLINDER', textureName: 'unit', attachedEntity: true, bottomSize: 1, topSize: 5, height: 4, ...extra });
export const rows = (...list) => customData({ 800: list }, { 'data/texture/effect/unit.tga': '/fixture/ring.png' });

// The shared double accepts only the sprite draw. A cylinder is the one other draw, recorded here with the uniforms that were current for it.
export function watch(h) {
  const gl = h.gpu.gl, draws = [], sent = {}, order = [], wraps = [], viewports = [], meshBuffers = new Set();
  Object.assign(gl, { TRIANGLES: 4000, REPEAT: 4001, STATIC_DRAW: 4002 });
  const { drawArrays: strip, uniform2f, uniform4fv, blendFuncSeparate, bindTexture, texParameteri, useProgram, bindVertexArray, bindBuffer, bufferData } = gl;
  let dst = null, texture = null, program = null, vertexArray = null, arrayBuffer = null;
  gl.uniform2f = (location, x, y) => { sent[location.name] = [x, y]; if (location.name === 'uViewport') viewports.push({ program, size: [x, y] }); uniform2f(location, x, y); };
  gl.bufferData = (...args) => { if (args[2] === gl.STATIC_DRAW) meshBuffers.add(arrayBuffer); bufferData(...args); };
  gl.uniform4fv = (location, values) => { sent[location.name] = Array.from(values); uniform4fv(location, values); };
  gl.blendFuncSeparate = (...args) => { dst = args[1]; blendFuncSeparate(...args); };
  gl.bindTexture = (...args) => { texture = args[1]; bindTexture(...args); };
  gl.texParameteri = (...args) => { if (args[2] === gl.REPEAT) wraps.push(texture); texParameteri(...args); };
  gl.useProgram = value => { program = value; useProgram(value); };
  gl.bindVertexArray = value => { vertexArray = value; bindVertexArray(value); };
  gl.bindBuffer = (target, value) => { arrayBuffer = value; bindBuffer(target, value); };
  gl.drawArrays = (mode, first, count) => {
    order.push({ mode, program, vertexArray, arrayBuffer });
    if (mode !== gl.TRIANGLES) return strip(mode, first, count);
    draws.push({ first, count, x: sent.uPlace[0], y: sent.uPlace[1], shape: sent.uShape, turn: sent.uTurn, color: sent.uColor, viewport: sent.uViewport, dst, url: h.gpu.images.get(texture)?.url, vertexArray });
  };
  return { draws, order, wraps, sent, viewports, meshBuffers };
}
export function host(mount, options) {
  const h = mount(options);
  return { h, c: watch(h), feet: () => { const p = h.eye.projectDamage(20, [0, 0, 0]); return { x: p.x / ZOOM, y: p.y / ZOOM }; } };
}
// Effect at now, its texture loaded, then one frame the given age after it.
export async function aged(h, id, age, last) {
  const made = h.eye.effect(id, 20, h.now(), false, last);
  await settled(); h.step(age);
  return made;
}
export const named = name => h => h.gpu.calls.filter(([call]) => call === name).length;
export const clears = named('clear');
const IDENTITY = [1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1, 0];
const cs = degrees => [Math.cos(degrees * Math.PI / 180), Math.sin(degrees * Math.PI / 180)];
// Independent of the product's in-place turn: gl-matrix's rotation matrices multiplied on the right.
const rotation = (axis, degrees) => {
  const [c, s] = cs(degrees);
  return { x: [[1, 0, 0], [0, c, s], [0, -s, c]], y: [[c, 0, -s], [0, 1, 0], [s, 0, c]], z: [[c, s, 0], [-s, c, 0], [0, 0, 1]] }[axis];
};
const times = (a, b) => b.map(column => [0, 1, 2].map(row => a[0][row] * column[0] + a[1][row] * column[1] + a[2][row] * column[2]));
const flat = (...turns) => turns.reduce(times, [[1, 0, 0], [0, 1, 0], [0, 0, 1]]).flatMap(column => [...column, 0]);

export function registerHookCases(behavior = hookCase) {
  behavior('FX hook effect 12 is a CYLINDER at its caster\'s feet with its texture, sound and blend', async mount => {
    const { h, c, feet } = host(mount);
    const until = h.now() + 3000;
    const made = await aged(h, 12, 1000, { until });
    assert.equal(made.count, 1);
    assert.ok(made.token > 0, 'a named call gets a token');
    assert.equal(c.draws.length, 1, 'one draw');
    const draw = c.draws[0], at = feet();
    near([draw.x, draw.y], [at.x, at.y], 'the bottom ring is centred on the caster');
    assert.match(draw.url, /ring_yellow\.tga\.png$/);
    assert.equal(draw.first, 0);
    assert.equal(draw.count, 120, 'default 20 sides of two triangles');
    near(draw.shape, [1, 5, 4, CELL], 'animation 2 at 1000 ms of 3000: full top');
    near(draw.color, [1, 1, 1, .8], 'alphaMax between the fades');
    assert.equal(draw.dst, h.gpu.gl.ONE, 'blendMode 2');
    near(draw.viewport, [h.stats().effects.length ? h.log.offsetWidth / ZOOM : 0, h.log.offsetHeight / ZOOM], 'scene size reaches the second program');
    assert.deepEqual(h.sounds.map(sound => sound.wav), ['effect/ef_beginspell']);
    assert.equal(h.gpu.draws.length, 0, 'not a sprite');
  });
  behavior('FX hook effect 12 follows its caster when the caster moves', async mount => {
    const { h, c, feet } = host(mount);
    await aged(h, 12, 1, { until: h.now() + 3000 });
    h.sink.live = live => ({ ...live, monsters: [{ id: 20, x: 103, y: 101 }] });
    h.step(1);
    near([c.draws.at(-1).x, c.draws.at(-1).y], [feet().x, feet().y], 'attached to the entity');
    assert.notEqual(c.draws.at(-1).x, c.draws[0].x);
  });
  for (const [animation, duration, age, expected] of [
    [1, 2000, 500, [1, 5, 2]], [1, 2000, 1500, [1, 5, 4]], [1, 800, 200, [1, 5, 1]],
    [2, 2000, 500, [1, 2.5, 4]], [2, 2000, 1500, [1, 5, 4]], [2, 800, 200, [1, 1.25, 4]],
    [3, 1000, 250, [.75, 3.75, 2]], [3, 1000, 750, [.25, 1.25, 2]], [3, 1000, 500, [.5, 2.5, 4]],
    [4, 1000, 250, [.25, 1.25, 4]], [5, 1000, 250, [1, 5, 2]], [5, 1000, 750, [1, 5, 2]], [undefined, 1000, 250, [1, 5, 4]],
  ]) behavior(`FX hook animation ${String(animation)} of ${String(duration)} ms at ${String(age)} ms sizes the cylinder`, async mount => {
    const { h, c } = host(mount, { data: rows(ring({ animation, duration })) });
    await aged(h, 800, age);
    near(c.draws[0].shape, [...expected, CELL], 'bottom, top, height, cell');
  });
  behavior('FX hook a cylinder\'s size follows the instance until, not the five second default', async mount => {
    const { h, c } = host(mount, { data: rows(ring({ animation: 3 })) });
    await aged(h, 800, 2000, { until: h.now() + 8000 });
    near(c.draws[0].shape, [.75, 3.75, 2, CELL], 'a quarter of 8000 ms');
  });
  for (const [label, [extra, age, alpha]] of Object.entries({
    'fades in': [{ fade: true, alphaMax: .8 }, 100, .32], 'holds': [{ fade: true, alphaMax: .8 }, 500, .8], 'fades out': [{ fade: true, alphaMax: .8 }, 900, .32],
    'does not fade': [{ alphaMax: .8 }, 100, .8], 'defaults to opaque': [{}, 100, 1], 'treats zero alpha as opaque': [{ alphaMax: 0 }, 100, 1],
  })) behavior(`FX hook alpha ${label}`, async mount => {
    const { h, c } = host(mount, { data: rows(ring({ duration: 1000, ...Object(extra) })) });
    await aged(h, 800, age);
    close(c.draws[0].color[3], alpha, 'alpha');
  });
  behavior('FX hook colour and blend come from the row with RBL defaults', async mount => {
    const { h, c } = host(mount, { data: customData({ 800: [ring({ duration: 1000, red: .5, green: 0, blue: .25, blendMode: 8 })], 801: [ring({ duration: 1000 })], 802: [ring({ duration: 1000, blendMode: 99 })] },
      { 'data/texture/effect/unit.tga': '/fixture/ring.png' }) });
    await aged(h, 800, 1);
    near(c.draws.at(-1).color.slice(0, 3), [.5, 0, .25], 'row colour; zero stays zero');
    assert.equal(c.draws.at(-1).dst, h.gpu.gl.ONE_MINUS_SRC_ALPHA, 'blendMode 8');
    h.step(1000);
    await aged(h, 801, 1);
    near(c.draws.at(-1).color.slice(0, 3), [1, 1, 1], 'white by default');
    assert.equal(c.draws.at(-1).dst, h.gpu.gl.ONE_MINUS_SRC_ALPHA);
    h.step(1000);
    await aged(h, 802, 1);
    assert.equal(c.draws.at(-1).dst, h.gpu.gl.ONE_MINUS_SRC_ALPHA, 'out of range falls back');
  });
  for (const [label, [extra, expected]] of Object.entries({
    'posX': [{ posX: 1 }, [1, 0]], 'posY': [{ posY: 2 }, [0, 2]], 'posZ': [{ posZ: .5 }, [0, .5]],
    'posX, posY and posZ add up': [{ posX: 1, posY: 2, posZ: .5 }, [1, 2.5]],
    'fixed perspective lifts posZ by the camera tilt': [{ fixedPerspective: true, posZ: 1.5 }, [0, .75]],
    'fixed perspective with posY': [{ fixedPerspective: true, posY: 2, posZ: 1 }, [0, .5 + Math.sin(Math.PI / 3)]],
    'fixed perspective with posX': [{ fixedPerspective: true, posX: 1, posZ: 1 }, [1, .5 + Math.sin(Math.PI / 3)]],
  })) behavior(`FX hook position ${label}`, async mount => {
    const { h, c, feet } = host(mount, { data: rows(ring({ duration: 1000, ...Object(extra) })) });
    await aged(h, 800, 1);
    near([c.draws[0].x, c.draws[0].y], [feet().x + expected[0] * CELL, feet().y - expected[1] * CELL], 'cell offset on the fixed axes');
  });
  for (const [label, [extra, expected]] of Object.entries({
    'none': [{}, () => IDENTITY],
    'rotate turns a degree every four ms': [{ rotate: true }, t => flat(rotation('y', t / 4))],
    'angleX': [{ angleX: 90 }, () => flat(rotation('x', 90))],
    'angleY': [{ angleY: 90 }, () => flat(rotation('y', 90))],
    'rotateWithSource adds a half turn': [{ rotateWithSource: true, angleY: 112.5 }, () => flat(rotation('y', 292.5))],
    'rotateWithSource alone': [{ rotateWithSource: true }, () => flat(rotation('y', 180))],
    'angleZRandom rolls once per instance': [{ angleZRandom: 360 }, () => flat(rotation('z', 180))],
    'fixedPerspective tilts by the camera': [{ fixedPerspective: true }, () => flat(rotation('x', 60))],
    'rotations apply in RBL order': [{ rotate: true, angleX: 30, angleY: 40, angleZRandom: 100, fixedPerspective: true }, t => flat(rotation('y', t / 4), rotation('x', 30), rotation('y', 40), rotation('z', 50), rotation('x', 60))],
  })) behavior(`FX hook rotation ${label}`, async mount => {
    const { h, c } = host(mount, { data: rows(ring({ duration: 1000, ...Object(extra) })) });
    await aged(h, 800, 1);
    near(c.draws[0].turn, expected(h.now()), 'three vec4 columns');
    h.step(1);
    near(c.draws[1].turn, expected(h.now()), 'rebuilt from identity every frame');
  });
  behavior('FX hook meshes are one buffer per shape, built at spawn and never in a frame', async mount => {
    const { h, c } = host(mount, { data: customData({ 800: [ring({ duration: 1000 })], 801: [ring({ duration: 1000, topSize: 2 })], 802: [ring({ duration: 1000, totalCircleSides: 8, circleSides: 5 })], 803: [ring({ duration: 1000, totalCircleSides: 8 })], 804: [ring({ duration: 1000, totalCircleSides: 8, circleSides: 5, repeatTextureX: 5 })], 805: [ring({ duration: 1000, totalCircleSides: 10, circleSides: 5 })] },
      { 'data/texture/effect/unit.tga': '/fixture/ring.png' }) });
    const buffers = () => h.gpu.resources.Buffer.created, programs = () => h.gpu.resources.Program.created;
    const [baseBuffers, basePrograms] = [buffers(), programs()];
    h.eye.effect(800, 20);
    assert.equal(buffers(), baseBuffers + 1, 'built at spawn');
    assert.equal(programs(), basePrograms + 1, 'the cylinder program is built when the first one needs it');
    h.eye.effect(801, 20);
    assert.equal(buffers(), baseBuffers + 1, 'same shape, same buffer');
    assert.equal(programs(), basePrograms + 1, 'one cylinder program');
    await settled(); h.step(1);
    assert.equal(c.draws.length, 2);
    assert.equal(c.draws[0].vertexArray, c.draws[1].vertexArray, 'shared geometry');
    h.eye.effect(802, 20);
    assert.equal(buffers(), baseBuffers + 2, 'another shape, another buffer');
    h.eye.effect(803, 20);
    assert.equal(buffers(), baseBuffers + 3, 'circleSides defaults to totalCircleSides');
    h.eye.effect(804, 20);
    assert.equal(buffers(), baseBuffers + 4, 'the texture repeat is part of the shape');
    h.eye.effect(805, 20);
    assert.equal(buffers(), baseBuffers + 5, 'so is the size of the whole circle');
    await settled(); c.draws.length = 0; h.step(1);
    assert.deepEqual(c.draws.map(draw => draw.count), [120, 120, 30, 48, 30, 30], 'six vertices per drawn side');
    assert.equal(new Set(c.draws.map(draw => draw.vertexArray)).size, 5, 'each shape draws from its own geometry');
    assert.equal(h.stats().gl.buffers, 6, 'stats count the meshes');
    assert.equal(h.stats().gl.programs, 2, 'stats count both programs');
    h.step(1);
    assert.equal(buffers(), baseBuffers + 5, 'frames build nothing');
  });
  behavior('FX hook mesh vertices are RBL\'s ring of two triangles per side', async mount => {
    const { h } = host(mount, { data: rows(ring({ duration: 1000, totalCircleSides: 4, circleSides: 2, repeatTextureX: 3 })) });
    const uploads = [], { bufferData } = h.gpu.gl;
    h.gpu.gl.bufferData = (...args) => { uploads.push(args); bufferData(...args); };
    h.eye.effect(800, 20);
    assert.equal(uploads.length, 1);
    assert.equal(uploads[0][2], h.gpu.gl.STATIC_DRAW);
    const corner = (i, top) => [[0, 1], [1, 0], [0, -1]][i].concat(top, i / 4 * 2 * 3, 1 - top);
    near(Array.from(uploads[0][1]), [corner(0, 0), corner(0, 1), corner(1, 0), corner(0, 1), corner(1, 0), corner(1, 1), corner(1, 0), corner(1, 1), corner(2, 0), corner(1, 1), corner(2, 0), corner(2, 1)].flat(), 'x, y, top, u, v');
  });
  behavior('FX hook a row with no repeat wraps its texture once round the ring', async mount => {
    const { h } = host(mount, { data: rows(ring({ duration: 1000, totalCircleSides: 4, circleSides: 2 })) });
    const uploads = [], { bufferData } = h.gpu.gl;
    h.gpu.gl.bufferData = (...args) => { uploads.push(args); bufferData(...args); };
    h.eye.effect(800, 20);
    near(Array.from(uploads[0][1]).filter((_, index) => index % 5 === 3).slice(0, 6), [0, 0, .5, 0, .5, .5], 'u across the first side, i / sides');
  });
  behavior('FX hook a texture only wraps for a row that repeats it', async mount => {
    const { h, c } = host(mount, { data: customData({ 800: [ring({ duration: 1000 })], 801: [ring({ duration: 1000, repeatTextureX: 1 })], 802: [ring({ duration: 1000, repeatTextureX: 5 })] },
      { 'data/texture/effect/unit.tga': '/fixture/ring.png' }) });
    await aged(h, 800, 1); await aged(h, 801, 1);
    assert.equal(c.wraps.length, 0);
    await aged(h, 802, 1);
    assert.ok(c.wraps.length > 0);
  });
  behavior('FX hook sprites draw from their own program and geometry after a cylinder', async mount => {
    const { h, c } = host(mount, { data: customData({ 800: [ring({ duration: 1000 })], 801: [sprite({ attachedEntity: true })] }, { 'data/texture/effect/unit.tga': '/fixture/ring.png' }) });
    h.eye.effect(800, 20); h.eye.effect(801, 20);
    await settled(); h.step(1); h.step(1); h.step(1);
    assert.deepEqual(c.order.map(draw => draw.mode), [c.order[0].mode, c.order[1].mode, c.order[0].mode, c.order[1].mode, c.order[0].mode, c.order[1].mode]);
    const [cylinder, strip] = c.order;
    assert.equal(cylinder.mode, h.gpu.gl.TRIANGLES); assert.equal(strip.mode, h.gpu.gl.TRIANGLE_STRIP);
    assert.notEqual(cylinder.program, strip.program, 'two programs');
    assert.notEqual(cylinder.vertexArray, strip.vertexArray, 'two geometries');
    for (const [n, draw] of c.order.entries()) {
      assert.equal(draw.program, c.order[n % 2].program, 'a frame starts on the sprite program and each kind switches to its own');
      assert.equal(draw.vertexArray, c.order[n % 2].vertexArray);
      assert.equal(draw.arrayBuffer, strip.arrayBuffer, 'vertex updates land in the sprite buffer');
      assert.equal(c.meshBuffers.has(draw.arrayBuffer), false, 'never in a mesh');
    }
    const uses = named('useProgram')(h), steps = named('bindVertexArray')(h);
    h.eye.stop(0);
    c.order.length = 0;
    h.step(1);
    assert.equal(named('useProgram')(h) - uses, 2, 'one switch to the cylinder, one back at the next sprite');
    assert.equal(named('bindVertexArray')(h) - steps, 2);
  });
  behavior('FX hook a resize reaches each program while it is current', async mount => {
    const { h } = host(mount, { data: rows(ring({ duration: 1000 })) });
    await aged(h, 800, 1);
    const seen = [], { uniform2f, useProgram } = h.gpu.gl;
    let program = null;
    h.gpu.gl.useProgram = value => { program = value; useProgram(value); };
    h.gpu.gl.uniform2f = (location, ...rest) => { if (location.name === 'uViewport') seen.push([location, program, ...rest]); uniform2f(location, ...rest); };
    h.log.offsetWidth = 500; h.log.offsetHeight = 300; h.resize(); h.step(1);
    assert.equal(seen.length, 2, 'one for each program');
    assert.notEqual(seen[0][1], seen[1][1], 'each on its own program');
    near(seen[0].slice(2), [250, 150], 'scene size');
    near(seen[1].slice(2), [250, 150], 'scene size');
    seen.length = 0;
    h.log.offsetWidth = 600; h.resize(); h.step(1);
    assert.equal(seen.length, 2, 'a change of width alone reaches both');
    seen.length = 0;
    h.log.offsetHeight = 200; h.resize(); h.step(1);
    assert.equal(seen.length, 2, 'a change of height alone reaches both');
  });
  behavior('FX hook consecutive cylinders of one shape switch nothing', async mount => {
    const { h } = host(mount, { data: rows(ring({ duration: 1000 })) });
    h.eye.effect(800, 20); h.eye.effect(800, 20);
    await settled(); h.step(1);
    const [uses, binds, viewports] = [named('useProgram')(h), named('bindVertexArray')(h), named('uniform2f')(h)];
    h.step(1);
    assert.equal(named('useProgram')(h) - uses, 2, 'in and out of the sprite program once');
    assert.equal(named('bindVertexArray')(h) - binds, 2, 'the sprite geometry, then the one mesh once');
    assert.equal(named('uniform2f')(h) - viewports, 2, 'one place each and no second viewport');
  });
  // Rule: a call with no life is what it always was.
  behavior('FX hook the old call returns a number, keeps the five second default and gives no token', async mount => {
    const { h, c } = host(mount);
    const start = h.now();
    assert.equal(h.eye.effect(12, 20), 1);
    assert.equal(h.stats().effects[0].end, start + 5000, 'row without duration');
    assert.equal(h.eye.effect(336, 20), 3, 'three cylinders; the sound-only row counts nothing');
    assert.equal(h.eye.effect(0, 20), 4);
    assert.equal(h.eye.effect(120, 20), 0, 'sound only');
    assert.equal(h.eye.effect(12, 99), 0, 'unknown actor');
    assert.equal(h.eye.effect(12, 20, Number.NaN), 0, 'a tick that is no number');
    assert.equal(h.eye.effect(12, 20, h.now() - 5000), 0, 'too old to start');
    assert.equal(h.eye.effect(12, 20, h.now() - 4999), 1, 'still inside the default');
    await settled(); h.step(5000);
    assert.ok(c.draws.length > 0, 'still drawn at five seconds (RBL EffectManager.js:547 tick > endTick)');
    assert.ok(h.stats().effects.some(effect => effect.effectId === 12));
    h.step(1);
    assert.ok(h.stats().effects.every(effect => effect.effectId !== 12), 'gone on the next tick');
  });
  behavior('FX hook ids outside the scope keep undefined-effect and return nothing', async mount => {
    const h = mount();
    const id = realData.undefinedEffects[0];
    assert.equal(h.eye.effect(id, 20), 0);
    assert.deepEqual(h.eye.effect(id, 20, h.now(), false, { until: h.now() + 1000 }), { count: 0, token: null });
    assert.deepEqual(h.eye.effect(987654, 20, h.now(), false, { persistent: true }), { count: 0, token: null });
    assert.deepEqual(h.diagnoses, [['undefined-effect', id], ['undefined-effect', 987654]]);
    assert.equal(h.stats().active, 0);
    h.diagnoses.length = 0;
    const missing = realData.missing.find(item => item.path.endsWith('.wav')), broken = Number(missing.refs[0].split('/')[0]);
    assert.equal(h.eye.effect(broken, 20), 1, 'a known id with a missing wav still draws');
    assert.deepEqual(h.diagnoses, [['missing-asset', missing.path]]);
    assert.deepEqual(h.sounds, [], 'and is silent');
  });
  // The missing wavs are worked out when the eye is made: every file a %d row can roll, not only its first.
  behavior('FX hook every file a %d row can roll is checked against the missing list', async mount => {
    const data = { ...customData({ 800: [{ wav: 'Effect/A%d', rand: [1, 3] }, { wav: 'effect/b%d', rand: [2, 3] }, { wav: 'effect/c%d', rand: [1, 1] }] }),
      missing: [{ path: 'data/wav/effect/a2.wav', refs: ['800/0'] }, { path: 'data/wav/effect/b3.wav', refs: ['800/1'] }] };
    const h = mount({ data });
    h.eye.effect(800, 20);
    assert.deepEqual(h.sounds.map(sound => sound.wav), ['effect/c1'], 'random .5: A2 in 1..3 and b3 at the top of 2..3 are missing');
  });
  behavior('FX hook types outside the plan stay out and a second position is still refused', async mount => {
    const assets = { 'data/texture/effect/unit.tga': '/fixture/ring.png' };
    const { h } = host(mount, { data: customData({ 1: [{ type: 'SPR', file: 'unit.tga' }, sprite({ type: '2D' })], 800: [sprite({ type: '2D' })], 801: [{ type: 'QuadHorn', wav: 'effect/skip' }],
      802: [ring({ fromSrc: true })], 803: [ring({ toSrc: true })], 804: [{ wav: 'effect/skip', fromSrc: true }] }, assets) });
    assert.equal(h.eye.effect(1, 20), 1, 'effect 1 keeps its 2D row and only that row');
    assert.equal(h.eye.effect(800, 20), 1, 'K6a: a 2D row on any effect draws (RBL EffectManager.js:820-822 new TwoDEffect)');
    assert.equal(h.eye.effect(801, 20), 0);
    assert.deepEqual(h.sounds.map(sound => sound.wav), ['effect/skip'], 'not drawn, still heard (RBL EffectManager.js:725-742 before :791)');
    h.sounds.length = 0;
    for (const id of [802, 803, 804]) assert.equal(h.eye.effect(id, 20), 0, `${id}`);
    assert.deepEqual(h.diagnoses.filter(([code]) => code === 'secondary-position-required').map(([, id]) => id), [802, 803, 804]);
    assert.deepEqual(h.sounds.map(sound => sound.wav), ['effect/skip'], 'its sound plays: RBL makes up the second position, this API draws nothing');
    assert.equal(h.stats().effects.filter(effect => effect.effectId > 801).length, 0, 'and no instance');
  });
  behavior('FX hook duplicate is bounded as before for every row', async mount => {
    const h = mount({ data: customData({ 800: [{ wav: 'a', duplicate: -1 }], 801: [{ wav: 'b', duplicate: 5000 }], 802: [{ wav: 'c', duplicate: 0 }] }) });
    const played = id => { h.sounds.length = 0; h.eye.effect(id, 20); return h.sounds.length; };
    assert.equal(played(800), 999, '-1 is the most there can be');
    assert.equal(played(801), 999, 'capped');
    assert.equal(played(802), 1, 'at least one');
  });
  behavior('FX hook sound-only rows play with their delays, duplicates and random files', async mount => {
    const data = customData({ 800: [{ wav: 'effect/a', delayWav: 480 }, { wav: 'effect/b', delayWav: 1320 }], 801: [{ wav: 'effect/c', duplicate: 3, timeBetweenDupli: 100, delayWav: 10 }],
      802: [{ wav: 'hit%d', rand: [3, 4] }], 803: [{ attachedEntity: true }], 804: [{ type: 'SPR', wav: 'effect/skip' }], 805: [{ wav: 'effect/d', duplicate: 2 }] });
    const h = mount({ data }), start = h.now();
    assert.equal(h.eye.effect(800, 20), 0);
    assert.deepEqual(h.sounds.map(({ wav, when }) => [wav, when]), [['effect/a', start + 480], ['effect/b', start + 1320]]);
    h.sounds.length = 0;
    assert.equal(h.eye.effect(801, 20), 0);
    assert.deepEqual(h.sounds.map(({ wav, when }) => [wav, when]), [['effect/c', start + 10], ['effect/c', start + 110], ['effect/c', start + 210]]);
    assert.equal(h.sounds[0].valid(), true);
    h.sounds.length = 0;
    h.eye.effect(802, 20);
    assert.deepEqual(h.sounds.map(sound => sound.wav), ['hit4'], 'random .5 rounds up in 3..4');
    h.sounds.length = 0;
    h.eye.effect(803, 20); h.eye.effect(804, 20);
    assert.deepEqual(h.sounds.map(sound => sound.wav), ['effect/skip'], 'a row with neither a sound nor a known type does nothing; an unknown type with a sound still sounds');
    h.sounds.length = 0;
    h.eye.effect(805, 20);
    assert.deepEqual(h.sounds.map(({ when }) => when), [start, start + 200], 'the default gap between duplicates');
    assert.equal(h.stats().active, 0, 'sound is not an instance');
    assert.deepEqual(h.eye.effect(800, 20, h.now(), false, { until: h.now() + 1000 }), { count: 0, token: null }, 'nothing to stop');
    const last = h.sounds.at(-1);
    h.eye.close();
    assert.equal(last.valid(), false, 'closing voids a sound still waiting');
  });
  behavior('FX hook a real sound-only row plays at the effect tick', async mount => {
    const h = mount(), start = h.now();
    assert.equal(h.eye.effect(120, 20), 0);
    assert.deepEqual(h.sounds.map(({ wav, when }) => [wav, when]), [['effect/assasin_cloaking', start]]);
    h.sounds.length = 0;
    h.eye.effect(101, 20);
    assert.deepEqual(h.sounds.filter(({ wav }) => wav === 'effect/black_weapon_repair_a').map(({ when }) => when), [start + 480, start + 1320], 'next to its picture rows');
    h.sounds.length = 0;
    assert.equal(h.eye.effect(18, 20), 7, 'a picture row and a sound-only row in one effect');
    assert.deepEqual(h.sounds.map(({ wav }) => wav), ['effect/ef_steal']);
  });
  // until.
  behavior('FX hook until ends the effect at that tick', async mount => {
    const { h, c } = host(mount);
    const until = h.now() + 800;
    await aged(h, 12, 800, { until });
    assert.equal(c.draws.length, 1, 'the end tick still draws (RBL EffectManager.js:547, Effects/Cylinder.js:370)');
    assert.equal(h.stats().active, 1);
    h.step(1);
    assert.equal(h.stats().active, 0, 'past until');
    assert.equal(c.draws.length, 1, 'no draw past until');
    assert.equal(h.stats().gl.references, 0, 'references back');
  });
  behavior('FX hook until outlives the five second default', async mount => {
    const { h, c } = host(mount);
    const until = h.now() + 7000;
    await aged(h, 12, 6000, { until });
    assert.equal(c.draws.length, 1, 'alive past five seconds');
    h.step(1000);
    assert.equal(h.stats().active, 1);
    h.step(1);
    assert.equal(h.stats().active, 0);
  });
  behavior('FX hook a row\'s own duration still ends first and until cuts a longer one', async mount => {
    const { h } = host(mount, { data: customData({ 800: [ring({ duration: 600 })], 801: [ring({ duration: 12200 })] }, { 'data/texture/effect/unit.tga': '/fixture/ring.png' }) });
    const start = h.now();
    h.eye.effect(800, 20, start, false, { until: start + 3000 });
    h.eye.effect(801, 20, start, false, { until: start + 3000 });
    assert.deepEqual(h.stats().effects.map(effect => effect.end), [start + 600, start + 3000]);
  });
  behavior('FX hook a long row needs a life to outlast five seconds', async mount => {
    const { h } = host(mount, { data: rows(ring({ duration: 12200 })) });
    const start = h.now();
    h.eye.effect(800, 20);
    h.eye.effect(800, 20, start, false, { until: start + 20000 });
    h.eye.effect(800, 20, start, false, {});
    assert.deepEqual(h.stats().effects.map(effect => effect.end), [start + 5000, start + 12200, start + 5000]);
  });
  behavior('FX hook an until already past starts nothing and a future one accepts an old start', async mount => {
    const { h } = host(mount);
    const start = h.now();
    assert.deepEqual(h.eye.effect(12, 20, start, false, { until: start }), { count: 0, token: null });
    assert.deepEqual(h.eye.effect(120, 20, start, false, { until: start }), { count: 0, token: null });
    assert.deepEqual(h.sounds, [], 'expired means silent as well');
    assert.equal(h.eye.effect(12, 20, start - 6000, false, { until: start + 1000 }).count, 1, 'a cast that began before the eye opened');
    assert.equal(h.stats().effects[0].end, start + 1000);
    assert.equal(h.eye.effect(12, 20, start, false, { until: Number.NaN }).count, 1, 'an until that is no number is no life');
    assert.equal(h.stats().effects[1].end, start + 5000);
    assert.equal(h.eye.effect(12, 20, start, false, { until: Infinity }).count, 1);
    assert.equal(h.stats().effects[2].end, start + 5000);
    assert.equal(h.eye.effect(12, 20, start - 6000, false, {}).count, 0, 'no life, old start: the default applies');
  });
  behavior('FX hook a row that finished before now is not started by a later until', async mount => {
    const { h } = host(mount, { data: rows(ring({ duration: 600 })) });
    const start = h.now();
    assert.deepEqual(h.eye.effect(800, 20, start - 700, false, { until: start + 3000 }), { count: 0, token: null });
    assert.equal(h.eye.effect(800, 20, start - 500, false, { until: start + 3000 }).count, 1, 'one still running is');
  });
  behavior('FX hook a delayed duplicate past until is not created', async mount => {
    const { h } = host(mount, { data: rows(ring({ duration: 1000, duplicate: 3, timeBetweenDupli: 500 })) });
    const start = h.now();
    assert.equal(h.eye.effect(800, 20, start, false, { until: start + 800 }).count, 2);
    assert.deepEqual(h.stats().effects.map(effect => effect.end), [start + 800, start + 800]);
  });
  behavior('FX hook a STR takes until as its cap and its own length as its end', async mount => {
    const { data, json } = strFixture();
    const h = mount({ data, loadJson: async () => json });
    const start = h.now();
    assert.equal(h.eye.effect(900, 20, start, false, { until: start + 400 }).count, 1);
    assert.equal(h.eye.effect(900, 20, start, false, { until: start + 8000 }).count, 1);
    assert.deepEqual(h.stats().effects.map(effect => effect.end), [start + 400, start + 8000], 'the file length is unknown until it loads');
    await settled();
    assert.deepEqual(h.stats().effects.map(effect => effect.end), [start + 400, start + 1000]);
  });
  // persistent.
  behavior('FX hook persistent stays until stop and then the next frame has nothing', async mount => {
    const { h, c } = host(mount);
    const made = await aged(h, 12, 1, { persistent: true });
    for (let n = 0; n < 40; n++) h.step(1000);
    assert.equal(h.stats().active, 1, 'forty seconds on');
    const draws = c.draws.length;
    assert.ok(draws >= 41);
    const wiped = clears(h), textures = h.stats().gl.textures;
    assert.equal(h.eye.stop(made.token), 1);
    assert.equal(h.stats().active, 0, 'gone at once');
    assert.equal(h.stats().gl.references, 0, 'references back');
    h.step(1);
    assert.equal(c.draws.length, draws, 'no draw');
    assert.equal(clears(h) - wiped, 1, 'the layer is wiped');
    assert.equal(h.stats().gl.textures, textures, 'textures stay for reuse until close, as any other effect');
    assert.equal(h.eye.stop(made.token), 0, 'a second stop finds nothing');
    assert.equal(h.stats().free, 96, 'the instance is back in the pool');
  });
  behavior('FX hook stop removes only its token and other effects keep playing', async mount => {
    const { h, c } = host(mount);
    const first = await aged(h, 12, 1, { persistent: true });
    const second = h.eye.effect(12, 20, h.now(), false, { persistent: true });
    h.attack();
    h.step(1); await settled(); h.step(1);
    assert.equal(h.stats().active, 6, 'two rings and four F11');
    assert.notEqual(first.token, second.token);
    const sprites = h.gpu.draws.length;
    assert.equal(h.eye.stop(first.token), 1);
    assert.equal(h.stats().active, 5);
    c.draws.length = 0;
    h.step(1);
    assert.equal(c.draws.length, 1, 'the other ring');
    assert.equal(h.gpu.draws.length, sprites + 4, 'the F11 sparks');
    assert.equal(h.stats().effects.filter(effect => effect.effectId === 0).length, 4);
    h.eye.stop(second.token);
    assert.equal(h.stats().active, 4);
  });
  behavior('FX hook stop names every instance of one call and ignores what is not a token', async mount => {
    const { h } = host(mount);
    const made = h.eye.effect(336, 20, h.now(), false, { persistent: true });
    assert.equal(made.count, 3);
    assert.equal(h.eye.effect(0, 20), 4, 'no token');
    assert.equal(h.stats().active, 7);
    for (const bad of [undefined, null, 0, -1, NaN, 'x', {}]) assert.equal(h.eye.stop(bad), 0);
    assert.equal(h.stats().active, 7, 'an instance with no token is not named by anything');
    assert.equal(h.eye.stop(made.token + 1000), 0);
    assert.equal(h.eye.stop(made.token), 3);
    assert.equal(h.stats().active, 4);
  });
  behavior('FX hook persistent replays on its row duration, timed from the schedule', async mount => {
    const { h } = host(mount, { data: rows(ring({ duration: 300, wav: 'effect/loop', delayWav: 20 })) });
    const start = h.now();
    h.eye.effect(800, 20, start, false, { persistent: true });
    await settled();
    assert.deepEqual(h.stats().effects.map(effect => [effect.start, effect.end]), [[start, start + 300]]);
    assert.deepEqual(h.sounds.map(sound => sound.when), [start + 20]);
    h.step(300);
    assert.deepEqual(h.stats().effects.map(effect => effect.start), [start], 'the end tick is still the first run');
    assert.equal(h.sounds.length, 1);
    h.step(1);
    assert.deepEqual(h.stats().effects.map(effect => [effect.start, effect.end]), [[start + 300, start + 600]]);
    assert.deepEqual(h.sounds.map(sound => sound.when), [start + 20, start + 320], 'the sound replays with the effect (RBL EffectManager.js:725)');
    assert.deepEqual(h.sounds.map(sound => sound.wav), ['effect/loop', 'effect/loop']);
    h.step(999);
    assert.deepEqual(h.stats().effects.map(effect => [effect.start, effect.end]), [[start + 1200, start + 1500]], 'a long gap skips what it missed');
    assert.equal(h.sounds.length, 3, 'and plays once');
    assert.equal(h.sounds.at(-1).when, start + 1220);
    assert.equal(h.sounds.at(-1).valid(), true);
  });
  behavior('FX hook persistent with until replays and stops at until', async mount => {
    const { h } = host(mount, { data: rows(ring({ duration: 300 })) });
    const start = h.now();
    h.eye.effect(800, 20, start, false, { persistent: true, until: start + 750 });
    await settled();
    h.step(301);
    assert.deepEqual(h.stats().effects.map(effect => effect.end), [start + 600]);
    h.step(300);
    assert.deepEqual(h.stats().effects.map(effect => effect.end), [start + 750], 'the last run is cut');
    h.step(149);
    assert.equal(h.stats().active, 1);
    h.step(1);
    assert.equal(h.stats().active, 0);
  });
  behavior('FX hook persistent with no row duration runs five second cycles', async mount => {
    const { h } = host(mount);
    const start = h.now();
    h.eye.effect(12, 20, start, false, { persistent: true });
    await settled();
    assert.deepEqual(h.stats().effects.map(effect => effect.end), [start + 5000]);
    h.step(5001);
    assert.deepEqual(h.stats().effects.map(effect => effect.end), [start + 10000]);
  });
  behavior('FX hook persistent accepts an old start and a stale start plays on', async mount => {
    const { h } = host(mount);
    const start = h.now();
    assert.equal(h.eye.effect(12, 20, start - 60000, false, { persistent: true }).count, 1, 'an aura from long before the eye opened');
    h.step(1);
    assert.equal(h.stats().active, 1);
    assert.ok(h.stats().effects[0].end > h.now());
  });
  behavior('FX hook a row with repeat overrides the caller only when there is a token', async mount => {
    const data = customData({ 318: [ring({ duration: 300, repeat: true })], 319: [ring({ duration: 300, repeat: false })] }, { 'data/texture/effect/unit.tga': '/fixture/ring.png' });
    const { h } = host(mount, { data });
    const start = h.now();
    h.eye.effect(318, 20);
    await settled(); h.step(301);
    assert.equal(h.stats().active, 0, 'nothing could ever stop a repeat with no token');
    const held = h.eye.effect(318, 20, h.now(), false, {});
    h.eye.effect(319, 20, h.now(), false, { persistent: true });
    h.step(301);
    assert.equal(h.stats().active, 1, 'repeat: true loops; repeat: false ends');
    assert.equal(h.eye.stop(held.token), 1);
    assert.ok(start < h.now());
  });
  behavior('FX hook a random sound on a typed row plays at every run', async mount => {
    const { h } = host(mount, { data: rows(ring({ duration: 300, wav: 'hit%d', rand: [3, 4] })) });
    h.eye.effect(800, 20, h.now(), false, { persistent: true });
    await settled(); h.step(301);
    assert.deepEqual(h.sounds.map(sound => sound.wav), ['hit4', 'hit4'], 'the fixture rolls .5 both times; the roll itself is in the Legacy cases');
  });
  behavior('FX hook a sound left over from the last opening stays void after reopening', async mount => {
    const { h } = host(mount);
    h.eye.effect(120, 20);
    const old = h.sounds[0];
    assert.equal(old.valid(), true);
    h.eye.close();
    for (let n = 0; n < 80 && h.frames.size; n++) h.step(16);
    h.eye.open(false); h.step(1);
    assert.equal(old.valid(), false);
  });
  behavior('FX hook a real repeating row loops under a token', async mount => {
    const { h } = host(mount);
    const start = h.now();
    const made = h.eye.effect(318, 20, start, false, { until: start + 60000 });
    assert.equal(made.count, 2, 'row 0 has 50 s of its own, row 1 is repeat: true on 2 s');
    await settled();
    h.step(30000);
    assert.deepEqual(h.stats().effects.map(effect => [effect.start - start, effect.end - start]), [[0, 50000], [30000, 32000]]);
    assert.equal(h.eye.stop(made.token), 2);
  });
  behavior('FX hook a persistent STR loops on its own length', async mount => {
    const { data, json } = strFixture();
    const h = mount({ data, loadJson: async () => json });
    const start = h.now();
    const made = h.eye.effect(900, 20, start, false, { persistent: true });
    await settled(); h.step(1); await settled();
    assert.deepEqual(h.stats().effects.map(effect => effect.end), [start + 1000]);
    h.step(999);
    assert.deepEqual(h.stats().effects.map(effect => [effect.start, effect.end]), [[start + 1000, start + 2000]]);
    const draws = h.gpu.draws.length;
    h.step(1);
    assert.equal(h.gpu.draws.length, draws + 1, 'draws in its next run');
    h.eye.stop(made.token);
  });
  behavior('FX hook a STR waits for its file whatever its row duration says', async mount => {
    const { data, json } = strFixture();
    data.effects[900][0].duration = 100;
    let answer;
    const h = mount({ data, loadJson: () => new Promise(resolve => { answer = resolve; }) });
    const start = h.now();
    h.eye.effect(900, 20, start, false, { until: start + 4000 });
    await settled();
    h.step(200);
    assert.equal(h.stats().active, 1, 'the row duration does not end a STR');
    answer(json); await settled();
    assert.equal(h.stats().effects[0].end, start + 1000);
  });
  behavior('FX hook a persistent row that fails to load is retired and does not replay', async mount => {
    const { data } = strFixture();
    data.effects[900][0].wav = 'effect/once';
    const h = mount({ data, loadJson: async () => ({ bindings: [] }) });
    h.eye.effect(900, 20, h.now(), false, { persistent: true });
    assert.equal(h.sounds.length, 1);
    await settled();
    h.step(6000);
    assert.equal(h.stats().active, 0);
    assert.equal(h.sounds.length, 1, 'no second sound on its way out');
  });
  behavior('FX hook a STR under until does not loop', async mount => {
    const { data, json } = strFixture();
    const h = mount({ data, loadJson: async () => json });
    h.eye.effect(900, 20, h.now(), false, { until: h.now() + 4000 });
    await settled(); h.step(1); await settled();
    h.step(999);
    assert.equal(h.stats().active, 0);
  });
  behavior('FX hook the cap takes hits before held effects', async mount => {
    const { h } = host(mount);
    const held = h.eye.effect(12, 20, h.now(), false, { persistent: true });
    for (let n = 0; n < 24; n++) h.eye.effect(0, 20, h.now(), n === 0);
    assert.equal(h.stats().active, 96);
    assert.equal(h.eye.effect(0, 20, h.now(), true), 4);
    assert.equal(h.stats().effects.filter(effect => effect.effectId === 12).length, 1, 'oldest, not related, and still kept');
    assert.equal(h.eye.stop(held.token), 1);
    for (let n = 0; n < 4; n++) h.eye.effect(0, 20);
    const old = h.eye.effect(12, 20, h.now() - 4000, false, { until: h.now() + 4000 });
    assert.equal(h.stats().active, 96);
    h.eye.effect(0, 20);
    assert.equal(h.eye.stop(old.token), 1, 'older than every hit and placed after them, still kept');
  });
  behavior('FX hook the cap keeps its old order among held effects', async mount => {
    const { h } = host(mount);
    const start = h.now();
    const first = h.eye.effect(12, 20, start, true, { persistent: true });
    const second = h.eye.effect(12, 20, start + 1, false, { persistent: true });
    const third = h.eye.effect(12, 20, start + 2, false, { persistent: true });
    for (let n = 3; n < 96; n++) h.eye.effect(12, 20, start + 3, false, { persistent: true });
    assert.equal(h.stats().active, 96);
    h.eye.effect(12, 20, start + 4, false, { persistent: true });
    assert.equal(h.eye.stop(second.token), 0, 'the oldest unrelated goes first');
    assert.equal(h.eye.stop(first.token), 1, 'related to self stays');
    assert.equal(h.eye.stop(third.token), 1);
  });
}
