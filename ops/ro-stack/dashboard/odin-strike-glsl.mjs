// G8L-211 奧丁之擊：著色器字串（沒有 WebGL，node 測試可直接驗）。外觀以 g211-odin-strike ref/第五版-四格.png 為準（使用者 12/22 定案），
// 數值由它的畫法檔 v5.py／v5b.py 換算（那邊畫面寬 780，這裡 css px 寬 430，長度 ×0.55）。
// 分鏡：靜＝負片＋一條貫穿畫面的白線；斷＝刀弧撕開、負片順刀向退回彩色；碎＝順刀勢的長楔形往鏡頭飛；合→癒合＝金色斷痕＋盧恩。
// 硬規則：沒有髮絲裂紋、沒有魔法陣圓環、沒有青色厚側面、星雲裡不放字。
// 座標：css px、左上原點、y 向下；+z 朝玩家；透視焦距 uF。u＝沿刀線 0（起筆那頭的畫面邊）～1（另一頭的畫面邊）。場景貼圖 v 向上（PostProcess 的緩衝）。
// 原廠：全畫面後製的模組格式＝vendor/rbl/Renderer/Effects/PostProcess.js:27；切開畫面與介面原廠沒有。

export const FULL_VS = `#version 300 es
precision highp float;
uniform vec2 uRes; out vec2 vP;
void main() { vec2 q = vec2((gl_VertexID << 1) & 2, gl_VertexID & 2); vP = vec2(q.x, 1.0 - q.y) * uRes; gl_Position = vec4(q * 2.0 - 1.0, 1.0, 1.0); }`;

const LINE = `#version 300 es
precision highp float;
uniform vec2 uRes, uT, uN; uniform sampler2D uLine;
// 刀線查表（odin-strike-path.mjs lineTable，放手時算一次）：畫面上一點 → x 沿線位置 u、y 到線的有號距離 px、zw 那裡的法線。直刀、弧、玩家畫的彎線都是同一條路；uT／uN 是整刀的走向（板子整塊移動用）
vec4 lineAt(vec2 p) { vec2 q = clamp((p / uRes + 0.35) / 1.7, 0.0, 1.0); vec4 v = textureLod(uLine, (q * 95.0 + 0.5) / 96.0, 0.0); v.zw = normalize(v.zw + vec2(0.0, 1e-6)); return v; }
float lens(float u) { return pow(max(sin(3.14159 * clamp((u + 0.12) / 1.24, 0.0, 1.0)), 0.0), 1.25); }`; // 中段寬、兩端收尖（尖端在畫面外一點）
const HASH = `
float h11(float p) { p = fract(p * 0.1031); p *= p + 33.33; p *= p + p; return fract(p); }
float h21(vec2 p) { vec3 a = fract(vec3(p.xyx) * 0.1031); a += dot(a, a.yzx + 33.33); return fract((a.x + a.y) * a.z); }`;
// 場景與負片：負片＝灰階 ×(0.36, 0.40, 0.62)×0.8，輪廓（拉普拉斯）疊淡藍 (0.7, 0.8, 1)×60/255。使用者很喜歡，不准改亮、改藍。
// 畫面外（板子傾斜露出來的地方）先接真畫面、再淡成負片底色。
const SCENE = `
uniform sampler2D uScene, uEdge; uniform float uInk; // uInk 1＝畫面裡已經有招式名稱：純白（字的白邊）在負片裡照樣是白的
// 輪廓＝小圈平均與大圈平均的差（不是相鄰像素的差）：草地的像素雜訊平均掉，只留怪、介面、地形的線。差值先用一半解析度算好（EDGE_FS，每點讀畫面 12 次），畫的時候每點只讀 uEdge 一次再過門檻：差值變化平滑，放大看不出來
const vec3 LUM = vec3(0.3, 0.59, 0.11), NEG_TONE = vec3(0.288, 0.32, 0.496);
vec3 raw(vec2 p) {
  vec2 q = clamp(p, vec2(0.5), uRes - 0.5), over = p - q; // 畫面外：從邊緣往裡隨機抓一點來補（草、土的質感接得過去；直接延伸會拉絲、整片鏡射會出現 V 形和第二份按鈕）
  if (over.x != 0.0 || over.y != 0.0) q -= over * (0.4 + 2.2 * h21(floor(p * 0.7))) + sign(over) * 2.0; return textureLod(uScene, vec2(q.x / uRes.x, 1.0 - q.y / uRes.y), 0.0).rgb; }
float gray(vec2 p) { return dot(raw(p), LUM); }
float inside(vec2 p) { vec2 e = min(p, uRes - p); return smoothstep(-70.0, -14.0, min(e.x, e.y)); }
float lineOf(vec2 p) { return smoothstep(0.095, 0.175, abs(textureLod(uEdge, vec2(p.x / uRes.x, 1.0 - p.y / uRes.y), 0.0).r - 0.5) * 0.5); }
vec3 negOf(vec2 p, float g) { return mix(NEG_TONE * 0.36, g * NEG_TONE + lineOf(p) * vec3(0.165, 0.188, 0.235), inside(p)); }
vec3 look(vec2 p, float neg) { vec3 c = raw(p); if (neg <= 0.003) return mix(NEG_TONE * 0.36, c, inside(p)); return mix(mix(NEG_TONE * 0.36, c, inside(p)), negOf(p, dot(c, LUM)), neg * (1.0 - uInk * smoothstep(0.93, 1.0, min(c.r, min(c.g, c.b))))); }`;
// 星雲：圖是圓形取景（四角黑）。nebQ：畫面上離中心 q（css px）→ 圖上位置，uNebM 帶這一刀隨機的旋轉、倍率、左右翻轉，uNebO 取景中心（strike.mjs frameNebula 挑過的）；
// 出圓就淡成黑。nebAt：任意 uv → 圓內接正方形（來回折）。key：亮的更亮、最暗的地方壓成黑（同 strike.mjs frameNebula 的算式）；不動顏色；uTint 這一刀的曝光。
const SPACE_FN = `
uniform sampler2D uNeb; uniform mat2 uNebM; uniform vec2 uNebO; uniform vec3 uTint; // 顏色保持原樣（R36）：只調曝光、把暗部壓成黑
vec3 nebQ(vec2 q) { vec2 c = uNebM * q + uNebO; return textureLod(uNeb, c + 0.5, 0.0).rgb * (1.0 - smoothstep(0.44, 0.492, length(c))); }
vec3 nebAt(vec2 u) { u = abs(u); u = 1.0 - abs(1.0 - mod(u, 2.0)); return textureLod(uNeb, 0.5 + (u - 0.5) * 0.66, 0.0).rgb; }
vec3 key(vec3 c) { c *= uTint; float m = dot(c, vec3(0.3333)); return c * clamp(0.80 + m, 0.8, 1.6) * clamp((m - 0.05) * 3.0, 0.06, 1.0); }
vec3 sky(vec2 u) { return key(nebAt(u)); }`;

// 負片輪廓線的差值，畫進一半解析度的小圖（一個像素一位元組；×2＋0.5，超過門檻的一樣是滿的）。心跳那一拍會推近（uC、uZoom 同 PULSE_FS）：照推近後的位置算，電腦 1 倍的畫面才一點對一點，細線不會變淡
export const EDGE_FS = `#version 300 es
precision highp float; uniform vec2 uRes, uC; uniform float uZoom;${HASH}${SCENE}
in vec2 vP; out vec4 o;
void main() { vec2 p = uC + (vP - uC) / uZoom; float i = 0.0, q = 0.0; for (int k = 0; k < 4; k++) { float a = float(k) * 1.5708 + 0.5; vec2 c = vec2(cos(a), sin(a)); i += gray(p + c * 0.7); q += gray(p + c * 2.1) + gray(p + vec2(c.x - c.y, c.x + c.y) * 1.485); } o = vec4((i * 0.25 - q * 0.125) * 2.0 + 0.5); }`;
export const STILL_FS = `${LINE}${HASH}${SCENE}
in vec2 vP; out vec4 o; uniform float uNeg, uZoom, uInv; uniform vec2 uShift; // uInv > 0＝黑白反轉（數值＝反轉前的明度倍率）
void main() { vec2 c = 0.5 * uRes; o = vec4(look(c + (vP - uShift - c) / uZoom, uNeg), 1.0); if (uInv > 0.0) o.rgb = vec3(1.0 - dot(o.rgb, LUM) * uInv); }`;

