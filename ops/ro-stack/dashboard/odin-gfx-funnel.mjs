// G8L-211 氣象三：龍捲風、水龍捲、塵捲風（只有畫面，不碰數值）。沙塵暴牆在 odin-gfx-dustwall.mjs，共用這裡的雜訊表、深度淡出與狀態還原。
// 真實樣貌照 docs/WEATHER_REFERENCE_RESEARCH.md 第 4 節：漏斗中空、由雲往下長、底部塵土（水龍捲是噴霧環）、消散前細長扭曲（繩狀）；塵捲風晴天、小、沒有雲。
// 做法：一次 drawArrays 畫完「地面暗影＋雲底＋塵裙＋漏斗」的旋轉面網格（內外兩層壁都畫，由遠到近排好，所以真的看得到中空），一次畫完繞圈的塵土與碎屑。共 2 次。
//   頂點全由 gl_VertexID 算（同 odin-gfx-weather.mjs），CPU 每格只送二十來個 uniform；雜訊表 128×128 開事件時算一次，不下載任何東西。
// 任何時間點進場：樣子＝f(事件, 現在時刻)，沒有累積狀態；捲動量在 CPU 用雙精度取餘數再送，開多久都不抖。
// 座標：x、z 是 Legacy 世界座標（格），高度一律「往上為正」；著色器最後才換成 Legacy 的 y 往下。
const NL = JSON.parse('"\\n"'); // a line break the stage bundler does not fold into a literal one (odin-dof.mjs)
export const LOOP = 600; // 秒：所有循環動作的共同週期（每種速度都是這段時間裡的整數圈，繞回來接得上）
export const NOISE_SIZE = 128;
const TAU = Math.PI * 2, clamp = (x, a = 0, b = 1) => Math.min(b, Math.max(a, x)), mix = (a, b, t) => a + (b - a) * t, fract = x => x - Math.floor(x);
export const smooth = (a, b, x) => { const t = clamp((x - a) / (b - a)); return t * t * (3 - 2 * t); };

