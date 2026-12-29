// G8L-211 暴風雪的主體：流動的雪霧，不是線條（依據 g211-weather-evidence/tables/暴風雪.md 第 1、2、4 項）。只有畫面，不碰數值、不下載。
// 兩筆：①幾片對著鏡頭的白幕（主角前後），圖樣釘在世界上、順風橫掃，濃淡跟著陣風；②貼著地形的一張薄網，雪像煙一樣一股股流過，流線繞開人。
// 白幕有深度測試，所以前後東西照常擋；沒有深度貼圖，靠近地面那一截先淡掉，才不會在地上切出一條線。
import { gustBurst, gustTravel } from './odin-gfx-rain.mjs';
import { HEAD, VS_COMMON, funnelLevel, kit, noiseTexture } from './odin-gfx-funnel.mjs';
const NL = String.fromCharCode(10), fract = x => x - Math.floor(x), mix = (a, b, t) => a + (b - a) * t;
// sheets：[離主角幾格（負＝在主角前面）, 濃度]；flow：貼地那張半徑幾格、網格間隔；wind 格/秒（真實約 26，畫面上 13 就認得出來）
export const VEIL = Object.freeze({ sheets: Object.freeze([[15, 0.7], [6, 0.55], [-5, 0.38]].map(Object.freeze)), wind: 13, flow: 22, step: 2, color: Object.freeze([0.88, 0.895, 0.915]) });
export const VEIL_TIERS = Object.freeze([Object.freeze({ sheets: 3, flow: 1, fine: 1 }), Object.freeze({ sheets: 2, flow: 1, fine: 1 }), Object.freeze({ sheets: 2, flow: 1, fine: 0 }), Object.freeze({ sheets: 1, flow: 0, fine: 0 })]);
// 這一刻多濃 0～1：平常也有七分之二，陣風來了到頂；兩陣疊起來，間隔不會一模一樣
export const thickAt = ms => { const t = ms / 1000; return 0.28 + 0.72 * Math.min(1, 1.5 * Math.max(gustBurst(t), 0.75 * gustBurst(t * 0.83 + 47))); };
// 幾格外完全看不見：濃的時候十格出頭，淡的時候四十格（shroud 的 far）
export const sightAt = ms => mix(46, 12, (thickAt(ms) - 0.28) / 0.72);
// 圖樣總共被風推了幾格：一直在走，陣風來時快三倍
export const blownAt = ms => { const t = ms / 1000; return VEIL.wind * t + 3 * gustTravel(t); };

