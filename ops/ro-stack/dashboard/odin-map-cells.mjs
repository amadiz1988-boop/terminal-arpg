// G8L-211: real map obstacles for the ported Legacy PathFinding. Data comes from Native's own map_cache (the cells path.cpp walks on),
// packed by scripts/gen-odin-map-cells.mjs. Only the eye asks for it (first focus after opening); close or a map change drops everything.
// Static HTTP exception (CONNECTION §four exceptions #2): one GET per map, no timer, no polling.

// Legacy Renderer/Map/Altitude.js:359-364 (copied there from Loaders/Altitude.js:22-27).
export const TYPE = Object.freeze({ NONE: 1, WALKABLE: 2, WATER: 4, SNIPABLE: 8 });
// Two bits per cell are enough: Legacy's TYPE_TABLE (Renderer/Map/Altitude.js:375-382) yields only these four values for rAthena's 0..6.
export const CODE_TYPES = Object.freeze([TYPE.NONE, TYPE.SNIPABLE, TYPE.WALKABLE | TYPE.SNIPABLE, TYPE.WALKABLE | TYPE.SNIPABLE | TYPE.WATER]);
// Not loaded yet, or the load failed: every cell walks, exactly what the port had before this data existed.
export const FALLBACK_TYPE = TYPE.WALKABLE | TYPE.SNIPABLE;
// block: 64 cells a side. radius: rAthena area_size 14 (conf/battle/client.conf:39) + MAX_WALKPATH 32 (path.hpp:14) — an entity at the edge
// of sight walking a server path never leaves it. 2*46+1 = 93 cells <= 2*64+1, so the window spans at most 3 blocks an axis: 9 resident.
// mapCells: rAthena MAX_MAP_SIZE 512*512 (src/map/map.hpp:82); map_readfromcache drops any bigger map (map.cpp:3713-3717).
export const LIMITS = Object.freeze({ block: 64, areaSize: 14, maxWalkPath: 32, radius: 46, residentBlocks: 9, packBytes: 256 * 1024,
  mapCells: 512 * 512 });
export const MAGIC = 0x31434d4f; // 'OMC1' little-endian
export const HEADER_BYTES = 16, ENTRY_BYTES = 16, STORED = 4;

// rAthena map_gat2cell (src/map/map.cpp:3296-3313): the server's walkable/shootable/water per gat value; unknown values are all-zero cells.
export function cellCode(gat) {
  switch (gat) {
    case 0: case 2: case 4: case 6: return 2;
    case 3: return 3;
    case 5: return 1;
    default: return 0;
  }
}

export function fnv1a(bytes) {
  let hash = 0x811c9dc5;
  for (let i = 0; i < bytes.length; i++) hash = Math.imul(hash ^ bytes[i], 0x01000193);
  return hash >>> 0;
}

// Header: 'OMC1' u16 width u16 height u8 block u8 0 u16 blocksX u16 blocksY u16 0, then one 16-byte entry per block (row-major):
// u8 kind (0..3 the whole block is that code, 4 stored) u8[3] 0 u32 offset u32 length u32 fnv1a(codes). Stored blocks are runs:
// one byte per run, code << 6 | (length - 1), row-major inside the block.
export function readPack(bytes) {
  // Short headers and tables throw RangeError from the DataView reads; the caller treats every throw alike.
  // The bytes are already capped by bodyBytes; the map-size cap keeps the load-time check of every block to one legal map's cells.
  const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
  const width = view.getUint16(4, true), height = view.getUint16(6, true), block = view.getUint8(8);
  const blocksX = view.getUint16(10, true), blocksY = view.getUint16(12, true);
  if (view.getUint32(0, true) !== MAGIC || block !== LIMITS.block || !width || !height || width * height > LIMITS.mapCells ||
      blocksX !== Math.ceil(width / block) || blocksY !== Math.ceil(height / block)) throw Error('MAP_CELLS_PACK');
  return { bytes, view, width, height, blocksX, blocksY, payload: HEADER_BYTES + blocksX * blocksY * ENTRY_BYTES };
}

