// G8L-211 雷暴互動（docs/cloud/weather-interact-build.md）：打雷的時刻表、火花、震退、先光後聲。期望值來自工作單與設計，不是照程式抄的。
// 最後一組：把規則一條一條改壞（只在暫存資料夾），同一套檢查一定要變紅。畫面在 test-g211-weather-storm-browser.mjs。
import assert from 'node:assert/strict';
import { copyFileSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import test from 'node:test';
import { fileURLToPath, pathToFileURL } from 'node:url';
import * as storm from '../ops/ro-stack/dashboard/odin-weather-storm.mjs';

const DASH = fileURLToPath(new URL('../ops/ro-stack/dashboard/', import.meta.url)), MIN = 60e3, T0 = 1.8e12;
const make = (n, peak = 15) => ({ id: `w${n}-0`, kind: 'thunder', map: 'geffen', view: { x: 120, y: 65 }, phases: { announce: T0 - 60 * MIN, warn: T0 - 15 * MIN, peak: T0, fade: T0 + peak * MIN, clear: T0 + (peak + 8) * MIN } });
const EVENTS = Array.from({ length: 60 }, (_, n) => make(n, 10 + n % 11)), apart = (a, b) => Math.max(Math.abs(a.x - b.x), Math.abs(a.y - b.y)), wall = (x, y) => x > 124 || y % 9 === 0;

const CHECKS = {
  gap({ S }) { for (const e of EVENTS) { const list = S.strikesOf(e); for (let i = 1; i < list.length; i++) assert.ok(list[i].at - list[i - 1].at >= 3000, `${list[i].id} 只隔 ${list[i].at - list[i - 1].at}`); } }, // 強閃光至少隔 3 秒
  near({ S }) { // 高峰才打在附近；雷劫以外零星的隔 20 秒以上；觀賞點 15 格內
    for (const e of EVENTS) { const all = S.strikesOf(e).filter(s => s.kind === 'near'), hits = all.filter(s => !s.id.includes(':t')), minutes = (e.phases.fade - e.phases.peak) / MIN; assert.ok(all.length >= minutes * 3 && all.length <= minutes * 6, `${minutes} 分鐘 ${all.length} 次`); assert.ok(all.every(s => s.at >= e.phases.peak + 3000 && s.at < e.phases.fade && apart(s, e.view) <= 15));
      hits.forEach((s, i) => { if (i) assert.ok(s.at - hits[i - 1].at >= 20e3, `隔 ${s.at - hits[i - 1].at}`); }); }
  },
  rounds({ S }) { // 雷劫：高峰裡兩分鐘上下一場；聚雲 → 五到七道，越來越近、越來越粗 → 安靜 → 天雷柱；全部排進時刻表
    for (const e of EVENTS) {
      const R = S.roundsOf(e), list = S.strikesOf(e), minutes = (e.phases.fade - e.phases.peak) / MIN; assert.ok(R.length >= Math.floor(minutes / 2.8) && R.length <= minutes / 1.8 + 1, `${minutes} 分鐘 ${R.length} 場`);
      R.forEach((r, i) => {
        assert.ok(r.from >= e.phases.peak && r.to <= e.phases.fade && r.to - r.from < 60e3); if (i) assert.ok(r.from - R[i - 1].to >= 60e3, '兩場之間要喘口氣'); const end = r.hits.at(-1), small = r.hits.slice(0, -1); assert.ok(small.length >= 4 && small.length <= 7); assert.ok(end.last && end.at === r.last && end.x === r.x && end.y === r.y && small.every(s => !s.last));
        assert.ok(small[0].at - r.from >= 10e3, '先聚雲'); assert.ok(end.at - small.at(-1).at >= 5500, '最後一道之前要安靜'); assert.ok(r.hits.every((s, k) => !k || s.power > r.hits[k - 1].power), '一道比一道粗'); assert.ok(Math.hypot(small[0].x - r.x, small[0].y - r.y) > Math.hypot(small.at(-1).x - r.x, small.at(-1).y - r.y), '一道比一道近');
        for (const s of r.hits) assert.ok(list.some(q => q.id === s.id && q.at === s.at), `${s.id} 沒排進去`); assert.ok(!list.some(s => s.kind === 'near' && !s.id.includes(':t') && s.at > r.from && s.at < r.to), '雷劫中間不插別的');
      });
    }
  },
  stages({ S }) { // 雲慢慢聚、慢慢散，不跳；最後一道前最安靜；打完雲破開
    const R = S.roundsOf(EVENTS[4]), r = R[0], at = ms => S.tribAt(R, ms); assert.equal(at(r.from - 1), null); assert.equal(at(r.to), null); assert.equal(at(r.from).charge, 0); assert.equal(at(r.hits[0].at).charge, 1); assert.equal(at(r.hits[0].at).open, 0); assert.ok(at(r.last - 100).hush > 0.95 && at(r.last - 5500).hush === 0 && at(r.last + 1).hush === 0); assert.ok(at(r.last + 4000).open === 1 && at(r.to - 50).charge < 0.01);
    let was = at(r.from); for (let t = r.from; t < r.to; t += 16) { const g = at(t); assert.ok(Math.abs(g.charge - was.charge) < 0.02 && Math.abs(g.open - was.open) < 0.02 && g.heat >= was.heat, '不跳'); was = g; }
    const s = r.hits.at(-1), k = (d, t, calm) => S.shakeAt(s, s.x + d, s.y, s.at + t, calm); assert.ok(k(0, 50) > S.shakeAt(r.hits[0], r.hits[0].x, r.hits[0].y, r.hits[0].at + 50)); assert.equal(k(0, 50, true), k(0, 50) / 2); assert.equal(k(0, 1700), 0); assert.equal(k(40, 50), 0);
  },
  open({ S }) { for (const e of EVENTS) for (const s of S.strikesOf(e, { open: (x, y) => !wall(x, y) })) if (s.kind === 'near') for (const dx of [-1, 0, 1]) for (const dy of [-1, 0, 1]) assert.ok(!wall(s.x + dx, s.y + dy), '不打在牆上'); },
  mix({ S }) { const all = EVENTS.flatMap(e => S.strikesOf(e)), cloud = all.filter(s => s.kind === 'cloud').length / all.length; assert.ok(cloud > 0.6 && cloud < 0.8, `弱閃 ${cloud}`); }, // 三分之二是弱閃
  closer({ S }) { // 越接近高峰，遠處的雷離得越近（閃光和雷聲越隔越短）
    const far = (from, to) => { const d = EVENTS.flatMap(e => S.strikesOf(e).filter(s => s.kind !== 'near' && s.at >= e.phases.warn + from * MIN && s.at < e.phases.warn + to * MIN).map(s => S.thunderOf(s, e.view.x, e.view.y).delay)); return d.reduce((a, b) => a + b, 0) / d.length; };
    assert.ok(far(0, 5) > far(10, 15) + 700, `${far(0, 5)} → ${far(10, 15)}`);
  },
  same({ S }) { for (const e of EVENTS.slice(0, 9)) assert.deepEqual(S.strikesOf(structuredClone(e)), S.strikesOf(e)); const twin = { ...EVENTS[0], id: 'another-event' }; assert.notDeepEqual(S.roundsOf(twin).map(r => [r.from, r.x, r.y]), S.roundsOf(EVENTS[0]).map(r => [r.from, r.x, r.y]), '時間地點都一樣，換一場事件雷劫就要不同'); assert.notDeepEqual(S.tableOf(EVENTS[0], S.strikesOf(EVENTS[0])).hits, S.tableOf(EVENTS[11], S.strikesOf(EVENTS[11])).hits); },
  table({ S }) { for (const e of EVENTS) { const list = S.strikesOf(e), t = JSON.parse(JSON.stringify(S.tableOf(e, list))); assert.ok(JSON.stringify(t).length < 2048); assert.deepEqual(t.hits.map(([ms, x, y, last]) => [t.from + ms, x, y, last]), list.filter(s => s.kind === 'near').map(s => [s.at, s.x, s.y, s.last ? 1 : 0])); } },
  hit({ S }) { // 2 格內震退 3 格＋跌倒 1.5 秒；3～4 格推 1 格；5 格外沒事；遠處的雷不推人
    const s = { kind: 'near', at: T0, x: 50, y: 50, seed: 7 }, at = (x, y) => S.hitOf(s, x, y); assert.deepEqual(at(52, 50), { push: 3, fall: 1500, away: [1, 0] }); assert.deepEqual(at(50, 46), { push: 1, fall: 0, away: [0, -1] }); assert.deepEqual(at(52, 53)?.push, 1); assert.equal(at(55, 50), null);
    const on = at(50, 50); assert.equal(on.push, 3); assert.notDeepEqual(on.away, [0, 0], '站在正中央也要有方向'); assert.equal(S.hitOf({ ...s, kind: 'far' }, 50, 50), null); assert.equal(S.STORM.rest, 30e3); const big = d => S.hitOf({ ...s, last: true }, 50 + d, 50); assert.deepEqual([big(3).push, big(3).fall, big(6).push, big(6).fall, big(7)], [3, 1500, 1, 0, null], '天雷柱範圍大一點，推的力道一樣');
  },
  omen({ S }) { // 打下來前 3 秒才有火花；往外跑會變弱，跑開 5 格以上幾乎沒有；打完就沒了
    const s = { kind: 'near', at: T0, x: 50, y: 50, omen: 3000 }, o = (d, left) => S.omenAt(s, 50 + d, 50, T0 - left); assert.equal(o(0, 3100), 0); assert.ok(o(0, 2900) > 0.2); assert.ok(o(0, 200) > o(0, 2500)); for (let d = 1; d < 6; d++) assert.ok(o(d + 1, 500) < o(d, 500), `${d} 格`);
    assert.ok(o(5, 200) < 0.25 && o(6, 200) === 0); assert.equal(o(0, 0), 0); assert.equal(S.omenAt({ ...s, kind: 'far' }, 50, 50, T0 - 500), 0);
  },
  flash({ S }) { // 單閃：只亮一次、不超過原廠的六成；減少動態減半；雲裡的最弱
    for (const kind of ['near', 'far', 'cloud', 'last']) { const s = kind === 'last' ? { kind: 'near', last: true, at: T0 } : { kind, at: T0 }; let rises = 0, was = 0, up = false, top = 0; for (let t = -50; t < 2600; t += 5) { const v = S.flashOf(s, T0 + t); if (v > was && !up) { rises++; up = true; } if (v < was) up = false; was = v; top = Math.max(top, v); assert.equal(S.flashOf(s, T0 + t, true), v / 2); } assert.equal(rises, 1); assert.equal(was, 0); assert.ok(top <= 0.6 && top > 0.1); }
    assert.ok(S.STORM.flash.cloud < S.STORM.flash.far && S.STORM.flash.cloud < S.STORM.flash.near);
  },
  sound({ S }) { const s = { kind: 'near', at: T0, x: 0, y: 0 }; assert.equal(S.thunderOf(s, 20, 0).delay, 700); assert.ok(S.thunderOf(s, 0, 0).delay >= 50, '先光後聲'); assert.equal(S.thunderOf(s, 500, 0).delay, 4000); },
  flinch({ S }) { const s = { kind: 'near', at: T0, x: 0, y: 0 }; assert.ok(S.flinchOf(s, 5, 5, T0 + 200) > 0.9); assert.equal(S.flinchOf(s, 5, 5, T0 + 1000), 0); assert.equal(S.flinchOf(s, 20, 0, T0 + 200), 0); assert.equal(S.flinchOf(s, 5, 5, T0 - 1), 0); },
  wind({ S }) { const e = EVENTS[3], a = m => S.outflowOf(e, e.phases.peak + m * 1000); assert.deepEqual(a(-41), { turn: 0, gust: 0 }); assert.ok(Math.abs(a(-30).turn) > 1.5 && a(-25).gust > 0.9, '雷要來之前風先轉向'); assert.equal(S.outflowOf(e, e.phases.clear).gust, 0); let was = a(-41).turn; for (let t = -41; t < 900; t += 0.1) { const v = a(t).turn; assert.ok(Math.abs(v - was) < 0.08, '不跳'); was = v; } },
  moment({ S }) { const e = EVENTS[5], list = S.strikesOf(e), i = list.findIndex(s => s.kind === 'near' && !s.last), s = list[i]; assert.equal(S.momentOf(list, s.at + 100).flash, s); assert.equal(S.momentOf(list, s.at + 600).flash, null); assert.equal(S.momentOf(list, s.at - 100).omen, s); assert.equal(S.momentOf(list, s.at - 3500).omen, null); assert.equal(S.momentOf([], T0).flash, null); assert.equal(S.momentOf(list, T0 + 9e9).omen, null); },
  bolt({ S }) { // 主線從地面（正好在落點）一路接到頂；小岔細、少；同一個編號同一條
    for (let seed = 1; seed < 40; seed++) { const list = S.boltOf(seed, 40); assert.deepEqual(list, S.boltOf(seed, 40)); assert.deepEqual(list[0].slice(0, 3), [0, 0, 0]); let k = 1; while (k < list.length && list[k].slice(0, 3).every((v, j) => v === list[k - 1][3 + j])) k++; assert.ok(Math.abs(list[k - 1][4] - 40) < 1e-6, '接到頂'); assert.ok(list.length <= 128, '畫的那邊最多 128 段'); assert.ok(list.slice(k).every(s => s[6] < 0.5) && list.length - k < k / 2); } assert.ok(S.heightOf({ kind: 'far', x: 100, y: 0 }, 0, 0) > 80 && S.heightOf({ kind: 'near', x: 0, y: 0 }, 0, 0) >= 25);
  },
};
for (const [name, check] of Object.entries(CHECKS)) test(name, () => check({ S: storm }));

test('改壞任何一條都會變紅', async () => {
  const src = readFileSync(join(DASH, 'odin-weather-storm.mjs'), 'utf8'), dir = mkdtempSync(join(tmpdir(), 'storm-')); copyFileSync(join(DASH, 'odin-gfx-sky.mjs'), join(dir, 'odin-gfx-sky.mjs'));
  const BREAK = [
    ['gap', 'gap: 3200', 'gap: 900'], ['near', 'near: Object.freeze([20e3, 40e3])', 'near: Object.freeze([9e3, 40e3])'], ['rounds', 'hush: 6000', 'hush: 3500'], ['rounds', '11 - 7.5 * i / (n - 1)', '5'], ['rounds', '0.35 + 0.35 * i', '0.35 + 0 * i'], ['rounds', 'if (busy(at)) continue;', ''], ['stages', 'ease((ms - r.from) / T.gather)', '1'], ['stages', '(calm ? 0.5 : 1) * (strike.last ? 0.34', '(strike.last ? 0.34'], ['hit', 'softLast: 6', 'softLast: 9'], ['near', 'Object.freeze([3, 15])', 'Object.freeze([3, 25])'], ['open', ' || !free(x, y)', ''], ['open', 'if (free(x, y) && ', 'if ('],
    ['mix', 'cloud: Object.freeze([5e3, 9e3])', 'cloud: Object.freeze([15e3, 29e3])'], ['closer', 'a + (b - a) * clamp01((at - p.warn)', 'a + 0 * clamp01((at - p.warn)'], ['same', "hash32('trib', id, ...k)", "hash32('trib', ...k)"], ['table', 's.at - event.phases.peak, s.x', 's.at - event.phases.warn, s.x'],
    ['hit', 'hard: 2', 'hard: 1'], ['hit', "if (strike.kind !== 'near') return null; ", ''], ['omen', 'left > strike.omen', 'left > 5000'], ['omen', '(STORM.clear - d)', '(STORM.clear - 1)'], ['flash', '(calm ? 0.5 : 1) * (e < F.in', '(e < F.in'], ['sound', 'd * 35', 'd * 3'],
    ['flinch', 'flinch: 12', 'flinch: 40'], ['wind', 'ease(t / 8) * back', 'back'], ['moment', 'next.at - ms <= next.omen', 'true'], ['bolt', 'i === 0 ? [0, 0] : ', ''],
  ];
  try { for (const [i, [name, from, to]] of BREAK.entries()) { assert.equal(src.split(from).length, 2, `改壞的地方找不到或不只一處：${from}`); const file = join(dir, `m${i}.mjs`); writeFileSync(file, src.replace(from, to)); const S = await import(pathToFileURL(file).href); assert.throws(() => CHECKS[name]({ S }), undefined, `${name} 沒抓到：${from}`); } } finally { rmSync(dir, { recursive: true, force: true }); }
});
