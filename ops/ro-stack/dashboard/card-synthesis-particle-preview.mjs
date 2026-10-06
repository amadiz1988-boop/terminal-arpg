// Optional local-demo presentation. Reuses decoded card images; never fetches art or changes results.
// Right edge: card-colored motes wander slowly beside the reel, then are pulled fast into the card as it passes.
// Left edge: the card breaks apart quickly and its motes drift slowly away beside the reel.
export function mountParticlePreview(root = document) {
  const SW = 24, SH = 32, samples = new Map(), masked = new Map(), laneSaved = new Map();
  let states = new WeakMap();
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
    if (now - lastPaint < 28) return;
    const dt = Math.min(80, now - (lastPaint || now)); lastPaint = now;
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
        let state = states.get(card);
        if (!state) { state = new Float32Array(SW * SH).fill(-1); states.set(card, state); }
        for (let row = 0; row < SH; row++) for (let col = 0; col < SW; col++) {
          const k = row * SW + col, seed = id * .013 + k;
          if (noise(seed + 9) > keep) continue;
          const i = k * 4; if (data[i + 3] < 40) continue;
          const hx = cx + 2 + (col + .5) * (cardW - 4) / SW, hy = fb.top + 2 + (row + .5) * (cardH - 4) / SH;
          const incoming = hx > right - zone, a = incoming ? (hx - (right - zone)) / zone : (left + zone - hx) / zone;
          if (a <= 0 || a > reach) { state[k] = -1; continue; }
          const side = incoming ? 1 : 0; if (counts[side] >= budget) continue;
          // s = 0 on the card, 1 free in the cloud beside the reel.
          // Incoming: free until the pixel passes the inner part of the right band, then snaps home fast.
          // Outgoing: released as soon as the pixel enters the left band, then drifts away slowly.
          const target = incoming ? (a > .55 ? 1 : 0) : (a > .2 ? 1 : 0);
          let s = state[k];
          if (s < 0) s = target;
          else if (target > s) s = Math.min(1, s + dt / (incoming ? 1400 : 700));
          else if (target < s) s = Math.max(0, s - dt / (incoming ? 260 : 320));
          state[k] = s;
          const n1 = noise(seed), n2 = noise(seed + 1), n3 = noise(seed + 2), n4 = noise(seed + 3);
          // Cloud anchors stay beside the reel instead of racing along with the strip.
          const dir = incoming ? 1 : -1, edge = incoming ? right : left;
          const depth = 8 + Math.pow(n1, .8) * cardW * 1.25;
          const cxCloud = edge + dir * depth + Math.sin(t * (.18 + n3 * .3) + seed * 1.3) * cardW * .32;
          const cyCloud = lb.top + lb.height / 2 + (n2 - .5) * cardH * 1.7 + Math.cos(t * (.15 + n4 * .28) + seed) * cardH * .22
            - (incoming ? 0 : n3 * cardH * .25);
          const e = incoming ? s * s * (3 - 2 * s) : 1 - Math.pow(1 - s, 3);
          const x = hx + (cxCloud - hx) * e, y = hy + (cyCloud - hy) * e;
          const twinkle = .55 + .45 * Math.sin(t * (1.6 + n1 * 3.5) + seed * 3);
          const far = clamp((reach - a) / 1.2), onCard = clamp(a * 3);
          const alpha = far * (s > .9 ? .45 + .5 * twinkle : onCard * (.75 + .25 * twinkle));
          if (alpha < .03) continue;
          const lift = .1 + .12 * s, tint = c => Math.round(c + (255 - c) * lift);
          const rgb = tint(data[i]) + ',' + tint(data[i + 1]) + ',' + tint(data[i + 2]);
          const r = (.8 + n4 * 1.5) * (.85 + .45 * s);
          // A short streak while a mote is in flight shows the pull toward (or away from) the card.
          const flight = Math.sin(Math.PI * s);
          if (flight > .25) {
            const dx = cxCloud - hx, dy = cyCloud - hy, len = Math.hypot(dx, dy) || 1, tail = Math.min(16, len * .18) * flight;
            ctx.strokeStyle = 'rgba(' + rgb + ',' + alpha * .55 + ')'; ctx.lineWidth = r * .9;
            ctx.beginPath(); ctx.moveTo(x, y); ctx.lineTo(x + dx / len * tail, y + dy / len * tail); ctx.stroke();
          }
          dot(x, y, r, rgb, alpha);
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

