// G8L-211 氣象五：從遠處看火山爆發（朱諾城、神殿島隔海）。天空畫完之後、地形之前疊一次：山、灰柱、傘雲、落下的灰絲、入夜的熔岩與噴泉、蓋到頭頂的雲底。地形自然蓋住它，不讀深度。
// 一張預先算好的圖集（render/atlas.py 產生）：RGB＝左、右、上三盞燈照到多少，A＝濃度；顏色照當下天色調。雲團在翻、灰絲在落＝同一張圖沿著流向慢慢推，不必每秒換圖。
// 樣子＝f(爆發後幾秒, 結束前幾秒)，沒有累積狀態，任何時候進場都一樣。海面倒影小圖用同一段著色器（mirror()）。單位：1＝25 格；高度往上為正。
import { HEAD, NL, bakeTable, clamp, eyeOf, kit, loopTime, mix, puff, smooth, tierOf, value } from './odin-gfx-weather-kit.mjs';
export const ATLAS = Object.freeze({ src: '/ro/client/weather/volcano-far.70876d147bfb1850.webp', width: 2048, height: 1536, unit: 64, column: Object.freeze([1536, 736, 384, 512]), cloud: Object.freeze([0, 0, 2048, 736]) }); // unit 一單位幾點；column 站穩的灰柱、cloud 傘雲＋灰絲在圖上哪一塊（左上 x、y、寬、高）
export const CLOSE = Object.freeze({ src: '/ro/client/weather/volcano-col.5c8733cc101777c2.webp', width: 2048, height: 1536, unit: 192, column: Object.freeze([0, 0, 1152, 1536]), cloud: Object.freeze([1152, 0, 896, 322]) }); // 山腳下用：灰柱細三倍，沒有升起那 24 格
export const KEYS = Object.freeze([0.25, 0.5, 0.8, 1.2, 1.6, 2.1, 2.7, 3.4, 4.2, 5.2, 6.4, 7.8, 9.4, 11.2, 13.2, 15.5, 18, 21, 24, 27.5, 31, 35, 40, 45]); // 升起的 24 格各在第幾秒
export const PEAK = 1.45, UNIT = 25; // 山高
// mouth 火口（地圖座標）或 dir＋dist 固定方向（隔海，走幾步看不出差別）；base 山腳高度（格）；wide 傘雲橫向放寬；cover 爆發後幾秒開始、幾秒蓋滿頭頂（沒寫＝不蓋）；lift 夜裡的煙調亮幾倍（離得近才看得清）；after 爆發後幾秒才接手
export const SITES = Object.freeze({
  yuno: Object.freeze({ mouth: Object.freeze([576, 56]), base: -10, wide: 1.35, lift: 1.7 }),
  yuno_fild03: Object.freeze({ mouth: Object.freeze([42, 369]), base: 55, wide: 1, lift: 2.6, atlas: CLOSE, after: Object.freeze([20, 23]) }), // 山腳下：山和噴泉由 odin-gfx-volcano-near.mjs 畫，這裡只接爆發那 20 秒之後的灰柱與傘雲
  odin_tem01: Object.freeze({ dir: Object.freeze([-0.9563, 0.29237]), dist: 36.4, eye: 0.25, wide: 1.2, cover: Object.freeze([240, 420]) }), // eye 讓山腳沉到海平線下一點，海接得上
});
const TOPS = [[0, 1], [1, 2.4], [2, 2.73], [4, 3.04], [7, 3.61], [10, 4.1], [17, 4.5], [45, 5.6]];
export const topAt = q => { let y = TOPS.at(-1)[1]; if (q <= 0) y = 1; else for (let i = 1; i < TOPS.length; i++) if (q < TOPS[i][0]) { const [a, u] = TOPS[i - 1], [b, v] = TOPS[i]; y = mix(u, v, (q - a) / (b - a)); break; } return PEAK * y; }; // 柱頂多高（同 render/far.py TOP）
export const boxAt = q => { const top = topAt(q), h = top - PEAK; return [-0.55 - 0.18 * h, 0.55 + 0.42 * h, PEAK - 0.25, top + 0.35 + 0.12 * h]; }; // 那一格取的範圍（同 atlas.py frame）
export const farTime = (event, now) => (event?.kind === 'ashfall' && Number.isFinite(event.blast) ? (now - event.blast) / 1000 : null);
// 這一刻的樣子。q 爆發後幾秒（負＝還沒）、left 離解除幾秒；看不到＝null
export const SHOW = Object.freeze({ before: 300, fade: 180 }); // 爆發前 5 分鐘山先慢慢浮出來；解除前 3 分鐘散掉
export function farLook(site, q, left = Infinity) {
  const here = smooth(-SHOW.before, -SHOW.before + 60, q) * smooth(0, SHOW.fade, left); if (!(here > 0) || (site.after && q <= site.after[0])) return null;
  let i = 0; while (i < KEYS.length - 2 && q >= KEYS[i + 1]) i++;
  const late = site.after ? 1 : smooth(45, 65, q), grow = q < 20 ? 0 : clamp((q - 20) / 160) ** (2 / 3), over = site.cover ? smooth(site.cover[0], mix(...site.cover, 0.2), q) : 0;
  return { here, smoke: (site.after ? smooth(...site.after, q) : smooth(0, 0.2, q)) * smooth(60, SHOW.fade, left), a: i, b: i + 1, mix: clamp((q - KEYS[i]) / (KEYS[i + 1] - KEYS[i])), late, box: boxAt(q), umbrella: grow, over, radius: site.cover ? mix(17, 52, smooth(...site.cover, q)) : 0, fire: (site.after ? smooth(...site.after, q) : smooth(40, 90, q)) * smooth(60, SHOW.fade, left) };
}
// 天色 → 顏色。day 白天幾成、night 夜裡幾成，其餘是黃昏；dark 傘雲遮掉多少日光
const TONE = Object.freeze({ left: [[0.70, 0.65, 0.58], [0.80, 0.42, 0.25], [0.105, 0.120, 0.170]], right: [[0.12, 0.11, 0.10], [0.20, 0.10, 0.10], [0.006, 0.006, 0.010]], top: [[0.27, 0.31, 0.38], [0.20, 0.19, 0.28], [0.045, 0.055, 0.088]], base: [[0.03, 0.031, 0.035], [0.03, 0.02, 0.024], [0.010, 0.010, 0.015]], air: [[0.56, 0.60, 0.68], [0.62, 0.42, 0.36], [0.035, 0.035, 0.055]], rock: [[0.60, 0.57, 0.55], [0.62, 0.40, 0.32], [0.020, 0.018, 0.022]], belly: [[0.125, 0.108, 0.10], [0.10, 0.07, 0.065], [0.014, 0.013, 0.016]] });
const SMOKE = new Set(['left', 'right', 'top', 'base']);
export const toneOf = (day, night, lift = 1) => { const d = clamp(day), n = clamp(night, 0, 1 - d), s = 1 - d - n, w = [d, s, n]; return { ...Object.fromEntries(Object.entries(TONE).map(([k, c]) => [k, [0, 1, 2].map(i => w.reduce((m, x, j) => m + x * c[j][i] * (j === 2 && SMOKE.has(k) ? lift : 1), 0))])), haze: [0.42 * d, 0.50 * d + 0.38 * s + 0.10 * n], fire: Math.max(n, 0.25 * s) }; };
// 傘雲蓋到頭頂：山、灰柱、遠方的空氣一起暗（和 odin-sea-volcano.mjs 的 air 同一組），雲底自己的顏色不變
export const SHADE = Object.freeze([0.42, 0.38, 0.35]); const shaded = (c, k) => (k > 0 ? Object.fromEntries(Object.entries(c).map(([n, v]) => [n, Array.isArray(v) && n !== 'belly' ? v.map((x, i) => x * mix(1, SHADE[i], k)) : v])) : c);

