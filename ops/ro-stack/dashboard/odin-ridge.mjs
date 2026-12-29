// G8L-211 遠山（使用者 12/29「這個方位在 RO 世界往過去看是什麼，不是自己弄一座山」）：照鄰圖真實地形算好的一圈山脊，畫在天空上、霧裡面。
// 圖：E:/codex-task-data/g211-geography/STRIPS.md。3072×96，橫＝方位（u 0＝正北、順時針、頭尾相接），直＝仰角正弦 LOW～HIGH；RGB＝霧色的倍率（128＝同色）、A＝蓋住天空幾成。所以黃昏、夜、雨自己跟著霧色暗。
// 原廠對照：客戶端與 roBrowser 圖外一律清除色（Renderer/Effects/Sky.js:53-58），沒有遠景可照。
// 為什麼另外畫一筆、不寫進 odin-sky.mjs 的著色器：只畫地平線那一條，看不到地平線時一筆都不多；關掉就和以前逐像素相同。
import { AIR, farView } from './odin-sky.mjs';
import { RIDGES } from './odin-ridge-maps.mjs';
const NL = JSON.parse('"\\n"'); // 折行見 odin-sky.mjs
export const RIDGE = Object.freeze({ low: -0.01, high: 0.15, first: 1200, retry: 60000, near: 0.5, rows: 96, foot: 0.025, reach: 10 }); // first：載到後幾毫秒浮出來；retry：抓不到多久後再試；near：走近那一側最多放大一倍（圈子邊上不會忽然變成一堵牆）；rows：找地平線在畫面哪幾列時切幾份；foot：山腳在這個仰角以下慢慢沒進霧；reach：水邊往兩旁最多幾格（地圖邊一邊 64 格）讓山慢慢低下去
export const RIDGE_ROOT = '/ro/client/gfx-bake/ridge/'; // 檔案不進 Git（.gitignore），照 gfx-bake 放部署機；網址帶 sha256 前 12 碼
export const ridgeUrl = map => (Object.hasOwn(RIDGES, map) ? `${RIDGE_ROOT}${map}.webp?v=${RIDGES[map][0]}` : null);
export function ridgeChoice(search = globalThis.location?.search ?? '', store = null) { // ?ridge=old 關、?ridge=new 回來，記在這支裝置上（同 odin-sky.mjs skyChoice）
  let q = null; const ok = v => v === 'old' || v === 'new';
  try { q = new URLSearchParams(search).get('ridge'); store ??= globalThis.localStorage; } catch { /* 沒有網址、不給存（無痕） */ }
  try { if (ok(q)) store.setItem('g8l-ridge', q); else q = store.getItem('g8l-ridge'); } catch { /* 存不了：只照網址 */ }
  return ok(q) ? q : 'new';
}
// 山往水邊降下去：地圖邊那一圈，水＝255，兩旁照離水多遠漸層到 0（水越寬放得越開，小河口只讓一點）。水直接切斷的話，山會像一塊板子浮在海上（12/29 吉芬原野拍到）
export function shoreMap(edge, size = 64) {
  const out = new Uint8Array(size * size), n = size - 1, ring = []; for (const [x, z, dx, dz] of [[0, 0, 1, 0], [n, 0, 0, 1], [n, n, -1, 0], [0, n, 0, -1]]) for (let i = 0; i < n; i++) ring.push((z + dz * i) * size + x + dx * i);
  const all = ring.length, wet = ring.map(k => { const v = Math.min(1, Math.max(0, (edge[k * 2] / 255 - 0.1) / 0.5)); return v * v * (3 - 2 * v); }), at = i => wet[(i + all) % all];
  for (let i = 0; i < all; i++) {
    if (!(at(i) > 0)) continue; let run = 1; for (const s of [-1, 1]) for (let d = 1; d < RIDGE.reach && at(i + s * d) > 0; d++) run++;
    const wide = Math.min(RIDGE.reach, Math.max(3, run)); for (let d = -wide; d <= wide; d++) { const k = ring[(i + d + all) % all]; out[k] = Math.max(out[k], Math.round(255 * at(i) * (1 - Math.abs(d) / (wide + 1)))); }
  }
  return out;
}
export const RIDGE_VS = [
  '#version 300 es', 'uniform vec4 uRay; uniform mat3 uToWorld; uniform vec2 uBand; out highp vec3 vRay;',
  'void main() { vec2 p = vec2(float(gl_VertexID & 1) * 2.0 - 1.0, mix(uBand.x, uBand.y, float(gl_VertexID >> 1))); vRay = uToWorld * vec3(p.x * uRay.x + uRay.z, p.y * uRay.y + uRay.w, -1.0); gl_Position = vec4(p, 1.0, 1.0); }',
].join(NL);
// 一圈牆：從鏡頭（圖中央算起 uEye.xy）往外走到半徑 uEye.w 的圓上，拿那一點的方位去查。走到圖的另一頭，山的方位和高低跟著變
export const RIDGE_FS = [
  '#version 300 es', 'precision highp float; in highp vec3 vRay; out vec4 color;',
  'uniform vec4 uEye; uniform vec4 uHaze; uniform vec4 uMap; uniform sampler2D uStrip, uWet; // 眼睛離圖中央（x、z）、半徑²減它的平方、半徑；霧色、整條幾成；眼睛（x、z）、地圖長寬',
  'void main() {',
  '  float run = max(length(vRay.xz), 1e-5), h = -vRay.y / length(vRay); vec2 n = vRay.xz / run; float b = dot(uEye.xy, n), t = sqrt(b * b + uEye.z) - b; vec2 p = uEye.xy + n * t;',
  '  vec2 m = max(-uMap.xy / n, (uMap.zw - uMap.xy) / n); float dry = 1.0 - textureLod(uWet, (uMap.xy + n * max(min(m.x, m.y), 0.01)) / uMap.zw, 0.0).r; // 視線離開地圖的地方是水＝那邊天空畫的是海平線（odin-sky.mjs border 同一個判斷）：不放山，兩旁的山往那邊低下去（shoreMap）',
  `  float k = h * max(t / uEye.w, ${RIDGE.near.toFixed(2)}) / max(dry, 0.02); vec4 s = texture(uStrip, vec2(atan(p.x, p.y) * 0.15915494, (${RIDGE.high} - k) / ${(RIDGE.high - RIDGE.low).toFixed(2)}));`,
  `  color = vec4(uHaze.rgb * s.rgb * 1.9921875, k < ${RIDGE.high} && k > ${RIDGE.low.toFixed(2)} ? s.a * uHaze.a * smoothstep(0.0, 0.3, dry) * smoothstep(0.0, ${RIDGE.foot}, h) : 0.0);`,
  '}',
].join(NL);
// 地平線到最高的山在畫面的哪幾列（-1 最下、1 最上）；整個不在畫面裡＝null。每一列看左、中、右三點，前後各放寬一格
export function ridgeBand(m, projection, high) {
  const n = RIDGE.rows, side = [-1, 0, 1].map(u => u / projection[0] + projection[8] / projection[0]); let from = null, to = null;
  for (let i = 0; i <= n; i++) {
    const v = i / n * 2 - 1, b = v / projection[5] + projection[9] / projection[5], up = side.map(a => (m[6] - m[4] * a - m[5] * b) / Math.sqrt(a * a + b * b + 1));
    if (Math.max(...up) > RIDGE.low * 2 && Math.min(...up) < high) { from ??= v; to = v; }
  }
  return from === null ? null : [Math.max(-1, from - 2 / n), Math.min(1, to + 2 / n)];
}
// load(url) → ImageBitmap。map()＝現在哪張圖（'prt_fild08'）；amount()＝畫質平衡器給幾成
export function createRidge({ map, amount = () => 1, load = null }) {
  let program = null, at = null, vao = null, failed = false, primed = false, own = '', tex = null, shore = null, coast = null, from = 0, asked = null, missed = -Infinity, ticket = 0;
  const count = { drawn: 0, loads: 0 }, toWorld = new Float32Array(9);
  const fetchStrip = async url => { const res = await fetch(url); if (!res.ok) throw new Error(`HTTP ${res.status}`); return createImageBitmap(await res.blob(), { premultiplyAlpha: 'none', colorSpaceConversion: 'none' }); };
  function compile(gl) { // 送出去編就走，要用了才問結果（同 odin-sky.mjs compile）
    program = gl.createProgram(); for (const [type, source] of [[gl.VERTEX_SHADER, RIDGE_VS], [gl.FRAGMENT_SHADER, RIDGE_FS]]) { const s = gl.createShader(type); gl.shaderSource(s, source); gl.compileShader(s); gl.attachShader(program, s); } gl.linkProgram(program);
  }
  function ready(gl) {
    if (failed || typeof gl.createVertexArray !== 'function') return false; if (at) return true;
    try { if (!program) compile(gl); if (!gl.getProgramParameter(program, gl.LINK_STATUS)) throw new Error(gl.getProgramInfoLog(program)); at = Object.fromEntries(['uRay', 'uToWorld', 'uBand', 'uEye', 'uHaze', 'uMap', 'uStrip', 'uWet'].map(name => [name, gl.getUniformLocation(program, name)])); vao = gl.createVertexArray(); } catch (error) { failed = true; globalThis.console?.warn?.('Odin ridge unavailable', error); }
    return !failed;
  }
  const drop = gl => { for (const t of [tex, shore]) if (t) gl.deleteTexture(t); tex = shore = coast = asked = null; missed = -Infinity; ticket++; };
  function want(gl, name, tick) { // 只抓現在這張，而且真的看得到地平線了才抓；抓不到＝這一分鐘不畫，過了再試
    if (asked || tick - missed < RIDGE.retry) return; const mine = ++ticket, url = ridgeUrl(name); asked = url; count.loads++;
    new Promise(ok => { ok((load ?? fetchStrip)(url)); }).then(image => {
      if (mine !== ticket || gl.isContextLost?.()) { image.close?.(); return; }
      tex = gl.createTexture(); gl.activeTexture(gl.TEXTURE0); gl.bindTexture(gl.TEXTURE_2D, tex); gl.pixelStorei(gl.UNPACK_FLIP_Y_WEBGL, false); gl.pixelStorei(gl.UNPACK_PREMULTIPLY_ALPHA_WEBGL, false); gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGBA8, gl.RGBA, gl.UNSIGNED_BYTE, image); image.close?.(); from = null;
      for (const [k, v] of [[gl.TEXTURE_MIN_FILTER, gl.LINEAR], [gl.TEXTURE_MAG_FILTER, gl.LINEAR], [gl.TEXTURE_WRAP_S, gl.REPEAT], [gl.TEXTURE_WRAP_T, gl.CLAMP_TO_EDGE]]) gl.texParameteri(gl.TEXTURE_2D, k, v); // 不做縮圖：方位接回起點那一欄會挑錯張，出現一條線
    }).catch(error => { if (mine !== ticket) return; asked = null; missed = tick; globalThis.console?.warn?.('Odin ridge picture unavailable', name, error); });
  }
  function lay(gl, edge) { // 換圖才算一次（一圈 252 格）
    coast = edge; shore ??= gl.createTexture(); gl.activeTexture(gl.TEXTURE0); gl.bindTexture(gl.TEXTURE_2D, shore); gl.pixelStorei(gl.UNPACK_ALIGNMENT, 1); gl.texImage2D(gl.TEXTURE_2D, 0, gl.R8, 64, 64, 0, gl.RED, gl.UNSIGNED_BYTE, shoreMap(edge)); gl.pixelStorei(gl.UNPACK_ALIGNMENT, 4);
    for (const [k, v] of [[gl.TEXTURE_MIN_FILTER, gl.LINEAR], [gl.TEXTURE_MAG_FILTER, gl.LINEAR], [gl.TEXTURE_WRAP_S, gl.CLAMP_TO_EDGE], [gl.TEXTURE_WRAP_T, gl.CLAMP_TO_EDGE]]) gl.texParameteri(gl.TEXTURE_2D, k, v);
  }
  function put(gl, band, strip, wet) { // 只畫一筆；混色、深度照 Legacy 在這裡的樣子還回去（Renderer.js:236）
    gl.useProgram(program); gl.uniform2f(at.uBand, ...band); gl.activeTexture(gl.TEXTURE1); gl.bindTexture(gl.TEXTURE_2D, wet); gl.uniform1i(at.uWet, 1); gl.activeTexture(gl.TEXTURE0); gl.bindTexture(gl.TEXTURE_2D, strip); gl.uniform1i(at.uStrip, 0);
    gl.enable(gl.BLEND); gl.blendFuncSeparate(gl.SRC_ALPHA, gl.ONE_MINUS_SRC_ALPHA, gl.ZERO, gl.ONE); gl.depthMask(false); gl.bindVertexArray(vao); gl.drawArrays(gl.TRIANGLE_STRIP, 0, 4); gl.bindVertexArray(null); gl.depthMask(true); gl.blendFunc(gl.SRC_ALPHA, gl.ONE_MINUS_SRC_ALPHA);
  }
  return {
    on: true, // 手機測試頁 ?ab=ridge 交替開關
    start(gl) { if (!program) compile(gl); },
    warm(gl) { if (primed || !this.on || !ready(gl)) return; primed = true; const view = gl.getParameter(gl.VIEWPORT); gl.viewport(-2, -2, 1, 1); put(gl, [-1, 1], null, null); gl.viewport(...view); }, // 第一次抬頭才編會頓（同 odin-sky.mjs warm）
    // 天空剛畫完、地面以外的東西還沒畫。skyLook().cave、海底、室內由清單與呼叫的人擋掉
    draw(gl, modelView, projection, tick) {
      const name = map(); if (name !== own) { drop(gl); own = name; } const row = Object.hasOwn(RIDGES, name) ? RIDGES[name] : null, share = this.on && row ? amount() : 0; if (!(share > 0)) return;
      const { land, haze, top, cave } = farView(); if (!land.mapped || cave) return;
      const eye = i => -(modelView[i * 4] * modelView[12] + modelView[i * 4 + 1] * modelView[13] + modelView[i * 4 + 2] * modelView[14]), x = eye(0), z = eye(2), r = row[1]; let ox = x - land.width / 2, oz = z - land.height / 2; const out = Math.hypot(ox, oz) / (0.95 * r); if (out > 1) { ox /= out; oz /= out; }
      const band = ridgeBand(modelView, projection, row[2] / Math.max(RIDGE.near, 1 - Math.hypot(ox, oz) / r)); if (!band || !ready(gl)) return;
      want(gl, name, tick); if (!tex) return; from ??= tick; if (land.edge && land.edge !== coast) lay(gl, land.edge);
      const alpha = share * Math.min(1, Math.max(0, (tick - from) / RIDGE.first)) * (1 - Math.min(1, Math.max(0, (top - AIR.top) / AIR.fogTop))); if (!(alpha > 0)) return; // 霧越濃越看不到山
      for (let i = 0; i < 3; i++) for (let j = 0; j < 3; j++) toWorld[j * 3 + i] = modelView[i * 4 + j];
      gl.useProgram(program); gl.uniform4f(at.uRay, 1 / projection[0], 1 / projection[5], projection[8] / projection[0], projection[9] / projection[5]); gl.uniformMatrix3fv(at.uToWorld, false, toWorld);
      gl.uniform4f(at.uEye, ox, oz, r * r - ox * ox - oz * oz, r); gl.uniform4f(at.uHaze, ...haze, alpha); gl.uniform4f(at.uMap, x, z, land.width, land.height); put(gl, band, tex, shore); count.drawn++; primed = true;
    },
    contextRestored() { at = vao = tex = shore = coast = asked = null; primed = false; own = ''; ticket++; missed = -Infinity; }, // 程式由殼重放（odin-rbl-context.mjs），圖重新載
    diagnostics: () => ({ ...count, map: own, shown: Boolean(tex) }),
  };
}
