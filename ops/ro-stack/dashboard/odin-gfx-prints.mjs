// G8L-211 沙地、雪地留下的痕跡（使用者 12/24：「玩家在走路的時候，地上可不可以有沙子的痕跡」；看過第一版：「沒看到人物走的腳印」；第二版：「蠍子應該是拖著身體…一條沿著它身體的那個線」
//   「他放那一招技能，範圍很大，卻沒有影響到那個沙漠的沙？」）。三種：一步一個的腳印、爬行的一條拖痕、大範圍技能掀過的一塊（原本的腳印抹平，留淺坑與往外的紋路）。
// 大招只有一套效果、不寫單招特例（使用者 12/24：「希望有一個共用的方式…根據範圍直接給相對應的沙子效果」）：同一種淺痕照範圍放大縮小，範圍從伺服器的技能資料來（odin-skill-areas.mjs）。
// 做法：踩下、拖過、打到的那一刻寫幾片貼地的小四邊形（四個角照地面高度），之後不再動它；形狀在片段著色器裡算，拉多近邊緣都清楚。
//   畫在地面之後、人物之前，用「乘上去」的混色：凹下去的地方微暗、迎光那一側亮一點點，沙的紋理照樣透出來；沒有凸起來的東西。只在沙地、雪地；沒有痕跡就不畫。
// 為什麼不用一張痕跡圖（第一版）：一格 16 點畫不出鞋形，要清楚得 32 點以上＝3.2 MB 而且整片地面每個點多讀一次；小片一個 216 位元組、只畫痕跡那一點大（數字在 g211-weather-touch/REPORT.md）。
// 原廠對照：Legacy 這一版與 rAthena 都沒有腳印（上游之後的 Footprints.js 由官方客戶端轉寫，不搬）；技能的地面圖（EffectTable.js）演完就沒了，不動地面。
const NL = JSON.parse('"\\n"'); // a line break the stage bundler does not fold into a literal one (odin-dof.mjs)

export const PRINTS = Object.freeze({
  max: 448, life: 28, gust: 1.3, // 腳印與拖痕最多幾片（滿了蓋掉最舊的）、幾秒被風填平、陣風最大時快幾倍（1＋這個）
  near: 0.26, worn: 0.35, // 新的踩在舊的上面（中心差這麼近）：舊的只剩幾成。同一塊地來回走不會越疊越深
  blasts: 5, patch: 9, // 大招痕跡最多幾塊、一塊最多切成幾片見方（貼著起伏的地）；打在差不多同一個地方＝同一塊重來，不疊
});
export const KIND = Object.freeze({ shoe: 0, paw: 1, claw: 2, dots: 3, round: 4, crawl: 5, pit: 6, drag: 7, blast: 8 }); // 鞋印、獸掌、鳥爪、小點、圓印（波利）、爬行的拖痕、倒地的坑、被擊退的拖痕、大招
const SPAN = [[0.15, 0.27], [0.2, 0.2], [0.2, 0.24], [0.26, 0.2], [0.42, 0.42], null, [1.25, 1.25], [0.22, 0.62]]; // 一步一個的：大小 1 時的半寬、半長（格）；著色器裡的形狀同一個單位
const FLOATS = 9, QUAD = FLOATS * 6, WAY = [0, 1, 2, 0, 2, 3], ROOM = PRINTS.max + PRINTS.blasts * PRINTS.patch ** 2; // WAY：四個角（左後、右後、右前、左前）怎麼排成兩個三角形

