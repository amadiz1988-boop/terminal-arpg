// Every judgment in the odin-map-cells loader and generator, deleted or flipped in memory, must turn test-odin-map-cells.mjs red.
// The hook rides NODE_OPTIONS so the generator CLI the suite spawns runs the same mutant.
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { pathToFileURL } from 'node:url';
import { resolve } from 'node:path';
import { test } from 'node:test';

const loader = pathToFileURL(resolve(import.meta.dirname, '../ops/ro-stack/dashboard/odin-map-cells.mjs')).href;
const gen = pathToFileURL(resolve(import.meta.dirname, 'gen-odin-map-cells.mjs')).href;
const suite = resolve(import.meta.dirname, 'test-odin-map-cells.mjs');
// [name, file, from, to, test-name pattern]
const mutants = [
  ['gat-water-dry', loader, 'case 3: return 3;', 'case 3: return 2;', '^\\((a|b)'],
  ['gat-gap-wall', loader, 'case 5: return 1;', 'case 5: return 0;', '^\\(b'],
  ['gat-unknown-walks', loader, 'default: return 0;', 'default: return 2;', '^\\(b'],
  ['gat-6-dropped', loader, 'case 0: case 2: case 4: case 6: return 2;', 'case 0: case 2: case 4: return 2;', '^\\(b'],
  ['code-types-swapped', loader, '[TYPE.NONE, TYPE.SNIPABLE,', '[TYPE.SNIPABLE, TYPE.NONE,', '^\\(b'],
  ['fallback-walls', loader, 'FALLBACK_TYPE = TYPE.WALKABLE | TYPE.SNIPABLE;', 'FALLBACK_TYPE = TYPE.NONE;', '^\\(c'],
  ['radius-sight-only', loader, 'radius: 46', 'radius: 14', '^\\(c'],
  ['resident-cap-16', loader, 'residentBlocks: 9', 'residentBlocks: 16', '^\\(c8'],
  ['fnv-prime', loader, '0x01000193', '0x01000197', '^\\((a|d1)'],
  ['body-limit-off', loader, 'if (signal.aborted || size > LIMITS.packBytes) throw', 'if (signal.aborted) throw', '^\\(c10'],
  ['body-limit-ge', loader, 'size > LIMITS.packBytes) throw', 'size >= LIMITS.packBytes) throw', '^\\(c10'],
  ['body-abort-unchecked', loader, 'if (signal.aborted || size >', 'if (size >', '^\\(c10'],
  ['body-cancel-dropped', loader, 'await reader.cancel().catch(() => {}); throw error;', 'throw error;', '^\\(c10'],
  ['body-chunks-dropped', loader, 'chunks.push(part.value);', '', '^\\((a|c3)'],
  ['body-offset-stuck', loader, 'out.set(chunk, at); at += chunk.byteLength;', 'out.set(chunk, at);', '^\\(c10'],
  ['body-length-ignored', loader, 'size += part.value.byteLength;', '', '^\\((a|c10)'],
  ['map-size-unchecked', loader, ' || width * height > LIMITS.mapCells', '', '^\\(c4'],
  ['map-size-ge', loader, 'width * height > LIMITS.mapCells', 'width * height >= LIMITS.mapCells', '^\\(c10'],
  ['content-length-ge', loader, "Number(response.headers.get('Content-Length')) > LIMITS.packBytes", "Number(response.headers.get('Content-Length')) >= LIMITS.packBytes", '^\\(c10'],
  ['fail-status-kept', loader, "status = 'failed';", '', '^\\(c4'],
  ['gat-0-dropped', loader, 'case 0: case 2: case 4: case 6: return 2;', 'case 2: case 4: case 6: return 2;', '^\\((a|b)'],
  ['gat-2-dropped', loader, 'case 0: case 2: case 4: case 6: return 2;', 'case 0: case 4: case 6: return 2;', '^\\(b'],
  ['gat-4-dropped', loader, 'case 0: case 2: case 4: case 6: return 2;', 'case 0: case 2: case 6: return 2;', '^\\(b'],
  ['fnv-signed', loader, 'return hash >>> 0;', 'return hash;', '^\\((a|c4|d1)'],
  ['zero-width-only', loader, '!width || !height ||', '!height ||', '^\\(c4'],
  ['zero-height-only', loader, '!width || !height ||', '!width ||', '^\\(c4'],
  ['finite-x-only', loader, ' || !Number.isFinite(nextX)', '', '^\\(c9'],
  ['finite-y-only', loader, ' || !Number.isFinite(nextY)', '', '^\\(c9'],
  ['kind-le-stored', loader, 'if (kind < STORED) codes.fill(kind);', 'if (kind <= STORED) codes.fill(kind);', '^\\((a|b|c)'],
  ['stored-ge', loader, 'else if (kind === STORED) {', 'else if (kind >= STORED) {', '^\\(c4'],
  ['run-loop-le', loader, 'for (let i = offset; i < end; i++) {', 'for (let i = offset; i <= end; i++) {', '^\\((a|b|c)'],
  ['run-overflow-ge', loader, 'if (filled + run > codes.length)', 'if (filled + run >= codes.length)', '^\\((a|b|c)'],
  ['maxX-unclipped', loader, 'const maxX = pack ? pack.width - 1 : x + r', 'const maxX = x + r', '^\\(c'],
  ['maxY-unclipped', loader, 'maxY = pack ? pack.height - 1 : y + r', 'maxY = y + r', '^\\(c'],
  ['snapshot-key-ignored', loader, 'if (snapshot && key === snapshotKey) return snapshot;', 'if (snapshot) return snapshot;', '^\\(c'],
  ['resident-unconditional', loader, 'residentBlocks: snapshot ? residentBlocks : 0', 'residentBlocks: residentBlocks', '^\\(c'],
  ['window-bytes-kept', loader, 'windowBytes: snapshot?.cells.byteLength ?? 0', 'windowBytes: 1', '^\\(c'],
  ['magic-unchecked', loader, 'view.getUint32(0, true) !== MAGIC || ', '', '^\\(c4'],
  ['block-size-unchecked', loader, 'block !== LIMITS.block || ', '', '^\\(c4'],
  ['zero-size-accepted', loader, '!width || !height ||', '', '^\\(c4'],
  ['blocks-x-unchecked', loader, 'blocksX !== Math.ceil(width / block) || ', '', '^\\(c4'],
  ['blocks-y-unchecked', loader, ' || blocksY !== Math.ceil(height / block)', '', '^\\(c4'],
  ['run-overflow-unbounded', loader, "if (filled + run > codes.length) throw Error('MAP_CELLS_BLOCK');", '', '^\\(c4\\) fetch fails \\(forged run'],
  ['hash-unchecked', loader, 'if (fnv1a(codes) !== pack.view.getUint32(at + 12, true)) throw', 'if (false) throw', '^\\(c4'],
  ['unknown-kind-accepted', loader, "} else throw Error('MAP_CELLS_BLOCK');", '}', '^\\(c4'],
  ['uniform-kind-ignored', loader, 'if (kind < STORED) codes.fill(kind);', 'if (kind < STORED) codes.fill(0);', '^\\(b2'],
  ['http-status-ignored', loader, '!response.ok || ', '', '^\\(c4'],
  ['content-length-ignored', loader, " || Number(response.headers.get('Content-Length')) > LIMITS.packBytes", '', '^\\(c4'],
  ['late-bytes-kept', loader, "if (!current()) return;\n        const next = readPack(raw);", 'const next = readPack(raw);', '^\\(c(5|10)'],
  ['late-error-kept', loader, 'if (current()) fail(name', 'if (true) fail(name', '^\\(c(5|6)'],
  ['blocks-not-prechecked', loader, 'for (let by = 0; by < next.blocksY; by++) for (let bx = 0; bx < next.blocksX; bx++) readBlock(next, bx, by);', '', '^\\(c4'],
  ['stale-snapshot-after-load', loader, "pack = next; status = 'ready'; snapshot = null; snapshotKey = '';", "pack = next; status = 'ready';", '^\\(c2'],
  ['diagnose-every-time', loader, 'if (!diagnosed.has(name))', 'if (true)', '^\\(c4'],
  ['bytes-uncounted', loader, 'bytes += raw.byteLength; ', '', '^\\(c3'],
  ['map-id-unchecked', loader, 'if (!validMap(nextMap) || ', 'if (', '^\\(c9'],
  ['position-unchecked', loader, ' || !Number.isFinite(nextX) || !Number.isFinite(nextY)', '', '^\\(c9'],
  ['negative-unclamped', loader, 'x = Math.max(0, Math.floor(nextX)); y = Math.max(0, Math.floor(nextY));', 'x = Math.floor(nextX); y = Math.floor(nextY);', '^\\(c9'],
  ['same-map-refetch', loader, 'if (nextMap === map) return;', '', '^\\(c2'],
  ['no-abort-on-change', loader, 'controller?.abort(); controller = null;', 'controller = null;', '^\\(c(5|6)'],
  ['edge-unclamped', loader, 'const cx = Math.min(x, maxX), cy = Math.min(y, maxY);', 'const cx = x, cy = y;', '^\\(c9'],
  ['window-left-short', loader, 'Math.floor(Math.max(0, cx - r) / b)', 'Math.floor(Math.max(0, cx - r + 1) / b)', '^\\(c8'],
  ['window-right-short', loader, 'Math.floor(Math.min(maxX, cx + r) / b)', 'Math.floor(Math.min(maxX, cx + r - 1) / b)', '^\\(c8'],
  ['window-top-short', loader, 'Math.floor(Math.max(0, cy - r) / b)', 'Math.floor(Math.max(0, cy - r + 1) / b)', '^\\(c8'],
  ['window-bottom-short', loader, 'Math.floor(Math.min(maxY, cy + r) / b)', 'Math.floor(Math.min(maxY, cy + r - 1) / b)', '^\\(c8'],
  ['snapshot-uncached', loader, 'if (snapshot && key === snapshotKey) return snapshot;', '', '^\\(c3'],
  ['closed-still-serves', loader, "if (status === 'closed') return null;", '', '^\\(c1'],
  ['width-unclipped', loader, 'Math.min(pack.width, (w.bx1 + 1) * b)', '(w.bx1 + 1) * b', '^\\(c6'],
  ['height-unclipped', loader, 'Math.min(pack.height, (w.by1 + 1) * b)', '(w.by1 + 1) * b', '^\\(c6'],
  ['fallback-unfilled', loader, 'if (!pack) cells.fill(FALLBACK_TYPE);', 'if (!pack) cells.fill(0);', '^\\(c2'],
  ['close-keeps-fetch', loader, "function close() { release(); map = null;", 'function close() { map = null;', '^\\(c5'],
  ['close-keeps-map', loader, "release(); map = null; status = 'closed';", "release(); status = 'closed';", '^\\(c7'],
  ['resident-miscounted', loader, '* (w.by1 - w.by0 + 1);', '* (w.by1 - w.by0 + 2);', '^\\(c8'],
  ['complete-always', loader, 'complete: Boolean(pack)', 'complete: true', '^\\(c2'],
  ['parse-truncated-header', gen, "if (offset + 20 > bytes.length) throw Error('map_cache truncated');", '', '^\\(d8'],
  ['parse-no-name', gen, 'if (!name || width <= 0', 'if (width <= 0', '^\\(d8'],
  ['parse-zero-width', gen, 'width <= 0 || height <= 0', 'height <= 0', '^\\(d8'],
  ['parse-zero-height', gen, ' || height <= 0 || length <= 0', ' || length <= 0', '^\\(d8'],
  ['parse-zero-length', gen, ' || length <= 0 || end > bytes.length', ' || end > bytes.length', '^\\(d8'],
  ['parse-past-end', gen, ' || end > bytes.length) throw', ') throw', '^\\(d8'],
  ['pin-unchecked', gen, 'if (pinned && actual !== pin.sha256) throw', 'if (pinned && false) throw', '^\\(d3'],
  ['import-pinned-by-bytes', gen, "pin.pin === 'file' ? sha256(bytes) : decodedDigest(maps)", 'sha256(bytes)', '^\\(d1'],
  ['last-cache-wins', gen, 'if (!merged.has(map.name)) merged.set', 'merged.set', '^\\(d9'],
  ['cells-size-unchecked', gen, 'if (cells.length !== entry.width * entry.height) throw', 'if (false) throw', '^\\(d6'],
  ['uniform-blocks-stored', gen, 'if (codes.every((code) => code === codes[0])) {', 'if (false) {', '^\\(d1'],
  ['run-cap-65', gen, 'run < 64) run++;', 'run < 65) run++;', '^\\(d1'],
  ['pack-limit-unchecked', gen, 'if (bytes.length > LIMITS.packBytes) throw', 'if (false) throw', '^\\(d5'],
  ['unsafe-id-accepted', gen, 'if (!/^[a-z0-9_@-]{1,24}$/.test(name)) throw', 'if (false) throw', '^\\(d7'],
  ['unknown-map-accepted', gen, "if (!entry) throw Error(`${name}: not in any pinned map_cache`);", '', '^\\(d7'],
  ['selection-unsorted', gen, '.sort((a, b) => (a < b ? -1 : a > b ? 1 : 0));', ';', '^\\(d10'],
  ['no-mode-accepted', gen, "if (!mode) throw Error('usage:", "if (false) throw Error('usage:", '^\\(d11'],
  ['native-root-optional', gen, "if (!nativeRoot) throw Error('NATIVE_ROOT_REQUIRED", "if (false) throw Error('NATIVE_ROOT_REQUIRED", '^\\(d4'],
  ['select-flag-ignored', gen, "(argv.includes('--select') || !recorded)", '!recorded', '^\\(d10'],
  ['unrecorded-not-selected', gen, "(argv.includes('--select') || !recorded)", "argv.includes('--select')", '^\\(d10'],
  ['missing-index-accepted', gen, 'if (!maps) throw Error(`MISSING_INDEX', 'if (false) throw Error(`MISSING_INDEX', '^\\(d11'],
  ['check-missing-unnoticed', gen, 'if (!present.includes(name) || !readFileSync', 'if (!readFileSync', '^\\(d2'],
  ['check-bytes-unchecked', gen, ' || !readFileSync(join(out, name)).equals(bytes)) drift.push(name);', ') drift.push(name);', '^\\(d2'],
  ['check-extra-unnoticed', gen, 'for (const name of present) if (!files.has(name)) drift.push(', 'for (const name of present) if (false) drift.push(', '^\\(d2'],
  ['check-drift-ignored', gen, 'if (drift.length) throw Error(`STALE', 'if (false) throw Error(`STALE', '^\\(d2'],
  ['write-keeps-stale', gen, "if (name.endsWith('.bin')) rmSync", 'if (false) rmSync', '^\\(d10'],
  ['arg-index-gt0', gen, 'return i >= 0 ? argv[i + 1] : undefined;', 'return i > 0 ? argv[i + 1] : undefined;', '^\\(d12'],
  ['present-exists', gen, 'existsSync(out) ? readdirSync(out) : []', 'readdirSync(out)', '^\\(d13'],
  ['encode-run-any', gen, 'while (codes[i + run] === codes[i] && run < 64) run++;', 'while (codes[i + run] !== undefined && run < 64) run++;', '^\\(d1'],
  ['check-mode-selects', gen, "mode === 'write' && (argv.includes('--select') || !recorded)", "(argv.includes('--select') || !recorded)", '^\\(d'],
  ['main-guard', gen, "if (import.meta.url === pathToFileURL(process.argv[1] ?? '').href) {", 'if (true) {', '^\\(d15'],
  ['recorded-exists', gen, "existsSync(join(out, 'index.json')) ?", 'true ?', '^\\(d'],
  ['check-mode-flag', gen, "argv.includes('--check') ? 'check' :", "true ? 'check' :", '^\\(d11'],
  ['verify-mode-dropped', gen, "argv.includes('--verify-maps') ? 'verify' : null", 'null', '^\\(d14'],
  ['verify-pinned', gen, "{ pinned: mode !== 'verify' }", '{ pinned: true }', '^\\(d14'],
  ['pin-flag-ignored', gen, 'if (pinned && actual !== pin.sha256) throw', 'if (actual !== pin.sha256) throw', '^\\(d14'],
  ['pin-flag-everywhere', gen, "{ pinned: mode !== 'verify' }", '{ pinned: false }', '^\\(d3'],
  ['verify-missing-map-unnoticed', gen, '!merged.has(name) || !encodePack', '!encodePack', '^\\(d14'],
  ['verify-cells-unchecked', gen, ' || !encodePack(merged.get(name)).bytes.equals(readFileSync(join(out, `${name}.bin`)))', '', '^\\(d14'],
  ['verify-drift-ignored', gen, 'if (drift.length) throw Error(`MAP_DRIFT', 'if (false) throw Error(`MAP_DRIFT', '^\\(d14'],
  ['verify-falls-through', gen, "log(`odin-map-cells verify-maps OK: ${maps.length} maps`);\n    return;", 'log(`odin-map-cells verify-maps OK: ${maps.length} maps`);', '^\\(d14'],
];