// 板子後面的宇宙。由遠到近：星雲 → 遠星 → 吸光的暗塵帶（剪影）→ 中星 → 近處放大的星雲絲 → 近星；每層推進（uZ）與側移（uPar）倍率不同。
// 大片深黑，亮部集中在刀口後面（band）。uLayers 3 全部、1 只留星雲＋遠星。uShade 板子的落影。
export const SPACE_FS = `${LINE}${HASH}${SPACE_FN}
in vec2 vP; out vec4 o;
uniform float uTime, uZ, uGlow, uLayers, uWide, uGain; uniform vec2 uPar; uniform vec3 uTone;
mat2 rot(float a) { float c = cos(a), s = sin(a); return mat2(c, -s, s, c); }
vec3 stars(vec2 q, float cell, float many, float size, float cross) {
  vec2 g = q / cell, id = floor(g); float r = h21(id); if (r > many) return vec3(0.0);
  vec2 v = (fract(g) - 0.5 - (vec2(h21(id + 3.1), h21(id + 7.7)) - 0.5) * 0.6) * cell; float b = 0.2 + 0.8 * pow(h21(id + 1.7), 3.0), d = length(v);
  float s = exp(-d * d / (size * size)) * 1.8 + exp(-d / (size * 2.4)) * 0.25;
  if (cross > 0.0 && b > 0.5) s += (exp(-abs(v.x) * 1.7 / size) * exp(-abs(v.y) * 0.15 / size) + exp(-abs(v.y) * 1.7 / size) * exp(-abs(v.x) * 0.15 / size)) * 0.6 * cross;
  return mix(vec3(0.62, 0.78, 1.0), vec3(1.0, 0.80, 0.62), h21(id + 9.0)) * s * b * (0.8 + 0.2 * sin(uTime * 5.0 + r * 90.0)); }
void main() {
  vec2 q = vP - 0.5 * uRes, k = 1.0 / uRes, at = lineAt(vP).xy; float u = at.x, dl = at.y, w = uWide;
  float band = exp(-dl * dl / (w * w)) * (0.62 + 0.38 * sin(u * 5.1 + 0.6) * sin(u * 11.0 + 2.0));
  vec3 col = vec3(0.004, 0.005, 0.014) + key(nebQ(q * (1.0 - 0.05 * uZ) + uPar * 6.0)) * (0.36 + 1.25 * band);
  col += stars(q * (1.0 - 0.10 * uZ) + uPar * 10.0, 16.0, 0.30, 0.6, 0.0) * 0.8;
  if (uLayers > 1.5) { vec3 c = nebAt((rot(-0.7) * q * (0.46 - 0.09 * uZ) + uPar * 26.0) * k + vec2(0.31, 0.62)); float dust = (1.0 - smoothstep(0.07, 0.26, dot(c, vec3(0.34))));
    col *= 1.0 - 0.88 * dust; col += stars(q * (1.0 - 0.24 * uZ) + uPar * 30.0 + 91.0, 50.0, 0.40, 1.0, 0.7); }
  if (uLayers > 2.5) { vec3 c = nebAt((rot(0.9) * q * (0.27 - 0.10 * uZ) + uPar * 60.0) * k + vec2(0.72, 0.36));
    col += max(c - 0.44, 0.0) * vec3(0.95, 0.74, 1.15) * band * 0.9; col += stars(q * (1.0 - 0.46 * uZ) + uPar * 74.0 + 37.0, 164.0, 0.34, 2.0, 1.0) * 1.1; }
  col += uTone * 0.66 * exp(-abs(dl) / 24.0) * uGlow;
  float top = max(max(col.r, max(col.g, col.b)), 1e-3); o = vec4(col * ((1.0 - exp(-1.55 * top * uGain)) / top), 1.0); }`; // 亮部柔和收住、顏色不變淡（三色一起收）

// 斷：一截板子（整個畫面大小的矩形，外擴一圈），著色器裡沿刀弧撕掉。uSide ±1；uOpen 中段張開多寬；uFront 裂到哪（u，從起筆那頭跑到另一頭）；uNegR 負片留多寬。
// uTear：順刀向的不對稱鋸齒（strike.mjs tearRow 照 v5.py tear 產生，每刀不同），一列一側。
const PLATE_FN = `
uniform sampler2D uTear; uniform vec3 uTone; uniform float uOpen, uNegR, uTearPx, uSeed;
// 順著刀向拉長的雜訊（v5.py blur_dir）：一道道鋒利殘影，不是墨漬
float streak(float d, float u, float row, float len, float s) { float r = floor(d / row), x = u / len * 6.0 + h11(r + s) * 90.0, i = floor(x); return mix(h21(vec2(r, i + s)), h21(vec2(r, i + 1.0 + s)), x - i) * 2.0 - 1.0; }
float tearAt(float u, float side) { return textureLod(uTear, vec2((u + 0.3) / 1.6, side > 0.0 ? 0.75 : 0.25), 0.0).r * uTearPx; }
// dd 離撕裂邊多遠、d／u 刀線座標：負片留多少
float negAt(float dd, float d, float u) { float n = exp(-max(dd - 11.0, 0.0) / uNegR), nz = 0.42 * streak(d, u, 3.9, 0.55, 1.0 + uSeed) + 0.78 * streak(d, u, 9.4, 0.95, 5.0 + uSeed) + 0.55 * streak(d, u, 25.0, 1.7, 9.0 + uSeed); return clamp((n * 1.5 - 0.50 + nz * 0.30) * 7.0, 0.0, 1.0); }
vec3 rimAt(float dd, float mx, float side) { float b = (mx - 0.5) / 0.3; vec3 c = exp(-b * b) * step(4.0, dd) * vec3(0.33, 0.34, 0.54) * step(uNegR, 900.0) + exp(-max(dd, 0.0) / 0.9) * 1.15 + exp(-max(dd, 0.0) / 6.6) * uTone * 0.32;
  float f = (1.0 - smoothstep(0.6, 2.6, dd)); return c + (side > 0.0 ? vec3(0.30, 0.0, 0.0) : vec3(0.0, 0.0, 0.36)) * f; }`; // 燒痕邊的亮、撕裂邊的白熱線與冷紫暈、極細色散

export const HALF_VS = `${LINE}
uniform vec2 uC; uniform mat3 uR; uniform vec3 uTr; uniform float uF, uZoom; out vec2 vQ;
void main() { vec2 q = vec2(gl_VertexID & 1, gl_VertexID >> 1); vQ = mix(-0.35 * uRes, 1.35 * uRes, q); vec3 W = uR * vec3(vQ - uC, 0.0) + vec3(uC, 0.0) + uTr;
  vec2 c = 0.5 * uRes; float w = max((uF - W.z) / uF, 0.02) / uZoom; gl_Position = vec4((W.x - c.x) / c.x, -(W.y - c.y) / c.y, 0.0, w); }`;
