/* oxlint-disable typescript/no-explicit-any -- 受測的是純 JS 模組與假的 gl，沒有型別可用 */
// G8L-211 沙塵暴互動：時刻表人人相同、最後 40 格 20 秒、坐下／背風／三人站得住、身體反應不鎖操作不抖、緩衝有上限；著色器在真的 WebGL2（無頭 Chromium）編譯並讀回像素。
import {afterAll, beforeAll, describe, expect, it} from 'vitest';
import type {Browser, Page} from 'playwright';
import * as actModule from '../../ops/ro-stack/dashboard/odin-weather-act.mjs';
import * as drawModule from '../../ops/ro-stack/dashboard/odin-gfx-weather-act.mjs';
import * as sandModule from '../../ops/ro-stack/dashboard/odin-weather-sandstorm.mjs';
import * as wallModule from '../../ops/ro-stack/dashboard/odin-gfx-dustwall.mjs';
import * as serveModule from '../../tools/weather-act/serve.mjs';

const {COAT, MOVES, PEOPLE, createCoat, createReactions, leeOf, shelterOf}: any = actModule;
const {JOB, JOB_TIERS, MOST, PIECES, installAct}: any = drawModule;
const {SAND, createSparks, gustAt, hitAt, omenOf, sandAfter, sandEvent, sandHint, sandJobs, sandTable, wallPoints}: any = sandModule;
const {dustWallAt}: any = wallModule;
const {BROWSER, serve}: any = serveModule;

const event = (o = {}) => ({id: 'c9-sandstorm', pos: [100, 80], wind: [3, 4], ground: 0, strength: 1, phases: {warn: 1e6, peak: 1.3e6, fade: 2.5e6, clear: 2.8e6}, ...o});
const at = (T: any, a: number, s = 0) => [T.pos[0] + T.dir[0] * a - T.dir[1] * s, T.pos[1] + T.dir[1] * a + T.dir[0] * s];
const person = (id: number, [x, z]: number[], o = {}) => ({id, x, z, ground: 0, ...o});

describe('牆衝過來', () => {
  it('最後 40 格 20 秒、最後 150 格 75 秒，到點那一刻牆腳就在事件地點', () => {
    const e = event(), {peak} = e.phases, front = (ms: number) => { const w = dustWallAt(sandEvent(e, ms), ms); return (w.pos[0] - 100) * 0.6 + (w.pos[1] - 80) * 0.8; };
    expect(front(peak)).toBeCloseTo(0, 3); expect(front(peak - 20000)).toBeCloseTo(-40, 3); expect(front(peak - 75000)).toBeCloseTo(-150, 3); expect(front(peak + 20000)).toBeCloseTo(40, 3);
  });
  it('一路往前、不倒退不跳；事件外沒有', () => {
    const e = event(); let before = -Infinity;
    for (let ms = e.phases.warn; ms < e.phases.clear; ms += 500) { const w = dustWallAt(sandEvent(e, ms), ms), a = w.pos[0] * 0.6 + w.pos[1] * 0.8; expect(a).toBeGreaterThanOrEqual(before); if (before > -Infinity) expect(a - before).toBeLessThan(1.2); before = a; }
    for (const ms of [e.phases.warn - 1, e.phases.clear, NaN]) expect(sandEvent(e, ms)).toBeNull();
  });
  it('預報期很短也排得出來（時刻一路遞增）', () => {
    const list = wallPoints({warn: 1000, peak: 21000, fade: 22000, clear: 23000}); for (let i = 1; i < list.length; i++) { expect(list[i][0]).toBeGreaterThan(list[i - 1][0]); expect(list[i][1]).toBeGreaterThan(list[i - 1][1]); }
  });
});