// 痕跡表（沒有 WebGL，node 直接測）。height(x, z)＝那一點地面多高（往上為正）
export function createPrints(height) {
  const T = PRINTS, data = new Float32Array(ROOM * QUAD), born = new Float64Array(ROOM).fill(-Infinity), at = new Float32Array(ROOM * 2), kinds = new Uint8Array(ROOM), blasts = Array.from({ length: T.blasts }, () => ({ x: 0, z: 0, R: 0, n: 0, born: -Infinity })), dirty = [];
  let head = 0, clock = 0;
  const touched = i => { let r = dirty.find(d => i >= d[0] - 8 && i <= d[1] + 8); if (!r) { if (dirty.length < 8) { dirty.push([i, i]); return; } r = dirty.at(-1); } r[0] = Math.min(r[0], i); r[1] = Math.max(r[1], i); }; // 要重傳的幾段 [從, 到]，最多 8 段
  // 第 i 片：四個角 [世界 x, z, 形狀座標 u, v, 什麼時候留下的]、種類（＋0.5＝左腳／有腳的爬行）、多深、往前的角度
  function quad(i, corners, kind, ink, angle) {
    let x = 0, z = 0, t = -Infinity; for (const c of corners) { x += c[0] / 4; z += c[1] / 4; t = Math.max(t, c[4]); } born[i] = t; at[i * 2] = x; at[i * 2 + 1] = z; kinds[i] = kind;
    for (let k = 0, o = i * QUAD; k < 6; k++, o += FLOATS) { const c = corners[WAY[k]]; data[o] = c[0]; data[o + 1] = -height(c[0], c[1]); data[o + 2] = c[1]; data[o + 3] = c[2]; data[o + 4] = c[3]; data[o + 5] = kind; data[o + 6] = c[4]; data[o + 7] = ink; data[o + 8] = angle; }
    touched(i);
  }
  const next = () => { const i = head; head = (head + 1) % T.max; return i; }, fade = (i, k) => { for (let o = i * QUAD + 7, c = 0; c < 6; c++, o += FLOATS) data[o] *= k; touched(i); };
  // 一塊方的切成 n×n 片：中心、往前的方向、半寬半長（世界）、形狀座標的半寬半長
  function patches(n, slot, x, z, fx, fz, w, l, hw, hl, kind, ink, angle) {
    const corner = (a, b) => { const u = 2 * a / n - 1, v = 2 * b / n - 1; return [x + v * l * fx - u * w * fz, z + v * l * fz + u * w * fx, u * hw, v * hl, clock]; }; // 右手邊＝(−fz, fx)
    for (let b = 0; b < n; b++) for (let a = 0; a < n; a++) quad(slot(b * n + a), [corner(a, b), corner(a + 1, b), corner(a + 1, b + 1), corner(a, b + 1)], kind, ink, angle);
  }
  return {
    data, get clock() { return clock; }, get dirty() { return dirty.length > 0; },
    // 走一格：風大填得快
    step(dt, gust) { clock += dt * (1 + T.gust * Math.max(0, gust - 0.35)); },
    // 一步一個的（鞋、掌、爪、點、圓印）與倒地、被擊退。side：左右腳（±1）；ink：多深（0～1）
    stamp(kind, x, z, fx, fz, size = 1, ink = 1, side = 1) {
      const [hw, hl] = SPAN[kind], reach = T.near * size; if (kind <= KIND.round) for (let i = 0; i < T.max; i++) if (kinds[i] <= KIND.round && clock - born[i] < T.life && Math.hypot(at[i * 2] - x, at[i * 2 + 1] - z) < reach) fade(i, T.worn);
      patches(kind === KIND.pit && size > 0.5 ? 3 : 1, next, x, z, fx, fz, hw * size, hl * size, hw, hl, kind + (side < 0 ? 0.5 : 0), ink, Math.atan2(fz, fx));
    },
    // 拖痕的一段：a、b＝{ x, z, nx, nz（往右手邊半個寬）, v（拖了幾格）, t（那時候的 clock） }，兩段共用同一個接頭所以轉彎是連的。legs：兩側有腳點
    strip(a, b, ink, legs) {
      const wide = legs ? 1.9 : 1.15; quad(next(), [[a.x - a.nx * wide, a.z - a.nz * wide, -wide, a.v, a.t], [a.x + a.nx * wide, a.z + a.nz * wide, wide, a.v, a.t], [b.x + b.nx * wide, b.z + b.nz * wide, wide, b.v, b.t], [b.x - b.nx * wide, b.z - b.nz * wide, -wide, b.v, b.t]], KIND.crawl + (legs ? 0.5 : 0), ink, Math.atan2(b.z - a.z, b.x - a.x));
    },
    // 大招掀過的一塊：半徑 R（格）裡原本的痕跡抹平，再留下淺坑與往外的紋路。angle：轉個方向，每次不一樣
    blast(x, z, R, angle) {
      for (let i = 0; i < T.max; i++) if (clock - born[i] < T.life) { const d = Math.hypot(at[i * 2] - x, at[i * 2 + 1] - z); if (d < R) fade(i, d < R * 0.8 ? 0 : 0.35); }
      let k = blasts.findIndex(b => clock - b.born < T.life && Math.hypot(b.x - x, b.z - z) < 0.5 * Math.max(b.R, R)); if (k >= 0) R = Math.max(R, blasts[k].R); else { k = 0; blasts.forEach((b, i) => { if (b.born < blasts[k].born) k = i; }); }
      const b = blasts[k], first = T.max + k * T.patch ** 2, n = Math.min(T.patch, Math.max(3, Math.ceil(2 * R / 1.2))); blasts.forEach((o, j) => { if (j !== k && clock - o.born < T.life && Math.hypot(o.x - x, o.z - z) < R) { for (let i = 0; i < o.n; i++) fade(T.max + j * T.patch ** 2 + i, 0.3); } });
      b.x = x; b.z = z; b.R = R; b.n = n * n; b.born = clock; patches(n, i => first + i, x, z, 1, 0, R, R, 1, 1, KIND.blast + Math.min(R, 15) / 16, 1, angle);
    },
    // 還看得見的在哪幾段：[第一片, 幾片]
    live() {
      const out = []; let n = 0; while (n < T.max && clock - born[(head - 1 - n + T.max) % T.max] < T.life) n++;
      for (const [k, b] of blasts.entries()) if (clock - b.born < T.life) out.push([T.max + k * T.patch ** 2, b.n]);
      if (n) { const first = (head - n + T.max) % T.max; if (first + n <= T.max) out.push([first, n]); else out.push([first, T.max - first], [0, first + n - T.max]); } return out;
    },
    take() { return dirty.splice(0).map(([a, b]) => [a, b - a + 1]); }, // 要上傳的那幾段 [第一片, 幾片]；拿走就清空
    resend() { dirty.length = 0; dirty.push([0, ROOM - 1]); },
    clear() { born.fill(-Infinity); for (const b of blasts) b.born = -Infinity; head = clock = dirty.length = 0; },
  };
}