// One block as Legacy cell types, row-major in the block's own width; throws on any run or hash mismatch.
export function readBlock(pack, bx, by) {
  const at = HEADER_BYTES + (by * pack.blocksX + bx) * ENTRY_BYTES, kind = pack.view.getUint8(at);
  const bw = Math.min(LIMITS.block, pack.width - bx * LIMITS.block), bh = Math.min(LIMITS.block, pack.height - by * LIMITS.block);
  const codes = new Uint8Array(bw * bh);
  if (kind < STORED) codes.fill(kind);
  else if (kind === STORED) {
    const offset = pack.payload + pack.view.getUint32(at + 4, true), end = offset + pack.view.getUint32(at + 8, true);
    let filled = 0;
    // Bytes past the file read as undefined (a 1-run of code 0); the overflow test bounds a forged length to one block.
    for (let i = offset; i < end; i++) {
      const run = (pack.bytes[i] & 63) + 1;
      if (filled + run > codes.length) throw Error('MAP_CELLS_BLOCK');
      codes.fill(pack.bytes[i] >> 6, filled, filled + run); filled += run;
    }
    // A short run list leaves code-0 cells, which the hash catches unless they really were code 0.
    if (fnv1a(codes) !== pack.view.getUint32(at + 12, true)) throw Error('MAP_CELLS_BLOCK');
  } else throw Error('MAP_CELLS_BLOCK');
  for (let i = 0; i < codes.length; i++) codes[i] = CODE_TYPES[codes[i]];
  return { width: bw, height: bh, types: codes };
}

export const mapCellsUrl = (map) => `/ro/data/odin-map-cells/${map}.bin`;
const validMap = (map) => typeof map === 'string' && /^[a-z0-9_@-]{1,24}$/.test(map);

// Bound the bytes actually read, not just a possibly absent Content-Length: the dashboard's static route answers chunked
// (static-content.mjs:48-49). Same as odin-ground.js bytes(): cancel the body once it passes the limit or the eye lets go.
async function bodyBytes(response, signal) {
  const reader = response.body.getReader(), chunks = [];
  let size = 0;
  try {
    for (let part = await reader.read(); !part.done; part = await reader.read()) {
      size += part.value.byteLength;
      if (signal.aborted || size > LIMITS.packBytes) throw Error('MAP_CELLS_PACK');
      chunks.push(part.value);
    }
  } catch (error) { await reader.cancel().catch(() => {}); throw error; }
  const out = new Uint8Array(size);
  let at = 0;
  for (const chunk of chunks) { out.set(chunk, at); at += chunk.byteLength; }
  return out;
}

