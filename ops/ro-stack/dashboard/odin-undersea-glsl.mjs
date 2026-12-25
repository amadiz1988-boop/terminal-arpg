// G8L-211 海底洞窟的著色器（執行端在 odin-undersea.mjs，生物的數字在 odin-undersea-life.mjs）。只有字串處理，node 測試直接拿 Legacy 真的原文驗。
// 前半：天空、微粒、氣泡、光暈、泥沙、生物、玻璃各自的程式。後半 underseaShaders：把遊戲自己的著色器「原廠霧」那一行換成水（吸收＋散射），地面、房子、人物、特效同一條算式。
//   水裡那幾張圖的地面、房子、珊瑚自己編一份（odin-water.mjs）；人物與特效整個遊戲共用一份，uwA.x＝0 時走原式。
// iPhone 一支著色器最多讀 16 張圖：房子加上光影包已用 15 張，所以水裡那份不讀雲影（用平均值）與窗戶表（海底沒有窗），剪影也縮小塞進水色小圖。
const NL = JSON.parse('"\\n"'); // 同 odin-gfx-glsl.mjs：打包器不把換行折進字面值
export const FULL = ['#version 300 es', 'out vec2 vN; void main() { vN = vec2(float((gl_VertexID & 1) << 2), float((gl_VertexID & 2) << 1)) - 1.0; gl_Position = vec4(vN, 1.0, 1.0); }'].join(NL);
export const COPY = ['#version 300 es', 'precision highp float; uniform sampler2D uT; in vec2 vN; out vec4 o; void main() { o = vec4(texture(uT, vN * 0.5 + 0.5).ra, 0.0, 1.0); }'].join(NL); // 剪影縮一半放進水色小圖的空位，只做一次
// 每一支著色器共用的一塊參數（一格只送一次，448 位元組）＋水的算法
export const BLOCK = [
  'layout(std140) uniform UW { highp vec4 uwA, uwK, uwC, uwZ, uwB, uwV, uwU, uwS, uwI, uwG, uwF, uwL, uwQ, uwX, uwY, uwR, uwO[12]; };',
  // uwA＝(水裡幾成：0 原廠、1 水裡、中間＝淡進淡出, 秒, 光紋強度, 人物吃幾成水)；uwK＝(紅, 綠, 藍 每格吸收, 每格散射)；uwC 平視的水色、w＝自己的燈在水裡的霧光；uwZ 往上看；uwB 往下看；uwV＝(2/寬, 2/高, tanX, tanY)
  // uwU、uwX、uwY＝世界的「上、東、北」在眼睛座標；uwS＝人物染色；uwI＝光紋（第幾張, 下一張, 比例, 縮放）；uwG＝地面烘好的燈光改成什麼顏色、w＝珊瑚
  // uwF＝同一股水流（位移 x, 位移 z, 速度 x, 速度 z）；uwL＝潛水艇自己的燈（顏色, 幾格減半）；uwQ＝(泥沙, 珊瑚厚度, 遠處變糊, 水的濃淡不均)；uwR＝(影子剩幾成, 影子多糊, 貼地那一圈, 越深海雪落得越明顯)
  // uwU、uwX、uwY 的 w＝眼睛在世界哪裡（y、x、z）；uwZ.w、uwB.w＝影子往哪邊斜（高 1 格偏幾格）
  // uwO＝頭頂的生物，最多三隻，每隻四格，天上那隻和地上的影子讀同一份：(x, z, 頭的方向 cos、sin ÷ 身長)、(世界 y, 影子多濃, 邊多軟, 每高一格再軟多少)、(身體彎多少, 尾巴甩多少, 甩到哪, 哪一種)、(拍翼多大, 拍到哪, ±1/cos(傾斜)，正負＝往哪邊傾, 翅膀從離中線多遠開始)
  // 身體座標：x 頭 +0.5～尾 −0.5，y 左右。下面兩個算式：天上拿來彎身體、地上反過來算，所以影子的拍翼、甩尾、轉向一定和頭上那隻一樣
  'float uwTurn(float x, vec4 c) { float s = 0.5 - x; return c.x * x * x + c.y * s * s * sin(c.z + x * 5.0); }',
  'vec2 uwFlap(float w, vec4 e) { float p = e.y - 2.4 * w; return e.x * vec2(sin(p), 0.14 * cos(p)); }', // (翹多高, 前後划多少)；2.4：翼尖比身體慢半拍
  'vec2 uwSpot(vec2 u) { return (0.5 + clamp(u, 0.0, 1.0) * vec2(47.0, 95.0)) / vec2(180.0, 128.0); }', // 水色小圖在 uwSee 的左上 48x96；右邊 128x128 是剪影（給影子用，建築才不必多佔一張圖）
  'vec3 uwBack(float h) { return mix(mix(uwC.rgb, uwZ.rgb, smoothstep(0.02, 0.62, h)), uwB.rgb, smoothstep(0.0, 0.45, -h)); }',
  'float uwMurk(vec3 w) { return 1.0 + uwQ.w * sin(w.x * 5.0 + uwA.y * 0.03 + 2.0 * sin(w.y * 4.0 - uwA.y * 0.025)) * sin(w.y * 6.0 + w.z * 4.0 - uwA.y * 0.035); }', // 水不是均勻的：有的地方濃一點，遠處建築才不會整片一樣平
  'vec3 uwHaze(float d, float h) { return uwC.w * uwL.rgb * vec3(0.10, 0.40, 0.46) * (1.0 - exp(-0.22 * d)) * (0.55 + 0.75 * smoothstep(0.25, -0.55, h)); }', // 自己的燈照亮鏡頭前的水
].join(NL);
const FRAG = [
  'uniform highp sampler2D uwSee;', // 每格先畫好的小圖：這個方向的水色（開根號存，暗處才不會一格一格），a＝自己的燈照亮鏡頭前那層水
  'vec3 uwRay() { vec3 r = vec3((gl_FragCoord.xy * uwV.xy - 1.0) * uwV.zw, -1.0); r *= inversesqrt(dot(r, r)); return vec3(dot(r, uwX.xyz), dot(r, uwU.xyz), dot(r, uwY.xyz)); }',
  'vec3 uwWater(vec3 c, float d, float k) { vec4 w = texture(uwSee, uwSpot(gl_FragCoord.xy * uwV.xy * 0.5)); w *= w; vec3 T = exp(-uwK.rgb * d * mix(uwA.w, 1.0, k)); return c * (1.0 + uwL.rgb * mix(vec3(0.10, 0.30, 0.36), vec3(1.0), k) * T / (1.0 + d * d / (uwL.w * uwL.w))) * T + w.rgb * (1.0 - exp(-uwK.a * d)) + uwL.rgb * vec3(0.10, 0.40, 0.46) * w.a * (1.0 - exp(-0.22 * d)); }', // k：1 地面房子、0 人物（潛水艇的冷白燈只給人物一點點青光，靠近鏡頭才不會變白）
  'vec3 uwFade(vec3 c, float d) { return c * exp(-uwK.rgb * d); }',
  'vec3 uwHere(float d) { vec3 r = vec3((gl_FragCoord.xy * uwV.xy - 1.0) * uwV.zw, -1.0) * d; return vec3(uwX.w + dot(r, uwX.xyz), uwU.w - dot(r, uwU.xyz), uwY.w + dot(r, uwY.xyz)); }', // 這一點在世界哪裡（人物用）
  'vec3 uwOver(vec3 p) { float o = 0.0;', // 頭頂游過的生物擋掉多少光：越高越淡、邊越糊；沒有生物時只比三個數字
  '  for (int i = 0; i < 12; i += 4) { vec4 b = uwO[i + 1]; float up = p.y - b.x; if (b.y <= 0.0 || up <= 0.0) continue; vec4 a = uwO[i], c = uwO[i + 2], e = uwO[i + 3]; vec2 q = p.xz + vec2(uwZ.w, uwB.w) * up - a.xy, l = vec2(dot(q, a.zw), dot(q, vec2(-a.w, a.z)) * abs(e.z)); l.y -= uwTurn(l.x, c); if (max(abs(l.x), abs(l.y)) > 0.5) continue;',
  '    if (e.x > 0.0) { float w0 = max(abs(l.y) - e.w, 0.0), w = w0; vec2 S = uwFlap(w0, e); float k = 0.667 * S.x * S.x; w = w0 + k * w * w * w; w = w0 + k * w * w * w; l += vec2(S.y * w, sign(l.y) * (w - w0)); }',
  '    if (c.w == 5.0 && dot(l, l) > 0.068) continue; vec2 g = clamp(l + 0.5, 0.02, 0.98), h = c.w > 3.5 ? vec2(c.w - 4.0, 1.0) : vec2(c.w, 0.0), j = vec2(mod(h.x, 2.0), floor(h.x * 0.5)); vec2 t = textureLod(uwSee, (vec2(52.0, 0.0) + (j + g) * 64.0) / vec2(180.0, 128.0), 0.0).rg; float f = b.z + b.w * up;',
  '    o = max(o, b.y * smoothstep(0.5 - f, 0.5 + f, mix(t.x, t.y, h.y)) * smoothstep(0.5, 0.42, max(abs(l.x), abs(l.y))) * exp(-0.045 * up)); }',
  '  return 1.0 - o * vec3(1.0, 0.92, 0.86); }',
  'vec3 uwGleam(vec3 p) { float g = 0.0; for (int i = 0; i < 12; i += 4) { vec4 b = uwO[i + 1]; if (b.y < 0.0) { vec3 q = vec3(p.x - uwO[i].x, p.y - b.x, p.z - uwO[i].y); g -= b.y * exp(-0.22 * dot(q, q)); } } return 1.0 + g * vec3(0.04, 0.28, 0.66); }', // 深海會發光的生物貼近掠過：角色身上帶一點藍（兩三格內才有）；影子濃度是負的＝會發光
].join(NL);
// 人物、怪物：先染成水裡的光色（紅光已經被吃掉一截），再有很淡的水光流過
const BODY = [
  'vec3 uwBody(vec3 c, float d) { vec2 q = (gl_FragCoord.xy * uwV.xy - 1.0) * uwV.zw * d * 2.6; float t = uwA.y, s = sin(q.x + 1.7 * sin(q.y * 0.8 + t * 0.7)) * sin(q.y * 1.3 - t * 0.35 + 1.3 * sin(q.x * 0.7 - t * 0.55)); float l = dot(c, vec3(0.3, 0.5, 0.2)); c = mix(vec3(l), c, 0.80) * uwS.rgb * (1.0 + uwS.a * s); return c / (1.0 + 0.70 * max(0.0, max(c.r, max(c.g, c.b)) - 0.72)) + vec3(0.010, 0.040, 0.052) * smoothstep(0.6, 3.0, d); }',
].join(NL);
// 地面、牆：很柔的流動微光＋落在石板上的細泥
const BED = [
  'uniform highp sampler2DArray uwCau;',
  'vec3 uwBed(vec3 c, vec3 p, float k, float flat_) {',
  '  if (uwA.x <= 0.0) return c; vec3 was = c;',
  '  vec2 q = p.xz + p.y * vec2(0.31, 0.17);',
  '  if (uwQ.x * flat_ > 0.0) { float n = texture(uwCau, vec3(p.xz * 0.043, 2.0), 3.0).r + 0.55 * texture(uwCau, vec3(p.zx * 0.19 + 0.3, 5.0), 2.0).r, m = smoothstep(0.42, 0.95, n) * uwQ.x * flat_, l = dot(c, vec3(0.3, 0.5, 0.2)); c = mix(c, vec3(1.02, 1.0, 0.90) * (l * 0.72 + 0.055), m); }', // 泥沙：蓋掉石紋、偏灰，一塊一塊
  '  float a = 0.386; if (uwA.z > 0.0) { vec2 ca = texture(uwCau, vec3(q * uwI.w, uwI.x), 3.0).ra; a = mix(ca.x, ca.y, uwI.z); }',
  '  c = mix(vec3(dot(c, vec3(0.25, 0.5, 0.25))), c, 0.62); return mix(was, c * (1.0 + uwA.z * k * (a * 2.2 - 0.6)), uwA.x);', // 石頭原本的顏色在水裡看不太到
  '}',
].join(NL);
// 珊瑚、海草的螢光＋厚度：用貼圖自己的明暗當起伏，朝燈的一側亮、背面暗，薄片才不像紙
const CORAL = [
  'vec3 uwBump(vec3 c, vec3 b) { float l = dot(b, vec3(0.34)); vec2 g = vec2(dFdx(l), dFdy(l)); float s = clamp((g.y * 0.8 - g.x * 0.5) * 3.5, -0.35, 0.40); return c * (1.0 + uwQ.y * s) * mix(1.0, 0.55 + 0.9 * l, uwQ.y * 0.6); }',
  'vec4 uwSlab(sampler2D t, vec2 uv, vec4 s, vec3 p, float cls, out float side) {', // 薄片補出厚度：視線穿過空隙時往裡走一小段，碰得到邊就畫暗的側面
  '  side = 0.0; vec3 px = dFdx(p), py = dFdy(p); vec2 ux = dFdx(uv), uy = dFdy(uv); if (uwA.x <= 0.0 || uwQ.y <= 0.0 || cls < 0.5 || s.a > 0.5) return s;',
  '  vec3 n = normalize(cross(px, py)), w = uwRay(), V = vec3(w.x, -w.y, w.z); float vn = dot(V, n); vec3 q = (V - n * vn) / max(abs(vn), 0.22) * 0.075 * uwA.x; float a = dot(px, px), b = dot(px, py), c = dot(py, py), D = a * c - b * b; if (D < 1e-14) return s; float e = dot(q, px), f = dot(q, py); vec2 duv = ((c * e - b * f) * ux + (a * f - b * e) * uy) / D;',
  '  for (int i = 1; i <= 4; i++) { vec4 h = textureLod(t, uv + duv * float(i) * 0.25, 0.0); if (h.a > 0.5) { side = float(i) * 0.25; return h; } } return s; }',
  'vec3 uwCoral(vec3 b, vec3 p, float weed) { float red = smoothstep(1.15, 1.7, b.r / max(b.g, 0.02)), l = dot(b, vec3(0.34)); return mix(vec3(0.06, 0.44, 0.36) * b.g * weed, vec3(0.95, 0.20, 0.50) * b.r, red) * (0.25 + 1.3 * l) * uwG.w * (0.72 + 0.28 * sin(uwA.y * 0.6 + p.x * 0.9 + p.z * 0.7)); }',
].join(NL);
// 抬頭：一大片柔光（顏色都在水色小圖裡），水面大塊的起伏只把看出去的方向輕輕推歪，亮的地方邊緣就會慢慢晃；再加深處的小生物。沒有一條一條的光
export const DOME = [
  '#version 300 es',
  'precision highp float;',
  BLOCK,
  'uniform sampler2D uwSee, uSkyT; uniform vec4 uSun, uSkyA, uEyeS; uniform vec2 uSkyC; in vec2 vN; out vec4 o;',
  // uSkyA＝(水面多高, 推歪多少, 水面自己的明暗, 太陽亮芯)；uSkyC＝(小生物的光, 亮芯多集中)；uEyeS＝眼睛 xyz、秒
  'vec2 slope(vec2 p) { return texture(uSkyT, p).ra * 6.4 - 3.2; }',
  'float hh(vec2 p) { return fract(sin(dot(p, vec2(127.1, 311.7))) * 43758.5453); }',
  'void main() {',
  '  vec3 r = normalize(vec3(vN * uwV.zw, -1.0)), d = vec3(dot(r, uwX.xyz), dot(r, uwU.xyz), dot(r, uwY.xyz)), k = d; float t = uEyeS.w, up = smoothstep(0.10, 0.55, d.y), wave = 0.0; vec2 at = vN, f = d.xz / max(d.y, 0.05);',
  '  if (uSkyA.y > 0.0 && up > 0.0) { vec2 q = uEyeS.xz + f * uSkyA.x, s = (slope(q / 61.0 + t * vec2(0.0055, 0.0036)) + 0.45 * slope(q.yx / 37.0 - t * vec2(0.0040, 0.0052))) * up; k = normalize(d + vec3(s.x, 0.0, s.y) * uSkyA.y); wave = dot(s, vec2(0.7, 0.7)) * uSkyA.z; vec3 v = uwX.xyz * k.x + uwU.xyz * k.y + uwY.xyz * k.z; at = v.xy / (max(-v.z, 0.05) * uwV.zw); }',
  '  vec4 w = texture(uwSee, uwSpot(at * 0.5 + 0.5)); w *= w; vec3 c = w.rgb * (1.0 + wave * (1.0 - w.g));',
  '  c += (1.0 - c) * vec3(0.62, 0.95, 1.0) * uSkyA.w * exp((dot(k, uSun.xyz) - 1.0) * uSkyC.y);', // 太陽那一團：只是更白一點，沒有邊
  '  if (uSkyC.x > 0.0 && d.y > 0.03) { vec2 q = d.xz / (1.0 + d.y) * 11.0, i = floor(q), z = fract(q) - 0.5; float h = hh(i), a = fract(t * (0.020 + 0.020 * h) + h * 9.0) * 12.0; z -= 0.6 * vec2(hh(i + 3.7) - 0.5, hh(i + 8.1) - 0.5); c += vec3(0.05, 0.42, 0.95) * uSkyC.x * step(0.84, h) * a * exp(1.0 - a) / (1.0 + 2200.0 * dot(z, z)) * smoothstep(0.03, 0.30, d.y); }', // 深處的小生物：很久才亮一次，慢慢亮、慢慢暗
  '  o = vec4(c + uwL.rgb * vec3(0.10, 0.40, 0.46) * w.a + (hh(gl_FragCoord.xy) - 0.5) / 255.0, 1.0);', // 抖色
  '}',
].join(NL);
// 往上看那一大團柔光：離太陽幾度→多亮、什麼顏色，三個顏色各自變暗（照真照片量的）。畫在水色小圖裡，天空和建築前面的水用同一份
const GLOW = [
  'uniform vec4 uSun, uGa, uGs, uGp, uB[4], uBa;', // uSun＝(水裡太陽的方向, 整團亮度的慢呼吸)；uGa＝(正中央多亮 rgb, 寬柔光多明顯)；uGs＝幾度變暗；uGp＝變暗的曲線；uB＝(寬柔光往哪, 多寬)；uBa＝各自現在多亮
  'vec3 uwGlow(vec3 d) { float g = clamp(dot(d, uSun.xyz), -1.0, 1.0), l = degrees(acos(g)), k = 0.0; vec3 c = uGa.rgb * exp(-pow(vec3(l) / uGs.rgb, uGp.rgb)) * uSun.w * smoothstep(-0.25, 0.45, d.y);',
  '  if (uGa.w > 0.0) { vec3 e = d - uSun.xyz * g; e /= max(length(e), 1e-4); for (int i = 0; i < 4; i++) k += uBa[i] * exp((dot(e, uB[i].xyz) - 1.0) * uB[i].w); c *= 1.0 + uGa.w * k * smoothstep(4.0, 24.0, l) * exp(-max(l - 24.0, 0.0) * 0.035); } return c; }', // 四道很寬、邊緣糊掉、彼此重疊的明暗，越往下越散掉
].join(NL);
// 懸浮微粒（海雪）：一個方塊跟著鏡頭繞回來，跟著同一股水流；有人經過、打中時，附近的小生物閃藍光
export const MOTE = [
  '#version 300 es',
  'precision highp float;',
  BLOCK,
  'uniform mat4 uView, uProj; uniform vec4 uEye, uBox; uniform vec4 uLp[16], uLc[16], uSp[8]; uniform int uLn; out vec4 vC; out float vR;',
  'float hh(float n) { return fract(sin(n) * 43758.5453); }',
  'void main() {',
  '  float i = float(gl_VertexID); vec3 s = vec3(hh(i * 1.13 + 0.7), hh(i * 2.71 + 3.1), hh(i * 3.97 + 5.3)); float w = hh(i * 5.17 + 9.1), t = uwA.y;',
  '  vec3 dr = vec3(uwF.x, (0.022 + uwR.w) * t * (0.4 + w), uwF.y) + 0.07 * sin(t * (0.25 + 0.3 * w) + s.yzx * 6.283);', // 一起漂、慢慢沉，各自只有一點點不同
  '  vec3 p = fract(s + (dr - uEye.xyz) / uBox.xyz) * uBox.xyz - 0.5 * uBox.xyz + uEye.xyz; vec4 v = uView * vec4(p, 1.0); float d = max(-v.z, 0.05);',
  '  float r = mix(0.005, 0.026, w * w * w * w) * (1.0 + 2.6 * smoothstep(1.8, 0.4, d)), px = 2.0 * r * uEye.w / d;',
  '  vec3 L = vec3(0.10, 0.17, 0.19) + uwL.rgb * vec3(0.30, 0.42, 0.44) / (1.0 + d * d * 0.09); for (int k = 0; k < uLn; k++) { vec3 q = uLp[k].xyz - p; float a = clamp(1.0 - dot(q, q) / (uLp[k].w * uLp[k].w), 0.0, 1.0); L += uLc[k].rgb * a * a * 1.5; }',
  '  float sk = 0.0; if (w > 0.35) for (int k = 0; k < 8; k++) { vec3 q = uSp[k].xyz - p; float age = t - uSp[k].w - hh(i * 9.1) * 0.5; if (age > 0.0 && age < 2.2) sk = max(sk, exp(-age * 1.9) * smoothstep(2.4, 0.6, length(q)) * step(0.50, hh(i * 3.3 + uSp[k].w))); } L += vec3(0.08, 0.70, 1.60) * 9.0 * sk;', // 發光小生物：被碰到才閃，約一兩秒
  '  px *= 1.0 + 1.4 * sk; float a = min(1.0, px * px / 4.0) * smoothstep(0.25, 0.9, d) * smoothstep(0.5 * uBox.x, 0.3 * uBox.x, d) * (0.6 + 0.4 * sin(t * (0.5 + w) + i)) / (1.0 + 4.0 * smoothstep(1.8, 0.4, d));',
  '  vC = vec4(L * (1.0 + 9.0 * uwR.w) * exp(-uwK.rgb * d) * a, smoothstep(1.8, 0.8, d)); vR = px; gl_Position = uProj * v; gl_PointSize = clamp(px, 2.2, 52.0);',
  '}',
].join(NL);
export const DOT = [
  '#version 300 es',
  'precision highp float;',
  'in vec4 vC; in float vR; out vec4 o;',
  'void main() { float r = length(gl_PointCoord * 2.0 - 1.0); if (r > 1.0) discard; o = vec4(vC.rgb * mix((1.0 - r * r) * 1.3, 0.55 * smoothstep(1.0, 0.75, r), vC.a), 0.0); }', // 貼近鏡頭的失焦成平的圓斑
].join(NL);
// 氣泡：原廠氣泡點一直冒（一陣一陣），事件（呼吸、打中、死亡）冒一團；位置全在顯示卡算
export const BUB = [
  '#version 300 es',
  'precision highp float;',
  BLOCK,
  'uniform mat4 uView, uProj; uniform vec4 uEye; uniform vec4 uEm[32]; uniform vec4 uKind; out vec4 vC; out vec3 vB;', // uKind＝(每個點幾顆, 0 一直冒／1 事件, 0, 0)
  'float hh(float n) { return fract(sin(n) * 43758.5453); }',
  'void main() {',
  '  int per = int(uKind.x), e = gl_VertexID / per, k = gl_VertexID - e * per; vec4 E = uEm[e]; float s = float(k) + float(e) * 17.0, a = hh(s * 1.7 + 0.3), b = hh(s * 2.9 + 4.1), c = hh(s * 4.3 + 7.7), T, u, on = 1.0;',
  '  if (uKind.y < 0.5) { T = 4.6 + 2.0 * b; float n = uwA.y / T + a, born = uwA.y - fract(n) * T; u = fract(n); on = step(0.42, fract(born * 0.13 + E.w)); }',
  '  else { T = 1.1 + 1.5 * b; float age = uwA.y - E.w - a * 0.35; u = age / T; on = step(0.0, u) * step(u, 1.0); }',
  '  float R = mix(0.012, 0.095, c * c * c), age = u * T, rise = max(0.30, 2.0 * sqrt(2.0 * R)); if (uKind.y > 0.5) R *= 0.75; R *= 1.0 + 0.55 * u;', // 上升越快的越大；越往上水壓越小、泡越大
  '  float sp = uKind.y > 0.5 ? 0.42 : 0.16; vec2 o = (vec2(hh(s * 6.1), hh(s * 7.9)) - 0.5) * sp * (1.0 + (uKind.y > 0.5 ? 1.6 : 0.6) * sqrt(max(u, 0.0))) + smoothstep(0.014, 0.04, R) * 0.07 * vec2(sin(age * (6.0 + 3.0 * a) + s), cos(age * (6.0 + 3.0 * a) + s)) * min(1.0, age * 1.5);', // 小的直直上，大的繞圈
  '  vec3 p = E.xyz + vec3(o.x + uwF.z * age, -rise * age, o.y + uwF.w * age); vec4 v = uView * vec4(p, 1.0); float d = max(-v.z, 0.05), px = 2.0 * R * uEye.w / d;',
  '  vC = vec4(exp(-uwK.rgb * d), on * smoothstep(0.0, 0.06, u) * smoothstep(1.0, 0.86, u) * min(1.0, px / 3.0) * smoothstep(0.35, 0.9, d)); vB = vec3(px, smoothstep(0.02, 0.07, R) * 0.16 * sin(age * 13.0 + s), c);',
  '  gl_Position = vC.a <= 0.0 ? vec4(2.0, 2.0, 2.0, 1.0) : uProj * v; gl_PointSize = clamp(px * 1.15, 2.5, 120.0);',
  '}',
].join(NL);
// 水裡看氣泡：球面 0.75 以外全反射（銀亮的一圈，映四周），中間幾乎透明
export const BUBF = [
  '#version 300 es',
  'precision highp float;',
  BLOCK,
  'in vec4 vC; in vec3 vB; out vec4 o;',
  'void main() {',
  '  vec2 q = (gl_PointCoord * 2.0 - 1.0) * 1.15; q *= vec2(1.0 - vB.y, 1.0 + vB.y + 0.42 * smoothstep(8.0, 44.0, vB.x) * step(q.y, 9.0)); if (vB.x > 14.0) q.y += 0.12 * q.x * q.x; float r = length(q); if (r > 1.0) discard;',
  '  float ring = smoothstep(0.60, 0.90, r) * (1.0 - smoothstep(0.93, 1.0, r)), up = 0.5 - 0.5 * q.y / max(r, 1e-3), dotk = smoothstep(0.24, 0.05, length(q - vec2(-0.32, -0.42))), low = smoothstep(0.42, 0.0, length((q - vec2(0.18, 0.55)) * vec2(1.0, 1.7)));',
  '  vec3 lit = vec3(0.46, 0.80, 0.82), c = lit * ring * (0.22 + 0.95 * up * up) + vec3(0.92, 1.0, 0.98) * dotk * 0.85 + lit * low * 0.30 * step(6.0, vB.x);',
  '  float a = 0.07 + 0.30 * ring; o = vec4(c * vC.rgb, a) * vC.a;',
  '}',
].join(NL);
// 燈在水裡的光團：亮芯＋一大圈光暈＋往上散的光錐；往鏡頭拉近一點，才不會被牆切出一條直線
export const HALO = [
  '#version 300 es',
  'precision highp float;',
  BLOCK,
  'uniform mat4 uView, uProj; layout(location = 0) in vec4 aP; layout(location = 1) in vec4 aC; out vec2 vQ; out vec3 vL;', // aP＝(xyz, 半徑)；aC＝(rgb, 核心大小)
  'out vec2 vK;',
  'void main() { vec2 q = vec2(gl_VertexID & 1, gl_VertexID >> 1) * 2.0 - 1.0; vec4 v = uView * vec4(aP.xyz, 1.0); float d = max(-v.z, 0.05); vQ = q; vK = vec2(aC.w, aP.x * 1.7 + aP.z); vL = aC.rgb * exp(-uwK.rgb * d * 0.8) * smoothstep(0.4, 2.4, d) * (0.96 + 0.04 * sin(uwA.y * 0.45 + aP.x)); v.xy += q * aP.w; v.xyz *= max(0.2, (d - 1.1) / d); gl_Position = uProj * v; }',
].join(NL);
export const HALOF = [
  '#version 300 es',
  'precision highp float;',
  BLOCK,
  'in vec2 vQ; in vec3 vL; in vec2 vK; out vec4 o;',
  'void main() { float r = length(vQ); if (r > 1.0) discard; float k = 1.0 - r, own = step(1.0, vK.x), t = uwA.y, n = 1.0 + 0.30 * sin(vQ.x * 5.0 + vK.y + t * 0.21 + 1.6 * sin(vQ.y * 4.0 - t * 0.17)) * sin(vQ.y * 6.0 - t * 0.30 + vK.y);',
  '  float up = own * smoothstep(-0.15, 0.55, vQ.y) * exp(-pow(vQ.x / (0.16 + 0.42 * max(vQ.y, 0.0)), 2.0));',
  '  vec3 c = vL * n * (k * k * k * 0.30 + k * k * 0.07 + own * k * k * (0.34 / (1.0 + 34.0 * r * r) + 0.30 * up)) + own * vec3(0.40, 1.05, 0.98) * exp(-r * r * vK.x);',
  '  o = vec4(c + (fract(sin(dot(gl_FragCoord.xy, vec2(12.9898, 78.233))) * 43758.5453) - 0.5) / 255.0, 0.0); }',
].join(NL);
// 剛入水：氣泡簾（完整玻璃看得到泡裡的折射；手機版不複製畫面，泡裡就是後面的畫面）。算的是（蓋上去的顏色, 底圖留幾成）
const DIVE = [
  'vec2 hh2(vec2 p) { return fract(sin(vec2(dot(p, vec2(127.1, 311.7)), dot(p, vec2(269.5, 183.3)))) * 43758.5453); }',
  'vec4 dive(vec4 k, vec2 u, float p) {', // 氣泡簾：四層大小不同的泡往上衝，下面先散開；後面是攪白的水
  '  float y = vN.y * 0.5 + 0.5, x = vN.x * uL.y * 0.5, cov = clamp(1.55 - 1.05 * p + (y - 0.5) * (0.5 + 0.7 * p) + 0.22 * sin(x * 9.0 + 1.0 + p * 2.0) * sin(x * 23.0 - p * 3.0), 0.0, 1.0) * smoothstep(2.3, 1.5, p); if (cov <= 0.0) return k;',
  '  float milk = cov * cov * smoothstep(1.5, 0.1, p) * (0.80 + 0.20 * sin(x * 7.0 + p * 4.0 + 2.0 * sin(y * 5.0 - p * 6.0))); k = mix(k, vec4(mix(vec3(0.05, 0.30, 0.37), vec3(0.42, 0.72, 0.76), y * 0.75) * (1.0 - 0.35 * smoothstep(0.2, 1.3, p)), 0.0), clamp(milk, 0.0, 0.96));',
  '  for (int i = 0; i < 4; i++) { float f = float(i), S = 34.0 / (1.0 + f * 1.15), w = 0.55 + 0.34 * f; vec2 q = vec2(x + 0.012 * sin(y * 14.0 + p * 7.0 + f), y - w * p) * S + f * 17.3, c = floor(q), h = hh2(c); float on = step(h.x * 0.92 + 0.06 * f, cov * 0.86), R = 0.16 + 0.28 * h.y * h.y; vec2 e = (fract(q) - 0.5 - (h - 0.5) * (0.9 - 2.0 * R)) * vec2(1.0, 1.0 + 0.35 * h.y); float r = length(e) / R; if (on < 0.5 || r > 1.0) continue;',
  '    vec4 in_ = BACK(clamp(u + e * r * r * 0.35, 0.002, 0.998)) * 0.75 + vec4(vec3(0.06, 0.24, 0.29) * milk, 0.0); float ring = smoothstep(0.55, 0.92, r), up = 0.5 + 0.5 * e.y / R; in_ = mix(in_, vec4(vec3(0.62, 0.92, 0.95) * (0.18 + 0.82 * up), 0.0), ring * 0.85) + vec4(vec3(0.7), 0.0) * smoothstep(0.24, 0.04, length(e / R - vec2(-0.32, 0.40))); k = mix(k, in_, smoothstep(1.0, 0.90, r) * (0.70 + 0.08 * f)); }',
  '  return k + vec4(vec3(0.02, 0.11, 0.14) * exp(-p * 1.6) * y, 0.0); }', // 頭上剩的天光很快被水吃掉
].join(NL);
// 房子：只把石頭原色收掉，不讀光紋（iPhone 一支著色器最多讀 16 張圖，房子本來就用了 15 張）
const STONE = [
  'vec3 uwBed(vec3 c, vec3 p, float k, float flat_) { return mix(c, vec3(dot(c, vec3(0.25, 0.5, 0.25))), 0.38 * uwA.x); }',
].join(NL);
// 水色小圖（48x96，一格畫一次）
export const SEE = [
  '#version 300 es',
  'precision highp float;',
  BLOCK,
  GLOW,
  'in vec2 vN; out vec4 o;',
  'void main() { vec3 r = normalize(vec3(vN * vec2(48.0 / 47.0, 96.0 / 95.0) * uwV.zw, -1.0)), w = vec3(dot(r, uwX.xyz), dot(r, uwU.xyz), dot(r, uwY.xyz)); float k = uwMurk(w); o = sqrt(vec4((uwBack(w.y) + uwGlow(w)) * (0.72 + 0.28 * k * k), uwC.w * (0.55 + 0.75 * smoothstep(0.25, -0.55, w.y)))); }',
].join(NL);
// 揚起的泥沙：腳步、被打中時貼著地面一團，慢慢漲大、跟著水流漂走、幾秒後散掉
export const SILT = [
  '#version 300 es',
  'precision highp float;',
  BLOCK,
  'uniform mat4 uView, uProj; uniform vec4 uEye, uEm[32], uKind, uLp[16], uLc[16]; uniform int uLn; out vec4 vC; out vec2 vS;', // uEm.w＝什麼時候揚起；uKind.x＝一團幾片
  'float hh(float n) { return fract(sin(n) * 43758.5453); }',
  'void main() {',
  '  int per = int(uKind.x), e = gl_VertexID / per, k = gl_VertexID - e * per; vec4 E = uEm[e]; float s = float(k) * 1.7 + E.x * 3.1 + E.w, a = hh(s), b = hh(s * 1.9 + 4.1), c = hh(s * 2.3 + 7.7), T = 3.6 + 3.0 * b, age = max(uwA.y - E.w, 0.0), u = age / T, g = 1.0 - exp(-3.2 * u);',
  '  float R = mix(0.10, 0.62, g) * (0.65 + 0.7 * a), th = 6.283 * c; vec3 p = E.xyz + vec3(cos(th) * (0.12 + 0.75 * g * b) + uwF.z * age * 0.8, -(0.05 + R * 0.45 + 0.30 * g * a), sin(th) * (0.12 + 0.75 * g * b) + uwF.w * age * 0.8);',
  '  vec4 v = uView * vec4(p, 1.0); float d = max(-v.z, 0.05), px = 2.0 * R * uEye.w / d; vec3 L = vec3(0.10, 0.17, 0.185) + uwL.rgb * 0.62 / (1.0 + d * d / (uwL.w * uwL.w)); for (int i = 0; i < min(uLn, 6); i++) { vec3 q = uLp[i].xyz - p; float w = clamp(1.0 - dot(q, q) / (uLp[i].w * uLp[i].w), 0.0, 1.0); L += uLc[i].rgb * w * w * 0.38; }',
  '  vC = vec4(L * vec3(1.18, 1.02, 0.92) * exp(-uwK.rgb * d * vec3(0.6, 1.0, 1.0)), step(u, 1.0) * smoothstep(0.0, 0.10, u) * pow(1.0 - min(u, 1.0), 1.4) * uKind.y * smoothstep(0.6, 1.8, d)); vS = vec2(s, u);',
  '  v.xyz *= max(0.2, (d - 0.55 * R - 0.15) / d); gl_Position = vC.a <= 0.0 ? vec4(2.0, 2.0, 2.0, 1.0) : uProj * v; gl_PointSize = clamp(px, 2.0, 420.0);',
  '}',
].join(NL);
export const SILTF = [
  '#version 300 es',
  'precision highp float;',
  'in vec4 vC; in vec2 vS; out vec4 o;',
  'void main() { vec2 q = gl_PointCoord * 2.0 - 1.0; float n = sin(q.x * 4.0 + vS.x + 2.0 * sin(q.y * 3.0 + vS.x * 1.7 + vS.y * 2.0)) * sin(q.y * 5.0 - vS.x * 2.3 + 1.5 * sin(q.x * 3.5)), m = sin(q.x * 9.0 - vS.x * 1.3 + 2.2 * sin(q.y * 6.0 + vS.y * 3.0)) * sin(q.y * 8.0 + vS.x + 1.7 * sin(q.x * 7.0)), a = smoothstep(1.0, 0.05, length(q * vec2(1.0, 1.15)) + 0.24 * n + 0.10 * m) * (0.82 + 0.34 * n + 0.18 * m) * vC.a; a = clamp(a, 0.0, 1.0); o = vec4(vC.rgb * a, a); }',
].join(NL);
// 頭頂游過的生物：一張會彎的網格貼剪影，拍翼、甩尾、轉彎傾斜全在顯示卡算；魚群一條一隻
export const LIFE = [
  '#version 300 es',
  'precision highp float;',
  BLOCK,
  'uniform mat4 uView, uProj; uniform ivec3 uG; uniform vec4 uM; out vec2 vL; out vec3 vP; out vec3 vK;', // uG＝(第幾隻, 直的幾格, 橫的幾格)；uM＝(淡出淡入, 遠近濃淡的倍率, 身體起伏到哪, 自己發多亮)；vK＝(哪一種, 多大片, 這一條的深淺)
  'vec2 uwMate(float i) { float q = 0.42 * pow((i + 0.5) / 54.0, 0.62), a = i * 2.39996 + 0.9 * sin(i * 1.7); return q * vec2(cos(a), sin(a)); }', // 同 bake_sky.py
  'void main() {',
  '  int q = gl_VertexID / 6, k = gl_VertexID % 6; vec2 l = (vec2(q % uG.y, q / uG.y) + vec2(k == 1 || k > 3, k == 2 || k == 3 || k == 5)) / vec2(uG.yz) - 0.5; vec4 a = uwO[uG.x * 4], b = uwO[uG.x * 4 + 1], c = uwO[uG.x * 4 + 2], e = uwO[uG.x * 4 + 3]; float size = 1.0 / length(a.zw), t = uwA.y, s = 0.5 - l.x, h = 0.0, w; vec3 flat_ = vec3(0.0); vec2 F = a.zw * size, R = vec2(-F.y, F.x), o; vL = l; vK = vec3(c.w, size, 1.0);',
  '  if (c.w == 6.0) {', // 魚群：每條在群裡的位置固定、慢慢晃；整群散開聚攏＝身長變、寬變；轉彎時前面的先轉
  '    float i = float(gl_InstanceID), L = 0.40 + 0.16 * fract(i * 0.618), wag = 0.20 * s * s * sin(t * (9.0 + 2.0 * sin(i * 2.1)) + i * 2.4 + l.x * 4.5), yaw = 2.2 * c.x * uwMate(i).x + 0.22 * sin(t * 0.7 + i * 2.0), roll = 0.55 * sin(i * 4.1 + t * 0.3); vec2 m = uwMate(i) + 0.016 * vec2(sin(t * 0.55 + i * 1.3), sin(t * 0.47 + i * 2.7)); m.y = (m.y + uwTurn(m.x, c)) / abs(e.z);',
  '    flat_ = vec3(l.x * L, (l.y + wag) * L, yaw); vec2 u = vec2(l.x, l.y * cos(roll) + wag) * L; u = vec2(u.x * cos(yaw) - u.y * sin(yaw), u.x * sin(yaw) + u.y * cos(yaw)); o = m * size + u; h = 1.1 * sin(i * 3.1) + 0.15 * sin(t * 0.6 + i) + l.y * sin(roll) * L; vK = vec3(4.0, L, 0.75 + 0.5 * fract(i * 0.37)); if (uM.w > 0.0) { o = m * size; h = 1.1 * sin(i * 3.1) + 0.15 * sin(t * 0.6 + i); }',
  '  } else if (c.w == 5.0) {', // 水母：傘一縮一放（身長已經含縮放），觸手往下垂、慢半拍地飄
  '    float r = length(l), d = max(r - 0.235, 0.0), f = min(d / 0.22, 1.0); vec2 n = l / max(r, 1e-4); o = (n * (min(r, 0.235) - 0.07 * f + 0.02 * f * sin(e.y - 2.5 * f)) + 0.05 * f * f * vec2(sin(t * 0.5), sin(t * 0.37 + 1.0))) * size; h = (0.13 * (1.0 - r * r / 0.055) * step(d, 0.0) - 2.6 * d * (1.0 + 0.10 * sin(e.y - 1.2))) * size;',
  '  } else if (c.w == 8.0) {', // 鮟鱇魚：很遠，永遠側面對著鏡頭
  '    vec3 r = vec3(uView[0][0], uView[1][0], uView[2][0]), u = vec3(uView[0][1], uView[1][1], uView[2][1]); float side = dot(r.xz, F) < 0.0 ? -1.0 : 1.0; vP = vec3(a.x, b.x, a.y) + (r * l.x * side + u * l.y) * size; gl_Position = uProj * uView * vec4(vP, 1.0); return;',
  '  } else { w = max(abs(l.y) - e.w, 0.0); vec2 S = uwFlap(w, e); float y = l.y - sign(l.y) * min(0.667 * S.x * S.x * w * w * w, 0.5 * w), g = sqrt(max(e.z * e.z - 1.0, 0.0)) * sign(e.z); h = S.x * w * w - 0.05 * (1.0 - smoothstep(0.0, 0.10, abs(l.y))) * step(c.w, 1.5);', // 肚子比翅膀低一點
  '    if (c.w == 3.0) h += 0.11 * s * s * sin(uM.z + l.x * 3.2); y = (y + uwTurn(l.x - S.y * w, c)) / abs(e.z); o = vec2(l.x - S.y * w, y) * size; h = (h / abs(e.z) + y * g) * size; if (c.w == 7.0) { flat_ = vec3(o, 0.0); o = vec2(0.0); h = 0.0; } }', // 鯨魚的尾巴上下擺
  '  vP = vec3(a.x + F.x * o.x + R.x * o.y, b.x - h, a.y + F.y * o.x + R.y * o.y);',
  '  if (uM.w > 0.0 && c.w > 5.5) { vec2 f = F * cos(flat_.z) + R * sin(flat_.z); vec3 x = vec3(f.x, 0.0, f.y); vec3 n = normalize(cross(x, vec3(uwX.w, uwU.w, uwY.w) - vP)); vP += x * flat_.x + n * (n.y < 0.0 ? -1.0 : 1.0) * flat_.y; }', // 會發光的小魚、魷魚：身體永遠側向鏡頭，平視才不會變成一條線；發光點那一側朝下（肚子）
  '  gl_Position = uProj * uView * vec4(vP, 1.0);',
  '}',
].join(NL);
// 剪影背著光：近的暗、遠的化進水色（和建築同一條水的算式）；薄的地方透一點光
export const LIFEF = [
  '#version 300 es',
  'precision highp float;',
  BLOCK,
  FRAG,
  'uniform sampler2D uLifeT; uniform vec4 uM; const vec3 BLUE = vec3(0.10, 0.52, 1.0);', // 燈籠魚、螢火魷量到的峰值約 470 奈米
  'float beads(vec2 p, float gap, float row, float a, float b) { float i = floor(p.x / gap + 0.5), n = fract(sin(i * 12.9 + row * 78.0) * 437.5), r = max(0.014, 0.8 * fwidth(p.x)), k = 0.014 / r; vec2 q = vec2(p.x - gap * (i + 0.45 * (n - 0.5)), p.y - row - 0.022 * (fract(n * 7.3) - 0.5)); return (0.15 + 0.85 * n) * k * k * exp(-dot(q, q) / (r * r)) * smoothstep(a, a + 0.06, p.x) * smoothstep(b, b - 0.06, p.x); }', // 一排發光點：間隔、高低、明暗都不齊；離遠了點變大變淡，總亮度不變，才不會一格一格閃
  'in vec2 vL; in vec3 vP; in vec3 vK; out vec4 o;',
  'void main() {',
  '  float d = gl_FragCoord.z / gl_FragCoord.w; if (vK.x == 8.0) {', // 鮟鱇魚：釣竿頂端一點藍綠光，只隱約照出嘴和臉
  '    vec2 p = vL, n = vec2(0.30, 0.17); p.y += 0.05 * smoothstep(-0.1, -0.45, p.x) * sin(uwA.y * 0.9); float z = length(vL - n), body = smoothstep(0.05, -0.05, length((p - vec2(0.0, -0.05)) / vec2(0.25, 0.18)) - 1.0), tail = smoothstep(0.02, 0.0, abs(p.y + 0.05) - 0.03 - 0.45 * max(-0.27 - p.x, 0.0)) * step(-0.42, p.x) * step(p.x, -0.2), gape = smoothstep(0.022, 0.0, abs(p.y + 0.06 + 1.3 * (p.x - 0.12) * (p.x - 0.26)) - 0.012) * smoothstep(0.05, 0.12, p.x), rod = smoothstep(0.012, 0.0, abs(p.y - 0.10 - 0.075 * sin((p.x - 0.08) / 0.23 * 1.9))) * step(0.08, p.x) * step(p.x, 0.31);',
  '    float lit = exp(-z * 5.5), m = max(max(body, tail), rod * 0.7); vec3 g = vec3(0.10, 0.80, 0.86) * (exp(-z * z / 0.0007) * 1.3 + 0.34 * exp(-z / 0.045) * smoothstep(0.19, 0.05, z)) + vec3(0.10, 0.42, 0.46) * lit * m * (1.0 - 0.9 * gape * body) * 1.5; o = vec4(g * exp(-uwK.rgb * d) * uM.w, 0.35 * m) * uM.x; return; }',
  '  vec2 h = vK.x > 3.5 ? vec2(vK.x - 4.0, 1.0) : vec2(vK.x, 0.0), g = clamp(vL + 0.5, 0.01, 0.99); vec4 t = texture(uLifeT, (vec2(mod(h.x, 2.0), floor(h.x * 0.5)) + g) * 0.5); float v = mix(t.r, t.a, h.y), e = 0.018 + 0.0012 * d + fwidth(v) * 0.7, a = smoothstep(0.5 - e, 0.5 + e, v); if (a < 0.004 && uM.w <= 0.0) discard;',
  '  vec3 n = normalize(cross(dFdx(vP), dFdy(vP))); float thin = 1.0 - smoothstep(0.50, 0.66, v); vec3 sky = uwBack(0.8), c = (uwBack(-0.3) * (0.45 + 0.65 * abs(n.y)) + sky * 0.35 * thin) * vK.z;',
  '  if (vK.x == 5.0) { float r = length(vL), rim = smoothstep(0.12, 0.235, r) * step(r, 0.245), q = length(abs(vL) - 0.052), gon = smoothstep(0.022, 0.0, abs(q - 0.026)); vec4 b = texture(uwSee, uwSpot(gl_FragCoord.xy * uwV.xy * 0.5)); o = vec4(b.rgb * b.rgb * (0.74 + 0.46 * rim + 0.26 * gon) + (vec3(0.020, 0.060, 0.080) + 0.10 * uwBack(0.5)) * (0.7 + 1.3 * rim + 0.7 * gon) * exp(-0.03 * d), 1.0); float ring = (r - 0.228) / 0.010, th = atan(vL.y, vL.x); if (uM.w > 0.0) o.rgb += BLUE * uM.w * exp(-uwK.rgb * d) * (exp(-ring * ring) * (0.75 + 0.25 * cos(th * 32.0)) + 0.12 * exp(-abs(r - 0.228) / 0.03) + 0.16 * gon + (r < 0.23 ? 0.06 + 0.10 * r * r / 0.053 : 0.16 * exp((0.23 - r) * 7.0) * a)) / max(a, 0.05) * step(r, 0.36); a *= r < 0.245 ? 0.36 + 0.26 * rim + 0.20 * gon : 0.55 * smoothstep(0.50, 0.26, r); o = vec4(o.rgb * a, a) * uM.x; return; }', // 水母半透明：吃到背後的光：傘緣亮一圈、中間四個環
  '  if (uM.w > 0.0) { a *= vK.x > 6.5 ? 0.85 : 0.62; c += uwBack(0.0) * 0.8; }', // 深海的魚和魷魚半透明，只比背景暗一點
  '  o = vec4(uwWater(c, d * uM.y, 1.0) * a, a); if (uM.w > 0.0) { vec2 y = vL - vec2(-0.045, 0.022); float n = vK.x > 6.5 ? 0.9 * beads(vL, 0.058, 0.034, -0.36, 0.42) + 0.7 * beads(vL, 0.079, -0.006, -0.30, 0.40) + 0.5 * beads(vL, 0.067, -0.040, -0.05, 0.36) + 0.8 * exp(-dot(y, y) / 0.0004) + (0.07 + 0.22 * smoothstep(0.62, 0.50, v)) * a : 1.3 * beads(vL, 0.078, 0.052, -0.30, 0.34) + 0.8 * beads(vL, 0.190, 0.004, -0.34, 0.40) + 0.09 * exp(-pow((vL.y - 0.03) / 0.06, 2.0)) * smoothstep(0.42, 0.1, abs(vL.x)); o.rgb += (BLUE * n + vec3(0.22, 0.24, 0.0) * n * n) * uM.w * vK.z * exp(-uwK.rgb * d); }',
  '  o *= uM.x;',
  '}',
].join(NL);
// 手機版玻璃：不複製畫面（省一整道），沒有放大與色邊，其他都在
export const LITE = [
  '#version 300 es',
  'precision highp float; precision highp sampler2DArray;',
  'uniform sampler2DArray uwCau; uniform vec4 uL, uW; in vec2 vN; out vec4 o;', // 混合：蓋上去的顏色＋底圖×a
  '#define BACK(u) vec4(0.0, 0.0, 0.0, 1.0)',
  DIVE,
  'void main() { float m = smoothstep(0.78, 1.42, length(vN * vec2(1.0, 0.94)) + 0.10 * sin(vN.x * 3.0 + 1.0) * sin(vN.y * 4.0)) * uW.z; if (m > 0.0) m *= 0.65 + 0.7 * texture(uwCau, vec3(vN * vec2(0.5, 0.9), 1.0), 3.0).r; float rr = length(vN * vec2(0.86, 0.80) - vec2(0.22, -0.30));',
  '  o = vec4(vec3(0.050, 0.105, 0.125) * m + uW.z * vec3(0.030, 0.050, 0.052) * exp(-pow((rr - 1.12) / 0.035, 2.0)) * smoothstep(0.1, -0.7, vN.x) * (0.5 + 0.5 * vN.y), (1.0 - uL.z * smoothstep(0.55, 1.35, length(vN))) * (1.0 - m)); if (uW.w >= 0.0 && uW.w < 3.0) o = dive(o, vN * 0.5 + 0.5, uW.w); }',
].join(NL);
// 貼在玻璃外面的小氣泡（位置由主程式給，最多 14 顆）
export const GBUB = [
  '#version 300 es',
  'precision highp float;',
  'uniform vec4 uGb[14]; uniform vec2 uPx; out vec4 vB;', // uGb＝(x, y, 半徑像素, 種子)
  'void main() { vec4 g = uGb[gl_VertexID]; vB = vec4(g.xy * 0.5 + 0.5, g.z, g.w); gl_Position = vec4(g.xy, 0.0, 1.0); gl_PointSize = g.z * 2.0; }',
].join(NL);
// 氣泡在水裡是「縮小鏡」：裡面看得到縮小的四周，外圈全反射成亮邊，貼玻璃那一塊透明
export const GBUBF = [
  '#version 300 es',
  'precision highp float;',
  'uniform sampler2D uTex; uniform vec2 uPx, uCut; in vec4 vB; out vec4 o;',
  'void main() { vec2 q = gl_PointCoord * 2.0 - 1.0; q.y = -q.y; float a = 0.09 * sin(vB.w * 7.0); q *= vec2(1.04 + a, 1.12 - a); float r = length(q); if (r > 1.0) discard;',
  '  vec2 u = vB.xy + q * vB.z / uPx * (1.0 + 7.0 * r * r); vec3 c = texture(uTex, clamp(u, 0.012, 0.988) * uCut).rgb * (1.12 - 0.35 * r); float ring = smoothstep(0.66, 0.86, r) * (1.0 - smoothstep(0.94, 1.0, r)), up = 0.5 + 0.5 * q.y / max(r, 1e-3);',
  '  c = mix(c, vec3(0.42, 0.74, 0.78) * (0.10 + 0.95 * up * up), ring * 0.85); c += vec3(0.85, 0.98, 1.0) * smoothstep(0.20, 0.03, length(q - vec2(-0.34, 0.42))) * 0.8 + vec3(0.25, 0.5, 0.52) * smoothstep(0.30, 0.0, length((q - vec2(0.25, -0.55)) * vec2(1.0, 1.8))) * 0.35; o = vec4(c, 1.0) * (smoothstep(1.0, 0.95, r) * 0.95); }',
].join(NL);

