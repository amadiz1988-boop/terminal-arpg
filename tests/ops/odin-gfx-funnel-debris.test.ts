/* oxlint-disable typescript/no-explicit-any -- 受測的是純 JS 模組與假的 gl，沒有型別可用 */
// G8L-211 龍捲風把怪物和東西捲進去（odin-gfx-funnel-debris.mjs）：同一刻人人一樣、繞回來不跳、每級件數、真怪事後完全歸位、忙的怪不捲、狀態還原與重疊上限。
import {afterAll, beforeAll, describe, expect, it} from 'vitest';
import type {Browser, Page} from 'playwright';
import * as soilModule from '../../ops/ro-stack/dashboard/odin-gfx-funnel-soil.mjs';
import * as skyModule from '../../ops/ro-stack/dashboard/odin-gfx-weather.mjs';
import * as funnelModule from '../../ops/ro-stack/dashboard/odin-gfx-funnel.mjs';
import * as debrisModule from '../../ops/ro-stack/dashboard/odin-gfx-funnel-debris.mjs';
import * as serveModule from '../../tools/weather-funnel/serve.mjs';

const {LOOP, funnelAt, funnelShape, funnelSky, groundLook, GROUNDS, stormWeather}: any = funnelModule, {skyLookOf}: any = skyModule;
const {DEBRIS_TIERS, THEMES, createLift, debrisAt, debrisMesh, gustOn, installDebris}: any = debrisModule;
const {BROWSER, serve}: any = serveModule;

const event = (o = {}) => ({id: 'storm-7', kind: 'tornado', pos: [100, 80], ground: 3, strength: 1, start: 1000, end: 601000, wind: [0.8, 0.6], ...o});
const view = [1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1, 0, -100, 12, -170, 1], proj = [2.6, 0, 0, 0, 0, 1.2, 0, 0, 0, 0, -1.002, -1, 0, 0, -2.002, 0];
const sheet = {tex: 'SHEET', list: [{w: 1.5, h: 1.5, frames: [[0, 0, 0.5, 1], [0.5, 0, 1, 1]]}]};
const far = (a: any, b: any) => Math.hypot(a.x - b.x, a.y - b.y, a.z - b.z);
const SLOTS: [string, number][] = [['mob', 5], ['big', 5], ['mid', 14]];
type Call = [string, ...any[]];
function fakeGl() {
  const calls: Call[] = [];
  return new Proxy({calls} as any, {get(target: any, key: string) {
    if (key in target) return target[key];
    if (typeof key !== 'string') return undefined;
    if (/^[A-Z0-9_]+$/.test(key)) return key;
    return (...args: any[]) => {
      calls.push([key, ...args.map(a => (ArrayBuffer.isView(a) ? [...(a as any)] : a))]);
      if (key === 'getUniformLocation') return args[1];
      if (key.startsWith('create')) return {kind: key};
      if (key === 'getProgramParameter' || key === 'getShaderParameter') return true;
      if (key === 'isEnabled') return false;
      return key === 'getParameter' ? null : undefined;
    };
  }});
}

