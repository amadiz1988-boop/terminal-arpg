// G8L-211 手札的翻頁：內容用 CSS 分欄排成一頁一頁（直式一頁、橫式攤開兩頁），這裡只管現在翻到哪、翻頁的動畫、哪些圖要載。
// 手札打開才載這個檔（odin-story-book.mjs）；載不到時手札退回一長頁往下捲。
// 會彎的紙和手指拖曳在 odin-story-turn.mjs（顯示卡畫）；還沒備好、舊機、顯示卡資源被收回時，用這裡的簡單翻法，一樣翻得動。沒有計時器；沒在翻的時候一格都不跑。
import { drawArt, drawnArt, dropArt as dropImage, freeArt, loadArt as loadImage, tidyArt } from './odin-story-ink.mjs';
import { applySoundVolume, audioPrefs } from './audio-prefs.mjs';
const TURN = 420, SWIPE = 44, NEAR = 2, IDLE = 300; // 翻一頁幾毫秒；手指橫移多少點算翻頁；前後幾頁的圖先畫好；停多久才開始畫
// 翻頁聲：遊戲原本的兩支真錄音輪流放，快慢差一點點，不會每張都一樣；跟著遊戲的音效開關和音量。載不到就安靜。
const SOUNDS = ['page-1.eb07f6bee635a188.wav', 'page-2.e665b7fe3ef432fd.wav'].map(f => `/ro/client/story-book/${f}`), PACE = [1, 0.95, 1.05, 0.97, 1.03];
export function pageSound(win = window) {
  let all = null, n = 0; const on = () => { const p = audioPrefs(); return p.soundEnabled && !p.muted && p.soundVolume > 0; };
  const ready = () => { if (on()) all ??= SOUNDS.map(src => { const a = new win.Audio(); a.preload = 'auto'; a.src = src; return a; }); };
  return { ready, play() { ready(); if (!all || !on()) return; const a = all[n % all.length]; a.playbackRate = PACE[n++ % PACE.length]; a.preservesPitch = false; applySoundVolume(a, 0.35); a.currentTime = 0; a.play().then(() => win.roMediaVolume?.record(a), () => {}); }, close() { for (const a of all ?? []) { a.pause(); a.removeAttribute('src'); } all = null; } }; // record：iPhone 的音量要接在那一段後面才調得動
}

