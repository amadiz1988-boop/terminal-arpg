// G8L-211 河、湖、池塘、護城河的著色器（odin-fresh.mjs 用；頂點資料 odin-fresh-mesh.mjs）。貼圖、天空倒影、雨圈、參數陣列 U 都是海面那一份（odin-sea-glsl.mjs），這裡只有淡水自己的部分。說明都寫在字串外面，不會跟著上線。
// 依據：FRESHWATER-REF.md（四類各看 5～7 張真實照片）。靜水像不像真的，看的是岸邊的倒影：岸上的東西從正上方拍一張小圖（顏色＋多高），每格沿鏡頭看得到的方向掃一遍，做成一張很小的倒影表，水面一個點只查一次。
//   平的水面有個好性質：從眼睛看出去，同一個方向上的倒影都在同一個直立的平面裡，所以「往哪個方向、多陡」就決定映到什麼，不必把場景再畫一遍，也不必讀回畫面。
import { CORNERS, MINE } from './odin-fresh-mesh.mjs';
import { STACK, STACK_FS } from './odin-map-stacks.mjs';
import { DROP, HEAD, NL, TRAIL, WAKE } from './odin-sea-glsl.mjs';
import { FAR_GLSL, GUST } from './odin-sky.mjs';
export const BANK = Object.freeze({ w: 128, h: 40, steps: 32, high: 48, bend: 0.18, steep: 0.74 }); // 倒影表多大、一條視線最多走幾步、岸上最高記到幾格、表的上下怎麼分（矮的角度分得細）、看得多斜以上就不查（從上面看，倒影只剩百分之幾）
// 淡水自己的參數：0 (甲層第幾張, 乙層第幾張, 雨圈多明顯, 順流拉長的那一軸坡度打幾折)、1 甲乙兩層漂到哪 (甲 s, n, 乙 s, n)、2 甲乙兩層 1／幾格 (甲 s, n, 乙 s, n)、3 (平滑處多斜, 細碎處多斜, 交替多明顯, 岸邊幾格內變平)、
//   4 (水自己的顏色, 每格吃掉多少)、5 (倒影表朝哪 x, z, 0.5／左右張多開, 有沒有)、6 (坡度倍率, 深淺濃淡差多少, 平滑與細碎交替的大小 1／幾格 s, n)、7 (交替漂到哪 s, 倒影表的正中央現在在哪, 甲乙兩層一張圖鋪幾格取 log2)、
//   8 (水底光紋第幾張, 兩張之間, 一張圖鋪幾份, 多明顯)、9 (離岸每格看起來再深幾格, 最多深幾格, 正上方往下看映出幾成天光, 光紋那張圖鋪幾格取 log2)、10 (太陽把水照亮幾倍, 天光把水照亮幾倍, 室內幾支火把, 地圖邊要不要淡)、11 12 兩層花紋讀到的四個數 → 東、北的坡度（室內＝倒影表的橫向、朝前；河只用後兩個，甲層的方向在 vG）、13 (坡度的起點 東、北, 1／日月光的亮度, 圖外的水被太陽多照亮幾倍)
// 不用 flat 變數：iPhone 的瀏覽器遇到它，每畫一筆都要先跑一趟把三角形的點重排
// 頂點算好交給每個點的：vA (菲涅爾的份量, 天空倒影讀多糊, 正上方映幾成天光)、vF (離鏡頭幾格, 光紋讀多糊, 波紋朝哪邊亮 x, z)。往下看時視線的水平方向沒了，靜水改朝太陽那邊亮；河維持朝視線，不然流動的紋路會像鱗片
//   室內（ROOM）另一套短的：沒有天空照片、日月、雨，顏色照看到的亮度直接混（不開根號、不還原）；只算原本一半。vE (看過去的方向：橫、前，除以眼睛多高；多正對水面)、vF (菲涅爾的份量, 正上方映幾成, 空氣多清, 霧幾成)、vW (水邊兩個數, 看不到幾成水底, 波紋多斜)、vK (波紋把倒影推開幾倍, 岸邊倒影幾成, 光紋讀多糊, 波紋的明暗)
export const FRESH_N = 14, TORCHES = 8, BEYOND = 2.1, SUNNY = Object.freeze([1.3, 1, 0.75]); // 室內倒影表最多映幾支火把；地圖外接著畫的水比 body 亮幾倍（天光、日光照進水裡，照地平線的亮度算）；大太陽下特別亮的水（池塘、護城河，KINDS day）多亮的那一份什麼顏色（陽光比天邊的藍暖）
// 地圖邊（只有沉浸才有）：水鋪到地圖邊的那幾邊，最後幾格慢慢換成天空接著畫的那一片（odin-sky.mjs g8lOwn：同一個顏色、同一層霧、同一張風斑），看不出圖到這裡為止。換的那一帶在畫面上差不多一樣高（far：這裡一格的深淺只剩幾分之一），站在圖邊附近，腳前的清水不會被蓋掉；最多 15 格。uRim：水面到哪裡為止（x、z 最小，x、z 最大；水沒碰到的那幾邊放到很遠），全 0＝不換
const RIM = 'uniform vec4 uRim; float rim(vec2 p, float far) { vec2 o = min(p - uRim.xy, uRim.zw - p); return uRim.z > 0.0 ? 1.0 - smoothstep(0.0, clamp(0.1 * far, 4.0, 15.0), min(o.x, o.y) - 1.0) : 0.0; }';
const FIRE = f => `6.2 - 4.0 * ${f}`; // 室內的倒影表裡，火存一半亮（火比牆亮得多），水面讀出來乘這個數（f＝1－多正對水面）：照看到的亮度直接混，亮的東西會變淡，越往下看補越多。牆在表裡先除掉同一個數
const TILT = 'const mat2 TW = mat2(0.9063, 0.4226, -0.4226, 0.9063);'; // 乙層轉 25 度：兩層的紋路不會對齊
// 頂點怎麼拆：odin-fresh-mesh.mjs FRESH_STRIDE 那一行。at＝(x, 哪個角, 水底誰畫)
const IN = ['layout(location = 0) in vec2 aP; layout(location = 1) in vec2 aQ; layout(location = 2) in vec4 aF; layout(location = 5) in float aD;', `vec3 unpack() { float k = floor(aP.x / ${MINE}.0), c = floor(aP.x / ${CORNERS}.0) - ${MINE / CORNERS}.0 * k; return vec3(aP.x - ${CORNERS}.0 * c - ${MINE}.0 * k, c, k); }`];
const DUSK = '(1.0 - 0.6 * smoothstep(10.0, 44.0, D))'; // 室內水面越遠越暗（水面、水下的柱子同一條）
const GLOW = 'vAmb *= vAmb; vAmb = mix(vec3(dot(vAmb, vec3(0.3, 0.5, 0.2))), vAmb, 0.77); vec3 lit = uSunC.rgb * max(uSunD.y, 0.0); float sun = dot(lit, vec3(0.3, 0.5, 0.2)), amb = dot(vAmb, vec3(0.3, 0.5, 0.2)), dull = 1.0 - min(sun / (amb + 0.001), 1.0); vec3 glow = vAmb * (uF[10].y + 1.1 * dull) + lit * uF[10].x;'; // 水自己被天光、太陽照多亮（vAmb 進來是天空倒影小圖的平均色）
const VERTEX = [
  ...IN, TILT,
  'out vec4 vQ, vF, vC, vW; out vec3 vAmb;', '#if ROOM', 'out vec3 vE; out vec4 vK;', '#else', FAR_GLSL.replace(/ *\/\/.*/g, ''), RIM, 'out vec4 vP, vS; out vec3 vV, vA, vR, vN;', '#endif', '#if FLOW', 'out vec2 vG;', '#endif',
  'float gone(float l) { return smoothstep(0.2, 5.0, l); }', // 同海面：縮圖吃掉幾成的坡度變異
  'void main() {',
  '  vec2 p = vec2(unpack().x, aP.y), q = aQ * 0.0625; float shore = aF.w * 0.25, depth = aD + min(shore * uF[9].x, uF[9].y), flow = aF.z * 0.015625; gl_Position = uVP * vec4(p.x, -uLevel.x, p.y, 1.0);',
  '  vec3 E = vec3(uEye.x - p.x, uEye.y - uLevel.x, uEye.z - p.y); float D = length(E); vec3 V = E / D; float N = D * uPx.w;',
  // 河：甲層跟著河道座標往下游走，水幾乎不動的角落收掉；乙層照世界座標、順主流的方向走，慢的地方才不會只剩放大的花紋
  // 平滑的一段、細碎的一段交替（河：深潭與淺灘，跟著河道、固定在原地；湖：風斑，順著風走）
  '  vec3 g = textureLod(uGust, vec2(q.x * uF[6].z + uF[7].x, q.y * uF[6].w), 0.0).rgb; float pat = clamp((g.r - 0.5) * 3.2 + 0.5, 0.0, 1.0); pat = mix(0.5, pat * pat * (3.0 - 2.0 * pat), uF[3].z);',
  '  float rough = mix(uF[3].x, uF[3].y, pat) * mix(0.35, 1.0, smoothstep(0.0, uF[3].w, shore));',
  '  float px = log2(D * uEye.w) + 7.0, vy = -log2(max(V.y, 0.02)), lf = px + 0.5 * vy; vec2 B = vec2(1.0, 0.75); if (FLOW > 0) B *= vec2(smoothstep(0.08, 0.5, flow), mix(1.2, 0.8, smoothstep(0.2, 0.8, flow))); vec2 A = rough * B, L = vec2(gone(lf - uF[7].z), gone(lf - uF[7].w)); float sg = sqrt(0.5 * dot(A * A, L) + 0.00002);', // 兩層各多斜；看不清的細紋換成粗糙度
  // 河：甲層的坡度朝哪邊、多斜。vW.w：花紋多斜（河＝乙層的）
  '#if FLOW', '  vec2 f = aF.xy * (A.x * uF[6].x / max(length(aF.xy), 1.0)); vG = ROOM > 0 ? vec2(uF[5].y * f.x - uF[5].x * f.y, -uF[5].x * f.x - uF[5].y * f.y) : f; rough = A.y * uF[6].x;', '#endif',
  // cloud 水有多濁（乘好每格吃掉多少；岸上的頂點水深是負的，不擋會變成很大的數，內插到水邊整條變白）、clear 看不到幾成水底、push 波紋能把倒影推開幾成（越靠岸越少）
  '  float cloud = max(depth, 0.0) * uF[4].w * (1.61 - 0.21 * V.y), clear = 1.0 - 0.78 * max(exp(-cloud) * 1.06 - 0.06, 0.0), push = clamp(shore * 0.35 + 0.15, 0.0, 1.0), down = FLOW > 0 ? 0.0 : smoothstep(0.55, 0.85, V.y); vQ = vec4(q * uF[2].xy - uF[1].xy, ((FLOW > 0 ? p : q) * TW) * uF[2].zw - uF[1].zw);',
  '  float mood = 1.0 + uF[6].y * (2.0 * pat - 1.0); vec2 fres = vec2(0.98 * mix(1.0, mood, 0.5) / (1.0 + sg * (4.6 + 24.0 * sg)), uF[9].z * mood);',
  `  vAmb = textureLod(uSkyR, vec2(0.5), 7.0).rgb; ${GLOW} vC.rgb = uF[4].rgb * (1.0 + vec3(0.15, 0.05, -0.05) * (2.0 * g.b - 1.0) + uF[6].y * vec3(0.9, 0.7, 0.45) * (2.0 * g.b - 1.0)) * glow;`,
  // 水底光紋多明顯：日光佔幾成、水多深（水邊沒有）、一個像素蓋多大（太糊就看不出來；照畫面大小，俯視的長鏡頭才不會提早收掉）。光網也照亮水本身（深一點的地方看不到底，還是有陽光在水裡晃），光紋收掉時跟著慢慢收，不會有一圈界線
  '  vC.a = uF[8].w * (ROOM > 0 ? 0.22 + 0.78 * exp(-cloud) : sun / (sun + amb + 0.001)) * clamp(depth * 3.0, 0.0, 1.0) * (1.0 - smoothstep(2.2, 3.6, lf - uF[9].w)); if (NET > 0) vC.rgb *= 1.0 + 0.35 * min(vC.a * 4.0, 1.0);',
  '  float mist = clamp((D - uTk.w) * uTl.w, 0.0, 1.0), clean = exp(-D * (1.0 - V.y) * uAir.a) * (1.0 - uSunD.w * mist * mist * (3.0 - 2.0 * mist)); { vec2 e = min(p, 1.0 / uRect.zw - p); clean *= 1.0 - uF[10].w * (1.0 - smoothstep(6.0, 34.0, min(e.x, e.y))); }', // 地圖邊：同一條寬度的地（odin-gfx-glsl.mjs EDGE_FADE），水和岸才會一起淡
  '#if ROOM',
  `  float g1 = 12.0 - 9.0 * V.y; vE = vec3(vec2(dot(E.xz, vec2(uF[5].y, -uF[5].x)), -dot(E.xz, uF[5].xy)) / max(E.y, 0.05), V.y); vF = vec4(fres * clean, clean, 0.0) * uFx.y; vW = vec4(aD * g1, 0.7 * g1, clear, rough);`,
  `  vK = vec4(2.0 * push, uF[5].w * clamp(${BANK.steep} * DROP - DROP * V.y, 0.0, 1.0), lf - uF[9].w, 0.5 * SWELL * (1.0 - down) * V.y); vC.rgb = sqrt(vC.rgb); vAmb = sqrt(vAmb) * ${DUSK};`, // 洞裡的光照不遠：大片的湖，遠處映的是黑的，不收會變成一塊灰白板
  '#else',
  '  vP = vec4(p, clear, push); vV = V; vF = vec4(N, lf - uF[9].w, SWELL * mix(V.xz, -0.8 * uSunD.xz / max(length(uSunD.xz), 0.1), down)); vA = vec3(fres.x, max(clamp(42.0 * sg - 0.2, 0.0, 4.2), 5.0 * smoothstep(0.55, 0.74, V.y)), fres.y);', // vA 第二個：天空倒影讀多糊。從上面看只要天光，不要一塊一塊的雲
  `  float k = rim(p, D / V.y); vR = uAir.rgb * (1.0 - clean); vN = vec3(p * ${GUST.k} + uFarDrift, 0.0); if (k > 0.0) { vec3 own = uF[4].rgb * (${BEYOND} + uF[13].w * vec3(${SUNNY.map(v => v.toFixed(2)).join(', ')})), far = g8lFar(g8lOwn(own, V.y, 1.0), p, gl_Position.w), lit = g8lFar(g8lOwn(own, V.y, 1.5), p, gl_Position.w); vN.z = k * 2.0 * (lit.g / max(far.g, 0.001) - 1.0); vR = mix(vR, far, k); }`,
  '  vR *= uFx.y; vW = vec4(clean * (1.0 - k) * uFx.y, 4.8 * k * (1.0 - k), aD, rough);', // vR：蓋在水上面的那一層（霧、地圖邊）；vN：風斑讀哪裡、那裡亮一倍的話這一點亮幾成（不在地圖邊＝0，不讀）；vW.x：水自己剩幾成；vW.y：地圖邊那一帶照著波紋亮暗多少（水化進遠處的顏色，波紋還在；到圖邊剛好沒有，只剩和圖外同一張的風斑）
  // 日月波光：每個點只剩一個高斯（同海面，散得開一點；越往腳下看收得越淡：靜水近處太平滑，太陽會映成一塊死白）
  '  vec3 hv = uSunD.xyz + V; float hh = dot(hv, hv), fh = 1.0 - sqrt(hh) * 0.5, q5 = fh * fh, hy = max(hv.y * hv.y, 1e-4), ls = 2.0 * sg * sg + uFx.w + 0.0030;',
  '  vS = vec4(hv.xz / max(hv.y, 0.02), 0.85 * dot(uSunC.rgb, vec3(0.3, 0.5, 0.2)) * uSunC.w * ((0.02 + 0.98 * q5 * q5 * fh) * hh * hh / (12.566 * ls * (max(V.y, 0.0) + 0.5 * sg + 0.03) * hy * hy) * smoothstep(-0.02, 0.05, uSunD.y) * (1.0 - smoothstep(0.25, 0.65, V.y))), 1.0 / ls);',
  '#endif', '}'];
