// G8L-211 擋風玻璃裂痕（使用者 12/29：大招威力強到擋風玻璃的邊緣也要碎裂，無限貼近真實）。只給大招「指滅」的時間軸叫：
//   glass.crack.start(套別, 種子, 幾毫秒後開始裂 = 0)：手指壓近，邊緣先出現細紋。套別 'tall'／'wide'，不給＝看畫面直橫；種子＝哪一套、橫的再加左右鏡像。圖要先抓，大招一開始就叫、把時間給在第三個
//   glass.crack.shock()：第一次＝指尖觸地（右上那一片裂開），第二次＝震波到（左邊、上緣那幾片）
//   glass.crack.heal(半徑)：復原的光環從畫面外圍往主角腳下收，每格給一次它現在的位置；半徑＝離中心多遠 ÷ 畫面高。環一進畫面，裂線就從末端往撞擊點縮回，環再走 SPAN 那麼遠就補完、自己收掉。只看位置、不看秒數
//   glass.crack.stop()：馬上收掉
// 沒在裂：每格多一個 live() 判斷；不編程式、不下載、不佔貼圖、不多讀一次畫面。裂的時候：接在玻璃合成之後、同一張目標、一次繪製，只蓋有裂縫的小方格（畫面 7.5～9.1%），每點讀裂痕圖 2 次、場景 1 次；時間到了貼圖全還。
// 圖還沒到、抓不到、著色器編不過＝不畫，大招照演。畫面增強關、擋風玻璃關、效能模式：start() 什麼都不做。
// 裂紋長相照真的膠合玻璃（放射紋、同心紋、撞點碎粉、斷面亮邊與折射），離線長好、烤成一張不透明圖：左半 R、G＝影像錯開（128＝不動，±127＝±12 設計像素）、B＝明暗（大於 128 亮、小於暗），右半＝出現順序（0 先）。檔案不進 Git：私有素材庫 ghost-island-assets
// 的「擋風玻璃裂痕/」，部署時放 public/ro/client/sky/（同 odin-strike-nebulae.mjs）。傷害數字、總傷害字、搖桿與按鈕的範圍裡沒有裂縫（烤的時候逐點查過）；直的鏡像會碰到數字，所以不鏡像。
// 原廠對照：roBrowserLegacy 沒有。和怪物噴到玻璃、海浪共用 odin-glass.mjs 的同一個掛點，包法同 odin-sea-wash.mjs wearWash。
const NL = JSON.parse('"\\n"'); // 同 odin-glass-glsl.mjs：打包器會把字串裡的換行展開成真的行
export const CELL = 16, TEXELS = 24, AMP = 12, KINDS = Object.freeze({ tall: { size: [720, 1560], first: 0.30, sets: ['tall-5', 'tall-2', 'tall-3', 'tall-11'], mirror: false }, wide: { size: [1560, 720], first: 0.90, sets: ['wide-5', 'wide-8'], mirror: true } }); // first：右邊、這個高度以上是第一波
// mask：哪些 16 設計像素的方格有裂縫（從左上一列一列，一格一位元）；方格照這個順序排在圖裡
export const CRACKS = Object.freeze({
  'tall-5': { bytes: 246086, sha256: '7a9830a72233992808c1c8525714af039b48ad1ee5c3bea23cc7bd041320829f', size: [1040, 494], tiles: 374,
    mask: 'AcAAAH/4DgAAA//AcAAAH/4BwAAAf/APAAAD/4A+AAD//AD4AH//4APwB///AA8Afg/4AAABAH/AAAAAAf4AAAAAD/AAAAAA/4AAAAAG/AAAAABv4AAAAAJvAAAAAAZwAAAAADOAAAAAABwAAAAAAOAAAAAABwAAAAAAOAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAGAAAAAAAwAAAAAAGAAAAAAAwgAAAAAHsAAAAAA/wAAAAAH/AAAAAA/wDgAAAH4D8AAAA//8AAAAH/+AAAAA//wAAAAH8MAAAAA/wAAAAAH4AAAAAA+AAAAAAHgAAAAAAwAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAA' },
  'tall-2': { bytes: 225450, sha256: '6f618616c4e5859484585324036cbbc125b8002224f76d5aed0ca28367e99b16', size: [988, 494], tiles: 349,
    mask: 'AHAAAA/4A4AAfH/AHAB///4B4AP///AeAAAH/4HwAAAH/B8AAAB/4eAAAAH/HgAAAAP4wAAAAD/AAAAAA/4AAAAAP/AAAAADv4AAAAADeAAAAAAbgAAAAAAcAAAAAADgAAAAAA8AAAAAAHAAAAAAA4AAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAADAAAAAAA4AAAAAAHAAAAAAA4AAAAAAHmAAAAAA/gAAAAAH/AAAAAA/zAAAAAH/4AAAAA/8AAAAAH/AAAAAA/+AAAAAH/8AAAAA/PwAAAAH4OAAAAA/AQAAAAH4AAAAAAwAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAA' },
  'tall-3': { bytes: 223736, sha256: 'b62cfed39095ec673ea0a8409a11db5bcae158d1d3069f70deca020dc3efa4bd', size: [988, 494], tiles: 354,
    mask: 'AAcAAB/4ADgAP//AAcA///4APAH///AHwA8P/4H8AAH//A+AADx/4GAAA8P/AAAA+A/4AAA/AH/AAAPAA/4AABAAH/AAAAAAH4AAAAAAfAAAAAABwAAAAAAcAAAAAADgAAAAAAcAAAAAADgAAAAAAYAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAABgAAAAA44AAAAAH+AAAAAA/AAAAAAH4AAAAAA/wAAAAAH/AAAAAA/+AAAAAH/4AAAAA//wAAAAH8+AAAAA/AAAAAAH4AAAAAA+AAAAAAHAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAA' },
  'tall-11': { bytes: 263360, sha256: '606bcb15f1c475ade93926df4ff9f393f26b64790fd5781a50a751e49cc2d99b', size: [1040, 520], tiles: 399,
    mask: 'AA4AAA/4AHAAAH/AA4AAA/4AOAAP//ADwAf//4B8Af///A/AD/w/4HwAAAH/AMAAAA/4BgAAAD/AAAAAAP4AAAAAA/AAAAAAf4AAAAAP/AAAAAB/4AAAAAH/AAAAAB/4AAAAAd/AAAAADPIAAAAAB5AAAAAAAIAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAADgAAAAAAcAAAAAAD4AAAAAA+AAAAAAH0AAAAAA/wAAAAAH8AAAAAA/hgAAAAH/+AAAAA//gAAAAH/wAAAAA//wAAAAH//gAAAA/98AAAAH/AAAAAA+wAAAAAHgAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAA' },
  'wide-5': { bytes: 236626, sha256: '4d9727ee5160fcb4a1fb4aa2b682fbd2fc1e3e99ecd607ba1c3f4e779c5bac09', size: [988, 494], tiles: 357,
    mask: 'AAAAAHAAAAAAAAB/wAAAABgAAAAAAAB/8AAAAAcAAAAAAB///AAAAAHgAAAAAB///wAAAAB+AAAAAAfh/8AAAAAHwAAAAAAAP/wAAAAAcAAAAAAAD/8AAAAAAAAAAAAAA//IAAAAAAAAAAAAAH/+B4AAAAAAAAAAAD//j8AAAAAAAAAAAA3/9+AAAAAAAAAAAAbv//AAAAAAAAAAAAE3//gAAAAAAAAAAAAZz/wAAAAAAAAAAAAGc/wAAAAAAAAAAAAAHP/AAAAAAAAAAAAABz/+AAAAAAAAAAAAAc//gAAAAAAAAAAAAHP4wAAAAAAAAAAAAAD+AAAAAAAAAAAAAAA+4AAAAAAAAAAAAAAP8AAAAAAAAAAAAAAD3AAAAAAAAAAAAAAAgQAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAA' },
  'wide-8': { bytes: 231124, sha256: '2e1a7df94d1fff64206ff2149e6e705cb08d20ddecf6c5ec1cc20ab13c0eb7fc', size: [988, 468], tiles: 327,
    mask: 'AAAABwAAAAAAAAH/wAAAAcAAAAAAAAAf8AAAAHAAAAAAAAAH/AAAABwAAAAAAAAD/wAAAAeAAAAAAAAA/9gAAAD4AAAAAAAf//4AAAAeAAAAAAAf//+AAAAAAAAAAAAH///mAAAAAAAAAAAADD//gAAAAAAAAAAAAA//4AAAAAAAAAAAAAH/+AAAAAAAAAAAAAA//AAAAAAAAAAAAAAf/4AAAAAAAAAAAAAH/+AAAAAAAAAAAAAAP/gAAAAAAAAAAAAADv+AAAAAAAAAAAAAA7/4AAAAAAAAAAAAAO//AAAAAAAAAAAAADv/4AAAAAAAAAAAAA7/2AAAAAAAAAAAAAO+EAAAAAAAAAAAAAAPAAAAAAAAAAAAAAABwAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAA' },
});
export const crackUrl = name => `/ro/client/sky/crack-${name}.webp?v=${CRACKS[name].sha256.slice(0, 12)}`;

