// G8L-211「雷暴」氣象事件的遠處落雷：從雲底一路劈到地面的一條折線加細岔，佔滿天空高度；照真實影片（E:/codex-task-data/g211-weather-evidence/tables/雷暴.md）。平常下雨的打雷照原廠（odin-gfx-thunder.mjs），兩者分開：事件期間平常那個停下來。
// 什麼時候、打在哪裡全部由事件編號與伺服器時刻算，全服同一道。三分之一劈到地，三分之二只有雲裡亮一塊（天空一側、弱閃）。
// 怕光的人：一次閃光只亮一下、中間只暗一半（不是全暗再亮），兩次之間至少隔 6 秒；整個畫面最多亮三成。先看到光，聲音照距離晚到（呼叫端接 thunder(dist)）。
// 成本：閃的那 0.42 秒內 2 次繪圖（閃光一個方塊、閃電 1,000 多個頂點），其餘時間 0；不下載、不建貼圖。
import { kit } from './odin-gfx-funnel.mjs';
const NL = JSON.parse('"\\n"'), TAU = Math.PI * 2;
export const BOLT = Object.freeze({ every: 9000, jitter: 3000, ms: 420, ground: 1 / 3, near: 32, far: 48, side: 40, high: 54, limbs: 5, main: 40, limb: 14 }); // side：偏離現場方向最多幾度
const hash = (id, n) => { let h = 2166136261 ^ n; for (const c of String(id)) h = Math.imul(h ^ c.charCodeAt(0), 16777619); h ^= h >>> 15; h = Math.imul(h, 0x2c1b3c6d); h ^= h >>> 12; h = Math.imul(h, 0x297a2d39); return ((h ^ (h >>> 15)) >>> 0) / 4294967296; };
// 亮度（閃了幾毫秒）：一下亮起、暗到一半、再亮、退掉
export function boltGlow(ms) { const k = [[0, 0], [50, 1], [130, 0.5], [190, 0.9], [BOLT.ms, 0]]; if (!(ms >= 0 && ms < BOLT.ms)) return 0; for (let i = 1; i < k.length; i++) if (ms < k[i][0]) { const [a, u] = k[i - 1], [b, v] = k[i]; return u + (v - u) * (ms - a) / (b - a); } return 0; }
// 第 n 個 9 秒格裡的那一道；null＝這一格沒有（警戒前、快結束）
export function strikeAt(e, n) {
  const at = n * BOLT.every + hash(e.id, n * 4) * BOLT.jitter, { warn, peak, fade, clear } = e.phases; if (at < warn || at > clear - 60e3) return null;
  const toward = Math.atan2(e.y - e.view.y, e.x - e.view.x), a = toward + (hash(e.id, n * 4 + 1) * 2 - 1) * BOLT.side / 360 * TAU, dist = BOLT.near + hash(e.id, n * 4 + 2) * (BOLT.far - BOLT.near);
  return { n, at, x: e.view.x + 0.5 + Math.cos(a) * dist, z: e.view.y + 0.5 + Math.sin(a) * dist, dist, ground: at >= peak && at < fade && hash(e.id, n * 4 + 3) < BOLT.ground };
}
export function strikeNow(e, ms) { const s = strikeAt(e, Math.floor(ms / BOLT.every)); return s && ms >= s.at && ms < s.at + BOLT.ms ? s : null; }

