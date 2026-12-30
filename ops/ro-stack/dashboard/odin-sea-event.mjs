// G8L-211 氣象事件在海上的樣子：颱風天大浪（高峰時每半分鐘左右一道打上岸，中間夾一道瘋狗浪）、夜光海。只有算式：事件＋伺服器時刻 → 幾個數字，每個人算出來都一樣；沒有事件就把原本的天氣原封不動還回去。不扣血、不影響掛機。
// 事件＝全服排程的那一筆（odin-weather-events.mjs）：{ id, kind: 'typhoon'｜'noctiluca', map, x, y, strength 0～1, phases: { announce, warn, peak, fade, clear }, rogueAt, eye: { from, until } }，時間都是毫秒（發布 → 警戒 → 高峰 → 減弱 → 解除）
// 哪一道浪、幾點打上岸、漫多遠、推誰往哪邊：只有 surges() 這一份。畫面（odin-sea-crash.mjs、odin-sea-surge.mjs）照它畫，遊戲伺服器照 surgeForces() 推人（odin-nature-force.mjs 的 typhoon 那一格）。
// 原廠對照：roBrowserLegacy 的天氣只有地圖旗標（雨、雪、雲），沒有海況，也沒有全服同一時間的事件。
import { WEATHER, hash32, pool, setWeatherEvents, weatherAt, wetOf } from './odin-gfx-sky.mjs';
import { smooth } from './odin-sea-swell.mjs';
const SEC = 1e3, RAD = Math.PI / 180, mix = (a, b, k) => a + (b - a) * k, unit = (...key) => hash32(...key) / 2 ** 32, pick = ([a, b], ...key) => mix(a, b, unit('surge', ...key));
// 漸強漸弱 0～1：發布到警戒先來三成、警戒到高峰長滿、減弱到解除收乾淨
export const ramp = (p, ms) => (ms < p.warn ? 0.3 * smooth(p.announce, p.warn, ms) : mix(0.3, 1, smooth(p.warn, p.peak, ms))) * (1 - smooth(p.fade, p.clear, ms));
// 長浪比風雨早到（漸強那段的兩成）、晚走（漸弱那段的四成）：真的颱風還很遠時，天沒變、岸邊的浪先大起來。看前後這段時間裡最強的那一刻
export const lead = p => 0.2 * (p.peak - p.announce), lag = p => 0.4 * (p.clear - p.fade), swellRamp = (p, ms) => ramp(p, Math.min(ms + lead(p), Math.max(ms - lag(p), (p.peak + p.fade) / 2)));
// 夜光海那一晚，海上至少有這麼大的浪（＝多雲的夜裡那種海況）：浪打碎了才發亮，晴天夜裡海幾乎是平的，碼頭邊亮的面積只剩六分之一左右。長浪從外海來，和當地有沒有風無關
export const GLOW_SWELL = 0.22;
// 颱風眼（事件表的 eye＝風停雨停的那一分多鐘）：0 眼外、1 眼裡；進去前 before 秒風雨就收小，出來 after 秒吹回來，wind 眼裡剩多少風。雲和天色讀 weather.eye（別處不要再算一次時間）；浪照打
// 依據：Bowditch《American Practical Navigator》2017 第 39 章 3909 節——眼牆一過，風一下掉到微風、雨停、雲薄得看得到太陽或星星、能見度變好，但浪仍從四面八方亂打；對面的牆一到，風從反方向一樣突然地吹回來
export const EYE = Object.freeze({ before: 15, after: 10, wind: 0.12 });
export const eyeAt = ({ eye }, ms) => (eye ? smooth(eye.from - EYE.before * SEC, eye.from, ms) * (1 - smooth(eye.until, eye.until + EYE.after * SEC, ms)) : 0);
const turned = ({ eye, phases: p }, ms, dir) => { const [x, y] = dir, a = eye ? Math.PI * smooth(eye.from, eye.until, ms) * (1 - smooth(p.fade, p.clear, ms)) : 0; return a ? [x * Math.cos(a) - y * Math.sin(a), x * Math.sin(a) + y * Math.cos(a)] : dir; }; // 風向趁眼裡沒風時轉過去，減弱那段再慢慢轉回原本的
// 浪漫得上去的直岸線：靠海那一排整排走得到、往裡十幾格都是平的（照 data/<圖>.gat 量）。at＝岸線、from～to＝沿岸哪一段（都是 x、z 座標，一格寬 1）、dir＝往陸地是 RO 的哪個方向、main＝平常的長浪比這段岸的正面偏幾度（瘋狗浪從另一邊來）
export const SHORES = Object.freeze({ alberta: Object.freeze([{ at: 216, from: 188, to: 204, dir: 2, main: 18 }, { at: 248, from: 33, to: 113, dir: 2, main: 18 }].map(Object.freeze)) }); // 碼頭最前端、東邊那條長堤
const STEP = [[0, 1], [-1, 1], [-1, 0], [-1, -1], [0, -1], [1, -1], [1, 0], [1, 1]], WIDE = 14; // STEP：RO 方向 0～7 往哪一格；WIDE：一道浪最多打上左右各幾格（再過去浪頭矮了，漫不上來）
// 這場事件的浪打在哪：離事件中心最近的那一段岸。o＝中間那一點、land＝往陸地、along＝沿著岸、half＝左右各幾格、free＝兩頭是碼頭邊（false＝岸還沒完，水自己收掉）
export function shoreOf({ map, x, y }) {
  let best = null, near = Infinity; for (const s of SHORES[map] ?? []) {
    const land = STEP[s.dir], across = land[0] !== 0, [u, v] = across ? [x, y] : [y, x], half = Math.min(WIDE, (s.to - s.from) / 2), c = Math.min(s.to - half, Math.max(s.from + half, v)), d = Math.hypot(u - s.at, v - c);
    if (d < near) { near = d; best = { o: across ? [s.at, c] : [c, s.at], land, along: [0 - land[1], land[0]], half, free: half < WIDE, dir: s.dir, main: s.main }; }
  } return best;
}
// 一道浪：every 幾秒一道、first 高峰後幾秒第一道、calm 瘋狗浪前後幾秒不來別道、gone 打上岸幾秒後換下一道、crest 前坡先漫過岸邊，浪頂晚幾毫秒到牆、ride 浪頭在海上每秒幾格、speed 上了岸每秒幾格、run 前幾成照這個速度跑（再來才慢下來）、sea 給伺服器的中心放在外海幾格、early 給伺服器的時刻提早幾秒：現場畫面一律晚 0.2 秒播（combat-timeline.mjs playbackDelayMs），畫面上才會是水到腳邊 0.1 秒左右站不住（下面那篇論文量到 0.10～0.16 秒）
// wade 岸邊的水多深（格，含氣泡；乘 tall）、thin 往裡每幾格薄掉六成；reach 漫到第幾格、tall 多高（1＝平常打玩家那一道）、slant 斜幾度打上岸、push 沖倒的人推幾格、shove 站不穩的人推幾格
export const SURGE = Object.freeze({ every: [28, 40], first: 12, calm: [30, 24], gone: 12, crest: 420, ride: 9, speed: 8, run: 0.72, sea: 60, early: 0.12, wade: 0.68, thin: 7.9, plain: Object.freeze({ reach: [7.6, 8.8], tall: [0.8, 1], slant: [-4, 4], push: 4, shove: 2 }), rogue: Object.freeze({ reach: [11, 11], tall: [1.2, 1.4], slant: [8, 16], push: 5, shove: 3 }) });
// 多深會被沖倒。依據：Van der Meer、Steendam、Bruce、Klein Breteler 2022（doi 10.48438/jchs.2022.0015，表 3）：78 公斤的志願者站在每秒 5～6 公尺的越浪水流裡逐格量，去掉氣泡的水厚 0.13 公尺起腳滑、0.17 退半公尺到一公尺、0.19～0.20 整個人沖走；同一篇：看起來的厚度有三到五成是氣泡。cell：一格幾公尺（人高 2.4 格）
export const STAND = Object.freeze({ cell: 0.7, air: 0.35, slip: 0.13, swept: 0.19 });
export const wadeAt = (tall, d) => SURGE.wade * tall * Math.exp(-Math.max(0, d) / SURGE.thin); // 水漫過往裡第 d 格那一下最深幾格（含氣泡）
const within = (tall, metres) => Math.max(0, Math.round(SURGE.thin * Math.log(wadeAt(tall, 0) * STAND.cell * (1 - STAND.air) / metres))); // 離岸幾格以內至少這麼深
const kept = new WeakMap(); // 一場事件算一次
export function surges(event) {
  if (kept.has(event)) return kept.get(event); const { id, strength = 1, phases: p, rogueAt = null } = event, shore = shoreOf(event), out = [];
  const add = (at, key, K, rogue) => { const tall = pick(K.tall, id, key, 'tall') * mix(0.7, 1, strength); out.push(Object.freeze({ id: `${id}:${key}`, at, rogue, shore, reach: pick(K.reach, id, key, 'reach'), tall, slant: pick(K.slant, id, key, 'slant') * (rogue && shore?.main > 0 ? -1 : 1), near: Math.max(2, within(tall, STAND.swept)), push: K.push, mid: within(tall, STAND.slip), shove: K.shove })); }; // near 格內＝沖倒（岸邊那兩格是浪頭直接砸下來的地方，一定倒）、mid 格內＝推退、再過去頂多被潑到
  for (let at = p.peak + SURGE.first * SEC, i = 0; at < p.fade; at += Math.round(pick(SURGE.every, id, i, 'gap') * SEC), i++) if (rogueAt === null || at < rogueAt - SURGE.calm[0] * SEC || at > rogueAt + SURGE.calm[1] * SEC) add(at, i, SURGE.plain, false);
  if (rogueAt !== null) add(rogueAt, 'r', SURGE.rogue, true); kept.set(event, out.sort((a, b) => a.at - b.at)); return out;
}
export const inland = ({ o, land, along }, x, z) => [(x - o[0]) * land[0] + (z - o[1]) * land[1], (x - o[0]) * along[0] + (z - o[1]) * along[1]]; // 那一點離岸邊幾格（往陸地為正）、沿著岸偏多少
export const late = (w, side) => side * Math.tan(w.slant * RAD) / SURGE.ride; // 斜著打上來：沿岸偏 side 格的地方晚幾秒
export const frontAt = (reach, t) => { const run = SURGE.run * reach, rest = reach - run, s = run / SURGE.speed; return t <= 0 ? 0 : t < s ? SURGE.speed * t : reach - rest * Math.exp(-SURGE.speed * (t - s) / rest); }; // 漫過岸邊 t 秒後，水的前緣到第幾格
// 給遊戲伺服器的動作（E:/codex-task-data/g211-nature-force/伺服器約定.md 第 2 節「衝退」）：整排同時打到，離岸越遠越晚；瘋狗浪斜著來，沿岸切四段各算各的時刻
export function surgeForces(event) {
  const out = []; for (const w of surges(event)) {
    const s = w.shore; if (!s) continue; const n = w.rogue ? 4 : 1, size = 2 * s.half / n; for (let i = 0; i < n; i++) {
      const s0 = -s.half + i * size, s1 = s0 + size, at = Math.round(w.at + (late(w, (s0 + s1) / 2) - (SURGE.sea + 0.5) / SURGE.speed - SURGE.early) * SEC), box = (a, b) => { const c = [[s0, a], [s1, b]].map(([u, d]) => [0, 1].map(k => s.o[k] + s.along[k] * u + s.land[k] * d)), lo = [0, 1].map(k => Math.round(Math.min(c[0][k], c[1][k]))), hi = [0, 1].map(k => Math.round(Math.max(c[0][k], c[1][k])) - 1); return [...lo, ...hi]; };
      const [x, y] = [0, 1].map(k => Math.floor(s.o[k] - s.land[k] * SURGE.sea + (s.land[k] < 0 ? 0 : -1) * Math.abs(s.land[k]))), hit = { act: 'gust', at, speed: SURGE.speed, dir: s.dir, x, y };
      out.push({ ...hit, box: box(0, w.near), cells: w.push, fall: true }); if (w.mid > w.near) out.push({ ...hit, box: box(w.near, w.mid), cells: w.shove });
    }
  } return out;
}
// 這張圖這一刻的天氣疊上事件。風、雨、雲、霧往暴風推過去，海、玻璃、天空讀的是同一份，不必各接一次；多一格 sea 給海面：{ ms 這一刻, swell 至少多大的浪, glow 夜光多亮, surge 下一道打上岸的大浪 }
// was(時刻)＝那一刻原本的天氣：事件從頭到尾只從「發布那一刻的天氣」推到暴風、再退到「解除那一刻的天氣」，中間原本的天氣換了也不會跳
export function withEvents(list, map, ms, now, was) {
  let out = now; for (const e of list) {
    const p = e.phases; if (e.map !== map || ms < p.announce - lead(p) || ms >= p.clear + lag(p)) continue; if (out === now) out = { ...now, sea: { ms, swell: 0, glow: 0, surge: null } }; const { sea } = out, strength = e.strength ?? 1, k = ramp(p, ms);
    if (e.kind === 'noctiluca') { sea.glow = Math.max(sea.glow, k * strength); sea.swell = Math.max(sea.swell, GLOW_SWELL * swellRamp(p, ms)); continue; } if (e.kind !== 'typhoon') continue;
    sea.swell = Math.max(sea.swell, swellRamp(p, ms) * mix(0.7, 1, strength)); sea.surge = surges(e).find(w => ms < w.at + SURGE.gone * SEC) ?? null; if (k <= 0) continue;
    const from = ms < (p.peak + p.fade) / 2 ? was(Math.min(ms, p.announce)) : was(Math.max(ms, p.clear)); for (const key of Object.keys(WEATHER.storm)) out[key] = mix(from[key], mix(WEATHER.rain[key], WEATHER.storm[key], strength), k);
    Object.assign(out, { kind: 'storm', prevKind: from.kind, blend: k, wet: Math.max(from.wet, wetOf(out.rain)), puddle: Math.max(from.puddle, pool(out.rain, ms - p.warn)) });
    const calm = eyeAt(e, ms); out.eye = calm; out.windDir = turned(e, ms, now.windDir); out.rain *= 1 - calm; out.fog *= 1 - calm; out.wind = mix(out.wind, EYE.wind, calm); // 地面照樣是濕的
  }
  return out;
}
// 接上全服排程：list(地圖, 時刻) → 這時候的事件。天氣、海面、玻璃、天空就都跟著
let watched = () => []; export const watchEvents = list => { watched = list; setWeatherEvents((map, ms, now) => withEvents(list(map, ms), map, ms, now, t => weatherAt(map, t))); };
export const blowing = (map, ms) => watched(map, ms).some(e => e.map === map && e.kind !== 'noctiluca' && ms >= e.phases.warn && ms < e.phases.clear); // 這張圖現在有會推人的天氣嗎（夜光海只是看的）
// 試看（?event=typhoon｜glow，預設關）：進到一張圖就從頭跑一次，三分多鐘看完——發布 20 秒、漸強 20 秒、高峰兩分鐘（三道大浪、夾一道瘋狗浪、最後 20 秒颱風眼）、漸弱 40 秒
export const trial = (kind, seen = {}) => (map, ms) => [seen[map] ??= { id: `try-${kind}`, kind: kind === 'glow' ? 'noctiluca' : kind, map, x: 213, y: 196, strength: 1, phases: { announce: ms, warn: ms + 20e3, peak: ms + 40e3, fade: ms + 160e3, clear: ms + 200e3 }, rogueAt: kind === 'glow' ? null : ms + 100e3, eye: kind === 'glow' ? null : { from: ms + 125e3, until: ms + 145e3 } }];
