// G8L-211 畫面增強 第三段「鏡頭玻璃層」G1（骨架＋雨）＋G2（起霧、光暈、正午淡光暈／髒污／反光、夜晚散景）的著色器。只有字串，沒有 WebGL：
// node 測試直接驗字串。設計：g211-gfx-glass PLAN.md §2、§3；外觀以 r2 靜態樣張「標準」那一欄為準（使用者 12/10 選標準）。
// 水滴（R7，12/23）：一顆顆真的水滴在 odin-glass-water.mjs（怎麼動）與 odin-glass-water-gl.mjs（怎麼畫），取代 Heartfelt 的格子水滴場；
// 水滴的規則與外觀參考 "RainEffect" by Lucas Bebber, © Codrops 2015, https://github.com/codrops/RainEffect （使用者已取得授權 12/08）。
// 管線：場景縮成 1/4＋縮圖鏈 → 全解析度合成一次（COMP_FS：霧、光、擦痕）→ 只在有水的地方畫水珠。
import { WATER } from './odin-glass-water.mjs';
const NL = JSON.parse('"\\n"'); // a line break the stage bundler does not fold into a literal one (odin-dof.mjs)

export const GLASS_VS = ['#version 300 es', 'in vec2 aPosition; out vec2 vUv;', 'void main() { vUv = aPosition * 0.5 + 0.5; gl_Position = vec4(aPosition, 0.0, 1.0); }'].join(NL);

