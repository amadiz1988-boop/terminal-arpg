// G8L-211 世界光影包（g211-bake-world 樣品）：整張地圖的光用離線光線追蹤算好，地面、房屋、樹都有；執行時只查圖。內部開關 WORLD.on 預設關，
// 開著、而且 gfx-bake/manifest.json 那張圖有 world 欄才用；缺檔、解不開、原廠模型檔換過（頂點指紋不同）都照舊畫。
// 光怎麼拆：① 太陽／月亮直射＝即時影子圖（shade），太陽每走約 0.3 度或鏡頭走遠才重畫一次深度，平常每格只查；離線算好的是 ② 太陽反彈光：一天 8 個時刻各一份，
//   相鄰兩份混合 ③ 天光（角落、屋簷下變暗）④ 夜裡的路燈、壁燈、窗光（有牆會擋、沒有盞數上限）與原廠整天亮著的彩色光池（原廠光照圖不再疊上去）。②③④ 在地面先混成一張 1024² 小圖（compose，光變了才混），平常每個像素只查一次。
// 四個檔：ind＝②③④ 的原料（上 1024²：天光、倍率、夜燈；下 12 格 256²：8 個時刻的反彈色、夜燈的色相、整天亮的彩色光）；atlas＝房屋與樹的光影圖 2048²（R 天光、G 夜燈、B 整天亮的彩色光）；
//   verts＝每個模型頂點 12 bytes（光影圖座標、反彈光的顏色與三個係數、平滑法線；gzip）；sun＝日照表 256²（每格幾點曬到幾點），角色站在影子裡要變暗用。
import { createChunks } from './odin-gfx-chunks.mjs';
import { BAKE_LIGHT, BAKE_ROOT, QUAD_VS, RESOLVE_FS, RESOLVE_VS } from './odin-gfx-glsl.mjs';

export const WORLD = Object.freeze({ on: false, vtxWidth: 2048, soft: 0.012, low: 1024, stepTau: 0.0015, near: 1024, units: Object.freeze({ low: 5, atlas: 6, verts: 7, near: 14, depth: 13 }), // units：貼圖單元（每格開頭重綁；13、14 天氣在後面才用）
  shadow: Object.freeze({ size: 2048, blur: 1.1, lift: 0.16, step: 0.3, drift: 0.12, max: 90 }) }); // 影子圖邊長、邊緣取樣半徑（點）、往太陽推幾格、太陽走幾度重畫、鏡頭中心走半徑的幾成重畫、最大半徑（格）
