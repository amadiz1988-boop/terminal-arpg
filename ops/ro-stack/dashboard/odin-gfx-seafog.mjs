// G8L-211 氣象四：海霧（只有畫面，不碰數值）。樣貌照 docs/WEATHER_REFERENCE_RESEARCH.md 第 2 節：成團流動、從海往陸地灌、霧頂是平的有高度上限（塔頂露出來）、
// 邊緣捲動、早上由上往下散；燈塔光束是霧裡的錐形光。
// 做法：一次全畫面三角形。每個畫素用場景深度算出「視線在霧層裡走了多長」（高度衰減有現成的積分式，不用一步一步走），再讀一次先算好的霧圖決定那裡濃或淡。
//   每點讀圖 2 次：深度 1、霧圖 1。燈塔光錐＋燈的光暈另一次 drawArrays，只在晚上或清晨。共最多 2 次繪製。
//   第 4 級、或接的人沒給深度：改畫兩張水平的霧片，靠一般深度遮擋，每點讀 1 次。
// 任何時間點進場：樣子＝f(事件, 現在時刻)，沒有累積狀態。座標：x、z 是 Legacy 世界座標（格），高度一律「往上為正」。
import { DEPTH_GLSL, HEAD, NL, bakeTable, clamp, eyeOf, kit, mix, outOfSight, progressOf, puff, smooth, tierOf, turns, unit2, value } from './odin-gfx-weather-kit.mjs';
export const FOG_SIZE = 256;
// top 霧頂高（格，從 ground 算）、sea 海面比 ground 低多少、from 開始時霧前緣在事件地點外海幾格、reach 最遠灌進陸地幾格、edge 前緣多寬一段由薄變厚、dense 每格濃度、
// tile 霧圖一張蓋幾格、drift 霧團往陸地走多快（格/秒）、clear 主角身邊讓開幾格、beam 光束長（格）、sweep 燈塔幾秒轉一圈
export const SEAFOG = Object.freeze({ top: 12, sea: 3, from: 90, reach: 85, edge: 24, dense: 0.18, tile: 62, drift: 0.62, clear: 9, beam: 74, sweep: 15, lamps: 7 });
// 降級：mode 1＝全畫面積分、0＝水平霧片；swirl 前緣捲動要不要算；lamps 最多幾個光暈（燈塔另算）
export const SEAFOG_TIERS = Object.freeze([
  Object.freeze({ mode: 1, swirl: 1, lamps: 7 }), Object.freeze({ mode: 1, swirl: 1, lamps: 4 }), Object.freeze({ mode: 1, swirl: 0, lamps: 0 }), Object.freeze({ mode: 0, swirl: 0, lamps: 0 }),
]);
export const seafogPhase = u => (u < 0.36 ? '灌入' : u < 0.62 ? '最濃' : u < 0.88 ? '由上往下散' : '消散');
// 這一刻的樣子：front 前緣在事件地點往陸地幾格（負＝還在海上）、top 霧頂剩幾成、dense 濃度、holes 破洞（0 滿～1 只剩碎片）、alpha 整體
export function seafogLook(strength, u) {
  const s = clamp(Number(strength) || 0);
  if (!(s > 0) || !(u >= 0 && u < 1)) return null;
  const lift = smooth(0.6, 0.97, u);
  return {
    front: mix(-SEAFOG.from, SEAFOG.reach * mix(0.45, 1, s), 1 - (1 - clamp(u / 0.42)) ** 1.7),
    top: mix(0.72, 1, s) * mix(0.62, 1, smooth(0, 0.3, u)) * (1 - 0.8 * lift),
    dense: mix(0.55, 1, s) * mix(0.6, 1, smooth(0.05, 0.4, u)) * (1 - 0.35 * lift),
    holes: mix(0.3, 0, smooth(0.05, 0.42, u)) + 0.85 * smooth(0.64, 0.99, u),
    alpha: smooth(0, 0.2, s) * smooth(0, 0.04, u) * (1 - smooth(0.93, 0.998, u)),
  };
}
// 站在 at（[x, z]）看得到幾格；沒有霧或還沒灌到＝null。給跑馬燈的能見度、或接的人要不要收掉遠處的東西用。
export function seafogVisibility(event, now, at) {
  const u = event ? progressOf(event, now) : null, look = u === null ? null : seafogLook(event.strength, u);
  if (!look || !(look.alpha > 0) || !at) return null;
  const d = unit2(event.wind), ahead = (at[0] - event.pos[0]) * d[0] + (at[1] - event.pos[1]) * d[1] - look.front, inside = smooth(0, SEAFOG.edge, -ahead);
  return inside > 0 ? 3 / (SEAFOG.dense * look.dense * inside * look.alpha * (1 - 0.6 * look.holes)) : null;
}
let table = null;
export const seafogTable = () => (table ??= bakeTable(FOG_SIZE, // R 霧團：大而軟的一球一球，球和球糊在一起，細節只佔一點（太細、有縫就像一張白色的網），扭曲要小：剪切超過 0.2，俯視就會變成一絲一絲的布簾；A 另一層更大的起伏
  (x, y) => { const w = 0.012, a = x + w * Math.sin(2 * Math.PI * (y + 0.3)), b = y + w * Math.sin(2 * Math.PI * (x + 0.6)), X = a - Math.floor(a), Y = b - Math.floor(b); return 0.4 * value(X, Y, 4, 7) + 0.56 * puff(X, Y, 6, 13, 0.22) + 0.22 * puff(X, Y, 13, 29, 0.25) + 0.07 * value(X, Y, 23, 41); },
  (x, y) => 0.6 * value(x, y, 3, 61) + 0.4 * value(x, y, 7, 71), 5));

