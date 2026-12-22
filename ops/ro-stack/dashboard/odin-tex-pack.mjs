// G8L-211 phone-std B（12/22 使用者：「希望可以用最新的技術去壓成幾乎同等畫質」）：手機把載好的貼圖就地換成省記憶體的格式。
// 壓的工作在顯示卡上做：一支片段著色器一格一格算出 128 位元的 ASTC 4x4 區塊，畫進整數貼圖 → 搬到緩衝 → 重新定義同一張貼圖。不多存檔、不多下載、哪張地圖都適用；
// 換好之前照舊用原圖，所以載圖不變慢，換的那一格也不等顯示卡（fenceSync 好了才換）。
// 每張自己決定（看不出差才壓）：壓完的誤差小＝ASTC（一點 1 位元組，原本 4）；誤差大（草地那種紅綠雜點，任何 ASTC 編法都救不了）＝16 位元色（每色最多差 4 階，一點 2 位元組）；半透明又壓不好的原樣留著。
// 拼圖集（地面）一律 16 位元色：相鄰的圖塊會落在同一個 4×4 格子裡，接縫互相染色（普隆德拉地面實測冒出小黃點）。
// 原廠對照：RO 客戶端的貼圖格式由 DirectX 驅動決定；roBrowser 一律 RGBA8。瀏覽器不會替網頁壓，所以自己壓（業界執行期壓縮同法：Ludicon spark、AMD Compressonator 的 GPU 版）。
// 哪些裝置：有 WEBGL_compressed_texture_astc（iPhone 全部、多數 Android）。電腦照舊。第一次用之前先壓一張小圖畫出來對答案，不對就整個不用。
// 區塊格式照 ASTC 規格（Khronos Data Format 1.3 §23）：
//   不透明的格＝RGB 兩端點（192 級）＋16 級權重；有透明的格＝RGBA 兩端點（192 級）＋8 級權重，或透明自己一組權重（128 級端點、3 級權重，透明值不走樣），取誤差小的。
// min：小圖不壓，省不到多少。用 ASTC 的條件：整張每個顏色的平均平方誤差 ≤ mse（16＝36 dB），而且誤差超過 peak 的格子不到 peaks（平均藏得住只壞幾格的）；剛好過關的最差幾張放大 4 倍看不出差別（圖在 PR 內文）
export const PACK = Object.freeze({ min: 128 * 128, mse: 16, peak: 200, peaks: 0.01 });
const W = 256; // 整數貼圖一邊幾格：一幀最多壓 65536 格＝1 MB
const NL = JSON.parse('"\\n"'); // 一行一個字串、用 NL 接：打包時不會變成真的換行（行數預算，同 odin-dof.mjs）
const VS = '#version 300 es' + NL + 'void main() { gl_Position = vec4(gl_VertexID == 1 ? 3.0 : -1.0, gl_VertexID == 2 ? 3.0 : -1.0, 0.0, 1.0); }';
const PACK_FS = [
  '#version 300 es',
  'precision highp float; precision highp int; precision highp sampler2D; precision highp usampler2D;',
  'uniform sampler2D uSrc; uniform usampler2D uTab; uniform ivec4 uLevel[12]; uniform int uFrom, uLevels; layout(location = 0) out uvec4 o; layout(location = 1) out uvec4 bad; // bad：[誤差平方和, 有透明, 有半透明, 這格特別差]，只算最大那一層',
  'vec4 p[16]; float g[16]; uvec4 B; // g：這一點的顏色有多重要（洞裡看不到，只在內插時沾到一點邊）',
  'void put(int at, int n, uint v) { int i = at >> 5, s = at & 31; B[i] |= v << s; if (s + n > 32) B[i + 1] |= v >> (32 - s); }',
  'uint flip(uint v) { v = ((v >> 1) & 0x55555555u) | ((v & 0x55555555u) << 1); v = ((v >> 2) & 0x33333333u) | ((v & 0x33333333u) << 2); v = ((v >> 4) & 0x0F0F0F0Fu) | ((v & 0x0F0F0F0Fu) << 4); v = ((v >> 8) & 0x00FF00FFu) | ((v & 0x00FF00FFu) << 8); return (v >> 16) | (v << 16); }',
  'float lift(int j, int n) { int w = n == 16 ? j * 4 + (j >> 2) : n == 8 ? j * 9 : j * 32; return float(w > 32 && n > 3 ? w + 1 : w) / 64.0; } // 權重編號 → 實際比例（規格 23.13）',
  'uvec4 tab(int v, int row) { return texelFetch(uTab, ivec2(v, row), 0); }',
  'vec4 near(vec4 v, int n, out ivec4 code) { ivec4 i = ivec4(clamp(v, 0.0, 255.0) + 0.5); // 端點 → 規格允許的那幾級裡最近的一個',
  '  if (n == 3) { code = ivec4(clamp(v, 0.0, 255.0) * 127.0 / 255.0 + 0.5); return vec4(code * 2 + (code >> 6)); }',
  '  uvec4 r = tab(i.r, 0), g = tab(i.g, 0), b = tab(i.b, 0), a = tab(i.a, 0); code = ivec4(r.x, g.x, b.x, a.x); return vec4(r.y, g.y, b.y, a.y); }',
  '// 一條線（四維，不管的那一維 on 給 0）：主軸 → 三輪（端點取到允許的級數、挑權重、量誤差，留最好的；再用最小平方修端點）。回傳誤差平方和',
  'float fit(vec4 on, int n, out ivec4 c0, out ivec4 c1, out int w[16]) {',
  '  vec4 m = vec4(0.0), z; float G = 0.0, N = float(n - 1), lo = 0.0, hi = 0.0, best = 1e18; for (int i = 0; i < 16; i++) { m += p[i] * on * g[i]; G += g[i]; } m /= G;',
  '  mat4 C = mat4(0.0); for (int i = 0; i < 16; i++) { z = p[i] * on - m; C += outerProduct(z, z) * g[i]; }',
  '  vec4 v = vec4(C[0][0], C[1][1], C[2][2], C[3][3]), ax = v.x >= max(v.y, max(v.z, v.w)) ? C[0] : v.y >= max(v.z, v.w) ? C[1] : v.z >= v.w ? C[2] : C[3], u0 = m, u1 = m;',
  '  for (int r = 0; r < 5; r++) { ax = C * ax; ax /= max(max(abs(ax.x), abs(ax.y)), max(max(abs(ax.z), abs(ax.w)), 1e-6)); } ax /= max(length(ax), 1e-6);',
  '  for (int i = 0; i < 16; i++) if (g[i] > 0.2) { float t = dot(p[i] * on - m, ax); lo = min(lo, t); hi = max(hi, t); }',
  '  vec4 a = m + ax * lo, b = m + ax * hi; int q[16];',
  '  for (int r = 0; r < 3; r++) { ivec4 i0, i1; vec4 x = near(a, n, i0), y = near(b, n, i1), d = (y - x) * on, P = vec4(0.0), Q = vec4(0.0); float l = max(dot(d, d), 1e-3), e = 0.0, A = 0.0, X = 0.0, D = 0.0;',
  '    for (int i = 0; i < 16; i++) { z = p[i] * on; q[i] = int(clamp(dot(z - x * on, d) / l, 0.0, 1.0) * N + 0.5); float t = lift(q[i], n), s = 1.0 - t; vec4 k = (mix(x, y, t) - p[i]) * on; e += dot(k, k) * g[i];',
  '      A += s * s * g[i]; X += s * t * g[i]; D += t * t * g[i]; P += s * z * g[i]; Q += t * z * g[i]; }',
  '    if (e < best) { best = e; c0 = i0; c1 = i1; u0 = x; u1 = y; w = q; }',
  '    float det = A * D - X * X; if (abs(det) < 1e-3) break; a = clamp((P * D - Q * X) / det, 0.0, 255.0); b = clamp((Q * A - P * X) / det, 0.0, 255.0); }',
  '  if (u1.r + u1.g + u1.b < u0.r + u0.g + u0.b) { ivec4 c = c0; c0 = c1; c1 = c; for (int i = 0; i < 16; i++) w[i] = n - 1 - w[i]; } // 規格：第二個端點的 RGB 和要比較大，不然會被當成另一種寫法',
  '  return best; }',
  'void trits(int at, int v[8], int from, int n) { // 端點 192 級＝一個三進位數＋6 位元：五個一組，三進位數查表併成 8 位元，拆開插在各自的 6 位元後面',
  '  int s = 0, k = 1; for (int i = 0; i < n; i++) { s += (v[from + i] >> 6) * k; k *= 3; } uint T = tab(s, 1).x; const ivec2 cut[5] = ivec2[5](ivec2(0, 2), ivec2(2, 2), ivec2(4, 1), ivec2(5, 2), ivec2(7, 1));',
  '  for (int i = 0; i < n; i++) { put(at, 6, uint(v[from + i] & 63)); put(at + 6, cut[i].y, (T >> cut[i].x) & uint((1 << cut[i].y) - 1)); at += 6 + cut[i].y; } }',
  'void main() {',
  '  int id = uFrom + int(gl_FragCoord.y) * ' + W + ' + int(gl_FragCoord.x), L = 0; for (int i = 1; i < uLevels; i++) if (id >= uLevel[i].x) L = i;',
  '  ivec4 lv = uLevel[L]; id -= lv.x; ivec2 at = ivec2(id % lv.y, id / lv.y) * 4; float low = 255.0, miss; bool holes = true;',
  '  for (int i = 0; i < 16; i++) { g[i] = 1.0; p[i] = floor(texelFetch(uSrc, min(at + ivec2(i & 3, i >> 2), lv.zw - 1), L) * 255.0 + 0.5); low = min(low, p[i].a); holes = holes && (p[i].a < 0.5 || p[i].a > 254.5); }',
  '  const vec4 RGB = vec4(1.0, 1.0, 1.0, 0.0); ivec4 a, b; int w[16]; B = uvec4(0u); uvec2 S = uvec2(0u); // S：權重的位元流，之後整條倒過來放在區塊尾端',
  '  if (low > 254.5) { miss = fit(RGB, 16, a, b, w); put(0, 17, 0x242u | (8u << 13)); int v[8] = int[8](a.r, b.r, a.g, b.g, a.b, b.b, 0, 0); trits(17, v, 0, 5); trits(55, v, 5, 1);',
  '    for (int i = 0; i < 16; i++) S[i >> 3] |= uint(w[i]) << ((i & 7) * 4); }',
  '  else { float one = fit(vec4(1.0), 8, a, b, w), A0 = 255.0, A1 = 0.0; ivec4 c, d; int q[16], z[16]; for (int i = 0; i < 16; i++) g[i] = 0.1 + 0.9 * p[i].a / 255.0; float two = fit(RGB, 3, c, d, q); // 透明自己一組：端點取最小最大；只有「洞」和「實心」的格子一定走這裡（透明值完全不變）',
  '    for (int i = 0; i < 16; i++) { A0 = min(A0, p[i].a); A1 = max(A1, p[i].a); } ivec4 e; vec4 r = near(vec4(A0, A1, 0.0, 0.0), 3, e); c.a = e.x; d.a = e.y;',
  '    for (int i = 0; i < 16; i++) { z[i] = r.y > r.x ? int(clamp((p[i].a - r.x) / (r.y - r.x), 0.0, 1.0) * 2.0 + 0.5) : 0; float x = mix(r.x, r.y, lift(z[i], 3)) - p[i].a; two += x * x; }',
  '    if (!holes && one <= two) { miss = one; put(0, 17, 0x053u | (12u << 13)); int v[8] = int[8](a.r, b.r, a.g, b.g, a.b, b.b, a.a, b.a); trits(17, v, 0, 5); trits(55, v, 5, 3);',
  '      for (int i = 0; i < 16; i++) { int k = i * 3, s = k & 31; S[k >> 5] |= uint(w[i]) << s; if (s > 29) S[1] |= uint(w[i]) >> (32 - s); } }',
  '    else { miss = two; put(0, 17, 0x451u | (12u << 13)); put(74, 2, 3u); for (int k = 0; k < 4; k++) { put(17 + k * 14, 7, uint(c[k])); put(24 + k * 14, 7, uint(d[k])); }',
  '      for (int g = 0; g < 7; g++) { int s = 0, k = 1; for (int i = g * 5; i < min(g * 5 + 5, 32); i++) { s += ((i & 1) == 0 ? q[i >> 1] : z[i >> 1]) * k; k *= 3; } S[g >> 2] |= tab(s, 1).x << ((g & 3) * 8); } } }',
  '  o = B | uvec4(0u, 0u, flip(S.y), flip(S.x)); bad = L == 0 && at.y < lv.w ? uvec4(uint(miss + 0.5), low > 254.5 ? 0u : 1u, holes ? 0u : 1u, miss > ' + PACK.peak * 48 + '.0 ? 1u : 0u) : uvec4(0u); }',
].join(NL);
// 誤差每 16×16 格加總一次（一段 1 MB 的結果縮成 4 KB 才讀回）
const SUM_FS = '#version 300 es' + NL + 'precision highp float; precision highp int; precision highp usampler2D; uniform usampler2D uSrc; out uvec4 o; void main() { ivec2 b = ivec2(gl_FragCoord.xy) * 16; uvec4 s = uvec4(0u); for (int y = 0; y < 16; y++) for (int x = 0; x < 16; x++) s += texelFetch(uSrc, b + ivec2(x, y), 0); o = s; }';
const COPY_FS = '#version 300 es' + NL + 'precision highp float; uniform sampler2D uSrc; out vec4 o; void main() { o = texelFetch(uSrc, ivec2(gl_FragCoord.xy), 0); }';

