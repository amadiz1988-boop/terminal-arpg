// G8L-211 手札翻頁用的貼圖：把畫面上現在這一頁（紙、字、圖、書籤、按鈕）照實際排版的位置畫到畫布上，翻頁時貼在紙上（odin-story-paper.mjs）。
// 字一個一個照瀏覽器排好的位置畫，所以翻完換回真的那一頁不會跳。只認得手札自己的樣式（odin-story.css），那邊加了新的裝飾要在這裡補一筆。
const NONE = /^(none|normal)?$/, CLEAR = /^(transparent|rgba\(0, 0, 0, 0\))$/, OPENERS = '「『（〈《【〔';
/** 九宮格：img 的四邊切 cut（來源的點），畫到 [x,y,w,h] 時四邊寬 edge */
function nine(g, img, cut, edge, [x, y, w, h]) {
  const sx = [0, cut[3], img.naturalWidth - cut[1], img.naturalWidth], sy = [0, cut[0], img.naturalHeight - cut[2], img.naturalHeight], dx = [x, x + edge[3], x + w - edge[1], x + w], dy = [y, y + edge[0], y + h - edge[2], y + h];
  for (let r = 0; r < 3; r++) for (let c = 0; c < 3; c++) if (dx[c + 1] > dx[c] && dy[r + 1] > dy[r]) g.drawImage(img, sx[c], sy[r], sx[c + 1] - sx[c], sy[r + 1] - sy[r], dx[c], dy[r], dx[c + 1] - dx[c], dy[r + 1] - dy[r]);
}
const four = (text, whole = 0) => { const n = text.replace(/fill/, '').trim().split(/\s+/).map(v => (v.endsWith('%') ? parseFloat(v) / 100 : parseFloat(v))); const [a, b = a, c = a, d = b] = n; return [a, b, c, d].map((v, i) => (whole ? v * whole[i % 2] : v)); };