export const VEIL_VS = [
  HEAD, VS_COMMON,
  'uniform vec4 uS[3]; out vec3 vW; flat out vec2 vK; // 每片（深度, 濃度, 底霧, 0）',
  'void main() {',
  '  vec4 s = uS[gl_VertexID / 6]; vec2 q = corner(gl_VertexID % 6); vec3 v = vec3(q * s.x / vec2(uP[0][0], uP[1][1]) * 1.02, -s.x), p = transpose(mat3(uMV)) * (v - uMV[3].xyz);',
  '  vW = vec3(p.x, -p.y, p.z); vK = s.yz; gl_Position = uP * vec4(v, 1.0);',
  '}',
].join(NL);
const NOISE = [
  'uniform sampler2D uN; uniform vec4 uB; uniform vec4 uC; uniform vec3 uCol; uniform float uFine; // uB＝(風向 x, z, 大團位移, 小團位移)、uC＝(主角 x, z, 地面, 多濃)',
  'float drift(vec2 at, vec2 k) { // at＝（順風幾格, 橫著幾格）：順風拉長，大團慢、小團快',
  '  float n = texture(uN, vec2(at.x * 0.0156 * k.x - uB.z, at.y * 0.047 * k.y)).r; if (uFine > 0.5) n = mix(n, texture(uN, vec2(at.x * 0.0469 * k.x - uB.w, at.y * 0.156 * k.y + 0.37)).r, 0.42); return n; }',
  'float puff(vec2 at) { return texture(uN, vec2(at.x * 0.0625 - uB.w * 2.0, at.y * 0.125)).g; } // 小渦：把長條打散成一團一團的煙',
].join(NL);
export const VEIL_FS = [
  HEAD, NOISE, 'in vec3 vW; flat in vec2 vK; out vec4 o;',
  'void main() {',
  '  vec2 r = vW.xz - uC.xy, w = uB.xy, c = vec2(-w.y, w.x); float up = vW.y - uC.z, side = dot(vW.xz, c), n = drift(vec2(dot(vW.xz, w) + side * 0.35, up * 1.15 + side * 0.22), vec2(1.0));',
  '  float a = smoothstep(0.62 - 0.38 * uC.w, 0.98 - 0.26 * uC.w, n) * (0.35 + 0.65 * uC.w) * vK.x; a = max(a, vK.y * (0.5 + uC.w)); // 濃的那一陣：縫變小、整片變實；主角前面那片永遠有一層薄底，人和樹的對比才降得下來',
  '  a *= smoothstep(0.1, 3.2, up + 1.6 * n) * mix(1.0, 0.75, smoothstep(6.0, 26.0, up)); if (a < 0.004) discard;',
  '  o = vec4(uCol * a, a);',
  '}',
].join(NL);
export const FLOW_VS = [
  HEAD, VS_COMMON, 'layout(location = 0) in vec3 aAt; out vec3 vW; out vec3 vE; out float vF; uniform vec4 uC;',
  `void main() { vec2 r = abs(aAt.xz - uC.xy) / ${VEIL.flow.toFixed(1)}; vF = 1.0 - smoothstep(0.55, 0.98, length(r)); vW = aAt; vec4 v = eyeSpace(aAt + vec3(0.0, 0.22, 0.0)); vE = v.xyz; gl_Position = uP * v; }`,
].join(NL);
export const FLOW_FS = [
  HEAD, NOISE, 'in vec3 vW; in vec3 vE; in float vF; out vec4 o; uniform vec4 uMen[4]; // 附近的人（x, z, 半徑, 0）',
  '// 一縷縷順風的帶子：兩層拉長 7 倍左右、快慢不同的雜訊相乘，只留最濃的三成，其餘是空隙',
  'float wisp(float along, float side) { return texture(uN, vec2(along * 0.0156 - uB.z, side * 0.13 + along * 0.012)).r * texture(uN, vec2(along * 0.0469 - uB.w, side * 0.41 + 0.37)).b; }',
  'void main() {',
  '  vec2 w = uB.xy, c = vec2(-w.y, w.x); float along = dot(vW.xz, w), side = dot(vW.xz, c), ring = 1.0, lee = 0.0, heap = 0.0;',
  '  for (int i = 0; i < 4; i++) { vec4 m = uMen[i]; if (m.z <= 0.0) break; vec2 d = vW.xz - m.xy; float q = max(dot(d, d), 0.04), R = m.z * m.z, s = dot(d, c), l = dot(d, w);',
  '    side -= s * min(R / q, 1.0) * 0.55; heap += exp(-abs(q / R - 1.7) * 1.6) * (1.0 - smoothstep(-0.6, 0.4, l / m.z)); // 圓柱繞流的流線：從兩邊分開、迎風那面堆高一點',
  '    ring *= 0.35 + 0.65 * smoothstep(0.1, 0.45, q); lee += (1.0 - smoothstep(0.0, 0.38, abs(s))) * smoothstep(0.15, 0.5, l) * (1.0 - smoothstep(0.6, 2.4, l)); } // 腳邊一小圈變淡、背風側拖一條短短的積雪',
  '  float cut = 0.05 * uC.w, a = max(smoothstep(0.33 - cut, 0.66 - cut, wisp(along, side)), 0.5 * smoothstep(0.33 - cut, 0.66 - cut, wisp(along + 1.6, side))); // 第二筆往上風錯開：頭尖、尾巴淡淡散掉',
  '  vec3 flat3 = normalize(cross(dFdx(vE), dFdy(vE))); float graze = smoothstep(0.03, 0.2, abs(dot(normalize(vE), flat3))); // 坡頂那一截是側著看的薄片，不淡掉會變成一條白線',
  '  float haze = (0.16 + 0.5 * uC.w) * smoothstep(0.42 - 0.3 * uC.w, 0.8 - 0.2 * uC.w, 0.6 * texture(uN, vec2(along * 0.0156 - uB.z, side * 0.05 + 0.2)).b + 0.4 * texture(uN, vec2(along * 0.0469 - uB.w, side * 0.09)).g); // 帶子底下一層薄薄的雪煙：陣風來時地面整片變白',
  '  a *= (0.75 + 0.5 * puff(vec2(along * 0.75, side * 6.0))) * (0.6 + 0.35 * uC.w) * ring; a = 1.0 - (1.0 - 0.8 * a) * (1.0 - haze); a = max(a + 0.12 * heap * uC.w, 0.75 * min(lee, 1.0)) * vF * graze; if (a < 0.004) discard;',
  '  a = min(a, 0.94); o = vec4(uCol * a, a);',
  '}',
].join(NL);