// 髒污／霧邊雜訊貼圖（G2）：logo 期間畫一次到 256×448（手機直式比例），之後只取樣，不在全解析度每個像素算雜訊。
// R＝擋風玻璃上的指紋、灰塵、擦過的油膜：只在光源附近看得見（12/22）；G＝起霧邊緣的不規則（低頻）、B＝高頻；
// G、B 也是玻璃本身微微的起伏（倒影滑過去會跟著扭）；A＝反光裡的雲與樹影（8×14 格的雜訊，四邊接得起來：REPEAT 取樣沒有接縫）。
export const DIRT_FS = [
  '#version 300 es',
  'precision highp float; in vec2 vUv; out vec4 o;',
  'uniform float uPart, uAspect, uPane, uSkyK, uGain, uMax, uSoft; uniform mat3 uEnv; uniform vec4 uEnvOff, uLamp[4]; uniform vec3 uKey, uKeyCol, uSkyCol, uLampCol[4]; uniform int uLampN; uniform sampler2D uNoise;',
  // 迴圈次數都加 int(uPart)（畫髒污圖時 uPart＝0，結果不變）：次數固定的迴圈會被驅動整個攤平，這支在 Windows 光編譯就要多一秒
  // 亂數讀一張 64×64 的亂數表（只在畫這張圖時綁在 uNoise，畫完就刪）：浮點 fract 那種亂數在格子邊界兩側會算出不同值，霧邊和倒影就露出直線斷面（12/22 換掉）
  'float rn(vec2 p) { return texelFetch(uNoise, ivec2(p) & 63, 0).r; }',
  'float vn(vec2 p) { vec2 i = floor(p), f = fract(p); f = f * f * (3.0 - 2.0 * f);',
  '  return mix(mix(rn(i), rn(i + vec2(1, 0)), f.x), mix(rn(i + vec2(0, 1)), rn(i + vec2(1, 1)), f.x), f.y); }',
  'float fbm(vec2 p) { float s = 0.0, a = 0.5; for (int i = 0; i < 4 + int(uPart); i++) { s += a * vn(p); p *= 2.03; a *= 0.5; } return s; }',
  // 四份雜訊一起算（座標、幾格重複一次各自給；五層）：分開寫七份，Windows 光編譯就要多半秒
  'vec4 tf4(vec4 x, vec4 y, vec4 px, vec4 py) { vec4 s = vec4(0.0); float a = 0.5; for (int i = 0; i < 5 + int(uPart); i++) { vec4 ix = floor(x), iy = floor(y), u = x - ix, v = y - iy; u = u * u * u * (u * (u * 6.0 - 15.0) + 10.0); v = v * v * v * (v * (v * 6.0 - 15.0) + 10.0);',
  '  vec4 l = mod(ix + 0.5, px), r = mod(ix + 1.5, px), b = mod(iy + 0.5, py), t = mod(iy + 1.5, py);', // 都加半格再取整：顯示卡的除法有誤差，剛好整除時 mod(14, 14) 會算成 14，接縫就露出一條橫線
  '  s += a * mix(mix(vec4(rn(vec2(l.x, b.x)), rn(vec2(l.y, b.y)), rn(vec2(l.z, b.z)), rn(vec2(l.w, b.w))), vec4(rn(vec2(r.x, b.x)), rn(vec2(r.y, b.y)), rn(vec2(r.z, b.z)), rn(vec2(r.w, b.w))), u),',
  '    mix(vec4(rn(vec2(l.x, t.x)), rn(vec2(l.y, t.y)), rn(vec2(l.z, t.z)), rn(vec2(l.w, t.w))), vec4(rn(vec2(r.x, t.x)), rn(vec2(r.y, t.y)), rn(vec2(r.z, t.z)), rn(vec2(r.w, t.w))), u), v);',
  '  x *= 2.0; y *= 2.0; px *= 2.0; py *= 2.0; a *= 0.5; } return s / (1.0 - 2.0 * a); }',
  'const vec2 TILE = vec2(8.0, 14.0); const float FAR = 4096.0;', // FAR＝不重複
  // 光圖（12/22，uPart 1，畫到 1/4 大小；COMP_FS uLight）。環境倒影：玻璃照到的是鏡頭背後的天空。每一點的方向＝鏡頭背後＋外凸弧面往外偏（uEnv 三欄＝畫面右、畫面上、鏡頭背後的世界方向，上方是 -y）；
  // 天空用等角投影（頭頂到地平線大小只差一倍，不會擠成碎條），玻璃微微的起伏（固定在玻璃上的正弦）再扭一下＝倒影滑過去邊緣會跟著晃；取兩層：雲（uEnvOff.xy 隨風飄）、樹影（uEnvOff.zw 還跟著主角走＝視差）。
  // 亮的地方＝太陽（夜裡月亮，uKey）那一帶的天空，其他方向只剩一點天光（uSkyK）：轉到別的方向就看不見。
  // a＝玻璃上照得到太陽的地方：雲影、樹影掃過去，灰塵散射的亮霧（光暈）就暗一塊亮一塊，不是一團死的漸層
  // 指紋、細刮痕、灰塵：光從玻璃後面照過來的那一小圈才看得見（前向散射約 10～20°），離光源遠就是 0。光源＝太陽、月亮、城鎮的燈（uLamp：畫面位置、亮度、1／半徑²）。
  // 細刮痕：玻璃上到處都是方向亂的髮絲痕，只有垂直於光線的那幾條會閃＝繞著光源的一段段細弧；玻璃磨得多的地方（B）才有，所以光源或鏡頭一動就換一批亮
  'uint hu(uint x) { x ^= x >> 16; x *= 0x7feb352dU; x ^= x >> 15; x *= 0x846ca68bU; x ^= x >> 16; return x; }',
  'float h1(float a, float b) { return float(hu(uint(a) * 1597334677U ^ uint(b) * 3812015801U) >> 8) / 16777216.0; }', // 整數雜湊（同 odin-sky.mjs hu）
  'vec3 grime(vec2 q, float sunlit) { vec4 d = texture(uNoise, vUv); vec3 sum = vec3(0.0);',
  '  for (int i = 0; i < 4; i++) { if (i >= uLampN) break; vec2 v = q - uLamp[i].xy * vec2(uAspect, 1.0); float a = 1.0 - dot(v, v) * uLamp[i].w; if (a <= 0.0) continue;',
  '    float ra = length(v) * 230.0, ring = floor(ra), s = (atan(v.x, v.y) + 3.2) * (2.0 + ring * 0.05) + h1(ring, 1.0) * 9.0;',
  '    float arc = max(0.0, h1(ring, 100.0 + floor(s)) * 6.0 - 5.0) * (1.0 - abs(fract(ra) * 2.0 - 1.0)) * (1.0 - abs(fract(s) * 2.0 - 1.0));',
  '    sum += uLampCol[i] * uLamp[i].z * a * a * a * (d.r * 0.42 + arc * clamp((d.b - 0.40) * 4.0, 0.0, 1.0) * 0.38); }',
  '  return sum * sunlit; }',
  // 夜裡（uSoft 1）：照過來的是月光與被月亮照亮的雲，沒有強光源＝散成一片、沒有清楚的邊：四周多取四點平均、開口的過渡拉寬
  'float sky(vec2 uv) { float s = texture(uNoise, uv).a; if (uSoft > 0.0) { vec2 a = vec2(0.034, 0.019), b = vec2(-a.x, a.y); s = (s + texture(uNoise, uv + a).a + texture(uNoise, uv - a).a + texture(uNoise, uv + b).a + texture(uNoise, uv - b).a) * 0.2; } return s; }',
  'vec4 light() { vec2 p = (vUv - 0.5) * vec2(uAspect, 1.0); vec3 r = normalize(uEnv * vec3(p * 1.7, 1.0)); float h = max(-r.y, 0.0);',
  '  vec2 c = r.xz / (h + 1.0) + 0.012 * sin(p.yx * vec2(23.0, 27.0) + 2.0 * sin(p * vec2(13.0, 11.0) + 1.0)); float cloud = sky(c * vec2(0.55, 0.314) + uEnvOff.xy), leaf = sky(mat2(0.8, -0.6, 0.6, 0.8) * c * vec2(1.2, 0.686) + uEnvOff.zw);',
  '  float open = smoothstep(-0.1 * uSoft, 0.5, leaf - mix(0.50, 0.45, smoothstep(0.25, 0.95, h))) * smoothstep(0.44 - 0.16 * uSoft, 0.86, cloud) * mix(0.55, 1.15, cloud), lobe = smoothstep(0.40, 1.0, dot(r, uKey));',
  '  float sunlit = mix(1.0, smoothstep(0.2, 0.72, texture(uNoise, p * vec2(0.75, 0.43) + uEnvOff.xy + 0.37).a), uPane);',
  '  return vec4(((uKeyCol * lobe + uSkyCol * uSkyK) * open * uGain * uPane + grime(vUv * vec2(uAspect, 1.0), sunlit)) / uMax, sunlit); }',
  'void main() { if (uPart > 0.5) { o = light(); return; }',
  '  vec2 q = vUv * vec2(0.5714, 1.0), along = vec2(q.x * 0.55 + q.y * 0.84, q.y * 0.55 - q.x * 0.84), t = vUv * TILE;',
  // 指紋：1/8 高一格、每格最多一枚（上半部多）。眼睛對焦在遠處的景，玻璃上的指紋是糊的——橢圓油印，紋路只隱約看得出、按得不均勻
  '  vec2 id = floor(q * 8.0), p = (fract(q * 8.0) - 0.5 - 0.4 * (vec2(rn(id + 10.0), rn(id + 20.0)) - 0.5)) / 8.0; float turn = rn(id) * 3.1; p = mat2(cos(turn), sin(turn), -sin(turn), cos(turn)) * p;',
  '  vec4 n = tf4(vec4(q.x * 4.0 + 7.0, along.x * 60.0, t.x + 3.0, t.x + 40.0), vec4(q.y * 3.0 + 7.0, along.y * 4.0, t.y + 3.0, t.y + 40.0), vec4(FAR, FAR, TILE.xx), vec4(FAR, FAR, TILE.yy));',
  '  vec4 m = tf4(vec4(t.x + 0.75 * (n.z - 0.5), p.x * 40.0 + id.x * 9.0, p.x * 28.0 + id.y * 7.0, p.x * 40.0 + 31.0), vec4(t.y + 0.75 * (n.w - 0.5), p.y * 40.0 + id.y * 9.0, p.y * 28.0 + id.x * 7.0, p.y * 40.0), vec4(TILE.x, FAR, FAR, FAR), vec4(TILE.y, FAR, FAR, FAR));',
  '  float fp = step(mix(0.80, 0.55, smoothstep(0.55, 0.68, q.y)), rn(id + 30.0)) * mix(0.4, 1.0, rn(id + 40.0)) * (1.0 - smoothstep(0.35, 1.1, length(p / vec2(0.022, 0.032)) + 0.8 * (m.y - 0.5)))',
  '    * (0.85 + 0.15 * sin(length(p * vec2(1.3, 0.8) + vec2(0.012, -0.02) + 0.014 * m.w) * 620.0)) * smoothstep(0.05, 0.7, m.z);',
  '  float film = smoothstep(0.40, 0.78, n.x) * (0.45 + 0.55 * n.y);', // 擦過沒擦乾淨的油膜：順著擦的方向一絲絲
  '  float dust = 0.0; for (int k = 0; k < 2 + int(uPart); k++) { vec2 g = q * (k == 0 ? 34.0 : 71.0) + float(k) * 13.0, c = floor(g); float sz = (k == 0 ? 0.10 : 0.16) * mix(0.35, 1.0, rn(c + 50.0));',
  '    dust = max(dust, step(0.80, rn(c)) * (1.0 - smoothstep(0.0, sz, length(fract(g) - 0.5 - 0.7 * (vec2(rn(c + 10.0), rn(c + 20.0)) - 0.5)))) * (0.3 + 0.7 * rn(c + 30.0))); }',
  '  o = vec4(clamp(0.5 * film + 0.9 * dust + 0.85 * fp, 0.0, 1.0), fbm(q * 4.0), fbm(q * 14.0 + 3.0), clamp((m.x - 0.5) * 2.1 + 0.5, 0.0, 1.0)); }',
].join(NL);