export const TOP = Object.freeze([0, -0.905, -0.4254]); // 太陽每天的大圓最高點的方向（odin-gfx-sky.mjs gameSun 固定走春分；烘焙用同一個，scripts/lib/odin-world-tracer.mjs top）
export const worldUrl = f => `${BAKE_ROOT}${f.file}?v=${String(f.sha256).slice(0, 12)}`; // 同 bakeImageUrl：內容換了網址就換
// 模型頂點順序的指紋（和 odin-world-tracer.mjs crcOf 同一式）：對不上＝包是照別的原廠檔算的，不能用
export function crcOf(buffer) { const u = new Uint32Array(buffer.buffer, buffer.byteOffset, buffer.length); let h = 2166136261; for (let i = 0; i < u.length; i += 101) h = Math.imul(h ^ u[i], 16777619) >>> 0; return h; }
export const worldOf = entry => { const w = entry?.world; return w?.v === 3 && ['sun', 'ind', 'atlas', 'verts'].every(k => typeof w[k]?.file === 'string' && w[k].sha256) ? w : null; };
const clamp01 = x => Math.min(1, Math.max(0, x)), smooth = x => { const c = clamp01(x); return c * c * (3 - 2 * c); };
// 這一刻誰在天上：太陽低於 1 度全淡掉、6 度全亮（之間只剩天光），夜裡換月亮（差半天、走同一個大圓）。sunVector 的格式（y 向上是負）。
export function skyLight(sunVec) {
  const up = -sunVec[1], d = up >= 0 ? sunVec : sunVec.map(x => -x), deg = Math.asin(Math.min(1, Math.abs(up))) * 180 / Math.PI;
  return { dir: d, tau: clamp01(Math.atan2(d[1] * TOP[1] + d[2] * TOP[2], d[0]) / Math.PI), power: smooth((deg - 1) / 5), up: Math.abs(up) };
}
// 低角度時讓平地也吃到一點斜光（不然黃昏地面全暗、只有牆亮）：向光＝(n·l＋w)/(1＋w)，太陽越低 w 越大。烘焙對亮度用同一式（work/compose2.py nl）。
export const wrapOf = up => 0.4 * (1 - smooth(up / 0.6));
// 太陽低的時候：亮面更暖、陰影更冷（正午＝1，不改）；夜裡月亮不加。
export function golden(up, day) { const k = day ? 1 - smooth(up / 0.5) : 0, m = (a, b) => 1 + (b - 1) * a; return { sun: [m(k, 1.16), m(k, 0.9), m(k, 0.6)], sky: [m(k, 0.88), m(k, 0.96), m(k, 1.16)] }; }
// 遠處的空氣：白天淡藍、黃昏暖灰、夜裡深藍；只染很遠的東西（用 Legacy 自己的霧），主角附近是 0
export const AIR = Object.freeze({ near: 70, far: 760, day: Object.freeze([0.7, 0.8, 0.92]), low: Object.freeze([0.96, 0.76, 0.62]), night: Object.freeze([0.09, 0.12, 0.23]) });
export const airColor = (up, night) => AIR.day.map((c, i) => { const d = c + (AIR.low[i] - c) * (1 - smooth(up / 0.5)); return d + (AIR.night[i] - d) * night; });
export const SUN_TRIM = Object.freeze([0.97, 1.03, 1.2]); // 正午太陽色從 (1.06, .86, .58) 收成約 (1.03, .89, .70)
export const facing = (d, w) => Math.max(0, (d + w) / (1 + w));
const at = (list, taus, tau) => { const n = taus.length - 1, x = Math.min(n, Math.max(0, (tau - taus[0]) / (taus[n] - taus[0]) * n)), i = Math.min(n - 1, Math.floor(x)); return { i, f: x - i, v: list ? list[i] * (1 - x + i) + list[i + 1] * (x - i) : 0 }; };
export const slotOf = (w, tau) => at(null, w.taus, tau);
// 日照表 → 這一刻曬到幾成（起、訖、中間最大一段影子的起訖，一天＝0～1）
export function visAt([a, b, g0, g1], tau, s = WORLD.soft) { const soft = x => smooth(x * 0.5 + 0.5), gap = g1 - g0; return soft((tau - a) / s) * soft((b - tau) / s) * clamp01((b - a) / s) * (1 - (gap <= 0.004 ? 0 : clamp01(Math.min(tau - g0, g1 - tau) / s + 0.5 * clamp01(gap / (2 * s))))); }
// 影子圖要蓋住的範圍：往下看＝鏡頭中心落地那一點，半徑夠蓋住畫面；平視＝前方一大塊。半徑一級一級跳（1.25 倍），縮放時才不會一直重畫。
export function shadowArea(view, proj, groundY) {
  const S = WORLD.shadow, eye = [0, 1, 2].map(i => -(view[i * 4] * view[12] + view[i * 4 + 1] * view[13] + view[i * 4 + 2] * view[14])), f = [-view[2], -view[6], -view[10]], tan = 1 / Math.max(0.05, proj[5]);
  const d = f[1] > 0.12 ? Math.max(4, (groundY - eye[1]) / f[1]) : Infinity, r = d * tan * (1 + 0.9 / Math.max(f[1], 0.12)) + 8;
  if (r < S.max) return { center: f.map((x, i) => eye[i] + x * d), radius: 20 * 1.25 ** Math.ceil(Math.log(Math.max(20, r) / 20) / Math.log(1.25)) };
  const h = Math.hypot(f[0], f[2]) || 1; return { center: [eye[0] + f[0] / h * S.max * 0.8, groundY, eye[2] + f[2] / h * S.max * 0.8], radius: S.max };
}
// 太陽視角（正交）的兩個矩陣（Legacy 的 modelView／projection 格式）與「世界座標 → 影子圖 0～1」；中心對齊到一點的格子，重畫時影子邊緣不會抖
export function sunMatrices(dir, center, radius, size = WORLD.shadow.size, depth = 700) {
  const norm = a => { const l = Math.hypot(...a); return a.map(x => x / l); }, cross = (a, b) => [a[1] * b[2] - a[2] * b[1], a[2] * b[0] - a[0] * b[2], a[0] * b[1] - a[1] * b[0]], dot = (a, b) => a[0] * b[0] + a[1] * b[1] + a[2] * b[2];
  const z = norm(dir), x = norm(cross(Math.abs(z[1]) > 0.99 ? [1, 0, 0] : [0, 1, 0], z)), y = cross(z, x), px = 2 * radius / size, cx = Math.round(dot(x, center) / px) * px, cy = Math.round(dot(y, center) / px) * px, cz = dot(z, center);
  const view = [x[0], y[0], z[0], 0, x[1], y[1], z[1], 0, x[2], y[2], z[2], 0, -cx, -cy, -cz, 1], proj = [1 / radius, 0, 0, 0, 0, 1 / radius, 0, 0, 0, 0, -1 / depth, 0, 0, 0, 0, 1], k = 0.5 / radius, q = -0.5 / depth;
  return { view: new Float32Array(view), proj: new Float32Array(proj), look: new Float32Array([x[0] * k, y[0] * k, z[0] * q, x[1] * k, y[1] * k, z[1] * q, x[2] * k, y[2] * k, z[2] * q, -cx * k + 0.5, -cy * k + 0.5, -cz * q + 0.5 + q * WORLD.shadow.lift]) }; // look：mat4x3，已含往太陽推 lift 格
}