// 裂開只花兩三步，其餘時間完全不動：每步 1/30 秒，長到幾成
export const GROW = Object.freeze({ step: 1000 / 30, near: [0.18, 0.34, 0.40], touch: [0.75, 1], shock: [0.35, 0.80, 1] });
const rise = (list, ms) => (ms < 0 ? 0 : list[Math.min(list.length - 1, Math.floor(ms / GROW.step))]);
export const growth = ({ at, touch, shock, healed = 0 }, t) => [touch === null ? rise(GROW.near, t - at) : rise(GROW.touch, t - touch), shock === null ? 0 : rise(GROW.shock, t - shock)].map(g => g * (1 - healed));
// 光環碰到畫面最遠的角落時離中心多遠（÷ 畫面高；中心在畫面高 0.5256、上下壓扁 1.28 倍，同大招的光環）；SPAN：從那裡再往內走多遠，裂痕全部補完
export const SPAN = 0.22, edgeAt = kind => { const [W, H] = KINDS[kind].size; return Math.hypot(W / H / 2, 0.5256 * 1.28); };
export const pick = (kind, seed = 0) => { const k = KINDS[kind], n = Math.abs(Math.trunc(Number(seed) || 0)); return { kind, name: k.sets[n % k.sets.length], flip: k.mirror && Math.floor(n / k.sets.length) % 2 === 1 }; };

