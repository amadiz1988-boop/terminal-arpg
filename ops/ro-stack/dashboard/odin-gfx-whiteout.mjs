// G8L-211 暴風雪的主體：流動的雪霧，不是線條（依據 g211-weather-evidence/tables/暴風雪.md 第 1、2、4 項）。只有畫面，不碰數值、不下載。
// 三筆：①幾片對著鏡頭的白幕（主角前後），圖樣釘在世界上、順風橫掃，濃淡跟著陣風；②貼著地形的一張網：一層薄雪蓋住地面，雪煙一團團流過，流線繞開人；③三層飛雪：鏡頭前少少幾點大而糊、中層密、遠層細到融進白幕。
// 白幕有深度測試，所以前後東西照常擋；沒有深度貼圖，靠近地面那一截先淡掉，才不會在地上切出一條線。
import { gustBurst } from './odin-gfx-rain.mjs';
import { FIELD } from './odin-gfx-snowfield.mjs';
import { HEAD, VS_COMMON, funnelLevel, kit, noiseTexture } from './odin-gfx-funnel.mjs';
const NL = String.fromCharCode(10), fract = x => x - Math.floor(x), mix = (a, b, t) => a + (b - a) * t;
// sheets：[離主角幾格（負＝在主角前面）, 濃度]；flow：貼地那張半徑幾格、網格間隔；wind 格/秒（沙塵暴用）；calm、gale 雪：兩陣之間、最猛的時候各多快（真實約 26）
export const VEIL = Object.freeze({ sheets: Object.freeze([[15, 0.7], [6, 0.55], [-5, 0.46]].map(Object.freeze)), wind: 13, calm: 8, gale: 24, flow: 30, step: 1, color: Object.freeze([0.88, 0.895, 0.915]) });
export const VEIL_TIERS = Object.freeze([[3, 1, 1, [26, 1450, 2500]], [2, 1, 1, [22, 1000, 1700]], [2, 1, 0, [18, 600, 800]], [1, 0, 0, [0, 260, 0]]].map(([sheets, flow, fine, flakes]) => Object.freeze({ sheets, flow, fine, flakes: Object.freeze(flakes) })));
// 暴風雪的一陣：十八秒一次，不到一秒就轉白、猛吹三四秒、慢慢緩下來（實拍 0.6 秒變白、停三秒，兩陣隔八秒以上：EVIDENCE-SNOW ①5、②L）。t 秒；回 { s 多猛 0～1, crest 最濃那一兩秒 0～1, went 從頭到現在猛吹了幾秒 }
const BLAST = Object.freeze({ every: 18, up: 0.8, down: 2 }), ramp = x => { x = Math.min(1, Math.max(0, x)); return x * x * (3 - 2 * x); }, area = x => { x = Math.min(1, Math.max(0, x)); return x ** 3 - x ** 4 / 2; };
export function blastAt(t) {
  const { every: P, up, down } = BLAST, k = Math.floor(t / P), r = Math.abs(Math.sin(k * 91.7) * 43758.5) % 1, len = 6 + r, a = t - k * P - r * 3, b = len - a, full = len - (up + down) / 2, c = 1 - Math.abs(a - 0.45 * len) / 1.1;
  return { s: Math.min(ramp(a / up), ramp(b / down)), crest: ramp(c), went: 5 * (k + (up * area(a / up) + Math.min(len - up - down, Math.max(0, a - up)) + (a > 0 ? down * (0.5 - area(b / down)) : 0)) / full), full };
}
// 這一刻多濃 0～1：平常七分之二、小陣風多一點，那一陣來了才到頂
export const thickAt = ms => { const t = ms / 1000, { s, crest } = blastAt(t); return 0.28 + 0.72 * Math.max(0.82 * s + 0.18 * crest * s, 0.28 * gustBurst(t)); };
// 幾格外完全看不見：濃的時候九格，淡的時候三十幾格（shroud 的 far）
export const sightAt = ms => mix(36, 9, (thickAt(ms) - 0.28) / 0.72);
// 這一刻風多快（格/秒）：雪片拖多長、多橫就看這個；總共被風推了幾格是它的積分
export const windAt = ms => { const { s, full } = blastAt(ms / 1000); return VEIL.calm + (VEIL.gale - VEIL.calm) * s * 5 / full; };
export const blownAt = ms => { const t = ms / 1000; return VEIL.calm * t + (VEIL.gale - VEIL.calm) * blastAt(t).went; };

