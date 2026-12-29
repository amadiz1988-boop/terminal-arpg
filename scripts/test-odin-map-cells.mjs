// G8L-211 odin-map-cells: Native map_cache -> per-map packs -> the eye's Legacy PathFinding GAT.
// Truth is decoded here from Native's own map_cache with rAthena's map_gat2cell table, never from the generated files.
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { copyFileSync, existsSync, mkdirSync, mkdtempSync, readFileSync, readdirSync, rmSync, writeFileSync } from 'node:fs';
import { createHash } from 'node:crypto';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import nodeTest from 'node:test';
import { pathToFileURL } from 'node:url';
import { inflateSync, deflateSync } from 'node:zlib';
import { LIMITS, TYPE, createOdinMapCells, mapCellsUrl } from '../ops/ro-stack/dashboard/odin-map-cells.mjs';
import { buildOutputs, encodePack, loadPinnedCaches, parseMapCacheFile } from './gen-odin-map-cells.mjs';
import { missingText } from './lib/native-root.mjs';

const repo = resolve(import.meta.dirname, '..');
const packs = join(repo, 'public/ro/data/odin-map-cells');
const cli = join(repo, 'scripts/gen-odin-map-cells.mjs');
const nativeRoot = process.env.G108_NATIVE_ROOT ?? process.env.GHOST_ISLAND_NATIVE_ROOT;
// rAthena src/map/map.cpp:3300-3307 map_gat2cell: [walkable, shootable, water]; any other value is an all-zero cell (:3308-3311).
const GAT2CELL = { 0: [1, 1, 0], 1: [0, 0, 0], 2: [1, 1, 0], 3: [1, 1, 1], 4: [1, 1, 0], 5: [0, 1, 0], 6: [1, 1, 0] };
const serverCell = (gat) => GAT2CELL[gat] ?? [0, 0, 0];
// Legacy src/Renderer/Map/Altitude.js:375-382 TYPE_TABLE (WALKABLE 2, NONE 1, WATER 4, SNIPABLE 8 per :359-364).
const LEGACY_TYPE_TABLE = { 0: 10, 1: 1, 2: 10, 3: 14, 4: 10, 5: 8, 6: 10 };

const hubCache = nativeRoot && join(nativeRoot, 'db/import/map_cache.dat');
const nativeReady = Boolean(hubCache) && existsSync(hubCache) && parseMapCacheFile(readFileSync(hubCache)).some(entry => entry.name === 'g8l_hub');
class MissingNative extends Error {}
function requireNative() {
  if (!nativeReady) throw new MissingNative('G108_NATIVE_ROOT must point at a Native origin/main snapshot whose db/import/map_cache.dat has g8l_hub (Web ci.yml builds it with build.py)');
  return nativeRoot;
}
// A machine without that Native build skips the tests that read it and says so; in CI they stay red.
const test = (name, ...rest) => {
  const body = rest.pop();
  return nodeTest(name, ...rest, async t => {
    try { await body(t); } catch (error) {
      if (!(error instanceof MissingNative) || process.env.CI) throw error;
      t.skip(missingText('Native 的 db/import/map_cache.dat（要含 g8l_hub）', '設 G108_NATIVE_ROOT，map_cache 用 tools/shared-service-hub/build.py 產生'));
    }
  });
};
// Independent map_cache reader (doc/map_cache.txt; 8-byte main header as map.cpp:164-167 lays it out), rAthena lookup order (map.cpp:3937-3940).
function serverMap(name) {
  for (const file of ['db/import/map_cache.dat', 'db/re/map_cache.dat', 'db/map_cache.dat']) {
    const bytes = readFileSync(join(requireNative(), file));
    for (let i = 0, offset = 8; i < bytes.readUInt16LE(4); i++) {
      const id = bytes.toString('latin1', offset, offset + 12).split('\0')[0], length = bytes.readInt32LE(offset + 16);
      if (id === name) return { width: bytes.readInt16LE(offset + 12), height: bytes.readInt16LE(offset + 14),
        cells: inflateSync(bytes.subarray(offset + 20, offset + 20 + length)), file };
      offset += 20 + length;
    }
  }
  throw Error(`${name} not in Native map_cache`);
}
const fileFetch = (dir, calls = []) => (url, init) => {
  calls.push({ url, signal: init?.signal });
  const name = url.split('/').pop(), file = join(dir, name);
  return Promise.resolve(existsSync(file) ? new Response(readFileSync(file)) : new Response('missing', { status: 404 }));
};
function deferredFetch() {
  const calls = [];
  const fetch = (url, init) => new Promise((resolve, reject) => calls.push({ url, signal: init.signal, resolve, reject }));
  return { calls, fetch };
}
// A valid 3x2 single-block pack, then one forged header/table field.
const forged = (patch) => { const b = Buffer.from(encodePack(syntheticEntry('forged', 3, 2, [0, 1, 0, 5, 0, 3])).bytes); patch(b); return b; };
const cellAt = (snap, x, y) => snap.cells[x - snap.originX + (y - snap.originY) * snap.width];
const packBytes = (name) => readFileSync(join(packs, `${name}.bin`));
// A one-map map_cache entry shaped like the generator's input.
const syntheticEntry = (name, width, height, cells) => ({ name, width, height, compressed: deflateSync(Buffer.from(cells)) });
// A whole map_cache file (doc/map_cache.txt) from parsed entries.
function cacheFile(entries) {
  const parts = entries.map(({ name, width, height, compressed }) => {
    const head = Buffer.alloc(20); head.write(name, 0, 'latin1'); head.writeInt16LE(width, 12); head.writeInt16LE(height, 14);
    head.writeInt32LE(compressed.length, 16); return Buffer.concat([head, compressed]);
  });
  const all = Buffer.concat([Buffer.alloc(8), ...parts]); all.writeUInt32LE(all.length, 0); all.writeUInt16LE(entries.length, 4); return all;
}
// A body with no Content-Length that hands out chunk(i) one read at a time (no read-ahead) and counts what was pulled.
function countingBody(chunk, onPull = () => {}) {
  const meter = { pulled: 0, cancelled: false };
  let i = 0;
  meter.body = new ReadableStream({
    pull(controller) {
      onPull(i);
      const next = chunk(i++);
      if (!next) return controller.close();
      meter.pulled += next.byteLength; controller.enqueue(next);
    },
    cancel() { meter.cancelled = true; },
  }, { highWaterMark: 0 });
  return meter;
}
// A valid pack padded with zeros to exactly the loader's byte limit.
const packAtLimit = () => { const pack = packBytes('prt_fild08'); return Buffer.concat([pack, Buffer.alloc(LIMITS.packBytes - pack.length)]); };
const sliced = (bytes, size) => (i) => (i * size < bytes.length ? bytes.subarray(i * size, (i + 1) * size) : null);

