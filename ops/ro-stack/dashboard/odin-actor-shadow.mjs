// G8L-211 F-1 人物影子跟著光源走（使用者 12/22）：角色、怪物、NPC 的剪影，背著「當下照到牠最強的那一盞光」倒在地上。
// 來源：Flux159/roBrowserLegacy 分支 ragnarokoffline（GPL-3.0，和 vendor/rbl 同授權），提交 8f4859d7、219db8a9、80b7a03a、ee9ce1ee、890a3381、f7946c9a、c0b8f8c1、8cfa8cca：
//   挑光源、換光源時淡出淡入 ← src/Renderer/ActorShadows.js select（:89）、blend（:144）、project（:203）；
//   剪影攤到地上 ← src/Renderer/SpriteBatch.vs main 的 projected 那段；9 點柔邊 ← src/Renderer/SpriteBatch.fs softMask。
// 和來源不同的是「怎麼疊到地上」：來源把整張畫面複製一份再用 MIN 混色（SpriteBatch.js bindReceiver），430×932、DPR 3 要 10.8～14.4 MB；我們的畫布和後製
//   緩衝又沒有 alpha、沒有模板可以代替（Utils/WebGL.js:31、Effects/PostProcess.js:283）。這裡改成主角周圍 40×40 格的地面遮罩（1.8 MB）：剪影用 MAX 畫進去
//   （身體、頭、武器、隔壁的人疊在一起只算最濃的），再用走路格（同 Renderer/Map/Altitude.js:237 generatePlane：每格各用自己四個角的高度）乘回地面，一格只畫一次。
// 一幀的順序：清畫面之前畫遮罩（PostProcess.prepare）→ 地面、模型 → 貼地（EffectManager.render「角色之前」那一次）→ 角色（順便記下剪影，給下一幀用；
//   慢一幀的只有剪影的姿勢；站的位置由 update 先走完這一格，和人同一刻）。影子全部在角色之前畫完，不會蓋到人。
import { castsShadow, trackGlState } from './odin-gfx.mjs';
import { LIGHT, POINT } from './odin-gfx-glsl.mjs';
const NL = JSON.parse('"\\n"'); // 同 odin-gfx-glsl.mjs：打包器不把換行折進字面值

export const ACTOR_SHADOW = Object.freeze({
  on: true, // ★總開關：false＝完全不裝，回到裝之前的影子（標準＝odin-gfx 沿太陽拉長的模糊影、省電／關＝原廠圓影），畫面與成本都和原本一樣
  cells: 40, res: 960, // 遮罩蓋主角周圍幾格（看得到的人最遠 14 格＋傍晚的影子約 5 格）、邊長幾像素（每格要是整數）；RG8＝1.8 MB
  actors: 96, layers: 320, // 一幀最多幾個人（同 GFX.maxShadows）、幾張圖層
  reach: 2.2, least: 0.45, most: 11, // 影子長度是身高的幾倍：最長（來源 2.5）、最短（正午也看得出是人）；再高大的怪也不超過幾格
  dark: 0.9, lamp: 0.8, contact: 0.6, grip: 0.85, under: 0.35, // 被擋住的那一份光扣掉幾成：太陽月亮（同 GFX.shadow）、燈；腳下那一小圈的濃度：離地的、踩在地上的、它再擋掉幾成天空光
  fadeMs: 200, followMs: 55, hold: 1.2, // 換一盞光：淡出＋淡入多久；同一盞光多快跟上；目前那一盞多幾成優先（來源 1.1；火把會閃，放寬）
  sole: 0.15, sink: 0.35, // 圖常把近的那隻腳畫得比站的位置低：影子從那裡開始。鞋底本來就在站的位置下面 0.15 格內（EntityRender.js:402 又把人抬高 0.2），再低才往下找，最多幾格
  lift: 0.2, mid: 0.24, round: 0.62, grazing: 0.25, fallMs: 100, riseMs: 1500, // 接地（使用者 12/24「角色好像浮在空中」）：原廠把人抬高幾格；兩腳中間比最低的鞋底高、腳下那一圈在畫面上多扁（都是半徑的幾倍，圖是照俯視 50 度畫的，鏡頭放低也不變）；鏡頭多貼地就不再拉長（最多 1/0.25＝4 倍；再貼、或地面背對鏡頭，反而縮回原本大小）；鞋底高低跟著最近最低的那一下：往下多快、往上多慢（呼吸、跳一下的那幾格，影子不跟著抖）；換動作、換面向＝換一張圖，直接到位
  own: 0.75, // 水平多近的燈不替這個人投影（自己手上的火把離身 0.62 格，會跟著轉身亂甩）
  cave: 0.08, caveDim: 0.7, caveBase: 0.6, caveLamp: 0.45, // 洞穴、室內沒有太陽：地圖自己那道光只在火把照不到時用，而且淡一點；地面底光約幾成亮（算火把那一份占多少）；火把的影子至少這麼濃（光圈小，不然離火把近的反而比遠的淡）
  bias: 0.3, // 貼地：深度往鏡頭拉幾格（只改深度、位置不動：斜坡和橋面不會被地面切掉，階梯每一階的前緣也不露縫）
});
const UNIT = Object.freeze({ index: 5, rgba: 6, mask: 16, own: 17 }); // 5、6＝SpriteAtlas.js:32-33；0～15 都有人用（odin-sky.mjs PHOTO.units 14、15）
const ROW = 20, CELL = 7; // 遮罩一筆剪影、貼地一格各幾個 float
const LEAD = 1.5; // 走路的 NPC：影子往前放半步畫，下一格沿用同一張，前後各差半步（姿勢也晚一格換）。半步在畫面上超過這麼多點（鏡頭很近、走很快、每秒 30 格）就照舊每格畫。主角、怪物、其他玩家不適用
const STILL = 0.0035; // FPS-4 f：位置（格）、傾斜與方向（每 1 格身高偏幾格）、濃度差多少以內算沒變。方向 0.0035＝0.2 度；影子最長 11 格，尖端差 0.04 格＝遮罩不到 1 點

const lum = (r, g, b) => r * 0.2126 + g * 0.7152 + b * 0.0722;
const len = (x, z) => Math.sqrt(x * x + z * z); // 不用 Math.hypot：一格問幾百次（每塊地面、每個人、夜裡每個人每盞燈），WebKit 每次都要離開快路，占影子的兩成多
const sameLight = (a, b) => a === b || Boolean(a && b && len(a[0] - b[0], a[2] - b[2]) < 1); // 火把跟著人走：同一支一幀走不到 1 格

