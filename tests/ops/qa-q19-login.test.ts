import {describe, it, expect} from 'vitest';
import {existsSync} from 'node:fs';
import {fileURLToPath} from 'node:url';
import {
  BACKGROUNDS, INPUT_BASELINE_PX, MIN_CONTRAST, loginSession, measureLogin, setBackground, viewports,
} from '../../scripts/lib/qa-q19-login-fixture.mjs';

// The login photos are git-ignored webp assets; use them when this checkout has them, and always
// bound the result with pure black and white so the check does not depend on a particular photo.
const photosPresent = existsSync(fileURLToPath(new URL('../../public/ro/client/ui/login-background-lofi-01-wide.webp', import.meta.url))) ||
  Boolean(process.env.QA_Q19_PUBLIC_ROOT);
const backgrounds = [...(photosPresent ? BACKGROUNDS : []), 'black', 'white'];

type Reading = {role: string; height: number | null; contrast: number; color: string; worstPixel: number[]};

describe.each(viewports)('Q19 login card $width×$height', viewport => {
  it.each(['login', 'register'])('%s mode: inputs reach the 44px baseline and text reads at 4.5:1 on the composited pixels', async mode => {
    const session = await loginSession(viewport);
    try {
      if (mode === 'register') await session.enterRegisterMode();
      const heights = new Map<string, number>();
      const lowest = new Map<string, {contrast: number; background: string; pixel: number[]}>();
      for (const background of backgrounds) {
        await setBackground(session.page, background);
        for (const reading of await measureLogin(session) as Reading[]) {
          if (reading.height !== null) heights.set(reading.role, reading.height);
          const seen = lowest.get(reading.role);
          if (!seen || reading.contrast < seen.contrast) lowest.set(reading.role, {contrast: reading.contrast, background, pixel: reading.worstPixel});
        }
      }
      const expectedFields = mode === 'register' ? 3 : 2;
      expect([...heights.keys()]).toHaveLength(expectedFields);
      for (const [role, height] of heights) expect.soft(height, `${role} height`).toBeGreaterThanOrEqual(INPUT_BASELINE_PX);
      for (const [role, {contrast, background, pixel}] of lowest)
        expect.soft(contrast, `${role} contrast on ${background} pixel ${pixel.join(",")}`).toBeGreaterThanOrEqual(MIN_CONTRAST);
      expect(session.errors).toEqual([]);
    } finally { await session.close(); }
  }, 120_000);
});
