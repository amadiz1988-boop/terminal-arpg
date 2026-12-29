// G8L-211 諸神黃昏斷界：蓄力時要備的東西，一格只做一件（只有邏輯，node 可測）。
// 「開始蓄滿」那一格以前全擠在一起：13 支著色器一起建、四十幾個檔同時去要、按鈕圖示整批轉檔、三張大圖整張上傳、24 個盧恩一口氣畫完，霧的畫布與著色器也在第一次要畫時才開。
// 現在神力七成就排進來，每幀拿一件；全部備好才會就緒。
// 借鏡：odin-sky.mjs upload（一幀傳一條）；Legacy 清記憶體也是分批（Core/MemoryManager.js:144 一次最多 5 件）。
export const STRIPS = 8; // 大圖切幾條上傳

export function createPrep() {
  let jobs = [];
  const run = job => { try { job(); } catch (error) { console.warn('[odin-strike] prepare', error); } };
  return {
    add(...list) { jobs.push(...list); },
    next(...list) { jobs.unshift(...list); }, // 接在這一件後面馬上做
    turn: () => new Promise(ok => { jobs.push(ok); }), // 輪到了才開始（下載、解碼後的加工）
    step() { if (!jobs.length) return false; run(jobs.shift()); return true; },
    finish() { while (jobs.length) run(jobs.shift()); }, // 等不及了（已經要出招）：剩下的一次做完
    left: () => jobs.length,
    clear() { jobs = []; },
  };
}
// 一張大圖 → { tex, jobs }：貼圖先開好，內容分 STRIPS 條傳（texSubImage2D＋UNPACK_SKIP_ROWS，解包參數對 ImageBitmap 也有效，同 odin-sky.mjs）。one：只取一個通道（字圖）
export function strips(gl, image, { one = false } = {}) {
  const { width: w, height: h } = image, rows = Math.ceil(h / STRIPS), tex = gl.createTexture(), jobs = [];
  const bind = t => { gl.activeTexture(gl.TEXTURE0); gl.bindTexture(gl.TEXTURE_2D, t); };
  bind(tex); gl.texStorage2D(gl.TEXTURE_2D, 1, one ? gl.R8 : gl.RGBA8, w, h);
  for (const [k, v] of [[gl.TEXTURE_MIN_FILTER, gl.LINEAR], [gl.TEXTURE_MAG_FILTER, gl.LINEAR], [gl.TEXTURE_WRAP_S, gl.CLAMP_TO_EDGE], [gl.TEXTURE_WRAP_T, gl.CLAMP_TO_EDGE]]) gl.texParameteri(gl.TEXTURE_2D, k, v);
  bind(null);
  for (let y = 0; y < h; y += rows) jobs.push(() => {
    bind(tex); gl.pixelStorei(gl.UNPACK_SKIP_ROWS, y);
    gl.texSubImage2D(gl.TEXTURE_2D, 0, 0, y, w, Math.min(rows, h - y), one ? gl.RED : gl.RGBA, gl.UNSIGNED_BYTE, image);
    gl.pixelStorei(gl.UNPACK_SKIP_ROWS, 0); bind(null);
  });
  return { tex, jobs };
}