for (const [name, target, from, to, pattern] of mutants) test(`odin-map-cells mutation killed: ${name}`, { timeout: 120000 }, () => {
  const hook = `import {registerHooks} from 'node:module';registerHooks({load(url,context,next){const r=next(url,context);if(url!==${JSON.stringify(target)})return r;const s=String(r.source),from=${JSON.stringify(from)};if(s.split(from).length!==2)throw Error('MUTATION_ANCHOR_INVALID');console.error('MUTATION_APPLIED:${name}');return {...r,source:s.replace(from,${JSON.stringify(to)})};}});`;
  const env = { ...process.env, NODE_TEST_CONTEXT: undefined,
    NODE_OPTIONS: `--max-old-space-size=512 --import=data:text/javascript,${encodeURIComponent(hook)}` };
  const result = spawnSync(process.execPath, ['--test', '--test-timeout=20000', `--test-name-pattern=${pattern}`, suite],
    { encoding: 'utf8', timeout: 110000, maxBuffer: 16 * 2 ** 20, windowsHide: true, env });
  const output = result.stdout + result.stderr;
  assert.equal(result.error, undefined, output);
  assert.equal(result.signal, null, output); assert.equal(result.status, 1, `${name} survived\n${output.slice(-4000)}`);
  assert.doesNotMatch(output, /SyntaxError|ReferenceError|cancelledByParent/);
  assert.ok(output.includes(`MUTATION_APPLIED:${name}`), output.slice(-4000));
  assert.ok(!output.includes('MUTATION_ANCHOR_INVALID'), output.slice(-4000));
  assert.doesNotMatch(output, /testTimeoutFailure/);
  // A forged table that slips past readPack, or a window past the map's edge, makes gat() itself throw: walking would break, so that kills too.
  assert.match(output, /ERR_ASSERTION|AssertionError|Error: MAP_CELLS_BLOCK|RangeError: (Invalid typed array length|Offset is outside the bounds)/);
});