export const PRINT_VS = [
  '#version 300 es',
  '// g8l print vs',
  'precision highp float; layout(location = 0) in vec3 aPos; layout(location = 1) in vec4 aMark; layout(location = 2) in vec2 aInk; // 位置｜(形狀座標 u, v, 種類＋0.5, 留下的時刻)｜(多深, 往前的角度)',
  'uniform mat4 uMV; uniform mat4 uP; uniform vec4 uNow; uniform vec2 uSun; // (現在, 幾秒填平, 霧起, 霧迄)｜光從哪邊來（世界 x, z）',
  'out vec4 vP; out vec4 vK;',
  'void main() {',
  '  float age = (uNow.x - aMark.w) / uNow.y, u = clamp((age - 0.15) / 0.75, 0.0, 1.0), k = aInk.x * (1.0 - u * u * (3.0 - 2.0 * u)); vec4 e = uMV * vec4(aPos, 1.0); float far = length(e.xyz), kind = floor(aMark.z); // 前 4 秒不變，後半段淡得快，約 25 秒看不見',
  '  k *= 1.0 - smoothstep(uNow.z, uNow.w, far); vec4 p = uP * e, q = uP * vec4(e.xyz * (1.0 - (kind > 7.5 ? 0.6 : 0.3) / far), 1.0); p.z = q.z / q.w * p.w; gl_Position = aInk.x > 0.0 ? p : vec4(2.0, 2.0, 2.0, 1.0); // 往鏡頭靠一點：不會和地面搶',
  '  vec2 f = kind > 7.5 ? vec2(1.0, 0.0) : vec2(cos(aInk.y), sin(aInk.y)); vP = vec4(aMark.xy, dot(uSun, vec2(-f.y, f.x)), dot(uSun, f)); vK = vec4(kind, k, kind > 7.5 ? fract(aMark.z) * 16.0 : fract(aMark.z) > 0.25 ? -1.0 : 1.0, kind == 5.0 ? 0.0 : kind > 7.5 ? aInk.y : fract(aMark.w * 0.731 + aInk.y) * 6.2832);',
  '}',
].join(NL);
export const PRINT_FS = [
  '#version 300 es',
  '// g8l print fs',
  'precision highp float; in vec4 vP; in vec4 vK; out vec4 o; uniform sampler2D uNoise; uniform vec3 uShade; // uNoise：雲與起伏雜訊（只有大招用）； 凹下去的地方往哪個顏色暗（沙偏褐、雪偏藍）',
  'float el(vec2 p, vec2 c, vec2 r) { return (length((p - c) / r) - 1.0) * min(r.x, r.y); }',
  'float both(float a, float b, float k) { float h = clamp(0.5 + 0.5 * (b - a) / k, 0.0, 1.0); return mix(b, a, h) - k * h * (1.0 - h); }',
  'float toe(vec2 p, vec2 b) { float h = clamp(dot(p, b) / dot(b, b), 0.0, 1.0); return length(p - b * h) - 0.026 + 0.012 * h; } // 一根趾頭：從掌心到趾尖，越來越細',
  'float deep(vec2 p) { // 這一點壓多深 0～1',
  '  float k = vK.x, s = vK.w; if (k < 4.5) p += 0.005 * vec2(sin(p.y * 31.0 + s), sin(p.x * 37.0 + s * 1.7));',
  '  if (k < 0.5) { p.x *= vK.z; return 1.0 - smoothstep(-0.034, 0.018, both(el(p, vec2(0.012, 0.075), vec2(0.086, 0.125)), el(p, vec2(-0.006, -0.128), vec2(0.066, 0.084)), 0.07)); }', // 鞋：前掌＋腳跟，中間收腰
  '  if (k < 1.5) { float d = el(p, vec2(0.0, -0.045), vec2(0.075, 0.062)); d = min(d, el(p, vec2(0.0, 0.082), vec2(0.03, 0.038))); d = min(d, el(vec2(abs(p.x), p.y), vec2(0.072, 0.05), vec2(0.027, 0.034))); return 0.9 * (1.0 - smoothstep(-0.02, 0.014, d)); }', // 獸掌：一塊肉墊、三個小點
  '  if (k < 2.5) { float d = min(toe(p, vec2(0.0, 0.17)), toe(vec2(abs(p.x), p.y), vec2(0.105, 0.115))); return 0.95 * (1.0 - smoothstep(-0.014, 0.012, min(d, toe(p, vec2(0.0, -0.085))))); }', // 鳥爪：前三趾、後一趾
  '  if (k < 3.5) { vec2 a = vec2(abs(p.x) - 0.15, p.y); float d = min(length(a - vec2(0.02, 0.075)), min(length(a + vec2(0.0, 0.01)), length(a - vec2(0.025, -0.095)))) - 0.024; return 0.95 * (1.0 - smoothstep(-0.016, 0.012, d)); }', // 小點：左右各三個
  '  if (k < 4.5) return 0.75 * (1.0 - smoothstep(0.16, 0.36, length(p * vec2(1.0, 1.08)) + 0.02 * sin(atan(p.y, p.x) * 3.0 + s))); // 波利：淺淺一個圓印',
  '  if (k < 5.5) { float a = abs(p.x), t = 0.62 * (1.0 - smoothstep(0.15, 1.0, a + 0.07 * sin(p.y * 7.0) + 0.05 * sin(p.y * 17.0))); if (vK.z < 0.0) t = max(t, 0.5 * (1.0 - smoothstep(0.1, 0.24, length(vec2((a - 1.5) * 0.7, fract(p.y * 3.6 + step(0.0, p.x) * 0.5) - 0.5))))); return t; } // 爬行：一條淺拖痕，中間最深、邊緣柔；有腳的兩側淡淡的點',
  '  if (k < 6.5) return 0.6 * (1.0 - smoothstep(0.25, 1.12, length(p * vec2(1.0, 1.15)) + 0.09 * sin(atan(p.y, p.x) * 3.0 + s) + 0.05 * sin(atan(p.y, p.x) * 7.0 - s))); // 倒地：一片淺坑，邊緣慢慢沒掉',
  '  if (k < 7.5) { float t = p.y / 0.6; return 0.75 * (1.0 - smoothstep(0.02, 0.055, abs(abs(p.x) - 0.115))) * (1.0 - smoothstep(0.5, 1.0, abs(t))); } // 被擊退：兩道短痕',
  // 大招：形狀座標＝佔半徑幾成
  '  float r = length(p), f = 0.032 * sqrt(vK.z); vec2 w = p / max(r, 1e-3); // 大招：淺坑加往外掃開的紋路。沿著圓周取雜訊、往外幾乎不變＝粗細不一、斷斷續續的一道道；範圍越大紋路越多',
  '  float n = textureLod(uNoise, w * (f + 0.014 * r) + s * 0.37, 0.0).g, m = textureLod(uNoise, w * (f * 2.6 + 0.03 * r) - s * 0.21, 0.0).g;',
  '  return max(0.54 * smoothstep(0.44, 0.7, n * 0.58 + m * 0.42) * smoothstep(0.06, 0.3, r) * (1.0 - smoothstep(0.35 + 0.75 * n, 0.98, r)), 0.62 * (1.0 - smoothstep(0.02, 0.44, r + 0.25 * (n - 0.45))));',
  '}',
  'void main() {',
  '  float kind = vK.x, k = vK.y; vec2 p = vP.xy, l = vP.zw * (kind > 7.5 ? 0.028 : kind > 5.5 ? 0.05 : kind > 4.5 ? 0.12 : 0.016); if (k < 0.01) discard; float a = deep(p + l), b = deep(p - l), d = 0.5 * (a + b), s = a - b;', // 往光那邊走一點點還在坑裡＝這面牆迎著光
  '  float up = max(s, 0.0), dark = d * (0.22 + (kind > 4.5 ? 0.0 : 0.7) * dot(p, vP.zw)) * (1.0 - 0.7 * up) + 0.2 * max(-s, 0.0); vec3 m = 1.0 - k * clamp(dark, 0.0, 0.4) * uShade + k * 0.24 * up;',
  '  if (kind > 7.5) m *= 1.0 + 0.05 * k * (1.0 - smoothstep(0.65, 0.95, length(p))); // 剛翻過的沙亮一點點',
  '  o = vec4(clamp(m, 0.0, 2.0) * 0.5, 1.0); // 混色是 2 × 這裡 × 畫面：0.5＝不變',
  '}',
].join(NL);

