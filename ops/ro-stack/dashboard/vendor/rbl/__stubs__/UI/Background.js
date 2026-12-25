// G8L-211 B1 hand shell for UI/Background.js. Different-map loading (setLoading): the eye has its own transition, so the callback runs at once.
// Same-map teleport (remove, from MapRenderer.setMap's basic-TP branch, Renderer/MapRenderer.js:238-252): Legacy's black overlay, same timing as
// UI/Background.js transition() (:339-372) - 0.5 s fade in (transitionDuration default), the callback while the screen is black, 0.5 s fade out -
// but laid over the eye's canvas box only (the stage sets `host`), not over the whole page. Every other method is a no-op.
// G8L-211 odin-smooth: a map just entered (the stage sets `reveal`) has no earlier picture to cover - upstream's first half only hides its loading
// image (Renderer/MapRenderer.js:630-650) - so it gets the second half alone (:368): black, then the 0.5 s fade out; `shown` (the eye is showing the
// canvas) puts the veil up before the canvas is unhidden.
// G8L-211 town explore (g211-town-explore DESIGN 8, 16-4): the one map change an explore enter asked for (the stage arms it, `arm`) gets Legacy's own loading
// screen instead: setLoading (:254-262) a random image of `loading` with the bar at 0, setPercent (:380-404) the bar, remove the image once black.
// R2 (12/05): the pictures are the user's 11 licensed loading screens in the lobby's private tree (login only), not the client's loading00-07;
// most are portrait for the phone eye, so each shows whole (contain) over the same picture blurred, dimmed and cover-cut, never black bars.
// R3 (12/05): the list is loading/loading-manifest.json in that tree (Legacy reads its list from clientinfo.xml, :91-94), each picture with its own
// width and height; a wide eye picks among the wide pictures, a tall eye among the tall ones, and an empty group gives way to the other.
// R4 (12/05, user's pick B): the bar is a thin white line with "前往 <地名>" (the enter card's name, passed with arm) and the percent above it,
// in place of Legacy's cyan-framed grey bar with yellow digits (:311-330); only its height on the screen follows Legacy (75%, 85% portrait).
// R5 (12/05, user: no blurred edges): one layer, always cover-cut to fill the eye (Legacy stretches its picture over the whole screen, setImage :189-193), cut
// around the picture's optional `focal` [x%, y%] in the list (centre when none), whatever the group; no blurred, dimmed back layer any more.
// R6 (12/05, user): a wide eye's bar is a third of its width, centred (a tall eye keeps 76%); the words above it stay on one line and whole,
// centred on the line, so a long name runs past the line's ends but not off the eye.
// R20 (12/08 中控): 沉浸模式 cuts a same-map teleport (the stage sets `cut`): no veil, the callback at once - Legacy's last frame stays until
// the new one is drawn, a hard cut. The god view keeps upstream's black fade.
import { stub } from '../_stub.js';
const rest = stub('UI/Background.js');
const DURATION = 500; // Configs.get('transitionDuration') || 500 (UI/Background.js:340)
const veil = globalThis.document?.createElement('div');
if (veil) { veil.className = 'odin-eye-veil'; veil.setAttribute('aria-hidden', 'true'); Object.assign(veil.style, { position: 'absolute', background: '#000', pointerEvents: 'none', zIndex: '1', opacity: '0.01' }); }
let anim = null; // the running fade: { cancelled }
let art = null; // the eye's wait picture (picture)
let armedUntil = 0, armedName = '', screen = null; // the armed explore map change and where to; its loading screen: { box, fill, text }
// Background.init's list (:96-106): the lobby's private tree, served at /api/auction/assets/ (ops/ro-stack/auction-media.mjs, login only).
const LOADING = '/api/auction/assets/loading/';
const load = () => globalThis.fetch?.(`${LOADING}loading-manifest.json`).then(r => (r.ok ? r.json() : [])).then(list => {
  own.loading = (Array.isArray(list) ? list : []).filter(p => typeof p?.file === 'string' && p.width > 0 && p.height > 0)
    .map(p => ({ url: LOADING + encodeURIComponent(p.file), wide: p.width > p.height,
      focal: Array.isArray(p.focal) && p.focal.length === 2 && p.focal.every(n => Number.isFinite(n) && n >= 0 && n <= 100) ? `${p.focal[0]}% ${p.focal[1]}%` : 'center' }));
}).catch(() => {}); // no list (an older tree, logged out): the eye's own transition
function pick() { // :255-257, from the pictures shaped like the eye
  const c = own.host?.(), w = parseFloat(c?.style.width) || c?.offsetWidth || innerWidth, h = parseFloat(c?.style.height) || c?.offsetHeight || innerHeight;
  const same = own.loading.filter(p => p.wide === w > h), list = same.length ? same : own.loading;
  return list[Math.floor(Math.random() * list.length)];
}
function showScreen() {
  const { url, focal } = pick();
  const el = tag => Object.assign(globalThis.document.createElement(tag), { className: 'odin-eye-loading' });
  const box = el('div'), front = el('div'), bar = el('div'), row = el('div'), name = el('span'), text = el('span'), line = el('div'), fill = el('div');
  front.className = 'odin-eye-loading-front';
  Object.assign(box.style, { position: 'absolute', zIndex: '0', overflow: 'hidden', background: '#000' });
  Object.assign(front.style, { position: 'absolute', inset: '0', background: `url("${url}") ${focal} / cover no-repeat` });
  Object.assign(bar.style, { position: 'absolute', left: '12%', width: '76%', top: '75%' });
  Object.assign(row.style, { position: 'absolute', left: '50%', transform: 'translateX(-50%)', width: 'max-content', minWidth: '100%', bottom: '9px', display: 'flex', justifyContent: 'space-between', gap: '8px',
    color: '#fff', font: '12px/1.2 sans-serif', textShadow: '0 1px 3px rgba(0,0,0,0.7)', whiteSpace: 'nowrap' });
  Object.assign(line.style, { height: '3px', borderRadius: '2px', overflow: 'hidden', background: 'rgba(255,255,255,0.3)' });
  Object.assign(fill.style, { height: '100%', width: '0', background: '#fff' });
  name.textContent = armedName ? `前往 ${armedName}` : ''; text.style.marginLeft = 'auto';
  row.append(name, text); line.append(fill); bar.append(row, line); box.append(front, bar);
  screen = { box, fill, text };
  own.setPercent(0);
  const place = () => { // the veil's box (fit), under the veil
    const canvas = own.host?.();
    if (screen?.box !== box || !canvas?.parentNode) return;
    const c = canvas.style;
    Object.assign(box.style, c.width ? { left: c.left, top: c.top, width: c.width, height: c.height, clipPath: c.clipPath }
      : { left: `${canvas.offsetLeft}px`, top: `${canvas.offsetTop}px`, width: `${canvas.offsetWidth}px`, height: `${canvas.offsetHeight}px` });
    if (box.previousSibling !== canvas) canvas.after(box);
    // Legacy's bar sits at 75% of the screen (:314); a portrait eye puts the picture's faces there, so the bar goes lower, to 85%.
    bar.style.top = box.offsetHeight > box.offsetWidth ? '85%' : '75%';
    const wide = box.offsetWidth > box.offsetHeight;
    Object.assign(bar.style, { left: wide ? 'calc(100% / 3)' : '12%', width: wide ? 'calc(100% / 3)' : '76%' });
  };
  place(); globalThis.requestAnimationFrame?.(place); // setMap takes the canvas off the page while it starts the load (odin-rbl-stage enter)
}
function dropScreen() { screen?.box.remove(); screen = null; }

