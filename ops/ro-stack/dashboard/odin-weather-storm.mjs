// G8L-211 雷暴互動（純函式）：什麼時候打、打在哪、誰身上冒火花、多近會被震到。輸入一筆事件（odin-weather-events.mjs 的樣子：id、x、y、view、phases），
// 時間點與落點只由事件編號和 hash32 算，頁面和網頁伺服器（推人的表，odin-nature-force.mjs）算出來是同一份。沒有畫面、不連線、沒有計時器；畫面在 odin-gfx-bolt.mjs（閃電、閃光）與 odin-gfx-storm.mjs（火花、焦痕、煙）。
// 平常下雨的雷（odin-gfx-thunder.mjs）不動；事件期間它停下來（ownThunder），免得兩套一起閃。
// 三種閃光：near＝打在觀賞點附近的空地（先有預兆）；far＝遠處一條從雲到地的閃電；cloud＝只有雲裡亮一側（真實影片裡大多數是這種）。任兩次至少隔 GAP，不連閃。
import { hash32 } from './odin-gfx-sky.mjs';

export const STORM = Object.freeze({
  gap: 3200, // 任兩次閃光至少隔幾毫秒（底線 3 秒）
  near: Object.freeze([20e3, 40e3]), far: Object.freeze([26e3, 44e3]), cloud: Object.freeze([5e3, 9e3]), // 各隔多久一次
  reach: Object.freeze([3, 15]), apart: 4, most: 40, // near 離觀賞點幾格；和上一次至少差幾格；一場最多幾次（推人的表一場最多 96 筆、一次兩筆）
  dist: Object.freeze([80, 38]), side: 40, // side：遠處的雷偏離現場方向最多幾度； far 的距離：剛警戒時 → 高峰時（減弱期再退回去），所以閃光和雷聲越隔越短
  omen: 3000, clear: 6, // 打到前多久開始冒火花；離落點幾格以上就沒有火花
  hard: 2, soft: 4, push: Object.freeze([3, 1]), rest: 30e3, // 2 格內震退 3 格＋跌倒；3～4 格推 1 格；同一個人 30 秒最多一次（伺服器決定誰、推到哪）
  flinch: 12, // 幾格內的居民嚇一跳
  scorch: 90e3, // 焦痕留多久
  flash: 420, // 閃光多久（odin-gfx-bolt.mjs BOLT.ms）
  lamp: Object.freeze({ up: 5, reach: 15, rgb: Object.freeze([1.5, 1.6, 2]) }), // 落點的光：一盞真的燈，離地幾格、照多遠、多亮
});
const TAU = Math.PI * 2, clamp01 = x => Math.min(1, Math.max(0, x)), ease = x => { const t = clamp01(x); return t * t * (3 - 2 * t); };
export const cells = (a, x, y) => Math.max(Math.abs(a.x - x), Math.abs(a.y - y)); // 遊戲的距離：斜的也算一格

// 不看地形：網頁伺服器手上沒有地圖檔，頁面要和它算出同一份。打在屋頂、牆上就是打在屋頂上（那裡不留焦痕）
export function strikesOf(event) {
  const { id, view, phases: p } = event, u = (what, i) => hash32('storm', id, what, i) / 4294967296, span = ([a, b], what, i) => Math.round(a + u(what, i) * (b - a));
  const out = [], add = s => { if (out.every(o => Math.abs(o.at - s.at) >= STORM.gap)) out.push(s); };
  const toward = Math.atan2(event.y - view.y, event.x - view.x); let last = null; // 遠處的雷在事件那一側，抬頭就看得到
  for (let i = 0, at = p.peak + span([4e3, 12e3], 'first', 0); at < p.fade - 5e3 && i < STORM.most; at += span(STORM.near, 'near', i++)) {
    for (let k = 0; k < 24; k++) {
      const a = u(`angle${k}`, i) * TAU, r = STORM.reach[0] + Math.sqrt(u(`reach${k}`, i)) * (STORM.reach[1] - STORM.reach[0]), x = Math.round(view.x + Math.cos(a) * r), y = Math.round(view.y + Math.sin(a) * r);
      if (last && cells(last, x, y) < STORM.apart) continue;
      last = { id: `${id}:n${i}`, kind: 'near', at, x, y, seed: hash32('bolt', id, 'n', i) }; add(last); break;
    }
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
  return { flash: past && ms - past.at < STORM.flash ? past : null, omen: next?.kind === 'near' && next.at - ms <= STORM.omen ? next : null, index: lo };
}
// 火花 0～1：越靠近落點越強、越接近打下來越強；往外跑 5、6 格就沒了
export function omenAt(strike, x, y, ms) {
  const left = strike.at - ms; if (strike.kind !== 'near' || left <= 0 || left > STORM.omen) return 0;
  const d = Math.hypot(strike.x - x, strike.y - y); return clamp01((STORM.clear - d) / (STORM.clear - 1)) * (0.35 + 0.65 * ease(1 - left / STORM.omen));
}
// 推人的表（格式：伺服器 repo docs/g211/nature-force-contract.md 第 6 節「雷暴」）：每道兩筆，先寫的先算；兩筆都打到的人只算第一筆
export const stormForces = event => strikesOf(event).filter(s => s.kind === 'near').flatMap(({ at, x, y }) => [
  { act: 'gust', at, x, y, r: STORM.hard, dir: 'out', cells: STORM.push[0], fall: true, rest: STORM.rest }, { act: 'gust', at, x, y, r: STORM.soft, dir: 'out', cells: STORM.push[1], rest: STORM.rest }]);

// 雷要來之前風先變：高峰前 40 秒起，8 秒內轉向，接著一陣強風。turn：轉幾弧度；gust：再加幾成風（接的人拿去改雨的方向）
export function outflowOf(event, ms) {
  const t = (ms - event.phases.peak + 40e3) / 1000; if (t <= 0 || ms >= event.phases.clear) return { turn: 0, gust: 0 };
  const way = hash32('storm', event.id, 'turn', 0) % 2 ? 1 : -1, back = ease((event.phases.clear - ms) / 60e3); return { turn: way * 2.1 * ease(t / 8) * back, gust: (t < 20 ? ease(t / 4) : 1 - 0.7 * ease((t - 20) / 20)) * back };
}
