/* oxlint-disable typescript/no-explicit-any -- 受測的是純 JS 模組與假的 gl，沒有型別可用 */
// G8L-211 氣象五：火山灰（odin-gfx-ash.mjs）。
// 沒有火山依據不畫灰柱、強度 0 零動作、任一時間點可重算、比雪慢、閃電一秒最多一次、降級、不問顯示卡；著色器在真的 WebGL2（無頭 Chromium、SwiftShader）編譯並讀回像素。
import {readFileSync} from 'node:fs';
import {afterAll, beforeAll, describe, expect, it} from 'vitest';
import type {Browser, Page} from 'playwright';
import * as ashModule from '../../ops/ro-stack/dashboard/odin-gfx-ash.mjs';
import * as kitModule from '../../ops/ro-stack/dashboard/odin-gfx-weather-kit.mjs';
import * as serveModule from '../../tools/weather-lab/serve.mjs';

const {ASH, ASH_TIERS, CELLS, SEEN, TABLE_SIZE, VOLCANOES, ashAir, ashFlash, ashLook, ashPhase, ashTable, installAsh, plumeOf}: any = ashModule;
const {LOOP}: any = kitModule;
const {BROWSER, serve}: any = serveModule;

// 假的 gl：每個呼叫都記下來；常數回名字。uniform 的位置＝名字，所以記錄看得懂。
type Call = [string, ...any[]];
function fakeGl() {
  const calls: Call[] = [];
  return new Proxy({calls}, {get(target: any, key: string) {
    if (key in target) return target[key];
    if (key === 'TEXTURE0') return 0;
    if (/^[A-Z0-9_]+$/.test(key)) return key;
    return (...args: any[]) => {
      calls.push([key, ...args.map(a => (ArrayBuffer.isView(a) ? [...(a as any)] : a))]);
      if (key === 'getUniformLocation') return args[1];
      if (key.startsWith('create')) return {kind: key};
      return key === 'getProgramParameter' || key === 'getShaderParameter' ? true : undefined;
    };
  }});
}
const state = () => ({program: 'P', blend: ['A', 'B', 'C', 'D'], depthMask: true, vao: 'V', unit: 3, tex2d: new Map([[12, 'T12']]), on: {BLEND: false, DEPTH_TEST: true, CULL_FACE: true}});
// 從高處往海的方向（+x）斜看：事件在正前方
const look = (eye: number[], at: number[]) => {
  const n = (v: number[]) => v.map(x => x / Math.hypot(...v)), c = (a: number[], b: number[]) => [a[1] * b[2] - a[2] * b[1], a[2] * b[0] - a[0] * b[2], a[0] * b[1] - a[1] * b[0]], d = (a: number[], b: number[]) => a[0] * b[0] + a[1] * b[1] + a[2] * b[2];
  const e = [eye[0], -eye[1], eye[2]], f = n([at[0] - eye[0], -at[1] + eye[1], at[2] - eye[2]]), r = n(c(f, [0, -1, 0])), u = c(r, f);
  return [r[0], u[0], -f[0], 0, r[1], u[1], -f[1], 0, r[2], u[2], -f[2], 0, -d(r, e), -d(u, e), d(f, e), 1];
};
const view = look([-60, 40, 0], [20, 0, 0]), proj = [2.6, 0, 0, 0, 0, 1.2, 0, 0, 0, 0, -1.002, -1, 0, 0, -2.002, 0];
const event = (o = {}) => ({pos: [0, 0], ground: 0, strength: 1, start: 1000, end: 601000, wind: [-1, 0], ...o});
const plume = {dir: [1, 0], distance: 400}, base = {level: 1, view, proj, height: 1688, night: 1, plume, middle: [0, 0], center: [0, 0]};
const sent = (gl: any, from: number) => gl.calls.slice(from).filter(([n]: Call) => n.startsWith('uniform') || n.startsWith('draw'));
const maps = Object.fromEntries(JSON.parse(readFileSync('public/ro/client/world-map/positions.json', 'utf8')).maps.map((m: any) => [m.mapId, m]));

