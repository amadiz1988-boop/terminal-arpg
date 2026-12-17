// G8L-211 immersive-hunt-crash → crash-report（使用者 12/17：當機自動回報，要輕便）：遊戲頁的真機紀錄。桌機量不到 iPhone 卡死，所以手機自己留證據：
// 地圖畫面每 10 秒一筆水位（開頁多久、地圖、模式、幀率、最長一幀、畫面增強等級、貼圖／緩衝存活數、主畫布像素、JS heap 有才記），加上進出沉浸、分格、
// 收回、context lost、未捕捉錯誤、切到背景（hide）與回來（show）。只存在 localStorage、只留最近 20 筆；不上傳、不連線。
// 規則：pagehide 或切到背景（含部署換版的重新整理、登出：都是頁面導覽）寫 hide＝正常；連線被其他視窗接管（頁面不離開）由 app.js pauseDiary 寫 hide 並停記。
// 最後一筆不是 hide＝上次在可見中沒有正常離開＝疑似當機；只有這種才在下次開頁由 app.js 走既有 /api/web-experience/telemetry 送一次。
// 不記帳號、金鑰、聊天；只有數字、固定的種類字、地圖名、錯誤訊息前 120 字與檔名。手機 CPU 使用率與系統記憶體瀏覽器拿不到，不記。
// 借鏡：lobby-rotate-diag.mjs normalizeRotateDiag（同一個滾動紀錄檔的白名單正規化，伺服器用同一個函式）。原廠對照見 g211-crash-report REPORT。
export const DIARY = Object.freeze({ key: 'odin.hunt.diary', keep: 20, everyMs: 10000 });
const ACTION = 'immersive_hunt_diag';
const KINDS = new Set(['enter', 'exit', 'tick', 'comicStart', 'comicEnd', 'fold', 'lost', 'error', 'show', 'hide']);
const NUMBERS = ['t', 'up', 'fps', 'worstMs', 'comicMaxMs', 'dofLevel', 'pipLevel', 'canvasM', 'heapMB', 'comics', 'gfx', 'tex', 'buf'];
const WORDS = { shot: /^[A-Za-z0-9:_-]{1,24}$/, map: /^[A-Za-z0-9@._-]{1,24}$/, mode: /^(?:hunt|immersive|explore|full)$/, msg: /^[^<>\n]{1,120}$/, file: /^[\w.-]{1,60}$/ };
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
  const rows = input.rows.slice(-DIARY.keep).map(row).filter(Boolean), dev = device(input.dev);
  return rows.length ? { actionId: ACTION, timestamp: input.timestamp, unclean: input.unclean === true, rows, ...(dev && { dev }) } : null;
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
export const live = { tex: 0, buf: 0 };
export function countGl(gl) {
  if (!gl || gl.diaryCounts) return;
  gl.diaryCounts = true;
  for (const [key, make, drop] of [['tex', 'createTexture', 'deleteTexture'], ['buf', 'createBuffer', 'deleteBuffer']]) {
    const create = gl[make], remove = gl[drop];
    gl[make] = function (...args) { const o = create.apply(this, args); if (o) live[key]++; return o; };
    gl[drop] = function (o) { if (o && typeof o === 'object' && !o.diaryGone) { o.diaryGone = true; live[key]--; } return remove.call(this, o); };
  }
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
// 下次開頁：上一頁最後一筆不是 hide（可見中沒有正常離開）才回一筆，否則 null。
export function takeHuntDiary(storage, now = Date.now()) {
  if (!storage) return null;
  carry(storage);
  const { rows, dev } = carried.get(storage); carried.set(storage, { rows: [], dev: null });
  if (!rows.length || rows.at(-1)?.kind === 'hide') return null;
  return normalizeHuntDiag({ actionId: ACTION, timestamp: now, unclean: true, rows, dev });
}
// 連線被其他視窗接管（頁面留著、不離開）＝正常：寫 hide、之後不再記；在這裡繼續（continueHere）才恢復。
export function pauseDiary(on) { if (on) page.current?.note('hide'); page.paused = Boolean(on); if (!on) page.current?.note('show'); }
// storage：localStorage（不能用就什麼都不做）。snap()：每 10 秒那一筆的水位（舞台給）。win：頁面（離開、切背景、未捕捉錯誤）。
export function createHuntDiary({ storage, snap = () => ({}), win = globalThis }) {
  carry(storage);
  let from = null, frames = 0, worst = 0, comicMax = 0, lastMsg = null;
  const note = (kind, extra = {}) => {
    if (page.paused && kind !== 'hide') return;
    try {
      const list = read(storage); list.push(row({ ...extra, kind, t: Date.now() }));
      storage?.setItem(DIARY.key, JSON.stringify(list.slice(-DIARY.keep)));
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
    // 地圖畫面的每一幀（tick：Legacy 的 Renderer.tick；ms：上一幀的間隔；comic：上一幀是分格）。切回前景後的第一幀不算（背景暫停）。
    frame(tick, ms, comic) {
      if (from === null) { from = tick; frames = 0; worst = 0; comicMax = 0; return; }
      frames++; if (ms > worst) worst = ms; if (comic && ms > comicMax) comicMax = ms;
      if (tick - from < DIARY.everyMs) return;
      const heap = win.performance?.memory?.usedJSHeapSize; // Chromium 才有；iPhone 沒有就不記
      note('tick', { up: (win.performance?.now?.() ?? NaN) / 1000, ...snap(), ...live, heapMB: heap / 1048576, fps: (frames * 1000) / (tick - from), worstMs: worst, comicMaxMs: comicMax });
      from = tick; frames = 0; worst = 0; comicMax = 0;
    },
  };
  return page.current;
}
