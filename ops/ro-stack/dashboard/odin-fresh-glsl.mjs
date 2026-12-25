// G8L-211 河、湖、池塘、護城河的著色器（odin-fresh.mjs 用；頂點資料 odin-fresh-mesh.mjs）。貼圖、天空倒影、雨圈、參數陣列 U 都是海面那一份（odin-sea-glsl.mjs），這裡只有淡水自己的部分。說明都寫在字串外面，不會跟著上線。
// 依據：FRESHWATER-REF.md（四類各看 5～7 張真實照片）。靜水像不像真的，看的是岸邊的倒影：岸上的東西從正上方拍一張小圖（顏色＋多高），每格沿鏡頭看得到的方向掃一遍，做成一張很小的倒影表，水面一個點只查一次。
//   平的水面有個好性質：從眼睛看出去，同一個方向上的倒影都在同一個直立的平面裡，所以「往哪個方向、多陡」就決定映到什麼，不必把場景再畫一遍，也不必讀回畫面。
import { CORNERS, MINE } from './odin-fresh-mesh.mjs';
import { DROP, HEAD, NL } from './odin-sea-glsl.mjs';
export const BANK = Object.freeze({ w: 128, h: 40, steps: 32, high: 48, bend: 0.18, steep: 0.74 }); // 倒影表多大、一條視線最多走幾步、岸上最高記到幾格、表的上下怎麼分（矮的角度分得細）、看得多斜以上就不查（從上面看，倒影只剩百分之幾）
// 淡水自己的參數：0 (甲層第幾張, 乙層第幾張, 雨圈多明顯, 順流拉長的那一軸坡度打幾折)、1 甲乙兩層漂到哪 (甲 s, n, 乙 s, n)、2 甲乙兩層 1／幾格 (甲 s, n, 乙 s, n)、3 (平滑處多斜, 細碎處多斜, 交替多明顯, 岸邊幾格內變平)、
//   4 (水自己的顏色, 每格吃掉多少)、5 (倒影表朝哪 x, z, 0.5／左右張多開, 有沒有)、6 (坡度倍率, 深淺濃淡差多少, 平滑與細碎交替的大小 1／幾格 s, n)、7 (交替漂到哪 s, 倒影表的正中央現在在哪, 甲乙兩層一張圖鋪幾格取 log2)、
//   8 (水底光紋第幾張, 兩張之間, 一張圖鋪幾份, 多明顯)、9 (離岸每格看起來再深幾格, 最多深幾格, 正上方往下看映出幾成天光, 光紋那張圖鋪幾格取 log2)
// 頂點算好交給每個點的：vA (菲涅爾的份量, 天空倒影讀多糊, 正上方映幾成天光)、vF (離鏡頭幾格, 光紋讀多糊, 波紋朝哪邊亮 x, z)。往下看時視線的水平方向沒了，靜水改朝太陽那邊亮；河維持朝視線，不然流動的紋路會像鱗片
export const FRESH_N = 10;
const TILT = 'const mat2 TW = mat2(0.9063, 0.4226, -0.4226, 0.9063);'; // 乙層轉 25 度：兩層的紋路不會對齊
// 頂點怎麼拆：odin-fresh-mesh.mjs FRESH_STRIDE 那一行。at＝(x, 哪個角, 水底誰畫)
const IN = ['layout(location = 0) in vec2 aP; layout(location = 1) in vec2 aQ; layout(location = 2) in vec4 aF; layout(location = 5) in float aD;', `vec3 unpack() { float k = floor(aP.x / ${MINE}.0), c = floor(aP.x / ${CORNERS}.0) - ${MINE / CORNERS}.0 * k; return vec3(aP.x - ${CORNERS}.0 * c - ${MINE}.0 * k, c, k); }`];
const VERTEX = [
  ...IN, TILT,
  'out vec4 vP, vQ, vX, vY, vS, vC; out vec3 vV, vW, vA; out vec4 vF; out vec2 vZ; flat out vec3 vAmb, vGl;',
  'float gone(float l) { return smoothstep(0.2, 5.0, l); }', // 同海面：縮圖吃掉幾成的坡度變異
  'void main() {',
  '  vec2 p = vec2(unpack().x, aP.y), q = aQ * 0.0625; float shore = aF.w * 0.25, depth = aD + min(shore * uF[9].x, uF[9].y), flow = aF.z * 0.015625; gl_Position = uVP * vec4(p.x, -uLevel.x, p.y, 1.0);',
  '  vec3 E = vec3(uEye.x - p.x, uEye.y - uLevel.x, uEye.z - p.y); float D = length(E); vec3 V = E / D; float N = D * uPx.w;',
  // 河：甲層跟著河道座標往下游走，水幾乎不動的角落收掉；乙層照世界座標、順主流的方向走，慢的地方才不會只剩放大的花紋
  // 平滑的一段、細碎的一段交替（河：深潭與淺灘，跟著河道、固定在原地；湖：風斑，順著風走）
  '  vec3 g = textureLod(uGust, vec2(q.x * uF[6].z + uF[7].x, q.y * uF[6].w), 0.0).rgb; float pat = clamp((g.r - 0.5) * 3.2 + 0.5, 0.0, 1.0); pat = mix(0.5, pat * pat * (3.0 - 2.0 * pat), uF[3].z);',
  '  float rough = mix(uF[3].x, uF[3].y, pat) * mix(0.35, 1.0, smoothstep(0.0, uF[3].w, shore));',
  '  float px = log2(D * uEye.w) + 7.0, vy = -log2(max(V.y, 0.02)), lf = px + 0.5 * vy; vec2 A = rough * vec2(1.0, 0.75); if (FLOW > 0) A *= vec2(smoothstep(0.08, 0.5, flow), mix(1.2, 0.8, smoothstep(0.2, 0.8, flow))); vec2 L = vec2(gone(lf - uF[7].z), gone(lf - uF[7].w)); float sg = sqrt(0.5 * dot(A * A, L) + 0.00002);', // 兩層各多斜；看不清的細紋換成粗糙度
  // vP：東、北、水有多濁（直接乘好每格吃掉多少）、波紋能把倒影推開幾成（越靠岸越少）。vX、vY、vZ：兩層花紋讀到的四個數 → 東、北的坡度（轉向、多斜都乘在裡面，每個點只剩兩次內積）
  '  vP = vec4(p, depth * uF[4].w * (1.61 - 0.21 * V.y), clamp(shore * 0.35 + 0.15, 0.0, 1.0)); vQ = vec4(q * uF[2].xy - uF[1].xy, ((FLOW > 0 ? p : q) * TW) * uF[2].zw - uF[1].zw); vV = V; float down = FLOW > 0 ? 0.0 : smoothstep(0.55, 0.85, V.y); vF = vec4(N, lf - uF[9].w, SWELL * mix(V.xz, -0.8 * uSunD.xz / max(length(uSunD.xz), 0.1), down));',
  '  vec2 f = aF.xy / max(length(aF.xy), 1.0); mat2 R = mat2(uF[0].w * f, -f.y, f.x), Ma = R * (A.x * uF[6].x), Mb = (FLOW > 0 ? TW : R * TW) * (A.y * uF[6].x); vX = vec4(Ma[0].x, Ma[1].x, Mb[0].x, Mb[1].x); vY = vec4(Ma[0].y, Ma[1].y, Mb[0].y, Mb[1].y); vZ = -0.5 * vec2(dot(vX, vec4(1.0)), dot(vY, vec4(1.0)));',
  '  float mood = 1.0 + uF[6].y * (2.0 * pat - 1.0); vA = vec3(0.98 * mix(1.0, mood, 0.5) / (1.0 + sg * (4.6 + 24.0 * sg)), max(clamp(42.0 * sg - 0.2, 0.0, 4.2), 5.0 * smoothstep(0.55, 0.74, V.y)), uF[9].z * mood);', // 後一個：天空倒影讀多糊。從上面看只要天光，不要一塊一塊的雲
  '  vAmb = textureLod(uSkyR, vec2(0.5), 7.0).rgb; vAmb *= vAmb; vAmb = mix(vec3(dot(vAmb, vec3(0.3, 0.5, 0.2))), vAmb, 0.77); vec3 lit = uSunC.rgb * max(uSunD.y, 0.0); float sun = dot(lit, vec3(0.3, 0.5, 0.2)), amb = dot(vAmb, vec3(0.3, 0.5, 0.2)), dull = 1.0 - min(sun / (amb + 0.001), 1.0); vC.rgb = uF[4].rgb * (1.0 + vec3(0.15, 0.05, -0.05) * (2.0 * g.b - 1.0) + uF[6].y * vec3(0.9, 0.7, 0.45) * (2.0 * g.b - 1.0)) * (vAmb * (1.15 + 1.1 * dull) + lit * 0.35);',
  // 水底光紋多明顯：日光佔幾成、水多深（水邊沒有）、一個像素蓋多大（太糊就看不出來；照畫面大小，俯視的長鏡頭才不會提早收掉）
  '  vC.a = uF[8].w * sun / (sun + amb + 0.001) * clamp(depth * 3.0, 0.0, 1.0) * (1.0 - smoothstep(2.2, 3.6, lf - uF[9].w));',
  '  float mist = clamp((D - uTk.w) * uTl.w, 0.0, 1.0), clean = exp(-D * (1.0 - V.y) * uAir.a) * (1.0 - uSunD.w * mist * mist * (3.0 - 2.0 * mist)); vW = vec3(clean * uFx.y, (1.0 - clean) * uFx.y, aD);',
  // 日月波光：每個點只剩一個高斯（同海面，散得開一點；越往腳下看收得越淡：靜水近處太平滑，太陽會映成一塊死白）；vGl：光的顏色除以亮度
  '  vec3 hv = uSunD.xyz + V; float hh = dot(hv, hv), fh = 1.0 - sqrt(hh) * 0.5, q5 = fh * fh, hy = max(hv.y * hv.y, 1e-4), ls = 2.0 * sg * sg + uFx.w + 0.0030;',
  '  float vl = 0.85 * dot(uSunC.rgb, vec3(0.3, 0.5, 0.2)); vGl = uSunC.rgb / max(vl, 1e-4); vS = vec4(hv.xz / max(hv.y, 0.02), vl * uSunC.w * ((0.02 + 0.98 * q5 * q5 * fh) * hh * hh / (12.566 * ls * (max(V.y, 0.0) + 0.5 * sg + 0.03) * hy * hy) * smoothstep(-0.02, 0.05, uSunD.y) * (1.0 - smoothstep(0.25, 0.65, V.y))), 1.0 / ls);',
  '}'];