const SLOPE = ['#if FLOW', '  vec4 w = vec4(texture(uWave, vec3(vQ.xy, uF[0].x)).ra, texture(uWave, vec3(vQ.zw, uF[0].y)).ra); float across = ROOM > 0 ? 0.5 - w.y : w.y - 0.5; vec2 s = vG * (uF[0].w * w.x - 0.5 * uF[0].w) + vec2(-vG.y, vG.x) * across + vW.w * (vec2(dot(w.zw, uF[11].zw), dot(w.zw, uF[12].zw)) + uF[13].xy);',
  '#else', '  vec4 w = vec4(texture(uWave, vec3(vQ.xy, uF[0].x)).ra, texture(uWave, vec3(vQ.zw, uF[0].y)).ra); vec2 s = vW.w * (vec2(dot(w, uF[11]), dot(w, uF[12])) + uF[13].xy);', '#endif'];
const FRAGMENT = [
  'in vec4 vQ, vF, vC, vW; in vec3 vAmb; out vec4 color;', '#if FLOW', 'in vec2 vG;', '#endif', '#if ROOM', 'in vec3 vE; in vec4 vK;',
  'void main() {',
  ...SLOPE,
  '  float d = dot(s, vE.xy), tip = vE.z * d, f = 1.0 - max(vE.z - tip, 0.03), f2 = f * f, edge = clamp(vW.x + vW.y * s.x, 0.0, 1.0), F = (vF.y + f2 * f2 * vF.x) * edge, Tm = 1.0 - edge * vW.z; vec3 refl = vAmb * (0.55 + 0.68 * f2);',
  `  if (vK.y > 0.0) { float front = max(vE.y + vK.x * s.y, 0.02), high = max(1.0 - vK.x * d, 0.05); vec4 k = textureLod(uBank, vec2(uF[7].y + uF[5].z * (vE.x + vK.x * s.x) / front, high / (high + ${BANK.bend} * front)), 0.0) * vK.y; refl = refl * (1.0 - k.a) + k.rgb * (${FIRE('f')}); }`, // 算法同下面室外那一段：上下同除以眼睛的高度，照著距離直接內插就是準的
  '  float net = 0.7 + 0.57 * clamp(0.5263 + 1.7544 * (FLOW > 0 ? 0.5 * SWELL * tip : vK.w * d), 0.0, 1.0); if (vC.a > 0.01) { vec2 c = textureLod(uCau, vec3(vQ.xy * uF[8].z + s * 0.35, uF[8].x), vK.z).ra; float n = 1.0 - vC.a * (0.48 - min(mix(c.x, c.y, uF[8].y), 0.66)); Tm *= n; net *= n; }',
  '  float body = vF.z - F; color = vec4(vC.rgb * (body * (1.0 - Tm) * net) + refl * F + uAir.rgb * (uFx.y - vF.z), uFx.y - body * Tm);', '}', '#else', 'in vec4 vP, vS; in vec3 vV, vA, vR, vN; uniform vec4 uRim;',
  // 雨圈只一層，圈大小不一（雨滴強的大、弱的小）：原本兩層疊起來，光這兩層就佔 0.17～0.43 G，比原廠整片水還貴
  '#if RAIN', ...DROP,
  'vec2 ringOf(vec2 g, float P) { vec4 d = dropAt(floor(g), P); vec2 v = g - d.xy; float r = length(v) + 1e-4; return v * ((textureLod(uDrop, vec2(min(r * (4.6 - 1.4 * d.w / uRain.y), 1.0) * 0.984 + 0.008, (64.5 + 31.0 * d.z / P) / 96.0), 0.0).r - 0.502) * 2.0 / r * step(d.w, uRain.y) * (0.6 + 0.6 * d.w / uRain.y)); }', '#endif',
  WAKE,
  'void main() {',
  ...SLOPE, '  vec3 V = vV;', // V 不必每點重算：一片只有 2 格寬
  '#if RAIN',
  '  float D = vF.x, crest = 0.0; if (D < 34.0) { vec2 k = ringOf(vP.xy * 1.15, 0.8) * ((1.0 - smoothstep(20.0, 34.0, D)) * min(0.45 + 0.55 * uFx.x, 1.0)); s += k * uF[0].z; crest = dot(k, V.xz) * inversesqrt(max(dot(V.xz, V.xz), 1e-8)); }',
  '#endif',
  // 菲涅爾、反射方向：同海面，坡度都很小，省掉單位化。(t2 × s ＋ V.xz) 是反射方向的反方向
  '  float tip = dot(s, V.xz), face = max(V.y - tip, 0.03), f1 = 1.0 - face, f2 = f1 * f1, F = vA.z + f2 * f2 * vA.x, t2 = 2.0 * face, up = max(t2 - V.y, 1e-3);',
  '  vec3 refl = textureLod(uSkyR, 0.5 - (t2 * s + V.xz) * (0.4762 / (1.0 + up)), vA.y).rgb; refl *= refl;',
  // 岸邊倒影：反射線往鏡頭左右偏多少、往上多陡 → 查表（表就是一張朝前方的平面照片，所以兩次除法就好）。表裡存的是開根號、乘過份量的顏色。越靠岸，波紋能把倒影推開的距離越短。
  `  if (V.y < ${BANK.steep}) { vec2 q = V.xz + vP.w * t2 * s; float h = V.y + vP.w * (up - V.y), f = max(-dot(q, uF[5].xy), 0.05); vec4 k = textureLod(uBank, vec2(uF[7].y + uF[5].z * dot(q, vec2(uF[5].y, -uF[5].x)) / f, h / (h + ${BANK.bend} * f)), 0.0) * (uF[5].w * min(${BANK.steep} * DROP - DROP * V.y, 1.0)); refl = refl * (1.0 - k.a) + k.rgb * k.rgb; }`,
  // 看得多深：水邊照真的水深（vW.z）慢慢變薄，不會像刀切（從上面看收得更慢：原廠的岸是一階一階的）；泡在水裡的底比乾的暗兩成；深到看不見底的地方真的一點都不透（底下那幾片地面不畫了）
  '  float edge = clamp((vW.z + 0.7 * s.x) * (3.0 + 9.0 * f1), 0.0, 1.0), Tm = 1.0 - edge * vP.z; F *= edge;',
  '  float net = 1.0;', '#if NET', '  if (vC.a > 0.01) { vec2 c = textureLod(uCau, vec3(vQ.xy * uF[8].z + s * 0.35, uF[8].x), vF.y).ra; net = 1.0 - vC.a * (0.48 - 1.00 * min(mix(c.x, c.y, uF[8].y), 0.66)); Tm *= net; net *= net; }', '#endif',
  ' vec3 lin = mix(vC.rgb * ((1.0 - Tm) * net * (0.5 + 1.1 * clamp(0.4545 + 0.9091 * (FLOW > 0 ? SWELL * tip : dot(s, vF.zw)), 0.0, 1.0))), refl, F); float al = 1.0 - (1.0 - F) * Tm;',
  '#if RAIN', '  lin += vAmb * (0.6 * max(crest - 0.03, 0.0));',
  '#else', '  { vec2 g = vS.xy + s; float e = exp(-dot(g, g) * vS.w) * vS.z * edge; e /= 1.0 + e; lin += uSunC.rgb * (e * uF[13].z); al = clamp(al + e, 0.0, 1.0); }', '#endif',
  // 主角走過的水（同海面那一條）：腿兩側各一道小浪往外散，看得到的是浪面的明暗；腳跟後面一小團碎泡，淡水的泡沫散得快，半秒就沒（幾秒：推測，海水的一半以下）
  `  if (dot(vP.xy - uGlow.xy, vP.xy - uGlow.xy) < uGlow.z) { vec2 n; vec4 trod = wake(vP.xy, V.xz, n); float age = trod.y; if (age < ${TRAIL.life.toFixed(2)}) { float r = sqrt(trod.x), left = 1.0 - age * ${(1 / TRAIL.life).toFixed(4)}, start = min(0.3 + age * 9.0 + trod.z, 1.0) * trod.w; vec3 g1 = textureLod(uGust, vP.xy * 0.21, 1.0).rgb - 0.5, g2 = textureLod(uGust, vP.xy * 0.83 + 0.3, 1.5).rgb - 0.5; float rag = g1.r * 1.3 + g2.r * 0.9;`,
  `    float y = (r - 0.14 - ${TRAIL.arm.toFixed(2)} * age + rag * (0.06 + 0.55 * age)) * (6.5 - 2.0 * age), arm = exp(-y * y) * left * left * start * edge * (0.75 + 1.1 * g2.b), face = y * arm * dot(n, V.xz) / max(r, 0.001), foam = smoothstep(0.1, 0.9 + age, 1.0 - r / (0.16 + 0.40 * age) + rag * (0.9 + 1.4 * age)) * start * (1.0 - smoothstep(0.0, 0.5, age)) * smoothstep(-0.25, 0.45, g2.g + g1.g) * edge * 0.75;`,
  '    lin *= max(1.0 + 1.5 * face, 0.4); lin += vAmb * (0.34 * max(face, 0.0)); lin = mix(lin, vec3(0.80, 0.84, 0.85) * (vAmb * 1.25 + uSunC.rgb * max(uSunD.y, 0.0) * 0.75), foam); al = mix(al, 1.0, foam); } }',
  `  vec3 over = uAir.rgb * (uFx.y - vW.x); if (uRim.z > 0.0) { float lap = 1.0 + vW.y * tip; vec2 gx = dFdx(vN.xy), gy = dFdy(vN.xy); if (vN.z > 0.0) { vec3 w = textureGrad(uGust, vN.xy, gx, gy).rgb; lap += vN.z * ${GUST.lap}; } over = vR * lap; }`, // 蓋在水上面的那一層。沒有接到圖外（一般俯視）就和以前一樣，一條都不多算
  '  color = vec4(sqrt(min(lin, al) * al) * vW.x + over, al * vW.x + uFx.y - vW.x);',
  '}', '#endif'];
