// G8L-211 變熱（12/25）：全螢幕時浮在遊戲畫面上的圓鈕、聊天泡泡，底下那一小塊毛玻璃由遊戲畫布自己畫（CSS backdrop-filter 收掉，top-bar.css、chat-dock.css 的 html[data-key-glass]）。
// 為什麼：畫布上面只要有一塊毛玻璃，系統每格都要先把整張畫面疊好、再逐顆模糊；電腦量七顆約佔整體顯示卡三分之一（手機未量）。預設開（使用者 12/25）：網址 ?keys=old 關、?keys=new 開回來，記在這支裝置上。
// 做法：每 EVERY 格把鈕底下那幾塊拷出來（縮小後才模糊，很小一張），每格照 CSS 的 blur／saturate／brightness 貼回同一個位置。畫在拍照之後（odin-hunt-stage.mjs），照片裡沒有；錄影拿的是畫布，錄影中退回 CSS。
// 鈕在動（收合、按下）、不見、換大小：當下退回 CSS，位置停下來 REST 次才再接手，所以動畫照舊。
import { keepGl } from './odin-hunt-panes.mjs';
export const EVERY = 4, REST = 6, MOST = 12; const TILE = 96, SOFT = 48, NL = JSON.parse('"\\n"'); // 折行見 odin-sky.mjs
// 每一種鈕：框是誰的、模糊幾 CSS 像素、濃度、亮度、形狀（0 圓、1 對話泡泡）。要和 CSS 的數字一樣（test-g211-key-glass.mjs 核對）
export const KINDS = Object.freeze([
  { pick: '.odin-fs-bar > button > i, .odin-drone-pad > button > i', blur: 12, sat: 1.6, light: 1, shape: 0 },
  { pick: '.chat-dock-toggle .chat-dock-icon svg', blur: 2, sat: 1.9, light: 1.2, shape: 1 },
]);
export function keysChoice(search = globalThis.location?.search ?? '', store = null) { // 寫法同 odin-glass.mjs leanChoice，只是沒選過＝開。回 true＝開
  let q = null; try { q = new URLSearchParams(search).get('keys'); store ??= globalThis.localStorage; } catch { /* 沒有網址、不給存（無痕） */ }
  try { if (q === 'old' || q === 'new') store.setItem('g8l-keys', q); else q = store.getItem('g8l-keys'); } catch { /* 存不了：只照網址 */ }
  return q !== 'old';
}
const VS = ['#version 300 es', 'uniform vec4 uAt; out vec2 v;', 'void main() { v = vec2(gl_VertexID & 1, gl_VertexID >> 1); gl_Position = vec4((uAt.xy + v * uAt.zw) * 2.0 - 1.0, 0.0, 1.0); }'].join(NL);
const HEAD = ['#version 300 es', 'precision highp float;', 'uniform sampler2D uTex; uniform float uI; in vec2 v; out vec4 o;'];
// 模糊：一格一格各自模糊，邊緣往回鏡射（Chrome 的 backdrop-filter 就是這樣：鈕外的顏色不會滲進來）
const BLUR = [...HEAD, 'uniform vec2 uDir; uniform float uLod;', 'void main() {', '  vec3 s = vec3(0.0); float w = 0.0;', '  for (int i = -8; i <= 8; i++) {', '    float t = float(i) * 0.375, g = exp(-0.5 * t * t); vec2 q = abs(v + uDir * t);',
  '    q = clamp(1.0 - abs(1.0 - q), 0.04, 0.96); s += g * textureLod(uTex, vec2((uI + q.x) / N, q.y), uLod).rgb; w += g;', '  }', '  o = vec4(s / w, 1.0);', '}'].join(NL).replace('/ N', `/ ${MOST}.0`);
const DRAW = [...HEAD, 'uniform vec4 uHow; uniform float uPx;', 'void main() {', // uHow：濃度、亮度、形狀
  '  vec3 c = texture(uTex, vec2((uI + clamp(v.x, 0.012, 0.988)) / N, v.y)).rgb; c = clamp(mix(vec3(dot(c, vec3(0.213, 0.715, 0.072))), c, uHow.x), 0.0, 1.0) * uHow.y;', // CSS saturate 的係數
  '  float d = 0.5 * uPx - distance(v, vec2(0.5)) * uPx;', '  if (uHow.z > 0.5) { vec2 p = vec2(v.x, 1.0 - v.y) * 24.0; float side = min(p.x - 4.0, 20.0 - p.x), top = p.y - 5.0;', // chat-dock.css 遮罩的路徑 M4 5h16v11H9l-5 4z
  '    d = max(min(side, min(top, 16.0 - p.y)), min(min(side, top), (116.0 - 4.0 * p.x - 5.0 * p.y) / 6.403)) * uPx / 24.0; }', '  o = vec4(clamp(c, 0.0, 1.0), clamp(d + 0.5, 0.0, 1.0));', '}'].join(NL).replace('/ N', `/ ${MOST}.0`);

