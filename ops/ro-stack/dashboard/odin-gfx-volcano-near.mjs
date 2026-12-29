// G8L-211 氣象五：站在火山腳下（yuno_fild03）看岩漿。這張圖火口那一側本來是空的懸崖外，山體是補上去的，所以這一支連山一起畫：山（和平時同一座：odin-volcano-hill.mjs）、沿山溝往下流的熔岩、大噴發後滿山慢慢熄的紅石頭、噴泉、火山彈。
// 最多 4 次繪製：地面畫完後畫山（寫深度，樹和角色自然擋得住它）；角色畫完後畫噴泉亮芯、噴泉、火山彈。位置全由編號與時間算，火山彈讀預先算好的軌跡（render/near.py 產生），不用逐格更新資料。
// 灰柱與傘雲不在這裡：前 20 秒是 odin-gfx-burst.mjs，之後是 odin-gfx-volcano-far.mjs。座標和 burst 同一套：火口為原點，1＝25 格，前＝從觀賞點看過去。
import { HEAD, NL, clamp, kit, mix, outOfSight, smooth, tierOf } from './odin-gfx-weather-kit.mjs';
import { PANE, burstTime, cameraOf, noiseOf } from './odin-gfx-burst.mjs';
import { HILL_GLSL, VOLCANO_FILES, hillMesh } from './odin-volcano-hill.mjs';
export const NEAR = Object.freeze({ mesh: '/assets/weather/volcano-near.99644d6f49d3dc2c.bin', lava: '/assets/weather/volcano-lava.fddf5bd881190c44.webp', bombs: 360, steps: 64, area: Object.freeze([-2.6, -3.6, 5.2, 4.2]) }); // area：河道圖蓋住哪一塊（左、近、寬、深）
export const LAVA = Object.freeze({ start: 15.5, speed: 0.075, first: 22, every: 32, gravity: 0.24, before: 300, cool: 240 }); // 熔岩幾秒開始流、前緣每秒走多遠；大噴發第一次在幾秒、之後每隔幾秒；解除前幾秒開始熄
export const NEAR_TIERS = Object.freeze([{ fountain: 6000, core: 110, bombs: 360, stones: 3, crack: 1 }, { fountain: 3600, core: 80, bombs: 240, stones: 2, crack: 1 }, { fountain: 2000, core: 50, bombs: 120, stones: 1, crack: 0 }, { fountain: 700, core: 30, bombs: 0, stones: 0, crack: 0 }].map(Object.freeze));
// 這一刻：here 山濃幾成（爆發前 5 分鐘慢慢從霧裡出來）、front 熔岩前緣走了多遠、fire 火光；since 上一次大噴發幾秒前（還沒＝-1）
export function nearLook(q, left = Infinity) {
  const here = smooth(-LAVA.before, -LAVA.before + 60, q) * smooth(0, 120, left); if (!(here > 0)) return null;
  const n = q - LAVA.first; return { here, front: q > LAVA.start ? Math.min(0.1 + (q - LAVA.start) * LAVA.speed, 4) : -1, fire: q > LAVA.start ? smooth(LAVA.start, LAVA.start + 2, q) * smooth(60, LAVA.cool, left) : 0, since: n < 0 ? -1 : n % LAVA.every };
}
const TONE = Object.freeze({ sky: [[1, 1, 1], [0.17, 0.19, 0.31], [0.018, 0.026, 0.055]], ground: [[1, 1, 1], [0.34, 0.235, 0.20], [0.10, 0.125, 0.20]], air: [[0.62, 0.68, 0.74], [0.50, 0.20, 0.085], [0.018, 0.024, 0.045]], rock: [[0.13, 0.11, 0.10], [0.07, 0.05, 0.05], [0.02, 0.02, 0.025]] }), HEAT = [1, 1.2, 1.3], GLOW = [0.30, 0.42, 1.05], SHINE = [1, 0.25, 0];
export function nearTone(day, night) { const d = clamp(day), n = clamp(night, 0, 1 - d), w = [d, 1 - d - n, n], by = c => w.reduce((m, x, j) => m + x * c[j], 0); return { ...Object.fromEntries(Object.entries(TONE).map(([k, c]) => [k, [0, 1, 2].map(i => by(c.map(v => v[i])))])), heat: by(HEAT), glow: by(GLOW), shine: by(SHINE) }; }
// 火光照到近處的地面、樹、石頭（設計文件第二十五節）：給舞台混進原本的著色。at 燈在哪（世界座標，高度往上為正）、amount 白天 0；沒有岩漿＝null
export function lavaLight(event, now, night) {
  const q = burstTime(event, now), look = q === null ? null : nearLook(q, clearOf(event, now)), k = look ? look.fire * clamp(night) : 0; if (!(k > 0.01)) return null;
  const t = now / 1000, boom = look.since >= 0 ? 0.35 * Math.exp(-look.since * 0.35) : 0; return { at: [PANE.crater[0], PANE.base + PANE.unit * (PANE.mm + 0.42), PANE.crater[1]], color: [0.52, 0.135, 0.02], amount: k * (0.8 + 0.2 * Math.sin(t * 3.1 + 2 * Math.sin(t * 1.3)) + boom) };
}
// 地面、模型用：c 打光前的顏色、n 法線（往上為正）、toward 這一點指向火口的方向。只加光；背面幾乎不變
export const LAVA_LIGHT_GLSL = 'vec3 lavaLit(vec3 c, vec3 n, vec3 toward, vec4 lava) { return c * lava.rgb * lava.a * (0.10 + 0.75 * max(dot(n, toward), 0.0)); }';
const clearOf = (event, now) => (Number.isFinite(event?.phases?.clear) ? (event.phases.clear - now) / 1000 : Infinity);

