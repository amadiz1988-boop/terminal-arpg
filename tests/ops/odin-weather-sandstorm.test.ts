/* oxlint-disable typescript/no-explicit-any -- 受測的是純 JS 模組與假的 gl，沒有型別可用 */
// G8L-211 沙塵暴互動：沙幕和推人同一刻、坐下／背風／三人站得住、積沙抖沙、一次畫完有上限；塵捲風同一套。
import {describe, expect, it} from 'vitest';
import '../../scripts/lib/weather-all-on.mjs';
import * as actModule from '../../ops/ro-stack/dashboard/odin-weather-act.mjs';
import * as drawModule from '../../ops/ro-stack/dashboard/odin-gfx-weather-act.mjs';
import * as sandModule from '../../ops/ro-stack/dashboard/odin-weather-sandstorm.mjs';
import * as eventsModule from '../../ops/ro-stack/dashboard/odin-weather-events.mjs';
import * as forceModule from '../../ops/ro-stack/dashboard/odin-nature-force.mjs';
import * as stageModule from '../../ops/ro-stack/dashboard/odin-weather-stage.mjs';
import * as coatModule from '../../ops/ro-stack/dashboard/odin-gfx-bodysnow.mjs';
import * as devilModule from '../../ops/ro-stack/dashboard/odin-weather-dustdevil.mjs';

const {leeOf, shelterOf}: any = actModule;
const {JOB, JOB_TIERS, MOST, PIECES, installAct}: any = drawModule;
const {createSparks, gustBlown, gustThick, hitAt, omenOf, sandAfter, sandHint, sandJobs, sandTable}: any = sandModule;
const {eventsAt}: any = eventsModule, {natureOf}: any = forceModule, {placeOf, shaped}: any = stageModule, {createCoat}: any = coatModule, {devilJobs, dustRate}: any = devilModule;
const pick = (kind: string) => { for (let t = Date.UTC(2026, 11, 29); t < Date.UTC(2027, 2, 28); t += 600e3) for (const e of eventsAt(t, 0).current) if (e.kind === kind) return e; throw new Error(kind); };
const SANDSTORM = pick('sandstorm'), table = () => sandTable(SANDSTORM, placeOf(SANDSTORM)), eventAt = (now: number) => shaped(SANDSTORM, now, 0);

const at = (T: any, a: number, s = 0) => [T.pos[0] + T.dir[0] * a - T.dir[1] * s, T.pos[1] + T.dir[1] * a + T.dir[0] * s];
const person = (id: number, [x, z]: number[], o = {}) => ({id, x, z, ground: 0, ...o});