describe('位置只由事件＋時間＋編號決定', () => {
  it('同一刻不管從哪裡開始問、問幾次，都一樣；送給顯示卡的也一樣', () => {
    const ev = event(), ts = [100000, 161803, 222222, 333333, 480000], ask = (t: number) => SLOTS.flatMap(([n, k]) => Array.from({length: k}, (_, i) => debrisAt(ev, n, i, t)));
    const fwd = ts.map(ask), back = [...ts].reverse().map(ask).reverse(); expect(fwd).toEqual(back); expect(fwd.flat().filter(Boolean).length).toBeGreaterThan(60);
    const a = fakeGl(), b = fakeGl(), fa = installDebris({gl: a}), fb = installDebris({gl: b}), o = {event: ev, level: 1, view, proj, mobs: sheet};
    const sent = (gl: any, from: number) => gl.calls.slice(from).filter(([n]: Call) => n.startsWith('uniform') || n.startsWith('draw'));
    for (let t = 90000; t < 333333; t += 9973) fa.frame({...o, now: t});
    const na = a.calls.length; fa.frame({...o, now: 333333}); fb.prepare('meadow', 'tornado'); const nb = b.calls.length; fb.frame({...o, now: 333333});
    expect(sent(a, na).length).toBeGreaterThan(20); expect(sent(a, na)).toEqual(sent(b, nb));
  });
  it('一趟的四段照順序、全程連續不瞬移；越靠中心越快、小件比大件快', () => {
    const order = ['slide', 'orbit', 'throw', 'land'], fast: Record<string, number> = {};
    for (const [name, k] of SLOTS) for (let i = 0; i < Math.min(k, 5); i += 2) {
      let last: any = null;
      for (let t = 100000; t < 160000; t += 16) {
        const p = debrisAt(event(), name, i, t);
        if (p && last && p.lap === last.lap && (far(p, last) > 0.62 || order.indexOf(p.stage) < order.indexOf(last.stage))) throw new Error(`${name}${i}@${t} ${last.stage}→${p.stage} 跳了 ${far(p, last)}`);
        if (p && last && p.lap !== last.lap) throw new Error('沒有退場就換下一趟');
        if (p?.stage === 'orbit') fast[name] = Math.max(fast[name] ?? 0, p.w);
        last = p;
      }
    }
    expect(Object.keys(fast)).toEqual(['mob', 'big', 'mid']);
    expect(fast.mid).toBeGreaterThan(fast.big * 1.3);
  });
  it('全部沿同一個方向繞；同一件裡圈的角速度是外圈的 1.8 倍以上', () => {
    for (const [name, k] of SLOTS) for (let i = 0; i < Math.min(k, 5); i++) {
      const w: number[] = []; for (let t = 100000; t < 160000; t += 50) { const p = debrisAt(event(), name, i, t); if (p?.stage === 'orbit') w.push(p.w); }
      expect(Math.min(...w)).toBeGreaterThan(0); expect(Math.max(...w) / Math.min(...w)).toBeGreaterThan(1.8);
    }
  });
  it('LOOP 繞回來接得上，不跳', () => {
    const start = Date.UTC(2026, 11, 29), ev = event({start, end: start + 9 * 3600e3}), wrap = start + LOOP * 1000 * 20; expect(wrap % (LOOP * 1000)).toBe(0); let seen = 0;
    for (const [n, k] of SLOTS) for (let i = 0; i < k; i++) { const a = debrisAt(ev, n, i, wrap - 1), b = debrisAt(ev, n, i, wrap + 1); expect(Boolean(a)).toBe(Boolean(b)); if (a) { seen++; expect(far(a, b)).toBeLessThan(0.08); expect(a.lap).toBe(b.lap); } }
    expect(seen).toBeGreaterThan(8);
  });
  it('沒有事件、強度 0、事件外：不碰 gl、沒有東西；事件頭尾不捲', () => {
    const gl = fakeGl(), fx = installDebris({gl});
    for (const o of [{event: null, now: 1}, {event: event({strength: 0}), now: 300000}, {event: event(), now: 0}, {event: event(), now: 601000}, {event: event(), now: 300000, level: 9}]) expect(fx.frame({level: 1, view, proj, ...o})).toBe(0);
    expect(gl.calls).toEqual([]);
    for (const [n, k] of SLOTS) for (let i = 0; i < k; i++) for (const t of [20000, 595000]) expect(debrisAt(event(), n, i, t)).toBeNull();
  });
  it('地面有高低：滑的時候貼地、落地也落在那一格', () => {
    const slope = (x: number) => 3 + (x - 100) * 0.1; let n = 0;
    for (let t = 100000; t < 200000; t += 50) for (let i = 0; i < 5; i++) { const p = debrisAt(event(), 'mob', i, t, slope); if (p?.stage === 'slide') { n++; expect(p.y + 3).toBeCloseTo(slope(p.x), 5); } if (p?.stage === 'land') expect(p.y + 3).toBeGreaterThanOrEqual(slope(p.x) - 1e-6); }
    expect(n).toBeGreaterThan(50);
  });
});

