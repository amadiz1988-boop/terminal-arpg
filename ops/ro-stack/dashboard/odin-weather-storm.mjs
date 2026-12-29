// G8L-211 雷暴互動（純函式）：什麼時候打、打在哪、誰身上冒火花、多近會被震到。輸入一筆事件（odin-weather-events.mjs 的樣子：id、view、phases），
// 時間點與落點只由事件編號和 hash32 算，每個人、伺服器端算出來都同一份。沒有畫面、不連線、沒有計時器；畫面在 odin-gfx-storm.mjs。
// 平常下雨的雷（odin-gfx-thunder.mjs）不動；事件期間由接的人把它關掉，免得兩套一起閃。
// 三種閃光：near＝打在觀賞點附近的空地（先有預兆）；far＝遠處一條從雲到地的閃電；cloud＝只有雲裡亮一側（真實影片裡大多數是這種）。任兩次至少隔 GAP，不連閃。
import { hash32 } from './odin-gfx-sky.mjs';

export const STORM = Object.freeze({
  gap: 3200, // 任兩次閃光至少隔幾毫秒（底線 3 秒）
  near: Object.freeze([20e3, 40e3]), far: Object.freeze([26e3, 44e3]), cloud: Object.freeze([5e3, 9e3]), // 各隔多久一次
  reach: Object.freeze([3, 15]), apart: 4, // near 離觀賞點幾格；和上一次至少差幾格
  dist: Object.freeze([110, 45]), // far 的距離：剛警戒時 → 高峰時（減弱期再退回去），所以閃光和雷聲越隔越短
  omen: 3000, clear: 6, // 打到前多久開始冒火花；離落點幾格以上就沒有火花
  hard: 2, soft: 4, push: Object.freeze([3, 1]), fall: 1500, rest: 30e3, // 2 格內震退 3 格＋跌倒；3～4 格推 1 格；同一個人 30 秒最多一次
  flinch: 12, flinchMs: 1000, // 幾格內的居民縮一下、多久
  scorch: 90e3, // 焦痕留多久
  flash: Object.freeze({ in: 40, out: 350, near: 0.34, far: 0.42, cloud: 0.2 }), // 亮起、退掉（毫秒，同原廠）；最亮幾成
});
const TAU = Math.PI * 2, clamp01 = x => Math.min(1, Math.max(0, x)), ease = x => { const t = clamp01(x); return t * t * (3 - 2 * t); };
export const cells = (a, x, y) => Math.max(Math.abs(a.x - x), Math.abs(a.y - y)); // 遊戲的距離：斜的也算一格