// 飛雪在畫面上一定看得出往哪邊斜：風直直吹向鏡頭時，往旁邊加一點
export const across = (m, x, z) => { const r = Math.hypot(m[0], m[8]) || 1, rx = m[0] / r, rz = m[8] / r, side = x * rx + z * rz < 0 ? -0.9 : 0.9, X = x + rx * side, Z = z + rz * side, n = Math.hypot(X, Z); return [X / n, Z / n]; };

export const VEIL_VS = [
  HEAD, VS_COMMON,
  'uniform vec4 uS[3]; out vec3 vW; flat out vec3 vK; // 每片（深度, 濃度, 底霧, 陣風頂點多蓋幾成）',
  'void main() {',
  '  vec4 s = uS[gl_VertexID / 6]; vec2 q = corner(gl_VertexID % 6); vec3 v = vec3(q * s.x / vec2(uP[0][0], uP[1][1]) * 1.02, -s.x), p = transpose(mat3(uMV)) * (v - uMV[3].xyz);',
  '  vW = vec3(p.x, -p.y, p.z); vK = s.yzw; gl_Position = uP * vec4(v, 1.0); if (s.w > 0.0) gl_Position.z = -0.999 * gl_Position.w; // 主角前面那片不跟地面比遠近：不然畫面底下會切出一條線',
  '}',
].join(NL);
const NOISE = [
  'uniform sampler2D uN; uniform vec4 uB; uniform vec4 uC; uniform vec3 uCol; uniform float uFine; // uB＝(風向 x, z, 大團位移, 小團位移)、uC＝(主角 x, z, 地面, 多濃)',
  'float drift(vec2 at, vec2 k) { // at＝（順風幾格, 橫著幾格）：順風拉長，大團慢、小團快',
  '  float n = texture(uN, vec2(at.x * 0.0156 * k.x - uB.z, at.y * 0.047 * k.y)).r; if (uFine > 0.5) n = mix(n, texture(uN, vec2(at.x * 0.0469 * k.x - uB.w, at.y * 0.156 * k.y + 0.37)).r, 0.42); return n; }',
  'float puff(vec2 at) { return texture(uN, vec2(at.x * 0.0625 - uB.w * 2.0, at.y * 0.125)).g; } // 小渦：把長條打散成一團一團的煙',
].join(NL);
export const VEIL_FS = [
  HEAD, NOISE, 'in vec3 vW; flat in vec3 vK; out vec4 o;',
  'void main() {',
  '  vec2 r = vW.xz - uC.xy, w = uB.xy, c = vec2(-w.y, w.x); float up = vW.y - uC.z, side = dot(vW.xz, c), n = drift(vec2(dot(vW.xz, w) + side * 0.35, up * 1.15 + side * 0.22), vec2(1.0));',
  '  float a = smoothstep(0.62 - 0.38 * uC.w, 0.98 - 0.26 * uC.w, n) * (0.35 + 0.65 * uC.w) * vK.x; a = max(a, vK.y * (0.5 + uC.w)); a = max(a, vK.z * (0.7 + 0.5 * n)); // 濃的那一陣：縫變小、整片變實；每片永遠有一層薄底：人和樹的對比才降得下來，稜線才會化進白幕',
  '  a *= max(smoothstep(-0.2, 2.8, up + 1.4 * (n - 0.5)), step(1e-4, vK.z)) * mix(1.0, 0.75, smoothstep(6.0, 26.0, up)); if (a < 0.004) discard;',
  '  o = vec4(uCol * (0.9 + 0.17 * smoothstep(0.3, 0.7, n)) * a, a);',
  '}',
].join(NL);
export const FLOW_VS = [
  HEAD, VS_COMMON, 'layout(location = 0) in vec3 aAt; layout(location = 1) in vec4 aHeap; out vec3 vW; out float vF; out vec4 vH; uniform vec4 uC; // aHeap：雪堆多高、往 x、往 z 升多少、貼不貼著東西',
  `void main() { vec2 r = abs(aAt.xz - uC.xy) / ${VEIL.flow.toFixed(1)}; vF = 1.0 - smoothstep(0.55, 0.98, length(r)); vW = aAt; vH = aHeap; gl_Position = uP * eyeSpace(aAt + vec3(0.0, 0.22, 0.0)); }`,
].join(NL);
export const FLOW_FS = [
  HEAD, NOISE, 'in vec3 vW; in float vF; in vec4 vH; out vec4 o; uniform vec2 uLamp; uniform vec4 uMen[4]; // 附近的人（x, z, 半徑, 第一個放整體 0～1、第二個放地上那層蓋多厚）',
  '// 貼地的雪煙：順風拉長的軟團，兩層快慢不同；地上先蓋一層薄雪（不動），主角幾格外就罩進白霧。雪蛇：貼地一條條平行的細白絲',
  'float soft(vec2 at, vec2 k, float go, float off) { return texture(uN, vec2(at.x * k.x - go, at.y * k.y + off)).r; }',
  'void main() {',
  '  vec2 w = uB.xy, c = vec2(-w.y, w.x); float along = dot(vW.xz, w), side = dot(vW.xz, c), ring = 1.0, dark = 0.0, lee = 0.0, heap = 0.0, thick = uC.w;',
  '  for (int i = 0; i < 4; i++) { vec4 m = uMen[i]; if (m.z <= 0.0) break; vec2 d = vW.xz - m.xy; float q = max(dot(d, d), 0.04), R = m.z * m.z, s = dot(d, c), l = dot(d, w);',
  '    side -= s * min(R / q, 1.0) * 0.55; heap += exp(-abs(q / R - 1.7) * 1.6) * (1.0 - smoothstep(-0.6, 0.4, l / m.z)); // 圓柱繞流的流線：從兩邊分開、迎風那面堆高一點',
  '    dark = max(dark, exp(-q * 3.4)); ring *= 0.78 + 0.22 * smoothstep(0.1, 0.45, q); lee += (1.0 - smoothstep(0.0, 0.38, abs(s))) * smoothstep(0.15, 0.5, l) * (1.0 - smoothstep(0.6, 2.4, l)); } // 腳邊淡一點、背風側拖一條短短的積雪',
  '  float z = uMen[2].w, bend = side + (soft(vec2(along, side), vec2(0.0156, 0.03), uB.z, 0.6) - 0.5) * mix(1.6, 3.0, z); // 軟團的邊扭一扭，才不會是一條條直線',
  '  float n = mix(0.62, 0.5, z) * soft(vec2(along, bend), vec2(0.0156, mix(0.13, 0.04, z)), uB.z, 0.0) + 0.34 * soft(vec2(along, bend), vec2(0.0469, mix(0.24, 0.08, z)), uB.w, 0.37) + mix(0.04, 0.16, z) * puff(vec2(along, side * mix(2.0, 0.72, z))); // 沙：橫著密一點，被吹開的地方是順風的長條',
  '  float lo = 0.46 - 0.1 * thick, smoke = smoothstep(lo, lo + 0.24, n) * (0.72 + 0.24 * thick) * mix(0.62, 1.0, z), line = 0.0; // 沙薄：底下的磚縫一直透得出來；下面 col 再把露出來的石板提亮（空中的沙照下來的光），不會一團黑一團亮',
  '  if (uFine > 0.5) line = 0.4 * (0.6 + 0.4 * thick) * smoothstep(0.33, 0.62, soft(vec2(along, side), vec2(0.0156, 0.13), uB.z, along * 0.012) * texture(uN, vec2(along * 0.0469 - uB.w, side * 0.41 + 0.37)).b);',
  '  float mist = smoothstep(2.0, 8.5, length(vW.xz - uC.xy) + 5.0 * (n - 0.5)) * (0.6 + 0.32 * thick) + 0.14 * thick; // 淡的時候也只看得清身邊三四格',
  '  float s = 1.0 - (1.0 - max(smoke, line) * ring) * (1.0 - min(mist, 0.95) * (0.5 + 0.5 * ring)); s = min(max(s + 0.12 * heap * thick, 0.7 * min(lee, 1.0)), 0.96) * uMen[0].w;',
  '  float snow = (0.62 + 0.26 * texture(uN, vW.xz * 0.041).b) * (0.88 + 0.12 * ring) * uMen[0].w * uMen[1].w; vec3 face = vec3(1.0); // 薄雪（沙的時候少一點）：蓋住黃土和藍冰，厚薄不均',
  '  if (uMen[2].w > 0.5) { // 雪地：雪堆的受光背光，和風刮出來的起伏（往光那邊走一點點，高了還是低了）',
  `    vec2 k = vec2(${FIELD.ripple.long}, ${FIELD.ripple.wide}), e = vec2(dot(uLamp, w), dot(uLamp, c)) * 0.16, q2 = vec2(along, dot(vW.xz, c)); float rip = soft(q2 + e, k, 0.0, 0.21) - soft(q2 - e, k, 0.0, 0.21) + 0.5 * (soft(q2 + e, k * 2.9, 0.0, 0.7) - soft(q2 - e, k * 2.9, 0.0, 0.7));`,
  `    float lit = clamp(-(dot(vH.yz, uLamp) * 3.6 + rip * ${FIELD.ripple.deep.toFixed(1)}), -1.0, 1.0); snow = max(snow, uMen[0].w * mix(0.95, 1.0, smoothstep(0.03, 0.2, vH.x))); dark *= 0.5; face = 1.0 - vec3(${FIELD.ripple.tint.join(', ')}) * max(-lit, 0.0) + 0.05 * max(lit, 0.0); face *= 1.0 - ${FIELD.ripple.foot} * vH.w * vH.w * vec3(1.0, 0.92, 0.8); }`,
  '  vec3 col = uCol * vec3(0.85, 0.888, 0.923) * face * snow * (1.0 - s) + uCol * (0.87 + 0.2 * smoothstep(0.36, 0.64, n)) * mix(1.0, 0.9, smoothstep(4.0, 13.0, length(vW.xz - uC.xy))) * mix(vec3(1.0), face, 0.7) * s; col += uCol * vec3(0.47, 0.45, 0.4) * (1.0 - z) * (1.0 - s) * uMen[0].w; col *= 1.0 - vec3(0.36, 0.3, 0.22) * dark * uMen[0].w; float a = 1.0 - (1.0 - snow) * (1.0 - s), go = vF * mix(1.0 - smoothstep(8.0, 19.0, length(vW.xz - uC.xy)), 1.0, z); if (a * go < 0.004) discard; o = vec4(col, a) * go; // 沙：遠處先淡進霧色，不然房子的影子會在地平線上切出一塊塊硬邊',
  '}',
].join(NL);

