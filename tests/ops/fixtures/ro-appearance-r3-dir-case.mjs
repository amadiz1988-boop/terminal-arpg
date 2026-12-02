import assert from 'node:assert/strict';
import { mkdtempSync, rmSync, existsSync, readFileSync, writeFileSync, mkdirSync } from 'node:fs';
import { spawnSync } from 'node:child_process';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { pathToFileURL, fileURLToPath } from 'node:url';
import { brotliCompressSync, constants } from 'node:zlib';
import { buildAppearance, makePack, makeWriter, sha256, GROUPS } from '../../../scripts/lib/ro-appearance-pack.mjs';
import { parsePack, readAppearance } from '../../../scripts/lib/ro-appearance-consumer.mjs';
import { assembleShards } from '../../../scripts/lib/ro-appearance-shards.mjs';

const enc = b => brotliCompressSync(b, { params: { [constants.BROTLI_PARAM_QUALITY]: 5 } }).length;
const client = sha256('original r3 direction fixture');
const i32 = n => { const b = Buffer.alloc(4); b.writeInt32LE(n); return b; };
const f32 = n => { const b = Buffer.alloc(4); b.writeFloatLE(n); return b; };
// Eight distinct high-entropy SPR frames are used by stand, one per original ACT direction.
// Other groups use the tiny ninth frame. Position/interval encode the independent source action number.
export function input(oversized = false) {
  let seed = 17319;
  const parts = [Buffer.from([83, 80, 1, 2, 0, 0, 9, 0])];
  for (let f = 0; f < 9; f++) {
    const width = f === 8 ? 2 : oversized && f >= 6 ? 300 : 120, height = f === 8 ? 2 : oversized && f >= 6 ? 300 : 100;
    const h = Buffer.alloc(4); h.writeUInt16LE(width); h.writeUInt16LE(height, 2);
    const pixels = Buffer.alloc(width * height * 4);
    for (let n = 0; n < pixels.length; n++) { seed ^= seed << 13; seed ^= seed >>> 17; seed ^= seed << 5; pixels[n] = seed & 255; }
    parts.push(h, pixels);
  }
  const act = [Buffer.from([65, 67, 5, 2, 96, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0])];
  for (let a = 0; a < 96; a++) {
    act.push(i32(1), Buffer.alloc(32), i32(1), i32(a), i32(-a), i32(a < 8 ? a : 8), i32(a % 2),
      Buffer.from([255, 255, 255, 255]), f32(1), f32(1), i32(a), i32(1), i32(0), i32(0), i32(-1), i32(0));
  }
  act.push(i32(0)); for (let a = 0; a < 96; a++) act.push(f32(a + 0.25));
  return { spr: Buffer.concat(parts), act: Buffer.concat(act) };
}
async function withStore(run) {
  const dir = mkdtempSync(join(tmpdir(), 'r3-dir-'));
  try { return await run(dir); } finally { rmSync(dir, { recursive: true, force: true }); }
}
export async function directionCase() {
  return withStore(async dir => {
    const data = input();
    assert(enc(makePack(data.spr, data.act).bytes) > 262144);
    assert(enc(makePack(data.spr, data.act, ['stand']).bytes) > 262144);
    assert(enc(makePack(data.spr, data.act, ['walk']).bytes) <= 262144);
    const assets = [{ kind: 'head', id: 1, sex: 'male', ...data },
      { kind: 'robe', id: 1, sex: 'male', job: 'novice', jobSpr: data.spr, act: data.act, topLayer: 3 }];
    const built = buildAppearance({ out: dir, client, assets });
    assert.deepEqual(built.missing, []);
    const loaded = await readAppearance(dir, built.rootRel);
    const entries = [...loaded.shards.values()].map(s => s.kind === 'head' ? s.entries['1'].male : s.robe['1']);
    const keys = [...Array.from({ length: 8 }, (_, d) => `stand|${d}`), 'walk', 'sit', 'attack', 'attack2', 'attack3'];
    for (const entry of entries) {
      assert.equal(entry.groups, 'SWDABC'); assert.equal(entry.obj, undefined);
      assert.deepEqual(Object.keys(entry.objects), keys);
      for (const [key, ref] of Object.entries(entry.objects)) {
        const [group, direction] = key.split('|'), pack = loaded.objects.get(ref.obj), base = GROUPS[group];
        assert.equal(readFileSync(join(dir, `${ref.obj}.br`)).length, ref.enc);
        assert(ref.enc <= 262144); assert.equal(ref.dec, pack.dec);
        const dirs = direction === undefined ? Array.from({ length: 8 }, (_, d) => d) : [Number(direction)];
        assert.equal(pack.meta.v, direction === undefined ? 1 : 2);
        assert.deepEqual(Object.keys(pack.meta.groups), [group]);
        if (direction !== undefined) { assert.equal(pack.meta.group, group); assert.equal(pack.meta.dir, Number(direction)); }
        const actions = pack.meta.groups[group].d; assert.equal(actions.length, dirs.length);
        dirs.forEach((d, index) => {
          const action = actions[index]; assert.equal(action.iv, base + d + 0.25);
          assert.deepEqual(action.f[0].l[0].slice(2, 8), [base + d, 0 - (base + d), (base + d) % 2, 1, 1, base + d]);
          const srcFrame = group === 'stand' ? d : 8;
          const offset = 8 + srcFrame * (120 * 100 * 4 + 4) + 4;
          const width = srcFrame === 8 ? 2 : 120, height = srcFrame === 8 ? 2 : 100;
          const pixel = data.spr.subarray(offset + (height - 1) * width * 4, offset + (height - 1) * width * 4 + 4);
          assert.deepEqual(pack.sprite.frames[action.f[0].l[0][0]].rgba.subarray(0, 4), Buffer.from(pixel).reverse());
        });
      }
    }
    const robe = [...loaded.shards.values()].find(s => s.kind === 'jobsex').robe['1'];
    assert.equal(robe.spr, 'job'); assert.equal(robe.topLayer, 3);
    assert.deepEqual(robe.pass, { stand: 'BBBFFFBB', walk: 'BBBFFFBB', sit: 'BBBFFFBB', attack: 'BBBFFFBB', attack2: 'BBBFFFBB', attack3: 'BBBFFFBB' });
    assert.equal(loaded.objects.size, 13);
    assert.equal(loaded.decodedBytes, [...loaded.objects.values()].reduce((n, p) => n + p.dec, 0));
    assert.equal(built.state.files, 16); // 13 objects, two shards, one root; head/robe share h16s.
    assert.equal(buildAppearance({ out: dir, client, assets }).state.written, 0);
    const deferredOut = join(dir, 'deferred'), part = buildAppearance({ out: deferredOut, client, assets, deferIndexes: true });
    const assembled = assembleShards({ out: deferredOut, client, parts: [part] });
    assert.equal(assembled.rootRel, built.rootRel);
    assert.equal(assembled.state.bytes, built.state.bytes);
    assert.equal((await readAppearance(deferredOut, assembled.rootRel)).decodedBytes, loaded.decodedBytes);
  });
}

