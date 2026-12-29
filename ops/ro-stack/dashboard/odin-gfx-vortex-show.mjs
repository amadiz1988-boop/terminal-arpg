// G8L-211 主角被捲走：漩渦裡面那一段。畫在自己的一張小畫布上，疊在奧丁之眼最上面：伺服器 2.4 秒就換到世界樹，舊地圖收掉、新地圖下載都在底下進行，演出不會斷。
// 順序：捲起來（外面照畫，odin-nature-body.mjs）→ 塵土蓋住鏡頭 → 裡面 9 秒 → 全黑＋一句話 → 世界樹畫好了才淡掉。點一下＝直接到黑畫面那一段（防呆：不會露出還沒載好的地圖）。
// 沒被捲走就什麼都不建；演完整張畫布與顯示卡資源一起還。
import { VORTEX, installVortex } from './odin-gfx-vortex.mjs';
export const SHOW = Object.freeze({ dpr: 1.5, least: 1400, fade: 700, give: 20000, stay: 3000 }); // 最多幾倍像素（整片都是糊的塵，不用畫滿）、那句話最少看多久、淡掉多久、世界樹一直沒好最多等多久、演多久人還在原地就算沒被送走
// 主角這一刻的全彩合成圖（原廠把各層先合成一張，odin-actor-shadow.mjs outline）從舞台的顯示卡讀出來；per：一格幾個圖上的像素。拿不到＝漩渦裡沒有主角，照演
export function heroPixels(gl, pic, per = 35) {
  const w = Math.round((pic?.w ?? 0) * per), h = Math.round((pic?.h ?? 0) * per); if (!pic?.tex || !(w > 0 && h > 0)) return null;
  const was = gl.getParameter(gl.READ_FRAMEBUFFER_BINDING), fb = gl.createFramebuffer(); let data = null;
  try {
    gl.bindFramebuffer(gl.READ_FRAMEBUFFER, fb); gl.framebufferTexture2D(gl.READ_FRAMEBUFFER, gl.COLOR_ATTACHMENT0, gl.TEXTURE_2D, pic.tex, 0);
    if (gl.checkFramebufferStatus(gl.READ_FRAMEBUFFER) === gl.FRAMEBUFFER_COMPLETE) { data = new Uint8Array(w * h * 4); gl.readPixels(0, 0, w, h, gl.RGBA, gl.UNSIGNED_BYTE, data); }
  } finally { gl.bindFramebuffer(gl.READ_FRAMEBUFFER, was); gl.deleteFramebuffer(fb); }
  return data && { data, w, h, wide: pic.w, high: pic.h };
}
// eye()：奧丁之眼的畫布（漩渦照它的位置大小疊在同一個元素裡）；text：醒來那句話；now、frame 給測試換；make 建漩渦
export function createVortexShow({ eye, text, doc = globalThis.document, now = () => performance.now(), frame = fn => requestAnimationFrame(fn), make = installVortex, calm = () => globalThis.matchMedia?.('(prefers-reduced-motion: reduce)').matches === true }) {
  let S = null;
  const texture = (gl, set) => { const t = gl.createTexture(); gl.bindTexture(gl.TEXTURE_2D, t); set(); for (const [k, v] of [[gl.TEXTURE_MIN_FILTER, gl.LINEAR], [gl.TEXTURE_MAG_FILTER, gl.NEAREST], [gl.TEXTURE_WRAP_S, gl.CLAMP_TO_EDGE], [gl.TEXTURE_WRAP_T, gl.CLAMP_TO_EDGE]]) gl.texParameteri(gl.TEXTURE_2D, k, v); gl.bindTexture(gl.TEXTURE_2D, null); return t; };
  function free() { if (!S) return; const { vortex, gl, box } = S; S = null; try { vortex?.dispose(); gl?.getExtension('WEBGL_lose_context')?.loseContext(); } finally { box.remove(); } }
  function place(s) { const c = eye(); if (!c?.parentNode) return; const at = c.style.width ? c.style : { left: `${c.offsetLeft}px`, top: `${c.offsetTop}px`, width: `${c.offsetWidth}px`, height: `${c.offsetHeight}px`, clipPath: '' }; for (const k of ['left', 'top', 'width', 'height', 'clipPath']) if (s.box.style[k] !== at[k]) s.box.style[k] = at[k]; } // 換圖那一瞬間畫布不在頁面上：沿用上一次的
  function dark(s) { if (s.end === null) { s.end = now(); s.canvas.style.visibility = 'hidden'; s.box.style.background = '#000'; s.line.style.opacity = '1'; } }
  function tick() {
    const s = S; if (!s) return; if (!s.box.isConnected) { free(); return; } place(s); const at = now(), t = (at - s.at - s.lift) / 1000; // 0＝到裡面
    try {
      if (s.end === null) {
        if (t * 1000 > SHOW.stay && !s.left()) { free(); return; } // 伺服器沒把人送走：收掉，人照樣在原地
        if (t < -VORTEX.wipe) s.vortex?.warm(); // 還在外面：每格準備一件
        else if (!s.vortex || t >= VORTEX.total || (calm() && t >= 0)) dark(s);
        else {
          const { gl, canvas } = s, k = Math.min(SHOW.dpr, globalThis.devicePixelRatio || 1), w = Math.max(8, Math.round(s.box.clientWidth * k)), h = Math.max(8, Math.round(s.box.clientHeight * k)); if (canvas.width !== w || canvas.height !== h) { canvas.width = w; canvas.height = h; }
          if (t >= 0) s.box.style.pointerEvents = 'auto'; gl.bindFramebuffer(gl.FRAMEBUFFER, null); gl.clearColor(0, 0, 0, 0); gl.colorMask(true, true, true, true); gl.clear(gl.COLOR_BUFFER_BIT); s.draws = s.vortex.frame({ t, width: w, height: h, over: true, level: s.level(), performanceMode: s.saving(), hero: s.hero, mobs: s.mobs }); if (t >= 0 && !s.draws) dark(s); // 畫不出來：直接黑畫面
        }
      }
    } catch (error) { globalThis.console?.warn?.('Odin vortex', error); dark(s); }
    if (s.end !== null) { const q = at - s.end; s.box.style.pointerEvents = 'auto'; if (s.out === null && q >= SHOW.least && (s.here || q >= SHOW.give)) { s.out = at; s.box.style.transition = `opacity ${SHOW.fade}ms`; s.box.style.opacity = '0'; s.box.style.pointerEvents = 'none'; } if (s.out !== null && at - s.out >= SHOW.fade) { free(); return; } }
    frame(tick);
  }
  return {
    // lift：幾毫秒後進到裡面；hero＝heroPixels()；mobs { image, list }（這張圖的怪物，沒有就不畫）；left()：已經不在原來那張圖了嗎
    start({ lift, hero = null, mobs = null, left, level = () => 1, saving = () => false }) {
      if (S) return; const parent = eye()?.parentNode; if (!parent) return; const box = doc.createElement('div'), canvas = doc.createElement('canvas'), line = doc.createElement('p');
      box.dataset.vortex = ''; box.setAttribute('role', 'button'); box.setAttribute('aria-label', '跳過'); box.style.cssText = 'position:absolute;z-index:2147483000;overflow:hidden;pointer-events:none;touch-action:none'; canvas.style.cssText = 'position:absolute;inset:0;width:100%;height:100%'; line.textContent = text; line.style.cssText = 'position:absolute;inset:auto 24px 46%;margin:0;text-align:center;color:#e8ecef;font-size:18px;line-height:1.6;opacity:0;transition:opacity 500ms;pointer-events:none';
      box.append(canvas, line); parent.append(box); const gl = canvas.getContext('webgl2', { alpha: true, antialias: false, premultipliedAlpha: true }), s = S = { box, canvas, line, gl, vortex: gl && make({ gl }), at: now(), lift, left, level, saving, hero: null, mobs: null, end: null, out: null, here: false, draws: 0 };
      if (gl && hero) s.hero = { tex: texture(gl, () => { gl.pixelStorei(gl.UNPACK_FLIP_Y_WEBGL, true); gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGBA8, hero.w, hero.h, 0, gl.RGBA, gl.UNSIGNED_BYTE, hero.data); gl.pixelStorei(gl.UNPACK_FLIP_Y_WEBGL, false); }), w: hero.wide, h: hero.high };
      if (gl && mobs?.image && mobs.list.length) s.mobs = { tex: texture(gl, () => { gl.pixelStorei(gl.UNPACK_PREMULTIPLY_ALPHA_WEBGL, true); gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGBA8, gl.RGBA, gl.UNSIGNED_BYTE, mobs.image); gl.pixelStorei(gl.UNPACK_PREMULTIPLY_ALPHA_WEBGL, false); }), list: mobs.list };
      box.addEventListener('pointerdown', event => { event.stopPropagation(); event.preventDefault(); if (S === s) dark(s); }); canvas.addEventListener('webglcontextlost', () => { if (S === s) { s.vortex = null; dark(s); } }); place(s); frame(tick);
    },
    landed() { if (S) S.here = true; }, // 醒來的地圖畫出第一格了
    stop: free, get playing() { return S !== null; }, diagnostics: () => (S ? { t: (now() - S.at - S.lift) / 1000, draws: S.draws, end: S.end !== null, here: S.here, ...S.vortex?.diagnostics() } : null),
  };
}
