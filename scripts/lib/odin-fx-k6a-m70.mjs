// M70 probe for the K6a mutants marked equivalent: drives only public entries (roOdinFxSprite.decode / fade / pulse / draw through the engine,
// roOdinFxGl.create().draw, roOdinFxEngine.create().spawn / update) on missing, null, undefined, 0, '', false and prototype-key inputs and on the
// boundary files each equivalence argument names, and prints one JSON line per case. The mutation runner runs it with and without the mutant
// and keeps both outputs in the log; any differing line is a counter-example and the mutant is not equivalent.
import { createHash } from 'node:crypto';
import { countingGl, mountEngine, realData, settled } from './odin-fx-k6a-host.mjs';
import { actBytes, sampleSprite, sprBytes } from './odin-fx-k6a-files.mjs';

const SPRITE = globalThis.roOdinFxSprite;
const out = [];
const digest = value => createHash('sha256').update(value).digest('hex').slice(0, 16);
const run = (label, fn) => {
  let result;
  try { result = fn(); } catch (error) { result = { throws: `${error?.constructor?.name}: ${error?.message}` }; }
  out.push(`${label} => ${JSON.stringify(result)}`);
};
const view = d => ({ width: d.width, height: d.height, rgba: digest(d.rgba), frames: d.frames.map(f => [f.w, f.h, +f.u0.toFixed(6), +f.v0.toFixed(6), +f.u1.toFixed(6), +f.v1.toFixed(6)]), rgbaBase: d.rgbaBase });
const one = (width, height, index = 1) => ({ width, height, pixels: new Array(width * height).fill(index) });
const act = actBytes({ version: 2.0, actions: [{ animations: [[{ x: 0, y: 0, index: 0, mirror: false }]] }] });
const VALUES = { missing: undefined, null: null, undefined, zero: 0, empty: '', false: false };

// decode: empty and 1 px frames, the atlas edges, and bad arguments.
for (const [label, frames] of [['0x0', [one(0, 0)]], ['0x5', [one(0, 5)]], ['5x0', [one(5, 0)]], ['1x1+0x0', [one(1, 1), one(0, 0)]], ['2049 wide', [one(2049, 1)]],
  ['4094 wide', [one(4094, 1)]], ['4095 wide', [one(4095, 1)]], ['1x4000', [one(1, 4000)]], ['2x2050', [one(2, 2050), one(2, 2050)]], ['tall shelf', Array.from({ length: 40 }, () => one(64, 200))]]) {
  run(`decode ${label}`, () => view(SPRITE.decode(sprBytes({ version: 2.0, indexed: frames }), act)));
}
for (const [name, value] of Object.entries(VALUES)) {
  run(`decode spr=${name}`, () => view(SPRITE.decode(value, act)));
  run(`decode act=${name}`, () => view(SPRITE.decode(sprBytes({ version: 2.0, indexed: [one(1, 1)] }), value)));
}
run('decode proto-key object', () => view(SPRITE.decode(Object.create({ length: 4 }), act)));

// fade: every kind of missing fadeInMs, ages from the start on (the engine never asks before it).
const fadeRows = { ...Object.fromEntries(Object.entries(VALUES).map(([k, v]) => [k, k === 'missing' ? {} : { fadeInMs: v }])), negative: { fadeInMs: -5 }, set: { fadeInMs: 100 },
  proto: Object.create({ fadeInMs: 100 }), protoZero: Object.create({ fadeInMs: 0 }), outProto: Object.create({ fadeOutStartMs: 200 }) };
for (const [name, d] of Object.entries(fadeRows)) for (const age of [0, 1, 50, 99, 100, 101, 1000]) run(`fade ${name} age=${age}`, () => SPRITE.fade(d, age, 1000));
for (const name of Object.keys(VALUES)) run(`fade d=${name}`, () => SPRITE.fade(VALUES[name], 10, 100));

// draw through the engine: an SPR row whose clock runs, stops, steps back and on.
const FOLDER = 'data/sprite/이팩트/', SAMPLE = sampleSprite(9);
const data = (rows, assets = {}) => ({ ...realData, effects: { ...realData.effects, ...rows }, assets: { ...realData.assets, [`${FOLDER}k6a.spr`]: '/k6a.spr', [`${FOLDER}k6a.act`]: '/k6a.act', ...assets }, missing: [] });
const assets = () => new Map([['/k6a.spr', SAMPLE.spr], ['/k6a.act', SAMPLE.act]]);
const shape = draws => draws.map(d => d.kind === 'batch' ? ['batch', d.program, d.corners.length, digest(Float32Array.from(d.corners).buffer.byteLength + ':' + d.corners.map(v => v.toFixed(3)).join(','))] : [d.kind, d.program]);
const rows = { 900: [{ type: 'SPR', file: 'K6A', attachedEntity: true }], 901: [{ type: 'SPR', file: 'K6A', attachedEntity: true, repeat: true }], 902: [{ type: 'SPR', file: 'K6A', repeat: true, delayFrame: 0.5 }] };
for (const [id, times] of [[900, [0, 10, 5, 0, 80, 79, 160, 240, 400]], [901, [0, 300, 299, 1000, 999, 1001]], [902, [0, 1, 0.5, 2, 3]]]) {
  const m = mountEngine({ data: data(rows), assets: assets() });
  m.fx.spawn(id, 1, 1000);
  await settled(); await settled();
  for (const dt of times) run(`engine SPR ${id} t=+${dt}`, () => ({ draws: shape(m.frame(1000 + dt)), active: m.fx.stats().active }));
}
// The GL entry with a batch command and every kind of missing texture (what a visible command without a texture reaches).
{
  const double = countingGl(), gl = globalThis.roOdinFxGl.create({ makeCanvas: () => ({ width: 1, height: 1, getContext: () => double.gl }) });
  gl.prepare(); gl.batch(SPRITE.BATCH);
  for (const [name, texture] of Object.entries({ ...VALUES, proto: Object.create({ texture: 1 }) })) {
    run(`gl.draw texture=${name}`, () => ({ drawn: gl.draw({ count: 1, batch: new Float32Array(SPRITE.BATCH), texture, src: 5, dst: 6 }), drawArrays: double.calls.get('drawArrays') ?? 0 }));
  }
}
console.log(out.join('\n'));
