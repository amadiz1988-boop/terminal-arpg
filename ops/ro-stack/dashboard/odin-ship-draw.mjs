// G8L-211 飛空艇的畫圖部分（WebGL2）：船身、登船板、城外大地、遠處的城市、雲、蒸氣、塵土、影子。樣子照使用者看過的樣片（g211-ship-events/stage/gl.js），算法換成手機跑得動的：
// 雲和大地是水平的大面（不讀深度圖、不整面多畫一次）；雜訊是一張小表、一次取樣；船的影子圖只在太陽相對船身轉超過半度才重畫。
// 座標：x 東、y 北、z 往上（同 odin-ship-motion.mjs）；Legacy 的世界是 (x, -z, y)，轉換只在 worldView。
import { NL, kit } from './odin-gfx-weather-kit.mjs';
import { SEA_FLIGHTS, SEA_LANDINGS } from './odin-sea-deck-profile.mjs';
import { appendSeaStairs, SEA_FRAME } from './odin-sea-stairs-mesh.mjs';

export const ROOT = '/ro/client/ship/', PACK = `${ROOT}pack.86f0a3aa4d04efbb.json`; // 檔名由 g211-ship-events/tools/gamepack.py 印出來（測試核對私有素材清單）
const RAD = Math.PI / 180, SHADOW = 1024, UNIT = Object.freeze({ tex: 12, nr: 13, decal: 14, env: 15, noise: 11, shadow: 10, stack: 6 }), FLAT = Object.keys(UNIT).filter(k => k !== 'stack'); // stack 是疊圖：不能用海面長住的 7～9、12（odin-sea.mjs UNIT、CAUSTIC），畫完會被清掉
// ── 矩陣 ──
export const rot = (h, p, r) => { const [a, q, s] = [h * RAD, p * RAD, r * RAD], c = Math.cos, n = Math.sin, m = (A, B) => A.map(x => [0, 1, 2].map(j => x[0] * B[0][j] + x[1] * B[1][j] + x[2] * B[2][j])); return m(m([[c(a), -n(a), 0], [n(a), c(a), 0], [0, 0, 1]], [[c(q), 0, -n(q)], [0, 1, 0], [n(q), 0, c(q)]]), [[1, 0, 0], [0, c(s), -n(s)], [0, n(s), c(s)]]); }; // 船頭逆時針 h 度、抬 p 度、右傾 r 度；三列
export const mm = (A, B) => A.map(x => [0, 1, 2].map(j => x[0] * B[0][j] + x[1] * B[1][j] + x[2] * B[2][j])), tr = A => [0, 1, 2].map(i => A.map(r => r[i])), mul = (A, v) => A.map(r => r[0] * v[0] + r[1] * v[1] + r[2] * v[2]);
const flat3 = A => [0, 1, 2].flatMap(j => A.map(r => r[j]));
export const worldView = v => [[v[0], v[8], -v[4], v[12]], [v[1], v[9], -v[5], v[13]], [v[2], v[10], -v[6], v[14]]]; // Legacy 的 modelView → 東北上座標的三列
export const legacyView = V => [V[0][0], V[1][0], V[2][0], 0, -V[0][2], -V[1][2], -V[2][2], 0, V[0][1], V[1][1], V[2][1], 0, V[0][3], V[1][3], V[2][3], 1];
export const eyeOf = V => [0, 1, 2].map(i => -(V[0][i] * V[0][3] + V[1][i] * V[1][3] + V[2][i] * V[2][3]));
// 甲板上看外面：甲板座標 q ＝ C0 ＋ k·Rᵀ(p − at)。整個除以 k，畫出來一樣、矩陣還是純轉動
export function outside(V, { R, at, C0, k }) { const T = tr(R), A = mm(V.map(r => r.slice(0, 3)), T), c = V.map(r => (r[0] * C0[0] + r[1] * C0[1] + r[2] * C0[2] + r[3]) / k), s = mul(A, at); return A.map((r, i) => [...r, c[i] - s[i]]); }
export const project = (V, P, near, far) => { const a = (far + near) / (near - far), b = 2 * far * near / (near - far), out = []; for (let j = 0; j < 4; j++) { const [x, y, z] = [V[0][j], V[1][j], V[2][j]], w = j === 3 ? 1 : 0; out.push(P[0] * x + P[8] * z, P[5] * y + P[9] * z, a * z + b * w, -z); } return new Float32Array(out); };

// ── 著色器 ──
const HEAD = ['#version 300 es', 'precision highp float; precision highp int; precision highp sampler2D; precision highp sampler2DShadow; precision highp sampler2DArray;'].join(NL);
const LIT = `uniform vec3 eye, sun, sunC, skyC, lowC, rim, tint; uniform float expo, haze, T; uniform sampler2D noise;
float ss(float a, float b, float x) { float t = clamp((x - a) / (b - a), 0., 1.); return t * t * (3. - 2. * t); }
float fb(vec2 p) { return texture(noise, p / 8.).r; } // 六層雜訊的總和，8 格繞一圈
vec3 tone(vec3 o) { o = min(o, 4.) * expo; o = o * (1. + o * .06) / (1. + o * .30) * 1.12; return pow(max(o, 0.), vec3(1. / 2.2)); }
vec3 far(vec3 c, float d) { return mix(c, rim, 1. - exp(-d / haze)); }`;
const SHIP_VS = `${HEAD}
layout(location=0) in vec4 P; layout(location=1) in vec4 N; layout(location=2) in vec3 Tt; layout(location=3) in float K; layout(location=4) in vec4 B; layout(location=5) in vec2 A; layout(location=6) in vec2 D;
uniform mat4 VP; uniform mat3 R; uniform vec3 pos, scl; uniform float spin, still, T, res; uniform vec2 wind; out vec3 p, n, b, tt, bt, Q; out vec2 uv, dc; out float oc, kk;
void main() { vec3 q = P.xyz / res, m = N.xyz, t = Tt; float hand = sign(B.w); vec3 u = cross(m, t) * hand; int nd = int(P.w + .5); kk = K / 6. / scl.x; vec3 q0 = q;
  if (nd > 0 && nd < 10 && nd != 2 && nd != 3) { bool top = nd == 4 || nd == 5; vec3 c = nd == 1 ? vec3(0, 0, 28.1) : nd == 6 ? vec3(0, 0, 6.1) : vec3(nd == 4 ? -7.2 : 7.2, -3.05, 0.); float a = spin * (nd == 5 ? -1. : 1.), s = sin(a), k = cos(a); mat3 S = top ? mat3(k, s, 0, -s, k, 0, 0, 0, 1) : mat3(k, 0, s, 0, 1, 0, -s, 0, k); q = still > .5 ? c : S * (q - c) + c; m = S * m; t = S * t; u = S * u; } // 四個螺旋槳各繞自己的軸轉
  if (nd > 10) { vec3 c = nd == 11 ? vec3(11.8, 0, 43.6) : vec3(33.4, 3.3, 14.7305); float k = nd == 11 ? 1. : .36, x = (c.x - q0.x) / (8.2 * k), z = ((c.z - q0.z) / k - x * x) / 5.6, side = sign(N.y), h = nd == 11 ? 0. : 2.1, f1 = 8.5 * x + .5 * z - 6.5 * T - h, f2 = 15. * x + 1.7 * z - 10.3 * T; // 旗：波從旗桿往旗尾跑，旗向順著風
    float a1 = 1.15 * x, a2 = .26 * x, y = a1 * sin(f1) + a2 * sin(f2), ys = 1.15 * sin(f1) + a1 * 8.5 * cos(f1) + .26 * sin(f2) + a2 * 15. * cos(f2), yz = a1 * .5 * cos(f1) + a2 * 1.7 * cos(f2), sag = x * x * (1. + .25 * sin(T * .9 + h)); vec2 w = -normalize((transpose(R) * vec3(wind, 0.)).xy); float g = .16 * sin(T * .62 + h) + .07 * sin(T * 1.7), e = atan(w.y, w.x) + g; mat3 S = mat3(cos(e), sin(e), 0, -sin(e), cos(e), 0, 0, 0, 1);
    vec3 du = vec3(-8.2, ys, -2. * x), dv = vec3(0., yz, -5.6); q = S * (vec3(-8.2 * x, y + side * .02, -5.6 * z - sag) * k) + c; m = normalize(cross(du, dv)); m = S * (m * sign(m.y * side)); t = S * normalize(du) * sign(-Tt.x); u = S * normalize(dv); }
  Q = q; p = R * (q * scl) + pos; n = R * m; b = R * B.xyz; tt = R * t; bt = R * u; uv = A; dc = D / 32000.; oc = N.w; gl_Position = VP * vec4(p, 1.); }`;
