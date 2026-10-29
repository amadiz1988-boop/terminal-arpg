// G8L-211 W1 (PLAN §4 layer 3, R3): in one headless browser, roBrowserLegacy's own StrEffect shader on its opaque canvas and
// our player on a transparent premultiplied layer over translucent glass draw the same original STR at a fixed orthographic
// camera; every pixel must be within 2/255 except at most 0.1%. The additive 5/7 layers over the glass are the R3 proof:
// `unsaturated` isolates the compositing premise, `saturating` is the same STR where roBrowser's opaque buffer clamps at 1.
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { fileURLToPath } from 'node:url';
import { compare, decodePng, launchBrowser, pixelCase, startPixelServer } from './fixtures/hat-effect-pixel-case.mjs';

const playerPath = process.env.HATFX_PLAYER_MODULE ?? fileURLToPath(new URL('../../ops/ro-stack/dashboard/hat-effect-player.mjs', import.meta.url));
type Image = { width: number; height: number; data: Uint8Array };
type Page = {
  on(event: 'pageerror' | 'console', listener: (value: { message?: string; type?: () => string; text?: () => string }) => void): void;
  setViewportSize(size: { width: number; height: number }): Promise<void>;
  goto(url: string): Promise<unknown>;
  waitForFunction(fn: () => boolean, arg: null, options: { timeout: number }): Promise<unknown>;
  evaluate(fn: (tick: number) => unknown, tick: number): Promise<unknown>;
  locator(selector: string): { screenshot(): Promise<Buffer> };
  close(): Promise<void>;
};
type PageWindow = { ready?: boolean; drawAt(tick: number): void };
let browser: { newPage(): Promise<Page>; close(): Promise<void> };
beforeAll(async () => { browser = await launchBrowser(); }, 60_000);
afterAll(async () => { await browser?.close(); }, 30_000);

describe.each(['unsaturated', 'saturating'])('hat-effect player pixels vs roBrowserLegacy StrEffect (43c73a22), %s', variant => {
  const c = pixelCase(variant);
  const errors: string[] = [];
  let server: Awaited<ReturnType<typeof startPixelServer>>;
  let backdrop: Image, ref: Image[], ours: Image[];

  async function open(path: string) {
    const page = await browser.newPage();
    page.on('pageerror', e => errors.push(`${path}: ${e.message}`));
    page.on('console', m => { if (m.type?.() === 'error') errors.push(`${path}: ${m.text?.()}`); });
    await page.setViewportSize({ width: 400, height: 360 });
    await page.goto(server.base + path);
    return page;
  }
  async function drawEach(path: string): Promise<Image[]> {
    const page = await open(path);
    await page.waitForFunction(() => (window as unknown as PageWindow).ready === true, null, { timeout: 30_000 });
    const images: Image[] = [];
    for (const tick of c.ticks) {
      await page.evaluate(t => (window as unknown as PageWindow).drawAt(t), tick);
      images.push(decodePng(await page.locator('#stage').screenshot()));
    }
    await page.close();
    return images;
  }

  beforeAll(async () => {
    server = await startPixelServer(c, playerPath);
    const page = await open('/backdrop.html');
    server.shots.backdrop = await page.locator('#stage').screenshot();
    backdrop = decodePng(server.shots.backdrop);
    await page.close();
    ref = await drawEach('/ref.html');
    ours = await drawEach('/ours.html');
  }, 120_000);
  afterAll(async () => { await server?.close(); }, 30_000);

  it('both pages ran without errors', () => {
    expect(errors).toEqual([]);
    expect(ref).toHaveLength(c.ticks.length);
    expect(ours).toHaveLength(c.ticks.length);
  });

  it.each(c.ticks.map((t, i) => [t, i] as const))('tick %s: within 2/255 on all but 1 pixel in 1000', (_tick, i) => {
    // The effect really covers the stage (the comparison is not of two empty backdrops).
    expect(compare(backdrop, ref[i]).changedRatio).toBeGreaterThan(0.05);
    const result = compare(ref[i], ours[i]);
    expect(result.overRatio, JSON.stringify(result)).toBeLessThanOrEqual(0.001);
  });
});