// 霧的算式，全畫面與霧片共用。uO (事件 x, z, 地面, 霧頂高)、uW (往陸地 x, z, 前緣, 前緣寬)、uS 霧圖捲動 (x, z) 與捲動相位兩個、uA (整體, 濃度, 破洞, 捲動 0/1)、uMe (主角 x, z, 半徑, 留幾成)
const FOG_GLSL = [
  'uniform vec4 uO; uniform vec4 uW; uniform vec4 uS; uniform vec4 uA; uniform vec4 uMe; uniform vec3 uE; uniform vec3 uL; uniform vec3 uSun; uniform vec3 uSky; uniform vec4 uBeam; uniform vec4 uBc; uniform float uTile;',
  `const float SEA = ${SEAFOG.sea.toFixed(1)};`,
  'float ahead(vec2 p) { return dot(p - uO.xy, uW.xy) - uW.z; } // 前緣外幾格（正＝還沒灌到）',
  'float tongue(vec2 p) { float l = dot(p - uO.xy, vec2(-uW.y, uW.x)); return 9.0 * sin(l * 0.047 + uS.z) + 5.0 * sin(l * 0.113 - uS.z + 1.7) + 2.2 * sin(l * 0.29 + uS.w); } // 一條一條伸進來，不是一直線',
  'float level(float y, float H) { float a = 0.4 * H, t = clamp((y - a) / (H - a), 0.0, 1.0), k = 1.0 - t; return min(y, a) + (H - a) * (1.0 - k * k * k) / 3.0; } // 高度衰減（底下 4 成均勻、往上平方變淡、到頂為 0）從 0 積到 y',
  'float ramp(float x) { x = max(x, 0.0); return x < uW.w ? 0.5 * x * x / uW.w : x - 0.5 * uW.w; }',
  'float at(float y, float H) { float k = 1.0 - clamp((y - 0.4 * H) / (0.6 * H), 0.0, 1.0); return k * k; }',
  'vec4 lump(vec3 p, float in_) { // 霧圖讀一次：往陸地流；前緣像浪頭一樣往回捲',
  '  vec2 q = p.xz + vec2(1.1, -0.8) * (p.y - uO.z); float e = in_ / uW.w; if (uA.w > 0.5) { float c = exp(-e * e * 2.0), w = in_ * 0.3 + uS.w; q += c * 1.7 * (uW.xy * sin(w) + vec2(-uW.y, uW.x) * cos(w * 0.7 + q.y * 0.13)); }',
  '  q += 1.6 * vec2(sin(q.y * 0.101 + uS.z), sin(q.x * 0.087 - uS.z)); return texture(uN, vec2(dot(q, uW.xy), dot(q, vec2(-uW.y, uW.x))) / uTile - uS.xy);',
  '}',
  'float body(vec4 n, float in_, float up) { float e = smoothstep(0.0, uW.w, in_), cut = 0.62 * uA.z + 0.5 * (1.0 - e) + 0.16 * up; return smoothstep(cut - 0.12, cut + 0.5, n.r * 0.8 + n.a * 0.25) * mix(0.35, 1.0, e); } // 濃淡：前緣與霧頂先被咬掉',
  'vec3 shade(vec4 n, vec3 p, vec3 V, float up, float thick) {',
  '  vec2 g = (n.gb - 0.5) * 2.0, s = uW.xy * g.x + vec2(-uW.y, uW.x) * g.y; vec3 N = normalize(vec3(-s.x, 1.0, -s.y)); float lit = 0.5 + 0.5 * dot(N, uL), fwd = max(dot(-V, uL), 0.0);',
  '  lit *= lit; vec3 c = uSky * mix(0.8, 1.08, up * 0.6 + 0.4 * n.r) + uSun * (0.64 * lit * mix(0.72, 1.0, up) + 0.5 * pow(fwd, 6.0) * (1.0 - 0.6 * thick)); // 高處、鼓起處亮，凹處暗；逆光時薄的地方透光',
  '  if (uBc.a > 0.0) { vec3 b = p - uBeam.xyz; float r = length(b.xz), side = abs(b.x * sin(uBeam.w) - b.z * cos(uBeam.w)) / (1.2 + 0.1 * r); c += uBc.rgb * uBc.a * (exp(-side * side) * 26.0 / (26.0 + r) * smoothstep(3.0, 14.0, r) + 0.55 * exp(-r * 0.13)); } // 光束掃過霧面，照亮那一條；燈下一圈微光',
  '  return c;',
  '}',
  'float near_(vec2 p) { return uMe.z > 0.0 ? mix(uMe.w, 1.0, smoothstep(uMe.z * 0.7, uMe.z * 1.8, distance(p, uMe.xy))) : 1.0; } // 主角身邊淡到幾乎沒有：自己、身邊的怪物與數字永遠清楚',
  'float most(vec2 p) { return uMe.z > 0.0 ? mix(0.7, 1.0, smoothstep(26.0, 80.0, distance(p, uMe.xy))) : 1.0; } // 主角附近最濃也留三成透：圈外的角色還看得出輪廓；遠處照樣白茫茫',
].join(NL);
export const FOG_VS = [
  HEAD, 'uniform mat4 uMV; uniform mat4 uP; out vec3 vR;',
  'void main() { vec2 q = vec2(gl_VertexID == 1 ? 3.0 : -1.0, gl_VertexID == 2 ? 3.0 : -1.0); vec3 r = transpose(mat3(uMV)) * vec3((q.x + uP[2][0]) / uP[0][0], (q.y + uP[2][1]) / uP[1][1], -1.0); vR = vec3(r.x, -r.y, r.z); gl_Position = vec4(q, 0.0, 1.0); } // vR×「離鏡頭幾格」＝世界上的位移',
].join(NL);
export const FOG_FS = [
  HEAD, DEPTH_GLSL, FOG_GLSL, 'in vec3 vR; out vec4 o;',
  'void main() {',
  '  float H = uO.w, y0 = uE.y - uO.z, a = 0.0, b = min(scene(), 1200.0), dy = vR.y; // 視線在霧層裡的一段 [a, b]',
  '  if (abs(dy) < 1e-5) dy = 1e-5; float t0 = (H - y0) / dy, t1 = (-SEA - y0) / dy; a = max(a, min(t0, t1)); b = min(b, max(t0, t1)); if (b <= a) discard;',
  '  float f0 = ahead(uE.xz), fd = dot(vR.xz, uW.xy), L = length(vR), free = 9.0 / L, te = clamp(fd < -1e-4 ? (4.0 - f0) / fd : a, a, b), ts = (0.62 * H - y0) / dy; // te：從外面看過去，碰到前緣的地方',
  '  float tn = te + free + 0.12 * te, t = min(mix(tn, min(max(ts, te), tn), smoothstep(H, 1.5 * H, y0)), b); vec3 p = uE + vR * t; // 在哪裡讀霧圖：看進去大約看得到的那一層',
  '  float cut = tongue(p.xz), in_ = cut - ahead(p.xz), up = clamp((p.y - uO.z) / H, 0.0, 1.0), h = H * mix(0.42, 1.0, smoothstep(0.0, uW.w, in_)); // 前緣比較矮，像舌頭',
  '  float ya = y0 + dy * a, yb = y0 + dy * b, len = (b - a) * L, run = abs(yb - ya) < 0.05 ? at(0.5 * (ya + yb), h) * len : (level(max(yb, -SEA), h) - level(max(ya, -SEA), h)) / (yb - ya) * len;',
  '  float xa = cut - f0 - fd * a, xb = cut - f0 - fd * b; run *= abs(xb - xa) < 0.05 ? clamp(xa / uW.w, 0.0, 1.0) : (ramp(xb) - ramp(xa)) / (xb - xa); // 前緣由薄變厚也是直接積分，不硬切',
  '  vec4 n = lump(p, in_); n = mix(n, vec4(0.55, 0.5, 0.5, 0.5), smoothstep(90.0, 420.0, t * L)); n = mix(n, vec4(0.52, 0.5, 0.5, n.a), 0.45 * (1.0 - smoothstep(0.7, 1.15, y0 / H)) * smoothstep(0.0, 8.0, cut - f0)); // 人在霧裡：看到的是一路上的平均，沒有表面紋路',
  '  float thick = body(n, in_, up), tau = uA.y * run * (0.12 + 1.5 * thick);',
  '  vec2 foot = uE.xz + vR.xz * b; float A = min((1.0 - exp(-tau)) * uA.x, most(foot)) * near_(foot); if (A < 0.004) discard;',
  '  o = vec4(shade(n, p, -vR / L, up, thick) * A, A);',
  '}',
].join(NL);
// 第 4 級：兩張水平霧片，由下往上畫；一般深度遮擋，塔頂、屋頂自然露出來。人站在霧裡時，鏡頭前 28 格再立一片，不然兩片之間會露出一條沒有霧的縫。
export const SHEET_VS = [
  HEAD, 'uniform mat4 uMV; uniform mat4 uP; uniform vec3 uE; uniform vec4 uO; out vec3 vW; out float vK;',
  'void main() { int c = gl_VertexID % 6, k = gl_VertexID / 6; vec2 q = c == 0 || c == 3 ? vec2(-1.0) : c == 1 ? vec2(1.0, -1.0) : c == 5 ? vec2(-1.0, 1.0) : vec2(1.0); bool in_ = uE.y < uO.z + uO.w; if (!in_ && k == 0) { gl_Position = vec4(2.0); return; }',
  '  vec2 f = -vec2(uMV[0][2], uMV[2][2]); f = length(f) > 1e-3 ? normalize(f) : vec2(1.0, 0.0); if (k > 0 && uE.y < uO.z + uO.w * 0.5) k = 3 - k; vK = float(k) - 1.0;',
  '  vW = k == 0 ? vec3(uE.x + f.x * 28.0 - f.y * q.x * 50.0, uO.z + uO.w * (q.y * 0.6 + 0.35), uE.z + f.y * 28.0 + f.x * q.x * 50.0) : vec3(uE.x + q.x * 320.0, uO.z + uO.w * (k == 1 ? 0.16 : 0.5), uE.z + q.y * 320.0); gl_Position = uP * (uMV * vec4(vW.x, -vW.y, vW.z, 1.0)); }',
].join(NL);
export const SHEET_FS = [
  HEAD, 'uniform sampler2D uN;', FOG_GLSL, 'in vec3 vW; in float vK; out vec4 o;',
  'void main() { vec3 V = uE - vW; float L = length(V); V /= L; float in_ = tongue(vW.xz) - ahead(vW.xz); if (in_ <= 0.0) discard; vec3 p = vW + vec3(max(vK, 0.0) * 17.0, 0.0, max(vK, 0.0) * 9.0); vec4 n = lump(p, in_); float up = clamp((vW.y - uO.z) / uO.w, 0.0, 1.0), thick = body(n, in_, up);',
  '  float tau = uA.y * (vK < -0.5 ? 26.0 * at(vW.y - uO.z, uO.w) : uO.w * 0.42 / max(abs(V.y), 0.12)) * (0.12 + 1.5 * thick) * smoothstep(0.0, 5.0, in_), d = uE.y - vW.y; vec2 foot = d > 1.0 ? uE.xz + (vW.xz - uE.xz) * min((uE.y - uO.z - 1.0) / d, 3.0) : vW.xz; // 霧片在半空，圈要對準它擋住的那塊地',
  '  float A = min((1.0 - exp(-tau)) * uA.x, 1.0 - sqrt(1.0 - most(foot))) * near_(foot) * (1.0 - smoothstep(200.0, 320.0, L)); if (A < 0.004) discard; o = vec4(shade(n, vW, V, 0.35 + up, thick) * A, A); }',
].join(NL);
// 燈塔光錐（兩道、背對背）＋光暈。顏色直接加上去（alpha 0）。
export const BEAM_ROWS = 6, BEAM_SEG = 14;
export const BEAM_VS = [
  HEAD, 'uniform mat4 uMV; uniform mat4 uP; uniform vec3 uE; uniform vec4 uBeam; uniform vec4 uCone; uniform int uCones; uniform vec4 uLp[8]; uniform vec3 uLc[8]; out vec3 vW; out vec3 vN; out vec3 vS; out vec3 vC; // uCone (長, 近半徑, 遠半徑, 往下斜)',
  'vec2 corner(int c) { return c == 0 || c == 3 ? vec2(-1.0) : c == 1 ? vec2(1.0, -1.0) : c == 5 ? vec2(-1.0, 1.0) : vec2(1.0); }',
  'void main() {',
  `  int R = ${BEAM_ROWS}, S = ${BEAM_SEG}, q = gl_VertexID / 6; vec2 c = corner(gl_VertexID % 6);`,
  '  if (q >= uCones * R * S) { q -= uCones * R * S; vec4 l = uLp[q]; vec4 v = uMV * vec4(l.x, -l.y, l.z, 1.0); v.xy += c * min(l.w, 0.3 * max(-v.z, 1.0) / uP[1][1]); vC = uLc[q]; vS = vec3(c, 2.0); vW = l.xyz; vN = vec3(0.0); gl_Position = uP * v; vec4 near = uP * (v + vec4(0.0, 0.0, 1.5, 0.0)); gl_Position.z = near.z / near.w * gl_Position.w; return; } // 光暈面向鏡頭，往前讓一點；貼近鏡頭時不蓋滿畫面',
  '  vec2 o = c * 0.5 + 0.5; int k = q / (R * S), i = q % (R * S); float h = (float(i / S) + o.y) / float(R), a = (float(i % S) + o.x) / float(S) * 6.2831853, w = uBeam.w + 3.14159265 * float(k);',
  '  vec3 f = normalize(vec3(cos(w), -uCone.w, sin(w))), r = vec3(-sin(w), 0.0, cos(w)), u = cross(r, f), e = r * cos(a) + u * sin(a); float rad = mix(uCone.y, uCone.z, h);',
  '  vW = uBeam.xyz + f * h * uCone.x + e * rad; vN = e; vS = vec3(h, 0.0, 0.0); vC = vec3(1.0); gl_Position = uP * (uMV * vec4(vW.x, -vW.y, vW.z, 1.0));',
  '}',
].join(NL);
export const BEAM_FS = [
  HEAD, DEPTH_GLSL, 'in vec3 vW; in vec3 vN; in vec3 vS; in vec3 vC; out vec4 o; uniform vec3 uE; uniform vec4 uO; uniform vec4 uBc; uniform vec4 uS; uniform float uTile;',
  'void main() {',
  '  if (vS.z > 1.0) { float r = length(vS.xy); if (r > 1.0) discard; float g = (1.0 - r) * (1.0 - r); o = vec4(vC * (0.55 * g + 0.9 * g * g * g * g), 0.0); return; }',
  '  vec3 V = normalize(uE - vW); float f = abs(dot(normalize(vN), V)), h = vS.x, y = (vW.y - uO.z) / uO.w, n = texture(uN, vW.xz / uTile * 1.6 - uS.xy).r;',
  '  float a = uBc.a * pow(f, 1.6) * (1.0 - h) * (0.25 + 0.75 / (1.0 + 7.0 * h)) * smoothstep(0.0, 0.03, h) * mix(1.0, 0.42, smoothstep(0.75, 1.5, y)) * (0.55 + 0.8 * n); // 霧裡亮、霧上面只剩薄薄一道',
  '  a *= clamp((scene() - 1.0 / gl_FragCoord.w) / 2.5, 0.0, 1.0); if (a < 0.003) discard; o = vec4(uBc.rgb * a, 0.0);',
  '}',
].join(NL);

