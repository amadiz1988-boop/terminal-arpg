// G8L-211 雷暴互動的畫面：身上的藍火花、從雲到地的閃電、落點的亮光、往外射的影子、焦痕與煙、整片天亮一下。時間表與規則在 odin-weather-storm.mjs。
// 雷劫（tribAt）：頭頂旋轉的雷雲、天色壓暗、腳下的陣、浮起的碎石、天雷柱與纏著它的兩道雷、往外掃的衝擊環、挨過的人雷光纏身。
// 不下載圖片；雷雲用一張開場算好的 128×128 雜訊。四角的位置全部在頂點著色器用編號算；閃電的折線一次閃光只算一次、只送一次。沒有東西要畫就一個指令都不送。
// 真實依據（看過畫面的）：慢動作與黃昏兩支影片都是一條幾乎沒有分岔的白線、佔滿天空高度、外面一圈紫；多數閃光只亮一側。網址在 PR。
import { hash32 } from './odin-gfx-sky.mjs';
import { STORM, boltOf, coilOf, flashOf, heightOf, momentOf, omenAt, tribAt } from './odin-weather-storm.mjs';

const NL = JSON.parse('"\\n"'); // a line break the stage bundler does not fold into a literal one (odin-dof.mjs)
export const MAX_PEOPLE = 24, MAX_SCARS = 3;
// 平衡器四級：每個人幾條火花、幾團煙、要不要影子。第 4 級整組不畫
export const TIERS = Object.freeze([Object.freeze({ sparks: 14, smoke: 9, shadow: true, rocks: 56, veins: 1 }), Object.freeze({ sparks: 10, smoke: 6, shadow: true, rocks: 30, veins: 1 }), Object.freeze({ sparks: 6, smoke: 0, shadow: false, rocks: 0, veins: 0 })]);
export const PART = Object.freeze({ scorch: 0, light: 1, shadow: 2, smoke: 3, spark: 4, sky: 5, cloud: 6, rune: 7, pillar: 8, ring: 9, rock: 10 });
const CLOUD_Y = 15; // 雷雲離地幾格
const VS = [
  '#version 300 es',
  'precision highp float; precision highp int;',
  'uniform mat4 uMV, uP; uniform int uPart, uEach; uniform vec4 uAt[24], uBody[24]; // 人：(x, 高, z, 火花多強)、(半寬, 身高, 種子, 0)',
  'uniform float uAura[24]; uniform vec4 uTrib; // 雷光纏身；雷劫 (雲聚幾成, 越打越烈, 安靜, 雲破開)',
  'uniform vec4 uHit, uLift; uniform vec4 uK; // 落點 (x, 高, z, 半徑)；四個角的地面高度；(秒, 強度, 種子, 畫面寬÷高)',
  'out vec2 vQ; out vec4 vC;',
  'float h1(float n) { return fract(sin(n * 12.9898) * 43758.5453); }',
  'void main() {',
  '  int c = gl_VertexID % 6, id = gl_VertexID / 6; int k = c == 0 || c == 3 ? 0 : c == 1 ? 1 : c == 2 || c == 4 ? 2 : 3;',
  '  vec2 q = vec2(k == 1 || k == 2 ? 1.0 : -1.0, k >= 2 ? 1.0 : -1.0); vQ = q; vC = vec4(1.0, 0.0, 0.0, 0.0);',
  '  if (uPart == 5) { gl_Position = vec4(q, 0.0, 1.0); return; }',
  '  if (uPart == 6) { gl_Position = uP * uMV * vec4(uHit.x + q.x * uHit.w, -uHit.y, uHit.z + q.y * uHit.w, 1.0); return; } // 頭頂那一大片雲',
  '  if (uPart == 8) { vec4 b = uMV * vec4(uHit.x, -uHit.y, uHit.z, 1.0), t = uMV * vec4(uHit.x, -(uHit.y + 40.0), uHit.z, 1.0), v = q.y < 0.0 ? b : t; vec2 d = normalize(t.xy - b.xy + vec2(0.0, 1e-4)); v.xy += vec2(-d.y, d.x) * q.x * uHit.w; if (q.y < 0.0) v.xy -= d * uHit.w * 0.25; v.z += 0.3; gl_Position = uP * v; return; } // 天雷柱：永遠側面對著鏡頭',
  '  if (uPart == 10) { // 碎石：安靜那幾秒從地上浮起來，雷一落往外炸開',
  '    float s = float(id) * 1.31 + uK.z, a = 6.2832 * h1(s), r = 1.2 + 5.0 * sqrt(h1(s + 1.0)), rise = uTrib.z * uTrib.z * (0.4 + 3.2 * h1(s + 2.0)), out_ = uK.x > 0.0 ? 1.0 - exp(-uK.x * 3.0) : 0.0; if (uK.x > 1.2) { gl_Position = vec4(2.0, 2.0, 2.0, 1.0); return; }',
  '    r += out_ * (4.0 + 5.0 * h1(s + 3.0)); rise = uK.x > 0.0 ? max(0.0, 0.4 + 3.2 * h1(s + 2.0) + uK.x * 4.0 - 9.0 * uK.x * uK.x) : rise + 0.12 * uTrib.z * sin(uK.w * 3.0 + s); vec3 w = vec3(uHit.x + cos(a) * r, uHit.y + 0.08 + rise, uHit.z + sin(a) * r); float z = (0.05 + 0.13 * h1(s + 4.0)) * smoothstep(0.0, 0.25, uTrib.z + step(0.001, uK.x)), g = s + uK.w * (h1(s + 5.0) - 0.5) * 4.0;',
  '    gl_Position = uP * (uMV * vec4(w.x, -w.y, w.z, 1.0) + vec4(mat2(cos(g), sin(g), -sin(g), cos(g)) * q * vec2(1.0, 0.7) * z, 0.0, 0.0)); vC = vec4(1.0 - smoothstep(0.7, 1.2, uK.x), h1(s + 6.0), 0.0, 0.0); return; }',
  '  if (uPart <= 1 || uPart == 7 || uPart == 9) { gl_Position = uP * uMV * vec4(uHit.x + q.x * uHit.w, -(uLift[k] + 0.03), uHit.z + q.y * uHit.w, 1.0); gl_Position.z -= 0.0006 * gl_Position.w; return; }',
  '  if (uPart == 2) { // 影子：從腳底往落點的反方向射出去，越遠的人拖得越長、越淡',
  '    vec4 A = uAt[id], B = uBody[id]; vec2 d = A.xz - uHit.xz; float n = length(d); d = n > 0.05 ? d / n : vec2(0.0, 1.0);',
  '    float far = min(6.0, 1.4 + n * 0.45), t = q.y * 0.5 + 0.5; vec2 p = A.xz + d * (t * far - 0.15) + vec2(-d.y, d.x) * q.x * B.x * mix(0.75, 1.35, t);',
  '    gl_Position = uP * uMV * vec4(p.x, -(A.y + 0.05), p.y, 1.0); gl_Position.z -= 0.0006 * gl_Position.w; vC = vec4(uK.y * exp(-n * 0.07), 0.0, 0.0, 0.0); return;',
  '  }',
  '  if (uPart == 3) { // 焦痕冒的煙（也是雨打在熱地上的水氣）：一團一團往上飄、變大、變淡',
  '    float r = h1(float(id) + uK.z), t = uK.x - r * 3.5, life = 3.4 + 2.0 * h1(float(id) * 3.1 + uK.z); if (t < 0.0 || t > life) { gl_Position = vec4(2.0, 2.0, 2.0, 1.0); return; }',
  '    float u = t / life, a = 6.2832 * h1(float(id) * 7.7 + uK.z); vec3 w = vec3(uHit.x + cos(a) * 0.5 + u * 1.2, uHit.y + 0.3 + t * 0.85, uHit.z + sin(a) * 0.5);',
  '    gl_Position = uP * (uMV * vec4(w.x, -w.y, w.z, 1.0) + vec4(q * (0.35 + 1.3 * u), 0.0, 0.0)); vC = vec4(uK.y * smoothstep(0.0, 0.12, u) * (1.0 - u) * (1.0 - u), float(id), 0.0, 0.0); return;',
  '  }',
  '  int who = id / uEach, i = id % uEach; vec4 A = uAt[who], B = uBody[who]; float au = uAura[who]; A.w = max(A.w, au * 0.85); if (A.w <= 0.01) { gl_Position = vec4(2.0, 2.0, 2.0, 1.0); return; }',
  '  if (i == 0) { gl_Position = uP * (uMV * vec4(A.x, -(A.y + B.y * 0.8), A.z, 1.0) + vec4(q * vec2(0.95, 1.15) * B.y * 0.7, 0.05, 0.0)); vC = vec4(A.w * (0.85 + 0.15 * sin(uK.x * 9.0 + B.z)) * (1.0 + 1.2 * au), 1.0, 0.0, au); return; } // 身上一圈淡淡的光',
  '  float beat = floor(uK.x * 16.0 + float(i) * 0.37), s = float(i) * 1.7 + B.z * 3.3 + beat * 5.1; if (h1(s) > 0.25 + 0.75 * A.w) { gl_Position = vec4(2.0, 2.0, 2.0, 1.0); return; } // 一秒換 16 次：劈啪',
  '  float side = h1(s + 1.0) * 2.0 - 1.0, high = 1.0 - abs(side) * 0.3 - 0.12 * h1(s + 2.0); if (au > 0.05) high = mix(high, h1(s + 7.0), 0.8); vec2 from = vec2(side * B.x * 0.95, B.y * high), way = normalize(vec2(side * 1.1 + h1(s + 3.0) * 0.8 - 0.4, 0.9)); // 從頭頂、肩膀、武器尖往外',
  '  float len = (0.16 + 0.34 * h1(s + 4.0)) * (0.5 + 0.7 * A.w), wide = 0.035; vec4 v = uMV * vec4(A.x, -A.y, A.z, 1.0); vec3 up = (uMV * vec4(0.0, -1.0, 0.0, 0.0)).xyz; up = normalize(vec3(up.xy, 0.0) + vec3(0.0, 1e-4, 0.0));',
  '  vec2 p = from + way * (q.y * 0.5 + 0.5) * len + vec2(-way.y, way.x) * q.x * wide * 2.2; v.xyz += up * p.y + vec3(p.x, 0.0, 0.12); gl_Position = uP * v; vC = vec4(A.w, 0.0, h1(s + 5.0), au);',
  '}',
].join(NL);
// 輸出一律 (顏色 × 濃度, 蓋掉幾成)：蓋掉 0＝疊亮（光）、1＝蓋上去（焦痕、影子、煙），同一個混色就能畫完
const FS = [
  '#version 300 es',
  'precision highp float; precision highp int; in vec2 vQ; in vec4 vC; out vec4 o; uniform int uPart; uniform vec4 uK, uSide, uTrib; uniform sampler2D uNoise; uniform vec3 uVeil;',
  'float h2(vec2 p) { return fract(sin(dot(p, vec2(127.1, 311.7))) * 43758.5453); }',
  'float n2(vec2 p) { vec2 i = floor(p), f = fract(p); f = f * f * (3.0 - 2.0 * f); return mix(mix(h2(i), h2(i + vec2(1, 0)), f.x), mix(h2(i + vec2(0, 1)), h2(i + vec2(1, 1)), f.x), f.y); }',
  'void main() {',
  '  float r = length(vQ), a; vec3 c;',
  '  if (uPart == 0) { // 焦痕：中間燒黑，往外一條條細枝（草地被雷打過的樣子），剛打完中間還紅',
  '    float th = atan(vQ.y, vQ.x), g = n2(vec2(cos(th), sin(th)) * 5.0 + uK.z), k = n2(vec2(cos(th), sin(th)) * 9.0 + uK.z * 3.0), ray = pow(1.0 - abs(2.0 * n2(vec2(cos(th), sin(th)) * (4.5 + 0.5 * r) + 0.5 * n2(vQ * 7.0) + uK.z) - 1.0), 7.0) * (1.0 - smoothstep(0.1, 0.35 + 0.6 * k, r));',
  '    a = max((1.0 - smoothstep(0.03, 0.24 + 0.2 * g, r)), 0.75 * ray) * (0.75 + 0.35 * n2(vQ * 13.0)) * uK.y; float hot = exp(-uK.x * 0.9) * smoothstep(0.45, 0.8, n2(vQ * 12.0 + uK.z) + 0.25 * (1.0 - smoothstep(0.0, 0.2, r))) * (1.0 - smoothstep(0.08, 0.3, r)); o = vec4(vec3(0.035, 0.03, 0.03) * a + mix(vec3(1.0, 0.42, 0.16), vec3(0.75, 0.45, 1.25), step(1.5, uK.w)) * (hot + step(1.5, uK.w) * 1.5 * ray * exp(-uK.x * 0.16) * (0.7 + 0.3 * sin(uK.x * 3.0 + r * 9.0))) * uK.y, clamp(a * 0.86, 0.0, 0.92)); }',
  '  else if (uPart == 1) { a = uK.y * (exp(-r * r * 90.0) * 0.8 + 0.5 * pow(max(1.0 - r, 0.0), 2.0)); o = vec4(mix(vec3(0.66, 0.74, 1.0), vec3(0.86, 0.68, 1.0), uTrib.y) * a, 0.0); }',
  '  else if (uPart == 2) { float t = vQ.y * 0.5 + 0.5; a = vC.x * (1.0 - smoothstep(0.35, 1.0, abs(vQ.x))) * smoothstep(0.0, 0.05, t) * pow(1.0 - t, 0.8); o = vec4(vec3(0.01, 0.012, 0.03) * a, a); }',
  '  else if (uPart == 3) { a = vC.x * (1.0 - smoothstep(0.1, 1.0, r)) * (0.35 + 0.9 * n2(vQ * 1.7 + vC.y * 7.0 + uK.x * 0.15)); o = vec4(vec3(0.5, 0.52, 0.56) * a, a); }',
  '  else if (uPart == 4) { if (vC.y > 0.5) { a = vC.x * 0.26 * pow(max(1.0 - r, 0.0), 2.0); o = vec4(mix(vec3(0.3, 0.45, 1.0), vec3(1.0, 0.62, 0.9), vC.w) * a, 0.0); }',
  '    else { float t = vQ.y * 0.5 + 0.5, x = abs(vQ.x + 0.55 * sin(t * 9.0 + vC.z * 6.28)); a = vC.x * ((1.0 - smoothstep(0.0, 0.4, x)) + 0.5 * exp(-x * 3.0)) * (1.0 - smoothstep(0.75, 1.0, abs(vQ.x))) * (1.0 - t * t); o = vec4(mix(mix(vec3(0.25, 0.4, 1.0), vec3(1.0, 0.6, 0.25), vC.w * step(0.5, vC.z)), vec3(0.92, 0.92, 1.0), (1.0 - smoothstep(0.0, 0.35, x))) * a, 0.0); } }',
  '  else if (uPart == 6) { // 雷雲：往中間捲的雲盤，雲眼留空。內緣被天光照亮，雲裡有慢慢亮起又暗掉的雷絲（不閃）',
  '    vec2 p = vQ * 46.0; float R = length(p), eye = mix(5.5, 48.0, uTrib.w), tw = 1.9 * log(R + 1.5) + uK.x * 0.16, c1 = cos(tw), s1 = sin(tw); vec2 k = mat2(c1, s1, -s1, c1) * p, in_ = -k / max(R, 0.1);',
  '    float n = texture(uNoise, k * 0.021).r, m = texture(uNoise, k * 0.057 + uK.x * 0.006).g, d = 0.62 * n + 0.38 * m, l = 0.62 * texture(uNoise, (k + in_ * 2.2) * 0.021).r + 0.38 * m, arm = 0.5 + 0.5 * sin(atan(k.y, k.x) * 3.0);',
  '    float body = smoothstep(0.3, 0.62, d + 0.16 * arm + 0.012 * min(R, 24.0)) * smoothstep(eye, eye + 6.0, R + 5.0 * (d - 0.5)) * (1.0 - smoothstep(36.0, 46.0, R)); a = body * uTrib.x * uK.y;',
  '    float lit = clamp((d - l) * 4.0 + 0.35, 0.0, 1.0), rim = exp(-max(R - eye, 0.0) * 0.13); c = mix(vec3(0.035, 0.035, 0.07), vec3(0.24, 0.22, 0.36), lit) + mix(vec3(0.16, 0.2, 0.5), vec3(0.5, 0.2, 0.52), uTrib.y) * rim * (0.35 + lit) * (0.7 + 0.8 * uTrib.z);',
  '    if (uK.w > 0.5) { float v1 = texture(uNoise, k * 0.034 + 0.3).g, v2 = texture(uNoise, k * 0.013 - 0.2).r, vein = pow(1.0 - abs(2.0 * v1 - 1.0), 26.0), patch_ = smoothstep(0.55, 0.8, 0.5 + 0.5 * sin(uK.x * 1.3 + v2 * 26.0)); c += mix(vec3(0.5, 0.6, 1.3), vec3(1.1, 0.5, 1.2), uTrib.y) * (vein * 1.5 + 0.16) * patch_ * (0.45 + 0.9 * uTrib.y); }',
  '    c += vec3(0.7, 0.62, 1.0) * uK.z * (0.35 + lit) * (0.3 + 0.7 * rim); float core = step(0.9, uK.y) * uTrib.x * (1.0 - uTrib.w) * exp(-R * R / (eye * eye * 0.5)) * (0.25 + 0.5 * uTrib.y + 0.9 * uTrib.z); o = vec4(c * a + mix(vec3(0.3, 0.42, 1.0), vec3(0.95, 0.6, 1.0), uTrib.y) * core, a); }', // 雲眼深處透出來的光
  '  else if (uPart == 7) { // 陣：小的只有一圈往內收；最後那道是轉動的八卦陣',
  '    float th = atan(vQ.y, vQ.x), w = 0.018, z = uK.w > 1.5 ? 1.0 : 0.0; a = (1.0 - smoothstep(0.0, w, abs(r - mix(1.0, 0.35, uK.x) * 0.95))) * (1.0 - z);',
  '    if (z > 0.5) { a = (1.0 - smoothstep(0.0, w, abs(r - 0.95))) + 0.7 * (1.0 - smoothstep(0.0, w, abs(r - 0.88))) + (1.0 - smoothstep(0.0, w, abs(r - 0.42))); float g = th + uK.z * 0.35, sec = floor(g / 0.7854), u = (fract(g / 0.7854) - 0.5) * 0.7854 * r, bar = (r - 0.5) / 0.115, row = floor(bar), id = mod(sec + 16.0, 8.0);',
  '      if (row >= 0.0 && row < 3.0) { float whole = mod(floor(id / exp2(row)), 2.0), b = (1.0 - smoothstep(0.24, 0.3, abs(fract(bar) - 0.5))) * (1.0 - smoothstep(0.135, 0.15, abs(u))); a += b * (whole > 0.5 ? 1.0 : smoothstep(0.016, 0.03, abs(u))); }',
  '      float t2 = th - uK.z * 0.5; a += 0.55 * (1.0 - smoothstep(0.0, 0.03, abs(abs(sin(t2 * 12.0)) - 0.0) * r * 0.2)) * step(0.88, r) * step(r, 0.95); vec2 y = mat2(cos(uK.z * 0.5), sin(uK.z * 0.5), -sin(uK.z * 0.5), cos(uK.z * 0.5)) * vQ / 0.36; float yy = length(y); if (yy < 1.0) { float s = y.x > 0.0 ? 1.0 : 0.0; if (length(y - vec2(0.0, 0.5)) < 0.5) s = 1.0; if (length(y + vec2(0.0, 0.5)) < 0.5) s = 0.0; if (length(y - vec2(0.0, 0.5)) < 0.14) s = 0.0; if (length(y + vec2(0.0, 0.5)) < 0.14) s = 1.0; a += 0.8 * s; } }',
  '    float glow = 0.22 * exp(-abs(r - 0.92) * 9.0) * step(r, 1.0) * (1.0 - smoothstep(0.96, 1.0, r)); a = (min(a, 1.2) + glow) * uK.y; o = vec4(mix(vec3(0.45, 0.6, 1.25), vec3(1.15, 0.72, 1.0), z * 0.75) * a, 0.35 * a * z); }',
  '  else if (uPart == 8) { // 天雷柱：白熱的芯、紫色的邊、往下衝的紋路',
  '    float x = abs(vQ.x), y = vQ.y * 0.5 + 0.5, f = texture(uNoise, vec2(vQ.x * 0.35, y * 1.6 + uK.x * 2.6)).g, e = x + (f - 0.5) * 0.34, foot = smoothstep(0.0, 0.012, y - 0.036 * (1.0 - sqrt(max(0.0, 1.0 - x * x * 7.7)))); a = uK.y * foot; float core = 1.0 - smoothstep(0.1, 0.34, e / max(uK.z, 0.05)), halo = pow(max(1.0 - x, 0.0), 2.5);',
  '    o = vec4((vec3(1.05, 1.0, 1.08) * core + vec3(0.62, 0.32, 1.1) * halo * (0.4 + 0.75 * f)) * a, 0.55 * core * a); }',
  '  else if (uPart == 9) { float e = r - 0.9, n = textureLod(uNoise, vec2(atan(vQ.y, vQ.x) * 0.477465, r * 0.6), 0.0).g; a = uK.y * ((1.0 - smoothstep(0.0, 0.05, abs(e + 0.06 * (n - 0.5)))) + 0.45 * (1.0 - smoothstep(0.0, 0.55, -e)) * step(e, 0.0) * n); o = vec4(vec3(0.72, 0.6, 1.15) * a, 0.2 * a); }',
  '  else if (uPart == 10) { a = vC.x * step(abs(vQ.x) + abs(vQ.y) * 0.8, 1.05); o = vec4((mix(vec3(0.1, 0.09, 0.12), vec3(0.24, 0.21, 0.26), vC.y) + vec3(0.42, 0.26, 0.8) * (1.0 - smoothstep(-0.9, 0.1, vQ.y))) * a, a); }',
  '  else { vec2 d = (vQ - uSide.xy) * vec2(uK.w, 1.0); a = uK.y * mix(1.0, exp(-dot(d, d) * mix(0.8, 1.5, uSide.w)), uSide.z); float dark = uVeil.x * (0.72 + 0.28 * smoothstep(0.2, 1.2, length(vQ))), k = a * (uSide.w > 0.5 ? 0.5 : 0.25); o = vec4(vec3(0.76, 0.75, 1.0) * a + mix(vec3(0.05, 0.05, 0.13), vec3(0.15, 0.04, 0.13), uVeil.y) * dark, 1.0 - (1.0 - k) * (1.0 - dark)); } // 近的整片白裡帶紫；弱的只亮一側',
  '}',
].join(NL);
const BOLT_VS = [
  '#version 300 es',
  'precision highp float; layout(location = 0) in vec3 a_; layout(location = 1) in vec4 b; // 起點；終點＋粗細',
  'uniform mat4 uMV, uP; uniform vec4 uHit; uniform vec3 uV; uniform float uSpin; out vec2 vP; flat out vec2 vL;',
  'void main() {',
  '  int c = gl_VertexID % 6; vec2 q = vec2(c == 1 || c == 2 || c == 4 ? 1.0 : -1.0, c == 2 || c == 4 || c == 5 ? 1.0 : -1.0);',
  '  float cs = cos(uSpin), sn = sin(uSpin); vec3 a = a_, B_ = b.xyz; a.xz = mat2(cs, sn, -sn, cs) * a.xz; B_.xz = mat2(cs, sn, -sn, cs) * B_.xz;',
  '  vec4 A = uP * uMV * vec4(uHit.x + a.x, -(uHit.y + a.y), uHit.z + a.z, 1.0), B = uP * uMV * vec4(uHit.x + B_.x, -(uHit.y + B_.y), uHit.z + B_.z, 1.0);',
  '  if (A.w < 0.5 || B.w < 0.5) { gl_Position = vec4(2.0, 2.0, 2.0, 1.0); return; }',
  '  vec2 s = uV.xy * 0.5, pa = A.xy / A.w * s, pb = B.xy / B.w * s, d = pb - pa; float n = max(length(d), 1e-3); d /= n; float w = uV.z * (0.35 + 0.65 * b.w) * 11.0; // 半寬（像素）：裡面是白線，外面是紫暈',
  '  vec4 E = q.y < 0.0 ? A : B; vec2 off = (d * q.y + vec2(-d.y, d.x) * q.x) * w; gl_Position = vec4(E.xy + off / s * E.w, E.zw); vP = vec2(q.x, q.y < 0.0 ? -1.0 : n / w + 1.0); vL = vec2(n / w, b.w);',
  '}',
].join(NL);
const BOLT_FS = [
  '#version 300 es',
  'precision highp float; in vec2 vP; flat in vec2 vL; out vec4 o; uniform float uPower;',
  'void main() { float d = length(vec2(vP.x, vP.y - clamp(vP.y, 0.0, vL.x))); if (d >= 1.0) discard; // 到線段的距離；相鄰兩段取最亮，接頭不會疊出亮點',
  '  float glow = pow(1.0 - d, 2.4), core = (1.0 - smoothstep(0.1, 0.26, d)); o = vec4((vec3(0.72, 0.56, 1.25) * glow + vec3(1.0, 0.97, 1.0) * core) * uPower * smoothstep(0.0, 0.5, vL.y), 0.0); }',
].join(NL);
const BOLT_FLOATS = 7, BOLT_SEGMENTS = 128;

