// G8L-211 手札的翻頁：內容用 CSS 分欄排成一頁一頁（直式一頁、橫式攤開兩頁），這裡只管現在翻到哪、翻頁的動畫、哪些圖要載。
// 手札打開才載這個檔（odin-story-book.mjs）；載不到時手札退回一長頁往下捲。沒有計時器、沒有每格回呼；翻一次才動一次。
import { dropArt as dropImage, loadArt as loadImage } from './odin-story-ink.mjs';

const TURN = 420, SWIPE = 44; // 翻一頁幾毫秒；手指橫移多少點算翻頁

export function createPages({ sheet, body, prev, next, number, arrange = () => {}, turned = () => {}, ready = () => true, win = window }) { // arrange(攤開兩頁？)：量之前先把圖的大小和右頁的空白排好；turned()：要翻到別頁了
  const doc = sheet.ownerDocument, events = new AbortController(), { signal } = events;
  let now = 0, count = 1, wide = 1, turning = [], swiped = false, from = null, top = null; // top：這一頁最前面的那一段，轉向之後翻回它
  const where = e => { const r = e.getClientRects()[0]; return r ? Math.min(count - 1, Math.max(0, Math.floor((r.left + r.width / 2 - sheet.getBoundingClientRect().left) / wide + now))) : 0; }; // 這個東西在第幾頁
  const level = () => { if (sheet.scrollLeft) sheet.scrollLeft = 0; if (sheet.scrollTop) sheet.scrollTop = 0; }; // 不支援 overflow: clip 的瀏覽器會為了焦點自己捲
  const spread = () => win.getComputedStyle(sheet).getPropertyValue('--two').trim() === '1';
  const note = () => { top = [...body.querySelectorAll('.story-title, .story-scene, .story-clue')].find(e => where(e) === now) ?? null; };
  function images() { // 翻到才載；離開兩頁以上就放掉
    for (const [img, at] of [...body.querySelectorAll('img[data-src]')].map(img => [img, where(img.parentNode)])) { if (at === now) loadImage(img); else if (Math.abs(at - now) > 1) dropImage(img); }
  }
  function settle() { for (const { layer, run } of turning) { run?.cancel(); layer.remove(); } turning = []; }
  function place(n) {
    now = n; body.style.transform = `translateX(${-n * wide}px)`; prev.hidden = n === 0; next.hidden = n >= count - 1; number.textContent = count > 1 ? String(n + 1) : ''; number.setAttribute('aria-label', count > 1 ? `第 ${n + 1} 頁` : '');
  }
  function measure(keep = null) {
    settle(); wide = sheet.clientWidth || 1; arrange(spread()); count = Math.max(1, Math.ceil((body.scrollWidth - 2) / wide)); place(Math.min(now, count - 1)); if (keep) place(where(keep)); images(); if (!keep) note();
  }
  // 翻頁：把舊的（或新的）那一頁照樣印一張紙，繞著書脊轉過去；底下已經是新的一頁
  function paper(n, half) { const layer = doc.createElement('div'), copy = body.cloneNode(true), drawn = body.querySelectorAll('canvas'); for (const [i, c] of copy.querySelectorAll('canvas').entries()) if (drawn[i].width && drawn[i].height) c.getContext('2d').drawImage(drawn[i], 0, 0); /* 複製的畫布是空的 */ layer.className = 'story-leaf'; if (half) layer.dataset.half = half; layer.inert = true; layer.setAttribute('aria-hidden', 'true'); copy.style.transform = `translateX(${-n * wide - (half === 'right' ? wide / 2 : 0)}px)`; copy.style.width = `${wide}px`; layer.append(copy); return layer; }
  function lay(layer, a, b, delay, ms, ease) { sheet.append(layer); const run = a === b ? null : layer.animate([{ transform: `perspective(1600px) rotateY(${a}deg)` }, { transform: `perspective(1600px) rotateY(${b}deg)` }], { duration: ms, delay, easing: ease, fill: 'both' }); turning.push({ layer, run }); return run; }
  function go(n, flat = false) {
    n = Math.min(count - 1, Math.max(0, n)); if (n === now) return; turned(); settle(); const was = now, fore = n > was, two = spread(), papers = flat || !sheet.animate ? null : two ? [paper(was, fore ? 'left' : 'right'), paper(was, fore ? 'right' : 'left'), null] : [paper(was)];
    place(n); images(); note(); if (!papers) return; let last;
    if (two) { // 攤開兩頁：這一邊掀到一半換成下一張的背面，落在另一邊
      const s = fore ? -1 : 1; lay(papers[0], 0, 0); lay(papers[1], 0, s * 90, 0, TURN / 2, 'ease-in'); last = lay(paper(n, fore ? 'left' : 'right'), -s * 90, 0, TURN / 2, TURN / 2, 'ease-out');
    } else if (fore) last = lay(papers[0], 0, -100, 0, TURN, 'cubic-bezier(.45,.05,.6,1)');
    else { lay(papers[0], 0, 0); last = lay(paper(n), -100, 0, 0, TURN, 'cubic-bezier(.3,.1,.4,1)'); }
    const mine = turning; last.onfinish = () => { if (turning === mine) settle(); };
  }
  const by = step => { if (ready()) go(now + step); }, on = (e, type, f, more) => e.addEventListener(type, f, { signal, ...more });
  on(prev, 'click', () => by(-1)); on(next, 'click', () => by(1));
  on(sheet, 'pointerdown', event => { swiped = false; from = event.isPrimary ? [event.clientX, event.clientY] : null; }, { passive: true }); on(sheet, 'pointercancel', () => { from = null; });
  on(sheet, 'pointerup', event => { if (!from || !event.isPrimary) return; const dx = event.clientX - from[0], dy = event.clientY - from[1]; from = null; if (Math.abs(dx) < SWIPE || Math.abs(dx) < Math.abs(dy) * 1.5) return; swiped = true; by(dx < 0 ? 1 : -1); });
  on(sheet, 'click', event => { if (swiped) { swiped = false; event.stopPropagation(); event.preventDefault(); } }, { capture: true }); // 滑過去的那一下不算點
  on(sheet, 'dragstart', event => event.preventDefault()); on(sheet, 'scroll', level); on(body, 'focusin', event => { level(); go(where(event.target), true); }); // 用鍵盤走到別頁的東西：跟著翻過去
  on(doc, 'keydown', event => { const step = { ArrowRight: 1, PageDown: 1, ArrowLeft: -1, PageUp: -1, Home: -count, End: count }[event.key]; if (!step || event.altKey || event.ctrlKey || event.metaKey || !ready()) return; event.preventDefault(); by(step); });
  const fit = () => measure(top?.isConnected ? top : null); // 版面變了：重新分頁，留在同一段
  let first = true; const watch = new win.ResizeObserver(() => { if (first) { first = false; return; } fit(); }); watch.observe(sheet); // 轉橫、轉直：留在同一段
  return {
    refresh(at = null, reset = true) { if (reset) now = 0; measure(at); if (at) top = at; }, fit, go, state: () => ({ now, count, turning: turning.length }),
    close() { events.abort(); watch.disconnect(); settle(); for (const img of body.querySelectorAll('img')) dropImage(img); },
  };
}