export function installPrints({ gl, glState, WebGL, height, noise }) {
  const T = PRINTS, prints = createPrints(height), prog = WebGL.createShaderProgram.call(WebGL, gl, PRINT_VS, PRINT_FS), loc = {}; let vao = null, buf = null;
  for (const k of ['uMV', 'uP', 'uNow', 'uSun', 'uShade', 'uNoise']) loc[k] = gl.getUniformLocation(prog, k);
  function build() {
    vao = gl.createVertexArray(); buf = gl.createBuffer(); gl.bindVertexArray(vao); gl.bindBuffer(gl.ARRAY_BUFFER, buf); gl.bufferData(gl.ARRAY_BUFFER, prints.data.byteLength, gl.DYNAMIC_DRAW); prints.resend();
    for (const [i, n, off] of [[0, 3, 0], [1, 4, 12], [2, 2, 28]]) { gl.enableVertexAttribArray(i); gl.vertexAttribPointer(i, n, gl.FLOAT, false, FLOATS * 4, off); }
    gl.bindVertexArray(null); gl.bindBuffer(gl.ARRAY_BUFFER, null);
  }
  let drawn = 0;
  return {
    prints, get drawn() { return drawn; },
    free() { prints.clear(); if (vao) { gl.deleteVertexArray(vao); gl.deleteBuffer(buf); } vao = buf = null; }, // 換圖：下一次踩到沙地再建
    lost() { vao = buf = null; },
    // 地面畫完之後叫。sun：光從哪邊來（世界 x, z，長度 0～1）；fog：[起, 迄]；snow：雪地
    draw(view, proj, sun, fog, snow) {
      drawn = 0; const live = prints.live(); if (!live.length) return; if (!vao) build();
      const blend = gl.isEnabled(gl.BLEND), depth = gl.isEnabled(gl.DEPTH_TEST), func = [...glState.blend], prev = glState.program, mask = glState.depthMask;
      gl.bindVertexArray(vao); if (prints.dirty) { gl.bindBuffer(gl.ARRAY_BUFFER, buf); for (const [i, n] of prints.take()) gl.bufferSubData(gl.ARRAY_BUFFER, i * QUAD * 4, prints.data, i * QUAD, n * QUAD); gl.bindBuffer(gl.ARRAY_BUFFER, null); }
      gl.useProgram(prog); gl.uniformMatrix4fv(loc.uMV, false, view); gl.uniformMatrix4fv(loc.uP, false, proj); gl.uniform4f(loc.uNow, prints.clock, T.life, fog[0], fog[1]); gl.uniform2f(loc.uSun, sun[0], sun[1]);
      if (snow) gl.uniform3f(loc.uShade, 1.15, 1, 0.72); else gl.uniform3f(loc.uShade, 0.88, 1, 1.12);
      if (live[0][0] >= T.max) { gl.uniform1i(loc.uNoise, 11); gl.activeTexture(gl.TEXTURE11); gl.bindTexture(gl.TEXTURE_2D, noise); gl.activeTexture(gl.TEXTURE0); }
      gl.enable(gl.DEPTH_TEST); gl.depthMask(false); gl.enable(gl.BLEND); gl.blendFuncSeparate(gl.DST_COLOR, gl.SRC_COLOR, gl.ZERO, gl.ONE);
      for (const [first, n] of live) { gl.drawArrays(gl.TRIANGLES, first * 6, n * 6); drawn += n; }
      gl.bindVertexArray(null); gl.blendFuncSeparate(...func); gl.useProgram(prev); gl.depthMask(mask); if (!depth) gl.disable(gl.DEPTH_TEST); if (!blend) gl.disable(gl.BLEND);
    },
  };
}