// 這個人背向哪一盞光（來源 ActorShadows.js select，一人一個影子）。at＝腳下 [x, y, z]（世界座標，y 往上是負）；sun＝{ dir（指向光，同 Legacy light.direction）, power }；
// lamps＝odin-gfx 這一刻的點光源 [x, y, z, 半徑, r, g, b]；was＝目前這個影子。回 { id（null＝太陽月亮）, dx, dz }：每 1 格身高往哪偏幾格；沒有能投影的光回 null。
export function pickCast(at, sun, lamps, was = null) {
  const A = ACTOR_SHADOW;
  let best = null, top = 0;
  const offer = (id, x, z, h, power) => {
    const far = len(x, z), slant = far / h;
    if (!(power > 0 && h > 0 && slant > 0.04)) return; // 比腳低、幾乎在頭頂（或值壞掉）：投不出人形
    const score = power * Math.min(1, (slant - 0.04) / 0.21) * (was && sameLight(was.id, id) ? A.hold : 1);
    if (score <= top) return;
    const k = Math.min(Math.max(slant, A.least), A.reach) / far;
    top = score; best = { id, dx: -x * k, dz: -z * k };
  };
  if (sun) offer(null, sun.dir[0], sun.dir[2], -sun.dir[1], sun.power);
  for (const l of lamps) {
    const x = l[0] - at[0], z = l[2] - at[2], h = at[1] - l[1], a = 1 - (x * x + z * z + h * h) / (l[3] * l[3]); // 衰減同地面著色器 g211Lights
    if (a > 0 && len(x, z) >= A.own) offer(l, x, z, h, lum(l[4], l[5], l[6]) * a * a * (l.lead ?? 1)); // lead：天上的火流星優先（odin-sky-events.mjs fireLamp）
  }
  return best;
}
// 換光源（來源 ActorShadows.js blend，一人一個影子那條路）：方向差不多就平滑跟過去；跳到別的方向時，舊的先淡出、新的再淡入，不會整個影子轉半圈。
export function followCast(was, want, ms) {
  const A = ACTOR_SHADOW, step = ms / (A.fadeMs / 2);
  if (!was || ms > 300) return want && { ...want, o: 1 };
  const same = want && (was.id === null) === (want.id === null) && was.dx * want.dx + was.dz * want.dz > 0.94 * len(was.dx, was.dz) * len(want.dx, want.dz);
  if (!same) return was.o > step ? { ...was, o: was.o - step } : want && { ...want, o: 0 };
  const k = 1 - Math.exp(-ms / A.followMs);
  return { id: want.id, dx: was.dx + (want.dx - was.dx) * k, dz: was.dz + (want.dz - was.dz) * k, o: Math.min(1, was.o + step) };
}
// R-trim（12/24，總表 C17）：外框的四個角多半是空的，照外框貼，打怪時貼上去的地面格一半以上一點影子都沒有（30 隻怪：140 格裡 77 格全空），iPhone 每一點還是要讀一次遮罩才知道。
// 每張圖切 4 橫條、記住左右各到哪裡（寬高各從 −0.5 到 0.5，y 往下），算一次、用這張圖的怪共用。切 8 條只再少貼 2%，每格要多算一倍。讀不到圖的點就整張算。
const WHOLE = Float32Array.of(-0.5, 0.5, -0.5, 0.5), shapes = new WeakMap();
export function shapeOf(frame) {
  const known = frame && shapes.get(frame); if (known) return known;
  const { data, width: W, height: H, type } = frame ?? {}, px = type === 1 ? 4 : 1, soft = px === 4 ? 1 : 0, out = []; // RGBA 的圖取樣會內插，左右多算 1 點
  if (!data || data.length < W * H * px) return WHOLE;
  for (let k = 0; k < 4; k++) {
    const top = Math.floor(H * k / 4), end = Math.floor(H * (k + 1) / 4); let l = W, r = -1;
    for (let y = top; y < end; y++) { const at = y * W; for (let x = 0; x < l; x++) if (data[(at + x + 1) * px - 1]) l = x; for (let x = W - 1; x > r; x--) if (data[(at + x + 1) * px - 1]) r = x; }
    if (r >= 0) out.push((l - soft) / W - 0.5, (r + 1 + soft) / W - 0.5, (top - soft) / H - 0.5, (end + soft) / H - 0.5);
  }
  const shape = Float32Array.from(out); shapes.set(frame, shape); return shape;
}
// 一格地面 (i, j) 有沒有碰到那塊長方形（說明在 shadowCells）：0＝沒有；8＝有，再加碰到哪半格（1 右下、2 左上：沿 (0,0)-(1,1) 對角線切，同 LAY_VS）。low、high＝長方形的 x − z 最小、最大
function touches(i, j, x, z, ax, az, ux, uz, l, r, b, t, low, high) {
  const p = (i - x) * ax + (j - z) * az, h = (i - x) * ux + (j - z) * uz; // 格子左下角；其他三角再加 ax／az、ux／uz
  if (p + Math.max(0, ax) + Math.max(0, az) < l || p + Math.min(0, ax) + Math.min(0, az) > r || h + Math.max(0, ux) + Math.max(0, uz) < b || h + Math.min(0, ux) + Math.min(0, uz) > t) return 0;
  const n = i - j, q = p + ax + az, k = h + ux + uz, p0 = Math.min(p, q), p1 = Math.max(p, q), h0 = Math.min(h, k), h1 = Math.max(h, k); let side = 8;
  if (high >= n && Math.max(p1, p + ax) >= l && Math.min(p0, p + ax) <= r && Math.max(h1, h + ux) >= b && Math.min(h0, h + ux) <= t) side |= 1;
  if (low <= n && Math.max(p1, p + az) >= l && Math.min(p0, p + az) <= r && Math.max(h1, h + uz) >= b && Math.min(h0, h + uz) <= t) side |= 2;
  return side;
}
// 影子蓋到哪些地面格：fn(i, j, 哪半格)。(x, z)＝腳下；(ax, az)＝剪影往右 1 格、(dx, dz)＝往上 1 格在地上走多少（互相垂直）；[l, r]×[b, t]＝剪影外框（格）。
export function shadowCells(x, z, ax, az, dx, dz, l, r, b, t, fn) {
  const q = dx * dx + dz * dz, ux = dx / q, uz = dz / q; // 地上走 1 格 → 剪影上走多少
  const i0 = Math.floor(x + Math.min(l * ax, r * ax) + Math.min(b * dx, t * dx)), i1 = Math.floor(x + Math.max(l * ax, r * ax) + Math.max(b * dx, t * dx));
  const j0 = Math.floor(z + Math.min(l * az, r * az) + Math.min(b * dz, t * dz)), j1 = Math.floor(z + Math.max(l * az, r * az) + Math.max(b * dz, t * dz));
  const e = ax - az, f = dx - dz, low = x - z + Math.min(l * e, r * e) + Math.min(b * f, t * f), high = x - z + Math.max(l * e, r * e) + Math.max(b * f, t * f);
  for (let j = j0; j <= j1; j++) for (let i = i0; i <= i1; i++) {
    const side = touches(i, j, x, z, ax, az, ux, uz, l, r, b, t, low, high); if (side) fn(i, j, side & 3);
  }
}

// 遮罩：一張剪影一筆（四個角由 gl_VertexID 給）。aAt＝腳下 x、z 與「往上 1 格走多少」；aSide＝「往右 1 格走多少」、旋轉（度）、多高以下還在收窄（格）；aBox＝中心、寬高（格，腳底 0、y 往上，
// 左右翻＝寬是負的）；aSrc＝(圖在哪 0 自己的 RGBA、1 索引圖集、2 RGBA 圖集、3 自己的索引圖、4 腳下圓圈，擋的是燈就 +8；圖集第幾層；多濃；腳底那一排收到幾成寬)。傳給片段的都是整張同一個值，
// 不標 flat：標了，iPhone（ANGLE Metal）每次繪圖要多重寫一次索引。
export const MASK_VS = ['#version 300 es',
  'layout(location=0) in vec4 aAt; layout(location=1) in vec4 aSide; layout(location=2) in vec4 aBox; layout(location=3) in vec4 aUV; layout(location=4) in vec4 aSrc;',
  'uniform vec3 uRect; out vec2 vP; out vec4 vBox; out vec4 vTurn; out vec4 vUV; out vec2 vSrc; out vec2 vGain; out float vRun;',
  'void main() {',
  '  float lamp = step(7.5, aSrc.x), kind = aSrc.x - 8.0 * lamp, r = -radians(aSide.z), c = cos(r), n = sin(r);',
  '  vec2 h = abs(aBox.zw) * 0.5, half_ = vec2(abs(c) * h.x + abs(n) * h.y, abs(n) * h.x + abs(c) * h.y) + 0.1, lo = aBox.xy - half_, hi = aBox.xy + half_;', // 多 0.1 格放柔邊（來源 SpriteBatch.vs padding）
  '  if (kind < 3.5) { lo.y = max(lo.y, -0.1); hi.y = max(hi.y, lo.y); lo.x *= lo.x > 0.0 ? aSrc.w : 1.0; hi.x *= hi.x < 0.0 ? aSrc.w : 1.0; }', // 腳底以下不投影（來源照樣往回投，會朝太陽那側長出一截）
  '  vP = mix(lo, hi, vec2(gl_VertexID & 1, gl_VertexID >> 1));',
  '  vec2 g = aAt.xy + aSide.xy * vP.x + aAt.zw * vP.y;', // 寬度橫過光線、高度沿著光線倒下去（來源 SpriteBatch.vs projected）
  '  vBox = aBox; vTurn = vec4(c, n, aSide.w, aSrc.w); vUV = aUV; vSrc = vec2(kind, aSrc.y); vRun = length(aAt.zw);',
  '  vGain = kind > 3.5 ? aSrc.zz : lamp > 0.5 ? vec2(0.0, aSrc.z) : vec2(aSrc.z, 0.0);', // 紅＝擋太陽月亮、綠＝擋燈；腳下圓圈兩種都擋
  '  gl_Position = vec4((g - uRect.xy) * uRect.z * 2.0 - 1.0, 0.0, 1.0);',
  '}'].join(NL);