export const HALF_FS = `${LINE}${HASH}${SCENE}${PLATE_FN}
in vec2 vQ; out vec4 o; uniform float uSide, uFront;
void main() {
  vec4 at = lineAt(vQ); float u = at.x, d = at.y, dd0 = d * uSide, wave = smoothstep(0.0, 0.30, uFront - u), open = uOpen * lens(u) * wave;
  float dd = dd0 - open - tearAt(u, uSide) * wave, px = fwidth(dd0) + 1e-4, al = clamp(dd / px + 0.5, 0.0, 1.0); if (al <= 0.0) discard;
  vec2 src = vQ - at.zw * uSide * open * exp(-max(dd0 - open, 0.0) / 150.0); // 內容往兩側讓開，不是被挖掉
  float mx = negAt(dd, d, u); o = vec4(min(look(src, mx) + rimAt(dd, mx, uSide) * smoothstep(0.05, 0.4, wave), 1.0), al); }`;

// 碎：順刀勢的長楔形與細長晶屑，沒有厚度，只有一線冷白高光、極細色散、翻轉時映出星雲、落影。一塊＝影子＋本體，照 z 由遠到近排好一次畫完。
// aPos 靜止位置、aCen 中心、aRim 到這條邊的距離、aOut 這條邊的外法線、aMove (沿 N, 沿 T, z)、aTurn 轉角、aLook (負片, 映星雲, 影子 1／晶屑 2, 亂數)、
// aWhen (在「碎」這一拍的幾成時鬆脫, 動多久；負＝衝過鏡頭的大塊)。
export const SHARD_VS = `${LINE}
in vec2 aPos, aCen, aOut; in float aRim; in vec3 aMove, aTurn; in vec4 aLook; in vec2 aWhen;
uniform mat3 uHR[2]; uniform vec3 uHT[2]; uniform vec2 uHC[2]; uniform float uF, uPeel, uBack, uSpray, uOpen, uZoom, uDrift;
out vec2 vSrc, vS; out vec3 vN; out float vRim, vNear; flat out float vGo, vE, vChip; flat out vec2 vOut; flat out vec4 vL;
mat3 euler(vec3 a) { vec3 c = cos(a), s = sin(a); return mat3(1.0, 0.0, 0.0, 0.0, c.x, s.x, 0.0, -s.x, c.x) * mat3(c.y, 0.0, -s.y, 0.0, 1.0, 0.0, s.y, 0.0, c.y) * mat3(c.z, s.z, 0.0, -s.z, c.z, 0.0, 0.0, 0.0, 1.0); }
// 一塊的動作：先微微往內頓一下，再彈出去，之後一直很慢地漂（慢動作段也不會停住）
float ease(float x) { if (x <= 0.0) return 0.0; return 0.72 * (1.0 - exp(-max(x - 0.05, 0.0) * 7.0)) + 0.17 * x - 0.045 * sin(min(x / 0.10, 1.0) * 3.14159); }
vec2 parted(vec2 p, float side) { vec4 at = lineAt(p); float d = abs(at.y), w = uOpen * lens(at.x); return at.zw * side * w * exp(-d * (1.0 - w / 150.0) / 150.0); } // 斷口張開把內容往旁邊推多少（同 HALF_FS，用內容座標近似）
void main() {
  float chip = step(1.5, aLook.z), shade = aLook.z * (1.0 - chip); vec4 at = lineAt(aCen); vec2 N = at.zw, T = vec2(N.y, -N.x); float d = at.y, side = d < 0.0 ? -1.0 : 1.0; int h = d < 0.0 ? 0 : 1;
  float k = chip > 0.5 ? max(uSpray - aWhen.x, 0.0) / (1.0 - aWhen.x) : aWhen.y < 0.0 ? pow(clamp((uPeel - aWhen.x) / -aWhen.y, 0.0, 1.0), 1.8) * min(uBack, 1.0) : ease((uPeel - aWhen.x) / aWhen.y) * uBack; float loose = smoothstep(0.0, 0.25, k), sway = loose * uDrift; mat3 R = uHR[h] * euler(aTurn * (k + 0.20 * sway) + vec3(0.0, 0.0, 0.05) * sin(sway * 1.7 + aLook.w * 20.0) * step(0.001, sway)); // 懸浮時每塊一直慢慢翻、輕輕晃
  float grow = mix(1.0, smoothstep(0.0, 0.10, uSpray), chip);
  vec2 pc = parted(aCen, side), base = aCen + pc * (1.0 - chip), bend = (parted(aPos, side) - pc) * (1.0 - loose) * (1.0 - chip); // 還沒剝落：每個頂點各自讓開＝和整片板子接得起來；剝落後是硬的一塊
  vec3 W = uHR[h] * vec3(base - uHC[h], 0.0) + vec3(uHC[h], 0.0) + uHT[h] + vec3((N * side * aMove.x + T * aMove.y) * (k + 0.035 * sway) + vec2(cos(aLook.w * 40.0), sin(aLook.w * 40.0)) * 3.5 * sin(sway * 1.3), aMove.z * k) + R * vec3((aPos - aCen) * grow + bend, 0.0);
  vec2 c = 0.5 * uRes; float lift = shade * (3.0 + max(W.z, 0.0) * 0.05); W.xy += vec2(0.5, 0.87) * lift; float w = max((uF - W.z) / uF, 0.02) / uZoom;
  gl_Position = vec4((W.x - c.x) / c.x, -(W.y - c.y) / c.y, 1.0408 * w - 0.1224, w); // 真透視：穿過鏡頭的由顯示卡裁掉
  vSrc = aPos; vS = W.xy; vN = R * vec3(0.0, 0.0, 1.0); vRim = aRim; vOut = normalize((R * vec3(aOut, 0.0)).xy + 1e-5); vL = vec4(aLook.x, aLook.y, shade, aLook.w); vE = k; vChip = chip; vNear = clamp((1.0 / w - 1.42) / 1.3, 0.0, 1.0); vGo = mix(clamp(aMove.z * k / 60.0, 0.10, 1.0), 1.0, chip); }`;
export const SHARD_FS = `${LINE}${HASH}${SCENE}${SPACE_FN}${PLATE_FN}
in vec2 vSrc, vS; in vec3 vN; in float vRim, vNear; flat in float vGo, vE, vChip; flat in vec2 vOut; flat in vec4 vL; out vec4 o; uniform float uSoft, uLit;
void main() {
  if (vL.z > 0.5) { o = vec4(0.0, 0.0, 0.02, 0.46 * smoothstep(0.0, 9.0, vRim) * clamp(vE * 5.0, 0.0, 1.0)); return; }
  vec3 n = normalize(vN), col; float li = clamp(dot(n, vec3(-0.35, -0.50, 0.79)), 0.0, 1.0), a = 1.0, tilt = 1.0 - abs(n.z), on = clamp(vE * 6.0, 0.0, 1.0), neg = vL.x, rim = 1e4, side = 1.0;
  if (vChip < 0.5) { vec2 at = lineAt(vSrc).xy; float u = at.x, d = at.y; side = d < 0.0 ? -1.0 : 1.0; rim = abs(d) * (1.0 - uOpen * lens(u) / 150.0) - tearAt(u, side); a = clamp(rim / (fwidth(d) + 1e-4) + 0.5, 0.0, 1.0); if (a <= 0.0) discard; neg = mix(negAt(rim, d, u), vL.x, smoothstep(0.02, 0.30, vE)); }
  if (vNear > 0.03 && uSoft > 0.5) { col = look(vSrc, neg); float r = 8.5 * vNear; for (int i = 0; i < 9; i++) { float g = float(i) * 2.39996, q = sqrt((float(i) + 0.7) / 9.0) * r; vec3 c = raw(vSrc + vec2(cos(g), sin(g)) * q); col += mix(c, dot(c, LUM) * NEG_TONE, neg); } col *= 0.1; a *= smoothstep(0.0, mix(0.6, 7.0, vNear), vRim); }
  else col = look(vSrc, neg);
  if (vChip < 0.5) col += rimAt(rim, neg, side) * (1.0 - 0.75 * on);
  col *= mix(1.0, 0.38 + 0.80 * li, on); vec3 space = sky(vS / uRes + n.xy * 0.45 + vL.w);
  col += space * min(0.60, tilt * 1.7) * on * 1.3; col = mix(col, space * 1.5 + 0.03, vL.y); // 翻轉映出星雲；一部分晶屑整片映星雲
  float w = abs(dot(vec2(-vOut.y, vOut.x), vec2(0.55, -0.83))), px = fwidth(vRim) + 1e-4, wide = mix(0.55, 1.05, step(0.8, w)), line = (1.0 - smoothstep(wide, wide + px, vRim)) * (0.12 + 0.88 * w * w * w) * on; // 依光向有的邊亮、有的邊暗
  col += vec3(0.80, 0.84, 0.95) * line * (1.0 + vNear) * vGo; float f = (1.0 - smoothstep(0.8, 2.6, vRim)) * on * 0.30; col += (vOut.x < 0.0 ? vec3(0.75, 0.15, 0.10) : vec3(0.12, 0.25, 0.95)) * f * (1.0 - vNear);
  o = vec4(min(col * uLit, 1.0), a * mix(1.0, 0.9, vNear)); }`;

