// Offline host fixture only. Product data, timeline, eye, FX engine and GL are imported unchanged.
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import vm from 'node:vm';
import ts from 'typescript';
import { createCombatTimeline } from '../../ops/ro-stack/dashboard/combat-timeline.mjs';
import { createDamageFxView } from '../../ops/ro-stack/dashboard/damage-fx-view.mjs';
import { numberDocument, numberHost } from './damage-gl-double.mjs';
import '../../ops/ro-stack/dashboard/odin-fx-data.generated.js';
import '../../ops/ro-stack/dashboard/odin-fx-gl.mjs';
import '../../ops/ro-stack/dashboard/archive/self-written/odin-fx-engine.mjs';
import '../../ops/ro-stack/dashboard/odin-eye-post.js';
import '../../ops/ro-stack/dashboard/odin-eye-damage.js';
import '../../ops/ro-stack/dashboard/odin-eye-text.js';
import '../../ops/ro-stack/dashboard/odin-eye.js';

const fixtureModule = { exports: {} };
vm.runInNewContext(ts.transpileModule(readFileSync(new URL('../../tests/ops/odin-eye-fixture.ts', import.meta.url), 'utf8'), {
  compilerOptions: { target: ts.ScriptTarget.ES2022, module: ts.ModuleKind.CommonJS },
}).outputText, { exports: fixtureModule.exports, module: fixtureModule });
export const realData = globalThis.roOdinFxData;
// A turn boundary drains promise adoption/load publication; no timers, sleeps, polling or retries.
export const settled = () => new Promise(resolve => setImmediate(resolve));
export function deferred() { let resolve, reject; const promise = new Promise((a, b) => { resolve = a; reject = b; }); return { promise, resolve, reject }; }
export const image = url => ({ url, width: 8, height: 8, closed: 0, close() { this.closed++; } });

