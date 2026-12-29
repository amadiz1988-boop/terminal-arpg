// G8L-211 P1 (PLAN g211-odin-port-design §5.3; 中控補充 A, B, D, E): what the port costs and when.
//   D  the page opens without the ported code: no static import from the page's scripts reaches the vendor, the adapter or the store;
//      a closed eye does no per-frame entity work and holds no map cells.
//   A  map cells are asked for only by an open eye's frame, once per open, and let go on close.
//   B  cells that fail to load leave the map all-walkable, and say so in the eye's own diagnostics and trace (ODIN_SIGHT map_cells_fallback).
//   E  per-frame work by counting, on a fake clock (never rAF): every entity runs Legacy's animations.process and walkProcess once per
//      frame, a frame time already stepped runs nothing, and setAction runs only on frames where something happens.
import assert from 'node:assert/strict';
import { readFileSync, existsSync } from 'node:fs';
import { dirname, join, resolve } from 'node:path';
import test from 'node:test';
import { createOdinSightLink } from '../ops/ro-stack/dashboard/odin-sight-link.mjs';
import { createEntityStore } from '../ops/ro-stack/dashboard/odin-entities.js';
import { createTimeline } from '../ops/ro-stack/dashboard/rift-viewer/rift-core.js';
import { clockNow } from '../ops/ro-stack/dashboard/odin-rbl-adapter.mjs';

const DASH = resolve(import.meta.dirname, '../ops/ro-stack/dashboard');
const PORTED = /\/(vendor\/robrowser-legacy\/|odin-rbl-adapter\.mjs$|odin-entities\.js$|rift-viewer\/rift-core\.js$)/;