// 光裡的浮塵（使用者 12/23：很亮的地方，空氣裡的灰塵會反光；玻璃有光暈就一定有，光暈多強就多明顯）：和合成同一次繪製——前 6 個頂點是整張玻璃，後面每顆灰塵一個小三角形，把那幾個像素再合成一次、多加一點光。
// 不多一趟、不多一張圖、不用混色；光暈是 0 就只畫前 6 個頂點，和沒有這個功能逐像素相同。位置由編號的亂數決定，慢慢飄、小渦流；uAir 鏡頭轉動與走動帶來的位移（xy 遠的、zw 近的多動多少，分五層）；uDust＝(秒, 一個像素多高)
export const COMP_VS = [
  '#version 300 es',
  'precision highp float; precision highp int; uniform vec4 uAir; uniform vec2 uDust; uniform float uAspect; out vec2 vUv, vQ; flat out float vDust;',
  'uint hu(uint x) { x ^= x >> 16; x *= 0x7feb352dU; x ^= x >> 15; x *= 0x846ca68bU; x ^= x >> 16; return x; }',
  'float h1(uint a, uint b) { return float(hu(a * 1597334677U ^ b * 3812015801U) >> 8) / 16777216.0; }',
  'void main() { int v = gl_VertexID; vQ = vec2(0.0); vDust = 0.0;',
  '  if (v < 6) { vec2 c = vec2(v == 1 || v > 3 ? 1.0 : -1.0, v == 2 || v == 3 || v == 5 ? 1.0 : -1.0); vUv = c * 0.5 + 0.5; gl_Position = vec4(c, 0.0, 1.0); return; }',
  '  uint i = uint(v / 3); float t = uDust.x, z = floor(h1(i, 3U) * 5.0) * 0.25, turn = 6.2832 * h1(i, 6U), slow = 0.25 + 0.5 * h1(i, 7U);',
  '  vec2 go = (vec2(h1(i, 4U), h1(i, 5U)) - vec2(0.5, 0.6)) * vec2(0.022, 0.014) * t + 0.011 * vec2(sin(t * slow + turn), cos(t * slow * 0.8 + 2.0 * turn));', // 每秒不到畫面高的 1%；多半慢慢往下沉
  '  vec2 at = fract(vec2(h1(i, 1U), h1(i, 2U)) + uAir.xy + z * uAir.zw + go / vec2(uAspect, 1.0)) * 1.04 - 0.02;',
  '  float big = h1(i, 8U), r = mix(0.0012, 0.0027, big * big * big), a = 0.35 + 0.35 * h1(i, 9U); if (h1(i, 10U) > 0.9) { r *= 2.6; a *= 0.3; }', // 十顆有一顆離鏡頭近：大一點、糊、很淡
  '  a *= 0.55 + 0.45 * sin(t * (0.5 + h1(i, 11U)) + turn) + 2.2 * pow(max(0.0, sin(t * (0.35 + 0.5 * h1(i, 12U)) + 3.0 * turn)), 30.0);', // 翻身：慢慢明暗，偶爾轉到反光面閃一下
  '  float R = max(r, 1.1 * uDust.y); vDust = max(a, 0.0) * r * r / (R * R); int c = v % 3; vQ = c == 0 ? vec2(0.0, 2.0) : vec2(c == 1 ? -1.7320508 : 1.7320508, -1.0);', // 小於一個像素：畫大一點、淡一點，不閃爍
  '  at += vQ * R / vec2(uAspect, 1.0); vUv = at; gl_Position = vec4(at * 2.0 - 1.0, 0.0, 1.0); }',
].join(NL);