// height 高、base／top 漏斗上下半徑（格）、flare 喇叭口曲線、skirt [底半徑倍率, 頂半徑倍率, 高]、disc 地面暗影半徑、deck 雲底半徑、dense 壁厚、
import { BUILDS, walkAt } from './odin-gfx-funnel-path.mjs';
// spin 每秒轉幾圈、rise 花紋每秒往上幾張、span 整場事件沿風向走多遠、puff [顆數, 最小, 最大, 揚多高, 噴霧 0/1]、bits 碎屑顆數。
export const FUNNELS = Object.freeze({
  tornado: Object.freeze({ dark: 1, height: 46, base: 1.9, top: 8.5, flare: 2.1, skirt: Object.freeze([1.6, 4.6, 9]), disc: 7.5, deck: 74, dense: 1.5, spin: 0.42, rise: 0.16, span: 44, puff: Object.freeze([80, 1.4, 3.7, 9, 0]), bits: 70,
    colour: Object.freeze([0.5, 0.5, 0.49]), dust: Object.freeze([0.46, 0.38, 0.29]), shade: Object.freeze([0.16, 0.13, 0.1]) }),
  spout: Object.freeze({ dark: 0.75, height: 44, base: 0.85, top: 5.2, flare: 3.2, skirt: Object.freeze([2.1, 3.8, 4.6]), disc: 13, deck: 62, dense: 0.62, spin: 0.5, rise: 0.22, span: 36, puff: Object.freeze([56, 0.9, 2.2, 3.8, 1]), bits: 40,
    colour: Object.freeze([0.66, 0.71, 0.75]), dust: Object.freeze([0.95, 0.94, 0.92]), shade: Object.freeze([0.05, 0.13, 0.18]) }),
  devil: Object.freeze({ dark: 0, height: 11, base: 1.5, top: 2.5, flare: 1.25, skirt: Object.freeze([1.1, 3, 1.5]), disc: 4.4, deck: 0, dense: 1.9, spin: 0.8, rise: 0.42, span: 30, puff: Object.freeze([64, 0.5, 1.3, 3.4, 0]), bits: 26, // 底直徑 2.5 格、頂 4 格：一根實心的塵柱，中間濃、邊緣整圈化開（對照表：底部最濃、邊緣毛、沒有清楚的殼）
    colour: Object.freeze([0.86, 0.67, 0.44]), dust: Object.freeze([0.72, 0.58, 0.41]), shade: Object.freeze([0.3, 0.22, 0.14]) }),
});
// 沙漠（theme 'desert'）：整根柱子到三分之二高以上都是沙土色，再往上才回到雲的灰（實拍量測見 docs/weather-funnel/README.md）。sandy 沙色比平常多帶多高（0～1 高度）
export const DESERT = Object.freeze({ sandy: 0.42, soil: Object.freeze([0.54, 0.42, 0.31]) });
// 場地外觀（使用者 12/29：「用丙可以，但要因應場地變化，水龍捲不可能是黑影，沙漠會裹著一層沙」）：同一支程式只換這四個數，走過不同地面時照比例混。
// [裹沙多濃, 沙往上到多高（高度比例）, 管狀（中間透、兩側實）, 多亮（0 深色剪影、1 水氣灰白）]；真片依據見 docs/weather-funnel/README.md「場地外觀」
export const GROUNDS = Object.freeze({ land: Object.freeze([0.6, 0.14, 0, 0]), sand: Object.freeze([1, 0.56, 0, 0]), sea: Object.freeze([0, 0.1, 1, 1]) });
// 腳下是什麼：groundOf(x, z) → { kind: 'land'|'sand'|'sea', soil?: [r, g, b] }（接線那邊查地圖）。取走過的路最近 6 秒的 24 點平均，所以慢慢過渡，而且只看時間、大家看到的一樣；沒給就看 theme 與種類。
export function groundLook(ev, now, theme, groundOf, plain) {
  const own = { kind: ev.kind === 'spout' ? 'sea' : theme === 'desert' ? 'sand' : 'land', soil: ev.soil ?? (theme === 'desert' ? DESERT.soil : plain) }, look = [0, 0, 0, 0], soil = [0, 0, 0]; let sea = 0, dry = 0; const N = groundOf ? 24 : 1;
  for (let i = 0; i < N; i++) { const p = groundOf && funnelAt(ev, Math.max(ev.start, now - i * 6000 / N))?.pos, g = (p && groundOf(p[0], p[1])) || own, G = GROUNDS[g.kind]; G.forEach((v, k) => { look[k] += v / N; }); if (g.kind === 'sea') sea += 1 / N; else { dry++; (g.soil ?? own.soil).forEach((v, k) => { soil[k] += v; }); } }
  const s = dry ? soil.map(v => v / dry) : own.soil, grass = smooth(-0.08, 0, s[1] - s[0]); // 捲起來的是草底下的土，不是綠煙：越綠越往土色靠，亮度不變
  return { look, sea, soil: [s[0], mix(s[1], s[0] * 0.84, grass), mix(s[2], s[0] * 0.62, grass)] };
}
// 同一趟、同四分之一秒只算一次（24 點各隔 0.25 秒，所以過渡的階數不變）
export function landKeep() { let key = null, kept = null; return (ev, now, theme, groundOf, plain) => { const tick = Math.floor(now / 250), k = `${ev.id}|${tick}|${theme}|${ev.soil}|${plain}`; if (k !== key || ev.id === undefined) { kept = groundLook(ev, tick * 250, theme, groundOf, plain); key = k; } return kept; }; }
// 三級降級＋第 4 級（粒子 0，只剩最粗的網格）。seg 一圈幾格、rows 漏斗上下幾格、part 粒子比例、fine 是否讀第二層雜訊、cover 塵團最多疊滿畫面幾次（puffBudget）。
export const FUNNEL_TIERS = Object.freeze([
  Object.freeze({ seg: 48, rows: 44, part: 1, fine: 1, cover: 0.5 }), Object.freeze({ seg: 44, rows: 34, part: 0.6, fine: 1, cover: 0.4 }),
  Object.freeze({ seg: 28, rows: 22, part: 0.3, fine: 0, cover: 0.18 }), Object.freeze({ seg: 14, rows: 12, part: 0, fine: 0, cover: 0 }),
]);
// odin-gfx.mjs 的 LEVEL（1 全開～4 全部原廠）→ 第幾檔；效能模式至少第三檔；其他值＝不畫。
export const funnelLevel = (level, performanceMode) => (level >= 1 && level <= 4 ? Math.max(Math.floor(level) - 1, performanceMode ? 2 : 0) : -1);
export const funnelPhase = u => (u < 0.2 ? '形成' : u < 0.62 ? '成熟' : u < 0.85 ? '減弱' : '消散');
// 事件進度 0～1；還沒開始、已經結束、時間不對＝null。
export function progressOf(event, now) {
  const u = (now - event?.start) / (event?.end - event?.start);
  return u >= 0 && u < 1 ? u : null;
}
// 這一刻的樣子（每個值都是 0～1 上下的比例）：down 漏斗從雲往下長了多少、grow 塵捲風從地面往上長了多少、dust 底部塵土、width 粗細、bend 彎曲、deck 雲底、gone 散成一段一段、alpha 整體。
export function funnelLook(kind, strength, u) {
  const K = FUNNELS[kind], s = clamp(Number(strength) || 0);
  if (!K || !(s > 0) || !(u >= 0 && u < 1)) return null;
  const weak = smooth(0.6, 0.86, u), devil = kind === 'devil', spout = kind === 'spout', gone = spout ? 0 : smooth(0.84, 0.995, u);
  return {
    alpha: smooth(0, 0.2, s) * smooth(0, 0.05, u) * (1 - smooth(spout ? 0.955 : 0.93, 0.998, u)),
    size: mix(0.72, 1, s),
    down: devil ? 1 : smooth(0.02, spout ? 0.24 : 0.2, u) * (spout ? 1 - smooth(0.87, 0.99, u) : 1), // 水龍捲結束：由下往上縮回雲裡（一趟 200 秒的最後 25 秒），不是原地淡掉
    thin: spout ? 1 - smooth(0.36, 0.46, u) * smooth(0.7, 0.6, u) : 0, // 水龍捲下面四成幾乎看不見，成熟那一段才接到海面
    grow: devil ? smooth(0, 0.2, u) : 1,
    dust: smooth(0, 0.12, u) * (1 - 0.45 * weak) * (1 - smooth(spout ? 0.87 : 0.8, spout ? 0.93 : 0.97, u)),
    width: mix(0.5, 1, smooth(0.06, 0.32, u)) * mix(1, devil ? 0.6 : 0.2, weak),
    bend: (spout ? 0.62 : 0.3) + 0.12 * smooth(0.3, 0.6, u) + (devil ? 0.4 : 1.1) * weak + 0.5 * gone,
    deck: K.deck ? smooth(0, 0.08, u) * (1 - smooth(0.9, 0.995, u)) : 0,
    gone,
  };
}
// 漏斗還沒下來、只有雲盤在轉的那一段（真實影片：雲先轉，漏斗後到）：event.lead＝提早幾毫秒。回 0～1；不在這一段＝null
export const leadOf = (event, now) => (event?.lead > 0 && now >= event.start - event.lead && now < event.start ? 1 - (event.start - now) / event.lead : null);
// 這一刻在哪裡：沿風向慢慢走過事件地點，再加一點左右漂；地點就在路線正中間（進度 0.5）。event.stay＝最多離事件地點幾格：伺服器會拉人、捲人時中心是固定的，給 2，看到的位置才跟被拉的方向對得上。
export function funnelAt(event, now) {
  const K = FUNNELS[event?.kind], u = K && (leadOf(event, now) === null ? progressOf(event, now) : 0);
  if (u === null || u === undefined) return null;
  const [wx, wz] = event.wind ?? [1, 0], n = Math.hypot(wx, wz) || 1, dx = wx / n, dz = wz / n;
  if (event.dots) { const pos = walkAt(event, now), was = walkAt(event, now - 1500); return { u, pos, lean: [0, 0], move: [(pos[0] - was[0]) / 1.5, (pos[1] - was[1]) / 1.5] }; } // 有路線的（funnelTrips）：照路線走
  const stay = 0.7 * event.stay, along = stay >= 0 ? stay * Math.sin(u * 23) : (u - 0.5) * K.span + 1.6 * Math.sin(u * 23), side = stay >= 0 ? stay * Math.sin(u * 31 + 1) : K.span * 0.13 * Math.sin(u * 9.4 + 1) + 0.8 * Math.sin(u * 31);
  return { u, pos: [event.pos[0] + dx * along - dz * side, event.pos[1] + dz * along + dx * side], lean: [dx, dz], move: [0, 0] };
}
// 塵團是半透明大面片，鏡頭拉近時每顆占的畫面變大：照「疊滿畫面幾次」的上限減少顆數（回小數，最後一顆淡入淡出，縮放鏡頭時不跳）。
// far＝鏡頭到底部幾格、small／big＝塵團大小、reach＝塵土散多開（半徑，格）。0.5：繞到後面的不畫、每顆有一段時間是淡的。
export function puffBudget(count, cover, proj, far, small, big, reach) {
  const cap = 0.22 * far / proj[5]; small = Math.min(small, cap); big = Math.min(big, cap); // 著色器裡也夾同一個上限
  const seen = 4 * far * far / Math.abs(proj[0] * proj[5]), one = 4 * 0.5 * (small * small + small * big + big * big) / 3;
  return Math.max(0, Math.min(count, cover * Math.max(seen, 2.2 * reach * reach) / one));
}
// 水龍捲走過的白沫：沿著走過的路往回 13 格、21 點，越遠越淡（所以會跟著路線彎）；漏斗收走後 5 秒散掉（dust 帶著淡出）
export function foamTail(event, now, dust, level, groundAt) {
  const out = new Float32Array(84), LONG = 13; let p = walkAt(event, now), gone = 0, t = now; out.set([p[0], p[1], level, 0]);
  for (let i = 1; i < 21; i++) { let step = 0; while (step < LONG / 20 && t > event.start) { t -= 250; const q = walkAt(event, t); step += Math.hypot(q[0] - p[0], q[1] - p[1]); p = q; } gone += step; const h = groundAt?.(p[0], p[1]); out.set([p[0], p[1], Number.isFinite(h) ? h : level, t > event.start ? dust * 0.85 * smooth(0, 2, gone) * (1 - smooth(0.25, 1, gone / LONG)) : 0], i * 4); }
  return out;
}
export const TRAIL = 6;
// 會走的：腳下的地面取周圍九點平均，過坎時不會一格一格跳
const flatOf = (groundAt, [x, z]) => { let n = 0, sum = 0; for (const i of [-3, 0, 3]) for (const j of [-3, 0, 3]) { const h = groundAt(x + i, z + j); if (Number.isFinite(h)) { sum += h; n++; } } return n ? sum / n : null; };
const LUMP = 0.42, lump = x => (0.5 + 0.5 * Math.cos(x * TAU)) ** 5; // 鼓包：一圈一個，只鼓一側
const along = (T, h) => { const f = clamp(h) * (TRAIL - 1), i = Math.min(TRAIL - 2, Math.floor(f)), t = f - i, a = T[Math.max(0, i - 1)], b = T[i], c = T[i + 1], d = T[Math.min(TRAIL - 1, i + 2)]; return [0, 1].map(k => b[k] + 0.5 * t * (c[k] - a[k] + t * (2 * a[k] - 5 * b[k] + 4 * c[k] - d[k] + t * (3 * (b[k] - c[k]) + d[k] - a[k])))); };
// 剛成形時分成兩三根細的互相繞（真實量測：27～59 秒是多渦，63 秒合成一根粗的）：[離中心幾格, 每根多粗（占幾成）, 第幾根起慢慢收掉, 幾根]；0 根＝不分
const splitOf = (ev, u, base) => { const on = ev.split ? 1 - smooth(0.2, 0.3, u) : 0; return on > 0 ? [on * Math.max(1.5, base * 1.1), mix(1, 0.42, on), on, ev.split] : [0, 1, 0, 0]; };
const lookOf = (ev, u, lead) => { const L = funnelLook(ev.kind, ev.strength, u); if (L && ev.lead > 0) { const on = lead === null ? 1 : smooth(0, 0.7, lead); L.alpha = Math.max(L.alpha, smooth(0, 0.2, ev.strength) * (u < 0.1 ? 1 : 0)); L.deck = Math.max(L.deck, u < 0.1 ? on : 0); } return L; };
// 這一刻的漏斗幾何（畫的人和捲東西的人用同一份，才會繞著同一根軸）：高、上下半徑、彎曲相位；axis(h)／radius(h)＝著色器 axis()、radius() 的同一條式子（h＝高度比例 0～1，不含頂端接雲的喇叭口）。
export function funnelShape(ev, now) {
  const at = ev ? funnelAt(ev, now) : null, lead = at && leadOf(ev, now), look = at && lookOf(ev, at.u, lead); if (!look || !(look.alpha > 0)) return null;
  const F = FUNNELS[ev.kind], B = BUILDS[ev.build] ?? F, size = look.size, H = ev.base > 0 ? Number(ev.base) : F.height * size, breath = 1 + 0.07 * Math.sin(turns(now, 1 / 6.7) * TAU + 1) + 0.05 * Math.sin(turns(now, 1 / 4.1) * TAU), base = B.base * size * look.width * breath, top = B.top * size * mix(0.45, 1, look.width) * (0.4 + 0.6 * breath), bend = look.bend * H * 0.1, ph = (r, k) => (turns(now, r) + k) * TAU, phase = [ph(0.06, 0.1), ph(0.085, 0.4), ph(0.05, 0.7), ph(0.1, 0.2)], lean = [at.lean[0] * 0.2, at.lean[1] * 0.2];
  const sway = h => [Math.sin(phase[0] + h * 3.4) + 0.42 * Math.sin(phase[1] - h * 8.2), Math.cos(phase[2] + h * 2.9) + 0.42 * Math.sin(phase[3] + h * 7.1)], still = sway(0);
  // 上面跟著底部走過的路、慢幾秒才到：直走時整根往後斜，轉彎時像鞭子甩過去；變繩時慢最多。TRAIL 個高度各記一個位移，中間用平滑曲線
  const late = mix(5, 12, smooth(0.6, 0.9, at.u)), trail = Array.from({ length: TRAIL }, (_, i) => { const h = i / (TRAIL - 1); if (!ev.dots) return [lean[0] * h * h * H, lean[1] * h * h * H]; const w = walkAt(ev, now - late * h * 1000); return [w[0] - at.pos[0], w[1] - at.pos[1]]; });
  // 粗細隨高度與時間變（量自真實影片：同一高度約 10 秒內脹縮 ±20%，上下不同步；局部鼓起往上爬；中段收腰）：[脹縮的相位, 鼓包爬到哪, 腰縮幾成, 腰多高]
  const live = B !== F ? 1 : ev.kind === 'spout' ? 0.75 : 0, wide = [turns(now, 1 / 9) * TAU, turns(now, 0.035) + (ev.seed ?? 0), live * (B.waist ?? 0), B.at ?? 0.3], split = splitOf(ev, at.u, base);
  return { F, B, at, look, size, H, base, top, bend, phase, lean, trail, wide, live, split, flare: B.flare, wind: (B.wind ?? F.base) * size, ground: (ev.groundAt ? flatOf(ev.groundAt, at.pos) : null) ?? ev.ground ?? 0,
    axis(h) { const s = sway(h), k = bend * h * (1.25 - 0.5 * h), t = along(trail, h); return [0, 1].map(i => at.pos[i] + t[i] + (s[i] - still[i]) * k); },
    radius: h => (base * (1 + 0.4 * Math.exp(-h * 16)) + (top - base) * h ** B.flare) * (1 + live * (0.13 * Math.sin(wide[0] - h * 9) + 0.5 * LUMP * lump(h * 1.7 - wide[1])) - wide[2] * Math.exp(-(((h - wide[3]) / 0.13) ** 2))) };
}
// 龍捲風期間的天空（給接線那邊）：dark 天色壓暗幾成（0～1，跟著事件慢慢來、慢慢退）、base 低雲底離地多高（絕對高度＝漏斗頂端，兩邊用同一個數才接得上）。
// event.dark（0～1，最暗幾成）、event.base（雲底離地幾格）可以指定；沒有事件或塵捲風＝null，天空不變。
export function funnelSky(event, now) {
  const G = funnelShape(event, now), u = G?.at.u, dark = G ? clamp(event.dark ?? G.F.dark) * smooth(0, 0.6, event.strength) * smooth(0, 0.1, u) * (1 - smooth(0.86, 0.99, u)) : 0;
  return dark > 0 ? { dark, base: G.ground + G.H } : null;
}
// 把壓暗套進這一刻的天氣（odin-gfx-sky.mjs 的 env.weather）：雲量加到陰天、太陽剩一點；雨雪霧風都不動。torch＝天暗才點的火把剩幾成：旋風的烏雲下，腳邊一圈橘光很突兀（夜裡照常點）。strip＝雲底下、地平線上那條亮帶（真片：黑雲底外圍露出來的亮天空），柱子在它前面才是剪影。
export const stormWeather = (weather, sky) => (sky ? { ...weather, cloud: mix(weather.cloud, Math.max(weather.cloud, 0.95), sky.dark), sunDim: mix(weather.sunDim, Math.min(weather.sunDim, 0.4), sky.dark), torch: 1 - 0.92 * sky.dark, strip: sky.dark } : weather);
export const loopTime = now => fract(now / 1000 / LOOP) * LOOP;
export const turns = (now, perSecond) => fract(now / 1000 / LOOP * Math.round(perSecond * LOOP)); // 0～1，LOOP 秒剛好整數圈

