/* oxlint-disable typescript/no-explicit-any -- 受測的是純 JS 模組與假的 gl，沒有型別可用 */
// G8L-211 氣象四：海霧（odin-gfx-seafog.mjs、odin-gfx-weather-kit.mjs）。
// 強度 0 零動作、任一時間點可重算、由海往陸灌、由上往下散、看不到不畫、降級、不問顯示卡；著色器在真的 WebGL2（無頭 Chromium、SwiftShader）編譯並讀回像素。
import {afterAll, beforeAll, describe, expect, it} from 'vitest';
import type {Browser, Page} from 'playwright';
import * as fogModule from '../../ops/ro-stack/dashboard/odin-gfx-seafog.mjs';
import * as kitModule from '../../ops/ro-stack/dashboard/odin-gfx-weather-kit.mjs';
import * as serveModule from '../../tools/weather-lab/serve.mjs';

const {FOG_SIZE, SEAFOG_TIERS, installSeafog, seafogLook, seafogPhase, seafogTable, seafogVisibility}: any = fogModule;
const {LOOP, tierOf}: any = kitModule;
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
const view = look([-60, 40, 0], [20, 0, 0]), away = look([-60, 4, 0], [-90, 200, 0]), proj = [2.6, 0, 0, 0, 0, 1.2, 0, 0, 0, 0, -1.002, -1, 0, 0, -2.002, 0];
const event = (o = {}) => ({pos: [0, 0], ground: 0, strength: 1, start: 1000, end: 601000, wind: [-1, 0], ...o});
const depth = {tex: 'DEPTH', width: 780, height: 1688}, beacon = {pos: [30, 24, -20]}, lamps = Array.from({length: 9}, (_, i) => ({pos: [i, 4, 0], size: 5}));
const base = {level: 1, view, proj, depth, night: 1, beacon, lamps, center: [0, 0]};
const sent = (gl: any, from: number) => gl.calls.slice(from).filter(([n]: Call) => n.startsWith('uniform') || n.startsWith('draw'));

describe('強度 0／事件外／看不到：零動作', () => {
  it('不碰 gl，連著色器與霧圖都不建', () => {
    const gl = fakeGl(), fx = installSeafog({gl, glState: state()});
    for (const strength of [0, -1, NaN, undefined, null]) expect(fx.frame({...base, event: event({strength}), now: 300000})).toBe(0);
    for (const now of [0, 999, 601000, 1e12, NaN]) expect(fx.frame({...base, event: event(), now})).toBe(0);
    for (const o of [{event: null}, {event: event(), view: null}, {event: event(), level: 0}, {event: event(), level: undefined}]) expect(fx.frame({...base, now: 300000, ...o})).toBe(0);
    expect(gl.calls).toEqual([]);
    expect(seafogVisibility(null, 1, [0, 0])).toBeNull(); expect(seafogVisibility(event({strength: 0}), 300000, [0, 0])).toBeNull();
  });
  it('霧整片在畫面外（抬頭看天、霧在背後）就不畫', () => {
    const gl = fakeGl(), fx = installSeafog({gl, glState: state()});
    expect(fx.frame({...base, view: away, beacon: null, lamps: [], event: event({pos: [200, 0]}), now: 20000})).toBe(0);
    expect(gl.calls).toEqual([]);
    expect(fx.frame({...base, event: event(), now: 300000})).toBe(2);
  });
});