const f1 = x => (Number.isInteger(x) ? `${x}.0` : String(x));
const COMMON = [HEAD, `const float MM = ${f1(PANE.mm)}, FIRST = ${f1(LAVA.first)}, EVERY = ${f1(LAVA.every)}, G = ${f1(LAVA.gravity)}, START = ${f1(LAVA.start)}, UNIT = ${f1(PANE.unit)};`, 'uniform vec4 uQ, uL, uT; uniform vec3 uE, uSky, uGrd, uAir, uRock; // uQ 爆發後幾秒、離上次大噴發幾秒（負＝還沒）、畫面寬高比、鏡頭張角｜uL 前緣、火光、放射、白天幾成｜uT 山濃幾成、紅石幾層、要不要細裂縫',
  'vec3 film(vec3 c) { c *= 0.86; return pow(clamp((c * (2.51 * c + 0.03)) / (c * (2.43 * c + 0.59) + 0.14), 0.0, 1.0), vec3(1.0 / 2.2)); }'].join(NL);
export const HILL_VS = [COMMON, HILL_GLSL.vertex, 'layout(location = 0) in vec3 aP; uniform mat4 uM; out vec3 vP, vK; out vec2 vU; void main() { vP = aP; vU = hillUv(aP); vK = hillFade(aP, uE); gl_Position = uM * vec4(aP, 1.0); }'].join(NL);
export const HILL_FS = [COMMON, HILL_GLSL.fragment, 'in vec3 vP, vK; in vec2 vU; out vec4 o; uniform sampler2D uN, uD, uR; uniform vec4 uA;',
  'float N1(vec2 p) { return texture(uN, p).r; }',
  'vec3 heat(float t) { t = max(0.0, (t - 0.13) / 0.87); return t < 0.33 ? mix(vec3(0.004, 0.002, 0.002), vec3(0.30, 0.018, 0.002), t * 3.0) : t < 0.66 ? mix(vec3(0.30, 0.018, 0.002), vec3(1.5, 0.22, 0.015), (t - 0.33) * 3.0) : mix(vec3(1.5, 0.22, 0.015), vec3(3.6, 1.5, 0.26), (t - 0.66) * 3.0); }',
  'vec2 h2(vec2 p) { return fract(sin(vec2(dot(p, vec2(127.1, 311.7)), dot(p, vec2(269.5, 183.3)))) * 43758.5453); }',
  'vec2 plate(vec2 p) { vec2 i = floor(p), f = p - i; float a = 9.0, b = 9.0, id = 0.0; for (int y = -1; y < 2; y++) for (int x = -1; x < 2; x++) { vec2 g = vec2(x, y), h = h2(i + g), r = g + h * 0.85 - f; float d = dot(r, r); if (d < a) { b = a; a = d; id = h.x; } else if (d < b) b = d; } return vec2(sqrt(b) - sqrt(a), id); }', // 黑殼板塊：x＝離裂縫多遠
  'void main() { vec3 p = vP, V = p - uE, px = dFdx(p), py = dFdy(p), n = normalize(cross(px, py)); if (dot(n, V) > 0.0) n = -n; float dep = length(V), size = length(vec4(px.xz, py.xz));',
  '  float shade = texture(uR, vU).r, on = 0.0, r = length(p.xz); vec3 alb = hillRock(vK), col = alb * hillSun(shade) * uGrd, slope = normalize(vec3(p.x / r * 0.66, 1.0, p.z / r * 0.66)); alb *= 0.5; // slope：整座山大致的坡向；火光照它，不照每一片三角形，才沒有硬接縫',
  '  if (uL.y > 0.0) { vec3 lp = vec3(0.0, MM + 0.42, -0.18) - p; float ld = dot(lp, lp), fl = 0.86 + 0.14 * sin(uQ.x * 9.1) * sin(uQ.x * 5.3 + 1.0); col += alb * vec3(2.6, 0.62, 0.10) * uL.y * fl * (0.25 + 1.3 * shade * max(dot(slope, normalize(lp)), 0.0)) / (1.0 + ld * 3.2);',
  // 大噴發後滿山的紅石頭：陸續落地、滾一點、慢慢熄
  '    if (uQ.y >= 0.0 && r < 2.6 && r > 0.5) { float an = atan(p.x, -p.z), gul = smoothstep(0.36, 0.60, N1(vec2(an * 0.55, r * 0.06 + 0.2))), clu = smoothstep(0.40, 0.66, N1(vec2(an * 1.7, r * 0.35 + 0.5)) * 0.6 + N1(p.xz * 2.1 + 0.1) * 0.4), thin = 1.0 - smoothstep(0.55, 2.05, r + 0.5 * (N1(p.xz * 0.9 + 0.3) - 0.5)); vec2 dr = p.xz / r;',
  '      for (int k = 0; k < int(uT.y); k++) { float K = float(k), fq = k == 0 ? 24.0 : k == 1 ? 56.0 : 104.0, few = k == 0 ? 0.34 : k == 1 ? 0.55 : 0.45, th = 0.6 + 1.1 * K; vec2 u = mat2(cos(th), sin(th), -sin(th), cos(th)) * (p.xz - dr * (0.34 - 0.09 * K) * (1.0 - exp(-uQ.y / (5.0 + 2.0 * K))) * mix(0.6, 1.25, gul)) * fq + K * 17.3 + (vec2(N1(p.xz * 1.3 + 0.2), N1(p.xz * 1.3 + 0.7)) - 0.5) * 2.0 * K, ce = floor(u), f = fract(u) - 0.5; vec3 h = fract(sin(vec3(dot(ce, vec2(127.1, 311.7)), dot(ce, vec2(269.5, 183.3)), dot(ce, vec2(419.2, 371.9))) + K) * 43758.5); f -= (h.xy - 0.5) * 0.5;',
  '        float dl = uQ.y - (3.2 + r * 2.2 + h.x * 6.0), de = few * (3.4 * thin * clu * mix(0.07, 1.0, gul * gul) + 0.75 * exp(-max(r - 0.5, 0.0) * 5.0)) * thin * thin * smoothstep(0.22, 0.48, n.y), big = k == 0 ? 1.0 : k == 1 ? 0.5 : 0.0, T = mix(0.54, 0.74, h.y) + 0.34 * exp(-max(dl, 0.0) / 2.4) - max(dl, 0.0) * mix(0.024, 0.013, big) - 0.16 * uL.w - 0.16 * (1.0 - thin); de = 0.86 * (1.0 - exp(-de * 1.7));',
  '        if (dl > 0.0 && h.z < de && T > 0.13) { float R = mix(0.26, 0.42, h.x * h.y) * (k == 0 ? 0.72 : 1.0), a = (1.0 - smoothstep(R * 0.4, R, length(f))) * smoothstep(0.13, 0.3, T) * (1.0 - smoothstep(0.6, 1.2, size * fq)); col = mix(col, heat(clamp(T, 0.0, 1.0)) * uL.z * 0.8, a); on = max(on, a); col += alb * vec3(1.4, 0.24, 0.03) * uL.y * max(T - 0.3, 0.0) * exp(-dot(f, f) * 9.0); } } }',
  '    vec2 q = (p.xz - uA.xy) / uA.zw; if (uL.x > 0.0 && q.x > 0.0 && q.x < 1.0 && q.y > 0.0 && q.y < 1.0) { vec2 L = textureLod(uD, q, 0.0).rg * vec2(2.0, 3.0) - vec2(1.0, 0.0); float wob = (N1(p.xz * 1.9) - 0.5) * 0.5 + (N1(p.xz * 6.0 + 0.3) - 0.5) * 0.35, s = L.y + (N1(p.xz * 2.3 + 0.6) - 0.5) * 0.12, nr = smoothstep(0.10, 0.55, s), c = L.x + wob * 0.42 * step(-0.9, L.x) - 0.16 - (1.0 - nr) * (0.22 + 1.5 * (N1(p.xz * 3.7 + 0.45) - 0.5) + 0.9 * (N1(p.xz * 11.0) - 0.5)), fr = uL.x - s;',
  '      col += alb * vec3(2.2, 0.42, 0.05) * uL.y * smoothstep(-0.75, 0.0, c) * smoothstep(-0.02, 0.25, fr) * 0.45; float a = smoothstep(mix(-0.12, -0.55, nr), mix(0.12, -0.30, nr), c + wob * 0.4) * smoothstep(0.0, 0.03, fr);', // 河邊的石頭被照紅
  '      if (a > 0.0) { float core = clamp(c, 0.0, 1.0), v = uQ.x * mix(0.010, 0.075, core) * mix(1.0, 0.35, smoothstep(0.2, 1.5, s)); vec2 w = vec2(p.x * 15.0 + wob * 2.2, (p.z * 15.0 + v * 15.0) * mix(0.55, 0.85, s * 0.5) + (N1(p.xz * 3.1 + 0.2) - 0.5) * 2.0), P = plate(w);',
  '        float crack = 1.0 - smoothstep(0.03, 0.30, P.x), fine = uT.z > 0.5 ? 1.0 - smoothstep(0.02, 0.15, plate(w * 2.7 + 5.0).x) : 0.35, hot = mix(1.0, 0.16, smoothstep(0.0, 1.15, s)), inside = smoothstep(-0.06, 0.10, c), edge = exp(-pow((c - 0.06) / 0.07, 2.0));',
  '        float T = 0.03 + inside * (hot * 0.50 * smoothstep(0.72, 1.15, core * 0.55 + hot * 0.55 + (N1(w * 0.021) - 0.5) * 0.8) + crack * mix(0.46, 0.92, clamp(core * 0.45 + hot * 0.65, 0.0, 1.0)) + 0.20 * mix(0.55, 1.0, hot) + fine * 0.15 * hot + edge * mix(0.30, 0.46, hot) * smoothstep(0.25, 0.5, N1(w * 0.05)) + pow(1.0 - smoothstep(0.0, 0.85, s + (N1(w * vec2(0.030, 0.007) + 0.3) - 0.5) * 0.5), 1.5) * smoothstep(-0.02, 0.75, c + (N1(w * 0.03) - 0.5) * 0.6) * (0.10 + 0.50 * smoothstep(0.25, 0.75, N1(vec2(w.x * 0.045, w.y * 0.011))) + 0.24 * crack - 0.22 * step(P.y, 0.42) * (1.0 - crack))) + 0.55 * (1.0 - smoothstep(0.0, 0.13, fr)) * smoothstep(0.25, 0.5, N1(p.xz * 11.0));',
  '        T *= mix(1.0, 0.74, smoothstep(0.35, 1.35, s) * smoothstep(0.0, 0.16, fr)); T -= 0.12 * (1.0 - uL.w) * (1.0 - smoothstep(0.20, 0.50, T)); T *= 0.35 + 0.65 * uT.w; float rl = clamp(0.55 + (N1(w * 0.045) - N1(w * 0.045 + vec2(0.012, -0.014))) * 3.5 + 0.3 * (P.x - 0.3), 0.15, 1.3);',
  '        vec3 crust = vec3(0.022, 0.024, 0.030) * (uGrd * 2.2 + uSky * 0.6) * rl; col = mix(col, crust * (1.0 - smoothstep(0.45, 0.8, T)) + heat(clamp(T, 0.0, 1.0)) * uL.z, a); on = max(on, a); } } }',
  '  o = vec4(mix(film(col), uAir, vK.z * (1.0 - 0.55 * uL.y * exp(-dot(p.xz, p.xz) * 0.9)) * (1.0 - 0.72 * on)), 1.0) * uT.x; }'].join(NL);
