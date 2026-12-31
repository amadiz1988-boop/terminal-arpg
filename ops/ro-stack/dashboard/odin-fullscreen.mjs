// G8L-211 W3 the Odin eye's full screen (g211-town-explore DESIGN §17 and its 12/05 corrections; flow odin_eye_fullscreen_flow_v2).
// The eye's first two presses are untouched; from the fully open eye (window) on:
//   window --full-screen button--> portrait --turn button / phone turned--> landscape --turn button / phone turned--> portrait
//   portrait / landscape --close button / the browser leaving full screen--> window; window --a touch phone turned to landscape--> landscape.
// Upstream: Legacy asks for the document's full screen (Core/Context.js:31-44 requestFullScreen on document.documentElement, Core/Mobile.js:366-374)
// and refits its canvas to the new window (Renderer/Renderer.js:160-172 window/visualViewport resize -> :291-334 resize). Here the eye's panel is the
// LOG box (odin-rbl-stage.mjs fit), so full screen only makes that box the screen (game-glass.css html.odin-fs); the eye's ResizeObserver on #log
// refits Legacy's canvas from it (odin-eye.js watch -> prepare -> showLegacy -> stage.size). Two paths, one layout:
//   Fullscreen API where the browser has it (Android Chrome, desktop, iPad): the page's own full screen, plus screen.orientation.lock for the turn buttons;
//   iPhone Safari has no element full screen: the same CSS layout alone (position: fixed, 100dvh, safe-area insets), the phone's own rotation turns it.
// Photo and video (portrait and landscape, 12/06) are the game canvas only, at its own size (no buttons, no minimap, no overlay); nothing is uploaded.
// Saving (12/06): where Web Share takes the file, or in a home-screen app, a preview in the page (儲存照片／儲存影片 shares it in its own tap = the
// share sheet's 儲存影像 = the photo library); a home-screen app never downloads (a download leaves the app = a reload to the login page); a browser
// tab without share downloads. Legacy's screenshot (Controls/ScreenShot.js:91-104) reads the canvas synchronously (toDataURL -> bytes -> Blob) and lets
// the player's own tap save it; the photo here takes the canvas inside the tap too (toBlob, M26), and the share is the sheet's own tap (iOS only shares within a tap).
// iPhone cannot lock the screen's turn (no element full screen, no orientation lock): the turn buttons show 請把手機轉成橫向／直向 instead.
// 隱藏介面 (12/06 user; Legacy has no full-screen bar, so no counterpart): the eye button fades the bar and the minimap out (html.odin-fs-bare,
// odin-eye.css), the game alone; the explore stick and enter card stay (body's .odin-explore, not the window). While hidden a tap on the picture
// (down to up within TAP_MS, never past TAP_SLOP: no drag, pinch or long press) shows the eye button alone for PEEK_MS; it brings all back.
// Every way into or out of full screen shows all again (a turn keeps it). Photo and video read the canvas only, so they are unchanged.
// 沉浸模式 (12/06 user; odin-immersive.mjs, Legacy has no counterpart): the camera button hands the camera to the director; full screen only, so every
// way out of full screen turns it off (a turn keeps it). It is one of the bar's buttons: 隱藏介面 fades it out with the rest.
// The clip's sound (12/06 user: it had none): what the player hears, from the page (sound(), app.js pageAudioCopy), added to the canvas stream as Web
// MediaRecorder takes one stream (video + audio tracks). Legacy has no video (only Controls/ScreenShot.js), so no counterpart; a browser whose recorder
// refuses the sound records the picture alone, as before.
// 沒錄到也要說（使用者 12/30 iPhone：按停止什麼都沒跳出來）：WebKit 要畫面和聲音兩軌都有資料才開始寫檔；聲音環境停住時一筆都不給，連 stop 事件都可能不來
// （讀原始碼的推論，沒在真機證實：MediaRecorderPrivateEncoder.cpp maybeStartWriter、waitForMatchingAudio、stopRecording；起錄失敗也只有 error、沒有 stop）。所以不能只等 onstop。
import { createDroneTour } from './odin-drone-tour.mjs';
import { deviceOf, noteDiary } from './odin-hunt-diary.mjs';
export const MAX_RECORD_MS = 60000; // DESIGN §17: one clip stops and saves itself after 60 s
// SOUND_MS：這麼久聲音時鐘一動也不動＝聲音停住，改成只錄畫面重來。DATA_MS：這麼久一筆資料都沒有也重來（WebKit 一段最短 1 秒、又要從關鍵影格切，正常的第一筆約 2～3 秒才到，不能更短）。
// STOP_MS：按停止後瀏覽器這麼久沒回話，就用手上的資料收尾。
export const SOUND_MS = 1500, DATA_MS = 4000, STOP_MS = 3000;
const VIDEO_TYPES = ['video/mp4', 'video/webm;codecs=vp9', 'video/webm'];
export const HINT_MS = 4000; // the turn hint goes away by itself (or on the phone's turn, or a second press)
export const PEEK_MS = 3000; // 12/06 user: the eye a tap shows goes away after 3 s
// A tap, as the project's own: up within 300 ms (map-zoom.js TAP_MS) and never past 10 px on an axis (odin-explore.mjs LOOK_SLOP, Legacy Mobile.js:349).
export const TAP_MS = 300, TAP_SLOP = 10;
// 收納 (R4b): remembered across visits, open by default (Legacy has no full-screen bar, so no counterpart; the store is the project's own pattern,
// chat-dock.mjs ghost-island.chat-dock.v1).
export const FOLD_KEY = 'ghost-island.odin-fs-fold.v1';
const FOLDABLE = new Set(['eye', 'immersive', 'rec', 'photo', 'wide', 'tall']);
const TURN_TEXT = { landscape: '請把手機轉成橫向', portrait: '請把手機轉成直向', gyro: '體感沒有開：需要允許「動作與方向」存取', nogyro: '這台裝置沒有體感', silent: '這段沒有聲音，只錄畫面', failed: '這次沒錄到，請再試一次', broken: '這台裝置不能錄影' }; // gyro／nogyro：空拍機體感鈕（drone-gyro）
const DRONE_BUTTONS = [ // [name, label, icon]：空拍機的三顆鈕（PLAN §5.1 新鈕）
  ['home', '回到角色', '<circle cx="12" cy="7" r="3.5"/><path d="M5 21c0-4 3-7 7-7s7 3 7 7"/>'],
  ['gyro', '體感', '<rect x="8" y="4" width="8" height="16" rx="1.5"/><path d="M4 9a8 8 0 0 0 0 6M20 9a8 8 0 0 1 0 6"/>'], // drone-gyro：歪手機轉鏡頭（預設關）
  ['level', '回正', '<path d="M4 12h16"/><path d="m8 8-4 4 4 4M16 8l4 4-4 4"/>'], // drone-easy：體感開著才出現，俯仰回平視下 20°（R3 的速度檔收掉：推得越滿越快）
  ['up', '上升', '<path d="m6 15 6-6 6 6"/>'],
  ['down', '下降', '<path d="m6 9 6 6 6-6"/>'],
];
const svg = path => `<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">${path}</svg>`;
const REC_ICON = '<rect x="3" y="6" width="13" height="12" rx="2"/><path d="m16 10 5-3v10l-5-3"/>', FILM_HINTS = new Set(['silent', 'failed', 'broken']);
const BUTTONS = [ // [name, modes it shows in, label, icon]; order is left to right, close last (the top-right corner); 12/06 錄影／拍照 in portrait too
  ['eye', 'portrait landscape', '隱藏介面', '<path d="M2 12s3.5-7 10-7 10 7 10 7-3.5 7-10 7S2 12 2 12z"/><circle cx="12" cy="12" r="3"/><path class="odin-fs-shut" d="M4 4l16 16"/>'],
  ['full', 'window', '全螢幕', '<path d="M4 9V4h5M15 4h5v5M20 15v5h-5M9 20H4v-5"/>'],
  ['immersive', 'portrait landscape', '沉浸模式', '<rect x="3" y="10" width="12" height="9" rx="1.5"/><path d="m15 13 6-3v9l-6-3"/><circle cx="6.5" cy="6.5" r="2.5"/><circle cx="12" cy="6.5" r="2.5"/>'],
  ['rec', 'portrait landscape', '錄影', REC_ICON],
  ['photo', 'portrait landscape', '拍照', '<path d="M4 8h3l2-3h6l2 3h3v11H4z"/><circle cx="12" cy="13" r="3.5"/>'],
  ['wide', 'portrait', '轉橫向', '<rect x="3" y="7" width="18" height="10" rx="2"/><path d="M8 4h3"/>'],
  ['tall', 'landscape', '轉直向', '<rect x="7" y="3" width="10" height="18" rx="2"/><path d="M4 8v3"/>'],
  // 收納 (12/06 R4b user: too many on top): folds the five before it into itself; close stays. Chevron › open (press folds), ‹ folded.
  ['fold', 'portrait landscape', '收起工具列', '<path d="m9 6 6 6-6 6"/>'],
  ['close', 'portrait landscape', '關閉全螢幕', '<path d="M6 6l12 12M18 6 6 18"/>'],
];

