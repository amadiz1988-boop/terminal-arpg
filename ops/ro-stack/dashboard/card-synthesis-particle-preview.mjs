// Reel edge particles (user-selected v7), mounted by card-synthesis-ui for each scene.
// Presentation only: reuses decoded card images; never fetches art or changes results.
// Right edge (line pull): the whole vertical card edge absorbs motes. Loose motes wander far outside, even drifting
// away; closer to the edge they crowd in, strain outward, and are finally swallowed back into their own row.
// Left edge (line ejection): the whole vertical edge of the leaving card's left third bursts out, fast and dense near
// the edge, then slows, thins out and drifts away.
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
    canvas?.remove(); canvas = null; ctx = null; states = new WeakMap();
  };
  const mote = (x, y, r, rgb, alpha, tx = 0, ty = 0) => {
    if (tx || ty) {
      ctx.strokeStyle = 'rgba(' + rgb + ',' + alpha * .5 + ')'; ctx.lineWidth = r * .9;
      ctx.beginPath(); ctx.moveTo(x, y); ctx.lineTo(x + tx, y + ty); ctx.stroke();
    }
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
    const t = now / 1000, thin = 1 / Math.sqrt(lanes.length);
    for (const lane of [...laneSaved.keys()]) if (!lanes.includes(lane)) releaseLane(lane);
    const touched = new Set(); let total = 0, funnelReach = 0;
    for (const lane of lanes) {
      if (!laneSaved.has(lane)) {
        laneSaved.set(lane, {mask: lane.style.maskImage, webkit: lane.style.webkitMaskImage});
        lane.style.maskImage = 'none'; lane.style.webkitMaskImage = 'none';
      }
      const strip = lane.querySelector('.csr-strip'); if (!strip?.firstElementChild) continue;
      const lb = lane.getBoundingClientRect(), sb = strip.getBoundingClientRect(), fb = strip.firstElementChild.getBoundingClientRect();
      const cardW = fb.width, cardH = fb.height, zone = cardW / 3, gap = parseFloat(getComputedStyle(strip).gap) || 8, pitch = cardW + gap;
      const left = lb.left, right = lb.right, cardMid = fb.top + cardH / 2;
      // Funnel: a mote's height from the card's centre line widens from 1x at the edge to 4x at the far side,
      // opening early so the visible mouth is about twice the earlier 2x funnel.
      const funnel = (y, u) => { const v = Math.pow(clamp(u), .75); return cardMid + (y - cardMid) * (1 + 3 * v * v * (3 - 2 * v)); };
      const reachIn = 1 + 1.6 * pitch / zone, reachOut = 1 + 2.6 * pitch / zone, span = cardW * 3;
      const keepIn = .34 * thin, keepOut = .3 * thin;
      for (const [index, card] of [...strip.children].entries()) {
        const cx = sb.left + index * pitch;
        if (cx + cardW < left - 2.7 * pitch || cx > right + 1.7 * pitch) continue;
        if (cx >= left + zone && cx + cardW <= right - zone) continue;
        const data = pixels(card); if (!data) continue;
        const lx = cx - left, lw = lb.width; touched.add(card);
        if (!masked.has(card)) masked.set(card, {mask: card.style.maskImage, webkit: card.style.webkitMaskImage});
        const mask = 'linear-gradient(90deg,transparent ' + (-lx) + 'px,#000 ' + (zone - lx) + 'px,#000 ' + (lw - zone - lx) + 'px,transparent ' + (lw - lx) + 'px)';
        card.style.maskImage = mask; card.style.webkitMaskImage = mask;
        const id = Number(card.dataset.itemId) || index;
        let st = states.get(card);
        if (!st) { st = {s: new Float32Array(SW * SH).fill(-1), rel: new Float64Array(SW * SH).fill(-1)}; states.set(card, st); }
        for (let row = 0; row < SH; row++) for (let col = 0; col < SW; col++) {
          const k = row * SW + col, seed = id * .013 + k;
          const hx = cx + 2 + (col + .5) * (cardW - 4) / SW, hy = fb.top + 2 + (row + .5) * (cardH - 4) / SH;
          const incoming = hx > right - zone, a = incoming ? (hx - (right - zone)) / zone : (left + zone - hx) / zone;
          if (a <= 0 || a > (incoming ? reachIn : reachOut)) { st.s[k] = -1; st.rel[k] = -1; continue; }
          if (noise(seed + 9) > (incoming ? keepIn : keepOut)) continue;
          const i = k * 4; if (data[i + 3] < 40) continue;
          const n1 = noise(seed), n2 = noise(seed + 1), n3 = noise(seed + 2), n4 = noise(seed + 3);
          const tint = lift => { const c = j => Math.round(data[i + j] + (255 - data[i + j]) * lift); return c(0) + ',' + c(1) + ',' + c(2); };
          if (incoming) {
            // u: 0 at the swallow point, 1 at the far edge of the cloud. u^1.8 packs motes near the frame.
            const u = clamp((a - .55) / (reachIn - .55));
            const target = a > .55 ? 1 : 0;
            let s = st.s[k];
            if (s < 0) s = target;
            else if (target > s) s = Math.min(1, s + dt / 900);
            else if (target < s) s = Math.max(0, s - dt / 220);
            st.s[k] = s;
            // Distance from the absorbing edge line; u^1.35 packs motes near the edge and leaves the far field loose.
            const lineX = right - zone * .45;
            const dist = 4 + span * Math.pow(u, 1.35) * (.5 + n1 * .8);
            // Far motes wander and may slowly drift away; near motes strain outward but cannot escape.
            const wander = Math.sin(t * (.12 + n3 * .2) + seed * 2.1) * cardW * .55 * u * u;
            const strain = Math.pow(1 - u, 2) * Math.abs(Math.sin(t * (5 + n4 * 4) + seed * 5)) * cardW * .14;
            const px = lineX + Math.max(3, dist + wander + strain);
            // Each mote keeps to its own row near the edge; farther out the band opens into a funnel.
            const py = funnel(hy, u) + (n2 - .5) * cardH * .18 * u
              + Math.cos(t * (.14 + n4 * .22) + seed) * cardH * .2 * u
              + Math.sin(t * (7 + n3 * 5) + seed * 3) * 1.5 * (1 - u);
            const e = s * s * (3 - 2 * s), x = hx + (px - hx) * e, y = hy + (py - hy) * e;
            const twinkle = .55 + .45 * Math.sin(t * (1.4 + n1 * 3) + seed * 3);
            const alpha = clamp(a * 3) * (s > .95 ? (.95 - .45 * u) * twinkle + .08 : .85) * clamp((reachIn - a) / .6 + .25);
            if (alpha < .03) continue;
            const r = (.75 + n4 * 1.3) * (1.15 - .4 * u);
            const flight = Math.sin(Math.PI * s), pull = flight > .2 ? Math.min(14, Math.hypot(px - hx, py - hy) * .2) * flight : 0;
            const len = Math.hypot(px - hx, py - hy) || 1;
            mote(x, y, r, tint(.1 + .1 * u), alpha, (px - hx) / len * pull, (py - hy) / len * pull);
            if (alpha > .2) funnelReach = Math.max(funnelReach, Math.abs(y - cardMid) * 2 / cardH);
          } else {
            // Ejection: record the moment the pixel is torn off; fast burst, then a slow loose drift.
            if (a < .2) { st.rel[k] = -1; continue; }
            if (st.rel[k] < 0) st.rel[k] = now - (n4 * 60);
            const age = (now - st.rel[k]) / 1000;
            const speed = cardW * (.9 + n1 * 1.6), tau = .22 + n3 * .25;
            const burst = speed * (1 - Math.exp(-age / tau)), drift = age * cardW * (.05 + n2 * .12);
            // Horizontal sheet leaving the edge line; the funnel below supplies the vertical opening.
            const th = Math.PI + (n2 - .5) * .6;
            const ox = Math.cos(th) * (burst + drift) + Math.sin(t * (.15 + n3 * .25) + seed) * cardW * .4 * clamp(age / 2.5);
            const oy = Math.sin(th) * (burst + drift) * .8 - age * cardH * (.02 + n3 * .05)
              + Math.cos(t * (.13 + n4 * .2) + seed * 1.7) * cardH * .25 * clamp(age / 2.5);
            const x = hx + ox, y = funnel(hy, (left + zone * .8 - x) / span) + oy;
            const fast = Math.exp(-age / tau);
            const life = clamp(1 - age / (2.6 + n1 * 2.2)), alpha = Math.pow(life, 1.4) * (.45 + .55 * fast) * (.75 + .25 * Math.sin(t * 2.4 + seed * 3));
            if (alpha < .03) continue;
            const r = (.75 + n4 * 1.3) * (1.1 + .3 * fast - .35 * clamp(age / 3));
            const tail = fast > .35 ? Math.min(9, speed * fast * .14) : 0;
            mote(x, y, r, tint(.08 + .1 * fast), alpha, -Math.cos(th) * tail, -Math.sin(th) * tail * .8);
            if (alpha > .2) funnelReach = Math.max(funnelReach, Math.abs(y - cardMid) * 2 / cardH);
          }
          total++;
        }
      }
    }
    for (const card of [...masked.keys()]) if (!touched.has(card) || !card.isConnected) restore(card);
    canvas.dataset.particleCount = String(total); canvas.dataset.sampledCards = String(samples.size);
    canvas.dataset.funnelHeight = funnelReach.toFixed(2); // widest visible band, in card heights
  };
  const observer = new MutationObserver(() => {
    if (!frame && root.querySelector('.csr-stage:not(.csr-showing) .csr-lane')) frame = requestAnimationFrame(paint);
  });
  observer.observe(root === document ? document.body : root, {childList: true, subtree: true, attributes: true, attributeFilter: ['class']});
  if (root.querySelector('.csr-stage')) frame = requestAnimationFrame(paint);
  return () => { stopped = true; observer.disconnect(); cancelAnimationFrame(frame); dispose(); samples.clear(); };
}
