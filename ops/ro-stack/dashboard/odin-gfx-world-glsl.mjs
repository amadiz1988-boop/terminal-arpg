// G8L-211 世界光影包的著色器（g211-bake-world 樣品；執行端在 odin-gfx-world.mjs，內部開關 WORLD_PACK.on 預設關）。
// 做法：拿 odin-gfx-glsl.mjs 注入完的地面／房屋／會動的模型再加工一次，那個檔一行都不動；任何一個錨點不見就回 null，呼叫端用原本那一版。開關關著時不會走到這裡。
// 光怎麼拆：太陽／月亮直射＝即時影子圖（平常每格只查）；天光、反彈光、夜燈、整天亮的燈＝離線算好。地面全部先算進鏡頭附近一張小圖（resolve），每點讀一次；
// 房屋與樹存在頂點（面都很小，平均 1.2 格寬），長邊超過 WORLD_PACK.wide 格的大面另外有一小塊光影圖。
import { replaceOnce } from './odin-gfx-glsl.mjs';

const NL = JSON.parse('"\\n"'); // 同 odin-gfx-glsl.mjs
// 地面向光幾成（n：法線、d：太陽方向＋補光）。斜坡、崖壁正對太陽最亮只到平地的 1.25 倍：直射拉高、太陽壓低之後，不收的話斐揚的岩壁會亮成一片黃
const FACE = 'float g211Face(vec3 n, vec4 d) { return clamp(dot(n, d.xyz) + d.w, 0.0, 1.25 * (d.w - d.y)) / (1.0 + d.w); }';
const chain = (source, steps) => steps.reduce((s, [a, r]) => (s === null || s === undefined ? null : replaceOnce(s, a, r)), source);
// 影子圖：太陽視角的深度，兩層。第 0 層蓋整個畫面；第 1 層只在平視時有，蓋鏡頭前面一小塊（房屋貼著看才不會一格一格）。uG211ShM 已含往太陽推 lift 格（面不會自己遮自己）；uG211ShK＝(取樣半徑 uv, 陰天程度, 有沒有影子圖)。陰天、下雨沒有直射影子：不查，看那塊地方開不開闊（far）。範圍外也用 far
const SHADOW = [
  'uniform highp sampler2DArrayShadow uG211Sh; uniform highp mat4x3 uG211ShM; uniform vec3 uG211ShK;',
  'float g211ShadowOne(vec3 p, float far) { if (uG211ShK.y > 0.99) return far; vec3 s = uG211ShM * vec4(p, 1.0); vec2 e = abs(s.xy - 0.5); return uG211ShK.z < 0.5 || max(e.x, e.y) > 0.49 ? far : mix(texture(uG211Sh, vec4(s.xy, 0.0, s.z)), far, uG211ShK.y); } // 顯示卡自己平滑 2×2',
  'float g211Shadow(vec3 p, float far) { vec3 s = uG211ShM * vec4(p, 1.0); vec2 e = abs(s.xy - 0.5); float o = uG211ShK.z < 0.5 ? 1.0 : max(uG211ShK.y, smoothstep(0.43, 0.5, max(e.x, e.y))); if (o >= 1.0) return far;',
  '  vec2 d = vec2(uG211ShK.x, uG211ShK.x * 0.4); return mix(0.5 * (texture(uG211Sh, vec4(s.xy + d, 0.0, s.z)) + texture(uG211Sh, vec4(s.xy - d, 0.0, s.z))), far, o); }',
].join(NL);
// 光影包這條路的調色：樣子和 g211Grade（強度 0.6）一樣，三段合成一段、每點少 17 個指令：亮度只算一次、冷暖分色用直線代替 smoothstep（差不到 0.5%）；最後亮部慢慢收、不爆掉（0.8 以下不動、1.2 收到 1；範圍太窄，曬到太陽的白石板會變成一片白、看不到石紋），放在乘完時段色之後，夜燈才亮得起來
const grade = roll => ['float g211GrayK = 1.0;', ['float g211GrayK = 1.0;',
  'vec3 g211GradeW(vec3 c) { float l = dot(c, vec3(0.2126, 0.7152, 0.0722)); c = mix(c, l * vec3(0.95, 0.98, 1.04), uG211Gray * g211GrayK);',
  '  c = (c * (vec3(1.02856, 1.04152, 1.07392) + vec3(0.0324, 0.00648, -0.05832) * clamp(l * 1.4286 - 0.2143, 0.0, 1.0)) - 0.048 * l) * (1.0 + uG211TintD);', `  ${roll} }`].join(NL)];