export function createPrinter({ page, win = window }) {
  const doc = page.ownerDocument, canvas = doc.createElement('canvas'), g = canvas.getContext('2d'), art = {}, style = win.getComputedStyle(page), css = (e, p) => win.getComputedStyle(e, p), has = (e, c) => e.classList.contains(c);
  const load = name => { if (art[name] !== undefined) return Promise.resolve(); art[name] = null; const [, , url] = /^url\((["']?)(.+)\1\)$/.exec(style.getPropertyValue(`--journal-${name}`).trim()) ?? []; if (!url) return Promise.resolve(); const img = new win.Image(); img.src = url; return img.decode().then(() => { art[name] = img; }, () => {}); };
  const wide = () => win.innerWidth > win.innerHeight && win.innerHeight <= 560;
  function sheet(w, h) { // 紙：有底圖就照 border-image 的切法，沒有就畫樣式裡那張佔位
    const img = art[wide() ? 'spread' : 'page']; if (img) { nine(g, img, four(style.borderImageSlice, [img.naturalHeight, img.naturalWidth]), four(style.borderImageWidth), [0, 0, w, h]); return; }
    const p = g.createLinearGradient(0, 0, 0, h); p.addColorStop(0, '#f0dab3'); p.addColorStop(1, '#ebd2a8'); g.fillStyle = p; g.fillRect(0, 0, w, h); g.fillStyle = '#4d2c19'; g.fillRect(0, 0, wide() ? 12 : 14, h);
    const x = wide() ? w / 2 : 14, d = g.createLinearGradient(x - 44, 0, x + 44, 0); d.addColorStop(0, 'rgb(70 40 14 / 0%)'); d.addColorStop(0.5, 'rgb(70 40 14 / 38%)'); d.addColorStop(1, 'rgb(70 40 14 / 0%)'); g.fillStyle = d; g.fillRect(wide() ? x - 44 : x, 0, wide() ? 88 : 44, h);
  }
  function words(node, cs, box) { // 一個字一個字照排好的位置
    const range = doc.createRange(), text = node.data; g.font = `${cs.fontStyle} ${cs.fontWeight} ${cs.fontSize} ${cs.fontFamily}`; g.fillStyle = g.strokeStyle = cs.color; g.textBaseline = 'alphabetic'; const stroke = parseFloat(cs.webkitTextStrokeWidth) || 0, m = g.measureText('永'), k = g.getTransform().d, up = Math.round(m.fontBoundingBoxAscent * k) / k, down = Math.round(m.fontBoundingBoxDescent * k) / k, lined = cs.textDecorationLine.includes('underline'), lines = new Map(); let i = 0;
    for (const ch of text) { const at = i; i += ch.length; if (!ch.trim()) continue; range.setStart(node, at); range.setEnd(node, i); const r = range.getClientRects()[0]; if (!r || r.right <= box[0] || r.left >= box[2] || r.bottom <= box[1] || r.top >= box[3]) continue;
      const y = Math.round((r.top + (r.height - up - down) / 2 + up) * k) / k /* 瀏覽器把字的上緣、下緣、基線都對齊到點 */, w = g.measureText(ch).width, x = OPENERS.includes(ch) && w > r.width + 1 ? r.right - w : r.left; g.fillText(ch, x, y); if (stroke) { g.lineWidth = stroke; g.strokeText(ch, x, y); }
      if (lined) { const l = lines.get(y) ?? [r.left, r.right]; lines.set(y, [Math.min(l[0], r.left), Math.max(l[1], r.right)]); } }
    for (const [y, [a, b]] of lines) { const t = parseFloat(cs.textDecorationThickness) || 1, o = parseFloat(cs.textUnderlineOffset) || 2; if (cs.textDecorationStyle === 'dotted') for (let x = a; x < b; x += t * 2) g.fillRect(x, y + o, t, t); else g.fillRect(a, y + o, b - a, t); }
  }
  const round = (x, y, w, h, r) => { g.beginPath(); g.roundRect(x, y, w, h, r); }, shadow = (color, blur, y) => { const k = g.getTransform().a; g.shadowColor = color; g.shadowBlur = blur * k; g.shadowOffsetY = y * k; };
  function picture(img, [x, y, w, h], cs) { // object-fit: cover
    const W = img.naturalWidth || img.width, H = img.naturalHeight || img.height; if (!W || !H || img.complete === false) return; if (cs.objectFit !== 'cover') { g.drawImage(img, x, y, w, h); return; } const k = Math.max(w / W, h / H), [px, py] = cs.objectPosition.split(' ').map(v => parseFloat(v) / 100); g.drawImage(img, (W - w / k) * px, (H - h / k) * py, w / k, h / k, x, y, w, h);
  }
  function tag(e, [x, y, w, h]) { const cs = css(e), before = css(e, '::before'), on = parseFloat(before.opacity); g.save(); g.globalAlpha *= on; const color = cs.getPropertyValue('--tag').trim(); if (art.tab && page.dataset.art?.includes('tab')) { const box = [x - 4, y - 20, w + 8, h + 40], t = doc.createElement('canvas'), k = g.getTransform().a; t.width = Math.round(box[2] * k); t.height = Math.round(box[3] * k); const c = t.getContext('2d'); c.drawImage(art.tab, 0, 0, t.width, t.height); c.globalCompositeOperation = 'multiply'; c.fillStyle = color; c.fillRect(0, 0, t.width, t.height); c.globalCompositeOperation = 'destination-in'; c.drawImage(art.tab, 0, 0, t.width, t.height); g.drawImage(t, ...box); } else { g.fillStyle = color; shadow('rgb(50 28 8 / 40%)', 3, 1); round(x, y + 2, w, h - 4, [3, 21, 21, 3]); g.fill(); } g.restore(); }
  function corner(e, [x, y, , h]) { const left = has(e, 'story-corner-prev'); g.save(); g.translate(left ? x + 36 : x + 20, y + h - 36); if (left) g.scale(-1, 1); const f = g.createLinearGradient(0, 0, 36, 36); for (const [a, c] of [[0.48, 'rgb(58 34 12 / 0%)'], [0.5, 'rgb(58 34 12 / 55%)'], [0.55, '#c9ab78'], [0.72, '#f6e6c6'], [1, '#b08e5a']]) f.addColorStop(a, c); g.beginPath(); g.moveTo(36, 0); g.lineTo(36, 36); g.lineTo(0, 36); g.fillStyle = f; g.fill(); g.restore(); }
  function leather([x, y, w, h]) { g.save(); const f = g.createLinearGradient(0, y, 0, y + h); f.addColorStop(0, '#6a4129'); f.addColorStop(1, '#4a2b1a'); shadow('rgb(50 28 8 / 40%)', 5, 2); g.fillStyle = f; round(x, y, w, h, 4); g.fill(); g.shadowColor = 'transparent'; g.lineWidth = 3; g.strokeStyle = '#4a2b1a'; round(x + 1.5, y + 1.5, w - 3, h - 3, 3); g.stroke(); g.lineWidth = 1; g.strokeStyle = 'rgb(217 180 111 / 55%)'; round(x + 4.5, y + 4.5, w - 9, h - 9, 2); g.stroke(); g.strokeStyle = '#2e180c'; round(x + 0.5, y + 0.5, w - 1, h - 1, 4); g.stroke(); g.restore(); }


  function walk(e, clip) {
    const cs = css(e), alpha = parseFloat(cs.opacity); if (cs.display === 'none' || cs.visibility === 'hidden' || alpha === 0 || has(e, 'story-sr') || has(e, 'story-cover') || has(e, 'story-leaf') || (e.tagName === 'CANVAS' && has(e, 'story-turn'))) return;
    const rects = [...e.getClientRects()].filter(r => r.right > clip[0] && r.left < clip[2] && r.bottom > clip[1] && r.top < clip[3]), r = rects[0]; if (!r && !has(e, 'story-book-body') && cs.display !== 'contents') return; /* 內頁整塊往左移，後面幾頁的字在它的框外面 */ const box = r && [r.left, r.top, r.width, r.height]; g.save(); g.globalAlpha *= alpha;
    if (has(e, 'story-book-sheet')) { clip = [r.left, r.top, r.right, r.bottom]; g.beginPath(); g.rect(...box); g.clip(); }
    if (has(e, 'story-book-tab')) tag(e, box); else if (has(e, 'story-corner')) { corner(e, box); g.restore(); return; } else if (has(e, 'story-book-way') || has(e, 'story-book-go')) leather(box); else if (e.tagName === 'IMG' || e.tagName === 'CANVAS') { if (cs.transform.startsWith('matrix(-1')) { g.translate(2 * box[0] + box[2], 0); g.scale(-1, 1); } /* 牽線：人在右邊時左右相反 */ picture(e, box, cs); g.restore(); return; } else if (box) decorate(e, cs, rects, box);
    for (const n of e.childNodes) if (n.nodeType === 3) words(n, cs, clip); else if (n.nodeType === 1) walk(n, clip); g.restore();
  }
  function decorate(e, cs, rects, [x, y, w, h]) {
    if (has(e, 'story-book-back')) { g.save(); g.translate(x + 12, y + h / 2); g.rotate(Math.PI / 4); g.lineWidth = 2; g.strokeStyle = cs.color; g.beginPath(); g.moveTo(-4.5, -5.5); g.lineTo(-4.5, 4.5); g.lineTo(5.5, 4.5); g.stroke(); g.restore(); return; }
    if (has(e, 'story-toc-mark')) { const img = art.marks, k = img?.naturalHeight; if (img) g.drawImage(img, Number(cs.getPropertyValue('--n')) * k, 0, k, k, x, y, w, h); return; }
    if (has(e, 'story-plate')) { g.save(); g.strokeStyle = cs.getPropertyValue('--hair'); g.lineWidth = 0.75; g.strokeRect(x + 0.375, y + 0.375, w - 0.75, h - 0.75); g.strokeRect(x + 5.375, y + 5.375, w - 10.75, h - 10.75); g.restore(); return; }
    if (has(e, 'story-toc-open')) { const up = e.getAttribute('aria-expanded') === 'true' ? -1 : 1; g.save(); g.strokeStyle = cs.color; g.lineWidth = 1; g.translate(x + w / 2, y + h / 2); g.beginPath(); g.moveTo(-4, -2 * up); g.lineTo(0, 2 * up); g.lineTo(4, -2 * up); g.stroke(); g.restore(); return; }
    if (e.dataset.unread) { const [dx, dy] = css(e, '::after').getPropertyValue('--at').split(',').map(parseFloat); g.fillStyle = cs.getPropertyValue('--wax'); g.beginPath(); g.arc(x + dx, y + dy + (has(e, 'story-toc-page') ? h / 2 : 0), 2.5, 0, 7); g.fill(); }
    if (has(e, 'story-more')) { g.strokeStyle = cs.borderTopColor; g.lineWidth = 1; round(x + 0.5, y + 0.5, w - 1, h - 1, 3); g.stroke(); return; }
    if (e.tagName === 'LI') { const ink = cs.getPropertyValue('--story-ink'); g.save(); g.translate(x + 7, y + 19); g.rotate(Math.PI / 4); g.lineWidth = 1.5; g.strokeStyle = g.fillStyle = ink; g.strokeRect(-4.25, -4.25, 8.5, 8.5); if ('solved' in e.dataset) g.fillRect(-5, -5, 10, 10); g.restore(); if ('solved' in e.dataset) { if (art.seal && page.dataset.art?.includes('seal')) { g.save(); g.translate(x + w - 26, y + 26); g.rotate(-Math.PI / 22.5); g.drawImage(art.seal, -26, -26, 52, 52); g.restore(); } else { g.fillStyle = cs.getPropertyValue('--wax'); g.beginPath(); g.arc(x + w - 22, y + 22, 22, 0, 7); g.fill(); } } return; }
    if (e.tagName === 'H4' && !NONE.test(cs.backgroundImage)) { g.fillStyle = 'rgb(197 158 84 / 46%)'; for (const r of rects) g.fillRect(r.left, r.top + r.height * 0.62 * 0.82, r.width, r.height * 0.38); return; }
    if (!CLEAR.test(cs.backgroundColor)) { g.fillStyle = cs.backgroundColor; g.fillRect(x, y, w, h); } if (has(e, 'story-clue') && !NONE.test(cs.backgroundImage)) { g.fillStyle = cs.getPropertyValue('--rule'); g.fillRect(x + w / 2 + 30, y, w / 2 - 30, 1); }
    const foot = parseFloat(cs.borderBottomWidth); if (foot && cs.borderBottomStyle === 'solid' && !CLEAR.test(cs.borderBottomColor) && e.getClientRects().length === 1) { g.fillStyle = cs.borderBottomColor; g.fillRect(x, y + h - foot, w, foot); }
    const top = parseFloat(cs.borderTopWidth), left = parseFloat(cs.borderLeftWidth); if (top && cs.borderTopStyle === 'solid' && !CLEAR.test(cs.borderTopColor)) { g.fillStyle = cs.borderTopColor; g.fillRect(x, y, w, top); } if (left && cs.borderLeftStyle === 'solid' && !CLEAR.test(cs.borderLeftColor)) { g.fillStyle = cs.borderLeftColor; g.fillRect(x, y, left, h); }
    if (has(e, 'story-clue')) { if ('fresh' in e.dataset) { g.save(); g.font = `600 15px ${cs.getPropertyValue('--serif')}`; g.fillStyle = cs.getPropertyValue('--story-ink'); g.textAlign = 'right'; g.fillText('新記下', x + w, y + 32); g.restore(); } if (page.dataset.think === '1' && e.dataset.id) { const n = e.dataset.pick; g.save(); g.beginPath(); g.arc(x + w - 19, y + 28, 14.25, 0, 7); if (n) { g.fillStyle = cs.getPropertyValue('--story-ink'); g.fill(); g.fillStyle = '#fff'; g.font = `700 16px ${cs.getPropertyValue('--serif')}`; g.textAlign = 'center'; g.fillText(n, x + w - 19, y + 34); } else { g.lineWidth = 1.5; g.strokeStyle = '#8d7a59'; g.stroke(); } g.restore(); } }
  }
  return {
    ready: () => Promise.all([wide() ? 'spread' : 'page', 'tab', 'seal', 'marks'].map(load)), art, load,
    /** 把現在畫面上的這一頁畫出來；bare：只要紙。回同一張畫布，下次會蓋掉 */
    print(scale, { bare = false } = {}) { const w = page.clientWidth + page.clientLeft * 2, h = page.clientHeight; canvas.width = Math.round(w * scale); canvas.height = Math.round(h * scale); g.setTransform(scale, 0, 0, scale, 0, 0); sheet(w, h); if (!bare) for (const e of page.children) walk(e, [0, 0, w, h]); return canvas; },
    /** 封面：只有皮面，沒有字 */
    cover(scale) { const w = page.clientWidth, h = page.clientHeight; canvas.width = Math.round(w * scale); canvas.height = Math.round(h * scale); g.setTransform(scale, 0, 0, scale, 0, 0); g.fillStyle = '#3a2114'; g.fillRect(0, 0, w, h); const img = art.cover; if (img) { const k = Math.max(w / img.naturalWidth, h / img.naturalHeight); g.drawImage(img, 0, (h - img.naturalHeight * k) / 2, img.naturalWidth * k, img.naturalHeight * k); } return canvas; },
    close() { canvas.width = canvas.height = 1; for (const k of Object.keys(art)) delete art[k]; },
  };
}