// 全解析度合成（一次）：玻璃上的霧、光、髒污、擦痕。水珠不在這裡（odin-glass-water-gl.mjs 在合成之後只畫有水的地方）。
// uDirt 髒污貼圖、uHero 主角 uv、uK 整體強度（關 0／淡 0.5／標準 1）；uFog 邊緣起霧、uFogCol 沙霧底色；uSun 太陽在畫面的位置、uSunCol 光色、uFlare 光暈（太陽那側的亮霧；uHalo＝往外多快淡掉、中心多亮）、uDirtK 髒污底亮；
// uLight 光圖（環境倒影＋光源附近的髒污，uSheen 還原亮度、0＝沒有這張圖）、uPane 乾玻璃（最外圈折射）。
// R7 霧與亮度在線性光裡算（平方＝線性、開根號＝螢幕）：霧＝薄薄一層散射，直接看過去的光變少（exp(-厚度)），換成四周散過來的光（uHaze：1/8 大小先算好，HAZE_FS）；沒有光源的地方只變糊、不變灰不變亮。
// uFilm 濕玻璃整片的薄霧、uMist 霧天整片起霧；uTrail 水滴剛滑過的路徑（那裡沒有霧，再慢慢長回來）；uGlow 光在濕玻璃與霧上往前散的光暈（uGlowOn 還原亮度、0＝沒有）。
// G3 擦痕（PLAN §6）：uWipe 擦痕圖（uWipeOn 0＝沒有，不取樣）。擦痕值高於一點點＝霧擦開（不規則邊取髒污貼圖 G，霧從擦痕邊緣長回）、沙剩 20%（uSand＝沙天邊緣的細沙）；指痕邊一圈較濃的霧。
// 合成的算式分成幾段具名的原文：和場景顏色無關的那幾段（S_…：髒污與邊緣、霧多厚、光暈透過幾成、反光與光暈）LAYER_FS 也用同一份（省力玻璃先在 1/4 大小算好），
// 兩邊不會各寫各的；COMP_FS 接起來和拆之前逐字相同（scripts/test-g211-odin-glass-lean.mjs 驗）。
const C_UNI = [
  'uniform sampler2D uScene, uHaze, uDirt, uWipe, uTrail, uLight, uGlow; uniform vec2 uHero, uSun; uniform vec3 uFogCol, uSunCol;',
  'uniform vec2 uHalo; uniform float uAspect, uK, uFog, uFilm, uFlare, uDirtK, uSheen, uPane, uWipeOn, uSand, uMist, uTrailOn, uGlowOn, uSoak, uBack, uVeil;',
];
const S_HEAD = '  vec4 dirt = texture(uDirt, vUv); float wv = 0.0, rim = 0.0; vec3 air = vec3(0.0); vec2 asp = vec2(uAspect, 1.0), q = vUv * asp;';
const S_GONE = '  float fogGone = smoothstep(0.02, 0.3, wv - 0.05 * dirt.g) * smoothstep(dirt.b * 0.7, dirt.b * 0.7 + 0.3, uBack);'; // uBack：雨天最後一筆後 1.2～3.8 秒 1→0，濕玻璃的水氣一塊塊咬回（4 秒內和周圍分不出來，使用者 12/17 R5）；霧天、沙天一直是 1，照擦痕圖 8～12 秒長回
const S_EDGE = `  vec2 hv = (vUv - uHero) * asp; float edge = smoothstep(0.13, 0.30, length(hv * vec2(1.0, 1.25))), wind = min(edge, smoothstep(${WATER.wind[0].toFixed(2)}, ${WATER.wind[1].toFixed(2)}, length(vUv * 2.0 - 1.0)));`; // wind：迎面風把霧、沙往四周吹，中間乾淨（使用者 12/24；fogAt 同一個式子）。edge： 0＝主角那一圈、1＝外面
const S_ED = 'vec2 e2 = min(vUv, 1.0 - vUv) * asp; float ed = min(e2.x, e2.y);';
const S_BEV = '(1.0 - smoothstep(0.0, 0.05, ed)) * uPane * uK * edge'; // 乾玻璃最外圈那一條有幾成（0＝不在邊上）
const S_FOG = [
  '  if (uFog + uFilm + uMist + uGlowOn > 0.001) { float path = uTrailOn > 0.5 ? smoothstep(0.1, 0.75, texture(uTrail, vUv).r) : 0.0, dry = 1.0 - max(fogGone, path);',
  '    float tau = (uFog * 4.0 * (1.0 - smoothstep(0.0, 0.17 + 0.10 * dirt.g, ed)) * (0.7 + 0.6 * dirt.b) * wind + (uFilm + uMist * 0.95) * mix(0.12, 1.0, wind) * (0.6 + 0.8 * dirt.g)) * dry * uK + rim * (1.0 - fogGone) * (uFog + uMist) * uK * 0.6;',
];
const S_GLOW = '    if (uGlowOn > 0.0) { float m = (0.72 + 0.5 * dirt.g) * (1.0 - 0.6 * max(fogGone, path)) * mix(0.3, 1.0, edge) * uK;';
const S_LIGHT = [
  // 光暈：太陽那側的亮霧（隨距離衰減）＋髒污只在被照到時看得見（Chapman）＋環境倒影（正午也有）
  '  vec3 add = vec3(0.0); vec2 sq = uSun * asp; float sd = length(q - sq), sunlit = 1.0;',
  // 乾玻璃的光（12/22，取代寫死的斜帶）：uLight＝DIRT_FS 第二種用法畫的 1/4 光圖：rgb＝環境倒影＋光源附近的指紋刮痕（uSheen 還原亮度）、a＝玻璃上照得到太陽的地方。
  // 濕玻璃沒有這張圖（uSheen 0，讓給水珠）：光暈照舊，太陽附近的灰塵直接算
  '  if (uSheen > 0.0) { vec4 L = texture(uLight, vUv); sunlit = L.a; add = L.rgb * uSheen * edge; }',
  '  else if (uFlare > 0.0) { float sf = max(0.0, 1.0 - sd * sd * 3.2); add = uSunCol * sf * sf * sf * (uFlare + uDirtK * 5.0) * dirt.r * 0.42; }',
  '  vec3 bare = add;',
  '  if (uFlare > 0.001) add += uSunCol * exp(-sd * uHalo.x) * uHalo.y * sunlit;',
];
export const COMP_FS = [
  '#version 300 es',
  'precision highp float; in vec2 vUv, vQ; flat in float vDust; out vec4 o;',
  ...C_UNI,
  'void main() {',
  S_HEAD,
  '  if (uWipeOn > 0.5) { wv = texture(uWipe, vUv).r; vec2 ws = 1.0 / vec2(textureSize(uWipe, 0));', // 指痕邊：擦痕圖一格內變化很陡的地方
  '    rim = smoothstep(0.08, 0.3, length(vec2(texture(uWipe, vUv + vec2(ws.x, 0.0)).r, texture(uWipe, vUv + vec2(0.0, ws.y)).r) - wv)); }',
  S_GONE,
  S_EDGE,
  '  vec3 col = texture(uScene, vUv).rgb; ' + S_ED,
  // 乾玻璃的最外圈（12/22）：玻璃邊緣微彎，景往裡縮一點點、紅藍錯開不到 1 px
  '  if (uPane > 0.001 && ed < 0.05) { float bev = ' + S_BEV + ';',
  '    vec2 bo = (0.5 - vUv) * bev * bev * 0.014; col = vec3(texture(uScene, vUv + bo * 1.2).r, texture(uScene, vUv + bo).g, texture(uScene, vUv + bo * 0.8).b); }',
  '  if (wv > 0.01) { vec2 px = 1.0 / vec2(textureSize(uScene, 0)), a = vUv - 1.5 * px, b = vUv + 0.5 * px;', // 擦過的地方直接看到場景：4 個雙線性取樣＝4×4 平均，去掉原廠遮擋物網點（OccluderFade.glsl 4×4 Bayer）的格紋
  '    col = mix(col, 0.25 * (texture(uScene, a).rgb + texture(uScene, b).rgb + texture(uScene, vec2(a.x, b.y)).rgb + texture(uScene, vec2(b.x, a.y)).rgb), smoothstep(0.01, 0.2, wv) * min(1.0, uK * 2.0)); }',
  // 沙天邊緣積的細沙（擦過剩 20%）
  '  if (uSand > 0.001) { float sandM = uSand * (1.0 - 0.8 * fogGone) * uK * (1.0 - smoothstep(0.0, 0.20 + 0.06 * dirt.g, ed)) * wind; col = mix(col, mix(col, vec3(0.8, 0.68, 0.5) * (uFogCol.r + uFogCol.g + uFogCol.b) / 2.54, 0.38) + (dirt.g - 0.5) * 0.05, clamp(sandM, 0.0, 0.92)); }',
  // 玻璃上的水氣（R7）：邊緣厚、中間薄、不規則（貼圖 G、B）；擦過、水滴剛滑過的地方清楚
  ...S_FOG,
  '    vec3 lin = col * col; float t1 = exp(-tau); lin = lin * t1 + texture(uHaze, vUv).rgb * (1.0 - t1); if (vDust > 0.0) air = vec3(3.0, 2.2, 1.3) * texture(uHaze, vUv).a * (1.0 - t1);',
  // 太陽在前面：玻璃上那層水氣把光往前散開。散掉的光從直接看過去的景裡扣（uVeil），再加上散過來的＝太陽旁邊染上它的顏色，不是整片加白
  S_GLOW + ' lin = 1.0 - (1.0 - min(lin, 1.0) * exp(-uVeil * m)) * exp(-texture(uGlow, vUv).rgb * uGlowOn * m); if (vDust > 0.0) air += 0.5 * sqrt(min(texture(uGlow, vUv).rgb * uGlowOn * m, 1.0)); }',
  '    col = sqrt(lin) + vec3(0.85, 0.92, 1.0) * (0.006 + 0.014 * dirt.g) * uSoak * smoothstep(0.1, 0.8, wv) * uK; }', // uSoak：擦過的濕玻璃留一層很淡的薄水痕（使用者 12/17 R2 ③）
  ...S_LIGHT,
  '  col += add * (1.0 - 0.5 * clamp(col, 0.0, 1.0)) * uK * mix(0.3, 1.0, edge);', // 亮的地面上反光本來就看不清楚：亮處加得少
  // 浮塵：亮度就是這個像素上已經算好的光暈（air 濕玻璃與霧、add - bare 乾玻璃）放大，光暈是 0 就是 0；後面的景要暗才看得見（天空、亮的地面前幾乎沒有，才不會像雪）
  '  if (vDust > 0.0) { air += (add - bare) * mix(0.3, 1.0, edge) * uK; col += (1.0 - exp(-air * 15.0 * vDust * max(0.0, exp(-3.2 * dot(vQ, vQ)) - 0.04))) * (1.0 - 0.5 * min(col, 1.0)) * (1.0 - smoothstep(0.35, 0.75, dot(texture(uScene, vUv).rgb, vec3(0.3, 0.6, 0.1)))); }',
  '  o = vec4(min(col, vec3(1.0)), 1.0); }',
].join(NL);

