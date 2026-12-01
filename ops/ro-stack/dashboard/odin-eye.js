// G8L-211 奧丁之眼 MVP（Web 前端，只讀本頁已有的 state，不新增請求、串流事件或欄位）。
// 效果與參數直接移植使用者定案的原型 g211-odin-eye-ui/shatter-v8.html（SPEC 10/28 v8～v10）：
// 右上角震波＋水波、LOG 黑底沿邊界崩解露出約四成、重力波隆起（只有柔光沒有亮線）、
// 垂直光束（呼吸柔光柱＋呼吸盧恩）、三色呼吸主題、碰到光束的字被拉走並分解成粒子、關閉反向復原。
// 邊界與高度場只在開啟（或 LOG 尺寸改變）時算一次；沒開眼時不跑 rAF、不掛觀察者。按鈕三段（12/01）：關 → 半開 → 全開（odin-eye-post.js full）→ 反向復原後關眼。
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
  const FLOOR = -0.75, ZM = 2, CELL = 6, FEET = 18, DUR = 1600;
  const SCENE_STAGE = { pxPerCell: 35 / ZM, feet: FEET };
  const STORAGE_KEY = 'ghostIsland.odinEye.open';
  const KILL_LINE = /^\[擊倒\]/;
  const sm = (x) => (x <= 0 ? 0 : x >= 1 ? 1 : x * x * (3 - 2 * x));
  const cl = (x, a, b) => Math.max(a, Math.min(b, x));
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
  // 12/02 中控 B：每幀用的主題色分 32 階（每階 156 ms，三色一輪 96 階），每階的字串只組一次；隆起上色與發光小圖跟著階換（odin-eye-glow.js）。
  const STEP_MS = 5000 / 32, STEPS = Array.from({ length: 96 }, (_, k) => Object.assign(theme(k * STEP_MS), { step: k })); // 96 階一次建好：每幀只查表，不配置
  function themeStep(t) { return STEPS[((Math.floor(t / STEP_MS) % 96) + 96) % 96]; }

  // 邊界、碎片、光束基點與高度場。座標＝#log 外框的 CSS px，原點左上、崩解中心在右上角。距離場用 q（≥2）px 一格計算（約 6 萬格內），之後盒模糊＋平滑放大，與原型逐 px 的結果肉眼相同；公式仍以 px 為單位。
  function buildField(width, height) { return root.roOdinEyePost.buildField(width, height); }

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
    out.tint = makeCanvas(gw, gh); out.tint2 = makeCanvas(gw, gh); out.tintStep = -1; // 兩張上色結果，換階才重做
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
  // 吸字散出的粒子：固定大小物件池（使用者 11/28：上限 256）；池滿時新粒子直接不生（RBL SpriteBatch 同樣預配、只長不縮）。
  const DUST_MAX = 256;
  function newDustPool() {
    const pool = [];
    for (let i = 0; i < DUST_MAX; i++) pool.push({ alive: false, x: 0, y: 0, vx: 0, vy: 0, born: 0, life: 1, r: 0, c: '' });
    return pool;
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
    const glow = root.roOdinEyeGlow?.create(makeCanvas, RF); // 盧恩／碎片發光小圖（odin-eye-glow.js）；沒載入就照原樣每幀畫陰影
    const source = { live: options.live ?? (() => null), selfId: options.selfId ?? (() => null), observed: options.observed ?? (() => true), position: options.position ?? (() => null), sight: options.sight ?? (() => null), map: options.map ?? (() => null), hero: options.hero ?? (() => null) };
    const reduceMotion = () => { try { return Boolean(root.matchMedia?.('(prefers-reduced-motion: reduce)').matches); } catch { return false; } };
    const st = { opened: false, wanted: false, destroyed: false, sightAt: null, t0: -1e9, closeAt: null, field: null, tex: null, frame: null, under: null, over: null, fx: null, rbl: null, rblShown: false, rblSize: '', damage: null, damageSize: '', post: null, observer: null, resize: null, taken: [], flyers: [], dust: newDustPool(), dustLive: 0, dustAt: 0, debris: [], runes: [], lastR: 0, lastKill: -1e9, heroAt: -1e9, hero: null, heroLoading: null, size: '', dpr: 1, frames: 0, mask: '', maskOp: '', full: false, view: { x: 0, y: 0, minX: 0, minY: 0, maxX: 0, maxY: 0 }, clip: null, halfClip: '', cwRev: '', cwRevOf: null, battle: null, layout: { w: 0, h: 0, left: 0, top: 0 } };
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
    // Runs on open/resume/resize, never inside a frame. The numbers' GL state is Legacy's Damage.init (Renderer/MapRenderer.js:624): made here, not on a cue.
    const syncScene = () => {
      syncDamageWindow(); syncActor();
      if (st.opened) fx?.preload();
      if (st.opened) safe(options.prepareDamage);
    };
    if (options.scene) void Promise.resolve(options.scene).then(value => {
      if (st.destroyed) { value?.destroy?.(); return; }
      if (typeof value?.skillHitCues === 'function') fx?.setSkillHits(value.skillHitCues);
      fx?.setSkillPacket(value?.skillPacketCues); // The engine keeps only a function.
      scene = value; syncActor();
    }).catch(() => {});
    let motionAt = 0, motionValue = 0, motionRate = 1;
    const halfEnd = () => st.field.collapseMs + 1000, motionEnd = () => halfEnd() + (st.full ? st.field.fullMs + 1000 : 0); // 全開接在半開之後，同一條可逆時間軸
    const progress = (t) => Math.max(0, Math.min(motionEnd(), motionValue + (t - motionAt) * motionRate));
    const shardTime = (t) => st.t0 + progress(t);
    const fullK = (t) => cl((progress(t) - halfEnd()) / st.field.fullMs, 0, 1), fullFront = (t) => st.field.fullR0 + ((progress(t) - halfEnd() - 80) / 1000) * st.field.speed; // 前沿與半開 #log 遮罩同樣慢 80 ms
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
      button.title = !on ? '打開奧丁之眼' : st.full || st.closeAt !== null ? '關閉奧丁之眼' : '全開奧丁之眼'; // 三段：下一按要做什麼
      button.classList.toggle('is-on', on); if (!th) button.classList.toggle('is-full', on && st.full); // is-full 只在狀態改變時（不在每幀）
      if (th && th !== st.buttonTheme && button.style?.setProperty) { st.buttonTheme = th; // 換階才寫；變數只有按鈕用（odin-eye.css:34-44）：掛在按鈕，每幀不讓整個戰鬥窗（LOG 每列）重算樣式
        button.style.setProperty('--odin-eye-halo', `rgb(${th.halo})`);
        button.style.setProperty('--odin-eye-rune', `rgb(${th.rune})`);
        button.style.setProperty('--odin-eye-breath', th.breath.toFixed(3));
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
    function warm(m) { // 同尺寸只算一次；mount 後閒置時先算（下方 idle），開眼那一下不再同步建網格
      const key = `${m.w}x${m.h}`;
      if (!st.field || st.size !== key) { st.field = buildField(m.w, m.h); st.tex = buildTextures(st.field, makeCanvas); st.size = key; }
    }
    function prepare() {
      const m = measure();
      if (!(m.w > 40 && m.h > 40)) return false;
      warm(m);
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
      const clipKey = st.damageSize; prepareDamage(m, st.size);
      if (clipKey !== st.damageSize || st.clip === null) { st.halfClip = st.damage.style.clipPath; st.clip = null; }
      if (st.fx) st.fx.style.clipPath = st.damage.style.clipPath;
      syncView(now());
      return true;
    }
    const { prepareDamage, projectDamage, projectDamageInto, trackDamage, syncSight, placeEffect, syncFxMap, fxProject, fxProjectInto, hideDamage, damageMask } = root.roOdinEyeDamage.create({
      doc, log, st, CELL, ZM, FEET, GROUND_CELL: 35 / ZM, safe, source, visible,
    });
    const fx = root.roOdinFxEngine?.create({ ...options.fx, now, makeCanvas, selfId: source.selfId, cell: CELL, project: fxProject, projectInto: fxProjectInto,
      alive: () => st.opened && visible(), // the engine adds this to the sound's validity: one function per era, no closure per sound
      playEffect: (wav, tick, valid, cell) => options.playEffect?.(wav, tick, valid, cell),
      soundCell: (entity, view) => options.soundCell?.(entity, view) ?? null,
    });
    // #log 遮罩：靜態碎片遮罩 ∪ 震波前沿外圈；崩解中前沿往外推、復原時往內收。
    function applyMask(t) {
      const f = st.field;
      if (!f || (!st.opened && st.closeAt === null)) { setMask(''); return; }
      const R = ((shardTime(t) - st.t0 - 80) / 1000) * f.speed;
      const base = st.tex?.maskUrl ? `url("${st.tex.maskUrl}")` : 'linear-gradient(#000,#000)';
      // 半開：LOG＝未崩碎片 ∪ 前沿圓外；全開（同一前沿從未崩碎片繼續）：LOG＝未崩碎片 ∩ 前沿圓外，走完整片挖空。
      const full = progress(t) > halfEnd(), r = Math.max(0, full ? fullFront(t) : R);
      const value = st.closeAt === null && r >= (full ? f.fullMax : f.maxDist) + 40 ? (full ? FULL_GONE : base) : `${base}, radial-gradient(circle at ${f.W}px 0px, transparent ${r.toFixed(1)}px, #000 ${(r + 1).toFixed(1)}px)`;
      setMask(value, full ? 'intersect' : '');
      damageMask(R); // Intersection of revealed triangles and the exact LOG reveal front; reused rAF, no new clock.
      revealClip(full ? r : null);
      if (st.fx && st.damage) {
        st.fx.hidden = !st.opened; // FX is revealed exactly like the numbers.
        if (st.fx.style.maskImage !== st.damage.style.maskImage) {
          for (const key of ['maskImage', 'webkitMaskImage', 'maskSize', 'webkitMaskSize', 'maskRepeat', 'webkitMaskRepeat']) st.fx.style[key] = st.damage.style[key];
        }
      }
    }
    function setMask(value, op = '') {
      if (st.mask === value && st.maskOp === op) return;
      st.mask = value; st.maskOp = op; log.style.maskComposite = op; log.style.webkitMaskComposite = op ? 'source-in' : '';
      log.style.maskImage = log.style.webkitMaskImage = value;
      log.style.maskSize = log.style.webkitMaskSize = value ? '100% 100%' : '';
      log.style.maskRepeat = log.style.webkitMaskRepeat = value ? 'no-repeat' : '';
    }
    const revealRadius = (t) => ((shardTime(t) - st.t0) / 1000) * st.field.speed;
    const breakT = (s) => st.t0 + (s.rev ? (s.dist / st.field.speed + s.jit) * 1000 : halfEnd() + s.fullAt);
    const fxLevel = (t) => (!st.opened && st.closeAt === null ? 0 : 1 - fullK(t)); // 全開時隆起、光束、邊界盧恩隨前沿淡出（LOG 已不在）
    function seedDebris() { st.debris = (st.full ? st.field.shards : st.field.revShards).map(debrisOf); } // 未崩碎片只在全開飛出（半開的亂數序列不變）

    // 主角視角：主角＝世界原點，放大 2 倍放在谷底平台重心；地面＝原版小地圖以主角為中心裁切（同 roBrowser MiniMap 縮放模式）。
    // One object each for what a frame hands on (Legacy's _matrix/_vector, EntityRender.js:147-151): ground's view, the player's cell, a layer's anchor.
    const groundView = { map: undefined, x: undefined, y: undefined, pxPerCell: 0, reach: 0 }, selfAt = { x: 0, y: 0 }, anchorAt = { x: 0, y: 0 };
    function positionInto(key, out) { // a source with positionInto writes the caller's object; one with only position still answers (old shape, a new object)
      try {
        if (typeof source.positionInto === 'function') return source.positionInto(key, out) === true;
        const p = source.position(key);
        if (p == null) return false;
        out.x = p.x; out.y = p.y; return true;
      } catch { return false; }
    }
    // 全開時地面視窗要蓋到 LOG 邊（Legacy 每幀畫整張 GND，Renderer/Map/Ground.js 無裁切）：主角在中心、腳下格再往下 FEET，每格橫 35px、縱 35×Y_SCALE px；+2 格補格心、GND 對齊與真機 12/01 多出的約 1.4 格。
    const fullReach = () => { const f = st.field, y = root.roOdinGround?.Y_SCALE ?? 0.766044443; return Math.max(f.W / 2 / 35, (f.H / 2 + FEET * ZM) / (35 * y)) + 2; };
    function drawGround(ctx, live, self, reach) { groundView.map = live?.map; groundView.x = self?.x; groundView.y = self?.y; groundView.pxPerCell = 35 / ZM; groundView.reach = reach; return ground.draw(ctx, groundView); }
    function battleView(ctx, t, th) {
      const live = safe(source.live), observed = safe(source.observed) !== false;
      const v = st.view, halfW = (v.maxX - v.minX) / ZM / 2 + 40, halfH = (v.maxY - v.minY) / ZM / 2 + 60;
      const ext = Math.max(halfW, halfH) + Math.hypot(v.x - (v.minX + v.maxX) / 2, v.y - (v.minY + v.maxY) / 2) / ZM;
      const map = live ? safe(source.map) : null, self = live ? selfAt : null;
      if (live && !positionInto('self', selfAt)) { selfAt.x = live.playerX; selfAt.y = live.playerY; }
      const bg = map?.background, img = bg?.mode === 'RO_ORIGINAL' ? bg.image : null;
      ctx.fillStyle = '#1d2a1e';
      ctx.fillRect(-ext, -ext, ext * 2, ext * 2);
      ctx.save(); ctx.translate(0, FEET); // 主角腳下那一格＝地面中心；身體中心落在谷底平台重心
      const groundDrawn = st.opened && ground && drawGround(ctx, live, self, fullK(t) > 0 ? fullReach() : 0);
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
    // The weapon in front, then its swing trail, are the last layers, over hair and headgear, as Legacy draws them (EntityRender.js:457-463, after head and hats).
    const HERO_NAMES = ['headTop', 'headMid', 'headLow', 'weapon', 'hair', 'body', 'hair', 'headLow', 'headMid', 'headTop', 'weapon', 'weaponTrail']; // back to front; HERO_KEYS is each layer's sheet (parallel arrays: an index loop builds no pair, no iterator)
    const HERO_KEYS = ['backSrc', 'backSrc', 'backSrc', 'backSrc', 'backSrc', 'src', 'frontSrc', 'frontSrc', 'frontSrc', 'frontSrc', 'frontSrc', 'frontSrc'];
    const HEAD_LAYERS = new Set(['headTop', 'headMid', 'headLow', 'hair']); // calcAnimation 'head'（EntityRender.js:960-970 doridori）
    function hero(ctx, t, { action = 'stand', entity = null, start = t, speed = 0, duration = Infinity, x = 0, y = FEET } = {}) {
      if (st.heroAction !== action || t - st.heroAt > 2000) { st.heroAction = action; st.heroAt = t; st.hero = safe(() => source.hero(action)); }
      const h = st.hero, layers = h?.layers, body = layers?.body, bodyImg = image(body?.src);
      if (!h && st.heroLoading) return; // manifest 在途尚不能判定缺圖（同 roBrowser 等 sprite ready）。
      const hair = layers?.hair, hairSrc = hair?.frontSrc ?? hair?.src ?? hair?.backSrc, hairImg = image(hairSrc);
      const bodyRec = images.get(body?.src), hairRec = images.get(hairSrc);
      if (bodyRec && (bodyRec.ok || bodyRec.pending) && hairRec && (hairRec.ok || hairRec.pending) && (bodyRec.pending || hairRec.pending)) return;
      // 與排行榜同規則（ranking-appearance-unavailable）：身體或頭髮缺圖就不畫，不用替代外觀頂替（10/15 定案）。
      if (!bodyImg || !hairImg) { unavailable(ctx); return; }
      const fw = Number(h.manifest?.frameWidth) || 96, fh = Number(h.manifest?.frameHeight) || 160, ox = Number(h.manifest?.originX) || 48, oy = Number(h.manifest?.originY) || 108;
      const dir = entity ? entity.direction : 0, count = Math.max(1, Number(body?.frameCounts?.[0]) || 1);
      const age = Math.min(Math.max(0, t - start), Math.max(0, duration - 1));
      const frame = entity ? entityFrame(entity, body, dir, 'body', t) : action === 'attack' ? Math.min(count - 1, Math.floor(age / (speed || Math.max(25, Number(body.delay) || 100)))) : 0;
      ctx.save(); ctx.translate(x, y); ctx.scale(0.5, 0.5); // 放大 2 倍後＝原圖 1:1
      ctx.fillStyle = 'rgba(0,0,0,.35)'; ctx.beginPath(); ctx.ellipse(0, 0, 20, 6, 0, 0, TAU); ctx.fill();
      ctx.imageSmoothingEnabled = false;
      for (let i = 0; i < HERO_NAMES.length; i++) {
        const name = HERO_NAMES[i], key = HERO_KEYS[i];
        const asset = layers[name], im = image(key === 'frontSrc' ? asset?.frontSrc ?? asset?.src : asset?.[key]), lw = Number(asset?.frameWidth) || fw, lox = Number(asset?.originX) || ox; // a sheet wider than the cell (a katar's ATTACK3) has its own
        if (!asset || !im) continue;
        const layerFrame = !entity ? Math.min(frame, Math.max(1, Number(asset.frameCounts?.[0]) || 1) - 1) : entityFrame(entity, asset, dir, HEAD_LAYERS.has(name) ? 'head' : name, t);
        // A layer whose anchor throws sits at 0,0 and the rest still draw (the try is per layer, not around the loop: ctx.save above must reach its restore). No closure: the old safe(() => ...) built one per layer.
        let ax = 0, ay = 0;
        if (name !== 'body') {
          try {
            if (typeof h.anchorInto === 'function') { h.anchorInto(anchorAt, asset, body, dir, layerFrame, frame); ax = anchorAt.x; ay = anchorAt.y; }
            else if (typeof h.anchor === 'function') { const a = h.anchor(asset, body, dir, layerFrame, frame); if (a != null) { ax = a.x; ay = a.y; } }
          } catch { ax = 0; ay = 0; }
        }
        ctx.drawImage(im, layerFrame * lw, dir * fh, lw, fh, -lox + ax, -oy + ay, lw, fh);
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
      const R = revealRadius(t), full = progress(t) > halfEnd();
      const front = Math.max(0, R - 0.08 * f.speed + 2); // 與 #log 遮罩的挖空前沿同半徑（多 2px 蓋住弧線反鋸齒）：地圖不跑在 LOG 玻璃底下
      const edge = !ctx || (st.opened && !st.rblShown) ? NaN : (full ? -1 : 1) * (c.width * 8192 + c.height + (R > 0 ? 0 : 0.5) + Math.min(full ? fullFront(t) : front, (full ? f.fullMax : f.maxDist) + 40) / 1e4); // 只剩封邊與裁切（不畫世界）時，畫面只由尺寸、段落與前沿決定（NaN＝每幀畫）；數字不配置
      if (!ctx || edge === st.underKey) return; st.underKey = edge;
      ctx.setTransform(1, 0, 0, 1, 0, 0); ctx.clearRect(0, 0, c.width, c.height);
      ctx.setTransform(st.dpr, 0, 0, st.dpr, 0, 0);
      if (R <= 0) return;
      ctx.save();
      if (!full && front < f.maxDist + 40) { ctx.beginPath(); ctx.arc(f.corner.x, f.corner.y, front, 0, TAU); ctx.clip(); }
      if (st.tex?.seam) ctx.drawImage(st.tex.seam, 0, 0);
      if (full) fullClip(ctx, Math.max(0, fullFront(t) + 2)); else { shardPath(ctx, f.revShards); ctx.clip(); } // 全開：揭露三角形 ∪ 全開前沿圓；走完不裁
      ctx.translate(st.view.x, st.view.y); ctx.scale(ZM, ZM);
      if (st.opened && !st.rblShown) battleView(ctx, t, th); // 關眼過場（closeAt）不再讀世界：Renderer.stop 之後 Legacy 不重畫（Engine/MapEngine.js:864-866），過場只播碎片回復
      ctx.restore();
    }
    // G8L-211 plan B: where the raw tree covers the base, Legacy's own screen (odin-rbl-stage.mjs) is the scene and the eye's ground, scene, FX and numbers stand aside (one picture, never two); its canvas sits where the FX layer sits, same box and reveal clip.
    // 12/02 D: only once its map has loaded and been drawn (stage.ready): Legacy hides that behind its loading image (MapRenderer.js:221-232, :630-650); the eye has none, so it keeps its own picture meanwhile, not a black canvas.
    function legacy() { const stage = st.opened ? safe(options.legacyScene) : null; return stage?.active?.() === true && stage.ready?.() !== false ? stage : null; }
    function showLegacy(stage) {
      const c = stage.canvas, m = st.layout;
      if (st.rbl !== c) { st.rbl = c; c.className = 'odin-eye-layer odin-eye-rbl'; c.setAttribute('aria-hidden', 'true'); c.style.pointerEvents = 'none'; }
      if (c.parentNode !== st.under.parentNode) st.under.after?.(c); // first show, or Legacy put it on body (Renderer.show)
      if (st.rblSize !== st.size) { // the LOG box changed (prepare): same box and clip as the FX layer
        Object.assign(c.style, { left: `${m.left}px`, top: `${m.top}px`, width: `${m.w}px`, height: `${m.h}px`, clipPath: st.damage.style.clipPath });
        st.rblSize = st.size;
      }
      stage.size(m.w, m.h, st.dpr, st.view.x, st.view.y);
      stage.syncVolume?.();
      st.rblStage = stage; stage.music?.(true); // G8L-211: Legacy's own BGM while its screen shows, the lobby's music rests
      c.hidden = false; st.rblShown = true;
      if (st.fx) st.fx.hidden = true;
    }
    function hideLegacy() {
      if (st.rbl) st.rbl.hidden = true;
      st.rblShown = false;
      safe(() => st.rblStage?.music?.(false)); // the original BGM stops, the lobby's music comes back
    }
    function drawOver(t, th) {
      const c = st.over, ctx = c?.getContext?.('2d'), f = st.field, fx = fxLevel(t), tex = st.tex;
      if (!ctx) return;
      ctx.setTransform(1, 0, 0, 1, 0, 0); ctx.clearRect(0, 0, c.width, c.height);
      ctx.setTransform(st.dpr, 0, 0, st.dpr, 0, 0); glow?.frame(th, st.dpr);
      const mt = shardTime(t), moving = progress(t) < motionEnd();
      const beamOn = sm((mt - st.t0 - f.collapseMs) / 600) * fx;
      for (const b of f.beams) b.I = beamIntensity(b, t) * beamOn * (0.75 + 0.25 * th.breath);
      // 同一組速度／旋轉只建立一次；以可逆時間取樣原拋物線，不在關眼時重抽或刪掉碎片。
      if (moving) {
        ctx.save(); ctx.lineWidth = 1; ctx.shadowColor = `rgb(${th.halo})`; ctx.shadowBlur = 8;
        for (const s of st.full ? f.shards : f.revShards) { const dt = breakT(s) - mt; if (dt < 0 || dt > 320) continue; ctx.strokeStyle = `rgba(${th.core},${(1 - dt / 320) * 0.9})`; shardPath(ctx, [s]); ctx.stroke(); }
        ctx.restore();
      }
      if (fx > 0 && tex) {
        // 隆起：牆面材質→陰影→受光→柔光（跟著震波前沿出現）
        ctx.save();
        if (mt - st.t0 < f.collapseMs + 400) { ctx.beginPath(); ctx.arc(f.corner.x, f.corner.y, Math.max(0, ((mt - st.t0) / 1000) * f.speed - 20), 0, TAU); ctx.clip(); }
        ctx.globalAlpha = fx; ctx.imageSmoothingEnabled = true;
        ctx.drawImage(tex.wallTex, 0, 0, f.W, f.H); ctx.drawImage(tex.ridgeSh, 0, 0, f.W, f.H); // 兩層分開畫：疊成一張會讓半透明（fx<1）的合成結果不同，像素測試（open-960）會紅
        if (tex.tint?.getContext && tex.tint2?.getContext) {
          const tint = (dst, src, col) => { const tc = dst.getContext('2d'); tc.globalCompositeOperation = 'copy'; tc.drawImage(src, 0, 0); tc.globalCompositeOperation = 'source-in'; tc.fillStyle = col; tc.fillRect(0, 0, f.gw, f.gh); };
          if (tex.tintStep !== th.step) { tex.tintStep = th.step; tint(tex.tint, tex.ridgeHi, `rgba(${th.fringe},${0.5 + 0.2 * th.breath})`); tint(tex.tint2, tex.glowTex, `rgba(${th.halo},${0.18 + 0.22 * th.breath})`); const tc = tex.tint.getContext('2d'); tc.globalCompositeOperation = 'lighter'; tc.drawImage(tex.tint2, 0, 0); } // 兩層都是 lighter（相加可先合）：每幀一次
          ctx.globalCompositeOperation = 'lighter'; ctx.drawImage(tex.tint, 0, 0, f.W, f.H);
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
        ctx.font = `bold ${r.size}px ${RF}`; if (!glow?.rune(ctx, r, px, py, th, Math.min(0.95, al))) { ctx.shadowColor = `rgb(${th.rune})`; ctx.shadowBlur = 10; ctx.fillStyle = `rgba(${th.rune},${Math.min(0.95, al)})`; ctx.fillText(r.g, px, py); }
        ctx.shadowBlur = 0; ctx.globalAlpha = 1; ctx.fillStyle = `rgba(255,255,255,${Math.min(0.7, al * 0.55)})`; ctx.fillText(r.g, px, py);
      }
      ctx.restore();
    }
    // 被吸走的字：先被拉向光束軸並往上加速拉長，接著從字形散成細粒子消逝（原型參數）
    function spawnDust(x, y, vx, vy, t, life, r, c) {
      if (st.dustLive >= DUST_MAX) return;
      let i = st.dustAt;
      while (st.dust[i].alive) i = (i + 1) % DUST_MAX; // a free slot exists: dustLive < DUST_MAX
      const p = st.dust[i];
      p.alive = true; p.x = x; p.y = y; p.vx = vx; p.vy = vy; p.born = t; p.life = life; p.r = r; p.c = c;
      st.dustLive++; st.dustAt = (i + 1) % DUST_MAX;
    }
    function clearDust() { for (let i = 0; i < DUST_MAX; i++) st.dust[i].alive = false; st.dustLive = 0; }
    function drawFlyers(ctx, t, th) {
      const runeCss = st.flyers.length ? `rgb(${th.rune})` : ''; // one string for every flyer and its dust this frame
      ctx.save(); ctx.textBaseline = 'middle';
      for (let i = st.flyers.length - 1; i >= 0; i--) {
        const f = st.flyers[i], a = (t - f.born) / 1100;
        if (a > 1) { st.flyers.splice(i, 1); continue; }
        const pull = sm(a / 0.45), dist = f.along + 40 * a + 460 * a * a, pp = f.perp * (1 - pull);
        const x = f.b.x + Math.sin(t * 0.0015 + f.b.sw) * 3 + NV.x * pp, y = f.b.y + D.y * dist;
        const sz = 1 + pull * 1.4 + a * 1.5, sq = Math.max(0.2, 1 - pull * 0.55), al = a < 0.42 ? 1 : Math.max(0, 1 - (a - 0.42) / 0.25);
        if (a > 0.36 && a < 0.72) for (let k = 0; k < (a < 0.5 ? 3 : 1); k++) spawnDust(x + (Math.random() - 0.5) * f.w * sq, y + (Math.random() - 0.5) * 10 * sz, (Math.random() - 0.5) * 26, -(50 + Math.random() * 120), t, 450 + Math.random() * 500, 0.6 + Math.random() * 1.1, Math.random() < 0.5 ? f.c : runeCss);
        if (al <= 0) continue;
        ctx.save(); ctx.translate(x, y); ctx.scale(sq, sz); ctx.globalAlpha = al; ctx.font = f.font; ctx.fillStyle = f.c; ctx.fillText(f.ch, -f.w / 2, 0);
        ctx.shadowColor = runeCss; ctx.shadowBlur = 8; ctx.fillStyle = `rgba(${th.rune},${Math.min(1, 0.2 + pull * 0.8)})`; ctx.fillText(f.ch, -f.w / 2, 0); ctx.restore();
      }
      if (st.dustLive) for (let i = 0; i < DUST_MAX; i++) {
        const p = st.dust[i];
        if (!p.alive) continue;
        const a = (t - p.born) / p.life;
        if (a > 1) { p.alive = false; st.dustLive--; continue; }
        const s2 = (t - p.born) / 1000;
        ctx.globalAlpha = (1 - a) * 0.9; ctx.fillStyle = p.c; ctx.beginPath(); ctx.arc(p.x + p.vx * s2, p.y + p.vy * s2 - 90 * s2 * s2, p.r * (1 - a * 0.5), 0, TAU); ctx.fill();
      }
      ctx.globalAlpha = 1; ctx.restore();
    }
    // 光束脈衝抓字的本體在 odin-eye-text.js；這裡只留 span 簿記，每幀仍由同一個 rAF 呼叫。
    const { grab, measureRows: rowsMoved } = root.roOdinEyeText.create({ doc, log, st, dir: D, normal: NV, sm });
    function captureText(t) {
      let kept = 0; // 離開 LOG 的 span 就地剔除（幀內不 filter）
      for (let i = 0; i < st.taken.length; i++) if (log.contains(st.taken[i])) st.taken[kept++] = st.taken[i];
      st.taken.length = kept;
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
    const { syncView, revealClip, fullClip, debrisOf, showBattle, battleRow, hideBattle, shownRatio, FULL_GONE } = root.roOdinEyePost.full({ doc, log, win, st, sm, // 全開的視角／裁切／碎片／戰鬥訊息窗；時間軸仍是這裡的 progress
      statsOf: () => options.stats ?? doc.querySelector?.('.hunt-stats-window'), fullK: (t) => fullK(t), at: () => st.t0 + progress(now()), breakT: (s) => breakT(s) });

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
      safe(options.releaseDamage);
      postEnd(); restoreTaken();
      st.flyers.length = st.runes.length = 0; clearDust();
      if (st.field) {
        settleShards();
        for (const d of st.debris) d.born = breakT(d.s);
      }
      for (const c of [st.under, st.over, st.fx, st.rbl]) if (c) c.hidden = true;
      hideLegacy(); // st.rblShown = false, and the music
      hideDamage();
      setMask('');
      stopFrame();
    }
    function onVisibility() {
      if (!laidOut()) { pause(); return; }
      if (st.wanted && !st.opened) { start(false); return; }
      if (st.opened || st.closeAt !== null) { prepare(); syncScene(); schedule(); }
    }
    const skillSink = { effect: (id, entity, tick, related, last) => placeEffect(fx, id, entity, tick ?? now(), related, last), stop: token => fx?.stop(token) ?? 0 };
    // Legacy plays a skill when its packet is applied (Entity.js onEntityCastSkill / onEntityUseSkill -> EffectManager.js:968-1036 spamSkill, :1524-1525 onSkillAppear -> EffectManager.js:902). The lane's tick hands over the view it applied this frame (odin-sight-link.mjs tick), so the eye reads no sight for skills and needs no damage number first.
    function presentSkills(view, t) {
      if (legacy()) return; // Sight applies packets before this frame updates the canvas visibility.
      if (!scene || !st.opened) return;
      try { scene.presentSkillSight(view, skillSink, t); }
      catch (error) { if (fx) fxFault(fx.cueFailed, error); }
    }
    function frame() {
      st.frame = null;
      const t = now();
      if (!st.field) return;
      if (st.closeAt !== null && t - st.closeAt > 900) { finishClose(); return; }
      if (!visible()) { pause(); return; } // 分頁／文件隱藏：暫態效果立即收掉，尺寸／可見事件接續
      syncView(t);
      syncDamageWindow();
      st.sightAt = st.opened && (!options.sightActive || safe(options.sightActive) === true) ? t : null; // A lane that is not open has nothing to read: frames stay idle while its packets are held.
      if (options.sightFrame) { try { options.sightFrame(t); } catch { /* The lane never stops the eye's own frame. */ } }
      if (syncSight(true) && st.opened) freeSight();
      st.frames += 1;
      const th = themeStep(t);
      paintButton(th);
      applyMask(t);
      const rbl = legacy();
      if (rbl) showLegacy(rbl); else { hideLegacy(); const stage = st.opened ? safe(options.legacyScene) : null; if (stage?.active?.() === true) stage.size(st.layout.w, st.layout.h, st.dpr, st.view.x, st.view.y); } // D: a loading map gets the panel (projection) unseen
      if (st.opened && !rbl) {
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
      if (st.battle) for (const rec of records) for (const node of rec.addedNodes ?? []) battleRow(node); // 全開：戰鬥列逐行進訊息窗
      if (!visible() || !st.opened) return;
      rowsMoved(); // 各列矩形只在列變動時讀一次，抓字的幀內不讀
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
    function onScroll() { if (st.opened) rowsMoved(); } // 捲動會改各列相對 LOG 的位置
    function watch(on) {
      if (on) {
        doc.addEventListener?.('visibilitychange', onVisibility);
        log.addEventListener?.('scroll', onScroll, { passive: true });
        if (!st.observer && root.MutationObserver) { st.observer = new root.MutationObserver(onRows); st.observer.observe(log, { childList: true }); }
        if (!st.resize && root.ResizeObserver) {
          st.resize = new root.ResizeObserver(() => {
            if (!laidOut()) { pause(); return; }
            if (st.wanted && !st.opened) { start(false); return; }
            if (!st.opened && st.closeAt === null) return;
            const m = measure();
            if (st.opened) rowsMoved();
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
        log.removeEventListener?.('scroll', onScroll);
        st.observer?.disconnect(); st.observer = null;
        st.resize?.disconnect(); st.resize = null;
      }
    }
    function start(animate) {
      if (!laidOut() || !prepare()) { watch(true); return false; } // LOG 還沒排版（例如在別的分頁）：等尺寸出現再開
      st.opened = true; st.closeAt = null; rowsMoved();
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
    function full() {
      if (st.destroyed || !st.opened || st.full || st.closeAt !== null) return;
      const t = now(); motionValue = progress(t); motionAt = t; motionRate = 1; st.full = true; // 從半開目前位置接續、時間軸終點延長：同一個 rAF 把前沿推到整窗
      for (const s of st.field.shards) if (!s.rev) st.debris.push(debrisOf(s));
      win.classList.add('odin-eye-full'); showBattle(); schedule(); paintButton(null);
    }
    function open(animate = true) {
      if (st.destroyed || st.opened) return; // closing → reverse (#566); destroyed stays shut (#567)
      st.wanted = true; // 按鈕狀態立即反映；LOG 還沒排版時，畫面等尺寸出現才開始
      writeStored(storage, true); safe(() => options.onIntent?.(true));
      if (st.closeAt !== null) {
        reverseShatter(now(), true);
        st.opened = true; st.closeAt = null; win.dataset.odinEye = 'open'; rowsMoved(); prepare(); syncScene(); schedule();
        if (st.full) showBattle(); // 從全開關到一半又按：回到全開
      } else start(animate);
      paintButton(null);
    }
    function close() {
      fx?.clear();
      st.sightAt = null;
      resetDamageWindow();
      safe(options.releaseDamage); // The numbers' GL state goes with the engine's, before the 0.9 s closing animation.
      scene?.setActive(false);
      for (const c of [st.under, st.over]) c?.getContext?.('2d')?.clearRect(0, 0, c.width, c.height);
      ground?.close(); st.underKey = NaN; // 下層已清空：下一幀一定重畫
      st.wanted = false;
      writeStored(storage, false); safe(() => options.onIntent?.(false));
      if (!st.opened) { finishClose(); return; }
      if (st.full && progress(now()) <= halfEnd()) { st.full = false; win.classList.remove('odin-eye-full'); } // 前沿還沒越過半開終點：照半開關眼
      reverseShatter(now(), false);
      st.opened = false; st.closeAt = now(); st.flyers.length = 0;
      hideBattle(); // 半開與關眼時沒有戰鬥訊息窗；st.full 留到 finishClose，反向過場沿同一條時間軸退回
      hideDamage();
      if (st.fx) st.fx.hidden = true;
      hideLegacy();
      win.dataset.odinEye = 'closing';
      postEnd();
      paintButton(null);
      schedule();
    }
    function finishClose() {
      fx?.clear();
      safe(options.releaseDamage);
      stopFrame();
      st.opened = false; st.closeAt = null; st.full = false; hideBattle(); win.classList.remove('odin-eye-full');
      syncScene();
      postEnd(); restoreTaken(); watch(false);
      st.flyers.length = st.debris.length = st.runes.length = 0; clearDust();
      if (st.field) for (const s of st.field.shards) s.broken = false;
      for (const c of [st.under, st.over]) if (c) { c.hidden = true; c.getContext?.('2d')?.clearRect(0, 0, c.width, c.height); } st.underKey = NaN;
      if (st.fx) st.fx.hidden = true;
      hideLegacy();
      hideDamage();
      setMask('');
      win.classList.remove('odin-eye-open');
      delete win.dataset.odinEye;
      for (const name of ['--odin-eye-halo', '--odin-eye-rune', '--odin-eye-breath']) button.style?.removeProperty?.(name);
      paintButton(null);
    }
    function destroy() {
      if (st.destroyed) return;
      st.destroyed = true; st.wanted = false; safe(() => options.onIntent?.(false));
      ground?.close(); // destroy skips close(): abort in-flight ground loads and release ready textures here too
      finishClose(); fx?.destroy();
      scene?.destroy?.();
      button.removeEventListener?.('click', cycle);
      for (const node of [st.under, st.over, st.fx, st.damage]) node?.remove?.();
      st.under = st.over = st.fx = st.damage = st.field = st.tex = null;
      st.rbl?.remove?.(); st.rbl = null;
      st.hero = null;
      for (const rec of images.values()) rec.img.onload = rec.img.onerror = null;
      images.clear();
    }
    function toggle() { if (st.opened || st.wanted) close(); else open(true); }
    function cycle() { if (st.opened && !st.full && st.closeAt === null) full(); else toggle(); }
    button.addEventListener('click', cycle);
    paintButton(null);
    if (readStored(storage)) open(false); // 上次開著：直接回到開眼後的樣子，不重播震波
    else (options.idle ?? root.requestIdleCallback?.bind(root) ?? ((fn) => root.setTimeout?.(fn, 1500)))?.(() => { if (!st.destroyed && !st.opened && st.closeAt === null && laidOut() && st.layout.w > 40 && st.layout.h > 40) warm(st.layout); }); // 按下前先算網格；iOS Safari 沒有 requestIdleCallback
    const api = {
      toggle, cycle, full, open, close, destroy, sightChanged: () => syncActor(),
      closeKeepingIntent: () => { close(); writeStored(storage, true); }, // Not the player's close: the stored choice stays.
      isOpen: () => st.opened,
      damageLayer: () => st.opened && visible() ? st.damage : null,
      acceptDamageCue: cue => syncDamageWindow()
        && (!options.timeline || Date.parse(cue.occurredAt) + (timeline?.offset() ?? 0) >= damageSince) && !st.rblShown,
      projectDamage, projectDamageInto, trackDamage,
      presentSkills, // S15: the sight lane's tick (odin-sight-link.mjs) hands over the view it applied this frame
      legacyActive: () => st.rblShown, // G8L-211 plan B: Legacy's screen is the scene; its Damage and SoundManager own numbers and hit sounds
      onCombatCue: cue => { if (legacy()) return; try { if (st.opened && visible() && !st.destroyed) fx?.onCue(cue); } catch (error) { fxFault(fx.cueFailed, error); } },
      effect: (id, entity, tick = now(), related = false, last) => legacy() ? 0 : placeEffect(fx, id, entity, tick, related, last),
      stop: token => fx?.stop(token) ?? 0,
      forget: entity => { fx?.forget(entity); }, // K1: an entity's vanish (odin-sight-states vanish) ends the effects it owns, a packet row still ahead of its tick too.
      // S16-B: a state sound (EntityState.js Sound.playPosition) takes the FX sound outlet; fxEra changes whenever every held effect has ended (clear / free).
      sound: (file, entity, tick = now()) => { if (st.rblShown) return; if (st.opened && visible() && !st.destroyed) options.playEffect?.(file, tick, () => st.opened && visible(), view => options.soundCell?.(entity, view) || null, true); }, fxEra: () => fx?.era() ?? 0,
      fxStats: () => fx?.stats() ?? { enabled: false, active: 0, dropped: 0 },
      state: () => ({ open: st.opened || st.wanted, phase: st.closeAt !== null ? 'closing' : st.opened ? 'open' : 'closed', level: !st.opened && st.closeAt === null ? 'closed' : st.full ? 'full' : 'half', shown: shownRatio(), battle: st.battle !== null, running: st.frame !== null, observing: st.observer !== null, revealRatio: st.field?.revealRatio ?? 0, taken: st.taken.length, dust: st.dustLive, frames: st.frames }),
      field: () => st.field,
    };
    safe(() => options.onMount?.(api)); // Optional composition hook; both entry styles receive the same controller.
    return api;
  }

  root.roOdinEye = Object.freeze({ mount, buildField, theme, STORAGE_KEY });
})(typeof globalThis === 'object' ? globalThis : this);
