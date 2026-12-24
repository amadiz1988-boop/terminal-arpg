// G8L-211 諸神黃昏斷界：節奏手勢的著色器字串（沒有 WebGL，node 可直接驗）。頂點由 odin-strike-notes.mjs noteMesh 產生。
// 省電：每個像素只讀用得到的圖（暗暈、光暈、線都不讀；沒燒起來就不讀金箔），面積最大的那幾種畫法是最便宜的。
// 座標：css px、左上原點、y 向下（同 odin-strike-glsl.mjs）。混色 ONE, ONE_MINUS_SRC_ALPHA：同一次畫裡有蓋上去的（alpha 1）也有疊亮的（alpha 0）。
export const NOTE_VS = `#version 300 es
precision highp float; in vec2 aPos, aUv, aDir; in vec4 aLook, aTint; uniform vec2 uRes; out vec2 vUv, vP, vDir; out vec3 vLook; out vec4 vTint; flat out int vKind;
void main() { vUv = aUv; vP = aPos; vDir = aDir; vLook = aLook.yzw; vTint = aTint; vKind = int(aLook.x + 0.5); gl_Position = vec4(aPos.x / uRes.x * 2.0 - 1.0, 1.0 - aPos.y / uRes.y * 2.0, 0.0, 1.0); }`;