// ---- 省力玻璃（FPS-L1 R4，12/24）：全畫面那一趟每個點只讀「場景＋一兩張 1/4 的小圖」。
// 合成裡和場景顏色無關的東西（霧把直接看過去的光留下幾成、散過來多少光、反光與光暈加多少、最外圈折射多少）本來就只跟著 1/4 以下的圖與平滑的算式變，
// 先在 1/4 大小算成四張小圖（LAYER_FS，一趟畫四張）：
//   oO＝(O 散過來的光（線性光）, t1 霧留下幾成)、oM＝(M 每一色留下幾成（有光暈時三色不同）, bev 最外圈折射幾成)、oA＝(A 反光與光暈, bev)、oAir＝(浮塵要的光暈強度 ÷ 4)
// 全畫面（LITE_FS）只剩：線性光＝場景² × M ＋ O，開根號回螢幕，再加 A × (1 − 0.5 × 顏色)。和 COMP_FS 是同一條算式：
//   霧：lin × t1 ＋ haze × (1 − t1)；光暈：1 − (1 − lin × V) × G ＝ lin × (V × G) ＋ (1 − G)（lin ≤ 1：場景與 haze 都不超過 1，原式的 min 不會動到）；
//   A 超過 1 的地方結果一定 ≥ 1（原式最後也切到 1），所以存的時候切到 1 不影響結果。
// O、A、浮塵那張存 sRGB 格式（暗處不出色階；讀出來是線性光，放大時也在線性光裡內插），M 與 bev 存一般 8 位元。
// 手擦中、沙天不走這裡（COMP_FS 照舊）。浮塵（MOTE_FS）：那幾個小三角形用「同一條精簡算式＋COMP_FS 那一句加亮」再畫一次，底色和旁邊逐點相同。
// 浮塵的那幾句直接取 COMP_FS 的原文（照位置取：那一行從「if (vDust」起；內容怎麼改都跟著變，找不到那一行就是空的）
const lineOf = key => COMP_FS.split(NL).find(l => l.includes(key)) ?? '', from = (l, k) => (l.includes(k) ? l.slice(l.indexOf(k)) : '');
const AIR_FOG = from(lineOf('float t1 = exp(-tau);'), 'if (vDust'), AIR_GLOW = from(lineOf('if (uGlowOn > 0.0) {'), 'if (vDust').replace(/ \}$/, ''); // 霧、光暈各給浮塵多少光（連前面的 if 一起）
const DUST_LINE = from(lineOf('if (vDust > 0.0) {'), '{ ').replace(/^\{ /, '').replace(/ \}$/, ''), AIR_ADD = DUST_LINE.slice(0, Math.max(0, DUST_LINE.indexOf(' col += '))), DUST = DUST_LINE.slice(AIR_ADD.length).trim(); // 「反光給浮塵的光」與「加亮」那兩句
export const LAYER_FS = [
  '#version 300 es',
  'precision highp float; in vec2 vUv; layout(location = 0) out vec4 oO; layout(location = 1) out vec4 oM; layout(location = 2) out vec4 oA; layout(location = 3) out vec4 oAir; const float vDust = 1.0;', // vDust：COMP_FS 那幾句前面的「這一點是不是浮塵」，小圖每一點都先算好
  ...C_UNI,
  'void main() {',
  S_HEAD, S_GONE, S_EDGE,
  '  ' + S_ED + ' float bev = uPane > 0.001 && ed < 0.05 ? ' + S_BEV + ' : 0.0, t1 = 1.0; vec3 M = vec3(1.0), O = vec3(0.0);',
  ...S_FOG,
  '    t1 = exp(-tau); M = vec3(t1); O = texture(uHaze, vUv).rgb * (1.0 - t1); ' + AIR_FOG,
  S_GLOW + ' vec3 G = exp(-texture(uGlow, vUv).rgb * uGlowOn * m); float V = exp(-uVeil * m); O = 1.0 - G + O * V * G; M *= V * G; ' + AIR_GLOW + ' } }',
  ...S_LIGHT,
  '  ' + AIR_ADD + ' oO = vec4(O, t1); oM = vec4(M, bev); oA = vec4(min(add * uK * mix(0.3, 1.0, edge), vec3(1.0)), bev); oAir = vec4(air * 0.25, 1.0); }',
].join(NL).replaceAll('uTrailOn', 'uPathOn'); // 參數改個名字：手機一鍵實測用「有沒有 uTrailOn」認合成那一支（odin-fxprobe.mjs MARKS），這張小圖不是合成