// 世界在動的時候（劃、合、癒合），疊在畫好的畫面上。uMix 1＝有畫面的副本（衝擊波推開、畫面彈一下）；0＝沒有副本，只疊光與壓暗（混色 ONE, ONE_MINUS_SRC_ALPHA：rgb 加上去、alpha 壓暗）。
// 金色斷痕（uGold 亮度、uFrom～uTo 還沒癒合的那一段）、唯一一次閃光
export const LIVE_FS = `${LINE}
in vec2 vP; out vec4 o; uniform sampler2D uScene; uniform float uMix, uShockR, uShockA, uSeam, uGold, uFrom, uTo, uDim, uFlash, uZoom; uniform vec2 uShift;
vec3 raw(vec2 p) { return textureLod(uScene, vec2(p.x / uRes.x, 1.0 - p.y / uRes.y), 0.0).rgb; }
void main() {
  vec2 P = 0.5 * uRes + (vP - uShift - 0.5 * uRes) / uZoom; vec4 at = lineAt(P); vec2 N = at.zw; float u = at.x, dl = at.y, ad = abs(dl), side = dl < 0.0 ? -1.0 : 1.0, x = (ad - uShockR) / 38.0, w = uShockA * exp(-x * x);
  float on = smoothstep(uFrom - 0.02, uFrom + 0.05, u) * (1.0 - smoothstep(uTo - 0.05, uTo + 0.02, u)) * uGold, crease = on * (1.0 - smoothstep(1.0, 9.0, ad)), keep = (1.0 - 0.20 * uDim) * (1.0 - exp(-ad / 52.0) * 0.42 * on);
  vec3 add = vec3(0.62, 0.74, 1.0) * w * (0.16 + 0.50 * smoothstep(-0.2, 0.9, x) * (1.0 - smoothstep(0.9, 1.7, x)));
  add += (exp(-ad * ad / 0.7) * 1.69 * vec3(1.0, 0.93, 0.72) + exp(-ad / 5.0) * 0.43 * vec3(1.0, 0.70, 0.28) + exp(-ad / 34.0) * 0.157 * vec3(1.0, 0.62, 0.25)) * on;
  add += (exp(-dl * dl / 5.0) * 2.4 + exp(-ad / 9.0) * vec3(0.62, 0.66, 1.0) * 0.8) * uSeam + vec3(0.95, 0.95, 1.0) * uFlash * (0.30 + 0.70 * exp(-ad / 190.0));
  if (uMix < 0.5) { o = vec4(min(add, 1.0), 1.0 - keep); return; }
  vec2 off = N * side * (w * 23.0 + crease * 2.6); vec3 col = raw(P - off); if (w > 0.02) { vec2 c = N * side * w * 5.0; col.r = raw(P - off - c).r; col.b = raw(P - off + c).b; }
  o = vec4(min(col * keep + add, 1.0), 1.0); }`;

// 刀光帶子（跟手指的光刃、靜格的白線、殘留刀光共用）：aV −1～1 橫向、aW 這一點的芯寬（px）。疊加混色。照 v5.py blade()：白芯＋冷紫＋大範圍淡藍。
export const BLADE_VS = `#version 300 es
precision highp float; in vec2 aPos; in float aV, aW; uniform vec2 uRes; out float vV, vW;
void main() { vV = aV; vW = aW; gl_Position = vec4(aPos.x / uRes.x * 2.0 - 1.0, 1.0 - aPos.y / uRes.y * 2.0, 0.0, 1.0); }`;
export const BLADE_FS = `#version 300 es
precision highp float; in float vV, vW; out vec4 o; uniform float uK, uHalf; uniform vec3 uFlow; // uFlow：(沿線方向/波長, 相位)
void main() { float a = abs(vV) * uHalf, w = max(vW, 0.02), on = smoothstep(0.30, 1.1, w);
  vec3 c = exp(-a * a / (w * w)) * vec3(2.43) + exp(-a / (w * 3.0 + 2.7)) * vec3(0.365, 0.34, 0.62) + exp(-a / 60.0) * vec3(0.069, 0.076, 0.165);
  float s = 0.5 + 0.5 * sin(dot(gl_FragCoord.xy, uFlow.xy) - uFlow.z); s = s * s * s; c *= 0.90 + 0.42 * s * s; // 一道道亮段順著刀向流
  o = vec4(c * uK * on * (1.0 - smoothstep(0.75, 1.0, abs(vV))), 1.0); }`;
// 速度線：細長菱形，芯＋一點冷紫暈
export const STREAK_VS = `#version 300 es
precision highp float; in vec2 aPos; in vec4 aK; uniform vec2 uRes; out vec4 vK; void main() { vK = aK; gl_Position = vec4(aPos.x / uRes.x * 2.0 - 1.0, 1.0 - aPos.y / uRes.y * 2.0, 0.0, 1.0); }`;
export const STREAK_FS = `#version 300 es
precision highp float; in vec4 vK; out vec4 o; // vK：(沿線 −1～1, 橫向 px, 半寬 px, 亮度)
void main() { float t = 1.0 - abs(vK.x), a = abs(vK.y), w = vK.z * t; o = vec4(((1.0 - smoothstep(w - 0.15, w + 0.35, a)) * vec3(0.90, 0.90, 0.95) + exp(-a / 3.0) * t * vec3(0.16, 0.145, 0.30)) * vK.w, 1.0); }`;

