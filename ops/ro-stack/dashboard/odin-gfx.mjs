// G8L-211 畫面增強（設定「畫面增強」，預設開；g211-gfx-style R3 推薦組合 A＋C＋D 上線版，R4）。Legacy 原檔不改，全部掛在 Legacy 自己的入口： A 離線重烘光照：地面著色器原本乘 lightmap.a，換成離線烘的「太陽可見度×太陽色＋天空可見度×天空色」（public/ro/client/gfx-bake/<地圖>.png，
//     scripts/bake-odin-gfx-light.mjs 產生，亮度倍率讓地面平均亮度等於原廠）。沒有烘焙檔的地圖照原廠光照圖。 D 雲影＋淡調色：雲的影子只遮太陽那一份光，地面、新影子、角色（Ground.getShadowFactor）同一片雲；調色在地面、模型、精靈的片段著色器尾端。
//   新影子：原廠腳下圓影用 Legacy 自己的開關 Entity.hideShadow 關掉（Entity/EntityRender.js:376），角色與怪物改畫沿太陽反方向拉長的影子。 C 會動的光：技能特效那一層的自發光擴散成光場，照亮地面與角色＋泛光（原廠後製模組格式，PostProcess.js:27）；角色迎光邊緣光與受光面（精靈著色器）。
// 注入入口：WebGL.createShaderProgram（Legacy 的 Models 也在這裡注入 OccluderFade，Map/Models.js:100）；每幀入口：Ground.render（MapRenderer.js:333， 地面是每幀第一個畫的東西）、EffectManager.render（:403；技能光記下它照順序呼叫了哪些特效，odin-gfx-light.mjs）。都是 Legacy 預設匯出物件上的屬性，包一層、原函式照呼叫。
// 降級照 odin-dof.mjs（DESIGN-CINEMA §6.2）：連續兩個 5 秒窗都超過 10% 的幀 >45 ms 就降一級（R1b）、不回升：1 全開 → 2 不開 C → 3 原廠影子＋不開 C＝省電（A、D、天氣留著）。 效能模式（GraphicsSettings.performanceMode，低階機）直接從第 3 級開始。閒置（4 秒內沒有新特效）C 的後製模組不啟用：場景照原廠直接畫到畫面上。
import { gfxMode } from './odin-dof.mjs';
import { installWeather, skyLookOf, weatherTier } from './odin-gfx-weather.mjs'; // 天氣補齊（g211-gfx-weather）：雪、櫻花、落葉、霧團、煙火、天空
import { MAP, groundPass, opaqueOnly, seesBall } from './odin-map-chunks.mjs';
import { fireworkBursts, fireworksAt } from './odin-gfx-sky.mjs';
import { coatWanted, injectCoat } from './odin-gfx-bodysnow.mjs';
import { injectCling } from './odin-gfx-snowfield.mjs'; import { skyModels } from './odin-sky-models.mjs';
import { AIR, airFog, airOn, deep, cloudsChoice, edged, farEdge, farInto, farShore, setAirTint, setSkyAir, setSkyLook, setSkyRide, skyline } from './odin-sky.mjs'; import { cloudClock, cloudRide, sunFlat } from './odin-clouds.mjs';
import { createSeams } from './odin-ground-seams.mjs'; import { createGroundLight } from './odin-ground-light.mjs';
import { BAKE_INDEX, BAKE_LIGHT, CLASS, MAX_LIGHTS, NONE, PARTICLE, PARTICLE_FS, PARTICLE_VS, SHADOW_FS, SHADOW_VS, bakeEntryUrl, bakeImageUrl, covers, texOn, injectAnimated, injectAnimatedVs, injectGround, injectModels, injectModelsVs, injectSpriteBatch, voidCells } from './odin-gfx-glsl.mjs';
import { WEATHER, canRain, climateOf, environment, gust, leavesNow, nightOf, nightSeed, skyCaveOf, rainSwell, sunVector, windowsLit } from './odin-gfx-sky.mjs';
import { gustBurst, installRain, puddleAt, puddleGive, puddleShore, rainDrops, rainTier, RAIN } from './odin-gfx-rain.mjs';
import { createRainAudio } from './odin-rain-audio.mjs';
import { installThunder } from './odin-gfx-thunder.mjs';
import { installSmoke, smokeLook } from './odin-gfx-smoke.mjs';
import { installLightPass } from './odin-gfx-light.mjs';
import { sideOf } from './odin-actor-relief.mjs'; import { setMips } from './odin-map-stacks.mjs';
import { createActorLook, litAt } from './odin-gfx-actor.mjs'; import { wireWorld } from './odin-gfx-world.mjs'; import { farAir, heroDepth, hourOf, LOOK } from './odin-gfx-look.mjs'; // 人物融進場景（12/23）；世界光影包（樣品，內部開關預設關：lit.on＝false 時下面每一個 lit 都是空的）
import { installTouch, touchChoice, wading } from './odin-gfx-touch.mjs'; // 雨、沙、雪碰得到人（12/24；?touch=old 不裝）

const NO_SHORE = new Float32Array(128); // 沒有記過地圖邊的圖：外面都不是海
export const GFX = Object.freeze({
  cloud: 0.62, cloudScale: 1 / 512, wind: Object.freeze([0.005, 0.0024]), // 雲影：一朵雲遮掉太陽光的比例、每格幾張表（一張鋪 512 格）、每秒飄幾張表（約 2.8 格）
  grade: 0.6, rim: 0.7, side: 0.14, rimColor: Object.freeze([1.0, 0.86, 0.62]), // 調色強度、邊緣光、受光面
  shadow: 0.9, shadowHeight: 2.0, maxShadows: 96, shadowCells: 3072, // 新影子濃度、標準身高（格）、一幀最多幾個、貼地網格最多幾格（R7）
  shadowFirst: 4, // 一幀最多幫幾個「第一次出現」的實體建影子網格（web-perf-bisect r5：抵達世界樹 21 個 NPC 同一幀建網格，4 倍降速 204 ms；其餘下一幀再建）
  spill: 2.4, glow: 0.35, holdMs: 4000, // 技能光照亮、泛光、最後一個特效出現後 C 留多久
  cpuRes: 256, // 給角色明暗用的烘焙 CPU 縮圖（烘焙檔位置：odin-gfx-glsl.mjs BAKE_ROOT）
  // R6 第二段：玩家火把（使用者 12/08：半徑約 5～6 格、輕微閃動；他人的淡一點、有上限）、夜燈、風、天氣粒子
  // R9（使用者 12/09：現在像手電筒，要一看就是火把）：舊版 1.3 倍淡黃白光，中心超過著色器上限 0.9 被截平＝一塊實心亮盤；夜裡再乘偏藍時段色變淡黃白。
  //   改成暖橘、淺色地面接近過曝時保色壓亮（odin-gfx-glsl.mjs g211Knee）（邊緣照 (1−d²/r²)² 自然柔掉）、顏色先除掉時段色（火光不被月光染藍）、光心偏到持火把那側（hand：往右手 0.6 格、往前 0.15 格）。
  // R10（使用者 12/10：夢羅克的火把太大）：半徑 5.5→3.3 格（60%），他人 4.5→2.7；光心高度 1.6→1.2（半徑變小後腳下中心不會因離地太高而變淡，邊緣仍照 (1−d²/r²)² 漸淡）。
  torch: Object.freeze({ radius: 3.3, color: Object.freeze([1.0, 0.54, 0.2]), gain: 0.9, height: 1.2, hand: Object.freeze([0.6, 0.15]), flickerDepth: 1.5, others: 3, otherGain: 0.4, otherRadius: 2.7 }),
  lampGain: 0.95, lampReach: 32, lampSwap: 4, // 夜燈亮度、離主角多遠以內的燈才挑（格）、只留幾盞時（share）比下一盞近幾格才全亮
  particles: Object.freeze({ sand: 240 }),
  vtxWidth: 2048, // 模型頂點資料表寬（gl_VertexID → 列、行）
  fogNear: 24, fogFar: 150, // 霧天（weather.fog＝1）時 Legacy 霧的起訖距離（視線距離）
  smogNear: 0, // 工業霧（weather.smog＝1）時的起點（終點同霧天 fogFar）：原廠 cloud3 是整個畫面蓋 0.78 的灰褐雲（overlay），手機俯視鏡頭離地面不到 24 格，起點要拉到 0 才看得出（R2）
});
// 12/16 三段設定：標準＝第 1 級；省電＝固定第 3 級；關＝原廠（同第 4 級，不留烘焙圖）。忙的時候少畫什麼由畫質平衡器給（amount(項目)，odin-balance.mjs；以前這裡自己量快慢、只降不升）。
// R5：第 4 級＝全部還給原廠。R4 以為 A／D「不花執行時間」，但手機條件（CPU 4×）同頁開關對照，烘焙光＋雲影＋調色開著時
// 主執行緒等 GPU 的時間（Profiler 的 (program)）多 30～45%（proto/r5/out/ab-*、prof-hub-*）；第 3 級量起來還是慢，就照同一條規則再降一級。
export const LEVEL = Object.freeze({ FULL: 1, NO_LIGHT: 2, LEGACY_SHADOW: 3, LEGACY: 4 });

