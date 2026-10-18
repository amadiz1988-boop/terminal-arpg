// G8L-211 W-ASSET (W10): costume paperdoll private-asset record and --stage.
// Design: costume paperdoll v5 §3.3.3, §3.3.4, §6 W10. CI-safe: reads the committed
// record and synthetic fixtures only (no client files, no PNG output, no network).
// NATIVE_REPO=<ghost-island-rathena checkout> also checks gacha pool coverage.
// Run: node --max-old-space-size=2048 --test scripts/test-costume-private-asset-record.mjs
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { createHash } from 'node:crypto';
import { existsSync, mkdirSync, mkdtempSync, readFileSync, readdirSync, rmSync, statSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, relative } from 'node:path';
import test from 'node:test';
import { fileURLToPath } from 'node:url';
import { writeGeneration, writeReport } from './fixtures/costume-record-fixture.mjs';

const repo = fileURLToPath(new URL('../', import.meta.url));
const tool = join(repo, 'scripts', 'build-costume-private-asset-manifest.mjs');
const committed = join(repo, 'docs', 'project-control', 'costume-paperdoll-private-assets.json');
const sha = (bytes) => createHash('sha256').update(bytes).digest('hex');
const PREFIX = 'public/ro/client/costume/';
const load = async () => import(new URL('./build-costume-private-asset-manifest.mjs', import.meta.url));

