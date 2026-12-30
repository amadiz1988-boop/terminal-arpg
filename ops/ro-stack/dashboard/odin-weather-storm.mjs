// G8L-211 雷暴互動（純函式）：什麼時候打、打在哪、誰身上冒火花、多近會被震到。輸入一筆事件（odin-weather-events.mjs 的樣子：id、x、y、view、phases），
// 時間點與落點只由事件編號和 hash32 算，頁面和網頁伺服器（推人的表，odin-nature-force.mjs）算出來是同一份。沒有畫面、不連線、沒有計時器；畫面在 odin-gfx-bolt.mjs（閃電、閃光）與 odin-gfx-storm.mjs（火花、焦痕、煙）。
// 平常下雨的雷（odin-gfx-thunder.mjs）不動；事件期間它停下來（ownThunder），免得兩套一起閃。
// 高峰裡一場一場的「雷劫」：聚雲 → 四到六道雷，一道比一道近、一道比一道粗 → 忽然安靜，腳下亮起陣 → 最後一道天雷柱 → 雲破天開。兩場之間零星打一道。
// 三種閃光：near＝打在觀賞點附近的空地（先有預兆）；far＝遠處一條從雲到地的閃電；cloud＝只有雲裡亮一側（真實影片裡大多數是這種）。任兩次至少隔 GAP，不連閃。
import { hash32 } from './odin-gfx-sky.mjs';

export const STORM = Object.freeze({
  gap: 3200, // 任兩次閃光至少隔幾毫秒（底線 3 秒）
  near: Object.freeze([35e3, 60e3]), far: Object.freeze([26e3, 44e3]), cloud: Object.freeze([5e3, 9e3]), // 各隔多久一次；near 是一場雷劫散了之後多久零星打一道
  reach: Object.freeze([3, 15]), most: 48, // near 離觀賞點幾格；一場最多幾次（推人的表一場最多 96 筆、一次兩筆）
  dist: Object.freeze([80, 38]), side: 40, // side：遠處的雷偏離現場方向最多幾度； far 的距離：剛警戒時 → 高峰時（減弱期再退回去），所以閃光和雷聲越隔越短
  trib: Object.freeze({ every: Object.freeze([110e3, 160e3]), gather: 12e3, count: Object.freeze([4, 6]), gap: Object.freeze([3400, 4000]), hush: 6000, after: 9e3, end: 5, close: Object.freeze([9, 3.5]) }), // 雷劫：上一場散了再隔多久、聚雲多久、前面幾道、每道隔多久、最後一道之前安靜多久、打完多久雲散光、最後一道離觀賞點幾格內、前面幾道離它多遠（第一道→最後一道前）
  pillar: 2200, hardLast: 3, softLast: 6, aura: 20e3, // 天雷柱立多久；最後一道的震退範圍；挨過的人雷光纏身多久（只有畫面）
  omen: 3000, clear: 6, // 打到前多久開始冒火花；離落點幾格以上就沒有火花
  hard: 2, soft: 4, push: Object.freeze([3, 1]), rest: 30e3, // 2 格內震退 3 格＋跌倒；3～4 格推 1 格；同一個人 30 秒最多一次（伺服器決定誰、推到哪）
  flinch: 12, // 幾格內的居民嚇一跳
  scorch: 90e3, // 焦痕留多久
  flash: 420, // 閃光多久（odin-gfx-bolt.mjs BOLT.ms）
  lamp: Object.freeze({ up: 5, reach: 15, rgb: Object.freeze([1.5, 1.6, 2]) }), // 落點的光：一盞真的燈，離地幾格、照多遠、多亮
});
const TAU = Math.PI * 2, clamp01 = x => Math.min(1, Math.max(0, x)), ease = x => { const t = clamp01(x); return t * t * (3 - 2 * t); };