// 會動的模型（招牌會轉的商店）原廠多半是平面法線：同一點上、夾角小於 60 度相連的面算同一組，交給原廠自己的「平滑」算法（AnimatedModels.js precalcSmoothNormals，最多 32 組）
export function soften(data, cosine = 0.5) {
  for (const node of data.nodes) {
    const seen = new Map(), same = node.vertices.map((v, i) => { const k = `${Math.round(v[0] * 100)},${Math.round(v[1] * 100)},${Math.round(v[2] * 100)}`; if (!seen.has(k)) seen.set(k, i); return seen.get(k); }), by = new Map(), F = node.faces;
    const N = F.map((f, i) => { f.vertidx = Array.from(f.vertidx, v => same[v]); for (const v of f.vertidx) { const l = by.get(v); if (l) l.push(i); else by.set(v, [i]); } const [a, b, c] = f.vertidx.map(v => node.vertices[v]), u = [0, 1, 2].map(k => b[k] - a[k]), w = [0, 1, 2].map(k => c[k] - a[k]), n = [u[1] * w[2] - u[2] * w[1], u[2] * w[0] - u[0] * w[2], u[0] * w[1] - u[1] * w[0]], l = Math.hypot(...n) || 1; return n.map(x => x / l); });
    const group = new Int32Array(F.length).fill(-1); let g = 0;
    for (let i = 0; i < F.length; i++) { if (group[i] >= 0) continue; const stack = [i]; group[i] = g; while (stack.length) { const f = stack.pop(); for (const v of F[f].vertidx) for (const o of by.get(v)) if (group[o] < 0 && N[f][0] * N[o][0] + N[f][1] * N[o][1] + N[f][2] * N[o][2] > cosine) { group[o] = g; stack.push(o); } } g++; }
    F.forEach((f, i) => { f.smoothGroup = group[i] % 32; });
  }
  data.shadeType = 2; return data;
}
// 燈的光暈：夜裡每盞燈一個往外淡掉的亮點（點精靈，一次畫完），看起來是燈在發光、不是牆自己亮
const HALO_VS = ['#version 300 es', 'in vec4 aLamp; in vec3 aColor; uniform mat4 uView, uProj; uniform vec2 uK; out vec3 vC; // aLamp：xyz、大小（格）；uK：(畫面高的一半, 亮度)',
  'void main() { gl_Position = uProj * uView * vec4(aLamp.xyz, 1.0); gl_PointSize = clamp(aLamp.w * uProj[1][1] * uK.x / max(gl_Position.w, 0.5), 0.0, 500.0); gl_Position.z -= 0.0015 * gl_Position.w; vC = aColor * uK.y * smoothstep(1.0, 4.0, gl_Position.w); }'].join('\n');
const HALO_FS = ['#version 300 es', 'precision highp float; in vec3 vC; out vec4 o;', 'void main() { float r = length(gl_PointCoord * 2.0 - 1.0); if (r >= 1.0) discard; float k = 1.0 - r; o = vec4(vC * (0.34 * k * k * k + 0.5 * exp(-r * r * 70.0)) + vec3(1.0, 0.9, 0.7) * 0.45 * exp(-r * r * 220.0) * vC.r, 0.0); }'].join('\n');

const COMPOSE_FS = ['#version 300 es', 'precision highp float; in vec2 vUv; out vec4 o; uniform sampler2D uSrc; uniform vec3 uSky, uSun, uLamp, uGlow; uniform vec3 uSlot; // (前一個時刻, 後一個時刻, 比例)',
  'vec3 tile(float k) { vec2 u = clamp(vUv, 0.002, 0.998); return texture(uSrc, vec2((mod(k + 0.5, 4.0) - 0.5 + u.x) * 0.25, (1024.0 + (floor((k + 0.5) * 0.25) + u.y) * 256.0) / 1792.0)).rgb; }',
  'void main() { vec3 a = texture(uSrc, vec2(vUv.x, clamp(vUv.y, 0.0005, 0.9995) * 1024.0 / 1792.0)).rgb, p = tile(uSlot.x), q = tile(uSlot.y), g = tile(9.0);',
  '  vec3 L = uSky * a.r * a.g * 2.5 + uSun * mix(p * p, q * q, uSlot.z) + uLamp * tile(8.0) * a.b * a.b + uGlow * g * g;',
  '  float n = fract(52.9829189 * fract(dot(gl_FragCoord.xy, vec2(0.06711056, 0.00583715)))) - 0.5; // 抖動：大片平滑的明暗不出現色階',
  '  o = vec4(sqrt(L * 0.25) + n / 1023.0, 1.0); }'].join('\n'); // 存 √(光÷4)：暗處才夠細，最亮到 4（夜燈先除掉時段色）

