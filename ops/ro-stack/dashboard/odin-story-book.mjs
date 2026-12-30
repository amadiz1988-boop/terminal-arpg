// G8L-211 鬼島手札：聽到的線索自己記下來的一本。整頁，主線、支線兩邊，主線一章一頁。這裡只看，不催：不寫完成幾成、還剩幾條，沒有倒數。
// 內容每次打開、換頁時問伺服器（接口 book），「給我一點方向」按了才問（guide）。
// 長相是一本攤開的旅人手札（不用液態玻璃，使用者指定的例外）。翻頁 odin-story-pages.mjs、放大和重看過場 odin-story-replay.mjs，都是用到才載。
// 可省略的欄位（接口第 8 節；沒有就整塊不畫）：book.films [{ id, poster, art }] 這一章看過的過場，重看送 film；art { as: drawn 畫上去／photo 貼照片, box 圖裡真的畫到的範圍 }；clues[].film 這條線索之後放了哪一支；clues[].who { key, name, said } 誰說的。
// face(key, 名單上的 face)：人像的網址（沒有就只寫名字）；fresh：剛記下的是哪幾條，翻開就到那一頁。底圖用 --journal-* 變數換（odin-story.css）
// 圖都交給 odin-story-ink.mjs 算成透明畫布，融在紙上。said.audioUrl 有錄音的人旁邊有一個小記號，按了才載那一句、再講一次；voice()：手勢裡解鎖過的播放器，hush(開著)：打招呼的聲音讓開
// solve()＝伺服器開了「放在一起想想」：挑 2～5 頁（可以跨章、跨主線支線，點的先後就是順序），合得起來得到新的一頁；合不起來不扣東西，只說差幾頁。
import { SPOKEN, speak } from './odin-story-talk.mjs';
import { voiceElement } from './npc-voice-player.mjs';

const SOON = '後續準備中';
export const GUIDE = Object.freeze({ town: r => `有人在等你，在${r.town}。`, person: r => `去找${r.name}。`, think: () => '手札裡有幾頁，可以放在一起想想。', closed: () => '下一步在還沒開放的地方，先到別處走走。', soon: () => SOON, none: () => '目前沒有新的方向，到處走走吧。', end: () => '目前沒有新的方向，到處走走吧。' });
export const daysText = n => (Number.isInteger(n) && n >= 0 ? (n === 0 ? '就是今天' : n === 1 ? '明天就期滿了' : `離約期滿還有 ${n} 天`) : '');
const EMPTY = { main: '跟人聊聊，聽到的事會記在這裡。', side: '城裡的人各有各的事，聽到了會記在這裡。' };

// 手札的字：思源宋體，用 Google Fonts 官方樣式（和投票網站的乳瑪林指南同一套），檔案不進倉庫。有手札按鈕的人先抓樣式和介面用到的字；
// 打開後等字到齊才寫上去，最多 700 毫秒；等不到，這次開著就一直用手機內建的宋體（data-serif="own"），不會先出現別的字再跳。開省流量的人不抓。
export const SERIF_WAIT = 700, WORDS = '返回0123456789·、。「」一上下不中主了事人今以你來做備像先兒再出別到前剛去又可各向吧回在地城多大天好始定少就局島己幾後得從想我手打找按挑接支放新方早明是時暫更最會有期札楚次歇步決沒清湊準滿現用留的目看知確章第等約索結給線續翻聊聽自著處裡覺記試說走起跟跳返這通過道還那都重開關離頁頭鬼點（），：聲音才';
let sheet = null;
const glyphs = async (doc, text) => { if (!await sheet) return false; const got = await Promise.all([400, 700].map(w => doc.fonts.load(`${w} 16px "Noto Serif TC"`, text))); return got.every(f => f.length > 0); };
export function fetchSerif(doc = document) {
  if (sheet) return; const add = (rel, href, cors) => { const l = doc.createElement('link'); l.rel = rel; l.href = href; if (cors) l.crossOrigin = 'anonymous'; doc.head.append(l); return l; };
  if (!doc.fonts?.load || doc.defaultView?.navigator.connection?.saveData) { sheet = Promise.resolve(false); return; }
  add('preconnect', 'https://fonts.gstatic.com', true); const css = add('stylesheet', 'https://fonts.googleapis.com/css2?family=Noto+Serif+TC:wght@400;700&display=swap');
  sheet = new Promise(ok => { css.addEventListener('load', () => ok(true)); css.addEventListener('error', () => { css.remove(); sheet = null; ok(false); }); }); glyphs(doc, WORDS).catch(() => {});
}
const wordsOf = r => [...new Set(JSON.stringify(r))].join('');
export const serifReady = (doc, text, ms = SERIF_WAIT) => { let t = 0; return Promise.race([glyphs(doc, text).catch(() => false), new Promise(ok => { t = setTimeout(ok, ms, false); })]).finally(() => clearTimeout(t)); }; // 這些字都到了嗎