// Static imports only (`import ... from`, `export ... from`, `import '...'`); `import(...)` is the lazy load the page does on open.
function staticGraph(entries) {
  const seen = new Set(), queue = [...entries];
  while (queue.length) {
    const file = queue.shift();
    if (seen.has(file) || !existsSync(file)) continue;
    seen.add(file);
    const text = readFileSync(file, 'utf8').replace(/\/\*[\s\S]*?\*\//g, '').replace(/^\s*\/\/.*$/gm, '');
    for (const [, spec] of text.matchAll(/(?:^|[;\s])(?:import|export)\s+(?:[^'"();]*?\sfrom\s+)?['"]([^'"]+)['"]/gm)) {
      if (!spec.startsWith('.') && !spec.startsWith('/')) continue;
      queue.push(spec.startsWith('/') ? join(DASH, spec) : resolve(dirname(file), spec));
    }
  }
  return [...seen].map(file => file.replaceAll('\\', '/'));
}
const pageEntries = () => [...readFileSync(join(DASH, 'index.html'), 'utf8').matchAll(/<script[^>]*\ssrc="\/([^"?]+)/g)].map(([, src]) => join(DASH, src));

test('(D) the page\'s scripts reach none of the ported code by static import; the lazy sight link does (the scan sees it)', () => {
  const entries = pageEntries();
  assert.ok(entries.some(file => file.endsWith('app.js')) && entries.length > 20, 'the page entries were read');
  const reached = staticGraph(entries);
  assert.deepEqual(reached.filter(file => PORTED.test(file)), []);
  const lazy = staticGraph([join(DASH, 'odin-sight-link.mjs')]).filter(file => PORTED.test(file)).map(file => file.slice(file.indexOf('dashboard/') + 10)).sort();
  assert.deepEqual(lazy, ['odin-entities.js', 'odin-rbl-adapter.mjs', 'rift-viewer/rift-core.js', 'vendor/robrowser-legacy/Renderer/Entity/EntityAction.js',
    'vendor/robrowser-legacy/Renderer/Entity/EntityAnimations.js', 'vendor/robrowser-legacy/Renderer/Entity/EntityWalk.js',
    'vendor/robrowser-legacy/Utils/PathFinding.js', 'vendor/robrowser-legacy/excerpts.js']);
});

const unit = (id, kd, x, y, at = 1000) => ({ e: 'in', at, id, kd, cls: kd === 'mob' ? 1002 : 0, x, y, dir: 0, st: 0, spd: 150, opt: 0, lv: 7, nm: 'x', src: 'sight' });
const frameOf = (k, rest) => ({ v: 1, t: 'sight', cid: 99, aid: 8, epoch: 'a', k, ts: 1000, ...rest });

// The page's link with its network replaced: the cells fetch is counted, and fails when `fail` says so.
function link({ fail = false } = {}) {
  const asked = [], traces = [];
  const mapCellsFetch = url => { asked.push(url); return fail ? Promise.reject(new Error('offline')) : Promise.resolve(new Response(new Uint8Array(4), { status: 404 })); };
  const l = createOdinSightLink({ charId: () => 0, viewerToken: () => '', ready: () => false, closeView() {}, changed() {}, notify() {},
    trace: (metric, value, context) => traces.push({ metric, value, context }), commands: undefined, mapCellsFetch });
  return { l, asked, traces,
    open(at = 1000) {
      l.setWanted(true);
      l.state({ eye: { on: true } });
      l.frame(frameOf('base', { ss: 0, map: 'prt_fild08', self: unit(10, 'pc', 100, 100), why: 'OPEN' }), at);
      l.frame(frameOf('ev', { ss: 1, ev: [unit(20, 'mob', 102, 99)] }), at);
    } };
}
const settle = () => new Promise(resolve => setTimeout(resolve, 0));

test('(A) cells are asked for when the open eye\'s base arrives, once per open, never by a frame, and let go on close', async () => {
  const { l, asked, open } = link();
  l.setWanted(true);
  assert.deepEqual(asked, [], 'wanting the eye asks for nothing');
  l.setWanted(false);
  open();
  assert.equal(l.isOpen(), true);
  assert.equal(asked.length, 1, 'the base names the map: asked as it arrives, before any frame');
  assert.match(asked[0], /prt_fild08/);
  l.tick(1100);
  l.tick(1300);
  assert.equal(asked.length, 1, 'the frame that applies the base asks nothing more');
  for (let t = 1150; t < 3000; t += 50) l.tick(t);
  await settle();
  for (let t = 3000; t < 4000; t += 50) l.tick(t);
  assert.equal(asked.length, 1, 'one request for the open');
  assert.notEqual(l.diagnostics().mapCells, null);
  l.setWanted(false);
  assert.equal(l.diagnostics().mapCells, null, 'closed: no cells held');
  for (let t = 4000; t < 5000; t += 50) l.tick(t);
  assert.equal(asked.length, 1, 'a closed eye asks for nothing');
  open(5000);
  l.tick(5300);
  assert.equal(asked.length, 2, 'the next open asks again');
});

test('(B) cells that fail to load: the map walks all-walkable, and the eye\'s diagnostics and ODIN_SIGHT trace say so', async () => {
  const { l, traces, open } = link({ fail: true });
  open();
  l.tick(1300);
  await settle(); await settle();
  l.tick(1350);
  const diagnostics = l.diagnostics();
  assert.deepEqual(diagnostics.mapCellsFallback, { map: 'prt_fild08', reason: diagnostics.mapCellsFallback.reason });
  assert.equal(typeof diagnostics.mapCellsFallback.reason, 'string');
  assert.equal(diagnostics.map_cells_fallback, 1);
  assert.deepEqual(traces.filter(t => t.metric === 'map_cells_fallback').map(t => [t.value, t.context.map]), [[1, 'prt_fild08']]);
  // All-walkable: the walk goes straight through to the server's cell.
  l.frame(frameOf('ev', { ss: 2, ts: 1200, ev: [{ e: 'mv', at: 1200, id: 10, fx: 100, fy: 100, tx: 104, ty: 100, t0: 1200, src: 'sight' }] }), 1200);
  let self = null;
  for (let t = 1400; t <= 3500; t += 50) { l.tick(t); self = l.view(t).entities.find(e => e.id === 10); }
  assert.deepEqual([self.x, self.y], [104, 100]);
});

test('(A) the timeline\'s store walks on the open eye\'s cells, and each frame moves their window with the hero', () => {
  const focused = [];
  let windows = 0;
  const cells = { focus: (map, x, y) => focused.push([map, Math.round(x)]), gat: () => { windows++; return null; } };
  const timeline = createTimeline({ cells, delayMs: 0 });
  timeline.ingest(frameOf('base', { ss: 0, map: 'prt_fild08', self: unit(10, 'pc', 100, 100), why: 'OPEN' }), 1000);
  timeline.ingest(frameOf('ev', { ss: 1, ev: [{ e: 'mv', at: 1000, id: 10, fx: 100, fy: 100, tx: 110, ty: 100, t0: 1000 }] }), 1000);
  for (let t = 1000; t <= 3000; t += 100) timeline.view(t);
  assert.ok(windows > 0, 'Legacy PathFinding.setGat took the cells\' window');
  const xs = focused.map(([, x]) => x);
  assert.deepEqual([focused[0][0], xs[0]], ['prt_fild08', 100], 'the base names the map where the hero is');
  assert.ok(xs.at(-1) >= 108, `the window follows the walking hero: ${xs.join(' ')}`);
});

test('(A) a base held while the eye opens asks for its map when the hold is let go, not at a frame', () => {
  const { l, asked } = link();
  l.setWanted(true);
  l.frame(frameOf('base', { ss: 0, map: 'prt_fild08', self: unit(10, 'pc', 100, 100), why: 'OPEN' }), 1000);
  assert.deepEqual(asked, [], 'held: the eye is not open yet');
  l.state({ eye: { on: true } });
  assert.equal(l.isOpen(), true);
  assert.equal(asked.length, 1, 'the hold is let go: the base arrives, its map is asked for');
  l.tick(1300);
  assert.equal(asked.length, 1);
});

test('(D) after close the entities get no frame: Legacy\'s per-frame work stops with the eye', () => {
  const { l, open } = link();
  open();
  const frame = t => { l.tick(t); l.view(t); }; // 4dbd293da: a tick builds the view only when it is read, and the open eye reads it every frame
  frame(1300);
  const counts = { walk: 0, anim: 0 };
  for (const entity of l.view(1300).entities.map(e => e.identity)) {
    const walk = entity.walkProcess, process = entity.animations.process;
    entity.walkProcess = function () { counts.walk++; return walk.call(this); };
    entity.animations.process = function () { counts.anim++; return process.call(this); };
  }
  for (let t = 1350; t <= 1700; t += 50) frame(t);
  assert.deepEqual(counts, { walk: 16, anim: 16 }, 'positive control: 2 entities x 8 frames while open');
  l.setWanted(false);
  for (let t = 1750; t <= 3000; t += 50) { l.tick(t); l.view(t); }
  assert.deepEqual(counts, { walk: 16, anim: 16 }, 'nothing after close');
  assert.equal(l.view(3000).entities.length, 0);
});

test('(E) 50 entities, 20 walking, 5 attacking, 600 frames: one Legacy frame per entity per frame, setAction only on event frames', () => {
  const store = createEntityStore();
  store.base({ map: 'prontera', ts: 1000, self: { ...unit(1, 'pc', 100, 100), e: undefined } });
  for (let i = 0; i < 49; i++) store.apply(unit(100 + i, 'mob', 80 + (i % 10) * 4, 80 + Math.floor(i / 10) * 4));
  const ids = [1, ...Array.from({ length: 49 }, (_, i) => 100 + i)];
  const counts = { walk: 0, anim: 0, setAction: 0 }, setActionAt = new Set();
  let at = 1000;
  for (const id of ids) {
    const entity = store.get(id), walk = entity.walkProcess, process = entity.animations.process, setAction = entity.setAction;
    entity.walkProcess = function () { counts.walk++; return walk.call(this); };
    entity.animations.process = function () { counts.anim++; return process.call(this); };
    entity.setAction = function (option) { counts.setAction++; setActionAt.add(at); return setAction.call(this, option); };
  }
  const events = new Map();
  for (let i = 0; i < 20; i++) events.set(1000 + 50 * (10 + i * 7), { e: 'mv', id: 100 + i, fx: 80 + (i % 10) * 4, fy: 80 + Math.floor(i / 10) * 4, tx: 90, ty: 90, src: 'sight' });
  for (let frame = 0; frame < 600; frame++) {
    at = 1000 + frame * 50;
    const event = events.get(at);
    if (event) store.apply({ ...event, at, t0: at });
    if (frame % 120 === 60) for (let k = 0; k < 5; k++) store.get(100 + 20 + k).odinAttack(store.get(1), { t: at, hand: 'right', until: 500, speed: 0 });
    store.values(at);
    store.values(at); // a second read of the same frame time (view + sound) steps nothing
  }
  assert.equal(counts.walk, 600 * 50, 'walkProcess: once per entity per frame');
  assert.equal(counts.anim, 600 * 50, 'animations.process: once per entity per frame');
  const eventFrames = new Set([...events.keys()]);
  for (let frame = 0; frame < 600; frame++) if (frame % 120 === 60) eventFrames.add(1000 + frame * 50);
  // An action's next (READYFIGHT after an attack, IDLE after arrival) is a setAction too, on the frame its time comes: count those apart.
  const quiet = [...setActionAt].filter(t => !eventFrames.has(t));
  assert.ok(counts.setAction >= 20 + 25, `setAction on the events (${counts.setAction})`);
  assert.ok(quiet.length <= 20 + 25, `setAction outside event frames only for arrivals and nexts (${quiet.length})`);
  assert.ok(setActionAt.size < 600 / 4, 'most frames call no setAction');
});

test('(A) closing aborts a cells request still in flight; the page clock is Legacy\'s clock on every frame (rift-core setTime)', async () => {
  const signals = [];
  const l = createOdinSightLink({ charId: () => 0, viewerToken: () => '', ready: () => false, closeView() {}, changed() {}, notify() {}, trace() {},
    commands: undefined, mapCellsFetch: (url, { signal }) => { signals.push(signal); return new Promise(() => {}); } });
  l.setWanted(true);
  l.state({ eye: { on: true } });
  l.frame(frameOf('base', { ss: 0, map: 'prt_fild08', self: unit(10, 'pc', 100, 100), why: 'OPEN' }), 1000);
  for (const t of [1300, 1337.5, 1400]) {
    l.tick(t); l.view(t); // the open eye's frame reads the view (4dbd293da: a tick alone may skip it)
    assert.equal(clockNow() - performance.timeOrigin, t, `Legacy Date.now() at the frame ${t}`);
  }
  await settle();
  assert.equal(signals.length, 1);
  assert.equal(signals[0].aborted, false);
  l.setWanted(false);
  assert.equal(signals[0].aborted, true, 'the closed eye\'s request is cancelled');
});

test('(B) the fallback trace is capped per page like the link\'s other metrics (TRACE_LIMIT 16); the count keeps the truth', async () => {
  const { l, traces, open } = link({ fail: true });
  for (let n = 0; n < 18; n++) {
    open(1000 + n * 10000);
    l.tick(1300 + n * 10000);
    await settle(); await settle();
    l.setWanted(false);
  }
  open(200000);
  l.tick(200300);
  await settle(); await settle();
  assert.equal(traces.filter(t => t.metric === 'map_cells_fallback').length, 16);
  assert.equal(l.diagnostics().map_cells_fallback, 19);
});
