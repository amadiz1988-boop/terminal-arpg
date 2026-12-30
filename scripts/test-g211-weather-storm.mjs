// G8L-211 雷暴互動（docs/cloud/weather-interact-build.md）：打雷的時刻表、火花、推人的表、風轉向、落點的燈。期望值來自工作單與設計，不是照程式抄的。
// 最後一組：把規則一條一條改壞（只在暫存資料夾），同一套檢查一定要變紅。畫面在 test-g211-weather-storm-browser.mjs。
import assert from 'node:assert/strict';
import { copyFileSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import test from 'node:test';
import { fileURLToPath, pathToFileURL } from 'node:url';
import * as storm from '../ops/ro-stack/dashboard/odin-weather-storm.mjs';

const DASH = fileURLToPath(new URL('../ops/ro-stack/dashboard/', import.meta.url)), MIN = 60e3, T0 = 1.8e12;
const make = (n, peak = 15) => ({ id: `w${n}-0`, kind: 'thunder', map: 'geffen', x: 150, y: 65, view: { x: 120, y: 65 }, phases: { announce: T0 - 60 * MIN, warn: T0 - 15 * MIN, peak: T0, fade: T0 + peak * MIN, clear: T0 + (peak + 8) * MIN } });
const EVENTS = Array.from({ length: 60 }, (_, n) => make(n, 10 + n % 11)), apart = (a, b) => Math.max(Math.abs(a.x - b.x), Math.abs(a.y - b.y));

const CHECKS = {
  gap({ S }) { for (const e of EVENTS) { const list = S.strikesOf(e); for (let i = 1; i < list.length; i++) assert.ok(list[i].at - list[i - 1].at >= 3000, `${list[i].id} 只隔 ${list[i].at - list[i - 1].at}`); } }, // 強閃光至少隔 3 秒
  near({ S }) { // 高峰才打在附近、觀賞點 15 格內；雷劫以外零星的隔 20 秒以上
    for (const e of EVENTS) { const all = S.strikesOf(e).filter(s => s.kind === 'near'), hits = all.filter(s => !s.id.includes(':t')), minutes = (e.phases.fade - e.phases.peak) / MIN; assert.ok(all.length >= minutes * 1.8 && all.length <= minutes * 3.2, `${minutes} 分鐘 ${all.length} 次`); assert.ok(hits.length > 0);
      for (const s of all) { assert.ok(s.at >= e.phases.peak + 3000 && s.at < e.phases.fade, '要在高峰，而且預兆也在高峰裡'); assert.ok(apart(s, e.view) <= 15); } for (const s of hits) for (const o of all) if (o !== s) assert.ok(Math.abs(s.at - o.at) >= 20e3, `隔 ${s.at - o.at}`); }
  },
  rounds({ S }) { // 雷劫：兩三分鐘一場；聚雲 → 四到六道，越來越近、越來越粗 → 安靜 → 天雷柱；全部排進時刻表
    for (const e of EVENTS) {
      const R = S.roundsOf(e), list = S.strikesOf(e), minutes = (e.phases.fade - e.phases.peak) / MIN; assert.ok(R.length >= Math.floor(minutes / 3.6) && R.length <= minutes / 2.4 + 1, `${minutes} 分鐘 ${R.length} 場`);
      R.forEach((r, i) => {
        assert.ok(r.from >= e.phases.peak && r.to <= e.phases.fade && r.to - r.from < 60e3); if (i) assert.ok(r.from - R[i - 1].to >= 60e3, '兩場之間要喘口氣'); const end = r.hits.at(-1), small = r.hits.slice(0, -1), d = s => Math.hypot(s.x - r.x, s.y - r.y); assert.ok(small.length >= 4 && small.length <= 6); assert.ok(end.last && end.at === r.last && d(end) === 0 && small.every(s => !s.last));
        assert.ok(small[0].at - r.from >= 10e3, '先聚雲'); assert.ok(end.at - small.at(-1).at >= 5500, '最後一道之前要安靜'); assert.ok(r.hits.every((s, k) => !k || s.power > r.hits[k - 1].power), '一道比一道粗'); assert.ok(d(small[0]) > d(small.at(-1)) + 3, '一道比一道近');
        for (const s of r.hits) assert.ok(list.some(q => q.id === s.id && q.at === s.at), `${s.id} 沒排進去`);
      });
    }
  },
  stages({ S }) { // 雲慢慢聚、慢慢散，不跳；最後一道前最安靜；打完雲破開
    const R = S.roundsOf(EVENTS[4]), r = R[0], at = ms => S.tribAt(R, ms); assert.equal(at(r.from - 1), null); assert.equal(at(r.to), null); assert.equal(at(r.from).charge, 0); assert.equal(at(r.hits[0].at).charge, 1); assert.equal(at(r.hits[0].at).open, 0); assert.ok(at(r.last - 100).hush > 0.95 && at(r.last - 5500).hush === 0 && at(r.last + 1).hush === 0); assert.ok(at(r.last + 4000).open === 1 && at(r.to - 50).charge < 0.01);
    let was = at(r.from); for (let t = r.from; t < r.to; t += 16) { const g = at(t); assert.ok(Math.abs(g.charge - was.charge) < 0.02 && Math.abs(g.open - was.open) < 0.02 && g.heat >= was.heat, '不跳'); was = g; }
  },
  ahead({ S }) { for (const e of EVENTS) for (const s of S.strikesOf(e)) if (s.kind !== 'near') { const a = Math.atan2(s.y - e.view.y, s.x - e.view.x) * 180 / Math.PI, d = Math.hypot(s.x - e.view.x, s.y - e.view.y); assert.ok(Math.abs(a) <= 42, `遠處的雷要在現場那一側：${a}`); assert.ok(d >= 30 && d <= 95, `${d}`); } },
  mix({ S }) { const all = EVENTS.flatMap(e => S.strikesOf(e)), cloud = all.filter(s => s.kind === 'cloud').length / all.length; assert.ok(cloud > 0.6 && cloud < 0.8, `弱閃 ${cloud}`); }, // 三分之二是弱閃
  closer({ S }) { // 越接近高峰，遠處的雷離得越近（閃光和雷聲越隔越短）
    const far = (from, to) => { const d = EVENTS.flatMap(e => S.strikesOf(e).filter(s => s.kind !== 'near' && s.at >= e.phases.warn + from * MIN && s.at < e.phases.warn + to * MIN).map(s => Math.hypot(s.x - e.view.x, s.y - e.view.y) * 35)); return d.reduce((a, b) => a + b, 0) / d.length; };
    assert.ok(far(0, 5) > far(10, 15) + 700, `${far(0, 5)} → ${far(10, 15)}`);
  },
  same({ S }) { for (const e of EVENTS.slice(0, 9)) assert.deepEqual(S.strikesOf(structuredClone(e)), S.strikesOf(e)); assert.notDeepEqual(S.strikesOf(EVENTS[0]).map(s => s.x), S.strikesOf(EVENTS[11]).map(s => s.x)); const twin = { ...EVENTS[0], id: 'another' }; for (const f of ['roundsOf', 'strikesOf']) assert.notDeepEqual(S[f](twin).filter(s => !s.last || f === 'roundsOf').map(s => [s.at ?? s.from, s.x, s.y]), S[f](EVENTS[0]).filter(s => !s.last || f === 'roundsOf').map(s => [s.at ?? s.from, s.x, s.y]), '換一場事件就要不同'); const clouds = e => S.strikesOf(e).filter(s => s.kind === 'cloud').map(s => s.at), was = new Set(clouds(EVENTS[0])); assert.ok(clouds(twin).filter(at => was.has(at)).length < 10); },
  table({ S }) { // 推人的表照伺服器約定第 6 節：每道兩筆，內圈 2 格推 3 格＋跌倒寫在前面，外圈 4 格推 1 格，同一個人隔 30 秒；天雷柱是 3 格與 6 格；一場不超過 96 筆、16 KB
    for (const e of [...EVENTS, make(99, 200)]) { const list = S.stormForces(e), near = S.strikesOf(e).filter(s => s.kind === 'near'); assert.equal(list.length, near.length * 2); assert.ok(list.length <= 96 && JSON.stringify(list).length < 15000);
      near.forEach(({ at, x, y, last }, i) => assert.deepEqual(list.slice(i * 2, i * 2 + 2), [{ act: 'gust', at, x, y, r: last ? 3 : 2, dir: 'out', cells: 3, fall: true, rest: 30e3 }, { act: 'gust', at, x, y, r: last ? 6 : 4, dir: 'out', cells: 1, rest: 30e3 }], '畫面打在哪、什麼時候，推人就在哪、同一刻')); }
  },
  omen({ S }) { // 打下來前 3 秒才有火花；往外跑會變弱，跑開 5 格以上幾乎沒有；打完就沒了
    const s = { kind: 'near', at: T0, x: 50, y: 50, omen: 3000 }, o = (d, left) => S.omenAt(s, 50 + d, 50, T0 - left); assert.equal(o(0, 3100), 0); assert.ok(o(0, 2900) > 0.2); assert.ok(o(0, 200) > o(0, 2500)); for (let d = 1; d < 6; d++) assert.ok(o(d + 1, 500) < o(d, 500), `${d} 格`);
    assert.ok(o(5, 200) < 0.25 && o(6, 200) === 0); assert.equal(o(0, 0), 0); assert.equal(S.omenAt({ ...s, kind: 'far' }, 50, 50, T0 - 500), 0);
  },
  wind({ S }) { const e = EVENTS[3], a = m => S.outflowOf(e, e.phases.peak + m * 1000); assert.deepEqual(a(-41), { turn: 0, gust: 0 }); assert.ok(Math.abs(a(-30).turn) > 1.5 && a(-25).gust > 0.9, '雷要來之前風先轉向'); assert.equal(S.outflowOf(e, e.phases.clear).gust, 0); let was = a(-41).turn; for (let t = -41; t < 900; t += 0.1) { const v = a(t).turn; assert.ok(Math.abs(v - was) < 0.08, '不跳'); was = v; } },
  moment({ S }) { const e = EVENTS[5], list = S.strikesOf(e), i = list.findIndex(s => s.kind === 'near' && !s.last && !s.id.includes(':t')), s = list[i], end = list.find(q => q.last); assert.equal(S.momentOf(list, end.at + 2000).flash, end, '天雷柱立兩秒'); assert.equal(S.momentOf(list, end.at + 2300).flash, null); assert.equal(S.momentOf(list, s.at + 100).flash, s); assert.equal(S.momentOf(list, s.at + 600).flash, null); assert.equal(S.momentOf(list, s.at - 100).omen, s); assert.equal(S.momentOf(list, s.at - 3500).omen, null); assert.equal(S.momentOf([], T0).flash, null); assert.equal(S.momentOf(list, T0 + 9e9).omen, null); },
};
for (const [name, check] of Object.entries(CHECKS)) test(name, () => check({ S: storm }));

test('落點的燈：只有打在附近才亮、同一次閃光、減少動態減半；沒有雷就沒有燈', async () => {
  const { strikeLamp } = await import('../ops/ro-stack/dashboard/odin-gfx-storm.mjs'), s = { kind: 'near', at: T0, x: 50, y: 60 }, tint = [0.4, 0.4, 0.5]; assert.equal(strikeLamp(null, T0, 0, tint), null); assert.equal(strikeLamp(s, T0 - 1, 0, tint), null); assert.equal(strikeLamp(s, T0 + 420, 0, tint), null); assert.equal(strikeLamp({ ...s, kind: 'far' }, T0 + 50, 0, tint), null);
  const full = strikeLamp(s, T0 + 50, 2, tint), half = strikeLamp(s, T0 + 50, 2, tint, true); assert.deepEqual(full.slice(0, 4), [50.5, -7, 60.5, 15]); assert.ok(full.every(Number.isFinite)); full.slice(4).forEach((v, i) => assert.ok(Math.abs(half[4 + i] - v / 2) < 1e-9));
  const end = { ...s, last: true }, k = t => strikeLamp(end, T0 + t, 0, tint)?.[4] ?? 0; let up = 0; for (let t = 5; t < 2400; t += 5) if (k(t) > k(t - 5) + 1e-9) up = t; assert.ok(up <= 60, '天雷柱只亮一次、慢慢退'); assert.ok(k(1000) > 1 && k(2200) === 0);
});
test('火花、焦痕、煙：沒事一個指令都不送；打在屋頂不留焦痕；第四級不畫；收掉就還給顯示卡', async () => {
  const { installStorm } = await import('../ops/ro-stack/dashboard/odin-gfx-storm.mjs'), log = [], alive = new Set(); let n = 0;
  const gl = new Proxy({}, { get: (_, k) => (/^[A-Z0-9_]+$/.test(String(k)) ? k : (...a) => { log.push(k); if (k.startsWith('create')) { const o = { n: ++n }; alive.add(o); return o; } if (k.startsWith('delete')) alive.delete(a[0]); return k === 'getUniformLocation' ? a[1] : undefined; }) }), on = { BLEND: false, DEPTH_TEST: true, CULL_FACE: true }, kit = { gl, glState: { tex2d: new Map(), unit: 'TEXTURE0', buffer: null, on, blend: [1, 0, 1, 0], program: null, depthMask: true }, WebGL: { createShaderProgram: () => gl.createProgram() } };
  const e = EVENTS[0], tool = installStorm({ ...kit, heightAt: () => 1 }), list = tool.strikes(e), hit = list.find(s => s.kind === 'near' && !s.id.includes(':t')), id = [1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1], people = [{ x: hit.x + 0.5, z: hit.y + 0.5, y: 1, seed: 3 }], frame = (ms, more = {}) => tool.frame({ ms, strikes: [hit], rounds: [], people, view: id, proj: id, ...more });
  assert.equal(tool.strikes(e), list, '一場只算一次'); assert.equal(frame(hit.at - 9000), 0); assert.equal(frame(hit.at - 500, { level: 4 }), 0); assert.deepEqual(log, []); assert.equal(frame(hit.at - 500), 1, '火花'); assert.equal(frame(hit.at + 2000), 2, '焦痕＋煙'); assert.equal(frame(hit.at + 12000), 1, '煙散了');
  tool.dispose(); assert.equal(alive.size, 0); const end = list.find(s => s.last), them = [{ x: end.x + 0.5, z: end.y + 0.5, y: 1, seed: 3 }, { x: end.x + 20, z: end.y, y: 1, seed: 4 }], at = ms => tool.frame({ ms, strikes: list, people: them, view: id, proj: id }); assert.equal(tool.wants(end.at + 5000), true); assert.equal(tool.wants(end.at + 21000), false); at(end.at + 50); const charged = at(end.at + 12000); assert.equal(tool.frame({ ms: end.at + 12000, strikes: list, people: them.slice(1), view: id, proj: id }), charged - 1, '只有挨過的人身上有雷光'); tool.dispose(); assert.equal(alive.size, 0); const roof = installStorm({ ...kit, heightAt: x => (x > hit.x + 0.5 ? 6 : 1) }); assert.equal(roof.frame({ ms: hit.at + 2000, strikes: [hit], rounds: [], view: id, proj: id }), 0, '屋頂、牆角不留焦痕');
});
test('改壞任何一條都會變紅', async () => {
  const src = readFileSync(join(DASH, 'odin-weather-storm.mjs'), 'utf8'), dir = mkdtempSync(join(tmpdir(), 'storm-')); copyFileSync(join(DASH, 'odin-gfx-sky.mjs'), join(dir, 'odin-gfx-sky.mjs'));
  const BREAK = [
    ['gap', 'gap: 3200', 'gap: 900'], ['near', 'near: Object.freeze([35e3, 60e3])', 'near: Object.freeze([9e3, 40e3])'], ['near', 'Object.freeze([3, 15])', 'Object.freeze([3, 25])'], ['rounds', 'hush: 6000', 'hush: 3500'], ['rounds', 'close: Object.freeze([9, 3.5])', 'close: Object.freeze([4, 3.5])'], ['rounds', '0.35 + 0.35 * i', '0.35 + 0 * i'], ['stages', 'ease((ms - r.from) / T.gather)', '1'], ['table', 'softLast: 6', 'softLast: 9'], ['same', "hash32('trib', id, ...k)", "hash32('trib', ...k)"], ['moment', '(past.last ? STORM.pillar : STORM.flash)', 'STORM.flash'], ['ahead', 'side: 40', 'side: 140'], ['table', 'most: 48', 'most: 400'],
    ['mix', 'cloud: Object.freeze([5e3, 9e3])', 'cloud: Object.freeze([15e3, 29e3])'], ['closer', 'a + (b - a) * clamp01((at - p.warn)', 'a + 0 * clamp01((at - p.warn)'], ['same', "hash32('storm', id, what, i)", "hash32('storm', what, i)"], ['table', 'fall: true', 'fall: false'],
    ['table', 'hard: 2', 'hard: 1'], ['table', "filter(s => s.kind === 'near').flatMap", 'flatMap'], ['omen', 'left > strike.omen', 'left > 5000'], ['omen', '(STORM.clear - d)', '(STORM.clear - 1)'],
    ['wind', 'ease(t / 8) * back', 'back'], ['moment', 'next.at - ms <= next.omen', 'true'],
  ];
  try { for (const [i, [name, from, to]] of BREAK.entries()) { assert.equal(src.split(from).length, 2, `改壞的地方找不到或不只一處：${from}`); const file = join(dir, `m${i}.mjs`); writeFileSync(file, src.replace(from, to)); const S = await import(pathToFileURL(file).href); assert.throws(() => CHECKS[name]({ S }), undefined, `${name} 沒抓到：${from}`); } } finally { rmSync(dir, { recursive: true, force: true }); }
});