// (a) >= 20 cells per known map, walkability and exact Legacy type, through the loader's public gat().
for (const name of ['prt_fild08', 'g8l_hub', 'prontera', 'abbey01', 'gl_cas01']) {
  test(`(a) ${name}: sampled cells equal rAthena's map_cache cell by cell`, { timeout: 60000 }, async (t) => {
    const server = serverMap(name), picks = new Map();
    const pick = (x, y) => picks.set(x + y * server.width, [x, y]);
    // Corners, the first cell of every gat value present, then a fixed pseudo-random spread.
    pick(0, 0); pick(server.width - 1, server.height - 1); pick(server.width >> 1, server.height >> 1);
    const seen = new Set();
    server.cells.forEach((gat, i) => { if (!seen.has(gat)) { seen.add(gat); pick(i % server.width, Math.floor(i / server.width)); } });
    for (let s = 12345; picks.size < 24;) { s = (s * 1103515245 + 12345) % 2147483648; const i = s % server.cells.length; pick(i % server.width, Math.floor(i / server.width)); }
    const cells = createOdinMapCells({ fetch: fileFetch(packs) });
    const lines = [];
    let walk = 0, wall = 0;
    for (const [x, y] of picks.values()) {
      cells.focus(name, x, y); await cells.settled();
      const snap = cells.gat(), gat = server.cells[x + y * server.width], [walkable, shootable, water] = serverCell(gat), type = cellAt(snap, x, y);
      assert.equal(snap.complete, true);
      assert.equal(Boolean(type & TYPE.WALKABLE), Boolean(walkable), `${name} ${x},${y} walkable`);
      assert.equal(Boolean(type & TYPE.SNIPABLE), Boolean(shootable), `${name} ${x},${y} snipable`);
      assert.equal(Boolean(type & TYPE.WATER), Boolean(water), `${name} ${x},${y} water`);
      assert.equal(type, LEGACY_TYPE_TABLE[gat], `${name} ${x},${y} Legacy type`);
      if (walkable) walk++; else wall++;
      lines.push(`${name} (${x},${y}) gat=${gat} server=${walkable}${shootable}${water} legacy=${type} OK`);
    }
    assert.ok(picks.size >= 20 && walk > 0 && wall > 0, `${name}: ${walk} walk / ${wall} wall`);
    cells.close();
    t.diagnostic(`${name} from ${server.file} ${server.width}x${server.height}: ${picks.size} cells, ${walk} walkable, ${wall} not`);
    console.log(lines.join('\n'));
  });
}

// (b) One row per rAthena gat value: the server's cell flags become exactly Legacy's TYPE_TABLE value.
for (const gat of [0, 1, 2, 3, 4, 5, 6, 7, 255]) {
  test(`(b) gat ${gat} -> Legacy type`, { timeout: 30000 }, async () => {
    const pack = encodePack(syntheticEntry('typemap', 3, 2, [gat, gat, 1, 0, gat, 5]));
    const cells = createOdinMapCells({ fetch: () => Promise.resolve(new Response(pack.bytes)) });
    cells.focus('typemap', 0, 0); await cells.settled();
    const type = cellAt(cells.gat(), 0, 0), [walkable, shootable, water] = serverCell(gat);
    // Legacy has no entry past 6; rAthena makes such a cell neither walkable nor shootable, which is Legacy's NONE.
    assert.equal(type, LEGACY_TYPE_TABLE[gat] ?? TYPE.NONE);
    assert.deepEqual([type & TYPE.WALKABLE ? 1 : 0, type & TYPE.SNIPABLE ? 1 : 0, type & TYPE.WATER ? 1 : 0], [walkable, shootable, water]);
    assert.equal(cellAt(cells.gat(), 1, 1), LEGACY_TYPE_TABLE[gat] ?? TYPE.NONE);
  });
}

test('(b2) whole-code blocks (not stored) come back as that type, beside stored ones', { timeout: 30000 }, async () => {
  // 130 x 2: block 0 all walkable, block 1 all wall, block 2 mixed.
  const raw = []; for (let y = 0; y < 2; y++) for (let x = 0; x < 130; x++) raw.push(x < 64 ? 0 : x < 128 ? 1 : x === 128 ? 5 : 3);
  const pack = encodePack(syntheticEntry('uniform', 130, 2, raw));
  assert.equal(pack.stored, 1);
  const cells = createOdinMapCells({ fetch: () => Promise.resolve(new Response(pack.bytes)) });
  cells.focus('uniform', 100, 0); await cells.settled();
  const snap = cells.gat();
  assert.deepEqual([cellAt(snap, 0, 1), cellAt(snap, 100, 0), cellAt(snap, 128, 1), cellAt(snap, 129, 0)], [10, 1, 8, 14]);
});

