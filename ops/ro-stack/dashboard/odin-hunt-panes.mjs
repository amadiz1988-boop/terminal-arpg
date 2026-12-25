// G8L-211 immersive-hunt-crash（任務條件 R4；FINDINGS 分格是近戰沉浸變重的主因）：子畫面與漫畫小格不再把 WebGL 畫布 drawImage 到 2D 畫布
// （WebKit 上是跨程序整張拷貝，每格一張全畫面 2D 畫布約 26 MB），改在同一張 WebGL 畫布裡做：
//   take：多跑的那一次畫完（最後成像在預設緩衝：PostProcess.js:52 沒有後製直接畫、:73 最後一道 isLast→null、:94 綁回 null），
//         copyTexSubImage2D 拷出裁切那一塊，再縮放進這一格自己的貼圖（只開外接框大小、像素數同舊的 2D 畫布：dpr 上限 2）。縮放的對應照舊
//         drawImage(來源裁切 → 目的框) 一樣（像素中心、雙線性）。
//   draw：主畫面整幀畫完之後，每格用它的四邊形貼回畫布；對應照舊 CSS 把 2D 畫布放大到畫面（版面框 R、畫布大小 L）。子畫面的圓角照 CSS 內圓角。
// GL 狀態：動到的綁定與開關先記下、做完原樣還原（Legacy 的狀態見 Renderer.js:179-182）。context lost：所有 handle 作廢（lost），下次用到時重建。
const NL = JSON.parse('"\\n"'); // 同 odin-sky.mjs：打包器不把換行折進字面值
const VS = ['#version 300 es', 'in vec2 aPos;', 'uniform vec2 uView;', 'void main() { gl_Position = vec4(aPos / uView * 2.0 - 1.0, 0.0, 1.0); }'].join(NL);
// 兩道共用一個片段著色器。uFlip：1＝畫到畫面（gl_FragCoord 由下往上，轉成由上往下）；0＝畫到貼圖（貼圖第 0 列＝格的最上面）。
// uR：版面框（畫面像素）、uL：舊 2D 畫布大小、uD：目的框（舊畫布像素）、uSrc：取樣框（同一座標）對應到 uTex 的 [x, y, 寬, 高]（0..1）。
const FS = ['#version 300 es', 'precision highp float;',
  'uniform sampler2D uTex; uniform float uFlip, uH, uRadius, uAlpha; uniform vec4 uR, uD, uSrc, uRound; uniform vec2 uL, uPad;',
  'out vec4 o;',
  'void main() {',
  '  vec2 p = vec2(gl_FragCoord.x, mix(gl_FragCoord.y, uH - gl_FragCoord.y, uFlip));',
  '  if (uRadius > 0.0) { vec2 c = clamp(p, uRound.xy + uRadius, uRound.zw - uRadius); if (distance(p, c) > uRadius) discard; }',
  '  vec2 l = (p - uR.xy) * uL / uR.zw;', // 舊 2D 畫布上的位置
  '  vec2 d = (l - uD.xy) / uD.zw;', // 在目的框（drawImage 的 dest）裡的比例
  '  if (any(lessThan(d, vec2(0.0))) || any(greaterThan(d, vec2(1.0)))) discard;', // 框外不畫（像素中心判斷、取樣不夾在裁切框內：同 Chrome drawImage 小數目的框，fracdest 實測）
  '  o = vec4(texture(uTex, uSrc.xy + clamp(d, uPad, 1.0 - uPad) * uSrc.zw).rgb, uAlpha);', // uPad：半個貼圖像素＝只取畫過的範圍（同 CLAMP_TO_EDGE）；0＝不夾
  '}'].join(NL);
const box = ([x, y, w, h]) => { const X = Math.floor(x), Y = Math.floor(y); return [X, Y, Math.max(1, Math.ceil(x + w) - X), Math.max(1, Math.ceil(y + h) - Y)]; }; // 外接的整數框
const union = (a, b) => { const x = Math.min(a[0], b[0]), y = Math.min(a[1], b[1]); return [x, y, Math.max(a[0] + a[2], b[0] + b[2]) - x, Math.max(a[1] + a[3], b[1] + b[3]) - y]; };
const ENABLES = ['BLEND', 'DEPTH_TEST', 'CULL_FACE', 'SCISSOR_TEST', 'STENCIL_TEST'];