// 噴泉（uK.x＝0）、亮芯（2）、火山彈（1）：一顆一個方片，沿著飛的方向拉長
export const SPRAY_VS = [COMMON, 'uniform mat4 uM; uniform vec4 uK; uniform sampler2D uB; out vec4 vC; out vec2 vQ; float h(float n) { return fract(sin(n * 127.1) * 43758.5453); }',
  'void main() { int id = gl_VertexID / 6, c = gl_VertexID % 6; vec2 k = vec2(c == 1 || c == 2 || c == 4 ? 1.0 : -1.0, c == 2 || c == 4 || c == 5 ? 1.0 : -1.0); float n = float(id), t = uQ.x, b0 = t - FIRST, size, T, al = 1.0; vec3 p, back; gl_Position = vec4(2.0); vC = vec4(0.0); vQ = k; float pul = 0.74 + 0.20 * sin(t * 1.7 + sin(t * 0.63) * 2.0) + 0.12 * sin(t * 4.3);',
  '  if (uK.x < 0.5) { float P = 3.2 + 2.2 * h(n + 0.5), ph = h(n) * P, k0 = floor((t + ph) / P), a = t + ph - k0 * P, b = t - a; if (b < START) return; float bb = b - FIRST, ba = mod(bb, EVERY), r1 = h(n + k0 * 7.3), r2 = h(n * 1.7 + k0 * 3.1), r3 = h(n * 2.3 + k0 * 5.7), high = 0.74 + 0.20 * sin(b * 1.7 + sin(b * 0.63) * 2.0) + 0.12 * sin(b * 4.3) + (bb > 0.0 ? 0.9 * exp(-ba * 0.55) : 0.0);',
  '    float vy = sqrt(2.0 * G * 1.15 * high * (0.12 + 0.88 * pow(r1, 0.75))), an = r2 * 6.2832, vr = (0.035 + 0.15 * r3 * r3) * (1.1 - 0.35 * r1); vec3 v = vec3(cos(an) * vr + 0.035, vy, sin(an) * vr); p = vec3(cos(an) * 0.10 * r3, MM - 0.10, sin(an) * 0.08 * r3) + v * a - vec3(0.0, 0.5 * G * a * a, 0.0); back = p - (v - vec3(0.0, G * a, 0.0)) * 0.07; T = 1.08 - a * mix(0.13, 0.24, r3); size = mix(0.0017, 0.0068, pow(h(n * 3.3 + k0), 4.0)) * (1.0 + 1.2 * exp(-a * 2.2)); if (p.y < MM - 0.12) return; al = smoothstep(0.0, 0.08, a);',
  '  } else if (uK.x > 1.5) { float P = 1.1 + 0.8 * h(n + 0.5), a = fract((t + h(n) * 9.0) / P) * P, r1 = h(n * 1.7 + floor((t + h(n) * 9.0) / P)), an = h(n * 3.1) * 6.28; if (t < START) return; float vy = sqrt(2.0 * G * 1.15 * pul * 0.46 * (0.3 + 0.7 * r1)); p = vec3(cos(an) * 0.05 + 0.03 * a, MM - 0.10 + vy * a - 0.5 * G * a * a, sin(an) * 0.05); back = p - vec3(0.0, (vy - G * a) * 0.12, 0.0); size = mix(0.045, 0.085, r1) * (1.0 + 0.5 * a); T = 1.0 - a * 0.22; al = 0.30 * smoothstep(0.0, 0.15, a) * (1.0 - smoothstep(P * 0.5, P, a));',
  '  } else { float ph = mod(n, 5.0) < 3.0 ? -(FIRST - START) - 1.6 * h(n) : h(n * 1.3) * EVERY, x = t - START + ph, a = x - floor(x / EVERY) * EVERY; if (t - a < START) return; float u = a * 2.0; int i = int(u); vec4 A = texelFetch(uB, ivec2(min(i, 62), id), 0), B = texelFetch(uB, ivec2(min(i + 1, 63), id), 0), Z = texelFetch(uB, ivec2(63, id), 0); if (h(n + 0.9) > 1.0 - 0.72 * smoothstep(0.75, 1.6, length(Z.xz))) return;',
  '    float w = fract(u), down = A.w > 0.0 && a >= A.w ? 1.0 : 0.0; p = mix(A.xyz, B.xyz, w); p.y += (1.0 - down) * 0.5 * G * 0.25 * w * (1.0 - w); vec3 v = (B.xyz - A.xyz) * 2.0; back = p - v * 0.07 * (1.0 + 0.5 * down); size = mix(0.0032, 0.0085, pow(h(n + 0.3), 4.0)); T = a < 1.0 ? 1.0 : 1.0 - (a - 1.0) * mix(0.052, 0.020, h(n + 0.7)); T -= down * 0.02 * (a - A.w); al = smoothstep(0.0, 0.12, T); size *= 1.0 + 0.25 * down; p.y += down * size * 0.4; }',
  '  if (al <= 0.0) return; vec4 q = uM * vec4(p, 1.0), q1 = uM * vec4(back, 1.0); if (q.w < 0.05 || q1.w < 0.05) return; vec2 as = vec2(uQ.z, 1.0), s = q.xy / q.w * as, s1 = q1.xy / q1.w * as, d = s - s1; float l = length(d), full = size * UNIT / q.w / uQ.w, w = max(full, uK.y); vec2 e = l > 1e-5 ? d / l : vec2(0.0, 1.0), m = vec2(-e.y, e.x); al *= min(1.0, full / uK.y * 1.4);',
  '  gl_Position = vec4(((s + s1) * 0.5 + m * k.x * w + e * k.y * (l * 0.5 + w)) / as * q.w, q.z - (uK.x == 1.0 ? 0.02 : 0.0) * abs(q.w), q.w); vC = vec4(clamp(T, 0.0, 1.0), al, 0.0, 0.0); }'].join(NL);