export async function allDirectionsCase() {
  return withStore(async dir => {
    const data = input();
    for (let a = 8; a < 96; a++) data.act.writeInt32LE(a % 8, 16 + a * 92 + 48);
    const built = buildAppearance({ out: dir, client, assets: [{ kind: 'head', id: 1, sex: 'male', ...data }] });
    const loaded = await readAppearance(dir, built.rootRel), entry = [...loaded.shards.values()][0].entries['1'].male;
    assert.deepEqual(Object.keys(entry.objects), Object.keys(GROUPS).flatMap(g => Array.from({ length: 8 }, (_, d) => `${g}|${d}`)));
    assert.equal(loaded.objects.size, 48);
    assert.equal(built.sources.length, 48);
    for (const row of built.sources) {
      const pack = loaded.objects.get(row.obj); assert.equal(pack.meta.dir, row.dir);
      assert.equal(pack.meta.groups[row.groups[0]].d[0].iv, GROUPS[row.groups[0]] + row.dir + 0.25);
    }
  });
}
export async function cliCase() {
  return withStore(async dir => {
    const data = input(), raw = join(dir, 'raw'); mkdirSync(join(raw, 'fixture'), { recursive: true });
    const files = {};
    for (const kind of ['spr', 'act']) {
      writeFileSync(join(raw, 'fixture', `input.${kind}`), data[kind]);
      files[`input.${kind}`] = { variants: [{ source: 'fixture.grf', safePath: `input.${kind}`, sha256: sha256(data[kind]) }] };
    }
    const inventory = { files, categories: Object.fromEntries(['head', 'robe', 'body', 'hair'].map(kind => [kind, { records: kind === 'head' ? [{ view: 1, sex: 'male', complete: true, files: Object.keys(files) }] : [] }])) };
    const inv = join(dir, 'inventory.json'), selection = join(dir, 'selection.json');
    writeFileSync(inv, JSON.stringify(inventory)); writeFileSync(selection, JSON.stringify({ head: { ids: [1] } }));
    const cli = fileURLToPath(new URL('../../../scripts/build-ro-appearance.mjs', import.meta.url));
    const oracle = fileURLToPath(new URL('../../../scripts/lib/ro-client-image.mjs', import.meta.url));
    const result = spawnSync(process.execPath, ['--max-old-space-size=512', cli, '--inventory', inv, '--selection', selection, '--raw', raw, '--out', join(dir, 'out'), '--oracle', oracle], { encoding: 'utf8', timeout: 60000 });
    assert.equal(result.error, undefined); assert.equal(result.signal, null); assert.equal(result.status, 0, result.stderr);
    const report = JSON.parse(result.stdout); assert.equal(report.pass, true); assert.equal(report.goldenDirections, 48);
    assert.equal(report.entries, 13); assert.equal(report.written, 0); assert.equal(report.deterministic, true);
  });
}
export async function invalidCase(mode) {
  return withStore(async dir => {
    const built = buildAppearance({ out: dir, client, assets: [{ kind: 'head', id: 1, sex: 'male', ...input() }] });
    const loaded = await readAppearance(dir, built.rootRel), shard = structuredClone([...loaded.shards.values()][0]), entry = shard.entries['1'].male;
    if (mode === 'missing') delete entry.objects['stand|7'];
    else if (mode === 'swapped') [entry.objects['stand|0'], entry.objects['stand|1']] = [entry.objects['stand|1'], entry.objects['stand|0']];
    else if (mode === 'mixed') entry.objects.stand = entry.objects['stand|0'];
    else if (mode === 'group-dir') entry.objects['walk|0'] = entry.objects.walk;
    else if (mode === 'extra') entry.objects['stand|8'] = entry.objects['stand|0'];
    else if (mode === 'wrong-group') entry.objects['stand|0'] = entry.objects.walk;
    else if (mode === 'accounting') entry.objects['stand|1'].dec++;
    else if (mode === 'reordered') entry.objects = Object.fromEntries(Object.entries(entry.objects).reverse());
    else throw Error('Unknown mode');
    const writer = makeWriter({ out: dir }), bytes = Buffer.from(JSON.stringify(shard)), rel = `shard/head-1-1.${sha256(bytes).slice(0, 16)}.json`;
    writer.put(rel, bytes);
    const root = structuredClone(loaded.root); root.shards.head = [[rel, 1, 1]];
    root.assetSet = sha256([...new Set([rel, ...Object.values(entry.objects).map(r => r.obj)])].sort((a, b) => a.localeCompare(b, 'en')).join('\n'));
    const rootBytes = Buffer.from(JSON.stringify(root)), rootRel = `root.${sha256(rootBytes).slice(0, 16)}.json`; writer.put(rootRel, rootBytes);
    if (mode === 'reordered') assert.equal((await readAppearance(dir, rootRel)).objects.size, loaded.objects.size);
    else await assert.rejects(() => readAppearance(dir, rootRel), /direction|group|object dec/);
  });
}
export async function stopCase() {
  return withStore(async dir => {
    const data = input(true), expected = [6, 7].map(d => ({ d, enc: enc(makePack(data.spr, data.act, ['stand'], undefined, d).bytes) }));
    assert(expected.every(r => r.enc > 262144 && r.enc <= 524288));
    const acceptedOut = join(dir, 'direction-exceptions');
    const accepted = buildAppearance({ out: acceptedOut, client, assets: [{ kind: 'head', id: 1, sex: 'male', key: 'r3-exception', ...data }] });
    assert.deepEqual(accepted.missing, []);
    const loaded = await readAppearance(acceptedOut, accepted.rootRel), entry = [...loaded.shards.values()][0].entries['1'].male;
    assert.deepEqual(Object.keys(entry.objects), [...Array.from({ length: 8 }, (_, d) => `stand|${d}`), 'walk', 'sit', 'attack', 'attack2', 'attack3']);
    assert.equal(loaded.objects.size, 13);
    assert.deepEqual(accepted.exceptions, expected.map(({ d, enc: size }) => ({ key: `r3-exception:stand|${d}`, obj: entry.objects[`stand|${d}`].obj, enc: size })));
    for (const { d, enc: size } of expected) {
      const ref = entry.objects[`stand|${d}`], pack = loaded.objects.get(ref.obj);
      assert.equal(ref.enc, size); assert.equal(readFileSync(join(acceptedOut, `${ref.obj}.br`)).length, size);
      assert.equal(pack.meta.v, 2); assert.equal(pack.meta.group, 'stand'); assert.equal(pack.meta.dir, d);
      assert.equal(pack.meta.groups.stand.d.length, 1); assert.equal(pack.meta.groups.stand.d[0].iv, d + 0.25);
      assert.equal(pack.meta.groups.stand.d[0].f[0].l[0][2], d);
    }
    // Keep the original input() intact; enlarge only the two late SPR frames locally.
    const frames = [data.spr.subarray(0, 8)];
    let offset = 8, seed = 17319;
    for (let f = 0; f < 9; f++) {
      const end = offset + 4 + data.spr.readUInt16LE(offset) * data.spr.readUInt16LE(offset + 2) * 4;
      if (f === 6 || f === 7) {
        const header = Buffer.alloc(4); header.writeUInt16LE(384); header.writeUInt16LE(384, 2);
        const pixels = Buffer.alloc(384 * 384 * 4);
        for (let n = 0; n < pixels.length; n++) { seed ^= seed << 13; seed ^= seed >>> 17; seed ^= seed << 5; pixels[n] = seed & 255; }
        frames.push(header, pixels);
      } else frames.push(data.spr.subarray(offset, end));
      offset = end;
    }
    const oversized = { spr: Buffer.concat(frames), act: data.act };
    const rejected = [6, 7].map(d => ({ d, enc: enc(makePack(oversized.spr, oversized.act, ['stand'], undefined, d).bytes) }));
    assert(rejected.every(r => r.enc > 524288));
    const out = join(dir, 'must-not-exist');
    let error;
    try { buildAppearance({ out, client, assets: [{ kind: 'head', id: 1, sex: 'male', ...oversized }] }); } catch (e) { error = e; }
    assert.match(error?.message ?? '', /CAP_EXCEEDED encoded object/);
    assert.equal(existsSync(out), false, 'all directions must be preflighted before any object is written');
    for (const { d, enc: size } of rejected) assert((error.message).includes(`stand|${d} ${size}`), error.message);
  });
}
export function metadataCase() {
  const data = input(), pack = makePack(data.spr, data.act, ['stand'], undefined, 3);
  const meta = parsePack(pack.bytes).meta;
  assert.equal(meta.v, 2); assert.equal(meta.dir, 3); assert.equal(meta.group, 'stand');
  function change(fn) {
    const copy = structuredClone(meta); fn(copy);
    const j = Buffer.from(JSON.stringify(copy)), h = Buffer.alloc(8); h.write('RAP1'); h.writeUInt32LE(j.length, 4);
    const bytes = Buffer.concat([h, j, pack.bytes.subarray(8 + pack.bytes.readUInt32LE(4))]);
    assert.throws(() => parsePack(bytes), /direction|group|meta/);
  }
  for (const value of [-1, 8, 0.5, '3', null]) change(m => { m.dir = value; });
  change(m => { m.group = 'walk'; }); change(m => { m.groups.walk = m.groups.stand; });
  change(m => { delete m.dir; }); change(m => { m.v = 1; });
  change(m => { m.groups.stand.d.push(m.groups.stand.d[0]); });
  assert.throws(() => makePack(data.spr, data.act, ['stand', 'walk'], undefined, 0), /direction/);
  for (const d of [-1, 8, 1.5, '0']) assert.throws(() => makePack(data.spr, data.act, ['stand'], undefined, d), /direction/);
}
if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  const mode = process.argv[2];
  if (mode === 'direction') await directionCase(); else if (mode === 'stop') await stopCase(); else if (mode === 'metadata') metadataCase(); else await invalidCase(mode);
  console.log('R3_PUBLIC_CASE_PASS ' + mode);
}
