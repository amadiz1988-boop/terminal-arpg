// G8L-211 火山爆發那 20 秒（只有畫面，不碰數值）。灰柱、白帽、塵牆預先算好放在 volcano-burst.mp4（3.8 MB），這裡只貼圖。
// 每格：爆發前 1 次小方塊（火口白煙）；爆發中 3～4 次（全畫面一層用一半解析度畫在旁邊 → 火山彈 → 把那一層貼上來 → 鳥、碎葉）；其他時候 0 次，frame() 第一行就回來。
// 貼圖以「從觀賞點看出去的方向」取樣，鏡頭往哪轉都對得上；轉出貼圖範圍，左右一塊接一塊接下去，再照塵牆真正的形狀（繞火口的圓）決定多遠、多矮、到哪裡沒有，所以不用鎖鏡頭、橫式也不破圖。
// 影片工具 g211-volcano/render/movie.py 直接讀這裡的著色器：看到的影片＝遊戲畫面。
import { eyeOf, funnelLevel, kit } from './odin-gfx-funnel.mjs';
import { VOLCANO } from './odin-volcano-hill.mjs';
const NL = JSON.parse('"\\n"'), RAD = Math.PI / 180, clamp = x => Math.min(1, Math.max(0, x)), smooth = (a, b, x) => { const t = clamp((x - a) / (b - a)); return t * t * (3 - 2 * t); };
// 預算時的條件（改了要重算貼圖）。crater 火口、stand 影片機位的主角（格心；不是玩家的站位，站位在 odin-view-camera.mjs）；unit 幾格＝1；base 火口高度的零點；eye、pitch、tan、dist 貼圖鏡頭；mm 火山放大倍率；speed 塵牆每秒幾格
export const PANE = Object.freeze({ map: 'yuno_fild03', crater: Object.freeze([42.5, 369.5]), stand: Object.freeze([77.5, 245.5]), unit: 25, base: 55, eye: -0.4369, pitch: 0.28, tan: 0.684137, dist: 5.7538, mm: 1.45, speed: 10, seconds: 20, src: '/ro/client/weather/volcano-burst.259f89de4c7b85e1.mp4' });
export const HIT = 12.9, STEAM = 300, LEAVE = [20, 23]; // 塵牆到人；爆發前幾秒開始冒白煙；影片播完停在最後一格，這幾秒內淡掉、交給平常的灰柱與落灰
export const HITS = 16; // 打在玻璃上的石子印
export const BURST_TIERS = Object.freeze([Object.freeze({ bombs: 46, birds: 11, bits: 120 }), Object.freeze({ bombs: 32, birds: 9, bits: 70 }), Object.freeze({ bombs: 18, birds: 6, bits: 30 }), Object.freeze({ bombs: 0, birds: 0, bits: 0 })]);
// 爆發後第幾秒（負＝還沒炸）。event.blast＝伺服器給的那一刻（毫秒）
export const burstTime = (event, now) => (event?.kind === 'ashfall' && Number.isFinite(event.blast) ? (now - event.blast) / 1000 : null);
// 塵牆前緣離火口多遠（1＝25 格）：先花 4.4 秒從山坡滾下來加速，6 秒起等速，巨響那一刻正好撞上鏡頭；最後一秒塞滿畫面全靠距離變近
export const VT = 4.4, VD = (PANE.dist + 0.05 - 0.64) / (HIT - 1.6 - VT / 2), ringOf = q => { const t = q - 1.6; return t <= 0 ? 0 : 0.64 + VD * (t < VT ? t * t / VT / 2 : t - VT / 2); };
// 震三次：起爆（地面傳來，比聲音早到）、巨響、大噴發的巨響。at 第幾秒、a 第一下多大（畫面高度的幾成）、tau 衰減、s 多久、f 每秒擺幾下、m 原廠 setQuake 的強度
export const SHOCKS = Object.freeze([{ at: 0.3, a: 0.02, tau: 0.5, s: 1.5, f: 3.2, m: 2.4 }, { at: HIT, a: 0.038, tau: 0.95, s: 2.6, f: 2.4, m: 4 }, { at: 34.9, a: 0.022, tau: 0.7, s: 2, f: 2.5, m: 2.6 }]), RUMBLE = 2.5;
const rumble = q => (q > HIT - RUMBLE && q < HIT ? ((q - HIT) / RUMBLE + 1) ** 2 : 0);
// 高頻細抖交給原廠：每一筆照順序丟給 Legacy Camera.setQuake(start, duration, xAmt, yAmt, zAmt)（毫秒，從爆發算起）。calm＝減少動態，減半
export function burstQuakes(calm = false) {
  const k = calm ? 0.5 : 1, out = [], add = (t, m) => m > 0.05 && out.push([Math.round(t * 1000), 200, m * k, m * k * 1.5, m * k * 0.3]);
  for (const S of SHOCKS) for (let u = 0; u < S.s; u += 0.2) add(S.at + u, S.m * Math.exp(-u / S.tau));
  for (let u = 0; u < RUMBLE; u += 0.25) add(HIT - RUMBLE + u, 1.6 * rumble(HIT - RUMBLE + u + 0.125)); return out.sort((a, b) => a[0] - b[0]);
}
// 低頻大擺：原廠每一格正負輪流跳，做不出一下一下的重擊，這裡只補這個。[左右, 上下, 拉近]，畫面高度的幾成；第一下瞬間到底、頓 0.07 秒再盪。舞台加到鏡頭上（字和按鈕不動）
export function burstShake(q, calm = false) {
  let x = 0, y = 0, z = 0; const w = 2 * Math.PI, e0 = 0.008 * rumble(q);
  for (const S of SHOCKS) { const u = q - S.at; if (!(u > 0 && u < S.s)) continue; const v = Math.max(u - 0.07, 0), e = S.a * smooth(0, 0.03, u) * Math.exp(-v / S.tau) * (1 - smooth(S.s - 0.4, S.s, u)), p = w * S.f * v * (1 - 0.1 * v); y -= e * Math.cos(p); x += 0.6 * e * Math.cos(p * 0.71 + 0.8); z += 1.6 * e; }
  if (q < 0) for (const [L, a] of [[PRE.quakes, 0.004], [PRE.puffs, 0.0025]]) for (const at of L) { const u = q - at - (L === PRE.puffs ? 0.3 : 0); if (u > 0 && u < 2.4) { const e = a * smooth(0, 0.25, u) * Math.exp(-u / 0.8) * (1 - smooth(1.8, 2.4, u)); x += 0.6 * e * Math.sin(w * 3.3 * u); y += e * Math.sin(w * 4.7 * u + 0.6); } } // 前兆的地鳴與小噴：輕輕晃一下
  if (e0 > 0) { x += 0.7 * e0 * Math.sin(w * 3.1 * q + 1); y += e0 * Math.sin(w * 4.3 * q); z += e0; }
  const t = calm ? 0 : 0.0011 * smooth(1, 2.2, q) * (1 - smooth(9.6, 11, q)) * (0.8 + 0.2 * Math.sin(q * 1.9)); // 起爆後到塵牆逼近之間不停的微震（畫面高 0.1～0.2%）；減少動態時關掉
  if (t > 0) { x += t * (0.7 * Math.sin(w * 5.3 * q) + 0.3 * Math.sin(w * 8.1 * q + 2)); y += t * (0.9 * Math.sin(w * 6.1 * q + 1) + 0.45 * Math.sin(w * 9.7 * q)); }
  if (!x && !y && !z) return null; const k = calm ? 0.5 : 1; return [x * k, y * k, z * k];
}
// 塵牆撲過後留下的灰：color（sRGB）、body 身上、ground 地上，0～1。身上怎麼畫由「身上積雪／落塵」那支負責，這裡只給顏色和時間；之後的落灰一直下，地上不退，身上 1 分鐘後慢慢抖掉一半
export function burstCoat(q) { if (!(q > HIT)) return null; return { color: [0.7, 0.68, 0.65], body: 0.55 * smooth(HIT, HIT + 1.6, q) * (1 - 0.5 * smooth(75, 150, q)), ground: 0.5 * smooth(HIT, HIT + 1.2, q) }; }
// 塵牆過後空氣裡還留的淡塵霧（給霧用）：近處幾乎看不到、越遠越濃，十幾秒慢慢散掉
export const burstMist = q => 0.62 * smooth(HIT, HIT + 0.8, q) * (1 - smooth(HIT + 0.8, HIT + 17, q)) ** 1.3;
// 前兆：爆發前 5 分鐘。steam 白煙多濃（0 細～1 粗）、phase 白煙往上飄的進度、puff 這次小噴幾秒大了、n 第幾次、glow 火口紅光、slide 這次落石幾秒大了、gully 哪一條溝
export const PRE = Object.freeze({ quakes: Object.freeze([-290, -215, -172, -138, -101, -76, -57, -38]), puffs: Object.freeze([-78, -59, -40]), slides: Object.freeze([-171, -137.7, -100, -75.5]) });
const ramp = (a, b, x) => clamp((x - a) / (b - a)), area = (a, b, x) => (x < a ? 0 : x < b ? (x - a) ** 2 / (2 * (b - a)) : x - (a + b) / 2), age = (L, q, life) => { for (let i = L.length - 1; i >= 0; i--) if (q >= L[i]) return q - L[i] < life ? [q - L[i], i] : [-1, 0]; return [-1, 0]; };
export function burstPre(q) { const [puff, n] = age(PRE.puffs, q, 24), [slide, gully] = age(PRE.slides, q, 14); return { steam: ramp(-190, -165, q) - 0.85 * ramp(-34, -22, q), phase: 0.13 * q + 0.1 * (area(-190, -165, q) - 0.85 * area(-34, -22, q)), puff, n, glow: q < 0 ? ramp(-95, -70, q) * (1 - 0.65 * ramp(-34, -20, q)) : 0, slide, gully }; }
// 塵把人蓋住多少（給天色、霧用）
export const burstVeil = q => smooth(HIT - 1.5, HIT + 0.1, q) * (1 - 0.75 * smooth(HIT + 0.2, HIT + 2.4, q));

