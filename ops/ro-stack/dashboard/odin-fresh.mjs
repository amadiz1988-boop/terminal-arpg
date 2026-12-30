// G8L-211 河、湖、池塘、護城河（使用者 12/26：「原廠的水都很醜，這不能改嗎」「海跟河、湖、池塘還是不太一樣」）。天氣、日月、天空倒影、淡入淡出、離圖全放掉都是海面那一套（odin-sea.mjs 叫這裡），這裡只有淡水自己的：四類參數、岸邊倒影、畫水面。
// 原廠對照：roBrowserLegacy 每張圖的水是同一種貼圖半透明疊在水底上（Renderer/Map/Water.js），河不流、湖不映東西。
// 四類的數字怎麼來：FRESHWATER-REF.md（真實照片對照）。頂點資料：odin-fresh-mesh.mjs（背景執行緒算好）；著色器：odin-fresh-glsl.mjs。
import { BANK, BEYOND, FRESH_N, LAMP, SUNNY, TORCHES, bankCode, bedCode, freshCode, glowCode, landCode, legsCode, roomCode, tellLegs } from './odin-fresh-glsl.mjs';
import { FRESH_MAPS, FRESH_SHUT } from './odin-fresh-maps.mjs';
import { FRESH_STRIDE } from './odin-fresh-mesh.mjs';
import { SUNK_STRIDE } from './odin-fresh-sunk.mjs';
import { climateOf } from './odin-gfx-sky.mjs';
import { topDown } from './odin-gfx-world.mjs';
import { SEA_SEE, createChunks } from './odin-map-chunks.mjs';
import { AT, mirrorCode } from './odin-sea-glsl.mjs';
import { SKY_SHADERS, airOn, edged, farOwn, farRim, farUniforms } from './odin-sky.mjs';
import { CAUSTIC, FRESH_PACK, fetchWater, takesAstc } from './odin-water-pack.mjs';
export const FRESH = Object.freeze(Object.fromEntries(Object.entries(FRESH_MAPS).flatMap(([kind, maps]) => maps.split(' ').map(name => [name, kind])))); // 哪張圖是哪一類：照地形產生的清單（scripts/gen-odin-fresh-maps.mjs）
// tile 兩層花紋一張鋪幾格；long 順流拉長幾倍；speed 兩層每秒走幾格；pace 波自己起伏多快（1＝照真的水波；靜水慢一點，不會一直閃）；swell 起伏的明暗多明顯；rough 平滑處與細碎處多斜；patch 交替多明顯、一塊多大（順、橫，格）、每秒走幾格；calm 離岸幾格內變平
// body 水自己的顏色、clear 看得多深（格，剩三成七）；shelf 離岸每格看起來再深幾格、最多幾格（原廠的河床多半是平的，只有半格深）；sky 正上方往下看映出幾成天光；bank 岸邊倒影幾成；ring 雨圈多明顯；gale 風大時細碎處再多斜多少；net 晴天陽光照進水裡的光網多明顯；mood 天光一塊濃一塊淡、水色一塊深一塊淺差多少（0＝整片一個樣）；far 岸大約多遠（格），走路時倒影照這個距離挪（mirror）；day 太陽照進水裡把水照亮幾倍、大太陽時看得更深幾成（陰天、下雨、黃昏、夜裡太陽幾乎沒有，這兩個數字就沒作用）；flow 有水流
export const KINDS = Object.freeze({
  river: Object.freeze({ tile: [7, 2.7], long: 1.8, speed: [1.4, 1.1], pace: 1, swell: 4, rough: [0.028, 0.085], patch: [0.9, 46, 15, 0], calm: 1, body: [0.018, 0.108, 0.114], clear: 1.8, shelf: [0.17, 3.2], sky: 0.035, bank: 0.95, ring: 2.2, gale: 0.01, net: 1, mood: 0.5, far: 18, day: [0.35, 0], flow: true }),
  lake: Object.freeze({ tile: [6, 2.1], long: 1, speed: [0.35, 0.28], pace: 0.62, swell: 6, rough: [0.013, 0.036], patch: [1, 60, 34, 0.45], calm: 4, body: [0.016, 0.088, 0.120], clear: 1.5, shelf: [0.14, 4], sky: 0.080, bank: 0.88, ring: 2.6, gale: 0.030, net: 0.5, mood: 0.3, far: 20, day: [0.35, 0], flow: false }),
  pond: Object.freeze({ tile: [5, 1.9], long: 1, speed: [0.10, 0.08], pace: 0.5, swell: 14, rough: [0.005, 0.014], patch: [0.6, 30, 20, 0.15], calm: 3, body: [0.014, 0.090, 0.046], clear: 0.9, shelf: [0.1, 2], sky: 0.045, bank: 1, ring: 3, gale: 0.008, net: 0.4, mood: 0.7, far: 14, day: [1.6, 1.4], flow: false }),
  canal: Object.freeze({ tile: [6, 2.3], long: 1.6, speed: [0.12, 0.10], pace: 0.55, swell: 13, rough: [0.006, 0.020], patch: [0.8, 40, 18, 0.12], calm: 1, body: [0.015, 0.062, 0.054], clear: 0.9, shelf: [0.1, 2], sky: 0.080, bank: 1, ring: 2.6, gale: 0.010, net: 0.5, mood: 0.6, far: 24, day: [1.8, 1.3], flow: false }),
});
// 室內（下水道、城堡、洞窟）：同一種水，沒有天空、太陽、雨、風；室內的池子沒有水草，用湖的藍（冰洞、神殿配綠水不搭）；映的是四周的牆與火把，顏色照那個地方的光（roomCode）
export const ROOMS = Object.freeze(Object.fromEntries(Object.entries(KINDS).map(([kind, look]) => [kind, Object.freeze({ ...look, room: true, body: (kind === 'pond' ? KINDS.lake : look).body.map((v, i) => v * [0.9, 1.15, 1.6][i]), clear: look.clear * 1.9, net: 0.8, gale: 0, day: [0, 0], lamp: 7.5 })])));
// 死者之國、鋼鐵城與礦坑村：原廠的水是看不透的深靛色，換成清水就和那個地方不搭了。波紋與倒影照舊，水色暗、看不深、太陽照不亮
export const GLOOM = Object.freeze(Object.fromEntries(Object.entries(KINDS).map(([kind, look]) => [kind, Object.freeze({ ...look, body: [0.016, 0.026, 0.068], clear: 0.8, net: 0, mood: 0.4, day: [0, 0] })])));
// 火口湖（喀拉喀托，在火山裡面）：原廠的水就是看不透的亮青綠，真的火口湖也是（水裡懸著很細的硫磺粒，把藍綠光散回來）。換成洞窟湖的深藍就不是那個地方了。只換水色與清濁，別的照洞窟的湖
export const CRATER = Object.freeze({ ...ROOMS.lake, body: [0.053, 0.36, 0.31], clear: 1.8, net: 0.3 });
const MURKY = new Set(['niflheim', 'einbroch', 'einbech']), SHUT = new Set(FRESH_SHUT.split(' ')), lookOf = name => (name === 'dew_dun01' ? { lake: CRATER } : climateOf(name) === 'indoor' || SHUT.has(name) ? ROOMS : MURKY.has(name) ? GLOOM : KINDS)[FRESH[name]];
const WIND = [0.8, 0.6], DEEP = 3.3; // 沒有水流的水，花紋順著這個方向走；深到「看得多深」的幾倍就完全看不到底
const best = look => look.clear * (1 + look.day[1]), hard = look => SEA_SEE / (DEEP * best(look)), flat = ([x, z, w, h]) => new Float32Array([2 / w, 0, 0, 0, 0, 0, 1e-4, 0, 0, 2 / h, 0, 0, -2 * x / w - 1, -2 * z / h - 1, 0, 1]); // best：最清的時候看得多深；flat：從正上方看這一塊（odin-gfx-world.mjs topDown 的鏡頭乘上投影）
export const freshAt = name => { const look = lookOf(name); return look ? { kind: FRESH[name], look, level: 0, depthK: hard(look), surf: 0, boat: null } : null; }; // level 等背景執行緒的頂點到了才知道
export const freshMaps = () => Object.fromEntries(Object.keys(FRESH).map(name => { const look = lookOf(name); return [name, { depthK: hard(look), surf: 0, boat: null, fresh: { flow: look.flow, wind: WIND, shelf: look.shelf, clear: DEEP * best(look) } }]; })); // 給背景執行緒（odin-map-chunks.mjs cutPosted）
export const FRESH_UNIT = { uShot: 0, uBank: 20, uPlus: 21, uLand: 23, uShotZ: 24, uBedLit: 26, uPhoto: 27 }; // 淡水自己畫的小圖放第幾格：一張圖不會又是海又是河，用海面空著的那幾格；uShot 用的時候才綁
const { uBank, uPlus, uLand, uShotZ, uBedLit, uPhoto } = FRESH_UNIT, TORCH = 47, SHEETS = { waves: 7, gust: 22, drop: 25 }, WEB = 4, LAND = 256, PHOTO = 128, REFR = 1.2, DARK = [0, 0, 0], TAU = Math.PI * 2, frac = v => v - Math.floor(v), SPREAD = 0.076, SLIP = 0.3; // 素材包的三張放第幾格；光網一張鋪幾格；岸上那張圖多大；水底的光那張圖多大（一點一格，同海面水底的照片）；水底跟著波紋晃多少；波紋圖自己的坡度離散程度（量的；花紋要多斜就除以它）；鏡頭走幾格才重畫一次倒影表

