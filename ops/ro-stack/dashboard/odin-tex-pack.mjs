// G8L-211 phone-std B（12/22 使用者：「希望可以用最新的技術去壓成幾乎同等畫質」）：手機把載好的貼圖就地換成 ASTC 4x4（一個像素 1 位元組，原本 4）。
// 壓的工作在顯示卡上做：一支片段著色器一格一格算出 128 位元的 ASTC 區塊，畫進整數貼圖 → 搬到緩衝 → 重新定義同一張貼圖。不多存檔、不多下載、哪張地圖都適用；
// 換好之前照舊用原圖，所以載圖不變慢、換的那一格也不等顯示卡（fenceSync 好了才換）。
// 原廠對照：RO 客戶端的貼圖是 DXT 前的 BMP／TGA，載入時由 DirectX 驅動決定格式；roBrowser 一律 RGBA8。瀏覽器不會替網頁壓，所以自己壓（同業界執行期壓縮：Ludicon spark、AMD Compressonator 的 GPU 版）。
// 哪些裝置：有 WEBGL_compressed_texture_astc（iPhone 全部、多數 Android）。電腦沒有這個格式、也不缺記憶體，照舊。開頭先壓一張小圖畫出來對答案，不對就整個不用。
// 區塊格式照 ASTC 規格（Khronos Data Format 1.3 §23）：
//   不透明的格＝RGB 兩端點（192 級）＋16 級權重；有透明的格＝RGBA 兩端點（192 級）＋8 級權重，或透明自己一組權重（128 級端點、3 級權重，邊緣的透明值不走樣），取誤差小的。
const W = 256; // 整數貼圖一邊幾格：一幀最多壓 65536 格＝1 MB
export const PACK_MIN = 128 * 128; // 小圖不壓：省不到多少，細小的雜點花紋又最容易看出差
const VS = '#version 300 es\nvoid main() { gl_Position = vec4(gl_VertexID == 1 ? 3.0 : -1.0, gl_VertexID == 2 ? 3.0 : -1.0, 0.0, 1.0); }';
const FS = `#version 300 es
precision highp float; precision highp int; precision highp sampler2D; precision highp usampler2D;
uniform sampler2D uSrc; uniform usampler2D uTab; uniform ivec4 uLevel[12]; uniform int uFrom, uLevels; out uvec4 o;
vec4 p[16]; float g[16]; uvec4 B; // g：這一點的顏色有多重要（洞裡看不到，只在內插時沾到一點邊）
void put(int at, int n, uint v) { int i = at >> 5, s = at & 31; B[i] |= v << s; if (s + n > 32) B[i + 1] |= v >> (32 - s); }
uint flip(uint v) { v = ((v >> 1) & 0x55555555u) | ((v & 0x55555555u) << 1); v = ((v >> 2) & 0x33333333u) | ((v & 0x33333333u) << 2); v = ((v >> 4) & 0x0F0F0F0Fu) | ((v & 0x0F0F0F0Fu) << 4); v = ((v >> 8) & 0x00FF00FFu) | ((v & 0x00FF00FFu) << 8); return (v >> 16) | (v << 16); }
float lift(int j, int n) { int w = n == 16 ? j * 4 + (j >> 2) : n == 8 ? j * 9 : j * 32; return float(w > 32 && n > 3 ? w + 1 : w) / 64.0; } // 權重編號 → 實際比例（規格 23.13）
uvec4 tab(int v, int row) { return texelFetch(uTab, ivec2(v, row), 0); }
vec4 near(vec4 v, int n, out ivec4 code) { ivec4 i = ivec4(clamp(v, 0.0, 255.0) + 0.5); // 端點 → 規格允許的那幾級裡最近的一個
  if (n == 3) { code = ivec4(clamp(v, 0.0, 255.0) * 127.0 / 255.0 + 0.5); return vec4(code * 2 + (code >> 6)); }
  uvec4 r = tab(i.r, 0), g = tab(i.g, 0), b = tab(i.b, 0), a = tab(i.a, 0); code = ivec4(r.x, g.x, b.x, a.x); return vec4(r.y, g.y, b.y, a.y); }
// 一條線（四維，不管的那一維 on 給 0）：主軸 → 兩輪最小平方 → 端點取到允許的級數 → 權重。回傳誤差平方和
float fit(vec4 on, int n, out ivec4 c0, out ivec4 c1, out int w[16]) {
  vec4 m = vec4(0.0); float G = 0.0; for (int i = 0; i < 16; i++) { m += p[i] * on * g[i]; G += g[i]; } m /= G;
  mat4 C = mat4(0.0); for (int i = 0; i < 16; i++) { vec4 d = p[i] * on - m; C += outerProduct(d, d) * g[i]; }
  vec4 v = vec4(C[0][0], C[1][1], C[2][2], C[3][3]), ax = v.x >= max(v.y, max(v.z, v.w)) ? C[0] : v.y >= max(v.z, v.w) ? C[1] : v.z >= v.w ? C[2] : C[3];
  for (int r = 0; r < 5; r++) { ax = C * ax; ax /= max(max(abs(ax.x), abs(ax.y)), max(max(abs(ax.z), abs(ax.w)), 1e-6)); } ax /= max(length(ax), 1e-6);
  float lo = 0.0, hi = 0.0, N = float(n - 1); for (int i = 0; i < 16; i++) if (g[i] > 0.2) { float t = dot(p[i] * on - m, ax); lo = min(lo, t); hi = max(hi, t); }
  vec4 a = m + ax * lo, b = m + ax * hi;
  for (int r = 0; r < 2; r++) { vec4 d = b - a, P = vec4(0.0), Q = vec4(0.0); float l = dot(d, d), A = 0.0, X = 0.0, D = 0.0; if (l < 1e-3) break;
    for (int i = 0; i < 16; i++) { vec4 q = p[i] * on; float t = lift(int(clamp(dot(q - a, d) / l, 0.0, 1.0) * N + 0.5), n), u = 1.0 - t; A += u * u * g[i]; X += u * t * g[i]; D += t * t * g[i]; P += u * q * g[i]; Q += t * q * g[i]; }
    float det = A * D - X * X; if (abs(det) < 1e-3) break; a = clamp((P * D - Q * X) / det, 0.0, 255.0); b = clamp((Q * A - P * X) / det, 0.0, 255.0); }
  a = near(a, n, c0); b = near(b, n, c1);
  if (b.r + b.g + b.b < a.r + a.g + a.b) { vec4 t = a; a = b; b = t; ivec4 c = c0; c0 = c1; c1 = c; } // 規格：第二個端點的 RGB 和要比較大，不然會被當成另一種寫法
  vec4 d = b - a; float l = max(dot(d * on, d * on), 1e-3), e = 0.0;
  for (int i = 0; i < 16; i++) { w[i] = int(clamp(dot((p[i] - a) * on, d * on) / l, 0.0, 1.0) * N + 0.5); vec4 x = (mix(a, b, lift(w[i], n)) - p[i]) * on; e += dot(x, x) * g[i]; }
  return e; }
void trits(int at, int v[8], int from, int n) { // 端點 192 級＝一個三進位數＋6 位元：五個一組，三進位數查表併成 8 位元，拆開插在各自的 6 位元後面
  int s = 0, k = 1; for (int i = 0; i < n; i++) { s += (v[from + i] >> 6) * k; k *= 3; } uint T = tab(s, 1).x; const ivec2 cut[5] = ivec2[5](ivec2(0, 2), ivec2(2, 2), ivec2(4, 1), ivec2(5, 2), ivec2(7, 1));
  for (int i = 0; i < n; i++) { put(at, 6, uint(v[from + i] & 63)); put(at + 6, cut[i].y, (T >> cut[i].x) & uint((1 << cut[i].y) - 1)); at += 6 + cut[i].y; } }
void main() {
  int id = uFrom + int(gl_FragCoord.y) * ${W} + int(gl_FragCoord.x), L = 0; for (int i = 1; i < uLevels; i++) if (id >= uLevel[i].x) L = i;
  ivec4 lv = uLevel[L]; id -= lv.x; ivec2 at = ivec2(id % lv.y, id / lv.y) * 4; float low = 255.0; bool holes = true;
  for (int i = 0; i < 16; i++) { g[i] = 1.0; p[i] = floor(texelFetch(uSrc, min(at + ivec2(i & 3, i >> 2), lv.zw - 1), L) * 255.0 + 0.5); low = min(low, p[i].a); holes = holes && (p[i].a < 0.5 || p[i].a > 254.5); }
  const vec4 RGB = vec4(1.0, 1.0, 1.0, 0.0); ivec4 a, b; int w[16]; B = uvec4(0u); uvec2 S = uvec2(0u); // S：權重的位元流，之後整條倒過來放在區塊尾端
  if (low > 254.5) { fit(RGB, 16, a, b, w); put(0, 17, 0x242u | (8u << 13)); int v[8] = int[8](a.r, b.r, a.g, b.g, a.b, b.b, 0, 0); trits(17, v, 0, 5); trits(55, v, 5, 1);
    for (int i = 0; i < 16; i++) S[i >> 3] |= uint(w[i]) << ((i & 7) * 4); }
  else { float one = fit(vec4(1.0), 8, a, b, w), A0 = 255.0, A1 = 0.0; ivec4 c, d; int q[16], z[16]; for (int i = 0; i < 16; i++) g[i] = 0.1 + 0.9 * p[i].a / 255.0; float two = fit(RGB, 3, c, d, q); // 透明自己一組：端點取最小最大；只有「洞」和「實心」的格子一定走這裡（透明值完全不變）
    for (int i = 0; i < 16; i++) { A0 = min(A0, p[i].a); A1 = max(A1, p[i].a); } ivec4 e; vec4 r = near(vec4(A0, A1, 0.0, 0.0), 3, e); c.a = e.x; d.a = e.y;
    for (int i = 0; i < 16; i++) { z[i] = r.y > r.x ? int(clamp((p[i].a - r.x) / (r.y - r.x), 0.0, 1.0) * 2.0 + 0.5) : 0; float x = mix(r.x, r.y, lift(z[i], 3)) - p[i].a; two += x * x; }
    if (!holes && one <= two) { put(0, 17, 0x053u | (12u << 13)); int v[8] = int[8](a.r, b.r, a.g, b.g, a.b, b.b, a.a, b.a); trits(17, v, 0, 5); trits(55, v, 5, 3);
      for (int i = 0; i < 16; i++) { int k = i * 3, s = k & 31; S[k >> 5] |= uint(w[i]) << s; if (s > 29) S[1] |= uint(w[i]) >> (32 - s); } }
    else { put(0, 17, 0x451u | (12u << 13)); put(74, 2, 3u); for (int k = 0; k < 4; k++) { put(17 + k * 14, 7, uint(c[k])); put(24 + k * 14, 7, uint(d[k])); }
      for (int g = 0; g < 7; g++) { int s = 0, k = 1; for (int i = g * 5; i < min(g * 5 + 5, 32); i++) { s += ((i & 1) == 0 ? q[i >> 1] : z[i >> 1]) * k; k *= 3; } S[g >> 2] |= tab(s, 1).x << ((g & 3) * 8); } } }
  o = B | uvec4(0u, 0u, flip(S.y), flip(S.x)); }`;

