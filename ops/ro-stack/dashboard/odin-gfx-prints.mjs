// G8L-211 沙地、雪地的腳印（使用者 12/24：「玩家在走路的時候，地上可不可以有沙子的痕跡」；看過第一版：「沒看到人物走的腳印」——連成一條的溝和土堆不要，一步一個鞋印）。
// 做法：每走一步寫一片貼地的小四邊形（四個角照地面高度），之後不再動它；形狀（前掌＋腳跟、獸掌、圓印）在片段著色器裡算，拉多近邊緣都清楚。
//   畫在地面之後、人物之前，用「乘上去」的混色：凹下去的地方微暗、迎光那一側亮一點點，沙的紋理照樣透出來。只在沙地、雪地；沒有腳印就不畫。
// 為什麼不用一張痕跡圖（第一版）：一格 16 點畫不出鞋形，要清楚得 32 點以上＝3.2 MB 而且整片地面每個點多讀一次；小片一個 192 位元組、只畫腳印那一點大（數字在 g211-weather-touch/REPORT.md）。
// 原廠對照：Legacy 這一版與 rAthena 都沒有腳印（上游之後的 Footprints.js 由官方客戶端轉寫，不搬）。
const NL = JSON.parse('"\\n"'); // a line break the stage bundler does not fold into a literal one (odin-dof.mjs)

export const PRINTS = Object.freeze({
  max: 384, life: 28, gust: 1.3, // 最多幾片（滿了蓋掉最舊的）、幾秒被風填平、陣風最大時快幾倍（1＋這個）
  near: 0.26, worn: 0.35, // 新的踩在舊的上面（中心差這麼近）：舊的只剩幾成。同一塊地來回走不會越疊越深
});
export const KIND = Object.freeze({ shoe: 0, paw: 1, round: 2, pit: 3, scour: 4, drag: 5 });
const SPAN = [[0.15, 0.27], [0.2, 0.2], [0.42, 0.42], [1.25, 1.25], [0.2, 0.62], [0.22, 0.62]]; // 每一種在大小 1 時的半寬、半長（格）；著色器裡的形狀同一個單位
const FLOATS = 9, QUAD = FLOATS * 6, CORNERS = [[-1, -1], [1, -1], [1, 1], [-1, -1], [1, 1], [-1, 1]];

// 腳印表（沒有 WebGL，node 直接測）。height(x, z)＝那一點地面多高（往上為正）
export function createPrints(height) {
  const T = PRINTS, data = new Float32Array(T.max * QUAD), born = new Float64Array(T.max).fill(-Infinity), at = new Float32Array(T.max * 2), kinds = new Uint8Array(T.max);
  let head = 0, clock = 0, low = Infinity, high = -1; // low～high：還沒上傳的那一段
  const touchSlot = i => { low = Math.min(low, i); high = Math.max(high, i); };
  // 一片：中心、往前的方向、半寬半長、形狀座標的範圍（大的坑拆成幾片貼著地，各拿一段）
  function quad(x, z, fx, fz, kind, size, ink, side, cx, cy, hw, hl) {
    const i = head; head = (head + 1) % T.max; born[i] = clock; at[i * 2] = x; at[i * 2 + 1] = z; kinds[i] = kind;
    for (let c = 0, o = i * QUAD; c < 6; c++, o += FLOATS) {
      const u = cx + CORNERS[c][0] * hw, v = cy + CORNERS[c][1] * hl, wx = x + (v * fx - u * fz) * size, wz = z + (v * fz + u * fx) * size; // 右手邊＝(−fz, fx)
      data[o] = wx; data[o + 1] = -height(wx, wz); data[o + 2] = wz; data[o + 3] = u; data[o + 4] = v; data[o + 5] = kind + (side < 0 ? 0.5 : 0); data[o + 6] = clock; data[o + 7] = ink; data[o + 8] = Math.atan2(fz, fx);
    }
    touchSlot(i);
  }
  return {
    data, get clock() { return clock; }, get dirty() { return high >= low; },
    // 走一格：風大填得快。時間只在有腳印的時候走
    step(dt, gust) { clock += dt * (1 + T.gust * Math.max(0, gust - 0.35)); },
    // 蓋一個。side：左右腳（±1）；ink：多深（0～1）
    stamp(kind, x, z, fx, fz, size = 1, ink = 1, side = 1) {
      const [hw, hl] = SPAN[kind], reach = T.near * size;
      if (kind <= KIND.round) for (let i = 0; i < T.max; i++) if (kinds[i] <= KIND.round && clock - born[i] < T.life && Math.hypot(at[i * 2] - x, at[i * 2 + 1] - z) < reach) { for (let o = i * QUAD + 7, c = 0; c < 6; c++, o += FLOATS) data[o] *= T.worn; touchSlot(i); }
      const n = kind === KIND.pit && size > 0.5 ? 3 : 1; for (let a = 0; a < n; a++) for (let b = 0; b < n; b++) quad(x, z, fx, fz, kind, size, ink, side, (2 * a + 1 - n) * hw / n, (2 * b + 1 - n) * hl / n, hw / n, hl / n);
    },
    // 還看得見的在哪幾段：[第一片, 幾片]，最多兩段（環狀）
    live() {
      const out = []; let n = 0; while (n < T.max && clock - born[(head - 1 - n + T.max) % T.max] < T.life) n++;
      if (!n) return out; const first = (head - n + T.max) % T.max; if (first + n <= T.max) out.push([first, n]); else out.push([first, T.max - first], [0, first + n - T.max]); return out;
    },
    // 要上傳的那一段 [第一片, 幾片]；拿走就清空
    take() { if (high < low) return null; const r = [low, high - low + 1]; low = Infinity; high = -1; return r; },
    resend() { low = 0; high = T.max - 1; },
    clear() { born.fill(-Infinity); head = 0; clock = 0; low = Infinity; high = -1; },
  };
}