export const MASK_FS = ['#version 300 es', 'precision highp float; precision highp sampler2DArray;',
  'in vec2 vP; in vec4 vBox; in vec4 vTurn; in vec4 vUV; in vec2 vSrc; in vec2 vGain; in float vRun; out vec4 o;',
  'uniform sampler2DArray uIndex; uniform sampler2DArray uRGBA; uniform sampler2D uOwn; uniform float uIndexSize;',
  'float a(vec2 uv) {', // 這一點有沒有圖（來源 SpriteBatch.fs silhouette；不讀到圖集裡隔壁的圖）
  '  if (any(lessThan(uv, vec2(0.0))) || any(greaterThanEqual(uv, vec2(1.0)))) return 0.0;',
  '  if (vSrc.x < 0.5) { vec2 half_ = 0.5 / vec2(textureSize(uOwn, 0)); return textureLod(uOwn, clamp(mix(vUV.xy, vUV.zw, uv), vUV.xy + half_, vUV.zw - half_), 0.0).a; }', // 玩家的合成圖下面可能接著一塊方向圖（odin-actor-relief.mjs lift）：只讀上面人形那一段，讀整張人會被壓扁、離開腳
  '  if (vSrc.x < 1.5) return step(0.002, texelFetch(uIndex, ivec3(mix(vUV.xy, vUV.zw, uv) * uIndexSize, int(vSrc.y + 0.5)), 0).r);',
  '  if (vSrc.x < 2.5) return textureLod(uRGBA, vec3(mix(vUV.xy, vUV.zw, uv), vSrc.y), 0.0).a;',
  '  return step(0.002, textureLod(uOwn, uv, 0.0).r);',
  '}',
  'void main() {',
  '  if (vSrc.x > 3.5) { o = vec4((1.0 - smoothstep(0.3, 1.0, length(vP - vBox.xy) * 2.0 / vBox.z)) * vGain, 0.0, 1.0); return; }',
  '  float wide = mix(vTurn.w, 1.0, smoothstep(0.0, vTurn.z, vP.y));', // 側光時兩隻腳前後排成一線：腳底往中間收，往上放到全寬（來源整片一樣寬，影子和腳會對不上）
  '  vec2 q = vec2(vP.x / wide, vP.y) - vBox.xy, uv = vec2(vTurn.x * q.x + vTurn.y * q.y, vTurn.y * q.x - vTurn.x * q.y) / vBox.zw + 0.5;',
  '  vec2 r = (0.018 + 0.058 * smoothstep(0.0, 2.8, max(vP.y, 0.0))) / max(abs(vBox.zw), vec2(0.001));', // 離腳越遠邊越糊（來源 SpriteBatch.vs spread、fs softMask）
  '  vec2 x = vec2(r.x, 0.0), y = vec2(0.0, r.y), d = 0.68 * r, e = vec2(d.x, -d.y);',
  '  float s = a(uv) * 0.2 + (a(uv + x) + a(uv - x) + a(uv + y) + a(uv - y) + a(uv + d) + a(uv - d) + a(uv + e) + a(uv - e)) * 0.1;',
  '  s *= smoothstep(-0.1, 0.05, vP.y) * (1.0 - 0.07 * clamp(vP.y * vRun, 0.0, 6.0));', // 腳底收邊；離腳越遠越淡（傍晚的長影不會一整條黑）
  '  o = vec4(clamp(s * vGain, 0.0, 1.0), 0.0, 1.0);',
  '}'].join(NL);
// 貼地：一格一筆（格子 i、j；四角高度，順序同 GAT；是不是模型做的地板 ＋ 2 右下那半格要貼 ＋ 4 左上那半格要貼），三角形順序同 Altitude.generatePlane（0,1,3 3,2,0）。
export const LAY_VS = ['#version 300 es',
  'layout(location=0) in vec2 aCell; layout(location=1) in vec4 aH; layout(location=2) in float aDeck; uniform mat4 uMV; uniform mat4 uP; uniform vec3 uRect;',
  'out vec3 vG211Pos; out vec2 vM; out float vDeck;',
  'void main() {',
  '  int k = gl_VertexID, side = int(aDeck + 0.5); vDeck = float(side & 1); vec2 f = k == 0 || k == 5 ? vec2(0.0) : k == 1 ? vec2(1.0, 0.0) : k == 4 ? vec2(0.0, 1.0) : vec2(1.0);',
  '  float h = f.y < 0.5 ? (f.x < 0.5 ? aH.x : aH.y) : (f.x < 0.5 ? aH.z : aH.w);',
  '  vec3 p = vec3(aCell.x + f.x, h, aCell.y + f.y); vG211Pos = p; vM = (p.xz - uRect.xy) * uRect.z;',
  `  vec4 v = uMV * vec4(p, 1.0); gl_Position = uP * v; vec4 n = uP * vec4(v.xy, v.z + ${ACTOR_SHADOW.bias.toFixed(2)}, 1.0); gl_Position.z = n.z / n.w * gl_Position.w;`,
  '  if ((side & (k < 3 ? 2 : 4)) == 0) gl_Position = vec4(2.0, 2.0, 2.0, 1.0);', // 這半格沒有影子：三個角疊成一點、放到畫面外
  '}'].join(NL);
// 只扣掉「被擋住的那一份光」：太陽月亮那一份在樹影、雲影裡本來就少，燈那一份出了光圈就沒有 → 影子自然淡掉，不會在樹影裡再黑一次。
export const LAY_FS = ['#version 300 es', 'precision highp float;',
  'in vec3 vG211Pos; in vec2 vM; in float vDeck; out vec4 o; uniform sampler2D uMask; uniform vec3 uFog; uniform vec3 uRoom; uniform float uK; uniform vec3 uG211TintD;', LIGHT, POINT, // uFog＝(有沒有霧, 起, 迄)；uRoom＝(沒有烘焙檔時的底光, 燈影最少多濃, 太陽那一條剩幾成：沙牆、暴風雪擋住太陽時只剩腳下那一圈)
  'void main() {',
  '  vec2 m = texture(uMask, vM).rg; if (max(m.r, m.g) < 0.004) discard; else { m.r = max(m.r * uRoom.z, min(m.r, m.g));', // 後面要包在 else 裡：iPhone 的 discard 只是標記丟掉、照樣往下跑（Metal 2.3 起；WebKit 的翻譯層 ANGLE EmitMetal.cpp 只輸出 discard_fragment()，不加 return）
  '  float cl = g211Cloud(vG211Pos.xz); vec3 sun = vec3(0.5 * cl * uRoom.x), sky = vec3(uRoom.x) - sun, lamp = g211Lights(vG211Pos);', // 沒有烘焙檔的地圖：太陽算一半（同舊影子 SHADOW_FS）
  '  if (uG211HasBake > 0.5) { vec3 s = mix(g211Bake(vG211Pos.xz), vec3(1.0), vDeck); sun = uG211Sun * s.r * cl * s.b; sky = uG211Sky * s.g * s.b; }',
  '  if (vDeck > 0.5) { vec3 w = vec3(0.2126, 0.7152, 0.0722); sun = vec3(dot(sun, w)); sky = vec3(dot(sky, w)); }', // 模型不吃夕陽的顏色（injectModels 只乘時段色）：影子也用中性的，不然傍晚橋上的影子是藍的
  '  vec3 all = sun + sky + lamp + 0.001;',
  `  vec3 left = vec3(1.0) - ${ACTOR_SHADOW.dark.toFixed(2)} * sun / all * m.r - max(${ACTOR_SHADOW.lamp.toFixed(2)} * pow(lamp / all, vec3(0.6)), vec3(uRoom.y)) * m.g`, // 燈那一份開根號往上提：洞穴底光亮，火把的影子才看得見；燈下本來就濃的不變
  `    - ${ACTOR_SHADOW.under.toFixed(2)} * sky / all * min(m.r, m.g);`, // 兩格都有的只有腳下圓圈：樹蔭、陰天裡也踩得到地
  '  left = max(left, vec3(0.0));',
  '  if (uFog.x > 0.5) left = mix(left, vec3(1.0), smoothstep(uFog.y, uFog.z, gl_FragCoord.z / gl_FragCoord.w));', // 霧裡淡掉（來源 219db8a9）
  '  o = vec4(mix(vec3(1.0), left, uK), 1.0);', // uK：畫質平衡器淡出淡入（odin-balance.mjs；平常 1）
  '} }'].join(NL);

