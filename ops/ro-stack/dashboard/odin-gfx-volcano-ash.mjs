// G8L-211 火山爆發：落灰的城鎮（g211-volcano/DESIGN.md 三十三、三十六）。只有畫面，不擋路、不碰數值。
// 灰霧、人身上的灰、腳邊揚灰都沿用舞台現成的（能見度罩 shroud、身上落塵 'dust'、腳印）；這裡只多：時間表、灰片＋燈暈（一次畫完）、斜灰幕、地面與房子的積灰著色、燈位修正。
import { replaceOnce } from './odin-gfx-glsl.mjs';
import { HEAD, LOOP, NL, clamp, eyeOf, kit, mix, smooth, tierOf, turns, unit2 } from './odin-gfx-weather-kit.mjs';
import { noiseOf } from './odin-gfx-burst.mjs';
// 秒。fall 爆發後多久開始落、多久落滿；dusk 先昏黃、night 再慢慢近黑（各到幾成）；coat 地上多久積厚；離結束幾秒：thin 灰變少、clear 天先亮回來、bare 地上的灰最後才褪（藍天＋灰地）
export const FALL = Object.freeze({ fall: [120, 330], dusk: [120, 330, 0.3], night: [420, 900, 0.5], coat: [130, 600], thin: [480, 180], sky: [480, 300], bare: [180, 0], dark: 0.8, lamps: [0.35, 0.6], maps: Object.freeze(['yuno', 'yuno_fild03', 'yuno_fild04', 'yuno_fild07', 'einbroch', 'ein_fild08']) });
// far 遠灰片、near 近灰片、close 貼鏡頭大片、veils 幾層灰幕、halo 幾盞燈暈。降級順序：大片 → 最遠灰幕 → 灰片減半 → 燈暈。積灰與灰霧不降
export const ASH_TIERS = Object.freeze([Object.freeze({ far: 3200, near: 420, close: 8, veils: 3, halo: 6 }), Object.freeze({ far: 3200, near: 420, close: 0, veils: 2, halo: 6 }), Object.freeze({ far: 1600, near: 210, close: 0, veils: 1, halo: 3 }), Object.freeze({ far: 600, near: 0, close: 0, veils: 0, halo: 0 })]);
// 樣子＝f(事件, 時刻)。沒有爆炸的地方（只落灰）從警戒開始算。沒有事件、不是落灰的圖、已結束＝null
export function fallLook(event, now, map = FALL.maps[0]) {
  const from = event?.blast ?? event?.phases?.warn, end = event?.phases?.clear; if (event?.kind !== 'ashfall' || !FALL.maps.includes(map) || !Number.isFinite(from) || !Number.isFinite(end) || now >= end) return null;
  const q = (now - from) / 1000, left = (end - now) / 1000, on = (a, b, x) => (a < b ? smooth(a, b, x) : 1 - smooth(b, a, x)), am = on(...FALL.fall, q) * (1 - on(...FALL.thin, left)), dark = (FALL.dusk[2] * smooth(FALL.dusk[0], FALL.dusk[1], q) + FALL.night[2] * smooth(FALL.night[0], FALL.night[1], q)) * (1 - on(...FALL.sky, left)), coat = on(...FALL.coat, q) * (1 - on(...FALL.bare, left));
  return am + dark + coat > 0 ? { am, dark, coat, lamp: smooth(...FALL.lamps, dark) } : null;
}
const tone = c => { const x = 1.05 * c; return ((x * (2.51 * x + 0.03)) / (x * (2.43 * x + 0.59) + 0.14)) ** (1 / 2.2); }, blend = (a, b, t) => a.map((c, i) => mix(c, b[i], t));
const FOG = [[0.33, 0.283, 0.222], [0.0185, 0.0165, 0.0165]], AMB = [[0.74, 0.64, 0.5], [0.055, 0.05, 0.05]];
export const fogOf = (dark, night = 0) => blend(...FOG, (1 - (1 - dark) * (1 - 0.8 * night)) ** 0.62); // 昏黃 → 近黑；本來就是晚上也暗
export const sightOf = (ms, am) => 9 + 1.49 * mix(95, mix(46, 30, 0.5 + 0.5 * Math.sin(Math.PI * 2 * turns(ms, 0.143))), am); // 看得到幾格，一陣一陣
// 舞台的天色：shroud 整包給 env.shroud；light 乘 tod.sun／sky／sprite（夜裡本來就暗，少乘一點，才看得到路）；direct 影子剩幾成；lamps 路燈該亮幾成（取和 tod.night 較大的）
export function fallEnv(look, night = 0) {
  const { am, dark, lamp } = look, k = Math.max(am, Math.min(1, dark / FALL.dusk[2])), rgb = fogOf(dark, night).map(tone).map((c, i) => Math.min(1, c / (1 - night * [0.55, 0.48, 0.36][i]))); // applyFog 的 shroud() 會再乘一次夜色，先除掉
  const amb = blend(AMB[0], AMB[1], dark ** 0.6).map(c => c ** (1 / 2.2)), light = amb.map(c => mix(1, mix(c, 1, 0.75 * night), k));
  return { shroud: { k, near: 9, far: 150, sight: ms => sightOf(ms, am), rgb, sky: k, tint: k }, light, direct: 1 - Math.min(1, dark / 0.5), lamps: Math.max(night, lamp) };
}
export const ASH_COLOR = Object.freeze([0.68, 0.664, 0.636]), BODY = 0.55; // 積灰的顏色；人身上最多蓋幾成（uG211CoatC＝[...ASH_COLOR, 1]，量＝coat×BODY）

