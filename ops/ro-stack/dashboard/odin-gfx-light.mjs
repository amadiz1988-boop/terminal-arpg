// G8L-211 畫面增強 C 技能光（使用者定案：技能特效照亮四周的地面與角色，再加一點泛光；R4、雨 R2、g211-swarm-ready、FPS-4 b、FPS-10）。12/23 從 odin-gfx.mjs 搬出來。
// 做法：算出特效加了多少光（1/4 小圖），糊成 1/16 的寬光場與 1/4 的窄泛光，合成時加回場景。隔幀更新（光場是大模糊，30 Hz 看不出差）。
// 「加了多少光」有兩種算法，長相一樣，執行中可以切（mode.late）：
//   舊的（預設）：場景畫到特效那一層之前、之後各拍一張快照，一般混色的（煙、霧）同一筆再補畫進「之前」，相減剩下的就是光。手機的分塊顯示卡每拍一次要把整張顏色和深度存出去、再讀回來。
//   新的（FPS-10，12/23，使用者：手機穩 60 格、不發燙）：場景一口氣畫完，再把這一格的特效照同樣順序重畫進小圖，算出「原來」和「加上去之後」再照舊相減（odin-gfx-glsl.mjs EMIT_LATE_FS）。
//     牆和角色擋不擋得住，看場景的深度：等比縮成 1/4 搬過來（blitFramebuffer，NEAREST）；深度本來畫完就丟，更新光場的那一格多留到這裡。
//     舊的「之前」那張快照有透明度、場景沒有，所以 .str 疊加的層（目的因子 DST_ALPHA，官方 3,288 個檔有 3,025 個）在快照上會把底下乘淡、相減多出一份光：那就是現在看到的長相（復活、光榮、尊榮曲…），照樣算。
// 原廠對照：Legacy 沒有這層；它的後製模組（Renderer/Effects/PostProcess.js:27）就是場景畫完之後才跑，新的那種照它的時機。
import { softSpill } from './odin-gfx-look.mjs';
import { BLUR_FS, EMIT_FS, EMIT_LATE_FS, QUAD_VS, SPILL_FS } from './odin-gfx-glsl.mjs';

// 這個特效會不會畫出疊加混色（目的因子 ONE＝發光）的筆。原廠每一類的混色是寫死的（Renderer/Effects/*.js 的 blendFunc）：圓柱、2D、3D、QuadHorn 看特效表的 blendMode（2＝ONE），
// EffectPrim 一律一般混色；其他（.str、氣功彈、光環…）一律當會，看錯只是多做，不會少光。逐個特效播一次的對照：test-g211-odin-rbl-effect-free。
export const glows = effect => ('blendMode' in effect ? effect.blendMode === 2 : effect.constructor.name !== 'EffectPrim');
const DARK = new Float32Array([0, 0, 0, 1]), FULL = new Float32Array([1, 1, 1, 1]), DRAWS = ['drawArrays', 'drawElements', 'drawArraysInstanced'];
// 新算法先關著：電腦上搬運少一半，但省力玻璃的教訓是電腦變省、手機反而慢（odin-glass.mjs leanChoice），手機量贏了才把預設換過來。網址加 ?light=new 打開（記在這支裝置上，之後不用再加；?light=old 取消）。回 true＝用新的
export function lateChoice(search = globalThis.location?.search ?? '', store = null) {
  let q = null; try { q = new URLSearchParams(search).get('light'); store ??= globalThis.localStorage; } catch { /* 沒有網址、不給存（無痕） */ }
  try { if (q === 'old' || q === 'new') store.setItem('g8l-light', q); else q = store.getItem('g8l-light'); } catch { /* 存不了：只照網址 */ }
  return q === 'new';
}

