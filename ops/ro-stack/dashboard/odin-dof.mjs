// G8L-211 沉浸模式 包 1 (DESIGN-CINEMA v3 §6.1-§6.2; prototype g211-odin-cinema/proto/r13-dof-page.js): depth of field on Legacy's own
// post-process chain (Renderer/Effects/PostProcess.js:27 register; the module interface program / isActive / init / render / clean), no vendor file
// changed. Two looks, one module:
//   tilt (移軸)  sharp from a band across the screen (y) up, soft below it only (the near side); no depth needed;
//   depth (景深) a circle of confusion from the scene's linear depth on one side of a focus point, racked between two focus points (拉焦).
// One way only (對焦鐵律, user 12/09): dir 'near' (default: every shot here focuses a subject) blurs only what is farther than the focus, the sky
// soft; dir 'far' blurs only what is nearer, the sky sharp. Never a sharp band with both sides soft, also while racking (dir holds).
// Depth: PostProcess.createFramebuffer (:240-300) gives its ping-pong buffers a DEPTH_COMPONENT16 renderbuffer; the wrapper below puts a
// DEPTH_COMPONENT24 texture in its place, so the pass can read the depth (the five places Legacy deletes a buffer test gl.isRenderbuffer(fbo.rbo),
// :148/:160/:205/:217/:268, and rbo is null here; the texture is freed with its colour texture). Blur: separable Gaussian at half resolution
// (glsl-fast-gaussian-blur's 9-tap weights, MIT, Jam3; LYGIA has the same kernel), then a full resolution composite.
// Order: register() appends after Legacy's VerticalFlip, Blind and Upsampling (MapRenderer.js:574-590), and its list is private. Rather than reorder
// it, the pass stands down whenever one of those three is active (blind status, performance mode): a deep focus then, never a wrong picture.
// While 沉浸模式 is on the pass is resident (the scene goes through the buffer the whole time, FXAA on with it, :581); aperture 0 is strength 0,
// not another drawing path, so turning the look on and off does not change the edges.
// Degrading (§6.2): five seconds with more than 10 % of frames over 25 ms steps down once — depth -> tilt only -> no pass — and never back up.
const NL = JSON.parse('"\\n"'); // a line break the stage bundler does not fold into a literal one (it would add bundle lines: the line budget)
const VS = [ // one string per line (joined by NL)
  '#version 300 es',
  'in vec2 aPosition; out vec2 vUv;',
  'void main() { vUv = aPosition * 0.5 + 0.5; gl_Position = vec4(aPosition, 0.0, 1.0); }',
].join(NL);
const BLUR = [ // one string per line (joined by NL)
  '#version 300 es',
  'precision highp float; in vec2 vUv; uniform sampler2D uTex; uniform vec2 uStep; out vec4 o;',
  'void main() { vec4 c = texture(uTex, vUv) * 0.2270270270;',
  '  c += (texture(uTex, vUv + uStep * 1.3846153846) + texture(uTex, vUv - uStep * 1.3846153846)) * 0.3162162162;',
  '  c += (texture(uTex, vUv + uStep * 3.2307692308) + texture(uTex, vUv - uStep * 3.2307692308)) * 0.0702702703;',
  '  o = c; }',
].join(NL);
const COMP = [ // one string per line (joined by NL)
  '#version 300 es',
  'precision highp float; in vec2 vUv; out vec4 o;',
  'uniform sampler2D uSharp, uBlur, uDepth; uniform int uMode;',
  'uniform float uFocusY, uBand, uFeather, uStrength, uNear, uFar, uRange, uRack, uDir; uniform vec2 uFocusA, uFocusB, uDist;',
  'float lin(float d) { float z = d * 2.0 - 1.0; return 2.0 * uNear * uFar / (uFar + uNear - z * (uFar - uNear)); }',
  'void main() {',
  '  vec4 s = texture(uSharp, vUv); float m = 0.0;',
  '  if (uMode == 1) m = smoothstep(uBand, uBand + uFeather, uFocusY - vUv.y);',
  '  else if (uMode == 2) { float d = texture(uDepth, vUv).r, f = mix(uDist.x > 0.0 ? uDist.x : lin(texture(uDepth, uFocusA).r), uDist.y > 0.0 ? uDist.y : lin(texture(uDepth, uFocusB).r), uRack);', // uDist: the director's own focus depth (view z, map cells), 0 = read the depth at the focus point
  '    m = smoothstep(0.0, uRange, uDir * (f - lin(d)) / f); }', // uDir 1 far: nearer blurs; -1 near: farther (the sky: lin = uFar) blurs; smoothstep clamps the other side to 0
  '  o = vec4(mix(s.rgb, texture(uBlur, vUv).rgb, m * uStrength), 1.0); }',
].join(NL);
export const DOF = Object.freeze({ rounds: 2, radius: 1.6, near: 1, far: 1000, windowMs: 5000, slowMs: 25, slowShare: 0.1, probeMs: 30000 });
// The levels (§6.2): 1 both looks, 2 depth stood down (tilt only; a depth request becomes a tilt band on its focus), 3 no pass at all.
export const LEVEL = Object.freeze({ BOTH: 1, TILT: 2, NONE: 3 });

