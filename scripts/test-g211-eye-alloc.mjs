// G8L-211 B0: per-frame allocation gate of the Odin Eye, simulation only (fake clock, counting doubles, static scan).
// No browser, no rAF measurement, no heap probe. Every case runs the product modules unchanged through their public entries.
// RATCHET: main allocates; each counter is pinned to scripts/fixtures/odin-eye-alloc-baseline.json and may only go DOWN.
// A rise fails (new allocation); a fall also fails until the baseline is lowered (ODIN_ALLOC_WRITE=1), so wins are locked in.
// A justified rise (new legitimate per-frame drawing) is written with ODIN_ALLOC_WRITE=1 ODIN_ALLOC_INCREASE_REASON="<sentence, PR #n>";
// the reason lands in baseline.increases and the ceiling follows it. A rise without a reason stays red.
// ODIN_ALLOC_TARGET=1 asserts the end state (PLAN 5.0: zero builtin allocations, <= 4096 B equivalents) and is red on main by design.
// LIMIT (PLAN R4): counters see builtin/host calls only; the lint lists literals, closures and templates; V8 double boxing is not provable here.
import assert from 'node:assert/strict';
import test, { after } from 'node:test';
import { readFileSync, writeFileSync, mkdtempSync, rmSync } from 'node:fs';
import { spawnSync } from 'node:child_process';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import vm from 'node:vm';
import { pathToFileURL, fileURLToPath } from 'node:url';
import { types } from 'node:util';
import { mountFx, realData, settled, image, typedGl } from './lib/odin-fx-fixture.mjs';
import { reasonProblem, compare, ledgerProblems, planWrite, keyOf, REASON_MIN } from './lib/odin-eye-alloc-ratchet.mjs';
import { createAllocMeter, categoryOf, BYTES } from './lib/odin-eye-alloc-meter.mjs';
import { scanFrameAllocations, groupFindings, bytesOfKind, ALLOCATING_CALLS, KIND_CATEGORY } from './lib/odin-eye-alloc-lint.mjs';
import { measureSight } from './lib/odin-eye-alloc-sight.mjs';
import { beamCapture } from './lib/odin-eye-alloc-b4.mjs';
import { logNumbers, projection, scopeContract, registerB3 } from './lib/odin-eye-alloc-b2.mjs';
import { registerB5 } from './lib/odin-eye-alloc-b5.mjs';
import { scopeContract as scopeB6 } from './lib/odin-eye-alloc-b6.mjs';
import { numberHost } from './lib/damage-gl-double.mjs';
import { createDamageFxView } from '../ops/ro-stack/dashboard/damage-fx-view.mjs';
import { createOdinCombatView } from '../ops/ro-stack/dashboard/archive/self-written/odin-combat-view.mjs';
import { sampleOdinScene } from '../ops/ro-stack/dashboard/archive/self-written/odin-combat-scene.mjs';

const BASELINE = process.env.ODIN_ALLOC_BASELINE ? pathToFileURL(process.env.ODIN_ALLOC_BASELINE) : new URL('./fixtures/odin-eye-alloc-baseline.json', import.meta.url);
const DASH = '../ops/ro-stack/dashboard/';
const TARGET = process.env.ODIN_ALLOC_TARGET === '1', WRITE = process.env.ODIN_ALLOC_WRITE === '1', INIT = process.env.ODIN_ALLOC_INIT === '1';
const STEADY_BYTES = 4096, CUE_BYTES = 4096 + 8192; // PLAN 5.0 T-STEADY / T-CUE (the cue allowance is a proposal, not a measurement)
const CAPS = { numbers: 36, instances: 96, beams: 7, runes: 20 };
const stored = INIT ? {} : JSON.parse(readFileSync(BASELINE, 'utf8'));
const results = {};
// ---------- harness ----------
function lcg(seed) { let s = seed >>> 0; return () => { s = (Math.imul(s, 1664525) + 1013904223) >>> 0; return s / 4294967296; }; }
async function withMeter(fn) {
  const meter = createAllocMeter();
  // The Element class is shared by every mount, so one throwaway mount lets the meter patch it before the product makes its canvases.
  const probe = mountFx({ open: false, preheat: [] });
  const elementProto = Object.getPrototypeOf(probe.log);
  probe.cleanup();
  const realRandom = Math.random;
  Math.random = lcg(20261107);
  meter.install();
  meter.watchHost({ elementProto });
  try { return await fn(meter); } finally { meter.restore(); Math.random = realRandom; }
}
// Guard exactly what a frame runs: every rAF callback the product registers and the cue handlers the timeline calls.
function instrument(meter, h, { capture = false } = {}) {
  const set = h.frames.set.bind(h.frames);
  h.frames.set = (id, fn) => meter.outside(() => set(id, () => meter.guard(fn)));
  for (const [owner, key] of [[h.eye, 'onCombatCue'], [h.numeric, 'onCue']]) {
    const raw = owner[key].bind(owner);
    owner[key] = cue => meter.guard(() => raw(cue));
  }
  // The fixture range always reports one fixed rect, so no beam ever touches text. This double reports a character sitting
  // on the brightest beam: the pulse really captures glyphs (flyers, dust) and every per-character rect read is counted.
  if (capture) {
    const brightest = () => h.eye.field().beams.reduce((a, b) => b.I > a.I ? b : a), rows = new WeakMap();
    let seen = 0;
    h.document.createRange = () => { let row = 0, index = 0; return { setStart(node, i) { if (!rows.has(node)) rows.set(node, seen++); row = rows.get(node); index = i; }, setEnd() {}, getBoundingClientRect() {
      meter.count('dom.getBoundingClientRect', 'rect');
      const b = brightest(), left = b.x + ((index % 25) - 12) * 8, top = b.y - 60 + (row % 8) * 12;
      return { left, right: left + 8, top, bottom: top + 10, width: 8 };
    } }; };
  }
  meter.watchHost({ document: h.document });
  meter.exempt(h.gpu.gl);
  meter.exempt(h.numberGpu.gl); // Q3: the numbers' own GL double (damage-fx-gl.mjs draws through a second odin-fx-gl instance)
  for (const node of [h.log, h.win, h.panel, h.button]) meter.watchElement(node);
}
function logRow(h, text) {
  const row = h.element('div'), span = h.element('span'), node = h.element('#text');
  node.nodeValue = text; row.className = 'event';
  span.append(node); row.append(span); h.log.append(row);
}
async function warm(h, frames = 30) { await settled(); for (let n = 0; n < frames; n++) { h.step(16); await settled(); } }
const worse = (to, from) => { for (const k of Object.keys(from)) if (from[k] > (to[k] ?? 0)) to[k] = from[k]; };
// One frame. The step itself is NOT guarded (its fixture bookkeeping would be billed to the product); instrument() guards the
// callbacks the product registers, `inside` is for extra product calls made in the same frame (a scene draw) and `probe` for
// state counters (meter.count) read after the frame.
function frameOf(meter, h, { ms = 16, inside = () => {}, probe = () => {} } = {}) {
  meter.reset();
  h.step(ms);
  meter.guard(inside);
  meter.guard(probe);
  const counts = meter.snapshot();
  return { counts, bytes: meter.bytesOf(counts) };
}
// The worst frame of a run, counter by counter (the gate is per frame, never an average).
function measureFrames(meter, h, frames, { before = () => {}, ...frame } = {}) {
  const peak = { counts: {}, bytes: 0 };
  for (let n = 0; n < frames; n++) {
    before(n);
    const one = frameOf(meter, h, frame);
    worse(peak.counts, one.counts);
    peak.bytes = Math.max(peak.bytes, one.bytes);
  }
  return peak;
}
const byText = (a, b) => a.localeCompare(b);
const sorted = counts => Object.fromEntries(Object.keys(counts).sort().map(k => [k, counts[k]]));
// ---------- ratchet ----------
function ratchet(name, measured, { zero = true, bytes = STEADY_BYTES } = {}) {
  const now = { counts: sorted(measured.counts), bytes: measured.bytes };
  results[name] = now;
  if (WRITE) return;
  if (TARGET) {
    if (zero) assert.deepEqual(Object.keys(now.counts).filter(k => categoryOf(k) !== 'state'), [], name + ': target is zero allocations per frame');
    assert.ok(now.bytes <= bytes, `${name}: ${now.bytes} B equivalent > ${bytes}`);
    return;
  }
  const base = stored.baseline[name], ceiling = stored.ceiling?.[name];
  assert.ok(base, `${name}: no baseline recorded`);
  assert.ok(ceiling, `${name}: no ceiling recorded`);
  const { rose, fell } = compare(now, base, ceiling);
  assert.deepEqual(rose, [], `${name}: new per-frame allocation (ratchet only goes down; a justified rise: ODIN_ALLOC_WRITE=1 ODIN_ALLOC_INCREASE_REASON="<sentence, PR #n>")`);
  assert.deepEqual(fell, [], `${name}: improved, lower the baseline (ODIN_ALLOC_WRITE=1) so it cannot come back`);
}
after(() => {
  if (!WRITE) return;
  const date = process.env.ODIN_ALLOC_DATE ?? new Date().toISOString().slice(0, 10);
  const next = INIT ? { mainHead: process.env.ODIN_ALLOC_HEAD, main: results, ceiling: results, baseline: results, increases: [] }
    : planWrite(stored, results, { reason: process.env.ODIN_ALLOC_INCREASE_REASON, date });
  writeFileSync(BASELINE, JSON.stringify(next, null, 2) + '\n');
});

