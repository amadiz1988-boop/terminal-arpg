// G8L-211 B1 hand shell for UI/Background.js. Different-map loading (setLoading): the eye has its own transition, so the callback runs at once.
// Same-map teleport (remove, from MapRenderer.setMap's basic-TP branch, Renderer/MapRenderer.js:238-252): Legacy's black overlay, same timing as
// UI/Background.js transition() (:339-372) - 0.5 s fade in (transitionDuration default), the callback while the screen is black, 0.5 s fade out -
// but laid over the eye's canvas box only (the stage sets `host`), not over the whole page. Every other method is a no-op.
// G8L-211 town explore (g211-town-explore DESIGN 8, 16-4): the one map change an explore enter asked for (the stage arms it, `arm`) gets Legacy's own loading
// screen instead: setLoading (:254-262) a random image of `loading` with the bar at 0, setPercent (:380-404) the bar, remove the image once black.
// R2 (12/05): the pictures are the user's 11 licensed loading screens in the lobby's private tree (login only), not the client's loading00-07;
// most are portrait for the phone eye, so each shows whole (contain) over the same picture blurred, dimmed and cover-cut, never black bars.
// R3 (12/05): the list is loading/loading-manifest.json in that tree (Legacy reads its list from clientinfo.xml, :91-94), each picture with its own
// width and height; a wide eye picks among the wide pictures, a tall eye among the tall ones, and an empty group gives way to the other.
import { stub } from '../_stub.js';
const rest = stub('UI/Background.js');
const DURATION = 500; // Configs.get('transitionDuration') || 500 (UI/Background.js:340)
const veil = globalThis.document?.createElement('div');
if (veil) { veil.className = 'odin-eye-veil'; veil.setAttribute('aria-hidden', 'true'); Object.assign(veil.style, { position: 'absolute', background: '#000', pointerEvents: 'none', zIndex: '1', opacity: '0.01' }); }
let anim = null; // the running fade: { cancelled }
let armedUntil = 0, screen = null; // the armed explore map change; its loading screen: { box, bar, fill, text }
// Background.init's list (:96-106): the lobby's private tree, served at /api/auction/assets/ (ops/ro-stack/auction-media.mjs, login only).
const LOADING = '/api/auction/assets/loading/';
const load = () => globalThis.fetch?.(`${LOADING}loading-manifest.json`).then(r => (r.ok ? r.json() : [])).then(list => {
  own.loading = (Array.isArray(list) ? list : []).filter(p => typeof p?.file === 'string' && p.width > 0 && p.height > 0)
    .map(p => ({ url: LOADING + encodeURIComponent(p.file), wide: p.width > p.height }));
}).catch(() => {}); // no list (an older tree, logged out): the eye's own transition
function pick() { // :255-257, from the pictures shaped like the eye
  const c = own.host?.(), w = parseFloat(c?.style.width) || c?.offsetWidth || innerWidth, h = parseFloat(c?.style.height) || c?.offsetHeight || innerHeight;
  const same = own.loading.filter(p => p.wide === w > h), list = same.length ? same : own.loading;
  return list[Math.floor(Math.random() * list.length)].url;
}
function showScreen() {
  const url = pick();
  const el = tag => Object.assign(globalThis.document.createElement(tag), { className: 'odin-eye-loading' });
  const box = el('div'), back = el('div'), front = el('div'), bar = el('div'), fill = el('div'), text = el('div');
  back.className = 'odin-eye-loading-back'; front.className = 'odin-eye-loading-front';
  Object.assign(box.style, { position: 'absolute', zIndex: '0', overflow: 'hidden', background: '#000' });
  Object.assign(back.style, { position: 'absolute', inset: '-48px', background: `url("${url}") center / cover no-repeat`, filter: 'blur(24px) brightness(0.55)' });
  Object.assign(front.style, { position: 'absolute', inset: '0', background: `url("${url}") center / contain no-repeat` });
  Object.assign(bar.style, { position: 'absolute', left: '50%', top: '75%', width: '238px', height: '13px', marginLeft: '-120px', border: '1px solid rgb(0,255,255)', background: 'rgb(140,140,140)' });
  Object.assign(fill.style, { position: 'absolute', left: '1px', top: '1px', bottom: '1px', width: '0', background: 'rgb(66,99,165)' });
  Object.assign(text.style, { position: 'absolute', inset: '0', color: 'rgb(255,255,0)', font: '10px sans-serif', lineHeight: '13px', textAlign: 'center' });
  bar.append(fill, text); box.append(back, front, bar);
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
  veil.hidden = canvas.hidden;
  return true;
}
function drop() { veil?.remove(); }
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
const own = {
  host: null, // () => the eye's Legacy canvas; set by odin-rbl-stage.mjs
  loading: [], // Background.init's list (:96-106): { url, wide }, from the manifest
  arm(ms) { armedUntil = ms > 0 ? performance.now() + ms : 0; },
  setLoading(cb) {
    own.cancel();
    if (armedUntil > performance.now() && own.loading.length && globalThis.document) { armedUntil = 0; showScreen(); }
    cb?.();
  },
  setPercent(percent) { // :380-404: the bar is (width - 4) * percent wide, the number in the middle
    if (!screen) return;
    const p = Math.min(Math.floor(percent), 100);
    screen.fill.style.width = `${Math.floor(p * 236 * 0.01)}px`; screen.text.textContent = `${p}%`;
  },
  // A transition that starts under way carries on from where the veil is (:342-358); the earlier callback is dropped, as upstream (MapRenderer's load id guards it).
  remove(cb) {
    if (!veil || typeof requestAnimationFrame !== 'function' || !own.host?.()) { dropScreen(); cb?.(); return; }
    if (anim) anim.cancelled = true;
    if (!veil.parentNode) veil.style.opacity = '0.01';
    const mine = anim = fade(1, () => {
      cb?.();
      dropScreen(); // :353-361: the image goes while the screen is black
      if (anim !== mine) return; // the callback started a transition of its own, which now fades back
      anim = fade(0.01, () => { anim = null; drop(); });
    });
  },
  // The map is left (eye closed) or replaced: no callback after this, no veil left on the page.
  cancel() { if (anim) anim.cancelled = true; anim = null; drop(); dropScreen(); if (veil) veil.style.opacity = '0.01'; },
};
own.ready = load() ?? Promise.resolve();
const Background = new Proxy(own, { get: (o, k) => (k in o ? o[k] : rest[k]), set: (o, k, v) => { o[k] = v; return true; } });
export default Background;