export const freshCode = (look, rain) => { const top = [...HEAD, `#define ROOM ${Number(look.room ?? false)}`, `uniform vec4 uF[${FRESH_N}]; uniform sampler2D uBank; uniform sampler2DArray uCau;`, `#define RAIN ${rain}`, `#define NET ${Number(look.net > 0 && !rain)}`, `#define FLOW ${Number(look.flow)}`, `#define SWELL ${look.swell.toFixed(1)}`, `#define DROP ${look.room ? '3.0' : '8.0'}`]; return [[...top, ...VERTEX].join(NL), [...top, ...FRAGMENT].join(NL)]; };

// 水底：四個角都在水下的那幾片由這一支畫，原廠地面就不送（原廠地面一個點 280 條上下，這支 30 條）。顏色＝原廠那張地面拼圖×光＋疊光。光從兩張「從正上方拍的地面」來：一張照常拍、一張把日光關掉只剩原廠光照圖加上去的色光（疊光），兩張相減÷拼圖＝光 → 時段、天氣、陰影、新舊光影都自動對上；紋路跟著水面的波晃（折射）
// glowCode：畫那張光的小圖。和照片同一個鏡頭、同一個大小，兩邊讀到的是拼圖的同一個點，除出來剛好是光
// uK：0 (拼圖幾欄, 幾列, 1／幾欄, 1／幾列)、1 (照片的左下角 x, z, 1／照片幾格, 折射推多遠)、2 (貼圖每格最多差多少, -, -, -)
const BED = [`uniform vec4 uF[${FRESH_N}], uK[3]; uniform mat4 uAt; uniform sampler2D uBed, uBedLit, uPhoto, uPlus;`], BED_V = [...IN, 'layout(location = 3) in vec2 aT; layout(location = 4) in vec4 aJ;'];
const PLACE = '  vec3 at = unpack(); vec2 p = vec2(at.x, aP.y); gl_Position = at.z < 0.5 || at.z > 2.5 ? vec4(2.0, 2.0, 2.0, 1.0) : uAt * vec4(p.x + (mod(at.y, 2.0) - 0.5) * 0.008, aD - uLevel.x, p.y + (step(1.5, at.y) - 0.5) * 0.008, 1.0); vT = aT;'; // 原廠照舊畫的、看不到底的：推到畫面外。每片往外多 0.004 格：和原廠畫的那一片疊到，不會漏一條線
export const bedCode = () => [[...HEAD, ...BED, ...BED_V, 'out vec2 vT, vW; out vec3 vO; out vec4 vJ, vL, vB;',
  'void main() {', PLACE,
  '  vec2 c = floor(aT * uK[0].xy); vB = vec4(c + 0.006, c + 0.994) * uK[0].zwzw; vW = aQ * 0.0625 * uF[2].xy - uF[1].xy;', // 晃動不能讀到拼圖裡隔壁那一張
  // 水面斜一點，看到的水底就偏一點：斜度（順流、橫向）→ 東、北 → 貼圖座標。越深偏越多；旁邊接著原廠地面的角不偏
  '  vec2 f = aF.xy / max(length(aF.xy), 1.0); vec4 J = aJ * uK[2].x; float k = -uK[1].w * min(aD, 3.0) * step(1.5, at.z) * mix(uF[3].x, uF[3].y, 0.6) * uF[6].x; vJ = k * vec4((J.x * f.x + J.y * f.y) * uF[0].w, (J.z * f.x + J.w * f.y) * uF[0].w, J.y * f.x - J.x * f.y, J.w * f.x - J.z * f.y);',
  '  vec2 q = (p - uK[1].xy) * uK[1].z; bool near = max(abs(q.x - 0.5), abs(q.y - 0.5)) < 0.49; vec4 l = near ? textureLod(uBedLit, q, 0.5) : vec4(0.0); l += textureLod(uBedLit, vec2(0.5), 7.0) * 0.02; vO = near ? textureLod(uPlus, q, 0.0).rgb : textureLod(uPlus, vec2(0.5), 7.0).rgb; float z = clamp((0.5 * (gl_Position.z + gl_Position.w) - uTk.w) * uTl.w, 0.0, 1.0); vL = vec4(l.rgb * 2.0 / max(l.a, 1e-4), uSunD.w * z * z * (3.0 - 2.0 * z));', // 照片外面的用平均；霧同地面
  '}'].join(NL), [...HEAD, ...BED, 'in vec2 vT, vW; in vec3 vO; in vec4 vJ, vL, vB; out vec4 color;',
  'void main() { vec2 w = texture(uWave, vec3(vW, uF[0].x)).ra - 0.5; color = vec4(mix(texture(uBed, clamp(vT + w.x * vJ.xy + w.y * vJ.zw, vB.xy, vB.zw)).rgb * vL.rgb + vO, uAir.rgb, vL.a), 1.0); }'].join(NL)];
