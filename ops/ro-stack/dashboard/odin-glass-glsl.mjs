// G8L-211 畫面增強 第三段「鏡頭玻璃層」G1（骨架＋雨）＋G2（起霧、光暈＋鬼影圓、正午淡光暈／髒污／反光、夜晚散景）的著色器。只有字串，沒有 WebGL：
// node 測試直接驗字串。設計：g211-gfx-glass PLAN.md §2、§3；外觀以 r2 靜態樣張「標準」那一欄為準（使用者 12/10 選標準）。
// 水滴場照 "Heartfelt"（Martijn Steinrucken aka BigWIngs, 2017, https://www.shadertoy.com/view/ltffzl ；使用者已取得授權 12/08）：
//   StaticDrops、DropLayer2、Saw、N13、N 原式，改的只有：座標（手機直式、uScale）、雨停後靜止的水點（uWet：不再生滅、只縮小；大小不均）。
// 水滴外觀（暗邊、亮點）參考 "RainEffect" by Lucas Bebber, © Codrops 2015, https://github.com/codrops/RainEffect （使用者已取得授權 12/08）。
// 管線：水滴場畫在 1/4 解析度（DROPS_FS），合成在全解析度只做一次（COMP_FS）：法線＝水滴場相鄰兩點的差 → 場景取樣偏移（折射）；
// 水滴裡看到的是 1/4 模糊圖反向偏移（像一顆小透鏡）；模糊沿用 odin-gfx-glsl BLUR_FS（Jam3 MIT）。
const NL = JSON.parse('"\\n"'); // a line break the stage bundler does not fold into a literal one (odin-dof.mjs)

export const GLASS_VS = ['#version 300 es', 'in vec2 aPosition; out vec2 vUv;', 'void main() { vUv = aPosition * 0.5 + 0.5; gl_Position = vec4(aPosition, 0.0, 1.0); }'].join(NL);

