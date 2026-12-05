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
// Photo and video are the game canvas only (no buttons, no overlay), saved by download; nothing is uploaded.
export const MAX_RECORD_MS = 60000; // DESIGN §17: one clip stops and saves itself after 60 s
const VIDEO_TYPES = ['video/mp4', 'video/webm;codecs=vp9', 'video/webm'];
const svg = path => `<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">${path}</svg>`;
const BUTTONS = [ // [name, modes it shows in, label, icon]; order is left to right, close last (the top-right corner)
  ['full', 'window', '全螢幕', '<path d="M4 9V4h5M15 4h5v5M20 15v5h-5M9 20H4v-5"/>'],
  ['rec', 'landscape', '錄影', '<rect x="3" y="6" width="13" height="12" rx="2"/><path d="m16 10 5-3v10l-5-3"/>'],
  ['photo', 'landscape', '拍照', '<path d="M4 8h3l2-3h6l2 3h3v11H4z"/><circle cx="12" cy="13" r="3.5"/>'],
  ['wide', 'portrait', '轉橫向', '<rect x="3" y="7" width="18" height="10" rx="2"/><path d="M8 4h3"/>'],
  ['tall', 'landscape', '轉直向', '<rect x="7" y="3" width="10" height="18" rx="2"/><path d="M4 8v3"/>'],
  ['close', 'portrait landscape', '關閉全螢幕', '<path d="M6 6l12 12M18 6 6 18"/>'],
];

// win: the eye's window (odin-eye.js marks it odin-eye-full and data-odin-eye="open" while fully open). canvas(): the game canvas (Legacy's).
export function createOdinFullscreen({ doc = globalThis.document, win, canvas = () => null }) {
  const view = doc.defaultView, html = doc.documentElement, log = win.querySelector('#log');
  const touch = view.matchMedia('(pointer: coarse)'), wide = view.matchMedia('(orientation: landscape)');
  const bar = doc.createElement('div');
  bar.className = 'odin-fs-bar'; bar.hidden = true;
  bar.innerHTML = BUTTONS.map(([name, modes, label, icon]) => `<button type="button" class="odin-fs-${name} ro-ui-primitive" data-modes="${modes}" aria-label="${label}" title="${label}" hidden><i>${svg(icon)}</i></button>`).join('');
  win.append(bar); // ro-ui-primitive: out of the generic window button skin (game-glass.css:147, as hunt-settings.js:14); the look is the top bar's glass disc
  const button = name => bar.querySelector(`.odin-fs-${name}`);
  let mode = 'off', recorder = null; // off | window | portrait | landscape

  const recordable = () => typeof view.MediaRecorder === 'function' && typeof view.HTMLCanvasElement?.prototype.captureStream === 'function';
  function paint() {
    bar.hidden = mode === 'off';
    bar.dataset.mode = mode;
    for (const node of bar.children) node.hidden = !node.dataset.modes.split(' ').includes(mode) || (node === button('rec') && !recordable());
    button('rec').classList.toggle('is-recording', recorder !== null);
    // In the window the game shows below the LOG titlebar (the eye's bleed runs under it): the bar sits at the game's top-right corner.
    if (mode === 'window') bar.style.setProperty('--odin-fs-top', `${(log?.offsetTop ?? 0) + 8}px`);
  }
  function set(next) {
    if (next === mode) return;
    const screen = next === 'portrait' || next === 'landscape', was = mode === 'portrait' || mode === 'landscape';
    mode = next;
    html.classList.toggle('odin-fs', screen);
    if (screen) html.dataset.odinFs = next; else delete html.dataset.odinFs;
    if (next !== 'landscape') stopRecording(); // the video buttons live in landscape only
    if (was && !screen) leaveScreen();
    paint();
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
  // The turn buttons lock the screen where the browser can (Android, in full screen); iPhone cannot: the phone's own turn does it there.
  function turn(next) {
    set(next);
    void enterScreen().then(() => { try { view.screen?.orientation?.lock?.(next)?.catch?.(() => {}); } catch { /* no lock */ } });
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

  function save(blob, ext) {
    const url = view.URL.createObjectURL(blob), a = doc.createElement('a');
    a.href = url; a.download = `ghost-island-${new Date().toISOString().replace(/[:.]/g, '-')}.${ext}`;
    a.click();
    view.setTimeout(() => view.URL.revokeObjectURL(url), 10000);
  }
  function photo() { const c = canvas(); c?.toBlob?.(blob => { if (blob) save(blob, 'png'); }, 'image/png'); } // Legacy's context keeps its buffer (preserveDrawingBuffer)
  function record() {
    if (recorder) { stopRecording(); return; }
    const c = canvas();
    if (!c?.captureStream || !recordable()) return;
    const type = VIDEO_TYPES.find(t => view.MediaRecorder.isTypeSupported?.(t)) ?? '';
    const stream = c.captureStream(30), chunks = [];
    const rec = new view.MediaRecorder(stream, type ? { mimeType: type } : undefined);
    rec.ondataavailable = event => { if (event.data?.size) chunks.push(event.data); };
    rec.onstop = () => {
      for (const track of stream.getTracks()) track.stop();
      const kind = rec.mimeType || type || 'video/webm';
      if (chunks.length) save(new view.Blob(chunks, { type: kind }), kind.includes('mp4') ? 'mp4' : 'webm');
    };
    rec.start(1000);
    recorder = { rec, timer: view.setTimeout(stopRecording, MAX_RECORD_MS) };
    paint();
  }
  function stopRecording() {
    if (!recorder) return;
    const { rec, timer } = recorder;
    recorder = null; view.clearTimeout(timer);
    if (rec.state !== 'inactive') rec.stop();
    paint();
  }
  const actions = { full: () => { set('portrait'); void enterScreen(); }, wide: () => turn('landscape'), tall: () => turn('portrait'), close: () => set('window'), photo, rec: record };
  bar.addEventListener('click', event => { const name = event.target.closest?.('button')?.className.match(/odin-fs-(\w+)/)?.[1]; if (name) actions[name](); });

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
      set('off'); bar.remove();
    },
  };
}