describe('時刻表', () => {
  it('同一個事件，誰來算都一樣；不同事件不同；2 KB 內', () => {
    expect(sandTable(event())).toEqual(sandTable(event())); expect(sandTable(event({id: 'other'})).gusts).not.toEqual(sandTable(event()).gusts);
    expect(JSON.stringify(sandTable(event())).length).toBeLessThan(2048);
  });
  it('每 10～15 秒一股、在最強那一段裡、有上限', () => {
    const T = sandTable(event()), gaps = T.gusts.slice(1).map((t: number, i: number) => t - T.gusts[i]);
    expect(Math.min(...gaps)).toBeGreaterThanOrEqual(10000); expect(Math.max(...gaps)).toBeLessThanOrEqual(15000); expect(T.peak + T.gusts.at(-1)).toBeLessThan(T.fade); expect(new Set(gaps).size).toBeGreaterThan(5);
    expect(sandTable(event({phases: {warn: 0, peak: 1e5, fade: 1e9, clear: 1.1e9}})).gusts.length).toBe(SAND.most);
  });
  it('上風的人先被打到；太前面、太後面的人不會被牆撞', () => {
    const T = sandTable(event()); expect(gustAt(T, 0, at(T, -14))).toBeCloseTo(gustAt(T, 0, at(T, 0)) - 1000, 3); expect(hitAt(T, at(T, 10))).toBeCloseTo(T.peak + 5000, 3); expect(hitAt(T, at(T, 60))).toBeNull(); expect(hitAt(T, at(T, -200))).toBeNull();
  });
  it('打到前 1.5 秒才有預兆；提示只給站不住的人', () => {
    const T = sandTable(event()), me = at(T, 0), g = gustAt(T, 2, me);
    expect(omenOf(T, me, T.peak - 1600)).toBeNull(); expect(omenOf(T, me, T.peak - 1400).what).toBe('wall'); expect(omenOf(T, me, g - 1000)).toEqual({what: 'gust', left: 1000}); expect(omenOf(T, me, g + 10)).toBeNull();
    expect(sandHint(T, me, g - 1000, null)).toContain('坐下'); expect(sandHint(T, me, g - 1000, 'sit')).toBeNull(); expect(sandHint(T, me, g + 3000, null)).toBeNull();
  });
  it('之後的環境：最強時燈亮、減弱期下一分鐘泥雨、最後都歸零', () => {
    const T = sandTable(event()); expect(sandAfter(T, T.peak - 60000)).toMatchObject({lamp: 0, rain: 0}); expect(sandAfter(T, T.peak + 30000).lamp).toBe(1); expect(sandAfter(T, T.fade + (T.clear - T.fade) * 0.35 + 30000).rain).toBeGreaterThan(0.3); expect(sandAfter(T, T.clear)).toMatchObject({lamp: 0, rain: 0});
  });
});

describe('站得住', () => {
  it('坐下、上風 4 格內有牆、三個人擠一起；下風的牆不算', () => {
    const dir = [1, 0], wall = (n: number) => (x: number) => x === n, me = person(1, [10.5, 5.5]);
    expect(leeOf(wall(6), [10.5, 5.5], dir)).toBe(true); expect(leeOf(wall(5), [10.5, 5.5], dir)).toBe(false); expect(leeOf(wall(12), [10.5, 5.5], dir)).toBe(false);
    expect(shelterOf(me, [me], dir)).toBeNull(); expect(shelterOf({...me, sitting: true}, [me], dir)).toBe('sit'); expect(shelterOf(me, [me], dir, wall(8))).toBe('lee');
    const b = person(2, [11.5, 5.5]), c = person(3, [10.5, 6.5]), far = person(4, [13.5, 5.5]); expect(shelterOf(me, [me, b, far], dir)).toBeNull(); expect(shelterOf(me, [me, b, c], dir)).toBe('crowd');
  });
});

describe('被推的反應', () => {
  const msg = (o = {}) => ({id: 7, key: 'a', kind: 'push', at: 1000, from: [0, 0], to: [1, 0], ...o});
  it('從原地滑到新位置；身體只斜一次再站回來，不抖', () => {
    for (const kind of ['push', 'knock']) {
      const R = createReactions(); expect(R.push(msg({kind}), 1000)).toBe(true); expect(R.pose(7, 1000).slide[0]).toBeCloseTo(-1); let slide = -1, turns = 0, up = true, lean = 0;
      for (let t = 0; t < MOVES[kind]; t += 10) { const p = R.pose(7, 1000 + t); expect(p.slide[0]).toBeGreaterThanOrEqual(slide); slide = p.slide[0]; expect(p.lean[0]).toBeGreaterThanOrEqual(0); if (up ? p.lean[0] < lean - 1e-9 : p.lean[0] > lean + 1e-9) { turns++; up = !up; } lean = p.lean[0]; }
      expect(turns).toBe(1); expect(slide).toBeGreaterThan(-0.01); expect(R.pose(7, 1000 + MOVES[kind])).toBeNull();
    }
  });
  it('玩家一走就停；同一筆不演第二次；晚到 3 秒以上不演；舊的不蓋新的', () => {
    const R = createReactions(); R.push(msg(), 1000); expect(R.moved(7)).toBe(true); expect(R.pose(7, 1100)).toBeNull(); expect(R.push(msg(), 1100)).toBe(false);
    expect(R.push(msg({key: 'late'}), 4100)).toBe(false); expect(R.push(msg({key: 'new', at: 5000}), 5000)).toBe(true); expect(R.push(msg({key: 'old', at: 4500}), 5000)).toBe(false); expect(R.push({id: 1, kind: 'jump'}, 5000)).toBe(false);
  });
  it('最多 24 筆，滿了丟最舊並留數字；減少動態時斜一半', () => {
    const R = createReactions(), calm = createReactions({calm: true}); for (let i = 0; i < 30; i++) R.push(msg({id: i, key: i}), 1000); expect(R.diagnostics()).toEqual({live: PEOPLE, lost: 6}); expect(R.pose(0, 1100)).toBeNull(); expect(R.pose(29, 1100)).not.toBeNull();
    calm.push(msg(), 1000); expect(calm.pose(7, 1200).lean[0]).toBeCloseTo(R.pose(29, 1200).lean[0] / 2);
  });
});