const GRADE = grade('c = min(c, 1.2); vec3 x = max(c - 0.8, 0.0); return c - 1.25 * x * x;');
const GRADE_M = grade('c = min(c, 1.25); vec3 x = max(c - 0.75, 0.0); return c - x * x;'); // 房屋：曬到太陽的牆常到 1.2 倍，早一點開始收（0.75 起、1.25 收到 1），牆的紋理才留得住；每點一樣多
const GRADED = ['fragColor.rgb = g211Grade(fragColor.rgb);', 'fragColor.rgb = uG211World > 0.5 ? g211GradeW(fragColor.rgb) : g211Grade(fragColor.rgb);'];
// 霧改在頂點算：深度和原廠片段那一式相同（gl_FragCoord.z ÷ w 就是 (z＋w)/2，直線內插），每點少 9 個指令
const FOG = 'vG211Fog = uFogUse ? smoothstep(uFogNear, uFogFar, 0.5 * (gl_Position.z + gl_Position.w)) : 0.0;', FOG_IN = ['smoothstep( uFogNear, uFogFar, depth )', 'vG211Fog'];

// 地面、影子、人物影子讀烘焙圖的那一行 → 有光影包時：[曬到幾成, 間接光相當於幾份天光, 1]。間接光已混好（compose），放在原本烘焙圖那一格（uG211Bake），存 √(光÷4)
const READ = 'vec3 g211Bake(vec2 xz) { vec3 b = texture(uG211Bake, (xz - uG211Rect.xy) / uG211Rect.zw).rgb; return vec3(b.rg, b.b * 2.0); } // b: 局部亮度倍率';
const READ_WORLD = [SHADOW, 'uniform float uG211World; uniform vec4 uG211SunD;',
  'vec3 g211Indirect(vec2 xz) { vec3 i = texture(uG211Bake, (xz - uG211Rect.xy) / uG211Rect.zw).rgb; return i * i * 4.0; }',
  'float g211Open(vec3 i) { vec3 w = vec3(0.2126, 0.7152, 0.0722); return dot(i, w) / max(dot(uG211Sky, w), 0.01); }',
  'vec3 g211Bake(vec2 xz) { if (uG211World < 0.5) { vec3 b = texture(uG211Bake, (xz - uG211Rect.xy) / uG211Rect.zw).rgb; return vec3(b.rg, b.b * 2.0); }',
  '  float k = g211Open(g211Indirect(xz)); return vec3(g211Shadow(vG211Pos, smoothstep(0.3, 0.8, k)), k, 1.0); }'].join(NL);
export const worldRead = fs => replaceOnce(fs, READ, READ_WORLD) ?? fs;

