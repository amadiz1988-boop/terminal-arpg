// G8L-211 畫面增強 第三段「鏡頭玻璃層」G1：骨架＋雨；G2：起霧、光暈、正午淡光暈／髒污／反光、夜晚散景；R7：一顆顆真的水珠（odin-glass-water*.mjs）（設計 g211-gfx-glass PLAN.md §0-§9；
// 使用者 12/09 五點：雨停後玻璃保持濕、天氣轉晴才開始乾；擦與轉鏡頭分開＝手指起點在霧／水上只擦，先留判斷接口 claims；正午也要淡光暈＋髒污＋反光；
// 鬼影圓（12/23 R5 拿掉：那是相機鏡頭才有的）；強度 關／淡／標準。12/10：預設標準、雨後靜止水點加強暗邊與亮點、雨中水滴跟風向斜流（雷雨更斜））。
// 原廠對照：rAthena 天氣是地圖旗標、roBrowser 的雨雪是世界空間粒子（RainWeather.js／SnowWeather.js），沒有鏡頭前的玻璃；全畫面效果照 Legacy 的後製模組
// 格式登記（PostProcess.js:27 register，program／isActive／init／render／clean，和 odin-dof、odin-gfx C 層同一個接法），原廠檔不改。
// 資料源：第二段 odin-gfx-sky.mjs（伺服器時刻＋地圖名推算的天氣段），不另外推送、不另外算天氣。
// UI 不受影響：名字牌、選單、搖桿是 DOM，本來就不進後製；GL 畫的傷害數字（MapRenderer.js:406 Damage.render，在後製 :427 之前）在玻璃開著的幀延後到
// 後製之後才畫（原函式照呼叫，參數不變）。
// 忙的時候畫幾成由畫質平衡器給（odin-balance.mjs）：fine() 細節（1 → 0：細水珠一顆顆少到省電級的數量、色散淡掉，每顆的樣子不變）、air() 玻璃上的薄霧、光暈、水珠的影子（淡到 0 就省掉那幾趟，縮圖與倒影圖也少更新幾次）。
// 水珠、霧天與沙天的玻璃、乾玻璃的倒影每一級都在（使用者 12/23：抬高視角後水珠整片不見）。
// 以前自己量顯示卡時間、只降不升（中控 12/10「只看玻璃自己」），iPhone 沒有那個計時功能所以從來不降；12/22 使用者定案一個平衡器取代。
// 讓開（12/22 使用者：用服務、開大視窗時玻璃是阻礙）：covered() 為真就 0.4 秒淡出、之後整層不畫（目標貼圖都還回去），回到風景 0.8 秒淡入；擦痕留著，回來時照經過的時間恢復。
// 零卡頓（12/09 使用者）：程式都在 stage boot（logo 期間的 warm，odin-rbl-stage.mjs boot）建立並各畫一次（瀏覽器第一次畫才真正編譯，odin-dof R16 的教訓）。
import { gfxMode } from './odin-dof.mjs';
import { WEATHER, boundary, environment, hash32, segmentAt, sunVector, weatherOfSegment } from './odin-gfx-sky.mjs';
import { COMP_FS, COMP_VS, DIRT_FS, GLASS_VS, LAYER_FS, LITE_FS, MOTE_FS, OVER_FS, OVER_MIX_FS, OVER_MOTE_FS, OVER_OUT_FS, OVER_RIM_FS, RIM_FS } from './odin-glass-glsl.mjs';
import { WATER, createWater, fromMiddle, rim } from './odin-glass-water.mjs';
import { createWaterLayer } from './odin-glass-water-gl.mjs';

export const GLASS = Object.freeze({
  rampMs: 2 * 60e3, dryMs: 3 * 60e3, clearMs: 150e3, // 開始下雨後 2 分鐘水點長滿；轉晴後 3 分鐘乾（使用者 12/09）。clearMs：天氣換手要 4 分鐘，太陽露臉（2 分半）才算轉晴——不然太陽還沒出來玻璃就乾了，看不到「雨停、太陽照著水珠」（R7）
  water: 0.5, // 玻璃上的水剩幾成（水滴＋細水珠；使用者 12/24「大雨的水珠太多」）
  beads: 5600, save: 0.43, thin: 0.6, spare: 0.3, film: 0.1, // 真實水珠（R7）：滿玻璃的細水珠幾顆、省電級畫幾成（不做色散）、平衡器收掉薄霧那兩級再剩幾成、主角周圍留幾成（位置照樣隨機，使用者 12/10）、濕玻璃整片的薄霧多厚
  envMs: 1000, // 環境幾毫秒算一次
  soakMs: 22000, // 一大片水打上來之後，玻璃幾毫秒慢慢回到原本的乾濕
  wipe: true, // G3 擦痕（12/17 上線）：起點在霧／水上的手指擦玻璃、不轉鏡頭（claims）
  // 擦痕（PLAN §6；R2 12/17 使用者「像手指、可以畫畫寫字」）：擦痕圖短邊 grid 格；指痕半徑 r（CSS px，看得見的寬約 45 px＝手指）；手指移動超過 slop px
  // 才開始擦（同拖曳門檻 Mobile.js:349，點一下不擦）；fogS：擦痕值每秒減 1/fogS（膠囊邊 0.9 約 8 秒、中線 1 約 9.5 秒開始糊，14 秒長滿＝邊緣先回）；
  // 雨天（使用者 12/24「擦乾淨的地方先不要再有雨水，不然沒辦法換視角」）：rainS 比 fogS 慢（約 15 秒才濕回來），這段時間雨滴不落在上面；near：起點離擦乾淨的地方這麼近（CSS px）就轉鏡頭（手指按不準那條 45 px 的線）；fadeMs 淡出一次（15 Hz）；clear：擦痕圖多少以上算「擦乾淨」；chain：放開後幾毫秒內下一筆仍算在寫字；
  // push：被手指推開的水珠最多幾顆（雨天，聚成大顆往下流）
  rub: Object.freeze({ grid: 96, r: 15, slop: 10, fogS: 14, rainS: 20, near: 40, fadeMs: 66, clear: 0.1, chain: 1500, push: 32 }),
  motes: 260, motesLeast: 0.5, // 光裡的浮塵（12/23）：整個畫面幾顆（只有光暈照到的看得見）、平衡器收掉薄霧那兩級剩幾成
  light: 0.4, lightMs: 30, slowMs: 100, // 光圖（倒影＋光源附近的髒污）的 1.0 代表多亮（8 位元圖用滿範圍）、鏡頭不動時幾毫秒重畫一次、忙的時候不管動不動都隔幾毫秒
  drift: 0.011, // 倒影裡的雲每秒飄多少（雜訊圖的比例；20 秒約 1～2 朵雲寬）
  away: Object.freeze({ outMs: 400, inMs: 800, gapMs: 1000 }), // 讓開的淡出、淡入；超過 gapMs 沒畫（切走分頁、換圖、切出 App）＝剛回到風景，也從 0 淡入
  mist: 0.6, // R2 ①：霧天玻璃整片起霧（主角那一圈剩 22%；邊緣那一圈照舊更厚）
  sand: 0.5, // 沙天玻璃邊緣積的細沙（PLAN §3；glassParams sand，畫法同邊緣起霧、沙色；擦過剩 20%）
  pane: Object.freeze({ day: 0.9, night: 0.6 }), // 使用者 12/17「平常沒下雨也要淡淡看得到玻璃」：乾玻璃的環境倒影與最外圈折射（12/22 取代斜反光）；玻璃越濕越讓給水
  slantMs: 1500, dirt: [256, 448], behind: 0.3, halo: Object.freeze({ far: [2.2, 4.4], top: 0.55 }), // 斜流角度追上風向／鏡頭轉向的時間常數；髒污貼圖大小（logo 期間畫一次）；太陽在鏡頭背後時還剩幾成（12/22 R5：不畫假太陽，只有靠太陽那一側淡淡的斜光，跟著方位慢慢轉；使用者 12/24：晴天在背後＝0，玻璃乾淨）；halo 光暈：far 往外多快淡掉 [其他天氣, 晴天]（晴天要看得出中心在太陽）、top 中心多亮
});
export const STRENGTH = Object.freeze({ off: 0, light: 0.5, std: 1 }); // 使用者 12/09 ⑤：關／淡／標準
export const DEFAULT_STRENGTH = 'std'; // 使用者 12/10：預設標準（設定 UI 在 G3，之前用這個常數）
// 設定（12/16）：玩家選的 關／淡／標準 → 強度（其他值＝標準；淡＝霧與光淡一半、水少一點）；畫面增強選「關」時玻璃也關。gfx()、glass()：app.js audioPrefs 的原值。
export const glassStrength = v => STRENGTH[Object.hasOwn(STRENGTH, v) ? v : DEFAULT_STRENGTH];
// 省力玻璃（FPS-L1 R4，12/24）先關著：手機實測（12/24 05:20，三次交替）比舊玻璃慢 0.9～4.6 毫秒，查清楚前用舊的。網址加 ?glass=new 打開（記在這支裝置上，之後不用再加；?glass=old 取消）。回 true＝用省力的
export function leanChoice(search = globalThis.location?.search ?? '', store = null) {
  let q = null; try { q = new URLSearchParams(search).get('glass'); store ??= globalThis.localStorage; } catch { /* 沒有網址、不給存（無痕） */ }
  try { if (q === 'old' || q === 'new') store.setItem('g8l-glass', q); else q = store.getItem('g8l-glass'); } catch { /* 存不了：只照網址 */ }
  return q === 'new';
}
// 疊上去版（FPS-L1 第九階段，12/24）：網址加 ?glass=over 打開；?glass=wet＝只在濕或有霧時用、乾玻璃照舊（乾的舊畫法本來就只有兩筆）。和省力玻璃記在同一格，?glass=old／new 取消。回 'over'／'wet'／null
// ?glass=dry（12/25 手機變熱；使用者 12/25 起沒選過就是它，?glass=old 關）：這一格沒有人要場景的貼圖時，場景直接畫到畫布，玻璃疊上去；濕的照舊畫法。
// ?glass=damp（12/29）：濕的也這樣畫，有人要貼圖的那一格讀貼圖疊上去（over）。電腦省，預設用它；手機實測（12/29，雨夜）整格 3.1 → 8.1 毫秒，手機退回 dry。手機的畫布這時才帶深度（odin-rbl-context.mjs），所以要重開頁
// ?glass=once（12/29，預設關，等手機量）：場景一律先畫進後製那一張，最後一趟把景、玻璃、最外圈的彎折一起畫到畫布。畫布不用深度，也不會畫到一半被抄走
const PLANS = new Set(['over', 'wet', 'dry', 'damp', 'once']);
export const laid = plan => plan === 'dry' || plan === 'damp'; // 場景直接畫在畫布上的那兩種
export function planChoice(search = globalThis.location?.search ?? '', store = null) {
  let q = null; try { q = new URLSearchParams(search).get('glass'); store ??= globalThis.localStorage; } catch { /* 沒有網址、不給存（無痕） */ }
  try { if (PLANS.has(q)) store.setItem('g8l-glass', q); else if (q !== 'old' && q !== 'new') q = store.getItem('g8l-glass'); } catch { /* 存不了：只照網址 */ }
  return PLANS.has(q) ? q : q === 'old' || q === 'new' ? null : globalThis.devicePixelRatio >= 2 ? 'dry' : 'damp'; // 手機（同 odin-rbl-context.mjs contextOptions）：雨天用舊畫法。要退回 12/29 的樣子，這裡一律 'damp'
}
export const glassSettings = (gfx, glass) => ({ enabled: () => gfxMode(gfx()) !== 'off', strength: () => glassStrength(glass()), fine: () => (gfxMode(gfx()) === 'save' ? 0 : 1) }); // 省電：水珠少一點、不做色散，每顆的樣子不變（R7）
const clamp01 = x => Math.min(1, Math.max(0, x));
const smooth = (a, b, x) => { const t = clamp01((x - a) / (b - a)); return t * t * (3 - 2 * t); };
const mix = (a, b, t) => a + (b - a) * t, mix3 = (a, b, t) => a.map((x, i) => mix(x, b[i], t));
const unit2 = (x, y) => { const l = Math.hypot(x, y); return l > 1e-6 ? [x / l, y / l] : null; };
const rainy = kind => (WEATHER[kind]?.rain ?? 0) > 0;
const HOLD = new Set(['cloudy', 'fog']); // 陰天、霧：雨後玻璃保持濕（使用者 12/09 更正）

// 玻璃有多濕（0～1）：同一張圖、同一時刻每個玩家相同（只用天氣段，沒有狀態）。下雨時從段開始 rampMs 內長滿；雨停後只要還是陰天／霧就保持 1；
// 轉成其他天氣（晴、沙）、太陽露臉（clearMs）之後才往 0 走，dryMs 乾。室內只有晴天（WEATHER_WEIGHTS.indoor），所以是 0。往回找一定會停：每種氣候都有晴天（測試驗）。
export function glassWet(map, ms) {
  const k = segmentAt(ms), start = boundary(k), kind = weatherOfSegment(map, k);
  if (rainy(kind)) return clamp01((ms - start) / GLASS.rampMs);
  let j = k - 1;
  while (HOLD.has(weatherOfSegment(map, j))) j--;
  if (!rainy(weatherOfSegment(map, j))) return 0;
  return HOLD.has(kind) ? 1 : clamp01(1 - (ms - start - GLASS.clearMs) / GLASS.dryMs);
}