// gl、glState（trackGlState）必填；WebGL（Legacy Utils/WebGL.js）有就用。裝好時不碰 gl；第一次真的要畫（或 prepare()）才編著色器、算霧圖。
export function installSeafog({ gl, glState, WebGL = null }) {
  const K = kit(gl, glState, WebGL); let made = null, broken = null, last = { draws: 0, vertices: 0, reads: 0 };
  function prepare() {
    if (made || broken) return Boolean(made);
    const s = K.save();
    try { made = { fog: K.build(FOG_VS, FOG_FS), sheet: K.build(SHEET_VS, SHEET_FS), beam: K.build(BEAM_VS, BEAM_FS), noise: K.texture(FOG_SIZE, seafogTable()), vao: gl.createVertexArray() }; } catch (e) { broken = String(e?.message ?? e); }
    K.restore(s);
    return Boolean(made);
  }
  return {
    prepare,
    lost() { made = null; broken = null; }, // WebGL 環境換新：舊的物件都不算數
    dispose() { if (made) { for (const p of [made.fog, made.sheet, made.beam]) gl.deleteProgram(p); gl.deleteTexture(made.noise); gl.deleteVertexArray(made.vao); } made = null; },
    diagnostics: () => ({ ...last, ready: Boolean(made), error: broken }),
    // o：{ event: { pos: [x, z], ground, strength, start, end, wind: [x, z]（海→陸地） }, now（伺服器毫秒）, level, performanceMode, view, proj, depth?, light?, night?（0 白天～1 深夜）,
    //      center?（主角 [x, z]）, beacon?: { pos: [x, 高, z], colour? }, lamps?: [{ pos: [x, 高, z], size, colour }] }。回畫了幾次。
    frame(o) {
      last = { draws: 0, vertices: 0, reads: 0 };
      const T = SEAFOG_TIERS[tierOf(o?.level, o?.performanceMode)], ev = o?.event, u = T && ev ? progressOf(ev, o.now) : null, look = u === null ? null : seafogLook(ev.strength, u);
      if (!look || !(look.alpha > 0) || !o.view || !o.proj) return 0;
      const F = SEAFOG, now = o.now, d = unit2(ev.wind), ground = ev.ground ?? 0, H = F.top * look.top, eye = eyeOf(o.view), night = clamp(o.night ?? 0), B = o.beacon, glow = B || o.lamps?.length ? smooth(0.05, 0.5, night) * look.alpha : 0;
      // 霧蓋得到的範圍（前緣往海上一大片）整個在畫面外就不畫。海岸線不一定順著座標軸，用外接的盒子
      const far = 420, lead = look.front + 17, xs = [], zs = []; for (const a of [lead, -far]) for (const b of [-far, far]) { xs.push(ev.pos[0] + d[0] * a - d[1] * b); zs.push(ev.pos[1] + d[1] * a + d[0] * b); }
      const fog = !outOfSight([Math.min(...xs), Math.max(...xs), ground - F.sea, ground + H, Math.min(...zs), Math.max(...zs)], o.view, o.proj);
      const beam = B && T.mode && glow > 0.01 && !outOfSight([B.pos[0] - F.beam, B.pos[0] + F.beam, B.pos[1] - F.beam * 0.2, B.pos[1] + 9, B.pos[2] - F.beam, B.pos[2] + F.beam], o.view, o.proj), lamps = glow > 0.01 ? (o.lamps ?? []).slice(0, T.lamps) : [];
      if (!(fog || beam || lamps.length) || !prepare()) return 0;
      const depth = T.mode ? o.depth : null, c = { view: o.view, proj: o.proj, eye, now, light: o.light, depth }, s = K.save(), U = n => K.at(p, n), TAU = Math.PI * 2, turn = turns(now, 1 / F.sweep) * TAU, colour = B?.colour ?? [1, 0.9, 0.68]; let p;
      const shared = () => { gl.uniform4f(U('uO'), ev.pos[0], ev.pos[1], ground, H); gl.uniform4f(U('uS'), turns(now, F.drift / F.tile), turns(now, 0.12 / F.tile), turns(now, 1 / 75) * TAU, turns(now, 1 / 6) * TAU); gl.uniform1f(U('uTile'), F.tile); gl.uniform4f(U('uBeam'), ...(B?.pos ?? [0, 0, 0]), turn); };
      K.begin(made.vao, made.noise, depth);
      if (fog) {
        p = depth?.tex ? made.fog : made.sheet; K.common(p, c); shared();
        gl.uniform4f(U('uW'), d[0], d[1], look.front, F.edge); gl.uniform4f(U('uA'), look.alpha * 0.96, F.dense * look.dense, look.holes, T.swirl); gl.uniform4f(U('uMe'), o.center?.[0] ?? 0, o.center?.[1] ?? 0, o.center ? F.clear : 0, 0.12); gl.uniform4f(U('uBc'), ...colour, beam ? 0.55 * glow : 0);
        const n = depth?.tex ? 3 : 18; if (depth?.tex) gl.disable(gl.DEPTH_TEST); gl.drawArrays(gl.TRIANGLES, 0, n); gl.enable(gl.DEPTH_TEST); last = { draws: 1, vertices: n, reads: depth?.tex ? 2 : 1 };
      }
      const lights = [...(beam ? [{ pos: B.pos, size: 7, colour }] : []), ...lamps];
      if (lights.length) {
        p = made.beam; K.common(p, c); shared(); gl.uniform4f(U('uBc'), ...colour, beam ? 0.62 * glow : 0); gl.uniform4f(U('uCone'), F.beam, 0.5, 7.5, 0.16); gl.uniform1i(U('uCones'), beam ? 2 : 0);
        gl.uniform4fv(U('uLp'), new Float32Array(lights.flatMap(l => [...l.pos, l.size ?? 4]))); gl.uniform3fv(U('uLc'), new Float32Array(lights.flatMap(l => (l.colour ?? [1, 0.7, 0.36]).map(x => x * glow * 0.8))));
        const n = 6 * ((beam ? 2 * BEAM_ROWS * BEAM_SEG : 0) + lights.length); gl.drawArrays(gl.TRIANGLES, 0, n); last = { draws: last.draws + 1, vertices: last.vertices + n, reads: last.reads };
      }
      K.restore(s);
      return last.draws;
    },
  };
}