const behavior = (name, fn) => void test(name, { timeout: 120000 }, async t => { await withMeter(meter => fn(meter, t)); });
const mount = (t, options) => { const h = mountFx(options); t.after(() => h.cleanup()); return h; };
// ---------- S-A ----------
behavior('eye alloc idle open steady frame', async (meter, t) => {
  const h = mount(t, { preheat: 'product' });
  instrument(meter, h);
  for (const text of ['[戰鬥] 波利 受到 120 傷害', '[擊倒] 波利', '[獲得] 綠色藥水 x1']) logRow(h, text);
  await warm(h);
  const run = measureFrames(meter, h, 120);
  assert.ok(h.stats().gl.textures >= 3 && h.eye.state().frames > 100, 'the eye really ran 150 frames');
  ratchet('S-A', run);
});
// ---------- S-B ----------
const calls = (h, name, from) => h.calls.slice(from).filter(([call]) => call === name).length;
async function atCaps(meter, t, { normal, critical }) {
  const h = mount(t, { preheat: 'product' });
  instrument(meter, h);
  for (let n = 0; n < 12; n++) logRow(h, `[戰鬥] 第 ${n} 行 ${'字'.repeat(20)}`);
  await warm(h);
  for (let n = 0; n < 4; n++) { h.kill(); for (let f = 0; f < 26; f++) h.step(16); } // 4 kills, 400 ms apart: 24 runes
  for (let n = 0; n < normal; n++) h.attack({ ty: 0 }, 'normal:' + n);
  for (let n = 0; n < critical; n++) h.attack({ ty: 10 }, 'critical:' + n);
  h.step(16); await settled(); h.step(16);
  for (const beam of h.eye.field().beams) beam.kick = h.now();
  return h;
}
const proofOf = (h, from) => ({ numbers: h.numeric.size(), instances: h.stats().active, beams: h.eye.field().beams.filter(b => b.I > .12).length, runeText: calls(h, 'fillText', from) });
behavior('eye alloc at caps', async (meter, t) => {
  const h = await atCaps(meter, t, { normal: 28, critical: 8 });
  assert.equal(h.numeric.size(), CAPS.numbers, '36 live numbers (the old cap; Q3: the eye\'s scene has none)');
  assert.equal(h.stats().active, CAPS.instances, 'the FX instance cap');
  const from = h.calls.length;
  const run = measureFrames(meter, h, 10);
  const proof = proofOf(h, from);
  assert.equal(proof.numbers, CAPS.numbers, 'numbers still live at the end');
  assert.equal(proof.instances, CAPS.instances, 'instances still live at the end');
  assert.ok(proof.beams >= 4, `beams lit: ${proof.beams}`);
  assert.ok(proof.runeText / 10 >= 2 * 12, `runes drawn per frame (two fillText each): ${proof.runeText / 10}`);
  ratchet('S-B', run, { bytes: STEADY_BYTES });
});
const perN = {};
for (const n of [1, 18, 36]) behavior(`eye alloc with ${n} live damage numbers`, async (meter, t) => {
  const h = await atCaps(meter, t, { normal: n, critical: 0 });
  assert.equal(h.numeric.size(), n);
  perN[n] = measureFrames(meter, h, 10);
  assert.equal(h.numeric.size(), n, 'the numbers stayed alive for the whole run');
  ratchet('S-B.N' + n, perN[n]);
});
void test('eye alloc counts do not depend on the number of live damage numbers', () => {
  if (WRITE) return; // a frame's anchor is the eye's scratch trackDamage (Damage.js render builds nothing per number): the same counts at 1, 18 and 36, in every mode
  assert.deepEqual(perN[1].counts, perN[36].counts); assert.deepEqual(perN[18].counts, perN[36].counts);
  assert.equal(perN[1].bytes, perN[36].bytes); assert.equal(perN[18].bytes, perN[36].bytes);
});
// ---------- S-C ----------
async function engine(meter, extra = {}) {
  let clock = 1000, loads = 0, projections = 0;
  const gpu = typedGl();
  meter.exempt(gpu.gl);
  const fx = globalThis.roOdinFxEngine.create({ data: realData, now: () => clock, random: () => .5, requestIdle: () => {}, selfId: () => 10, cell: 16,
    makeCanvas: () => ({ width: 1, height: 1, getContext: kind => kind === 'webgl2' ? gpu.gl : null }), loadImage: url => { loads++; return image(url); },
    project: entity => { projections++; return { x: 50, y: 50, held: { entity } }; }, ...extra });
  fx.preload(); await settled();
  const frame = () => { clock += 16; fx.update(clock, 400, 400); fx.draw(true); fx.draw(false); };
  const cue = n => ({ kind: 'hit', eventId: 'e' + n, entity: 20, damage: 120, t: clock, segment: 0, hand: 0, facts: { ty: 10, tk: 'mob', s: 10, t: 20, skl: 0 } });
  const measure = (inside, frames) => {
    const peak = { counts: {}, bytes: 0 };
    for (let n = 0; n < frames; n++) {
      meter.reset();
      const before = loads, asked = projections;
      meter.guard(() => { if (n === 0) inside(); frame(); meter.count('x.loadImage', 'state', loads - before); meter.count('x.project', 'state', projections - asked); });
      const counts = meter.snapshot();
      worse(peak.counts, counts); peak.bytes = Math.max(peak.bytes, meter.bytesOf(counts));
    }
    return peak;
  };
  return { fx, frame, cue, measure, destroy: () => fx.destroy() };
}
behavior('engine frame at the instance cap', async meter => {
  const e = await engine(meter);
  try {
    for (let n = 0; n < 5; n++) { e.frame(); await settled(); }
    for (let n = 0; n < 8; n++) e.fx.onCue(e.cue(n));
    assert.equal(e.fx.stats().active, CAPS.instances, 'the engine really is at its instance cap');
    const run = e.measure(() => {}, 8);
    assert.equal(e.fx.stats().active, CAPS.instances, 'still at the cap for the whole run');
    ratchet('S-C.steady', run);
  } finally { e.destroy(); }
});
behavior('engine cue frame', async meter => {
  const e = await engine(meter);
  try {
    for (let n = 0; n < 5; n++) { e.frame(); await settled(); }
    const run = e.measure(() => e.fx.onCue(e.cue(0)), 1);
    assert.equal(e.fx.stats().active, 12, 'one critical is 12 instances');
    ratchet('S-C.cue', run, { zero: false, bytes: CUE_BYTES });
  } finally { e.destroy(); }
});
// ---------- S-D ----------
behavior('beam text capture is bounded', async (meter, t) => {
  const h = mount(t, { preheat: 'product' });
  instrument(meter, h, { capture: true });
  for (let n = 0; n < 40; n++) logRow(h, `${n}`.padStart(2, '0') + ' ' + '戰'.repeat(78));
  h.resize(); // the row observer's callback: rows' rects are read here once, not in a frame
  await warm(h);
  ratchet('S-D', beamCapture(meter, h, { measureFrames }), { zero: false, bytes: Infinity });
});
behavior('log scroll re-measures the rows (onScroll path), closed eye does not', async (meter, t) => {
  const h = mount(t, { preheat: 'product' }), listeners = new Map(); let logRects = 0;
  const rect = h.log.getBoundingClientRect?.bind(h.log); h.log.addEventListener = (type, fn) => listeners.set(type, fn); h.log.removeEventListener = type => listeners.delete(type);
  h.log.getBoundingClientRect = () => { logRects++; return rect ? rect() : { left: 0, top: 0, right: 0, bottom: 0 }; };
  for (let n = 0; n < 5; n++) logRow(h, `r${n}`);
  h.eye.close(); await warm(h, 70); h.eye.open(false); await warm(h, 5); // reopening hooks the listeners again
  assert.equal(typeof listeners.get('scroll'), 'function', 'the open eye listens to the LOG scroll');
  logRects = 0; listeners.get('scroll')(); assert.equal(logRects, 1, 'a scroll re-measures the rows (one LOG rect plus the rows)');
  h.eye.close(); await warm(h, 70); assert.equal(listeners.has('scroll'), false, 'closed: the scroll listener is removed');
});
// ---------- S-E ----------
class Node {
  children = []; dataset = {}; style = {}; clientWidth = 400; clientHeight = 300;
  set textContent(value) { this.text = value; this.children = []; }
  get textContent() { return this.text; }
  append(node) { node.parent = this; this.children.push(node); }
  remove() { if (this.parent) this.parent.children.splice(this.parent.children.indexOf(this), 1); }
  setAttribute(name, value) { this[name] = value; }
}
const hitCue = (patch = {}) => ({ kind: 'hit', t: 1000, entity: 2, damage: 123, eventId: 'fixture:1', segment: 0, facts: { s: 1, t: 2, sk: 'pc', tk: 'mob', ty: 0, skl: 0 }, ...patch });
behavior('damage view frame with 36 numbers', async meter => {
  class Observer { observe() {} disconnect() {} takeRecords() { return []; } }
  const log = new Node(), eye = new Node(), queue = [];
  let time = 1000, settingsReads = 0;
  // Q3: the eye's numbers are GL quads (damage-fx-gl.mjs), so the view's canvases and <img>s are the counting GL double's.
  const scene = numberHost({ autoLoad: true });
  meter.exempt(scene.gpu.gl);
  const doc = { createElement: tag => tag === 'canvas' || tag === 'img' ? scene.element(tag) : new Node(), defaultView: { MutationObserver: Observer }, documentElement: new Node(), body: new Node() };
  meter.watchHost({ document: doc });
  meter.watchCall(Observer.prototype, 'takeRecords', 'MutationObserver.takeRecords', 'array');
  for (const node of [log, eye, doc.documentElement, doc.body]) meter.watchElement(node);
  const view = createDamageFxView({ document: doc, now: () => time, requestFrame: callback => queue.push(callback), logLayer: () => log, eyeLayer: () => eye,
    layers: () => ({ log: false, eye: true }), observeResize: () => () => {}, project: () => ({ x: 100, y: 200 }),
    settings: () => { settingsReads++; return {}; } });
  for (let n = 0; n < CAPS.numbers; n++) view.onCue(hitCue({ eventId: 'n:' + n }));
  assert.equal(view.size(), CAPS.numbers);
  const at = ms => { time = ms; for (const callback of queue.splice(0)) meter.guard(() => callback(ms)); };
  for (let n = 0; n < 3; n++) at(1000 + n * 16);
  const peak = { counts: {}, bytes: 0 }, drawn = scene.gpu.draws.length, uploads = scene.gpu.uploads(), readsBefore = settingsReads;
  for (let n = 0; n < 10; n++) {
    meter.reset(); at(1100 + n * 16);
    const counts = meter.snapshot();
    worse(peak.counts, counts); peak.bytes = Math.max(peak.bytes, meter.bytesOf(counts));
  }
  assert.equal(view.size(), CAPS.numbers, 'numbers stayed live');
  // Q3: was "the frame really wrote number styles" (style.write > 0). A frame now draws each number once and writes no style.
  assert.equal(scene.gpu.draws.length - drawn, 10 * CAPS.numbers, 'the frame really drew every number');
  assert.equal(scene.gpu.uploads() - uploads, 0, 'and uploaded nothing');
  assert.equal(peak.counts['style.write'] ?? 0, 0);
  // B2: with only the eye's numbers alive the LOG half of the frame reads no settings and builds nothing (the early return).
  assert.equal(settingsReads - readsBefore, 0, 'a frame with no LOG numbers does not read the settings');
  if (TARGET && !WRITE) {
    assert.ok(peak.counts['style.write'] <= CAPS.numbers, 'at most one style write per number');
    assert.equal(peak.counts['dataset.write'] ?? 0, 0);
    assert.ok((peak.counts['MutationObserver.takeRecords'] ?? 0) <= 1);
  }
  ratchet('S-E', peak, { zero: false });
});
// B2 (PLAN V1-V4): the LOG panel's own numbers, the DOM half of the view the eye-open case above never runs (scripts/lib/odin-eye-alloc-b2.mjs).
behavior('damage view LOG frame with 36 numbers', meter => logNumbers(meter));
// ---------- S-F ----------
// The identity callbacks are cut out of the product app.js text (read through fs, so memory mutants can alter them).
const appText = readFileSync(new URL(DASH + 'app.js', import.meta.url), 'utf8');
function appIdentities() {
  const found = [...appText.matchAll(/(?:combatIdentity|identity): (\(\) => \(\{[^}\n]*\}\))/g)].map(m => m[1]).filter(src => src.includes('stateWriter'));
  assert.equal(found.length, 2, 'app.js has one scene identity and one eye identity');
  const sandbox = vm.createContext({ String, JSON, Object, Array, Number, lastState: { character: { charId: 5 } }, gameEntryBootstrap: { character: { accountId: 10 } }, stateWriter: { token: () => 'tok' } });
  return found.map(src => vm.runInContext('(' + src + ')', sandbox));
}
behavior('eye and scene identity per frame', async (meter, t) => {
  const [sceneIdentity, eyeIdentity] = appIdentities();
  const h = mount(t, { preheat: 'product' });
  instrument(meter, h);
  const fresh = (fn, name) => { let last; return () => { const out = fn(); if (out !== last) meter.count('x.' + name + 'Fresh', 'object'); last = out; return out; }; };
  h.options.combatIdentity = fresh(eyeIdentity, 'eyeIdentity'); // read lazily by the eye on every frame
  const view = createOdinCombatView({ timeline: h.timeline, identity: fresh(sceneIdentity, 'sceneIdentity'), now: h.now, loadMonsters: async () => ({ monsters: {} }) });
  t.after(() => view.destroy());
  view.setActive(true);
  const ctx = h.element('canvas').getContext('2d');
  await warm(h, 5);
  for (let n = 0; n < 3; n++) h.attack({ s: 10, t: 20, sk: 'pc', tk: 'mob', tc: 1002 }, 'scene:' + n);
  h.step(16); await settled();
  // sampleOdinScene is pure: two calls with the same input show whether the output objects are reused.
  const state = { mob: null, heroMotion: null, mobMotion: null, hits: [{ t: 1000, entity: 10, text: '1', segment: 0 }] };
  const first = sampleOdinScene(state, 1100, 10), second = sampleOdinScene(state, 1100, 10);
  const run = measureFrames(meter, h, 20, {
    inside: () => view.draw(ctx, h.now(), () => {}),
    probe: () => { if (first !== second) meter.count('x.sceneFrameFresh'); if (first.hits !== second.hits) meter.count('x.sceneHitsFresh'); },
  });
  ratchet('S-F', run, { zero: false });
});
// ---------- S-G ----------
behavior('projection per call', async (meter, t) => {
  const h = mount(t, { preheat: 'product' });
  instrument(meter, h);
  await warm(h, 5);
  const position = [0, 0, 0], held = h.eye.projectDamage(20, position).held;
  assert.ok(held, 'a monster in view projects and hands out its kept position');
  const batch = (entity, n) => { meter.reset(); meter.guard(() => { for (let i = 0; i < n; i++) h.eye.projectDamage(entity, position); }); const counts = meter.snapshot(); return { counts, bytes: meter.bytesOf(counts) }; };
  ratchet('S-G.entity', batch(20, 1000), { zero: false });
  ratchet('S-G.held', batch(held, 1000), { zero: false });
  projection(meter, h, position, held); // B2 (PLAN P1/P2): the scratch form builds nothing and answers like the old entry
});
// ---------- S-H ----------
behavior('cue frame bound', async (meter, t) => {
  const h = mount(t, { preheat: 'product' });
  instrument(meter, h);
  await warm(h);
  h.attack({ ty: 10 }, 'cue:1');
  let sounds = h.sounds.length;
  const probe = () => { meter.count('x.playEffectClosure', 'closure', h.sounds.length - sounds); sounds = h.sounds.length; };
  const dispatch = frameOf(meter, h, { probe }); // the step whose timeline callback delivers the cue
  assert.equal(h.stats().active, 12, 'the critical is 12 instances');
  const first = frameOf(meter, h, { probe }); // the first frame that draws them
  if (TARGET && !WRITE) assert.ok((dispatch.counts['x.playEffectClosure'] ?? 0) <= 1, 'at most one playEffect closure');
  ratchet('S-H.dispatch', dispatch, { zero: false, bytes: CUE_BYTES });
  ratchet('S-H.first', first, { zero: false, bytes: CUE_BYTES });
});
// ---------- S-I ----------
behavior('closed eye does no frame work', async (meter, t) => {
  const h = mount(t, { preheat: 'product' });
  instrument(meter, h);
  await warm(h, 5);
  h.eye.close();
  for (let n = 0; n < 70; n++) h.step(16); // longer than the 900 ms closing animation
  assert.equal(h.eye.isOpen(), false);
  assert.equal(h.frames.size, 0, 'no rAF is scheduled');
  const run = measureFrames(meter, h, 10);
  assert.deepEqual(run.counts, {}, 'a closed eye allocates nothing');
  assert.equal(h.frames.size, 0, 'and still schedules nothing');
});
// ---------- S-J: the doubles themselves (a broken meter must not read as a clean product) ----------
// The category every counter must be filed under, written by category here and by name in the meter.
const EXPECT_CATEGORY = Object.fromEntries(Object.entries({
  array: 'Array.map Array.filter Array.slice Array.splice Array.concat Array.flat Array.flatMap Array.reverse Array.from Object.entries Object.values Object.keys String.split x.m',
  string: 'Array.join JSON.stringify String.replaceAll String.slice String.padStart Number.toFixed String() ctx.toDataURL dom.toDataURL style.write dataset.write style.setProperty',
  iterator: 'Array.iterator Map.iterator Set.iterator', collection: 'Map.delete Map.clear Map.set Set.delete Set.clear Set.add WeakSet.add new+Map new+Set new+WeakSet',
  typed: 'ctx.createImageData ctx.getImageData', promise: 'new+Promise Promise.then', closure: 'Function.bind', object: 'Object.assign Object.fromEntries ctx.measureText',
  gradient: 'ctx.createLinearGradient ctx.createRadialGradient ctx.createPattern', rect: 'dom.getBoundingClientRect dom.offsetWidth dom.offsetHeight dom.clientWidth dom.clientHeight',
  dom: 'dom.createElement dom.createElementNS dom.createRange dom.createTreeWalker',
}).flatMap(([category, names]) => names.split(' ').map(name => [name.replace('+', ' '), category])));
const TYPED = ['Float32Array', 'Float64Array', 'Uint8Array', 'Uint8ClampedArray', 'Int16Array', 'Uint16Array', 'Int32Array', 'Uint32Array'];
for (const name of TYPED) EXPECT_CATEGORY['new ' + name] = 'typed';
const PATCHED = [[Array.prototype, ['map', 'filter', 'slice', 'splice', 'concat', 'flat', 'flatMap', 'reverse', 'join', Symbol.iterator]], [Array, ['from']],
  [Map.prototype, ['set', 'delete', 'clear', 'values', 'entries', 'keys', Symbol.iterator]], [Set.prototype, ['add', 'delete', 'clear', 'values', 'entries', 'keys', Symbol.iterator]],
  [WeakSet.prototype, ['add']], [Promise.prototype, ['then']], [Function.prototype, ['bind']], [Object, ['assign', 'entries', 'values', 'keys', 'fromEntries']], [JSON, ['stringify']],
  [String.prototype, ['replaceAll', 'slice', 'split', 'padStart']], [Number.prototype, ['toFixed']], [globalThis, ['Map', 'Set', 'WeakSet', 'Promise', 'String', ...TYPED]]];
