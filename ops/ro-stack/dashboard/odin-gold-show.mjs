// G8L-211 金色波利：疊在最上面的東西——金光火花、刀光、飛去代幣列的代幣、「＋n」、最後的金幣與「共 ＋N」、一句白話提示，還有全螢幕時臨時滑出來的代幣列。
// 一張 2D 畫布、不擋點擊；沒有東西要畫就整張拿掉，平常什麼都不留。金幣、代幣、字先畫好在小圖裡，每格只貼圖（使用者 12/23：不逐格配置）。
// 看起來像代幣的東西＝真的掉了代幣：沒掉的那幾下只有金光火花；散開的金幣只在最後一下出現（沒有代幣的圖案、比較小）。
// 拉霸數字與光效等級沿用 odin-gold-poring.mjs（reelAt、tokenTier）。時間用自己的鐘 clock()：最後一刀的慢動作就是讓它走慢一點，Legacy 那邊的兩片果凍也看這個鐘。
import { arc, barSpot } from './odin-gold-play.mjs';
import { reelAt, reelMs, tokenTier } from './odin-gold-poring.mjs';

export const ICON = '/api/gacha/assets/gods/item-icons/gacha-currency.png'; // 上方代幣列、大廳轉蛋用的同一張
export const MOST = Object.freeze({ coins: 24, tokens: 16, glass: 4, sparks: 48 }); // 同時最多幾個
const SLOW = 0.22, BAR_MS = 1500; // 慢動作剩幾成速度；演完多久收起臨時代幣列
const HAN = '"Noto Sans TC","PingFang TC","Microsoft JhengHei",sans-serif', FONT = `"Arial Black",Impact,${HAN}`, INK = '#5a2a00', RIM = '#fff3c0', FACE = [[0.1, '#fffde8'], [0.48, '#ffd84a'], [0.54, '#e58f0c'], [0.95, '#ffe58a']];
const EDGE = [[9, '#ff9d1e', 0.35], [4.5, '#ffd75a', 0.8], [1.8, '#ffffff', 1]], TAIL = [[0.1, 0.2], [0.05, 0.4], [0, 0.75]], HERE = { x: 0, y: 0 }, GHOST = { x: 0, y: 0 }; // 刀光三層的寬、色、濃；代幣後面拖的光；每格重複用的座標
const clamp01 = x => Math.min(1, Math.max(0, x)), out3 = x => 1 - (1 - clamp01(x)) ** 3, pool = (n, make) => Array.from({ length: n }, make);

