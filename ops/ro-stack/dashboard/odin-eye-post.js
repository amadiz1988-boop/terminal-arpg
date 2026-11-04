// Odin Eye's opening ripple/flash controller. The eye owns its lifecycle and existing animation clock.
(function attachOdinEyePost(root) {
  'use strict';
  function create({ root, doc, win, log, makeCanvas, reduceMotion, st, duration: DUR }) {
    const TAU = Math.PI * 2;
    // 震波：整個遊戲畫面水波扭曲（SVG 位移濾鏡只在開啟 1.6 秒內掛上）＋開頭震動＋中心閃光＋外擴光環。
    function postStart() {
      if (reduceMotion() || !doc.body) return;
      const host = win.closest?.('.panel') ?? win;
      const hostRect = host.getBoundingClientRect?.(), logRect = log.getBoundingClientRect?.();
      if (!hostRect || !logRect) return;
      const NS = 'http://www.w3.org/2000/svg', svg = doc.createElementNS?.(NS, 'svg');
      let map = null, fe = null;
      if (svg) {
        svg.setAttribute('width', '0'); svg.setAttribute('height', '0'); svg.setAttribute('aria-hidden', 'true');
        svg.style.position = 'absolute';
        svg.innerHTML = '<filter id="odinEyeRipple" color-interpolation-filters="sRGB" x="0" y="0" width="100%" height="100%"><feFlood flood-color="rgb(128,128,128)" result="n"/><feImage result="i" preserveAspectRatio="none"/><feMerge result="m"><feMergeNode in="n"/><feMergeNode in="i"/></feMerge><feDisplacementMap in="SourceGraphic" in2="m" scale="48" xChannelSelector="R" yChannelSelector="G"/></filter>';
        doc.body.append(svg);
        fe = svg.querySelector('feImage');
        fe?.setAttribute('width', String(hostRect.width)); fe?.setAttribute('height', String(hostRect.height));
        map = makeCanvas(Math.ceil(hostRect.width / 4), Math.ceil(hostRect.height / 4));
      }
      const glow = doc.createElement('canvas');
      glow.className = 'odin-eye-post'; glow.setAttribute('aria-hidden', 'true');
      glow.width = Math.round((root.innerWidth || hostRect.width) * st.dpr); glow.height = Math.round((root.innerHeight || hostRect.height) * st.dpr);
      doc.body.append(glow);
      st.post = { host, svg, fe, map, glow, cx: logRect.right, cy: logRect.top, hx: logRect.right - hostRect.left, hy: logRect.top - hostRect.top, hw: hostRect.width, hh: hostRect.height };
    }
    function postFrame(t, th) {
      const p = st.post;
      if (!p) return;
      const k = (t - st.t0) / DUR;
      if (k >= 1 || !st.opened) { postEnd(); return; }
      const a = k < 0.3 ? Math.pow(1 - k / 0.3, 2) * 8 : 0;
      win.style.transform = a ? `translate(${((Math.random() - 0.5) * a).toFixed(1)}px,${((Math.random() - 0.5) * a).toFixed(1)}px)` : '';
      const Rf = 950 * (1 - Math.pow(1 - k, 2.4)), w = 44 + 80 * k, lam = 28 + 30 * k, amp = 16 * Math.pow(1 - k, 1.3);
      const wave = (r) => { const x = r - Rf, env = Math.exp(-((x / w) ** 2)); return { d: amp * Math.sin((x / lam) * Math.PI) * env, env, ph: (x / lam) * Math.PI }; };
      const mg = p.map?.getContext?.('2d');
      if (mg && p.fe) {
        const mw = p.map.width, mh = p.map.height, data = mg.createImageData(mw, mh), px = data.data;
        for (let y = 0; y < mh; y++)
          for (let x = 0; x < mw; x++) {
            const dx = x * 4 - p.hx, dy = y * 4 - p.hy, r = Math.hypot(dx, dy) || 1, { d } = wave(r), i = (y * mw + x) * 4;
            px[i] = 128 - ((d * dx) / r / 48) * 255; px[i + 1] = 128 - ((d * dy) / r / 48) * 255; px[i + 2] = 128; px[i + 3] = 255;
          }
        mg.putImageData(data, 0, 0);
        try { p.fe.setAttribute('href', p.map.toDataURL()); p.host.style.filter = 'url(#odinEyeRipple)'; } catch { /* 濾鏡失敗就只剩光環 */ }
      }
      const g = p.glow.getContext?.('2d');
      if (!g) return;
      g.setTransform(1, 0, 0, 1, 0, 0); g.clearRect(0, 0, p.glow.width, p.glow.height); g.setTransform(st.dpr, 0, 0, st.dpr, 0, 0);
      for (let r = Math.max(2, Rf - 2.4 * w); r < Rf + 1.1 * w; r += 6) {
        const { env, ph } = wave(r + 3), shd = Math.cos(ph) * env * (1 - k);
        g.beginPath(); g.arc(p.cx, p.cy, r + 6, 0, TAU); g.arc(p.cx, p.cy, r, 0, TAU, true);
        g.fillStyle = shd > 0 ? `rgba(${th.core},${shd * 0.13})` : `rgba(0,0,0,${-shd * 0.22})`; g.fill();
      }
      g.beginPath(); g.arc(p.cx, p.cy, Rf, 0, TAU); g.strokeStyle = `rgba(${th.halo},${0.5 * (1 - k)})`; g.lineWidth = 2; g.shadowColor = `rgb(${th.halo})`; g.shadowBlur = 18; g.stroke(); g.shadowBlur = 0;
      if (k < 0.2) {
        g.globalCompositeOperation = 'lighter';
        const fl = g.createRadialGradient(p.cx, p.cy, 0, p.cx, p.cy, 170);
        fl.addColorStop(0, `rgba(${th.core},${0.6 * (1 - k / 0.2)})`); fl.addColorStop(1, 'rgba(0,0,0,0)');
        g.fillStyle = fl; g.fillRect(0, 0, p.glow.width, p.glow.height); g.globalCompositeOperation = 'source-over';
      }
    }
    function postEnd() {
      const p = st.post;
      if (!p) return;
      st.post = null;
      p.host.style.filter = '';
      win.style.transform = '';
      p.svg?.remove?.(); p.glow?.remove?.();
    }
    return { postStart, postFrame, postEnd };
  }
  root.roOdinEyePost = Object.freeze({ create });
})(typeof globalThis === 'object' ? globalThis : this);