// win: the eye's window (odin-eye.js marks it odin-eye-full and data-odin-eye="open" while fully open). canvas(): the game canvas (Legacy's).
// drawn(fn): runs fn once, right after the canvas's next frame is drawn (the photo).
// left(): full screen (portrait / landscape) has ended, by any way out; the stage puts its camera back (12/06 user: the turn is full screen's only). entered(): it has begun.
// immersive(on): 沉浸模式's switch (the stage's director); left() ends it as well.
// sound(): for one clip, a copy of what the player hears ({ stream, close, clock, was }, app.js pageAudioCopy; clock(): the sound's own time, still = no sound comes; was: its state at the tap) or null; 12/06 user: the clip had no sound.
// drone(): G8L-211 城鎮空拍機（g211-drone-cam PLAN §5.1）：空拍機開著時舞台的操作面 { lift(v), home() }，否則 null。開著時畫面右下出現 上升／下降（長按）、體感（開著時多一顆回正）
// 與 回到角色（drone-easy R2 7：只留這幾顆）；回到角色＝放開沉浸鈕。舞台自己結束空拍機（odin-drone 事件 auto：不能探索了、換圖、Esc）時沉浸鈕也放開。Legacy 沒有空拍機，無原廠對應。
export function createOdinFullscreen({ doc = globalThis.document, win, canvas = () => null, drawn = fn => fn(), left = () => {}, entered = () => {}, immersive = () => {}, sound = () => null, drone = () => null }) {
  const view = doc.defaultView, html = doc.documentElement, log = win.querySelector('#log');
  const touch = view.matchMedia('(pointer: coarse)'), wide = view.matchMedia('(orientation: landscape)');
  const bar = doc.createElement('div');
  bar.className = 'odin-fs-bar'; bar.hidden = true;
  bar.innerHTML = BUTTONS.map(([name, modes, label, icon]) => `<button type="button" class="odin-fs-${name} ro-ui-primitive" data-modes="${modes}" aria-label="${label}" title="${label}" hidden><i>${svg(icon)}</i></button>`).join('');
  win.append(bar); // ro-ui-primitive: out of the generic window button skin (game-glass.css:147, as hunt-settings.js:14); the look is the top bar's glass disc
  const button = name => bar.querySelector(`.odin-fs-${name}`);
  const pad = doc.createElement('div');
  pad.className = 'odin-drone-pad'; pad.hidden = true;
  pad.innerHTML = DRONE_BUTTONS.map(([name, label, icon]) => `<button type="button" class="odin-drone-${name} ro-ui-primitive" aria-label="${label}" title="${label}"><i>${svg(icon)}</i></button>`).join('');
  win.append(pad);
  const flying = () => { try { return drone() ?? null; } catch { return null; } };
  const tour = createDroneTour({ doc, store: view.localStorage, flying: () => flying() !== null, piloted: () => flying()?.auto?.() === true, gyroOn: () => gyro !== null });
  let mode = 'off', recorder = null, recordBroken = false, hint = null, sheet = null; // off | window | portrait | landscape
  let photoPending = false;
  const paintCapture = () => win.toggleAttribute('data-odin-capture', photoPending || recorder !== null);
  let directed = false; // 沉浸模式 is on
  const store = view.localStorage;
  let folded = false; try { folded = store?.getItem(FOLD_KEY) === '1'; } catch { /* storage unavailable: open */ }
  let bare = false, peekTimer = null, press = null; const fingers = new Set(); // 隱藏介面: hidden; the eye's peek; the tap being pressed

  const nav = view.navigator;
  const standalone = () => nav?.standalone === true || view.matchMedia('(display-mode: standalone)').matches; // the home-screen app
  const shareable = file => { try { return typeof nav?.share === 'function' && nav.canShare?.({ files: [file] }) === true; } catch { return false; } };
  // No 錄影 where a clip could not be kept: no recorder, a recorder that failed here, or a home-screen app that cannot share an mp4 (it must not download).
  const recordable = () => !recordBroken && typeof view.MediaRecorder === 'function' && typeof view.HTMLCanvasElement?.prototype.captureStream === 'function'
    && (!standalone() || shareable(new view.File([], 'clip.mp4', { type: 'video/mp4' })));
  function paint() {
    bar.hidden = mode === 'off';
    bar.dataset.mode = mode;
    for (const node of bar.children) node.hidden = !node.dataset.modes.split(' ').includes(mode) || (node === button('rec') && !recordable());
    button('rec').classList.toggle('is-recording', recorder !== null);
    paintCapture();
    button('immersive').setAttribute('aria-pressed', String(directed));
    // town-auto（使用者 12/22）：城鎮裡同一顆鈕循環 角色視角 → 自動探索 → 主動探索（搖桿）→ 角色視角；鈕上寫現在是哪一段（自動／主動），狩獵照舊只有圖示
    const p = directed ? flying() : null, stage = !p ? '' : p.auto?.() ? '自動' : '主動', name = stage ? `沉浸探索：${stage}中，再按${stage === '自動' ? '換主動（搖桿）' : '回角色視角'}` : '沉浸模式';
    if (stage) button('immersive').firstElementChild.dataset.stage = stage; else delete button('immersive').firstElementChild.dataset.stage;
    button('immersive').setAttribute('aria-label', name); button('immersive').title = name;
    pad.classList.toggle('is-auto', stage === '自動'); // 自動中不出上升、下降、回正（odin-eye.css）
    pad.hidden = !(directed && (mode === 'portrait' || mode === 'landscape') && flying());
    bar.classList.toggle('is-folded', folded);
    for (const node of bar.children) if (FOLDABLE.has(node.className.match(/odin-fs-(\w+)/)?.[1])) node.inert = folded;
    button('fold').setAttribute('aria-expanded', String(!folded));
    button('fold').setAttribute('aria-label', folded ? '展開工具列' : '收起工具列');
    button('fold').title = folded ? '展開工具列' : '收起工具列';
    // In the window the game shows below the LOG titlebar (the eye's bleed runs under it): the bar sits at the game's top-right corner (on win: the journal's book hangs under it, odin-story.css).
    if (mode === 'window') win.style.setProperty('--odin-fs-top', `${(log?.offsetTop ?? 0) + 8}px`);
  }
  // Every way out ends in the new mode's layout and buttons: nothing on the way may throw (12/06: close must always work; stopRecording and leaveScreen catch).
  function set(next) {
    if (next === mode) return;
    const screen = next === 'portrait' || next === 'landscape', was = mode === 'portrait' || mode === 'landscape';
    mode = next;
    html.classList.toggle('odin-fs', screen);
    if (screen) html.dataset.odinFs = next; else delete html.dataset.odinFs;
    showHint(null);
    stopRecording(); // 12/06 a turn (portrait <-> landscape) or a close stops the clip and keeps it (its sheet comes on the recorder's stop)
    if (!screen) showSheet(null); // the photo / clip preview stays through a turn; leaving full screen puts it away
    if (!(screen && was)) hide(false); // 12/06 every way in or out shows it all; a turn keeps it hidden
    if (was && !screen) { leaveScreen(); directed = false; } // left() below puts the camera back: the director is off with it
    paint();
    if (was !== screen) try { (screen ? entered : left)(); } catch { /* the page's own trouble: the mode has changed already */ }
  }
  // The page's own full screen (Legacy's Context.requestFullScreen); refused (no gesture, iPhone) = the CSS layout alone.
  function enterScreen() {
    if (doc.fullscreenElement || doc.webkitFullscreenElement) return Promise.resolve();
    try { return Promise.resolve(html.requestFullscreen ? html.requestFullscreen({ navigationUI: 'hide' }) : html.webkitRequestFullscreen()).catch(() => {}); } catch { return Promise.resolve(); } // iPhone: neither
  }
  function leaveScreen() {
    try { view.screen?.orientation?.unlock?.(); } catch { /* not locked */ }
    if (doc.fullscreenElement) doc.exitFullscreen().catch(() => {}); else if (doc.webkitFullscreenElement) doc.webkitExitFullscreen?.();
  }
  // The turn buttons lock the screen where the browser can (Android, in full screen). Where it cannot (iPhone: no element full screen, no lock; iPad: the
  // lock refused) the screen stays as the phone is held and the player is asked to turn it; the turn itself then changes the mode (turned).
  function turn(next) {
    if (hint?.dataset.turn === next) { showHint(null); return; } // a second press puts the hint away
    const before = mode;
    set(next);
    void enterScreen().then(() => view.screen.orientation.lock(next)).catch(() => { // still this press's mode (not closed meanwhile), phone not turned
      if (mode === next && wide.matches !== (next === 'landscape')) { set(before); showHint(next); }
    });
  }
  function showHint(next) {
    if (hint) { view.clearTimeout(Number(hint.dataset.timer)); hint.remove(); hint = null; }
    if (!next) return;
    hint = doc.createElement('div');
    hint.className = 'odin-fs-hint'; hint.dataset.turn = next; hint.setAttribute('role', 'status');
    hint.innerHTML = `<div class="glass-pane"><i>${svg(FILM_HINTS.has(next) ? REC_ICON : next === 'landscape' ? '<rect x="3" y="7" width="18" height="10" rx="2"/><path d="M8 4h3"/>' : '<rect x="7" y="3" width="10" height="18" rx="2"/><path d="M4 8v3"/>')}</i><span>${TURN_TEXT[next]}</span></div>`;
    hint.dataset.timer = String(view.setTimeout(() => showHint(null), HINT_MS));
    doc.body.append(hint);
  }
  function hide(on) {
    bare = on;
    html.classList.toggle('odin-fs-bare', on);
    button('eye').classList.remove('is-peek'); button('eye').setAttribute('aria-pressed', String(on));
  }
  function peek() {
    button('eye').classList.add('is-peek');
    view.clearTimeout(peekTimer);
    peekTimer = view.setTimeout(() => button('eye').classList.remove('is-peek'), PEEK_MS); // a tap again starts the 3 s again
  }
  // One finger down and up again soon on the same spot is a tap; a second finger (pinch), a move past TAP_SLOP (a drag) or a long hold is not.
  // The peek only shows while hidden (odin-eye.css .odin-fs-bare .is-peek); a press on the eye itself ends in its click (hide).
  function down(event) {
    fingers.add(event.pointerId);
    press = fingers.size === 1 ? { id: event.pointerId, x: event.clientX, y: event.clientY, at: view.performance.now() } : null;
  }
  function moved(event) {
    if (press?.id === event.pointerId && (Math.abs(event.clientX - press.x) > TAP_SLOP || Math.abs(event.clientY - press.y) > TAP_SLOP)) press = null;
  }
  function up(event) {
    fingers.delete(event.pointerId);
    if (press?.id !== event.pointerId) return;
    moved(event);
    if (press && event.type === 'pointerup' && view.performance.now() - press.at <= TAP_MS) peek();
    press = null;
  }
  function eyeChanged() {
    const full = win.classList.contains('odin-eye-full') && win.dataset.odinEye === 'open';
    if (!full) set('off'); else if (mode === 'off') set(touch.matches && wide.matches ? 'landscape' : 'window');
  }
  // A touch phone turned: window and portrait go landscape, landscape goes portrait (never back to the window: only close does that).
  function turned() {
    if (!touch.matches || mode === 'off') return;
    if (wide.matches && mode !== 'landscape') set('landscape');
    else if (!wide.matches && mode === 'landscape') set('portrait');
  }
  function screenChanged() { if (!(doc.fullscreenElement || doc.webkitFullscreenElement) && mode !== 'off' && mode !== 'window') set('window'); } // Esc / back left the browser's full screen: the player's close

  // The phone's local time (Taiwan), as Legacy's ScreenShot.js:42-43 shifts toISOString by getTimezoneOffset: ghost-island-YYYY-MM-DD-HHmmss.
  const fileName = ext => { const t = new Date(); return `ghost-island-${new Date(t.getTime() - t.getTimezoneOffset() * 60000).toISOString().slice(0, 19).replace('T', '-').replaceAll(':', '')}.${ext}`; };
  function save(blob, name) { // a browser tab only (a computer, Android): the home-screen app never downloads
    const url = view.URL.createObjectURL(blob), a = doc.createElement('a');
    a.href = url; a.download = name;
    a.click();
    view.setTimeout(() => view.URL.revokeObjectURL(url), 10000);
  }
  const share = file => nav.share({ files: [file] });
  // In the page: the picture (long press adds it to Photos) or the clip with its 儲存影片 button (the share needs this new tap); 關閉 puts it away.
  function showSheet(file, url) {
    if (sheet) { sheet.remove(); if (sheet.dataset.revoke) view.URL.revokeObjectURL(sheet.dataset.revoke); sheet = null; }
    if (!file) return;
    const video = file.type.startsWith('video/');
    const src = url ?? view.URL.createObjectURL(file);
    sheet = doc.createElement('div');
    sheet.className = 'odin-fs-sheet';
    if (!url) sheet.dataset.revoke = src;
    sheet.innerHTML = `<div class="glass-pane">${video ? '<video controls playsinline muted loop></video>' : '<img alt="遊戲畫面">'}`
      + `<p>${video ? '影片已錄好' : shareable(file) ? '照片已拍好' : '長按圖片可加入照片'}</p><nav>${shareable(file) ? `<button type="button" data-act="share">${video ? '儲存影片' : '儲存照片'}</button>` : ''}<button type="button" data-act="close">關閉</button></nav></div>`;
    sheet.querySelector('img, video').src = src;
    sheet.addEventListener('click', event => {
      const act = event.target.closest?.('button')?.dataset.act;
      if (act === 'close') showSheet(null);
      else if (act === 'share') share(file).then(() => showSheet(null), () => {}); // cancelled: the clip stays for another try
    });
    doc.body.append(sheet);
  }
  // 12/06 the player liked the clip's preview: a photo shows the same sheet (picture + 儲存照片, whose own tap shares it), else a browser tab's download.
  function deliver(file, url) {
    if (shareable(file) || standalone()) showSheet(file, url); else save(file, file.name);
  }
  // The picture is the next frame, taken as soon as it is drawn (toBlob copies the canvas when called): a phone's context keeps no copy of its buffer once it is shown
  // (phone-std 8c, odin-rbl-context.mjs), so outside a frame there is nothing to read.
  // M26 (G8L-211 R4-7): toBlob, not Legacy's toDataURL -> atob -> bytes (ScreenShot.js:91-101): no base64 string, binary string and byte copy of a big PNG
  // (2～4× its size at once). The preview is an object URL (showSheet gives it back on 關閉); 儲存照片 still shares in its own tap (the sheet's).
  function photo() {
    if (photoPending) return;
    photoPending = true;
    paintCapture();
    const release = () => { photoPending = false; paintCapture(); };
    drawn(() => {
      const c = canvas();
      try {
        if (!c?.toBlob) { release(); return; }
        c.toBlob(blob => {
          try { if (blob?.type === 'image/png') deliver(new view.File([blob], fileName('png'), { type: 'image/png' })); }
          finally { release(); }
        }, 'image/png');
      } catch { release(); }
    });
  }
  function record() {
    if (recorder) { stopRecording(); return; }
    const c = canvas();
    if (!c?.captureStream || !recordable()) return;
    const type = VIDEO_TYPES.find(t => view.MediaRecorder.isTypeSupported?.(t)) ?? '';
    let chunks = [], stream = null, rec, audio = null, from = 0, first = null, watch = [], done = false, was = 'none', heard = 'timeout';
    const why = [];
    const drop = () => { watch.forEach(id => view.clearTimeout(id)); for (const track of stream?.getTracks?.() ?? []) track.stop(); audio?.close(); audio = null; };
    const start = withSound => {
      stream = c.captureStream(30);
      if (withSound) { audio = sound(); for (const track of audio?.stream.getAudioTracks() ?? []) stream.addTrack(track); }
      rec = new view.MediaRecorder(stream, type ? { mimeType: type } : undefined);
      const mine = rec, beat = audio?.clock?.(); // 換成只錄畫面之後，舊的那支晚到的事件不算
      if (withSound) was = audio?.was ?? 'none';
      chunks = []; first = null; from = view.performance.now();
      rec.ondataavailable = event => { if (mine !== rec || !event.data?.size) return; first ??= view.performance.now() - from; chunks.push(event.data); };
      rec.onerror = event => { // 起錄失敗的 WebKit 只給 error、不給 stop
        if (mine !== rec || done) return;
        why.push(event.error?.name ?? 'error');
        if (live()) { if (audio && !chunks.length) again(); else stopRecording(); }
      };
      rec.onstop = () => { if (mine === rec) { heard = 'stop'; finish(); } };
      rec.start(1000);
      watch = [view.setTimeout(() => { if (live() && beat !== undefined && !chunks.length && audio.clock() === beat) { why.push('clock'); again(); } }, SOUND_MS),
        view.setTimeout(() => { if (!live() || chunks.length) return; why.push('slow'); if (audio) again(); else stopRecording(); }, DATA_MS)];
    };
    const live = () => recorder?.finish === finish; // 還在錄這一段（按過停止就不是了）
    const again = () => { drop(); try { start(false); showHint('silent'); } catch { chunks = []; finish(); } };
    // 只收一次：瀏覽器說停了（heard:stop，自己停的也是）或按停止後不回話（heard:timeout），都走這裡，一定有回應。
    const finish = () => {
      if (done) return;
      done = true;
      if (live()) { view.clearTimeout(recorder.timer); recorder = null; paint(); }
      const sound = audio !== null, kind = (rec.mimeType || type || 'video/webm').split(';')[0], size = chunks.reduce((sum, part) => sum + part.size, 0), sec = ms => (ms / 1000).toFixed(1);
      drop();
      void filmed(`type:${kind.split('/').pop()};sec:${sec(view.performance.now() - from)};first:${first === null ? 'none' : sec(first)};n:${chunks.length};kb:${Math.round(size / 1024)};snd:${Number(sound)};ctx:${was};end:${heard};saved:${Number(chunks.length > 0)};px:${c.width}x${c.height};swap:${Number(canvas() !== c)};why:${why.join('.') || 'ok'}`);
      if (!chunks.length) { showHint(recordBroken ? 'broken' : 'failed'); return; }
      // The clip is ready after the tap that stopped it: sharing needs a new tap (the sheet's 儲存影片); a browser tab without share downloads.
      const file = new view.File(chunks, fileName(kind.includes('mp4') ? 'mp4' : 'webm'), { type: kind });
      if (shareable(file) || standalone()) showSheet(file); else save(file, file.name);
    };
    try {
      try { start(true); } catch { drop(); start(false); } // a browser that cannot record the sound with the picture: the picture alone, as before 12/06
    } catch { // this browser cannot record the game canvas after all: no 錄影 button from now on (no button that does nothing)
      drop(); void filmed(`n:0;ctx:${was};saved:0;px:${c.width}x${c.height};why:start`); showHint('broken');
      recordBroken = true; paint(); return;
    }
    recorder = { get rec() { return rec; }, finish, timer: view.setTimeout(stopRecording, MAX_RECORD_MS) };
    paint();
  }
  function stopRecording() {
    if (!recorder) return;
    const { rec, timer, finish } = recorder;
    recorder = null; view.clearTimeout(timer); view.setTimeout(finish, STOP_MS);
    try { rec.requestData(); } catch { /* 已經停了 */ }
    try { if (rec.state !== 'inactive') rec.stop(); } catch { recordBroken = true; }
    if (recordBroken) finish();
    paint();
  }
  // 手機紀錄一筆（kind rec）。first：第一筆資料幾秒到；snd：有沒有聲音軌；ctx：按下當時聲音環境的狀態；end：停止後有沒有收到完成通知；swap：錄到一半畫布換過（WebGL 環境被系統收走）；
  // why：clock 聲音時鐘不動、slow 太久沒資料、其餘是瀏覽器給的錯誤名。當場送；送不出去留在日記，下次開頁再送（同 odin-fxprobe.mjs）。
  async function filmed(fx) {
    let sent = false;
    try { sent = await view.postHuntDiag?.({ actionId: 'immersive_hunt_diag', timestamp: Date.now(), unclean: false, rows: [{ kind: 'rec', t: Date.now(), fx }], dev: deviceOf(view.navigator, view) }) === true; } catch { /* 沒網路 */ }
    if (!sent) noteDiary('rec', { fx });
  }
  // The stage not there yet (or its own trouble): the button stays off, never a button that lies.
  function direct() {
    const p = directed ? flying() : null;
    if (p?.auto?.()) { p.explore(false); gyroSum = [0, 0]; paint(); return; } // 第二段：從空拍機現在的位置接手
    try { immersive(!directed); directed = !directed; } catch { directed = false; }
    paint();
  }
  const off = () => { if (!directed) return; try { immersive(false); } catch { /* the stage's own trouble */ } directed = false; paint(); }; // 直接回角色視角，不管現在是哪一段
  const actions = { immersive: direct, full: () => { set('portrait'); void enterScreen(); }, wide: () => turn('landscape'), tall: () => turn('portrait'), close: () => set('window'), photo,
    fold: () => { folded = !folded; try { store?.setItem(FOLD_KEY, folded ? '1' : '0'); } catch { /* not kept */ } paint(); }, rec: record, eye: () => hide(!bare) };
  // 空拍機的升降：按著才動，放開（或手指滑走、被取消）歸零。
  let lifting = null;
  const liftEnd = event => { if (lifting === null || (event && event.pointerId !== lifting)) return; lifting = null; flying()?.lift(0); };
  for (const [name, v] of [['up', 1], ['down', -1]]) {
    const node = pad.querySelector(`.odin-drone-${name}`);
    node.addEventListener('pointerdown', event => { event.preventDefault(); event.stopPropagation(); lifting = event.pointerId; node.setPointerCapture?.(event.pointerId); flying()?.lift(v); });
    for (const type of ['pointerup', 'pointercancel', 'lostpointercapture']) node.addEventListener(type, liftEnd);
  }
  pad.querySelector('.odin-drone-home').addEventListener('click', off);
  // 體感（drone-gyro）：按下開（iOS 13+ 要在這一下裡問權限，拒絕＝提示、保持關），開的當下＝正前方；再按關，體感加過的角度減回去（歸零）。
  // 每筆 devicemotion 換成這一下的偏航／俯仰（舞台 pad.gyro＝odin-drone.mjs createGyro，1:1＋去手抖），加進雲台目標（pad.turn，跟拖曳同一個，可同時用）。
  let gyro = null, gyroSum = [0, 0], gyroAsking = false;
  const screenAngle = () => Number(view.screen?.orientation?.angle) || 0; // iOS 16.4 起有；更舊的沒有＝當直式（window.orientation 已棄用、lint 擋）
  const onOrient = event => gyro?.orient(event.beta, event.gamma);
  const onMotion = event => {
    const p = flying(); if (!gyro || !p) return;
    const got = p.turn(...gyro.motion(event.rotationRate, view.performance.now(), screenAngle()));
    gyroSum[0] += got[0]; gyroSum[1] += got[1];
  };
  function gyroStop() {
    if (!gyro) return;
    gyro = null; view.removeEventListener('devicemotion', onMotion); view.removeEventListener('deviceorientation', onOrient);
    if (!flying()?.auto?.()) flying()?.turn(-gyroSum[0], -gyroSum[1]); gyroSum = [0, 0]; paintGyro();
  }
  function gyroStart(p) {
    gyro = p.gyro(p.GYRO.sens); gyroSum = [0, 0];
    view.addEventListener('deviceorientation', onOrient); view.addEventListener('devicemotion', onMotion); paintGyro();
  }
  function gyroPress() {
    if (gyro) { gyroStop(); return; }
    if (gyroAsking || !flying()) return;
    if (typeof view.DeviceMotionEvent !== 'function') { showHint('nogyro'); return; }
    // iOS 13+：兩個都要在點擊這一下同步呼叫（之後才 await），否則沒有使用者手勢會被拒
    const asks = [view.DeviceMotionEvent, view.DeviceOrientationEvent].filter(E => typeof E?.requestPermission === 'function').map(E => { try { return Promise.resolve(E.requestPermission()); } catch (error) { return Promise.reject(error); } });
    const guide = tour.gyroAttempt();
    if (!asks.length) { gyroStart(flying()); guide?.('on'); return; }
    gyroAsking = true;
    void Promise.all(asks).then(all => all.every(v => v === 'granted'), () => false).then(ok => {
      gyroAsking = false;
      const p = flying();
      if (!ok) {
        if (!guide?.('denied')) showHint('gyro');
      } else if (p && !gyro) { // 問的時候空拍機已經結束：不開
        gyroStart(p);
        guide?.('on');
      }
    });
  }
  function paintGyro() {
    pad.querySelector('.odin-drone-gyro').setAttribute('aria-pressed', String(gyro !== null));
    pad.querySelector('.odin-drone-level').hidden = gyro === null;
  }
  pad.querySelector('.odin-drone-gyro').addEventListener('click', gyroPress);
  pad.querySelector('.odin-drone-level').addEventListener('click', () => { flying()?.level(); gyroSum = [0, 0]; }); // 回正之後關體感不再把角度減回去
  paintGyro();
  function droneChanged(event) {
    if (!event.detail?.on) { liftEnd(); gyroStop(); } else paintGyro();
    if (event.detail?.auto && directed) off(); else paint();
  }
  doc.addEventListener('odin-drone', droneChanged);
  bar.addEventListener('click', event => { const name = event.target.closest?.('button')?.className.match(/odin-fs-(\w+)/)?.[1]; if (name) actions[name](); });

  win.addEventListener('pointerdown', down); win.addEventListener('pointermove', moved);
  for (const type of ['pointerup', 'pointercancel']) win.addEventListener(type, up);

  const observer = new view.MutationObserver(eyeChanged);
  observer.observe(win, { attributes: true, attributeFilter: ['class', 'data-odin-eye'] });
  wide.addEventListener('change', turned);
  doc.addEventListener('fullscreenchange', screenChanged); doc.addEventListener('webkitfullscreenchange', screenChanged);
  eyeChanged();
  return {
    mode: () => mode,
    recording: () => recorder !== null,
    destroy() {
      observer.disconnect(); wide.removeEventListener('change', turned);
      doc.removeEventListener('fullscreenchange', screenChanged); doc.removeEventListener('webkitfullscreenchange', screenChanged);
      win.removeEventListener('pointerdown', down); win.removeEventListener('pointermove', moved);
      for (const type of ['pointerup', 'pointercancel']) win.removeEventListener(type, up);
      doc.removeEventListener('odin-drone', droneChanged); gyroStop(); tour.destroy();
      set('off'); showHint(null); showSheet(null); bar.remove(); pad.remove();
    },
  };
}
