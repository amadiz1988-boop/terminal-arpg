// G8L-211 S16-B performance gate by simulation (DECISIONS 11/06: counters, not a local rAF tdur). A = 20 monsters with no state,
// B = the same 20 with 5 of them under a lasting state colour (poison). Phases: the opening frames, the steady state, the close.
// Per frame it counts: calls into the state layer (stateCues runs, presents, eye calls), draw calls on the scene context, allocations
// (canvases made, and every builtin allocation the shared meter sees, scripts/lib/odin-eye-alloc-meter.mjs) and DOM reads (a counting document).
// Public entries only: rift-core createTimeline, createSightStates, createOdinSightView, the mounted eye with a fake rAF.
import assert from 'node:assert/strict';
import test from 'node:test';
import '../ops/ro-stack/dashboard/archive/self-written/odin-ground.js';
import { createTimeline } from '../ops/ro-stack/dashboard/rift-viewer/rift-core.js';
import { createSightStates } from '../ops/ro-stack/dashboard/odin-sight-states.mjs';
import { createOdinSightView } from '../ops/ro-stack/dashboard/archive/self-written/odin-sight-view.mjs';
import { createAllocMeter } from './lib/odin-eye-alloc-meter.mjs';
import { mountFx } from './lib/odin-fx-fixture.mjs';

const POISON = globalThis.roOdinStateTables.health.bits.POISON;
const STEADY_FRAMES = 120; // two seconds at 60 fps: every stand frame of the atlas comes round several times
const STAND = [[0, 0, 40, 40, 20, 40], [40, 0, 40, 40, 20, 40]];
const atlas = { actions: Object.fromEntries(['stand', 'move', 'attack', 'hurt', 'die'].map(name => [name, { rects: Array(8).fill(STAND), delayMs: Array(8).fill(100) }])) };

function scenario(tinted) {
  const counts = { makeCanvas: 0, sceneDraws: 0, spriteDraws: 0, scratchDraws: 0, presents: 0, eyeCalls: 0, domReads: 0 };
  const scratch = () => ({ save() {}, restore() {}, beginPath() {}, ellipse() {}, arc() {}, fill() {}, stroke() {}, fillRect() { counts.scratchDraws++; }, drawImage() { counts.scratchDraws++; } });
  const makeCanvas = (width, height) => { counts.makeCanvas++; const g = scratch(); return { width, height, getContext: () => g }; };
  const ctx = { globalAlpha: 1, imageSmoothingEnabled: true, save() {}, restore() {}, drawImage() { counts.sceneDraws++; counts.spriteDraws++; }, fillRect() { counts.sceneDraws++; } };
  const view = createOdinSightView({ monsterOf: () => atlas, imageOf: () => atlas, makeCanvas });
  const eye = { fxEra: () => 0, effect() { counts.eyeCalls++; return 1; }, stop() { counts.eyeCalls++; return 1; }, sound() { counts.eyeCalls++; } };
  const states = createSightStates({ selfLv: () => 50 });
  const tl = createTimeline({ delayMs: 0, states });
  const at = 1000, unit = (id, kd) => ({ e: 'in', at, id, kd, cls: kd === 'mob' ? 1002 : 0, x: 100 + (id % 9), y: 100 + (id % 4), dir: 2, st: 0, spd: 150, opt: 0, lv: 7, src: 'sight' });
  const stage = { pxPerCell: 17.5, feet: 18, paintHero() {}, heroShadow: false };
  tl.ingest({ v: 1, t: 'sight', cid: 9, aid: 3, epoch: 'e', k: 'base', ss: 0, ts: at, map: 'prt_fild08', self: unit(10, 'pc') }, at);
  const ev = Array.from({ length: 20 }, (_, n) => unit(20 + n, 'mob'));
  if (tinted) for (let n = 0; n < 5; n++) ev.push({ e: 'opt', at, id: 20 + n, body: 0, health: POISON, effect: 0 });
  tl.ingest({ v: 1, t: 'sight', cid: 9, aid: 3, epoch: 'e', k: 'ev', ss: 1, ts: at, ev }, at);
  // One eye frame as the shell runs it: the lane's tick (due, view, present), then the scene paints that view.
  const frame = t => { tl.due(t); const v = tl.view(t); counts.presents++; states.present(eye, t, v); view.draw(ctx, t, v, stage); };
  return { counts, frame, states, view, release: () => { states.release(eye); view.close(); } };
}
const delta = (after, before) => Object.fromEntries(Object.keys(after).map(key => [key, after[key] - before[key]]));