// 飛雪三層：box 幾格見方（繞著 ahead 格前面那一點循環）、go 風速倍數、fall 落多快（格/秒）、wide 半寬、long 拖多長（秒）、a 濃度、soft 1＝失焦
export const FLAKES = Object.freeze([{ ahead: 5, box: 9, go: 1.5, fall: 3.4, wide: 0.085, long: 0.055, a: 0.5 }, { ahead: 11, box: 20, go: 1.3, fall: 3, wide: 0.032, long: 0.011, a: 0.85 }, { ahead: 24, box: 36, go: 1.1, fall: 2.6, wide: 0.044, long: 0.01, a: 0.62 }].map(Object.freeze));
export const FLAKE_VS = [
  HEAD, VS_COMMON, 'uniform ivec3 uTo; uniform vec4 uBox[3]; uniform vec4 uGo[3]; uniform vec4 uLook[3]; uniform sampler2D uN; uniform vec4 uB; out vec2 vQ; flat out float vA; // 每層：（中心, 邊長）、（被吹到哪 0～1, 半寬）、（一筆拖多長 x, y, z, 濃度）',
  'void main() {',
  '  uint k = uint(gl_InstanceID) * 7u + 11u; int g = gl_InstanceID < uTo.x ? 0 : gl_InstanceID < uTo.y ? 1 : 2; vec4 B = uBox[g], G = uGo[g], L = uLook[g]; vec3 r = vec3(hf(k), hf(k + 1u), hf(k + 2u));',
  '  vec3 p = B.xyz + (fract(r + G.xyz - B.xyz / B.w) - 0.5) * B.w, turn = (vec3(hf(k + 3u), hf(k + 4u), hf(k + 5u)) - 0.5) * vec3(0.16, 0.24, 0.16) * length(L.xyz); // 每片方向差一點，大家還是往同一邊',
  '  vec4 a = eyeSpace(p), b = eyeSpace(p - L.xyz - turn); if (a.z > -1.6 || b.z > -1.6) { hide(); return; }',
  '  vec2 d = b.xy / -b.z - a.xy / -a.z; float n = length(d), wide = G.w * (0.6 + 0.8 * hf(k + 6u)); d = n > 1e-4 ? d / n : vec2(1.0, 0.0); vec2 q = corner(gl_VertexID); vec4 v = q.x < 0.0 ? a : b;',
  '  v.xy += (d * q.x + vec2(-d.y, d.x) * q.y) * wide; vQ = q; float band = textureLod(uN, vec2(dot(p.xz, uB.xy) * 0.0469 - uB.w, dot(p.xz, vec2(-uB.y, uB.x)) * 0.0469 + p.y * 0.05), 0.0).r; // 一片一片的雪幕，跟著風走',
  '  vA = L.w * (g == 0 ? 1.0 : (0.2 + 0.8 * smoothstep(0.38, 0.6, band)) * (0.3 + 0.7 * hf(k + 1179u))) * smoothstep(1.6, 2.6, -a.z) * (1.0 - smoothstep(0.36, 0.5, max(abs(p.x - B.x), abs(p.z - B.z)) / B.w)); gl_Position = uP * v;',
  '}',
].join(NL);
export const FLAKE_FS = [HEAD, 'uniform vec3 uTint; in vec2 vQ; flat in float vA; out vec4 o;', 'void main() { float a = (1.0 - smoothstep(0.0, 1.0, abs(vQ.y))) * (1.0 - smoothstep(0.15, 1.0, abs(vQ.x))) * vA; if (a < 0.004) discard; o = vec4(uTint * a, a); }'].join(NL);

