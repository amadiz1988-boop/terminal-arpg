// G8L-211 explore minimap (12/05 user): while the Odin eye is fully open, Legacy's MiniMap sits in the game screen's top-left corner, and folds.
// Upstream: roBrowserLegacy UI/Components/MiniMap/MiniMapCommon.js. It is a 128x128 canvas (MiniMap/MiniMap.html:4) with + / - buttons (:2-3);
// zoom steps _zoomFactor [1, 10, 6, 3, 2] kept in Preferences (MiniMapCommon.js:63-70, :135, :405-408); the map's own picture
// (data/texture/<interface>/map/<map>.bmp, :217-229) loaded once per map; each Renderer frame (:209 Renderer.render(render)) draws it over the map's
// cell size (Altitude.width/height, :458-472) and the hero's arrow at Session.Entity.position turned by (direction + 4) * 45 deg (:538-561).
// Here: the stage hands that frame (odin-rbl-stage.mjs minimap), the picture is the deployed minimap library (/ro/client/minimaps, original-minimap.js,
// the LOG minimap's own), and the canvas is the page's, never Legacy's: the photo and the video take Legacy's canvas only, so they never hold it.
// Not in Legacy: the fold button (12/05 user) and the corner (Legacy's MiniMap.css:1-4 is top-right; the user asked for top-left).
export const ZOOM_FACTOR = Object.freeze([1, 10, 6, 3, 2]); // MiniMapCommon.js:135
export const STORAGE_KEY = 'ghost-island.explore-minimap.v1';
const SIZE = 128, ZOOM_SIZE = 20; // MiniMapCommon.js:439, :478

const MARKUP = `<canvas class="odin-minimap-map" width="${SIZE}" height="${SIZE}"></canvas>
<button type="button" class="odin-minimap-plus" aria-label="小地圖放大">+</button><button type="button" class="odin-minimap-minus" aria-label="小地圖縮小">−</button>
<button type="button" class="odin-minimap-fold" aria-label="收起小地圖" aria-expanded="true"></button>`;

function readStored(storage) {
  try {
    const v = JSON.parse(storage?.getItem?.(STORAGE_KEY) ?? 'null');
    return { folded: v?.folded === true, zoom: Number.isInteger(v?.zoom) && v.zoom >= 0 && v.zoom < ZOOM_FACTOR.length ? v.zoom : 0 };
  } catch { return { folded: false, zoom: 0 }; }
}

// The arrow Legacy reads from map/map_arrow.bmp (:146-148) is not in the deployed library: an arrow is drawn pointing north, as the bitmap does,
// so Legacy's rotation applies unchanged: the client's direction 4 is north (Renderer/Entity/Entity.js:303 maps the server's 0 north to 4), (4 + 4) * 45 = 360.
function drawArrow(ctx) {
  ctx.beginPath(); ctx.moveTo(0, -6); ctx.lineTo(5, 5); ctx.lineTo(0, 2); ctx.lineTo(-5, 5); ctx.closePath();
  ctx.fillStyle = '#fff'; ctx.strokeStyle = '#c01818'; ctx.lineWidth = 1.5; ctx.fill(); ctx.stroke();
}