describe('時刻表', () => {
  it('沙幕掃過的時刻＝伺服器推人的時刻；打到那一刻最濃、兩股之間變淡、一路往前', () => {
    const T = table(), pushes = natureOf(SANDSTORM).force.filter((f: any) => f.cells === 1).map((f: any) => f.at); expect(T.gusts).toEqual(pushes); expect(T.gusts.length).toBeGreaterThan(5);
    for (const at of T.gusts.slice(0, 5)) { expect(gustThick(T, at)).toBeCloseTo(1, 5); expect(gustThick(T, at + 5000)).toBeCloseTo(0.3, 5); }
    for (let ms = T.peak, was = gustBlown(T, ms); ms < T.peak + 60000; ms += 33) { const n = gustBlown(T, ms + 33); expect(n - was).toBeGreaterThan(0.2); expect(n - was).toBeLessThan(1); was = n; }
  });
  it('牆碰到前後的人時刻不同；太前面、太後面的人不會被牆撞', () => {
    const T = table(); expect(hitAt(T, at(T, 10))).toBeCloseTo(T.peak + 5000, 3); expect(hitAt(T, at(T, 60))).toBeNull(); expect(hitAt(T, at(T, -200))).toBeNull();
  });
  it('打到前 1.5 秒才有預兆；提示只給站不住的人', () => {
    const T = table(), me = at(T, 0), g = T.gusts[2];
    expect(omenOf(T, me, T.peak - 1600)).toBeNull(); expect(omenOf(T, me, T.peak - 1400).what).toBe('wall'); expect(omenOf(T, me, g - 1000)).toEqual({what: 'gust', left: 1000}); expect(omenOf(T, me, g + 10)).toBeNull();
    expect(sandHint(T, me, g - 1000, null)).toContain('坐下'); expect(sandHint(T, me, g - 1000, 'sit')).toBeNull(); expect(sandHint(T, me, g + 3000, null)).toBeNull();
  });
  it('之後的環境：最強時燈亮、減弱期下一分鐘泥雨、最後都歸零', () => {
    const T = table(); expect(sandAfter(T, T.peak - 60000)).toMatchObject({lamp: 0, rain: 0}); expect(sandAfter(T, T.peak + 30000).lamp).toBe(1); expect(sandAfter(T, T.fade + (T.clear - T.fade) * 0.35 + 30000).rain).toBeGreaterThan(0.3); expect(sandAfter(T, T.clear)).toMatchObject({lamp: 0, rain: 0});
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

describe('身上的沙、靜電', () => {
  it('沙和雪同一份：離開後站著慢慢掉、走路抖掉並揚起一團；塵捲風經過幾秒就沾到', () => {
    const C = createCoat(), me: any = {id: 1, x: 0, z: 0, mine: true}; let now = 0, puffs = 0; const run = (s: number, kind: string | null, step = 0, level: any = 1) => { for (let i = 0; i < s * 4; i++) { me.x += step / 4; puffs += C.step(now += 250, [me], kind, level).length; } };
    run(41, 'dust'); expect(C.of(1).on).toBeCloseTo(1, 1); expect(puffs).toBe(0); run(5, null); expect(C.of(1).on).toBeGreaterThan(0.9); run(9, null, 1); expect(C.of(1)?.on ?? 0).toBe(0); expect(puffs).toBeGreaterThanOrEqual(2);
    const D = createCoat(), d = {u: 0.5, pos: [0.5, 0.5], strength: 1}; for (let t = 0; t <= 4000; t += 250) D.step(t, [{id: 2, x: 0, z: 0, mine: true}, {id: 3, x: 9, z: 0, mine: true}], 'dust', (q: any) => dustRate(d, {x: q.x + 0.5, z: q.z + 0.5})); expect(D.of(2).on).toBeGreaterThan(0.6); expect(D.of(3).on).toBe(0);
  });
  it('塵捲風：腳邊的沙往它跑、走進去四周在轉；推人的路線就是畫的那一條', () => {
    const d = {u: 0.5, pos: [50, 50], strength: 1, ground: 0}, hero = person(5, [54, 50]), kinds = (h: any) => devilJobs({devil: d, now: 0, hero: h, people: [h]}).map((j: any) => j.kind); expect(kinds(hero)).toEqual([JOB.swirl, JOB.inflow]); expect(kinds(person(5, [50.3, 50])).filter((k: any) => k === JOB.swirl).length).toBe(3); expect(devilJobs({devil: null, now: 0, hero, people: [hero]})).toEqual([]);
    const e = pick('dustdevil'), F = natureOf(e).force, pull = F.find((f: any) => f.act === 'pull'); expect(Math.max(...pull.path.map((p: any) => p[3]))).toBeLessThanOrEqual(2); expect(F.length).toBeLessThanOrEqual(96); expect(F.filter((f: any) => f.act === 'gust').every((f: any) => f.r === 1 && Number.isInteger(f.x) && f.safe.includes('sit'))).toBe(true);
  });
  it('兩人靠近才跳、每人一場一次、至少隔 3 秒', () => {
    const T = table(), S = createSparks(), crowd = [0, 1, 2, 3, 4, 5].map(i => person(i + 1, [100 + i, 80])), hits: any[] = []; let last: any = null;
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
  it('24 個人、最強那一刻也在上限內；第一優先是抖沙；牆還沒到就沒東西', () => {
    const T = table(), people = Array.from({length: 24}, (_, i) => person(i + 1, at(T, (i % 6) * 2 - 5, Math.floor(i / 6) * 3 - 4))), now = T.gusts[3], hero = {x: people[0].x, z: people[0].z, ground: 0}, o = {table: T, event: eventAt(now), now, hero, people, lamps: [[100, 3, 80]]};
    expect(sandJobs(o)).toEqual(sandJobs({...o, table: table()})); expect(sandJobs(o).length).toBeGreaterThan(10); expect(sandJobs(o).length).toBeLessThanOrEqual(MOST);
    expect(sandJobs({...o, shed: [{id: 1, x: 0, z: 0, ground: 0, at: now, amount: 1}]})[0].kind).toBe(JOB.shed); expect(sandJobs({...o, event: null, now: 5})).toEqual([]);
  });
  it('坐著的人沙從兩旁分開、站著的往後拖、牆後的人沒有', () => {
    const T = table(), now = T.peak + 60000, one = (p: any, solid: any = null) => sandJobs({table: T, event: eventAt(now), now, hero: p, people: [p], solid}).filter((j: any) => j.seed === p.id).map((j: any) => j.kind), p = person(4242, at(T, 0));
    expect(one(p)).toEqual([JOB.tail]); expect(one({...p, sitting: true})).toEqual([JOB.part]); expect(one(p, () => true)).toEqual([]);
  });
});