const SHADE = `uniform mat4 SM; uniform sampler2DShadow shadow; float shade(vec3 p) { vec3 c = (SM * vec4(p, 1.)).xyz * .5 + .5; if (any(lessThan(c.xy, vec2(0))) || any(greaterThan(c.xy, vec2(1)))) return 1.; float e = .75 / ${SHADOW}.; c.z -= .003; return .25 * (texture(shadow, c + vec3(-e, -e, 0)) + texture(shadow, c + vec3(e, -e, 0)) + texture(shadow, c + vec3(-e, e, 0)) + texture(shadow, c + vec3(e, e, 0))); }`;
const SHIP_FS = `${HEAD}
${LIT} ${SHADE}
in vec3 p, n, b, tt, bt, Q; in vec2 uv, dc; in float oc, kk; uniform sampler2D tex, nr, decal, env; uniform sampler2DArray stack; uniform float sunAz, night, roof, open; uniform vec4 seen, cut; out vec4 o; // cut：甲板上看自己的船時的水面，底下的不畫（海已經先畫好了）
// 俯視時不擋主角：高過 roof 的（甲板上的氣囊）整片收掉，鏡頭和主角之間的一圈打網點（同原廠遮蔽物淡化）；比主角腳邊還低的（甲板地面）擋不到人，不淡，不然會透出底下的海。鏡頭放平時氣囊留著，只有擋在鏡頭和主角之間的那一小圈打網點。seen＝主角在哪、收幾成（負的＝不收）
bool aside() { vec3 r = seen.xyz - eye, e = p - eye; float t = dot(e, r) / dot(r, r), k = max(ss(roof - 1., roof + 1., Q.z) * seen.w, .8 * ss(mix(4., 9., seen.w), mix(2.5, 6., seen.w), length(e - r * t)) * step(t, .93) * step(seen.z - .9, p.z)); return k > fract(52.9829189 * fract(dot(floor(gl_FragCoord.xy), vec2(.06711056, .00583715)))); }
vec3 mirror(vec3 d, float lod) { return textureLod(env, vec2(.595 - (atan(d.y, d.x) - sunAz) / 6.2831853, 1. - asin(clamp(d.z, 0., 1.)) / 1.5707963), lod).rgb; }
void main() { vec4 t = texture(tex, uv); if (t.a < .45 || dot(cut, vec4(p, 1.)) < 0. || (seen.w >= 0. && aside())) discard; vec3 v = normalize(eye - p), g = normalize(cross(dFdx(p), dFdy(p))), N = normalize(n); if (dot(N, g) < 0.) g = -g; if (dot(g, v) < 0.) N = -N; float sh = shade(p + N * .05);
  float fat = max(length(dFdx(uv)), length(dFdy(uv))) * 2048., near = ss(1., .3, fat); if (near > 0.) t.rgb = clamp(t.rgb + (t.rgb - textureLod(tex, uv, 1.5).rgb) * (.8 * near + .5 * ss(.3, .1, fat)), 0., 1.); // 貼近看（一個螢幕點不到一個貼圖點）：邊緣加銳；下面的木紋換成細四倍的，不然像往外拉長
  vec3 al = pow(t.rgb, vec3(2.2)); vec4 m = texture(nr, uv); float rough = m.b; int cls = int(m.a * 3. + .5); bool cloth = cls == 3; float tile = cloth ? 2.2 : 3.2; vec2 dq = uv * 2048. / kk / tile; vec4 d = texture(stack, vec3(dq, float(cls))); if (near > 0.) d = mix(d, textureGrad(stack, vec3(dq * 4., float(cls)), dFdx(dq) * 4., dFdy(dq) * 4.), near); vec2 nx = (m.rg - .5) * 2. + (d.rg - .5) * .85; float dcv = (d.b - .502) * 2., metal = cls == 0 ? .75 : 0., oo = max(oc, open), streak = fb(vec2(Q.x * 2.4 + Q.y * 2.4, Q.z * .16)), blot = fb(vec2(Q.x * .35 + 9., Q.z * .35 + Q.y * .35));
  al *= 1. + dcv * .5; rough = clamp(rough + (d.a - .502) * 1.2, .12, 1.);
  if (dc.x >= -.001) { vec4 q = texture(decal, dc); float wear = ss(.62, .84, blot * .6 + streak * .5 + dcv * .9 + .12) * .34, da = q.a * (1. - wear), lum = dot(al, vec3(.3, .59, .11)) / .28; vec3 dd = pow(q.rgb, vec3(2.2)) * min(.62 + .38 * lum, 1.25) * (1. + dcv * .4) * .92; al = mix(al, dd, da); rough = mix(rough, rough * .5 + .25, da); if (cls == 0) metal *= 1. - da; }
  al *= 1. - (cloth ? .3 : .22) * ss(.42, .68, streak) * ss(38., 14., Q.z); al *= 1. - .18 * ss(.4, .7, blot);
  N = normalize(N + normalize(tt) * nx.x + normalize(bt) * nx.y); float vN = max(dot(N, v), .03), nl = dot(N, sun), up = ((N.z * .6 + normalize(b + 1e-5).z * .4) + 1.) / 2.; oo *= 1. - min(length(nx) * .25, .3);
  vec3 h = normalize(sun + v); float nh = max(dot(N, h), 0.), a2 = pow(max(rough, .08), 4.), G2 = a2 / (3.14159 * pow(nh * nh * (a2 - 1.) + 1., 2.)), np = max(nl, 0.), kg = (rough + 1.) * (rough + 1.) / 8., G = 1. / ((np * (1. - kg) + kg) * (vN * (1. - kg) + kg) * 4.), Fr = pow(1. - max(dot(v, h), 0.), 5.); vec3 rr = 2. * vN * N - v; vec3 rs = pow(mirror(normalize(vec3(rr.xy, max(rr.z, 0.))), rough * 4.), vec3(2.2)) * 1.35 * skyC / vec3(.50, .60, .74); float below = ss(.05, -.25, rr.z), ab = 1. - rough, e0 = min(ab * ab, exp2(-9.28 * vN)) * ab + (.0425 - .0275 * rough), ea = -1.04 * e0 - .572 * rough + 1.04, eb = 1.04 * e0 + .022 * rough - .04;
  vec3 f0 = .04 * (1. - metal) + al * metal, amb = mix(lowC, skyC, up), df = al * (1. - metal * .85), c = df * amb * oo * (1. + al * (1. - oo) * .8) * 1.05 + sunC * sh * (df * np + (f0 + (1. - f0) * Fr) * G2 * G * np); if (cloth) c += sunC * df * .9 * (.55 * max(-nl, 0.) + .12) * (.35 + .65 * sh);
  c += mix(mix(rs, lowC, below), amb, rough) * (f0 * max(ea, 0.) + max(eb, 0.)) * min(oo * 1.1, 1.); o = vec4(far(tone(c), length(eye - p)), 1.); }`;
