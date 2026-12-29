/* oxlint-disable typescript/no-explicit-any -- 受測的是純 JS 模組與假的 gl，沒有型別可用 */
// G8L-211 落灰互動（odin-gfx-ash-touch.mjs）：腳印留得久、踩出來的路、站久成灰人、抖掉、走開留人影、白天變黑與天先藍灰後褪、關著零動作；著色器在真的 WebGL2（無頭 Chromium）編譯並讀回像素。
import {readFileSync} from 'node:fs';
import {afterAll, beforeAll, describe, expect, it} from 'vitest';
import type {Browser, Page} from 'playwright';
import * as touchModule from '../../ops/ro-stack/dashboard/odin-gfx-ash-touch.mjs';
import * as ashModule from '../../ops/ro-stack/dashboard/odin-gfx-ash.mjs';
import * as printsModule from '../../ops/ro-stack/dashboard/odin-gfx-prints.mjs';
import * as serveModule from '../../tools/weather-lab/serve.mjs';

const {ASH_TOUCH: T, PRINT_SECONDS, ashBlack, ashScene, createAshField, installAshTouch}: any = touchModule;
const {ashAir}: any = ashModule;
const {createPrints, KIND}: any = printsModule;
const {BROWSER, serve}: any = serveModule;

type Call = [string, ...any[]];
function fakeGl() {
  const calls: Call[] = [];
  return new Proxy({calls}, {get(target: any, key: string) {
    if (key in target) return target[key];
    if (key === 'TEXTURE0') return 0;
    if (/^[A-Z0-9_]+$/.test(key)) return key;
    return (...args: any[]) => {
      calls.push([key, ...args.map(a => (ArrayBuffer.isView(a) ? [...(a as any)].slice(0, 400) : a))]);
      if (key === 'getUniformLocation') return args[1];
      if (key.startsWith('create')) return {kind: key};
      return key === 'getProgramParameter' || key === 'getShaderParameter' ? true : key === 'isEnabled' ? false : undefined;
    };
  }});
}
const state = () => ({program: 'P', blend: ['A', 'B', 'C', 'D'], depthMask: true, vao: 'V', unit: 3, tex2d: new Map([[12, 'T12']]), on: {BLEND: false, DEPTH_TEST: true, CULL_FACE: true}});
const event = {pos: [0, 0], ground: 0, strength: 1, start: 0, end: 300000, wind: [-1, 0]}, view = [1, 0, 0, 0, 0, 0.6, 0.8, 0, 0, -0.8, 0.6, 0, 0, 0, -60, 1], proj = [2.6, 0, 0, 0, 0, 1.2, 0, 0, 0, 0, -1.002, -1, 0, 0, -2.002, 0];
const at = (x: number, z: number, id = 0, more = {}) => ({id, x, z, ...more}), field = (h?: any) => { const p = createPrints(() => 0), stamps: any[] = [], raw = p.stamp; p.stamp = (...a: any[]) => { stamps.push(a); raw(...a); }; return Object.assign(createAshField(p, h), {stamps, prints: p}); };
const run = (f: any, from: number, to: number, who: (t: number) => any[], fall = 1, coat = 1) => { for (let t = from; t <= to; t += 50) f.step(who(t), t, fall, coat); };

