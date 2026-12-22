// G8L-211 liquid glass, batch 1: the login page (index.html #auth; look and fallback in liquid-glass.css).
// The backdrop is the scene picture the page chose (.auth::before) and the moving layer over it (login-ambient.js). That layer's own frame drives
// the glass (its canvas.painted hook, after each draw), so there is no second clock: no scene frame, no glass frame (hidden tab included).
// The glass exists only while the login page is on screen: entering the game gives back the canvas, the textures and the context.
import { backdropScale, createLiquidGlass } from './liquid-glass.mjs';

// Painted in this order: a field or key lies on its panel. The two top-right controls keep their markup, so they are named by id.
const PIECES = [['.lg-panel', 'panel'], ['.lg-field, .lg-note', 'field'], ['.lg-key', 'key'], ['.lg-chip, #loginServerStatus, #authAudio', 'chip']];

// Where the browser puts the scene picture: CSS `cover`, or `auto 100%` on a phone (styles.css .auth::before), centred.
export function pictureBox(iw, ih, w, h, cover) {
  const s = cover ? Math.max(w / iw, h / ih) : h / ih;
  return [(w - iw * s) / 2, (h - ih * s) / 2, iw * s, ih * s];
}

export function mountLiquidLogin(auth) {
  const page = document.documentElement, moving = auth.querySelector('.auth-ambient'), still = matchMedia('(prefers-reduced-motion: reduce)');
  let glass = null, scene = null, shown = '', cover = false, turn = 0, refused = false; // turn: up by one at every change; refused: this page view stays with the CSS glass

  // The scene picture to refract, or '' for the CSS glass: switched off (<html data-liquid-glass>), reduced motion, login page away, no picture.
  function wanted() {
    if (refused || page.dataset.liquidGlass !== 'on' || still.matches || document.readyState !== 'complete' || !auth.getClientRects().length) return '';
    const { backgroundImage, backgroundSize } = getComputedStyle(auth, '::before');
    cover = backgroundSize === 'cover'; // else auto 100%
    return /url\("?([^")]+)"?\)/.exec(backgroundImage)?.[1] ?? '';
  }
  function stop() {
    turn++;
    delete auth.dataset.lg; // first the CSS glass is back, then the canvas goes: never an empty frame
    if (moving) moving.painted = null;
    glass?.destroy(); glass = null;
    scene?.close(); scene = null;
  }
  // The scene picture (already in the browser's cache) at the size the glass reads it. From the file's bytes, so it decodes off the main
  // thread; an <img> would decode in a task of the page (28 ms) and keep its full copy (941 x 1672, 6 MB and more on the graphics card).
  async function load(src) {
    const file = await (await fetch(src, { cache: 'force-cache' })).blob();
    const height = Math.max(innerHeight, cover ? (innerWidth * 9) / 16 : 0) * backdropScale(innerWidth, innerHeight);
    return createImageBitmap(file, { resizeHeight: Math.ceil(height), resizeQuality: 'medium' }); // the width follows
  }
  async function start(src) {
    const mine = turn, bitmap = await load(src).catch(() => null);
    if (!bitmap) return; // no picture (or not one), nothing to refract: the CSS glass stays
    await new Promise(requestAnimationFrame); // shrinking the picture and making the context, each in a task of its own: together they are a long one on a slow phone
    if (mine !== turn) { bitmap.close(); return; } // the page moved on meanwhile, perhaps to the same picture
    scene = bitmap;
    const bare = getComputedStyle(auth).backgroundColor;
    glass = createLiquidGlass({
      host: auth, before: moving?.nextSibling,
      paint(pen, w, h) {
        pen.fillStyle = bare; pen.fillRect(0, 0, w, h); // beside a picture that does not reach the edges
        pen.drawImage(bitmap, ...pictureBox(bitmap.width, bitmap.height, w, h, cover));
        if (moving?.width) pen.drawImage(moving, 0, 0, w, h);
      },
      onReady() { auth.dataset.lg = 'on'; },
      onFail() { refused = true; sync(); },
    });
    if (!glass) { refused = true; sync(); return; } // no WebGL2: the picture goes too
    for (const [selector, look] of PIECES) for (const el of auth.querySelectorAll(selector)) glass.add(el, look);
    if (moving) moving.painted = glass.frame;
  }
  function sync() {
    const next = wanted();
    if (next === shown) return;
    shown = next;
    stop();
    if (next) void start(next);
  }
  new MutationObserver(sync).observe(auth, { attributes: true, attributeFilter: ['class'] }); // app.js picks the scene and hides the page through the class
  new MutationObserver(sync).observe(page, { attributes: true, attributeFilter: ['data-liquid-glass'] });
  still.addEventListener('change', sync);
  addEventListener('load', sync);
  addEventListener('resize', sync); // turning the phone changes the picture (wide / tall)
  sync();
}

const auth = globalThis.document?.getElementById('auth');
if (auth) mountLiquidLogin(auth);
