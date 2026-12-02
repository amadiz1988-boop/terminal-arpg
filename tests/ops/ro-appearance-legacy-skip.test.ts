// G8L-211 U4c: out-of-range ACT layers are skipped like Legacy (EntityRender.js:1066-1092 renderLayer) and counted.
import { test, expect } from 'vitest';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { makePack, buildAppearance, sha256 } from '../../scripts/lib/ro-appearance-pack.mjs';
import { parsePack } from '../../scripts/lib/ro-appearance-consumer.mjs';

const i32 = (n: number) => { const b = Buffer.alloc(4); b.writeInt32LE(n); return b; };
const f32 = (n: number) => { const b = Buffer.alloc(4); b.writeFloatLE(n); return b; };
// SPR v2.1 with one indexed 1x1 frame and no RGBA frames, so indexed index 0 exists and everything else is out of range.
const spr = Buffer.concat([Buffer.from([83, 80, 1, 2, 1, 0, 0, 0]), Buffer.from([1, 0, 1, 0, 1, 0, 1]), Buffer.alloc(1024)]);
// ACT v2.5 (96 actions x 1 frame). layers: [index, type]; index -1 is the anchor marker used by `s`.
function act(layers: [number, number][]) {
  const parts: Buffer[] = [Buffer.from([65, 67, 5, 2, 96, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0])];
  for (let a = 0; a < 96; a++) {
    parts.push(i32(1), Buffer.alloc(32), i32(layers.length));
    for (const [index, type] of layers) parts.push(i32(0), i32(0), i32(index), i32(0), Buffer.from([255, 255, 255, 255]), f32(1), f32(1), i32(0), i32(type), i32(0), i32(0));
    parts.push(i32(-1), i32(0));
  }
  parts.push(i32(0)); for (let a = 0; a < 96; a++) parts.push(f32(1));
  return Buffer.concat(parts);
}
const LAYERS: [number, number][] = [[0, 0], [7, 0], [3, 1], [0, 1], [-1, 0], [0, 0]];

test('makePack skips out-of-range layers, keeps the rest, counts them and keeps marker s on kept layers', () => {
  const pack = makePack(spr, act(LAYERS), ['stand']);
  expect(pack.skipped).toBe(24); // 8 directions x (indexed 7, rgba 3, rgba 0 while only indexed 0 exists)
  const frame = parsePack(pack.bytes).meta.groups.stand.d[0].f[0];
  expect(frame.l.length).toBe(2); // the two layers pointing at indexed frame 0
  expect(frame.s).toBe(1); // only one kept layer precedes the marker
});

test('makePack counts nothing when every layer exists', () => {
  const pack = makePack(spr, act([[0, 0], [-1, 0]]), ['stand']);
  expect(pack.skipped).toBe(0);
  expect(parsePack(pack.bytes).meta.groups.stand.d[0].f[0].l.length).toBe(1);
});

test('buildAppearance reports skippedLayers per final pack and still writes the asset', () => {
  const dir = mkdtempSync(join(tmpdir(), 'legacy-skip-'));
  try {
    const built = buildAppearance({ out: dir, client: sha256('legacy skip'), assets: [{ kind: 'body', job: 'novice', sex: 'male', key: 'body:novice:male', spr, act: act(LAYERS) }], deferIndexes: true });
    expect(built.missing).toEqual([]);
    expect(built.skippedLayers.length).toBe(6); // one per group (body packs per group)
    expect(built.skippedLayers.every(r => r.key === 'body:novice:male' && r.count === 24)).toBe(true);
    expect(built.sources.length).toBe(6);
  } finally { rmSync(dir, { recursive: true, force: true }); }
});
