// G8L-211 畫面增強 第三段「鏡頭玻璃層」G1：骨架＋雨（設計 g211-gfx-glass PLAN.md §0-§9；使用者 12/09 五點：雨停後玻璃保持濕、天氣轉晴才開始乾；
// 擦與轉鏡頭分開＝手指起點在霧／水上只擦，G1 先留判斷接口 claims）。
// 原廠對照：rAthena 天氣是地圖旗標、roBrowser 的雨雪是世界空間粒子（RainWeather.js／SnowWeather.js），沒有鏡頭前的玻璃；全畫面效果照 Legacy 的後製模組
// 格式登記（PostProcess.js:27 register，program／isActive／init／render／clean，和 odin-dof、odin-gfx C 層同一個接法），原廠檔不改。
// 資料源：第二段 odin-gfx-sky.mjs（伺服器時刻＋地圖名推算的天氣段），不另外推送、不另外算天氣。
// UI 不受影響：名字牌、選單、搖桿是 DOM，本來就不進後製；GL 畫的傷害數字（MapRenderer.js:406 Damage.render，在後製 :427 之前）在玻璃開著的幀延後到
// 後製之後才畫（原函式照呼叫，參數不變）。
// 降級照 odin-dof.mjs（5 秒內超過 10% 的幀 >25 ms 就降一級、不回升）：1 全部 → 2 輕量（水滴場 1/6、不做模糊）→ 3 關。
// 零卡頓（12/09 使用者）：四支程式在 stage boot（logo 期間的 warm，odin-rbl-stage.mjs boot）建立並各畫一次（瀏覽器第一次畫才真正編譯，odin-dof R16 的教訓）。
import { badWindow, nextLevel } from './odin-dof.mjs';
import { WEATHER, boundary, environment, segmentAt, weatherOfSegment } from './odin-gfx-sky.mjs';
import { BLUR_FS } from './odin-gfx-glsl.mjs';
import { COMP_FS, DROPS_FS, GLASS_VS } from './odin-glass-glsl.mjs';

export const GLASS = Object.freeze({
  rampMs: 2 * 60e3, dryMs: 3 * 60e3, // 開始下雨後 2 分鐘水點長滿；轉晴後 3 分鐘乾
  scale: 1.35, centre: 0.5, centreRefract: 0.3, refract: 0.06, // 水滴大小、中央角色區保留多少水滴／折射、折射強度（畫面 uv；著色器裡再夾上限）
  settleMs: 3000, windowMs: 5000, envMs: 1000, // 換圖後幾毫秒不量降級（odin-gfx settleMs）、降級窗、環境幾毫秒算一次
  wipe: false, // G3 擦痕上線前：玻璃不搶手指（claims 一律 false），拖曳照原廠轉鏡頭
});
export const LEVEL = Object.freeze({ FULL: 1, LITE: 2, NONE: 3 });
export const STRENGTH = Object.freeze({ off: 0, light: 0.5, std: 1 }); // 使用者 12/09 ⑤：關／淡／標準
const clamp01 = x => Math.min(1, Math.max(0, x));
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

// 這一刻玻璃要畫什麼：rain 雨量（0～1）、wet 留在玻璃上的水、k 強度、on 要不要跑後製（沒東西＝成本 0）。
// env：odin-gfx-sky environment()；vendor：伺服器送了原廠 EF_RAIN（地圖旗標）；strength：關／淡／標準；forced：診斷強制 { wet }。
export function glassParams(env, wet, { vendor = false, strength = STRENGTH.std } = {}) {
  if (!env || env.indoor || !(strength > 0)) return { rain: 0, wet: 0, k: 0, on: false };
  const rain = Math.max(clamp01(env.weather?.rain ?? 0), vendor ? 1 : 0), w = Math.max(clamp01(wet), rain > 0 ? clamp01(rain) : 0);
  return { rain, wet: w, k: Math.min(1, strength), on: rain > 0.005 || w > 0.005 };
}

// 使用者 12/09 ①：手指起點落在玻璃有霧／水的地方＝只擦、不轉鏡頭；乾淨的地方拖曳照原廠轉鏡頭。p：glassParams 的結果；wiped(x, y)：那一點剛擦過
// （G3 的擦痕圖；擦乾淨的地方回 true）；wipe：擦痕功能開了沒（G1 關：一律不搶）。
export function claims(p, { wipe = GLASS.wipe, wiped = () => false, x = 0, y = 0 } = {}) {
  return Boolean(wipe && p?.on && Math.max(p.rain, p.wet) > 0.2 && !wiped(x, y));
}