const FRAGMENT = [
  'in vec4 vP, vQ, vX, vY, vS, vC; in vec3 vV, vW, vA; in vec4 vF; in vec2 vZ; flat in vec3 vAmb, vGl; out vec4 color;',
  // 雨圈只一層，圈大小不一（雨滴強的大、弱的小）：原本兩層疊起來，光這兩層就佔 0.17～0.43 G，比原廠整片水還貴
  '#if RAIN', ...DROP,
  'vec2 ringOf(vec2 g, float P) { vec4 d = dropAt(floor(g), P); vec2 v = g - d.xy; float r = length(v) + 1e-4; return v * ((textureLod(uDrop, vec2(min(r * (4.6 - 1.4 * d.w / uRain.y), 1.0) * 0.984 + 0.008, (64.5 + 31.0 * d.z / P) / 96.0), 0.0).r - 0.502) * 2.0 / r * step(d.w, uRain.y) * (0.6 + 0.6 * d.w / uRain.y)); }', '#endif',
  'void main() {',
  '  vec3 V = vV; vec4 w = vec4(texture(uWave, vec3(vQ.xy, uF[0].x)).ra, texture(uWave, vec3(vQ.zw, uF[0].y)).ra); vec2 s = vec2(dot(w, vX), dot(w, vY)) + vZ;', // V 不必每點重算：一片只有 2 格寬
  '#if RAIN',
  '  float D = vF.x, crest = 0.0; if (D < 34.0) { vec2 k = ringOf(vP.xy * 1.15, 0.8) * ((1.0 - smoothstep(20.0, 34.0, D)) * min(0.45 + 0.55 * uFx.x, 1.0)); s += k * uF[0].z; crest = dot(k, V.xz) * inversesqrt(max(dot(V.xz, V.xz), 1e-8)); }',
  '#endif',
  // 菲涅爾、反射方向：同海面，坡度都很小，省掉單位化。(t2 × s ＋ V.xz) 是反射方向的反方向
  '  float tip = dot(s, V.xz), face = max(V.y - tip, 0.03), f1 = 1.0 - face, f2 = f1 * f1, F = vA.z + f2 * f2 * vA.x, t2 = 2.0 * face, up = max(t2 - V.y, 1e-3); vec3 refl = textureLod(uSkyR, 0.5 - (t2 * s + V.xz) * (0.4762 / (1.0 + up)), vA.y).rgb; refl *= refl;',
  // 岸邊倒影：反射線往鏡頭左右偏多少、往上多陡 → 查表（表就是一張朝前方的平面照片，所以兩次除法就好）。表裡存的是開根號、乘過份量的顏色。越靠岸，波紋能把倒影推開的距離越短。
  `  if (V.y < ${BANK.steep}) { vec2 q = V.xz + vP.w * t2 * s; float h = V.y + vP.w * (up - V.y), f = max(-dot(q, uF[5].xy), 0.05); vec4 k = textureLod(uBank, vec2(uF[7].y + uF[5].z * dot(q, vec2(uF[5].y, -uF[5].x)) / f, h / (h + ${BANK.bend} * f)), 0.0) * (uF[5].w * min(${(8 * BANK.steep).toFixed(2)} - 8.0 * V.y, 1.0)); refl = refl * (1.0 - k.a) + k.rgb * k.rgb; }`,
  // 看得多深：水邊照真的水深（vW.z）慢慢變薄，不會像刀切（從上面看收得更慢：原廠的岸是一階一階的）；泡在水裡的底比乾的暗兩成；深到看不見底的地方真的一點都不透（底下那幾片地面不畫了）
  '  float edge = clamp((vW.z + 0.7 * s.x) * (3.0 + 9.0 * f1), 0.0, 1.0), Tm = 1.0 - edge * (1.0 - 0.78 * max(exp(-vP.z) * 1.06 - 0.06, 0.0)); F *= edge;',
  '  float net = 1.0;', '#if NET', '  if (vC.a > 0.01) { vec2 c = textureLod(uCau, vec3(vQ.xy * uF[8].z + s * 0.35, uF[8].x), vF.y).ra; net = 1.0 - vC.a * (0.48 - 1.00 * min(mix(c.x, c.y, uF[8].y), 0.66)); Tm *= net; net = 1.35 * net * net; }', '#endif', // 光網也照亮水本身：深一點的地方看不到底，還是有陽光在水裡晃
  ' vec3 lin = mix(vC.rgb * ((1.0 - Tm) * net * clamp(1.0 + dot(s, vF.zw), 0.5, 1.6)), refl, F); float al = 1.0 - (1.0 - F) * Tm;',
  '#if RAIN', '  lin += vAmb * (0.6 * max(crest - 0.03, 0.0));',
  '#else', '  { vec2 g = vS.xy + s; float e = exp(-dot(g, g) * vS.w) * vS.z * edge; e /= 1.0 + e; lin += vGl * e; al = min(al + e, 1.0); }', '#endif',
  '  color = vec4(sqrt(min(lin, al) * al) * vW.x + uAir.rgb * vW.y, al * vW.x + vW.y);',
  '}'];
