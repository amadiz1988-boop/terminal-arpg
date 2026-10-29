import { describe, it, expect } from 'vitest';
import { fixture, assertGolden } from '../../..//scripts/lib/ro-appearance-contract-case.mjs';
import { makePack } from '../../../scripts/lib/ro-appearance-pack.mjs';
import { decodeSpr } from '../../../scripts/lib/ro-client-image.mjs';

// The original SPR/ACT decoder, rather than a second RAP1 implementation, is the oracle.
describe('browser-neutral RAP1 parser', () => {
  it('preserves original ACT metadata and indexed/RGBA pixel semantics', async () => {
    const { parseAppearancePack } = await import('../../../ops/ro-stack/dashboard/appearance-pack.mjs');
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