// ---- 積灰：地面、房子共用。只落在朝上的面；厚了蓋平紋理，斜屋頂也積。uG211Ash＝0 時只多一次比較
export const ASH_COAT_GLSL = [
  'uniform float uG211Ash; // 積多厚 0～1',
  'float g211AshR(vec2 p) { return fract(sin(dot(p, vec2(12.9898, 78.233))) * 43758.5453); }',
  'float g211AshN(vec2 p) { vec2 k = floor(p), f = p - k; f *= f * (3.0 - 2.0 * f); return mix(mix(g211AshR(k), g211AshR(k + vec2(1.0, 0.0)), f.x), mix(g211AshR(k + vec2(0.0, 1.0)), g211AshR(k + 1.0), f.x), f.y); }',
  'vec3 g211Ash(vec3 c, vec3 p, float roof) { if (uG211Ash <= 0.0) return c;',
  '  vec3 m = cross(dFdx(p), dFdy(p)); float up = abs(m.y) / max(length(m), 1e-6), thk = smoothstep(0.62, 0.92, uG211Ash), n = 0.6 * g211AshN(p.xz * 0.7) + 0.4 * g211AshN(p.xz * 3.1), r = roof * thk;',
  '  float a = uG211Ash * 1.75 * smoothstep(mix(0.52, mix(0.3, 0.1, r), thk), mix(0.9, mix(0.62, 0.34, r), thk), up + 0.4 * (n - 0.5)), l = clamp(dot(c, vec3(0.8)), 0.0, 1.6);',
  `  vec3 ash = vec3(${ASH_COLOR.join(', ')}) * mix(0.62 + 0.3 * l, 0.86 + 0.1 * l + 0.18 * n, thk); return mix(c, ash, min(a * mix(0.8 + 0.4 * n, 1.0, thk), mix(0.88, 0.95, thk)));`,
  '}',
].join(NL);
const inject = (fs, list) => list.reduce((s, [a, b]) => s && replaceOnce(s, a, b), fs);
// 接在 injectGround／injectModels（、injectCling）之後；都在打光之前鋪，夜裡不會自己發亮。少了哪個接點就回 null（照沒有灰的那一份編）
export const injectAshGround = fs => inject(fs, [['vec3 posterize(vec3 c) {', `${ASH_COAT_GLSL}${NL}vec3 posterize(vec3 c) {`], ['textureSample.rgb *= g211Shade(lightmap.a);', `textureSample.rgb = g211Ash(textureSample.rgb, vG211Pos, 0.0);${NL}    textureSample.rgb *= g211Shade(lightmap.a);`]]);
export const injectAshModels = fs => inject(fs, [['void main(void) {', `${ASH_COAT_GLSL}${NL}void main(void) {`], ['vec3 g211Base = textureSample.rgb;', `textureSample.rgb = g211Ash(textureSample.rgb, vWorldPos, 1.0);${NL}\tvec3 g211Base = textureSample.rgb;`]]);

