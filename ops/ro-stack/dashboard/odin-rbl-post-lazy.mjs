// G8L-211 mem-budget C（12/17 使用者：壓記憶體）：Legacy 的後製每幀先確保兩張全螢幕緩衝（Renderer/Effects/PostProcess.js:121-129 validateBuffers →
// createFbo → createFramebuffer：RGB 貼圖＋DEPTH16，手機全螢幕各約 18 MB），沒有效果在跑也建（:44-52 那時直接畫到畫面）；一個效果時每幀雖然交換讀寫
// （:65 swapBuffers，場景輪流畫進兩張），同一幀只用到一張。兩張緩衝是 PostProcess 模組內的變數，這裡不改 vendor：validateBuffers／recreateFbo 經
// createFbo 拿到的是「代理」緩衝，讀 framebuffer／texture 時才向池子借真的；每幀開頭（prepare）全部還回池子，所以同一幀要幾張就只有幾張
// （0 個效果 0 張、1 個 1 張、2 個以上 2 張）。後製緩衝不跨幀讀（每幀場景重畫），池子裡的真緩衝由 PostProcess.createFramebuffer（整條外包鏈，
// 含 odin-dof 的深度貼圖）建；連續 IDLE_FRAMES 幀沒借出就照 Legacy 自己的刪法（:141-152 同三行）放掉。clean／restartModules 刪除時不為了刪而建。
// phone-std 8c：手機的畫布沒有深度（odin-rbl-context.mjs contextOptions）。沒有效果在跑的幀 Legacy 直接畫到畫布（:53-55），那裡沒有深度可比；改成照樣畫進池子的第一張，
// 畫完整張搬上畫布。深度位元照原本：有效果的幀 16（PostProcess.js:295）、沒有效果的幀 24（原本是畫布的深度）。
// FPS-4 b（12/23）：只往上換。技能光跟著特效開開關關，16、24 來回換每次都要重配整張深度（7～15 MB），那一下會卡；換成 24 之後就留著（遮擋只會更準），換圖時池子整個放掉再從 16 開始。
// 同一幀在主畫面之前多跑的子畫面（odin-hunt-stage.mjs second）也借這一張：scene()。
// 原廠對照：roBrowser PostProcess 一律雙緩衝；原版客戶端沒有這層後製。
export const IDLE_FRAMES = 600;
// keep()：畫質平衡器（odin-balance.mjs）正在收東西。它把最後一層後製收掉時，那些幀就成了「沒有效果的幀」，照上面的規則會把整張深度從 16 重配成 24 位元、回來再換回去（各 7～15 MB，那一下會卡）：
// 收的期間深度留著原來那張。
export function installLazyPost({ PostProcess, keep = () => false }) {
  const state = { made: 0, released: 0, live: 0 };
  if (typeof PostProcess?.createFbo !== 'function') return state;
  let pool = [], proxies = new Set(), size = null, ours = 0, tearing = 0, frame = 0, plain = null, deep = false;
  const bare = new WeakMap(), flat = gl => { if (!bare.has(gl)) bare.set(gl, gl.getContextAttributes?.()?.depth === false); return bare.get(gl); }, thinGl = new WeakMap(), phone = gl => { if (!thinGl.has(gl)) thinGl.set(gl, flat(gl) || gl.getContextAttributes?.()?.preserveDrawingBuffer === false); return thinGl.get(gl); }; // flat：畫布沒有深度；phone：手機那組設定（odin-rbl-context.mjs contextOptions）：畫布沒有深度，或（乾玻璃直接疊）有深度但不留拷貝
  state.used = () => pool.find(r => r.taken)?.real.texture ?? null; // 這一幀借出過的那張（電腦沒有效果在跑＝null；手機沒有效果的幀也先畫在這裡，見下面 plain）：後製跑完內容就沒人要了，下一次 prepare 才會再借走（諸神黃昏斷界拿來放定格畫面，不另建全畫面緩衝）
  const drop = (gl, real) => { // PostProcess.js:141-152
    if (gl.isTexture(real.texture)) gl.deleteTexture(real.texture);
    if (real.rbo && gl.isRenderbuffer(real.rbo)) gl.deleteRenderbuffer(real.rbo);
    if (gl.isFramebuffer(real.framebuffer)) gl.deleteFramebuffer(real.framebuffer);
  };
  const free = (gl, keep) => { pool = pool.filter(r => { if (keep(r)) return true; drop(gl, r.real); state.released++; state.live--; return false; }); };
  // 場景只畫進池子的第一張；其餘只當後製的目標，不要深度。景深開關會換掉深度緩衝（odin-dof.mjs settle，換回來的是 16 位元），所以每次借都看一眼。
  const fit = (gl, r, p) => {
    const { real } = r;
    if (!real.rbo || !phone(gl)) return;
    if (r === pool[0]) {
      if (!deep || r.deep === real.rbo || keep()) return;
      gl.bindRenderbuffer(gl.RENDERBUFFER, r.deep = real.rbo); gl.renderbufferStorage(gl.RENDERBUFFER, gl.DEPTH_COMPONENT24, p.width, p.height); gl.bindRenderbuffer(gl.RENDERBUFFER, null);
      return;
    }
    gl.bindFramebuffer(gl.FRAMEBUFFER, real.framebuffer); gl.framebufferRenderbuffer(gl.FRAMEBUFFER, gl.DEPTH_ATTACHMENT, gl.RENDERBUFFER, null); // 借的人接著就綁自己要的緩衝
    gl.deleteRenderbuffer(real.rbo); real.rbo = null;
  };
  const giveBack = () => { for (const p of proxies) p.slot = null; for (const r of pool) r.taken = false; }; // 後製緩衝不跨幀讀：新的一幀開始，借出的全部還回來
  const borrow = (gl, p) => {
    if (p.slot) return p.slot.real;
    let r = pool.find(x => !x.taken); // 一律先借前面的：一個效果時兩個代理輪流借，也只用到第一張，第二張才會閒置放掉
    if (!r) {
      const real = PostProcess.createFramebuffer(gl, p.width, p.height, null, pool.length > 0); // 第二張起只當後製的目標：景深（odin-dof.mjs）別掛深度貼圖
      if (!real) return null;
      pool.push(r = { real, taken: false, used: frame }); state.made++; state.live++;
    }
    r.taken = true; r.used = frame; p.slot = r; fit(gl, r, p);
    return r.real;
  };
  const proxy = (gl, width, height) => {
    const p = { width, height, slot: null };
    const field = key => { if (tearing) return p.slot?.real[key] ?? null; const real = borrow(gl, p); return real ? real[key] : null; };
    Object.defineProperties(p, {
      framebuffer: { get: () => field('framebuffer'), enumerable: true },
      texture: { get: () => field('texture'), enumerable: true },
      rbo: { get: () => p.slot?.real.rbo ?? null, enumerable: true },
    });
    proxies.add(p);
    return p;
  };
  const wrap = (name, fn) => { const f = PostProcess[name]; if (typeof f === 'function') PostProcess[name] = function (...args) { return fn.call(this, f, args); }; };
  // 這兩處進去後的頭兩次 createFbo 就是那兩張乒乓緩衝（PostProcess.js:126-127、:180-181）；之後模組自己的（Bloom.js:140 recreateFbo）照舊
  for (const name of ['validateBuffers', 'recreateFbo']) wrap(name, function (f, args) { const was = ours; ours = 2; try { return f.apply(this, args); } finally { ours = was; } });
  // 換 WebGL 環境（odin-rbl-context.mjs renew → 同尺寸 recreateFbo）：池裡是舊環境建的，新環境認不得（isFramebuffer 為 false）。丟掉、不對新環境刪舊物件；
  // 代理不必換（同尺寸時 createFbo 回傳原代理，下一次借就在新環境建）。測試 test-g211-post-lazy C2。Legacy 自己同尺寸也回傳舊緩衝（PostProcess.js:243-246），裝了這裡一起補上。
  wrap('recreateFbo', function (f, args) {
    const gl = args[0];
    if (gl) pool = pool.filter(r => { if (gl.isFramebuffer(r.real.framebuffer)) return true; state.live--; return false; }); // 借出狀態每幀 prepare 時清
    return f.apply(this, args);
  });
  // Legacy 自己刪（PostProcess.js:141-167、:200-224）：它讀到的是這幀借出的那幾張並刪掉；沒借出的照 Legacy 刪法放掉
  for (const name of ['clean', 'restartModules']) wrap(name, function (f, args) {
    tearing++;
    try { return f.apply(this, args); } finally {
      tearing--;
      pool = pool.filter(r => { if (r.taken) { state.live--; return false; } return true; });
      if (args[0]) free(args[0], () => false);
      proxies = new Set(); size = null;
    }
  });
  wrap('createFbo', function (f, [gl, width, height, fbo, factor = 1.0]) {
    if (!ours) return f.call(this, gl, width, height, fbo, factor);
    ours--;
    const w = Math.floor(width * factor), h = Math.floor(height * factor);
    if (fbo && fbo.width === w && fbo.height === h) return fbo;
    if (fbo) proxies.delete(fbo);
    if (size && (size[0] !== w || size[1] !== h)) { giveBack(); free(gl, () => false); } // 改尺寸：舊尺寸的全放掉
    size = [w, h];
    return proxy(gl, w, h);
  });
  wrap('prepare', function (f, args) {
    frame++; giveBack();
    if (args[0] && pool.some(r => frame - r.used > IDLE_FRAMES)) free(args[0], r => frame - r.used <= IDLE_FRAMES);
    const out = f.apply(this, args);
    plain = null;
    if (args[0] && flat(args[0])) {
      deep = !pool.some(r => r.taken); // 沒有效果：Legacy 剛綁了畫布。scene() 在 prepare 之前借，用的是上一幀的值
      if (deep) { plain = proxies.values().next().value ?? null; if (plain) PostProcess.beforeRenderPass(args[0], plain); }
    }
    return out;
  });
  wrap('render', function (f, args) {
    const gl = args[0], first = pool[0];
    if (gl && phone(gl) && first?.taken && !PostProcess.depthReaders?.some(f => f())) { gl.bindFramebuffer(gl.FRAMEBUFFER, first.real.framebuffer); gl.invalidateFramebuffer(gl.FRAMEBUFFER, [gl.DEPTH_ATTACHMENT]); } // 場景畫完：深度不必寫回記憶體（畫布自己的深度本來就這樣）。這一格有人要讀才留（FPS-4 e、FPS-10）：景深（odin-dof.mjs，沉浸時深度是貼圖）、技能光（odin-gfx-light.mjs）
    const out = f.apply(this, args), real = plain?.slot?.real;
    plain = null;
    if (gl && phone(gl) && !flat(gl)) { gl.bindFramebuffer(gl.FRAMEBUFFER, null); gl.invalidateFramebuffer(gl.FRAMEBUFFER, [gl.DEPTH]); } // 手機的畫布自帶深度時（乾玻璃直接疊上去）：之後畫的都不看深度，不必存
    if (real) {
      gl.bindFramebuffer(gl.READ_FRAMEBUFFER, real.framebuffer); gl.bindFramebuffer(gl.DRAW_FRAMEBUFFER, null);
      gl.blitFramebuffer(0, 0, real.width, real.height, 0, 0, gl.drawingBufferWidth, gl.drawingBufferHeight, gl.COLOR_BUFFER_BIT, gl.NEAREST); // 同尺寸：逐像素照搬
      gl.bindFramebuffer(gl.FRAMEBUFFER, null);
    }
    return out;
  });
  PostProcess.depthFormat = fb => { const r = pool.find(x => x.real.framebuffer === fb); return r && (!r.real.rbo || r.deep === r.real.rbo) ? 0x81A6 : 0x81A5; }; // 場景那張的深度格式：DEPTH_COMPONENT16（原廠）或 24（fit 換過的、景深的貼圖）
  state.scene = gl => { // 主畫面之前：上一幀借的先還，拿到的才是第一張（有深度的那張）
    const p = gl && flat(gl) ? proxies.values().next().value : null;
    if (!p) return null;
    giveBack();
    return borrow(gl, p)?.framebuffer ?? null;
  };
  return state;
}