// 查表圖：第 0 列＝0～255 各自最近的 192 級端點 [編號, 實際值]（規格 23.17）；第 1 列＝五個三進位數 → 8 位元（規格 23.12 的解法反過來查）
export function packTables() {
  const t = new Uint8Array(256 * 2 * 2), level = c => { const m = c & 63, a = m & 1 ? 0x1FF : 0, b = (((m >> 1) << 4) | (m >> 5)) & 0x1FF; const v = ((c >> 6) * 5 + b) ^ a; return (a & 0x80) | (v >> 2); };
  const all = Array.from({ length: 192 }, (_, c) => level(c)); for (let v = 0; v < 256; v++) { let best = 0; for (let c = 1; c < 192; c++) if (Math.abs(all[c] - v) < Math.abs(all[best] - v)) best = c; t[v * 2] = best; t[v * 2 + 1] = all[best]; }
  for (let T = 255; T >= 0; T--) { const b = (i, n = 1) => (T >> i) & ((1 << n) - 1); let C, x4, x3, x2, x1, x0; if (b(2, 3) === 7) { C = (b(5, 3) << 2) | b(0, 2); x4 = x3 = 2; } else { C = b(0, 5); if (b(5, 2) === 3) { x4 = 2; x3 = b(7); } else { x4 = b(7); x3 = b(5, 2); } }
    const c = (i, n = 1) => (C >> i) & ((1 << n) - 1); if (c(0, 2) === 3) { x2 = 2; x1 = c(4); x0 = (c(3) << 1) | (c(2) & ~c(3) & 1); } else if (c(2, 2) === 3) { x2 = 2; x1 = 2; x0 = c(0, 2); } else { x2 = c(4); x1 = c(2, 2); x0 = (c(1) << 1) | (c(0) & ~c(1) & 1); }
    if (x0 < 3 && x1 < 3 && x2 < 3 && x3 < 3 && x4 < 3) t[512 + 2 * (x0 + 3 * x1 + 9 * x2 + 27 * x3 + 81 * x4)] = T; }
  return t;
}
// 一張圖的每一層：[第一格的編號, 寬幾格, 寬, 高]；blocks＝總格數
export function packLevels(w, h, mips) {
  const rows = []; let at = 0; for (let l = 0; ; l++) { const x = Math.max(1, w >> l), y = Math.max(1, h >> l), bx = (x + 3) >> 2, by = (y + 3) >> 2; rows.push([at, bx, x, y]); at += bx * by; if (!mips || (x === 1 && y === 1)) return { rows, blocks: at }; }
}
// 小考卷（8×8）：左上漸層、右上兩色相間、左下有透明洞、右下半透明漸層
function quiz() {
  const t = new Uint8Array(256); for (let y = 0; y < 8; y++) for (let x = 0; x < 8; x++) { const i = (y * 8 + x) * 4, l = x < 4, top = y < 4, v = (x & 3) + (y & 3);
    t.set(top ? (l ? [40 + v * 20, 90 + v * 10, 200 - v * 15, 255] : (x + y) & 1 ? [210, 60, 30, 255] : [30, 40, 90, 255]) : l ? ((x ^ y) & 2 ? [0, 0, 0, 0] : [120, 170, 60, 255]) : [200 - v * 12, 180 - v * 12, 90, 40 + v * 30], i); }
  return t;
}