describe('站在旁邊的人', () => {
  it('越近風越大、歪 2～4 度、風往順著轉的方向吹；遠了就沒有', () => {
    const e = {kind: 'tornado', pos: [100, 100], ground: 0, strength: 1, start: 0, end: 240000, wind: [0, 0]}, t = 90000, [cx, cz] = funnelShape(e, t).at.pos;
    const near = gustOn(e, t, cx + 4, cz), mid = gustOn(e, t, cx + 10, cz); expect(gustOn(e, t, cx + 20, cz)).toBe(null); expect(gustOn(null, t, 0, 0)).toBe(null);
    expect(near.k).toBeGreaterThan(mid.k); expect(near.dir[0]).toBeLessThan(0); expect(Math.hypot(...near.dir)).toBeCloseTo(1);
    const lean = Array.from({length: 240}, (_, i) => gustOn(e, t + i * 33, ...(p => [p[0] + 3, p[1]])(funnelShape(e, t + i * 33).at.pos)).lean); expect(Math.min(...lean)).toBeGreaterThan(1.5); expect(Math.max(...lean)).toBeLessThan(4.1);
    for (let i = 1; i < lean.length; i++) expect(Math.abs(lean[i] - lean[i - 1])).toBeLessThan(0.35);
  });
});
describe('四級降級與成本', () => {
  const run = (o: object) => { const gl = fakeGl(), fx = installDebris({gl}), order: string[] = []; const n = fx.frame({event: event(), now: 270000, level: 1, view, proj, ...o}, () => { order.push(`${gl.calls.filter(([c]: Call) => c === 'drawArrays').length}`); }); return {n, order, gl, draws: gl.calls.filter(([c]: Call) => c === 'drawArrays'), d: fx.diagnostics()}; };
  it('件數逐級變少；最多多畫 2 次，第 4 級 1 次、只剩大件；漏斗夾在中間畫', () => {
    for (const key of ['mobs', 'mid', 'fly', 'ray']) for (let i = 1; i < 4; i++) expect(DEBRIS_TIERS[i][key]).toBeLessThan(DEBRIS_TIERS[i - 1][key]);
    expect(DEBRIS_TIERS[3]).toEqual({mobs: 2, big: 3, mid: 0, fly: 0, ray: 0, gust: 0}); for (const t of DEBRIS_TIERS) expect(t.big).toBeGreaterThanOrEqual(3);
    let last = Infinity;
    for (const level of [1, 2, 3, 4]) for (const mobs of [sheet, null]) { const r = run({level, mobs}); expect(r.n).toBe(level === 4 ? 1 : 2); expect(r.draws.length).toBe(r.n); expect(r.order).toEqual(['1']); if (mobs) { expect(r.d.vertices).toBeLessThan(last); last = r.d.vertices; } }
    expect(run({performanceMode: true}).draws[1][3]).toBe(run({level: 3}).draws[1][3]);
  });
  it('五種地面都有形狀、數字正常；頂點不超過一萬', () => {
    for (const theme of Object.keys(THEMES)) { const {data, ends} = debrisMesh(theme); expect(ends.length).toBe(24); expect(data.every(Number.isFinite)).toBe(true); expect(ends.at(-1)).toBeLessThan(10000); for (let i = 1; i < 24; i++) expect(ends[i]).toBeGreaterThan(ends[i - 1]); }
  });
  it('有怪物圖才畫怪；塵捲風太小，不捲怪物', () => {
    let mobs = 0, none = 0, devil = 0; for (let now = 150000; now < 250000; now += 20000) { mobs += run({now, mobs: sheet}).d.mobs; none += run({now}).d.mobs; devil += run({now, mobs: sheet, event: event({kind: 'devil'})}).d.mobs; }
    expect(mobs).toBeGreaterThan(8); expect(none).toBe(0); expect(devil).toBe(0);
  });
});

