// Small original binary fixtures, not Client-derived assets. Also used by the in-memory mutation children.
import assert from 'node:assert/strict';
import { mkdtempSync, rmSync, readdirSync, readFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { pathToFileURL } from 'node:url';
import { decodeAct, decodeSpr } from './ro-client-image.mjs';
import { buildAppearance, makePack, makeWriter, sha256, GROUPS, LIMITS, chooseRobeSprite } from './ro-appearance-pack.mjs';
import { readAppearance, decodeStoredContent, parsePack } from './ro-appearance-consumer.mjs';

export function fixture() {
  const spr = Buffer.alloc(8 + 6 + 6 + 4 + 8 + 1024);
  Buffer.from([83, 80, 1, 2, 2, 0, 1, 0]).copy(spr);
  let o = 8;
  for (const px of [[1, 2], [2, 1]]) {
    spr.writeUInt16LE(2, o); spr.writeUInt16LE(1, o + 2); spr.writeUInt16LE(2, o + 4);
    Buffer.from(px).copy(spr, o + 6); o += 8;
  }
  // Reallocate exact source: two indexed frames (8 each), one RGBA frame (4+8), palette.
  const exact = Buffer.alloc(8 + 16 + 12 + 1024); spr.subarray(0, 24).copy(exact);
  exact.writeUInt16LE(1, 24); exact.writeUInt16LE(2, 26); Buffer.from([255, 10, 20, 30, 128, 40, 50, 60]).copy(exact, 28);
  exact.set([0, 0, 0, 0, 40, 50, 60, 255, 70, 80, 90, 255], 36);
  const parts = [Buffer.from([65, 67, 5, 2, 96, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0])];
  const i32 = n => { const b = Buffer.alloc(4); b.writeInt32LE(n); return b; };
  const f32 = n => { const b = Buffer.alloc(4); b.writeFloatLE(n); return b; };
  for (let a = 0; a < 96; a++) {
    parts.push(i32(1), Buffer.alloc(32), i32(3));
    const layers = a % 2 ? [1, -1, 0] : [-1, 1, 0];
    for (const idx of layers) parts.push(i32(3), i32(-4), i32(idx), i32(0), Buffer.from([255, 255, 255, 255]), f32(1.234567), f32(0.75), i32(12), i32(idx === 0 ? 1 : 0), i32(0), i32(0));
    parts.push(i32(-1), i32(1), i32(0), i32(a), i32(-a), i32(0));
  }
  parts.push(i32(0)); for (let a = 0; a < 96; a++) parts.push(f32(1.234567 + a / 100));
  return { spr: exact, act: Buffer.concat(parts) };
}

// Golden comes directly from the original ACT through #281 decodeAct, never through pack writer output.
export function assertGolden(object, originalAct, selected = Object.keys(GROUPS)) {
  const original = decodeAct(originalAct);
  assert.deepEqual(Object.keys(object.meta.groups), selected);
  let count = 0;
  for (const name of selected) for (let d = 0; d < 8; d++) {
    const source = original.actions[GROUPS[name] + d], actual = object.meta.groups[name].d[d];
    assert.equal(actual.f.length, source.frames.length);
    const iv = originalAct.readFloatLE(originalAct.length - original.actions.length * 4 + (GROUPS[name] + d) * 4);
    assert.equal(actual.iv, iv);
    source.frames.forEach((frame, n) => {
      const expected = frame.anchors[0];
      assert.deepEqual(actual.f[n].a, expected ? [expected.offsetX, expected.offsetY] : null);
      const marker = frame.layers.findIndex(l => l.spriteIndex < 0);
      assert.equal(actual.f[n].s, marker < 0 ? undefined : frame.layers.slice(0, marker).filter(l => l.spriteIndex >= 0).length);
      assert.equal(actual.f[n].l.length, frame.layers.filter(l => l.spriteIndex >= 0).length);
      count++;
    });
  }
  return count;
}
const snapshot = dir => {
  const files = readdirSync(dir, { recursive: true, withFileTypes: true }).filter(f => f.isFile()).map(f => join(f.parentPath, f.name));
  assert(files.every(f => f.endsWith('.br')));
  return files.map(f => [f.slice(dir.length), sha256(readFileSync(f))]).sort(([a], [b]) => a.localeCompare(b));
};
export async function runCase() {
  const root = mkdtempSync(join(tmpdir(), 'rap1-'));
  try {
    const input = fixture(), palette = Buffer.from(input.spr.subarray(-1024)); palette[4] ^= 127;
    const assets = [
      { kind: 'head', id: 1, sex: 'male', ...input },
      { kind: 'robe', id: 1, job: 'novice', sex: 'male', act: input.act, jobSpr: input.spr, sharedSpr: fixture().spr },
      { kind: 'hair', id: 1, color: 0, sex: 'male', ...input },
      { kind: 'hair', id: 1, color: 1, sex: 'male', ...input, palette },
    ];
    const options = { assets, client: sha256('original fixture') };
    const a = buildAppearance({ ...options, out: join(root, 'a') });
    const loaded = await readAppearance(join(root, 'a'), a.rootRel);
    assert.equal(loaded.root.limits.objDecMax, 8 * 1024 * 1024);
    const head = [...loaded.shards.values()].find(s => s.kind === 'head').entries['1'].male;
    const robeEntry = [...loaded.shards.values()].find(s => s.kind === 'jobsex').robe['1'];
    assert.equal(robeEntry.obj, head.obj); // kind/job/SPR-source metadata does not enter pack identity.
    let golden = assertGolden(loaded.objects.get(head.obj), input.act);
    const hair = [...loaded.shards.values()].find(s => s.kind === 'hair').entries['1-male'];
    assert.notEqual(hair['0'].stand.obj, hair['1'].stand.obj);
    assert.equal(hair['0'].stand.dec, hair['1'].stand.dec);
    const first = await readAppearance(join(root, 'a'), a.rootRel, { shardRels: [loaded.root.shards.hair[0][0]] });
    assert.equal(first.decodedBytes, Object.values(hair).flatMap(c => Object.values(c)).reduce((n, e) => n + e.dec, 0));
    for (const c of Object.values(hair)) for (const [group, entry] of Object.entries(c)) golden += assertGolden(loaded.objects.get(entry.obj), input.act, [group]);
    const pack = makePack(input.spr, input.act);
    const parsed = parsePack(pack.bytes, LIMITS), originalSpr = decodeSpr(input.spr);
    // First-use indexed source #1, RGBA source #0: assert bytes independently against original decoder.
    assert.deepEqual(parsed.sprite.frames[0], originalSpr.frames[1]);
    assert.deepEqual(parsed.sprite.frames[1], originalSpr.frames[2]);
    assert.equal(parsed.meta.groups.stand.d[0].f[0].l[0][5], decodeAct(input.act).actions[0].frames[0].layers[1].scaleX);
    assert.throws(() => parsePack(pack.bytes, { ...LIMITS, objDecMax: 1 }));
    const repeat = buildAppearance({ ...options, out: join(root, 'a') });
    assert.equal(repeat.state.written, 0);
    const b = buildAppearance({ ...options, out: join(root, 'b') });
    assert.equal(a.rootRel, b.rootRel); assert.deepEqual(snapshot(join(root, 'a')), snapshot(join(root, 'b')));
    const stored = readFileSync(join(root, 'a', `${head.obj}.br`));
    assert.deepEqual(decodeStoredContent(stored, 1024 * 1024), pack.bytes);
    assert.throws(() => decodeStoredContent(stored, 1));
    const different = Buffer.from(input.spr); different[different.length - 1020] ^= 1;
    assert.equal(chooseRobeSprite(input.spr, different).spr, 'job');
    assert.deepEqual(chooseRobeSprite(input.spr, different).bytes, input.spr);
    assert.equal(chooseRobeSprite(null, input.spr).spr, 'shared');
    assert.equal(chooseRobeSprite(null, null), null);
    await assert.rejects(() => readAppearance(join(root, 'a'), a.rootRel, { expectedRoot: 'root.0000000000000000.json' }));
    // Legacy EntityRender.js:796-800: a short ACT is aliased by (action*8+dir) % actions.length at build time; riding job keys are valid.
    const shortAct = Buffer.concat([input.act.subarray(0, 16), input.act.subarray(16, 16 + 8 * 196), Buffer.alloc(4), input.act.subarray(-160, -128)]);
    shortAct.writeUInt16LE(8, 4);
    assert.equal(decodeAct(shortAct).actions.length, 8);
    const partial = buildAppearance({ out: join(root, 'partial'), client: options.client, assets: [
      { kind: 'body', job: 'knight_riding', sex: 'male', spr: input.spr, act: shortAct, key: 'partial' },
      { kind: 'hair', id: 2, color: 7, sex: 'male', ...input, key: 'missing-color' },
      { kind: 'head', id: 2, sex: 'male', key: 'missing-source' },
    ] });
    const partialRead = await readAppearance(join(root, 'partial'), partial.rootRel);
    assert.deepEqual(Object.keys([...partialRead.shards.values()][0].body['0']), ['stand', 'walk', 'sit', 'attack', 'attack2', 'attack3']);
    assert.deepEqual(partial.missing.filter(m => m.code === 'ACTION_MISSING'), []);
    assert.equal(partial.missing.filter(m => m.code === 'MISSING_RO_ASSET').length, 2);
    const objRel = `obj/${sha256(pack.bytes).slice(0, 16)}.rap`;
    assert.throws(() => makeWriter({ out: join(root, 'caps'), maxFiles: 0 }).put(objRel, pack.bytes), /CAP_EXCEEDED files/);
    assert.throws(() => makeWriter({ out: join(root, 'caps'), maxBytes: 0 }).put(objRel, pack.bytes), /CAP_EXCEEDED bytes/);
    assert.throws(() => buildAppearance({ ...options, out: join(root, 'caps'), assets: [assets[0], assets[0]] }), /Duplicate asset key/);
    assert.throws(() => buildAppearance({ ...options, out: join(root, 'caps'), assets: Array.from({ length: 2201 }, (_, id) => ({ kind: 'head', id: id + 1, sex: 'male' })) }), /selected views/);
    const reordered = buildAppearance({ ...options, assets: [...assets].reverse(), out: join(root, 'reordered') });
    assert.equal(reordered.rootRel, a.rootRel);
    return { pass: true, golden, files: a.state.files, written: repeat.state.written };
  } finally { rmSync(root, { recursive: true, force: true }); }
}
if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) console.log(JSON.stringify(await runCase()));
