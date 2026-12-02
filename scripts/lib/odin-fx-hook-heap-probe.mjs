// Run as a child by the FX-HOOK frame guard: bytes a frame adds to the heap, through the real eye's real projection and engine, with one effect on every kind of anchor.
// A child of its own, because the number needs a clean JIT: in a process that has mounted hundreds of eyes the same frames box four numbers (64 bytes) whatever the product does.
// Three hosts, by argv[2]. stable hands back the same objects, so what is left is the engine and the eye. legacy is the page's own sampleMinimapTrack, cut out of the real app.js. sight is the real rift-core session the page ticks.
import { readFileSync } from 'node:fs';
import { getHeapStatistics, setFlagsFromString } from 'node:v8';
import { runInNewContext } from 'node:vm';
import '../../ops/ro-stack/dashboard/archive/self-written/odin-ground.js'; // Sight stands on the ground's projection (#610).
import { createSightSession } from '../../ops/ro-stack/dashboard/rift-viewer/rift-core.js';
import { settled, customData, sprite, mountFx } from './odin-fx-fixture.mjs';
import { ring, watch } from './odin-fx-hook-cases.mjs';

const HOST = process.argv[2] ?? 'stable';
const world = { map: 'prt_fild08', playerX: 100, playerY: 100, monsters: [{ id: 20, x: 101, y: 101 }, { id: 21, x: 102, y: 101 }], players: [{ id: 30, x: 99, y: 100 }, { id: 31, x: 98, y: 100 }] };
const spots = new Map([['monster:21', { x: 102, y: 102 }], ['player:31', { x: 98, y: 101 }]]);
function realSample() {
  const app = readFileSync(new URL('../../ops/ro-stack/dashboard/app.js', import.meta.url), 'utf8');
  const start = app.indexOf('function sampleMinimapTrack('), end = app.indexOf('\n}', start) + 2;
  if (start < 0) throw new Error('app.js has no sampleMinimapTrack');
  return runInNewContext(`(${app.slice(start, end)})`);
}
function realSession() {
  const unit = (id, kd, x, y) => ({ e: 'in', at: 1000, id, kd, cls: kd === 'mob' ? 1002 : 0, x, y, dir: 0, st: 0, spd: 100, opt: 0, lv: 7, nm: 'x', src: 'sight' });
  const session = createSightSession();
  session.applyState({ eye: { on: true } });
  session.ingest({ v: 1, t: 'sight', cid: 99, aid: 8, epoch: 'a', k: 'base', ss: 0, ts: 1000, map: 'prt_fild08', self: unit(10, 'pc', 100, 100), why: 'OPEN' }, 1000);
  session.ingest({ v: 1, t: 'sight', cid: 99, aid: 8, epoch: 'a', k: 'ev', ss: 1, ts: 1000, ev: [unit(20, 'mob', 101, 101), unit(21, 'mob', 102, 102), unit(30, 'pc', 99, 100), unit(31, 'pc', 98, 101)] }, 1000);
  return session;
}
const sample = HOST === 'legacy' ? realSample() : null, session = HOST === 'sight' ? realSession() : null;
const track = (x, y) => ({ fromX: x, fromY: y, toX: x, toY: y, since: 0, until: 0 });
const tracks = new Map([['self', track(100, 100)], ['monster:20', track(101, 101)], ['monster:21', track(102, 102)], ['player:30', track(99, 100)], ['player:31', track(98, 101)]]);
const hostOptions = {
  stable: { live: () => world, position: key => spots.get(key) ?? null },
  legacy: { live: () => world, position: key => (tracks.has(key) ? sample(tracks.get(key), performance.now()) : null) },
  sight: { selfId: () => 10, observed: () => false, live: () => ({ ...world, monsters: null, players: [] }), sight: t => session.view(t + 1e6) },
}[HOST];
const eyeApi = globalThis.roOdinEye, engineApi = globalThis.roOdinFxEngine;
let engine = null;
globalThis.roOdinEye = { ...eyeApi, mount: given => eyeApi.mount({ ...given, ...hostOptions }) };
globalThis.roOdinFxEngine = { create: options => (engine = engineApi.create(options)) };
const h = mountFx({ data: customData({ 12: [ring({ duration: 1e8 })], 800: [ring({ attachedEntity: false, duration: 1e8 })], 801: [sprite({ attachedEntity: true, duration: 1e8 })], 0: [], 1: [] }, { 'data/texture/effect/unit.tga': '/fixture/ring.png' }) });
globalThis.roOdinEye = eyeApi; globalThis.roOdinFxEngine = engineApi;
const c = watch(h);
if (HOST === 'sight') h.step(1);
const place = (id, entity, position) => h.eye.effect(id, entity, h.now(), false, { persistent: true, position }).count;
const placed = [place(12, 20), place(12, 10), place(12, 30), place(12, 21), place(12, 31), place(800, 20), place(12, null, { x: 105, y: 98 }), place(801, 20)];
await settled(); h.step(1);
// A silent GPU: the recording double's own arrays are not the product's.
const gl = h.gpu.gl;
let draws = 0;
for (const key of Object.keys(gl)) if (typeof gl[key] === 'function') gl[key] = () => {};
gl.isContextLost = () => false;
gl.drawArrays = () => { draws++; };
let t = h.now();
const frames = count => { for (let n = 0; n < count; n++) { t += 1; engine.update(t, 200, 200); engine.draw(true); engine.draw(false); } };
frames(1);
const drawsPerFrame = draws;
setFlagsFromString('--expose-gc');
const gc = runInNewContext('gc'), FRAMES = 20000;
// The interpreter boxes numbers until the optimizing compiler has run, so a clean frame only reads clean once it has: rounds with an upper bound, not a sleep. A scavenge or a sweep makes a negative round, which proves nothing.
function settle(run, limit) {
  let bytes = Infinity, rounds = 0;
  while (rounds < limit && !(Math.abs(bytes) < 4)) {
    rounds++;
    gc();
    const before = getHeapStatistics().used_heap_size;
    run(FRAMES);
    bytes = (getHeapStatistics().used_heap_size - before) / FRAMES;
  }
  return { bytes, rounds };
}
// A host that allocates by design never reads 0, so the last round is its figure.
const { bytes, rounds } = settle(frames, HOST === 'legacy' ? 3 : 40);
// sight's own read, once a frame: a frame of the eye reads the lane at most once, whichever the number of effects (test-g211-fx-sight-eye "at most once a frame").
let hostBytes = 0;
if (HOST === 'sight') {
  let at = t;
  hostBytes = settle(count => { for (let n = 0; n < count; n++) session.view((at += 1) + 1e6); }, 3).bytes;
}
console.log(`HEAP ${JSON.stringify({ host: HOST, placed, cylinders: c.draws.length, drawsPerFrame, active: h.stats().active, bytes, rounds, hostBytes })}`);
process.exit(0);
