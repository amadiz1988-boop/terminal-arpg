// G8L-211 諸神黃昏斷界：主角身上的星雲（使用者 12/23 R49、R51、「真的繞著身體」「要像星雲、不要像牛奶的水花」）。就是這一輪等一下要被劈開的那一張，劈完換下一張。
// 腳下＝一塊透得到草地的星雲，貼著地面、慢慢轉。繞身＝一圈真的繞著身體的雲：36 團柔邊的雲（四團裡有一團是細長的雲絲）沿著螺旋軌道排，一頭濃、在胸口，另一頭散在腳邊；再加 24 顆小星點。
// 每一團照軌道在主角前面還是背後，分兩批畫，主角夾在中間：轉到背後就被擋住。沒有輪廓線：濃度來自星雲圖自己的明暗（比附近亮＝雲氣，比附近暗＝塵埃，只吸光不發光）乘上雜訊。
// 混色＝預乘透明度，「吸掉多少後面的光」和「自己發多少光」分開算（NVIDIA《Transparency (or Translucency) Rendering》、GPU Gems 第 6 章 Fire in the Vulcan Demo 的煙火粒子）：白天的草地很亮，只加亮會洗成一片白。
// 雲氣慢慢翻捲＝取樣座標先用雜訊扭過再取（網域扭曲，公開技巧）。這兩樣都只用觀念、程式自己寫；常見的體積雲範例（Inigo Quilez）是非商業授權，沒有拿。
// 畫法照 Legacy：腳下同 Renderer/Effects/GroundAura.js（世界座標的平面、離鏡頭近一點才不會被地面吃掉）；繞身的走法同 RotateLine.js（雲帶一圈圈繞著人），每一團是面向鏡頭的小圖（SpriteRenderer）。
// 省（FPS-6）：一團雲裡面的紋路又慢又重（以前每點 16 次亂數＋讀 2 次圖），而且和鏡頭、站在前面還是背後都無關 → 36 團先各自畫進一張小圖的一格（brew，一秒 20 次，在場景開始之前），場景裡照原來的位置、大小、深度貼上去，
//   每點只讀小圖一次；亂數也改讀一張小圖（grain）。做法同 Harris、Lastra《Real-Time Cloud Rendering》（2001）的動態替身圖：雲先畫成小圖、隔幾格才重畫。沒有用「整片雲先畫進半張畫面再貼回」（GPU Gems 3 第 23 章）：
//   貼回去時前後只剩一個深度，貼地、樹和怪擋住的地方會變；要等鏡頭算好才能畫，等於場景畫到一半換畫布；貼回那兩趟要蓋住整片雲的外框，近鏡頭塗的點並沒有比較少。撐不住時先把小圖減半、一秒 10 次，再不行才只留腳下。
// 每格最多五次小繪製、不配置任何東西；眼睛關了舞台不畫，這裡也就不跑。
const clamp = (x, a = 0, b = 1) => Math.min(b, Math.max(a, x)), mix = (a, b, t) => a + (b - a) * t;
// ★ 數值。at 神力幾成換下一個樣子（同小跳 STEP.at，跟鼓對上）；foot 腳下半徑（格）、solid 腳下多濃、swirl 繞身多濃、tall 繞身多高（1＝到胸口）；creep 兩關之間先長到下一關的幾成；growMs 長大的快慢；
// load 神力幾成開始載圖；turnMs 腳下轉一圈多久、orbitMs 繞身轉一圈多久；beat 心跳時亮幾成；pull 往鏡頭拉近幾格（腳下、背後、前面）；steep 地面高低最多跟幾格（懸崖邊不垂下去）；
// hero 主角算幾格高。主角在畫面上越大（沉浸的近鏡頭），few 佔幾成開始減團數、幾成減到剩 KEEP 第一個數（濃度約剩一半，臉前面再淡一點）；less 再近一點減到第二個數（畫素量不比正常距離多）；near 幾成開始收、幾成完全不畫，只留腳下
export const AURA = Object.freeze({ at: Object.freeze([0.2, 0.4, 0.6, 0.8]), foot: Object.freeze([0.75, 1.25, 1.7, 2.07]), solid: Object.freeze([0.5, 0.85, 0.95, 1]), swirl: Object.freeze([0, 0, 0.5, 1]), tall: Object.freeze([0.6, 0.6, 0.62, 1]),
  creep: 0.35, growMs: 230, load: 0.1, turnMs: 56000, orbitMs: 7000, beat: 0.5, pull: Object.freeze([0.35, 2, 2.2]), steep: 1.2, retryMs: 30000, hero: 2.9, few: Object.freeze([0.3, 0.42]), less: Object.freeze([0.45, 0.62]), near: Object.freeze([0.75, 0.9]), cell: Object.freeze([128, 64]), brewMs: Object.freeze([48, 100]) }); // cell 一團雲的小圖最多幾點見方、brewMs 多久重畫一次（平常、撐不住時）
