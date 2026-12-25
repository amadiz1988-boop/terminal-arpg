// G8L-211 海面第二批：大浪打上擋風玻璃。掛在擋風玻璃「黏在外面的那一層」（odin-glass.mjs over），不到兩秒就流完；留下的水珠、水痕交給原本的水滴系統（glass.soak），手指照樣擦得掉。
// 只動畫面：不影響角色位置和數值。要不要打由海那邊決定（odin-sea-crash.mjs mayHit：離水近、海況大、沒在打、沒在過場、沒開大視窗、沒開「減少動態」、隔夠久）；玻璃關著＝只看得到浪。
// 看起來是透明的海水：後面的景被水舌折彎、厚的地方透青綠、水舌前緣和破口邊上一條亮線，只有泡沫是白的。後面的景先用「浪立起來那一刻」留下的一張小圖（soon），水破開時換成現在的。
// 省的地方（手機）：水是一張離線算好的圖（斜度、白沫、每一點的水留多久）兩層往下捲，不即時算；畫在長寬各一半的小圖上（場景開畫之前就畫好），最後只疊一筆；小圖快打上來才建、流完就還。
// 水蓋滿整片玻璃的那一小段（shut）：看到的是那張留下來的小圖，現在的景不必畫：場景開畫前把深度清成最近，地面、模型、人物全被深度測試擋掉，玻璃的合成與水滴也不畫。
// 著色器第一次起大浪才編（ready），平常天氣什麼都不多。
// 原廠對照：roBrowserLegacy 沒有。和怪物噴到玻璃（odin-glass-splat-stage.mjs）共用同一個掛點：wearWash 把兩層疊在一起，那邊不用改。
// 時間軸（秒，0＝水碰到玻璃）：掃滿 0.08 → 整片厚水往下流 → 0.32 起從上往下、從薄的地方先破開 → 0.95 中間已經看得清楚 → 之後只剩一條條往下流的水 → 1.85 沒了
import { smooth } from './odin-sea-swell.mjs';
export const WASH = Object.freeze({ sweep: 0.08, hold: 0.32, clear: 0.95, end: 1.85, dry: 2.4, swap: [0.30, 0.58], keep: 3 }); // dry：退水的快慢（算到這一秒全乾；收掉那一刻最底下乾到九成五，剩的已經淡到沒有）、swap：後面的景從留下的那張換成現在的；keep：留下的那張最多等幾秒（浪沒打上來就還掉）
const NL = JSON.parse('"\\n"'), clamp01 = x => Math.min(1, Math.max(0, x)), NEAREST = new Float32Array([0]);
// 這一刻：cover 掃到畫面幾成、dry 退掉幾成（先快後慢）、thick 厚水剩幾成（看不清）、film 最後那幾條水多明顯、burst 剛打上來花紋從中間往外張；big、fine 兩層各往下流了幾個螢幕高
export const washAt = (t, W = WASH) => ({ cover: t < 0 ? 0 : clamp01(t / W.sweep) * 1.65, dry: 1 - (1 - clamp01((t - W.hold) / (W.dry - W.hold))) ** 1.7, thick: smooth(0, 0.08, t) * (1 - smooth(W.hold, W.clear + 0.10, t)), film: 1 - smooth(W.end - 0.4, W.end, t), burst: 1 + 0.4 * Math.exp(-9 * Math.max(t, 0)), big: 0.55 * (1 - Math.exp(-2.2 * t)) + 0.13 * t, fine: 1.15 * (1 - Math.exp(-1.8 * t)) + 0.22 * t });
export const dryAt = (s, v) => clamp01(s.dry * 1.9 - (1 - v) * 0.75); // 高度 v（0 底～1 頂）的水破掉幾成：上面先乾
export const wetTo = s => clamp01(1 - (s.dry * 1.9 - 0.92) / 0.75); // 水還剩在畫面下面幾成（上面全乾的那一段不畫）
export const clearAt = (t, v, W = WASH) => { const s = washAt(t, W); return t < 0 || t >= W.end || s.thick < 0.3 || dryAt(s, v) > 0.6; }; // 給測試：那個高度這一刻看不看得清楚（厚水不到三成，或水已經破掉大半）
export const shutAt = (t, W = WASH) => t > W.sweep + 0.01 && t < W.hold - 0.01; // 整片蓋滿、後面一點都看不到
// 水退掉後留在玻璃上的水滴：上面多、大小不一，大的會自己往下滑；四周多、中間少而且小（中間要看得到遊戲）。[u, v, 半徑（長邊＝1）, 停幾秒]
export function beadsOf(rand, n = 84) { const out = []; for (let i = 0; i < n; i++) { const u = rand(), v = 0.06 + 0.92 * rand() ** 0.8, mid = Math.hypot((u - 0.5) / 0.36, (v - 0.5) / 0.30) < 1; if (mid && rand() < 0.5) continue; out.push([u, v, (mid ? 0.0035 : 0.005) + (mid ? 0.006 : 0.012) * rand() ** 2.4, rand() ** 2 * 2.5]); } return out; }
// uSheet（離線：g211-sea-spray/tools/sheet_bake.py，上下左右接得起來）：R、G 水面斜度、B 白沫聚了多少、A 留多久。uWeb：和撞牆水花同一張水絲圖（R＝厚到幾成時這一點有泡沫、G＝打光的明暗）。uSmall：玻璃縮好的小場景（上一格的，糊的看不出差一格）、uStill：浪立起來那一刻的；兩張都是 sRGB 貼圖，讀出來是線性光，要開根號
// uW：(cover, dry, thick, burst)、uD：(從哪邊打過來 x, y, 亂數, 換到現在的景幾成)、uA：(寬高比, 強度, big, fine)。白沫的亮度跟著整個畫面走：夜裡不會突然一片白（光敏）
const VS = ['#version 300 es', 'uniform sampler2D uSmall, uStill; uniform vec4 uW, uD, uA; out vec4 vT; out vec4 vF; flat out vec3 vMean;', 'void main() {', '  vec2 u = vec2(gl_VertexID & 1, gl_VertexID >> 1) * 2.0; gl_Position = vec4(u * 2.0 - 1.0, 0.0, 1.0); vMean = mix(sqrt(textureLod(uStill, vec2(0.5), 9.0).rgb), sqrt(textureLod(uSmall, vec2(0.5), 9.0).rgb), uD.w);',
  '  float x = (u.x - 0.5) * uA.x * uW.w, y = (0.5 - u.y) * uW.w; vT = vec4(x * 1.90 + uD.z, (y - uA.z) * 0.82 + uD.z * 3.1, x * 3.60 - uD.z * 1.7, (y - uA.w) * 1.60); vF = vec4(u, uW.x - dot(u - 0.5, uD.xy) - 0.5, uW.y * 1.9 - (1.0 - u.y) * 0.75);', '}'].join(NL);
