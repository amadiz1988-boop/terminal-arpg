// G8L-211 奧丁之擊：大招就緒提示（使用者 12/22 R28-A）。四邊會呼吸的星雲霧、奧丁之眼按鈕外圈的金環、示範劃法的一道光。不寫字、沒有裂痕。
// 霧要蓋過按鈕與小地圖，那些是網頁元件、在 WebGL 畫布上面，所以霧也是網頁疊層：開兩張 144×312 的小圖（蓄到七成時分段畫好，各 180 KB），之後只動 transform 和 opacity，
//   由瀏覽器的合成器自己跑＝主執行緒每幀 0 成本、不佔後製緩衝。疊層一律 pointer-events: none，底下的按鈕照樣按得到。
const clamp = (x, a = 0, b = 1) => Math.min(b, Math.max(a, x)), mix = (a, b, t) => a + (b - a) * t, smooth = x => { const t = clamp(x); return t * t * (3 - 2 * t); };
export const READY = Object.freeze({ from: 0.7, breathMs: 3200, dimMs: 10000, hintMs: 2700, short: 144, z: 42 }); // 幾成開始滲霧；一次呼吸；放多久不用就變淡；多久示範一次；霧圖短邊幾 px；疊在哪一層（全螢幕的眼 39～41 之上、視窗之下）

// 平滑雜訊（四層大小不同的格子內插疊起來）：回傳 (x, y 佔短邊的比例) → 0～1
export function mistNoise(rnd) {
  const layers = [[6, 1], [13, 0.55], [27, 0.3], [60, 0.16]].map(([n, k]) => { const w = n + 3, h = Math.ceil(n * 2.4) + 3; return { n, k, w, h, g: Float32Array.from({ length: w * h }, () => rnd()) }; });
  return (x, y) => { let v = 0; for (const { n, k, w, h, g } of layers) { const X = clamp(x * n, 0, w - 1.001), Y = clamp(y * n, 0, h - 1.001), i = Math.floor(X), j = Math.floor(Y), a = smooth(X - i), b = smooth(Y - j), p = j * w + i; v += k * mix(mix(g[p], g[p + 1], a), mix(g[p + w], g[p + w + 1], a), b); } return v / 2.01; };
}
// 離畫面邊 (dx, dy) px 的地方，霧有多濃：level 0～1.2 越大漫得越裡面；n 雜訊讓邊緣像一絲一絲
export function mistAt(dx, dy, n, level) { const s = 19, edge = Math.max(0, -s * Math.log(Math.exp(-dx / s) + Math.exp(-dy / s))), w = (26 + 92 * level) * 0.55 * (0.12 + 1.85 * (0.5 + 1.7 * (n - 0.5))); return smooth(1 - edge / Math.max(w, 1)); }
// 示範的一刀：每次換位置、換方向，不出畫面 → { x, y, angle, length }
export function hintStroke(rnd, W, H) { const m = Math.min(W, H), length = m * (0.52 + 0.2 * rnd()), angle = rnd() * Math.PI * 2, hx = Math.abs(Math.cos(angle)) * length / 2 + 40, hy = Math.abs(Math.sin(angle)) * length / 2 + 60; return { x: mix(Math.min(hx, W / 2), Math.max(W - hx, W / 2), rnd()), y: mix(Math.min(hy, H / 2), Math.max(H - hy, H / 2), rnd()), angle, length }; }

