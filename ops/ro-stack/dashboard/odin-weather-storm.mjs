// G8L-211 雷暴互動（純函式）：什麼時候打、打在哪、誰身上冒火花、多近會被震到。輸入一筆事件（odin-weather-events.mjs 的樣子：id、view、phases），
// 時間點與落點只由事件編號和 hash32 算，每個人、伺服器端算出來都同一份。沒有畫面、不連線、沒有計時器；畫面在 odin-gfx-storm.mjs。
// 平常下雨的雷（odin-gfx-thunder.mjs）不動；事件期間由接的人把它關掉，免得兩套一起閃。
// 高峰裡一場一場的「雷劫」：聚雲 → 五到七道雷，一道比一道近、一道比一道粗 → 忽然安靜，腳下亮起陣 → 最後一道天雷柱 → 雲破天開。兩場之間照舊零星打雷。
// 三種閃光：near＝打在觀賞點附近的空地（先有預兆）；far＝遠處一條從雲到地的閃電；cloud＝只有雲裡亮一側（真實影片裡大多數是這種）。任兩次至少隔 GAP，不連閃。
import { hash32 } from './odin-gfx-sky.mjs';

export const STORM = Object.freeze({
  gap: 3200, // 任兩次閃光至少隔幾毫秒（底線 3 秒）
  near: Object.freeze([20e3, 40e3]), far: Object.freeze([26e3, 44e3]), cloud: Object.freeze([5e3, 9e3]), // 各隔多久一次
  reach: Object.freeze([3, 15]), apart: 4, // near 離觀賞點幾格；和上一次至少差幾格
  trib: Object.freeze({ every: Object.freeze([75e3, 110e3]), gather: 12e3, count: Object.freeze([5, 7]), gap: Object.freeze([3400, 4000]), hush: 6000, after: 9e3 }), // 雷劫：上一場散了再隔多久、聚雲多久、前面幾道、每道隔多久、最後一道之前安靜多久、打完多久雲散光
  pillar: 2200, hardLast: 3, softLast: 6, aura: 20e3, // 天雷柱立多久；最後一道的震退範圍；挨過的人雷光纏身多久（只有畫面）
  dist: Object.freeze([110, 45]), // far 的距離：剛警戒時 → 高峰時（減弱期再退回去），所以閃光和雷聲越隔越短
  omen: 3000, clear: 6, // 打到前多久開始冒火花；離落點幾格以上就沒有火花
  hard: 2, soft: 4, push: Object.freeze([3, 1]), fall: 1500, rest: 30e3, // 2 格內震退 3 格＋跌倒；3～4 格推 1 格；同一個人 30 秒最多一次
  flinch: 12, flinchMs: 1000, // 幾格內的居民縮一下、多久
  scorch: 90e3, // 焦痕留多久
  flash: Object.freeze({ in: 40, out: 350, near: 0.34, far: 0.42, cloud: 0.2, last: 0.34 }), // 亮起、退掉（毫秒，同原廠）；最亮幾成
});
const TAU = Math.PI * 2, clamp01 = x => Math.min(1, Math.max(0, x)), ease = x => { const t = clamp01(x); return t * t * (3 - 2 * t); };
export const cells = (a, x, y) => Math.max(Math.abs(a.x - x), Math.abs(a.y - y)); // 遊戲的距離：斜的也算一格