export function installWhiteout({ gl, glState = null, WebGL = null }) {
  const K = kit(gl, glState, WebGL), side = VEIL.flow * 2 / VEIL.step + 1, at = new Float32Array(side * side * 3), men = new Float32Array(16), sheets = new Float32Array(12); let made = null, broken = null, home = null, last = { draws: 0 };
  function prepare() {
    if (made || broken) return Boolean(made);
    const s = K.save(), box = gl.getParameter(gl.ARRAY_BUFFER_BINDING), quads = (side - 1) ** 2, index = new Uint16Array(quads * 6);
    for (let i = 0; i < quads; i++) { const a = Math.floor(i / (side - 1)) * side + i % (side - 1); index.set([a, a + 1, a + side + 1, a, a + side + 1, a + side], i * 6); }
    try {
      made = { veil: K.build(VEIL_VS, VEIL_FS), flow: K.build(FLOW_VS, FLOW_FS), noise: noiseTexture(gl), vao: gl.createVertexArray(), at: gl.createBuffer(), index: gl.createBuffer(), n: index.length }; home = null;
      gl.bindVertexArray(made.vao); gl.bindBuffer(gl.ARRAY_BUFFER, made.at); gl.bufferData(gl.ARRAY_BUFFER, at.byteLength, gl.DYNAMIC_DRAW); gl.enableVertexAttribArray(0); gl.vertexAttribPointer(0, 3, gl.FLOAT, false, 0, 0);
      gl.bindBuffer(gl.ELEMENT_ARRAY_BUFFER, made.index); gl.bufferData(gl.ELEMENT_ARRAY_BUFFER, index, gl.STATIC_DRAW);
    } catch (e) { broken = String(e?.message ?? e); }
    K.restore(s); gl.bindBuffer(gl.ARRAY_BUFFER, box);
    return Boolean(made);
  }
  // 腳下的地形：走出 4 格才重抄一次（529 個點）
  function lay([x, z], groundAt) {
    const hx = Math.round(x / 4) * 4, hz = Math.round(z / 4) * 4; if (home && home[0] === hx && home[1] === hz) return; home = [hx, hz];
    for (let j = 0, k = 0; j < side; j++) for (let i = 0; i < side; i++) { const px = hx - VEIL.flow + i * VEIL.step, pz = hz - VEIL.flow + j * VEIL.step; at[k++] = px; at[k++] = groundAt(px, pz); at[k++] = pz; }
    gl.bindBuffer(gl.ARRAY_BUFFER, made.at); gl.bufferSubData(gl.ARRAY_BUFFER, 0, at);
  }
  return {
    prepare,
    lost() { made = null; broken = null; home = null; },
    dispose() { if (made) { gl.deleteProgram(made.veil); gl.deleteProgram(made.flow); gl.deleteTexture(made.noise); gl.deleteVertexArray(made.vao); gl.deleteBuffer(made.at); gl.deleteBuffer(made.index); } made = home = null; },
    diagnostics: () => ({ ...last, ready: Boolean(made), error: broken }),
    // o：{ now, k 整體 0～1, level, performanceMode, view, proj, center: [x, z], groundAt(x, z), wind: [x, z], night, people: [[x, z]…]（最近的幾個，含主角） }
    frame(o) {
      last = { draws: 0 }; const T = VEIL_TIERS[funnelLevel(o?.level, o?.performanceMode)]; if (!T || !(o.k > 0) || !o.center || !prepare()) return 0;
      const s = K.save(), [x, z] = o.center, ground = o.groundAt(x, z), n = Math.hypot(...o.wind) || 1, far = blownAt(o.now), thick = thickAt(o.now) * o.k, m = o.view;
      const deep = Math.max(3, -(m[2] * x - m[6] * (ground + 1) + m[10] * z + m[14])); // 主角離鏡頭幾格
      const paint = (p, draw) => { const U = name => K.at(p, name); gl.useProgram(p); gl.uniformMatrix4fv(U('uMV'), false, m); gl.uniformMatrix4fv(U('uP'), false, o.proj); gl.uniform1i(U('uN'), 12); gl.uniform1f(U('uFine'), T.fine);
        gl.uniform4f(U('uB'), o.wind[0] / n, o.wind[1] / n, fract(far * 0.0156), fract(far * 1.35 * 0.0469)); gl.uniform4f(U('uC'), x, z, ground, thick); gl.uniform3f(U('uCol'), ...VEIL.color.map((c, i) => c * (1 - o.night * [0.55, 0.48, 0.36][i]))); draw(U); last.draws++; };
      K.begin(made.vao, made.noise, null);
      if (T.flow) { lay(o.center, o.groundAt); paint(made.flow, U => { men.fill(0); o.people.slice(0, 4).forEach(([a, b], i) => men.set([a, b, 0.62, 0], i * 4)); gl.uniform4fv(U('uMen'), men); gl.drawElements(gl.TRIANGLES, made.n, gl.UNSIGNED_SHORT, 0); }); }
      const list = VEIL.sheets.slice(0, T.sheets).map(([d, a]) => [d > 0 ? deep + d : Math.max(2.5, deep * 0.55), a * o.k, d > 0 ? 0 : 0.28 * o.k]); sheets.fill(0); list.forEach((v, i) => sheets.set(v, i * 4));
      paint(made.veil, U => { gl.uniform4fv(U('uS'), sheets); gl.drawArrays(gl.TRIANGLES, 0, list.length * 6); });
      K.restore(s);
      return last.draws;
    },
  };
}
