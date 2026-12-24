// G8L-211 畫面增強（設定「畫面增強」，預設開；g211-gfx-style R3 推薦組合 A＋C＋D 上線版，R4）。Legacy 原檔不改，全部掛在 Legacy 自己的入口： A 離線重烘光照：地面著色器原本乘 lightmap.a，換成離線烘的「太陽可見度×太陽色＋天空可見度×天空色」（public/ro/client/gfx-bake/<地圖>.png，
//     scripts/bake-odin-gfx-light.mjs 產生，亮度倍率讓地面平均亮度等於原廠）。沒有烘焙檔的地圖照原廠光照圖。 D 雲影＋淡調色：雲的影子只遮太陽那一份光，地面、新影子、角色（Ground.getShadowFactor）同一片雲；調色在地面、模型、精靈的片段著色器尾端。
//   新影子：原廠腳下圓影用 Legacy 自己的開關 Entity.hideShadow 關掉（Entity/EntityRender.js:376），角色與怪物改畫沿太陽反方向拉長的影子。 C 會動的光：技能特效那一層的自發光擴散成光場，照亮地面與角色＋泛光（原廠後製模組格式，PostProcess.js:27）；角色迎光邊緣光與受光面（精靈著色器）。
// 注入入口：WebGL.createShaderProgram（Legacy 的 Models 也在這裡注入 OccluderFade，Map/Models.js:100）；每幀入口：Ground.render（MapRenderer.js:333， 地面是每幀第一個畫的東西）、EffectManager.render（:390、:403 前後各留一張 1/4 快照）。都是 Legacy 預設匯出物件上的屬性，包一層、原函式照呼叫。
// 降級照 odin-dof.mjs（DESIGN-CINEMA §6.2）：連續兩個 5 秒窗都超過 10% 的幀 >45 ms 就降一級（R1b）、不回升：1 全開 → 2 不開 C → 3 原廠影子＋不開 C＝省電（A、D、天氣留著）。 效能模式（GraphicsSettings.performanceMode，低階機）直接從第 3 級開始。閒置（4 秒內沒有新特效）C 的後製模組不啟用：場景照原廠直接畫到畫面上。
import { gfxMode } from './odin-dof.mjs';
import { installWeather, skyLookOf, weatherTier } from './odin-gfx-weather.mjs'; // 天氣補齊（g211-gfx-weather）：雪、櫻花、落葉、霧團、煙火、天空
import { MAP, groundPass, opaqueOnly, seesBall } from './odin-map-chunks.mjs';
import { fireworkBursts, fireworksAt } from './odin-gfx-sky.mjs';
import { airFog, airOn, deep, setSkyAir, setSkyLook } from './odin-sky.mjs';
import { BAKE_LIGHT, BAKE_MANIFEST, BLUR_FS, CLASS, EMIT_FS, MAX_LIGHTS, PARTICLE, PARTICLE_FS, PARTICLE_VS, QUAD_VS, SHADOW_FS, SHADOW_VS, SPILL_FS, bakeImageUrl, injectAnimated, injectGround, injectModels, injectModelsVs, injectSpriteBatch, voidCells } from './odin-gfx-glsl.mjs';
import { WEATHER, environment, gust, leavesNow, nightOf, nightSeed, skyCaveOf, rainSwell, sunVector, windowsLit } from './odin-gfx-sky.mjs';
import { gustBurst, installRain, rainDrops, rainTier, RAIN } from './odin-gfx-rain.mjs';
import { createRainAudio } from './odin-rain-audio.mjs';
import { installThunder } from './odin-gfx-thunder.mjs';
import { installSmoke, smokeLook } from './odin-gfx-smoke.mjs';
import { createActorLook, litAt } from './odin-gfx-actor.mjs'; import { wireWorld } from './odin-gfx-world.mjs'; // 人物融進場景（12/23）；世界光影包（樣品，內部開關預設關：lit.on＝false 時下面每一個 lit 都是空的）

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
  return Math.min(1, Math.max(env.tod.night, (1 - env.weather.sunDim) * 1.1 - 0.25));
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
export function pickLights({ hero, others = [], mapLights = [], torch = 0, night = 0, t = 0, max = MAX_LIGHTS, tint = [1, 1, 1], share = 1 }) { // share：畫質平衡器給幾成（odin-balance.mjs lamps）＝只留最近的幾盞；最後一盞跟著慢慢淡，快被別盞換掉的先淡到 0（走路時不會一盞亮一盞滅）
  const out = [], most = max * share, T = GFX.torch, col = T.color.map((c, i) => c / tint[i]);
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
// 只填有分類的貼圖那幾段，其他是 0（不擺、不發光＝原廠）。win＝窗戶表（每列 WIN_COLS 個矩形 u0,v0,u1,v1×255；R7 逐扇窗，manifest scene.windows）。
export const WIN_COLS = 6;
export function vertexTable(buffer, infos, scene, ground, width = GFX.vtxWidth) {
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
    const t = name(info.filename), c = cls.get(t);
    if (!c) return;
    const end = Math.min(n, info.vertOffset + info.vertCount), s = c === CLASS.BUILDING ? (slot.get(t) ?? 0) : c === CLASS.LAMP && glass.has(t) ? 1 : 0;
    for (let v = info.vertOffset; v < end; v++) {
      let h = s;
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
export function cloudTable(n = 256) {
  const h = n / 2, f = new Float32Array(h * h), axis = Array.from({ length: h }, (_, i) => (i + 0.5) * 2 * Math.PI / h);
  let s = 777, power = 0; const rand = () => { s = (s * 1103515245 + 12345) >>> 0; return (s >>> 8) / 16777216; };
  for (let w = 0; w < 60;) {
    const k = 2.2 * (18 / 2.2) ** (rand() ** 0.8), a = rand() * 2 * Math.PI, p = rand() * 2 * Math.PI, kx = Math.round(k * Math.cos(a)), ky = Math.round(k * Math.sin(a)), len = Math.hypot(kx, ky);
    if (len < 1.5) continue; // 橫跨整張的波：整張一半全陰，不要
    const amp = len ** -1.25, cx = axis.map(t => amp * Math.cos(kx * t + p)), sx = axis.map(t => amp * Math.sin(kx * t + p)), cy = axis.map(t => Math.cos(ky * t)), sy = axis.map(t => Math.sin(ky * t));
    for (let j = 0, at = 0; j < h; j++) { const c = cy[j], q = sy[j]; for (let i = 0; i < h; i++) f[at++] += cx[i] * c - sx[i] * q; }
    power += amp * amp / 2; w++;
  }
  const sd = Math.sqrt(power), small = Uint8Array.from(f, x => Math.round(255 * (0.72 * smooth(0.15, 0.67, x / sd) + 0.28 * smooth(0.55, 1.65, x / sd)))), d = new Uint8Array(n * n);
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
// 雨 R4 水窪的地面起伏（雜訊貼圖的 G 通道；R＝雲）：三層白雜訊疊起來（×1、×2、×4）是鐘形分佈、平滑起伏，水位門檻從高往低掃過去，
// 水窪就從零星小點慢慢長大連成片（雲那張表過了 smoothstep 是兩極分佈，門檻一動就整片出現）。換圖前在載入時算一次（256² 約 20 萬次取樣）。
export function puddleTable(base = noiseTable(), n = 256) {
  const d = new Uint8Array(n * n);
  for (let j = 0; j < n; j++) for (let i = 0; i < n; i++) {
    const u = (i + 0.5) / n, v = (j + 0.5) / n, f = (k, o) => sampleRepeat(base, n, u * k + o, v * k + o);
    d[j * n + i] = Math.round(Math.min(1, Math.max(0, (f(1, 0) * 0.55 + f(2, 0.37) * 0.3 + f(4, 0.11) * 0.15 - 0.2) / 0.7)) * 255);
  }
  return d;
}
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
  const low = {}, s = {}, reread = () => { Object.assign(s, read()); s.tex2d.set(s.unit, gl.getParameter(gl.TEXTURE_BINDING_2D) ?? null); };
  reread();
  Object.defineProperty(s, 'reread', { value: reread }); // 不可列舉：測試比對 s 的欄位不受影響
  tracked.set(gl, s);
  // 固定參數個數（Legacy 每幀呼叫上百次，不配置 rest 陣列）；屬性名寫死（P-GUARD 把 x[name](…) 當成動態呼叫）。往下呼叫的那一層放在 low：舞台的轉發殼（odin-rbl-context.mjs）boot 結束時換成原生方法、換新環境時換回殼（GL_LOW），熱路徑不多繞一層。
  const hook = gl[GL_LOW];
  const below = name => { const fn = gl[name]; if (typeof fn !== 'function') return false; low[name] = fn.bind(gl); hook?.(name, fn, f => { low[name] = f; }); return true; };
  const wrapGl = (name, fn) => { if (below(name)) gl[name] = fn; };
  for (const name of ['bindFramebuffer', 'useProgram', 'bindBuffer', 'viewport', 'blendFunc', 'blendFuncSeparate', 'depthMask']) below(name);
  gl.bindFramebuffer = (t, fb) => { if (t !== gl.READ_FRAMEBUFFER) s.fb = fb; if (t !== gl.DRAW_FRAMEBUFFER) s.readFb = fb; low.bindFramebuffer(t, fb); };
  gl.useProgram = p => { s.program = p; low.useProgram(p); };
  gl.bindBuffer = (t, b) => { if (t === gl.ARRAY_BUFFER) s.buffer = b; low.bindBuffer(t, b); };
  wrapGl('deleteBuffer', b => { if (b && s.buffer === b) s.buffer = null; low.deleteBuffer(b); }); // 刪掉正綁著的＝解除綁定，照著記（不然還原時會綁一個已經刪掉的）
  gl.viewport = (x, y, w, h) => { const v = s.viewport; v[0] = x; v[1] = y; v[2] = w; v[3] = h; low.viewport(x, y, w, h); };
  gl.blendFunc = (a, b) => { const v = s.blend; if (v[0] === a && v[1] === b && v[2] === a && v[3] === b) return; v[0] = v[2] = a; v[1] = v[3] = b; low.blendFunc(a, b); }; // 一樣就不送：30 隻怪時每格 44 個都是重送（g211-fps-main）
  gl.blendFuncSeparate = (a, b, c, d) => { const v = s.blend; v[0] = a; v[1] = b; v[2] = c; v[3] = d; low.blendFuncSeparate(a, b, c, d); };
  gl.depthMask = m => { s.depthMask = m; low.depthMask(m); };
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
    wrapGl('activeTexture', u => { s.unit = u; low.activeTexture(u); });
    wrapGl('bindTexture', (t, tex) => { if (t === gl.TEXTURE_2D) s.tex2d.set(s.unit, tex); low.bindTexture(t, tex); });
    wrapGl('bindSampler', (u, smp) => { if (u === 0) s.sampler0 = smp; low.bindSampler(u, smp); });
    wrapGl('bindVertexArray', v => { s.vao = v; low.bindVertexArray(v); });
    wrapGl('colorMask', (r, g, b, a) => { const v = s.mask; v[0] = r; v[1] = g; v[2] = b; v[3] = a; low.colorMask(r, g, b, a); });
    wrapGl('clearColor', (r, g, b, a) => { const v = s.clear; v[0] = r; v[1] = g; v[2] = b; v[3] = a; low.clearColor(r, g, b, a); });
    wrapGl('scissor', (x, y, w, h) => { const v = s.scissor; v[0] = x; v[1] = y; v[2] = w; v[3] = h; low.scissor(x, y, w, h); });
    wrapGl('deleteTexture', t => { if (t) for (const [u, x] of s.tex2d) if (x === t) s.tex2d.set(u, null); low.deleteTexture(t); });
    wrapGl('deleteFramebuffer', fb => { if (fb && s.fb === fb) s.fb = null; if (fb && s.readFb === fb) s.readFb = null; low.deleteFramebuffer(fb); });
    wrapGl('deleteVertexArray', v => { if (v && s.vao === v) s.vao = null; low.deleteVertexArray(v); });
  };
  if (full) s.extend();
  return s;
}

// Legacy pieces: { gl, WebGL, Ground, EffectManager, EntityManager, Entity, Altitude, PostProcess, GraphicsSettings, MapRenderer, sources: { groundVs, groundFs,
// modelsFs, spriteFs } }; enabled(): the setting; standDown(): a Legacy pass after ours is active (as odin-dof); hero(): Session.Entity; now(): ms clock.
// R6：Models（Legacy Map/Models.js，包 init 拿頂點）、sources.modelsVs、serverNow()＝伺服器時刻 ms（沒有就 null，先用 Date.now()）。
// 雨 R2：sound＝Legacy Preferences/Audio.js 的 Sound（雨聲音量、開關；沒給就不出聲）；AudioCtx＝Web Audio 建構子（不給用瀏覽器的）。
export function installGfx({ gl, WebGL, Ground, EffectManager, EntityManager, Entity, Altitude, PostProcess, GraphicsSettings, MapRenderer, Models = null, AnimatedModels = null, Camera = null, ThreeDEffect = null, Damage = null, smokeSprite = null, sources, packs,
  serverNow = () => null, vendorWeather = () => false, sound = null, AudioCtx, enabled = () => true, standDown = () => false, balance = { level: 0, shows: [], pinned: false }, hero = () => null, amount = () => 1, now = () => performance.now(), fetchJson = url => fetch(url).then(r => (r.ok ? r.json() : null)), fetchBlob = (url, init) => fetch(url, init).then(r => { if (!r.ok) throw new Error(`HTTP ${r.status}`); return r; }) }) {
  const programs = {}, loc = new Map(), table = cloudTable(), shade = 1 - cloudMean(table, 1), glState = trackGlState(gl);
  const uni = (p, name) => { let m = loc.get(p); if (!m) loc.set(p, m = new Map()); if (!m.has(name)) m.set(name, gl.getUniformLocation(p, name)); return m.get(name); };
  const put = (p, name, fn, ...v) => fn.call(gl, uni(p, name), ...v); // fn：gl.uniform1f 這類
  // 1) 著色器注入：Legacy 編譯這三支時換成注入版（第一次載圖前就要裝好：Ground／Models 只編一次）
  const create = WebGL.createShaderProgram, lit = wireWorld({ on: packs, gl, WebGL, glState, programs, put, uni, hero: () => hero(), Altitude, GraphicsSettings, EffectManager, Ground, Models, AnimatedModels, fetchBlob, frame: () => ({ state, env, bake, light, comp }) });
  WebGL.createShaderProgram = function (g, vs, fs, plain = false) { // plain：不會丟點的那一份（odin-map-chunks.mjs plainOf 掛在原本那支的 g8lPlain）
    let kind = null, v = vs, f = fs;
    if (vs === sources.groundVs && fs === sources.groundFs) { const x = injectGround(vs, fs); if (x) { kind = 'ground'; v = x.vs; f = x.fs; } }
    else if (fs === sources.modelsFs) { const x = injectModels(fs), y = vs === sources.modelsVs ? injectModelsVs(vs) : null; if (x && y) { kind = 'models'; f = x; v = y; } } // 兩支一起換（片段著色器要頂點著色器的分類）
    else if (sources.animFs && fs === sources.animFs) { const x = injectAnimated(fs); if (x) { kind = 'anim'; f = x; } } // R6 動畫模型：時段色
    else if (vs === sources.spriteVs && fs === sources.spriteFs) { const x = injectSpriteBatch(vs, fs); if (x) { kind = 'sprite'; v = x.vs; f = x.fs; } }
    let p; if (lit.on) [v, f] = lit.shaders(kind, v, f); if (plain) f = opaqueOnly(f) ?? '';
    try { p = create.call(this, g, v, f); } catch (error) { if (!kind || plain) throw error; kind = null; p = create.call(this, g, vs, fs); } // 注入版編不過：用原文
    if (kind && !plain) programs[kind] = p; if (lit.on) lit.compiled(p);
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
  let manifest = null, bake = null, mapName = '', scene = null, sceneSet = false, bakeError = null, baking = 0; // baking: loadBake runs under way (web-perf-bisect r9: the reveal waits, odin-rbl-stage settled)
  const init = Ground.init; let voids = voidCells(null, 1); // voids：這張圖的純黑地磚（Worker 記的 g211Void，odin-rbl-worker-loads markVoid）
  Ground.init = function (g, _data) {
    const r = init.apply(this, arguments); // oxlint-disable-line prefer-rest-params -- forwards Legacy's call as is; kept so the minified bundle stays byte-identical
    mapName = String(MapRenderer.currentMap || '').replace(/\.(gat|rsw)$/i, '');
    if (bake?.texture) g.deleteTexture(bake.texture);
    lit.leave(); bake = null; scene = null; fogBase = null; freeVtx(); rain.onMap(); actor.onMap(); meshCache = new WeakMap(); voids = voidCells(_data?.g211Void, _data?.textures?.length || 1);
    void loadBake(mapName);
    return r;
  };
  // 記憶體第三批 6：完整離圖（MapRenderer.free → Ground.free，MapRenderer.js:281）放掉這張圖的烘焙貼圖與 CPU 縮圖，同原廠 free 放地面；
  // 在途的 loadBake 看到 mapName 換了自己收掉。同圖停泊不 free，照留；再進來由 Ground.init 重載（同網址，HTTP 快取）。
  const groundFree = Ground.free;
  Ground.free = function (g) {
    if (bake?.texture) (g ?? gl).deleteTexture(bake.texture);
    bake = null; mapName = '';
    lit.leave(); return groundFree.apply(this, arguments); // oxlint-disable-line prefer-rest-params -- forwards Legacy's call as is
  };
  // R41 R2e G（冷快取 netlog：g8l_hub 烘焙圖在 Ground.init 才開始抓，排在地形與貼圖後面，傳送後 63.7 秒才到、擋住揭露）：目的地一確定（頁面送出傳送：
  // odin-rbl-stage prime；新地圖的畫面到了：enter）就以高優先序先抓，loadBake 拿同一份回應。只留最新一張（換了目的地就丟前一張）。
  let early = null; // { url, res: Promise<Response|null> }
  function prefetchBake(name) {
    if (!name || toLegacy() || (name === mapName && (bake || baking))) return;
    void (async () => {
      manifest ??= await fetchJson(BAKE_MANIFEST).catch(() => null) ?? { maps: {} };
      const entry = manifest.maps?.[name]; if (lit.wants(entry)) return lit.ahead(entry); if (!entry?.file) return;
      const url = bakeImageUrl(entry); if (early?.url === url) return;
      early = { url, res: fetchBlob(url, { priority: 'high' }).catch(() => null) };
    })();
  }
  async function loadBake(name) {
    baking++;
    try {
      manifest ??= await fetchJson(BAKE_MANIFEST).catch(() => null) ?? { maps: {} };
      const found = manifest.maps?.[name], entry = lit.scene(found) ?? found;
      if (name === mapName) { scene = entry?.scene ?? null; sceneSet = true; buildVtx(); const tree = 3 * (scene?.sway?.length ?? 0), house = scene?.building?.length ?? 0; actor.air.leafy = tree + house ? tree / (tree + house) : 0.7; } // R6 場景清單（植物／房屋／燈、夜燈位置）
      if (name === mapName && !toLegacy() && lit.wants(entry)) { const own = await lit.load(entry, () => name === mapName); if (own) { bake = own; return; } } if (!entry?.file || name !== mapName || toLegacy()) return; // 已退回原廠：不載（不佔下載後的解碼、上傳與顯示卡記憶體）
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
      bake = { entry, texture: t, cpu: x2.getImageData(0, 0, GFX.cpuRes, GFX.cpuRes).data };
    } catch (error) { bake = null; bakeError = String(error?.message ?? error).slice(0, 120); } finally { baking--; } // 沒有檔或解不開：照原廠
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
  const shadowFactor = Ground.getShadowFactor, actor = createActorLook({ Damage, now }), air = actor.air;
  Ground.getShadowFactor = function (x, y) {
    let f;
    if (!bake || slow?.bake !== bake || !slow.has) { f = shadowFactor.call(this, x, y); air.shade = Math.min(1, Math.max(0, (1 - f) * 2.5)); air.sunW = 1 - air.shade; air.skyW = 1; }
    else {
      const s = bakeAt(x + 0.5, y + 0.5), cl = cloudAt(table, x + 0.5, y + 0.5, cloudOffset, cloudAmount);
      air.sunW = slow.sunLum * s[0] * cl; air.skyW = slow.skyLum * s[1]; air.shade = 1 - Math.min(1, s[0] * cl * 1.6);
      f = Math.min(1, Math.max(0.6, (air.sunW + air.skyW) * s[2])); if (lit.now) lit.tone(air); // 不比原廠最暗處更暗（樹下的角色還要看得清楚）
    }
    if (env?.indoor) air.shade = 0;
    return actor.shade(f, lightsNow, x, lightsNow.length ? -Altitude.getCellHeight(x, y) - 1 : 0, y, actor.on.tone && state.sky && Boolean(programs.sprite)); // 燈火、染色、受擊
  };
  // R6) 環境（遊戲時刻的太陽、時段色、天氣、風）：每秒算一次；陣風每幀。可在診斷時強制時刻／天氣（截圖、驗收用）。
  let env = null, envAt = -Infinity, forcedTime = null, forcedWeather = null, forcedWind = null, windNow = 0, cloudPos = [0, 0], cloudAmount = GFX.cloud, comp = cloudGain(WEATHER.clear.cloud, GFX.cloud, shade), prevT = 0; // comp：雲影的平均補光（cloudGain）
  const clockMs = () => forcedTime ?? serverNow() ?? Date.now(); // 伺服器時刻（app.js 從 state SSE full 的 ts 校正）；還沒收到就用裝置的 UTC 時刻
  function refreshEnv(t) {
    if (env && t - envAt < 1000) return;
    envAt = t; env = environment(mapName, clockMs(), forcedWeather, skyCaveOf(mapName)); // 洞穴（isCave）沒有天氣、不看日夜
  }
  // 點光源（火把、夜燈）：每幀挑，地面與模型著色器同一組
  let lightsNow = [], lightsSeen = [], lampFrom = 0; // lampFrom：前面幾盞是火把（pickLights 的順序），之後才是地圖的夜燈。lightsSeen：其中照得到畫面的，地面與房子只收這幾盞——燈是球形、超過半徑加的是 0，整顆在鏡頭外的拿掉畫面一模一樣，每個點卻少跑幾圈（夜裡平均 7.3 → 3 盞，C8）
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
    lightsNow = pickLights({ hero: me, others, mapLights: scene?.lights ?? [], torch: torchAmount(env), night: env.indoor ? 0 : env.tod.night, t: t / 1000, tint: state.sky ? env.tod.tint : undefined, share: amount('lamps') });
    if (lightsNow.length) { const seen = seesBall(view, proj); lightsSeen = lightsNow.filter(l => seen(l[0], l[1], l[2], l[3])); if (lit.now) lightsSeen = lightsSeen.filter(l => lightsNow.indexOf(l) < lampFrom); packLamps(lightsSeen, lp, lc); } // 光影包：地圖的夜燈已經烘進去，地面與房屋只剩火把要即時算
  }
  function pointUniforms(p, n = lightsSeen.length, a = lp, b = lc) {
    if (!n && !p.g211Lamps) return; // 沒有燈，這支程式上次收到的也是 0 盞（沒收過＝預設值 0）
    p.g211Lamps = n; gl.uniform4fv(uni(p, 'uG211Lp'), a); gl.uniform4fv(uni(p, 'uG211Lc'), b); put(p, 'uG211Ln', gl.uniform1i, n);
  }
  // 霧（天氣）：用 Legacy 自己的霧（MapRenderer.fog，地面／模型／精靈著色器都吃，MapRenderer.js:135、:610-615）；這張圖原本的值記下，沒霧時還原。
  let fogBase = null, fogged = false; // fogged：現在的霧是我們寫的（沒霧時要還原）
  function applyFog(fog, m) {
    if (!fog) return;
    fogBase ??= { exist: fog.exist, near: fog.near, far: fog.far, color: [...fog.color] };
    const f = state.sky && env ? env.weather.fog : 0, on = airOn && env && !env.indoor; if (!on) setSkyAir(null);
    if (f <= 0.01 && !on) { if (fogged) { fogged = false; fog.exist = fogBase.exist; fog.near = fogBase.near; fog.far = fogBase.far; fog.color.set(fogBase.color); } return; }
    const n = env.tod.night, day = [0.8, 0.82, 0.86], night = [0.38, 0.44, 0.58], sand = [0.8, 0.68, 0.5], sd = env.weather.sand;
    const smog = [0.47, 0.43, 0.39], sm = env.weather.smog ?? 0; // 天氣補齊：工業霧＝原廠 cloud3 灰褐（CloudWeatherEffect.js:25 PROFILE 233）
    const col = day.map((c, i) => { const base = (c + (night[i] - c) * n) * (1 - sd) + sand[i] * sd; return base + (smog[i] * (1 - 0.6 * n) - base) * sm; });
    const sky = on ? airFog(m, hero()?.position?.[2] ?? 0, f, col, Math.max(sd, sm)) : null, from = sky ?? (fogBase.exist ? fogBase : { near: 400, far: 700 }); // 狩獵沉浸：遠處淡進天空（odin-sky airFog）；沙塵、工業霧有自己的顏色，天空低處跟著染
    fogged = true; fog.use = true; fog.exist = true; const back = sky ? sky.high : Math.max(0, ((Camera?.zoom ?? 125) - 125) / 2); // 鏡頭拉遠多少格（Camera.js:538 距離＝zoom/2，預設 125）：霧跟著往後推，不然拉到最遠（162 格 > fogFar）整個畫面都是霧色（使用者 12/17 全白）
    const near = GFX.fogNear + (GFX.smogNear - GFX.fogNear) * sm + back, far = GFX.fogFar + back;
    fog.near = from.near + (near - from.near) * f; fog.far = from.far + (far - from.far) * f;
    fog.color.set(sky?.rgb ?? (fogBase.exist ? fogBase.color.map((c, i) => c + (col[i] - c) * f) : col));
  }
  // 模型頂點資料表（風、窗、燈）：Legacy 給模型頂點時（Models.init）留著，等這張圖的場景清單也到了就建表、上傳到單元 8，然後放掉頂點。
  let modelsData = null, vtx = null;
  const dropVtx = () => { if (vtx?.tex) gl.deleteTexture(vtx.tex); if (vtx?.win) gl.deleteTexture(vtx.win); vtx = null; };
  const freeVtx = () => { dropVtx(); modelsData = null; };
  function buildVtx() {
    if (sceneSet && !scene) modelsData = null; // M24：這張圖確定沒有場景清單（清單外的圖）＝頂點表不建，頂點不留到換圖；還沒到的照留
    if (vtx || !modelsData || !scene || !Altitude.width) return;
    let built;
    const t0 = now();
    // 地面高度每格只查一次（世界樹 72 萬頂點逐點查要 200 ms／4 倍降速，R6 外網量到）：取格子中心高度，擺動量 0.25 格一階，差異看不出
    const W = Altitude.width, H = Altitude.height, grid = new Float32Array(W * H).fill(NaN);
    const ground = (x, z) => { const cx = Math.min(W - 1, Math.max(0, Math.floor(x))), cz = Math.min(H - 1, Math.max(0, Math.floor(z))), k = cz * W + cx; let g = grid[k]; if (g !== g) g = grid[k] = -Altitude.getCellHeight(cx, cz); return g; };
    // 去重後的點（odin-rbl-worker-loads.mjs sharedVertices）：gl_VertexID＝編號＝第幾個留下的點
    try { built = vertexTable(modelsData.vertices, modelsData.infos.map(i => ({ filename: i.filename, vertOffset: i.keptFrom, vertCount: i.kept })), scene, ground); } catch { modelsData = null; return; }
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
  let slow = null; const due = p => p.g211 !== slow && Boolean(p.g211 = slow);
  function relight(L) {
    const sky = state.sky && env, W = env?.weather, T = env?.tod, has = Boolean(state.bake && bake), ms = clockMs();
    cloudAmount = sky ? cloudDepth(env) : GFX.cloud; comp = cloudGain(sky ? W.cloud : WEATHER.clear.cloud, cloudAmount, shade);
    sunL = sky && !env.indoor ? (env.sun.elev > -3 ? sunVector(Math.max(env.sun.elev, 4), env.sun.az) : sunVector(35, (env.sun.az + 180) % 360)) : L;
    const col = has ? bakeColors(bake.entry, L, comp) : { sun: [0, 0, 0], sky: [0, 0, 0] }, night = sky && state.wind && !env.indoor ? T.night : 0;
    slow = { env, state, bake, vtx, voids, x: L[0], y: L[1], z: L[2], has,
      sun: col.sun.map((c, i) => c * (sky ? T.sun[i] * W.sunDim : 1)), sky: col.sky.map((c, i) => c * (sky ? T.sky[i] : 1)), // R6 時段色＋天氣
      sunLum: lum(col.sun) * (sky ? lum(T.sun) * W.sunDim : 1), skyLum: lum(col.sky) * (sky ? lum(T.sky) : 1), // 角色明暗用（Ground.getShadowFactor）
      lit: Boolean(env) && (torchAmount(env) > 0 || (!env.indoor && T.night > 0)), // 有沒有火把、夜燈要點
      tint: sky ? tintD(T.tint) : [0, 0, 0], gray: sky ? overcast(env) : 0, // R10 陰雨天降飽和；角色只降一半（看得清）
      tintM: sky ? tintD(T.tint.map(c => c * modelNight(T.night))) : [0, 0, 0], // R10：模型／動畫模型沒有烘焙的月光那一份，夜裡另外壓（和地面一樣暗）
      night: [night, windowsLit(ms, night), nightSeed(ms), night * 0.9], puddle: sky ? W.puddle ?? 0 : 0, rain: sky && W.rain > 0.02 ? W.rain * rainSwell(mapName, ms) : 0, // rain：R4 陣雨，該級 ±25%，rampRain 慢慢走過去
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
    if (legacyNow && bake?.texture) { gl.deleteTexture(bake.texture); lit.free(); bake = null; } // 退回原廠：放掉烘焙貼圖（約 21 MB 含 mipmap）
    if (wasLegacy && !legacyNow && !bake && mapName) void loadBake(mapName); // 從關切回來：補載
    wasLegacy = legacyNow;
    light = L;
    refreshEnv(t);
    const dt = prevT ? Math.min(0.25, (t - prevT) / 1000) : 0; prevT = t;
    const sky = state.sky && env;
    windNow = sky ? gust(forcedWind ?? env.weather.wind, t / 1000) : 0;
    if (!vtx && modelsData) buildVtx();
    if (slow?.env !== env || slow.state !== state || slow.bake !== bake || slow.vtx !== vtx || slow.voids !== voids || slow.x !== L[0] || slow.y !== L[1] || slow.z !== L[2]) relight(L);
    if (sky) { const v = (1.5 + 5 * windNow) * GFX.cloudScale; cloudPos = [(cloudPos[0] + env.weather.windDir[0] * v * dt) % 1, (cloudPos[1] + env.weather.windDir[1] * v * dt) % 1]; cloudOffset = cloudPos; } // 雲影跟風向走
    else cloudOffset = [GFX.wind[0] * t / 1000 % 1, GFX.wind[1] * t / 1000 % 1];
    applyFog(fog, modelView);
    collectLights(t, modelView, projection);
    const { shows } = balance, strike = shows.includes('strike'); actor.step(dt, strike, !strike && !shows.includes('crowd') && (balance.pinned || balance.level < 1)); air.tod = sky ? env.tod : null;
    // 腳底接地：人形影（odin-actor-shadow.mjs）被畫質平衡器收掉幾成，原廠圓影就補幾成。以前收掉後腳下什麼都沒有，人浮在地上
    const feet = !actor.on.feet ? 0 : !state.newShadow ? 1 : shadowTaken ? 1 - amount('shadow') : 0;
    Entity.prototype.hideShadow = state.newShadow ? !(feet > 0) : shadowWas; // 原廠開關（Entity.js:654 預設 false）
    const prev = glState.program, grade = state.grade ? GFX.grade : 0;
    if (programs.ground) {
      const p = Ground.g8lUse?.(gl, MAP.plain && opaque && !deep) ?? programs.ground, fresh = due(p), fall = rain.amount(); gl.useProgram(p); lightUniforms(p, fresh); pointUniforms(p);
      if (fresh) { put(p, 'uG211Grade', gl.uniform1f, grade); put(p, 'uG211Wet', gl.uniform1f, sky ? env.weather.wet : 0); put(p, 'uG211Gray', gl.uniform1f, slow.gray); gl.uniform4fv(uni(p, 'uG211Blank'), voids); } // R10：雨夜地面一樣濕（不再夜裡打折）
      put(p, 'uG211Air', gl.uniform1f, airOn ? 1 : 0); put(p, 'uG211Deep', gl.uniform1f, deep);
      put(p, 'uG211Pud', gl.uniform4f, slow.puddle, fall, fall > 0.01 ? (t / 1000) % 3600 : 0, 0); // 秒只給雨滴的圈用（odin-gfx-glsl g211PudShade：雨量 0.01 以下不畫圈）
      const m = modelView, eye = i => -(m[i * 4] * m[12] + m[i * 4 + 1] * m[13] + m[i * 4 + 2] * m[14]); put(p, 'uG211Eye', gl.uniform3f, eye(0), eye(1), eye(2)); // 雨 R4 水窪 Fresnel：modelView 反推眼睛位置
    }
    for (const p of [programs.models, MAP.first && opaque && Models?.g8lPlain?.(gl)]) if (p) { // 沒洞的房子先畫時用不會丟點的那一份，參數兩份都要給
      const dir = sky ? env.weather.windDir : [1, 0]; gl.useProgram(p); pointUniforms(p); lit.models(p);
      put(p, 'uG211Cloud', gl.uniform4f, state.cloud ? cloudAmount : 0, GFX.cloudScale, cloudOffset[0], cloudOffset[1]);
      if (due(p)) {
        put(p, 'uG211Grade', gl.uniform1f, grade); put(p, 'uG211TintD', gl.uniform3f, ...(lit.now ? slow.tint : slow.tintM)); put(p, 'uG211Gray', gl.uniform1f, slow.gray); put(p, 'uG211CloudComp', gl.uniform1f, state.cloud ? cloudLift(0.6 * cloudAmount, shade) : 1); put(p, 'uG211Noise', gl.uniform1i, 4);
        put(p, 'uG211Night', gl.uniform4f, ...slow.night); put(p, 'uG211VtxOn', gl.uniform1f, vtx && state.wind ? 1 : 0); put(p, 'uG211Vtx', gl.uniform1i, 8); put(p, 'uG211VtxW', gl.uniform1i, vtx?.width ?? GFX.vtxWidth); put(p, 'uG211Win', gl.uniform1i, 9);
      }
      gl.uniform4f(uni(p, 'uG211Wind'), dir[0], dir[1], state.wind ? windNow : 0, (t / 1000) % 3600);
      if (vtx?.tex && p === programs.models) { gl.activeTexture(gl.TEXTURE8); gl.bindTexture(gl.TEXTURE_2D, lit.atlas ?? vtx.tex); gl.activeTexture(gl.TEXTURE9); gl.bindTexture(gl.TEXTURE_2D, vtx.win); gl.activeTexture(gl.TEXTURE0); }
    }
    if (programs.anim && due(programs.anim)) { const p = programs.anim; gl.useProgram(p); put(p, 'uG211Grade', gl.uniform1f, grade); put(p, 'uG211TintD', gl.uniform3f, ...(lit.now ? slow.tint : slow.tintM)); put(p, 'uG211Gray', gl.uniform1f, slow.gray); } lit.anim();
    if (programs.sprite) {
      const S = sunL, p = programs.sprite, m = modelView, v = [m[0] * S[0] + m[4] * S[1] + m[8] * S[2], m[1] * S[0] + m[5] * S[1] + m[9] * S[2]], n = Math.hypot(...v) || 1, k = slow.rim, lamps = state.light ? actor.lights(lightsNow) : [];
      gl.useProgram(p); put(p, 'uG211Rim', gl.uniform4f, v[0] / n, v[1] / n, state.light ? GFX.rim * k : 0, state.light ? GFX.side * k : 0); put(p, 'uG211Look', gl.uniform4f, actor.on.tone && state.sky ? actor.quiet : 0, feet, actor.quiet, slow.own);
      packLamps(lamps, rp, rc); pointUniforms(p, lamps.length, rp, rc); // 角色用完整那份：腳在畫面外、身體在畫面裡的也要算到
      if (due(p)) { put(p, 'uG211Grade', gl.uniform1f, grade); put(p, 'uG211TintD', gl.uniform3f, ...(sky ? tintD(env.tod.sprite) : [0, 0, 0])); put(p, 'uG211Gray', gl.uniform1f, slow.gray * 0.5); put(p, 'uG211RimColor', gl.uniform3f, ...(sky ? env.tod.rim : GFX.rimColor)); put(p, 'uG211RimLamp', gl.uniform4f, GFX.rim, GFX.side, state.sky ? 1 : 0, 0); } // 畫面增強關＝原廠的硬邊圓影，只是不被地面切掉
    }
    gl.useProgram(prev);
  }
  let meshCache = new WeakMap(); // 實體 → 上次的影子網格（換圖清掉：地面高度不同）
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
    const draw = () => render.apply(this, arguments), r = programs.ground ? groundPass(g, opaque, draw, { Ground, Models }, arguments) : draw(); // oxlint-disable-line prefer-rest-params -- forwards Legacy's call as is; kept so the minified bundle stays byte-identical
    drawShadows(modelView, projection, lit.now?.dir ?? sunL ?? L); // R6：影子跟著這一刻的太陽（方向、長度）；光影包開著＝和房屋的影子同一個方向
    return r;
  };
  // 5) C 技能光：原廠後製模組（odin-dof.mjs 同一套接法）＋特效前後快照
  const post = installLightPass({ gl, glState, WebGL, PostProcess, EffectManager, amount: () => amount('glow'), active: () => state.light && now() - lastEffect < GFX.holdMs && !standDown() });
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
  const rain = installRain({ gl, glState, WebGL, Altitude, noise, now }), rainAudio = createRainAudio({ sound, AudioCtx });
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
    const bolt = thunder.frame({ tier: plan && plan.base >= RAIN.thunderMin ? plan.tier : -1, hero: me ? me.position : null, view: viewNow, proj: projNow, tick }); // R4：毛毛雨不打雷
    if (bolt.strike) rainAudio.thunder(bolt.strike.dist);
  }
  // 天氣補齊（g211-gfx-weather）：雪、櫻花、落葉、貼地霧團、煙火走 GPU（odin-gfx-weather.mjs，取代上面螢幕空間的雪）；空拍機的天空跟台北時刻與天氣。
  // 原廠在跑同一種（Legacy 地圖表／伺服器送的 SnowWeather、SakuraWeatherEffect、CloudWeatherEffect、PokJukWeatherEffect）就照原廠畫、我們不疊（同雨 R7 B3）。
  const weather = installWeather({ gl, glState, WebGL, Altitude, noise, now }), SMOG_MIST_ALPHA = 0.78;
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
    weather.frame(plan && { ...plan, view: viewNow, proj: projW, center: me?.position ? [me.position[0] + 0.5, me.position[1] + 0.5] : null, wind: [d[0] * wv, d[1] * wv], tint: env.tod.tint, mist });
    const t = now();
    if (t - lookAt >= 1000) { lookAt = t; setSkyLook(state.sky && env ? skyLookOf(env, sunL ?? [0.55, -0.42, 0.62], { map: mapName, cave: skyCaveOf(mapName), night: nightOf(clockMs()) }) : null); } // 天空每秒換一次（時段、雲量）
  }
  const weatherList = () => { const p = weatherPlan(); return p ? [['snow', PARTICLE.snow], ['petal', PARTICLE.petal], ['leaf', PARTICLE.leaf]].filter(([k]) => p.target[k] > 0.02).map(([k, id]) => [id, p.target[k] * 100]) : []; }; // 診斷：我們這一刻要畫的雪／花／葉
  const fxWeather = EffectManager.render;
  EffectManager.render = function (...args) { const r = fxWeather.apply(this, args); if (!args[5]) drawWeather(); return r; }; // 角色之後那一次（args[5]＝beforeEntities）
  const fxOuter = EffectManager.render;
  EffectManager.render = function (...args) { const r = fxOuter.apply(this, args); if (!args[5]) { actor.tick(args[4]); drawRain(args[4]); drawParticles(); } return r; }; // args[4]＝tick、args[5]＝beforeEntities（EffectManager.js:484）
  return {
    actor: actor.on, level: () => level, lamps: () => lightsNow.slice(lampFrom), layered: () => post.layered(), baking: () => baking > 0, prefetchBake,
    // F-1（odin-actor-shadow.mjs）：這一刻照在角色身上的光；uniforms(p)＝和地面同一組光照值（太陽、天空、烘焙、雲、點光源）
    shadowLight: { take(on) { shadowTaken = on; }, get on() { return state.newShadow; }, get sun() { return lit.now?.dir ?? sunL ?? light; }, get lamps() { return lightsNow; }, get env() { return state.sky ? env : null; },
      uniforms(p) { lightUniforms(p, due(p)); bindLight(); pointUniforms(p); } },
    contextRestored() { slow = null; thunder.contextRestored(); glState.reread(); if (lit.lost()) { bake = null; void loadBake(mapName); } }, // G8L-211 resume-freeze（odin-rbl-context.mjs）：重放的新程式沒有我們送過的 uniform 值（取樣單元等），全部重送
    diagnostics: () => ({ on: state.bake, level, air: airOn, deep, parts: { ...state }, map: mapName, bake: bake ? { gain: bake.entry.gain, res: bake.entry.res, ...lit.diagnostics() } : null, programs: Object.keys(programs), light: post.diagnostics(), effectAgeMs: Math.round(Math.min(now() - lastEffect, 1e9)), standDown: Boolean(standDown()), frame,
      env: env ? { ms: clockMs(), server: serverNow() !== null, climate: env.climate, elev: +env.sun.elev.toFixed(1), az: +env.sun.az.toFixed(1), night: +env.tod.night.toFixed(2), weather: env.weather.kind, wet: +env.weather.wet.toFixed(2), fog: +env.weather.fog.toFixed(2), wind: +windNow.toFixed(2) } : null,
      bakeError, heroRect: hero()?.boundingRect ? { ...hero().boundingRect } : null, lights: lightsNow.length, lightsSeen: lightsSeen.length, lightList: lightsNow.map(l => l.map(v => Math.round(v * 100) / 100)), sceneLights: scene?.lights?.length ?? 0, vtx: vtx ? { ms: vtx.ms, verts: vtx.verts, windows: vtx.windows } : null, particles: [...particleList(), ...rainList(), ...weatherList()].map(([k, n]) => [k, Math.round(n)]), rain: rain.diagnostics(), thunder: thunder.diagnostics(), smoke: smoke.diagnostics(), puddle: env ? +(env.weather.puddle ?? 0).toFixed(3) : 0, weather: { ...weather.diagnostics(), show: show ? { start: show.show.start, end: show.show.end, bursts: show.bursts.length } : null } }),
    map: MAP, forceLevel(n) { level = n; }, // map：地圖三刀的開關（odin-map-chunks.mjs MAP），執行中可改； 診斷／驗收用；從第 4 級拉回來時下一幀補載烘焙圖（step）
    forceThunder() { thunder.force(); }, // 驗收影片用：下一幀就打雷（之後照原廠 6～25 秒）
    forceWind(v) { forcedWind = Number.isFinite(v) ? v : null; }, // 驗收影片用：固定底風（0 無風～1 強風，陣風照算）
    forceTime(ms) { forcedTime = Number.isFinite(ms) ? ms : null; envAt = -Infinity; }, // 截圖／驗收用：固定某個時刻（null 回到伺服器時刻）
    forceWeather(kind) { forcedWeather = WEATHER[kind] ? kind : null; envAt = -Infinity; },
    forceFireworks(sec) { const ms = clockMs(); forcedShow = Number(sec) > 0 ? { map: mapName, slot: -1 - Math.floor(ms / 1000), start: ms, end: ms + Number(sec) * 1000 } : null; forcedPerf = now(); showAt = -Infinity; }, // 驗收影片用：現在就放一場（sec 秒）
    useVendorFx(fn) { vendorFx = typeof fn === 'function' ? fn : () => ({}); }, // odin-gfx-stage：原廠雪／櫻花落葉／雲霧／煙火在跑嗎
  };
}

// 這個特效會不會畫出疊加混色（目的因子 ONE＝發光）的筆。原廠每一類的混色是寫死的（Renderer/Effects/*.js 的 blendFunc）：圓柱、2D、3D、QuadHorn 看特效表的 blendMode（2＝ONE）， EffectPrim 一律一般混色；其他（.str、氣功彈、光環…）一律當會，看錯只是多做，不會少光。逐個特效播一次的對照：test-g211-odin-rbl-effect-free。
export const glows = effect => ('blendMode' in effect ? effect.blendMode === 2 : effect.constructor.name !== 'EffectPrim');
function installLightPass({ gl, glState, WebGL, PostProcess, EffectManager, active, amount }) { // amount()：畫質平衡器給幾成（odin-balance.mjs glow），0 就整段不做：不拍快照、不補畫、不模糊、不合成
  const [emitP, blurP, spillP] = [EMIT_FS, BLUR_FS, SPILL_FS].map(fs => WebGL.createShaderProgram.call(WebGL, gl, QUAD_VS, fs)); // 裝的時候（logo 期間）編一次；以前每次重新登記（換圖、斷線重連、切背景回來）的第一格重編（FPS-1）
  let quad = null, targets = null, on = false, frameFx = -1, frames = 0;
  // FPS-4 b（12/23）：沒有會發光的特效活著就整段不做（以前最後一個特效加進來之後還跑 4 秒，每格多一整張合成；煙囪一直冒煙的地圖從來不停）。alive：角色之後那層還沒演完的特效。
  // lit：上一次拍的光場裡可能有光；half：這一格沿用上一張光場。要重拍的那一格才看，所以停下來之前一定拍過最後一張有光的、也用完了，和以前「再拍一張全黑」是同一個畫面。電腦的畫布有 4 倍取樣，這層開或關會換掉邊緣的樣子：照舊跟著 active()。
  const alive = new Set(), smooth = gl.getContextAttributes?.()?.antialias === true; let lit = false, half = false;
  const glowing = () => { if (smooth) return true; for (const e of alive) if (e.needCleanUp) alive.delete(e); else if (!e.renderBeforeEntities && glows(e)) return true; return false; };
  const target = (w, h) => {
    const tex = gl.createTexture(); gl.bindTexture(gl.TEXTURE_2D, tex); gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGBA8, w, h, 0, gl.RGBA, gl.UNSIGNED_BYTE, null);
    for (const [k, v] of [[gl.TEXTURE_MIN_FILTER, gl.LINEAR], [gl.TEXTURE_MAG_FILTER, gl.LINEAR], [gl.TEXTURE_WRAP_S, gl.CLAMP_TO_EDGE], [gl.TEXTURE_WRAP_T, gl.CLAMP_TO_EDGE]]) gl.texParameteri(gl.TEXTURE_2D, k, v);
    const fb = gl.createFramebuffer(); gl.bindFramebuffer(gl.FRAMEBUFFER, fb); gl.framebufferTexture2D(gl.FRAMEBUFFER, gl.COLOR_ATTACHMENT0, gl.TEXTURE_2D, tex, 0);
    gl.bindTexture(gl.TEXTURE_2D, null); return { tex, fb, w, h };
  };
  const free = () => { if (targets) for (const t of Object.values(targets)) { gl.deleteTexture(t.tex); gl.deleteFramebuffer(t.fb); } targets = null; };
  const ensure = (W, H) => {
    const qw = Math.max(1, W >> 2), qh = Math.max(1, H >> 2), sw = Math.max(1, W >> 4), sh = Math.max(1, H >> 4);
    if (targets && targets.before.w === qw && targets.before.h === qh) return targets;
    const was = glState.fb; free();
    targets = { before: target(qw, qh), after: target(qw, qh), emit: target(qw, qh), q2: target(qw, qh), w1: target(sw, sh), w2: target(sw, sh) };
    gl.bindFramebuffer(gl.FRAMEBUFFER, was); return targets;
  };
  const draw = p => { gl.bindBuffer(gl.ARRAY_BUFFER, quad); gl.enableVertexAttribArray(p.attribute.aPosition); gl.vertexAttribPointer(p.attribute.aPosition, 2, gl.FLOAT, false, 0, 0); gl.drawArrays(gl.TRIANGLES, 0, 6); };
  const snap = (fb, t) => { gl.bindFramebuffer(gl.READ_FRAMEBUFFER, fb); gl.bindFramebuffer(gl.DRAW_FRAMEBUFFER, t.fb); gl.clear(gl.COLOR_BUFFER_BIT); gl.blitFramebuffer(0, 0, gl.canvas.width, gl.canvas.height, 0, 0, t.w, t.h, gl.COLOR_BUFFER_BIT, gl.LINEAR); gl.bindFramebuffer(gl.FRAMEBUFFER, fb); };
  // 小圖每次都整張蓋掉，畫之前先清（FPS-4 e）：手機的分塊顯示卡沒清就要先把舊的整張讀回來。
  // 特效那一層的自發光：EffectManager.render 前後各一張 1/4 快照取差值。只取角色之後那一次（MapRenderer.js:403，技能光在這層；:390 是角色腳下那層），
  // 而且隔幀更新（光場是 1/16 的大模糊，30 Hz 看不出差）：手機每幀 CPU 才壓得進 3 ms（R4 實量）。沒更新的幀沿用上一張模糊結果。
  // 雨 R2 順修（煙囪煙過曝）：只有疊加混色（目的因子 ONE）才算自發光。煙、霧這類一般混色的特效也同一筆畫進「之前」那張快照，前後相減就消掉，
  // 不會被當成光源擴散成一大團白（R1 ③④、R10 普隆德拉煙囪）。畫的是 1/4 快照、只在 C 有更新的那幀。
  // g211-swarm-ready：那一份以前是每畫一筆就切到快照補一筆再切回來，來回換整張畫布（單體戰鬥每格 38 次、30 隻放火箭術最多 821 次；手機的分塊顯示卡每換一次要整張存、整張讀）。
  // 改成記下這一格照順序呼叫了哪些特效（calls），主畫面畫完再照同樣順序補畫進快照：同樣的筆、同樣的順序，畫面逐像素不變，換畫布固定幾次。
  let calls = null, nested = false; const late = [], known = new WeakSet(); // calls：這一格的呼叫 [函式, this, 參數, 畫之前的淡入值]；late：這一格演完的特效，補畫完才放掉它的貼圖與程式；known：包過的類別
  const wrap = (owner, name, fn) => { const f = owner?.[name]; if (typeof f === 'function' && !known.has(f)) known.add(owner[name] = fn(f)); }; // 繼承來、已經包過的不再包
  const noted = f => function (...args) {
    if (!calls || nested) return f.apply(this, args); // nested：子類別裡的 super.render 不另外記（Effects/BezierArcThrow.js:50）
    calls.push([f, this, args, this.initialAlpha]); nested = true;
    try { return f.apply(this, args); } finally { nested = false; }
  };
  const later = f => function (...args) { alive.delete(this); if (!calls) return f.apply(this, args); late.push([f, this, args]); return undefined; };
  const fxAdd = EffectManager.add, fxFree = EffectManager.free;
  if (fxFree) EffectManager.free = function () { alive.clear(); return fxFree.apply(this, arguments); }; // oxlint-disable-line prefer-rest-params -- 換圖全部清掉；有的類別沒有 free（AreaSpawner、LPEffect、SpiderWeb），不清會一直當牠還活著
  EffectManager.add = function (effect) { // 特效類別第一次進來時包：EffectManager.js 每格照順序呼叫的就是 beforeRender（:515）、render（:570）、afterRender（:590）；演完 free（:582、:594）
    const C = effect?.constructor; if (C) alive.add(effect);
    if (C && C !== Object && !known.has(C)) { known.add(C); wrap(C, 'beforeRender', noted); wrap(C.prototype, 'render', noted); wrap(C, 'afterRender', noted); wrap(C.prototype, 'free', later); wrap(C, 'free', later); }
    return fxAdd.apply(this, arguments); // oxlint-disable-line prefer-rest-params -- forwards Legacy's call as is; kept so the minified bundle stays byte-identical
  };
  const DRAWS = ['drawArrays', 'drawElements', 'drawArraysInstanced'];
  const redraw = (list, t) => { // 補畫進 t：疊加的（光）不畫；特效自己畫到別的畫布（離屏）的不動；instanced 的（瀑布水珠）一直都算光，照舊不補
    gl.bindFramebuffer(gl.FRAMEBUFFER, t.fb); gl.viewport(0, 0, t.w, t.h);
    const own = DRAWS.map(k => Object.getOwnPropertyDescriptor(gl, k));
    DRAWS.forEach((k, i) => { const draw = gl[k]; gl[k] = (...a) => { if (i < 2 && glState.fb === t.fb && !(gl.isEnabled(gl.BLEND) && glState.blend[1] === gl.ONE)) draw.apply(gl, a); }; });
    // 特效都照時間算，同一刻再畫一次不變；只有氣功彈的淡入是畫一次走一步（SpiritSphere.js:227、WarlockSphere.js:240）：退回去再走同一步
    try { for (const [f, self, args, fade] of list) { if (fade !== undefined) self.initialAlpha = fade; f.apply(self, args); } } finally { DRAWS.forEach((k, i) => { if (own[i]) Object.defineProperty(gl, k, own[i]); else delete gl[k]; }); } // 還回原來的樣子：留一個原生方法在 gl 上，換新環境後會一直畫到舊環境（全黑，odin-rbl-context.mjs renew）
  };
  const fxRender = EffectManager.render;
  EffectManager.render = function (g, modelView, projection, fog, tick, beforeEntities) {
    const fb = on && !beforeEntities && !half && !glState.aside ? glState.fb : null; // aside：主畫面之前多跑的子畫面（odin-hunt-stage.mjs second），不算進光場
    if (!fb) return fxRender.apply(this, arguments); // oxlint-disable-line prefer-rest-params -- forwards Legacy's call as is; kept so the minified bundle stays byte-identical
    const T = ensure(gl.canvas.width, gl.canvas.height);
    frameFx = frames; snap(fb, T.before);
    let r, drawn, after; calls = [];
    try {
      try { r = fxRender.apply(this, arguments); } finally { drawn = calls; calls = null; } // oxlint-disable-line prefer-rest-params -- forwards Legacy's call as is; kept so the minified bundle stays byte-identical
      after = [gl.isEnabled(gl.BLEND), gl.isEnabled(gl.DEPTH_TEST), glState.program, [...glState.viewport], [...glState.blend], glState.depthMask];
      snap(fb, T.after); redraw(drawn, T.before);
    } finally { for (const [f, self, args] of late.splice(0)) f.apply(self, args); }
    const buffer = glState.buffer; // 該放的都放完才看
    gl.bindFramebuffer(gl.FRAMEBUFFER, T.emit.fb); gl.clear(gl.COLOR_BUFFER_BIT); gl.viewport(0, 0, T.emit.w, T.emit.h); gl.disable(gl.DEPTH_TEST); gl.disable(gl.BLEND);
    gl.useProgram(emitP); gl.activeTexture(gl.TEXTURE0); gl.bindTexture(gl.TEXTURE_2D, T.before.tex); gl.uniform1i(emitP.uniform.uBefore, 0);
    gl.activeTexture(gl.TEXTURE1); gl.bindTexture(gl.TEXTURE_2D, T.after.tex); gl.uniform1i(emitP.uniform.uAfter, 1); draw(emitP);
    gl.bindTexture(gl.TEXTURE_2D, null); gl.activeTexture(gl.TEXTURE0); gl.bindTexture(gl.TEXTURE_2D, null);
    // 還原 Legacy 的狀態（特效畫完時的樣子）
    gl.bindFramebuffer(gl.FRAMEBUFFER, fb); gl.viewport(...after[3]); gl.blendFuncSeparate(...after[4]); gl.depthMask(after[5]);
    if (after[0]) gl.enable(gl.BLEND); else gl.disable(gl.BLEND); if (after[1]) gl.enable(gl.DEPTH_TEST); else gl.disable(gl.DEPTH_TEST);
    gl.useProgram(after[2]); gl.bindBuffer(gl.ARRAY_BUFFER, buffer);
    return r;
  };
  const Module = {
    program: () => spillP,
    isActive: () => { frames++; const want = Boolean(active()); half = on && !half; if (!half) lit = glowing(); on = want && amount() > 0 && lit; if (!want) free(); return on; }, // 沒有特效了才放掉暫存；平衡器收到 0 的留著，回來那一格不重配
    init(g) {
      quad = g.createBuffer(); g.bindBuffer(g.ARRAY_BUFFER, quad); g.bufferData(g.ARRAY_BUFFER, new Float32Array([-1, -1, 1, -1, -1, 1, -1, 1, 1, -1, 1, 1]), g.STATIC_DRAW);
    },
    clean(g) { free(); g.deleteBuffer(quad); quad = null; }, // init 每次登記都建新的（換圖重新登記）
    render(g, input, out) {
      const T = targets, blend = g.isEnabled(g.BLEND), depth = g.isEnabled(g.DEPTH_TEST); // Legacy 只在 init 開一次，下一幀還要用（不還原＝水面蓋過地面）
      if (T && frameFx === frames) { // 寬光場 1/16、窄泛光 1/4，各一次水平＋垂直模糊（只在光場有更新的那幀）
        g.disable(g.BLEND); g.disable(g.DEPTH_TEST); g.useProgram(blurP); g.activeTexture(g.TEXTURE0); g.uniform1i(blurP.uniform.uTex, 0);
        for (const [src, dst, dx, dy, r] of [[T.emit, T.w1, 1, 0, 1.5], [T.w1, T.w2, 0, 1, 1.5], [T.emit, T.q2, 1, 0, 1.6], [T.q2, T.before, 0, 1, 1.6]]) {
          g.bindFramebuffer(g.FRAMEBUFFER, dst.fb); g.clear(g.COLOR_BUFFER_BIT); g.viewport(0, 0, dst.w, dst.h); g.bindTexture(g.TEXTURE_2D, src.tex);
          g.uniform2f(blurP.uniform.uStep, dx * r / src.w, dy * r / src.h); draw(blurP);
        }
      }
      PostProcess.beforeRenderPass(g, out);
      g.useProgram(spillP);
      g.activeTexture(g.TEXTURE0); g.bindTexture(g.TEXTURE_2D, input); g.uniform1i(spillP.uniform.uScene, 0);
      g.activeTexture(g.TEXTURE1); g.bindTexture(g.TEXTURE_2D, T ? T.w2.tex : input); g.uniform1i(spillP.uniform.uWide, 1);
      g.activeTexture(g.TEXTURE2); g.bindTexture(g.TEXTURE_2D, T ? T.before.tex : input); g.uniform1i(spillP.uniform.uGlow, 2);
      g.uniform2f(spillP.uniform.uGain, T ? GFX.spill * amount() : 0, T ? GFX.glow * amount() : 0);
      draw(spillP);
      g.activeTexture(g.TEXTURE2); g.bindTexture(g.TEXTURE_2D, null); g.activeTexture(g.TEXTURE1); g.bindTexture(g.TEXTURE_2D, null); g.activeTexture(g.TEXTURE0);
      PostProcess.afterRenderPass(g);
      if (blend) g.enable(g.BLEND); if (depth) g.enable(g.DEPTH_TEST);
    },
  };
  // Legacy 換圖時 PostProcess.clean 清空模組清單（PostProcess.js:195-198），載完再登記自己的（MapRenderer.js:627 registerPostProcessModules）；；我們在下一幀（地圖已載完）補登記，排在 Legacy 的最後一個之後（odin-dof 同位置）
  let registered = false;
  const clean = PostProcess.clean;
  PostProcess.clean = function () { registered = false; return clean.apply(this, arguments); }; // oxlint-disable-line prefer-rest-params -- forwards Legacy's call as is; kept so the minified bundle stays byte-identical
  return {
    register() { if (!registered) { registered = true; PostProcess.register(Module, gl); } },
    layered: () => Boolean(active()), // 這一格該有這層（不管平衡器有沒有暫時收掉）
    diagnostics: () => ({ active: on, targets: Boolean(targets), registered, fresh: frameFx === frames }),
  };
}