// 動到的 GL 狀態：記下 → fn → 還原（odin-key-glass.mjs 也用）。0 號貼圖單元、開關全關、整張可寫。
export function keepGl(g, track, fn) {
  const t = track?.(g, true);
  const at = t ? t.unit : g.getParameter(g.ACTIVE_TEXTURE); g.activeTexture(g.TEXTURE0);
  const s = t ? { read: t.readFb, draw: t.fb, tex: t.tex2d.has(g.TEXTURE0) ? t.tex2d.get(g.TEXTURE0) : t.tex2d.set(g.TEXTURE0, g.getParameter(g.TEXTURE_BINDING_2D)).get(g.TEXTURE0), sampler: t.sampler0, prog: t.program, vao: t.vao, arr: t.buffer, view: [...t.viewport], on: ENABLES.map(k => t.on[g[k]]), mask: [...t.mask], clear: [...t.clear], scissor: [...t.scissor], blend: [...t.blend] } : { read: g.getParameter(g.READ_FRAMEBUFFER_BINDING), draw: g.getParameter(g.DRAW_FRAMEBUFFER_BINDING), tex: g.getParameter(g.TEXTURE_BINDING_2D), sampler: g.getParameter(g.SAMPLER_BINDING),
    prog: g.getParameter(g.CURRENT_PROGRAM), vao: g.getParameter(g.VERTEX_ARRAY_BINDING), arr: g.getParameter(g.ARRAY_BUFFER_BINDING), view: g.getParameter(g.VIEWPORT),
    on: ENABLES.map(k => g.isEnabled(g[k])), mask: g.getParameter(g.COLOR_WRITEMASK), clear: g.getParameter(g.COLOR_CLEAR_VALUE), scissor: g.getParameter(g.SCISSOR_BOX), blend: ['BLEND_SRC_RGB', 'BLEND_DST_RGB', 'BLEND_SRC_ALPHA', 'BLEND_DST_ALPHA'].map(k => g.getParameter(g[k])) };
  try {
    ENABLES.forEach(k => g.disable(g[k])); g.colorMask(true, true, true, true); g.bindSampler(0, null);
    fn();
  } finally {
    g.bindFramebuffer(g.READ_FRAMEBUFFER, s.read); g.bindFramebuffer(g.DRAW_FRAMEBUFFER, s.draw); g.bindTexture(g.TEXTURE_2D, s.tex); g.bindSampler(0, s.sampler); g.activeTexture(at);
    g.useProgram(s.prog); g.bindVertexArray(s.vao); g.bindBuffer(g.ARRAY_BUFFER, s.arr); g.viewport(...s.view); g.colorMask(...s.mask); g.clearColor(...s.clear); g.scissor(...s.scissor); g.blendFuncSeparate(...s.blend);
    ENABLES.forEach((k, i) => (s.on[i] ? g.enable(g[k]) : g.disable(g[k])));
  }
}