function run(args, env = {}) {
  return spawnSync(process.execPath, ['--max-old-space-size=1024', tool, ...args],
    { encoding: 'utf8', timeout: 60_000, cwd: repo, env: { ...process.env, NATIVE_REPO: '', ...env } });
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
const dirs = (dir) => (existsSync(dir) ? readdirSync(dir, { withFileTypes: true }).filter((e) => e.isDirectory()).map((e) => e.name).sort() : []);
const readJson = (file) => JSON.parse(readFileSync(file, 'utf8'));

// Builds generation records in one temp tree: gen(name, spec, {previous, root}) -> { root, record, recordFile }.
function lab() {
  const base = mkdtempSync(join(tmpdir(), 'w10-'));
  const gens = {};
  const gen = (name, spec, { previous = null, root = join(base, name, 'costume') } = {}) => {
    const g = writeGeneration(root, spec);
    const report = writeReport(join(base, name, 'build-report.json'), g.report);
    const recordFile = join(base, name, 'record.json');
    const args = ['--root', root, '--report', report, '--write', recordFile];
    if (previous) args.push('--previous', gens[previous].recordFile);
    const r = run(args);
    assert.equal(r.status, 0, `record ${name}: ${r.stdout}${r.stderr}`);
    gens[name] = { root, recordFile, record: readJson(recordFile), ...g };
    return gens[name];
  };
  return { base, gens, gen, done: () => rmSync(base, { recursive: true, force: true }) };
}
const stage = (l, out, current, deployed, older = [], extra = []) =>
  run(['--stage', out, '--root', l.gens[current].root, '--record', l.gens[current].recordFile,
    '--deployed', deployed ? l.gens[deployed].recordFile : 'NONE', ...older.flatMap((o) => ['--older', l.gens[o].recordFile]), ...extra]);
const relsOf = (record) => new Set(record.assets.map((a) => a.path.slice('ro/client/costume/'.length)));

const SPEC1 = { head: [1, 2, 3, 4, 5, 6], robe: [1, 2], unavailableHead: [9] };

test('review: restored assets already in the retained generation are not ABSENT additions', () => {
  const l = lab();
  try {
    l.gen('g1', { head: [1], salt: { 'head:1': 'a' } });
    l.gen('g2', { head: [1], salt: { 'head:1': 'b' } }, { previous: 'g1' });
    l.gen('g3', { head: [1], salt: { 'head:1': 'a' } }, { previous: 'g2' });
    const out = join(l.base, 'restored');
    const r = stage(l, out, 'g3', 'g2', ['g1']);
    assert.equal(r.status, 0, r.stdout + r.stderr);
    assert.equal(readJson(join(out, 'stage.json')).items.some((i) => i.kind === 'add'), false);
  } finally { l.done(); }
});

test('review: staging the deployed generation preserves its predecessor', () => {
  const l = lab();
  try {
    l.gen('g1', { head: [1], salt: { 'head:1': 'a' } });
    l.gen('g2', { head: [1], salt: { 'head:1': 'b' } }, { previous: 'g1' });
    const out = join(l.base, 'noop');
    const r = stage(l, out, 'g2', 'g2', ['g1']);
    assert.equal(r.status, 0, r.stdout + r.stderr);
    assert.deepEqual(readJson(join(out, 'stage.json')).items, []);
  } finally { l.done(); }
});

test('review: Native partial overrides preserve View and costume location', async () => {
  const l = lab();
  try {
    const g = l.gen('g1', { head: [1] });
    const nativeRepo = join(l.base, 'native');
    for (const dir of ['conf', 'db/re', 'db/import']) mkdirSync(join(nativeRepo, dir), { recursive: true });
    writeFileSync(join(nativeRepo, 'conf/gacha_costume_pools.json'), JSON.stringify({ machines: { test: { pool: [101] } } }));
    writeFileSync(join(nativeRepo, 'conf/gacha_shared_rewards.json'), JSON.stringify({ rewards: [] }));
    writeFileSync(join(nativeRepo, 'db/re/item_db_equip.yml'), 'Body:\n  - Id: 101\n    View: 9\n    Locations:\n      Costume_Garment: true\n');
    writeFileSync(join(nativeRepo, 'db/import/item_db.yml'), 'Body:\n  - Id: 101\n    Weight: 1\n');
    const { coverage } = await load();
    const result = coverage({ record: g.record, allowlist: { entries: [] }, nativeRepo });
    assert.equal(result.status, 'FAIL');
    assert.deepEqual(result.uncovered, [{ kind: 'robe', view: 9, items: [101] }]);
  } finally { l.done(); }
});

test('record tool exists', () => {
  assert.ok(existsSync(tool), 'scripts/build-costume-private-asset-manifest.mjs is missing');
});

test('record: self-consistent, lowercase 16-hex names, set digest equals the index, unavailable views listed', async () => {
  const l = lab();
  try {
    const g = l.gen('g1', SPEC1);
    const { checkRecord } = await load();
    assert.deepEqual(checkRecord(g.record), []);
    assert.equal(g.record.schema, 'private-release-asset-manifest-v1');
    assert.equal(g.record.count, g.files.size);
    assert.equal(g.record.count, g.record.assets.length);
    assert.equal(g.record.totalBytes, [...g.files.values()].reduce((n, b) => n + b.length, 0));
    assert.equal(g.record.assetSetSha256, g.index.assetSetSha256);
    assert.deepEqual(g.record.index, { path: 'ro/client/costume/index.json', bytes: g.indexBytes.length, sha256: sha(g.indexBytes) });
    assert.equal(g.record.previousAssetSetSha256, null);
    const paths = g.record.assets.map((a) => a.path);
    assert.deepEqual(paths, [...paths].sort());
    for (const a of g.record.assets) {
      const m = /^ro\/client\/costume\/(head|robe)\/(\d+)[^/]*\.([0-9a-f]{16})\.(png|json)$/.exec(a.path);
      assert.ok(m, a.path);
      assert.equal(m[3], a.sha256.slice(0, 16));
      assert.equal(a.kind, m[1]);
      assert.equal(a.view, Number(m[2]));
    }
    assert.deepEqual(g.record.unavailable, [{ kind: 'head', view: 9, key: '-', reason: 'NO_TABLE_NAME' }]);
    assert.deepEqual(g.record.source.clientArchives.map((a) => a.name), ['data.grf', 'data0.grf', 'event.grf']);
    // A tampered record is caught.
    const bad = structuredClone(g.record);
    bad.assets[0].sha256 = 'f'.repeat(64);
    assert.ok(checkRecord(bad).length > 0);
    const upper = structuredClone(g.record);
    upper.assets[0].path = upper.assets[0].path.replace(/\.([0-9a-f]{16})\./, (_, h) => `.${h.toUpperCase()}.`);
    assert.ok(checkRecord(upper).some((p) => /BAD_PATH/.test(p)));
  } finally { l.done(); }
});

test('record: missing, extra, not-PNG, hash-mismatch, uppercase-hex and unverified client are gaps (exit 1, nothing written)', () => {
  const l = lab();
  try {
    const cases = {
      MISSING: (root, g) => rmSync(join(root, ...[...g.files.keys()].find((r) => r.endsWith('.png')).split('/'))),
      UNEXPECTED: (root) => writeFileSync(join(root, 'head', 'stray.0123456789abcdef.png'), 'x'),
      NOT_PNG: (root, g) => {
        const rel = [...g.files.keys()].find((r) => r.startsWith('head/1-male') && r.endsWith('.png'));
        const bytes = Buffer.from('not a png');
        const next = `head/1-male-front-stand.${sha(bytes).slice(0, 16)}.png`;
        writeFileSync(join(root, ...next.split('/')), bytes);
        rmSync(join(root, ...rel.split('/')));
        const viewRel = [...g.files.keys()].find((r) => r.startsWith('head/1.'));
        const text = readFileSync(join(root, ...viewRel.split('/')), 'utf8').replaceAll(rel, next);
        writeFileSync(join(root, ...viewRel.split('/')), text); // view json now mismatches its name too
      },
      HASH_MISMATCH: (root, g) => writeFileSync(join(root, ...[...g.files.keys()].find((r) => r.endsWith('.png')).split('/')), 'changed'),
    };
    for (const [gap, mutate] of Object.entries(cases)) {
      const root = join(l.base, gap, 'costume');
      const g = writeGeneration(root, SPEC1);
      const report = writeReport(join(l.base, gap, 'report.json'), g.report);
      mutate(root, g);
      const out = join(l.base, gap, 'record.json');
      const r = run(['--root', root, '--report', report, '--write', out]);
      assert.equal(r.status, 1, `${gap}: ${r.stdout}${r.stderr}`);
      assert.match(r.stdout, new RegExp(`GAP ${gap}`), gap);
      assert.ok(!existsSync(out), `${gap}: record written despite gaps`);
    }
    const root = join(l.base, 'client', 'costume');
    const g = writeGeneration(root, SPEC1);
    const noClient = writeReport(join(l.base, 'client', 'a.json'), { ...g.report, client: undefined });
    assert.match(run(['--root', root, '--report', noClient]).stdout, /GAP CLIENT_NOT_VERIFIED/);
    const wrong = writeReport(join(l.base, 'client', 'b.json'),
      { ...g.report, client: g.report.client.map((c, i) => (i ? c : { ...c, sha256: '0'.repeat(64) })) });
    assert.match(run(['--root', root, '--report', wrong]).stdout, /GAP CLIENT_MISMATCH/);
    const other = writeReport(join(l.base, 'client', 'c.json'), { ...g.report, index: { ...g.report.index, sha256: '0'.repeat(64) } });
    assert.match(run(['--root', root, '--report', other]).stdout, /GAP REPORT_MISMATCH/);
  } finally { l.done(); }
});

test('record: files kept from the previous generation are allowed only when the previous record lists them', () => {
  const l = lab();
  try {
    const g1 = l.gen('g1', SPEC1);
    const g2 = l.gen('g2', { ...SPEC1, salt: { 'head:1': 'b' } }, { previous: 'g1', root: g1.root });
    assert.equal(g2.record.previousAssetSetSha256, g1.record.assetSetSha256);
    assert.deepEqual([...relsOf(g2.record)].sort(), [...g2.files.keys()].sort());
    const r = run(['--root', g1.root, '--report', join(l.base, 'g2', 'build-report.json')]);
    assert.equal(r.status, 1, 'without --previous the kept generation is unexpected');
    assert.match(r.stdout, /GAP UNEXPECTED/);
  } finally { l.done(); }
});

test('committed record: self-consistent and bound to the client GRFs in public/ro/client/manifest.json', async () => {
  assert.ok(existsSync(committed), 'docs/project-control/costume-paperdoll-private-assets.json is missing');
  const { checkRecord } = await load();
  const record = readJson(committed);
  assert.deepEqual(checkRecord(record), []);
  const archives = readJson(join(repo, 'public', 'ro', 'client', 'manifest.json')).archives;
  assert.deepEqual(record.source.clientArchives.map(({ name, sha256 }) => ({ name, sha256 })),
    archives.map(({ name, sha256 }) => ({ name, sha256 })), 'client snapshot changed: regenerate the costume record in the same PR');
});

test('pool coverage: NOT_CHECKED without NATIVE_REPO; with it, every pool View is recorded or allowlisted', async () => {
  const r = run(['--check']);
  assert.match(r.stdout, /COSTUME_POOL_COVERAGE=NOT_CHECKED/);
  assert.doesNotMatch(r.stdout, /COSTUME_POOL_COVERAGE=PASS/);
  const l = lab();
  try {
    const g = l.gen('g1', SPEC1);
    const native = join(l.base, 'native');
    mkdirSync(join(native, 'conf'), { recursive: true });
    mkdirSync(join(native, 'db', 're'), { recursive: true });
    writeFileSync(join(native, 'conf', 'gacha_costume_pools.json'), JSON.stringify({ machines: { a: { tiers: { E: 1 }, E: [101, 102, 109] } } }));
    writeFileSync(join(native, 'conf', 'gacha_shared_rewards.json'), JSON.stringify({ rewards: [{ itemId: 201 }, { itemId: 300 }] }));
    const yml = (id, view, loc) => `  - Id: ${id}\n    AegisName: X${id}\n    Type: Armor\n    Locations:\n      ${loc}: true\n${view ? `    View: ${view}\n` : ''}`;
    const items = (extra = '') => `Header:\n  Type: ITEM_DB\nBody:\n${yml(101, 1, 'Costume_Head_Top')}${yml(102, 2, 'Costume_Head_Mid')}` +
      `${yml(201, 2, 'Costume_Garment')}${yml(300, 0, 'Costume_Head_Low')}${extra}`;
    writeFileSync(join(native, 'db', 're', 'item_db_equip.yml'), items(yml(109, 9, 'Costume_Head_Low')));
    const { coverage } = await load();
    const allow = { entries: [] };
    let c = coverage({ record: g.record, allowlist: allow, nativeRepo: native });
    assert.equal(c.status, 'FAIL');
    assert.deepEqual(c.uncovered, [{ kind: 'head', view: 9, items: [109] }]);
    c = coverage({ record: g.record, allowlist: { entries: [{ kind: 'head', view: 9 }] }, nativeRepo: native });
    assert.equal(c.status, 'PASS');
    assert.equal(c.checked, 3); // 101, 102, 201 (300 has no View; 109 allowlisted)
    writeFileSync(join(native, 'db', 're', 'item_db_equip.yml'), items(yml(109, 3, 'Costume_Garment')));
    c = coverage({ record: g.record, allowlist: allow, nativeRepo: native });
    assert.deepEqual(c.uncovered, [{ kind: 'robe', view: 3, items: [109] }]);
  } finally { l.done(); }
  if (process.env.NATIVE_REPO) {
    const live = run(['--check'], { NATIVE_REPO: process.env.NATIVE_REPO });
    assert.equal(live.status, 0, live.stdout + live.stderr);
    assert.match(live.stdout, /COSTUME_POOL_COVERAGE=PASS/);
  }
});

test('--stage first generation: c1 parts hold only hashed files (no index), base.json outside cand, all ABSENT; c2 index ABSENT; no gc', () => {
  const l = lab();
  try {
    const g1 = l.gen('g1', SPEC1);
    const out = join(l.base, 'stage1');
    const r = stage(l, out, 'g1', null);
    assert.equal(r.status, 0, r.stdout + r.stderr);
    assert.deepEqual(dirs(out), ['c1a', 'c2']);
    const c1 = files(join(out, 'c1a', 'cand'));
    assert.deepEqual(c1, [...g1.files.keys()].map((rel) => PREFIX + rel).sort());
    assert.ok(!c1.some((p) => p.endsWith('/index.json')), 'c1 must not carry index.json');
    for (const item of ['c1a', 'c2']) {
      assert.deepEqual(files(join(out, item)).filter((p) => !p.startsWith('cand/')), ['base.json', 'manifest.json']);
      const base = readJson(join(out, item, 'base.json'));
      assert.deepEqual(Object.keys(base).sort(), files(join(out, item, 'cand')), `${item}: base keys = cand files`);
      assert.ok(Object.values(base).every((v) => v === 'ABSENT'));
    }
    assert.deepEqual(files(join(out, 'c2', 'cand')), [PREFIX + 'index.json']);
    assert.ok(readFileSync(join(out, 'c2', 'cand', ...(PREFIX + 'index.json').split('/'))).equals(g1.indexBytes));
    for (const p of c1) assert.ok(readFileSync(join(out, 'c1a', 'cand', ...p.split('/'))).equals(g1.files.get(p.slice(PREFIX.length))));
    const plan = readJson(join(out, 'stage.json'));
    assert.deepEqual(plan.items.map((i) => i.item), ['C-ASSET-1a', 'C-ASSET-2']);
    assert.equal(plan.items[0].count, g1.files.size);
    for (const item of plan.items) {
      assert.equal(item.manifestSha256, sha(readFileSync(join(out, item.dir, 'manifest.json'))));
      assert.equal(item.baseSha256, sha(readFileSync(join(out, item.dir, 'base.json'))));
    }
    // Deterministic: same input -> byte-identical stage tree.
    const again = join(l.base, 'stage1b');
    assert.equal(stage(l, again, 'g1', null).status, 0);
    const a = files(out);
    assert.deepEqual(files(again), a);
    for (const p of a) assert.ok(readFileSync(join(out, ...p.split('/'))).equals(readFileSync(join(again, ...p.split('/')))), p);
    // A non-empty output folder is refused.
    assert.equal(stage(l, out, 'g1', null).status, 2);
  } finally { l.done(); }
});

test('--stage splits C-ASSET-1 into ordered parts of at most --max-part-files by View range, never splitting a View', () => {
  const l = lab();
  try {
    const g1 = l.gen('g1', SPEC1);
    const out = join(l.base, 'parts');
    const r = stage(l, out, 'g1', null, [], ['--max-part-files', '7']);
    assert.equal(r.status, 0, r.stdout + r.stderr);
    const plan = readJson(join(out, 'stage.json'));
    const parts = plan.items.filter((i) => i.item.startsWith('C-ASSET-1'));
    assert.deepEqual(parts.map((p) => p.item), ['C-ASSET-1a', 'C-ASSET-1b', 'C-ASSET-1c', 'C-ASSET-1d', 'C-ASSET-1e']);
    assert.equal(plan.items.at(-1).item, 'C-ASSET-2');
    const owner = new Map();
    const seen = [];
    for (const part of parts) {
      const cand = files(join(out, part.dir, 'cand'));
      assert.ok(cand.length <= 7 && cand.length === part.count, part.item);
      const manifest = readJson(join(out, part.dir, 'manifest.json'));
      assert.deepEqual(manifest.files.map((f) => f.path), cand);
      for (const f of manifest.files) {
        assert.equal(f.sha256, sha(readFileSync(join(out, part.dir, 'cand', ...f.path.split('/')))));
        const [, kind, view] = /costume\/(head|robe)\/(\d+)/.exec(f.path);
        const key = `${kind}:${view}`;
        assert.ok(!owner.has(key) || owner.get(key) === part.item, `${key} split across parts`);
        owner.set(key, part.item);
        if (seen.at(-1) !== key) seen.push(key);
      }
      assert.deepEqual(manifest.range, { from: part.range.from, to: part.range.to });
    }
    // head Views ascending, then robe Views ascending.
    assert.deepEqual(seen, ['head:1', 'head:2', 'head:3', 'head:4', 'head:5', 'head:6', 'robe:1', 'robe:2']);
    assert.deepEqual(parts.flatMap((p) => files(join(out, p.dir, 'cand'))).sort(), [...g1.files.keys()].map((r) => PREFIX + r).sort());
  } finally { l.done(); }
});

test('--stage next generation: c1 only new files, c2 base = deployed index sha; unchanged index -> no c2', () => {
  const l = lab();
  try {
    const g1 = l.gen('g1', SPEC1);
    const g2 = l.gen('g2', { ...SPEC1, salt: { 'head:1': 'b', 'robe:2': 'b' } }, { previous: 'g1' });
    const out = join(l.base, 's2');
    assert.equal(stage(l, out, 'g2', 'g1').status, 0);
    const fresh = [...relsOf(g2.record)].filter((rel) => !relsOf(g1.record).has(rel)).map((rel) => PREFIX + rel).sort();
    assert.ok(fresh.length > 0 && fresh.length < g2.record.count);
    assert.deepEqual(files(join(out, 'c1a', 'cand')), fresh);
    assert.deepEqual(readJson(join(out, 'c2', 'base.json')), { [PREFIX + 'index.json']: g1.record.index.sha256 });
    assert.ok(!dirs(out).some((d) => d.startsWith('gc-')), 'one generation is kept: nothing to delete yet');
    const same = join(l.base, 'same');
    const r = stage(l, same, 'g1', 'g1');
    assert.equal(r.status, 0, r.stdout + r.stderr);
    assert.deepEqual(dirs(same), []);
    assert.deepEqual(readJson(join(same, 'stage.json')).items, []);
  } finally { l.done(); }
});

test('--stage gc: only files in neither the current nor the deployed generation; empty cand; --older required and honoured', async () => {
  const l = lab();
  try {
    const g0 = l.gen('g0', { ...SPEC1, salt: { 'head:6': 'z' } });
    const g1 = l.gen('g1', SPEC1, { previous: 'g0' });
    const g2 = l.gen('g2', { ...SPEC1, salt: { 'head:1': 'b', 'head:2': 'b', 'head:3': 'b' } }, { previous: 'g1' });
    const g3 = l.gen('g3', { ...SPEC1, salt: { 'head:1': 'b', 'head:2': 'b', 'head:3': 'b', 'head:4': 'c', 'robe:1': 'c' } }, { previous: 'g2' });
    const need = stage(l, join(l.base, 'need'), 'g3', 'g2');
    assert.notEqual(need.status, 0);
    assert.match(need.stdout + need.stderr, new RegExp(`OLDER_REQUIRED ${g1.record.assetSetSha256}`));
    assert.ok(!existsSync(join(l.base, 'need', 'stage.json')));

    const keep = new Set([...relsOf(g3.record), ...relsOf(g2.record)]);
    const holder = new Map();
    for (const g of [g1, g0]) for (const a of g.record.assets) if (!holder.has(a.path)) holder.set(a.path, a.sha256);
    const expect = (gens) => [...new Set(gens.flatMap((g) => [...relsOf(g.record)]))].filter((rel) => !keep.has(rel)).sort();
    for (const [name, older] of [['one', ['g1']], ['two', ['g1', 'g0']]]) {
      const out = join(l.base, name);
      const r = stage(l, out, 'g3', 'g2', older, ['--gc-max-paths', '3']);
      assert.equal(r.status, 0, r.stdout + r.stderr);
      const want = expect(older.map((o) => l.gens[o]));
      assert.ok(want.length > 3, `${name}: fixture must need several gc items`);
      const gcs = dirs(out).filter((d) => d.startsWith('gc-'));
      assert.equal(gcs.length, Math.ceil(want.length / 3));
      const removed = [];
      const { workerCommandLine } = await load();
      for (const gc of gcs) {
        assert.ok(statSync(join(out, gc, 'cand')).isDirectory(), `${gc}: cand must exist`);
        assert.deepEqual(files(join(out, gc, 'cand')), [], `${gc}: cand must be empty`);
        assert.deepEqual(files(join(out, gc)), ['base.json', 'manifest.json', 'remove.txt']);
        const list = readFileSync(join(out, gc, 'remove.txt'), 'utf8').trim().split('\n');
        assert.ok(list.length <= 3);
        assert.ok(list.every((p) => p.startsWith('public\\ro\\client\\costume\\')));
        const base = readJson(join(out, gc, 'base.json'));
        assert.deepEqual(Object.keys(base).sort(), list.map((p) => p.replaceAll('\\', '/')).sort());
        for (const [key, value] of Object.entries(base)) assert.equal(value, holder.get(key.slice('public/'.length)), key);
        const manifest = readJson(join(out, gc, 'manifest.json'));
        assert.ok(manifest.commandLineLength <= 24_000);
        assert.equal(manifest.commandLineLength, workerCommandLine({ ...manifest.commandLine, removePaths: list }).length);
        removed.push(...list.map((p) => p.replaceAll('\\', '/').slice(PREFIX.length)));
      }
      assert.deepEqual(removed.sort(), want, name);
    }
    const lengthy = join(l.base, 'len');
    const { workerCommandLine } = await load();
    const sample = readJson(join(l.base, 'two', 'gc-1', 'manifest.json'));
    const budget = workerCommandLine({ ...sample.commandLine,
      candidateDir: join(lengthy, 'gc-1', 'cand'), baseManifest: join(lengthy, 'gc-1', 'base.json'),
      removePaths: sample.removePaths.slice(0, 2) }).length;
    const bounded = stage(l, lengthy, 'g3', 'g2', ['g1', 'g0'], ['--max-command-line', String(budget)]);
    assert.equal(bounded.status, 0, bounded.stdout + bounded.stderr);
    for (const gc of dirs(lengthy).filter((d) => d.startsWith('gc-')))
      assert.ok(readJson(join(lengthy, gc, 'manifest.json')).commandLineLength <= budget, gc);
    assert.ok(dirs(lengthy).filter((d) => d.startsWith('gc-')).length > 1);
  } finally { l.done(); }
});

test('--stage gc: more deletions than --gc-max-total stops with a reason and writes nothing', () => {
  const l = lab();
  try {
    l.gen('g1', SPEC1);
    l.gen('g2', { ...SPEC1, salt: { 'head:1': 'b', 'head:2': 'b' } }, { previous: 'g1' });
    l.gen('g3', { ...SPEC1, salt: { 'head:1': 'c', 'head:2': 'c' } }, { previous: 'g2' });
    const out = join(l.base, 'over');
    const r = stage(l, out, 'g3', 'g2', ['g1'], ['--gc-max-total', '2']);
    assert.notEqual(r.status, 0);
    assert.match(r.stdout + r.stderr, /STOP GC_OVER_LIMIT \d+ > 2/);
    assert.ok(!existsSync(out) || files(out).length === 0);
  } finally { l.done(); }
});

test('safety: record paths reject Windows separators; hard limits cannot be raised', async () => {
  const l = lab();
  try {
    const g = l.gen('g1', SPEC1);
    const { checkRecord } = await load();
    const bad = structuredClone(g.record);
    bad.assets[0].path = bad.assets[0].path.replace('/1-', '/1-..\\..\\');
    assert.ok(checkRecord(bad).some((p) => p.startsWith('BAD_PATH')), 'backslash path accepted');
    for (const [flag, value] of [['--max-part-files', '10001'], ['--gc-max-paths', '201'],
      ['--gc-max-total', '2001'], ['--max-command-line', '24001']])
      assert.equal(stage(l, join(l.base, 'limit'), 'g1', null, [], [flag, value]).status, 2, flag);
  } finally { l.done(); }
});

test('coverage fails closed for a pool item absent from item_db', async () => {
  const l = lab();
  try {
    const g = l.gen('g1', SPEC1);
    const native = join(l.base, 'missing-native');
    mkdirSync(join(native, 'conf'), { recursive: true });
    mkdirSync(join(native, 'db', 're'), { recursive: true });
    writeFileSync(join(native, 'conf', 'gacha_costume_pools.json'), JSON.stringify({ machines: { a: { E: [999] } } }));
    writeFileSync(join(native, 'conf', 'gacha_shared_rewards.json'), '{"rewards":[]}');
    writeFileSync(join(native, 'db', 're', 'item_db_equip.yml'), 'Body:\n');
    const { coverage } = await load();
    const c = coverage({ record: g.record, allowlist: { entries: [] }, nativeRepo: native });
    assert.equal(c.status, 'FAIL');
    assert.deepEqual(c.missingItems, [999]);
  } finally { l.done(); }
});

test('--stage checks unchanged local files too, and refuses output inside source', () => {
  const l = lab();
  try {
    const g = l.gen('g1', SPEC1);
    const nested = stage(l, join(g.root, 'stage'), 'g1', null);
    assert.equal(nested.status, 2, nested.stdout + nested.stderr);
    assert.ok(!existsSync(join(g.root, 'stage')));
    const rel = [...g.files.keys()].find((r) => r.endsWith('.png'));
    writeFileSync(join(g.root, ...rel.split('/')), 'changed');
    const r = stage(l, join(l.base, 'same-tampered'), 'g1', 'g1');
    assert.equal(r.status, 1, r.stdout + r.stderr);
    assert.match(r.stdout + r.stderr, /STAGE_ROOT_MISMATCH/);
  } finally { l.done(); }
});

test('--stage refuses a local tree that does not match the record', () => {
  const l = lab();
  try {
    const g1 = l.gen('g1', SPEC1);
    const rel = [...g1.files.keys()].find((r) => r.endsWith('.png'));
    writeFileSync(join(g1.root, ...rel.split('/')), 'changed');
    const r = stage(l, join(l.base, 'bad'), 'g1', null);
    assert.equal(r.status, 1, r.stdout + r.stderr);
    assert.match(r.stdout + r.stderr, /STAGE_ROOT_MISMATCH/);
  } finally { l.done(); }
});
