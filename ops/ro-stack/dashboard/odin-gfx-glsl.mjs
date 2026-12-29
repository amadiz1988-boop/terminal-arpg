// G8L-211 畫面增強（g211-gfx-style R4）的著色器片段與注入。只有字串處理，沒有 WebGL：node 測試直接拿 Legacy 真的著色器原文驗。
import { PUDDLE_FLAT, PUDDLE_LEVEL, PUDDLE_UV } from './odin-gfx-rain.mjs';
// 注入照原廠做法：Legacy 自己用 OccluderFade.injectShader 在 Models／AnimatedModels 的片段著色器原文裡換一行（Renderer/Map/OccluderFade.js:25,87；
// Models.js:100），我們在同一個入口（WebGL.createShaderProgram）對 Ground、SpriteBatch、Models 三支原文各換固定錨點。錨點不唯一或找不到就回 null，
// 呼叫端照用原文（畫面＝原廠），不會編出半套。每段加的程式都由 uniform 開關：全關時算式和原廠逐項相同（uG211On＝0 走原式、uG211Grade＝0 原色）。
const NL = JSON.parse('"\\n"'); // a line break the stage bundler does not fold into a literal one (odin-dof.mjs)

// A 的光色（R3 proto/r3/variants.json 的 FULL：暖色太陽、偏藍天空），烘焙腳本用同一組算亮度倍率（scripts/bake-odin-gfx-light.mjs）。
export const BAKE_LIGHT = Object.freeze({ sun: Object.freeze([1.06, 0.86, 0.58]), sky: Object.freeze([0.38, 0.46, 0.6]) });
// R5：地面新光照不低於原廠光照圖的這個比例。太陽和天空都被樹冠遮光的地方（烘焙圖 R、G 都近 0，原野 08 約 2.8%、世界樹約 9.7% 的面積）
// 原本會畫成純黑（R4 原野 08 右下樹冠邊緣的黑洞），原廠那裡並不黑。
export const BAKE_FLOOR = 0.7;
// 烘焙檔的網址：執行時載入（odin-gfx.mjs loadBake）和開場／彩虹橋預載（opening-preload.mjs）用同一個，才會命中瀏覽器快取。
export const BAKE_ROOT = '/ro/client/gfx-bake/';
export const BAKE_INDEX = `${BAKE_ROOT}index.2001c79635f4.json`; // 檔名帶內容 sha256 前 12 碼：不會拿到快取的舊索引，上線當下開著的舊頁也照讀它自己那份（index.json）。它和 m/ 由 scripts/gen-gfx-bake-index.mjs 從完整的 manifest.json 拆出來（414 個場景時約 0.9 MB，不讓每個人都抓）
export const bakeEntryUrl = (index, map) => (typeof index?.maps?.[map] === 'string' ? `${BAKE_ROOT}m/${index.maps[map]}.json` : null); // 那張地圖自己的一筆；檔名帶內容雜湊。沒有＝null，什麼都不抓
export const bakeImageUrl = entry => `${BAKE_ROOT}${entry.file}?v=${String(entry.sha256).slice(0, 12)}`;
// 世界光影包（odin-gfx-world.mjs；使用者 12/25 在 iPhone 看過說沒問題，改成預設開）。放在這裡：背景載圖（odin-rbl-worker-loads.mjs）、開場預載（opening-preload.mjs）、舞台要用同一份開關與網址。wide：長邊超過幾格的大面不合併頂點
export const WORLD_PACK = Object.freeze({ on: true, wide: 4, files: Object.freeze(['sun', 'ind', 'atlas', 'verts']) });
// 這張圖用不用：where＝false 都不用、true 每張都用、名單＝只有這幾張
export const covers = (where, map) => where === true || (Array.isArray(where) && where.includes(map));
// 這支裝置要不要用：網址加 ?bake=old 退回、?bake=new 再打開（記住，之後不用再加；做法同 odin-glass.mjs leanChoice）；沒選過就照 WORLD_PACK.on。
// 名稱尾巴的 2：預設關那一版（g8l-bake）記的選擇一律不算，不會有手機一直停在舊的（中控 12/25）
export function worldOn(search = globalThis.location?.search ?? '', store = null) {
  let q = null; try { q = new URLSearchParams(search).get('bake'); store ??= globalThis.localStorage; } catch { /* 沒有網址、不給存（無痕） */ }
  try { if (q === 'old' || q === 'new') store.setItem('g8l-bake2', q); else q = store.getItem('g8l-bake2'); } catch { /* 存不了：只照網址 */ }
  return q === 'new' || (q !== 'old' && WORLD_PACK.on);
}
// 城鎮質感（odin-gfx-look.mjs；使用者 12/25 看過對照圖：「新的很好，用新的就好了」）：預設開，只在 maps 這幾張生效——原廠標成城鎮的（rAthena npc/mapflag/town.txt）裡面有光影包的。世界樹也標了城鎮，但使用者還沒看過它的新樣子，先不放。
// 網址 ?look=old 整套退回舊畫面、?look=new 再打開、?look=sun,stone 只開幾件（記住，同 worldOn）。放在這裡：開場預載也要知道會用到光影包
export const LOOK_PACK = Object.freeze({ on: true, maps: Object.freeze(['prontera', 'izlude', 'geffen', 'payon', 'pay_arche']) });
export const PARTS = Object.freeze(['sun', 'tone', 'stone', 'depth', 'skill', 'lamp']), NONE = Object.freeze({ on: false });
export function lookOf(search = globalThis.location?.search ?? '', store = null) {
  let q = null; try { q = new URLSearchParams(search).get('look'); store ??= globalThis.localStorage; } catch { /* 沒有網址、不給存（無痕） */ }
  try { if (q !== null) store.setItem('g8l-look', q); else q = store.getItem('g8l-look'); } catch { /* 存不了：只照網址 */ }
  const some = q === 'town' || q === 'new' || (q === null && LOOK_PACK.on) ? PARTS : String(q ?? '').split(',').filter(k => PARTS.includes(k)); return some.length ? Object.freeze({ on: true, ...Object.fromEntries(some.map(k => [k, true])) }) : NONE;
}
export const worldOf = entry => { const w = entry?.world; return w?.v === 4 && WORLD_PACK.files.every(k => typeof w[k]?.file === 'string' && w[k].sha256) ? w : null; };
export const worldUrl = f => `${BAKE_ROOT}${f.file}?v=${String(f.sha256).slice(0, 12)}`; // 同 bakeImageUrl：內容換了網址就換
// 場景貼圖包（odin-map-textures.mjs；同日改成預設開）。同上：?tex=old 退回、?tex=new 再打開，記在這支裝置上
export const TEX_PACK = Object.freeze({ on: true });
export function texOn(search = globalThis.location?.search ?? '', store = null) {
  let q = null; try { q = new URLSearchParams(search).get('tex'); store ??= globalThis.localStorage; } catch { /* 沒有網址、不給存（無痕） */ }
  try { if (q === 'old' || q === 'new') store.setItem('g8l-tex2', q); else q = store.getItem('g8l-tex2'); } catch { /* 存不了：只照網址 */ }
  return q === 'new' || (q !== 'old' && TEX_PACK.on);
}
export const texLimit = gl => (gl?.getExtension('WEBGL_compressed_texture_astc') ? gl.getParameter(gl.MAX_TEXTURE_SIZE) : 0); // 收不收 ASTC；收的話一張最大多大

// 錨點換一次；不是恰好一處就回 null。
export function replaceOnce(source, anchor, replacement) {
  if (typeof source !== 'string') return null;
  const at = source.indexOf(anchor);
  if (at < 0 || source.indexOf(anchor, at + anchor.length) >= 0) return null;
  return source.slice(0, at) + replacement + source.slice(at + anchor.length);
}
const chain = (source, steps) => steps.reduce((s, [a, r]) => (s === null ? null : replaceOnce(s, a, r)), source);

