/* oxlint-disable typescript/no-explicit-any -- 受測的是純 JS 模組與假的 gl，沒有型別可用 */
// G8L-211 氣象三：龍捲風、水龍捲、塵捲風、沙塵暴牆（odin-gfx-funnel.mjs、odin-gfx-dustwall.mjs）。
// 強度 0 零動作、任一時間點可重算、降級生效、繪製次數與貼圖上限；著色器在真的 WebGL2（無頭 Chromium、SwiftShader）編譯並讀回像素。
import {afterAll, beforeAll, describe, expect, it} from 'vitest';
import type {Browser, Page} from 'playwright';
import * as funnelModule from '../../ops/ro-stack/dashboard/odin-gfx-funnel.mjs';
import * as wallModule from '../../ops/ro-stack/dashboard/odin-gfx-dustwall.mjs';
import * as serveModule from '../../tools/weather-funnel/serve.mjs';

// 純 JS 模組：null／有值的分支由測試自己比對，不靠型別
const {FUNNELS, FUNNEL_TIERS, LOOP, funnelAt, funnelLevel, funnelLook, funnelPhase, installFunnel, NOISE_SIZE}: any = funnelModule;
const {DUST_TIERS, WALL, dustAir, dustLook, dustWallAt, installDustWall, signedDistance}: any = wallModule;
const {BROWSER, serve}: any = serveModule;

// 假的 gl：每個呼叫都記下來；常數回名字。uniform 的位置＝名字，所以記錄看得懂。
type Call = [string, ...any[]];
function fakeGl() {
  const calls: Call[] = [];
  const gl: any = new Proxy({calls}, {get(target: any, key: string) {
    if (key in target) return target[key];
    if (typeof key !== 'string') return undefined;
    if (/^[A-Z0-9_]+$/.test(key)) return key;
    return (...args: any[]) => {
      calls.push([key, ...args.map(a => (ArrayBuffer.isView(a) ? [...(a as any)] : a))]);
      if (key === 'getUniformLocation') return args[1];
      if (key.startsWith('create')) return {kind: key};
      if (key === 'getProgramParameter' || key === 'getShaderParameter') return true;
      if (key === 'isEnabled') return false;
      if (key === 'getParameter') return args[0] === 'DEPTH_WRITEMASK' ? true : args[0] === 'VIEWPORT' ? [0, 0, 390, 844] : args[0] === 'ACTIVE_TEXTURE' ? 'TEXTURE0' : null;
      return undefined;
    };
  }});
  return gl;
}
const view = [1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1, 0, 0, 12, -90, 1], proj = [2.6, 0, 0, 0, 0, 1.2, 0, 0, 0, 0, -1.002, -1, 0, 0, -2.002, 0];
const event = (kind: string, o = {}) => ({kind, pos: [0, 0], ground: 0, strength: 1, start: 1000, end: 601000, wind: [0.8, 0.6], ...o});
const install = (kind: string, gl: any) => (kind === 'wall' ? installDustWall({gl}) : installFunnel({gl}));
const KINDS = ['tornado', 'spout', 'devil', 'wall'];
const perFrame = (gl: any, from: number) => gl.calls.slice(from).filter(([n]: Call) => n.startsWith('uniform') || n.startsWith('draw'));

describe('強度 0／事件外：零動作', () => {
  it.each(KINDS)('%s：不碰 gl，連著色器與貼圖都不建', kind => {
    const gl = fakeGl(), fx = install(kind, gl);
    for (const strength of [0, -1, NaN, undefined, null]) expect(fx.frame({event: event(kind, {strength}), now: 300000, level: 1, view, proj})).toBe(0);
    for (const now of [0, 999, 601000, 1e12, NaN]) expect(fx.frame({event: event(kind), now, level: 1, view, proj})).toBe(0);
    expect(fx.frame({event: null, now: 1, level: 1, view, proj})).toBe(0);
    expect(fx.frame({event: event(kind), now: 300000, level: 1, view: null, proj})).toBe(0);
    expect(gl.calls).toEqual([]);
  });
  it('水龍捲底部跟著浪：高度與斜度照海面算；沒給海面＝平的，算不出來的點不亂跳', () => {
    const {wavePlane} = funnelModule as any;
    expect(wavePlane([10, 20], -8, undefined)).toEqual([0, 0, 0]);
    const [up, east, north] = wavePlane([10, 20], -8, (x: number, z: number) => -8 + 1 + 0.1 * (x - 10) - 0.05 * (z - 20));
    expect(up).toBeCloseTo(1); expect(east).toBeCloseTo(0.1); expect(north).toBeCloseTo(-0.05);
    expect(wavePlane([10, 20], -8, () => NaN)).toEqual([0, 0, 0]);
  });
  it('沒有事件時沙塵暴不改霧、曝光、太陽', () => {
    expect(dustAir(null, 1, [0, 0])).toBeNull();
    expect(dustAir(event('wall', {strength: 0}), 300000, [0, 0])).toBeNull();
    expect(dustAir(event('wall'), 700000, [0, 0])).toBeNull();
  });
});

