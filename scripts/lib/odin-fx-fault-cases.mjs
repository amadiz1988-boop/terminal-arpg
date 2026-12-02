// Cases of scripts/test-g211-fx-eye.mjs for the second review of #577: diagnostics survive the real server ingest, a load cannot wait forever, one bad cue costs only that cue,
// a broken reporter cannot stop the eye. Registered there, so the mutation runner reaches them by name.
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { settled, deferred, image, assertBalanced, customData, sprite } from './odin-fx-fixture.mjs';
import { attachOdinApp } from './odin-fx-app-fixture.mjs';

const failCode = (h, code) => h.diagnoses.filter(([name]) => name === code);
const byText = (a, b) => a.localeCompare(b);
const strKey = { frame: 0, type: 0, xy: [0, 1, 1, 0, 0, 0, 1, 1], pos: [320, 320], color: [1, 1, 1, 1], uv: [0, 0, 1, 0, 1, 1, 0, 1], angle: 0, aniframe: 0, srcalpha: 5, destalpha: 6 };
function layered(layers, layernum = layers) {
  const layer = { texcnt: 1, texname: ['data/texture/s.tga'], anikeynum: 2, animations: [strKey, { ...strKey, frame: 40 }] };
  const str = { fps: 10, maxKey: 40, layernum, layers: Array.from({ length: layers }, () => layer) };
  return { json: { bindings: [{ texturePath: 'unit/', str }] }, data: customData({ 900: [{ type: 'STR', file: 's', texturePath: 'unit/', attachedEntity: true }] },
    { 'data/texture/effect/s.str': '/fixture/s.json', 'data/texture/s.tga': '/fixture/s.png' }) };
}
// Every sweep the eye schedules, run to the end, up to the given time after the clock's present.
function sweepFor(h, ms) {
  for (let left = ms; left > 0; left -= 10000) { h.step(Math.min(10000, left)); h.drainIdle(); }
}
function hangingLoads() {
  const requests = [];
  return { requests, loadImage: url => { const d = deferred(); requests.push({ url, ...d }); return d.promise; } };
}

