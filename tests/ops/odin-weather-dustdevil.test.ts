/* oxlint-disable typescript/no-explicit-any -- 受測的是純 JS 模組，沒有型別可用 */
// G8L-211 塵捲風互動：路線人人相同、只走走得過的地方、會走到人群裡、畫出來正好在路線上；轉一圈甩出來、坐下不動、三人散開再長回來。
import {afterAll, beforeAll, describe, expect, it} from 'vitest';
import type {Browser, Page} from 'playwright';
import * as actModule from '../../ops/ro-stack/dashboard/odin-weather-act.mjs';
import * as drawModule from '../../ops/ro-stack/dashboard/odin-gfx-weather-act.mjs';
import * as devilModule from '../../ops/ro-stack/dashboard/odin-weather-dustdevil.mjs';
import * as funnelModule from '../../ops/ro-stack/dashboard/odin-gfx-funnel.mjs';
import * as serveModule from '../../tools/weather-act/serve.mjs';

const {MOVES, createReactions}: any = actModule;
const {JOB, MOST}: any = drawModule;
const {DEVIL, crowdIn, devilAt, devilEvent, devilHint, devilJobs, devilTable, dustRate, gazeOf, reachOf}: any = devilModule;
const {funnelAt}: any = funnelModule;
const {BROWSER, serve}: any = serveModule;

const event = (o = {}) => ({id: 'c3-dustdevil', pos: [60, 40], wind: [1, 2], strength: 1, phases: {warn: 0, peak: 60000, fade: 660000, clear: 720000}, ...o});
const each = (T: any, f: (d: any, now: number) => void, step = 250) => { for (const d of T.list) for (let t = d.start; t < d.end; t += step) f(devilAt(T, t), t); };
const maze = (x: number, z: number) => !(x >= 63 && x <= 66 && z >= 30 && z <= 44) && !(x >= 50 && x <= 58 && z >= 44 && z <= 47); // 兩棟房子

describe('路線', () => {
  it('誰來算都一樣；不同事件不同；2 KB 內；3～5 個、每個 60～120 秒、不重疊、都在最強那一段', () => {
    for (let i = 0; i < 40; i++) {
      const e = event({id: `e${i}`}), T = devilTable(e, maze); expect(T).toEqual(devilTable(event({id: `e${i}`}), maze)); expect(JSON.stringify(T).length).toBeLessThan(2048); expect(T.list.length).toBeGreaterThanOrEqual(3); expect(T.list.length).toBeLessThanOrEqual(5);
      let end = e.phases.peak; for (const d of T.list) { expect(d.start).toBeGreaterThanOrEqual(end); expect(d.end - d.start).toBeGreaterThanOrEqual(59999); expect(d.end - d.start).toBeLessThanOrEqual(120001); end = d.end; } expect(end).toBeLessThanOrEqual(e.phases.fade);
    }
    expect(devilTable(event({id: 'x'}))).not.toEqual({...devilTable(event()), id: 'x'});
  });
  it('只走走得過的地方、不離開空地；走路追得上；會走到人群旁邊', () => {
    let near = 0;
    for (let i = 0; i < 80; i++) { const T = devilTable(event({id: `r${i}`}), maze); let last: any = null, close = Infinity;
      each(T, (d, now) => { expect(maze(Math.floor(d.pos[0]), Math.floor(d.pos[1]))).toBe(true); const r = Math.hypot(d.pos[0] - 60, d.pos[1] - 40); expect(r).toBeLessThan(DEVIL.roam + 1); close = Math.min(close, r); if (last && last.k === d.k && now - last.now === 250) expect(Math.hypot(d.pos[0] - last.pos[0], d.pos[1] - last.pos[1])).toBeLessThan(0.5); last = {...d, now}; }); if (close < 5) near++; }
    expect(near).toBe(80);
  });
  it('四面都不通也不會壞：留在原地；最強那段太短就少幾個或沒有', () => {
    each(devilTable(event(), () => false), d => expect(d.pos).toEqual([60, 40]), 5000); expect(devilTable(event({phases: {warn: 0, peak: 1000, fade: 80000, clear: 90000}})).list.length).toBe(1); const none = devilTable(event({phases: {warn: 0, peak: 1000, fade: 9000, clear: 10000}})); expect(none.list).toEqual([]); expect(devilAt(none, 5000)).toBeNull();
  });
  it('交給漏斗畫：漏斗自己的飄動扣掉之後，正好在路線上', () => {
    const T = devilTable(event(), maze); each(T, (d, now) => { const p = funnelAt(devilEvent(T, d, now), now).pos; expect(p[0]).toBeCloseTo(d.pos[0], 6); expect(p[1]).toBeCloseTo(d.pos[1], 6); }, 3000); expect(devilEvent(T, null, 5)).toBeNull();
  });
});