export function createPages({ sheet, body, prev, next, number, arrange = () => {}, turned = () => {}, laid = () => {}, kept = () => {}, onto = () => {}, ready = () => true, leave = () => {}, closed = false, win = window, sound = pageSound(win) }) { // arrange(攤開兩頁？)：量之前先把右頁的空白排滿；laid(頁碼)：排好了，告訴目錄每樣東西在第幾頁；kept(第幾頁, 那一段)：現在停在哪，給下次打開用；onto(第幾頁, 從最前面數第幾張)：畫面換到哪一頁，0 是章名那一頁、負的是最前面那幾張，頁首跟著換
  const doc = sheet.ownerDocument, page = sheet.closest('.story-book'), events = new AbortController(), { signal } = events;
  let now = 0, lead = 0, count = 1, wide = 1, tall = 0, turning = [], swiped = false, from = null, top = null, turner = null, gone = false, soon = 0, turn = 0; const bad = new WeakSet(); const rustle = () => sound.play(); // lead：前面不編號的有幾頁（扉頁、序、目錄）；turner：會彎的紙；top：這一頁最前面的那一段，轉向之後翻回它
  const where = e => { const r = e.getClientRects()[0]; return r ? Math.min(count - 1, Math.max(0, Math.floor((r.left + r.width / 2 - sheet.getBoundingClientRect().left) / wide + now))) : 0; }; // 這個東西在第幾頁
  const level = () => { if (sheet.scrollLeft) sheet.scrollLeft = 0; if (sheet.scrollTop) sheet.scrollTop = 0; }; // 不支援 overflow: clip 的瀏覽器會為了焦點自己捲
  const spread = () => win.getComputedStyle(sheet).getPropertyValue('--two').trim() === '1';
  // 書皮是真的第一頁：扉頁再往回就闔上、停在那裡；點一下或往左拖才翻開。橫式沒有書皮。上面沒有字，左上角一個箭頭可以離開手札
  let shut = false, flying = false; const lid = doc.createElement('div'), [lift, away] = ['翻開書皮', '返回'].map((name, i) => { const b = doc.createElement('button'); b.type = 'button'; b.className = i ? 'story-lid-out' : 'story-lid-lift'; b.setAttribute('aria-label', name); lid.append(b); return b; }); lid.className = 'story-cover story-lid'; lid.dataset.id = 'cover';
  const can = () => !gone && !!page && !spread() && !!body.querySelector('.story-front');
  function rest(on) { if (gone) return; shut = on; delete lid.dataset.away; for (const e of page.children) if (e !== lid) e.inert = on; if (on) { if (now) place(0); page.append(lid); lift.focus({ preventScroll: true }); images(); } else { const had = lid.contains(doc.activeElement); lid.remove(); if (had) page.querySelector('.story-book-back')?.focus({ preventScroll: true }); } note(); }
  function flip(open) { // 沒有會彎的紙：整片轉過去
    if (flying || !ready() || (open ? !shut : shut || !can())) return; if (turner?.bound()) { turner.board(open); return; } settle(); turned(); rustle(); if (!open) rest(true); if (!lid.animate) { if (open) rest(false); return; } flying = true; const flat = { transform: 'perspective(1600px) rotateY(0deg)' }, up = { transform: 'perspective(1600px) rotateY(-96deg)' }, run = lid.animate(open ? [flat, up] : [up, flat], { duration: open ? 900 : 760, easing: 'cubic-bezier(.4,.05,.5,1)' }); run.onfinish = () => { flying = false; if (open) rest(false); };
  }
  const note = () => { if (shut) { top = null; kept(-lead, lid); return; } top = [...body.querySelectorAll('.story-front, .story-title, .story-unit, .story-clue')].find(e => where(e) === now) ?? null; kept(now - lead, top); };
  const pictures = () => [...body.querySelectorAll('img[data-src]')].map(img => [img, where(img.parentNode)]), inked = img => !!img.nextElementSibling?.dataset.done;
  const far = ([, at]) => Math.abs(at - now), nearby = () => pictures().filter(p => far(p) <= NEAR).sort((a, b) => far(b) - far(a)); // 近的排後面：最後才輪到被放掉
  function images() { // 這一頁的馬上畫，停一下再輪到前後兩頁；畫過的留著，翻回來就在。紙在動的時候一張都不算
    if (gone || turner?.busy()) return; for (const p of pictures()) if (far(p) > NEAR && !inked(p[0])) dropImage(p[0]); for (const [img, at] of nearby()) if (at === now) loadImage(img); hush(); soon = win.setTimeout(ahead, IDLE);
  }
  function ahead() { // 前後兩頁先都去抓，再一次畫一張，畫完才輪下一張；全好了就停
    if (gone || turner?.busy()) return; if (turning.length) { soon = win.setTimeout(ahead, IDLE); return; } const near = nearby(), mine = turn; for (const [img, at] of near) loadImage(img, at === now); tidyArt(new Set(near.map(([img]) => img.nextElementSibling))); const [img, at] = near.findLast(([img]) => !bad.has(img) && !drawnArt(img)) ?? []; if (!img) return;
    void img.decode().then(() => (mine === turn && !turning.length ? drawArt(img, at === now) : null), () => { if (mine === turn) bad.add(img); }).then(() => { if (mine === turn) { hush(); soon = win.setTimeout(ahead, 60); } });
  }
  const hush = () => { win.clearTimeout(soon); turn++; }, hold = () => { hush(); for (const [img] of pictures()) img.dueNow = false; }; // 開始翻了：抓到的留著，先不畫，落下再接著
  const painted = () => new Promise(ok => { // 內容到了、這一頁的圖都畫好了（最多等 900 毫秒）：封面翻開時裡面就是完整的一頁
    const all = () => body.childElementCount > 0 && pictures().every(([img, at]) => at !== now || inked(img)); if (all()) { ok(); return; } const see = new win.MutationObserver(() => { if (all()) end(); }), late = win.setTimeout(end, 900); function end() { see.disconnect(); win.clearTimeout(late); ok(); } see.observe(body, { subtree: true, childList: true, attributeFilter: ['data-done'] }); });
  function settle(soft = false) { turner?.finish(soft); for (const { layer, run } of turning) { run?.cancel(); layer.remove(); } turning = []; }
  function place(n) {
    now = n; body.style.transform = `translateX(${-n * wide}px)`; prev.hidden = n === 0 && !can(); next.hidden = n >= count - 1; page?.style.setProperty('--turned', count > 1 ? (n / (count - 1)).toFixed(3) : '0.5'); onto(n - lead, n); const no = count > 1 && n >= lead ? n - lead + 1 : 0; number.hidden = !no; number.textContent = no ? String(no) : ''; number.setAttribute('aria-label', no ? `第 ${no} 頁，回目錄` : '');
  }
  function fronts() { const r = [...body.querySelectorAll('.story-front')].at(-1)?.getClientRects(), end = r?.[r.length - 1]; return end ? Math.floor(((end.left + end.right) / 2 - sheet.getBoundingClientRect().left) / wide + now) + 1 : 0; }
  function measure(keep = null) { // keep：排好之後停在哪（一個東西，或這一章的第幾頁，0 是章名那一頁）；沒給就留在原地
    settle(true); wide = sheet.clientWidth || 1; tall = sheet.clientHeight; arrange(spread()); count = Math.max(1, Math.ceil((body.scrollWidth - 2) / wide)); place(Math.min(now, count - 1)); const was = lead; lead = fronts(); const n = keep === null ? (now >= was ? now - was + lead : now) : typeof keep === 'number' ? keep + lead : where(keep); place(Math.min(count - 1, Math.max(0, n))); images(); laid(e => where(e) - lead + 1); note(); if (shut && body.querySelector('.story-opening, .story-empty') && !can()) rest(false); if (keep instanceof win.Element) top = keep;
  }
  // 翻頁：把舊的（或新的）那一頁照樣印一張紙，繞著書脊轉過去；底下已經是新的一頁
  function paper(n, half) { const layer = doc.createElement('div'), copy = body.cloneNode(true), drawn = body.querySelectorAll('canvas'); for (const [i, c] of copy.querySelectorAll('canvas').entries()) if (drawn[i].width && drawn[i].height) c.getContext('2d').drawImage(drawn[i], 0, 0); /* 複製的畫布是空的 */ layer.className = 'story-leaf'; if (half) layer.dataset.half = half; layer.inert = true; layer.setAttribute('aria-hidden', 'true'); copy.style.transform = `translateX(${-n * wide - (half === 'right' ? wide / 2 : 0)}px)`; copy.style.width = `${wide}px`; layer.append(copy); return layer; }
  function lay(layer, a, b, delay, ms, ease) { sheet.append(layer); const run = a === b ? null : layer.animate([{ transform: `perspective(1600px) rotateY(${a}deg)` }, { transform: `perspective(1600px) rotateY(${b}deg)` }], { duration: ms, delay, easing: ease, fill: 'both' }); turning.push({ layer, run }); return run; }
  function go(n, flat = false) {
    n = Math.min(count - 1, Math.max(0, n)); if (turner && !flat) { turner.go(n); return; } settle(); if (n === now) return; turned(); const was = now, fore = n > was, two = spread(), papers = flat || !sheet.animate ? null : two ? [paper(was, fore ? 'left' : 'right'), paper(was, fore ? 'right' : 'left'), null] : [paper(was)];
    place(n); images(); note(); if (!papers) return; rustle(); let last;
    if (two) { // 攤開兩頁：這一邊掀到一半換成下一張的背面，落在另一邊
      const s = fore ? -1 : 1; lay(papers[0], 0, 0); lay(papers[1], 0, s * 90, 0, TURN / 2, 'ease-in'); last = lay(paper(n, fore ? 'left' : 'right'), -s * 90, 0, TURN / 2, TURN / 2, 'ease-out');
    } else if (fore) last = lay(papers[0], 0, -100, 0, TURN, 'cubic-bezier(.45,.05,.6,1)');
    else { lay(papers[0], 0, 0); last = lay(paper(n), -100, 0, 0, TURN, 'cubic-bezier(.3,.1,.4,1)'); }
    const mine = turning; last.onfinish = () => { if (turning === mine) settle(); };
  }
  const by = step => { if (!ready()) return; const at = turner ? turner.goal() : now; if (shut) { if (step > 0) flip(true); } else if (step < 0 && at === 0 && can()) flip(false); else go(at + step); }, on = (e, type, f, more) => e.addEventListener(type, f, { signal, ...more });
  on(prev, 'click', () => by(-1)); on(next, 'click', () => by(1));
  on(sheet, 'pointerdown', event => { swiped = false; from = !turner && event.isPrimary ? [event.clientX, event.clientY] : null; }, { passive: true }); on(sheet, 'pointercancel', () => { from = null; });
  on(sheet, 'pointerup', event => { if (!from || !event.isPrimary) return; const dx = event.clientX - from[0], dy = event.clientY - from[1]; from = null; if (Math.abs(dx) < SWIPE || Math.abs(dx) < Math.abs(dy) * 1.5) return; swiped = true; by(dx < 0 ? 1 : -1); });
  on(sheet, 'click', event => { if (swiped) { swiped = false; event.stopPropagation(); event.preventDefault(); } }, { capture: true }); // 滑過去的那一下不算點
  on(lift, 'click', () => flip(true)); on(away, 'click', () => leave()); let press = null; on(lid, 'pointerdown', event => { press = event.clientX; }); on(lid, 'pointerup', event => { if (!turner && press !== null && press - event.clientX > SWIPE) flip(true); press = null; });
  on(sheet, 'dragstart', event => event.preventDefault()); on(sheet, 'scroll', level); on(body, 'focusin', event => { level(); go(where(event.target), true); }); // 用鍵盤走到別頁的東西：跟著翻過去
  on(doc, 'keydown', event => { const step = { ArrowRight: 1, PageDown: 1, ArrowLeft: -1, PageUp: -1, Home: -count, End: count }[event.key]; if (!step || event.altKey || event.ctrlKey || event.metaKey || !ready()) return; event.preventDefault(); by(step); });
  const fit = () => measure(top?.isConnected ? top : null); // 版面變了：重新分頁，留在同一段
  async function bend() { // 會彎的紙：手札翻開、字排好之後才備；備不起來就一直用上面的簡單翻法
    const stage = sheet.closest('.story-book-paper'); if (!page || !stage || !sheet.animate || !win.WebGL2RenderingContext) return null; const [{ createPaper, look, follow }, { createPrinter }, { createTurner }] = await Promise.all([import('./odin-story-paper.mjs'), import('./odin-story-print.mjs'), import('./odin-story-turn.mjs')]); if (gone) return null;
    const canvas = doc.createElement('canvas'); canvas.className = 'story-turn'; canvas.hidden = true; canvas.setAttribute('aria-hidden', 'true'); const paper = createPaper(canvas, () => { const t = turner; turner = null; if (t) { const n = t.goal(); t.close(); if (now !== n) place(n); images(); note(); } }); if (!paper) return null;
    const printer = createPrinter({ page, win }); await printer.ready(); if (gone) { paper.close(); return null; } settle(); page.append(canvas);
    const made = createTurner({ page, stage, spread, where, now: () => now, last: () => count - 1, show: place, settled: () => { note(); images(); }, ready, turned: () => { hold(); turned(); }, rustle, look, follow, paper, printer, canvas, lid: { el: lid, can, rest }, win }); await made.warm(); if (gone) { made.close(); return null; } turner = made; sound.ready(); await painted(); return made;
  }
  const bent = new Promise(ok => { win.setTimeout(() => ok(gone ? null : bend().catch(error => { console.warn('Story paper unavailable', error); return null; })), 60); }); // 先讓第一頁畫出來，再備紙
  let first = true; const watch = new win.ResizeObserver(() => { if (first) { first = false; return; } if (sheet.clientWidth === wide && sheet.clientHeight === tall) return; fit(); void turner?.warm(); }); watch.observe(sheet); // 轉橫、轉直：留在同一段。換內容時已經量過的大小不再排一次（會把正在翻的紙砍掉）
  if (closed && page && !spread()) rest(true);
  return {
    shut: () => flip(false), dressed: art => { if (art) void Promise.all([bent, art]).then(([t]) => t?.bind()); }, // 沒印好書皮就用簡單的翻法
    refresh(at = null, reset = true) { if (reset) now = 0; measure(at); }, fit, go, show: e => go(where(e)), bent, swap: (fore, change) => { if (turner) turner.swap(fore, change); else change(); }, state: () => ({ now: turner ? turner.goal() : now, count, turning: turning.length, paper: turner?.state() ?? null }),
    close() { gone = true; win.clearTimeout(soon); sound.close(); turner?.close(); turner = null; events.abort(); watch.disconnect(); settle(); for (const img of body.querySelectorAll('img')) dropImage(img); freeArt(); },
  };
}

