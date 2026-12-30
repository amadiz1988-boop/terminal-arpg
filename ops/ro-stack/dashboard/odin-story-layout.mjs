// G8L-211 手札內頁的排法，照老插圖書：一頁最多一張圖、圖盡可能大，字繞著圖走（shape-outside）；左右輪流。
// 人像：偏一邊，臉和頭髮都在紙裡，只有肩膀伸出紙邊。過場圖直接畫在紙上，左右伸到紙邊，下緣讓出一道弧給字。貼上的照片：一半寬，字繞在旁邊。橫式是攤開兩頁，圖可以跨過中縫。
// odin-story-book.mjs 給每一塊有什麼（plan），這裡決定多大、放哪、一頁放幾條；放不下先縮圖，再把後面的換到下一頁，字一個都不少。人像的輪廓要圖載到才知道（edgesOf），之前先用一般半身的樣子。
import { edgesOf } from './odin-story-ink.mjs';
import { CAP, drawCap, drawSprig } from './odin-story-flora.mjs';
const EM = 17, LINE = 28, GAP = 9, SCALE = [1, 0.93, 0.86, 0.79, 0.72], STEP = 4; // 一個字、一行、字離圖、放不下時縮幾級、輪廓幾點一格
const BUST = { ratio: 1.02, l: [0.42, 0.36, 0.31, 0.29, 0.27, 0.25, 0.24, 0.23, 0.23, 0.23, 0.23, 0.24, 0.25, 0.22, 0.21, 0.2, 0.19, 0.16, 0.11, 0.07, 0.05, 0.03, 0.02, 0.01], r: [0.57, 0.64, 0.68, 0.71, 0.73, 0.74, 0.75, 0.76, 0.76, 0.76, 0.76, 0.76, 0.74, 0.77, 0.79, 0.8, 0.82, 0.85, 0.89, 0.92, 0.95, 0.97, 0.98, 0.99] }; // 540 張人像的中間值
const at = (list, t) => list[Math.min(list.length - 1, Math.max(0, Math.floor(t * list.length)))];

