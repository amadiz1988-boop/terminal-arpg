// G8L-211 諸神黃昏斷界：節奏手勢的著色器字串（沒有 WebGL，node 可直接驗）。頂點由 odin-strike-notes.mjs noteMesh 產生。
// 座標：css px、左上原點、y 向下（同 odin-strike-glsl.mjs）。混色 ONE, ONE_MINUS_SRC_ALPHA：同一次畫裡有蓋上去的（alpha 1）也有疊亮的（alpha 0）。
export const NOTE_VS = `#version 300 es
precision highp float; in vec2 aPos, aUv, aDir; in vec4 aLook, aTint; uniform vec2 uRes; out vec2 vUv, vP, vDir; out vec3 vLook; out vec4 vTint; flat out int vKind;
void main() { vUv = aUv; vP = aPos; vDir = aDir; vLook = aLook.yzw; vTint = aTint; vKind = int(aLook.x + 0.5); gl_Position = vec4(aPos.x / uRes.x * 2.0 - 1.0, 1.0 - aPos.y / uRes.y * 2.0, 0.0, 1.0); }`;

// uArt 圖集（上面 512 是金工、下面 128 是宇宙的明暗；橫向重複、最多用到第 2 層縮圖）、uHero 主角遮罩（uBox、uSpan 同 PULSE_FS；寬 0＝沒有）、uTime 秒、uWord 等級字現在佔的框（中心 x, y、半寬、半高；半寬 0＝沒有字）：框裡的光與碎片淡到一成，字才不會被吃掉
// vLook：x 冷熱（0 冷鐵、1 燒金、2 白熱）、y 濃度、z 鑲嵌多亮（或光暈多強）；vTint：rgb 顏色、a 躲到主角後面幾成
const MORE = { forge: ['', ''] }; // 每一種外觀多出來的畫法：[函式, main 裡的分支]
export const noteFS = look => `#version 300 es
precision highp float; in vec2 vUv, vP, vDir; in vec3 vLook; in vec4 vTint; flat in int vKind; out vec4 o;
uniform sampler2D uArt, uHero; uniform vec4 uBox, uWord; uniform vec2 uSpan; uniform float uTime;
float h21(vec2 p) { vec3 a = fract(vec3(p.xyx) * 0.1031); a += dot(a, a.yzx + 33.33); return fract((a.x + a.y) * a.z); }

// 金工：斜率 → 法線 → 反光。上面是天光、下面是地面反上來的冷紫，一盞固定的燈、一盞繞著走的燈
vec4 metal(vec3 m, vec2 dir, float heat, float power) {
  float cov = clamp(m.b * 4.0, 0.0, 1.0); if (cov < 0.004) return vec4(0.0);
  vec2 s = clamp(m.rg * 2.0 - 1.0, -0.985, 0.985); s = 0.8065 * log((1.0 + s) / (1.0 - s));
  vec2 n2 = s.x * dir + s.y * vec2(-dir.y, dir.x); float z = inversesqrt(1.0 + dot(n2, n2)); vec3 n = vec3(n2 * z, z);
  float ao = clamp((m.b - 0.25) * 2.5, 0.0, 1.0), inlay = clamp((m.b - 0.65) * 2.857, 0.0, 1.0), up = -2.0 * n.z * dot(n.xy, vec2(0.40, 0.917)), w = uTime * 1.3, g = min(heat, 1.0);
  float key = pow(max(dot(n, vec3(-0.338, -0.616, 0.711)), 0.0), 42.0), run = pow(max(dot(n, normalize(vec3(cos(w), sin(w), 1.05))), 0.0), 26.0);
  vec3 cold = mix(vec3(0.055, 0.070, 0.135), vec3(0.52, 0.61, 0.85), smoothstep(-0.45, 0.35, up));
  cold = mix(cold, vec3(0.93, 0.97, 1.0), smoothstep(0.30, 1.0, up)) + smoothstep(0.35, 1.0, -up) * vec3(0.16, 0.15, 0.36) + key + run * vec3(0.55, 0.65, 0.85);
  vec3 hot = mix(vec3(0.45, 0.14, 0.01), vec3(1.0, 0.64, 0.17), smoothstep(-0.75, 0.25, up));
  hot = mix(hot, vec3(1.0, 0.94, 0.68), smoothstep(0.20, 1.0, up)) + key * vec3(1.0, 0.95, 0.80) + run * vec3(0.6, 0.45, 0.2) + vec3(0.20, 0.08, 0.0);
  vec3 c = mix(cold * (0.10 + 0.90 * ao), hot * (0.26 + 0.74 * ao), g) + inlay * power * mix(vTint.rgb * vec3(0.72, 0.72, 0.85), vec3(1.0, 0.86, 0.50), g);
  return vec4(mix(min(c, 1.0), vec3(1.0, 0.98, 0.90), clamp(heat - 1.0, 0.0, 1.0)) * cov, cov); }

// 宇宙：星雲只有明暗、顏色固定（這一輪抽到哪張星雲都一樣）：深藍 → 藍 → 青白；燒起來變成金色的星雲。來回折著鋪，沒有接縫。星星另外點，永遠是銳利的
vec3 cosmos(vec2 q, float heat) {
  q = 1.0 - abs(1.0 - mod(q, 2.0)); vec3 n = textureLod(uArt, vec2(mix(0.01, 0.99, q.x), mix(0.809, 0.991, q.y)), 0.0).rgb; float m = n.r * 0.62 + n.g * 0.38;
  vec3 c = mix(vec3(0.020, 0.036, 0.120), vec3(0.070, 0.27, 0.68), smoothstep(0.0, 0.34, m)) + vec3(0.32, 0.62, 0.70) * smoothstep(0.34, 0.95, m);
  return mix(c, vec3(0.42, 0.17, 0.02) + vec3(0.9, 0.62, 0.25) * smoothstep(0.05, 0.6, m), heat); }
float stars(vec2 p, float cell) {
  vec2 g = p / cell, i = floor(g), f = fract(g) - 0.5; float r = h21(i); if (r > 0.42) return 0.0;
  f -= (vec2(h21(i + 3.1), h21(i + 7.7)) - 0.5) * 0.7; float b = h21(i + 1.7);
  return exp(-dot(f, f) * cell * cell / (0.35 + 0.9 * b)) * (0.35 + 0.65 * b) * (0.7 + 0.3 * sin(uTime * 3.0 + r * 90.0)); }
// 玻璃：圓的（uv −1～1）或河道（u ≥ 2，v −1～1）；power ≥ 9＝漩渦。看到的是同一片宇宙，不跟著東西動，像一扇窗
vec4 glass(vec2 uv, float d, float heat, float power) {
  if (power > 8.5) {
    float g = atan(uv.y, uv.x) + log(d + 0.10) * 1.9, lift = (power - 9.0) * 1.6 * smoothstep(1.0, 0.55, d) * smoothstep(0.05, 0.35, d) + 0.25; vec2 q = vec2(cos(g), sin(g));
    return vec4((cosmos(vec2(g * 0.63662, d * 1.5), heat) + vec3(0.6, 0.8, 1.0) * stars(vec2(g * 3.1831, d * 11.0) * 9.0, 9.0) * 0.8) * lift, 0.85) * smoothstep(1.0, 0.72, d); }
  bool lane = uv.x > 1.5; float e = lane ? abs(uv.y) : d; vec3 dust = mix(vec3(0.75, 0.88, 1.0), vec3(1.0, 0.9, 0.7), heat);
  vec3 s = cosmos(vP / vec2(420.0, 150.0) + vec2(uTime * 0.006, 0.31), heat) * 1.15 + dust * (stars(vP, 11.0) * 0.8 + stars(vP + 40.0, 27.0) * 1.2);
  s *= 1.0 - 0.70 * smoothstep(0.50, 1.0, e); s += vec3(0.55, 0.75, 1.0) * 0.13 * smoothstep(0.2, -0.9, lane ? uv.y : uv.y + uv.x * 0.4) * smoothstep(0.98, 0.80, e); // 邊緣壓暗、左上一抹反光
  return vec4(s, 0.96) * smoothstep(1.0, 0.96, e); }

${MORE[look][0]}
void main() {
  float heat = max(vLook.x, 0.0), a = vLook.y, power = vLook.z, d = length(vUv); vec4 c; vec3 art = texture(uArt, vUv).rgb;
  if (vKind == 0) c = metal(art, normalize(vDir + vec2(1e-6, 0.0)), heat, power);
  else if (vKind == 1) { float g = smoothstep(1.0, 0.0, d); c = vec4(vTint.rgb, 1.0) * g * (0.35 + 0.65 * g); } // 襯底的暗暈
  else if (vKind == 2) { float g = max(0.0, 1.0 - d); g = g * g * 0.55 + pow(g, 6.0) * 0.6; c = vec4(vTint.rgb * g, g * 0.82); } // 光暈：帶一點遮蓋，在雪地、石板這種亮背景上才看得到顏色（只疊亮會洗成白的）
  else if (vKind == 3) c = glass(vUv, d, heat, power);
  else if (vKind == 4) { float y = abs(vUv.y), core = exp(-y * y * 26.0), body = exp(-y * 5.5) * smoothstep(1.0, 0.55, y); c = vec4(mix(vTint.rgb, vec3(1.0), 0.72) * core + vTint.rgb * body * 0.75 * power, max(core * 0.85, min(body * 0.62 * power, 0.9))); } // 發光的線：白芯＋色暈
  ${MORE[look][1]}
  else { vec2 q = abs(vUv); float g = max(0.0, 1.0 - d), ray = pow(max(1.0 - q.x, 0.0), 3.0) * exp(-q.y * 30.0) + pow(max(1.0 - q.y, 0.0), 3.0) * exp(-q.x * 30.0); float q2 = ray * 1.1 + pow(g, 7.0) * 0.9; c = vec4(vTint.rgb * q2, q2 * 0.35); } // 十字光
  vec2 b = (vP - uBox.xy) / max(uBox.zw, 1.0); if (vTint.a > 0.0 && uBox.z > 0.0 && min(b.x, b.y) > 0.0 && max(b.x, b.y) < 1.0) a *= 1.0 - vTint.a * textureLod(uHero, vec2(b.x, 1.0 - b.y) * uSpan, 0.0).r; // 主角在前面
  if (uWord.z > 0.0) a *= mix(0.10, 1.0, smoothstep(-8.0, 20.0, length(max(abs(vP - uWord.xy) - uWord.zw, 0.0)) + min(max(abs(vP.x - uWord.x) - uWord.z, abs(vP.y - uWord.y) - uWord.w), 0.0)));
  o = min(c, 1.0) * a; }`;