const HEAD = ['#version 300 es', 'precision highp float; precision highp int; precision highp sampler2D;'].join(NL);
const f = x => Number(x).toFixed(6);
// 火口正下方＝原點、1＝25 格、+z＝觀賞點看向火口。uX uY uZ：鏡頭的右、上、前（已乘視角），uE 眼睛
const CAMERA = ['uniform vec3 uX, uY, uZ, uE; uniform vec4 uQ; // uQ (爆發後秒, 塵牆半徑, 塵蓋住人, 整層淡出)',
  `const float MM = ${f(PANE.mm)}, DIST = ${f(PANE.dist)}, EYE = ${f(PANE.eye)}, CP = ${f(Math.cos(PANE.pitch))}, SP = ${f(Math.sin(PANE.pitch))}, TY = ${f(PANE.tan)}, TX = ${f(PANE.tan * 720 / 1560)};`,
  'uint hu(uint x) { x ^= x >> 16; x *= 0x7feb352dU; x ^= x >> 15; x *= 0x846ca68bU; x ^= x >> 16; return x; }', 'float hf(uint x) { return float(hu(x) >> 8) / 16777216.0; }'].join(NL);
// 場景在這一點離眼睛多遠（同一單位）；天空＝1000。FILM＝影片工具直接有距離
const SCENE = ['#ifdef FILM', 'uniform sampler2D G; uniform vec4 uDp; float scene(vec3 r) { return texelFetch(G, ivec2(gl_FragCoord.xy * uDp.xy * vec2(textureSize(G, 0))), 0).a; }', '#else',
  'uniform sampler2D uD; uniform vec4 uDp; uniform vec2 uPz; // (1/寬, 1/高, 有沒有深度, 0)、投影的 [10]、[14]',
  `float scene(vec3 r) { /* r 的前方分量＝1 */ if (uDp.z < 0.5) return 1000.0; float z = texture(uD, gl_FragCoord.xy * uDp.xy).r; return z > 0.99999 ? 1000.0 : uPz.y / (z * 2.0 - 1.0 + uPz.x) * length(r) / ${f(PANE.unit)}; }`, '#endif',
  'uniform vec3 uLit; uniform float uHot; // 天光顏色（白天 1,1,1，傍晚偏橘、夜裡暗）、岩漿紅熱看得多清楚（白天 0.3、傍晚 0.8、夜裡 1）',
  'vec3 tone(vec3 c) { c *= 0.86; return pow(clamp((c * (2.51 * c + 0.03)) / (c * (2.43 * c + 0.59) + 0.14), 0.0, 1.0), vec3(1.0 / 2.2)); }'].join(NL);
export const VEIL_VS = [HEAD, CAMERA, 'uniform vec4 uB; out vec3 vR; // uB 只畫這一塊（螢幕 -1～1）',
  'void main() { vec2 q = mix(uB.xy, uB.zw, vec2(gl_VertexID & 1, gl_VertexID >> 1)); vR = uZ + uX * q.x + uY * q.y; gl_Position = vec4(q, 0.0, 1.0); }'].join(NL);
