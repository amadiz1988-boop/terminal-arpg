// G8L-211 海面第二批：大浪打上擋風玻璃。掛在擋風玻璃「黏在外面的那一層」（odin-glass.mjs over），2.4 秒後自己消失；留下的水珠、水痕交給原本的水滴系統（glass.soak），手指照樣擦得掉。
// 只動畫面：不影響角色位置和數值。要不要打由海那邊決定（odin-sea-crash.mjs mayHit：離水近、海況大、沒在打、沒在過場、沒開大視窗、沒開「減少動態」、隔夠久）；玻璃關著＝只看得到浪。
// 省的地方（手機）：水是一張離線算好的圖（斜度、白沫、每一點的水留多久）兩層往下捲，不即時算；畫在長寬各一半的小圖上（場景開畫之前就畫好），最後只疊一筆；小圖打上來才建、流完就還。
// 水蓋滿整片玻璃的那一小段（shut）：後面什麼都看不到，場景開畫前把深度清成最近，地面、模型、人物全被深度測試擋掉，玻璃的合成與水滴也不畫。
// 著色器第一次起大浪才編（ready），平常天氣什麼都不多。
// 原廠對照：roBrowserLegacy 沒有。和怪物噴到玻璃（odin-glass-splat-stage.mjs）共用同一個掛點：wearWash 把兩層疊在一起，那邊不用改。
// 時間軸（秒，0＝水碰到玻璃）：掃滿 0.12 → 帶白沫的一整片水、看不清 → 0.28 起從上往下、從薄的地方先破開 → 0.95 中間已經看得清楚 → 之後只剩一條條往下流的水 → 2.4 沒了
import { smooth } from './odin-sea-swell.mjs';
export const WASH = Object.freeze({ sweep: 0.12, hold: 0.28, clear: 0.95, end: 2.4, white: 0.70 }); // white：最多幾成白沫（其餘是透過水看到的糊掉的景）
const NL = JSON.parse('"\\n"'), clamp01 = x => Math.min(1, Math.max(0, x)), NEAREST = new Float32Array([0]);
// 這一刻：cover 掃到畫面幾成、dry 退掉幾成（先快後慢）、thick 厚水剩幾成（看不清）、film 剩下的水多明顯；big、fine 兩層各往下流了幾個螢幕高
export const washAt = (t, W = WASH) => ({ cover: t < 0 ? 0 : clamp01(t / W.sweep) * 1.65, dry: 1 - (1 - clamp01((t - W.hold) / (W.end - W.hold))) ** 1.7, thick: smooth(0, 0.08, t) * (1 - smooth(W.hold, W.clear + 0.10, t)), film: 0.66 * smooth(0, 0.1, t) * (1 - smooth(W.end - 0.7, W.end, t)), big: 0.55 * (1 - Math.exp(-2.2 * t)) + 0.13 * t, fine: 1.15 * (1 - Math.exp(-1.8 * t)) + 0.22 * t });
export const dryAt = (s, v) => clamp01(s.dry * 1.9 - (1 - v) * 0.75); // 高度 v（0 底～1 頂）的水破掉幾成：上面先乾
export const clearAt = (t, v, W = WASH) => { const s = washAt(t, W); return t < 0 || t >= W.end || s.thick < 0.3 || dryAt(s, v) > 0.6; }; // 給測試：那個高度這一刻看不看得清楚（厚水不到三成，或水已經破掉大半）
export const shutAt = (t, W = WASH) => t > W.sweep + 0.01 && t < W.hold - 0.01; // 整片蓋滿、後面一點都看不到
// 水退掉後留在玻璃上的水滴：上面多、大小不一，大的會自己往下滑；四周多、中間少而且小（中間要看得到遊戲）。[u, v, 半徑（長邊＝1）, 停幾秒]
export function beadsOf(rand, n = 84) { const out = []; for (let i = 0; i < n; i++) { const u = rand(), v = 0.06 + 0.92 * rand() ** 0.8, mid = Math.hypot((u - 0.5) / 0.36, (v - 0.5) / 0.30) < 1; if (mid && rand() < 0.5) continue; out.push([u, v, (mid ? 0.0035 : 0.005) + (mid ? 0.006 : 0.012) * rand() ** 2.4, rand() ** 2 * 2.5]); } return out; }
// uSheet（離線：g211-sea-spray/tools/sheet_bake.py，上下左右接得起來）：R、G 水面斜度、B 白沫、A 留多久。uSmall：玻璃縮好的小場景（上一格的，糊的看不出差一格；sRGB 貼圖讀出來是線性光，要開根號）
// uW：(cover, dry, thick, film)、uD：(從哪邊打過來 x, y, 亂數, 最多幾成白)、uA：(寬高比, 強度, big, fine)。白沫的亮度跟著整個畫面走：夜裡不會突然一片白（光敏）
const VS = ['#version 300 es', 'uniform sampler2D uSmall; uniform vec4 uW, uD, uA; out vec4 vT; out vec4 vF; flat out vec3 vMean;', 'void main() {', '  vec2 u = vec2(gl_VertexID & 1, gl_VertexID >> 1) * 2.0; float x = u.x * uA.x, y = 1.0 - u.y; gl_Position = vec4(u * 2.0 - 1.0, 0.0, 1.0); vMean = sqrt(textureLod(uSmall, vec2(0.5), 9.0).rgb);',
  '  vT = vec4(x * 1.70 + uD.z, (y - uA.z) * 0.85 + uD.z * 3.1, x * 3.30 - uD.z * 1.7, (y - uA.w) * 1.55); vF = vec4(u, uW.x - dot(u - 0.5, uD.xy) - 0.5, uW.y * 1.9 - y * 0.75);', '}'].join(NL);
