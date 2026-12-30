// G8L-211 手札翻頁的手感：手指按住紙就跟著走，放手看掀到幾度決定翻過去還是合回來；點書角、按鍵則自己翻。紙的樣子在 odin-story-paper.mjs，貼圖在 odin-story-print.mjs。
// 底下真的手札一律先換到要去的那一頁，畫布上補還沒翻走的部分；翻完把畫布淡掉，露出的就是真的那一頁，字不會跳、不會糊。
// 只有紙在動、或手指動了，才畫下一格；手停住、翻完，一格都不畫。
export const HALF = Object.freeze({ two: 85, one: 72, back: 132, lid: 112 }); // 放手時外緣掀到幾度算翻過去（書脊起算）。直式書脊在螢幕左邊，72 度時紙已經讓出大半個畫面；直式往回翻，紙從螢幕外拉進來，一開始就過了 90 度，所以另外算：手指走的距離差不多。lid：書皮往回闔，拖大約四成寬
export const TURN = 560, GRAB = 8, FLICK = 0.45; // 自己翻一張幾毫秒；手指走多少點才算拖曳；放手那一刻每毫秒幾點算「甩」
const BEND = { two: 0.34, one: 0.5 }, HOLD = { two: 0.46, one: 0.66 }, OVER = { two: 0.24, one: 0.36 }; // 彎多少：自己翻、手拉著、過了門檻（紙的重量倒向另一邊，彎的地方鬆開）
const NEXT = 110, RIFFLE = 430, MOST = 4, LAND = 130, FADE = 70, SHARP = 2, COVER = 1040; // 跳很多頁：每張差幾毫秒、一張幾毫秒、最多幾張；落下輕輕壓平；換回真的那一頁；貼圖一點最多幾個像素；開封面幾毫秒
const clamp = (v, a, b) => Math.min(b, Math.max(a, v));
const curve = (k, a, b, v0, v1) => { const q = k * k, c = q * k; return a + (b - a) * (3 * q - 2 * c) + v0 * (c - 2 * q + k) + v1 * (c - q); }; // 從現在的位置、速度接到終點