const PUFFS = 36, KEEP = [13, 8], STARS = 24, SEG = 8, GRID = 6, GRAIN = 128, UNIT = 18, RANGE = 2.2; // 幾團雲、近鏡頭剩幾團（近、很近）、幾顆星、一團切成幾段（雲絲要彎）；小圖一排幾格、亂數小圖邊長、它綁在第幾個貼圖單元（0～31 都有人用；18 和城鎮地面的凹凸輪流用，畫之前要綁回自己的：odin-gfx-look.mjs stone）、小圖存到多亮
const KEYS = ['foot', 'solid', 'swirl', 'tall'];
// 神力 → 現在該長成什麼樣子，寫進 out。過一關（和那一聲鼓同時）明顯長大一截，兩關之間慢慢長
export function auraAt(level, out = {}) {
  let i = 3; while (i >= 0 && !(level >= AURA.at[i] - 1e-6)) i--; if (i < 0) { out.foot = AURA.foot[0] * 0.6; out.solid = out.swirl = 0; out.tall = AURA.tall[0]; return out; }
  const q = i < 3 ? clamp((level - AURA.at[i]) / (AURA.at[i + 1] - AURA.at[i])) * AURA.creep : 0;
  for (const key of KEYS) { const list = AURA[key]; out[key] = list[i] && i < 3 ? mix(list[i], list[i + 1], q) : list[i]; } return out;
}

// 主角在這個鏡頭裡佔畫面多高（幾成）。直接用投影算，不管鏡頭是誰在動；沒有漸變：鏡頭硬切的那一格就對
export function shareAt(mv, pr, pos) {
  const a = pos[0] + 0.5, b = -pos[2], c = pos[1] + 0.5, x = mv[0] * a + mv[4] * b + mv[8] * c + mv[12], y = mv[1] * a + mv[5] * b + mv[9] * c + mv[13], z = mv[2] * a + mv[6] * b + mv[10] * c + mv[14];
  return AURA.hero * Math.abs(pr[5] / (pr[3] * x + pr[7] * y + pr[11] * z + pr[15])) / 2;
}
const past = (share, range) => { const u = clamp((share - range[0]) / (range[1] - range[0])); return u * u * (3 - 2 * u); };
export const farOf = share => 1 - past(share, AURA.near), fewOf = share => past(share, AURA.few), lessOf = share => past(share, AURA.less); // 繞身剩幾成（1～0）；團數減到哪（0 還沒減～1 減完）：兩段