const LITE_HEAD = 'uniform sampler2D uScene, uO, uM, uA;';
// 場景（c）：最外圈折射（bev > 0）讀三次、紅藍錯開，其餘讀一次（同 COMP_FS）
const liteScene = bev => 'vec3 c; if (' + bev + ' > 0.0) { vec2 bo = (0.5 - vUv) * ' + bev + ' * ' + bev + ' * 0.014; c = vec3(texture(uScene, vUv + bo * 1.2).r, texture(uScene, vUv + bo).g, texture(uScene, vUv + bo * 0.8).b); } else c = texture(uScene, vUv).rgb;';
const LITE_ADD = 'c += A * (1.0 - 0.5 * clamp(c, 0.0, 1.0));', LITE_OUT = 'o = vec4(min(c, vec3(1.0)), 1.0);';
const lite = body => ['#version 300 es', 'precision highp float; in vec2 vUv; out vec4 o; ' + LITE_HEAD, 'void main() { ' + body + ' ' + LITE_OUT + ' }'].join(NL);
export const LITE_FS = Object.freeze({
  wet: lite('vec4 L = texture(uO, vUv); vec3 c = texture(uScene, vUv).rgb; c = sqrt(c * c * L.a + L.rgb);'), // 濕玻璃、霧（沒有光暈、反光、最外圈）：每點讀 2 張
  dry: lite('vec4 L = texture(uA, vUv); vec3 A = L.rgb; ' + liteScene('L.a') + ' ' + LITE_ADD), // 乾玻璃（沒有霧）：讀 2 張，最外圈 4 張
  all: lite('vec4 L = texture(uM, vUv); ' + liteScene('L.a') + ' c = sqrt(c * c * L.rgb + texture(uO, vUv).rgb); vec3 A = texture(uA, vUv).rgb; ' + LITE_ADD), // 兩種都有（乾濕交接、太陽在前面的濕玻璃）：讀 4 張
});
// 浮塵（配 COMP_VS：只畫第 6 個頂點以後的小三角形）：底色＝上面「都有」的那一條（沒有霧時不開根號，和 dry 相同；只有霧時 M 三色都是 t1、A 是 0，和 wet 相同），再加 COMP_FS 的那一句
export const MOTE_FS = ['#version 300 es', 'precision highp float; in vec2 vUv, vQ; flat in float vDust; out vec4 o; ' + LITE_HEAD + ' uniform sampler2D uAirMap; uniform float uFogOn;',
  'void main() { vec4 L = texture(uM, vUv); ' + liteScene('L.a') + ' if (uFogOn > 0.5) c = sqrt(c * c * L.rgb + texture(uO, vUv).rgb); vec3 A = texture(uA, vUv).rgb; ' + LITE_ADD,
  '  vec3 col = c, air = texture(uAirMap, vUv).rgb * 4.0; ' + DUST + ' c = col; ' + LITE_OUT + ' }'].join(NL);