// ---- 燈位：原廠燈表記的是燈柱，光其實該在燈臂那頭的玻璃裡，每盞方向不同。x,z（燈表四捨五入）,往 x,往 z,往下（十分之一格）
const ARMS = { yuno: '141,98,18,0,6 175,98,-18,0,6 175,77,-18,0,6 135,112,13,13,6 127,120,13,13,6 181,112,-13,13,6 110,144,-14,12,6 59,161,-18,0,6 63,97,-13,12,6 101,187,13,13,6 102,152,14,-12,6 318,234,-13,-13,6 318,206,-13,13,6 258,234,16,0,5 323,240,10,15,6 290,234,13,-13,6 331,333,-13,-13,6 363,309,-9,-9,4 336,304,11,-8,4 355,283,-13,9,5 353,256,0,-18,6 332,256,0,-18,6 336,186,-18,0,6 331,216,-18,0,6 290,206,10,15,6 314,176,0,16,5 280,228,-11,-11,5 271,183,9,13,5 314,196,0,-16,5 258,292,16,0,5 258,279,16,0,5 299,267,-13,8,5 295,362,-13,9,5 294,108,0,-18,6 201,82,10,15,6 270,58,0,18,6 294,92,0,18,6 252,98,15,10,6 59,110,-8,-16,6 49,161,18,0,6 207,144,12,13,6 189,120,-13,13,6 211,210,-13,-13,6 231,135,-13,-13,6 141,77,18,0,6 90,75,13,13,6 299,324,-8,-13,5 278,347,-10,-12,5 274,374,12,-10,5 200,289,6,12,5 93,297,14,0,5 113,311,13,-5,5 121,346,13,-5,5 128,365,5,-13,5 198,350,-11,-9,5 221,283,6,12,5 214,151,-13,-13,6 71,201,-24,-20,25 43,259,27,27,-1 37,201,24,-20,25 65,259,-27,27,-1 45,265,8,-29,13 63,265,-8,-29,17 66,197,25,21,-15 42,197,-24,20,-15 45,209,13,-18,10 63,209,-13,-18,10 47,205,-13,18,3 61,205,13,18,3' }, SHIFT = Object.fromEntries(Object.entries(ARMS).map(([m, s]) => [m, new Map(s.split(' ').map(t => { const [x, z, ...d] = t.split(',').map(Number); return [`${x},${z}`, d.map(v => v / 10)]; }))]));
export const glassOf = (map, lights) => (SHIFT[map] ? lights.map(l => { const d = SHIFT[map].get(`${Math.round(l[0])},${Math.round(l[2])}`); return d ? [l[0] + d[0], l[1] + d[2], l[2] + d[1], ...l.slice(3)] : l; }) : lights); // 高度往下為正（Legacy）