// Legacy pieces: gl, PostProcess, Damage（Renderer/Effects/Damage.js）、createProgram（WebGL.createShaderProgram）。enabled()：畫面增強設定；
// strength()：關／淡／標準；standDown()：Legacy 排在我們前面的 VerticalFlip／Blind／效能模式（odin-dof 同一組）；hero()：主角在畫面的 uv（y 向上）；
// map()：目前地圖名；clock()：伺服器時刻 ms；vendorRain()：原廠 EF_RAIN 開著；now()：單調時鐘。
export function installGlass({ gl, PostProcess, Damage, createProgram, enabled = () => true, strength = () => STRENGTH.std, standDown = () => false,
  hero = () => [0.5, 0.5], map = () => '', clock = () => Date.now(), vendorRain = () => false, now = () => performance.now() }) {
  const P = { blur: createProgram(gl, GLASS_VS, BLUR_FS), drops: createProgram(gl, GLASS_VS, DROPS_FS), comp: createProgram(gl, GLASS_VS, COMP_FS) };
  const quad = gl.createBuffer(); gl.bindBuffer(gl.ARRAY_BUFFER, quad); gl.bufferData(gl.ARRAY_BUFFER, new Float32Array([-1, -1, 1, -1, -1, 1, -1, 1, 1, -1, 1, 1]), gl.STATIC_DRAW); gl.bindBuffer(gl.ARRAY_BUFFER, null);
  const target = (w, h) => {
    const tex = gl.createTexture(); gl.bindTexture(gl.TEXTURE_2D, tex); gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGBA8, w, h, 0, gl.RGBA, gl.UNSIGNED_BYTE, null);
    for (const [k, v] of [[gl.TEXTURE_MIN_FILTER, gl.LINEAR], [gl.TEXTURE_MAG_FILTER, gl.LINEAR], [gl.TEXTURE_WRAP_S, gl.CLAMP_TO_EDGE], [gl.TEXTURE_WRAP_T, gl.CLAMP_TO_EDGE]]) gl.texParameteri(gl.TEXTURE_2D, k, v);
    const fb = gl.createFramebuffer(); gl.bindFramebuffer(gl.FRAMEBUFFER, fb); gl.framebufferTexture2D(gl.FRAMEBUFFER, gl.COLOR_ATTACHMENT0, gl.TEXTURE_2D, tex, 0);
    gl.bindTexture(gl.TEXTURE_2D, null); return { tex, fb, w, h };
  };
  let T = null; // { a, b 模糊兩張, d 水滴場, div }
  const free = () => { if (T) for (const t of [T.a, T.b, T.d]) { gl.deleteTexture(t.tex); gl.deleteFramebuffer(t.fb); } T = null; };
  const ensure = (W, H, div) => {
    const w = Math.max(1, Math.round(W / div)), h = Math.max(1, Math.round(H / div));
    if (T && T.d.w === w && T.d.h === h) return T;
    free(); T = { a: target(w, h), b: target(w, h), d: target(w, h), div }; return T;
  };
  const draw = p => { gl.bindBuffer(gl.ARRAY_BUFFER, quad); gl.enableVertexAttribArray(p.attribute.aPosition); gl.vertexAttribPointer(p.attribute.aPosition, 2, gl.FLOAT, false, 0, 0); gl.drawArrays(gl.TRIANGLES, 0, 6); };

  let level = LEVEL.FULL, params = { rain: 0, wet: 0, k: 0, on: false }, active = false, env = null, envAt = -Infinity, mapName = '', settle = 0;
  let last = 0, windowFrom = 0, intervals = [], forced = { ms: null, weather: null, wet: null }, frames = 0, drawn = 0, deferred = null;
  function refresh(t) {
    const m = String(map() ?? '').replace(/\.(gat|rsw)$/i, '');
    if (m !== mapName) { mapName = m; settle = t + GLASS.settleMs; envAt = -Infinity; windowFrom = 0; intervals = []; }
    if (t - envAt < GLASS.envMs) return;
    envAt = t;
    const ms = forced.ms ?? clock();
    env = mapName ? environment(mapName, ms, forced.weather) : null;
    const wet = forced.wet ?? (forced.weather ? (rainy(forced.weather) ? 1 : 0) : glassWet(mapName, ms));
    params = glassParams(env, wet, { vendor: Boolean(vendorRain()), strength: Number(strength()) });
  }
  function sample(t) { // 降級量測（odin-dof 同一條規則）：只量玻璃開著的幀；切出頁面回來的長間隔、換圖後 settleMs 不算
    if (active && last && t - last < 1000 && t >= settle) {
      if (!windowFrom) windowFrom = t;
      intervals.push(t - last);
      if (t - windowFrom >= GLASS.windowMs) { level = nextLevel(level, badWindow(intervals)); intervals = []; windowFrom = t; }
    }
    last = t;
  }
  function pass(g, input, out, p, lv) { // 一幀：模糊（FULL）→ 水滴場 → 合成到 out
    const W = g.drawingBufferWidth, H = g.drawingBufferHeight, X = ensure(W, H, lv === LEVEL.FULL ? 4 : 6), t = now();
    const blend = g.isEnabled(g.BLEND), depth = g.isEnabled(g.DEPTH_TEST); g.disable(g.BLEND); g.disable(g.DEPTH_TEST);
    g.activeTexture(g.TEXTURE0);
    if (lv === LEVEL.FULL) {
      g.useProgram(P.blur); g.uniform1i(P.blur.uniform.uTex, 0); g.viewport(0, 0, X.a.w, X.a.h);
      let src = input;
      for (let r = 0; r < 2; r++) for (const [dst, dx, dy] of [[X.a, 1, 0], [X.b, 0, 1]]) {
        g.bindFramebuffer(g.FRAMEBUFFER, dst.fb); g.bindTexture(g.TEXTURE_2D, src); g.uniform2f(P.blur.uniform.uStep, dx * 1.6 / dst.w, dy * 1.6 / dst.h); draw(P.blur); src = dst.tex;
      }
    }
    const h = hero(), u = P.drops.uniform;
    g.useProgram(P.drops); g.bindFramebuffer(g.FRAMEBUFFER, X.d.fb); g.viewport(0, 0, X.d.w, X.d.h);
    g.uniform1f(u.uTime, (t / 1000) % 3600); g.uniform1f(u.uRain, p.rain); g.uniform1f(u.uWet, p.wet); g.uniform1f(u.uAspect, W / Math.max(1, H));
    g.uniform1f(u.uScale, GLASS.scale); g.uniform1f(u.uCenter, GLASS.centre); g.uniform2f(u.uHero, h[0], h[1]); draw(P.drops);
    PostProcess.beforeRenderPass(g, out);
    const c = P.comp.uniform; g.useProgram(P.comp);
    g.activeTexture(g.TEXTURE0); g.bindTexture(g.TEXTURE_2D, input); g.uniform1i(c.uScene, 0);
    g.activeTexture(g.TEXTURE1); g.bindTexture(g.TEXTURE_2D, lv === LEVEL.FULL ? X.b.tex : input); g.uniform1i(c.uBlur, 1);
    g.activeTexture(g.TEXTURE2); g.bindTexture(g.TEXTURE_2D, X.d.tex); g.uniform1i(c.uDrops, 2);
    g.uniform2f(c.uDropStep, 1 / X.d.w, 1 / X.d.h); g.uniform2f(c.uHero, h[0], h[1]); g.uniform2f(c.uLight, 0.0, 1.0);
    g.uniform1f(c.uRefract, GLASS.refract); g.uniform1f(c.uAspect, W / Math.max(1, H)); g.uniform1f(c.uCenterRefract, GLASS.centreRefract); g.uniform1f(c.uK, p.k);
    draw(P.comp);
    g.activeTexture(g.TEXTURE2); g.bindTexture(g.TEXTURE_2D, null); g.activeTexture(g.TEXTURE1); g.bindTexture(g.TEXTURE_2D, null); g.activeTexture(g.TEXTURE0);
    PostProcess.afterRenderPass(g);
    if (blend) g.enable(g.BLEND); if (depth) g.enable(g.DEPTH_TEST);
  }
  // 暖機（logo 期間）：每支程式在 4×4 的暫存目標各畫一次、強度 0，然後放掉。
  {
    const w = target(4, 4), was = gl.getParameter(gl.FRAMEBUFFER_BINDING);
    pass(gl, w.tex, { framebuffer: w.fb, width: 4, height: 4 }, { rain: 0, wet: 0, k: 0, on: true }, LEVEL.FULL);
    free(); gl.deleteTexture(w.tex); gl.deleteFramebuffer(w.fb); gl.bindFramebuffer(gl.FRAMEBUFFER, was);
  }
  const Module = {
    program: () => P.comp,
    isActive() {
      const t = now(); frames++;
      refresh(t);
      active = Boolean(enabled()) && level < LEVEL.NONE && params.on && !standDown();
      sample(t);
      if (!active) free(); // 沒東西：放掉三張目標，場景直接畫到畫面（成本 0）
      return active;
    },
    init() {}, // 程式在安裝時（logo 期間）就建好；換圖重新登記不再編譯
    clean() { free(); },
    render(g, input, out) { drawn = frames; pass(g, input, out, params, level); },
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
    if (deferred) { const a = deferred; deferred = null; g.bindFramebuffer(g.FRAMEBUFFER, null); g.viewport(0, 0, g.drawingBufferWidth, g.drawingBufferHeight); damage.apply(Damage, a); }
    return r;
  };
  return {
    level: () => level,
    params: () => ({ ...params }),
    claims: (x, y) => claims(active ? params : null, { x, y }),
    // 診斷／截圖用：固定時刻、天氣、玻璃濕度（null 回到實際）
    force({ ms = null, weather = null, wet = null } = {}) { forced = { ms: Number.isFinite(ms) ? ms : null, weather: WEATHER[weather] ? weather : null, wet: Number.isFinite(wet) ? clamp01(wet) : null }; envAt = -Infinity; },
    forceLevel(n) { level = n; },
    diagnostics: () => ({ level, active, registered, drawn: drawn === frames, map: mapName, targets: T ? [T.d.w, T.d.h] : null, rain: +params.rain.toFixed(2), wet: +params.wet.toFixed(2), k: params.k, weather: env?.weather?.kind ?? null }),
  };
}