export const SPRAY_FS = [COMMON, 'uniform vec4 uK; in vec4 vC; in vec2 vQ; out vec4 o;',
  'void main() { float r = dot(vQ, vQ), core = step(1.5, uK.x), a = (core > 0.5 ? exp(-r * 2.6) * (1.0 - r) * step(r, 1.0) : 1.0 - smoothstep(0.45, 1.0, r)) * vC.y; if (a < 0.01) discard; float day = uL.w, t = core > 0.5 ? vC.x : max(0.0, vC.x - day * (uK.x > 0.5 ? 0.50 : 0.24)); a *= core > 0.5 ? mix(1.0, 0.62, day) : mix(smoothstep(0.08, 0.40, t), 1.0, day);',
  '  vec3 e = t < 0.35 ? mix(film(uRock), vec3(0.66, 0.16, 0.06), t / 0.35) : t < 0.7 ? mix(vec3(0.66, 0.16, 0.06), vec3(1.0, 0.50, 0.13), (t - 0.35) / 0.35) : mix(vec3(1.0, 0.50, 0.13), vec3(1.0, 0.80, 0.34), (t - 0.7) / 0.3); if (core > 0.5) { a = min(a * 1.8, 1.0); e = vec3(1.0, 0.58, 0.16); } o = vec4(e, core > 0.5 ? 0.45 : 1.0) * a * uT.w; }'].join(NL);