export const freshCode = (look, rain) => { const top = [...HEAD, `uniform vec4 uF[${FRESH_N}]; uniform sampler2D uBank; uniform sampler2DArray uCau;`, `#define RAIN ${rain}`, `#define NET ${Number(look.net > 0 && !rain)}`, `#define FLOW ${Number(look.flow)}`, `#define SWELL ${look.swell.toFixed(1)}`]; return [[...top, ...VERTEX].join(NL), [...top, ...FRAGMENT].join(NL)]; };

// 水底：四個角都在水下的那幾片由這一支畫，原廠地面就不送（原廠地面一個點 280 條上下，這支 30 條）。顏色＝原廠那張地面拼圖×光＋疊光。光從兩張「從正上方拍的地面」來：一張照常拍、一張把日光關掉只剩原廠光照圖加上去的色光（疊光），兩張相減÷拼圖＝光 → 時段、天氣、陰影、新舊光影都自動對上；紋路跟著水面的波晃（折射）
// glowCode：畫那張光的小圖。和照片同一個鏡頭、同一個大小，兩邊讀到的是拼圖的同一個點，除出來剛好是光
// uK：0 (拼圖幾欄, 幾列, 1／幾欄, 1／幾列)、1 (照片的左下角 x, z, 1／照片幾格, 折射推多遠)、2 (貼圖每格最多差多少, -, -, -)
const BED = ['uniform vec4 uF[10], uK[3]; uniform mat4 uAt; uniform sampler2D uBed, uGlow, uPhoto, uPlus;'], BED_V = [...IN, 'layout(location = 3) in vec2 aT; layout(location = 4) in vec4 aJ;'];
const PLACE = '  vec3 at = unpack(); vec2 p = vec2(at.x, aP.y); gl_Position = at.z < 0.5 || at.z > 2.5 ? vec4(2.0, 2.0, 2.0, 1.0) : uAt * vec4(p.x + (mod(at.y, 2.0) - 0.5) * 0.008, aD - uLevel.x, p.y + (step(1.5, at.y) - 0.5) * 0.008, 1.0); vT = aT;'; // 原廠照舊畫的、看不到底的：推到畫面外。每片往外多 0.004 格：和原廠畫的那一片疊到，不會漏一條線
export const bedCode = () => [[...HEAD, ...BED, ...BED_V, 'out vec2 vT, vW; out vec3 vO; out vec4 vJ, vL; flat out vec4 vB;',
  'void main() {', PLACE,
  '  vec2 c = floor(aT * uK[0].xy); vB = vec4(c + 0.006, c + 0.994) * uK[0].zwzw; vW = aQ * 0.0625 * uF[2].xy - uF[1].xy;', // 晃動不能讀到拼圖裡隔壁那一張
  // 水面斜一點，看到的水底就偏一點：斜度（順流、橫向）→ 東、北 → 貼圖座標。越深偏越多；旁邊接著原廠地面的角不偏
  '  vec2 f = aF.xy / max(length(aF.xy), 1.0); vec4 J = aJ * uK[2].x; float k = -uK[1].w * min(aD, 3.0) * step(1.5, at.z) * mix(uF[3].x, uF[3].y, 0.6) * uF[6].x; vJ = k * vec4((J.x * f.x + J.y * f.y) * uF[0].w, (J.z * f.x + J.w * f.y) * uF[0].w, J.y * f.x - J.x * f.y, J.w * f.x - J.z * f.y);',
  '  vec2 q = (p - uK[1].xy) * uK[1].z; bool near = max(abs(q.x - 0.5), abs(q.y - 0.5)) < 0.49; vec4 l = near ? textureLod(uGlow, q, 0.5) : vec4(0.0); l += textureLod(uGlow, vec2(0.5), 7.0) * 0.02; vO = near ? textureLod(uPlus, q, 0.0).rgb : textureLod(uPlus, vec2(0.5), 7.0).rgb; float z = clamp((0.5 * (gl_Position.z + gl_Position.w) - uTk.w) * uTl.w, 0.0, 1.0); vL = vec4(l.rgb * 2.0 / max(l.a, 1e-4), uSunD.w * z * z * (3.0 - 2.0 * z));', // 照片外面的用平均；霧同地面
  '}'].join(NL), [...HEAD, ...BED, 'in vec2 vT, vW; in vec3 vO; in vec4 vJ, vL; flat in vec4 vB; out vec4 color;',
  'void main() { vec2 w = texture(uWave, vec3(vW, uF[0].x)).ra - 0.5; color = vec4(mix(texture(uBed, clamp(vT + w.x * vJ.xy + w.y * vJ.zw, vB.xy, vB.zw)).rgb * vL.rgb + vO, uAir.rgb, vL.a), 1.0); }'].join(NL)];