describe('身上的沙、靜電', () => {
  it('站在沙裡慢慢積；離開後走十格或搖頭抖掉；瞬移不算走', () => {
    const C = createCoat(); let now = 0; const run = (s: number, rate: number, x = 0, step = 0) => { let off: any[] = []; for (let i = 0; i < s; i++) { now += 1000; x += step; off = off.concat(C.step([person(1, [x, 0])], now, () => rate)); } return off; };
    run(1, 1); run(COAT.fullS / 2, 1); expect(C.amount(1)).toBeCloseTo(0.5, 1); expect(run(5, 1, 0, 1)).toEqual([]); expect(run(3, 0, 5, 1)).toEqual([]); expect(C.step([person(1, [90, 0])], now += 1000, () => 0)).toEqual([]); expect(run(10, 0, 90, 1).length).toBe(1); expect(C.amount(1)).toBe(0);
    run(20, 1); expect(C.step([person(1, [0, 0], {shake: true})], now += 1000, () => 1).length).toBe(1);
  });
  it('離開很久的人不留、人再多也有上限', () => {
    const C = createCoat(); for (let i = 0; i < 500; i++) C.step([person(i, [0, 0])], i, () => 1); expect(C.size()).toBeLessThanOrEqual(PEOPLE * 4 + 1); C.step([], 1e6, () => 0); expect(C.size()).toBe(0);
  });
  it('兩人靠近才跳、每人一場一次、至少隔 3 秒', () => {
    const T = sandTable(event()), S = createSparks(), crowd = [0, 1, 2, 3, 4, 5].map(i => person(i + 1, [100 + i, 80])), hits: any[] = []; let last: any = null;
    expect(createSparks().step(T, [person(1, [0, 0]), person(2, [2, 0])], T.peak + 9000, () => true)).toBeNull(); expect(createSparks().step(T, crowd, T.peak + 9000, () => false)).toBeNull();
    for (let ms = T.peak; ms < T.peak + 60000; ms += 100) { const s = S.step(T, crowd, ms, () => true); if (s && s !== last) { hits.push(s); last = s; } }
    expect(hits.length).toBeGreaterThan(0); expect(hits.length).toBeLessThanOrEqual(3); for (let i = 1; i < hits.length; i++) expect(hits[i].at - hits[i - 1].at).toBeGreaterThanOrEqual(3000); const ids = hits.flatMap(h => [h.a.id, h.b.id]); expect(new Set(ids).size).toBe(ids.length);
  });
});

// 假的 gl：每個呼叫都記下來；uniform 的位置＝名字
function fakeGl() {
  const calls: any[] = [];
  return new Proxy({calls} as any, {get(target: any, key: string) {
    if (key in target) return target[key]; if (/^[A-Z0-9_]+$/.test(key)) return key;
    return (...args: any[]) => { calls.push([key, ...args.map(a => (ArrayBuffer.isView(a) ? [...(a as any)] : a))]); return key === 'getUniformLocation' ? args[1] : key.startsWith('create') ? {kind: key} : key === 'getProgramParameter' || key === 'getShaderParameter' ? true : key === 'isEnabled' ? false : null; };
  }});
}
const view = [1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1, 0, 0, 0, -60, 1], proj = [2.6, 0, 0, 0, 0, 1.2, 0, 0, 0, 0, -1.002, -1, 0, 0, -2.002, 0];
const job = (o = {}) => ({kind: JOB.tail, x: 0, z: 0, ground: 0, dir: [1, 0], t: 0.5, size: 1, amount: 0.8, seed: 3, ...o});