// calm()：減少動態（不噴金幣、不轉光）；few()：省電（金幣、火花減半）；land(n, i, last)：一枚代幣落進代幣列；total(n, tier)：拉霸停了；glass()：金幣敲到玻璃；done()：全部演完、代幣列也收好
export function createGoldShow({ doc = globalThis.document, win, calm = () => false, few = () => false, now = () => performance.now(), raf = fn => requestAnimationFrame(fn), rnd = Math.random, land = () => {}, total = () => {}, glass = () => {}, done = () => {} }) {
  const view = doc.defaultView; let icon = null; // 代幣圖：原圖 1254 px，載到就縮成 96 px 留著、原圖放掉；載不到就用畫的金幣
  { const pic = new view.Image(); pic.onload = () => { const c = doc.createElement('canvas'), k = c.getContext('2d'); c.width = c.height = 96; k.imageSmoothingQuality = 'high'; k.drawImage(pic, 0, 0, 96, 96); icon = c; }; pic.src = ICON; }
  let canvas = null, g = null, art = null, W = 0, H = 0, running = false, last = 0, lag = 0, slow = null; // slow：{ at, ms } 正在慢動作
  const coins = pool(MOST.coins, () => ({ on: false })), shards = pool(MOST.sparks, () => ({ on: false })), tokens = pool(MOST.tokens, () => ({ on: false, from: {}, bend: {} })), panes = pool(MOST.glass, () => ({ on: false })), pops = pool(6, () => ({ on: false })), cuts = pool(4, () => ({ on: false }));
  let ring = null, reel = null, note = null, soon = null, held = false; const gains = []; // soon：{ t, go } 慢動作過了才噴；held：還在打，代幣列先不收；gains：跳出來的「＋n」，舊的在前

  // ---- 鐘 ----
  const gap = t => (slow ? (1 - SLOW) * Math.min(slow.ms, Math.max(0, t - slow.at)) : 0);
  const clock = (t = now()) => t - lag - gap(t);

  // ---- 先畫好的小圖 ----
  function paintArt() {
    const sheet = (w, h) => { const c = doc.createElement('canvas'); c.width = w; c.height = h; return [c, c.getContext('2d')]; };
    const [coin, k] = sheet(6 * 48, 48); // 金幣轉一圈的六格（沒有代幣的圖案）
    for (let i = 0; i < 6; i++) { k.save(); k.translate(i * 48 + 24, 24); k.scale(Math.max(0.14, Math.abs(Math.cos(i * Math.PI / 6))), 1); const e = k.createLinearGradient(-20, -20, 20, 20); for (const [at, c] of [[0, '#fffbe0'], [0.35, '#ffd23e'], [0.7, '#d98a10'], [1, '#7a4204']]) e.addColorStop(at, c); k.fillStyle = e; k.beginPath(); k.arc(0, 0, 21, 0, 6.3); k.fill(); k.fillStyle = 'rgba(255,240,170,.85)'; k.beginPath(); k.arc(-1, -1, 13, 0, 6.3); k.fill(); k.restore(); }
    const [glow, l] = sheet(64, 64), d = l.createRadialGradient(32, 32, 1, 32, 32, 32); d.addColorStop(0, 'rgba(255,240,180,.95)'); d.addColorStop(0.3, 'rgba(255,190,60,.5)'); d.addColorStop(1, 'rgba(255,150,20,0)'); l.fillStyle = d; l.fillRect(0, 0, 64, 64);
    const [star, s] = sheet(96, 96); s.translate(48, 48); s.fillStyle = '#fff8d8'; s.beginPath(); for (let i = 0; i < 16; i++) { const a = i * Math.PI / 8, r = i % 2 ? 7 : i % 4 ? 26 : 46; s.lineTo(Math.cos(a) * r, Math.sin(a) * r); } s.closePath(); s.shadowColor = '#ffb020'; s.shadowBlur = 8; s.fill(); // 打中的那顆星
    // 字：0～9 ＋ × 一排，描邊與漸層同拉霸的大字
    const [text, x] = sheet(12 * 44, 56), at = {}; x.font = `italic 900 40px ${FONT}`; x.textBaseline = 'middle'; x.lineJoin = 'round'; const f = x.createLinearGradient(0, 8, 0, 48); for (const [p, c] of FACE) f.addColorStop(p, c);
    '0123456789+×'.split('').forEach((ch, i) => { const X = i * 44 + 8; x.lineWidth = 8; x.strokeStyle = INK; x.strokeText(ch, X, 28); x.lineWidth = 3; x.strokeStyle = RIM; x.strokeText(ch, X, 28); x.fillStyle = f; x.fillText(ch, X, 28); at[ch] = { x: i * 44, w: x.measureText(ch).width }; });
    art = { coin, glow, star, text, at };
  }
  function word(s, x, y, px, alpha = 1) { // 中心在 (x, y)、字高 px
    const k = px / 40; let w = 0; for (const ch of s) w += art.at[ch].w * k; let X = x - w / 2; g.globalAlpha = alpha; for (const ch of s) { const c = art.at[ch]; g.drawImage(art.text, c.x, 0, 44, 56, X - 8 * k, y - 28 * k, 44 * k, 56 * k); X += c.w * k; }
  }

  // ---- 代幣列：頁面上方那一格看得到就用它，看不到（全螢幕、捲走了）就自己滑出一個 ----
  let bar = null, spot = null, count = null, close = Infinity; // spot：代幣列上那個圖案的正中間
  const chip = () => { const el = doc.getElementById('topBarTokens'), r = el?.getClientRects()[0]; return r && !doc.documentElement.classList.contains('odin-fs') && r.bottom > 6 && r.top < view.innerHeight && r.left < view.innerWidth ? { el, r } : null; };
  const rects = list => list.flatMap(el => { const r = el?.getClientRects()[0]; return r ? [{ x0: r.left, y0: r.top, x1: r.right, y1: r.bottom }] : []; });
  function openBar() {
    if (bar || chip()) return; const box = win.getBoundingClientRect();
    bar = doc.createElement('div'); bar.className = 'odin-gold-bar glass-pane'; bar.setAttribute('role', 'status'); bar.setAttribute('aria-label', '轉蛋代幣'); const pic = doc.createElement('i'), b = doc.createElement('b'); bar.append(pic, b); win.append(bar); writeBar();
    const w = Math.max(84, bar.offsetWidth), h = bar.offsetHeight, safe = parseFloat(view.getComputedStyle(bar).getPropertyValue('--safe-top')) || 0;
    const at = barSpot({ w, h, W: view.innerWidth, top: Math.max(0, box.top) + 8 + safe, avoid: rects([win.querySelector('.odin-fs-bar:not([hidden])'), win.querySelector('.odin-minimap')]) }); bar.style.left = `${at.x - box.left}px`; bar.style.top = `${at.y - box.top}px`; spot = { x: at.x + pic.offsetLeft + pic.offsetWidth / 2, y: at.y + h / 2 };
    if (!calm()) bar.animate([{ transform: 'translateY(-14px) scale(.9)', opacity: 0 }, { transform: 'none', opacity: 1 }], { duration: 220, easing: 'cubic-bezier(.2,.9,.3,1.2)' });
  }
  const writeBar = () => { if (bar) bar.lastChild.textContent = count === null ? '—' : count.toLocaleString('en-US'); };
  function shutBar() { const el = bar; bar = null; close = Infinity; if (!el) return; if (calm()) { el.remove(); return; } el.animate([{ transform: 'none', opacity: 1 }, { transform: 'translateY(-14px) scale(.9)', opacity: 0 }], { duration: 200, easing: 'ease-in', fill: 'forwards' }).finished.catch(() => {}).then(() => el.remove()); }
  const goal = () => { if (bar) return spot; const r = chip()?.r; return r ? { x: r.left + 11, y: r.top + r.height / 2 } : { x: W / 2, y: 30 }; };
  function bump() { const el = bar ?? chip()?.el; el?.animate([{ transform: 'scale(1)', filter: 'brightness(1)' }, { transform: 'scale(1.22)', filter: 'brightness(1.9)' }, { transform: 'scale(1)', filter: 'brightness(1)' }], { duration: 240, easing: 'ease-out' }); }

  // ---- 開與收 ----
  function start() {
    close = Infinity; if (running) return; running = true;
    if (!canvas) { canvas = doc.createElement('canvas'); canvas.className = 'odin-gold-show'; canvas.setAttribute('aria-hidden', 'true'); g = canvas.getContext('2d'); fit(); doc.body.append(canvas); if (!art) paintArt(); }
    last = clock(); raf(frame);
  }
  function fit() { const dpr = Math.min(view.devicePixelRatio || 1, 1.5); W = view.innerWidth; H = view.innerHeight; canvas.width = Math.round(W * dpr); canvas.height = Math.round(H * dpr); canvas.style.width = `${W}px`; canvas.style.height = `${H}px`; g.scale(dpr, dpr); }
  function wipe() { for (const list of [coins, shards, tokens, panes, pops, cuts]) for (const q of list) q.on = false; ring = reel = note = soon = null; gains.length = 0; running = held = false; if (canvas) { canvas.width = canvas.height = 0; canvas.remove(); canvas = g = null; } }
  const put = (list, make) => { const q = list.find(p => !p.on); if (q) Object.assign(q, make, { on: true }); return q ?? null; };

  // ---- 每一格 ----
  function frame() {
    if (!running) return; const real = now(); if (slow && real - slow.at >= slow.ms) { lag += gap(real); slow = null; }
    const t = clock(real), dt = Math.min(0.05, (t - last) / 1000); last = t; let busy = held; if (W !== view.innerWidth || H !== view.innerHeight) fit(); g.clearRect(0, 0, W, H);
    if (soon) { busy = true; if (t >= soon.t) { const { go } = soon; soon = null; go(); } }
    if (reel) busy = drawReel(t) || busy;
    if (ring) { const k = (t - ring.t) / ring.ms; if (k >= 1) ring = null; else { busy = true; g.globalCompositeOperation = 'lighter'; g.globalAlpha = 1 - k; const r = ring.r * out3(k); g.drawImage(art.glow, ring.x - r, ring.y - r, r * 2, r * 2); g.strokeStyle = '#ffe9a0'; g.lineWidth = 3.2 * (1 - k) + 0.4; g.beginPath(); g.arc(ring.x, ring.y, r * 0.8, 0, 6.3); g.stroke(); g.globalCompositeOperation = 'source-over'; } }
    for (const q of coins) if (q.on) { q.vy += 980 * dt; q.x += q.vx * dt; q.y += q.vy * dt; q.p += q.w * dt; if (q.y > q.floor && q.vy > 0) { q.y = q.floor; q.vy *= -0.4; q.vx *= 0.6; } const old = t - q.t; if (old > q.ms) { q.on = false; continue; } busy = true; g.globalAlpha = clamp01((q.ms - old) / 260); g.drawImage(art.coin, (Math.floor(q.p) % 6) * 48, 0, 48, 48, q.x - q.r, q.y - q.r, q.r * 2, q.r * 2); }
    busy = drawPanes(t) || busy;
    g.globalCompositeOperation = 'lighter'; g.lineCap = 'round';
    for (const q of shards) if (q.on) { const k = (t - q.t) / q.ms; if (k >= 1) { q.on = false; continue; } busy = true; q.vx *= 1 - 3.2 * dt; q.vy = q.vy * (1 - 3.2 * dt) + 420 * dt; q.x += q.vx * dt; q.y += q.vy * dt; g.globalAlpha = 1 - k; g.strokeStyle = k < 0.35 ? '#fff6cf' : '#ffb52e'; g.lineWidth = q.r * (1 - k * 0.6); g.beginPath(); g.moveTo(q.x, q.y); g.lineTo(q.x - q.vx * 0.045, q.y - q.vy * 0.045); g.stroke(); }
    for (const q of cuts) if (q.on) { const k = (t - q.t) / 190; if (k >= 1) { q.on = false; continue; } busy = true; blade(q, k); }
    for (const q of tokens) if (q.on) { busy = true; const k = (t - q.t) / q.ms; if (k < 0) continue; if (k >= 1) { q.on = false; hitBar(q); continue; } fly(q, k); }
    g.globalCompositeOperation = 'source-over';
    for (const q of pops) if (q.on) { const k = (t - q.t) / q.ms; if (k >= 1) { q.on = false; continue; } busy = true; g.globalAlpha = 1 - k; const r = q.px * (0.5 + 0.7 * out3(k)); g.drawImage(art.star, q.x - r, q.y - r, r * 2, r * 2); }
    let roof = Infinity; for (let i = gains.length - 1; i >= 0; i--) { const q = gains[i], k = (t - q.t) / q.ms; if (k >= 1) { gains.splice(i, 1); continue; } busy = true; const y = Math.min(q.y - 34 * out3(k), roof - q.px * 0.55); word(`+${q.n}`, q.x, y, q.px * (1 + 0.5 * Math.exp(-k * 14)), clamp01((1 - k) * 3)); roof = y - q.px * 0.55; } // 新的在下面，舊的往上讓一行：疊在一起時兩個「＋2」會看成「＋22」
    if (note) { const k = t - note.t; if (k > 2600) note = null; else { busy = true; g.globalAlpha = clamp01(k / 160) * clamp01((2600 - k) / 400); g.font = `700 16px ${HAN}`; g.textAlign = 'center'; g.textBaseline = 'middle'; g.lineJoin = 'round'; g.lineWidth = 4; g.strokeStyle = 'rgba(40,18,0,.9)'; g.fillStyle = '#ffeeb0'; note.lines.forEach((s, i) => { g.strokeText(s, note.x, note.y + i * 21); g.fillText(s, note.x, note.y + i * 21); }); } }
    g.globalAlpha = 1;
    if (busy) close = Infinity; else if (close === Infinity) close = t + (bar ? BAR_MS : 0);
    if (t >= close) { shutBar(); wipe(); done(); return; } raf(frame);
  }
  function blade(q, k) { // 刀光：中間寬兩頭尖的一道，先畫過去再淡掉
    const head = clamp01(k / 0.35), tail = clamp01((k - 0.35) / 0.65), a = 1 - tail, x0 = q.x0 + (q.x1 - q.x0) * tail * 0.6, y0 = q.y0 + (q.y1 - q.y0) * tail * 0.6, x1 = q.x0 + (q.x1 - q.x0) * head, y1 = q.y0 + (q.y1 - q.y0) * head, dx = q.x1 - q.x0, dy = q.y1 - q.y0, len = Math.hypot(dx, dy) || 1, mx = (x0 + x1) / 2, my = (y0 + y1) / 2;
    for (const [w, c, o] of EDGE) { const nx = -dy / len * w, ny = dx / len * w; g.globalAlpha = a * o; g.fillStyle = c; g.beginPath(); g.moveTo(x0, y0); g.quadraticCurveTo(mx + nx, my + ny, x1, y1); g.quadraticCurveTo(mx - nx, my - ny, x0, y0); g.fill(); }
  }
  function fly(q, k) { // 先蹦出來停一下，再加速飛過去；後面拖一點光
    const at = (u, out) => arc(q.from, q.bend, q.to, u < 0.3 ? 0.42 * out3(u / 0.3) : 0.42 + 0.58 * ((u - 0.3) / 0.7) ** 1.9, out), p = at(k, HERE), size = 15 * (1.15 - 0.35 * k) * (q.n > 1 ? 1.15 : 1) * (k < 0.1 ? 0.4 + 6 * k : 1);
    for (const [d, a] of TAIL) { const b = d ? at(Math.max(0, k - d), GHOST) : p, r = size * (d ? 1.25 : 1.9); g.globalAlpha = a; g.drawImage(art.glow, b.x - r, b.y - r, r * 2, r * 2); }
    g.globalCompositeOperation = 'source-over'; g.globalAlpha = 1; if (icon) g.drawImage(icon, p.x - size, p.y - size, size * 2, size * 2); else g.drawImage(art.coin, 0, 0, 48, 48, p.x - size, p.y - size, size * 2, size * 2);
    if (q.n > 1) word(`×${q.n}`, p.x + size * 1.35, p.y + size * 0.7, 17); g.globalCompositeOperation = 'lighter';
  }
  function hitBar(q) { land(q.n, q.i, !tokens.some(o => o.on)); bump(); for (let i = few() ? 3 : 6; i > 0; i--) { const a = rnd() * 6.28, v = 60 + rnd() * 90; put(shards, { x: q.to.x, y: q.to.y, vx: Math.cos(a) * v, vy: Math.sin(a) * v, r: 1.6, t: last, ms: 260 }); } }
  function drawPanes(t) { // 彈到擋風玻璃上的金幣：衝過來、叮一聲貼住、滑下去（一般的怪貼玻璃在 odin-glass-splat-stage.mjs，這裡不用那套）
    let busy = false;
    for (const q of panes) if (q.on) {
      const k = t - q.t; if (k < 0) { busy = true; continue; } if (k > 1900) { q.on = false; continue; } busy = true; const come = clamp01(k / 230), stay = clamp01((k - 230) / 160), slide = Math.max(0, k - 390) / 1000, x = q.x0 + (q.x1 - q.x0) * come, y = q.y0 + (q.y1 - q.y0) * come - 40 * Math.sin(come * 3.14) + 150 * slide * slide + 26 * slide, r = 7 + (q.r - 7) * come * come;
      if (come >= 1 && !q.rang) { q.rang = true; glass(); put(pops, { x, y, px: q.r * 1.5, t, ms: 170 }); }
      const squeeze = come < 1 ? 1 : 1 + 0.28 * Math.exp(-stay * 5) * Math.cos(stay * 9); g.globalAlpha = clamp01((1900 - k) / 350); if (come >= 1) { g.fillStyle = 'rgba(255,224,140,.09)'; g.fillRect(x - r * 0.5, q.y1, r, Math.max(0, y - q.y1)); } // 滑過的地方淡淡一道
      g.drawImage(art.coin, come < 1 ? (Math.floor(k / 34) % 6) * 48 : 0, 0, 48, 48, x - r * squeeze, y - r / squeeze, r * 2 * squeeze, r * 2 / squeeze);
    }
    return busy;
  }
  function drawReel(t) { // 中間「共 ＋N」：拉霸滾到停；光效等級同原型（21 以上轉光、100 滿版）
    const R = reel, T = reelMs(R.n), hold = 1100 + 240 * R.tier, k = t - R.t; if (k < 0) return true; if (k >= T + hold) { reel = null; return false; }
    const r = reelAt(R.n, k), a = clamp01((T + hold - k) / 260), pop = r.done ? Math.exp(-(k - T) / 110) : 0, full = R.tier === 4 && r.done, z = R.px; if (r.done && !R.told) { R.told = true; if (R.tier > 0 && !calm()) toss(R.x, R.y, few() ? 6 : 12, R.tier); total(R.n, R.tier); }
    const glow = (0.25 + 0.16 * R.tier) * (r.done ? 1 : 0.45), q = (full ? Math.max(W, H) : (90 + 70 * R.tier) * (r.done ? 1 + 0.35 * pop : 0.8)) * 1.15; g.globalCompositeOperation = 'lighter'; g.globalAlpha = a * Math.min(1, glow * 1.3); g.drawImage(art.glow, R.x - q, R.y - q, q * 2, q * 2);
    if (r.done && R.tier >= 1 && !calm()) { const rays = 8 + R.tier * 4, L = full ? Math.max(W, H) : q * 1.25; R.beam ??= beam(L, R.tier); g.save(); g.translate(R.x, R.y); g.rotate(k / 2600); g.globalAlpha = a; g.fillStyle = R.beam; for (let i = 0; i < rays; i++) { g.rotate(6.2832 / rays); g.beginPath(); g.moveTo(0, 0); g.lineTo(L, -L * 0.07); g.lineTo(L, L * 0.07); g.fill(); } g.restore(); }
    g.globalCompositeOperation = 'source-over'; g.save(); g.translate(R.x, R.y); const s = r.done ? 1 + 0.5 * pop : 0.94; g.scale(s, s); g.textBaseline = 'middle'; g.lineJoin = 'round'; R.face ??= face(z);
    const shift = r.done ? 0 : (r.jump - 0.5) * z * 0.7; if (!R.w) { g.font = `italic 900 ${z}px ${FONT}`; R.w = g.measureText(String(R.n)).width; g.font = `900 ${z * 0.6}px ${HAN}`; R.head = g.measureText('共 ＋').width; } const x0 = -(R.head + R.w) / 2;
    g.textAlign = 'left'; g.font = `900 ${z * 0.6}px ${HAN}`; big('共 ＋', x0, z * 0.08, a, z * 0.62); g.beginPath(); g.rect(-W, -z * 0.62, W * 2, z * 1.24); if (!r.done) g.clip(); g.textAlign = 'center'; g.font = `italic 900 ${z}px ${FONT}`; const cx = x0 + R.head + R.w / 2 + z * 0.06;
    if (r.done) big(String(R.n), cx, 0, a, z); else for (const [dy, o] of [[shift, 1], [shift - z * 0.95, 0.4], [shift + z * 0.95, 0.4]]) big(String(r.value), cx, dy, a * o, z); g.restore(); return true;
  }
  const face = z => { const q = g.createLinearGradient(0, -z / 2, 0, z / 2); for (const [p, c] of FACE) q.addColorStop(p, c); return q; };
  const beam = (L, tier) => { const q = g.createLinearGradient(0, 0, L, 0); q.addColorStop(0, `rgba(255,222,120,${0.1 + 0.07 * tier})`); q.addColorStop(1, 'rgba(255,190,60,0)'); return q; };
  function big(s, x, y, a, z) { g.globalAlpha = a; g.save(); g.translate(0, y); g.lineWidth = z * 0.17; g.strokeStyle = INK; g.strokeText(s, x, 0); g.lineWidth = z * 0.07; g.strokeStyle = RIM; g.strokeText(s, x, 0); g.fillStyle = reel.face; g.fillText(s, x, 0); g.restore(); }

  // ---- 每一下要放什麼 ----
  function toss(x, y, n, tier = 0) { for (; n > 0; n--) { const a = -Math.PI / 2 + (rnd() - 0.5) * 2.3, v = 190 + rnd() * (230 + 70 * tier); if (!put(coins, { x, y, vx: Math.cos(a) * v, vy: Math.sin(a) * v, r: 5 + rnd() * 3.5, p: rnd() * 6, w: 12 + rnd() * 16, floor: y + 24 + rnd() * 40, t: last, ms: 1100 + rnd() * 500 })) return; } }
  function send(n, x, y, most, gapMs, wait = 0) { // n 枚飛出去：同時最多 16 枚在飛，多的合成「×n」
    const free = tokens.filter(q => !q.on).length; if (!free) { tokens.reduce((a, b) => (b.t > a.t ? b : a)).n += n; return; }
    const k = Math.min(n, most, free), to = goal();
    for (let i = 0; i < k; i++) { const share = Math.floor(n * (i + 1) / k) - Math.floor(n * i / k), a = -Math.PI / 2 + (k > 1 ? (i / (k - 1) - 0.5) * 2.1 : (rnd() - 0.5) * 1.6) + (rnd() - 0.5) * 0.3, q = tokens.find(o => !o.on); q.from.x = x; q.from.y = y; q.bend.x = x + Math.cos(a) * (110 + rnd() * 50); q.bend.y = y + Math.sin(a) * (120 + rnd() * 60); q.to = to; q.n = share; q.i = i; q.t = clock() + wait + i * gapMs; q.ms = 640 + rnd() * 90; q.on = true; }
  }
  return {
    clock, live: () => running, bar: () => bar,
    begin(n) { count = n; held = true; start(); openBar(); }, // 第一下：全螢幕就滑出代幣列，先寫打之前的數字
    release() { held = false; }, // 牠走了、不給了：代幣列照時間收
    write(n) { count = n; writeBar(); },
    // 打中：一顆星、一把火花。dx, dy：往哪邊噴（單位向量）；heat 0～1 越打越多
    spark(x, y, dx, dy, heat) { start(); put(pops, { x, y, px: 20 + 12 * heat, t: clock(), ms: 150 }); for (let i = Math.round((9 + 9 * heat) * (few() || calm() ? 0.5 : 1)); i > 0; i--) { const a = Math.atan2(dy, dx) + (rnd() - 0.5) * 2.2, v = 150 + rnd() * (210 + 160 * heat); put(shards, { x, y, vx: Math.cos(a) * v, vy: Math.sin(a) * v - 60, r: 1.6 + rnd() * 1.8, t: clock(), ms: 260 + rnd() * 240 }); } },
    cut(x0, y0, x1, y1) { start(); put(cuts, { x0, y0, x1, y1, t: clock() }); },
    drop(n, x, y) { start(); const t = clock(); for (const q of gains.slice(0, -3)) q.ms = Math.min(q.ms, t - q.t + 160); gains.push({ n, x, y: y - 34, px: 32 + Math.min(12, n), t, ms: 820 }); send(n, x, y, 5, 45); }, // 這一下掉了 n 枚。手快時只留最近四個「＋n」，更早的快點淡掉
    slow(ms) { if (calm()) return; const t = now(); lag += gap(t); slow = { at: t, ms }; },
    // 最後一下。kind：slash 切開、punch 打爆、time 自己爆；rest：剩下幾枚；n：總共幾枚；box：舞台（寫字、玻璃的範圍）
    burst({ kind, n, rest, x, y, box }) {
      start(); held = false; if (kind === 'slash' && !calm()) { soon = { t: clock() + 66, go: () => this.burst({ kind: 'cut', n, rest, x, y, box }) }; return; } // 砍死：慢動作那 0.3 秒只看牠被切開
      const t = clock(), tier = tokenTier(n); ring = { x, y, t, ms: 420, r: 96 + 26 * tier };
      if (!calm()) { toss(x, y, Math.round([10, 14, 18, 22, 24][tier] * (few() ? 0.5 : 1)), tier); if (kind !== 'cut') for (let i = few() ? 2 : Math.min(MOST.glass, 2 + tier); i > 0; i--) put(panes, { x0: x, y0: y, x1: box.x0 + (box.x1 - box.x0) * (0.14 + 0.72 * rnd()), y1: box.y0 + (box.y1 - box.y0) * (0.2 + 0.36 * rnd()), r: 17 + rnd() * 7, t: t + i * 85, rang: false }); }
      for (let i = few() || calm() ? 12 : 26; i > 0; i--) { const a = rnd() * 6.28, v = 200 + rnd() * 420; put(shards, { x, y, vx: Math.cos(a) * v, vy: Math.sin(a) * v, r: 2 + rnd() * 2, t, ms: 320 + rnd() * 320 }); }
      send(rest, x, y, MOST.tokens, 52, 170); reel = { n, tier, t: t + 120, x: (box.x0 + box.x1) / 2, y: box.y0 + (box.y1 - box.y0) * 0.33, px: [46, 52, 62, 74, 92][tier], told: false };
    },
    say(text, x, y) { start(); note = { lines: text.split('\n'), x, y, t: clock() }; }, // 白話提示，2.6 秒
    flying: () => tokens.reduce((s, q) => s + (q.on ? q.n : 0), 0),
    // 立刻收：還在飛的當場落地（不響），上一隻還在淡出的代幣列也一起拿掉。換圖、關眼、斷線
    settle() { for (const q of tokens) if (q.on) { q.on = false; land(q.n, -1, true); } for (const el of win.querySelectorAll('.odin-gold-bar')) el.remove(); bar = null; close = Infinity; const was = running; wipe(); if (was) done(); },
  };
}