void test('meter self-test: every wrapped builtin counts exactly one per call, only inside a guard', async () => {
  const map = new Map([[1, 1]]), set = new Set([1]), weak = new WeakSet(), key = {}, original = PATCHED.map(([owner, keys]) => keys.map(k => owner[k]));
  const probe = mountFx({ open: false, preheat: [] });
  const elementProto = Object.getPrototypeOf(probe.log), canvas = probe.element('canvas'), row = probe.element('div');
  const meter = createAllocMeter(), rawCreate = probe.document.createElement, rawContext = elementProto.getContext, rawRect = elementProto.getBoundingClientRect;
  const target = { m() { return 1; } }, host = { work: () => [1].map(x => x), value: 5 }, hostWork = host.work;
  meter.install();
  meter.watchHost({ elementProto, document: probe.document });
  meter.watchCall(target, 'm', 'x.m', 'array');
  const plain = { clientWidth: 4, clientHeight: 5, style: {}, dataset: {} };
  meter.watchElement(plain);
  const node = probe.document.createElement('div'); // made through the wrapped createElement, so its layout and style are watched
  const cases = [
    ['Array.map', () => [1].map(x => x)], ['Array.filter', () => [1].filter(x => x)], ['Array.slice', () => [1].slice(0)], ['Array.splice', () => [1].splice(0)],
    ['Array.concat', () => [1].concat([2])], ['Array.flat', () => [[1]].flat()], ['Array.flatMap', () => [1].flatMap(x => x)], ['Array.reverse', () => [1].reverse()],
    ['Array.join', () => [1].join(',')], ['Array.from', () => Array.from('a')], ['Array.iterator', () => { for (const x of [1]) void x; }],
    ['Array.iterator', () => { const [a] = [1]; void a; }], ['Array.iterator', () => Math.max(...Array.of(1))],
    ['Map.iterator', () => { for (const x of map) void x; }], ['Map.iterator', () => map.values()], ['Map.iterator', () => map.entries()], ['Map.iterator', () => map.keys()],
    ['Set.iterator', () => { for (const x of set) void x; }], ['Set.iterator', () => set.values()], ['Set.iterator', () => set.entries()], ['Set.iterator', () => set.keys()],
    ['Map.delete', () => map.delete(99)], ['Map.clear', () => new Map().clear()], ['Map.set', () => map.set({}, 2)], ['Set.delete', () => set.delete(99)], ['Set.clear', () => new Set().clear()], ['Set.add', () => set.add({})],
    ['WeakSet.add', () => weak.add(key)], ['new Map', () => new Map()], ['new Set', () => new Set()], ['new WeakSet', () => new WeakSet()],
    ...TYPED.map(name => ['new ' + name, () => new globalThis[name](1)]),
    ['new Promise', () => new Promise(() => {})], ['Promise.then', () => Promise.resolve(1).then()], ['Function.bind', () => (() => 1).bind(null)],
    ...['assign', 'entries', 'values', 'keys', 'fromEntries'].map(name => ['Object.' + name, () => Object[name](name === 'fromEntries' ? [] : {})]),
    ['JSON.stringify', () => JSON.stringify({})], ['String.replaceAll', () => 'a'.replaceAll('a', 'b')], ['String.slice', () => 'a'.slice(0)], ['String.split', () => 'a'.split(',')],
    ['String.padStart', () => 'a'.padStart(2)], ['Number.toFixed', () => (1).toFixed(1)], ['String()', () => String(1)],
    ['ctx.createLinearGradient', () => canvas.getContext('2d').createLinearGradient(0, 0, 1, 1)], ['ctx.createRadialGradient', () => canvas.getContext('2d').createRadialGradient(0, 0, 0, 1, 1, 1)],
    ['ctx.createPattern', () => canvas.getContext('2d').createPattern()], ['ctx.createImageData', () => canvas.getContext('2d').createImageData(1, 1)],
    ['ctx.getImageData', () => canvas.getContext('2d').getImageData(0, 0, 1, 1)], ['ctx.measureText', () => canvas.getContext('2d').measureText('a')], ['ctx.toDataURL', () => canvas.getContext('2d').toDataURL()],
    ['dom.getBoundingClientRect', () => row.getBoundingClientRect()], ['dom.toDataURL', () => row.toDataURL()],
    ['dom.createElement', () => probe.document.createElement('div')], ['dom.createElementNS', () => probe.document.createElementNS('x', 'svg')],
    ['dom.createRange', () => probe.document.createRange()], ['dom.createTreeWalker', () => probe.document.createTreeWalker(row)],
    ...['offsetWidth', 'offsetHeight'].map(name => ['dom.' + name, () => node[name]]), ...['clientWidth', 'clientHeight'].map(name => ['dom.' + name, () => plain[name]]),
    ['x.m', () => target.m()], ['style.write', () => { node.style.left = '1px'; }], ['dataset.write', () => { node.dataset.a = '1'; }], ['style.setProperty', () => node.style.setProperty('--a', '1')],
  ];
  try {
    for (const [name, run] of cases) {
      meter.reset(); run();
      assert.deepEqual(meter.snapshot(), {}, name + ': nothing is counted outside a guard');
      meter.guard(run);
      assert.equal(meter.snapshot()[name], 1, name + ': counted once inside a guard');
      assert.equal(categoryOf(name), EXPECT_CATEGORY[name], name + ': filed under its category');
    }
    assert.equal(node.offsetWidth, 390); assert.equal(node.offsetHeight, 410); assert.equal(plain.clientWidth, 4); assert.equal(plain.clientHeight, 5);
    assert.equal(node.style.left, '1px', 'a watched style still stores what is written'); assert.equal(node.dataset.a, '1'); assert.equal(node.style['--a'], '1', 'setProperty still reaches the style');
    node.dataset.setProperty = () => 7;
    meter.reset(); meter.guard(() => assert.equal(node.dataset.setProperty(), 7));
    assert.deepEqual(meter.snapshot(), {}, 'only style.setProperty is counted, not a dataset field of that name');
    class Sub extends Map {} // declared while the proxy is the global Map
    let made;
    meter.reset(); meter.guard(() => { made = new Sub(); });
    assert.ok(made instanceof Sub && made instanceof Map, 'a subclass built through the proxy keeps its prototype');
    assert.equal(meter.snapshot()['new Map'], 1);
    const bare = {}, odd = { style: 5, dataset: null, offsetWidth: 3 };
    meter.watchElement(bare); meter.watchElement(odd);
    assert.deepEqual(Object.keys(bare), [], 'an element without layout fields or style gains nothing');
    assert.equal(odd.style, 5); assert.equal(odd.dataset, null);
    meter.reset(); meter.guard(() => { meter.count('x.zero', 'state', 0); });
    assert.deepEqual(meter.snapshot(), {}, 'a probe of zero is not a counter');
    meter.watchHost({ document: { createElement: () => ({}) } });
    meter.watchHost({});
    // Only a NEW key allocates a table slot.
    meter.reset(); meter.guard(() => { map.set(1, 3); set.add(1); });
    assert.deepEqual(meter.snapshot(), {}, 'overwriting a key or re-adding a member allocates nothing');
    // guard nests; outside() suspends it; exempt() runs a host double outside; count() is a named probe.
    meter.reset();
    meter.guard(() => { meter.guard(() => [1].map(x => x)); meter.outside(() => [1].map(x => x)); [1].map(x => x); });
    assert.equal(meter.snapshot()['Array.map'], 2, 'nested guards add up and outside() is not billed');
    meter.exempt(host);
    meter.reset(); meter.guard(() => host.work());
    assert.deepEqual(meter.snapshot(), {}, 'an exempt host double is not billed');
    assert.equal(host.value, 5, 'exempt leaves data properties alone');
    meter.reset(); meter.guard(() => { meter.count('x.probe', 'state', 3); meter.count('x.closure', 'closure'); });
    assert.deepEqual(meter.snapshot(), { 'x.probe': 3, 'x.closure': 1 });
    const snap = meter.snapshot(); snap['x.probe'] = 99;
    assert.equal(meter.snapshot()['x.probe'], 3, 'a snapshot is a copy');
    assert.equal(meter.bytesOf(), BYTES.closure, 'bytesOf prices every counter by its category (state costs nothing)');
    assert.equal(meter.bytesOf({ 'Array.map': 2, 'JSON.stringify': 1, 'new Float32Array': 1, 'WeakSet.add': 1, 'ctx.createLinearGradient': 1, 'dom.getBoundingClientRect': 1, 'unknown.counter': 1 }),
      2 * 64 + 48 + 96 + 200 + 48 + 64 + 48);
    assert.throws(() => meter.install(), /already installed/);
    meter.reset();
  } finally { meter.restore(); }
  assert.equal(probe.document.createElement, rawCreate); assert.equal(elementProto.getContext, rawContext); assert.equal(elementProto.getBoundingClientRect, rawRect);
  assert.equal(Object.getOwnPropertyDescriptor(node, 'offsetWidth').value, 390, 'a layout field is a plain value again');
  assert.equal(Object.getOwnPropertyDescriptor(plain, 'clientWidth').value, 4);
  assert.ok(!types.isProxy(node.style) && !types.isProxy(node.dataset) && !types.isProxy(plain.style), 'style and dataset are the originals again');
  assert.equal(host.work, hostWork, 'exempt is undone');
  assert.equal(target.m.name, 'm', 'watchCall is undone');
  PATCHED.forEach(([owner, keys], i) => keys.forEach((k, j) => assert.equal(owner[k], original[i][j], `${String(k)} is restored`)));
  assert.equal(categoryOf('Array.map'), 'array');
  meter.install(); meter.restore(); // restore() makes install() possible again
  assert.equal(Array.prototype.map, original[0][0]);
  probe.cleanup();
});
void test('meter self-test: the contract byte table is the one in PLAN 5.0', () => {
  assert.deepEqual({ ...BYTES }, { array: 64, object: 48, closure: 48, string: 48, typed: 96, iterator: 48, gradient: 48, promise: 96, collection: 200, rect: 64, boxed: 16, dom: 48, state: 0 });
  assert.ok(Object.isFrozen(BYTES));
});
// ---------- S-K: the scanner itself ----------
const scan = (body, extra = {}, names = ['f']) => scanFrameAllocations({ files: { 'x.js': `function f() {\n${body}\n}\n${extra.after ?? ''}` }, roots: [{ file: 'x.js', names, helperCalls: extra.helperCalls }] });
const kinds = (body, extra) => scan(body, extra).findings.map(f => f.kind);
void test('lint self-test: the synthetic [].map(x => x) is exactly three findings', () => {
  const { findings } = scan('return [].map(x => x);');
  assert.deepEqual(findings.map(f => f.kind).sort(byText), ['ArrayLiteral', 'Call:map', 'Closure']);
  assert.deepEqual(findings.map(f => f.key).sort(byText), ['x.js#f#ArrayLiteral#1', 'x.js#f#Call:map#1', 'x.js#f#Closure#1']);
});
void test('lint self-test: each allocating syntax is reported as its own kind, and plain code is clean', () => {
  const table = [
    ['({ a: 1 })', ['ObjectLiteral']], ['[1, 2]', ['ArrayLiteral']], ['[]', ['ArrayLiteral']], ['(x) => x', ['Closure']], ['(function () {})', ['Closure']],
    ['function g() {}', ['Closure']], ['`a${b}`', ['Template']], ['`a`', []], ["'a'", []], ['[...a]', ['ArrayLiteral', 'Spread']], ['({ ...a })', ['ObjectLiteral', 'Spread']],
    ['new Map()', ['New']], ['for (const x of y) {}', ['ForOf']], ['const [a, b] = y', ['Destructure']], ['const { a } = y', []], ['tag`x`', ['TaggedTemplate']],
    ["'a' + b", ['Concat']], ["b + 'a'", ['Concat']], ['`t${b}` + c', ['Template', 'Concat']], ['[] + b', ['ArrayLiteral', 'Concat']], ['a + b', []], ['1 + 2', []], ["a - 'x'", []],
    ['String(x)', ['Call:String']], ['Number(x)', []], ['s(x)', []], ['for (let i = 0; i < 3; i++) {}', []], ['for (const k in o) {}', []], ['a.b = c', []],
  ];
  for (const [body, expected] of table) assert.deepEqual(kinds(body).sort(byText), expected.slice().sort(byText), body);
});
// Written by category here and by name in the scanner, so the two tables check each other.
const CALL_CATEGORY = Object.fromEntries(Object.entries({
  array: 'map filter slice splice concat flat flatMap reverse from entries values keys split takeRecords',
  string: 'join stringify replaceAll padStart toFixed toDataURL', object: 'assign fromEntries measureText getComputedStyle',
  closure: 'bind', promise: 'then', gradient: 'createLinearGradient createRadialGradient createPattern', typed: 'createImageData getImageData',
  dom: 'createElement createRange createTreeWalker', rect: 'getBoundingClientRect',
}).flatMap(([category, names]) => names.split(' ').map(name => [name, category])));
void test('lint self-test: every blacklisted call is found by method name and a bare call of the same name is not', () => {
  for (const name of ALLOCATING_CALLS) {
    assert.deepEqual(kinds(`o.${name}(x)`), ['Call:' + name], name);
    assert.deepEqual(kinds(`${name}(x)`), [], 'bare ' + name);
    assert.equal(bytesOfKind('Call:' + name), BYTES[CALL_CATEGORY[name]], name);
  }
  assert.deepEqual(Object.keys(CALL_CATEGORY).sort(byText), ALLOCATING_CALLS.slice().sort(byText), 'the blacklist is exactly this table');
  assert.deepEqual(kinds('o.notAllocating(x); o.push(x); o.has(x)'), []);
});
void test('lint self-test: helper calls count only for roots that ask, and only bare calls', () => {
  assert.deepEqual(kinds('mix(1); q.mix(2); clamp(3)'), []);
  assert.deepEqual(kinds('mix(1); q.mix(2); clamp(3); mix(4)', { helperCalls: ['mix'] }), ['Helper:mix', 'Helper:mix']);
  assert.deepEqual(kinds('mix(1); clamp(3)', { helperCalls: ['mix', 'clamp'] }), ['Helper:mix', 'Helper:clamp']);
});
void test('lint self-test: functions are found by every declaration style, nested roots are scanned once, a missing root is reported', () => {
  const styles = {
    'function f() { return [1]; }': 1, 'const f = () => [1];': 1, 'const f = function () { return [1]; };': 1, 'const o = { f: () => [1] };': 1,
    'const o = { f() { return [1]; } };': 1, 'class A { f() { return [1]; } }': 1,
  };
  for (const [source, count] of Object.entries(styles)) {
    const out = scanFrameAllocations({ files: { 'x.js': source }, roots: [{ file: 'x.js', names: ['f'] }] });
    assert.deepEqual(out.missing, [], source);
    assert.equal(out.findings.filter(f => f.kind === 'ArrayLiteral').length, count, source);
  }
  for (const source of ['const f = 5;', 'const o = { f: 5 };', 'function g() { return [1]; }']) {
    assert.deepEqual(scanFrameAllocations({ files: { 'x.js': source }, roots: [{ file: 'x.js', names: ['f'] }] }).missing, ['x.js#f'], source);
  }
  const nested = scanFrameAllocations({ files: { 'x.js': 'function f() { function g() { return [2]; } return [1]; }' }, roots: [{ file: 'x.js', names: ['f', 'g'] }] });
  assert.deepEqual(nested.findings.map(f => f.fn + '#' + f.kind).sort(byText), ['f#ArrayLiteral', 'f#Closure', 'g#ArrayLiteral'], 'f pays for the closure g, g pays for its own array');
  assert.equal(scanFrameAllocations({ files: { 'x.js': 'function f() { function g() {} }' }, roots: [{ file: 'x.js', names: ['f'] }] }).findings.length, 1, 'an unlisted nested function is one closure');
  const two = scanFrameAllocations({ files: { 'a.js': 'function f() { return [1]; }', 'b.js': 'function f() { return {}; }' }, roots: [{ file: 'a.js', names: ['f'] }, { file: 'b.js', names: ['f'] }] });
  assert.deepEqual(two.findings.map(f => f.key), ['a.js#f#ArrayLiteral#1', 'b.js#f#ObjectLiteral#1']);
  assert.deepEqual(two.scanned, ['a.js#f@1', 'b.js#f@1']);
});
void test('lint self-test: keys count per function and kind, lines are 1-based, text is cut at 80, groups and bytes follow the table', () => {
  const { findings } = scan('const a = {};\nconst b = {};\n  const c = [' + '1,'.repeat(60) + '];');
  assert.deepEqual(findings.map(f => [f.key, f.line]), [['x.js#f#ObjectLiteral#1', 2], ['x.js#f#ObjectLiteral#2', 3], ['x.js#f#ArrayLiteral#1', 4]]);
  assert.equal(findings[2].text.length, 80);
  assert.deepEqual(groupFindings(findings), { 'x.js#f#ObjectLiteral': 2, 'x.js#f#ArrayLiteral': 1 });
  assert.deepEqual(findings.map(f => f.bytes), [48, 48, 64]);
  for (const [kind, category] of Object.entries(KIND_CATEGORY)) assert.equal(bytesOfKind(kind), BYTES[category], kind);
  assert.equal(bytesOfKind('Helper:mix'), BYTES.boxed);
  assert.equal(bytesOfKind('Call:join'), BYTES.string);
  assert.equal(bytesOfKind('Call:map'), BYTES.array);
  assert.equal(bytesOfKind('Call:createLinearGradient'), BYTES.gradient);
});
// ---------- S-S: the same frame and hit with the eye reading sight entities (#610) ----------
behavior('sight entities: steady frame, projection, cue', async (meter, t) => { for (const [name, measured] of Object.entries(await measureSight(meter, mount, t, { instrument, warm, frameOf }))) ratchet(`S-S.${name}`, measured, { zero: false, bytes: name === 'dispatch' ? CUE_BYTES : STEADY_BYTES }); });
// ---------- S-L: the frame path as it is on main ----------
const ROOTS = [
  { file: 'odin-eye.js', names: ['frame', 'theme', 'paintButton', 'applyMask', 'setMask', 'syncDamageWindow', 'drawUnder', 'shardPath', 'battleView', 'marker', 'blob', 'hero', 'unavailable', 'drawOver', 'drawFlyers', 'spawnDust', 'captureText', 'beamIntensity', 'revealRadius', 'progress', 'shardTime', 'image', 'presentSkills'] },
  { file: 'odin-eye-damage.js', names: ['projectDamage', 'projectDamageInto', 'projectAt', 'projectPointInto', 'point', 'damageMask', 'syncSight', 'sightEntity', 'answerSight', 'holdOf', 'keepDamage', 'trackDamage', 'keepAt', 'liveCellOf', 'recordOf', 'actorInto', 'readCell', 'positionOf'] },
  { file: 'odin-eye-text.js', names: ['grab', 'startPass', 'near'] },
  { file: 'odin-eye-post.js', names: ['postFrame'] },
  { file: 'archive/self-written/odin-combat-view.mjs', names: ['draw', 'paintHero', 'syncIdentity', 'imageFor'] },
  { file: 'archive/self-written/odin-sight-view.mjs', names: ['draw', 'ordered', 'sortSlots', 'motionEnd', 'played', 'pose', 'drawBody', 'drawShadow', 'drawMark', 'shadowTexture', 'markTexture', 'askSkillTables', 'skillStep', 'odinSpriteScale', 'odinShadowVisible', 'presentSkillSight', 'watch', 'watchUnit', 'endUnits', 'collectDead', 'note'] },
  { file: 'archive/self-written/odin-combat-scene.mjs', names: ['sampleOdinScene', 'monsterFrame'] },
  { file: 'archive/self-written/odin-ground.js', names: ['draw', 'build', 'project', 'paintRange', 'fill'] },
  { file: 'archive/self-written/odin-a0-combat.mjs', names: ['draw'] }, { file: 'odin-entities.js', names: ['values', 'rowOf', 'expire', 'step', 'frameAll', 'frame', 'actionName'] }, // PR #618: + the store's frame
  { file: 'damage-fx-view.mjs', names: ['render', 'measureDirty', 'schedule', 'tick', 'removeAt', 'noteFont', 'sizeBox', 'damageFxPanelPoseInto', 'fitDamageFxPanelInto'] }, // B2: the LOG number's frame, in place
  { file: 'damage-fx-gl.mjs', names: ['render', 'place', 'projected', 'discard', 'unwatch'] }, // Q3: the eye's numbers (the view's anchorOf is now the number's hold: projected, or the eye's trackDamage)
  { file: 'damage-fx.mjs', names: ['damageFxMotion', 'damageFxInto', 'damageFxScreenOffsetInto'] }, // B2: damageFx / damageFxScreenOffset stay as the copying forms (mount, preview, tests); a frame calls the Into forms
  { file: 'archive/self-written/odin-fx-engine.mjs', names: ['update', 'draw', 'anchorOf', 'projectAt', 'inView', 'attach', 'strFrame', 'command', 'retire', 'release', 'resetInstance', 'evict', 'quad', 'mixInto', 'clamp', 'num'] },
  { file: 'archive/self-written/odin-fx-engine.mjs', names: ['spriteFrame'], helperCalls: ['mix', 'clamp', 'num'] }, // PLAN R4: numeric helper calls stand in for double boxing; B5 X1: none is left (mixInto/quad write the instance's work array)
  { file: 'odin-fx-gl.mjs', names: ['begin', 'draw', 'wipe'] },
  { file: 'app.js', names: ['sampleMinimapTrack', 'combatIdentity', 'live', 'observed', 'position', 'map', 'hero', 'identity', 'layers', 'eyeLayer', 'project'] },
];
const ALLOW = new Set(); // end state: only budgeted boxing sites; B1-B5 add entries (key, bytes, reason) here as they land
void test('lint contract: the frame path allocates nothing outside the allowance (main is pinned by the ratchet)', () => {
  const files = Object.fromEntries([...new Set(ROOTS.map(r => r.file))].map(file => [file, readFileSync(new URL(DASH + file, import.meta.url), 'utf8')]));
  const { findings, missing, scanned } = scanFrameAllocations({ files, roots: ROOTS });
  assert.deepEqual(missing, [], 'every named function exists (a rename must be followed here)');
  assert.equal(scanned.length, ROOTS.reduce((n, r) => n + r.names.length, 0), 'each name is exactly one function');
  const groups = groupFindings(findings.filter(f => !ALLOW.has(f.key)));
  const bytes = findings.filter(f => !ALLOW.has(f.key)).reduce((sum, f) => sum + f.bytes, 0);
  ratchet('S-L', { counts: groups, bytes });
});
void test('lint contract B2: the number view, its motion and the projection build nothing on a frame but the allowed three', () => scopeContract(new URL(DASH, import.meta.url))); registerB3(test, behavior, new URL(DASH, import.meta.url)); registerB5(test, behavior, new URL(DASH, import.meta.url), engine);

