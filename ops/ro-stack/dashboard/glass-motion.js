// G8L-211 glass motion, batch 2 (12/08 user: Kites Motion prompts 7-19, licensed to this project; spec E:/codex-task-data/g211-ui-motion/KITES-PROMPTS.md).
// The small script half of glass-motion.css: no dependency, nothing running at rest, no game state of its own. Values and moments stay with the modules
// that own them; this file only draws them:
//  - marked elements (data-gm-flow, data-gm-bar, data-gm-hp in index.html) are watched with a MutationObserver: it runs only when a module writes a new
//    value (the way Legacy redraws a gauge only when its packet arrives, BasicInfo.js update), so a resting screen costs nothing;
//  - one-shot moments are called by the module that already shows that moment: globalThis.glassMotion?.island / levelUp / dust / flood.
// Every motion ends: finite CSS animations; a canvas loop stops when its particles are gone; the toast queue is bounded (oldest dropped and counted).
// prefers-reduced-motion: no movement, plain swaps (the CSS drops transforms; canvases are not drawn).
(() => {
  'use strict';
  const doc = globalThis.document;
  if (!doc) return;
  const reduced = () => globalThis.matchMedia?.('(prefers-reduced-motion: reduce)').matches === true;
  const make = (tag, cls, text) => { const el = doc.createElement(tag); if (cls) el.className = cls; if (text !== undefined) el.textContent = text; return el; };
  const SVG = 'http://www.w3.org/2000/svg';
  const svg = (box, inner, cls) => { const el = doc.createElementNS(SVG, 'svg'); el.setAttribute('viewBox', box); el.setAttribute('aria-hidden', 'true'); if (cls) el.setAttribute('class', cls); el.innerHTML = inner; return el; };

  // 9 數字滾輪: each digit is a 0-9 wheel (glass-motion.css .gm-digit) at translateY(-digit x 10%); runs of other glyphs (, . % K M / — "Lv ") are
  // plain boxes. The owner writes textContent (which replaces whatever was there); the observer then redraws it as boxes, each digit carrying the
  // digit that stood in the same place before (--d0, matched from the right: units under units), and @starting-style turns the wheel from that one
  // to the new one. A digit with nothing before it (the number grew) grows in from 0 width. The text stays the element's own: every box holds
  // its glyph, so textContent is exactly the value written (what top-bar.mjs set() compares).
  // The glyphs sit in one wrapper (gm-n): a flex chip (top bar) sees one item, as it saw one text run. Own tag names: no page rule for span or b
  // reaches them, so each glyph keeps the width it had as plain text. The wrapper is hidden from screen readers (a run of inline blocks would be
  // read "1 , 2 3 4"); the whole value is read from the element's visually hidden ::after (content: attr(data-gm-text)), not part of textContent.
  const flows = new WeakMap(); // element -> the value drawn last
  const tokens = value => value.match(/\d|\D+/g) ?? []; // one box per digit, one per run of other glyphs (letters keep their kerning)
  function flow(el, text) {
    const value = String(text ?? ''), before = flows.get(el), now = tokens(value), was = before === undefined ? now : tokens(before);
    flows.set(el, value);
    el.dataset.gmText = value;
    const box = make('gm-n', 'gm-flow');
    box.setAttribute('aria-hidden', 'true');
    now.forEach((c, i) => {
      const digit = /^\d$/.test(c), span = make(digit ? 'gm-d' : 'gm-s', digit ? 'gm-digit' : 'gm-sym', c), old = was[was.length - now.length + i];
      if (digit) { span.style.setProperty('--d', c); if (/^\d$/.test(old ?? '')) span.style.setProperty('--d0', old); }
      if (old === undefined) span.classList.add('gm-grow');
      box.append(span);
    });
    el.replaceChildren(box);
  }

  // 16 (low HP half): the top bar's HP percent (top-bar.mjs wholePercent) under the project's own hpLow 30 % (odin-immersive.mjs:94) marks <html>;
  // the CSS edge light reads it. A dash (unknown, logged out) clears it.
  function hp(text) {
    const m = /^(\d+)%$/.exec(text.trim()), root = doc.documentElement;
    const ratio = m ? Number(m[1]) / 100 : NaN;
    if (ratio < 0.3) { root.dataset.gmHpLow = ''; root.style.setProperty('--gm-hp', String(ratio)); }
    else { delete root.dataset.gmHpLow; root.style.removeProperty('--gm-hp'); }
  }

  // 14 有生命的進度條: a bar's width is written by its module (top-bar.mjs render, app.js status); the CSS springs it there and the leading edge's
  // texture plays once: data-gm-live swaps a / b (two identical keyframes), which restarts the one-shot without a reflow.
  const watched = new MutationObserver(records => {
    const seen = new Set();
    for (const r of records) {
      const node = r.target.nodeType === 1 ? r.target : r.target.parentElement;
      const el = node?.closest('[data-gm-flow], [data-gm-bar]');
      if (!el || seen.has(el)) continue;
      seen.add(el);
      if (el.hasAttribute('data-gm-bar')) {
        if (!reduced()) el.dataset.gmLive = el.dataset.gmLive === 'a' ? 'b' : 'a'; // only a changed style attribute is a record: the same width again is none
        continue;
      }
      const text = el.textContent;
      flow(el, text);
      if (el.hasAttribute('data-gm-hp')) hp(text);
    }
    watched.takeRecords(); // the records of our own redraws
  });
  function watch(root = doc) {
    for (const el of root.querySelectorAll('[data-gm-flow]')) {
      flow(el, el.textContent);
      if (el.hasAttribute('data-gm-hp')) hp(el.textContent);
      watched.observe(el, { childList: true, characterData: true, subtree: true });
    }
    for (const el of root.querySelectorAll('[data-gm-bar]')) watched.observe(el, { attributes: true, attributeFilter: ['style'] });
  }

  // 7 獎盃爆出: a trophy that pops in with 20 confetti bits and turning rays (CSS); 8 reuses the confetti.
  const CONFETTI = ['#ffd36b', '#ff7ad9', '#7dd3ff', '#8dff9e', '#ffffff'];
  function confetti(count = 20, reach = 34) {
    const box = make('span', 'gm-confetti');
    box.setAttribute('aria-hidden', 'true');
    for (let i = 0; i < count; i++) {
      const bit = make('i'), a = (i / count) * Math.PI * 2 + Math.random() * 0.4, d = reach * (0.6 + Math.random() * 0.6);
      bit.style.cssText = `--c:${CONFETTI[i % CONFETTI.length]};--x:${(Math.cos(a) * d).toFixed(1)}px;--y:${(Math.sin(a) * d + 8).toFixed(1)}px;--r:${Math.round(Math.random() * 540 - 270)}deg;--t:${Math.round(Math.random() * 80)}ms`;
      box.append(bit);
    }
    return box;
  }
  function trophy() {
    const box = make('span', 'gm-trophy');
    box.append(svg('0 0 24 24', '<path fill="currentColor" d="M7 3h10v2h3v3a4 4 0 0 1-4 4h-.3A5 5 0 0 1 13 14.9V18h3v3H8v-3h3v-3.1A5 5 0 0 1 8.3 12H8a4 4 0 0 1-4-4V5h3V3Zm0 4H6v1a2 2 0 0 0 1 1.7V7Zm10 0v2.7A2 2 0 0 0 18 8V7h-1Z"/>'));
    if (!reduced()) box.append(confetti());
    return box;
  }

  // 11 動態島通知: one capsule at a time at the top, like Legacy's ItemObtain (one centred box on top, ItemObtain.js:60 _life, a new one restarts it).
  // Unlike ItemObtain (a new item replaces the shown one) the prompt queues them; the queue is bounded (3 waiting, the oldest dropped and counted).
  const queue = [];
  let showing = null, dropped = 0;
  const HOLD_MS = 2000, QUEUE_MAX = 3;
  function island({ title = '', text = '', icon = null, tone = '' } = {}) {
    queue.push({ title, text, icon, tone });
    while (queue.length > QUEUE_MAX) { queue.shift(); dropped++; }
    if (!showing) next();
  }
  function next() {
    const item = queue.shift();
    if (!item) { showing = null; return; }
    const el = make('div', 'gm-island');
    el.setAttribute('role', 'status');
    if (item.tone) el.style.setProperty('--gm-island-tone', item.tone);
    if (item.icon === 'trophy') el.append(trophy());
    el.append(make('b', 'gm-island-title', item.title), make('span', 'gm-island-text', item.text));
    showing = el;
    doc.body.append(el);
    setTimeout(() => {
      if (reduced()) { el.remove(); next(); return; }
      el.classList.add('gm-out');
      el.addEventListener('animationend', event => { if (event.target === el) { el.remove(); next(); } });
    }, HOLD_MS + 600);
  }
  // The level-up moment app.js already has (the [升級] log row that plays the level-up sound). The job level is not shown to players (user 12/24).
  function levelUp(text) {
    const m = /\[升級\]\s*人物等級\s*(\d+)/.exec(String(text ?? ''));
    if (m) island({ title: '升級！', text: `等級 ${m[1]}`, icon: 'trophy' });
  }

  // 8 成就徽章亮起 (demo): several badges light one after another, 120 ms apart (CSS --i).
  function badges(list) {
    [...list].forEach((badge, i) => {
      badge.style.setProperty('--i', String(i));
      badge.classList.add('gm-unlock');
      if (!reduced()) { const bits = confetti(14, 46); bits.style.setProperty('--t', `${i * 120 + 700}ms`); for (const bit of bits.children) bit.style.setProperty('--t', `${i * 120 + 700}ms`); badge.append(bits); }
    });
  }

  // 15 全像卡片: a finger drag leans the card (up to 15 deg) and moves the foil and the glare; letting go springs it flat. The phone's tilt does the
  // same once a card has been touched (iOS asks permission on that touch); the listener leaves when no card is left on the page.
  const HOLO = '.csr-show-card, [data-gm-holo]';
  function lean(card, nx, ny) {
    const x = Math.max(-1, Math.min(1, nx)), y = Math.max(-1, Math.min(1, ny)), mag = Math.min(1, Math.hypot(x, y));
    card.style.setProperty('--gm-tilt', mag ? `${(-y).toFixed(3)} ${x.toFixed(3)} 0 ${(mag * 15).toFixed(2)}deg` : '0 0 1 0deg');
    card.style.setProperty('--gm-px', `${(50 + x * 40).toFixed(1)}%`);
    card.style.setProperty('--gm-py', `${(50 + y * 40).toFixed(1)}%`);
    card.style.setProperty('--gm-ang', `${(x * 60).toFixed(1)}deg`);
  }
  let gyroOn = false, gyroBase = null, gyroLast = '';
  function gyro(event) {
    const cards = [...doc.querySelectorAll(HOLO)].filter(c => !c.classList.contains('gm-held'));
    if (!doc.querySelector(HOLO)) { globalThis.removeEventListener('deviceorientation', gyro); gyroOn = false; gyroBase = null; return; }
    if (event.beta === null || event.gamma === null) return;
    gyroBase ??= { b: event.beta, g: event.gamma };
    const nx = (event.gamma - gyroBase.g) / 30, ny = (event.beta - gyroBase.b) / 30, key = `${nx.toFixed(2)},${ny.toFixed(2)}`;
    if (key === gyroLast) return; // small jitter does not redraw
    gyroLast = key;
    for (const card of cards) lean(card, nx, ny);
  }
  doc.addEventListener('pointerdown', event => {
    const card = event.target.closest?.(HOLO);
    if (!card) return; // reduced motion: the CSS keeps it flat
    lean(card, 0, 0);
    card.classList.add('gm-held');
    const r = card.getBoundingClientRect(); // taken flat, at the touch: a leaned card's projected box grows and drifts
    const move = e => lean(card, ((e.clientX - r.left) / r.width) * 2 - 1, ((e.clientY - r.top) / r.height) * 2 - 1);
    const end = () => { card.classList.remove('gm-held'); lean(card, 0, 0); doc.removeEventListener('pointermove', move); doc.removeEventListener('pointerup', end); doc.removeEventListener('pointercancel', end); };
    move(event);
    doc.addEventListener('pointermove', move);
    doc.addEventListener('pointerup', end);
    doc.addEventListener('pointercancel', end);
    if (!gyroOn && 'DeviceOrientationEvent' in globalThis) {
      gyroOn = true;
      const ask = globalThis.DeviceOrientationEvent.requestPermission;
      Promise.resolve(typeof ask === 'function' ? ask() : 'granted').then(r => { if (r === 'granted') globalThis.addEventListener('deviceorientation', gyro); else gyroOn = false; }, () => { gyroOn = false; });
    }
  });

  // 17 浮動按鈕展開 (demo): the key only flips aria-expanded; a tap on the veil, Esc, or the x folds it. The CSS draws the rest.
  function fab(root) {
    const key = root.querySelector('.gm-fab-key'), veil = root.querySelector('.gm-fab-veil');
    const set = open => key.setAttribute('aria-expanded', String(open));
    key.addEventListener('click', () => set(key.getAttribute('aria-expanded') !== 'true'));
    veil?.addEventListener('click', () => set(false));
    root.addEventListener('keydown', event => { if (event.key === 'Escape') { set(false); key.focus(); } });
    for (const item of root.querySelectorAll('.gm-fab-item')) item.addEventListener('click', () => set(false));
  }

  // 18 化成灰: the card turns to 2 x 2 px dust, left to right (delay 0-0.5 s by x), drifting up and right with a little turbulence, fading as it goes,
  // 1.2 s in all. A page cannot read DOM back as pixels without a library, so the snapshot is taken from layout at the moment of the call (before
  // the owner hides the card): every 6 px the colour of what covers that point (its background, or the first colour of a gradient), and real pixels
  // where the card shows an <img>. Grains are written straight into an ImageData (tens of thousands stay cheap); the canvas goes when they are gone.
  const RGB = /rgba?\(\s*([\d.]+)[\s,]+([\d.]+)[\s,]+([\d.]+)(?:[\s,/]+([\d.]+%?))?/;
  const pack = (r, g, b, a = 255) => ((a << 24) | (b << 16) | (g << 8) | r) >>> 0; // ImageData is RGBA bytes: little-endian words
  function paint(value) {
    const m = RGB.exec(value ?? '');
    if (!m) return 0;
    const a = m[4] === undefined ? 1 : m[4].endsWith('%') ? parseFloat(m[4]) / 100 : Number(m[4]);
    return a < 0.1 ? 0 : pack(+m[1] | 0, +m[2] | 0, +m[3] | 0);
  }
  function snapshot(el, rect) {
    const CELL = 6, cols = Math.ceil(rect.width / CELL), rows = Math.ceil(rect.height / CELL), grid = new Uint32Array(cols * rows), seen = new Map();
    const fill = node => {
      if (seen.has(node)) return seen.get(node);
      const s = getComputedStyle(node);
      const c = paint(s.backgroundColor) || paint(s.backgroundImage) || (node === el || !node.parentElement ? pack(216, 216, 216) : fill(node.parentElement));
      seen.set(node, c);
      return c;
    };
    for (let r = 0; r < rows; r++) for (let c = 0; c < cols; c++) {
      let node = doc.elementFromPoint(rect.left + c * CELL + CELL / 2, rect.top + r * CELL + CELL / 2);
      if (!node || !el.contains(node)) node = el;
      grid[r * cols + c] = fill(node);
    }
    for (const img of el.querySelectorAll('img')) { // real pixels for pictures (same-origin; a tainted one keeps its box colour)
      if (!img.complete || !img.naturalWidth) continue;
      try {
        const box = img.getBoundingClientRect(), cv = make('canvas'), w = Math.max(1, Math.ceil(box.width / CELL)), h = Math.max(1, Math.ceil(box.height / CELL));
        cv.width = w; cv.height = h; const g = cv.getContext('2d'); g.drawImage(img, 0, 0, w, h);
        const data = g.getImageData(0, 0, w, h).data;
        for (let y = 0; y < h; y++) for (let x = 0; x < w; x++) {
          const i = (y * w + x) * 4, c = Math.floor((box.left - rect.left) / CELL) + x, r = Math.floor((box.top - rect.top) / CELL) + y;
          if (data[i + 3] > 20 && c >= 0 && c < cols && r >= 0 && r < rows) grid[r * cols + c] = pack(data[i], data[i + 1], data[i + 2]);
        }
      } catch { /* cross-origin: keep the layout colour */ }
    }
    return { grid, cols, CELL };
  }
  function dust(el) {
    if (!el || reduced()) return false;
    const rect = el.getBoundingClientRect();
    if (!rect.width || !rect.height) return false;
    const { grid, cols, CELL } = snapshot(el, rect), W = Math.ceil(rect.width), H = Math.ceil(rect.height);
    const n = Math.ceil(W / 2) * Math.ceil(H / 2), gx = new Float32Array(n), gy = new Float32Array(n), gc = new Uint32Array(n), gd = new Float32Array(n), vx = new Float32Array(n), vy = new Float32Array(n), ph = new Float32Array(n);
    let i = 0;
    for (let y = 0; y < H; y += 2) for (let x = 0; x < W; x += 2, i++) {
      gx[i] = rect.left + x; gy[i] = rect.top + y; gc[i] = grid[((y / CELL) | 0) * cols + ((x / CELL) | 0)];
      gd[i] = (x / W) * 500; vx[i] = 40 + Math.random() * 70; vy[i] = -(30 + Math.random() * 80); ph[i] = Math.random() * 6.28;
    }
    const canvas = make('canvas', 'gm-overlay-canvas'), vw = innerWidth, vh = innerHeight;
    canvas.width = vw; canvas.height = vh; canvas.setAttribute('aria-hidden', 'true');
    const g = canvas.getContext('2d');
    if (!g) return false;
    const image = g.createImageData(vw, vh), px = new Uint32Array(image.data.buffer);
    doc.body.append(canvas);
    const t0 = performance.now();
    const frame = now => {
      const t = now - t0;
      if (t > 1200) { canvas.remove(); return; }
      px.fill(0);
      for (let k = 0; k < n; k++) {
        const c = gc[k]; if (!c) continue;
        const p = (t - gd[k]) / 700; if (p >= 1) continue;
        let x = gx[k], y = gy[k], a = 255;
        if (p > 0) { const e = p * p; x += vx[k] * e + Math.sin(ph[k] + p * 9) * 4; y += vy[k] * e; a = (255 * (1 - p)) | 0; }
        const xi = x | 0, yi = y | 0, size = p > 0.5 ? 1 : 2, word = ((c & 0x00ffffff) | (a << 24)) >>> 0;
        for (let dy = 0; dy < size; dy++) { const row = yi + dy; if (row < 0 || row >= vh) continue; for (let dx = 0; dx < size; dx++) { const col = xi + dx; if (col >= 0 && col < vw) px[row * vw + col] = word; } }
      }
      g.putImageData(image, 0, 0);
      requestAnimationFrame(frame);
    };
    requestAnimationFrame(frame);
    return true;
  }

  // 12 長按確認 (demo): hold 2 s to fill; about 200 twinkling grains (white to mint), brightest at the leading edge; let go early and it drains in
  // 300 ms; done: white flash, a tick and 1 -> 1.04 -> 1, then onCommit. A buzz every 25 % where the phone can (navigator.vibrate). Keyboard: hold
  // Space or Enter. Reduced motion: the fill only.
  function hold(button, onCommit, { ms = 2000 } = {}) {
    const label = button.querySelector('span') ?? button.appendChild(make('span', '', button.textContent));
    const text = label.textContent, canvas = make('canvas');
    canvas.setAttribute('aria-hidden', 'true');
    button.prepend(canvas);
    const grains = Array.from({ length: 200 }, () => ({ x: Math.random(), y: Math.random(), p: Math.random() * 6.28 }));
    let p = 0, down = false, last = 0, raf = 0, buzz = 0;
    const draw = () => {
      const w = button.clientWidth, h = button.clientHeight, dpr = Math.min(2, globalThis.devicePixelRatio || 1);
      if (canvas.width !== Math.round(w * dpr)) { canvas.width = Math.round(w * dpr); canvas.height = Math.round(h * dpr); }
      const g = canvas.getContext('2d'); g.setTransform(dpr, 0, 0, dpr, 0, 0); g.clearRect(0, 0, w, h);
      const edge = p * w, fill = g.createLinearGradient(0, 0, Math.max(1, edge), 0);
      fill.addColorStop(0, 'rgb(47 216 164 / 35%)'); fill.addColorStop(1, 'rgb(255 255 255 / 55%)');
      g.fillStyle = fill; g.fillRect(0, 0, edge, h);
      if (reduced()) return;
      for (const s of grains) {
        const x = s.x * w; if (x > edge) continue;
        const near = 1 - Math.min(1, (edge - x) / 40), tw = 0.5 + 0.5 * Math.sin(s.p + last / 90);
        g.globalAlpha = Math.min(1, 0.25 + near * 0.75) * tw; g.fillStyle = near > 0.5 ? '#ffffff' : '#9ff5d6';
        g.fillRect(x, s.y * h, 1.6 + near * 1.4, 1.6 + near * 1.4);
      }
      g.globalAlpha = 1;
    };
    const tick = now => {
      const dt = last ? now - last : 16; last = now;
      p = Math.max(0, Math.min(1, p + (down ? dt / ms : -dt / 300)));
      const q = Math.floor(p * 4);
      if (down && q > buzz) { buzz = q; globalThis.navigator?.vibrate?.(12); }
      draw();
      if (down && p >= 1) { finish(); return; }
      if (down || p > 0) raf = requestAnimationFrame(tick); else { raf = 0; last = 0; }
    };
    const finish = () => {
      down = false; raf = 0; last = 0; p = 0; draw(); // a new commit needs a new press
      label.textContent = '✓'; button.classList.add('gm-done');
      button.addEventListener('animationend', () => { button.classList.remove('gm-done'); label.textContent = text; }, { once: true });
      onCommit?.();
    };
    const start = () => { if (down || button.disabled) return; down = true; buzz = 0; if (!raf) raf = requestAnimationFrame(tick); };
    const stop = () => { down = false; };
    button.addEventListener('pointerdown', event => { button.setPointerCapture?.(event.pointerId); start(); });
    for (const type of ['pointerup', 'pointercancel', 'lostpointercapture']) button.addEventListener(type, stop);
    button.addEventListener('keydown', event => { if (event.key === ' ' || event.key === 'Enter') { event.preventDefault(); start(); } }); // key repeat: start() ignores a press already down
    button.addEventListener('keyup', event => { if (event.key === ' ' || event.key === 'Enter') stop(); });
    button.addEventListener('click', event => event.preventDefault()); // a tap alone commits nothing
  }

  // 19 液體淹滿: liquid floods up from the bottom in a wave, turns black, two wavy ribbons sweep, little RO things drift (star, apple, poring), the
  // title springs in at the centre; 1.5 s later it all fades. Over everything, taking no taps.
  const ICONS = [
    '<path fill="#ffd84d" d="M12 2.5l2.9 6 6.6.8-4.9 4.5 1.3 6.5L12 17l-5.9 3.3 1.3-6.5L2.5 9.3l6.6-.8z"/>', // star
    '<path fill="#e8433a" d="M12 7c-1-1.6-4.6-2.2-6.3.4-1.9 2.8-.6 8.4 2.4 11 1.5 1.3 2.7.9 3.9.4 1.2.5 2.4.9 3.9-.4 3-2.6 4.3-8.2 2.4-11C16.6 4.8 13 5.4 12 7z"/><path fill="#4caf50" d="M12 7c.2-2 1.3-3.6 3.3-4.3-.2 2-1.3 3.6-3.3 4.3z"/>', // apple
    '<path fill="#ff9ec7" d="M12 5c4.8 0 9 4.6 9 9.4C21 18 17 20 12 20s-9-2-9-5.6C3 9.6 7.2 5 12 5z"/><circle cx="9" cy="13" r="1.1" fill="#3a1a2a"/><circle cx="15" cy="13" r="1.1" fill="#3a1a2a"/><path d="M10.5 16q1.5 1.2 3 0" stroke="#3a1a2a" fill="none" stroke-width=".9"/>', // poring
  ];
  function flood(title) {
    const box = make('div', 'gm-flood');
    box.setAttribute('aria-hidden', 'true'); // the owning module's own status text announces the result
    if (reduced()) box.classList.add('gm-still');
    box.append(make('div', 'gm-flood-water'));
    for (const cls of ['gm-flood-ribbon gm-a', 'gm-flood-ribbon gm-b'])
      box.append(svg('0 0 400 40', '<path d="M0 20 Q50 0 100 20 T200 20 T300 20 T400 20" fill="none" stroke="url(#gmrb)" stroke-width="6" stroke-linecap="round"/><defs><linearGradient id="gmrb"><stop offset="0" stop-color="#ff7ad9"/><stop offset=".5" stop-color="#7dd3ff"/><stop offset="1" stop-color="#ffd36b"/></linearGradient></defs>', cls));
    for (let i = 0; i < 9; i++) {
      const icon = svg('0 0 24 24', ICONS[i % ICONS.length], 'gm-flood-icon');
      icon.style.cssText = `left:${8 + ((i * 37) % 84)}%;top:${12 + ((i * 53) % 76)}%;--t:${900 + i * 90}ms`;
      box.append(icon);
    }
    box.append(make('b', 'gm-flood-title', title));
    doc.body.append(box);
    setTimeout(() => {
      box.classList.add('gm-out');
      box.addEventListener('animationend', event => { if (event.target === box) box.remove(); });
      if (reduced()) box.remove();
    }, 2400);
  }

  watch();
  globalThis.glassMotion = Object.freeze({ flow, island, levelUp, badges, fab, hold, dust, flood, watch, get dropped() { return dropped; } });
})();