function fit(canvas) { // same box and clip as the eye's canvas (odin-eye.js showLegacy)
  if (!canvas?.parentNode) return false;
  if (veil.previousSibling !== canvas) canvas.after(veil);
  const s = canvas.style;
  const box = s.left && s.top && s.width && s.height ? { left: s.left, top: s.top, width: s.width, height: s.height, clipPath: s.clipPath }
    : { left: `${canvas.offsetLeft}px`, top: `${canvas.offsetTop}px`, width: `${canvas.offsetWidth}px`, height: `${canvas.offsetHeight}px`, clipPath: s.clipPath };
  for (const [k, v] of Object.entries(box)) if (veil.style[k] !== v) veil.style[k] = v;
  veil.hidden = canvas.hidden && own.shown?.() !== true; // the eye is about to show the canvas (sync): the veil is there first
  if (covered !== null) veil.hidden = false; // r6: a travel's cover is up over the eye's box whatever it shows
  return true;
}
const onScreen = () => (typeof own.shown === 'function' ? own.shown() === true : Boolean(own.host?.()?.parentNode)); // r9: the eye shows Legacy's canvas (the stage's want); no eye: a canvas on the page is the screen
function drop() { if (covered === null) veil?.remove(); } // r6: a travel's cover stays up till the next map's reveal or uncover
// animateElement (Utils/HtmlHelper.js:83-117): linear opacity from where it is now, a cancelled run never calls back.
function fade(to, done) {
  const from = parseFloat(veil.style.opacity) || 0, t0 = performance.now(), run = { cancelled: false };
  const step = now => {
    if (run.cancelled) return;
    fit(Background.host?.());
    const p = Math.min((now - t0) / DURATION, 1);
    veil.style.opacity = String(from + (to - from) * p);
    if (p < 1) requestAnimationFrame(step); else done();
  };
  requestAnimationFrame(step);
  return run;
}
// web-perf-bisect r5 (中控 12/09, upstream Renderer/MapRenderer.js:630-650: the first frames, with their set-up costs, are drawn before anyone can see
// them): a reveal stays black till the stage says what comes in with the map is in (`settled`, the decoded TW NPCs let in) and two frames in a row
// came under HOLD.smooth ms (the first draws' spike is over), HOLD.frames frames at least, HOLD.max at most. `held`: the last hold's ms (measured).
const HOLD = { frames: 3, smooth: 50, max: 2500, behind: 20000 }; // max: 21 decoded TW NPCs at 2 a frame are ~11 frames of 150-190 ms at 4x CPU (runs/r5): all in before it lifts (中控 12/09)
// behind (r9, user 12/10: the loading page stays till the list is all ready; its seconds are only recorded): a cold cache at 10 Mbps + 120 ms took 15.6 s
// after the map for the arrival's looks (web-perf-bisect runs/r9/dbg-cold-N9); past 20 s the map shows and what is left comes in as Legacy's own.
function hold(done) {
  const t0 = performance.now(), run = { cancelled: false };
  let n = 0, last = t0, calm = 0;
  const step = () => {
    if (run.cancelled) return;
    const now = performance.now(); // the frame's own time: a long task before it shows as a long gap
    fit(own.host?.());
    calm = now - last < HOLD.smooth ? calm + 1 : 0; last = now; n++;
    if (now - t0 >= (own.behind ? HOLD.behind : HOLD.max) || (n >= HOLD.frames && calm >= 2 && own.settled())) { own.held = now - t0; done(); } else requestAnimationFrame(step);
  };
  requestAnimationFrame(step);
  return run;
}
// web-perf-bisect r6 (中控 12/10; R37 on the public line: the reveal's black came 1.8-2.7 s after the arrival, the map's load and its 632-760 ms tasks
// before it, in sight): a travel to another map is black from the moment it is sent (cover: the page's one command send, command-post.mjs, through
// odin-rbl-stage travelSent, travel below) or, sent elsewhere, from the moment its map starts to load (odin-rbl-stage enter). The cover stays through the load and goes only
// through the map's own reveal (remove: hold till settled and the spike is over, then the fade), as upstream's loading screen stays up till the first
// frames are drawn (Renderer/MapRenderer.js:193-232, :630-650). Refused (uncover) or no map change in COVER_MS: the veil's own fade out.
const COVER_MS = 20000; // R37 public cold: arrival to the reveal's black 7.2 s (warm 1.8-2.7); a travel that takes longer than this is shown as it is
let covered = null, coverId = null; // the cover's watchdog while a cover is up; the send whose travel covered (travel)
const own = {
  host: null, // () => the eye's Legacy canvas; set by odin-rbl-stage.mjs
  shown: null, // () => the eye shows the canvas now; set by odin-rbl-stage.mjs
  reveal: false, // the next remove() is a map just entered: no fade to black
  cut: false, // the next remove() is a same-map teleport 沉浸模式 cuts (R20): no veil at all
  settled: null, // () => what the map brings in is in (odin-rbl-stage: no decoded TW NPC waiting); unset: a reveal fades at once
  held: 0, // ms the last reveal stayed black (r5)
  behind: false, // r9: a reveal's hold runs behind the eye's loading page (remove): the map is not shown till it ends
  percent: 0, // the map load's progress, 0-100 (:380 setPercent)
  sync() { if (anim) fit(own.host?.()); },
  // One of the loading pictures for the eye's own wait screen (odin-eye.js preparing), null until it has loaded.
  picture() { if (!art && own.loading.length && globalThis.Image) { art = new globalThis.Image(); art.src = pick().url; } return art?.complete && art.naturalWidth ? art : null; },
  loading: [], // Background.init's list (:96-106): { url, wide }, from the manifest
  arm(ms, name) { armedUntil = ms > 0 ? performance.now() + ms : 0; armedName = ms > 0 && typeof name === 'string' ? name : ''; },
  setLoading(cb) {
    own.cancel();
    own.percent = 0;
    if (armedUntil > performance.now() && own.loading.length && globalThis.document) { armedUntil = 0; showScreen(); }
    cb?.();
  },
  setPercent(percent) { // :380-404: the line fills percent of its width, the number at its right end
    const p = own.percent = Math.max(0, Math.min(Math.floor(percent) || 0, 100));
    if (!screen) return;
    screen.fill.style.width = `${p}%`; screen.text.textContent = `${p}%`;
  },
  // A transition that starts under way carries on from where the veil is (:342-358); the earlier callback is dropped, as upstream (MapRenderer's load id guards it).
  remove(cb) {
    if (!veil || typeof requestAnimationFrame !== 'function' || !own.host?.()) { dropScreen(); cb?.(); return; }
    if (anim) anim.cancelled = true;
    const took = covered !== null; // r9: a travel's cover is up: its black stays through the hold; none, and the canvas not on the screen (the eye's loading page shows): behind
    clearTimeout(covered); covered = null; // r6: the map's own transition takes the cover over (a reveal stays black, its hold lifts it)
    if (!veil.parentNode) veil.style.opacity = '0.01';
    const reveal = own.reveal && !screen; // a loading picture is up (explore): upstream's whole transition takes it away in the dark
    const cut = own.cut && !screen && !reveal;
    own.reveal = own.cut = false;
    if (cut) { own.cancel(); cb?.(); return; } // 沉浸模式: a hard cut (an earlier fade under way goes too)
    const behind = own.behind && !reveal; // a same-map teleport while the entered map still waits behind the eye's loading page: that hold was just cancelled, so it starts again here (else ready() never comes and the page stays for good)
    if (reveal || behind) {
      veil.style.opacity = '1';
      // r9 (user 12/10: what the logo could not load is covered by the eye's loading page till it is all ready): a map entered while the eye shows
      // its loading page, not Legacy (no travel cover), stays behind that page through the hold (`behind`: the stage's ready() waits for it); then
      // the map comes up from black as before.
      const out = () => { own.behind = false; anim = fade(0.01, () => { anim = null; drop(); return true; }); };
      if (typeof own.settled === 'function') { own.behind = behind || (!took && !onScreen()); anim = hold(out); } else out();
      cb?.(); // upstream's callback only lets the next map in (:657-665); one that starts it cancels this fade
      return;
    }
    const mine = anim = fade(1, () => {
      cb?.();
      dropScreen(); // :353-361: the image goes while the screen is black
      if (anim !== mine) return; // the callback started a transition of its own, which now fades back
      anim = fade(0.01, () => { anim = null; drop(); });
    });
  },
  // r6: black now, over the eye's box, till the next map's reveal lifts it (remove) or uncover; a fade under way is dropped, the screen stays black.
  cover() {
    if (!veil || typeof globalThis.requestAnimationFrame !== 'function' || screen || armedUntil > performance.now()) return false; // an explore's loading screen is its cover
    if (anim) { anim.cancelled = true; anim = null; }
    clearTimeout(covered); covered = setTimeout(() => own.uncover(), COVER_MS);
    veil.style.setProperty('opacity', '1');
    if (fit(own.host?.())) return true;
    clearTimeout(covered); covered = null; // no canvas on the page: nothing of the eye to cover
    return false;
  },
  // No map came for the cover (refused, timed out): it fades out as any veil; now (the eye closed, the map left): gone at once.
  uncover(now = false) {
    if (covered === null) return;
    clearTimeout(covered); covered = null;
    if (now) { own.cancel(); return; }
    if (!anim && veil.parentNode) anim = fade(0.01, () => { drop(); anim = null; });
    globalThis.roTravelCover?.lifted?.(); // r7: a destination loaded ahead (prime) took the eye's map away: the page asks for this one again (app.js)
  },
  // A command the page sends (command-post.mjs -> app.js roTravelCover -> odin-rbl-stage travelSent, only while the eye shows that stage's map `at`):
  // a travel to another map covers now. Travels: the world map's towns and the World Tree's return (/api/world-map-teleport), the Rainbow Bridge
  // (/api/grind-target) and the service entry (service_enter, to `hub`, the World Tree: service-entry-contract.mjs SERVICE_HUB_MAP). true: covered.
  travel(url, body, commandId, at, hub) {
    const path = String(url ?? '').split(/[?#]/)[0];
    const to = /^\/api\/(?:world-map-teleport|grind-target)$/.test(path) ? body?.mapId
      : /^\/api\/ro\/agents\/\d+\/ownership\/commands$/.test(path) && body?.action === 'service_enter' ? hub : null;
    if (typeof to !== 'string' || !to || to === at || !own.cover()) return false;
    coverId = commandId; own.travelTo = to; // r7: the stage loads it now, under the cover (odin-rbl-stage travelSent: prime)
    return true;
  },
  refused(commandId) { if (commandId === coverId) { coverId = null; own.uncover(); } }, // only the send that covered: its refusal takes the black away
  // The map is left (eye closed) or replaced: no callback after this, no veil left on the page - but a travel's cover stays (r6: the next map is coming under it).
  cancel() { own.behind = false; if (anim) anim.cancelled = true; anim = null; drop(); dropScreen(); if (veil && covered === null) veil.style.opacity = '0.01'; },
};
own.ready = load() ?? Promise.resolve();
const Background = new Proxy(own, { get: (o, k) => (k in o ? o[k] : rest[k]), set: (o, k, v) => { o[k] = v; return true; } });
export default Background;
