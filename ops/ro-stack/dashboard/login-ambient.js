/* Ghost Island login lo-fi ambient layer (v2).
 * The painted background stays still; this canvas adds looping motion matched
 * to the selected scene. Image-anchored effects (Porings, galaxy, sun,
 * waterfalls) map image pixels through the same center/cover fit as CSS.
 * Mobile: fewer particles, 30 fps cap, DPR cap. prefers-reduced-motion keeps a
 * calmer version (fewer, slower particles).
 */
(() => {
  'use strict';
  const UI = '/ro/client/ui/';
  const SIZE = { wide: [1672, 941], tall: [941, 1672] };
  const SCENES = {
    'login-background-lofi-01': { stars: 1, fireflies: 2.4, aurora: 1, shooting: { every: [2, 4.5], bright: 1 } },
    'login-background-lofi-02': { clouds: 1.4, birds: 1.6, glints: 1 },
    'login-background-lofi-03': { petals: 2, motes: ['255,226,170', 1.2], birds: 0.8 },
    'login-background-lofi-04': { mist: 1.5, motes: ['150,255,200', 1.6], leaves: [['#7fb86a', '#a8d17a', '#5c9a52'], 0.8] },
    'login-background-lofi-05': {
      maple: 3.2, motes: ['255,190,110', 1],
    },
    'login-background-lofi-06': { breeze: 1.8, birds: 1.4, cloudShadow: 1 },
    'login-background-lofi-07': {
      sunFx: { wide: [1025, 400], tall: [510, 400] }, rainbow: 1, sparkles: 1.2, motes: ['140,230,255', 1],
      falls: {
        wide: [[400, 275, 452, 500], [525, 310, 556, 500], [755, 410, 786, 560], [540, 610, 585, 760], [1300, 310, 1340, 470], [1428, 190, 1462, 300], [1180, 505, 1225, 585], [1150, 770, 1190, 900]],
        tall: [[215, 270, 258, 430], [300, 305, 332, 420], [668, 315, 706, 450], [788, 215, 830, 330], [705, 690, 738, 770]],
      },
    },
    'login-background-lofi-08': { rain: 1.8, glass: 1, mist: 0.6 },
    'login-background-lofi-09': { snow: 2.6, bokehSnow: 1, stars: 0.35 },
    'login-background-lofi-10': {
      stars: 1.4, flareStars: 1, shooting: { every: [1.2, 3], bright: 1.2 }, pillar: 1, seaSparkle: 1.4,
      galaxy: { wide: { x: 882, y: 98, rx: 340, ry: 155, beam: 885 }, tall: { x: 500, y: 116, rx: 245, ry: 128, beam: 493 } },
      glassLight: { tint: '210,190,255', orb: ['255,170,230', '150,210,255', '200,170,255', '255,235,190'] },
    },
  };

  /* Poring cut-outs per scene/variant: [index, x, y, w, h, patchX, patchY, patchW, patchH] in image px. */
  const PORINGS = {"login-background-lofi-10":{"wide":[[1,1599,651,73,65,1589,641,83,85],[2,1470,748,80,77,1460,738,100,97],[3,273,745,50,47,263,735,70,67],[4,111,804,76,71,101,794,96,91]],"tall":[[1,857,1264,84,83,847,1254,94,103],[2,101,1328,130,118,91,1318,150,138],[3,255,1406,61,54,245,1396,81,74],[4,113,1482,84,78,103,1472,104,98]]},"login-background-lofi-01":{"wide":[[1,271,612,78,61,261,602,98,81],[2,103,779,96,59,93,769,116,79],[3,1481,813,60,46,1471,803,80,66]],"tall":[[1,273,1305,89,74,263,1295,109,94],[2,869,1462,72,59,859,1452,82,79],[3,72,1503,112,71,62,1493,132,91]]},"login-background-lofi-02":{"wide":[[1,99,705,143,85,89,695,163,105],[2,239,714,37,28,229,704,57,48],[3,249,761,70,31,239,751,90,51],[4,1488,782,81,65,1478,772,101,85]],"tall":[[1,58,1304,158,98,48,1294,178,118],[2,719,1357,87,72,709,1347,107,92],[3,223,1368,74,37,213,1358,94,57]]},"login-background-lofi-03":{"wide":[[1,102,607,191,121,92,597,211,141],[2,276,675,100,85,266,665,120,105],[3,0,824,72,65,0,814,82,85]],"tall":[[1,99,1310,182,124,89,1300,202,144],[2,261,1383,110,83,251,1373,130,103],[3,0,1522,92,79,0,1512,102,99]]},"login-background-lofi-04":{"wide":[[1,69,705,142,120,59,695,162,140],[2,220,779,60,45,210,769,80,65]],"tall":[[1,63,1318,174,150,53,1308,194,170],[2,248,1407,73,63,238,1397,93,83]]},"login-background-lofi-05":{"wide":[[1,99,720,161,129,89,710,181,149],[2,343,817,98,72,333,807,118,92]],"tall":[[1,65,1355,162,131,55,1345,182,151],[2,296,1458,94,83,286,1448,114,103]]},"login-background-lofi-06":{"wide":[[1,831,723,70,54,821,713,90,74]],"tall":[[1,775,1376,72,58,765,1366,92,78],[2,859,1508,55,43,849,1498,75,63]]},"login-background-lofi-07":{"wide":[[1,124,625,68,50,114,615,88,70],[2,1436,700,75,58,1426,690,95,78]],"tall":[[1,86,1292,87,69,76,1282,107,89],[2,701,1359,79,64,691,1349,99,84]]},"login-background-lofi-09":{"wide":[[1,132,656,131,136,122,646,151,156],[2,1402,792,100,66,1392,782,120,86],[3,1247,845,66,43,1237,835,86,63]],"tall":[[1,69,1294,166,175,59,1284,186,195],[2,249,1410,109,93,239,1400,129,113],[3,559,1533,72,52,549,1523,92,72],[4,642,1453,141,101,632,1443,161,121],[5,743,1475,163,126,733,1465,183,146]]},"login-background-lofi-08":{"wide":[[1,161,546,54,35,151,536,74,55],[2,93,772,87,54,83,762,107,74],[3,1520,737,50,44,1510,727,70,64]],"tall":[[1,101,1126,59,35,91,1116,79,55],[2,54,1424,89,63,44,1414,109,83],[3,825,1440,72,37,815,1430,92,57]]}};

  /* Steady "light through glass" colours for scenes that do not define glassLight inline. */
  const GLASS = {"login-background-lofi-01":{"tint":"150,255,210","orb":["140,255,200","120,190,255","255,220,150","200,255,170"]},"login-background-lofi-02":{"tint":"200,235,255","orb":["255,255,255","170,220,255","255,240,190","190,255,230"]},"login-background-lofi-03":{"tint":"255,220,170","orb":["255,200,220","255,230,170","255,250,220","240,190,255"]},"login-background-lofi-04":{"tint":"180,255,220","orb":["160,255,210","210,255,240","180,230,255","230,255,200"]},"login-background-lofi-05":{"tint":"255,180,110","orb":["255,150,90","255,210,130","255,120,100","255,235,180"]},"login-background-lofi-06":{"tint":"220,245,255","orb":["255,255,255","200,240,255","255,235,210","210,255,200"]},"login-background-lofi-07":{"tint":"255,200,220","orb":["255,180,220","255,220,160","210,180,255","170,230,255"]},"login-background-lofi-08":{"tint":"190,215,240","orb":["200,220,245","255,225,160","180,200,230","230,240,255"]},"login-background-lofi-09":{"tint":"190,220,255","orb":["200,230,255","255,210,160","230,210,255","255,255,255"]}};

  const auth = document.getElementById('auth');
  if (!auth || !window.HTMLCanvasElement) return;
  const reduce = window.matchMedia?.('(prefers-reduced-motion: reduce)');
  const tallMQ = window.matchMedia?.('(orientation: portrait) and (max-aspect-ratio: 4/5)');
  const canvas = document.createElement('canvas');
  canvas.className = 'auth-ambient';
  canvas.setAttribute('aria-hidden', 'true');
  auth.prepend(canvas);
  const ctx = canvas.getContext('2d');
  let W = 0, H = 0, dpr = 1, mobile = false, scene = null, sceneKey = '', parts = [], raf = 0, last = 0, t = 0;
  let variant = 'wide', fit = { s: 1, ox: 0, oy: 0 };
  const images = new Map();
  let pageLoaded = document.readyState === 'complete';
  const rnd = (a, b) => a + Math.random() * (b - a);
  const calm = () => !!reduce?.matches;

  function img(src) {
    if (!images.has(src)) { const im = new Image(); im.decoding = 'async'; im.src = src; images.set(src, im); }
    const im = images.get(src);
    return im.complete && im.naturalWidth ? im : null;
  }
  function bgSrc() { return UI + sceneKey.replace('login-background-', 'login-background-') + '-' + variant + '.webp'; }
  function computeFit() {
    variant = tallMQ?.matches ? 'tall' : 'wide';
    const [iw, ih] = SIZE[variant];
    const s = Math.max(W / iw, H / ih);
    fit = { s, ox: (W - iw * s) / 2, oy: (H - ih * s) / 2, iw, ih };
  }
  const mx = (x) => fit.ox + x * fit.s;
  const my = (y) => fit.oy + y * fit.s;

  function resize() {
    mobile = Math.min(innerWidth, innerHeight) < 700 || matchMedia('(pointer: coarse)').matches;
    dpr = Math.min(devicePixelRatio || 1, mobile ? 1.25 : 1.5);
    W = innerWidth; H = innerHeight;
    canvas.width = Math.round(W * dpr); canvas.height = Math.round(H * dpr);
    ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
    computeFit();
    build();
  }
  function count(base) {
    const area = Math.min(1.6, (W * H) / (1600 * 900));
    return Math.max(3, Math.round(base * area * (mobile ? 0.55 : 1) * (calm() ? 0.7 : 1)));
  }
  function add(n, make) { for (let i = 0; i < n; i++) parts.push(make(true)); }

  const makers = {
    stars: (k) => add(count(120 * k), () => ({ kind: 'star', x: rnd(0, W), y: rnd(0, H * 0.5), r: rnd(0.5, 1.8), p: rnd(0, 6.28), s: rnd(1, 3.2) })),
    flareStars: (k) => add(count(22 * k), () => ({ kind: 'flareStar', x: rnd(0, W), y: rnd(0, H * 0.42), r: rnd(4, 9), p: rnd(0, 6.28), s: rnd(0.8, 2) })),
    fireflies: (k) => add(count(40 * k), () => ({ kind: 'firefly', x: rnd(0, W), y: rnd(H * 0.4, H), r: rnd(1.6, 3.2), p: rnd(0, 6.28), vx: rnd(-14, 14), vy: rnd(-10, 6) })),
    motes: ([rgb, k]) => add(count(40 * k), () => ({ kind: 'mote', rgb, x: rnd(0, W), y: rnd(0, H), r: rnd(1.2, 2.8), p: rnd(0, 6.28), vy: rnd(-14, -4), vx: rnd(-6, 6) })),
    sparkles: (k) => add(count(60 * k), () => ({ kind: 'sparkle', x: rnd(0, W), y: rnd(0, H), r: rnd(3, 7), p: rnd(0, 6.28), s: rnd(0.6, 1.6) })),
    petals: (k) => add(count(46 * k), (init) => petal(init, '#ffc4d6')),
    breeze: (k) => add(count(40 * k), (init) => petal(init, '#ffffff', true)),
    leaves: ([colors, k]) => add(count(34 * k), (init) => leaf(init, colors, false)),
    maple: (k) => add(count(34 * k), (init) => leaf(init, ['#d8341f', '#e8501f', '#f08a24', '#c42a1c', '#f2b233'], true)),
    snow: (k) => add(count(170 * k), (init) => ({ kind: 'snow', x: rnd(0, W), y: init ? rnd(0, H) : -5, r: rnd(0.9, 3.4), vy: rnd(22, 70), p: rnd(0, 6.28) })),
    bokehSnow: (k) => add(count(14 * k), (init) => ({ kind: 'bokeh', x: rnd(0, W), y: init ? rnd(0, H) : -20, r: rnd(7, 15), vy: rnd(45, 90), p: rnd(0, 6.28) })),
    rain: (k) => add(count(190 * k), (init) => ({ kind: 'rain', x: rnd(-W * 0.2, W), y: init ? rnd(0, H) : rnd(-60, -10), l: rnd(12, 28), v: rnd(700, 1000) })),
    glass: () => {
      add(count(380), () => ({ kind: 'dot', x: rnd(0, W), y: rnd(0, H), r: rnd(0.8, 2.6), a: rnd(0.25, 0.6) }));
      add(count(42), (init) => drop(init));
    },
    birds: (k) => add(Math.max(2, Math.round(5 * k * (mobile ? 0.6 : 1))), (init) => bird(init)),
    clouds: (k) => add(Math.max(2, Math.round(5 * k)), (init) => ({ kind: 'cloud', x: init ? rnd(-0.2 * W, W) : -0.4 * W, y: rnd(0, H * 0.4), w: rnd(W * 0.25, W * 0.5), v: rnd(8, 18), a: rnd(0.1, 0.2) })),
    cloudShadow: () => add(3, (init) => ({ kind: 'shadow', x: init ? rnd(-0.3 * W, W) : -0.6 * W, y: rnd(H * 0.5, H), w: rnd(W * 0.4, W * 0.7), v: rnd(14, 24) })),
    mist: (k) => add(Math.max(3, Math.round(6 * k)), (init) => ({ kind: 'mist', x: init ? rnd(-0.3 * W, W) : -0.7 * W, y: rnd(H * 0.45, H * 0.95), w: rnd(W * 0.5, W), v: rnd(10, 22), a: rnd(0.1, 0.18) })),
    glints: (k) => add(count(24 * k), () => ({ kind: 'glint', x: rnd(0, W), y: rnd(H * 0.5, H), r: rnd(2, 4), p: rnd(0, 6.28) })),
    seaSparkle: (k) => add(count(70 * k), () => ({ kind: 'glint', x: rnd(W * 0.15, W * 0.85), y: rnd(H * 0.5, H * 0.85), r: rnd(1.4, 3), p: rnd(0, 6.28) })),
    glassLight: (cfg) => {
      parts.push({ kind: 'glassCtl', cfg });
      add(Math.max(6, Math.round((mobile ? 9 : 16) * (calm() ? 0.7 : 1))), () => ({ kind: 'orb', rgb: cfg.orb[(Math.random() * cfg.orb.length) | 0], x: rnd(0, W), y: rnd(0, H), r: rnd(28, 80) * (mobile ? 0.7 : 1), vx: rnd(-6, 6), vy: rnd(-5, 5), p: rnd(0, 6.28), s: rnd(0.3, 0.7) }));
    },
    aurora: () => parts.push({ kind: 'aurora' }),
    pillar: () => parts.push({ kind: 'pillar' }),
    rainbow: () => parts.push({ kind: 'rainbow', clock: rnd(1, 3) }),
    shooting: (cfg) => parts.push({ kind: 'shootCtl', cfg, next: rnd(0.6, 2) }),
    galaxy: (cfg) => parts.push({ kind: 'galaxy', g: cfg[variant] }),
    sunFx: (cfg) => parts.push({ kind: 'sun', at: cfg[variant] }),
    falls: (cfg) => (cfg[variant] || []).forEach((r) => parts.push({ kind: 'fall', r, seed: rnd(0, 100) })),
  };
  function petal(init, color, windy) {
    return { kind: 'petal', color, x: init ? rnd(0, W) : rnd(-W * 0.2, W * 0.8), y: init ? rnd(0, H) : -10, r: rnd(3.5, 7), vx: windy ? rnd(70, 140) : rnd(15, 45), vy: windy ? rnd(10, 35) : rnd(30, 65), rot: rnd(0, 6.28), vr: rnd(-2.5, 2.5), p: rnd(0, 6.28) };
  }
  function leaf(init, colors, maple) {
    return { kind: maple ? 'maple' : 'leaf', color: colors[(Math.random() * colors.length) | 0], x: init ? rnd(0, W) : rnd(-W * 0.1, W), y: init ? rnd(-H * 0.1, H) : rnd(-40, -12), r: maple ? rnd(7, 15) : rnd(4, 8), vx: rnd(-10, 40), vy: rnd(40, 85), rot: rnd(0, 6.28), vr: rnd(-2.5, 2.5), p: rnd(0, 6.28), flip: rnd(1.2, 3) };
  }
  function bird(init) {
    const dir = Math.random() < 0.5 ? 1 : -1;
    return { kind: 'bird', dir, x: init ? rnd(0, W) : dir > 0 ? -30 : W + 30, y: rnd(H * 0.06, H * 0.38), s: rnd(5, 9), v: rnd(40, 75), p: rnd(0, 6.28) };
  }
  function drop(init) {
    return { kind: 'drop', x: rnd(0, W), y: init ? rnd(-H * 0.2, H) : rnd(-H * 0.3, -10), r: rnd(4, mobile ? 9 : 12), v: 0, hold: rnd(0.5, 4), trail: 0 };
  }
  function build() {
    parts = [];
    if (!scene) return;
    computeFit();
    for (const [key, val] of Object.entries(scene)) makers[key]?.(val);
    if (!scene.glassLight && GLASS[sceneKey]) makers.glassLight(GLASS[sceneKey]);
    porings = (PORINGS[sceneKey]?.[variant] || []).map(([i, x, y, w, h, px, py, pw, ph]) => ({ i, x, y, w, h, px, py, pw, ph, next: rnd(0.3, 3), phase: rnd(0, 6.28), boing: -1 }));
  }
  let porings = [];
  function respawn(o) {
    const fresh = o.kind === 'petal' ? petal(false, o.color, o.vx > 60)
      : o.kind === 'leaf' || o.kind === 'maple' ? leaf(false, [o.color], o.kind === 'maple')
      : o.kind === 'bird' ? bird(false)
      : o.kind === 'drop' ? drop(false)
      : o.kind === 'snow' || o.kind === 'bokeh' ? { ...o, x: rnd(0, W), y: -20 }
      : o.kind === 'rain' ? { ...o, x: rnd(-W * 0.2, W), y: rnd(-60, -10) }
      : { ...o, x: o.kind === 'mist' ? -o.w : -o.w * 0.8 };
    Object.assign(o, fresh);
  }

  function glow(x, y, r, rgb, a) {
    const g = ctx.createRadialGradient(x, y, 0, x, y, r);
    g.addColorStop(0, 'rgba(' + rgb + ',' + a.toFixed(3) + ')'); g.addColorStop(1, 'rgba(' + rgb + ',0)');
    ctx.fillStyle = g; ctx.beginPath(); ctx.arc(x, y, r, 0, 6.283); ctx.fill();
  }
  function maplePath(r) {
    ctx.beginPath();
    for (let i = 0; i < 10; i++) {
      const a = -Math.PI / 2 + (i * Math.PI) / 5;
      const rr = i % 2 === 0 ? r : r * 0.42;
      const x = Math.cos(a) * rr, y = Math.sin(a) * rr;
      i ? ctx.lineTo(x, y) : ctx.moveTo(x, y);
    }
    ctx.closePath();
  }

  let offscreen = null;
  function drawGalaxy(o) {
    const bg = img(bgSrc()); if (!bg) return;
    const g = o.g, cx = mx(g.x), cy = my(g.y), rx = g.rx * fit.s, ry = g.ry * fit.s;
    const w = Math.ceil(rx * 2 + 4), h = Math.ceil(ry * 2 + 4);
    offscreen = offscreen || document.createElement('canvas');
    if (offscreen.width !== w || offscreen.height !== h) { offscreen.width = w; offscreen.height = h; }
    const oc = offscreen.getContext('2d');
    oc.setTransform(1, 0, 0, 1, 0, 0); oc.globalCompositeOperation = 'source-over'; oc.clearRect(0, 0, w, h);
    const lx = w / 2, ly = h / 2, k = ry / rx;
    oc.save(); oc.translate(lx, ly); oc.scale(1, k); oc.rotate(t * 0.07); oc.scale(1, 1 / k); oc.translate(-cx, -cy);
    oc.drawImage(bg, fit.ox, fit.oy, fit.iw * fit.s, fit.ih * fit.s);
    oc.restore();
    oc.globalCompositeOperation = 'destination-in';
    oc.save(); oc.translate(lx, ly); oc.scale(1, k);
    const m = oc.createRadialGradient(0, 0, 0, 0, 0, rx);
    m.addColorStop(0, 'rgba(0,0,0,1)'); m.addColorStop(0.55, 'rgba(0,0,0,1)'); m.addColorStop(1, 'rgba(0,0,0,0)');
    oc.fillStyle = m; oc.fillRect(-rx, -rx, rx * 2, rx * 2); oc.restore();
    // keep the light beam below the core untouched
    oc.globalCompositeOperation = 'destination-out';
    const bx = mx(g.beam) - cx + lx, bw = 26 * fit.s;
    const bgm = oc.createLinearGradient(bx - bw, 0, bx + bw, 0);
    bgm.addColorStop(0, 'rgba(0,0,0,0)'); bgm.addColorStop(0.5, 'rgba(0,0,0,1)'); bgm.addColorStop(1, 'rgba(0,0,0,0)');
    oc.fillStyle = bgm; oc.fillRect(bx - bw, ly + 6 * fit.s, bw * 2, h);
    ctx.drawImage(offscreen, cx - lx, cy - ly);
    const pulse = 0.35 + 0.2 * Math.sin(t * 1.3);
    ctx.globalCompositeOperation = 'lighter';
    glow(cx, cy, 70 * fit.s, '255,210,240', pulse);
    ctx.globalCompositeOperation = 'source-over';
  }
  function drawPorings(dt) {
    const list = porings.map((o) => ({ o, sprite: img(UI + sceneKey + '-' + variant + '-poring-' + o.i + '.png'), patch: img(UI + sceneKey + '-' + variant + '-poring-' + o.i + '-patch.png') }));
    if (!list.length || list.some((e) => !e.sprite || !e.patch)) return;
    for (const { o, patch } of list) ctx.drawImage(patch, mx(o.px), my(o.py), o.pw * fit.s, o.ph * fit.s);
    for (const { o, sprite } of list) {
      o.next -= dt;
      if (o.boing < 0 && o.next <= 0) o.boing = 0;
      let sy = 1 + 0.03 * Math.sin(t * 2.6 + o.phase), rot = 0, lift = 0;
      if (o.boing >= 0) {
        o.boing += dt / 1.25;
        const p = o.boing;
        if (p >= 1) { o.boing = -1; o.next = rnd(1.5, calm() ? 7 : 4.5); }
        else if (p < 0.12) sy -= 0.16 * Math.sin((p / 0.12) * Math.PI / 2);            // crouch
        else if (p < 0.5) { const q = (p - 0.12) / 0.38; lift = Math.sin(q * Math.PI) * 0.32; sy += 0.1 * Math.cos(q * Math.PI); } // hop
        else { const q = (p - 0.5) / 0.5, e = Math.exp(-4 * q); sy += 0.2 * e * Math.sin(2 * Math.PI * 2.2 * q + Math.PI); rot = 0.08 * e * Math.sin(2 * Math.PI * 1.5 * q + o.phase); } // land & jiggle
      }
      const sx = 1 - 0.6 * (sy - 1);
      const bx = mx(o.x + o.w / 2), by = my(o.y + o.h) - lift * o.h * fit.s;
      ctx.save(); ctx.translate(bx, by); ctx.rotate(rot); ctx.scale(sx, sy);
      ctx.drawImage(sprite, (-o.w / 2) * fit.s, -o.h * fit.s, o.w * fit.s, o.h * fit.s);
      ctx.restore();
    }
  }
  function drawGlass(o, dt) {
    const tint = o.cfg.tint, D = Math.hypot(W, H);
    ctx.save(); ctx.globalCompositeOperation = 'screen';
    // corner light leak (window edge catching light)
    const leakA = 0.28 + 0.1 * Math.sin(t * 0.5);
    let g = ctx.createRadialGradient(W, 0, 0, W, 0, D * 0.55);
    g.addColorStop(0, 'rgba(' + tint + ',' + leakA.toFixed(3) + ')'); g.addColorStop(0.5, 'rgba(' + tint + ',' + (leakA * 0.3).toFixed(3) + ')'); g.addColorStop(1, 'rgba(' + tint + ',0)');
    ctx.fillStyle = g; ctx.fillRect(0, 0, W, H);
    g = ctx.createRadialGradient(0, H, 0, 0, H, D * 0.35);
    g.addColorStop(0, 'rgba(255,190,150,' + (leakA * 0.6).toFixed(3) + ')'); g.addColorStop(1, 'rgba(255,190,150,0)');
    ctx.fillStyle = g; ctx.fillRect(0, 0, W, H);
    // fixed faint window reflection streaks (top-left)
    ctx.translate(0, 0); ctx.rotate(-0.55);
    for (const [off, wid, a] of [[0.08, 0.05, 0.12], [0.16, 0.015, 0.16], [0.21, 0.008, 0.14], [0.26, 0.03, 0.08]]) {
      const x = D * off - D * 0.1;
      g = ctx.createLinearGradient(x, 0, x + D * wid, 0);
      g.addColorStop(0, 'rgba(255,255,255,0)'); g.addColorStop(0.5, 'rgba(255,255,255,' + (a * (0.8 + 0.2 * Math.sin(t * 0.7 + off * 20))).toFixed(3) + ')'); g.addColorStop(1, 'rgba(255,255,255,0)');
      ctx.fillStyle = g; ctx.fillRect(x, -D, D * wid, D * 3);
    }
    ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
    // steady glare resting on the glass: prismatic bands that breathe and drift slightly
    const breathe = 0.82 + 0.18 * Math.sin(t * 0.45);
    const drift = Math.sin(t * 0.12) * D * 0.02;
    ctx.translate(W / 2, H / 2); ctx.rotate(0.62); ctx.translate(-W / 2, -H / 2);
    const band = (x, w, rgb, a) => {
      const gg = ctx.createLinearGradient(x - w, 0, x + w, 0);
      gg.addColorStop(0, 'rgba(' + rgb + ',0)'); gg.addColorStop(0.5, 'rgba(' + rgb + ',' + (a * breathe).toFixed(3) + ')'); gg.addColorStop(1, 'rgba(' + rgb + ',0)');
      ctx.fillStyle = gg; ctx.fillRect(x - w, -D, w * 2, D * 3);
    };
    const w = D * 0.06;
    for (const [pos, scale, strength] of [[0.14, 1.15, 1.9], [0.5, 0.55, 1.2], [0.84, 0.85, 1.6]]) {
      const cx = W * pos + drift * (pos < 0.5 ? 1 : -1);
      band(cx - w * scale * 0.6, w * scale * 0.35, '255,90,130', 0.13 * strength);
      band(cx, w * scale, '255,255,255', 0.2 * strength);
      band(cx + w * scale * 0.6, w * scale * 0.35, '90,200,255', 0.13 * strength);
      band(cx + w * scale * 2.2, w * scale * 0.16, '255,255,255', 0.2 * strength * (0.7 + 0.3 * Math.sin(t * 0.8 + pos * 9)));
      band(cx + w * scale * 2.5, w * scale * 0.1, '170,120,255', 0.12 * strength);
    }
    ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
    ctx.restore();
  }
  function drawOrb(o, dt) {
    o.p += dt * o.s; o.x += o.vx * dt; o.y += o.vy * dt;
    if (o.x < -o.r) o.x = W + o.r; if (o.x > W + o.r) o.x = -o.r;
    if (o.y < -o.r) o.y = H + o.r; if (o.y > H + o.r) o.y = -o.r;
    const a = 0.2 + 0.14 * (0.5 + 0.5 * Math.sin(o.p * 2));
    ctx.save(); ctx.globalCompositeOperation = 'screen';
    const g = ctx.createRadialGradient(o.x, o.y, o.r * 0.2, o.x, o.y, o.r);
    g.addColorStop(0, 'rgba(' + o.rgb + ',' + (a * 0.55).toFixed(3) + ')');
    g.addColorStop(0.82, 'rgba(' + o.rgb + ',' + (a * 0.8).toFixed(3) + ')');
    g.addColorStop(0.92, 'rgba(255,255,255,' + (a * 1.3).toFixed(3) + ')');
    g.addColorStop(1, 'rgba(' + o.rgb + ',0)');
    ctx.fillStyle = g; ctx.beginPath();
    for (let i = 0; i < 6; i++) { const ang = i * Math.PI / 3 + 0.3, x = o.x + Math.cos(ang) * o.r, y = o.y + Math.sin(ang) * o.r; i ? ctx.lineTo(x, y) : ctx.moveTo(x, y); }
    ctx.closePath(); ctx.fill(); ctx.restore();
  }
  function drawSun(o) {
    const sx = mx(o.at[0]), sy = my(o.at[1]);
    const L = Math.hypot(W, H);
    ctx.save(); ctx.globalCompositeOperation = 'lighter';
    ctx.translate(sx, sy);
    for (let i = 0; i < 14; i++) {
      const a = (i / 14) * Math.PI * 2 + t * 0.04 + Math.sin(t * 0.3 + i) * 0.05;
      const alpha = 0.05 + 0.05 * (0.5 + 0.5 * Math.sin(t * 0.9 + i * 1.7));
      const g = ctx.createLinearGradient(0, 0, Math.cos(a) * L, Math.sin(a) * L);
      g.addColorStop(0, 'rgba(255,230,170,' + alpha.toFixed(3) + ')'); g.addColorStop(0.6, 'rgba(255,200,170,0)');
      ctx.fillStyle = g; ctx.beginPath(); ctx.moveTo(0, 0);
      ctx.arc(0, 0, L, a - 0.04, a + 0.04); ctx.closePath(); ctx.fill();
    }
    ctx.restore();
    ctx.globalCompositeOperation = 'lighter';
    glow(sx, sy, 150 * fit.s * (1 + 0.08 * Math.sin(t * 1.1)), '255,225,160', 0.35);
    // lens flare ghosts along the sun → screen centre axis
    const dx = W / 2 - sx, dy = H / 2 - sy;
    const ghosts = [[0.35, 26, '255,170,210', 0.16], [0.65, 14, '170,220,255', 0.2], [1.05, 44, '200,170,255', 0.12], [1.35, 20, '255,230,160', 0.18], [1.7, 70, '160,255,220', 0.08]];
    for (const [k, r, rgb, a] of ghosts) {
      const px = sx + dx * k, py = sy + dy * k, pa = a * (0.75 + 0.25 * Math.sin(t * 0.8 + k * 3));
      glow(px, py, r * (mobile ? 0.7 : 1) * (W / 1600 + 0.4), rgb, pa);
      ctx.strokeStyle = 'rgba(' + rgb + ',' + (pa * 0.9).toFixed(3) + ')'; ctx.lineWidth = 1.2;
      ctx.beginPath(); ctx.arc(px, py, r * 0.8 * (W / 1600 + 0.4), 0, 6.283); ctx.stroke();
    }
    ctx.globalCompositeOperation = 'source-over';
  }
  function drawRainbow(o, dt) {
    o.clock -= dt;
    const cycle = 11, sweep = 2.6, hold = 2.2, fade = 1.8;
    if (o.clock > 0) return;
    const age = -o.clock;
    if (age > sweep + hold + fade) { o.clock = cycle - (sweep + hold + fade); return; }
    const reveal = Math.min(1, age / sweep), a = age > sweep + hold ? 1 - (age - sweep - hold) / fade : 1;
    const cx = W * 0.5, cy = H * (variant === 'tall' ? 0.72 : 1.05), R = Math.max(W, H) * (variant === 'tall' ? 0.55 : 0.62);
    const colors = ['255,80,80', '255,160,60', '255,235,90', '90,220,120', '80,170,255', '120,110,255', '190,110,255'];
    const bw = Math.max(5, R * 0.018);
    ctx.save(); ctx.globalCompositeOperation = 'screen'; ctx.lineWidth = bw;
    colors.forEach((c, i) => {
      ctx.strokeStyle = 'rgba(' + c + ',' + (0.3 * a).toFixed(3) + ')';
      ctx.beginPath(); ctx.arc(cx, cy, R - i * bw, Math.PI, Math.PI + Math.PI * reveal); ctx.stroke();
    });
    if (reveal < 1) {
      const ang = Math.PI + Math.PI * reveal, hx = cx + Math.cos(ang) * (R - bw * 3), hy = cy + Math.sin(ang) * (R - bw * 3);
      ctx.globalCompositeOperation = 'lighter'; glow(hx, hy, bw * 6, '255,255,255', 0.5);
    }
    ctx.restore();
  }
  function drawFall(o) {
    const [x0, y0, x1, y1] = o.r;
    const X = mx(x0), Y = my(y0), w = (x1 - x0) * fit.s, h = (y1 - y0) * fit.s;
    ctx.save(); ctx.beginPath(); ctx.rect(X, Y, w, h); ctx.clip();
    ctx.globalCompositeOperation = 'lighter';
    const cols = Math.max(3, Math.round(w / 5));
    for (let c = 0; c < cols; c++) {
      const cx = X + ((c + 0.5) / cols) * w;
      const seed = o.seed + c * 7.13;
      const len = 10 + (seed * 13) % 18, gap = 8 + (seed * 7) % 14, speed = 120 + (seed * 31) % 90;
      ctx.setLineDash([len * fit.s * 1.6, gap * fit.s * 1.6]);
      ctx.lineDashOffset = -(t * speed * fit.s * 1.6 + seed * 40);
      ctx.strokeStyle = 'rgba(235,248,255,' + (0.28 + 0.15 * Math.sin(seed)).toFixed(3) + ')';
      ctx.lineWidth = Math.max(1, w / cols * 0.7);
      ctx.beginPath(); ctx.moveTo(cx, Y); ctx.lineTo(cx, Y + h); ctx.stroke();
    }
    ctx.setLineDash([]);
    ctx.restore();
    ctx.globalCompositeOperation = 'lighter';
    glow(X + w / 2, Y + h, w * 1.1, '255,255,255', 0.2 + 0.08 * Math.sin(t * 3 + o.seed));
    ctx.globalCompositeOperation = 'source-over';
  }
  function drawDrop(o, dt) {
    const bg = img(bgSrc());
    if (o.hold > 0) o.hold -= dt; else { o.v = Math.min(o.v + dt * rnd(60, 220), 260); if (Math.random() < 0.02) o.v *= 0.2; }
    o.y += o.v * dt; o.x += Math.sin(o.y * 0.05) * 0.2;
    if (o.v > 20 && Math.random() < 0.25) parts.push({ kind: 'dot', x: o.x + rnd(-1, 1), y: o.y - o.r, r: rnd(0.8, 1.8), a: 0.55, life: rnd(2, 5) });
    if (o.y - o.r > H) { respawn(o); return; }
    const r = o.r;
    if (bg) {
      ctx.save(); ctx.beginPath(); ctx.ellipse(o.x, o.y, r, r * 1.1, 0, 0, 6.283); ctx.clip();
      ctx.translate(o.x, o.y); ctx.scale(-0.28, -0.28); ctx.translate(-o.x, -o.y);
      ctx.drawImage(bg, fit.ox, fit.oy, fit.iw * fit.s, fit.ih * fit.s);
      ctx.restore();
    }
    ctx.strokeStyle = 'rgba(15,25,40,0.55)'; ctx.lineWidth = 1.4;
    ctx.beginPath(); ctx.ellipse(o.x, o.y, r, r * 1.1, 0, 0, 6.283); ctx.stroke();
    ctx.fillStyle = 'rgba(255,255,255,0.75)';
    ctx.beginPath(); ctx.ellipse(o.x - r * 0.35, o.y - r * 0.45, r * 0.22, r * 0.14, -0.6, 0, 6.283); ctx.fill();
  }

  function draw(dt) {
    ctx.clearRect(0, 0, W + 1, H + 1); // the canvas rounds W * dpr up: a last column only half cleared piled up into a white line at the screen's edge
    drawPorings(dt);
    if (scene?.glass) { ctx.fillStyle = 'rgba(205,220,235,0.12)'; ctx.fillRect(0, 0, W, H); }
    for (let i = 0; i < parts.length; i++) {
      const o = parts[i];
      switch (o.kind) {
        case 'star': {
          const w = 0.5 + 0.5 * Math.sin(t * o.s + o.p);
          ctx.fillStyle = 'rgba(255,255,240,' + (0.1 + 0.9 * w * w).toFixed(3) + ')';
          ctx.beginPath(); ctx.arc(o.x, o.y, o.r, 0, 6.283); ctx.fill();
          break;
        }
        case 'flareStar': {
          const w = Math.pow(0.5 + 0.5 * Math.sin(t * o.s + o.p), 3);
          if (w < 0.03) break;
          const r = o.r * (0.6 + w);
          ctx.globalCompositeOperation = 'lighter';
          glow(o.x, o.y, r * 1.2, '220,200,255', 0.6 * w);
          ctx.strokeStyle = 'rgba(255,255,255,' + (0.9 * w).toFixed(3) + ')'; ctx.lineWidth = 1.2;
          ctx.beginPath(); ctx.moveTo(o.x - r * 2, o.y); ctx.lineTo(o.x + r * 2, o.y); ctx.moveTo(o.x, o.y - r * 2); ctx.lineTo(o.x, o.y + r * 2); ctx.stroke();
          ctx.globalCompositeOperation = 'source-over';
          break;
        }
        case 'firefly': case 'mote': {
          o.p += dt; o.x += (o.vx + Math.sin(o.p * 0.7) * 12) * dt; o.y += (o.vy + Math.cos(o.p * 0.9) * 8) * dt;
          if (o.y < -10) o.y = H + 10; if (o.y > H + 10) o.y = H * 0.45;
          if (o.x < -10) o.x = W + 10; if (o.x > W + 10) o.x = -10;
          const a = 0.3 + 0.7 * Math.pow(0.5 + 0.5 * Math.sin(o.p * 2.1), 2);
          const rgb = o.kind === 'firefly' ? '210,255,150' : o.rgb;
          ctx.globalCompositeOperation = 'lighter';
          glow(o.x, o.y, o.r * (o.kind === 'firefly' ? 7 : 5), rgb, a);
          if (o.kind === 'firefly') glow(o.x, o.y, o.r * 1.4, '255,255,230', a);
          ctx.globalCompositeOperation = 'source-over';
          break;
        }
        case 'sparkle': case 'glint': {
          const w = 0.5 + 0.5 * Math.sin(t * (o.s || 1.7) * 2 + o.p);
          const a = Math.pow(w, 5) * 0.95;
          if (a < 0.02) break;
          const r = o.r * (0.6 + w * 0.7);
          ctx.strokeStyle = 'rgba(255,255,255,' + a.toFixed(3) + ')'; ctx.lineWidth = 1.2;
          ctx.beginPath(); ctx.moveTo(o.x - r, o.y); ctx.lineTo(o.x + r, o.y); ctx.moveTo(o.x, o.y - r); ctx.lineTo(o.x, o.y + r); ctx.stroke();
          break;
        }
        case 'petal': case 'leaf': case 'maple': {
          o.p += dt; o.rot += o.vr * dt;
          o.x += (o.vx + Math.sin(o.p * 1.3) * 26) * dt; o.y += o.vy * dt;
          if (o.y > H + 30 || o.x > W + 40 || o.x < -80) respawn(o);
          ctx.save(); ctx.translate(o.x, o.y); ctx.rotate(o.rot);
          ctx.scale(Math.cos(o.p * (o.flip || 2.4)) * 0.8 + 0.2 * Math.sign(Math.cos(o.p * (o.flip || 2.4)) || 1), 1);
          ctx.fillStyle = o.color; ctx.globalAlpha = 0.92;
          if (o.kind === 'maple') { maplePath(o.r); ctx.fill(); ctx.strokeStyle = 'rgba(90,20,10,0.35)'; ctx.lineWidth = 0.8; ctx.beginPath(); ctx.moveTo(0, 0); ctx.lineTo(0, o.r * 1.1); ctx.stroke(); }
          else if (o.kind === 'petal') { ctx.beginPath(); ctx.ellipse(0, 0, o.r, o.r * 0.62, 0, 0, 6.283); ctx.fill(); }
          else { ctx.beginPath(); ctx.moveTo(0, -o.r); ctx.quadraticCurveTo(o.r, 0, 0, o.r); ctx.quadraticCurveTo(-o.r, 0, 0, -o.r); ctx.fill(); }
          ctx.restore();
          break;
        }
        case 'snow': {
          o.p += dt; o.y += o.vy * dt; o.x += (Math.sin(o.p + o.r) * 18 + Math.sin(t * 0.4) * 22) * dt;
          if (o.y > H + 6) respawn(o);
          ctx.fillStyle = 'rgba(255,255,255,' + Math.min(1, 0.55 + o.r * 0.15).toFixed(3) + ')';
          ctx.beginPath(); ctx.arc(o.x, o.y, o.r, 0, 6.283); ctx.fill();
          break;
        }
        case 'bokeh': {
          o.p += dt; o.y += o.vy * dt; o.x += (Math.sin(o.p) * 25 + Math.sin(t * 0.4) * 30) * dt;
          if (o.y > H + 20) respawn(o);
          glow(o.x, o.y, o.r, '255,255,255', 0.55);
          break;
        }
        case 'rain': {
          o.y += o.v * dt; o.x += o.v * 0.16 * dt;
          if (o.y > H + 20) respawn(o);
          ctx.strokeStyle = 'rgba(215,228,242,0.4)'; ctx.lineWidth = 1;
          ctx.beginPath(); ctx.moveTo(o.x, o.y); ctx.lineTo(o.x - o.l * 0.16, o.y - o.l); ctx.stroke();
          break;
        }
        case 'dot': {
          if (o.life !== undefined) { o.life -= dt; if (o.life <= 0) { parts.splice(i, 1); i--; break; } }
          ctx.fillStyle = 'rgba(235,245,255,' + o.a.toFixed(3) + ')';
          ctx.beginPath(); ctx.arc(o.x, o.y, o.r, 0, 6.283); ctx.fill();
          ctx.fillStyle = 'rgba(30,40,55,' + (o.a * 0.35).toFixed(3) + ')';
          ctx.beginPath(); ctx.arc(o.x + o.r * 0.3, o.y + o.r * 0.4, o.r * 0.6, 0, 6.283); ctx.fill();
          break;
        }
        case 'drop': drawDrop(o, dt); break;
        case 'bird': {
          o.p += dt * 8; o.x += o.v * o.dir * dt; o.y += Math.sin(o.p * 0.2) * 5 * dt;
          if (o.x > W + 40 || o.x < -40) respawn(o);
          const f = Math.sin(o.p) * o.s * 0.7;
          ctx.strokeStyle = 'rgba(255,255,255,0.9)'; ctx.lineWidth = 1.6;
          ctx.beginPath(); ctx.moveTo(o.x - o.s, o.y - f); ctx.quadraticCurveTo(o.x - o.s * 0.4, o.y - f * 0.2, o.x, o.y);
          ctx.quadraticCurveTo(o.x + o.s * 0.4, o.y - f * 0.2, o.x + o.s, o.y - f); ctx.stroke();
          break;
        }
        case 'cloud': case 'mist': case 'shadow': {
          o.x += o.v * dt; if (o.x > W + 20) respawn(o);
          const h = o.kind === 'shadow' ? o.w * 0.35 : o.w * 0.18;
          const g = ctx.createRadialGradient(o.x + o.w / 2, o.y, 0, o.x + o.w / 2, o.y, o.w / 2);
          const c = o.kind === 'shadow' ? '20,40,30,0.16' : '255,255,255,' + o.a;
          g.addColorStop(0, 'rgba(' + c + ')'); g.addColorStop(1, 'rgba(' + c.replace(/[\d.]+$/, '0') + ')');
          ctx.save(); ctx.translate(o.x + o.w / 2, o.y); ctx.scale(1, h / (o.w / 2)); ctx.translate(-(o.x + o.w / 2), -o.y);
          ctx.fillStyle = g; ctx.fillRect(o.x, o.y - o.w / 2, o.w, o.w); ctx.restore();
          break;
        }
        case 'aurora': {
          ctx.globalCompositeOperation = 'lighter';
          for (let band = 0; band < 3; band++) {
            ctx.beginPath();
            for (let x = 0; x <= W; x += 20) {
              const y = H * (0.1 + band * 0.07) + Math.sin(x / W * 5 + t * 0.5 + band) * H * 0.045 + Math.sin(x / W * 11 - t * 0.7) * H * 0.015;
              x ? ctx.lineTo(x, y) : ctx.moveTo(x, y);
            }
            ctx.strokeStyle = 'rgba(' + (band === 2 ? '170,120,255' : '110,255,190') + ',' + (0.06 + 0.05 * Math.sin(t * 0.8 + band * 2)).toFixed(3) + ')';
            ctx.lineWidth = H * 0.055; ctx.lineCap = 'round'; ctx.stroke();
          }
          ctx.globalCompositeOperation = 'source-over';
          break;
        }
        case 'pillar': {
          const a = 0.14 + 0.1 * Math.sin(t * 1.6);
          const cx = mx(variant === 'tall' ? 493 : 885), g = ctx.createLinearGradient(cx - 45, 0, cx + 45, 0);
          g.addColorStop(0, 'rgba(180,230,255,0)'); g.addColorStop(0.5, 'rgba(220,245,255,' + a.toFixed(3) + ')'); g.addColorStop(1, 'rgba(180,230,255,0)');
          ctx.globalCompositeOperation = 'lighter'; ctx.fillStyle = g; ctx.fillRect(cx - 45, 0, 90, my(variant === 'tall' ? 560 : 500));
          ctx.globalCompositeOperation = 'source-over';
          break;
        }
        case 'shootCtl': {
          o.next -= dt;
          if (o.next <= 0) {
            const [a, b] = o.cfg.every;
            o.next = rnd(a, b) * (calm() ? 2 : 1);
            const dir = Math.random() < 0.7 ? -1 : 1;
            parts.push({ kind: 'shoot', dir, x: rnd(W * 0.15, W * 0.95), y: rnd(0, H * 0.3), life: 0, dur: rnd(0.8, 1.4), len: rnd(180, 320) * (mobile ? 0.6 : 1), dist: rnd(380, 620) * (mobile ? 0.6 : 1), bright: o.cfg.bright });
          }
          break;
        }
        case 'shoot': {
          o.life += dt; const k = o.life / o.dur;
          if (k >= 1) { parts.splice(i, 1); i--; break; }
          const ang = Math.atan2(0.45, o.dir), ux = Math.cos(ang), uy = Math.sin(ang);
          const hx = o.x + ux * o.dist * k, hy = o.y + uy * o.dist * k, a = Math.sin(k * Math.PI) * o.bright;
          const g = ctx.createLinearGradient(hx, hy, hx - ux * o.len, hy - uy * o.len);
          g.addColorStop(0, 'rgba(255,255,255,' + Math.min(1, a).toFixed(3) + ')'); g.addColorStop(0.3, 'rgba(190,220,255,' + (a * 0.5).toFixed(3) + ')'); g.addColorStop(1, 'rgba(255,255,255,0)');
          ctx.globalCompositeOperation = 'lighter';
          ctx.strokeStyle = g; ctx.lineWidth = 2.4; ctx.lineCap = 'round'; ctx.beginPath(); ctx.moveTo(hx, hy); ctx.lineTo(hx - ux * o.len, hy - uy * o.len); ctx.stroke();
          glow(hx, hy, 12, '230,240,255', Math.min(1, a));
          ctx.globalCompositeOperation = 'source-over';
          break;
        }
        case 'galaxy': drawGalaxy(o); break;
        case 'glassCtl': drawGlass(o, dt); break;
        case 'orb': drawOrb(o, dt); break;
        case 'sun': drawSun(o); break;
        case 'rainbow': drawRainbow(o, dt); break;
        case 'fall': drawFall(o); break;
      }
    }
  }
  function visible() { return !document.hidden && !auth.classList.contains('hidden') && auth.getClientRects().length > 0; }
  function frame(now) {
    raf = 0;
    if (!scene || !visible()) return;
    raf = requestAnimationFrame(frame);
    const minStep = mobile ? 1000 / 30 : 1000 / 60;
    if (last && now - last < minStep - 1) return;
    const dt = Math.min(0.05, last ? (now - last) / 1000 : 0.016) * (calm() ? 0.8 : 1);
    last = now; t += dt;
    draw(dt);
    canvas.painted?.(now); // liquid-login.mjs: the glass over this layer redraws at this layer's pace
  }
  function start() { if (pageLoaded && !raf && scene && visible()) { last = 0; raf = requestAnimationFrame(frame); } }
  function stop() { if (raf) cancelAnimationFrame(raf); raf = 0; }
  let calmState = calm();
  function preload() {
    if (!pageLoaded || !scene) return;
    img(bgSrc());
    porings.forEach((p) => { img(UI + sceneKey + '-' + variant + '-poring-' + p.i + '.png'); img(UI + sceneKey + '-' + variant + '-poring-' + p.i + '-patch.png'); });
  }
  function sync() {
    const key = [...auth.classList].find((c) => SCENES[c]) || '';
    const next = key ? SCENES[key] : null;
    if (next !== scene || calmState !== calm()) { scene = next; sceneKey = key; calmState = calm(); build(); preload(); ctx.clearRect(0, 0, W, H); }
    // G8L-211 mem-budget E：登入畫面收起（進遊戲）時放掉畫布的像素（手機約 2.4 MB，進遊戲後一直留著）；再出現時照 resize() 的尺寸補回，粒子不重建
    const away = !document.hidden && !visible();
    if (away && canvas.width) { canvas.width = canvas.height = 0; if (offscreen) offscreen.width = offscreen.height = 0; }
    else if (!away && !canvas.width && visible()) { canvas.width = Math.round(W * dpr); canvas.height = Math.round(H * dpr); ctx.setTransform(dpr, 0, 0, dpr, 0, 0); }
    scene && visible() ? start() : stop();
  }
  resize();
  if (!pageLoaded) addEventListener('load', () => { pageLoaded = true; preload(); start(); }, { once: true });
  addEventListener('resize', () => { resize(); preload(); sync(); }, { passive: true });
  document.addEventListener('visibilitychange', sync);
  reduce?.addEventListener?.('change', sync);
  new MutationObserver(sync).observe(auth, { attributes: true, attributeFilter: ['class', 'style', 'hidden'] });
  sync();
})();