// Legacy 的物件由 odin-gfx-stage.mjs 給；light＝odin-gfx 的 shadowLight（這一刻的光、和地面同一組 uniform）。編不過就回 null：照舊影子。
export function installActorShadow({ gl, WebGL, Ground, PostProcess, EffectManager, EntityManager, EntityComposer, SpriteBatch, SpriteAtlas, SpriteRenderer, Altitude, Camera, hero, light, amount = () => 1, now = () => performance.now(), step = () => {} }) {
  const A = ACTOR_SHADOW, S = A.cells, glState = trackGlState(gl);
  let maskP, layP;
  try { maskP = WebGL.createShaderProgram(gl, MASK_VS, MASK_FS); layP = WebGL.createShaderProgram(gl, LAY_VS, LAY_FS); } catch { return null; }
  const inst = new Float32Array(A.layers * ROW), ground = new Float32Array(S * S * CELL), seen = new Uint32Array(S * S), slot = new Uint16Array(S * S), NONE = new Float32Array(4);
  const maskVao = gl.createVertexArray(), maskBuf = gl.createBuffer(), layVao = gl.createVertexArray(), layBuf = gl.createBuffer();
  const point = first => { for (let k = 0; k < 5; k++) gl.vertexAttribPointer(k, 4, gl.FLOAT, false, ROW * 4, first * ROW * 4 + k * 16); }; // WebGL 2 沒有 base instance：移指標（同 SpriteBatch.js:177）
  gl.bindVertexArray(maskVao); gl.bindBuffer(gl.ARRAY_BUFFER, maskBuf);
  for (let k = 0; k < 5; k++) { gl.enableVertexAttribArray(k); gl.vertexAttribDivisor(k, 1); }
  point(0);
  gl.bindVertexArray(layVao); gl.bindBuffer(gl.ARRAY_BUFFER, layBuf);
  for (const [k, size, at] of [[0, 2, 0], [1, 4, 8], [2, 1, 24]]) { gl.enableVertexAttribArray(k); gl.vertexAttribDivisor(k, 1); gl.vertexAttribPointer(k, size, gl.FLOAT, false, CELL * 4, at); }
  gl.bindVertexArray(null); gl.bindBuffer(gl.ARRAY_BUFFER, null);

  // 遮罩貼圖用到才建；離開地圖、切到省電／關就刪（COMMON-RULES「資源有建就要有刪」）
  let tex = null, fb = null;
  function make() {
    tex = gl.createTexture(); fb = gl.createFramebuffer();
    gl.activeTexture(gl.TEXTURE0 + UNIT.mask); gl.bindTexture(gl.TEXTURE_2D, tex); gl.texStorage2D(gl.TEXTURE_2D, 1, gl.RG8, A.res, A.res);
    for (const [k, v] of [[gl.TEXTURE_MIN_FILTER, gl.LINEAR], [gl.TEXTURE_MAG_FILTER, gl.LINEAR], [gl.TEXTURE_WRAP_S, gl.CLAMP_TO_EDGE], [gl.TEXTURE_WRAP_T, gl.CLAMP_TO_EDGE]]) gl.texParameteri(gl.TEXTURE_2D, k, v);
    gl.activeTexture(gl.TEXTURE0);
    gl.bindFramebuffer(gl.FRAMEBUFFER, fb); gl.framebufferTexture2D(gl.FRAMEBUFFER, gl.COLOR_ATTACHMENT0, gl.TEXTURE_2D, tex, 0);
  }
  function forget() { people = new WeakMap(); layTex.length = layShape.length = textures.length = pics.length = data.length = own.length = drawn.length = 0; tiles = 0; fresh = false; printed.own.length = 0; }
  function drop() { if (tex) { gl.deleteTexture(tex); gl.deleteFramebuffer(fb); } tex = fb = null; forget(); }

  // 模型做的地板（橋、樓梯、高台）：走路格比地面網格高出一截，其他地方兩邊一樣高。烘焙檔記的是地面網格的光，橋底下整片在橋的影子裡，拿來算橋面影子就不見了 → 那幾格當沒被擋住的陽光算
  let floor = [], floorW = 0; // 每塊地面的平均高度（一塊＝2×2 走路格）
  const init = Ground.init;
  Ground.init = function (...args) {
    const { mesh, width, height } = args[1]; floorW = width; floor = new Float32Array(width * height).fill(NaN);
    for (let o = 0; o < mesh.length; o += 72) if (mesh[o + 36] > mesh[o] && mesh[o + 38] > mesh[o + 2]) floor[(mesh[o + 2] * width + mesh[o]) / 2] = (mesh[o + 1] + mesh[o + 13] + mesh[o + 37] + mesh[o + 49]) / 4; // 一面 6 個頂點、一點 12 個數；上表面第 1、4 點的 x、z 都往前（Loaders/Ground.js:471；兩種對角線切法第 1、2、4、5 點都是四個角，clientCut），側面只有一個會
    return init.apply(this, args);
  };

  // ---- 角色那一輪：記下每個人這一幀畫了哪些圖（SpriteBatch.js:36-48 一筆 24 個 float 的格式）
  let opened = false, recording = false, cur = null, original = null, n = 0, fresh = false;
  const data = [], at = [], textures = [], pics = [], lay = new Float32Array(A.layers * 12), layTex = [], layShape = [], box = [0, 0, 0, 0], cast = []; // cast＝上一輪畫出來的人，照畫的順序：下一幀算影子只看他們，不再把全場（特效、掉落物也在裡面）翻一遍
  let lays = 0, round = 0, people = new WeakMap(); // 實體 → 牠的剪影與影子（round＝哪一輪畫的；沒畫到的那一輪就沒有影子）
  // FPS-4 f（12/23 畫面沒變就不重畫）：printed＝上一次真的畫進遮罩的那批（人物站著不動、太陽每秒才走一點點，就一直沿用）。
  // parts、redone：玩家的合成圖是同一張貼圖原地換內容（EntityComposer.js:150-205），看貼圖看不出換了沒，所以記它是哪些圖層拼的。
  const mates = [], printed = { kept: true, cast: 0, npc: false, who: [], rows: -1, shared: 0, x0: 0, z0: 0, index: null, rgba: null, own: [], inst: new Float32Array(inst.length) }, parts = []; let redone = false, paints = 0;
  const record = SpriteBatch.record;
  SpriteBatch.record = function (queue, texture, palette, w, h, one, depthTest, depthMask, flat) {
    const d = record.call(this, queue, texture, palette, w, h, one, depthTest, depthMask, flat);
    if (cur && queue === SpriteBatch.MAIN) { data[n] = d; at[n] = SpriteBatch.offset; pics[n] = texture ? null : SpriteRenderer.image?.frame; textures[n++] = texture; } // 值是呼叫端接著才寫（SpriteRenderer.js:177-199），等這個人畫完再讀
    return d;
  };
  // 玩家的圖層先合成一張（EntityComposer.js:39 capture），那張有補到 2 的次方的空白：外框照各層原本的大小量
  const capture = EntityComposer.capture;
  EntityComposer.capture = function (entity, frame, palette, offset) {
    const took = capture.call(this, entity, frame, palette, offset);
    if (took && cur) {
      let w = Math.abs(SpriteRenderer.size[0]) * (frame.originalWidth ?? frame.width) / frame.width / 2, h = Math.abs(SpriteRenderer.size[1]) * (frame.originalHeight ?? frame.height) / frame.height / 2;
      if (SpriteRenderer.angle) w = h = Math.hypot(w, h);
      parts.push(frame, palette, SpriteRenderer.angle, SpriteRenderer.size[0], SpriteRenderer.size[1], offset[0], offset[1], ...SpriteRenderer.color);
      box[0] = Math.min(box[0], offset[0] - w); box[1] = Math.max(box[1], offset[0] + w); box[2] = Math.min(box[2], -offset[1] - h); box[3] = Math.max(box[3], -offset[1] + h);
    }
    return took;
  };
  // 原廠收掉一個人時當場刪他的合成圖（EntityManager.js:184、:228、:489），名單卻要等下一輪畫人才重排：當場拿掉，下一格的遮罩才不會綁到剛刪掉的貼圖
  const { remove } = EntityComposer; // oxlint-disable-line typescript/unbound-method -- 存著原本的，用 .apply(this) 呼叫
  EntityComposer.remove = function (entity) { const i = cast.findIndex(w => w.e === entity); if (i >= 0) cast.splice(i, 1); return remove?.apply(this, arguments); }; // oxlint-disable-line prefer-rest-params -- forwards Legacy's call as is
  function keep(e) {
    const from = lays, kx = e.xSize / 175, ky = e.ySize / 175, q = e.boundingRect, whole = box[1] > box[0]; // whole：玩家的合成圖。boundingRect 這時還是圖的像素（y 往上，EntityRender.js:1104-1111），畫名牌時才換成螢幕座標
    for (let i = 0; i < n && lays < A.layers; i++) {
      const d = data[i], o = at[i];
      if (!(d[o + 3] >= 150)) continue; // 本體的圖層從 150 起（EntityRender.js:409、:475、:493、:501）；殘影 140、光暈 50、墊在身後的附掛圖 1 不投影
      const j = lays * 12;
      lay[j] = d[o + 4]; lay[j + 1] = -(d[o + 5] + 0.5); lay[j + 2] = d[o + 6]; lay[j + 3] = d[o + 7]; // 中心（y 往上）、寬高（SpriteBatch.vs：position.y -= aOffsetSize.y + 0.5）
      for (let k = 4; k < 8; k++) lay[j + k] = d[o + 8 + k];
      lay[j + 8] = d[o + 20] || (d[o + 22] === -1 ? 0 : 3); lay[j + 9] = d[o + 21]; lay[j + 10] = d[o + 16];
      layShape[lays] = shapeOf(pics[i]); layTex[lays++] = textures[i];
    }
    n = 0;
    const l = whole ? box[0] : q.x1, r = whole ? box[1] : q.x2, b = whole ? box[2] : q.y2, t = whole ? box[3] : q.y1;
    if (lays === from || !(r > l && t > b)) { lays = from; return; } // 圖還沒到
    let w = people.get(e);
    if (!w) people.set(e, w = { round: 0, from: 0, to: 0, l: 0, r: 0, b: 0, t: 0, foot: 0, rest: 0, sole: 0, pose: 0, was: NaN, cast: null, x: 0, z: 0, dx: 0, dz: 0, ax: 0, az: 0, base: 0, lamp: false, gain: 0, narrow: 1, fade: 1, solid: 1, deep: 0.55, sx: NaN, sz: NaN, vx: 0, vz: 0, lag: 0, npc: false, px0: 0, pz0: 0, ex: 0, ey: 0, drawn: 0 });
    if (whole && !(w.parts?.length === parts.length && parts.every((v, i) => v === w.parts[i]))) { w.parts = parts.slice(); redone = true; }
    w.round = round; w.from = from; w.to = lays; w.l = l * kx; w.r = r * kx; w.b = b * ky; w.t = t * ky; w.sole = (q.y2 < Infinity ? Math.max(q.y2, b) : b) * ky; // sole：鞋底只看身體那張圖。官方頭飾背對鏡頭時不是拿掉，是挪到腳底下 240～310 點（口罩、眼鏡、嘴上的花、蝴蝶結，共 144 款會低過腳）；整個外框的底不是腳
    w.foot = (whole ? 0.5 * e.xSize / 5 : Math.min(Math.max((w.r - w.l) * 0.36, 0.2), 1)) * (light.flat ? 1.5 : 1); // 腳下那一小圈的半徑（左右）；玩家的外框含武器和帽子，不照它算
    w.pose = e.action * 8 + ((Camera.direction + e.direction) & 7); w.e = e; cast.push(w); // pose：畫的是哪個動作、哪一面（和外框同一刻記）
  }
  const watched = function () {
    if (!recording || !castsShadow(this)) return original.call(this);
    cur = this; n = parts.length = 0; box[0] = box[2] = Infinity; box[1] = box[3] = -Infinity;
    try { return original.call(this); } finally { cur = null; keep(this); }
  };
  const watch = e => { if (e.renderEntity !== watched) { original ??= e.renderEntity; if (e.renderEntity === original) e.renderEntity = watched; } }; // 每個實體自己帶一份（EntityRender.js:1167），都是同一支
  const renderAll = EntityManager.render;
  EntityManager.render = function (...args) {
    if (args[4] || !opened || !active()) return renderAll.apply(this, args); // args[4]＝只畫特效實體那一次（MapRenderer.js:404）。沒經過 prepare 的是沉浸多畫的那一格（odin-hunt-stage.mjs second，鏡頭不同）：沿用主畫面的影子，不記它的剪影
    opened = false; round++; lays = cast.length = 0; EntityManager.forEach(watch); recording = true;
    try { return renderAll.apply(this, args); } finally { recording = false; fresh = true; }
  };

  // ---- 每幀清畫面之前：上一幀的剪影 → 這一刻的光 → 遮罩＋要貼的地面格
  let forced = null, last = 0, rows = 0, shared = 0, tiles = 0, sentTiles = false, stamp = 0, x0 = 0, z0 = 0;
  const own = [], drawn = [], blob = new Float32Array(8).fill(1, 6), active = () => forced !== false && light.on && amount() > 0;
  function row(w, src, j, kind, layer, angle, turn, gain, narrow, ax, az, dx, dz) {
    if (rows >= A.layers) return;
    mates[rows] = w; const o = rows++ * ROW;
    inst[o] = w.x; inst[o + 1] = w.z; inst[o + 2] = dx; inst[o + 3] = dz; inst[o + 4] = ax; inst[o + 5] = az; inst[o + 6] = angle; inst[o + 7] = turn;
    for (let k = 0; k < 8; k++) inst[o + 8 + k] = src[j + k];
    inst[o + 9] -= w.base; inst[o + 16] = kind; inst[o + 17] = layer; inst[o + 18] = gain; inst[o + 19] = narrow;
  }
  // 一個人一個人貼：剪影一橫條一塊長方形、腳下那一圈一塊。who＝正在貼誰；edge：讀遮罩會內插，多算 1 點（斜著 1.42）
  const edge = 1.42 * S / A.res, right = [1, 0], paste = (i, j, side) => tile(i, j, side); let who = null;
  function put(w, l, r, b, t) { // 剪影上 [l, r]×[b, t] 那一塊。柔邊（越高越寬，0.018～0.076）、−0.1、收窄：同 MASK_VS／MASK_FS
    const u = Math.min(1, Math.max(0, (t + 0.076) / 2.8)), soft = 0.018 + 0.058 * u * u * (3 - 2 * u), m = edge / len(w.dx, w.dz); l -= soft; r += soft; b = Math.max(b - soft, -0.1); t += soft;
    if (t > b) shadowCells(w.x, w.z, w.ax, w.az, w.dx, w.dz, Math.min(l, l * w.narrow) - edge, Math.max(r, r * w.narrow) + edge, b - m, t + m, paste);
  }
  function silhouette(w) {
    for (let i = w.from; i < w.to; i++) {
      if (layTex[i]) { put(w, w.l, w.r, w.b - w.base, w.t - w.base); continue; } // 玩家的合成圖：照各層量好的外框
      const j = i * 12, s = layShape[i], q = -lay[j + 10] * Math.PI / 180, c = q ? Math.cos(q) : 1, n = q ? Math.sin(q) : 0, x = lay[j], y = lay[j + 1] - w.base;
      for (let o = 0; o < s.length; o += 4) {
        const a0 = s[o] * lay[j + 2], a1 = s[o + 1] * lay[j + 2], b0 = s[o + 2] * lay[j + 3], b1 = s[o + 3] * lay[j + 3]; // 圖上 (a, b) 在哪：x＝c a ＋ n b、y＝n a − c b（MASK_FS uv 那一行反過來）
        put(w, x + Math.min(c * a0, c * a1) + Math.min(n * b0, n * b1), x + Math.max(c * a0, c * a1) + Math.max(n * b0, n * b1), y + Math.min(n * a0, n * a1) - Math.max(c * b0, c * b1), y + Math.max(n * a0, n * a1) - Math.min(c * b0, c * b1));
      }
    }
  }
  // 原本照整個外框會貼的那些格才貼（柔邊的尾巴超出外框 0.1 格的那一點點，原本就沒貼）：剪影的外框，或腳底那一排與那一小圈
  const inBox = (i, j, x, z, ax, az, dx, dz, l, r, b, t) => {
    const q = dx * dx + dz * dz; if (i < Math.floor(x + Math.min(l * ax, r * ax) + Math.min(b * dx, t * dx)) || i > Math.floor(x + Math.max(l * ax, r * ax) + Math.max(b * dx, t * dx)) || j < Math.floor(z + Math.min(l * az, r * az) + Math.min(b * dz, t * dz)) || j > Math.floor(z + Math.max(l * az, r * az) + Math.max(b * dz, t * dz))) return false;
    return touches(i, j, x, z, ax, az, dx / q, dz / q, l, r, b, t, 0, 0) > 0;
  };
  const framed = (w, i, j, near = Math.max(0.6, w.deep * w.foot + 0.05)) => Boolean(w.cast) && inBox(i, j, w.x, w.z, w.ax, w.az, w.dx, w.dz, w.l - 0.1, w.r + 0.1, -0.1, w.t - w.base + 0.1)
    || inBox(i, j, w.x, w.z, right[0], right[1], -right[1], right[0], Math.min(w.cast ? w.l : 0, -w.foot) - 0.1, Math.max(w.cast ? w.r : 0, w.foot) + 0.1, -near, near);
  function tile(i, j, side) {
    const a = i - x0, c = j - z0, k = c * S + a;
    if (a < 1 || c < 1 || a >= S - 1 || c >= S - 1 || i < 0 || j < 0 || i >= Altitude.width || j >= Altitude.height || !side) return;
    if (seen[k] === stamp) { ground[slot[k] * CELL + 6] |= side << 1; return; } // 已經貼了這一格（別條或別人）：補上缺的那半格
    if (!framed(who, i, j)) return;
    const { px: x, py: y, pz: z } = who, h = Altitude.getCell(i, j), slack = 1.2 + 0.8 * len(i + 0.5 - x, j + 0.5 - z);
    for (let q = 0; q < 4; q++) if (Math.abs(h[q] - y) > slack) return; // 懸崖下、牆頭上那種高度接不上的格子：影子到邊就停，不浮在半空
    seen[k] = stamp; slot[k] = tiles;
    const o = tiles++ * CELL, steep = Math.max(h[0], h[1], h[2], h[3]) - Math.min(h[0], h[1], h[2], h[3]); ground[o] = i; ground[o + 1] = j; ground[o + 2] = h[0]; ground[o + 3] = h[1]; ground[o + 4] = h[2]; ground[o + 5] = h[3];
    ground[o + 6] = Math.abs((h[0] + h[1] + h[2] + h[3]) / 4 - floor[(j >> 1) * floorW + (i >> 1)]) <= 0.25 + 0.75 * steep ? 0 : 1; ground[o + 6] |= side << 1; // 0.75：同一塊地面裡，走路格的中心最多比整塊的平均差這麼多；那塊沒有地面（NaN）也算模型地板
  }
  // 這一批和上次畫進遮罩的是不是同一個樣子：在哪、往哪倒、多濃允許看不出的差（每筆 0～7、18、19 欄）；哪張圖、圖上哪一塊、哪一種要完全一樣
  const alike = (a, b, n) => { for (let k = 0; k < n; k++) { const f = k % ROW, d = Math.abs(a[k] - b[k]); if (f < 8 || f > 17 ? d > STILL : d !== 0) return false; } return true; };
  const same = () => {
    const p = printed, atlas = SpriteAtlas.textures; if (redone || p.rows !== rows || p.shared !== shared || p.x0 !== x0 || p.z0 !== z0 || p.index !== atlas.index || p.rgba !== atlas.rgba || !own.every((t, i) => t === p.own[i])) return false;
    return alike(inst, p.inst, rows * ROW);
  };
  // 上一格才畫過、有變的只有 NPC、而且都還在半步以內：這一格沿用（主角只有姿勢換了一張也等到下一格）。人換了、主角或怪物動了一點，都照舊重畫
  const others = () => { const L = []; for (let k = 0; k < rows; k++) if (!mates[k].npc) L.push(...inst.subarray(k * ROW, k * ROW + ROW)); return L; }; // 主角、怪物、其他玩家的那幾筆
  const near = () => {
    const L = printed.who; if (printed.kept || printed.x0 !== x0 || printed.z0 !== z0 || L.length !== drawn.length) return false; let any = false;
    for (const [i, w] of drawn.entries()) { if (L[i] !== w) return false; const d = len(w.x - w.px0, w.z - w.pz0); if (w.npc) { if (d > STILL + w.lag) return false; any ||= w.lag > 0; } }
    const fixed = others(); return printed.kept = any && fixed.length === printed.fixed.length && alike(fixed, printed.fixed, fixed.length);
  };
  // 更省的一格：畫面上只有主角和 NPC、鏡頭和主角都沒動、上一格才畫過 → 光源、傾斜、貼哪幾格都不算，NPC 只走完這一格的路
  let steps = 1; // 上次算到現在走了幾格
  const lens = new Float64Array(16), rest = () => {
    const L = printed.who, me = hero(), m = Camera.modelView; if (!tex || !sentTiles || printed.kept || !L.length || cast.length !== printed.cast || !printed.npc) return false;
    for (let i = 0; i < 16; i++) if (Math.abs(m[i] - lens[i]) > 1e-4) return false;
    for (const w of cast) { const e = w.e, p = e.position; if (e.remove_tick || !w.drawn || w.drawn !== paints) return false; if (e === me) { if (p[0] !== w.ex || p[1] !== w.ey) return false; continue; } if (!w.npc) return false; if (e.walk?.total) step(e); if (len(p[0] - w.ex, p[1] - w.ey) > STILL + 2 * w.lag) return false; }
    return true;
  };
  function update() {
    if (rest()) { fresh = false; printed.kept = true; steps = 2; return; }
    const laid = sentTiles, was = tiles;
    const me = hero()?.position, t = now(), ms = t - last, env = light.env, lamps = light.lamps, m = Camera.modelView;
    last = t; fresh = false; rows = tiles = own.length = drawn.length = 0; sentTiles = false; stamp++;
    if (!me) return;
    const rl = Math.hypot(m[0], m[8]) || 1, reachPx = Camera.projection ? Math.abs(Camera.projection[5]) * innerHeight / 2 : Infinity, rx = right[0] = m[0] / rl, rz = right[1] = m[8] / rl, tilt = m[9] * rx - m[1] * rz, level = -m[5]; // 畫面的右邊；(-rz, rx)＝往遠處。往遠處走 1 格：畫面往上 tilt（抬頭看是負的）、離鏡頭遠 level
    x0 = Math.floor(me[0] + 0.5) - S / 2; z0 = Math.floor(me[1] + 0.5) - S / 2; // 對齊整格：主角走動時遮罩的像素格不滑動，影子邊緣不閃
    for (let i = cast.length; i--;) if (cast[i]?.e.walk?.total) step(cast[i].e); // 影子比人先畫：先把這一格的路走完，不然影子永遠慢一格（每秒 30 格＝0.22 格，往遠處走就掉在腳下面）。倒著數：走到底可能當場收掉一個人
    const sun = { dir: light.sun, power: env?.indoor ? A.cave : 0.6 * (env ? lum(...env.tod.sun) * env.weather.sunDim : 1) }, tick = Date.now(); // 0.6：烘焙的太陽光（BAKE_LIGHT.sun 亮度 0.88 × 仰角）
    const day = lamps.length ? null : pickCast([0, 0, 0], sun, lamps); // 沒有燈：每個人背的都是同一個太陽（月亮），一格算一次
    for (const w of cast) {
      if (drawn.length >= A.actors) break;
      const e = w.e, p = e.position, x = p[0] + 0.5, z = p[1] + 0.5, y = -Altitude.getCellHeight(p[0], p[1]), was = w.cast;
      if (Math.abs(x - x0 - S / 2) > S / 2 - 1 || Math.abs(z - z0 - S / 2) > S / 2 - 1) continue;
      const c = w.cast = light.flat ? null : followCast(was, lamps.length ? pickCast([x, y, z], sun, lamps, was) : day, ms);
      const slant = c ? len(c.dx, c.dz) : 1, k = Math.min(1, A.most / Math.max(1, slant * w.t)), dx = c ? c.dx * k : 0, dz = c ? c.dz * k : 1, size = slant * k;
      const side = (-dz * rx + dx * rz) / size; // 剪影的右邊朝畫面右邊（來源固定一邊，光從鏡頭後面來時人形左右相反）；快要正側面時沿用上一次，不來回翻
      if (c) c.flip = Math.abs(side) < 0.1 && was?.flip ? was.flip : side < 0 ? -1 : 1;
      const flip = c?.flip ?? 1, wide = w.foot; w.narrow = Math.max(0.3, Math.abs(side));
      const low = w.sole, base = w.base = low > 0 ? low : Math.max(Math.min(0, low + A.sole), -A.sink), rest = w.rest = w.pose !== w.was || ms > 300 ? low : w.rest + (low - w.rest) * (1 - Math.exp(-ms / (low < w.rest ? A.fallMs : A.riseMs))), land = Math.min(Math.max(1 - rest / A.lift, 0), 1); w.was = w.pose; // 飛行怪、跳起來的那幾格（最低點比站的位置高）：照舊貼在腳下那一格，不跟著離地高度飄走
      // 影子從「畫面上兩腳中間」正後面的那一點地面長出去：那一點比站的位置高 up 格（鏡頭座標），順著視線落在地上＝往遠處 up × long 格（long＝1／dip，貼地時封頂）。鏡頭高低、抬頭低頭同一條算式
      const hill = Math.min(Math.max(Altitude.getCellHeight(p[0] + rz / 2, p[1] - rx / 2) - Altitude.getCellHeight(p[0] - rz / 2, p[1] + rx / 2), -1), 1); // 往遠處走 1 格，地面降多少（y 往下是正；懸崖邊封頂）：山坡上的圈才不會拉過頭
      const far = -(m[2] * x + m[6] * y + m[10] * z + m[14]), sight = (m[1] * x + m[5] * y + m[9] * z + m[13]) / far, up = land * (A.lift * (level - m[6] * sight) + Math.max(rest, -A.sink - A.sole) + A.mid * wide), dip = tilt + m[5] * hill - (level - m[6] * hill) * (sight + up / far), long = dip > 0 ? Math.min(1 / dip, dip / (A.grazing * A.grazing)) : 0, away = up * long, deep = 0.55 + Math.max(0, A.round * long - 0.55) * land; // 離地的那一圈維持原樣（地上 0.55 倍扁）
      w.x = x - rz * away; w.z = z + rx * away; w.dx = dx; w.dz = dz; w.ax = -dz / size * flip; w.az = dx / size * flip;
      const vx = (w.x - w.sx) / steps, vz = (w.z - w.sz) / steps, half = len(vx, vz) / 2; w.sx = w.x; w.sz = w.z; w.vx = vx / 2; w.vz = vz / 2; w.npc = e.objecttype === e.constructor.TYPE_NPC; w.lag = w.npc && half > 0.0005 && half * reachPx / far <= LEAD ? LEAD * far / reachPx : 0;
      w.lamp = Boolean(c?.id); w.gain = c ? c.o * (w.lamp || !env?.indoor ? 1 : A.caveDim) : 0;
      w.fade = e.remove_tick ? Math.max(0, 1 - (tick - e.remove_tick) / e.remove_delay) || 0 : 1; w.solid = 1 / Math.max(0.05, e.effectColor?.[3] ?? 1);
      drawn.push(w); w.px = x; w.py = y; w.pz = z; w.deep = deep;
      blob[1] = base; blob[2] = blob[3] = wide * 2; // 腳下貼地那一小圈（舊影子 SHADOW_FS core）：兩種光都擋；沒有能投影的光時只剩它
      row(w, blob, 0, 4, 0, 0, 0, (light.flat ? 1 : A.contact + (A.grip - A.contact) * land) * w.fade, 1, rx, rz, -rz * deep, rx * deep);
      if (c) for (let i = w.from; i < w.to; i++) if (!layTex[i]) layer(w, i, w.fade);
    }
    shared = rows; steps = 1;
    for (const w of drawn) if (w.gain > 0) for (let i = w.from; i < w.to; i++) if (layTex[i]) { const was = rows; layer(w, i, lay[i * 12 + 8] ? w.fade : w.solid); if (rows > was) own.push(layTex[i]); } // 自己的貼圖：玩家的合成圖（透明度已含身體的淡出與隱身，除回去＝和舊影子一樣濃）
    if (tex && laid && near()) { [tiles, sentTiles, own.length] = [was, true, 0]; return; }
    if (tex && laid && same()) { tiles = was; sentTiles = true; own.length = 0; return; } // 遮罩和已經送上去的地面格都沿用
    for (const w of drawn) { if (w.lag) { w.x += w.vx; w.z += w.vz; } w.px0 = w.x; w.pz0 = w.z; } printed.fixed = others();
    for (let k = 0; k < rows; k++) { const w = mates[k], o = k * ROW; if (w.lag) { inst[o] = w.x; inst[o + 1] = w.z; } }
    for (const w of drawn) { // 貼哪幾格：遮罩要重畫才算，沒變的沿用上面那批
      who = w; if (w.cast) silhouette(w);
      const wide = w.foot, far = edge / w.deep; for (const k of [1, 0.72]) shadowCells(w.x, w.z, rx, rz, -rz * w.deep, rx * w.deep, -wide * k - edge, wide * k + edge, -wide * (1.72 - k) - far, wide * (1.72 - k) + far, paste); // 腳下那一小圈：左右 wide、前後 deep 倍（上面 row 那一筆）；橫一塊、直一塊疊成十字，圓都在裡面（0.72 > √½），四個空角不貼
    }
    redone = printed.kept = false; printed.who = drawn.slice(); paints++; printed.cast = cast.length; printed.npc = drawn.some(w => w.lag > 0); lens.set(m); for (const w of drawn) { w.drawn = paints; w.ex = w.e.position[0]; w.ey = w.e.position[1]; } Object.assign(printed, { rows, shared, x0, z0, index: SpriteAtlas.textures.index, rgba: SpriteAtlas.textures.rgba }); printed.inst.set(inst.subarray(0, rows * ROW)); printed.own.length = 0; printed.own.push(...own);
    if (!tex) make(); else gl.bindFramebuffer(gl.FRAMEBUFFER, fb);
    gl.viewport(0, 0, A.res, A.res); gl.clearBufferfv(gl.COLOR, 0, NONE);
    if (rows) paint();
  }
  const layer = (w, i, k) => { const j = i * 12; row(w, lay, j, lay[j + 8] + (w.lamp ? 8 : 0), lay[j + 9], lay[j + 10], (w.t - w.base) * 0.4, w.gain * k, w.narrow, w.ax, w.az, w.dx, w.dz); };
  function paint() {
    const depth = gl.isEnabled(gl.DEPTH_TEST), blend = gl.isEnabled(gl.BLEND), u = maskP.uniform, atlas = SpriteAtlas.textures;
    gl.disable(gl.DEPTH_TEST); gl.enable(gl.BLEND); gl.blendEquation(gl.MAX);
    gl.useProgram(maskP); gl.uniform3f(u.uRect, x0, z0, 1 / S); gl.uniform1f(u.uIndexSize, atlas.indexSize);
    gl.uniform1i(u.uIndex, UNIT.index); gl.uniform1i(u.uRGBA, UNIT.rgba); gl.uniform1i(u.uOwn, UNIT.own);
    gl.activeTexture(gl.TEXTURE0 + UNIT.index); gl.bindTexture(gl.TEXTURE_2D_ARRAY, atlas.index); gl.activeTexture(gl.TEXTURE0 + UNIT.rgba); gl.bindTexture(gl.TEXTURE_2D_ARRAY, atlas.rgba);
    gl.activeTexture(gl.TEXTURE0 + UNIT.own); gl.bindTexture(gl.TEXTURE_2D, atlas.palettes); // 共用那一筆不讀它，但瀏覽器要求每個取樣器都綁著貼圖
    gl.bindVertexArray(maskVao); gl.bindBuffer(gl.ARRAY_BUFFER, maskBuf); gl.bufferData(gl.ARRAY_BUFFER, inst, gl.STREAM_DRAW, 0, rows * ROW);
    point(0); gl.drawArraysInstanced(gl.TRIANGLE_STRIP, 0, 4, shared);
    for (let i = 0; i < own.length; i++) { gl.bindTexture(gl.TEXTURE_2D, own[i]); point(shared + i); gl.drawArraysInstanced(gl.TRIANGLE_STRIP, 0, 4, 1); }
    gl.bindTexture(gl.TEXTURE_2D, null); gl.activeTexture(gl.TEXTURE0); gl.bindVertexArray(null); gl.bindBuffer(gl.ARRAY_BUFFER, null);
    gl.blendEquation(gl.FUNC_ADD); if (!blend) gl.disable(gl.BLEND); if (depth) gl.enable(gl.DEPTH_TEST);
    own.length = 0; // 不留著別人的貼圖
  }
  const prepare = PostProcess.prepare;
  PostProcess.prepare = function (...args) { if (active()) { opened = true; if (fresh) update(); } else { opened = fresh = false; tiles = 0; if (tex && amount() > 0) drop(); } return prepare.apply(this, args); }; // 畫質平衡器收到 0：剪影、遮罩、貼地都不做，遮罩貼圖留著（回來不重配），也不畫收掉前的舊剪影 // 接著 beforeRenderPass 自己綁畫面的 framebuffer 與 viewport（PostProcess.js:100-108）

  // ---- 貼地：模型之後、腳下特效與角色之前（MapRenderer.js:390）
  function draw(modelView, projection, fog) {
    const u = layP.uniform, blend = gl.isEnabled(gl.BLEND), [a, b, c, d] = glState.blend, mask = glState.depthMask, program = glState.program;
    gl.useProgram(layP); gl.uniformMatrix4fv(u.uMV, false, modelView); gl.uniformMatrix4fv(u.uP, false, projection);
    gl.uniform3f(u.uRect, x0, z0, 1 / S); gl.uniform3f(u.uFog, fog?.use && fog.exist ? 1 : 0, fog?.near ?? 0, fog?.far ?? 1);
    if (light.env?.indoor) gl.uniform3f(u.uRoom, A.caveBase, A.caveLamp, 1); else gl.uniform3f(u.uRoom, 1, 0, light.env?.direct ?? 1);
    gl.activeTexture(gl.TEXTURE0 + UNIT.mask); gl.bindTexture(gl.TEXTURE_2D, tex); gl.activeTexture(gl.TEXTURE0); gl.uniform1i(u.uMask, UNIT.mask); gl.uniform1f(u.uK, amount());
    light.uniforms(layP);
    gl.bindVertexArray(layVao);
    if (!sentTiles) { sentTiles = true; gl.bindBuffer(gl.ARRAY_BUFFER, layBuf); gl.bufferData(gl.ARRAY_BUFFER, ground, gl.STREAM_DRAW, 0, tiles * CELL); gl.bindBuffer(gl.ARRAY_BUFFER, null); }
    gl.enable(gl.BLEND); gl.blendFuncSeparate(gl.ZERO, gl.SRC_COLOR, gl.ZERO, gl.ONE); gl.depthMask(false);
    gl.drawArraysInstanced(gl.TRIANGLES, 0, 6, tiles);
    gl.bindVertexArray(null); gl.blendFuncSeparate(a, b, c, d); gl.depthMask(mask); if (!blend) gl.disable(gl.BLEND); gl.useProgram(program);
  }
  const effects = EffectManager.render;
  EffectManager.render = function (...args) { if (args[5] && tiles && tex && active()) draw(args[1], args[2], args[3]); return effects.apply(this, args); };
  const free = Ground.free;
  Ground.free = function (...args) { drop(); floor = []; cast.length = 0; return free.apply(this, args); }; // 離開地圖（MapRenderer.js:276 free）

  light.take(true);
  return {
    // 這個人現在的輪廓（玩家的合成圖那一張）：{ tex, uv: [左, 上, 右, 下], w, h }；怪物、分層的、還沒畫過＝null。給霧裡的巨人影子用（odin-gfx-seafog-touch.mjs）
    outline(e) { const w = people.get(e); if (!w || w.to - w.from !== 1 || !layTex[w.from]) return null; const j = w.from * 12; return { tex: layTex[w.from], uv: [lay[j + 4], lay[j + 5], lay[j + 6], lay[j + 7]], w: Math.abs(lay[j + 2]), h: Math.abs(lay[j + 3]) }; },
    drew: e => !active() || people.get(e)?.round === round, // 上一輪真的畫出來了（隱身的、看不見的觸發點不算）
    force(v) { forced = v === false ? false : null; light.take(forced !== false); }, // 診斷／改前改後對照用：false＝當場回舊影子
    contextRestored() { tex = fb = null; forget(); }, // 換了新的 WebGL 環境（odin-rbl-context.mjs）：開機後才建的遮罩不會重放，下一幀重建
    diagnostics: () => ({ active: active(), actors: drawn.length, paints, rows, shared, tiles, bytes: { texture: tex ? A.res * A.res * 2 : 0, buffers: inst.byteLength + ground.byteLength, js: 2 * inst.byteLength + ground.byteLength + lay.byteLength + seen.byteLength + floor.length * 4 } }),
  };
}
