// G8L-211 畫面增強 C 技能光（使用者定案：技能特效照亮四周的地面與角色，再加一點泛光；R4、雨 R2、g211-swarm-ready、FPS-4 b、FPS-10）。12/23 從 odin-gfx.mjs 搬出來。
// 做法：發光的特效另外畫一份在 1/4 小圖，糊成 1/16 的寬光場與 1/4 的窄泛光，合成時加回場景。隔幀更新（光場是大模糊，30 Hz 看不出差）。
// FPS-10（12/23，使用者：手機穩 60 格、不發燙）：以前在場景畫到一半拍前後兩張快照相減，手機的分塊顯示卡每拍一次要把整張顏色和深度存出去、再讀回來（1170×2532 一次約 47 MB、一格兩次）。
//   改成場景一口氣畫完，再把這一格的特效照同樣順序重畫進小圖，算出「原來」和「加上去之後」再照舊相減（odin-gfx-glsl.mjs EMIT_FS）。煙、霧這類一般混色的兩邊一樣，不會被當成光源（普隆德拉煙囪）。
//   以前「原來」那張快照有透明度、場景沒有，所以 .str 疊加的層（目的因子 DST_ALPHA，官方 3,288 個檔有 3,025 個）在快照上會把底下乘淡、相減多出一份光：那就是現在看到的長相（復活、光榮、尊榮曲…），照樣算。
//   牆和角色擋不擋得住，看場景的深度：等比縮成 1/4 搬過來（blitFramebuffer，NEAREST）；深度本來畫完就丟，更新光場的那一格多留到這裡。
// 原廠對照：Legacy 沒有這層；它的後製模組（Renderer/Effects/PostProcess.js:27）就是場景畫完之後才跑，這裡照它的時機。
import { BLUR_FS, EMIT_FS, QUAD_VS, SPILL_FS } from './odin-gfx-glsl.mjs';

// 這個特效會不會畫出疊加混色（目的因子 ONE＝發光）的筆。原廠每一類的混色是寫死的（Renderer/Effects/*.js 的 blendFunc）：圓柱、2D、3D、QuadHorn 看特效表的 blendMode（2＝ONE），
// EffectPrim 一律一般混色；其他（.str、氣功彈、光環…）一律當會，看錯只是多做，不會少光。逐個特效播一次的對照：test-g211-odin-rbl-effect-free。
export const glows = effect => ('blendMode' in effect ? effect.blendMode === 2 : effect.constructor.name !== 'EffectPrim');
const DARK = new Float32Array([0, 0, 0, 1]), FULL = new Float32Array([1, 1, 1, 1]);

