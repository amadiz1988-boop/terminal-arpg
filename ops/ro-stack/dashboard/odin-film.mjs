// G8L-211 沉浸模式 包 1 (DESIGN-CINEMA v3 §3.2-§3.4; p2 R5/R6 layer, made a transparent overlay): what the camera cannot do, drawn in one 2D
// canvas laid over Legacy's while 沉浸模式 is on. Legacy's drawing is not touched and its picture is not copied each frame (p2 copied it, ~2.3 ms):
// the layer is cleared and only its own marks are drawn —
//   槍械        muzzle flash, the round's trace, the case thrown out, the recoil's kick (a few px), per gun type (Legacy draws no shot for a gun's
//               plain attack, only its hit sound: DB/Items/WeaponHitSoundTable.js:32-36; the gun types WeaponType.js:29-33);
//   集中線      lines from the edges to the focus; small on a kill of the long take (by the density), big on an execution's kill;
//   白閃        <= FILM.flashMs on an execution's kill (far under the 3 per second of photosensitivity guidance: executions are >= 4 s apart);
//   狀聲字      a brush word (assets/fonts/*.woff2, OFL, subset; licences third_party/odin-film-fonts/) that pops and shatters; a run of shots makes it bigger;
//   斜切黑邊    bars whose inner edge is a slant: wedge (along the shot), parallelogram (the duel's slash; it can slam shut and open), trapezoid;
//               包 2: iris (four sides; shut closes it to a slit: 天降);
//   速度線      包 2: lines along the blow across the focus (斜劈、順箭), in place of the radial ones;
//   衝擊格      包 2: one or two frames of Legacy's picture as a grey negative (impact frame, 斜劈／剪影／逆光), in place of the white flash;
//   對決半畫面  the screen cut in two on a slant, the hero's face and the foe's (two stills the director shoots in two frames), an energy band
//               along the cut, both names; it bursts on the kill, or slides away when the kill does not come;
//   連殺數      the run's count in a corner, from 5.
// No sway: nothing here moves the camera. The recoil kick is <= COMBO.kickMax px and off with reduced motion or shake().
// Timing: anime.js (vendor/animejs, MIT) stepped by Legacy's own frame (frame() below: engine.update, no loop of its own).
import { animate, engine } from './vendor/animejs/anime-film.mjs';

engine.useDefaultMainLoop = false; // frame() steps it: anime.js starts no requestAnimationFrame of its own
engine.pauseOnDocumentHidden = false;