// 查表圖：第 0 列＝0～255 各自最近的 192 級端點 [編號, 實際值]；第 1 列＝五個三進位數 → 8 位元（規格 23.12 的解法反過來查）
export function packTables() {
  const t = new Uint8Array(256 * 2 * 2), level = c => { const m = c & 63, a = m & 1 ? 0x1FF : 0, b = (((m >> 1) << 4) | (m >> 5)) & 0x1FF; const v = ((c >> 6) * 5 + b) ^ a; return (a & 0x80) | (v >> 2); }; // 規格 23.17：0～191
  const all = Array.from({ length: 192 }, (_, c) => level(c)); for (let v = 0; v < 256; v++) { let best = 0; for (let c = 1; c < 192; c++) if (Math.abs(all[c] - v) < Math.abs(all[best] - v)) best = c; t[v * 2] = best; t[v * 2 + 1] = all[best]; }
  for (let T = 255; T >= 0; T--) { const b = (i, n = 1) => (T >> i) & ((1 << n) - 1); let C, x4, x3, x2, x1, x0; if (b(2, 3) === 7) { C = (b(5, 3) << 2) | b(0, 2); x4 = x3 = 2; } else { C = b(0, 5); if (b(5, 2) === 3) { x4 = 2; x3 = b(7); } else { x4 = b(7); x3 = b(5, 2); } }
    const c = (i, n = 1) => (C >> i) & ((1 << n) - 1); if (c(0, 2) === 3) { x2 = 2; x1 = c(4); x0 = (c(3) << 1) | (c(2) & ~c(3) & 1); } else if (c(2, 2) === 3) { x2 = 2; x1 = 2; x0 = c(0, 2); } else { x2 = c(4); x1 = c(2, 2); x0 = (c(1) << 1) | (c(0) & ~c(1) & 1); }
    if (x0 < 3 && x1 < 3 && x2 < 3 && x3 < 3 && x4 < 3) t[512 + 2 * (x0 + 3 * x1 + 9 * x2 + 27 * x3 + 81 * x4)] = T; }
  return t;
}
// 一張圖的每一層：[第一格的編號, 寬幾格, 寬, 高]；最後一個數＝總格數
export function packLevels(w, h, mips) {
  const rows = []; let at = 0; for (let l = 0; ; l++) { const x = Math.max(1, w >> l), y = Math.max(1, h >> l), bx = (x + 3) >> 2, by = (y + 3) >> 2; rows.push([at, bx, x, y]); at += bx * by; if (!mips || (x === 1 && y === 1)) return { rows, blocks: at }; }
}