void test('B6: glyph mounting, attack facts and enqueue avoid transient copies', () => scopeB6(new URL(DASH, import.meta.url)));

// ---------- increase ledger (R2): a justified rise needs a recorded reason ----------
const REASON = 'cast bar and shout text are new per-frame drawing, PR #4242';
const clone = value => JSON.parse(JSON.stringify(value));
const fresh = () => {
  const main = { 'S-X': { counts: { 'Array.map': 2, 'ctx.createLinearGradient': 1 }, bytes: 100 } };
  return { mainHead: 'abc', main, ceiling: clone(main), baseline: clone(main), increases: [] };
};
const measured = (counts, bytes = 100) => ({ 'S-X': { counts, bytes } });
const write = (stored, results, ...reason) => planWrite(stored, results, { reason: reason.length ? reason[0] : REASON, date: '2026-11-07' }); // an explicit undefined means no reason
const triples = next => next.increases.map(({ key, from, to }) => [key, from, to]);
void test('increase ledger: a reason needs text, a length and a PR number', () => {
  for (const missing of [undefined, null, 42, {}]) assert.equal(reasonProblem(missing), 'missing');
  for (const empty of ['', '   ', '\t\n']) assert.equal(reasonProblem(empty), 'empty');
  const exact = 'x'.repeat(REASON_MIN - 3) + '#12';
  assert.equal(exact.length, REASON_MIN);
  assert.equal(reasonProblem(exact), null);
  assert.match(reasonProblem('x'.repeat(REASON_MIN - 4) + '#12'), /shorter than/);
  assert.match(reasonProblem('cast bar and shout text added'), /no PR number/);
  assert.match(reasonProblem('cast bar added in sprint 77, number sign missing'), /no PR number/);
  for (const ok of [REASON, 'cast bar and shout text, PR 77', 'cast bar and shout text, pr77', '  cast bar and shout text, PR #5  ']) assert.equal(reasonProblem(ok), null, ok);
  assert.equal(keyOf('S-B.N1', 'Array.map'), 'S-B.N1:Array.map');
});
void test('increase ledger: a rise without a reason is refused, with a reason it is recorded and the next run is green', () => {
  const stored = fresh(), before = clone(stored);
  const rose = measured({ 'Array.map': 3, 'ctx.createLinearGradient': 1 });
  for (const reason of [undefined, '', 'cast bar added', 'cast bar and shout text added']) assert.throws(() => write(stored, rose, reason), /rose 2 -> 3: set ODIN_ALLOC_INCREASE_REASON/, String(reason));
  const next = write(stored, rose);
  assert.deepEqual(stored, before, 'the input is not modified');
  assert.deepEqual(next.increases, [{ key: 'S-X:Array.map', from: 2, to: 3, reason: REASON, date: '2026-11-07' }]);
  assert.equal(next.baseline['S-X'].counts['Array.map'], 3);
  assert.equal(next.ceiling['S-X'].counts['Array.map'], 3, 'the ceiling follows the reasoned rise');
  assert.equal(next.main['S-X'].counts['Array.map'], 2, 'the main measurement stays as it was');
  assert.equal(next.ceiling['S-X'].counts['ctx.createLinearGradient'], 1);
  assert.deepEqual(ledgerProblems(next), []);
  assert.deepEqual(compare(rose['S-X'], next.baseline['S-X'], next.ceiling['S-X']), { rose: [], fell: [] });
  assert.equal(write(next, rose, undefined).increases.length, 1, 'writing the same values again needs and adds nothing');
  assert.equal(write(stored, rose, '  ' + REASON + '  ').increases[0].reason, REASON, 'the reason is stored trimmed');
});
void test('increase ledger: bytes, a new counter and a new case are rises from zero and need a reason too', () => {
  const stored = fresh();
  assert.throws(() => write(stored, measured({ 'Array.map': 2, 'ctx.createLinearGradient': 1 }, 150), 'no'), /S-X:bytes rose 100 -> 150/);
  const bytes = write(stored, measured({ 'Array.map': 2, 'ctx.createLinearGradient': 1 }, 150));
  assert.deepEqual(triples(bytes), [['S-X:bytes', 100, 150]]);
  assert.equal(bytes.ceiling['S-X'].bytes, 150);
  assert.deepEqual(ledgerProblems(bytes), []);

  const counter = measured({ 'Array.map': 2, 'ctx.createLinearGradient': 1, 'Array.filter': 1 });
  assert.throws(() => write(stored, counter, undefined), /S-X:Array.filter rose 0 -> 1/);
  const added = write(stored, counter);
  assert.deepEqual(triples(added), [['S-X:Array.filter', 0, 1]]);
  assert.equal(added.ceiling['S-X'].counts['Array.filter'], 1);
  assert.deepEqual(ledgerProblems(added), []);

  const results = { ...measured({ 'Array.map': 2, 'ctx.createLinearGradient': 1 }), 'S-NEW': { counts: { 'Array.join': 4 }, bytes: 64 } };
  assert.throws(() => write(stored, results, undefined), /S-NEW:/);
  const named = write(stored, results);
  assert.deepEqual(triples(named).sort(), [['S-NEW:Array.join', 0, 4], ['S-NEW:bytes', 0, 64]]);
  assert.deepEqual(named.ceiling['S-NEW'], { counts: { 'Array.join': 4 }, bytes: 64 });
  assert.equal(named.main['S-NEW'], undefined, 'a new case has no main measurement');
  assert.deepEqual(ledgerProblems(named), []);
  assert.deepEqual(compare(results['S-NEW'], named.baseline['S-NEW'], named.ceiling['S-NEW']), { rose: [], fell: [] });
});

