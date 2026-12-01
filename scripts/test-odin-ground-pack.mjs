import assert from 'node:assert/strict';
import { mkdtempSync, writeFileSync, readFileSync, rmSync, mkdirSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { spawnSync } from 'node:child_process';
import { test } from 'node:test';
import { aliasMap, assetKey, compactGround, jsonBytes, parseGround, parseManifest, readAsset,
  resolveGroundSource, selectAsset, sha256, verifyAltitude } from './lib/odin-ground-pack.mjs';
import { putImmutable } from './generate-odin-ground-pack.mjs';
import { makeGround, makeAltitude, samples } from './fixtures/odin-ground-fixture.mjs';

const cli = resolve(import.meta.dirname, 'generate-odin-ground-pack.mjs');
const run = (args) => spawnSync(process.execPath, [cli, ...args], { encoding: 'utf8', timeout: 30000, windowsHide: true });
function temporary(fn) {
  const dir = mkdtempSync(join(tmpdir(), 'odin-ground-'));
  try { return fn(dir); } finally { rmSync(dir, { recursive: true, force: true }); }
}

test('public CLI parses GND top surfaces and preserves a missing face', { timeout: 30000 }, () => temporary((dir) => {
  const file = join(dir, 'synthetic.gnd'); writeFileSync(file, makeGround().bytes);
  const result = run(['--parse', file]);
  assert.equal(result.status, 0, result.stderr);
  const parsed = JSON.parse(result.stdout);
  assert.equal(parsed.width, 2); assert.equal(parsed.height, 2);
  assert.deepEqual(parsed.surfaces, [0, -1, 0, 0]);
  assert.deepEqual(parsed.tiles, [[0, 0, 1, 0, 1, 0, 0, 1, 1]]);
}));

test('public CLI regenerates the runtime index from the private record without licensed inputs', { timeout: 30000 }, () => temporary((dir) => {
  const record = join(dir, 'record.json'), index = join(dir, 'index.json');
  const path = '/ro/client/ground/layouts/' + 'a'.repeat(64) + '.json';
  writeFileSync(record, JSON.stringify({ maps: [{ map: 'dic_dun02', path }, { map: 'dic_dun03', path }] }));
  const args = ['--index-only', '--write', '--record', record, '--index', index];
  assert.equal(run(args).status, 0);
  assert.deepEqual(JSON.parse(readFileSync(index)), { version: 1, maps: { dic_dun02: path, dic_dun03: path } });
  assert.equal(run(args.map(arg => arg === '--write' ? '--check' : arg)).status, 0);
  writeFileSync(index, '{}');
  assert.equal(run(args.map(arg => arg === '--write' ? '--check' : arg)).status, 1);
}));

// Hand-declared values above follow the fixed upstream fields, not our parser's offsets.
for (const sample of samples) test(`CLI field comparison and sampled cells: ${sample.map}`, { timeout: 30000 }, () => temporary((dir) => {
  const file = join(dir, 'sample.gnd'); writeFileSync(file, makeGround(sample).bytes);
  const result = run(['--parse', file]); assert.equal(result.status, 0, result.stderr);
  const parsed = JSON.parse(result.stdout);
  assert.deepEqual(parsed.tiles, sample.tiles);
  assert.deepEqual(parsed.textures, ['grass.bmp']);
  for (const cell of [0, 1, 2, 3]) assert.equal(parsed.surfaces[cell], Math.max(-1, sample.surfaces[cell]));
  assert.equal(parsed.tiles[0][1], sample.tiles[0][1]); // full Float32 precision, no UV rounding
}));

test('compact transport includes only used top definitions, deduplicates texture hashes and UVs deterministically', () => {
  const tile = samples[0].tiles[0], rotated = samples[2].tiles[0];
  const ground = parseGround(makeGround({ names: ['grass.bmp', 'unused.bmp', 'same.bmp'],
    tiles: [tile, [2, ...tile.slice(1)], rotated], surfaces: [0, 1, -9, 2] }).bytes);
  const texture = { path: '/ro/client/ground/textures/' + 'a'.repeat(64) + '.webp', width: 256, height: 256 };
  const converted = new Map([[ground.textureKeys[0], texture], [ground.textureKeys[2], { ...texture }]]);
  const compact = compactGround(ground, converted);
  assert.deepEqual(compact, { version: 1, width: 2, height: 2, gatRatio: 2,
    textures: [texture], tiles: [tile, rotated], surfaces: [0, 0, -1, 1] });
  assert.deepEqual(jsonBytes(compact), jsonBytes(compactGround(ground, converted)));
  assert.equal(sha256(jsonBytes(compact)), sha256(jsonBytes(compactGround(ground, converted))));
  assert.throws(() => compactGround(ground, new Map()), /Missing converted texture/);
});

const badCases = [
  ['signature', (b) => b.write('BAD!'), /signature/],
  ['version', (b) => { b[5] = 8; }, /version/],
  ['zero width', (b) => b.writeUInt32LE(0, 6), /dimensions/],
  ['oversize dimensions', (b) => b.writeUInt32LE(0xffffffff, 10), /dimensions/],
  ['NaN zoom', (b) => b.writeFloatLE(NaN, 14), /zoom/],
  ['texture count', (b) => b.writeUInt32LE(0xffffffff, 18), /texture table/],
  ['texture name length', (b) => b.writeUInt32LE(0, 22), /texture table/],
  ['parent texture path', (b) => { b.fill(0, 26, 106); b.write('../bad.bmp', 26); }, /texture path/],
  ['absolute texture path', (b) => { b.fill(0, 26, 106); b.write('C:/bad.bmp', 26); }, /texture path/],
  ['lightmap bounds', (b, f) => b.writeUInt32LE(0xffffffff, f.lightStart), /Truncated/],
  ['tile count', (b, f) => b.writeUInt32LE(0xffffffff, f.lightStart + 16), /tile count/],
  ['NaN UV', (b, f) => b.writeFloatLE(NaN, f.tileStart), /finite/],
  ['infinite UV', (b, f) => b.writeFloatLE(Infinity, f.tileStart + 16), /finite/],
  ['top tile bounds', (b, f) => b.writeInt32LE(1, f.surfaceStart + 16), /top tile/],
  ['top texture bounds', (b, f) => b.writeUInt16LE(1, f.tileStart + 32), /top texture/],
];
for (const [name, mutate, error] of badCases) test(`parser rejects ${String(name)}`, () => {
  const fixture = makeGround(); mutate(fixture.bytes, fixture); assert.throws(() => parseGround(fixture.bytes), error);
});
test('parser rejects every truncated section and trailing bytes', () => {
  const f = makeGround();
  for (const length of [0, 25, 26, 105, 121, 125, 165, f.bytes.length - 1])
    assert.throws(() => parseGround(f.bytes.subarray(0, length)), /size|Truncated/);
  assert.throws(() => parseGround(Buffer.concat([f.bytes, Buffer.from([0])])), /trailing/);
});
test('public CLI rejects bad input and requires explicit, nonduplicated flags', { timeout: 30000 }, () => temporary((dir) => {
  const file = join(dir, 'bad.gnd'); writeFileSync(file, Buffer.from('bad'));
  for (const args of [['--parse', file], [], ['--write'], ['--check', '--stage'], ['--write', '--wat', 'x'],
    ['--check', '--stage', dir, '--stage', dir]]) {
    const result = run(args); assert.equal(result.status, 1); assert.ok(result.stderr.trim());
  }
}));
test('GAT size and binary header independently enforce 2 game cells per GND face', () => {
  const g = parseGround(makeGround().bytes); verifyAltitude(makeAltitude(), g);
  assert.throws(() => verifyAltitude(makeAltitude(2, 4), g), /ratio/);
  assert.throws(() => verifyAltitude(makeAltitude().subarray(0, 20), g), /length/);
  const invalid = makeAltitude(); invalid[0] = 0;
  assert.throws(() => verifyAltitude(invalid, g), /signature/);
});

test('CSV logical CP949 bytes, quoted paths and same-hash variants resolve without assumed priorities', () => {
  const h = sha256(Buffer.from('x'));
  const header = 'cp949_b64,utf8_path,safe_path,source,size,sha256,type,priority,variant,assumed_winner\n';
  const raw = Buffer.from('data\\texture\\a,b.bmp');
  const line = (source, hash = h) => `${raw.toString('base64')},"data\\texture\\a,b.bmp","data\\texture\\a,b.bmp",${source},1,${hash},bmp,1,0,0\n`;
  const { byKey, rowCount } = parseManifest(Buffer.from(header + line('data0.grf') + line('data.grf')));
  assert.equal(rowCount, 2);
  assert.equal(selectAsset(byKey, assetKey(Buffer.from('DATA/TEXTURE/A,B.BMP'))).source, 'data.grf');
  assert.equal(selectAsset(byKey, 'absent'), null);
  const conflicts = parseManifest(Buffer.from(header + line('data.grf') + line('data0.grf', 'f'.repeat(64))));
  assert.throws(() => selectAsset(conflicts.byKey, assetKey(raw)), /Conflicting GRF variants/);
  assert.throws(() => parseManifest(Buffer.from(header + '"unclosed')), /Unclosed/);
  assert.throws(() => parseManifest(Buffer.from('bad\n')), /header/);
});
test('asset reads verify MANIFEST hash and reject traversal rather than trusting safe_path', () => temporary((dir) => {
  mkdirSync(join(dir, 'extract/raw/data/data'), { recursive: true });
  writeFileSync(join(dir, 'extract/raw/data/data/a.bmp'), 'x');
  const row = { source: 'data.grf', safe: 'data\\a.bmp', bytes: 1, sha256: sha256(Buffer.from('x')), logical: 'data/a.bmp' };
  assert.equal(readAsset(dir, row).bytes.toString(), 'x');
  for (const change of [{ sha256: 'a'.repeat(64) }, { bytes: 2 }, { safe: '../a.bmp' }, { source: '../data.grf' }])
    assert.throws(() => readAsset(dir, { ...row, ...change }), /hash mismatch|Unsafe/);
}));
test('stage writing is append-only, --check rejects missing or changed objects', () => temporary((dir) => {
  const bytes = Buffer.from('synthetic');
  putImmutable(dir, 'public/ro/client/ground/layouts/a.json', bytes);
  putImmutable(dir, 'public/ro/client/ground/layouts/a.json', bytes, true);
  assert.equal(readFileSync(join(dir, 'public/ro/client/ground/layouts/a.json')).toString(), 'synthetic');
  assert.throws(() => putImmutable(dir, 'public/ro/client/ground/layouts/a.json', Buffer.from('changed')), /will not overwrite/);
  assert.throws(() => putImmutable(dir, 'missing.json', bytes, true), /Missing staged/);
  assert.throws(() => putImmutable(dir, '../escape', bytes), /escapes/);
}));
test('dic_dun03 uses explicitly approved same-size dic_dun02 ground, not minimap or an inferred filename', () => {
  assert.deepEqual(aliasMap, { dic_dun03: 'dic_dun02' });
  const dimensions = { dic_dun01: { width: 400, height: 256 }, dic_dun02: { width: 240, height: 240 }, dic_dun03: { width: 240, height: 240 } };
  const available = (map) => ['dic_dun01', 'dic_dun02'].includes(map);
  assert.equal(resolveGroundSource('dic_dun03', available, dimensions), 'dic_dun02');
  assert.equal(resolveGroundSource('dic_dun02', available, dimensions), 'dic_dun02');
  assert.equal(resolveGroundSource('unknown', available, dimensions), null);
  assert.throws(() => resolveGroundSource('dic_dun03', available, { ...dimensions, dic_dun03: dimensions.dic_dun01 }), /dimensions differ/);
  assert.equal(resolveGroundSource('dic_dun03', () => true, dimensions), 'dic_dun03');
});