export function createReady({ doc, box, mount, eye, rnd = Math.random, reduced = () => false }) {
  const view = doc.defaultView; let root = null, fog = [], ring = null, level = 0, hidden = false, used = false, dim = null, hint = null, ticket = 0, off = null;
  const later = (fn, ms) => view.setTimeout(fn, ms); // 分段畫霧、示範、變淡、收掉：全部是畫面用的，不碰連線
  const make = (css, parent) => { const e = doc.createElement('div'); e.style.cssText = `position:absolute;pointer-events:none;${css}`; parent.append(e); return e; }, loop = (e, frames, duration, easing = 'ease-in-out') => e.animate?.(frames, { duration, iterations: Infinity, easing, direction: 'alternate' });
  function build() {
    if (root) return; const b = box(); root = doc.createElement('div'); root.className = 'odin-strike-ready'; root.setAttribute('aria-hidden', 'true'); root.style.cssText = `position:fixed;left:${b.left}px;top:${b.top}px;width:${b.w}px;height:${b.h}px;overflow:hidden;pointer-events:none;z-index:${READY.z};transition:opacity .5s`; (mount?.() ?? doc.body).append(root);
  }
  // 星雲圖 → 兩張霧（平常、吐氣時漫得更裡面）。分段畫，一段不超過幾毫秒。只取圖中央的方形：不會露出星雲圖的圓邊與黑角
  function mist(image) {
    build(); const mine = ++ticket, b = box(), wide = b.w > b.h, w = wide ? Math.round(READY.short * b.w / b.h) : READY.short, h = wide ? READY.short : Math.round(READY.short * b.h / b.w), src = Object.assign(doc.createElement('canvas'), { width: w, height: h }), sg = src.getContext('2d', { willReadFrequently: true }), side = Math.min(image.width, image.height) * 0.62, k = Math.min(w, h) / Math.max(w, h), sw = wide ? side : side * k, sh = wide ? side * k : side;
    sg.drawImage(image, (image.width - sw) / 2, (image.height - sh) / 2, sw, sh, 0, 0, w, h); const sky = sg.getImageData(0, 0, w, h).data, noise = [mistNoise(rnd), mistNoise(rnd)], css = Math.min(b.w, b.h) / 430, made = [0.62, 1.32].map(() => { const c = Object.assign(doc.createElement('canvas'), { width: w, height: h }); return { c, g: c.getContext('2d'), d: null }; }); made.forEach(m => { m.d = m.g.createImageData(w, h); });
    let y = 0; const rows = () => {
      if (mine !== ticket || !root) return; const end = Math.min(h, y + 26), u = 1 / Math.min(w, h);
      for (; y < end; y++) for (let x = 0; x < w; x++) {
        const i = (y * w + x) * 4, n = 0.62 * noise[0](x * u, y * u) + 0.38 * noise[1]((w - x) * u, (h - y) * u), dx = Math.min(x, w - 1 - x) / w * b.w / css, dy = Math.min(y, h - 1 - y) / h * b.h / css, m = Math.max(sky[i], sky[i + 1], sky[i + 2]) / 255, mean = (sky[i] + sky[i + 1] + sky[i + 2]) / 765, v = 0.45 + 0.9 * n;
        made.forEach((o, j) => { const a = mistAt(dx, dy, n, j ? 1.32 : 0.62); if (a <= 0.004) return; const glow = j ? 1.18 : 0.88; for (let c = 0; c < 3; c++) o.d.data[i + c] = 255 * clamp((m ** 0.85 * [0.86, 0.60, 1.25][c] * 0.85 + (sky[i + c] / 255 - mean) * 0.4 + [0.07, 0.04, 0.16][c] + [0.20, 0.13, 0.38][c] * v) * glow); o.d.data[i + 3] = 255 * a * 0.94; });
      }
      if (y < h) { later(rows, 0); return; }
      const old = fog; fog = made.map((o, j) => { o.g.putImageData(o.d, 0, 0); o.c.style.cssText = 'position:absolute;left:-10px;top:-10px;width:calc(100% + 20px);height:calc(100% + 20px);pointer-events:none;opacity:0;will-change:transform,opacity'; const wrap = make('inset:0;transition:opacity .7s,transform .9s', root); wrap.append(o.c); root.prepend(wrap); return { wrap, c: o.c, j }; }); old.forEach(f => f.wrap.remove());
      if (!reduced()) { loop(fog[0].c, [{ transform: 'translate(-5px,6px) scale(1)' }, { transform: 'translate(5px,-6px) scale(1.012)' }], 6900); } fog[0].c.style.opacity = '1';
      const [, deep] = fog; if (reduced()) deep.c.style.opacity = '.35'; else deep.c.animate?.([{ opacity: 0, transform: 'scale(1.03)', easing: 'ease-in-out' }, { opacity: 1, transform: 'scale(1)', offset: 0.58, easing: 'ease-in-out' }, { opacity: 0, transform: 'scale(1.03)' }], { duration: READY.breathMs, iterations: Infinity }); // 吐氣往內漫並變亮，吸氣退回邊緣變暗
      paint();
    };
    rows();
  }
  function paint() { // 依神力與狀態調霧的濃淡
    if (!root) return; const v = clamp((level - READY.from) / (1 - READY.from)), full = level >= 1; root.style.opacity = hidden ? '0' : full && used === 'dim' ? '.42' : '1';
    for (const f of fog) { const on = f.j ? (full ? 1 : 0) : full ? 1 : 0.25 + 0.6 * v; f.wrap.style.opacity = String(on); f.wrap.style.transform = `scale(${full ? 1 : 1.05 - 0.035 * v})`; }
    const el = level > 0 ? eye?.() : null, r = el?.getBoundingClientRect?.(), b = box(); if (!r?.width) { ring?.remove(); ring = null; return; }
    const s = Math.max(r.width, r.height) + 8; ring ??= make('border-radius:50%;-webkit-mask:radial-gradient(closest-side,transparent calc(100% - 4px),#000 calc(100% - 3px));mask:radial-gradient(closest-side,transparent calc(100% - 4px),#000 calc(100% - 3px))', root); Object.assign(ring.style, { left: `${r.left - b.left + r.width / 2 - s / 2}px`, top: `${r.top - b.top + r.height / 2 - s / 2}px`, width: `${s}px`, height: `${s}px`, background: full ? 'rgb(222 208 255)' : `conic-gradient(rgb(255 205 87) ${level * 360}deg,rgb(255 205 87 / 22%) 0)` });
  }
  const quiet = () => { view.clearTimeout(dim); view.clearTimeout(hint); dim = hint = null; root?.querySelector('.odin-strike-hint')?.remove(); };
  function show() { // 一道光示範劃法：尖尾、頭亮，從一頭滑到另一頭
    hint = null; if (!root || hidden || level < 1 || used || reduced()) return; const b = box(), s = hintStroke(rnd, b.w, b.h), e = make(`left:${s.x}px;top:${s.y}px;width:0;height:0;transform:rotate(${s.angle}rad)`, root); e.className = 'odin-strike-hint';
    const comet = make(`left:${-s.length / 2}px;top:-4.5px;width:${s.length * 0.62}px;height:9px;clip-path:polygon(0 50%,78% 0,100% 50%,78% 100%);background:linear-gradient(90deg,transparent,rgb(236 230 255 / 90%) 80%,#fff)`, e), tip = make(`left:${-s.length / 2 - 17}px;top:-17px;width:30px;height:30px;border-radius:50%;border:2px solid rgb(255 255 255 / 75%);background:rgb(255 255 255 / 22%);box-shadow:0 0 18px 3px rgb(170 150 255 / 55%)`, e), way = { duration: 950, easing: 'cubic-bezier(.4,0,.3,1)', fill: 'both' };
    tip.animate?.([{ transform: 'translateX(0)', opacity: 0 }, { opacity: 1, offset: 0.12 }, { opacity: 1, offset: 0.86 }, { transform: `translateX(${s.length}px)`, opacity: 0 }], way); comet.animate?.([{ transform: `translateX(${-s.length * 0.1}px) scaleX(.05)`, transformOrigin: '0 50%', opacity: 0 }, { opacity: 1, offset: 0.2 }, { transform: `translateX(${s.length * 0.38}px) scaleX(1)`, transformOrigin: '0 50%', opacity: 1, offset: 0.9 }, { transform: `translateX(${s.length * 0.44}px) scaleX(1)`, transformOrigin: '0 50%', opacity: 0 }], way);
    later(() => e.remove(), 1000); hint = later(show, READY.hintMs);
  }
  return {
    mist, level(v) { const was = level; level = v; if (v > 0) build(); if (off && v > 0) { view.clearTimeout(off); off = null; } if (v >= 1 && was < 1) { used = false; quiet(); hint = later(show, 1300); dim = later(() => { if (used) return; quiet(); used = 'dim'; paint(); }, READY.dimMs); } if (v < 1) quiet(); paint(); },
    touch() { quiet(); used = true; paint(); }, // 手指碰了：不再示範、恢復濃度
    rest() { if (level >= 1) { used = false; dim = later(() => { used = 'dim'; paint(); }, READY.dimMs); } }, // 太短沒出招：神力還在，重新等
    hide(on) { hidden = on; if (on) quiet(); paint(); }, // 用服務、逛街時收起
    leave() { quiet(); level = 0; if (!root) return; root.style.opacity = '0'; view.clearTimeout(off); off = later(() => this.remove(), 260); }, // 出招：很快淡掉，收乾淨
    remove() { ticket++; quiet(); view.clearTimeout(off); off = null; for (const f of fog) f.c.width = f.c.height = 0; fog = []; root?.remove(); root = ring = null; },
    state: () => ({ level, hidden, used, fog: fog.length, shown: Boolean(root) }),
  };
}