void test('increase ledger: a fall needs no reason, the ceiling stays, a rise back up still needs one', () => {
  const stored = fresh();
  const down = write(stored, measured({ 'Array.map': 1, 'ctx.createLinearGradient': 1 }, 80), undefined);
  assert.deepEqual(down.increases, []);
  assert.equal(down.baseline['S-X'].counts['Array.map'], 1);
  assert.equal(down.baseline['S-X'].bytes, 80);
  assert.equal(down.ceiling['S-X'].counts['Array.map'], 2);
  assert.equal(down.ceiling['S-X'].bytes, 100);
  assert.deepEqual(ledgerProblems(down), []);
  const up = measured({ 'Array.map': 2, 'ctx.createLinearGradient': 1 }, 80);
  assert.throws(() => write(down, up, undefined), /S-X:Array.map rose 1 -> 2/);
  const back = write(down, up);
  assert.deepEqual(triples(back), [['S-X:Array.map', 1, 2]]);
  assert.equal(back.ceiling['S-X'].counts['Array.map'], 2, 'a rise inside the ceiling does not move it');
  assert.deepEqual(ledgerProblems(back), []);
  const twice = write(write(stored, measured({ 'Array.map': 3, 'ctx.createLinearGradient': 1 })), measured({ 'Array.map': 5, 'ctx.createLinearGradient': 1 }), REASON + ' again');
  assert.equal(twice.increases.length, 2);
  assert.equal(twice.ceiling['S-X'].counts['Array.map'], 5);
  assert.deepEqual(ledgerProblems(twice), []);
});