export const VEIL_FS = [HEAD, CAMERA, SCENE, 'in vec3 vR; out vec4 o; uniform sampler2D uN, uV; uniform vec3 uH; uniform float uTop, uTurn; uniform vec4 uPre, uPuf; // uPre（白煙濃淡、往上飄的進度、紅光、落石第幾條溝）；uPuf（小噴幾秒大、第幾次、落石幾秒大、0）； uTurn 鏡頭有沒有轉出正前方那塊； 雜訊、影片、遠方霧色、鏡頭有沒有抬到貼圖上緣外',
  'vec4 acc; void over(vec3 c, float a) { a = clamp(a, 0.0, 1.0); acc = vec4(acc.rgb * (1.0 - a) + tone(c) * a, 1.0 - (1.0 - acc.a) * (1.0 - a)); }',
  'float n1(vec2 p) { return texture(uN, p).r; }',
  'vec4 pick(vec2 t, vec2 size, vec2 at) { t = clamp(t * size, vec2(2.5), size - 2.5) + at; vec2 S = vec2(1200.0, 1640.0); vec3 c = texture(uV, vec2(t.x, S.y - t.y) / S).rgb; float a = clamp((texture(uV, vec2(t.x + 480.0, S.y - t.y) / S).g - 0.02) / 0.96, 0.0, 1.0); return a < 0.004 ? vec4(0.0) : vec4(min(c * c * 1.6 / a, vec3(1.6)), a); }',
  'float deep(vec2 u, float up) { vec2 t = clamp(u * vec2(240.0, 520.0), vec2(1.0), vec2(239.0, 519.0)) + vec2(960.0, up); float a = texture(uV, vec2(t.x, 1640.0 - t.y) / vec2(1200.0, 1640.0)).g; return a * a * 9.0; }',
  '// 塵牆：看出去的方向 → 貼圖位置。第 n 塊貼圖（0＝正前方那塊，往兩邊一塊接一塊、交疊四成，不鏡射，免得出現對稱的臉）。g 同一段牆在這個方向遠幾倍（遠就矮），m 這個方向有沒有牆',
  'float M_(float ty) { float k = TX * 0.985; return atan(k * CP) + asin(clamp(k * SP / sqrt(1.0 + k * k * CP * CP) * ty, -1.0, 1.0)); }',
  'vec2 wall(vec3 rd, float ring, out float w, out float g, out float m) {',
  '  float R = uQ.y, ty = rd.y / max(length(rd.xz), 1e-4), p = atan(rd.x, rd.z), a = abs(p), M = M_(ty), P = 1.6 * M, n = floor(a / P + 0.5), b = a - n * P; w = 1.0; g = 1.0; m = 1.0;',
  '  float o_ = smoothstep(P - M, M, abs(b)) ; if (n < 0.5) o_ *= uTurn; else if (n < 1.5 && b < 0.0) o_ = 1.0 - (1.0 - o_) * uTurn; if (ring > 0.5) { w = o_; n += sign(b); b -= sign(b) * P; } else if (n < 0.5 && uTurn <= 0.0) b = a; else w = 1.0 - o_;',
  '  if (n > 0.5 || a > M) {',
  '    float near = smoothstep(0.75, 0.98, R / DIST), c = min(a, 1.5708), s = sin(c), q = DIST * sin(b), fa = DIST * cos(c) - sqrt(max(R * R - DIST * DIST * s * s, 0.0)), fb = DIST * cos(b) - sqrt(max(R * R - q * q, 0.0)); g = mix(clamp(fa / max(fb, 0.05), 1.0, 6.0), 1.0, near);',
  '    s += 0.22 * (n1(vec2(ty * 0.35 + 0.2, p * 0.4)) - 0.5) * smoothstep(3.0, 5.0, R); m = max(smoothstep(0.0, 0.07, R / DIST - s) * step(a, 1.5708), smoothstep(0.0, 0.3, (R / DIST - 0.93) * 11.0 - max(a - 1.2, 0.0))); /* 到了以後從兩側繞到背後 */ if (n < 0.5) m = 1.0;',
  '    float h = fract(n * 0.618 + (p < 0.0 ? 0.37 : 0.0)); if (n > 0.5) { ty = ty * mix(0.72, 1.25, h) + 0.1 * (h - 0.5) + 0.12 * (n1(vec2(p * 0.23, 0.7)) - 0.5); if (n > 1.5) b = -b; } // 每塊高低、左右不同，橫式才看不出重複',
  '    ty *= g; M = M_(ty);',
  '  }',
  '  b = clamp(b, -M, M) * (p < 0.0 ? -1.0 : 1.0); float cz = cos(b), ez = cz * CP + ty * SP, v = ez > 0.02 ? (ty * CP - cz * SP) / ez / TY : 3.0; vec2 u = vec2(sin(b) / max(ez, 0.02) / TX, v);',
  '  if (v > 1.0) u = vec2(clamp(u.x, -1.0, 1.0), max(2.0 - v, 0.2)); if (v < -1.0) u.y = -0.7 - abs(mod(-1.0 - v, 0.6) - 0.3); return u * 0.5 + 0.5; // 抬頭、低頭超出去：上下鏡射（低頭那邊來回鏡射，不拉成直條）',
  '}',
  'void main() {',
  '  vec3 rd = normalize(vR), ce = vec3(0.0, 0.8 * MM, 0.0) - uE; float DI = max(length(uE.xz), 0.5), ks = clamp(DIST / DI, 1.0, 1.6); vec2 fw = -uE.xz / DI; vec3 rf = vec3(rd.x * fw.y - rd.z * fw.x, rd.y, dot(rd.xz, fw)); /* 站哪裡都對著火口：rf＝轉成正前方是火口；灰柱貼在火口那一面，近了就大 */ float d = scene(vR), q = uQ.x, off = uQ.w, Rr = 1.7 * MM * max(q, 0.0), B = length(cross(rd, ce)), D = length(ce), sky = step(500.0, d), far = step(DI - 2.8, d), hid = 0.0; acc = vec4(0.0);',
  '  if (q > 0.0 && q < 9.0) {',
  '    float st = 1.0 / (1.0 + 0.3 * Rr), hc = 5.2 * MM; // 震波：天上的雲一圈變白、前緣一道淡弧；山坡上的灰被震起來往下流',
  '    if (sky > 0.5 && rd.y > 0.015) { vec2 p = (uE + rd * ((hc - uE.y) / rd.y)).xz; float in_ = sqrt(max(0.0, Rr * Rr - 17.64 * MM * MM)) - length(p), nf = n1(p * 0.11 + 0.3) * 0.45 + n1(p * vec2(0.33, 0.21) + 0.7) * 0.35 + n1(p * 0.71) * 0.2, ia = in_ + 1.1 * (nf - 0.5); if (Rr > 4.2 * MM && ia > 0.0) over(vec3(1.15) * uLit, min(smoothstep(0.0, 0.16, ia) * exp(-ia / 0.42) * smoothstep(0.34, 0.62, nf) * st * 3.0, 0.85)); }',
  '    float w = 0.05 + 0.022 * Rr, e = (B - Rr) / w, band = dot(rd, ce) > 0.0 && Rr < D ? exp(-e * e) * smoothstep(0.35, 0.9, Rr) * st : 0.0; if (d > 2.5) over(vec3(e < 0.0 ? 1.1 : 0.02) * uLit, band * abs(e) * 0.42); over(vec3(1.25, 1.2, 1.12) * uLit, dot(rd, ce) > 0.0 && Rr > 0.5 && Rr < D ? 0.62 * exp(-e * e * 3.0) * st * smoothstep(0.30, 0.72, n1(rd.xy * 1.1 + 0.1) * 0.6 + n1(rd.xy * 3.7) * 0.4) : 0.0);',
  '    if (sky < 0.5) { vec3 p = uE + rd * d; float g = (length(p - vec3(0.0, 0.8 * MM, 0.0)) - Rr) / (0.07 + 0.03 * Rr); over(vec3(0.62, 0.52, 0.42) * uLit, 0.62 * exp(-g * g) * (1.0 - smoothstep(2.4, 4.2, Rr)) * (0.4 + n1(p.xz * 1.3))); }',
  '    float fl = smoothstep(0.0, 0.1, q) * exp(-q * 1.4) * (0.35 + 0.65 * uHot), m = n1(rd.xy * 0.9 + 0.2) * 0.6 + n1(rd.xy * 2.3) * 0.4; if (q < 4.0 && far > 0.5) acc.rgb += vec3(0.85, 0.33, 0.08) * fl * exp(-B * B / 5.5) * mix(0.55, smoothstep(0.38, 0.66, m), sky) * (1.0 - 0.88 * acc.a);',
  '  }',
  '  if (q > 0.2 && sky < 0.5) { vec3 p = uE + rd * d; float r = length(p.xz) / MM; if (r < 2.2) { float k = smoothstep(0.2, 1.0, q) * (1.0 - 0.7 * smoothstep(4.0, 18.0, q)) * (1.0 - smoothstep(Rr * 0.55, Rr * 1.05, r * MM)) * (1.0 - smoothstep(1.2, 2.2, r)), an = atan(p.x, -p.z), fl = r - q * 0.16, a = n1(vec2(an * 1.1 + 0.25 * r, fl * 0.55)), b = n1(vec2(an * 3.1, fl * 1.25) + 0.3), c = n1(vec2(an * 7.0, fl * 2.6) + 0.6); vec3 s = vec3(0.4, 0.285, 0.175) * (0.62 + 0.85 * (b * 0.6 + c * 0.4)); over(mix(s * uLit, uH, (1.0 - exp(-max(d - 0.6, 0.0) * 0.085)) * 0.95), min(k * smoothstep(0.3, 0.62, a * 0.5 + b * 0.32 + c * 0.18) * 0.95, 0.78)); } }',
  '  if (uQ.y > 2.6 && uQ.y < 6.6 && sky < 0.5) { // 貼地的先鋒塵線：比塵牆早約 2 秒，一條條從腳邊竄過去',
  '    vec3 p = uE + rd * d; float r = length(p.xz) * ks, an = atan(p.x, -p.z), a = r - uQ.y + 0.7 * (n1(vec2(an * 5.0, q * 0.12)) - 0.5), k = (1.0 - smoothstep(0.25, 0.95, a)) * smoothstep(-0.75, 0.0, a) * smoothstep(3.0, 3.6, r) * (1.0 - smoothstep(0.03, 0.10, p.y - uE.y + 0.18) * step(r, 9.0) * (1.0 - smoothstep(2.4, 3.4, d))), t = n1(vec2(an * 11.0, r * 0.55 + q * 0.9)) * 0.6 + n1(vec2(an * 31.0, r * 1.3 + q * 1.7) + 0.3) * 0.4;',
  '    over(mix(vec3(0.50, 0.42, 0.33) * (0.75 + 0.6 * t) * uLit, uH, (1.0 - exp(-max(d - 0.6, 0.0) * 0.085)) * 0.8), 0.9 * k * smoothstep(0.40, 0.66, t + 0.12 * (1.0 - smoothstep(0.0, 0.5, a)))); }',
  '  if (q > 0.0) {',
  '    if (sky < 0.5) over(vec3(0.0), 0.39 * uQ.z);',
  '    float hz = (1.0 - exp(-DIST * 0.06)) * (1.0 - uQ.z) * 0.42; vec3 c = vec3(rf.xy * DI, DIST * rf.z) + vec3(0.0, (uE.y - EYE) * rf.z, 0.0), e = vec3(c.x, c.y * CP - c.z * SP, c.z * CP + c.y * SP); vec2 u = e.xy / max(e.z, 0.02) / vec2(TX, TY) * 0.5 + 0.5, t = (u - vec2(0.04, 0.47)) / vec2(0.92, 0.53);',
  '    if (far > 0.5 && e.z > 0.02 && all(greaterThan(t, vec2(0.0))) && all(lessThan(t, vec2(1.0)))) { vec4 a = pick(t, vec2(480.0, 600.0), vec2(0.0, 1040.0)); over(mix(a.rgb * uLit, uH, hz), a.a * smoothstep(0.0, mix(0.004, 0.16, smoothstep(12.5, 15.0, q)), t.y - 0.05 * smoothstep(12.5, 15.0, q) * n1(u * vec2(1.3, 0.9) + 0.2)) * smoothstep(0.0, 0.03, t.x) * (1.0 - smoothstep(0.97, 1.0, t.x)) * (1.0 - uTop * smoothstep(0.86, 1.0, t.y))); }',
  '    if (q > 13.5 && far > 0.5 && e.z > 0.02 && u.y > 0.3 && u.y < 0.68) { // 塵牆散了以後，山腰還留一圈慢慢爬的殘塵，灰柱是從裡面長出來的',
  '      vec2 k = u * vec2(0.55, 1.0) + vec2(0.0, -q * 0.004); float a = n1(k * 0.9 + 0.13) * 0.5 + n1(k * 2.1 + vec2(q * 0.006, 0.4)) * 0.32 + n1(k * 4.7 + 0.7) * 0.18, b = n1(k * 2.1 + vec2(q * 0.006 - 0.03, 0.44)), y = u.y - 0.5 - 0.16 * (a - 0.5);',
  '      over(mix(vec3(0.44, 0.37, 0.3) * (0.75 + 0.5 * a + 0.8 * (a - b)) * uLit, uH, hz), smoothstep(13.5, 16.0, q) * 0.93 * (1.0 - smoothstep(0.0, 0.1, y)) * smoothstep(-0.17, -0.02, y) * (1.0 - smoothstep(0.3, 0.75, abs(u.x - 0.5))) * smoothstep(0.1, 0.45, a)); }',
  '    float w, g, m; vec4 S = vec4(0.0); for (int i = 0; i < 2; i++) { u = wall(rf, float(i), w, g, m); if (w * m <= 0.0) continue; vec4 a = pick(u, vec2(480.0, 1040.0), vec2(0.0)); if (sky < 0.5 && a.a > 0.0) { float z0 = deep(u, 0.0) * g, z1 = deep(u, 520.0) * g; a.a *= clamp(0.2 + 0.6 * (d - z0) / max(z1 - z0, 0.08), 0.0, 1.0); } a.a *= m * w; S += vec4(a.rgb * a.a, a.a); } if (S.a > 0.0) over(mix(S.rgb / S.a * uLit, uH, hz * far), S.a); hid = S.a;',
  '  }',
  '  if (q < 1.2 && d > DI - 0.1) { // 火口白煙：越高越寬越淡，被風帶歪；前兆期變粗變急，小噴時從裡面竄出一團帶灰的黑煙',
  '    vec3 h = (uE + rd * dot(rd, ce) - ce - uE) / MM; float y = h.y + 0.05, T = uPre.x, bend = 0.16 * y + 0.3 * y * y + 0.06 * sin(y * 4.0 - uPre.y * 5.4035) * y, x = (h.x - bend) / ((0.12 + 0.3 * y + 0.1 * y * y) * (1.0 + 0.75 * T));',
  '    if (y > 0.0 && y < 1.9 && abs(x) < 2.0) { vec2 k = vec2(h.x - bend * 0.6, y * 0.8 - uPre.y); k += (vec2(n1(k * 0.3 + 0.1), n1(k * 0.3 + 0.6)) - 0.5) * 0.18; float so = smoothstep(0.1, 1.3, y), s[2]; for (int i = 0; i < 2; i++) { vec2 c = k + vec2(-0.05, 0.07) * float(i); s[i] = n1(c * 0.42) * 0.5 + n1(c * 0.95 + 0.3) * 0.3 + n1(c * 2.1 + 0.7) * mix(0.2, 0.08, so) + mix(0.0, 0.06, so); }',
  '      float a = 1.0 - pow(1.0 - smoothstep(0.16, mix(0.42, 0.95, so), s[0] + 0.34 + 0.10 * T - 0.62 * x * x - 0.1 * y) * (1.0 - smoothstep(0.5, 1.9, y)) * smoothstep(0.0, 0.07, y) * (1.0 - smoothstep(0.1, 0.7, q)) * mix(0.95, 0.72, so), 1.7);',
  '      over(uLit * mix(vec3(0.42, 0.44, 0.48), vec3(0.97, 0.95, 0.92), clamp(0.55 + (s[0] - s[1]) * mix(3.6, 1.6, so) - 0.12 * x, 0.0, 1.0)), a);',
  '      if (uPre.z > 0.0) { float g = uPre.z * 1.7 * exp(-max(y - 0.13, 0.0) / 0.15 - h.x * h.x * 18.0) * (0.55 + 0.9 * (s[0] - 0.35)) * (0.78 + 0.22 * sin(q * 1.9) * sin(q * 0.83 + 1.0)); g = min(g * mix(1.0, 0.6, dot(uLit, vec3(0.33))), 0.85); acc.rgb = mix(acc.rgb, vec3(0.90, 0.20, 0.04) * acc.a, g); } } // 紅光不是火：是火口底的光照在白煙上',
  '    float s0 = n1(vec2(h.x - bend * 0.6, y * 0.8 - uPre.y) * 0.95 + 0.3) * 0.5 + n1(vec2(h.x - bend * 0.6, y * 0.8 - uPre.y) * 0.42) * 0.5, b = uPuf.x; if (b > 0.0 && y > -0.03 && y < 1.5) { // 小噴：先直直竄上去，再翻成一團團，十幾秒後變淡灰、被風帶走',
  '      float up = 0.08 + 0.88 * (1.0 - exp(-b / 2.1)) + 0.010 * b, w = 0.075 + 0.16 * (1.0 - exp(-b / 2.0)) + 0.007 * b, X = h.x - 0.10 * y - 0.014 * b * y * 2.0, sd = uPuf.y * 1.7, old = smoothstep(4.0, 16.0, b), e[2], F[2];',
  '      for (int i = 0; i < 2; i++) { vec2 c = vec2(X, y) + vec2(-0.016, 0.024) * float(i), v = c * 1.25 - vec2(0.0, up + 0.03 * b) + sd * 0.37; e[i] = (n1(v * 0.9) - 0.5) * 0.50 + (n1(v * 2.1 + 0.3) - 0.5) * 0.36 + (n1(v * 4.6 + 0.6) - 0.5) * 0.22;',
  '        float D = 9.0; for (int j = 0; j < 6; j++) { float t = float(j) / 5.0, R = w * mix(0.62, 1.0, t) * (0.85 + 0.3 * fract(sd + float(j) * 0.618)); vec2 a = vec2((fract(float(j) * 0.618 + sd) - 0.5) * w * mix(0.5, 1.7, t), 0.04 + (up - w * 0.7 - 0.04) * t); D = min(D, length(c - a) / R - 1.0); } F[i] = D - 1.5 * e[i]; } // 一團團圓頭：下面窄、上面兩三顆大的並排',
  '      vec2 wv = vec2(X * 1.0 - 0.25 * y, y * 0.7 - up * 0.7 - 0.05 * b); float wisp = n1(wv * 3.4 + e[0] * 0.5) * 0.55 + n1(wv * 8.3 + 0.4) * 0.45, low = 1.0 - smoothstep(0.10 * up, 0.75 * up, y);',
  '      float core = smoothstep(0.05, -0.30 - 0.5 * old, F[0]), hair = smoothstep(0.55, -0.15, F[0]) * smoothstep(0.36, 0.80, wisp + 0.10 * (0.4 - F[0])), m = max(core * mix(0.93, 0.62, old), 0.55 * hair) * (1.0 - low * smoothstep(0.30, 0.62, s0 + 0.12) * 0.62) * (1.0 - smoothstep(9.0, 24.0, b)) * smoothstep(-0.03, 0.03, y), lt = clamp(0.40 + (F[1] - F[0]) * 1.2 - 0.10 * X / w + 0.18 * smoothstep(0.0, up, y) + 0.25 * (1.0 - core), 0.0, 1.0);',
  '      over(uLit * mix(mix(vec3(0.045, 0.043, 0.044), vec3(0.27, 0.255, 0.24), lt), mix(vec3(0.24, 0.235, 0.235), vec3(0.50, 0.48, 0.46), lt), old), m); }',
  '  }',
  '  if (uPuf.z > 0.0 && sky < 0.5 && d > DI - 2.4) { // 地鳴震落的石頭：順著山溝往下滾，後面拖一道淡塵',
  '    vec3 p = uE + rd * d; float r = length(p.xz) / MM, an = atan(p.x, -p.z), b = uPuf.z, go = 0.42 + 0.40 * b - 0.018 * b * b, a0 = -0.55 + 0.52 * uPre.w + 0.16 * (n1(vec2(go * 0.5, uPre.w * 0.3)) - 0.5), m = 0.0, nn = n1(vec2(an * 2.6, r * 1.5 - b * 0.06)) * 0.5 + n1(vec2(an * 6.5, r * 4.0 - b * 0.10)) * 0.5;',
  '    for (int k = 0; k < 4; k++) { float back = float(k) * 0.16 * min(b, 3.0) / 1.5, c0 = max(go - back, 0.40), R = 0.045 + 0.030 * b + 0.035 * float(k), ac = a0 + 0.05 * sin(float(k) * 2.4 + uPre.w) + 0.12 * (n1(vec2(c0 * 0.6, 0.2)) - 0.5); vec2 g = vec2((an - ac) * r, (r - c0) * 0.8) / R; m = max(m, (1.0 - 0.17 * float(k)) * smoothstep(1.0, 0.15, length(g) - 1.6 * (nn - 0.5))); } // 前頭一團最濃，後面拖幾團越來越淡的',
  '    m *= smoothstep(0.0, 0.5, b) * (1.0 - smoothstep(4.0, 11.0, b)); over(mix(vec3(0.72, 0.55, 0.39) * uLit * (0.6 + 0.85 * nn), uH, 0.18), 0.85 * m); }',
  '  if (q > 0.0 && q < 0.42 && d > DI - 1.5) { vec3 c = vec3(0.0, MM, 0.0) - uE; float b = length(cross(rd, c)) / length(c) * 0.72, k = smoothstep(0.0, 0.05, q) * (1.0 - smoothstep(0.08, 0.42, q)); acc.rgb += (vec3(1.0, 0.78, 0.4) * exp(-b * b * 1500.0) + vec3(0.5, 0.21, 0.06) * exp(-b * b * 110.0)) * k * (1.0 - 0.3 * acc.a); }',
  '  if (uHot > 0.0 && q > 0.0 && q < 13.0 && d > DI - 1.5) { // 灰柱根部的紅熱：剛噴出來的灰還燙，從團塊縫裡透出來，往上、往後都越來越暗',
  '    vec3 h = (uE + rd * dot(rd, ce)) / MM; float y = h.y - 1.0, k = smoothstep(0.02, 0.3, q) * mix(1.0, 0.16, smoothstep(0.6, 3.6, q)) * (1.0 - smoothstep(9.0, 13.0, q)), H = 0.16 + 0.42 * exp(-max(q - 0.6, 0.0) * 0.35), W = 0.16 + 0.30 * max(y, 0.0);',
  '    if (y > -0.12 && y < 1.5) { vec2 u = vec2(h.x * 1.1, y * 0.9 - q * 0.42); u += (n1(u * 0.7 + 0.2) - 0.5) * 0.25; float a = n1(u * 1.2 + 0.1) * 0.5 + n1(u * 2.9 + 0.4) * 0.32 + n1(u * 6.3) * 0.18, g = k * exp(-max(y, 0.0) / H - h.x * h.x / (W * W)) * smoothstep(-0.12, 0.02, y), t = min(max(g - 0.04, 0.0) * (0.12 + 2.1 * smoothstep(0.40, 0.78, a)), 1.15 - 0.45 * smoothstep(0.4, 1.0, q)) * smoothstep(0.0, 0.10 + 0.5 * smoothstep(0.4, 1.2, q), a - 0.22 - 0.25 * abs(h.x) / W) * mix(1.0, acc.a, smoothstep(0.1, 0.35, y)) * (1.0 - 0.8 * hid);',
  '      acc.rgb += uHot * (vec3(0.95, 0.24, 0.05) * t + vec3(0.25, 0.42, 0.14) * t * t * 0.8) * (1.0 - 0.45 * acc.rgb); } }',
  '  if (off < 1.0) { vec2 k = rd.xy / max(rd.z, 0.1) + vec2(-0.05, -0.03) * q; float n = n1(k * 0.45) * 0.55 + n1(k * 1.3 + 0.3) * 0.3 + n1(k * 3.4 + 0.6) * 0.15; n = clamp((n - 0.5) * 2.4 + 0.5 - 0.35 * clamp(rd.y - 0.3, -0.3, 0.6), 0.05, 0.98); off = smoothstep(n - 0.05, n + 0.22, off * 1.3 - 0.05); } // 散掉時被風一塊塊撕開，不是整片變淡',
  '  o = acc * off;', '}'].join(NL);
