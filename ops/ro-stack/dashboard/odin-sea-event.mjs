// G8L-211 氣象事件在海上的樣子：颱風天大浪（高峰時偶爾夾一道瘋狗浪）、夜光海。只有算式：事件＋伺服器時刻 → 幾個數字，每個人算出來都一樣；沒有事件就把原本的天氣原封不動還回去。只是看得到的效果，不扣血、不影響掛機。
// 事件由全服排程給：{ id, kind: 'typhoon'｜'glow', map, x, y, strength 0～1, at: { forecast, watch, peak, fade, end } }（毫秒；預報 → 警戒 → 高峰 → 減弱 → 解除）
// 原廠對照：roBrowserLegacy 的天氣只有地圖旗標（雨、雪、雲），沒有海況，也沒有全服同一時間的事件。
import { WEATHER, hash32, pool, setWeatherEvents, weatherAt, wetOf } from './odin-gfx-sky.mjs';
import { smooth } from './odin-sea-swell.mjs';
const MIN = 60e3, mix = (a, b, k) => a + (b - a) * k, unit = (...key) => hash32(...key) / 2 ** 32;
// 漸強漸弱 0～1：預報到警戒先來三成、警戒到高峰長滿、減弱到解除收乾淨
export const ramp = (at, ms) => (ms < at.watch ? 0.3 * smooth(at.forecast, at.watch, ms) : mix(0.3, 1, smooth(at.watch, at.peak, ms))) * (1 - smooth(at.fade, at.end, ms));
// 長浪比風雨早到（漸強那段的兩成）、晚走（漸弱那段的四成）：真的颱風還很遠時，天沒變、岸邊的浪先大起來。看前後這段時間裡最強的那一刻
export const lead = at => 0.2 * (at.peak - at.forecast), lag = at => 0.4 * (at.end - at.fade), swellRamp = (at, ms) => ramp(at, Math.min(ms + lead(at), Math.max(ms - lag(at), (at.peak + at.fade) / 2)));
// 瘋狗浪（NOAA：高過周圍的浪兩倍、從別的方向來、前面有很深的波谷）：只在高峰，約五分鐘一道。hit 撞上的時刻、turn 比主浪向偏幾度、tall 多高（1＝平常打玩家那一道）、gone 撞上後多久換下一道
export const ROGUE = Object.freeze({ every: 5 * MIN, turn: [24, 38], tall: [1.2, 1.4], gone: 12e3 });
export function rogues({ id, strength = 1, at }) {
  const span = at.fade - at.peak, n = Math.max(1, Math.round(span / ROGUE.every)), pick = ([a, b], ...key) => mix(a, b, unit('rogue', id, ...key));
  return Array.from({ length: n }, (_, i) => ({ id: `${id}:${i}`, hit: at.peak + (i + 0.2 + 0.6 * unit('rogue', id, i)) * span / n, turn: pick(ROGUE.turn, i, 'turn'), tall: pick(ROGUE.tall, i, 'tall') * mix(0.7, 1, strength) }));
}
// 這張圖這一刻的天氣疊上事件。風、雨、雲、霧往暴風推過去，海、玻璃、天空讀的是同一份，不必各接一次；多一格 sea 給海面：{ ms 這一刻, swell 至少多大的浪, glow 夜光多亮, rogue 下一道瘋狗浪 }
// was(時刻)＝那一刻原本的天氣：事件從頭到尾只從「預報那一刻的天氣」推到暴風、再退到「解除那一刻的天氣」，中間原本的天氣換了也不會跳
export function withEvents(list, map, ms, now, was) {
  let out = now; for (const e of list) {
    if (e.map !== map || ms < e.at.forecast - lead(e.at) || ms >= e.at.end + lag(e.at)) continue; if (out === now) out = { ...now, sea: { ms, swell: 0, glow: 0, rogue: null } }; const { sea } = out, strength = e.strength ?? 1, k = ramp(e.at, ms);
    if (e.kind === 'glow') { sea.glow = Math.max(sea.glow, k * strength); continue; } if (e.kind !== 'typhoon') continue;
    sea.swell = Math.max(sea.swell, swellRamp(e.at, ms) * mix(0.7, 1, strength)); sea.rogue = rogues(e).find(w => ms < w.hit + ROGUE.gone) ?? null; if (k <= 0) continue;
    const from = ms < (e.at.peak + e.at.fade) / 2 ? was(Math.min(ms, e.at.forecast)) : was(Math.max(ms, e.at.end)); for (const key of Object.keys(WEATHER.storm)) out[key] = mix(from[key], mix(WEATHER.rain[key], WEATHER.storm[key], strength), k);
    Object.assign(out, { kind: 'storm', prevKind: from.kind, blend: k, wet: Math.max(from.wet, wetOf(out.rain)), puddle: Math.max(from.puddle, pool(out.rain, ms - e.at.watch)) });
  }
  return out;
}
// 接上全服排程：list(地圖, 時刻) → 這時候的事件。天氣、海面、玻璃、天空就都跟著
export const watchEvents = list => setWeatherEvents((map, ms, now) => withEvents(list(map, ms), map, ms, now, t => weatherAt(map, t)));
// 試看（?event=typhoon｜glow，預設關）：進到一張圖就從頭跑一次，三分多鐘看完——預報 20 秒、漸強 20 秒、高峰兩分鐘（夾一道瘋狗浪）、漸弱 40 秒
export const trial = (kind, seen = {}) => (map, ms) => [seen[map] ??= { id: `try-${kind}`, kind, map, strength: 1, at: { forecast: ms, watch: ms + 20e3, peak: ms + 40e3, fade: ms + 160e3, end: ms + 200e3 } }];
