// G8L-211 畫面增強（設定「畫面增強」，預設開；g211-gfx-style R3 推薦組合 A＋C＋D 上線版，R4）。Legacy 原檔不改，全部掛在 Legacy 自己的入口：
//   A 離線重烘光照：地面著色器原本乘 lightmap.a，換成離線烘的「太陽可見度×太陽色＋天空可見度×天空色」（public/ro/client/gfx-bake/<地圖>.png，
//     scripts/bake-odin-gfx-light.mjs 產生，亮度倍率讓地面平均亮度等於原廠）。沒有烘焙檔的地圖照原廠光照圖。
//   D 雲影＋淡調色：雲的影子只遮太陽那一份光，地面、新影子、角色（Ground.getShadowFactor）同一片雲；調色在地面、模型、精靈的片段著色器尾端。
//   新影子：原廠腳下圓影用 Legacy 自己的開關 Entity.hideShadow 關掉（Entity/EntityRender.js:376），角色與怪物改畫沿太陽反方向拉長的影子。
//   C 會動的光：技能特效那一層的自發光擴散成光場，照亮地面與角色＋泛光（原廠後製模組格式，PostProcess.js:27）；角色迎光邊緣光與受光面（精靈著色器）。
// 注入入口：WebGL.createShaderProgram（Legacy 的 Models 也在這裡注入 OccluderFade，Map/Models.js:100）；每幀入口：Ground.render（MapRenderer.js:333，
//   地面是每幀第一個畫的東西）、EffectManager.render（:390、:403 前後各留一張 1/4 快照）。都是 Legacy 預設匯出物件上的屬性，包一層、原函式照呼叫。
// 降級照 odin-dof.mjs（DESIGN-CINEMA §6.2）：5 秒內超過 10% 的幀 >25 ms 就降一級、不回升：1 全開 → 2 不開 C → 3 原廠影子＋不開 C（A、D 不花執行時間，留著）。
// 效能模式（GraphicsSettings.performanceMode，低階機）直接從第 3 級開始。閒置（4 秒內沒有新特效）C 的後製模組不啟用：場景照原廠直接畫到畫面上。
import { badWindow } from './odin-dof.mjs';
import { BAKE_LIGHT, BAKE_ROOT, BLUR_FS, EMIT_FS, QUAD_VS, SHADOW_FS, SHADOW_VS, SPILL_FS, bakeImageUrl, injectGround, injectModels, injectSpriteBatch } from './odin-gfx-glsl.mjs';

export const GFX = Object.freeze({
  cloud: 0.42, cloudScale: 0.0035, wind: Object.freeze([0.0025, 0.0012]), // 雲：遮掉太陽光的比例、每格幾個雜訊單位、每秒飄多少
  grade: 0.6, rim: 0.7, side: 0.14, rimColor: Object.freeze([1.0, 0.86, 0.62]), // 調色強度、邊緣光、受光面
  shadow: 0.9, shadowHeight: 2.0, maxShadows: 96, // 新影子濃度、標準身高（格）、一幀最多幾個
  spill: 2.4, glow: 0.35, holdMs: 4000, settleMs: 3000, // 技能光照亮、泛光、最後一個特效出現後 C 留多久、換圖後幾毫秒不量降級（載圖卡頓不算）
  cpuRes: 256, // 給角色明暗用的烘焙 CPU 縮圖（烘焙檔位置：odin-gfx-glsl.mjs BAKE_ROOT）
});
// R5：第 4 級＝全部還給原廠。R4 以為 A／D「不花執行時間」，但手機條件（CPU 4×）同頁開關對照，烘焙光＋雲影＋調色開著時
// 主執行緒等 GPU 的時間（Profiler 的 (program)）多 30～45%（proto/r5/out/ab-*、prof-hub-*）；第 3 級量起來還是慢，就照同一條規則再降一級。
export const LEVEL = Object.freeze({ FULL: 1, NO_LIGHT: 2, LEGACY_SHADOW: 3, LEGACY: 4 });