// 這一刻哪幾樣開著（on：設定開關；level：降級等級）。A、D 不花執行時間，開關開著就開。
// R6：sky＝時段色、雲量、霧（只是 uniform 值）；wind＝模型擺動、天氣粒子、亮窗（第 2 級還留）；lamps＝點光源（夜燈、火把，和 C 同級：低階機不開）。
export function parts(on, level) {
  const any = on && level < LEVEL.LEGACY;
  return { bake: any, cloud: any, grade: any, sky: any, newShadow: any && level < LEVEL.LEGACY_SHADOW, wind: any && level < LEVEL.LEGACY_SHADOW,
    light: any && level === LEVEL.FULL, lamps: any && level === LEVEL.FULL };
}
// 火把要點多亮（0～1）：夜裡、室內全亮；陰天、下雨時天色暗，點一部分（使用者 12/08：夜晚、陰天和室內）。
// R10：模型（房屋、樹、世界樹大葉子）夜裡多乘的倍率。地面是 烘焙(太陽→月光 × 天空) × tint，模型只有 tint，夜裡會比地面亮一截；
// 用 night² 讓晨昏（night ≤ 0.35）幾乎不變（06:40 清晨使用者說不改）。
export const modelNight = night => 1 - 0.38 * night * night;
// R10（中控 12/10：雨天天色轉陰）：降飽和的量，跟雲量走（晴 0、陰約 0.38、雨／暴風 0.55）；夜裡畫面本來就暗藍，降到 40%（燈與窗不洗灰）。
export const overcast = env => 0.55 * Math.min(1, Math.max(0, (env.weather.cloud - 0.42) / 0.48)) * (1 - 0.6 * env.tod.night);
export function torchAmount(env) {
  if (env.indoor) return 1;
  return Math.min(1, Math.max(env.tod.night, ((1 - env.weather.sunDim) * 1.1 - 0.25) * (env.weather.torch ?? 1)));
}
// 閃動（每盞燈自己的相位）：1 ± 約 8%。R9：頻率放慢（舊版 1.8／3.8 Hz 疊起來像在抖）→ 0.5～2 Hz，看得出火在跳但不晃眼
export const flicker = (t, phase) => 1 + 0.04 * Math.sin(t * 7.3 + phase) + 0.025 * Math.sin(t * 12.1 + phase * 2.1) + 0.015 * Math.sin(t * 3.1 + phase * 0.7);
// 火把在角色哪一側（世界 x、z 的位移）：RO 方向 0 南、2 西、4 北、6 東（Legacy EntityWalk.js:139），面向 f＝(−sin, −cos)，右手＝(f.z, −f.x)。
export function torchOffset(direction) {
  const a = (Number(direction) || 0) * Math.PI / 4, fx = -Math.sin(a), fz = -Math.cos(a), [r, f] = GFX.torch.hand;
  return [fz * r + fx * f, -fx * r + fz * f];
}
// 這一幀的點光源（最多 MAX_LIGHTS 盞）：主角火把一定在、其他玩家最近的幾個（淡、有上限）、夜燈挑離主角最近的。回 [x, y, z, 半徑, r, g, b] 陣列。
// hero／others：{ x, y, z }（世界座標，y 向上是負）；mapLights：manifest scene.lights。
// R9：火把閃得比路燈深（flickerDepth；特寫片量到 ±8% 在畫面上只剩 ±2.4%，看不出在跳）。
// tint＝這一刻場景最後乘的時段色（夜裡偏藍）：火把顏色先除掉它，畫出來才是暖橘。
export function pickLights({ hero, others = [], mapLights = [], torch = 0, night = 0, t = 0, max = MAX_LIGHTS, tint = [1, 1, 1], share = 1, fires: T = GFX.torch }) { // share：畫質平衡器給幾成（odin-balance.mjs lamps）＝只留最近的幾盞；最後一盞跟著慢慢淡，快被別盞換掉的先淡到 0（走路時不會一盞亮一盞滅）
  const out = [], most = max * share, col = T.color.map((c, i) => c / tint[i]);
  const fire = (p, phase, gain, radius) => { const f = 1 + (flicker(t, phase) - 1) * T.flickerDepth; out.push([p.x, p.y, p.z, radius, ...col.map(c => c * f * gain * torch)]); };
  if (hero && torch > 0) fire(hero, 0, T.gain, T.radius);
  if (hero && torch > 0) for (const o of others.slice(0, T.others)) fire(o, o.x * 1.7 + o.z, T.otherGain, T.otherRadius);
  if (night > 0 && hero && mapLights.length) {
    const near = mapLights.map(l => [l, (l[0] - hero.x) ** 2 + (l[2] - hero.z) ** 2]).filter(([, d]) => d < GFX.lampReach ** 2).sort((a, b) => a[1] - b[1]), next = near[Math.max(0, Math.ceil(most) - out.length)]?.[1] ?? Infinity, ease = Math.min(1, (1 - share) * 4);
    for (const [l, d] of near) { if (out.length >= most) break; const f = flicker(t, l[0] * 0.37 + l[2] * 0.11) * GFX.lampGain * night * (1 - ease * (1 - Math.min(1, (Math.sqrt(next) - Math.sqrt(d)) / GFX.lampSwap))); out.push([l[0], l[1], l[2], l[3], l[4] * f / tint[0], l[5] * f / tint[1], l[6] * f / tint[2]]); } // R10：夜燈也除掉時段色——夜裡場景壓暗，燈不跟著暗
  }
  const kept = out.slice(0, Math.ceil(most)); if (share < 1) kept.forEach((l, i) => { const w = Math.min(1, most - i); for (let c = 4; c < 7; c++) l[c] *= w; });
  return kept;
}
// R9（藝術審查 L2「月光影子壓在火把光上」：主角腳下最亮的地方有一條深色影子，暗色乘在橘光上還偏橄欖綠）：站在火把／夜燈光裡的角色，
// 太陽／月亮的影子照被照亮的程度淡掉（近處的燈把那塊地照亮了，遠方月光的影子就看不出來）。量化到 0.1，閃動不會每幀改。
export function shadowAlpha(lights, x, y, z) {
  return Math.round(GFX.shadow * (1 - 0.8 * Math.min(1, lightAt(lights, x, y, z) * 1.6)) * 10) / 10;
}
// 某一點被這些光照到的亮度（角色明暗用，和著色器 g211Lights 同一個衰減）
export const lightAt = (lights, x, y, z) => lum(litAt([0, 0, 0], lights, x, y, z));
// 模型頂點資料表（gl_VertexID 取）：buffer＝Legacy 合併後的模型頂點（每頂點 9 個 float，前 3 個是世界座標，MapLoader.js:543-606），
// infos＝[{ filename, vertOffset, vertCount }]；scene＝manifest 的 sway／building／lamp 貼圖清單；ground(x, z)＝那一點地面的世界 y。
// 回 Uint8Array（每頂點 4 byte：會擺的＝離地高度×4／房屋＝窗戶表的列號（1 起，0＝這張貼圖沒有窗）／燈＝燈罩玻璃 1、分類、這一段的編號（同一扇窗同一晚亮不亮的種子）、0），
// 只填有分類的貼圖那幾段，其他是 0（不擺、不發光＝原廠）。boat＝{ cls, is（貼圖名的規則）, at(x, z) }：海上會搖的船自成一類（odin-sea.mjs），第一格＝第幾艘＋1；at 回 −1＝不是船。win＝窗戶表（每列 WIN_COLS 個矩形 u0,v0,u1,v1×255；R7 逐扇窗，manifest scene.windows）。
export const WIN_COLS = 6;
export function vertexTable(buffer, infos, scene, ground, width = GFX.vtxWidth, boat = null) {
  const n = Math.floor(buffer.length / 9), rows = Math.max(1, Math.ceil(n / width)), out = new Uint8Array(width * rows * 4);
  const name = f => String(f ?? '').replace(/^data[\\/]texture[\\/]/i, '');
  const cls = new Map(), slot = new Map(), rects = [];
  const glass = new Set(scene?.lampGlass ?? []); // R7 燈罩玻璃：燈那一類的第一格＝1
  for (const t of scene?.sway ?? []) cls.set(t, CLASS.SWAY);
  for (const t of scene?.building ?? []) cls.set(t, CLASS.BUILDING);
  for (const t of scene?.lamp ?? []) cls.set(t, CLASS.LAMP);
  for (const [t, list] of Object.entries(scene?.windows ?? {})) {
    if (cls.get(t) !== CLASS.BUILDING || !Array.isArray(list) || !list.length || rects.length >= 255) continue;
    const row = new Uint8Array(WIN_COLS * 4);
    list.slice(0, WIN_COLS).forEach((r, k) => r.forEach((v, j) => { row[k * 4 + j] = Math.round(Math.min(1, Math.max(0, v)) * 255); }));
    rects.push(row); slot.set(t, rects.length);
  }
  (infos ?? []).forEach((info, i) => {
    const t = name(info.filename), c = boat?.is.test(t) ? boat.cls : cls.get(t);
    if (!c) return;
    const end = Math.min(n, info.vertOffset + info.vertCount), s = c === CLASS.BUILDING ? (slot.get(t) ?? 0) : c === CLASS.LAMP && glass.has(t) ? 1 : 0;
    for (let v = info.vertOffset; v < end; v++) {
      let h = s;
      if (c === boat?.cls) { h = boat.at(buffer[v * 9], buffer[v * 9 + 2]) + 1; if (h < 1) continue; }
      if (c === CLASS.SWAY) { const x = buffer[v * 9], y = buffer[v * 9 + 1], z = buffer[v * 9 + 2]; h = Math.min(255, Math.max(0, Math.round((ground(x, z) - y) * 4))); }
      out[v * 4] = h; out[v * 4 + 1] = c; out[v * 4 + 2] = i % 251;
    }
  });
  const win = new Uint8Array(WIN_COLS * 4 * Math.max(1, rects.length)); rects.forEach((r, i) => win.set(r, i * WIN_COLS * 4));
  return { data: out, width, rows, win, winRows: Math.max(1, rects.length) };
}
// 哪些實體畫新影子：和原廠圓影同一組條件（EntityRender.js:376：不是死亡、坐下、job 45，沒有被原廠設成不畫影子），再加上原廠會畫的那幾類。
const SHADOW_TYPES = new Set([0, 5, 6, 7, 8, 9, 10]); // Entity.TYPE_PC, MOB, NPC, PET, HOM, MERC, ELEM（Entity.js:110-120）
export function castsShadow(e) {
  if (!e || e.hideEntity || e.culled || e.gr2 || !SHADOW_TYPES.has(e.objecttype) || e.job === 45) return false;
  if (Object.hasOwn(e, 'hideShadow') && e.hideShadow) return false; // Legacy 自己說這個不畫影子（特效、陷阱類）
  const action = e.action < 0 ? e.ACTION?.IDLE : e.action;
  if (action === e.ACTION?.DIE || action === e.ACTION?.SIT) return false;
  return !(e.effectColor && e.effectColor[3] < 0.05); // 隱身
}
// 影子的長度與寬度（格）：身高照畫面上的高度和主角比（主角＝1），太陽越低越長。L：Legacy 的 light.direction（指向太陽，上方是 -y）。
export function shadowShape(L, scale) {
  const flat = Math.hypot(L[0], L[2]), up = Math.max(-L[1], 0.05);
  const s = Math.min(Math.max(scale, 0.45), 3);
  const len = Math.min(Math.max(GFX.shadowHeight * flat / up, 0.8), 3.5) * s;
  return { dir: flat > 1e-4 ? [-L[0] / flat, -L[2] / flat] : [0, 1], len, width: 0.75 * s };
}
// R7（藝術審查 B1：影子被起伏地形切成黑色碎片）：影子改成貼地網格，照原廠貼地平面的做法——Altitude.generatePlane（Renderer/Map/Altitude.js:237，
// 技能地面圈 MagicTarget 用）每一格各用自己四個角的地面高度畫兩個三角形；畫的時候再照 MagicTarget.vs 往鏡頭推一點深度（SHADOW_VS）。
// 影子矩形（沿太陽反方向 u∈[-0.35,1]×len、橫向 v∈[-1,1]×width）蓋到的格子才畫；每個頂點帶 (u, v)，片段著色器照舊用它算形狀。
// corner(i, j, fx, fz)＝格子 (i, j) 那個角（fx、fz∈{0,1}）的地面世界 y；out 從 at（float 位置）開始寫，回寫完後的位置；寫滿就停。
export function shadowMesh(out, at, cx, cz, dir, len, width, alpha, corner) {
  const U0 = -0.35, ux = dir[0] / len, uz = dir[1] / len, vx = -dir[1] / width, vz = dir[0] / width; // 世界 1 格 → (u, v) 變多少；每幀每格都會跑，不配置陣列（R7 世界樹 4 倍降速量到配置版 3.8 ms／幀）
  const ex = Math.abs(dir[0] * len) * 0.675 + Math.abs(dir[1] * width), ez = Math.abs(dir[1] * len) * 0.675 + Math.abs(dir[0] * width), mx = cx + dir[0] * len * 0.325, mz = cz + dir[1] * len * 0.325; // 外框：中心在 u＝0.325、半長 0.675
  const i0 = Math.floor(mx - ex), i1 = Math.floor(mx + ex), j0 = Math.floor(mz - ez), j1 = Math.floor(mz + ez);
  for (let j = j0; j <= j1; j++) for (let i = i0; i <= i1; i++) {
    const ax = i - cx, az = j - cz, u0 = ax * ux + az * uz, v0 = ax * vx + az * vz; // 格子左下角 (i, j)；其他三角＝加 x 或 z 的增量
    const uA = u0 + ux, uB = u0 + uz, uC = u0 + ux + uz, vA = v0 + vx, vB = v0 + vz, vC = v0 + vx + vz;
    if (Math.max(u0, uA, uB, uC) < U0 || Math.min(u0, uA, uB, uC) > 1 || Math.max(v0, vA, vB, vC) < -1 || Math.min(v0, vA, vB, vC) > 1) continue; // 格子整個在影子外
    if (at + 36 > out.length) return at;
    const h0 = corner(i, j, 0, 0) - 0.05, h1 = corner(i, j, 1, 0) - 0.05, h2 = corner(i, j, 0, 1) - 0.05, h3 = corner(i, j, 1, 1) - 0.05;
    // 三角形順序同 Altitude.generatePlane：(0,1,3) (3,2,0)
    out[at] = i; out[at + 1] = h0; out[at + 2] = j; out[at + 3] = u0; out[at + 4] = v0; out[at + 5] = alpha;
    out[at + 6] = i + 1; out[at + 7] = h1; out[at + 8] = j; out[at + 9] = uA; out[at + 10] = vA; out[at + 11] = alpha;
    out[at + 12] = i + 1; out[at + 13] = h3; out[at + 14] = j + 1; out[at + 15] = uC; out[at + 16] = vC; out[at + 17] = alpha;
    out[at + 18] = i + 1; out[at + 19] = h3; out[at + 20] = j + 1; out[at + 21] = uC; out[at + 22] = vC; out[at + 23] = alpha;
    out[at + 24] = i; out[at + 25] = h2; out[at + 26] = j + 1; out[at + 27] = uB; out[at + 28] = vB; out[at + 29] = alpha;
    out[at + 30] = i; out[at + 31] = h0; out[at + 32] = j; out[at + 33] = u0; out[at + 34] = v0; out[at + 35] = alpha;
    at += 36;
  }
  return at;
}
// 雜訊（雲）：256² 數值雜訊，GPU 與 CPU 同一份（角色明暗要和地上的雲影一致）。
export function noiseTable(n = 256) { const d = new Uint8Array(n * n); let s = 12345; for (let i = 0; i < d.length; i++) { s = (s * 1103515245 + 12345) >>> 0; d[i] = s >>> 24; } return d; }
export function sampleRepeat(table, n, u, v) { // 和 GPU LINEAR＋REPEAT 一樣（texel 中心在 +0.5）
  const x = u * n - 0.5, y = v * n - 0.5, x0 = Math.floor(x), y0 = Math.floor(y), fx = x - x0, fy = y - y0, at = (i, j) => table[((j % n + n) % n) * n + ((i % n + n) % n)] / 255;
  return (at(x0, y0) * (1 - fx) + at(x0 + 1, y0) * fx) * (1 - fy) + (at(x0, y0 + 1) * (1 - fx) + at(x0 + 1, y0 + 1) * fx) * fy;
}
const smooth = (a, b, x) => { const t = Math.min(Math.max((x - a) / (b - a), 0), 1); return t * t * (3 - 2 * t); };
// 雲影的濃淡表（使用者 12/22：舊的「太平均、不像現實」——舊表是白雜訊鋪 285 格，每塊只有 1～3 格寬，比帳篷還小）：一朵朵分開的積雲，30～150 格寬、
// 大小不一、中間厚邊緣薄；邊緣化開約 10 格（太陽有 0.53° 大，雲高 1 km 的半影約 9 m）。做法：60 個方向、相位隨機的整數波疊起來（整數才無縫、沒有方格感），
// 最高的三成是雲。先算 128²（波都比 1/18 張寬，夠細）再放大成 256²。GPU 每個像素照舊只取 1 次，CPU（角色明暗）用同一張表。
function swell(h, waves, lo, hi, slope, s) { // 一張橫跨 lo～hi 個波、共 waves 個方向；越長的波越高（slope）。回每一點除以標準差
  const f = new Float32Array(h * h), axis = Array.from({ length: h }, (_, i) => (i + 0.5) * 2 * Math.PI / h);
  let power = 0; const rand = () => { s = (s * 1103515245 + 12345) >>> 0; return (s >>> 8) / 16777216; };
  for (let w = 0; w < waves;) {
    const k = lo * (hi / lo) ** (rand() ** 0.8), a = rand() * 2 * Math.PI, p = rand() * 2 * Math.PI, kx = Math.round(k * Math.cos(a)), ky = Math.round(k * Math.sin(a)), len = Math.hypot(kx, ky);
    if (len < 1.5) continue; // 橫跨整張的波：整張一半全陰，不要
    const amp = len ** -slope, cx = axis.map(t => amp * Math.cos(kx * t + p)), sx = axis.map(t => amp * Math.sin(kx * t + p)), cy = axis.map(t => Math.cos(ky * t)), sy = axis.map(t => Math.sin(ky * t));
    for (let j = 0, at = 0; j < h; j++) { const c = cy[j], q = sy[j]; for (let i = 0; i < h; i++) f[at++] += cx[i] * c - sx[i] * q; }
    power += amp * amp / 2; w++;
  }
  const sd = Math.sqrt(power); for (let i = 0; i < f.length; i++) f[i] /= sd; return f;
}
export function cloudTable(n = 256) {
  const h = n / 2, small = Uint8Array.from(swell(h, 60, 2.2, 18, 1.25, 777), x => Math.round(255 * (0.72 * smooth(0.15, 0.67, x) + 0.28 * smooth(0.55, 1.65, x)))), d = new Uint8Array(n * n);
  for (let j = 0; j < n; j++) for (let i = 0; i < n; i++) d[j * n + i] = Math.round(255 * sampleRepeat(small, h, (i + 0.5) / n, (j + 0.5) / n));
  return d;
}
// 這一刻雲影多明顯：看得到太陽才有一塊塊影子。雲蓋滿（陰雨 cloud 0.9）、起霧、沙塵時光從整片天來，沒有影子的形狀；月光下淡一半。
export const cloudDepth = env => GFX.cloud * (1 - smooth(0.6, 0.88, env.weather.cloud)) * (1 - 0.85 * smooth(0.1, 0.45, env.weather.fog)) * (1 - 0.5 * env.tod.night);
// 亮度：雲多的天氣整片暗一點，照使用者看過的比例（以前由舊雜訊的平均遮光來）。雲影的平均只補回三成：全補的話一大片晴地會過曝，陽光下本來就該比雲影亮。
const OVERALL = 0.4535; // 舊濃淡表的平均
export const cloudLift = (depth, mean) => 1 + 0.3 * (1 / (1 - depth * mean) - 1);
export const cloudGain = (cover, depth, mean) => (1 - cover * OVERALL) / (1 - WEATHER.clear.cloud * OVERALL) * cloudLift(depth, mean);
export function cloudAt(table, x, z, offset, amount = GFX.cloud, scale = GFX.cloudScale) {
  return 1 - amount * sampleRepeat(table, 256, x * scale + offset[0], z * scale + offset[1]);
}
const LUM = [0.2126, 0.7152, 0.0722], lum = c => c[0] * LUM[0] + c[1] * LUM[1] + c[2] * LUM[2];
// 地面用的太陽色與天空色（已乘仰角；亮度倍率在烘焙圖的 B 通道，每塊地各自一個，烘焙腳本用同一組光色算）。
// comp：雲影的平均遮光補回來（cloudMean），地面整體平均亮度才不會因為加了雲而變暗（R4 亮度差 ≤5%）。
export function bakeColors(entry, L, comp = 1) {
  const up = Math.max(-L[1], 0.05);
  return { sun: BAKE_LIGHT.sun.map(c => c * up * comp), sky: BAKE_LIGHT.sky.map(c => c) };
}
// 雨 R4 水窪的地面起伏（雜訊貼圖的 G 通道；R＝雲）：和雲同一種疊波（3～18 格一個起伏：有的地方成片、有的地方乾），鐘形分佈，水位門檻從高往低掃過去，水窪就從零星小點慢慢長大連成片。
// 使用者 12/25（「水窪很醜」）：原本是三層白雜訊、每點 3 格，顯示卡在點與點之間拉直線，門檻一切就是直邊的多邊形；波長至少 6 點才切得出圓滑的邊。
export function puddleTable(n = 256) { const f = swell(n, 32, 7, 48, 1.1, 11), d = new Uint8ClampedArray(n * n); for (let i = 0; i < d.length; i++) d[i] = 255 * (0.5 + 0.19 * f[i]); return d; }
// 雲在整片地上的平均透光（同一張雜訊表，64² 格取樣）
export function cloudMean(table, amount = GFX.cloud) {
  let s = 0; const n = 64; for (let j = 0; j < n; j++) for (let i = 0; i < n; i++) s += cloudAt(table, i / n / GFX.cloudScale, j / n / GFX.cloudScale, [0, 0], amount);
  return s / (n * n);
}