// ---- 遊戲自己的著色器 → 水裡的樣子 ----
const HEAD = /precision\s+highp\s+float\s*;/, MIX = /fragColor\s*=\s*mix\(\s*fragColor\s*,\s*vec4\(\s*uFogColor\s*,\s*fragColor\.[wa]\s*\)\s*,\s*fogFactor\s*\)\s*;/, GRADE = /fragColor\.rgb = [^;]*g211Grade\(fragColor\.rgb\);/, D = 'gl_FragCoord.z / gl_FragCoord.w';
const CLOUD = 'texture(uG211Noise, xz * uG211Cloud.y + uG211Cloud.zw).r', CALM = '0.294'; // 海底沒有雲影：用那張表的平均值，整體亮度不變、地面不再一塊塊明暗飄過
const head = (s, add) => { const m = HEAD.exec(s); return m ? s.slice(0, m.index + m[0].length) + NL + add + s.slice(m.index + m[0].length) : null; };
const swap = (s, from, to) => (s !== null && (typeof from === 'string' ? s.includes(from) : from.test(s)) ? s.replace(from, typeof to === 'string' ? () => to : to) : null); // 錨點不見＝null：整支照原本的
const SWAY = 'float ph = dot(p.xz, vec2(0.13, 0.09)), t = uG211Wind.w;', WEED = [SWAY, ' if (uwA.x > 0.0) { float lag = h * 0.75, b = min(h * 0.17, 0.75) * smoothstep(0.0, 1.2, h) * uG211Wind.z * 2.4; t = uwA.y; float s = 0.55 * sin(t * 0.62 + ph * 2.0 - lag) + 0.16 * sin(t * 1.4 + ph * 7.0 - lag * 1.6);',
  ' return p + vec3(uwF.z * 1.6 + s, 0.0, uwF.w * 1.6 + 0.6 * s) * b * uwA.x; }'].join(''); // 水草：比風慢、一節一節往上傳