export function createLayout({ page, body, redo, win = page.ownerDocument.defaultView }) {
  const doc = page.ownerDocument, css = e => win.getComputedStyle(e), make = (tag, cls) => { const e = doc.createElement(tag); e.className = cls; e.setAttribute('aria-hidden', 'true'); return e; }; page.dataset.laid = '1'; let plan = [], two = false, H = 0, used = 0, room = null; // used：這一欄上面已經用掉多高
  const px = (e, o) => { for (const [k, v] of Object.entries(o)) e.style[k] = v === '' ? '' : `${Math.round(v * 2) / 2}px`; };

  /** 讓字繞開：放在這一欄最前面的浮動塊。edge(y)：那一高度圖靠字那一邊在哪（欄裡的點），沒有圖回 null；side：圖在哪一邊；least：一行至少留多寬，不夠就整段讓給圖（hold：照留） */
  function wrap(w, tall, edge, side, least, hold = false) {
    const n = Math.floor(Math.min(tall, H - used) / STEP), rows = []; for (let i = 0; i < n; i++) { let near = null; for (let k = -GAP; k <= GAP; k += STEP / 2) { const e = edge(i * STEP + k); if (e === null) continue; const v = side === 'right' ? e - Math.sqrt(GAP * GAP - k * k) : w - e - Math.sqrt(GAP * GAP - k * k); near = near === null ? v : Math.min(near, v); } let free = near === null ? w : Math.min(w, Math.floor(near / EM + 0.02) * EM); if (free < least) free = hold ? least : 0; rows.push(free); }
    const first = rows.findIndex(v => v > 0), shut = first < 0 ? -1 : rows.indexOf(0, first); if (shut > 0 && !two) rows.fill(0, shut); /* 寫到圖旁邊放不下了：剩下的都到圖下面，不再插一行回來 */ let last = -1; for (let i = 0; i < n; i++) if (!rows[i]) { if (last >= 0 && i - last > 1 && (i - last) * STEP < LINE * 2) rows.fill(0, last, i); last = i; } while (rows.length && rows.at(-1) === w) rows.pop(); if (!rows.length) return null; // 兩段讓開的中間不到兩行：一起讓
    const free = Math.min(...rows), wide = w - free, e = make('i', 'story-wrap'), x = v => (side === 'right' ? v - free : w - v), pts = rows.flatMap((v, i) => [[x(v), i * STEP], [x(v), (i + 1) * STEP]]).filter(([v], i, all) => v !== all[i - 1]?.[0] || v !== all[i + 1]?.[0]), far = side === 'right' ? wide : 0; e.style.float = side; px(e, { width: wide, height: rows.length * STEP }); e.style.shapeOutside = `polygon(${[[far, 0], ...pts, [far, rows.length * STEP]].map(([a, b]) => `${a}px ${b}px`).join()})`; return e;
  }
  const gap = h => { const e = make('i', 'story-gap'); px(e, { height: h }); return e; }, sprig = () => { const e = make('div', 'story-orn'); e.append(make('canvas', '')); return e; };
  const flow = groups => groups.flatMap((g, i) => (i ? [sprig(), ...g] : g));

  // 人像：頭髮最寬的地方貼著紙邊裡面，肩膀伸出去的部分裁掉
  function bust(u, h, side, near, far) { // near：頭髮最外側停在哪；far：紙邊
    const src = u.pic.querySelector('img').dataset.src, E = edgesOf(src) ?? BUST, w = h * E.ratio, up = [...E.l.keys()].filter(i => i >= 1 && i < E.l.length * 0.58), hair = { l: Math.min(...up.map(i => E.l[i])), r: Math.max(...up.map(i => E.r[i])) }; u.guess = E === BUST ? src : null; if (E.small && h > E.small * 2) return bust(u, E.small * 2, side, near, far);
    const x = side === 'right' ? near - hair.r * w : near - hair.l * w; return { w, h, x, hair, edge: y => (y < 0 || y > h * 0.93 ? null : x + w * (side === 'right' ? at(E.l, y / h) : at(E.r, y / h))), far };
  }
  const lift = (u, y) => { u.pic.style.transform = `translateY(${Math.round(y * 2) / 2}px)`; };
  /** 圖不在分欄裡：掛在整個內頁上，自己站到那一塊所在的那一欄。留在分欄裡的話，伸出上緣的那截 WebKit 會畫到前一頁的底下（位移也一樣） */
  function stand(u) { const r = u.pic && u.el.getClientRects()[0]; if (!r) return; const b = body.getBoundingClientRect(); px(u.pic.parentNode, { left: r.left - b.left, top: r.top - b.top }); }
  function setBust(u, f, top, side, foot = Infinity) { const left = side === 'right' ? f.x : Math.max(f.x, f.far), right = side === 'right' ? Math.min(f.x + f.w, f.far) : f.x + f.w, tall = Math.min(f.h, foot - top); px(u.pic, { left, width: right - left, height: tall }); lift(u, top); px(u.pic.firstElementChild, { left: f.x - left, top: 0, width: f.w, height: f.h }); }
  function setScene(u, x, y, w, h, { bleed = '', low = '', side = 'right', box = null } = {}) {
    px(u.pic, { left: x, width: w, height: h }); lift(u, y); u.pic.dataset.at = side; const c = u.pic.querySelector('.story-ink'); c.dataset.full ??= c.dataset.box ?? ''; const set = { box: box ? box.map(Math.round).join() : c.dataset.full, bleed, low }; for (const [k, v] of Object.entries(set)) if ((c.dataset[k] ?? '') !== v) { if (v) c.dataset[k] = v; else delete c.dataset[k]; }
  }
  const crop = (u, T) => { const c = u.pic.querySelector('.story-ink'), b = (c.dataset.full ?? c.dataset.box ?? '').split(',').map(Number); if (b.length !== 4 || b[2] / b[3] >= T) return null; const h = b[2] / T; return [b[0], b[1] + (b[3] - h) * 0.12, b[2], h]; }; // 橫式：照原來的寬，上下裁一點
  const ratio = u => Number(u.pic.style.getPropertyValue('--r')) || 0.667, photo = u => u.pic.dataset.as === 'photo', scene = u => u.el.dataset.pic === 'scene';
  const words = u => u.all.slice(0, u.n), fit = u => (u.pic ? words(u) : u.all);

  function crown(u, on) { // 每章第一個字
    const p = u.first && u.all[0]?.[0].querySelector?.('.story-clue-page'); if (!p) return false; const was = p.previousElementSibling?.matches('.story-cap'), letter = [...p.textContent][0]; if (!on || !/\p{Script=Han}/u.test(letter)) { if (was) { p.previousElementSibling.remove(); p.firstElementChild.replaceWith(letter); p.normalize(); } return false; }
    if (!was) { const c = make('canvas', 'story-cap'), sr = doc.createElement('span'), node = p.firstChild; sr.className = 'story-sr'; sr.textContent = letter; node.data = node.data.slice(letter.length); p.prepend(sr); p.before(c); drawCap(c, letter, css(body).fontFamily); } return true;
  }
  const split = u => { u.persons = two && u.pic && u.el.dataset.pic === 'face' ? words(u).flatMap(g => g.filter(e => e.matches('.story-clue')).flatMap(e => [...e.querySelectorAll('.story-person')])).slice(0, 1) : []; }; // 橫式：他的話放在人像旁邊，那條線索在另一頁
  const home = u => { for (const g of u.all) for (const e of g) if (e.story?.words && !e.story.away) { e.append(e.story.words, ...e.story.hint); delete e.dataset.said; } }; // 名字和那句話寫在線索裡，提示前面

  const shift = (u, y) => { for (const e of [u.a, u.pic?.parentNode]) if (e) e.style.transform = y ? `translateY(${y}px)` : ''; }; // 整塊往下移
  function put(u) { // 照現在的大小（s）、條數（n）排一次
    home(u); used = 0; shift(u, 0); u.el.dataset.snug = !two && u.s > 2 ? '1' : ''; /* 縮了還放不下：對話也繞在人像旁邊 */ const { a, b, spill } = u, S = SCALE[u.s], shown = fit(u), rest = u.pic ? u.all.slice(u.n) : [], later = rest.length > 0 || u.late, end = later ? u.foot : [...u.foot, ...u.tail]; u.el.dataset.small = two && u.s > 2 ? '1' : ''; spill.hidden = !later; spill.firstElementChild.replaceChildren(...flow(rest), ...(later ? u.tail : [])); b.replaceChildren(); const capped = crown(u, true);
    if (!u.pic) { a.replaceChildren(...u.head, ...flow(shown), ...end); return; }
    if (two) { wide(u, S, shown, end); return; }
    const w = a.clientWidth, side = u.side, right = side === 'right', mirror = x => (right ? x : w - x), top = u.head.length ? u.headTall : 0, heading = shown[0]?.[0].querySelector?.('h4')?.textContent.length * 19 || 0; let lead = 0, W_ = null; used = top;
    const { l: pl, r: pr } = room, edge = right ? pr : pl; // 紙邊
    if (!scene(u)) {
      let h = Math.min(H * 0.58, 360) * S, f = null; for (let i = 0; i < 14; i++) { f = bust(u, h, side, right ? edge - 3 : edge + 3, edge); const e = f.x + f.w * (right ? f.hair.l : f.hair.r), free = right ? e - GAP : w - e - GAP; if (free >= (i < 7 ? 7 : 6.1) * EM) break; h *= 0.94; } // 帽簷很寬的再縮一點：旁邊也要放得下一行，不空行
      let y = top ? top + 2 : 4; /* 頭髮不碰「主線／支線」和章名 */ const beside = f.edge(12 - y), free = beside === null ? w : right ? beside - GAP : w - beside - GAP; if (heading > free && !top) { y += LINE; } setBust(u, f, y, side); W_ = wrap(w, y - top + h, v => f.edge(v + top - y), side, 6 * EM);
    } else if (photo(u)) {
      const r = ratio(u); let pw = Math.min(0.72 * w, H * 0.56 * r) * S; if (!shown.length && !end.length) pw = Math.min(w, H * 0.86 * r); const ph = pw / r, x = right ? pr + 4 - pw : pl - 4, y = top + (heading > (right ? x + 5 - GAP : w - x - pw + 5 - GAP) ? LINE + 4 : 0), bare = !shown.length && !end.length; setScene(u, bare ? (w - pw) / 2 : x, bare ? (H - ph) * 0.36 : y, pw, ph, { side });
      if (!bare) W_ = wrap(w, y - top + ph + GAP, v => { const q = v + top - y; return q < 8 || q > ph - 4 ? null : right ? x + 5 : x + pw - 5; }, side, 6 * EM);
    } else {
      const r = ratio(u), pw = pr - pl, bare = !shown.length && !end.length, ph = bare ? pw / r : Math.min(pw / r, H * 0.86), y = top ? top - 8 : bare ? Math.max(-room.up, (H - ph) * 0.36) : -Math.min(room.up, 40);
      if (bare) setScene(u, pl, y, pw, Math.min(ph, H - y + 20), { bleed: 'lr', side }); else {
        const A = ph * (0.72 - 0.045 * u.s), B = ph * 0.4, curve = 3.6; setScene(u, pl, y, pw, ph, { bleed: right ? 'lr' : 'lr', low: `${side},${(A / ph).toFixed(3)},0.4,${curve}`, side }); lead = y + A + 26 - top; used = top + lead;
        W_ = wrap(w, y + ph - 10 - lead - top, v => { const q = v + lead + top - y; if (q > ph - 10) return null; const t = Math.min(1, Math.max(0, (q - A) / B)) ** (1 / curve) * pw; return right ? pl + t : pr - t; }, side, capped ? CAP + 12 + 6 * EM : 7 * EM, true);
      }
    }
    a.replaceChildren(...u.head, ...(lead > 0 ? [gap(lead)] : []), ...(W_ ? [W_] : []), ...flow(shown), ...end); void mirror;
  }
  function wide(u, S, shown, end) { // 橫式：a 左頁、b 右頁
    const w = u.a.clientWidth, second = u.b.offsetLeft - u.a.offsetLeft, seam = (w + second) / 2, { r: pr, up, down } = room, tall = H + up + down, top = -up; split(u); let left = [...u.head], right = [], L = null, R = null;
    if (!scene(u)) {
      const h = Math.min(300, tall - 14) * (1 - (1 - S) * 1.3), y = H + down - h, f = bust(u, h, 'right', seam - 12, pr); setBust(u, f, y, 'right', H + down); u.pic.style.width = `${f.w}px`; const said = u.persons; for (const p of said) p.closest('.story-clue').dataset.said = '1'; left.push(...said); right.push(...flow(shown), ...end); L = wrap(w, y + h, v => { const e = f.edge(v - y); return e === null ? null : e; }, 'right', 6 * EM); const over = v => { const q = (v - y) / h; return q < 0 || q > 0.98 ? null : f.x + f.w * at((edgesOf(u.pic.querySelector('img').dataset.src) ?? BUST).r, q) - second; }; R = wrap(w, y + h, v => { const e = over(v); return e !== null && e > 0 ? e : null; }, 'left', 8 * EM);
    } else if (photo(u)) {
      const r = ratio(u), h = Math.min(tall - 24, (w - 20) / r) * (1 - (1 - S) * 0.5), pw = h * r; setScene(u, (w - pw) / 2, (H - h) / 2 - (up - down) / 2, pw, h, { side: 'right' }); (left.length ? left : right).push(...flow(shown), ...end); if (left.length) px(u.pic, { left: second + (w - pw) / 2 });
    } else {
      const both = shown.length > 1 && !u.head.length, r = ratio(u), high = both ? tall : H + up + 2, pw = Math.min(both ? 318 : 344, high * Math.max(r, 0.9)), h = Math.min(high, pw / r), x = both ? seam - pw / 2 : seam - 22, box = crop(u, pw / h); setScene(u, x, h < tall - 30 ? (H - h) / 2 : top, pw, h, { side: 'right', box, bleed: both && h >= tall - 30 ? 'b' : '' });
      if (both) { left.push(...shown[0]); right.push(...flow(shown.slice(1)), ...end); } else left.push(...flow(shown), ...end); const inside = v => v > -30 && v < H + down; L = wrap(w, H + down, v => (inside(v) ? x : null), 'right', 6 * EM); R = both ? wrap(w, H + down, v => (inside(v) ? x + pw - second : null), 'left', 6 * EM) : null;
    }
    u.a.replaceChildren(...(L ? [L] : []), ...left); u.b.replaceChildren(...(R ? [R] : []), ...right);
  }
  function over(u) { const r = u.el.getClientRects(); return !!u.pic && (r.length > 1 || (r[0]?.height ?? 0) > H + 2); }

  /** 線索提示左邊那條線：照每一行真正起頭的地方畫，跟著圖的輪廓彎 */
  function bars(u) { for (const h of u.el.querySelectorAll('.story-clue-hint')) bar(h); for (const h of u.spill.querySelectorAll('.story-clue-hint')) bar(h); }
  function bar(h) {
    const c = h.querySelector('.story-bar') ?? h.appendChild(make('canvas', 'story-bar')), range = doc.createRange(), rows = new Map(), o = h.getClientRects()[0]; if (!o) return; range.selectNodeContents(h); range.setEndBefore(c); for (const q of range.getClientRects()) { if (!q.width || q.height > LINE * 1.4) continue; const y = Math.round((q.top + q.height / 2 - o.top) / 8) * 8; rows.set(y, Math.min(rows.get(y) ?? 1e9, q.left - o.left)); }
    const pts = [...rows].sort((p, q) => p[0] - q[0]).map(([y, x]) => [x - 12, y]); if (!pts.length) return; if (Math.max(...pts.map(p => p[0])) - Math.min(...pts.map(p => p[0])) > 4) { c.hidden = true; return; } c.hidden = false; /* 只畫直的；橫式還繞著人像的那幾行就不畫 */ const x0 = Math.min(...pts.map(p => p[0])) - 2, wide = Math.max(...pts.map(p => p[0])) + 3 - x0, tall = o.height, k = Math.min(2, win.devicePixelRatio || 1), key = `${pts.join()} ${tall}`; if (c.dataset.done === key) return; px(c, { left: x0, top: 0, width: wide, height: tall }); c.width = Math.ceil(wide * k); c.height = Math.ceil(tall * k); const g = c.getContext('2d'); g.scale(k, k); g.translate(-x0, 0); g.lineCap = 'round'; g.lineWidth = 1.6; g.strokeStyle = css(h).getPropertyValue('--story-ink') || '#8a4a16'; g.globalAlpha = 0.75; g.beginPath(); g.moveTo(pts[0][0], 4); g.lineTo(...pts[0]);
    for (let i = 1; i < pts.length; i++) { const [a, b] = pts[i - 1], [x, y] = pts[i], m = (b + y) / 2; g.bezierCurveTo(a, m, x, m, x, y); } g.lineTo(pts.at(-1)[0], tall - 4); g.stroke(); c.dataset.done = key;
  }
  function finish(list) { for (const u of list) { stand(u); sink(u); bars(u); } for (const c of body.querySelectorAll('.story-orn > canvas')) if (!c.dataset.done) drawSprig(c); }

  /** 人像、相片那一頁寫不滿七成二：結尾放一朵小花，整組往下，上面留三、下面留四 */
  function sink(u) {
    if (two || !u.pic || (scene(u) && !photo(u)) || u.head.length || !u.spill.hidden) return; const top = u.a.getBoundingClientRect().top, foot = () => Math.max(u.pic.getBoundingClientRect().bottom, u.a.lastElementChild?.getBoundingClientRect().bottom ?? 0) - top; if (foot() > H * 0.72) return;
    const flower = sprig(); flower.dataset.end = '1'; if (u.tail.length && u.tail[0].parentNode === u.a) u.tail[0].before(flower); else u.a.append(flower); const free = H - foot(); if (free > 0) shift(u, Math.round(free * 3 / 7));
  }
  const back = u => { const v = u.lent; v.all[0] = u.all.shift(); v.all[0][0].story.away = false; u.lent = null; return v; };
  function settle(work) { // 一輪一起排、一起量：放得下就試著多放一條，放不下就退回、縮圖、換到下一頁
    for (let round = 0; round < 14 && work.size; round++) {
      for (const u of work) put(u); const bad = [...work].map(u => [u, over(u)]); work = new Set();
      for (const [u, full] of bad) {
        if (!full) { if (u.pic && !u.full && u.n < u.all.length) { u.n++; u.grow = true; work.add(u); } continue; }
        if (u.grow) { u.n--; u.grow = false; u.full = true; work.add(u); } else if (u.s < SCALE.length - 1) { u.s++; u.full = true; work.add(u); } else if (u.lent) { crown(u, false); const v = back(u); u.n = u.all.length ? 1 : 0; u.s = 0; v.s = 0; v.full = false; work.add(u); work.add(v); } else if (u.n > 1) { u.n--; work.add(u); } else if (u.tail.length && !u.late && u.n === u.all.length) { u.late = true; u.s = 0; work.add(u); } else if (two && u.n === 1) { u.n = 0; u.s = 0; work.add(u); }
      }
    }
  }
  /** 重排會把節點拆下再放回，鍵盤焦點會掉：還給原來那顆 */
  const keep = f => (...a) => { const was = body.ownerDocument.activeElement, mine = was && was !== body && body.contains(was); f(...a); if (mine && body.contains(was) && body.ownerDocument.activeElement !== was) was.focus({ preventScroll: true }); };
  return {
    /** list：[{ el, a, b, spill, pic, head, foot, first, all: [[線索, …], …], own }]，spread：攤開兩頁 */
    lay: keep((list, spread) => {
      plan = list; two = spread; const box = css(body); H = body.clientHeight - parseFloat(box.paddingTop) - parseFloat(box.paddingBottom); if (H <= 0 || !plan.length) return; const s = css(page), [, right, , left] = s.getPropertyValue('--leaf').trim().split(/\s+/).map(parseFloat), inL = parseFloat(box.paddingLeft), sheet = body.parentNode, frame = sheet.getBoundingClientRect(), pad = css(sheet);
      room = { l: left + 4 - frame.left - inL, r: page.clientWidth - right - 2 - frame.left - inL, up: page.dataset.side === '1' && !two ? 0 : Math.max(0, parseFloat(pad.paddingTop) - 2), down: Math.max(0, parseFloat(pad.paddingBottom) - 2) };
      let n = 0; for (const c of body.querySelectorAll('.story-cap')) { const p = c.nextElementSibling; c.remove(); p.firstElementChild.replaceWith(p.firstElementChild.textContent); p.normalize(); } for (const u of plan) { u.own ??= u.all; u.all = [...u.own]; u.lent = null; for (const g of u.all) for (const e of g) if (e.story) e.story.away = false; home(u); } // 先放回原位
      const [one, next] = plan; if (one.first && one.pic && !one.all.length && one.el.dataset.pic === 'scene' && next?.el.dataset.pic === 'face' && next.all[0]?.[0].story?.words) { const e = next.all[0][0]; e.story.away = true; one.all.push(next.all[0]); next.all[0] = [e.story.words, ...e.story.hint]; one.lent = next; } // 第一頁的字配那張大圖，說的人和提示在下一頁
      for (const u of plan) { Object.assign(u, { s: 0, n: u.least ?? 1, full: false, grow: false, late: false, side: u.pic ? (n++ % 2 ? 'left' : 'right') : '' }); u.n = Math.min(Math.max(u.n, 1), u.all.length); if (u.lent) home(u); }
      if (one.head.length) { one.a.replaceChildren(...one.head); one.headTall = one.head.reduce((h, e) => h + e.offsetHeight, 0); } settle(new Set(plan));
      for (const [i, u] of plan.entries()) { const next = plan[i + 1]; if (!next?.pic || !u.pic || u.all.length - u.n !== 1 || !next.all.length) continue; next.all.push(u.all.pop()); next.full = false; put(u); settle(new Set([next])); } // 只剩一條寫不下：跟著下一頁走，湊到兩條才自己一頁，不留只有幾行字的空頁
      finish(plan);
    }),
    /** 圖載到、輪廓知道了：只重排那一塊；多出一頁才整本重排 */
    refit: keep(e => { const u = plan.find(u => u.pic?.contains(e)); if (!u?.guess || !edgesOf(u.guess)) return; const n = u.el.getClientRects().length; put(u); if (over(u) || u.el.getClientRects().length !== n) { redo(); return; } finish([u]); }),
  };
}
