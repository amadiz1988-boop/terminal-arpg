// G8L-211 畫面增強 第三段「鏡頭玻璃層」G1：骨架＋雨；G2：起霧、光暈＋鬼影圓、正午淡光暈／髒污／反光、夜晚散景（設計 g211-gfx-glass PLAN.md §0-§9；
// 使用者 12/09 五點：雨停後玻璃保持濕、天氣轉晴才開始乾；擦與轉鏡頭分開＝手指起點在霧／水上只擦，先留判斷接口 claims；正午也要淡光暈＋髒污＋反光；
// 鬼影圓；強度 關／淡／標準。12/10：預設標準、雨後靜止水點加強暗邊與亮點、雨中水滴跟風向斜流（雷雨更斜））。
// 原廠對照：rAthena 天氣是地圖旗標、roBrowser 的雨雪是世界空間粒子（RainWeather.js／SnowWeather.js），沒有鏡頭前的玻璃；全畫面效果照 Legacy 的後製模組
// 格式登記（PostProcess.js:27 register，program／isActive／init／render／clean，和 odin-dof、odin-gfx C 層同一個接法），原廠檔不改。
// 資料源：第二段 odin-gfx-sky.mjs（伺服器時刻＋地圖名推算的天氣段），不另外推送、不另外算天氣。
// UI 不受影響：名字牌、選單、搖桿是 DOM，本來就不進後製；GL 畫的傷害數字（MapRenderer.js:406 Damage.render，在後製 :427 之前）在玻璃開著的幀延後到
// 後製之後才畫（原函式照呼叫，參數不變）。
// 降級（中控 12/10 裁定：只看玻璃自己的成本，不因遊戲本身慢就關玻璃）：玻璃那一趟的 GPU 時間（EXT_disjoint_timer_query_webgl2）每 gpuSamples 個取中位數，
// 超過 gpuMs 就降一級、不回升（odin-dof nextLevel）：1 全部 → 2 輕量（水滴場 1/6、不做模糊）→ 3 關。瀏覽器沒有這個擴充＝量不到＝不自動降級。
// 零卡頓（12/09 使用者）：四支程式在 stage boot（logo 期間的 warm，odin-rbl-stage.mjs boot）建立並各畫一次（瀏覽器第一次畫才真正編譯，odin-dof R16 的教訓）。
import { gfxMode, median, nextLevel } from './odin-dof.mjs';
import { WEATHER, boundary, environment, segmentAt, weatherOfSegment } from './odin-gfx-sky.mjs';
import { BLUR_FS } from './odin-gfx-glsl.mjs';
import { COMP_FS, DIRT_FS, DROPS_FS, GLASS_VS } from './odin-glass-glsl.mjs';

export const GLASS = Object.freeze({
  rampMs: 2 * 60e3, dryMs: 3 * 60e3, // 開始下雨後 2 分鐘水點長滿；轉晴後 3 分鐘乾
  scale: 1.35, centreRefract: 0.3, refract: 0.06, // 水滴大小（中央角色區不減量：使用者 12/10「水滴完全隨機、不避開角色」）、中央區折射保留多少、折射強度（畫面 uv；著色器裡再夾上限）
  settleMs: 3000, envMs: 1000, // 換圖後幾毫秒不量降級（odin-gfx settleMs）、環境幾毫秒算一次
  gpuMs: 1.5, gpuSamples: 60, // 玻璃 GPU 時間上限（中控規格「三段合計每幀 ≤3 ms」的一半）、幾個量測取一次中位數
  wipe: true, // G3 擦痕（12/17 上線）：起點在霧／水上的手指擦玻璃、不轉鏡頭（claims）
  // 擦痕（PLAN §6）：擦痕圖短邊 grid 格；指痕半徑 r（CSS px）；手指移動超過 slop px 才開始擦（同拖曳門檻 Mobile.js:349，點一下不擦）；霧 fogS 秒長回
  // （著色器 0.045 以下霧全回：膠囊邊緣 0.72＝4 秒、中線 1＝5.7 秒）；水滴依雨量 rainS[0]→rainS[1] 秒補回；fadeMs 淡出一次（15 Hz）；clear：擦痕圖多少以上算「擦乾淨」
  rub: Object.freeze({ grid: 64, r: 30, slop: 10, fogS: 6, rainS: [5, 2], fadeMs: 66, clear: 0.1 }),
  sand: 0.5, // 沙天玻璃邊緣積的細沙（PLAN §3；glassParams sand，畫法同邊緣起霧、沙色；擦過剩 20%）
  pane: Object.freeze({ day: 0.9, night: 0.32 }), // 使用者 12/17「平常沒下雨也要淡淡看得到玻璃」：乾玻璃的斜反光；玻璃越濕越讓給水
  slantMs: 1500, dirt: [256, 448], behind: 0.85, // 斜流角度追上風向／鏡頭轉向的時間常數；髒污貼圖大小（logo 期間畫一次）；太陽在鏡頭背後時光暈留多少（glassParams；使用者 12/10：預設鏡頭下晨昏也要明顯，0.6→0.85）
});
export const LEVEL = Object.freeze({ FULL: 1, LITE: 2, NONE: 3 });
export const STRENGTH = Object.freeze({ off: 0, light: 0.5, std: 1 }); // 使用者 12/09 ⑤：關／淡／標準
export const DEFAULT_STRENGTH = 'std'; // 使用者 12/10：預設標準（設定 UI 在 G3，之前用這個常數）
// 設定（12/16）：玩家選的 關／淡／標準 → 強度（其他值＝標準）；畫面增強選「關」時玻璃也關。gfx()、glass()：app.js audioPrefs 的原值。
export const glassStrength = v => STRENGTH[Object.hasOwn(STRENGTH, v) ? v : DEFAULT_STRENGTH];
export const glassSettings = (gfx, glass) => ({ enabled: () => gfxMode(gfx()) !== 'off', strength: () => glassStrength(glass()) });
const clamp01 = x => Math.min(1, Math.max(0, x));
const smooth = (a, b, x) => { const t = clamp01((x - a) / (b - a)); return t * t * (3 - 2 * t); };
const mix = (a, b, t) => a + (b - a) * t, mix3 = (a, b, t) => a.map((x, i) => mix(x, b[i], t));
const unit2 = (x, y) => { const l = Math.hypot(x, y); return l > 1e-6 ? [x / l, y / l] : null; };
const rainy = kind => (WEATHER[kind]?.rain ?? 0) > 0;
const HOLD = new Set(['cloudy', 'fog']); // 陰天、霧：雨後玻璃保持濕（使用者 12/09 更正）