export function createTexPack(gl) {
  const ext = gl.getExtension('WEBGL_compressed_texture_astc'); if (!ext) return null;
  const waiting = [], flying = [], state = { astc: 0, rgb16: 0, kept: 0, saved: 0, ok: null }; // waiting：還沒壓完的；flying：等顯示卡做完的 { sync, sums, parts: [job, 第幾列, 幾列]…, jobs: 這批壓完的 }；saved：省了幾個位元組；ok：對過答案沒
  // 換圖時排著隊的貼圖會被刪掉：自己記一筆，不問顯示卡 isTexture（那是同步呼叫，一張等一次）
  const gone = new WeakSet(), remove = gl.deleteTexture; gl.deleteTexture = function (t) { if (t) gone.add(t); return remove.call(this, t); };
  // 三支程式開機時送去編譯、不等它（問結果會卡住主執行緒）；第一次用到是地圖貼圖載好之後，早就好了
  const build = code => { const p = gl.createProgram(); for (const [type, text] of [[gl.VERTEX_SHADER, VS], [gl.FRAGMENT_SHADER, code]]) { const s = gl.createShader(type); gl.shaderSource(s, text); gl.compileShader(s); gl.attachShader(p, s); gl.deleteShader(s); } gl.linkProgram(p); return p; };
  const pack = build(PACK_FS), sum = build(SUM_FS), copy = build(COPY_FS), vao = gl.createVertexArray(), spots = new Map([[pack, {}], [sum, {}], [copy, {}]]), spot = (p, name) => (spots.get(p)[name] ??= gl.getUniformLocation(p, name));
  const grid = (format, w, h) => { const t = gl.createTexture(); gl.bindTexture(gl.TEXTURE_2D, t); gl.texStorage2D(gl.TEXTURE_2D, 1, format, w, h); for (const k of [gl.TEXTURE_MIN_FILTER, gl.TEXTURE_MAG_FILTER]) gl.texParameteri(gl.TEXTURE_2D, k, gl.NEAREST); return t; };
  const table = grid(gl.RG8UI, 256, 2); gl.texSubImage2D(gl.TEXTURE_2D, 0, 0, 0, 256, 2, gl.RG_INTEGER, gl.UNSIGNED_BYTE, packTables());
  const onto = (...list) => { const f = gl.createFramebuffer(); gl.bindFramebuffer(gl.FRAMEBUFFER, f); list.forEach((t, i) => gl.framebufferTexture2D(gl.FRAMEBUFFER, gl.COLOR_ATTACHMENT0 + i, gl.TEXTURE_2D, t, 0)); gl.drawBuffers(list.map((_, i) => gl.COLOR_ATTACHMENT0 + i)); return f; };
  const bad = grid(gl.RGBA32UI, W, W), frame = onto(grid(gl.RGBA32UI, W, W), bad), tally = onto(grid(gl.RGBA32UI, 16, 16)), spare = gl.createFramebuffer(); gl.bindFramebuffer(gl.FRAMEBUFFER, null); gl.bindTexture(gl.TEXTURE_2D, null);
  const jobOf = (texture, w, h, mips, atlas = false) => ({ texture, w, h, mips, atlas, ...packLevels(w, h, mips), at: 0, blobs: null, tally: [0, 0, 0, 0] }), lose = job => { if (job.blobs) gl.deleteBuffer(job.blobs); job.blobs = null; };
  const draw = (program, target, source, w, h) => { gl.bindFramebuffer(gl.FRAMEBUFFER, target); gl.useProgram(program); gl.bindVertexArray(vao); gl.activeTexture(gl.TEXTURE0); gl.bindTexture(gl.TEXTURE_2D, source); gl.uniform1i(spot(program, 'uSrc'), 0); gl.viewport(0, 0, w, h); gl.drawArrays(gl.TRIANGLES, 0, 3); };
  const store = (buffer, w, h, at) => { gl.bindBuffer(gl.PIXEL_PACK_BUFFER, buffer); gl.readPixels(0, 0, w, h, gl.RGBA_INTEGER, gl.UNSIGNED_INT, at); gl.bindBuffer(gl.PIXEL_PACK_BUFFER, null); };
  const room = n => { const b = gl.createBuffer(); gl.bindBuffer(gl.PIXEL_PACK_BUFFER, b); gl.bufferData(gl.PIXEL_PACK_BUFFER, n, gl.STREAM_COPY); return b; };
  // 壓一段（最多 65536 格），接在 job.blobs 後面；誤差加總（一列 16 組、256 位元組）放進這一批共用的 sums。回傳壓了幾格
  function encode(job, batch) {
    const { rows, blocks } = job, list = new Int32Array(48); rows.forEach((r, i) => list.set(r, i * 4));
    job.blobs ??= room(Math.ceil(blocks / W) * W * 16); const high = Math.min(W, Math.ceil((blocks - job.at) / W)); gl.bindFramebuffer(gl.FRAMEBUFFER, frame); gl.clearBufferuiv(gl.COLOR, 1, new Uint32Array(4));
    gl.useProgram(pack); gl.activeTexture(gl.TEXTURE1); gl.bindTexture(gl.TEXTURE_2D, table); gl.uniform1i(spot(pack, 'uTab'), 1); gl.uniform1i(spot(pack, 'uLevels'), rows.length); gl.uniform1i(spot(pack, 'uFrom'), job.at); gl.uniform4iv(spot(pack, 'uLevel[0]'), list);
    draw(pack, frame, job.texture, W, high); store(job.blobs, W, high, job.at * 16); const lines = Math.ceil(high / 16); draw(sum, tally, bad, 16, lines); store(batch.sums, 16, lines, batch.lines * 256); batch.parts.push([job, batch.lines, lines]); batch.lines += lines; job.at += W * high; return W * high;
  }
  // 換：同一個貼圖物件逐層重新定義，拿著它的人都不用改
  function toAstc(job) {
    gl.bindTexture(gl.TEXTURE_2D, job.texture); gl.bindBuffer(gl.PIXEL_UNPACK_BUFFER, job.blobs);
    job.rows.forEach(([at, , w, h], l) => gl.compressedTexImage2D(gl.TEXTURE_2D, l, ext.COMPRESSED_RGBA_ASTC_4x4_KHR, w, h, 0, ((w + 3) >> 2) * ((h + 3) >> 2) * 16, at * 16)); gl.bindBuffer(gl.PIXEL_UNPACK_BUFFER, null);
  }
  function to16(job, format) { // 照抄到一張 16 位元的，再整張抄回原本的貼圖物件
    state.rgb16++; state.saved += job.blocks * 32;
    const t = grid(format, job.w, job.h); gl.bindFramebuffer(gl.FRAMEBUFFER, spare); gl.framebufferTexture2D(gl.FRAMEBUFFER, gl.COLOR_ATTACHMENT0, gl.TEXTURE_2D, t, 0); draw(copy, spare, job.texture, job.w, job.h);
    gl.copyTexImage2D(gl.TEXTURE_2D, 0, format, 0, 0, job.w, job.h, 0); if (job.mips) gl.generateMipmap(gl.TEXTURE_2D); gl.framebufferTexture2D(gl.FRAMEBUFFER, gl.COLOR_ATTACHMENT0, gl.TEXTURE_2D, null, 0); gl.deleteTexture(t);
  }
  function settle(job) {
    const all = job.rows[1]?.[0] ?? job.blocks, [miss, clear, soft, worse] = job.tally; // all：最大那一層幾格
    if (miss <= all * 48 * PACK.mse && worse <= all * PACK.peaks) { toAstc(job); state.astc++; state.saved += job.blocks * 48; } else if (soft) state.kept++; else to16(job, clear ? gl.RGB5_A1 : gl.RGB565);
  }
  // 顯示卡做完的一批：誤差一次讀回、分給各張；這批壓完的就換上去
  function land({ sync, sums, lines, parts, jobs }) {
    const n = new Uint32Array(lines * 64); gl.deleteSync(sync); gl.bindBuffer(gl.PIXEL_PACK_BUFFER, sums); gl.getBufferSubData(gl.PIXEL_PACK_BUFFER, 0, n); gl.bindBuffer(gl.PIXEL_PACK_BUFFER, null); gl.deleteBuffer(sums);
    for (const [job, from, count] of parts) for (let i = from * 64; i < (from + count) * 64; i++) job.tally[i & 3] += n[i];
    for (const job of jobs) { if (!gone.has(job.texture)) settle(job); lose(job); }
  }
  const newBatch = () => ({ sync: null, sums: room(W * W), lines: 0, parts: [], jobs: [] }); // 64 KB：最多 256 段，夠一幀全是最小的圖
  // 借用時別人的狀態：混色、深度測試、裁切關掉再還；程式、頂點、貼圖、畫布綁定留空，同 Legacy 每一趟之後（PostProcess.js afterRenderPass）
  function borrow(work) {
    const on = [gl.BLEND, gl.DEPTH_TEST, gl.SCISSOR_TEST, gl.CULL_FACE].filter(k => gl.isEnabled(k)); for (const k of on) gl.disable(k);
    work(); for (const unit of [gl.TEXTURE1, gl.TEXTURE0]) { gl.activeTexture(unit); gl.bindTexture(gl.TEXTURE_2D, null); }
    gl.bindVertexArray(null); gl.useProgram(null); gl.bindFramebuffer(gl.FRAMEBUFFER, null); gl.viewport(0, 0, gl.drawingBufferWidth, gl.drawingBufferHeight); for (const k of on) gl.enable(k);
  }
  // 對答案：兩種格式各壓一次小考卷、真的貼上去畫、讀回來比（第一次要用之前同步做一次）
  function check() {
    const want = quiz(), solid = want.map((v, i) => (i % 4 === 3 ? 255 : v)), seen = (data, change) => { const t = gl.createTexture(), out = grid(gl.RGBA8, 8, 8), got = new Uint8Array(256); gl.bindTexture(gl.TEXTURE_2D, t); gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGBA, 8, 8, 0, gl.RGBA, gl.UNSIGNED_BYTE, data); gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MIN_FILTER, gl.NEAREST);
      const job = jobOf(t, 8, 8, false); change(job); lose(job); gl.bindFramebuffer(gl.FRAMEBUFFER, spare); gl.framebufferTexture2D(gl.FRAMEBUFFER, gl.COLOR_ATTACHMENT0, gl.TEXTURE_2D, out, 0); draw(copy, spare, t, 8, 8); gl.readPixels(0, 0, 8, 8, gl.RGBA, gl.UNSIGNED_BYTE, got); gl.framebufferTexture2D(gl.FRAMEBUFFER, gl.COLOR_ATTACHMENT0, gl.TEXTURE_2D, null, 0); gl.deleteTexture(t); gl.deleteTexture(out); return got; };
    let good = false; borrow(() => { const batch = newBatch(), a = seen(want, job => { encode(job, batch); toAstc(job); }), b = seen(solid, job => to16(job, gl.RGB565)); state.rgb16 = state.saved = 0; gl.deleteBuffer(batch.sums); good = want.every((v, i) => Math.abs(v - a[i]) <= 20) && solid.every((v, i) => Math.abs(v - b[i]) <= 5); }); return good;
  }
  return {
    state, check,
    add(texture, w, h, { mips = false, atlas = false } = {}) { if (state.ok !== false && w * h >= PACK.min) waiting.push(jobOf(texture, w, h, mips, atlas)); }, // 已經整張上傳好的貼圖；mips：有縮圖；atlas：好幾張拼成的
    // 每幀畫完叫一次：顯示卡做完的換上去，再壓最多 1 MB。中間被刪掉的（換圖）跳過
    step() {
      if (!waiting.length && !flying.length) return; if (!(state.ok ??= check())) { waiting.length = 0; return; }
      if (flying.length && gl.clientWaitSync(flying[0].sync, 0, 0) !== gl.TIMEOUT_EXPIRED) borrow(() => land(flying.shift()));
      if (!waiting.length || flying.length > 2) return;
      borrow(() => { let batch = null; for (let left = W * W; waiting.length && left > 0;) { const job = waiting[0]; if (gone.has(job.texture)) { waiting.shift(); lose(job); continue; } if (job.atlas) { to16(job, gl.RGB5_A1); waiting.shift(); break; } left -= encode(job, batch ??= newBatch()); if (job.at >= job.blocks) batch.jobs.push(waiting.shift()); }
        if (batch) { batch.sync = gl.fenceSync(gl.SYNC_GPU_COMMANDS_COMPLETE, 0); flying.push(batch); } }); gl.flush();
    },
    contextRestored() { waiting.length = flying.length = 0; }, // 換新環境（odin-rbl-context.mjs）：程式與查表圖由殼重放；貼圖都重傳、會再排一次
    diagnostics: () => ({ ...state, waiting: waiting.length, flying: flying.reduce((n, b) => n + b.jobs.length, 0) }),
  };
}

// 整個舞台一個；沒裝（電腦、不支援）或對答案沒過時 packTexture 什麼都不做，照舊用原圖
let current = null;
export function installTexPack(gl) { return (current = createTexPack(gl)); }
export const packTexture = (texture, w, h, kind) => current?.add(texture, w, h, kind);