export const AURA_GLSL = {
  AURA_VS: `#version 300 es
precision highp float; uniform mat4 uMV, uPR; uniform vec3 uAt; uniform vec4 uSize; uniform float uKind, uOrbit, uTime, uH[49]; uniform vec2 uFew; out vec2 vP, vB; flat out vec4 vG, vK;
uint mixed(uint n) { n = (n ^ (n >> 15)) * 2246822519u; n = (n ^ (n >> 13)) * 3266489917u; return n ^ (n >> 16); }
vec4 hash4(float f) { uint n = uint(f) * 4u + 1301u; return vec4(mixed(n) & 0xffffffu, mixed(n + 1u) & 0xffffffu, mixed(n + 2u) & 0xffffffu, mixed(n + 3u) & 0xffffffu) / 16777215.; } // 整數亂數：每張顯示卡排出來的雲都一樣
vec3 path(float s, float lane, float lift, float wob) { // 軌道：s 0 頭（濃、在胸口）→ 1 尾（散、在腳邊）；回傳離主角腳下多遠（東、高、北），單位格
  float a = uOrbit - s * 5.7 + wob; return vec3(cos(a), 0., sin(a)) * (mix(1.02, 1.5, s) + lane * .5) + vec3(0., (mix(1.75, .22, pow(s, .8)) + lift + .2 * sin(a + 1.)) * uSize.x, 0.); }
void main() { vec4 v; float vZ = 0.; vG = vK = vec4(0.); vB = vec2(9.); mat3 m = mat3(uMV); int c = gl_VertexID / 6, k = gl_VertexID % 6; ivec2 e = ivec2(k == 1 || k == 2 || k == 4 ? 1 : 0, k == 2 || k == 4 || k == 5 ? 1 : 0);
  if (uKind < .5) { ivec2 g = ivec2(c % 6, c / 6) + e; vP = vec2(g) / 3. - 1.; // 腳下：6×6 格的網，每個點貼著地面的高低（uH＝比主角腳下高幾格）；uSize.x 半徑
    v = uMV * vec4(uAt + vec3(vP.x * uSize.x, -.03 - uH[g.y * 7 + g.x], vP.y * uSize.x), 1.); }
  else { float n = float(gl_InstanceID); vec2 q = vec2(e) * 2. - 1.; vec3 p; // 繞身：uSize.x 多高（長大時）、uSize.y 這一批畫前面（1）還是背後（−1）
    if (uKind > 1.5 && uKind < 2.5) { vec4 h = hash4(n + 400.), g = hash4(n + 500.); float s = pow(h.x, 1.3); p = path(s, (h.y - .5) * 2.2, (h.z - .5) * 1.3, .3 * sin(uTime * .17 + g.x * 6.28)); // 星點：大小、亮度不一，慢慢閃
      vP = q; v = uMV * vec4(uAt + vec3(p.x, -p.y, p.z), 1.); vZ = (m * vec3(p.x, 0., p.z)).z; vK.x = (.35 + .65 * pow(.5 + .5 * sin(uTime * mix(.9, 2.6, g.z) + g.w * 6.28), 1.5)) * mix(1., .55, s); vK.y = vK.x * .5; vK.x *= mix(.55, 1., smoothstep(-1., 1., vZ)); v.xy += q * mix(1., .5, uFew.x) * mix(.028, .085, g.y * g.y * g.y) * mix(.85, 1.2, smoothstep(-1.2, 1.2, vZ)); }
    else { vec4 h = hash4(n), g = hash4(n + 100.); bool silk = mod(n, 4.) > 2.5; float rank = mod(n * 29., ${PUFFS}.), s = pow((n + h.x * .9) / ${PUFFS}., 1.25); int i = int(rank + .5); vec2 at = vec2(i % ${GRID}, i / ${GRID}); // 頭那一端排得密；at：小圖裡是第幾格（用整數除：小數的 mod 在剛好整除時，有的顯示卡會差一格）
      if (uKind > 2.5) { vP = q; vG = vec4(g.xy * .36 + .32, uTime * .004 * (g.w - .3), mix(.17, .3, h.w)); vK = vec4(silk ? mix(.8, .3, s) * mix(.45, 1.05, g.y) : mix(1.35, .26, s) * mix(.45, 1.25, g.y), h.y, silk ? 1. : 0., s); gl_Position = vec4((at + vec2(e)) / ${GRID / 2}. - 1., 0., 1.); return; } // 先畫進小圖：每團一格
      float keep = rank < ${KEEP[1]}. ? 1. + .45 * uFew.y : rank < ${KEEP[0]}. ? 1. - uFew.y : 1. - uFew.x; if (keep < .004) { gl_Position = vec4(2., 2., 2., 1.); return; }
      q.x = float(c + e.x) / ${SEG / 2}. - 1.; q.y *= 1. - .64 * q.x * q.x * q.x * q.x; float w = .24 * sin(uTime * .19 + h.y * 6.28) + (h.z - .5) * .1, lane = h.z - .5, lift = (h.w - .5) * .7; // 雲是圓的：兩頭收窄，少塗一成六的空白；每團快慢略不同，會互相錯開
      p = path(s, lane, lift, w); vec3 p2 = path(s - .02, lane, lift, w), p3 = path(s - .06, lane, lift, w); vec2 go = (m * vec3(p2.x - p.x, p.y - p2.y, p2.z - p.z)).xy, g3 = (m * vec3(p3.x - p2.x, p2.y - p3.y, p3.z - p2.z)).xy; float len = length(go), along = smoothstep(0., .11, len); vec2 dir = len > 1e-4 ? go / len : vec2(1., 0.), d3 = normalize(g3 + 1e-5); // 順著軌道在畫面上的走向拉長；走向再往前變多少＝彎度
      float z = mix(.55, 1.05, g.x) * mix(1.2, .85, s) * mix(1., .9, uFew.x) * mix(1., .89, uFew.y), bend = silk ? clamp((dir.x * d3.y - dir.y * d3.x) * 2.6, -1.4, 1.4) * along : 0.; vec2 r = z * (silk ? vec2(mix(.8, 1.9, along), mix(.3, .62, g.w)) : vec2(mix(1., 1.7, along), mix(1., .66, along))), o = q * r;
      o.y = o.y * (silk ? mix(.55, 1.15, .5 + .5 * sin(q.x * 2.3 + g.z * 6.28)) : 1.) + bend * r.x * .42 * q.x * q.x; // 雲絲：彎的、粗細不一
      vP = (at + q * .5 + .5) / ${GRID}.; v = uMV * vec4(uAt + vec3(p.x, -p.y, p.z), 1.); vZ = (m * vec3(p.x, 0., p.z)).z; vK.y = keep * ${RANGE}; vK.x = vK.y * mix(.62, 1., smoothstep(-1., 1., vZ)); /* 越到背後越暗 */ v.xy += dir * o.x + vec2(-dir.y, dir.x) * o.y; }
    if ((vZ >= 0.) != (uSize.y > 0.)) { gl_Position = vec4(2., 2., 2., 1.); return; } vB = (v.xy - (uMV * vec4(uAt, 1.)).xy); } // 不是這一批的：整團不畫。vB 離主角腳下多遠（畫面上，格）
  gl_Position = uPR * v; vec4 d = uPR * (v + vec4(0., 0., uSize.w, 0.)); gl_Position.z = d.z / d.w * gl_Position.w; }`, // uSize.w 往鏡頭拉近幾格（只改深度）
  AURA_FS: `#version 300 es
precision highp float; in vec2 vP, vB; flat in vec4 vG, vK; out vec4 o; uniform sampler2D uNeb, uGrain; uniform vec4 uSize; uniform float uKind, uA, uLight, uTurn, uTime; uniform vec2 uFew; uniform vec3 uTone;
const vec3 LUM = vec3(.3, .59, .11);
float vn(vec2 p) { vec2 i = floor(p), f = p - i; return textureLod(uGrain, (i + f * f * (3. - 2. * f) + .5) / ${GRAIN}., 0.).r; } // 平滑的亂數：四個角的值在 grain 那張小圖，顯示卡自己內插
vec3 vivid(vec3 c, float k) { c = max(mix(vec3(dot(c, LUM)), c, k), 0.); return c / max(1., max(max(c.r, c.g), c.b)); } // 加飽和，不超過滿格
vec3 gas(vec2 uv, float lod, out float dens, out float dust) { vec3 n = textureLod(uNeb, uv, lod).rgb; float avg = dot(textureLod(uNeb, uv, 5.).rgb, LUM), k = dot(n, LUM) / (avg + .06); dens = smoothstep(.55, 1.6, k); dust = (1.0 - smoothstep(.4, .85, k)); return vivid(n * mix(1.5, .8, smoothstep(.25, .6, avg)), 1.7); } // 星雲圖的一點：比附近亮多少＝雲氣多濃、比附近暗多少＝塵埃；淺色的圖不再加亮
void main() { float dens, dust; vec3 em; float ab;
  if (uKind > 2.5) { float r2 = dot(vP, vP); if (r2 > 1.) { o = vec4(0.); return; } vec2 uv = vG.xy + vec2(vP.x * 1.15 - vG.z * 30., vP.y * .72) * vG.w; float fine = mix(9., 38., uFew.x); uv += (vec2(vn(uv * fine + uTime * .05), vn(uv * fine + 31. - uTime * .04)) - .5) * mix(.07, .034, uFew.x); vec3 n = gas(uv, vK.z > .5 ? 2.2 : 1.3, dens, dust); // 一團雲自己的樣子。取樣座標慢慢扭＝雲氣翻捲；近鏡頭放大十幾倍，扭得細一點，看不出貼圖的格子
    float wisp = vn(vP * vec2(1.9, 3.4) + vK.y * 40. + uTime * .06) * .62 + vn(vP * vec2(4.1, 8.3) * mix(1., 2.3, uFew.x) - vK.y * 17.) * .38, f = pow(1. - r2, vK.z > .5 ? 2.1 : 1.6) * smoothstep(.26, .74, wisp) * vK.x, head = 1. - smoothstep(0., .55, vK.w);
    o = sqrt(min(vec4(n * (dens * 1.15 + .16) * (1. - .55 * dust), dens * .5 + .13 + dust * mix(.32, .6, head)) * f / ${RANGE}, 1.)); return; } // 開根號存：暗的地方才不會一階一階
  if (uKind < .5) { float c = cos(uTurn), s = sin(uTurn), r = length(vP); vec3 n = gas(mat2(c, s, -s, c) * vP * .5 + .5, 0., dens, dust); // 腳下
    float w = vn(vP * 3.1 + 7.) * .5 + vn(vP * 7.3) * .25, e = (1.0 - smoothstep(.35, 1., r + (w - .37) * .7)) * (1.0 - smoothstep(.9, 1., r)), top = max(max(n.r, n.g), max(n.b, .02)); // 邊緣是一縷縷散掉，不是圓
    em = (n * (.42 + .42 * dens) + n / top * .11 * (1. - dens)) * e; ab = clamp(.52 + .24 * dens + .16 * dust, 0., .82) * e; } // 深色的地方補一點乾淨的本色：疊在黃綠的草地上才不會變濁
  else { vec4 c; if (uKind > 1.5) c = vec4(mix(vec3(1.), vivid(uTone, 1.5), .45), 1.) * max(exp(-dot(vP, vP) * 7.) - .001, 0.); else { c = textureLod(uNeb, vP, 0.); c *= c; } // 星點；雲團＝小圖裡它那一格（這時 uNeb 綁的是小圖）
    em = c.rgb * vK.x; ab = c.a * vK.y; vec2 q = vec2(abs(vB.x), vB.y);
    if (uSize.y > 0.) { float body = (1. - smoothstep(.3, .85, q.x)) * smoothstep(-.35, .1, q.y) * (1. - smoothstep(2.4, 3.1, q.y)); em *= 1. - .4 * body; ab *= 1. - .62 * body; } // 正好在主角身體前面：淡一半、少吸光，顏色留著、不會蒙一層灰
    if (uFew.x > 0.) { float face = uFew.x * (1. - smoothstep(.35, .75, q.x)) * smoothstep(1.5, 1.8, q.y); em *= 1. - .75 * face; ab *= 1. - .5 * face; } } // 近鏡頭臉前面再淡：下巴 1.8 格、眼睛 2 格、頭頂 2.5 格；皮膚本來就亮，光要收得比遮的多，不然變一片白
  o = vec4(min(em * uLight, .85), min(ab, .8)) * uA; }`, // 空的地方是 0＝不動；不用 discard，手機的晶片才能先比深度
};