// 地面：鏡頭附近那張小圖（uG211Near：√(間接光÷4)、向光 × 影子；uG211NearW＝左上角 x、z、1／寬、1／深）裡一次讀完；圖外（很遠）讀間接光、影子用開闊程度估。原廠光照圖、雲影圖、舊烘焙圖都不用讀
export function worldGround({ vs, fs }) {
  const v = chain(vs, [
    ['uniform vec3 uLightDirection;', `uniform vec3 uLightDirection;${NL}uniform vec4 uG211SunD, uG211Cloud; uniform sampler2D uG211Noise; uniform bool uFogUse; uniform float uFogNear, uFogFar; out vec2 vG211Nl; out float vG211Fog;${NL}${FACE}`], // 向光、雲；霧。原廠這一行後面可能還有字（打包時加的），插進去的字結尾不能是註解
    ['vG211Pos = aPosition;', `vG211Pos = aPosition; vG211Nl = vec2(g211Face(normalize(aVertexNormal.y > 0.0 ? -aVertexNormal : aVertexNormal), uG211SunD), 1.0 - uG211Cloud.x * textureLod(uG211Noise, aPosition.xz * uG211Cloud.y + uG211Cloud.zw, 0.0).r); ${FOG}`],
  ]);
  const f = chain(replaceOnce(fs, READ, READ_WORLD.replace('uniform float uG211World; ', '')), [
    ['uniform float uG211Grade;', `uniform float uG211World; in vec3 vG211Pos; in vec2 vG211Nl; in float vG211Fog; uniform sampler2D uG211Near; uniform vec4 uG211NearW;${NL}uniform float uG211Grade;`], ['in vec3 vG211Pos; uniform vec4 uG211Pud;', 'uniform vec4 uG211Pud;'],
    ['  g211L = g211Lights(vG211Pos);', '  if (uG211Ln > 0) g211L = g211Lights(vG211Pos);'],
    ['vec3 g211Mirror(vec2 xz) { return uG211Sky * 0.7; }', 'vec3 g211Mirror(vec2 xz) { if (uG211World < 0.5) return uG211Sky * 0.7; return mix(uG211Sky, g211Indirect(xz), 0.5); }'], // 一半天色：整塊照搬燈光會像一塊紅褐色的污漬
    ['vec3 m = uG211Sky * (0.7 + ', 'vec3 m = uG211Sky * ((uG211World > 0.5 ? 0.9 : 0.7) + '], // 從上面看水窪：城裡開闊，天色九成
    ['  float cl = g211Cloud(vG211Pos.xz), wet = (1.0 - 0.26 * uG211Wet) * g211Keep;', `  float wet = (1.0 - 0.26 * uG211Wet) * g211Keep;${NL}  if (uG211World > 0.5) { vec2 k = (vG211Pos.xz - uG211NearW.xy) * uG211NearW.zw, e = abs(k - 0.5); vec3 i; float nl; if (max(e.x, e.y) < 0.495) { vec4 t = texture(uG211Near, k); i = t.rgb * t.rgb * 4.0; nl = t.a; } else { i = g211Indirect(vG211Pos.xz); nl = vG211Nl.x * smoothstep(0.3, 0.8, g211Open(i)); } return (uG211Sun * (nl * vG211Nl.y) + i) * wet + g211L; }${NL}  float cl = g211Cloud(vG211Pos.xz);`], // 有光影包就在這裡結束：後面「有沒有烘焙、有沒有雲」兩個判斷不必走（整片地面省 1%）
    ['vec4 lightmap = texture( uLightmap, vLightmapCoord.st);', 'vec4 lightmap = uG211World > 0.5 ? vec4(0.0, 0.0, 0.0, 1.0) : texture( uLightmap, vLightmapCoord.st);'], GRADE, FOG_IN, GRADED,
  ]);
  return v && f ? { vs: v, fs: f } : null;
}