describe('任何時間點進場都算得出當下的樣子', () => {
  it('一路播到這一刻，和直接從這一刻開始，送給顯示卡的東西一模一樣', () => {
    for (const at of [40000, 181234, 333333, 500000, 590000]) {
      const a = fakeGl(), b = fakeGl(), fa = installSeafog({gl: a, glState: state()}), fb = installSeafog({gl: b, glState: state()});
      for (let t = 2000; t < at; t += 17321) fa.frame({...base, event: event(), now: t});
      const na = a.calls.length; fa.frame({...base, event: event(), now: at});
      fb.prepare(); const nb = b.calls.length; fb.frame({...base, event: event(), now: at});
      expect(sent(a, na).length).toBeGreaterThan(20); expect(sent(a, na)).toEqual(sent(b, nb));
    }
  });
  it('四個階段照順序、樣子連續；前緣從海上一路往陸地走，最後由上往下散', () => {
    expect([0.1, 0.5, 0.75, 0.95].map(seafogPhase)).toEqual(['灌入', '最濃', '由上往下散', '消散']);
    let last = seafogLook(1, 0.0005);
    for (let u = 0.0015; u < 1; u += 0.001) { const now = seafogLook(1, u); for (const k of Object.keys(now)) expect(Math.abs(now[k] - last[k]), `${k}@${u}`).toBeLessThan(k === 'front' ? 1.2 : 0.06); expect(now.front).toBeGreaterThanOrEqual(last.front); last = now; }
    expect(seafogLook(1, 0).front).toBeLessThan(-60); expect(seafogLook(1, 0.5).front).toBeGreaterThan(60); expect(seafogLook(1, 0.9999).alpha).toBeLessThan(0.01);
    const full = seafogLook(1, 0.5), late = seafogLook(1, 0.85); expect(full.top).toBe(1); expect(late.top).toBeLessThan(0.5); expect(late.holes).toBeGreaterThan(0.4); expect(late.front).toBe(full.front); // 往下縮，不是往海上退
  });
  it('能見度：霧裡低、前緣外沒有；岸邊先起霧', () => {
    const at = (x: number, t: number) => seafogVisibility(event(), t, [x, 0]); // 風往 -x 吹：+x 是海
    expect(at(0, 300000)).toBeLessThan(25); expect(at(-200, 300000)).toBeNull(); expect(at(60, 60000)).toBeGreaterThan(0); expect(at(-40, 60000)).toBeNull();
  });
  it('開很久（時鐘很大）數字仍小，循環繞回起點時不跳', () => {
    const gl = fakeGl(), fx = installSeafog({gl, glState: state()}), start = Date.UTC(2026, 11, 29), ev = event({start, end: start + 9 * 3600e3}); fx.prepare();
    const shot = (t: number) => { const n = gl.calls.length; fx.frame({...base, event: ev, now: t}); return sent(gl, n); };
    for (const [name, , ...v] of shot(start + 5 * 3600e3 + 123)) if (/^uniform[1-4]f$/.test(name)) for (const x of v) expect(Math.abs(x)).toBeLessThanOrEqual(LOOP);
    const wrap = start + LOOP * 1000 * 20, scroll = (s: Call[]) => s.find(c => c[1] === 'uS')!.slice(2), a = scroll(shot(wrap - 1)), b = scroll(shot(wrap + 1));
    a.forEach((x: number, i: number) => { const lap = i < 2 ? 1 : Math.PI * 2, d = Math.abs(x - b[i]) % lap; expect(Math.min(d, lap - d)).toBeLessThan(0.01); });
  });
});

