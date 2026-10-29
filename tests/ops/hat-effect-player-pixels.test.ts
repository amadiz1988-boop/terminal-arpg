// G8L-211 W1 (PLAN §4 layer 3, R3 as ruled 10/29): in one headless browser, roBrowserLegacy's own StrEffect shader on its
// opaque canvas and our player on a transparent premultiplied layer over translucent glass draw the same original STR at a
// fixed orthographic camera. `unsaturated` (roBrowser's buffer does not clamp): every pixel within 2/255 except at most
// 0.1%. `saturating` (bright additive 5/7 over a bright backdrop): the transparent layer cannot reproduce roBrowser's [0,1]
// clamp, a known difference bounded at what this case measured (over 2/255 on at most 0.25%, at most 64/255), and only
// where roBrowser's own clamp probe says the buffer clamped.
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { fileURLToPath } from 'node:url';
import { WIDTH, clampMask, compare, launchBrowser, pixelCase, renderCase } from './fixtures/hat-effect-pixel-case.mjs';

const playerPath = process.env.HATFX_PLAYER_MODULE ?? fileURLToPath(new URL('../../ops/ro-stack/dashboard/hat-effect-player.mjs', import.meta.url));
type Image = { width: number; height: number; data: Uint8Array };
type Probe = { samples: number; unclamped: string; canvas: string };
type Rendered = { errors: string[]; backdrop: Image; ref: Image[]; probes: Probe[]; ours: Image[] };
// 8-bit per-step rounding in roBrowser's canvas puts it up to ~1.5/255 off the unclamped probe without any clamp.
const CLAMP_LOSS = 1.5;
const BOUND = { unsaturated: { overRatio: 0.001 }, saturating: { overRatio: 0.0025, max: 64 } } as const;

let browser: unknown;
beforeAll(async () => { browser = await launchBrowser(); }, 60_000);
afterAll(async () => { await (browser as { close(): Promise<void> } | undefined)?.close(); }, 30_000);

describe.each(['unsaturated', 'saturating'] as const)('hat-effect player pixels vs roBrowserLegacy StrEffect (43c73a22), %s', variant => {
  const c = pixelCase(variant);
  let r: Rendered;
  beforeAll(async () => { r = await renderCase(browser, c, playerPath) as Rendered; }, 120_000);

  it('both pages ran without errors', () => {
    expect(r.errors).toEqual([]);
    expect(r.ref).toHaveLength(c.ticks.length);
    expect(r.ours).toHaveLength(c.ticks.length);
  });

  it.each(c.ticks.map((t, i) => [t, i] as const))('tick %s', (_tick, i) => {
    // The effect really covers the stage (the comparison is not of two empty backdrops).
    expect(compare(r.backdrop, r.ref[i]).changedRatio).toBeGreaterThan(0.05);
    const result = compare(r.ref[i], r.ours[i]);
    expect(result.overRatio, JSON.stringify(result)).toBeLessThanOrEqual(BOUND[variant].overRatio);
    if (variant === 'unsaturated') return;
    expect(result.max, JSON.stringify(result)).toBeLessThanOrEqual(BOUND.saturating.max);
    const clamp = clampMask(r.probes[i], CLAMP_LOSS);
    expect(clamp.ratio, 'roBrowser clamps in this case').toBeGreaterThan(0.01);
    const outside: number[][] = [];
    for (let p = 0; p < clamp.mask.length; p++) {
      if (clamp.mask[p]) continue;
      const d = Math.max(...[0, 1, 2].map(ch => Math.abs(r.ref[i].data[p * 4 + ch] - r.ours[i].data[p * 4 + ch])));
      if (d > 2) outside.push([p % WIDTH, Math.floor(p / WIDTH), d]);
    }
    expect({ count: outside.length, first: outside.slice(0, 10) }, 'differences only where roBrowser clamped').toEqual({ count: 0, first: [] });
  });
});
