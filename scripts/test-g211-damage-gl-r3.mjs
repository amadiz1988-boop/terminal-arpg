// G8L-211 Odin Eye Q3, review round 3 (REVIEW.md MAJOR-1/2, MINOR-1): the layer watch, power-of-two texture sizes, the composing canvas's wipe,
// stats, and a frame asking track (not project) for where its entity is. Same public view and counting doubles as test-g211-damage-gl.mjs.
import assert from 'node:assert/strict';
import test from 'node:test';
import { createDamageFxView } from '../ops/ro-stack/dashboard/damage-fx-view.mjs';
import { eyeNumberNodes, numberHost } from './lib/damage-gl-double.mjs';

const near = (actual, expected, label = '', tolerance = 1e-3) => assert.ok(Math.abs(actual - expected) <= tolerance, `${label}: ${actual} != ${expected}`);
const hit = (patch = {}) => ({ kind: 'hit', t: 1000, entity: 2, damage: 123, eventId: 'fixture:1', segment: 0,
  facts: { s: 1, t: 2, sk: 'pc', tk: 'mob', ty: 0, skl: 0 }, ...patch });

// The public view over a counting WebGL2 / 2D / <img> host. Files decode only when the test settles them.
function scene({ webgl = true, flags = { log: false, eye: true }, anchor = () => ({ x: 100, y: 200 }), track = null, dpr = 1 } = {}) {
  const host = numberHost({ webgl }), eye = host.element('div'), log = host.element('div'), frames = [], state = { flags, anchor, time: 1000, projected: [], tracked: [], layer: eye };
  host.document.defaultView.devicePixelRatio = dpr;
  const view = createDamageFxView({ document: host.document, now: () => state.time, requestFrame: callback => frames.push(callback),
    logLayer: () => log, eyeLayer: () => state.layer, layers: () => state.flags, observeResize: host.observeResize,
    project: (entity, position) => { state.projected.push([entity, position]); return state.anchor(entity, position); },
    track: track && (target => { state.tracked.push(target); return track(target); }) });
  return { host, gpu: host.gpu, view, eye, log, frames, state, numbers: () => eyeNumberNodes(view, host.gpu),
    open() { view.prepareEye(); host.settle(); }, // an open eye whose files have all decoded
    at(t) { state.time = t; for (const callback of frames.splice(0)) callback(t); } };
}

// ---- Q3 R3 review: MAJOR-1 (layer watch), MINOR-1 (texture sizes, clearRect, stats), MAJOR-2 (frames ask track, not project) -------
const title = (entity, damage, extra = {}) => ({ kind: 'combo', entity, damage, final: true, t: 1000, ...extra });
test('Q3 R3 a title replaced while other numbers live keeps the layer watched, so a later resize still reaches the canvas (Damage.js:566-571)', () => {
  const s = scene(); s.open();
  s.view.onCue(hit({ entity: 1 })); s.view.onCue(title(5, 50));
  assert.equal(s.host.observers.size, 1, 'one watch on the layer');
  s.view.onCue(title(5, 101, { t: 1100 })); // replaces entity 5's title; entity 1's number is alive
  assert.deepEqual(s.numbers().map(node => node.dataset.damageText), ['123', '101']);
  assert.equal(s.host.observers.size, 1, 'the watch stays while numbers are alive');
  s.host.resize(s.eye, 500, 300);
  assert.equal(s.host.glCanvas.width, 500, 'the canvas follows the resized layer');
  // Only the number that is left: its replacement keeps the watch, and the last number's end stops it once.
  const lone = scene(); lone.open();
  lone.view.onCue(title(5, 50)); lone.view.onCue(title(5, 60, { t: 1100 }));
  assert.equal(lone.host.observers.size, 1, 'a title replaced by its own replacement: watched once, not twice');
  lone.view.clear();
  assert.equal(lone.host.observers.size, 0, 'cleared: the watch is stopped');
});

test('Q3 R3 texture sizes at the powers of two: a width that is exactly 8, 16 or 32 is not rounded up (Utils/WebGL.js:176 toPowerOfTwo)', () => {
  const s = scene(); s.open();
  // 1 = 6 + 2 = 8 x 11; 11 = 16 x 11; 551 = 10 + 2 + 10 + 2 + 6 + 2 = 32 x 13. Heights 11 and 13 round to 16.
  for (const [damage, size] of [[1, [8, 16]], [11, [16, 16]], [551, [32, 16]]]) {
    s.view.clear(); s.view.onCue(hit({ eventId: `p${damage}`, damage })); s.at(1000);
    assert.deepEqual([s.gpu.frame()[0].canvas.width, s.gpu.frame()[0].canvas.height], size, `damage ${damage}`);
  }
  // Text standing in for a frame: its measured width + 2 is the canvas width, which is 32 when the text is 30 wide, 64 at 62, 128 at 126, 16 at 14.
  for (const [width, expected] of [[14, 16], [30, 32], [62, 64], [126, 128], [14.2, 32], [127, 256]]) {
    const t = scene(); t.open(); t.host.measureWidth = () => width;
    t.view.onCue({ kind: 'lucky', t: 1000, entity: 2 }); t.at(1000);
    assert.deepEqual([t.gpu.frame()[0].canvas.width, t.gpu.frame()[0].canvas.height], [expected, 32], `text ${width} wide`);
  }
});