describe('真的怪物：只給偏移，事後完全歸位', () => {
  const at = (id: number, o = {}) => { const [x, z] = funnelAt(event(), 300000).pos; return {id, x: x + 5 * Math.cos(id), z: z + 5 * Math.sin(id), ground: 3, ...o}; };
  it('會被捲起來；全程連續；落地那刻轉正，之後是 null（零偏移）', () => {
    let rose = 0, homes = 0;
    for (let id = 1; id <= 12; id++) { const l = createLift(), mob = at(id); let last = {x: 0, y: 0, z: 0, roll: 0}, up = false;
      for (let t = 285000; t < 345000; t += 16) { const d = l.lift(mob, t, event()), p = d ?? {x: 0, y: 0, z: 0, roll: 0}; if (t > 285000 && far(p, last) > 0.75) throw new Error(`${id}@${t} 跳了 ${far(p, last)}`); if (!d && up) { homes++; up = false; expect(Math.abs(Math.sin(last.roll / 2))).toBeLessThan(0.02); expect(far(last, p)).toBeLessThan(0.2); } if (p.y > 3) { up = true; rose = Math.max(rose, p.y); } last = p; } }
    expect(rose).toBeGreaterThan(6); expect(homes).toBeGreaterThan(8);
  });
  it('漏斗走遠、事件結束：全部歸零', () => { const l = createLift(); for (let t = 280000; t < 320000; t += 100) l.lift(at(3), t, event()); expect(l.lift(at(3), 601000, event())).toBeNull(); expect(l.lift(at(3), 700000, null)).toBeNull(); expect(l.size()).toBe(0); for (let t = 100000; t < 500000; t += 777) expect(l.lift({id: 9, x: 300, z: 300}, t, event())).toBeNull(); });
  it('頭目、有主人、正被打的不捲；捲到一半被打，半秒內平順放回', () => {
    for (const o of [{boss: true}, {owner: 5}]) { const l = createLift(); for (let t = 280000; t < 320000; t += 50) expect(l.lift(at(2, o), t, event())).toBeNull(); }
    let tried = 0; for (let id = 1; id < 12; id++) { const l = createLift(); let hit = 0, last: any = null; for (let t = 285000; t < 320000; t += 16) { const d = l.lift(at(id, hit ? {hitAt: hit} : {}), t, event()); if (!hit && d && d.y > 4) { hit = t; tried++; } else if (hit) { if (last) expect(d ? far(d, last) : Math.hypot(last.x, last.y, last.z)).toBeLessThan(1.6); if (t - hit > 480 && t - hit < 3000) expect(d).toBeNull(); } last = d; } }
    expect(tried).toBeGreaterThan(5);
  });
});

describe('龍捲風期間的天空', () => {
  it('慢慢暗下來、慢慢亮回去；雲底高度就是漏斗頂端；塵捲風和沒有事件不動天空', () => {
    let last = 0; for (let t = 1000; t < 601000; t += 500) { const s = funnelSky(event(), t), d = s?.dark ?? 0; expect(Math.abs(d - last)).toBeLessThan(0.02); expect(d).toBeLessThanOrEqual(1); if (s) expect(s.base).toBeCloseTo(3 + funnelShape(event(), t).H); last = d; }
    expect(last).toBeLessThan(0.02); expect(funnelSky(event(), 300000).dark).toBe(1); expect(funnelSky(event({dark: 0.4, base: 60}), 300000)).toEqual({dark: 0.4, base: 63});
    for (const s of [funnelSky(null, 300000), funnelSky(event(), 700000), funnelSky(event({kind: 'devil'}), 300000)]) expect(s).toBeNull();
  });
  it('只加雲、減太陽，雨雪風不動；本來就更陰的不會變亮', () => {
    const w = {cloud: 0.42, sunDim: 1, rain: 0, wind: 0.25, kind: 'clear'}; expect(stormWeather(w, null)).toBe(w); expect(stormWeather(w, {dark: 1})).toEqual({...w, cloud: 0.95, sunDim: 0.4, torch: expect.closeTo(0.08), strip: 1}); expect(stormWeather({...w, cloud: 0.99, sunDim: 0.2}, {dark: 1})).toMatchObject({cloud: 0.99, sunDim: 0.2});
  });
});

it('烏雲下地平線的亮帶：平常沒有、白天是白的、黃昏偏橘、夜裡很暗', () => {
  const at = (strip: number, elev: number, night: number) => skyLookOf({sun: {elev}, tod: {night}, weather: {cloud: 0.9, strip, kind: 'cloudy'}, indoor: false}, [0.5, -0.5, 0.7]).strip;
  expect(at(0, 60, 0)).toBeNull(); const day = at(0.8, 60, 0), dusk = at(0.8, 2, 0), night = at(0.8, -30, 1);
  expect(day[3]).toBe(0.8); expect(Math.min(...day.slice(0, 3))).toBeGreaterThan(0.85); expect(dusk[0] - dusk[2]).toBeGreaterThan(day[0] - day[2] + 0.05); expect(night[0]).toBeLessThan(0.2);
});