const PRINT_VS = [
  '#version 300 es',
  '// g8l print vs',
  'precision highp float; layout(location = 0) in vec3 aPos; layout(location = 1) in vec4 aMark; layout(location = 2) in vec2 aInk; // 位置｜(形狀座標 x, y, 種類＋左腳 0.5, 蓋下去的時刻)｜(多深, 往前的角度)',
  'uniform mat4 uMV; uniform mat4 uP; uniform vec4 uNow; uniform vec4 uSun; // (現在, 幾秒填平, 霧起, 霧迄)｜(光從哪邊來 x, z, 多強, 0)',
  'out vec4 vP; out vec4 vK;',
  'void main() {',
  '  float age = (uNow.x - aMark.w) / uNow.y, u = clamp((age - 0.15) / 0.75, 0.0, 1.0), k = aInk.x * (1.0 - u * u * (3.0 - 2.0 * u)); vec4 e = uMV * vec4(aPos, 1.0); float far = length(e.xyz);', // 前 4 秒不變，後半段淡得快，約 25 秒看不見
  '  k *= 1.0 - smoothstep(uNow.z, uNow.w, far); if (k < 0.01 || age < 0.0) { gl_Position = vec4(2.0, 2.0, 2.0, 1.0); vP = vec4(0.0); vK = vec4(0.0); return; }',
  '  vec4 p = uP * e, q = uP * vec4(e.xyz * (1.0 - 0.3 / far), 1.0); p.z = q.z / q.w * p.w; gl_Position = p; // 往鏡頭靠 0.3 格：不會和地面搶',
  '  vec2 f = vec2(cos(aInk.y), sin(aInk.y)); vP = vec4(aMark.xy, dot(uSun.xy, vec2(-f.y, f.x)) * uSun.z, dot(uSun.xy, f) * uSun.z); vK = vec4(floor(aMark.z), k, fract(aMark.z) > 0.25 ? -1.0 : 1.0, fract(aMark.w * 0.731 + aInk.y) * 6.2832);',
  '}',
].join(NL);
const PRINT_FS = [
  '#version 300 es',
  '// g8l print fs',
  'precision highp float; in vec4 vP; in vec4 vK; out vec4 o; uniform vec3 uShade; // 凹下去的地方往哪個顏色暗（沙偏褐、雪偏藍）',
  'float el(vec2 p, vec2 c, vec2 r) { return (length((p - c) / r) - 1.0) * min(r.x, r.y); }',
  'float both(float a, float b, float k) { float h = clamp(0.5 + 0.5 * (b - a) / k, 0.0, 1.0); return mix(b, a, h) - k * h * (1.0 - h); }',
  'float deep(vec2 p) { // 這一點壓多深 0～1',
  '  float s = vK.w; p += 0.005 * vec2(sin(p.y * 31.0 + s), sin(p.x * 37.0 + s * 1.7));',
  '  if (vK.x < 0.5) { p.x *= vK.z; return 1.0 - smoothstep(-0.034, 0.018, both(el(p, vec2(0.012, 0.075), vec2(0.086, 0.125)), el(p, vec2(-0.006, -0.128), vec2(0.066, 0.084)), 0.07)); }', // 鞋：前掌＋腳跟，中間收腰
  '  if (vK.x < 1.5) { float d = el(p, vec2(0.0, -0.045), vec2(0.075, 0.062)); d = min(d, el(p, vec2(0.0, 0.082), vec2(0.03, 0.038))); d = min(d, el(vec2(abs(p.x), p.y), vec2(0.072, 0.05), vec2(0.027, 0.034))); return 0.9 * (1.0 - smoothstep(-0.02, 0.014, d)); }', // 獸掌：一塊肉墊、三個小點
  '  if (vK.x < 2.5) return 0.75 * (1.0 - smoothstep(0.16, 0.36, length(p * vec2(1.0, 1.08)) + 0.02 * sin(atan(p.y, p.x) * 3.0 + s))); // 波利：淺淺一個圓印',
  '  if (vK.x < 3.5) return 0.55 * (1.0 - smoothstep(0.25, 1.12, length(p * vec2(1.0, 1.15)) + 0.09 * sin(atan(p.y, p.x) * 3.0 + s) + 0.05 * sin(atan(p.y, p.x) * 7.0 - s))); // 倒地：一片淺坑，邊緣慢慢沒掉',
  '  if (vK.x < 4.5) { float t = p.y / 0.6, w = 0.045 + 0.075 * (1.0 - t * t); return 0.6 * (1.0 - smoothstep(0.35, 1.0, abs(p.x + 0.03 * sin(p.y * 5.0 + s)) / w)) * (1.0 - smoothstep(0.55, 1.0, abs(t))); } // 範圍技：一道往外刮的淺痕',
  '  float t = p.y / 0.6; return 0.75 * (1.0 - smoothstep(0.02, 0.055, abs(abs(p.x) - 0.115))) * (1.0 - smoothstep(0.5, 1.0, abs(t))); // 被擊退：兩道短痕',
  '}',
  'void main() {',
  '  vec2 p = vP.xy, l = vP.zw * (vK.x > 2.5 ? 0.05 : 0.016); float a = deep(p + l), b = deep(p - l), d = 0.5 * (a + b), s = a - b;', // 往光那邊走一點點還在坑裡＝這面牆迎著光
  '  float up = max(s, 0.0), dark = d * (0.22 + 0.7 * dot(p, vP.zw)) * (1.0 - 0.7 * up) + 0.2 * max(-s, 0.0), k = vK.y; vec3 m = 1.0 - k * clamp(dark, 0.0, 0.4) * uShade + k * 0.24 * up;',
  '  o = vec4(clamp(m, 0.0, 2.0) * 0.5, 1.0); // 混色是 2 × 這裡 × 畫面：0.5＝不變',
  '}',
].join(NL);