export const THINK = Object.freeze({ least: 2, most: 5 });
export const noLink = e => (e?.code === 'story_no_link' ? e.less > 0 ? `還少 ${e.less} 頁` : e.more > 0 ? `有 ${e.more} 頁用不到` : '這幾頁好像湊不起來' : e?.code === 'story_busy' ? '先歇一下，等一會兒再想' : '現在想不出來，等一下再試試。');

export function openStoryBook({ send, solve = () => false, icon = null, home, kind = 'main', chapter = null, face = null, voice = () => null, hush = () => {}, fresh = [], seen = () => {}, done = () => {}, doc = document }) {
  const el = (tag, cls, text = '') => { const e = doc.createElement(tag); e.className = cls; if (text) e.textContent = text; if (/^[「『]/.test(text)) e.dataset.hang = '1'; return e; }, key = (cls, text) => Object.assign(el('button', cls, text), { type: 'button' });
  const page = el('section', 'story-book'), head = el('header', 'story-book-head'), back = key('story-book-back', '返回'), tabs = el('div', 'story-book-tabs'), paper = el('div', 'story-book-paper'), marks = el('div', 'story-book-chapters'), sheet = el('div', 'story-book-sheet'), under = el('div', 'story-book-under'), prev = key('story-corner story-corner-prev', ''), number = key('story-book-number', ''), next = key('story-corner story-corner-next', ''), body = el('div', 'story-book-body'), foot = el('footer', 'story-book-foot'), said = el('p', 'story-book-said'), way = key('story-book-way', '給我一點方向'), think = key('story-book-think', '放在一起想想'), go = key('story-book-go', '想想看'), count = el('p', 'story-sr'), picks = []; // picks：挑了哪幾頁，照點的順序
  page.setAttribute('role', 'dialog'); page.setAttribute('aria-modal', 'true'); page.setAttribute('aria-label', '鬼島手札'); said.setAttribute('role', 'status'); said.hidden = true; count.setAttribute('role', 'status'); /* 挑了幾頁：只給螢幕閱讀器念 */ tabs.setAttribute('role', 'tablist');
  const tab = Object.fromEntries([['main', '主線'], ['side', '支線']].map(([k, name]) => { const b = key('story-book-tab', name); b.dataset.kind = k; b.setAttribute('role', 'tab'); icon?.(k).then(c => { c.className = 'story-book-mark'; b.prepend(c); }, () => {}); /* 和頭上那顆同一張圖 */ b.addEventListener('click', () => { if (kind !== k) { side(k); if (!thinking) said.hidden = true; void load(k === 'side' ? 0 : last); } }); return [k, b]; }));
  tabs.append(tab.main, tab.side); think.hidden = true; go.hidden = true; think.setAttribute('aria-pressed', 'false'); head.append(back, el('h2', '', '鬼島手札'), think, tabs); foot.append(said, go, way, count); prev.setAttribute('aria-label', '上一頁'); next.setAttribute('aria-label', '下一頁'); prev.hidden = next.hidden = marks.hidden = true; sheet.append(body); under.append(prev, number, next); paper.append(marks, sheet, under); page.append(head, paper, foot);
  let open = true, turn = 0, step = 1, last = chapter, thinking = false, trying = false, pages = null, over = null, shown = null, listed = [], player = null, quiet = () => {}, pasted = false, heads = 0; const news = new Set(fresh), placed = new Set(); let films = []; // shown：畫面上是哪一章；listed：目錄能列的章；placed：已經貼上去的過場圖；over：蓋在上面的那一層（放大、重看）；news：這次打開才想通的
  fetchSerif(doc); page.dataset.serif = 'wait'; void serifReady(doc, WORDS).then(ok => { page.dataset.serif = ok ? 'web' : 'own'; if (!ok) body.dataset.serif = 'own'; });
  const lettered = async r => { if (body.dataset.serif !== 'own' && !await serifReady(doc, wordsOf(r))) body.dataset.serif = 'own'; }; // 內容要用的字到齊才寫；等不到，內頁這次就用內建宋體
  function side(k) { if (kind !== k) { kind = k; step = 1; way.textContent = '給我一點方向'; } } // 換邊：方向從頭問起
  const clue = c => { const a = el('article', 'story-clue'); a.append(el('h4', '', c.name), el('p', '', c.page)); if (news.has(c.id)) a.dataset.fresh = '1'; if ('from' in c) a.append(el('small', 'story-clue-from', c.from === null ? '自己想出來的' : `從${c.from}那裡知道的`)); if (c.hint) a.append(el('p', 'story-clue-hint', c.hint)); const film = films.find(f => f.id === c.film), extra = [...(c.who?.name ? [person(c.who)] : []), ...(film ? photo(film) : [])]; if (film && c.id) extra.at(-1)?.setAttribute('data-of', c.id); if (extra.length) { const box = el('div', 'story-side'); box.append(...extra); a.append(box); } if (c.old) a.dataset.old = '1'; else { a.dataset.id = c.id; a.addEventListener('click', () => pick(c.id)); a.addEventListener('keydown', event => { if (thinking && (event.key === 'Enter' || event.key === ' ')) { event.preventDefault(); if (!event.repeat) pick(c.id); } }); } return a; }; // old：上一輪記下的，只能看
  function image(src) { // 翻到那一頁才載（data-src）；只收自己網站的圖；載不到就整塊拿掉
    if (typeof src !== 'string' || !/^(?:\/(?![/\\])|data:image\/png;base64,)/.test(src)) return null; const img = el('img', ''); img.alt = ''; img.draggable = false; img.decoding = 'async'; img.dataset.src = src; if (page.dataset.flat) void ink.then(m => m.loadArt(img), () => { img.src = src; }); return img;
  }
  const ink = import('./odin-story-ink.mjs'); ink.catch(() => { page.dataset.plain = '1'; }); // 載不到：圖直接放，記號用字
  function sign(kind, cls) { const c = el('canvas', cls); c.setAttribute('aria-hidden', 'true'); void ink.then(m => m.drawMark(c, kind), () => {}); return c; } // 墨水畫的記號
  function art(as, seed, box = null) { const c = el('canvas', 'story-ink'); c.setAttribute('aria-hidden', 'true'); c.width = c.height = 0; Object.assign(c.dataset, { as, seed, ...(box && { box }) }); return c; } // 圖載到才畫
  function person(w) { // 人直接畫在紙上，左右輪流；話寫在旁邊
    const row = el('div', 'story-person'), words = el('div', 'story-words'), name = el('b', '', w.name); row.dataset.at = heads++ % 2 ? 'right' : 'left'; words.append(name); if (w.said?.text) { words.append(el('p', '', `「${w.said.text}」`)); if (SPOKEN.test(w.said.audioUrl ?? '')) name.append(again(w)); } row.append(words);
    if (face && (w.key || w.face)) Promise.resolve(face(w.key, w.face)).then(src => { const img = open && image(src); if (!img) return; const frame = el('span', 'story-face'), whole = el('span', 'story-face-art'); whole.append(img, art('face', w.key ?? w.name)); frame.append(whole); if (src.startsWith('data:')) frame.dataset.small = '1'; img.addEventListener('error', () => { frame.remove(); lead.remove(); }); const lead = sign('lead', 'story-lead'); if (w.said?.text) frame.append(lead); row.prepend(frame); pages?.fit(); }, () => {}); return row;
  }
  function again(w) { // 把那句話再講一次：按了才載；再按一次停。同時只有一個聲音
    const b = key('story-say', ''); b.setAttribute('aria-label', `再聽${w.name}說一次`); b.setAttribute('aria-pressed', 'false'); b.append(sign('say', 'story-mark')); const show = (kind, on) => { b.setAttribute('aria-pressed', String(on)); void ink.then(m => m.drawMark(b.firstChild, kind), () => {}); };
    b.addEventListener('click', event => {
      event.stopPropagation(); const mine = b.getAttribute('aria-pressed') === 'true'; quiet(); if (mine || over) return; let used = false, stopped = false; const run = speak({ line: w.said, into: el('p', ''), win: doc.defaultView, step: 0, player: () => { used = true; return (player = voiceElement(doc.defaultView, player ?? voice())); }, over: () => { if (stopped) return; stopped = true; hush(false); quiet = () => {}; if (open) show('say', false); } });
      if (!used) { run.stop(); /* 不然之後打開聲音會自己唸起來 */ tell('聲音關著，打開才聽得到。'); return; } if (stopped) return; hush(true); show('stop', true); quiet = () => run.stop();
    }); return b;
  }
  function photo(s) { // 看過的過場圖：畫在紙上，或貼一張舊照片（不連著貼兩張）；點了放大，旁邊的記號從頭再放一次
    const img = placed.has(s.id) ? null : image(s.poster); if (!img) return []; placed.add(s.id); const box = el('figure', 'story-scene'), look = key('story-photo', ''), cut = s.art?.box; pasted = s.art?.as === 'photo' && !pasted; box.dataset.as = pasted ? 'photo' : 'drawn'; box.style.setProperty('--r', cut ? (cut[2] / cut[3]).toFixed(3) : '0.667'); look.setAttribute('aria-label', '放大看'); look.append(img, art(box.dataset.as, s.id, cut)); look.addEventListener('click', () => void show(look, s)); box.append(look); img.addEventListener('error', () => { box.remove(); pages?.fit(); });
    const play = key('story-play', ''); play.setAttribute('aria-label', '從頭再看一次'); play.append(sign('play', 'story-mark')); play.addEventListener('click', () => void show(play, s, true)); box.append(play); return [box];
  }
  const watched = new Set(); async function first(film) { // 還沒看過的過場：放一次，放完或跳過才告訴伺服器；同一支這次只放一次
    if (!film?.id || over || !open || watched.has(film.id)) return false; watched.add(film.id); quiet();
    try { const [{ openStoryReplay }, serif] = await Promise.all([import('./odin-story-replay.mjs'), serifReady(doc, wordsOf(film.lines ?? []))]); if (!open || over) return false; await new Promise(ok => { page.inert = true; over = openStoryReplay({ film, serif, home: page.parentNode, doc, leave: '跳過', done: () => { over = null; page.inert = false; ok(); } }).close; }); await send('seen', { film: film.id }); return open; } catch { return false; } // 沒記到：下次開手札伺服器會再給
  }
  async function show(from, s, replay = false) { // 重看：按了才問伺服器（op film）；只看，不送 seen
    if (over || thinking || from.dataset.busy) return; from.dataset.busy = '1'; tell(''); quiet(); const mine = turn;
    try { const [{ openStoryPhoto, openStoryReplay }, r] = await Promise.all([import('./odin-story-replay.mjs'), replay ? send('film', { film: s.id }) : null]), serif = replay && await serifReady(doc, wordsOf(r?.film?.lines ?? [])); if (!open || mine !== turn || over || thinking) return; if (replay && !r?.film) throw new Error('no film'); page.inert = true; from.dataset.busy = ''; over = (replay ? openStoryReplay : openStoryPhoto)({ film: replay ? { ...s, ...r.film } : s, serif, home: page.parentNode, doc, done: () => { over = null; page.inert = false; } }).close; }
    catch { if (open && mine === turn) tell('現在放不出來，等一下再試試。'); } finally { from.dataset.busy = ''; }
  }
  function mark() { // 挑選時：每一頁變成可以按的，挑了的標第幾個
    page.dataset.think = thinking ? '1' : ''; think.setAttribute('aria-pressed', String(thinking)); think.textContent = thinking ? '先不想了' : '放在一起想想'; go.hidden = !thinking; way.hidden = thinking; go.disabled = trying || picks.length < THINK.least; count.textContent = thinking && picks.length ? `挑了 ${picks.length} 頁` : ''; go.textContent = picks.length ? `想想看（${picks.length} 頁）` : '想想看';
    for (const a of body.querySelectorAll('.story-clue[data-id]')) { const n = picks.indexOf(a.dataset.id) + 1; a.dataset.pick = n || ''; if (thinking) { a.tabIndex = 0; a.setAttribute('role', 'button'); a.setAttribute('aria-pressed', String(n > 0)); } else { a.removeAttribute('tabindex'); a.removeAttribute('role'); a.removeAttribute('aria-pressed'); } }
  }
  function tell(text) { said.textContent = text; said.hidden = !text; }
  function pick(id) { if (!thinking || trying) return; const at = picks.indexOf(id); if (at >= 0) picks.splice(at, 1); else if (picks.length >= THINK.most) { tell(`一次最多放 ${THINK.most} 頁`); return; } else picks.push(id); tell(picks.length ? '' : '挑幾頁你覺得有關的'); mark(); }
  function ponder(on) { thinking = on; picks.length = 0; tell(on ? '挑幾頁你覺得有關的' : ''); mark(); pages?.fit(); }
  async function attempt() {
    if (trying || picks.length < THINK.least) return; trying = true; const held = doc.activeElement === go; go.disabled = true; body.dataset.busy = '1'; tell('');
    try { const r = await send('solve', { clues: [...picks] }); await lettered(r); trying = false; if (!open) return; ponder(false); found(r); }
    catch (error) { trying = false; if (open) { tell(noLink(error)); mark(); if (held) go.focus({ preventScroll: true }); /* 停用時焦點會掉，還給它 */ } } finally { if (open) delete body.dataset.busy; }
  }
  function found(r) { // 想通了：一句旁白、新的一頁，按了翻到那裡
    const at = r.solved?.chapter ?? (kind === 'side' ? 0 : last), under = [head, paper, foot], veil = el('div', 'story-found'), box = el('div', 'story-found-box'), onward = key('story-found-key', '看看新的一頁'), days = daysText(r.solved?.daysLeft); veil.setAttribute('role', 'status');
    box.append(el('p', 'story-found-line', r.line?.text ?? '')); if (r.gained?.length) box.append(el('b', '', `新的一頁：${r.gained.map(c => c.name).join('、')}`)); if (r.solved?.done && at > 0) box.append(el('small', '', days ? `這一章的事想通了 · ${days}` : '這一章的事想通了'));
    onward.addEventListener('click', () => { veil.remove(); for (const e of under) e.inert = false; side(at === 0 ? 'side' : 'main'); back.focus({ preventScroll: true }); void first(r.film).then(() => { if (open) void load(at); }); }); for (const e of under) e.inert = true; /* 底下那些先按不到 */ for (const c of r.gained ?? []) news.add(c.id); box.append(onward); veil.append(box); page.append(veil); onward.focus({ preventScroll: true });
  }
  think.addEventListener('click', () => { if (!trying) ponder(!thinking); }); go.addEventListener('click', () => void attempt());
  function paint(r, add) {
    const list = body.querySelector('.story-clues'); body.querySelector('.story-more')?.remove(); if (add && list) list.append(...r.clues.map(clue)); else {
      body.replaceChildren(); placed.clear(); pasted = false; heads = 0; films = (r.films ?? []).filter(f => f?.id); const main = (r.chapters ?? []).filter(c => c.chapter > 0);
      marks.replaceChildren(); marks.hidden = !(kind === 'main' && main.length > 1); if (kind === 'main' && main.length > 1) { const row = el('nav', 'story-chapters'); row.setAttribute('aria-label', '章'); row.append(...main.map(c => { const b = key('story-chapter', `第 ${c.chapter} 章`); if (c.name) b.setAttribute('aria-label', c.name); if (c.done) b.dataset.done = '1'; if (c.chapter === r.chapter) b.setAttribute('aria-current', 'page'); b.addEventListener('click', () => { if (c.chapter !== last || !pages) void load(c.chapter); else pages.go(0); }); return b; })); marks.append(row); row.querySelector('[aria-current]')?.scrollIntoView?.({ inline: 'center', block: 'nearest' }); }
      const top = el('div', 'story-opening'); body.append(top); if (kind === 'main' && r.chapter > 0 && (r.name || r.puzzles?.length)) { /* 還沒拿到任何一頁的章，伺服器不給章名 */ const h = el('div', 'story-title'); h.append(el('h3', '', r.name ?? `第 ${r.chapter} 章`)); const d = daysText(r.daysLeft); if (d) h.append(el('small', '', d)); top.append(h); }
      if (r.puzzles?.length) { const q = el('ul', 'story-questions'); q.append(...r.puzzles.map(p => { const li = el('li', '', p.question); if (p.solved) { li.dataset.solved = '1'; li.append(el('span', 'story-sr', '（想通了）')); } return li; })); top.append(q); }
      const loose = films.filter(f => !r.clues?.some(c => c.film === f.id)); const first = loose.slice(0, 1).flatMap(photo); if (first.length) { const left = el('div', 'story-left'); left.append(...first); top.append(left); }
      const box = el('div', 'story-clues'); box.append(...(r.clues ?? []).map(clue)); body.append(box); body.append(...loose.slice(1).flatMap(photo)); /* 對得上線索的貼在那條旁邊；對不上的第一張貼在章名下面，其他的貼在後面 */ if (!r.clues?.length) body.append(el('p', 'story-empty', EMPTY[kind])); body.scrollTop = 0;
    }
    body.querySelector('.story-soon')?.remove(); if (r.soon === true) body.append(el('p', 'story-soon', SOON)); // 主線接下來的還沒開放
    body.querySelector('.story-ends')?.remove(); if (kind === 'main' && r.endings?.length && (r.chapters ?? []).every(c => c.chapter <= r.chapter)) body.append(ends(r)); // 最後一章的最後面
    if (r.more) { const b = key('story-more', '更早的幾頁'); b.addEventListener('click', () => void load(r.chapter, (r.page ?? 1) + 1)); body.append(b); }
    think.hidden = !solve() || !(thinking || body.querySelector('.story-clue[data-id]')); mark(); body.dataset.sides = body.querySelector('.story-scene') || body.querySelector('.story-person') ? '1' : ''; const newest = add ? null : [...body.querySelectorAll('.story-clue')].find(a => news.has(a.dataset.id)); if (pages) pages.refresh(newest ?? null, !add); else newest?.scrollIntoView?.({ block: 'center' }); // 新的那一頁就在眼前
  }
  function ends(r) { // 走過的結局，和「從頭再走一次」；還有沒有別的結局不說
    const box = el('section', 'story-ends'), again = key('story-more', '從頭再走一次'); let sure = false; box.append(el('h4', '', '走到過的結局'), ...r.endings.map(e => el('p', '', e.name)), again);
    again.addEventListener('click', async () => {
      if (!sure) { sure = true; again.textContent = '確定，從頭再走'; tell('記下的線索都留著，做過的決定會重新來過。'); return; } if (again.disabled) return; again.disabled = true;
      try { await send('restart', { run: r.run }); if (!open) return; news.clear(); tell('又回到最開始的那一天。'); step = 1; void load(null); } catch (error) { if (!open) return; if (error?.code === 'story_run') { tell(''); void load(null); return; } again.disabled = false; tell(error?.code === 'story_busy' ? '先歇一下，等一會兒再按' : '剛剛沒接上，再按一次'); }
    }); return box;
  }
  const AREAS = [26000, 17000], FACES = [168, 156, 144, 132, 118, 104]; // 直式：劇情圖最小多大一塊（寬 × 高；直的圖約 200 點高、橫的約 130；再小一號能少一頁才用小的）；人像先用最小的排，再一個一個試大的，不把別的東西擠到下一頁就用
  function arrange(two) { // 排頁：先用最小的圖排，一頁還剩多少空白，就把那一頁的圖放大來填，不會把後面的東西擠到下一頁
    const pics = [...body.querySelectorAll('.story-scene')], faces = [...body.querySelectorAll('.story-face:not([data-small])')], tall = sheet.clientHeight - 14, wide = sheet.clientWidth, size = (e, name, v) => e.style.setProperty(name, `${Math.floor(v)}px`); if (page.dataset.flat || tall <= 0) return; // 已經關掉的手札沒有高度
    if (two) { beside(true, balance); for (const e of pics) if (!e.closest('.story-left, .story-side')) size(e, '--h', Math.min(tall, (wide / 2 - 112) / e.style.getPropertyValue('--r'))); for (const e of body.querySelectorAll('.story-left, .story-clue > .story-side')) balance(e); return; }
    beside(false); for (const e of body.querySelectorAll('.story-person[data-tall]')) delete e.dataset.tall; let area = AREAS[0]; const small = e => Math.sqrt(area / e.style.getPropertyValue('--r')), lay = a => { area = a; for (const e of pics) { size(e, '--h', small(e)); size(e, '--gap', 8); } return body.scrollWidth; }; for (const e of faces) size(e, '--f', FACES.at(-1)); if (lay(AREAS[1]) >= lay(AREAS[0])) area = AREAS[0]; else lay(AREAS[1]);
    const from = body.getBoundingClientRect(), left = new Map(), on = r => Math.floor((r.left - from.left) / wide), parts = [...body.querySelectorAll('.story-title, .story-questions, .story-scene, .story-clue, .story-more, .story-ends, .story-soon, .story-empty')];
    const spots = () => parts.map(e => `${on(e.getClientRects()[0])}/${e.getClientRects().length}`).join(), were = spots(); for (const e of faces) FACES.find(f => { size(e, '--f', f); return spots() === were; });
    for (const e of parts) for (const r of e.getClientRects()) left.set(on(r), Math.min(left.get(on(r)) ?? Infinity, from.top + sheet.clientHeight - r.bottom - 6));
    const grow = (list, name, least, most) => { const at = new Map(); for (const e of list) { const n = on(e.getClientRects()[0]); at.set(n, [...(at.get(n) ?? []), e]); } for (const [n, all] of at) { const share = Math.max(0, left.get(n) ?? 0) / all.length; for (const e of all) { const base = Math.floor(least(e)), more = Math.max(0, Math.min(most(e) - base, share)); size(e, name, base + more); left.set(n, left.get(n) - more); } } };
    grow(pics, '--h', small, e => Math.min(tall, (wide - 110) / e.style.getPropertyValue('--r')));
    grow(pics.filter(e => e.closest('.story-opening')), '--gap', () => 8, () => 34); // 開頭那張已經最寬，還有空白就往中間放一點
    for (const e of faces) { // 還有一大塊空白：人畫大一點，話改寫在下面
      const row = e.closest('.story-person'), room = left.get(on(row.getClientRects()[0])) ?? 0, was = parseFloat(e.style.getPropertyValue('--f')), full = body.scrollWidth, high = row.getBoundingClientRect().height; if (room < 90) continue;
      row.dataset.tall = '1'; const f = Math.min(270, high + room - row.querySelector('.story-words').getBoundingClientRect().height - 12); size(e, '--f', f); if (f < was + 30 || body.scrollWidth > full) { delete row.dataset.tall; size(e, '--f', was); } else left.set(on(row.getClientRects()[0]), room + high - row.getBoundingClientRect().height);
    }
  }
  function balance(box) { // 橫式左頁：只有圖或只有人就放大；圖和人都有就並排，話太長就先縮人、再縮圖
    const tall = sheet.clientHeight - 26, half = sheet.clientWidth / 2 - 60, pics = [...box.querySelectorAll('.story-scene')], faces = [...box.querySelectorAll('.story-face:not([data-small])')], both = pics.length > 0 && box.querySelector('.story-person') !== null, size = (e, name, v) => { e.style.setProperty(name, `${Math.floor(v)}px`); }; box.dataset.both = both ? '1' : '';
    for (const e of pics) size(e, '--h', Math.min(both ? tall - 46 : tall, (both ? half * 0.5 : half - 50) / e.style.getPropertyValue('--r') / pics.length)); for (const e of faces) size(e, '--f', both ? 96 : Math.min(186, tall * 0.7));
    for (const [all, name, least] of [[faces, '--f', both ? 64 : 120], [pics, '--h', 110]]) { const over = box.getBoundingClientRect().height - tall; if (over > 0) for (const e of all) size(e, name, Math.max(least, parseFloat(e.style.getPropertyValue(name)) - over / all.length)); }
  }
  function beside(two, fit = () => {}) { // 橫式第一攤：左邊是章的圖，右邊章名底下還有空位就接著寫線索（最多三條，放不下就留在下一攤）；那條的人和圖跟著到左邊
    const top = body.querySelector('.story-opening'), left = top?.querySelector('.story-left'), box = body.querySelector('.story-clues'), sheets = () => { for (const s of body.querySelectorAll('.story-scene[data-of]')) { const a = [...body.querySelectorAll('.story-clue')].find(a => a.dataset.id === s.dataset.of); if (two) a?.querySelector('.story-side')?.append(s); else a?.after(s); } }; // 線索的圖：橫式和人一起在左頁；直式排在那條後面，自己可以換頁
    const fits = () => { fit(left); const r = top.getClientRects(); return r.length === 1 && r[0].height <= sheet.clientHeight - 8; }, home = a => { const id = left.querySelector(`.story-side[data-of="${a.dataset.at}"]`); if (id) a.append(id); box.prepend(a); }, up = left && box ? [...top.querySelectorAll('.story-clue')] : [];
    if (two && up.length && fits()) return; for (const a of up.toReversed()) home(a); sheets(); if (!two || !left || !box) return;
    for (let n = 0; n < 3 && box.firstElementChild; n++) { const a = box.firstElementChild, s = a.querySelector('.story-side'); a.dataset.at = n; if (s) { s.dataset.of = n; left.append(s); } top.append(a); if (!fits()) { home(a); return; } }
  }
  async function load(want, at = 1) {
    const mine = ++turn; quiet(); for (const [k, b] of Object.entries(tab)) b.setAttribute('aria-selected', String(k === kind)); page.dataset.kind = kind; body.dataset.busy = '1';
    try { const r = await send('book', { ...(want === null ? {} : { chapter: want }), ...(at > 1 ? { page: at } : {}) }); if (mine === turn && open) await lettered(r); if (mine !== turn || !open) return; if (kind === 'main') last = r.chapter; const key = kind === 'side' ? 9999 : r.chapter, draw = () => paint(r, at > 1); if (pages && shown !== null && key !== shown && !over) pages.swap(key > shown, draw); else draw(); shown = key; listed = kind === 'main' ? (r.chapters ?? []).filter(c => c.chapter > 0) : []; seen(); if (r.film) void first(r.film).then(ok => { if (ok && mine === turn) void load(want); }); }
    catch { if (mine === turn && open && at === 1) { const b = key('story-more', '再打開一次'); b.addEventListener('click', () => void load(want, at)); marks.hidden = true; body.replaceChildren(el('p', 'story-empty', '手札暫時翻不開。'), b); pages?.refresh(); } }
    finally { if (mine === turn) delete body.dataset.busy; }
  }
  way.addEventListener('click', async () => { // 一次說一點：先說在哪座城，再按才說找誰
    if (way.disabled) return; way.disabled = true; const k = kind; try { const r = await send('guide', { step, kind: k }); await lettered(r); if (!open || k !== kind || thinking) return; said.textContent = (GUIDE[r.say] ?? GUIDE.none)(r); step = r.say === 'town' ? 2 : 1; way.textContent = r.say === 'town' ? '再說清楚一點' : '給我一點方向'; } catch { if (open && k === kind && !thinking) said.textContent = '現在想不出來，等一下再看看。'; } finally { if (!thinking && k === kind) said.hidden = false; way.disabled = false; }
  });
  const esc = event => { if (event.key !== 'Escape') return; if (over) over(); else close(); }, was = doc.activeElement;
  function close() { if (!open) return; open = false; quiet(); over?.(); pages?.close(); doc.removeEventListener('keydown', esc); page.remove(); was?.focus?.({ preventScroll: true }); done(); }
  number.addEventListener('click', () => { if (over || trying || !pages) return; void import('./odin-story-index.mjs').then(({ openIndex }) => { if (!open || over) return; over = openIndex({ home: page, chapters: listed, chapter: last, pages: pages.heads(), now: pages.state().now, jump: n => pages?.go(n), load: c => void load(c), done: () => { over = null; }, doc }).close; }, () => {}); }); // 點頁碼：目錄
  back.addEventListener('click', close); doc.addEventListener('keydown', esc); for (const type of ['pointerdown', 'mousedown', 'touchstart', 'wheel', 'click']) page.addEventListener(type, event => event.stopPropagation(), { passive: true });
  (typeof home === 'function' ? home() : home).append(page); back.focus({ preventScroll: true }); void load(kind === 'side' ? 0 : chapter);
  if (doc.defaultView) import('./odin-story-pages.mjs').then(({ createPages, dressBook }) => { if (!open) return; pages = createPages({ sheet, body, prev, next, number, arrange, turned: () => quiet(), ready: () => !over && !page.querySelector('.story-found'), win: doc.defaultView }); pages.refresh(); dressBook({ page, bent: pages.bent, win: doc.defaultView }); }, () => { page.dataset.flat = '1'; for (const img of body.querySelectorAll('img[data-src]')) { img.loading = 'lazy'; void ink.then(m => m.loadArt(img), () => { img.src = img.dataset.src; }); } }); // 載不到翻頁：一長頁往下捲
  return { close, page, reload: () => load(kind === 'side' ? 0 : last), state: () => ({ open, kind, thinking, picks: [...picks] }), pages: () => pages?.state() ?? { paper: null } };
}