describe('任何時間點進場都算得出當下的樣子', () => {
  it.each(KINDS)('%s：一路播到這一刻，和直接從這一刻開始，送給顯示卡的東西一模一樣', kind => {
    for (const at of [40000, 181234, 333333, 500000, 590000]) {
      const a = fakeGl(), b = fakeGl(), fa = install(kind, a), fb = install(kind, b), ev = event(kind);
      for (let t = 2000; t < at; t += 17321) fa.frame({event: ev, now: t, level: 1, view, proj});
      const na = a.calls.length; fa.frame({event: ev, now: at, level: 1, view, proj});
      fb.prepare(); const nb = b.calls.length; fb.frame({event: ev, now: at, level: 1, view, proj});
      expect(perFrame(a, na).length).toBeGreaterThan(10);
      expect(perFrame(a, na)).toEqual(perFrame(b, nb));
    }
  });
  it('四個階段照順序，樣子連續（相鄰一格不跳）', () => {
    expect([0.05, 0.4, 0.75, 0.95].map(funnelPhase)).toEqual(['形成', '成熟', '減弱', '消散']);
    for (const look of [...Object.keys(FUNNELS).map(k => (u: number) => funnelLook(k, 1, u)), (u: number) => dustLook(1, u)]) {
      let last = look(0.0005);
      for (let u = 0.0015; u < 1; u += 0.001) { const now = look(u); for (const k of Object.keys(now)) if (typeof now[k] === 'number') expect(Math.abs(now[k] - last[k]), `${k}@${u}`).toBeLessThan(0.06); last = now; }
      const end = look(0.9999); expect(end.alpha).toBeLessThan(0.02);
    }
  });
  it('龍捲風：漏斗由雲往下長、消散前變細又彎（繩狀）；塵捲風沒有雲', () => {
    const early = funnelLook('tornado', 1, 0.08), full = funnelLook('tornado', 1, 0.45), rope = funnelLook('tornado', 1, 0.86);
    expect(early.down).toBeLessThan(0.6); expect(early.dust).toBeGreaterThan(0.2); expect(full.down).toBe(1);
    expect(rope.width).toBeLessThan(full.width * 0.4); expect(rope.bend).toBeGreaterThan(full.bend * 2);
    for (const u of [0.1, 0.4, 0.9]) expect(funnelLook('devil', 1, u).deck).toBe(0);
    expect(FUNNELS.devil.height).toBeLessThan(FUNNELS.tornado.height / 3);
  });
  it('位置：慢慢移動、不離開事件地點太遠；時間倒著問也一樣', () => {
    const ev = event('tornado', {pos: [150, 200]}), ts = [2000, 200000, 400000, 600000], f = (t: number) => funnelAt(ev, t).pos;
    const fwd = ts.map(f), back = [...ts].reverse().map(f).reverse(); expect(fwd).toEqual(back);
    for (const [x, z] of fwd) expect(Math.hypot(x - 150, z - 200)).toBeLessThan(45);
    for (let t = 2000; t < 600000; t += 5000) { const a = f(t), b = f(t + 1000); expect(Math.hypot(a[0] - b[0], a[1] - b[1])).toBeLessThan(1.5); }
  });
  it('給了 stay：從頭到尾離事件地點不超過那幾格', () => { const ev = event('tornado', {pos: [150, 200], stay: 2}); for (let t = 0; t <= 600000; t += 3000) { const p = funnelAt(ev, t)?.pos; if (p) expect(Math.hypot(p[0] - 150, p[1] - 200)).toBeLessThanOrEqual(2); } });
  it.each(KINDS)('%s：開很久（時鐘很大）數字仍小，繞回起點時不跳', kind => {
    const gl = fakeGl(), fx = install(kind, gl), start = Date.UTC(2026, 11, 29), ev = event(kind, {start, end: start + 9 * 3600e3});
    fx.prepare();
    const shot = (t: number) => { const n = gl.calls.length; fx.frame({event: ev, now: t, level: 1, view, proj}); return perFrame(gl, n); };
    for (const [name, , ...v] of shot(start + 5 * 3600e3 + 123)) if (/^uniform[1-4]f$/.test(name)) for (const x of v) expect(Math.abs(x)).toBeLessThanOrEqual(1000);
    const wrap = start + LOOP * 1000 * 20, a = shot(wrap - 1), b = shot(wrap + 1);
    const time = (s: Call[]) => s.find(c => c[1] === 'uT')![2]; expect(time(a)).toBeGreaterThan(LOOP - 1); expect(time(b)).toBeLessThan(1);
  });
});