// 淡調色（D）：亮部微暖、暗部微冷、飽和度 +8%、一點 S 曲線；uG211Grade＝0 回原色。R5：S 曲線 0.15→0.05、亮部暖色 1.04→1.02（世界樹亮沙地 +6.9% 超過 ±5%）。
// R6：最後乘時段色（uG211TintD＝色−1，預設 0＝原色；uniform 沒設過也不會變黑）。
const GRADE = [
  'uniform float uG211Grade; uniform vec3 uG211TintD; uniform float uG211Gray; float g211GrayK = 1.0;',
  'vec3 g211Grade(vec3 c) {',
  '  c = mix(c, vec3(dot(c, vec3(0.2126, 0.7152, 0.0722))) * vec3(0.95, 0.98, 1.04), uG211Gray * g211GrayK); // R10 陰雨天：降飽和、偏灰（燈光照到的地方不灰，g211GrayK）',
  '  if (uG211Grade <= 0.0) return c * (vec3(1.0) + uG211TintD);',
  '  float l = dot(c, vec3(0.2126, 0.7152, 0.0722));',
  '  vec3 g = mix(vec3(l), c, 1.08) * mix(vec3(0.97, 0.99, 1.04), vec3(1.02, 1.0, 0.95), smoothstep(0.15, 0.85, l));',
  '  g = clamp(g, 0.0, 2.0); g = mix(g, g * g * (3.0 - 2.0 * g), 0.05 * step(g, vec3(1.0)));',
  '  return mix(c, g, uG211Grade) * (vec3(1.0) + uG211TintD); // R10：上限 1→2，夜裡除掉時段色的燈光／窗光乘回 tint 後才不被截暗（白天 tint＝1，超過 1 的照樣被畫面截在 1）',
  '}',
].join(NL);

const CLOUD = [
  'uniform sampler2D uG211Noise; uniform vec4 uG211Cloud; // (一朵雲遮多少, 每格幾張表, 位移 x, 位移 y)',
  'float g211Cloud(vec2 xz) { return 1.0 - uG211Cloud.x * texture(uG211Noise, xz * uG211Cloud.y + uG211Cloud.zw).r; } // 濃淡表：odin-gfx.mjs cloudTable',
].join(NL);
// 雲影（D）＋離線烘焙光（A），地面與新影子共用。uG211Cloud＝(強度, 尺度, 位移 x, 位移 y)；uG211Sun／uG211Sky 已乘仰角與亮度倍率。
export const LIGHT = [
  'uniform float uG211On; uniform float uG211HasBake;',
  CLOUD,
  'uniform sampler2D uG211Bake;',
  'uniform vec4 uG211Rect; uniform vec3 uG211Sun; uniform vec3 uG211Sky; uniform float uG211Comp;',
  'vec3 g211Bake(vec2 xz) { vec3 b = texture(uG211Bake, (xz - uG211Rect.xy) / uG211Rect.zw).rgb; return vec3(b.rg, b.b * 2.0); } // b: 局部亮度倍率',
].join(NL);

// R6 點光源（夜燈、原廠 RSW 光源、玩家火把、技能以外的會動的光）：世界座標的球形衰減，地面與模型共用。uG211Ln＝0 時不加。
export const MAX_LIGHTS = 12;
export const POINT = [
  `uniform vec4 uG211Lp[${MAX_LIGHTS}]; uniform vec4 uG211Lc[${MAX_LIGHTS}]; uniform int uG211Ln; uniform vec4 uG211Lava; // uG211Lava：火口位置、火光強弱（0＝沒有）`,
  'vec3 g211Lights(vec3 p) {',
  '  vec3 s = vec3(0.0);',
  `  for (int i = 0; i < ${MAX_LIGHTS}; i++) { if (i >= uG211Ln) break; vec3 d = p - uG211Lp[i].xyz; float a = clamp(1.0 - dot(d, d) / (uG211Lp[i].w * uG211Lp[i].w), 0.0, 1.0); s += uG211Lc[i].rgb * a * a; }`,
  '  if (uG211Lava.w > 0.0) { vec3 n = cross(dFdx(p), dFdy(p)); s += vec3(0.52, 0.135, 0.02) * uG211Lava.w * (0.1 + 0.75 * max(dot(n / max(length(n), 1e-6), normalize(uG211Lava.xyz - p)), 0.0)) / max(vec3(1.0) + uG211TintD, vec3(0.25)); }',
  '  return min(s, vec3(0.9) / max(vec3(1.0) + uG211TintD, vec3(0.25))); // 很多盞疊在一起也不過曝；R10：上限算在乘完時段色之後（夜裡 tint 很暗，燈光已先除掉它）',
  '}',
].join(NL);

// 雨 R4 水窪（三方比勝者，PLAN／REPORT「水窪」節）：水位 uG211Pud.x 淹過地面起伏（雜訊 G 通道）的地方是水，在地面著色器每個像素算（原廠 RainWeather.fs 每個水窪
// 一次 draw call、CPU 逐滴找最近水窪）。只積在平地：崖面、斜坡、河床、岸邊浸水的一截都沒有（PUDDLE_FLAT）。長相（使用者 12/25「水窪很醜」；中控 12/29「不要像發亮的煙，要像薄水面：暗一點、淡淡映天、邊緣柔、沒有白色描邊」）：
//   - 斜看（視線和地面 14.5 度以內）：地面變深，上面照鏡子看到的方向讀一次那張間接光小圖——開闊＝天色、屋邊＝暗、燈旁邊帶一點暖光；腳邊透、越遠越映天（真正的眼睛位置 uG211Eye，從 modelView 反推；
//     原廠傳的 Camera.position 是負的主角座標，不是眼睛，Camera.js:280-282）；
//   - 從上面看（30 度以上，平常的鏡頭就是）：地面留五成七、蓋一層淡淡的天色，和旁邊的濕地差不多亮或略暗，石頭看得到；外圈泡濕的一截只有變深。兩種角度中間漸變；
//   - 兩種角度都淡淡映著雲：同一張起伏圖放大二十幾倍來讀（雲影 R 有硬邊，映出來像迷彩），跟著雲影的風慢慢漂。以前從上面看的亮邊與波光拿掉（就是那圈白描邊）；
//   - 水面的圈只有雨打出來的雙環（odin-gfx-rain.mjs，同一張起伏圖、同一條平地規則）；以前這裡每個像素再算兩層小圈，占水窪一半以上的錢。
// g211Keep 只能是一個數：分紅綠藍三個，要一路留到最後的數多兩個，實測整片地面（沒下雨也是）慢 1% 以上；顏色只調水面的光。
// 頂點：這一點的起伏要多高，水才淹得到（vG211Need）＝水位的門檻＋斜坡、水邊扣的（同 odin-gfx-rain.mjs puddleMask、puddleDip）。面都不大，在頂點算好，片段只減一次
export const PUDDLE_NEED = `uniform vec4 uG211Pud; out float vG211Need; float g211Need(vec3 p, vec3 n) { return mix(${PUDDLE_LEVEL.dry.toFixed(2)}, ${PUDDLE_LEVEL.full.toFixed(2)}, min(1.0, uG211Pud.x)) + ${PUDDLE_FLAT.slope.toFixed(1)} * (1.0 - abs(n.y)) + max(0.0, p.y - uG211Pud.y); }`;
const PUDDLE_SHADE = [
  'in vec3 vG211Pos; uniform vec4 uG211Pud; uniform vec3 uG211Eye; in float vG211Need; // 水窪四個數（odin-gfx-rain.mjs puddleGive）、眼睛世界座標、這裡的起伏要多高才淹得到',
  'float g211Low = 0.0; vec3 g211Mirror(vec2 xz) { return uG211Sky * 0.7; } // g211Low：這一點的地面貼圖多暗（石縫）；g211Mirror：往那裡看到的光。沒有光影包（草原、森林）不知道哪裡有樹，天色只拿七成，夜裡才不會發亮；有光影包時讀小圖（odin-gfx-world-glsl.mjs）',
  'float g211Keep = 1.0; vec3 g211Sheen = vec3(0.0); // 水窪裡地面留幾成、上面再加多少光',
  'void g211Puddle(vec3 L) { // L：這裡的燈光。只讀不改：改了要跨過整段判斷留著，不下雨的時候整片地面也慢 0.7%',
  `  float h = textureLod(uG211Noise, vG211Pos.xz * ${PUDDLE_UV}, 0.0).g - vG211Need; if (h < -0.07) return; // h：這一點比水位高多少（越高水越深）。連石縫都淹不到（g211Low 最多 0.07）的到這裡結束：崖面、河床和大部分地面`,
  '  vec3 e = normalize(uG211Eye - vG211Pos); float up = abs(e.y), fr = 1.0 - up, top = clamp(up * 4.0 - 1.0, 0.0, 1.0); fr *= fr * fr; // fr：俯看 0、斜看變亮（原廠 :36 是 pow 3.5）；top：從上面看幾成',
  `  float pud = smoothstep(0.0, ${PUDDLE_LEVEL.edge.toFixed(2)}, h + g211Low * (1.0 - 0.65 * top)) * min(1.0, uG211Pud.x * 4.0), water = clamp(pud * 2.4 - 0.8, 0.0, 1.0); // 暗的地方（石縫）先積水，邊緣才不是一條平滑的線；從上面看少吃一點，不然石縫裡會有碎點。water：從上面看，泡濕的邊以內才是水面`,
  '  g211Keep = 1.0 - mix(0.68 * pud * (2.0 - pud), 0.14 * clamp(h * 14.0 + 1.0, 0.0, 1.0) + 0.29 * water, top); if (pud <= 0.1) return; // 最外圈只有變深，往裡才開始反光',
  '  float sky = textureLod(uG211Noise, (vG211Pos.xz - e.xz * (60.0 / (up + 0.35))) * vec2(0.006, 0.0048) + uG211Cloud.zw, 0.0).g; // 映在水裡的雲（很遠：鏡頭走一格，它在地上跟著滑六成，才像映上去的），隨風慢慢漂。位移的倍率要整數：雲繞一圈回 0 才接得上',
  '  vec3 m = uG211Sky * (0.7 + 0.35 * uG211TintD.r); if (top < 1.0) m = mix(g211Mirror(vG211Pos.xz - e.xz * (4.0 / max(up, 0.2))), m, top); // 斜看：視線在水面彈起、升到約 4 格高（燈、屋簷）時走到哪裡，就拿那裡的光。從上面看：七成天色，夜裡再收一點',
  '  vec3 w = (m * 0.9 + 0.03) * mix((uG211Pud.z + uG211Pud.w * fr) * (0.4 + 1.2 * sky), 0.05 + 0.25 * sky, top) + L * (0.4 * fr - 0.08); w *= 1.0 + vec3(-0.13, 0.0, -0.03) * max(0.0, 1.0 + 1.5 * uG211TintD.r); // 白天少一點紅：天色偏紫，疊在棕色的地上會發紫；夜裡時段色已經偏藍，收起來',
  '  g211Sheen = w / (1.0 + dot(w, vec3(0.3))) * mix(pud * pud, water, top); // 除：燈旁邊不會亮成一片、看不到地磚。燈光那一項從上面看是負的：水底下的地面也暗一點，不會比旁邊亮',
  '}',
].join(NL);