// 一張貼圖貼在 css px 的框裡（介面貼進整張畫面、主角疊回最前面）。uFlip 1＝貼圖是畫布緩衝（v 向上）；貼圖已乘 alpha；uNeg 負片（同 negOf 的色調，輪廓由貼圖自己算）
export const SPRITE_VS = `#version 300 es
precision highp float; uniform vec2 uRes; uniform vec4 uBox; uniform float uFlip; out vec2 vUv;
void main() { vec2 q = vec2(gl_VertexID & 1, gl_VertexID >> 1), p = uBox.xy + q * uBox.zw; vUv = vec2(q.x, mix(q.y, 1.0 - q.y, uFlip)); gl_Position = vec4(p.x / uRes.x * 2.0 - 1.0, 1.0 - p.y / uRes.y * 2.0, 0.0, 1.0); }`;
export const SPRITE_FS = `#version 300 es
precision highp float; in vec2 vUv; out vec4 o; uniform sampler2D uTex; uniform vec4 uBox; uniform float uNeg, uK, uInv;
float g(vec2 u) { return dot(textureLod(uTex, u, 0.0).rgb, vec3(0.3, 0.59, 0.11)); }
void main() { vec4 c = textureLod(uTex, vUv, 0.0); if (uNeg > 0.0) { float m = dot(c.rgb, vec3(0.3, 0.59, 0.11)), i = 0.0, q = 0.0; for (int k = 0; k < 4; k++) { float a = float(k) * 1.5708 + 0.5; vec2 d = vec2(cos(a), sin(a)); i += g(vUv + d * 0.7 / uBox.zw); q += g(vUv + d * 2.1 / uBox.zw) + g(vUv + vec2(d.x - d.y, d.x + d.y) * 1.485 / uBox.zw); } float lap = abs(q * 0.125 - i * 0.25);
  c.rgb = mix(c.rgb, m * vec3(0.288, 0.32, 0.496) + smoothstep(0.095, 0.175, lap) * vec3(0.165, 0.188, 0.235) * c.a, uNeg); } if (uInv > 0.0) c.rgb = vec3(c.a - dot(c.rgb, vec3(0.3, 0.59, 0.11))); o = c * uK; }`;

// 盧恩（圖集裡一格一字，strike.mjs runeAtlas 用奧丁之眼的字形與發光小圖畫好）：aUv 圖集位置、aA 亮度、aLod 糊度（掠過鏡頭的大字）。疊加混色。
export const RUNE_VS = `#version 300 es
precision highp float; in vec2 aPos, aUv, aA; uniform vec2 uRes; out vec2 vUv, vA; void main() { vUv = aUv; vA = aA; gl_Position = vec4(aPos.x / uRes.x * 2.0 - 1.0, 1.0 - aPos.y / uRes.y * 2.0, 0.0, 1.0); }`;
export const RUNE_FS = `#version 300 es
precision highp float; in vec2 vUv, vA; out vec4 o; uniform sampler2D uTex; void main() { float v = texture(uTex, vUv, vA.y).r; o = vec4((vec3(1.0, 0.64, 0.24) * smoothstep(0.0, 0.75, v) * 0.95 + vec3(0.75, 0.80, 0.75) * smoothstep(0.62, 0.98, v)) * vA.x, 1.0); }`; // 圖集只存亮度（一格一位元組）：暗＝金色光暈、亮＝奶白字芯

// 傷害數字（odin-strike-numbers.mjs numberQuads）：一次畫完；一個實例＝一張小圖。圖集已乘 alpha，aLook＝(不透明度, 疊加, 明度)：疊加時輸出的 alpha 是 0＝同一次繪製裡蓋上去和加亮都有
export const NUMBER_VS = `#version 300 es
precision highp float; in vec4 aBox, aRect; in float aRot; in vec3 aLook; uniform vec2 uRes, uAtlas; out vec2 vUv; out vec3 vLook;
void main() { vec2 q = vec2(gl_VertexID & 1, gl_VertexID >> 1), d = (q - 0.5) * aBox.zw; float c = cos(aRot), s = sin(aRot); vec2 p = aBox.xy + vec2(c * d.x - s * d.y, s * d.x + c * d.y); vUv = (aRect.xy + q * aRect.zw) / uAtlas; vLook = aLook; gl_Position = vec4(p.x / uRes.x * 2.0 - 1.0, 1.0 - p.y / uRes.y * 2.0, 0.0, 1.0); }`;
export const NUMBER_FS = `#version 300 es
precision highp float; in vec2 vUv; in vec3 vLook; out vec4 o; uniform sampler2D uTex; void main() { vec4 c = texture(uTex, vUv); o = vec4(c.rgb * vLook.z, c.a * (1.0 - vLook.y)) * vLook.x; }`;

// 招式名稱的一個水墨大字（odin-strike-words.mjs）：遮罩存的是離筆畫邊的距離 → 黑墨、緊貼的白邊、往外散的白光都由距離算，放大也是銳利的。uGlyph 角落 (uv px)；uBody 墨塊中心；uPose (中心 css px, 縮放)；uHot 剛砸下比較亮（六字連砸，亮度壓低才過得了光敏上限：一秒內閃超過 3 次的面積 <25%）。uGlow 白光的倍率（烙進彩色畫面時要小）；uInv 1＝黑白反轉；uSheet (一格多大, 圖寬, 圖高, 筆畫外記到幾 px)；uSoft 剛飛進來的糊；uWipe (退場 0～1, 起點, 1／長度)＝乾筆飛白掃掉；uPass 0 一次畫完、1 只畫白光白邊、2 只畫墨（整串字先畫完所有白邊再畫墨：後面的字不會用白邊切斷前面的）；uFill.a > 0＝不畫字，整面填一個顏色（壓暗用）
export const INK_VS = `#version 300 es
precision highp float; uniform vec2 uRes, uCell, uBody; uniform vec4 uPose, uFill, uSheet; uniform float uRot; out vec2 vUv, vP;
void main() { vec2 q = vec2(gl_VertexID & 1, gl_VertexID >> 1) * uSheet.x; vUv = (uCell + q) / uSheet.yz; vec2 d = (q - uBody) * uPose.zw; float c = cos(uRot), s = sin(uRot); vec2 p = uFill.a > 0.0 ? q / max(uSheet.x, 1.0) * uRes : uPose.xy + vec2(c * d.x - s * d.y, s * d.x + c * d.y); vP = p; gl_Position = vec4(p.x / uRes.x * 2.0 - 1.0, 1.0 - p.y / uRes.y * 2.0, 0.0, 1.0); }`;
export const INK_FS = `#version 300 es
precision highp float; in vec2 vUv, vP; out vec4 o; uniform sampler2D uTex; uniform vec2 uT; uniform vec4 uPose, uFill, uSheet, uWipe; uniform float uHot, uUnit, uGlow, uInv, uSoft, uPass;
float h2(vec2 p) { vec3 a = fract(vec3(p.xyx) * 0.1031); a += dot(a, a.yzx + 33.33); return fract((a.x + a.y) * a.z); }
float brush(vec2 p) { vec2 q = vec2(dot(p, uT) / 62.0, dot(p, vec2(-uT.y, uT.x)) / 2.6) / uUnit, i = floor(q), f = fract(q); f = f * f * (3.0 - 2.0 * f); return mix(mix(h2(i), h2(i + vec2(1.0, 0.0)), f.x), mix(h2(i + vec2(0.0, 1.0)), h2(i + 1.0), f.x), f.y) * 3.4 - 1.7; } // 乾筆的飛白：順著刀向拉長的絲
float halo(float d, float s) { float x = max(d, 0.0) / s; return 0.5 * exp(-0.8 * x - 0.35 * x * x); } // 約等於糊開 s px 的亮度
void main() { if (uFill.a > 0.0) { o = vec4(uFill.rgb * uFill.a, uFill.a); return; } float k = sqrt(uPose.z * uPose.w), t = texture(uTex, vUv).r * (uSheet.w + 10.0) - 10.0, d = t * k / uUnit, w = max(fwidth(d) * 0.8, 0.01) + uSoft;
  float ink = (1.0 - smoothstep(-w, w, d)), edge = (1.0 - smoothstep(1.5, 3.4, d)); vec3 g = (halo(d, 9.0 + 16.0 * uHot) * (0.73 + 0.62 * uHot) * vec3(0.93, 0.95, 1.08) + halo(d, 30.0) * (0.24 + 0.30 * uHot) * vec3(0.75, 0.80, 1.10)) * (1.0 - smoothstep(uSheet.w * 0.59, uSheet.w, t)) * uGlow;
  if (uWipe.x > 0.0) { float left = clamp(((dot(vP, uT) - uWipe.y) * uWipe.z + brush(vP) * 0.16 + 0.42 - uWipe.x * 1.75) * 5.0, 0.0, 1.0); ink *= left; edge *= left; g *= 1.0 - uWipe.x; } // 退場：沿刀的方向掃掉
  if (uInv > 0.0) { o = vec4(vec3(mix(edge * 0.05, 0.98, ink)), 1.0 - (1.0 - edge) * (1.0 - ink) * (1.0 - min(dot(g, vec3(0.3, 0.59, 0.11)), 1.0))); return; }
  if (uPass > 1.5) { edge = 0.0; g = vec3(0.0); } else if (uPass > 0.5) ink = 0.0;
  o = vec4(mix(mix(g, vec3(0.98, 0.98, 1.0), edge), vec3(0.035, 0.031, 0.051), ink), 1.0 - (1.0 - edge) * (1.0 - ink)); }`;