void test('increase ledger: every way to lose or fake the reason is red', () => {
  const next = write(fresh(), measured({ 'Array.map': 3, 'ctx.createLinearGradient': 1 }));
  assert.deepEqual(ledgerProblems(next), []);
  const edit = change => { const copy = clone(next); change(copy); return ledgerProblems(copy).join('\n'); };
  assert.match(edit(c => { c.increases[0].reason = ''; }), /increases\[0\] S-X:Array.map: reason empty/);
  assert.match(edit(c => { c.increases[0].reason = '   '; }), /reason empty/);
  assert.match(edit(c => { delete c.increases[0].reason; }), /reason missing/);
  assert.match(edit(c => { c.increases[0].reason = 'because'; }), /reason shorter than/);
  assert.match(edit(c => { c.increases[0].reason = 'a long reason without any number'; }), /reason no PR number/);
  assert.match(edit(c => { c.increases = []; }), /S-X:Array.map: ceiling 3 but the main measurement 2 plus the recorded increases give 2/);
  assert.match(edit(c => { delete c.increases; }), /increases: not an array/);
  assert.match(edit(c => { c.increases = {}; }), /increases: not an array/);
  assert.match(edit(c => { c.increases[0].key = 'S-X:ctx.createLinearGradient'; }), /S-X:Array.map: ceiling 3 but .* give 2/);
  assert.match(edit(c => { c.increases[0].key = 'S-XArray.map'; }), /key is not "<case>:<counter>"/);
  assert.match(edit(c => { delete c.increases[0].key; }), /key is not/);
  assert.match(edit(c => { c.increases[0].to = 2; }), /2 -> 2 is not a rise/);
  assert.match(edit(c => { c.increases[0].from = 4; }), /4 -> 3 is not a rise/);
  assert.match(edit(c => { c.increases[0].from = 1.5; }), /is not a rise/);
  assert.match(edit(c => { c.increases[0].to = '3'; }), /is not a rise/);
  assert.match(edit(c => { c.increases[0].date = '7 Nov 2026'; }), /date is not YYYY-MM-DD/);
  assert.match(edit(c => { delete c.increases[0].date; }), /date is not YYYY-MM-DD/);
  assert.match(edit(c => { c.ceiling['S-X'].counts['Array.map'] = 9; }), /S-X:Array.map: ceiling 9 but .* give 3/);
  assert.match(edit(c => { c.ceiling['S-X'].counts['Array.map'] = 2; }), /S-X:Array.map: ceiling 2 but .* give 3/);
  assert.match(edit(c => { c.ceiling['S-X'].bytes = 101; }), /S-X:bytes: ceiling 101 but the main measurement 100/);
  assert.match(edit(c => { delete c.ceiling['S-X']; }), /S-X: no ceiling recorded/);
  assert.match(edit(c => { c.ceiling['S-Y'] = { counts: { 'Array.map': 1 }, bytes: 0 }; }), /S-Y:Array.map: ceiling 1 but the main measurement 0 plus the recorded increases give 0/);
  assert.match(edit(c => { c.baseline['S-Y'] = { counts: {}, bytes: 0 }; }), /S-Y: no ceiling recorded/);
  assert.match(edit(c => { c.main['S-X'].counts['Array.map'] = 4; }), /S-X:Array.map: ceiling 3 but the main measurement 4 plus the recorded increases give 4/);
  const above = fresh();
  above.baseline['S-X'].counts['Array.map'] = 3;
  above.baseline['S-X'].bytes = 101;
  const { rose } = compare(above.baseline['S-X'], above.baseline['S-X'], above.ceiling['S-X']);
  assert.deepEqual(rose, ['Array.map: baseline 3 is above the ceiling 2', 'bytes: baseline 101 is above the ceiling 100']);
});

