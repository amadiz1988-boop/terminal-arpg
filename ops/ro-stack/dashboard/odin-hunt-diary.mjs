// G8L-211 immersive-hunt-crash → crash-report（使用者 12/17：當機自動回報，要輕便）：遊戲頁的真機紀錄。桌機量不到 iPhone 卡死，所以手機自己留證據：
// 地圖畫面每 10 秒一筆水位（開頁多久、地圖、模式、幀率、最長一幀、畫面增強等級、畫質平衡器第幾級（lv）、貼圖／緩衝存活數、主畫布像素、JS heap 有才記），加上進出沉浸、分格、
// 收回、context lost、未捕捉錯誤、切到背景（hide）與回來（show）。只存在 localStorage、只留最近 20 筆（平衡器升降另有 10 筆的位子）；不上傳、不連線。
// 規則：pagehide 或切到背景（含部署換版的重新整理、登出：都是頁面導覽）寫 hide＝正常；連線被其他視窗接管（頁面不離開）由 app.js pauseDiary 寫 hide 並停記。
// 最後一筆不是 hide＝上次在可見中沒有正常離開＝疑似當機；只有這種才在下次開頁由 app.js 走既有 /api/web-experience/telemetry 送一次。
// 不記帳號、金鑰、聊天；只有數字、固定的種類字、地圖名、錯誤訊息前 120 字與檔名。手機 CPU 使用率與系統記憶體瀏覽器拿不到，不記。
// 借鏡：lobby-rotate-diag.mjs normalizeRotateDiag（同一個滾動紀錄檔的白名單正規化，伺服器用同一個函式）。原廠對照見 g211-crash-report REPORT。
// G8L-211 iphone-hang（12/17：iPhone 14 Pro 開頁約 40 秒就死，只留下一筆）：開頁前 90 秒每 5 秒一筆（early），之後照舊每 10 秒。
export const DIARY = Object.freeze({ key: 'odin.hunt.diary', keep: 20, levels: Object.freeze([3, 7]), everyMs: 10000, earlyMs: 5000, earlyS: 90 });
const ACTION = 'immersive_hunt_diag', MOST = 8000; // MOST：一份最多幾個字（觀測資料一次 ≤8 KB）
// pace（幀數計畫 g211-fps-hunt FPS-0）：平衡器那幾筆只記「決定升降那一秒」，不是平常值。同一張圖、同一種模式、抬不抬頭、怪多不多算一段：n 幾格，d16／d33／d50／d99＝隔 16.7、33.3、50 毫秒、更久的各幾成（%），
// avgMs 平均（一格最多算 100 毫秒）、main 主程式、worstMs 最慢那格、why 那格比前一格多了什麼（causeOf）。換段或滿 5 分鐘記一筆，不到 300 格的不記。
// R120：bake、astc＝當下的光影、貼圖是新（1）是舊（0），level 那幾筆也有；wMain＝最慢那格主程式自己花幾毫秒（小＝不是我們的程式卡的）
// 12/25 變熱：keys＝全螢幕圓鈕的毛玻璃由畫布畫（1）還是瀏覽器糊（0）、dry＝那一刻玻璃直接疊在畫面上（下雨、有霧時照舊＝0）、cut＝地圖三刀開了幾刀。記的都是真的用到的，不是開關
// 12/29：sizeBad＝同一張人物圖畫出來的大小卻變了幾次、gone＝主角整格沒畫幾次，開頁起累計（odin-actor-same.mjs）
const PACE = Object.freeze({ least: 300, mostMs: 300000, capMs: 100, crowd: 12 }), QUOTA = { level: DIARY.levels, pace: [0, 6], warm: [2, 6], fxprobe: [0, 3], skip: [2, 3], film: [0, 1], voice: [0, 1], art: [2, 2], rec: [0, 3], hero: [0, 8] }; // QUOTA：有自己位子的（最早幾筆＋最近幾筆），不佔水位那 20 筆
// 瀏覽器自己的無害提示（格子大小量到一半又變，下一格補量），不是程式錯；紀錄不收，報表也不當成當機原因
export const harmless = msg => String(msg ?? '').startsWith('ResizeObserver loop ');
// warm（12/25 手機變熱）：開頁後每滿 3 分鐘一筆（最後不滿的不記），這 3 分鐘每格平均隔多久、60 格幾成、主程式幾毫秒；越後面越久＝手機開始降速。只把上面 10 秒一小段的數字加起來，每格不多做事。不分地圖與模式，所以要停在同一種畫面才比得準
const WARM = 180;
export const band = ms => (ms < 25 ? 0 : ms < 41.7 ? 1 : ms < 58.3 ? 2 : 3); // 16.7、33.3、50 毫秒、更久：分界取兩個節奏的中間
// 這一格比上一格多了什麼：p 編了幾支程式、t 建了幾張貼圖、m 多傳幾 MB、L 還在載圖；x＝沒看到特別的事。a、b：前後兩格的 { prog, tex, bytes }
export const causeOf = (a, b, loading) => [['p', b.prog - a.prog], ['t', b.tex - a.tex], ['m', Math.round((b.bytes - a.bytes) / 104857.6) / 10]].filter(([, v]) => v > 0).map(([k, v]) => k + v).join('') + (loading ? 'L' : '') || 'x';
// iphone-hang 17:15（使用者：一按狩獵沉浸就卡死）：enterPress＝按下當下、任何配置之前先寫；step＝進場每一步做完（step 欄是哪一步）；restored＝context 回來。
// strike（R42，使用者 iPhone 出招沒聲音）：諸神黃昏斷界一刀演完寫一筆，snd＝每一聲「名稱:響了/叫了@最晚毫秒~輸出峰值-沒響的原因x幾次」（odin-strike-sound.mjs end）；tap＝抓節奏「玩法-樣式-速度-字-外觀:哪一級差幾毫秒 …」（負＝早，例 ring-disc-slow-word-forge:miss-640 good212 perfect-12），之後用來調判定中心。最近 3 刀不會被水位擠掉，正常離開也會送。
const KINDS = new Set(['enter', 'exit', 'tick', 'comicStart', 'comicEnd', 'fold', 'lost', 'error', 'show', 'hide', 'enterPress', 'step', 'restored', 'level', 'strike', 'fxprobe', 'pace', 'warm', 'skip', 'film', 'voice', 'art', 'rec', 'hero']), STRIKES = 3, SENT = new Set(['strike', 'level', 'fxprobe', 'pace', 'warm', 'skip', 'film', 'voice', 'art', 'rec', 'hero']); // hero：野外的天翼主角遇到、打倒、留下或沒留的原因（odin-hero-field.mjs jot；who＝外觀編號），最近 8 筆。 // rec：奧丁之眼錄一段的結果（odin-fullscreen.mjs filmed）。art：畫面的某一部分出錯先停下來（step 哪一部分、msg 訊息；noteFault）。 // voice：這一頁 NPC 語音播成幾句、沒播成各是什麼原因（npc-voice-player.mjs noteVoice），只有次數。film：這一頁的海姆達爾影片幾次從記憶體播完（blob）、幾次退回原網址（direct）、幾次沒播成（none），只留最後一筆（heimdall-media.mjs）。skip：奧丁之眼跳過的事件（單一事件丟錯，舞台沒退出；odin-event-guard.mjs）。SENT：正常離開也送的；fxprobe：手機一鍵實測的結果（odin-fxprobe.mjs，網址帶 ?fxprobe=1 才會有）；pace：平常的格距分布（下面 PACE）；level：畫質平衡器升降（odin-balance.mjs；使用者 12/23 手機待機也收到最低，那時查不到原因）：was → lv 哪級到哪級、step 原因、avgMs 當時一秒平均幾毫秒、main 那時主程式自己一格花幾毫秒（畫面太重還是主程式忙，靠它分）、load 還在載圖、mobs 幾隻怪、full 全螢幕、look 抬頭看；哪張地圖、狩獵或城鎮都記，最早 3 筆＋最近 7 筆不會被水位擠掉（剛開頁那段最要緊），正常離開也會送
const NUMBERS = ['t', 'up', 'fps', 'worstMs', 'comicMaxMs', 'pipLevel', 'canvasM', 'heapMB', 'comics', 'gfx', 'tex', 'buf', 'texMB', 'canvasMB', 'samples', 'lv', 'was', 'avgMs', 'load', 'mobs', 'full', 'look', 'main', 'n', 'd16', 'd33', 'd50', 'd99', 'bake', 'astc', 'wMain', 'keys', 'dry', 'cut', 'sizeBad', 'gone', 'blob', 'direct', 'none', 'played', 'late', 'lost', 'blocked', 'decode', 'silent', 'mic', 'taps', 'heard', 'fast', 'tapMs', 'tapMax', 'news', 'newsBlocked', 'newsDecode', 'newsLost', 'newsMuted', 'newsZero', 'newsOff', 'newsNone', 'frozen', 'woke', 'spare', 'stalled', 'mute', 'who'];
const WORDS = { shot: /^[A-Za-z0-9:_-]{1,24}$/, map: /^[A-Za-z0-9@._-]{1,24}$/, mode: /^(?:hunt|immersive|explore|full)$/, step: /^[a-z0-9]{1,16}$/, msg: /^[^<>\n]{1,120}$/, file: /^[\w.-]{1,60}$/, snd: /^[\w:/@~. -]{1,400}$/, tap: /^[a-z-]{0,40}:[a-z0-9 -]{0,200}$/, fx: /^[\w:;/.|-]{1,700}$/, why: /^[\w.]{1,24}$/ };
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
  const rows = input.rows.slice(-DIARY.keep - STRIKES - Object.values(QUOTA).flat().reduce((a, x) => a + x)).map(row).filter(Boolean), dev = device(input.dev);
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
export const live = { tex: 0, buf: 0, texBytes: 0, prog: 0 }; // prog：編過幾支程式
const held = new WeakMap(), whole = new WeakSet(); // texture -> 估計位元組；whole：縮圖鏈那三分之一已經算進去的（每幀重做縮圖鏈的，不再加一次）
const BPP = gl => new Map([[gl.RGBA, 4], [gl.RGB, 3], [gl.LUMINANCE_ALPHA, 2], [gl.LUMINANCE, 1], [gl.ALPHA, 1], [gl.RED, 1], [gl.RG, 2], [gl.R8, 1], [gl.RG8, 2]]);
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
  const link = gl.linkProgram; if (typeof link === 'function') gl.linkProgram = function (...args) { live.prog++; return link.apply(this, args); };
  const bpp = BPP(gl), T2 = gl.TEXTURE_BINDING_2D, TA = gl.TEXTURE_BINDING_2D_ARRAY, wrap = (name, bytes) => { const f = gl[name]; if (typeof f === 'function') gl[name] = function (...a) { try { const b = bytes(a); if (b) hold(this, b[0], b[1], b[2]); } catch { /* an estimate only */ } return f.apply(this, a); }; };
  wrap('texImage2D', a => (a[0] !== gl.TEXTURE_2D || a[1] !== 0 ? null : [T2, (a.length >= 8 ? a[3] * a[4] : sized(a[5]).reduce((x, y) => x * y)) * (bpp.get(a.length >= 8 ? a[6] : a[3]) ?? 4)]));
  wrap('texStorage2D', a => (a[0] !== gl.TEXTURE_2D ? null : [T2, a[3] * a[4] * (bpp.get(a[2]) ?? 4) * (a[1] > 1 ? 4 / 3 : 1), a[1] > 1]));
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
  const out = normalizeHuntDiag({ actionId: ACTION, timestamp: now, unclean, rows: unclean ? rows : rows.filter(r => SENT.has(r?.kind)), dev, nav, gapS: typeof last === 'number' ? (now - last) / 1000 : undefined });
  for (const kind of ['strike', 'pace', 'fxprobe', 'level', 'warm']) { if (!out || JSON.stringify(out).length <= MOST) break; out.rows = out.rows.filter(r => r.kind !== kind); } // 太大：當機要看的水位先留著
  return out?.rows.length ? out : null;
}
// 連線被其他視窗接管（頁面留著、不離開）＝正常：寫 hide、之後不再記；在這裡繼續（continueHere）才恢復。
export function pauseDiary(on) { if (on) page.current?.note('hide'); page.paused = Boolean(on); if (!on) page.current?.note('show'); }
// 頁面別處也記進同一份（諸神黃昏斷界）；日記還沒開就不記。
export const noteDiary = (kind, extra) => page.current?.note(kind, extra);
// 畫面的某一部分出錯：哪一部分（小寫英數）、訊息。同一個錯這一頁只記一次；正常離開也會送（SENT）。以前只在主控台，手機上看不到
const faults = new Set();
export function noteFault(step, error) { const msg = String(error?.message ?? error).replace(/[<>\s]+/g, ' ').trim().slice(0, 120) || 'unknown', key = `${step}|${msg}`; if (faults.has(key)) return; faults.add(key); noteDiary('art', { step, msg }); }
// 只留最近 20 筆；斷界最近 3 筆就算比較舊也留著（水位每 10 秒一筆，三分鐘就會把它擠掉）；平衡器升降、格距、實測另外算（QUOTA）
function trim(list) {
  const held = new Set(list.filter(r => r?.kind === 'strike').slice(-STRIKES)); let drop = list.length - DIARY.keep;
  for (const [kind, [first, late]] of Object.entries(QUOTA)) { const own = list.filter(r => r?.kind === kind); drop -= own.length; for (const r of [...own.slice(0, first), ...own.slice(first).slice(-late)]) held.add(r); }
  return list.filter(r => held.has(r) || (!Object.hasOwn(QUOTA, r?.kind) && drop-- <= 0));
}
// storage：localStorage（不能用就什麼都不做）。snap()：每 10 秒那一筆的水位（舞台給）。win：頁面（離開、切背景、未捕捉錯誤）。
export function createHuntDiary({ storage, snap = () => ({}), win = globalThis, loading = () => false }) { // loading()：還在載圖嗎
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
    if (!msg || msg === lastMsg || harmless(msg)) return; // 同一個錯每幀都丟：只記第一次
    lastMsg = msg; note('error', { msg, file: String(file ?? '').split(/[?#]/)[0].split('/').pop() });
  };
  const on = (target, type, fn) => { try { target?.addEventListener?.(type, fn); } catch { /* no DOM */ } };
  // 平常的格距分布：10 秒一小段（now3），跟水位那一筆一起看是不是同一種情況，是就加進這一段（part）
  const fresh = () => ({ n: 0, ms: 0, sum: 0, main: 0, d: [0, 0, 0, 0], worst: 0, wMain: 0, why: 'x' }), was = { prog: 0, tex: 0, bytes: 0 }; let bit = fresh(), part = null, warm = null;
  function count(ms, busy) { // 每格：只做加法
    bit.n++; bit.ms += ms; bit.sum += Math.min(ms, PACE.capMs); bit.main += busy; bit.d[band(ms)]++;
    if (ms > bit.worst) { bit.worst = ms; bit.wMain = busy; bit.why = causeOf(was, { prog: live.prog, tex: live.tex, bytes: live.texBytes }, loading()); }
    was.prog = live.prog; was.tex = live.tex; was.bytes = live.texBytes;
  }
  function flush() { const p = part; part = null; if (!p || p.n < PACE.least) return; const share = i => p.d[i] * 100 / p.n; note('pace', { ...p.at, n: p.n, d16: share(0), d33: share(1), d50: share(2), d99: share(3), avgMs: p.sum / p.n, main: p.main / p.n, worstMs: p.worst, wMain: p.wMain, why: p.why }); }
  function cool() { const w = warm; warm = null; if (w && w.n >= PACE.least) note('warm', { up: w.to, map: w.map, keys: w.keys, dry: w.dry, cut: w.cut, n: w.n, d16: w.d[0] * 100 / w.n, avgMs: w.sum / w.n, main: w.main / w.n }); }
  function settle(up, s) { // 這一小段是哪一種情況；換了就把前一段記下來
    const { map, mode, full, look, mobs, lv, bake, astc, keys, dry, cut, sizeBad, gone } = s, key = [map, mode, full, look, mobs >= PACE.crowd, bake, astc, keys, dry, cut].join(), b = bit; bit = fresh();
    const turn = Math.floor(up / WARM); if (Number.isFinite(turn)) { if (warm && warm.turn !== turn) cool(); warm ??= { ...fresh(), turn }; Object.assign(warm, { to: up, map, keys, dry, cut }); warm.n += b.n; warm.sum += b.sum; warm.main += b.main; warm.d[0] += b.d[0]; }
    if (part && (part.key !== key || part.ms >= PACE.mostMs)) flush();
    part ??= { ...fresh(), key }; part.at = { up, map, mode, full, look, mobs, lv, bake, astc, keys, dry, cut, sizeBad, gone };
    part.n += b.n; part.ms += b.ms; part.sum += b.sum; part.main += b.main; b.d.forEach((v, i) => { part.d[i] += v; }); if (b.worst > part.worst) { part.worst = b.worst; part.wMain = b.wMain; part.why = b.why; }
  }
  on(win, 'pagehide', () => { flush(); note('hide'); });
  on(win.document, 'visibilitychange', () => { if (win.document.visibilityState === 'hidden') { flush(); note('hide'); } else { from = null; note('show'); } });
  on(win, 'error', e => fault(e?.message, e?.filename));
  on(win, 'unhandledrejection', e => fault(e?.reason?.message ?? e?.reason));
  page.current = {
    note,
    // 進場記號（iphone-hang）：kind 'enterPress' 或 'step'＋步驟名，帶當下的貼圖估計 MB、存活數與主畫布 MB；同步寫進 localStorage，呼叫端寫完才做下一步配置。
    mark(kind, step) { let canvasMB; try { canvasMB = snap().canvasMB; } catch { /* no stage */ } note(kind, { step, up: (win.performance?.now?.() ?? NaN) / 1000, texMB: live.texBytes / 1048576, tex: live.tex, buf: live.buf, canvasMB }); },
    // 平衡器升降一筆：連同那一刻的地圖、模式、是否在載圖、怪數、全螢幕、抬頭
    level(step) { let s = {}; try { s = snap(); } catch { /* no stage */ } note('level', { up: (win.performance?.now?.() ?? NaN) / 1000, map: s.map, mode: s.mode, gfx: s.gfx, load: s.load, mobs: s.mobs, full: s.full, look: s.look, bake: s.bake, astc: s.astc, keys: s.keys, dry: s.dry, cut: s.cut, sizeBad: s.sizeBad, gone: s.gone, ...step }); },
    rest() { from = null; }, // 一鍵實測中：同一格連畫好幾次，不是平常的樣子，這段不記
    // 地圖畫面的每一幀（tick：Legacy 的 Renderer.tick；ms：上一幀的間隔；comic：上一幀是分格；busy：上一幀主程式花幾毫秒）。切回前景後的第一幀不算（背景暫停）。
    frame(tick, ms, comic, busy = 0) {
      if (from === null) { from = tick; frames = 0; worst = 0; comicMax = 0; bit = fresh(); return; }
      frames++; count(ms, busy); if (ms > worst) worst = ms; if (comic && ms > comicMax) comicMax = ms;
      if (tick - from < ((win.performance?.now?.() ?? Infinity) < DIARY.earlyS * 1000 ? DIARY.earlyMs : DIARY.everyMs)) return;
      const heap = win.performance?.memory?.usedJSHeapSize, up = (win.performance?.now?.() ?? NaN) / 1000, s = snap(); // heap：Chromium 才有；iPhone 沒有就不記
      settle(up, s); note('tick', { up, ...s, tex: live.tex, buf: live.buf, texMB: live.texBytes / 1048576, heapMB: heap / 1048576, fps: (frames * 1000) / (tick - from), worstMs: worst, comicMaxMs: comicMax });
      from = tick; frames = 0; worst = 0; comicMax = 0;
    },
  };
  return page.current;
}