// amount()：畫質平衡器給幾成（odin-balance.mjs glow），0 就整段不做。gain：{ spill 照亮, glow 泛光 }
export function installLightPass({ gl, glState, WebGL, PostProcess, EffectManager, SpriteRenderer = null, gain, active, amount, soft = null, late = lateChoice() }) { // soft：{ on(), gain }，那幾張圖亮的地方少加一點（城鎮質感），兩支都在裝的時候編好
  const [emitP, lateP, blurP, hardP, softP] = [EMIT_FS, EMIT_LATE_FS, BLUR_FS, SPILL_FS, ...(soft ? [softSpill(SPILL_FS)] : [])].map(fs => WebGL.createShaderProgram.call(WebGL, gl, QUAD_VS, fs)); // 裝的時候（logo 期間）編一次；以前每次重新登記（換圖、斷線重連、切背景回來）的第一格重編（FPS-1）
  const mode = { late }; let now = late; // now：這一格用哪一種，一格開始時才換（兩種的小圖不一樣）
  let quad = null, targets = null, on = false, frameFx = -1, frames = 0;
  // FPS-4 b（12/23）：沒有會發光的特效活著就整段不做（以前最後一個特效加進來之後還跑 4 秒，每格多一整張合成；煙囪一直冒煙的地圖從來不停）。alive：角色之後那層還沒演完的特效。
  // lit：上一次算的光場裡可能有光；half：這一格沿用上一張光場。要重算的那一格才看，所以停下來之前一定算過最後一張有光的、也用完了。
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
  const ensure = (W, H) => { // glow 1/4、wide 1/16：糊過的，合成時讀這兩張；emit：光；q2、w1：糊一半的。舊的：after「之後」那張，「之前」先借 glow 放。新的：light 重畫的特效，並排三塊（帶深度，見 redraw）
    const qw = Math.max(1, W >> 2), qh = Math.max(1, H >> 2), sw = Math.max(1, W >> 4), sh = Math.max(1, H >> 4);
    if (targets && targets.emit.w === qw && targets.emit.h === qh) return targets;
    const was = glState.fb; free();
    targets = { glow: target(qw, qh), ...(now ? { light: target(qw * 3, qh) } : { after: target(qw, qh) }), emit: target(qw, qh), q2: target(qw, qh), w1: target(sw, sh), wide: target(sw, sh) };
    gl.bindFramebuffer(gl.FRAMEBUFFER, was); return targets;
  };
  const draw = p => { gl.bindBuffer(gl.ARRAY_BUFFER, quad); gl.enableVertexAttribArray(p.attribute.aPosition); gl.vertexAttribPointer(p.attribute.aPosition, 2, gl.FLOAT, false, 0, 0); gl.drawArrays(gl.TRIANGLES, 0, 6); };

  // 記下這一格角色之後那一層照順序呼叫了哪些特效（MapRenderer.js:403；:390 是角色腳下那層，不算），之後照同樣順序再叫一次。
  // calls：正在記；shot：新算法，記好了、等場景畫完；owed：這一格演完的特效，再畫完才放掉它的貼圖與程式；known：包過的類別
  let calls = null, nested = false, shot = null; const owed = [], known = new WeakSet();
  const wrap = (owner, name, fn) => { const f = owner?.[name]; if (typeof f === 'function' && !known.has(f)) known.add(owner[name] = fn(f)); }; // 繼承來、已經包過的不再包
  const noted = f => function (...args) {
    if (!calls || nested) return f.apply(this, args); // nested：子類別裡的 super.render 不另外記（Effects/BezierArcThrow.js:50）
    calls.push([f, this, args, this.initialAlpha]); nested = true;
    try { return f.apply(this, args); } finally { nested = false; }
  };
  const later = f => function (...args) { alive.delete(this); if (!calls && !shot) return f.apply(this, args); owed.push([f, this, args]); return undefined; };
  const settle = () => { shot = null; for (const [f, self, args] of owed.splice(0)) f.apply(self, args); }; // 再畫完（或這一格沒輪到後製）：該放的都放
  const fxAdd = EffectManager.add, fxFree = EffectManager.free;
  if (fxFree) EffectManager.free = function () { alive.clear(); settle(); return fxFree.apply(this, arguments); }; // oxlint-disable-line prefer-rest-params -- 換圖全部清掉；有的類別沒有 free（AreaSpawner、LPEffect、SpiderWeb），不清會一直當牠還活著
  EffectManager.add = function (effect) { // 特效類別第一次進來時包：EffectManager.js 每格照順序呼叫的就是 beforeRender（:515）、render（:570）、afterRender（:590）；演完 free（:582、:594）
    const C = effect?.constructor; if (C) alive.add(effect);
    if (C && C !== Object && !known.has(C)) { known.add(C); wrap(C, 'beforeRender', noted); wrap(C.prototype, 'render', noted); wrap(C, 'afterRender', noted); wrap(C.prototype, 'free', later); wrap(C, 'free', later); }
    return fxAdd.apply(this, arguments); // oxlint-disable-line prefer-rest-params -- forwards Legacy's call as is; kept so the minified bundle stays byte-identical
  };
  // 照同樣順序再叫一次。paint(原本的畫法, 第幾種, 參數)：每一筆怎麼畫。
  // 特效都照時間算，同一刻再畫一次不變；只有氣功彈的淡入是畫一次走一步（SpiritSphere.js:227、WarlockSphere.js:240）：退回去再走同一步
  function replay(list, paint, run = f => f()) {
    const own = DRAWS.map(k => gl[k]); DRAWS.forEach((k, i) => { gl[k] = (...a) => paint(own[i], i, a); });
    try { run(() => { for (const [f, self, args, fade] of list) { if (fade !== undefined) self.initialAlpha = fade; f.apply(self, args); } }); } finally {
      DRAWS.forEach((k, i) => { gl[k] = own[i]; }); // 還回原來那個（trackGlState 包的）：留成原生的，換新環境後會一直畫到舊環境（全黑，odin-rbl-context.mjs renew）。只改值，不加不刪：iPhone 上「加了再刪」會拖慢整頁（scripts/lib/webkit-slow-paths.mjs）
    }
  }
  const fxRender = EffectManager.render;
  EffectManager.render = function (g, modelView, projection, fog, tick, beforeEntities) {
    const fb = on && !beforeEntities && !half && !glState.aside ? glState.fb : null; // aside：主畫面之前多跑的子畫面（odin-hunt-stage.mjs second），不算進光場
    if (!fb) return fxRender.apply(this, arguments); // oxlint-disable-line prefer-rest-params -- forwards Legacy's call as is; kept so the minified bundle stays byte-identical
    const paint = () => fxRender.apply(this, arguments); // oxlint-disable-line prefer-rest-params -- forwards Legacy's call as is; kept so the minified bundle stays byte-identical
    if (!now) return midway(fb, paint);
    const test = gl.isEnabled(gl.DEPTH_TEST), mask = glState.depthMask; calls = [];
    try { const r = paint(); shot = { fb, calls, test, mask }; return r; } finally { calls = null; if (!shot) settle(); }
  };
  (PostProcess.depthReaders ??= []).push(() => shot !== null); // 場景的深度畫完就丟（odin-rbl-post-lazy.mjs）；新算法的這一格還要用，先留著

  // ---- 舊的：場景中途拍前後兩張。煙、霧這類一般混色的同一筆也畫進「之前」，前後相減就消掉，不會被當成光源擴散成一大團白（R1 ③④、R10 普隆德拉煙囪）
  const snap = (fb, t) => { gl.bindFramebuffer(gl.READ_FRAMEBUFFER, fb); gl.bindFramebuffer(gl.DRAW_FRAMEBUFFER, t.fb); gl.clear(gl.COLOR_BUFFER_BIT); gl.blitFramebuffer(0, 0, gl.canvas.width, gl.canvas.height, 0, 0, t.w, t.h, gl.COLOR_BUFFER_BIT, gl.LINEAR); gl.bindFramebuffer(gl.FRAMEBUFFER, fb); };
  function midway(fb, paint) {
    const T = ensure(gl.canvas.width, gl.canvas.height), before = T.glow;
    frameFx = frames; snap(fb, before);
    let r, list, after; calls = [];
    try {
      try { r = paint(); } finally { list = calls; calls = null; }
      after = [gl.isEnabled(gl.BLEND), gl.isEnabled(gl.DEPTH_TEST), glState.program, [...glState.viewport], [...glState.blend], glState.depthMask];
      snap(fb, T.after); gl.bindFramebuffer(gl.FRAMEBUFFER, before.fb); gl.viewport(0, 0, before.w, before.h);
      replay(list, (f, i, a) => { if (i < 2 && glState.fb === before.fb && !(gl.isEnabled(gl.BLEND) && glState.blend[1] === gl.ONE)) f.apply(gl, a); }); // 疊加的（光）不畫；特效自己畫到別的畫布（離屏）的不動；一次送一批的（瀑布水珠）一直都算光，照舊不補
    } finally { settle(); }
    const buffer = glState.buffer; // 該放的都放完才看
    gl.bindFramebuffer(gl.FRAMEBUFFER, T.emit.fb); gl.clear(gl.COLOR_BUFFER_BIT); gl.viewport(0, 0, T.emit.w, T.emit.h); gl.disable(gl.DEPTH_TEST); gl.disable(gl.BLEND);
    gl.useProgram(emitP); gl.activeTexture(gl.TEXTURE0); gl.bindTexture(gl.TEXTURE_2D, before.tex); gl.uniform1i(emitP.uniform.uBefore, 0);
    gl.activeTexture(gl.TEXTURE1); gl.bindTexture(gl.TEXTURE_2D, T.after.tex); gl.uniform1i(emitP.uniform.uAfter, 1); draw(emitP);
    gl.bindTexture(gl.TEXTURE_2D, null); gl.activeTexture(gl.TEXTURE0); gl.bindTexture(gl.TEXTURE_2D, null);
    // 還原 Legacy 的狀態（特效畫完時的樣子）
    gl.bindFramebuffer(gl.FRAMEBUFFER, fb); gl.viewport(...after[3]); gl.blendFuncSeparate(...after[4]); gl.depthMask(after[5]);
    if (after[0]) gl.enable(gl.BLEND); else gl.disable(gl.BLEND); if (after[1]) gl.enable(gl.DEPTH_TEST); else gl.disable(gl.DEPTH_TEST);
    gl.useProgram(after[2]); gl.bindBuffer(gl.ARRAY_BUFFER, buffer);
    return r;
  }

  // ---- 新的：場景畫完才算
  // 小圖第①塊的深度＝場景的深度縮成 1/4。兩邊格式要一樣才搬得過去（16 或 24 位元，odin-rbl-post-lazy.mjs depthFormat）
  function depthTo(t, fb, w) {
    const format = PostProcess.depthFormat?.(fb) ?? gl.DEPTH_COMPONENT16;
    if (t.format !== format) {
      t.format = format; t.depth ??= gl.createRenderbuffer(); gl.bindRenderbuffer(gl.RENDERBUFFER, t.depth); gl.renderbufferStorage(gl.RENDERBUFFER, format, t.w, t.h); gl.bindRenderbuffer(gl.RENDERBUFFER, null);
      gl.bindFramebuffer(gl.FRAMEBUFFER, t.fb); gl.framebufferRenderbuffer(gl.FRAMEBUFFER, gl.DEPTH_ATTACHMENT, gl.RENDERBUFFER, t.depth);
    }
    gl.bindFramebuffer(gl.READ_FRAMEBUFFER, fb); gl.bindFramebuffer(gl.DRAW_FRAMEBUFFER, t.fb); gl.clearBufferfv(gl.COLOR, 0, DARK); // 先清再搬：小圖舊的不必讀回來。第三塊從 1 開始（原來的場景全在）
    gl.enable(gl.SCISSOR_TEST); gl.scissor(2 * w, 0, w, t.h); gl.clearBufferfv(gl.COLOR, 0, FULL); gl.disable(gl.SCISSOR_TEST);
    gl.blitFramebuffer(0, 0, gl.canvas.width, gl.canvas.height, 0, 0, w, t.h, gl.DEPTH_BUFFER_BIT, gl.NEAREST); // 接著就在這張上重畫，中間不換走：手機的分塊顯示卡會先存出去、再讀回來。場景的深度不用管，下一格一開始就清
  }
  // 同一筆畫進並排的三塊，只換畫在哪一塊、怎麼混色（特效的程式只跑一次）：
  //   ①場景：rgb＝特效自己加了多少，a＝原來的場景透過來多少（場景沒有透明度，DST_ALPHA 就是 1）
  //   ②③舊的「之前」那張快照（發光的、一次送一批的瀑布水珠不畫進去；它沒有深度，被擋住的也照畫）：②rgb＝畫上去的顏色、a＝它的透明度　③rgb＝原來的場景剩多少、a 同②
  // 指令是主程式的錢：特效要的混色只記著（s、d、sa、da），畫的時候沒變就不送；上一筆停在第③塊就倒著畫，少換一次位置和混色
  function redraw({ fb, calls: list, test, mask }, t) {
    const w = t.w / 3, solid = f => (f === gl.DST_ALPHA ? gl.ONE : f === gl.ONE_MINUS_DST_ALPHA ? gl.ZERO : f), { blendFunc, blendFuncSeparate } = gl;
    depthTo(t, fb, w); gl.bindFramebuffer(gl.FRAMEBUFFER, t.fb);
    gl.enable(gl.BLEND); gl.enable(gl.POLYGON_OFFSET_FILL); gl.polygonOffset(-1, -4); // 小圖一點＝原圖 4×4：貼著地面的光環、魔法陣，深度取樣差一點就會被地面吃掉，往眼前讓一點
    let [s, d, sa, da] = glState.blend; gl.blendFunc = (a, b) => { s = sa = a; d = da = b; }; gl.blendFuncSeparate = (a, b, c, e) => { s = a; d = b; sa = c; da = e; };
    const put = (f, args, at, a, b, c, e) => {
      const v = glState.viewport, m = glState.blend; if (v[0] !== at * w || v[1] !== 0 || v[2] !== w || v[3] !== t.h) gl.viewport(at * w, 0, w, t.h);
      if (m[0] !== a || m[1] !== b || m[2] !== c || m[3] !== e) blendFuncSeparate(a, b, c, e); f.apply(gl, args);
    };
    const paint = (f, i, args) => {
      if (glState.fb !== t.fb) return; // 特效自己畫到別的畫布（離屏）的不動
      const mixed = gl.isEnabled(gl.BLEND), S = mixed ? s : gl.ONE, D = mixed ? d : gl.ZERO, SA = mixed ? sa : gl.ONE, DA = mixed ? da : gl.ZERO, under = i < 2 && D !== gl.ONE, back = under && glState.viewport[0] === 2 * w, deep = under && gl.isEnabled(gl.DEPTH_TEST);
      if (!mixed) gl.enable(gl.BLEND); if (!back) put(f, args, 0, solid(S), solid(D), gl.ZERO, solid(D));
      if (under) { if (deep) gl.disable(gl.DEPTH_TEST); if (back) put(f, args, 2, gl.ZERO, D, SA, DA); put(f, args, 1, S, D, SA, DA); if (!back) put(f, args, 2, gl.ZERO, D, SA, DA); if (deep) gl.enable(gl.DEPTH_TEST); }
      if (back) put(f, args, 0, solid(S), solid(D), gl.ZERO, solid(D)); if (!mixed) gl.disable(gl.BLEND);
    };
    try { replay(list, paint, again => (SpriteRenderer?.runWithDepth ? SpriteRenderer.runWithDepth(test, mask, SpriteRenderer.disableDepthCorrection, again) : again())); } finally { // 深度開關照原來那一刻：原廠自己記著現在是開是關（SpriteRenderer.js:493 setDepth），要經過它改
      Object.assign(gl, { blendFunc, blendFuncSeparate });
      gl.polygonOffset(0, 0); gl.disable(gl.POLYGON_OFFSET_FILL); if (glState.fb === t.fb) gl.invalidateFramebuffer(gl.FRAMEBUFFER, [gl.DEPTH_ATTACHMENT]); // 小圖的深度下次重搬，不必存
    }
  }
  function finish(input) { // 場景剛畫完：這一格更新光場。input：畫完的場景
    const T = ensure(gl.canvas.width, gl.canvas.height); frameFx = frames;
    try { redraw(shot, T.light); } finally { settle(); }
    gl.bindFramebuffer(gl.FRAMEBUFFER, T.emit.fb); gl.clear(gl.COLOR_BUFFER_BIT); gl.viewport(0, 0, T.emit.w, T.emit.h); gl.disable(gl.DEPTH_TEST); gl.disable(gl.BLEND);
    gl.useProgram(lateP); gl.activeTexture(gl.TEXTURE1); gl.bindTexture(gl.TEXTURE_2D, input); gl.uniform1i(lateP.uniform.uScene, 1); gl.activeTexture(gl.TEXTURE0); gl.bindTexture(gl.TEXTURE_2D, T.light.tex); gl.uniform1i(lateP.uniform.uLight, 0); draw(lateP);
  }
  const Module = {
    program: () => hardP,
    isActive: () => {
      if (shot) settle(); if (mode.late !== now) { now = mode.late; free(); half = true; } // 換算法：這一格就重算，不會閃一格沒有光
      frames++; const want = Boolean(active()); half = on && !half; if (!half) lit = glowing(); on = want && amount() > 0 && lit; if (!want) free(); return on; // 沒有特效了才放掉暫存；平衡器收到 0 的留著，回來那一格不重配
    },
    init(g) {
      quad = g.createBuffer(); g.bindBuffer(g.ARRAY_BUFFER, quad); g.bufferData(g.ARRAY_BUFFER, new Float32Array([-1, -1, 1, -1, -1, 1, -1, 1, 1, -1, 1, 1]), g.STATIC_DRAW);
    },
    clean(g) { settle(); free(); g.deleteBuffer(quad); quad = null; }, // init 每次登記都建新的（換圖重新登記）
    render(g, input, out) {
      const blend = g.isEnabled(g.BLEND), depth = g.isEnabled(g.DEPTH_TEST), func = shot && [...glState.blend], mask = glState.depthMask; if (shot) finish(input); // Legacy 只在 init 開一次，下一幀還要用（不還原＝水面蓋過地面）
      const T = targets;
      if (T && frameFx === frames) { // 寬光場 1/16、窄泛光 1/4，各一次水平＋垂直模糊（只在光場有更新的那幀）
        g.disable(g.BLEND); g.disable(g.DEPTH_TEST); g.useProgram(blurP); g.activeTexture(g.TEXTURE0); g.uniform1i(blurP.uniform.uTex, 0);
        for (const [src, dst, dx, dy, r] of [[T.emit, T.w1, 1, 0, 1.5], [T.w1, T.wide, 0, 1, 1.5], [T.emit, T.q2, 1, 0, 1.6], [T.q2, T.glow, 0, 1, 1.6]]) {
          g.bindFramebuffer(g.FRAMEBUFFER, dst.fb); g.clear(g.COLOR_BUFFER_BIT); g.viewport(0, 0, dst.w, dst.h); g.bindTexture(g.TEXTURE_2D, src.tex); // 小圖每次都整張蓋掉，畫之前先清（FPS-4 e）：手機的分塊顯示卡沒清就要先把舊的整張讀回來
          g.uniform2f(blurP.uniform.uStep, dx * r / src.w, dy * r / src.h); draw(blurP);
        }
      }
      PostProcess.beforeRenderPass(g, out);
      const mild = soft?.on() === true, spillP = mild ? softP : hardP, G = mild ? soft.gain : gain; g.useProgram(spillP);
      g.activeTexture(g.TEXTURE0); g.bindTexture(g.TEXTURE_2D, input); g.uniform1i(spillP.uniform.uScene, 0);
      g.activeTexture(g.TEXTURE1); g.bindTexture(g.TEXTURE_2D, T ? T.wide.tex : input); g.uniform1i(spillP.uniform.uWide, 1);
      g.activeTexture(g.TEXTURE2); g.bindTexture(g.TEXTURE_2D, T ? T.glow.tex : input); g.uniform1i(spillP.uniform.uGlow, 2);
      g.uniform2f(spillP.uniform.uGain, T ? G.spill * amount() : 0, T ? G.glow * amount() : 0);
      draw(spillP);
      g.activeTexture(g.TEXTURE2); g.bindTexture(g.TEXTURE_2D, null); g.activeTexture(g.TEXTURE1); g.bindTexture(g.TEXTURE_2D, null); g.activeTexture(g.TEXTURE0);
      PostProcess.afterRenderPass(g);
      if (func) { g.blendFuncSeparate(...func); g.depthMask(mask); } if (blend) g.enable(g.BLEND); if (depth) g.enable(g.DEPTH_TEST);
    },
  };
  // Legacy 換圖時 PostProcess.clean 清空模組清單（PostProcess.js:195-198），載完再登記自己的（MapRenderer.js:627 registerPostProcessModules）；
  // 我們在下一幀（地圖已載完）補登記，排在 Legacy 的最後一個之後（odin-dof 同位置）
  let registered = false;
  const clean = PostProcess.clean;
  PostProcess.clean = function () { registered = false; return clean.apply(this, arguments); }; // oxlint-disable-line prefer-rest-params -- forwards Legacy's call as is; kept so the minified bundle stays byte-identical
  return {
    mode, // { late }：執行中改它就換算法（免登入測試頁 ?ab=light 交替比）
    register() { if (!registered) { registered = true; PostProcess.register(Module, gl); } },
    layered: () => Boolean(active()), // 這一格該有這層（不管平衡器有沒有暫時收掉）
    diagnostics: () => ({ active: on, late: now, targets: Boolean(targets), registered, fresh: frameFx === frames }),
  };
}