// (c) Loader timing: the optional fetch never gates sight or walking.
test('(c1) before the eye opens: no request, no GAT', { timeout: 10000 }, () => {
  const { calls, fetch } = deferredFetch();
  const cells = createOdinMapCells({ fetch });
  assert.equal(cells.gat(), null);
  assert.ok(cells.settled() instanceof Promise, 'settled() is awaitable before anything was asked');
  assert.equal(calls.length, 0);
  assert.equal(cells.state().requests, 0);
});

test('(c2) walking while the fetch is in flight: one request, all-walkable windows that follow the walker', { timeout: 10000 }, async () => {
  const { calls, fetch } = deferredFetch();
  const cells = createOdinMapCells({ fetch });
  cells.focus('prt_fild08', 10, 10);
  const first = cells.gat();
  assert.equal(calls.length, 1); assert.equal(calls[0].url, mapCellsUrl('prt_fild08'));
  assert.equal(first.complete, false);
  assert.ok(first.cells.every((type) => type === (TYPE.WALKABLE | TYPE.SNIPABLE)));
  cells.focus('prt_fild08', 200, 200);
  const moved = cells.gat();
  assert.equal(calls.length, 1, 'same map: no second request');
  assert.ok(moved.originX <= 200 - LIMITS.radius && moved.originX + moved.width > 200 + LIMITS.radius);
  assert.ok(moved.cells.every((type) => type === (TYPE.WALKABLE | TYPE.SNIPABLE)));
  calls[0].resolve(new Response(packBytes('prt_fild08'))); await cells.settled();
  assert.ok(first.cells.every((type) => type === (TYPE.WALKABLE | TYPE.SNIPABLE)), 'a handed-out snapshot never changes');
  const loaded = cells.gat();
  assert.notEqual(loaded, moved);
  assert.equal(loaded.complete, true);
  assert.equal(cellAt(loaded, 200, 200), LEGACY_TYPE_TABLE[serverMap('prt_fild08').cells[200 + 200 * 400]]);
});

test('(c3) after the fetch: real walls, block crossings cost no request, snapshots are immutable', { timeout: 30000 }, async () => {
  const server = serverMap('prt_fild08'), calls = [];
  const cells = createOdinMapCells({ fetch: fileFetch(packs, calls) });
  cells.focus('prt_fild08', 100, 100); await cells.settled();
  const before = cells.gat(), copy = before.cells.slice();
  assert.equal(before.complete, true);
  for (let y = before.originY; y < before.originY + before.height; y++) for (let x = before.originX; x < before.originX + before.width; x++)
    assert.equal(cellAt(before, x, y), LEGACY_TYPE_TABLE[server.cells[x + y * server.width]]);
  cells.focus('prt_fild08', 101, 100);
  assert.equal(cells.gat(), before, 'same blocks: same snapshot');
  cells.focus('prt_fild08', 100 + LIMITS.block, 100);
  const after = cells.gat();
  assert.notEqual(after, before);
  assert.deepEqual(before.cells, copy);
  assert.equal(calls.length, 1, 'crossing blocks decodes, never re-requests');
  assert.equal(cells.state().bytes, packBytes('prt_fild08').length);
  console.log(`first-path: requests=${cells.state().requests} bytes=${cells.state().bytes}; after crossing: requests=${calls.length}`);
});

for (const [label, respond] of [
  ['404', (call) => call.resolve(new Response('missing', { status: 404 }))],
  ['network error', (call) => call.reject(new TypeError('Failed to fetch'))],
  ['corrupt pack', (call) => { const bytes = Buffer.from(packBytes('prt_fild08')); bytes[bytes.length - 1] ^= 0x40; call.resolve(new Response(bytes)); }],
  ['404 carrying a pack', (call) => call.resolve(new Response(packBytes('prt_fild08'), { status: 404 }))],
  ['declared oversize', (call) => call.resolve(new Response(packBytes('prt_fild08'), { headers: { 'Content-Length': String(LIMITS.packBytes + 1) } }))],
  ['oversize body', (call) => call.resolve(new Response(Buffer.concat([packBytes('prt_fild08'), Buffer.alloc(LIMITS.packBytes)])))],
  ['bad magic', (call) => { const bytes = Buffer.from(packBytes('prt_fild08')); bytes[0] ^= 1; call.resolve(new Response(bytes)); }],
  ['short run list', (call) => call.resolve(new Response(forged((b) => b.writeUInt32LE(b.readUInt32LE(24) - 1, 24))))],
  ['block size 32', (call) => call.resolve(new Response(forged((b) => b.writeUInt8(32, 8))))],
  ['zero width', (call) => call.resolve(new Response(forged((b) => { b.writeUInt16LE(0, 4); b.writeUInt16LE(0, 10); })))],
  ['zero height', (call) => call.resolve(new Response(forged((b) => { b.writeUInt16LE(0, 6); b.writeUInt16LE(0, 12); })))],
  ['blocksX 0', (call) => call.resolve(new Response(forged((b) => b.writeUInt16LE(0, 10))))],
  ['blocksY 0', (call) => call.resolve(new Response(forged((b) => b.writeUInt16LE(0, 12))))],
  ['unknown block kind', (call) => call.resolve(new Response(forged((b) => b.writeUInt8(5, 16))))],
  // One byte past the runs: it reads as one more cell than the block has.
  ['forged run length', (call) => call.resolve(new Response(forged((b) => b.writeUInt32LE(b.readUInt32LE(24) + 1, 24))))],
  ['forged huge run length', (call) => call.resolve(new Response(forged((b) => b.writeUInt32LE(0xffffffff, 24))))],
  // The run list is read from wherever the table points; reads past the file are undefined and the block hash refuses them.
  ['forged offset far past the file', (call) => call.resolve(new Response(forged((b) => b.writeUInt32LE(0xfffffff0, 20))))],
  ['forged offset at the file end', (call) => call.resolve(new Response(forged((b) => b.writeUInt32LE(b.length - 16 - 16, 20))))],
  // A well-formed pack one column past rAthena's MAX_MAP_SIZE (map.hpp:82): the server drops such a map, so must the eye.
  ['map past MAX_MAP_SIZE', (call) => call.resolve(new Response(encodePack(syntheticEntry('big', 513, 512, new Uint8Array(513 * 512))).bytes))],
]) test(`(c4) fetch fails (${String(label)}): all-walkable fallback, one diagnostic, no retry storm`, { timeout: 10000 }, async () => {
  const { calls, fetch } = deferredFetch(), diagnostics = [];
  const cells = createOdinMapCells({ fetch, diagnose: (d) => diagnostics.push(d) });
  cells.focus('prt_fild08', 50, 50); respond(calls[0]); await cells.settled();
  assert.equal(cells.state().status, 'failed');
  const snap = cells.gat();
  assert.equal(snap.complete, false);
  assert.ok(snap.cells.every((type) => type === (TYPE.WALKABLE | TYPE.SNIPABLE)));
  cells.focus('prt_fild08', 51, 51); cells.focus('prt_fild08', 120, 60); cells.gat();
  assert.equal(calls.length, 1);
  assert.deepEqual(diagnostics.map((d) => [d.code, d.map]), [['ODIN_MAP_CELLS_FALLBACK', 'prt_fild08']]);
  cells.focus('g8l_hub', 5, 5); calls[1].resolve(new Response(packBytes('g8l_hub'))); await cells.settled();
  cells.focus('prt_fild08', 50, 50); respond(calls[2]); await cells.settled();
  assert.equal(calls.length, 3, 'coming back to the map asks once more');
  assert.equal(diagnostics.length, 1, 'diagnosed once per map');
});