// 我們要還原的幾個 GL 狀態：在 gl 上包一層記下來，不用 gl.getParameter 查（Chrome 的 getParameter 要和 GPU 程序同步：R4 實量手機 4 倍降速下
// 每幀約 2.7 ms，是整個畫面增強最大的成本）。只記值、照原樣呼叫，Legacy 的行為不變。初值在安裝時查一次。
// G8L-211 iphone-hang 18:00（沉浸分格每幀每格查約 18 個 GL 狀態，odin-hunt-panes kept）：同一個 gl 只包一次（tracked），分格要還原的也記在這裡：
// 讀取緩衝、目前貼圖單元與各單元的 2D 貼圖、0 號 sampler、VAO、開關（TRACKED_CAPS）、顏色遮罩、清除色、裁切框。刪掉的物件照 GL 規則回到 null（刪掉綁著的＝解除綁定）。
const tracked = new WeakMap();
export const GL_LOW = Symbol.for('odin.gl.low'); // odin-rbl-context.mjs 的殼掛在 gl 上的鉤子（沒有殼就沒有）
export const TRACKED_CAPS = ['BLEND', 'DEPTH_TEST', 'CULL_FACE', 'SCISSOR_TEST', 'STENCIL_TEST'];
export function trackGlState(gl, full = false) {
  if (tracked.has(gl)) { const s = tracked.get(gl); if (full) s.extend(); return s; }
  const read = () => ({ fb: gl.getParameter(gl.FRAMEBUFFER_BINDING), program: gl.getParameter(gl.CURRENT_PROGRAM), buffer: gl.getParameter(gl.ARRAY_BUFFER_BINDING),
    viewport: [...(gl.getParameter(gl.VIEWPORT) ?? [0, 0, 0, 0])], blend: [gl.BLEND_SRC_RGB, gl.BLEND_DST_RGB, gl.BLEND_SRC_ALPHA, gl.BLEND_DST_ALPHA].map(k => gl.getParameter(k)), depthMask: gl.getParameter(gl.DEPTH_WRITEMASK) ?? true,
    readFb: gl.getParameter(gl.READ_FRAMEBUFFER_BINDING) ?? null, unit: gl.getParameter(gl.ACTIVE_TEXTURE) ?? gl.TEXTURE0, tex2d: new Map(), sampler0: gl.getParameter(gl.SAMPLER_BINDING) ?? null, vao: gl.getParameter(gl.VERTEX_ARRAY_BINDING) ?? null,
    on: Object.fromEntries(TRACKED_CAPS.map(k => [gl[k], Boolean(low.isEnabled ? low.isEnabled(gl[k]) : gl.isEnabled?.(gl[k]))])), mask: [...(gl.getParameter(gl.COLOR_WRITEMASK) ?? [true, true, true, true])], clear: [...(gl.getParameter(gl.COLOR_CLEAR_VALUE) ?? [0, 0, 0, 0])], scissor: [...(gl.getParameter(gl.SCISSOR_BOX) ?? [0, 0, 0, 0])] });
  // 換了新的 WebGL 環境（odin-rbl-context.mjs）：記的都是舊環境的狀態，照新環境重查一次（installGfx 的 contextRestored）
  // 省指令用的，都是「確定已經送到顯示卡」的值，不確定的是 null／空的＝下一次照送。late：深度遮罩改過還沒送、sent：送出去的那個；at：貼圖單元；bare：綁的是不是平常那一份頂點設定（沒有 VAO）、attr：那一份哪幾欄開著；mixed：混色的記錄算不算數
  const low = {}, s = {}, attr = []; let sent = null, late = false, at = null, bare = null, mixed = false, veil = false; // veil：這段時間畫的一律不寫深度（s.depthMask 照舊是程式要的值；odin-sea.mjs 先畫水裡的人）
  const flush = () => { if (!late) return; late = false; const m = s.depthMask && !veil; if (sent !== m) low.depthMask(sent = m); };
  const forget = () => { sent = at = bare = null; late = mixed = false; attr.length = 0; s.tex2d?.clear(); }; // 換新環境、底下那層換回殼的那一刻：舊的記錄全部作廢（同 odin-rbl-context.mjs sameUniforms）。各模組重建的指令都排在 reread 前面，拿舊環境的去比會漏送
  const reread = () => { flush(); Object.assign(s, read()); s.tex2d.set(s.unit, gl.getParameter(gl.TEXTURE_BINDING_2D) ?? null); sent = s.depthMask; at = s.unit; bare = !s.vao; mixed = true; attr.length = 0; };
  reread();
  Object.defineProperty(s, 'reread', { value: reread }); Object.defineProperty(s, 'veil', { set(on) { veil = on; late = true; } }); // 不可列舉：測試比對 s 的欄位不受影響
  tracked.set(gl, s);
  // 固定參數個數（Legacy 每幀呼叫上百次，不配置 rest 陣列）；屬性名寫死（P-GUARD 把 x[name](…) 當成動態呼叫）。往下呼叫的那一層放在 low：舞台的轉發殼（odin-rbl-context.mjs）boot 結束時換成原生方法、換新環境時換回殼（GL_LOW），熱路徑不多繞一層。
  const hook = gl[GL_LOW];
  const below = name => { const fn = gl[name]; if (typeof fn !== 'function') return false; low[name] = fn.bind(gl); hook?.(name, fn, f => { low[name] = f; if (f === fn) forget(); }); return true; };
  const wrapGl = (name, fn) => { if (below(name)) gl[name] = fn; };
  for (const name of ['bindFramebuffer', 'useProgram', 'bindBuffer', 'viewport', 'blendFunc', 'blendFuncSeparate', 'depthMask']) below(name);
  gl.bindFramebuffer = (t, fb) => { if (t !== gl.READ_FRAMEBUFFER) s.fb = fb; if (t !== gl.DRAW_FRAMEBUFFER) s.readFb = fb; low.bindFramebuffer(t, fb); };
  gl.useProgram = p => { s.program = p; low.useProgram(p); };
  gl.bindBuffer = (t, b) => { if (t === gl.ARRAY_BUFFER) s.buffer = b; low.bindBuffer(t, b); };
  wrapGl('deleteBuffer', b => { if (b && s.buffer === b) s.buffer = null; low.deleteBuffer(b); }); // 刪掉正綁著的＝解除綁定，照著記（不然還原時會綁一個已經刪掉的）
  gl.viewport = (x, y, w, h) => { const v = s.viewport; v[0] = x; v[1] = y; v[2] = w; v[3] = h; low.viewport(x, y, w, h); };
  gl.blendFunc = (a, b) => { const v = s.blend; if (mixed && v[0] === a && v[1] === b && v[2] === a && v[3] === b) return; mixed = true; v[0] = v[2] = a; v[1] = v[3] = b; low.blendFunc(a, b); }; // 一樣就不送：30 隻怪時每格 44 個都是重送（g211-fps-main）
  gl.blendFuncSeparate = (a, b, c, d) => { mixed = true; const v = s.blend; v[0] = a; v[1] = b; v[2] = c; v[3] = d; low.blendFuncSeparate(a, b, c, d); };
  // 還沒要畫、或值沒變就不送（FPS-10，12/24：指令是主程式的錢。30 隻怪時每格 1,395 → 1,193 個，八成是深度遮罩那一項）。畫的那一刻顯示卡的狀態和以前一樣，所以畫面不變：
  //   深度遮罩：原廠每個特效都「關、畫、開」（SpriteRenderer.js runWithDepth），真的在畫的時候其實一直關著 → 先記著（s.depthMask 照舊是程式要的值），要畫、要清深度才送。混色與深度測試不能照做：原廠只在開機設一次，沒送出去殼就沒記到，換新環境後會不見
  //   頂點欄位：原廠每個特效都重開自己那兩欄（Cylinder.js） → 開著的不再開。綁著 VAO 時它自己帶一份，照送
  //   貼圖：同一個檔的特效共用一張（odin-rbl-textures.mjs），一個接一個綁同一張 → 綁著的不再綁
  gl.depthMask = m => { s.depthMask = m; late = true; };
  wrapGl('drawArrays', (mode, first, n) => { flush(); low.drawArrays(mode, first, n); }); wrapGl('drawElements', (mode, n, type, at) => { flush(); low.drawElements(mode, n, type, at); });
  wrapGl('drawArraysInstanced', (mode, first, n, k) => { flush(); low.drawArraysInstanced(mode, first, n, k); }); wrapGl('drawElementsInstanced', (mode, n, type, at, k) => { flush(); low.drawElementsInstanced(mode, n, type, at, k); });
  wrapGl('clear', bits => { if (bits & gl.DEPTH_BUFFER_BIT) flush(); low.clear(bits); }); wrapGl('clearBufferfv', (what, i, v) => { if (what === gl.DEPTH) flush(); low.clearBufferfv(what, i, v); }); wrapGl('clearBufferfi', (what, i, depth, stencil) => { flush(); low.clearBufferfi(what, i, depth, stencil); });
  wrapGl('enableVertexAttribArray', i => { if (bare) { if (attr[i] === true) return; attr[i] = true; } low.enableVertexAttribArray(i); });
  wrapGl('disableVertexAttribArray', i => { if (bare) { if (attr[i] === false) return; attr[i] = false; } low.disableVertexAttribArray(i); });
  wrapGl('bindVertexArray', v => { s.vao = v; bare = !v; low.bindVertexArray(v); }); wrapGl('deleteVertexArray', v => { if (v && s.vao === v) { s.vao = null; if (bare === false) bare = true; } low.deleteVertexArray(v); });
  wrapGl('activeTexture', u => { if (at === u) return; s.unit = at = u; low.activeTexture(u); });
  wrapGl('bindTexture', (t, tex = null) => { if (t === gl.TEXTURE_2D) { if (s.tex2d.get(at) === tex) return; s.tex2d.set(at, tex); } low.bindTexture(t, tex); });
  wrapGl('deleteTexture', t => { if (t) for (const [u, x] of s.tex2d) if (x === t) s.tex2d.delete(u); low.deleteTexture(t); }); // 刪掉的記成不知道（下一次照送、分格會去問）：綁一張已經刪掉的，顯示卡會拒絕、綁著的不變，記成 null 就對不上了
  // 開關也一直記、問的時候直接答：iPhone 的 Safari 每問一次 isEnabled 都要停下來等顯示卡程序回話（WebKit RemoteGraphicsContextGLProxy::isEnabled＝sendSync；g211-stress：標準畫質怪群每格 67 次）
  wrapGl('enable', c => { if (c in s.on) s.on[c] = true; low.enable(c); });
  wrapGl('disable', c => { if (c in s.on) s.on[c] = false; low.disable(c); });
  wrapGl('isEnabled', c => (c in s.on ? s.on[c] : low.isEnabled(c)));
  // 深度幾位元也一樣要等（斷界的負片每格都得知道場景那張是 16 還是 24，odin-strike.mjs depthKind；問一次 WebKit 0.02～0.23、Chrome 0.23～0.27 毫秒）：記著，有人換掛或重配深度才重問。景深開關、手機沒有後製的格都在同一個 framebuffer 上換，不能只認它
  let depth = null; wrapGl('framebufferRenderbuffer', (t, at, kind, b) => { depth = null; low.framebufferRenderbuffer(t, at, kind, b); }); wrapGl('framebufferTexture2D', (t, at, kind, tex, level) => { if (at !== gl.COLOR_ATTACHMENT0) depth = null; low.framebufferTexture2D(t, at, kind, tex, level); }); wrapGl('renderbufferStorage', (t, format, w, h) => { depth = null; low.renderbufferStorage(t, format, w, h); });
  wrapGl('getFramebufferAttachmentParameter', (t, at, what) => { if (t !== gl.FRAMEBUFFER || at !== gl.DEPTH_ATTACHMENT || what !== gl.FRAMEBUFFER_ATTACHMENT_DEPTH_SIZE) return low.getFramebufferAttachmentParameter(t, at, what); if (!depth || depth.fb !== s.fb) depth = { fb: s.fb, bits: low.getFramebufferAttachmentParameter(t, at, what) }; return depth.bits; });
  let extended = false; // 新加的（iphone-hang）：分格要還原的（full，第一次進沉浸時才裝：平常不多付每次呼叫的記錄）；裝的時候照 GL 重查一次。沒有這個方法的 context（測試替身）就不包
  Object.defineProperty(s, 'extend', { value: () => { if (extended) return; extended = true; reread(); extend(); } });
  const extend = () => {
    wrapGl('bindSampler', (u, smp) => { if (u === 0) s.sampler0 = smp; low.bindSampler(u, smp); });
    wrapGl('colorMask', (r, g, b, a) => { const v = s.mask; v[0] = r; v[1] = g; v[2] = b; v[3] = a; low.colorMask(r, g, b, a); });
    wrapGl('clearColor', (r, g, b, a) => { const v = s.clear; v[0] = r; v[1] = g; v[2] = b; v[3] = a; low.clearColor(r, g, b, a); });
    wrapGl('scissor', (x, y, w, h) => { const v = s.scissor; v[0] = x; v[1] = y; v[2] = w; v[3] = h; low.scissor(x, y, w, h); });
    wrapGl('deleteFramebuffer', fb => { if (fb && s.fb === fb) s.fb = null; if (fb && s.readFb === fb) s.readFb = null; low.deleteFramebuffer(fb); });
  };
  if (full) s.extend();
  return s;
}

