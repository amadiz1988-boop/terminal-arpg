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
  // R1c（使用者 12/06）：記住層級 0 關／1 半開／2 全開；舊版只存 '1'／'0'，'1' 即半開
  function readStored(storage) { try { const v = storage?.getItem(STORAGE_KEY); return v === '2' ? 2 : v === '1' ? 1 : 0; } catch { return 0; } }
  function writeStored(storage, level) { try { storage?.setItem(STORAGE_KEY, String(level)); } catch { /* 無痕或停用儲存：只影響下次開頁是否記得 */ } }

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
    const source = { live: options.live ?? (() => null), selfId: options.selfId ?? (() => null), observed: options.observed ?? (() => true), position: options.position ?? (() => null), sight: options.sight ?? (() => null) };
    const reduceMotion = () => { try { return Boolean(root.matchMedia?.('(prefers-reduced-motion: reduce)').matches); } catch { return false; } };
    const st = { opened: false, wanted: false, destroyed: false, sightAt: null, t0: -1e9, closeAt: null, field: null, tex: null, frame: null, under: null, over: null, fx: null, rbl: null, rblShown: false, rblSize: '', damage: null, damageSize: '', post: null, observer: null, resize: null, taken: [], flyers: [], dust: newDustPool(), dustLive: 0, dustAt: 0, debris: [], runes: [], lastR: 0, lastKill: -1e9, size: '', dpr: 1, frames: 0, hold: null, hint: null, hintTimer: null, waitPct: -1, mask: '', maskOp: '', full: false, view: { x: 0, y: 0, minX: 0, minY: 0, maxX: 0, maxY: 0 }, clip: null, halfClip: '', cwRev: '', cwRevOf: null, battle: null, layout: { w: 0, h: 0, left: 0, top: 0 },
      settled: false, still: false, sized: { size: null }, heard: [], heardAt: -Infinity, unseen: null }; // g211-fps-covered：過場走完的那一格起，沒變就不做（frame）；舞台收過的大小與音量（showLegacy）
    let damageActive = false, damageIdentity = null;
    function resetDamageWindow() { damageActive = false; safe(options.clearDamage); }
    function syncDamageWindow() {
      const identity = safe(options.combatIdentity);
      const same = damageIdentity !== null && identity?.charId === damageIdentity.charId && identity?.session === damageIdentity.session && identity?.heroId === damageIdentity.heroId; // 每格問一次：比三個值，不組字串
      const active = !st.destroyed && st.opened && st.wanted && visible()
        && (!options.combatIdentity || (Number(identity?.charId) > 0 && Number(identity?.heroId) > 0));
      if (active !== damageActive || !same) {
        resetDamageWindow(); damageActive = active; damageIdentity = identity ?? {};
      }
      return active;
    }
    // Runs on open/resume/resize, never inside a frame. The numbers' GL state is Legacy's Damage.init (Renderer/MapRenderer.js:624): made here, not on a cue.
    const syncScene = () => {
      syncDamageWindow();
      if (st.opened) fx?.preload();
      if (st.opened) safe(options.prepareDamage);
    };
    let motionAt = 0, motionValue = 0, motionRate = 1;
    const halfEnd = () => st.field.collapseMs + 1000, motionEnd = () => halfEnd() + (st.full ? st.field.fullMs + 1000 : 0); // 全開接在半開之後，同一條可逆時間軸
    const progress = (t) => Math.max(0, Math.min(motionEnd(), motionValue + (t - motionAt) * motionRate));
    const shardTime = (t) => st.t0 + progress(t);
    const fullK = (t) => cl((progress(t) - halfEnd()) / st.field.fullMs, 0, 1), fullFront = (t) => st.field.fullR0 + ((progress(t) - halfEnd() - 80) / 1000) * st.field.speed; // 前沿與半開 #log 遮罩同樣慢 80 ms
    function reverseShatter(t, opening) {
      motionValue = progress(t); motionAt = t;
      motionRate = opening ? 1 : -motionValue / 900;
    }

    // R4b（使用者 12/05）：過場（關→半開、半開→全開、全開→關）跑完之前按鈕不收；時間軸到終點（或被暫停／跳過而收齊）就解鎖，不靠計時器
    // R5（中控 12/05 裁定 B）：按了開眼但 LOG 還沒排版成功（wanted、未 start）也算過場中；頁面不可見或 LOG 沒有尺寸時不鎖，不會永遠鎖住
    const pending = () => st.wanted && !st.opened && visible();
    // R3 審查 2(a)：等地圖第一幀（st.hold，蓄力中）不算過場——慢網路的玩家這時可以關眼，按鈕也不變淡
    const busy = () => st.hold === null && (pending() || Boolean(raf) && st.field !== null && (st.closeAt !== null ? progress(now()) > 0 : st.opened && progress(now()) < motionEnd()));
    // R5（中控 12/05 裁定 1b）：連按不換段——距上一下（含被鎖擋掉的）不到 0.4 s 的點擊不算；一直快速點只停在第一段，停手 0.4 s 再按才進下一段
    const QUIET_MS = 400;
    let lastTap = -Infinity;
    // R1d（使用者 12/06）：可探索地圖（Native explore.mapExplorable）鎖全開，按鈕停用；進城就把記住的層級寫成全開
    let locked = false;
    const remember = (level) => { writeStored(storage, level); safe(() => options.onLevel?.(level)); }; // 每次改層級都經過這裡：0 關、1 半開、2 全開
    // 維護中（使用者 12/15 R3）：全服維護開關（心跳帶來）或視野連線重試用盡；兩者任一為真，眼不開、按鈕只提示。恢復時 maintenanceChanged 讓按鈕自己回正常。
    const MAINT_TEXT = '奧丁之眼維護中', HINT_MS = 2500;
    const maintenance = () => safe(options.maintenance) === true;
    function showHint(text) {
      if (!st.hint) { st.hint = doc.createElement('div'); st.hint.className = 'odin-eye-hint'; st.hint.setAttribute('role', 'status'); log.after?.(st.hint); }
      st.hint.textContent = text; st.hint.hidden = false;
      if (st.hintTimer !== null) root.clearTimeout?.(st.hintTimer);
      st.hintTimer = root.setTimeout?.(() => { st.hintTimer = null; if (st.hint) st.hint.hidden = true; }, HINT_MS) ?? null;
    }
    const painted = { on: null, lock: null, title: null }; // 按鈕現在寫著什麼
    function maintenanceChanged() {
      if (st.destroyed) return;
      if (maintenance() && (st.opened || st.wanted)) { const kept = readStored(storage); close(); remember(kept); } // 不是玩家關的：記住的層級留著，維護結束後玩家自己按開
      paintButton(null);
    }
    function paintButton(th) {
      const on = st.opened || st.wanted, lock = locked || busy();
      const maint = maintenance(); // 維護中：眼收著、按了只跳短提示（不 disabled，點擊還要收得到）
      const title = maint ? MAINT_TEXT : !on ? '打開奧丁之眼' : st.full || st.closeAt !== null || st.hold !== null ? '關閉奧丁之眼' : '全開奧丁之眼'; // 三段：下一按要做什麼
      if (!th || on !== painted.on || lock !== painted.lock || title !== painted.title) { // g211-fps-main：每幀來一次（th），字沒變就不重寫；按鈕只有這裡會寫，維護中從 title 看得出來
        Object.assign(painted, { on, lock, title });
        if (button.disabled !== lock) button.disabled = lock; // 沿用 game-glass.css:164 的 button:disabled 變淡
        button.setAttribute('aria-pressed', on ? 'true' : 'false');
        button.title = title;
        button.classList.toggle('is-maintenance', maint); button.setAttribute('aria-disabled', maint ? 'true' : 'false');
        button.classList.toggle('is-on', on); if (!th) button.classList.toggle('is-full', on && st.full); // is-full 只在狀態改變時（不在每幀）
      }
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
      st.settled = st.still = false; hideFrom(null);
      const m = measure();
      if (!(m.w > 40 && m.h > 40)) return false;
      warm(m);
      st.dpr = Math.min(2, Math.max(1, root.devicePixelRatio || 1));
      st.sceneDpr = Math.max(1, root.devicePixelRatio || 1); // Legacy's scene at the device's own ratio, as its Renderer.resize (Renderer.js:298); 2D layers keep 2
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
    const { prepareDamage, projectDamage, projectDamageInto, trackDamage, syncSight, placeEffect, hideDamage, damageMask } = root.roOdinEyeDamage.create({
      doc, log, st, CELL, ZM, FEET, GROUND_CELL: 35 / ZM, safe, source, visible,
    });
    const fx = null; // R3: the self-written FX engine is archived (archive/self-written/odin-fx-engine.mjs); Legacy's EffectManager plays every effect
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
        takeMask(st.fx);
      }
      if (st.rbl && st.damage) takeMask(st.rbl); // Legacy 畫布也一樣：開眼時跟著前沿露出，不從還沒碎的 LOG 玻璃底下透出來；前沿走完就沒有遮罩
    }
    function takeMask(el) {
      if (el.style.maskImage === st.damage.style.maskImage) return;
      for (const key of ['maskImage', 'webkitMaskImage', 'maskSize', 'webkitMaskSize', 'maskRepeat', 'webkitMaskRepeat']) el.style[key] = st.damage.style[key];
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

    // G8L-211 A1 R3（使用者 12/02：自寫版退場封存，archive/self-written/odin-eye-battle-view.js）：眼裡唯一的畫面是 Legacy（odin-rbl-stage.mjs）。
    // Legacy 還沒有畫面（地圖在途、樹裡沒有這張地圖、載入失敗）時，洞裡只寫「地圖準備中」：不跳 Legacy 的錯誤框（MapRenderer.js:600-603），LOG 與全開戰鬥訊息照常。
    // G8L-211 odin-smooth：字與讀條（樣式 B：白色 3px 細線＋百分比，無框無底色）畫在最先露出的右上角（主角位置在半開時還被 LOG 蓋著）；
    // 還在等地圖（st.waitPct >= 0）才畫讀條，原廠載入中也是圖＋讀條（UI/Background.js:308-331 setPercent）。
    function preparing(ctx) {
      const W = st.field.W, p = Math.max(0, st.waitPct);
      ctx.save(); ctx.setTransform(st.dpr, 0, 0, st.dpr, 0, 0); // 裁切（碎片／前沿）已在裝置座標，保留
      ctx.fillStyle = '#15131e'; ctx.fillRect(0, 0, W, st.field.H);
      const art = st.waitPct >= 0 ? safe(() => options.legacyScene?.()?.loadingImage?.()) : null; // 原廠的 loading 圖（鋪滿、置中裁切）
      if (art) { const k = Math.max(W / art.naturalWidth, st.field.H / art.naturalHeight); ctx.drawImage(art, (W - art.naturalWidth * k) / 2, (st.field.H - art.naturalHeight * k) / 2, art.naturalWidth * k, art.naturalHeight * k); }
      ctx.font = '14px "Noto Sans TC","Microsoft JhengHei",sans-serif'; ctx.textAlign = 'right'; ctx.textBaseline = 'middle';
      ctx.fillStyle = 'rgba(223,240,255,.85)'; ctx.fillText(safe(options.sceneStatus) || '地圖準備中', W - (st.waitPct >= 0 ? 56 : 16), 26);
      if (st.waitPct >= 0) { ctx.fillText(`${p}%`, W - 16, 26); ctx.fillStyle = 'rgba(255,255,255,.25)'; ctx.fillRect(W - 136, 40, 120, 3); ctx.fillStyle = '#fff'; ctx.fillRect(W - 136, 40, 1.2 * p, 3); }
      ctx.restore();
    }
    // G8L-211 odin-smooth B：按下後地圖還沒畫出第一幀（options.sceneWait）就先不裂開——時間軸停在 0（按鈕照常亮起呼吸），眼睛下方一條細線讀條；
    // 第一幀就緒或等滿 HOLD_MAX_MS 才開始裂（逾時後洞裡是上面的等待畫面，不是黑的）。原廠同樣讓遊戲在 loading 圖後面先跑起來才揭開（MapRenderer.js:630-650）。
    const HOLD_MAX_MS = 8000;
    function waitBar(pct) {
      if (pct === st.waitPct) return; st.waitPct = pct; // 只在數字變動時寫樣式
      button.classList.toggle('is-waiting', pct >= 0);
      if (pct >= 0) button.setAttribute('aria-busy', 'true'); else button.removeAttribute?.('aria-busy');
      button.style?.setProperty?.('--odin-eye-load', String(Math.max(4, pct) / 100));
    }
    function holdShatter(t) {
      const waiting = st.opened && safe(options.sceneWait) === true;
      waitBar(waiting ? Math.round(Number(safe(() => (options.scenePercent ? options.scenePercent() : options.legacyScene?.()?.loadPercent?.()))) || 0) : -1); // r9: the page's share (app.js scenePercent) where it gives one
      if (st.hold === null) return;
      if (waiting && t - st.hold < HOLD_MAX_MS) { st.t0 = t; motionAt = t; return; }
      st.hold = null; postStart();
    }
    // G8L-211 map-stuck（12/06）→ 統推掃尾 V4（中控 12/15 裁定、使用者 R3 改版）：頁面**不再自己關再開視野意圖**（那等於自動重送指令，鐵律 8），也不出任何按鈕。
    // 等待畫面直接寫真實狀態（options.sceneStatus：視野連線自己的狀態，連線中／重新連線中（第 N 次）；沒有就是「地圖準備中」）。
    // 視野連線退避重連用盡 → 連線那邊關眼（closeView）並進維護：按鈕變「維護中」、按了只跳短提示、不做事（options.maintenance，見 cycle／maintenanceChanged）。
    // 原廠對照：載入失敗是錯誤框停在 loading（MapRenderer.js:600-603），沒有自動重試；重連由連線層退避（NetworkManager.js 的 reconnect 屬使用者操作）。
    function safe(fn) { try { return typeof fn === 'function' ? fn() : null; } catch { return null; } }

    function drawUnder(t) {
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
      if (st.opened && !st.rblShown) preparing(ctx); // 關眼過場（closeAt）不再讀世界：Renderer.stop 之後 Legacy 不重畫（Engine/MapEngine.js:864-866），過場只播碎片回復
      ctx.restore();
    }
    // G8L-211 plan B (R3: always): Legacy's own screen (odin-rbl-stage.mjs) is the eye's one scene; its canvas sits where the FX layer sat, with the
    // same box and reveal clip.
    // 12/02 D: only once its map has loaded and been drawn (stage.ready): Legacy hides that behind its loading image (MapRenderer.js:221-232, :630-650);
    // meanwhile the eye shows 地圖準備中 (preparing above; R3: its own picture is archived), not a black canvas.
    function legacy() { const stage = st.opened ? safe(options.legacyScene) : null; return stage?.active?.() === true && stage.ready?.() !== false ? stage : null; }
    function showLegacy(stage, t) {
      const c = stage.canvas, m = st.layout, z = st.sized, v = st.view;
      if (st.rbl !== c) { st.rbl = c; c.className = 'odin-eye-layer odin-eye-rbl'; c.setAttribute('aria-hidden', 'true'); c.style.pointerEvents = 'none'; }
      if (c.parentNode !== st.under.parentNode) st.under.after?.(c); // first show, or Legacy put it on body (Renderer.show)
      // U1 (12/05): fully open and the reveal done (no clip), the scene also runs up under the LOG titlebar (m.top above the LOG), the titlebar
      // laid over it like Legacy's UI over its full-window canvas (Renderer.js:138-140, :300-301); same scale and hero spot (cy and the scale height).
      const bleed = st.full && st.clip === 'none' ? m.top : 0, key = `${st.size}/${bleed}`;
      if (st.rblSize !== key) { // the LOG box changed (prepare): same box and clip as the FX layer
        Object.assign(c.style, { left: `${m.left}px`, top: `${m.top - bleed}px`, width: `${m.w}px`, height: `${m.h + bleed}px`, clipPath: st.damage.style.clipPath }); takeMask(c); // 第一次露出、藏過再露出
        st.rblSize = key;
        win.classList.toggle('odin-eye-bleed', bleed > 0);
      }
      if (z.size !== stage.size || z.w !== m.w || z.h !== m.h || z.bleed !== bleed || z.dpr !== st.sceneDpr || z.x !== v.x || z.y !== v.y) { // z.size：手機量測頁會換掉它（odin-fxprobe.mjs）
        Object.assign(z, { size: stage.size, w: m.w, h: m.h, bleed, dpr: st.sceneDpr, x: v.x, y: v.y });
        stage.size(m.w, m.h + bleed, st.sceneDpr, st.view.x, st.view.y + bleed, m.h);
      }
      if (soundChanged() || t - st.heardAt >= SOUND_MS) { st.heardAt = t; stage.syncVolume?.(); }
      st.rblStage = stage; stage.music?.(true); // G8L-211: Legacy's own BGM while its screen shows, the lobby's music rests
      c.hidden = false; st.rblShown = true;
      if (st.fx) st.fx.hidden = true;
    }
    // 組成音量的那幾個值（options.sceneSound）有一個不一樣就馬上說；沒給就照舊每格說。保險半秒一次：iPhone 自己把原曲停掉時，舞台在這裡接回來（odin-rbl-stage.mjs musicPlayback）。
    const SOUND_MS = 500;
    function soundChanged() {
      const asks = options.sceneSound;
      if (!asks) return true;
      let changed = false;
      for (let i = 0; i < asks.length; i++) { const now = asks[i](); if (now !== st.heard[i]) { st.heard[i] = now; changed = true; } }
      return changed;
    }
    // 半開走完：LOG 蓋著的那六成，舞台不畫（stage.unseen，odin-unseen.mjs）。一要動（往全開、關眼、換尺寸、藏起來）就先還回去，舞台下一格就是整張。
    const HIDDEN_GAP = 34; // 裝置點：odin-unseen.mjs 的 MARGIN 32＋畫布取整
    function hideFrom(list) { if (st.unseen === list) return; st.unseen = list; safe(() => st.rblStage?.unseen?.(list)); }
    function hideLegacy() {
      hideFrom(null);
      st.sized.size = null; st.heardAt = -Infinity; // 下次露出來一定重說
      if (st.rbl) st.rbl.hidden = true;
      st.rblSize = ''; win.classList.remove('odin-eye-bleed'); // U1: the titlebar glass comes back with the hidden scene
      st.rblShown = false;
      safe(() => st.rblStage?.music?.(false)); // the original BGM stops, the lobby's music comes back
    }
    function drawOver(t, th) {
      const c = st.over, ctx = c?.getContext?.('2d'), f = st.field, fx = fxLevel(t), tex = st.tex;
      if (!ctx) return;
      const mt = shardTime(t), moving = progress(t) < motionEnd();
      // M22：全開穩定（隆起、光束、盧恩都隨前沿淡完 fx＝0；半開 fx 恆 >0）、碎片不動、沒有飛字與粒子時，上層整張是空的：縮成 0、不畫；
      // 一有東西要畫（反向過場、飛字）就在同一幀照 prepare 的尺寸補回再畫，不閃。關眼完成（M12）與分頁暫停時不跑幀，恢復時 onVisibility 先 prepare。
      if (fx <= 0 && !moving && !st.flyers.length && !st.dustLive) { if (c.width) Object.assign(c, { width: 0, height: 0 }); return; }
      if (!c.width) prepare();
      ctx.setTransform(1, 0, 0, 1, 0, 0); ctx.clearRect(0, 0, c.width, c.height);
      ctx.setTransform(st.dpr, 0, 0, st.dpr, 0, 0); glow?.frame(th, st.dpr);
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
    const { syncView, revealClip, fullClip, hiddenTriangles, debrisOf, showBattle, battleRows, hideBattle, shownRatio, FULL_GONE } = root.roOdinEyePost.full({ doc, log, win, st, sm, // 全開的視角／裁切／碎片／戰鬥訊息窗；時間軸仍是這裡的 progress
      statsOf: () => options.stats ?? doc.querySelector?.('.hunt-stats-window'), fullK: (t) => fullK(t), at: () => st.t0 + progress(now()), breakT: (s) => breakT(s) });

    // The eye outlives anything FX does while reporting a fault.
    function fxFault(report, error) { try { report(error); } catch (failure) { root.console?.warn?.('Odin FX fault', failure); } }
    function visible() { return doc.visibilityState !== 'hidden' && st.layout.w > 0 && st.layout.h > 0; } // No layout read in frames or cues (RBL's render path reads no DOM).
    function laidOut() { measure(); return visible(); } // Only opening, ResizeObserver, visibilitychange and a kill line read layout.
    function settleShards() { for (const s of st.field.shards) s.broken = s.rev; st.t0 = now() - st.field.collapseMs - DUR; motionAt = now(); motionValue = motionEnd(); motionRate = 1; }
    function freeSight() { safe(options.clearDamage); try { if (fx?.stats().enabled) { fx.free(); fx.preload(); } } catch (error) { fxFault(fx.fail, error); } } // MapRenderer.js:238-240 Damage.free, EffectManager.free (a sound already waiting still plays, :735). The eye stays open, so the engine gets ready again; one a fault halted stays off until the eye next opens or resumes.
    function pause() {
      st.sightAt = null; st.hold = null; // 隱藏時不再等：回來直接是開好的樣子
      st.settled = st.still = false;
      resetDamageWindow();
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
      safe(() => options.legacyScene?.()?.away?.(true)); // FPS-4 g：看不到了（切到背包等頁）；眼睛再跑起來，每格的 size 就把它收回
      hideDamage();
      setMask('');
      stopFrame();
      paintButton(null); // 過場已收齊：立刻解鎖，不等下一幀
    }
    function onVisibility() {
      if (!laidOut()) { pause(); return; }
      if (st.wanted && !st.opened) { start(false); return; }
      if (st.opened || st.closeAt !== null) { prepare(); syncScene(); schedule(); }
    }
    function frame() {
      st.frame = null;
      const t = now();
      if (!st.field) return;
      if (st.closeAt !== null && t - st.closeAt > 900) { finishClose(); return; }
      if (!visible()) { pause(); return; } // 分頁／文件隱藏：暫態效果立即收掉，尺寸／可見事件接續
      holdShatter(t);
      syncView(t);
      syncDamageWindow();
      st.sightAt = st.opened && (!options.sightActive || safe(options.sightActive) === true) ? t : null; // A lane that is not open has nothing to read: frames stay idle while its packets are held.
      if (options.sightFrame) { try { options.sightFrame(t); } catch { /* The lane never stops the eye's own frame. */ } }
      if (syncSight(true) && st.opened) freeSight();
      st.frames += 1;
      const th = themeStep(t);
      // 過場與等地圖那幾格照舊每格；走完後（settled：上一格已經用最後的值畫過）按鈕只在換色那一格寫，全螢幕蓋著標題列就不寫；遮罩不再重算。會改按鈕字的地方都自己叫 paintButton(null)。
      const settled = st.closeAt === null && st.hold === null && progress(t) >= motionEnd(), was = settled && st.settled;
      if (!was || (th !== st.buttonTheme && !doc.documentElement?.classList?.contains('odin-fs'))) paintButton(th);
      if (!was) applyMask(t);
      const rbl = legacy();
      if (rbl) { showLegacy(rbl, t); hideFrom(rbl.unseen && was && !st.full && st.clip === st.halfClip ? hiddenTriangles(HIDDEN_GAP / st.sceneDpr) : null); } else { hideLegacy(); const stage = st.opened ? safe(options.legacyScene) : null; if (stage?.active?.() === true) stage.size(st.layout.w, st.layout.h, st.sceneDpr, st.view.x, st.view.y); } // D: a loading map gets the panel (projection) unseen
      drawUnder(t);
      if (!was || !st.still) { drawOver(t, th); captureText(t); } // still：走完了、上層是空的（只有全開會）、沒有亮著的光束也沒有抓著的字——這時光束與抓字只會被這兩支自己點起來
      postFrame(t, th);
      st.settled = settled;
      st.still = settled && !st.over?.width && !st.taken.length && !st.flyers.length && !st.dustLive && st.field.beams.every(dark);
      schedule();
    }
    const dark = b => b.I <= 0;
    function schedule() { if (!st.frame && raf) st.frame = raf(frame); }
    function stopFrame() { if (st.frame !== null) (options.cancelAnimationFrame ?? root.cancelAnimationFrame?.bind(root))?.(st.frame); st.frame = null; }
    function onRows(records) {
      st.taken = st.taken.filter((span) => log.contains(span));
      if (st.battle) battleRows(records.flatMap((rec) => Array.from(rec.addedNodes ?? []))); // 全開：戰鬥列逐行進訊息窗
      if (!visible() || !st.opened) return;
      rowsMoved(); // 各列矩形在列變動後的下一個抓字 pass 讀一次（odin-eye-text.js）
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
      st.t0 = animate ? now() : now() - st.field.collapseMs - DUR;
      motionAt = now(); motionValue = animate ? 0 : motionEnd(); motionRate = 1;
      st.hold = animate && safe(options.sceneWait) === true ? now() : null; // 地圖第一幀還沒好：先不裂（holdShatter）
      seedDebris();
      for (const s of st.field.shards) s.broken = !animate && s.rev;
      if (st.full) { win.classList.add('odin-eye-full'); showBattle(); } // 直接回到全開（restore）：時間軸與碎片已照全開算好
      win.classList.add('odin-eye-open');
      win.dataset.odinEye = 'open';
      watch(true);
      if (animate && st.hold === null) postStart();
      applyMask(now());
      schedule();
      return true;
    }
    function full() {
      if (st.destroyed || !st.opened || st.full || st.closeAt !== null) return;
      hideFrom(null); const t = now(); motionValue = progress(t); motionAt = t; motionRate = 1; st.full = true; remember(2); // 從半開目前位置接續、時間軸終點延長：同一個 rAF 把前沿推到整窗
      for (const s of st.field.shards) if (!s.rev) st.debris.push(debrisOf(s));
      win.classList.add('odin-eye-full'); showBattle(); schedule(); paintButton(null);
    }
    function open(animate = true) {
      if (st.destroyed || st.opened || maintenance()) return; // 維護中不開、不送視野意圖 // closing → reverse (#566); destroyed stays shut (#567)
      st.wanted = true; // 按鈕狀態立即反映；LOG 還沒排版時，畫面等尺寸出現才開始
      remember(st.full ? 2 : 1); safe(() => options.onIntent?.(true));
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
      for (const c of [st.under, st.over]) c?.getContext?.('2d')?.clearRect(0, 0, c.width, c.height);
      st.underKey = NaN; // 下層已清空：下一幀一定重畫
      st.wanted = false;
      remember(0); safe(() => options.onIntent?.(false));
      if (!st.opened) { finishClose(); return; }
      if (st.full && progress(now()) <= halfEnd()) { st.full = false; win.classList.remove('odin-eye-full'); } // 前沿還沒越過半開終點：照半開關眼
      reverseShatter(now(), false);
      st.opened = false; st.closeAt = now(); st.flyers.length = 0; st.hold = null;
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
      st.hold = null; waitBar(-1);
      syncScene();
      postEnd(); restoreTaken(); watch(false);
      st.flyers.length = st.debris.length = st.runes.length = 0; clearDust();
      if (st.field) for (const s of st.field.shards) s.broken = false;
      for (const c of [st.under, st.over]) {
        if (!c) continue;
        c.hidden = true;
        c.width = 0;
        c.height = 0;
      }
      st.underKey = NaN;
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
      finishClose(); fx?.destroy();
      button.removeEventListener?.('click', cycle);
      for (const k of ['pointerdown', 'mousedown']) bar?.removeEventListener?.(k, tapped, true);
      for (const node of [st.under, st.over, st.fx, st.damage, st.hint]) node?.remove?.();
      st.under = st.over = st.fx = st.damage = st.field = st.tex = null;
      st.rbl?.remove?.(); st.rbl = null;
    }
    // 不播過場回到某層級：全開先標 st.full，start(false) 依它把時間軸與碎片算到全開終點
    function restore(level) {
      if (st.destroyed || level === 0 || maintenance()) return;
      if (st.closeAt !== null) finishClose();
      st.full = level === 2;
      open(false);
    }
    function lockFull(on) {
      if (st.destroyed || on === locked) return;
      locked = on;
      if (on) { // 進城（使用者 12/06）：不管記住什麼都直接全開、不播破碎過場（半開不走 full() 的碎裂，收起再直接回全開）；open 把記住層級寫成全開
        if (st.opened && !st.full) finishClose(); // 關到一半的交給 restore 收
        restore(2);
      } else { // 離開可探索地圖：照記住的層級（進城寫了全開，玩家在狩獵圖自己改才變）
        const level = readStored(storage), shown = !(st.opened || st.wanted) ? 0 : st.full ? 2 : 1;
        if (level === 0) { if (shown) close(); } else if (level !== shown) { if (st.opened) finishClose(); restore(level); }
      }
      paintButton(null);
    }
    function toggle() { if (st.opened || st.wanted) close(); else open(true); }
    function cycle() { if (maintenance()) { showHint(MAINT_TEXT); return; } if (locked) return; const t = now(), quiet = t - lastTap >= QUIET_MS; lastTap = t; if (!quiet || busy()) return; if (st.opened && !st.full && st.closeAt === null && st.hold === null) full(); else toggle(); }
    // 鎖住時 disabled 按鈕收不到 click（瀏覽器仍送 pointerdown 並冒泡；有的觸控模擬只把 mousedown 給父層）：在父層記下落在按鈕範圍的這一下
    function tapped(e) {
      if (!button.disabled) return; // 沒鎖：這一下交給 click → cycle 記
      const r = button.getBoundingClientRect();
      if (e.clientX >= r.left && e.clientX <= r.right && e.clientY >= r.top && e.clientY <= r.bottom) lastTap = now();
    }
    const bar = button.parentNode;
    button.addEventListener('click', cycle);
    for (const k of ['pointerdown', 'mousedown']) bar?.addEventListener(k, tapped, true);
    paintButton(null);
    if (readStored(storage)) restore(readStored(storage)); // 上次開著：直接回到記住的層級（半開／全開），不重播震波
    else (options.idle ?? root.requestIdleCallback?.bind(root) ?? ((fn) => root.setTimeout?.(fn, 1500)))?.(() => { if (!st.destroyed && !st.opened && st.closeAt === null && laidOut() && st.layout.w > 40 && st.layout.h > 40) warm(st.layout); }); // 按下前先算網格；iOS Safari 沒有 requestIdleCallback
    const api = {
      toggle, cycle, full, open, close, destroy,
      maintenanceChanged,
      closeKeepingIntent: () => { const kept = readStored(storage); close(); remember(kept); }, // Not the player's close: the stored level stays.
      lockFull, // R1d: the page passes Native's explore.mapExplorable
      isOpen: () => st.opened,
      damageLayer: () => st.opened && visible() ? st.damage : null,
      watchRows: list => st.observer?.observe(list, { childList: true }), // 全螢幕蓋著時戰鬥列收在沒掛上頁面的清單（native-log-presentation.js logRows）：擊殺照樣當下知道
      refillBattle() { st.observer?.takeRecords?.(); rowsMoved(); battleRows([]); }, // 離開全螢幕（app.js pageUncovered）：收著的列整批搬回來，不是新的列、不是新的擊殺；戰鬥訊息窗接上蓋著時留的那幾列
      acceptDamageCue: () => { syncDamageWindow(); return false; }, // R3: Legacy's Damage draws the numbers (odin-rbl-feed); the eye's own layer is retired with the self-written scene
      projectDamage, projectDamageInto, trackDamage,
      legacyActive: () => st.rblShown, // G8L-211 plan B: Legacy's screen is the scene; its Damage and SoundManager own numbers and hit sounds
      onCombatCue: cue => { if (legacy()) return; try { if (st.opened && visible() && !st.destroyed) fx?.onCue(cue); } catch (error) { fxFault(fx.cueFailed, error); } },
      effect: (id, entity, tick = now(), related = false, last) => legacy() ? 0 : placeEffect(fx, id, entity, tick, related, last),
      stop: token => fx?.stop(token) ?? 0,
      forget: entity => { fx?.forget(entity); }, // K1: an entity's vanish (odin-sight-states vanish) ends the effects it owns, a packet row still ahead of its tick too.
      // S16-B: a state sound (EntityState.js Sound.playPosition) takes the FX sound outlet; fxEra changes whenever every held effect has ended (clear / free).
      sound: (file, entity, tick = now()) => { if (st.rblShown) return; if (st.opened && visible() && !st.destroyed) options.playEffect?.(file, tick, () => st.opened && visible(), view => options.soundCell?.(entity, view) || null, true); }, fxEra: () => fx?.era() ?? 0,
      fxStats: () => fx?.stats() ?? { enabled: false, active: 0, dropped: 0 },
      state: () => ({ open: st.opened || st.wanted, phase: st.closeAt !== null ? 'closing' : st.opened ? 'open' : 'closed', level: !st.opened && st.closeAt === null ? 'closed' : st.full ? 'full' : 'half', shown: shownRatio(), holding: st.hold !== null, waiting: st.waitPct, battle: st.battle !== null, running: st.frame !== null, observing: st.observer !== null, revealRatio: st.field?.revealRatio ?? 0, taken: st.taken.length, dust: st.dustLive, frames: st.frames }),
      field: () => st.field,
    };
    safe(() => options.onMount?.(api)); // Optional composition hook; both entry styles receive the same controller.
    return api;
  }

  root.roOdinEye = Object.freeze({ mount, buildField, theme, STORAGE_KEY });
})(typeof globalThis === 'object' ? globalThis : this);