describe('成本上限與降級', () => {
  it.each(KINDS)('%s：每格最多 3 次繪製、貼圖 1 MB 內；粒子逐級變少，第 4 級 0 顆', kind => {
    const counts = [1, 2, 3, 4].map(level => {
      const gl = fakeGl(), fx = install(kind, gl), n = fx.frame({event: event(kind), now: 270000, level, view, proj, center: [0, 0], eyeInside: 1});
      const draws = gl.calls.filter(([c]: Call) => c.startsWith('draw')); expect(draws.length).toBe(n); expect(n).toBeGreaterThan(0); expect(n).toBeLessThanOrEqual(3);
      const bytes = gl.calls.filter(([c]: Call) => c === 'texImage2D').reduce((s: number, c: Call) => s + Number(c[4]) * Number(c[5]) * 4, 0) * 4 / 3;
      expect(bytes).toBeLessThan(1024 * 1024);
      return [fx.diagnostics().particles, fx.diagnostics().vertices];
    });
    for (let i = 1; i < 4; i++) { expect(counts[i][0]).toBeLessThan(counts[i - 1][0]); expect(counts[i][1]).toBeLessThan(counts[i - 1][1]); }
    expect(counts[3][0]).toBe(0);
  });
  it('等級：效能模式直接第 3 級；看不懂的等級不畫', () => {
    expect([1, 2, 3, 4].map(l => funnelLevel(l, false))).toEqual([0, 1, 2, 3]);
    expect([1, 2, 3, 4].map(l => funnelLevel(l, true))).toEqual([2, 2, 2, 3]);
    for (const x of [0, 5, NaN, undefined, null]) expect(funnelLevel(x, false)).toBe(-1);
    expect(FUNNEL_TIERS.length).toBe(4); expect(DUST_TIERS.length).toBe(4); expect(NOISE_SIZE ** 2 * 4).toBeLessThan(1024 * 1024);
  });
});

describe('接進舞台時的狀態', () => {
  it.each(KINDS)('%s：有 glState 就不問顯示卡（getParameter 會卡主程式），畫完照它還原', kind => {
    const gl = fakeGl(), glState = {fb: null, program: 'P', blend: ['A', 'B', 'C', 'D'], depthMask: true, vao: null, unit: 'TEXTURE3', tex2d: new Map([['TEXTURE12', 'T12']])};
    const get = gl.TEXTURE0; gl.TEXTURE0 = {valueOf: () => 0}; // TEXTURE0 + 12 → 12
    glState.tex2d.set(12 as any, 'T12');
    const fx = kind === 'wall' ? installDustWall({gl, glState}) : installFunnel({gl, glState}); fx.prepare(); gl.calls.length = 0;
    expect(fx.frame({event: event(kind), now: 270000, level: 1, view, proj, center: [0, 0]})).toBeGreaterThan(0); gl.TEXTURE0 = get;
    expect(gl.calls.filter(([n]: Call) => n === 'getParameter')).toEqual([]);
    const last = (n: string) => gl.calls.findLast((c: Call) => c[0] === n)!.slice(1);
    expect(last('useProgram')).toEqual(['P']); expect(last('blendFuncSeparate')).toEqual(['A', 'B', 'C', 'D']); expect(last('depthMask')).toEqual([true]); expect(last('activeTexture')).toEqual(['TEXTURE3']);
    expect(gl.calls.filter(([n]: Call) => n === 'bindTexture').slice(-2).map((c: Call) => c[2])).toEqual(['T12', null]);
  });
});