// gl、glState（odin-gfx.mjs trackGlState）、WebGL（Legacy Utils/WebGL.js）；heightAt(x, z)：世界座標的地面高度（往上為正）
export function installStorm({ gl, glState, WebGL, heightAt = () => 0 }) {
  let quad = null, line = null, noise = null, vao = null, boltVao = null, buffer = null, drawn = null, segments = 0, draws = 0;
  const at = new Float32Array(MAX_PEOPLE * 4), body = new Float32Array(MAX_PEOPLE * 4), lift = new Float32Array(4), aura = new Float32Array(MAX_PEOPLE);
  const make = (vs, fs) => { const p = WebGL.createShaderProgram.call(WebGL, gl, vs, fs), loc = new Map(); return { p, U: n => { if (!loc.has(n)) loc.set(n, gl.getUniformLocation(p, n)); return loc.get(n); } }; };
  function withNoise(run) { const { unit } = glState; gl.activeTexture(gl.TEXTURE12); const was = glState.tex2d.get(gl.TEXTURE12) ?? null; run(); gl.bindTexture(gl.TEXTURE_2D, was); gl.activeTexture(unit); }
  function grain() { // 可以接起來重複鋪的雲紋：兩份、四層粗細
    const N = 128, data = new Uint8Array(N * N * 4); for (let ch = 0; ch < 2; ch++) { const sum = new Float32Array(N * N); for (let o = 0; o < 4; o++) { const c = 4 << o, cell = N / c, v = (x, y) => (hash32('storm', ch, o, (y % c) * c + (x % c)) & 255) / 255, table = Array.from({ length: c * c }, (_, i) => v(i % c, Math.floor(i / c)));
      for (let y = 0; y < N; y++) for (let x = 0; x < N; x++) { const X = Math.floor(x / cell), Y = Math.floor(y / cell), a = x / cell - X, b = y / cell - Y, p = a * a * (3 - 2 * a), q = b * b * (3 - 2 * b), at_ = (i, j) => table[((Y + j) % c) * c + (X + i) % c]; sum[y * N + x] += ((at_(0, 0) * (1 - p) + at_(1, 0) * p) * (1 - q) + (at_(0, 1) * (1 - p) + at_(1, 1) * p) * q) * 0.533 / (1 << o); } }
      sum.forEach((v, i) => { data[i * 4 + ch] = Math.min(255, Math.max(0, (v - 0.5) * 1.55 + 0.5) * 255); }); } return data;
  }
  function prepare() { // 事件快到之前先編好，第一次打雷才不會頓
    if (quad) return; quad = make(VS, FS); line = make(BOLT_VS, BOLT_FS); const was = [glState.vao ?? null, glState.buffer];
    vao = gl.createVertexArray(); boltVao = gl.createVertexArray(); buffer = gl.createBuffer(); gl.bindVertexArray(boltVao); gl.bindBuffer(gl.ARRAY_BUFFER, buffer); gl.bufferData(gl.ARRAY_BUFFER, BOLT_SEGMENTS * 6 * BOLT_FLOATS * 4, gl.DYNAMIC_DRAW);
    for (const [i, n, o] of [[0, 3, 0], [1, 4, 12]]) { gl.enableVertexAttribArray(i); gl.vertexAttribPointer(i, n, gl.FLOAT, false, BOLT_FLOATS * 4, o); } gl.bindVertexArray(was[0]); gl.bindBuffer(gl.ARRAY_BUFFER, was[1]);
    withNoise(() => { noise = gl.createTexture(); gl.bindTexture(gl.TEXTURE_2D, noise); gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGBA, 128, 128, 0, gl.RGBA, gl.UNSIGNED_BYTE, grain()); gl.generateMipmap(gl.TEXTURE_2D); gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MIN_FILTER, gl.LINEAR_MIPMAP_LINEAR); });
  }
  function sendBolt(strike, high) { // 一次閃光只送一次
    if (drawn === strike.id) return; drawn = strike.id; const list = (strike.last ? coilOf(strike.seed, high) : boltOf(strike.seed, high)).slice(0, BOLT_SEGMENTS), data = new Float32Array(list.length * 6 * BOLT_FLOATS); segments = list.length;
    list.forEach((s, i) => { for (let v = 0; v < 6; v++) data.set(s, (i * 6 + v) * BOLT_FLOATS); }); const was = glState.buffer; gl.bindBuffer(gl.ARRAY_BUFFER, buffer); gl.bufferSubData(gl.ARRAY_BUFFER, 0, data); gl.bindBuffer(gl.ARRAY_BUFFER, was);
  }
  const spot = s => [s.x + 0.5, s.y + 0.5], corners = (x, z, r) => { lift[0] = heightAt(x - r, z - r); lift[1] = heightAt(x + r, z - r); lift[2] = heightAt(x + r, z + r); lift[3] = heightAt(x - r, z + r); };
  return {
    prepare,
    // ms 伺服器時刻；strikes＝strikesOf()；people [{ x, z, y 腳底高（往上為正）, half 半寬, top 身高, seed }]，主角第一個（同 odin-gfx-touch 的 24 人名單）；level 平衡器 1～4；calm 減少動態
    // sky：天空那一段之後、角色之後呼叫一次即可。回畫了幾次
    frame({ ms, strikes, rounds = [], people = [], view, proj, width, height, level = 1, calm = false }) {
      const T = TIERS[level - 1]; draws = 0; if (!T || !strikes?.length) return 0;
      const now = momentOf(strikes, ms), F = now.flash, power = F ? flashOf(F, ms, calm) : 0, trib = tribAt(rounds, ms), scars = []; for (let i = now.index - 1; i >= 0 && ms - strikes[i].at < STORM.scorch && scars.length < MAX_SCARS; i--) if (strikes[i].kind === 'near') scars.push(strikes[i]);
      const n = Math.min(MAX_PEOPLE, people.length); let sparking = 0;
      for (let i = 0; i < n; i++) { const p = people[i], w = now.omen ? omenAt(now.omen, p.x - 0.5, p.z - 0.5, ms) * (calm ? 0.5 : 1) : 0; at.set([p.x, p.y, p.z, w], i * 4); body.set([p.half ?? 0.45, p.top ?? 1.6, (p.seed ?? i) % 97, 0], i * 4); if (w > 0.01) sparking = i + 1; aura[i] = (p.aura ?? 0) * (calm ? 0.5 : 1); if (aura[i] > 0.01) sparking = i + 1; }
      if (!F && !scars.length && !sparking && !trib) return 0;
      prepare();
      const on = [gl.BLEND, gl.DEPTH_TEST, gl.CULL_FACE].map(c => glState.on[c]), func = [...glState.blend], prev = glState.program, mask = glState.depthMask, vaoWas = glState.vao ?? null, set = (c, v) => (v ? gl.enable(c) : gl.disable(c));
      gl.enable(gl.BLEND); gl.enable(gl.DEPTH_TEST); gl.disable(gl.CULL_FACE); gl.depthMask(false); gl.blendFuncSeparate(gl.ONE, gl.ONE_MINUS_SRC_ALPHA, gl.ZERO, gl.ONE);
      const { U } = quad, eye = [0, 1, 2].map(i => -(view[i * 4] * view[12] + view[i * 4 + 1] * view[13] + view[i * 4 + 2] * view[14])), { unit } = glState; gl.activeTexture(gl.TEXTURE12); const texWas = glState.tex2d.get(gl.TEXTURE12) ?? null; gl.bindTexture(gl.TEXTURE_2D, noise); gl.useProgram(quad.p); gl.uniform1i(U('uNoise'), 12); gl.uniform1fv(U('uAura'), aura); gl.uniform4f(U('uTrib'), trib?.charge ?? 0, trib?.heat ?? 0, trib?.hush ?? 0, trib?.open ?? 0); gl.uniform3f(U('uVeil'), 0, 0, 0); gl.bindVertexArray(vao); gl.uniformMatrix4fv(U('uMV'), false, view); gl.uniformMatrix4fv(U('uP'), false, proj); gl.uniform4fv(U('uAt'), at); gl.uniform4fv(U('uBody'), body);
      const draw = (part, count, k) => { gl.uniform1i(U('uPart'), part); gl.uniform4f(U('uK'), ...k); gl.drawArrays(gl.TRIANGLES, 0, count * 6); draws++; };
      const ground = (s, r) => { const [x, z] = spot(s); corners(x, z, r); gl.uniform4f(U('uHit'), x, heightAt(x, z), z, r); gl.uniform4fv(U('uLift'), lift); };
      for (const s of scars) { const e = (ms - s.at) / 1000, left = Math.min(1, (STORM.scorch / 1000 - e) / 20); ground(s, s.last ? 6 : 1.9 + 1.4 * s.power); draw(PART.scorch, 1, [e, left, s.seed % 89, s.last ? 2 : 1]); if (T.smoke && e < 9) draw(PART.smoke, T.smoke, [e, 0.5, s.seed % 89, 1]); }
      if (power > 0 && F.kind === 'near') {
        const q = power / STORM.flash.near; ground(F, 13); gl.disable(gl.DEPTH_TEST); draw(PART.light, 1, [0, 0.8 * q, 0, 1]); gl.enable(gl.DEPTH_TEST);
        if (T.shadow && n) { ground(F, 1); draw(PART.shadow, n, [0, 0.95 * q, 0, 1]); } // 亮光先、影子後：影子才是黑的
      }
      if (now.omen && trib) { const left = (now.omen.at - ms) / now.omen.omen, last = now.omen.last ? 1 : 0; ground(now.omen, last ? 4.6 : 2.2); draw(PART.rune, 1, [1 - left, Math.min(1, (1 - left) * 4) * (calm ? 0.6 : 1), (ms / 1000) % 600, 1 + last]); }
      const end = trib?.round.hits.at(-1), since = trib ? (ms - trib.round.last) / 1000 : 0;
      if (trib && T.rocks && (trib.hush > 0.01 || (since > 0 && since < 1.2))) { ground(end, 1); draw(PART.rock, calm ? T.rocks >> 1 : T.rocks, [Math.max(0, since), 1, end.seed % 89, (ms / 1000) % 600]); }
      if (trib && since > 0 && since < 1) { ground(end, 1.5 + 13 * (1 - (1 - since) ** 2)); draw(PART.ring, 1, [since, (1 - since) * (calm ? 0.5 : 1), 0, 1]); }
      if (sparking) { gl.uniform1i(U('uEach'), T.sparks + 1); draw(PART.spark, sparking * (T.sparks + 1), [(ms / 1000) % 600, 1, 0, 1]); }
      if (trib && trib.charge > 0.01) { // 從底下看＝整片天在轉；從上面看（平常的俯視）＝雲從四周壓過來，主角那一塊留空
        const up = -eye[1], hero = people[0], above = up > CLOUD_Y + 3, t = above && hero ? (up - CLOUD_Y) / Math.max(1, up - hero.y) : 0, [sx, sz] = spot(trib.round), x = above && hero ? eye[0] + (hero.x - eye[0]) * t : sx, z = above && hero ? eye[2] + (hero.z - eye[2]) * t : sz;
        gl.uniform4f(U('uHit'), x, CLOUD_Y + heightAt(sx, sz), z, above ? 22 : 46); if (above) gl.disable(gl.DEPTH_TEST); draw(PART.cloud, 1, [(ms / 1000) % 600, above ? 0.66 : 1, above ? power * 0.4 : power, T.veins]); gl.enable(gl.DEPTH_TEST);
      }
      if (power > 0 && F.kind !== 'cloud') { // 閃電：220 毫秒內淡掉（天雷柱立兩秒），天空的亮光多留一下。取最亮不用疊加，接頭才不會有亮點
        const e = ms - F.at, k = (F.last ? Math.min(1, Math.max(0, (STORM.pillar - e) / 900)) : Math.min(1, Math.max(0, (220 - e) / 140))) * (calm ? 0.6 : 1), [x, z] = spot(F);
        if (k > 0) {
          if (F.last) { ground(F, 3.6); draw(PART.pillar, 1, [(ms / 1000) % 600, k, Math.min(1, e / 90) * (0.5 + 0.5 * k), 1]); }
          sendBolt(F, heightOf(F, eye[0], eye[2])); gl.useProgram(line.p); gl.bindVertexArray(boltVao); gl.blendEquation(gl.MAX); gl.uniformMatrix4fv(line.U('uMV'), false, view); gl.uniformMatrix4fv(line.U('uP'), false, proj); gl.uniform4f(line.U('uHit'), x, heightAt(x, z), z, 0);
          gl.uniform1f(line.U('uSpin'), F.last ? e / 260 : 0); gl.uniform3f(line.U('uV'), width, height, height / 844 * (F.kind === 'near' ? 0.6 + F.power * 1.2 : 0.8)); gl.uniform1f(line.U('uPower'), k); gl.drawArrays(gl.TRIANGLES, 0, segments * 6); draws++; gl.blendEquation(gl.FUNC_ADD); gl.useProgram(quad.p); gl.bindVertexArray(vao);
        }
      }
      const veil = trib ? 0.5 * trib.charge * (1 - trib.open) : 0;
      if (power > 0 || veil > 0.01) { // 整片天亮一下，和雷劫時壓暗的天色，同一次畫完
        const [x, z] = spot(F ?? trib.round), up = heightAt(x, z) + 18, c = [0, 1, 2, 3].map(i => view[i] * x - view[4 + i] * up + view[8 + i] * z + view[12 + i]), w = Math.max(1, Math.abs(c[2])), clamp = v => Math.min(1.2, Math.max(-1.2, v)), sx = clamp(proj[0] * c[0] / w) * (c[2] < 0 ? 1 : -1), sy = clamp(proj[5] * c[1] / w), close = !F || F.kind === 'near';
        gl.disable(gl.DEPTH_TEST); gl.uniform3f(U('uVeil'), veil, trib?.heat ?? 0, 0); gl.uniform4f(U('uSide'), sx, close ? sy : 0.75, close ? 0.35 : 0.92, close ? 0 : 1); draw(PART.sky, 1, [0, power, 0, width / height]);
      }
      gl.activeTexture(gl.TEXTURE12); gl.bindTexture(gl.TEXTURE_2D, texWas); gl.activeTexture(unit);
      gl.bindVertexArray(vaoWas); gl.useProgram(prev); gl.blendFuncSeparate(...func); gl.depthMask(mask); [gl.BLEND, gl.DEPTH_TEST, gl.CULL_FACE].forEach((c, i) => set(c, on[i]));
      return draws;
    },
    contextRestored() { quad = line = noise = vao = boltVao = buffer = drawn = null; }, // 換了新的 WebGL 環境：下次用到再編
    dispose() { if (!quad) return; gl.deleteProgram(quad.p); gl.deleteProgram(line.p); gl.deleteVertexArray(vao); gl.deleteVertexArray(boltVao); gl.deleteBuffer(buffer); gl.deleteTexture(noise); quad = line = noise = vao = boltVao = buffer = drawn = null; },
    diagnostics: () => ({ draws, ready: Boolean(quad), segments }),
  };
}