describe('場地外觀：同一支程式只換參數，走過邊界慢慢過渡', () => {
  const ev = event({dots: Array.from({length: 601}, (_, i) => [i, 0])}), near = (a: number[], b: number[]) => a.forEach((v, i) => expect(v).toBeCloseTo(b[i], 6));
  it('沒給地面：水龍捲＝海、沙漠＝裹沙、其他＝土', () => {
    near(groundLook(event({kind: 'spout'}), 300000, 'sea', null, [1, 1, 1]).look, GROUNDS.sea); near(groundLook(event(), 300000, 'desert', null, [1, 1, 1]).look, GROUNDS.sand); near(groundLook(event(), 300000, 'meadow', null, [1, 1, 1]).look, GROUNDS.land);
  });
  it('地面色取自那張地圖；腳下是沙、海還是土看地面資料，圖外不出錯', () => {
    const {soilOf, groundOf}: any = soilModule, [r, g, b] = soilOf('moc_fild07.gat'), grass = soilOf('prt_fild08'); expect(r > g && g > b && r > 0.6).toBe(true); expect(grass[1]).toBeGreaterThanOrEqual(grass[0]); expect(soilOf('沒有這張')).toBeNull();
    const at = groundOf('prt_fild08', {kinds: [0, 1, 0, 0], width: 2, height: 2}, (x: number, z: number) => x > 90 && z > 90);
    expect(at(0, 0)).toEqual({kind: 'land', soil: grass}); expect(at(2.5, 1).kind).toBe('sand'); expect(at(99, 99)).toEqual({kind: 'sea'}); expect(at(-5, 50).kind).toBe('land'); expect(groundOf('x', null)(1, 1)).toEqual({kind: 'land', soil: undefined});
    const look = groundLook(event(), 300000, 'meadow', at, [0, 0, 0]).soil; expect(look[0]).toBeGreaterThan(look[1]); // 草地捲起來的是土色，不是綠煙
  });
  it('水花上岸：六秒內從海換成土，一步一步、不一格切換；顏色取腳下那塊地', () => {
    let edge = 0; for (let t = 60000; t < 540000 && !edge; t += 250) if (funnelAt(ev, t).pos[0] > 300) edge = t; expect(edge).toBeGreaterThan(0);
    const shore = (x: number) => (x < 300 ? {kind: 'sea'} : {kind: 'land', soil: [0.5, 0.4, 0.2]}), at = (t: number) => groundLook(ev, t, 'sea', shore, [0, 0, 0]);
    expect(at(edge - 500).sea).toBeCloseTo(1); expect(at(edge + 8000).sea).toBeCloseTo(0); near(at(edge + 8000).soil, [0.5, 0.4, 0.2]);
    for (let t = edge - 500; t < edge + 8000; t += 100) expect(Math.abs(at(t + 100).sea - at(t).sea)).toBeLessThan(0.05);
  });
});

describe('真的 WebGL2（無頭 Chromium）', () => {
  let site: any, browser: Browser, page: Page; const errors: string[] = [];
  beforeAll(async () => {
    const {chromium} = await import('playwright'); [site, browser] = await Promise.all([serve(), chromium.launch(BROWSER)]);
    page = await browser.newPage({viewport: {width: 195, height: 422}}); page.on('pageerror', e => errors.push(String(e))); page.on('console', m => { if ((m.type() === 'error' || m.type() === 'warning') && !/GL Driver Message .*ReadPixels/.test(m.text())) errors.push(m.text()); });
    await page.goto(site.url + '?still=1&dpr=1'); await page.waitForFunction('window.lab?.ready');
  }, 120_000);
  afterAll(async () => { await browser?.close(); await site?.close(); });
  const lab = (o: object) => page.evaluate(x => (window as any).lab.probe(x), o) as Promise<any>;
  it('五種地面都編得過、總共 4 次繪製（第 4 級 2 次）、狀態還原', async () => {
    for (const theme of Object.keys(THEMES)) for (const level of [1, 4]) { const r = await lab({kind: theme === 'sea' ? 'spout' : 'tornado', theme, level, u: 0.42, dist: 'mid', cam: 'level', debris: true}); expect(r.error).toBeFalsy(); expect(r.glError, theme).toBe(0); expect(r.stateLeaks, theme).toEqual([]); expect(r.draws).toBe(level === 4 ? 2 : 4); }
    expect(errors).toEqual([]);
  }, 120_000);
  it('連捲的東西一起算，重疊面積 ≤2.8', async () => {
    for (const kind of ['tornado', 'spout']) for (const dist of ['far', 'mid', 'near']) for (const cam of ['level', 'top']) for (const u of [0.3, 0.45, 0.6]) expect((await lab({kind, u, dist, cam, debris: true, count: 1})).overdraw, `${kind} ${dist} ${cam} ${u}`).toBeLessThanOrEqual(2.8);
  }, 120_000);
});