// 水滴場：R＝水滴厚度（Heartfelt 的 c.x）、G＝水痕（c.y，水痕經過的地方霧被擦開；G2 用）、B＝被手指推開的水珠與它往下流的水痕（R2 ③，
// uPush[i]＝(x, y, 半徑, 濃度)，uPushT[i]＝水痕上端 y（-1＝還沒流），uv、半徑以畫布高為 1；odin-glass pushedDrops；擦痕不會擦掉它們）。
// uRain 0～1（雨量，第二段 weather.rain 夾到 1）、uWet 0～1（雨停後玻璃上留著的水點，天氣轉晴才往 0 走）、uTime 秒、uAspect 寬／高、
// uScale 水滴大小（越大越小顆）；中央角色區不減量（使用者 12/10「水滴完全隨機、不避開角色」）、
// uSlant 會滑的水滴往哪邊斜（畫面每往下 1 往右多少；使用者 12/10 想改點 4：跟風向 windDir 斜流、雷雨更斜）。
export const DROPS_FS = [
  '#version 300 es',
  'precision highp float; in vec2 vUv; out vec4 o;',
  'uniform float uTime, uRain, uWet, uAspect, uScale, uSlant; uniform vec4 uPush[32]; uniform float uPushT[32]; uniform int uPushN;',
  '#define S(a, b, t) smoothstep(a, b, t)',
  'vec3 N13(float p) { vec3 p3 = fract(vec3(p) * vec3(.1031, .11369, .13787)); p3 += dot(p3, p3.yzx + 19.19);',
  '  return fract(vec3((p3.x + p3.y) * p3.z, (p3.x + p3.z) * p3.y, (p3.y + p3.z) * p3.x)); }',
  'float N(float t) { return fract(sin(t * 12345.564) * 7658.76); }',
  'float Saw(float b, float t) { return S(0., b, t) * S(1., b, t); }',
  'vec2 DropLayer2(vec2 uv, float t) {',
  '  vec2 UV = uv; uv.y += t * 0.75; vec2 a = vec2(6., 1.); vec2 grid = a * 2.; vec2 id = floor(uv * grid);',
  '  float colShift = N(id.x); uv.y += colShift; id = floor(uv * grid);',
  '  vec3 n = N13(id.x * 35.2 + id.y * 2376.1); vec2 st = fract(uv * grid) - vec2(.5, 0);',
  '  float x = n.x - .5; float y = UV.y * 20.; float wiggle = sin(y + sin(y));',
  '  x += wiggle * (.5 - abs(x)) * (n.z - .5); x *= .7;',
  '  float ti = fract(t + n.z); y = (Saw(.85, ti) - .5) * .9 + .5; vec2 p = vec2(x, y);',
  '  float d = length((st - p) * a.yx); float mainDrop = S(.4, .0, d);',
  '  float r = sqrt(S(1., y, st.y)); float cd = abs(st.x - x);',
  '  float trail = S(.23 * r, .15 * r * r, cd); float trailFront = S(-.02, .02, st.y - y); trail *= trailFront * r * r;',
  '  y = UV.y; y = fract(y * 10.) + (st.y - .5); float dd = length(st - vec2(x, y)); float droplets = S(.3, 0., dd);',
  '  return vec2(mainDrop + droplets * r * trailFront, trail); }',
  // 雨中：Heartfelt 原式（每顆水點自己生滅＝新雨點打上來）；雨停後（frozen＝1）：同一批水點不再生滅，只隨 uWet 縮小變淡（天氣轉晴才乾），
  // 大小不均（半徑 0.1～0.38 格，差 3.8 倍；使用者 12/10：看起來是水珠、不是均勻的髒污斑點）；大的往格子中間放，不會被格子切邊。雨中大小照原式（使用者 12/10 點 3 不改）
  'float StaticDrops(vec2 uv, float t, float frozen) { uv *= 40.; vec2 id = floor(uv); uv = fract(uv) - .5;',
  '  vec3 n = N13(id.x * 107.45 + id.y * 3543.654); float r = mix(.3, mix(.1, .38, pow(fract(n.y * 31.7), 2.)), frozen);',
  '  vec2 p = (n.xy - .5) * mix(.7, .9 - 1.8 * r, frozen); float d = length(uv - p);',
  '  float a = mix(fract(n.z * 10.) * Saw(.025, fract(t + n.z)), step(.7, fract(n.z * 10.)), frozen);', // 雨停後：約 30% 的格子有一顆、都是全亮（大小只看半徑；隨機亮度會多出一堆很小的點＝像髒污斑點）
  '  return S(r, 0., d) * a; }',
  'void main() {',
  '  vec2 uv = (vUv - 0.5) * vec2(uAspect, 1.0) * uScale; float t = uTime * 0.2;',
  '  float rain = clamp(uRain, 0.0, 1.0), wet = max(uWet, rain);',
  '  float frozen = 1.0 - S(0.0, 0.15, rain);', // 雨量很小（剛開始、快停）時水點也要先出現、最後才消失
  '  float l0 = S(-.5, 1., max(rain, 0.35 * wet)) * 2.0, l1 = S(.25, .75, rain), l2 = S(.0, .5, rain);', // Heartfelt：先有靜止水點，雨大了才有會滑的水滴
  '  float s = StaticDrops(uv, t, frozen) * l0 * S(0.0, 0.6, wet);',
  '  vec2 sl = vec2(uv.x + uv.y * uSlant, uv.y);', // 斜流：只斜會滑的兩層（靜止水點不動）
  '  vec2 m1 = DropLayer2(sl, t) * l1, m2 = DropLayer2(sl * 1.85, t) * l2;',
  '  float c = S(.3, 1., s + m1.x + m2.x), pb = 0.0;',
  '  for (int i = 0; i < 32; i++) { if (i >= uPushN) break; vec4 b = uPush[i]; vec2 dv = (vUv - b.xy) * vec2(uAspect, 1.0);',
  '    pb = max(pb, S(b.z, 0.0, length(dv * vec2(1.0, 0.85))) * b.w);', // 水珠（往下流的稍微拉長）
  '    float tp = uPushT[i]; if (tp > b.y) pb = max(pb, S(b.z * 0.3, 0.0, abs(dv.x)) * step(b.y, vUv.y) * S(tp, b.y, vUv.y) * b.w * 0.5); }', // 流過留下的水痕：上端淡
  '  o = vec4(c, max(m1.y * l0, m2.y * l1), pb, 1.0); }',
].join(NL);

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
  // a＝玻璃上照得到太陽的地方：雲影、樹影掃過去，灰塵散射的亮霧（光暈）和鬼影圓就暗一塊亮一塊，不是一團死的漸層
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
  '  float fp = step(mix(0.80, 0.55, smoothstep(0.55, 0.68, q.y)), rn(id + 30.0)) * mix(0.4, 1.0, rn(id + 40.0)) * smoothstep(1.1, 0.35, length(p / vec2(0.022, 0.032)) + 0.8 * (m.y - 0.5))',
  '    * (0.85 + 0.15 * sin(length(p * vec2(1.3, 0.8) + vec2(0.012, -0.02) + 0.014 * m.w) * 620.0)) * smoothstep(0.05, 0.7, m.z);',
  '  float film = smoothstep(0.40, 0.78, n.x) * (0.45 + 0.55 * n.y);', // 擦過沒擦乾淨的油膜：順著擦的方向一絲絲
  '  float dust = 0.0; for (int k = 0; k < 2 + int(uPart); k++) { vec2 g = q * (k == 0 ? 34.0 : 71.0) + float(k) * 13.0, c = floor(g); float sz = (k == 0 ? 0.10 : 0.16) * mix(0.35, 1.0, rn(c + 50.0));',
  '    dust = max(dust, step(0.80, rn(c)) * smoothstep(sz, 0.0, length(fract(g) - 0.5 - 0.7 * (vec2(rn(c + 10.0), rn(c + 20.0)) - 0.5))) * (0.3 + 0.7 * rn(c + 30.0))); }',
  '  o = vec4(clamp(0.5 * film + 0.9 * dust + 0.85 * fp, 0.0, 1.0), fbm(q * 4.0), fbm(q * 14.0 + 3.0), clamp((m.x - 0.5) * 2.1 + 0.5, 0.0, 1.0)); }',
].join(NL);