// 總傷害背後的星雲（動作在 odin-strike-total.mjs bloomAt）：九團雲往外鼓、邊緣被雜訊咬成雲絲；顏色與紋路是這一刀那張星雲，最亮的一塊對準字。混色＝預乘透明度，「吸掉多少後面的光」和「自己發多少光」分開（同身上的星雲 odin-strike-aura.mjs）
// uAt 中心與半徑（css px）；uGo：撐開幾成、炸開後幾秒、濃度、種子；uWipe：掃掉幾成、從哪裡起（沿刀向 px）、1÷長度
export const BLOOM_VS = `#version 300 es
precision highp float; uniform vec2 uRes; uniform vec4 uAt; out vec2 vP;
void main() { vP = uAt.xy + (vec2(gl_VertexID & 1, gl_VertexID >> 1) * 2.0 - 1.0) * uAt.zw * 1.62; gl_Position = vec4(vP.x / uRes.x * 2.0 - 1.0, 1.0 - vP.y / uRes.y * 2.0, 0.0, 1.0); }`;
export const BLOOM_FS = `#version 300 es
precision highp float; in vec2 vP; out vec4 o; uniform vec2 uT, uNebO; uniform mat2 uNebM; uniform sampler2D uNeb; uniform vec4 uAt, uGo, uPuff[9]; uniform vec3 uWipe; uniform float uUnit;
float hash(vec2 p) { uvec2 q = uvec2(ivec2(p)); uint n = q.x * 1664525u + q.y * 22695477u; n = (n ^ (n >> 15)) * 2246822519u; n ^= n >> 13; return float(n & 0xffffffu) / 16777215.0; }
float vn(vec2 p) { vec2 i = floor(p), f = fract(p); f = f * f * (3.0 - 2.0 * f); return mix(mix(hash(i), hash(i + vec2(1.0, 0.0)), f.x), mix(hash(i + vec2(0.0, 1.0)), hash(i + 1.0), f.x), f.y); }
float fbm(vec2 p) { return vn(p) * 0.52 + vn(p * 2.07 + 17.0) * 0.29 + vn(p * 4.3 + 5.0) * 0.19; }
const vec3 LUM = vec3(0.3, 0.59, 0.11);
vec3 vivid(vec3 c, float k) { return max(mix(vec3(dot(c, LUM)), c, k), 0.0); }
void main() {
  vec2 p = vP; float gone = 1.0;
  if (uWipe.x > 0.0) { float s = max(uWipe.x * 1.5 - 0.25 - (dot(p, uT) - uWipe.y) * uWipe.z, 0.0); p += uT * s * 0.62 / uWipe.z; vec2 e = abs(vP - uAt.xy) / uAt.zw; gone = exp(-s * s * 9.0) * (1.0 - 0.55 * uWipe.x) * (1.0 - smoothstep(1.1, 1.6, max(e.x, e.y))); } // 退場：順刀的方向帶走、拉成絲；拖到這一塊的邊界前先淡掉，不會切出直邊
  vec2 q = (p - uAt.xy) / uAt.zw; if (q.y > 0.0) q.y *= 1.16; if (dot(q, q) > 2.6) discard; float age = uGo.y, thin = 1.0, sum = 0.02; vec2 off = vec2(0.0);
  for (int i = 0; i < 9; i++) { vec2 v = (q - uPuff[i].xy) * uPuff[i].z; float w = exp(-dot(v, v) * 1.5); thin *= 1.0 - 0.82 * w; sum += w; off += w * (fract(float(i) * vec2(0.618, 0.414) + 0.3) - 0.5); }
  vec2 n = q * vec2(uAt.z / uAt.w, 1.0) * 1.35 + uGo.w * 9.0, away = q / (length(q) + 0.25), d = vec2(fbm(n * 1.5 - away * age * 0.22), fbm(n * 1.5 + 5.2 - away * age * 0.22)) - 0.5; // 紋路順著往外的方向慢慢翻
  float f = fbm(n * 2.2 + d * 2.3 - away * age * 0.3) + (vn(n * 11.0 + d * 7.0) - 0.5) * 0.18, wisp = smoothstep(0.34, 0.7, f), body = 1.0 - thin, dens = smoothstep(0.06, 0.95, body * (0.46 + 1.14 * f) - (1.0 - body) * (1.0 - f) * 0.65) * (1.0 - 0.5 * smoothstep(0.5, 1.05, q.y)); // 越外圈被雜訊咬得越深：邊緣是翻捲的雲絲，不是圓。字下面是主角：淡一半
  vec3 c = textureLod(uNeb, uNebO + 0.5 + uNebM * ((p - uAt.xy) * 0.82 / (0.45 + 0.55 * uGo.x) + (d * 44.0 + off / sum * 130.0) * uUnit), 0.0).rgb * 1.15; float l = dot(c, LUM), k = l / (l + 0.05), gas = smoothstep(0.5, 1.6, k), dust = (1.0 - smoothstep(0.4, 0.85, k));
  vec3 tint = vivid(c, 1.9) * (0.3 / (l + 0.12)); c = vivid(c * mix(1.5, 0.7, smoothstep(0.25, 0.65, l)), 1.55 + 0.9 * smoothstep(0.4, 0.75, l)); // 圖裡暗的地方補它自己的底色：整團是一片雲，不是黑影
  vec3 em = (c * (0.5 + 1.15 * gas * (0.45 + 0.75 * wisp)) + tint * (0.5 + 0.45 * wisp) * (1.0 - 0.6 * gas)) * (1.0 - 0.5 * dust) * (1.0 + 0.5 * exp(-age * 7.0)) * 1.22 * dens;
  float ab = dens * (0.56 + 0.16 * wisp + 0.14 * dust), top = max(em.r, max(em.g, em.b)); em *= min(1.0, 0.76 / max(top, 1e-3)); // 封頂：不會洗成一片白，黑字白邊一直最清楚
  o = vec4(em, min(ab, 0.78)) * uGo.z * gone; if (max(o.a, top * uGo.z * gone) < 0.004) discard; }`;