describe('成本與降級', () => {
  const run = (o: object) => { const gl = fakeGl(), fx = installSeafog({gl, glState: state()}), n = fx.frame({...base, event: event(), now: 270000, ...o}); return {n, gl, d: fx.diagnostics(), draws: gl.calls.filter(([c]: Call) => c === 'drawArrays').map((c: Call) => c[3])}; };
  it('最多 2 次繪製；霧本體是一個三角形、每點讀圖 2 次；霧圖 0.4 MB 內、不下載', () => {
    const r = run({}); expect(r.n).toBe(2); expect(r.draws[0]).toBe(3); expect(r.d.reads).toBe(2); expect(run({night: 0}).n).toBe(1);
    const fs: string = fogModule.FOG_FS; expect((fs.match(/texture(Lod)?\(/g) ?? []).length).toBe(2); // 數著色器本身，不是只信自己報的
    expect(FOG_SIZE ** 2 * 4 * 4 / 3).toBeLessThan(0.4 * 1024 * 1024); expect(seafogTable().length).toBe(FOG_SIZE ** 2 * 4);
  });
  it('第 4 級、或沒有深度：改畫霧片，不碰深度貼圖；燈的光暈逐級變少', () => {
    for (const o of [{level: 4}, {depth: null}]) { const r = run({night: 0, ...o}); expect(r.draws).toEqual([18]); expect(r.d.reads).toBe(1); expect(r.gl.calls.some((c: Call) => c[0] === 'bindTexture' && c[2] === 'DEPTH')).toBe(false); }
    const v = [1, 2, 3, 4].map(level => run({level}).draws[1] ?? 0); for (let i = 1; i < 4; i++) expect(v[i]).toBeLessThan(v[i - 1]); expect(v[3]).toBe(0);
    expect([1, 2, 3, 4].map(l => tierOf(l, true))).toEqual([2, 2, 2, 3]); for (const x of [0, 5, NaN, undefined]) expect(tierOf(x, false)).toBe(-1); expect(SEAFOG_TIERS.length).toBe(4);
  });
  it('每格不向顯示卡問任何事；畫完照 glState 還原', () => {
    const r = run({}), first = r.gl.calls.findIndex((c: Call) => c[0] === 'uniformMatrix4fv'), live = r.gl.calls.slice(first);
    expect(live.filter(([n]: Call) => /^(get(?!UniformLocation)|is|check|read)/.test(n))).toEqual([]);
    const last = (n: string) => live.findLast((c: Call) => c[0] === n)!.slice(1);
    expect(last('useProgram')).toEqual(['P']); expect(last('blendFuncSeparate')).toEqual(['A', 'B', 'C', 'D']); expect(last('depthMask')).toEqual([true]); expect(last('activeTexture')).toEqual([3]); expect(last('bindVertexArray')).toEqual(['V']);
    expect(live.filter(([n]: Call) => n === 'bindTexture').slice(-2).map((c: Call) => c[2])).toEqual(['T12', null]);
    for (const [cap, on] of [['BLEND', false], ['DEPTH_TEST', true], ['CULL_FACE', true]]) expect(live.findLast((c: Call) => c[0].endsWith('able') && c[1] === cap)![0]).toBe(on ? 'enable' : 'disable');
  });
  it('沒給 glState 直接報錯，不偷偷改用問的', () => expect(() => installSeafog({gl: fakeGl()})).toThrow(/glState/));
});

describe('真的 WebGL2（無頭 Chromium、SwiftShader）', () => {
  let site: any, browser: Browser, page: Page; const errors: string[] = [];
  beforeAll(async () => {
    const {chromium} = await import('playwright');
    [site, browser] = await Promise.all([serve(), chromium.launch(BROWSER)]);
    page = await browser.newPage({viewport: {width: 195, height: 422}});
    page.on('pageerror', e => errors.push(String(e))); page.on('console', m => { if ((m.type() === 'error' || m.type() === 'warning') && !/GL Driver Message .*ReadPixels/.test(m.text())) errors.push(m.text()); });
    await page.goto(`${site.page('seafog')}?still=1&dpr=1`); await page.waitForFunction('window.lab?.ready');
  }, 60_000);
  afterAll(async () => { await browser?.close(); await site?.close(); });
  const lab = (o: object) => page.evaluate(x => (window as any).lab.probe(x), {time: 'day', u: 0.5, ...o}) as Promise<any>;

  it('著色器編得過、有畫東西、強度 0 逐像素不變、狀態還原', async () => {
    for (const o of [{view: 'top'}, {view: 'pier', time: 'night'}, {view: 'town', level: 4}, {view: 'town', depth: false}]) {
      const r = await lab(o); expect(r.error).toBeNull(); expect(r.glError).toBe(0); expect(r.stateLeaks).toEqual([]); expect(r.changed).toBeGreaterThan(0.3);
      expect((await lab({...o, strength: 0})).changed).toBe(0);
    }
    expect(errors).toEqual([]);
  }, 60_000);
  it('霧頂有高度上限：燈塔頂露出來、塔腳看不清；不是全畫面均勻的白', async () => {
    const r = await lab({view: 'light', at: [[0.94, 0.2], [0.8, 0.75]]}); // 紅塔頂、塔腳的石座
    expect(r.at[0].diff).toBeLessThan(0.02); expect(r.at[1].diff).toBeGreaterThan(0.04);
    expect((await lab({view: 'town'})).spread).toBeGreaterThan(0.06); expect((await lab({view: 'top'})).spread).toBeGreaterThan(0.03);
  }, 60_000);
  it('從海往陸地灌：先蓋住海面，後來才蓋到陸地；散掉之後恢復', async () => {
    const spots = [[0.2, 0.36], [0.5, 0.93]], [early, full, late] = await Promise.all([0.12, 0.5, 0.97].map(u => lab({view: 'town', u, at: spots}))); // 外海、近處的地面
    expect(early.at[0].diff).toBeGreaterThan(0.1); expect(early.at[1].diff).toBeLessThan(0.02); expect(full.at[1].diff).toBeGreaterThan(0.1); expect(late.at[1].diff).toBeLessThan(0.05);
  }, 60_000);
  it('畫面被重畫的量：霧本體剛好一次，加光錐也不到兩次', async () => {
    for (const view_ of ['pier', 'town', 'top', 'near', 'light']) for (const time of ['day', 'night']) { const {overdraw} = await lab({view: view_, time, count: 1}); expect(overdraw, `${view_} ${time}`).toBeGreaterThan(0.5); expect(overdraw, `${view_} ${time}`).toBeLessThan(time === 'day' ? 1.01 : 1.9); }
  }, 60_000);
});