// track(g)：odin-gfx trackGlState（iphone-hang 18:00：每幀每格不再 getParameter／isEnabled 等 GPU 同步，讀它記下的值；0 號單元沒記過就查一次記進去）；沒給就照舊查。
// 這一格從哪裡到哪裡真的有畫（舊 2D 畫布上畫過的 V，換成主畫布的點）：框外沒畫過，會透出主畫面
const drawnBox = ({ R, L, V }) => [R[0] + V[0] / L[0] * R[2], R[1] + V[1] / L[1] * R[3], R[0] + (V[0] + V[2]) / L[0] * R[2], R[1] + (V[1] + V[3]) / L[1] * R[3]];
export function createPanes({ track = null } = {}) {
  let prog = null, vao = null, buf = null, fbo = null, fboRead = null, scratch = null, sw = 0, sh = 0, u = null;
  const panes = new Map(); // key -> { tex, w, h, O, V, L, R, poly, round }；O：貼圖蓋住舊 2D 畫布的哪一塊；V：其中真的畫過的
  // 編譯分兩段：start 只送出 compile／link（瀏覽器在背景做，不等），build 第一次用到時才查結果。進沉浸時就 start（prepare），
  // 第一次分格不必當場等編譯（A/B 實測：當場編譯讓第一次分格前後約 2 秒出現 >50 ms 長任務）。
  function start(g) {
    const shader = (type, src) => { const s = g.createShader(type); g.shaderSource(s, src); g.compileShader(s); return s; };
    prog = g.createProgram(); g.attachShader(prog, shader(g.VERTEX_SHADER, VS)); g.attachShader(prog, shader(g.FRAGMENT_SHADER, FS)); g.linkProgram(prog);
  }
  function build(g) {
    if (!prog) start(g);
    if (!g.getProgramParameter(prog, g.LINK_STATUS)) throw new Error(`odin panes: ${g.getProgramInfoLog(prog)}`);
    u = Object.fromEntries(['uView', 'uTex', 'uFlip', 'uH', 'uRadius', 'uAlpha', 'uR', 'uD', 'uSrc', 'uRound', 'uL', 'uPad'].map(k => [k, g.getUniformLocation(prog, k)]));
    vao = g.createVertexArray(); g.bindVertexArray(vao);
    buf = g.createBuffer(); g.bindBuffer(g.ARRAY_BUFFER, buf);
    const at = g.getAttribLocation(prog, 'aPos'); g.enableVertexAttribArray(at); g.vertexAttribPointer(at, 2, g.FLOAT, false, 0, 0);
    g.bindVertexArray(null);
    fbo = g.createFramebuffer(); fboRead = g.createFramebuffer();
  }
  // 格式 RGB：Legacy 的畫布沒有 alpha（Utils/WebGL.js:31 alpha: false），WebGL2 不准從 RGB 緩衝拷進 RGBA 貼圖（ES 3.0 CopyTexImage 的格式規則）。
  const texture = (g, w, h) => {
    const t = g.createTexture(); g.bindTexture(g.TEXTURE_2D, t);
    g.texImage2D(g.TEXTURE_2D, 0, g.RGB, w, h, 0, g.RGB, g.UNSIGNED_BYTE, null);
    for (const [k, v] of [['TEXTURE_MIN_FILTER', 'LINEAR'], ['TEXTURE_MAG_FILTER', 'LINEAR'], ['TEXTURE_WRAP_S', 'CLAMP_TO_EDGE'], ['TEXTURE_WRAP_T', 'CLAMP_TO_EDGE']]) g.texParameteri(g.TEXTURE_2D, g[k], g[v]);
    return t;
  };
  const kept = (g, fn) => keepGl(g, track, () => {
    if (!u) build(g);
    g.useProgram(prog); g.bindVertexArray(vao); g.bindBuffer(g.ARRAY_BUFFER, buf); g.uniform1i(u.uTex, 0); g.uniform1f(u.uAlpha, 1);
    fn();
  });
  const quad = (g, pts, vw, vh) => {
    g.bufferData(g.ARRAY_BUFFER, new Float32Array(pts.flat()), g.STREAM_DRAW); g.uniform2f(u.uView, vw, vh);
    g.drawArrays(g.TRIANGLE_FAN, 0, pts.length);
  };
  // key：哪一格（子畫面的畫布、或小格序號）。crop：從主畫布取的那一塊（畫布像素，上到下，可帶小數）；dest：舊 2D 畫布上的目的框；
  // L：舊 2D 畫布大小；R：舊 2D 畫布在主畫布上的版面框（畫布像素）。from：畫在哪個緩衝（null＝畫布；手機的畫布沒有深度，畫在場景緩衝，同尺寸）。
  // room：這一格變形完會到的框（同 dest 的座標）。FPS-1（12/23）：貼圖一開始就開到那麼大，展開時不必每一幀重開一張更大的再搬過去（那一秒新配 20～48 MB）；畫面不變：沒畫過的地方照舊不貼（V）。
  function take(g, key, crop, dest, L, R, from = null, room = null) {
    // 四邊各多拷 1 像素：裁切框是小數時，邊上的線性內插要讀到主畫布真正的鄰列（drawImage 的取樣不夾在來源框內），不是 scratch 上次留下的。
    const H = g.drawingBufferHeight, x0 = Math.max(0, Math.floor(crop[0]) - 1), x1 = Math.min(g.drawingBufferWidth, Math.ceil(crop[0] + crop[2]) + 1);
    const y0 = Math.max(0, Math.floor(H - crop[1] - crop[3]) - 1), y1 = Math.min(H, Math.ceil(H - crop[1]) + 1), cw = x1 - x0, ch = y1 - y0;
    const O = box(dest), need = room ? union(O, box(room)) : O, rw = room ? Math.ceil(room[2]) + 2 : 0, rh = room ? Math.ceil(room[3]) + 2 : 0;
    if (cw < 1 || ch < 1) return;
    kept(g, () => {
      if (!scratch || sw < cw || sh < ch) { if (scratch) g.deleteTexture(scratch); sw = Math.max(sw, cw, rw); sh = Math.max(sh, ch, rh); scratch = texture(g, sw, sh); }
      g.bindTexture(g.TEXTURE_2D, scratch); g.bindFramebuffer(g.READ_FRAMEBUFFER, from);
      g.copyTexSubImage2D(g.TEXTURE_2D, 0, 0, 0, x0, y0, cw, ch);
      // 舊 2D 畫布整個分格期間都在：目的框外的像素留著上一次畫的（變形時露出來），每次只清目的框（clearRect(dest)）。
      // 所以這一格的貼圖只增不減：新的框超出時開聯集大小，舊內容原位 blit 過去。分格結束才刪（drop）。
      let p = panes.get(key);
      const U = p ? union(p.O, need) : need;
      if (!p || U.some((v, i) => v !== p.O[i])) {
        const tex = texture(g, U[2], U[3]);
        g.bindFramebuffer(g.DRAW_FRAMEBUFFER, fbo); g.framebufferTexture2D(g.DRAW_FRAMEBUFFER, g.COLOR_ATTACHMENT0, g.TEXTURE_2D, tex, 0);
        if (p) {
          const dx = p.O[0] - U[0], dy = p.O[1] - U[1];
          g.bindFramebuffer(g.READ_FRAMEBUFFER, fboRead); g.framebufferTexture2D(g.READ_FRAMEBUFFER, g.COLOR_ATTACHMENT0, g.TEXTURE_2D, p.tex, 0);
          g.blitFramebuffer(0, 0, p.w, p.h, dx, dy, dx + p.w, dy + p.h, g.COLOR_BUFFER_BIT, g.NEAREST);
          g.framebufferTexture2D(g.READ_FRAMEBUFFER, g.COLOR_ATTACHMENT0, g.TEXTURE_2D, null, 0); g.deleteTexture(p.tex);
        }
        p = Object.assign(p ?? { poly: null, round: null }, { tex, O: U, w: U[2], h: U[3] }); panes.set(key, p);
      }
      Object.assign(p, { L, R, ready: true, V: p.V ? union(p.V, O) : O });
      g.bindTexture(g.TEXTURE_2D, scratch); g.bindFramebuffer(g.DRAW_FRAMEBUFFER, fbo);
      g.framebufferTexture2D(g.DRAW_FRAMEBUFFER, g.COLOR_ATTACHMENT0, g.TEXTURE_2D, p.tex, 0);
      // 舊的 clearRect(dest)＋drawImage(dest)：中心在框內的像素整個換新（來源不透明），中心在框外的留著舊的。不另外清：
      // 外接框（取整）比目的框大，清了會把框邊那一列中心在框外的舊內容清成黑線（R5 像素比對抓到）。
      g.viewport(0, 0, p.w, p.h);
      // 這一道：貼圖像素 (i, j) ＝ 舊畫布 (p.O.x+i, p.O.y+j)；目的框外 discard（留著舊的）；來源取樣框：裁切那一塊在 scratch 的位置（scratch 第 0 列＝畫布由下往上的 y0）。
      g.uniform1f(u.uFlip, 0); g.uniform1f(u.uH, p.h); g.uniform4f(u.uR, -p.O[0], -p.O[1], 1, 1); g.uniform2f(u.uL, 1, 1); g.uniform1f(u.uRadius, 0); g.uniform2f(u.uPad, 0, 0);
      g.uniform4f(u.uD, ...dest); g.uniform4f(u.uSrc, (crop[0] - x0) / sw, (H - crop[1] - y0) / sh, crop[2] / sw, -crop[3] / sh);
      quad(g, [[0, 0], [p.w, 0], [p.w, p.h], [0, p.h]], p.w, p.h);
      g.framebufferTexture2D(g.DRAW_FRAMEBUFFER, g.COLOR_ATTACHMENT0, g.TEXTURE_2D, null, 0);
    });
  }
  return {
    prepare(g) { if (g && !prog && !g.isContextLost()) start(g); },
    take,
    // 這一幀這一格露出來的四邊形（主畫布像素、上到下）；round：圓角框 [x0, y0, x1, y1, 半徑]。null＝不貼。
    // z：疊的順序，小的先貼（變形時格會重疊：舊 2D 畫布各自 canvas.after 插在主畫布後面，越早建的越上面）。
    show(key, poly, round = null, z = 0) { const p = panes.get(key); if (p) { p.poly = poly; p.round = round; p.z = z; } },
    // 這一格貼回時的不透明度（子畫面淡入淡出，g211-hunt-rail）；沒設＝1。
    fade(key, alpha) { const p = panes.get(key); if (p) p.alpha = alpha; },
    // gone：這一幀不會再貼的那一格（收起來的子畫面）。
    // 這一幀會蓋在主畫面上的每一格（主畫布的點、上到下）：poly 四邊形、box 真的畫過的框（odin-unseen.mjs next）。半透明的（子畫面淡入淡出）不算；圓角在它縮的邊以內。
    covers: gone => [...panes].filter(([key, p]) => key !== gone && p.ready && p.poly && (p.alpha ?? 1) >= 1).map(([, p]) => p).map(p => ({ poly: p.poly, box: drawnBox(p) })),
    // 主畫面畫完之後：每一格貼回畫布（預設緩衝）。
    draw(g) {
      const list = [...panes.values()].filter(p => p.ready && p.poly).sort((a, b) => a.z - b.z);
      if (!list.length) return;
      const W = g.drawingBufferWidth, H = g.drawingBufferHeight;
      kept(g, () => {
        g.bindFramebuffer(g.DRAW_FRAMEBUFFER, null); g.viewport(0, 0, W, H); g.uniform1f(u.uFlip, 1); g.uniform1f(u.uH, H);
        for (const p of list) {
          const { O, V, w, h } = p; g.bindTexture(g.TEXTURE_2D, p.tex);
          g.uniform4f(u.uR, ...p.R); g.uniform2f(u.uL, ...p.L); g.uniform4f(u.uD, ...V); g.uniform4f(u.uSrc, (V[0] - O[0]) / w, (V[1] - O[1]) / h, V[2] / w, V[3] / h); g.uniform2f(u.uPad, 0.5 / V[2], 0.5 / V[3]); g.uniform4f(u.uRound, ...(p.round ?? [0, 0, 0, 0]).slice(0, 4)); g.uniform1f(u.uRadius, p.round?.[4] ?? 0);
          const alpha = p.alpha ?? 1; g.uniform1f(u.uAlpha, alpha); if (alpha < 1) { g.enable(g.BLEND); g.blendFuncSeparate(g.SRC_ALPHA, g.ONE_MINUS_SRC_ALPHA, g.ZERO, g.ONE); } else g.disable(g.BLEND);
          quad(g, p.poly.map(([x, y]) => [x, H - y]), W, H);
        }
      });
    },
    // 分格結束、子畫面收起、離開沉浸：刪貼圖（不給 key＝全部，連拷貝用的那張）。
    drop(g, key) {
      for (const [k, p] of panes) if (key === undefined || k === key) { if (!g.isContextLost()) g.deleteTexture(p.tex); panes.delete(k); }
      if (!panes.size && scratch) { if (!g.isContextLost()) g.deleteTexture(scratch); scratch = null; sw = sh = 0; }
    },
    // context lost：handle 都作廢，不刪（刪不了），下次 take 時整套重建。
    lost() { panes.clear(); prog = vao = buf = fbo = fboRead = scratch = u = null; sw = sh = 0; },
    count: () => panes.size,
    bytes: () => [...panes.values()].reduce((a, p) => a + p.w * p.h * 4, 0) + sw * sh * 4,
  };
}
