// Optional local-demo presentation. Reuses decoded card images; never fetches art or changes results.
// Right edge: card-colored motes drift in from far outside the reel and spiral into the card.
// Left edge: the card breaks apart into the same motes, which rise and scatter beyond the frame.
export function mountParticlePreview(root = document) {
  const SW = 24, SH = 32, samples = new Map(), masked = new Map(), laneSaved = new Map();
  const sampler = document.createElement('canvas'); sampler.width = SW; sampler.height = SH;
  const sampleContext = sampler.getContext('2d', {willReadFrequently: true});
  let canvas = null, ctx = null, frame = 0, lastPaint = 0, stopped = false;
  const noise = n => { const v = Math.sin(n * 12.9898 + 78.233) * 43758.5453; return v - Math.floor(v); };
  const clamp = (v, lo = 0, hi = 1) => Math.min(hi, Math.max(lo, v));
  const pixels = card => {
    const img = card.querySelector('img');
    if (!card.classList.contains('csr-has-art') || !img?.complete || !img.naturalWidth) return null;
    const key = card.dataset.itemId, src = img.currentSrc || img.src, cached = samples.get(key);
    if (cached?.src === src) return cached.data;
    try {
      sampleContext.clearRect(0, 0, SW, SH); sampleContext.drawImage(img, 0, 0, SW, SH);
      const data = sampleContext.getImageData(0, 0, SW, SH).data;
      if (samples.size >= 64) samples.delete(samples.keys().next().value);
      samples.set(key, {src, data}); return data;
    } catch { return null; } // Keep original art if canvas sampling is unavailable.
  };
  const restore = card => {
    const saved = masked.get(card); if (!saved) return;
    card.style.maskImage = saved.mask; card.style.webkitMaskImage = saved.webkit; masked.delete(card);
  };
  const releaseLane = lane => {
    const saved = laneSaved.get(lane); if (!saved) return;
    lane.style.maskImage = saved.mask; lane.style.webkitMaskImage = saved.webkit; laneSaved.delete(lane);
  };
  const ensureCanvas = () => {
    if (canvas) return;
    canvas = document.createElement('canvas'); canvas.className = 'csr-edge-particles'; canvas.setAttribute('aria-hidden', 'true');
    canvas.style.cssText = 'position:fixed;inset:0;width:100vw;height:100vh;pointer-events:none;z-index:2147483000';
    ctx = canvas.getContext('2d'); document.body.append(canvas);
  };
  const dispose = () => {
    for (const card of [...masked.keys()]) restore(card);
    for (const lane of [...laneSaved.keys()]) releaseLane(lane);
    canvas?.remove(); canvas = null; ctx = null;
  };
  const dot = (x, y, r, rgb, alpha) => {
    ctx.fillStyle = 'rgba(' + rgb + ',' + alpha * .16 + ')'; ctx.beginPath(); ctx.arc(x, y, r * 2.3, 0, 6.2832); ctx.fill();
    ctx.fillStyle = 'rgba(' + rgb + ',' + alpha + ')'; ctx.beginPath(); ctx.arc(x, y, r, 0, 6.2832); ctx.fill();
  };
  const paint = now => {
    if (stopped) return;
    frame = requestAnimationFrame(paint);
    if (now - lastPaint < 28) return; lastPaint = now;
    const lanes = [...root.querySelectorAll('.csr-stage:not(.csr-showing) .csr-lane')].slice(0, 8);
    if (!lanes.length) { cancelAnimationFrame(frame); frame = 0; dispose(); return; }
    ensureCanvas();
    const dpr = Math.min(devicePixelRatio || 1, 2), vw = innerWidth, vh = innerHeight;
    if (canvas.width !== Math.round(vw * dpr) || canvas.height !== Math.round(vh * dpr)) {
      canvas.width = Math.round(vw * dpr); canvas.height = Math.round(vh * dpr);
    }
    ctx.setTransform(dpr, 0, 0, dpr, 0, 0); ctx.clearRect(0, 0, vw, vh); ctx.globalCompositeOperation = 'source-over';
    const t = now / 1000, budget = Math.round(1100 / Math.sqrt(lanes.length));
    for (const lane of [...laneSaved.keys()]) if (!lanes.includes(lane)) releaseLane(lane);
    const touched = new Set(); let total = 0;
    for (const lane of lanes) {
      if (!laneSaved.has(lane)) {
        laneSaved.set(lane, {mask: lane.style.maskImage, webkit: lane.style.webkitMaskImage});
        lane.style.maskImage = 'none'; lane.style.webkitMaskImage = 'none';
      }
      const strip = lane.querySelector('.csr-strip'); if (!strip?.firstElementChild) continue;
      const lb = lane.getBoundingClientRect(), sb = strip.getBoundingClientRect(), fb = strip.firstElementChild.getBoundingClientRect();
      const cardW = fb.width, cardH = fb.height, zone = cardW / 3, gap = parseFloat(getComputedStyle(strip).gap) || 8;
      const left = lb.left, right = lb.right, reach = 1 + (cardW + gap) / zone, R = cardH * .85, keep = clamp(budget / 1500, .2, 1);
      const counts = [0, 0];
      for (const [index, card] of [...strip.children].entries()) {
        const cx = sb.left + index * (cardW + gap);
        if (cx + cardW < left - cardW - gap || cx > right + cardW + gap) continue;
        if (cx >= left + zone && cx + cardW <= right - zone) continue;
        const data = pixels(card); if (!data) continue;
        // Hide the card where particles stand in for it; the card stays solid in the centre band.
        const lx = cx - left, lw = lb.width; touched.add(card);
        if (!masked.has(card)) masked.set(card, {mask: card.style.maskImage, webkit: card.style.webkitMaskImage});
        const mask = 'linear-gradient(90deg,transparent ' + (-lx) + 'px,#000 ' + (zone - lx) + 'px,#000 ' + (lw - zone - lx) + 'px,transparent ' + (lw - lx) + 'px)';
        card.style.maskImage = mask; card.style.webkitMaskImage = mask;
        const id = Number(card.dataset.itemId) || index;
        for (let row = 0; row < SH; row++) for (let col = 0; col < SW; col++) {
          const seed = id * .013 + row * SW + col;
          if (noise(seed + 9) > keep) continue;
          const i = (row * SW + col) * 4; if (data[i + 3] < 40) continue;
          const hx = cx + 2 + (col + .5) * (cardW - 4) / SW, hy = fb.top + 2 + (row + .5) * (cardH - 4) / SH;
          const incoming = hx > right - zone, a = incoming ? (hx - (right - zone)) / zone : (left + zone - hx) / zone;
          if (a <= 0 || a > reach) continue;
          const side = incoming ? 1 : 0; if (counts[side] >= budget) continue;
          const n1 = noise(seed), n2 = noise(seed + 1), n3 = noise(seed + 2), n4 = noise(seed + 3);
          // Distance grows quickly inside the edge band, then only slowly beyond the frame.
          const spread = Math.min(1.75, Math.pow(Math.min(a, 1), 1.4) + Math.max(0, a - 1) * .3);
          const dist = spread * R * (.45 + n1 * .9);
          let ox, oy;
          if (incoming) {
            // Wide ethereal cloud far outside; tightens and spirals into place as the card arrives.
            const ang = (n2 - .5) * 3.4 + Math.sin(t * (.5 + n3) + seed) * .5 * spread, swirl = spread * 1.3 * (n4 > .5 ? 1 : -1);
            ox = Math.cos(ang + swirl) * dist * 1.15; oy = Math.sin(ang + swirl) * dist * .9;
          } else {
            // Break-up: drift backwards, rise like ash, curl outward as it fades.
            const ang = Math.PI + (n2 - .5) * 2.6;
            ox = Math.cos(ang) * dist; oy = Math.sin(ang) * dist * .8 - spread * cardH * (.18 + n3 * .32);
          }
          const wob = cardW * .22 * spread;
          ox += Math.sin(t * (.7 + n3 * 1.6) + seed * 1.7) * wob; oy += Math.cos(t * (.6 + n4 * 1.4) + seed) * wob;
          const twinkle = .55 + .45 * Math.sin(t * (2 + n1 * 5) + seed * 3);
          const near = clamp(a * 2.6), far = clamp((reach - a) / (incoming ? 1.4 : 1.8));
          const alpha = near * far * (a > .9 ? twinkle : .7 + .3 * twinkle);
          if (alpha < .03) continue;
          const lift = .08 + .1 * Math.min(spread, 1), tint = c => Math.round(c + (255 - c) * lift);
          const rgb = tint(data[i]) + ',' + tint(data[i + 1]) + ',' + tint(data[i + 2]);
          const r = (.9 + n4 * 1.7) * (incoming ? 1 + .35 * Math.min(spread, 1.5) : 1.15 - .3 * Math.min(spread, 1.5));
          dot(hx + ox, hy + oy, r, rgb, alpha);
          counts[side]++;
        }
      }
      total += counts[0] + counts[1];
    }
    for (const card of [...masked.keys()]) if (!touched.has(card) || !card.isConnected) restore(card);
    canvas.dataset.particleCount = String(total); canvas.dataset.sampledCards = String(samples.size);
  };
  const observer = new MutationObserver(() => {
    if (!frame && root.querySelector('.csr-stage:not(.csr-showing) .csr-lane')) frame = requestAnimationFrame(paint);
  });
  observer.observe(root === document ? document.body : root, {childList: true, subtree: true, attributes: true, attributeFilter: ['class']});
  if (root.querySelector('.csr-stage')) frame = requestAnimationFrame(paint);
  return () => { stopped = true; observer.disconnect(); cancelAnimationFrame(frame); dispose(); samples.clear(); };
}