// open(x, y)：那一格能不能站（接的人給；伺服器端與畫面要給同一份）。落點周圍 3×3 都要能站，不會打在牆上
// 這一場事件裡的幾場雷劫 [{ id, from 開始聚雲, last 最後一道, to 雲散光, x, y 最後一道打在哪, hits }]。前面幾道繞著最後那一點一路逼近
export function roundsOf(event, { open = () => true } = {}) {
  const { id, view, phases: p } = event, T = STORM.trib, u = (...k) => hash32('trib', id, ...k) / 4294967296, span = ([a, b], ...k) => Math.round(a + u(...k) * (b - a)), free = (x, y) => { for (let i = -1; i < 2; i++) for (let j = -1; j < 2; j++) if (!open(x + i, y + j)) return false; return true; };
  const find = (cx, cy, r0, r1, ...k) => { for (let n = 0; n < 40; n++) { const a = u(...k, 'a', n) * TAU, r = r0 + u(...k, 'r', n) * (r1 - r0), x = Math.round(cx + Math.cos(a) * r), y = Math.round(cy + Math.sin(a) * r); if (free(x, y) && Math.hypot(x - view.x, y - view.y) <= STORM.reach[1]) return { x, y }; } return null; }, out = [];
  for (let k = 0, from = p.peak + span([2e3, 8e3], 'first'); ; k++) {
    const n = Math.round(T.count[0] + u('count', k) * (T.count[1] - T.count[0])), end = find(view.x, view.y, 0, 7, 'end', k); let at = from + T.gather; const hits = [];
    for (let i = 0; i < n; i++) { const far = 11 - 7.5 * i / (n - 1), s = end && find(end.x, end.y, far - 1.5, far + 1, 'hit', k, i); if (s) hits.push(Object.freeze({ id: `${id}:t${k}.${i}`, kind: 'near', at, ...s, seed: hash32('bolt', id, 't', k, i), power: 0.35 + 0.35 * i / (n - 1), omen: 2600 })); at += span(T.gap, 'gap', k, i); }
    const last = at - span(T.gap, 'gap', k, n - 1) + T.hush, to = last + T.after; if (to > p.fade) break;
    if (end) { hits.push(Object.freeze({ id: `${id}:t${k}.end`, kind: 'near', at: last, ...end, seed: hash32('bolt', id, 't', k, 'end'), power: 1, last: true, omen: 5000 })); out.push(Object.freeze({ id: `${id}:t${k}`, from, last, to, ...end, hits: Object.freeze(hits) })); }
    from = to + span(T.every, 'every', k);
  }
  return Object.freeze(out);
}
export function strikesOf(event, { open = () => true } = {}) {
  const { id, view, phases: p } = event, u = (what, i) => hash32('storm', id, what, i) / 4294967296, span = ([a, b], what, i) => Math.round(a + u(what, i) * (b - a)), free = (x, y) => { for (let i = -1; i < 2; i++) for (let j = -1; j < 2; j++) if (!open(x + i, y + j)) return false; return true; };
  const out = [], add = s => { if (out.every(o => Math.abs(o.at - s.at) >= STORM.gap)) out.push(s); };
  const rounds = roundsOf(event, { open }), busy = at => rounds.some(r => at > r.from - 4e3 && at < r.to + 2e3); for (const r of rounds) r.hits.forEach(add);
  let last = null;
  for (let i = 0, at = p.peak + span([4e3, 12e3], 'first', 0); at < p.fade - 5e3; at += span(STORM.near, 'near', i++)) {
    if (busy(at)) continue;
    for (let k = 0; k < 24; k++) {
      const a = u(`angle${k}`, i) * TAU, r = STORM.reach[0] + Math.sqrt(u(`reach${k}`, i)) * (STORM.reach[1] - STORM.reach[0]), x = Math.round(view.x + Math.cos(a) * r), y = Math.round(view.y + Math.sin(a) * r);
      if ((last && cells(last, x, y) < STORM.apart) || !free(x, y)) continue;
      last = { id: `${id}:n${i}`, kind: 'near', at, x, y, seed: hash32('bolt', id, 'n', i), power: 0.3, omen: STORM.omen }; add(last); break;
    }
  }
  const away = at => { const [a, b] = STORM.dist; return at < p.peak ? a + (b - a) * clamp01((at - p.warn) / (p.peak - p.warn)) : at < p.fade ? b : b + (a - b) * clamp01((at - p.fade) / (p.clear - p.fade)); };
  for (const kind of ['far', 'cloud']) for (let i = 0, gap = STORM[kind], at = p.warn + span(gap, `${kind}0`, 0); at < p.clear - 5e3; at += span(gap, kind, i++)) {
    const a = u(`${kind}angle`, i) * TAU, r = away(at) * (0.85 + 0.3 * u(`${kind}far`, i));
    add({ id: `${id}:${kind[0]}${i}`, kind, at, x: Math.round(view.x + Math.cos(a) * r), y: Math.round(view.y + Math.sin(a) * r), seed: hash32('bolt', id, kind, i) });
  }
  return Object.freeze(out.sort((a, b) => a.at - b.at).map(Object.freeze));
}
// 給遊戲伺服器的時刻表：只有會打到人的那幾次 [高峰後幾毫秒, x, y, 是不是天雷柱]
export const tableOf = (event, strikes) => ({ v: 1, id: event.id, from: event.phases.peak, hits: strikes.filter(s => s.kind === 'near').map(s => [s.at - event.phases.peak, s.x, s.y, s.last ? 1 : 0]) });
// 被打到會怎樣（伺服器決定；畫面和測試頁用同一條算預覽）。away：往哪邊退。正好站在落點上就往觀賞點的反方向（編號決定）
export function hitOf(strike, x, y) {
  if (strike.kind !== 'near') return null; const d = cells(strike, x, y); if (d > (strike.last ? STORM.softLast : STORM.soft)) return null;
  const a = d ? Math.atan2(y - strike.y, x - strike.x) : strike.seed / 4294967296 * TAU, hard = d <= (strike.last ? STORM.hardLast : STORM.hard);
  return { push: STORM.push[hard ? 0 : 1], fall: hard ? STORM.fall : 0, away: [Math.round(Math.cos(a)), Math.round(Math.sin(a))] };
}