// 地面：原廠 textureSample.rgb *= lightmap.a（Ground.fs）換成「太陽×可見度×雲＋天空×可見度」；沒有烘焙檔的地圖只疊雲影。
const GROUND_SHADE = [
  'uniform float uG211Wet; vec3 g211L = vec3(0.0);',
  'vec3 g211Shade(float a) {',
  '  if (uG211On < 0.5) return vec3(a);',
  '  g211L = g211Lights(vG211Pos); g211GrayK = 1.0 - clamp(max(g211L.r, max(g211L.g, g211L.b)) * 3.0, 0.0, 1.0);',
  // R10（中控 12/10：雨天地面要濕）：整片變深 26%，雜訊圖固定位置取出的水窪再深 12%、帶一點天空的灰藍反光，燈光也映在水窪裡；乾的時候（uG211Wet＝0）全是 0
  // R4：水窪改成水位淹起伏（PUDDLE_SHADE）
  '  if (uG211Pud.x > 0.0) g211Puddle(g211L); // 乾地不讀起伏圖（水位整個畫面同一個值）',
  '  float cl = g211Cloud(vG211Pos.xz), wet = (1.0 - 0.26 * uG211Wet) * g211Keep;',
  '  if (uG211HasBake < 0.5) return vec3(a * mix(1.0, cl, 0.6) * uG211Comp) * wet + g211L;',
  '  vec3 s = g211Bake(vG211Pos.xz);',
  `  return max((uG211Sun * s.r * cl + uG211Sky * s.g) * s.b, vec3(a * ${BAKE_FLOOR.toFixed(2)})) * wet + g211L;`,
  '}',
  // R9（火把在淺色石板上過曝成白圈、在深色草地上又看不到）：被點光源照到、又接近過曝的像素，三色等比往下壓（保住火光的橘色，不洗成白）。
  // 只看這一格有沒有點光源（g211L）：白天、沒燈的地方算式和 R8 相同；照到的程度越淡壓得越少，光圈邊緣不會有一圈接縫。
  'vec3 g211Knee(vec3 c) { // R10：門檻看乘完時段色之後的亮度（夜裡燈光除掉了 tint）',
  '  vec3 t = max(vec3(1.0) + uG211TintD, vec3(0.25)); float k = clamp(max(g211L.r * t.r, max(g211L.g * t.g, g211L.b * t.b)) * 4.0, 0.0, 1.0); vec3 f = c * t; float m = max(f.r, max(f.g, f.b));',
  '  if (m <= 0.78) return c;',
  '  return mix(c, c * (0.78 + (m - 0.78) / (1.0 + (m - 0.78) * 3.0)) / m, k);',
  '}',
].join(NL);