// 玻璃蒙灰：巨響那一刻糊滿，中間先清、四角最後清
export const GRIME_FS = [HEAD, CAMERA, 'in vec3 vR; out vec4 o; uniform sampler2D uN; uniform vec4 uDp; uniform vec3 uLit;', 'void main() { vec2 u = gl_FragCoord.xy * uDp.xy, c = u - 0.5, p = vec2(u.x * uDp.y / uDp.x, u.y); float q = uQ.x - 12.9, n = texture(uN, mat2(0.8, 0.6, -0.6, 0.8) * p * 0.9).r * 0.42 + texture(uN, mat2(0.6, -0.8, 0.8, 0.6) * p * 2.3 + 0.3).r * 0.34 + texture(uN, p * 6.3 + 0.6).r * 0.24, a = 0.80 * smoothstep(-0.06, 0.05, q) * smoothstep(0.0, 0.62, 2.4 * (n - 0.5) + 0.42 + 1.1 * dot(c, c) - 1.75 * smoothstep(-0.1, 4.6, q + 0.5 * smoothstep(0.1, 0.5, q))); o = vec4(vec3(0.66, 0.565, 0.46) * (0.6 + 0.8 * n) * pow(uLit, vec3(0.45)) * a, a); }'].join(NL);
export const PUT_FS = [HEAD, 'in vec3 vR; out vec4 o; uniform sampler2D uN; uniform vec4 uDp; void main() { o = texture(uN, gl_FragCoord.xy * uDp.xy); }'].join(NL); // 把半解析度那一層貼上來
// 小東西一批畫完，位置全由編號與時間算。uM (火山彈, 鳥, 碎屑, 畫面寬高比)
export const BITS_VS = [HEAD, CAMERA, 'uniform vec3 uLit; uniform float uHot; uniform vec4 uM; uniform vec2 uW; out vec4 vC; out vec2 vP; out float vD; // uW：畫上去的線最少幾分之一畫面',
  'vec2 corner(int c) { return c == 0 || c == 3 ? vec2(-1.0) : c == 1 ? vec2(1.0, -1.0) : c == 5 ? vec2(-1.0, 1.0) : vec2(1.0); }',
  'vec4 clip(vec3 p) { vec3 v = p - uE, z = normalize(uZ); float d = dot(v, z), lx = dot(uX, uX), ly = dot(uY, uY); return vec4(dot(v, uX) / lx, dot(v, uY) / ly, 0.0, d); }',
  'vec3 ahead(vec3 p) { vec2 f = -uE.xz / max(length(uE.xz), 0.5); return uE + vec3(f.y * p.x + f.x * p.z, p.y, f.y * p.z - f.x * p.x); } // 眼前的東西：右、上、往火口幾單位；跟著眼睛，站哪裡都在面前',
  'void hide() { gl_Position = vec4(2.0, 2.0, 2.0, 1.0); vC = vec4(0.0); vP = vec2(0.0); vD = 0.0; }',
  'vec3 fly(uint s, float t) { float a = hf(s + 2u) < 0.55 ? -1.1 + 1.3 * hf(s + 1u) : 0.1 + 0.95 * hf(s + 1u), v = 0.62 + 0.62 * hf(s + 3u); return MM * vec3(v * sin(a * 0.72) * t, 1.02 + v * cos(a * 0.72) * t - 0.15 * t * t, v * (0.45 * hf(s + 4u) - 0.35) * t); }',
  'void main() {',
  '  int NB = int(uM.x) * 8, i = gl_VertexID / 6; vec2 c = corner(gl_VertexID % 6); float q = uQ.x; vP = c;',
  '  if (uM.x < 0.0) { // 石子啪啪打在玻璃上：一點一點的塵印，慢慢淡掉',
  '    uint s = uint(i) * 16u + 77001u; float h = hf(s), t = q - 12.9 + 0.35 - 1.25 * h * h; if (t <= 0.0 || t > 6.0) { hide(); return; }',
  '    float R = (0.022 + 0.05 * hf(s + 1u) * hf(s + 2u)) * (0.55 + 0.45 * smoothstep(0.0, 0.05, t)); gl_Position = vec4(vec2(hf(s + 3u), hf(s + 4u)) * 1.8 - 0.9 + c * R / vec2(uM.w, 1.0), 0.0, 1.0); vD = -1.0 - hf(s + 5u); vC = vec4(vec3(0.74, 0.66, 0.56) * pow(uLit, vec3(0.45)), 0.75 * (1.0 - smoothstep(1.5, 6.0, t))); return;',
  '  }',
  '  if (i < NB) { // 火山彈：每顆拖 8 節煙',
  '    uint s = uint(i / 8) * 16u + 7u; int j = i % 8; float t = q - 1.25 - 1.5 * hf(s); if (t <= 0.0 || fly(s, t).y < 0.25 * MM) { hide(); return; }',
  '    vec4 a = clip(fly(s, max(t - 0.045 * float(j), 0.0))), b = clip(fly(s, max(t - 0.045 * float(j + 1), 0.0))); vec2 A = a.xy / a.w * vec2(uM.w, 1.0), Z = b.xy / b.w * vec2(uM.w, 1.0), n = A - Z; float L = length(n), big = hf(s + 5u); if (a.w < 0.5 || L < 1e-5) { hide(); return; } n /= L;',
  '    float w = (0.0008 + 0.0026 * big * big * big) * (1.0 - 0.06 * float(j)); vec2 P = mix(Z, A, c.y * 0.5 + 0.5) + vec2(-n.y, n.x) * c.x * max(w, uW.x) + n * c.y * w; gl_Position = vec4(P / vec2(uM.w, 1.0), 0.0, 1.0); vD = length(uE.xz) - 2.0;',
  '    vC = vec4(0.23, 0.215, 0.21, 0.92 * pow(1.0 - (float(j) + 0.5 - 0.5 * c.y) / 8.0, 1.5) * (0.55 + 0.45 * big) * min(1.0, w / uW.x)); vC.rgb *= uLit; float T = uHot * clamp(1.15 - 0.13 * t - 0.16 * float(j), 0.0, 1.0); vC.rgb = mix(vC.rgb, mix(vec3(0.75, 0.13, 0.03), vec3(1.0, 0.72, 0.30), T * T), smoothstep(0.05, 0.6, T)); vP.y = 0.0; return; // 石頭是紅的，越飛越暗；後面拖的是灰煙',
  '  }',
  '  i -= NB; int k = i / 2, half_ = i % 2;',
  '  if (k < int(uM.y)) { // 鳥：塵牆掃到樹時驚飛，往鏡頭這邊逃。左右翅各一片',
  '    uint s = uint(k) * 16u + 9001u; float t = q - 9.5 - 0.75 * hf(s); if (t <= 0.0 || t > 2.6) { hide(); return; } float side = k % 4 == 0 ? -1.0 : 1.0, beat = sin(t * (23.0 + 6.0 * hf(s + 5u)) + hf(s) * 6.0) * 0.75, L = 0.012 * (0.8 + 0.4 * hf(s + 4u)), w = float(half_) * 2.0 - 1.0;',
  '    vec3 p = ahead(vec3((0.3 + 0.12 * hf(s + 1u)) * side + (0.1 * hf(s + 2u) - 0.1) * t, 0.02 + 0.05 * hf(s + 3u) + 0.17 * t + 0.03 * t * t, max(1.25 - 0.36 * t, 0.3))); float out_ = c.x * 0.5 + 0.5; vec4 v = clip(p); if (v.w < 0.1) { hide(); return; }',
  '    v.xy += vec2(w * out_ * L, L * (beat * out_ * out_ + 0.12 * sin(out_ * 3.14) + c.y * 0.2 * (1.0 - 0.85 * out_))) / vec2(length(uX), length(uY)); gl_Position = vec4(v.xy / v.w, 0.0, 1.0); vD = 0.0; vC = vec4(vec3(0.17, 0.155, 0.155) * uLit, 1.0); vP = vec2(0.0); return;',
  '  }',
  '  k -= int(uM.y); if (half_ == 1) { hide(); return; }',
  '  uint s = uint(k) * 16u + 40001u; bool twig = k % 5 == 0;',
  '  if (q < 3.0) { // 起爆的震動：腳邊的小石子、枯枝跳兩下',
  '    float t = q - 0.32 - 0.07 * hf(s), v = 0.20 + 0.16 * hf(s + 1u), G = 1.5, T = 2.0 * v / G, w2 = v * 0.45, y = t < T ? v * t - 0.5 * G * t * t : max(w2 * (t - T) - 0.5 * G * (t - T) * (t - T), 0.0); if (t <= 0.0 || t > 1.3) { hide(); return; }',
  '    vec4 v4 = clip(ahead(vec3((hf(s + 2u) - 0.5) * 1.1 + 0.05 * (hf(s + 3u) - 0.5) * min(t, 1.4 * T), -0.176 + y, 0.36 + 1.3 * hf(s + 4u)))); if (v4.w < 0.1) { hide(); return; }',
  '    float R = (twig ? 0.0085 : 0.0038) * (0.6 + 0.8 * hf(s + 5u)) / v4.w, th = hf(s + 7u) * 6.0 + 7.0 * (hf(s + 6u) - 0.5) * min(t, 1.4 * T); vec2 e = c * vec2(1.0, twig ? 0.16 : 0.7) * R; e = vec2(e.x * cos(th) - e.y * sin(th), e.x * sin(th) + e.y * cos(th)) * 1.4;',
  '    gl_Position = vec4(v4.xy / v4.w + e / vec2(uM.w, 1.0), 0.0, 1.0); vD = 0.0; vC = vec4((twig ? vec3(0.30, 0.22, 0.15) : vec3(0.42, 0.36, 0.30)) * (0.6 + 0.5 * hf(s + 1u)) * uLit, 1.0 - smoothstep(0.9, 1.3, t)); return;',
  '  }',
  '  if (k % 4 != 3) { // 被塵牆推著朝鏡頭飛來：速度固定，越近變大越快；大多在巨響前後打到玻璃',
  '    float h = hf(s), t = (q - 12.9 + 1.6 - 1.5 * (1.0 - h * h) + 0.75) / 1.5; if (t <= 0.0 || t >= 1.0) { hide(); return; }',
  '    float z = mix(3.0, 0.10, t); vec2 P = vec2((hf(s + 2u) - 0.5) * 0.62, (hf(s + 3u) - 0.42) * 0.5) / z / vec2(0.5, 1.0) * 0.7 + vec2(0.0, -0.36 * (1.0 - t)); float R = (twig ? 0.011 : k % 3 == 0 ? 0.0055 : 0.0034) * (0.5 + hf(s + 5u)) / z, th = q * 11.0 * (hf(s + 6u) - 0.5) + hf(s + 7u) * 6.0;',
  '    vec2 e = c * vec2(1.0, twig ? 0.10 : 0.62) * R; e = vec2(e.x * cos(th) - e.y * sin(th), e.x * sin(th) + e.y * cos(th)); gl_Position = vec4(P + e / vec2(uM.w, 1.0), 0.0, 1.0); vD = 0.0; vC = vec4((twig ? vec3(0.27, 0.20, 0.13) : vec3(0.36, 0.30, 0.24)) * (0.6 + 0.6 * hf(s + 1u)) * uLit, smoothstep(0.0, 0.15, t) * (1.0 - smoothstep(0.97, 1.0, t))); return;',
  '  }',
  '  // 碎葉、碎土掠過鏡頭；往回吸的風裡短暫倒著走',
  '   float u = q - 12.9, t = u + 0.15 - 0.5 * hf(s); if (t <= 0.0 || u > 2.9) { hide(); return; }',
  '  float go = 1.0 - exp(-t * 1.7) - 0.16 * smoothstep(1.3, 1.9, t) + 0.1 * smoothstep(1.9, 2.7, t), z = 2.6 - 2.35 * go * (0.7 + 0.5 * hf(s + 1u)); if (z < 0.18) { hide(); return; }',
  '  bool leaf = k % 2 == 0; vec2 P = vec2((hf(s + 2u) - 0.5) * 2.6 / z, -0.2 - (hf(s + 3u) - 0.62) * 1.25 / z + 0.05 * sin(t * 2.0) * hf(s + 4u) - 0.033 * t * t); float r = (leaf ? 0.009 : 0.0052) * (0.5 + hf(s + 5u)) / z * 0.55, th = t * 9.0 * (hf(s + 6u) - 0.5) + hf(s + 7u) * 6.0; vec2 e = c * vec2(1.0, 0.45) * r * 1.4; e = vec2(e.x * cos(th) - e.y * sin(th), e.x * sin(th) + e.y * cos(th));',
  '  gl_Position = vec4(P + e / vec2(uM.w, 1.0), 0.0, 1.0); vD = 0.0; vC = vec4((leaf ? vec3(0.42, 0.40, 0.25) : vec3(0.38, 0.31, 0.24)) * (0.6 + 0.5 * hf(s + 1u)) * uLit, min(1.0, (z - 0.18) * 5.0) * (1.0 - smoothstep(2.1, 2.9, u)));',
  '}'].join(NL);
