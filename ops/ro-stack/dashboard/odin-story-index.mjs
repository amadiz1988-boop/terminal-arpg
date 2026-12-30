// G8L-211 手札最前面的三張：扉頁（藏書票）、序、目錄。和內頁一樣是真的書頁（一起分頁、一起翻），只是不編號，也沒有頁首的標籤和按鈕。
// 目錄只列伺服器給的章（沒開的不在裡面）和已經拿到的頁；還沒拿到章名的只寫「第幾章」。別章有幾頁要翻過去才知道，所以頁碼只寫正在看的這一章。
const MARKS = 7, STEPS = [34, 28, 24, 20, 17], WIDE = 168, spots = new WeakMap(); // MARKS：章名前面的小圖有幾個，輪著用（--journal-marks，圖不在就空著）；STEPS：名字太長就小一級，WIDE 是框裡能用的寬；spots：目錄上哪個頁碼是誰的
const NUM = '〇一二三四五六七八九', han = n => (n < 10 ? NUM[n] : `${n < 20 ? '' : NUM[Math.floor(n / 10)]}十${n % 10 ? NUM[n % 10] : ''}`), chapterNo = n => `第${n < 100 ? han(n) : n}章`;
const dayOf = ms => { const [y, m, d] = new Intl.DateTimeFormat('en-CA', { timeZone: 'Asia/Taipei', year: 'numeric', month: '2-digit', day: '2-digit' }).format(ms).split('-').map(Number); return `${[...String(y)].map(c => NUM[c]).join('')}年${han(m)}月${han(d)}日`; }; // 台灣時間
export const nameSize = name => { const w = [...name].reduce((n, c) => n + (/[\u0000-\u00ff]/.test(c) ? 0.58 : 1.04), 0); return STEPS.find(s => s * w <= WIDE) ?? Math.max(12, Math.floor(WIDE / w)); };
const maker = doc => (tag, cls, text = '') => { const e = doc.createElement(tag); e.className = cls; if (text) e.textContent = text; return e; };
const pageNo = (el, target) => { const n = el('span', 'story-toc-no'); if (target) spots.set(n, target); return n; };