const settle = { resolve: (call, name) => call.resolve(new Response(packBytes(name))), reject: (call) => call.reject(new DOMException('aborted', 'AbortError')) };
for (const ending of ['resolve', 'reject']) test(`(c5) eye closes while the fetch is in flight (late ${ending}): aborted, dropped, nothing resident`, { timeout: 10000 }, async () => {
  const { calls, fetch } = deferredFetch();
  const diagnostics = [], cells = createOdinMapCells({ fetch, diagnose: (d) => diagnostics.push(d) });
  cells.focus('prt_fild08', 50, 50); cells.gat();
  const inFlight = cells.settled();
  cells.close();
  assert.equal(calls[0].signal.aborted, true);
  settle[ending](calls[0], 'prt_fild08'); await inFlight;
  assert.equal(diagnostics.length, 0);
  assert.equal(cells.gat(), null);
  assert.deepEqual([cells.state().status, cells.state().packBytes, cells.state().residentBlocks, cells.state().bytes], ['closed', 0, 0, 0]);
  assert.equal(calls.length, 1);
});

for (const ending of ['resolve', 'reject']) test(`(c6) map changes while the fetch is in flight (old ${ending}s late): old ignored, new map served`, { timeout: 10000 }, async () => {
  const { calls, fetch } = deferredFetch();
  const diagnostics = [], cells = createOdinMapCells({ fetch, diagnose: (d) => diagnostics.push(d) });
  cells.focus('prt_fild08', 50, 50);
  const old = cells.settled();
  // hub-splendide: g8l_hub is 400x400 now (a window, not one block); a small whole map keeps the case (dew_in01 60x60).
  cells.focus('dew_in01', 20, 15);
  assert.equal(calls[0].signal.aborted, true);
  assert.equal(calls[1].url, mapCellsUrl('dew_in01'));
  settle[ending](calls[0], 'prt_fild08'); await old;
  assert.equal(cells.state().status, 'loading'); assert.equal(diagnostics.length, 0);
  calls[1].resolve(new Response(packBytes('dew_in01'))); await cells.settled();
  const snap = cells.gat(), server = serverMap('dew_in01');
  assert.deepEqual([snap.map, snap.width, snap.height, snap.complete], ['dew_in01', server.width, server.height, true]);
  assert.equal(cellAt(snap, 0, 0), LEGACY_TYPE_TABLE[server.cells[0]]); assert.equal(cellAt(snap, 20, 15), LEGACY_TYPE_TABLE[server.cells[20 + 15 * server.width]]);
});

// (c10) The byte limit holds on what is actually read: the dashboard's static route sends no Content-Length (chunked).
test('(c10) oversize body without Content-Length: reading stops one chunk past the limit and the body is cancelled', { timeout: 10000 }, async () => {
  const chunk = new Uint8Array(64 * 1024), meter = countingBody((i) => (i < 1024 ? chunk : null)), diagnostics = [];
  const cells = createOdinMapCells({ fetch: () => Promise.resolve(new Response(meter.body)), diagnose: (d) => diagnostics.push(d) });
  cells.focus('prt_fild08', 50, 50); await cells.settled();
  console.log(`no-length body: limit=${LIMITS.packBytes} pulled=${meter.pulled} cancelled=${meter.cancelled}`);
  assert.ok(meter.pulled <= LIMITS.packBytes + chunk.length, `pulled ${meter.pulled}`);
  assert.equal(meter.cancelled, true);
  assert.equal(cells.state().status, 'failed');
  assert.deepEqual(diagnostics.map((d) => d.reason), ['MAP_CELLS_PACK']);
  assert.ok(cells.gat().cells.every((type) => type === (TYPE.WALKABLE | TYPE.SNIPABLE)));
});