// A snapshot is what Legacy PathFinding.setGat takes (Utils/PathFinding.js:190: {width, height, cells, types}) plus the window origin:
// cells cover [originX, originX + width) x [originY, originY + height), so the adapter searches with x - originX / y - originY.
// Snapshots never change after they are handed out; a new window or a finished load makes a new one, so one search sees one snapshot.
export function createOdinMapCells(options = {}) {
  const fetcher = options.fetch ?? globalThis.fetch?.bind(globalThis);
  const diagnose = options.diagnose ?? (() => {});
  let map = null, status = 'closed', pack = null, controller = null, pending = null;
  let x = 0, y = 0, snapshot = null, snapshotKey = '', residentBlocks = 0;
  let requests = 0, bytes = 0;
  const diagnosed = new Set();

  function release() {
    controller?.abort(); controller = null;
    pack = null; snapshot = null; snapshotKey = '';
  }
  function fail(name, reason) {
    status = 'failed';
    if (!diagnosed.has(name)) { diagnosed.add(name); diagnose({ code: 'ODIN_MAP_CELLS_FALLBACK', map: name, reason }); }
  }
  function load(name) {
    // release() aborts the controller on every map change and on close, so an unaborted token is the current request.
    const token = new AbortController(); controller = token; requests++;
    const current = () => !token.signal.aborted;
    pending = (async () => {
      try {
        const response = await fetcher(mapCellsUrl(name), { signal: token.signal });
        if (!response.ok || Number(response.headers.get('Content-Length')) > LIMITS.packBytes) throw Error('MAP_CELLS_HTTP');
        const raw = await bodyBytes(response, token.signal);
        if (!current()) return;
        const next = readPack(raw);
        // Every block is checked once here, so a later window change cannot fail halfway through a walk.
        for (let by = 0; by < next.blocksY; by++) for (let bx = 0; bx < next.blocksX; bx++) readBlock(next, bx, by);
        bytes += raw.byteLength; pack = next; status = 'ready'; snapshot = null; snapshotKey = '';
      } catch (error) {
        if (current()) fail(name, String(error?.message ?? error));
      }
    })();
  }
  // Called with the viewer's position whenever sight moves it; only the open eye calls it.
  function focus(nextMap, nextX, nextY) {
    if (!validMap(nextMap) || !Number.isFinite(nextX) || !Number.isFinite(nextY)) return;
    x = Math.max(0, Math.floor(nextX)); y = Math.max(0, Math.floor(nextY));
    if (nextMap === map) return;
    // A failed map stays on the fallback until the eye leaves it; coming back asks once more.
    release(); map = nextMap; status = 'loading'; load(nextMap);
  }
  // Blocks covering [x - radius, x + radius] (clipped to the map once its size is known).
  function windowFor() {
    const b = LIMITS.block, r = LIMITS.radius;
    const maxX = pack ? pack.width - 1 : x + r, maxY = pack ? pack.height - 1 : y + r;
    const cx = Math.min(x, maxX), cy = Math.min(y, maxY);
    const bx0 = Math.floor(Math.max(0, cx - r) / b), bx1 = Math.floor(Math.min(maxX, cx + r) / b);
    const by0 = Math.floor(Math.max(0, cy - r) / b), by1 = Math.floor(Math.min(maxY, cy + r) / b);
    return { bx0, bx1, by0, by1 };
  }
  function gat() {
    if (status === 'closed') return null;
    const w = windowFor(), key = `${w.bx0},${w.bx1},${w.by0},${w.by1}`;
    if (snapshot && key === snapshotKey) return snapshot;
    const b = LIMITS.block, originX = w.bx0 * b, originY = w.by0 * b;
    const width = (pack ? Math.min(pack.width, (w.bx1 + 1) * b) : (w.bx1 + 1) * b) - originX;
    const height = (pack ? Math.min(pack.height, (w.by1 + 1) * b) : (w.by1 + 1) * b) - originY;
    const cells = new Uint8Array(width * height);
    if (!pack) cells.fill(FALLBACK_TYPE);
    else for (let by = w.by0; by <= w.by1; by++) for (let bx = w.bx0; bx <= w.bx1; bx++) {
      const part = readBlock(pack, bx, by), left = bx * b - originX, top = by * b - originY;
      for (let row = 0; row < part.height; row++) cells.set(part.types.subarray(row * part.width, (row + 1) * part.width), left + (top + row) * width);
    }
    residentBlocks = (w.bx1 - w.bx0 + 1) * (w.by1 - w.by0 + 1);
    snapshot = Object.freeze({ map, width, height, cells, types: TYPE, originX, originY, complete: Boolean(pack) });
    snapshotKey = key;
    return snapshot;
  }
  function close() { release(); map = null; status = 'closed'; }
  return Object.freeze({ focus, gat, close, settled: () => pending ?? Promise.resolve(),
    state: () => ({ map, status, requests, bytes, packBytes: pack?.bytes.byteLength ?? 0,
      residentBlocks: snapshot ? residentBlocks : 0, windowBytes: snapshot?.cells.byteLength ?? 0 }) });
}