export const BITS_FS = [HEAD, CAMERA, SCENE, 'uniform sampler2D uN; in vec4 vC; in vec2 vP; in float vD; out vec4 o;', 'void main() { if (vD < 0.0) { float r = length(vP), k = -vD * 7.0, n = texture(uN, vP * 0.16 + k).r * 0.6 + texture(uN, vP * 0.55 + k * 1.7).r * 0.4, z = texture(uN, vec2(atan(vP.y, abs(vP.x) + 0.2) * 1.9 + k, k)).r, e = 0.34 + 1.5 * (n - 0.5) + 1.6 * max(z - 0.60, 0.0), b = vC.a * (1.0 - smoothstep(e - 0.12, e + 0.10, r)) * (1.0 - smoothstep(0.8, 1.0, r)) * (0.35 + 0.9 * n); o = vec4(vC.rgb * b, b); return; } vec2 v = abs(vP), w = vP; float a = vC.a * (1.0 - smoothstep(0.78, 1.0, vD == 0.0 ? max(max(v.x, v.y), max((w.x + w.y) * 0.92, (w.y * 0.5 - w.x) * 1.05)) : length(vP))); if (a < 0.004 || (vD > 0.0 && scene(uZ) < vD)) discard; o = vec4(vC.rgb * a, a); }'].join(NL);