// ---- 疊上去版（FPS-L1 R7b～R7e，12/24；預設不啟用，先給樣品頁在手機上量）：玻璃完全不讀當下畫面。
// 全畫面那一趟只剩「畫面 × 留下幾成 ＋ 加上去的光」：一次讀圖；畫面已經在畫布上時用混色疊上去（一筆、不必先把場景畫到別張再搬）。
// 留下幾成、加多少光先在 1/4 大小算成一張小圖（OVER_FS）。和 COMP_FS 同一條算式，差在霧那一段：原式是 開根號（畫面² × M ＋ O），這裡在「這一點的景大概什麼顏色」（uScene＝不讀畫面拼出來的小圖 c0）
// 和「全白」兩點之間拉成直線（d＝開根號（c1² × M ＋ O））——景剛好是那個顏色、或全白時和原式相同，中間最多高估約 0.02，比 c0 暗的會偏暗一點；c0 快到全白時兩點太近，退回切線（斜率 c1×M÷d）；最外圈折射、擦開的地方去格紋（都要讀畫面）不做。
// 留下幾成只能存一個數（混色的限制）：三色的平均；各色和平均的差用 c0 補在「加上去的光」裡。第二張 oAir＝浮塵要的光暈強度 ÷ 4。
const compAt = key => { const l = COMP_FS.split(NL), i = l.findIndex(x => x.includes(key)); return [l[i] ?? '', l[i + 1] ?? '']; }, between = (l, a, b) => { const i = l.indexOf(a), j = l.indexOf(b, i + a.length); return i < 0 || j < 0 ? '0.0' : l.slice(i + a.length, j); };
const SAND_M = between(lineOf('float sandM = '), 'float sandM = ', ';'), SOAK = between(lineOf('col = sqrt(lin) + '), 'col = sqrt(lin) + ', '; }'), SCREEN = 'pow(texture(uScene, vUv).rgb, vec3(0.4545))'; // SCREEN：小圖存的是線性光，換回螢幕色
export const OVER_FS = [
  '#version 300 es',
  'precision highp float; in vec2 vUv; layout(location = 0) out vec4 oMix; layout(location = 1) out vec4 oAir; const float vDust = 1.0;',
  ...C_UNI,
  'void main() {',
  S_HEAD, ...compAt('if (uWipeOn > 0.5) {'), S_GONE, S_EDGE,
  '  ' + S_ED + ' vec3 c0 = max(' + SCREEN + ', vec3(0.1)), keep = vec3(1.0), plus = vec3(0.0);',
  '  if (uSand > 0.001) { float sandM = clamp(' + SAND_M + ', 0.0, 0.92); keep = vec3(1.0 - 0.38 * sandM); plus = (0.38 * vec3(0.8, 0.68, 0.5) * (uFogCol.r + uFogCol.g + uFogCol.b) / 2.54 + (dirt.g - 0.5) * 0.05) * sandM; }',
  ...S_FOG,
  '    float t1 = exp(-tau); vec3 M = vec3(t1), H = texture(uHaze, vUv).rgb, O = H - H * t1; ' + AIR_FOG,
  S_GLOW + ' vec3 gl1 = exp(-texture(uGlow, vUv).rgb * uGlowOn * m), vg = gl1 * exp(-uVeil * m); O = O * vg + 1.0 - gl1; M *= vg; ' + AIR_GLOW + ' }',
  '    vec3 c1 = c0 * keep + plus, d = sqrt(max(c1 * c1 * M + O, vec3(1e-5))), w1 = keep + plus, far = w1 - c1, slope = mix(c1 * M / d, (sqrt(w1 * w1 * M + O) - d) / max(far, vec3(0.04)), smoothstep(0.04, 0.12, far));',
  '    plus = plus * slope + d - slope * c1 + ' + SOAK + '; keep *= slope; }',
  ...S_LIGHT,
  '  vec3 A = min(add * uK * mix(0.3, 1.0, edge), vec3(1.0)); keep *= 1.0 - 0.5 * A; plus = plus * (1.0 - 0.5 * A) + A;',
  '  ' + AIR_ADD + ' float one = (keep.r + keep.g + keep.b) / 3.0; oMix = vec4(max(plus + (keep - one) * c0, vec3(0.0)), one); oAir = vec4(air * 0.25, 1.0); }',
].join(NL).replace(/uTrailOn/g, 'uPathOn'); // 寫法故意和 LAYER_FS 那一句不同：那一句是測試變異的接點，要只出現一次
// 乾玻璃直接疊在畫布上（plan 'dry'）的最外圈：COMP_FS 那一圈彎折的同一條算式。只畫四條邊，uScene＝剛從畫布抄出來的那四條
export const RIM_FS = ['#version 300 es', 'precision highp float; in vec2 vUv; out vec4 o;', ...C_UNI, 'void main() {', S_HEAD, S_GONE, S_EDGE, '  ' + S_ED + ' float bev = ' + S_BEV + ';',
  '  vec2 bo = (0.5 - vUv) * bev * bev * 0.014; o = vec4(texture(uScene, vUv + bo * 1.2).r, texture(uScene, vUv + bo).g, texture(uScene, vUv + bo * 0.8).b, 1.0); }'].join(NL);