// 地圖的邊（camera-polish 2）：狩獵沉浸會平視遠方（uG211Air＝1），一般俯視看不到的地圖外圈要接得上空氣；其他視角（0）照原廠逐像素相同。
//   外圈鋪的是原廠 BACKSIDE.BMP／BLACK.BMP（整張純黑＝這裡沒有地；167 張野外圖有 162 張）：離鏡頭 12～60 格淡成霧色，和地圖外的空氣是同一個顏色（近處的洞口照舊是黑的）。
//   uG211Blank＝那兩張在地面圖集裡的位置（voidCells），不看顏色：接縫會取樣到圖集裡隔壁的草地，看顏色會剩一排虛線。
//   「沒有地磚」的格子格色是 (0,0,0,0)，相鄰地磚的顏色與透明度往它內插：地面先畫、疊在清屏的黑上，平視時地圖邊是一條黑線——顏色除回透明度、不透明。
//   緊鄰「沒有地」的那一圈，做圖的人把格色塗黑（俯視時慢慢沒入黑暗；地圖外大片塗黑的也有）：平視時是一條黑線。格色越黑（g211Paint）同樣越淡進空氣。
//   uG211Deep（camera-polish 6）＝洞穴俯瞰飛多高（0～1）：算完光之後幾乎全黑的地面（通道外的岩壁頂、黑坑）不畫，露出後面的星雲；0＝照原廠。隨高度慢慢開，不會突然挖一個洞。
const AIR_EDGE = () => [ // 函式：SKY_AT 寫在下面
  'uniform float uG211Air, uG211Deep; uniform vec4 uG211Blank[2]; vec4 g211Tile = vec4(0.0); // g211Tile：原廠讀到的格色（main 開頭），地圖邊要用時不必再讀一次',
  'bool g211Blank(vec2 uv) { for (int i = 0; i < 2; i++) if (all(greaterThanEqual(uv, uG211Blank[i].xy)) && all(lessThan(uv, uG211Blank[i].zw))) return true; return false; }',
  SKY_AT, 'in float vG211Edge;', // vG211Edge（頂點算，EDGE_FADE）：離地圖邊 34 格內的地（水底也是）淡進霧，剩 6 格就全是霧（最外圈幾格原廠常常沒鋪，淡不滿會留一條外框線），圖外是同一層霧（odin-sky.mjs FAR）
  'float g211Paint(vec3 c) { return 1.0 - smoothstep(0.0, 0.6, max(c.r, max(c.g, c.b))); }',
].join(NL);
// 圖集第 i 張的範圍 [u0, v0, u1, v1]（排法同 Loaders/Ground.js:150-169；圖集長寬剛好，gen-odin-rbl-bundle GROUND_SWAPS）；沒有＝圖集外
export function voidCells(list, count) {
  const cols = Math.round(Math.sqrt(count)), w = 1 / cols, h = 1 / Math.ceil(Math.sqrt(count));
  return [0, 1].flatMap(k => { const i = list?.[k] ?? -1, u = i % cols, v = Math.floor(i / cols); return i < 0 ? [2, 2, 2, 2] : [u * w, v * h, (u + 1) * w, (v + 1) * h]; });
}
// 頂點：這裡的地淡進天邊幾成。邊外是海的那一段，露出水面的地不淡（使用者 12/29：遠處一塊白色平台、幾個白尖角）：背後是海、不是霧，淡了只剩一個白色剪影；水底照淡，才接得上圖外的海底；夠遠時圖外的海也已經是天邊的顏色，陸地就跟著淡
// 遠到完全變成霧色的東西（地、房子、樹、會動的模型）融進它背後那個位置的天空：地平線以下一律是天邊的顏色，往上照天空那條霧帶變回一般的霧色（odin-sky.mjs land，同一條算式）。
// 以前一律是一般的霧色，背後卻是漸層，輪廓全露出來（最多差 54 階）。看上去多高在頂點算。uG211Haze＝天邊的顏色、霧帶爬多高（0＝沒有這片天：俯視、洞穴、?sky=old，照原本的霧色）
const SKY_AT_VS = 'uniform vec4 uG211Haze; out float vG211Sky; float g211Sky(vec3 p) { if (uG211Haze.a <= 0.0) return 1.0; vec3 v = (uModelViewMat * vec4(p, 1.0)).xyz; return smoothstep(0.0, uG211Haze.a, -dot(v, uModelViewMat[1].xyz) / length(v)); }';
const SKY_AT = 'uniform vec4 uG211Haze; in float vG211Sky; vec3 g211Air(vec3 fog) { return mix(uG211Haze.rgb, fog, vG211Sky); }';
const INTO_SKY = 'vec3 uFogColor = g211Air(uFogColor);'; // 只在原廠那個大括號裡蓋掉同名的參數：混霧那一行一個字都不用動（海底 odin-undersea-glsl.mjs 還要認它）
const EDGE_FADE = [
  'uniform vec2 uG211Edge; uniform vec4 uG211Coast[16]; uniform float uG211Level; out float vG211Edge; // 地圖長寬；四個邊各 16 段：外面幾成是海（odin-sky.mjs borderMap）；水位（往下為正）',
  'float g211Shore(int s, float u) { float x = clamp(u * 16.0 - 0.5, 0.0, 15.0); int i = int(x), j = min(i + 1, 15); return mix(uG211Coast[s * 4 + i / 4][i % 4], uG211Coast[s * 4 + j / 4][j % 4], x - float(i)); }',
  'float g211Edge(vec3 p) { vec2 e = min(p.xz, uG211Edge - p.xz); float r = uG211Edge.x > 0.0 ? 1.0 - smoothstep(6.0, 34.0, min(e.x, e.y)) : 0.0, dry = clamp(uG211Level - p.y, 0.0, 1.0); if (r * dry <= 0.0) return r;',
  '  float wet = e.x < e.y ? g211Shore(p.x * 2.0 < uG211Edge.x ? 0 : 1, p.z / uG211Edge.y) : g211Shore(p.z * 2.0 < uG211Edge.y ? 2 : 3, p.x / uG211Edge.x); return r * (1.0 - dry * smoothstep(0.1, 0.6, wet) * (1.0 - smoothstep(80.0, 200.0, -(uModelViewMat * vec4(p, 1.0)).z))); }',
].join(NL);
export function injectGround(vs, fs) {
  const v = chain(vs, [
    ['out float vLightWeighting;', `out float vLightWeighting;${NL}out vec3 vG211Pos; ${PUDDLE_NEED}`],
    ['uniform vec3 uLightDirection;', `${SKY_AT_VS}${NL}${EDGE_FADE}${NL}uniform vec3 uLightDirection;`], // 都用到鏡頭的矩陣：要在它宣告之後
    ['vTextureCoord   = aTextureCoord;', `vTextureCoord   = aTextureCoord;${NL}    vG211Pos = aPosition; vG211Need = g211Need(aPosition, aVertexNormal); vG211Edge = g211Edge(aPosition); vG211Sky = g211Sky(aPosition);`],
    ['out vec2 vTextureCoord;', 'centroid out vec2 vTextureCoord;'], // 畫布有多重取樣時（電腦、玻璃關）地磚接縫不取樣到圖集隔壁那張：平視遠方時是一排虛線
  ]);
  const f = chain(fs, [
    ['in vec2 vTextureCoord;', 'centroid in vec2 vTextureCoord;'],
    ['vec3 posterize(vec3 c) {', `${GRADE}${NL}${LIGHT}${NL}${POINT}${NL}${PUDDLE_SHADE}${NL}${GROUND_SHADE}${NL}${AIR_EDGE()}${NL}vec3 posterize(vec3 c) {`],
    ['textureSample.rgb *= lightmap.a;', `g211Low = clamp(0.1 - 0.3 * textureSample.g, -0.07, 0.07);${NL}    textureSample.rgb *= g211Shade(lightmap.a);${NL}    textureSample.rgb = g211Knee(textureSample.rgb);${NL}    textureSample.rgb += g211Sheen;`],
    ['textureSample    *= texture( uTileColor, vTileColorCoord.st);', 'g211Tile = texture( uTileColor, vTileColorCoord.st); textureSample *= g211Tile;'],
    ['fragColor = textureSample;', `fragColor = textureSample;${NL}    if (max(fragColor.r, max(fragColor.g, fragColor.b)) < 0.07 * uG211Deep) discard;${NL}    if (uG211Air > 0.5) fragColor = vec4(fragColor.rgb / max(fragColor.a, 0.1), 1.0); // 見 AIR_EDGE${NL}    fragColor.rgb = g211Grade(fragColor.rgb);`],
    ['float fogFactor = smoothstep( uFogNear, uFogFar, depth );', `float fogFactor = smoothstep( uFogNear, uFogFar, depth );${NL}        if (uG211Air > 0.5) fogFactor = max(fogFactor, (g211Blank(vTextureCoord.st) ? 1.0 : vTileColorCoord.st == vec2(0.0) ? 0.0 : g211Paint(g211Tile.rgb)) * smoothstep(12.0, 60.0, depth)), fogFactor += (1.0 - fogFactor) * vG211Edge * smoothstep(12.0, 60.0, depth);${NL}        ${INTO_SKY}`], // 格色座標 (0, 0)＝側牆，沒有格色（原文同一個判斷）
  ]);
  return v && f ? { vs: v, fs: f } : null;
}