// uArt 圖集（上面 512 是金工、下面 128 是宇宙的明暗；橫向重複、最多用到第 2 層縮圖）、uHero 主角遮罩（uBox、uSpan 同 PULSE_FS；寬 0＝沒有）、uTime 秒、uWord 等級字現在佔的框（中心 x, y、半寬、半高；半寬 0＝沒有字）：框裡的光與碎片淡到一成，字才不會被吃掉
// vLook：x 冷熱（0 冷鐵、1 燒金、2 白熱）、y 濃度、z 鑲嵌多亮（或光暈多強）；vTint：rgb 顏色、a 躲到主角後面幾成
// 每一種外觀多出來的畫法：[函式, main 裡的分支]
const MORE = { forge: ['', ''],
  // 墨斬。uMore＝strike-notes-ink.webp（bake_ink.py）：R 離墨塊外緣多遠（0.5＝邊，±6 css px）、G 墨多濃（飛白的地方低）、B 接得起來的紋路（墨暈＋金箔裂紋）。上色照招式名稱那支水墨筆（INK_FS）：黑墨、緊貼的白邊、往外散的冷白光。
  // z（power）＝顏料換成 vTint 幾成（0 黑墨 → 1 胡粉白、玫瑰…）；燒起來＝泥金壓在墨上
  ink: [`uniform sampler2D uMore;
float grain(vec2 p, float l) { return textureLod(uMore, fract(p), l).b; } // l 2＝糊一點，沒有金箔的裂紋
vec3 leaf(float g, vec2 p) { float b = grain(p / 170.0, 0.0), run = pow(0.5 + 0.5 * sin(dot(p, vec2(0.031, 0.043)) - uTime * 2.6), 10.0); return mix(vec3(0.44, 0.19, 0.02), vec3(1.0, 0.76, 0.27), clamp(g * 1.05 - 0.05, 0.0, 1.0) * (0.55 + 0.75 * b)) + smoothstep(0.62, 0.86, b) * vec3(0.30, 0.26, 0.16) * g + run * g * vec3(0.22, 0.18, 0.10); } // 泥金：濃的地方亮、飛白露出底下的赭，一道反光慢慢掃過去
vec4 ink(vec3 t, float heat, float power) {
  float d = (t.r - 0.5) * 12.0, w = clamp(fwidth(d) * 0.75, 0.05, 1.0), body = smoothstep(-w, w, d), wide = 0.45 + 1.5 * smoothstep(0.42, 0.64, grain(vP / 62.0, 2.0)), rim = smoothstep(-wide - w, -wide + w, d) * (1.0 - body) * smoothstep(0.02, 0.42, t.g), far = max(-d - 1.1, 0.0), halo = exp(-far * 0.62) * 0.34 * (1.0 - smoothstep(3.6, 6.0, -d)) * (1.0 - body), g = min(heat, 1.0), pale = power * (1.0 - g);
  vec3 cold = mix(mix(vec3(0.34, 0.38, 0.52), vec3(0.030, 0.028, 0.050), smoothstep(0.05, 0.80, t.g)), vTint.rgb * (0.62 + 0.38 * t.g), power), c = g > 0.0 ? mix(cold, leaf(t.g, vP), g) : cold, edge = mix(mix(vec3(0.97, 0.97, 1.0), vec3(0.030, 0.034, 0.075), pale), vec3(1.0, 0.93, 0.72), g), glow = mix(mix(vec3(0.80, 0.87, 1.0), vec3(0.02, 0.03, 0.07), pale), vec3(1.0, 0.72, 0.28), g);
  float a = body * mix(0.40, 1.0, max(t.g, g * 0.75)); c = mix(c, vec3(1.0, 0.98, 0.90), clamp(heat - 1.0, 0.0, 1.0));
  return vec4(c * a + edge * rim * 0.95 + glow * halo, a + rim * 0.95 + halo * mix(0.45, 1.0, pale)); }
// 淡墨：圓鈕（uv −1～1）、河道（u 5～6 是路、兩頭各多出 1 是圓頭，整條只蓋一次）、漩渦（power ≥ 9）。半透明，後面的怪和主角都看得到；邊上積墨比較濃，裡面透出幾顆星；燒起來是淡淡一層泥金
vec4 wash(vec2 uv, float d, float heat, float power) {
  if (power > 8.5) { float g = atan(uv.y, uv.x) + log(d + 0.10) * 1.9, n = grain(vec2(g * 0.31831, d * 0.42), 0.0) * 0.62 + grain(vec2(g * 0.95493, d * 0.9 + 0.3), 0.0) * 0.38, v = smoothstep(0.42, 0.66, n) * (power - 8.6) * (1.0 - smoothstep(0.70, 1.0, d)) * smoothstep(0.06, 0.30, d); return vec4((heat > 0.0 ? mix(vec3(0.030, 0.034, 0.075), leaf(0.9, vP) * 0.9, heat) : vec3(0.030, 0.034, 0.075)) * v * 0.74, v * 0.74) + vec4(vec3(0.030, 0.034, 0.075) * 0.30, 0.30) * (1.0 - smoothstep(0.70, 1.0, d)); }
  float n = grain(vP / 300.0 + 0.13, 2.0), e = (uv.x > 2.0 ? length(vec2(max(max(5.0 - uv.x, uv.x - 6.0), 0.0), uv.y)) : d) + (n - 0.5) * 0.10, px = fwidth(e) + 1e-4, on = (1.0 - smoothstep(1.0 - px * 1.6 - 0.02, 1.0, e)), pool = smoothstep(0.62, 0.97, e);
  float a = mix(clamp(0.60 + (n - 0.5) * 0.90, 0.36, 0.84), 0.84, pool) * on; vec3 c = vec3(0.030, 0.034, 0.075) + vec3(0.03, 0.05, 0.11) * smoothstep(0.45, 0.8, n); if (heat > 0.0) c = mix(c, leaf(0.70 + 0.3 * pool, vP), heat); a = mix(a, mix(0.74, 0.92, pool) * on, heat);
  return vec4(c * a + vec3(0.80, 0.90, 1.0) * (stars(vP, 15.0) * 0.55 + stars(vP + 40.0, 34.0) * 0.9) * on * (1.0 - heat), a); }`,
  `else if (vKind == 10) c = ink(texture(uMore, vUv).rgb, heat, power);
  else if (vKind == 11) c = wash(vUv, d, heat, power);`],
  // 裂界。黑曜石色的玻璃，裡面是同一片宇宙（共用圖集，不另外載圖）：偏紫、壓暗、彩度低，和藍色的怪、水裡的光分得開；只有斜邊吃光。燒起來＝縫裡流出金
  rift: [`vec3 deep(vec2 q, float heat) {
  q = 1.0 - abs(1.0 - mod(q, 2.0)); vec3 n = textureLod(uArt, vec2(mix(0.01, 0.99, q.x), mix(0.809, 0.991, q.y)), 0.0).rgb; float m = n.b * 0.6 + n.r * 0.4;
  return mix(mix(vec3(0.020, 0.018, 0.052), vec3(0.150, 0.140, 0.350), smoothstep(0.02, 0.55, m)) + vec3(0.36, 0.38, 0.58) * smoothstep(0.5, 1.0, m), vec3(0.34, 0.13, 0.015) + vec3(0.72, 0.48, 0.17) * smoothstep(0.05, 0.6, m), heat); }
// 一片碎片：uv.x 離這條邊幾 px；uv.y＝編號＋這一片多亮（小數）；dir 這條邊朝哪（斜邊的光由它決定）；power 摻多少 vTint
vec4 shard(vec2 uv, vec2 dir, float heat, float power) {
  float e = uv.x, id = floor(uv.y), tone = uv.y - id, g = min(heat, 1.0), px = fwidth(e) + 1e-4, on = smoothstep(0.0, px, e), li = smoothstep(-0.35, 0.95, dot(dir, vec2(-0.42, -0.91))), bevel = (1.0 - smoothstep(1.4, 2.6, e)), line = (1.0 - smoothstep(0.6, 1.0 + px, e));
  vec3 face = (deep(vP / vec2(260.0, 95.0) + id * 0.37, g) * (0.70 + 0.9 * tone) + mix(vec3(0.040, 0.043, 0.100), vec3(0.42, 0.21, 0.03), g) * tone) * mix(mix(0.55, 1.75, li), 0.80 + 0.45 * li, g) + mix(vec3(0.80, 0.84, 1.0), vec3(1.0, 0.9, 0.7), g) * stars(vP, 13.0) * 0.7 + vTint.rgb * power * (0.50 + 0.40 * li);
  vec3 cut = mix(mix(vec3(0.060, 0.064, 0.150), vec3(0.62, 0.68, 0.94), li), mix(vec3(0.62, 0.30, 0.04), vec3(1.0, 0.88, 0.50), li), g) + vTint.rgb * power * 0.35;
  face = mix(face, cut, bevel * 0.80); face = mix(face, mix(vec3(0.80, 0.86, 1.0), vec3(1.0, 0.95, 0.76), g), line * mix(0.30 + 0.70 * li, 1.0, g)); face = mix(face, vec3(1.0, 0.98, 0.90), clamp(heat - 1.0, 0.0, 1.0));
  return vec4(min(face, 1.0), 0.95) * on; }
// 整塊的玻璃：圓鈕（uv −1～1，切成一瓣一瓣的寶石面）、河道（u 5～6，一片片斜接的板，power＝全長 px）、漩渦（圓的而且 power ≥ 9）
vec4 slab(vec2 uv, float d, float heat, float power) {
  bool lane = uv.x > 2.0; vec3 dust = mix(vec3(0.80, 0.84, 1.0), vec3(1.0, 0.9, 0.7), heat);
  if (!lane && power > 8.5) { float g = atan(uv.y, uv.x) + log(d + 0.10) * 1.9, lift = (power - 9.0) * 1.7 * (1.0 - smoothstep(0.55, 1.0, d)) * smoothstep(0.05, 0.35, d) + 0.30; return vec4((deep(vec2(g * 0.63662, d * 1.5), heat) * 1.25 + dust * stars(vec2(g * 3.1831, d * 11.0) * 9.0, 9.0) * 0.6) * lift, 0.80) * (1.0 - smoothstep(0.72, 1.0, d)); }
  float s, e, cell, seam;
  if (lane) { s = (clamp(uv.x, 5.0, 6.0) - 5.0) * power; e = length(vec2(max(max(5.0 - uv.x, uv.x - 6.0), 0.0), uv.y)); float q = (s + uv.y * 11.0 * (h21(vec2(floor(s / 34.0), 3.0)) - 0.5)) / 34.0; cell = floor(q); seam = min(q - cell, cell + 1.0 - q) * 34.0; }
  else { float a = atan(uv.y, uv.x) * 1.11408 + 0.35, f = a - floor(a); e = d; cell = floor(a); seam = min(f, 1.0 - f) * 5.6 * d; if (d < 0.46) { cell = 9.0; seam = 9.0; } seam = min(seam, abs(d - 0.46) * 9.0); }
  float px = fwidth(e) + 1e-4, on = (1.0 - smoothstep(1.0 - px * 1.5, 1.0, e)), tone = h21(vec2(cell, 7.0)), rim = smoothstep(0.84, 0.97, e), up = clamp(0.5 - 0.62 * uv.y - (lane ? 0.0 : 0.30 * uv.x), 0.0, 1.0);
  vec3 c = deep(vP / vec2(380.0, 140.0) + cell * 0.13, heat) * (0.80 + 0.75 * tone) + mix(vec3(0.020, 0.022, 0.058), vec3(0.30, 0.15, 0.02), heat) + dust * stars(vP, 14.0) * 0.55; c += mix(vec3(0.17, 0.19, 0.33), vec3(0.55, 0.36, 0.12), heat) * (1.0 - smoothstep(0.2, 1.1, seam)) * 0.8;
  c = mix(c, mix(mix(vec3(0.10, 0.11, 0.22), vec3(0.55, 0.60, 0.84), up), mix(vec3(0.62, 0.32, 0.05), vec3(1.0, 0.86, 0.48), up), heat), rim * 0.75); return vec4(min(c, 1.0), lane ? 0.90 : 0.94) * on; }`,
  `else if (vKind == 20) c = shard(vUv, vDir, heat, power);
  else if (vKind == 21) c = slab(vUv, d, heat, power);`],
};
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
    float g = atan(uv.y, uv.x) + log(d + 0.10) * 1.9, lift = (power - 9.0) * 1.6 * (1.0 - smoothstep(0.55, 1.0, d)) * smoothstep(0.05, 0.35, d) + 0.25; vec2 q = vec2(cos(g), sin(g));
    return vec4((cosmos(vec2(g * 0.63662, d * 1.5), heat) + vec3(0.6, 0.8, 1.0) * stars(vec2(g * 3.1831, d * 11.0) * 9.0, 9.0) * 0.8) * lift, 0.85) * (1.0 - smoothstep(0.72, 1.0, d)); }
  bool lane = uv.x > 1.5; float e = lane ? abs(uv.y) : d; vec3 dust = mix(vec3(0.75, 0.88, 1.0), vec3(1.0, 0.9, 0.7), heat);
  vec3 s = cosmos(vP / vec2(420.0, 150.0) + vec2(uTime * 0.006, 0.31), heat) * 1.15 + dust * (stars(vP, 11.0) * 0.8 + stars(vP + 40.0, 27.0) * 1.2);
  s *= 1.0 - 0.70 * smoothstep(0.50, 1.0, e); s += vec3(0.55, 0.75, 1.0) * 0.13 * (1.0 - smoothstep(-0.9, 0.2, lane ? uv.y : uv.y + uv.x * 0.4)) * (1.0 - smoothstep(0.80, 0.98, e)); // 邊緣壓暗、左上一抹反光
  return vec4(s, 0.96) * (1.0 - smoothstep(0.96, 1.0, e)); }