// quiet(): a frame under an allocation guard; the double then records nothing of its own.
export function typedGl({ onDraw, quiet = () => false } = {}) {
  const calls = [], draws = [], live = new Map(), resources = {}, images = new Map(), gpuQuietDraws = { count: 0 };
  let serial = 0, boundTexture, vertices, rgba, blending;
  const gl = {};
  // Explicit WebGL2 subset. An undeclared API remains undefined; no permissive Proxy.
  const constants = ['ZERO', 'ONE', 'SRC_COLOR', 'ONE_MINUS_SRC_COLOR', 'SRC_ALPHA', 'ONE_MINUS_SRC_ALPHA',
    'DST_ALPHA', 'ONE_MINUS_DST_ALPHA', 'DST_COLOR', 'ONE_MINUS_DST_COLOR', 'SRC_ALPHA_SATURATE',
    'CONSTANT_COLOR', 'ONE_MINUS_CONSTANT_ALPHA', 'VERTEX_SHADER', 'FRAGMENT_SHADER', 'COMPILE_STATUS',
    'LINK_STATUS', 'ARRAY_BUFFER', 'DYNAMIC_DRAW', 'FLOAT', 'TEXTURE_2D', 'UNPACK_PREMULTIPLY_ALPHA_WEBGL',
    'UNPACK_FLIP_Y_WEBGL', 'TEXTURE_MIN_FILTER', 'TEXTURE_MAG_FILTER', 'LINEAR', 'TEXTURE_WRAP_S',
    'TEXTURE_WRAP_T', 'CLAMP_TO_EDGE', 'RGBA', 'UNSIGNED_BYTE', 'COLOR_BUFFER_BIT', 'DEPTH_TEST',
    'CULL_FACE', 'BLEND', 'FUNC_ADD', 'TEXTURE0', 'TRIANGLE_STRIP'];
  constants.forEach((name, index) => { gl[name] = index; });
  const record = (name, args) => { if (!quiet()) calls.push([name, args.map(a => ArrayBuffer.isView(a) ? Array.from(a) : a)]); };
  for (const kind of ['Texture', 'Buffer', 'Program', 'Shader', 'VertexArray']) {
    resources[kind] = { created: 0, deleted: 0 };
    gl[`create${kind}`] = (...args) => { const handle = { kind, id: ++serial }; live.set(handle, kind); resources[kind].created++; record(`create${kind}`, args); return handle; };
    gl[`delete${kind}`] = handle => { assert.equal(live.get(handle), kind, `delete live ${kind} exactly once`); live.delete(handle); resources[kind].deleted++; record(`delete${kind}`, [handle]); };
  }
  for (const name of ['bindVertexArray', 'shaderSource', 'compileShader', 'attachShader', 'linkProgram',
    'bindBuffer', 'bufferData', 'enableVertexAttribArray', 'vertexAttribPointer', 'useProgram', 'uniform2f',
    'uniform1i', 'texParameteri', 'pixelStorei', 'activeTexture', 'enable', 'disable', 'blendEquation',
    'viewport', 'clearColor', 'clear']) gl[name] = (...args) => record(name, args);
  gl.getShaderParameter = (_shader, key) => key === gl.COMPILE_STATUS;
  gl.getProgramParameter = (_program, key) => key === gl.LINK_STATUS;
  gl.getAttribLocation = (_program, name) => ({ aPosition: 0, aUv: 1 })[name] ?? -1;
  gl.getUniformLocation = (_program, name) => ({ name });
  gl.isContextLost = () => false;
  gl.bindTexture = (...args) => { boundTexture = args[1]; record('bindTexture', args); };
  gl.texImage2D = (...args) => { images.set(boundTexture, args[5]); record('texImage2D', args); };
  gl.bufferSubData = (...args) => { assert.equal(args[2].constructor.name, 'Float32Array'); assert.equal(args[2].length, 16); vertices = Array.from(args[2]); record('bufferSubData', args); };
  gl.uniform4fv = (...args) => { rgba = Array.from(args[1]); record('uniform4fv', args); };
  gl.blendFuncSeparate = (...args) => { blending = [...args]; record('blendFuncSeparate', args); };
  gl.drawArrays = (...args) => { assert.deepEqual(args, [gl.TRIANGLE_STRIP, 0, 4]); if (quiet()) { gpuQuietDraws.count++; return; } draws.push({ vertices: [...vertices], color: [...rgba], blend: [...blending], image: images.get(boundTexture), texture: boundTexture }); record('drawArrays', args); onDraw?.(); };
  return { gl, calls, draws, live, resources, images, quietDraws: gpuQuietDraws };
}