// 房屋、樹：每個頂點 128 位元（uG211Vw，gl_VertexID 取）。字 0＝小面：天光 8｜夜燈 8｜整天亮的燈 8；大面：光影圖座標 12＋12；位元 24 燈頭、25 大面、26～30 反彈色 r。
// 字 1＝反彈光三個係數 8×3、反彈色 g 4、b 4；字 2＝平滑法線（八面體 10＋10；原廠圓頂是一片片平面，強光下稜面很明顯）、這附近燈光的色相 4×3；字 3＝風、窗、燈的分類（odin-gfx.mjs vertexTable，載入時併進來）
const MODEL_READ = 'vec4 f = texelFetch(uG211Vtx, ivec2(gl_VertexID % uG211VtxW, gl_VertexID / uG211VtxW), 0) * 255.0;';
const SPREAD = '0.0010'; // 柔邊寬度：四個點相距 0.8 點（影子圖 1536）；再開，平滑的水面上會看到一粒一粒的點
const MODEL_VS = [
  'uniform vec2 uG211AtlasPx; uniform vec4 uG211SunD, uG211Bk, uG211Cloud; uniform vec3 uG211MSun, uG211MSky, uG211LampK, uG211GlowK, uG211ShK; uniform vec2 uG211Even; uniform highp mat4x3 uG211ShM, uG211ShN; uniform sampler2D uG211Noise, uG211Atlas; uniform bool uFogUse; uniform float uFogNear, uFogFar;',
  'centroid out vec2 vG211A; out vec4 vG211B; out vec3 vG211H, vG211S, vG211N; out float vG211Fog; // 光影圖座標（小面＝負）；直射以外的光全部加好、直射要乘影子的那一份；燈的色相（大面才用）；影子圖座標：遠層、近層；霧',
  'void g211WorldVs() { vG211A = vec2(-1.0); vG211B = vec4(0.0); vG211H = vG211S = vG211N = vec3(0.0); if (uG211World < 0.5) return;',
  '  uvec4 e = g211E; if (vG211Cls.x > 2.5 && vG211Cls.z < 0.5 && (e.x & 16777216u) == 0u) vG211Cls.x = 0.0; // 燈柱不發光，只有燈頭；清單認得的燈罩玻璃（vG211Cls.z）一律亮',
  '  vec2 o = vec2(float(e.z & 1023u), float((e.z >> 10) & 1023u)) / 511.5 - 1.0; vec3 n = vec3(o, 1.0 - abs(o.x) - abs(o.y)); if (n.z < 0.0) n.xy = (1.0 - abs(n.yx)) * vec2(n.x >= 0.0 ? 1.0 : -1.0, n.y >= 0.0 ? 1.0 : -1.0); n = normalize(n);',
  '  vec3 k = vec3(float(e.y & 255u), float((e.y >> 8) & 255u), float((e.y >> 16) & 255u)) / 255.0, hue = vec3(float((e.z >> 20) & 15u), float((e.z >> 24) & 15u), float(e.z >> 28)) / 15.0, lamp = vec3(0.0);',
  '  vec3 L = uG211MSun * vec3(float((e.x >> 26) & 31u) / 31.0, float((e.y >> 24) & 15u) / 15.0, float(e.y >> 28) / 15.0) * max(0.0, dot(k, uG211Bk.xyz) + uG211Bk.w);',
  '  float nl = max(0.0, (dot(n, uG211SunD.xyz) + uG211SunD.w) / (1.0 + uG211SunD.w)) * (1.0 - uG211Cloud.x * textureLod(uG211Noise, aPosition.xz * uG211Cloud.y + uG211Cloud.zw, 0.0).r), sky, own = 0.0;',
  '  if ((e.x & 33554432u) != 0u) { vG211A = (vec2(float(e.x & 4095u), float((e.x >> 12) & 4095u)) + 0.5) * uG211AtlasPx; vG211H = hue; sky = textureLod(uG211Atlas, vG211A, 0.0).r; } // 大面：天光、燈光由片段讀光影圖再加',
  '  else { vec3 q = vec3(float(e.x & 255u), float((e.x >> 8) & 255u), float((e.x >> 16) & 255u)) / 255.0; sky = own = q.x; lamp = hue * (uG211LampK * (q.y * q.y) + uG211GlowK * (q.z * q.z)); if (sky <= 0.0) nl = 0.0; }',
  '  L += uG211MSky * (0.36 + 0.64 * own + uG211Even.x * (1.0 - sky) + (vG211A.x < 0.0 && vG211Cls.x > 0.5 && vG211Cls.x < 1.5 ? 0.1 * (1.0 - own) : 0.0)); // 0.36：最暗的角落也留一點，貼圖看得見；植物再多一點：葉子會透光，光線追蹤當它不透光，樹冠裡面會太黑',
  '  vG211S = uG211ShM * vec4(aPosition, 1.0); vG211N = uG211ShN * vec4(aPosition, 1.0); vec2 b = abs(vG211S.xy - 0.5); float v = uG211ShK.z < 0.5 ? 1.0 : max(uG211ShK.y, smoothstep(0.44, 0.49, max(b.x, b.y))); // v：幾成不看影子圖（陰雨天、範圍外、還沒有圖）→ 用這裡開不開闊代替',
  '  vec3 a = L + uG211MSun * (nl * v * smoothstep(0.1, 0.5, sky)), c = a + uG211MSun * (nl * (1.0 - v)); // 這一面在影子裡、曬到太陽，各吃到幾倍的光；大面的天光片段才加：影子照這個角落、曬到的照最開闊的地方算',
  '  vec2 m = vec2(max(a.r, max(a.g, a.b)), max(c.r, max(c.g, c.b))); if (vG211A.x >= 0.0) m += 0.64 * uG211MSky.g * vec2(sky, 1.0);',
  '  vec2 t = m - uG211Even.y * max(m - vec2(0.92, 1.02), 0.0); // 影子裡超過 0.92 倍、曬到的超過 1.02 倍的部分收掉幾成：帳篷布、淺色牆乘完不截成白，落影還是看得到；整面乘同一個數，貼圖的明暗對比不變',
  '  vG211B = vec4(a * (t.x / max(m.x, 1e-4)) + lamp, nl * (1.0 - v) * (m.y > m.x + 1e-4 ? (t.y - t.x) / (m.y - m.x) : 1.0)); }',
].join(NL);
const MODEL_FS = [
  'uniform highp sampler2DArrayShadow uG211Sh; uniform sampler2D uG211Atlas; uniform vec3 uG211MSun, uG211MSkyB, uG211LampK, uG211GlowK; in float vG211Fog; centroid in vec2 vG211A; in vec4 vG211B; in vec3 vG211H, vG211S, vG211N;',
  'vec3 g211World() { vec3 L = vG211B.rgb; if (vG211A.x >= 0.0) { vec3 q = textureLod(uG211Atlas, vG211A, 0.0).rgb; L += uG211MSkyB * (0.64 * q.x) + vG211H * (uG211LampK * (q.y * q.y) + uG211GlowK * (q.z * q.z)); }',
  `  if (vG211B.a > 0.0) { vec2 e = abs(vG211N.xy - 0.5); vec4 s = max(e.x, e.y) < 0.49 ? vec4(vG211N.xy, 1.0, vG211N.z) : vec4(vG211S.xy, 0.0, vG211S.z); s.xy += fract(gl_FragCoord.xy * 0.5) * ${SPREAD} - ${SPREAD} * 0.5; L += uG211MSun * (vG211B.a * texture(uG211Sh, s)); } return L; }`, // 近層有就用近層，一樣只查一次；相鄰 2×2 點各偏一點，合起來像查四次的柔邊
].join(NL);
const LAMP_LIT = 'return lit + lamp * inv * smoothstep(0.5, 0.78, l) * uG211Night.w;', LAMP_WORLD = 'if (uG211World > 0.5) return lit + mix(vec3(1.0, 0.5, 0.16), vec3(1.0, 0.9, 0.62), smoothstep(0.3, 0.8, l)) * inv * (0.12 + 1.15 * smoothstep(0.12, 0.75, l)) * uG211Night.w;';
export function worldModels({ vs, fs }) {
  const v = chain(vs, [
    ['uniform vec3 uLightDirection;', `uniform vec3 uLightDirection;${NL}${MODEL_VS}`],
    ['out vec3 vWorldPos;', `out vec3 vWorldPos;${NL}uniform highp usampler2D uG211Vw; uniform float uG211World; uvec4 g211E = uvec4(0u);`],
    [MODEL_READ, `vec4 f; if (uG211World > 0.5) { g211E = texelFetch(uG211Vw, ivec2(gl_VertexID & 2047, gl_VertexID >> 11), 0); f = vec4(float(g211E.w & 255u), float((g211E.w >> 8) & 255u), float((g211E.w >> 16) & 255u), 0.0); } else f = ${MODEL_READ.slice(9)}`],
    ['vLightWeighting = max(dotProduct, 0.0);', `vLightWeighting = max(dotProduct, 0.0);${NL}  g211WorldVs(); ${FOG}`],
  ]);
  const f = chain(fs, [
    ['uniform float uG211Grade;', `uniform float uG211World;${NL}uniform float uG211Grade;`], ['in vec4 vG211Cls; uniform vec4 uG211Night;', `${MODEL_FS}${NL}in vec4 vG211Cls; uniform vec4 uG211Night;`], [LAMP_LIT, `${LAMP_WORLD} ${LAMP_LIT}`],
    ['textureSample.rgb *= clamp(color, 0.0, 1.0);', 'textureSample.rgb *= uG211World > 0.5 ? g211World() : clamp(color, 0.0, 1.0);'], ['textureSample.rgb *= clamp(uLightEnv, 0.0, 1.0);', 'if (uG211World < 0.5) textureSample.rgb *= clamp(uLightEnv, 0.0, 1.0);'],
    ['textureSample.rgb *= mix(1.0, g211Cloud(vWorldPos.xz), 0.6) * uG211CloudComp;', 'if (uG211World < 0.5) textureSample.rgb *= mix(1.0, g211Cloud(vWorldPos.xz), 0.6) * uG211CloudComp;'],
    ['g211Base * g211Lights(vWorldPos) * 0.6', 'g211Base * (uG211Ln > 0 ? g211Lights(vWorldPos) * 0.6 : vec3(0.0))'], GRADE_M, FOG_IN, GRADED,
  ]);
  return v && f ? { vs: v, fs: f } : null;
}