// ---- 雜訊表：R 花椰菜般的雲團、G／B 它的斜率（打光用）、A 較細的一層。四邊接得起來。
let table = null;
export function noiseTable(n = NOISE_SIZE) {
  if (table?.length === n * n * 4) return table;
  const hash = (x, y, s) => { let h = Math.imul(x, 374761393) ^ Math.imul(y, 668265263) ^ Math.imul(s, 1274126177); h = Math.imul(h ^ (h >>> 13), 1274126177); return ((h ^ (h >>> 16)) >>> 0) / 4294967296; };
  const value = (x, y, f, s) => { const X = x * f, Y = y * f, i = Math.floor(X), j = Math.floor(Y), a = X - i, b = Y - j, u = a * a * (3 - 2 * a), v = b * b * (3 - 2 * b), at = (p, q) => hash((i + p) % f, (j + q) % f, s); return mix(mix(at(0, 0), at(1, 0), u), mix(at(0, 1), at(1, 1), u), v); };
  const cell = (x, y, f, s) => { const X = x * f, Y = y * f, i = Math.floor(X), j = Math.floor(Y); let d = 9; for (let q = -1; q < 2; q++) for (let p = -1; p < 2; p++) { const a = (i + p + f) % f, b = (j + q + f) % f, dx = i + p + hash(a, b, s) - X, dy = j + q + hash(a, b, s + 1) - Y; d = Math.min(d, dx * dx + dy * dy); } return 1 - Math.min(1, d); }; // 圓頂＋細縫＝花椰菜
  const R = new Float32Array(n * n), A = new Float32Array(n * n), out = new Uint8Array(n * n * 4);
  for (let y = 0; y < n; y++) for (let x = 0; x < n; x++) {
    const u = x / n, v = y / n, k = y * n + x;
    R[k] = 0.4 * cell(u, v, 4, 11) + 0.24 * cell(u, v, 9, 23) + 0.12 * cell(u, v, 19, 37) + 0.24 * value(u, v, 3, 5);
    A[k] = 0.45 * value(u, v, 6, 51) + 0.3 * value(u, v, 13, 61) + 0.25 * value(u, v, 29, 71);
  }
  const even = a => { let lo = 9, hi = -9; for (const x of a) { lo = Math.min(lo, x); hi = Math.max(hi, x); } return x => (x - lo) / (hi - lo); }, r = even(R), a = even(A), at = (x, y) => r(R[((y + n) % n) * n + (x + n) % n]);
  for (let y = 0; y < n; y++) for (let x = 0; x < n; x++) { const k = y * n + x; out.set([at(x, y) * 255, clamp(0.5 + (at(x + 1, y) - at(x - 1, y)) * 2.5) * 255, clamp(0.5 + (at(x, y + 1) - at(x, y - 1)) * 2.5) * 255, a(A[k]) * 255], k * 4); }
  return table = out;
}
export function noiseTexture(gl) {
  const t = gl.createTexture();
  gl.bindTexture(gl.TEXTURE_2D, t);
  gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGBA8, NOISE_SIZE, NOISE_SIZE, 0, gl.RGBA, gl.UNSIGNED_BYTE, noiseTable());
  gl.generateMipmap(gl.TEXTURE_2D);
  for (const [k, v] of [[gl.TEXTURE_MIN_FILTER, gl.LINEAR_MIPMAP_LINEAR], [gl.TEXTURE_MAG_FILTER, gl.LINEAR], [gl.TEXTURE_WRAP_S, gl.REPEAT], [gl.TEXTURE_WRAP_T, gl.REPEAT]]) gl.texParameteri(gl.TEXTURE_2D, k, v);
  return t;
}

// ---- 兩支模組共用的著色器片段
export const HEAD = ['#version 300 es', 'precision highp float; precision highp int; precision highp sampler2D;'].join(NL);
export const VS_COMMON = [
  'uniform mat4 uMV; uniform mat4 uP; uniform vec3 uE; uniform float uT; // 眼睛（高度往上為正）、循環秒數',
  'uint hu(uint x) { x ^= x >> 16; x *= 0x7feb352dU; x ^= x >> 15; x *= 0x846ca68bU; x ^= x >> 16; return x; }',
  'float hf(uint x) { return float(hu(x) >> 8) / 16777216.0; }',
  'vec2 corner(int c) { return c == 0 || c == 3 ? vec2(-1.0) : c == 1 ? vec2(1.0, -1.0) : c == 5 ? vec2(-1.0, 1.0) : vec2(1.0); }',
  'vec4 eyeSpace(vec3 w) { return uMV * vec4(w.x, -w.y, w.z, 1.0); }',
  'void hide() { gl_Position = vec4(2.0, 2.0, 2.0, 1.0); }',
  `float cycle(float want, float r, out float turn) { float k = max(1.0, floor(${LOOP.toFixed(1)} / want)), ph = uT / ${LOOP.toFixed(1)} * k + r; turn = mod(floor(ph), k); return fract(ph); } // 每顆粒子活幾秒：LOOP 的整數分之一，繞回來接得上`,
].join(NL);
export const FS_COMMON = [
  'uniform sampler2D uN; uniform sampler2D uD; uniform vec4 uDp; uniform vec2 uPz; // 雜訊表、場景深度、(1/寬, 1/高, 有沒有深度, 0)、投影的 [10]、[14]',
  'uniform vec3 uSun; uniform vec3 uSky; uniform vec4 uFog; uniform vec2 uFr; // 太陽色、天空色、霧色＋強度、霧起訖',
  'float far(float z) { return uPz.y / (z * 2.0 - 1.0 + uPz.x); }',
  'float room(float d) { // 後面的東西離這裡還有幾格；沒有深度＝很遠',
  '  if (uDp.z < 0.5) return 1e4;',
  '  ivec2 S = textureSize(uD, 0); vec2 t = gl_FragCoord.xy * uDp.xy * vec2(S); int x = clamp(int(t.x), 0, S.x - 1); float y = clamp(t.y - 0.5, 0.0, float(S.y) - 1.001), k = fract(y);',
  '  float a = texelFetch(uD, ivec2(x, int(y)), 0).r, b = texelFetch(uD, ivec2(x, int(y) + 1), 0).r, A = far(a), B = far(b), r = (abs(A - B) < 0.25 * min(A, B) ? far(mix(a, b, k)) : k < 0.5 ? A : B) - d; // 上下兩格內插：平面的深度值在畫面上是線性的，縮成 1/4 的地面才不會一階一階',
  '  if (r > 0.0) return r;',
  '  r = max(max(A, B), max(far(texelFetch(uD, ivec2(max(x - 1, 0), int(y)), 0).r), far(texelFetch(uD, ivec2(min(x + 1, S.x - 1), int(y)), 0).r))) - d; // 看得到卻說在後面：縮圖取到隔壁建築的邊，改看四周（不然前面的屋子會鑲一圈方塊邊）',
  '  return r > 0.0 ? r : 1e4;',
  '}',
  'vec3 air(vec3 c, float d) { return mix(c, uFog.rgb, uFog.a * smoothstep(uFr.x, uFr.y, d)); } // 同 Legacy 的霧：遠的融進空氣',
].join(NL);