const bytes = src => fetch(src).then(r => { if (!r.ok) throw Error(String(r.status)); return r; });
const loadNear = () => Promise.all([bytes(NEAR.mesh).then(r => r.arrayBuffer()), ...[NEAR.lava, NEAR.rock].map(s => bytes(s).then(r => r.blob()).then(b => createImageBitmap(b, { premultiplyAlpha: 'none', colorSpaceConversion: 'none' })))]);
export function meshOf(buffer) { // 高度（極座標）→ 頂點與三角形
  const { rings, segs, r0, r1, power } = NEAR, h = new Int16Array(buffer, 0, rings * segs), xyz = new Float32Array(rings * segs * 3), tri = new Uint16Array((rings - 1) * segs * 6); let k = 0;
  for (let i = 0; i < rings; i++) for (let j = 0; j < segs; j++) { const r = r0 + (r1 - r0) * (i / (rings - 1)) ** power, a = j / segs * 2 * Math.PI, v = i * segs + j; xyz.set([r * Math.cos(a), h[v] / 8192, r * Math.sin(a)], v * 3); if (i < rings - 1) { const w = i * segs + (j + 1) % segs; tri.set([v, w, v + segs, w, w + segs, v + segs], k); k += 6; } }
  return { xyz, tri, bombs: new Uint16Array(buffer, rings * segs * 2, NEAR.bombs * NEAR.steps * 4) };
}
// 模組座標 → 螢幕：proj × view × （火口為原點、25 格一單位、前＝觀賞點看過去）
export function matrixOf(view, proj) {
  const [cx, cz] = PANE.crater, n = Math.hypot(cx - PANE.stand[0], cz - PANE.stand[1]), F = [(cx - PANE.stand[0]) / n, (cz - PANE.stand[1]) / n], U = PANE.unit, M = [F[1] * U, 0, -F[0] * U, 0, 0, -U, 0, 0, F[0] * U, 0, F[1] * U, 0, cx, -PANE.base, cz, 1];
  const mul = (a, b) => { const o = new Float32Array(16); for (let c = 0; c < 4; c++) for (let r = 0; r < 4; r++) for (let k = 0; k < 4; k++) o[c * 4 + r] += a[k * 4 + r] * b[c * 4 + k]; return o; }; return mul(proj, mul(view, M));
}
const HILL = (() => { const r = 5.2 * PANE.unit, [x, z] = PANE.crater; return [x - r, x + r, PANE.base - 1.6 * PANE.unit, PANE.base + 1.5 * PANE.unit, z - r, z + r]; })(), SPRAY = (() => { const r = 1.6 * PANE.unit, [x, z] = PANE.crater; return [x - r, x + r, PANE.base, PANE.base + 4.2 * PANE.unit, z - r, z + r]; })();

