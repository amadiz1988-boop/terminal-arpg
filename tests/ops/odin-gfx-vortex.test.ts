/* oxlint-disable typescript/no-explicit-any -- 受測的是純 JS 模組，沒有型別可用 */
import { describe, expect, it } from 'vitest';
import * as M1 from '../../ops/ro-stack/dashboard/odin-gfx-vortex.mjs';
import * as M2 from '../../ops/ro-stack/dashboard/odin-gfx-vortex-show.mjs';
import * as M3 from '../../ops/ro-stack/dashboard/odin-gfx-funnel.mjs';
const { funnelShape } = M3 as any, { VORTEX, VORTEX_TIERS, carryAt, vortexCamera, vortexItem, vortexShot } = M1 as any, { SHOW, createVortexShow } = M2 as any;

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
    for (let i = 1; i <= N; i++) { const b = carryAt(i / 60, from, C), w = Math.atan2(b.x, b.z), q = Math.hypot(b.x, b.z), move = Math.hypot(b.x - a.x, b.z - a.z, b.height - a.height) * 60; expect((w - way + 9 * Math.PI) % (2 * Math.PI) - Math.PI).toBeGreaterThan(0); expect(q).toBeLessThanOrEqual(r + 1e-9); expect(b.height).toBeGreaterThan(a.height); expect(b.roll).toBeGreaterThan(a.roll); expect(b.roll - a.roll).toBeLessThan(0.15); if (i < 6) expect(move).toBeLessThan(2.2); expect(move).toBeLessThan(i < 114 ? 18 : 23.5); a = b; way = w; r = q; }
  });
  it('被捲起來貼著柱身外緣繞：四種粗細都不會埋在柱子裡，一圈裡有前有後，沒有一格突然跳開', () => {
    for (const build of ['cone', 'stove', 'rope', 'wedge']) { const ev = { id: 'w', kind: 'tornado', strength: 1, start: 0, end: 170000, dots: Array.from({ length: 171 }, (_, i) => [i * 1.2, 0]), build, seed: 0.3 }; let a: any = null, turn = 0;
      for (let i = 0; i <= VORTEX.lift * 60; i++) { const now = 80000 + i * 1000 / 60, G = funnelShape(ev, now), b = carryAt(i / 60, [G.at.pos[0], G.at.pos[1] + 3], G.at.pos, G), way = Math.atan2(b.x - b.mid[0], b.z - b.mid[1]);
        if (a) { expect(Math.hypot(b.x - a.b.x, b.z - a.b.z, b.height - a.b.height), `${build} ${i}`).toBeLessThan(1.1); turn += (way - a.way + 3 * Math.PI) % (2 * Math.PI) - Math.PI; } if (i > 100) expect(b.ring, build).toBeGreaterThan(G.radius(b.height / G.H) * 1.05); a = { b, way }; }
      expect(turn).toBeGreaterThan(2 * Math.PI); expect(a.b.height).toBeGreaterThan(12); }
  });
  it('越低檔走得越少步', () => { for (let i = 1; i < VORTEX_TIERS.length; i++) expect(VORTEX_TIERS[i].steps * VORTEX_TIERS[i].scale ** 2).toBeLessThan(VORTEX_TIERS[i - 1].steps * VORTEX_TIERS[i - 1].scale ** 2); });
});

describe('漩渦裡面的演出層（odin-gfx-vortex-show.mjs）', () => {
  function stage(over: any = {}) { // 假的頁面：只記做了什麼
    let T = 0; let next: any = null; const made: any = { boxes: 0, removed: 0, disposed: 0, lost: 0, frames: [] as number[] };
    const node = (tag: string): any => { const on: any = {}; return { tag, style: {}, dataset: {}, kids: [] as any[], clientWidth: 400, clientHeight: 800, isConnected: true, setAttribute() {}, append(...k: any[]) { this.kids.push(...k); }, addEventListener(n: string, f: any) { on[n] = f; }, fire(n: string) { on[n]?.({ stopPropagation() {}, preventDefault() {} }); }, remove() { made.removed++; this.isConnected = false; }, getContext: () => (over.gl === null ? null : new Proxy({}, { get: (_, k) => (k === 'getExtension' ? () => ({ loseContext() { made.lost++; } }) : typeof k === 'string' && /^[A-Z_0-9]+$/.test(k) ? 1 : () => ({})) })) }; };
    const parent = node('div'), eye: any = { parentNode: parent, style: { left: '1px', top: '2px', width: '400px', height: '800px', clipPath: '' } }; let gone = false;
    const vortex = { warm() {}, frame: (o: any) => { made.frames.push(o.t); return over.draws ?? 4; }, dispose() { made.disposed++; }, diagnostics: () => ({}) };
    const show = createVortexShow({ eye: () => eye, text: '醒來', doc: { createElement: node }, now: () => T, frame: (f: any) => { next = f; }, make: () => vortex, calm: () => over.calm ?? false });
    const run = (ms: number) => { for (let i = 0; i < ms; i += 50) { T += 50; const f = next; next = null; f?.(); } };
    return { show, run, made, parent, eye, leave: () => { gone = true; }, start: () => show.start({ lift: 2400, left: () => gone }), get box() { return parent.kids.at(-1); } };
  }
  it('捲起來時不蓋畫面，塵土蓋住後才進去；換圖的瞬間畫布不在也不斷；演完全黑等世界樹，畫好才淡掉，資源還乾淨', () => {
    const s = stage(); s.start(); s.run(1800); expect(s.made.frames).toHaveLength(0); expect(s.box.style.pointerEvents ?? 'none').toBe('none'); s.run(1000); expect(s.made.frames[0]).toBeLessThan(0); s.leave(); s.eye.parentNode = null; s.run(3000); expect(s.show.playing).toBe(true); expect(s.box.style.width).toBe('400px'); s.run(7000);
    const box = s.box; expect(box.style.background).toBe('#000'); s.run(5000); expect(s.show.playing).toBe(true); expect(box.style.opacity).not.toBe('0'); s.show.landed(); s.run(100); expect(box.style.opacity).toBe('0'); s.run(1000); expect(s.show.playing).toBe(false); expect([s.made.removed, s.made.disposed, s.made.lost]).toEqual([1, 1, 1]); s.run(500); expect(s.made.disposed).toBe(1);
  });
  it('點一下就跳到黑畫面，但世界樹沒好之前不放行；一直沒好最多等 20 秒', () => { const s = stage(); s.start(); s.leave(); s.run(4000); const n = s.made.frames.length; s.box.fire('pointerdown'); s.run(3000); expect(s.made.frames).toHaveLength(n); expect(s.box.style.opacity).not.toBe('0'); s.run(SHOW.give); expect(s.show.playing).toBe(false); });
  it('伺服器沒把人送走：三秒後自己收掉；頁面關掉也收掉；拿不到顯示卡或不要動畫就直接黑畫面', () => {
    const a = stage(); a.start(); a.run(2400 + SHOW.stay + 200); expect(a.show.playing).toBe(false); expect(a.made.disposed).toBe(1);
    const b = stage(); b.start(); b.run(3000); b.box.isConnected = false; b.run(100); expect(b.show.playing).toBe(false);
    for (const o of [{ gl: null }, { calm: true }, { draws: 0 }]) { const c = stage(o); c.start(); c.leave(); c.run(2700); expect(c.box.style.background, JSON.stringify(o)).toBe('#000'); c.show.landed(); c.run(3000); expect(c.show.playing).toBe(false); }
  });
});