// d：看出去的水平方向、h：仰角正弦。回傳已乘透明度的顏色，直接疊上去
export const FAR_GLSL = [
  'uniform sampler2D uD, uN; uniform vec4 uF, uG, uK, uB, uS, uV, uQ, uRc, uRu; uniform vec3 uC[7]; uniform vec3 uHz;',
  // uF 火口方向 x、z，離幾單位，眼睛多高｜uG 整體濃淡、煙濃淡、傘雲多大、傘寬｜uK 前一格、後一格、混多少、換成站穩的柱子幾成｜uB 這一刻柱子的範圍｜uS 秒、雲會不會動、火光、縮圖級數｜uV 蓋頂濃淡、半徑、-、噴泉｜uQ 循環相位（兩份錯開半圈）、要不要畫山、火光往上幾單位變暗
  'const vec2 SZ = vec2(2048.0, 1536.0);',
  'vec4 cut(vec4 r, vec2 p) { vec2 e = vec2(3.0) / r.zw, g = smoothstep(vec2(0.0), e, p) * (1.0 - smoothstep(1.0 - e, vec2(1.0), p)); vec4 v = textureLod(uD, (r.xy + clamp(vec2(p.x, 1.0 - p.y), 0.002, 0.998) * r.zw) / SZ, uS.w); v.a *= g.x * g.y; return v; }', // r：圖集上的一塊（左上 x、y、寬、高）；p：那一塊裡的位置，左下 0,0
  'vec4 cell(float i, vec2 p) { return cut(vec4(mod(i, 8.0) * 192.0, 736.0 + floor(i / 8.0) * 256.0, 192.0, 256.0), p); }',
  'vec4 flow(vec4 r, vec2 p, vec2 v) { if (uS.y < 0.5) return cut(r, p); vec4 a = cut(r, p - v * (uQ.x - 0.5)), b = cut(r, p - v * (uQ.y - 0.5)); return mix(a, b, abs(uQ.x * 2.0 - 1.0)); }', // 沿流向推，兩份輪流淡出，永遠不會跳回去
  'vec4 over(vec4 top, vec4 under) { return top + under * (1.0 - top.a); }',
  'vec3 lit(vec4 v, float y) { vec3 c = v.r * uC[0] + v.g * uC[1] + v.b * uC[2] + uC[3]; return mix(c, uC[4], uHz.x * exp(-max(y - 1.0, 0.0) * 0.35) + 0.10 * uHz.z); }',
  // 蓋到頭頂的雲底：高 5.6 的平面，從火口往外長
  'vec4 belly(vec2 d, float h) { if (uV.x <= 0.0 || h < 0.02) return vec4(0.0); vec2 p = d / h * 5.6, q = p - uF.xy * uF.z, P = p + uF.xy * uS.x * 0.2; float r = length(q), e = uV.y, az = atan(d.x, d.y), on = uV.x * smoothstep(28.0, 46.0, e), far = 1.0 + 14.0 * smoothstep(30.0, 46.0, dot(p, uF.xy));',
  '  float big = textureLod(uN, P * 0.055, 0.0).a, mid = textureLod(uN, P * 0.09 + 0.3, 0.0).r, fine = textureLod(uN, P * 0.31, 1.0).r, hang = textureLod(uN, vec2(az * 1.5, 0.2), 0.0).a * 0.6 + textureLod(uN, vec2(az * 5.0, 0.6 + h), 0.0).a * 0.4;',
  '  float k = 1.0 - smoothstep(e - 0.9 * far, e + 0.5 * far, r + 3.4 * (big - 0.5) + 2.2 * (mid - 0.5) + 1.2 * (fine - 0.5)), g = smoothstep(0.050, 0.150, h + 0.075 * (hang - 0.5));',
  '  vec3 u = uC[6] * (0.35 + 0.75 * mid + 0.45 * fine + 0.45 * big * big) * mix(1.0, 1.7, smoothstep(e * 0.7, e, r)); u = mix(u, uC[6] * 1.9, 0.7 * (1.0 - smoothstep(0.03, 0.16, h))); u += uS.z * vec3(0.52, 0.12, 0.022) * exp(-r * 0.17) * (0.5 + mid);',
  '  vec4 drop = vec4(uC[6] * 2.6, 1.0) * on * 0.6 * smoothstep(0.35, 0.75, hang) * smoothstep(0.0, 0.10, h), dim = vec4(0.0, 0.0, 0.0, 0.38 * on * smoothstep(0.0, 0.12, h)); return over(vec4(u, 1.0) * k * uV.x * g, over(drop, dim)); }',
  'vec4 volcano(vec2 d, float h) { vec4 o = belly(d, h); float f = dot(d, uF.xy); if (f <= 0.05 || o.a > 0.995) return o * uG.x; float X = dot(d, vec2(uF.y, -uF.x)) / f * uF.z, Y = uF.w + h / f * uF.z, y = Y - 1.45; if (Y < -0.05 || Y > 14.0 || abs(X) > 16.0 * uG.w) return o * uG.x;',
  '  float glow = uS.z * exp(-max(y, 0.0) * uQ.w) * exp(-X * X / 4.84); vec4 under = vec4(0.0);',
  '  if (uG.z > 0.0 && uV.x < 1.0) { vec2 p = vec2((X - 0.5) / uG.w, Y - 6.2) / uG.z; p = vec2(p.x + 0.5, p.y + 6.2); float up = smoothstep(5.4, 6.6, p.y); vec2 v = mix(vec2(0.006, -0.085), vec2(0.016 * clamp(p.x - 0.5, -1.0, 1.0), 0.020), up); vec4 s = flow(uRu, vec2((p.x + 16.0) / 32.0, p.y / 11.5), v); // 傘往外翻、灰絲往下落',
  '    if (up < 1.0 && uS.y > 0.5) s.a *= mix(0.72 + 0.56 * textureLod(uN, vec2(p.x * 0.35 + p.y * 0.11, p.y * 0.05 + uS.x * 0.03), 0.0).a, 1.0, up); s.a *= mix(smoothstep(0.0, 4.5, p.y), 1.0, smoothstep(0.8, 1.0, uG.z)) * smoothstep(0.0, 0.12, uG.z) * (1.0 - uV.x) * uG.y; under = vec4(lit(s, Y) + uS.z * 0.16 * exp(-X * X / 10.0 - y * y * 0.03) * (0.4 + s.g + s.b) * vec3(1.0, 0.20, 0.03), 1.0) * s.a; }',
  '  float w = 1.0 + 2.4 * uV.x * smoothstep(2.7, 5.3, Y) * smoothstep(2.7, 5.3, Y), ax = 0.04 + 0.055 * pow(max(y, 0.0), 1.35), x = (X - ax) / w + ax; vec4 c = vec4(0.0);', // 蓋頂時柱子往上攤開、融進雲底
  '  if (uK.w < 1.0) { vec2 p = (vec2(x, Y) - uB.xz) / (uB.yw - uB.xz); if (p.x > 0.0 && p.x < 1.0 && p.y > 0.0 && p.y < 1.0) { vec4 a = cell(uK.x, p), b = cell(uK.y, p); c = mix(vec4(a.rgb * a.a, a.a), vec4(b.rgb * b.a, b.a), uK.z) * (1.0 - min(2.0 * uK.w, 1.0) * smoothstep(5.6, 6.8, Y)); } }',
  '  if (uK.w > 0.0 && x > -2.0 && x < 4.0 && Y > 1.0 && Y < 9.0) { vec4 s = flow(uRc, vec2((x + 2.0) / 6.0, (Y - 1.0) / 8.0), vec2(0.008, 0.055)); s.a *= 1.0 - smoothstep(6.4, 7.8, Y); if (uV.x > 0.0) s.a *= mix(1.0, 1.0 - smoothstep(3.9, 5.9, Y + 1.7 * (textureLod(uN, vec2(X, Y) * 0.12, 0.0).r - 0.5)), uV.x); c = mix(c, vec4(s.rgb * s.a, s.a), uK.w); }',
  '  if (c.a > 0.003) { vec4 v = vec4(c.rgb / c.a, c.a * uG.y); vec3 l = mix(lit(v, Y), uC[6], 0.95 * uV.x * smoothstep(1.9, 4.4, Y)) + glow * (0.35 + 0.9 * min(v.r + v.g + v.b, 1.4)) * vec3(1.15, 0.30, 0.055); under = over(vec4(l, 1.0) * v.a, under); }',
  '  if (uQ.z > 0.5 && Y < 2.0 && abs(X) < 3.0) { vec4 m = cut(vec4(1536.0, 1248.0, 384.0, 128.0), vec2((X + 3.0) / 6.0, Y * 0.5)); vec3 r = mix(m.r / 1.6 * uC[5], uC[4], uHz.y) + uS.z * (m.g * 1.2 * vec3(1.5, 0.46, 0.09) + m.b * 0.20 * vec3(1.0, 0.25, 0.05)); under = over(vec4(r, 1.0) * m.a, under); }',
  '  if (uS.z > 0.0) { float r = length(vec2(X, y / 1.5)); vec3 g = (0.55 * exp(-r * 2.1) + (uQ.z > 0.5 ? 0.10 : 0.03) * exp(-r * 0.55)) * vec3(1.0, 0.32, 0.07); if (uV.w > 0.0 && y > -0.12 && y < 1.4) { float n = textureLod(uN, vec2(X * 0.9, y * 0.35 - uS.x * 0.22), 0.0).r; g += uV.w * (1.0 - smoothstep(0.0, 1.15, abs(X) / (0.10 + 0.16 * max(y, 0.0)) / (0.75 + 0.5 * n))) * (1.0 - smoothstep(0.0, 1.5, y / 0.95)) * (0.5 + n) * vec3(1.7, 0.85, 0.28); } under.rgb += uS.z * g; }', // 火光只加亮，不擋天
  '  under *= (0.45 + 0.55 * smoothstep(-0.02, 0.34, Y)) * smoothstep(-0.05, 0.05, Y); return over(o, under) * uG.x; }', // 山腳沒入霧裡
].join(NL);
export const FAR_VS = [HEAD, 'uniform vec4 uR; uniform vec4 uP; uniform mat3 uW; out vec3 vR; // uR 只畫這一塊（螢幕 -1～1）', 'void main() { vec2 p = mix(uR.xy, uR.zw, vec2(gl_VertexID & 1, gl_VertexID >> 1)); gl_Position = vec4(p, 1.0, 1.0); vR = uW * vec3(p.x * uP.x + uP.z, p.y * uP.y + uP.w, -1.0); }'].join(NL);
export const FAR_FS = [HEAD, FAR_GLSL, 'in vec3 vR; out vec4 o; void main() { vec3 d = normalize(vR); vec4 v = volcano(d.xz, -d.y); o = vec4(min(v.rgb, 1.0), v.a); }'].join(NL);
// 海面倒影小圖（odin-sea-glsl.mjs mirrorCode 的方向換算；那張圖存的顏色經過同一條加強）
export const MIRROR_VS = [HEAD, 'out vec2 vP; void main() { vec2 p = vec2(gl_VertexID == 1 ? 3.0 : -1.0, gl_VertexID == 2 ? 3.0 : -1.0); vP = p * 1.05; gl_Position = vec4(p, 0.0, 1.0); }'].join(NL);
export const MIRROR_FS = [HEAD, FAR_GLSL, 'in vec2 vP; out vec4 o; void main() { float r = dot(vP, vP), h = (1.0 - r) / (1.0 + r); vec2 q = vP * 2.0 / (1.0 + r); if (h < 0.0) { h = 0.0; q = normalize(vP); } vec4 v = volcano(q, h); o = vec4(min(v.rgb, 1.0), v.a); }'].join(NL);