${MORE[look][0]}
void main() {
  float heat = max(vLook.x, 0.0), a = vLook.y, power = vLook.z, d = length(vUv); vec4 c;
  if (vKind == 0) c = metal(texture(uArt, vUv).rgb, normalize(vDir + vec2(1e-6, 0.0)), heat, power);
  else if (vKind == 1) { float g = (1.0 - smoothstep(0.0, 1.0, d)); c = vec4(vTint.rgb, 1.0) * g * (0.35 + 0.65 * g); } // 襯底的暗暈
  else if (vKind == 2) { float g = max(0.0, 1.0 - d); g = g * g * 0.55 + pow(g, 6.0) * 0.6; c = vec4(vTint.rgb * g, g * 0.82); } // 光暈：帶一點遮蓋，在雪地、石板這種亮背景上才看得到顏色（只疊亮會洗成白的）
  else if (vKind == 3) c = glass(vUv, d, heat, power);
  else if (vKind == 4) { float y = abs(vUv.y), core = exp(-y * y * 26.0), body = exp(-y * 5.5) * (1.0 - smoothstep(0.55, 1.0, y)); c = vec4(mix(vTint.rgb, vec3(1.0), 0.72) * core + vTint.rgb * body * 0.75 * power, max(core * 0.85, min(body * 0.62 * power, 0.9))); } // 發光的線：白芯＋色暈
  ${MORE[look][1]}
  else { vec2 q = abs(vUv); float g = max(0.0, 1.0 - d), ray = pow(max(1.0 - q.x, 0.0), 3.0) * exp(-q.y * 30.0) + pow(max(1.0 - q.y, 0.0), 3.0) * exp(-q.x * 30.0); float q2 = ray * 1.1 + pow(g, 7.0) * 0.9; c = vec4(vTint.rgb * q2, q2 * 0.35); } // 十字光
  vec2 b = (vP - uBox.xy) / max(uBox.zw, 1.0); if (vTint.a > 0.0 && uBox.z > 0.0 && min(b.x, b.y) > 0.0 && max(b.x, b.y) < 1.0) a *= 1.0 - vTint.a * textureLod(uHero, vec2(b.x, 1.0 - b.y) * uSpan, 0.0).r; // 主角在前面
  if (uWord.z > 0.0) a *= mix(0.10, 1.0, smoothstep(-8.0, 20.0, length(max(abs(vP - uWord.xy) - uWord.zw, 0.0)) + min(max(abs(vP.x - uWord.x) - uWord.z, abs(vP.y - uWord.y) - uWord.w), 0.0)));
  o = min(c, 1.0) * a; }`;