const FS = ['#version 300 es', 'precision highp float; uniform sampler2D uSmall, uStill, uSheet, uWeb; uniform vec4 uW, uD, uA; in vec4 vT; in vec4 vF; flat in vec3 vMean; out vec4 o;', 'void main() {',
  '  float deep = uW.z; vec4 A = texture(uSheet, vT.xy), B = texture(uSheet, vT.zw + (A.xy - 0.5) * 0.10); float front = vF.z + (B.z - 0.5) * 0.5 + (A.w - 0.5) * 0.3, in1 = smoothstep(0.0, 0.10, front), d = clamp(vF.w, 0.0, 1.0) * 1.16 - 0.06, e = A.w * 0.82 + B.w * 0.18 - d;', // 前緣是碎的；門檻往上升，留不久的地方先破；e：離破口多遠
  '  float m = smoothstep(0.0, 0.05, e) * in1; if (m <= 0.0) { o = vec4(0.0); return; } vec2 a = A.xy - 0.5, b = B.xy - 0.5, q = vec2(vF.x * uA.x, vF.y + uA.z * 0.7); a *= smoothstep(0.05, 0.17, dot(abs(a), vec2(1.0))); b *= smoothstep(0.05, 0.17, dot(abs(b), vec2(1.0)));', // 沒有水的地方到這裡為止。太小的斜度是壓縮的雜訊：不要，不然折出一格一格
  '  vec2 s = a * (0.4 + 3.6 * deep) + b * (0.3 + 1.7 * deep) + deep * vec2(sin(q.x * 13.0 + 2.1 * sin(q.y * 8.0 + uD.z * 6.0)), sin(q.y * 11.0 + 2.3 * sin(q.x * 9.0 + uD.z * 9.0))) * vec2(0.34, 0.42), rim = vec2(0.0); if (d > 0.0 && e > 0.0 && e < 0.5) { rim = (vec2(textureLod(uSheet, vT.xy + vec2(0.0117, 0.0), 0.0).a, textureLod(uSheet, vT.xy - vec2(0.0, 0.0059), 0.0).a) - A.w) * smoothstep(0.5, 0.0, e) * min(d * 5.0, 1.0); s += rim * 2.4; }', // 水面的斜度：兩層水舌、大尺度的起伏；破開以後每一塊的邊鼓起來。越斜讀越糊的縮圖：不然水舌邊上全是碎點
  '  float t = clamp(deep * deep * (0.35 + 0.85 * A.w) + 0.06, 0.0, 1.0), lod = 0.1 + deep + 1.4 * dot(abs(s), vec2(1.0)); vec2 at = vF.xy + s * vec2(0.085 / uA.x, 0.085); vec3 back = vec3(0.0); if (uD.w < 1.0) back = textureLod(uStill, at, lod).rgb; if (uD.w > 0.0) back = mix(back, textureLod(uSmall, at, lod).rgb, uD.w); back = sqrt(back); float Y = dot(vMean, vec3(0.33));',
  '  back *= mix(vec3(1.0), vec3(0.68, 0.84, 0.79), t);', // 海水：厚的地方暗一點、偏青綠
  '  vec2 g = texture(uWeb, vec2(vT.z * 0.92, vT.w * 0.75) + (A.xy - 0.5) * 0.16).ra; float n = B.z * 0.62 + A.z * 0.38 + 0.80 * smoothstep(0.40, 0.0, front) + 0.9 * deep * (uW.w - 1.0), p = clamp((n - 0.92 + 0.42 * deep * deep) * 2.4, 0.0, 1.2), f = p * 1.10 - 0.80 * g.x, w = min(0.70 * smoothstep(0.0, 0.70, f) + 0.34 * min(p, 1.0), 0.94), L = dot(s + rim * 3.6, vec2(-0.50, 0.86));', // 泡沫：厚的地方一片白、薄的地方撕成網、旁邊一層淡淡的乳白；水越薄越少，打過來的前緣最白
  '  vec3 foam = (1.0 - exp(-6.0 * Y)) * vec3(0.965, 1.0, 0.99) * (0.74 + 0.18 * (g.y - 0.5) + 0.12 * clamp(L, -1.0, 1.0) + 0.28 * clamp(f, 0.0, 1.0));',
  '  vec3 c = back * (1.0 + 0.16 * clamp(L, -1.0, 1.0) - 0.26 * smoothstep(0.25, 1.4, -L)) + vMean * 0.55 * smoothstep(0.50, 1.8, L) * B.w * B.w; c = mix(c, foam, w); vec3 hot = max(c - 0.76, 0.0); c = min(c, 0.76) + 0.21 * (1.0 - exp(-hot / 0.21)); float al = m * uA.y; o = vec4(c * al, al);', // 朝上的邊反天光、朝下的邊暗
  '}'].join(NL);