export function installPrints({ gl, glState, WebGL, height }) {
  const T = PRINTS, prints = createPrints(height), prog = WebGL.createShaderProgram.call(WebGL, gl, PRINT_VS, PRINT_FS), loc = {}; let vao = null, buf = null;
  for (const k of ['uMV', 'uP', 'uNow', 'uSun', 'uShade']) loc[k] = gl.getUniformLocation(prog, k);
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
      const blend = gl.isEnabled(gl.BLEND), depth = gl.isEnabled(gl.DEPTH_TEST), func = [...glState.blend], prev = glState.program, mask = glState.depthMask, up = prints.take();
      gl.bindVertexArray(vao); if (up) { gl.bindBuffer(gl.ARRAY_BUFFER, buf); gl.bufferSubData(gl.ARRAY_BUFFER, up[0] * QUAD * 4, prints.data, up[0] * QUAD, up[1] * QUAD); gl.bindBuffer(gl.ARRAY_BUFFER, null); }
      gl.useProgram(prog); gl.uniformMatrix4fv(loc.uMV, false, view); gl.uniformMatrix4fv(loc.uP, false, proj); gl.uniform4f(loc.uNow, prints.clock, T.life, fog[0], fog[1]); gl.uniform4f(loc.uSun, sun[0], sun[1], 1, 0);
      if (snow) gl.uniform3f(loc.uShade, 1.15, 1, 0.72); else gl.uniform3f(loc.uShade, 0.88, 1, 1.12);
      gl.enable(gl.DEPTH_TEST); gl.depthMask(false); gl.enable(gl.BLEND); gl.blendFuncSeparate(gl.DST_COLOR, gl.SRC_COLOR, gl.ZERO, gl.ONE);
      for (const [first, n] of live) { gl.drawArrays(gl.TRIANGLES, first * 6, n * 6); drawn += n; }
      gl.bindVertexArray(null); gl.blendFuncSeparate(...func); gl.useProgram(prev); gl.depthMask(mask); if (!depth) gl.disable(gl.DEPTH_TEST); if (!blend) gl.disable(gl.BLEND);
    },
  };
}