// 換上做好的小件（相紙、膠帶、書籤、火漆、封面）：樣式裡有給 --journal-* 才去載，載到了才在 data-art 記一筆、由樣式換上；沒給、載不到就一直是佔位。
// 內頁兩張（--journal-page／--journal-spread）不經過這裡：整張不透明，樣式直接蓋在佔位的紙上，載不到就看到佔位。
let covered = false; // 封面只在這次開網頁第一次翻開時出現
export function dressBook({ page, win = window }) {
  const doc = page.ownerDocument, style = win.getComputedStyle(page), since = win.performance.now(), up = win.innerHeight > win.innerWidth;
  const load = name => { const [, , url] = /^url\((["']?)(.+)\1\)$/.exec(style.getPropertyValue(`--journal-${name}`).trim()) ?? []; if (!url) return Promise.reject(new Error('none')); const img = new win.Image(); img.src = url; return img.decode(); };
  for (const name of ['frame', 'tape', 'tab', 'seal']) load(name).then(() => { page.dataset.art = `${page.dataset.art ?? ''} ${name}`.trim(); }, () => {});
  if (covered || !page.animate || !up) return; covered = true;
  load('cover').then(() => { if (!page.isConnected || page.querySelector('.story-found, .story-cover') || win.performance.now() - since > 700) return; const cover = doc.createElement('div'); cover.className = 'story-cover'; cover.textContent = '鬼島手札'; cover.setAttribute('aria-hidden', 'true'); cover.addEventListener('animationend', () => cover.remove()); page.append(cover); }, () => {}); // 載太慢就不出來了，不擋已經在看的人
}