// ---- 灰片＋燈暈：全部由編號算。uB[3]（中心 x、低處、中心 z、方框多大）、uN3（三群各幾片）、uL（燈 x, 高, z, 亮幾成）
const LAMPS = 6, TONE = 'vec3 tone(vec3 c) { c *= 1.05; return pow(clamp(c * (2.51 * c + 0.03) / (c * (2.43 * c + 0.59) + 0.14), 0.0, 1.0), vec3(1.0 / 2.2)); }';
export const FLAKE_VS = [
  HEAD, `uniform mat4 uMV, uP; uniform vec4 uB[3], uL[${LAMPS}], uW; uniform ivec4 uN3; uniform vec3 uFog, uE, uDim; uniform float uVis; out vec4 vC; out vec4 vQ; // uW 風 x, z、時鐘 0～1、下多少；uDim 灰片比霧暗幾成、燈光倍率、畫素大小`,
  'vec4 rnd(int i) { uvec4 h = uvec4(uint(i) + 1u) * uvec4(374761393u, 668265263u, 2246822519u, 3266489917u); h = (h ^ (h >> 15u)) * 2246822519u; h = (h ^ (h >> 13u)) * 3266489917u; h ^= h >> 16u; return vec4(h) / 4294967296.0; }',
  TONE,
  'float haze(float d) { return exp(-pow(max(d - 9.0, 0.0) / uVis, 1.15)); }',
  'void main() {',
  '  const float TAU = 6.2831853; const vec3 LAMP = vec3(1.0, 0.6, 0.24); int i = gl_VertexID / 6, c = gl_VertexID % 6; vec2 k = c == 0 || c == 3 ? vec2(-1.0) : c == 1 ? vec2(1.0, -1.0) : c == 5 ? vec2(-1.0, 1.0) : vec2(1.0); gl_Position = vec4(2.0, 2.0, 2.0, 1.0);',
  '  if (i < uN3.w) { vec4 L = uL[i]; vec4 v = uMV * vec4(L.x, -L.y, L.z, 1.0); float d = -v.z, tr = haze(d); if (L.w <= 0.0 || d < 1.0) return; v.xyz *= 1.0 - 0.8 / d; float R = i == 0 ? 11.0 : 4.5; v.xy += k * R; // 往鏡頭拉一點：燈籠自己不會擋住光暈',
  '    vC = vec4(mix(LAMP, vec3(1.0, 0.44, 0.15), 1.0 - tr) * tr * L.w, 1.0); vQ = vec4(k * R, R, 0.0); gl_Position = uP * v; return; }',
  '  i -= uN3.w; int g = i < uN3.x ? 0 : i < uN3.x + uN3.y ? 1 : 2; vec4 B = uB[g], r = rnd(i), e = rnd(i + 7919); float t = uW.z, s = B.w, unit = s / (g == 0 ? 34.0 : g == 1 ? 14.0 : 5.0); vec3 S = vec3(s, s * 0.8, s);',
  `  float fall = floor((0.8 + 0.45 * e.x) * unit * ${LOOP.toFixed(1)} / S.y), side = floor((0.45 + 0.3 * e.y) * unit * ${LOOP.toFixed(1)} / s + 0.5); // 十分鐘剛好整數圈：繞回來接得上。每秒掉 0.8～1.25 格，比雪慢`,
  '  vec3 p = vec3(r.x + uW.x * side * t, r.y - fall * t, r.z + uW.y * side * t) * S; p.xz += unit * vec2(0.3 * sin(TAU * (t * floor(60.0 + 50.0 * e.w) + r.w)), 0.25 * cos(TAU * (t * floor(50.0 + 60.0 * r.w) + e.y))); // 像落葉一頓一頓',
  '  vec3 low = B.xyz - vec3(0.5, 0.0, 0.5) * S; p = low + mod(p - low, S); vec4 v = uMV * vec4(p.x, -p.y, p.z, 1.0); float d = -v.z, edge = min(smoothstep(0.0, 0.12, 0.5 - max(abs(p.x - B.x), abs(p.z - B.z)) / s), smoothstep(0.0, 0.1, min(p.y - low.y, low.y + S.y - p.y) / S.y)); edge *= smoothstep(0.7, 1.4 + 9.0 * max(unit - 1.0, 0.0), d); if (edge <= 0.0) return;',
  '  float tl = TAU * (t * floor(120.0 + 250.0 * e.z) + r.w), tn = sin(tl), an = TAU * (t * floor(60.0 * (r.x - 0.5)) + e.w), want = min(unit, 1.6) * (0.028 + 0.06 * e.x * e.x) * (g == 2 ? 0.8 : 1.0), size = max(want, 1.1 * d * uDim.z); vec2 o = k * vec2(0.16 + 0.84 * abs(tn), 1.0); o = mat2(cos(an), sin(an), -sin(an), cos(an)) * o; v.xy += o * size; // 薄片翻面：側看變成一條線',
  `  vec3 lit = vec3(0.0); for (int j = 0; j < ${LAMPS}; j++) { vec3 q = uL[j].xyz - p; float n = length(q); lit += LAMP * uL[j].w * 2.4 * exp(-0.13 * n) / (1.0 + 0.3 * n * n) * smoothstep(-3.2, -0.4, q.y); } // 每片照自己離燈幾格算；燈上面有罩子，往上照不遠`,
  '  float al = (g == 0 ? 0.8 : g == 1 ? 0.8 : 0.45) * edge * uW.w * min(1.0, 1.6 * want * want / (size * size)) * mix(1.0, 0.62, uDim.y * (1.0 - smoothstep(0.0, 0.1, lit.r))) * (0.35 + 0.65 * haze(d)); if (g == 2) lit *= 0.32;',
  '  vC = vec4(tone((uFog * uDim.x + lit * exp(-0.018 * d)) * (0.55 + 0.95 * pow(abs(cos(tl + 0.6)), 1.5) * (tn > 0.0 ? 1.0 : 0.6))), al); vQ = vec4(k, r.w * 40.0, g == 2 ? 0.42 : g == 0 ? 0.45 : 0.28); gl_Position = uP * v;',
  '}',
].join(NL);
export const FLAKE_FS = [HEAD, TONE, 'in vec4 vC; in vec4 vQ; uniform vec3 uFog; out vec4 o; void main() { float l = length(vQ.xy);',
  '  if (vQ.w <= 0.0) { float a = 1.9 * exp(-l * l * 7.0) + 0.43 * exp(-l * 1.15) + 0.055 * exp(-l * 0.34); o = vec4(tone(uFog + vC.rgb * a * (1.0 - smoothstep(0.4, 0.98, l / vQ.z))) - tone(uFog), 0.0); return; } // 燈暈：光照在灰霧上多亮幾階；最近那盞畫大圈',
  '  float w = atan(vQ.y, vQ.x), e = l * (1.0 + 0.2 * sin(w + vQ.z) + 0.13 * sin(w * 3.0 + vQ.z * 2.0) + 0.07 * sin(w * 7.0 + vQ.z * 3.0)) * 1.35, a = (1.0 - smoothstep(1.0 - vQ.w, 1.0 + 0.3 * vQ.w, e)) * vC.a; if (a < 0.01) discard; o = vec4(vC.rgb * a, a); }',
].join(NL);
// ---- 斜灰幕：離鏡頭 46／27／15 格各一張，被近的東西擋住。花紋跟著方向走（轉鏡頭不會黏在畫面上），繞一圈剛好整數次
export const VEIL_VS = [HEAD, 'uniform mat4 uP; uniform mat3 uR; uniform vec2 uD; out vec3 vR; void main() { vec2 k = vec2(gl_VertexID & 1, gl_VertexID >> 1) * 2.0 - 1.0; vec3 e = vec3((k + vec2(uP[2][0], uP[2][1])) / vec2(uP[0][0], uP[1][1]), -1.0); vR = uR * e; vec4 p = uP * vec4(e * uD.x, 1.0); gl_Position = vec4(k * p.w, p.z, p.w); }'].join(NL);
export const VEIL_FS = [HEAD, 'in vec3 vR; out vec4 o; uniform sampler2D uN; uniform vec2 uD; uniform vec4 uA, uM; uniform vec3 uRgb; // uD 幾格遠、第幾層；uA 秒、下多少、每秒往下、0；uM 這一層四種花紋繞一圈幾次',
  'float n1(float x, float y) { return texture(uN, vec2(x, y)).r; }',
  'void main() { float h = max(length(vR.xz), 1e-3), a = atan(vR.x, vR.z) / 6.2831853, y = -vR.y / h * uD.x / 27.0, w = n1(a * uM.x + 0.01 * uA.x, y * 0.09 + 0.31 * uD.y) - 0.5; a += (y * (0.32 + 0.3 * w) + w * 1.2) * 27.0 / uD.x / 6.2831853; // 斜度到處不同',
  '  float big = n1(a * uM.y + 0.01 * uA.x + 0.37 * uD.y, y * 0.13 + uA.z * 0.6 * uA.x), mid = n1(a * uM.z - 0.02 * uA.x + 0.19 * uD.y, y * 0.27 + uA.z * uA.x), brk = n1(a * uM.w + 0.4 * uD.y, y * 0.46 + uA.z * 0.8 * uA.x), k = smoothstep(0.36, 0.78, big * 0.68 + mid * 0.32) * smoothstep(0.3, 0.66, brk) * uA.y; k *= uD.y < 0.5 ? 0.8 : uD.y < 1.5 ? 0.66 : 0.48; o = vec4(uRgb * mix(0.98, 0.8, k) * k, k); }',
].join(NL);
export const VEILS = Object.freeze([[46, 0.05], [27, 0.1], [15, 0.15]].map(([d, fall]) => Object.freeze({ d, fall, turns: Object.freeze([0.13, 0.26, 0.83, 0.2].map(f => Math.max(1, Math.round(f * Math.PI * 2 * d / 27)))) })));
const VLAP = 600; // 秒；上面每種流速乘 600 都是整數，繞回來接得上