const LAY = [['#version 300 es', 'out vec2 vUv; void main() { vUv = vec2(gl_VertexID & 1, gl_VertexID >> 1) * 2.0; gl_Position = vec4(vUv * 2.0 - 1.0, 0.0, 1.0); }'].join(NL), ['#version 300 es', 'precision mediump float; in vec2 vUv; out vec4 o; uniform sampler2D uHalf; void main() { o = texture(uHalf, vUv); }'].join(NL)];
export function createWash({ gl, soak = () => {}, now = () => performance.now() }) {
  const dir = [0.4, 0.9]; let made = null, u = null, bad = false, asked = false, at = null, sheet = null, step = 0, seed = 0, half = null, still = null, small = null, k = 1, low = 1, filled = false, vao = null; // made：兩支程式（畫水、疊上去）；half：半解析度的小圖；still：浪立起來那一刻的景（四分之一大）；small、k：玻璃上一格給的小場景與強度；low：水剩在下面幾成、filled：這一格的小圖畫好了
  const link = ([vs, fs]) => { const p = gl.createProgram(); for (const [type, text] of [[gl.VERTEX_SHADER, vs], [gl.FRAGMENT_SHADER, fs]]) { const s = gl.createShader(type); gl.shaderSource(s, text); gl.compileShader(s); gl.attachShader(p, s); gl.deleteShader(s); } gl.linkProgram(p); return p; };
  const tri = () => { gl.bindVertexArray(vao); gl.drawArrays(gl.TRIANGLES, 0, 3); gl.bindVertexArray(null); }, drop = b => { if (b) { gl.deleteTexture(b.tex); gl.deleteFramebuffer(b.fb); } }, empty = () => { drop(half); half = null; filled = false; }, stop = () => { at = sheet = null; empty(); drop(still); still = null; };
  const board = (w, h, format, levels) => { const b = { w, h, tex: gl.createTexture(), fb: gl.createFramebuffer(), at: now() }; gl.bindTexture(gl.TEXTURE_2D, b.tex); gl.texStorage2D(gl.TEXTURE_2D, levels, format, w, h); for (const [key, v] of [[gl.TEXTURE_MIN_FILTER, levels > 1 ? gl.LINEAR_MIPMAP_LINEAR : gl.LINEAR], [gl.TEXTURE_MAG_FILTER, gl.LINEAR], [gl.TEXTURE_WRAP_S, gl.CLAMP_TO_EDGE], [gl.TEXTURE_WRAP_T, gl.CLAMP_TO_EDGE]]) gl.texParameteri(gl.TEXTURE_2D, key, v); gl.bindFramebuffer(gl.FRAMEBUFFER, b.fb); gl.framebufferTexture2D(gl.FRAMEBUFFER, gl.COLOR_ATTACHMENT0, gl.TEXTURE_2D, b.tex, 0); return b; };
  const below = (w, h, f) => { gl.enable(gl.SCISSOR_TEST); gl.scissor(0, 0, w, Math.ceil(h * low)); f(); gl.disable(gl.SCISSOR_TEST); };
  const lay = tex => { gl.useProgram(made[1]); gl.activeTexture(gl.TEXTURE0); gl.bindTexture(gl.TEXTURE_2D, tex); gl.uniform1i(u.uHalf, 0); tri(); };
  const time = () => (now() - at) / 1000;
  function ready() { // 起大浪了才編；編好、在畫面外各畫一次才算好（第一次打上來不會頓）。編不過＝有浪，不打玻璃
    if (u || bad) return !bad; made ??= [link([VS, FS]), link(LAY)]; const par = gl.getExtension('KHR_parallel_shader_compile'); if (par && made.some(p => !gl.getProgramParameter(p, par.COMPLETION_STATUS_KHR))) return false;
    if (made.some(p => !gl.getProgramParameter(p, gl.LINK_STATUS))) { bad = true; console.warn(`浪打上玻璃的著色器編不過：${gl.getProgramInfoLog(made[0])}`); return false; }
    u = Object.fromEntries(['uSmall', 'uStill', 'uSheet', 'uWeb', 'uW', 'uD', 'uA'].map(n => [n, gl.getUniformLocation(made[0], n)])); u.uHalf = gl.getUniformLocation(made[1], 'uHalf'); vao = gl.createVertexArray(); // 沒有頂點緩衝：自己一個空的，不受別人留下的設定影響
    const was = gl.getParameter(gl.VIEWPORT), prog = gl.getParameter(gl.CURRENT_PROGRAM); gl.viewport(-2, -2, 1, 1); for (const p of made) { gl.useProgram(p); tri(); } gl.useProgram(prog); gl.viewport(...was); return true;
  }
  const room = () => { const W = Math.max(1, gl.drawingBufferWidth >> 1), H = Math.max(1, gl.drawingBufferHeight >> 1); if (half && (half.w !== W || half.h !== H)) empty(); half ??= board(W, H, gl.RGBA8, 1); };
  function hold() { // 留下現在的景：四分之一大，連縮圖鏈（存法和小場景一樣是 sRGB，暗處才不會一階一階）。畫水的小圖也先建好，打上來那一格才不會頓
    room(); const W = Math.max(1, gl.drawingBufferWidth >> 2), H = Math.max(1, gl.drawingBufferHeight >> 2); drop(still); still = board(W, H, gl.SRGB8_ALPHA8, 1 + Math.floor(Math.log2(Math.max(W, H)))); gl.viewport(0, 0, W, H); lay(small); gl.bindTexture(gl.TEXTURE_2D, still.tex); gl.generateMipmap(gl.TEXTURE_2D);
  }
  function paint(t) { // 場景開畫之前：把水畫進半解析度的小圖
    room(); const { w: W, h: H } = half, s = washAt(t); low = wetTo(s); gl.bindFramebuffer(gl.FRAMEBUFFER, half.fb); gl.viewport(0, 0, W, H); gl.useProgram(made[0]); [[small, u.uSmall], [sheet.sheet, u.uSheet], [still?.tex ?? small, u.uStill], [sheet.grain, u.uWeb]].forEach(([tex, l], i) => { gl.activeTexture(gl.TEXTURE0 + i); gl.bindTexture(gl.TEXTURE_2D, tex); gl.uniform1i(l, i); });
    gl.uniform4f(u.uW, s.cover, s.dry, s.thick, s.burst); gl.uniform4f(u.uD, dir[0], dir[1], seed, smooth(WASH.swap[0], WASH.swap[1], t)); gl.uniform4f(u.uA, W / H, k * s.film, s.big, s.fine); below(W, H, tri); filled = true;
  }
  function apart(f) { // 在場景開畫之前自己畫一筆：用完把動過的都放回去。之後原廠會自己綁畫布、設大小（PostProcess.prepare）
    const blend = gl.isEnabled(gl.BLEND), depth = gl.isEnabled(gl.DEPTH_TEST); gl.disable(gl.BLEND); gl.disable(gl.DEPTH_TEST); gl.activeTexture(gl.TEXTURE0); f(); for (const i of [3, 2, 1, 0]) { gl.activeTexture(gl.TEXTURE0 + i); gl.bindTexture(gl.TEXTURE_2D, null); } gl.useProgram(null); gl.bindFramebuffer(gl.FRAMEBUFFER, null); if (blend) gl.enable(gl.BLEND); if (depth) gl.enable(gl.DEPTH_TEST);
  }
  return {
    ready, few: () => soak({ drops: beadsOf(Math.random, 26).map(([a, b, r, stay]) => [a, b, r * 0.8, stay * 0.4]) }), // few：近處撞牆，風帶過來的十幾滴
    soon() { if (ready()) asked = true; }, // 浪立起來了：下一格留一張現在的景（玻璃沒畫小場景就不留，打上來時用當時的）
    hit(from, pics) { if (!pics?.sheet || !pics.grain || !ready()) return; at = now(); sheet = pics; const l = Math.hypot(...from) || 1; dir[0] = from[0] / l; dir[1] = from[1] / l; seed = Math.random(); step = 0; },
    live: () => at !== null && time() < WASH.end,
    shut: () => filled && k >= 1 && at !== null && shutAt(time()), // 這一格整片蓋滿：後面都不用畫
    step() { // 每格開頭（場景開畫之前）。掃滿那一刻把原本的水滴沖掉；看得清楚之前放上新的
      const seen = small; small = null; filled = false; if (asked && seen) { small = seen; apart(hold); small = null; } asked = false; if (at === null) { if (still && now() - still.at > WASH.keep * 1000) stop(); return; } const t = time(); if (step === 0 && t > WASH.sweep) { step = 1; soak({ clear: true, wet: 1 }); } if (step === 1 && t > WASH.hold + 0.25) { step = 2; soak({ drops: beadsOf(Math.random), wet: 1 }); } if (t > WASH.end) return stop(); if (seen) { small = seen; apart(() => paint(t)); small = null; }
    },
    draw(g, o) { // 玻璃合成完：疊一筆。o.small 記著給下一格用（玻璃這一格沒畫＝可能已經還掉，下一格就不畫水）
      small = o.small; k = Math.min(1, (o.k ?? 1) * 1.2); if (!filled || at === null) return; g.enable(g.BLEND); g.blendFunc(g.ONE, g.ONE_MINUS_SRC_ALPHA); below(half.w * 2 + 1, half.h * 2, () => lay(half.tex)); g.disable(g.BLEND); g.blendFunc(g.SRC_ALPHA, g.ONE_MINUS_SRC_ALPHA);
    },
    clear(moved) { stop(); small = null; asked = false; if (moved && made) { for (const p of made) gl.deleteProgram(p); if (vao) gl.deleteVertexArray(vao); made = u = vao = null; } }, // 關玻璃、讓開：不演了；離開這張圖：程式也放掉
    lost() { at = sheet = half = still = small = made = u = vao = null; asked = filled = bad = false; }, // 換了新的 WebGL 環境：舊的都不在了，下次起大浪再編
  };
}
// 海 → 玻璃：海面不認得玻璃，玻璃裝好了才接上；沒接上（玻璃沒裝）＝一律當成蓋著，海就不會起打玩家的浪
let worn = null;
// 海要問舞台的三件事（odin-sea-crash.mjs createFury）：主角站哪一格、現在能不能打、水碰到玻璃了
export function seaManners({ Session, Camera, Renderer, balance, still = globalThis.matchMedia?.('(prefers-reduced-motion: reduce)') }) {
  const spot = [0, 0];
  return {
    me() { const p = Session.Entity?.position; if (!p) return null; spot[0] = p[0] + 0.5; spot[1] = p[1] + 0.5; return spot; },
    // fight：不是站著、走路、坐著就算在打；cut：平衡器知道的重頭戲（怪群、斷界、進場、載入），暴雨本身不算；calm：系統開了「減少動態」＝永遠不打。著色器還沒編好也當成蓋著（第一次問就開始編）
    quiet() { const e = Session.Entity, a = e?.ACTION; return { fight: Boolean(a) && e.action !== a.IDLE && e.action !== a.WALK && e.action !== a.SIT, cut: (balance?.shows ?? []).some(kind => kind !== 'storm'), covered: !worn || worn.covered() || !worn.wash.ready(), calm: still?.matches === true }; },
    splash({ from, sheet, few = false, soon = false }) { if (few) return void worn?.wash.few(); if (soon) return void worn?.wash.soon(); worn?.wash.hit(from, sheet); Camera.setQuake(Renderer.tick, 320, 0.10, 0.10, 0.16); }, // 震動給到原廠預設的一到六成（Renderer/Camera.js setQuake：1、0.2、0.24）
  };
}
export function wearWash({ gl, glass, PostProcess = null, covered = () => false, now }) {
  const wash = createWash({ gl, soak: o => glass.soak(o), now }), { over } = glass; let other = null; worn = { wash, covered };
  if (PostProcess) { const { prepare } = PostProcess; PostProcess.prepare = function () { const r = prepare.apply(this, arguments); if (wash.shut()) gl.clearBufferfv(gl.DEPTH, 0, NEAREST); return r; }; } // 整片蓋滿：深度全部當成最近，後面畫的東西顯示卡都不必算顏色 // oxlint-disable-line prefer-rest-params -- forwards Legacy's call as is
  glass.over = layer => { other = layer; }; // 怪物噴到玻璃那一層照舊叫 glass.over(…)
  over({ live: () => wash.live() || Boolean(other?.live()), plain: () => !other?.live(), shut: () => wash.shut() && !other?.live(), step(t, env) { other?.step(t, env); wash.step(); }, draw(g, o) { other?.draw(g, o); wash.draw(g, o); }, rub: (...a) => other?.rub(...a), at: (...a) => Boolean(other?.at(...a)), clear(moved) { other?.clear(moved); wash.clear(moved); }, lost() { other?.lost(); wash.lost(); } });
  return glass;
}