const perp = ([x, z]) => [z, -x];
export function aimAt(site, eye) { // 火口在哪個方向、離幾單位、眼睛比山腳高多少
  if (site.dir) return { dir: site.dir, dist: site.dist, up: site.eye };
  const dx = site.mouth[0] + 0.5 - eye[0], dz = site.mouth[1] + 0.5 - eye[2], n = Math.hypot(dx, dz) || 1; return { dir: [dx / n, dz / n], dist: Math.max(n / UNIT, 2), up: (eye[1] - site.base) / UNIT };
}
// 螢幕上要畫哪一塊：[左, 下, 右, 上]（-1～1）；整個在畫面外＝null
export function farRect(view, proj, aim, look, site) {
  if (look.over > 0) return [-1, -1, 1, 1];
  const S = perp(aim.dir), half = Math.max(3, look.umbrella > 0 ? 0.6 + 11 * site.wide * look.umbrella : look.box[1] + 0.4), top = look.umbrella > 0 ? Math.max(look.box[3], 7 + 4.4 * look.umbrella) : look.box[3] + 0.2, out = [1, 1, -1, -1], gone = [0, 0, 0, 0]; let front = 0;
  for (const X of [-half, half]) for (const Y of [-0.05, top]) {
    const d = [0, 1].map(i => aim.dir[i] * aim.dist + S[i] * X), v = [d[0], -(Y - aim.up), d[1]], e = [0, 1, 2].map(i => view[i] * v[0] + view[4 + i] * v[1] + view[8 + i] * v[2]), cx = proj[0] * e[0] + proj[8] * e[2], cy = proj[5] * e[1] + proj[9] * e[2]; [cx < e[2], cx > -e[2], cy < e[2], cy > -e[2]].forEach((t, i) => { gone[i] += t; }); if (e[2] > -1e-3) continue; front++;
    const x = cx / -e[2], y = cy / -e[2]; out[0] = Math.min(out[0], x); out[1] = Math.min(out[1], y); out[2] = Math.max(out[2], x); out[3] = Math.max(out[3], y);
  }
  if (!front || gone.includes(4)) return null; const r = front < 4 ? [-1, -1, 1, 1] : out.map(v => clamp(v, -1, 1)); return r[2] - r[0] > 1e-3 && r[3] - r[1] > 1e-3 ? r : null; // 有一角在背後：整片畫，寧可多畫
}
// 全開、少一點、只剩定格＋一半大小的圖、只剩定格
export const FAR_TIERS = Object.freeze([{ move: 1, spray: 1, size: 1 }, { move: 1, spray: 1, size: 1 }, { move: 0, spray: 1, size: 0.5 }, { move: 0, spray: 0, size: 0.5 }].map(Object.freeze));
const loadAtlas = (src, scale) => fetch(src).then(r => { if (!r.ok) throw Error(String(r.status)); return r.blob(); }).then(b => createImageBitmap(b, { premultiplyAlpha: 'none', colorSpaceConversion: 'none', ...(scale < 1 ? { resizeWidth: ATLAS.width * scale, resizeHeight: ATLAS.height * scale, resizeQuality: 'medium' } : {}) }));
const LAP = 14; // 秒：流一輪；兩份錯開半輪