// 會動的模型（招牌會轉的商店）離線算不了，全部在頂點算（只有幾千個頂點，片段不多讀圖）：向光用頂點法線（載入時先平滑，odin-gfx-world.mjs soften）× 即時影子（四個點，頂點疏、邊放寬）；
// 天光、燈光取牆前面那塊地的間接光，離地越高越淡（uG211Floor：主角腳下地面的高度）；朝上吃天光、朝下吃地面彈上來的光。
// 會搖的樹葉（odin-gfx-world.mjs leafy，不透明度加 2 當記號）整體 ×0.85：這裡算不到葉子互相遮住的暗，不打折會比旁邊不動的樹亮三成（普隆德拉大道、斐揚實測）
const ANIM_VS = [SHADOW, 'out vec3 vG211L; out float vG211Fog; uniform float uG211World, uG211Floor; uniform sampler2D uG211Bake; uniform vec4 uG211Rect, uG211SunD; uniform vec3 uG211MSun, uG211MSky;',
  'vec3 g211Still(vec3 p, vec3 n) { vec3 i = textureLod(uG211Bake, (p.xz + n.xz * 1.8 - uG211Rect.xy) / uG211Rect.zw, 0.0).rgb; float nl = max(0.0, (dot(n, uG211SunD.xyz) + uG211SunD.w) / (1.0 + uG211SunD.w));',
  '  if (nl > 0.0) { if (aAlpha > 1.5) nl *= g211ShadowOne(p + n * 0.35, 0.7); else { float v = 0.0; for (int k = 0; k < 4; k++) v += g211ShadowOne(p + n * 0.35 + vec3(k < 2 ? 0.3 : -0.3, 0.0, (k & 1) == 0 ? 0.3 : -0.3), 0.7); nl *= v * 0.25; } }', // 樹葉只查一點：普隆德拉大道有 4 萬多個葉子頂點，葉子碎、看不出差別
  '  return (uG211MSun * nl + uG211MSky * (0.66 - 0.2 * n.y) + i * i * 4.0 * (0.5 + 0.15 * n.y) * exp(-max(0.0, uG211Floor - p.y - 3.0) / 5.0)) * (aAlpha > 1.5 ? 0.85 : 1.0); }',
].join(NL);
export function worldAnimated({ vs, fs }) {
  const v = chain(vs, [['out vec3 vWorldPos;', `out vec3 vWorldPos;${NL}${ANIM_VS}`], ['vAlpha = aAlpha;', 'vAlpha = aAlpha > 1.5 ? aAlpha - 2.0 : aAlpha;'], ['vec3 normal = normalize(rotMat * aNormal);', `vec3 normal = normalize(rotMat * aNormal); vG211L = uG211World > 0.5 ? g211Still(worldPos.xyz, normal) : vec3(0.0); ${FOG}`]]);
  const f = chain(fs, [['uniform float uG211Grade;', `uniform float uG211World; in vec3 vG211L; in float vG211Fog;${NL}uniform float uG211Grade;`], GRADE_M, ['smoothstep(uFogNear, uFogFar, depth)', 'vG211Fog'], ['textureSample.rgb *= clamp(color, 0.0, 1.0);', 'textureSample.rgb *= uG211World > 0.5 ? vG211L : clamp(color, 0.0, 1.0);'], GRADED]);
  return v && f ? { vs: v, fs: f } : null;
}