/** go(章)：翻到那一章的第一頁；resize()：展開、收起之後重新排頁 */
export function frontPages({ owner = '', since = 0, preface = [], signed = '', chapters, chapter, more, go, resize = () => {}, doc = document }) {
  const el = maker(doc), key = (cls, act) => { const b = el('button', cls); b.type = 'button'; b.addEventListener('click', act); return b; }, sheet = (part, tag = 'section') => { const e = el(tag, `story-front story-${part}`); e.dataset.part = part; return e; }, out = [], gap = el('div', 'story-front-gap'); gap.hidden = true; out.push(gap);
  if (owner) {
    const fly = sheet('fly'), plate = el('div', 'story-plate'), name = el('p', 'story-owner', owner); name.style.fontSize = `${nameSize(owner)}px`; plate.append(el('p', 'story-fine', '這本手札屬於'), name, el('i', 'story-rule')); if (since) plate.append(el('p', 'story-fine', dayOf(since))); fly.append(plate);
    out.push(fly);
  }
  if (preface?.length) { const p = sheet('preface'); p.append(el('h3', '', '序'), el('i', 'story-rule'), ...preface.map(t => el('p', '', t))); if (signed) p.append(el('p', 'story-fine story-signed', signed)); out.push(p); } // 主筆還沒交就沒有這一頁
  const toc = sheet('toc', 'nav'), list = el('div', 'story-toc-list'); toc.setAttribute('aria-label', '目錄'); toc.style.setProperty('--rows', String(chapters.length)); toc.append(el('h3', '', '目錄'), list);
  for (const c of chapters) {
    const here = c.chapter === chapter, line = el('div', 'story-toc-row'), main = key('story-toc-chapter', event => { event.stopPropagation(); go(c.chapter); }), mark = el('span', 'story-toc-mark'), words = el('span', 'story-toc-words'); mark.setAttribute('aria-hidden', 'true'); mark.style.setProperty('--n', String((c.chapter - 1) % MARKS)); words.append(...(c.name ? [el('small', 'story-fine', chapterNo(c.chapter)), el('b', '', c.name)] : [el('b', '', chapterNo(c.chapter))])); main.append(mark, words); line.append(main); line.addEventListener('click', () => go(c.chapter)); // 整行都能點；鍵盤走到的是那顆按鈕
    if (here) { const pages = el('div', 'story-toc-pages'), open = key('story-toc-open', event => { event.stopPropagation(); pages.hidden = !pages.hidden; open.setAttribute('aria-expanded', String(!pages.hidden)); resize(); }); pages.hidden = true; open.setAttribute('aria-expanded', 'false'); open.setAttribute('aria-label', '這一章的每一頁'); line.append(open, pageNo(el, '.story-opening')); list.append(line, pages); } else { line.append(pageNo(el, null)); list.append(line); }
  }
  toc.append(el('p', 'story-fine story-toc-more', more)); out.push(toc); return out;
}
/** 扉頁的插畫：想通一章多一塊，都是整頁大小的透明圖疊在一起（樣式 --journal-frontis-<章>）。沒有圖、載不到就什麼都不顯示 */
export function layPieces(box, chapters, win = window) {
  const style = win.getComputedStyle(box), have = new Set([...box.children].map(e => e.dataset.chapter)); for (const c of chapters) { const [, , src] = (c.done && !have.has(String(c.chapter)) && /^url\((["']?)(.+)\1\)$/.exec(style.getPropertyValue(`--journal-frontis-${c.chapter}`).trim())) || []; if (!src) continue; const img = box.ownerDocument.createElement('img'); img.alt = ''; img.dataset.chapter = c.chapter; img.addEventListener('load', () => { img.dataset.done = '1'; }, { once: true }); img.addEventListener('error', () => img.remove(), { once: true }); img.src = src; box.append(img); }
}
/** 這一章已經拿到的每一頁，收在章名底下；fresh(編號)：還沒看過 */
export function listPages(toc, clues, show, doc = document) {
  const el = maker(doc), box = toc.querySelector('.story-toc-pages'); if (!box) return; box.replaceChildren(...clues.map(e => { const b = el('button', 'story-toc-page'); b.type = 'button'; b.dataset.of = e.dataset.id ?? ''; b.append(el('b', '', e.querySelector('h4').textContent), pageNo(el, e)); b.addEventListener('click', () => show(e)); return b; })); const open = toc.querySelector('.story-toc-open'); if (open) open.hidden = !clues.length;
}
export function dotPages(toc, unread) { let any = false; for (const b of toc.querySelectorAll('.story-toc-page')) { const on = unread.has(b.dataset.of); any ||= on; dot(b, on); } const row = toc.querySelector('.story-toc-row:has(.story-toc-open)'); if (row) dot(row, any); }
const dot = (e, on) => { if (on === (e.dataset.unread === '1')) return; if (on) e.dataset.unread = '1'; else delete e.dataset.unread; };
export const numbers = body => [...body.querySelectorAll('.story-toc-no')].map(n => { const t = spots.get(n); return [n, typeof t === 'string' ? body.querySelector(t) : t]; }).filter(([, t]) => t);

/** 序第一次翻到：字像墨水一行一行滲出來，3 秒內；done() 之後就是完整的字。回傳「馬上全部出現」 */
export function inkIn(preface, done, win = window) {
  const doc = preface.ownerDocument, ps = [...preface.querySelectorAll('p')], was = ps.map(p => p.textContent), range = doc.createRange(), lines = [];
  for (const p of ps) { const node = p.firstChild, text = p.textContent, cuts = []; let i = 0, top = null; for (const ch of text) { range.setStart(node, i); range.setEnd(node, i + ch.length); const y = range.getClientRects()[0]?.top; if (y !== undefined && (top === null || Math.abs(y - top) > 8)) { cuts.push(i); top = y; } i += ch.length; } p.replaceChildren(...cuts.map((a, n) => { const s = doc.createElement('span'); s.textContent = text.slice(a, cuts[n + 1]); lines.push(s); return s; })); }
  const gap = Math.min(190, 1900 / lines.length), runs = lines.map((s, i) => s.animate([{ opacity: 0, filter: 'blur(2.5px)' }, { opacity: 0.55, filter: 'blur(1px)', offset: 0.45 }, { opacity: 1, filter: 'none' }], { duration: 900, delay: i * gap, easing: 'ease-out', fill: 'backwards' })); delete preface.dataset.dry; let over = false;
  function end() { if (over) return; over = true; for (const r of runs) r.cancel(); for (const [i, p] of ps.entries()) p.textContent = was[i]; done(); } if (runs.length) runs.at(-1).onfinish = end; else end(); return end;
}
