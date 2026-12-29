import { describe, expect, it } from 'vitest';
// @ts-expect-error 純 JS 模組
import { VORTEX, VORTEX_TIERS, vortexCamera, vortexItem, vortexShot } from '../../ops/ro-stack/dashboard/odin-gfx-vortex.mjs';

const times = Array.from({ length: Math.round(VORTEX.total * 60) }, (_, i) => i / 60);
const apply = (m: number[], v: number[]) => [0, 1, 2, 3].map(r => m[r] * v[0] + m[r + 4] * v[1] + m[r + 8] * v[2] + m[r + 12]);
// 高度往上的世界座標 → 畫面（-1～1）
const seen = (t: number, p: number[]) => { const c = vortexCamera(vortexShot(t), 9 / 16), v = apply(c.view, [p[0], -p[1], p[2]]), q = [0, 1, 2, 3].map(r => c.proj[r] * v[0] + c.proj[r + 4] * v[1] + c.proj[r + 8] * v[2] + c.proj[r + 12] * v[3]); return { x: q[0] / q[3], y: q[1] / q[3], depth: -v[2] }; };

describe('漩渦裡面', () => {
  it('演完就沒有了，沒捲進去也沒有', () => { for (const t of [-0.1, NaN, undefined, VORTEX.total, 99]) expect(vortexShot(t)).toBeNull(); expect(vortexShot(0)).not.toBeNull(); });
  it('每一刻只由秒數決定，沒有壞數字', () => { for (const t of times) { const s = vortexShot(t); expect(s).toEqual(vortexShot(t)); expect([...s.eye, ...s.right, ...s.up, ...s.forward, ...s.hero.pos, s.ground, s.top, s.flash, s.black].every(Number.isFinite)).toBe(true); } });
  it('主角整段都留在畫面裡', () => { for (const t of times.filter(t => t > 1.2 && t < 10)) { const p = seen(t, vortexShot(t).hero.pos); expect(p.depth, `${t}`).toBeGreaterThan(2); expect(Math.abs(p.x), `${t}`).toBeLessThan(0.8); expect(Math.abs(p.y), `${t}`).toBeLessThan(0.8); } });
  it('先低頭看地面，再抬頭看井口，地面越來越遠', () => { expect(vortexShot(0.5).forward[1]).toBeLessThan(-0.3); expect(vortexShot(4).forward[1]).toBeGreaterThan(0.65); for (let i = 1; i < times.length; i++) expect(vortexShot(times[i]).ground).toBeLessThanOrEqual(vortexShot(times[i - 1]).ground); });
  it('有一隻怪從面前由左飄到右', () => { const s = (t: number) => seen(t, vortexItem(vortexShot(t), 4).pos); expect(vortexItem(vortexShot(4), 4)).toBeNull(); expect(s(6).x).toBeLessThan(-0.9); expect(Math.abs(s(7.15).x)).toBeLessThan(0.2); expect(s(8.3).x).toBeGreaterThan(0.9); expect(s(7.15).depth).toBeLessThan(3); });
  it('強閃光一秒內最多一次，相隔至少三秒', () => { const peaks = times.filter((t, i) => i > 0 && vortexShot(t).flash > 0.75 && vortexShot(times[i - 1]).flash <= 0.75); expect(peaks).toHaveLength(2); expect(peaks[1] - peaks[0]).toBeGreaterThan(3); });
  it('最後收成全黑', () => { expect(vortexShot(7).black).toBe(0); expect(vortexShot(VORTEX.total - 0.01).black).toBe(1); });
  it('越低檔走得越少步', () => { for (let i = 1; i < VORTEX_TIERS.length; i++) expect(VORTEX_TIERS[i].steps * VORTEX_TIERS[i].scale ** 2).toBeLessThan(VORTEX_TIERS[i - 1].steps * VORTEX_TIERS[i - 1].scale ** 2); });
});