export const FILM = Object.freeze({
  linesSmallMs: 220, linesBigMs: 420, flashMs: 90, barsInMs: 130, barsOutMs: 180, barsAbortMs: 120, shutMs: 60, reopenMs: 120,
  splitInMs: 120, splitOutMs: 160, countMs: 1200,
  wordPopMs: 170, wordHoldMs: 420, wordShatterMs: 330,
});
// 狀聲字 by the hero's kit (every glyph is in the subset assets/fonts/*-sfx.woff2).
export const WORDS = Object.freeze({ melee: { crit: '劈', kill: '斬' }, gun: { crit: '砰', kill: '轟' }, bow: { crit: '咻', kill: '破' }, magic: { crit: '嗡', kill: '爆' } });
// Per gun type (rAthena W_REVOLVER..W_GRENADE): flash size, the trace (ms on screen, width, pellets and their spread in radians, rounds per blow and
// their gap, an arc for a lobbed grenade), the kick (px), the case (none, brass, a red shell), the words for a plain shot, a critical, a kill.
export const GUNS = Object.freeze({
  handgun: { flash: 26, traceMs: 110, width: 2.2, pellets: 1, spread: 0, rounds: 1, gapMs: 0, kick: 2.5, shell: 'brass', words: { shot: '砰', crit: 'BANG!', kill: '轟' } },
  rifle: { flash: 34, traceMs: 200, width: 1.6, pellets: 1, spread: 0, rounds: 1, gapMs: 0, kick: 4.5, shell: 'brass', words: { shot: '碰', crit: '穿', kill: '轟' } },
  gatling: { flash: 22, traceMs: 80, width: 1.8, pellets: 1, spread: 0.05, rounds: 3, gapMs: 55, kick: 1.4, shell: 'brass', words: { shot: '突', crit: '突突突', kill: '轟' } },
  shotgun: { flash: 40, traceMs: 90, width: 1.6, pellets: 7, spread: 0.16, rounds: 1, gapMs: 0, kick: 6, shell: 'red', words: { shot: '嘭', crit: '碎', kill: '碎' } },
  grenade: { flash: 30, traceMs: 230, width: 3, pellets: 1, spread: 0, rounds: 1, gapMs: 0, kick: 4, shell: null, arc: true, words: { shot: '咚', crit: '爆', kill: '爆' } },
});
// 連段累積 (p2 R6): a run of shots on one foe builds — the speed lines denser, the word bigger — and is never held on a single shot.
export const COMBO = Object.freeze({ cap: 10, linesMs: 220, lines0: 10, linesPer: 6, word0: 54, wordPer: 9, wordGapMs: 180, wordsMax: 3, kickMax: 8, kickTauMs: 70 });
const FACE = '"OdinSfxA", "OdinSfxB", "PingFang TC", "Microsoft JhengHei", serif';
const PLAIN = '"PingFang TC", "Noto Sans TC", "Microsoft JhengHei", sans-serif';
let fontsAsked = false;
function loadFonts(doc) {
  if (fontsAsked || typeof FontFace !== 'function' || !doc?.fonts) return;
  fontsAsked = true;
  for (const [family, file] of [['OdinSfxA', 'zhimangxing-sfx.woff2'], ['OdinSfxB', 'yujiboku-sfx.woff2']]) {
    // The page's own assets/fonts/ (dashboard-static-files): from the page, not this module, which the stage bundle moves (odin-rbl-bundle/).
    const face = new FontFace(family, `url(${new URL(`assets/fonts/${file}`, doc.baseURI)})`);
    doc.fonts.add(face);
    face.load().catch(() => {}); // a word drawn before (or without) it falls back to the system's serif
  }
}
const rng = seed => () => ((seed = (seed * 1664525 + 1013904223) >>> 0) / 4294967296); // a burst's lines are its own, not the frame's
const ease = t => 1 - (1 - t) * (1 - t);
// The bars' polygons (x, y as parts of the width / height; the top bar then the bottom one) at p (0 out .. 1 in), shut (0 .. 1: the bars meet on
// the slant). flip mirrors left / right (the shot's direction on the screen).
export function barPolys(shape, p, { flip = false, shut = 0 } = {}) {
  const fx = x => (flip ? 1 - x : x), e = ease(Math.min(1, Math.max(0, p)));
  if (shape === 'wedge') return [[[fx(0), -0.02], [fx(1), -0.02], [fx(1), 0.17 * e], [fx(0), 0.06 * e]], [[fx(0), 1.02], [fx(1), 1.02], [fx(1), 1 - 0.15 * e], [fx(0), 1 - 0.05 * e]]];
  if (shape === 'para') { // shut: both edges travel to the same slanted line through the middle (y = 0.58 .. 0.42 across)
    const top = [0.08 * e, 0.22 * e], bottom = [1 - 0.22 * e, 1 - 0.08 * e], meet = [0.58, 0.42];
    const t = [0, 1].map(i => top[i] + (meet[i] - top[i]) * shut), b = [0, 1].map(i => bottom[i] + (meet[i] - bottom[i]) * shut);
    return [[[fx(0), -0.02], [fx(1), -0.02], [fx(1), t[1]], [fx(0), t[0]]], [[fx(0), 1.02], [fx(1), 1.02], [fx(1), b[1]], [fx(0), b[0]]]];
  }
  if (shape === 'iris') { // 包 2: a frame on all four sides; shut narrows the window to a slit through the middle (y 0.45 .. 0.55, x 0.2 .. 0.8)
    const t = 0.1 * e + (0.45 - 0.1 * e) * shut, b = 1 - t, l = 0.05 * e + (0.2 - 0.05 * e) * shut, r = 1 - l;
    return [[[0, -0.02], [1, -0.02], [1, t], [0, t]], [[0, 1.02], [1, 1.02], [1, b], [0, b]], [[-0.02, t], [l, t], [l, b], [-0.02, b]], [[1.02, t], [r, t], [r, b], [1.02, b]]];
  }
  return [[[0, -0.02], [1, -0.02], [1, 0.13 * e], [0, 0.13 * e]], [[0, 1.02], [1, 1.02], [1, 1 - 0.1 * e], [0, 1 - 0.1 * e]], [[0, 0], [0.09 * e, 0], [0, 1]], [[1, 0], [1 - 0.09 * e, 0], [1, 1]]]; // trap: a window narrower at the top
}