// ---- 不是每格跑的幾支 ----
const HEAD = ['#version 300 es', 'precision highp float; precision highp sampler2DArrayShadow; precision highp sampler2DArray;'].join(NL), DITHER = 'float dither() { return fract(52.9829189 * fract(dot(gl_FragCoord.xy, vec2(0.06711056, 0.00583715)))); } // 抖動：大片平滑的明暗不出現色階';
// 間接光混成一張（光變了才跑）：天光、倍率、8 個時刻的反彈色（相鄰兩格混）、夜燈、整天亮的燈。uTiles：4×3 格 256²（0～7 反彈色、8 夜燈色相、9 整天亮的燈、10 倍率）
export const COMPOSE_FS = [HEAD, 'in vec2 vUv; out vec4 o; uniform sampler2D uOpen, uLampI, uTiles; uniform vec3 uSky, uSun, uLamp, uGlow, uSlot; uniform float uFill; // uFill：被擋住的地方多補幾成天光；uSlot：(前一個時刻, 後一個時刻, 比例)', DITHER,
  'vec3 tile(float k) { float e = 2.0 / float(textureSize(uTiles, 0).x); vec2 u = clamp(vUv, e, 1.0 - e); return texture(uTiles, vec2((mod(k + 0.5, 4.0) - 0.5 + u.x) * 0.25, (floor((k + 0.5) * 0.25) + u.y) / 3.0)).rgb; }',
  'void main() { float s = texture(uOpen, vUv).r, d = (1.0 - s) * (1.0 - s), l = texture(uLampI, vUv).r; s += 0.28 * d * d * d * d + uFill * (1.0 - s); // 最暗的下限：東西貼地的地方不會全黑（s 大於 0.4 幾乎不變）'
  + NL + ' vec3 p = tile(uSlot.x), q = tile(uSlot.y), g = tile(9.0);',
  '  vec3 L = uSky * s * tile(10.0).r * 2.5 + uSun * mix(p * p, q * q, uSlot.z) + uLamp * tile(8.0) * l * l + uGlow * g * g; o = vec4(sqrt(L * 0.25) + (dither() - 0.5) / 1023.0, 1.0); }'].join(NL); // 存 √(光÷4)：暗處才夠細，最亮到 4（夜燈先除掉時段色）