export function createKeyGlass({ on = keysChoice(), doc = globalThis.document, view = globalThis, track = null } = {}) {
  if (!on || !doc) return { draw() {}, lost() {}, diagnostics: () => ({ on: false }) };
  const root = doc.documentElement; let gpu = null, sure = false, frame = 0, keys = [], sig = '', still = 0, live = false, broken = false;
  const off = () => { still = 0; if (live) { live = false; delete root.dataset.keyGlass; } };
  doc.addEventListener('pointerdown', e => { if (e.target?.closest?.('.odin-fs-bar, .odin-drone-pad, .chat-dock-toggle')) off(); }, { capture: true, passive: true }); // 按下去的回彈、收合：照舊
  // 鈕現在在哪（畫布的點，由下往上，同 GL）。看不見的、疊著一半透明的都不算
  function look(canvas) {
    if (!root.classList.contains('odin-fs') || doc.querySelector('.odin-fs-rec.is-recording')) return [];
    const c = canvas.getBoundingClientRect(), k = canvas.width / c.width, out = [], from = canvas.parentElement ?? doc; if (!(k > 0)) return [];
    for (const kind of KINDS) for (const e of (kind.shape ? doc : from).querySelectorAll(kind.pick)) {
      const r = e.getBoundingClientRect(); if (r.width < 8 || out.length === MOST || !e.checkVisibility?.({ opacityProperty: true, visibilityProperty: true, checkOpacity: true, checkVisibilityCSS: true })) continue;
      if (r.left < c.left || r.right > c.right || r.top < c.top || r.bottom > c.bottom) return []; // 不在畫布裡：整批照舊
      const x = Math.round((r.left - c.left) * k), y = canvas.height - Math.round((r.bottom - c.top) * k); out.push({ kind, css: r.width, x, y, w: Math.round((r.right - c.left) * k) - x, h: canvas.height - Math.round((r.top - c.top) * k) - y }); // 對齊整點：瀏覽器畫鈕時也對齊
    }
    return out;
  }
  function make(g) {
    const sh = (t, s) => { const x = g.createShader(t); g.shaderSource(x, s); g.compileShader(x); return x; }, prog = fs => { const p = g.createProgram(); g.attachShader(p, sh(g.VERTEX_SHADER, VS)); g.attachShader(p, sh(g.FRAGMENT_SHADER, fs)); g.linkProgram(p); if (!g.getProgramParameter(p, g.LINK_STATUS)) throw new Error(`key glass: ${g.getProgramInfoLog(p)}`); return { p, u: Object.fromEntries(['uAt', 'uTex', 'uI', 'uDir', 'uLod', 'uHow', 'uPx'].map(n => [n, g.getUniformLocation(p, n)])) }; };
    const tex = (w, h, levels, format = g.RGBA8) => { const t = g.createTexture(), f = g.createFramebuffer(); g.bindTexture(g.TEXTURE_2D, t); g.texStorage2D(g.TEXTURE_2D, levels, format, w, h); g.texParameteri(g.TEXTURE_2D, g.TEXTURE_MIN_FILTER, levels > 1 ? g.LINEAR_MIPMAP_NEAREST : g.LINEAR); for (const k of ['TEXTURE_WRAP_S', 'TEXTURE_WRAP_T']) g.texParameteri(g.TEXTURE_2D, g[k], g.CLAMP_TO_EDGE);
      g.bindFramebuffer(g.FRAMEBUFFER, f); g.framebufferTexture2D(g.FRAMEBUFFER, g.COLOR_ATTACHMENT0, g.TEXTURE_2D, t, 0); return { t, f }; };
    return { tex, many: g.getContextAttributes().antialias, flat: null, vao: g.createVertexArray(), blur: prog(BLUR), draw: prog(DRAW), raw: tex(TILE * MOST, TILE, 4), a: tex(SOFT * MOST, SOFT, 1), b: tex(SOFT * MOST, SOFT, 1) };
  }
  // 第一次（換過環境也是）讀回來核對一次：有的手機不給從畫布拷圖，會拷到全黑或報錯 → 丟錯，整頁退回 CSS
  function check(g) {
    const dot = (fb, x, y) => { const p = new Uint8Array(4); g.bindFramebuffer(g.READ_FRAMEBUFFER, fb); g.readPixels(x, y, 1, 1, g.RGBA, g.UNSIGNED_BYTE, p); return p; }, far = keys.filter((k, i) => { const a = dot(null, k.x + (k.w >> 1), k.y + (k.h >> 1)), b = dot(gpu.raw.f, i * TILE + TILE / 2, TILE / 2); return a[0] + a[1] + a[2] > 24 && b[0] + b[1] + b[2] === 0; });
    const wrong = g.getError(); if (wrong || far.length) throw new Error(`讀不到畫面（${wrong}、${far.length} 顆全黑）`);
  }
  // 電腦（DPR 不到 2）的畫布有 4 倍取樣，不准縮放著 blit（同 odin-glass-water-gl.mjs grab）：每顆先原尺寸拷到這張（會併成一般畫面；四邊各多一點，放大時邊上才讀得到真的鄰居），再從它縮放。RGB：畫布沒有 alpha，不准拷進 RGBA。回一格多寬
  function flatten(g) {
    const S = Math.max(...keys.map(k => Math.max(k.w, k.h))) + 2; if (gpu.flat?.S !== S) { if (gpu.flat) { g.deleteTexture(gpu.flat.t); g.deleteFramebuffer(gpu.flat.f); } gpu.flat = { ...gpu.tex(S * MOST, S, 1, g.RGB8), S }; }
    g.bindFramebuffer(g.READ_FRAMEBUFFER, null); g.bindTexture(g.TEXTURE_2D, gpu.flat.t); keys.forEach((k, i) => g.copyTexSubImage2D(g.TEXTURE_2D, 0, i * S, 0, k.x - 1, k.y - 1, k.w + 2, k.h + 2)); return S;
  }
  function soften(g) { // 拷出來 → 縮小 → 橫、直各模糊一次
    const { raw, a, b, blur } = gpu; if (!sure) for (let i = 0; i < 8 && g.getError(); i++); // 別處以前的錯不算
    const S = gpu.many ? flatten(g) : 0; g.bindFramebuffer(g.READ_FRAMEBUFFER, S ? gpu.flat.f : null); g.bindFramebuffer(g.DRAW_FRAMEBUFFER, raw.f);
    keys.forEach((k, i) => { const x = S ? i * S + 1 : k.x, y = S ? 1 : k.y; g.blitFramebuffer(x, y, x + k.w, y + k.h, i * TILE, 0, (i + 1) * TILE, TILE, g.COLOR_BUFFER_BIT, g.LINEAR); });
    if (!sure) { check(g); sure = true; }
    g.bindTexture(g.TEXTURE_2D, raw.t); g.generateMipmap(g.TEXTURE_2D); g.useProgram(blur.p); g.uniform1i(blur.u.uTex, 0); g.viewport(0, 0, SOFT * MOST, SOFT);
    for (const [to, from, x, y] of [[a, raw, 1, 0], [b, a, 0, 1]]) { g.bindFramebuffer(g.DRAW_FRAMEBUFFER, to.f); g.bindTexture(g.TEXTURE_2D, from.t);
      keys.forEach((k, i) => { const s = k.kind.blur / k.css; g.uniform4f(blur.u.uAt, i / MOST, 0, 1 / MOST, 1); g.uniform1f(blur.u.uI, i); g.uniform2f(blur.u.uDir, x * s, y * s); g.uniform1f(blur.u.uLod, from === raw ? Math.min(3, Math.max(0, Math.round(Math.log2(s * 0.375 * TILE)))) : 0); g.drawArrays(g.TRIANGLE_STRIP, 0, 4); }); }
  }
  return {
    // 每格最後叫（子畫面貼完、照片拍完之後）
    draw(g) {
      if (broken || g.isContextLost()) return; const turn = frame++ % EVERY === 0;
      if (turn) { const now = look(g.canvas), s = JSON.stringify(now.map(k => [k.x, k.y, k.w, k.h])); if (s !== sig || !now.length) off(); sig = s; keys = now; if (keys.length && ++still < REST) return; } if (!keys.length || still < REST) return;
      try {
        keepGl(g, track, () => {
          gpu ??= make(g); g.bindVertexArray(gpu.vao); if (turn) soften(g); const { p, u } = gpu.draw, W = g.drawingBufferWidth, H = g.drawingBufferHeight;
          g.bindFramebuffer(g.DRAW_FRAMEBUFFER, null); g.viewport(0, 0, W, H); g.useProgram(p); g.bindTexture(g.TEXTURE_2D, gpu.b.t); g.uniform1i(u.uTex, 0); g.enable(g.BLEND); g.blendFuncSeparate(g.SRC_ALPHA, g.ONE_MINUS_SRC_ALPHA, g.ZERO, g.ONE);
          keys.forEach((k, i) => { g.uniform4f(u.uAt, k.x / W, k.y / H, k.w / W, k.h / H); g.uniform1f(u.uI, i); g.uniform4f(u.uHow, k.kind.sat, k.kind.light, k.kind.shape, 0); g.uniform1f(u.uPx, k.w); g.drawArrays(g.TRIANGLE_STRIP, 0, 4); });
        });
        if (!live) { live = true; root.dataset.keyGlass = ''; }
      } catch (e) { broken = true; off(); view.console?.warn?.('key glass', e); } // 編不起來、讀不到畫面：整頁照舊用 CSS
    },
    lost() { gpu = null; sure = false; off(); },
    diagnostics: () => ({ on: true, live, keys: keys.length, broken }),
  };
}