// Default: the engine's own preheat list, as the product runs. preheat: [] is an explicit opt-out for a case whose load timing or resource counts start from nothing.
export function mountFx({ data, loadImage = url => image(url), loadJson, webgl = true, missingApi,
  onDraw, onLive, open = true, numbers = true, preheat = 'product', attackSound = false, random = () => .5 } = {}) {
  const idleQueue = [];
  const p = fixtureModule.exports.fixture(), gpu = typedGl({ onDraw }), sounds = [], diagnoses = [], cues = [], timelineFrames = [], sink = { diagnose: null };
  const originals = new Map(Object.keys(p.globals).map(key => [key, Object.getOwnPropertyDescriptor(globalThis, key)]));
  Object.assign(globalThis, p.globals);
  if (missingApi) delete gpu.gl[missingApi];
  const makeCanvas = p.options.makeCanvas, createElement = p.document.createElement;
  let fxCanvas;
  function decorateCanvas(canvas) {
    const context = canvas.getContext();
    canvas.listeners = new Map();
    canvas.addEventListener = (type, fn) => canvas.listeners.set(type, fn);
    canvas.removeEventListener = type => canvas.listeners.delete(type);
    canvas.fire = (type, event = {}) => canvas.listeners.get(type)?.(event);
    context.drawImage = (...args) => { p.calls.push(['drawImage', args]); };
    canvas.getContext = kind => {
      if (kind === 'webgl2') { fxCanvas = canvas; return webgl ? gpu.gl : null; }
      return kind === '2d' ? context : null;
    };
    return canvas;
  }
  // Scene layers are document-created; only the FX layer's canvas is host-created.
  p.document.createElement = tag => { const node = createElement(tag); return tag === 'canvas' ? decorateCanvas(node) : node; };
  p.options.makeCanvas = (w, h) => decorateCanvas(makeCanvas(w, h));
  p.options.selfId = () => 10;
  p.options.live = () => { onLive?.(); const live = { map: 'prt_fild08', playerX: 100, playerY: 100,
    monsters: [{ id: 20, x: 101, y: 101 }], players: [{ id: 30, x: 99, y: 100 }] }; return sink.live?.(live) ?? live; };
  p.options.fx = { ...(data ? { data } : {}), loadImage, loadJson, random, diagnose: (...args) => { diagnoses.push(args); sink.diagnose?.(...args); }, requestIdle: run => idleQueue.push(run), ...(preheat === 'product' ? {} : { preheat }) };
  p.options.playEffect = (wav, when, valid) => sounds.push({ wav, when, valid });
  // Q3: the eye's numbers are quads in their own GL canvas (damage-fx-gl.mjs). They get a WebGL2 double of their own, so gpu.* stays
  // the FX engine's alone; their files answer at once, like a warm cache. The hooks are app.js's (clearDamage / prepareDamage / releaseDamage).
  // No WebGL2 on the page is no WebGL2 for either context.
  const numberScene = numberDocument(p.document, numberHost({ autoLoad: true, webgl }));
  if (missingApi) delete numberScene.host.gpu.gl[missingApi];
  let numeric = null;
  p.options.clearDamage = () => numeric?.clear();
  p.options.prepareDamage = () => numeric?.prepareEye();
  p.options.releaseDamage = () => numeric?.releaseEye();
  const eye = globalThis.roOdinEye.mount(p.options);
  // The fixture's elements have no layout; the number layer's box is the one the eye styled it with (odin-eye-damage.js prepareDamage).
  const eyeLayer = () => {
    const layer = eye.damageLayer();
    if (layer && !('clientWidth' in layer)) Object.defineProperties(layer, { clientWidth: { get: () => parseFloat(layer.style.width) }, clientHeight: { get: () => parseFloat(layer.style.height) } });
    return layer;
  };
  numeric = createDamageFxView({ document: numberScene.document, now: p.options.now,
    requestFrame: p.options.requestAnimationFrame, logLayer: () => p.log, eyeLayer,
    project: eye.projectDamage, track: eye.trackDamage, layers: () => ({ log: false, eye: numbers }) });
  if (open) { eye.open(false); p.step(1); }
  // attackSound: the attacker's look carries one swing sound, so the timeline dispatches a real sound cue (combat-timeline actSoundCues).
  const swingLook = { layers: { body: { attack: { frames: 2, delayMs: 50, events: [{ frame: 0, file: 'atk' }] } } } };
  const timeline = createCombatTimeline({ delayMs: 0, clock: { now: p.options.now, requestFrame: callback => timelineFrames.push(callback) },
    profile: entity => attackSound && entity === 10 ? swingLook : null, diagnose: (...args) => sink.timeline?.(...args) });
  timeline.subscribe(cue => { cues.push(cue); eye.onCombatCue(cue); if (numbers) numeric.onCue(cue); });
  let eventSequence = 0;
  function attack(facts = {}, eventId = `fixture:${++eventSequence}`) {
    const event = { eventType: 'ATTACK_ACT', eventId, source: facts.skl > 0 ? 'rathena.clif.skill_damage' : 'rathena.clif.damage', atMs: p.options.now(),
      facts: { s: 10, t: 20, sk: 'pc', tk: 'mob', sc: 0, tc: 1002, amo: 1, dmo: 1, dmg: 120, dmg2: 0, div: 1, ty: 0, skl: 0, lv: 0, ...facts } };
    timeline.ingest({ frameTs: p.options.now(), receivedAt: p.options.now(), events: [{ event }] });
    return event;
  }
  function step(ms = 1) {
    // Real timeline owns dispatch; its rAF runs at the same injected clock as the eye's rAF.
    const frames = timelineFrames.splice(0);
    p.step(ms);
    for (const callback of frames) callback();
  }
  // One browser idle period with the given time left; the cleanup never runs by itself inside a frame.
  function idleOnce(remaining = 10) { const due = idleQueue.splice(0); for (const run of due) run({ timeRemaining: () => remaining }); return due.length; }
  function drainIdle() { while (idleOnce()); }
  function cleanup() {
    numeric.clear(); timeline.reset(); timelineFrames.length = 0; eye.destroy(); p.frames.clear();
    for (const [key, descriptor] of originals) { if (descriptor) Object.defineProperty(globalThis, key, descriptor); else delete globalThis[key]; }
  }
  return { ...p, eye, gpu, sounds, diagnoses, sink, cues, timeline, numeric, attack, step, cleanup, now: p.options.now,
    numberGpu: numberScene.host.gpu, numberHost: numberScene.host, eyeNumbers: () => numberScene.numbers(numeric),
    stats: eye.fxStats, fxCanvas: () => fxCanvas, idleOnce, drainIdle,
    composites: () => p.calls.filter(([name, args]) => name === 'drawImage' && args[0] === fxCanvas).length };
}