// 玻璃有多濕（0～1）：同一張圖、同一時刻每個玩家相同（只用天氣段，沒有狀態）。下雨時從段開始 rampMs 內長滿；雨停後只要還是陰天／霧就保持 1；
// 轉成其他天氣（晴、沙）那一段開始才往 0 走，dryMs 乾。室內只有晴天（WEATHER_WEIGHTS.indoor），所以是 0。往回找一定會停：每種氣候都有晴天（測試驗）。
export function glassWet(map, ms) {
  const k = segmentAt(ms), start = boundary(k), kind = weatherOfSegment(map, k);
  if (rainy(kind)) return clamp01((ms - start) / GLASS.rampMs);
  let j = k - 1;
  while (HOLD.has(weatherOfSegment(map, j))) j--;
  if (!rainy(weatherOfSegment(map, j))) return 0;
  return HOLD.has(kind) ? 1 : clamp01(1 - (ms - start) / GLASS.dryMs);
}

// 鏡頭在地面上朝哪邊：cam＝Legacy Camera.modelView（世界→視角，column-major）。right＝畫面往右、up＝畫面往上（斜俯視時就是鏡頭前方），
// 都是地圖水平面上的單位向量 [x, z]（地圖北＝+z、東＝+x，odin-gfx-sky sunVector 同一套；odin-gfx 的雨絲斜向也用 m[0]、m[8]）。沒有鏡頭＝朝北。
export function cameraAxes(cam) {
  return { right: (cam && unit2(cam[0], cam[8])) || [1, 0], up: (cam && unit2(cam[1], cam[9])) || [0, 1] }; // 缺值／全 0＝NaN 或 0 長＝朝北
}
const FOG_CLIMATE = Object.freeze({ snow: 1.4, tropic: 1.2, desert: 0.5 }); // 冷、濕的地圖霧厚，沙漠薄（PLAN §3、§4）
const NONE = Object.freeze({ facing: 0, fog: 0, sand: 0, flare: 0, ghost: 0, dirt: 0, sheen: 0, pane: 0, bokeh: 0, slant: 0, sun: [0.5, 1.6], sunCol: [1, 1, 1], fogCol: [0.86, 0.85, 0.83] });