// 登艇塔與登船板：原貼圖，一層一張
const PROP_VS = `${HEAD}
layout(location=0) in vec4 P; layout(location=1) in vec3 N; layout(location=2) in vec2 U; uniform mat4 VP; uniform float unit; uniform vec3 off; uniform int one; out vec3 p, n, uv; void main() { p = P.xyz / unit + off; n = N; uv = vec3(U / 1024., one < 0 ? P.w : float(one)); gl_Position = VP * vec4(p, 1.); }`;
const PROP_FS = `${HEAD}
${LIT} ${SHADE}
in vec3 p, n, uv; uniform sampler2DArray stack; uniform float clipY; out vec4 o; void main() { if (p.y > clipY) discard; vec4 t = texture(stack, uv); if (t.a < .45) discard; vec3 N = normalize(n), v = eye - p; if (dot(N, v) < 0.) N = -N; vec3 al = pow(t.rgb, vec3(2.2)); o = vec4(far(tone(al * (skyC * (.75 + .25 * N.z) + sunC * max(dot(N, sun), 0.) * shade(p + N * .05) * .85)), length(v)), 1.); }`;
const DARK_FS = `${HEAD}
void main() {}`;
// 遠處的城市：俯視圖＋牆面圖，光已經烤在裡面，只乘時段色；edge＝地圖寬、高；0＝漂在空中的島（沒有大地接邊）
const CITY_VS = `${HEAD}
layout(location=0) in vec3 P; layout(location=1) in vec2 U; uniform mat4 VP; out vec3 p; out vec2 uv; void main() { p = P / 32.; uv = U; gl_Position = VP * vec4(p, 1.); }`;
const CITY_FS = `${HEAD}
${LIT}
in vec3 p; in vec2 uv; uniform sampler2D tex; uniform float wall; uniform vec2 edge; out vec4 o; void main() { vec4 t = texture(tex, uv); if (t.a < .5) discard; if (edge.x > .5) { float e = min(min(p.x, edge.x - p.x), min(p.y, edge.y - p.y)); if (wall < .5 ? e + (fb(p.xy / 14.) - .45) * 40. < 26. : e < 6.) discard; } vec3 c = t.rgb * tint * (1. - .3 * ss(.42, .6, fb(p.xy / 70. + vec2(T * .02, 0.)))); o = vec4(far(c, length(p - eye)), 1.); }`;
// 水平的大面。kind 0 大地、1 雲、2 塵土
const PLANE_VS = `${HEAD}
uniform mat4 VP; uniform vec4 rect; uniform float z; out vec3 p; void main() { p = vec3(rect.xy + (vec2(gl_VertexID & 1, gl_VertexID >> 1) * 2. - 1.) * rect.zw, z); gl_Position = VP * vec4(p, 1.); }`;
const PLANE_FS = `${HEAD}
${LIT}
in vec3 p; uniform sampler2D tex, decal; uniform int kind; uniform vec4 box; uniform vec3 ship; uniform vec2 drift; uniform float amt, lo, seed, push; uniform vec3 home; out vec4 o; // home：城的貼圖邊長、地圖寬、高（格）
void main() { vec2 X = p.xy; float d = length(p - eye);
  if (kind == 0) { vec2 q = (X - box.xy) / box.z; vec4 l = texture(tex, vec2(q.x, 1. - q.y)); float has = l.a * step(0., min(min(q.x, q.y), min(1. - q.x, 1. - q.y))), fine = fb(X * .9) - .47; vec3 c = l.rgb / max(l.a, .02) * (1. + (fb(X / 260.) - .45) * .35 + fine * .30 * exp(-d / 500.));
    if (home.x > 0.) { float ed = min(min(X.x, home.y - X.x), min(X.y, home.z - X.y)); vec2 u = vec2(X.x / home.x, 1. - X.y / home.x); c = mix(c, textureGrad(decal, u, dFdx(X) / home.x * vec2(1, -1), dFdy(X) / home.x * vec2(1, -1)).rgb, ss(4., 34., ed + (fb(X / 14.) - .45) * 40.)); }
    c *= 1. - .3 * ss(.42, .6, fb(X / 70. + vec2(T * .02, 0.))); vec4 n = texture(noise, (X / 120.) / 8.); vec3 cl = vec3(.90, .92, .94) * clamp(.86 + (n.g - .5) * .55, .7, 1.05); o = vec4(far(mix(cl, c, smoothstep(.25, .75, has + (n.r - .47) * .9)) * tint, d), 1.); return; }
  if (kind == 1) { vec2 Y = (X + drift) / 95. + seed; vec4 a = texture(noise, Y / 8.), b2 = texture(noise, (mat2(.8, .6, -.6, .8) * Y * 2.7 + 3.1) / 8.); float n = a.r * .86 + b2.r * .14, ph = 1. - push * .85 * exp(-pow(length(X - ship.xy) / 34., 2.)) * exp(-pow((ship.z + 10. - p.z) / 34., 2.)), k = ss(lo, lo + .19, n + .02) * .92 * ph * exp(-d / 1600.) * amt * (push > 0. ? exp(-dot(X - ship.xy, X - ship.xy) / 48400.) : 1.), li = clamp(.77 + (a.g - .5) * .775 + (b2.g - .5) * .3, .52, 1.05); k *= ss(0., 26., d);
    vec3 c = (vec3(.98, .977, .969) * li + vec3(.043, .075, .12) * (1. - li)) * tint; o = vec4(far(c, d) * k, k); return; }
  vec2 q = X - ship.xy; float r = length(q), k = ss(lo, lo + .3, fb((X - q / (r + 9.) * T * 9.) / 11.)) * exp(-pow((r - 44.) / 34., 2.)) * amt * ss(3., 26., d); o = vec4(vec3(.76, .69, .60) * tint * k, k); }`;