export function installVolcanoAsh({ gl, glState, WebGL = null }) {
  const K = kit(gl, glState, WebGL); let made = null, broken = null, last = { draws: 0, flakes: 0 };
  function prepare() {
    if (made || broken) return Boolean(made); const s = K.save();
    try { gl.activeTexture(gl.TEXTURE0 + 12); made = { flake: K.build(FLAKE_VS, FLAKE_FS), veil: K.build(VEIL_VS, VEIL_FS), noise: noiseOf(gl), vao: gl.createVertexArray() }; } catch (e) { broken = String(e?.message ?? e); }
    K.restore(s); return Boolean(made);
  }
  return {
    prepare, lost() { made = broken = null; }, diagnostics: () => ({ ...last, ready: Boolean(made), error: broken }),
    dispose() { if (made) { gl.deleteProgram(made.flake); gl.deleteProgram(made.veil); gl.deleteTexture(made.noise); gl.deleteVertexArray(made.vao); } made = null; },
    // 角色之後叫（傷害數字之前）。o：{ event, now, map, view, proj, height, level, performanceMode, night, wind: [x, z], lights: glassOf(map, 燈表) }。回畫了幾次
    frame(o) {
      last = { draws: 0, flakes: 0 }; const tier = tierOf(o?.level, o?.performanceMode), look = tier < 0 ? null : fallLook(o.event, o.now, o.map); if (!look || !(look.am > 0.01) || !prepare()) return 0;
      const T = ASH_TIERS[tier], s = K.save(), v = o.view, P = o.proj, eye = eyeOf(v), night = o.night ?? 0, dir = [-v[2], v[6], -v[10]], fog = fogOf(look.dark, night), wind = unit2(o.wind), on = Math.max(night, look.lamp), dk = 1 - (1 - look.dark) * (1 - night), vis = (sightOf(o.now, look.am) - 9) / 1.49; let draws = 0; const flat = clamp(1 - smooth(0.5, 0.8, -dir[1]));
      K.begin(made.vao, made.noise, null);
      if (T.veils && flat > 0) { // 低頭看地時不畫
        const p = made.veil, U = n => K.at(p, n); gl.useProgram(p); gl.uniform1i(U('uN'), 12); gl.uniformMatrix4fv(U('uP'), false, P); gl.uniformMatrix3fv(U('uR'), false, [v[0], v[4], v[8], v[1], v[5], v[9], v[2], v[6], v[10]]); gl.uniform3f(U('uRgb'), ...fog.map(tone));
        for (let i = 3 - T.veils; i < 3; i++) { const V = VEILS[i]; gl.uniform2f(U('uD'), V.d, i); gl.uniform4f(U('uA'), o.now / 1000 % VLAP, look.am * flat, V.fall, 0); gl.uniform4f(U('uM'), ...V.turns); gl.drawArrays(gl.TRIANGLE_STRIP, 0, 4); draws++; }
      }
      const lights = on > 0 ? (o.lights ?? []).map(l => [l, Math.hypot(l[0] - eye[0] - dir[0] * 16, l[2] - eye[2] - dir[2] * 16)]).filter(([, d]) => d < 60).sort((a, b) => a[1] - b[1]).slice(0, LAMPS) : [], L = new Float32Array(LAMPS * 4); lights.forEach(([l, d], i) => L.set([l[0], -l[1], l[2], on * (1 - smooth(45, 60, d))], i * 4)); // 只取看著的地方附近幾盞
      const far = -dir[1] > 0.25 ? clamp((eye[1] - (o.ground ?? 0) - 3) / -dir[1], 8, 90) : 18, big = far > 36 ? 3 : 1, n = [T.far, T.near, T.close].map((x, i) => (big > 1 && i ? 0 : Math.round(x * look.am))), p = made.flake, U = x => K.at(p, x), box = (ahead, size) => [0, 1, 2].map(i => eye[i] + dir[i] * ahead - (i === 1 ? size * 0.32 : 0)).concat(size); // 俯視拉遠時方框放大三倍，只留遠的那一群
      const halo = Math.min(T.halo, lights.length), count = halo + n[0] + n[1] + n[2]; gl.useProgram(p); gl.uniformMatrix4fv(U('uMV'), false, v); gl.uniformMatrix4fv(U('uP'), false, P); gl.uniform4fv(U('uB[0]'), [box(18 * big, 34 * big), box(7.5 * big, 14 * big), box(3 * big, 5 * big)].flat()); gl.uniform4fv(U('uL[0]'), L); gl.uniform4f(U('uW'), wind[0], wind[1], turns(o.now, 1 / LOOP), Math.min(1, look.am * 1.5)); gl.uniform4i(U('uN3'), n[0], n[1], n[2], halo); gl.uniform3f(U('uFog'), ...fog); gl.uniform3f(U('uDim'), mix(0.34, 0.66, smooth(0.15, 0.85, dk)), dk, 2 / P[5] / (o.height || 1688)); gl.uniform1f(U('uVis'), vis);
      gl.drawArrays(gl.TRIANGLES, 0, 6 * count); K.restore(s); last = { draws: draws + 1, flakes: count - halo, halo, tier }; return draws + 1;
    },
  };
}