const FS = ['#version 300 es', 'precision highp float; uniform sampler2D uSmall, uSheet; uniform vec4 uW, uD, uA; in vec4 vT; in vec4 vF; flat in vec3 vMean; out vec4 o;', 'void main() {',
  '  vec4 A = texture(uSheet, vT.xy), B = texture(uSheet, vT.zw + (A.xy - 0.5) * 0.05); float deep = uW.z, n = B.z, in1 = smoothstep(0.0, 0.14, vF.z + (n - 0.5) * 0.5), d = clamp(vF.w, 0.0, 1.0) * 1.20 - 0.07, m = smoothstep(d - 0.10, d + 0.05, A.w * 0.78 + B.w * 0.22) * in1;', // 前緣是碎的；門檻往上升，留不久的地方先破
  '  vec2 s = (A.xy - 0.5) * 2.0 + (B.xy - 0.5) * (0.4 + 1.1 * deep); vec3 back = sqrt(textureLod(uSmall, vF.xy + s * vec2(0.05 / uA.x, 0.05 + 0.11 * deep), 0.6 + 2.4 * deep).rgb); float Y = dot(vMean, vec3(0.33)); vec3 foam = mix(vMean, vec3(Y), 0.5) * (1.36 - 0.52 * Y) + 0.08;',
  '  float w = uD.w * deep * sqrt(deep) * smoothstep(0.34 - 0.20 * deep, 0.92 - 0.22 * deep, n) + 0.35 * uW.z * smoothstep(0.24, 0.0, vF.z) * in1, shine = clamp(dot(s, vec2(-0.35, 0.80)), -0.45, 1.0) * (0.16 + 0.10 * deep);',
  '  vec3 c = mix(back + vMean * 0.30 * deep * max(0.95 - Y, 0.0), foam * (0.72 + 0.46 * n), clamp(w, 0.0, 0.9)) + vMean * shine; vec3 hot = max(c - 0.62, 0.0); c = min(c, 0.62) + 0.28 * (1.0 - exp(-hot / 0.28)); float al = m * mix(uW.w, 1.0, smoothstep(0.05, 0.45, deep)) * uA.y; o = vec4(max(c, 0.0) * al, al);',
  '}'].join(NL);