test('(c10) a pack of exactly the limit, no Content-Length, in many chunks: loads', { timeout: 10000 }, async () => {
  const meter = countingBody(sliced(packAtLimit(), 4096));
  const cells = createOdinMapCells({ fetch: () => Promise.resolve(new Response(meter.body)) });
  cells.focus('prt_fild08', 200, 200); await cells.settled();
  assert.deepEqual([cells.state().status, cells.state().bytes, meter.cancelled], ['ready', LIMITS.packBytes, false]);
  assert.equal(cellAt(cells.gat(), 200, 200), LEGACY_TYPE_TABLE[serverMap('prt_fild08').cells[200 + 200 * 400]]);
});

// The over-limit throw must reach the caller: a valid pack read whole and then one byte too many is still refused.
test('(c10) a valid pack of the limit plus 1 byte, no Content-Length: refused, not loaded from the bytes read so far', { timeout: 10000 }, async () => {
  const body = packAtLimit(), whole = Math.ceil(body.length / 4096), diagnostics = [];
  const meter = countingBody((i) => (i < whole ? sliced(body, 4096)(i) : i === whole ? new Uint8Array(1) : null));
  const cells = createOdinMapCells({ fetch: () => Promise.resolve(new Response(meter.body)), diagnose: (d) => diagnostics.push(d) });
  cells.focus('prt_fild08', 200, 200); await cells.settled();
  assert.deepEqual([meter.pulled, meter.cancelled], [LIMITS.packBytes + 1, true]);
  assert.deepEqual([cells.state().status, cells.state().bytes, cells.gat().complete], ['failed', 0, false]);
  assert.deepEqual(diagnostics.map((d) => [d.code, d.map, d.reason]), [['ODIN_MAP_CELLS_FALLBACK', 'prt_fild08', 'MAP_CELLS_PACK']]);
  assert.ok(cells.gat().cells.every((type) => type === (TYPE.WALKABLE | TYPE.SNIPABLE)));
});

test('(c10) the body errors after the whole pack arrived (network reset): refused, all walkable', { timeout: 10000 }, async () => {
  const pack = packBytes('prt_fild08'), parts = sliced(pack, 4096), last = Math.ceil(pack.length / 4096), diagnostics = [];
  const body = new ReadableStream({
    start(controller) { for (let i = 0; i < last; i++) controller.enqueue(parts(i)); controller.error(Error('NET_RESET')); },
  });
  const cells = createOdinMapCells({ fetch: () => Promise.resolve(new Response(body)), diagnose: (d) => diagnostics.push(d) });
  cells.focus('prt_fild08', 50, 50); await cells.settled();
  assert.deepEqual([cells.state().status, cells.state().bytes, cells.gat().complete], ['failed', 0, false]);
  assert.deepEqual(diagnostics.map((d) => [d.code, d.map, d.reason]), [['ODIN_MAP_CELLS_FALLBACK', 'prt_fild08', 'NET_RESET']]);
  assert.ok(cells.gat().cells.every((type) => type === (TYPE.WALKABLE | TYPE.SNIPABLE)));
});

test('(c10) Content-Length exactly the limit: loads',{ timeout: 10000 }, async () => {
  const body = packAtLimit();
  const cells = createOdinMapCells({ fetch: () => Promise.resolve(new Response(body, { headers: { 'Content-Length': String(LIMITS.packBytes) } })) });
  cells.focus('prt_fild08', 200, 200); await cells.settled();
  assert.deepEqual([cells.state().status, cells.gat().complete], ['ready', true]);
});

test('(c10) a 512 x 512 map (rAthena MAX_MAP_SIZE, 64 blocks): loads', { timeout: 10000 }, async () => {
  const pack = encodePack(syntheticEntry('max', 512, 512, new Uint8Array(512 * 512).fill(5)));
  const cells = createOdinMapCells({ fetch: () => Promise.resolve(new Response(pack.bytes)) });
  cells.focus('max', 511, 511); await cells.settled();
  assert.deepEqual([cells.state().status, cellAt(cells.gat(), 511, 511)], ['ready', TYPE.SNIPABLE]);
});

test('(c10) eye closes while the body is still arriving: reading stops, body cancelled, nothing kept', { timeout: 10000 }, async () => {
  const pack = packBytes('prt_fild08'), diagnostics = [];
  let cells = null;
  const meter = countingBody(sliced(pack, 512), (i) => { if (i === 1) cells.close(); });
  cells = createOdinMapCells({ fetch: () => Promise.resolve(new Response(meter.body)), diagnose: (d) => diagnostics.push(d) });
  cells.focus('prt_fild08', 50, 50); await cells.settled();
  assert.ok(meter.pulled <= 2 * 512, `pulled ${meter.pulled} of ${pack.length}`);
  assert.equal(meter.cancelled, true);
  assert.deepEqual([cells.state().status, cells.state().bytes, cells.state().packBytes, diagnostics.length], ['closed', 0, 0, 0]);
  assert.equal(cells.gat(), null);
});

test('(c10) eye closes just as the body ends: the finished bytes are dropped', { timeout: 10000 }, async () => {
  const pack = packBytes('prt_fild08'), parts = sliced(pack, 4096), last = Math.ceil(pack.length / 4096), diagnostics = [];
  let cells = null;
  const meter = countingBody(parts, (i) => { if (i === last) cells.close(); });
  cells = createOdinMapCells({ fetch: () => Promise.resolve(new Response(meter.body)), diagnose: (d) => diagnostics.push(d) });
  cells.focus('prt_fild08', 50, 50); await cells.settled();
  assert.equal(meter.pulled, pack.length, 'every byte arrived before the close');
  assert.deepEqual([cells.state().status, cells.state().bytes, cells.state().packBytes, diagnostics.length], ['closed', 0, 0, 0]);
  assert.equal(cells.gat(), null);
});

