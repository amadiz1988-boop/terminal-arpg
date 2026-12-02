import assert from 'node:assert/strict';
import { mkdtempSync, rmSync, existsSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { pathToFileURL } from 'node:url';
import { buildAppearance, sha256, GROUPS } from '../../../scripts/lib/ro-appearance-pack.mjs';
import { readAppearance } from '../../../scripts/lib/ro-appearance-consumer.mjs';
import { input } from './ro-appearance-r3-dir-case.mjs';
import { hugeInput } from './ro-appearance-r6-case.mjs';
const i32 = n => { const b = Buffer.alloc(4); b.writeInt32LE(n); return b; };
const f32 = n => { const b = Buffer.alloc(4); b.writeFloatLE(n); return b; };
function actions(empty) {
  const parts = [Buffer.from([65, 67, 5, 2, 96, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0])];
  for (let a = 0; a < 96; a++) {
    if (empty(a)) { parts.push(i32(0)); continue; }
    parts.push(i32(1), Buffer.alloc(32), i32(1), i32(0), i32(0), i32(8), i32(0),
      Buffer.from([255,255,255,255]), f32(1), f32(1), i32(0), i32(1), i32(0), i32(0), i32(-1), i32(0));
  }
  parts.push(i32(0)); for (let a = 0; a < 96; a++) parts.push(f32(1));
  return Buffer.concat(parts);
}
export async function emptyCase() {
  const dir = mkdtempSync(join(tmpdir(), 'empty-actions-'));
  try {
    const client = sha256('original empty action regression'), spr = input().spr;
    const asset = { kind: 'head', id: 1, sex: 'male', key: 'head:1:male', spr, act: actions(() => true) };
    const out = join(dir, 'empty');
    const empty = buildAppearance({ out, client, assets: [asset], deferIndexes: true, deferOversize: true });
    assert.deepEqual(empty.missing, Object.keys(GROUPS).map(group => ({ key: asset.key, code: 'ACTION_MISSING', group })));
    assert.deepEqual(empty.shards, []); assert.deepEqual(empty.sources, []); assert.deepEqual(empty.oversizeDeferred, []);
    assert.equal(empty.state.files, 0); assert.equal(existsSync(out), false);
    const mixed = buildAppearance({ out: join(dir, 'mixed'), client, assets: [asset, { ...asset, sex: 'female', key: 'head:1:female', act: actions(() => false) }] });
    const loadedMixed = await readAppearance(join(dir, 'mixed'), mixed.rootRel);
    const mixedHead = [...loadedMixed.shards.values()][0]; assert.equal(mixedHead.entries['1'].male, undefined); assert(mixedHead.entries['1'].female);
    for (const kind of ['head', 'body', 'hair', 'robe']) {
      const partial = { ...asset, kind, job: 'novice', jobSpr: spr, act: actions(a => a === 7), key: `${kind}:partial` };
      const store = join(dir, kind), built = buildAppearance({ out: store, client, assets: [partial] });
      assert.deepEqual(built.missing, [{ key: partial.key, code: 'ACTION_MISSING', group: 'stand' }]);
      assert(built.sources.every(s => !s.groups.includes('stand')));
      const loaded = await readAppearance(store, built.rootRel);
      for (const pack of loaded.objects.values()) assert.equal(pack.meta.groups.stand, undefined);
      assert.equal(loaded.objects.size > 0, true, 'other complete action groups remain available');
    }
  } finally { rmSync(dir, { recursive: true, force: true }); }
}
export async function aggregateCase() {
  const dir = mkdtempSync(join(tmpdir(), 'aggregate-actions-'));
  try {
    const data = input(), parts = [Buffer.from([83,80,1,2,0,0,9,0])]; let seed = 12731;
    for (let n = 0; n < 9; n++) {
      const size = n < 3 ? 1024 : 2, h = Buffer.alloc(4); h.writeUInt16LE(size); h.writeUInt16LE(size, 2);
      const pixels = Buffer.alloc(size * size * 4);
      for (let p = 0; p < pixels.length; p++) { seed ^= seed << 13; seed ^= seed >>> 17; seed ^= seed << 5; pixels[p] = seed & 255; }
      parts.push(h, pixels);
    }
    const bad = { kind: 'head', id: 1, sex: 'male', key: 'aggregate', ...data, spr: Buffer.concat(parts) };
    const result = buildAppearance({ out: dir, client: sha256('aggregate'), assets: [bad, { ...bad, id: 2, key: 'valid', ...data }], deferOversize: true });
    assert.equal(result.oversizeDeferred.length, 1); assert.equal(result.oversizeDeferred[0].key, bad.key);
    assert.equal(result.oversizeDeferred[0].directions.length, 48);
    assert.equal(result.oversizeDeferred[0].directions.filter(d => d.enc > 524288).length, 3);
    const loaded = await readAppearance(dir, result.rootRel), head = [...loaded.shards.values()][0];
    assert.equal(head.entries['1'], undefined); assert(head.entries['2'].male);
  } finally { rmSync(dir, { recursive: true, force: true }); }
}
export function malformedCase() {
  const dir = mkdtempSync(join(tmpdir(), 'malformed-actions-'));
  try {
    for (const data of [input(true), hugeInput()]) {
      data.act.writeFloatLE(NaN, 16 + 6 * 92 + 60);
      const out = join(dir, 'store');
      assert.throws(() => buildAppearance({ out, client: sha256('malformed'), assets: [{ kind: 'head', id: 1, sex: 'male', ...data }], deferOversize: true }), /invalid layer transform|CAP_EXCEEDED encoded object/);
      assert.equal(existsSync(out), false, 'format failure is not successful deferral');
    }
  } finally { rmSync(dir, { recursive: true, force: true }); }
}
if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  await ({ empty: emptyCase, aggregate: aggregateCase, malformed: malformedCase }[process.argv[2] ?? 'empty'])();
  console.log('R6_SAFETY_BASELINE_PASS');
}
