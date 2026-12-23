// G8L-211 immersive-hunt-crash → crash-report（使用者 12/17：當機自動回報，要輕便）：遊戲頁的真機紀錄。桌機量不到 iPhone 卡死，所以手機自己留證據：
// 地圖畫面每 10 秒一筆水位（開頁多久、地圖、模式、幀率、最長一幀、畫面增強等級、畫質平衡器第幾級（lv）、貼圖／緩衝存活數、主畫布像素、JS heap 有才記），加上進出沉浸、分格、
// 收回、context lost、未捕捉錯誤、切到背景（hide）與回來（show）。只存在 localStorage、只留最近 20 筆（平衡器升降另有 10 筆的位子）；不上傳、不連線。
// 規則：pagehide 或切到背景（含部署換版的重新整理、登出：都是頁面導覽）寫 hide＝正常；連線被其他視窗接管（頁面不離開）由 app.js pauseDiary 寫 hide 並停記。
// 最後一筆不是 hide＝上次在可見中沒有正常離開＝疑似當機；只有這種才在下次開頁由 app.js 走既有 /api/web-experience/telemetry 送一次。
// 不記帳號、金鑰、聊天；只有數字、固定的種類字、地圖名、錯誤訊息前 120 字與檔名。手機 CPU 使用率與系統記憶體瀏覽器拿不到，不記。
// 借鏡：lobby-rotate-diag.mjs normalizeRotateDiag（同一個滾動紀錄檔的白名單正規化，伺服器用同一個函式）。原廠對照見 g211-crash-report REPORT。
// G8L-211 iphone-hang（12/17：iPhone 14 Pro 開頁約 40 秒就死，只留下一筆）：開頁前 90 秒每 5 秒一筆（early），之後照舊每 10 秒。
export const DIARY = Object.freeze({ key: 'odin.hunt.diary', keep: 20, levels: Object.freeze([3, 7]), everyMs: 10000, earlyMs: 5000, earlyS: 90 });
const ACTION = 'immersive_hunt_diag';
// iphone-hang 17:15（使用者：一按狩獵沉浸就卡死）：enterPress＝按下當下、任何配置之前先寫；step＝進場每一步做完（step 欄是哪一步）；restored＝context 回來。
// strike（R42，使用者 iPhone 出招沒聲音）：諸神黃昏斷界一刀演完寫一筆，snd＝每一聲「名稱:響了/叫了@最晚毫秒~輸出峰值-沒響的原因x幾次」（odin-strike-sound.mjs end）；最近 3 刀不會被水位擠掉，正常離開也會送。
const KINDS = new Set(['enter', 'exit', 'tick', 'comicStart', 'comicEnd', 'fold', 'lost', 'error', 'show', 'hide', 'enterPress', 'step', 'restored', 'level', 'strike', 'fxprobe']), STRIKES = 3, SENT = new Set(['strike', 'level', 'fxprobe']); // SENT：正常離開也送的；fxprobe：手機一鍵實測的結果（odin-fxprobe.mjs，網址帶 ?fxprobe=1 才會有），留最近一次； level：畫質平衡器升降（odin-balance.mjs；使用者 12/23 手機待機也收到最低，那時查不到原因）：was → lv 哪級到哪級、step 原因、avgMs 當時一秒平均幾毫秒、load 還在載圖、mobs 幾隻怪、full 全螢幕、look 抬頭看；哪張地圖、狩獵或城鎮都記，最早 3 筆＋最近 7 筆不會被水位擠掉（剛開頁那段最要緊），正常離開也會送
const NUMBERS = ['t', 'up', 'fps', 'worstMs', 'comicMaxMs', 'pipLevel', 'canvasM', 'heapMB', 'comics', 'gfx', 'tex', 'buf', 'texMB', 'canvasMB', 'samples', 'lv', 'was', 'avgMs', 'load', 'mobs', 'full', 'look'];
const WORDS = { shot: /^[A-Za-z0-9:_-]{1,24}$/, map: /^[A-Za-z0-9@._-]{1,24}$/, mode: /^(?:hunt|immersive|explore|full)$/, step: /^[a-z0-9]{1,16}$/, msg: /^[^<>\n]{1,120}$/, file: /^[\w.-]{1,60}$/, snd: /^[\w:/@~. -]{1,400}$/, fx: /^[\w:;/.-]{1,700}$/ };
const DEVICE = { os: /^(?:ios|android|desktop)$/, browser: /^[A-Za-z]{1,16}$/, screen: /^\d{2,5}x\d{2,5}$/, web: /^[\w.-]{1,40}$/ };
const finite = v => (typeof v === 'number' && Number.isFinite(v) ? Math.round(v * 10) / 10 : null);
const pick = (input, numbers, words) => {
  const out = {};
  for (const k of numbers) if (finite(input[k]) !== null) out[k] = finite(input[k]);
  for (const [k, re] of Object.entries(words)) if (typeof input[k] === 'string' && re.test(input[k])) out[k] = input[k];
  return out;
};
const row = input => (KINDS.has(input?.kind) ? { kind: input.kind, ...pick(input, NUMBERS, WORDS) } : null);
const device = input => (input && typeof input === 'object' ? { ...pick(input, ['ver', 'dpr'], DEVICE), ...(input.home === true && { home: true }) } : null);
// 伺服器與頁面共用：只留白名單欄位；不合格的整筆不收（null）。
export function normalizeHuntDiag(input) {
  if (input?.actionId !== ACTION || !Array.isArray(input.rows) || !input.rows.length || finite(input.timestamp) === null) return null;
  const rows = input.rows.slice(-DIARY.keep - DIARY.levels[0] - DIARY.levels[1]).map(row).filter(Boolean), dev = device(input.dev);
  const reopen = pick(input, ['gapS'], { nav: NAV }); // iphone-hang 18:00：送出這筆的那一頁怎麼開的（reload＝系統殺頁後自動重載的線索）、距上一頁最後一筆幾秒
  return rows.length ? { actionId: ACTION, timestamp: input.timestamp, unclean: input.unclean === true, rows, ...(dev && { dev }), ...reopen } : null;
}
// 裝置種類（iOS／Android／桌機）、瀏覽器與主版本、是否加入主畫面、螢幕與 DPR；web：這頁的 Web 版本（伺服器 publicConfig 的 deploymentId）。
export function deviceOf(nav = globalThis.navigator, win = globalThis) {
  const ua = String(nav?.userAgent ?? '');
  const os = /iPhone|iPad|iPod/.test(ua) || (/Macintosh/.test(ua) && nav?.maxTouchPoints > 1) ? 'ios' : /Android/.test(ua) ? 'android' : 'desktop';
  let browser = 'other', ver = null; // Chrome 的 UA 也帶 Safari、Edge 的也帶 Chrome：依序取第一個認得的
  for (const name of ['CriOS', 'FxiOS', 'EdgiOS', 'EdgA', 'Edg', 'SamsungBrowser', 'Line', 'Firefox', 'Chrome']) {
    const m = new RegExp(`${name}/(\\d+)`).exec(ua); if (m) { browser = name; ver = Number(m[1]); break; }
  }
  const safari = browser === 'other' && /Version\/(\d+).*Safari/.exec(ua); if (safari) { browser = 'Safari'; ver = Number(safari[1]); }
  let home = nav?.standalone === true; try { home ||= win.matchMedia?.('(display-mode: standalone)').matches === true; } catch { /* no media query */ }
  return device({ os, browser, ver, home, screen: `${win.screen?.width}x${win.screen?.height}`, dpr: win.devicePixelRatio, web: globalThis.__webExperienceTelemetryConfig?.web ?? undefined });
}
// 貼圖／緩衝存活數（建立減刪除）：只包 create／delete 加減計數，不存清單；同一張刪兩次只減一次。context 一建好就包（odin-rbl-stage boot）。
// texBytes（iphone-hang）：貼圖估計位元組＝上傳時第 0 層 寬×高×每像素（generateMipmap 加三分之一、texStorage 照層數），刪掉時扣回；只在上傳／刪除時算，每幀不碰。
export const live = { tex: 0, buf: 0, texBytes: 0 };
const held = new WeakMap(), whole = new WeakSet(); // texture -> 估計位元組；whole：縮圖鏈那三分之一已經算進去的（每幀重做縮圖鏈的，不再加一次）
const BPP = gl => new Map([[gl.RGBA, 4], [gl.RGB, 3], [gl.LUMINANCE_ALPHA, 2], [gl.LUMINANCE, 1], [gl.ALPHA, 1], [gl.RED, 1], [gl.RG, 2], [gl.R8, 1], [gl.RG8, 2], [gl.RGB565, 2], [gl.RGB5_A1, 2]]);
function hold(gl, binding, bytes, mips = false) { const t = gl.getParameter(binding); if (!t || typeof t !== 'object' || t.diaryGone) return; live.texBytes += bytes - (held.get(t) ?? 0); held.set(t, bytes); if (mips) whole.add(t); else whole.delete(t); }
const sized = (s) => [s?.videoWidth || s?.naturalWidth || s?.displayWidth || s?.width || 0, s?.videoHeight || s?.naturalHeight || s?.displayHeight || s?.height || 0];
export function countGl(gl) {
  if (!gl || gl.diaryCounts) return;
  gl.diaryCounts = true;
  for (const [key, make, drop] of [['tex', 'createTexture', 'deleteTexture'], ['buf', 'createBuffer', 'deleteBuffer']]) {
    const create = gl[make], remove = gl[drop];
    gl[make] = function (...args) { const o = create.apply(this, args); if (o) live[key]++; return o; };
    gl[drop] = function (o) { if (o && typeof o === 'object' && !o.diaryGone) { o.diaryGone = true; live[key]--; if (key === 'tex') { live.texBytes -= held.get(o) ?? 0; held.delete(o); } } return remove.call(this, o); };
  }
  const bpp = BPP(gl), T2 = gl.TEXTURE_BINDING_2D, TA = gl.TEXTURE_BINDING_2D_ARRAY, wrap = (name, bytes) => { const f = gl[name]; if (typeof f === 'function') gl[name] = function (...a) { try { const b = bytes(a); if (b) hold(this, b[0], b[1], b[2]); } catch { /* an estimate only */ } return f.apply(this, a); }; };
  wrap('texImage2D', a => (a[0] !== gl.TEXTURE_2D || a[1] !== 0 ? null : [T2, (a.length >= 8 ? a[3] * a[4] : sized(a[5]).reduce((x, y) => x * y)) * (bpp.get(a.length >= 8 ? a[6] : a[3]) ?? 4)]));
  wrap('texStorage2D', a => (a[0] !== gl.TEXTURE_2D ? null : [T2, a[3] * a[4] * (bpp.get(a[2]) ?? 4) * (a[1] > 1 ? 4 / 3 : 1), a[1] > 1]));
  // phone-std B：手機就地換格式（odin-tex-pack.mjs）：ASTC 的位元組直接給（緩衝來源時第 7 個參數就是大小；每一層各叫一次）、16 位元色整張抄回
  wrap('compressedTexImage2D', a => (a[0] !== gl.TEXTURE_2D ? null : [T2, (a[1] ? held.get(gl.getParameter(T2)) ?? 0 : 0) + (a[6]?.byteLength ?? a[6])]));
  wrap('copyTexImage2D', a => (a[0] !== gl.TEXTURE_2D || a[1] !== 0 ? null : [T2, a[5] * a[6] * (bpp.get(a[2]) ?? 4)]));
  wrap('texStorage3D', a => (TA === undefined ? null : [TA, a[3] * a[4] * a[5] * (bpp.get(a[2]) ?? 4)]));
  const mip = gl.generateMipmap; if (typeof mip === 'function') gl.generateMipmap = function (target) { if (target === gl.TEXTURE_2D) { const t = this.getParameter(T2); if (t && held.has(t) && !whole.has(t)) hold(this, T2, held.get(t) * 4 / 3, true); } return mip.call(this, target); };
}
const read = (storage, key = DIARY.key) => { try { const v = JSON.parse(storage?.getItem(key) ?? 'null'); return key === DIARY.key ? (Array.isArray(v) ? v : []) : v; } catch { return key === DIARY.key ? [] : null; } };
// 上一頁留下的紀錄：這一頁第一次碰到 storage 時取出並清掉（之後這頁寫的是自己的），送一次就沒了。
// 狀態掛在頁面（globalThis）上：app.js 的動態 import 與舞台的 import 萬一是兩個模組實例，也不會再取一次（把這頁自己的紀錄當成上一頁）。
const page = (globalThis[Symbol.for('odin.hunt.diary')] ??= { carried: new WeakMap(), paused: false, current: null }), { carried } = page;
function carry(storage) {
  if (!storage || carried.has(storage)) return;
  carried.set(storage, { rows: read(storage), dev: read(storage, `${DIARY.key}.dev`) });
  try { storage.removeItem(DIARY.key); storage.removeItem(`${DIARY.key}.dev`); } catch { /* storage refused */ }
}
// 下次開頁：上一頁最後一筆不是 hide（可見中沒有正常離開）＝疑似當機，整份回一筆。正常離開只回斷界與平衡器升降那幾筆（unclean false，當機報表不算它），沒有就 null。
const NAV = /^(?:navigate|reload|back_forward|prerender)$/;
const navType = () => { try { return globalThis.performance?.getEntriesByType?.('navigation')?.[0]?.type; } catch { return undefined; } };
export function takeHuntDiary(storage, now = Date.now(), nav = navType()) {
  if (!storage) return null;
  carry(storage);
  const { rows, dev } = carried.get(storage); carried.set(storage, { rows: [], dev: null });
  if (!rows.length) return null;
  const last = rows.at(-1)?.t, unclean = rows.at(-1)?.kind !== 'hide';
  return normalizeHuntDiag({ actionId: ACTION, timestamp: now, unclean, rows: unclean ? rows : rows.filter(r => SENT.has(r?.kind)), dev, nav, gapS: typeof last === 'number' ? (now - last) / 1000 : undefined });
}
// 連線被其他視窗接管（頁面留著、不離開）＝正常：寫 hide、之後不再記；在這裡繼續（continueHere）才恢復。
export function pauseDiary(on) { if (on) page.current?.note('hide'); page.paused = Boolean(on); if (!on) page.current?.note('show'); }
// 頁面別處也記進同一份（諸神黃昏斷界）；日記還沒開就不記。
export const noteDiary = (kind, extra) => page.current?.note(kind, extra);
// 只留最近 20 筆；斷界最近 3 筆就算比較舊也留著（水位每 10 秒一筆，三分鐘就會把它擠掉）；平衡器升降另外算：最早幾筆＋最近幾筆
function trim(list) {
  const steps = list.filter(r => r?.kind === 'level'), [first, late] = DIARY.levels, held = new Set([...steps.slice(0, first), ...steps.slice(first).slice(-late), ...list.filter(r => r?.kind === 'strike').slice(-STRIKES), list.findLast(r => r?.kind === 'fxprobe')]);
  let drop = list.length - steps.length - DIARY.keep; return list.filter(r => held.has(r) || (r?.kind !== 'level' && drop-- <= 0));
}
// storage：localStorage（不能用就什麼都不做）。snap()：每 10 秒那一筆的水位（舞台給）。win：頁面（離開、切背景、未捕捉錯誤）。
export function createHuntDiary({ storage, snap = () => ({}), win = globalThis }) {
  carry(storage);
  let from = null, frames = 0, worst = 0, comicMax = 0, lastMsg = null;
  const note = (kind, extra = {}) => {
    if (page.paused && kind !== 'hide') return;
    try {
      const list = read(storage); list.push(row({ ...extra, kind, t: Date.now() }));
      storage?.setItem(DIARY.key, JSON.stringify(trim(list)));
      if (kind === 'tick') storage?.setItem(`${DIARY.key}.dev`, JSON.stringify(deviceOf(win.navigator, win)));
    } catch { /* full or refused: the diary is best effort, the game goes on */ }
  };
  const fault = (msg, file) => {
    msg = String(msg ?? '').replace(/[<>\n]/g, ' ').slice(0, 120);
    if (!msg || msg === lastMsg) return; // 同一個錯每幀都丟：只記第一次
    lastMsg = msg; note('error', { msg, file: String(file ?? '').split(/[?#]/)[0].split('/').pop() });
  };
  const on = (target, type, fn) => { try { target?.addEventListener?.(type, fn); } catch { /* no DOM */ } };
  on(win, 'pagehide', () => note('hide'));
  on(win.document, 'visibilitychange', () => { if (win.document.visibilityState === 'hidden') note('hide'); else { from = null; note('show'); } });
  on(win, 'error', e => fault(e?.message, e?.filename));
  on(win, 'unhandledrejection', e => fault(e?.reason?.message ?? e?.reason));
  page.current = {
    note,
    // 進場記號（iphone-hang）：kind 'enterPress' 或 'step'＋步驟名，帶當下的貼圖估計 MB、存活數與主畫布 MB；同步寫進 localStorage，呼叫端寫完才做下一步配置。
    mark(kind, step) { let canvasMB; try { canvasMB = snap().canvasMB; } catch { /* no stage */ } note(kind, { step, up: (win.performance?.now?.() ?? NaN) / 1000, texMB: live.texBytes / 1048576, tex: live.tex, buf: live.buf, canvasMB }); },
    // 平衡器升降一筆：連同那一刻的地圖、模式、是否在載圖、怪數、全螢幕、抬頭
    level(step) { let s = {}; try { s = snap(); } catch { /* no stage */ } note('level', { up: (win.performance?.now?.() ?? NaN) / 1000, map: s.map, mode: s.mode, gfx: s.gfx, load: s.load, mobs: s.mobs, full: s.full, look: s.look, ...step }); },
    // 地圖畫面的每一幀（tick：Legacy 的 Renderer.tick；ms：上一幀的間隔；comic：上一幀是分格）。切回前景後的第一幀不算（背景暫停）。
    frame(tick, ms, comic) {
      if (from === null) { from = tick; frames = 0; worst = 0; comicMax = 0; return; }
      frames++; if (ms > worst) worst = ms; if (comic && ms > comicMax) comicMax = ms;
      if (tick - from < ((win.performance?.now?.() ?? Infinity) < DIARY.earlyS * 1000 ? DIARY.earlyMs : DIARY.everyMs)) return;
      const heap = win.performance?.memory?.usedJSHeapSize; // Chromium 才有；iPhone 沒有就不記
      note('tick', { up: (win.performance?.now?.() ?? NaN) / 1000, ...snap(), tex: live.tex, buf: live.buf, texMB: live.texBytes / 1048576, heapMB: heap / 1048576, fps: (frames * 1000) / (tick - from), worstMs: worst, comicMaxMs: comicMax });
      from = tick; frames = 0; worst = 0; comicMax = 0;
    },
  };
  return page.current;
}