const LAY = [['#version 300 es', 'out vec2 vUv; void main() { vUv = vec2(gl_VertexID & 1, gl_VertexID >> 1) * 2.0; gl_Position = vec4(vUv * 2.0 - 1.0, 0.0, 1.0); }'].join(NL), ['#version 300 es', 'precision mediump float; in vec2 vUv; out vec4 o; uniform sampler2D uHalf; void main() { o = texture(uHalf, vUv); }'].join(NL)];
export function createWash({ gl, soak = () => {}, now = () => performance.now() }) {
  const dir = [0.4, 0.9]; let made = null, u = null, bad = false, at = null, sheet = null, step = 0, seed = 0, half = null, small = null, k = 1, filled = false, vao = null; // made：兩支程式（畫水、疊上去）；half：半解析度的小圖；small、k：玻璃上一格給的小場景與強度；filled：這一格的小圖畫好了
  const link = ([vs, fs]) => { const p = gl.createProgram(); for (const [type, text] of [[gl.VERTEX_SHADER, vs], [gl.FRAGMENT_SHADER, fs]]) { const s = gl.createShader(type); gl.shaderSource(s, text); gl.compileShader(s); gl.attachShader(p, s); gl.deleteShader(s); } gl.linkProgram(p); return p; };
  const tri = () => { gl.bindVertexArray(vao); gl.drawArrays(gl.TRIANGLES, 0, 3); gl.bindVertexArray(null); }, empty = () => { if (half) { gl.deleteTexture(half.tex); gl.deleteFramebuffer(half.fb); half = null; } filled = false; }, stop = () => { at = sheet = null; empty(); };
  const time = () => (now() - at) / 1000;
  function ready() { // 起大浪了才編；編好、在畫面外各畫一次才算好（第一次打上來不會頓）。編不過＝有浪，不打玻璃
    if (u || bad) return !bad; made ??= [link([VS, FS]), link(LAY)]; const par = gl.getExtension('KHR_parallel_shader_compile'); if (par && made.some(p => !gl.getProgramParameter(p, par.COMPLETION_STATUS_KHR))) return false;
    if (made.some(p => !gl.getProgramParameter(p, gl.LINK_STATUS))) { bad = true; console.warn(`浪打上玻璃的著色器編不過：${gl.getProgramInfoLog(made[0])}`); return false; }
    u = Object.fromEntries(['uSmall', 'uSheet', 'uW', 'uD', 'uA'].map(n => [n, gl.getUniformLocation(made[0], n)])); u.uHalf = gl.getUniformLocation(made[1], 'uHalf'); vao = gl.createVertexArray(); // 沒有頂點緩衝：自己一個空的，不受別人留下的設定影響
    const was = gl.getParameter(gl.VIEWPORT), prog = gl.getParameter(gl.CURRENT_PROGRAM); gl.viewport(-2, -2, 1, 1); for (const p of made) { gl.useProgram(p); tri(); } gl.useProgram(prog); gl.viewport(...was); return true;
  }
  function paint(t) { // 場景開畫之前：把水畫進半解析度的小圖。之後原廠會自己綁畫布、設大小（PostProcess.prepare）
    const W = Math.max(1, gl.drawingBufferWidth >> 1), H = Math.max(1, gl.drawingBufferHeight >> 1), s = washAt(t), blend = gl.isEnabled(gl.BLEND), depth = gl.isEnabled(gl.DEPTH_TEST); if (half && (half.w !== W || half.h !== H)) empty(); gl.activeTexture(gl.TEXTURE0);
    if (!half) { half = { w: W, h: H, tex: gl.createTexture(), fb: gl.createFramebuffer() }; gl.bindTexture(gl.TEXTURE_2D, half.tex); gl.texStorage2D(gl.TEXTURE_2D, 1, gl.RGBA8, W, H); for (const [key, v] of [[gl.TEXTURE_MIN_FILTER, gl.LINEAR], [gl.TEXTURE_MAG_FILTER, gl.LINEAR], [gl.TEXTURE_WRAP_S, gl.CLAMP_TO_EDGE], [gl.TEXTURE_WRAP_T, gl.CLAMP_TO_EDGE]]) gl.texParameteri(gl.TEXTURE_2D, key, v); gl.bindFramebuffer(gl.FRAMEBUFFER, half.fb); gl.framebufferTexture2D(gl.FRAMEBUFFER, gl.COLOR_ATTACHMENT0, gl.TEXTURE_2D, half.tex, 0); }
    gl.bindFramebuffer(gl.FRAMEBUFFER, half.fb); gl.viewport(0, 0, W, H); gl.disable(gl.BLEND); gl.disable(gl.DEPTH_TEST); gl.useProgram(made[0]); gl.bindTexture(gl.TEXTURE_2D, small); gl.uniform1i(u.uSmall, 0); gl.activeTexture(gl.TEXTURE1); gl.bindTexture(gl.TEXTURE_2D, sheet); gl.uniform1i(u.uSheet, 1);
    gl.uniform4f(u.uW, s.cover, s.dry, s.thick, s.film); gl.uniform4f(u.uD, dir[0], dir[1], seed, WASH.white); gl.uniform4f(u.uA, W / H, k, s.big, s.fine); tri(); gl.bindTexture(gl.TEXTURE_2D, null); gl.activeTexture(gl.TEXTURE0); gl.bindTexture(gl.TEXTURE_2D, null); gl.useProgram(null); gl.bindFramebuffer(gl.FRAMEBUFFER, null); if (blend) gl.enable(gl.BLEND); if (depth) gl.enable(gl.DEPTH_TEST); filled = true;
  }
  return {
    ready, few: () => soak({ drops: beadsOf(Math.random, 26).map(([a, b, r, stay]) => [a, b, r * 0.8, stay * 0.4]) }), // few：近處撞牆，風帶過來的十幾滴
    hit(from, texture) { if (!texture || !ready()) return; at = now(); sheet = texture; const l = Math.hypot(...from) || 1; dir[0] = from[0] / l; dir[1] = from[1] / l; seed = Math.random(); step = 0; },
    live: () => at !== null && time() < WASH.end,
    shut: () => filled && k >= 1 && at !== null && shutAt(time()), // 這一格整片蓋滿：後面都不用畫
    step() { // 每格開頭（場景開畫之前）。掃滿那一刻把原本的水滴沖掉；看得清楚之前放上新的
      const seen = small; small = null; filled = false; if (at === null) return; const t = time(); if (step === 0 && t > WASH.sweep) { step = 1; soak({ clear: true, wet: 1 }); } if (step === 1 && t > WASH.hold + 0.25) { step = 2; soak({ drops: beadsOf(Math.random), wet: 1 }); } if (t > WASH.end) return stop(); if (seen) { small = seen; paint(t); small = null; }
    },
    draw(g, o) { // 玻璃合成完：疊一筆。o.small 記著給下一格用（玻璃這一格沒畫＝可能已經還掉，下一格就不畫水）
      small = o.small; k = Math.min(1, (o.k ?? 1) * 1.2); if (!filled || at === null) return; g.useProgram(made[1]); g.activeTexture(g.TEXTURE0); g.bindTexture(g.TEXTURE_2D, half.tex); g.uniform1i(u.uHalf, 0); g.enable(g.BLEND); g.blendFunc(g.ONE, g.ONE_MINUS_SRC_ALPHA); tri(); g.disable(g.BLEND); g.blendFunc(g.SRC_ALPHA, g.ONE_MINUS_SRC_ALPHA);
    },
    clear(moved) { stop(); small = null; if (moved && made) { for (const p of made) gl.deleteProgram(p); if (vao) gl.deleteVertexArray(vao); made = u = vao = null; } }, // 關玻璃、讓開：不演了；離開這張圖：程式也放掉
    lost() { at = sheet = half = small = made = u = vao = null; filled = bad = false; }, // 換了新的 WebGL 環境：舊的都不在了，下次起大浪再編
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
    splash({ from, sheet, few = false }) { if (few) return void worn?.wash.few(); worn?.wash.hit(from, sheet); Camera.setQuake(Renderer.tick, 320, 0.10, 0.10, 0.16); }, // 震動給到原廠預設的一到六成（Renderer/Camera.js setQuake：1、0.2、0.24）
  };
}
export function wearWash({ gl, glass, PostProcess = null, covered = () => false, now }) {
  const wash = createWash({ gl, soak: o => glass.soak(o), now }), { over } = glass; let other = null; worn = { wash, covered };
  if (PostProcess) { const { prepare } = PostProcess; PostProcess.prepare = function () { const r = prepare.apply(this, arguments); if (wash.shut()) gl.clearBufferfv(gl.DEPTH, 0, NEAREST); return r; }; } // 整片蓋滿：深度全部當成最近，後面畫的東西顯示卡都不必算顏色 // oxlint-disable-line prefer-rest-params -- forwards Legacy's call as is
  glass.over = layer => { other = layer; }; // 怪物噴到玻璃那一層照舊叫 glass.over(…)
  over({ live: () => wash.live() || Boolean(other?.live()), plain: () => !other?.live(), shut: () => wash.shut() && !other?.live(), step(t, env) { other?.step(t, env); wash.step(); }, draw(g, o) { other?.draw(g, o); wash.draw(g, o); }, rub: (...a) => other?.rub(...a), at: (...a) => Boolean(other?.at(...a)), clear(moved) { other?.clear(moved); wash.clear(moved); }, lost() { other?.lost(); wash.lost(); } });
  return glass;
}