// 方格 → 頂點 [x, y, u, v, 第幾波]：x、y 設計像素（y 往下），u、v 裂痕圖的點
export function crackMesh({ kind, name, flip = false }) {
  const { size: [W, H], first } = KINDS[kind], { mask, size, tiles } = CRACKS[name], bits = Uint8Array.from(atob(mask), c => c.charCodeAt(0)), nx = Math.ceil(W / CELL), side = TEXELS + 2, cols = size[0] / 2 / side, out = new Float32Array(tiles * 30);
  let n = 0;
  for (let i = 0; i < bits.length * 8; i++) {
    if (!(bits[i >> 3] >> (7 - i % 8) & 1)) continue;
    const x = i % nx * CELL, y = Math.floor(i / nx) * CELL, u = n % cols * side + 1, v = Math.floor(n / cols) * side + 1, wave = x > W / 2 && y < H * first ? 0 : 1;
    [[0, 0], [1, 0], [0, 1], [0, 1], [1, 0], [1, 1]].forEach(([a, b], j) => { const px = x + a * CELL, py = y + b * CELL; out.set([flip ? W - px : px, py, u + a * TEXELS, v + b * TEXELS, wave], (n * 6 + j) * 5); });
    n++;
  }
  return { out, count: n * 6 };
}
const LIFE = 30000; // 大招中途斷掉、沒有人叫收尾：裂開後最多留幾毫秒