export function createWorld({ gl, WebGL, glState, fetchBlob }) {
  let pack = null, tags = null, floor = null, stale = false, rp = null, raw = null, chunks = null, blank = null, prog = null, vao = null, halo = null, last = null, composed = 0, map = null, drawn = 0, resolved = 0, turn = 0, free_ = true; // turn／free_：混間接光、畫影子圖、算進地面三件事輪流做，一格最多一件（見 compose），不會一格卡住
  const U = WORLD.units, W = WORLD.low, S = WORLD.shadow;
  const params = filter => { for (const [k, x] of [[gl.TEXTURE_MIN_FILTER, filter], [gl.TEXTURE_MAG_FILTER, filter], [gl.TEXTURE_WRAP_S, gl.CLAMP_TO_EDGE], [gl.TEXTURE_WRAP_T, gl.CLAMP_TO_EDGE]]) gl.texParameteri(gl.TEXTURE_2D, k, x); };
  const texture = (fill, filter = gl.LINEAR) => { const t = gl.createTexture(); gl.bindTexture(gl.TEXTURE_2D, t); gl.pixelStorei(gl.UNPACK_FLIP_Y_WEBGL, false); fill(); params(filter); gl.bindTexture(gl.TEXTURE_2D, null); return t; };
  const image = b => texture(() => { gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGBA, gl.RGBA, gl.UNSIGNED_BYTE, b); b.close(); });
  const uints = (w, h, d) => texture(() => gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGBA32UI, w, h, 0, gl.RGBA_INTEGER, gl.UNSIGNED_INT, d), gl.NEAREST);
  const depth = n => texture(() => { gl.texImage2D(gl.TEXTURE_2D, 0, gl.DEPTH_COMPONENT16, n, n, 0, gl.DEPTH_COMPONENT, gl.UNSIGNED_SHORT, null); gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_COMPARE_MODE, gl.COMPARE_REF_TO_TEXTURE); gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_COMPARE_FUNC, gl.LEQUAL); });
  const target = (tex, at_) => { const was = glState.fb, fb = gl.createFramebuffer(); gl.bindFramebuffer(gl.FRAMEBUFFER, fb); gl.framebufferTexture2D(gl.FRAMEBUFFER, at_, gl.TEXTURE_2D, tex, 0); if (at_ === gl.DEPTH_ATTACHMENT) { gl.drawBuffers([gl.NONE]); gl.readBuffer(gl.NONE); } gl.bindFramebuffer(gl.FRAMEBUFFER, was); return fb; };
  const free = () => { if (pack) { for (const k of ['low', 'atlas', 'verts', 'ind', 'depth', 'near']) gl.deleteTexture(pack[k]); gl.deleteFramebuffer(pack.fb); gl.deleteFramebuffer(pack.nfb); gl.deleteFramebuffer(pack.sfb); } pack = null; last = null; map = null; };
  const leave = () => { free(); if (floor) gl.deleteVertexArray(floor.v); floor = null; tags = null; chunks?.free(); }; // 換圖才放：地面、切塊、分類表跟著地圖走，光影包可以單獨放掉再載回來
  const cpu = async (blob, n, w, h) => { const b = await createImageBitmap(blob, { premultiplyAlpha: 'none', colorSpaceConversion: 'none' }), c = new OffscreenCanvas(n, n), x = c.getContext('2d', { willReadFrequently: true }); x.drawImage(b, 0, 0, w, h, 0, 0, n, n); return { bitmap: b, data: x.getImageData(0, 0, n, n).data }; };
  // 暫時換掉畫布與狀態做一件事，做完照原樣還（glState＝odin-gfx.mjs trackGlState）
  const aside = fn => { const was = { fb: glState.fb, vp: [...glState.viewport], p: glState.program, b: glState.buffer, blend: gl.isEnabled(gl.BLEND), depth: gl.isEnabled(gl.DEPTH_TEST), mask: glState.depthMask }; fn(); gl.bindFramebuffer(gl.FRAMEBUFFER, was.fb); gl.viewport(...was.vp); if (was.blend) gl.enable(gl.BLEND); else gl.disable(gl.BLEND); if (was.depth) gl.enable(gl.DEPTH_TEST); else gl.disable(gl.DEPTH_TEST); gl.depthMask(was.mask); gl.bindBuffer(gl.ARRAY_BUFFER, was.b); gl.useProgram(was.p); };
  // 軟影要的東西：同一張深度圖綁兩格——一格當影子比較、一格讀原值（raw 取樣器）
  const softBind = (u, unit) => { if (!raw) { raw = gl.createSampler(); for (const [k, v] of [[gl.TEXTURE_COMPARE_MODE, gl.NONE], [gl.TEXTURE_MIN_FILTER, gl.NEAREST], [gl.TEXTURE_MAG_FILTER, gl.NEAREST], [gl.TEXTURE_WRAP_S, gl.CLAMP_TO_EDGE], [gl.TEXTURE_WRAP_T, gl.CLAMP_TO_EDGE]]) gl.samplerParameteri(raw, k, v); }
    const R = map.radius * (1 + S.drift); for (const [i, name] of [[unit, 'uSh'], [unit + 1, 'uRaw']]) { gl.activeTexture(gl.TEXTURE0 + i); gl.bindTexture(gl.TEXTURE_2D, pack.depth); gl.uniform1i(u[name], i); } gl.bindSampler(unit + 1, raw); gl.uniformMatrix4x3fv(u.uM, false, map.look); gl.uniform3f(u.uK, 1 / S.size, 0.5 / R, 1400); };
  const softEnd = unit => { gl.bindSampler(unit + 1, null); for (const i of [unit + 1, unit, 0]) { gl.activeTexture(gl.TEXTURE0 + i); gl.bindTexture(gl.TEXTURE_2D, null); } };
  return {
    get pack() { return pack; }, free, leave,
    // 看不到的塊不畫（odin-gfx-chunks.mjs）
    get chunks() { return chunks ??= createChunks({ gl }); },
    // 風、窗、燈的分類（odin-gfx.mjs vertexTable，每頂點 4 bytes）併進同一張頂點表；兩邊誰先到都可以
    tag(bytes) { tags = new Uint32Array(bytes.buffer, bytes.byteOffset, bytes.length / 4); if (!pack?.table) return; const t = pack.table; for (let i = 0; i < pack.w.count; i++) t[i * 4 + 3] = tags[i]; gl.deleteTexture(pack.verts); pack.verts = uints(WORLD.vtxWidth, t.length / 4 / WORLD.vtxWidth, t); pack.table = null; }, get stats() { return { composed, drawn, resolved }; }, get shadow() { return map; },
    // 三個檔一起到才算有；任何一個失敗就整包不用（丟出去，呼叫端照舊畫）
    async load(w, crc, n, still = () => true) {
      const get = f => fetchBlob(worldUrl(f)).then(r => r.blob()), opt = { premultiplyAlpha: 'none', colorSpaceConversion: 'none' };
      const [ind, atlas, verts] = await Promise.all([get(w.ind).then(b => cpu(b, n, 1024, 1024)), get(w.atlas).then(b => createImageBitmap(b, opt)), get(w.verts).then(b => new Response(b.stream().pipeThrough(new DecompressionStream('gzip'))).arrayBuffer())]);
      const data = new Uint32Array(verts); if (!still() || crc !== w.crc || data.length !== w.count * 3) { // 下載時換了圖也丟掉（不能蓋掉新圖的包）
        ind.bitmap.close(); atlas.close(); throw new Error(`world pack ${crc}/${w.crc} ${data.length / 3}/${w.count}`); }
      free(); const rows = Math.ceil(w.count / WORLD.vtxWidth), full = new Uint32Array(WORLD.vtxWidth * rows * 4); for (let i = 0, a = 0, b = 0; i < w.count; i++) { full[b++] = data[a++]; full[b++] = data[a++]; full[b++] = data[a++]; full[b++] = tags?.[i] ?? 0; } const px = [1 / atlas.width, 1 / atlas.height], low = texture(() => gl.texStorage2D(gl.TEXTURE_2D, 1, gl.RGB10_A2, W, W)), d = depth(S.size), near = texture(() => gl.texStorage2D(gl.TEXTURE_2D, 1, gl.RGBA8, WORLD.near, WORLD.near));
      pack = { w, px, low, fb: target(low, gl.COLOR_ATTACHMENT0), depth: d, sfb: target(d, gl.DEPTH_ATTACHMENT), near, nfb: target(near, gl.COLOR_ATTACHMENT0), ind: image(ind.bitmap), indCpu: ind.data, atlas: texture(() => { gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGB565, gl.RGB, gl.UNSIGNED_SHORT_5_6_5, atlas); atlas.close(); }), verts: uints(WORLD.vtxWidth, rows, full), table: tags ? null : full }; // table：分類還沒到就先留著
    },
    // 把光算進鏡頭附近那張小圖時要畫地面：直接用原廠的地面頂點（Ground.js:344，每點 12 個 float，前六個是位置、法線），不另存一份；直立的牆面俯看面積是 0，畫了也沒有點
    ground(buffer, n) { if (floor) gl.deleteVertexArray(floor.v); floor = { n, v: gl.createVertexArray() }; const was = glState.buffer; gl.bindVertexArray(floor.v); gl.bindBuffer(gl.ARRAY_BUFFER, buffer); for (const k of [0, 1]) { gl.enableVertexAttribArray(k); gl.vertexAttribPointer(k, 3, gl.FLOAT, false, 48, k * 12); } gl.bindVertexArray(null); gl.bindBuffer(gl.ARRAY_BUFFER, was); },
    get window() { return map?.win ?? null; },
    // 影子圖或間接光換了 → 重算鏡頭附近地面的光（1024²，16 點軟影、越遠越軟）；平常每格 0
    resolve({ dir, veil, sky }, rect) {
      if (!pack || !map || !floor || !stale || (map.win && !free_)) return; stale = false; resolved++; rp ??= WebGL.createShaderProgram(gl, RESOLVE_VS, RESOLVE_FS);
      const r = map.radius * 1.3, x0 = Math.max(rect[0], map.center[0] - r), z0 = Math.max(rect[1], map.center[2] - r), w = Math.max(1, Math.min(rect[0] + rect[2], map.center[0] + r) - x0), h = Math.max(1, Math.min(rect[1] + rect[3], map.center[2] + r) - z0), u = rp.uniform; map.win = [x0, z0, 1 / w, 1 / h];
      aside(() => { gl.bindFramebuffer(gl.FRAMEBUFFER, pack.nfb); gl.viewport(0, 0, WORLD.near, WORLD.near); gl.disable(gl.BLEND); gl.disable(gl.DEPTH_TEST); gl.useProgram(rp);
        gl.activeTexture(gl.TEXTURE0); gl.bindTexture(gl.TEXTURE_2D, pack.low); gl.uniform1i(u.uLow, 0); softBind(u, 1);
        gl.uniform4f(u.uWin, ...map.win); gl.uniform4f(u.uSunD, ...dir); gl.uniform4f(u.uRect, ...rect); gl.uniform2f(u.uVeil, veil, 4 / Math.max(0.01, 0.2126 * sky[0] + 0.7152 * sky[1] + 0.0722 * sky[2])); gl.bindVertexArray(floor.v); this.chunks.draw('ground', [[1, 0, 0, -x0], [-1, 0, 0, x0 + w], [0, 0, 1, -z0], [0, 0, -1, z0 + h]], () => gl.drawArrays(gl.TRIANGLES, 0, floor.n)); gl.bindVertexArray(null);
        softEnd(1); });
    },
    // 沒有包的地圖也要綁東西：頂點表是整數貼圖、影子圖是深度貼圖，取樣器對到型別不合的單元顯示卡會拒畫（整張圖的房子不見）
    bind(drawing = false) { blank ??= { verts: uints(1, 1, new Uint32Array(4)), depth: depth(1) }; for (const [k, u] of Object.entries(U)) { gl.activeTexture(gl.TEXTURE0 + u); gl.bindTexture(gl.TEXTURE_2D, pack && !(drawing && k === 'depth') ? pack[k] : blank[k] ?? null); } gl.activeTexture(gl.TEXTURE0); },
    // 直射的影子圖：太陽走了 step 度（低角度影子走得快，按比例更勤）、鏡頭中心走遠、縮放換級才重畫；draw(view, proj)＝用原廠自己的函式把地面與模型畫一遍
    shade({ dir, power, up }, view, proj, groundY, draw) {
      if (!pack || power <= 0) return; const a = shadowArea(view, proj, groundY), step = Math.cos(S.step * Math.min(1, up / 0.35) * Math.PI / 180);
      const far = map ? Math.hypot(...a.center.map((x, i) => x - map.center[i])) : Infinity;
      if (map && map.radius === a.radius && map.dir[0] * dir[0] + map.dir[1] * dir[1] + map.dir[2] * dir[2] > step && far < a.radius * S.drift) return; const cut = far > a.radius * 0.5; if (!cut && !free_) return; free_ = cut; // 換鏡頭（跳很遠）：這一格全部做完，不讓新畫面先沒有影子
      const m = sunMatrices(dir, a.center, a.radius * (1 + S.drift)); map = { ...a, dir: [...dir], look: m.look, win: cut ? null : map.win }; drawn++; stale = true;
      aside(() => { gl.bindFramebuffer(gl.FRAMEBUFFER, pack.sfb); gl.viewport(0, 0, S.size, S.size); gl.enable(gl.DEPTH_TEST); gl.depthMask(true); gl.clear(gl.DEPTH_BUFFER_BIT); gl.enable(gl.POLYGON_OFFSET_FILL); gl.polygonOffset(1.5, 3); this.bind(true); draw(m.view, m.proj); gl.disable(gl.POLYGON_OFFSET_FILL); });
      this.bind();
    },
    // 這一刻的光變了才把間接光重混一次：太陽每走約 0.3 度（6 秒）或顏色差 0.4%；一次 1024²，平常每幀 0
    compose(now) { turn ^= 1; free_ = Boolean(turn); // 雙數格才輪到它，單數格留給影子圖與地面，誰都不會一直排不到
      const v = [...now.sky, ...now.sun, ...now.lamp, ...now.glow]; if (!pack || (last && Math.abs(last.tau - now.tau) < WORLD.stepTau && v.every((x, i) => Math.abs(x - last.v[i]) <= 0.004 * Math.max(0.25, Math.abs(x))))) return; if (last && turn) return; free_ = !last;
      last = { tau: now.tau, v }; composed++; stale = true; prog ??= WebGL.createShaderProgram(gl, QUAD_VS, COMPOSE_FS); const s = slotOf(pack.w, now.tau), k = pack.w, u = prog.uniform;
      aside(() => {
        if (!vao) { vao = gl.createVertexArray(); const b = gl.createBuffer(); gl.bindVertexArray(vao); gl.bindBuffer(gl.ARRAY_BUFFER, b); gl.bufferData(gl.ARRAY_BUFFER, new Float32Array([-1, -1, 3, -1, -1, 3]), gl.STATIC_DRAW); gl.enableVertexAttribArray(prog.attribute.aPosition); gl.vertexAttribPointer(prog.attribute.aPosition, 2, gl.FLOAT, false, 0, 0); }
        gl.bindFramebuffer(gl.FRAMEBUFFER, pack.fb); gl.viewport(0, 0, W, W); gl.disable(gl.BLEND); gl.disable(gl.DEPTH_TEST); gl.useProgram(prog); gl.activeTexture(gl.TEXTURE0); gl.bindTexture(gl.TEXTURE_2D, pack.ind); gl.uniform1i(u.uSrc, 0);
        gl.uniform3f(u.uSky, ...now.sky); gl.uniform3f(u.uSun, ...now.sun.map(c => c * k.bounce * k.bounceScale)); gl.uniform3f(u.uLamp, ...now.lamp); gl.uniform3f(u.uGlow, ...now.glow); gl.uniform3f(u.uSlot, s.i, s.i + 1, s.f); gl.bindVertexArray(vao); gl.drawArrays(gl.TRIANGLES, 0, 3); gl.bindVertexArray(null); gl.bindTexture(gl.TEXTURE_2D, null);
      });
    },
    // 光暈：k＝夜的程度；畫在房屋之後、角色之前（加亮、照深度擋）
    halos(view, proj, k) {
      const L = pack?.w.halos; if (!L?.length || k <= 0.02) return; const was = { p: glState.program, b: glState.buffer, blend: gl.isEnabled(gl.BLEND), mask: glState.depthMask, f: [...glState.blend] };
      if (!halo) { halo = { p: WebGL.createShaderProgram(gl, HALO_VS, HALO_FS), v: gl.createVertexArray(), b: gl.createBuffer(), of: null }; gl.bindVertexArray(halo.v); gl.bindBuffer(gl.ARRAY_BUFFER, halo.b); for (const [n, s, o] of [['aLamp', 4, 0], ['aColor', 3, 16]]) { const a = halo.p.attribute[n]; gl.enableVertexAttribArray(a); gl.vertexAttribPointer(a, s, gl.FLOAT, false, 28, o); } gl.bindVertexArray(null); }
      if (halo.of !== L) { halo.of = L; gl.bindBuffer(gl.ARRAY_BUFFER, halo.b); gl.bufferData(gl.ARRAY_BUFFER, new Float32Array(L.flat()), gl.STATIC_DRAW); }
      gl.useProgram(halo.p); gl.uniformMatrix4fv(halo.p.uniform.uView, false, view); gl.uniformMatrix4fv(halo.p.uniform.uProj, false, proj); gl.uniform2f(halo.p.uniform.uK, glState.viewport[3] / 2, k);
      gl.enable(gl.BLEND); gl.blendFunc(gl.ONE, gl.ONE); gl.depthMask(false); gl.bindVertexArray(halo.v); gl.drawArrays(gl.POINTS, 0, L.length); gl.bindVertexArray(null); gl.depthMask(was.mask); gl.blendFuncSeparate(...was.f); if (!was.blend) gl.disable(gl.BLEND); gl.bindBuffer(gl.ARRAY_BUFFER, was.b); gl.useProgram(was.p);
    },
    // 模型反彈光這一刻的三個係數（Σ 係數×曲線；係數量化成 0～1，這裡先把上下限乘進去）：[kx, ky, kz, 常數]
    curve(tau) { const w = pack.w, s = slotOf(w, tau), b = w.basis.map(r => (r[s.i] * (1 - s.f) + r[s.i + 1] * s.f) * w.bounce); return [...b.map((x, i) => x * (w.hi[i] - w.lo[i])), b.reduce((t, x, i) => t + x * w.lo[i], 0)]; },
    expo: tau => ({ sun: at(pack.w.sunK, pack.w.taus, tau).v, sky: at(pack.w.skyK, pack.w.taus, tau).v }), // 這個時刻的曝光（離線量好：平均亮度＝原本的畫面）
  };
}
// 接進主檔每一格的流程（odin-gfx.mjs）：算這一刻的光、送參數、重畫影子圖、只畫看得到的塊。now＝null：這張圖沒有包（或沒開），呼叫端照舊畫。
// frame()＝主檔這一格的狀態 { state, env, bake, light, comp }；render＝原廠的 Ground.render。開關關著時什麼都不包、不接。
export function wireWorld({ gl, world, glState, programs, put, uni, on, frame, hero, Altitude, GraphicsSettings, EffectManager, Ground, render, Models, AnimatedModels }) {
  let now = null, sun = null, winSeen = null, animTick = 0; const sent = new Map(), U = WORLD.units, S = WORLD.shadow, floorY = () => { const h = hero()?.position; return h ? -Altitude.getCellHeight(h[0], h[1]) : 0; };
  const drawModels = Models?.render, drawAnim = AnimatedModels?.render, addAnim = AnimatedModels?.add, halo = EffectManager.render;
  if (on) {
    if (drawModels) Models.render = function (...a) { return now ? world.chunks.drawModels(a[1], a[2], () => drawModels.apply(this, a)) : drawModels.apply(this, a); };
    if (drawAnim) { AnimatedModels.render = function (...a) { animTick = a[6]; return drawAnim.apply(this, a); }; AnimatedModels.add = function (g, data) { return addAnim.call(this, g, soften(data)); }; } // 會動的模型：載入時先把法線平滑；animTick：原廠給它的時刻
    EffectManager.render = function (...a) { if (a[5] && now) world.halos(a[1], a[2], frame().env?.indoor ? 0 : frame().env?.tod.night ?? 0); return halo.apply(this, a); }; // 房屋之後、角色之前（MapRenderer.js:390）
  }
  // 地面、影子、人物影子共用的參數；models 再加房屋與會動的模型要的
  const ground = p => {
    const n = now; put(p, 'uG211World', gl.uniform1f, n ? 1 : 0); put(p, 'uG211Low', gl.uniform1i, U.low); put(p, 'uG211Sh', gl.uniform1i, U.depth); put(p, 'uG211Near', gl.uniform1i, U.near); if (!n) return;
    put(p, 'uG211NearW', gl.uniform4f, ...(world.window ?? [0, 0, 0, 0])); put(p, 'uG211Sun', gl.uniform3f, ...n.sun); put(p, 'uG211Sky', gl.uniform3f, ...n.sky); put(p, 'uG211SunD', gl.uniform4f, ...n.dir);
    const m = world.shadow; put(p, 'uG211ShK', gl.uniform3f, S.blur / S.size, n.veil, m ? 1 : 0); if (m && sent.get(p) !== m) { sent.set(p, m); gl.uniformMatrix4x3fv(uni(p, 'uG211ShM'), false, m.look); } // 矩陣只在重畫影子圖後才送
  };
  const models = p => {
    ground(p); put(p, 'uG211Atlas', gl.uniform1i, U.atlas); put(p, 'uG211Vw', gl.uniform1i, U.verts); const n = now; if (!n) return; const k = world.pack, g = k.w.gain;
    put(p, 'uG211MSun', gl.uniform3f, ...n.sun.map(c => c * g)); put(p, 'uG211MSky', gl.uniform3f, ...n.sky.map(c => c * g * k.w.modelSky)); put(p, 'uG211GlowK', gl.uniform3f, ...n.glow); put(p, 'uG211LampK', gl.uniform3f, ...n.lamp);
    put(p, 'uG211Bk', gl.uniform4f, ...n.curve); put(p, 'uG211AtlasPx', gl.uniform2f, ...k.px); put(p, 'uG211Rect', gl.uniform4f, ...frame().bake.entry.rect); put(p, 'uG211Floor', gl.uniform1f, floorY());
  };
  return {
    get now() { return now; }, ground, models,
    // 這一刻的太陽或月亮（方向、強弱）、天光、夜燈的顏色，地面／影子／模型同一組。時段色沿用 odin-gfx-sky；整體再乘一個曝光（這個時刻的平均亮度＝原本的畫面，離線量好）。gain：夜燈亮度（GFX.lampGain）
    step(gain, sunVector) {
      const { state, env, bake, light, comp } = frame(); if (!on || !state.bake || !bake || !world.pack) { now = null; return; }
      const sky = state.sky && env && !env.indoor, w = world.pack.w; sun = skyLight(sky ? sunVector(env.sun.elev, env.sun.az) : light); const e = world.expo(sun.tau), night = sky && state.lamps ? env.tod.night : 0, tint = state.sky && env ? env.tod.tint : [1, 1, 1], g = golden(sun.up, !sky || env.sun.elev > 0);
      now = { tau: sun.tau, sun: BAKE_LIGHT.sun.map((c, i) => c * SUN_TRIM[i] * g.sun[i] * e.sun * (1 + 0.15 * night) * comp * sun.power * (sky ? env.tod.sun[i] * env.weather.sunDim : 1)), sky: BAKE_LIGHT.sky.map((c, i) => c * g.sky[i] * e.sky * (1 + 0.25 * night) * (sky ? env.tod.sky[i] : 1)), lamp: tint.map(c => gain * night * w.lamp / c), glow: tint.map(c => w.glow * (0.4 + 0.75 * night) / c), dir: [...sun.dir, wrapOf(sun.up)], curve: world.curve(sun.tau), veil: sky ? 1 - smooth((env.weather.sunDim - 0.6) / 0.15) : 0 }; // veil：陰天、雨、雪、霧（太陽剩六成以下）＝1，沒有直射影子
      world.compose(now);
    },
    // 影子圖用原廠自己的地面、模型繪製（MapRenderer.js:333、:370）換太陽視角畫深度；遮蔽淡化暫時關掉（不然主角旁的樹會在影子圖上破洞，也不會多問一次遮蔽查詢）
    shade(view, proj, normalMat, fog, mapLight) {
      const was = GraphicsSettings.occluderFade, seen = world.shadow;
      world.shade(sun, view, proj, floorY(), (v, p) => { GraphicsSettings.occluderFade = 'off'; gl.colorMask(false, false, false, false); try { this.draw(v, p, () => render.call(Ground, gl, v, p, normalMat, fog, mapLight)); Models.render(gl, v, p, normalMat, fog, mapLight); drawAnim?.call(AnimatedModels, gl, v, p, normalMat, fog, mapLight, animTick); } finally { gl.colorMask(true, true, true, true); GraphicsSettings.occluderFade = was; } });
      world.resolve(now, frame().bake.entry.rect); world.bind(); if (world.shadow === seen && world.window === winSeen) return; winSeen = world.window; const prev = glState.program; // 重畫了：這一格就要用新的矩陣
      for (const [k, send] of [['ground', ground], ['models', models], ['anim', models]]) if (programs[k]) { gl.useProgram(programs[k]); send(programs[k]); } gl.useProgram(prev);
    },
    draw: (view, proj, fn) => (now ? world.chunks.drawGround(view, proj, fn) : fn()), // 地面只畫看得到的那幾列
    // 角色明暗用（主檔 bakeAt）：同一格這一刻的 [直射, 天光, 1]；c＝日照表縮圖、k＝那一格
    at(c, k, L) { if (!world.pack || !sun) return null; const q = world.pack.indCpu, e = world.expo(sun.tau); const v = now?.veil ?? 0, s = visAt([c[k] / 255, c[k + 1] / 255, c[k + 2] / 255, c[k + 3] / 255], sun.tau);
      return [(s + (smooth((q[k] / 255 - 0.3) / 0.5) - s) * v) * facing(sun.up, wrapOf(sun.up)) * sun.power * e.sun / Math.max(-L[1], 0.05), q[k] / 255 * q[k + 1] / 255 * 2.5 * e.sky, 1]; },
    // 晴天也有一點遠處空氣（用原廠自己的霧，主角附近是 0）
    air(fog, zoom) { fog.use = fog.exist = true; fog.near = AIR.near + Math.max(0, (zoom - 125) / 2); fog.far = AIR.far + fog.near; fog.color.set(airColor(sun.up, frame().env?.tod.night ?? 0)); },
    diagnostics: () => (world.pack ? { world: true, tau: sun?.tau, ...world.stats, chunks: world.chunks.stats } : {}),
  };
}