// 這一刻玻璃要畫什麼（PLAN §3 天氣 × 時段表；外觀數字＝r2 靜態樣張「標準」那一欄）：
// rain 雨量（0～1）、wet 留在玻璃上的水、k 強度、on 要不要跑後製（沒東西＝成本 0）；
// fog 邊緣起霧（霧天最厚，使用者 12/10 降到原來的 0.7；陰雨薄；清晨一點晨霧；玻璃濕的時候一點；冷／濕的地圖夜裡一點），fogCol 霧色（白天灰白、夜裡偏藍，清晨被晨光染暖）；
// flare 太陽那側的亮霧＝太陽在地平線上（仰角 −3°～2° 淡入）×雲少（sunDim）×太陽在鏡頭前方（鏡頭朝向和太陽方位的夾角），晨昏最強、正午剩 55%（使用者 ②正午也要一點）；
// ghost 鬼影圓（使用者 ④，正午淡到 60%）；dirt 髒污底亮（白天，正午最明顯）；sheen 斜向反光（白天，正午最明顯）；bokeh 夜晚散景；
// sun 太陽在畫面的位置（uv：晨昏在畫面上緣內、正午在上緣外；左右照方位，最多到畫面寬的 12%／88%）；sunCol 光色＝第二段的邊緣光色（tod.rim，R9 晨光色會跟著變）；
// slant 會滑的水滴斜流（使用者 12/10 想改點 4：畫面上的風往右多少 × 風力，雷雨更斜；只有下雨時）。
// env：odin-gfx-sky environment()；vendor：伺服器送了原廠 EF_RAIN（地圖旗標）；strength：關／淡／標準；cam：Camera.modelView。
export function glassParams(env, wet, { vendor = false, strength = STRENGTH[DEFAULT_STRENGTH], cam = null } = {}) {
  if (!env || env.indoor || !(strength > 0)) return { rain: 0, wet: 0, k: 0, on: false, ...NONE };
  const rain = Math.max(clamp01(env.weather?.rain ?? 0), vendor ? 1 : 0), w = Math.max(clamp01(wet), rain > 0 ? clamp01(rain) : 0);
  const W = env.weather, tod = env.tod, { elev, az } = env.sun, night = tod.night; // environment() 一定有這些欄位（室內在上面就回了）
  const { right, up } = cameraAxes(cam), a = az * Math.PI / 180, sh = [Math.sin(a), Math.cos(a)];
  const sunUp = smooth(-3, 2, elev), noon = smooth(15, 40, elev), clearSky = smooth(0.6, 1, W.sunDim), pm = az >= 180;
  // 鏡頭前方（GLASS.behind）：RO 預設鏡頭朝北、台灣的太陽整天在南邊，嚴格「只有面向太陽才有」＝不轉鏡頭永遠看不到；背對時留 GLASS.behind、面向時全亮，太陽幾乎在頭頂時不分前後
  const facing = up[0] * sh[0] + up[1] * sh[1], front = mix(mix(GLASS.behind, 1, smooth(-0.3, 0.5, facing)), 0.8, smooth(55, 80, elev));
  const flare = sunUp * mix(1, 0.55, noon) * clearSky * front, dawn = pm ? 0 : (1 - noon) * smooth(-8, -2, elev);
  let sunCol = mix3(tod.rim, [1, 0.97, 0.9], noon);
  if (pm) sunCol = mix3(sunCol, [sunCol[0], sunCol[1] * 0.85, sunCol[2] * 0.75], 1 - noon); // 黃昏更紅
  const cold = env.climate === 'snow' || env.climate === 'tropic' ? 1 : 0;
  const fog = clamp01(Math.max(0.7 * W.fog * (1 - W.sand), 0.2 * smooth(0.6, 0.75, W.cloud), 0.3 * dawn, 0.3 * w, 0.25 * night * cold) * (FOG_CLIMATE[env.climate] ?? 1));
  const sx = right[0] * W.windDir[0] + right[1] * W.windDir[1];
  const slant = rain > 0 ? sx * W.wind * 0.5 : 0; // 風力：雨 0.6、雷雨 1（第二段 WEATHER）＝雷雨斜得多
  const out = {
    rain, wet: w, k: Math.min(1, strength), fog, sand: GLASS.sand * W.sand, flare, ghost: flare * mix(1, 0.6, noon), dirt: sunUp * clearSky * (0.03 + 0.07 * noon),
    sheen: sunUp * (0.3 + 0.7 * noon * clearSky), pane: (1 - w) * mix(GLASS.pane.day, GLASS.pane.night, night), bokeh: night, slant, facing,
    sun: [0.5 + 0.38 * (right[0] * sh[0] + right[1] * sh[1]), 0.9 + 0.49 * noon], sunCol, // 使用者 12/10 方案 b：晨昏的太陽移進畫面上緣內（預設鏡頭也看得到光暈與鬼影），正午照舊在上緣外
    fogCol: mix3(mix3([0.86, 0.85, 0.83], [0.45, 0.5, 0.62], night), sunCol.map(c => c * 0.92), 0.25 * flare),
  };
  out.on = rain > 0.005 || w > 0.005 || fog > 0.02 || out.sand > 0.02 || out.sheen > 0.02 || out.pane > 0.02; // 太陽在地平線上就有反光（≥ 光暈、髒污出現的範圍）
  return out;
}