// 全解析度合成（一次）。uDrops 水滴場（uDropsOn 0＝這一幀沒有水，不取樣）、uDropStep 水滴場一格的 uv、uScene 場景、uBlur 1/4 模糊圖、uDirt 髒污貼圖、
// uRefract 折射強度（uv）、uHero／uAspect 同上、uCenterRefract 中央區折射保留多少、uK 整體強度（關 0／淡 0.5／標準 1）、uRain／uWet 同水滴場
// （雨停後的靜止水點暗邊加深：使用者 12/10 想改點 2，在亮石板路也看得出）。
// G2：uFog 起霧（邊緣，中央 0%）、uFogCol 霧色、uSun 太陽在畫面的位置（uv，通常在畫面上緣外）、uSunCol 光色、uFlare 光暈（太陽那側的亮霧）、
// uGhost 鬼影圓（使用者 12/09 ④，沿「太陽→畫面中心」排列，中央 0%）、uDirtK 髒污底亮（正午淡髒污，使用者 ②）、uLight 光圖（環境倒影＋光源附近的髒污，uSheen 還原亮度、0＝沒有這張圖）、uPane 乾玻璃（最外圈折射）、uBokeh 夜晚散景
// （水珠裡的亮處加亮，燈火變成一顆顆光點；中央 50%）。PLAN §5：中央角色區光暈亮霧與髒污 30%、鬼影與霧 0%。
// G3 擦痕（PLAN §6）：uWipe 擦痕圖（uWipeOn 0＝沒有，不取樣）。擦痕值高於一點點＝霧擦開（不規則邊取髒污貼圖 G，霧從擦痕邊緣長回）、沙剩 20%（uSand＝沙天邊緣的細沙，畫法同起霧、沙色）；
// 擦過的地方（擦痕值 > 0.3～0.6）水滴、水痕、折射都暫停；uDropLife（最後一筆後依雨量 2～5 秒 1→0，雨越大越快）依髒污貼圖 G 錯開＝新雨滴從不規則的邊一片片咬回來（R5：不再跟 14 秒的擦痕淡出走）
// R2：uMist 霧天整片起霧（主角那一圈 22%）；指痕邊（擦痕圖變化最陡的地方）一圈較濃的霧＋被推開的小水珠；擦過的濕玻璃留一層薄水痕（微反光）；沒擦過的濕玻璃微糊（haze），擦過的路徑比周圍清楚；
// 水滴場 B＝被推開的水珠，不受擦痕影響。
export const COMP_FS = [
  '#version 300 es',
  'precision highp float; in vec2 vUv; out vec4 o;',
  'uniform sampler2D uScene, uBlur, uDrops, uDirt, uWipe, uLight; uniform vec2 uDropStep, uHero, uSun; uniform vec3 uFogCol, uSunCol;',
  'uniform float uRefract, uAspect, uCenterRefract, uK, uRain, uWet, uDropsOn, uFog, uFlare, uGhost, uDirtK, uSheen, uPane, uBokeh, uWipeOn, uDropLife, uSand, uMist, uRidge, uHaze;',
  'float h21(vec2 p) { p = fract(p * vec2(123.34, 456.21)); p += dot(p, p + 45.32); return fract(p.x * p.y); }',
  'void main() {',
  '  vec4 dirt = texture(uDirt, vUv); float wv = 0.0, rim = 0.0, ws4 = 0.0; vec2 asp = vec2(uAspect, 1.0), q = vUv * asp, wg = vec2(0.0);',
  '  if (uWipeOn > 0.5) { wv = texture(uWipe, vUv).r; vec2 ws = 1.0 / vec2(textureSize(uWipe, 0));', // 指痕邊：擦痕圖一格內變化很陡的地方（wg＝往擦痕裡的方向）
  '    wg = vec2(texture(uWipe, vUv + vec2(ws.x, 0.0)).r, texture(uWipe, vUv + vec2(0.0, ws.y)).r) - wv; rim = smoothstep(0.08, 0.3, length(wg));',
  '    ws4 = 0.25 * (texture(uWipe, vUv + 4.0 * ws).r + texture(uWipe, vUv - 4.0 * ws).r + texture(uWipe, vUv + vec2(4.0, -4.0) * ws).r + texture(uWipe, vUv + vec2(-4.0, 4.0) * ws).r); }',
  '  float fogGone = smoothstep(0.02, 0.3, wv - 0.05 * dirt.g), dropGone = smoothstep(0.3, 0.6, wv) * smoothstep(dirt.g * 0.7, dirt.g * 0.7 + 0.3, uDropLife);',
  // R4／R5：濕玻璃微霧／薄水痕：空間上跟柔化過的擦痕值走（寬漸層，邊緣柔和）；時間上 uHaze（最後一筆後 1.2～3.8 秒 1→0）依雜訊 B 一塊塊咬回＝邊界不規則、4 秒內和周圍分不出來
  // （原本和水滴共用窄門檻、跟擦痕值 14 秒慢慢降＝暗底上一塊硬邊深色長條，6 秒還在）
  '  float hazeGone = smoothstep(0.1, 0.8, 0.5 * (wv + ws4)) * smoothstep(dirt.b * 0.7, dirt.b * 0.7 + 0.3, uHaze), rainy = uMist < 0.02 && uDropsOn > 0.5 ? 1.0 : 0.0;', // rainy：雨天濕玻璃（沒有整片霧）
  '  float bead = 0.0; if (rim > 0.0) { vec2 bp = mat2(0.8, -0.6, 0.6, 0.8) * q * 150.0, bi = floor(bp); float bs = h21(bi);', // 指痕邊的小水珠：斜的格子、位置與大小隨機（不排成一列）
  '    bead = rim * step(0.45, bs) * smoothstep(0.12 + 0.22 * h21(bi + 3.1), 0.04, length(fract(bp) - 0.5 - 0.3 * (vec2(h21(bi + 7.7), h21(bi + 1.3)) - 0.5))); }',
  '  vec2 hv = (vUv - uHero) * asp; float edge = smoothstep(0.13, 0.30, length(hv * vec2(1.0, 1.25)));', // 0＝主角那一圈、1＝外面
  '  float k = uK * mix(uCenterRefract, 1.0, edge), d = 0.0, dd = 0.0, ridge = 0.0, trail = 0.0; vec2 n = vec2(0.0);',
  '  if (uDropsOn > 0.5) { vec4 c0 = texture(uDrops, vUv), xa = texture(uDrops, vUv + vec2(uDropStep.x, 0.0)), xb = texture(uDrops, vUv - vec2(uDropStep.x, 0.0)),',
  '    ya = texture(uDrops, vUv + vec2(0.0, uDropStep.y)), yb = texture(uDrops, vUv - vec2(0.0, uDropStep.y)); float keep = 1.0 - dropGone;',
  '    d = max(c0.r * keep, c0.b); dd = d; trail = c0.g * keep; n = vec2(xa.r - xb.r, ya.r - yb.r) * keep + vec2(xa.b - xb.b, ya.b - yb.b);',
  // R4／R5：被推到擦痕兩側的積水（擦痕外圈）：兩層亂數格子裡的水珠，大小、位置、有沒有都隨機＝聚成大小不同的水珠、斷斷續續，不是等寬的線；
  // 擦痕下緣多又大、上緣少又小（重力：wg 朝上＝積水在擦痕下面）；每顆是小圓頂（折射＋暗邊＋點狀高光，沿用水滴那段）；uRidge＝最後一筆後 0.8～3.5 秒淡掉
  '    float rz = smoothstep(0.04, 0.3, ws4) * (1.0 - smoothstep(0.45, 0.85, wv)) * uRidge * max(uRain, uWet);',
  '    if (rz > 0.001) { float gv = smoothstep(-0.6, 0.6, normalize(wg + 1e-5).y);',
  '      for (int s = 0; s < 2; s++) { vec2 cp = q * (s == 0 ? 60.0 : 30.0) + float(s) * 17.0, ci = floor(cp); float r = mix(0.15, 0.45, h21(ci + 9.1)) * mix(0.4, 1.0, gv);',
  '        vec2 o = fract(cp) - 0.5 - (1.0 - 2.0 * r) * (vec2(h21(ci + 2.2), h21(ci + 6.6)) - 0.5); float in1 = step(mix(0.85, 0.4, gv), h21(ci + 5.3)) * smoothstep(r, 0.7 * r, length(o)) * rz;',
  '        ridge = max(ridge, in1); n -= o / r * in1 * 0.12; } d = max(d, ridge * 0.95); dd = max(dd, ridge * 0.7); } }',
  '  vec2 at = vUv + n * uRefract * k; vec3 col = texture(uScene, at).rgb;',
  // 乾玻璃的最外圈（12/22）：玻璃邊緣微彎，景往裡縮一點點、紅藍錯開不到 1 px
  '  vec2 e3 = min(vUv, 1.0 - vUv) * asp; if (uPane > 0.001 && min(e3.x, e3.y) < 0.05) { float bev = smoothstep(0.05, 0.0, min(e3.x, e3.y)) * uPane * uK * edge;',
  '    vec2 bo = (0.5 - vUv) * bev * bev * 0.014; col = vec3(texture(uScene, at + bo * 1.2).r, texture(uScene, at + bo).g, texture(uScene, at + bo * 0.8).b); }',
  '  if (wv > 0.01) { vec2 px = 1.0 / vec2(textureSize(uScene, 0)), a = vUv - 1.5 * px, b = vUv + 0.5 * px;', // 擦過的地方直接看到場景：4 個雙線性取樣＝4×4 平均，去掉原廠遮擋物網點（OccluderFade.glsl 4×4 Bayer）的格紋
  '    col = mix(col, 0.25 * (texture(uScene, a).rgb + texture(uScene, b).rgb + texture(uScene, vec2(a.x, b.y)).rgb + texture(uScene, vec2(b.x, a.y)).rgb), smoothstep(0.01, 0.2, wv) * min(1.0, uK * 2.0)); }',
  '  float film = uDropsOn * hazeGone * max(uRain, uWet) * uK;', // 擦過的濕玻璃：一層很淡的薄水痕
  '  col += vec3(0.85, 0.92, 1.0) * (0.006 + 0.014 * dirt.g) * film;',
  '  float haze = uDropsOn * max(uRain, uWet) * uK * (1.0 - hazeGone) * mix(0.5, 1.0, edge) * 0.7;', // 濕玻璃微霧：沒擦過的地方微糊，擦過的路徑比周圍清楚
  '  if (haze > 0.001) col = mix(col, texture(uBlur, vUv).rgb * 1.05 + 0.06, haze);',
  // 起霧：邊緣厚、中間沒有；不規則的邊（貼圖 G）；水痕經過的地方擦開（Heartfelt）
  '  if (uFog + uSand + uMist > 0.001) { vec2 e2 = min(vUv, 1.0 - vUv) * asp; float ed = min(e2.x, e2.y);',
  '    float fogW = mix(fogGone, hazeGone, rainy);', // R5：雨天濕玻璃自帶的邊緣霧跟微霧一起 4 秒內咬回；霧天、沙天、乾玻璃照寫字的 8～12 秒
  '    float fogM = (uFog * (1.0 - fogW) + uSand * (1.0 - 0.8 * fogGone)) * uK * smoothstep(0.20 + 0.06 * dirt.g, 0.0, ed) * (1.0 - smoothstep(0.0, 0.4, trail) * 0.85) * edge;',
  '    float mist = uMist * uK * mix(0.22, 1.0, edge) * (0.85 + 0.3 * dirt.g) * (1.0 - fogGone);', // 整片起霧（R2 ①）；擦痕邊一圈較濃（R2 ②）
  '    fogM = fogM + mist * (1.0 - fogM) + rim * (1.0 - fogW) * (uFog + uMist) * uK * 0.45 * (1.0 - rainy);',
  '    vec3 bl = texture(uBlur, vUv + n * uRefract * k).rgb, hc = mix(uFogCol, vec3(0.8, 0.68, 0.5) * (uFogCol.r + uFogCol.g + uFogCol.b) / 2.54, uSand / (uFog + uSand + uMist));',
  '    col = mix(col, mix(bl, hc, 0.38) + (dirt.g - 0.5) * 0.05, clamp(fogM, 0.0, 0.92)); }',
  // 指痕邊被推開的小水珠（霧或水上才有）：暗一點、透一點亮
  '  float wetGlass = clamp(uFog + uMist + uSand + max(uRain, uWet), 0.0, 1.0) * uK; col = mix(col, col * 0.6 + vec3(0.22), bead * wetGlass * 0.85 * (1.0 - rainy));',
  // 水滴：小透鏡（模糊、反向）＋暗邊＋亮點；夜裡亮處在水珠裡變成散景；雨停後的靜止水點暗邊加深（想改點 2）
  '  if (uDropsOn > 0.5) {',
  '    float still = uWet * (1.0 - smoothstep(0.0, 0.15, uRain));',
  '    float inDrop = smoothstep(0.15, 0.55, d) * uK;',
  '    vec3 lens = texture(uBlur, vUv - n * uRefract * 2.5 * k).rgb;',
  '    float hl = max(max(lens.r, max(lens.g, lens.b)) - 0.45, 0.0); lens += lens * hl * uBokeh * 5.0 * mix(0.5, 1.0, edge);',
  '    col = mix(col, lens * 1.04, inDrop * 0.6);',
  '    float rim = smoothstep(0.05, 0.3, dd) - smoothstep(0.3, 0.75, dd); col *= 1.0 - (0.18 + 0.32 * still) * rim * uK;', // RainEffect 的暗邊（雨後靜止水點加深：想改點 2；使用者 12/10 從 0.68 收回到 0.5）
  '    vec3 nn = normalize(vec3(-n * 6.0, 1.0)); float spec = pow(max(dot(nn, normalize(vec3(normalize(uSun - vUv), 1.2))), 0.0), 24.0);',
  '    col += mix(vec3(1.0), uSunCol, 0.6) * spec * inDrop * (0.35 + 0.25 * uFlare); }', // 亮點
  // 光暈：太陽那側的亮霧（隨距離衰減）＋髒污只在被照到時看得見（Chapman）＋鬼影圓（中央 0%）＋環境倒影（正午也有）
  '  vec3 add = vec3(0.0); vec2 sq = uSun * asp; float sd = length(q - sq), sunlit = 1.0;',
  // 乾玻璃的光（12/22，取代寫死的斜帶）：uLight＝DIRT_FS 第二種用法畫的 1/4 光圖：rgb＝環境倒影＋光源附近的指紋刮痕（uSheen 還原亮度）、a＝玻璃上照得到太陽的地方。
  // 濕玻璃沒有這張圖（uSheen 0，讓給水珠）：光暈照舊，太陽附近的灰塵直接算
  '  if (uSheen > 0.0) { vec4 L = texture(uLight, vUv); sunlit = L.a; add = L.rgb * uSheen * edge; }',
  '  else if (uFlare > 0.0) { float sf = max(0.0, 1.0 - sd * sd * 3.2); add = uSunCol * sf * sf * sf * (uFlare + uDirtK * 5.0) * dirt.r * 0.42; }',
  '  if (uFlare > 0.001) { add += uSunCol * exp(-sd * 2.2) * uFlare * 0.55 * sunlit;',
  '    vec2 ax = 0.5 * asp - sq; vec3 g = vec3(0.0);',
  '    float fs[5] = float[5](0.45, 0.8, 1.15, 1.45, 1.9); float rs[5] = float[5](0.035, 0.09, 0.025, 0.15, 0.06);',
  '    vec3 cs[5] = vec3[5](vec3(1.0, 0.75, 0.45), vec3(0.55, 0.85, 1.0), vec3(1.0, 0.55, 0.75), vec3(0.65, 1.0, 0.7), vec3(0.85, 0.7, 1.0));',
  '    for (int i = 0; i < 5; i++) { vec2 gv = q - (sq + ax * fs[i]); float r = rs[i], g2 = dot(gv, gv); if (g2 < r * r * 1.09) { float gd = sqrt(g2);', // 圓外（1.04 倍半徑以外兩項都是 0）不算
  '      g += cs[i] * (smoothstep(r, r * 0.7, gd) * 0.55 + smoothstep(r * 0.12, 0.0, abs(gd - r * 0.92)) * 0.6); } }',
  '    add += g * uGhost * 0.3 * edge * mix(0.3, 1.0, sunlit); }', // 使用者 12/10：預設鏡頭下晨昏鬼影圓要明顯（0.22→0.3）
  '  col += add * (1.0 - 0.5 * clamp(col, 0.0, 1.0)) * uK * mix(0.3, 1.0, edge);', // 亮的地面上反光本來就看不清楚：亮處加得少
  '  o = vec4(min(col, vec3(1.0)), 1.0); }',
].join(NL);