// open(x, y)：那一格能不能站（接的人給；伺服器端與畫面要給同一份）。落點周圍 3×3 都要能站，不會打在牆上
export function strikesOf(event, { open = () => true } = {}) {
  const { id, view, phases: p } = event, u = (what, i) => hash32('storm', id, what, i) / 4294967296, span = ([a, b], what, i) => Math.round(a + u(what, i) * (b - a)), free = (x, y) => { for (let i = -1; i < 2; i++) for (let j = -1; j < 2; j++) if (!open(x + i, y + j)) return false; return true; };
  const out = [], add = s => { if (out.every(o => Math.abs(o.at - s.at) >= STORM.gap)) out.push(s); };
  let last = null;
  for (let i = 0, at = p.peak + span([4e3, 12e3], 'first', 0); at < p.fade - 5e3; at += span(STORM.near, 'near', i++)) {
    for (let k = 0; k < 24; k++) {
      const a = u(`angle${k}`, i) * TAU, r = STORM.reach[0] + Math.sqrt(u(`reach${k}`, i)) * (STORM.reach[1] - STORM.reach[0]), x = Math.round(view.x + Math.cos(a) * r), y = Math.round(view.y + Math.sin(a) * r);
      if ((last && cells(last, x, y) < STORM.apart) || !free(x, y)) continue;
      last = { id: `${id}:n${i}`, kind: 'near', at, x, y, seed: hash32('bolt', id, 'n', i) }; add(last); break;
    }
  }
  const away = at => { const [a, b] = STORM.dist; return at < p.peak ? a + (b - a) * clamp01((at - p.warn) / (p.peak - p.warn)) : at < p.fade ? b : b + (a - b) * clamp01((at - p.fade) / (p.clear - p.fade)); };
  for (const kind of ['far', 'cloud']) for (let i = 0, gap = STORM[kind], at = p.warn + span(gap, `${kind}0`, 0); at < p.clear - 5e3; at += span(gap, kind, i++)) {
    const a = u(`${kind}angle`, i) * TAU, r = away(at) * (0.85 + 0.3 * u(`${kind}far`, i));
    add({ id: `${id}:${kind[0]}${i}`, kind, at, x: Math.round(view.x + Math.cos(a) * r), y: Math.round(view.y + Math.sin(a) * r), seed: hash32('bolt', id, kind, i) });
  }
  return Object.freeze(out.sort((a, b) => a.at - b.at).map(Object.freeze));
}
// 給遊戲伺服器的時刻表：只有會打到人的那幾次 [高峰後幾毫秒, x, y]
export const tableOf = (event, strikes) => ({ v: 1, id: event.id, from: event.phases.peak, hits: strikes.filter(s => s.kind === 'near').map(s => [s.at - event.phases.peak, s.x, s.y]) });
// 被打到會怎樣（伺服器決定；畫面和測試頁用同一條算預覽）。away：往哪邊退。正好站在落點上就往觀賞點的反方向（編號決定）
export function hitOf(strike, x, y) {
  if (strike.kind !== 'near') return null; const d = cells(strike, x, y); if (d > STORM.soft) return null;
  const a = d ? Math.atan2(y - strike.y, x - strike.x) : strike.seed / 4294967296 * TAU, hard = d <= STORM.hard;
  return { push: STORM.push[hard ? 0 : 1], fall: hard ? STORM.fall : 0, away: [Math.round(Math.cos(a)), Math.round(Math.sin(a))] };
}

// 這一刻要管的：正在閃的那一次、下一次會打在附近的。list 照時間排好，二分找位置
export function momentOf(list, ms) {
  let lo = 0, hi = list.length; while (lo < hi) { const m = (lo + hi) >> 1; if (list[m].at <= ms) lo = m + 1; else hi = m; }
  const past = list[lo - 1] ?? null, next = list[lo] ?? null;
  return { flash: past && ms - past.at < STORM.flash.in + STORM.flash.out ? past : null, omen: next?.kind === 'near' && next.at - ms <= STORM.omen ? next : null, index: lo };
}
// 火花 0～1：越靠近落點越強、越接近打下來越強；往外跑 5、6 格就沒了
export function omenAt(strike, x, y, ms) {
  const left = strike.at - ms; if (strike.kind !== 'near' || left <= 0 || left > STORM.omen) return 0;
  const d = Math.hypot(strike.x - x, strike.y - y); return clamp01((STORM.clear - d) / (STORM.clear - 1)) * (0.35 + 0.65 * ease(1 - left / STORM.omen));
}
// 閃光多亮 0～1：單閃，40 毫秒亮、350 毫秒退
export function flashOf(strike, ms, calm = false) {
  const F = STORM.flash, e = ms - strike.at; if (e < 0 || e >= F.in + F.out) return 0;
  return F[strike.kind] * (calm ? 0.5 : 1) * (e < F.in ? e / F.in : 1 - (e - F.in) / F.out);
}
// 雷聲：先光後聲。延遲、音量、低通照 odin-rain-audio.mjs thunder() 的原廠式子（每格 35 毫秒、最久 4 秒、越遠越悶）
export function thunderOf(strike, x, y) {
  const d = Math.hypot(strike.x - x, strike.y - y); return { delay: Math.min(4000, Math.max(50, d * 35)), dist: Math.min(70, d), power: strike.kind === 'cloud' ? 0.6 : 1 };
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