// 畫面 uv (u, v)（v 向上）上的邊緣霧／沙有多厚：COMP_FS 起霧那一段的同一個式子（不規則邊取平均 0.23；asp＝寬／高，hero＝主角 uv）。
export function fogAt(p, u, v, asp, hero = [0.5, 0.5]) {
  const ed = Math.min(Math.min(u, 1 - u) * asp, Math.min(v, 1 - v)), edge = smooth(0.13, 0.3, Math.hypot((u - hero[0]) * asp, (v - hero[1]) * asp * 1.25));
  return ((p?.fog ?? 0) + (p?.sand ?? 0)) * (p?.k ?? 0) * smooth(0.23, 0, ed) * edge;
}
// 使用者 12/09 ①：手指起點落在玻璃有霧／水的地方＝只擦、不轉鏡頭；乾淨的地方拖曳照原廠轉鏡頭。p：glassParams 的結果；wiped(x, y)：那一點剛擦過
// （擦痕圖；擦乾淨的地方回 true）；misted(x, y)：那一點的邊緣霧／沙（fogAt）；wipe：擦痕功能開了沒。水滴滿畫面都有，霧／沙只在邊緣那一圈。
export function claims(p, { wipe = GLASS.wipe, wiped = () => false, misted = () => 0, x = 0, y = 0 } = {}) {
  return Boolean(wipe && p?.on && (Math.max(p.rain, p.wet) > 0.2 || misted(x, y) > 0.1) && !wiped(x, y));
}
// 擦痕圖（PLAN §6；misty-window 的持續霧緩衝、80.lv 擋風玻璃霜「從邊緣先長回」）：w×h 格蓋整個畫布（uv，v 向上），每格 0～1。手指劃過蓋上膠囊
// （中線 1、半徑處 0.72、外面 0.3r 淡到 0），之後 fade 每次減一點：邊緣先回到 0＝霧從擦痕邊緣往中間長回。take()：有變才給上傳用的位元組。
export function wipeMask(w, h) {
  const val = new Float32Array(w * h), bytes = new Uint8Array(w * h); let live = false, dirty = false;
  const cell = (n, x) => Math.min(n - 1, Math.max(0, Math.floor(x * n)));
  return { w, h, live: () => live, at: (u, v) => val[cell(h, v) * w + cell(w, u)],
    // (ax, ay)→(bx, by)：uv；r：半徑（畫布高的比例）；asp：畫布寬／高
    stroke(ax, ay, bx, by, r, asp) {
      const R = r * 1.3, dx = (bx - ax) * asp, dy = by - ay, L = dx * dx + dy * dy;
      const x0 = Math.max(0, Math.floor((Math.min(ax, bx) - R / asp) * w)), x1 = Math.min(w - 1, Math.floor((Math.max(ax, bx) + R / asp) * w));
      const y0 = Math.max(0, Math.floor((Math.min(ay, by) - R) * h)), y1 = Math.min(h - 1, Math.floor((Math.max(ay, by) + R) * h));
      for (let j = y0; j <= y1; j++) for (let i = x0; i <= x1; i++) {
        const px = ((i + 0.5) / w - ax) * asp, py = (j + 0.5) / h - ay, s = L > 0 ? clamp01((px * dx + py * dy) / L) : 0, d = Math.hypot(px - s * dx, py - s * dy) / r;
        const k = d < 1 ? 1 - 0.28 * d * d : 0.72 * clamp01((1.3 - d) / 0.3), n = j * w + i;
        if (k > val[n]) { val[n] = k; live = dirty = true; }
      }
    },
    fade(by) { if (!live) return; live = false; dirty = true; for (let n = 0; n < val.length; n++) if (val[n] > 0) { val[n] = Math.max(0, val[n] - by); live ||= val[n] > 0; } },
    take() { if (!dirty) return null; dirty = false; for (let n = 0; n < val.length; n++) bytes[n] = val[n] * 255 + 0.5; return bytes; }, // Uint8Array 存值時截掉小數＝四捨五入
  };
}

