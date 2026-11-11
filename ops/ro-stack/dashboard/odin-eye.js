// G8L-211 奧丁之眼 MVP（Web 前端，只讀本頁已有的 state，不新增請求、串流事件或欄位）。
// 效果與參數直接移植使用者定案的原型 g211-odin-eye-ui/shatter-v8.html（SPEC 10/28 v8～v10）：
// 右上角震波＋水波、LOG 黑底沿邊界崩解露出約四成、重力波隆起（只有柔光沒有亮線）、
// 垂直光束（呼吸柔光柱＋呼吸盧恩）、三色呼吸主題、碰到光束的字被拉走並分解成粒子、關閉反向復原。
// 邊界與高度場只在開啟（或 LOG 尺寸改變）時算一次；沒開眼時不跑 rAF、不掛觀察者。
(function attachOdinEye(root) {
  'use strict';
  const TAU = Math.PI * 2;
  const D = { x: 0, y: -1 }; // 光束垂直向上（90°）
  const NV = { x: 1, y: 0 };
  const TH = [
    { halo: [255, 196, 90], fringe: [255, 230, 150], core: [255, 248, 225], rune: [255, 214, 130] },
    { halo: [110, 230, 240], fringe: [220, 214, 196], core: [240, 250, 250], rune: [140, 240, 255] },
    { halo: [90, 190, 255], fringe: [200, 220, 255], core: [235, 248, 255], rune: [140, 220, 255] },
  ];
  const RUNES = 'ᚠᚢᚦᚨᚱᚲᚷᚹᚺᚾᛁᛃᛇᛈᛉᛊᛏᛒᛖᛗᛚᛜᛞᛟ';
  const RF = '"Segoe UI Historic","Noto Sans Runic",serif';
  const PROTO_TOP = 326; // 原型 LOG 內容頂端的畫布 y；保留同一相位，讓 390 寬時邊界與原型一致
  const CS = 24, RW_L = 34, RW_G = 52, FLOOR = -0.75, ZM = 2, CELL = 6, FEET = 18, DUR = 1600;
  const SCENE_STAGE = { pxPerCell: 35 / ZM, feet: FEET };
  const STORAGE_KEY = 'ghostIsland.odinEye.open';
  const KILL_LINE = /^\[擊倒\]/;
  const sm = (x) => (x <= 0 ? 0 : x >= 1 ? 1 : x * x * (3 - 2 * x));
  const cl = (x, a, b) => Math.max(a, Math.min(b, x));
  const rnd = (s) => { s = Math.sin(s * 127.1 + 311.7) * 43758.5453; return s - Math.floor(s); };
  const pick = (a) => a[Math.floor(Math.random() * a.length)];

  // 三色呼吸主題：金鴉枝眼→符文石盤→星空符文，5 秒一輪（吸氣變亮、吐氣換色）。
  function theme(t) {
    const cyc = t / 5000, i = Math.floor(cyc) % 3, fr = cyc - Math.floor(cyc), f = sm((fr - 0.55) / 0.4);
    const breath = 0.5 - 0.5 * Math.cos(cyc * TAU), th = { breath };
    for (const k of ['halo', 'fringe', 'core', 'rune'])
      th[k] = [0, 1, 2].map((j) => {
        const v = TH[i][k][j] + (TH[(i + 1) % 3][k][j] - TH[i][k][j]) * f;
        return Math.min(255, v * (0.82 + 0.18 * breath) + (255 - v) * 0.1 * breath) | 0;
      }).join(',');
    return th;
  }

  // 邊界、碎片、光束基點與高度場。座標＝#log 外框的 CSS px，原點左上、崩解中心在右上角。
  // 距離場用 q（≥2）px 一格計算（約 6 萬格內），之後盒模糊＋平滑放大，與原型逐 px 的結果肉眼相同；公式仍以 px 為單位。
  function buildField(width, height) {
    const W = Math.max(8, Math.round(width)), H = Math.max(8, Math.round(height));
    const corner = { x: W, y: 0 };
    const P1 = { x: W * 0.1, y: 0 }, P2 = { x: W, y: H * 0.9 };
    const LX = P2.x - P1.x, LY = P2.y - P1.y, LL = Math.hypot(LX, LY);
    const rawSd = (x, y) => (LX * (y - P1.y) - LY * (x - P1.x)) / LL;
    const SGN = rawSd(corner.x, corner.y) < 0 ? 1 : -1;
    const S = (x, y) => { const yy = y + PROTO_TOP; return SGN * rawSd(x, y) + 14 * Math.sin(x * 0.045 + 1.3) + 9 * Math.sin(yy * 0.07 + 0.4) + 6 * Math.sin((x + yy) * 0.13); };
    // 碎片：抖動網格三角化
    const cols = Math.ceil(W / CS), rows = Math.ceil(H / CS), V = [];
    for (let j = 0; j <= rows; j++)
      for (let i = 0; i <= cols; i++) {
        let x = Math.min(W, i * CS), y = j * CS;
        if (i > 0 && i < cols) x += (rnd(i * 7 + j * 13) - 0.5) * CS * 0.75;
        if (j > 0 && j < rows) y += (rnd(i * 11 + j * 5 + 3) - 0.5) * CS * 0.75;
        V.push([x, Math.min(y, H)]);
      }
    const vi = (i, j) => j * (cols + 1) + i, shards = [], edgeMap = new Map();
    let areaRev = 0, areaAll = 0;
    for (let j = 0; j < rows; j++)
      for (let i = 0; i < cols; i++) {
        const a = vi(i, j), b = vi(i + 1, j), c = vi(i + 1, j + 1), d = vi(i, j + 1);
        const tris = rnd(i * 3 + j * 17) < 0.5 ? [[a, b, c], [a, c, d]] : [[a, b, d], [b, c, d]];
        for (const tr of tris) {
          const p = tr.map((k) => V[k]), cx = (p[0][0] + p[1][0] + p[2][0]) / 3, cy = (p[0][1] + p[1][1] + p[2][1]) / 3;
          const ar = Math.abs((p[1][0] - p[0][0]) * (p[2][1] - p[0][1]) - (p[2][0] - p[0][0]) * (p[1][1] - p[0][1])) / 2;
          const s = { p, cx, cy, rev: S(cx, cy) < 0, dist: Math.hypot(cx - corner.x, cy - corner.y), jit: rnd(cx * 0.31 + cy * 0.71) * 0.14, broken: false, idx: shards.length };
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
      const per = 2600 + rnd(k * 9) * 1800;
      beams.push({ x: best.mx, y: best.my, per, ph: rnd(k * 5 + 1) * per, len: 190 + rnd(k * 3) * 90, sw: rnd(k) * 6, I: 0, kick: -1e9 });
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
        HF[i] = d < 0 ? FLOOR + (1 - FLOOR) * Math.exp(-((d / RW_G) ** 2)) : Math.exp(-((d / RW_L) ** 2));
      }
    const tmp = new Float32Array(N), R = Math.max(1, Math.round(5 / q)); // 水平＋垂直盒模糊兩次，磨掉折角
    for (let pass = 0; pass < 2; pass++) {
      for (let y = 0; y < gh; y++) {
        let acc = 0;
        for (let x = -R; x <= R; x++) acc += HF[y * gw + cl(x, 0, gw - 1)];
        for (let x = 0; x < gw; x++) { tmp[y * gw + x] = acc / (2 * R + 1); acc += HF[y * gw + cl(x + R + 1, 0, gw - 1)] - HF[y * gw + cl(x - R, 0, gw - 1)]; }
      }
      for (let x = 0; x < gw; x++) {
        let acc = 0;
        for (let y = -R; y <= R; y++) acc += tmp[cl(y, 0, gh - 1) * gw + x];
        for (let y = 0; y < gh; y++) { HF[y * gw + x] = acc / (2 * R + 1); acc += tmp[cl(y + R + 1, 0, gh - 1) * gw + x] - tmp[cl(y - R, 0, gh - 1) * gw + x]; }
      }
    }
    // 看得到的谷底平台（扣掉下坡牆面）的重心＝主角的位置
    let ax = 0, ay = 0, n = 0, minX = W, minY = H, maxX = 0, maxY = 0;
    for (let y = 0; y < gh; y++)
      for (let x = 0; x < gw; x++) {
        const i = y * gw + x;
        if (!SIDE[i] || (HF[i] - FLOOR) / (1 - FLOOR) >= 0.55) continue;
        const px = (x + 0.5) * q, py = (y + 0.5) * q;
        ax += px; ay += py; n++;
        minX = Math.min(minX, px); minY = Math.min(minY, py); maxX = Math.max(maxX, px); maxY = Math.max(maxY, py);
      }
    const win = n ? { x: ax / n, y: ay / n, minX, minY, maxX, maxY } : { x: W * 0.75, y: H * 0.25, minX: W / 2, minY: 0, maxX: W, maxY: H / 2 };
    return { W, H, q, gw, gh, S, corner, shards, revShards, bEdges, beams, maxDist, speed, collapseMs, revealRatio: areaAll ? areaRev / areaAll : 0, HF, DF, SIDE, win };
  }

  // 四張固定貼圖（牆面材質、陰影、受光、柔光）與文字遮罩，開啟時算一次。
  function buildTextures(field, makeCanvas) {
    const { gw, gh, q, HF, DF, SIDE } = field, out = {};
    const mk = (name) => { const c = makeCanvas(gw, gh), g = c?.getContext?.('2d'); if (!g) return null; out[name] = c; return [g, g.createImageData(gw, gh)]; };
    const parts = { hi: mk('ridgeHi'), sh: mk('ridgeSh'), wall: mk('wallTex'), glow: mk('glowTex') };
    if (!parts.hi || !parts.sh || !parts.wall || !parts.glow) return null;
    const Z = 26 / q, L = [-0.45, -0.6, 0.66], hi = parts.hi[1].data, sh = parts.sh[1].data, wa = parts.wall[1].data, gl = parts.glow[1].data; // 光從左上方
    for (let y = 1; y < gh - 1; y++)
      for (let x = 1; x < gw - 1; x++) {
        const i = y * gw + x, gx = (HF[i + 1] - HF[i - 1]) * 0.5 * Z, gy = (HF[i + gw] - HF[i - gw]) * 0.5 * Z;
        const lam = (-gx * L[0] - gy * L[1] + L[2]) / Math.hypot(gx, gy, 1) - L[2], d = DF[i];
        let a = Math.max(0, lam) * 0.45, b = Math.max(0, -lam) * 0.55;
        if (SIDE[i]) {
          const u = cl((HF[i] - FLOOR) / (1 - FLOOR), 0, 1); // 0＝谷底 1＝隆起頂
          if (u < 0.35) b = 0; // 谷底平台不加任何陰影
        }
        const g = 0.75 * Math.exp(-((d / 14) ** 2)) + 0.25 * Math.exp(-((d / 40) ** 2)); // 純光：沒有線，只是一團沿邊界的柔光
        gl[i * 4] = gl[i * 4 + 1] = gl[i * 4 + 2] = 255; gl[i * 4 + 3] = Math.min(255, g * 255);
        hi[i * 4] = hi[i * 4 + 1] = hi[i * 4 + 2] = 255; hi[i * 4 + 3] = Math.min(255, a * 255);
        sh[i * 4 + 3] = Math.min(255, b * 255);
      }
    // 下坡牆面：LOG 黑色材質往下延伸，到谷底變透明。含最外圈，否則面板邊緣留一條沒牆面的地圖。
    for (let i = 0; i < gw * gh; i++) if (SIDE[i]) { wa[i * 4] = 21; wa[i * 4 + 1] = 19; wa[i * 4 + 2] = 30; wa[i * 4 + 3] = 255 * Math.pow(cl((HF[i] - FLOOR) / (1 - FLOOR), 0, 1), 2.2); }
    for (const name of ['hi', 'sh', 'wall', 'glow']) parts[name][0].putImageData(parts[name][1], 0, 0);
    out.tint = makeCanvas(gw, gh);
    // 兩張獨立抗鋸齒遮罩不能當互補遮罩：原三角形向外搭接 2px 黑底，封住交界與頂點的次像素漏底。
    out.seam = makeCanvas(field.W, field.H);
    const seam = out.seam?.getContext?.('2d');
    if (seam) {
      seam.fillStyle = seam.strokeStyle = '#15131e'; seam.lineWidth = 4; seam.lineJoin = 'round';
      for (const s of field.revShards) {
        seam.beginPath(); seam.moveTo(s.p[0][0], s.p[0][1]); seam.lineTo(s.p[1][0], s.p[1][1]); seam.lineTo(s.p[2][0], s.p[2][1]); seam.closePath();
        seam.fill(); seam.stroke();
      }
      // 搭接是實心背板，不是第二張半透明遮罩；建置時把光柵邊緣覆蓋率固定為不透明。
      const pixels = seam.getImageData?.(0, 0, field.W, field.H);
      if (pixels?.data) {
        for (let i = 3; i < pixels.data.length; i += 4) if (pixels.data[i]) pixels.data[i] = 255;
        seam.putImageData(pixels, 0, 0);
      }
    }
    root.roOdinEyeSeam?.capWall(field, out, makeCanvas); // 牆面封邊在 odin-eye-seam.js
    // 文字遮罩：未崩的碎片＝看得到 LOG（黑底與文字），崩掉的碎片＝挖空露出遊戲畫面。
    const mask = makeCanvas(field.W, field.H), mg = mask?.getContext?.('2d');
    if (mg) {
      mg.fillStyle = mg.strokeStyle = '#000'; mg.lineWidth = 2; mg.lineJoin = 'round';
      shardPath(mg, field.shards.filter((s) => !s.rev));
      mg.fill(); mg.stroke();
      try { out.maskUrl = mask.toDataURL('image/png'); } catch { out.maskUrl = ''; }
    }
    return out;
  }

  function shardPath(ctx, list) {
    ctx.beginPath();
    for (const s of list) { ctx.moveTo(s.p[0][0], s.p[0][1]); ctx.lineTo(s.p[1][0], s.p[1][1]); ctx.lineTo(s.p[2][0], s.p[2][1]); ctx.closePath(); }
  }
  function beamIntensity(b, t) {
    const p = ((t + b.ph) % b.per) / b.per;
    let I = p < 0.3 ? Math.pow(Math.sin((p / 0.3) * Math.PI), 2) : 0;
    const kk = (t - b.kick) / 700;
    if (kk >= 0 && kk < 1) I = Math.max(I, Math.sin(kk * Math.PI));
    return I;
  }
  function rune(x, y, t, along) {
    const sp = along ? 40 + Math.random() * 30 : 10 + Math.random() * 12;
    return { x, y, vx: along ? D.x * sp : (Math.random() - 0.3) * 8, vy: along ? D.y * sp : -(14 + Math.random() * 16), sway: Math.random() * 6.28, born: t, life: 2000 + Math.random() * 1500, size: 12 + Math.random() * 6, peak: 0.6 + Math.random() * 0.3, g: pick(RUNES) };
  }
  function readStored(storage) { try { return storage?.getItem(STORAGE_KEY) === '1'; } catch { return false; } }
  function writeStored(storage, on) { try { storage?.setItem(STORAGE_KEY, on ? '1' : '0'); } catch { /* 無痕或停用儲存：只影響下次開頁是否記得 */ } }

  function mount(options = {}) {
    const doc = options.document ?? root.document;
    if (!doc) return null;
    const button = options.button ?? doc.getElementById?.('odinEyeToggle');
    const log = options.log ?? doc.getElementById?.('log');
    const win = options.window ?? log?.closest?.('.combat-window');
    if (!button || !log || !win) return null;
    const now = options.now ?? (() => root.performance?.now?.() ?? Date.now());
    const raf = options.requestAnimationFrame ?? root.requestAnimationFrame?.bind(root);
    const storage = options.storage !== undefined ? options.storage : (() => { try { return root.localStorage; } catch { return null; } })();
    const makeCanvas = options.makeCanvas ?? ((w, h) => { const c = doc.createElement('canvas'); c.width = Math.max(1, Math.ceil(w)); c.height = Math.max(1, Math.ceil(h)); return c; });
    const source = { live: options.live ?? (() => null), selfId: options.selfId ?? (() => null), observed: options.observed ?? (() => true), position: options.position ?? (() => null), sight: options.sight ?? (() => null), map: options.map ?? (() => null), hero: options.hero ?? (() => null) };
    const reduceMotion = () => { try { return Boolean(root.matchMedia?.('(prefers-reduced-motion: reduce)').matches); } catch { return false; } };
    const st = { opened: false, wanted: false, destroyed: false, sightAt: null, t0: -1e9, closeAt: null, field: null, tex: null, frame: null, under: null, over: null, fx: null, damage: null, damageSize: '', post: null, observer: null, resize: null, taken: [], flyers: [], dust: [], debris: [], runes: [], lastR: 0, lastKill: -1e9, heroAt: -1e9, hero: null, heroLoading: null, size: '', dpr: 1, frames: 0, mask: '', layout: { w: 0, h: 0, left: 0, top: 0 } };
    const ground = options.ground ?? root.roOdinGround?.create({ makeCanvas });
    let scene = null, timeline = null, damageActive = false, damageSince = Infinity, damageIdentity = '';
    if (options.timeline) void Promise.resolve(safe(options.timeline)).then(value => { timeline = value; }).catch(() => {});
    function resetDamageWindow() { damageActive = false; damageSince = Infinity; safe(options.clearDamage); }
    function syncDamageWindow() {
      const identity = safe(options.combatIdentity);
      const key = JSON.stringify([identity?.charId, identity?.session, identity?.heroId]);
      const active = !st.destroyed && st.opened && st.wanted && visible()
        && (!options.combatIdentity || (Number(identity?.charId) > 0 && Number(identity?.heroId) > 0));
      if (active !== damageActive || key !== damageIdentity) {
        resetDamageWindow(); damageActive = active; damageIdentity = key;
        if (active) damageSince = now();
      }
      return active;
    }
    // Numeric admission belongs to the shell, not the optional actor module.
    const syncActor = () => scene?.setActive(!st.destroyed && st.opened && st.wanted && visible() && (!options.sightActive || safe(options.sightActive) === true));
    const syncScene = () => { syncDamageWindow(); syncActor(); if (st.opened) fx?.preload(); }; // Runs on open/resume/resize, never inside a frame.
    if (options.scene) void Promise.resolve(options.scene).then(value => {
      if (st.destroyed) { value?.destroy?.(); return; }
      if (typeof value?.skillHitCues === 'function') fx?.setSkillHits(value.skillHitCues); scene = value; syncActor();
    }).catch(() => {});
    let motionAt = 0, motionValue = 0, motionRate = 1;
    const motionEnd = () => st.field.collapseMs + 1000;
    const progress = (t) => Math.max(0, Math.min(motionEnd(), motionValue + (t - motionAt) * motionRate));
    const shardTime = (t) => st.t0 + progress(t);
    function reverseShatter(t, opening) {
      motionValue = progress(t); motionAt = t;
      motionRate = opening ? 1 : -motionValue / 900;
    }
    const images = new Map();
    const image = (src) => {
      if (!src || !root.Image) return null;
      let rec = images.get(src);
      if (!rec) { const img = new root.Image(); rec = { img, ok: false, pending: true }; img.onload = () => { rec.ok = true; rec.pending = false; }; img.onerror = () => { rec.ok = false; rec.pending = false; }; img.src = src; images.set(src, rec); }
      return rec.ok ? rec.img : null;
    };

    function paintButton(th) {
      const on = st.opened || st.wanted;
      button.setAttribute('aria-pressed', on ? 'true' : 'false');
      button.title = on ? '關閉奧丁之眼' : '打開奧丁之眼';
      button.classList.toggle('is-on', on);
      if (th && win.style?.setProperty) {
        win.style.setProperty('--odin-eye-halo', `rgb(${th.halo})`);
        win.style.setProperty('--odin-eye-rune', `rgb(${th.rune})`);
        win.style.setProperty('--odin-eye-breath', th.breath.toFixed(3));
      }
    }
    function layer(cls) {
      const c = doc.createElement('canvas');
      c.className = `odin-eye-layer ${cls}`;
      c.setAttribute('aria-hidden', 'true');
      if (cls === 'odin-eye-under') log.before?.(c); else log.after?.(c);
      return c;
    }
    function measure() {
      const w = log.offsetWidth || 0, h = log.offsetHeight || 0;
      return (st.layout = { w, h, left: log.offsetLeft || 0, top: log.offsetTop || 0 });
    }
    function prepare() {
      const m = measure();
      if (!(m.w > 40 && m.h > 40)) return false;
      const key = `${m.w}x${m.h}`;
      if (!st.field || st.size !== key) {
        st.field = buildField(m.w, m.h);
        st.tex = buildTextures(st.field, makeCanvas);
        st.size = key;
      }
      st.dpr = Math.min(2, Math.max(1, root.devicePixelRatio || 1));
      st.under ??= layer('odin-eye-under');
      st.over ??= layer('odin-eye-over');
      // Same stacking plane as the world canvas, under the numbers and the LOG; the browser composites it (RBL has no 2D copy step).
      if (!st.fx && fx?.canvas) { st.fx = fx.canvas; st.fx.className = 'odin-eye-layer odin-eye-fx'; st.fx.setAttribute('aria-hidden', 'true'); st.fx.style.pointerEvents = 'none'; st.under.after?.(st.fx); }
      for (const c of [st.under, st.over, st.fx]) {
        if (!c) continue;
        Object.assign(c.style, { left: `${m.left}px`, top: `${m.top}px`, width: `${m.w}px`, height: `${m.h}px` });
        const cw = Math.round(m.w * st.dpr), ch = Math.round(m.h * st.dpr);
        if (c.width !== cw) c.width = cw;
        if (c.height !== ch) c.height = ch;
        c.hidden = false;
      }
      prepareDamage(m, key);
      if (st.fx) st.fx.style.clipPath = st.damage.style.clipPath;
      return true;
    }
    const { prepareDamage, projectDamage, syncSight, placeEffect, syncFxMap, fxProject, hideDamage, damageMask } = root.roOdinEyeDamage.create({
      doc, log, st, CELL, ZM, FEET, GROUND_CELL: 35 / ZM, safe, source, visible,
    });
    const fx = root.roOdinFxEngine?.create({ ...options.fx, now, makeCanvas, selfId: source.selfId, cell: CELL, project: fxProject,
      playEffect: (wav, tick, valid, cell) => options.playEffect?.(wav, tick, () => st.opened && visible() && valid(), cell),
      soundCell: (entity, view) => options.soundCell?.(entity, view) ?? null,
    });
    // #log 遮罩：靜態碎片遮罩 ∪ 震波前沿外圈；崩解中前沿往外推、復原時往內收。
    function applyMask(t) {
      const f = st.field;
      if (!f || (!st.opened && st.closeAt === null)) { setMask(''); return; }
      const R = ((shardTime(t) - st.t0 - 80) / 1000) * f.speed;
      const base = st.tex?.maskUrl ? `url("${st.tex.maskUrl}")` : 'linear-gradient(#000,#000)';
      const value = R >= f.maxDist + 40 && st.closeAt === null ? base : `${base}, radial-gradient(circle at ${f.W}px 0px, transparent ${Math.max(0, R).toFixed(1)}px, #000 ${(Math.max(0, R) + 1).toFixed(1)}px)`;
      setMask(value);
      damageMask(R); // Intersection of revealed triangles and the exact LOG reveal front; reused rAF, no new clock.
      if (st.fx && st.damage) {
        st.fx.hidden = !st.opened; // FX is revealed exactly like the numbers.
        if (st.fx.style.maskImage !== st.damage.style.maskImage) {
          for (const key of ['maskImage', 'webkitMaskImage', 'maskSize', 'webkitMaskSize', 'maskRepeat', 'webkitMaskRepeat']) st.fx.style[key] = st.damage.style[key];
        }
      }
    }
    function setMask(value) {
      if (st.mask === value) return;
      st.mask = value;
      log.style.maskImage = log.style.webkitMaskImage = value;
      log.style.maskSize = log.style.webkitMaskSize = value ? '100% 100%' : '';
      log.style.maskRepeat = log.style.webkitMaskRepeat = value ? 'no-repeat' : '';
    }
    const revealRadius = (t) => ((shardTime(t) - st.t0) / 1000) * st.field.speed;
    const breakT = (s) => st.t0 + (s.dist / st.field.speed + s.jit) * 1000;
    const fxLevel = () => (!st.opened && st.closeAt === null ? 0 : 1);
    function seedDebris() {
      st.debris = st.field.revShards.map(s => {
        const dx = s.cx - st.field.corner.x, dy = s.cy - st.field.corner.y, dl = Math.hypot(dx, dy) || 1, sp = 60 + Math.random() * 90;
        return { s, x: s.cx, y: s.cy, vx: (dx / dl) * sp + (Math.random() - 0.5) * 40, vy: (dy / dl) * sp - 60 - Math.random() * 60, w: (Math.random() - 0.5) * 7, born: breakT(s) };
      });
    }

    // 主角視角：主角＝世界原點，放大 2 倍放在谷底平台重心；地面＝原版小地圖以主角為中心裁切（同 roBrowser MiniMap 縮放模式）。
    function battleView(ctx, t, th) {
      const live = safe(source.live), observed = safe(source.observed) !== false;
      const f = st.field, halfW = (f.win.maxX - f.win.minX) / ZM / 2 + 40, halfH = (f.win.maxY - f.win.minY) / ZM / 2 + 60;
      const ext = Math.max(halfW, halfH) + Math.hypot(f.win.x - (f.win.minX + f.win.maxX) / 2, f.win.y - (f.win.minY + f.win.maxY) / 2) / ZM;
      const map = live ? safe(source.map) : null, self = live ? (safe(() => source.position('self')) ?? { x: live.playerX, y: live.playerY }) : null;
      const bg = map?.background, img = bg?.mode === 'RO_ORIGINAL' ? bg.image : null;
      ctx.fillStyle = '#1d2a1e';
      ctx.fillRect(-ext, -ext, ext * 2, ext * 2);
      ctx.save(); ctx.translate(0, FEET); // 主角腳下那一格＝地面中心；身體中心落在谷底平台重心
      const groundDrawn = st.opened && ground?.draw(ctx, { map: live?.map, x: self?.x, y: self?.y, pxPerCell: 35 / ZM });
      if (groundDrawn) { /* 原廠地面已畫；失敗或在途仍沿用下方既有小地圖。 */ }
      else if (img && map?.width && map?.height && Number.isFinite(Number(self?.x))) {
        const iw = Number(img.naturalWidth || img.width), ih = Number(img.naturalHeight || img.height);
        const kx = CELL / (iw / map.width), ky = CELL / (ih / map.height);
        const px = (Number(self.x) / map.width) * iw, py = ((map.height - Number(self.y)) / map.height) * ih;
        const sx = cl(px - ext / kx, 0, iw), sy = cl(py - ext / ky, 0, ih), sw = Math.min(iw - sx, (ext * 2) / kx), sh = Math.min(ih - sy, (ext * 2) / ky);
        ctx.imageSmoothingEnabled = true;
        if (sw > 0 && sh > 0) ctx.drawImage(img, sx, sy, sw, sh, (sx - px) * kx, (sy - py) * ky, sw * kx, sh * ky);
      } else {
        const g = ctx.createLinearGradient(0, -80, 0, 80);
        g.addColorStop(0, '#2c3a2a'); g.addColorStop(1, '#1d2a1e');
        ctx.fillStyle = g; ctx.fillRect(-ext, -ext, ext * 2, ext * 2);
        ctx.strokeStyle = 'rgba(255,255,255,.05)'; ctx.lineWidth = 0.35;
        for (let k = -Math.ceil(ext / 11); k <= Math.ceil(ext / 11); k++) {
          ctx.beginPath(); ctx.moveTo(k * 11 - ext, -ext); ctx.lineTo(k * 11 + ext, ext); ctx.stroke();
          ctx.beginPath(); ctx.moveTo(k * 11 + ext, -ext); ctx.lineTo(k * 11 - ext, ext); ctx.stroke();
        }
      }
      ctx.restore();
      const rg = ctx.createRadialGradient(10, -6, 3, 10, -6, 80);
      rg.addColorStop(0, `rgba(${th.halo},${0.1 + 0.08 * th.breath})`); rg.addColorStop(1, 'rgba(0,0,0,0)');
      ctx.fillStyle = rg; ctx.fillRect(-ext, -ext, ext * 2, ext * 2);
      if (options.scene) { scene?.draw(ctx, t, hero, SCENE_STAGE); return; }
      if (!live || !self) return;
      const rel = (key, e) => { const p = safe(() => source.position(key)) ?? e; return { x: (Number(p?.x) - Number(self.x)) * CELL, y: FEET - (Number(p?.y) - Number(self.y)) * CELL }; };
      const inView = (p) => Number.isFinite(p.x) && Number.isFinite(p.y) && Math.abs(p.x) <= ext && Math.abs(p.y) <= ext;
      if (observed) {
        ctx.font = '5px "Noto Sans TC","Microsoft JhengHei",sans-serif';
        for (const pl of Array.isArray(live.players) ? live.players : []) {
          const p = rel(`player:${pl.id}`, pl);
          if (!inView(p)) continue;
          marker(ctx, p.x, p.y, '#3d6fa8'); // 只標位置：不畫替代外觀（10/15 定案）
          const name = String(pl.name ?? '').trim();
          if (name) { ctx.fillStyle = 'rgba(223,240,255,.85)'; ctx.fillText(name, p.x - name.length * 2.5, p.y + 7); }
        }
        for (const mo of Array.isArray(live.monsters) ? live.monsters : []) {
          const p = rel(`monster:${mo.id}`, mo);
          if (inView(p)) blob(ctx, p.x, p.y, t, mo.engaged ? '#ff4f62' : '#f4a7d2');
        }
      }
      hero(ctx, t);
    }
    function marker(ctx, x, y, col) {
      ctx.fillStyle = 'rgba(0,0,0,.35)'; ctx.beginPath(); ctx.ellipse(x, y + 2, 6, 2, 0, 0, TAU); ctx.fill();
      ctx.fillStyle = col; ctx.strokeStyle = 'rgba(223,240,255,.85)'; ctx.lineWidth = 1;
      ctx.beginPath(); ctx.arc(x, y - 3, 3.5, 0, TAU); ctx.fill(); ctx.stroke();
    }
    function blob(ctx, x, y, t, c) {
      const b = Math.sin(t * 0.008 + x) * 2;
      ctx.fillStyle = 'rgba(0,0,0,.3)'; ctx.beginPath(); ctx.ellipse(x, y + 2, 12, 4, 0, 0, TAU); ctx.fill();
      ctx.fillStyle = c; ctx.beginPath(); ctx.ellipse(x, y - 9 + b, 14, 12, 0, 0, TAU); ctx.fill();
      ctx.fillStyle = '#3a1a24'; ctx.fillRect(x - 5, y - 12 + b, 2, 3); ctx.fillRect(x + 3, y - 12 + b, 2, 3);
    }
    // 主角紙娃娃：沿用排行榜／選角圖層與錨點。G8L-211 P1：有視野實體（odin-entities OdinEntity）時方向列＝entity.direction、格＝它自己的 calcAnimation（EntityRender.js:796-800）；沒有實體：cue 控制攻擊進度，站姿第 0 格、朝南。
    const HERO_ORDER = [['headTop', 'backSrc'], ['headMid', 'backSrc'], ['headLow', 'backSrc'], ['weapon', 'backSrc'], ['hair', 'backSrc'], ['body', 'src'], ['weapon', 'frontSrc'], ['hair', 'frontSrc'], ['headLow', 'frontSrc'], ['headMid', 'frontSrc'], ['headTop', 'frontSrc']];
    const HEAD_LAYERS = new Set(['headTop', 'headMid', 'headLow', 'hair']); // calcAnimation 'head'（EntityRender.js:960-970 doridori）
    function hero(ctx, t, { action = 'stand', entity = null, start = t, speed = 0, duration = Infinity, x = 0, y = FEET } = {}) {
      if (st.heroAction !== action || t - st.heroAt > 2000) { st.heroAction = action; st.heroAt = t; st.hero = safe(() => source.hero(action)); }
      const h = st.hero, layers = h?.layers, body = layers?.body, bodyImg = image(body?.src);
      if (!h && st.heroLoading) return; // manifest 在途尚不能判定缺圖（同 roBrowser 等 sprite ready）。
      const hair = layers?.hair, hairSrc = hair?.frontSrc ?? hair?.src ?? hair?.backSrc, hairImg = image(hairSrc);
      const required = [images.get(body?.src), images.get(hairSrc)];
      if (required.every((rec) => rec && (rec.ok || rec.pending)) && required.some((rec) => rec.pending)) return;
      // 與排行榜同規則（ranking-appearance-unavailable）：身體或頭髮缺圖就不畫，不用替代外觀頂替（10/15 定案）。
      if (!bodyImg || !hairImg) { unavailable(ctx); return; }
      const fw = Number(h.manifest?.frameWidth) || 96, fh = Number(h.manifest?.frameHeight) || 160, ox = Number(h.manifest?.originX) || 48, oy = Number(h.manifest?.originY) || 108;
      const dir = entity ? entity.direction : 0, count = Math.max(1, Number(body?.frameCounts?.[0]) || 1);
      const age = Math.min(Math.max(0, t - start), Math.max(0, duration - 1));
      const frame = entity ? entityFrame(entity, body, dir, 'body', t) : action === 'attack' ? Math.min(count - 1, Math.floor(age / (speed || Math.max(25, Number(body.delay) || 100)))) : 0;
      ctx.save(); ctx.translate(x, y); ctx.scale(0.5, 0.5); // 放大 2 倍後＝原圖 1:1
      ctx.fillStyle = 'rgba(0,0,0,.35)'; ctx.beginPath(); ctx.ellipse(0, 0, 20, 6, 0, 0, TAU); ctx.fill();
      ctx.imageSmoothingEnabled = false;
      for (const [name, key] of HERO_ORDER) {
        const asset = layers[name], im = image(key === 'frontSrc' ? asset?.frontSrc ?? asset?.src : asset?.[key]);
        if (!asset || !im) continue;
        const layerFrame = !entity ? Math.min(frame, Math.max(1, Number(asset.frameCounts?.[0]) || 1) - 1) : entityFrame(entity, asset, dir, HEAD_LAYERS.has(name) ? 'head' : name, t);
        const a = typeof h.anchor === 'function' && name !== 'body' ? safe(() => h.anchor(asset, body, dir, layerFrame, frame)) ?? { x: 0, y: 0 } : { x: 0, y: 0 };
        ctx.drawImage(im, layerFrame * fw, dir * fh, fw, fh, -ox + a.x, -oy + a.y, fw, fh);
      }
      ctx.restore();
    }
    function entityFrame(entity, asset, dir, type, t) { try { return entity.odinFrame(Math.max(1, Number(asset.frameCounts?.[dir]) || 1), Number(asset.delay) || 0, type, t) ?? 0; } catch { return 0; } } // 該層該方向的格數與間隔；壞資料畫第 0 格
    function unavailable(ctx) {
      ctx.font = '6px "Noto Sans TC","Microsoft JhengHei",sans-serif'; ctx.textAlign = 'center';
      ctx.fillStyle = 'rgba(0,0,0,.45)'; ctx.fillRect(-26, FEET - 14, 52, 10);
      ctx.fillStyle = 'rgba(223,240,255,.9)'; ctx.fillText('職業外觀製作中', 0, FEET - 7);
      ctx.textAlign = 'start';
    }
    function safe(fn) { try { return typeof fn === 'function' ? fn() : null; } catch { return null; } }

    function drawUnder(t, th) {
      const c = st.under, ctx = c?.getContext?.('2d'), f = st.field;
      if (!ctx) return;
      ctx.setTransform(1, 0, 0, 1, 0, 0); ctx.clearRect(0, 0, c.width, c.height);
      ctx.setTransform(st.dpr, 0, 0, st.dpr, 0, 0);
      const R = revealRadius(t);
      if (R <= 0) return;
      ctx.save();
      const front = Math.max(0, R - 0.08 * f.speed + 2); // 與 #log 遮罩的挖空前沿同半徑（多 2px 蓋住弧線反鋸齒）：地圖不跑在 LOG 玻璃底下
      if (front < f.maxDist + 40) { ctx.beginPath(); ctx.arc(f.corner.x, f.corner.y, front, 0, TAU); ctx.clip(); }
      if (st.tex?.seam) ctx.drawImage(st.tex.seam, 0, 0);
      shardPath(ctx, f.revShards); ctx.clip();
      ctx.translate(f.win.x, f.win.y); ctx.scale(ZM, ZM);
      battleView(ctx, t, th);
      ctx.restore();
    }
    function drawOver(t, th) {
      const c = st.over, ctx = c?.getContext?.('2d'), f = st.field, fx = fxLevel(t), tex = st.tex;
      if (!ctx) return;
      ctx.setTransform(1, 0, 0, 1, 0, 0); ctx.clearRect(0, 0, c.width, c.height);
      ctx.setTransform(st.dpr, 0, 0, st.dpr, 0, 0);
      const mt = shardTime(t), moving = progress(t) < motionEnd();
      const beamOn = sm((mt - st.t0 - f.collapseMs) / 600) * fx;
      for (const b of f.beams) b.I = beamIntensity(b, t) * beamOn * (0.75 + 0.25 * th.breath);
      // 同一組速度／旋轉只建立一次；以可逆時間取樣原拋物線，不在關眼時重抽或刪掉碎片。
      if (moving) {
        ctx.save(); ctx.lineWidth = 1; ctx.shadowColor = `rgb(${th.halo})`; ctx.shadowBlur = 8;
        for (const s of f.revShards) { const dt = breakT(s) - mt; if (dt < 0 || dt > 320) continue; ctx.strokeStyle = `rgba(${th.core},${(1 - dt / 320) * 0.9})`; shardPath(ctx, [s]); ctx.stroke(); }
        ctx.restore();
      }
      if (fx > 0 && tex) {
        // 隆起：牆面材質→陰影→受光→柔光（跟著震波前沿出現）
        ctx.save();
        if (mt - st.t0 < f.collapseMs + 400) { ctx.beginPath(); ctx.arc(f.corner.x, f.corner.y, Math.max(0, ((mt - st.t0) / 1000) * f.speed - 20), 0, TAU); ctx.clip(); }
        ctx.globalAlpha = fx; ctx.imageSmoothingEnabled = true;
        ctx.drawImage(tex.wallTex, 0, 0, f.W, f.H); ctx.drawImage(tex.ridgeSh, 0, 0, f.W, f.H);
        const tc = tex.tint?.getContext?.('2d');
        if (tc) {
          const tint = (src, col) => { tc.globalCompositeOperation = 'copy'; tc.drawImage(src, 0, 0); tc.globalCompositeOperation = 'source-in'; tc.fillStyle = col; tc.fillRect(0, 0, f.gw, f.gh); ctx.drawImage(tex.tint, 0, 0, f.W, f.H); };
          ctx.globalCompositeOperation = 'lighter';
          tint(tex.ridgeHi, `rgba(${th.fringe},${0.5 + 0.2 * th.breath})`);
          tint(tex.glowTex, `rgba(${th.halo},${0.18 + 0.22 * th.breath})`);
        }
        ctx.restore();
        // 光束（垂直向上）：呼吸柔光柱＋沿光束升起的呼吸盧恩，沒有光粒子
        ctx.save(); ctx.globalCompositeOperation = 'lighter';
        for (const b of f.beams) {
          const E = Math.max(beamOn * (0.18 + 0.24 * th.breath), b.I);
          if (E < 0.01) continue;
          const bx = b.x + Math.sin(t * 0.0015 + b.sw) * 3, by = b.y, L = b.len * (0.5 + 0.5 * E), bw = 4 + 8 * b.I + 4 * th.breath;
          for (const [k, al] of [[3.4, 0.05], [1.9, 0.08], [0.8, 0.13]]) {
            const g = ctx.createLinearGradient(0, by, 0, by - L);
            g.addColorStop(0, `rgba(${th.halo},${al * E * 1.6})`); g.addColorStop(0.6, `rgba(${th.halo},${al * E * 0.6})`); g.addColorStop(1, 'rgba(0,0,0,0)');
            ctx.fillStyle = g; ctx.fillRect(bx - bw * k, by - L, bw * k * 2, L);
          }
          const bg = ctx.createRadialGradient(bx, by, 0, bx, by, 20 + 10 * th.breath);
          bg.addColorStop(0, `rgba(${th.core},${0.3 * E})`); bg.addColorStop(1, 'rgba(0,0,0,0)');
          ctx.fillStyle = bg; ctx.fillRect(bx - 32, by - 32, 64, 64);
          if (Math.random() < (0.025 + 0.22 * b.I) * E) { const r = rune(bx + (Math.random() - 0.5) * bw, by, t, true); r.size = 11 + Math.random() * 7; st.runes.push(r); }
        }
        ctx.restore();
      }
      drawFlyers(ctx, t, th);
      // 崩落碎片
      ctx.save();
      for (let i = moving ? st.debris.length - 1 : -1; i >= 0; i--) {
        const d = st.debris[i], a = (mt - d.born) / 1000;
        if (a < 0 || a > 1) continue;
        ctx.save(); ctx.translate(d.x + d.vx * a, d.y + d.vy * a + 380 * a * a); ctx.rotate(d.w * a); ctx.scale(1 - a * 0.35, 1 - a * 0.35); ctx.globalAlpha = 1 - a;
        ctx.beginPath(); d.s.p.forEach((q, j) => (j ? ctx.lineTo(q[0] - d.s.cx, q[1] - d.s.cy) : ctx.moveTo(q[0] - d.s.cx, q[1] - d.s.cy))); ctx.closePath();
        ctx.fillStyle = '#1c1828'; ctx.fill(); ctx.strokeStyle = `rgba(${th.core},${0.9 * (1 - a)})`; ctx.lineWidth = 0.9; ctx.shadowColor = `rgb(${th.halo})`; ctx.shadowBlur = 8; ctx.stroke(); ctx.restore();
      }
      ctx.restore();
      // 邊界盧恩（崩解時密、之後間歇）
      if (fx > 0 && st.opened && f.bEdges.length) {
        const gap = t - st.t0 < f.collapseMs ? 60 : 220;
        if (t - st.lastR > gap) { st.lastR = t; const e = pick(f.bEdges); if (t > breakT(e.rev)) st.runes.push(rune(e.mx, e.my, t, false)); }
      }
      ctx.save(); ctx.textAlign = 'center'; ctx.textBaseline = 'middle';
      for (let i = st.runes.length - 1; i >= 0; i--) {
        const r = st.runes[i], age = t - r.born;
        if (age > r.life) { st.runes.splice(i, 1); continue; }
        const k = age / r.life, s = age / 1000, al = r.peak * Math.min(1, k * 6) * Math.min(1, (1 - k) * 2.2) * fx * (0.5 + 0.5 * th.breath);
        if (al <= 0.01) continue;
        const px = r.x + r.vx * s + Math.sin(s * 1.6 + r.sway) * 2, py = r.y + r.vy * s;
        ctx.font = `bold ${r.size}px ${RF}`; ctx.shadowColor = `rgb(${th.rune})`; ctx.shadowBlur = 10; ctx.fillStyle = `rgba(${th.rune},${Math.min(0.95, al)})`; ctx.fillText(r.g, px, py);
        ctx.shadowBlur = 0; ctx.fillStyle = `rgba(255,255,255,${Math.min(0.7, al * 0.55)})`; ctx.fillText(r.g, px, py);
      }
      ctx.restore();
    }
    // 被吸走的字：先被拉向光束軸並往上加速拉長，接著從字形散成細粒子消逝（原型參數）
    function drawFlyers(ctx, t, th) {
      ctx.save(); ctx.textBaseline = 'middle';
      for (let i = st.flyers.length - 1; i >= 0; i--) {
        const f = st.flyers[i], a = (t - f.born) / 1100;
        if (a > 1) { st.flyers.splice(i, 1); continue; }
        const pull = sm(a / 0.45), dist = f.along + 40 * a + 460 * a * a, pp = f.perp * (1 - pull);
        const x = f.b.x + Math.sin(t * 0.0015 + f.b.sw) * 3 + NV.x * pp, y = f.b.y + D.y * dist;
        const sz = 1 + pull * 1.4 + a * 1.5, sq = Math.max(0.2, 1 - pull * 0.55), al = a < 0.42 ? 1 : Math.max(0, 1 - (a - 0.42) / 0.25);
        if (a > 0.36 && a < 0.72) for (let k = 0; k < (a < 0.5 ? 3 : 1); k++) st.dust.push({ x: x + (Math.random() - 0.5) * f.w * sq, y: y + (Math.random() - 0.5) * 10 * sz, vx: (Math.random() - 0.5) * 26, vy: -(50 + Math.random() * 120), born: t, life: 450 + Math.random() * 500, r: 0.6 + Math.random() * 1.1, c: Math.random() < 0.5 ? f.c : `rgb(${th.rune})` });
        if (al <= 0) continue;
        ctx.save(); ctx.translate(x, y); ctx.scale(sq, sz); ctx.globalAlpha = al; ctx.font = f.font; ctx.fillStyle = f.c; ctx.fillText(f.ch, -f.w / 2, 0);
        ctx.shadowColor = `rgb(${th.rune})`; ctx.shadowBlur = 8; ctx.fillStyle = `rgba(${th.rune},${Math.min(1, 0.2 + pull * 0.8)})`; ctx.fillText(f.ch, -f.w / 2, 0); ctx.restore();
      }
      for (let i = st.dust.length - 1; i >= 0; i--) {
        const p = st.dust[i], a = (t - p.born) / p.life;
        if (a > 1) { st.dust.splice(i, 1); continue; }
        const s2 = (t - p.born) / 1000;
        ctx.globalAlpha = (1 - a) * 0.9; ctx.fillStyle = p.c; ctx.beginPath(); ctx.arc(p.x + p.vx * s2, p.y + p.vy * s2 - 90 * s2 * s2, p.r * (1 - a * 0.5), 0, TAU); ctx.fill();
      }
      ctx.globalAlpha = 1; ctx.restore();
    }
    // 光束脈衝抓字的本體在 odin-eye-text.js；這裡只留 span 簿記，每幀仍由同一個 rAF 呼叫。
    const { grab } = root.roOdinEyeText.create({ doc, log, st, dir: D, normal: NV, sm });
    function captureText(t) {
      st.taken = st.taken.filter((span) => log.contains(span));
      grab(t);
    }
    function restoreTaken() {
      for (const span of st.taken.splice(0)) {
        const parent = span.parentNode;
        if (!parent) continue;
        span.replaceWith(...span.childNodes);
        parent.normalize?.();
      }
    }

    const { postStart, postFrame, postEnd } = root.roOdinEyePost.create({
      root, doc, win, log, makeCanvas, reduceMotion, st, duration: DUR,
    });

    // The eye outlives anything FX does while reporting a fault.
    function fxFault(report, error) { try { report(error); } catch (failure) { root.console?.warn?.('Odin FX fault', failure); } }
    function visible() { return doc.visibilityState !== 'hidden' && st.layout.w > 0 && st.layout.h > 0; } // No layout read in frames or cues (RBL's render path reads no DOM).
    function laidOut() { measure(); return visible(); } // Only opening, ResizeObserver, visibilitychange and a kill line read layout.
    function settleShards() { for (const s of st.field.shards) s.broken = s.rev; st.t0 = now() - st.field.collapseMs - DUR; motionAt = now(); motionValue = motionEnd(); motionRate = 1; }
    function freeSight() { safe(options.clearDamage); try { if (fx?.stats().enabled) { fx.free(); fx.preload(); } } catch (error) { fxFault(fx.fail, error); } } // MapRenderer.js:238-240 Damage.free, EffectManager.free (a sound already waiting still plays, :735). The eye stays open, so the engine gets ready again; one a fault halted stays off until the eye next opens or resumes.
    function pause() {
      st.sightAt = null;
      resetDamageWindow();
      scene?.setActive(false);
      if (st.closeAt !== null) { finishClose(); return; }
      fx?.clear();
      postEnd(); restoreTaken();
      st.flyers.length = st.dust.length = st.runes.length = 0;
      if (st.field) {
        settleShards();
        for (const d of st.debris) d.born = breakT(d.s);
      }
      for (const c of [st.under, st.over, st.fx]) if (c) c.hidden = true;
      hideDamage();
      setMask('');
      stopFrame();
    }
    function onVisibility() {
      if (!laidOut()) { pause(); return; }
      if (st.wanted && !st.opened) { start(false); return; }
      if (st.opened || st.closeAt !== null) { prepare(); syncScene(); schedule(); }
    } const skillSink = { effect: (id, entity, tick, related, last) => placeEffect(fx, id, entity, tick ?? now(), related, last), stop: token => fx?.stop(token) ?? 0 };
    function frame() {
      st.frame = null;
      const t = now();
      if (!st.field) return;
      if (st.closeAt !== null && t - st.closeAt > 900) { finishClose(); return; }
      if (!visible()) { pause(); return; } // 分頁／文件隱藏：暫態效果立即收掉，尺寸／可見事件接續
      syncDamageWindow();
      st.sightAt = st.opened && (!options.sightActive || safe(options.sightActive) === true) ? t : null; // A lane that is not open has nothing to read: frames stay idle while its packets are held.
      if (options.sightFrame) { try { options.sightFrame(t); } catch { /* The lane never stops the eye's own frame. */ } }
      if (syncSight(true) && st.opened) freeSight(); if (st.opened && scene && scene.presentSkillSight && options.sight) { let skillView = null; try { skillView = options.sight(t); } catch { skillView = null; } try { scene.presentSkillSight(skillView, skillSink, t); } catch (error) { if (fx) fxFault(fx.cueFailed, error); } }
      st.frames += 1;
      const th = theme(t);
      paintButton(th);
      applyMask(t);
      if (st.opened) {
        try { syncFxMap(fx); fx?.update(t, st.layout.w / ZM, st.layout.h / ZM); fx?.draw(true); fx?.draw(false); } catch (error) { fxFault(fx.fail, error); }
      }
      drawUnder(t, th);
      drawOver(t, th);
      captureText(t);
      postFrame(t, th);
      schedule();
    }
    function schedule() { if (!st.frame && raf) st.frame = raf(frame); }
    function stopFrame() { if (st.frame !== null) (options.cancelAnimationFrame ?? root.cancelAnimationFrame?.bind(root))?.(st.frame); st.frame = null; }
    function onRows(records) {
      st.taken = st.taken.filter((span) => log.contains(span));
      if (!visible() || !st.opened) return;
      const t = now();
      for (const rec of records)
        for (const node of rec.addedNodes ?? []) {
          if (!node.classList?.contains('event') || node.classList.contains('combat-replay')) continue;
          if (!KILL_LINE.test(node.querySelector?.('span')?.textContent ?? '')) continue;
          if (t - st.lastKill < 400 || !st.field) continue;
          if (!laidOut()) { pause(); return; } // Rare and rate-limited: a kill must not start effects on a LOG that hid before the observer ran.
          st.lastKill = t; // 擊殺：邊界盧恩閃現＋隨機一道光束脈衝
          for (let k = 0; k < 6 && st.field.bEdges.length; k++) { const e = pick(st.field.bEdges); st.runes.push(rune(e.mx, e.my, t, true)); }
          if (st.field.beams.length) pick(st.field.beams).kick = t;
        }
    }
    function watch(on) {
      if (on) {
        doc.addEventListener?.('visibilitychange', onVisibility);
        if (!st.observer && root.MutationObserver) { st.observer = new root.MutationObserver(onRows); st.observer.observe(log, { childList: true }); }
        if (!st.resize && root.ResizeObserver) {
          st.resize = new root.ResizeObserver(() => {
            if (!laidOut()) { pause(); return; }
            if (st.wanted && !st.opened) { start(false); return; }
            if (!st.opened && st.closeAt === null) return;
            const m = measure();
            if (m.w > 40 && m.h > 40 && `${m.w}x${m.h}` !== st.size) { // 尺寸變了：先收完當前過場，不混用新網格與舊碎片
              if (st.closeAt !== null) { finishClose(); return; }
              restoreTaken(); postEnd(); prepare(); st.mask = null;
              settleShards(); seedDebris();
            }
            prepare(); syncScene(); schedule();
          });
          st.resize.observe(log);
        }
      } else {
        doc.removeEventListener?.('visibilitychange', onVisibility);
        st.observer?.disconnect(); st.observer = null;
        st.resize?.disconnect(); st.resize = null;
      }
    }
    function start(animate) {
      if (!laidOut() || !prepare()) { watch(true); return false; } // LOG 還沒排版（例如在別的分頁）：等尺寸出現再開
      st.opened = true; st.closeAt = null;
      syncScene();
      st.heroAt = -1e9;
      const prepared = Promise.resolve(safe(options.prepareHero)).then(() => { st.heroAt = -1e9; }).catch(() => {});
      st.heroLoading = prepared;
      void prepared.then(() => { if (st.heroLoading === prepared) st.heroLoading = null; });
      st.t0 = animate ? now() : now() - st.field.collapseMs - DUR;
      motionAt = now(); motionValue = animate ? 0 : motionEnd(); motionRate = 1;
      seedDebris();
      for (const s of st.field.shards) s.broken = !animate && s.rev;
      win.classList.add('odin-eye-open');
      win.dataset.odinEye = 'open';
      watch(true);
      if (animate) postStart();
      applyMask(now());
      schedule();
      return true;
    }
    function open(animate = true) {
      if (st.destroyed || st.opened) return; // closing → reverse (#566); destroyed stays shut (#567)
      st.wanted = true; // 按鈕狀態立即反映；LOG 還沒排版時，畫面等尺寸出現才開始
      writeStored(storage, true); safe(() => options.onIntent?.(true));
      if (st.closeAt !== null) {
        reverseShatter(now(), true);
        st.opened = true; st.closeAt = null; win.dataset.odinEye = 'open'; prepare(); syncScene(); schedule();
      } else start(animate);
      paintButton(null);
    }
    function close() {
      fx?.clear();
      st.sightAt = null;
      resetDamageWindow();
      scene?.setActive(false);
      for (const c of [st.under, st.over]) c?.getContext?.('2d')?.clearRect(0, 0, c.width, c.height);
      ground?.close();
      st.wanted = false;
      writeStored(storage, false); safe(() => options.onIntent?.(false));
      if (!st.opened) { finishClose(); return; }
      reverseShatter(now(), false);
      st.opened = false; st.closeAt = now(); st.flyers.length = 0;
      hideDamage();
      if (st.fx) st.fx.hidden = true;
      win.dataset.odinEye = 'closing';
      postEnd();
      paintButton(null);
      schedule();
    }
    function finishClose() {
      fx?.clear();
      stopFrame();
      st.opened = false; st.closeAt = null;
      syncScene();
      postEnd(); restoreTaken(); watch(false);
      st.flyers.length = st.dust.length = st.debris.length = st.runes.length = 0;
      if (st.field) for (const s of st.field.shards) s.broken = false;
      for (const c of [st.under, st.over]) if (c) { c.hidden = true; c.getContext?.('2d')?.clearRect(0, 0, c.width, c.height); }
      if (st.fx) st.fx.hidden = true;
      hideDamage();
      setMask('');
      win.classList.remove('odin-eye-open');
      delete win.dataset.odinEye;
      win.style.removeProperty?.('--odin-eye-halo'); win.style.removeProperty?.('--odin-eye-rune'); win.style.removeProperty?.('--odin-eye-breath');
      paintButton(null);
    }
    function destroy() {
      if (st.destroyed) return;
      st.destroyed = true; st.wanted = false; safe(() => options.onIntent?.(false));
      ground?.close(); // destroy skips close(): abort in-flight ground loads and release ready textures here too
      finishClose(); fx?.destroy();
      scene?.destroy?.();
      button.removeEventListener?.('click', toggle);
      for (const node of [st.under, st.over, st.fx, st.damage]) node?.remove?.();
      st.under = st.over = st.fx = st.damage = st.field = st.tex = null;
      st.hero = null;
      for (const rec of images.values()) rec.img.onload = rec.img.onerror = null;
      images.clear();
    }
    function toggle() { if (st.opened || st.wanted) close(); else open(true); }
    button.addEventListener('click', toggle);
    paintButton(null);
    if (readStored(storage)) open(false); // 上次開著：直接回到開眼後的樣子，不重播震波
    const api = {
      toggle, open, close, destroy, sightChanged: () => syncActor(),
      closeKeepingIntent: () => { close(); writeStored(storage, true); }, // Not the player's close: the stored choice stays.
      isOpen: () => st.opened,
      damageLayer: () => st.opened && visible() ? st.damage : null,
      acceptDamageCue: cue => syncDamageWindow()
        && (!options.timeline || Date.parse(cue.occurredAt) + (timeline?.offset() ?? 0) >= damageSince),
      projectDamage,
      onCombatCue: cue => { try { if (st.opened && visible() && !st.destroyed) fx?.onCue(cue); } catch (error) { fxFault(fx.cueFailed, error); } },
      effect: (id, entity, tick = now(), related = false, last) => placeEffect(fx, id, entity, tick, related, last),
      stop: token => fx?.stop(token) ?? 0,
      // S16-B: a state sound (EntityState.js Sound.playPosition) takes the FX sound outlet; fxEra changes whenever every held effect has ended (clear / free).
      sound: (file, entity, tick = now()) => { if (st.opened && visible() && !st.destroyed) options.playEffect?.(file, tick, () => st.opened && visible(), view => options.soundCell?.(entity, view) || null); }, fxEra: () => fx?.era() ?? 0,
      fxStats: () => fx?.stats() ?? { enabled: false, active: 0, dropped: 0 },
      state: () => ({ open: st.opened || st.wanted, phase: st.closeAt !== null ? 'closing' : st.opened ? 'open' : 'closed', running: st.frame !== null, observing: st.observer !== null, revealRatio: st.field?.revealRatio ?? 0, taken: st.taken.length, frames: st.frames }),
      field: () => st.field,
    };
    safe(() => options.onMount?.(api)); // Optional composition hook; both entry styles receive the same controller.
    return api;
  }

  root.roOdinEye = Object.freeze({ mount, buildField, theme, STORAGE_KEY });
})(typeof globalThis === 'object' ? globalThis : this);