const toU = ([x, y]) => { const [cx, cy] = PANE.crater, [sx, sy] = PANE.stand, n = Math.hypot(cx - sx, cy - sy), fx = (cx - sx) / n, fy = (cy - sy) / n; return [x * fy - y * fx, x * fx + y * fy]; }; // 世界的水平方向 → 右、前
// Legacy 的鏡頭矩陣 → 右、上、前（乘好視角）與眼睛，換成貼圖的座標
export function cameraOf(view, proj) {
  const row = i => { const [r, w] = toU([view[i], view[8 + i]]); return [r, -view[4 + i], w]; }, by = (v, s) => v.map(c => c * s), e = eyeOf(view), [ex, ez] = toU([e[0] - PANE.crater[0], e[2] - PANE.crater[1]]);
  return { X: by(row(0), 1 / proj[0]), Y: by(row(1), 1 / proj[5]), Z: by(row(2), -1), E: [ex / PANE.unit, (e[1] - PANE.base) / PANE.unit, ez / PANE.unit] };
}
// 畫面有沒有超出正前方那塊貼圖：0 沒有、1 有（左右、橫式）
export function turnedOf({ X, Y, Z, E = [0, 0, -1] }) {
  let m = 0; const c = Math.cos(PANE.pitch), n = Math.sin(PANE.pitch), D = Math.hypot(E[0], E[2]) || 1, fx = -E[0] / D, fz = -E[2] / D;
  for (const i of [-1, 1]) for (const j of [-1, 1]) { const v = Z.map((z, k) => z + X[k] * i + Y[k] * j), z = (v[0] * fx + v[2] * fz) * c + v[1] * n; m = Math.max(m, z > 0.05 ? Math.abs(v[0] * fz - v[2] * fx) / z / (PANE.tan * 720 / 1560) : 9); }
  return smooth(1.005, 1.08, m);
}
// 火口白煙在螢幕上的範圍；看不到＝null
const PLUME = [[-0.6, 0.7, 0], [3.2, 0.7, 0], [-0.6, 2.95, 0], [3.2, 2.95, 0]], SLOPE = [[-1.6, 0, -2], [2.4, 0, -2]];
export function steamBox({ X, Y, Z, E }, slide = false) { // slide：落石那十幾秒往下多包到山腳
  let b = [1, 1, -1, -1]; const dot = (a, c) => a[0] * c[0] + a[1] * c[1] + a[2] * c[2];
  for (const [x, y, z] of slide ? [...PLUME, ...SLOPE] : PLUME) { const v = [x * PANE.mm - E[0], y * PANE.mm - E[1], z * PANE.mm - E[2]], d = dot(v, Z) / Math.sqrt(dot(Z, Z)); if (d < 0.1) return null; const px = dot(v, X) / dot(X, X) / d, py = dot(v, Y) / dot(Y, Y) / d; b = [Math.min(b[0], px), Math.min(b[1], py), Math.max(b[2], px), Math.max(b[3], py)]; }
  b = [Math.max(b[0], -1), Math.max(b[1], -1), Math.min(b[2], 1), Math.min(b[3], 1)]; return b[2] > b[0] && b[3] > b[1] ? b : null;
}

