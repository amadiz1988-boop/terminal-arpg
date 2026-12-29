/* oxlint-disable typescript/no-explicit-any -- 受測的是純 JS 模組與假的 gl，沒有型別可用 */
// G8L-211 濃霧互動（odin-gfx-seafog-touch.mjs）：推開與合攏、站定才看得遠、傳送不留洞、24 人上限、巨人影子與表情光、沒給名單＝和海霧逐指令相同；著色器在真的 WebGL2（無頭 Chromium）編譯並讀回像素。
import {readFileSync} from 'node:fs';
import {afterAll, beforeAll, describe, expect, it} from 'vitest';
import type {Browser, Page} from 'playwright';
import * as touchModule from '../../ops/ro-stack/dashboard/odin-gfx-seafog-touch.mjs';
import * as fogModule from '../../ops/ro-stack/dashboard/odin-gfx-seafog.mjs';
import * as serveModule from '../../tools/weather-lab/serve.mjs';

const {FOG_TOUCH: T, createFogField, giantsAt, glowsAt, installFogTouch, touched}: any = touchModule;
const {FOG_FS, SHEET_FS, BEAM_FS, SEAFOG, installSeafog}: any = fogModule;
const {BROWSER, serve}: any = serveModule;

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
const state = () => ({program: 'P', blend: ['A', 'B', 'C', 'D'], depthMask: true, vao: 'V', unit: 3, tex2d: new Map([[12, 'T12'], [14, 'T14']]), on: {BLEND: false, DEPTH_TEST: true, CULL_FACE: true}});
const look = (eye: number[], at: number[]) => {
  const n = (v: number[]) => v.map(x => x / Math.hypot(...v)), c = (a: number[], b: number[]) => [a[1] * b[2] - a[2] * b[1], a[2] * b[0] - a[0] * b[2], a[0] * b[1] - a[1] * b[0]], d = (a: number[], b: number[]) => a[0] * b[0] + a[1] * b[1] + a[2] * b[2];
  const e = [eye[0], -eye[1], eye[2]], f = n([at[0] - eye[0], -at[1] + eye[1], at[2] - eye[2]]), r = n(c(f, [0, -1, 0])), u = c(r, f);
  return [r[0], u[0], -f[0], 0, r[1], u[1], -f[1], 0, r[2], u[2], -f[2], 0, -d(r, e), -d(u, e), d(f, e), 1];
};
const view = look([-60, 40, 0], [20, 0, 0]), away = look([-60, 4, 0], [-90, 200, 0]), proj = [2.6, 0, 0, 0, 0, 1.2, 0, 0, 0, 0, -1.002, -1, 0, 0, -2.002, 0];
const event = {pos: [0, 0], ground: 0, strength: 1, start: 0, end: 600000, wind: [-1, 0]}, beacon = {pos: [20, 24, 0]};
const base = {level: 1, view, proj, event, now: 300000, depth: {tex: 'DEPTH', width: 780, height: 1688}, night: 0, center: [0, 0], lamps: []};
const at = (x: number, z: number, id = 0, more = {}) => ({id, x, z, ...more});
const count = (gl: any, name: string, from = 0) => gl.calls.slice(from).filter(([n]: Call) => n === name).length;
const run = (f: any, from: number, to: number, who: (t: number) => any[]) => { for (let t = from; t <= to; t += 50) f.step(who(t), t); };
const N = T.size, SPAN = N * T.cell;