// source: Legacy's canvas. now(): ms. shake(): the recoil's kick is wanted. reduced(): prefers-reduced-motion.
export function createFilm({ source, doc = globalThis.document, now = () => globalThis.performance.now(), shake = () => true, reduced = () => false }) {
  loadFonts(doc);
  const canvas = doc.createElement('canvas'), ctx = canvas.getContext('2d');
  canvas.className = 'odin-film';
  Object.assign(canvas.style, { position: 'absolute', pointerEvents: 'none', zIndex: '0' });
  const layer = () => { const c = doc.createElement('canvas'); return { c, x: c.getContext('2d') }; };
  const held = layer(), faces = [layer(), layer()];
  const fx = { bars: 0, shut: 0, split: 0, burst: 0 };
  let on = false, W = 0, H = 0, random = rng(7), hold = 0, flashAt = -1e9, count = { n: 0, at: -1e9 };
  let bars = null, split = null, stills = null, kick0 = 0, kickAt = 0, lastShotWord = -1e9;
  const flashes = [], traces = [], shells = [], booms = [], bursts = [], words = [], sparks = [], log = [], t0 = now(), cost = { n: 0, ms: 0 };
  const note = what => { log.push([Math.round(now() - t0), what]); if (log.length > 200) log.shift(); };
  const tween = (target, params) => animate(target, params);

  function sizeLayer() {
    if (W === source.width && H === source.height) return;
    W = canvas.width = held.c.width = source.width; H = canvas.height = held.c.height = source.height;
    for (const f of faces) { f.c.width = W; f.c.height = H; }
  }
  // The layer takes the canvas's box (as the stage's entity overlay does): on top of it and of Legacy's DOM overlays.
  function place() {
    const s = source.style;
    for (const key of ['left', 'top', 'width', 'height', 'clipPath']) if (canvas.style[key] !== s[key]) canvas.style[key] = s[key];
    const after = source.nextSibling?.classList?.contains('entity-overlay') ? source.nextSibling : source;
    if (source.parentNode && after.nextSibling !== canvas) after.after(canvas);
    canvas.hidden = source.hidden;
  }
  const px = v => v * (H / 844); // design units: a 390 x 844 portrait
  const busy = () => flashes.length || traces.length || shells.length || booms.length || bursts.length || words.length || sparks.length || bars || split || hold || now() < flashAt + FILM.flashMs || now() < count.at + FILM.countMs || kick0 > 0.05;

  function lines(at, ms, n = 64, alpha = 1, big = false, dir = null) { bursts.push({ x: at[0], y: at[1], from: now(), ms, n, alpha, big, dir, seed: Math.floor(random() * 1e9) }); if (bursts.length > 8) bursts.shift(); }
  function word(text, at, kind, scale = 1) {
    sizeLayer(); // the first mark may come before the layer has drawn (and sized) once
    const across = Math.max(1, [...text].length * (/^[ -~]+$/.test(text) ? 0.55 : 0.9)); // a word of more than one glyph is wider than tall
    const size = px((kind === 'kill' ? 150 : kind === 'shot' ? 1 : 110) * scale) * Math.min(1, 1.8 / across), g = layer(), pad = size * 0.35;
    g.c.width = Math.ceil(size * across + pad * 2); g.c.height = Math.ceil(size + pad * 2);
    const x = g.x, mid = g.c.height / 2, cx = g.c.width / 2;
    x.font = `${size}px ${FACE}`; x.textAlign = 'center'; x.textBaseline = 'middle'; x.lineJoin = 'round';
    x.strokeStyle = '#fff'; x.lineWidth = size * 0.2; x.strokeText(text, cx, mid);
    x.strokeStyle = '#000'; x.lineWidth = size * 0.08; x.strokeText(text, cx, mid);
    const fill = x.createLinearGradient(0, mid - size / 2, 0, mid + size / 2);
    const [top, bottom] = kind === 'kill' ? ['#ffe14a', '#ff2a12'] : ['#ffffff', '#ffd44a'];
    fill.addColorStop(0, top); fill.addColorStop(1, bottom);
    x.fillStyle = fill; x.fillText(text, cx, mid);
    const side = at[0] > W / 2 ? -1 : 1; // beside the focus, on the side with room
    const spot = [Math.min(W - size * across * 0.55, Math.max(size * across * 0.55, at[0] + side * size * 0.75)), Math.min(H * 0.78, Math.max(H * 0.2, at[1] - size * 0.55))];
    const angles = Array.from({ length: 8 }, () => random() * Math.PI * 2).sort((a, b) => a - b);
    if (kind === 'shot') { // a run's words stand around the foe, a few at most (the oldest goes)
      const shots = words.filter(w => w.shot);
      if (shots.length >= COMBO.wordsMax) words.splice(words.indexOf(shots[0]), 1);
      spot[0] = Math.min(W - size * 0.6, Math.max(size * 0.6, at[0] + (random() - 0.5) * size * 2.2)); spot[1] = Math.max(H * 0.15, at[1] - size * (0.6 + random() * 0.9));
    }
    words.push({ g: g.c, x: spot[0], y: spot[1], rot: (random() < 0.5 ? -1 : 1) * (0.14 + random() * 0.1), from: now(), angles, spin: angles.map(() => (random() - 0.5) * 1.6), shot: kind === 'shot' });
    if (words.length > 6) words.shift();
  }
  const kickNow = () => kick0 * Math.exp(-(now() - kickAt) / COMBO.kickTauMs);
  const path = poly => { ctx.beginPath(); poly.forEach(([x, y], i) => (i ? ctx.lineTo(x, y) : ctx.moveTo(x, y))); ctx.closePath(); };

  // 對決半畫面: the foe's face above the cut, the hero's below (portrait; landscape: left / right); the halves come in from the sides, burst apart
  // along the cut's normal on the kill, or slide out quietly. The cut runs along the hero -> foe direction on the screen (slant).
  function drawSplit() {
    const tall = H >= W, s = split, slide = 1 - fx.split, burst = fx.burst, slant = s.slant;
    const L = tall ? [[0, H * (0.5 + slant)], [W, H * (0.5 - slant)]] : [[W * (0.5 + slant), 0], [W * (0.5 - slant), H]];
    const n = tall ? [0, -1] : [-1, 0];
    const halves = tall ? [[[0, 0], [W, 0], L[1], L[0]], [L[0], L[1], [W, H], [0, H]]] : [[[0, 0], L[0], L[1], [0, H]], [L[0], [W, 0], [W, H], L[1]]];
    const spots = tall ? [[W * 0.5, H * 0.26], [W * 0.5, H * 0.74]] : [[W * 0.25, H * 0.5], [W * 0.75, H * 0.5]];
    const push = 1 + 0.03 * Math.min(1, (now() - s.from) / 1200); // 3 %: the stills' own slow push (2D, not the camera)
    for (const i of [0, 1]) { // slot 0 the foe (top), slot 1 the hero (bottom)
      const sign = i ? -1 : 1, away = burst * H * 0.6;
      const off = [(tall ? -sign * slide * W : 0) + n[0] * sign * away, (tall ? 0 : -sign * slide * H) + n[1] * sign * away];
      const poly = halves[i].map(([x, y]) => [x + off[0], y + off[1]]), at = s.at[i] ?? [W / 2, H / 2], zoom = s.zoom[i] * push, to = [spots[i][0] + off[0], spots[i][1] + off[1]];
      ctx.save(); path(poly); ctx.clip();
      ctx.setTransform(zoom, 0, 0, zoom, to[0] - at[0] * zoom, to[1] - at[1] * zoom);
      ctx.drawImage(faces[i].c, 0, 0, W, H); ctx.restore();
    }
    if (burst >= 1) return;
    const glow = (1 - burst) * Math.min(1, fx.split * 2), [a, b] = L; // the energy band: a white core in a blue glow, a running lightning
    ctx.save(); ctx.lineCap = 'round'; ctx.shadowColor = '#46c8ff'; ctx.shadowBlur = px(18);
    ctx.globalAlpha = glow; ctx.strokeStyle = '#fff'; ctx.lineWidth = px(4 + 36 * burst);
    ctx.beginPath(); ctx.moveTo(...a); ctx.lineTo(...b); ctx.stroke();
    ctx.beginPath(); ctx.lineWidth = px(2.2); ctx.strokeStyle = '#bfefff';
    for (let k = 0; k <= 16; k++) { const u = k / 16, j = k && k < 16 ? (random() - 0.5) * px(22) : 0; const x = a[0] + (b[0] - a[0]) * u + n[0] * j, y = a[1] + (b[1] - a[1]) * u + n[1] * j; if (k) ctx.lineTo(x, y); else ctx.moveTo(x, y); }
    ctx.stroke(); ctx.restore();
    if (!burst) for (let k = 0; k < 3; k++) { const u = random(), d = random() < 0.5 ? 1 : -1; spark(a[0] + (b[0] - a[0]) * u, a[1] + (b[1] - a[1]) * u, (b[0] - a[0]) / W * d * px(9), (b[1] - a[1]) / H * d * px(9) + (random() - 0.5) * px(4)); }
    ctx.save(); ctx.globalAlpha = glow; ctx.textBaseline = 'middle'; ctx.lineJoin = 'round'; // the names, one on each side of the cut
    const name = (text, x, y, align) => { if (!text) return; ctx.font = `italic 900 ${px(28)}px ${PLAIN}`; ctx.textAlign = align; ctx.lineWidth = px(7); ctx.strokeStyle = '#000'; ctx.strokeText(text, x, y); ctx.fillStyle = '#fff'; ctx.fillText(text, x, y); };
    if (tall) { name(s.names[0], W - px(16) + slide * W, H * (0.5 - slant) - px(26), 'right'); name(s.names[1], px(16) - slide * W, H * (0.5 + slant) + px(26), 'left'); }
    else { name(s.names[0], W * 0.06, H * 0.1, 'left'); name(s.names[1], W * 0.94, H * 0.9, 'right'); }
    ctx.restore();
  }
  function spark(x, y, vx, vy) { sparks.push({ x, y, vx, vy, from: now(), ms: 260 + random() * 260 }); if (sparks.length > 120) sparks.shift(); }
  function drawSparks() {
    ctx.save(); ctx.lineCap = 'round';
    for (let i = sparks.length - 1; i >= 0; i--) {
      const s = sparks[i], t = (now() - s.from) / s.ms;
      if (t >= 1) { sparks.splice(i, 1); continue; }
      s.x += s.vx; s.y += s.vy; s.vy += px(0.35);
      ctx.globalAlpha = 1 - t; ctx.strokeStyle = t < 0.4 ? '#fff6c8' : '#ff9a2a'; ctx.lineWidth = px(2.4);
      ctx.beginPath(); ctx.moveTo(s.x, s.y); ctx.lineTo(s.x - s.vx * 2.2, s.y - s.vy * 2.2); ctx.stroke();
    }
    ctx.restore();
  }
  function drawLines() {
    const diag = Math.hypot(W, H);
    for (let i = bursts.length - 1; i >= 0; i--) {
      const b = bursts[i], t = (now() - b.from) / b.ms;
      if (t >= 1) { bursts.splice(i, 1); continue; }
      if (b.dir !== null) { drawStreak(b, t, diag); continue; }
      const r = rng(b.seed), inner = Math.min(W, H) * (b.big ? 0.22 : 0.08) * (1 + (b.big ? -0.15 : 0.6) * ease(t));
      ctx.globalAlpha = (1 - t * t) * (b.alpha ?? 1);
      for (let k = 0; k < b.n; k++) {
        const a = r() * Math.PI * 2, width = px(b.big ? 1 + r() * 7 : 1 + r() * 3), tip = inner * (1 + r() * 0.8), far = b.big ? diag : inner * (2.2 + r());
        const c = Math.cos(a), s = Math.sin(a), ox = -s * width, oy = c * width;
        ctx.fillStyle = b.big && r() < 0.6 ? 'rgba(0,0,0,0.85)' : 'rgba(255,255,255,0.92)';
        ctx.beginPath(); ctx.moveTo(b.x + c * tip, b.y + s * tip);
        ctx.lineTo(b.x + c * far + ox, b.y + s * far + oy); ctx.lineTo(b.x + c * far - ox, b.y + s * far - oy); ctx.closePath(); ctx.fill();
      }
    }
    ctx.globalAlpha = 1;
  }
  // 包 2 速度線 along the blow: long thin wedges parallel to dir, through a band around the focus, swept on in the first third, then fading.
  function drawStreak(b, t, diag) {
    const r = rng(b.seed), c = Math.cos(b.dir), s = Math.sin(b.dir), band = Math.min(W, H) * 0.32, sweep = Math.min(1, t * 3);
    ctx.globalAlpha = 1 - t * t;
    for (let k = 0; k < b.n; k++) {
      const off = (r() - 0.5) * 2 * band, along = (r() - 0.5) * diag * 0.5, len = diag * (0.25 + r() * 0.45) * sweep, width = px(1 + r() * 4);
      const x = b.x - s * off + c * along, y = b.y + c * off + s * along;
      ctx.fillStyle = r() < 0.45 ? 'rgba(0,0,0,0.8)' : 'rgba(255,255,255,0.92)';
      ctx.beginPath(); ctx.moveTo(x - c * len / 2, y - s * len / 2); ctx.lineTo(x + c * len / 2 - s * width, y + s * len / 2 + c * width); ctx.lineTo(x + c * len / 2 + s * width, y + s * len / 2 - c * width); ctx.closePath(); ctx.fill();
    }
  }
  function drawBars() {
    if (!bars || fx.bars <= 0.002) return;
    ctx.fillStyle = '#000';
    for (const poly of barPolys(bars.shape, fx.bars, { flip: bars.flip, shut: fx.shut })) { path(poly.map(([x, y]) => [x * W, y * H])); ctx.fill(); }
  }
  function drawWords() {
    for (let i = words.length - 1; i >= 0; i--) {
      const w = words[i], t = now() - w.from, end = FILM.wordPopMs + FILM.wordHoldMs;
      if (t > end + FILM.wordShatterMs) { words.splice(i, 1); continue; }
      const half = w.g.height / 2, wide = w.g.width / 2;
      ctx.save(); ctx.translate(w.x, w.y); ctx.rotate(w.rot);
      if (t < end) { // pop: 0 -> 1.3 -> 1
        const u = Math.min(1, t / FILM.wordPopMs), s = u < 1 ? 1.3 * Math.sin(u * Math.PI / 2) : 1 + 0.3 * Math.max(0, 1 - (t - FILM.wordPopMs) / 90);
        ctx.scale(s, s); ctx.drawImage(w.g, -wide, -half);
      } else { // shatter: wedges from the middle fly out, turn and fade
        const u = (t - end) / FILM.wordShatterMs;
        ctx.globalAlpha = 1 - u;
        w.angles.forEach((a, k) => {
          const b = w.angles[(k + 1) % w.angles.length] + (k === w.angles.length - 1 ? Math.PI * 2 : 0), m = (a + b) / 2, d = ease(u) * half * 1.1;
          ctx.save(); ctx.translate(Math.cos(m) * d, Math.sin(m) * d + u * u * half * 0.6); ctx.rotate(w.spin[k] * u);
          ctx.beginPath(); ctx.moveTo(0, 0); ctx.lineTo(Math.cos(a) * wide * 2, Math.sin(a) * wide * 2); ctx.lineTo(Math.cos(b) * wide * 2, Math.sin(b) * wide * 2); ctx.closePath(); ctx.clip();
          ctx.drawImage(w.g, -wide, -half); ctx.restore();
        });
      }
      ctx.restore();
    }
  }
  // A gun's shot: from the muzzle (screen px) to the mark.
  function fire(gun, from, to, div, combo, spoken) {
    sizeLayer();
    const g = GUNS[gun] ?? GUNS.handgun, rounds = Math.max(g.rounds, Math.min(3, div || 1)), t = now();
    const ang = Math.atan2(to[1] - from[1], to[0] - from[0]), muzzle = [from[0] + Math.cos(ang) * px(16), from[1] + Math.sin(ang) * px(16)];
    for (let r = 0; r < rounds; r++) {
      const at = t + r * (g.gapMs || 70);
      flashes.push({ x: muzzle[0], y: muzzle[1], ang, size: px(g.flash), from: at, ms: 70, seed: Math.floor(random() * 1e9) });
      for (let p = 0; p < g.pellets; p++) {
        const off = (random() - 0.5) * 2 * g.spread * Math.hypot(to[0] - muzzle[0], to[1] - muzzle[1]);
        traces.push({ x0: muzzle[0], y0: muzzle[1], x1: to[0] - Math.sin(ang) * off, y1: to[1] + Math.cos(ang) * off, from: at, ms: g.traceMs, w: px(g.width), arc: g.arc ? px(90) : 0 });
      }
      if (g.arc) booms.push({ x: to[0], y: to[1], from: at + g.traceMs * 0.8, ms: 260 });
      if (g.shell) { // thrown out to the side away from the mark, up, then down with a bounce
        const side = Math.cos(ang) >= 0 ? -1 : 1;
        shells.push({ x: from[0], y: from[1], vx: side * px(2.2 + random() * 1.5), vy: -px(4.5 + random() * 2), floor: from[1] + px(36), rot: random() * 6, vr: (random() - 0.5) * 0.6, from: at, ms: 750, red: g.shell === 'red' });
        if (shells.length > 24) shells.shift();
      }
    }
    if (flashes.length > 12) flashes.splice(0, flashes.length - 12);
    if (traces.length > 40) traces.splice(0, traces.length - 40);
    if (booms.length > 6) booms.shift();
    if (!reduced() && shake()) { kick0 = Math.min(COMBO.kickMax, kickNow() + g.kick * (rounds > 1 ? 1 + 0.3 * (rounds - 1) : 1)); kickAt = t; }
    const c = Math.min(COMBO.cap, combo);
    if (!reduced() && c >= 2) lines(to, COMBO.linesMs, COMBO.lines0 + COMBO.linesPer * c, 0.35 + 0.05 * c); // the run's speed lines, denser each shot
    if (spoken && t >= lastShotWord + COMBO.wordGapMs) { lastShotWord = t; word(g.words.shot, to, 'shot', COMBO.word0 + COMBO.wordPer * c); }
  }
  function drawGuns() {
    const t = now();
    ctx.save(); ctx.globalCompositeOperation = 'lighter'; ctx.lineCap = 'round';
    for (let i = traces.length - 1; i >= 0; i--) { // the trace: a bright head that runs to the mark in a third of its time, a tail that fades
      const r = traces[i], u = (t - r.from) / r.ms;
      if (u >= 1) { traces.splice(i, 1); continue; }
      if (u < 0) continue;
      const head = Math.min(1, u * 3), tail = Math.max(0, u * 1.6 - 0.4), pt = v => [r.x0 + (r.x1 - r.x0) * v, r.y0 + (r.y1 - r.y0) * v - r.arc * 4 * v * (1 - v)];
      ctx.globalAlpha = 1 - u;
      for (const [w, color] of [[r.w * 3.2, 'rgba(255,150,40,0.55)'], [r.w, '#fff8d8']]) {
        ctx.strokeStyle = color; ctx.lineWidth = w; ctx.beginPath();
        for (let s = 0; s <= 8; s++) { const p = pt(tail + (head - tail) * s / 8); if (s) ctx.lineTo(...p); else ctx.moveTo(...p); }
        ctx.stroke();
      }
    }
    for (let i = flashes.length - 1; i >= 0; i--) { // the muzzle: a star of spikes along the barrel and a glow, gone in ~4 frames
      const f = flashes[i], u = (t - f.from) / f.ms;
      if (u >= 1) { flashes.splice(i, 1); continue; }
      if (u < 0) continue;
      const r = rng(f.seed), size = f.size * (1 - 0.4 * u);
      ctx.globalAlpha = 1 - u;
      const glow = ctx.createRadialGradient(f.x, f.y, 0, f.x, f.y, size);
      glow.addColorStop(0, 'rgba(255,255,230,1)'); glow.addColorStop(0.35, 'rgba(255,200,80,0.8)'); glow.addColorStop(1, 'rgba(255,90,20,0)');
      ctx.fillStyle = glow; ctx.beginPath(); ctx.arc(f.x, f.y, size, 0, Math.PI * 2); ctx.fill();
      ctx.fillStyle = '#fff4c0';
      for (let k = 0; k < 5; k++) {
        const a = f.ang + (k ? (r() - 0.5) * 2.4 : 0), len = size * (k ? 0.8 + r() * 0.6 : 2.1), w = size * 0.16;
        ctx.beginPath(); ctx.moveTo(f.x - Math.sin(a) * w, f.y + Math.cos(a) * w); ctx.lineTo(f.x + Math.cos(a) * len, f.y + Math.sin(a) * len); ctx.lineTo(f.x + Math.sin(a) * w, f.y - Math.cos(a) * w); ctx.closePath(); ctx.fill();
      }
    }
    for (let i = booms.length - 1; i >= 0; i--) { // a grenade's burst at the mark
      const b = booms[i], u = (t - b.from) / b.ms;
      if (u >= 1) { booms.splice(i, 1); continue; }
      if (u < 0) continue;
      if (!b.sparked) { b.sparked = true; for (let k = 0; k < 18; k++) { const a = random() * Math.PI * 2; spark(b.x, b.y, Math.cos(a) * px(7), Math.sin(a) * px(7) - px(2)); } }
      const rad = px(20 + 70 * ease(u)), glow = ctx.createRadialGradient(b.x, b.y, 0, b.x, b.y, rad);
      glow.addColorStop(0, 'rgba(255,240,200,0.95)'); glow.addColorStop(0.5, 'rgba(255,130,30,0.7)'); glow.addColorStop(1, 'rgba(120,30,0,0)');
      ctx.globalAlpha = 1 - u; ctx.fillStyle = glow; ctx.beginPath(); ctx.arc(b.x, b.y, rad, 0, Math.PI * 2); ctx.fill();
    }
    ctx.restore();
    for (let i = shells.length - 1; i >= 0; i--) { // the cases: brass (a red shell for a shotgun), a turn as they fly, one bounce
      const c = shells[i], u = (t - c.from) / c.ms;
      if (u >= 1) { shells.splice(i, 1); continue; }
      if (u < 0) continue;
      c.x += c.vx; c.y += c.vy; c.vy += px(0.45); c.rot += c.vr;
      if (c.y > c.floor && c.vy > 0) { c.y = c.floor; c.vy *= -0.35; c.vx *= 0.6; }
      ctx.save(); ctx.globalAlpha = u > 0.7 ? (1 - u) / 0.3 : 1; ctx.translate(c.x, c.y); ctx.rotate(c.rot);
      const w = px(c.red ? 5 : 3.6), h = px(c.red ? 11 : 9);
      ctx.fillStyle = c.red ? '#c8281e' : '#e8b440'; ctx.fillRect(-w / 2, -h / 2, w, h);
      ctx.fillStyle = c.red ? '#d9a63a' : '#fff0a8'; ctx.fillRect(-w / 2, -h / 2, w, h * (c.red ? 0.3 : 0.25));
      ctx.restore();
    }
    ctx.globalAlpha = 1;
  }
  function drawCount() {
    const age = now() - count.at;
    if (age > FILM.countMs || count.n < 5) return;
    ctx.save(); ctx.globalAlpha = Math.min(1, (FILM.countMs - age) / 300); ctx.textAlign = 'right'; ctx.textBaseline = 'top'; ctx.lineJoin = 'round';
    const pop = 1 + 0.25 * Math.max(0, 1 - age / 140), size = px(40) * pop;
    ctx.font = `italic 900 ${size}px ${PLAIN}`; ctx.lineWidth = px(7); ctx.strokeStyle = '#000';
    const y = H * 0.12, text = `${count.n}`;
    ctx.strokeText(text, W - px(70), y); ctx.fillStyle = '#ffd44a'; ctx.fillText(text, W - px(70), y);
    ctx.font = `italic 900 ${px(20)}px ${PLAIN}`; ctx.strokeText('連殺', W - px(18), y + px(14)); ctx.fillStyle = '#fff'; ctx.fillText('連殺', W - px(18), y + px(14));
    ctx.restore();
  }

  function draw() {
    engine.update();
    sizeLayer(); place();
    ctx.setTransform(1, 0, 0, 1, 0, 0); ctx.globalCompositeOperation = 'source-over'; ctx.globalAlpha = 1;
    ctx.clearRect(0, 0, W, H);
    const k = kickNow(); // the recoil: every mark of the layer jumps up a few px and settles (Legacy's picture is not moved)
    if (k > 0.05) ctx.setTransform(1, 0, 0, 1, 0, -px(k)); else kick0 = 0;
    if (hold) { ctx.drawImage(held.c, 0, 0, W, H); hold--; } // the director's two still frames are covered by the frame before them
    if (split?.from) drawSplit();
    drawLines();
    drawGuns();
    drawSparks();
    drawBars();
    drawWords();
    drawCount();
    const f = (now() - flashAt) / FILM.flashMs;
    if (f >= 0 && f < 1) { ctx.globalAlpha = 0.85 * (1 - f); ctx.fillStyle = '#fff'; ctx.fillRect(0, 0, W, H); ctx.globalAlpha = 1; }
  }
  function clear() { bursts.length = words.length = sparks.length = flashes.length = traces.length = shells.length = booms.length = 0; kick0 = 0; bars = split = stills = null; hold = 0; flashAt = -1e9; count = { n: 0, at: -1e9 }; fx.bars = fx.shut = fx.split = fx.burst = 0; }
  let wasBusy = false;

  return {
    canvas,
    set(value) {
      on = Boolean(value);
      canvas.hidden = !on;
      if (!on) { canvas.remove(); clear(); }
    },
    on: () => on,
    // A gunner's plain shot: gun one of GUNS, from / to the muzzle and the mark on the screen (px), div the rounds of the blow (sight act.div).
    shot(gun, from, to, div = 1, combo = 0, spoken = true) { if (on && from && to) fire(gun, from, to, div, combo, spoken); },
    // A kill (or a critical): big = an execution's kill (big lines, the flash), lines = the long take's small lines (by the density).
    // 包 2: streak (an angle on the screen, radians): the big lines run along it; flash false: no white flash (an impact frame stands in for it).
    hit(kind, at, text, { combo = 0, big = false, lines: small = false, streak = null, flash = true } = {}) {
      if (!on || !at) return;
      const more = 1 + 0.05 * Math.min(COMBO.cap, combo);
      if (!reduced()) { if (big) lines(at, FILM.linesBigMs, streak === null ? 80 : 46, 1, true, streak); else if (small) lines(at, FILM.linesSmallMs, 22, 0.9); }
      if (big && flash) flashAt = now();
      if (text) word(text, at, kind, more * (big ? 1.15 : 1));
      note(`${kind}${big ? ' big' : small ? ' lines' : ''} ${text ?? ''} combo ${combo}`);
    },
    count(n) { if (on) count = { n, at: now() }; },
    // The bars: shape wedge | para | trap; out (abort: fast, the screen has been cut away under them). shut(1) / shut(0): the duel's slam and open.
    bars(shape, { flip = false } = {}) { if (!on) return; bars = { shape, flip }; fx.shut = 0; tween(fx, { bars: [0, 1], duration: FILM.barsInMs, ease: 'outExpo' }); note(`bars ${shape}`); },
    barsOut(abort = false) {
      if (!bars) return;
      tween(fx, { bars: 0, duration: abort ? FILM.barsAbortMs : FILM.barsOutMs, ease: 'inQuad', onComplete: () => { if (fx.bars < 0.01) bars = null; } });
      note(abort ? 'bars abort' : 'bars out');
    },
    shut(value) { if (bars) { tween(fx, { shut: value ? 1 : 0, duration: value ? FILM.shutMs : FILM.reopenMs, ease: value ? 'inQuad' : 'outQuad' }); note(value ? 'bars shut' : 'bars open'); } },
    // The frame now on Legacy's canvas is kept and laid over the next n frames (the director's stills are shot under it).
    hold(n = 2) { sizeLayer(); held.x.clearRect(0, 0, W, H); held.x.drawImage(source, 0, 0); hold = n; },
    // 包 2 衝擊格: the frame now on Legacy's canvas, as a grey negative (difference with white, then the saturation of grey: blend modes every
    // browser's 2D canvas has, no filter), laid over the next n frames. Not with reduced motion.
    impact(n = 2) {
      if (!on || reduced()) return;
      this.hold(n);
      const x = held.x;
      x.globalCompositeOperation = 'difference'; x.fillStyle = '#fff'; x.fillRect(0, 0, W, H);
      x.globalCompositeOperation = 'saturation'; x.fillStyle = '#808080'; x.fillRect(0, 0, W, H);
      x.globalCompositeOperation = 'source-over';
      note('impact');
    },
    // 包 2 暖機: the first execution must not stall (R16: one 593 ms frame). The paths it first takes are taken once when the layer is switched on:
    // a read of Legacy's canvas into a layer, the blend modes, a word in the brush face (its glyphs rasterised), a gradient. Nothing is shown.
    warm() {
      sizeLayer();
      const x = held.x;
      x.drawImage(source, 0, 0, 1, 1);
      x.globalCompositeOperation = 'difference'; x.fillRect(0, 0, 1, 1); x.globalCompositeOperation = 'saturation'; x.fillRect(0, 0, 1, 1); x.globalCompositeOperation = 'source-over';
      word(Object.values(WORDS).map(w => w.crit + w.kill).join('') + Object.values(GUNS).map(g => g.words.shot).join(''), [W / 2, H / 2], 'kill');
      words.length = 0; x.clearRect(0, 0, W, H);
    },
    // A still the director shot (slot 0 the foe's face, 1 the hero's), right after the frame it was drawn in. subject { at, tall } on the screen.
    // The last one starts the split; slant: the cut's tilt (part of the height, + the left side lower), from the shot's direction on the screen.
    snap(slot, last, subject, name, slant = 0.08) {
      sizeLayer(); faces[slot].x.clearRect(0, 0, W, H); faces[slot].x.drawImage(source, 0, 0);
      const s = (stills ??= { at: [], zoom: [], names: [] });
      s.at[slot] = subject?.at ?? [W / 2, H / 2]; s.names[slot] = name ?? '';
      s.zoom[slot] = subject?.tall ? Math.min(1.8, Math.max(0.8, H * 0.36 / subject.tall)) : 1; // the body ~ a third of the screen
      if (!last || !on) return;
      split = { ...s, slant: Math.max(-0.12, Math.min(0.12, slant)), from: now() }; stills = null;
      Object.assign(fx, { split: 0, burst: 0 });
      tween(fx, { split: 1, duration: FILM.splitInMs, ease: 'outExpo' });
      note(`split ${split.names.join(' / ')}`);
    },
    // The split ends: burst (the kill: the band bursts, a flash) or away (no kill came: the halves slide out, nothing else).
    splitEnd(burst) {
      if (!split) return;
      if (burst) { flashAt = now(); tween(fx, { burst: 1, duration: FILM.splitOutMs, ease: 'inQuad', onComplete: () => { split = null; } }); }
      else tween(fx, { split: 0, duration: FILM.splitOutMs, ease: 'inQuad', onComplete: () => { split = null; } });
      note(burst ? 'split burst' : 'split away');
    },
    // The screen was cut away (a teleport): bars go fast, lines and the flash stop now.
    abort() { bursts.length = 0; flashAt = -1e9; this.barsOut(true); if (split) { split = null; fx.split = fx.burst = 0; } stills = null; note('abort'); },
    // Each Legacy frame, after it is drawn. An idle layer is cleared once and then costs nothing.
    frame() {
      if (!on) return;
      const now0 = now(), active = busy();
      if (!active && !wasBusy) return;
      wasBusy = active;
      try { if (active) draw(); else { ctx.setTransform(1, 0, 0, 1, 0, 0); ctx.clearRect(0, 0, W, H); } } finally { cost.n++; cost.ms += now() - now0; }
    },
    diagnostics: () => ({ costMs: cost.n ? +(cost.ms / cost.n).toFixed(2) : 0, on, bars: bars ? `${bars.shape} ${Math.round(fx.bars * 100) / 100}` : null, split: Boolean(split?.from), words: words.length, bursts: bursts.length, log: log.slice() }),
  };
}