// 部位：0 地面暗影、1 塵裙（後半圈）、2 漏斗、3 塵裙（前半圈）、4 雲底。畫的順序由遠到近：暗影→雲底→後裙→漏斗→前裙。
const WAVE = 'uniform vec3 uW; float wave(vec2 p) { return uW.x + dot(clamp(p - uO.xy, -7.0, 7.0), uW.yz); } // 這一刻的浪：中心多高、往東與往北的斜度（陸地全 0）';
export const FUNNEL_VS = [
  HEAD, VS_COMMON,
  'uniform vec4 uO; uniform vec4 uR; uniform vec4 uB; uniform vec4 uF; // (x, z, 地面, 高)、(下半徑, 上半徑, 喇叭口, 雲底半徑)、(0, 粗細會不會變 0/1, 彎曲, 暗影半徑)、彎曲的四個相位',
  'uniform float uLow; uniform vec3 uK; uniform ivec2 uM; uniform float uHalf; uniform float uUnder; uniform vec4 uC; // 塵裙 (底, 頂, 高)、(一圈幾格, 漏斗幾格)、有沒有深度、鏡頭在雲底下面幾成（0＝從上面看，雲底和喇叭口都不畫）',
  'out vec3 vW; out vec3 vN; out vec2 vS; out float vD; out float vB; out float vF; flat out int vP;', WAVE,
  'vec2 sway(float h) { return vec2(sin(uF.x + h * 3.4) + 0.42 * sin(uF.y - h * 8.2), cos(uF.z + h * 2.9) + 0.42 * sin(uF.w + h * 7.1)); }',
  `uniform vec2 uTr[${TRAIL}]; uniform vec4 uJ; uniform vec4 uY; uniform vec2 uV; uniform vec4 uTail[21]; // 水龍捲走過的白沫 [x, z, 水面多高, 多濃]；上面落後底部多少；粗細的變化（同 funnelShape 的 wide）；分成幾根（同 split）；走多快×塵土拖多長`,
  `vec2 trail(float h) { float f = clamp(h, 0.0, 1.0) * ${TRAIL - 1}.0; int i = min(int(f), ${TRAIL - 2}); float t = f - float(i); vec2 a = uTr[max(i - 1, 0)], b = uTr[i], c = uTr[i + 1], d = uTr[min(i + 2, ${TRAIL - 1})]; return b + 0.5 * t * (c - a + t * (2.0 * a - 5.0 * b + 4.0 * c - d + t * (3.0 * (b - c) + d - a))); }`,
  'vec2 axis(float h) { return uO.xy + trail(h) + (sway(h) - sway(0.0)) * uB.z * h * (1.25 - 0.5 * h); }',
  'float lump(float x) { return pow(0.5 + 0.5 * cos(x * 6.2831853), 5.0); }',
  `float girth(float h, float a) { float w = (h - uJ.w) / 0.13; return 1.0 + (1.0 - 0.9 * smoothstep(0.22, 0.5, h) * uUnder) * uB.y * (0.13 * sin(uJ.x - h * 9.0) + ${LUMP} * lump(h * 1.7 - uJ.y) * (0.5 + 0.5 * cos(a - uJ.y * 6.0))) - uJ.z * exp(-w * w); }`,
  'float radius(float h) { float t = smoothstep(0.4, 1.0, h), tip = clamp((h - 1.0 + uC.x + 0.04) / 0.42, 0.0, 1.0); tip = mix(sqrt(tip * (2.0 - tip)), 1.0, smoothstep(0.8, 1.0, uC.x)); return tip * (uR.x * (1.0 + 0.4 * exp(-h * 16.0)) + (uR.y - uR.x) * pow(max(h, 0.0), uR.z) + uR.y * 3.4 * t * t * t * uUnder); } // 還在往下長時尖端收成圓頭；有雲的：頂端再張開，接進雲底。h 可能小於 0（算斜度往下取一點）：負數開次方不是數字，最底一節會整節不見',
  '// 漏斗這個高度、這個角度實際多粗（分成幾根時每根細一點）；法線由它前後左右各取一點算，鼓起來的地方邊緣才化得開，不會變成一條硬邊',
  'float thinAt(float h, int n, int g) { return n > 0 ? mix(uY.y, 1.0, smoothstep(0.35, 1.0, h)) * (g > 0 ? smoothstep(0.0, 0.25, uY.z) : 1.0) : 1.0; }',
  'uniform vec4 uG; uniform float uMat; float reach(float h, float a, float thin) { float r = (1.0 + uMat * (0.14 + 0.34 * uG.z + 0.3 * uG.x * (1.0 - smoothstep(0.0, uG.y + 0.12, h)))) * thin * radius(h) * girth(h, a) * (1.0 + 0.07 * sin(a * 3.0 + uF.x * 5.0 + h * 11.0)); return r; }',
  'void main() {',
  '  int S = uM.x, R = uM.y, n = int(uY.w), g = 0;',
  '  int q = gl_VertexID / 6, c = gl_VertexID % 6, disc = S * 2, deck = disc + S * 4, skirtA = deck + (S / 2) * 4, tube = skirtA + S * R;',
  '  if (q >= S * (10 + R)) { int i = q - S * (10 + R); vec4 A = uTail[i], B = uTail[i + 1], O = uTail[max(i - 1, 0)], E = uTail[min(i + 2, 20)]; vec2 u = corner(c) * 0.5 + 0.5; bool far2 = u.x > 0.5; vec4 M = far2 ? B : A; vec2 along = far2 ? E.xy - A.xy : B.xy - O.xy; float at = float(i) + u.x, L = length(along); if (max(A.w, B.w) < 0.004 || L < 1e-4) { hide(); return; }',
  '    along /= L; float wide = mix(0.45, 1.5, at / 20.0), across = u.y * 2.0 - 1.0; vec3 w = vec3(M.x - along.y * across * wide, M.z + 0.06, M.y + along.x * across * wide); vB = 0.0; vN = vec3(0.0, 1.0, 0.0); vW = w; vS = vec2(at, across); vP = 5; vF = M.w; vec4 v = eyeSpace(w); vD = -v.z; gl_Position = uP * v; v.z = min(v.z + 0.35, -1.01); vec4 near = uP * v; gl_Position.z = near.z / near.w * gl_Position.w; return; }',
  '  vF = 0.0; int part, k, row, rows; if (uB.w <= 0.0 && (q < disc || (q >= deck && q < skirtA) || q >= tube)) { hide(); return; } // 沒有塵土：暗影、塵裙都不送',
  '  if (q < disc) { part = 0; rows = 2; k = q / 2; row = q % 2; }',
  '  else if (q < deck) { q -= disc; part = 4; rows = 4; k = q / 4; row = q % 4; if (uR.w <= 0.0) { hide(); return; } }',
  '  else if (q < skirtA) { q -= deck; part = 1; rows = 4; k = q / 4; row = q % 4; }',
  '  else if (q < tube) { q -= skirtA; part = 2; rows = R; k = q / R; row = q % R; if (n > 0) { S /= n; g = k / S; k %= S; if (g >= n) { hide(); return; } } }',
  '  else { q -= tube; part = 3; rows = 4; k = q / 4 + S / 2; row = q % 4; }',
  '  if (uLow >= 1.0 && uMat > 0.5 && ((part == 1 && row > 1) || (part == 3 && row > 2))) { hide(); return; } // 土地的薄塵只在下半截，上面那幾圈本來就是全透明',
  '  vec2 o = corner(c) * 0.5 + 0.5; float h = (float(row) + o.y) / float(rows);',
  '  if (part == 2 && n == 0 && uMat > 0.5) { float hc = (float(row) + 0.5) / float(rows), d = 0.5 / float(rows), x = (float(k / 2) + 0.5) * 6.2831853 / float(S), L = length(uE.xz - axis(hc)), r = radius(hc) * 1.2, up = uE.y - uO.z - hc * uO.w, s = (radius(hc + d) - radius(hc - d)) / (2.0 * d * uO.w); if (-L * cos(x) - r - up * s < -0.6 * sqrt((L * L + r * r + 2.0 * L * r * cos(x) + up * up) * (1.0 + s * s))) { hide(); return; } } // 柱身背對鏡頭的整塊：片段那邊本來就會逐點丟掉，這裡先不送',
  '  vec2 mid = axis(part == 2 ? h : part == 4 ? 1.0 : 0.0); if (part == 2 && n > 0) { float o = float(g) * 6.2831853 / float(n) - uF.y * 9.0 - h * 2.5; mid += vec2(cos(o), sin(o)) * uY.x * (1.0 - smoothstep(0.35, 1.0, h)); } else if (part == 1 || part == 3) mid -= uV * h; // 分成幾根時互相繞；塵裙往走過來的方向拖',
  '  vec2 E0 = uE.xz - uO.xy, E1 = uE.xz - mid; float back = atan(E0.y, E0.x) + atan(E0.x * E1.y - E0.y * E1.x, dot(E0, E1)) + 3.14159265, side = k % 2 == 0 ? 1.0 : -1.0, a = back + side * (float(k / 2) + o.x) * 6.2831853 / float(S); // 從背對鏡頭那一側往兩邊排到正面。先取柱腳朝鏡頭的角度、再加這個高度偏多少：直接 atan 的話，鏡頭在正西邊時上下兩排會差一整圈，花紋擠成一圈橫紋',
  '  vec2 e = vec2(cos(a), sin(a)); float r, y, slope, twist = 0.0;',
  '  if (part == 2) { float thin = thinAt(h, n, g), d = 0.012, da = 0.09; r = reach(h, a, thin); y = h * uO.w; twist = (reach(h, a + da, thin) - reach(h, a - da, thin)) / (2.0 * da * max(r, 0.05)); vec2 lean = axis(h + d) - axis(h - d); slope = (reach(h + d, a, thin) - reach(h - d, a, thin) + dot(lean, e) - twist * dot(lean, vec2(-e.y, e.x))) / (2.0 * d * uO.w); } // 傾斜也算進法線：不然歪出去那一側的輪廓不會化開，像一刀切',
  '  else if (part == 0) { r = h * uB.w; y = 0.08; slope = 0.0; }',
  '  else if (part == 4) { r = uR.w * h * h; y = uO.w * (1.0 + 0.16 * h * h * h); slope = 6.0; }',
  '  else { float b = 1.0 - (1.0 - h) * (1.0 - h), low = uMat * uLow, g = pow(max(h, 0.02), 0.4), wide = uK.y * 1.25, neck = uK.x * 0.85; r = mix(mix(uK.x, uK.y, b), mix(wide, neck, g), low); y = h * uK.z; slope = mix((uK.y - uK.x) * 2.0 * (1.0 - h), (neck - wide) * 0.4 * g / max(h, 0.02), low) / uK.z; } // uLow：土地上貼地往外掃、往上收成絲；沙漠與海面是往外張的碗',
  '  vec3 w = vec3(mid.x + e.x * r, uO.z + y, mid.y + e.y * r); vB = part == 4 ? 0.0 : wave(w.xz) * (part == 2 ? exp(-h * 9.0) : 1.0); w.y += vB; // 水龍捲：底部跟著浪起伏',
  '  vN = part == 0 ? vec3(0.0, 1.0, 0.0) : normalize(vec3(e.x + e.y * twist, -slope, e.y - e.x * twist)); vW = w; vS = vec2(a, h); vP = part;',
  '  if (part == 1 && uMat > 0.5) { vec2 d = w.xz - uE.xz; float L = max(length(d), 0.01), t = clamp(dot(uO.xy - uE.xz, d) / (L * L), 0.0, 1.0), hh = clamp((mix(uE.y, w.y, t) - uO.z) / uO.w, 0.0, 1.0); vF = abs(dot(axis(hh) - uE.xz, vec2(-d.y, d.x) / L) / reach(hh, back + 3.14159265, 1.0)) + 9.0 * (1.0 - smoothstep(0.08, 0.12, (mix(uE.y, w.y, max(t - uR.x * 1.8 / L, 0.0)) - uO.z) / uO.w)); } // 這一點的視線離柱子軸心幾成：0 正中、1 邊緣；先取絕對值：一正一負的兩點內插會經過 0，多丟一條；柱腳那一小段是化開的，不算擋住',
  '  vec4 v = eyeSpace(w); vD = -v.z;',
  '  gl_Position = uP * v; if (part == 0) { v.z = min(v.z + mix(0.35, min(1.6, uB.w * 0.12), uHalf), -1.01); vec4 near = uP * v; gl_Position.z = near.z / near.w * gl_Position.w; } // 暗影貼地：深度往鏡頭讓一點，地面微微起伏也不會破',
  '}',
].join(NL);
export const FUNNEL_FS = [
  HEAD, FS_COMMON,
  'in vec3 vW; in vec3 vN; in vec2 vS; in float vD; in float vB; in float vF; flat in int vP; out vec4 o; uniform float uSolid; uniform float uTear; uniform float uLow; uniform vec4 uG; uniform float uMat; uniform vec2 uEye2; uniform vec3 uX2; // uTear 龍捲風 1（邊緣撕成碎絲、沙色慢慢過渡），水龍捲、塵捲風和第 4 級 0；uX2 (下段多透, 電弧多亮, 0)',
  'uniform vec3 uE; uniform vec3 uL; uniform vec4 uS; uniform vec4 uA; uniform vec4 uC; uniform vec3 uCol; uniform vec3 uDust; uniform vec3 uShade;',
  '// uS 捲動 (粗層轉, 細層轉, 粗層升, 細層升)；uA (整體, 塵土, 雲底, 壁厚)；uC (往下長到哪, 往上長到哪, 散掉多少, 水 0/1)',
  'uniform vec4 uO; uniform float uFine; uniform float uTile; uniform float uUnder;',
  'void main() {',
  '  vec3 V = uE - vW; float far = length(V); if (uMat > 0.5 && (vP == 2 ? far < 3.5 : (vP == 1 || vP == 3) && (far < 5.0 || (vP == 1 && uSolid > 0.5 && abs(vF) < 0.4)))) discard; // 已經全淡掉的、被不透明柱身擋住的塵裙：讀貼圖以前就丟，畫面不變',
  '  V /= far; float up = vW.y - vB - uO.z, turn = vS.x * 0.15915494, h = vS.y;',
  '  float f = dot(vN, V), af = abs(f), thick = af / max(fwidth(af), 1e-4) * far * 0.0008, a, lit; vec3 N = f < 0.0 ? -vN : vN, c; // thick：離輪廓大約幾格',
  '  if (vP == 5) { float m = texture(uN, vec2(vS.x * 0.11, vS.y * 0.22 + 0.3)).r, k = texture(uN, vec2(vS.x * 0.37, vS.y * 0.6)).a, body = 1.0 - smoothstep(0.25, 1.0, abs(vS.y) + (m - 0.5) * 0.9); a = vF * uA.x * body * smoothstep(0.25, 0.7, 0.55 * k + 0.5 * m + 0.35 * vF); if (a < 0.004) discard; o = vec4(air(uDust * (uSky + uSun * 0.5), vD) * a, a); return; } // 水龍捲拖在後面的白沫',
  '  if (vP == 0) { // 地面：被塵土遮暗、被風刮出旋紋；水面是暗斑＋亮螺旋',
  '    float ang = atan(vW.z - uO.y, vW.x - uO.x), lod = clamp(log2(far * 0.012 / max(af, 0.08)), 0.0, 5.0); turn = ang * 0.15915494; // 角度逐點重算：三角形內插的角度在圓心附近會一格一格',
  '    float n = mix(textureLod(uN, vec2(turn * 1.0 + uS.x - log(h + 0.05) * 0.4, h * 0.5), lod).a, textureLod(uN, vec2(turn * 5.0 - h * 0.5, h * 0.22 + uS.x), lod).a, 0.6 * smoothstep(0.1, 0.5, h) * (1.0 - uC.w)), arm = 0.5 + 0.5 * sin(ang * 2.0 + 7.0 * log(h + 0.06) + uS.x * 6.2831853);',
  '    float edge = 1.0 - smoothstep(0.35, 1.0, h + (n - 0.5) * 0.5);',
  '    if (uC.w > 0.5) { // 水面：中間攪成一片白沫，往外是被風拉成螺旋的沫絲，沫絲之間水色壓暗',
  '      float m = textureLod(uN, vec2(turn * 3.0 + uS.x * 2.0 - log(h + 0.05) * 1.1, h * 1.3), lod).r, core = (1.0 - smoothstep(0.16, 0.44, h + (m - 0.5) * 0.4 + (n - 0.5) * 0.15)), line = smoothstep(0.42, 0.72, 0.45 * arm + 0.62 * m) * smoothstep(0.12, 0.3, h) * edge;',
  '      float foam = clamp(core * (0.6 + 0.5 * n) + line * 0.75, 0.0, 1.0); a = uA.y * max(foam, 0.3 * edge); c = mix(uShade, uDust, foam) * (uSky + uSun * 0.5);',
  '    } else { a = uA.y * edge * (0.5 + 0.55 * n) * (1.0 - 0.45 * h); c = mix(uShade, uDust, 0.35 + 0.55 * n) * (uSky + uSun * 0.5); }',
  '    if (uDp.z > 0.5) a *= max(uC.w, 1.0 - smoothstep(0.35, 1.1, abs(room(vD)) * max(af, 0.35))); // 只落在地面上，不落到旁邊屋頂或坑裡；海面不寫深度（讀到的是海底），所以水面不比。uC.w 不要寫進 if：Arc A750 的驅動會整個中斷（12/29 二分過）',
  '    a *= uA.x; if (a < 0.004) discard; o = vec4(air(c, vD) * a, a); return;',
  '  }',
  '  vec3 T = normalize(vec3(-vN.z, 0.0, vN.x)); vec4 A; float n;',
  '  if (vP == 4) { // 雲底：以漏斗為中心慢慢旋轉的低雲，往外散進天空',
  '    A = texture(uN, vec2(turn * 2.0 + uS.w + h * 1.1, h * 1.7)); float e = texture(uN, vW.xz * 0.011 + uS.w).r; n = mix(A.r, e, 0.35 + 0.5 * h); // 中間看得出在轉，往外變成一般的雲',
  '    a = uA.z * (1.0 - smoothstep(0.42, 1.0, h + (n - 0.5) * 0.55)) * (0.78 + 0.27 * n);',
  '    c = mix(uCol, vec3(0.5, 0.5, 0.49), uG.z) * mix(0.66, 0.92, h * 0.6 + (n - 0.5) * 0.6 * smoothstep(0.0, 0.25, h)); a *= uA.x; if (a < 0.004) discard; o = vec4(air(c * (uSky * 1.05 + uSun * 0.28), vD) * a, a); return; // 逆光的雲底偏暗，才壓得住',
  '  }',
  '  if (vP == 2 && uMat > 0.5) { // 柱身：只畫靠鏡頭那一面，穿過多厚用算的，不疊好幾層。s 離軸心幾成、m 正對鏡頭幾成、q 靠邊幾成',
  '    if (f < 0.0) discard; vec2 e = vec2(cos(vS.x), sin(vS.x)), w = normalize(V.xz); float s = clamp(e.y * w.x - e.x * w.y, -0.985, 0.985), m = clamp(f / max(length(vN.xz) * length(V.xz) + vN.y * V.y, 0.08), 0.0, 1.0), tw = mix(2.2 * (1.0 - exp(-2.5 * h)), -5.0 * h, uG.z), q = sqrt(1.0 - m * m), t1 = (uEye2.x + asin(s)) * 0.15915494;',
  '    vec4 O = texture(uN, vec2(t1 * 3.0 + tw + uS.x, h * 1.2 - uS.z)), I = texture(uN, vec2(t1 * 7.0 + tw * 1.6 + uS.x * 2.0, h * 5.0 - uS.z * 3.0)); float n = 0.6 * O.a + 0.4 * O.r, k = 0.65 * I.r + 0.35 * I.a; // n 陡陡的長紋、k 小團：輪廓的凹凸與碎邊',
  '    vec3 S = vec3(w.x * m - w.y * s, 0.0, w.y * m + w.x * s); float l = 0.5 + 0.5 * dot(S, normalize(vec3(uL.x, 0.0, uL.z) + 0.001)), veil = uG.x * uA.y * (1.0 - smoothstep(uG.y * 0.3, uG.y * 1.3, h + (n - 0.5) * 0.2 + (k - 0.5) * 0.1));',
  '    float rim = 1.0 - q + ((k - 0.5) * mix(0.3, 0.46, veil) + (n - 0.5) * 0.16) * (1.0 - 0.75 * smoothstep(0.55, 0.8, h) * uUnder), a = 0.985 * smoothstep(0.04, 0.22, rim) * (1.0 - smoothstep(0.95, 1.0, q)), wall = 0.0; if (uG.z > 0.0) { float E = 0.72 + (k - 0.5) * 0.3 + (n - 0.5) * 0.3, body = 1.0 - smoothstep(E - 0.09, E + 0.07, q), mist = 0.42 * (1.0 - smoothstep(E - 0.1, 0.99, q)) * smoothstep(0.3, 0.62, 0.5 * k + 0.5 * n); wall = max(body * mix(0.74, 0.97, max(smoothstep(0.25, 0.85, q / E), smoothstep(0.4, 0.75, h) * uUnder)) * (0.9 + 0.2 * n), mist); } a = mix(a, wall, uG.z); // 水龍捲：管壁（中間較透）＋外圈一層水霧；接近雲底就整根實掉',
  '    vec3 dark = uCol * dot(uSky, vec3(0.34)) * vec3(0.7, 0.71, 0.72) * (1.0 + 0.22 * smoothstep(0.4, 0.95, q)) * (1.0 + 0.24 * (n - 0.5) + 0.12 * (k - 0.5)), wet = vec3(0.72, 0.755, 0.77) * (uSky * 1.02 + uSun * (0.3 + 0.6 * l)) * (0.94 + 0.12 * smoothstep(0.3, 0.7, q)) * (1.0 + 0.6 * (n - 0.5) + 0.34 * (k - 0.5)), sand = uDust * (uSky * 0.95 + uSun * (0.12 + 0.75 * l)) * (0.84 + 0.32 * k) * mix(0.82, 1.0, smoothstep(0.0, 0.12, h));',
  '    vec3 c = mix(mix(dark, wet, uG.w), sand, veil); c = mix(c, mix(uCol, vec3(0.5, 0.5, 0.49), uG.z) * 0.72 * (uSky * 1.05 + uSun * 0.28), smoothstep(mix(0.62, 0.5, uG.z), 0.92, h) * uUnder); // 越往上越像雲底，看不出接縫',
  '    a *= smoothstep(0.0, 0.12, h - 1.0 + uC.x + (n - 0.5) * 0.14 + (uC.x >= 1.0 ? 0.2 : 0.0)); a *= 1.0 - smoothstep(mix(uC.y - 0.45, 0.8, uUnder), mix(uC.y, 1.0, uUnder), h + (n - 0.5) * mix(0.25, 0.12, uUnder)); a *= mix(1.0, mix(0.35, 1.0, smoothstep(0.32, 0.52, h + (n - 0.5) * 0.12)), uX2.x); if (uC.z > 0.0) a *= smoothstep(uC.z * 1.4 - 0.55, uC.z * 1.4, n + 0.12 * sin(h * 17.0));',
  '    c += vec3(0.3, 0.95, 1.0) * uX2.y * exp(-max(up, 0.0) * 0.16) * (0.35 + 0.9 * n); a *= uA.x * smoothstep(3.5, 9.0, far) * smoothstep(-0.4, 0.05 * uO.w, up + (n - 0.5) * 0.05 * uO.w) * clamp(room(vD) / 1.6, 0.0, 1.0); if (a < 0.004) discard; o = vec4(air(c, vD) * a, a); return;',
  '  }',
  '  bool tube = vP == 2; vec2 p = tube ? vec2(turn + up * uTile * 0.6, up * uTile * 2.6 + turn) : vec2(turn * 4.0 + h * 0.5, h * 0.7); // 漏斗：繞一圈才一張、上下擠得很密＝順著旋轉方向拉長的煙絲，斜著往上爬；塵裙：一團一團',
  '  A = texture(uN, p + vec2(uS.x, -uS.z)); n = tube ? 0.62 * A.a + 0.38 * A.r : A.r;',
  '  if (tube && uFine > 0.5) n = mix(n, texture(uN, vec2(turn * 2.0 + up * uTile + uS.y, up * uTile * 7.0 + turn * 2.0 - uS.w)).a, 0.42); // 更細的一層煙絲：看得出在轉',
  '  if (tube) n = mix(n, texture(uN, vec2(turn * 2.0 + uS.x + up * 0.05, up * 0.09 - uS.z)).r, 0.8) + 0.5 * smoothstep(0.2, 0.9, 0.5 + 0.5 * sin(6.2831853 * (turn * 2.0 + up * 0.2 + uS.x + 0.25 * A.r))) - 0.24; // 塵捲風：軟的塵團，加兩道斜著往上繞的濃淡，看得出在轉',
  '  float dusty = tube ? uA.y * (1.0 - smoothstep(0.02, 0.42, h + (n - 0.5) * 0.3)) : 1.0;',
  '  float edge = smoothstep(0.03, 0.55, af + (n - 0.5) * 0.8) * smoothstep(0.0, 0.2, af), tau = uA.w * (0.35 + 1.25 * n) / (0.3 + 0.7 * af); // 邊緣穿過的壁比較厚（中空的特徵），最外緣再化開',
  '  if (tube) edge = smoothstep(0.2, 0.95, af + (n - 0.5) * 1.5) * smoothstep(0.05, 0.6, af) * (1.0 - 0.96 * smoothstep(0.25, 0.95, h + (n - 0.5) * 0.4)); // 走到這裡的 tube 只有塵捲風（龍捲風、水龍捲的柱身上面就畫完了）：邊緣整圈化開、越往上越淡',
  '  a = (1.0 - exp(-tau)) * edge;',
  '  if (tube) {',
  '    a *= smoothstep(0.0, 0.12, h - 1.0 + uC.x + (n - 0.5) * 0.14 + (uC.x >= 1.0 ? 0.2 : 0.0));',
  '    a *= 1.0 - smoothstep(mix(uC.y - 0.45, 0.72, uUnder), mix(uC.y, 0.985, uUnder), h + (n - 0.5) * 0.25); // 頂端化進雲底；沒有雲（塵捲風、從上面看）就慢慢散掉',
  '    a *= mix(1.0, mix(0.2, 1.0, smoothstep(0.32, 0.52, h + (n - 0.5) * 0.12)), uX2.x);',
  '    if (uC.z > 0.0) a *= smoothstep(uC.z * 1.4 - 0.55, uC.z * 1.4, n + 0.12 * sin(h * 17.0)); // 消散：斷成一段一段',
  '  } else { float k = 0.55 * A.r + 0.45 * texture(uN, vec2(turn * 9.0 + h, h * 1.8) + vec2(uS.x * 2.0, -uS.z * 3.0)).r; a = uA.y * smoothstep(0.34, 0.66, k + 0.42 - h * 0.62) * (1.0 - smoothstep(0.6, 1.0, h)) * smoothstep(0.0, 0.6, af - 0.24 + (k - 0.5) * 1.5) * mix(0.9, 0.85, uC.w); if (uLow > 0.0) { float w = texture(uN, vec2(turn * 5.0 - h * (0.4 + 1.1 * h) + uS.x * 1.5, h * 0.5 - uS.z)).a, sheet = exp(-h * 8.0) * smoothstep(0.25, 0.7, 0.6 * k + 0.5 * w), wisp = vP == 1 ? 0.0 : smoothstep(0.46, 0.86, 0.55 * w + 0.55 * k) * (1.0 - smoothstep(0.12, 0.62, h)); a = mix(a, uA.y * max(1.1 * sheet, 0.5 * wisp) * smoothstep(0.0, 0.5, af + (k - 0.5) * 0.5), uLow); } n = k; } // 土地：貼地一層薄塵＋繞著往上捲的絲（只畫前半圈：前後兩片的絲疊在一起會變成一堆叉）',
  '  if (tube) N = normalize(vec3(N.x, N.y * mix(1.0, 0.3, uTear), N.z)); vec3 M = normalize(N + (T * (A.g - 0.5) + vec3(0.0, A.b - 0.5, 0.0)) * (tube ? -0.45 : -1.5)); // 漏斗的起伏壓淡：太立體就像鱗片；柱子自己的上下起伏不算進受光，不然鼓包底下一塊黑、腰部像兩節接起來',
  '  lit = 0.5 + 0.5 * dot(M, uL); lit *= lit; if (f < 0.0) lit *= 0.45; // 看到的是內壁：光進不來',
  '  c = mix(uCol, uDust, dusty) * (0.62 + 0.6 * n) * (uSky * (0.75 + 0.25 * M.y) + uSun * lit);',
  '  if (!tube) c *= 1.0 + uMat * (0.5 * smoothstep(0.6, 1.0, uG.x) + 0.3 * uG.z); // 沙塵、水花和旁邊的地面、浪頭一樣亮',
  '  if (tube && uC.w > 0.5) c *= 0.82 + 0.3 * (1.0 - smoothstep(0.2, 0.75, af)); // 水龍捲：管壁亮、管心暗',
  '  c += vec3(0.3, 0.95, 1.0) * uX2.y * exp(-max(up, 0.0) * 0.16) * (0.35 + 0.9 * n); // 碰到電線：藍青光從地面往上照',
  '  a *= uA.x * smoothstep(5.0 - 2.0 * uX2.z, 16.0 - 7.0 * uX2.z, far) * (tube ? smoothstep(-0.4, 0.09 * uO.w, up + (n - 0.5) * 0.09 * uO.w) : uC.w > 0.5 ? smoothstep(-0.1, 0.3, up) : smoothstep(0.0, 1.5, up + 0.1)); // 鏡頭貼近時讓開；貼地一段淡出：漏斗腳化進塵土裡，從上面看才不是一個杯底',
  '  a *= clamp(room(vD) / (tube ? 1.6 : 2.6), 0.0, 1.0);',
  '  if (a < 0.004) discard; o = vec4(air(c, vD) * a, a);',
  '}',
].join(NL);