// 鏡頭在地面上朝哪邊：cam＝Legacy Camera.modelView（世界→視角，column-major）。right＝畫面往右、up＝畫面往上（斜俯視時就是鏡頭前方），
// 都是地圖水平面上的單位向量 [x, z]（地圖北＝+z、東＝+x，odin-gfx-sky sunVector 同一套；odin-gfx 的雨絲斜向也用 m[0]、m[8]）。沒有鏡頭＝朝北。
export function cameraAxes(cam) {
  return { right: (cam && unit2(cam[0], cam[8])) || [1, 0], up: (cam && unit2(cam[1], cam[9])) || [0, 1] }; // 缺值／全 0＝NaN 或 0 長＝朝北
}
const FOG_CLIMATE = Object.freeze({ snow: 1.4, tropic: 1.2, desert: 0.5 }); // 冷、濕的地圖霧厚，沙漠薄（PLAN §3、§4）
const NONE = Object.freeze({ fall: 0, dew: 0, low: 1, beam: [0, 0, 0], sky: [0.4, 0.45, 0.5], facing: 0, fog: 0, mist: 0, sand: 0, flare: 0, halo: [2.2, 0], dirt: 0, sheen: 0, pane: 0, bokeh: 0, slant: 0, sun: [0.5, 1.6], sunCol: [1, 1, 1], fogCol: [0.86, 0.85, 0.83], key: Object.freeze({ dir: [0, -1, 0], col: [1, 1, 1], sky: 0, skyCol: [1, 1, 1], gain: 0, soft: 0, moon: 0, at: [0.5, 1.6], front: 0, pane: 0 }) });
// 鏡頭的三個世界方向（uEnv）：畫面右、畫面上、鏡頭背後（右×上；Legacy 世界座標上方是 -y），和眼睛的位置（x、z）。沒有鏡頭＝朝北俯視 60°。
export function cameraFrame(cam) {
  const n = v => { const l = Math.hypot(...v) || 1; return v.map(x => x / l); };
  const right = cam ? n([cam[0], cam[4], cam[8]]) : [1, 0, 0], up = cam ? n([cam[1], cam[5], cam[9]]) : [0, -0.5, 0.866];
  const back = [right[1] * up[2] - right[2] * up[1], right[2] * up[0] - right[0] * up[2], right[0] * up[1] - right[1] * up[0]];
  const eye = cam ? [0, 2].map(i => -(cam[i * 4] * (cam[12] ?? 0) + cam[i * 4 + 1] * (cam[13] ?? 0) + cam[i * 4 + 2] * (cam[14] ?? 0))) : [0, 0];
  return { right, up, back, eye };
}

// 光（太陽、月亮：無限遠的方向 dir，指向光源）照到玻璃的哪裡（R5）：真的方向經過目前鏡頭投影到畫面。cam＝鏡頭座標的方向（x 右、y 上、z 往前）；at＝畫面位置（uv，可以在畫面外）；
// front＝在鏡頭前面幾分（0＝在背後：不畫假太陽，at 放在靠近它的那個畫面邊外）。proj：Camera.projection
export function lightOnGlass(F, dir, proj) {
  const dot = v => v[0] * dir[0] + v[1] * dir[1] + v[2] * dir[2], cam = [dot(F.right), dot(F.up), -dot(F.back)], [x, y, z] = cam, front = smooth(0.05, 0.3, z), l = Math.hypot(x, y) || 1, edge = [0.5 + 0.75 * x / l, 0.5 + 0.75 * y / l];
  const on = z > 0.05 ? [0.5 + 0.5 * ((proj?.[0] ?? 5.2) * x / z - (proj?.[8] ?? 0)), 0.5 + 0.5 * ((proj?.[5] ?? 2.4) * y / z - (proj?.[9] ?? 0))].map(v => Math.min(4, Math.max(-3, v))) : edge;
  return { cam, at: on.map((v, i) => mix(edge[i], v, front)), front };
}

// 這一刻玻璃要畫什麼（PLAN §3 天氣 × 時段表；外觀數字＝r2 靜態樣張「標準」那一欄）：
// rain 雨量（0～1）、wet 留在玻璃上的水、k 強度、on 要不要跑後製（沒東西＝成本 0）；
// fog 邊緣起霧（霧天最厚，使用者 12/10 降到原來的 0.7；mist 霧天整片起霧（R2 ①，主角那一圈淡）；陰雨薄；清晨一點晨霧、冷／濕的地圖夜裡一點：晴天都沒有（gloom：使用者 12/24、12/25「大晴天，擋風玻璃四周卻有霧氣」）；玻璃濕的時候一點），fogCol 霧色（白天灰白、夜裡偏藍，清晨被晨光染暖）；
// flare 太陽那側的亮霧＝太陽在地平線上（仰角 −3°～2° 淡入）×雲少（sunDim）×太陽在鏡頭前方（鏡頭朝向和太陽方位的夾角），晨昏最強、正午剩 55%（使用者 ②正午也要一點）；
// dirt 髒污底亮（白天，正午最明顯）；sheen 反光多亮（白天，正午最明顯；key 用它）；bokeh 夜晚散景；
// sun 太陽在畫面的位置（uv，R5：真的方向投影到畫面，lightOnGlass；在背後＝靠太陽那個畫面邊的外面）；sunCol 光色＝第二段的邊緣光色（tod.rim，R9 晨光色會跟著變）；
// slant 會滑的水滴斜流（使用者 12/10 想改點 4：畫面上的風往右多少 × 風力，雷雨更斜；只有下雨時）。
// env：odin-gfx-sky environment()；vendor：伺服器送了原廠 EF_RAIN（地圖旗標）；strength：關／淡／標準；cam：Camera.modelView。
// 晴天（calm，使用者 12/24「擋風玻璃上有一層像雲的霧氣，沒看到光暈」）：雲影、樹影不蓋在玻璃上（key.pane 0），光暈是一圈完整的、中心對準天空照片裡的太陽（seen：odin-sky photoSun），太陽在背後就沒有光暈和髒污。其他天氣、夜裡照舊。
// 日蝕（env.sunShown：太陽剩幾成，odin-sky-wonders wonderLight）：光暈、刮痕、指紋、浮塵都是陽光照出來的，太陽被遮多少就少多少。
export function glassParams(env, wet, { vendor = false, strength = STRENGTH[DEFAULT_STRENGTH], cam = null, proj = null, seen = null } = {}) {
  if (!env || env.indoor || !(strength > 0)) return { rain: 0, wet: 0, k: 0, on: false, ...NONE };
  const rain = Math.max(clamp01(env.weather?.rain ?? 0), vendor ? 1 : 0), w = Math.max(clamp01(wet), rain > 0 ? clamp01(rain) : 0);
  const W = env.weather, tod = env.tod, { elev, az } = env.sun, night = tod.night; // environment() 一定有這些欄位（室內在上面就回了）
  const { right, up } = cameraAxes(cam), F = cameraFrame(cam), a = az * Math.PI / 180, sh = [Math.sin(a), Math.cos(a)];
  const sunUp = smooth(-3, 2, elev) * (env.sunShown ?? 1), noon = smooth(15, 40, elev), clearSky = smooth(0.6, 1, W.sunDim), pm = az >= 180;
  const facing = up[0] * sh[0] + up[1] * sh[1], sunAt = lightOnGlass(F, sunVector(elev, az), proj), front = mix(GLASS.behind, 1, sunAt.front);
  const flare = sunUp * mix(1, 0.55, noon) * clearSky * front, dawn = pm ? 0 : (1 - noon) * smooth(-8, -2, elev);
  const calm = elev > -4 ? clearSky * (1 - W.sand) : 0, up2 = mix(elev, seen?.up ?? elev, calm), spot = calm > 0 ? lightOnGlass(F, sunVector(up2, az + calm * (seen?.turn ?? 0)), proj) : sunAt;
  const glare = calm > 0 ? sunUp * mix(1, 0.55, noon) * clearSky * mix(GLASS.behind * (1 - calm), 1, spot.front) * mix(1, seen?.k ?? 1, calm) : flare;
  let sunCol = mix3(tod.rim, [1, 0.97, 0.9], noon);
  if (pm) sunCol = mix3(sunCol, [sunCol[0], sunCol[1] * 0.85, sunCol[2] * 0.75], 1 - noon); // 黃昏更紅
  const cold = env.climate === 'snow' || env.climate === 'tropic' ? 1 : 0, gloom = 1 - clearSky * (1 - W.sand); // gloom：天多陰（晴 0；陰、雨、霧、雪、沙 1）
  const fog = clamp01(Math.max(0.7 * W.fog * (1 - W.sand), 0.2 * smooth(0.6, 0.75, W.cloud), 0.3 * dawn * gloom, 0.3 * w, 0.25 * night * cold * gloom) * (FOG_CLIMATE[env.climate] ?? 1));
  const sx = right[0] * W.windDir[0] + right[1] * W.windDir[1];
  const slant = rain > 0 ? sx * W.wind * 0.5 : 0; // 風力：雨 0.6、雷雨 1（第二段 WEATHER）＝雷雨斜得多
  const out = {
    rain, wet: w, k: Math.min(1, strength), fog, mist: GLASS.mist * smooth(0.5, 1, W.fog), sand: GLASS.sand * W.sand, flare: glare, halo: [mix(...GLASS.halo.far, calm), glare * GLASS.halo.top], dirt: sunUp * clearSky * (0.03 + 0.07 * noon) * (1 - calm),
    sheen: sunUp * (0.3 + 0.7 * noon * clearSky), pane: (1 - w) * mix(GLASS.pane.day, GLASS.pane.night, night), bokeh: night, slant, facing,
    sun: spot.at, sunCol,
    fogCol: mix3(mix3([0.86, 0.85, 0.83], [0.45, 0.5, 0.62], night), sunCol.map(c => c * 0.92), 0.25 * flare),
  };
  // 環境倒影的光（12/22）：白天是太陽（sheen）、夜裡是月亮（方位對面、仰角 35°，同 odin-gfx sunL）；仰角 −3°～−5° 兩邊都是 0，換手不跳。dir／col 主光方向與顏色，sky／skyCol 其他方向的天光
  // （相對主光；陰天沒有主光、整片天一樣亮），gain 倒影多亮、soft 邊緣散開（夜裡沒有強光源：中控 12/22 看樣片「像一團團貼上去的煙」，減半並放軟）；moon／at：月光照亮玻璃上的灰（同太陽：在鏡頭前方才明顯）
  const day = elev > -4, moon = smooth(5, 12, -elev), dir = day ? sunVector(Math.max(elev, 2), az) : sunVector(35, az + 180), on1 = day ? sunAt : lightOnGlass(F, dir, proj);
  out.key = { dir, front: on1.front, col: day ? sunCol.map(c => c * clearSky) : [0.62 * clearSky, 0.74 * clearSky, clearSky], sky: mix(1, day ? mix(0.3, 0.1, noon) : 0.25, clearSky), skyCol: mix3([0.72, 0.84, 1], [0.4, 0.5, 0.75], night),
    gain: 0.2 * (day ? Math.max(out.sheen, 0.55 * sunUp) : 0.4 * moon), soft: day ? 0 : 1, moon: 0.45 * moon * clearSky * mix(0.3, 1, on1.front), at: on1.at, pane: out.pane * (1 - calm) };
  // 真實水珠（R7）：fall 這一刻的雨量（暴雨 1.6：打上來的雨滴比較多）；beam 穿過水滴的光（線性光：太陽貼近地平線橘紅、升高變白，夜裡月亮冷白；雲遮住＝0）；sky 水滴裡看到的、畫面外上方的天光（線性光）：雨天灰白、晴天帶藍、晨昏帶晨光色、夜裡很暗
  out.fall = Math.max(env.weather?.rain ?? 0, vendor ? 1 : 0, 0.05 * smooth(0.5, 1, W.fog)); out.dew = Math.max(w, 0.85 * smooth(0.5, 1, W.fog)); // dew 玻璃上有多少細水珠：霧天沒下雨也會凝結出來，慢慢聚成小滴、偶爾滑一道
  out.beam = day ? mix3(mix3([1, 0.34, 0.08], [1, 0.82, 0.58], smooth(1, 11, elev)), [1, 0.96, 0.88], smooth(10, 30, elev)).map(c => c * sunUp * clearSky) : [0.10, 0.13, 0.20].map(c => c * moon * clearSky);
  out.sky = mix3(mix3([0.42, 0.45, 0.48], [0.42, 0.58, 0.86], clearSky), sunCol.map(c => c * c * 0.8), flare * (1 - noon) * 0.5).map((c, i) => c * tod.tint[i] * tod.tint[i] * (1 - 0.8 * night));
  out.low = 1 + 0.6 * (1 - smooth(1, 12, elev)); // 太陽貼近地平線：光斜斜穿過玻璃，整片發霧、光暈大（R5）
  out.on = rain > 0.005 || w > 0.005 || fog > 0.02 || out.mist > 0.02 || out.sand > 0.02 || out.sheen > 0.02 || out.pane > 0.02; // 太陽在地平線上就有反光（≥ 光暈、髒污出現的範圍）
  return out;
}