export function assertBalanced(h) {
  const stats = h.stats();
  assert.equal(stats.active, 0, 'no live instances');
  assert.equal(stats.gl.textures, 0, 'all textures released');
  assert.equal(stats.gl.buffers, 0, 'all buffers released');
  assert.equal(stats.gl.programs, 0, 'all programs released');
  for (const kind of ['Texture', 'Buffer', 'Program', 'Shader', 'VertexArray']) {
    assert.equal(h.gpu.resources[kind].deleted, h.gpu.resources[kind].created, `${kind} create/delete conservation`);
  }
  assert.equal(h.gpu.live.size, 0, 'host has no live GL handles');
}

export function customData(effects, assets = {}) {
  return { effects, assets: { 'data/texture/unit.tga': '/fixture/unit.png', ...assets } };
}
export const sprite = (extra = {}) => ({ type: '3D', file: 'unit.tga', duration: 1000, size: 35, ...extra });
export function strFixture() {
  // Independent arithmetic example, NOT a fabricated F11/F12 descriptor or shipped STR table.
  const source = { frame: 0, type: 0, xy: [0, 2, 5, -1, 0, 1, 4, 3], pos: [322, 324],
    color: [.2, .3, .4, .5], uv: [.1, .2, .8, .2, .8, .9, .1, .9],
    angle: 0, aniframe: 0, srcalpha: 2, destalpha: 3 };
  const delta = { frame: 0, type: 1, xy: [1, 0, 2, -1, 0, 1, -1, 2], pos: [2, -1],
    color: [.1, .05, -.1, .1], uv: [.05, 0, -.05, 0, -.05, -.05, .05, -.05],
    angle: 0, aniframe: 0, anitype: 3, delay: 1 };
  const next = { ...source, frame: 4, pos: [330, 321], color: [.8, .2, .1, 1], aniframe: 1,
    uv: [.25, .25, .75, .25, .75, .75, .25, .75], srcalpha: 5, destalpha: 6 };
  const nextDelta = { ...delta, frame: 4, xy: Array(8).fill(0), pos: [0, 0], color: [0, 0, 0, 0], uv: Array(8).fill(0), anitype: 1, aniframe: 0 };
  const str = { fps: 10, maxKey: 10, layernum: 1, layers: [{ texcnt: 2, texname: ['data/texture/a.tga', 'data/texture/b.tga'], anikeynum: 4, animations: [source, delta, next, nextDelta] }] };
  const json = { bindings: [{ texturePath: 'unit/', str }] };
  const data = customData({ 900: [{ type: 'STR', file: 'unit', texturePath: 'unit/', attachedEntity: true }] }, {
    'data/texture/effect/unit.str': '/fixture/unit.str.json', 'data/texture/a.tga': '/fixture/a.png', 'data/texture/b.tga': '/fixture/b.png' });
  return { data, json };
}