test('(c7) eye closes after loading: everything released; reopening fetches again', { timeout: 10000 }, async () => {
  const calls = [];
  const cells = createOdinMapCells({ fetch: fileFetch(packs, calls) });
  cells.focus('prt_fild08', 50, 50); await cells.settled(); cells.gat();
  assert.ok(cells.state().packBytes > 0 && cells.state().residentBlocks > 0);
  cells.close();
  assert.equal(cells.gat(), null);
  assert.deepEqual([cells.state().packBytes, cells.state().residentBlocks, cells.state().windowBytes], [0, 0, 0]);
  cells.focus('prt_fild08', 50, 50); await cells.settled();
  assert.equal(calls.length, 2);
});

test('(c9) bad input asks for nothing; positions off the map still get a window holding the nearest edge', { timeout: 10000 }, async () => {
  const calls = [];
  const cells = createOdinMapCells({ fetch: fileFetch(packs, calls) });
  for (const [map, x, y] of [['../x', 1, 1], ['PRT_FILD08', 1, 1], ['', 1, 1], [null, 1, 1], [undefined, 1, 1], [12, 1, 1], ['prt_fild08', NaN, 1], ['prt_fild08', 1, Infinity]]) cells.focus(map, x, y);
  assert.equal(calls.length, 0); assert.equal(cells.gat(), null);
  cells.focus('prt_fild08', 500, 520); await cells.settled();
  let snap = cells.gat();
  assert.ok(snap.width > 0 && snap.originX + snap.width === 400 && snap.originY + snap.height === 400);
  cells.focus('prt_fild08', -100, -100); snap = cells.gat();
  assert.ok(snap.width > 0 && snap.originX === 0 && snap.originY === 0);
});

test('(c8) the window covers sight + one server walk path and never holds more than 9 blocks', { timeout: 60000 }, async () => {
  const cells = createOdinMapCells({ fetch: fileFetch(packs) });
  let most = 0;
  for (const name of ['prt_fild08', 'g8l_hub', 'gl_cas01']) {
    cells.focus(name, 0, 0); await cells.settled();
    const { width, height } = serverMap(name);
    for (let y = 0; y < height; y += 7) for (let x = 0; x < width; x += 7) {
      cells.focus(name, x, y);
      const snap = cells.gat();
      assert.ok(snap.originX <= Math.max(0, x - LIMITS.radius) && snap.originX + snap.width >= Math.min(width, x + LIMITS.radius + 1));
      assert.ok(snap.originY <= Math.max(0, y - LIMITS.radius) && snap.originY + snap.height >= Math.min(height, y + LIMITS.radius + 1));
      most = Math.max(most, cells.state().residentBlocks);
      assert.ok(cells.state().windowBytes <= LIMITS.residentBlocks * LIMITS.block ** 2);
    }
  }
  assert.equal(most, LIMITS.residentBlocks);
  assert.equal(LIMITS.radius, LIMITS.areaSize + LIMITS.maxWalkPath);
});

// (d) Generator --check: pins and every output byte.
const runCli = (args, env = {}) => spawnSync(process.execPath, [cli, ...args], { encoding: 'utf8', timeout: 110000, windowsHide: true,
  env: { ...process.env, NODE_TEST_CONTEXT: undefined, ...env } });
function temporary(fn) {
  const dir = mkdtempSync(join(tmpdir(), 'odin-map-cells-'));
  try { return fn(dir); } finally { rmSync(dir, { recursive: true, force: true }); }
}

test('(d1) --check passes on the committed outputs', { timeout: 60000 }, () => {
  const result = runCli(['--check', '--native-root', requireNative()]);
  assert.equal(result.status, 0, result.stderr);
  assert.match(result.stdout, /check OK: \d+ maps/);
});

test('(d2) --check fails on a changed byte, a missing file and an unexpected file', { timeout: 60000 }, () => temporary((dir) => {
  const out = join(dir, 'out'); mkdirSync(out);
  for (const name of readdirSync(packs)) copyFileSync(join(packs, name), join(out, name));
  const flip = Buffer.from(packBytes('prt_fild08')); flip[20] ^= 1; writeFileSync(join(out, 'prt_fild08.bin'), flip);
  let result = runCli(['--check', '--native-root', requireNative(), '--out', out]);
  assert.equal(result.status, 1); assert.match(result.stderr, /STALE 1: prt_fild08\.bin/);
  copyFileSync(join(packs, 'prt_fild08.bin'), join(out, 'prt_fild08.bin')); rmSync(join(out, 'g8l_hub.bin'));
  result = runCli(['--check', '--native-root', requireNative(), '--out', out]);
  assert.equal(result.status, 1); assert.match(result.stderr, /STALE 1: g8l_hub\.bin/);
  copyFileSync(join(packs, 'g8l_hub.bin'), join(out, 'g8l_hub.bin')); writeFileSync(join(out, 'extra.bin'), 'x');
  result = runCli(['--check', '--native-root', requireNative(), '--out', out]);
  assert.equal(result.status, 1); assert.match(result.stderr, /unexpected extra\.bin/);
}));

for (const file of ['db/re/map_cache.dat', 'db/map_cache.dat', 'db/import/map_cache.dat']) {
  test(`(d3) --check refuses a drifted pinned input: ${file}`, { timeout: 60000 }, () => temporary((dir) => {
    for (const name of ['db/import/map_cache.dat', 'db/re/map_cache.dat', 'db/map_cache.dat']) {
      mkdirSync(join(dir, name, '..'), { recursive: true }); copyFileSync(join(requireNative(), name), join(dir, name));
    }
    const ok = runCli(['--check', '--native-root', dir]);
    assert.equal(ok.status, 0, ok.stderr);
    const bytes = readFileSync(join(dir, file)), entryLength = bytes.readInt32LE(24);
    // Change one decoded cell (re-deflate the first map), so even the decoded-content pin must notice.
    const first = inflateSync(bytes.subarray(28, 28 + entryLength)); first[0] ^= 1;
    const z = deflateSync(first), head = Buffer.from(bytes.subarray(0, 28)); head.writeInt32LE(z.length, 24);
    const rest = bytes.subarray(28 + entryLength), all = Buffer.concat([head, z, rest]); all.writeUInt32LE(all.length, 0);
    writeFileSync(join(dir, file), all);
    const result = runCli(['--check', '--native-root', dir]);
    assert.equal(result.status, 1);
    assert.match(result.stderr, new RegExp(`PIN_MISMATCH ${file.replaceAll('/', '\\/').replaceAll('.', '\\.')}`));
  }));
}