export function createTurner({ page, stage, spread, where, now, last, show, settled, ready, turned = () => {}, rustle = () => {}, look, follow, paper, printer, canvas, lid = null, win = window }) {
  const events = new AbortController(), on = (e, type, f, more) => e.addEventListener(type, f, { signal: events.signal, ...more });
  let leaves = [], flats = [], goal = 0, raf = 0, fading = 0, drag = null, moved = false, plain = null, drawn = 0, bound = false, loose = false; /* bound：書皮印得出來了 */ /* loose：封面、換章。底下是整份新內容，排成哪一頁由它自己決定，不用等紙落下才換 */ let spare = 0, dirty = false; const pages = new Map(), fingers = new Set();
  const size = () => { const w = page.clientWidth, h = page.clientHeight, two = spread(), [top, right, bottom, left] = win.getComputedStyle(page).getPropertyValue('--leaf').trim().split(/\s+/).map(parseFloat), spine = two ? w / 2 : left; return { two, w, h, box: { spine, top, width: w - right - spine, height: h - top - bottom }, view: { cx: two ? spine : spine + 40, cy: h / 2, far: Math.max(w, h) * 1.45 }, area: [two ? left : spine, top, w - right, h - bottom] }; };
  let room = null; const dpr = () => Math.min(win.devicePixelRatio || 1, SHARP), kind = () => (room.two ? 'two' : 'one');
  const snap = (n, scale = SHARP) => { const k = pages.has(n) || scale === SHARP ? n : `${n} 粗`; if (!pages.has(k)) pages.set(k, paper.upload(printer.print(Math.min(win.devicePixelRatio || 1, scale)))); return pages.get(k); }; // 粗：連翻中間那幾張，翻完就丟
  const blank = () => (plain ??= paper.upload(printer.print(1, { bare: true })));
  function open() { win.clearTimeout(spare); if (leaves.length) return; const { two, w, h } = room ?? {}; room = size(); if (two !== room.two || w !== room.w || h !== room.h) forget(); goal = now(); blank(); paper.fit(room.w, room.h, dpr()); canvas.hidden = false; }
  function clear() { const b = leaves.find(l => l.lid), closed = b && ((b.held ? 0 : b.run ? b.run.b : Math.round(b.lift)) === 1) !== b.fore; win.cancelAnimationFrame(raf); raf = 0; fading = 0; for (const [k, t] of pages) if (dirty || !(Math.abs(k - now()) <= 1)) { paper.drop(t); pages.delete(k); } dirty = false; leaves = []; flats = []; later(); canvas.hidden = true; loose = false; delete canvas.dataset.cover; if (b) lid.rest(closed); }
  function finish(soft = false) { if (soft && loose && room.w === page.clientWidth && room.h === page.clientHeight) return; drag = null; if (!leaves.length) return; /* soft：內容剛送到、重新排版；書的大小沒變，照樣翻完 */ const n = goal, own = loose; clear(); if (!own && now() !== n) show(n); settled(); }
  // 停著的時候先把這一頁和前後一頁印好（一次一張）：按下去、拉起來就有。畫面上的字、記號、圖一變就丟掉重印
  function forget(only = null) { if (!canvas.hidden) { dirty = true; return; } for (const [k, t] of pages) if (!only || only.has(k)) { paper.drop(t); pages.delete(k); } later(); }
  function later(ms = 300) { win.clearTimeout(spare); if (!events.signal.aborted) spare = win.setTimeout(prepare, ms); }
  function prepare() {
    if (!canvas.hidden || page.ownerDocument.hidden || !room || !ready()) return; const old = now(), n = [old, ...(room.two ? [old + 1] : []), old - 1].find(n => n >= 0 && n <= last() && !pages.has(n)); if (n === undefined) return;
    if (n !== old) show(n); snap(n); if (n !== old) show(old); seen.takeRecords(); later(80);
  }
  const OWN = '.story-turn, .story-book-under, .story-book-name, .story-cover', own = e => e.nodeType === 1 && /story-(cover|turn|leaf)/.test(e.className), mine = r => { const e = r.target.nodeType === 1 ? r.target : r.target.parentElement; return !!e?.closest(OWN) || r.attributeName === 'data-front' || (r.attributeName === 'style' && (e === page || e?.className === 'story-book-body')) || (r.type === 'childList' && [...r.addedNodes, ...r.removedNodes].every(own)); }; // 翻頁自己弄的，不算變了
  const seen = new win.MutationObserver(all => { const real = all.filter(r => !mine(r)); if (!real.length) return; const spots = real.map(r => r.target.closest?.('.story-photo, .story-face')); forget(spots.every(Boolean) ? new Set(spots.map(where)) : null); }); /* 只是某一頁的圖畫好了：只重印那一頁 */ seen.observe(page, { subtree: true, childList: true, characterData: true, attributes: true });
  const whole = () => room.area, half = right => { const [a, b, c, d] = room.area; return right ? [room.w / 2, b, c, d] : [a, b, room.w / 2, d]; };
  const lean = (v, up = 0) => clamp(0.24 * (2 * v - 1) + 0.5 * up, -0.42, 0.42);
  /** 夾進一張紙：從現在這一頁翻到 n。n 是 null＝前後沒有了，只掀得起一點 */
  function leaf(n, fore, v, scale) {
    if (fading || (leaves.length && leaves[0].fore !== fore)) finish(); open(); const old = now(), before = snap(old, scale), fresh = n === null ? null : (show(n), room.two || !fore ? snap(n, scale) : null), first = !leaves.length;
    if (n === null) { if (room.two || fore) flats = [{ page: plain, part: room.two ? half(fore) : whole() }]; } else if (first) flats = room.two ? [{ page: before, part: half(!fore) }] : fore ? [] : [{ page: before, part: whole() }];
    const l = { fore, from: old, to: n, lift: 0, bend: BEND[kind()], tilt: lean(v), order: leaves.length, speed: 0, run: null, right: fore ? before : fresh ?? plain, left: room.two ? (fore ? fresh ?? plain : before) : null }; leaves.push(l); return l;
  }
  function let_go(l, to, ms, start = win.performance.now(), hit = 1.6) { l.run = { a: l.lift, b: to, v0: clamp(l.speed * ms, -2.5, 2.5), v1: (to - l.lift) * hit, t0: start, ms, land: to === 0 || room.two || !l.fore ? LAND : 0 }; wake(); }
  /** 書皮：整片硬板，不彎。fore 翻開、不然就是闔上；底下一直是真的那一頁 */
  function plank(fore) {
    open(); if (!pages.has('cover')) pages.set('cover', paper.upload(printer.cover(dpr()))); const l = { fore, from: now(), to: now(), lift: 0, bend: 0, tilt: 0, order: 0, speed: 0, run: null, right: pages.get('cover'), left: null, hard: true, lid: true, box: { spine: 0, top: 0, width: room.w, height: room.h } }; leaves.push(l); flats = []; loose = true; canvas.dataset.cover = '1'; if (fore) lid.el.dataset.away = '1'; return l;
  }
  function board(fore) { if (drag?.leaf) return; finish(); turned(); const l = plank(fore); l.speed = 0.0003; let_go(l, 1, fore ? COVER : COVER * 0.8, win.performance.now(), 1.2); rustle(); }
  const wake = () => { raf ||= win.requestAnimationFrame(frame); };
  function step(l, t) { // 回傳：下一格還要不要動
    if (l.held) { const h = l.held, box = l.box ?? room.box, firm = l.hard ? 0 : 1, was = l.lift, up = (h.y0 - h.y) / room.h; l.tilt = l.hard ? 0 : lean(h.v, up); let want = h.x - h.x0; if (l.to === null) want = Math.sign(want) * 46 * (1 - Math.exp(-Math.abs(want) / 140)); const near = Math.min(1, Math.max(0, l.fore ? -want : want) / 30), at = bend => follow({ ...l, bend }, box, room.view, h.u, h.v, h.base + want) * near; l.lift = at(l.bend); /* near：剛抓起來從平的開始，不會彈一下 */ const dt = t - (h.t ?? t); if (dt > 0) l.speed = l.speed * 0.4 + (l.lift - was) / dt * 0.6; h.t = t;
      h.angle = look({ ...l, bend: firm * HOLD[kind()], lift: at(firm * HOLD[kind()]) }, box, room.view, 1, h.v).angle; const over = l.to !== null && h.angle >= HALF[room.two || l.fore ? kind() : l.lid ? 'lid' : 'back']; h.over = over; /* 用固定的彎度量，不受過了門檻的變化影響 */ const aim = firm * (over ? OVER : HOLD)[kind()], gap = aim - l.bend; l.bend = Math.abs(gap) < 0.004 ? aim : l.bend + gap * clamp(dt / 70, 0.05, 0.6); return l.bend !== aim; }
    const r = l.run; if (!r) return false; const k = (t - r.t0) / r.ms; if (k <= 0) return true; if (!l.hard) l.bend += (BEND[kind()] - l.bend) * 0.12;
    if (k < 1) { l.lift = clamp(curve(k, r.a, r.b, r.v0, r.v1), 0, 1); return true; } const q = r.land ? (t - r.t0 - r.ms) / r.land : 1; const slant = Math.abs(l.tilt) * 0.6, dip = q < 1 ? (0.055 + slant) / (1 + l.bend + slant) * Math.sin(Math.PI * q) * (1 - q) : 0; l.lift = r.b ? 1 - dip : dip; if (q < 1) return true; l.run = null; return false;
  }
  function frame(t) {
    raf = 0; if (!leaves.length) return; let more = false; if (!fading) for (const l of leaves) more = step(l, t) || more; const rest = !more && !leaves.some(l => l.held || l.run);
    if (rest && !fading && leaves[0].lid) { clear(); settled(); return; }
    if (rest && !fading) { fading = t; if (!loose && now() !== goal) show(goal); settled(); } let seen = leaves, base = flats;
    if (fading) { const top = leaves.at(-1), gone = !room.two && (top.fore ? top.lift === 1 : top.lift === 0), k = gone ? 1 : (t - fading) / FADE; if (k >= 1) { clear(); settled(); return; } top.fade = 1 - k; seen = [top]; base = []; more = true; }
    paper.draw({ leaves: seen, flats: base, plain, box: room.box, view: room.view, area: room.area }); drawn++; if (more) wake();
  }
  /** 自己翻到 n：一頁就翻一張，很多頁就快速翻幾張 */
  function go(n) {
    if (drag?.leaf) return; if (leaves.length && !fading) { const top = leaves.at(-1), back = Math.sign(n - goal) === (top.fore ? -1 : 1); if (back && n === top.from && top.run?.b === 1) { goal = n; let_go(top, 0, TURN * clamp(0.35 + top.lift * 0.65, 0.35, 1)); return; } if (back || leaves.length >= MOST || leaves.some(l => l.run?.b === 0)) finish(); }
    if (fading || loose) finish(); const from = leaves.length ? goal : now(), far = Math.abs(n - from), fore = n > from; if (!far) return; const many = Math.min(MOST, far), t = win.performance.now(); turned(); rustle();
    for (let i = 1; i <= many; i++) { const l = leaf(i === many ? n : from + Math.round((n - from) * i / many), fore, 0.9, many > 1 && i > 1 && i < many ? 1 : SHARP); goal = l.to; l.speed = many > 1 ? 0.0028 : 0.0021; let_go(l, 1, many > 1 ? RIFFLE : TURN, t + (i - 1) * NEXT); } settled();
  }
  /** 換一章、換邊：change() 把整本的內容換掉，中間快速翻過幾張，落在新的那一頁 */
  function swap(fore, change) {
    finish(); open(); const was = snap(now()); pages.delete(now()); for (const t of pages.values()) paper.drop(t); pages.clear(); /* 舊那一章先印好的不能用了 */ pages.set('was', was); change(); goal = now(); loose = true; const { two } = room, fresh = snap(goal), many = MOST - 1, t = win.performance.now(); flats = two ? [{ page: was, part: half(!fore) }] : fore ? [] : [{ page: was, part: whole() }];
    for (let i = 0; i < many; i++) { const start = i ? plain : was, end = i === many - 1 ? fresh : plain, l = { fore, from: null, to: goal, lift: 0, bend: BEND[kind()], tilt: lean(0.9), order: i, speed: 0.0022, run: null, right: fore ? start : end, left: two ? (fore ? end : start) : null }; leaves.push(l); let_go(l, 1, RIFFLE, t + i * NEXT); } rustle();
  }
  /** 開封面：硬殼整片不彎、起頭慢、影子最重；後面跟著扉頁那一張。停在扉頁（第一次翻開）就只翻封面 */
  async function cover(el) {
    await printer.load('cover'); if (!el.isConnected || leaves.length || events.signal.aborted) return false; open(); const t = win.performance.now(), front = paper.upload(printer.cover(dpr())); pages.set('cover', front); el.remove(); const at = now(), led = page.querySelector('.story-front') !== null; let back = plain; if (led && at > 0) { show(0); back = snap(0); show(at); } const shut = { fore: true, from: null, to: goal, lift: 0, bend: 0, tilt: 0, order: 0, speed: 0.0003, run: null, right: front, left: null, hard: true, box: { spine: 0, top: 0, width: room.w, height: room.h } }, fly = { fore: true, from: null, to: goal, lift: 0, bend: BEND.one, tilt: lean(0.8), order: 1, speed: 0.0012, run: null, right: back, left: null };
    leaves.push(shut); let_go(shut, 1, COVER, t, 1.2); if (!led || at > 0) { leaves.push(fly); let_go(fly, 1, TURN, t + COVER * 0.5); } loose = true; canvas.dataset.cover = '1'; rustle(); return true;
  }
  // ---- 手指
  function take(event) { const dx = event.clientX - drag.x, fore = dx < 0, cover = drag.on === lid?.el; if (cover && (!fore || !bound)) { drag = null; return; } if (leaves.length) finish(); turned(); const target = now() + (fore ? 1 : -1), v = clamp((drag.y - size().box.top) / size().box.height, 0, 1), l = cover || (!fore && now() === 0 && bound && lid.can()) ? plank(fore) : leaf(target >= 0 && target <= last() ? target : null, fore, v); goal = l.from;
    const box = l.box ?? room.box, { spine, width } = box, s = (drag.x - spine) / width, u = fore ? (s > 0.72 ? Math.min(1, s) : s > 0 ? 0.72 : 1) : room.two && s < 0 ? clamp(-s, 0.72, 1) : 1; if (!l.hard) l.bend = BEND[kind()];
    l.held = { x0: drag.x, y0: drag.y, x: event.clientX, y: event.clientY, u, v, base: !fore && !room.two ? spine - 6 : look(l, box, room.view, u, v).x, t: null }; drag.leaf = l; moved = true; try { drag.on.setPointerCapture(drag.id); } catch { /* 手指剛好離開 */ } wake(); }
  function release(flick = 0) { const l = drag?.leaf; drag = null; if (!l?.held) return; step(l, win.performance.now()); const h = l.held, way = l.fore ? -1 : 1; l.held = null; const go = l.to !== null && (flick ? Math.sign(flick) === way : h.over); if (win.performance.now() - (h.moved ?? 0) > 70) l.speed = 0;
    const left = go ? 1 - l.lift : l.lift; if (go) { goal = l.to; rustle(); settled(); } let_go(l, go ? 1 : 0, clamp(TURN * (0.3 + left * 0.75), 170, TURN), win.performance.now(), go ? 1.3 : 0.7); }
  for (const at of lid ? [stage, lid.el] : [stage]) {
  on(at, 'pointerdown', event => { fingers.add(event.pointerId); moved = false; if (drag || fingers.size > 1) { release(); drag = null; return; } if (event.button > 0 || !ready()) return; drag = { id: event.pointerId, x: event.clientX, y: event.clientY, leaf: null, trail: [], on: at }; }, { passive: true });
  on(at, 'pointermove', event => { if (!drag || event.pointerId !== drag.id) return; const t = win.performance.now(); drag.trail.push([t, event.clientX]); while (drag.trail.length > 2 && t - drag.trail[0][0] > 90) drag.trail.shift(); if (!drag.leaf) { const dx = Math.abs(event.clientX - drag.x), dy = Math.abs(event.clientY - drag.y); if (dy > 14 && dy > dx) { drag = null; return; } if (dx < GRAB || dx < dy * 1.2) return; take(event); return; } const h = drag.leaf.held; if (!h) return; h.x = event.clientX; h.y = event.clientY; h.moved = t; wake(); }, { passive: true });
  const up = event => { if (event.type === 'lostpointercapture' && event.target !== event.currentTarget) return; /* 改由整頁接手時，原本那個東西也會報一次 */ fingers.delete(event.pointerId); if (!drag || event.pointerId !== drag.id) return; const [a, b] = [drag.trail[0], drag.trail.at(-1)], t = win.performance.now(), v = a && b && b[0] > a[0] && t - b[0] < 60 ? (b[1] - a[1]) / (b[0] - a[0]) : 0; if (drag.leaf?.held && event.type === 'pointerup') { drag.leaf.held.x = event.clientX; drag.leaf.held.y = event.clientY; } release(event.type === 'pointerup' && Math.abs(v) >= FLICK ? v : 0); drag = null; };
  for (const type of ['pointerup', 'pointercancel', 'lostpointercapture']) on(at, type, up);
  on(at, 'click', event => { if (moved && event.detail) { event.stopPropagation(); event.preventDefault(); } moved = false; }, { capture: true }); // 拖過的那一下不算點；鍵盤按的（detail 0）一定算
  }
  on(win, 'blur', () => release()); on(page.ownerDocument, 'visibilitychange', () => { if (page.ownerDocument.hidden) finish(); });
  return { go, swap, cover, board, bind: () => printer.load('cover').catch(() => {}).then(() => { bound = true; }), bound: () => bound, finish, busy: () => !canvas.hidden, goal: () => (leaves.length && !loose ? goal : now()), warm: () => printer.ready().then(() => { if (leaves.length || events.signal.aborted) return; forget(); if (plain) paper.drop(plain); plain = null; room = size(); paper.fit(room.w, room.h, dpr()); blank(); }), state: () => ({ leaves: leaves.map(l => ({ lift: l.lift, bend: l.bend, held: !!l.held, over: l.held?.over ?? false, under: l.held ? look(l, l.box ?? room.box, room.view, l.held.u, l.held.v).x - l.held.base + l.held.x0 : null, angle: l.held?.angle ?? (room ? look(l, room.box, room.view, 1, 0.9).angle : 0) })), drawn, raf: raf !== 0, textures: pages.size }), close() { events.abort(); seen.disconnect(); win.clearTimeout(spare); dirty = true; clear(); if (plain) paper.drop(plain); plain = null; paper.close(); printer.close(); canvas.remove(); } };
}