export const glowCode = () => [[...HEAD, ...BED, ...BED_V, 'out vec2 vT;', 'void main() {', PLACE, '}'].join(NL), [...HEAD, ...BED, 'in vec2 vT; out vec4 color;', 'void main() { ivec2 q = ivec2(gl_FragCoord.xy); color = vec4(clamp((texelFetch(uPhoto, q, 0).rgb - texelFetch(uPlus, q, 0).rgb) * 0.5 / max(texture(uBed, vT).rgb, 0.04), 0.0, 1.0), 1.0); }'].join(NL)];

// 岸上有什麼：地面與模型從正上方畫一張（顏色、深度），這一支把深度換成「比水面高幾格」放進透明度。四點合一：高度取最高的（薄牆不會被平均掉），顏色照高度加權
const FULL_VS = ['#version 300 es', 'layout(location = 0) in vec2 aPos; out vec2 vUv;', 'void main() { vUv = aPos * 0.5 + 0.5; gl_Position = vec4(aPos, 0.0, 1.0); }'].join(NL);
export const landCode = () => [FULL_VS, ['#version 300 es', 'precision highp float; precision highp sampler2D;', 'uniform sampler2D uShot, uShotZ; uniform vec4 uL; out vec4 color;', // uL：深度 → 往上幾格的倍率與起點、水面高、1／最高
  'void main() {', '  ivec2 p = ivec2(gl_FragCoord.xy) * 2; vec4 sum = vec4(0.0); float top = 0.0;',
  '  for (int i = 0; i < 4; i++) { ivec2 q = p + ivec2(i & 1, i >> 1); float h = max(texelFetch(uShotZ, q, 0).r * uL.x + uL.y - uL.z, 0.0); vec3 c = texelFetch(uShot, q, 0).rgb; sum += vec4(c * c, 1.0) * (0.05 + h); top = max(top, h); }',
  '  color = vec4(sqrt(sum.rgb / sum.a), min(top * uL.w, 1.0));', '}'].join(NL)];