// 平鋪的雜訊（紅色一格，四邊接得起來）；影片工具用同一張
export const NOISE = 256;
export function burstNoise(n = NOISE) {
  const hash = (x, y, s) => { let h = Math.imul(x, 374761393) ^ Math.imul(y, 668265263) ^ Math.imul(s, 1274126177); h = Math.imul(h ^ (h >>> 13), 1274126177); return ((h ^ (h >>> 16)) >>> 0) / 4294967296; }, a = new Float32Array(n * n), out = new Uint8Array(n * n);
  for (let f = 4, amp = 1; f <= 64; f *= 2, amp /= 2) for (let y = 0; y < n; y++) for (let x = 0; x < n; x++) { const X = x * f / n, Y = y * f / n, i = Math.floor(X), j = Math.floor(Y), p = X - i, q = Y - j, u = p * p * (3 - 2 * p), v = q * q * (3 - 2 * q), at = (k, l) => hash((i + k) % f, (j + l) % f, f); a[y * n + x] += amp * ((at(0, 0) * (1 - u) + at(1, 0) * u) * (1 - v) + (at(0, 1) * (1 - u) + at(1, 1) * u) * v); }
  let m = 0, d = 0; for (const x of a) m += x / a.length; for (const x of a) d += (x - m) ** 2 / a.length; d = Math.sqrt(d); for (let i = 0; i < a.length; i++) out[i] = Math.round(clamp((a[i] - m) / d * 0.17 + 0.5) * 255);
  return out;
}
export const noiseOf = gl => { const t = gl.createTexture(); gl.bindTexture(gl.TEXTURE_2D, t); gl.pixelStorei(gl.UNPACK_FLIP_Y_WEBGL, false); gl.texImage2D(gl.TEXTURE_2D, 0, gl.R8, NOISE, NOISE, 0, gl.RED, gl.UNSIGNED_BYTE, burstNoise()); gl.generateMipmap(gl.TEXTURE_2D); for (const [k, v] of [[gl.TEXTURE_MIN_FILTER, gl.LINEAR_MIPMAP_LINEAR], [gl.TEXTURE_MAG_FILTER, gl.LINEAR], [gl.TEXTURE_WRAP_S, gl.REPEAT], [gl.TEXTURE_WRAP_T, gl.REPEAT]]) gl.texParameteri(gl.TEXTURE_2D, k, v); return t; };

// 影片當貼圖：整支先抓進記憶體再播（iPhone 直接播網址要伺服器支援分段下載，抓好再播就不用）。爆發前 3 分鐘才開始下載；只在有新的一格時傳進顯示卡；時間對齊伺服器的那一刻
export function createReel(gl, { src = PANE.src, document = globalThis.document, fetch = globalThis.fetch, URL = globalThis.URL } = {}) {
  let video = null, url = null, tex = null, fresh = false, shown = false, failed = false, uploads = 0;
  const watch = () => { if (!video) return; fresh = true; video.requestVideoFrameCallback?.(watch); };
  return {
    get ready() { return shown; }, get tex() { return tex; }, diagnostics: () => ({ shown, failed, uploads, at: video?.currentTime ?? null, state: video?.readyState ?? 0 }),
    load() { if (video || failed) return; video = document.createElement('video'); Object.assign(video, { muted: true, playsInline: true, preload: 'auto' }); video.addEventListener('error', () => { failed = true; }); if (video.requestVideoFrameCallback) video.requestVideoFrameCallback(watch); const mine = video; fetch(src).then(r => { if (!r.ok) throw Error(String(r.status)); return r.blob(); }).then(b => { if (video !== mine) return; url = URL.createObjectURL(b); video.src = url; video.load(); }).catch(() => { if (video === mine) failed = true; }); },
    // q：爆發後第幾秒。回傳有沒有圖可以畫。呼叫的人負責還原貼圖綁定
    sync(q, unit) {
      if (!video || failed || video.readyState < 2) return shown;
      const want = Math.min(Math.max(q, 0), PANE.seconds - 0.05), off = want - video.currentTime;
      if (q >= 0 && q < PANE.seconds) { if (Math.abs(off) > 0.25 && !video.seeking) video.currentTime = want; else video.playbackRate = Math.abs(off) > 0.04 ? 1 + Math.sign(off) * 0.08 : 1; if (video.paused) video.play()?.catch?.(() => { video.currentTime = want; }); } // 省電模式不給自動播：改成一格一格跳
      else if (!video.paused) video.pause();
      if (!video.requestVideoFrameCallback) fresh = true;
      if (!fresh && shown) return true;
      gl.activeTexture(gl.TEXTURE0 + unit); if (!tex) { tex = gl.createTexture(); gl.bindTexture(gl.TEXTURE_2D, tex); for (const [k, v] of [[gl.TEXTURE_MIN_FILTER, gl.LINEAR], [gl.TEXTURE_MAG_FILTER, gl.LINEAR], [gl.TEXTURE_WRAP_S, gl.CLAMP_TO_EDGE], [gl.TEXTURE_WRAP_T, gl.CLAMP_TO_EDGE]]) gl.texParameteri(gl.TEXTURE_2D, k, v); } else gl.bindTexture(gl.TEXTURE_2D, tex);
      gl.pixelStorei(gl.UNPACK_FLIP_Y_WEBGL, false); gl.pixelStorei(gl.UNPACK_PREMULTIPLY_ALPHA_WEBGL, false); gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGB, gl.RGB, gl.UNSIGNED_BYTE, video); fresh = false; shown = true; uploads++;
      return true;
    },
    dispose() { if (video) { video.pause(); video.removeAttribute('src'); video.load(); } if (url) URL.revokeObjectURL(url); if (tex) gl.deleteTexture(tex); video = tex = url = null; shown = fresh = failed = false; },
  };
}

