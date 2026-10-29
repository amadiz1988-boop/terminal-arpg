import { describe, it, expect } from 'vitest';
import { fixture, assertGolden } from '../../scripts/lib/ro-appearance-contract-case.mjs';
import { makePack } from '../../scripts/lib/ro-appearance-pack.mjs';
import { decodeSpr } from '../../scripts/lib/ro-client-image.mjs';
import { input as rgbaInput } from './fixtures/ro-appearance-r2-case.mjs';
import { parseAppearancePack, inspectAppearancePack } from '../../ops/ro-stack/dashboard/appearance-pack.mjs';

// The original SPR/ACT decoder, rather than a second RAP1 implementation, is the oracle.
describe('browser-neutral RAP1 parser', () => {
  it('accepts palette-free RGBA, flips Y, and treats 0,0 RLE as two transparent pixels', () => {
    const data = rgbaInput(2, 2, false), pack = makePack(data.spr, data.act, ['stand']);
    const parsed = parseAppearancePack(pack.bytes), source = data.spr.subarray(12);
    expect(parsed.sprite.indexedCount).toBe(0);
    expect([...parsed.sprite.frames[0].rgba.subarray(0, 4)]).toEqual([...source.subarray(8, 12)].reverse());
    const f = fixture(), transparent = Buffer.from(f.spr); transparent.set([0, 0], 22);
    const indexed = parseAppearancePack(makePack(transparent, f.act).bytes);
    expect([...indexed.sprite.frames[0].rgba]).toEqual(Array(8).fill(0));
  });
  it('validates all structure before exposing a decoded allocation', () => {
    const data = fixture(), pack = makePack(data.spr, data.act).bytes;
    const corrupt = Buffer.from(pack), base = 8 + corrupt.readUInt32LE(4);
    corrupt[base + 14] = 0; corrupt[base + 15] = 255;
    expect(() => inspectAppearancePack(corrupt)).toThrow(/RLE/);
    expect(() => inspectAppearancePack(pack.subarray(0, pack.length - 1))).toThrow();
    expect(() => inspectAppearancePack(pack, { objDecMax: 1 })).toThrow(/budget/);
    const meta = JSON.parse(pack.subarray(8, base).toString());
    meta.groups.stand.d[0].f[0].l[0][0] = 12345;
    const bytes = Buffer.from(JSON.stringify(meta)), h = Buffer.from('RAP1xxxx'); h.writeUInt32LE(bytes.length, 4);
    expect(() => inspectAppearancePack(Buffer.concat([h, bytes, pack.subarray(base)]))).toThrow(/range/);
  });
  it('preserves original ACT metadata and indexed/RGBA pixel semantics', async () => {
    const { parseAppearancePack } = await import('../../ops/ro-stack/dashboard/appearance-pack.mjs');
    const data = fixture(), pack = makePack(data.spr, data.act);
    const parsed = parseAppearancePack(new Uint8Array(pack.bytes));
    assertGolden(parsed, data.act);
    const original = decodeSpr(data.spr);
    expect(parsed.dec).toBe(16);
    expect(parsed.sprite.indexedCount).toBe(1);
    expect([...parsed.sprite.frames[0].rgba]).toEqual([...original.frames[1].rgba]);
    expect([...parsed.sprite.frames[1].rgba]).toEqual([60, 50, 40, 128, 30, 20, 10, 255]);
  });
});