describe('推開與合攏', () => {
  it('身邊推開、外面不動；走過的地方四秒合攏，中間一路變淡不跳', () => {
    const f = createFogField(); run(f, 1000, 1100, () => [at(0, 0)]);
    expect(f.at(0, 0)).toBeGreaterThan(0.7); expect(f.at(T.body + 2, 0)).toBe(0);
    let was = 1; for (let t = 1150; t <= 1100 + T.close * 1000 + 500; t += 50) { f.step([at((t - 1100) / 100, 0)], t); const v = f.at(0, 0); if (t > 2000) { expect(v).toBeLessThanOrEqual(was + 1e-9); expect(was - v).toBeLessThan(0.05); } was = v; }
    expect(was).toBe(0);
  });
  it('手機慢、一次走好幾格也不斷開；傳送不會拖出一條；切到背景回來從頭開始', () => {
    const f = createFogField(); f.step([at(0, 0)], 1000); f.step([at(T.jump - 0.1, 0)], 1100); expect(f.at(3, 0)).toBeGreaterThan(0.5);
    const g = createFogField(); g.step([at(0, 0)], 1000); g.step([at(30, 0)], 1100); expect(g.at(15, 0)).toBe(0); expect(g.at(30, 0)).toBeGreaterThan(0.5);
    g.step([at(30, 0)], 1100 + 60000); expect(g.at(0, 0)).toBe(0); expect(g.open).toBe(0);
  });
  it('站定三秒才開始看得遠，開滿約 14 格；一走動就縮回去', () => {
    const f = createFogField(); run(f, 0, 2900, () => [at(0, 0)]); expect(f.open).toBe(0); expect(f.at(12, 0)).toBe(0);
    run(f, 2950, 7000, () => [at(0, 0)]); expect(f.open).toBe(1); expect(f.at(0, 0)).toBeLessThan(0.84); /* 站定也留薄霧：身邊頂多清掉八成 */ expect(f.at(12, 0)).toBeGreaterThan(0.35); expect(f.at(14, 0)).toBeGreaterThan(0.2); expect(f.at(22, 0)).toBe(0);
    run(f, 7050, 7050 + T.shut * 1000, t => [at((t - 7000) / 150, 0)]); expect(f.open).toBeLessThan(0.05);
  });
  it('別人站再久也只開自己身邊；一群人的圈連在一起；最多 24 人', () => {
    const f = createFogField(); run(f, 0, 9000, t => [at((t / 150) % 20, 0), at(0, 30, 1)]); expect(f.at(0, 30)).toBeGreaterThan(0.7); expect(f.at(0, 40)).toBe(0);
    const g = createFogField(); g.step([at(0, 0), at(7, 0, 1)], 0); expect(g.at(3, 0)).toBeGreaterThan(0.2);
    const h = createFogField(); h.step(Array.from({length: 40}, (_, i) => at(0, i ? -30 + (i % 24) * 0.1 : 0, i)).concat([at(30, 30, 99)]), 0); expect(h.at(30, 30)).toBe(0);
  });
  it('圖跟著主角走：繞回來的地方不會看到以前的洞（含負座標）', () => {
    for (const s of [1, -1]) {
      for (const [dx, dz] of [[1, 0], [0, 1]]) { const f = createFogField(); run(f, 0, 200, () => [at(0, 0)]); f.step([at(s * SPAN * 0.7 * dx, s * SPAN * 0.7 * dz)], 250); expect(f.at(s * (SPAN - 1) * dx, s * (SPAN - 1) * dz)).toBe(0); expect(f.at(s * SPAN * 0.7 * dx, s * SPAN * 0.7 * dz)).toBeGreaterThan(0.7); } // 小圖上 SPAN 和 0 是同一點
    }
  });
  it('同一段時間、同樣的人：每支手機算出一樣的圖；沒有亂數、沒有現在時間', () => {
    const [a, b] = [createFogField(), createFogField()]; for (const f of [a, b]) run(f, 5000, 9000, t => [at(t / 400, 0), at(5, 5, 1)]); expect([...a.data]).toEqual([...b.data]);
    expect(readFileSync(new URL('../../ops/ro-stack/dashboard/odin-gfx-seafog-touch.mjs', import.meta.url), 'utf8')).not.toMatch(/Math\.random|Date\.now|performance\.now|setInterval|setTimeout|requestAnimationFrame|fetch\(/);
  });
});

describe('燈塔影子與表情光', () => {
  const sweep = SEAFOG.sweep * 1000, near = (now: number, who = [at(0, 0)]) => giantsAt(event, now, beacon, who);
  it('光掃到才有、一圈兩次；影子朝離開燈塔的方向；太近、太遠、沒有霧都沒有', () => {
    let on = 0, runs = 0, was = false; for (let t = 0; t < sweep; t += 25) { const k = near(300000 + t).length > 0; if (k) on++; if (k && !was) runs++; was = k; }
    expect(runs).toBeGreaterThanOrEqual(2); expect(runs).toBeLessThanOrEqual(3); expect(on * 25 / sweep).toBeLessThan(0.2);
    const [g] = near(300000); expect(g.d[0]).toBeCloseTo(-1); expect(g.k).toBeGreaterThan(0.9);
    expect(near(300000, [at(19, 0)])).toEqual([]); expect(near(300000, [at(-60, 0)])).toEqual([]); expect(giantsAt({...event, strength: 0}, 300000, beacon, [at(0, 0)])).toEqual([]); expect(giantsAt(event, 300000, null, [at(0, 0)])).toEqual([]);
    expect(near(300000, Array.from({length: 24}, (_, i) => at(-i, 0, i)))).toHaveLength(T.giants);
  });
  it('遠處的人用表情才有光；自己、身邊、沒用表情的沒有；最多四團', () => {
    const who = (d: number, emote?: number) => [at(0, 0), at(-d, 0, 1, {emote})]; expect(glowsAt(event, 300000, who(20, 1))).toHaveLength(1); expect(glowsAt(event, 300000, who(4, 1))).toEqual([]); expect(glowsAt(event, 300000, who(20))).toEqual([]);
    expect(glowsAt(event, 300000, [at(0, 0, 0, {emote: 1})])).toEqual([]); expect(glowsAt(event, 300000, [at(0, 0), ...Array.from({length: 23}, (_, i) => at(-20, i, i + 1, {emote: 1}))])).toHaveLength(T.glows);
  });
});

describe('接在海霧上', () => {
  it('沒給名單：和原本的海霧逐個指令相同（只有著色器多一句）', () => {
    const a = fakeGl(), b = fakeGl(), o = {...base, night: 1, beacon, lamps: [{pos: [1, 4, 1], size: 5}]}; installSeafog({gl: a, glState: state()}).frame(o); installFogTouch({gl: b, glState: state()}).frame(o);
    const plain = (gl: any) => gl.calls.filter(([n, ...v]: Call) => n !== 'shaderSource' && !v.includes('uTouch')).map(String); const drop = (list: string[]) => list.filter(s => !s.startsWith('useProgram') && s !== 'uniform1i,uTouch,14'); expect(drop(plain(b))).toEqual(drop(plain(a)));
  });
  it('兩支霧的著色器都接得上；海霧改了寫法＝照原樣畫，不出錯', () => {
    for (const fs of [FOG_FS, SHEET_FS]) { expect(touched(fs)).toContain('uTouch'); expect(touched(fs).match(/float near_\(vec2 p\) \{/g)).toHaveLength(1); }
    expect(touched(BEAM_FS)).toBeNull(); expect(touched('void main() {}')).toBeNull();
  });
  it('沒有霧、看不到、還沒灌到主角、第 4 級、強度 0：不建圖、不送', () => {
    for (const o of [{event: null}, {event: {...event, strength: 0}}, {now: -1}, {level: 4}, {now: 3000}]) { const gl = fakeGl(); installFogTouch({gl, glState: state()}).frame({...base, people: [at(0, 0)], ...o}); expect(count(gl, 'texSubImage2D'), JSON.stringify(o)).toBe(0); expect(gl.calls.some((c: Call) => c.includes('R8')), JSON.stringify(o)).toBe(false); }
  });
  it('站著不動就不重送；走動每秒最多 20 次、一次 4 KB；多的繪製最多一次；狀態還原', () => {
    const gl = fakeGl(), s = state(), fx = installFogTouch({gl, glState: s}); fx.frame({...base, people: [at(0, 0)]}); expect(gl.calls.filter((c: Call) => c[0] === 'texImage2D' && c.includes('R8'))).toHaveLength(1);
    for (let i = 1; i <= 20; i++) fx.frame({...base, now: base.now + i * 16, people: [at(0, 0)]}); expect(count(gl, 'texSubImage2D')).toBeLessThanOrEqual(1);
    const from = gl.calls.length; for (let i = 0; i < 60; i++) fx.frame({...base, now: base.now + 1000 + i * 1000 / 60, people: [at(i / 10, 0)]}); const sent = gl.calls.slice(from).filter(([n]: Call) => n === 'texSubImage2D'); expect(sent.length).toBeGreaterThan(8); expect(sent.length).toBeLessThanOrEqual(21); expect(sent[0].at(-1)).toHaveLength(4096);
    const many = [at(0, 0), ...Array.from({length: 23}, (_, i) => at(-12 - i, i % 5, i + 1, {emote: 1}))], n = gl.calls.length, more = fx.frame({...base, night: 1, beacon, people: many}); expect(more).toBe(3); expect(fx.diagnostics()).toMatchObject({giants: T.giants, glows: T.glows}); expect(count(gl, 'drawArraysInstanced', n)).toBe(1);
    const last = gl.calls.slice(-2); expect(last).toEqual([['bindTexture', 'TEXTURE_2D', 'T14'], ['activeTexture', 3]]); expect(count(gl, 'getParameter') + count(gl, 'isEnabled')).toBe(0);
    const m = gl.calls.length; fx.frame({...base, view: away, night: 1, beacon, people: many}); expect(count(gl, 'drawArraysInstanced', m)).toBe(0);
  });
  it('WebGL 環境換新：重建一次；霧散了：洞清乾淨', () => {
    const gl = fakeGl(), fx = installFogTouch({gl, glState: state()}), o = {...base, people: [at(0, 0)]}; fx.frame(o); fx.lost(); fx.frame({...o, now: o.now + 100}); expect(gl.calls.filter((c: Call) => c[0] === 'texImage2D' && c.includes('R8'))).toHaveLength(2);
    fx.frame({...o, now: 600001}); expect(fx.field.data.some((v: number) => v > 0)).toBe(false);
  });
});

describe('真的畫出來（無頭 Chromium）', () => {
  let browser: Browser, site: any, page: Page; const errors: string[] = [];
  beforeAll(async () => {
    const {chromium} = await import('playwright'); site = await serve(); browser = await chromium.launch(BROWSER); page = await browser.newPage({viewport: {width: 195, height: 422}});
    page.on('pageerror', e => errors.push(String(e))); page.on('console', m => { if (m.type() === 'error') errors.push(m.text()); });
    await page.goto(`${site.page('seafog-touch')}?still=1&dpr=1`); await page.waitForFunction('window.lab?.ready', null, {timeout: 20000});
  }, 60_000);
  afterAll(async () => { await browser?.close(); await site?.close(); });
  const lab = (o: any) => page.evaluate(x => (window as any).lab.probe(x), {u: 0.5, warm: 9, n: 1, view: 'far', time: 'day', act: 'stand', level: 1, depth: true, ...o}) as Promise<any>;
  it('讀深度、不讀深度兩條路都沒錯、狀態不外漏；站定之後身邊的霧真的變薄', async () => {
    for (const depth of [true, false]) {
      const spot = [[0.5, 0.42], [0.95, 0.05]], off = await lab({depth, touch: false, at: spot}), on = await lab({depth, at: spot});
      expect(on.glError).toBe(0); expect(on.stateLeaks).toEqual([]); expect(on.error).toBeNull();
      expect(on.at[0].diff, `身邊 depth=${depth}`).toBeLessThan(off.at[0].diff * 0.6); expect(Math.abs(on.at[1].diff - off.at[1].diff), `遠處 depth=${depth}`).toBeLessThan(0.02);
    }
    const g = await lab({view: 'giant', time: 'night', act: 'light', ms: 7500}); expect(g.glError).toBe(0); expect(g.stateLeaks).toEqual([]); expect(g.draws).toBe(3); expect((await lab({view: 'giant', time: 'night', act: 'light', ms: 3700})).draws).toBe(2);
    expect(errors).toEqual([]);
  }, 60_000);
});