describe('一次畫完、沒東西零動作', () => {
  it('沒有事、看不到、第 4 級：一個指令都不送', () => {
    const gl = fakeGl(), A = installAct({gl}); for (const jobs of [null, [], [job({amount: 0})], [job({x: 500})], [job({z: 80})], [job({t: 1.2})]]) expect(A.frame({jobs, now: 1, level: 1, view, proj})).toBe(0);
    expect(A.frame({jobs: [job()], now: 1, level: 4, view, proj})).toBe(0); expect(gl.calls).toEqual([]);
  });
  it('再多也只畫一次；超過這一級的上限丟後面的並留數字', () => {
    for (const [i, cap] of JOB_TIERS.slice(0, 3).entries()) { const gl = fakeGl(), A = installAct({gl}); expect(A.frame({jobs: Array.from({length: 100}, (_, k) => job({seed: k})), now: 1, level: i + 1, view, proj})).toBe(1); const draws = gl.calls.filter((c: any) => c[0].startsWith('draw')); expect(draws).toEqual([['drawArrays', 'TRIANGLES', 0, cap * PIECES * 6]]); expect(A.diagnostics()).toMatchObject({jobs: cap, dropped: 100 - cap}); }
    expect(MOST * 3 + 40).toBeLessThanOrEqual(256); // WebGL2 保證的頂點 uniform 格數
  });
  it('任何時候進場都一樣；24 個人、最強那一刻也在上限內；第一優先是抖沙與被推', () => {
    const e = event(), T = sandTable(e), people = Array.from({length: 24}, (_, i) => person(i + 1, at(T, (i % 6) * 2 - 5, Math.floor(i / 6) * 3 - 4))), now = Math.round(gustAt(T, 3, at(T, 0))), hero = {x: people[0].x, z: people[0].z, ground: 0}, o = {table: T, event: sandEvent(e, now), now, hero, people, lamps: [[100, 3, 80]]};
    expect(sandJobs(o)).toEqual(sandJobs({...o, table: sandTable(event()), event: sandEvent(event(), now)})); expect(sandJobs(o).length).toBeLessThanOrEqual(MOST);
    const R = createReactions(); R.push({id: 1, key: 1, kind: 'push', at: now, from: [0, 0], to: [1, 0]}, now); const jobs = sandJobs({...o, now: now + 100, reactions: R, shed: [{id: 1, x: 0, z: 0, ground: 0, at: now, amount: 1}]}); expect(jobs[0].kind).toBe(JOB.shed); expect(jobs[1].kind).toBe(JOB.skid);
    expect(sandJobs({...o, event: null, now: 5})).toEqual([]);
  });
  it('坐著的人沙從兩旁分開、站著的往後拖、牆後的人沒有', () => {
    const e = event(), T = sandTable(e), now = T.peak + 60000, one = (p: any, solid: any = null) => sandJobs({table: T, event: sandEvent(e, now), now, hero: p, people: [p], solid}).filter((j: any) => j.seed === p.id).map((j: any) => j.kind), p = person(4242, at(T, 0));
    expect(one(p)).toEqual([JOB.tail]); expect(one({...p, sitting: true})).toEqual([JOB.part]); expect(one(p, () => true)).toEqual([]);
  });
});

describe('真的 WebGL2', () => {
  let site: any, browser: Browser, page: Page; const probe = (o: any): Promise<any> => page.evaluate(x => (window as any).lab.probe(x), o);
  beforeAll(async () => { site = await serve(); browser = await (await import('playwright')).chromium.launch(BROWSER); page = await browser.newPage({viewport: {width: 195, height: 422}}); await page.goto(`${site.url}?still=1&dpr=1&ui=0`); await page.waitForFunction('window.lab?.ready', null, {timeout: 20000}); }, 60000);
  afterAll(async () => { await browser?.close(); await site?.close(); });
  it('著色器編得過、最強那一刻看得出來、沒有錯誤、只多一次繪製；重疊面積在上限內', async () => {
    for (const cam of ['top', 'level']) for (const at of ['near', 'peak']) { const r = await probe({at, cam, n: 24}); expect(r).toMatchObject({error: null, glError: 0}); expect(r.draws).toBeLessThanOrEqual(1); expect(r.overdraw).toBeLessThan(1.6); if (at === 'peak') { expect(r.draws).toBe(1); expect(r.changed).toBeGreaterThan(0.03); } }
  }, 60000);
  it('遠的時候、第 4 級：畫面逐像素不變', async () => { for (const o of [{at: 'far'}, {at: 'peak', level: 4}]) expect(await probe(o)).toMatchObject({draws: 0, changed: 0, overdraw: 0}); }, 60000);
});