// One window of frame intervals (ms): is it bad (more than slowShare of them over slowMs)?
export function badWindow(intervals, slowMs = DOF.slowMs) { return intervals.length > 0 && intervals.filter(ms => ms > slowMs).length / intervals.length > DOF.slowShare; } // slowMs：畫面增強自己的門檻（odin-gfx GFX.slowMs，R1b）
// 畫面增強三段設定（使用者 12/16）：關／省電／標準；舊的布林照搬（false＝關、true 或沒設＝標準），其他值＝標準。odin-gfx、odin-glass、app.js 同一條。
export const gfxMode = v => (v === false || v === 'off' ? 'off' : v === 'save' ? 'save' : 'std');
// The degrade rule over windows: one bad window steps the level down once; nothing steps it up.
export function nextLevel(level, bad) { return bad && level < LEVEL.NONE ? level + 1 : level; }
export const median = list => { const s = [...list].sort((a, b) => a - b); return s.length ? (s.length % 2 ? s[(s.length - 1) / 2] : (s[s.length / 2 - 1] + s[s.length / 2]) / 2) : 0; };

// gl: Legacy's context. PostProcess: Legacy's class. standDown(): a Legacy pass after ours is active (VerticalFlip / Blind / Upsampling).
// createProgram(gl, vs, fs): Legacy's WebGL.createShaderProgram (program.attribute / program.uniform maps).
export function installDof({ gl, PostProcess, standDown = () => false, createProgram }) {
  const depthOf = new Map(); // colour texture -> its depth texture
  // G8L-211 immersive-hunt-crash：每個經過包裝的緩衝（顏色貼圖 -> { fbo, w, h }）。深度貼圖只在「景深真的要讀深度」時掛（沉浸開著且還沒降到移軸），
  // 其餘時間換回 Legacy 自己的 DEPTH16 renderbuffer（PostProcess.js:292-296 同三行）：DEPTH24 貼圖是它的兩倍大，手機上不畫景深時沒有理由留著。
  const fbos = new Map();
  // 舞台第一次 set() 之前照舊掛（odin-cinema-stage.mjs:154-155 裝好就 set(on)，正式版沒有這段空檔；直接裝來畫的呼叫端照舊讀得到深度）。
  const wantDepth = () => (resident || !told) && level < LEVEL.TILT;
  // G8L-211 iphone-hang 17:15（一按沉浸就卡死）：換深度時先卸下並刪掉舊的、再建新的（舊寫法先建後刪，全螢幕兩組各多一份深度，約 +27 MB 的瞬間峰值）。
  function toTexture(g, fbo, w, h) {
    g.bindFramebuffer(g.FRAMEBUFFER, fbo.framebuffer);
    g.framebufferRenderbuffer(g.FRAMEBUFFER, g.DEPTH_ATTACHMENT, g.RENDERBUFFER, null); g.deleteRenderbuffer(fbo.rbo); fbo.rbo = null;
    const d = g.createTexture();
    g.bindTexture(g.TEXTURE_2D, d);
    g.texImage2D(g.TEXTURE_2D, 0, g.DEPTH_COMPONENT24, w, h, 0, g.DEPTH_COMPONENT, g.UNSIGNED_INT, null);
    for (const [k, v] of [[g.TEXTURE_MIN_FILTER, g.NEAREST], [g.TEXTURE_MAG_FILTER, g.NEAREST], [g.TEXTURE_WRAP_S, g.CLAMP_TO_EDGE], [g.TEXTURE_WRAP_T, g.CLAMP_TO_EDGE]]) g.texParameteri(g.TEXTURE_2D, k, v);
    g.framebufferTexture2D(g.FRAMEBUFFER, g.DEPTH_ATTACHMENT, g.TEXTURE_2D, d, 0);
    const complete = g.checkFramebufferStatus(g.FRAMEBUFFER) === g.FRAMEBUFFER_COMPLETE;
    g.bindTexture(g.TEXTURE_2D, null);
    if (complete) depthOf.set(fbo.texture, d);
    else { g.framebufferTexture2D(g.FRAMEBUFFER, g.DEPTH_ATTACHMENT, g.TEXTURE_2D, null, 0); g.deleteTexture(d); attachRenderbuffer(g, fbo, w, h); } // a renderbuffer back: Legacy's own buffer
    g.bindFramebuffer(g.FRAMEBUFFER, null);
  }
  function toRenderbuffer(g, fbo, w, h) {
    g.bindFramebuffer(g.FRAMEBUFFER, fbo.framebuffer);
    g.framebufferTexture2D(g.FRAMEBUFFER, g.DEPTH_ATTACHMENT, g.TEXTURE_2D, null, 0); g.deleteTexture(depthOf.get(fbo.texture)); depthOf.delete(fbo.texture);
    attachRenderbuffer(g, fbo, w, h);
    g.bindFramebuffer(g.FRAMEBUFFER, null);
  }
  function attachRenderbuffer(g, fbo, w, h) { // the framebuffer bound; Legacy frees fbo.rbo itself (PostProcess.js:148/160/205/217/268)
    const rbo = g.createRenderbuffer();
    g.bindRenderbuffer(g.RENDERBUFFER, rbo);
    g.renderbufferStorage(g.RENDERBUFFER, g.DEPTH_COMPONENT16, w, h);
    g.framebufferRenderbuffer(g.FRAMEBUFFER, g.DEPTH_ATTACHMENT, g.RENDERBUFFER, rbo);
    fbo.rbo = rbo; g.bindRenderbuffer(g.RENDERBUFFER, null);
  }
  // 開關沉浸、降級時：掛或拆深度貼圖；景深整個不畫（關著或降到 NONE）時，半解析度模糊緩衝也放掉（render 用到時會重建，:116）。
  function settle(g) {
    for (const [colour, row] of fbos) {
      if (!g.isTexture(colour)) { if (depthOf.has(colour)) g.deleteTexture(depthOf.get(colour)); depthOf.delete(colour); fbos.delete(colour); continue; } // freed by Legacy (restart / clean)
      if (wantDepth() && !depthOf.has(colour)) toTexture(g, row.fbo, row.w, row.h);
      else if (!wantDepth() && depthOf.has(colour)) toRenderbuffer(g, row.fbo, row.w, row.h);
    }
    if (!resident || level >= LEVEL.NONE) Module.clean(g);
  }
  const create = PostProcess.createFramebuffer;
  PostProcess.createFramebuffer = function (g, w, h, old) {
    for (const [colour, depth] of depthOf) if (!g.isTexture(colour)) { g.deleteTexture(depth); depthOf.delete(colour); } // freed by Legacy (restart / clean)
    for (const colour of fbos.keys()) if (!g.isTexture(colour)) fbos.delete(colour);
    if (old && depthOf.has(old.texture)) { g.deleteTexture(depthOf.get(old.texture)); depthOf.delete(old.texture); }
    if (old) fbos.delete(old.texture);
    const fbo = create.call(this, g, w, h, old);
    if (!fbo) return fbo;
    fbos.set(fbo.texture, { fbo, w, h });
    if (wantDepth()) toTexture(g, fbo, w, h);
    return fbo;
  };
  const want = { mode: 0, strength: 0, focusY: 0.5, band: 0.12, feather: 0.22, range: 0.16, rack: 0, dir: 'near', focusA: [0.5, 0.5], focusB: [0.5, 0.5], dist: [0, 0], tilt: true };
  let resident = false, told = false, level = LEVEL.BOTH, blurP = null, compP = null, quad = null, half = [], warm = 0;
  const target = (w, h, old) => {
    if (old) { gl.deleteTexture(old.tex); gl.deleteFramebuffer(old.fb); }
    const tex = gl.createTexture(); gl.bindTexture(gl.TEXTURE_2D, tex);
    gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGBA8, w, h, 0, gl.RGBA, gl.UNSIGNED_BYTE, null);
    for (const [k, v] of [[gl.TEXTURE_MIN_FILTER, gl.LINEAR], [gl.TEXTURE_MAG_FILTER, gl.LINEAR], [gl.TEXTURE_WRAP_S, gl.CLAMP_TO_EDGE], [gl.TEXTURE_WRAP_T, gl.CLAMP_TO_EDGE]]) gl.texParameteri(gl.TEXTURE_2D, k, v);
    const fb = gl.createFramebuffer(); gl.bindFramebuffer(gl.FRAMEBUFFER, fb); gl.framebufferTexture2D(gl.FRAMEBUFFER, gl.COLOR_ATTACHMENT0, gl.TEXTURE_2D, tex, 0);
    gl.bindFramebuffer(gl.FRAMEBUFFER, null);
    return { tex, fb, w, h };
  };
  const drawQuad = p => { gl.bindBuffer(gl.ARRAY_BUFFER, quad); gl.enableVertexAttribArray(p.attribute.aPosition); gl.vertexAttribPointer(p.attribute.aPosition, 2, gl.FLOAT, false, 0, 0); gl.drawArrays(gl.TRIANGLES, 0, 6); };
  const Module = {
    program: () => compP,
    isActive: () => resident && level < LEVEL.NONE && !standDown(),
    init(g) {
      blurP = createProgram(g, VS, BLUR); compP = createProgram(g, VS, COMP);
      quad = g.createBuffer(); g.bindBuffer(g.ARRAY_BUFFER, quad); g.bufferData(g.ARRAY_BUFFER, new Float32Array([-1, -1, 1, -1, -1, 1, -1, 1, 1, -1, 1, 1]), g.STATIC_DRAW);
    },
    clean(g) { for (const h of half) { g.deleteTexture(h.tex); g.deleteFramebuffer(h.fb); } half = []; },
    render(g, input, out) {
      let mode = want.strength > 0 ? want.mode : 0;
      if (mode === 2 && (level >= LEVEL.TILT || !depthOf.has(input))) mode = want.tilt === false ? 0 : 1; // depth stood down: its focus as a tilt band (want.focusY); tilt false (FOCUS-RULES R7 not met): deep focus
      // 包 2 暖機 (R16: the first execution stalled one frame 593 ms): the browser compiles a program on its first draw, and the blur's first draw
      // was the first look's. The first frames after switching on draw every path once (blur, depth, tilt) at strength 0: the picture unchanged.
      const warming = !mode && warm > 0 ? (warm-- === 2 && depthOf.has(input) ? 2 : 1) : 0;
      if (mode || warming) {
        const W = g.drawingBufferWidth, H = g.drawingBufferHeight, hw = Math.ceil(W / 2), hh = Math.ceil(H / 2);
        if (!half[0] || half[0].w !== hw || half[0].h !== hh) half = [target(hw, hh, half[0]), target(hw, hh, half[1])];
        g.useProgram(blurP); g.activeTexture(g.TEXTURE0); g.uniform1i(blurP.uniform.uTex, 0); g.viewport(0, 0, hw, hh);
        let src = input;
        for (let r = 0; r < DOF.rounds; r++) for (const [i, dx, dy] of [[0, 1, 0], [1, 0, 1]]) {
          g.bindFramebuffer(g.FRAMEBUFFER, half[i].fb); g.bindTexture(g.TEXTURE_2D, src);
          g.uniform2f(blurP.uniform.uStep, dx * DOF.radius / hw, dy * DOF.radius / hh); drawQuad(blurP); src = half[i].tex;
        }
      }
      PostProcess.beforeRenderPass(g, out);
      g.useProgram(compP);
      const u = compP.uniform;
      g.activeTexture(g.TEXTURE0); g.bindTexture(g.TEXTURE_2D, input); g.uniform1i(u.uSharp, 0);
      const drawn = mode || warming; // warming: its uniforms below give strength 0 (mode is 0)
      g.activeTexture(g.TEXTURE1); g.bindTexture(g.TEXTURE_2D, drawn ? half[1].tex : input); g.uniform1i(u.uBlur, 1);
      g.activeTexture(g.TEXTURE2); g.bindTexture(g.TEXTURE_2D, drawn === 2 ? depthOf.get(input) : null); g.uniform1i(u.uDepth, 2);
      g.uniform1i(u.uMode, drawn); g.uniform1f(u.uFocusY, want.focusY); g.uniform1f(u.uBand, want.band); g.uniform1f(u.uFeather, want.feather);
      g.uniform1f(u.uStrength, mode ? want.strength : 0); g.uniform1f(u.uNear, DOF.near); g.uniform1f(u.uFar, DOF.far); g.uniform1f(u.uRange, want.range); g.uniform1f(u.uRack, want.rack); g.uniform1f(u.uDir, want.dir === 'far' ? 1 : -1);
      g.uniform2f(u.uFocusA, ...want.focusA); g.uniform2f(u.uFocusB, ...want.focusB); g.uniform2f(u.uDist, ...want.dist);
      drawQuad(compP);
      g.activeTexture(g.TEXTURE2); g.bindTexture(g.TEXTURE_2D, null); g.activeTexture(g.TEXTURE1); g.bindTexture(g.TEXTURE_2D, null); g.activeTexture(g.TEXTURE0);
      PostProcess.afterRenderPass(g);
    },
  };
  PostProcess.register(Module, gl);
  PostProcess.restartModules(gl); // drops the ping-pong buffers: the next frame makes them again, with the depth texture

  let windowFrom = 0, intervals = [], probe = null;
  return {
    // On while 沉浸模式 is on (resident); off gives Legacy's own path back (no pass, the scene straight to the screen).
    // G8L-211 iphone-hang（接 #911 換新 WebGL 環境，odin-rbl-context.mjs）：程式由殼重放；四邊形與半解析度模糊緩衝是之後建的、不重放：放掉舊的、重建四邊形
    contextRestored() { half = []; quad = gl.createBuffer(); gl.bindBuffer(gl.ARRAY_BUFFER, quad); gl.bufferData(gl.ARRAY_BUFFER, new Float32Array([-1, -1, 1, -1, -1, 1, -1, 1, 1, -1, 1, 1]), gl.STATIC_DRAW); },
    set(on) { told = true; resident = Boolean(on); warm = resident ? 2 : 0; if (!on) { want.strength = 0; probe = null; } settle(gl); },
    // Each frame: what the director wants (mode 0 none / 1 tilt / 2 depth, strength 0..1, focus points as canvas uv 0..1 with y up, dir 'near' | 'far').
    aim(spec) { Object.assign(want, spec); },
    level: () => level,
    // Each frame interval while on (Legacy's FramePacer samples the same, Renderer.js:354): the degrade windows, and the probe's two halves.
    sample(ms, tick) {
      if (!resident) return;
      if (probe) { if (tick - probe.from < DOF.probeMs) probe.tilt.push(ms); else if (tick - probe.from < 2 * DOF.probeMs) probe.depth.push(ms); else probe.done ??= tick; return; }
      if (!windowFrom) windowFrom = tick;
      intervals.push(ms);
      if (tick - windowFrom >= DOF.windowMs) { const was = level; level = nextLevel(level, badWindow(intervals)); intervals = []; windowFrom = tick; if (level !== was) settle(gl); }
    },
    // The phone check (§6.1): 30 s of tilt then 30 s of depth, held whatever the director wants; then the result, for a card. No report, no request.
    probe(tick) { probe = { from: tick, tilt: [], depth: [], done: null }; },
    probing: tick => (probe && !probe.done ? (tick - probe.from < DOF.probeMs ? 1 : 2) : 0),
    result() {
      if (!probe?.done) return null;
      const part = list => ({ frames: list.length, medianMs: +median(list).toFixed(1), slowShare: list.length ? +(list.filter(ms => ms > DOF.slowMs).length / list.length).toFixed(3) : 0 });
      return { tilt: part(probe.tilt), depth: part(probe.depth) };
    },
    diagnostics: () => ({ resident, level, active: Module.isActive(), mode: want.strength > 0 ? want.mode : 0, depth: depthOf.size }),
  };
}
