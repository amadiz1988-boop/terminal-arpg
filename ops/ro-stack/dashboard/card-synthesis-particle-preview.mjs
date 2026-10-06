// Optional local-demo presentation. Reuses decoded card images; never fetches art or changes results.
export function mountParticlePreview(root = document) {
  const samples = new Map(), lanes = new Map();
  const sampler = document.createElement('canvas'); sampler.width = 24; sampler.height = 32;
  const sampleContext = sampler.getContext('2d', {willReadFrequently: true});
  let frame = 0, lastPaint = 0, stopped = false;
  const noise = n => { const v = Math.sin(n * 12.9898 + 78.233) * 43758.5453; return v - Math.floor(v); };
  const pixels = card => {
    const img = card.querySelector('img');
    if (!card.classList.contains('csr-has-art') || !img?.complete || !img.naturalWidth) return null;
    const key = card.dataset.itemId, src = img.currentSrc || img.src;
    const cached = samples.get(key);
    if (cached?.src === src) return cached.data;
    try {
      sampleContext.clearRect(0, 0, 24, 32); sampleContext.drawImage(img, 0, 0, 24, 32);
      const data = sampleContext.getImageData(0, 0, 24, 32).data;
      if (samples.size >= 64) samples.delete(samples.keys().next().value);
      samples.set(key, {src, data}); return data;
    } catch { return null; } // Keep original art if canvas sampling is unavailable.
  };
  const restore = (state, card) => {
    const saved = state.masked.get(card); if (!saved) return;
    card.style.maskImage = saved.mask; card.style.webkitMaskImage = saved.webkit;
    state.masked.delete(card);
  };
  const disposeLane = (lane, state) => {
    for (const card of [...state.masked.keys()]) restore(state, card);
    lane.style.maskImage = state.laneMask; lane.style.webkitMaskImage = state.laneWebkit;
    state.canvas.remove(); lanes.delete(lane);
  };
  const paint = now => {
    if (stopped) return;
    frame = requestAnimationFrame(paint);
    if (now - lastPaint < 30) return; lastPaint = now;
    const active = new Set(root.querySelectorAll('.csr-stage:not(.csr-showing) .csr-lane:not(.csr-landed)'));
    for (const [lane, state] of lanes) if (!active.has(lane)) disposeLane(lane, state);
    for (const lane of [...active].slice(0, 8)) {
      let state = lanes.get(lane);
      if (!state) {
        const canvas = document.createElement('canvas'); canvas.className = 'csr-edge-particles';
        canvas.setAttribute('aria-hidden', 'true');
        canvas.style.cssText = 'position:absolute;inset:0;width:100%;height:100%;pointer-events:none;z-index:3';
        state = {canvas, ctx: canvas.getContext('2d'), masked: new Map(), laneMask: lane.style.maskImage, laneWebkit: lane.style.webkitMaskImage};
        lane.style.maskImage = 'none'; lane.style.webkitMaskImage = 'none';
        lane.append(canvas); lanes.set(lane, state);
      }
      const {canvas, ctx} = state, strip = lane.querySelector('.csr-strip');
      if (!strip?.firstElementChild) continue;
      const bounds = lane.getBoundingClientRect(), stripBounds = strip.getBoundingClientRect();
      const first = strip.firstElementChild.getBoundingClientRect(), w = lane.clientWidth, h = lane.clientHeight;
      const dpr = Math.min(devicePixelRatio || 1, 2);
      if (canvas.width !== Math.round(w*dpr) || canvas.height !== Math.round(h*dpr)) {
        canvas.width = Math.round(w*dpr); canvas.height = Math.round(h*dpr);
      }
      ctx.setTransform(dpr, 0, 0, dpr, 0, 0); ctx.clearRect(0, 0, w, h);
      const cardW = first.width, cardH = first.height, zone = cardW / 3;
      const gap = parseFloat(getComputedStyle(strip).gap) || 8;
      const stripX = stripBounds.left - bounds.left - lane.clientLeft;
      const top = first.top - bounds.top - lane.clientTop, touched = new Set();
      let count = 0; const edgeCounts = [0, 0];
      for (const [index, card] of [...strip.children].entries()) {
        const x = stripX + index*(cardW+gap);
        if (x + cardW <= 0 || x >= w || (x >= zone && x + cardW <= w-zone)) continue;
        const data = pixels(card); if (!data) continue;
        touched.add(card);
        if (!state.masked.has(card)) state.masked.set(card, {mask: card.style.maskImage, webkit: card.style.webkitMaskImage});
        const mask = 'linear-gradient(90deg,transparent '+(-x)+'px,#000 '+(zone-x)+'px,#000 '+(w-zone-x)+'px,transparent '+(w-x)+'px)';
        card.style.maskImage = mask; card.style.webkitMaskImage = mask;
        for (let row=0; row<32; row+=2) for (let col=0; col<24; col++) {
          const px = x + 2 + (col+.5)*(cardW-4)/24;
          if (px < -zone*.8 || px > w+zone*.8 || (px >= zone && px <= w-zone)) continue;
          const left = px < zone, amount = Math.min(1, Math.max(0, left ? (zone-px)/zone : (px-w+zone)/zone));
          const i = (row*24+col)*4, edge = left ? 0 : 1;
          if (data[i+3]<32 || amount<.03 || edgeCounts[edge]>=160) continue;
          const seed = Number(card.dataset.itemId)*.01 + row*24 + col;
          // Staggered lifetimes: incoming grains converge; outgoing grains drift apart.
          const life = 620 + noise(seed+3)*780, phase = (now/life + noise(seed+4))%1;
          const flow = left ? phase : 1-phase, dispersal = amount*amount*(.25+flow*1.4), sign = left ? -1 : 1;
          const dx = px + (noise(seed+5)-.5)*2 + sign*dispersal*(5+noise(seed)*zone*.8);
          const dy = top + 2 + (row+.5)*(cardH-4)/32 + (noise(seed+6)-.5)*2
            + dispersal*((noise(seed+1)-.5)*30 + Math.sin(flow*4+seed)*8);
          const envelope = Math.pow(Math.sin(phase*Math.PI),.6);
          const size = (.65 + noise(seed+2)*1.65)*(.55+.45*envelope);
          const alpha = Math.sin(Math.min(amount,1)*Math.PI*.84)*envelope*.95;
          const color = 'rgba('+data[i]+','+data[i+1]+','+data[i+2]+','+alpha+')';
          ctx.fillStyle = color; ctx.shadowColor = color; ctx.shadowBlur = 3;
          ctx.beginPath(); ctx.arc(dx,dy,size*.65,0,Math.PI*2); ctx.fill();
          if (noise(seed+7)>.78) {
            ctx.strokeStyle = color; ctx.lineWidth = size*.4; ctx.beginPath();
            ctx.moveTo(dx-sign*dispersal*3,dy-dispersal*(noise(seed+8)-.5)*3); ctx.lineTo(dx,dy); ctx.stroke();
          }
          count++; edgeCounts[edge]++;
        }
      }
      for (const card of [...state.masked.keys()]) if (!touched.has(card)) restore(state, card);
      canvas.dataset.particleCount = String(count); canvas.dataset.sampledCards = String(samples.size);
    }
    if (!active.size) { cancelAnimationFrame(frame); frame = 0; }
  };
  const observer = new MutationObserver(() => {
    if (!frame && root.querySelector('.csr-stage:not(.csr-showing) .csr-lane:not(.csr-landed)')) frame = requestAnimationFrame(paint);
  });
  observer.observe(root === document ? document.body : root, {childList:true, subtree:true});
  if (root.querySelector('.csr-stage')) frame = requestAnimationFrame(paint);
  return () => {
    stopped = true; observer.disconnect(); cancelAnimationFrame(frame);
    for (const [lane, state] of [...lanes]) disposeLane(lane,state); samples.clear();
  };
}
