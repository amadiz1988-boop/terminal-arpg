// G8L-211 liquid glass on a page inside the game: 裝備, 道具. The backdrop is the still picture behind the game (body, game-glass.css), so the
// canvas draws when the page opens or something on it moves, and nothing at all in between.
// It exists only while the page is on screen and the eye is closed (the eye has a WebGL scene of its own; a page never adds a second one), and only while
// the whole plate fits: a plate that scrolls would leave its pieces behind on the canvas. In every other case liquid-glass.css draws the frosted plate.
import { backdropScale, createLiquidGlass } from './liquid-glass.mjs';
import { pictureBox } from './liquid-login.mjs';

export function mountLiquidPage(host, pieces) {
  const page = document.documentElement, eye = document.querySelector('.combat-window'), plate = host.querySelector('.lg-panel'), still = matchMedia('(prefers-reduced-motion: reduce)');
  let glass = null, scene = null, shown = '', turn = 0, refused = false; // as in liquid-login.mjs
  const dressed = new Set();

  function wanted() {
    if (refused || !host.classList.contains('active') || page.dataset.liquidGlass !== 'on' || still.matches || eye?.dataset.odinEye
      || !host.getClientRects().length || plate.scrollHeight > plate.clientHeight + 1) return '';
    return /url\("?([^")]+)"?\)/.exec(getComputedStyle(document.body).backgroundImage)?.[1] ?? '';
  }
  function stop() {
    turn++;
    delete host.dataset.lg;
    glass?.destroy(); glass = null;
    dressed.clear();
    scene?.close(); scene = null;
  }
  async function start(src) {
    const mine = turn, height = Math.max(innerHeight, innerWidth * 9 / 16) * backdropScale(host.clientWidth, host.clientHeight);
    const bitmap = await fetch(src, { cache: 'force-cache' }).then(file => file.blob())
      .then(file => createImageBitmap(file, { resizeHeight: Math.ceil(height), resizeQuality: 'medium' })).catch(() => null);
    if (!bitmap) return;
    await new Promise(requestAnimationFrame);
    if (mine !== turn) { bitmap.close(); return; }
    scene = bitmap;
    glass = createLiquidGlass({
      host,
      before: host.firstChild,
      paint(pen) { // the same two layers as body: the picture as `cover`, then the shade
        const at = host.getBoundingClientRect(), [x, y, w, h] = pictureBox(bitmap.width, bitmap.height, innerWidth, innerHeight, true);
        pen.drawImage(bitmap, x - at.left, y - at.top, w, h);
        const shade = pen.createLinearGradient(0, -at.top, 0, innerHeight - at.top);
        shade.addColorStop(0, 'rgb(12 20 36 / 18%)'); shade.addColorStop(1, 'rgb(12 20 36 / 28%)');
        pen.fillStyle = shade; pen.fillRect(0, 0, host.clientWidth, host.clientHeight);
      },
      onReady() { host.dataset.lg = 'on'; },
      onFail() { refused = true; sync(); },
    });
    if (!glass) { refused = true; sync(); return; }
    dress();
  }
  // A piece can come and go while the page is open: an empty place in the equipment is a hollow, not glass.
  function dress() {
    if (!glass) return;
    const now = new Map(pieces.flatMap(([selector, look]) => [...host.querySelectorAll(selector)].map(el => [el, look])));
    for (const el of dressed) if (!now.has(el)) { glass.remove(el); dressed.delete(el); }
    for (const [el, look] of now) if (!dressed.has(el)) { glass.add(el, look); dressed.add(el); }
  }
  function sync() {
    const next = wanted();
    if (next === shown) return;
    shown = next;
    stop();
    if (next) void start(next);
  }
  new MutationObserver(() => { sync(); dress(); }).observe(host, { attributes: true, subtree: true, attributeFilter: ['class'] });
  new MutationObserver(sync).observe(page, { attributes: true, attributeFilter: ['data-liquid-glass'] });
  if (eye) new MutationObserver(sync).observe(eye, { attributes: true, attributeFilter: ['data-odin-eye'] });
  still.addEventListener('change', sync);
  new ResizeObserver(sync).observe(plate); // opened, turned, or the chat key took a row: the plate may no longer fit
  sync();
}

for (const id of ['equipment', 'inventory']) {
  const host = globalThis.document?.getElementById(id);
  if (host) mountLiquidPage(host, [['.lg-panel', 'panel'], ['.equip-slot.equipped .gear-box, .gear-seg, .gear-stats', 'field'], ['.gear-drop', 'seg']]);
}