describe('碰到人', () => {
  const T = devilTable(event()), now = (T.list[0].start + T.list[0].end) / 2, d = devilAt(T, now), at = (x: number, o = {}) => ({id: 5, x: d.pos[0] + x, z: d.pos[1], ground: 0, ...o});
  it('中心轉、兩格內拉、再遠沒事；坐著的不動但會沾沙；剛冒出來與快散時不算', () => {
    expect(reachOf(d, [d.pos[0] + 0.5, d.pos[1]])).toBe('core'); expect(reachOf(d, [d.pos[0] + 1.5, d.pos[1]])).toBe('pull'); expect(reachOf(d, [d.pos[0] + 2.5, d.pos[1]])).toBeNull(); expect(reachOf(d, d.pos, true)).toBeNull(); expect(reachOf({...d, u: 0.03}, d.pos)).toBeNull(); expect(reachOf({...d, u: 0.95}, d.pos)).toBeNull();
    expect(dustRate(d, at(0, {sitting: true}))).toBeGreaterThan(1); expect(dustRate(d, at(4))).toBe(0); expect(dustRate(null, at(0))).toBe(0);
  });
  it('轉一圈再甩到新位置：轉完剛好一圈、一直往前轉、落地', () => {
    const R = createReactions(), calm = createReactions({calm: true}), m = {id: 5, key: 1, kind: 'spin', at: 0, from: [0, 0], to: [1, 0]}; R.push(m, 0); calm.push(m, 0); let turn = 0;
    for (let t = 0; t < MOVES.spin; t += 10) { const p = R.pose(5, t); expect(p.turn).toBeGreaterThanOrEqual(turn); turn = p.turn; expect(p.lift).toBeGreaterThanOrEqual(0); } expect(turn).toBe(1); expect(R.pose(5, 300).slide[0]).toBe(-1); expect(R.pose(5, MOVES.spin - 1).slide[0]).toBeCloseTo(0, 2); expect(R.pose(5, MOVES.spin - 1).lift).toBeCloseTo(0, 5); expect(calm.pose(5, 1200).turn).toBe(0.5);
  });
  it('三個人圍住：散掉、不見、過幾秒在路線上別的地方長回來', () => {
    expect(crowdIn(d, [at(0), at(1), at(-1.5), at(3)])).toBe(DEVIL.party); const s = [{k: d.k, at: now}], f = (t: number) => devilAt(T, now + t, s).strength;
    expect(f(-1)).toBe(1); expect(f(350)).toBeLessThan(1); expect(f(700)).toBe(0); expect(f(5600)).toBe(0); expect(f(7500)).toBeGreaterThan(0.2); expect(f(9000)).toBe(1); expect(devilAt(T, now + 700, [{k: d.k + 1, at: now}]).strength).toBe(1); expect(Math.hypot(...devilAt(T, now + 6000, s).pos.map((v: number, i: number) => v - d.pos[i]))).toBeGreaterThan(1.5);
  });
  it('居民轉頭看它、靠很近才遮臉；提示只給附近站著的人', () => {
    const g = gazeOf(d, at(-5)); expect(g.dir[0]).toBeCloseTo(1); expect(g.shy).toBe(false); expect(gazeOf(d, at(2)).shy).toBe(true); expect(gazeOf(d, at(12))).toBeNull(); expect(gazeOf(null, at(1))).toBeNull(); expect(devilHint(d, at(3))).toContain('坐下'); expect(devilHint(d, at(3, {sitting: true}))).toBeNull(); expect(devilHint(d, at(9))).toBeNull();
  });
  it('要畫的東西：沙往它那邊跑、走進去四周在轉、24 人也在上限內、沒有塵捲風就沒東西', () => {
    const people = Array.from({length: 24}, (_, i) => ({...at((i % 6) - 2.5), id: i + 1, z: d.pos[1] + Math.floor(i / 6) * 1.2 - 2})), hero = at(4), o = {devil: d, now, hero, people}, jobs = devilJobs(o); expect(jobs.length).toBeLessThanOrEqual(MOST);
    const mine = devilJobs({...o, people: [hero]}).find((j: any) => j.kind === JOB.inflow); expect(mine.dir[0]).toBeCloseTo(-1); const swirls = (h: any) => devilJobs({...o, hero: h, people: []}).filter((j: any) => j.kind === JOB.swirl && j.amount > 0.05).length; expect(swirls(at(0.3))).toBe(3); expect(swirls(at(6))).toBe(1);
    expect(devilJobs({...o, devil: null})).toEqual([]); expect(devilJobs({...o, devil: devilAt(T, now + 2000, [{k: d.k, at: now}])})).toEqual([]); expect(devilJobs({...o, devil: null, scatters: [{k: 0, at: now - 300, pos: d.pos}]}).length).toBe(6);
  });
});

describe('真的 WebGL2', () => {
  let site: any, browser: Browser, page: Page; const probe = (o: any): Promise<any> => page.evaluate(x => (window as any).lab.probe({kind: 'devil', ...x}), o);
  beforeAll(async () => { site = await serve(); browser = await (await import('playwright')).chromium.launch(BROWSER); page = await browser.newPage({viewport: {width: 195, height: 422}}); await page.goto(`${site.url}?still=1&dpr=1&ui=0&kind=devil`); await page.waitForFunction('window.lab?.ready', null, {timeout: 20000}); }, 60000);
  afterAll(async () => { await browser?.close(); await site?.close(); });
  it('走進去那一刻看得出來、只多一次繪製、沒有錯誤、重疊面積在上限內；第 4 級逐像素不變', async () => {
    for (const cam of ['top', 'level']) for (const at of ['near', 'peak']) { const r = await probe({at, cam, n: 24, ms: 300}); expect(r).toMatchObject({error: null, glError: 0, draws: 1}); expect(r.overdraw).toBeLessThan(1); if (at === 'peak') expect(r.changed).toBeGreaterThan(0.01); }
    expect(await probe({at: 'peak', level: 4})).toMatchObject({draws: 0, changed: 0});
  }, 60000);
});
