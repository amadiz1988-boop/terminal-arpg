// G8L-211 B1 hand shell for UI/Background.js. Different-map loading (setLoading): the eye has its own transition, so the callback runs at once.
// Same-map teleport (remove, from MapRenderer.setMap's basic-TP branch, Renderer/MapRenderer.js:238-252): Legacy's black overlay, same timing as
// UI/Background.js transition() (:339-372) - 0.5 s fade in (transitionDuration default), the callback while the screen is black, 0.5 s fade out -
// but laid over the eye's canvas box only (the stage sets `host`), not over the whole page. Every other method is a no-op.
// G8L-211 odin-smooth: a map just entered (the stage sets `reveal`) has no earlier picture to cover - upstream's first half only hides its loading
// image (Renderer/MapRenderer.js:630-650) - so it gets the second half alone (:368): black, then the 0.5 s fade out; `shown` (the eye is showing the
// canvas) puts the veil up before the canvas is unhidden.
import { stub } from '../_stub.js';
const rest = stub('UI/Background.js');
const DURATION = 500; // Configs.get('transitionDuration') || 500 (UI/Background.js:340)
const veil = globalThis.document?.createElement('div');
if (veil) { veil.className = 'odin-eye-veil'; veil.setAttribute('aria-hidden', 'true'); Object.assign(veil.style, { position: 'absolute', background: '#000', pointerEvents: 'none', zIndex: '1', opacity: '0.01' }); }
let anim = null; // the running fade: { cancelled }

function fit(canvas) { // same box and clip as the eye's canvas (odin-eye.js showLegacy)
  if (!canvas?.parentNode) return false;
  if (veil.previousSibling !== canvas) canvas.after(veil);
  const s = canvas.style;
  const box = s.left && s.top && s.width && s.height ? { left: s.left, top: s.top, width: s.width, height: s.height, clipPath: s.clipPath }
    : { left: `${canvas.offsetLeft}px`, top: `${canvas.offsetTop}px`, width: `${canvas.offsetWidth}px`, height: `${canvas.offsetHeight}px`, clipPath: s.clipPath };
  for (const [k, v] of Object.entries(box)) if (veil.style[k] !== v) veil.style[k] = v;
  veil.hidden = canvas.hidden && own.shown?.() !== true; // the eye is about to show the canvas (sync): the veil is there first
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
  shown: null, // () => the eye shows the canvas now; set by odin-rbl-stage.mjs
  reveal: false, // the next remove() is a map just entered: no fade to black
  percent: 0, // the map load's progress, 0-100 (UI/Background.js:380 setPercent)
  setLoading(cb) { own.cancel(); own.percent = 0; cb?.(); },
  setPercent(percent) { own.percent = Math.max(0, Math.min(100, Number(percent) || 0)); },
  sync() { if (anim) fit(own.host?.()); },
  // A transition that starts under way carries on from where the veil is (:342-358); the earlier callback is dropped, as upstream (MapRenderer's load id guards it).
  remove(cb) {
    if (!veil || typeof requestAnimationFrame !== 'function' || !own.host?.()) { cb?.(); return; }
    if (anim) anim.cancelled = true;
    if (!veil.parentNode) veil.style.opacity = '0.01';
    if (own.reveal) {
      own.reveal = false;
      veil.style.opacity = '1';
      anim = fade(0.01, () => { anim = null; drop(); return true; });
      cb?.(); // upstream's callback only lets the next map in (:657-665); one that starts it cancels this fade
      return;
    }
    const mine = anim = fade(1, () => {
      cb?.();
      if (anim !== mine) return; // the callback started a transition of its own, which now fades back
      anim = fade(0.01, () => { anim = null; drop(); });
    });
  },
  // The map is left (eye closed) or replaced: no callback after this, no veil left on the page.
  cancel() { if (anim) anim.cancelled = true; anim = null; drop(); if (veil) veil.style.opacity = '0.01'; },
};
const Background = new Proxy(own, { get: (o, k) => (k in o ? o[k] : rest[k]), set: (o, k, v) => { o[k] = v; return true; } });
export default Background;