test('(d4) --check without a Native root fails instead of skipping', { timeout: 30000 }, () => {
  const result = spawnSync(process.execPath, [cli, '--check'], { encoding: 'utf8', timeout: 30000, windowsHide: true,
    env: { ...process.env, NODE_TEST_CONTEXT: undefined, G108_NATIVE_ROOT: '', GHOST_ISLAND_NATIVE_ROOT: '' } });
  assert.equal(result.status, 1); assert.match(result.stderr, /NATIVE_ROOT_REQUIRED/);
});

test('(d5) the generator refuses a pack above the loader limit', () => {
  // Odd columns walls: every cell of every block (row-major, 64 wide) is its own run, the largest pack a 512 x 512 map can make.
  const raw = new Uint8Array(512 * 512); for (let i = 0; i < raw.length; i++) raw[i] = i & 1;
  assert.throws(() => encodePack(syntheticEntry('checker', 512, 512, raw)), /pack 263184 > 262144/);
});

test('(d6) the generator refuses cells that do not fill width x height', () => {
  assert.throws(() => encodePack(syntheticEntry('short', 3, 2, [0, 0, 0, 0, 0])), /decoded 5 != 3x2/);
});

test('(d7) the generator refuses unsafe or unknown map ids', () => {
  const merged = new Map([['ok', { ...syntheticEntry('ok', 1, 1, [0]), source: 'x' }]]);
  assert.throws(() => buildOutputs(merged, [], ['../ok']), /unsafe map id/);
  assert.throws(() => buildOutputs(merged, [], ['missing']), /missing: not in any pinned map_cache/);
  assert.ok(buildOutputs(merged, [], ['ok']).has('ok.bin'));
});

test('(d8) truncated or broken map_cache entries are refused', () => {
  const one = (name, width, height, cells) => {
    const z = deflateSync(Buffer.from(cells)), head = Buffer.alloc(28);
    head.writeUInt16LE(1, 4); head.write(name, 8, 'latin1'); head.writeInt16LE(width, 20); head.writeInt16LE(height, 22); head.writeInt32LE(z.length, 24);
    const all = Buffer.concat([head, z]); all.writeUInt32LE(all.length, 0); return all;
  };
  const good = one('m', 1, 1, [0]);
  assert.equal(parseMapCacheFile(good)[0].name, 'm');
  assert.throws(() => parseMapCacheFile(good.subarray(0, 20)), /truncated/);
  assert.throws(() => parseMapCacheFile(good.subarray(0, good.length - 1)), /entry 0 invalid/);
  assert.throws(() => parseMapCacheFile(one('m', 0, 1, [])), /entry 0 invalid/);
  assert.throws(() => parseMapCacheFile(one('', 1, 1, [0])), /entry 0 invalid/);
  assert.throws(() => parseMapCacheFile(one('m', 1, 0, [])), /entry 0 invalid/);
  const empty = Buffer.from(good); empty.writeInt32LE(0, 24);
  assert.throws(() => parseMapCacheFile(empty), /entry 0 invalid/);
});

test('(d9) a map in two caches comes from the first in rAthena order', () => temporary((dir) => {
  const cache = (cells) => {
    const z = deflateSync(Buffer.from(cells)), head = Buffer.alloc(28);
    head.writeUInt16LE(1, 4); head.write('dup', 8, 'latin1'); head.writeInt16LE(2, 20); head.writeInt16LE(1, 22); head.writeInt32LE(z.length, 24);
    const all = Buffer.concat([head, z]); all.writeUInt32LE(all.length, 0); return all;
  };
  const pins = [];
  for (const [path, cells] of [['first.dat', [0, 1]], ['second.dat', [1, 1]]]) {
    const bytes = cache(cells); writeFileSync(join(dir, path), bytes);
    pins.push({ path, pin: 'file', sha256: createHash('sha256').update(bytes).digest('hex') });
  }
  const { merged } = loadPinnedCaches(dir, pins);
  assert.equal(merged.get('dup').source, 'first.dat');
  assert.deepEqual([...inflateSync(merged.get('dup').compressed)], [0, 1]);
}));

