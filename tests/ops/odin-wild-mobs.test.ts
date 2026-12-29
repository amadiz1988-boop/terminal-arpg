/* oxlint-disable typescript/no-explicit-any -- 受測的是純 JS 模組，沒有型別可用 */
import { describe, expect, it } from 'vitest';
import * as M1 from '../../ops/ro-stack/dashboard/odin-gfx-funnel-debris.mjs';
import * as M2 from '../../ops/ro-stack/dashboard/odin-gfx-funnel-path.mjs';
import * as M3 from '../../ops/ro-stack/dashboard/odin-gfx-funnel.mjs';
import * as M4 from '../../ops/ro-stack/dashboard/odin-wild-mobs.mjs';
const { rideOf } = M1 as any;
const { PULL, funnelGap, funnelPath, funnelSpark, funnelTrips, girth, pullAt, tornadoForce, walkAt, WALKS } = M2 as any;
const { foamTail, funnelShape } = M3 as any;
const { createHerd, mobFrame, mobSheet, MOST, wildKinds } = M4 as any;

const P = Date.UTC(2026, 11, 29), event = (o = {}): any => ({ id: 'w9-0', kind: 'tornado', x: 208, y: 190, view: { x: 220, y: 189 }, strength: 1, phases: { peak: P, fade: P + 15 * 60e3 }, ...o });
const ids = Array.from({ length: 60 }, (_, i) => `w${i}-0`);

describe('考察後補的出現順序與水龍捲', () => {
  it('雲盤在警戒最後 3 分鐘先轉，漏斗晚點才下來；接上時不跳', () => {
    const [t, next] = funnelTrips(event()), at = (ms: number) => funnelShape(t, t.start + ms)?.look; expect(at(-181e3)).toBeUndefined(); const early = at(-60e3); expect(early.deck).toBeGreaterThan(0.6); expect([early.down, early.dust]).toEqual([0, 0]); expect(next.lead).toBe(0);
    let last = at(-179e3); for (let ms = -178e3; ms < 20e3; ms += 250) { const L = at(ms); for (const k of ['alpha', 'deck', 'down', 'dust']) expect(Math.abs(L[k] - last[k]), `${k}@${ms}`).toBeLessThan(0.05); last = L; }
  });
  it('水龍捲：平常下段透、成熟才接上；結束由下往上縮回雲裡；白沫帶 13 格往回拖、最後散掉', () => {
    const [t] = funnelTrips(event({ kind: 'waterspout' })), at = (u: number) => funnelShape(t, t.start + u * (t.end - t.start)).look; expect([at(0.3).thin, at(0.53).thin, at(0.75).thin]).toEqual([1, 0, 1]); expect(at(0.86).down).toBe(1); expect(at(0.93).down).toBeLessThan(0.65); expect(at(0.93).alpha).toBe(1); expect(at(0.985).down).toBeLessThan(0.02);
    const now = t.start + 100e3, T = foamTail(t, now, 1, 0, null), P0 = walkAt(t, now); expect([T[0], T[1]]).toEqual([Math.fround(P0[0]), Math.fround(P0[1])]); let long = 0, top = 0; for (let i = 1; i < 21; i++) { long += Math.hypot(T[i * 4] - T[i * 4 - 4], T[i * 4 + 1] - T[i * 4 - 3]); top = Math.max(top, T[i * 4 + 3]); } expect(long).toBeGreaterThan(10); expect(long).toBeLessThan(16); expect(top).toBeGreaterThan(0.6); expect(T[83]).toBeLessThan(0.01);
  });
  it('藍青電弧：只有龍捲風、在漏斗腳、兩次至少隔 3 秒', () => {
    let seen = 0, off = -1e9; for (const id of ids.slice(0, 12)) { off = -1e9; for (const t of funnelTrips(event({ id }))) { let on = false; for (let ms = t.start; ms < t.end; ms += 50) { const q = funnelSpark(event({ id }), ms); if (q && !on) { seen++; expect(ms - off).toBeGreaterThan(3000); expect(q.pos).toEqual(walkAt(t, ms)); } if (q) off = ms; on = Boolean(q); } } } expect(seen).toBeGreaterThan(20); expect(funnelSpark(event({ kind: 'waterspout' }), P + 100e3)).toBeNull();
  });
});