// 世界座標 v（x、-高度、y）在畫面哪裡：[u, v, 齊次 w]；view＝Camera.modelView、proj＝Camera.projection。在鏡頭後面＝null
export function onScreen(view, proj, v) {
  const at = (m, a) => [0, 1, 2, 3].map(r => m[r] * a[0] + m[4 + r] * a[1] + m[8 + r] * a[2] + m[12 + r] * a[3]), p = at(proj, at(view, [...v, 1]));
  return p[3] > 0 ? [p[0] / p[3] * 0.5 + 0.5, p[1] / p[3] * 0.5 + 0.5] : null;
}
// 城鎮的燈在畫面哪裡（最多 3 盞）：lights＝[x, y, z, 半徑, r, g, b]（odin-gfx pickLights；世界座標）。離畫面邊越遠越淡；第 4 亮的當底扣掉，換燈時不跳。
export function lampsOnScreen(lights, view, proj, max = 3) {
  if (!view || !proj || !lights?.length) return [];
  const rows = lights.map(l => { const p = onScreen(view, proj, l.slice(0, 3)); if (!p) return null;
    const [u, v] = p, out = Math.hypot(Math.max(0, -u, u - 1), Math.max(0, -v, v - 1)), lum = Math.max(l[4], l[5], l[6]);
    return { u, v, a: Math.min(1, lum) * smooth(0.35, 0, out), col: [l[4], l[5], l[6]].map(x => x / Math.max(lum, 1e-3)) }; }).filter(r => r && r.a > 0.01).sort((a, b) => b.a - a.a);
  const floor = rows[max]?.a ?? 0;
  return rows.slice(0, max).filter(r => r.a > floor).map(r => [r.u, r.v, r.a - floor, 9, ...r.col]);
}

// 畫面 uv (u, v)（v 向上）上的霧／沙有多厚：COMP_FS 起霧那一段的同一個式子（不規則邊取平均 0.23；asp＝寬／高，hero＝主角 uv）。
// 整片起霧（mist）在主角周圍的淡霧區（edge 0.5 以內）不算：R2「淡霧區起手＝轉鏡頭」。
export function fogAt(p, u, v, asp, hero = [0.5, 0.5]) {
  const ed = Math.min(Math.min(u, 1 - u) * asp, Math.min(v, 1 - v)), edge = Math.min(smooth(0.13, 0.3, Math.hypot((u - hero[0]) * asp, (v - hero[1]) * 1.25)), rim(u, v)); // 中間被風吹乾淨（COMP_FS wind）
  return (((p?.fog ?? 0) + (p?.sand ?? 0)) * smooth(0.23, 0, ed) + (p?.mist ?? 0) * smooth(0.5, 0.8, edge)) * (p?.k ?? 0) * edge;
}
// 使用者 12/09 ①：手指起點落在玻璃有霧／水的地方＝只擦、不轉鏡頭；乾淨的地方拖曳照原廠轉鏡頭。p：glassParams 的結果；wiped(x, y)：那一點剛擦過
// （擦痕圖；擦乾淨的地方回 true）；misted(x, y)：那一點的霧／沙（fogAt）；wipe：擦痕功能開了沒。水滴滿畫面都有，霧／沙在邊緣那一圈（霧天整片）。
// writing：剛放開一筆不到 chain 毫秒（或另一指還在擦）＝在寫字，起點落在擦乾淨處也接著擦（R2 ④）；超過就照轉鏡頭。雨天不算寫字：擦過一次，那裡立刻可以轉鏡頭（使用者 12/24）；middle：畫面中間（風把水吹開，沒有水）一律轉鏡頭。
export function claims(p, { wipe = GLASS.wipe, wiped = () => false, misted = () => 0, writing = false, middle = false, x = 0, y = 0 } = {}) {
  if (!wipe || !p?.on) return false;
  const water = Math.max(p.rain, p.wet) > 0.2;
  return wiped(x, y) ? Boolean(writing) && !water : water ? !middle : misted(x, y) > 0.1;
}
// 擦痕圖（PLAN §6；misty-window 的持續霧緩衝、80.lv 擋風玻璃霜「從邊緣先長回」）：w×h 格蓋整個畫布（uv，v 向上），每格 0～1。手指劃過蓋上膠囊
// （中線 1、半徑處 0.9、外面 0.6r 平滑淡到 0：邊寬一點，低解析擦痕圖放大後才不會像剪紙），之後 fade 每次減一點：邊緣先回到 0＝霧從擦痕邊緣往中間長回。take()：有變才給上傳用的位元組。
export function wipeMask(w, h) {
  const val = new Float32Array(w * h), bytes = new Uint8Array(w * h); let live = false, dirty = false;
  const cell = (n, x) => Math.min(n - 1, Math.max(0, Math.floor(x * n)));
  return { w, h, live: () => live, at: (u, v) => val[cell(h, v) * w + cell(w, u)],
    // (ax, ay)→(bx, by)：uv；r：半徑（畫布高的比例）；asp：畫布寬／高
    stroke(ax, ay, bx, by, r, asp, most = 1) { // most：最多擦到幾分（碎塊滑過的霧只擦開一半，顏色留著）
      const R = r * 1.6, dx = (bx - ax) * asp, dy = by - ay, L = dx * dx + dy * dy;
      const x0 = Math.max(0, Math.floor((Math.min(ax, bx) - R / asp) * w)), x1 = Math.min(w - 1, Math.floor((Math.max(ax, bx) + R / asp) * w));
      const y0 = Math.max(0, Math.floor((Math.min(ay, by) - R) * h)), y1 = Math.min(h - 1, Math.floor((Math.max(ay, by) + R) * h));
      for (let j = y0; j <= y1; j++) for (let i = x0; i <= x1; i++) {
        const px = ((i + 0.5) / w - ax) * asp, py = (j + 0.5) / h - ay, s = L > 0 ? clamp01((px * dx + py * dy) / L) : 0, d = Math.hypot(px - s * dx, py - s * dy) / r;
        const k = d < 1 ? 1 - 0.1 * d * d : 0.9 * smooth(1.6, 1, d), n = j * w + i;
        if (k * most > val[n]) { val[n] = k * most; live = dirty = true; }
      }
    },
    fade(by) { if (!live) return; live = false; dirty = true; for (let n = 0; n < val.length; n++) if (val[n] > 0) { val[n] = Math.max(0, val[n] - by); live ||= val[n] > 0; } },
    again() { dirty = live; }, // 換了新的 WebGL 環境：整張重新上傳
    take() { if (!dirty) return null; dirty = false; for (let n = 0; n < val.length; n++) bytes[n] = val[n] * 255 + 0.5; return bytes; }, // Uint8Array 存值時截掉小數＝四捨五入
  };
}

// R2 ③ 雨天被手指推開的水（Heartfelt／RainEffect 的「大水滴往下流、沿路吃掉小水滴」）：像推雪，擦痕兩側各有一顆「正在聚的」水珠跟著手指走，
// 每走 0.5R 收進一份水（R＝指痕半徑；面積相加，位置往手指這邊挪）；長到 0.9R 就留在原地、0.3 秒後往下流（越流越快），
// 順路把下面停著的吃進來；兩側再從小水珠重新聚。放開時沒聚滿的留在原地，4 秒後被新雨蓋掉（1 秒淡出）；流出畫面就拿掉。最多 cap 顆，滿了丟最舊。
// 單位：uv（v 向上），半徑與距離以畫布高為 1（x 乘 asp）。
export function pushedDrops(cap = GLASS.rub.push) {
  const list = []; let carry = 0, cur = [null, null], last = null; // last：這一筆最後一段（放開時末端堆一顆）
  const touch = (a, b, asp) => Math.hypot((a.x - b.x) * asp, a.y - b.y) < (a.r + b.r) * 0.9;
  const join = (a, b) => { const A = a.r * a.r, B = b.r * b.r; a.x = (a.x * A + b.x * B) / (A + B); a.y = (a.y * A + b.y * B) / (A + B); a.r = Math.sqrt(A + B); };
  return { list,
    push(ax, ay, bx, by, R, asp) { // 手指這一段 (ax, ay)→(bx, by)
      const dx = (bx - ax) * asp, dy = by - ay, L = Math.hypot(dx, dy), gap = 0.5 * R;
      if (!(L > 0)) return;
      last = { x: bx, y: by, ux: dx / L, uy: dy / L, R, asp };
      let d = gap - carry;
      for (; d <= L; d += gap) for (const k of [0, 1]) {
        const side = k ? 1 : -1, f = d / L, x = ax + (bx - ax) * f - side * dy / L * 2 * R / asp, y = ay + (by - ay) * f + side * dx / L * 2 * R;
        let b = cur[k];
        if (!b || !list.includes(b)) { b = cur[k] = { x, y, r: 0.3 * R, a: 1, age: 0, v: 0, top: null, go: false }; list.push(b); if (list.length > cap) list.shift(); continue; }
        join(b, { x, y, r: 0.28 * R }); b.x = mix(b.x, x, 0.35); b.y = mix(b.y, y, 0.35); b.age = 0; // 推著走：水珠跟著手指挪
        if (b.r >= 0.9 * R) { b.go = true; cur[k] = null; }
      }
      carry = L - (d - gap);
    },
    end() { // 手指放開：推在指尖前面的水堆在末端，聚成一大顆往下流（R4）
      if (last) { const { x, y, ux, uy, R, asp } = last; list.push({ x: x + ux * 1.2 * R / asp, y: y + uy * 1.2 * R, r: 0.85 * R, a: 1, age: 0, v: 0, top: null, go: true }); if (list.length > cap) list.shift(); }
      cur = [null, null]; carry = 0; last = null;
    },
    step(dt, asp) {
      for (const b of list) {
        b.age += dt;
        if (!b.go || b.age < 0.3) { if (!b.go && b.age > 4) b.a -= dt; continue; }
        b.top ??= b.y + b.r; b.v = Math.min(0.18, b.v + 0.3 * dt); b.y -= b.v * dt; b.top = Math.min(b.top, b.y + 0.3);
        for (const o of list) if (o !== b && !o.go && o.a > 0 && touch(o, b, asp)) { join(b, o); o.a = 0; }
        if (b.top < 0) b.a = 0;
      }
      for (let i = list.length - 1; i >= 0; i--) if (list[i].a <= 0) list.splice(i, 1);
    },
  };
}

// 鏡頭這一格是不是硬切（一趟版：硬切那一格的縮圖要當格重畫，不能用上一格的）：朝向差約 14 度以上，或眼睛移了 2 格以上；還沒有上一格（was 全是 0）也算。
// 平常最快的環繞每格 0.1 度、走路每格 0.05 格（門檻同樣品頁第一階段的累積，g211-fps-layers/sample/src/render.mjs）
export function cameraLeap(view, was) {
  const eye = (m, i) => -(m[i * 4] * m[12] + m[i * 4 + 1] * m[13] + m[i * 4 + 2] * m[14]);
  return !view || view[2] * was[2] + view[6] * was[6] + view[10] * was[10] < 0.97 || Math.hypot(eye(view, 0) - eye(was, 0), eye(view, 1) - eye(was, 1), eye(view, 2) - eye(was, 2)) > 2;
}