describe('灰柱只出現在真的有火山的地方', () => {
  it('方位與距離照世界地圖算：朱諾看東南方的諾可羅德、菲音斯看北邊的托爾；艾音布羅克、普隆德拉、艾爾貝塔沒有', () => {
    const y = plumeOf(maps.yuno), v = plumeOf(maps.veins);
    expect(y.id).toBe('mag_dun01'); expect(y.dir[0]).toBeGreaterThan(0.3); expect(y.dir[1]).toBeLessThan(-0.3); expect(y.distance).toBeGreaterThan(200); expect(y.distance).toBeLessThan(700);
    expect(v.id).toBe('thor_v01'); expect(v.dir[1]).toBeGreaterThan(0.8);
    for (const id of ['einbroch', 'einbech', 'prontera', 'alberta', 'geffen', 'payon', 'rachel']) { expect(maps[id], id).toBeTruthy(); expect(plumeOf(maps[id]), id).toBeNull(); }
    expect(plumeOf(null)).toBeNull(); expect(SEEN * CELLS).toBeLessThan(1000);
  });
  it('火山的位置落在它入口所在的那張地圖裡', () => {
    for (const [i, id] of [[0, 'yuno_fild03'], [1, 've_fild03']] as const) { const [x, y] = VOLCANOES[i].at, m = maps[id]; expect(x >= m.x1 && x <= m.x2 && y >= m.y1 && y <= m.y2, id).toBe(true); }
  });
  it('沒有 plume：只畫落灰一次', () => {
    const gl = fakeGl(), fx = installAsh({gl, glState: state()}); expect(fx.frame({...base, plume: null, event: event(), now: 300000})).toBe(1);
    expect(gl.calls.filter(([n]: Call) => n === 'drawArrays').map((c: Call) => c[3])).toEqual([6 * fx.diagnostics().flakes]);
  });
});

describe('強度 0／事件外／看不到：零動作', () => {
  it('不碰 gl，連著色器與雜訊圖都不建；空氣也沒有', () => {
    const gl = fakeGl(), fx = installAsh({gl, glState: state()});
    for (const strength of [0, -1, NaN, undefined, null]) { expect(fx.frame({...base, event: event({strength}), now: 300000})).toBe(0); expect(ashAir(event({strength}), 300000)).toBeNull(); }
    for (const now of [0, 999, 601000, 1e12, NaN]) { expect(fx.frame({...base, event: event(), now})).toBe(0); expect(ashAir(event(), now)).toBeNull(); }
    for (const o of [{event: null}, {event: event(), view: null}, {event: event(), level: 0}, {event: event(), level: undefined}]) expect(fx.frame({...base, now: 300000, ...o})).toBe(0);
    expect(ashLook(0, 0.5)).toBeNull(); expect(gl.calls).toEqual([]);
  });
  it('灰柱在背後就不畫灰柱，只剩落灰', () => {
    const run = (dir: number[]) => { const fx = installAsh({gl: fakeGl(), glState: state()}); return fx.frame({...base, plume: {dir, distance: 400}, event: event({wind: dir}), now: 300000}); };
    expect(run([-1, 0])).toBe(1); expect(run([1, 0])).toBe(2);
  });
  it('離事件地點太遠：不落灰、天不暗', () => {
    const ev = event({radius: 60}); expect(ashAir(ev, 300000, [100, 0])).toBeNull(); expect(ashAir(ev, 300000, [10, 0]).amount).toBeGreaterThan(0.8);
    const mid = ashAir(ev, 300000, [72, 0]).amount; expect(mid).toBeGreaterThan(0); expect(mid).toBeLessThan(0.8);
  });
});

describe('任何時間點進場都算得出當下的樣子', () => {
  it('一路播到這一刻，和直接從這一刻開始，送給顯示卡的東西一模一樣', () => {
    for (const at of [40000, 181234, 333333, 450000, 540000]) {
      const a = fakeGl(), b = fakeGl(), fa = installAsh({gl: a, glState: state()}), fb = installAsh({gl: b, glState: state()});
      for (let t = 2000; t < at; t += 17321) fa.frame({...base, event: event(), now: t});
      const na = a.calls.length; fa.frame({...base, event: event(), now: at}); fb.prepare(); const nb = b.calls.length; fb.frame({...base, event: event(), now: at});
      expect(sent(a, na).length).toBeGreaterThan(10); expect(sent(a, na)).toEqual(sent(b, nb));
    }
  });
  it('四個階段照順序、樣子連續；灰先升、再落、地面最後才蒙滿，也最後褪掉', () => {
    expect([0.1, 0.5, 0.7, 0.95].map(ashPhase)).toEqual(['噴發', '最濃', '停止噴發', '褪去']);
    let last = ashLook(1, 0.0005);
    for (let u = 0.0015; u < 1; u += 0.001) { const now = ashLook(1, u); for (const k of Object.keys(now)) expect(Math.abs(now[k] - last[k]), `${k}@${u}`).toBeLessThan(0.06); last = now; }
    const early = ashLook(1, 0.12), full = ashLook(1, 0.6), late = ashLook(1, 0.9), end = ashLook(1, 0.9999);
    expect(early.head).toBeGreaterThan(0.4); expect(early.coat).toBe(0); expect(full.fall).toBeGreaterThan(0.9); expect(full.coat).toBeGreaterThan(0.9); expect(late.fall).toBeLessThan(0.01); expect(late.coat).toBeGreaterThan(0.2);
    for (const k of ['column', 'fall', 'dark', 'coat']) expect(end[k], k).toBeLessThan(0.01);
  });
  it('空氣：變暗、太陽轉暗紅、照在地上的光不能那麼紅；夜裡少壓一點', () => {
    const a = ashAir(event(), 330000), n = ashAir(event(), 330000, null, 1);
    expect(a.exposure).toBeLessThan(0.85); expect(a.sun.color[0] / a.sun.color[2]).toBeGreaterThan(3); expect(a.light.sun[0] / a.light.sun[2]).toBeLessThan(1.5); expect(a.sun.dim).toBeLessThan(0.6);
    expect(n.exposure).toBeGreaterThan(a.exposure); expect(n.fog.rgb[0]).toBeLessThan(a.fog.rgb[0] * 0.5); expect(a.visibility).toBeLessThan(ashAir(event(), 60000).visibility);
  });
  it('開很久（時鐘很大）數字仍小，循環繞回起點時不跳', () => {
    const gl = fakeGl(), fx = installAsh({gl, glState: state()}), start = Date.UTC(2026, 11, 29), ev = event({start, end: start + 9 * 3600e3}); fx.prepare();
    const shot = (t: number) => { const n = gl.calls.length; fx.frame({...base, event: ev, now: t}); return sent(gl, n); };
    for (const [name, , ...v] of shot(start + 5 * 3600e3 + 123)) if (/^uniform[1-4]f$/.test(name)) for (const x of v) expect(Math.abs(x)).toBeLessThanOrEqual(LOOP * 4);
    const wrap = start + LOOP * 1000 * 20, clock = (s: Call[]) => [s.find(c => c[1] === 'uS')![5], s.find(c => c[1] === 'uAsh')![4]], a = clock(shot(wrap - 1)), b = clock(shot(wrap + 1));
    a.forEach((x: number, i: number) => { const d = Math.abs(x - b[i]); expect(Math.min(d, 1 - d)).toBeLessThan(0.001); });
  });
});