export const glowCode = () => [[...HEAD, ...BED, ...BED_V, 'out vec2 vT;', 'void main() {', PLACE, '}'].join(NL), [...HEAD, ...BED, 'in vec2 vT; out vec4 color;', 'void main() { ivec2 q = ivec2(gl_FragCoord.xy); color = vec4(clamp((texelFetch(uPhoto, q, 0).rgb - texelFetch(uPlus, q, 0).rgb) * 0.5 / max(texture(uBed, vT).rgb, 0.04), 0.0, 1.0), 1.0); }'].join(NL)];

// 岸上有什麼：地面與模型從正上方畫一張（顏色、深度），這一支把深度換成「比水面高幾格」放進透明度。四點合一：高度取最高的（薄牆不會被平均掉），顏色照高度加權
const FULL_VS = ['#version 300 es', 'layout(location = 0) in vec2 aPos; out vec2 vUv;', 'void main() { vUv = aPos * 0.5 + 0.5; gl_Position = vec4(aPos, 0.0, 1.0); }'].join(NL);
export const landCode = () => [FULL_VS, ['#version 300 es', 'precision highp float; precision highp sampler2D;', 'uniform sampler2D uShot, uShotZ; uniform vec4 uL; out vec4 color;', // uL：深度 → 往上幾格的倍率與起點、水面高、1／最高
  'void main() {', '  ivec2 p = ivec2(gl_FragCoord.xy) * 2; vec4 sum = vec4(0.0); float top = 0.0;',
  '  for (int i = 0; i < 4; i++) { ivec2 q = p + ivec2(i & 1, i >> 1); float h = max(texelFetch(uShotZ, q, 0).r * uL.x + uL.y - uL.z, 0.0); vec3 c = texelFetch(uShot, q, 0).rgb; sum += vec4(c * c, 1.0) * (0.05 + h); top = max(top, h); }',
  '  color = vec4(sqrt(sum.rgb / sum.a), min(top * uL.w, 1.0));', '}'].join(NL)];