// 海面那邊給的：land 原廠地面、atlas 地面拼圖、link 編程式、canvas 自己畫的小圖、aside 暫時改畫到小圖。Models：岸上的房子與樹（沒有就只映地面）
export function createFresh({ gl, glState, land, atlas = () => null, Models, torches = () => null, loading = () => false, fetch, link, canvas, aside }) {
  const W = new Float32Array(4), T = new Float32Array(TORCHES * 4);
  const F = new Float32Array(FRESH_N * 4), B = new Float32Array(16), K = new Float32Array(12), put = (a, i, x, y, z, w) => { a[i * 4] = x; a[i * 4 + 1] = y; a[i * 4 + 2] = z; a[i * 4 + 3] = w; };
  const grab = look => Promise.all([FRESH_PACK, look?.net ? CAUSTIC : null].map(async e => e && fetchWater(e, takesAstc(gl), { fetch }))).catch(error => ({ error }));
  function load(m, early, mine, fail) { // 素材與程式一起要；頂點隨地圖來（keep）
    const { look } = m.at, make = (key, code) => m.pending.push(m.seas[key] = link(code)), got = m.asked = early ?? grab(look); m.pending.push(m.mirror = link(look.room ? roomCode() : mirrorCode(SKY_SHADERS))); make('land', landCode()); make('bank', bankCode(look.room)); make('bed', bedCode()); make('glow', glowCode()); make('dry', freshCode(look, 0)); if (!look.room) make('wet', freshCode(look, 1)); make('legs', legsCode());
    void got.then(packs => (packs.error ? grab(look) : packs)).then(packs => { if (!mine(got)) return; if (packs.error) fail(packs.error); else m.queue = [...Object.entries(SHEETS).map(([sheet, unit]) => [packs[0], sheet, unit]), ...(look.net ? [[packs[1], 'caustic', CAUSTIC.unit]] : [])]; });
  }
  const blank = () => ({ lit: false, legs: null, tone: null, sun: 1, wet: 0, early: 0, tint: [1, 1, 1], shot: -Infinity, seen: null, drawn: new Float32Array(16) }); // 拍過、畫過的：關掉畫面增強再打開（素材全部重建）就都不算
  // 地圖到了：這張圖的水。火把（原廠清單用完就丟）、泡在水裡的那幾面（sunk，模型到了 odin-sea.mjs 放進來）只有這時候拿得到；換 WebGL 環境時沿用上一份（old）
  const keep = (m, cut, old = null) => { if (!cut?.fresh) return null; m.at.level = cut.level; const fires = old?.fires ?? (m.at.look.room ? (torches() ?? []).filter(e => e.id === TORCH).map(e => [e.pos[0] + cut.size[0] / 2, e.pos[2] + cut.size[1] / 2, 1.9 - e.pos[1] - cut.level]) : []); return { cut, fires, sunk: old?.sunk ?? null, size: cut.size, count: cut.fresh.length * 2 / FRESH_STRIDE, normal: null, fog: null, light: null, beyond: m.at.look.room ? null : m.at.look.body.map(v => v * BEYOND), ...blank() }; }; // beyond：地圖外接著畫的水什麼顏色
  const mesh = (m, data, spec) => { const vao = gl.createVertexArray(), was = glState.buffer, b = gl.createBuffer(); m.vaos.push(vao); m.buffers.push(b); gl.bindVertexArray(vao); gl.bindBuffer(gl.ARRAY_BUFFER, b); gl.bufferData(gl.ARRAY_BUFFER, data, gl.STATIC_DRAW); for (const [at, n, type, stride, off, unit = false] of spec) { gl.enableVertexAttribArray(at); gl.vertexAttribPointer(at, n, type, unit, stride, off); } gl.bindVertexArray(null); gl.bindBuffer(gl.ARRAY_BUFFER, was); return vao; };
  function build(m) { // 素材、程式、頂點都到了
    const f = Object.assign(m.still, blank()); m.data = { size: f.size }; f.vao = mesh(m, f.cut.fresh, [[0, 2, gl.SHORT, FRESH_STRIDE, 0], [5, 1, gl.FLOAT, FRESH_STRIDE, 4], [1, 2, gl.SHORT, FRESH_STRIDE, 8], [2, 4, gl.BYTE, FRESH_STRIDE, 12], [3, 2, gl.UNSIGNED_SHORT, FRESH_STRIDE, 16, true], [4, 4, gl.BYTE, FRESH_STRIDE, 20, true]]); f.chunks = createChunks(f.cut);
    m.face = mesh(m, new Float32Array([-1, -1, 3, -1, -1, 3]), [...new Set([0, gl.getAttribLocation(m.mirror.p, 'aPos')])].map(at => [at, 2, gl.FLOAT, 0, 0]));
    [f.sky, m.fbo] = canvas(m, 19, 128, true); [f.land, f.landFb] = canvas(m, uLand, LAND, true); [, f.bankFb] = canvas(m, uBank, [BANK.w, BANK.h], false); [m.bed, m.bedFb] = canvas(m, uPhoto, PHOTO, false); [f.lamp, f.lampFb] = canvas(m, uBedLit, PHOTO, true); [, f.plusFb] = canvas(m, uPlus, PHOTO, true); put(K, 0, ...f.cut.sheet, 1 / f.cut.sheet[0], 1 / f.cut.sheet[1]); put(K, 2, f.cut.turn, 0, 0, 0);
  }
  // 岸上那張圖：地面、房子、樹從正上方各畫一次（時段、天氣、光都是現在的），再把深度換成「比水面高幾格」
  function survey(m) {
    const f = m.still, n = LAND * 2, view = topDown([0, 0, ...f.size]), pics = [[gl.RGBA8, 0, gl.COLOR_ATTACHMENT0], [gl.DEPTH_COMPONENT24, uShotZ, gl.DEPTH_ATTACHMENT]], fb = gl.createFramebuffer(), was = glState.fb, { p, u } = m.seas.land; gl.bindFramebuffer(gl.FRAMEBUFFER, fb);
    const made = pics.map(([format, unit, at]) => { const t = gl.createTexture(); gl.activeTexture(gl.TEXTURE0 + unit); gl.bindTexture(gl.TEXTURE_2D, t); gl.texStorage2D(gl.TEXTURE_2D, 1, format, n, n); for (const k of [gl.TEXTURE_MIN_FILTER, gl.TEXTURE_MAG_FILTER]) gl.texParameteri(gl.TEXTURE_2D, k, gl.NEAREST); gl.framebufferTexture2D(gl.FRAMEBUFFER, at, gl.TEXTURE_2D, t, 0); return t; }); gl.bindFramebuffer(gl.FRAMEBUFFER, was); gl.activeTexture(gl.TEXTURE0);
    aside(fb, n, 0, () => { gl.enable(gl.DEPTH_TEST); gl.depthMask(true); gl.clearBufferfv(gl.COLOR, 0, [0, 0, 0, 0]); gl.clearBufferfv(gl.DEPTH, 0, [1]); const fog = { ...f.fog, use: false }; land(...view, f.normal, fog, f.light); Models?.render(gl, ...view, f.normal, fog, f.light); gl.disable(gl.DEPTH_TEST); });
    aside(f.landFb, LAND, 0, () => { gl.useProgram(p); gl.activeTexture(gl.TEXTURE0); gl.bindTexture(gl.TEXTURE_2D, made[0]); gl.uniform4f(u.uL, -2e4, 1e4, m.at.level, 1 / BANK.high); gl.bindVertexArray(m.face); gl.drawArrays(gl.TRIANGLES, 0, 3); gl.bindVertexArray(null); });
    gl.activeTexture(gl.TEXTURE0 + uLand); gl.generateMipmap(gl.TEXTURE_2D); gl.activeTexture(gl.TEXTURE0); gl.deleteFramebuffer(fb); for (const t of made) gl.deleteTexture(t); f.tone = [...m.tone]; f.sun = m.air?.sunDim ?? 1; f.wet = m.air?.wet ?? 0; f.shot = m.now; f.early = loading() ? 3 : 0; f.seen = null; // early：拍的時候貼圖、光影還沒到齊，到齊後再過幾格重拍一次；seen：倒影表也要重畫
  }
  function aged(m, { tone, sun, wet }) { // 拍完之後岸上變了多少：時段的顏色、太陽被雲遮掉幾成、地多濕（中途變天，岸上暗了，倒影不能還是大太陽底下的樣子）
    let d = 2 * Math.max(Math.abs((m.air?.sunDim ?? 1) - sun), Math.abs((m.air?.wet ?? 0) - wet)); for (let i = 0; i < 3; i++) d = Math.max(d, Math.abs(m.tone[i] / Math.max(tone[i], 0.02) - 1)); return d;
  }
  // 倒影表：清畫面之前畫，用上一格的鏡頭（從上面看用不到，不畫）；水面照這張表自己的方向查，轉頭時不會拖影。天色變了先照比例調，變多了才重拍岸上。
  // 走路時不必每格重畫：走不到 SLIP 格就沿用，查表的位置照「岸大約在 far 格外」挪過去（frame 的 slide）。量過（每格走 0.11 格，和每格重畫比）：平均差 0.1～0.4／255，畫面自己一格變 7～14
  function mirror(m, U) {
    const f = m.still, e = m.seas.bank; if (!f?.fog || !m.tone || !e?.u || !m.seas.land?.u || m.steep > BANK.steep) return; const due = f.early > 0 && !loading() && --f.early === 0; if (due || !f.tone || (m.now - f.shot > 20000 && aged(m, f) > 0.25)) survey(m);
    const wide = Math.tan(Math.min(m.half * 1.25, 1.3)), { tint: k } = f; for (let i = 0; i < 3; i++) k[i] = (m.tone[i] / Math.max(f.tone[i], 0.02)) ** 2; put(B, 0, U[AT.uEye], U[AT.uEye + 2], Math.max(0.2, U[AT.uEye + 1] - m.at.level), wide); put(B, 1, Math.sin(m.yaw), Math.cos(m.yaw), 1 / f.size[0], 1 / f.size[1]); put(B, 2, k[0], k[1], k[2], m.at.look.bank); put(B, 3, U[AT.uAir], U[AT.uAir + 1], U[AT.uAir + 2], U[AT.uTl + 3]);
    const { drawn: d } = f; if (f.seen && Math.hypot(B[0] - d[0], B[1] - d[1]) < SLIP && Math.abs(B[2] - d[2]) < 0.1 && Math.abs(Math.asin(B[4] * d[5] - B[5] * d[4])) + Math.min(m.half, 1.2) < Math.atan(d[3]) && B[4] * d[4] + B[5] * d[5] > 0 && B.every((v, i) => i < 6 || Math.abs(v - d[i]) < 0.004)) return; d.set(B); if (m.at.look.room) near(f); // 沒走遠、沒轉出表的範圍、天色沒變：還是上一次那張，查表的位置跟著鏡頭挪（frame）
    aside(f.bankFb, [BANK.w, BANK.h], 0, () => { gl.useProgram(e.p); gl.uniform4fv(e.u.uB, B); if (e.u.uFire) gl.uniform4fv(e.u.uFire, T); gl.bindVertexArray(m.face); gl.drawArrays(gl.TRIANGLES, 0, 3); gl.bindVertexArray(null); }); f.seen = [B[4], B[5], 1 / wide];
  }
  const lamps = light => (light ? Math.min(1, [0.3, 0.5, 0.2].reduce((sum, k, i) => sum + k * (light.ambient[i] + 0.6 * light.diffuse[i]), 0)) : 0); // 室內的房子有多亮：泡在水裡的柱子最暗不會低於這個（水底常常沒燈）
  function near(f) { // 最近的幾支火把（主角 25 格外的，原廠也不畫火）
    const list = f.fires.map(p => [p, Math.hypot(p[0] - B[0], p[1] - B[1])]).filter(([, d]) => d < 26).toSorted((a, b) => a[1] - b[1]); T.fill(0); list.slice(0, TORCHES).forEach(([p, d], i) => put(T, i, ...p, Math.min(1, (26 - d) / 6)));
  }
  function room(m) { return m.still?.lit ? { kind: 'room', k: 1, off: 0 } : null; } // 室內的「天空倒影小圖」：一片四周的顏色（roomCode）；水底那張光的小圖有了才畫
  function slopes({ flow, room: indoor, long }, [x, z], hx, hz) { // 兩層花紋讀到的四個數怎麼換成東、北的坡度（室內＝倒影表的橫向、朝前）。甲層順著 [x, z] 拉長 long 倍，乙層轉 25 度、七成五斜；河的甲層照每個地方的流向（著色器 vG）
    const g = 1 / SPREAD, k = 1 / long, put2 = (i, a, b) => { F[44 + i] = indoor ? hz * a - hx * b : a; F[48 + i] = indoor ? -hx * a - hz * b : b; }, turn = (i, a, b) => (flow ? put2(i, a, b) : put2(i, 0.75 * g * (k * x * a - z * b), 0.75 * g * (k * z * a + x * b)));
    put2(0, g * k * x, g * k * z); put2(1, -g * z, g * x); turn(2, 0.9063, 0.4226); turn(3, -0.4226, 0.9063); if (flow) F[44] = F[45] = F[48] = F[49] = 0; F[52] = -0.5 * (F[44] + F[45] + F[46] + F[47]); F[53] = -0.5 * (F[48] + F[49] + F[50] + F[51]);
  }
  function frame(m, U, secs, fog) { // 每格的參數（海面那一份 U 已經放好共用的）
    const { look } = m.at, { tile, long, speed, rough, patch } = look, t = tile.map(v => v * long), { drift: d } = m.still.cut, net = frac(secs / CAUSTIC.period) * CAUSTIC.n, slice = v => Math.floor(frac(secs * look.pace / (8 * Math.sqrt(v / 48))) * 64), { seen, beyond } = m.still, sun = 0.3 * U[AT.uSunC] + 0.5 * U[AT.uSunC + 1] + 0.2 * U[AT.uSunC + 2], noon = Math.min(1, sun * Math.max(U[AT.uSunD + 1], 0) / 1.75); let slide = 0.5; U[AT.uSunD + 3] = Number(Boolean(fog.use && fog.exist)); U[AT.uAir + 3] = 0; // 遠處照地面自己的霧淡掉
    put(F, 0, slice(tile[0]), slice(tile[1]), look.ring, 1 / long); put(F, 1, frac(speed[0] * secs / t[0]), 0, frac(speed[1] * secs * (look.flow ? (0.9063 * d[0] + 0.4226 * d[1]) / tile[1] : 0.9063 / t[1])), frac(speed[1] * secs * (look.flow ? 0.9063 * d[1] - 0.4226 * d[0] : -0.4226) / tile[1])); put(F, 2, 1 / t[0], 1 / tile[0], 1 / (look.flow ? tile[1] : t[1]), 1 / tile[1]); put(F, 8, Math.floor(net), frac(net), tile[0] / WEB, look.net); put(F, 9, ...look.shelf, look.sky + 0.02 * Math.min(1, m.rain), Math.log2(WEB)); // 下雨：水面碎，正上方看也映得到灰天
    put(F, 3, rough[0], rough[1] + look.gale * Math.min(1, m.wind), patch[0], look.calm); put(F, 4, ...look.body, 1 / (1.5 * look.clear * (1 + look.day[1] * noon))); F[40] = look.day[0]; F[41] = look.lamp ?? 1.15; F[42] = look.room ? lamps(m.still.light) : 0; F[43] = Number(!airOn && edged(fog) && !farRim()); /* 空拍機：地圖邊跟旁邊的地一起淡進天邊；接上圖外的水就不淡，中間才不會空一條霧 */ F[54] = 1 / Math.max(1e-4, 0.85 * sun); F[55] = BEYOND * noon * Math.max(0, look.day[0] - KINDS.river.day[0]); if (beyond) for (let i = 0; i < 3; i++) beyond[i] = look.body[i] * (BEYOND + F[55] * SUNNY[i]); /* 圖外的水跟著一起亮（頂點那一行同一個算式） */ { const [hx, hz, k] = seen ?? [0, 1, 1], dx = seen ? (U[AT.uEye] - m.still.drawn[0]) / look.far : 0, dz = seen ? (U[AT.uEye + 2] - m.still.drawn[1]) / look.far : 0; put(F, 5, hx, hz, 0.5 * k * (1 - dx * hx - dz * hz), Number(seen !== null)); slide = 0.5 + 0.5 * k * (dz * hx - dx * hz); slopes(look, d, hx, hz); }
    put(F, 6, 1 / SPREAD, look.mood, 1 / patch[1], 1 / patch[2]); put(F, 7, frac(-patch[3] * secs / patch[1]), slide, Math.log2(tile[0]), Math.log2(tile[1]));
  }
  // 水底（原廠地面剛畫完，第 0 格還是它的拼圖）。shot：海面那一套剛補拍了一張照片（鏡頭附近 128 格見方的地面，1.5 秒一次）的範圍，沒拍＝null。拍了 → 把日光關掉再拍一張（只剩光照圖疊上去的色光），扣掉它、除掉貼圖的顏色，剩下的就是光
  function floor(m, U, shot, cold = null) { // cold：暖機，只畫那一支
    const f = m.still, { bed, glow } = m.seas, { program } = glState, blend = glState.on[gl.BLEND], cull = glState.on[gl.CULL_FACE], arm = (e, at) => { gl.useProgram(e.p); gl.uniform4fv(e.u.U, U); if (e.u.uF) gl.uniform4fv(e.u.uF, F); gl.uniform4fv(e.u.uK, K); gl.uniformMatrix4fv(e.u.uAt, false, at); gl.bindVertexArray(f.vao); }; put(K, 1, m.shot.x || 0, m.shot.z || 0, 1 / PHOTO, REFR);
    if (cold === glow) { aside(f.lampFb, PHOTO, 0, () => { arm(glow, flat([0, 0, 1, 1])); gl.drawArrays(gl.TRIANGLES, 0, 3); gl.bindVertexArray(null); }); return; }
    if (shot) { aside(f.plusFb, PHOTO, m.shot.n > 3 ? 0.35 : 0, () => land(...topDown(shot), f.normal, { ...f.fog, use: false }, { ...f.light, ambient: DARK, diffuse: DARK })); gl.activeTexture(gl.TEXTURE0 + uPlus); gl.generateMipmap(gl.TEXTURE_2D); gl.activeTexture(gl.TEXTURE0); aside(f.lampFb, PHOTO, 0, () => { gl.clearBufferfv(gl.COLOR, 0, [0, 0, 0, 0]); arm(glow, flat(shot)); gl.drawArrays(gl.TRIANGLES, 0, f.count); }); gl.activeTexture(gl.TEXTURE0 + uBedLit); gl.generateMipmap(gl.TEXTURE_2D); gl.activeTexture(gl.TEXTURE0); f.lit = true; }
    if (blend) gl.disable(gl.BLEND); if (cull) gl.disable(gl.CULL_FACE); arm(bed, U.subarray(0, 16)); if (cold) gl.drawArrays(gl.TRIANGLES, 0, 3); else if (f.chunks) f.chunks.draw(gl, f.chunks.pick(gl, m.view, m.proj)); else gl.drawArrays(gl.TRIANGLES, 0, f.count); gl.bindVertexArray(null); gl.useProgram(program); if (blend) gl.enable(gl.BLEND); if (cull) gl.enable(gl.CULL_FACE);
  }
  const edge = e => { const rim = farRim(); if (rim || e.rim) gl.uniform4f(e.u.uRim, ...(rim ?? [0, 0, 0, 0])); return e.rim = rim; }; // 地圖邊的水往哪裡淡：不必接的時候一個參數都不多送
  function paint(m, e, U, deep, over, done) { // 和原廠水面同一份切塊；寫深度：站在水裡的人、景深都照水面算
    if (e === m.seas.land || e === m.seas.bank) return mirror(m, U); if (e === m.seas.bed || e === m.seas.glow) return floor(m, U, null, e); if (e === m.seas.legs) return wade(m, U, true); // 暖機：黑幕後面先把岸上拍好
    const f = m.still, was = glState.program, cull = glState.on[gl.CULL_FACE]; gl.useProgram(e.p); gl.uniform4fv(e.u.U, U); gl.uniform4fv(e.u.uF, F); if (edge(e)) farUniforms(gl, name => e.u[name], f.fog); over(); gl.depthMask(deep); if (cull) gl.disable(gl.CULL_FACE); gl.bindVertexArray(f.vao);
    if (f.chunks) f.chunks.draw(gl, f.chunks.pick(gl, m.view, m.proj)); else gl.drawArrays(gl.TRIANGLES, 0, f.count); wade(m, U); done(was); if (cull) gl.enable(gl.CULL_FACE);
  }
  // 泡在水裡的橋墩、樹幹、岸壁（odin-fresh-sunk.mjs）：水面畫完補一筆，鏡頭裡沒有就不畫
  function wade(m, U, cold = false) {
    const f = m.still, e = m.seas.legs, { sunk } = f; if (!sunk || !e?.u) return; if (!f.legs) { const s = SUNK_STRIDE; f.legs = { chunks: createChunks(sunk.chunks), vao: mesh(m, sunk.data, [[0, 3, gl.FLOAT, s, 0], [1, 2, gl.FLOAT, s, 12], [2, 4, gl.BYTE, s, 20, true], [3, 1, gl.UNSIGNED_SHORT, s, 24]]) }; tellLegs(gl, e); }
    const s = f.legs.chunks?.pick(gl, m.view, m.proj); if (!cold && !s?.batches.length) return; const ground = atlas(), t = m.now / 1000; W[0] = 0.025; W[1] = t * 1.3 % TAU; W[2] = t * 0.9 % TAU; W[3] = Number(ground !== null);
    gl.useProgram(e.p); gl.uniform4fv(e.u.U, U); gl.uniform4fv(e.u.uF, F); gl.uniform4fv(e.u.uK, K); gl.uniform4fv(e.u.uWob, W); edge(e); gl.depthMask(false); gl.activeTexture(gl.TEXTURE0 + LAMP); gl.bindTexture(gl.TEXTURE_2D, f.lamp); gl.activeTexture(gl.TEXTURE0 + LAMP + 1); gl.bindTexture(gl.TEXTURE_2D, f.sky); gl.activeTexture(gl.TEXTURE0); if (ground) gl.bindTexture(gl.TEXTURE_2D, ground);
    gl.bindVertexArray(f.legs.vao); if (cold) gl.drawArrays(gl.TRIANGLES, 0, 3); else f.legs.chunks.draw(gl, s);
  }
  return { grab, load, keep, build, room, mirror, frame, floor, paint,
    pick: (m, wet) => { const { seas } = m, e = wet ? seas.wet : seas.dry; return e?.u ? e : wet ? seas.dry : seas.wet; },
    lit(m, normal, fog, light) { const f = m.still; farOwn(m.mix === 1 ? f?.beyond ?? null : null, SHEETS.gust); if (f) { f.normal = normal; f.fog = fog; f.light = light; } }, // 地面這一格怎麼打光：拍岸上那張圖要用。順便跟天空說地圖外的水現在接誰的
    balls(box, level) { const out = []; for (let i = 0; i < box.length; i += 6) out.push([(box[i] + box[i + 3]) / 2, -level, (box[i + 2] + box[i + 5]) / 2, Math.hypot(box[i + 3] - box[i], box[i + 5] - box[i + 2]) / 2]); return out; },
    free(m) { m.still?.chunks?.free(gl); m.still?.legs?.chunks?.free(gl); } };
}