describe('沙塵暴牆：推進與空氣', () => {
  const ev = event('wall');
  it('牆順著風推進；同一個人先在牆前、後在牆後', () => {
    const d = [100000, 200000, 300000, 400000, 500000].map(t => signedDistance(dustWallAt(ev, t), ev.pos));
    for (let i = 1; i < d.length; i++) expect(d[i]).toBeLessThan(d[i - 1]);
    expect(d[0]).toBeGreaterThan(30); expect(d.at(-1)).toBeLessThan(0);
  });
  it('越接近霧越濃、能見度越低、越暗、太陽越紅；牆還遠時近處仍清楚', () => {
    const w = dustWallAt(ev, 270000), at = (d: number) => dustAir(ev, 270000, [w.pos[0] + w.dir[0] * d, w.pos[1] + w.dir[1] * d]);
    const far = at(170), near = at(25), inside = at(-25);
    expect(far.inside).toBeLessThan(0.02); expect(far.visibility).toBeGreaterThan(200);
    expect(near.visibility).toBeLessThan(far.visibility); expect(inside.visibility).toBeLessThan(40); expect(inside.inside).toBeGreaterThan(0.95);
    expect(inside.exposure).toBeLessThan(near.exposure); expect(near.exposure).toBeLessThan(far.exposure + 1e-9); expect(inside.exposure).toBeGreaterThan(0.4);
    const red = (a: any) => a.sun.color[0] / a.sun.color[2]; expect(red(inside)).toBeGreaterThan(4); expect(red(far)).toBeLessThan(1.6);
    expect(inside.fog.rgb[0]).toBeGreaterThan(inside.fog.rgb[2]); expect(inside.fog.near).toBeLessThan(inside.fog.far);
    let last = Infinity; for (let d = 200; d > -5; d -= 5) { const v = at(d).visibility; expect(v).toBeLessThanOrEqual(last); last = v; }
    expect(at(0).visibility).toBeLessThan(15); expect(at(-40).visibility).toBeGreaterThan(at(0).visibility * 1.5); expect(at(-40).fog.rgb[0]).toBeGreaterThan(at(0).fog.rgb[0]); // 剛過最暗、看不遠，之後才慢慢亮回來
    expect(at(120).cover).toBeLessThan(0.05); expect(at(38).cover).toBeGreaterThan(0.95); // 人還沒進牆，太陽就被擋住了
  });
  it('牆高、寬有份量：寬是高的 5 倍以上', () => { expect(WALL.width / WALL.height).toBeGreaterThan(5); });
});

describe('真的 WebGL2（無頭 Chromium、SwiftShader）', () => {
  let site: any, browser: Browser, page: Page; const errors: string[] = [];
  beforeAll(async () => {
    const {chromium} = await import('playwright');
    [site, browser] = await Promise.all([serve(), chromium.launch(BROWSER)]);
    page = await browser.newPage({viewport: {width: 195, height: 422}});
    page.on('pageerror', e => errors.push(String(e))); page.on('console', m => { if ((m.type() === 'error' || m.type() === 'warning') && !/GL Driver Message .*ReadPixels/.test(m.text())) errors.push(m.text()); });
    await page.goto(site.url + '?still=1&dpr=1'); await page.waitForFunction('window.lab?.ready');
  }, 120_000);
  afterAll(async () => { await browser?.close(); await site?.close(); });
  const lab = (o: object) => page.evaluate(x => (window as any).lab.probe(x), o) as Promise<any>;

  it('著色器全部編得過、畫了有東西、關掉（強度 0）畫面逐像素不變，GL 狀態還原', async () => {
    for (const kind of KINDS) {
      const r = await lab({kind, u: 0.42, dist: 'mid', cam: 'level'});
      expect(r.glError, kind).toBe(0); expect(r.stateLeaks, kind).toEqual([]); expect(r.draws).toBeLessThanOrEqual(3);
      expect(r.changed, `${kind} 有畫東西`).toBeGreaterThan(0.004);
      expect((await lab({kind, u: 0.42, dist: 'mid', cam: 'level', strength: 0})).changed, `${kind} 強度 0`).toBe(0);
      expect(await page.evaluate(() => (document.getElementById('c') as HTMLCanvasElement).getContext('webgl2')!.isContextLost()), `${kind} 顯示環境沒有中斷`).toBe(false);
    }
    expect(errors).toEqual([]);
  }, 120_000);
  it('交界：有深度時建築與地面的切邊比沒有深度柔；沒有深度也照畫、不報錯', async () => {
    for (const [kind, u] of [['tornado', 0.5], ['wall', 0.42]] as const) { // 要挑柱子真的插進建築的那一刻：u 0.42 整根站在牆前面，只剩牆腳那條線（兩種都有），量不出柔不柔
      const soft = await lab({kind, u, dist: 'near', cam: 'level', level: 4, depth: 1}), hard = await lab({kind, u, dist: 'near', cam: 'level', level: 4, depth: 0});
      expect(hard.glError).toBe(0); expect(hard.changed).toBeGreaterThan(0.01);
      if (kind === 'tornado') expect(soft.contact, `${kind} 交界`).toBeLessThan(hard.contact); else expect(soft.contact, `${kind} 交界`).toBeLessThanOrEqual(hard.contact); // 沙塵牆的牆腳本來就貼地化開，不靠深度
    }
    expect(errors).toEqual([]);
  }, 120_000);
  it('半透明重疊面積：三種距離加起來的重畫量都在上限內', async () => {
    for (const kind of KINDS) for (const dist of ['far', 'mid', 'near']) for (const cam of ['level', 'top']) {
      const {overdraw} = await lab({kind, u: 0.45, dist, cam, count: 1});
      expect(overdraw, `${kind} ${dist} ${cam}`).toBeLessThan(2.8);
    }
  }, 120_000);
});