// level() 神力 0～1；art() 這一輪的星雲 { name, aura 小圖的網址, tone }；look() 'full'｜'feet' 只留腳下、不轉（省電、畫質降級）；lit() 心跳現在多亮 0～1；
// ground(x, y) 那個位置的地面高度，座標同角色的 position（沒有＝當平的）；program() 編好的程式（還沒好＝null）；bitmap(url)、texture(圖, 選項)：odin-strike.mjs 共用的載圖；turn()：輪到了才上傳（出招中不插隊）
// main()：現在畫的是主畫面（子畫面、漫畫小格、定格的主角共用主畫面的小圖）；rough()：撐不住了，小圖先降一半
export function createAura({ gl, program, bitmap, texture, turn, level, art, ground = null, look = () => 'full', lit = () => 0, main = () => true, rough = () => false, now }) {
  const want = auraAt(0), show = auraAt(0), at = new Float32Array(3), H = new Float32Array(49), loc = {}; let P = null, vao = null, neb = null, grain = null, pot = null, near = 0, laid = false, name = '', tone = [1, 1, 1], busy = false, retry = -Infinity, last = 0, spin = 0, orbit = 0, time = 0, glow = 0;
  async function load(a) { // 換一張：舊的淡光了才換（平常那時神力剛歸零，本來就看不到）
    if (busy || now() < retry) return; busy = true; const mine = {}; owner = mine;
    try {
      const img = await bitmap(a.aura); await turn(); if (owner === mine) { if (neb) gl.deleteTexture(neb); neb = texture(img, { mip: true, wrap: gl.MIRRORED_REPEAT }); name = a.name; tone = a.tone ?? tone; } img.close();
    } catch (error) { retry = now() + AURA.retryMs; console.warn('[odin-strike] aura', error); } finally { if (owner === mine) busy = false; }
  }
  let owner = null; const was = [NaN, NaN, 0, 0]; // owner：還沒載完就被收掉，晚到的圖不要；was：上次量地面時的位置、半徑、高度。pot：雲團的小圖 { tex, fb, cell, at 何時畫的, few }；near：主畫面上主角多大；laid：這個鏡頭的參數腳下那一趟已經送過
  function scatter() { // 亂數小圖：每個格點的亂數先算好（以前著色器裡每點現算的同一條式子，所以紋路一模一樣）。綁在 UNIT，每次畫之前 ready 綁回來
    const d = new Uint8Array(GRAIN * GRAIN); for (let y = 0; y < GRAIN; y++) for (let x = 0; x < GRAIN; x++) { let n = (Math.imul(x < GRAIN / 2 ? x : x - GRAIN, 1664525) + Math.imul(y < GRAIN / 2 ? y : y - GRAIN, 22695477)) >>> 0; n = Math.imul(n ^ (n >>> 15), 2246822519) >>> 0; n ^= n >>> 13; d[y * GRAIN + x] = Math.round((n & 0xffffff) / 16777215 * 255); }
    grain = gl.createTexture(); gl.activeTexture(gl.TEXTURE0 + UNIT); gl.bindTexture(gl.TEXTURE_2D, grain); gl.texImage2D(gl.TEXTURE_2D, 0, gl.R8, GRAIN, GRAIN, 0, gl.RED, gl.UNSIGNED_BYTE, d); gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MIN_FILTER, gl.LINEAR); gl.activeTexture(gl.TEXTURE0);
  }
  function drop() { if (!pot) return; gl.deleteTexture(pot.tex); gl.deleteFramebuffer(pot.fb); pot = null; }
  function ready() { // 程式編好了：位置只查一次，不會變的參數只送一次
    const next = program(); if (!next) return false; if (next !== P) { P = next; for (const k of ['uMV', 'uPR', 'uAt', 'uSize', 'uKind', 'uA', 'uLight', 'uTurn', 'uOrbit', 'uTime', 'uFew', 'uTone', 'uNeb', 'uGrain', 'uH']) loc[k] = gl.getUniformLocation(P.p, k); gl.useProgram(P.p); gl.uniform1i(loc.uNeb, 0); gl.uniform1i(loc.uGrain, UNIT); }
    vao ??= gl.createVertexArray(); if (!grain) scatter(); else { gl.activeTexture(gl.TEXTURE0 + UNIT); gl.bindTexture(gl.TEXTURE_2D, grain); gl.activeTexture(gl.TEXTURE0); } return true;
  }
  function cloud(side, alpha, pull) { if (!pot) return; gl.bindTexture(gl.TEXTURE_2D, pot.tex); gl.uniform1f(loc.uA, alpha); gl.uniform4f(loc.uSize, show.tall, side, 0, pull); gl.uniform1f(loc.uKind, 1); gl.drawArraysInstanced(gl.TRIANGLES, 0, SEG * 6, PUFFS); gl.uniform1f(loc.uKind, 2); gl.drawArraysInstanced(gl.TRIANGLES, 0, 6, STARS); }
  function drape([x, y, z], r) { // 腳下那片貼著地面：主角走動或長大時才重量
    if (!ground || (Math.abs(x - was[0]) < 0.02 && Math.abs(y - was[1]) < 0.02 && Math.abs(r - was[2]) < 0.02 && z === was[3])) return; was[0] = x; was[1] = y; was[2] = r; was[3] = z;
    for (let j = 0; j < 7; j++) for (let i = 0; i < 7; i++) H[j * 7 + i] = clamp(ground(x + (i / 3 - 1) * r, y + (j / 3 - 1) * r) - z, -AURA.steep, AURA.steep) || 0;
  }
  function open(mv, pr, pos, share) {
    if (!ready()) return false; gl.useProgram(P.p); gl.bindVertexArray(vao); gl.activeTexture(gl.TEXTURE0); gl.depthMask(false); gl.blendFuncSeparate(gl.ONE, gl.ONE_MINUS_SRC_ALPHA, gl.ONE, gl.ONE_MINUS_SRC_ALPHA);
    if (laid) { laid = false; return true; } at[0] = pos[0] + 0.5; at[1] = -pos[2]; at[2] = pos[1] + 0.5; // laid：前面的接在腳下那一趟後面，同一個鏡頭，不重送。at：Legacy 的世界座標 x、−高度、y（SpriteRenderer.vs Project）
    gl.uniformMatrix4fv(loc.uMV, false, mv); gl.uniformMatrix4fv(loc.uPR, false, pr); gl.uniform3fv(loc.uAt, at); gl.uniform1f(loc.uLight, 1 + AURA.beat * glow); gl.uniform1f(loc.uTurn, spin * Math.PI * 2); gl.uniform3f(loc.uTone, tone[0], tone[1], tone[2]); gl.uniform1f(loc.uOrbit, orbit * Math.PI * 2); gl.uniform1f(loc.uTime, time); gl.uniform2f(loc.uFew, fewOf(share), lessOf(share)); return true;
  }
  function close() { gl.depthMask(true); gl.bindVertexArray(null); gl.bindTexture(gl.TEXTURE_2D, null); gl.blendFuncSeparate(gl.SRC_ALPHA, gl.ONE_MINUS_SRC_ALPHA, gl.ONE, gl.ONE_MINUS_SRC_ALPHA); }
  const seen = () => neb !== null && show.solid > 0.004;
  // 每格場景開始前叫一次：雲團先畫進小圖（雲氣翻得慢，隔兩格重畫一次就夠；鏡頭正在拉近時紋路跟著變，才每格重畫）。沒有雲（神力不到六成、省電、貼到臉上）＝什麼都不做，用不到了就還回去
  function brew() {
    if (!seen() || show.swirl <= 0.004) { drop(); return; } if (farOf(near) <= 0) return; const slow = rough() ? 1 : 0, most = AURA.cell[slow], need = Math.min(most, near * gl.drawingBufferHeight / 2), few = fewOf(near), t = now(); let cell = pot?.cell ?? 0;
    if (!cell || need > cell || cell > most || need < cell * 0.4) for (cell = 32; cell < need;) cell *= 2; // 一格多細看主角在畫面上幾點高（一半就夠，手機平常是 128）：電腦的小視窗用不著那麼細。少到四成才換小的，鏡頭來回推拉不會一直重建
    if (pot?.cell === cell && t - pot.at < AURA.brewMs[slow] && Math.abs(few - pot.few) < 0.004) return; if (!ready()) return; const n = cell * GRID;
    if (pot?.cell !== cell) { drop(); pot = { tex: gl.createTexture(), fb: gl.createFramebuffer(), cell }; gl.activeTexture(gl.TEXTURE0); gl.bindTexture(gl.TEXTURE_2D, pot.tex); gl.texStorage2D(gl.TEXTURE_2D, 1, gl.RGBA8, n, n); for (const [k, v] of [[gl.TEXTURE_MIN_FILTER, gl.LINEAR], [gl.TEXTURE_WRAP_S, gl.CLAMP_TO_EDGE], [gl.TEXTURE_WRAP_T, gl.CLAMP_TO_EDGE]]) gl.texParameteri(gl.TEXTURE_2D, k, v); gl.bindFramebuffer(gl.FRAMEBUFFER, pot.fb); gl.framebufferTexture2D(gl.FRAMEBUFFER, gl.COLOR_ATTACHMENT0, gl.TEXTURE_2D, pot.tex, 0); }
    else gl.bindFramebuffer(gl.FRAMEBUFFER, pot.fb);
    pot.at = t; pot.few = few; gl.viewport(0, 0, n, n); gl.disable(gl.BLEND); gl.useProgram(P.p); gl.bindVertexArray(vao); gl.activeTexture(gl.TEXTURE0); gl.bindTexture(gl.TEXTURE_2D, neb); gl.uniform1f(loc.uTime, time); gl.uniform2f(loc.uFew, few, 0); gl.uniform1f(loc.uKind, 3); gl.drawArraysInstanced(gl.TRIANGLES, 0, 6, PUFFS);
    gl.bindVertexArray(null); gl.bindTexture(gl.TEXTURE_2D, null); gl.enable(gl.BLEND); gl.bindFramebuffer(gl.FRAMEBUFFER, null); // 接著 PostProcess.prepare 綁自己的畫布與範圍
  }
  return {
    // 每格一次：往該有的樣子長過去。alive：主角在、沒倒地。沒畫的時候（定格、眼睛關著）時間不走，回來接著原來的樣子
    step(alive = true) {
      const t = now(), dt = clamp(t - last, 0, 60), kind = look(), a = art(), v = alive ? level() : 0; last = t; auraAt(v, want); if (kind === 'feet') want.swirl = 0;
      if (a && v >= AURA.load && a.name !== name) void load(a); if (a?.name !== name) want.solid = want.swirl = 0;
      if (!v && show.solid <= 0.004 && show.swirl <= 0.004) { show.solid = show.swirl = glow = 0; show.foot = want.foot; show.tall = want.tall; return; }
      const k = 1 - Math.exp(-dt / AURA.growMs); show.foot += (want.foot - show.foot) * k; show.solid += (want.solid - show.solid) * k; show.swirl += (want.swirl - show.swirl) * k; show.tall += (want.tall - show.tall) * k;
      const b = lit(); glow = b > glow ? b : glow + (b - glow) * k; if (kind === 'feet') return; spin = (spin + dt / AURA.turnMs) % 1; orbit = (orbit + dt / AURA.orbitMs) % 1; time = (time + dt / 1000) % 3600;
    },
    // 主角底下的：腳下那塊、繞到背後的雲（會被主角擋住）。alpha 主角自己的不透明度（躲藏時一起淡）。混色畫完還原成 Legacy 平常那一種
    under(mv, pr, pos, alpha = 1) { laid = false; if (!seen() || !(alpha > 0)) return; const share = shareAt(mv, pr, pos), far = farOf(share); if (main()) near = share; if (!open(mv, pr, pos, share)) return; gl.bindTexture(gl.TEXTURE_2D, neb); drape(pos, show.foot); gl.uniform1fv(loc.uH, H); gl.uniform1f(loc.uKind, 0); gl.uniform1f(loc.uA, show.solid * alpha); gl.uniform4f(loc.uSize, show.foot, 0, 0, AURA.pull[0]); gl.drawArrays(gl.TRIANGLES, 0, 216); if (show.swirl * far > 0.004) cloud(-1, show.swirl * alpha * far, AURA.pull[1]); close(); laid = true; },
    // 主角前面的：繞到前面的雲
    over(mv, pr, pos, alpha = 1) { if (!seen() || !(alpha > 0) || !pot) return; const share = shareAt(mv, pr, pos), far = farOf(share); if (show.swirl * far <= 0.004 || !open(mv, pr, pos, share)) return; cloud(1, show.swirl * alpha * far, AURA.pull[2]); close(); },
    brew,
    free() { owner = null; busy = false; if (neb) gl.deleteTexture(neb); if (grain) gl.deleteTexture(grain); if (vao) gl.deleteVertexArray(vao); drop(); this.lost(); },
    lost() { owner = null; busy = laid = false; neb = grain = pot = vao = P = null; name = ''; retry = -Infinity; auraAt(0, show); glow = 0; }, // WebGL 環境換過：舊的都沒了
    treads: () => seen() && show.solid > 0.4, // 腳下有星雲：主角不用再畫圓影
    state: () => ({ name, seen: seen(), ...show, glow, spin, orbit, bytes: (neb ? Math.round(256 * 256 * 4 * 4 / 3) : 0) + (grain ? GRAIN * GRAIN : 0) + (pot ? (pot.cell * GRID) ** 2 * 4 : 0) }),
  };
}