// 粒子：先塵團（水龍捲是噴霧），再碎屑（水龍捲是水珠）。繞著漏斗轉、越外圈越慢，一次畫完。
export const BITS_VS = [
  HEAD, VS_COMMON,
  'uniform float uLow; uniform vec2 uV; uniform vec4 uO; uniform vec4 uQ; uniform vec4 uZ; uniform ivec2 uM; uniform vec3 uL; uniform float uCount; uniform float uSoft; // uQ (下半徑, 揚多高, 塵土量, 轉速 圈/秒)、uZ (最小, 最大, 噴霧 0/1, 每格幾個像素×1/2 高)、uM (塵團數, 全部)、uCount 塵團實際幾顆（小數）',
  'out vec2 vQ; out float vA; out float vD; out float vUp; out vec2 vU; out vec3 vL; flat out int vP; flat out float vTone;', WAVE,
  'void main() {',
  '  int p = gl_VertexID / 6; if (p >= uM.y) { hide(); return; }',
  '  bool bit = p >= uM.x; vec2 q = corner(gl_VertexID % 6); uint s = uint(p) * 16u + 977u;',
  '  float r0 = hf(s), r1 = hf(s + 1u), r2 = hf(s + 2u), r3 = hf(s + 3u), turn;',
  '  if (!bit && float(p) >= uCount) { hide(); return; }',
  '  float life = (bit ? 4.0 : uZ.z > 0.5 ? 1.8 : 3.4) * (0.75 + 0.6 * r1), g = cycle(life, r0, turn); uint t = hu(s + 5u + uint(turn) * 7919u);',
  '  float a0 = hf(t), wide = hf(t + 1u), tall = hf(t + 2u);',
  '  float r = uQ.x * (bit ? 1.4 + 3.6 * wide : 1.0 - 0.45 * uSoft + (1.0 + 2.6 * wide) * (1.0 + 0.45 * uLow - 0.5 * uSoft) * sqrt(g)), w = uQ.w * 6.2831853 / (0.6 + 0.55 * r / uQ.x), a = a0 * 6.2831853 - w * g * life; // 花紋往 +u 捲＝往 -角度 轉，粒子同方向',
  '  float y = uZ.z > 0.5 ? uQ.y * (0.35 + 0.9 * tall) * 3.4 * g * (1.0 - g) : uQ.y * (0.12 + 0.95 * tall) * (bit ? 0.35 + 0.65 * sin(3.14159 * g) : pow(g, 1.25) * (1.0 - 0.72 * uLow));',
  '  bool jet = uZ.z > 0.5 && !bit; if (jet) y = 0.0; // 噴霧：根在海面上，往上噴成一道',
  '  vec3 c = vec3(uO.x + cos(a) * r - uV.x * y / uQ.y, uO.z + y + 0.1, uO.y + sin(a) * r - uV.y * y / uQ.y); c.y += wave(c.xz); vec4 v = eyeSpace(c);',
  '  float d = -v.z, fade = smoothstep(0.0, bit ? 0.1 : 0.22, g) * (1.0 - smoothstep(0.5, 1.0, g)), mid = -eyeSpace(vec3(uO.x, c.y, uO.y)).z;',
  '  vA = uQ.z * fade * (bit ? 0.95 : mix(0.8, 0.75, uZ.z) * (1.0 - 0.45 * uLow)) * mix(1.0, bit ? 0.35 : 0.0, smoothstep(-0.2, 0.55, (d - mid) / r)) * (bit ? 1.0 : min(1.0, uCount - float(p))) * smoothstep(3.0, 9.0, d); // 繞到漏斗後面的塵團不畫（粒子畫在漏斗之後；後面由塵裙補）',
  '  if (vA < 0.02 || d < 1.5) { hide(); return; }',
  '  float size = bit ? mix(0.05, 0.17, r2 * r2) * (uZ.z > 0.5 ? 0.6 : 1.0) * clamp(uQ.x, 0.6, 1.5) * (1.0 - 0.45 * uSoft) : mix(uZ.x, uZ.y, r2) * (0.45 + 0.75 * sqrt(g));',
  '  if (bit) { float px = size * uZ.w / d; vA *= clamp(px / 0.7, 0.0, 1.0); size *= max(1.0, 0.7 / px); } else size = min(size, 0.22 * d / uP[1][1]); // 遠的碎屑不小於 0.7 像素、改用淡；近的塵團不蓋滿畫面',
  '  float spin = r3 * 6.2831853 + (bit ? 9.0 * g * life : 0.5 * g) * (r1 < 0.5 ? -1.0 : 1.0); vec2 k = bit ? vec2(1.0, (0.2 + 0.4 * r3) * (0.3 + 0.7 * abs(cos(spin * 1.7)))) : vec2(1.0 + 0.9 * uLow, 1.0 - 0.45 * uLow); if (!bit) spin *= 1.0 - uLow;',
  '  if (bit) { vec3 fly = mat3(uMV) * vec3(sin(a), 0.0, -cos(a)); float L = length(fly.xy); k.x += 1.6 * L * w * r / (uQ.w * 6.2831853 * uQ.x * 1.8); spin = atan(fly.y, fly.x) + 0.5 * sin(spin); } // 碎屑順著繞行方向拉長：一眼看得出往哪邊轉、裡圈比外圈快',
  '  vQ = q; vTone = r1; vP = bit ? (uZ.z > 0.5 ? 3 : 1) : 0; vU = q * 0.17 + vec2(r2, r3) + turn * 0.37;',
  '  if (jet) { // 往外、往前斜著噴起再落回去；底邊就是海面，所以不會浮著一團',
  '    float tip = min(uQ.y * (0.4 + 0.8 * tall) * (0.3 + 2.8 * g * (1.0 - g)) * mix(1.15, 0.5, wide * sqrt(g)), 0.36 * d / uP[1][1]), y1 = q.y * 0.5 + 0.5; vec2 out2 = vec2(cos(a), sin(a)); size = min(size * 1.25, tip);',
  '    vec3 lean = mat3(uMV) * vec3(out2.x * 0.35 + out2.y * 0.5, -1.0, out2.y * 0.35 - out2.x * 0.5); lean.xy += vec2(0.0, 0.5) * (1.0 - min(1.0, length(lean.xy)));',
  '    v.xyz += lean * tip * y1 + vec3(q.x * size * (0.75 + 0.5 * y1), 0.0, 0.0); vU.y -= g * 0.3; vUp = 1.0; vP = 2; spin = 0.0;',
  '  } else { vec2 e = mat2(cos(spin), sin(spin), -sin(spin), cos(spin)) * (q * k) * size; v.xy += e; vUp = c.y - wave(c.xz) + e.y * 0.8 - uO.z; }',
  '  gl_Position = uP * v; vD = -v.z;',
  '  vec3 l = mat3(uMV) * vec3(uL.x, -uL.y, uL.z); vL = vec3(mat2(cos(spin), -sin(spin), sin(spin), cos(spin)) * l.xy, l.z); // 太陽換到這一顆自己的座標',
  '}',
].join(NL);
export const BITS_FS = [
  HEAD, FS_COMMON,
  'in vec2 vQ; in float vA; in float vD; in float vUp; in vec2 vU; in vec3 vL; flat in int vP; flat in float vTone; out vec4 o; uniform vec3 uDust; uniform vec3 uBit; uniform float uSoft; // 塵捲風 1：塵團不要像一顆一顆的花椰菜',
  'void main() {',
  '  float a = vA, r = length(vQ), soft = vP == 2 ? 0.7 : uSoft; vec3 c; // 水霧也要軟：真片是一整團霧，不是一顆一顆',
  '  if (vP == 1 || vP == 3) { a *= vP == 3 ? (1.0 - smoothstep(0.2, 1.0, r)) : (1.0 - smoothstep(0.7, 1.0, max(abs(vQ.x), abs(vQ.y) + 0.35 * abs(vQ.x)))); c = uBit * (0.6 + 0.8 * vTone) * (uSky + uSun * 0.5); }',
  '  else {',
  '    float y1 = vQ.y * 0.5 + 0.5; if (vP == 2) r = length(vec2(vQ.x, y1)); if (r > 1.0) discard; vec4 n = texture(uN, vU * mix(1.7, 1.0, soft)); a *= mix(smoothstep(0.25, 0.75, 1.05 - r * 1.15 + (n.r - 0.5) * 2.3 + (n.a - 0.5) * 1.1), smoothstep(0.05, 0.75, 1.0 - r + (n.r - 0.5) * 1.2), soft) * (1.0 - smoothstep(0.7, 1.0, r)) * (vP == 2 ? smoothstep(0.0, 0.14, y1 + (n.a - 0.5) * 0.12) : 1.0) * clamp(room(vD) / 1.8, 0.0, 1.0);',
  '    vec3 N = normalize(mix(vec3(vQ * 0.45 + (n.gb - 0.5) * -1.5, 0.75), vec3(vQ + (n.gb - 0.5) * -0.32, sqrt(1.0 - r * r) + 1.45), soft)); float lit = 0.5 + 0.5 * dot(N, vL);',
  '    c = uDust * (0.66 + 0.5 * n.r) * (0.86 + 0.28 * vTone) * (uSky + uSun * lit * lit * mix(0.6, 0.85, soft));',
  '  }',
  '  a *= smoothstep(-0.25, 0.55, vUp); if (a < 0.004) discard; o = vec4(air(c, vD) * a, a);',
  '}',
].join(NL);