// R6 模型：風（頂點依離地高度擺）＋分類（植物／房屋／燈）。每個頂點的資料在一張小貼圖，用 gl_VertexID 取（Legacy 把整張圖的模型合成一個
// 緩衝、依貼圖合批畫，Models.js:136-157；gl_VertexID＝drawArrays 的 first＋i＝緩衝裡的頂點序號）。R＝離地高度×4（0＝不擺）、G＝分類。
// 分類由烘焙腳本離線依 RSM 名稱判斷（scripts/bake-odin-gfx-light.mjs sceneOf），執行時照貼圖名套到頂點（odin-gfx.mjs vertexTable）。
export const CLASS = Object.freeze({ SWAY: 1, BUILDING: 2, LAMP: 3 });
const MODEL_VS = [
  'uniform sampler2D uG211Vtx; uniform int uG211VtxW; uniform float uG211VtxOn; uniform vec4 uG211Wind; // 風向 xz、風力（含陣風）、秒',
  'out vec4 vG211Cls; // 分類、牆面程度（法線越水平越像牆：窗戶只在牆上）、窗戶表列號、這一段的編號（R7）',
  'vec3 g211Sway(vec3 p) {',
  '  vG211Cls = vec4(0.0, 1.0 - abs(aVertexNormal.y), 0.0, 0.0);',
  '  if (uG211VtxOn < 0.5) return p;',
  '  vec4 f = texelFetch(uG211Vtx, ivec2(gl_VertexID % uG211VtxW, gl_VertexID / uG211VtxW), 0) * 255.0;',
  '  vG211Cls.x = f.y; vG211Cls.zw = f.y > 1.5 ? f.xz : vec2(0.0); // 房屋：窗戶表列號、段號；燈：燈罩玻璃旗標',
  '  float h = abs(f.y - 1.0) < 0.5 ? f.x * 0.25 : 0.0; // 只有會擺的那一類；房屋的第一格是窗戶表列號（R7）',
  '  if (h <= 0.0 || uG211Wind.z <= 0.0) return p;',
  '  float ph = dot(p.xz, vec2(0.13, 0.09)), t = uG211Wind.w;',
  '  float bend = h * h / (h + 6.0) * 0.05 * uG211Wind.z; // 樹幹底部不動，越高擺越多',
  '  float sway = 0.55 + 0.45 * sin(t * 1.9 + ph) + 0.18 * sin(t * 3.7 + ph * 1.7);',
  '  vec2 d = uG211Wind.xy * bend * sway;',
  '  return p + vec3(d.x, 0.0, d.y);',
  '}',
].join(NL);
export function injectModelsVs(vs) {
  return chain(vs, [
    ['out vec3 vWorldPos;', `out vec3 vWorldPos;${NL}${MODEL_VS}`],
    ['uniform vec3 uLightDirection;', `${SKY_AT_VS}${NL}uniform vec3 uLightDirection;`],
    ['gl_Position     = uProjectionMat * uModelViewMat * vec4( aPosition, 1.0);', 'gl_Position     = uProjectionMat * uModelViewMat * vec4( g211Sway(aPosition), 1.0); vG211Sky = g211Sky(aPosition);'],
  ]);
}
// 夜裡：窗戶透暖光、燈罩發光（燈的亮色像素）。uG211Night＝(夜的程度, 亮窗比例, 這一晚的種子, 燈罩亮度)。
// R7（藝術審查 B2）：窗戶改逐扇標記——烘焙時在房屋貼圖上找出窗的矩形（manifest scene.windows），矩形裡整片換成暖光（玻璃越暗越亮、窗格稍暗，
// 看得出窗格）、矩形外一圈淡淡的暈；亮不亮用（這一段模型、第幾扇、這一晚）雜湊 → 同一扇窗同一晚固定，深夜比例降低就有一部分熄燈。
const MODEL_FS = [
  'in vec4 vG211Cls; uniform vec4 uG211Night; uniform highp sampler2D uG211Win;',
  'vec3 g211Emit(vec3 tex, vec3 lit, vec2 uv) {',
  '  if (uG211Night.x <= 0.0) return lit;',
  '  vec3 inv = 1.0 / max(vec3(1.0) + uG211TintD, vec3(0.25)); // R10：窗光、燈罩是自發光，不跟著夜色變暗（最後 g211Grade 乘回 tint）',
  '  int cls = int(vG211Cls.x + 0.5);',
  '  float l = dot(tex, vec3(0.2126, 0.7152, 0.0722));',
  `  if (cls == ${CLASS.BUILDING}) {`,
  '    int row = int(vG211Cls.z + 0.5) - 1;',
  '    if (row < 0 || vG211Cls.y < 0.55) return lit;',
  '    vec2 p = uv - floor(uv) * step(1.0001, uv) - floor(uv) * step(uv, vec2(-0.0001));',
  '    float glow = 0.0, halo = 0.0;',
  '    for (int k = 0; k < 6; k++) {',
  '      vec4 r = texelFetch(uG211Win, ivec2(k, row), 0);',
  '      if (r.z <= r.x) break;',
  '      float on = step(fract(sin(vG211Cls.w * 12.9898 + float(k) * 78.233 + uG211Night.z * 91.7) * 43758.5453), uG211Night.y);',
  '      vec2 c = (r.xy + r.zw) * 0.5, hs = (r.zw - r.xy) * 0.5, d = abs(p - c) - hs;',
  '      float out_ = length(max(d, 0.0)), m = min(hs.x, hs.y);',
  '      float sd = out_ + min(max(d.x, d.y), 0.0);',
  '      glow = max(glow, on * (1.0 - smoothstep(-0.008, -0.003, sd))); // 往內收一點：矩形邊上的暗描邊不亮',
  '      halo = max(halo, on * (1.0 - smoothstep(0.0, max(m * 1.6, 0.02), out_)) * step(0.0, max(d.x, d.y)));',
  '    }',
  '    vec3 warm = vec3(1.0, 0.74, 0.42);',
  '    float cool = smoothstep(0.02, 0.1, max(tex.g, tex.b) - tex.r) * (1.0 - smoothstep(0.45, 0.6, l));',
  '    float pane = max(1.0 - smoothstep(0.18, 0.42, l), cool); // 矩形裡只有玻璃（暗或偏青藍）亮；窗框、窗台照原色只帶一點暖',
  '    vec3 glass = warm * (1.05 + 0.3 * (1.0 - l)) * inv;',
  '    float k = glow * uG211Night.x; g211GrayK = 1.0 - k; // R10：亮著的窗不被陰雨洗灰',
  '    return mix(lit * (1.0 + vec3(0.35, 0.2, 0.05) * k * (1.0 - pane)), glass, k * pane * 0.95) + warm * tex * halo * uG211Night.x * 0.6 * inv;',
  '  }',
  `  if (cls == ${CLASS.LAMP}) {`,
  '    vec3 lamp = vec3(1.0, 0.78, 0.45); g211GrayK = 1.0 - min(1.0, uG211Night.w);',
  '    if (vG211Cls.z > 0.5) return mix(lit, lamp * (1.05 + 0.35 * l) * inv, min(1.0, uG211Night.w * 1.05)); // R7 燈罩玻璃：整片亮起來',
  '    return lit + lamp * inv * smoothstep(0.5, 0.78, l) * uG211Night.w;',
  '  }',
  '  return lit;',
  '}',
].join(NL);
export function injectModels(fs) {
  return chain(fs, [
    ['void main(void) {', `${GRADE}${NL}${CLOUD}${NL}uniform float uG211CloudComp;${NL}${POINT}${NL}${MODEL_FS}${NL}${SKY_AT}${NL}void main(void) {`],
    ['float fogFactor = smoothstep( uFogNear, uFogFar, depth );', `float fogFactor = smoothstep( uFogNear, uFogFar, depth );${NL}\t\t${INTO_SKY}`],
    ['vec3 color = ((uLightMapUse', `vec3 g211Base = textureSample.rgb;${NL}\tvec3 color = ((uLightMapUse`],
    ['textureSample.rgb *= clamp(uLightEnv, 0.0, 1.0);', `textureSample.rgb *= clamp(uLightEnv, 0.0, 1.0);${NL}\ttextureSample.rgb *= mix(1.0, g211Cloud(vWorldPos.xz), 0.6) * uG211CloudComp; // 房屋、樹和旁邊的地一起進出雲影${NL}\ttextureSample.rgb = g211Emit(g211Base, textureSample.rgb + g211Base * g211Lights(vWorldPos) * 0.6, vTextureCoord.st);`],
    ['fragColor = textureSample;', `fragColor = textureSample;${NL}\tfragColor.rgb = g211Grade(fragColor.rgb);`],
  ]);
}

// 角色（C）：迎光邊緣光＋受光面。2D 精靈沒有立體資訊，由輪廓推：往太陽方向（螢幕上）走幾個貼圖像素就出了輪廓＝這一點面向太陽。
// uG211Rim＝(太陽在螢幕上的方向 x, y（y 向上）, 邊緣光強度, 受光面強度)；兩個強度都是 0 時整段跳過（原廠算式）。每個角色自己的方向與顏色由頂點著色器給（SPRITE_ACTOR g211Rim）。
// 方向換到這一格貼圖的座標用 dFdx／dFdy（左右翻轉、旋轉的精靈也對）；取樣的透明度判定和 SpriteBatch.fs 自己的 bilinearSample 同一套（調色盤 0＝透明）。
const SPRITE_LIGHT = [
  'flat in vec4 vG211Rim; flat in vec3 vG211RimColor;',
  'vec2 g211FrameSize() {',
  '  if (abs(vSource.z + 1.0) > 0.5) return floor((vUV.zw - vUV.xy) * (vSource.x > 0.5 ? uIndexAtlasSize : uTextSize * 0.5) + 0.5);',
  '  if (vSource.x > 1.5) return max((vUV.zw - vUV.xy) * vec2(textureSize(uRGBAAtlas, 0).xy), vec2(1.0));',
  '  return max((vUV.zw - vUV.xy) * vec2(textureSize(uDiffuse, 0)), vec2(1.0));',
  '}',
  'float g211Alpha(vec2 uv, vec2 size) {',
  '  if (uv.x < 0.0 || uv.y < 0.0 || uv.x > 1.0 || uv.y > 1.0) return 0.0;',
  '  if (abs(vSource.z + 1.0) > 0.5) return fetchIndex(uv, size, floor(vUV.xy * (vSource.x > 0.5 ? uIndexAtlasSize : uTextSize * 0.5) + 0.5)) == 0.0 ? 0.0 : 1.0;',
  '  if (vSource.x > 1.5) return texture(uRGBAAtlas, vec3(toTexture(uv), vSource.y)).a;',
  '  return texture(uDiffuse, toTexture(uv)).a;',
  '}',
  'vec4 g211Sprite(vec4 s, vec2 uv, vec2 duv) {',
  '  if (vG211Rim.z + vG211Rim.w <= 0.0) { if (vG211Rim.w < 0.0) s.a *= 1.4 * (1.0 - smoothstep(0.25, 1.0, length(uv * 2.0 - 1.0))); return s; } // w＜0＝腳下圓影：柔邊（原廠是硬邊的橢圓）',
  '  vec3 c = s.rgb;',
  '  vec2 size = g211FrameSize();',
  '  vec2 d = duv * size; float dl = length(d);',
  '  if (dl < 1e-6) return s;',
  '  vec2 t = d / dl / size; // one texel toward the sun',
  '  float rim = max(1.0 - g211Alpha(uv + t * 1.5, size), (1.0 - g211Alpha(uv + t * 3.0, size)) * 0.55);',
  '  float side = g211Alpha(uv - t * 6.0, size) - g211Alpha(uv + t * 6.0, size);',
  '  float l = dot(c, vec3(0.2126, 0.7152, 0.0722));',
  '  return vec4(c * (1.0 + vG211Rim.w * side) + vG211RimColor * rim * vG211Rim.z * (0.35 + 0.65 * l), s.a);',
  '}',
].join(NL);