export function registerFaultCases(behavior) {
  // Rule (agents-connection 7): what the page reports must survive the real client and the real server, not a stand-in for them.
  const source = name => readFileSync(new URL(`../../ops/ro-stack/dashboard/${name}`, import.meta.url), 'utf8');
  const codes = [...new Set(['archive/self-written/odin-fx-engine.mjs', 'odin-fx-gl.mjs'].flatMap(name => [...source(name).matchAll(/\b(?:report|diagnose)\('([a-z0-9-]+)'/g)].map(match => match[1])))];
  behavior('FX every diagnostic the engine can send is accepted by the real server ingest', async mount => {
    assert.ok(codes.length >= 17, `the scan still finds the codes: ${codes.join()}`);
    for (const code of ['asset-load', 'asset-load-exhausted', 'asset-load-timeout', 'context-lost', 'evict', 'frame-error', 'webgl2', 'texture-budget']) assert.ok(codes.includes(code), code);
    const h = mount({ preheat: [] }), app = attachOdinApp(h);
    for (const code of codes) h.sink.diagnose(code, '/ro/fixture.png');
    const delivered = app.telemetry.deliver();
    assert.deepEqual(delivered.map(result => result.metric).sort(byText), codes.map(code => `odin_fx_${code.replaceAll('-', '_')}`).sort(byText));
    assert.deepEqual(delivered.filter(result => !result.ok), []);
    assert.deepEqual(delivered.filter(result => result.anomaly), [], 'a count of one raises no anomaly');
    assert.equal(app.telemetry.observatory.status().rejected, 0);
    assert.deepEqual(delivered[0].event.context, { detail: '/ro/fixture.png' });
  });
  behavior('FX a cue that fails reaches the real server ingest', async mount => {
    const h = mount({ preheat: [] }), app = attachOdinApp(h);
    h.timeline.subscribe(cue => { if (cue.kind === 'hit') throw new Error('fixture subscriber'); });
    h.attack({}, 'a');
    assert.doesNotThrow(() => h.step(1));
    const delivered = app.telemetry.deliver().filter(result => result.metric === 'combat_cue_failed');
    assert.equal(delivered.length, 1);
    assert.equal(delivered[0].ok, true);
    assert.deepEqual(delivered[0].event.context, { eventId: 'a', kind: 'hit', message: 'fixture subscriber' });
  });
  behavior('FX a cue dropped as late reaches the real server ingest', async mount => {
    const h = mount({ preheat: [] }), app = attachOdinApp(h);
    h.attack({}, 'a');
    h.step(6000);
    const delivered = app.telemetry.deliver().filter(result => result.metric === 'combat_cue_late');
    assert.ok(delivered.length > 0);
    assert.deepEqual(delivered.filter(result => !result.ok), []);
  });

  // Rule (LESSONS #568): a load in progress has an end. Legacy has none (Core/MemoryItem.js:80-87), see LIMIT.loadDeadline.
  behavior('FX a load past its deadline fails, backs off, retries and then succeeds', async mount => {
    const loads = hangingLoads(), h = mount({ preheat: [], loadImage: loads.loadImage });
    h.attack(); h.step(1); await settled();
    assert.equal(loads.requests.length, 1);
    h.step(300);
    sweepFor(h, 70000);
    assert.equal(failCode(h, 'asset-load-timeout').length, 1);
    assert.equal(h.stats().pending, 0, 'it no longer counts as loading');
    h.attack(); h.step(1); await settled();
    assert.equal(loads.requests.length, 1, 'no new request inside the back-off');
    h.step(300);
    sweepFor(h, 30000);
    assert.equal(h.stats().assets, 1, 'the sweep leaves it for its retry');
    h.attack(); h.step(1); await settled();
    assert.equal(loads.requests.length, 2, 'the back-off over, the next hit asks again');
    loads.requests[1].resolve(image('second')); await settled();
    const draws = h.gpu.draws.length;
    h.step(1);
    assert.equal(h.gpu.draws.length - draws, 4, 'the effect of that very hit draws');
    assert.equal(h.stats().failures, 0, 'success forgets the failure');
    assert.equal(failCode(h, 'asset-load').length, 0, 'a timeout is its own code');
  });
  behavior('FX a load keeps waiting one millisecond before its deadline and stops at it', async mount => {
    const start = [], h = mount({ preheat: [], loadImage: () => { start.push(h.now()); return new Promise(() => {}); } });
    h.eye.effect(0, 20); await settled();
    h.step(300);
    for (let n = 0; n < 3; n++) { h.step(10000); h.drainIdle(); }
    h.step(19000); // this sweep waits in the idle queue while the clock reaches the last millisecond
    h.step(start[0] + 59999 - h.now());
    h.drainIdle();
    assert.equal(failCode(h, 'asset-load-timeout').length, 0, 'one millisecond before');
    h.step(1); h.drainIdle();
    assert.equal(h.now(), start[0] + 60000);
    assert.equal(failCode(h, 'asset-load-timeout').length, 1, 'at the deadline');
  });
  behavior('FX a timed-out request that answers late is discarded', async mount => {
    const loads = hangingLoads(), h = mount({ preheat: [], loadImage: loads.loadImage });
    h.attack(); h.step(1); await settled();
    h.step(300); sweepFor(h, 70000);
    const late = image('late');
    loads.requests[0].resolve(late); await settled();
    assert.equal(late.closed, 1, 'its pixels are released');
    assert.equal(h.stats().gl.textures, 0, 'and not uploaded');
    h.step(30000); h.attack(); h.step(1); await settled();
    assert.equal(loads.requests.length, 2, 'its failure still stands, so the retry goes out');
    loads.requests[0].reject(new Error('late too')); await settled();
    assert.equal(failCode(h, 'asset-load').length, 0);
    assert.equal(h.stats().pending, 1, 'an old answer does not touch the new attempt');
  });
  behavior('FX loads that never answer stop at the attempt cap', async mount => {
    const loads = hangingLoads(), h = mount({ preheat: [], loadImage: loads.loadImage });
    for (let n = 0; n < 6; n++) { h.attack(); h.step(1); await settled(); h.step(300); sweepFor(h, 70000 + 60000); }
    assert.equal(loads.requests.length, 3);
    assert.equal(failCode(h, 'asset-load-timeout').length, 1, 'one trace per cause');
    assert.equal(failCode(h, 'asset-load-exhausted').length, 1);
    assert.equal(h.stats().pending, 0);
  });
  behavior('FX closing the eye cancels a load in progress and nothing times out later', async mount => {
    const loads = hangingLoads(), h = mount({ preheat: [], loadImage: loads.loadImage });
    h.attack(); h.step(1); await settled();
    assert.equal(h.stats().pending, 1);
    h.step(10000); // a sweep is scheduled and has not run
    h.eye.close();
    assert.equal(h.stats().pending, 0);
    h.step(120000); h.drainIdle();
    assert.equal(failCode(h, 'asset-load-timeout').length, 0);
    const late = image('late');
    loads.requests[0].resolve(late); await settled();
    assert.equal(late.closed, 1);
    assertBalanced(h);
  });
  behavior('FX a timed-out JSON request is aborted', async mount => {
    const { data } = layered(1), signals = [], fetches = [], realFetch = globalThis.fetch;
    try {
      const h = mount({ preheat: [], data, numbers: false, loadImage: url => image(url) });
      globalThis.fetch = (url, { signal }) => { fetches.push(url); signals.push(signal); return new Promise(() => {}); };
      assert.equal(h.eye.effect(900, 20), 1); await settled();
      assert.equal(fetches.length, 1);
      sweepFor(h, 70000);
      assert.equal(signals[0].aborted, true, 'the request itself is stopped');
      assert.equal(failCode(h, 'asset-load-timeout').length, 1);
    } finally { globalThis.fetch = realFetch; }
  });
  behavior('FX a timed-out image request is stopped', async mount => {
    const images = [], realImage = globalThis.Image;
    try {
      const h = mount({ preheat: [], numbers: false, loadImage: null });
      globalThis.Image = class { constructor() { images.push(this); } };
      h.eye.effect(0, 20); await settled();
      assert.equal(images.length, 1);
      assert.match(images[0].src, /pok3/);
      h.step(300); sweepFor(h, 70000);
      assert.equal(images[0].src, '', 'the browser stops fetching it');
      assert.equal(images[0].onload, null);
      await settled();
      assert.equal(failCode(h, 'asset-load').length, 0, 'stopping it is not a second failure');
      assert.equal(failCode(h, 'asset-load-timeout').length, 1);
    } finally { globalThis.Image = realImage; }
  });
  behavior('FX a retry gets a deadline of its own', async mount => {
    const loads = hangingLoads(), h = mount({ preheat: [], loadImage: loads.loadImage });
    h.attack(); h.step(1); await settled();
    h.step(300); sweepFor(h, 70000 + 30000);
    h.attack(); h.step(1); await settled();
    assert.equal(loads.requests.length, 2);
    h.step(300); sweepFor(h, 30000);
    assert.equal(h.stats().pending, 1, 'still inside the second deadline');
    assert.equal(h.stats().failures, 1, 'one failure so far');
  });
  behavior('FX a finished load never reaches a deadline', async mount => {
    const h = mount({ numbers: false });
    await settled();
    assert.equal(h.stats().gl.textures, 3);
    for (let n = 0; n < 8; n++) { h.attack({ ty: 10 }); h.step(1); h.step(1); sweepFor(h, 10000); }
    assert.equal(failCode(h, 'asset-load-timeout').length, 0);
    assert.equal(h.stats().failures, 0);
  });
  behavior('FX a pending load pushed out of a full cache is discarded when it answers', async mount => {
    const effects = {}, assets = {};
    for (let id = 0; id < 129; id++) { effects[3000 + id] = [sprite({ file: `f${id}.tga`, duration: 1 })]; assets[`data/texture/f${id}.tga`] = `/f/${id}.png`; }
    const held = [], h = mount({ preheat: [], numbers: false, data: customData(effects, assets), loadImage: () => { const d = deferred(); held.push(d); return d.promise; } });
    for (let id = 0; id < 129; id++) { h.eye.effect(3000 + id, 20); await settled(); h.step(2); }
    assert.equal(h.stats().assets, 128, 'the first pending file made room');
    const late = image('late');
    held[0].resolve(late); await settled();
    assert.equal(late.closed, 1);
    assert.equal(h.stats().gl.textures, 0);
  });
  behavior('FX a slow load the idle sweep sees is left to finish', async mount => {
    const loads = hangingLoads(), h = mount({ preheat: [], loadImage: loads.loadImage });
    h.attack(); h.step(1); await settled();
    h.step(300);
    sweepFor(h, 40000); // past the 30 s idle window, short of the deadline
    assert.equal(h.stats().pending, 1, 'an answer is still wanted');
    loads.requests[0].resolve(image('slow')); await settled();
    assert.equal(h.stats().gl.textures, 1);
    h.attack(); h.step(1); h.step(1);
    assert.equal(h.gpu.draws.length, 4, 'and the next hit draws it');
    assert.equal(loads.requests.length, 1);
  });

  // Caps the second review found unguarded.
  behavior('FX failure records keep the newest 128 files', async mount => {
    const effects = {}, assets = {};
    for (let id = 0; id < 131; id++) { effects[3000 + id] = [sprite({ file: `f${id}.tga`, duration: 1 })]; assets[`data/texture/f${id}.tga`] = `/f/${id}.png`; }
    const requests = [], h = mount({ preheat: [], numbers: false, data: customData(effects, assets), loadImage: url => { requests.push(url); return Promise.reject(new Error('fixture')); } });
    for (let id = 0; id < 131; id++) { h.eye.effect(3000 + id, 20); await settled(); h.step(2); }
    assert.equal(h.stats().failures, 128);
    assert.equal(requests.length, 131);
    h.step(31000);
    h.eye.effect(3130, 20); await settled();
    assert.equal(requests.length, 132, 'the newest file is still counted, so it retries');
    assert.equal(h.stats().failures, 128, 'another failure of a known file drops nothing');
  });
  for (const [label, layers, layernum, active, caps] of [
    ['exactly 64 layers play', 64, 64, 1, 0],
    ['65 layers are refused', 65, 65, 0, 1],
    ['a layernum of 65 is refused', 64, 65, 0, 1],
  ]) behavior(`FX ${label}`, async mount => {
    const { data, json } = layered(layers, layernum), h = mount({ preheat: [], numbers: false, data, loadJson: () => json });
    assert.equal(h.eye.effect(900, 20), 1);
    await settled(); await settled(); h.step(1);
    assert.equal(h.stats().active, active);
    assert.equal(failCode(h, 'layer-cap').length, caps);
  });

  // Rule: one bad cue costs that cue. Legacy has no isolation to follow (Renderer/EffectManager.js has no try/catch); this is the control room's ruling.
  behavior('FX one cue that throws loses only that cue: its batch and the next hit play and FX stays on', async mount => {
    const h = mount({ numbers: false }), real = h.options.playEffect;
    await settled(); h.step(1);
    let thrown = 0;
    h.options.playEffect = (...args) => { if (!thrown++) throw new Error('fixture sound'); return real(...args); };
    h.attack({ ty: 10 }, 'a'); h.attack({ ty: 10 }, 'b');
    assert.doesNotThrow(() => h.step(1));
    assert.deepEqual(failCode(h, 'frame-error'), [['frame-error', 'fixture sound']]);
    assert.equal(h.stats().enabled, true, 'FX is not turned off');
    const made = h.stats().effects, ids = id => made.filter(effect => effect.effectId === id).length;
    assert.equal(ids(0), 8, 'both F11 started before the failure');
    assert.equal(ids(1), 8, 'only the failed cue lost its F12');
    assert.equal(h.sounds.length, 1, 'the other cue kept its ef_hit2');
    const draws = h.gpu.draws.length;
    h.step(1);
    assert.equal(h.gpu.draws.length - draws, 16, 'the rest of the batch draws');
    h.step(1000);
    assert.equal(h.stats().active, 0);
    assert.equal(h.stats().free, h.stats().limits.instances, 'the failed instance went back to the pool');
    assert.equal(h.stats().assetReferences, 0, 'and holds no reference');
    h.attack({ ty: 10 }, 'c'); h.step(1); h.step(1);
    assert.equal(h.stats().active, 12, 'the next hit plays as usual');
    assert.equal(h.sounds.length, 2);
  });
  behavior('FX a cue that fails after taking a texture gives it back', async mount => {
    const data = customData({ 900: [sprite({ fileList: ['unit.tga', 'broken.tga'] })] });
    Object.defineProperty(data.assets, 'data/texture/broken.tga', { get() { throw new Error('fixture data'); } });
    const h = mount({ numbers: false, preheat: [], data }), free = h.stats().free;
    assert.throws(() => h.eye.effect(900, 20), /fixture data/);
    assert.equal(h.stats().assetReferences, 0, 'the first file it took is let go');
    assert.equal(h.stats().free, free, 'and the instance is back in the pool');
  });
  behavior('FX a reporter that throws cannot stop the eye on a frame fault', async mount => {
    const h = mount({ numbers: false }), gl = h.gpu.gl, keep = gl.drawArrays;
    await settled(); h.step(1);
    h.sink.diagnose = () => { throw new Error('fixture reporter'); };
    h.attack({ ty: 10 }); h.step(1);
    gl.drawArrays = () => { throw new Error('fixture gl'); };
    const frames = h.eye.state().frames;
    assert.doesNotThrow(() => h.step(1));
    assert.equal(h.eye.state().running, true, 'the rAF goes on');
    assert.equal(h.stats().enabled, false, 'on that very frame FX is off and every resource went with it');
    assert.equal(h.stats().gl.programs, 0);
    h.step(1);
    assert.ok(h.eye.state().frames > frames);
    gl.drawArrays = keep;
    h.eye.close(); assertBalanced(h);
  });
  behavior('FX a reporter that throws cannot break a cue', async mount => {
    const h = mount({ numbers: false, preheat: [], data: customData({ 900: [sprite()] }) });
    h.sink.diagnose = () => { throw new Error('fixture reporter'); };
    assert.doesNotThrow(() => h.eye.onCombatCue({ kind: 'hit', eventId: 'x', damage: 1, facts: { get tk() { throw new Error('fixture facts'); } } }));
    assert.equal(h.stats().enabled, true);
    assert.equal(h.eye.effect(900, 20), 1);
  });
  behavior('FX a cleanup that throws while FX shuts down keeps the eye running and FX off', async mount => {
    const h = mount({ numbers: false }), gl = h.gpu.gl, keep = { draw: gl.drawArrays, del: gl.deleteProgram };
    await settled(); h.step(1);
    h.attack({ ty: 10 }); h.step(1);
    gl.drawArrays = () => { throw new Error('fixture gl'); };
    gl.deleteProgram = () => { throw new Error('fixture cleanup'); };
    assert.doesNotThrow(() => h.step(1));
    assert.equal(h.eye.state().running, true, 'the rAF goes on');
    gl.drawArrays = keep.draw; gl.deleteProgram = keep.del;
    const draws = h.gpu.draws.length;
    assert.equal(h.eye.effect(0, 20), 0, 'FX stays off rather than half alive');
    h.step(1);
    assert.equal(h.gpu.draws.length, draws);
  });

  // Second look at Legacy's render path: no per-effect CPU projection, and effects out of view are skipped but still expire.
  const places = { near: { x: 101, y: 101 }, other: { x: 99, y: 100 } };
  const movable = h => { let map = 'prt_fild08'; const spots = { 20: places.near, 30: places.other }, self = { x: 100, y: 100 };
    h.sink.live = live => ({ ...live, map, playerX: self.x, playerY: self.y, monsters: [{ id: 20, ...spots[20] }], players: [{ id: 30, ...spots[30] }] });
    return { spots, self, map: value => { map = value; } }; };
  const centre = draw => [draw.vertices[0] + draw.vertices[12], draw.vertices[1] + draw.vertices[13]].map(sum => Math.round(sum * 500) / 1000);
  behavior('FX hits at two places take one lookup a frame and draw where each lookup would', async mount => {
    let lookups = 0;
    const h = mount({ preheat: [], numbers: false, data: customData({ 900: [sprite()] }), onLive: () => { lookups++; } });
    movable(h);
    lookups = 0; h.step(1);
    const idle = lookups;
    assert.equal(h.eye.effect(900, 20), 1); assert.equal(h.eye.effect(900, 30), 1); await settled();
    lookups = 0; h.step(1);
    assert.equal(lookups - idle, 1);
    const [a, b] = h.gpu.draws.slice(-2).map(centre), cell = 6;
    assert.deepEqual([a[0] - b[0], Math.round(a[1] - b[1])], [2 * cell, -cell], 'two cells right and one up of the other');
  });
  behavior('FX a critical cue looks up its position once for F11 and F12', async mount => {
    let lookups = 0;
    const h = mount({ numbers: false, onLive: () => { lookups++; } });
    await settled(); h.step(1);
    lookups = 0;
    h.eye.onCombatCue({ kind: 'hit', t: h.now(), eventId: 'c', entity: 20, segment: 0, hand: 'right', damage: 120, facts: { s: 10, t: 20, sk: 'pc', tk: 'mob', ty: 10, skl: 0, dmg: 120, amo: 1 } });
    assert.equal(h.stats().active, 12);
    assert.equal(lookups, 1);
  });
  behavior('FX the one lookup follows the camera', async mount => {
    const h = mount({ preheat: [], numbers: false, data: customData({ 900: [sprite()] }) }), world = movable(h);
    h.eye.effect(900, 20); h.eye.effect(900, 30); await settled();
    h.step(1);
    const before = h.gpu.draws.slice(-2).map(centre);
    Object.assign(world.self, { x: 103, y: 104 });
    h.step(1);
    const after = h.gpu.draws.slice(-2).map(centre);
    for (const n of [0, 1]) assert.deepEqual([after[n][0] - before[n][0], after[n][1] - before[n][1]].map(Math.round), [-3 * 6, 4 * 6]);
  });
  behavior('FX a hit held on another map does not draw on this one', async mount => {
    const h = mount({ preheat: [], numbers: false, data: customData({ 900: [sprite()] }) }), world = movable(h);
    h.eye.effect(900, 20); await settled();
    world.map('other_map'); h.eye.effect(900, 20);
    world.map('prt_fild08');
    const draws = h.gpu.draws.length;
    h.step(1);
    assert.equal(h.gpu.draws.length - draws, 1, 'only the hit of this map');
  });
  for (const [side, x, y] of [['left', 0, 101], ['right', 300, 101], ['above', 101, 400], ['below', 101, -200]]) behavior(`FX an effect far ${side} of the view is skipped and still expires`, async mount => {
    const h = mount({ preheat: [], numbers: false, data: customData({ 900: [sprite()] }) }), world = movable(h);
    world.spots[20] = { x, y };
    assert.equal(h.eye.effect(900, 20), 1); await settled();
    const draws = h.gpu.draws.length;
    h.step(1);
    assert.equal(h.gpu.draws.length, draws, 'no draw');
    assert.equal(h.stats().active, 1, 'it keeps running');
    h.step(1000);
    assert.equal(h.stats().active, 0, 'and expires');
  });
  behavior('FX an effect just past the view edge still draws', async mount => {
    const h = mount({ preheat: [], numbers: false, data: customData({ 900: [sprite()] }) }), world = movable(h);
    world.spots[20] = { x: 100 + 25, y: 101 }; // past the scene edge, inside the margin
    h.eye.effect(900, 20); await settled();
    const draws = h.gpu.draws.length;
    h.step(1);
    assert.equal(h.gpu.draws.length - draws, 1);
  });

  // Legacy at least warns (Renderer/Renderer.js:190-197); a context that never returns would otherwise leave no trace.
  behavior('FX a context lost while the eye is open leaves one trace', async mount => {
    const h = mount({ numbers: false }), c = h.fxCanvas();
    await settled();
    c.fire('webglcontextlost', { preventDefault() {} });
    assert.deepEqual(failCode(h, 'context-lost'), [['context-lost', 'webgl2']]);
    assert.equal(failCode(h, 'webgl2').length, 0);
  });
  behavior('FX a context lost while the eye is closed leaves no trace', async mount => {
    const h = mount({ numbers: false }), c = h.fxCanvas();
    await settled();
    h.eye.close();
    c.fire('webglcontextlost', { preventDefault() {} });
    assert.equal(failCode(h, 'context-lost').length, 0);
  });
}