export const CRACK_VS = ['#version 300 es', 'precision highp float; layout(location = 0) in vec4 aAt; layout(location = 1) in float aWave;',
  'uniform sampler2D uScene; uniform vec2 uZ, uAtlas, uGrow; out vec4 vUv; out vec2 vAt; flat out float vGrow; out vec3 vEnv;',
  'void main() { vec2 p = aAt.xy; vAt = p; vUv = vec4(aAt.zw / uAtlas, aAt.z / uAtlas.x + 0.5, aAt.w / uAtlas.y); vGrow = mix(uGrow.x, uGrow.y, aWave);',
  // 斷面照到的周圍：附近 60 設計像素內 9 點平均（每個頂點算一次，不必另外做模糊小圖）
  '  vec3 e = vec3(0.0); for (int i = 0; i < 9; i++) { vec2 q = clamp((p + vec2(i % 3 - 1, i / 3 - 1) * 60.0) / uZ, 0.02, 0.98); e += textureLod(uScene, vec2(q.x, 1.0 - q.y), 0.0).rgb; } vEnv = e / 9.0;',
  '  gl_Position = vec4(p.x / uZ.x * 2.0 - 1.0, 1.0 - p.y / uZ.y * 2.0, 0.0, 1.0); }'].join(NL);
export const CRACK_FS = ['#version 300 es', 'precision highp float; in vec4 vUv; in vec2 vAt; flat in float vGrow; in vec3 vEnv; out vec4 o;', 'uniform sampler2D uScene, uCrack; uniform vec2 uZ; uniform float uFlip, uK, uHeal;',
  'void main() { vec3 m = (texture(uCrack, vUv.xy).rgb * 255.0 - 128.0) / 127.0; float tip = vGrow * 1.06 - texture(uCrack, vUv.zw).r, on = clamp(tip * 18.0, 0.0, 1.0), s = m.b, glow = uHeal * exp(-tip * tip * 120.0); vec2 n = vec2(m.r * uFlip, m.g);',
  `  vec2 q = (vAt + n * ${AMP}.0 * on) / uZ; vec3 c = texture(uScene, vec2(q.x, 1.0 - q.y)).rgb;`,
  '  float Y = dot(vEnv, vec3(0.3, 0.59, 0.11)), br = smoothstep(0.30, 0.50, Y), L = max(s, 0.0) * on, D = max(-s, 0.0) * on;', // br：後面是亮的 → 亮邊收掉，改靠暗邊與折射
  '  vec3 hi = min(mix(vec3(Y) * vec3(0.97, 1.0, 1.03), vEnv, 0.35) * 1.15 + mix(0.50, 0.34, br) * smoothstep(0.005, 0.06, Y), vec3(0.96));',
  '  c *= 1.0 - min(D * mix(0.74, 1.6, br), 0.88) * vec3(1.0, 0.90, 0.92); c = mix(c, hi, min(L * mix(1.6, 0.58, br), 0.95)); c += L * (1.0 - L) * 0.35 * vec3(n.x + n.y, 0.0, -n.x - n.y) * mix(1.0, 0.4, br);', // 邊上零星一點色散
  '  float t = dot(abs(n), vec2(1.0)), k = clamp(abs(s) * 2.2 + 5.0 * t, 0.0, 1.0); c += vec3(0.42, 0.34, 1.0) * glow * k * (0.25 + 1.2 * abs(s));', // 補的時候：正在縮回的那一端亮著星雲光
  '  float a = max(clamp((abs(s) * 3.0 + 9.0 * t) * on, 0.0, 1.0), glow * k) * uK; o = vec4(max(c, 0.0) * a, a); }'].join(NL);