// 這一刻要管的：正在閃的那一次、下一次會打在附近的。list 照時間排好，二分找位置
export function momentOf(list, ms) {
  let lo = 0, hi = list.length; while (lo < hi) { const m = (lo + hi) >> 1; if (list[m].at <= ms) lo = m + 1; else hi = m; }
  const past = list[lo - 1] ?? null, next = list[lo] ?? null;
  return { flash: past && ms - past.at < (past.last ? STORM.pillar : STORM.flash.in + STORM.flash.out) ? past : null, omen: next?.kind === 'near' && next.at - ms <= next.omen ? next : null, index: lo };
}
// 火花 0～1：越靠近落點越強、越接近打下來越強；往外跑 5、6 格就沒了
export function omenAt(strike, x, y, ms) {
  const left = strike.at - ms; if (strike.kind !== 'near' || left <= 0 || left > strike.omen) return 0;
  const d = Math.hypot(strike.x - x, strike.y - y); return clamp01((STORM.clear - d) / (STORM.clear - 1)) * (0.35 + 0.65 * ease(1 - left / strike.omen));
}
// 閃光多亮 0～1：單閃，40 毫秒亮、350 毫秒退
export function flashOf(strike, ms, calm = false) {
  const F = STORM.flash, e = ms - strike.at; if (strike.last) return e < 0 || e >= STORM.pillar ? 0 : (calm ? 0.5 : 1) * F.last * ease(e / 130) * (1 - ease((e - 500) / (STORM.pillar - 500))); // 天雷柱：亮一次、慢慢退，不閃
  if (e < 0 || e >= F.in + F.out) return 0;
  return F[strike.kind] * (calm ? 0.5 : 1) * (e < F.in ? e / F.in : 1 - (e - F.in) / F.out);
}
// 雷聲：先光後聲。延遲、音量、低通照 odin-rain-audio.mjs thunder() 的原廠式子（每格 35 毫秒、最久 4 秒、越遠越悶）
export function thunderOf(strike, x, y) {
  const d = Math.hypot(strike.x - x, strike.y - y); return { delay: Math.min(4000, Math.max(50, d * 35)), dist: Math.min(70, d), power: strike.kind === 'cloud' ? 0.6 : strike.last ? 1.6 : 1 };
}
// 雷劫走到哪：charge 雲聚了幾成 0～1、heat 越打越烈 0～1、hush 最後那段安靜 0～1、open 雲破開 0～1。沒有雷劫＝null
export function tribAt(rounds, ms) {
  const r = rounds.find(q => ms >= q.from && ms < q.to); if (!r) return null; const T = STORM.trib, e = ms - r.last;
  return { round: r, charge: ease((ms - r.from) / T.gather) * (1 - ease((e - 1500) / (T.after - 1500))), heat: clamp01((ms - r.from - T.gather) / (r.last - r.from - T.gather)), hush: e < 0 ? ease((e + 5000) / 5000) : 0, open: ease((e - 300) / 3500) };
}
// 鏡頭晃多少（格）：近的雷一下就停，天雷柱晃久一點。減少動態時減半
export function shakeAt(strike, x, y, ms, calm = false) {
  const e = ms - strike.at, long = strike.last ? 1600 : 380; if (strike.kind !== 'near' || e < 0 || e >= long) return 0;
  return (calm ? 0.5 : 1) * (strike.last ? 0.34 : 0.1 + 0.12 * strike.power) * (1 - e / long) ** 2 * clamp01(1.3 - Math.hypot(strike.x - x, strike.y - y) / 22);
}
// 居民縮一下 0～1（畫的人把身高乘 1 − 0.14 × 這個值）；不倒地
export function flinchOf(strike, x, y, ms) {
  const e = ms - strike.at; if (strike.kind !== 'near' || e < 0 || e >= STORM.flinchMs || Math.hypot(strike.x - x, strike.y - y) > STORM.flinch) return 0;
  return e < 90 ? e / 90 : 1 - ease((e - 400) / (STORM.flinchMs - 400));
}
// 雷要來之前風先變：高峰前 40 秒起，8 秒內轉向，接著一陣強風。turn：轉幾弧度；gust：再加幾成風（接的人拿去改雨的方向）
export function outflowOf(event, ms) {
  const t = (ms - event.phases.peak + 40e3) / 1000; if (t <= 0 || ms >= event.phases.clear) return { turn: 0, gust: 0 };
  const way = hash32('storm', event.id, 'turn', 0) % 2 ? 1 : -1, back = ease((event.phases.clear - ms) / 60e3); return { turn: way * 2.1 * ease(t / 8) * back, gust: (t < 20 ? ease(t / 4) : 1 - 0.7 * ease((t - 20) / 20)) * back };
}
// 閃電多高：近的 34 格，遠的要高到接進雲裡（真實影片裡佔滿整片天空）
export const heightOf = (strike, x, y) => (strike.kind === 'far' ? Math.max(34, Math.hypot(strike.x - x, strike.y - y) * 0.95) : 34);
// 纏著天雷柱往下鑽的兩道雷（同 boltOf 的格式）
export function coilOf(seed, height = 34, steps = 62) {
  const out = []; for (let k = 0; k < 2; k++) { const at = i => { const h = height * i / steps, a = i / steps * TAU * 2.5 + k * Math.PI, r = 1.5 + 0.5 * Math.sin(i * 0.7) + 1.5 * h / height, j = w => (hash32('coil', seed, k, w, i) / 4294967296 - 0.5) * 0.4; return [Math.cos(a) * r + j('x'), h, Math.sin(a) * r + j('z')]; }; for (let i = 0; i < steps; i++) out.push([...at(i), ...at(i + 1), 0.55]); }
  return out;
}
// 閃電的形狀：落點在原點、往上 height 格。回一段一段 [x0, y0, z0, x1, y1, z1, 粗細 0～1]；同一個 seed 永遠同一條。真的閃電：一條主線彎幾下、小岔很少很細
export function boltOf(seed, height = 34, steps = 96) {
  const wide = height / 34, out = [], u = (w, i) => hash32('bolt', seed, w, i) / 4294967296 - 0.5, kink = [0, 1, 2].map(k => [u('a', k) * TAU * 2, u('b', k) * TAU * 2, [2.6, 1, 0.4][k] * wide, [1.1, 3.3, 9.1][k]]);
  const at = h => { const q = h / height, w = Math.min(1, q * 3); let x = u('lean', 0) * 9 * q * wide, z = u('lean', 1) * 9 * q * wide; for (const [a, b, size, f] of kink) { x += Math.sin(q * f * TAU + a) * size * w; z += Math.sin(q * f * TAU + b) * size * w; } return [x, z]; };
  const jag = i => (i === 0 ? [0, 0] : [u('jx', i) * 0.42 * wide, u('jz', i) * 0.42 * wide]), zero = at(0), point = i => { const h = height * i / steps, [x, z] = at(h), [a, b] = jag(i); return [x - zero[0] + a, h, z - zero[1] + b]; };
  for (let i = 0; i < steps; i++) out.push([...point(i), ...point(i + 1), Math.min(1, (steps - i) / (steps * 0.22))]); // 頂端越來越細，沒入雲裡
  for (let k = 0; k < 3; k++) { // 小岔：往下往外
    let p = point(Math.round(steps * (0.35 + 0.5 * (u('fork', k) + 0.5)))); const a = u('way', k) * TAU * 2, n = 5 + Math.round((u('len', k) + 0.5) * 4);
    for (let i = 0; i < n; i++) { const q = [p[0] + (Math.cos(a) * 0.45 + u(`fx${k}`, i) * 0.7) * wide, p[1] - (0.6 + 0.3 * u(`fy${k}`, i)) * wide, p[2] + (Math.sin(a) * 0.45 + u(`fz${k}`, i) * 0.7) * wide]; out.push([...p, ...q, 0.42 * (1 - i / n)]); p = q; }
  }
  return out;
}