export const BOLT_VS = [
  '#version 300 es',
  'precision highp float; precision highp int;',
  'uniform mat4 uMV; uniform mat4 uP; uniform vec4 uAt; uniform vec4 uS; // (落點 x, z, 地面, 高)、(種子, 亮度, 模式 0 閃光 1 閃電, 0)',
  'out vec2 vQ; out float vK;',
  'float hf(float n) { uint x = uint(int(n) + 4096) * 0x7feb352dU + uint(uS.x) * 0x9e3779b9U; x ^= x >> 16; x *= 0x7feb352dU; x ^= x >> 15; x *= 0x846ca68bU; x ^= x >> 16; return float(x >> 8) / 16777216.0 - 0.5; }',
  'float bend(float t, float k) { float s = 0.0, a = 1.0, n = 5.0; for (int o = 0; o < 4; o++) { float x = t * n, i = floor(x); s += a * mix(hf(k + i + float(o) * 131.0), hf(k + i + 1.0 + float(o) * 131.0), x - i); a *= 0.5; n *= 2.1; } return s; } // 折線：直的內插，轉角是尖的',
  'vec3 trunk(float t) { float r = uAt.w * 0.13 * sqrt(t) * (1.0 - 0.55 * t); return vec3(uAt.x + bend(t, 11.0) * r * 1.6, uAt.z + uAt.w * (1.0 - t), uAt.y + bend(t, 577.0) * r * 1.6); }',
  'vec3 path(int limb, float t) {',
  '  if (limb == 0) return trunk(t);',
  '  float k = float(limb), from = 0.12 + 0.15 * k + 0.08 * hf(k + 900.0), a = 6.2832 * hf(k + 700.0) * 2.0, len = uAt.w * (0.26 + 0.22 * (hf(k + 800.0) + 0.5)) * (1.0 - 0.5 * from);',
  '  return trunk(from) + (vec3(cos(a) * 0.8, -0.75, sin(a) * 0.8) * t + vec3(bend(t, k * 1777.0), 0.0, bend(t, k * 2333.0)) * 0.35 * sqrt(t)) * len;',
  '}',
  'void main() {',
  '  int c = gl_VertexID % 6, s = gl_VertexID / 6; vec2 q = c == 0 || c == 3 ? vec2(0.0, -1.0) : c == 1 ? vec2(1.0, -1.0) : c == 2 || c == 4 ? vec2(1.0, 1.0) : vec2(0.0, 1.0);',
  '  if (uS.z < 0.5) { vQ = vec2(q.x * 2.0 - 1.0, q.y); vK = 0.0; gl_Position = vec4(vQ, 0.0, 1.0); return; }',
  `  int limb = s < ${BOLT.main} ? 0 : 1 + (s - ${BOLT.main}) / ${BOLT.limb}; float n = limb == 0 ? ${BOLT.main}.0 : ${BOLT.limb}.0, i = limb == 0 ? float(s) : float((s - ${BOLT.main}) % ${BOLT.limb});`,
  '  vec3 a = path(limb, i / n), b = path(limb, (i + 1.0) / n); vec4 va = uMV * vec4(a.x, -a.y, a.z, 1.0), vb = uMV * vec4(b.x, -b.y, b.z, 1.0);',
  '  if (va.z > -1.0 || vb.z > -1.0) { gl_Position = vec4(2.0, 2.0, 2.0, 1.0); vQ = vec2(0.0); vK = 0.0; return; }',
  '  vec2 d = normalize(vb.xy / -vb.z - va.xy / -va.z + vec2(1e-6, 0.0)); vec4 v = mix(va, vb, q.x); float w = -v.z * (limb == 0 ? 0.022 : 0.012); // 粗細照畫面算：多遠都看得到',
  '  v.xy += vec2(-d.y, d.x) * q.y * w + d * (q.x * 2.0 - 1.0) * w * 0.08; vQ = vec2(q.x, q.y); vK = limb == 0 ? smoothstep(0.02, 0.3, (i + q.x) / n) : 0.55 * (1.0 - (i + q.x) / n); gl_Position = uP * v;',
  '}',
].join(NL);
export const BOLT_FS = [
  '#version 300 es',
  'precision highp float; in vec2 vQ; in float vK; out vec4 o; uniform vec4 uS; uniform vec3 uGlow; // 閃光中心（畫面座標）、要不要整片',
  'void main() {',
  '  if (uS.z < 0.5) { vec2 d = (vQ - uGlow.xy) * vec2(0.9, 0.8); float a = uS.y * mix(0.42 * exp(-1.6 * dot(d, d)), 0.3 + 0.12 * exp(-2.0 * dot(d, d)), uGlow.z); o = vec4(vec3(0.85, 0.9, 1.0) * a, a); return; }',
  '  float e = abs(vQ.y), core = 1.0 - smoothstep(0.07, 0.16, e), halo = exp(-9.0 * e * e) * 0.38 * (1.0 - smoothstep(0.7, 1.0, e)), a = (core + halo * (1.0 - core)) * vK * uS.y; if (a < 0.004) discard;',
  '  o = vec4(mix(vec3(0.5, 0.62, 1.0), vec3(1.0), core) * a, a * 0.6);',
  '}',
].join(NL);
export const boltVertices = (BOLT.main + BOLT.limbs * BOLT.limb) * 6;

export function installBolt({ gl, glState = null, WebGL = null }) {
  const K = kit(gl, glState, WebGL); let made = null, heard = null, last = { draws: 0, strikes: 0 };
  const prepare = () => { if (made) return; const s = K.save(); try { made = { p: K.build(BOLT_VS, BOLT_FS), vao: gl.createVertexArray() }; } finally { K.restore(s); } };
  return {
    prepare, lost() { made = null; }, dispose() { if (made) { gl.deleteProgram(made.p); gl.deleteVertexArray(made.vao); } made = null; }, diagnostics: () => ({ ...last }),
    // 回這一格畫了幾次。sound(dist)：這一道第一次出現時叫一次
    frame({ event, now, view, proj, groundAt, center, sound }) {
      last.draws = 0; const s = strikeNow(event, now); if (!s) return 0;
      if (heard !== s.n) { heard = s.n; last.strikes++; sound?.(Math.hypot(s.x - (center?.[0] ?? s.x), s.z - (center?.[1] ?? s.z)) * (s.ground ? 1 : 1.35)); }
      const k = boltGlow(now - s.at) * event.strength; if (!(k > 0.01)) return 0; prepare();
      const was = K.save(), U = n => K.at(made.p, n), g = groundAt(s.x, s.z), top = [s.x, -(g + BOLT.high * 0.8), s.z], v = [0, 1, 2].map(i => view[i] * top[0] + view[4 + i] * top[1] + view[8 + i] * top[2] + view[12 + i]), ahead = v[2] < -1, mid = ahead ? [proj[0] * v[0] / -v[2], Math.min(0.9, proj[5] * v[1] / -v[2])] : [Math.sign(v[0]) * 1.6, 0.8];
      gl.useProgram(made.p); gl.bindVertexArray(made.vao); gl.disable(gl.CULL_FACE); gl.depthMask(false); gl.enable(gl.BLEND); gl.blendFuncSeparate(gl.ONE, gl.ONE_MINUS_SRC_ALPHA, gl.ZERO, gl.ONE);
      gl.uniformMatrix4fv(U('uMV'), false, view); gl.uniformMatrix4fv(U('uP'), false, proj); gl.uniform4f(U('uAt'), s.x, s.z, g, BOLT.high); gl.uniform3f(U('uGlow'), mid[0], mid[1], s.ground ? 1 : 0);
      gl.disable(gl.DEPTH_TEST); gl.uniform4f(U('uS'), s.n % 65521, k, 0, 0); gl.drawArrays(gl.TRIANGLES, 0, 6); last.draws = 1;
      if (s.ground && ahead) { gl.enable(gl.DEPTH_TEST); gl.uniform4f(U('uS'), s.n % 65521, k, 1, 0); gl.drawArrays(gl.TRIANGLES, 0, boltVertices); last.draws = 2; }
      K.restore(was); return last.draws;
    },
  };
}