// 前面的字在砸：小星塵往最後那個字的位置聚。uGo：聚到幾成、濃度、種子、倍率
export const DUST_VS = `#version 300 es
precision highp float; uniform vec2 uRes; uniform vec4 uAt, uGo; out vec2 vP; flat out float vK;
float hash(float f, uint k) { uint n = uint(f) * 4u + k + uint(uGo.z * 977.0); n = (n ^ (n >> 15)) * 2246822519u; n = (n ^ (n >> 13)) * 3266489917u; return float((n ^ (n >> 16)) & 0xffffffu) / 16777215.0; }
void main() { float i = float(gl_InstanceID), late = hash(i, 1u) * 0.45, u = clamp((uGo.x - late) / (1.0 - late), 0.0, 1.0), near = u * u * u, a = hash(i, 0u) * 6.2832 + (1.0 - near) * 0.9 * (hash(i, 2u) - 0.3); int k = gl_VertexID; vP = vec2(k == 1 || k == 2 || k == 4 ? 1.0 : -1.0, k == 2 || k == 4 || k == 5 ? 1.0 : -1.0);
  vK = smoothstep(0.0, 0.14, u) * (0.5 + 0.5 * hash(i, 2u)) * (1.0 - 0.4 * near); vec2 v = uAt.xy + vec2(cos(a), sin(a)) * uAt.zw * (0.55 + 0.75 * hash(i, 3u)) * (1.0 - near) + vP * (2.6 + 4.6 * hash(i, 1u) * hash(i, 3u)) * uGo.w; gl_Position = vec4(v.x / uRes.x * 2.0 - 1.0, 1.0 - v.y / uRes.y * 2.0, 0.0, 1.0); }`;
export const DUST_FS = `#version 300 es
precision highp float; in vec2 vP; flat in float vK; out vec4 o; uniform vec4 uGo; uniform vec3 uTone;
void main() { float p = (exp(-dot(vP, vP) * 5.0) - 0.007) * vK * uGo.y; if (p <= 0.0) discard; o = vec4(mix(uTone, vec3(1.0), 0.4) * p, p * 0.5); }`;

// 拖曳中的光縫：沿手指走過的路裂開一道，縫裡看得到星雲、中間一線白芯、縫口白邊、往外冷紫光暈。aV −1～1 橫向（uHalf px）、aW 這裡的半寬。一次畫完：縫裡蓋掉畫面、光暈加上去（ONE, ONE_MINUS_SRC_ALPHA）
export const SEAM_VS = `#version 300 es
precision highp float; in vec2 aPos; in float aV, aW; uniform vec2 uRes; out float vV, vW; out vec2 vP;
void main() { vV = aV; vW = aW; vP = aPos; gl_Position = vec4(aPos.x / uRes.x * 2.0 - 1.0, 1.0 - aPos.y / uRes.y * 2.0, 0.0, 1.0); }`;
export const SEAM_FS = `#version 300 es
precision highp float; in float vV, vW; in vec2 vP; out vec4 o; uniform float uK, uHalf, uTime; uniform vec2 uRes; uniform vec3 uTone; uniform sampler2D uNeb;
void main() { float a = abs(vV) * uHalf, w = vW, on = smoothstep(0.15, 1.2, w), px = fwidth(a) + 1e-3, in_ = (1.0 - smoothstep(w - px, w + px, a)) * on, d = max(a - w, 0.0); vec2 q = (vP - 0.5 * uRes) / max(uRes.x, uRes.y) * 0.66 + vec2(sin(uTime * 0.9), cos(uTime * 0.7)) * 0.03;
  vec3 neb = min(textureLod(uNeb, q + 0.5, 0.0).rgb * 1.6 + uTone * 0.09, 1.0), core = vec3(1.0) * exp(-a * a / (0.05 * w * w + 0.35)) * 0.95, rim = vec3(0.92, 0.90, 1.0) * exp(-pow((a - w - 0.6) / 1.0, 2.0));
  vec3 glow = uTone * 0.92 * (exp(-d / 4.5) * 0.62 + exp(-d / 13.0) * 0.30) * (0.9 + 0.1 * sin(uTime * 19.0)) * (1.0 - smoothstep(0.7, 1.0, abs(vV))) * smoothstep(0.0, 2.2, w); // 光暈（起筆端跟著收尖）
  o = vec4(mix(glow, neb + core, in_) + rim * on, in_) * uK; }`;
// 累積與可以斬了（R43～R48）：負片從主角身上擴開、再收回去；同一種負片（negOf 的色調與輪廓線），主角自己（uHero：主角的遮罩，被樹和房子擋住的地方已經扣掉）保持原色，貼著主角的地方不畫輪廓線＝沒有白邊。
// uC 圓心（主角）、uR 半徑 px、uAll 1＝已經蓋滿（不用算邊）、uK 濃度、uZoom 停的那一拍推近一點、uGlow 收到底主角身上亮一下。邊緣不是完美的圓：用雜訊推進推出，帶一道很細的亮邊。圈外不畫（discard）：原本的畫面留著
// 抓節奏的兩個環：目標環（金；帶子寬＝Perfect 的範圍）、縮圈（白；貼著一圈盧恩，越近越密）、你按在這裡、碎成符文。主角在最前面（uHero 的遮罩）；近鏡頭人把環整個擋住時 uOver 變 1，環畫到身上。
// 線自己發亮、兩旁壓一圈暗邊 → 白天草地、夜裡、怪很多都看得清楚。回傳已乘透明度。uGoal（半徑, 帶子半寬, 亮度, 重疊那一下）、uShrink（半徑, 亮度, 符文多高, 0）、uGhost（半徑, 亮度, 0, 0）、uLamp 減少動態時亮到第幾段（−1＝整圈）、uBurst 碎了幾成（−1＝沒有）
// 有負片的格子併在 PULSE_FS 同一趟畫（不多一次繪製）；沒有負片時（空拍、省電、丙）RING_FS 只畫環附近那一小塊，不讀畫面
const RING = `
uniform sampler2D uRunes; uniform vec4 uGoal, uShrink, uGhost; uniform vec3 uTint; uniform float uSide, uSpin, uLamp, uBurst, uDark, uOver;
const float TAU = 6.28319, SLOTS = 24.0; const vec3 GOLD = vec3(1.0, 0.79, 0.32), WHITE = vec3(0.96, 0.97, 1.0);
vec4 lay(vec4 a, vec4 b) { return vec4(b.rgb + a.rgb * (1.0 - b.a), b.a + a.a * (1.0 - b.a)); } // b 疊在 a 上（都已乘透明度）
vec4 wire(float d, float w, vec3 c, float k) { float x = abs(d), core = (1.0 - smoothstep(w - 0.4, w + 0.6, x)), dark = (1.0 - smoothstep(w + 0.4, w + 4.6 * uUnit, x)) * 0.55, haze = exp(-max(x - w, 0.0) / (5.0 * uUnit)) * 0.34; return vec4(c * (core + haze * (1.0 - core)), max(core, dark)) * k; }
float rune(float i, vec2 v) { if (max(abs(v.x), abs(v.y)) > 0.5) return 0.0; float g = mod(i * 7.0 + 3.0, 24.0); return textureLod(uRunes, (vec2(mod(g, 5.0), floor(g / 5.0)) + 0.5 + v * 0.62) / 5.0, 0.7).r; } // 盧恩圖集一格一字（同 RUNE_FS）；字頭朝外
vec3 gilt(float g) { return GOLD * smoothstep(0.0, 0.75, g) * 0.95 + vec3(0.35, 0.40, 0.55) * smoothstep(0.60, 0.98, g); }
vec4 ringsAt(vec2 p) {
  vec2 d = p - uC; float r = length(d), a = fract(atan(d.y, d.x) / TAU + 1.0), q = fract(a + uSpin) * SLOTS, i = floor(q), f = fract(q) - 0.5; vec4 s = vec4(0.0);
  if (uGoal.z > 0.0) { float x = r - uGoal.x, lit = uGoal.z; if (uLamp > -0.5) { float w = fract(a + 0.25) * 4.0; lit *= mix(0.25, 1.0, step(floor(w) + 0.5, uLamp)) * smoothstep(0.0, 0.06, 0.5 - abs(fract(w) - 0.5)); } // 減少動態：四段燈，從正上方順時針一段一段亮
    s = lay(mix(vec4(GOLD * 0.21, 0.17), vec4(GOLD * 0.07, 0.50), uDark) * (1.0 - smoothstep(uGoal.y - 0.7, uGoal.y + 0.7, abs(x))) * lit, wire(x, (1.15 + 0.35 * uDark) * uUnit, GOLD, lit)); }
  s.rgb += GOLD * exp(-abs(r - uGoal.x) / (13.0 * uUnit)) * uGoal.w * 0.85;
  if (uGhost.y > 0.0) s = lay(s, wire(r - uGhost.x, 1.3 * uUnit, uTint, uGhost.y));
  if (uShrink.y > 0.0) { s = lay(s, wire(r - uShrink.x, 1.45 * uUnit, WHITE, uShrink.y)); float g = rune(i, vec2(f * TAU * r / SLOTS, uShrink.x + uSide * (uShrink.z * 0.5 + 5.0 * uUnit) - r) / uShrink.z); s = lay(s, vec4(gilt(g), smoothstep(0.1, 0.7, g) * 0.6) * uShrink.y); }
  if (uBurst >= 0.0) { float e = 1.0 - pow(1.0 - uBurst, 3.0), z = h11(i + 1.7), c = cos((z - 0.5) * 2.6 * e), w = sin((z - 0.5) * 2.6 * e), left = pow(1.0 - uBurst, 1.3); // 環碎掉：一段段往外散，每一塊變成一個字，快慢不一（不是一個往外擴的圓）
    vec2 v = mat2(c, -w, w, c) * vec2(f * TAU * r / SLOTS, uGoal.x + uUnit * (8.0 + (30.0 + 100.0 * z) * e) - r) / (uUnit * (18.0 + 12.0 * h11(i + 9.1)) * (1.0 - 0.3 * uBurst)); float g = rune(i, v);
    s = lay(s, wire(r - uGoal.x - uUnit * 52.0 * h11(i + 4.3) * e, 1.3 * uUnit, GOLD, (1.0 - smoothstep(0.36, 0.5, abs(f))) * left * left)); s = lay(s, vec4(gilt(g) * 1.15, smoothstep(0.1, 0.7, g) * 0.6) * left); }
  vec2 b = (p - uBox.xy) / max(uBox.zw, 1.0); if (uBox.z > 0.0 && min(b.x, b.y) > 0.0 && max(b.x, b.y) < 1.0) s *= 1.0 - (1.0 - uOver) * textureLod(uHero, vec2(b.x, 1.0 - b.y) * uSpan, 0.0).r;
  return min(s, 1.0); }`;