test('state colour costs no per-frame work: A (20, no state) vs B (20, 5 poisoned) by phase', () => {
  const meter = createAllocMeter();
  const reads = { n: 0 };
  const realDocument = Object.getOwnPropertyDescriptor(globalThis, 'document');
  globalThis.document = new Proxy({}, { get() { reads.n++; return undefined; } });
  meter.install();
  const report = {};
  try {
    for (const [name, tinted] of [['A', false], ['B', true]]) {
      const s = scenario(tinted);
      // opening: the first two frames (the lane applies the entries, the scene meets each stand frame once)
      let before = { ...s.counts }, applied = s.states.diagnostics().applied;
      meter.reset(); reads.n = 0;
      meter.guard(() => { s.frame(1000); s.frame(1100); });
      const opening = { ...delta(s.counts, before), stateRuns: s.states.diagnostics().applied - applied, domReads: reads.n, builtinAllocs: meter.snapshot() };
      // steady
      before = { ...s.counts }; applied = s.states.diagnostics().applied;
      meter.reset(); reads.n = 0;
      meter.guard(() => { for (let n = 0; n < STEADY_FRAMES; n++) s.frame(1200 + n * 16); });
      const steady = { ...delta(s.counts, before), stateRuns: s.states.diagnostics().applied - applied, domReads: reads.n, builtinAllocs: meter.snapshot() };
      // close: the link drops the lane, the scene closes; the shell stops calling (the eye-level case below shows the rAF stops)
      before = { ...s.counts };
      meter.reset();
      meter.guard(() => s.release());
      const closing = { ...delta(s.counts, before), builtinAllocs: meter.snapshot() };
      report[name] = { opening, steady, closing };
    }
  } finally {
    meter.restore();
    if (realDocument) Object.defineProperty(globalThis, 'document', realDocument); else delete globalThis.document;
  }
  console.log(`PERF-SIM ${JSON.stringify(report)}`);
  const { A, B } = report;
  // opening: B builds one tinted canvas per (stand frame, colour) the five share: 2; A none. The data layer runs once per event: self + 20 entries,
  // the own level once (Main.js:334), and B's 5 opt; B's 5 poisonings each play _poison.wav (EntityState.js:334), the only eye calls.
  assert.equal(A.opening.stateRuns, 22); assert.equal(B.opening.stateRuns, 27);
  assert.equal(A.opening.eyeCalls, 0); assert.equal(B.opening.eyeCalls, 5);
  assert.equal(A.opening.makeCanvas, 1, 'A: the shadow texture only'); assert.equal(B.opening.makeCanvas, 3, 'B: shadow + 2 tinted stand frames');
  assert.equal(B.opening.scratchDraws, 6, 'each tinted frame: draw, multiply fill, mask draw');
  assert.equal(B.opening.sceneDraws, A.opening.sceneDraws, 'the same draw calls on the scene: a tinted body is still one drawImage');
  // steady: per frame 20 shadows + 20 bodies, in both; nothing else
  for (const run of [A, B]) {
    assert.equal(run.steady.presents, STEADY_FRAMES, 'one present per frame');
    assert.equal(run.steady.sceneDraws, 40 * STEADY_FRAMES, '40 drawImage per frame');
    assert.equal(run.steady.stateRuns, 0, 'no state work without an event');
    assert.equal(run.steady.eyeCalls, 0);
    assert.equal(run.steady.makeCanvas, 0, 'no canvas made');
    assert.equal(run.steady.scratchDraws, 0, 'no tint rebuilt');
    assert.equal(run.steady.domReads, 0, 'no DOM read');
  }
  assert.deepEqual(B.steady.builtinAllocs, A.steady.builtinAllocs, 'state colour adds no builtin allocation per frame');
  assert.equal(A.opening.domReads + B.opening.domReads, 0);
  // close: releasing reads and builds nothing
  for (const run of [A, B]) { assert.equal(run.closing.makeCanvas, 0); assert.equal(run.closing.sceneDraws, 0); assert.equal(run.closing.eyeCalls, 0, 'no held effect in A / B'); }
});

test('closed eye: zero per-frame work, measured on the mounted eye with the lane in its frame (A and B alike)', () => {
  for (const tinted of [false, true]) {
    const eyeModule = globalThis.roOdinEye;
    let h, s = null, opened = 0;
    globalThis.roOdinEye = { ...eyeModule, mount: options => eyeModule.mount({ ...options,
      onIntent: on => { if (on) { s = scenario(tinted); opened++; } else { s?.release(); s = null; } },
      sightFrame: t => s?.frame(t), sightActive: () => s !== null }) };
    try { h = mountFx({ open: false }); } finally { globalThis.roOdinEye = eyeModule; }
    try {
      h.eye.open(false);
      for (let n = 0; n < 10; n++) h.step(16);
      const open = { ...s.counts };
      assert.ok(open.presents >= 10 && open.sceneDraws >= 400, 'open: the lane and the scene run every frame');
      const kept = s;
      h.eye.close();
      for (let n = 0; n < 70; n++) h.step(16); // past the 0.9 s close
      assert.equal(h.eye.state().running, false);
      const closed = { ...kept.counts }, frames = h.eye.state().frames;
      for (let n = 0; n < 60; n++) h.step(16);
      assert.deepEqual(kept.counts, closed, `${tinted ? 'B' : 'A'}: nothing runs once closed`);
      assert.equal(h.eye.state().frames, frames, 'no eye frame');
      assert.equal(h.frames.size, 0, 'no rAF pending');
      assert.equal(opened, 1);
    } finally { h.cleanup(); }
  }
});
