/* G8L-212 in-window map zoom for the minimap and the 彩虹橋 grid map only.
 * The page viewport stays locked; each map zooms and pans inside its own window.
 * Fit (scale 1) is the minimum, 3x the maximum; pan never exposes the window behind the map. */
(function(root) {
  'use strict';
  const MAX_SCALE = 3, STEP = 1.5, TAP_MS = 300, TAP_PX = 24, DRAG_PX = 6;
  const clamp = (v, lo, hi) => Math.min(hi, Math.max(lo, v));
  // Shared with the 彩虹橋 cells, which wait this window before acting on a single tap.
  const isDoubleTap = (last, event) => !!last && event.timeStamp - last.t < TAP_MS &&
    Math.hypot(event.clientX - last.x, event.clientY - last.y) < TAP_PX;
  // Pure state: scale s with translate (x, y) applied as translate(x,y) scale(s), origin 0 0,
  // to content of layout size w x h. Bounds keep the scaled content covering its fit box.
  function createModel({max = MAX_SCALE} = {}) {
    let w = 0, h = 0, s = 1, x = 0, y = 0;
    const bound = () => {
      s = clamp(s, 1, max);
      x = clamp(x, w * (1 - s), 0);
      y = clamp(y, h * (1 - s), 0);
    };
    const model = {
      get state() { return {scale: s, x, y, width: w, height: h}; },
      setSize(width, height) {
        const changed = width !== w || height !== h;
        w = Math.max(0, Number(width) || 0); h = Math.max(0, Number(height) || 0);
        if (changed) model.reset();
      },
      reset() { s = 1; x = 0; y = 0; },
      // Zoom by factor keeping content point under (px, py) fixed; px/py are relative to the fit box.
      zoomAt(factor, px = w / 2, py = h / 2) {
        const next = clamp(s * factor, 1, max), cx = (px - x) / s, cy = (py - y) / s;
        s = next; x = px - cx * s; y = py - cy * s; bound();
      },
      zoomIn() { model.zoomAt(STEP); },
      zoomOut() { model.zoomAt(1 / STEP); },
      panBy(dx, dy) { x += dx; y += dy; bound(); },
      toggleAt(px, py) { if (s > 1) model.reset(); else model.zoomAt(2, px, py); },
    };
    return model;
  }
  // onGesture: called when a drag, pinch or double tap is recognized, so deferred tap actions
  // under the map (the 彩虹橋 cell panel) can be cancelled.
  function attach({viewport, content, label = '地圖', onGesture = () => {}}) {
    const model = createModel(), doc = viewport.ownerDocument;
    const apply = () => {
      const {scale, x, y} = model.state;
      content.style.transform = scale === 1 ? '' : `translate(${x}px, ${y}px) scale(${scale})`;
      viewport.dataset.mapZoom = scale.toFixed(2);
    };
    const run = fn => (...args) => { fn(...args); apply(); };
    const controls = doc.createElement('div');
    controls.className = 'map-zoom-controls';
    for (const [text, aria, fn] of [['+', '放大', model.zoomIn], ['−', '縮小', model.zoomOut], ['⟲', '重設', model.reset]]) {
      const b = doc.createElement('button');
      b.type = 'button'; b.textContent = text; b.setAttribute('aria-label', `${label}${aria}`);
      b.addEventListener('click', event => { event.stopPropagation(); sync(); run(fn)(); });
      controls.append(b);
    }
    viewport.classList.add('map-zoom-viewport');
    content.classList.add('map-zoom-content');
    viewport.append(controls);
    // Points relative to the content fit box (its untransformed layout box).
    const local = (clientX, clientY) => {
      const r = content.getBoundingClientRect(), {x, y} = model.state;
      return [clientX - (r.left - x), clientY - (r.top - y)];
    };
    const sync = () => model.setSize(content.offsetWidth, content.offsetHeight);
    // Hidden (closed window) or resized: return to fit, so reopening always starts at fit.
    if (typeof ResizeObserver === 'function') {
      const observer = new ResizeObserver(run(sync));
      observer.observe(viewport); observer.observe(content);
    }
    const pointers = new Map();
    let moved = false, pinch = 0, lastTap = null;
    const ptsMid = () => { const [a, b] = [...pointers.values()]; return [(a.x + b.x) / 2, (a.y + b.y) / 2, Math.hypot(a.x - b.x, a.y - b.y)]; };
    viewport.addEventListener('pointerdown', event => {
      if (event.target.closest('.map-zoom-controls')) return;
      sync();
      pointers.set(event.pointerId, {x: event.clientX, y: event.clientY, x0: event.clientX, y0: event.clientY});
      if (pointers.size === 1) moved = false;
      if (pointers.size === 2) pinch = ptsMid()[2];
    });
    viewport.addEventListener('pointermove', event => {
      const p = pointers.get(event.pointerId);
      if (!p) return;
      if (pointers.size === 2) {
        const [mx0, my0] = ptsMid();
        p.x = event.clientX; p.y = event.clientY;
        const [mx, my, dist] = ptsMid();
        if (pinch > 0 && dist > 0) model.zoomAt(dist / pinch, ...local(mx, my));
        model.panBy(mx - mx0, my - my0);
        if (!moved) onGesture();
        pinch = dist; moved = true; apply();
        return;
      }
      const dx = event.clientX - p.x, dy = event.clientY - p.y;
      p.x = event.clientX; p.y = event.clientY;
      if (!moved && Math.hypot(p.x - p.x0, p.y - p.y0) < DRAG_PX) return;
      if (!moved) { viewport.setPointerCapture?.(event.pointerId); onGesture(); }
      moved = true;
      model.panBy(dx, dy); apply();
    });
    const end = event => {
      if (!pointers.delete(event.pointerId)) return;
      if (pointers.size < 2) pinch = 0;
    };
    for (const type of ['pointerup', 'pointercancel']) viewport.addEventListener(type, end);
    // Taps are read from clicks (capture, before any region button). A drag never activates the
    // button under it; a double tap is consumed here and onGesture cancels a deferred single tap.
    viewport.addEventListener('click', event => {
      if (event.target.closest('.map-zoom-controls')) return;
      if (moved) { event.preventDefault(); event.stopPropagation(); moved = false; lastTap = null; return; }
      if (!event.detail) return; // keyboard activation is not a tap
      if (isDoubleTap(lastTap, event)) {
        event.stopPropagation(); lastTap = null; onGesture(); sync(); model.toggleAt(...local(event.clientX, event.clientY)); apply();
      } else lastTap = {t: event.timeStamp, x: event.clientX, y: event.clientY};
    }, true);
    viewport.addEventListener('wheel', event => {
      event.preventDefault(); sync();
      model.zoomAt(event.deltaY < 0 ? 1.2 : 1 / 1.2, ...local(event.clientX, event.clientY)); apply();
    }, {passive: false});
    const api = {model, reset: run(model.reset), zoomIn: run(model.zoomIn), zoomOut: run(model.zoomOut)};
    sync(); apply();
    return api;
  }
  const api = {MAX_SCALE, STEP, TAP_MS, isDoubleTap, createModel, attach};
  root.MapZoom = api;
  if (typeof module !== 'undefined' && module.exports) module.exports = api;
})(globalThis);