export function installVolcanoNear({ gl, glState, WebGL = null, load = loadNear }) {
  const K = kit(gl, glState, WebGL), RIVER = 11, ROCK = 10; let made = null, broken = null, asked = null, ready = null, last = { hill: 0, spray: 0, why: '沒有事件' };
  const drop = () => { if (made) { for (const p of ['hill', 'spray']) gl.deleteProgram(made[p]); for (const t of ['noise', 'river', 'rock', 'bombs']) gl.deleteTexture(made[t]); for (const b of made.buffers) gl.deleteBuffer(b); gl.deleteVertexArray(made.vao); gl.deleteVertexArray(made.bare); } made = null; };
  const image = (img, wrap) => { const t = gl.createTexture(); gl.bindTexture(gl.TEXTURE_2D, t); gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGBA8, img.width, img.height, 0, gl.RGBA, gl.UNSIGNED_BYTE, img); gl.generateMipmap(gl.TEXTURE_2D); for (const [k, v] of [[gl.TEXTURE_MIN_FILTER, gl.LINEAR_MIPMAP_LINEAR], [gl.TEXTURE_MAG_FILTER, gl.LINEAR], [gl.TEXTURE_WRAP_S, wrap], [gl.TEXTURE_WRAP_T, wrap]]) gl.texParameteri(gl.TEXTURE_2D, k, v); img.close?.(); return t; };
  function prepare() {
    if (made || broken) return Boolean(made); if (!asked) { const mine = asked = {}; load().then(r => { if (asked === mine) ready = r; else r.slice(1).forEach(i => i.close?.()); }, e => { broken = String(e?.message ?? e); }); } if (!ready) return false;
    const s = K.save(); try {
      const [buffer, river, rock] = ready, m = meshOf(buffer), vao = gl.createVertexArray(), buffers = [gl.createBuffer(), gl.createBuffer()]; ready = null;
      gl.bindVertexArray(vao); gl.bindBuffer(gl.ARRAY_BUFFER, buffers[0]); gl.bufferData(gl.ARRAY_BUFFER, m.xyz, gl.STATIC_DRAW); gl.bindBuffer(gl.ELEMENT_ARRAY_BUFFER, buffers[1]); gl.bufferData(gl.ELEMENT_ARRAY_BUFFER, m.tri, gl.STATIC_DRAW); gl.enableVertexAttribArray(0); gl.vertexAttribPointer(0, 3, gl.FLOAT, false, 12, 0); gl.bindVertexArray(null); gl.bindBuffer(gl.ARRAY_BUFFER, null);
      gl.activeTexture(gl.TEXTURE0 + 12); gl.pixelStorei(gl.UNPACK_FLIP_Y_WEBGL, false); gl.pixelStorei(gl.UNPACK_PREMULTIPLY_ALPHA_WEBGL, false); const bombs = gl.createTexture(); gl.bindTexture(gl.TEXTURE_2D, bombs); gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGBA16F, NEAR.steps, NEAR.bombs, 0, gl.RGBA, gl.HALF_FLOAT, m.bombs); for (const k of [gl.TEXTURE_MIN_FILTER, gl.TEXTURE_MAG_FILTER]) gl.texParameteri(gl.TEXTURE_2D, k, gl.NEAREST);
      made = { vao, buffers, bombs, count: m.tri.length, bare: gl.createVertexArray(), noise: noiseOf(gl), river: image(river, gl.CLAMP_TO_EDGE), rock: image(rock, gl.REPEAT), hill: K.build(HILL_VS, HILL_FS), spray: K.build(SPRAY_VS, SPRAY_FS) };
    } catch (e) { broken = String(e?.message ?? e); } K.restore(s); return Boolean(made);
  }
  const planOf = o => { if (o?.map !== PANE.map) return null; const q = burstTime(o.event, o.now), look = q === null ? null : nearLook(q, clearOf(o.event, o.now)), tier = look ? tierOf(o.level, o.performanceMode) : -1; return tier < 0 ? null : { q, look, tier, T: NEAR_TIERS[tier] }; };
  function feed(p, { q, look, T }, o) {
    const U = n => K.at(p, n), c = nearTone(o.day ?? 1, o.night ?? 0), C = cameraOf(o.view, o.proj); gl.useProgram(p); gl.uniformMatrix4fv(U('uM'), false, matrixOf(o.view, o.proj));
    gl.uniform4f(U('uQ'), q, look.since, o.proj[5] / o.proj[0], 1 / o.proj[5]); gl.uniform4f(U('uL'), look.front, look.fire * c.glow, c.heat, c.shine); gl.uniform4f(U('uT'), look.here, T.stones, T.crack, look.fire); gl.uniform3f(U('uE'), ...C.E); gl.uniform3f(U('uSky'), ...c.sky); gl.uniform3f(U('uGrd'), ...c.ground); gl.uniform3f(U('uAir'), ...(o.haze ?? c.air)); gl.uniform3f(U('uRock'), ...c.rock); return U;
  }
  const more = [RIVER, ROCK], keep = () => more.map(i => glState.tex2d.get(gl.TEXTURE0 + i) ?? null), back = was => more.forEach((i, k) => { gl.activeTexture(gl.TEXTURE0 + i); gl.bindTexture(gl.TEXTURE_2D, was[k]); });
  const none = (k, why) => { last = { ...last, [k]: 0, why }; return 0; };
  // o：{ event, now, map, view, proj, height, level, performanceMode, day, night, haze（遠方霧色，線性；沒給＝照天色） }
  return {
    prepare, lost() { made = ready = broken = asked = null; }, dispose() { drop(); ready = asked = broken = null; }, diagnostics: () => ({ ...last, error: broken, ready: Boolean(made) }),
    ground(o) { // 地面剛畫完
      const plan = planOf(o); if (!plan) return none('hill', '不在爆發的時段或地圖'); if (!prepare()) return none('hill', broken ?? '資料還沒載好'); if (outOfSight(HILL, o.view, o.proj)) return none('hill', '看不到火山');
      const s = K.save(), was = keep(); K.begin(made.vao, made.noise, { tex: made.river }); if (plan.look.here >= 1) gl.disable(gl.BLEND); gl.depthMask(true); gl.activeTexture(gl.TEXTURE0 + ROCK); gl.bindTexture(gl.TEXTURE_2D, made.rock);
      const U = feed(made.hill, plan, o); gl.uniform1i(U('uN'), 12); gl.uniform1i(U('uD'), 13); gl.uniform1i(U('uR'), ROCK); gl.uniform4f(U('uA'), ...NEAR.area); gl.drawElements(gl.TRIANGLES, made.count, gl.UNSIGNED_SHORT, 0); back(was); K.restore(s); last = { ...last, hill: 1, tier: plan.tier, why: null }; return 1;
    },
    frame(o) { // 角色畫完之後
      const plan = planOf(o); if (!plan || !(plan.look.fire > 0)) return none('spray', '沒有噴泉'); if (!made || outOfSight(SPRAY, o.view, o.proj)) return none('spray', '看不到火口');
      const s = K.save(), was = keep(); K.begin(made.bare, made.noise, null); gl.activeTexture(gl.TEXTURE0 + RIVER); gl.bindTexture(gl.TEXTURE_2D, made.bombs); const U = feed(made.spray, plan, o); gl.uniform1i(U('uB'), RIVER); let n = 0;
      for (const [kind, count] of [[2, plan.T.core], [0, plan.T.fountain], [1, plan.T.bombs]]) if (count) { gl.uniform4f(U('uK'), kind, 1.4 / (o.height || 844), 0, 0); gl.drawArrays(gl.TRIANGLES, 0, count * 6); n++; }
      back(was); K.restore(s); last = { ...last, spray: n }; return n;
    },
  };
}