// 換上做好的小件（相紙、膠帶、書籤、火漆、封面）：樣式裡有給 --journal-* 才去載，載到了才在 data-art 記一筆、由樣式換上；沒給、載不到就一直是佔位。
// 內頁兩張（--journal-page／--journal-spread）不經過這裡：整張不透明，樣式直接蓋在佔位的紙上，載不到就看到佔位。
let covered = false; // 自己掀開的那一次，只在這次開網頁第一次翻開時
export function dressBook({ page, bent = Promise.resolve(null), win = window }) {
  const doc = page.ownerDocument, style = win.getComputedStyle(page), since = win.performance.now(), up = win.innerHeight > win.innerWidth;
  const load = name => { const [, , url] = /^url\((["']?)(.+)\1\)$/.exec(style.getPropertyValue(`--journal-${name}`).trim()) ?? []; if (!url) return Promise.reject(new Error('none')); const img = new win.Image(); img.src = url; return img.decode(); };
  for (const name of ['frame', 'tape', 'seal']) load(name).then(() => { page.dataset.art = `${page.dataset.art ?? ''} ${name}`.trim(); }, () => {});
  if (!up) return null; // 橫式沒有書皮，不載
  const art = load('cover').catch(() => { page.style.setProperty('--journal-cover', 'var(--journal-cover-wide)'); return load('cover'); }), dressed = art.catch(() => {}); // 長版載不到換原本那張；都載不到就是一片素的皮
  if (covered || !page.animate) return dressed; covered = true;
  art.then(() => { if (!page.isConnected || page.querySelector('.story-found, .story-cover') || win.performance.now() - since > 700) return; const cover = doc.createElement('div'); cover.className = 'story-cover'; cover.setAttribute('aria-hidden', 'true'); cover.addEventListener('animationend', () => cover.remove()); page.append(cover); const plainly = () => { cover.dataset.open = '1'; }, late = win.setTimeout(plainly, 1600); /* 紙還沒備好：用簡單的掀法，不讓人等 */ void bent.then(t => { win.clearTimeout(late); if (!cover.isConnected || cover.dataset.open) return; if (t) void t.cover(cover).then(ok => { if (!ok) plainly(); }, plainly); else plainly(); }); }, () => {}); // 載太慢就不出來了，不擋已經在看的人
  return dressed;
}
