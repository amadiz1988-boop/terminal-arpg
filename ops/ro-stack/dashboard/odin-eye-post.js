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
  // Shatter mesh, one build per open. FIELD_FLOOR is the same -0.75 as odin-eye.js FLOOR.
  const FIELD_TOP = 326, FIELD_CS = 24, FIELD_RW_L = 34, FIELD_RW_G = 52, FIELD_FLOOR = -0.75;
  const fieldCl = (x, a, b) => Math.max(a, Math.min(b, x));
  const fieldRnd = (s) => { s = Math.sin(s * 127.1 + 311.7) * 43758.5453; return s - Math.floor(s); };
  function buildField(width, height) {
    const W = Math.max(8, Math.round(width)), H = Math.max(8, Math.round(height));
    const corner = { x: W, y: 0 };
    const P1 = { x: W * 0.1, y: 0 }, P2 = { x: W, y: H * 0.9 };
    const LX = P2.x - P1.x, LY = P2.y - P1.y, LL = Math.hypot(LX, LY);
    const rawSd = (x, y) => (LX * (y - P1.y) - LY * (x - P1.x)) / LL;
    const SGN = rawSd(corner.x, corner.y) < 0 ? 1 : -1;
    const S = (x, y) => { const yy = y + FIELD_TOP; return SGN * rawSd(x, y) + 14 * Math.sin(x * 0.045 + 1.3) + 9 * Math.sin(yy * 0.07 + 0.4) + 6 * Math.sin((x + yy) * 0.13); };
    // 碎片：抖動網格三角化
    const cols = Math.ceil(W / FIELD_CS), rows = Math.ceil(H / FIELD_CS), V = [];
    for (let j = 0; j <= rows; j++)
      for (let i = 0; i <= cols; i++) {
        let x = Math.min(W, i * FIELD_CS), y = j * FIELD_CS;
        if (i > 0 && i < cols) x += (fieldRnd(i * 7 + j * 13) - 0.5) * FIELD_CS * 0.75;
        if (j > 0 && j < rows) y += (fieldRnd(i * 11 + j * 5 + 3) - 0.5) * FIELD_CS * 0.75;
        V.push([x, Math.min(y, H)]);
      }
    const vi = (i, j) => j * (cols + 1) + i, shards = [], edgeMap = new Map();
    let areaRev = 0, areaAll = 0;
    for (let j = 0; j < rows; j++)
      for (let i = 0; i < cols; i++) {
        const a = vi(i, j), b = vi(i + 1, j), c = vi(i + 1, j + 1), d = vi(i, j + 1);
        const tris = fieldRnd(i * 3 + j * 17) < 0.5 ? [[a, b, c], [a, c, d]] : [[a, b, d], [b, c, d]];
        for (const tr of tris) {
          const p = tr.map((k) => V[k]), cx = (p[0][0] + p[1][0] + p[2][0]) / 3, cy = (p[0][1] + p[1][1] + p[2][1]) / 3;
          const ar = Math.abs((p[1][0] - p[0][0]) * (p[2][1] - p[0][1]) - (p[2][0] - p[0][0]) * (p[1][1] - p[0][1])) / 2;
          const s = { p, cx, cy, rev: S(cx, cy) < 0, dist: Math.hypot(cx - corner.x, cy - corner.y), jit: fieldRnd(cx * 0.31 + cy * 0.71) * 0.14, broken: false, idx: shards.length };
          areaAll += ar; if (s.rev) areaRev += ar;
          shards.push(s);
          for (let e = 0; e < 3; e++) {
            const u = tr[e], w = tr[(e + 1) % 3], key = Math.min(u, w) + '-' + Math.max(u, w);
            if (!edgeMap.has(key)) edgeMap.set(key, { a: u, b: w, s: [] });
            edgeMap.get(key).s.push(s.idx);
          }
        }
      }
    const bEdges = [];
    for (const e of edgeMap.values())
      if (e.s.length === 2) {
        const [s1, s2] = e.s.map((i) => shards[i]);
        if (s1.rev !== s2.rev) bEdges.push({ rev: s1.rev ? s1 : s2, mx: (V[e.a][0] + V[e.b][0]) / 2, my: (V[e.a][1] + V[e.b][1]) / 2 });
      }
    const revShards = shards.filter((s) => s.rev);
    const maxDist = Math.max(1, ...revShards.map((s) => s.dist));
    // 原型 390 寬時崩解約 1.4 秒；寬桌面面板加快前沿，讓時長維持同一感受（速度下限＝原型 300 px/s）。
    const speed = Math.max(300, maxDist / 1.25), collapseMs = (maxDist / speed + 0.14) * 1000;
    const beams = [];
    for (let k = 0; k < 7 && bEdges.length; k++) {
      const u = 0.1 + (0.8 * k) / 6;
      let best = bEdges[0], bd = 1e9;
      for (const e of bEdges) {
        const uu = ((e.mx - P1.x) * LX + (e.my - P1.y) * LY) / (LL * LL), dd = Math.abs(uu - u);
        if (dd < bd) { bd = dd; best = e; }
      }
      const per = 2600 + fieldRnd(k * 9) * 1800;
      beams.push({ x: best.mx, y: best.my, per, ph: fieldRnd(k * 5 + 1) * per, len: 190 + fieldRnd(k * 3) * 90, sw: fieldRnd(k) * 6, I: 0, kick: -1e9 });
    }
    // 重力波隆起高度場：LOG 平 → 邊界整塊推高 → 往遊戲側下坡 → 谷底平台。真實距離＝到 S=0 輪廓點（格網加速）。
    const q = Math.max(2, Math.ceil(Math.sqrt((W * H) / 60000))), gw = Math.ceil(W / q), gh = Math.ceil(H / q), N = gw * gh;
    const SG = new Float32Array(N), HF = new Float32Array(N), DF = new Float32Array(N), SIDE = new Uint8Array(N);
    for (let y = 0; y < gh; y++) for (let x = 0; x < gw; x++) SG[y * gw + x] = S((x + 0.5) * q, (y + 0.5) * q);
    const cp = [];
    for (let y = 0; y < gh - 1; y++)
      for (let x = 0; x < gw - 1; x++) {
        const v = SG[y * gw + x], r = SG[y * gw + x + 1], dn = SG[(y + 1) * gw + x];
        if (v < 0 !== r < 0) cp.push(x + 0.5 + v / (v - r), y + 0.5);
        if (v < 0 !== dn < 0) cp.push(x + 0.5, y + 0.5 + v / (v - dn));
      }
    // 離邊界 150 px 以外隆起高度與柔光都已趨近 0（exp(-(150/52)²)≈2e-4），直接用 S 當距離，只在邊界帶做精確搜尋。
    const FAR = 150, CG = 16, cgw = Math.ceil(gw / CG), cgh = Math.ceil(gh / CG), grid = Array.from({ length: cgw * cgh }, () => []);
    for (let k = 0; k < cp.length; k += 2) grid[Math.min(cgh - 1, (cp[k + 1] / CG) | 0) * cgw + Math.min(cgw - 1, (cp[k] / CG) | 0)].push(cp[k], cp[k + 1]);
    for (let y = 0; y < gh; y++)
      for (let x = 0; x < gw; x++) {
        const px = x + 0.5, py = y + 0.5, cx0 = (px / CG) | 0, cy0 = (py / CG) | 0, far = Math.abs(SG[y * gw + x]) > FAR;
        let best = cp.length && !far ? 1e12 : (SG[y * gw + x] / q) ** 2;
        for (let rr = 0; rr < Math.max(cgw, cgh) && cp.length && !far; rr++) {
          if (best < ((rr - 1) * CG) ** 2) break;
          for (let gy = cy0 - rr; gy <= cy0 + rr; gy++) {
            if (gy < 0 || gy >= cgh) continue;
            for (let gx = cx0 - rr; gx <= cx0 + rr; gx++) {
              if (gx < 0 || gx >= cgw || (Math.abs(gx - cx0) !== rr && Math.abs(gy - cy0) !== rr)) continue;
              const c = grid[gy * cgw + gx];
              for (let k = 0; k < c.length; k += 2) { const dx = c[k] - px, dy = c[k + 1] - py, dd = dx * dx + dy * dy; if (dd < best) best = dd; }
            }
          }
        }
        const i = y * gw + x, d = (SG[i] < 0 ? -1 : 1) * Math.sqrt(best) * q;
        DF[i] = d; SIDE[i] = d < 0 ? 1 : 0;
        HF[i] = d < 0 ? FIELD_FLOOR + (1 - FIELD_FLOOR) * Math.exp(-((d / FIELD_RW_G) ** 2)) : Math.exp(-((d / FIELD_RW_L) ** 2));
      }
    const tmp = new Float32Array(N), R = Math.max(1, Math.round(5 / q)); // 水平＋垂直盒模糊兩次，磨掉折角
    for (let pass = 0; pass < 2; pass++) {
      for (let y = 0; y < gh; y++) {
        let acc = 0;
        for (let x = -R; x <= R; x++) acc += HF[y * gw + fieldCl(x, 0, gw - 1)];
        for (let x = 0; x < gw; x++) { tmp[y * gw + x] = acc / (2 * R + 1); acc += HF[y * gw + fieldCl(x + R + 1, 0, gw - 1)] - HF[y * gw + fieldCl(x - R, 0, gw - 1)]; }
      }
      for (let x = 0; x < gw; x++) {
        let acc = 0;
        for (let y = -R; y <= R; y++) acc += tmp[fieldCl(y, 0, gh - 1) * gw + x];
        for (let y = 0; y < gh; y++) { HF[y * gw + x] = acc / (2 * R + 1); acc += tmp[fieldCl(y + R + 1, 0, gh - 1) * gw + x] - tmp[fieldCl(y - R, 0, gh - 1) * gw + x]; }
      }
    }
    // 看得到的谷底平台（扣掉下坡牆面）的重心＝主角的位置
    let ax = 0, ay = 0, n = 0, minX = W, minY = H, maxX = 0, maxY = 0;
    for (let y = 0; y < gh; y++)
      for (let x = 0; x < gw; x++) {
        const i = y * gw + x;
        if (!SIDE[i] || (HF[i] - FIELD_FLOOR) / (1 - FIELD_FLOOR) >= 0.55) continue;
        const px = (x + 0.5) * q, py = (y + 0.5) * q;
        ax += px; ay += py; n++;
        minX = Math.min(minX, px); minY = Math.min(minY, py); maxX = Math.max(maxX, px); maxY = Math.max(maxY, py);
      }
    const win = n ? { x: ax / n, y: ay / n, minX, minY, maxX, maxY } : { x: W * 0.75, y: H * 0.25, minX: W / 2, minY: 0, maxX: W, maxY: H / 2 };
    return { W, H, q, gw, gh, S, corner, shards, revShards, bEdges, beams, maxDist, speed, collapseMs, revealRatio: areaAll ? areaRev / areaAll : 0, HF, DF, SIDE, win };
  }

  root.roOdinEyePost = Object.freeze({ create, buildField });
})(typeof globalThis === 'object' ? globalThis : this);