// amount()：畫質平衡器給幾成（odin-balance.mjs glow），0 就整段不做。gain：{ spill 照亮, glow 泛光 }
export function installLightPass({ gl, glState, WebGL, PostProcess, EffectManager, SpriteRenderer = null, gain, active, amount }) {
  const [emitP, blurP, spillP] = [EMIT_FS, BLUR_FS, SPILL_FS].map(fs => WebGL.createShaderProgram.call(WebGL, gl, QUAD_VS, fs)); // 裝的時候（logo 期間）編一次；以前每次重新登記（換圖、斷線重連、切背景回來）的第一格重編（FPS-1）
  let quad = null, targets = null, on = false, frameFx = -1, frames = 0;
  // FPS-4 b（12/23）：沒有會發光的特效活著就整段不做（以前最後一個特效加進來之後還跑 4 秒，每格多一整張合成；煙囪一直冒煙的地圖從來不停）。alive：角色之後那層還沒演完的特效。
  // lit：上一次畫的光場裡可能有光；half：這一格沿用上一張光場。要重畫的那一格才看，所以停下來之前一定畫過最後一張有光的、也用完了。
  // 電腦的畫布有 4 倍取樣，這層開或關會換掉邊緣的樣子：照舊跟著 active()。
  const alive = new Set(), smooth = gl.getContextAttributes?.()?.antialias === true; let lit = false, half = false;
  const glowing = () => { if (smooth) return true; for (const e of alive) if (e.needCleanUp) alive.delete(e); else if (!e.renderBeforeEntities && glows(e)) return true; return false; };
  const target = (w, h) => {
    const tex = gl.createTexture(); gl.bindTexture(gl.TEXTURE_2D, tex); gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGBA8, w, h, 0, gl.RGBA, gl.UNSIGNED_BYTE, null);
    for (const [k, v] of [[gl.TEXTURE_MIN_FILTER, gl.LINEAR], [gl.TEXTURE_MAG_FILTER, gl.LINEAR], [gl.TEXTURE_WRAP_S, gl.CLAMP_TO_EDGE], [gl.TEXTURE_WRAP_T, gl.CLAMP_TO_EDGE]]) gl.texParameteri(gl.TEXTURE_2D, k, v);
    const fb = gl.createFramebuffer(); gl.bindFramebuffer(gl.FRAMEBUFFER, fb); gl.framebufferTexture2D(gl.FRAMEBUFFER, gl.COLOR_ATTACHMENT0, gl.TEXTURE_2D, tex, 0);
    gl.bindTexture(gl.TEXTURE_2D, null); return { tex, fb, w, h };
  };
  const free = () => { if (targets) for (const t of Object.values(targets)) { gl.deleteTexture(t.tex); gl.deleteFramebuffer(t.fb); if (t.depth) gl.deleteRenderbuffer(t.depth); } targets = null; };
  const ensure = (W, H) => { // light：重畫的特效，並排三塊（帶深度，見 redraw）；emit：看得到的那一截；wide 1/16、glow 1/4：糊過的，合成時讀這兩張
    const qw = Math.max(1, W >> 2), qh = Math.max(1, H >> 2), sw = Math.max(1, W >> 4), sh = Math.max(1, H >> 4);
    if (targets && targets.emit.w === qw && targets.emit.h === qh) return targets;
    const was = glState.fb; free();
    targets = { light: target(qw * 3, qh), emit: target(qw, qh), q2: target(qw, qh), glow: target(qw, qh), w1: target(sw, sh), wide: target(sw, sh) };
    gl.bindFramebuffer(gl.FRAMEBUFFER, was); return targets;
  };
  const draw = p => { gl.bindBuffer(gl.ARRAY_BUFFER, quad); gl.enableVertexAttribArray(p.attribute.aPosition); gl.vertexAttribPointer(p.attribute.aPosition, 2, gl.FLOAT, false, 0, 0); gl.drawArrays(gl.TRIANGLES, 0, 6); };

  // 記下這一格角色之後那一層照順序呼叫了哪些特效（MapRenderer.js:403；:390 是角色腳下那層，不算）；場景畫完再照同樣順序重畫。
  // calls：正在記；shot：記好了、等場景畫完；late：這一格演完的特效，重畫完才放掉它的貼圖與程式；known：包過的類別
  let calls = null, nested = false, shot = null; const late = [], known = new WeakSet();
  const wrap = (owner, name, fn) => { const f = owner?.[name]; if (typeof f === 'function' && !known.has(f)) known.add(owner[name] = fn(f)); }; // 繼承來、已經包過的不再包
  const noted = f => function (...args) {
    if (!calls || nested) return f.apply(this, args); // nested：子類別裡的 super.render 不另外記（Effects/BezierArcThrow.js:50）
    calls.push([f, this, args, this.initialAlpha]); nested = true;
    try { return f.apply(this, args); } finally { nested = false; }
  };
  const later = f => function (...args) { alive.delete(this); if (!calls && !shot) return f.apply(this, args); late.push([f, this, args]); return undefined; };
  const settle = () => { shot = null; for (const [f, self, args] of late.splice(0)) f.apply(self, args); }; // 重畫完（或這一格沒輪到後製）：該放的都放
  const fxAdd = EffectManager.add, fxFree = EffectManager.free;
  if (fxFree) EffectManager.free = function () { alive.clear(); settle(); return fxFree.apply(this, arguments); }; // oxlint-disable-line prefer-rest-params -- 換圖全部清掉；有的類別沒有 free（AreaSpawner、LPEffect、SpiderWeb），不清會一直當牠還活著
  EffectManager.add = function (effect) { // 特效類別第一次進來時包：EffectManager.js 每格照順序呼叫的就是 beforeRender（:515）、render（:570）、afterRender（:590）；演完 free（:582、:594）
    const C = effect?.constructor; if (C) alive.add(effect);
    if (C && C !== Object && !known.has(C)) { known.add(C); wrap(C, 'beforeRender', noted); wrap(C.prototype, 'render', noted); wrap(C, 'afterRender', noted); wrap(C.prototype, 'free', later); wrap(C, 'free', later); }
    return fxAdd.apply(this, arguments); // oxlint-disable-line prefer-rest-params -- forwards Legacy's call as is; kept so the minified bundle stays byte-identical
  };
  const fxRender = EffectManager.render;
  EffectManager.render = function (g, modelView, projection, fog, tick, beforeEntities) {
    const fb = on && !beforeEntities && !half && !glState.aside ? glState.fb : null; // aside：主畫面之前多跑的子畫面（odin-hunt-stage.mjs second），不算進光場
    if (!fb) return fxRender.apply(this, arguments); // oxlint-disable-line prefer-rest-params -- forwards Legacy's call as is; kept so the minified bundle stays byte-identical
    const test = gl.isEnabled(gl.DEPTH_TEST), mask = glState.depthMask; calls = [];
    try { const r = fxRender.apply(this, arguments); shot = { fb, calls, test, mask }; return r; } finally { calls = null; if (!shot) settle(); } // oxlint-disable-line prefer-rest-params -- forwards Legacy's call as is; kept so the minified bundle stays byte-identical
  };
  (PostProcess.depthReaders ??= []).push(() => shot !== null); // 場景的深度畫完就丟（odin-rbl-post-lazy.mjs）；這一格還要用，先留著

  const DRAWS = ['drawArrays', 'drawElements', 'drawArraysInstanced'];
  // 小圖第①塊的深度＝場景的深度縮成 1/4。兩邊格式要一樣才搬得過去（16 或 24 位元，odin-rbl-post-lazy.mjs depthFormat）
  function depthTo(t, fb, w) {
    const format = PostProcess.depthFormat?.(fb) ?? gl.DEPTH_COMPONENT16;
    if (t.format !== format) {
      t.format = format; t.depth ??= gl.createRenderbuffer(); gl.bindRenderbuffer(gl.RENDERBUFFER, t.depth); gl.renderbufferStorage(gl.RENDERBUFFER, format, t.w, t.h); gl.bindRenderbuffer(gl.RENDERBUFFER, null);
      gl.bindFramebuffer(gl.FRAMEBUFFER, t.fb); gl.framebufferRenderbuffer(gl.FRAMEBUFFER, gl.DEPTH_ATTACHMENT, gl.RENDERBUFFER, t.depth);
    }
    gl.bindFramebuffer(gl.READ_FRAMEBUFFER, fb); gl.bindFramebuffer(gl.DRAW_FRAMEBUFFER, t.fb); gl.clearBufferfv(gl.COLOR, 0, DARK); // 先清再搬：小圖舊的不必讀回來。第三塊從 1 開始（原來的場景全在）
    gl.enable(gl.SCISSOR_TEST); gl.scissor(2 * w, 0, w, t.h); gl.clearBufferfv(gl.COLOR, 0, FULL); gl.disable(gl.SCISSOR_TEST);
    gl.blitFramebuffer(0, 0, gl.canvas.width, gl.canvas.height, 0, 0, w, t.h, gl.DEPTH_BUFFER_BIT, gl.NEAREST);
    gl.bindFramebuffer(gl.FRAMEBUFFER, fb); if (PostProcess.depthReaders.filter(f => f()).length < 2) gl.invalidateFramebuffer(gl.FRAMEBUFFER, [gl.DEPTH_ATTACHMENT]); // 只有這裡要：用完就丟，不必一直留著
  }
  // 同一筆畫進並排的三塊，只換畫在哪一塊、怎麼混色（特效的程式只跑一次）：
  //   ①場景：rgb＝特效自己加了多少，a＝原來的場景透過來多少（場景沒有透明度，DST_ALPHA 就是 1）
  //   ②③以前那張「原來」的快照（發光的、一次送一批的瀑布水珠不畫進去；它沒有深度，被擋住的也照畫）：②rgb＝畫上去的顏色、a＝它的透明度　③rgb＝原來的場景剩多少、a 同②
  function redraw({ fb, calls: list, test, mask }, t) {
    const w = t.w / 3, opaque = [gl.ONE, gl.ZERO, gl.ONE, gl.ZERO], solid = f => (f === gl.DST_ALPHA ? gl.ONE : f === gl.ONE_MINUS_DST_ALPHA ? gl.ZERO : f);
    depthTo(t, fb, w); gl.bindFramebuffer(gl.FRAMEBUFFER, t.fb);
    gl.enable(gl.BLEND); gl.enable(gl.POLYGON_OFFSET_FILL); gl.polygonOffset(-1, -4); // 小圖一點＝原圖 4×4：貼著地面的光環、魔法陣，深度取樣差一點就會被地面吃掉，往眼前讓一點
    const own = DRAWS.map(k => Object.getOwnPropertyDescriptor(gl, k)?.value);
    DRAWS.forEach((k, i) => { const draw = gl[k]; gl[k] = (...a) => {
      if (glState.fb !== t.fb) return; // 特效自己畫到別的畫布（離屏）的不動
      const blend = gl.isEnabled(gl.BLEND), was = [...glState.blend], [s, d, sa, da] = blend ? was : opaque; if (!blend) gl.enable(gl.BLEND);
      const put = (at, ...f) => { gl.viewport(at * w, 0, w, t.h); gl.blendFuncSeparate(...f); draw.apply(gl, a); };
      put(0, solid(s), solid(d), gl.ZERO, solid(d));
      if (i < 2 && d !== gl.ONE) { const deep = gl.isEnabled(gl.DEPTH_TEST); if (deep) gl.disable(gl.DEPTH_TEST); put(1, s, d, sa, da); put(2, gl.ZERO, d, sa, da); if (deep) gl.enable(gl.DEPTH_TEST); }
      gl.blendFuncSeparate(...was); if (!blend) gl.disable(gl.BLEND);
    }; });
    // 特效都照時間算，同一刻再畫一次不變；只有氣功彈的淡入是畫一次走一步（SpiritSphere.js:227、WarlockSphere.js:240）：退回去再走同一步
    const again = () => { for (const [f, self, args, fade] of list) { if (fade !== undefined) self.initialAlpha = fade; f.apply(self, args); } };
    try { if (SpriteRenderer?.runWithDepth) SpriteRenderer.runWithDepth(test, mask, SpriteRenderer.disableDepthCorrection, again); else again(); } finally { // 深度開關照原來那一刻：原廠自己記著現在是開是關（SpriteRenderer.js:493 setDepth），要經過它改
      DRAWS.forEach((k, i) => { if (own[i]) gl[k] = own[i]; else delete gl[k]; }); // 還回原來的樣子：留一個原生方法在 gl 上，換新環境後會一直畫到舊環境（全黑，odin-rbl-context.mjs renew）。開機後 gl 自己身上本來就有，只是改值；iPhone 上「加了再刪」會拖慢整頁（scripts/lib/webkit-slow-paths.mjs）
      gl.polygonOffset(0, 0); gl.disable(gl.POLYGON_OFFSET_FILL); if (glState.fb === t.fb) gl.invalidateFramebuffer(gl.FRAMEBUFFER, [gl.DEPTH_ATTACHMENT]); // 小圖的深度下次重搬，不必存
    }
  }
  const Module = {
    program: () => spillP,
    isActive: () => { if (shot) settle(); frames++; const want = Boolean(active()); half = on && !half; if (!half) lit = glowing(); on = want && amount() > 0 && lit; if (!want) free(); return on; }, // 沒有特效了才放掉暫存；平衡器收到 0 的留著，回來那一格不重配
    init(g) {
      quad = g.createBuffer(); g.bindBuffer(g.ARRAY_BUFFER, quad); g.bufferData(g.ARRAY_BUFFER, new Float32Array([-1, -1, 1, -1, -1, 1, -1, 1, 1, -1, 1, 1]), g.STATIC_DRAW);
    },
    clean(g) { settle(); free(); g.deleteBuffer(quad); quad = null; }, // init 每次登記都建新的（換圖重新登記）
    render(g, input, out) {
      const blend = g.isEnabled(g.BLEND), depth = g.isEnabled(g.DEPTH_TEST), func = [...glState.blend], mask = glState.depthMask; // Legacy 只在 init 開一次，下一幀還要用（不還原＝水面蓋過地面）
      if (shot) { // 場景剛畫完：這一格更新光場
        const T = ensure(g.canvas.width, g.canvas.height); frameFx = frames;
        try { redraw(shot, T.light); } finally { settle(); }
        const pass = (p, t) => { g.bindFramebuffer(g.FRAMEBUFFER, t.fb); g.clear(g.COLOR_BUFFER_BIT); g.viewport(0, 0, t.w, t.h); draw(p); }; // 小圖每次都整張蓋掉，畫之前先清（FPS-4 e）：手機的分塊顯示卡沒清就要先把舊的整張讀回來
        g.disable(g.BLEND); g.disable(g.DEPTH_TEST); g.useProgram(emitP);
        g.activeTexture(g.TEXTURE1); g.bindTexture(g.TEXTURE_2D, input); g.uniform1i(emitP.uniform.uScene, 1); g.activeTexture(g.TEXTURE0); g.bindTexture(g.TEXTURE_2D, T.light.tex); g.uniform1i(emitP.uniform.uLight, 0); pass(emitP, T.emit);
        g.useProgram(blurP); g.uniform1i(blurP.uniform.uTex, 0); // 寬光場 1/16、窄泛光 1/4，各一次水平＋垂直模糊
        for (const [src, dst, dx, dy, r] of [[T.emit, T.w1, 1, 0, 1.5], [T.w1, T.wide, 0, 1, 1.5], [T.emit, T.q2, 1, 0, 1.6], [T.q2, T.glow, 0, 1, 1.6]]) { g.bindTexture(g.TEXTURE_2D, src.tex); g.uniform2f(blurP.uniform.uStep, dx * r / src.w, dy * r / src.h); pass(blurP, dst); }
      }
      const T = targets; g.disable(g.BLEND); g.disable(g.DEPTH_TEST);
      PostProcess.beforeRenderPass(g, out);
      g.useProgram(spillP);
      g.activeTexture(g.TEXTURE0); g.bindTexture(g.TEXTURE_2D, input); g.uniform1i(spillP.uniform.uScene, 0);
      g.activeTexture(g.TEXTURE1); g.bindTexture(g.TEXTURE_2D, T ? T.wide.tex : input); g.uniform1i(spillP.uniform.uWide, 1);
      g.activeTexture(g.TEXTURE2); g.bindTexture(g.TEXTURE_2D, T ? T.glow.tex : input); g.uniform1i(spillP.uniform.uGlow, 2);
      g.uniform2f(spillP.uniform.uGain, T ? gain.spill * amount() : 0, T ? gain.glow * amount() : 0);
      draw(spillP);
      g.activeTexture(g.TEXTURE2); g.bindTexture(g.TEXTURE_2D, null); g.activeTexture(g.TEXTURE1); g.bindTexture(g.TEXTURE_2D, null); g.activeTexture(g.TEXTURE0);
      PostProcess.afterRenderPass(g);
      g.blendFuncSeparate(...func); g.depthMask(mask); if (blend) g.enable(g.BLEND); if (depth) g.enable(g.DEPTH_TEST);
    },
  };
  // Legacy 換圖時 PostProcess.clean 清空模組清單（PostProcess.js:195-198），載完再登記自己的（MapRenderer.js:627 registerPostProcessModules）；
  // 我們在下一幀（地圖已載完）補登記，排在 Legacy 的最後一個之後（odin-dof 同位置）
  let registered = false;
  const clean = PostProcess.clean;
  PostProcess.clean = function () { registered = false; return clean.apply(this, arguments); }; // oxlint-disable-line prefer-rest-params -- forwards Legacy's call as is; kept so the minified bundle stays byte-identical
  return {
    register() { if (!registered) { registered = true; PostProcess.register(Module, gl); } },
    layered: () => Boolean(active()), // 這一格該有這層（不管平衡器有沒有暫時收掉）
    diagnostics: () => ({ active: on, targets: Boolean(targets), registered, fresh: frameFx === frames }),
  };
}