// 這一刻哪幾樣開著（on：設定開關；level：降級等級）。A、D 不花執行時間，開關開著就開。
export function parts(on, level) {
  const any = on && level < LEVEL.LEGACY;
  return { bake: any, cloud: any, grade: any, newShadow: any && level < LEVEL.LEGACY_SHADOW, light: any && level === LEVEL.FULL };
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
// 雜訊（雲）：256² 數值雜訊，GPU 與 CPU 同一份（角色明暗要和地上的雲影一致）。
export function noiseTable(n = 256) { const d = new Uint8Array(n * n); let s = 12345; for (let i = 0; i < d.length; i++) { s = (s * 1103515245 + 12345) >>> 0; d[i] = s >>> 24; } return d; }
export function sampleRepeat(table, n, u, v) { // 和 GPU LINEAR＋REPEAT 一樣（texel 中心在 +0.5）
  const x = u * n - 0.5, y = v * n - 0.5, x0 = Math.floor(x), y0 = Math.floor(y), fx = x - x0, fy = y - y0, at = (i, j) => table[((j % n + n) % n) * n + ((i % n + n) % n)] / 255;
  return (at(x0, y0) * (1 - fx) + at(x0 + 1, y0) * fx) * (1 - fy) + (at(x0, y0 + 1) * (1 - fx) + at(x0 + 1, y0 + 1) * fx) * fy;
}
const smooth = (a, b, x) => { const t = Math.min(Math.max((x - a) / (b - a), 0), 1); return t * t * (3 - 2 * t); };
// 雲的濃淡表（R5）：三層雜訊（×1、×2、×5，整數倍才能無縫重複）先疊好再過 smoothstep，存成一張 256² 表；GPU 每個地面像素只取 1 次
// （R4 每像素取 3 次＋smoothstep：手機條件下同頁開關對照，開著的主執行緒長任務多 30～45%，proto/r5/out/ab-*）。CPU 和 GPU 用同一張表。
export function cloudTable(base = noiseTable(), n = 256) {
  const d = new Uint8Array(n * n);
  for (let j = 0; j < n; j++) for (let i = 0; i < n; i++) {
    const u = (i + 0.5) / n, v = (j + 0.5) / n, f = (k, o) => sampleRepeat(base, n, u * k + o, v * k + o);
    d[j * n + i] = Math.round(smooth(0.40, 0.66, f(1, 0) * 0.62 + f(2, 0.37) * 0.28 + f(5, 0.11) * 0.10) * 255);
  }
  return d;
}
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
// 雲在整片地上的平均透光（同一張雜訊表，64² 格取樣）
export function cloudMean(table, amount = GFX.cloud) {
  let s = 0; const n = 64; for (let j = 0; j < n; j++) for (let i = 0; i < n; i++) s += cloudAt(table, i / n / GFX.cloudScale, j / n / GFX.cloudScale, [0, 0], amount);
  return s / (n * n);
}

// 我們要還原的幾個 GL 狀態：在 gl 上包一層記下來，不用 gl.getParameter 查（Chrome 的 getParameter 要和 GPU 程序同步：R4 實量手機 4 倍降速下
// 每幀約 2.7 ms，是整個畫面增強最大的成本）。只記值、照原樣呼叫，Legacy 的行為不變。初值在安裝時查一次。
export function trackGlState(gl) {
  const s = { fb: gl.getParameter(gl.FRAMEBUFFER_BINDING), program: gl.getParameter(gl.CURRENT_PROGRAM), buffer: gl.getParameter(gl.ARRAY_BUFFER_BINDING),
    viewport: [...(gl.getParameter(gl.VIEWPORT) ?? [0, 0, 0, 0])], blend: [gl.BLEND_SRC_RGB, gl.BLEND_DST_RGB, gl.BLEND_SRC_ALPHA, gl.BLEND_DST_ALPHA].map(k => gl.getParameter(k)), depthMask: gl.getParameter(gl.DEPTH_WRITEMASK) ?? true };
  // 固定參數個數（Legacy 每幀呼叫上百次，不配置 rest 陣列）；屬性名寫死（P-GUARD 把 x[name](…) 當成動態呼叫）
  const bindFramebuffer = gl.bindFramebuffer.bind(gl), useProgram = gl.useProgram.bind(gl), bindBuffer = gl.bindBuffer.bind(gl), viewport = gl.viewport.bind(gl);
  const blendFunc = gl.blendFunc.bind(gl), blendFuncSeparate = gl.blendFuncSeparate.bind(gl), depthMask = gl.depthMask.bind(gl);
  gl.bindFramebuffer = (t, fb) => { if (t !== gl.READ_FRAMEBUFFER) s.fb = fb; bindFramebuffer(t, fb); };
  gl.useProgram = p => { s.program = p; useProgram(p); };
  gl.bindBuffer = (t, b) => { if (t === gl.ARRAY_BUFFER) s.buffer = b; bindBuffer(t, b); };
  gl.viewport = (x, y, w, h) => { const v = s.viewport; v[0] = x; v[1] = y; v[2] = w; v[3] = h; viewport(x, y, w, h); };
  gl.blendFunc = (a, b) => { const v = s.blend; v[0] = v[2] = a; v[1] = v[3] = b; blendFunc(a, b); };
  gl.blendFuncSeparate = (a, b, c, d) => { const v = s.blend; v[0] = a; v[1] = b; v[2] = c; v[3] = d; blendFuncSeparate(a, b, c, d); };
  gl.depthMask = m => { s.depthMask = m; depthMask(m); };
  return s;
}

// Legacy pieces: { gl, WebGL, Ground, EffectManager, EntityManager, Entity, Altitude, PostProcess, GraphicsSettings, MapRenderer, sources: { groundVs, groundFs,
// modelsFs, spriteFs } }; enabled(): the setting; standDown(): a Legacy pass after ours is active (as odin-dof); hero(): Session.Entity; now(): ms clock.
export function installGfx({ gl, WebGL, Ground, EffectManager, EntityManager, Entity, Altitude, PostProcess, GraphicsSettings, MapRenderer, sources,
  enabled = () => true, standDown = () => false, hero = () => null, now = () => performance.now(), fetchJson = url => fetch(url).then(r => (r.ok ? r.json() : null)), fetchBlob = url => fetch(url).then(r => { if (!r.ok) throw new Error(`HTTP ${r.status}`); return r; }) }) {
  const programs = {}, loc = new Map(), table = cloudTable(), comp = 1 / cloudMean(table), glState = trackGlState(gl);
  const uni = (p, name) => { let m = loc.get(p); if (!m) loc.set(p, m = new Map()); if (!m.has(name)) m.set(name, gl.getUniformLocation(p, name)); return m.get(name); };
  // 值沒變就不送（每個 GL 呼叫在手機上都算錢；每幀會變的只有雲的位移與鏡頭轉向）。uniform 是程式自己的狀態，送過就一直在。
  const sent = new Map(), put = (p, name, fn, ...v) => { const k = v.join(); let m = sent.get(p); if (!m) sent.set(p, m = new Map()); if (m.get(name) !== k) { m.set(name, k); fn.call(gl, uni(p, name), ...v); } }; // fn：gl.uniform1f 這類
  // 1) 著色器注入：Legacy 編譯這三支時換成注入版（第一次載圖前就要裝好：Ground／Models 只編一次）
  const create = WebGL.createShaderProgram;
  WebGL.createShaderProgram = function (g, vs, fs) {
    let kind = null, v = vs, f = fs;
    if (vs === sources.groundVs && fs === sources.groundFs) { const x = injectGround(vs, fs); if (x) { kind = 'ground'; v = x.vs; f = x.fs; } }
    else if (fs === sources.modelsFs) { const x = injectModels(fs); if (x) { kind = 'models'; f = x; } }
    else if (fs === sources.spriteFs) { const x = injectSpriteBatch(fs); if (x) { kind = 'sprite'; f = x; } }
    let p;
    try { p = create.call(this, g, v, f); } catch (error) { if (!kind) throw error; kind = null; p = create.call(this, g, vs, fs); } // 注入版編不過：用原文
    if (kind) programs[kind] = p;
    return p;
  };
  const tex2d = (w, h, data, fmt = gl.RGBA, ifmt = gl.RGBA8, wrap = gl.CLAMP_TO_EDGE) => {
    const t = gl.createTexture(); gl.bindTexture(gl.TEXTURE_2D, t); gl.pixelStorei(gl.UNPACK_ALIGNMENT, 1);
    gl.texImage2D(gl.TEXTURE_2D, 0, ifmt, w, h, 0, fmt, gl.UNSIGNED_BYTE, data ?? null); gl.pixelStorei(gl.UNPACK_ALIGNMENT, 4);
    for (const [k, x] of [[gl.TEXTURE_MIN_FILTER, gl.LINEAR], [gl.TEXTURE_MAG_FILTER, gl.LINEAR], [gl.TEXTURE_WRAP_S, wrap], [gl.TEXTURE_WRAP_T, wrap]]) gl.texParameteri(gl.TEXTURE_2D, k, x);
    gl.bindTexture(gl.TEXTURE_2D, null); return t;
  };
  const noise = tex2d(256, 256, table, gl.RED, gl.R8, gl.REPEAT);
  // 2) 烘焙檔：換圖時（Ground.init）查 manifest，有這張圖就載入；載好之前照原廠
  let manifest = null, bake = null, mapName = '';
  const init = Ground.init;
  Ground.init = function (g, data) {
    const r = init.apply(this, arguments);
    mapName = String(MapRenderer.currentMap || '').replace(/\.(gat|rsw)$/i, '');
    if (bake?.texture) g.deleteTexture(bake.texture);
    bake = null; last = 0; windowFrom = 0; intervals = []; settle = now() + GFX.settleMs;
    void loadBake(mapName);
    return r;
  };
  async function loadBake(name) {
    try {
      manifest ??= await fetchJson(`${BAKE_ROOT}manifest.json`).catch(() => null) ?? { maps: {} };
      const entry = manifest.maps?.[name];
      if (!entry || name !== mapName || level >= LEVEL.LEGACY) return; // 已退回原廠：不載（不佔下載後的解碼、上傳與顯示卡記憶體）
      // R5：瀏覽器背景執行緒解碼（含縮成 CPU 縮圖），主執行緒只上傳；上傳和讀縮圖分兩個工作。R4 的 Image＋texImage2D＋2048² 畫布縮圖
      // 在手機條件（CPU 4×）是一個 0.8～1.1 秒的長任務（proto/r5/cache-local-*.json）。同一個網址（bakeImageUrl），預載過就從 HTTP 快取拿。
      const blob = await (await fetchBlob(bakeImageUrl(entry))).blob(), opt = { premultiplyAlpha: 'none', colorSpaceConversion: 'none' };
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
    } catch { bake = null; } // 沒有檔或解不開：照原廠
  }
  const bakeAt = (x, z) => { // CPU 取烘焙值（角色明暗用）
    const r = bake.entry.rect, n = GFX.cpuRes, i = Math.min(n - 1, Math.max(0, Math.floor((x - r[0]) / r[2] * n))), j = Math.min(n - 1, Math.max(0, Math.floor((z - r[1]) / r[3] * n))), k = (j * n + i) * 4;
    return [bake.cpu[k] / 255, bake.cpu[k + 1] / 255, bake.cpu[k + 2] / 255 * 2];
  };
  // 3) 狀態：設定、降級、雲的位置
  let level = GraphicsSettings.performanceMode ? LEVEL.LEGACY_SHADOW : LEVEL.FULL, state = parts(false, level), last = 0, windowFrom = 0, intervals = [], settle = 0;
  let lastEffect = -Infinity, cloudOffset = [0, 0], light = null, frame = 0;
  const shadowWas = Entity.prototype.hideShadow;
  const add = EffectManager.add;
  EffectManager.add = function () { lastEffect = now(); return add.apply(this, arguments); };
  // 角色明暗：原廠用光照圖平均（Ground.getShadowFactor，EntityRender.js:301）；有烘焙檔時換成同一點的新光照（含雲）
  const shadowFactor = Ground.getShadowFactor;
  Ground.getShadowFactor = function (x, y) {
    if (!state.bake || !bake || !light) return shadowFactor.call(this, x, y);
    const s = bakeAt(x + 0.5, y + 0.5), col = bakeColors(bake.entry, light, comp), cl = cloudAt(table, x + 0.5, y + 0.5, cloudOffset);
    return Math.min(1, Math.max(0.6, (lum(col.sun) * s[0] * cl + lum(col.sky) * s[1]) * s[2])); // 不比原廠最暗處更暗（樹下的角色還要看得清楚）
  };
  // 4) 每幀：Ground.render 是每幀第一個畫的東西
  const shadowP = WebGL.createShaderProgram.call(WebGL, gl, SHADOW_VS, SHADOW_FS);
  const shadowVao = gl.createVertexArray(), shadowBuf = gl.createBuffer(), verts = new Float32Array(GFX.maxShadows * 6 * 6);
  gl.bindVertexArray(shadowVao); gl.bindBuffer(gl.ARRAY_BUFFER, shadowBuf); gl.bufferData(gl.ARRAY_BUFFER, verts.byteLength, gl.DYNAMIC_DRAW);
  for (const [name, size, off] of [['aPos', 3, 0], ['aLocal', 3, 12]]) { const a = gl.getAttribLocation(shadowP, name); gl.enableVertexAttribArray(a); gl.vertexAttribPointer(a, size, gl.FLOAT, false, 24, off); }
  gl.bindVertexArray(null); gl.bindBuffer(gl.ARRAY_BUFFER, null);
  function lightUniforms(p) {
    const has = Boolean(state.bake && bake), col = has ? bakeColors(bake.entry, light, comp) : { sun: [0, 0, 0], sky: [0, 0, 0] };
    put(p, 'uG211On', gl.uniform1f, state.bake || state.cloud ? 1 : 0); put(p, 'uG211HasBake', gl.uniform1f, has ? 1 : 0);
    put(p, 'uG211Rect', gl.uniform4f, ...(has ? bake.entry.rect : [0, 0, 1, 1])); put(p, 'uG211Cloud', gl.uniform4f, state.cloud ? GFX.cloud : 0, GFX.cloudScale, ...cloudOffset);
    put(p, 'uG211Comp', gl.uniform1f, state.cloud ? 1 / (1 - 0.6 * (1 - 1 / comp)) : 1); put(p, 'uG211Sun', gl.uniform3f, ...col.sun); put(p, 'uG211Sky', gl.uniform3f, ...col.sky);
    put(p, 'uG211Bake', gl.uniform1i, 3); put(p, 'uG211Noise', gl.uniform1i, 4);
  }
  // 單元 3／4 Legacy 沒用（它用 0～2 與精靈圖集 5～7，SpriteAtlas.js:32-34）：綁一次留著，換貼圖才重綁（刪掉的貼圖 GL 會自己解綁）
  let boundBake;
  const bindLight = () => {
    const t = bake?.texture ?? null;
    if (t === boundBake) return;
    boundBake = t; gl.activeTexture(gl.TEXTURE3); gl.bindTexture(gl.TEXTURE_2D, t); gl.activeTexture(gl.TEXTURE4); gl.bindTexture(gl.TEXTURE_2D, noise); gl.activeTexture(gl.TEXTURE0);
  };
  function step(modelView, L) {
    const t = now(), on = Boolean(enabled());
    if (on && last && t - last < 1000 && t >= settle) { // 降級量測（odin-dof 同一條規則）；切出頁面回來的長間隔不算
      if (!windowFrom) windowFrom = t;
      intervals.push(t - last);
      if (t - windowFrom >= 5000) { if (badWindow(intervals) && level < LEVEL.LEGACY) level++; intervals = []; windowFrom = t; } // odin-dof nextLevel 同一條，只是多一級
    }
    last = t; frame++; post.register();
    state = parts(on, level);
    if (level >= LEVEL.LEGACY && bake?.texture) { gl.deleteTexture(bake.texture); bake = null; } // 退回原廠：放掉烘焙貼圖（約 21 MB 含 mipmap）
    light = L; cloudOffset = [GFX.wind[0] * t / 1000 % 1, GFX.wind[1] * t / 1000 % 1];
    Entity.prototype.hideShadow = state.newShadow ? true : shadowWas; // 原廠開關（Entity.js:654 預設 false）
    const prev = glState.program;
    if (programs.ground) { gl.useProgram(programs.ground); lightUniforms(programs.ground); put(programs.ground, 'uG211Grade', gl.uniform1f, state.grade ? GFX.grade : 0); }
    if (programs.models && sent.get(programs.models)?.get('uG211Grade') !== String(state.grade ? GFX.grade : 0)) { gl.useProgram(programs.models); put(programs.models, 'uG211Grade', gl.uniform1f, state.grade ? GFX.grade : 0); }
    if (programs.sprite) {
      const p = programs.sprite, m = modelView, v = [m[0] * L[0] + m[4] * L[1] + m[8] * L[2], m[1] * L[0] + m[5] * L[1] + m[9] * L[2]], n = Math.hypot(...v) || 1;
      gl.useProgram(p); put(p, 'uG211Grade', gl.uniform1f, state.grade ? GFX.grade : 0);
      put(p, 'uG211Rim', gl.uniform4f, v[0] / n, v[1] / n, state.light ? GFX.rim : 0, state.light ? GFX.side : 0); put(p, 'uG211RimColor', gl.uniform3f, ...GFX.rimColor);
    }
    gl.useProgram(prev);
  }
  function drawShadows(modelView, projection, L) {
    if (!state.newShadow) return;
    const ref = hero()?.boundingRect, refH = ref && ref.y2 - ref.y1 > 4 ? ref.y2 - ref.y1 : 0;
    let n = 0;
    EntityManager.forEach(e => {
      if (n >= GFX.maxShadows) return false;
      if (!castsShadow(e)) return;
      const r = e.boundingRect, h = r ? r.y2 - r.y1 : 0;
      const { dir, len, width } = shadowShape(L, refH && h > 0 ? h / refH : 1);
      const cx = e.position[0] + 0.5, cz = e.position[1] + 0.5, px = -dir[1], pz = dir[0];
      const corner = (u, v) => { const x = cx + dir[0] * u * len + px * v * width, z = cz + dir[1] * u * len + pz * v * width; return [x, -Altitude.getCellHeight(x - 0.5, z - 0.5) - 0.05, z, u, v, GFX.shadow]; };
      const q = [corner(-0.35, -1), corner(1, -1), corner(1, 1), corner(-0.35, 1)];
      for (let i = 0; i < 6; i++) verts.set(q[[0, 1, 2, 0, 2, 3][i]], (n * 6 + i) * 6);
      n++;
    });
    if (!n) return;
    const blend = gl.isEnabled(gl.BLEND), mask = glState.depthMask, func = [...glState.blend];
    gl.useProgram(shadowP);
    gl.uniformMatrix4fv(uni(shadowP, 'uModelViewMat'), false, modelView); gl.uniformMatrix4fv(uni(shadowP, 'uProjectionMat'), false, projection);
    lightUniforms(shadowP); bindLight();
    gl.bindVertexArray(shadowVao); gl.bindBuffer(gl.ARRAY_BUFFER, shadowBuf); gl.bufferSubData(gl.ARRAY_BUFFER, 0, verts, 0, n * 36);
    gl.enable(gl.BLEND); gl.blendFuncSeparate(gl.ZERO, gl.ONE_MINUS_SRC_ALPHA, gl.ZERO, gl.ONE); gl.depthMask(false);
    gl.drawArrays(gl.TRIANGLES, 0, n * 6);
    gl.bindVertexArray(null); gl.bindBuffer(gl.ARRAY_BUFFER, null);
    gl.blendFuncSeparate(...func); gl.depthMask(mask); if (!blend) gl.disable(gl.BLEND);
  }
  const render = Ground.render;
  Ground.render = function (g, modelView, projection, normalMat, fog, mapLight) {
    const L = mapLight.direction; // MapRenderer.js:489-503（指向太陽，上方是 -y）
    step(modelView, L);
    if (programs.ground) bindLight();
    const r = render.apply(this, arguments);
    drawShadows(modelView, projection, L);
    return r;
  };
  // 5) C 技能光：原廠後製模組（odin-dof.mjs 同一套接法）＋特效前後快照
  const post = installLightPass({ gl, glState, WebGL, PostProcess, EffectManager, active: () => state.light && now() - lastEffect < GFX.holdMs && !standDown() });
  return {
    level: () => level,
    diagnostics: () => ({ on: state.bake, level, parts: { ...state }, map: mapName, bake: bake ? { gain: bake.entry.gain, res: bake.entry.res } : null, programs: Object.keys(programs), light: post.diagnostics(), effectAgeMs: Math.round(Math.min(now() - lastEffect, 1e9)), standDown: Boolean(standDown()), frame }),
    forceLevel(n) { level = n; },
  };
}

function installLightPass({ gl, glState, WebGL, PostProcess, EffectManager, active }) {
  const prog = fs => WebGL.createShaderProgram.call(WebGL, gl, QUAD_VS, fs);
  let emitP = null, blurP = null, spillP = null, quad = null, targets = null, on = false, frameFx = -1, frames = 0;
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
  const snap = (fb, t) => { gl.bindFramebuffer(gl.READ_FRAMEBUFFER, fb); gl.bindFramebuffer(gl.DRAW_FRAMEBUFFER, t.fb); gl.blitFramebuffer(0, 0, gl.canvas.width, gl.canvas.height, 0, 0, t.w, t.h, gl.COLOR_BUFFER_BIT, gl.LINEAR); gl.bindFramebuffer(gl.FRAMEBUFFER, fb); };
  // 特效那一層的自發光：EffectManager.render 前後各一張 1/4 快照取差值。只取角色之後那一次（MapRenderer.js:403，技能光在這層；:390 是角色腳下那層），
  // 而且隔幀更新（光場是 1/16 的大模糊，30 Hz 看不出差）：手機每幀 CPU 才壓得進 3 ms（R4 實量）。沒更新的幀沿用上一張模糊結果。
  const fxRender = EffectManager.render;
  EffectManager.render = function (g, modelView, projection, fog, tick, beforeEntities) {
    const fb = on && !beforeEntities && frames % 2 === 0 ? glState.fb : null;
    if (!fb) return fxRender.apply(this, arguments);
    const T = ensure(gl.canvas.width, gl.canvas.height);
    frameFx = frames; gl.bindFramebuffer(gl.FRAMEBUFFER, T.emit.fb); gl.clearColor(0, 0, 0, 0); gl.clear(gl.COLOR_BUFFER_BIT); gl.bindFramebuffer(gl.FRAMEBUFFER, fb);
    snap(fb, T.before);
    const r = fxRender.apply(this, arguments);
    const after = [gl.isEnabled(gl.BLEND), gl.isEnabled(gl.DEPTH_TEST), glState.program, glState.buffer, [...glState.viewport], [...glState.blend], glState.depthMask];
    snap(fb, T.after);
    gl.bindFramebuffer(gl.FRAMEBUFFER, T.emit.fb); gl.viewport(0, 0, T.emit.w, T.emit.h); gl.disable(gl.DEPTH_TEST); gl.enable(gl.BLEND); gl.blendFunc(gl.ONE, gl.ONE);
    gl.useProgram(emitP); gl.activeTexture(gl.TEXTURE0); gl.bindTexture(gl.TEXTURE_2D, T.before.tex); gl.uniform1i(emitP.uniform.uBefore, 0);
    gl.activeTexture(gl.TEXTURE1); gl.bindTexture(gl.TEXTURE_2D, T.after.tex); gl.uniform1i(emitP.uniform.uAfter, 1); draw(emitP);
    gl.bindTexture(gl.TEXTURE_2D, null); gl.activeTexture(gl.TEXTURE0); gl.bindTexture(gl.TEXTURE_2D, null);
    // 還原 Legacy 的狀態（特效畫完時的樣子）
    gl.bindFramebuffer(gl.FRAMEBUFFER, fb); gl.viewport(...after[4]); gl.blendFuncSeparate(...after[5]); gl.depthMask(after[6]);
    if (after[0]) gl.enable(gl.BLEND); else gl.disable(gl.BLEND); if (after[1]) gl.enable(gl.DEPTH_TEST); else gl.disable(gl.DEPTH_TEST);
    gl.useProgram(after[2]); gl.bindBuffer(gl.ARRAY_BUFFER, after[3]);
    return r;
  };
  const Module = {
    program: () => spillP,
    isActive: () => { frames++; on = Boolean(active()); if (!on) free(); return on; },
    init(g) {
      emitP = prog(EMIT_FS); blurP = prog(BLUR_FS); spillP = prog(SPILL_FS);
      quad = g.createBuffer(); g.bindBuffer(g.ARRAY_BUFFER, quad); g.bufferData(g.ARRAY_BUFFER, new Float32Array([-1, -1, 1, -1, -1, 1, -1, 1, 1, -1, 1, 1]), g.STATIC_DRAW);
    },
    clean() { free(); },
    render(g, input, out) {
      const T = targets, blend = g.isEnabled(g.BLEND), depth = g.isEnabled(g.DEPTH_TEST); // Legacy 只在 init 開一次，下一幀還要用（不還原＝水面蓋過地面）
      if (T && frameFx === frames) { // 寬光場 1/16、窄泛光 1/4，各一次水平＋垂直模糊（只在光場有更新的那幀）
        g.disable(g.BLEND); g.disable(g.DEPTH_TEST); g.useProgram(blurP); g.activeTexture(g.TEXTURE0); g.uniform1i(blurP.uniform.uTex, 0);
        for (const [src, dst, dx, dy, r] of [[T.emit, T.w1, 1, 0, 1.5], [T.w1, T.w2, 0, 1, 1.5], [T.emit, T.q2, 1, 0, 1.6], [T.q2, T.before, 0, 1, 1.6]]) {
          g.bindFramebuffer(g.FRAMEBUFFER, dst.fb); g.viewport(0, 0, dst.w, dst.h); g.bindTexture(g.TEXTURE_2D, src.tex);
          g.uniform2f(blurP.uniform.uStep, dx * r / src.w, dy * r / src.h); draw(blurP);
        }
      }
      PostProcess.beforeRenderPass(g, out);
      g.useProgram(spillP);
      g.activeTexture(g.TEXTURE0); g.bindTexture(g.TEXTURE_2D, input); g.uniform1i(spillP.uniform.uScene, 0);
      g.activeTexture(g.TEXTURE1); g.bindTexture(g.TEXTURE_2D, T ? T.w2.tex : input); g.uniform1i(spillP.uniform.uWide, 1);
      g.activeTexture(g.TEXTURE2); g.bindTexture(g.TEXTURE_2D, T ? T.before.tex : input); g.uniform1i(spillP.uniform.uGlow, 2);
      g.uniform2f(spillP.uniform.uGain, T ? GFX.spill : 0, T ? GFX.glow : 0);
      draw(spillP);
      g.activeTexture(g.TEXTURE2); g.bindTexture(g.TEXTURE_2D, null); g.activeTexture(g.TEXTURE1); g.bindTexture(g.TEXTURE_2D, null); g.activeTexture(g.TEXTURE0);
      PostProcess.afterRenderPass(g);
      if (blend) g.enable(g.BLEND); if (depth) g.enable(g.DEPTH_TEST);
    },
  };
  // Legacy 換圖時 PostProcess.clean 清空模組清單（PostProcess.js:195-198），載完再登記自己的（MapRenderer.js:627 registerPostProcessModules）；
  // 我們在下一幀（地圖已載完）補登記，排在 Legacy 的最後一個之後（odin-dof 同位置）
  let registered = false;
  const clean = PostProcess.clean;
  PostProcess.clean = function () { registered = false; return clean.apply(this, arguments); };
  return {
    register() { if (!registered) { registered = true; PostProcess.register(Module, gl); } },
    diagnostics: () => ({ active: on, targets: Boolean(targets), registered, fresh: frameFx === frames }),
  };
}