// 開頭的小考卷（8×8）：左上漸層、右上兩色相間、左下有透明洞、右下半透明漸層；壓完畫出來要和原圖差不多，不然這台不用
function quiz() {
  const t = new Uint8Array(256); for (let y = 0; y < 8; y++) for (let x = 0; x < 8; x++) { const i = (y * 8 + x) * 4, l = x < 4, top = y < 4, v = (x & 3) + (y & 3);
    t.set(top ? (l ? [40 + v * 20, 90 + v * 10, 200 - v * 15, 255] : (x + y) & 1 ? [210, 60, 30, 255] : [30, 40, 90, 255]) : l ? ((x ^ y) & 2 ? [0, 0, 0, 0] : [120, 170, 60, 255]) : [200 - v * 12, 180 - v * 12, 90, 40 + v * 30], i); }
  return t;
}

export function createTexPack(gl, { createProgram }) {
  const ext = gl.getExtension('WEBGL_compressed_texture_astc'); if (!ext) return null;
  const waiting = [], flying = [], state = { packed: 0, saved: 0 }; // waiting：還沒壓的；flying：壓好、等顯示卡做完的 { sync, jobs }；saved：省了幾個位元組
  const program = createProgram(gl, VS, FS), vao = gl.createVertexArray(), table = gl.createTexture(), target = gl.createTexture(), frame = gl.createFramebuffer();
  gl.bindTexture(gl.TEXTURE_2D, table); gl.texStorage2D(gl.TEXTURE_2D, 1, gl.RG8UI, 256, 2); gl.texSubImage2D(gl.TEXTURE_2D, 0, 0, 0, 256, 2, gl.RG_INTEGER, gl.UNSIGNED_BYTE, packTables());
  gl.bindTexture(gl.TEXTURE_2D, target); gl.texStorage2D(gl.TEXTURE_2D, 1, gl.RGBA32UI, W, W);
  for (const t of [table, target]) { gl.bindTexture(gl.TEXTURE_2D, t); for (const k of [gl.TEXTURE_MIN_FILTER, gl.TEXTURE_MAG_FILTER]) gl.texParameteri(gl.TEXTURE_2D, k, gl.NEAREST); }
  gl.bindFramebuffer(gl.FRAMEBUFFER, frame); gl.framebufferTexture2D(gl.FRAMEBUFFER, gl.COLOR_ATTACHMENT0, gl.TEXTURE_2D, target, 0); gl.bindFramebuffer(gl.FRAMEBUFFER, null); gl.bindTexture(gl.TEXTURE_2D, null);
  const jobOf = (texture, w, h, mips) => ({ texture, ...packLevels(w, h, mips), at: 0, buffer: null }), lose = job => { if (job.buffer) gl.deleteBuffer(job.buffer); job.buffer = null; };
  // 壓一段（最多 65536 格），接在 job.buffer 後面
  function encode(job) {
    const { rows, blocks } = job, u = program.uniform, list = new Int32Array(48); rows.forEach((r, i) => list.set(r, i * 4));
    if (!job.buffer) { job.buffer = gl.createBuffer(); gl.bindBuffer(gl.PIXEL_PACK_BUFFER, job.buffer); gl.bufferData(gl.PIXEL_PACK_BUFFER, Math.ceil(blocks / W) * W * 16, gl.STREAM_COPY); }
    gl.bindFramebuffer(gl.FRAMEBUFFER, frame); gl.useProgram(program); gl.bindVertexArray(vao); gl.activeTexture(gl.TEXTURE1); gl.bindTexture(gl.TEXTURE_2D, table); gl.activeTexture(gl.TEXTURE0); gl.bindTexture(gl.TEXTURE_2D, job.texture);
    gl.uniform1i(u.uSrc, 0); gl.uniform1i(u.uTab, 1); gl.uniform1i(u.uLevels, rows.length); gl.uniform1i(u.uFrom, job.at); gl.uniform4iv(u['uLevel[0]'], list);
    const high = Math.min(W, Math.ceil((blocks - job.at) / W)); gl.viewport(0, 0, W, high); gl.drawArrays(gl.TRIANGLES, 0, 3);
    gl.bindBuffer(gl.PIXEL_PACK_BUFFER, job.buffer); gl.readPixels(0, 0, W, high, gl.RGBA_INTEGER, gl.UNSIGNED_INT, job.at * 16); gl.bindBuffer(gl.PIXEL_PACK_BUFFER, null); job.at += W * high; return W * high;
  }
  // 換：同一個貼圖物件逐層重新定義，拿著它的人都不用改
  function swap(job) {
    gl.bindTexture(gl.TEXTURE_2D, job.texture); gl.bindBuffer(gl.PIXEL_UNPACK_BUFFER, job.buffer);
    job.rows.forEach(([at, , w, h], l) => gl.compressedTexImage2D(gl.TEXTURE_2D, l, ext.COMPRESSED_RGBA_ASTC_4x4_KHR, w, h, 0, ((w + 3) >> 2) * ((h + 3) >> 2) * 16, at * 16));
    gl.bindBuffer(gl.PIXEL_UNPACK_BUFFER, null); gl.bindTexture(gl.TEXTURE_2D, null); lose(job);
  }
  // 借用時別人的狀態：混色、深度測試、裁切關掉再還；程式、頂點、貼圖、畫布綁定留空，同 Legacy 每一趟之後（PostProcess.js afterRenderPass）
  function borrow(work) {
    const on = [gl.BLEND, gl.DEPTH_TEST, gl.SCISSOR_TEST, gl.CULL_FACE].filter(k => gl.isEnabled(k)); for (const k of on) gl.disable(k);
    work(); for (const unit of [gl.TEXTURE1, gl.TEXTURE0]) { gl.activeTexture(unit); gl.bindTexture(gl.TEXTURE_2D, null); }
    gl.bindVertexArray(null); gl.useProgram(null); gl.bindFramebuffer(gl.FRAMEBUFFER, null); gl.viewport(0, 0, gl.drawingBufferWidth, gl.drawingBufferHeight); for (const k of on) gl.enable(k);
  }
  // 對答案（開機、logo 後面；同步讀回一次）
  function check() {
    const want = quiz(), show = createProgram(gl, VS, '#version 300 es\nprecision highp float; uniform sampler2D uSrc; out vec4 o; void main() { o = texelFetch(uSrc, ivec2(gl_FragCoord.xy), 0); }'), t = gl.createTexture(), out = gl.createTexture(), fb = gl.createFramebuffer(), got = new Uint8Array(256); let good = false;
    borrow(() => { gl.bindTexture(gl.TEXTURE_2D, out); gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGBA8, 8, 8, 0, gl.RGBA, gl.UNSIGNED_BYTE, null); gl.bindTexture(gl.TEXTURE_2D, t); gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGBA, 8, 8, 0, gl.RGBA, gl.UNSIGNED_BYTE, want);
      for (const k of [gl.TEXTURE_MIN_FILTER, gl.TEXTURE_MAG_FILTER]) gl.texParameteri(gl.TEXTURE_2D, k, gl.NEAREST); const job = jobOf(t, 8, 8, false); encode(job); swap(job);
      gl.bindFramebuffer(gl.FRAMEBUFFER, fb); gl.framebufferTexture2D(gl.FRAMEBUFFER, gl.COLOR_ATTACHMENT0, gl.TEXTURE_2D, out, 0); gl.viewport(0, 0, 8, 8); gl.useProgram(show); gl.bindVertexArray(vao); gl.activeTexture(gl.TEXTURE0); gl.bindTexture(gl.TEXTURE_2D, t); gl.uniform1i(show.uniform.uSrc, 0);
      gl.drawArrays(gl.TRIANGLES, 0, 3); gl.readPixels(0, 0, 8, 8, gl.RGBA, gl.UNSIGNED_BYTE, got); good = want.every((v, i) => Math.abs(v - got[i]) <= 20); });
    gl.deleteTexture(t); gl.deleteTexture(out); gl.deleteFramebuffer(fb); gl.deleteProgram(show); return good;
  }
  return {
    state, check,
    add(texture, w, h, mips) { if (w * h >= PACK_MIN) waiting.push(jobOf(texture, w, h, mips)); }, // 已經整張上傳好的貼圖（mips：有沒有縮圖）
    // 每幀畫完叫一次：顯示卡做完的換上去，再壓最多 1 MB。中間被刪掉的（換圖）跳過
    step() {
      if (flying.length && gl.clientWaitSync(flying[0].sync, 0, 0) !== gl.TIMEOUT_EXPIRED) { const { sync, jobs } = flying.shift(); gl.deleteSync(sync); for (const job of jobs) { if (!gl.isTexture(job.texture)) { lose(job); continue; } swap(job); state.packed++; state.saved += job.blocks * 48; } }
      if (!waiting.length || flying.length > 2) return;
      const jobs = []; borrow(() => { for (let left = W * W; waiting.length && left > 0;) { const job = waiting[0]; if (!gl.isTexture(job.texture)) { waiting.shift(); lose(job); continue; } left -= encode(job); if (job.at >= job.blocks) jobs.push(waiting.shift()); } });
      if (jobs.length) flying.push({ sync: gl.fenceSync(gl.SYNC_GPU_COMMANDS_COMPLETE, 0), jobs }); gl.flush();
    },
    contextRestored() { waiting.length = flying.length = 0; }, // 換新環境（odin-rbl-context.mjs）：程式與查表圖由殼重放；貼圖都重傳、會再排一次
    diagnostics: () => ({ ...state, waiting: waiting.length, flying: flying.reduce((n, b) => n + b.jobs.length, 0) }),
  };
}

// 整個舞台一個；沒裝（電腦、不支援、對答案沒過）時 packTexture 什麼都不做，照舊用原圖
let current = null;
export function installTexPack(gl, tools) { const pack = createTexPack(gl, tools); current = pack?.check() ? pack : null; return current; }
export const packTexture = (texture, w, h, mips = false) => current?.add(texture, w, h, mips);