// Legacy pieces: { gl, WebGL, Ground, EffectManager, EntityManager, Entity, Altitude, PostProcess, GraphicsSettings, MapRenderer, sources: { groundVs, groundFs,
// modelsFs, spriteFs } }; enabled(): the setting; standDown(): a Legacy pass after ours is active (as odin-dof); hero(): Session.Entity; now(): ms clock.
// R6：Models（Legacy Map/Models.js，包 init 拿頂點）、sources.modelsVs、serverNow()＝伺服器時刻 ms（沒有就 null，先用 Date.now()）。
// 雨 R2：sound＝Legacy Preferences/Audio.js 的 Sound（雨聲音量、開關；沒給就不出聲）；AudioCtx＝Web Audio 建構子（不給用瀏覽器的）。
export function installGfx({ gl, WebGL, SpriteRenderer = null, Ground, EffectManager, EntityManager, Entity, Altitude, PostProcess, GraphicsSettings, MapRenderer, Models = null, AnimatedModels = null, Camera = null, ThreeDEffect = null, Damage = null, Client = null, touching = touchChoice(), smokeSprite = null, relief = null, filesAlias, sources, packs, look = NONE, water = null,
  serverNow = () => null, vendorWeather = () => false, sound = null, AudioCtx, enabled = () => true, standDown = () => false, balance = { level: 0, shows: [], pinned: false }, hero = () => null, amount = () => 1, now = () => performance.now(), fetchJson = url => fetch(url).then(r => (r.ok ? r.json() : null)), fetchBlob = (url, init) => fetch(url, init).then(r => { if (!r.ok) throw new Error(`HTTP ${r.status}`); return r; }) }) {
  const programs = {}, loc = new Map(), table = cloudTable(), shade = 1 - cloudMean(table, 1), glState = trackGlState(gl);
  const uni = (p, name) => { let m = loc.get(p); if (!m) loc.set(p, m = new Map()); if (!m.has(name)) m.set(name, gl.getUniformLocation(p, name)); return m.get(name); };
  const put = (p, name, fn, ...v) => fn.call(gl, uni(p, name), ...v); // fn：gl.uniform1f 這類
  // 1) 著色器注入：Legacy 編譯這三支時換成注入版（第一次載圖前就要裝好）。Models 每張圖重編；Ground、AnimatedModels 只編一次、整頁留著，所以光影包那幾張圖和別的圖各留一份，載圖時挑（g8lStale，gen-odin-rbl-bundle.mjs）
  const newTex = Boolean(texOn()), kept = new Map(), create = WebGL.createShaderProgram, lit = wireWorld({ on: packs, look, stone: () => (state.light ? amount('stone') : 0), gl, WebGL, glState, programs, put, uni, hero: () => hero(), Altitude, GraphicsSettings, EffectManager, Ground, Models, AnimatedModels, fetchBlob, frame: () => ({ state, env, bake, light, comp }) });
  WebGL.createShaderProgram = function (g, vs, fs, plain = false) { // plain：不會丟點的那一份（odin-map-chunks.mjs plainOf 掛在原本那支的 g8lPlain）
    let kind = null, v = vs, f = fs;
    if (vs === sources.groundVs && fs === sources.groundFs) { const x = injectGround(vs, fs); if (x) { kind = 'ground'; v = x.vs; f = x.fs; } }
    else if (fs === sources.modelsFs) { let x = injectModels(fs); if (x && coatWanted()) x = injectCling(x) ?? x; const y = vs === sources.modelsVs ? injectModelsVs(vs) : null; if (x && y) { kind = 'models'; f = x; v = y; } } // 兩支一起換（片段著色器要頂點著色器的分類）
    else if (sources.animFs && fs === sources.animFs) { const x = injectAnimated(fs), y = injectAnimatedVs(vs); if (x && y) { kind = 'anim'; f = x; v = y; } } // R6 動畫模型：時段色
    else if (vs === sources.spriteVs && fs === sources.spriteFs) { let x = injectSpriteBatch(vs, fs, Boolean(relief), touching); if (x && coatWanted()) x = injectCoat(x) ?? x; if (x) { kind = 'sprite'; v = x.vs; f = x.fs; } }
    const own = lit.kind, pool = water?.kind, key = !plain && (lit.on || water) && (kind === 'ground' || kind === 'anim') ? `${kind} ${own}${pool ? ` ${pool}` : ''}` : null, had = kept.get(key); if (had) return programs[kind] = had;
    let p; if (lit.on) [v, f] = lit.shaders(kind, v, f); if (water) [v, f] = water.shaders(kind, v, f); if (plain) f = opaqueOnly(f) ?? '';
    try { p = create.call(this, g, v, f); } catch (error) { if (plain || (!kind && v === vs && f === fs)) throw error; kind = null; p = create.call(this, g, vs, fs); } // 注入版編不過：用原文
    if (kind && !plain) programs[kind] = p; if (lit.on) lit.compiled(p, kind); water?.compiled(p, kind); if (key && kind) { kept.set(key, p); p.g8lStale = () => lit.kind !== own || water?.kind !== pool; } // water：海面、海底（odin-water.mjs）
    if (kind === 'sprite' && relief) { const was = gl.getParameter(gl.CURRENT_PROGRAM); gl.useProgram(p); relief.bind(p, uni); gl.useProgram(was); } // 陣列貼圖不能和別種共用第 0 格，第一次畫之前就要指好
    return p;
  };
  const tex2d = (w, h, data, fmt = gl.RGBA, ifmt = gl.RGBA8, wrap = gl.CLAMP_TO_EDGE) => {
    const t = gl.createTexture(); gl.bindTexture(gl.TEXTURE_2D, t); gl.pixelStorei(gl.UNPACK_ALIGNMENT, 1);
    gl.texImage2D(gl.TEXTURE_2D, 0, ifmt, w, h, 0, fmt, gl.UNSIGNED_BYTE, data ?? null); gl.pixelStorei(gl.UNPACK_ALIGNMENT, 4);
    for (const [k, x] of [[gl.TEXTURE_MIN_FILTER, gl.LINEAR], [gl.TEXTURE_MAG_FILTER, gl.LINEAR], [gl.TEXTURE_WRAP_S, wrap], [gl.TEXTURE_WRAP_T, wrap]]) gl.texParameteri(gl.TEXTURE_2D, k, x);
    gl.bindTexture(gl.TEXTURE_2D, null); return t;
  };
  const pudT = puddleTable(), rg = new Uint8Array(table.length * 2); for (let i = 0; i < table.length; i++) { rg[2 * i] = table[i]; rg[2 * i + 1] = pudT[i]; }
  const noise = tex2d(256, 256, rg, gl.RG, gl.RG8, gl.REPEAT); // R＝雲（cloudTable）、G＝水窪起伏（puddleTable，雨 R4）
  // 2) 烘焙檔：換圖時（Ground.init）查 manifest，有這張圖就載入；載好之前照原廠
  let index = null, asked = null, bake = null, mapName = '', scene = null, sceneSet = false, bakeError = null, baking = 0; // baking: loadBake runs under way (web-perf-bisect r9: the reveal waits, odin-rbl-stage settled)
  // 換圖：城鎮質感、光影包、角色受光各自看這張圖用不用。retreat：平衡器收到最低一級還是慢（第 4 級）→ 這張圖退回舊畫面：先抓舊的光（抓到才換，不閃），角色受光淡掉；下次進圖再試
  const enter = name => { gaveUp = false; lit.enter(name); setMips(lit.look.depth ? LOOK.depth.mips : 1); actor.air.mood = lit.look.tone ? LOOK.actor : undefined; if (relief) relief.on = covers(relief.maps, name); };
  let gaveUp = false; const retreat = () => { gaveUp = true; if (relief) relief.on = false; void loadBake(mapName); }, settle = () => { if (gaveUp && lit.kind) { lit.retreat(); void oldLight.restore(); actor.air.mood = undefined; bake = null; } }; // settle：舊的光到了（或這張圖本來就沒有），真的換
  const seams = createSeams({ gl, glState, uni, program: (vs, fs) => create.call(WebGL, gl, vs, fs), where: () => { const q = hero()?.position; return q ? [(q[0] + 0.5) / 2, (q[1] + 0.5) / 2] : null; } }), init = Ground.init, oldLight = createGroundLight({ gl, Ground, root: '/ro/client/rbl/', map: () => mapName, alias: filesAlias }); let voids = voidCells(null, 1); // voids：這張圖的純黑地磚（Worker 記的 g211Void，odin-rbl-worker-loads markVoid）
  Ground.init = function (g, _data) {
    mapName = String(MapRenderer.currentMap || '').replace(/\.(gat|rsw)$/i, ''); if (lit.on || relief) enter(mapName); water?.enter(mapName, _data); // 編著色器之前就要知道是哪一張
    const packed = Boolean(_data?.g8lAtlas), r = init.apply(this, arguments); oldLight.onMap(); // oxlint-disable-line prefer-rest-params -- forwards Legacy's call as is; kept so the minified bundle stays byte-identical
    if (bake?.texture) g.deleteTexture(bake.texture);
    lit.leave(); bake = null; scene = null; sceneSet = false; fogBase = null; freeVtx(); rain.onMap(); actor.onMap(); touch?.onMap(_data); if (newTex) seams.onMap(_data, packed); relief?.onMap(); meshCache = new WeakMap(); voids = voidCells(_data?.g211Void, _data?.textures?.length || 1);
    void loadBake(mapName);
    return r;
  };
  // 記憶體第三批 6：完整離圖（MapRenderer.free → Ground.free，MapRenderer.js:281）放掉這張圖的烘焙貼圖與 CPU 縮圖，同原廠 free 放地面；
  // 在途的 loadBake 看到 mapName 換了自己收掉。同圖停泊不 free，照留；再進來由 Ground.init 重載（同網址，HTTP 快取）。
  const groundFree = Ground.free;
  Ground.free = function (g) {
    if (bake?.texture) (g ?? gl).deleteTexture(bake.texture);
    bake = null; mapName = '';
    lit.leave(); water?.leave(); return groundFree.apply(this, arguments); // oxlint-disable-line prefer-rest-params -- forwards Legacy's call as is
  };
  // R41 R2e G（冷快取 netlog：g8l_hub 烘焙圖在 Ground.init 才開始抓，排在地形與貼圖後面，傳送後 63.7 秒才到、擋住揭露）：目的地一確定（頁面送出傳送：
  // odin-rbl-stage prime；新地圖的畫面到了：enter）就以高優先序先抓，loadBake 拿同一份回應。只留最新一張（換了目的地就丟前一張）。
  async function entryOf(name) { // 索引整場只抓一次；那張地圖自己的一筆：先抓和載入共用同一次
    index ??= fetchJson(BAKE_INDEX).catch(() => null); const url = bakeEntryUrl(await index, name); if (!url) return null;
    if (asked?.url !== url) asked = { url, entry: fetchJson(url).catch(() => { if (asked?.url === url) asked = null; return null; }) }; return asked.entry;
  }
  let early = null; // { url, res: Promise<Response|null> }
  function prefetchBake(name) {
    if (!name || toLegacy() || (name === mapName && (bake || baking))) return; water?.ahead(name);
    void (async () => {
      const entry = await entryOf(name); if (lit.wants(entry, name)) return lit.ahead(entry); if (!entry?.file) return;
      const url = bakeImageUrl(entry); if (early?.url === url) return;
      early = { url, res: fetchBlob(url, { priority: 'high' }).catch(() => null) };
    })();
  }
  async function loadBake(name) {
    baking++;
    try {
      const found = await entryOf(name), entry = lit.scene(found, name) ?? found ?? (water?.now?.scene ? { scene: water.now.scene } : undefined);
      if (name === mapName) { scene = entry?.scene ?? null; const own = water?.now?.scene; if (own && scene && scene !== own) scene = { ...scene, sway: [...(scene.sway ?? []), ...own.sway] }; /* 光影包的清單沒有海底那兩張會擺的（珊瑚、水草） */ sceneSet = true; buildVtx(); const tree = 3 * (scene?.sway?.length ?? 0), house = scene?.building?.length ?? 0; actor.air.leafy = tree + house ? tree / (tree + house) : 0.7; } // R6 場景清單（植物／房屋／燈、夜燈位置）
      if (name === mapName && !toLegacy() && !gaveUp && lit.wants(entry, name)) { const own = await lit.load(entry, () => name === mapName); if (own) { bake = own; oldLight.drop(); return; } if (own === undefined) return; } if (name === mapName && !entry?.file) settle(); if (!entry?.file || name !== mapName || toLegacy()) return; // 已退回原廠：不載（不佔下載後的解碼、上傳與顯示卡記憶體）
      // R5：瀏覽器背景執行緒解碼（含縮成 CPU 縮圖），主執行緒只上傳；上傳和讀縮圖分兩個工作。R4 的 Image＋texImage2D＋2048² 畫布縮圖
      // 在手機條件（CPU 4×）是一個 0.8～1.1 秒的長任務（proto/r5/cache-local-*.json）。同一個網址（bakeImageUrl），預載過就從 HTTP 快取拿。
      const url = bakeImageUrl(entry), mine = early?.url === url ? early : null; if (mine) early = null;
      const got = mine ? await mine.res : null; // 傳送時先抓的那份；沒有或失敗就照舊抓
      const blob = await (got ?? await fetchBlob(url)).blob(), opt = { premultiplyAlpha: 'none', colorSpaceConversion: 'none' };
      const bitmap = o => createImageBitmap(blob, o).catch(() => createImageBitmap(blob)); // 不支援這些選項的瀏覽器：照預設解碼（縮圖下面畫的時候再縮）
      const [full, small] = await Promise.all([bitmap(opt), bitmap({ ...opt, resizeWidth: GFX.cpuRes, resizeHeight: GFX.cpuRes, resizeQuality: 'medium' })]);
      if (name !== mapName) { full.close(); small.close(); return; }
      const t = gl.createTexture(); gl.bindTexture(gl.TEXTURE_2D, t); gl.pixelStorei(gl.UNPACK_FLIP_Y_WEBGL, false);
      gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGBA, gl.RGBA, gl.UNSIGNED_BYTE, full); gl.generateMipmap(gl.TEXTURE_2D); full.close();
      for (const [k, x] of [[gl.TEXTURE_MIN_FILTER, gl.LINEAR_MIPMAP_LINEAR], [gl.TEXTURE_MAG_FILTER, gl.LINEAR], [gl.TEXTURE_WRAP_S, gl.CLAMP_TO_EDGE], [gl.TEXTURE_WRAP_T, gl.CLAMP_TO_EDGE]]) gl.texParameteri(gl.TEXTURE_2D, k, x);
      gl.bindTexture(gl.TEXTURE_2D, null);
      await new Promise(resolve => setTimeout(resolve, 0)); // 讀縮圖放到下一個工作
      if (name !== mapName) { gl.deleteTexture(t); small.close(); return; }
      const c = new OffscreenCanvas(GFX.cpuRes, GFX.cpuRes), x2 = c.getContext('2d', { willReadFrequently: true }); x2.drawImage(small, 0, 0, GFX.cpuRes, GFX.cpuRes); small.close();
      settle(); bake = { entry, texture: t, cpu: x2.getImageData(0, 0, GFX.cpuRes, GFX.cpuRes).data };
    } catch (error) { settle(); bake = null; bakeError = String(error?.message ?? error).slice(0, 120); } finally { baking--; } // 沒有檔或解不開：照原廠
  }
  const bakeAt = (x, z) => { if (!bake.cpu) return lit.at(x, z, light); // CPU 取烘焙值（角色明暗用）；世界光影包自己有一份
    const r = bake.entry.rect, n = GFX.cpuRes, i = Math.min(n - 1, Math.max(0, Math.floor((x - r[0]) / r[2] * n))), j = Math.min(n - 1, Math.max(0, Math.floor((z - r[1]) / r[3] * n))), k = (j * n + i) * 4;
    return [bake.cpu[k] / 255, bake.cpu[k + 1] / 255, bake.cpu[k + 2] / 255 * 2];
  };
  // 3) 狀態：設定、降級、雲的位置
  // enabled()：畫面增強設定（關／省電／標準，或舊布林；gfxMode）。標準的起點：效能模式（低階機）第 3 級，其他第 1 級。
  const startLevel = () => (GraphicsSettings.performanceMode ? LEVEL.LEGACY_SHADOW : LEVEL.FULL);
  let mode = gfxMode(enabled()), level = mode === 'save' ? LEVEL.LEGACY_SHADOW : startLevel(), state = parts(false, level), stateOf = 0; // stateOf：state 是照哪一級算的（0＝關）
  const toLegacy = () => mode === 'off' || level >= LEVEL.LEGACY; // 全部還給原廠：不載、不留烘焙圖
  let wasLegacy = toLegacy();
  let lastEffect = -Infinity, cloudOffset = [0, 0], light = null, frame = 0;
  const shadowWas = Entity.prototype.hideShadow;
  const add = EffectManager.add;
  EffectManager.add = function () { lastEffect = now(); if (state.light) actor.effect(arguments[1]); return add.apply(this, arguments); }; // oxlint-disable-line prefer-rest-params -- forwards Legacy's call as is; kept so the minified bundle stays byte-identical
  // 角色明暗：原廠用光照圖平均（Ground.getShadowFactor，EntityRender.js:301）；有烘焙檔時換成同一點的新光照（含雲）
  let touch = null; const shadowFactor = Ground.getShadowFactor, actor = createActorLook({ Damage, now, also: (...a) => touch?.hit(...a, Damage.TYPE) }), air = actor.air;
  Ground.getShadowFactor = function (x, y) {
    let f;
    if (!bake || slow?.bake !== bake || !slow.has) { f = shadowFactor.call(this, x, y); air.shade = Math.min(1, Math.max(0, (1 - f) * 2.5)); air.sunW = 1 - air.shade; air.skyW = 1; }
    else {
      const s = bakeAt(x + 0.5, y + 0.5), cl = cloudAt(table, x + 0.5, y + 0.5, cloudOffset, cloudAmount);
      air.sunW = slow.sunLum * s[0] * cl; air.skyW = slow.skyLum * s[1]; air.shade = 1 - Math.min(1, s[0] * cl * 1.6);
      f = Math.min(1, Math.max(lit.look.tone && lit.now ? LOOK.actor.floor : 0.6, (air.sunW + air.skyW) * s[2])); if (lit.now) lit.tone(air); // 不比原廠最暗處更暗（樹下的角色還要看得清楚）
    }
    if (env?.indoor) air.shade = 0; f = water?.now?.feel?.(f) ?? f; // 海底：人物不跟著腳下地面暗
    const L = glowed ? glowsNow : lightsNow; return actor.shade(f, L, x, L.length ? -Altitude.getCellHeight(x, y) - 1 : 0, y, actor.on.tone && state.sky && Boolean(programs.sprite)); // 燈火、染色、受擊
  };
  // R6) 環境（遊戲時刻的太陽、時段色、天氣、風）：每秒算一次；陣風每幀。可在診斷時強制時刻／天氣（截圖、驗收用）。
  let env = null, envAt = -Infinity, forcedTime = null, forcedWeather = null, forcedWind = null, windNow = 0, cloudPos = [0, 0], cloudAmount = GFX.cloud, comp = cloudGain(WEATHER.clear.cloud, GFX.cloud, shade), prevT = 0; // comp：雲影的平均補光（cloudGain）
  const clockMs = () => forcedTime ?? serverNow() ?? Date.now(); // 伺服器時刻（app.js 從 state SSE full 的 ts 校正）；還沒收到就用裝置的 UTC 時刻
  const floats = cloudsChoice() === 'new', riding = () => floats && state.sky && env && !env.indoor; setSkyRide(() => (riding() ? { ride: cloudRide(mapName, cloudMs ?? clockMs(), forcedWeather), ms: cloudMs ?? clockMs(), sun: sunFlat(cloudMs ?? clockMs()) } : null));
  const cloudTick = cloudClock(); let cloudMs = null; // 雲的時刻：照瀏覽器給這一格的畫面時間（timeline，和螢幕更新對齊；now() 每格早晚差幾毫秒，雲就會抖）
  function refreshEnv(t) {
    if (env && t - envAt < 1000) return;
    envAt = t; env = environment(mapName, clockMs(), forcedWeather, skyCaveOf(mapName)); // 洞穴（isCave）沒有天氣、不看日夜
  }
  // 點光源（火把、夜燈）：每幀挑，地面與模型著色器同一組
  let glowed = false, glowsNow = null, lightsNow = [], lightsSeen = [], lampFrom = 0; // lampFrom：前面幾盞是火把（pickLights 的順序），之後才是地圖的夜燈。lightsSeen：其中照得到畫面的，地面與房子只收這幾盞——燈是球形、超過半徑加的是 0，整顆在鏡頭外的拿掉畫面一模一樣，每個點卻少跑幾圈（夜裡平均 7.3 → 3 盞，C8）
  const [lp, lc, rp, rc] = [0, 0, 0, 0].map(() => new Float32Array(MAX_LIGHTS * 4)); // rp／rc：亮邊那一份（燈火＋技能的光）
  const packLamps = (list, a, b) => { for (let i = 0; i < list.length; i++) for (let k = 0; k < 7; k++) (k < 4 ? a : b)[i * 4 + k % 4] = list[i][k]; };
  function collectLights(t, view, proj) {
    if (lightsNow.length) lightsNow = lightsSeen = [];
    lampFrom = 0;
    if (!state.lamps || !env || !slow.lit) return;
    const h = hero(), at = e => { const [ox, oz] = torchOffset(e.direction), x = e.position[0] + 0.5 + ox, z = e.position[1] + 0.5 + oz; return { x, z, y: -Altitude.getCellHeight(e.position[0], e.position[1]) - GFX.torch.height }; };
    if (!h?.position) return;
    const me = at(h), others = [];
    if (torchAmount(env) > 0) EntityManager.forEach(e => { if (e !== h && e.objecttype === 0 && e.position && !e.hideEntity && castsShadow(e)) { const o = at(e); o.d = (o.x - me.x) ** 2 + (o.z - me.z) ** 2; if (o.d < 400) others.push(o); } });
    others.sort((a, b) => a.d - b.d);
    lampFrom = torchAmount(env) > 0 ? 1 + Math.min(others.length, GFX.torch.others) : 0;
    const all = { hero: me, others, mapLights: scene?.lights ?? [], torch: torchAmount(env), night: env.indoor ? 0 : env.tod.night, t: t / 1000, tint: state.sky ? env.tod.tint : undefined, share: amount('lamps'), fires: GFX.torch }; lightsNow = pickLights(water?.now?.lamps?.(all) ?? all); if (coat.lamp) { lightsNow = [coat.lamp, ...lightsNow].slice(0, MAX_LIGHTS); lampFrom++; }
    if (lightsNow.length) { const seen = seesBall(view, proj); lightsSeen = lightsNow.filter(l => seen(l[0], l[1], l[2], l[3])); if (lit.now) lightsSeen = lightsSeen.filter(l => lightsNow.indexOf(l) < lampFrom || water?.now?.keeps?.(l)); packLamps(lightsSeen, lp, lc); } // 光影包：地圖的夜燈已經烘進去，地面與房屋只剩火把要即時算
  }
  function pointUniforms(p, n = lightsSeen.length, a = lp, b = lc) {
    if (!n && !p.g211Lamps) return; // 沒有燈，這支程式上次收到的也是 0 盞（沒收過＝預設值 0）
    p.g211Lamps = n; gl.uniform4fv(uni(p, 'uG211Lp'), a); gl.uniform4fv(uni(p, 'uG211Lc'), b); put(p, 'uG211Ln', gl.uniform1i, n);
  }
  // 會走動的光（火把、技能）另外給海：水底是隔一陣子才拍的照片，跟不上。even：這一刻空地有多亮（紅綠藍分開：夜裡的底光偏藍，只用一個亮度會少算火光的紅）；still(true)＝接下來那一筆地面只收不會動的燈（拍照用），still(false) 還原
  let floorP = null; const moving = () => (floorP && lightsSeen.length ? { list: [...lightsSeen.filter(l => lightsNow.indexOf(l) >= 0 && lightsNow.indexOf(l) < lampFrom), ...lightsSeen.filter(l => !lightsNow.includes(l))], even: [0, 1, 2].map(c => (lit.now ? Math.max(0.05, lit.now.open[c]) : 1)),
    still(on) { const was = glState.program, list = on ? lightsSeen.filter(l => lightsNow.indexOf(l) >= lampFrom) : lightsSeen; gl.useProgram(floorP); if (on) packLamps(list, rp, rc); pointUniforms(floorP, list.length, on ? rp : lp, on ? rc : lc); gl.useProgram(was); } } : null);
  // 霧（天氣）：用 Legacy 自己的霧（MapRenderer.fog，地面／模型／精靈著色器都吃，MapRenderer.js:135、:610-615）；這張圖原本的值記下，沒霧時還原。
  // 能見度罩：離主角 S.near～S.far 格以外（鏡頭多遠都一樣）連天空整片化成同一個顏色，地平線自己消失。S.k 0～1
  // S.sky：天空化掉幾成；S.tint：霧色換掉幾成（都是沒寫＝S.k）
  function shroud(fog, m, S, night) {
    const p = hero()?.position ?? [0, 0, 0], q = [p[0] + 0.5, -p[2], p[1] + 0.5], d = Math.hypot(...[0, 1, 2].map(i => m[i] * q[0] + m[4 + i] * q[1] + m[8 + i] * q[2] + m[12 + i])), mix = (a, b, k = S.k) => a + (b - a) * k, sky = S.sky ?? S.k;
    const rgb = S.rgb.map((c, i) => mix(fog.color[i], c * (1 - night * [0.55, 0.48, 0.36][i]), S.tint ?? S.k)); fog.near = mix(fog.near, d + S.near); fog.far = S.sight ? mix(fog.far, d + S.sight(clockMs())) : Math.exp(mix(Math.log(fog.far), Math.log(d + S.far))); fog.near = Math.min(fog.near, fog.far * 0.8); fog.color.set(rgb); setSkyAir({ rgb, top: mix(AIR.top + AIR.fogTop, S.sight ? 6 : 2.5, sky), one: sky, haze: S.tint ?? S.k });
  }
  let fogBase = null, fogged = false; // fogged：現在的霧是我們寫的（沒霧時要還原）
  function applyFog(fog, m) {
    if (!fog) return;
    fogBase ??= { exist: fog.exist, near: fog.near, far: fog.far, color: [...fog.color] };
    const f = state.sky && env ? env.weather.fog : 0, on = airOn && env && !env.indoor, dim = state.sky && env && !env.indoor ? env.air ?? null : null, shade = c => (dim ? c.map((v, i) => v * dim[i]) : c); setAirTint(dim); if (!on) setSkyAir(null); // dim：日蝕、血月時遠處的霧跟著天空暗（天空給的顏色 odin-sky.mjs 已經乘過，這裡只乘固定的那幾個）
    if (lit.look.depth && f <= 0.01 && !on && env && !env.indoor && lit.now) { const a = farAir(hourOf(env.sun.elev, env.skyNight ?? env.tod.night), Math.max(0, ((Camera?.zoom ?? 125) - 125) / 2)); fogged = true; fog.use = fog.exist = true; fog.near = a.near; fog.far = a.far; fog.color.set(shade(a.rgb)); return; } // 城鎮質感：遠近分開
    const rim = f <= 0.01 && !on && !fogBase.exist && env && !env.indoor && skyline(m); if (rim) { fogged = fog.use = fog.exist = true; fog.near = 1e4; fog.far = 2e4; fog.color.set(rim); return; } // 空拍機、沒有霧的圖：霧放在看不到的遠處（近處一點都不變），地圖的邊才會淡進天邊（odin-sky.mjs edged）
    if (f <= 0.01 && !on) { if (dim && fogBase.exist) { fogged = fog.exist = true; fog.near = fogBase.near; fog.far = fogBase.far; fog.color.set(shade(fogBase.color)); } else if (fogged) { fogged = false; fog.exist = fogBase.exist; fog.near = fogBase.near; fog.far = fogBase.far; fog.color.set(fogBase.color); } return; }
    const n = env.skyNight ?? env.tod.night, day = [0.8, 0.82, 0.86], night = [0.38, 0.44, 0.58], sand = [0.8, 0.68, 0.5], sd = env.weather.sand;
    const smog = [0.47, 0.43, 0.39], sm = env.weather.smog ?? 0; // 天氣補齊：工業霧＝原廠 cloud3 灰褐（CloudWeatherEffect.js:25 PROFILE 233）
    const col = shade(day.map((c, i) => { const base = (c + (night[i] - c) * n) * (1 - sd) + sand[i] * sd; return base + (smog[i] * (1 - 0.6 * n) - base) * sm; }));
    if (!on) { const far = skyline(m); if (far) for (let i = 0; i < 3; i++) col[i] = far[i] + (col[i] - far[i]) * Math.max(sd, sm); } // 空拍機看得到天邊：雨霧的顏色跟天空走，不是固定的淺灰
    const sky = on ? airFog(m, hero()?.position?.[2] ?? 0, f, col, Math.max(sd, sm)) : null, from = sky ?? (fogBase.exist ? fogBase : { near: 400, far: 700 }); // 狩獵沉浸：遠處淡進天空（odin-sky airFog）；沙塵、工業霧有自己的顏色，天空低處跟著染
    fogged = true; fog.use = true; fog.exist = true; const back = sky ? sky.high : Math.max(0, ((Camera?.zoom ?? 125) - 125) / 2); // 鏡頭拉遠多少格（Camera.js:538 距離＝zoom/2，預設 125）：霧跟著往後推，不然拉到最遠（162 格 > fogFar）整個畫面都是霧色（使用者 12/17 全白）
    const near = GFX.fogNear + (GFX.smogNear - GFX.fogNear) * sm + back, far = GFX.fogFar + back;
    fog.near = from.near + (near - from.near) * f - (sky && lit.look.depth && lit.now ? (AIR.near - LOOK.depth.low) * (1 - f) : 0); fog.far = from.far + (far - from.far) * f;
    fog.color.set(sky?.rgb ?? (fogBase.exist ? shade(fogBase.color).map((c, i) => c + (col[i] - c) * f) : col));
    const S = env.shroud; if (S?.k > 0) shroud(fog, m, S, n); // 全服氣象事件：白茫、沙牆裡（平常沒有這一欄）
  }
  // 模型頂點資料表（風、窗、燈）：Legacy 給模型頂點時（Models.init）留著，等這張圖的場景清單也到了就建表、上傳到單元 8，然後放掉頂點。
  let modelsData = null, vtx = null;
  const dropVtx = () => { if (vtx?.tex) gl.deleteTexture(vtx.tex); if (vtx?.win) gl.deleteTexture(vtx.win); vtx = null; };
  const freeVtx = () => { dropVtx(); modelsData = coat.held = null; };
  function buildVtx() {
    if (sceneSet && !scene) modelsData = null; // M24：這張圖確定沒有場景清單（清單外的圖）＝頂點表不建，頂點不留到換圖；還沒到的照留
    if (vtx || !modelsData || !scene || !Altitude.width || water?.now?.boat?.wait) return; // wait：船在哪還沒下載好（odin-sea.mjs），下一格再問
    let built;
    const t0 = now();
    // 地面高度每格只查一次（世界樹 72 萬頂點逐點查要 200 ms／4 倍降速，R6 外網量到）：取格子中心高度，擺動量 0.25 格一階，差異看不出
    const W = Altitude.width, H = Altitude.height, grid = new Float32Array(W * H).fill(NaN);
    const ground = (x, z) => { const cx = Math.min(W - 1, Math.max(0, Math.floor(x))), cz = Math.min(H - 1, Math.max(0, Math.floor(z))), k = cz * W + cx; let g = grid[k]; if (g !== g) g = grid[k] = -Altitude.getCellHeight(cx, cz); return g; };
    // 去重後的點（odin-rbl-worker-loads.mjs sharedVertices）：gl_VertexID＝編號＝第幾個留下的點
    try { built = vertexTable(modelsData.vertices, modelsData.infos.map(i => ({ filename: i.filename, vertOffset: i.keptFrom, vertCount: i.kept })), scene, ground, undefined, water?.now?.boat); if (coat.leaves) coat.leaves(mapName, modelsData, scene, ground); else if (coat.wanted()) coat.held = skyModels(mapName, modelsData, scene, ground); /* 氣象畫面比第一張圖晚裝好：先算好樹和燈柱（幾 KB），裝好那一刻拿走；頂點照舊馬上放掉 */ } catch { modelsData = null; return; }
    modelsData = null; lit.tag(built.data);
    const t = gl.createTexture(); gl.activeTexture(gl.TEXTURE8); gl.bindTexture(gl.TEXTURE_2D, t); gl.pixelStorei(gl.UNPACK_ALIGNMENT, 1);
    gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGBA8, built.width, built.rows, 0, gl.RGBA, gl.UNSIGNED_BYTE, built.data);
    for (const [k, x] of [[gl.TEXTURE_MIN_FILTER, gl.NEAREST], [gl.TEXTURE_MAG_FILTER, gl.NEAREST]]) gl.texParameteri(gl.TEXTURE_2D, k, x);
    const w = gl.createTexture(); gl.activeTexture(gl.TEXTURE9); gl.bindTexture(gl.TEXTURE_2D, w); // R7 窗戶表
    gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGBA8, WIN_COLS, built.winRows, 0, gl.RGBA, gl.UNSIGNED_BYTE, built.win); gl.pixelStorei(gl.UNPACK_ALIGNMENT, 4);
    for (const [k, x] of [[gl.TEXTURE_MIN_FILTER, gl.NEAREST], [gl.TEXTURE_MAG_FILTER, gl.NEAREST]]) gl.texParameteri(gl.TEXTURE_2D, k, x);
    gl.activeTexture(gl.TEXTURE0);
    vtx = { tex: t, win: w, windows: built.winRows, width: built.width, ms: Math.round(now() - t0), verts: built.data.length / 4 };
  }
  if (Models?.init) {
    const modelsInit = Models.init;
    Models.init = function (...args) { const data = args[1], r = modelsInit.apply(this, args); lit.arrive(data.vertices); dropVtx(); modelsData = { vertices: data.vertices, infos: data.infos }; data.vertices = null; buildVtx(); rain.onModels(data); return r; }; // 雨 R2：頭上最高面（屋頂、樹冠）
  }
  // 4) 每幀：Ground.render 是每幀第一個畫的東西
  const shadowP = WebGL.createShaderProgram.call(WebGL, gl, SHADOW_VS, SHADOW_FS);
  const shadowVao = gl.createVertexArray(), shadowBuf = gl.createBuffer(), verts = new Float32Array(GFX.shadowCells * 6 * 6);
  gl.bindVertexArray(shadowVao); gl.bindBuffer(gl.ARRAY_BUFFER, shadowBuf); gl.bufferData(gl.ARRAY_BUFFER, verts.byteLength, gl.DYNAMIC_DRAW);
  for (const [name, size, off] of [['aPos', 3, 0], ['aLocal', 3, 12]]) { const a = gl.getAttribLocation(shadowP, name); gl.enableVertexAttribArray(a); gl.vertexAttribPointer(a, size, gl.FLOAT, false, 24, off); }
  gl.bindVertexArray(null); gl.bindBuffer(gl.ARRAY_BUFFER, null);
  // 一秒才變一次的（環境、級數、烘焙檔、頂點表、純黑地磚、這張圖的光）只在變的那一格算一份（slow），每支程式收過哪一份記在程式上、沒換就不再送；每格只更新真的在動的：
  // 雲的位移、風、燈的閃動、眼睛、邊緣光的方向（g211-fps-main：以前每格全部重算、拼成字串比對，占世界樹晴天抬頭主程式的一成）。
  let slow = null, wetSent = new WeakMap(); const due = p => p.g211 !== slow && Boolean(p.g211 = slow);
  function relight(L) {
    const sky = state.sky && env, W = env?.weather, T = env?.tod, has = Boolean(state.bake && bake), ms = clockMs();
    cloudAmount = lit.look.on && bake && !bake.cpu ? 0 : sky ? cloudDepth(env) : GFX.cloud; comp = cloudGain(sky ? W.cloud : WEATHER.clear.cloud, cloudAmount, shade);
    sunL = sky && !env.indoor ? (env.sun.elev > -3 ? sunVector(Math.max(env.sun.elev, 4), env.sun.az) : sunVector(35, (env.sun.az + 180) % 360)) : L;
    const col = has ? bakeColors(bake.entry, L, comp) : { sun: [0, 0, 0], sky: [0, 0, 0] }, tint = sky ? tintD(T.tint) : [0, 0, 0], night = sky && state.wind && !env.indoor ? T.night : 0;
    slow = { env, state, bake, vtx, voids, x: L[0], y: L[1], z: L[2], has,
      sun: col.sun.map((c, i) => c * (sky ? T.sun[i] * W.sunDim : 1)), sky: col.sky.map((c, i) => c * (sky ? T.sky[i] : 1)), // R6 時段色＋天氣
      sunLum: lum(col.sun) * (sky ? lum(T.sun) * W.sunDim : 1), skyLum: lum(col.sky) * (sky ? lum(T.sky) : 1), // 角色明暗用（Ground.getShadowFactor）
      lit: Boolean(env) && (torchAmount(env) > 0 || (!env.indoor && T.night > 0)), // 有沒有火把、夜燈要點
      tint, gray: sky ? overcast(env) : 0, // R10 陰雨天降飽和；角色只降一半（看得清）
      tintM: sky ? tintD(T.tint.map(c => c * modelNight(T.night))) : [0, 0, 0], // R10：模型／動畫模型沒有烘焙的月光那一份，夜裡另外壓（和地面一樣暗）
      night: [night, windowsLit(ms, night), nightSeed(ms), night * 0.9], puddle: puddleGive(sky ? W.puddle ?? 0 : 0, MapRenderer.water, tint), rain: sky && W.rain > 0.02 ? W.rain * rainSwell(mapName, ms) : 0, // rain：R4 陣雨，該級 ±25%，rampRain 慢慢走過去
      slant: sky && !env.indoor ? sideOf(sunL) : 0, // 角色受光：太陽斜多少（正午從頭頂來，沒有側光；室內沒有太陽）
      own: (env?.indoor ? 0.08 : 0.6 * (sky ? lum(T.sun) * W.sunDim : 1)) ** 2, // 太陽月亮多強（亮邊和燈火比），和人形影挑光源同一把尺（odin-actor-shadow.mjs update）
      rim: sky ? Math.max(W.sunDim, 0.85 * T.night, 0.9 * (1 - lum(T.sun))) : 1 }; // 夜裡、晨昏的邊緣光（月光／斜陽）不減：角色對背景的對比不比正午低（使用者 12/08）
    Object.assign(slow, lit.step(GFX.lampGain, sunVector)); } // 光影包開著：太陽、天空換成這一刻自己的
  function lightUniforms(p, fresh) {
    put(p, 'uG211Cloud', gl.uniform4f, state.cloud ? cloudAmount : 0, GFX.cloudScale, cloudOffset[0], cloudOffset[1]); lit.ground(p);
    if (!fresh) return;
    put(p, 'uG211On', gl.uniform1f, state.bake || state.cloud ? 1 : 0); put(p, 'uG211HasBake', gl.uniform1f, slow.has ? 1 : 0); put(p, 'uG211Rect', gl.uniform4f, ...(slow.has ? bake.entry.rect : [0, 0, 1, 1]));
    put(p, 'uG211Comp', gl.uniform1f, state.cloud ? 1 / (1 - 0.6 * (1 - 1 / comp)) : 1); put(p, 'uG211Sun', gl.uniform3f, ...slow.sun); put(p, 'uG211Sky', gl.uniform3f, ...slow.sky);
    put(p, 'uG211TintD', gl.uniform3f, ...slow.tint); put(p, 'uG211Bake', gl.uniform1i, 3); put(p, 'uG211Noise', gl.uniform1i, 4);
  }
  // 單元 3／4：每幀重綁。擋風玻璃（odin-glass.mjs）也用這兩格、畫完解綁；以前「沒換圖就不重綁」，玻璃一開地面的烘焙光、樹影、雲影就全沒了（12/22）。
  const bindLight = () => {
    gl.activeTexture(gl.TEXTURE3); gl.bindTexture(gl.TEXTURE_2D, bake?.texture ?? null); gl.activeTexture(gl.TEXTURE4); gl.bindTexture(gl.TEXTURE_2D, noise); gl.activeTexture(gl.TEXTURE0); lit.bind();
  };
  let sunL = null; // 這一刻太陽（夜裡＝月亮，同一個方向反過來）的方向：新影子、邊緣光用
  const tintD = c => c.map(x => x - 1);
  function step(modelView, projection, L, fog, opaque) {
    const t = now(), m = gfxMode(enabled()), on = m !== 'off';
    if (m !== mode) { mode = m; if (m === 'save') level = LEVEL.LEGACY_SHADOW; else if (m === 'std') level = startLevel(); } // 切設定立即生效
    frame++; post.register();
    if (stateOf !== (on ? level : 0)) { stateOf = on ? level : 0; state = parts(on, level); }
    const legacyNow = toLegacy();
    if (legacyNow && bake?.texture) { gl.deleteTexture(bake.texture); lit.free(); bake = null; void oldLight.restore(); } // 退回原廠：放掉烘焙貼圖（約 21 MB 含 mipmap）
    if (wasLegacy && !legacyNow && !bake && mapName) void loadBake(mapName); // 從關切回來：補載
    wasLegacy = legacyNow; if (lit.now && !gaveUp && !balance.pinned && lit.look.on && balance.level >= 4) retreat();
    light = L;
    refreshEnv(t);
    const dt = prevT ? Math.min(0.25, (t - prevT) / 1000) : 0; prevT = t;
    const sky = state.sky && env;
    windNow = sky ? gust(forcedWind ?? water?.now?.wind?.(env.weather.wind) ?? env.weather.wind, t / 1000) : 0;
    if (!vtx && modelsData) buildVtx();
    if (slow?.env !== env || slow.state !== state || slow.bake !== bake || slow.vtx !== vtx || slow.voids !== voids || slow.x !== L[0] || slow.y !== L[1] || slow.z !== L[2]) relight(L);
    const cloudWas = cloudMs; cloudMs = forcedTime ?? cloudTick(globalThis.document?.timeline?.currentTime ?? t, clockMs(), Date.now()); const r = riding() && cloudRide(mapName, cloudMs, forcedWeather); // 雲影和天上的雲同一個風向、同一個速度（odin-clouds.mjs）。表是「位置＋位移」讀的，要往風的方向走就得減
    if (r) { const v = r.pace * GFX.cloudScale * Math.min(0.25, Math.max(0, cloudMs - (cloudWas ?? cloudMs)) / 1000); cloudPos = [(cloudPos[0] - r.dir[0] * v) % 1, (cloudPos[1] - r.dir[1] * v) % 1]; cloudOffset = cloudPos; }
    else if (sky) { const v = (1.5 + 5 * windNow) * GFX.cloudScale; cloudPos = [(cloudPos[0] + env.weather.windDir[0] * v * dt) % 1, (cloudPos[1] + env.weather.windDir[1] * v * dt) % 1]; cloudOffset = cloudPos; } // 雲影跟風向走
    else cloudOffset = [GFX.wind[0] * t / 1000 % 1, GFX.wind[1] * t / 1000 % 1];
    applyFog(fog, modelView);
    if (glowed) lightsSeen = []; collectLights(t, modelView, projection);
    glowed = lit.look.skill && state.light && actor.flares > 0 && lit.now !== null; if (glowed) { const g = actor.glows(LOOK.skill.radius, LOOK.skill.day + (LOOK.skill.night - LOOK.skill.day) * (sky ? env.tod.night : 1), sky ? env.tod.tint : [1, 1, 1]); glowsNow = [...g, ...lightsNow]; lightsSeen = [...g, ...lightsSeen].slice(0, MAX_LIGHTS); packLamps(lightsSeen, lp, lc); } // 城鎮質感：技能的光照到地面與房屋
    const { shows } = balance, strike = shows.includes('strike'); actor.step(dt, strike, !strike && !shows.includes('crowd') && (balance.pinned || balance.level < 1)); air.tod = sky ? env.tod : null;
    // 角色受光：主角一直留著（斷界期間跟著淡回原樣）；怪與其他玩家在怪群、斷界、省電、平衡器收到 1 級以上時淡掉
    relief?.step(dt, on && state.sky, state.light && !strike && !shows.includes('crowd') && (balance.pinned || balance.level < 1));
    // 腳底接地：人形影（odin-actor-shadow.mjs）被畫質平衡器收掉幾成，原廠圓影就補幾成。以前收掉後腳下什麼都沒有，人浮在地上
    const feet = !actor.on.feet ? 0 : !state.newShadow ? 1 : shadowTaken ? 1 - amount('shadow') : 0;
    Entity.prototype.hideShadow = state.newShadow ? !(feet > 0) : shadowWas; // 原廠開關（Entity.js:654 預設 false）
    const prev = glState.program, grade = state.grade ? GFX.grade : 0, far = farInto(modelView), into = p => { if (p.g211Into === far) return; p.g211Into = far; put(p, 'uG211Haze', gl.uniform4f, ...far); }; // 遠處融進背後的天空
    if (programs.ground) {
      const p = floorP = Ground.g8lUse?.(gl, MAP.plain && opaque && !deep) ?? programs.ground, fresh = due(p); gl.useProgram(p); lightUniforms(p, fresh); pointUniforms(p);
      if (fresh) { put(p, 'uG211Grade', gl.uniform1f, grade); put(p, 'uG211Wet', gl.uniform1f, sky ? env.weather.wet : 0); put(p, 'uG211Gray', gl.uniform1f, slow.gray); put(p, 'uG211Pud', gl.uniform4f, ...slow.puddle); gl.uniform4fv(uni(p, 'uG211Blank'), voids); } // R10：雨夜地面一樣濕（不再夜裡打折）
      put(p, 'uG211Air', gl.uniform1f, edged(fog) ? 1 : 0); const land = farShore(); if (fresh || p.g211Land !== land) { p.g211Land = land; put(p, 'uG211Edge', gl.uniform2f, ...farEdge()); put(p, 'uG211Level', gl.uniform1f, land.shore ? land.level ?? 0 : 0); gl.uniform4fv(uni(p, 'uG211Coast'), land.shore ?? NO_SHORE); } /* 地圖長寬、哪一段邊外是海：換圖才變 */ into(p); put(p, 'uG211Deep', gl.uniform1f, deep);
      const m = modelView, eye = i => -(m[i * 4] * m[12] + m[i * 4 + 1] * m[13] + m[i * 4 + 2] * m[14]); put(p, 'uG211Eye', gl.uniform3f, eye(0), eye(1), eye(2)); // 雨 R4 水窪 Fresnel：modelView 反推眼睛位置
    }
    for (const p of [programs.models, MAP.first && opaque && Models?.g8lPlain?.(gl)]) if (p) { // 沒洞的房子先畫時用不會丟點的那一份，參數兩份都要給
      const dir = sky ? env.weather.windDir : [1, 0]; gl.useProgram(p); pointUniforms(p); lit.models(p); into(p);
      put(p, 'uG211Cloud', gl.uniform4f, state.cloud ? cloudAmount : 0, GFX.cloudScale, cloudOffset[0], cloudOffset[1]);
      if (due(p)) {
        put(p, 'uG211Grade', gl.uniform1f, grade); put(p, 'uG211TintD', gl.uniform3f, ...(lit.now ? slow.tint : slow.tintM)); put(p, 'uG211Gray', gl.uniform1f, slow.gray); const wet = sky ? env.weather.wet : 0; if (wet !== (wetSent.get(p) ?? 0)) { wetSent.set(p, wet); put(p, 'uG211Wet', gl.uniform1f, wet); } /* 頂面濕多少：變了才送 */ put(p, 'uG211CloudComp', gl.uniform1f, state.cloud ? cloudLift(0.6 * cloudAmount, shade) : 1); put(p, 'uG211Noise', gl.uniform1i, 4);
        put(p, 'uG211Night', gl.uniform4f, ...slow.night); put(p, 'uG211VtxOn', gl.uniform1f, vtx && state.wind ? 1 : 0); put(p, 'uG211Vtx', gl.uniform1i, 8); put(p, 'uG211VtxW', gl.uniform1i, vtx?.width ?? GFX.vtxWidth); put(p, 'uG211Win', gl.uniform1i, 9);
      }
      if (lit.kind === 'town') gl.uniform2f(uni(p, 'uG211Far'), heroDepth(modelView, hero()?.position) + LOOK.depth.clear, 1 / LOOK.depth.blur);
      gl.uniform4f(uni(p, 'uG211Wind'), dir[0], dir[1], state.wind ? windNow : 0, (t / 1000) % 3600);
      if (p.g211Cling !== coat.cling && (coat.cling || p.g211Cling)) { p.g211Cling = coat.cling; put(p, 'uG211Cling', gl.uniform3f, ...(coat.cling ?? [0, 0, 0])); } if (vtx?.tex && p === programs.models) { gl.activeTexture(gl.TEXTURE8); gl.bindTexture(gl.TEXTURE_2D, lit.atlas ?? vtx.tex); gl.activeTexture(gl.TEXTURE9); gl.bindTexture(gl.TEXTURE_2D, vtx.win); gl.activeTexture(gl.TEXTURE0); }
    }
    if (programs.anim) { const p = programs.anim; gl.useProgram(p); into(p); if (due(p)) { put(p, 'uG211Grade', gl.uniform1f, grade); put(p, 'uG211TintD', gl.uniform3f, ...(lit.now ? slow.tint : slow.tintM)); put(p, 'uG211Gray', gl.uniform1f, slow.gray); } } lit.anim();
    if (programs.sprite) {
      const S = sunL, p = programs.sprite, m = modelView, v = [m[0] * S[0] + m[4] * S[1] + m[8] * S[2], m[1] * S[0] + m[5] * S[1] + m[9] * S[2]], n = Math.hypot(...v) || 1, k = slow.rim, lamps = state.light ? actor.lights(lightsNow) : [];
      const soak = touch?.wear() ?? null, wet = soak?.[0] ?? 0, rx = v[0] / n * (1 - 0.8 * wet), ry = v[1] / n * (1 - 0.8 * wet) + 0.8 * wet, rn = Math.hypot(rx, ry) || 1; // 淋濕：亮邊轉到上緣、偏冷白（雨打在頭肩上反光）
      gl.useProgram(p); put(p, 'uG211Rim', gl.uniform4f, rx / rn, ry / rn, state.light ? GFX.rim * (k + 0.5 * wet) : 0, state.light ? GFX.side * k : 0); if (soak && (p.g211Wear !== soak.join())) { p.g211Wear = soak.join(); gl.uniform4f(uni(p, 'uG211Wear'), soak[0], soak[1], 0, 0); } coat.paint?.(p, uni); put(p, 'uG211Look', gl.uniform4f, actor.on.tone && state.sky ? actor.quiet : 0, feet, actor.quiet, slow.own);
      if (relief) { const z = m[2] * S[0] + m[6] * S[1] + m[10] * S[2], q = Math.hypot(...v, z) || 1; put(p, 'uG211Sun', gl.uniform4f, v[0] / q, v[1] / q, z / q, k * Math.sqrt(slow.own) * slow.slant); put(p, 'uG211Lit', gl.uniform4f, ...relief.k.map(x => x * actor.quiet), actor.flares); }
      packLamps(lamps, rp, rc); pointUniforms(p, lamps.length, rp, rc); // 角色用完整那份：腳在畫面外、身體在畫面裡的也要算到
      if (due(p)) { put(p, 'uG211Grade', gl.uniform1f, grade); put(p, 'uG211TintD', gl.uniform3f, ...(sky ? tintD(env.tod.sprite) : [0, 0, 0])); put(p, 'uG211Gray', gl.uniform1f, slow.gray * 0.5); put(p, 'uG211RimColor', gl.uniform3f, ...(sky ? env.tod.rim : GFX.rimColor)); put(p, 'uG211RimLamp', gl.uniform4f, GFX.rim, GFX.side, state.sky ? 1 : 0, 0); relief?.bind(p, uni); } // 畫面增強關＝原廠的硬邊圓影，只是不被地面切掉
    }
    water?.now?.step?.({ modelView, projection, fog, env, state, level, t, wind: windNow, programs, lamps: moving() });
    gl.useProgram(prev);
  }
  let meshCache = new WeakMap(); // 實體 → 上次的影子網格（換圖清掉：地面高度不同）
  const coat = { paint: null, lamp: null, leaves: null, held: null, wanted: coatWanted, floor: null, blow: 0, cling: null, lift: null, deep: 0, dusted: false, size: 1, step: 1, wind: [0, 0] }; // 身上積雪、濕、落塵（odin-gfx-bodysnow.mjs）；lamp：天上多一盞很遠的燈（火流星），地面、角色、人影一起認它；leaves：頂點還在手上的那一刻交出去找樹（日食的光斑）：全服氣象事件載入時才接上
  let shadowTaken = false; // F-1：人形影子（odin-actor-shadow.mjs）接手時，這裡的拉長影子不畫；總開關關著就永遠是 false
  function drawShadows(modelView, projection, L) {
    if (!state.newShadow || shadowTaken) return;
    const ref = hero()?.boundingRect, refH = ref && ref.y2 - ref.y1 > 4 ? ref.y2 - ref.y1 : 0;
    let n = 0, at = 0, fresh = 0;
    const corner = (i, j, fx, fz) => -Altitude.getCellHeight(i - 0.5 + fx * 0.9999, j - 0.5 + fz * 0.9999); // 這一格自己的角（Altitude.js:125 雙線性，角上＝_cells 原值）
    EntityManager.forEach(e => {
      if (n >= GFX.maxShadows || at + 36 > verts.length) return false;
      if (!castsShadow(e)) return;
      const r = e.boundingRect, h = r ? r.y2 - r.y1 : 0;
      const { dir, len, width } = shadowShape(L, refH && h > 0 ? h / refH : 1);
      const cx = e.position[0] + 0.5, cz = e.position[1] + 0.5, c = meshCache.get(e), a = lightsNow.length ? shadowAlpha(lightsNow, cx, -Altitude.getCellHeight(e.position[0], e.position[1]) - 1, cz) : GFX.shadow; // 沒有點光源（白天）＝不讀地面 // 站著不動的 NPC＋太陽每秒才換一次 → 上一幀的網格直接用（R7 世界樹 4 倍降速：每幀重算 1.0 ms）
      if (c && c.cx === cx && c.cz === cz && c.d0 === dir[0] && c.d1 === dir[1] && c.len === len && c.width === width) {
        if (at + c.data.length > verts.length) return false;
        if (c.data[5] !== Math.fround(a)) for (let k = 5; k < c.data.length; k += 6) c.data[k] = a; // 只有濃度變（火把、夜燈靠近）：改那一欄，不重算網格
        verts.set(c.data, at); at += c.data.length; n++; return;
      }
      if (!c && ++fresh > GFX.shadowFirst) return; // r5：第一次出現的分幀建（這幀先不畫它的影子）
      const from = at; at = shadowMesh(verts, at, cx, cz, dir, len, width, a, corner);
      meshCache.set(e, { cx, cz, d0: dir[0], d1: dir[1], len, width, data: verts.slice(from, at) });
      n++;
    });
    n = at / 36; // 以下用格子數（每格 6 頂點）
    if (!n) return;
    const blend = gl.isEnabled(gl.BLEND), mask = glState.depthMask, func = [...glState.blend];
    gl.useProgram(shadowP);
    gl.uniformMatrix4fv(uni(shadowP, 'uModelViewMat'), false, modelView); gl.uniformMatrix4fv(uni(shadowP, 'uProjectionMat'), false, projection);
    gl.uniform1f(uni(shadowP, 'uCameraLatitude'), Camera ? Camera.getLatitude() : 60); // MagicTarget.js:117 同一個值
    lightUniforms(shadowP, due(shadowP)); bindLight();
    gl.bindVertexArray(shadowVao); gl.bindBuffer(gl.ARRAY_BUFFER, shadowBuf); gl.bufferSubData(gl.ARRAY_BUFFER, 0, verts, 0, at);
    gl.enable(gl.BLEND); gl.blendFuncSeparate(gl.ZERO, gl.ONE_MINUS_SRC_ALPHA, gl.ZERO, gl.ONE); gl.depthMask(false);
    gl.drawArrays(gl.TRIANGLES, 0, n * 6);
    gl.bindVertexArray(null); gl.bindBuffer(gl.ARRAY_BUFFER, null);
    gl.blendFuncSeparate(...func); gl.depthMask(mask); if (!blend) gl.disable(gl.BLEND);
  }
  const render = Ground.render;
  let viewNow = null, projNow = null;
  Ground.render = function (g, modelView, projection, normalMat, fog, mapLight) {
    const L = mapLight.direction, opaque = airOn || (MAP.top && Ground.g8lClear?.(g, modelView, projection) === true); // opaque：地面不用混色（odin-map-chunks.mjs groundPass）； MapRenderer.js:489-503（指向太陽，上方是 -y）
    step(modelView, projection, L, fog, opaque); viewNow = modelView; projNow = projection;
    if (programs.ground) bindLight(); if (lit.now) lit.shade(modelView, projection, normalMat, fog, mapLight); // 太陽走了或鏡頭走遠才重畫影子圖
    const draw = () => render.apply(this, arguments), r = programs.ground ? groundPass(g, opaque, draw, { Ground, Models }, arguments) : draw(); if (newTex) seams.draw(modelView, projection, state.light ? amount('seam') : 0, Ground.g8lAtlas?.tex); // oxlint-disable-line prefer-rest-params -- forwards Legacy's call as is; kept so the minified bundle stays byte-identical
    drawShadows(modelView, projection, lit.now?.dir ?? sunL ?? L); // R6：影子跟著這一刻的太陽（方向、長度）；光影包開著＝和房屋的影子同一個方向
    coat.floor?.(modelView, projection); // 事件的薄雪、沙幕：鋪在地上，腳印壓在它上面
    if (touch && state.sky && !env?.indoor) touch.ground(modelView, projection, lit.now?.dir ?? sunL ?? L, fog); // 沙地、雪地的腳印（12/24）
    return r;
  };
  // 5) C 技能光：原廠後製模組（odin-dof.mjs 同一套接法）
  const post = installLightPass({ gl, glState, WebGL, PostProcess, EffectManager, SpriteRenderer, soft: look.skill ? { on: () => Boolean(lit.look.skill && lit.now), gain: { spill: GFX.spill * LOOK.skill.spill, glow: GFX.glow } } : null, gain: GFX, amount: () => amount('glow'), active: () => state.light && now() - lastEffect < GFX.holdMs && !standDown() });
  // R6) 天氣粒子：特效層之後（包在技能光那層外面，雨絲不會被當成技能的自發光）
  const particleP = WebGL.createShaderProgram.call(WebGL, gl, PARTICLE_VS, PARTICLE_FS), particleVao = gl.createVertexArray();
  function particleList() {
    if (!state.sky || !env || env.indoor) return []; // 12/16：沙塵是天氣，省電（第 3 級）照下（舊：跟 wind 在第 3 級就停）
    const w = env.weather, P = GFX.particles, out = [];
    const _vendor = vendorWeather(); // R7（B3）：伺服器送了原廠 EF_RAIN／EF_SNOW（地圖旗標）時照原廠 RainWeather／SnowWeather 畫，我們不疊雨雪粒子
    if (w.sand > 0.02) out.push([PARTICLE.sand, P.sand * w.sand, w.sand]);
    return out.filter(([, n]) => n >= 1);
  }
  const rainList = () => { const p = rainPlan(); return p ? [[PARTICLE.rain, rainDrops(p.tier, p.target)]] : []; }; // 診斷：我們這一刻要畫的雨（滴數）
  function drawParticles() {
    const list = particleList();
    if (!list.length || !viewNow) return;
    const m = viewNow, d = env.weather.windDir, wx = (m[0] * d[0] + m[8] * d[1]) * windNow;
    const blend = gl.isEnabled(gl.BLEND), depth = gl.isEnabled(gl.DEPTH_TEST), func = [...glState.blend], prog = glState.program, mask = glState.depthMask;
    gl.useProgram(particleP); gl.bindVertexArray(particleVao); gl.disable(gl.DEPTH_TEST); gl.depthMask(false); gl.enable(gl.BLEND); gl.blendFuncSeparate(gl.ONE, gl.ONE_MINUS_SRC_ALPHA, gl.ZERO, gl.ONE);
    for (const [kind, n, a] of list) { gl.uniform4f(uni(particleP, 'uG211P'), (now() / 1000) % 3600, kind, gl.canvas.width / Math.max(1, gl.canvas.height), wx); gl.uniform1f(uni(particleP, 'uG211A'), a); gl.uniform3f(uni(particleP, 'uG211PTint'), ...(state.sky ? env.tod.tint : [1, 1, 1])); gl.drawArrays(gl.TRIANGLES, 0, Math.round(n) * 6); }
    gl.bindVertexArray(null); gl.blendFuncSeparate(...func); gl.depthMask(mask); if (!blend) gl.disable(gl.BLEND); if (depth) gl.enable(gl.DEPTH_TEST); gl.useProgram(prog);
  }
  // 雨 R2（g211-gfx-rain）：我們自己的 GPU 雨（odin-gfx-rain.mjs，取代 260 條螢幕空間雨絲）。伺服器送了原廠 EF_RAIN（RainWeather 在跑）照原廠畫、我們不疊，
  // 和雪同一條（R7 B3）；第 4 級（全部還給原廠）不畫。雨量、陣風、時段色、地面濕都跟畫面增強同一份環境。
  const rain = installRain({ gl, glState, WebGL, Altitude, noise, now, needed: () => canRain(mapName) || (Boolean(touch) && climateOf(mapName) !== 'indoor'), water: () => MapRenderer.water }), rainAudio = createRainAudio({ sound, AudioCtx });
  const thunder = installThunder({ gl, glState, WebGL, Altitude, EffectManager, now }); // R3 打雷閃電（照原廠 RainWeather，odin-gfx-thunder.mjs）
  const smoke = installSmoke({ ThreeDEffect, sprite: smokeSprite, look: () => (state.sky && env && !env.indoor ? smokeLook(rain.amount(), env.tod.night) : null) }); // R4 雨天煙囪煙（原廠 EF_SMOKE 外包層）
  function rainPlan() {
    if (!state.sky || !env || !(env.weather.rain > 0.02) || vendorWeather() || !slow) return null; // 室內的天氣固定晴（odin-gfx-sky environment）
    const tier = rainTier(level, GraphicsSettings.performanceMode);
    return tier < 0 ? null : { tier, base: env.weather.rain, target: slow.rain };
  }
  let rainAt = null;
  function drawRain(tick) {
    const plan = rainPlan(), me = hero(), t = now(), dt = rainAt === null ? 0 : (t - rainAt) / 1000; rainAt = t;
    const burst = plan ? gustBurst(t / 1000) : 0, w = windNow * RAIN.windCells * (1 + 1.3 * burst), d = env?.weather.windDir ?? [1, 0];
    rain.frame(plan && { ...plan, burst, share: amount('rain'), view: viewNow, proj: projNow, center: me ? [me.position[0] + 0.5, me.position[1] + 0.5] : null, wind: [d[0] * w, d[1] * w],
      tint: state.sky ? env.tod.tint : [1, 1, 1], puddle: env.weather.puddle ?? 0, lat: Camera ? Camera.getLatitude() : 60, zoom: Camera ? Camera.zoom : 125 }); // 實體座標 +0.5＝世界座標（同影子 cx）
    rainAudio.update(plan ? rain.amount() : 0, dt);
    const bolt = thunder.frame({ tier: plan && plan.base >= RAIN.thunderMin && !env.ownThunder ? plan.tier : -1, hero: me ? me.position : null, view: viewNow, proj: projNow, tick }); // R4：毛毛雨不打雷
    if (bolt.strike) rainAudio.thunder(bolt.strike.dist);
  }
  // 天氣補齊（g211-gfx-weather）：雪、櫻花、落葉、貼地霧團、煙火走 GPU（odin-gfx-weather.mjs，取代上面螢幕空間的雪）；空拍機的天空跟台北時刻與天氣。
  // 原廠在跑同一種（Legacy 地圖表／伺服器送的 SnowWeather、SakuraWeatherEffect、CloudWeatherEffect、PokJukWeatherEffect）就照原廠畫、我們不疊（同雨 R7 B3）。
  // F-1（odin-actor-shadow.mjs）：這一刻照在角色身上的光；uniforms(p)＝和地面同一組光照值（太陽、天空、烘焙、雲、點光源）
  const shadowLight = { get flat() { return Boolean(water?.now?.flat); }, take(on) { shadowTaken = on; }, get on() { return state.newShadow; }, get sun() { return lit.now?.dir ?? sunL ?? light; }, get lamps() { return lightsNow; }, get env() { return state.sky ? env : null; },
    uniforms(p) { lightUniforms(p, due(p)); bindLight(); pointUniforms(p); } };
  const weather = installWeather({ gl, glState, WebGL, Altitude, noise, now, light: shadowLight }), SMOG_MIST_ALPHA = 0.78;
  let vendorFx = () => ({}), forcedShow = null, forcedPerf = 0, show = null, showAt = -Infinity, lookAt = -Infinity;
  const groundInit = Ground.init;
  Ground.init = function (...args) { const r = groundInit.apply(this, args); weather.onMap(); show = null; showAt = -Infinity; return r; };
  let projW = null; const groundRender = Ground.render;
  Ground.render = function (...args) { projW = args[2]; return groundRender.apply(this, args); }; // 這一幀的投影（同 viewNow 取法）
  function weatherPlan() {
    if (!state.sky || !env || env.indoor) return null;
    const tier = weatherTier(level, GraphicsSettings.performanceMode), v = vendorFx() ?? {}, w = env.weather;
    const ms = clockMs();
    if (ms - showAt >= 1000 || (show && ms >= show.show.end)) { showAt = ms; const s = forcedShow && forcedShow.start + now() - forcedPerf < forcedShow.end ? forcedShow : fireworksAt(mapName, ms); show = s ? (show?.show === s ? show : { show: s, bursts: fireworkBursts(s) }) : null; } // 每秒查一次這張圖有沒有在放
    const vendor = vendorWeather();
    const hideFoliage = vendor || v.sakura || w.rain > 0.02 || WEATHER[w.kind].rain > 0;
    // 場景標記沿用 R6；比照 Legacy SakuraWeatherEffect.js:280-394，用同一個世界座標批次，不疊加排程花葉。
    const ambient = (w.kind === 'clear' || w.kind === 'cloudy') && !w.petal && !w.leaf ? scene?.particle : null;
    return { tier, target: { snow: vendor || v.snow ? 0 : w.snow, petal: hideFoliage ? 0 : w.petal + (ambient === 'petal' ? 0.18 : 0), leaf: hideFoliage ? 0 : w.leaf + (ambient === 'leaf' && leavesNow(mapName, w.segment) ? 0.18 : 0), mist: v.cloud ? 0 : w.mist },
      fireworks: show && !v.pokjuk ? { ...show, nowMs: show.show === forcedShow ? forcedShow.start + now() - forcedPerf : ms } : null }; // 強制放的那一場照真的時間走（forceTime 固定時刻時也會炸開）
  }
  function drawWeather() {
    const plan = weatherPlan(), me = hero(), d = env?.weather.windDir ?? [1, 0], wv = windNow * 3, sm = env?.weather.smog ?? 0;
    const mist = [0.84 + (0.47 - 0.84) * sm, 0.86 + (0.43 - 0.86) * sm, 0.9 + (0.39 - 0.9) * sm, 0.3 + (SMOG_MIST_ALPHA - 0.3) * sm]; // 工業霧霧團＝原廠 cloud3 顏色與不透明度（CloudWeatherEffect.js:28 PROFILE 233 [0.47, 0.43, 0.39, 0.78]；R2：0.42 看不出來）
    weather.frame(plan && { ...plan, view: viewNow, proj: projW, center: me?.position ? [me.position[0] + 0.5, me.position[1] + 0.5] : null, wind: [d[0] * wv, d[1] * wv], tint: env.tod.tint, mist, ...env.art && { ...env.art, water: MapRenderer.water?.vertCount > 0 ? -MapRenderer.water.level : undefined } });
    const t = now();
    if (t - lookAt >= 1000) { lookAt = t; setSkyLook(state.sky && env ? skyLookOf(env, sunL ?? [0.55, -0.42, 0.62], { map: mapName, cave: skyCaveOf(mapName), night: nightOf(clockMs()) }) : null); } // 天空每秒換一次（時段、雲量）
  }
  // 雨、沙、雪碰得到人（odin-gfx-touch.mjs；?touch=old 不裝）：角色、雨、沙之後畫一次，沒有東西就不畫
  const poolAt = (x, z) => puddleAt(x, z, env?.weather.puddle ?? 0, sampleRepeat(pudT, 256, x * RAIN.puddleScale, z * RAIN.puddleScale), (i, j) => Altitude.getCellHeight(i, j), puddleShore(MapRenderer.water)); // 這一點的水窪多深 0～1
  touch = touching && Client ? installTouch({ gl, glState, WebGL, EntityManager, EffectManager, Client, Camera, hero, noise, now, field: coat, height: (x, z) => Altitude.getCellHeight(x - 0.5, z - 0.5) + (coat.lift?.(x, z) ?? 0), surface: rain.surface, light: (x, up, z) => (lightsNow.length ? lightAt(lightsNow, x, -up, z) : 0), wade: (x, z) => wading(Altitude, MapRenderer.water, x, z), pool: poolAt }) : null;
  if (touch) { const prepare = PostProcess.prepare; PostProcess.prepare = function (...args) { touch.bake(); return prepare.apply(this, args); }; } // 清畫面之前：新打出來的坑先印好（同角色影子的遮罩那個時機）
  function drawTouch(tick) {
    if (!touch || !state.sky || !env || env.indoor || !viewNow || level >= LEVEL.LEGACY) return; const S = lit.now?.dir ?? sunL ?? [0, -1, 0], m = viewNow, x = m[0] * S[0] + m[4] * S[1] + m[8] * S[2], y = m[1] * S[0] + m[5] * S[1] + m[9] * S[2], n = Math.hypot(x, y) || 1, w = env.weather, s = now() / 1000, breeze = gustBurst(s / 1.8) * (0.7 + 0.3 * Math.sin(s * 0.071)), v = windNow * 4.2 + 3.2 * breeze; // breeze：約 18 秒來一陣、一陣 4～7 秒（和雨的陣風同一支），有大有小，中間停住
    touch.frame({ tick, view: viewNow, proj: projNow, rain: rain.amount(), wet: w.wet, sand: w.sand, wind: [w.windDir[0] * v, w.windDir[1] * v], gust: Math.min(1, Math.max(0, windNow)) + (coat.blow ?? 0), tint: env.tod.tint, sun: [x / n, y / n], share: amount('touch'), zoom: Camera?.zoom ?? 125 });
  }
  const weatherList = () => { const p = weatherPlan(); return p ? [['snow', PARTICLE.snow], ['petal', PARTICLE.petal], ['leaf', PARTICLE.leaf]].filter(([k]) => p.target[k] > 0.02).map(([k, id]) => [id, p.target[k] * 100]) : []; }; // 診斷：我們這一刻要畫的雪／花／葉
  const fxWeather = EffectManager.render;
  EffectManager.render = function (...args) { const r = fxWeather.apply(this, args); if (!args[5]) drawWeather(); return r; }; // 角色之後那一次（args[5]＝beforeEntities）
  const fxOuter = EffectManager.render;
  EffectManager.render = function (...args) { const r = fxOuter.apply(this, args); if (!args[5]) { actor.tick(args[4]); drawRain(args[4]); drawParticles(); drawTouch(args[4]); } return r; }; // args[4]＝tick、args[5]＝beforeEntities（EffectManager.js:484）
  return {
    coat, poolAt, foliage: weather.foliage, waterUp: () => (MapRenderer.water?.vertCount > 0 ? -MapRenderer.water.level : -Infinity), actor: actor.on, touch: touch?.on ?? null, relief, seams, rain: Object.assign(rain, { kit: { gl, glState, WebGL, noise } }), /* rain：測試頁換一種雨來量（phone-lab.mjs rainAs） */ light: post.mode, level: () => level, lamps: () => lightsNow.slice(lampFrom), layered: () => post.layered(), baking: () => baking > 0 || Boolean(water?.now?.busy?.()), lighting: () => baking > 0, /* 光影還在載：河湖池拍岸上的倒影要等它（odin-fresh.mjs） */ prefetchBake,
    shadowLight,
    contextRestored() { slow = null; wetSent = new WeakMap(); weather.foliage.lost(); thunder.contextRestored(); touch?.contextRestored(); glState.reread(); seams.again(); relief?.contextRestored(); if (lit.lost()) { bake = null; void loadBake(mapName); } water?.lost(); }, // G8L-211 resume-freeze（odin-rbl-context.mjs）：重放的新程式沒有我們送過的 uniform 值（取樣單元等），全部重送
    diagnostics: () => ({ on: state.bake, level, air: airOn, deep, parts: { ...state }, map: mapName, bake: bake ? { gain: bake.entry.gain, res: bake.entry.res, ...lit.diagnostics() } : null, programs: Object.keys(programs), light: post.diagnostics(), effectAgeMs: Math.round(Math.min(now() - lastEffect, 1e9)), standDown: Boolean(standDown()), frame,
      env: env ? { ms: clockMs(), server: serverNow() !== null, climate: env.climate, elev: +env.sun.elev.toFixed(1), az: +env.sun.az.toFixed(1), night: +env.tod.night.toFixed(2), weather: env.weather.kind, wet: +env.weather.wet.toFixed(2), fog: +env.weather.fog.toFixed(2), wind: +windNow.toFixed(2) } : null,
      bakeError, heroRect: hero()?.boundingRect ? { ...hero().boundingRect } : null, lights: lightsNow.length, lightsSeen: lightsSeen.length, lightList: lightsNow.map(l => l.map(v => Math.round(v * 100) / 100)), sceneLights: scene?.lights?.length ?? 0, relief: relief?.diagnostics() ?? null, water: water?.now?.diagnostics?.() ?? null, vtx: vtx ? { ms: vtx.ms, verts: vtx.verts, windows: vtx.windows } : null, particles: [...particleList(), ...rainList(), ...weatherList()].map(([k, n]) => [k, Math.round(n)]), rain: rain.diagnostics(), thunder: thunder.diagnostics(), touch: touch?.diagnostics() ?? null, smoke: smoke.diagnostics(), puddle: env ? +(env.weather.puddle ?? 0).toFixed(3) : 0, weather: { ...weather.diagnostics(), show: show ? { start: show.show.start, end: show.show.end, bursts: show.bursts.length } : null } }),
    map: MAP, forceLevel(n) { level = n; }, // map：地圖三刀的開關（odin-map-chunks.mjs MAP），執行中可改； 診斷／驗收用；從第 4 級拉回來時下一幀補載烘焙圖（step）
    thunderSound: dist => rainAudio.thunder(dist), // 「雷暴」事件的遠處落雷（odin-gfx-bolt.mjs）用同一套雷聲
    forceThunder() { thunder.force(); }, // 驗收影片用：下一幀就打雷（之後照原廠 6～25 秒）
    forceWind(v) { forcedWind = Number.isFinite(v) ? v : null; }, // 驗收影片用：固定底風（0 無風～1 強風，陣風照算）
    clock: clockMs, // odin-weather-stage.mjs：和天氣同一個時刻
    forceTime(ms) { forcedTime = Number.isFinite(ms) ? ms : null; envAt = -Infinity; }, // 截圖／驗收用：固定某個時刻（null 回到伺服器時刻）
    forceWeather(kind) { forcedWeather = WEATHER[kind] ? kind : null; envAt = -Infinity; },
    forceFireworks(sec) { const ms = clockMs(); forcedShow = Number(sec) > 0 ? { map: mapName, slot: -1 - Math.floor(ms / 1000), start: ms, end: ms + Number(sec) * 1000 } : null; forcedPerf = now(); showAt = -Infinity; }, // 驗收影片用：現在就放一場（sec 秒）
    useVendorFx(fn) { vendorFx = typeof fn === 'function' ? fn : () => ({}); }, // odin-gfx-stage：原廠雪／櫻花落葉／雲霧／煙火在跑嗎
  };
}