// 面向鏡頭的小片：蒸氣、船燈的光暈。rows：中心＋半徑、顏色＋濃度
const PUFF_VS = `${HEAD}
uniform mat4 VP; uniform vec4 rows[16]; uniform vec3 rx, ry; out vec2 q; flat out int id; void main() { id = gl_InstanceID; q = vec2(gl_VertexID & 1, gl_VertexID >> 1) * 2. - 1.; vec4 r = rows[id]; gl_Position = VP * vec4(r.xyz + (rx * q.x + ry * q.y) * abs(r.w), 1.); }`;
const PUFF_FS = `${HEAD}
${LIT}
in vec2 q; flat in int id; uniform float amt, glow; uniform vec3 lampC; out vec4 o; void main() { float r = dot(q, q); if (r > 1.) discard; if (glow > .5) { float a = exp(-r * 18.) * 1.1 + .16 * pow(1. - r, 3.); o = vec4(lampC * a * amt, 0.); return; } float a = exp(-r * 4.) * (1. - r) * ss(.12, .75, fb(q * 1.6 + vec2(float(id) * 1.7, -T * .7))) * .95 * amt; o = vec4(vec3(.93, .94, .955) * tint * a, a); }`;
// 整面：雲裡的白（兩團，每團全白不到兩秒）、甲板前的薄霧
const VEIL_VS = `${HEAD}
out vec2 q; void main() { q = vec2(gl_VertexID == 1 ? 3. : -1., gl_VertexID == 2 ? 3. : -1.); gl_Position = vec4(q, 0., 1.); }`;
const VEIL_FS = `${HEAD}
${LIT}
in vec2 q; uniform float amt, asp; out vec4 o; void main() { float k = clamp(amt * 1.15 - .1 + (fb(vec2(q.x, q.y * asp) * 1.1 + vec2(T * .5, -T * .22)) - .45) * .7 * amt, 0., .97); o = vec4(vec3(.925, .937, .953) * tint * k, k); }`;
// 船影：照地面高低鋪一張網，不必知道深度
const BLOT_VS = `${HEAD}
layout(location=0) in vec3 P; uniform mat4 VP; out vec2 q; uniform vec4 at; uniform vec2 dir; void main() { vec2 d = P.xy - at.xy; q = vec2(dot(d, dir), dot(d, vec2(-dir.y, dir.x))) / at.zw; gl_Position = VP * vec4(P, 1.); gl_Position.z -= .0006 * gl_Position.w; }`;
const BLOT_FS = `${HEAD}
in vec2 q; uniform float amt; out vec4 o; void main() { o = vec4(0., 0., 0., amt * (1. - smoothstep(.78, 1.12, length(q)))); }`;

export const rails = (() => { // 登船口的欄杆：三根柱、三條橫桿；站在樓梯最上一階（高 3），收起時整片往下藏進那一階
  const box = (a, b, t) => { const d = b.map((v, i) => v - a[i]), L = Math.hypot(...d), f = d.map(v => v / L), s = Math.abs(f[2]) > 0.9 ? [0, -1, 0] : [f[1], -f[0], 0], u = [s[1] * f[2] - s[2] * f[1], s[2] * f[0] - s[0] * f[2], s[0] * f[1] - s[1] * f[0]], at = (e, i, j) => e.map((v, k) => v + (s[k] * i + u[k] * j) * t / 2), O = []; for (const [i, j, i2, j2, n] of [[-1, -1, 1, -1, u.map(v => -v)], [1, -1, 1, 1, s], [1, 1, -1, 1, u], [-1, 1, -1, -1, s.map(v => -v)]]) { const q = [at(a, i, j), at(a, i2, j2), at(b, i, j), at(b, i2, j2)]; for (const [k, x, y] of [[0, 0, 0], [1, 0.06, 0], [2, 0, L / 4], [2, 0, L / 4], [1, 0.06, 0], [3, 0.06, L / 4]]) O.push([q[k], n, [y + 0.1, x + 0.355]]); } return O; };
  return y => [...[242.16, 244, 245.84].flatMap(x => box([x, y, 2.95], [x, y, 4.5], 0.24)), ...[0.55, 1.05, 1.5].flatMap(h => box([242.05, y, 3 + h], [245.95, y, 3 + h], h > 1.2 ? 0.22 : 0.14))];
})();
export function packRails() { const V = [...rails(36.3), ...rails(66.7)], b = new ArrayBuffer(V.length * 16), v = new DataView(b); V.forEach(([p, n, u], i) => { const o = i * 16; p.forEach((x, k) => v.setInt16(o + k * 2, Math.round(x * 64), true)); n.forEach((x, k) => v.setInt8(o + 8 + k, Math.round(x * 127))); u.forEach((x, k) => v.setInt16(o + 12 + k * 2, Math.round(x * 1024), true)); }); return { data: b, count: V.length }; }

// 這版海船的階台立板底緣取到透明留白。載入時只移動底邊 U，保留甲板、欄杆與繩索的透明度。
export function sealSeaRiser(data, geo) {
  if (geo.file !== 'sea.707a1f9335e4c4c9.bin.gz' || geo.stride !== 28) return;
  const view = new DataView(data);
  for (let p = 0; p < geo.at; p += geo.stride) {
    if (view.getInt16(p, true) !== -2535 || view.getInt16(p + 4, true) !== 2055) continue;
    const u = view.getUint16(p + 20, true);
    // 2048 圖集第 808 欄透明，第 818 欄在實心木紋內，避開縮圖濾波的邊界。
    if (u === 25864 || u === 25875) view.setUint16(p + 20, 818 * 32, true);
  }
}