// 那一層。step(t) 每格一次：一格只做一件備料（編、問編好沒、下載、上傳、暖機），第一條裂縫出現時才不會頓
export function createCrack({ gl, on = () => true, now = () => performance.now(), get = async url => { const r = await fetch(url); if (!r.ok) throw new Error(`${r.status} ${url}`); return createImageBitmap(await r.blob(), { premultiplyAlpha: 'none', colorSpaceConversion: 'none' }); } }) {
  let run = null, G = null; // run：這一次的時間軸；G：這一次的顯示卡東西 { p, u, tex, vao, vb, count, ready }
  const undo = () => { if (G) { gl.deleteProgram(G.p); if (G.tex) gl.deleteTexture(G.tex); if (G.vao) gl.deleteVertexArray(G.vao); if (G.vb) gl.deleteBuffer(G.vb); } G = null; };
  const stop = () => { undo(); run?.picture?.close?.(); run = null; };
  const fail = why => { console.warn('[odin-glass-crack]', why); stop(); };
  function load(r) { r.asked = true; Promise.resolve().then(() => get(crackUrl(r.name))).then(img => { if (run === r && !r.picture) r.picture = img; else img.close?.(); }, error => { if (run === r) fail(error); }); }
  function build() {
    const p = gl.createProgram(); for (const [type, source] of [[gl.VERTEX_SHADER, CRACK_VS], [gl.FRAGMENT_SHADER, CRACK_FS]]) { const s = gl.createShader(type); gl.shaderSource(s, source); gl.compileShader(s); gl.attachShader(p, s); gl.deleteShader(s); } gl.linkProgram(p); G = { p, par: gl.getExtension('KHR_parallel_shader_compile') };
  }
  function shape(r) {
    const { out, count } = crackMesh(r); Object.assign(G, { count, vao: gl.createVertexArray(), vb: gl.createBuffer(), u: Object.fromEntries(['uScene', 'uCrack', 'uZ', 'uAtlas', 'uGrow', 'uFlip', 'uK', 'uHeal'].map(n => [n, gl.getUniformLocation(G.p, n)])) });
    gl.bindVertexArray(G.vao); gl.bindBuffer(gl.ARRAY_BUFFER, G.vb); gl.bufferData(gl.ARRAY_BUFFER, out, gl.STATIC_DRAW); gl.enableVertexAttribArray(0); gl.vertexAttribPointer(0, 4, gl.FLOAT, false, 20, 0); gl.enableVertexAttribArray(1); gl.vertexAttribPointer(1, 1, gl.FLOAT, false, 20, 16); gl.bindVertexArray(null); gl.bindBuffer(gl.ARRAY_BUFFER, null);
  }
  function upload(r) {
    const [w, h] = CRACKS[r.name].size, img = r.picture; if (img.width !== w || img.height !== h) return fail(`${r.name}: ${img.width}x${img.height}`);
    G.tex = gl.createTexture(); gl.activeTexture(gl.TEXTURE0); gl.bindTexture(gl.TEXTURE_2D, G.tex); gl.texStorage2D(gl.TEXTURE_2D, 1, gl.RGBA8, w, h);
    for (const [k, v] of [[gl.TEXTURE_MIN_FILTER, gl.LINEAR], [gl.TEXTURE_MAG_FILTER, gl.LINEAR], [gl.TEXTURE_WRAP_S, gl.CLAMP_TO_EDGE], [gl.TEXTURE_WRAP_T, gl.CLAMP_TO_EDGE]]) gl.texParameteri(gl.TEXTURE_2D, k, v);
    gl.pixelStorei(gl.UNPACK_FLIP_Y_WEBGL, false); gl.pixelStorei(gl.UNPACK_PREMULTIPLY_ALPHA_WEBGL, false); gl.texSubImage2D(gl.TEXTURE_2D, 0, 0, 0, gl.RGBA, gl.UNSIGNED_BYTE, img); gl.bindTexture(gl.TEXTURE_2D, null); img.close?.(); r.picture = null;
  }
  function paint(g, r, scene, [a, b], k) {
    const [W, H] = KINDS[r.kind].size, [w, h] = CRACKS[r.name].size, u = G.u; g.useProgram(G.p); g.bindVertexArray(G.vao); [scene, G.tex].forEach((tex, i) => { g.activeTexture(g.TEXTURE0 + i); g.bindTexture(g.TEXTURE_2D, tex); }); g.uniform1i(u.uScene, 0); g.uniform1i(u.uCrack, 1);
    g.uniform2f(u.uZ, W, H); g.uniform2f(u.uAtlas, w, h); g.uniform1f(u.uHeal, r.healed > 0 ? Math.min(1, (1 - r.healed) * 6) : 0); g.uniform2f(u.uGrow, a, b); g.uniform1f(u.uFlip, r.flip ? -1 : 1); g.uniform1f(u.uK, k); g.enable(g.BLEND); g.blendFunc(g.ONE, g.ONE_MINUS_SRC_ALPHA); g.drawArrays(g.TRIANGLES, 0, G.count);
    g.disable(g.BLEND); g.blendFunc(g.SRC_ALPHA, g.ONE_MINUS_SRC_ALPHA); g.bindVertexArray(null);
  }
  function warm(r) { // 瀏覽器第一次畫才真正編譯：先在畫面外畫一次
    const vp = gl.getParameter(gl.VIEWPORT), blend = gl.isEnabled(gl.BLEND); gl.viewport(-2, -2, 1, 1); paint(gl, r, G.tex, [0, 0], 0); for (const i of [1, 0]) { gl.activeTexture(gl.TEXTURE0 + i); gl.bindTexture(gl.TEXTURE_2D, null); } gl.useProgram(null); gl.viewport(...vp); if (blend) gl.enable(gl.BLEND); G.ready = true;
  }
  function work(r) {
    if (!r.asked) load(r); if (!G) return build(); if (G.ready) return;
    if (!G.u) { if (G.par && !gl.getProgramParameter(G.p, G.par.COMPLETION_STATUS_KHR)) return; if (!gl.getProgramParameter(G.p, gl.LINK_STATUS)) return fail(gl.getProgramInfoLog(G.p)); return shape(r); }
    if (!G.tex) { if (r.picture) upload(r); return; } warm(r);
  }
  const live = () => run !== null && Boolean(G?.ready) && now() >= run.at;
  const step = () => { if (!run) return; if (run.healed >= 1 || now() - run.at > LIFE) return stop(); work(run); };
  return {
    start: (kind, seed = 0, after = 0) => { stop(); if (!on()) return false; const k = KINDS[kind] ? kind : gl.drawingBufferWidth > gl.drawingBufferHeight ? 'wide' : 'tall'; run = { ...pick(k, seed), at: now() + Math.max(0, after), touch: null, shock: null, from: null, healed: 0, asked: false, picture: null }; return true; },
    shock: () => { if (!run) return; const t = now(); run.at = Math.min(run.at, t); if (run.touch === null) run.touch = t; else run.shock ??= t; },
    heal: radius => { if (!run || !Number.isFinite(radius)) return; run.from ??= Math.min(radius, edgeAt(run.kind)); run.healed = Math.max(run.healed, Math.min(1, (run.from - radius) / SPAN)); }, // 環一開始就在畫面裡：從它出現的地方算起；補好的不會再裂開
    stop, live, step,
    draw: (g, { input, k = 1 }) => { if (input && live()) paint(g, run, input, growth(run, now()), k); }, // input：玻璃合成前的場景
    clear: moved => { if (moved || !on()) stop(); else step(); }, // 換圖、關玻璃＝收掉；乾淨的玻璃這一格不畫（還沒開始裂）：照樣備料
    lost: () => { G = null; if (run) { run.picture?.close?.(); run.picture = null; run.asked = false; } }, // 換了新的 WebGL 環境：舊的都不在了，下一格重編、重抓（瀏覽器有快取），接著原來的時間演
    diagnostics: () => ({ set: run?.name ?? null, flip: run?.flip ?? false, ready: Boolean(G?.ready), live: live() }),
  };
}
// 接到玻璃：再包一層，怪物噴到玻璃照舊叫 glass.over(…)，海浪那一層不用改
export function wearCrack({ gl, glass, on, now, get }) {
  const crack = createCrack({ gl, on, now, get }), { over } = glass; let other = null;
  glass.over = layer => { other = layer; }; glass.crack = { start: crack.start, shock: crack.shock, heal: crack.heal, stop: crack.stop, diagnostics: crack.diagnostics };
  over({ live: () => crack.live() || Boolean(other?.live()), plain: () => !other?.live(), step(t, env) { other?.step(t, env); crack.step(); }, draw(g, o) { other?.draw(g, o); crack.draw(g, o); },
    rub: (...a) => other?.rub(...a), at: (...a) => Boolean(other?.at(...a)), clear(moved) { other?.clear(moved); crack.clear(moved); }, lost() { other?.lost(); crack.lost(); } });
  return glass;
}