// reel 可以換掉（測試用）
export function installBurst({ gl, glState = null, WebGL = null, reel = createReel(gl) }) {
  const K = kit(gl, glState, WebGL), VIDEO = 11; let made = null, broken = null, last = { draws: 0, why: '沒有事件' };
  function prepare() { if (made || broken) return Boolean(made); const s = K.save(); try { made = { veil: K.build(VEIL_VS, VEIL_FS), bits: K.build(BITS_VS, BITS_FS), grime: K.build(VEIL_VS, GRIME_FS), put: K.build(VEIL_VS, PUT_FS), half: null, noise: noiseOf(gl), vao: gl.createVertexArray() }; } catch (e) { broken = String(e?.message ?? e); } K.restore(s); return Boolean(made); }
  // 一半解析度的畫布：貼圖本來就只有 480 寬，看不出差別，每格要算的點剩四分之一
  function halfOf(w, h) {
    if (made.half?.w === w && made.half.h === h) return made.half; if (made.half) { gl.deleteTexture(made.half.tex); gl.deleteFramebuffer(made.half.fb); }
    const tex = gl.createTexture(), fb = gl.createFramebuffer(); gl.activeTexture(gl.TEXTURE0 + 12); gl.bindTexture(gl.TEXTURE_2D, tex); gl.texStorage2D(gl.TEXTURE_2D, 1, gl.RGBA8, w, h);
    for (const [k, v] of [[gl.TEXTURE_MIN_FILTER, gl.LINEAR], [gl.TEXTURE_MAG_FILTER, gl.LINEAR], [gl.TEXTURE_WRAP_S, gl.CLAMP_TO_EDGE], [gl.TEXTURE_WRAP_T, gl.CLAMP_TO_EDGE]]) gl.texParameteri(gl.TEXTURE_2D, k, v);
    gl.bindFramebuffer(gl.FRAMEBUFFER, fb); gl.framebufferTexture2D(gl.FRAMEBUFFER, gl.COLOR_ATTACHMENT0, gl.TEXTURE_2D, tex, 0); return (made.half = { w, h, tex, fb });
  }
  const skip = why => { last = { draws: 0, why }; return 0; };
  return {
    prepare, reel, lost() { made = null; broken = null; }, diagnostics: () => ({ ...last, error: broken, reel: reel.diagnostics?.() }),
    dispose() { if (made) { gl.deleteProgram(made.veil); gl.deleteProgram(made.bits); gl.deleteProgram(made.grime); gl.deleteProgram(made.put); if (made.half) { gl.deleteTexture(made.half.tex); gl.deleteFramebuffer(made.half.fb); } gl.deleteTexture(made.noise); gl.deleteVertexArray(made.vao); } made = null; reel.dispose?.(); },
    // o：{ event, now, map, view, proj, depth, width, height, level, performanceMode, haze（遠方霧色，線性）, light（天光顏色）, hot（紅熱看得多清楚） }
    frame(o) {
      const q = burstTime(o?.event, o?.now); if (q === null || o.map !== PANE.map || q < -STEAM || q > LEAVE[1]) { if (reel.ready && !(q > -STEAM && q < LEAVE[1])) reel.dispose?.(); return skip('不在爆發的時段或地圖'); }
      if (q > -180) reel.load?.(); if (!o.view || !o.proj || !prepare()) return skip('還沒準備好');
      const C = cameraOf(o.view, o.proj), box = q < 0 ? steamBox(C, burstPre(q).slide > 0) : [-1, -1, 1, 1]; if (!box) return skip('看不到火口');
      const T = BURST_TIERS[funnelLevel(o.level, o.performanceMode)] ?? BURST_TIERS[3], s = K.save(), old = glState?.tex2d ? glState.tex2d.get(gl.TEXTURE0 + VIDEO) ?? null : (gl.activeTexture(gl.TEXTURE0 + VIDEO), gl.getParameter(gl.TEXTURE_BINDING_2D)), pictured = reel.sync(q, VIDEO), off = q < 0 ? 1 : 1 - smooth(LEAVE[0], LEAVE[1], q); let draws = 0; const W = o.width || 390, H = o.height || 844;
      const setup = (p, w = W, h = H) => { const U = n => K.at(p, n); gl.useProgram(p); gl.uniform3f(U('uX'), ...C.X); gl.uniform3f(U('uY'), ...C.Y); gl.uniform3f(U('uZ'), ...C.Z); gl.uniform3f(U('uE'), ...C.E); gl.uniform4f(U('uQ'), q, ringOf(q), burstVeil(q), off); gl.uniform1i(U('uD'), 13); gl.uniform4f(U('uDp'), 1 / w, 1 / h, o.depth?.tex ? 1 : 0, 0); gl.uniform2f(U('uPz'), o.proj[10], o.proj[14]); gl.uniform3f(U('uLit'), ...(o.light ?? [1, 1, 1])); gl.uniform1f(U('uHot'), o.hot ?? 0.3); return U; };
      const bits = (bombs, birds, bitsN, count) => { if (!count) return; const U = setup(made.bits); gl.uniform4f(U('uM'), bombs, birds, bitsN, W / H); gl.uniform2f(U('uW'), 1 / H, 0); gl.uniform1i(U('uN'), 12); gl.drawArrays(gl.TRIANGLES, 0, count); draws++; };
      const veil = (w, h) => { const U = setup(made.veil, w, h); gl.activeTexture(gl.TEXTURE0 + VIDEO); gl.bindTexture(gl.TEXTURE_2D, reel.tex ?? made.noise); gl.uniform1i(U('uN'), 12); gl.uniform1i(U('uV'), VIDEO); gl.uniform4f(U('uB'), ...box); gl.uniform3f(U('uH'), ...(o.haze ?? [0.62, 0.68, 0.74])); const top = C.Z.map((v, i) => v + C.Y[i]); { const P = burstPre(q); gl.uniform4f(U('uPre'), P.steam, P.phase + (o.event.blast / 1000 % VOLCANO.turn) * 0.13, P.glow, P.gully); /* 白煙接著平時那一縷往上飄（odin-view-volcano.mjs uUp） */ gl.uniform4f(U('uPuf'), P.puff, P.n, P.slide, 0); } gl.uniform1f(U('uTurn'), turnedOf(C)); gl.uniform1f(U('uTop'), smooth(0, 0.08, Math.atan2(top[1], Math.hypot(top[0], top[2])) - PANE.pitch - Math.atan(PANE.tan))); gl.drawArrays(gl.TRIANGLE_STRIP, 0, 4); draws++; };
      let half = null; if (q >= 0 && pictured) { // 在同一格搬深度之後、畫上去之前做，手機不會多切一次畫布
        const was = glState ? glState.fb ?? null : gl.getParameter(gl.FRAMEBUFFER_BINDING), w = Math.ceil(W / 2), h = Math.ceil(H / 2); half = halfOf(w, h); K.begin(made.vao, made.noise, o.depth); gl.disable(gl.DEPTH_TEST); gl.disable(gl.BLEND);
        gl.bindFramebuffer(gl.FRAMEBUFFER, half.fb); gl.invalidateFramebuffer(gl.FRAMEBUFFER, [gl.COLOR_ATTACHMENT0]); gl.viewport(0, 0, w, h); veil(w, h); if (q > HIT - 0.1 && q < HIT + 7) { const U = setup(made.grime, w, h); gl.uniform1i(U('uN'), 12); gl.uniform4f(U('uB'), -1, -1, 1, 1); gl.enable(gl.BLEND); gl.blendFunc(gl.ONE, gl.ONE_MINUS_SRC_ALPHA); gl.drawArrays(gl.TRIANGLE_STRIP, 0, 4); draws++; } gl.bindFramebuffer(gl.FRAMEBUFFER, was); gl.viewport(0, 0, W, H);
      }
      K.begin(made.vao, made.noise, o.depth); gl.disable(gl.DEPTH_TEST);
      if (q < 0) veil(W, H); if (q > 1.2 && q < 9) bits(T.bombs, 0, 0, T.bombs * 48); // 火山彈在灰柱後面，先畫
      if (half) { const p = made.put; gl.useProgram(p); gl.activeTexture(gl.TEXTURE0 + 12); gl.bindTexture(gl.TEXTURE_2D, half.tex); gl.uniform1i(K.at(p, 'uN'), 12); gl.uniform4f(K.at(p, 'uDp'), 1 / W, 1 / H, 0, 0); gl.uniform4f(K.at(p, 'uB'), -1, -1, 1, 1); gl.drawArrays(gl.TRIANGLE_STRIP, 0, 4); draws++; gl.bindTexture(gl.TEXTURE_2D, made.noise); }
      if ((q > 0.3 && q < 1.8) || (q > 9.4 && q < 16)) bits(0, T.birds, T.bits, (T.birds + T.bits) * 12); if (T.bits && q > HIT - 0.4 && q < HIT + 7) bits(-1, 0, 0, HITS * 6);
      gl.activeTexture(gl.TEXTURE0 + VIDEO); gl.bindTexture(gl.TEXTURE_2D, old); K.restore(s); last = { draws, q, pictured }; return draws;
    },
  };
}
