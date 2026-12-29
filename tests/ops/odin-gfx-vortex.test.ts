/* oxlint-disable typescript/no-explicit-any -- 受測的是純 JS 模組，沒有型別可用 */
import { describe, expect, it } from 'vitest';
import * as M1 from '../../ops/ro-stack/dashboard/odin-gfx-vortex.mjs';
const { VORTEX, VORTEX_TIERS, carryAt, vortexCamera, vortexItem, vortexShot } = M1 as any;

const times = Array.from({ length: Math.round(VORTEX.total * 60) }, (_, i) => i / 60);
const apply = (m: number[], v: number[]) => [0, 1, 2, 3].map(r => m[r] * v[0] + m[r + 4] * v[1] + m[r + 8] * v[2] + m[r + 12]);
// 高度往上的世界座標 → 畫面（-1～1）
const seen = (t: number, p: number[]) => { const c = vortexCamera(vortexShot(t), 9 / 16), v = apply(c.view, [p[0], -p[1], p[2]]), q = [0, 1, 2, 3].map(r => c.proj[r] * v[0] + c.proj[r + 4] * v[1] + c.proj[r + 8] * v[2] + c.proj[r + 12] * v[3]); return { x: q[0] / q[3], y: q[1] / q[3], depth: -v[2] }; };

describe('漩渦裡面', () => {
  it('演完就沒有了，沒捲進去也沒有', () => { for (const t of [-0.1, NaN, undefined, VORTEX.total, 99]) expect(vortexShot(t)).toBeNull(); expect(vortexShot(0)).not.toBeNull(); });
  it('每一刻只由秒數決定，沒有壞數字', () => { for (const t of times) { const s = vortexShot(t); expect(s).toEqual(vortexShot(t)); expect([...s.eye, ...s.right, ...s.up, ...s.forward, ...s.hero.pos, s.ground, s.top, s.flash, s.black].every(Number.isFinite)).toBe(true); } });
  it('主角整段都留在畫面裡', () => { for (const t of times.filter(t => t > 1.2 && t < 8)) { const p = seen(t, vortexShot(t).hero.pos); expect(p.depth, `${t}`).toBeGreaterThan(2); expect(Math.abs(p.x), `${t}`).toBeLessThan(0.8); expect(Math.abs(p.y), `${t}`).toBeLessThan(0.8); } });
  it('先低頭看地面，再抬頭看井口，地面越來越遠', () => { expect(vortexShot(0.5).forward[1]).toBeLessThan(-0.3); expect(vortexShot(3.4).forward[1]).toBeGreaterThan(0.65); for (let i = 1; i < times.length; i++) expect(vortexShot(times[i]).ground).toBeLessThanOrEqual(vortexShot(times[i - 1]).ground); });
  it('有一隻怪從面前由左飄到右', () => { const s = (t: number) => seen(t, vortexItem(vortexShot(t), 4).pos); expect(vortexItem(vortexShot(3), 4)).toBeNull(); expect(s(4.8).x).toBeLessThan(-0.9); expect(Math.abs(s(5.8).x)).toBeLessThan(0.2); expect(s(6.8).x).toBeGreaterThan(0.9); expect(s(5.8).depth).toBeLessThan(3); });
  it('強閃光一秒內最多一次，相隔至少三秒', () => { const peaks = times.filter((t, i) => i > 0 && vortexShot(t).flash > 0.75 && vortexShot(times[i - 1]).flash <= 0.75); expect(peaks).toHaveLength(2); expect(peaks[1] - peaks[0]).toBeGreaterThan(3); });
  it('最後收成全黑', () => { expect(vortexShot(6).black).toBe(0); expect(vortexShot(VORTEX.total - 0.01).black).toBe(1); });
  it('被捲起來是一次到底：轉、近、高都不回頭，每格不跳，腳離地時接得上走過去的速度', () => {
    const from = [3, 0], C = [0, 0], N = VORTEX.lift * 60; let a = carryAt(0, from, C), way = Math.atan2(a.x, a.z), r = 3; expect([a.height, a.roll]).toEqual([0, 0]); expect(a.x).toBeCloseTo(3);
    for (let i = 1; i <= N; i++) { const b = carryAt(i / 60, from, C), w = Math.atan2(b.x, b.z), q = Math.hypot(b.x, b.z), move = Math.hypot(b.x - a.x, b.z - a.z, b.height - a.height) * 60; expect((w - way + 9 * Math.PI) % (2 * Math.PI) - Math.PI).toBeGreaterThan(0); expect(q).toBeLessThanOrEqual(r + 1e-9); expect(b.height).toBeGreaterThan(a.height); expect(b.roll).toBeGreaterThan(a.roll); expect(b.roll - a.roll).toBeLessThan(0.15); if (i < 6) expect(move).toBeLessThan(2.2); expect(move).toBeLessThan(18); a = b; way = w; r = q; }
  });
  it('越低檔走得越少步', () => { for (let i = 1; i < VORTEX_TIERS.length; i++) expect(VORTEX_TIERS[i].steps * VORTEX_TIERS[i].scale ** 2).toBeLessThan(VORTEX_TIERS[i - 1].steps * VORTEX_TIERS[i - 1].scale ** 2); });
});