// ---- 共用：編譯、uniform、狀態還原、深度縮圖
export function kit(gl, glState, WebGL) {
  const loc = new Map(), UNIT = [12, 13];
  const at = (p, name) => { let m = loc.get(p); if (!m) loc.set(p, m = new Map()); if (!m.has(name)) m.set(name, gl.getUniformLocation(p, name)); return m.get(name); };
  return {
    at,
    build(vs, fs) {
      if (WebGL?.createShaderProgram) return WebGL.createShaderProgram.call(WebGL, gl, vs, fs);
      const p = gl.createProgram();
      for (const [type, text] of [[gl.VERTEX_SHADER, vs], [gl.FRAGMENT_SHADER, fs]]) { const s = gl.createShader(type); gl.shaderSource(s, text); gl.compileShader(s); gl.attachShader(p, s); gl.deleteShader(s); if (!gl.getShaderParameter(s, gl.COMPILE_STATUS)) throw new Error(gl.getShaderInfoLog(s) || 'shader'); }
      gl.linkProgram(p); if (!gl.getProgramParameter(p, gl.LINK_STATUS)) throw new Error(gl.getProgramInfoLog(p) || 'link');
      return p;
    },
    // 畫之前記下、畫完還原。glState＝odin-gfx.mjs trackGlState（正式版不必問顯示卡）；沒有就用 getParameter（測試頁）。
    save() {
      const ask = k => gl.getParameter(k), unit = glState?.unit ?? ask(gl.ACTIVE_TEXTURE);
      const s = { blend: gl.isEnabled(gl.BLEND), depth: gl.isEnabled(gl.DEPTH_TEST), cull: gl.isEnabled(gl.CULL_FACE), func: glState ? [...glState.blend] : [gl.BLEND_SRC_RGB, gl.BLEND_DST_RGB, gl.BLEND_SRC_ALPHA, gl.BLEND_DST_ALPHA].map(ask),
        program: glState ? glState.program : ask(gl.CURRENT_PROGRAM), mask: glState ? glState.depthMask : ask(gl.DEPTH_WRITEMASK), vao: glState ? glState.vao ?? null : ask(gl.VERTEX_ARRAY_BINDING), unit };
      s.tex = UNIT.map(i => { if (glState?.tex2d) return glState.tex2d.get(gl.TEXTURE0 + i) ?? null; gl.activeTexture(gl.TEXTURE0 + i); return ask(gl.TEXTURE_BINDING_2D); });
      return s;
    },
    restore(s) {
      UNIT.forEach((i, k) => { gl.activeTexture(gl.TEXTURE0 + i); gl.bindTexture(gl.TEXTURE_2D, s.tex[k]); }); gl.activeTexture(s.unit);
      gl.bindVertexArray(s.vao); gl.blendFuncSeparate(...s.func); gl.useProgram(s.program); gl.depthMask(s.mask);
      for (const [cap, on] of [[gl.BLEND, s.blend], [gl.DEPTH_TEST, s.depth], [gl.CULL_FACE, s.cull]]) { if (on) gl.enable(cap); else gl.disable(cap); }
    },
    begin(vao, noise, depth) {
      gl.bindVertexArray(vao); gl.disable(gl.CULL_FACE); gl.enable(gl.DEPTH_TEST); gl.depthMask(false); gl.enable(gl.BLEND); gl.blendFuncSeparate(gl.ONE, gl.ONE_MINUS_SRC_ALPHA, gl.ZERO, gl.ONE); // 預乘透明度；畫布的 alpha 不動（同 odin-gfx-weather）
      [noise, depth?.tex ?? noise].forEach((t, k) => { gl.activeTexture(gl.TEXTURE0 + UNIT[k]); gl.bindTexture(gl.TEXTURE_2D, t); });
    },
    // 兩支程式都要的 uniform。light：{ dir 朝太陽（高度往上為正）, sun, sky }；fog：{ rgb, near, far }（Legacy 的霧）；depth：{ tex, width, height }（畫布大小）
    common(p, { view, proj, eye, now, light, fog, depth }) {
      const U = n => at(p, n), L = light ?? LIGHT, D = L.dir ?? LIGHT.dir, n = Math.hypot(...D) || 1;
      gl.useProgram(p); gl.uniformMatrix4fv(U('uMV'), false, view); gl.uniformMatrix4fv(U('uP'), false, proj);
      gl.uniform3f(U('uE'), ...eye); gl.uniform1f(U('uT'), loopTime(now)); gl.uniform1i(U('uN'), UNIT[0]); gl.uniform1i(U('uD'), UNIT[1]);
      gl.uniform4f(U('uDp'), 1 / (depth?.width || 1), 1 / (depth?.height || 1), depth?.tex ? 1 : 0, 0); gl.uniform2f(U('uPz'), proj[10], proj[14]);
      gl.uniform3f(U('uL'), D[0] / n, D[1] / n, D[2] / n); gl.uniform3f(U('uSun'), ...(L.sun ?? LIGHT.sun)); gl.uniform3f(U('uSky'), ...(L.sky ?? LIGHT.sky));
      gl.uniform4f(U('uFog'), ...(fog?.rgb ?? [0.7, 0.75, 0.8]), fog ? 1 : 0); gl.uniform2f(U('uFr'), fog?.near ?? 0, Math.max((fog?.near ?? 0) + 1, fog?.far ?? 1));
    },
  };
}
export const LIGHT = Object.freeze({ dir: Object.freeze([-0.55, 0.62, 0.42]), sun: Object.freeze([0.95, 0.88, 0.74]), sky: Object.freeze([0.5, 0.55, 0.62]) });
// 水面這一刻的浪（中心多高、兩個方向的斜度）。groundAt(x, z)＝海面加上浪的高度，由接的人給；沒給或不是水龍捲＝平的
export function wavePlane(at, ground, groundAt) {
  const h = (x, z) => { const v = groundAt?.(at[0] + x, at[1] + z); return Number.isFinite(v) ? clamp(v - ground, -6, 6) : 0; }, R = 6;
  return [(h(0, 0) * 2 + h(R, 0) + h(-R, 0) + h(0, R) + h(0, -R)) / 6, (h(R, 0) - h(-R, 0)) / (2 * R), (h(0, R) - h(0, -R)) / (2 * R)];
}
// modelView → 眼睛位置（高度往上為正）。Legacy 的 modelView 是純旋轉＋平移。
export const eyeOf = v => [0, 1, 2].map(i => -(v[i * 4] * v[12] + v[i * 4 + 1] * v[13] + v[i * 4 + 2] * v[14]) * (i === 1 ? -1 : 1));
// 場景深度縮成 1/scale 的一張（不能一邊畫進去一邊讀，所以要搬一份；格式要和來源一樣：PostProcess.depthFormat）。搬不成就回 null，畫的人走沒有深度的退路。
export function depthCopy(gl, scale = 4) {
  let t = null;
  const drop = () => { if (t) { gl.deleteTexture(t.tex); gl.deleteFramebuffer(t.fb); } t = null; };
  return {
    drop,
    update(source, width, height, format = gl.DEPTH_COMPONENT24, back = source) {
      const w = Math.max(1, Math.ceil(width / scale)), h = Math.max(1, Math.ceil(height / scale));
      if (t && (t.w !== w || t.h !== h || t.format !== format)) drop();
      if (!t) {
        t = { tex: gl.createTexture(), fb: gl.createFramebuffer(), w, h, format }; const was = gl.getParameter(gl.TEXTURE_BINDING_2D);
        gl.bindTexture(gl.TEXTURE_2D, t.tex); gl.texStorage2D(gl.TEXTURE_2D, 1, format, w, h);
        for (const [k, v] of [[gl.TEXTURE_MIN_FILTER, gl.NEAREST], [gl.TEXTURE_MAG_FILTER, gl.NEAREST], [gl.TEXTURE_WRAP_S, gl.CLAMP_TO_EDGE], [gl.TEXTURE_WRAP_T, gl.CLAMP_TO_EDGE]]) gl.texParameteri(gl.TEXTURE_2D, k, v);
        gl.bindTexture(gl.TEXTURE_2D, was); gl.bindFramebuffer(gl.FRAMEBUFFER, t.fb); gl.framebufferTexture2D(gl.FRAMEBUFFER, gl.DEPTH_ATTACHMENT, gl.TEXTURE_2D, t.tex, 0);
        t.ok = gl.checkFramebufferStatus(gl.FRAMEBUFFER) === gl.FRAMEBUFFER_COMPLETE;
      }
      if (t.ok) { gl.bindFramebuffer(gl.READ_FRAMEBUFFER, source); gl.bindFramebuffer(gl.DRAW_FRAMEBUFFER, t.fb); gl.blitFramebuffer(0, 0, width, height, 0, 0, w, h, gl.DEPTH_BUFFER_BIT, gl.NEAREST); }
      gl.bindFramebuffer(gl.FRAMEBUFFER, back);
      return t.ok ? { tex: t.tex, width, height } : null;
    },
  };
}