const LAY = 'o = vec4(mix(vec3(1.0), left, uK), 1.0);', SOFT = 'left = mix(left, (1.0 - (1.0 - left) * uwR.x * vec3(1.0, 0.86, 0.80)) * (1.0 - uwR.z * min(m.r, m.g)), uwA.x); '; // 人影：水把光散開，又糊又淡
const water = inner => m => `if (uwA.x > 0.0) { vec4 uwIn = fragColor; if (uwA.x < 1.0) ${m} vec3 uwOut = fragColor.rgb; fragColor = uwIn; fragColor.rgb = mix(uwOut, ${inner}, uwA.x); } else ${m}`; // 淡進淡出時兩種都算，平常只算一種
const far = s => s.replace(/textureSample\s*=\s*texture\(\s*uDiffuse\s*,\s*(vTextureCoord(?:\.st)?)\s*\)/, (_, uv) => `textureSample = texture(uDiffuse, ${uv}, uwA.x * clamp((${D} - 6.0) * uwQ.z, 0.0, 2.5))`); // 遠處糊一點（讀小張的圖，不多花）
const slab = (s, cls) => s.replace(/(vec4\s+textureSample\s*=\s*texture\(\s*uDiffuse\s*,\s*(vTextureCoord(?:\.st)?)\s*\);)/, (_, line, uv) => `${line} float uwSide; textureSample = uwSlab(uDiffuse, ${uv}, textureSample, vWorldPos, ${cls}, uwSide);`);