describe('地上：腳印、踩出來的路、人影', () => {
  it('走 10 格留 8 個左右交替的腳印；站著不留；飛的不留；地還沒灰不留', () => {
    const f = field(); run(f, 0, 2000, t => [at(t / 200, 0)]); expect(f.stamps).toHaveLength(8); expect(f.stamps.map((s: any) => s[7])).toEqual([-1, 1, -1, 1, -1, 1, -1, 1]); expect(f.stamps.every((s: any) => s[0] === KIND.shoe && s[3] === 1)).toBe(true);
    const n = f.stamps.length; run(f, 2050, 4000, () => [at(10, 0)]); expect(f.stamps).toHaveLength(n);
    for (const [more, coat] of [[{fly: true}, 1], [{}, 0.02]] as any) { const g = field(); run(g, 0, 2000, t => [at(t / 200, 0, 0, more)], 1, coat); expect(g.stamps).toHaveLength(0); }
  });
  it('24 人一起走：只有主角和前 5 個蓋鞋印（不然表幾秒就滿），其他人照樣把路踩深', () => {
    const f = field(); run(f, 0, 2000, t => Array.from({length: 24}, (_, i) => at(t / 200, i * 4, i))); expect(new Set(f.stamps.map((s: any) => Math.round(s[2] / 4)))).toEqual(new Set([0, 1, 2, 3, 4, 5])); expect([...f.wear.values()].some((c: any) => c.z > 80)).toBe(true);
  });
  it('腳印留得比沙地久九倍：兩分鐘後還在（沙地 28 秒就沒了）', () => {
    const f = field(); run(f, 0, 1000, t => [at(t / 200, 0)]); const born = f.prints.clock; run(f, 1050, 121000, () => [at(5, 0)]); expect(f.prints.live().length).toBeGreaterThan(0); expect(f.prints.clock - born).toBeLessThan(28 * 0.55); expect(PRINT_SECONDS).toBe(252);
  });
  it('踩越多越深、有上限；沒再踩而灰還在下，慢慢蓋回去', () => {
    const deepest = (f: any) => Math.max(0, ...[...f.wear.values()].map((c: any) => c.k)), a = field(), b = field(); run(a, 0, 1500, t => [at(t / 150, 0)]); run(b, 0, 30000, t => [at(5 + 5 * Math.sin(t / 700), 0)]);
    expect(deepest(b)).toBeGreaterThan(deepest(a) * 2); expect(deepest(b)).toBeLessThanOrEqual(1); const was = deepest(b); run(b, 30050, 60000, () => [at(5, 0)]); expect(deepest(b)).toBeLessThan(was - 0.1); run(b, 60050, 60050 + T.heal * 1000, () => [at(5, 0)]); expect(b.wear.size).toBe(0);
    const c = field(); run(c, 0, 90000, t => [at(t / 100, 0)]); expect(c.wear.size).toBeLessThanOrEqual(T.wear * 3);
  });
  it('站很久再走開才留人影，就在站的地方；路過不留；離場、傳送也留；最多 24 個，久了被蓋掉', () => {
    const f = field(); run(f, 0, 5000, () => [at(3, 4)]); run(f, 5050, 6000, t => [at(3 + (t - 5000) / 200, 4)]); expect(f.marks).toHaveLength(0);
    const g = field(); run(g, 0, 40000, () => [at(3, 4)]); expect(g.marks).toHaveLength(0); run(g, 40050, 41000, t => [at(3 + (t - 40000) / 200, 4)]); expect(g.marks).toHaveLength(1); expect(g.marks[0]).toMatchObject({x: 3, z: 4}); expect(g.marks[0].k).toBeGreaterThan(0.6);
    run(g, 41050, 41050 + T.fill * 1000, t => [at(8 + (t % 2000) / 1000, 4)]); expect(g.marks).toHaveLength(0);
    const h = field(); run(h, 0, 40000, () => [at(0, 0), at(5, 5, 1), at(9, 9, 2)]); h.step([at(0, 0), at(60, 60, 2)], 40050, 1, 1); expect(h.marks.map((m: any) => m.x).sort()).toEqual([5, 9]);
  });
});