const gunzip = async r => { if (!r.ok) throw new Error(`${r.url} ${r.status}`); return new Response(r.body.pipeThrough(new DecompressionStream('gzip'))).arrayBuffer(); };
const LAYOUT = { ship: [28, [[4, 'SHORT', false, 0], [4, 'BYTE', true, 8], [3, 'BYTE', true, 12], [1, 'UNSIGNED_BYTE', false, 15], [4, 'BYTE', true, 16], [2, 'UNSIGNED_SHORT', true, 20], [2, 'SHORT', false, 24]]], prop: [16, [[4, 'SHORT', false, 0], [3, 'BYTE', true, 8], [2, 'SHORT', false, 12]]], city: [12, [[3, 'SHORT', false, 0], [2, 'UNSIGNED_SHORT', true, 8]]] };
// 白天的光（樣片定案）；夜裡乘上遊戲這一刻的時段色
const DAY = Object.freeze({ sun: [2.55, 2.25, 1.8], sky: [0.50, 0.60, 0.74], low: [0.26, 0.25, 0.22], expo: 0.82 });
export const lightOf = tod => ({ sunC: DAY.sun.map((c, i) => c * tod.sun[i] * tod.tint[i] * (1 - 0.72 * tod.night)), skyC: DAY.sky.map((c, i) => c * tod.sky[i] * tod.tint[i] * (1 - 0.35 * tod.night)), lowC: DAY.low.map((c, i) => c * tod.sky[i] * tod.tint[i] * (1 - 0.35 * tod.night)), tint: tod.tint.map((c, i) => c * (0.5 * (tod.sun[i] + tod.sky[i]))), expo: DAY.expo, night: tod.night });