// ---- 介面畫進貼圖 ----
// 把介面元件照它現在的樣子畫到一張小畫布（底色、圓角、邊框、畫布、圖示、文字、::before 文字）。畫不出來的部分略過：這一刻畫面同時變成負片，看不出差別。
// 圖示（svg）要先解碼：蓄力時 prepare 一次、結果快取。
export function hudPainter(doc) {
  const icons = new Map(), view = doc.defaultView, clear = c => !c || c === 'transparent' || /, 0\)$|\/ 0\)$/.test(c);
  const iconKey = (el, color) => `${color}|${el.outerHTML}`;
  function icon(el, color) {
    const key = iconKey(el, color); if (!icons.has(key)) { const c = el.cloneNode(true), r = el.getBoundingClientRect(); c.setAttribute('xmlns', 'http://www.w3.org/2000/svg'); c.setAttribute('width', Math.max(1, r.width) * 3); c.setAttribute('height', Math.max(1, r.height) * 3); c.removeAttribute('style'); c.style.color = color; // 不用 setAttribute('style')：正式機的 CSP（style-src 'self'）會擋
      for (const [i, n] of [...el.querySelectorAll('*')].entries()) if (view.getComputedStyle(n).display === 'none') c.querySelectorAll('*')[i]?.setAttribute('display', 'none');
      const img = new view.Image(); img.src = `data:image/svg+xml;charset=utf-8,${encodeURIComponent(new view.XMLSerializer().serializeToString(c))}`; icons.set(key, img); }
    return icons.get(key);
  }
  const walk = (el, fn) => { const cs = view.getComputedStyle(el); if (cs.display === 'none' || cs.visibility === 'hidden' || Number(cs.opacity) < 0.02) return; fn(el, cs); if (el.localName !== 'svg') for (const c of el.children) walk(c, fn); };
  function text(ctx, s, cs, x, y, align) { ctx.font = `${cs.fontWeight} ${cs.fontSize} ${cs.fontFamily}`; ctx.fillStyle = cs.color; ctx.textAlign = align; ctx.textBaseline = 'middle'; ctx.fillText(s, x, y); }
  function paint(root, scale) {
    const b = root.getBoundingClientRect(), pad = 2; if (!(b.width > 0 && b.height > 0) || b.right < 0 || b.bottom < 0) return null; const box = { x: Math.max(-40, b.left - pad), y: Math.max(-40, b.top - pad) }; box.w = Math.min(view.innerWidth + 40, b.right + pad) - box.x; box.h = Math.min(view.innerHeight + 40, b.bottom + pad) - box.y;
    const c = doc.createElement('canvas'); c.width = Math.ceil(box.w * scale); c.height = Math.ceil(box.h * scale); const ctx = c.getContext('2d'); if (!ctx || !c.width || !c.height) return null; ctx.scale(scale, scale); ctx.translate(-box.x, -box.y); let any = false;
    walk(root, (el, cs) => {
      const r = el.getBoundingClientRect(); if (!r.width || !r.height) return; const bw = parseFloat(cs.borderTopWidth) || 0, rad = Math.min(cs.borderTopLeftRadius.endsWith('%') ? parseFloat(cs.borderTopLeftRadius) / 100 * r.width : parseFloat(cs.borderTopLeftRadius) || 0, r.width / 2, r.height / 2);
      ctx.globalAlpha = Number(cs.opacity); const shape = i => { ctx.beginPath(); if (ctx.roundRect && rad > 0) ctx.roundRect(r.left + i, r.top + i, r.width - 2 * i, r.height - 2 * i, Math.max(0, rad - i)); else ctx.rect(r.left + i, r.top + i, r.width - 2 * i, r.height - 2 * i); };
      if (!clear(cs.backgroundColor)) { shape(0); ctx.fillStyle = cs.backgroundColor; ctx.fill(); any = true; } if (bw > 0 && cs.borderTopStyle !== 'none' && !clear(cs.borderTopColor)) { shape(bw / 2); ctx.strokeStyle = cs.borderTopColor; ctx.lineWidth = bw; ctx.stroke(); any = true; }
      if (el.localName === 'canvas' && el.width) { try { ctx.drawImage(el, r.left, r.top, r.width, r.height); any = true; } catch { /* 畫不進來就略過 */ } } else if (el.localName === 'img' && el.complete && el.naturalWidth) { ctx.drawImage(el, r.left, r.top, r.width, r.height); any = true; }
      else if (el.localName === 'svg') { const i = icon(el, cs.color); if (i.complete && i.naturalWidth) { ctx.drawImage(i, r.left, r.top, r.width, r.height); any = true; } return; }
      const before = view.getComputedStyle(el, '::before'); if (/^"[^"]+"$/.test(before.content)) { text(ctx, before.content.slice(1, -1), before, r.left + r.width / 2, r.top + r.height / 2, 'center'); any = true; }
      for (const n of el.childNodes) if (n.nodeType === 3 && n.data.trim()) { const g = doc.createRange(); g.selectNodeContents(n); const q = g.getBoundingClientRect(); text(ctx, n.data.trim(), cs, q.left + q.width / 2, q.top + q.height / 2, 'center'); any = true; }
    });
    return any ? { canvas: c, ...box } : null;
  }
  return { paint, prepare(roots) { for (const root of roots) walk(root, (el, cs) => { if (el.localName === 'svg') icon(el, cs.color); }); }, ready: () => [...icons.values()].every(i => i.complete), forget() { icons.clear(); } };
}
// 介面先藏起來（只動行內 visibility），回傳還原：原本的行內值一字不差放回去；元件原本沒有 style 屬性就連屬性一起拿掉
export function hideHud(roots) {
  const was = roots.map(el => ({ el, had: el.hasAttribute('style'), v: el.style.getPropertyValue('visibility'), p: el.style.getPropertyPriority('visibility') })); for (const { el } of was) el.style.setProperty('visibility', 'hidden', 'important');
  return () => { for (const { el, had, v, p } of was.splice(0)) { if (v) el.style.setProperty('visibility', v, p); else el.style.removeProperty('visibility'); if (!had && el.getAttribute('style') === '') el.removeAttribute('style'); } }; // 先讀再刪：Chromium 的 style 屬性是延遲寫回的，剛改完直接 removeAttribute 會刪到空、之後又冒出 style=""
}