export function installWhiteout({ gl, glState = null, WebGL = null }) {
  const K = kit(gl, glState, WebGL), side = VEIL.flow * 2 / VEIL.step + 1, at = new Float32Array(side * side * 7), men = new Float32Array(16), sheets = new Float32Array(12), box3 = new Float32Array(12), go3 = new Float32Array(12), look3 = new Float32Array(12); let made = null, broken = null, home = null, last = { draws: 0 };
  function prepare() {
    if (made || broken) return Boolean(made);
    const s = K.save(), box = gl.getParameter(gl.ARRAY_BUFFER_BINDING), quads = (side - 1) ** 2, index = new Uint16Array(quads * 6);
    for (let i = 0; i < quads; i++) { const a = Math.floor(i / (side - 1)) * side + i % (side - 1); index.set([a, a + 1, a + side + 1, a, a + side + 1, a + side], i * 6); }
    try {
      made = { veil: K.build(VEIL_VS, VEIL_FS), flow: K.build(FLOW_VS, FLOW_FS), flake: K.build(FLAKE_VS, FLAKE_FS), noise: noiseTexture(gl), vao: gl.createVertexArray(), at: gl.createBuffer(), index: gl.createBuffer(), n: index.length }; home = null;
      gl.bindVertexArray(made.vao); gl.bindBuffer(gl.ARRAY_BUFFER, made.at); gl.bufferData(gl.ARRAY_BUFFER, at.byteLength, gl.DYNAMIC_DRAW); for (const i of [0, 1]) { gl.enableVertexAttribArray(i); gl.vertexAttribPointer(i, 3 + i, gl.FLOAT, false, 28, 12 * i); }
      gl.bindBuffer(gl.ELEMENT_ARRAY_BUFFER, made.index); gl.bufferData(gl.ELEMENT_ARRAY_BUFFER, index, gl.STATIC_DRAW);
    } catch (e) { broken = String(e?.message ?? e); }
    K.restore(s); gl.bindBuffer(gl.ARRAY_BUFFER, box);
    return Boolean(made);
  }
  // 腳下的地形：走出 4 格才重抄一次（3,721 個點）。field：雪堆（odin-gfx-snowfield.mjs createField；沙塵暴沒有）
  function lay([x, z], groundAt, field, stamp) {
    const hx = Math.round(x / 4) * 4, hz = Math.round(z / 4) * 4; if (home && home[0] === hx && home[1] === hz && home[2] === stamp) return; home = [hx, hz, stamp];
    for (let j = 0, k = 0; j < side; j++) for (let i = 0; i < side; i++) { const px = hx - VEIL.flow + i * VEIL.step, pz = hz - VEIL.flow + j * VEIL.step, h = field ? field.heap(px, pz) : 0; at[k++] = px; at[k++] = groundAt(px, pz) + h; at[k++] = pz; at[k++] = h; at[k++] = field ? (field.heap(px + 1, pz) - field.heap(px - 1, pz)) / 2 : 0; at[k++] = field ? (field.heap(px, pz + 1) - field.heap(px, pz - 1)) / 2 : 0; at[k++] = field ? field.foot(px, pz) : 0; }
    gl.bindBuffer(gl.ARRAY_BUFFER, made.at); gl.bufferSubData(gl.ARRAY_BUFFER, 0, at);
  }
  // under＝地上那一層：在人物之前畫，不然腳會被它切掉一截；其餘在人物之後
  // o：{ now, k 整體 0～1, level, performanceMode, view, proj, center: [x, z], groundAt(x, z), wind: [x, z], night, people: [[x, z]…]（最近的幾個，含主角）；沙塵暴另外給 look: { color, cover, sheets, grain, flakes 顆數倍率, wide 粗細倍率 }、thick、blown }
  const pass = under => o => {
    last = { draws: 0 }; const T = VEIL_TIERS[funnelLevel(o?.level, o?.performanceMode)]; if (!T || (under && !T.flow) || !(o.k > 0) || !o.center || !prepare()) return 0;
    const s = K.save(), [x, z] = o.center, ground = o.groundAt(x, z), n = Math.hypot(...o.wind) || 1, far = o.blown ?? blownAt(o.now), thick = (o.thick ?? thickAt(o.now)) * o.k, L = o.look ?? VEIL, m = o.view;
    const deep = Math.max(3, -(m[2] * x - m[6] * (ground + 1) + m[10] * z + m[14])); // 主角離鏡頭幾格
    const paint = (p, draw) => { const U = name => K.at(p, name); gl.useProgram(p); gl.uniformMatrix4fv(U('uMV'), false, m); gl.uniformMatrix4fv(U('uP'), false, o.proj); gl.uniform1i(U('uN'), 12); gl.uniform1f(U('uFine'), T.fine);
      gl.uniform4f(U('uB'), o.wind[0] / n, o.wind[1] / n, fract(far * 0.0156), fract(far * 1.35 * 0.0469)); gl.uniform4f(U('uC'), x, z, ground, thick); gl.uniform3f(U('uCol'), ...L.color.map((c, i) => c * (1 - o.night * [0.55, 0.48, 0.36][i]))); draw(U); last.draws++; };
    K.begin(made.vao, made.noise, null);
    if (under) { lay(o.center, o.groundAt, o.field, o.fieldKey); paint(made.flow, U => { men.fill(0); o.people.slice(0, 4).forEach(([a, b], i) => men.set([a, b, 0.62, 0], i * 4)); men[3] = o.k; men[7] = L.cover ?? 1; men[11] = o.field ? 1 : 0; gl.uniform4fv(U('uMen'), men); gl.uniform2f(U('uLamp'), ...(o.lamp ?? [0, 1])); gl.drawElements(gl.TRIANGLES, made.n, gl.UNSIGNED_SHORT, 0); }); K.restore(s); return last.draws; }
    const peak = Math.max(0, Math.min(1, ((o.thick ?? thickAt(o.now)) - 0.8) / 0.17)); // 陣風最濃的一兩秒：主角前面那片也變實，人只剩輪廓
    const list = VEIL.sheets.slice(0, Math.min(T.sheets, L.sheets.length ?? L.sheets)).map(([d, a]) => [d > 0 ? deep + d : Math.max(2.5, deep * 0.55), a * o.k, (d > 0 ? 0.34 : 0.3) * o.k, d > 0 ? 0 : 0.001 + 0.8 * o.k * peak]); sheets.fill(0); list.forEach((v, i) => sheets.set(v, i * 4));
    paint(made.veil, U => { gl.uniform4fv(U('uS'), sheets); gl.drawArrays(gl.TRIANGLES, 0, list.length * 6); });
    const gale = o.look ? VEIL.wind : windAt(o.now), t = o.now / 1000, tr = [m[12], m[13], m[14]], eye = [0, 4, 8].map(i => -(m[i] * tr[0] + m[i + 1] * tr[1] + m[i + 2] * tr[2])), to = [0, 0, 0]; // 模型座標的 y 往下為正，這裡換成往上
    FLAKES.forEach((f, g) => { to[g] = (g ? to[g - 1] : 0) + Math.round(T.flakes[g] * (L.flakes ?? 1) * (0.55 + 0.45 * thick)); const w = across(m, o.wind[0] / n, o.wind[1] / n);
      box3.set([eye[0] - m[2] * f.ahead, -(eye[1] - m[6] * f.ahead), eye[2] - m[10] * f.ahead, f.box], g * 4); go3.set([fract(w[0] * far * f.go / f.box), fract(-t * f.fall / f.box), fract(w[1] * far * f.go / f.box), f.wide * (L.wide ?? 1)], g * 4);
      const v = gale * f.go * f.long; look3.set([w[0] * v, -f.fall * f.long, w[1] * v, f.a * o.k], g * 4); });
    paint(made.flake, U => { gl.uniform3i(U('uTo'), ...to); gl.uniform4fv(U('uBox'), box3); gl.uniform4fv(U('uGo'), go3); gl.uniform4fv(U('uLook'), look3); gl.uniform3f(U('uTint'), ...(L.grain ?? [1, 1, 1]).map((c, i) => c * (1 - o.night * [0.55, 0.48, 0.36][i]))); gl.drawArraysInstanced(gl.TRIANGLES, 0, 6, to[2]); });
    K.restore(s);
    return last.draws;
  };
  return {
    prepare,
    lost() { made = null; broken = null; home = null; },
    dispose() { if (made) { gl.deleteProgram(made.veil); gl.deleteProgram(made.flow); gl.deleteProgram(made.flake); gl.deleteTexture(made.noise); gl.deleteVertexArray(made.vao); gl.deleteBuffer(made.at); gl.deleteBuffer(made.index); } made = home = null; },
    diagnostics: () => ({ ...last, ready: Boolean(made), error: broken }),
    ground: pass(true), frame: pass(false),
  };
}