test('Q3 R3 the composing canvas is wiped from its origin over its whole size: what the last texture drew never shows in the next (Damage.js:446-451)', () => {
  const s = scene(); s.view.prepareEye(); s.host.settle({ sizes: { 'number-1.png': [6, 16] } }); // 6 + 2 = 8 x 16: a digit at (0, 0), touching both edges
  s.view.onCue(hit({ eventId: 'a', damage: 1 })); s.view.onCue(hit({ eventId: 'b', damage: 1 })); s.view.onCue(hit({ eventId: 'c', damage: 1 })); s.at(1000);
  const draws = paint => paint.canvas.draws.map(d => [d.file, d.x, d.y]);
  assert.deepEqual(s.gpu.frame().map(draws), Array(3).fill([['number-1.png', 0, 0]]), 'each texture holds its own digit only');
  // A text frame after a digit canvas of the same size: the text is drawn on a wiped canvas, not over the digit.
  const t = scene(); t.view.prepareEye(); t.host.settle({ sizes: { 'number-1.png': [14, 32] } }); // 16 x 32, the LUCKY canvas's size when 14 wide
  t.host.measureWidth = () => 14;
  t.view.onCue(hit({ eventId: 'd', damage: 1 })); t.view.onCue({ kind: 'lucky', t: 1000, entity: 2 }); t.at(1000);
  assert.deepEqual(t.gpu.frame().map(paint => paint.canvas.draws.map(d => d.file ?? d.text)), [['number-1.png'], ['LUCKY']]);
});

test('Q3 R3 stats says which numbers are built: one waiting for its files is not, and the field is a boolean', () => {
  const s = scene(); s.view.prepareEye(); // the files have not decoded
  s.view.onCue(hit({ damage: 77 }));
  assert.deepEqual(s.view.eyeStats().numbers.map(number => number.built), [false]);
  s.host.settle();
  assert.deepEqual(s.view.eyeStats().numbers.map(number => number.built), [true]);
});

test('Q3 R3 a frame asks track, which is zero-allocation in the eye; project is asked once per number, when it spawns (Damage.js:346 vs render)', () => {
  const where = { x: 100, y: 200 }, held = { id: 'hold' }, gone = new Set();
  const s = scene({ anchor: entity => entity === 2 ? { x: 100, y: 200, held } : null,
    track: target => gone.has(target) ? null : target === 2 || target === held ? where : null });
  s.open();
  for (let n = 0; n < 5; n++) s.view.onCue(hit({ eventId: `n${n}` }));
  assert.equal(s.state.projected.length, 5, 'one projection per number, at its spawn');
  s.state.projected.length = 0;
  for (let frame = 0; frame < 20; frame++) s.at(1000 + frame * 16);
  assert.equal(s.state.projected.length, 0, 'no frame asks project');
  assert.equal(s.state.tracked.length, 5 * 20, 'every frame asks track once per drawn number');
  assert.ok(s.state.tracked.every(target => target === 2));
  assert.equal(s.gpu.frame().length, 5);
  // The entity leaves the live list: the kept position (held) answers, as Damage.js:346 keeps the entity itself.
  s.state.tracked.length = 0; gone.add(2); where.x = 300;
  s.at(1500);
  assert.deepEqual([...new Set(s.state.tracked)], [2, held], 'the entity first, the kept position when it answers nothing');
  near(s.gpu.frame()[0].x, 300 + 46.6667, 'drawn at the kept place', .01);
  gone.add(held); s.at(1520);
  assert.deepEqual([s.gpu.frame().length, s.view.size()], [0, 5], 'neither answers: not drawn, not removed');
  // A host without track is asked through project every frame, as before.
  const plain = scene(); plain.open(); plain.view.onCue(hit());
  plain.state.projected.length = 0; plain.at(1000); plain.at(1016);
  assert.equal(plain.state.projected.length, 2);
  assert.ok(plain.state.projected.every(([entity, position]) => entity === 2 && position.length === 3 && position.every(v => v === 0)));
});

test('Q3 R3 a number is dropped at the moment its own time is reached, even when that time is not finite (Damage.js:553-557 compares ticks with >=)', () => {
  const s = scene(); s.open();
  s.view.onCue(hit({ t: Infinity, eventId: 'inf' }));
  assert.equal(s.view.size(), 1);
  s.at(Infinity);
  assert.equal(s.view.size(), 0, 'its time came: Infinity >= Infinity');
  assert.equal(s.gpu.liveTextures(), 3, 'only the three msg frames are left');
});