export const PULSE_FS = `#version 300 es
precision highp float; uniform vec2 uRes;${HASH}${SCENE}
in vec2 vP; out vec4 o; uniform sampler2D uHero; uniform vec4 uBox; uniform vec2 uSpan, uC; uniform float uR, uAll, uK, uZoom, uSeed, uUnit, uGlow, uFlip, uCore, uWave, uRing; // uRing 1＝這一格有抓節奏的環。uFlip 1＝負片在圈外面、uCore 那時圈裡面幾成、uWave 邊緣多霧（1＝心跳的樣子、0＝乾淨的圓）。uBox 遮罩在畫面的框（css px；寬 0＝沒有）、uSpan 遮罩用到貼圖的幾成。左半：紅＝看得到主角幾成、綠＝被前面的怪擋住幾成；右半：身上的星雲（預乘透明度）
float n1(vec2 p) { vec2 i = floor(p), f = fract(p); f = f * f * (3.0 - 2.0 * f); return mix(mix(h21(i), h21(i + vec2(1.0, 0.0)), f.x), mix(h21(i + vec2(0.0, 1.0)), h21(i + 1.0), f.x), f.y); }
vec4 layer(vec2 p, float right) { vec2 q = (p - uBox.xy) / max(uBox.zw, 1.0); return uBox.z > 0.0 && min(q.x, q.y) > 0.0 && max(q.x, q.y) < 1.0 ? textureLod(uHero, vec2(q.x, 1.0 - q.y) * uSpan + vec2(right, 0.0), 0.0) : vec4(0.0); }
float own(vec2 p) { return layer(p, 0.0).r; }${RING}
void main() {
  vec4 s = uRing > 0.5 ? ringsAt(vP) : vec4(0.0);
  vec2 d = vP - uC; float r = length(d), m = uK, rim = 0.0, glow = uGlow * exp(-r * r / (uUnit * uUnit * 1500.0));
  if (uAll < 0.5) { // 邊緣只看方向（不會有孤島）：大起伏慢慢推進推出；再用細雜訊把交界暈成霧
    vec2 w = d / max(r, 1.0); float e = n1(w * 2.1 + uSeed) * 0.55 + n1(w * 4.7 + uSeed * 1.7) * 0.30 + n1(w * 9.0 + uSeed * 2.3) * 0.15 - 0.5, edge = uR * (1.0 + 0.30 * e * uWave), soft = mix(uUnit * 0.9, uUnit * 7.0 + uR * 0.03, uWave), haze = n1(vP / (uUnit * 13.0) + uSeed) * 0.6 + n1(vP / (uUnit * 5.0) - uSeed) * 0.4 - 0.5;
    float on = (1.0 - smoothstep(-soft, soft, r - edge + haze * soft * 1.6 * uWave)); m *= uFlip > 0.5 ? 1.0 - on * (1.0 - uCore) : on; rim = uWave * exp(-pow((r - edge) / (uUnit * 1.2), 2.0)) * (0.45 + 0.55 * n1(w * 6.0 - uSeed)) * smoothstep(0.0, uUnit * 40.0, uR) * uK; if (m < 0.004 && rim < 0.01 && glow < 0.004 && s.a + s.r < 0.004) discard; }
  vec2 p = uC + d / uZoom, h = vec2(2.6, 0.0) * uUnit; float mine = own(p), near = max(mine, max(max(own(p + h), own(p - h)), max(own(p + h.yx), own(p - h.yx)))); vec3 c = raw(p), n = dot(c, LUM) * NEG_TONE;
  if (m > 0.0 && mine < 0.996 && near < 0.99) n += lineOf(vP) * (1.0 - near) * vec3(0.165, 0.188, 0.235);
  o = vec4(min(mix(c, n, m * (1.0 - mine)) + rim * (1.0 - mine) * vec3(0.42, 0.46, 0.60) + glow * vec3(0.80, 0.84, 1.0), 1.0), 1.0);
  vec4 cloud = layer(p, 0.5) * m * (1.0 - mine) * (1.0 - layer(p, 0.0).g); o.rgb = o.rgb * (1.0 - cloud.a) + cloud.rgb; o.rgb = min(o.rgb * (1.0 - s.a) + s.rgb, 1.0); }`; // 負片之後再疊一次星雲：透過雲看到的草地還是負片；前面的怪照樣擋住
// 只有環的那幾格（空拍、省電、丙）：環附近的一塊方形，疊在畫好的畫面上（ONE, ONE_MINUS_SRC_ALPHA）
export const RING_VS = `#version 300 es
precision highp float; uniform vec2 uRes, uC; uniform float uFar; out vec2 vP;
void main() { vP = uC + (vec2(gl_VertexID & 1, gl_VertexID >> 1) * 2.0 - 1.0) * uFar; gl_Position = vec4(vP.x / uRes.x * 2.0 - 1.0, 1.0 - vP.y / uRes.y * 2.0, 0.0, 1.0); }`;
export const RING_FS = `#version 300 es
precision highp float; in vec2 vP; out vec4 o; uniform sampler2D uHero; uniform vec4 uBox; uniform vec2 uSpan, uC; uniform float uUnit;${HASH}${RING}
void main() { o = ringsAt(vP); }`;