// 倒影表：像朝正前方拍的一張照片，左右＝偏多少、上下＝多高（t），t 用 t／(t＋bend) 壓過，矮的角度分得細。從水面上那一點沿反射線往外走，走到比視線高的岸就是映出來的東西；步子越走越大，照步子大小讀糊一點的
export const bankCode = (room = false) => [FULL_VS, ['#version 300 es', 'precision highp float;', ...(room ? [`uniform vec4 uFire[${TORCHES}];`] : []), 'uniform sampler2D uLand; uniform vec4 uB[4]; in vec2 vUv; out vec4 color;', // uB：0 (眼睛 x, z, 比水面高幾格, 左右張多開)、1 (前方 x, z, 1／圖寬, 1／圖深)、2 (照明 rgb, 岸邊倒影幾成)、3 (空氣的顏色 rgb, 1／起霧到看不見幾格)
  '#define onLand(t) (textureLod(uLand, (uB[0].xy + d * (t)) * uB[1].zw, 0.0).a > 0.004)', 'void main() {',
  `  float side = (vUv.x * 2.0 - 1.0) * uB[0].w, n = inversesqrt(1.0 + side * side), T = ${BANK.bend} * n * vUv.y / (1.0 - vUv.y); vec2 d = n * (uB[1].xy + vec2(-uB[1].y, uB[1].x) * side); vec4 sum = vec4(0.0); float s = 0.4, O = uB[0].z / T;`,
  // O：從眼睛走幾格到那一點。落在岸上時（人站在岸上，低頭那幾列還沒到水邊）改從這個方向上第一個有水的地方開始：不然遠處的波紋一斜，就映出人和水之間的這一段地，變成一條條黑線
  '  if (onLand(O)) for (float t = 0.5; t < 90.0; t *= 1.25) if (!onLand(t)) { O = max(O, t); break; }', '  vec2 p = uB[0].xy + d * O;',
  // 室內的火把（x, z, 比水面高幾格, 多亮）：平的水面映出來就在鏡頭看過去的一個點上。挑這一格最亮的那支，走到它之前沒被牆擋住才算
  ...(room ? [`  float hot = 0.0, reach = 0.0, open = 1.0; for (int i = 0; i < ${TORCHES}; i++) { vec4 l = uFire[i]; vec2 r = l.xy - uB[0].xy; float a = dot(r, uB[1].xy); if (l.w <= 0.0 || a < 0.5) continue; float L = length(r), x = (side - dot(r, vec2(-uB[1].y, uB[1].x)) / a) * a * n / max(0.32, 0.01 * L), y = (T - (l.z + uB[0].z) / L) * L / max(0.45, L * (T + ${BANK.bend}) * (T + ${BANK.bend}) * ${(1 / (BANK.bend * BANK.h)).toFixed(3)}), w = l.w * exp(-x * x - y * y); if (w > hot) { hot = w; reach = L - O; } }`] : []),
  `  for (int i = 0; i < ${BANK.steps}; i++) { if (sum.a > 0.97 || T * s > ${BANK.high}.0) break;`, // 打到岸、或已經比什麼都高就停
  `    vec4 h = textureLod(uLand, (p + d * s) * uB[1].zw, max(log2(s * 0.12), 0.0)); float k = clamp((h.a * ${BANK.high}.0 - T * s) / (0.35 + 0.12 * s) + 0.5, 0.0, 1.0) * smoothstep(0.004, 0.012, h.a) * (1.0 - sum.a), far = clamp((s + O) * uB[3].w, 0.0, 1.0);${room ? ' k *= 1.0 - far * far; far = 0.0;' : ''} vec3 c = h.rgb * h.rgb * uB[2].rgb;`,
  '    sum += vec4(mix(c, uB[3].rgb * uB[3].rgb, far * far), 1.0) * k;' + (room ? ' if (s < reach) open = 1.0 - sum.a;' : '') + ' s *= 1.2;',
  '  }',
  room ? `  color = vec4(sqrt(sum.rgb * sum.a) * 1.15 / (${FIRE('(1.0 - T * inversesqrt(1.0 + T * T))')}) + vec3(0.95, 0.52, 0.16) * sqrt(hot * open), sum.a) * uB[2].a;` : '  color = vec4(sqrt(sum.rgb * uB[2].a), sum.a * uB[2].a);', '}'].join(NL)];