test('(d10) --write reproduces the committed packs, recomputes the selection when asked, and drops stale packs', { timeout: 120000 }, () => temporary((dir) => {
  const out = join(dir, 'out'); mkdirSync(out);
  writeFileSync(join(out, 'index.json'), JSON.stringify({ selection: { maps: ['g8l_hub'] } }));
  writeFileSync(join(out, 'stale.bin'), 'x'); writeFileSync(join(out, 'notes.txt'), 'kept');
  let result = runCli(['--write', '--native-root', requireNative(), '--out', out]);
  assert.equal(result.status, 0, result.stderr);
  assert.deepEqual(readdirSync(out).sort(), ['g8l_hub.bin', 'index.json', 'notes.txt']);
  assert.deepEqual(readFileSync(join(out, 'g8l_hub.bin')), packBytes('g8l_hub'));
  result = runCli(['--write', '--select', '--native-root', requireNative(), '--out', out]);
  assert.equal(result.status, 0, result.stderr);
  const selected = JSON.parse(readFileSync(join(out, 'index.json'), 'utf8')).selection.maps;
  assert.ok(selected.includes('prt_fild08') && selected.includes('g8l_hub') && selected.length > 100, selected.length);
  // hub-splendide: g8l_hub is now also a projection row, so the explore-reachable maps are told apart by the whole committed selection.
  assert.deepEqual(selected, JSON.parse(readFileSync(join(packs, 'index.json'), 'utf8')).selection.maps);
  assert.deepEqual(selected, [...selected].sort((a, b) => (a < b ? -1 : a > b ? 1 : 0)));
  for (const name of ['prt_fild08', 'g8l_hub']) assert.deepEqual(readFileSync(join(out, name + '.bin')), packBytes(name));
  rmSync(join(out, 'index.json'));
  result = runCli(['--write', '--native-root', requireNative(), '--out', out]);
  assert.equal(result.status, 0, result.stderr);
  const computed = JSON.parse(readFileSync(join(out, 'index.json'), 'utf8')).selection.maps;
  assert.deepEqual(computed, selected, 'no recorded list: the selection is computed');
}));

test('(d11) no mode is a usage error; --check without a recorded list is an error', { timeout: 30000 }, () => temporary((dir) => {
  let result = runCli([]);
  assert.equal(result.status, 1); assert.match(result.stderr, /usage: --check \| --write/);
  result = runCli(['--check', '--native-root', requireNative(), '--out', dir]);
  assert.equal(result.status, 1); assert.match(result.stderr, /MISSING_INDEX/);
}));

test('(d12) --native-root works as the first argument (no env fallback)', { timeout: 60000 }, () => {
  const result = runCli(['--native-root', requireNative(), '--check'], { G108_NATIVE_ROOT: '', GHOST_ISLAND_NATIVE_ROOT: '' });
  assert.equal(result.status, 0, result.stderr);
  assert.match(result.stdout, /check OK/);
});

test('(d13) --write into a directory that does not exist yet creates it', { timeout: 120000 }, () => temporary((dir) => {
  const out = join(dir, 'new', 'deeper');
  const result = runCli(['--write', '--native-root', requireNative(), '--out', out]);
  assert.equal(result.status, 0, result.stderr);
  assert.deepEqual(readFileSync(join(out, 'prt_fild08.bin')), packBytes('prt_fild08'));
  assert.deepEqual(JSON.parse(readFileSync(join(out, 'index.json'), 'utf8')).selection.maps,
    JSON.parse(readFileSync(join(packs, 'index.json'), 'utf8')).selection.maps);
}));

// A server's import cache is the old one plus the hub (krm-rollover-admission.mjs:788-796): its file never matches the pin,
// so the server check compares each recorded map's cells.
test('(d14) --verify-maps: other maps in the import cache pass; a changed or missing recorded map fails by name', { timeout: 120000 }, () => temporary((dir) => {
  const out = join(dir, 'packs'); mkdirSync(out);
  for (const name of readdirSync(packs)) copyFileSync(join(packs, name), join(out, name));
  for (const name of ['db/re/map_cache.dat', 'db/map_cache.dat']) {
    mkdirSync(join(dir, name, '..'), { recursive: true }); copyFileSync(join(requireNative(), name), join(dir, name));
  }
  mkdirSync(join(dir, 'db/import'), { recursive: true });
  const [hub] = parseMapCacheFile(readFileSync(join(requireNative(), 'db/import/map_cache.dat')));
  const other = syntheticEntry('other_map', 2, 2, [1, 1, 1, 1]);
  const changed = inflateSync(hub.compressed); changed[1 + hub.width] ^= 1; // always a different gat value
  const verify = (entries) => {
    writeFileSync(join(dir, 'db/import/map_cache.dat'), cacheFile(entries));
    return runCli(['--verify-maps', '--native-root', dir, '--out', out]);
  };
  let result = verify([other, hub]);
  assert.equal(result.status, 0, result.stderr);
  assert.deepEqual(result.stdout.trim().split('\n'), [`odin-map-cells verify-maps OK: ${readdirSync(packs).length - 1} maps`]);
  assert.match(runCli(['--check', '--native-root', dir, '--out', out]).stderr, /PIN_MISMATCH db\/import\/map_cache\.dat/);
  result = verify([other, { ...hub, compressed: deflateSync(changed) }]);
  assert.equal(result.status, 1); assert.match(result.stderr, /MAP_DRIFT 1: g8l_hub$/m);
  result = verify([other]);
  assert.equal(result.status, 1); assert.match(result.stderr, /MAP_DRIFT 1: g8l_hub$/m);
  assert.deepEqual(readFileSync(join(out, 'g8l_hub.bin')), packBytes('g8l_hub'), 'verify never writes');
}));

test('(d16) without --native-root the Native root comes from G108_NATIVE_ROOT, then GHOST_ISLAND_NATIVE_ROOT', { timeout: 120000 }, () => {
  for (const env of [{ G108_NATIVE_ROOT: requireNative(), GHOST_ISLAND_NATIVE_ROOT: '' }, { G108_NATIVE_ROOT: undefined, GHOST_ISLAND_NATIVE_ROOT: requireNative() }]) {
    const result = runCli(['--check'], env);
    assert.equal(result.status, 0, result.stderr);
    assert.match(result.stdout, /check OK/);
  }
});

test('(d15) importing the generator runs nothing', { timeout: 30000 }, () => {
  const result = spawnSync(process.execPath, ['--input-type=module', '-e', `await import(${JSON.stringify(pathToFileURL(cli).href)})`],
    { encoding: 'utf8', timeout: 30000, windowsHide: true, env: { ...process.env, NODE_TEST_CONTEXT: undefined } });
  assert.deepEqual([result.status, result.stdout, result.stderr], [0, '', '']);
});
