// G8L-211 W-ASSET (W7): costume paperdoll generator against synthetic
// ACT/SPR/lub fixtures. No client files, no network; CI-safe on Linux.
// Run: node --max-old-space-size=2048 --test scripts/test-build-ro-costume-paperdoll.mjs
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { createHash } from 'node:crypto';
import { existsSync, mkdtempSync, readFileSync, readdirSync, rmSync, statSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, relative } from 'node:path';
import test from 'node:test';
import { fileURLToPath } from 'node:url';
import { ABC, ABx, DATAINFO, grfPath, luaChunk, luaNameTable, luaTable, writeFixture } from './fixtures/ro-costume-fixture.mjs';

const repo = fileURLToPath(new URL('../', import.meta.url));
const generator = join(repo, 'scripts', 'build-ro-costume-paperdoll.mjs');
const sha = (bytes) => createHash('sha256').update(bytes).digest('hex');
const HASHED = /^(.+)\.([0-9a-f]{16})\.(png|json)$/;
const ACTIONS = ['stand', 'walk', 'sit', 'attack'];

function workspace(options) {
  const root = mkdtempSync(join(tmpdir(), 'w-asset-'));
  const source = join(root, 'source');
  writeFixture(source, options);
  return { root, source, out: join(root, 'out') };
}
function run(args, { timeout = 60_000 } = {}) {
  return spawnSync(process.execPath, ['--max-old-space-size=1024', generator, ...args],
    { encoding: 'utf8', timeout, cwd: repo });
}
function files(dir) {
  const out = [];
  const walk = (d) => {
    if (!existsSync(d)) return;
    for (const entry of readdirSync(d, { withFileTypes: true })) {
      const full = join(d, entry.name);
      if (entry.isDirectory()) walk(full);
      else out.push(relative(dir, full).replace(/\\/g, '/'));
    }
  };
  walk(dir);
  return out.sort();
}
const assetFiles = (dir) => files(dir).filter((f) => !f.split('/').pop().startsWith('.'));
const readJson = (file) => JSON.parse(readFileSync(file, 'utf8'));
const base = (w, extra = []) => ['--source', w.source, '--out', w.out, '--robe-jobs', 'novice', ...extra];
const pngSize = (bytes) => ({ width: bytes.readUInt32BE(16), height: bytes.readUInt32BE(20) });

test('generator exists', () => {
  assert.ok(existsSync(generator), 'scripts/build-ro-costume-paperdoll.mjs is missing');
});

