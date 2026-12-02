import assert from 'node:assert/strict';
import { mkdtempSync, rmSync, readdirSync, readFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { pathToFileURL } from 'node:url';
import { brotliCompressSync, constants } from 'node:zlib';
import { buildAppearance, makePack, makeWriter, sha256 } from '../../../scripts/lib/ro-appearance-pack.mjs';
import { parsePack, readAppearance } from '../../../scripts/lib/ro-appearance-consumer.mjs';
import { assembleShards } from '../../../scripts/lib/ro-appearance-shards.mjs';

const groups = ['stand', 'walk', 'sit', 'attack', 'attack2', 'attack3'];
export function input(width = 128, height = 160, palette = true) {
  const header = Buffer.from([83, 80, 1, 2, 0, 0, 4, 0]), frames = [];
  let seed = 123456789;
  for (let f = 0; f < 4; f++) {
    const h = Buffer.alloc(4); h.writeUInt16LE(width); h.writeUInt16LE(height, 2);
    const pixels = Buffer.alloc(width * height * 4);
    for (let i = 0; i < pixels.length; i++) { seed ^= seed << 13; seed ^= seed >>> 17; seed ^= seed << 5; pixels[i] = seed & 255; }
    frames.push(h, pixels);
  }
  const spr = Buffer.concat([header, ...frames, ...(palette ? [Buffer.alloc(1024)] : [])]);
  const actHeader = Buffer.from([65, 67, 5, 2, 96, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0]), parts = [actHeader];
  const i32 = n => { const b = Buffer.alloc(4); b.writeInt32LE(n); return b; };
  const f32 = n => { const b = Buffer.alloc(4); b.writeFloatLE(n); return b; };
  for (let a = 0; a < 96; a++) {
    const frame = a < 8 ? 0 : a < 16 ? 1 : a < 32 ? 2 : 3;
    parts.push(i32(1), Buffer.alloc(32), i32(1), i32(a), i32(-a), i32(frame), i32(0), Buffer.from([255, 255, 255, 255]), f32(1), f32(1), i32(0), i32(1), i32(0), i32(0), i32(-1), i32(0));
  }
  parts.push(i32(0)); for (let a = 0; a < 96; a++) parts.push(f32(a + 0.25));
  return { spr, act: Buffer.concat(parts) };
}
const enc = bytes => brotliCompressSync(bytes, { params: { [constants.BROTLI_PARAM_QUALITY]: 5 } }).length;
const indexed = built => { assert('rootRel' in built); return built.rootRel; };
const head = loaded => [...loaded.shards.values()].find(s => s.kind === 'head');
const robe = loaded => [...loaded.shards.values()].find(s => s.kind === 'jobsex');
export async function splitCase() {
  const dir = mkdtempSync(join(tmpdir(), 'r2-split-'));
  try {
    const large = input(), small = input(2, 2), client = sha256('r2 original fixtures');
    assert(enc(makePack(large.spr, large.act).bytes) > 262144);
    const assets = [
      { kind: 'head', id: 1, sex: 'male', ...large }, { kind: 'head', id: 2, sex: 'male', ...small },
      { kind: 'robe', id: 1, job: 'novice', sex: 'male', act: large.act, jobSpr: large.spr, topLayer: 1 },
      { kind: 'robe', id: 2, job: 'novice', sex: 'male', act: small.act, sharedSpr: small.spr },
    ];
    const out = join(dir, 'store'), built = buildAppearance({ out, client, assets }), rootRel = indexed(built);
    assert.deepEqual(built.missing, []);
    const loaded = await readAppearance(out, rootRel), h = head(loaded), r = robe(loaded);
    assert.equal(loaded.root.limits.objEncMax, 262144);
    for (const entry of [h.entries['1'].male, r.robe['1']]) {
      assert.equal(entry.groups, 'SWDABC'); assert.equal(entry.obj, undefined);
      assert.deepEqual(Object.keys(entry.objects), groups);
      for (const [g, ref] of Object.entries(entry.objects)) {
        assert(ref.enc <= 262144); assert.equal(readFileSync(join(out, ref.obj + '.br')).length, ref.enc);
        const pack = loaded.objects.get(ref.obj);
        assert.deepEqual(Object.keys(pack.meta.groups), [g]);
        // ACT v2.5 fixture: one frame, source action number in offset, raw interval = action + .25.
        const base = { stand: 0, walk: 8, sit: 16, attack: 40, attack2: 80, attack3: 88 }[g];
        for (let d = 0; d < 8; d++) {
          const action = pack.meta.groups[g].d[d]; assert.equal(action.iv, base + d + 0.25);
          assert.equal(action.f[0].l[0][2], base + d);
        }
        const sourceIndex = Math.min(groups.indexOf(g), 3), pixels = large.spr.subarray(12 + sourceIndex * (128 * 160 * 4 + 4));
        assert.deepEqual([...pack.sprite.frames[0].rgba.subarray(0, 4)], [...pixels.subarray((160 - 1) * 128 * 4, (160 - 1) * 128 * 4 + 4)].reverse());
      }
    }
    assert.equal(r.robe['1'].spr, 'job'); assert.equal(r.robe['1'].topLayer, 1);
    assert.deepEqual(r.robe['1'].pass, { stand: 'BBBFFFBB', walk: 'BBBFFFBB', sit: 'BBBFFFBB', attack: 'BBBFFFBB', attack2: 'BBBFFFBB', attack3: 'BBBFFFBB' });
    for (const entry of [h.entries['2'].male, r.robe['2']]) { assert.equal(typeof entry.obj, 'string'); assert.equal(entry.objects, undefined); assert.equal(entry.groups, 'SWDABC'); }
    assert.equal(loaded.objects.size, 7); // Six group objects + one small object, shared by head/robe.
    assert.equal(buildAppearance({ out, client, assets }).state.written, 0);
    const deferredOut = join(dir, 'deferred'), part = buildAppearance({ out: deferredOut, client, assets, deferIndexes: true });
    assert('shards' in part);
    const assembled = assembleShards({ out: deferredOut, client, parts: [part] });
    assert.equal(assembled.rootRel, rootRel); assert.equal((await readAppearance(deferredOut, assembled.rootRel)).objects.size, 7);
    // §r6: only final group|dir objects may exceed 256 KiB, up to 512 KiB.
    const exception = input(300, 300), exceptionOut = join(dir, 'direction-exceptions');
    const accepted = buildAppearance({ out: exceptionOut, client, assets: [{ kind: 'head', id: 3, sex: 'male', key: 'r2-exception', ...exception }] });
    assert.deepEqual(accepted.missing, []);
    const acceptedStore = await readAppearance(exceptionOut, indexed(accepted)), entry = head(acceptedStore).entries['3'].male;
    const expectedKeys = groups.flatMap(g => Array.from({ length: 8 }, (_, d) => `${g}|${d}`));
    assert.equal(entry.groups, 'SWDABC'); assert.equal(entry.obj, undefined);
    assert.deepEqual(Object.keys(entry.objects), expectedKeys);
    assert.equal(acceptedStore.objects.size, 48);
    const expectedExceptions = [];
    for (const g of groups) for (let d = 0; d < 8; d++) {
      const key = `${g}|${d}`, ref = entry.objects[key], pack = acceptedStore.objects.get(ref.obj);
      const size = enc(makePack(exception.spr, exception.act, [g], undefined, d).bytes);
      assert(size > 262144 && size <= 524288);
      assert.equal(ref.enc, size); assert.equal(readFileSync(join(exceptionOut, ref.obj + '.br')).length, size);
      assert.equal(pack.meta.v, 2); assert.equal(pack.meta.group, g); assert.equal(pack.meta.dir, d);
      assert.deepEqual(Object.keys(pack.meta.groups), [g]); assert.equal(pack.meta.groups[g].d.length, 1);
      const base = { stand: 0, walk: 8, sit: 16, attack: 40, attack2: 80, attack3: 88 }[g];
      assert.equal(pack.meta.groups[g].d[0].iv, base + d + 0.25);
      assert.equal(pack.meta.groups[g].d[0].f[0].l[0][2], base + d);
      expectedExceptions.push({ key: `r2-exception:${key}`, obj: ref.obj, enc: size });
    }
    assert.deepEqual(accepted.exceptions, expectedExceptions);
    const oversized = input(384, 384), oversizedOut = join(dir, 'group-too-large');
    assert(enc(makePack(oversized.spr, oversized.act, ['stand'], undefined, 0).bytes) > 524288);
    assert.throws(() => buildAppearance({ out: oversizedOut, client, assets: [{ kind: 'head', id: 3, sex: 'male', ...oversized }] }), /CAP_EXCEEDED encoded object.*stand\|7.*\d+/);
    assert.equal(readdirSync(dir).includes('group-too-large'), false, 'early oversized direction must leave no partial output');
    const largeFrameBytes = 384 * 384 * 4 + 4;
    const lateOversized = Buffer.concat([small.spr.subarray(0, 68), oversized.spr.subarray(8 + 3 * largeFrameBytes, 8 + 4 * largeFrameBytes), Buffer.alloc(1024)]);
    const lateOut = join(dir, 'late-group-too-large');
    assert(enc(makePack(lateOversized, small.act, ['attack'], undefined, 7).bytes) > 524288);
    assert.throws(() => buildAppearance({ out: lateOut, client, assets: [{ kind: 'head', id: 4, sex: 'male', spr: lateOversized, act: small.act }] }), /CAP_EXCEEDED encoded object.*attack\|7.*\d+/);
    assert.equal(readdirSync(dir).includes('late-group-too-large'), false, 'late oversized direction must leave no partial output');
    return { objects: loaded.objects.size, splitEntries: 2 };
  } finally { rmSync(dir, { recursive: true, force: true }); }
}
export async function invalidSplitCase(mode) {
  const dir = mkdtempSync(join(tmpdir(), 'r2-invalid-'));
  try {
    const data = input(), client = sha256('r2 invalid fixture');
    const built = buildAppearance({ out: dir, client, assets: [{ kind: 'head', id: 1, sex: 'male', ...data }] });
    const loaded = await readAppearance(dir, indexed(built)), shard = structuredClone(head(loaded)), entry = shard.entries['1'].male;
    if (mode === 'missing') delete entry.objects.walk;
    else if (mode === 'swapped') [entry.objects.stand, entry.objects.walk] = [entry.objects.walk, entry.objects.stand];
    else if (mode === 'flags') entry.groups = 'S';
    else if (mode === 'extra') entry.objects.fly = entry.objects.stand;
    else throw Error('unknown invalid mode');
    // Re-hash all surrounding indexes: rejection must be semantic, not stale identity/accounting.
    const writer = makeWriter({ out: dir }), json = value => Buffer.from(JSON.stringify(value));
    const bytes = json(shard), rel = `shard/head-1-1.${sha256(bytes).slice(0, 16)}.json`;
    writer.put(rel, bytes);
    const root = structuredClone(loaded.root); root.shards.head = [[rel, 1, 1]];
    root.assetSet = sha256([...new Set([rel, ...Object.values(entry.objects).map(ref => ref.obj)])].sort((a, b) => a < b ? -1 : a > b ? 1 : 0).join('\n'));
    const rootBytes = json(root), rootRel = `root.${sha256(rootBytes).slice(0, 16)}.json`; writer.put(rootRel, rootBytes);
    await assert.rejects(() => readAppearance(dir, rootRel), /group/);
  } finally { rmSync(dir, { recursive: true, force: true }); }
}
export function rgbaCase() {
  for (const paletteBytes of [0, 822, 1024]) {
    const data = input(2, 2, paletteBytes > 0);
    if (paletteBytes === 822) data.spr = data.spr.subarray(0, data.spr.length - 202); // Real 1440's unused palette is only 822 bytes.
    const pack = makePack(data.spr, data.act), parsed = parsePack(pack.bytes);
    assert.equal(parsed.sprite.indexedCount, 0); assert.equal(parsed.sprite.frames.length, 4);
    const sourcePack = Buffer.concat([pack.bytes.subarray(0, 8 + pack.bytes.readUInt32LE(4)), data.spr]);
    assert.deepEqual(parsePack(sourcePack).sprite, parsed.sprite);
    for (let f = 0; f < 4; f++) {
      const source = data.spr.subarray(12 + f * 20, 28 + f * 20), expected = Buffer.concat([source.subarray(8, 12), source.subarray(12, 16), source.subarray(0, 4), source.subarray(4, 8)].map(px => Buffer.from(px).reverse()));
      assert.deepEqual(parsed.sprite.frames[f].rgba, expected);
    }
    assert.throws(() => makePack(data.spr.subarray(0, data.spr.length - paletteBytes - 1), data.act), /SPR/);
    const sprStart = 8 + pack.bytes.readUInt32LE(4), storedTail = pack.bytes.length - sprStart - 88;
    const truncated = pack.bytes.subarray(0, pack.bytes.length - storedTail - 1);
    assert.throws(() => parsePack(truncated), /SPR/);
  }
}
export function indexedPaletteCase() {
  // 1 indexed 32x40 RLE image keeps the malformed file >1024 bytes, so a header-size check is not enough.
  const h = Buffer.from([83, 80, 1, 2, 1, 0, 0, 0, 32, 0, 40, 0, 0, 5]), spr = Buffer.concat([h, Buffer.alloc(1280, 1)]);
  const data = input(2, 2), act = Buffer.from(data.act);
  for (let a = 0; a < 96; a++) { const offset = 16 + a * 92; act.writeInt32LE(0, offset + 48); act.writeInt32LE(0, offset + 72); }
  assert.throws(() => makePack(spr, act), /SPR/);
  // Also exercise strict public RAP1 parser, with valid metadata and no palette.
  const pack = makePack(data.spr, data.act), len = pack.bytes.readUInt32LE(4), meta = JSON.parse(pack.bytes.subarray(8, 8 + len));
  for (const group of Object.values(meta.groups)) for (const d of group.d) for (const f of d.f) { f.l[0][0] = 0; f.l[0][1] = 0; }
  const j = Buffer.from(JSON.stringify(meta)), header = Buffer.alloc(8); header.write('RAP1'); header.writeUInt32LE(j.length, 4);
  assert.throws(() => parsePack(Buffer.concat([header, j, spr])), /SPR/);
}
if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  const mode = process.argv[2];
  if (mode === 'split') await splitCase(); else if (mode === 'rgba') rgbaCase(); else if (mode === 'indexed') indexedPaletteCase(); else await invalidSplitCase(mode);
  console.log('R2_PUBLIC_CASE_PASS ' + mode);
}
