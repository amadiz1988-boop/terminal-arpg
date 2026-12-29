// G8L-211 雲會飄（使用者 12/29：「天空有雲的話目前不會湧動、不會飄動；能不能自然、緩緩、無限接近真實地移動，並搭配影子」）。天空還是同一張照片（odin-sky.mjs），不多下載也不多佔顯示記憶體。
// 做法是遊戲常用的 flow map（虛幻 Paragon 的天空、Unity HDRP 的雲層）：視線投到一片水平的雲層上，往風的方向位移再回頭讀照片 → 頭頂快、地平線慢，頂點不打轉。照片只有一張、不能一直往前移，所以兩段接力。改了兩個地方：
//   1. 接力時一般是兩張半透明疊起來，看得到重影；這裡照雲的厚薄換：薄的先散、厚的最後散，新的雲從最厚的地方先長出來；一處一處輪流換、每處換上二十幾秒，不會整片天一起變。
//   2. 太陽在照片裡不能跟著走：太陽那一小圈用照片原樣，飄著的雲讀到照片裡的太陽就改讀旁邊 40 度的雲（試過離太陽越近位移越小：旁邊的雲被扯成一條條）；藍天的漸層和太陽的光暈另外用一條算式記著（BACK，離線擬合），讀到別處的顏色先除掉那裡的、再乘回這裡的。
// 全服同一刻看到一樣的雲：走到哪由「地圖氣候＋伺服器時刻」直接算出來，不逐格累加。地上的雲影（odin-gfx.mjs cloudPos）用同一個風向、同一個速度。
import { SEGMENT, WEATHER, boundary, gameSun, hash32, segmentAt, weatherAt, climateOf } from './odin-gfx-sky.mjs';

// span：一段走多遠（雲層高度的幾倍；0.7 時接力只有十幾秒，看得出換了一張）；cross：最後幾成和下一段接力；high／low：雲層多高（格；暴風雨的雲低，看起來就快）；side：每一段往旁邊錯開多少（不會每一輪都一樣）
export const CLOUDS = Object.freeze({ span: 1.6, cross: 0.8, high: 240, low: 130, side: 0.3, churn: Object.freeze([0.022, 0.05]) });
export const cloudPace = w => 1.5 + 4.25 * w.wind; // 地上的雲影每秒走幾格（以前是 1.5＋5×陣風，陣風平均 0.85 倍：平均速度不變，只是不再跟著陣風忽快忽慢）
const lowOf = w => (w.rain > 1 ? 1 : 0), heightOf = w => CLOUDS.high + (CLOUDS.low - CLOUDS.high) * lowOf(w), flow = w => cloudPace(w) / heightOf(w) / CLOUDS.span; // flow：每秒走幾段
const smooth = x => { const t = Math.min(1, Math.max(0, x)); return t * t * (3 - 2 * t); }, gone = x => (x >= 1 ? x - 0.5 : x <= 0 ? 0 : x ** 3 - x ** 4 / 2); // gone：smooth 從 0 積到 x
const sideOf = id => [0, 1].map(k => (hash32('cl', id, k) / 4294967296 * 2 - 1) * CLOUDS.side);
let kept = null; // 這一段天氣（20～60 分鐘）的常數
function leg(map, ms) {
  const k = segmentAt(ms), climate = climateOf(map); if (kept?.k === k && kept.climate === climate) return kept;
  const at = weatherAt(map, ms), a = WEATHER[at.prevKind], b = WEATHER[at.kind], from = boundary(k), blend = SEGMENT.blendMs / 1000, raw = s => flow(a) * s + (flow(b) - flow(a)) * blend * gone(s / blend), all = raw((boundary(k + 1) - from) / 1000);
  const wind = j => hash32('d', climate, j) / 4294967296 * Math.PI * 2, w0 = wind(k - 1), w1 = wind(k); // 風向：同 weatherAt（那邊一秒才算一次，飄著的雲會一格一格跳）
  return kept = { k, climate, a, b, from, blend, raw, whole: Math.max(1, Math.round(all)) / all, n: Math.max(1, Math.round(all)), w0, turn: Math.atan2(Math.sin(w1 - w0), Math.cos(w1 - w0)) }; // whole：整段天氣剛好走完整數段，換天氣那一刻接得上
}
// 雲的時鐘（使用者 12/29：「不絲滑、一格一格」）：照畫面的時間 t 一格一格往前，伺服器時刻 real 只當目標，差多少就走快或走慢一點（最多 5%）追上：對時、頁面忙都不會讓雲跳或倒退。
// 差超過 20 秒才直接改（第一次收到伺服器時刻）。手機睡著時 performance.now 會停，用裝置時鐘 wall 補那一段；伺服器時刻要等下一包才會跟上，等到之前（最多一分鐘）不理它
export function cloudClock() {
  let at = null, t0 = 0, w0 = 0, woke = -Infinity;
  return (t, real, wall) => {
    if (at === null) at = real;
    else {
      let dt = Math.max(0, t - t0); const nap = wall - w0 - dt; if (nap > 1000) { dt += nap; woke = t; }
      at += dt; const late = real - at; if (late > -1000) woke = -Infinity;
      if (t - woke < 60000) { /* 等伺服器時刻跟上 */ } else if (Math.abs(late) > 20000) at = real; else at += dt * Math.min(0.05, Math.max(-0.05, late / 4000));
    }
    t0 = t; w0 = wall; return at;
  };
}
const RAD = Math.PI / 180, azimuth = ms => gameSun(ms).az * RAD, around = x => Math.atan2(Math.sin(x), Math.cos(x));
export const sunFlat = ms => { const a = azimuth(ms); return [Math.sin(a), 0, Math.cos(a)]; }; // 太陽的方位（畫面的 x、z）：照片跟著它轉，每一格算（以前每秒一次，正午一次轉 0.14 度，雲就每秒倒退一下）
// 這一刻：dir 風向（畫面的 x、z）、pace 雲影每秒幾格、a／b 舊的與新的那一段位移多少、mix 接力到幾成、churn 湧動多大、turn 兩段開始以後照片跟著太陽轉了幾度（弧度；雲不跟太陽走，要轉回來）。forced：驗收時固定一種天氣（風向照當時的）
export function cloudRide(map, ms, forced = null) {
  const g = leg(map, ms), s = (ms - g.from) / 1000, share = smooth(s / g.blend), ang = g.w0 + g.turn * share, dir = [Math.cos(ang), Math.sin(ang)], w = forced && WEATHER[forced], of = f => (w ? f(w) : f(g.a) + (f(g.b) - f(g.a)) * share);
  const at = w ? flow(w) * (ms / 1000 % 1e6) : g.raw(s) * g.whole, i = Math.floor(at), p = at - i, id = j => (w ? `f/${j}` : j >= g.n ? `${g.k + 1}/0` : `${g.k}/${j}`);
  const place = (q, j) => { const go = (q - 0.5) * CLOUDS.span, off = sideOf(id(j)); return [dir[0] * go + off[0], dir[1] * go + off[1]]; };
  const rate = (w ? flow(w) : of(flow) * g.whole) / 1000, sun = azimuth(ms), turned = j => around(sun - azimuth(ms + (j - at) / rate));
  return { dir, turn: [turned(i), turned(i + 1)], pace: of(cloudPace), a: place(p + CLOUDS.cross / 2, i), b: place(p - 1 + CLOUDS.cross / 2, i + 1), mix: Math.max(0, (p - 1 + CLOUDS.cross) / CLOUDS.cross), churn: CLOUDS.churn[0] + (CLOUDS.churn[1] - CLOUDS.churn[0]) * of(lowOf), at, i };
}