// gl 必填；glState（trackGlState）、WebGL（Legacy Utils/WebGL.js）有就用。裝好時不碰 gl；第一次真的要畫（或 prepare()）才編著色器、建雜訊表。
export function installFunnel({ gl, glState = null, WebGL = null }) {
  const K = kit(gl, glState, WebGL), landOf = landKeep(); let made = null, broken = null, last = { particles: 0, vertices: 0, draws: 0 };
  function prepare() {
    if (made || broken) return Boolean(made);
    const s = K.save();
    try { made = { mesh: K.build(FUNNEL_VS, FUNNEL_FS), bits: K.build(BITS_VS, BITS_FS), noise: noiseTexture(gl), vao: gl.createVertexArray() }; } catch (e) { broken = String(e?.message ?? e); }
    K.restore(s);
    return Boolean(made);
  }
  return {
    prepare,
    lost() { made = null; broken = null; }, // WebGL 環境換新：舊的物件都不算數
    dispose() { if (made) { gl.deleteProgram(made.mesh); gl.deleteProgram(made.bits); gl.deleteTexture(made.noise); gl.deleteVertexArray(made.vao); } made = null; },
    diagnostics: () => ({ ...last, ready: Boolean(made), error: broken }),
    // o：{ event: { kind, pos: [x, z], ground, strength, start, end, wind: [x, z] } 或 funnelTrips() 給的一趟（可再加 groundAt）, groundAt?(x, z)（水龍捲：海面加上這一刻的浪有多高，底部才跟著浪起伏）, now（伺服器毫秒）, level, performanceMode, view, proj, light?, fog?, depth?, height?（畫布高，像素）, wrap?（carryAt() 給的：有人正被捲著往上，身邊多畫一圈塵土）, theme?（'desert'＝沙色柱子）, spark?（funnelSpark 的 power：夜裡碰到電線的藍青光） }。回畫了幾次。
    frame(o) {
      last = { particles: 0, vertices: 0, draws: 0 };
      const tier = funnelLevel(o?.level, o?.performanceMode), T = FUNNEL_TIERS[tier], ev = o?.event, G = T ? funnelShape(ev, o.now) : null;
      if (!G || !o.view || !o.proj || !prepare()) return 0;
      const { F, at, look, size, H, base, top, ground } = G, now = o.now, water = F.puff[4];
      const devil = ev.kind === 'devil', land = landOf(ev, now, o.theme, o.groundOf, water ? FUNNELS.tornado.dust : F.dust), low = devil ? 0 : (1 - land.sea) * (1 - clamp((land.look[0] - 0.6) / 0.4)), dust = land.soil.map((v, i) => mix(v, FUNNELS.spout.dust[i], land.sea)), drag = at.move.map(v => v * 2.6), c = { view: o.view, proj: o.proj, eye: eyeOf(o.view), now, light: o.light, fog: o.fog, depth: o.depth }, under = F.deck ? smooth(0.85, 0.45, (c.eye[1] - ground) / H) : 0, U = n => K.at(p, n);
      const s = K.save(); let p = made.mesh;
      K.begin(made.vao, made.noise, o.depth); K.common(p, c); const sea = water ? wavePlane(at.pos, ground, o.groundAt) : [0, 0, 0]; gl.uniform3f(U('uW'), ...sea);
      gl.uniform4f(U('uO'), at.pos[0], at.pos[1], ground, H); gl.uniform4f(U('uR'), base, top, G.flare, under * look.deck > 0.004 ? F.deck * size : 0); gl.uniform1f(U('uUnder'), under); // 塵裙半徑不跟著漏斗變細：風場比看得到的漏斗大
      gl.uniform4f(U('uB'), 0, G.live, G.bend, look.dust > 0.004 ? F.disc * size * G.wind / (F.base * size) : 0); gl.uniform2fv(U('uTr[0]'), G.trail.flat()); gl.uniform4f(U('uJ'), ...G.wide); gl.uniform4f(U('uY'), ...G.split); gl.uniform2f(U('uV'), ...drag); gl.uniform4f(U('uF'), ...G.phase);
      // 分成幾根時每一根也要夠圓：圈數加倍
      const wrap = 1 + 0.35 * (land.look[0] > 0.6 ? (land.look[0] - 0.6) / 0.4 : 0); gl.uniform3f(U('uK'), G.wind * F.skirt[0], G.wind * F.skirt[1] * wrap, F.skirt[2] * size * wrap); const seg = T.seg * (G.split[3] ? 2 : 1); gl.uniform2i(U('uM'), seg, T.rows); gl.uniform1f(U('uHalf'), o.depth?.tex ? 1 : 0);
      gl.uniform4f(U('uS'), turns(now, F.spin * 2), turns(now, F.spin * 6.5), turns(now, F.rise), turns(now, 0.03)); gl.uniform4f(U('uA'), look.alpha, look.dust, look.deck * under, F.dense * mix(1, 0.75, look.gone));
      gl.uniform4f(U('uC'), look.down, look.grow, look.gone, water); gl.uniform1f(U('uFine'), T.fine); gl.uniform1f(U('uTile'), 1 / (G.B.top * size * 2.1)); gl.uniform1f(U('uTear'), F.dark === 1 && T.part ? 1 : 0); gl.uniform1f(U('uMat'), devil ? 0 : 1); gl.uniform1f(U('uLow'), low); gl.uniform1f(U('uSolid'), !water && !o.depth?.tex && !G.split[3] && look.down >= 1 && look.gone <= 0 && look.alpha > 0.99 && Math.hypot(c.eye[0] - at.pos[0], c.eye[2] - at.pos[1]) > 9 + base * 2 ? 1 : 0); gl.uniform4f(U('uG'), ...land.look); gl.uniform2f(U('uEye2'), Math.atan2(c.eye[2] - at.pos[1], c.eye[0] - at.pos[0]), 0);
      gl.uniform3f(U('uCol'), ...F.colour); gl.uniform3f(U('uDust'), ...dust); gl.uniform3f(U('uShade'), ...F.shade);
      gl.uniform3f(U('uX2'), look.thin, o.spark > 0 ? Math.min(1, o.spark) : 0, 0); const tail = water && ev.dots ? foamTail(ev, now, look.dust, sea[0] + ground, o.groundAt) : null; if (tail) gl.uniform4fv(U('uTail[0]'), tail);
      const vertices = 6 * (seg * (10 + T.rows) + (tail ? 20 : 0));
      gl.drawArrays(gl.TRIANGLES, 0, vertices); last = { particles: 0, vertices, draws: 1 };
      const small = F.puff[1] * size, big = F.puff[2] * size, puffs = Math.round(F.puff[0] * T.part), all = puffs + Math.round(F.bits * T.part);
      if (all && look.dust > 0.01) {
        p = made.bits; K.common(p, c); gl.uniform1f(U('uLow'), low); gl.uniform3f(U('uW'), ...sea);
        gl.uniform4f(U('uO'), at.pos[0], at.pos[1], ground, H); gl.uniform2f(U('uV'), ...drag); gl.uniform4f(U('uQ'), G.wind * (water ? 0.75 : 1.15), F.puff[3] * size, look.dust * look.alpha, F.spin); gl.uniform4f(U('uZ'), small, big, water, o.proj[5] * (o.height ?? 844) / 2);
        gl.uniform1f(U('uSoft'), devil ? 1 : 0); gl.uniform1f(U('uCount'), puffBudget(puffs, T.cover, o.proj, Math.hypot(c.eye[0] - at.pos[0], c.eye[1] - ground, c.eye[2] - at.pos[1]), small, big, G.wind * 3 + big)); gl.uniform2i(U('uM'), puffs, all); gl.uniform3f(U('uDust'), ...dust.map(v => v * (1 + clamp((land.look[0] - 0.6) / 0.4) * 0.4))); gl.uniform3f(U('uBit'), ...(water ? F.dust : devil ? [0.42, 0.34, 0.2] : [0.2, 0.15, 0.1]));
        gl.drawArrays(gl.TRIANGLES, 0, all * 6); last = { particles: all, vertices: vertices + all * 6, draws: 2 };
        const w = o.wrap, k = w ? smooth(0.4, 3, w.height) : 0; if (k > 0) { // 有人正被捲著往上（只有那兩秒）：同一批塵團和碎屑在他那個高度再畫一圈，跟著柱子轉，前面的蓋過他
          gl.uniform1f(U('uLow'), 0); gl.uniform3f(U('uW'), 0, 0, 0); gl.uniform2f(U('uV'), 0, 0); gl.uniform4f(U('uO'), w.mid[0], w.mid[1], ground + w.height - 1.6, H); gl.uniform4f(U('uQ'), w.ring * 0.48, 4.2, 0.8 * k * look.alpha, F.spin * 1.6);
          gl.uniform4f(U('uZ'), small * 0.6, big * 0.6, 0, o.proj[5] * (o.height ?? 844) / 2); gl.drawArrays(gl.TRIANGLES, 0, all * 6); last = { particles: all * 2, vertices: vertices + all * 12, draws: 3 };
        }
      }
      K.restore(s);
      return last.draws;
    },
  };
}