void test('increase ledger: baseline file', () => {
  if (INIT || WRITE || TARGET) return; // the first two are about to rewrite it; the end-state run is about the target
  assert.deepEqual(ledgerProblems(stored), [], 'every raised ceiling has a reasoned increase');
  assert.deepEqual(Object.keys(stored.ceiling).sort(), Object.keys(stored.baseline).sort(), 'every case has a ceiling');
});

void test('increase ledger: the write flow through the public entry (env vars, then the next run)', { timeout: 180000 }, t => {
  if (INIT || WRITE || TARGET) return;
  const dir = mkdtempSync(join(tmpdir(), 'odin-alloc-'));
  t.after(() => rmSync(dir, { recursive: true, force: true }));
  const file = join(dir, 'baseline.json'), self = fileURLToPath(import.meta.url);
  const env = { ...process.env, ODIN_ALLOC_BASELINE: file };
  for (const name of ['NODE_TEST_CONTEXT', 'ODIN_ALLOC_WRITE', 'ODIN_ALLOC_INIT', 'ODIN_ALLOC_TARGET', 'ODIN_ALLOC_INCREASE_REASON', 'ODIN_ALLOC_DATE']) delete env[name];
  const child = extra => {
    const result = spawnSync(process.execPath, ['--test', '--test-reporter=spec', '--test-name-pattern', '^eye alloc idle open steady frame$', '--test-name-pattern', '^increase ledger: baseline file$', self],
      { env: { ...env, ...extra }, encoding: 'utf8', windowsHide: true, timeout: 120000 });
    return { status: result.status, output: result.stdout + result.stderr };
  };
  const lowered = clone(stored), N = stored.baseline['S-A'].counts['Array.iterator']; // the measured value, whatever the batch before lowered it to
  for (const part of [lowered.main, lowered.ceiling, lowered.baseline]) part['S-A'].counts['Array.iterator'] = N - 1; // the measured N is now a rise over N - 1
  const put = value => writeFileSync(file, JSON.stringify(value, null, 2) + '\n');
  const text = () => readFileSync(file, 'utf8');
  put(lowered);
  const untouched = text();

  const red = child({});
  assert.equal(red.status, 1, red.output);
  assert.match(red.output, new RegExp(`Array\\.iterator: ${N} > baseline ${N - 1}`));
  assert.match(red.output, /ODIN_ALLOC_INCREASE_REASON/);
  const noWrite = child({ ODIN_ALLOC_INCREASE_REASON: REASON });
  assert.equal(noWrite.status, 1, 'a reason without ODIN_ALLOC_WRITE=1 writes nothing and stays red');
  assert.equal(text(), untouched);
  for (const reason of [undefined, '', 'later', 'cast bar and shout text added']) {
    const refused = child({ ODIN_ALLOC_WRITE: '1', ...(reason === undefined ? {} : { ODIN_ALLOC_INCREASE_REASON: reason }) });
    assert.equal(refused.status, 1, String(reason) + '\n' + refused.output);
    assert.match(refused.output, /ODIN_ALLOC_INCREASE_REASON/);
    assert.equal(text(), untouched, 'a refused write leaves the file as it was');
  }

  const written = child({ ODIN_ALLOC_WRITE: '1', ODIN_ALLOC_INCREASE_REASON: REASON, ODIN_ALLOC_DATE: '2026-11-07' });
  assert.equal(written.status, 0, written.output);
  const after = JSON.parse(text());
  assert.deepEqual(after.increases.slice(stored.increases.length), [{ key: 'S-A:Array.iterator', from: N - 1, to: N, reason: REASON, date: '2026-11-07' }], 'the rise is appended after the entries the real baseline already holds');
  assert.equal(after.baseline['S-A'].counts['Array.iterator'], N);
  assert.equal(after.ceiling['S-A'].counts['Array.iterator'], N);
  assert.equal(after.main['S-A'].counts['Array.iterator'], N - 1);
  const green = child({});
  assert.equal(green.status, 0, green.output);
  const again = child({ ODIN_ALLOC_WRITE: '1', ODIN_ALLOC_INCREASE_REASON: REASON + ' second', ODIN_ALLOC_DATE: '2026-11-08' });
  assert.equal(again.status, 0, again.output);
  assert.equal(JSON.parse(text()).increases.length, stored.increases.length + 1, 'nothing rose, so no second entry');

  const lost = clone(after);
  lost.increases.at(-1).reason = '';
  put(lost);
  const noReason = child({});
  assert.equal(noReason.status, 1, 'the reason was deleted');
  assert.match(noReason.output, /reason empty/);
  lost.increases.pop();
  put(lost);
  const noEntry = child({});
  assert.equal(noEntry.status, 1, 'the whole entry was deleted');
  assert.match(noEntry.output, new RegExp(`ceiling ${N} but the main measurement ${N - 1}`));
});