// Legacy pieces: gl, PostProcess, Damage（Renderer/Effects/Damage.js）、createProgram（WebGL.createShaderProgram）。enabled()：畫面增強設定；
// strength()：關／淡／標準；standDown()：Legacy 排在我們前面的 VerticalFlip／Blind／效能模式（odin-dof 同一組）；hero()：主角在畫面的 uv（y 向上）；
// map()：目前地圖名；clock()：伺服器時刻 ms；vendorRain()：原廠 EF_RAIN 開著；camera()：Camera.modelView（光暈位置、斜流方向、環境倒影）；projection()、lamps()：Camera.projection、城鎮的夜燈（odin-gfx lamps；燈附近的指紋與刮痕）；
// covered()：玩家不是在看風景（用服務、開大視窗；頁面 lobby-stage.mjs sceneryCovered，唯一來源）；fine()：細節幾成（1 標準、0 省電）、air()：薄霧、光暈、影子幾成（畫質平衡器）；now()：單調時鐘。
export function installGlass({ gl, PostProcess, Damage, createProgram, enabled = () => true, strength = () => STRENGTH[DEFAULT_STRENGTH], fine = () => 1, air = () => 1, standDown = () => false,
  hero = () => [0.5, 0.5], map = () => '', clock = () => Date.now(), vendorRain = () => false, camera = () => null, projection = () => null, lamps = () => [], sunSeen = () => null, covered = () => false, now = () => performance.now(), plan = () => null, lean = () => true }) { // lean：省力玻璃（FPS-L1 R4，預設開）；false＝退回舊玻璃（整個畫面都走 COMP_FS）
  const P = { comp: createProgram(gl, COMP_VS, COMP_FS), dirt: createProgram(gl, GLASS_VS, DIRT_FS), layer: createProgram(gl, GLASS_VS, LAYER_FS), wet: createProgram(gl, GLASS_VS, LITE_FS.wet), dry: createProgram(gl, GLASS_VS, LITE_FS.dry), all: createProgram(gl, GLASS_VS, LITE_FS.all), mote: createProgram(gl, COMP_VS, MOTE_FS) };
  const quad = gl.createBuffer(); gl.bindBuffer(gl.ARRAY_BUFFER, quad); gl.bufferData(gl.ARRAY_BUFFER, new Float32Array([-1, -1, 1, -1, -1, 1, -1, 1, 1, -1, 1, 1]), gl.STATIC_DRAW); gl.bindBuffer(gl.ARRAY_BUFFER, null);
  const target = (w, h) => {
    const tex = gl.createTexture(); gl.bindTexture(gl.TEXTURE_2D, tex); gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGBA8, w, h, 0, gl.RGBA, gl.UNSIGNED_BYTE, null);
    for (const [k, v] of [[gl.TEXTURE_MIN_FILTER, gl.LINEAR], [gl.TEXTURE_MAG_FILTER, gl.LINEAR], [gl.TEXTURE_WRAP_S, gl.CLAMP_TO_EDGE], [gl.TEXTURE_WRAP_T, gl.CLAMP_TO_EDGE]]) gl.texParameteri(gl.TEXTURE_2D, k, v);
    const fb = gl.createFramebuffer(); gl.bindFramebuffer(gl.FRAMEBUFFER, fb); gl.framebufferTexture2D(gl.FRAMEBUFFER, gl.COLOR_ATTACHMENT0, gl.TEXTURE_2D, tex, 0);
    gl.bindTexture(gl.TEXTURE_2D, null); return { tex, fb, w, h };
  };
  let T = null; // { d 光圖（乾玻璃才有）, f 水滴厚度圖（只有怪貼著濕玻璃時才有） }，都是 1/4
  const rain = createWater(); let rainAt = null, dried = 1; // 玻璃上的水滴（R7）：上次動的時刻（null＝玻璃是乾的）、乾到剩幾成
  let soaked = null; // 一大片水剛打上來（soak，海浪）：濕多久、從什麼時候開始
  let over = null; // 黏在玻璃外面的一層（12/23 怪物噴到擋風玻璃，odin-glass-splat-gl.mjs）：沒掛＝什麼都不多做
  // 擦痕：mask 擦痕圖、wipeTex 它的貼圖（第一次擦時才建，淡完、玻璃停、換圖就刪）；rubs 擦著的手指 id → { x, y 上次蓋到的點, to 這一幀收到的點（最多 32 個，滿了隔一點丟一點）, done 放開了（畫完這一幀才刪） }
  // beads：雨天被推開的水珠（pushedDrops，有水才建）；lastRub：最後一筆放開的時刻（寫字的連筆）
  let mask = null, wipeTex = null, fadeAt = 0, beads = null, beadAt = 0, lastRub = -Infinity, inkAt = -Infinity; const rubs = new Map(); // inkAt：最後一次蓋擦痕（推開的積水跟著淡）
  const dropWipe = () => { if (wipeTex) gl.deleteTexture(wipeTex); wipeTex = mask = beads = null; rubs.clear(); };
  const giveBack = k => { const t = T?.[k]; if (t) { gl.deleteTexture(t.tex); gl.deleteFramebuffer(t.fb); T[k] = null; } }; // 只有乾玻璃用光圖、有怪貼著才用厚度圖：用不到就還
  let Lt = null; // 省力玻璃的四張 1/4 小圖（LAYER_FS 一趟畫四張）：{ w, h, fb, tex: [O, M, A, 浮塵] }；用到才建，玻璃沒在畫（關掉、進室內、讓開）就還，換圖不還
  const freeLayer = () => { if (Lt) { for (const t of Lt.tex) gl.deleteTexture(t); gl.deleteFramebuffer(Lt.fb); Lt = null; } if (Ot) { for (const t of Ot.tex) gl.deleteTexture(t); gl.deleteFramebuffer(Ot.fb); Ot = null; } freeEdge(); };
  const layerFor = (g, W, H) => { // 先切到第 0 格再叫（建貼圖要綁）
    const w = Math.max(1, Math.round(W / 4)), h = Math.max(1, Math.round(H / 4)); if (Lt && (Lt.w !== w || Lt.h !== h)) freeLayer();
    if (!Lt) {
      const tex = [g.SRGB8_ALPHA8, g.RGBA8, g.SRGB8_ALPHA8, g.SRGB8_ALPHA8].map(f => { const t = g.createTexture(); g.bindTexture(g.TEXTURE_2D, t); g.texStorage2D(g.TEXTURE_2D, 1, f, w, h); for (const [k, v] of [[g.TEXTURE_MIN_FILTER, g.LINEAR], [g.TEXTURE_MAG_FILTER, g.LINEAR], [g.TEXTURE_WRAP_S, g.CLAMP_TO_EDGE], [g.TEXTURE_WRAP_T, g.CLAMP_TO_EDGE]]) g.texParameteri(g.TEXTURE_2D, k, v); return t; });
      const fb = g.createFramebuffer(); g.bindFramebuffer(g.FRAMEBUFFER, fb); tex.forEach((t, i) => g.framebufferTexture2D(g.FRAMEBUFFER, g.COLOR_ATTACHMENT0 + i, g.TEXTURE_2D, t, 0)); const att = tex.map((_, i) => g.COLOR_ATTACHMENT0 + i); g.drawBuffers(att); g.bindTexture(g.TEXTURE_2D, null); Lt = { w, h, fb, tex, att };
    }
    return Lt;
  };
  const freeT = () => { giveBack('d'); giveBack('f'); T = null; };
  const freeWater = () => { drops.free(); rain.again(); };
  const free = () => { freeT(); freeWater(); dropWipe(); rain.clear(); rainAt = null; };
  // 讓開時：目標與擦痕貼圖都還回去，擦著的手指放掉；擦痕圖（CPU）與推開的水珠留著，回來時照時間恢復
  const park = () => { freeT(); freeWater(); if (wipeTex) gl.deleteTexture(wipeTex); wipeTex = null; mask?.again(); rubs.clear(); };
  const box = () => { const b = gl.canvas?.getBoundingClientRect?.(); return b && b.width > 0 && b.height > 0 ? b : null; }; // 畫布在頁面上的位置（client px）
  function stamp(t) { // 這一幀：每根擦著的手指從上次的點蓋到現在的點（一指一個膠囊；雨天兩側推出水珠）；擦痕 15 Hz 淡一次
    const moving = [...rubs.values()].some(r => r.to.length), b = moving || beads ? box() : null, water = Math.max(params.rain, params.wet) > 0.2;
    if (beads && b) { for (let d = Math.min(12, (t - beadAt) / 1000); d > 0; d -= 0.1) beads.step(Math.min(0.1, d), b.width / b.height); if (!beads.list.length) beads = null; } // 停了很久（讓開）：一步步補到現在（12 秒內都流完了）
    beadAt = t;
    if (moving && b) {
      const asp = b.width / b.height, long = Math.min(224, 4 * Math.round(GLASS.rub.grid / 4 * Math.max(asp, 1 / asp))), [w, h] = asp > 1 ? [long, GLASS.rub.grid] : [GLASS.rub.grid, long];
      if (mask && (mask.w !== w || mask.h !== h)) { if (wipeTex) gl.deleteTexture(wipeTex); wipeTex = mask = null; } // 轉向：重來
      if (!mask?.live()) fadeAt = t;
      mask ??= wipeMask(w, h);
      const uv = (x, y) => [(x - b.left) / b.width, 1 - (y - b.top) / b.height];
      for (const r of rubs.values()) for (const to of r.to.splice(0)) { // 這一幀收到的每個點都連起來（手機掉幀時寫字不會變折線）
        const seg = [...uv(r.x, r.y), ...uv(...to)], R = GLASS.rub.r / b.height;
        mask.stroke(...seg, R, asp); inkAt = t; if (water) (beads ??= pushedDrops()).push(...seg, R, asp);
        rain.wipe(...seg, R * Math.min(1, 1 / asp), sizeOf(asp), Math.max(params.rain, params.wet)); // 擦到的水滴拿掉、水推到兩側
        over?.rub(...seg, R, asp); // 果凍、小怪跟著被抹掉
        [r.x, r.y] = to;
      }
    }
    for (const [id, r] of rubs) if (r.done) { rubs.delete(id); beads?.end(); } // 放開的手指：最後這幾點畫完才放掉
    if (mask && t - fadeAt >= GLASS.rub.fadeMs) { mask.fade((t - fadeAt) / 1000 / (water ? GLASS.rub.rainS : GLASS.rub.fogS)); fadeAt = t; }
    if (mask && !mask.live()) { if (wipeTex) gl.deleteTexture(wipeTex); wipeTex = mask = null; } // 霧都長回來了：貼圖還回去
  }
  // 怪、果凍滑過的地方：水珠被牠帶走（同大水滴滑過的路，幾秒長回來）；有霧就把玻璃裡面的霧擦開一半（蓋在手指那張擦痕圖上，同一套淡回）
  function smear(ax, ay, bx, by, r, asp) {
    const size = sizeOf(asp), R = r * Math.min(1, 1 / asp); if (rainAt !== null) { rain.wipe(ax, ay, bx, by, R, size); rain.mark(bx * size[0], by * size[1], R, size); }
    if (!(fogAt(params, bx, by, asp, hero()) > 0.05)) return;
    if (!mask) { const long = Math.min(224, 4 * Math.round(GLASS.rub.grid / 4 * Math.max(asp, 1 / asp))); mask = wipeMask(...(asp > 1 ? [long, GLASS.rub.grid] : [GLASS.rub.grid, long])); fadeAt = now(); }
    mask.stroke(ax, ay, bx, by, r, asp, 0.5);
  }
  const around = { asp: 1, rain: 0, fog: (u, v) => Math.max(fogAt(params, u, v, around.asp, hero()), params.dew > 0.2 ? 0.1 : 0), clear: (ax, ay, bx, by, r) => smear(ax, ay, bx, by, r, around.asp) }; // 給 over 看的：寬高比、雨量、那一點有多少可以擦的（霧、水珠）、擦開
  function wipedNear(u, v, b) { // 這一點擦乾淨了沒；濕玻璃連旁邊 near px 內有擦乾淨的也算
    const at = (x, y) => x >= 0 && x <= 1 && y >= 0 && y <= 1 && mask.at(x, y) > GLASS.rub.clear, d = GLASS.rub.near;
    if (!mask) return false; if (at(u, v)) return true;
    if (Math.max(params.rain, params.wet) > 0.2) for (let i = 0; i < 16; i++) { const a = i * Math.PI / 4, k = i < 8 ? d : d / 2; if (at(u + Math.cos(a) * k / b.width, v + Math.sin(a) * k / b.height)) return true; }
    return false;
  }
  function wipeTexture(g) { // 先切到擦痕的貼圖位置再叫（上傳要綁貼圖；使用者 12/22 的閃爍：綁在髒污圖的位置）。擦痕圖有變就上傳（R8，一格一位元組；貼圖建一次 texStorage2D，之後只 texSubImage2D：每幀重建貼圖在手機上很貴）；沒有擦痕＝null
    const bytes = mask?.take();
    if (!mask || !bytes) return wipeTex;
    if (!wipeTex) {
      g.bindTexture(g.TEXTURE_2D, wipeTex = g.createTexture()); g.texStorage2D(g.TEXTURE_2D, 1, g.R8, mask.w, mask.h);
      for (const [k, v] of [[g.TEXTURE_MIN_FILTER, g.LINEAR], [g.TEXTURE_MAG_FILTER, g.LINEAR], [g.TEXTURE_WRAP_S, g.CLAMP_TO_EDGE], [g.TEXTURE_WRAP_T, g.CLAMP_TO_EDGE]]) g.texParameteri(g.TEXTURE_2D, k, v);
    } else g.bindTexture(g.TEXTURE_2D, wipeTex);
    g.pixelStorei(g.UNPACK_ALIGNMENT, 1); g.texSubImage2D(g.TEXTURE_2D, 0, 0, 0, mask.w, mask.h, g.RED, g.UNSIGNED_BYTE, bytes); g.pixelStorei(g.UNPACK_ALIGNMENT, 4);
    return wipeTex;
  }
  const ensure = (W, H, k) => { // k：要哪一張（用到才建）
    const w = Math.max(1, Math.round(W / 4)), h = Math.max(1, Math.round(H / 4));
    if (T && (T.w !== w || T.h !== h)) freeT();
    T ??= { w, h, d: null, f: null }; return (T[k] ??= target(w, h)); // 尺寸變了／換了環境：只換目標，擦痕留著（轉向由 stamp 判）
  };
  const sizeOf = asp => (asp > 1 ? [1, 1 / asp] : [asp, 1]); // 玻璃大小（長邊＝1，odin-glass-water.mjs）
  const draw = p => { gl.bindBuffer(gl.ARRAY_BUFFER, quad); gl.enableVertexAttribArray(p.attribute.aPosition); gl.vertexAttribPointer(p.attribute.aPosition, 2, gl.FLOAT, false, 0, 0); gl.drawArrays(gl.TRIANGLES, 0, 6); };

  const LAMP = [1, 0.62, 0.27], GLOW_MAX = 3; // 燈火的顏色；光暈圖的 1.0 代表多亮
  // 省力玻璃的哪一刀開著：lean() 回 true＝全部；回物件＝可以個別關（{ skip 縮圖隔格, toss 先丟舊內容, coarse 水滴的路徑圖隔格上傳, thrift 參數不重送 } 給 false；樣品頁逐刀量用）；退回舊玻璃＝全部關
  const deep = gl.getContextAttributes?.()?.depth === true; let pick = null, dampNow = false, direct = false; const leanNow = () => (pick === null ? lean() : pick === 'new'); // pick：執行中指定的畫法（use()）；dampNow：這一格玻璃是不是濕的或有霧（isActive 每格更新）
  const part = k => { const L = !leanOff && leanNow(); return L === true || (Boolean(L) && L[k] !== false); };
  const toss = g => { if (part('toss')) g.invalidateFramebuffer(g.FRAMEBUFFER, [g.COLOR_ATTACHMENT0]); }; // 這張畫布馬上要整張重畫：舊內容丟掉
  // 省力玻璃：水珠那幾支與精簡合成、浮塵的參數，值沒變就不重送（一格少幾十個指令；這些參數大多整段時間不變。合成／小圖那一組照舊每格送：既有測試看的是「這一格有沒有送」）。sent：每支程式各記各的（參數位置 → 上次送的值），換了 WebGL 環境清掉（contextRestored）。
  // thrifty(程式, g)：送到這一格拿到的 g（不是安裝時那個：測試會把 g 包一層來記）。只有設參數那五個會省，切貼圖位置、綁貼圖、換程式照送；給水珠那幾支當「g」用（它們設參數只用得到這幾樣）
  const sent = new Map(); let thriftWas = null; // thriftWas：上一格是不是省力玻璃——新舊一切換就把記錄清掉（舊的那條路直接改同幾支程式的參數，記錄不知道）
  function thrifty(prog, g) {
    let t = sent.get(prog); if (t) { t.g = g; return t; }
    const last = new Map(), slot = at => { let s = last.get(at); if (!s) last.set(at, s = new Float64Array(4).fill(NaN)); return s; }; // 每個參數位置記四個數字（一開始 NaN＝第一次一定送）。直接比數字：不收成陣列、不接成字串（一格幾十次，每次都配東西的話手機上比多送一次還貴；實測見 REPORT 第七階段）
    t = { g, TEXTURE_2D: gl.TEXTURE_2D, useProgram: p => t.g.useProgram(p), activeTexture: u => t.g.activeTexture(u), bindTexture: (k, x) => t.g.bindTexture(k, x),
      uniform1i(at, a) { if (at === undefined || at === null) return; const s = slot(at); if (s[0] !== a) { s[0] = a; t.g.uniform1i(at, a); } },
      uniform1f(at, a) { if (at === undefined || at === null) return; const s = slot(at); if (s[0] !== a) { s[0] = a; t.g.uniform1f(at, a); } },
      uniform2f(at, a, b) { if (at === undefined || at === null) return; const s = slot(at); if (s[0] !== a || s[1] !== b) { s[0] = a; s[1] = b; t.g.uniform2f(at, a, b); } },
      uniform3f(at, a, b, c) { if (at === undefined || at === null) return; const s = slot(at); if (s[0] !== a || s[1] !== b || s[2] !== c) { s[0] = a; s[1] = b; s[2] = c; t.g.uniform3f(at, a, b, c); } },
      uniform4f(at, a, b, c, d) { if (at === undefined || at === null) return; const s = slot(at); if (s[0] !== a || s[1] !== b || s[2] !== c || s[3] !== d) { s[0] = a; s[1] = b; s[2] = c; s[3] = d; t.g.uniform4f(at, a, b, c, d); } } };
    for (const i of [0, 1, 2, 3, 4, 10, 11]) t[`TEXTURE${i}`] = gl[`TEXTURE${i}`];
    sent.set(prog, t); return t;
  }
  const send = (g, prog) => (thriftWas ? thrifty(prog, g) : g); // thriftWas：這一格是不是「值沒變不重送」（省力玻璃那一刀開著，或疊上去版；pass 一開頭就定）
  // 一趟版（FPS-L1 R7，12/24；預設不開，先給樣品頁在手機上量）：plan() 回 'one'＝場景畫完直接在最後那張畫布上一趟畫完（合成＋水珠），中間不換畫布、不上傳；
  // 縮圖（連縮圖鏈）、模糊、光暈圖、乾玻璃的光圖用上一格的，等這一格全部畫完（傷害數字也畫完）才更新給下一格；鏡頭硬切、還沒有圖的那一格照舊當格先畫。
  // 每格上傳的水滴資料提到開始畫最後那一趟之前（路徑圖本來就在前面）。回 'early'＝只有上傳提前那一樣（量原因用）。算式一行沒動；執行中 lean(false) 一樣退回舊玻璃
  const mode = () => { const m = leanOff ? null : pick === null ? plan() : PLANS.has(pick) ? pick : null; return m === 'wet' ? (dampNow ? 'over' : null) : m === 'dry' ? (direct && !dampNow ? 'direct' : null) : m === 'damp' ? (direct ? 'direct' : dampNow ? 'over' : null) : m === 'once' ? 'over' : m; }, early = () => { const m = mode(); return m === 'one' || m === 'early'; }; // 'wet'：只在濕或有霧的那幾格當成 'over'，乾的照舊
  let after = null; // 一趟版：這一格畫完才做的事（PostProcess.render 的最後）
  // 疊上去版（FPS-L1 R7b～R7e，12/24；預設不開）：plan() 回 'over'＝玻璃不讀當下畫面——水珠、霧光讀主程式拼好送來的小圖（scenery），霧與反光先在 1/4 大小算成「留下幾成＋加多少光」，
  // 全畫面只剩一筆；上傳與小圖都在場景開始畫之前做完（isActive），場景畫完才疊上去。回 'direct'＝連「先把場景畫到別張」都不要：這個模組不算後製（isActive 回 false），
  // 場景直接畫在畫布上，畫完用混色疊上去（畫布要自帶深度，主程式那邊要配合）。怪貼在玻璃上、主程式還沒送小圖來的那幾格照舊走原本的畫法。
  const overPlan = () => { const m = mode(); return m === 'over' || m === 'direct'; }, overProg = () => (P.over ? P : Object.assign(P, { over: createProgram(gl, GLASS_VS, OVER_FS), overOut: createProgram(gl, GLASS_VS, OVER_OUT_FS), overMix: createProgram(gl, GLASS_VS, OVER_MIX_FS), overMote: createProgram(gl, COMP_VS, OVER_MOTE_FS) })); // 四支程式用到才編
  let Ot = null, scn = null, ovTail = null, ovWas = false, wipeNow = null; // Ot：疊合圖（1/4，兩張：留下幾成＋加的光、浮塵要的光暈）；scn：主程式新送來、還沒上傳的小圖；ovTail：這一格還沒畫的後半；wipeNow：這一格的擦痕貼圖
  const overFor = (g, W, H) => { const w = Math.max(1, Math.round(W / 4)), h = Math.max(1, Math.round(H / 4)); if (Ot && (Ot.w !== w || Ot.h !== h)) freeLayer(); if (!Ot) { const a = target(w, h), b = target(w, h); g.bindFramebuffer(g.FRAMEBUFFER, a.fb); g.framebufferTexture2D(g.FRAMEBUFFER, g.COLOR_ATTACHMENT1, g.TEXTURE_2D, b.tex, 0); g.drawBuffers([g.COLOR_ATTACHMENT0, g.COLOR_ATTACHMENT1]); g.deleteFramebuffer(b.fb); Ot = { w, h, fb: a.fb, tex: [a.tex, b.tex] }; } return Ot; };
  // 最外圈的彎折（RIM_FS）：四條邊抄出來、彎好畫回去。彎最多往裡讀 0.014 × 1.2 × 半個畫面，所以多抄這麼寬
  let edge = null; const freeEdge = () => { if (edge) { gl.deleteTexture(edge.tex); gl.deleteFramebuffer(edge.fb); edge = null; } };
  const strips = (W, H, n) => [[0, 0, W, n], [0, H - n, W, n], [0, n, n, H - 2 * n], [W - n, n, n, H - 2 * n]], ring = H => Math.ceil(0.05 * H) + 1; // 最外圈彎折的四條邊
  function bend(g, feed) {
    P.rim ??= createProgram(gl, GLASS_VS, RIM_FS); const W = g.drawingBufferWidth, H = g.drawingBufferHeight, n = ring(H), m = n + Math.ceil(0.0084 * Math.max(W, H)) + 2; if (edge && (edge.w !== W || edge.h !== H)) freeEdge();
    g.activeTexture(g.TEXTURE0); if (!edge) { const tex = gl.createTexture(), fb = gl.createFramebuffer(); g.bindTexture(g.TEXTURE_2D, tex); g.texStorage2D(g.TEXTURE_2D, 1, g.RGB8, W, H); for (const [k, v] of [[g.TEXTURE_MIN_FILTER, g.LINEAR], [g.TEXTURE_MAG_FILTER, g.LINEAR], [g.TEXTURE_WRAP_S, g.CLAMP_TO_EDGE], [g.TEXTURE_WRAP_T, g.CLAMP_TO_EDGE]]) g.texParameteri(g.TEXTURE_2D, k, v); g.bindFramebuffer(g.FRAMEBUFFER, fb); g.framebufferTexture2D(g.FRAMEBUFFER, g.COLOR_ATTACHMENT0, g.TEXTURE_2D, tex, 0); edge = { tex, fb, w: W, h: H, many: g.getContextAttributes?.()?.antialias === true }; }
    const four = [[0, 0, W, m], [0, H - m, W, H], [0, m, m, H - m], [W - m, m, W, H - m]];
    if (edge.many) { g.bindFramebuffer(g.FRAMEBUFFER, null); g.bindTexture(g.TEXTURE_2D, edge.tex); for (const [x0, y0, x1, y1] of four) g.copyTexSubImage2D(g.TEXTURE_2D, 0, x0, y0, x0, y0, x1 - x0, y1 - y0); } // 電腦的畫布有 4 倍取樣：blit 要格式一模一樣才准，不然四邊全黑（odin-glass-water-gl.mjs grab）
    else { g.bindFramebuffer(g.READ_FRAMEBUFFER, null); g.bindFramebuffer(g.DRAW_FRAMEBUFFER, edge.fb); for (const [x0, y0, x1, y1] of four) g.blitFramebuffer(x0, y0, x1, y1, x0, y0, x1, y1, g.COLOR_BUFFER_BIT, g.NEAREST); }
    g.bindFramebuffer(g.FRAMEBUFFER, null); feed(P.rim); g.activeTexture(g.TEXTURE0); g.bindTexture(g.TEXTURE_2D, edge.tex); g.enable(g.SCISSOR_TEST);
    for (const [x, y, w, h] of strips(W, H, n)) { g.scissor(x, y, w, h); draw(P.rim); } g.disable(g.SCISSOR_TEST);
  }
  const drops = createWaterLayer({ gl, createProgram, fill: draw, toss, send });
  // 髒污貼圖：安裝時（logo 期間）畫一次，一直留著（256×448 RGBA8，約 450 KB）
  const dirt = target(...GLASS.dirt);
  { const blend = gl.isEnabled(gl.BLEND), table = gl.createTexture(); gl.disable(gl.BLEND); // A 也是資料：混色開著會把 RGB 乘掉
    gl.activeTexture(gl.TEXTURE0); gl.bindTexture(gl.TEXTURE_2D, table); gl.texImage2D(gl.TEXTURE_2D, 0, gl.R8, 64, 64, 0, gl.RED, gl.UNSIGNED_BYTE, Uint8Array.from({ length: 4096 }, (_, i) => hash32(i))); gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MIN_FILTER, gl.NEAREST); // DIRT_FS rn 的亂數表，畫完就刪
    gl.bindFramebuffer(gl.FRAMEBUFFER, dirt.fb); gl.viewport(0, 0, dirt.w, dirt.h); gl.useProgram(P.dirt); draw(P.dirt); if (blend) gl.enable(gl.BLEND); gl.deleteTexture(table);
    gl.bindTexture(gl.TEXTURE_2D, dirt.tex); for (const k of [gl.TEXTURE_WRAP_S, gl.TEXTURE_WRAP_T]) gl.texParameteri(gl.TEXTURE_2D, k, gl.REPEAT); gl.bindTexture(gl.TEXTURE_2D, null); }
  // 光圖（倒影＋光源附近的指紋刮痕）：雲飄到哪、上次畫進哪張目標、那時鏡頭在哪、哪個時刻
  const drift = [0, 0, 0, 0], float4 = [0, 0, 0, 0], viewWas = new Float32Array(16), LP = new Float32Array(16), LC = new Float32Array(12); let motes = 0, liteWas = null, leanOff = false, smallAt = -Infinity, pathAt = -Infinity, driftAt = null, lightIn = null, lightAt = 0;
  let rainT = 0, beadT = 0; // 細水珠的鐘：下雨才走（雨停就停在原地）
  let seen = 1, seenAt = null; // 讓開：現在看得到幾分（0～1）、上一次算的時刻
  let params = glassParams(null, 0), madeOf = [], active = false, env = null, envAt = -Infinity, mapName = '', wet = 0, slant = 0, slantAt = 0;
  let forced = { ms: null, weather: null, wet: null }, frames = 0, drawn = 0, deferred = null;
  function refresh(t) {
    const m = String(map() ?? '').replace(/\.(gat|rsw)$/i, '');
    if (m !== mapName) { mapName = m; soaked = null; envAt = -Infinity; dropWipe(); }
    if (t - envAt < GLASS.envMs) return;
    envAt = t;
    const ms = forced.ms ?? clock();
    env = mapName ? environment(mapName, ms, forced.weather) : null;
    wet = forced.wet ?? (forced.weather ? (rainy(forced.weather) ? 1 : 0) : env?.weather?.glass ?? glassWet(mapName, ms)); // glass：這裡的玻璃另外定（船的甲板在雲上，不淋雨：odin-ship-stage.mjs）
    if (soaked) { const left = clamp01(1 - (t - soaked) / GLASS.soakMs); if (left > 0) wet = Math.max(wet, left); else soaked = null; }
  }
  const look = () => glassParams(env, wet, { vendor: Boolean(vendorRain()), strength: Number(strength()), cam: camera(), proj: projection(), seen: sunSeen() });
  // 一幀：場景縮圖（有水或霧才做）→ 合成到 out → 水珠（有水才做）
  function pass(g, input, out, p, ovm = false) { // ovm：疊上去版——現在（場景還沒畫）只跑前半，後半留給 ovTail
    const W = g.drawingBufferWidth, H = g.drawingBufferHeight, t = now(), asp = W / Math.max(1, H), size = sizeOf(asp), rich = fine(), soft = air(), fog = p.mist > 0.02 ? p.fog : p.fog * soft, film = GLASS.film * Math.max(p.rain, p.wet) * soft, share = (0.35 + 0.65 * p.k) * GLASS.water; // soft：起霧的天氣霧就是主角、照舊，其他天氣玻璃邊那圈薄霧跟著淡； share：玻璃調淡＝少一點水（水滴、細水珠），不是把水滴變半透明
    const water = p.rain > 0.005 || p.dew > 0.005, blend = g.isEnabled(g.BLEND), depth = g.isEnabled(g.DEPTH_TEST); g.disable(g.BLEND); g.disable(g.DEPTH_TEST);
    { const thrift = part('thrift') || ovm; if (thrift !== thriftWas) { sent.clear(); thriftWas = thrift; } }
    g.activeTexture(g.TEXTURE0);
    // 縮圖（水珠裡的倒影、霧裡散過來的光都讀它）：舊玻璃只有平衡器收掉薄霧之後才隔一格縮。省力玻璃（FPS-L1 R4）隔一格才縮（上一張要還在 50 毫秒內：畫面本來就慢的時候每格都縮），鏡頭沒動時每 GLASS.slowMs 才縮一次——水珠裡的倒影、糊掉的霧光慢一格看不出來
    const view0 = camera(), still = Boolean(view0) && viewWas[15] !== 0 && !viewWas.some((v, i) => Math.abs((view0[i] ?? 0) - v) > 1e-4), keep = part('skip') ? (frames % 2 === 1 && t - smallAt < 50) || (still && t - smallAt < GLASS.slowMs) : !(soft > 0) && frames % 2 === 1;
    const one = mode() === 'one', first = early() || ovm, hold = one && !cameraLeap(view0, viewWas), layerNow = ovm && (frames % 2 === 0 || Boolean(mask) || !Ot); // layerNow：這一格重畫疊合圖（隔一格；手擦中每格）
    const damp = water || fog > 0.02 || p.mist > 0.02, held = ovm ? drops.held() : null, small = ovm ? (damp ? held : null) : damp ? drops.shrink(g, input, W, H, p.bokeh, keep || hold) : null, h = hero(); if (small && drops.fresh()) smallAt = t; // small：濕或有霧才有（光暈、霧光看它；舊的乾玻璃沒有，疊上去版要一樣）；held：疊上去版手上那張縮圖（乾玻璃為了浮塵也留著）
    const lag = hold && !(small && drops.fresh()), late = one || ovm ? [] : null; // lag：這一格的小圖用上一格的（剛好沒有圖、所以當格畫了的那一格不算）；late：畫完才更新的
    slant += (p.slant - slant) * Math.min(1, Math.max(0, t - slantAt) / GLASS.slantMs); slantAt = t; // 風向／鏡頭轉了：斜度慢慢跟上，水滴不會整片跳
    let n = 0;
    if (water) {
      if (rainAt === null) { rain.fill(p.dew * share, size, p.fall > 0.3 ? 6 : 3, 1); dried = p.fall > 0 ? 1 : p.wet; } else { const dt = Math.max(0, t - rainAt) / 1000; rain.step(dt, size, { rain: p.fall, slant, share, wind: 1, dry: mask && ((u, v) => mask.at(u, v) > 0.25) }); dried += ((p.fall > 0 ? 1 : p.wet) - dried) * Math.min(1, dt); }
      rainAt = t; n = rain.pack(drops.data, drops.cap, slant, dried);
      if (beads) for (const b of beads.list) { if (n >= drops.cap) break; const k = Math.min(1, 1 / asp), a = n * 4, c = a + drops.cap * 4; if (b.v > 0) rain.mark(b.x * size[0], b.y * size[1] + b.r * 0.3 * k, b.r * 0.66 * k, size); drops.data.set([b.x * size[0], b.y * size[1], b.r * 0.55 * k, Math.min(0.55, b.v * 2.6) + 0.06], a); drops.data.set([(n * 0.618) % 1, Math.min(1, b.a), 0, b.v], c); drops.data.fill(0, a + drops.cap * 8, a + drops.cap * 8 + 4); n++; } // 被手指推開的水珠（R2 ③）
      if (first) drops.put(g); // 這一格的水滴資料現在就傳（還沒開始畫最後那一趟）
    } else if (rainAt !== null) { rain.clear(); rainAt = null; }
    if (!(ovm ? held : small)) freeWater(); // 乾了、霧散了：縮圖、水珠資料都還回去（疊上去版手上那張縮圖浮塵還要看，留著）
    const lazy = part('coarse') && !mask && !beads && frames % 2 === 0 && t - pathAt < 50, path = water ? drops.path(g, rain, lazy) : null; if (water && !lazy) pathAt = t; // 省力玻璃：路徑圖隔一格才上傳（水滴照樣每格算，圖晚一格；畫面很慢、手擦中照舊每格傳）。和縮圖錯開：縮圖在偶數格做（上面的 keep），路徑圖在奇數格傳，兩格差不多重
    // 光圖（1/4）：鏡頭在動每幀畫，不動時每 GLASS.lightMs 畫一次（雲飄得慢）
    const dry = p.pane > 0.001, X2 = dry ? ensure(W, H, 'd') : giveBack('d') ?? null, view = camera(), dt = driftAt === null ? 0 : Math.min(1, Math.max(0, t - driftAt) / 1000); driftAt = t;
    // 浮塵（COMP_VS）：鏡頭一動，60 格外、30 格外的東西在畫面上移了多少＝遠的、近的灰塵跟著移多少（近的多動的那份分五層，每層 1/4，所以繞 4 才接得起來）
    const proj = projection(); if (view && proj && viewWas[15]) { const to = d => { const p = [0, 1, 2].map(j => [0, 1, 2].reduce((s, i) => s + viewWas[j * 4 + i] * ((i === 2 ? -d : 0) - viewWas[12 + i]), 0)), a = onScreen(viewWas, proj, p), b = onScreen(view, proj, p); return a && b ? [b[0] - a[0], b[1] - a[1]] : [0, 0]; }, far = to(60), near = to(30); for (const i of [0, 1]) { float4[i] = (float4[i] + far[i]) % 1; float4[i + 2] = (float4[i + 2] + near[i] - far[i]) % 4; } }
    const anew = lightIn !== X2; let moved = false; if (view) for (let i = 0; i < 16; i++) { if (Math.abs((view[i] ?? 0) - viewWas[i]) > 1e-4) moved = true; viewWas[i] = view[i] ?? 0; }
    // 光源（指紋、刮痕只在它們旁邊看得見）：白天＝太陽；夜裡＝月亮＋畫面上的燈。bare：濕玻璃上看不到指紋、刮痕，讓給水珠。照不到畫面、也沒有倒影（晴天太陽不在附近）＝光圖整張是 0：不畫也不讀
    const bare = 1 - p.dew, sunny0 = (p.flare + p.dirt * 5) * bare, L = !dry ? [] : sunny0 > 0.01 ? [[...p.sun, sunny0, 3.2, ...p.sunCol]] : p.key.moon * bare > 0.01 ? [[...p.key.at, p.key.moon * bare, 2.2, 0.62, 0.74, 1]] : []; if (dry && p.bokeh * bare > 0) L.push(...lampsOnScreen(lamps(), view, proj, 4 - L.length).map(l => [l[0], l[1], l[2] * bare, ...l.slice(3)]));
    const mapped = dry && (p.key.pane > 0.001 || L.some(([u, v, , w]) => Math.hypot(Math.max(0, -u, u - 1) * asp, Math.max(0, -v, v - 1)) ** 2 * w < 1)); if (!mapped) lightIn = null;
    const fresh = anew || (moved && soft > 0) || t - lightAt >= (soft > 0 ? GLASS.lightMs : GLASS.slowMs); if (fresh) lightAt = t;
    if (dry) {
      const [wx, wz] = env?.weather?.windDir ?? [1, 0], v = GLASS.drift * dt; [wx, wz, wz, -wx].forEach((d, i) => { drift[i] = (drift[i] + d * v) % 1; });
      if (mapped && fresh) { const paint = () => {
        const m = P.dirt.uniform, F = cameraFrame(view), K = p.key, [ex, ez] = F.eye.map(v => v * 0.01); lightIn = X2; // ex、ez：樹影在 100 格外（視差：主角往東走，它往西退，比地面慢得多）
        L.forEach((l, i) => { LP.set(l.slice(0, 4), i * 4); LC.set(l.slice(4), i * 3); });
        g.useProgram(P.dirt); g.bindFramebuffer(g.FRAMEBUFFER, X2.fb); toss(g); g.viewport(0, 0, X2.w, X2.h); g.bindTexture(g.TEXTURE_2D, dirt.tex); g.uniform1i(m.uNoise, 0);
        g.uniform1f(m.uPart, 1); g.uniform1f(m.uAspect, W / Math.max(1, H)); g.uniform1f(m.uPane, K.pane); g.uniform1f(m.uSkyK, K.sky); g.uniform3f(m.uKey, ...K.dir); g.uniform3f(m.uKeyCol, ...K.col); g.uniform3f(m.uSkyCol, ...K.skyCol);
        g.uniformMatrix3fv(m.uEnv, false, [...F.right, ...F.up, ...F.back]); g.uniform4f(m.uEnvOff, drift[0], drift[1], drift[2] + 1.2 * (0.8 * ex + 0.6 * ez), drift[3] + 0.686 * (0.8 * ez - 0.6 * ex)); // 樹影那層轉了 37°、縮放 1.2／0.686（DIRT_FS leaf）
        g.uniform1f(m.uGain, K.gain); g.uniform1f(m.uSoft, K.soft); g.uniform1f(m.uMax, GLASS.light); g.uniform1i(m.uLampN, L.length); g.uniform4fv(m['uLamp[0]'], LP); g.uniform3fv(m['uLampCol[0]'], LC); draw(P.dirt);
      }; if (lag && !anew) late.push(paint); else paint(); }
    }
    // 光在濕玻璃、霧上往前散的光暈：太陽或月亮（真的位置）（燈火直接用縮圖裡真的亮著的那幾塊，COMP_FS）
    const F = cameraFrame(view), sun = lightOnGlass(F, p.key.dir, null), lampC = LAMP.map(v => v * 1.5 * p.bokeh);
    let sunny = null; const lit = Math.max(...p.beam) * p.key.front > 0.004, haze = small && fog + film + p.mist > 0.001 ? (lag || (ovm && !drops.fresh()) ? drops.mist(g, lampC, true) : drops.mist(g, lampC, part('skip') && !drops.fresh())) : null, glow = small && lit && soft > 0 ? drops.halo(g, sunny = { at: p.key.at, col: p.beam, k: p.key.front * soft, size, film: (0.35 + 0.45 * p.dew) * p.low, spread: mix(4.6, 3.0, (p.low - 1) / 0.6), mist: Math.min(1, p.mist * 1.2 + fog * 0.3), max: GLOW_MAX }, lag || (ovm && !layerNow)) : null;
    const copy = () => { drops.shrink(g, input ?? drops.grab(g, W, H), W, H, p.bokeh, false); smallAt = t; if (haze) drops.mist(g, lampC, false); };
    if (ovm && !drops.scene() && t - smallAt >= 125 && (damp || motes)) late.push(copy); // 疊上去版、主程式沒送小圖：每 1/8 秒抄一次縮圖（連縮圖鏈、模糊），排在這一格全部畫完之後
    const under = damp && mode() === 'direct' && late?.at(-1) === copy ? late.pop() : null; // 濕玻璃直接疊在畫布上：改在玻璃疊上去之前抄。畫完才抄會把霧和水珠自己也抄進去，一次比一次濃
    if (lag && small && !keep) late.push(() => { drops.shrink(g, input, W, H, p.bokeh, false); smallAt = t; if (haze) drops.mist(g, lampC, false); if (glow) drops.halo(g, sunny, false); });
    const veil = glow ? 1.1 * (p.low - 0.6) * p.dew * Math.max(...p.beam) * p.key.front * soft : 0; // 水氣把直射光散掉多少：太陽越低、玻璃越濕越多（逆光時景物變成剪影）
    const half = Math.atan(1 / (projection()?.[5] ?? 2.4)), top = F.back[1] * Math.cos(half) + Math.sqrt(Math.max(0, 1 - F.back[1] ** 2)) * Math.sin(half); // 畫面上緣那條視線的仰角（sin）：大於 0 看得到天
    // 怪貼在玻璃上（over）：牠身上也有雨滴，要一張水滴厚度圖（同一批水珠，1/4 大小；沒有怪就不畫）
    const wetOn = { loaded: first, n, size, fine: rich, hero: h, spare: GLASS.spare, k: Math.min(1, seen) * Math.min(1, 3 * p.k), up: [-F.right[1], -F.up[1], F.back[1]], sun: sun.cam, sunAt: p.key.at, sunCol: p.beam, sky: p.sky, skyIn: smooth(0.02, 0.18, top), lamp: lampC, glow, glowMax: GLOW_MAX, veil }, field = water && over?.live() && !over.plain?.() ? ensure(W, H, 'f') : giveBack('f') ?? null;
    if (water) {
      rainT = (rainT + (p.fall > 0 ? Math.min(0.1, Math.max(0, t - beadT) / 1000) * Math.min(1, 0.2 + 0.8 * p.fall) : 0)) % 36000; beadT = t;
      Object.assign(wetOn, { px: 1 / Math.max(W, H), beads: GLASS.beads, wind: 1, share: share * mix(GLASS.save, 1, rich) * mix(GLASS.thin, 1, soft), cast: lit ? 2.2 * soft : 0, time: rainT, wet: p.rain > 0 ? Math.min(1, p.wet * 1.5) : p.dew, dense: p.rain > 0 ? 1 : 0.72,
        pushed: 1 - smooth(800, 3500, t - inkAt), life: 1 }); // 擦痕裡的水珠跟著擦痕慢慢長回（霧天 8～12 秒、雨天約 15 秒）；推到兩側的水 0.8～3.5 秒散掉
    }
    if (field) { g.bindFramebuffer(g.FRAMEBUFFER, field.fb); g.viewport(0, 0, field.w, field.h); g.clear(g.COLOR_BUFFER_BIT); drops.draw(g, { ...wetOn, px: 4 * wetOn.px, field: true, wipe: wipeTex }); }
    const halo = Math.max(p.flare * (1 - p.wet), glow ? Math.max(...p.beam) * p.key.front * soft : 0, haze ? p.bokeh * (fog + film + p.mist) : 0); motes = halo > 0.001 ? Math.round(GLASS.motes * mix(GLASS.motesLeast, 1, soft)) : 0; // 玻璃上畫了多強的光暈（乾玻璃 uFlare、濕玻璃與霧 uGlow、夜裡霧中的燈火 uHaze）：0＝一顆都不畫
    // 合成要的貼圖與參數（COMP_FS 與 LAYER_FS 同一組名字，沒有的那幾個自動略過）
    wipeNow = null; const feed = prog => { const c = prog.uniform; g.useProgram(prog);
    g.activeTexture(g.TEXTURE0); g.bindTexture(g.TEXTURE_2D, input); g.uniform1i(c.uScene, 0);
    g.activeTexture(g.TEXTURE1); g.bindTexture(g.TEXTURE_2D, haze); g.uniform1i(c.uHaze, 1);
    g.activeTexture(g.TEXTURE2); g.bindTexture(g.TEXTURE_2D, path); g.uniform1i(c.uTrail, 2); g.uniform1f(c.uTrailOn ?? c.uPathOn, path ? 1 : 0);
    g.activeTexture(g.TEXTURE3); g.bindTexture(g.TEXTURE_2D, dirt.tex); g.uniform1i(c.uDirt, 3);
    g.activeTexture(g.TEXTURE4); const wt = wipeTexture(g); g.bindTexture(g.TEXTURE_2D, wt); g.uniform1i(c.uWipe, 4); g.uniform1f(c.uWipeOn, wt ? 1 : 0); wipeNow = wt;
    g.activeTexture(g.TEXTURE10); g.bindTexture(g.TEXTURE_2D, mapped ? X2.tex : null); g.uniform1i(c.uLight, 10); g.activeTexture(g.TEXTURE11); g.bindTexture(g.TEXTURE_2D, glow); g.uniform1i(c.uGlow, 11); // 單元 10：雨每次畫都重綁（odin-gfx-rain），借用不影響別人
    g.uniform1f(c.uSand, p.sand); g.uniform1f(c.uMist, p.mist); g.uniform1f(c.uFilm, film); g.uniform1f(c.uGlowOn, glow ? GLOW_MAX : 0); g.uniform1f(c.uVeil, veil); const bite = 1 - smooth(1200, 3800, t - inkAt), soaked = Math.max(p.rain, p.wet); g.uniform1f(c.uSoak, soaked * bite); g.uniform1f(c.uBack, 1);
    g.uniform2f(c.uHero, h[0], h[1]); g.uniform1f(c.uAspect, asp); g.uniform1f(c.uK, p.k * seen);
    for (const [k, v] of [['uFog', fog], ['uFlare', p.flare * (1 - p.wet)], ['uDirtK', p.dirt], ['uSheen', mapped ? GLASS.light : 0], ['uPane', p.pane]]) g.uniform1f(c[k], v);
    g.uniform2f(c.uSun, p.sun[0], p.sun[1]); g.uniform3f(c.uSunCol, ...p.sunCol); g.uniform2f(c.uHalo, p.halo[0], p.halo[1] * (1 - p.wet)); g.uniform3f(c.uFogCol, ...p.fogCol);
    if (motes) { g.uniform2f(c.uDust, t / 1000 % 3600, 1 / H); g.uniform4f(c.uAir, ...float4); } };
    // 省力玻璃（FPS-L1 R4）：和場景顏色無關的先在 1/4 大小算成小圖（LAYER_FS），全畫面那一趟只讀場景＋小圖（LITE_FS）。依這一格有什麼挑最短的那一支：
    // dry＝沒有霧（乾玻璃：反光、光暈、最外圈）；wet＝只有霧（濕玻璃、霧天，沒有光暈圖、反光、最外圈）；all＝都有（乾濕交接、太陽在前面的濕玻璃）。手擦中、沙天＝舊的那一支照舊
    if (layerNow) { const L = overFor(g, W, H); feed(overProg().over); g.activeTexture(g.TEXTURE0); g.bindTexture(g.TEXTURE_2D, held); g.bindFramebuffer(g.FRAMEBUFFER, L.fb); g.viewport(0, 0, L.w, L.h); draw(P.over); } // 疊合圖：uScene 那一格綁的是小圖（這一點的景大概什麼顏色）
    const tail = (i2, o2) => { input = i2; out = o2; let bl = blend, dp = depth; if (ovm) { bl = g.isEnabled(g.BLEND); dp = g.isEnabled(g.DEPTH_TEST); g.disable(g.BLEND); g.disable(g.DEPTH_TEST); }
    const fogOn = fog + film + p.mist + (glow ? GLOW_MAX : 0) > 0.001, lite = !leanNow() || leanOff || mask || p.sand > 0.001 ? null : !fogOn ? 'dry' : glow || dry || p.flare * (1 - p.wet) > 0 ? 'all' : 'wet';
    if (ovm) { // 疊上去：場景在貼圖裡（input）＝讀場景＋疊合圖直接出結果；場景已經在畫布上＝混色疊上去（一筆、只讀疊合圖）。浮塵那幾個小三角形也用混色
      liteWas = null; ovWas = true; under?.(); const mixOn = () => { g.enable(g.BLEND); g.blendFunc(g.ONE, g.SRC_ALPHA); }; g.activeTexture(g.TEXTURE1); g.bindTexture(g.TEXTURE_2D, Ot.tex[0]);
      if (input) { const u = P.overOut.uniform; PostProcess.beforeRenderPass(g, out); g.useProgram(P.overOut); g.activeTexture(g.TEXTURE0); g.bindTexture(g.TEXTURE_2D, input); g.uniform1i(u.uScene, 0); g.uniform1i(u.uOver, 1);
        if (p.pane > 0.001 && ((pick ?? plan()) === 'once' || laid(pick ?? plan()))) { const W2 = g.drawingBufferWidth, H2 = g.drawingBufferHeight, n = ring(H2); P.overRim ??= createProgram(gl, GLASS_VS, OVER_RIM_FS); g.enable(g.SCISSOR_TEST); g.scissor(n, n, W2 - 2 * n, H2 - 2 * n); draw(P.overOut); feed(P.overRim); g.activeTexture(g.TEXTURE1); g.bindTexture(g.TEXTURE_2D, Ot.tex[0]); g.uniform1i(P.overRim.uniform.uOver, 1); for (const [x, y, w, h] of strips(W2, H2, n)) { g.scissor(x, y, w, h); draw(P.overRim); } g.disable(g.SCISSOR_TEST); }
        else draw(P.overOut); }
      else { g.bindFramebuffer(g.FRAMEBUFFER, null); g.viewport(0, 0, g.drawingBufferWidth, g.drawingBufferHeight); if (p.pane > 0.001 && laid(pick ?? plan())) bend(g, feed); g.activeTexture(g.TEXTURE1); g.bindTexture(g.TEXTURE_2D, Ot.tex[0]); mixOn(); g.useProgram(P.overMix); g.uniform1i(P.overMix.uniform.uOver, 1); draw(P.overMix); }
      if (motes && held) { const m = P.overMote.uniform; mixOn(); g.useProgram(P.overMote); g.activeTexture(g.TEXTURE0); g.bindTexture(g.TEXTURE_2D, held); g.uniform1i(m.uScene, 0); g.activeTexture(g.TEXTURE2); g.bindTexture(g.TEXTURE_2D, Ot.tex[1]); g.uniform1i(m.uAirMap, 2);
        g.uniform1f(m.uAspect, asp); g.uniform2f(m.uDust, t / 1000 % 3600, 1 / H); g.uniform4f(m.uAir, ...float4); g.bindBuffer(g.ARRAY_BUFFER, quad); g.drawArrays(g.TRIANGLES, 6, 3 * motes); }
      g.blendFunc(g.SRC_ALPHA, g.ONE_MINUS_SRC_ALPHA); g.disable(g.BLEND); // 還成原廠平常那一種：後面的數字、下一格的樹都照它
    } else if (lite) {
      liteWas = lite; g.activeTexture(g.TEXTURE0); const L = layerFor(g, W, H), q = P[lite], u = q.uniform; feed(P.layer); g.bindFramebuffer(g.FRAMEBUFFER, L.fb); if (part('toss')) g.invalidateFramebuffer(g.FRAMEBUFFER, L.att); g.viewport(0, 0, L.w, L.h); draw(P.layer);
      PostProcess.beforeRenderPass(g, out); g.useProgram(q); const tq = send(g, q); tq.uniform1i(u.uScene, 0);
      [u.uO, u.uM, u.uA].forEach((at, i) => { if (at) { g.activeTexture(g.TEXTURE1 + i); g.bindTexture(g.TEXTURE_2D, L.tex[i]); tq.uniform1i(at, 1 + i); } }); draw(q); // 第 1～3 格借來放小圖（這一支用到哪張才綁）
      if (motes) { // 浮塵：那幾個小三角形用同一條精簡算式再畫一次、加亮（MOTE_FS；頂點照舊是 COMP_VS 第 6 個以後）
        const m = P.mote.uniform, tm = send(g, P.mote); g.useProgram(P.mote); tm.uniform1i(m.uScene, 0); [m.uO, m.uM, m.uA, m.uAirMap].forEach((at, i) => { if (![u.uO, u.uM, u.uA][i]) { g.activeTexture(g.TEXTURE1 + i); g.bindTexture(g.TEXTURE_2D, L.tex[i]); } tm.uniform1i(at, 1 + i); }); // 精簡合成剛綁過的那幾張不重綁
        tm.uniform1f(m.uFogOn, fogOn ? 1 : 0); tm.uniform1f(m.uAspect, asp); g.uniform2f(m.uDust, t / 1000 % 3600, 1 / H); g.uniform4f(m.uAir, ...float4); g.drawArrays(g.TRIANGLES, 6, 3 * motes);
      }
    } else { liteWas = null; PostProcess.beforeRenderPass(g, out); feed(P.comp); g.drawArrays(g.TRIANGLES, 0, 6 + 3 * motes); }
    const wt = wipeNow; // 這一格的擦痕貼圖（沒有擦痕＝null）
    if (water) drops.draw(g, { ...wetOn, wipe: wt });
    if (!ovm || (input && over?.live())) over?.draw(g, { input, small, w: W, h: H, t, k: seen * (0.4 + 0.6 * Math.min(1, Number(strength()))), night: p.bokeh, drops: field?.tex ?? null, wipe: wt, light: mapped ? X2.tex : null, sheen: GLASS.light });
    for (const i of [11, 10, 4, 3, 2, 1]) { g.activeTexture(g.TEXTURE0 + i); g.bindTexture(g.TEXTURE_2D, null); } g.activeTexture(g.TEXTURE0);
    PostProcess.afterRenderPass(g);
    if (bl) g.enable(g.BLEND); if (dp) g.enable(g.DEPTH_TEST);
    after = late?.length ? () => { const b = g.isEnabled(g.BLEND), d = g.isEnabled(g.DEPTH_TEST); g.disable(g.BLEND); g.disable(g.DEPTH_TEST); g.activeTexture(g.TEXTURE0); for (const f of late) f();
      g.bindTexture(g.TEXTURE_2D, null); PostProcess.afterRenderPass(g); g.viewport(0, 0, W, H); if (b) g.enable(g.BLEND); if (d) g.enable(g.DEPTH_TEST); } : null;
    };
    if (!ovm) { tail(input, out); return; }
    ovTail = tail; for (let i = 11; i > 0; i--) { g.activeTexture(g.TEXTURE0 + i); g.bindTexture(g.TEXTURE_2D, null); } g.activeTexture(g.TEXTURE0); g.bindTexture(g.TEXTURE_2D, null); // 前半做完：東西解開、開關還原，接著是主程式畫場景
    PostProcess.afterRenderPass(g); if (blend) g.enable(g.BLEND); if (depth) g.enable(g.DEPTH_TEST);
  }
  // 暖機（logo 期間）：每支程式在 4×4 的暫存目標各畫一次、強度 0（當成下過雨、太陽正對著：水珠、影子、光暈都會畫到），然後放掉。輸入用髒污圖：拿目標自己當輸入，瀏覽器會擋掉那次畫（合成就沒暖到）
  {
    const w = target(4, 4);
    pass(gl, dirt.tex, { framebuffer: w.fb, width: 4, height: 4 }, { ...glassParams(null, 0), on: true, wet: 1, dew: 1, beam: [1, 1, 1], key: { ...params.key, front: 1 } });
    freeLayer(); gl.bindFramebuffer(gl.FRAMEBUFFER, w.fb); gl.viewport(0, 0, 4, 4); gl.activeTexture(gl.TEXTURE0); gl.bindTexture(gl.TEXTURE_2D, dirt.tex); for (const k of ['layer', 'wet', 'dry', 'all']) { gl.useProgram(P[k]); draw(P[k]); } gl.useProgram(P.mote); gl.drawArrays(gl.TRIANGLES, 0, 9); gl.bindTexture(gl.TEXTURE_2D, null); gl.useProgram(null); sent.clear(); // （暖機送過的參數不算數：第一格全部照送一次）省力玻璃的五支：上面那一次只走到其中一種天氣，這裡每支各畫一次（取樣器都指第 0 格的髒污圖）
    if (overPlan() || laid(plan())) { overProg(); const list = [P.overOut]; if (laid(plan())) list.push(P.overRim ??= createProgram(gl, GLASS_VS, OVER_RIM_FS)); gl.bindTexture(gl.TEXTURE_2D, dirt.tex); for (const p of list) { gl.useProgram(p); draw(p); } gl.bindTexture(gl.TEXTURE_2D, null); gl.useProgram(null); } // 玻璃裂的那一格才用到的兩支（手機平常不讀場景貼圖）：現在就編，裂的瞬間才不會頓
    after = null; free(); gl.deleteTexture(w.tex); gl.deleteFramebuffer(w.fb); gl.bindFramebuffer(gl.FRAMEBUFFER, null); // 回到畫面：target 會留著自己的，綁著髒污圖離開，舞台第一次 clear 就把它清掉
  }
  const Module = {
    // 最遠讀到幾點外（odin-unseen.mjs）。乾玻璃只讀自己那一點，最外圈往裡折 0.014 × 1.2 × 半個畫面；有水、霧、露（pass 裡要縮圖 small 的那幾種）或玻璃上黏著東西時會讀很遠；別種畫法（plan 有值）會另外抄整張縮圖，一律當成讀很遠
    reach: () => ((mode() && mode() !== 'direct') || params.rain > 0.005 || params.dew > 0.005 || params.fog > 0.02 || params.mist > 0.02 || over?.live() ? Infinity : 2 + 0.0084 * Math.max(gl.drawingBufferWidth, gl.drawingBufferHeight)),
    program: () => P.comp,
    isActive() {
      const t = now(); frames++;
      refresh(t);
      const made = [env, wet, Boolean(vendorRain()), Number(strength())]; if (made.some((v, i) => v !== madeOf[i])) { madeOf = made; params = look(); } // 開不開、雨多大和鏡頭無關，這幾樣變了才算；跟鏡頭有關的畫的當下才算（render）
      const on = Boolean(enabled()) && (params.on || (Number(strength()) > 0 && Boolean(over?.live()))) && !standDown(), hide = Boolean(covered()), dt = seenAt === null ? 0 : t - seenAt; seenAt = t;
      seen = dt > GLASS.away.gapMs ? 0 : clamp01(seen + (hide ? -dt / GLASS.away.outMs : dt / GLASS.away.inMs));
      active = on && (seen > 0 || !hide);
      if (over && on) { around.asp = gl.drawingBufferWidth / Math.max(1, gl.drawingBufferHeight); around.rain = params.rain; over.step(t, around); } else over?.clear();
      if (!on) free(); // 沒東西：放掉目標（和擦痕），場景直接畫到畫面（成本 0）
      else if (!active) park(); // 讓開中：同樣成本 0，擦痕留著
      else { if (hide) rubs.clear(); stamp(t); }
      if (!active) freeLayer(); // 省力玻璃的小圖：玻璃沒在畫（關掉、進室內、讓開）才還；換圖不還（大小沒變）
      ovTail = null; ovWas = false;
      const wetish = params.rain > 0.005 || params.dew > 0.005 || params.fog > 0.02 || params.mist > 0.02; dampNow = wetish; direct = deep && !PostProcess.sceneReaders?.some(f => f()); // 有水、有霧才需要小圖（乾玻璃只有浮塵會看它）
      if (active && overPlan() && (!over?.live() || over.lone?.()) && (scn || drops.held() || !wetish) && (mode() === 'over' || scn || drops.scene() || !wetish || laid(pick ?? plan()))) { // 疊上去版：上傳、小圖、疊合圖現在就做（用的是上一格的鏡頭：這一格的還沒更新）。還沒有任何小圖的第一格、direct 而主程式沒送小圖：照舊畫法
        if (scn) { drops.scenery(gl, scn[0], scn[1], scn[2]); scn = null; } else drops.stale();
        overProg(); params = look(); pass(gl, null, null, params, true); if (mode() === 'direct' && !over?.live()) return false; // direct：不佔後製那一張，場景直接畫到畫布，疊在 PostProcess.render 的最後
      }
      return active;
    },
    init() {}, // 程式在安裝時（logo 期間）就建好；換圖重新登記不再編譯
    clean() { free(); over?.clear(true); }, // 換圖：擦痕也清掉
    render(g, input, out) {
      if (ovTail) { const f = ovTail; ovTail = null; drawn = frames; f(input, out); return; } // 疊上去版：前半在 isActive 做過了
      if (over?.shut?.()) { // 一大片水把玻璃整個蓋住（odin-sea-wash.mjs）：後面看不到，合成、水滴都不畫，只疊那一筆
        drawn = frames; const b = g.isEnabled(g.BLEND), d = g.isEnabled(g.DEPTH_TEST); g.disable(g.DEPTH_TEST); PostProcess.beforeRenderPass(g, out); over.draw(g, { small: drops.held(), k: seen * (0.4 + 0.6 * Math.min(1, Number(strength()))) }); PostProcess.afterRenderPass(g); if (b) g.enable(g.BLEND); if (d) g.enable(g.DEPTH_TEST); return;
      }
      drawn = frames; params = look(); // 這一幀的鏡頭在 isActive（PostProcess.prepare）之後才更新：畫的當下再取一次，太陽的光暈才跟景物對得上、不慢一格
      pass(g, input, out, params);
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
    if (!registered) { registered = true; PostProcess.register(Module, gl); }
    if (ovTail) { const f = ovTail; ovTail = null; drawn = frames; f(null, null); } // 疊上去版 direct：場景已經在畫布上，現在疊
    if (deferred) { const a = deferred; deferred = null; g.bindFramebuffer(g.FRAMEBUFFER, null); g.viewport(0, 0, g.drawingBufferWidth, g.drawingBufferHeight); damage.apply(Damage, a); }
    if (after) { const f = after; after = null; f(); } // 一趟版：小圖等這一格全部畫完才更新（接在傷害數字後面，最後那一趟才不會被切開）
    return r;
  };
  return {
    scenery(px, w, h) { scn = px ? [px, w, h] : null; }, // 疊上去版：主程式拼好的小圖（w×h×4 位元組，螢幕色，第 0 列＝畫面最下面，a＝亮著的燈佔幾成）；下一格開頭上傳。每秒給 8 次左右就夠
    over(layer) { over = layer; }, // { step(t, around), draw(g, …), rub(…), at(u, v, asp), live(), clear(換圖＝true), lost()；可以不寫：plain() 現在不需要水滴厚度圖、lone() 現在只要場景那張圖（input）：玻璃不必退回舊畫法，多疊這一層就好、shut() 這一格整片玻璃都被蓋住 }
    // 一大片水打上來（海浪，odin-sea-wash.mjs）：clear＝原本的水滴沖掉；drops＝水退掉後留下的 [u, v, 半徑, 停幾秒]。玻璃濕一陣子再慢慢乾，照樣會往下流、手指擦得掉
    soak({ clear = false, drops: list = [] }) {
      const size = sizeOf(gl.drawingBufferWidth / Math.max(1, gl.drawingBufferHeight)); if (clear) { rain.clear(); if (rainAt === null) { rainAt = now(); dried = 1; } } rain.step(0, size);
      soaked = now(); envAt = -Infinity; for (const [u, v, r, stay] of list) rain.add(u * size[0], v * size[1], r, 0.5, stay);
    },
    use(kind = null) { pick = kind; leanOff = false; return pick; }, // 執行中換一種畫法（手機一鍵表輪流比）：'old'＝舊玻璃、'new'＝省力三刀、'over'＝疊上去、'wet'＝只在濕或有霧時疊上去；不給＝回到安裝時的選擇
    corner(first) { drops.corner(first); }, // odin-glass-water-gl.mjs
    lean(on) { if (on !== undefined) leanOff = !on; return Boolean(leanNow()) && !leanOff; }, // 執行中切換省力玻璃：false＝退回舊玻璃、true＝回來；不給＝只問現在是不是省力的
    contextRestored() { over?.lost(); drops.lost(); rain.again(); Lt = Ot = ovTail = edge = null; sent.clear(); T = lightIn = null; wipeTex = null; mask?.again(); }, // G8L-211 resume-freeze：換了新的 WebGL 環境（odin-rbl-context.mjs）：模糊／水滴的目標下一幀照尺寸重建；程式、髒污圖、四邊形由殼重放；
    // 擦痕貼圖是 boot 之後才建的（殼不重放）：舊環境的丟掉、下一幀在新環境重建並整張重傳；推開的水珠走 uniform，沒有貼圖
    params: () => ({ ...params, slantNow: slant }), on: () => active, storm: () => (env?.weather?.rain ?? 0) > 1 && Number(strength()) > 0 && Boolean(enabled()), // 暴雨打在玻璃上（WEATHER.storm 1.6、一般雨 1）：畫質平衡器的重頭戲之一
    // 頁面的手指（client px）：claims＝起點在霧／水上（擦、不轉鏡頭）；rub(id, x, y)＝那根手指移到 (x, y)（第一次＝按下的點；x null＝放開）
    claims(x, y) {
      if (covered()) return false; // 讓開中（含淡出）：手指不擦玻璃
      const b = box(); if (!b || x < b.left || x > b.right || y < b.top || y > b.bottom) return false;
      const u = (x - b.left) / b.width, v = 1 - (y - b.top) / b.height;
      if (active && over?.at(u, v, b.width / b.height)) return true; // 按在黏著的東西上＝擦掉它，不轉鏡頭
      const writing = [...rubs.values()].some(r => r.moved && !r.done) || now() - lastRub < GLASS.rub.chain;
      return claims(active ? params : null, { x: u, y: v, writing, misted: () => fogAt(params, u, v, b.width / b.height, hero()), wiped: () => wipedNear(u, v, b), middle: fromMiddle(u, v) < WATER.wind[2] });
    },
    rub(id, x, y) {
      const r = rubs.get(id);
      if (x === null || x === undefined) { if (r) { if (r.moved) lastRub = now(); r.done = true; } } // 這一幀還沒畫的點留著，下一幀畫完才放掉（stamp）
      else if (!r || r.done) rubs.set(id, { x, y, to: [], moved: false });
      else if (r.moved || Math.hypot(x - r.x, y - r.y) > GLASS.rub.slop) { // 點一下（沒移超過 slop）不擦
        r.moved = true; if (r.to.length >= 32) r.to = r.to.filter((_, i) => i % 2); r.to.push([x, y]); // 一幀最多 32 點：滿了隔一點丟一點（路徑變粗略，不會折成直線）
      }
    },
    // 診斷／截圖用：固定時刻、天氣、玻璃濕度（null 回到實際）
    force({ ms = null, weather = null, wet = null } = {}) { forced = { ms: Number.isFinite(ms) ? ms : null, weather: WEATHER[weather] ? weather : null, wet: Number.isFinite(wet) ? clamp01(wet) : null }; envAt = -Infinity; },
    diagnostics: () => ({ plan: mode(), over: ovWas, lean: active ? liteWas : null, motes: active ? motes : 0, air: air(), fine: fine(), active, seen: +seen.toFixed(2), registered, drawn: drawn === frames, map: mapName, targets: T ? [T.w, T.h] : drops.diagnostics().small, water: rainAt === null ? null : { n: rain.n, sliding: rain.list().filter(d => d.v > 0.02).length }, rain: +params.rain.toFixed(2), wet: +params.wet.toFixed(2), k: params.k, weather: env?.weather?.kind ?? null,
      fog: +params.fog.toFixed(2), sand: +params.sand.toFixed(2), mist: +params.mist.toFixed(2), wipe: mask ? [mask.w, mask.h] : null, rubs: rubs.size, beads: beads?.list.length ?? 0, flare: +params.flare.toFixed(2), dirt: +params.dirt.toFixed(3), sheen: +params.sheen.toFixed(2), pane: +params.pane.toFixed(2), bokeh: +params.bokeh.toFixed(2),
      slant: +slant.toFixed(2), facing: +(params.facing ?? 0).toFixed(2), sun: params.sun.map(x => +x.toFixed(2)), elev: env ? +(env.sun?.elev ?? 0).toFixed(1) : null }),
  };
}