function ground(f) {
  let s = head(f, [BLOCK, FRAG, BED].join(NL)); s = swap(s, CLOUD, `(uwA.x >= 1.0 ? ${CALM} : mix(${CLOUD}, ${CALM}, uwA.x))`);
  s = swap(s, GRADE, m => `${m} fragColor.rgb = uwBed(fragColor.rgb, vG211Pos, 1.0, 1.0);`); s = swap(s, MIX, water(`uwWater(fragColor.rgb * uwOver(vG211Pos), ${D}, 1.0)`)); s = swap(s, /if\s*\(\s*uPosterize\s*\)/, 'if (uPosterize && uwA.x < 0.5)');
  s = swap(s, /vec4 lightmap = [^;]+;/, m => `${m} { float uwl = dot(lightmap.rgb, vec3(0.34)); lightmap.rgb = mix(lightmap.rgb, uwG.rgb * mix(vec3(uwl), lightmap.rgb, 0.16), uwA.x); }`); return s && far(s);
}
function models(v, f) {
  const stacked = f.includes('uG8lStack'); let s = head(f, [BLOCK, FRAG, stacked ? STONE : BED, CORAL].join(NL)); s = swap(s, CLOUD, CALM); s = swap(s, 'texelFetch(uG211Win, ivec2(k, row), 0)', 'vec4(0.0)'); // 沒有貼圖疊的那份（原廠一張一筆）圖用得少，才讀光紋
  s = swap(s, GRADE, m => `${m} fragColor.rgb = uwBed(fragColor.rgb, vWorldPos, 0.8, 0.0); if (uwA.x > 0.0 && abs(vG211Cls.x - 1.0) < 0.5) fragColor.rgb = mix(fragColor.rgb, uwBump(fragColor.rgb, g211Base) + uwCoral(g211Base, vWorldPos, 1.0), uwA.x);`);
  s = swap(s, MIX, water(`uwWater(fragColor.rgb * uwOver(vWorldPos), ${D}, 1.0)`)); const w = swap(head(v, BLOCK), SWAY, WEED); return s && w ? [w, slab(far(s), 'step(abs(vG211Cls.x - 1.0), 0.5)')] : null;
}
function anim(f) { // 會動的模型＝紅珊瑚
  let s = head(f, [BLOCK, FRAG, BED, CORAL].join(NL)); s = swap(s, 'vec3 color = (vLightWeighting', 'vec3 uwBase = textureSample.rgb; vec3 color = (vLightWeighting'); if (!s) return null; const thick = slab(far(s), '1.0'), side = thick.includes('uwSide = 0') || thick.includes('float uwSide;');
  s = swap(thick, GRADE, m => `${m} fragColor.rgb = uwBed(fragColor.rgb, vWorldPos, 0.8, 0.0); if (uwA.x > 0.0) { vec3 uwIn0 = fragColor.rgb; fragColor.rgb = uwBump(fragColor.rgb, uwBase) + uwCoral(uwBase, vWorldPos, 0.0);${side ? ' fragColor.rgb *= 1.0 - 0.50 * step(0.01, uwSide) - 0.2 * uwSide;' : ''} fragColor.rgb = mix(uwIn0, fragColor.rgb, uwA.x); }`);
  return swap(s, MIX, water(`uwWater(fragColor.rgb * uwOver(vWorldPos), ${D}, 1.0)`));
}
// what：'ground'、'models'、'anim'、'sprite'、null（特效、影子、其他）。回 [v, f]；沒有要換的、錨點不見就回原本那兩支
export function underseaShaders(what, v, f) {
  if (what === 'ground') return [v, ground(f) ?? f];
  if (what === 'models') return models(v, f) ?? [v, f];
  if (what === 'anim') return [v, anim(f) ?? f];
  if (f.includes('uniform') && /uMask;/.test(f) && f.includes(LAY)) return [v, swap(head(f, BLOCK), LAY, SOFT + LAY) ?? f];
  if (!MIX.test(f)) return [v, f];
  if (what === 'sprite' || /uUsePal|vSource|uIndexAtlas/.test(f)) return [v, swap(head(f, [BLOCK, FRAG, BODY].join(NL)), MIX, water(`uwWater(uwBody(fragColor.rgb, ${D}) * uwOver(uwHere(${D})) * uwGleam(uwHere(${D})), ${D}, 0.0)`)) ?? f];
  return [v, swap(head(f, [BLOCK, 'vec3 uwFade(vec3 c, float d) { return c * exp(-uwK.rgb * d); }'].join(NL)), MIX, water(`uwFade(fragColor.rgb, ${D} * 0.3)`)) ?? f];
}