export function createShipDraw({ gl, glState, WebGL, fetch = (...a) => globalThis.fetch(...a) }) {
  const K = kit(gl, glState, WebGL), astc = Boolean(gl.getExtension('WEBGL_compressed_texture_astc')) && gl.getParameter(gl.MAX_TEXTURE_SIZE) >= 2048, get = f => fetch(ROOT + f), P = {}; let pack = null, noise = null, smap = null, lost = false, draws = 0, base = {}, cur = null, blot = null;
  const prog = (n, v, f) => P[n] ??= K.build(v, f), set = o => { for (const [k, v] of Object.entries(o)) { const u = K.at(cur, k); if (u === null || v == null) continue; if (typeof v === 'number') (['kind', 'one'].includes(k) ? gl.uniform1i(u, v) : gl.uniform1f(u, v)); else if (k === 'R') gl.uniformMatrix3fv(u, false, v); else if (v.length === 16) gl.uniformMatrix4fv(u, false, v); else gl[`uniform${v.length}fv`](u, v); } };
  const use = (n, v, f, ...more) => { cur = prog(n, v, f); gl.useProgram(cur); for (const [k, u] of Object.entries(UNIT)) { const l = K.at(cur, k); if (l !== null) gl.uniform1i(l, u); } set(base); for (const o of more) set(o); };
  const bind = (k, t) => { gl.activeTexture(gl.TEXTURE0 + UNIT[k]); gl.bindTexture(k === 'stack' ? gl.TEXTURE_2D_ARRAY : gl.TEXTURE_2D, t); };
  const go = (n, count = 1, mode = gl.TRIANGLES) => { gl.drawArrays(mode, 0, n); draws += count; };
  // ── 載入：幾何與貼圖一起到；手機拿壓縮的（含縮圖），電腦解 webp ──
  async function texture(d, repeat = false, s = repeat) {
    const data = astc ? await gunzip(await get(d.astc)) : await Promise.all([d.webp].flat().map(async f => createImageBitmap(await (await get(f)).blob(), { premultiplyAlpha: 'none', colorSpaceConversion: 'none' }))), many = d.n > 1, G = many ? gl.TEXTURE_2D_ARRAY : gl.TEXTURE_2D, t = gl.createTexture(), levels = astc ? d.levels : Math.floor(Math.log2(Math.max(d.w, d.h))) + 1, was = [glState.unit, glState.tex2d.get(glState.unit) ?? null]; if (lost) return null;
    if (many) gl.activeTexture(gl.TEXTURE0 + UNIT.stack); gl.bindTexture(G, t);
    const form = astc ? { 6: 0x93b4, 8: 0x93b7 }[d.block] : gl.RGBA8; if (many) gl.texStorage3D(G, levels, form, d.w, d.h, d.n); else gl.texStorage2D(G, levels, form, d.w, d.h);
    if (astc) { const all = new Uint8Array(data); let at = 0; for (let l = 0; l < levels; l++) { const w = Math.max(1, d.w >> l), h = Math.max(1, d.h >> l), size = Math.ceil(w / d.block) * Math.ceil(h / d.block) * 16 * d.n, part = all.subarray(at, at + size); at += size; if (many) gl.compressedTexSubImage3D(G, l, 0, 0, 0, w, h, d.n, form, part); else gl.compressedTexSubImage2D(G, l, 0, 0, w, h, form, part); } }
    else { gl.pixelStorei(gl.UNPACK_PREMULTIPLY_ALPHA_WEBGL, false); let z = 0; for (const im of data) { const k = im.height / d.h; if (many) gl.texSubImage3D(G, 0, 0, 0, z, d.w, d.h, k, gl.RGBA, gl.UNSIGNED_BYTE, im); else gl.texSubImage2D(G, 0, 0, 0, gl.RGBA, gl.UNSIGNED_BYTE, im); z += k; im.close(); } gl.generateMipmap(G); }
    for (const [k, v] of [[gl.TEXTURE_MIN_FILTER, gl.LINEAR_MIPMAP_LINEAR], [gl.TEXTURE_MAG_FILTER, gl.LINEAR], [gl.TEXTURE_WRAP_S, s ? gl.REPEAT : gl.CLAMP_TO_EDGE], [gl.TEXTURE_WRAP_T, repeat ? gl.REPEAT : gl.CLAMP_TO_EDGE]]) gl.texParameteri(G, k, v);
    if (many) { gl.bindTexture(G, null); gl.activeTexture(was[0]); } else gl.bindTexture(gl.TEXTURE_2D, was[1]); return t;
  }
  function buffers(data, at, kind, d) {
    const [stride, list] = LAYOUT[kind], vao = gl.createVertexArray(), was = { vao: glState.vao ?? null, buffer: glState.buffer }, vb = gl.createBuffer(); gl.bindVertexArray(vao); gl.bindBuffer(gl.ARRAY_BUFFER, vb); gl.bufferData(gl.ARRAY_BUFFER, new Uint8Array(data, 0, at), gl.STATIC_DRAW);
    list.forEach(([n, type, norm, o], i) => { gl.enableVertexAttribArray(i); gl.vertexAttribPointer(i, n, gl[type], norm, stride, o); }); let ib = null; if (d) { ib = gl.createBuffer(); gl.bindBuffer(gl.ELEMENT_ARRAY_BUFFER, ib); gl.bufferData(gl.ELEMENT_ARRAY_BUFFER, new Uint8Array(data, at), gl.STATIC_DRAW); }
    gl.bindVertexArray(was.vao); gl.bindBuffer(gl.ARRAY_BUFFER, was.buffer); return { vao, vb, ib, count: d?.count, groups: d?.groups, type: d?.wide ? gl.UNSIGNED_INT : gl.UNSIGNED_SHORT, size: d?.wide ? 4 : 2 };
  }
  const mesh = async (d, kind) => {
    const data = await gunzip(await get(d.file));
    sealSeaRiser(data, d);
    return buffers(data, d.at, kind, d);
  };
  const elements = (m, k = 0) => { let at = 0; for (let i = 0; i < k; i++) at += m.groups[i]; gl.drawElements(gl.TRIANGLES, m.groups[k], m.type, at * m.size); draws++; };
  async function seaMesh(geo) {
    const data = await gunzip(await get(geo.file));
    sealSeaRiser(data, geo);
    const patched = appendSeaStairs(data, geo, SEA_FLIGHTS, SEA_LANDINGS);
    return buffers(patched.data, patched.geo.at, 'ship', patched.geo);
  }
  const index = () => (pack ??= get(PACK.slice(ROOT.length)).then(r => { if (!r.ok) throw new Error(`ship pack ${r.status}`); return r.json(); }).catch(e => { pack = null; throw e; }));
  const things = new Map(); // 名字 → { state: 'load'｜'ok'｜'bad', ...}；載壞的 10 秒後可以再試
  function want(name, make) { const o = things.get(name); if (o && (o.state !== 'bad' || performance.now() < o.again)) return o.state === 'ok' ? o : null; const t = { state: 'load' }; things.set(name, t); index().then(make).then(v => { if (things.get(name) !== t || lost) return free(v); Object.assign(t, v, { state: 'ok' }); }, e => { console.warn('Ship art', name, e?.message); t.state = 'bad'; t.again = performance.now() + 10e3; }); return null; }
  const free = v => { for (const x of Object.values(v ?? {})) if (x instanceof WebGLTexture) gl.deleteTexture(x); else if (x?.vao) { gl.deleteVertexArray(x.vao); gl.deleteBuffer(x.vb); if (x.ib) gl.deleteBuffer(x.ib); } };
  const drop = name => { const t = things.get(name); if (t) { things.delete(name); free(t); } };
  const all = async o => Object.fromEntries(await Promise.all(Object.entries(o).map(async ([k, v]) => [k, await v])));
  const assets = {
    air: () => want('air', p => all({ geo: mesh(p.air.geo, 'ship'), c: texture(p.air.c), nr: texture(p.air.nr), decal: texture(p.air.d), detail: texture(p.air.detail, true), env: texture(p.sky, false, true) })),
    sea: () => want('sea', p => all({ geo: seaMesh(p.sea.geo), c: texture(p.sea.c), nr: texture(p.sea.nr), decal: texture(p.sea.d), detail: texture(p.air.detail, true), env: texture(p.sky, false, true) })),
    port: map => { for (const n of [...things.keys()]) if (n.startsWith('port:') && n !== `port:${map}`) drop(n); return want(`port:${map}`, p => all({ geo: mesh(p.port[map].geo, 'prop'), tex: texture(p.port[map].tex, true) })); }, // 海船看出去的港口：地面和房子，原貼圖
    plates: () => want('plates', p => { const r = packRails(); return all({ geo: mesh(p.plates.geo, 'prop'), tex: texture(p.plates.tex, true), rail: Promise.resolve({ ...buffers(r.data, r.data.byteLength, 'prop'), count: r.count }) }); }),
    city: map => want(`city:${map}`, async p => { const c = p[map]; if (!c) return { none: true }; const v = await all({ geo: mesh(c.geo, 'city'), top: texture(c.top), wall: texture(c.wall), tower: c.tower && mesh(c.tower.geo, 'prop'), towerTex: c.tower && texture(c.tower.tex, true) }); return { ...v, size: c.size, map: c.map, floating: c.floating === true }; }),
    land: map => { for (const n of [...things.keys()]) if (/^(city|land):/.test(n) && !n.endsWith(`:${map}`)) drop(n); return want(`land:${map}`, async p => { const l = p.land.find(q => q.maps[map]); return l ? { tex: await texture(l.tex), box: l.box, at: l.maps[map] } : { none: true }; }); }, // 續飛下一站：上一座城的貼圖先還掉
  };
  // 雜訊表與影子圖：第一次畫才做
  function table() {
    if (noise) return noise; const was = [glState.unit, glState.tex2d.get(glState.unit) ?? null], n = 256, R = new Float32Array(n * n), h = (x, y, s) => { let k = Math.imul(x, 374761393) ^ Math.imul(y, 668265263) ^ Math.imul(s, 1274126177); k = Math.imul(k ^ (k >>> 13), 1274126177); return ((k ^ (k >>> 16)) >>> 0) / 4294967296; };
    for (let o = 0, f = 8, a = 0.5; o < 5; o++, f *= 2, a /= 2) { const G = new Float32Array(f * f); for (let k = 0; k < f * f; k++) G[k] = h(k % f, Math.floor(k / f), o); for (let y = 0; y < n; y++) { const Y = y * f / n, j = Math.floor(Y), b = Y - j, v = b * b * (3 - 2 * b), r0 = j * f, r1 = ((j + 1) % f) * f; for (let x = 0; x < n; x++) { const X = x * f / n, i = Math.floor(X), c = X - i, u = c * c * (3 - 2 * c), i1 = (i + 1) % f, p = G[r0 + i] + (G[r0 + i1] - G[r0 + i]) * u, q = G[r1 + i] + (G[r1 + i1] - G[r1 + i]) * u; R[y * n + x] += a * (p + (q - p) * v); } } }
    const out = new Uint8Array(n * n * 2); for (let y = 0; y < n; y++) for (let x = 0; x < n; x++) { const k = y * n + x; out[k * 2] = R[k] * 255; out[k * 2 + 1] = Math.min(255, Math.max(0, (0.5 + 2 * (R[k] - R[((y + 5) % n) * n + (x + 5) % n])) * 255)); } // G：和旁邊一點比，當成受光
    noise = gl.createTexture(); gl.bindTexture(gl.TEXTURE_2D, noise); gl.texStorage2D(gl.TEXTURE_2D, 9, gl.RG8, n, n); gl.pixelStorei(gl.UNPACK_ALIGNMENT, 1); gl.texSubImage2D(gl.TEXTURE_2D, 0, 0, 0, n, n, gl.RG, gl.UNSIGNED_BYTE, out); gl.pixelStorei(gl.UNPACK_ALIGNMENT, 4); gl.generateMipmap(gl.TEXTURE_2D);
    for (const [k, v] of [[gl.TEXTURE_MIN_FILTER, gl.LINEAR_MIPMAP_LINEAR], [gl.TEXTURE_MAG_FILTER, gl.LINEAR], [gl.TEXTURE_WRAP_S, gl.REPEAT], [gl.TEXTURE_WRAP_T, gl.REPEAT]]) gl.texParameteri(gl.TEXTURE_2D, k, v); gl.bindTexture(gl.TEXTURE_2D, was[1]); return noise;
  }
  function shadowMap() { if (smap) return smap; const t = gl.createTexture(), f = gl.createFramebuffer(), was = glState.fb; bind('shadow', t); gl.texStorage2D(gl.TEXTURE_2D, 1, gl.DEPTH_COMPONENT24, SHADOW, SHADOW); for (const [k, v] of [[gl.TEXTURE_MIN_FILTER, gl.LINEAR], [gl.TEXTURE_MAG_FILTER, gl.LINEAR], [gl.TEXTURE_WRAP_S, gl.CLAMP_TO_EDGE], [gl.TEXTURE_WRAP_T, gl.CLAMP_TO_EDGE], [gl.TEXTURE_COMPARE_MODE, gl.COMPARE_REF_TO_TEXTURE]]) gl.texParameteri(gl.TEXTURE_2D, k, v); gl.bindFramebuffer(gl.FRAMEBUFFER, f); gl.framebufferTexture2D(gl.FRAMEBUFFER, gl.DEPTH_ATTACHMENT, gl.TEXTURE_2D, t, 0); gl.bindFramebuffer(gl.FRAMEBUFFER, was); return smap = { t, f, key: '' }; }
  // 畫之前記下、畫完還原（全部讀 glState，不問顯示卡）
  let kept = null;
  const begin = env => { base = env; draws = 0; kept = { ...K.save(), unit: glState.unit, fb: glState.fb, view: [...glState.viewport], tex: FLAT.map(k => glState.tex2d.get(gl.TEXTURE0 + UNIT[k]) ?? null) }; bind('noise', table()); gl.disable(gl.CULL_FACE); return kept; };
  const end = () => { const s = kept; FLAT.forEach((k, i) => bind(k, s.tex[i])); bind('stack', null); gl.activeTexture(s.unit); gl.bindVertexArray(s.vao); gl.blendFuncSeparate(...s.func); gl.useProgram(s.program); gl.depthMask(s.mask); for (const [c, on] of s.caps) (on ? gl.enable(c) : gl.disable(c)); kept = null; return draws; };
  const solid = () => { gl.disable(gl.BLEND); gl.enable(gl.DEPTH_TEST); gl.depthMask(true); }, clear = () => { gl.enable(gl.BLEND); gl.blendFuncSeparate(gl.ONE, gl.ONE_MINUS_SRC_ALPHA, gl.ZERO, gl.ONE); gl.depthMask(false); };
  const hull = (a, plank) => { bind('tex', a.c); gl.bindVertexArray(a.geo.vao); elements(a.geo); if (plank) elements(a.geo, 1); }; // 海船的登船板自成一段，開船就不畫
  // 影子圖：太陽相對船身轉超過半度、登船板動了才重畫
  function castShadow(a, boat, sun, focus, radius, plates, plank) {
    const m = shadowMap(), key = [...sun.map(v => Math.round(v * 115)), ...focus.map(v => Math.round(v * 4)), radius, plates ? Math.round((plates.gang ?? 0) * 40) : '', plank].join(); const n = Math.hypot(sun[0], sun[1]) || 1, r = [sun[1] / n, -sun[0] / n, 0], u = [r[1] * sun[2], -r[0] * sun[2], r[0] * sun[1] - r[1] * sun[0]], A = [r.map(v => v / radius), u.map(v => v / radius), sun.map(v => -v / 200)], t = A.map(q => -(q[0] * focus[0] + q[1] * focus[1] + q[2] * focus[2]));
    if (m.key !== key || !m.SM) { m.key = key; m.SM = new Float32Array([...[0, 1, 2].flatMap(j => [...A.map(q => q[j]), 0]), ...t, 1]); bind('shadow', null); gl.bindFramebuffer(gl.FRAMEBUFFER, m.f); gl.viewport(0, 0, SHADOW, SHADOW); solid(); gl.clear(gl.DEPTH_BUFFER_BIT); use('dark', SHIP_VS, DARK_FS, boat, { VP: m.SM, still: 1 }); hull(a, plank); if (plates) props(plates, m.SM, true); gl.bindFramebuffer(gl.FRAMEBUFFER, kept.fb); gl.viewport(...kept.view); }
    bind('shadow', m.t); return m.SM;
  }
  function props(o, VP, dark = false) { const { a, gang = 0, rail = 0 } = o; bind('stack', a.tex); const go1 = (m, more) => { use(dark ? 'propDark' : 'prop', PROP_VS, dark ? DARK_FS : PROP_FS, { VP, unit: 64, SM: smap?.SM, ...more }); gl.bindVertexArray(m.vao); if (m.ib) elements(m); else go(m.count); };
    if (gang < 1) go1(a.geo, { one: 0, off: [0, gang * 9.5, -0.12 * Math.min(1, gang * 20)], clipY: gang > 0 ? 36.6 : 1e6 }); if (rail > 0) { go1(a.rail, { one: 1, off: [0, 0, -1.75 * (1 - rail)], clipY: rail < 1 ? 50 : 1e6 }); } }
  const boatOf = ({ kind, pos, R, scl, spin, wind }) => ({ res: kind === 'ship' ? SEA_FRAME.resolution : 640, /* 頂點座標一格存幾份：海船較長，存粗一點才放得下 */ pos, R: flat3(R), scl, spin, wind, still: 0 });
  return {
    assets, drop, begin, end, get draws() { return draws; }, ready: name => things.get(name)?.state === 'ok',
    // 船（岸上看用 1.5 倍；甲板用 2.9／2.7／2.7 倍）。kind 'ship'＝海船，plank：登船板放著；plates：飛空艇甲板的登船板與欄杆
    ship(o) { const a = o.kind === 'ship' ? assets.sea() : assets.air(), plank = o.plank === true; if (!a) return false; const boat = boatOf(o), SM = castShadow(a, boat, o.sun, o.focus, o.radius, o.plates, plank); solid(); use('ship', SHIP_VS, SHIP_FS, boat, { VP: o.VP, SM, sun: o.sun, sunAz: o.sunAz, seen: o.seen ?? [0, 0, 0, -1], roof: o.roof ?? 1e6, open: o.open ?? 0, cut: o.cut ?? [0, 0, 0, 1] }); bind('nr', a.nr); bind('decal', a.decal); bind('env', a.env); bind('stack', a.detail); hull(a, plank); if (o.plates) props(o.plates, o.VP); return true; },
    port(o) { const c = assets.port(o.map); if (!c) return false; solid(); bind('stack', c.tex); if (smap) bind('shadow', smap.t); use('prop', PROP_VS, PROP_FS, { VP: o.VP, unit: 32, one: -1, off: [0, 0, 0], clipY: 1e6, SM: FAR_SM }); gl.bindVertexArray(c.geo.vao); elements(c.geo); return true; },
    // 城外：大地 → 城市 → 登艇塔。gz＜0＝城浮在空中，大地在很下面
    land(o) { const l = assets.land(o.map), c = assets.city(o.map); if (!l || !c) return false; solid(); const at = l.at ?? [0, 0, 0], e = o.eye, sheet = l.tex ?? noise; gl.depthMask(false); bind('tex', sheet); bind('decal', c.top ?? sheet);
      use('plane', PLANE_VS, PLANE_FS, { VP: o.VP, kind: 0, rect: [e[0], e[1], 7000, 7000], z: at[2], box: l.none ? [1e6, 1e6, 1, 0] : [l.box[0] + at[0], l.box[1] + at[1], l.box[2], 0], home: c.none || c.floating ? [0, 0, 0] : [c.size, ...c.map] }); go(4, 1, gl.TRIANGLE_STRIP); gl.depthMask(true); return true; },
    city(o) { const c = assets.city(o.map); if (!c || c.none) return Boolean(c); solid(); gl.bindVertexArray(c.geo.vao); for (const k of [0, 1]) { bind('tex', k ? c.wall : c.top); use('city', CITY_VS, CITY_FS, { VP: o.VP, wall: k, edge: c.floating ? [0, 0] : [...c.map] }); elements(c.geo, k); }
      if (c.tower && o.near) { bind('stack', c.towerTex); if (smap) bind('shadow', smap.t); use('prop', PROP_VS, PROP_FS, { VP: o.VP, unit: 32, one: -1, off: [0, 0, 0], clipY: 1e6, SM: FAR_SM }); gl.bindVertexArray(c.tower.vao); elements(c.tower); } return true; },
    clouds(o, list) { clear(); use('plane', PLANE_VS, PLANE_FS, { VP: o.VP, kind: 1, ship: o.ship, push: o.push ?? 0, drift: o.drift ?? [0, 0] }); for (const [z, lo, amt, seed] of list) { set({ rect: [o.eye[0], o.eye[1], o.reach ?? 6000, o.reach ?? 6000], z, lo, amt, seed }); go(4, 1, gl.TRIANGLE_STRIP); } },
    dust(o, amt) { clear(); use('plane', PLANE_VS, PLANE_FS, { VP: o.VP, kind: 2, ship: o.ship, push: 0, drift: [0, 0], seed: 0 }); for (const k of [0, 2, 4]) { set({ rect: [o.ship[0], o.ship[1], 110, 110], z: o.ground + 0.6 + k * k * 0.45, lo: 0.36 + k * 0.02, amt: amt * (0.85 - k * 0.1) }); go(4, 1, gl.TRIANGLE_STRIP); } },
    puffs(o, rows, amt, lamp = null) { if (!rows.length) return; clear(); if (lamp) gl.blendFuncSeparate(gl.ONE, gl.ONE, gl.ZERO, gl.ONE); use('puff', PUFF_VS, PUFF_FS, { VP: o.VP, rx: o.view[0].slice(0, 3), ry: o.view[1].slice(0, 3), amt, glow: lamp ? 1 : 0, lampC: lamp ?? [0, 0, 0] }); const n = Math.min(16, rows.length); gl.uniform4fv(K.at(cur, 'rows'), rows.slice(0, n).flat()); gl.drawArraysInstanced(gl.TRIANGLE_STRIP, 0, 4, n); draws++; },
    veil(amt, asp) { if (amt < 0.02) return; clear(); gl.disable(gl.DEPTH_TEST); use('veil', VEIL_VS, VEIL_FS, { amt, asp }); go(3); gl.enable(gl.DEPTH_TEST); },
    wipeDepth() { gl.depthMask(true); gl.clear(gl.DEPTH_BUFFER_BIT); },
    // 地上的船影。s＝odin-ship-now.mjs shadowOn；high(x, y)＝那一點地面多高
    blot(o, s, high, amt) {
      const N = 25, M = 13, a = s.dir * RAD, c = [Math.cos(a), Math.sin(a)]; if (!blot) { const vao = gl.createVertexArray(), vb = gl.createBuffer(), ib = gl.createBuffer(), ix = []; for (let j = 0; j < M - 1; j++) for (let i = 0; i < N - 1; i++) { const k = j * N + i; ix.push(k, k + 1, k + N, k + N, k + 1, k + N + 1); } gl.bindVertexArray(vao); gl.bindBuffer(gl.ARRAY_BUFFER, vb); gl.bufferData(gl.ARRAY_BUFFER, N * M * 12, gl.DYNAMIC_DRAW); gl.enableVertexAttribArray(0); gl.vertexAttribPointer(0, 3, gl.FLOAT, false, 12, 0); gl.bindBuffer(gl.ELEMENT_ARRAY_BUFFER, ib); gl.bufferData(gl.ELEMENT_ARRAY_BUFFER, new Uint16Array(ix), gl.STATIC_DRAW); gl.bindBuffer(gl.ARRAY_BUFFER, glState.buffer); blot = { vao, vb, ib, n: ix.length, data: new Float32Array(N * M * 3), key: '' }; }
      const key = [s.x, s.y, s.dir].map(v => Math.round(v * 8)).join(); if (blot.key !== key) { blot.key = key; const was = glState.buffer; for (let j = 0, k = 0; j < M; j++) for (let i = 0; i < N; i++, k += 3) { const u = (i / (N - 1) * 2 - 1) * s.a * 1.15, v = (j / (M - 1) * 2 - 1) * s.b * 1.15, x = s.x + u * c[0] - v * c[1], y = s.y + u * c[1] + v * c[0]; blot.data[k] = x; blot.data[k + 1] = y; blot.data[k + 2] = high(x, y) + 0.08; } gl.bindBuffer(gl.ARRAY_BUFFER, blot.vb); gl.bufferSubData(gl.ARRAY_BUFFER, 0, blot.data); gl.bindBuffer(gl.ARRAY_BUFFER, was); }
      clear(); use('blot', BLOT_VS, BLOT_FS, { VP: o.VP, at: [s.x, s.y, s.a, s.b], dir: c, amt }); gl.bindVertexArray(blot.vao); gl.drawElements(gl.TRIANGLES, blot.n, gl.UNSIGNED_SHORT, 0); draws++; },
    dispose() { lost = true; for (const n of [...things.keys()]) drop(n); for (const p of Object.values(P)) gl.deleteProgram(p); for (const t of [noise, smap?.t]) if (t) gl.deleteTexture(t); if (smap) gl.deleteFramebuffer(smap.f); if (blot) free({ blot }); noise = smap = blot = null; },
  };
}
const FAR_SM = new Float32Array([0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 9, 9, 9, 1]); // 影子圖以外＝全照到光