describe('吸力', () => {
  it('範圍外沒事；越近越快、連續；玩家走開的速度永遠比龍捲風快', () => {
    expect(pullAt(9, 9)).toBeNull(); expect(pullAt(12, 9)).toBeNull(); expect(pullAt(1, 0)).toBeNull(); let last = pullAt(8.99, 9)!; expect(last.ms).toBeCloseTo(1000, -1);
    for (let d = 8.98; d > 2.5; d -= 0.01) { const q = pullAt(d, 9)!; expect(q.ms).toBeLessThanOrEqual(last.ms); expect(last.ms - q.ms).toBeLessThan(2); expect(q.grab).toBe(d <= 3); expect(1000 / (150 * q.fight)).toBeGreaterThan(3.6); last = q; } expect(PULL.lift).toBe(2400);
  });
});

describe('會走的龍捲風：路線', () => {
  it('同一場事件每次算都一樣；換一場就不同', () => { const a = funnelTrips(event()), b = funnelTrips(JSON.parse(JSON.stringify(event({ x: 208 })))); expect(b.map((t: any) => funnelPath(t, 9))).toEqual(a.map((t: any) => funnelPath(t, 9))); expect(funnelPath(funnelTrips(event({ id: 'x' }))[0], 9)).not.toEqual(funnelPath(a[0], 9)); });
  it('從遠處來、離觀賞點 6～10 格擦過、再走遠；速度有快慢但不瞬移', () => { for (const id of ids) for (const t of funnelTrips(event({ id }))) { const far = t.dots.map((p: number[]) => Math.hypot(p[0] - 220, p[1] - 189)), near = Math.min(...far), v = t.dots.slice(1).map((p: number[], i: number) => Math.hypot(p[0] - t.dots[i][0], p[1] - t.dots[i][1])), mean = v.reduce((a: number, b: number) => a + b) / v.length;
    expect(near).toBeGreaterThan(6); expect(near).toBeLessThan(10); expect(far[0]).toBeGreaterThan(40); expect(far.at(-1)).toBeGreaterThan(40); expect(mean).toBeGreaterThan(0.7); expect(mean).toBeLessThan(1.5); expect(Math.max(...v)).toBeLessThan(2.8); expect(Math.min(...v)).toBeLessThan(0.5 * mean); } });
  it('給伺服器的格式：毫秒一路變大、最多 120 點、半徑在範圍內、整行放得進 16 KB，和畫面差不到一格', () => { for (const id of ids) { const force = tornadoForce(event({ id, phases: { peak: P, fade: P + 20 * 60e3 } })); expect(JSON.stringify(force).length).toBeLessThan(14000); for (const f of force) { expect(f.path.length).toBeLessThanOrEqual(120); f.path.forEach((p: number[], i: number) => { if (i) expect(p[0]).toBeGreaterThan(f.path[i - 1][0]); expect(p[3]).toBeGreaterThanOrEqual(0); expect(p[3]).toBeLessThanOrEqual(f.act === 'pull' ? 9 : 3); }); } }
    const t = funnelTrips(event())[0], path = funnelPath(t, 9); for (let i = 1; i < path.length; i++) { const [a, b] = [path[i - 1], path[i]], w = walkAt(t, (a[0] + b[0]) / 2); expect(Math.hypot((a[1] + b[1]) / 2 - w[0], (a[2] + b[2]) / 2 - w[1])).toBeLessThan(1); } });
  it('粗細：成形細、成熟最寬、最後細如繩；四種長相都會抽到，上寬下窄', () => { expect(girth(0.02)).toBeLessThan(0.45); expect(girth(0.5)).toBeGreaterThan(0.95); expect(girth(0.95)).toBeLessThan(0.2); const seen = new Set(); for (const id of ids) for (const t of funnelTrips(event({ id }))) { seen.add(t.build); const G = funnelShape(t, t.start + 85000); expect(G.radius(0.8)).toBeGreaterThan(1.6 * G.radius(0.05)); } expect([...seen].sort((a: any, b: any) => (a < b ? -1 : a > b ? 1 : 0))).toEqual(['cone', 'rope', 'stove', 'wedge']); });
  it('同一高度的粗細 10 秒內會脹縮；上面落後底部，變繩時落後最多', () => { const t = funnelTrips(event())[0], r = Array.from({ length: 20 }, (_, i) => funnelShape(t, t.start + 80000 + i * 500).radius(0.4)); expect(Math.max(...r) / Math.min(...r)).toBeGreaterThan(1.12); const lag = (s: number) => Math.hypot(...(funnelShape(t, t.start + s * 1000).trail.at(-1) as [number, number])); expect(lag(80)).toBeGreaterThan(1.2); });
  it('落點到場前可以先問離中心幾格；沒有漩渦＝無限遠', () => { const t = funnelTrips(event())[0]; expect(funnelGap(event(), t.start + 80000, 220, 189)).toBeLessThan(12); expect(funnelGap(event(), P - 1, 220, 189)).toBe(Infinity); expect(funnelTrips({ kind: 'aurora' })).toEqual([]); expect(WALKS.tornado.secs / 3).toBeLessThan(120); });
});

