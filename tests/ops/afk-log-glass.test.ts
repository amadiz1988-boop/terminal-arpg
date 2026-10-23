import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import { dashboardAssetUrl, generatedDashboardHtml } from '../../scripts/lib/dashboard-asset-version-test.mjs';

// G8L-117: the AFK log is one semi-transparent smoke layer and its text stays readable.
const dashboard = new URL('../../ops/ro-stack/dashboard/', import.meta.url);
const read = (name: string) => readFileSync(new URL(name, dashboard), 'utf8').replace(/\r\n/g, '\n');
const css = read('game-glass.css');

const lin = (c: number) => (c / 255 <= 0.04045 ? c / 255 / 12.92 : ((c / 255 + 0.055) / 1.055) ** 2.4);
const luminance = ([r, g, b]: number[]) => 0.2126 * lin(r) + 0.7152 * lin(g) + 0.0722 * lin(b);
const hex = (h: string) => [1, 3, 5].map((i) => parseInt(h.slice(i, i + 2), 16));
const contrast = (a: number[], b: number[]) => {
  const [x, y] = [luminance(a), luminance(b)].sort((p, q) => q - p);
  return (x + 0.05) / (y + 0.05);
};

describe('G8L-117 AFK log glass', () => {
  it('keeps the damage float layer out of the smoked-glass background', () => {
    const rule = css.match(/#game \.combat-window,\n#game \.combat-window > ([^{]+)\{\n\s*background: rgb\(12 18 30 \/ 62%\)/);
    expect(rule?.[1].trim()).toBe(':not(.titlebar, .damage-float-layer)');
  });

  it('themed log gradients use the option-A 90% / 70% / 20% smoke stops on desktop and phone', () => {
    const stops = [...css.matchAll(/\.combat-window \.console \{\n\s*background:\n\s*linear-gradient\(90deg, ([^\n]+)\),\n/g)]
      .map((m) => [...m[1].matchAll(/\/ (\d+)%\)/g)].map((s) => Number(s[1])));
    expect(stops).toEqual([[90, 70, 20], [90, 70, 20]]);
  });

  it('every log text colour reaches 4.5:1 over a white art pixel under the 70% middle stop (desktop and phone)', () => {
    // Right edge is deliberately lighter (20%); AA is only asserted at the middle stop.
    const bg = [255, 255, 255].map((v, i) => v * 0.3 + [12, 18, 30][i] * 0.7);
    const colours = Object.fromEntries(
      [...css.matchAll(/#game \.combat-window \.console \.event((?:\.[a-z-]+| small)?) \{ color: (#[0-9a-f]{6}); \}/g)]
        .map((m) => [m[1] || 'event', m[2]]),
    );
    expect(Object.keys(colours).sort()).toEqual(
      [' small', '.active-skill', '.drop-event', '.hurt', '.loot', '.route', '.system'].sort(),
    );
    // Untouched variants and the console base colour.
    for (const c of [...Object.values(colours), '#e8eef6', '#bef4ff', '#fff08a', '#ffe47a']) {
      expect(contrast(hex(c), bg), c).toBeGreaterThanOrEqual(4.5);
    }
  });

  it('bumps the game-glass cache key', () => {
    // G8L-211 controller D31: the cache key follows the actual asset bytes.
    expect(generatedDashboardHtml()).toContain(dashboardAssetUrl('game-glass.css') + '"');
  });
});

describe('G8L-117 AFK log timestamp width', () => {
  const styles = read('styles.css');
  it('sizes the timestamp column to its content at every width so HH:MM:SS is never clipped', () => {
    const cols = [...styles.matchAll(/\n\s*\.event \{\n(?:\s+[^\n]+\n)*?\s+grid-template-columns: ([^;]+);/g)].map((m) => m[1]);
    expect(cols).toEqual(['max-content 1fr', 'max-content 1fr', 'max-content 1fr']);
    expect(styles).toMatch(/\.event small \{\n\s+white-space: nowrap;\n\s+font-variant-numeric: tabular-nums;/);
  });
});