// 人物融進場景（使用者 12/23：先以人物為主、便宜、一眼有感）。全部在頂點著色器（一張圖 4 個點），片段著色器的指令與取樣次數不變：
//   g211Tone：原廠每個角色一個亮度（vShadow）改成一組顏色。色相偏移藏在同一個 float 的低位（odin-gfx.mjs packTone），不加欄位；沒解的著色器讀到的還是原本的亮度（差 ≤ 1/128）。
//   g211Rim：亮邊朝這個角色身上最強的那盞光。各盞照到的亮度平方當權重、和太陽一起平均：走近走遠、點亮熄滅都連續，兩盞勢均力敵時先變淡再換邊，不會跳。
//   g211Lay：原廠腳下圓影是面向鏡頭的小圖，下半截插進地面被切成一條直邊；改成平放在地上、深度往鏡頭拉一點（同 odin-actor-shadow.mjs LAY_VS）。原廠只有圓影的層序是 -1（EntityRender.js:372）。
// uG211Look＝(染色幾成, 圓影多濃（0＝原廠畫法）, 亮邊跟燈火幾成, 太陽月亮的權重)
const SPRITE_ACTOR = [
  'flat out vec3 vShadow; flat out vec4 vG211Rim; flat out vec3 vG211RimColor;',
  'uniform vec4 uG211Look; uniform vec4 uG211Rim; uniform vec3 uG211RimColor; uniform vec4 uG211RimLamp; // uG211RimLamp＝(燈火的邊緣光, 受光面強度, 圓影要不要柔邊, 0)',
  `uniform vec4 uG211Lp[${MAX_LIGHTS}]; uniform vec4 uG211Lc[${MAX_LIGHTS}]; uniform int uG211Ln;`,
  'vec3 g211Tone(float v) {',
  '  if (uG211Look.x <= 0.0) return vec3(v);',
  '  float n = floor(v * 256.0), t = (v * 256.0 - n) * 16384.0, r = floor(t / 128.0), b = t - r * 128.0; // 兩個 7 位元、有正負（64～127＝負），一階 1/256',
  '  r = (r - 128.0 * step(64.0, r)) / 256.0; b = (b - 128.0 * step(64.0, b)) / 256.0;',
  '  return n / 256.0 * (1.0 + uG211Look.x * vec3(r, -(0.2126 * r + 0.0722 * b) / 0.7152, b)); // 綠色補回來：亮度不變，只動色相',
  '}',
  'void g211Rim(vec3 at) {',
  '  vG211Rim = uG211Rim; vG211RimColor = uG211RimColor;',
  '  if (uG211Ln == 0) return;',
  '  vec2 d = vec2(0.0); vec3 c = vec3(0.0); float s = 1e-6;',
  `  for (int i = 0; i < ${MAX_LIGHTS}; i++) { if (i >= uG211Ln) break; vec3 r = uG211Lp[i].xyz - at; float a = clamp(1.0 - dot(r, r) / (uG211Lp[i].w * uG211Lp[i].w), 0.0, 1.0), q = dot(uG211Lc[i].rgb, vec3(0.2126, 0.7152, 0.0722)) * a * a; q *= q; d += q * (mat3(uModelViewMat) * r).xy / max(length(r), 0.01); c += q * uG211Lc[i].rgb; s += q; }`,
  '  float k = s * uG211Look.z / (s * uG211Look.z + uG211Look.w); vec2 e = mix(uG211Rim.xy, d / s, k); float n = length(e);',
  '  vG211Rim = vec4(e / max(n, 1e-4), mix(uG211Rim.zw, uG211RimLamp.xy * min(1.0, sqrt(s) * 1.6), k) * min(1.0, n * 1.8));',
  '  vG211RimColor = mix(uG211RimColor, c / max(max(c.r, max(c.g, c.b)), 1e-4), k);',
  '}',
  'vec4 g211Lay(vec2 p) {',
  '  mat4 m = uModelViewMat; vec2 r = vec2(m[0].x, m[2].x), f = vec2(m[0].y, m[2].y); // 畫面的右、上在地上的方向',
  '  vec2 g = aPositionZIndex.xy + 0.5 + r / max(length(r), 0.01) * p.x + f / max(length(f), 0.01) * p.y * 1.3; // 1.3＝1／sin(50°)：平常的俯角下和原廠圖一樣高',
  '  vec4 v = m * vec4(g.x, -aPositionZIndex.z, g.y, 1.0), o = uProjectionMat * v, n = uProjectionMat * vec4(v.xy, v.z + 0.4, 1.0);',
  '  o.z = n.z / n.w * o.w; return o;',
  '}',
].join(NL);
// 衣服變濕、小腿沾沙（odin-gfx-touch.mjs；?touch=old 沒有）：濕＝顏色往自己的平方靠（深色更深、亮色幾乎不動，臉和衣服認得出來），沙＝離腳底一格以內偏沙色。uG211Wear＝(濕, 沙, 0, 0)
const SPRITE_WEAR = ['in float vG211Up; uniform vec4 uG211Wear;', 'vec3 g211Wear(vec3 c) { if (vG211Up > 50.0) return c; c = mix(c, c * c, 0.3 * uG211Wear.x); return mix(c, vec3(0.95, 0.8, 0.56) * (0.3 + 0.8 * dot(c, vec3(0.2126, 0.7152, 0.0722))), uG211Wear.y * (1.0 - smoothstep(0.05, 0.95, vG211Up))); }'].join(NL);
// 角色受光（使用者 12/25）：光從哪一側來，那一側亮、背光那一側暗。方向圖與貼圖怎麼來在 odin-actor-relief.mjs；開關關著就不注入，著色器文字和以前一樣。
//   頂點：這個角色的光從哪來、多強、什麼顏色，算一次。亮度平方當權重：最強的那盞說了算，走近走遠都連續；兩邊各一盞就互相抵掉，不會亂（和 g211Rim 同一個規矩）。沒有側光＝0，片段照走原本那條路。
//   片段：每點多讀一次方向圖；原本由輪廓推受光面要讀的兩次省掉。
// uG211Sun＝太陽月亮在鏡頭座標的方向 × 強度；uG211Lit＝(主角, 其他玩家, 怪與 NPC 各開幾成, 前面幾盞是技能的光)。aSource.y 的小數＝這張圖備好幾成（0～0.4），玩家的整數＝是不是主角
const RELIEF_VS = [
  'flat out vec4 vG211Lit; flat out vec3 vG211LitColor; uniform vec4 uG211Sun; uniform vec4 uG211Lit;',
  'void g211Lit(vec3 at, float turn) {',
  '  vG211Lit = vec4(0.0); vG211LitColor = vec3(1.0);',
  '  float w = fract(aSource.y) * 2.5 * (aSource.x > 0.5 ? uG211Lit.z : aSource.y >= 1.0 ? uG211Lit.x : uG211Lit.y); if (w < 0.004) return;',
  '  float k = uG211Sun.w * uG211Sun.w, sum = k, flash = 0.0; vec3 v = uG211Sun.xyz * k, c = uG211RimColor * k;',
  `  for (int i = 0; i < ${MAX_LIGHTS}; i++) { if (i >= uG211Ln) break; vec3 r = uG211Lp[i].xyz - at; float a = clamp(1.0 - dot(r, r) / (uG211Lp[i].w * uG211Lp[i].w), 0.0, 1.0); a *= a; bool own = float(i) < uG211Lit.w; float q = dot(uG211Lc[i].rgb, vec3(0.2126, 0.7152, 0.0722)) * a * (own ? 4.0 : 1.0); if (own) flash += q * q; v += normalize(mat3(uModelViewMat) * r) * q * q; c += uG211Lc[i].rgb * a * q; sum += q * q; }`,
  '  float n = length(v); if (n < 1e-5) return; flash /= sum; v *= (1.0 + 0.5 * flash) / n; n /= sqrt(sum); // 技能是一瞬間的光，比手上的火把亮：受光面再亮一點',
  '  float s = sin(turn), o = cos(turn); v.xy = vec2(o * v.x + s * v.y, o * v.y - s * v.x) * sign(aOffsetSize.zw); // 轉回這張圖自己的方向（左右翻、旋轉的圖也對）',
  '  vG211Lit = vec4(v, w * n / (n + 0.28) * mix(0.7, 1.0, flash)); // 路燈、火把、太陽七成，技能全開',
  '  vG211LitColor = mix(vec3(1.0), c / max(dot(c, vec3(0.2126, 0.7152, 0.0722)), 1e-4), 0.3);',
  '}',
].join(NL);
const RELIEF_FS = [
  'flat in vec4 vG211Lit; flat in vec3 vG211LitColor; uniform highp sampler2DArray uG211Relief; uniform highp sampler2DArray uG211Relief4; // 索引圖集、彩色圖集（少數怪，像波利）各一張',
  'vec3 g211Relief(vec3 c, vec2 uv) {',
  '  vec2 e; float soft; // soft：背光時少暗幾成',
  '  if (vSource.x > 0.5) { bool four = vSource.x > 1.5; vec2 one = 1.0 / (four ? vec2(textureSize(uRGBAAtlas, 0).xy) : uIndexAtlasSize); vec3 p = vec3(clamp(toTexture(uv), vUV.xy + one, max(vUV.xy + one, vUV.zw - one)), floor(vSource.y + 0.5)); e = four ? textureLod(uG211Relief4, p, 0.0).rg : textureLod(uG211Relief, p, 0.0).rg; soft = 0.3 * (1.0 - smoothstep(0.25, 0.55, uv.y)); } // 怪不知道頭在哪：上半截少暗一點',
  '  else { vec2 all = vec2(textureSize(uDiffuse, 0)), own = vec2(all.x, floor(vUV.w * all.y + 0.5)); vec3 r = textureLod(uDiffuse, (clamp(uv * own * 0.5, vec2(0.5), ceil(own * 0.5) - 0.5) + vec2(0.0, own.y + 1.0)) / all, 0.0).rgb; e = r.rg; soft = r.b; } // 玩家：方向圖接在合成圖下面',
  '  e = e * 2.0 - 1.004; float d = max(0.0, dot(vec3(e, sqrt(max(0.0, 1.0 - dot(e, e)))), vG211Lit.xyz) * 0.5 + 0.5); // 柔和過渡：直接切在 0 會在圓身體中間留一條硬線',
  '  vec3 g = vG211Lit.w * (1.2 * d * d * vG211LitColor - RELIEF_DARK);',
  '  return c * (1.0 + min(g, 0.0) * (1.0 - soft) + max(g, 0.0) * min(1.0, 4.0 - 4.0 * soft) * (1.0 - 0.75 * max(c.r, max(c.g, c.b)))); // 越白加得越少：臉、白甲、劍不過曝',
  '}',
].join(NL).replace('RELIEF_DARK', '0.36');
export function injectSpriteBatch(vs, fs, relief = false, wear = false) {
  const v = chain(vs, [
    ['flat out float vShadow;', ''],
    ['void main(void) {', `${SPRITE_ACTOR}${NL}${wear ? `out float vG211Up;${NL}` : ''}void main(void) {`],
    ['vShadow = aAngleDepthShadowCap.z;', `${wear ? `vG211Up = aPositionZIndex.w == -1.0 ? 99.0 : position.y + 0.2;${NL}    ` : ''}vShadow = g211Tone(aAngleDepthShadowCap.z); g211Rim(vec3(aPositionZIndex.x + 0.5, -aPositionZIndex.z - 1.0, aPositionZIndex.y + 0.5));${NL}    if (aPositionZIndex.w == -1.0) { vG211Rim = vec4(0.0); if (uG211Look.y > 0.0) { gl_Position = g211Lay(position.xy); vColor.a *= uG211Look.y; vG211Rim.w = -uG211RimLamp.z; } }`],
  ]);
  const f = chain(fs, [
    ['flat in float vShadow;', 'flat in vec3 vShadow;'],
    ['void main(void) {', `${GRADE}${NL}${SPRITE_LIGHT}${NL}${wear ? `${SPRITE_WEAR}${NL}` : ''}void main(void) {${NL}    vec2 g211Duv = dFdx(vTextureCoord) * vG211Rim.x + dFdy(vTextureCoord) * vG211Rim.y;`],
    ['textureSample.rgb   *= vShadow;', `textureSample = g211Sprite(textureSample, vTextureCoord, g211Duv);${NL}    ${wear ? `textureSample.rgb = g211Wear(textureSample.rgb);${NL}    ` : ''}textureSample.rgb   *= vShadow;`],
    ['fragColor   = textureSample * vColor;', `fragColor   = textureSample * vColor;${NL}    fragColor.rgb = g211Grade(fragColor.rgb);`],
  ]);
  return !v || !f ? null : !relief ? { vs: v, fs: f } : { vs: chain(v, [
    ['void main(void) {', `${RELIEF_VS}${NL}void main(void) {`],
    ['if (aPositionZIndex.w == -1.0) { vG211Rim', `g211Lit(vec3(aPositionZIndex.x + 0.5, -aPositionZIndex.z - 1.0, aPositionZIndex.y + 0.5), angle); if (aPositionZIndex.w == -1.0) { vG211Lit = vec4(0.0); vG211Rim`],
  ]), fs: chain(f, [
    ['vec4 g211Sprite(vec4 s', `${RELIEF_FS}${NL}vec4 g211Sprite(vec4 s`],
    ['if (vG211Rim.z + vG211Rim.w <= 0.0) {', 'if (vG211Lit.w > 0.0) s.rgb = g211Relief(s.rgb, uv);' + NL + '  if (vG211Rim.z + vG211Rim.w <= 0.0) {'],
    ['float side = g211Alpha(uv - t * 6.0, size) - g211Alpha(uv + t * 6.0, size);', 'float side = 0.0, part = 1.0 - vG211Lit.w / 0.15; if (part > 0.0) side = min(1.0, part) * (g211Alpha(uv - t * 6.0, size) - g211Alpha(uv + t * 6.0, size)); // 有方向圖就不用推；側光很弱時兩種接著淡'],
  ]) };
}

