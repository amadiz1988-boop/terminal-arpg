// Run as a child by the FX-HOOK frame guard: bytes a frame adds to the heap, through the real eye's real projection and engine, with one effect on every kind of anchor.
// A child of its own, because the number needs a clean JIT: in a process that has mounted hundreds of eyes the same frames box four numbers (64 bytes) whatever the product does.
import { getHeapStatistics, setFlagsFromString } from 'node:v8';
import { runInNewContext } from 'node:vm';
import { settled, customData, sprite, mountFx } from './odin-fx-fixture.mjs';
import { ring, watch } from './odin-fx-hook-cases.mjs';

const stable = { map: 'prt_fild08', playerX: 100, playerY: 100, monsters: [{ id: 20, x: 101, y: 101 }, { id: 21, x: 102, y: 101 }], players: [{ id: 30, x: 99, y: 100 }, { id: 31, x: 98, y: 100 }] };
const spots = new Map([['monster:21', { x: 102, y: 102 }], ['player:31', { x: 98, y: 101 }]]);
const eyeApi = globalThis.roOdinEye, engineApi = globalThis.roOdinFxEngine;
let engine = null;
globalThis.roOdinEye = { ...eyeApi, mount: given => eyeApi.mount({ ...given, live: () => stable, position: key => spots.get(key) ?? null }) };
globalThis.roOdinFxEngine = { create: options => (engine = engineApi.create(options)) };
const h = mountFx({ data: customData({ 12: [ring({ duration: 1e8 })], 800: [ring({ attachedEntity: false, duration: 1e8 })], 801: [sprite({ attachedEntity: true, duration: 1e8 })], 0: [], 1: [] }, { 'data/texture/effect/unit.tga': '/fixture/ring.png' }) });
globalThis.roOdinEye = eyeApi; globalThis.roOdinFxEngine = engineApi;
const c = watch(h);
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
let bytes = Infinity, rounds = 0;
while (rounds < 40 && !(Math.abs(bytes) < 4)) {
  rounds++;
  gc();
  const before = getHeapStatistics().used_heap_size;
  frames(FRAMES);
  bytes = (getHeapStatistics().used_heap_size - before) / FRAMES;
}
console.log(`HEAP ${JSON.stringify({ placed, cylinders: c.draws.length, drawsPerFrame, active: h.stats().active, bytes, rounds })}`);
process.exit(0);