// 三張灰階疊在一起的檔 → 一張 16 位元的光影圖（載入時跑一次）
export const MERGE_FS = [HEAD, 'in vec2 vUv; out vec4 o; uniform sampler2D uSrc;', DITHER, 'void main() { vec2 u = vec2(vUv.x, vUv.y / 3.0); float d = dither() - 0.5; o = vec4(texture(uSrc, u).r + d / 31.0, texture(uSrc, u + vec2(0.0, 1.0 / 3.0)).r + d / 63.0, texture(uSrc, u + vec2(0.0, 2.0 / 3.0)).r + d / 31.0, 1.0); }'].join(NL);
// 影子圖或間接光換了 → 重算鏡頭附近地面的光：先看擋光的東西離多遠，越遠邊緣越軟（8 點找、16 點模糊）
export const RESOLVE_VS = ['#version 300 es', 'layout(location = 0) in vec3 aPos; layout(location = 1) in vec3 aNrm; uniform vec4 uWin, uSunD; out vec3 vP; out float vN;', FACE,
  'void main() { vP = aPos; vN = g211Face(normalize(aNrm) * (aNrm.y > 0.0 ? -1.0 : 1.0), uSunD); gl_Position = vec4((aPos.xz - uWin.xy) * uWin.zw * 2.0 - 1.0, 0.0, 1.0); }'].join(NL);