// win: the eye's window (odin-eye.js marks it odin-eye-full and data-odin-eye="open" while fully open); the minimap is shown only then.
// image(map): a promise of the map's picture (null when the library has none). parent: where it sits (the eye's window; mount() moves it).
export function createOdinMinimap({ doc = globalThis.document, win, image = () => Promise.resolve(null), storage = null, parent = win }) {
  const layer = doc.createElement('div');
  layer.className = 'odin-minimap'; layer.hidden = true; layer.innerHTML = MARKUP;
  parent?.append(layer);
  const canvas = layer.querySelector('canvas'), ctx = canvas.getContext('2d'), fold = layer.querySelector('.odin-minimap-fold');
  let { folded, zoom } = readStored(storage), shown = false, map = '', picture = null, marks = null; // marks(map)：全服氣象事件的標示（odin-weather-live.mjs）；沒接＝不畫

  function save() { try { storage?.setItem?.(STORAGE_KEY, JSON.stringify({ folded, zoom })); } catch { /* private mode */ } }
  function paintFold() {
    layer.classList.toggle('is-folded', folded);
    fold.setAttribute('aria-expanded', String(!folded)); fold.setAttribute('aria-label', folded ? '展開小地圖' : '收起小地圖');
  }
  function eyeChanged() {
    shown = win?.classList.contains('odin-eye-full') === true && win.dataset.odinEye === 'open';
    layer.hidden = !shown;
  }
  // MiniMap.setMap (:217-229): the old picture goes at once, the new one is asked for once per map.
  function setMap(name) {
    map = name; picture = null;
    Promise.resolve().then(() => image(name)).then(img => { if (map === name) picture = img ?? null; }, () => {});
  }
  function updateZoom(step) { zoom = Math.max(0, Math.min(ZOOM_FACTOR.length - 1, zoom + step)); save(); } // :405-408
  const press = (selector, fn) => layer.querySelector(selector).addEventListener('click', event => { event.stopPropagation(); fn(); });
  press('.odin-minimap-plus', () => updateZoom(+1));
  press('.odin-minimap-minus', () => updateZoom(-1));
  press('.odin-minimap-fold', () => { folded = !folded; save(); paintFold(); });

  // One Legacy frame: at = { map, x, y, dir, width, height } (Session.Entity.position / direction, Altitude.width / height). MiniMapCommon.js:457-561.
  // Legacy draws all of it every frame (:209). The same numbers give the same picture, so here a frame with none changed leaves the canvas alone (g211-fps-main:
  // redrawing a hero who stands still, and the browser sending that canvas to the screen again, was 6% of a frame's main thread on the PC); once a second it is
  // drawn anyway (AGAIN), for a phone that dropped the canvas while the page was away.
  const AGAIN = 60; let was = [], kept = 0;
  function draw(at) {
    if (!shown || folded || !at?.map) return;
    if (at.map !== map) setMap(at.map);
    const z = ZOOM_FACTOR[zoom], max = Math.max(at.width, at.height) || 1, f = SIZE / max;
    const startX = ((max - at.width) / 2) * f, startY = ((at.height - max) / 2) * f;
    const k = z === 1 || !picture?.width ? 0 : picture.width / SIZE; // Legacy's bitmaps are 512 px (the * 4 of :486-487)
    const sx = ((startX + at.x * f) * k - ZOOM_SIZE * z) | 0, sy = ((startY + SIZE - at.y * f) * k - ZOOM_SIZE * z) | 0;
    const px = z === 1 ? (startX + at.x * f) | 0 : SIZE / 2, py = z === 1 ? (startY + SIZE - at.y * f) | 0 : SIZE / 2; // projectX/Y (:443-455) of the hero
    const now = [picture, sx, sy, px, py, at.dir]; const spots = marks?.(at.map); if (spots) now.push(spots); // sx, sy hold the zoom too (- ZOOM_SIZE * z)
    if (++kept < AGAIN && now.every((v, i) => v === was[i])) return;
    was = now; kept = 0;
    ctx.clearRect(0, 0, SIZE, SIZE);
    if (picture?.width) {
      if (z === 1) ctx.drawImage(picture, 0, 0, SIZE, SIZE);
      else ctx.drawImage(picture, sx, sy, ZOOM_SIZE * z * 2, ZOOM_SIZE * z * 2, 0, 0, SIZE, SIZE);
    }
    if (spots?.length) for (const s of spots) { // 同一個投影；放大時以主角為中心
      const far = z === 1 ? 0 : k * SIZE / (ZOOM_SIZE * z * 2), mx = z === 1 ? startX + s.x * f : px + (s.x - at.x) * f * far, my = z === 1 ? startY + SIZE - s.y * f : py - (s.y - at.y) * f * far;
      ctx.beginPath(); ctx.arc(mx, my, 5, 0, 7); ctx.fillStyle = s.color; ctx.globalAlpha = s.state === 'live' ? 0.95 : 0.55; ctx.fill(); ctx.globalAlpha = 1; ctx.lineWidth = 1.5; ctx.strokeStyle = '#fff'; ctx.setLineDash(s.state === 'soon' ? [2, 2] : []); ctx.stroke(); ctx.setLineDash([]);
    }
    ctx.save(); ctx.translate(px, py); ctx.rotate(((at.dir + 4) * 45 * Math.PI) / 180); drawArrow(ctx); ctx.restore();
  }

  const observer = win ? new doc.defaultView.MutationObserver(eyeChanged) : null;
  observer?.observe(win, { attributes: true, attributeFilter: ['class', 'data-odin-eye'] });
  eyeChanged(); paintFold();

  return {
    draw,
    // The mount point: a full-screen container (g211-odin-fullscreen) takes the minimap with it; null puts it back in the eye's window.
    mount(next) { (next ?? win)?.append(layer); },
    marks(fn) { marks = fn; },
    element: layer,
    state: () => ({ shown, folded, zoom, map }),
    destroy() { observer?.disconnect(); layer.remove(); },
  };
}
