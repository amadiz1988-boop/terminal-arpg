import assert from 'node:assert/strict';
import { mkdtempSync, mkdirSync, writeFileSync, rmSync, readFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, dirname } from 'node:path';
import { brotliCompressSync, brotliDecompressSync } from 'node:zlib';
import { pathToFileURL } from 'node:url';
import { buildAppearance, makePack, sha256, LIMITS } from './ro-appearance-pack.mjs';
import { parsePack, readAppearance } from './ro-appearance-consumer.mjs';
import { fixture } from './ro-appearance-contract-case.mjs';

const packed = (meta, spr) => {
  const j = Buffer.from(JSON.stringify(meta)), h = Buffer.alloc(8); h.write('RAP1'); h.writeUInt32LE(j.length, 4);
  return Buffer.concat([h, j, spr]);
};
function largePack(count) {
  const h = Buffer.from([83, 80, 1, 2, 0, 0, 0, 0]), frames = [];
  h.writeUInt16LE(count, 4);
  const pixels = 1024 * 1024, runs = [];
  for (let n = pixels; n > 0; n -= Math.min(n, 255)) runs.push(0, Math.min(n, 255));
  const rle = Buffer.from(runs), fh = Buffer.alloc(6); fh.writeUInt16LE(1024); fh.writeUInt16LE(1024, 2); fh.writeUInt16LE(rle.length, 4);
  for (let i = 0; i < count; i++) frames.push(fh, rle);
  return packed({ v: 1, groups: { stand: { d: Array.from({ length: 8 }, () => ({ iv: 4, f: [{ l: [[0, 0, 0, 0, 0, 1, 1, 0]], a: null }] })) } } }, Buffer.concat([h, ...frames, Buffer.alloc(1024)]));
}
function actUsingSprites(count) {
  const header = Buffer.from([65, 67, 0, 1, 8, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0]), parts = [header];
  const i32 = n => { const b = Buffer.alloc(4); b.writeInt32LE(n); return b; };
  for (let d = 0; d < 8; d++) {
    const frames = d === 0 ? Math.ceil(count / 64) : 1; parts.push(i32(frames));
    for (let f = 0; f < frames; f++) {
      const layers = d === 0 ? Math.min(64, count - f * 64) : 1;
      parts.push(Buffer.alloc(32), i32(layers));
      for (let l = 0; l < layers; l++) parts.push(i32(0), i32(0), i32(d === 0 ? f * 64 + l : 0), i32(0));
    }
  }
  return Buffer.concat(parts);
}
export async function invalidCases() {
  let rejected = 0;
  const input = fixture(), valid = makePack(input.spr, input.act).bytes;
  const length = valid.readUInt32LE(4), meta = JSON.parse(valid.subarray(8, 8 + length)), spr = valid.subarray(8 + length);
  const badSpr = Buffer.from(input.spr); badSpr[0] |= 128;
  const badAct = Buffer.from(input.act); badAct[0] |= 128;
  assert.throws(() => makePack(badSpr, input.act), /Invalid SPR/); rejected++;
  assert.throws(() => makePack(input.spr, badAct), /Invalid ACT magic/); rejected++;
  for (const mutate of [
    b => { b.writeUInt32LE(b.length, 4); return b; },
    b => { b[0] = 0; return b; },
    b => { for (let i = 0; i < 4; i++) b[i] |= 128; return b; },
    () => packed({ ...meta, dependencies: ['obj/0000000000000000.rap'] }, spr),
    () => { const m = structuredClone(meta); m.groups.stand.d[0].f[0].s = 99; return packed(m, spr); },
    () => { const m = structuredClone(meta); m.groups.stand.d[0].f[0].l[0][0] = 99; return packed(m, spr); },
    () => { const m = structuredClone(meta); m.groups.stand.d[0].iv = -1; return packed(m, spr); },
    () => { const s = Buffer.from(spr); s.writeUInt16LE(1025, 8); return packed(meta, s); },
    () => { const s = Buffer.from(spr); s[14] = 0; s[15] = 255; return packed(meta, s); },
    () => packed(meta, Buffer.concat([spr, Buffer.alloc(1)])),
  ]) { assert.throws(() => parsePack(mutate(Buffer.from(valid)), LIMITS)); rejected++; }
  assert.equal(parsePack(largePack(2), LIMITS).dec, 8 * 1024 * 1024); // r3: 8 MiB is approved, not a mutant.
  assert.throws(() => parsePack(largePack(3), LIMITS)); rejected++;
  assert.throws(() => parsePack(valid, { ...LIMITS, objDecMax: 16 * 1024 * 1024 })); rejected++;
  const manyHeader = Buffer.from([83, 80, 1, 2, 64, 8, 0, 0]); // 2,112 tiny source sprites.
  const tiny = Buffer.from([1, 0, 1, 0, 1, 0, 1]);
  const manySpr = Buffer.concat([manyHeader, ...Array(2112).fill(tiny), Buffer.alloc(1024)]);
  assert.throws(() => makePack(manySpr, actUsingSprites(2112), ['stand']), /sprite frames/); rejected++;
  const sparse = largePack(256), sparseOffset = 8 + sparse.readUInt32LE(4), before = process.memoryUsage().rss;
  const sparsePack = makePack(sparse.subarray(sparseOffset), actUsingSprites(1), ['stand']);
  assert.equal(sparsePack.dec, 4 * 1024 * 1024);
  assert(process.memoryUsage().rss - before < 96 * 1024 * 1024, 'unused source sprites must not allocate 256 MiB');
  const root = mkdtempSync(join(tmpdir(), 'rap1-invalid-'));
  try {
    // Valid hashes and assetSet around deliberately invalid payloads: failures cannot be explained by stale hashes.
    const put = (dir, stem, value) => {
      const b = Buffer.from(JSON.stringify(value)), rel = `${stem}.${sha256(b).slice(0, 16)}.json`;
      const file = join(dir, `${rel}.br`); mkdirSync(dirname(file), { recursive: true }); writeFileSync(file, brotliCompressSync(b)); return rel;
    };
    const cases = ['schema', 'shard-schema', 'pass-delete', 'pass-reverse', 'enc-dec', 'hash', 'limits', 'assetSet', 'object-dependency', 'shard-dependency'];
    for (const name of cases) {
      const dir = join(root, name), build = buildAppearance({ out: dir, client: sha256('invalid corpus'), assets: [{ kind: 'robe', id: 1, job: 'novice', sex: 'male', act: input.act, sharedSpr: input.spr }] });
      const r = JSON.parse(brotliDecompressSync(readFileSync(join(dir, `${build.rootRel}.br`))));
      const old = r.shards.jobsex['novice-male'], shard = JSON.parse(brotliDecompressSync(readFileSync(join(dir, `${old}.br`))));
      const entry = shard.robe['1']; let obj = entry.obj;
      if (name === 'schema') r.schema = 'ro-appearance-root-v2';
      if (name === 'shard-schema') shard.schema = 'ro-appearance-shard-v2';
      if (name === 'pass-delete') delete entry.pass;
      if (name === 'pass-reverse') for (const k of Object.keys(entry.pass)) entry.pass[k] = 'FFFBBBFF';
      if (name === 'enc-dec') [entry.enc, entry.dec] = [entry.dec, entry.enc];
      if (name === 'hash') {
        const m = structuredClone(meta); m.groups.stand.d[0].f[0].a[0] += 1;
        const encoded = brotliCompressSync(packed(m, spr)); entry.enc = encoded.length;
        writeFileSync(join(dir, `${obj}.br`), encoded);
      }
      if (name === 'limits') r.limits.objDecMax = 1;
      if (name === 'assetSet') r.assetSet = '0'.repeat(64);
      if (name === 'shard-dependency') shard.dependencies = [old];
      if (name === 'object-dependency') {
        const b = packed({ ...meta, dependencies: [obj] }, spr); obj = `obj/${sha256(b).slice(0, 16)}.rap`;
        const enc = brotliCompressSync(b); entry.obj = obj; entry.enc = enc.length; writeFileSync(join(dir, `${obj}.br`), enc);
      }
      const rel = put(dir, 'shard/js-novice-male', shard); r.shards.jobsex['novice-male'] = rel;
      if (name !== 'assetSet') r.assetSet = sha256([obj, rel].sort().join('\n'));
      const rootRel = put(dir, 'root', r);
      await assert.rejects(() => readAppearance(dir, rootRel), undefined, name); rejected++;
    }
    // Incompressible, legal-looking content references push a shard over 8 KiB.
    const makeEntries = n => Object.fromEntries(Array.from({ length: n }, (_, i) => [String(i + 1), { male: { obj: `obj/${sha256(`noise:${i}`).slice(0, 16)}.rap`, enc: 123, dec: 456, groups: 'SWDA' } }]));
    const dir = join(root, 'budget'), build = buildAppearance({ out: dir, client: sha256('budget'), assets: [{ kind: 'head', id: 1, sex: 'male', ...input }] });
    const r = JSON.parse(brotliDecompressSync(readFileSync(join(dir, `${build.rootRel}.br`))));
    const oversized = { schema: 'ro-appearance-shard-v1', kind: 'head', range: [1, 2000], entries: makeEntries(2000) };
    const overshard = put(dir, 'shard/head-1-2000', oversized);
    assert(readFileSync(join(dir, `${overshard}.br`)).length > 8192);
    r.shards.head = [[overshard, 1, 2000]]; r.assetSet = sha256([overshard, ...Object.values(oversized.entries).map(e => e.male.obj)].sort().join('\n'));
    await assert.rejects(() => readAppearance(dir, put(dir, 'root', r)), /encoded budget/); rejected++;
    const shardRels = [], paths = new Set(); r.shards.head = [];
    const realEntries = {};
    for (let i = 0; i < 500; i++) {
      const m = structuredClone(meta); m.groups.stand.d[0].f[0].a[0] = i;
      const b = packed(m, spr), obj = `obj/${sha256(b).slice(0, 16)}.rap`, encoded = brotliCompressSync(b);
      writeFileSync(join(dir, `${obj}.br`), encoded);
      realEntries[i + 1] = { male: { obj, enc: encoded.length, dec: parsePack(b).dec, groups: 'SWDABC' } };
    }
    for (let n = 0; n < 20; n++) {
      const lo = n * 500 + 1, hi = lo + 499;
      const entries = Object.fromEntries(Object.entries(realEntries).map(([key, value]) => [String(Number(key) + n * 500), value]));
      const s = { schema: 'ro-appearance-shard-v1', kind: 'head', range: [lo, hi], entries };
      const rel = put(dir, `shard/head-${lo}-${hi}`, s); assert(readFileSync(join(dir, `${rel}.br`)).length <= 8192);
      r.shards.head.push([rel, lo, hi]); shardRels.push(rel); paths.add(rel); Object.values(entries).forEach(e => paths.add(e.male.obj));
    }
    r.assetSet = sha256([...paths].sort().join('\n'));
    assert(shardRels.reduce((n, rel) => n + readFileSync(join(dir, `${rel}.br`)).length, 0) > 65536);
    const catalogRoot = put(dir, 'root', r);
    // A legal catalog may exceed one character's budget, and shared objects are decoded only once.
    assert.equal((await readAppearance(dir, catalogRoot)).objects.size, 500);
    assert.equal((await readAppearance(dir, catalogRoot, { shardRels: [] })).objects.size, 0);
    await assert.rejects(() => readAppearance(dir, catalogRoot, { shardRels }), /first-paint/); rejected++;
    return { rejected };
  } finally { rmSync(root, { recursive: true, force: true }); }
}
if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) console.log(JSON.stringify(await invalidCases()));