// 新影子（取代原廠腳下圓影，Entity.hideShadow）：每個角色／怪物一片貼地的四邊形，沿太陽的反方向拉長；
// 形狀＝腳下橢圓＋往外漸細漸淡的身體，只遮「太陽」那一份光（和烘焙影子同色調），已在樹影裡或雲下就淡掉。
export const SHADOW_VS = [
  '#version 300 es',
  'in vec3 aPos; in vec3 aLocal;',
  'uniform mat4 uModelViewMat; uniform mat4 uProjectionMat; uniform float uCameraLatitude;',
  'out vec3 vLocal; out vec3 vG211Pos;',
  '// 貼地網格（odin-gfx.mjs shadowMesh）＋往鏡頭推一點深度：照原廠 MagicTarget.vs（gl_Position.z -= 0.02 / uCameraLatitude）',
  'void main() { vLocal = aLocal; vG211Pos = aPos; gl_Position = uProjectionMat * uModelViewMat * vec4(aPos, 1.0); gl_Position.z -= 0.02 / uCameraLatitude; }',
].join(NL);
export const SHADOW_FS = [
  '#version 300 es',
  'precision highp float;',
  'in vec3 vLocal; in vec3 vG211Pos; out vec4 o;',
  LIGHT,
  'void main() {',
  '  float u = vLocal.x, v = vLocal.y;',
  '  float core = 1.0 - smoothstep(0.3, 1.0, length(vec2(u * 2.8, v)));',
  '  float w = mix(0.85, 0.4, clamp(u, 0.0, 1.0));',
  '  float body = (1.0 - smoothstep(w * 0.5, w, abs(v))) * (1.0 - smoothstep(0.5, 1.0, u)) * smoothstep(-0.05, 0.1, u);',
  '  float shape = max(core, body * 0.85);',
  '  float cl = g211Cloud(vG211Pos.xz), frac = 0.5 * cl;',
  '  if (uG211HasBake > 0.5) { vec3 s = g211Bake(vG211Pos.xz); vec3 lw = vec3(0.2126, 0.7152, 0.0722);',
  '    float sun = dot(uG211Sun, lw) * s.r * cl, sky = dot(uG211Sky, lw) * s.g; frac = sun / (sun + sky + 1e-3); }',
  '  o = vec4(0.0, 0.0, 0.0, shape * frac * vLocal.z);',
  '}',
].join(NL);