export function installVolcanoFar({ gl, glState, WebGL = null, load = loadAtlas }) {
  const K = kit(gl, glState, WebGL); let made = null, broken = null, asked = null, atlas = null, ready = null, last = { draws: 0, why: '沒有事件' };
  const skip = why => { last = { draws: 0, why }; return 0; };
  function fetchAtlas(from, size) { if (asked === from) return; if (atlas) { gl.deleteTexture(atlas); atlas = null; } ready?.close?.(); ready = null; const mine = asked = from; load(from.src, size).then(img => { if (asked !== mine) { img.close?.(); return; } ready = img; }, e => { broken = String(e?.message ?? e); }); }
  function prepare(tier = 0, map = 'yuno') {
    if (broken) return false; fetchAtlas(SITES[map]?.atlas ?? ATLAS, FAR_TIERS[tier].size); if (made && atlas) return true; const s = K.save();
    try {
      made ??= { sky: K.build(FAR_VS, FAR_FS), pool: null, noise: K.texture(128, bakeTable(128, (x, y) => 0.6 * puff(x, y, 5, 3) + 0.3 * puff(x, y, 11, 17) + 0.13 * puff(x, y, 23, 31), (x, y) => 0.6 * value(x, y, 6, 61) + 0.3 * value(x, y, 13, 67) + 0.1 * value(x, y, 27, 71), 3.2)), vao: gl.createVertexArray() };
      if (ready && !atlas) { atlas = gl.createTexture(); gl.activeTexture(gl.TEXTURE0 + 13); gl.bindTexture(gl.TEXTURE_2D, atlas); gl.pixelStorei(gl.UNPACK_FLIP_Y_WEBGL, false); gl.pixelStorei(gl.UNPACK_PREMULTIPLY_ALPHA_WEBGL, false); gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGBA8, ready.width, ready.height, 0, gl.RGBA, gl.UNSIGNED_BYTE, ready); gl.generateMipmap(gl.TEXTURE_2D); for (const [k, v] of [[gl.TEXTURE_MIN_FILTER, gl.LINEAR_MIPMAP_LINEAR], [gl.TEXTURE_MAG_FILTER, gl.LINEAR], [gl.TEXTURE_WRAP_S, gl.CLAMP_TO_EDGE], [gl.TEXTURE_WRAP_T, gl.CLAMP_TO_EDGE]]) gl.texParameteri(gl.TEXTURE_2D, k, v); ready.close?.(); ready = null; }
    } catch (e) { broken = String(e?.message ?? e); }
    K.restore(s); return Boolean(made && atlas && !broken);
  }
  const planOf = o => { const site = SITES[o?.map], q = site ? farTime(o.event, o.now) : null, look = q === null ? null : farLook(site, q, Number.isFinite(o.event.phases?.clear) ? (o.event.phases.clear - o.now) / 1000 : Infinity), tier = look ? tierOf(o.level, o.performanceMode) : -1; return tier < 0 ? null : { site, q, look, tier }; };
  function feed(p, { site, look, tier }, aim, o, lod) {
    const U = n => K.at(p, n), T = FAR_TIERS[tier], t = loopTime(o.now), c = shaded(toneOf(o.day ?? 1, o.night ?? 0, site.lift), look.over), a = t / LAP % 1; gl.useProgram(p); gl.uniform1i(U('uN'), 12); gl.uniform1i(U('uD'), 13);
    gl.uniform4f(U('uF'), aim.dir[0], aim.dir[1], aim.dist, aim.up); gl.uniform4f(U('uG'), look.here, look.smoke, look.umbrella, site.wide); gl.uniform4f(U('uK'), look.a, look.b, look.mix, look.late); gl.uniform4f(U('uB'), ...look.box); gl.uniform4f(U('uRc'), ...(site.atlas ?? ATLAS).column); gl.uniform4f(U('uRu'), ...(site.atlas ?? ATLAS).cloud); gl.uniform4f(U('uS'), t, T.move, look.fire * c.fire, lod); gl.uniform4f(U('uV'), look.over, look.radius, 0, site.after ? 0 : T.spray); gl.uniform4f(U('uQ'), a, (a + 0.5) % 1, site.after ? 0 : 1, site.after ? 1.15 : 0.62);
    gl.uniform3fv(U('uC[0]'), [c.left, c.right, c.top, c.base, c.air, c.rock, c.belly].flat()); gl.uniform3f(U('uHz'), ...c.haze, 1);
  }
  return {
    prepare, lost() { made = atlas = ready = broken = asked = null; }, diagnostics: () => ({ ...last, error: broken, atlas: Boolean(atlas) }),
    dispose() { if (made) { gl.deleteProgram(made.sky); if (made.pool) gl.deleteProgram(made.pool); gl.deleteTexture(made.noise); gl.deleteVertexArray(made.vao); } if (atlas) gl.deleteTexture(atlas); ready?.close?.(); made = atlas = ready = asked = null; },
    // 天空畫完之後叫。o：{ event, now, map, view, proj, height, level, performanceMode, day, night }
    frame(o) {
      const plan = planOf(o); if (!plan) return skip('不在爆發的時段或地圖'); if (!prepare(plan.tier, o.map)) return skip(broken ?? '圖還沒載好');
      const aim = aimAt(plan.site, eyeOf(o.view)), rect = farRect(o.view, o.proj, aim, plan.look, plan.site); if (!rect) return skip('看不到火山');
      const s = K.save(), v = o.view, P = o.proj, p = made.sky, U = n => K.at(p, n), scale = FAR_TIERS[plan.tier].size, lod = clamp(Math.log2((plan.site.atlas ?? ATLAS).unit * scale * aim.dist * 2 / P[5] / (o.height || 844)), 0, 4); // 一個畫面點蓋住圖集幾點（一單位 64 點）
      K.begin(made.vao, made.noise, { tex: atlas }); feed(p, plan, aim, o, lod); // 深度照比：貼在最遠處，和天空一樣只補地面、房子沒蓋到的地方（天空是地面之後才畫的）
      gl.uniform4f(U('uR'), ...rect); gl.uniform4f(U('uP'), 1 / P[0], 1 / P[5], P[8] / P[0], P[9] / P[5]); gl.uniformMatrix3fv(U('uW'), false, [v[0], v[4], v[8], v[1], v[5], v[9], v[2], v[6], v[10]]); gl.drawArrays(gl.TRIANGLE_STRIP, 0, 4);
      K.restore(s); last = { draws: 1, q: plan.q, rect, tier: plan.tier }; return 1;
    },
    // 海面更新倒影小圖、天空畫完那一刻叫（已經綁好那張小圖）。沒有事件＝不畫，回 false
    mirror(o) {
      const plan = planOf(o); if (!plan || !plan.site.dir || !made || !atlas) return false; const s = K.save();
      try { made.pool ??= K.build(MIRROR_VS, MIRROR_FS); } catch (e) { broken = String(e?.message ?? e); K.restore(s); return false; }
      K.begin(made.vao, made.noise, { tex: atlas }); gl.disable(gl.DEPTH_TEST); feed(made.pool, plan, aimAt(plan.site, null), o, 3); gl.drawArrays(gl.TRIANGLES, 0, 3); K.restore(s); return true;
    },
  };
}