export const RESOLVE_FS = [HEAD, 'in vec3 vP; in float vN; out vec4 o; uniform sampler2DArrayShadow uSh; uniform sampler2DArray uRaw; uniform sampler2D uLow; uniform highp mat4x3 uM; uniform vec3 uK; uniform vec4 uRect; uniform vec2 uVeil; // uK：(一點的 uv, 一格＝多少 uv, 深度 0～1＝幾格)；uVeil：(陰天程度, 4÷天光亮度)', DITHER,
  'float soft(vec3 p, float a) { vec3 s = uM * vec4(p, 1.0); float b = 0.0, n = 0.0; for (int i = 0; i < 8; i++) { float r = sqrt((float(i) + 0.5) / 8.0) * 1.6 * uK.y, t = a + float(i) * 2.3999632, d = texture(uRaw, vec3(s.xy + vec2(cos(t), sin(t)) * r, 0.0)).r; if (d < s.z) { b += d; n += 1.0; } }',
  '  if (n < 0.5) return 1.0; float w = max(clamp((s.z - b / n) * uK.z * 0.02, 0.05, 1.0) * uK.y, 1.2 * uK.x), v = 0.0; for (int i = 0; i < 16; i++) { float r = sqrt((float(i) + 0.5) / 16.0) * w, t = a + float(i) * 2.3999632; v += texture(uSh, vec4(s.xy + vec2(cos(t), sin(t)) * r, 0.0, s.z)); } return v / 16.0; }',
  'void main() { float a = dither(), q = (a - 0.5) / 255.0, s = vN > 0.0 && uVeil.x < 1.0 ? soft(vP, 6.2831853 * a) : 0.0; vec3 i = texture(uLow, (vP.xz - uRect.xy) / uRect.zw).rgb;',
  '  o = vec4(i + q, vN * mix(s, smoothstep(0.3, 0.8, dot(i * i, vec3(0.2126, 0.7152, 0.0722)) * uVeil.y), uVeil.x) + q); }'].join(NL);
// 燈的光暈：夜裡每盞燈一個往外淡掉的亮點（點精靈，一次畫完），看起來是燈在發光、不是牆自己亮。aLamp：xyz、大小（格）；uK：(畫面高的一半, 亮度)
export const HALO_VS = ['#version 300 es', 'in vec4 aLamp; in vec3 aColor; uniform mat4 uView, uProj; uniform vec2 uK; out vec3 vC;',
  'void main() { gl_Position = uProj * uView * vec4(aLamp.xyz, 1.0); gl_PointSize = clamp(aLamp.w * uProj[1][1] * uK.x / max(gl_Position.w, 0.5), 0.0, 500.0); gl_Position.z -= 0.0015 * gl_Position.w; vC = aColor * uK.y * smoothstep(1.0, 4.0, gl_Position.w); }'].join(NL);
export const HALO_FS = [HEAD, 'in vec3 vC; out vec4 o;', 'void main() { float r = length(gl_PointCoord * 2.0 - 1.0); if (r >= 1.0) discard; float k = 1.0 - r; o = vec4(vC * (0.34 * k * k * k + 0.5 * exp(-r * r * 70.0)) + vec3(1.0, 0.9, 0.7) * 0.45 * exp(-r * r * 220.0) * vC.r, 0.0); }'].join(NL);
// 模型（橋柱、斷柱、石頭）泡在海裡的那一圈：水線上一截是濕的、邊緣參差，貼水一條暗綠，再一條斷斷續續的細沫（深淺照碼頭的牆，odin-sea-glsl.mjs shoreCode）。
// 沒有這一段，柱子像一塊積木擺在水面上（使用者那邊 12/30 看出來的）。水位寫死在著色器裡：只有要的那幾張圖編進去，別張圖一個指令都不多
const WET_AT = 'vec3 g211Base = textureSample.rgb;';
export const WET = level => [`{ float h = ${(-level).toFixed(2)} - vWorldPos.y; if (h < 1.7) {`,
  '  float l = vWorldPos.x + vWorldPos.z, n = 0.5 + 0.28 * sin(l * 2.3 + 2.0 * sin(l * 0.7)) + 0.22 * sin(l * 6.1 + 1.7 * sin(l * 1.9 + h * 2.0)), f = 0.5 + 0.3 * sin(l * 3.7 + 2.0 * sin(l * 1.1)) + 0.2 * sin(l * 9.1 + 2.0 * sin(l * 2.7));',
  '  float damp = clamp((0.45 + 0.95 * n - h) * 2.2, 0.0, 1.0), slime = 1.0 - clamp((h + n * 0.45) * 2.2 - 0.5, 0.0, 1.0), foam = clamp((0.10 + 0.30 * f * f - h) * 3.5, 0.0, 1.0) * f * 0.75;',
  '  textureSample.rgb = mix(textureSample.rgb * mix(vec3(1.0), 0.52 * mix(vec3(1.0), vec3(0.62, 0.82, 0.64), slime), damp), vec3(0.80, 0.86, 0.88), foam); } }'].join(NL);
export const wetModels = (fs, level) => replaceOnce(fs, WET_AT, `${WET(level)}${NL}\t${WET_AT}`);