// 技能光（C）：特效那一層的自發光（特效畫完減畫之前，1/4 解析），擴散成兩種範圍的光場：寬的照亮地面與角色、窄的當泛光。
export const QUAD_VS = ['#version 300 es', 'in vec2 aPosition; out vec2 vUv;', 'void main() { vUv = aPosition * 0.5 + 0.5; gl_Position = vec4(aPosition, 0.0, 1.0); }'].join(NL);
export const EMIT_FS = [
  '#version 300 es',
  'precision highp float; in vec2 vUv; out vec4 o; uniform sampler2D uBefore, uAfter;',
  'void main() { vec3 e = max(texture(uAfter, vUv).rgb - texture(uBefore, vUv).rgb, 0.0);',
  '  o = vec4(e * smoothstep(0.03, 0.12, max(e.r, max(e.g, e.b))), 1.0); }',
].join(NL);
// 新算法的亮度（FPS-10，odin-gfx-light.mjs redraw 那三塊小圖）：「加上去之後」減「原來」，和以前場景中途拍前後兩張相減是同一個公式。uScene＝畫完的場景。
// 原來的場景＝（畫完的 − 特效加的）÷ 透過來多少。亮到頂的、幾乎全擋住的那一點反推不出來，用旁邊的代替（越近算越重；地面在特效底下是連續的）。
export const EMIT_LATE_FS = [
  '#version 300 es',
  'precision highp float; out vec4 o; uniform sampler2D uLight, uScene;',
  'void main() { ivec2 size = textureSize(uLight, 0) / ivec2(3, 1), p = ivec2(gl_FragCoord.xy); vec4 e = texelFetch(uLight, p, 0);',
  '  vec3 paint = texelFetch(uLight, p + ivec2(size.x, 0), 0).rgb, left = texelFetch(uLight, p + ivec2(size.x * 2, 0), 0).rgb; o = vec4(0.0, 0.0, 0.0, 1.0);',
  '  if (e == o && left == vec3(1.0)) return; // 這一點沒有特效',
  '  vec3 c = textureLod(uScene, (vec2(p) + 0.5) / vec2(size), 0.0).rgb, was = clamp((c - e.rgb) / max(e.a, 0.05), 0.0, 1.0), lost = max(step(0.994, c), step(e.a, 0.05));',
  '  if (max(lost.r, max(lost.g, lost.b)) > 0.0) { vec3 sum = vec3(0.0), n = vec3(0.000001);',
  '    for (int i = 0; i < 16; i++) { float a = float(i) * 2.3999632, r = 2.0 + float(i * i) * 0.35; ivec2 q = clamp(p + ivec2(cos(a) * r, sin(a) * r), ivec2(0), size - 1);',
  '      vec4 f = texelFetch(uLight, q, 0); vec3 s = textureLod(uScene, (vec2(q) + 0.5) / vec2(size), 0.0).rgb, k = (1.0 - step(0.994, s)) * step(0.05, f.a) / (r * r); sum += clamp((s - f.rgb) / max(f.a, 0.05), 0.0, 1.0) * k; n += k; }',
  '    was = mix(was, sum / n, lost); }',
  '  vec3 l = max(min(was * e.a + e.rgb, 1.0) - was * left - paint, 0.0);',
  '  o.rgb = l * smoothstep(0.03, 0.12, max(l.r, max(l.g, l.b))); }',
].join(NL);
export const BLUR_FS = [ // glsl-fast-gaussian-blur 9-tap (MIT, Jam3), as odin-dof.mjs
  '#version 300 es',
  'precision highp float; in vec2 vUv; uniform sampler2D uTex; uniform vec2 uStep; out vec4 o;',
  'void main() { vec4 c = texture(uTex, vUv) * 0.2270270270;',
  '  c += (texture(uTex, vUv + uStep * 1.3846153846) + texture(uTex, vUv - uStep * 1.3846153846)) * 0.3162162162;',
  '  c += (texture(uTex, vUv + uStep * 3.2307692308) + texture(uTex, vUv - uStep * 3.2307692308)) * 0.0702702703;',
  '  o = c; }',
].join(NL);
export const SPILL_FS = [
  '#version 300 es',
  'precision highp float; in vec2 vUv; out vec4 o; uniform sampler2D uScene, uWide, uGlow; uniform vec2 uGain; // x 照亮, y 泛光',
  'void main() { vec3 c = texture(uScene, vUv).rgb;',
  '  o = vec4(c + (c * 1.15 + 0.03) * texture(uWide, vUv).rgb * uGain.x + texture(uGlow, vUv).rgb * uGain.y, 1.0); }',
].join(NL);

// R6 動畫模型（Legacy AnimatedModels，世界樹會動的大葉子等）：只加調色＋時段色，和模型同一段 GRADE。
export const injectAnimatedVs = vs => chain(vs, [['uniform vec3 uLightDirection;', `${SKY_AT_VS}${NL}uniform vec3 uLightDirection;`], ['vWorldPos = worldPos.xyz;', 'vWorldPos = worldPos.xyz; vG211Sky = g211Sky(worldPos.xyz);']]);
export function injectAnimated(fs) {
  return chain(fs, [
    ['void main(void) {', `${GRADE}${NL}${SKY_AT}${NL}void main(void) {`],
    ['float fogFactor = smoothstep(uFogNear, uFogFar, depth);', `float fogFactor = smoothstep(uFogNear, uFogFar, depth);${NL}        ${INTO_SKY}`],
    ['fragColor = textureSample;', `fragColor = textureSample;${NL}    fragColor.rgb = g211Grade(fragColor.rgb);`],
  ]);
}

// R6 天氣粒子（雨絲、雪、沙、落葉、花瓣）：螢幕空間，位置全由 gl_VertexID 算（不用頂點緩衝），每個粒子 2 個三角形。
// uG211P＝(秒, 種類, 長寬比, 風往右的量)；種類 0 雨 1 雪 2 沙 3 落葉 4 花瓣。畫在特效層之後（角色之後、介面之下）。
// 雨 R2（g211-gfx-rain）：雨改由 odin-gfx-rain.mjs 的世界座標 GPU 雨畫（三層、落地水花、屋頂遮蔽），這裡不再有雨的分支；PARTICLE.rain 留著當診斷代號。
export const PARTICLE = Object.freeze({ rain: 0, snow: 1, sand: 2, leaf: 3, petal: 4 });
export const PARTICLE_VS = [
  '#version 300 es',
  'precision highp float;',
  'uniform vec4 uG211P;',
  'out vec2 vQ; out vec4 vC;',
  'float h(float n) { return fract(sin(n * 12.9898) * 43758.5453); }',
  'void main() {',
  '  int i = gl_VertexID / 6, c = gl_VertexID % 6;',
  '  vec2 q = c == 0 ? vec2(-1.0, -1.0) : c == 1 ? vec2(1.0, -1.0) : c == 2 ? vec2(1.0, 1.0) : c == 3 ? vec2(-1.0, -1.0) : c == 4 ? vec2(1.0, 1.0) : vec2(-1.0, 1.0);',
  '  float f = float(i), r1 = h(f + 1.3), r2 = h(f * 1.7 + 4.1), r3 = h(f * 2.3 + 7.7), t = uG211P.x, k = uG211P.y, wx = uG211P.w;',
  '  vec2 v; vec2 size; vec4 col;',
  '  if (k < 1.5) { v = vec2(wx * 0.25 + 0.03 * sin(t * 1.3 + f), -0.09 - 0.06 * r3); size = vec2(0.004 + 0.004 * r3); col = vec4(1.0, 1.0, 1.0, 0.75); }',
  '  else { v = vec2(sign(wx + 1e-3) * (0.35 + 0.35 * r3), -0.03 + 0.05 * sin(t * 2.0 + f)); size = vec2(0.003 + 0.002 * r3); col = vec4(0.86, 0.72, 0.5, 0.45); }',
  '  vec2 p = fract(vec2(r1, r2) + v * t) * 2.2 - 1.1; // 每個粒子自己的起點，跟時間往風的方向走，出畫面就從另一邊回來',
  '  vec2 ax = vec2(cos(t * 2.0 + f), sin(t * 2.0 + f)); // 雪、沙、落葉、花瓣會轉（雨 R2 改由 odin-gfx-rain.mjs 畫）',
  '  vec2 o = (vec2(ax.y, -ax.x) * q.x * size.x + ax * q.y * size.y);',
  '  vQ = q; vC = col;',
  '  gl_Position = vec4(p + vec2(o.x / uG211P.z, o.y), 0.0, 1.0);',
  '}',
].join(NL);
export const PARTICLE_FS = [
  '#version 300 es',
  'precision highp float; in vec2 vQ; in vec4 vC; out vec4 o; uniform float uG211A; uniform vec3 uG211PTint; // R10：乘時段色（雨夜的雨絲不會白得刺眼）',
  'void main() { float a = vC.a * uG211A * (1.0 - smoothstep(0.35, 1.0, length(vQ * vec2(1.0, 0.6)))); if (a <= 0.003) discard; o = vec4(vC.rgb * uG211PTint * a, a); }',
].join(NL);