const OVER_HEAD = ['#version 300 es', 'precision highp float; in vec2 vUv; out vec4 o; uniform sampler2D uScene, uOver;'];
export const OVER_OUT_FS = [...OVER_HEAD, 'void main() { vec4 L = texture(uOver, vUv); o = vec4(min(texture(uScene, vUv).rgb * L.a + L.rgb, vec3(1.0)), 1.0); }'].join(NL); // 場景在貼圖裡（遊戲現在的手機畫法）：讀場景＋小圖，直接出結果
// 一次合成（plan 'once'）的最外圈：RIM_FS 彎好的景當場疊上小圖。中間那塊用 OVER_OUT_FS，同一趟畫完，不必從畫布抄四條邊回來
export const OVER_RIM_FS = RIM_FS.replace('void main() {', 'uniform sampler2D uOver; void main() {').replace(/ \}$/, ' vec4 L = texture(uOver, vUv); o.rgb = min(o.rgb * L.a + L.rgb, vec3(1.0)); }');
export const OVER_MIX_FS = [...OVER_HEAD, 'void main() { o = texture(uOver, vUv); }'].join(NL); // 場景已經在畫布上：混色（來源 × 1 ＋ 畫布 × 來源的透明度）疊上去，只讀小圖
// 浮塵（配 COMP_VS 第 6 個頂點以後）：COMP_FS 那一句加亮原文照用；「後面的景夠不夠暗」改看拼出來的小圖（uScene 綁小圖）。混色同上
export const OVER_MOTE_FS = ['#version 300 es', 'precision highp float; in vec2 vUv, vQ; flat in float vDust; out vec4 o; uniform sampler2D uScene, uAirMap;',
  'void main() { vec3 col = vec3(0.0), air = texture(uAirMap, vUv).rgb * 4.0; ' + DUST.replace('texture(uScene, vUv).rgb', SCREEN) + ' o = vec4(col, 1.0 - 0.5 * (col.r + col.g + col.b) / 3.0); }'].join(NL);