// Legacy pieces: gl, PostProcess, Damage（Renderer/Effects/Damage.js）、createProgram（WebGL.createShaderProgram）。enabled()：畫面增強設定；
// strength()：關／淡／標準；standDown()：Legacy 排在我們前面的 VerticalFlip／Blind／效能模式（odin-dof 同一組）；hero()：主角在畫面的 uv（y 向上）；
// map()：目前地圖名；clock()：伺服器時刻 ms；vendorRain()：原廠 EF_RAIN 開著；camera()：Camera.modelView（光暈位置、斜流方向）；now()：單調時鐘。
export function installGlass({ gl, PostProcess, Damage, createProgram, enabled = () => true, strength = () => STRENGTH[DEFAULT_STRENGTH], standDown = () => false,
  hero = () => [0.5, 0.5], map = () => '', clock = () => Date.now(), vendorRain = () => false, camera = () => null, now = () => performance.now() }) {
  const P = { blur: createProgram(gl, GLASS_VS, BLUR_FS), drops: createProgram(gl, GLASS_VS, DROPS_FS), comp: createProgram(gl, GLASS_VS, COMP_FS), dirt: createProgram(gl, GLASS_VS, DIRT_FS) };
  const quad = gl.createBuffer(); gl.bindBuffer(gl.ARRAY_BUFFER, quad); gl.bufferData(gl.ARRAY_BUFFER, new Float32Array([-1, -1, 1, -1, -1, 1, -1, 1, 1, -1, 1, 1]), gl.STATIC_DRAW); gl.bindBuffer(gl.ARRAY_BUFFER, null);
  const target = (w, h) => {
    const tex = gl.createTexture(); gl.bindTexture(gl.TEXTURE_2D, tex); gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGBA8, w, h, 0, gl.RGBA, gl.UNSIGNED_BYTE, null);
    for (const [k, v] of [[gl.TEXTURE_MIN_FILTER, gl.LINEAR], [gl.TEXTURE_MAG_FILTER, gl.LINEAR], [gl.TEXTURE_WRAP_S, gl.CLAMP_TO_EDGE], [gl.TEXTURE_WRAP_T, gl.CLAMP_TO_EDGE]]) gl.texParameteri(gl.TEXTURE_2D, k, v);
    const fb = gl.createFramebuffer(); gl.bindFramebuffer(gl.FRAMEBUFFER, fb); gl.framebufferTexture2D(gl.FRAMEBUFFER, gl.COLOR_ATTACHMENT0, gl.TEXTURE_2D, tex, 0);
    gl.bindTexture(gl.TEXTURE_2D, null); return { tex, fb, w, h };
  };
  let T = null; // { a, b 模糊兩張, d 水滴場, div }
  // 擦痕：mask 擦痕圖、wipeTex 它的貼圖（第一次擦時才建，淡完、玻璃停、換圖就刪）；rubs 擦著的手指 id → { x, y 上次蓋到的點, to 這一幀要蓋到哪 }
  let mask = null, wipeTex = null, fadeAt = 0; const rubs = new Map();
  const dropWipe = () => { if (wipeTex) gl.deleteTexture(wipeTex); wipeTex = mask = null; rubs.clear(); };
  const free = () => { if (T) for (const t of [T.a, T.b, T.d]) { gl.deleteTexture(t.tex); gl.deleteFramebuffer(t.fb); } T = null; dropWipe(); };
  const box = () => { const b = gl.canvas?.getBoundingClientRect?.(); return b && b.width > 0 && b.height > 0 ? b : null; }; // 畫布在頁面上的位置（client px）
  function stamp(t) { // 這一幀：每根擦著的手指從上次的點蓋到現在的點（一指一個膠囊）；擦痕 15 Hz 淡一次
    const b = [...rubs.values()].some(r => r.to) ? box() : null;
    if (b) {
      const asp = b.width / b.height, long = Math.min(160, 4 * Math.round(GLASS.rub.grid / 4 * Math.max(asp, 1 / asp))), [w, h] = asp > 1 ? [long, GLASS.rub.grid] : [GLASS.rub.grid, long];
      if (mask && (mask.w !== w || mask.h !== h)) { if (wipeTex) gl.deleteTexture(wipeTex); wipeTex = mask = null; } // 轉向：重來
      if (!mask?.live()) fadeAt = t;
      mask ??= wipeMask(w, h);
      const uv = (x, y) => [(x - b.left) / b.width, 1 - (y - b.top) / b.height];
      for (const r of rubs.values()) if (r.to) { mask.stroke(...uv(r.x, r.y), ...uv(...r.to), GLASS.rub.r / b.height, asp); [r.x, r.y] = r.to; r.to = null; }
    }
    if (mask && t - fadeAt >= GLASS.rub.fadeMs) { mask.fade((t - fadeAt) / 1000 / GLASS.rub.fogS); fadeAt = t; }
    if (mask && !mask.live()) { if (wipeTex) gl.deleteTexture(wipeTex); wipeTex = mask = null; } // 霧都長回來了：貼圖還回去
  }
  function wipeTexture(g) { // 擦痕圖有變就上傳（R8，一格一位元組；貼圖建一次 texStorage2D，之後只 texSubImage2D：每幀重建貼圖在手機上很貴）；沒有擦痕＝null
    const bytes = mask?.take();
    if (!mask || !bytes) return wipeTex;
    if (!wipeTex) {
      g.bindTexture(g.TEXTURE_2D, wipeTex = g.createTexture()); g.texStorage2D(g.TEXTURE_2D, 1, g.R8, mask.w, mask.h);
      for (const [k, v] of [[g.TEXTURE_MIN_FILTER, g.LINEAR], [g.TEXTURE_MAG_FILTER, g.LINEAR], [g.TEXTURE_WRAP_S, g.CLAMP_TO_EDGE], [g.TEXTURE_WRAP_T, g.CLAMP_TO_EDGE]]) g.texParameteri(g.TEXTURE_2D, k, v);
    } else g.bindTexture(g.TEXTURE_2D, wipeTex);
    g.pixelStorei(g.UNPACK_ALIGNMENT, 1); g.texSubImage2D(g.TEXTURE_2D, 0, 0, 0, mask.w, mask.h, g.RED, g.UNSIGNED_BYTE, bytes); g.pixelStorei(g.UNPACK_ALIGNMENT, 4);
    return wipeTex;
  }
  const ensure = (W, H, div) => {
    const w = Math.max(1, Math.round(W / div)), h = Math.max(1, Math.round(H / div));
    if (T && T.d.w === w && T.d.h === h) return T;
    free(); T = { a: target(w, h), b: target(w, h), d: target(w, h), div }; return T;
  };
  const draw = p => { gl.bindBuffer(gl.ARRAY_BUFFER, quad); gl.enableVertexAttribArray(p.attribute.aPosition); gl.vertexAttribPointer(p.attribute.aPosition, 2, gl.FLOAT, false, 0, 0); gl.drawArrays(gl.TRIANGLES, 0, 6); };

  // 髒污貼圖：安裝時（logo 期間）畫一次，一直留著（256×448 RGBA8，約 450 KB）
  const dirt = target(...GLASS.dirt);
  { const was = gl.getParameter(gl.FRAMEBUFFER_BINDING); gl.bindFramebuffer(gl.FRAMEBUFFER, dirt.fb); gl.viewport(0, 0, dirt.w, dirt.h); gl.useProgram(P.dirt); draw(P.dirt); gl.bindFramebuffer(gl.FRAMEBUFFER, was); }
  let level = LEVEL.FULL, params = glassParams(null, 0), active = false, env = null, envAt = -Infinity, mapName = '', settle = 0, wet = 0, slant = 0, slantAt = 0;
  let forced = { ms: null, weather: null, wet: null }, frames = 0, drawn = 0, deferred = null;
  const timer = gl.getExtension('EXT_disjoint_timer_query_webgl2'); let query = null, gpu = [], gpuMedian = null; // 玻璃自己的 GPU 時間（logo 期間取擴充）
  function refresh(t) {
    const m = String(map() ?? '').replace(/\.(gat|rsw)$/i, '');
    if (m !== mapName) { mapName = m; envAt = -Infinity; dropWipe(); } // 降級的 3 秒從重新登記（新圖第一次畫）起算，見 PostProcess.render
    if (t - envAt < GLASS.envMs) return;
    envAt = t;
    const ms = forced.ms ?? clock();
    env = mapName ? environment(mapName, ms, forced.weather) : null;
    wet = forced.wet ?? (forced.weather ? (rainy(forced.weather) ? 1 : 0) : glassWet(mapName, ms));
  }
  function sample(t) { // 降級量測：上一趟玻璃的 GPU 時間好了就收（不等、不卡）；GPU 中斷（disjoint）、換圖後 settleMs 內的不算
    if (!query || !gl.getQueryParameter(query, gl.QUERY_RESULT_AVAILABLE)) return;
    const ms = gl.getQueryParameter(query, gl.QUERY_RESULT) / 1e6, ok = !gl.getParameter(timer.GPU_DISJOINT_EXT);
    gl.deleteQuery(query); query = null;
    if (ok && t >= settle) gpu.push(ms);
    if (gpu.length >= GLASS.gpuSamples) { gpuMedian = median(gpu); level = nextLevel(level, gpuMedian > GLASS.gpuMs); gpu = []; }
  }
  // 一幀：模糊（FULL，而且有水或霧才做）→ 水滴場（有水才做）→ 合成到 out。all：暖機時每支程式都畫
  function pass(g, input, out, p, lv, all = false) {
    const W = g.drawingBufferWidth, H = g.drawingBufferHeight, X = ensure(W, H, lv === LEVEL.FULL ? 4 : 6), t = now();
    const water = all || p.rain > 0.005 || p.wet > 0.005, blur = lv === LEVEL.FULL && (water || p.fog > 0.02 || all);
    const blend = g.isEnabled(g.BLEND), depth = g.isEnabled(g.DEPTH_TEST); g.disable(g.BLEND); g.disable(g.DEPTH_TEST);
    g.activeTexture(g.TEXTURE0);
    if (blur) {
      g.useProgram(P.blur); g.uniform1i(P.blur.uniform.uTex, 0); g.viewport(0, 0, X.a.w, X.a.h);
      let src = input;
      for (let r = 0; r < 2; r++) for (const [dst, dx, dy] of [[X.a, 1, 0], [X.b, 0, 1]]) {
        g.bindFramebuffer(g.FRAMEBUFFER, dst.fb); g.bindTexture(g.TEXTURE_2D, src); g.uniform2f(P.blur.uniform.uStep, dx * 1.6 / dst.w, dy * 1.6 / dst.h); draw(P.blur); src = dst.tex;
      }
    }
    const h = hero(), u = P.drops.uniform;
    slant += (p.slant - slant) * Math.min(1, Math.max(0, t - slantAt) / GLASS.slantMs); slantAt = t; // 風向／鏡頭轉了：斜度慢慢跟上，水滴不會整片跳
    if (water) {
      g.useProgram(P.drops); g.bindFramebuffer(g.FRAMEBUFFER, X.d.fb); g.viewport(0, 0, X.d.w, X.d.h);
      g.uniform1f(u.uTime, (t / 1000) % 3600); g.uniform1f(u.uRain, p.rain); g.uniform1f(u.uWet, p.wet); g.uniform1f(u.uAspect, W / Math.max(1, H));
      g.uniform1f(u.uScale, GLASS.scale); g.uniform1f(u.uSlant, slant); draw(P.drops);
    }
    PostProcess.beforeRenderPass(g, out);
    const c = P.comp.uniform; g.useProgram(P.comp);
    g.activeTexture(g.TEXTURE0); g.bindTexture(g.TEXTURE_2D, input); g.uniform1i(c.uScene, 0);
    g.activeTexture(g.TEXTURE1); g.bindTexture(g.TEXTURE_2D, blur ? X.b.tex : input); g.uniform1i(c.uBlur, 1);
    g.activeTexture(g.TEXTURE2); g.bindTexture(g.TEXTURE_2D, X.d.tex); g.uniform1i(c.uDrops, 2);
    g.activeTexture(g.TEXTURE3); g.bindTexture(g.TEXTURE_2D, dirt.tex); g.uniform1i(c.uDirt, 3);
    const wt = wipeTexture(g); g.activeTexture(g.TEXTURE4); g.bindTexture(g.TEXTURE_2D, wt); g.uniform1i(c.uWipe, 4); g.uniform1f(c.uWipeOn, wt ? 1 : 0);
    g.uniform1f(c.uDropBack, 1 - mix(GLASS.rub.rainS[0], GLASS.rub.rainS[1], clamp01(p.rain)) / GLASS.rub.fogS); g.uniform1f(c.uSand, p.sand); // 擦痕裡的水滴：雨越大越快補回
    g.uniform2f(c.uDropStep, 1 / X.d.w, 1 / X.d.h); g.uniform2f(c.uHero, h[0], h[1]); g.uniform1f(c.uDropsOn, water ? 1 : 0); g.uniform1f(c.uRain, p.rain); g.uniform1f(c.uWet, p.wet);
    g.uniform1f(c.uRefract, GLASS.refract); g.uniform1f(c.uAspect, W / Math.max(1, H)); g.uniform1f(c.uCenterRefract, GLASS.centreRefract); g.uniform1f(c.uK, p.k);
    for (const [n, v] of [['uFog', p.fog], ['uFlare', p.flare], ['uGhost', p.ghost], ['uDirtK', p.dirt], ['uSheen', p.sheen], ['uPane', p.pane], ['uBokeh', lv === LEVEL.FULL ? p.bokeh : 0]]) g.uniform1f(c[n], v);
    g.uniform2f(c.uSun, p.sun[0], p.sun[1]); g.uniform3f(c.uSunCol, ...p.sunCol); g.uniform3f(c.uFogCol, ...p.fogCol);
    draw(P.comp);
    for (const i of [4, 3, 2, 1]) { g.activeTexture(g.TEXTURE0 + i); g.bindTexture(g.TEXTURE_2D, null); } g.activeTexture(g.TEXTURE0);
    PostProcess.afterRenderPass(g);
    if (blend) g.enable(g.BLEND); if (depth) g.enable(g.DEPTH_TEST);
  }
  // 暖機（logo 期間）：每支程式在 4×4 的暫存目標各畫一次、強度 0，然後放掉。
  {
    const w = target(4, 4), was = gl.getParameter(gl.FRAMEBUFFER_BINDING);
    pass(gl, w.tex, { framebuffer: w.fb, width: 4, height: 4 }, { ...glassParams(null, 0), on: true }, LEVEL.FULL, true);
    free(); gl.deleteTexture(w.tex); gl.deleteFramebuffer(w.fb); gl.bindFramebuffer(gl.FRAMEBUFFER, was);
  }
  const Module = {
    program: () => P.comp,
    isActive() {
      const t = now(); frames++;
      refresh(t);
      params = glassParams(env, wet, { vendor: Boolean(vendorRain()), strength: Number(strength()), cam: camera() }); // 每幀：鏡頭轉了光暈跟著走（環境每秒算一次）
      sample(t); // 降級在這一幀就生效
      active = Boolean(enabled()) && level < LEVEL.NONE && params.on && !standDown();
      if (!active) free(); // 沒東西：放掉三張目標（和擦痕），場景直接畫到畫面（成本 0）
      else stamp(t);
      return active;
    },
    init() {}, // 程式在安裝時（logo 期間）就建好；換圖重新登記不再編譯
    clean() { free(); }, // 換圖：擦痕也清掉
    render(g, input, out) {
      drawn = frames;
      const q = timer && !query && !g.getQuery(timer.TIME_ELAPSED_EXT, timer.CURRENT_QUERY_EXT) ? g.createQuery() : null; // 一次只量一趟；別人在量（整幀計時）就不量
      if (q) g.beginQuery(timer.TIME_ELAPSED_EXT, q);
      pass(g, input, out, params, level);
      if (q) { g.endQuery(timer.TIME_ELAPSED_EXT); query = q; }
    },
  };
  // 登記：Legacy 換圖時 PostProcess.clean 清空模組清單（PostProcess.js:195-198）；每幀後製開始前補登記，排在這一幀以前登記的所有模組之後（最後一層）
  let registered = false;
  const clean = PostProcess.clean, render = PostProcess.render, damage = Damage.render;
  PostProcess.clean = function (...args) { registered = false; return clean.apply(this, args); };
  // 傷害數字：玻璃這一幀開著就先記下參數，後製畫完再畫到畫面上（不被水滴折射）
  Damage.render = function (...args) { if (active && registered) { deferred = args; return undefined; } return damage.apply(this, args); };
  PostProcess.render = function (g, ...rest) {
    const r = render.call(this, g, ...rest);
    if (!registered) { registered = true; PostProcess.register(Module, gl); settle = now() + GLASS.settleMs; } // 新圖第一次畫出來才起算（載圖比 3 秒久也不算；odin-gfx 從 Ground.init 起算）
    if (deferred) { const a = deferred; deferred = null; g.bindFramebuffer(g.FRAMEBUFFER, null); g.viewport(0, 0, g.drawingBufferWidth, g.drawingBufferHeight); damage.apply(Damage, a); }
    return r;
  };
  return {
    level: () => level,
    params: () => ({ ...params, slantNow: slant }),
    // 頁面的手指（client px）：claims＝起點在霧／水上（擦、不轉鏡頭）；rub(id, x, y)＝那根手指移到 (x, y)（第一次＝按下的點；x null＝放開）
    claims(x, y) {
      const b = box(); if (!b || x < b.left || x > b.right || y < b.top || y > b.bottom) return false;
      const u = (x - b.left) / b.width, v = 1 - (y - b.top) / b.height;
      return claims(active ? params : null, { x: u, y: v, misted: () => fogAt(params, u, v, b.width / b.height, hero()), wiped: () => (mask?.at(u, v) ?? 0) > GLASS.rub.clear });
    },
    rub(id, x, y) {
      const r = rubs.get(id);
      if (x === null || x === undefined) rubs.delete(id);
      else if (!r) rubs.set(id, { x, y, to: null, moved: false });
      else if (r.moved || Math.hypot(x - r.x, y - r.y) > GLASS.rub.slop) { r.moved = true; r.to = [x, y]; } // 點一下（沒移超過 slop）不擦
    },
    // 診斷／截圖用：固定時刻、天氣、玻璃濕度（null 回到實際）
    force({ ms = null, weather = null, wet = null } = {}) { forced = { ms: Number.isFinite(ms) ? ms : null, weather: WEATHER[weather] ? weather : null, wet: Number.isFinite(wet) ? clamp01(wet) : null }; envAt = -Infinity; },
    forceLevel(n) { level = n; },
    diagnostics: () => ({ level, active, gpu: timer ? gpuMedian : 'n/a', registered, drawn: drawn === frames, map: mapName, targets: T ? [T.d.w, T.d.h] : null, rain: +params.rain.toFixed(2), wet: +params.wet.toFixed(2), k: params.k, weather: env?.weather?.kind ?? null,
      fog: +params.fog.toFixed(2), sand: +params.sand.toFixed(2), wipe: mask ? [mask.w, mask.h] : null, rubs: rubs.size, flare: +params.flare.toFixed(2), ghost: +params.ghost.toFixed(2), dirt: +params.dirt.toFixed(3), sheen: +params.sheen.toFixed(2), pane: +params.pane.toFixed(2), bokeh: +params.bokeh.toFixed(2),
      slant: +slant.toFixed(2), facing: +(params.facing ?? 0).toFixed(2), sun: params.sun.map(x => +x.toFixed(2)), elev: env ? +(env.sun?.elev ?? 0).toFixed(1) : null }),
  };
}