describe('火山閃電：一秒最多一次、不連閃', () => {
  it('整整一輪（10 分鐘）裡，兩次的開頭至少隔 1.2 秒；每次只亮一下、慢慢暗', () => {
    const starts: number[] = [], peaks: number[] = []; let was: any = null, up = false, power = 0;
    for (let t = 0; t < LOOP * 1000 + 5000; t += 10) {
      const f = ashFlash(t); if (f && !was) { starts.push(t); up = true; power = 0; }
      if (f) { if (up && f.power < power) { up = false; peaks.push(t); } expect(up ? true : f.power <= power + 1e-9, `又亮起來 ${t}`).toBe(true); expect(f.power).toBeLessThanOrEqual(1); power = f.power; }
      was = f;
    }
    expect(starts.length).toBeGreaterThan(60); expect(peaks.length).toBe(starts.length); for (let i = 1; i < starts.length; i++) expect(starts[i] - starts[i - 1]).toBeGreaterThanOrEqual(1200);
  });
});

describe('成本與降級', () => {
  const run = (o: object) => { const gl = fakeGl(), fx = installAsh({gl, glState: state()}), n = fx.frame({...base, event: event(), now: 330000, ...o}); return {n, gl, d: fx.diagnostics(), draws: gl.calls.filter(([c]: Call) => c === 'drawArrays').map((c: Call) => c[3])}; };
  it('最多 2 次繪製；灰柱每點讀圖 3 次（大團、小團、圓蓋）、落灰不讀圖；雜訊圖 0.1 MB 內、不下載', () => {
    expect(run({}).n).toBe(2); const reads = (s: string) => (s.match(/texture(Lod)?\(/g) ?? []).length;
    expect(reads(ashModule.PLUME_FS)).toBe(3); expect(reads(ashModule.FLAKE_FS) + reads(ashModule.FLAKE_VS)).toBe(0); expect(TABLE_SIZE ** 2 * 4 * 4 / 3).toBeLessThan(0.1 * 1024 * 1024); expect(ashTable().length).toBe(TABLE_SIZE ** 2 * 4);
  });
  it('網格與灰片逐級變少；效能模式從第三檔起', () => {
    const v = [1, 2, 3, 4].map(level => run({level}).draws); for (let i = 1; i < 4; i++) for (const k of [0, 1]) expect(v[i][k]).toBeLessThan(v[i - 1][k]);
    expect(run({performanceMode: true}).draws).toEqual(v[2]); expect(v[0][0]).toBeLessThanOrEqual(12240); expect(v[0][1]).toBeLessThanOrEqual(9000); expect(ASH_TIERS.length).toBe(4);
  });
  it('灰比雪慢（雪每秒 3.2 格起）', () => {
    const [lo, hi] = /fall = floor\(mix\(([\d.]+), ([\d.]+)/.exec(ashModule.FLAKE_VS)!.slice(1).map(Number); expect(lo * ASH.high / LOOP).toBeGreaterThan(0.3); expect(hi * ASH.high / LOOP).toBeLessThan(1.6);
  });
  it('太遠的灰柱擺近並等比例縮小，看起來一樣大', () => {
    const at = (distance: number) => run({plume: {dir: [1, 0], distance}, middle: [-60, 0]}).gl.calls.find((c: Call) => c[1] === 'uO')!.slice(2), a = at(300), b = at(900);
    expect(a[3]).toBe(1); expect(b[0] + 60).toBeCloseTo(ASH.show, 3); expect(b[3]).toBeCloseTo(ASH.show / 900, 5);
  });
  it('每格不向顯示卡問任何事；畫完照 glState 還原', () => {
    const r = run({}), first = r.gl.calls.findIndex((c: Call) => c[0] === 'uniformMatrix4fv'), live = r.gl.calls.slice(first);
    expect(live.filter(([n]: Call) => /^(get(?!UniformLocation)|is|check|read)/.test(n))).toEqual([]);
    const last = (n: string) => live.findLast((c: Call) => c[0] === n)!.slice(1);
    expect(last('useProgram')).toEqual(['P']); expect(last('blendFuncSeparate')).toEqual(['A', 'B', 'C', 'D']); expect(last('depthMask')).toEqual([true]); expect(last('activeTexture')).toEqual([3]); expect(last('bindVertexArray')).toEqual(['V']);
    for (const [cap, on] of [['BLEND', false], ['DEPTH_TEST', true], ['CULL_FACE', true]]) expect(live.findLast((c: Call) => c[0].endsWith('able') && c[1] === cap)![0]).toBe(on ? 'enable' : 'disable');
  });
});

describe('真的 WebGL2（無頭 Chromium、SwiftShader）', () => {
  let site: any, browser: Browser, page: Page; const errors: string[] = [];
  beforeAll(async () => {
    const {chromium} = await import('playwright');
    [site, browser] = await Promise.all([serve(), chromium.launch(BROWSER)]);
    page = await browser.newPage({viewport: {width: 195, height: 422}});
    page.on('pageerror', e => errors.push(String(e))); page.on('console', m => { if ((m.type() === 'error' || m.type() === 'warning') && !/GL Driver Message .*ReadPixels/.test(m.text())) errors.push(m.text()); });
    await page.goto(`${site.page('ash')}?still=1&dpr=1`); await page.waitForFunction('window.lab?.ready');
  }, 60_000);
  afterAll(async () => { await browser?.close(); await site?.close(); });
  const lab = (o: object) => page.evaluate(x => (window as any).lab.probe(x), {time: 'day', u: 0.5, ...o}) as Promise<any>;

  it('著色器編得過、有畫東西、強度 0 逐像素不變、狀態還原', async () => {
    for (const o of [{view: 'near'}, {view: 'far', time: 'night'}, {view: 'near', level: 4}, {view: 'top'}]) {
      const r = await lab(o); expect(r.error).toBeNull(); expect(r.glError).toBe(0); expect(r.stateLeaks).toEqual([]); expect(r.changed).toBeGreaterThan(0.3);
      expect((await lab({...o, strength: 0})).changed).toBe(0);
    }
    expect(errors).toEqual([]);
  }, 60_000);
  it('灰柱先往上升，再被風拉到一側；艾音布羅克同一時刻天上沒有灰柱', async () => {
    const top = [[0.72, 0.2]], [low, high] = await Promise.all([0.01, 0.12].map(u => lab({view: 'near', u, at: top}))); // 灰柱頭的位置
    expect(low.at[0].diff).toBeLessThan(0.03); expect(high.at[0].diff).toBeGreaterThan(0.12);
    expect((await lab({view: 'far', u: 0.12})).draws).toBe(2); expect((await lab({view: 'only', u: 0.12})).draws).toBe(1); expect((await lab({view: 'only', u: 0.05})).changed).toBeLessThan(0.02);
  }, 60_000);
  it('地面慢慢變灰，事後褪回原樣', async () => {
    const at = [[0.06, 0.95]], gap = (c: number[]) => Math.max(...c) - Math.min(...c), [early, late, end] = await Promise.all([0.15, 0.86, 0.997].map(u => lab({view: 'near', u, at}))); // 草地
    expect(gap(early.at[0].rgb)).toBeGreaterThan(30); expect(gap(late.at[0].rgb)).toBeLessThan(gap(early.at[0].rgb) * 0.65); expect(end.at[0].diff).toBeLessThan(0.02);
  }, 60_000);
  it('畫面被重畫的量：最重的近看也不到一次', async () => {
    for (const view_ of ['far', 'near', 'top', 'close']) { const {overdraw} = await lab({view: view_, count: 1}); expect(overdraw, view_).toBeGreaterThan(0); expect(overdraw, view_).toBeLessThan(0.8); }
  }, 60_000);
});