describe('當地的野外怪', () => {
  const area = { x: 100, z: 100, r: 12 }, run = (h: any, from: number, secs: number, threats: any = () => []) => { for (let t = 0; t < secs * 30; t++) h.step(from + t * 1000 / 30, threats(from + t * 1000 / 30)); };
  it('種類照那張圖的出怪表；城裡沒有', () => { expect(wildKinds('prt_fild08')).toContain(1002); expect(wildKinds('moc_fild11')).toEqual([1107, 1001, 1009]); expect(wildKinds('prontera')).toEqual([]); expect(createHerd({ map: 'prontera', area }).list).toEqual([]); });
  it('平常散步：會走、不走進不能走的格子、不離開太遠、最多 9 隻', () => { const free = (x: number) => x < 105, h = createHerd({ map: 'moc_fild11', area, count: 50, free }), was = h.list.map((m: any) => [m.x, m.z]); expect(h.list.length).toBe(MOST); run(h, P, 60); expect(h.list.some((m: any, i: number) => Math.hypot(m.x - was[i][0], m.z - was[i][1]) > 1)).toBe(true); for (const m of h.list) { expect(m.x).toBeLessThan(105); expect(Math.hypot(m.x - 100, m.z - 100)).toBeLessThan(20); } });
  it('威脅靠近就往外跑', () => { const h = createHerd({ map: 'prt_fild08', area }), far = (m: any) => Math.hypot(m.x - 100, m.z - 100), was = h.list.map(far); run(h, P, 1.5, () => [{ x: 100, z: 100, fear: 14 }]); h.list.forEach((m: any, i: number) => { expect(far(m)).toBeGreaterThan(was[i]); expect(m.mood).toBe('flee'); }); });
  it('被捲走：離地、轉圈、落地、躺一下、爬起來跑掉，全程不瞬移', () => {
    const t = funnelTrips(event())[0], from = t.start + 78000, c = walkAt(t, from), h = createHerd({ map: 'moc_fild11', area: { x: c[0], z: c[1], r: 6 } }), moods = new Set(), was = h.list.map((m: any) => ({ x: m.x, y: m.y, z: m.z })); let high = 0;
    for (let i = 0; i < 900; i++) { const now = from + i * 1000 / 30, p = walkAt(t, now); h.step(now, [{ x: p[0], z: p[1], fear: 10, pull: 3.5, grab: 4.5, ride: (id: number, at: any, n: number) => rideOf(t, id, at, n) }]); h.list.forEach((m: any, k: number) => { moods.add(m.mood); high = Math.max(high, m.y); if (i) expect(Math.hypot(m.x - was[k].x, m.y - was[k].y, m.z - was[k].z), `${k} ${m.mood} ${i}`).toBeLessThan(1.6); was[k] = { x: m.x, y: m.y, z: m.z }; }); }
    for (const m of ['orbit', 'throw', 'down', 'flee']) expect(moods.has(m), m).toBe(true); expect(high).toBeGreaterThan(4);
  });
  it('圖拼成一張；往右走翻面、往遠處走用背面', () => { const spr = { indexed_count: 1, palette: new Uint8Array([0, 0, 0, 0, 9, 8, 7, 0]), frames: [{ type: 0, width: 4, height: 6, data: new Uint8Array(24).fill(1) }] }, anim = { animations: [{ layers: [{ index: 0, spr_type: 0, pos: [0, -3], is_mirror: 0 }] }] }, act = { actions: Array.from({ length: 40 }, () => anim) }, S = mobSheet([{ spr, act }, { spr, act }]);
    expect(S.list.length).toBe(2); expect(S.px.length).toBe(S.w * S.h * 4); expect(S.px.filter((v: number) => v === 255).length).toBe(24 * 5 * 2); const I = [1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1], m = { vx: 1, vz: -1, y: 0, mood: 'walk', step: 2 }; expect(mobFrame(m, 0, I)).toEqual({ pose: 3, tick: 2, flip: true }); expect(mobFrame({ ...m, vx: -1, vz: 1 }, 0, I).pose).toBe(1); });
});