describe('身上：灰人與抖灰', () => {
  it('灰最大時站一分鐘積滿；走動慢慢掉光；灰小積得慢', () => {
    const f = field(); run(f, 0, T.cake * 500, () => [at(0, 0)]); expect(f.dust(0)).toBeCloseTo(0.5, 1); run(f, T.cake * 500 + 50, T.cake * 1000 + 100, () => [at(0, 0)]); expect(f.dust(0)).toBeCloseTo(1, 1);
    const end = T.cake * 1000 + 100; run(f, end, end + T.shed * 1000 + 500, t => [at((t - end) / 200, 0)]); expect(f.dust(0)).toBe(0); const g = field(); run(g, 0, 30000, () => [at(0, 0)], 0.3); expect(g.dust(0)).toBeLessThan(0.2);
  });
  it('搖頭：一次噴一團、灰歸零；一直搖不會一直噴；沒積灰的不噴；時間到就散', () => {
    const f = field(); run(f, 0, 40000, () => [at(0, 0)]); run(f, 40050, 40500, () => [at(0, 0, 0, {shake: true})]); expect(f.puffs).toHaveLength(1); expect(f.dust(0)).toBeLessThan(0.02);
    run(f, 40550, 42500, () => [at(0, 0)]); expect(f.puffs).toHaveLength(0); f.step([at(0, 0, 0, {shake: true})], 42600, 1, 1); expect(f.puffs).toHaveLength(0);
  });
  it('最多 24 人；時間倒退、灰全褪：清乾淨；切到背景回來地上的還在；沒有亂數與現在時間', () => {
    const f = field(); run(f, 0, 30000, () => Array.from({length: 30}, (_, i) => at(i, 0, i))); expect(f.dust(23)).toBeGreaterThan(0); expect(f.dust(24)).toBe(0);
    f.step([], 30050, 1, 1); const g = field(); run(g, 0, 40000, () => [at(3, 4)]); run(g, 40050, 41000, t => [at(3 + (t - 40000) / 200, 4)]); g.step([at(8, 4)], 71000, 1, 1); expect(g.marks).toHaveLength(1); g.step([at(8, 4)], 1000, 1, 1); expect(g.marks).toHaveLength(0);
    run(g, 1050, 3000, t => [at(8 + t / 200, 4)]); expect(g.wear.size).toBeGreaterThan(0); g.step([at(8, 4)], 3050, 0, 0); expect(g.wear.size).toBe(0);
    expect(readFileSync(new URL('../../ops/ro-stack/dashboard/odin-gfx-ash-touch.mjs', import.meta.url), 'utf8')).not.toMatch(/Math\.random|Date\.now|performance\.now|setInterval|setTimeout|requestAnimationFrame|fetch\(/);
  });
});

describe('天色', () => {
  const B = T.black, t0 = B.at * 300000;
  it('白天變黑：約 6 秒暗下來、暗一到兩分鐘、再亮回來；路燈跟著；弱的不會全黑', () => {
    expect(ashBlack(event, t0)).toBe(0); expect(ashBlack(event, t0 + 6000)).toBe(1); let dark = 0; for (let t = 0; t < 300000; t += 500) if (ashBlack(event, t) > 0.5) dark += 0.5; expect(dark).toBeGreaterThan(60); expect(dark).toBeLessThan(120);
    expect(ashBlack({...event, strength: 0.25}, t0 + 20000)).toBe(0); expect(ashBlack(null, 1)).toBe(0); expect(ashBlack({...event, end: 3600000}, B.at * 3600000 + 6000 + B.hold + B.out)).toBe(0);
    const before = ashScene(event, t0 - 1000), peak = ashScene(event, t0 + 20000); expect(before.lamps).toBe(0); expect(peak.lamps).toBe(1); expect(peak.exposure).toBeLessThan(before.exposure * 0.5);
  });
  it('停了之後天先藍、灰後褪：天全好的時候地上還是灰的；灰的量照火山灰原本的', () => {
    const a = ashScene(event, 0.79 * 300000); expect(a.amount).toBe(0); expect(a.exposure).toBe(1); expect(a.light.sun).toEqual([1, 1, 1]); expect(a.coat.amount).toBeGreaterThan(0.7);
    for (const u of [0.3, 0.5, 0.8, 0.9]) expect(ashScene(event, u * 300000).coat).toEqual(ashAir(event, u * 300000).coat); expect(ashScene({...event, strength: 0}, 150000)).toBeNull(); expect(ashScene(event, 150000, null, 1).exposure).toBeCloseTo(ashAir(event, 150000, null, 1).exposure);
    let was = ashScene(event, 30000).exposure; for (let t = 30500; t < 290000; t += 500) { const e = ashScene(event, t).exposure; expect(Math.abs(e - was)).toBeLessThan(0.12); was = e; }
  });
});

describe('裝上去', () => {
  const base = {level: 1, view, proj, event, now: 120000};
  it('沒有事件、強度 0、沒給名單、第 4 級：一個指令都不送', () => {
    for (const o of [{event: null}, {event: {...event, strength: 0}}, {people: undefined}, {people: []}, {level: 4}, {level: 0}, {now: -1}]) { const gl = fakeGl(), fx = installAshTouch({gl, glState: state()}), f = {...base, people: [at(0, 0)], ...o}; expect(fx.ground(f) + fx.frame(f), JSON.stringify(o)).toBe(0); expect(gl.calls).toEqual([]); }
  });
  it('地上最多兩次繪製、空中一次、沒有就不畫；第 3 級只剩腳印；狀態還原；霧散清乾淨', () => {
    const gl = fakeGl(), fx = installAshTouch({gl, glState: state()}), go = (t: number, more = {}) => { const o = {...base, now: t, people: [at((t - 120000) / 200, 0), at(5, 5, 1)], ...more}; return [fx.ground(o), fx.frame(o)]; };
    expect(go(120000)).toEqual([0, 0]); for (let t = 120050; t < 123000; t += 50) go(t); expect(go(123000)).toEqual([2, 0]); expect(go(123050, {level: 3})).toEqual([1, 0]);
    fx.field.puffs.push({x: 0, z: 0, h: 0, k: 1, t: 123000}); expect(go(123100)).toEqual([2, 1]); const tail = gl.calls.slice(-8).map((c: Call) => c[0]); expect(tail).toContain('blendFuncSeparate'); expect(gl.calls.filter((c: Call) => c[0] === 'blendFuncSeparate').at(-1)).toEqual(['blendFuncSeparate', 'A', 'B', 'C', 'D']); expect(gl.calls.filter((c: Call) => c[0] === 'useProgram').at(-1)).toEqual(['useProgram', 'P']);
    expect(gl.calls.filter((c: Call) => c[0] === 'getParameter')).toEqual([]); fx.ground({...base, now: 400000, people: [at(0, 0)]}); expect(fx.diagnostics()).toMatchObject({marks: 0, wear: 0}); fx.lost(); expect(go(123200)[0]).toBe(0);
  });
});

describe('真的畫出來（無頭 Chromium）', () => {
  let browser: Browser, site: any, page: Page; const errors: string[] = [];
  beforeAll(async () => {
    const {chromium} = await import('playwright'); site = await serve(); browser = await chromium.launch(BROWSER); page = await browser.newPage({viewport: {width: 195, height: 422}});
    page.on('pageerror', e => errors.push(String(e))); page.on('console', m => { if (m.type() === 'error') errors.push(m.text()); });
    await page.goto(`${site.page('ash-touch')}?still=1&dpr=1`); await page.waitForFunction('window.lab?.ready', null, {timeout: 20000});
  }, 60_000);
  afterAll(async () => { await browser?.close(); await site?.close(); });
  const lab = (o: any) => page.evaluate(x => (window as any).lab.probe(x), {u: 0.394, warm: 60, n: 1, view: 'near', time: 'day', act: 'leave', level: 1, depth: true, ...o}) as Promise<any>;
  it('沒錯、狀態不外漏；走開後站的地方變深；黑天比較暗、燈有亮；第 4 級和沒開一樣多', async () => {
    const on = await lab({}), off = await lab({touch: false}); for (const r of [on, off]) { expect(r.glError).toBe(0); expect(r.stateLeaks).toEqual([]); expect(r.error).toBeNull(); } expect(on.draws - off.draws).toBe(2);
    const day = await lab({view: 'roof', u: 0.41, act: 'walk', n: 12}), dark = await lab({view: 'roof', u: 0.55, act: 'walk', n: 12}); expect(dark.mean).toBeLessThan(day.mean * 0.4); expect(dark.spread).toBeGreaterThan(0.03); expect(dark.stateLeaks).toEqual([]);
    expect((await lab({level: 4})).draws).toBe((await lab({level: 4, touch: false})).draws); expect(errors).toEqual([]);
  }, 60_000);
});