// 室內的「天空」：四周大概多亮、什麼顏色＝水底那張光（日光）照在中灰的石頭上＋原廠疊上去的色光，附近 128 格的平均。整張同一個顏色
export const roomCode = () => [FULL_VS, ['#version 300 es', 'precision highp float;', 'uniform sampler2D uBedLit, uPlus; out vec4 color;', 'void main() { vec4 l = textureLod(uBedLit, vec2(0.5), 7.0); color = vec4(max(0.9 * l.rgb / max(l.a, 1e-3) + textureLod(uPlus, vec2(0.5), 7.0).rgb, vec3(0.24, 0.30, 0.34)), 1.0); }'].join(NL)];

// 泡在水裡的橋墩、樹幹、岸壁（頂點 odin-fresh-sunk.mjs）：水面畫完再補一筆，畫在柱子原本的位置（透過清水本來就會露出來的那一份剛好疊在一起，不會變兩個影子），深度換成「看得到它的那一點水面」→ 前面有東西擋著就自動擋住、水線那一圈和水上的柱子接得上。
// 顏色＝模型自己的貼圖 × 水底那張光；離水面越深越淡、越偏水色，算法和水面看水底同一條（Tm）；邊緣與紋路跟著水波晃（同 bedCode）。背對鏡頭的面不畫，不然前後兩面會疊兩次
// 燈光圖、天空倒影小圖改放第 5、6 格（海面的大理石紋與撞牆水花，淡水用不到）：第 18～27 格在這一支裡是房子貼圖疊，同一支著色器不能把兩種貼圖指到同一格
export const LAMP = 5, legsCode = () => [[...HEAD, `uniform vec4 uF[${FRESH_N}], uK[3], uWob; uniform sampler2D uLamp; uniform highp sampler2D uG8lTable; layout(location = 0) in vec3 aP; layout(location = 1) in vec2 aT; layout(location = 2) in vec4 aN; layout(location = 3) in float aB; out vec2 vT, vG8lTex, vW; out vec3 vL, vF, vD, vA, vH; ${RIM}`, // uWob：(邊緣晃幾格, 兩個相位, 地面拼圖在不在)
  // vD：在水下幾格、離河床幾格、這個角度每格吃掉多少；vA：看得到幾成、融進水色幾成、紋路晃幾個像素（斜著看的那一面晃小一點，不然石頭會拉成木紋）；vF：那裡的水看起來什麼顏色（水自己的＋映出來的天光）；vH：水把東西染成什麼顏色
  'void main() {', '  float d = max(aP.y + uLevel.x, 0.0), h = max(uEye.y - uLevel.x, 0.05); vec3 P = aP; P.xz += min(d, 1.5) * uWob.x * vec2(sin(P.z * 1.9 + uWob.y) + sin(P.x * 1.1 + P.y * 2.7 + uWob.z), sin(P.x * 1.7 - uWob.z) + sin(P.z * 1.3 - P.y * 3.1 + uWob.y));',
  '  vec2 q = mix(uEye.xz, P.xz, h / (h + d)); vec4 at = uVP * vec4(P, 1.0), top = uVP * vec4(q.x, -uLevel.x - 0.012, q.y, 1.0); gl_Position = vec4(at.xy, top.z / max(top.w, 0.01) * at.w, at.w); vT = aT; vG8lTex = aB > 0.5 ? texelFetch(uG8lTable, ivec2(int(aB) - 1, 0), 0).rg * 255.0 : vec2(0.0); vW = q * uF[2].xy - uF[1].xy;',
  '  vec3 V = vec3(uEye.x - q.x, h, uEye.z - q.y); float D = length(V); V /= D; float f1 = 1.0 - V.y, f4 = f1 * f1 * f1 * f1, mist = clamp((D - uTk.w) * uTl.w, 0.0, 1.0), clean = exp(-D * f1 * uAir.a) * (1.0 - uSunD.w * mist * mist * (3.0 - 2.0 * mist)) * uFx.y; vD = vec3(d, aN.w * 7.94, uF[4].w * (1.61 - 0.21 * V.y));',
  '  vec3 N = vec3(aN.x, -aN.y, aN.z); clean *= aB > 0.5 ? smoothstep(0.0, 0.1, dot(N, V)) : 1.0; vA = vec3(0.92 * (1.0 - 0.8 * f4 * f1) * (aB < 0.5 ? uWob.w : step(0.5, vG8lTex.x)), 0.85 * (1.0 - f1 * f1 * f1) * step(0.5, aB), uK[1].w * min(d, 3.0) * mix(uF[3].x, uF[3].y, 0.6) * uF[6].x / (D * uEye.w) * (aB > 0.5 ? clamp(dot(N, V) * 1.5 - 0.1, 0.1, 1.0) : 1.0)); vA.xy *= clean * (1.0 - rim(q, D / V.y));',
  // 光：這一帶的平均多一點、腳下那一點少一點（橋的影子裡，柱子自己沒有那麼暗）；朝太陽的那一面亮一點
  '  vec2 g = (aP.xz - uK[1].xy) * uK[1].z; vec4 m = textureLod(uLamp, vec2(0.5), 7.0), l = max(abs(g.x - 0.5), abs(g.y - 0.5)) < 0.49 ? textureLod(uLamp, g, 1.5) : m; vL = mix(m.rgb / max(m.a, 1e-4), l.rgb / max(l.a, 1e-4), step(1e-3, l.a) * 0.4); vL = mix(vL, vec3(dot(vL, vec3(0.3, 0.5, 0.2))), 0.5) * 2.6 * (0.85 + 0.2 * dot(N, uSunD.xyz)); vL = max(vL, vec3(uF[10].z)); vH = sqrt(uF[4].rgb / max(uF[4].r, max(uF[4].g, uF[4].b)));',
  `  vec3 vAmb = textureLod(uSkyR, vec2(0.5), 7.0).rgb; ${GLOW} vec3 own = uF[4].rgb * glow; float sky = uF[9].z + 0.7 * f4; vF = uF[10].z > 0.0 ? mix(sqrt(own), sqrt(vAmb) * ((0.55 + 0.68 * f1 * f1) * ${DUSK}), sky) : sqrt(mix(own, vAmb, sky));`, // 室內（燈光最少多亮那一格有值）照室內水面自己的算法混，不然火口湖裡的石頭比旁邊的水亮一截，像一塊塊浮著的圓板
  '}'].join(NL), [...HEAD, `uniform vec4 uF[${FRESH_N}]; uniform sampler2D uDiffuse; ${STACK_FS} in vec2 vT, vW; in vec3 vL, vF, vD, vA, vH; out vec4 color;`,
  'void main() {', '  vec2 w = texture(uWave, vec3(vW, uF[0].x)).ra - 0.5; vec4 t = g8lTexture(vT + dFdx(vT) * (w.x * vA.z) + dFdy(vT) * (w.y * vA.z)); float T = max(exp(-vD.x * vD.z) * 1.06 - 0.06, 0.0), B = vD.x + max(vD.y, 0.0);',
  '  float a = vA.x * T * smoothstep(0.0, 0.5, vD.y) * t.a * clamp(1.0 + 3.0 * (w.x + w.y), 0.5, 1.15);',
  // 深水裡，靠近河床的那一段慢慢融進水色，不會像一塊方方的東西浮在水裡（淺水本來就看得到底，不用）
  '  float b = (1.0 - a) * vA.y * t.a * clamp(vD.y * 8.0 + 0.8, 0.0, 1.0) * smoothstep(0.35, 1.0, vD.x / (B + 0.01)) * (1.0 - smoothstep(0.32, 0.55, exp(-B * vD.z)));',
  '  color = vec4(t.rgb * vL * mix(vec3(1.0), vH, 1.0 - T) * a + vF * b, a + b);', '}'].join(NL)];
export const tellLegs = (gl, { p, u }) => { gl.useProgram(p); gl.uniform1i(u.uLamp, LAMP); gl.uniform1i(u.uSkyR, LAMP + 1); gl.uniform1i(u.uDiffuse, 0); gl.uniform1i(u.uG8lTable, STACK.unit + STACK.most); gl.uniform1iv(u.uG8lStack, Array.from({ length: STACK.most }, (_, i) => STACK.unit + i)); };