// 倒影表：像朝正前方拍的一張照片，左右＝偏多少、上下＝多高（t），t 用 t／(t＋bend) 壓過，矮的角度分得細。從水面上那一點沿反射線往外走，走到比視線高的岸就是映出來的東西；步子越走越大，照步子大小讀糊一點的
export const bankCode = () => [FULL_VS, ['#version 300 es', 'precision highp float;', 'uniform sampler2D uLand; uniform vec4 uB[4]; in vec2 vUv; out vec4 color;', // uB：0 (眼睛 x, z, 比水面高幾格, 左右張多開)、1 (前方 x, z, 1／圖寬, 1／圖深)、2 (照明 rgb, 岸邊倒影幾成)、3 (空氣的顏色 rgb, 1／起霧到看不見幾格)
  'void main() {',
  `  float side = (vUv.x * 2.0 - 1.0) * uB[0].w, n = inversesqrt(1.0 + side * side), T = ${BANK.bend} * n * vUv.y / (1.0 - vUv.y); vec2 d = n * (uB[1].xy + vec2(-uB[1].y, uB[1].x) * side), p = uB[0].xy + d * (uB[0].z / T); vec4 sum = vec4(0.0); float s = 0.4;`,
  `  for (int i = 0; i < ${BANK.steps}; i++) { if (sum.a > 0.97 || T * s > ${BANK.high}.0) break;`, // 打到岸、或已經比什麼都高就停
  `    vec4 h = textureLod(uLand, (p + d * s) * uB[1].zw, max(log2(s * 0.12), 0.0)); float k = clamp((h.a * ${BANK.high}.0 - T * s) / (0.35 + 0.12 * s) + 0.5, 0.0, 1.0) * smoothstep(0.004, 0.012, h.a) * (1.0 - sum.a), far = clamp((s + uB[0].z / T) * uB[3].w, 0.0, 1.0); vec3 c = h.rgb * h.rgb * uB[2].rgb;`,
  '    sum += vec4(mix(c, uB[3].rgb * uB[3].rgb, far * far), 1.0) * k; s *= 1.2;',
  '  }',
  '  color = vec4(sqrt(sum.rgb * uB[2].a), sum.a * uB[2].a);', '}'].join(NL)];