// 這一場事件裡的幾場雷劫 [{ id, from 開始聚雲, last 最後一道, to 雲散光, x, y 最後一道打在哪, hits }]：前面幾道繞著最後那一點一路逼近。一樣不看地形
export function roundsOf(event) {
  const { id, view, phases: p } = event, T = STORM.trib, u = (...k) => hash32('trib', id, ...k) / 4294967296, span = ([a, b], ...k) => Math.round(a + u(...k) * (b - a)), ring = (c, r, ...k) => { const a = u(...k) * TAU; return { x: Math.round(c.x + Math.cos(a) * r), y: Math.round(c.y + Math.sin(a) * r) }; }, out = [];
  for (let k = 0, from = p.peak + span([2e3, 8e3], 'first'), room = STORM.most; ; k++) {
    const n = Math.round(T.count[0] + u('count', k) * (T.count[1] - T.count[0])), end = ring(view, T.end * Math.sqrt(u('end', k)), 'way', k), hits = []; let at = from + T.gather;
    for (let i = 0; i < n; i++) { hits.push(Object.freeze({ id: `${id}:t${k}.${i}`, kind: 'near', at, ...ring(end, T.close[0] + (T.close[1] - T.close[0]) * i / (n - 1), 'hit', k, i), seed: hash32('bolt', id, 't', k, i), power: 0.35 + 0.35 * i / (n - 1), omen: 2600 })); at += span(T.gap, 'gap', k, i); }
    const last = hits.at(-1).at + T.hush, to = last + T.after; room -= n + 1; if (to > p.fade || room < 0) break;
    hits.push(Object.freeze({ id: `${id}:t${k}.end`, kind: 'near', at: last, ...end, seed: hash32('bolt', id, 't', k, 'end'), power: 1, last: true, omen: 5000 })); out.push(Object.freeze({ id: `${id}:t${k}`, from, last, to, ...end, hits: Object.freeze(hits) }));
    from = to + span(T.every, 'every', k);
  }
  return Object.freeze(out);
}
// 不看地形：網頁伺服器手上沒有地圖檔，頁面要和它算出同一份。打在屋頂、牆上就是打在屋頂上（那裡不留焦痕）
export function strikesOf(event) {
  const { id, view, phases: p } = event, u = (what, i) => hash32('storm', id, what, i) / 4294967296, span = ([a, b], what, i) => Math.round(a + u(what, i) * (b - a));
  const out = [], add = s => { if (out.every(o => Math.abs(o.at - s.at) >= STORM.gap)) out.push(s); };
  const toward = Math.atan2(event.y - view.y, event.x - view.x), rounds = roundsOf(event); // 遠處的雷在事件那一側，抬頭就看得到
  for (const r of rounds) r.hits.forEach(add);
  for (let i = 0, left = STORM.most - out.length; i < Math.min(left, rounds.length); i++) { // 兩場之間零星一道
    const at = rounds[i].to + span(STORM.near, 'near', i), a = u('angle', i) * TAU, r = STORM.reach[0] + Math.sqrt(u('reach', i)) * (STORM.reach[1] - STORM.reach[0]); if (at < p.fade - 5e3) add({ id: `${id}:n${i}`, kind: 'near', at, x: Math.round(view.x + Math.cos(a) * r), y: Math.round(view.y + Math.sin(a) * r), seed: hash32('bolt', id, 'n', i), power: 0.4, omen: STORM.omen });
  }
  const away = at => { const [a, b] = STORM.dist; return at < p.peak ? a + (b - a) * clamp01((at - p.warn) / (p.peak - p.warn)) : at < p.fade ? b : b + (a - b) * clamp01((at - p.fade) / (p.clear - p.fade)); };
  for (const kind of ['far', 'cloud']) for (let i = 0, gap = STORM[kind], at = p.warn + span(gap, `${kind}0`, 0); at < p.clear - 5e3; at += span(gap, kind, i++)) {
    const a = toward + (u(`${kind}angle`, i) * 2 - 1) * STORM.side / 360 * TAU, r = away(at) * (0.85 + 0.3 * u(`${kind}far`, i));
    add({ id: `${id}:${kind[0]}${i}`, kind, at, x: Math.round(view.x + Math.cos(a) * r), y: Math.round(view.y + Math.sin(a) * r), seed: hash32('bolt', id, kind, i) });
  }
  return Object.freeze(out.sort((a, b) => a.at - b.at).map(Object.freeze));
}
// 這一刻要管的：正在閃的那一次、下一次會打在附近的。list 照時間排好，二分找位置
export function momentOf(list, ms) {
  let lo = 0, hi = list.length; while (lo < hi) { const m = (lo + hi) >> 1; if (list[m].at <= ms) lo = m + 1; else hi = m; }
  const past = list[lo - 1] ?? null, next = list[lo] ?? null;
  return { flash: past && ms - past.at < (past.last ? STORM.pillar : STORM.flash) ? past : null, omen: next?.kind === 'near' && next.at - ms <= next.omen ? next : null, index: lo };
}
// 火花 0～1：越靠近落點越強、越接近打下來越強；往外跑 5、6 格就沒了
export function omenAt(strike, x, y, ms) {
  const left = strike.at - ms; if (strike.kind !== 'near' || left <= 0 || left > strike.omen) return 0;
  const d = Math.hypot(strike.x - x, strike.y - y); return clamp01((STORM.clear - d) / (STORM.clear - 1)) * (0.35 + 0.65 * ease(1 - left / strike.omen));
}
// 雷劫走到哪：charge 雲聚了幾成 0～1、heat 越打越烈 0～1、hush 最後那段安靜 0～1、open 雲破開 0～1。沒有雷劫＝null
export function tribAt(rounds, ms) {
  const r = rounds.find(q => ms >= q.from && ms < q.to); if (!r) return null; const T = STORM.trib, e = ms - r.last;
  return { round: r, charge: ease((ms - r.from) / T.gather) * (1 - ease((e - 1500) / (T.after - 1500))), heat: clamp01((ms - r.from - T.gather) / (r.last - r.from - T.gather)), hush: e < 0 ? ease((e + 5000) / 5000) : 0, open: ease((e - 300) / 3500) };
}
// 纏著天雷柱往下鑽的兩道雷（同 boltOf 的格式）
export function coilOf(seed, height = 34, steps = 62) {
  const out = []; for (let k = 0; k < 2; k++) { const at = i => { const h = height * i / steps, a = i / steps * TAU * 2.5 + k * Math.PI, r = 1.5 + 0.5 * Math.sin(i * 0.7) + 1.5 * h / height, j = w => (hash32('coil', seed, k, w, i) / 4294967296 - 0.5) * 0.4; return [Math.cos(a) * r + j('x'), h, Math.sin(a) * r + j('z')]; }; for (let i = 0; i < steps; i++) out.push([...at(i), ...at(i + 1), 0.55]); }
  return out;
}
// 推人的表（格式：伺服器 repo docs/g211/nature-force-contract.md 第 6 節「雷暴」）：每道兩筆，先寫的先算；兩筆都打到的人只算第一筆
export const stormForces = event => strikesOf(event).filter(s => s.kind === 'near').flatMap(({ at, x, y, last }) => [
  { act: 'gust', at, x, y, r: last ? STORM.hardLast : STORM.hard, dir: 'out', cells: STORM.push[0], fall: true, rest: STORM.rest }, { act: 'gust', at, x, y, r: last ? STORM.softLast : STORM.soft, dir: 'out', cells: STORM.push[1], rest: STORM.rest }]);

// 雷要來之前風先變：高峰前 40 秒起，8 秒內轉向，接著一陣強風。turn：轉幾弧度；gust：再加幾成風（接的人拿去改雨的方向）
export function outflowOf(event, ms) {
  const t = (ms - event.phases.peak + 40e3) / 1000; if (t <= 0 || ms >= event.phases.clear) return { turn: 0, gust: 0 };
  const way = hash32('storm', event.id, 'turn', 0) % 2 ? 1 : -1, back = ease((event.phases.clear - ms) / 60e3); return { turn: way * 2.1 * ease(t / 8) * back, gust: (t < 20 ? ease(t / 4) : 1 - 0.7 * ease((t - 20) / 20)) * back };
}