void test('increase ledger: compare names every counter that rose or fell, bytes included', () => {
  const ceiling = { counts: { a: 5, b: 5, c: 5 }, bytes: 500 }, base = { counts: { a: 3, b: 3, c: 3 }, bytes: 300 };
  assert.deepEqual(compare({ counts: { a: 3, b: 3, c: 3 }, bytes: 300 }, base, ceiling), { rose: [], fell: [] });
  assert.deepEqual(compare({ counts: { a: 4, b: 3, c: 2 }, bytes: 300 }, base, ceiling), { rose: ['a: 4 > baseline 3'], fell: ['c: 2 < baseline 3'] });
  assert.deepEqual(compare({ counts: { a: 3, b: 3, c: 3 }, bytes: 301 }, base, ceiling), { rose: ['bytes: 301 > baseline 300'], fell: [] });
  assert.deepEqual(compare({ counts: { a: 3, b: 3, c: 3 }, bytes: 299 }, base, ceiling), { rose: [], fell: ['bytes: 299 < baseline 300'] });
  assert.deepEqual(compare({ counts: { a: 3, b: 3 }, bytes: 300 }, base, ceiling), { rose: [], fell: ['c: 0 < baseline 3'] }, 'a counter that vanished is a fall');
  assert.deepEqual(compare({ counts: { a: 3, b: 3, c: 3, d: 1 }, bytes: 300 }, base, ceiling), { rose: ['d: 1 > baseline 0'], fell: [] }, 'a counter that appeared is a rise');
  assert.deepEqual(compare({ counts: { a: 3 }, bytes: 300 }, { counts: { a: 3, e: 2 }, bytes: 300 }, ceiling).rose, ['e: baseline 2 is above the ceiling 0']);
});

void test('increase ledger: the ceiling survives a later fall and a file written before the ledger existed', () => {
  const stored = fresh();
  const raised = write(stored, measured({ 'Array.map': 3, 'ctx.createLinearGradient': 1 }));
  const lowered = write(raised, measured({ 'Array.map': 2, 'ctx.createLinearGradient': 1 }), undefined);
  assert.equal(lowered.ceiling['S-X'].counts['Array.map'], 3, 'the ceiling follows the earlier reasoned rise, not the main measurement');
  assert.equal(lowered.increases.length, 1);
  assert.deepEqual(ledgerProblems(lowered), []);
  const legacy = fresh();
  delete legacy.ceiling;
  delete legacy.increases;
  const migrated = write(legacy, measured({ 'Array.map': 2, 'ctx.createLinearGradient': 1 }), undefined);
  assert.deepEqual(migrated.ceiling, legacy.main, 'the ceiling starts at the main measurement');
  assert.deepEqual(migrated.increases, []);
  assert.deepEqual(ledgerProblems(migrated), []);
  assert.notEqual(migrated.ceiling['S-X'], legacy.main['S-X'], 'the ceiling is a copy, not the main object');
});