test('head view json has the manifest layer shape, 8 direction rows, back/front split', () => {
  const w = workspace();
  try {
    const r = run(base(w, ['--head', '1,2', '--robe', '7']));
    assert.equal(r.status, 0, r.stderr + r.stdout);
    const index = readJson(join(w.out, 'index.json'));
    assert.equal(index.schema, 'ro-costume-index-v1');
    assert.deepEqual(Object.keys(index.head).sort(), ['1', '2']);
    const view1 = readJson(join(w.out, index.head['1']));
    for (const sex of ['male', 'female'])
      for (const action of ACTIONS) {
        const layer = view1[sex][action];
        assert.ok(layer, `${sex} ${action}`);
        assert.equal(layer.frameCounts.length, 8);
        assert.equal(layer.anchors.length, 8);
        assert.equal(layer.columns, Math.max(...layer.frameCounts));
        assert.equal(typeof layer.delay, 'number');
        assert.equal(layer.src, layer.frontSrc);
        assert.ok(layer.backSrc, 'view 1 has a marker layer, so a back sheet');
        for (const src of [layer.frontSrc, layer.backSrc]) {
          assert.match(src, /^\/ro\/client\/costume\/head\//);
          const png = readFileSync(join(w.out, src.slice('/ro/client/costume/'.length)));
          assert.deepEqual(pngSize(png), { width: layer.columns * 96, height: 8 * 160 });
        }
        assert.equal(layer.bytes, ['frontSrc', 'backSrc'].reduce((n, k) =>
          n + statSync(join(w.out, layer[k].slice('/ro/client/costume/'.length))).size, 0));
      }
    assert.deepEqual(view1.male.walk.frameCounts, [4, 4, 4, 4, 4, 4, 4, 4]);
    assert.deepEqual(view1.male.stand.anchors[2][0], { offsetX: -2, offsetY: -60, other: 0 });
    const view2 = readJson(join(w.out, index.head['2']));
    assert.equal(view2.male.stand.backSrc, undefined, 'no marker layer -> no empty back sheet');
  } finally { rmSync(w.root, { recursive: true, force: true }); }
});

test('robe layer: fixed rule (3,4,5 front) plus override table; topLayer recorded', () => {
  const w = workspace();
  try {
    const overrides = join(w.root, 'overrides.json');
    writeFileSync(overrides, JSON.stringify({ schema: 'ro-costume-robe-layer-overrides-v1',
      overrides: { '7|novice-male|walk|0': { layer: 'front', evidence: 'fixture.png' } } }));
    const r = run(base(w, ['--robe', '7,8', '--overrides', overrides]));
    assert.equal(r.status, 0, r.stderr + r.stdout);
    const index = readJson(join(w.out, 'index.json'));
    assert.deepEqual(Object.keys(index.robe).sort(), ['7', '8']);
    assert.deepEqual(Object.keys(index.robe['7']).sort(), ['novice-female', 'novice-male']);
    const male = readJson(join(w.out, index.robe['7']['novice-male']));
    const fixed = ['back', 'back', 'back', 'front', 'front', 'front', 'back', 'back'];
    assert.deepEqual(male.stand.layer, fixed);
    assert.deepEqual(male.walk.layer, ['front', ...fixed.slice(1)]);
    assert.deepEqual(readJson(join(w.out, index.robe['7']['novice-female'])).walk.layer, fixed);
    assert.equal(male.topLayer, false);
    assert.equal(readJson(join(w.out, index.robe['8']['novice-male'])).topLayer, true);
    for (const action of ACTIONS) assert.match(male[action].src, /^\/ro\/client\/costume\/robe\//);
  } finally { rmSync(w.root, { recursive: true, force: true }); }
});

test('every file name carries the lowercase first 16 hex of its own SHA-256', () => {
  const w = workspace();
  try {
    assert.equal(run(base(w, ['--head', '1,2,3', '--robe', '7,8'])).status, 0);
    const list = assetFiles(w.out).filter((f) => f !== 'index.json');
    assert.ok(list.length > 20, `files: ${list.length}`);
    for (const file of list) {
      const m = HASHED.exec(file.split('/').pop());
      assert.ok(m, `not a hashed name: ${file}`);
      assert.match(m[2], /^[0-9a-f]{16}$/);
      assert.equal(m[2], sha(readFileSync(join(w.out, file))).slice(0, 16), file);
    }
    const index = readJson(join(w.out, 'index.json'));
    const referenced = new Set();
    for (const p of Object.values(index.head)) referenced.add(p);
    for (const jobs of Object.values(index.robe)) for (const p of Object.values(jobs)) referenced.add(p);
    for (const p of [...referenced]) {
      const view = readJson(join(w.out, p));
      JSON.stringify(view, (k, v) => { if (/Src$|^src$/.test(k) && v) referenced.add(v.slice('/ro/client/costume/'.length)); return v; });
    }
    assert.deepEqual([...referenced].sort(), list, 'index references exactly the files on disk');
    const lines = list.map((f) => `${f} ${sha(readFileSync(join(w.out, f)))}`).join('\n');
    assert.equal(index.assetSetSha256, sha(Buffer.from(lines)));
  } finally { rmSync(w.root, { recursive: true, force: true }); }
});

test('deterministic: same input -> identical bytes; rerun writes nothing', () => {
  const w = workspace();
  try {
    const args = ['--head', '1,2', '--robe', '8'];
    assert.equal(run(base(w, args)).status, 0);
    const second = { ...w, out: join(w.root, 'out2') };
    assert.equal(run(base(second, args)).status, 0);
    const a = assetFiles(w.out);
    assert.deepEqual(assetFiles(second.out), a);
    for (const f of a) assert.equal(sha(readFileSync(join(w.out, f))), sha(readFileSync(join(second.out, f))), f);
    const before = new Map(a.map((f) => [f, statSync(join(w.out, f)).mtimeMs]));
    const again = run(base(w, args));
    assert.equal(again.status, 0);
    assert.match(again.stdout, /written=0\b/);
    for (const f of a) assert.equal(statSync(join(w.out, f)).mtimeMs, before.get(f), `rewritten: ${f}`);
  } finally { rmSync(w.root, { recursive: true, force: true }); }
});

test('cleanup keeps the previous generation and removes only the one before it', () => {
  const w = workspace();
  try {
    assert.equal(run(base(w, ['--head', '1'])).status, 0);
    const gen1 = assetFiles(w.out).filter((f) => f !== 'index.json');
    assert.equal(run(base(w, ['--head', '2'])).status, 0);
    const now2 = assetFiles(w.out);
    for (const f of gen1) assert.ok(now2.includes(f), `generation 1 file removed too early: ${f}`);
    const gen2 = now2.filter((f) => f !== 'index.json' && !gen1.includes(f));
    assert.equal(run(base(w, ['--head', '3'])).status, 0);
    const now3 = assetFiles(w.out);
    for (const f of gen1) assert.ok(!now3.includes(f), `generation 1 file kept: ${f}`);
    for (const f of gen2) assert.ok(now3.includes(f), `generation 2 file removed: ${f}`);
  } finally { rmSync(w.root, { recursive: true, force: true }); }
});

test('lock held by a live process -> exits at once and writes nothing', () => {
  const w = workspace();
  try {
    assert.equal(run(base(w, ['--head', '1'])).status, 0);
    const before = assetFiles(w.out).map((f) => [f, statSync(join(w.out, f)).mtimeMs]);
    writeFileSync(join(w.out, '.build.lock'), String(process.pid));
    const r = run(base(w, ['--head', '2']));
    assert.equal(r.status, 3, r.stderr + r.stdout);
    assert.match(r.stderr, /LOCK_BUSY/);
    assert.deepEqual(assetFiles(w.out).map((f) => [f, statSync(join(w.out, f)).mtimeMs]), before);
    assert.equal(readFileSync(join(w.out, '.build.lock'), 'utf8'), String(process.pid));
  } finally { rmSync(w.root, { recursive: true, force: true }); }
});

test('lub with CALL -> names the opcode and writes no asset', () => {
  const w = workspace({ badLua: true });
  try {
    const r = run(base(w, ['--head', '1']));
    assert.equal(r.status, 5, r.stderr + r.stdout);
    assert.match(r.stderr, /LUA_UNSUPPORTED_OPCODE CALL/);
    assert.deepEqual(assetFiles(w.out), []);
  } finally { rmSync(w.root, { recursive: true, force: true }); }
});

test('ro-lua51: cross-file constant keys, SETLIST, CLOSURE rejected without partial globals', async () => {
  const { runLuaTables, numericEntries, LuaUnsupportedError } = await import('./lib/ro-lua51.mjs');
  const ids = luaTable('IDS', [['A', 5], ['B', 9]]);
  const names = luaNameTable('NAMES', 'IDS', [['A', '_x'], ['B', '_y']], ['TOP', [9, 5]]);
  const g = runLuaTables([ids, names]);
  assert.deepEqual(numericEntries(g.get('NAMES')), [[5, '_x'], [9, '_y']]);
  assert.deepEqual(numericEntries(g.get('TOP')), [[1, 9], [2, 5]]);
  const closure = luaChunk(['F'], [ABx('CLOSURE', 0, 0), ABx('SETGLOBAL', 0, 0), ABC('RETURN', 0, 1, 0)]);
  const shared = new Map([['KEEP', 1]]);
  assert.throws(() => runLuaTables([closure], shared), (e) => e instanceof LuaUnsupportedError && e.opcode === 'CLOSURE');
  assert.deepEqual([...shared.keys()], ['KEEP']);
});

test('dump-lua-constants CLI prints the same constants as ro-lua51', async () => {
  const { parseLua51, luaConstants } = await import('./lib/ro-lua51.mjs');
  const w = workspace();
  try {
    const file = join(w.source, ...grfPath(...DATAINFO, 'accname.lub').split('\\'));
    const r = spawnSync(process.execPath, [join(repo, 'scripts', 'dump-lua-constants.mjs'), file, 'latin1'], { encoding: 'utf8' });
    assert.equal(r.status, 0, r.stderr);
    const cli = r.stdout.trim().split('\n').map((l) => JSON.parse(l)).map(({ path, index, type, value }) => ({ path, index, type, value }));
    assert.deepEqual(cli, luaConstants(parseLua51(readFileSync(file))));
  } finally { rmSync(w.root, { recursive: true, force: true }); }
});

test('caps: file cap stops the run before an index is written', () => {
  const w = workspace();
  try {
    const r = run(base(w, ['--head', '1,2,3', '--max-files', '3']));
    assert.equal(r.status, 4, r.stderr + r.stdout);
    assert.match(r.stderr, /CAP_EXCEEDED files/);
    assert.ok(!existsSync(join(w.out, 'index.json')));
  } finally { rmSync(w.root, { recursive: true, force: true }); }
});

test('extraction is planned in sorted, de-duplicated batches of at most --max-extract per GrfCL call', async () => {
  const { extractBatches } = await import(new URL('./build-ro-costume-paperdoll.mjs', import.meta.url));
  assert.equal(typeof extractBatches, 'function');
  const paths = ['e', 'a', 'c', 'b', 'a', 'd', 'g', 'f', 'i', 'h'];
  const batches = extractBatches(paths, 4);
  assert.deepEqual(batches, [['a', 'b', 'c', 'd'], ['e', 'f', 'g', 'h'], ['i']]);
  assert.deepEqual(extractBatches([], 4), []);
  // The full gacha pool needs ~17,500 entries: every call stays under the per-call cap.
  const many = Array.from({ length: 17_500 }, (_, i) => `p${String(i).padStart(5, '0')}`);
  const big = extractBatches(many, 4000);
  assert.equal(big.length, 5);
  assert.ok(big.every((batch) => batch.length <= 4000));
  assert.deepEqual(big.flat(), many);
  // extract() must go through the batch plan, one PowerShell call per batch.
  const text = readFileSync(generator, 'utf8');
  const body = text.slice(text.indexOf('function extract('), text.indexOf('export function loadTables'));
  assert.match(body, /extractBatches\(/);
  assert.doesNotMatch(body, /need\.length > args\.maxExtract/);
});

test('full pool run needs --all; no selection is a usage error', () => {
  const w = workspace();
  try {
    const r = run(['--source', w.source, '--out', w.out]);
    assert.equal(r.status, 2, r.stderr + r.stdout);
    assert.deepEqual(assetFiles(w.out), []);
  } finally { rmSync(w.root, { recursive: true, force: true }); }
});

test('wide sprite clipping is reported, preview png has one 96x160 cell per direction', () => {
  const w = workspace();
  try {
    const preview = join(w.root, 'preview.png');
    const report = join(w.root, 'report.json');
    const r = run(base(w, ['--head', '1', '--robe', '8', '--preview', preview, '--report', report]));
    assert.equal(r.status, 0, r.stderr + r.stdout);
    const rep = readJson(report);
    assert.ok(rep.clipped.some((c) => c.kind === 'robe' && c.view === 8), JSON.stringify(rep.clipped));
    assert.ok(!rep.clipped.some((c) => c.kind === 'head'));
    const rows = rep.preview.rows.length;
    assert.equal(rows, 1 + 2, 'head view 1 (male) + robe 8 x novice male/female');
    assert.deepEqual(pngSize(readFileSync(preview)), { width: 8 * 96, height: rows * 160 });
  } finally { rmSync(w.root, { recursive: true, force: true }); }
});
