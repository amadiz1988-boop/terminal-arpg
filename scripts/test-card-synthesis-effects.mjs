import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
import {resolve} from 'node:path';
import {createHash} from 'node:crypto';
import {selectBBEffects, EffectTimeline, BB_LOOP, BB_END, BBCardEffects, cardExitCrossed, stretchEndRay, primeCardSynthesisSound} from '../ops/ro-stack/dashboard/card-synthesis-effects.mjs';

let checks = 0;
const test = async (name, fn) => { await fn(); checks++; console.log('PASS', name); };
await test('119-frame loop repeats; 31-frame ending finishes after its final frame interval', () => {
  const loop = new EffectTimeline({frames: 119, loop: true});
  for (let ms = 0; ms <= 8000; ms += 10) { const frame = loop.advance(ms); assert.equal(frame, Math.floor(ms * 30 / 1000) % 119); assert.equal(loop.finished, false); }
  const end = new EffectTimeline({frames: 31, loop: false});
  for (let ms = 0; ms <= 1030; ms += 10) { end.advance(ms); assert.equal(end.finished, false); }
  assert.equal(end.advance(1040), 30); assert.equal(end.finished, true);
});
await test('background suspension cannot skip the entire ending', () => {
  const end = new EffectTimeline({frames: 31, loop: false});
  assert.equal(end.advance(10000), 3); assert.equal(end.finished, false);
});
await test('each lane lands once; shared audio stops when the final reel stops', async () => {
  const fx = Object.create(BBCardEffects.prototype); let stops = 0;
  fx.data = {effects: [{name: BB_LOOP, loop: true}, {name: BB_END, frames: 31, loop: false}]};
  fx.lanes = [0, 1].map(() => ({timeline: new EffectTimeline(fx.data.effects[0])}));
  fx.stopSound = () => { stops++; };
  fx.playEnding = () => Promise.resolve();
  const a = fx.land(0, {}); assert.equal(stops, 0); assert.equal(fx.land(0, {}), a);
  const b = fx.land(1, {}); assert.equal(stops, 1); assert.equal(fx.land(1, {}), b);
  for (const lane of fx.lanes) lane.resolve(); await Promise.all([a, b]);
});
await test('sound fires as a card leaves the frame, before the half-card point; reverse and pause are bounded', () => {
  const sample = offset => ({offset, step: 92, clearance: 4});
  const crossed = (a, b) => cardExitCrossed(sample(a), sample(b));
  assert.equal(crossed(0, 3), false); assert.equal(crossed(3, 5), true);
  assert.equal(crossed(5, 46), false); assert.equal(crossed(46, 92), false);
  assert.equal(crossed(95, 97), true); assert.equal(crossed(97, 97), false);
  assert.equal(crossed(97, 95), false); assert.equal(crossed(92, 87), true);
  assert.equal(crossed(87, 80), false); assert.equal(crossed(0, -5), true);
});
await test('reel uses original-speed one-shots; ending plays once and gates completion', async () => {
  const original = globalThis.Audio, created = [];
  globalThis.Audio = class {
    constructor(src) { this.src = src; this.dataset = {}; this.playbackRate = 1; this.paused = true; this.calls = []; created.push(this); }
    play() { this.calls.push('play'); this.paused = false; return Promise.resolve(); }
    pause() { this.calls.push('pause'); this.paused = true; }
  };
  try {
    primeCardSynthesisSound(); for (let i = 0; i < 8; i++) await Promise.resolve();
    assert.ok(created[0].src.endsWith('EFF32-high-kept-650Hz.wav'));
    assert.equal(created[0].playbackRate, 1); assert.equal(created[0].loop, false); assert.equal(created[1].playbackRate, 1);
    const fx = Object.create(BBCardEffects.prototype); fx.host = {append() {}}; fx.onAudioBlocked = () => assert.fail('unexpected block');
    fx.lanes = [{timeline: {effect: {loop: true}}}];
    created[0].calls = [];
    for (let i = 0; i < 8; i++) fx.playSound();
    await Promise.resolve(); assert.equal(created[0].paused, false);
    assert.equal(created.length, 2); // one reel player and one ending player, never one per lane
    assert.deepEqual(created[0].calls, Array.from({length: 8}, () => ['pause', 'play']).flat());
    await new Promise(resolve => setTimeout(resolve, 150));
    assert.equal(created[0].paused, false); // no fixed tail cutoff
    assert.equal(created[1].paused, true); // no other sample while the reel runs
    fx.stopSound();
    const finished = fx.playEnding(); let done = false; finished.then(() => { done = true; });
    await Promise.resolve(); assert.equal(done, false); assert.equal(created[1].paused, false);
    assert.equal(created[1].src.endsWith('EFF33.MP3'), true); assert.equal(created[1].loop, undefined);
    created[1].onended(); await finished; assert.equal(done, true);
  } finally { globalThis.Audio = original; }
});
const root = process.env.BB_CARD_SYNTHESIS_ROOT;
if (!root) throw Error('Set BB_CARD_SYNTHESIS_ROOT to the authorized private extracted asset directory');
await test('exact extracted payload selects original geometry and only the three required textures', () => {
  const bytes = readFileSync(resolve(root, 'assets.json'));
  assert.equal(createHash('sha256').update(bytes).digest('hex'), '2c40359157707fbfbba8599e534c77326f2e2fcc3915086406ed0448f16c8170');
  const original = JSON.parse(bytes), selected = selectBBEffects(original);
  assert.deepEqual(selected.effects.map(e => e.name), [BB_LOOP, BB_END]);
  assert.deepEqual(Object.values(selected.textures).map(t => t.url).sort(), ['textures/BEAR_BALL_A_COLOR.png', 'textures/BLACK_BLACK.png', 'textures/CHEETAH_CAST_COLOR.png']);
  for (const [id, resource] of Object.entries(selected.resources)) assert.equal(resource, original.resources[id]);
  for (const id of Object.values(selected.effects[1].references.ApKeyVertex)) {
    const vertices = selected.resources[id].values;
    const frame = vertices.filter(p => p[5] >= 0.49), rays = vertices.filter(p => p[5] < 0.49);
    assert.equal(frame.length, 288); assert.equal(rays.length, 72);
    for (const p of frame) assert.equal(stretchEndRay(p), p);
    for (const p of rays) {
      const out = stretchEndRay(p); assert.deepEqual(out.slice(2), p.slice(2));
      assert.ok(Math.abs(out[0]) >= Math.abs(p[0]) && Math.abs(out[1]) >= Math.abs(p[1]));
    }
  }
  for (const e of selected.effects) for (let mesh = 0; mesh < e.meshes; mesh++) {
    const indices = selected.resources[e.references.ApKeyIndex[mesh]].values;
    for (let frame = 0; frame < e.frames; frame++) {
      const vertices = selected.resources[e.references.ApKeyVertex[frame * e.meshes + mesh]].values;
      assert.ok(indices.every(i => Number.isInteger(i) && i >= 0 && i < vertices.length));
    }
  }
  assert.equal(createHash('sha256').update(readFileSync(resolve(root, 'audio/EFF32.MP3'))).digest('hex'), 'be0b763c4967f8071b91cb566159bea9a82f6f96d50a1dfa31771d4da646e6f4');
});
console.log(`CARD_SYNTHESIS_EFFECTS PASS checks=${checks}`);
