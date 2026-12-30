// G8L-211 鬼島手札：聽到的線索自己記下來的一本。整頁，主線、支線兩邊，主線一章一頁。這裡只看，不催：不寫完成幾成、還剩幾條，沒有倒數。
// 內容每次打開、換頁時問伺服器（接口 book），「給我一點方向」按了才問（guide）。
// 長相是一本攤開的旅人手札（不用液態玻璃，使用者指定的例外）。翻頁 odin-story-pages.mjs、放大和重看過場 odin-story-replay.mjs，都是用到才載。
// 可省略的欄位（接口第 8 節；沒有就整塊不畫）：book.films [{ id, poster, art }] 這一章看過的過場，重看送 film；art { as: drawn 畫上去／photo 貼照片, box 圖裡真的畫到的範圍 }；clues[].film 這條線索之後放了哪一支；clues[].who { key, name, said } 誰說的。
// face(key, 名單上的 face)：人像的網址（沒有就只寫名字）；fresh：剛記下的是哪幾條，翻開就到那一頁。底圖用 --journal-* 變數換（odin-story.css）
// 圖都交給 odin-story-ink.mjs 算成透明畫布，融在紙上。said.audioUrl 有錄音的人旁邊有一個小記號，按了才載那一句、再講一次；voice()：手勢裡解鎖過的播放器，hush(開著)：打招呼的聲音讓開
// me { id, name }：自己的角色；有給才有扉頁、序（book.preface，一段一句）、目錄，也才記住上次看到哪。
// solve()＝伺服器開了「放在一起想想」：挑 2～5 頁（可以跨章、跨主線支線，點的先後就是順序），合得起來得到新的一頁；合不起來不扣東西，只說差幾頁。
import { frontPages, inkIn, layPieces, listPages, numbers } from './odin-story-index.mjs';
import { askStop, createGift, inside, whom, wingTurns } from './odin-story-go.mjs';
import { SPOKEN, speak } from './odin-story-talk.mjs';
import { voiceElement } from './npc-voice-player.mjs';
import { WAIT, loadFilm, waiting, within } from './odin-story-wait.mjs';

const SOON = '後續準備中';
export const GUIDE = Object.freeze({ town: r => `有人在等你，在${r.town}。`, person: r => `去找${whom(r)}。${inside(r)}`, wing: r => `去找${whom(r)}。${inside(r)}`, here: r => `${whom(r)}就在這張地圖上，看看小地圖。${inside(r)}`, think: () => '手札裡有幾頁，可以放在一起想想。', closed: () => '下一步在還沒開放的地方，先到別處走走。', soon: () => SOON, none: () => '目前沒有新的方向，到處走走吧。', end: () => '目前沒有新的方向，到處走走吧。' });
export const daysText = n => (Number.isInteger(n) && n >= 0 ? (n === 0 ? '就是今天' : n === 1 ? '明天就期滿了' : `離約期滿還有 ${n} 天`) : '');
const EMPTY = { main: '跟人聊聊，聽到的事會記在這裡。', side: '城裡的人各有各的事，聽到了會記在這裡。' };

// 手札的字：思源宋體，用 Google Fonts 官方樣式（和投票網站的乳瑪林指南同一套），檔案不進倉庫。有手札按鈕的人先抓樣式和介面用到的字；
// 打開後等字到齊才寫上去，最多 700 毫秒；等不到，這次開著就一直用手機內建的宋體（data-serif="own"），不會先出現別的字再跳。開省流量的人不抓。
export const SERIF_WAIT = 700, WORDS = '返回0123456789·、。「」一上下不中主了事人今以你來做備像先兒再出別到前剛去又可各向吧回在地城多大天好始定少就局島己幾後得從想我手打找按挑接支放新方早明是時受祝福蝴蝶翅膀使用狩獵停飛圖他屋裡等約分鐘張驚嘆號另位小問秒倒身室船搭換暫更最會有期札楚次歇步決沒清湊準滿現用留的目看知確章第等約索結給線續翻聊聽自著處裡覺記試說走起跟跳返這通過道還那都重開關離頁頭鬼點（），：聲音才本屬於序目錄章每〇一二三四五六七八九十年月日';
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

export function openStoryBook({ send, solve = () => false, home, kind = 'main', chapter = null, face = null, me = null, voice = () => null, hush = () => {}, fresh = [], travel = null, done = () => {}, doc = document }) { // travel：蝴蝶翅膀要用的（odin-story-ui.mjs），沒有就只有提示
  const el = (tag, cls, text = '') => { const e = doc.createElement(tag); e.className = cls; if (text) e.textContent = text; if (/^[「『]/.test(text)) e.dataset.hang = '1'; return e; }, key = (cls, text) => Object.assign(el('button', cls, text), { type: 'button' });
  const page = el('section', 'story-book'), head = el('header', 'story-book-head'), back = key('story-book-back', '返回'), tabs = el('div', 'story-book-tabs'), paper = el('div', 'story-book-paper'), ribbon = key('story-book-ribbon', ''), named = el('h2', 'story-book-name'), pieces = el('div', 'story-frontis'), sheet = el('div', 'story-book-sheet'), under = el('div', 'story-book-under'), prev = key('story-corner story-corner-prev', ''), number = key('story-book-number', ''), next = key('story-corner story-corner-next', ''), body = el('div', 'story-book-body'), foot = el('footer', 'story-book-foot'), said = el('p', 'story-book-said'), way = key('story-book-way', '給我一點方向'), think = key('story-book-think', '放在一起想想'), go = key('story-book-go', '想想看'), count = el('p', 'story-sr'), picks = []; // picks：挑了哪幾頁，照點的順序
  page.setAttribute('role', 'dialog'); page.setAttribute('aria-modal', 'true'); page.setAttribute('aria-label', '手札'); said.setAttribute('role', 'status'); said.hidden = true; count.setAttribute('role', 'status'); /* 挑了幾頁：只給螢幕閱讀器念 */ tabs.setAttribute('role', 'tablist');
  const tab = Object.fromEntries([['main', '主線'], ['side', '支線']].map(([k, name]) => { const b = key('story-book-tab', name); b.dataset.kind = k; b.setAttribute('role', 'tab'); b.addEventListener('click', () => { if (kind !== k) { side(k); if (!thinking) said.hidden = true; void load(k === 'side' ? 0 : last); } }); return [k, b]; }));
  tabs.append(tab.main, tab.side); think.hidden = true; go.hidden = true; think.setAttribute('aria-pressed', 'false'); head.append(back, named, think, tabs); foot.append(said, go, way, count); prev.setAttribute('aria-label', '上一頁'); next.setAttribute('aria-label', '下一頁'); ribbon.setAttribute('aria-label', '目錄'); prev.hidden = next.hidden = true; sheet.append(body); under.append(prev, number, next); paper.append(sheet, under); pieces.setAttribute('aria-hidden', 'true'); page.append(pieces, head, ribbon, paper, foot);
  let open = true, turn = 0, step = 1, last = chapter, thinking = false, trying = false, pages = null, over = null, shown = null, listed = [], player = null, quiet = () => {}, pasted = false, batches = [], tail = [], heads = [], plan = [], layout = null; const news = new Set(fresh), placed = new Set(); let films = [], stop = '', aim = null, chapterName = '', solvedChapters = []; // solvedChapters：給扉頁插畫；chapterName：頁首寫的章名；stop：下一次打開內容要停在哪一張；batches：每次拿到的線索（items）和對不上線索的過場圖（loose）；tail：最後面那幾行；heads：章名、這一章的題目；plan：排好的一塊一塊（odin-story-layout.mjs）；aim：排好之後停在哪（一個東西，或這一章的第幾頁）；shown：畫面上是哪一章；listed：目錄能列的章；placed：已經貼上去的過場圖；over：蓋在上面的那一層（放大、重看）；news：這次打開才想通的
  const place = `ro.story.at.${me?.id ?? ''}`, recall = () => { if (!me) return null; try { return JSON.parse(doc.defaultView.localStorage.getItem(place)); } catch { return null; } }; // 上次看到哪：記在這台裝置，下次打開直接回到那一頁
  const remember = (n, e) => { if (e?.dataset.dry && !soak) { soak = inkIn(e, () => { soak = null; try { doc.defaultView.localStorage.setItem(`${place}.ink`, '1'); } catch { /* 不給存 */ } }); } if (me && open && kind === 'main' && last > 0 && body.querySelector('.story-opening')) try { doc.defaultView.localStorage.setItem(place, JSON.stringify({ c: last, n, id: e?.dataset.part ?? e?.dataset.id ?? e?.dataset.of ?? '' })); } catch { /* 不給存（無痕）：下次從頭翻 */ } };
  let soak = null; // soak：序正在滲墨，叫它就馬上全部出現
  let virgin = Boolean(me) && !recall(); // 第一次翻開：從扉頁看起，有新的一頁也不跳過去
  fetchSerif(doc); page.dataset.serif = 'wait'; void serifReady(doc, WORDS).then(ok => { page.dataset.serif = ok ? 'web' : 'own'; if (!ok) body.dataset.serif = 'own'; });
  const lettered = async r => { if (body.dataset.serif !== 'own' && !await serifReady(doc, wordsOf(r) + (me?.name ?? ''))) body.dataset.serif = 'own'; }; // 內容要用的字到齊才寫；等不到，內頁這次就用內建宋體
  function side(k) { if (kind !== k) { kind = k; fold(); ask(1); } } // 換邊：方向從頭問起
  const ASKS = ['給我一點方向', '再說清楚一點', '再問一次'], ask = n => { step = n; way.textContent = ASKS[n - 1]; }, turns = wingTurns(doc.defaultView, me?.id);
  let gift = null; function fold() { if (!gift) return; gift.close(); gift = null; delete page.dataset.wing; way.hidden = thinking; said.replaceChildren(); said.hidden = true; ask(1); } // 沒點翅膀就翻頁走掉：收起來
  function give(r, since) { // 問到第三次：旁白念一句、字幕寫在提示的位置，翅膀跟著浮出來
    fold(); page.dataset.wing = '1'; way.hidden = true; const from = kind; turns.next('wing'); if (!r.line) said.textContent = GUIDE.wing(r);
    gift = createGift({ r, into: said, home: foot, since, win: doc.defaultView, player: () => (player = voiceElement(doc.defaultView, player ?? voice())), hush, blocked: travel.blocked, take: async early => {
      if (travel.hunting()) { gift.quiet(); if (!await askStop({ page, name: whom(r), cover: end => { over = end; } })) return false; } if (!open) return false;
      if (early && r.hasty) turns.next('hasty'); setTimeout(() => { close(); travel.fly(from, early ? r.hasty : null, r.wait ? { ...r.spot, wait: r.wait } : r.spot); }); return true;
    } });
  }
  const para = (cls, text) => { const e = el('p', cls), n = doc.defaultView ? text.search(/\p{Script=Han}(?:\P{Script=Han}*\p{Script=Han}){2}\P{Script=Han}*$/u) : 0; if (n > 0) { e.append(text.slice(0, n), el('span', 'story-keep', text.slice(n))); if (/^[「『]/.test(text)) e.dataset.hang = '1'; } else e.textContent = text; return e; }; // 最後三個字不拆開，不會一個字自己一行
  const clue = c => { const a = el('article', 'story-clue'), h = el('h4', '', c.name); h.append(el('i', 'story-pick')); a.append(h, para('story-clue-page', c.page)); if ('from' in c) a.append(el('small', 'story-clue-from', c.from === null ? '自己想出來的' : `從${c.from}那裡知道的`)); if (c.hint) a.append(para('story-clue-hint', c.hint)); if (c.old) a.dataset.old = '1'; else { a.dataset.id = c.id; a.addEventListener('click', () => pick(c.id)); a.addEventListener('keydown', event => { if (thinking && (event.key === 'Enter' || event.key === ' ')) { event.preventDefault(); if (!event.repeat) pick(c.id); } }); } return a; }; // old：上一輪記下的，只能看
  function image(src) { // 翻到那一頁才載（data-src）；只收自己網站的圖；載不到就整塊拿掉
    if (typeof src !== 'string' || !/^(?:\/(?![/\\])|data:image\/png;base64,)/.test(src)) return null; const img = el('img', ''); img.alt = ''; img.draggable = false; img.decoding = 'async'; img.dataset.src = src; if (page.dataset.flat) void ink.then(m => m.loadArt(img), () => { img.src = src; }); return img;
  }
  const ink = import('./odin-story-ink.mjs'); ink.catch(() => { page.dataset.plain = '1'; }); // 載不到：圖直接放，記號用字
  function sign(kind, cls) { const c = el('canvas', cls); c.setAttribute('aria-hidden', 'true'); void ink.then(m => m.drawMark(c, kind), () => {}); return c; } // 墨水畫的記號
  function art(as, seed, box = null) { const c = el('canvas', 'story-ink'); c.setAttribute('aria-hidden', 'true'); c.width = c.height = 0; Object.assign(c.dataset, { as, seed, ...(box && { box }) }); return c; } // 圖載到才畫
  function person(w) { // 他的名字和那句話；人像另外放（portrait），沒有畫像的只有字
    const words = el('div', 'story-person'), name = el('b', '', w.name); words.append(name); if (w.said?.text) { words.append(para('', `「${w.said.text}」`)); if (SPOKEN.test(w.said.audioUrl ?? '')) name.append(again(w)); } return words;
  }
  const faceKey = w => `${w.key ?? ''}|${w.face ?? ''}`, faces = new Map(); // 人像的網址：排頁前先問好（這時還不載圖）
  const askFaces = r => Promise.all((r.clues ?? []).map(c => c.who).filter(w => w?.name && face && (w.key || w.face) && !faces.has(faceKey(w))).map(w => Promise.resolve(face(w.key, w.face)).then(src => { faces.set(faceKey(w), src); }, () => {})));
  function portrait(w) { const src = faces.get(faceKey(w)), img = src?.startsWith('data:') ? null : image(src); if (!img) return null; const frame = el('span', 'story-face'), whole = el('span', 'story-face-art'); img.traced = () => layout?.refit(img); whole.append(img, art('face', w.key ?? w.name)); frame.append(whole); img.addEventListener('error', () => { faces.delete(faceKey(w)); lost(frame); }); return frame; }
  function lost(e) { e.dataset.lost = '1'; compose(); pages?.fit(); } // 圖載不到：整塊拿掉，重新排
  function again(w) { // 把那句話再講一次：按了才載；再按一次停。同時只有一個聲音
    const b = key('story-say', ''); b.setAttribute('aria-label', `再聽${w.name}說一次`); b.setAttribute('aria-pressed', 'false'); b.append(sign('say', 'story-mark')); const show = (kind, on) => { b.setAttribute('aria-pressed', String(on)); void ink.then(m => m.drawMark(b.firstChild, kind), () => {}); };
    b.addEventListener('click', event => {
      event.stopPropagation(); const mine = b.getAttribute('aria-pressed') === 'true'; quiet(); if (mine || over) return; let used = false, stopped = false, cut = false, heard = false; const ring = waiting(b, { win: doc.defaultView, after: 150 }), run = speak({ line: w.said, into: el('p', ''), win: doc.defaultView, step: 0, player: () => { used = true; return (player = voiceElement(doc.defaultView, player ?? voice())); }, over: () => { if (stopped) return; stopped = true; ring.end(); if (used && !cut && !heard && open) tell(WAIT.lost); hush(false); quiet = () => {}; if (open) show('say', false); } });
      if (!used) { ring.end(); run.stop(); /* 不然之後打開聲音會自己唸起來 */ tell('聲音關著，打開才聽得到。'); return; } if (stopped) return; hush(true); show('stop', true); player.addEventListener('playing', () => { heard = true; ring.end(); }, { once: true }); quiet = () => { cut = true; run.stop(); };
    }); return b;
  }
  function photo(s) { // 看過的過場圖：畫在紙上，或貼一張舊照片（不連著貼兩張）；點了放大，旁邊的記號從頭再放一次
    const img = placed.has(s.id) ? null : image(s.poster); if (!img) return null; placed.add(s.id); const box = el('figure', 'story-scene'), look = key('story-photo', ''), cut = s.art?.box; pasted = s.art?.as === 'photo' && !pasted; box.dataset.as = pasted ? 'photo' : 'drawn'; box.style.setProperty('--r', cut ? (cut[2] / cut[3]).toFixed(3) : '0.667'); look.setAttribute('aria-label', '放大看'); look.append(img, art(box.dataset.as, s.id, cut)); look.addEventListener('click', () => void show(look, s)); box.append(look); img.addEventListener('error', () => lost(box));
    const play = key('story-play', ''); play.setAttribute('aria-label', '從頭再看一次'); play.append(sign('play', 'story-mark')); play.addEventListener('click', () => void replay(play, s)); box.append(play); box.film = s; return box;
  }
  const watched = new Set(); async function first(film) { // 還沒看過的過場：放一次，放完或跳過才告訴伺服器；同一支這次只放一次
    if (!film?.id || over || !open || watched.has(film.id)) return false; watched.add(film.id); quiet();
    try { const [{ openStoryReplay }, serif] = await Promise.all([import('./odin-story-replay.mjs'), serifReady(doc, wordsOf(film.lines ?? []))]); if (!open || over) return false; await new Promise(ok => { page.inert = true; over = openStoryReplay({ film, serif, home: page.parentNode, doc, leave: '跳過', done: () => { over = null; page.inert = false; ok(); } }).close; }); await send('seen', { film: film.id }); return open; } catch { return false; } // 沒記到：下次開手札伺服器會再給
  }
  // 重看過場：停在有過場的那一頁一秒就先抓（linger），按下去多半馬上能放；還沒抓完就在鍵上畫進度，抓完接著放。翻走就不抓了
  let job = null, dwell = 0; // job：正在抓、或抓好了的那一支 { id, ready, part, busy 有人按了在等, seen 進度往哪送, stop }
  function fetchFilm(s) {
    if (job?.id === s.id) return job; job?.stop(); const win = doc.defaultView, mine = { id: s.id, part: null, busy: false, gone: false, seen: () => {}, off: () => {}, stop() { if (mine.gone) return; mine.gone = true; load?.free(); mine.off(); if (job === mine) job = null; } }; let load = null;
    mine.ready = (async () => {
      const [{ openStoryReplay }, r] = await within(win, WAIT.still, Promise.all([import('./odin-story-replay.mjs'), send('film', { film: s.id })])); if (!r?.film) throw Object.assign(new Error('no film'), { code: 'no film' }); if (mine.gone) throw new Error('stopped');
      const film = { ...s, ...r.film }; load = loadFilm(film, { win, seen: part => { mine.part = part; mine.seen(part); } }); const [serif] = await Promise.all([serifReady(doc, wordsOf(film.lines ?? [])), load.done]); return { start: openStoryReplay, film, serif, src: load.src, clips: load.clips };
    })(); mine.ready.catch(() => mine.stop()); return job = mine;
  }
  function linger() {
    const win = doc.defaultView; if (!win || over) return; win.clearTimeout(dwell); const facing = () => { if (!open || page.querySelector('.story-lid')) return null; const b = sheet.getBoundingClientRect(); return [...body.querySelectorAll('.story-scene')].find(e => { const r = e.getBoundingClientRect(), x = r.left + r.width / 2; return x > b.left && x < b.right; })?.film ?? null; }, s = facing();
    if (job && job.id !== s?.id) job.stop(); if (!s || job || win.navigator.connection?.saveData) return; dwell = win.setTimeout(() => { if (!over && !thinking && doc.visibilityState !== 'hidden' && facing() === s) fetchFilm(s); }, WAIT.dwell);
  }
  async function replay(from, s) { // 只看，不送 seen
    if (from.dataset.busy) { job?.stop(); return; } if (over || thinking) return; tell(''); quiet(); const win = doc.defaultView;
    const given = doc.createElement('video'); given.playsInline = true; given.load(); player = voiceElement(win, player ?? voice()); // iPhone 只認「點下去的那一刻」碰過的元素：等抓完才做一個新的，會被改成靜音或不放
    const ring = waiting(from, { win }), mine = fetchFilm(s); mine.busy = true; mine.off = ring.end; mine.seen = ring.set; ring.set(mine.part);
    try { const { start, ...ready } = await mine.ready; if (!open || mine.gone || over || thinking) return; page.inert = true; ring.end(); over = start({ ...ready, given, voiceAudio: player, home: page.parentNode, doc, done: () => { over = null; page.inert = false; } }).close; }
    catch (error) { if (!open || error?.message === 'stopped' || error?.name === 'AbortError') return; if (typeof error?.code === 'string') tell('現在放不出來，等一下再試試。'); else ring.lost(); } finally { mine.busy = false; ring.end(); }
  }
  async function show(from, s) { // 放大那張圖
    if (over || thinking || from.dataset.busy) return; from.dataset.busy = '1'; tell(''); quiet(); const mine = turn;
    try { const { openStoryPhoto } = await import('./odin-story-replay.mjs'); if (!open || mine !== turn || over || thinking) return; page.inert = true; from.dataset.busy = ''; over = openStoryPhoto({ film: s, home: page.parentNode, doc, done: () => { over = null; page.inert = false; } }).close; }
    catch { if (open && mine === turn) tell('現在放不出來，等一下再試試。'); } finally { from.dataset.busy = ''; }
  }
  function mark() { // 挑選時：每一頁變成可以按的，挑了的標第幾個
    page.dataset.think = thinking ? '1' : ''; think.setAttribute('aria-pressed', String(thinking)); think.textContent = thinking ? '先不想了' : '放在一起想想'; go.hidden = !thinking; way.hidden = thinking; go.disabled = trying || picks.length < THINK.least; count.textContent = thinking && picks.length ? `挑了 ${picks.length} 頁` : ''; go.textContent = picks.length ? `想想看（${picks.length} 頁）` : '想想看';
    for (const a of body.querySelectorAll('.story-clue[data-id]')) { const n = picks.indexOf(a.dataset.id) + 1; a.dataset.pick = n || ''; a.querySelector('.story-pick').dataset.n = n || ''; if (thinking) { a.tabIndex = 0; a.setAttribute('role', 'button'); a.setAttribute('aria-pressed', String(n > 0)); } else { a.removeAttribute('tabindex'); a.removeAttribute('role'); a.removeAttribute('aria-pressed'); } }
  }
  function tell(text) { said.textContent = text; said.hidden = !text; }
  function pick(id) { if (!thinking || trying) return; const at = picks.indexOf(id); if (at >= 0) picks.splice(at, 1); else if (picks.length >= THINK.most) { tell(`一次最多放 ${THINK.most} 頁`); return; } else picks.push(id); tell(picks.length ? '' : '挑幾頁你覺得有關的'); mark(); }
  function ponder(on) { fold(); thinking = on; picks.length = 0; tell(on ? '挑幾頁你覺得有關的' : ''); mark(); pages?.fit(); }
  async function attempt() {
    if (trying || picks.length < THINK.least) return; trying = true; const held = doc.activeElement === go; go.disabled = true; body.dataset.busy = '1'; tell('');
    try { const r = await send('solve', { clues: [...picks] }); await lettered(r); trying = false; if (!open) return; ponder(false); found(r); }
    catch (error) { trying = false; if (open) { tell(noLink(error)); mark(); if (held) go.focus({ preventScroll: true }); /* 停用時焦點會掉，還給它 */ } } finally { if (open) delete body.dataset.busy; }
  }
  function found(r) { // 想通了：一句旁白、新的一頁，按了翻到那裡
    const at = r.solved?.chapter ?? (kind === 'side' ? 0 : last), under = [head, ribbon, paper, foot], veil = el('div', 'story-found'), box = el('div', 'story-found-box'), onward = key('story-found-key', '看看新的一頁'), days = daysText(r.solved?.daysLeft); veil.setAttribute('role', 'status');
    box.append(el('p', 'story-found-line', r.line?.text ?? '')); if (r.gained?.length) box.append(el('b', '', `新的一頁：${r.gained.map(c => c.name).join('、')}`)); if (r.solved?.done && at > 0) box.append(el('small', '', days ? `這一章的事想通了 · ${days}` : '這一章的事想通了'));
    onward.addEventListener('click', () => { virgin = false; veil.remove(); for (const e of under) e.inert = false; side(at === 0 ? 'side' : 'main'); back.focus({ preventScroll: true }); void first(r.film).then(() => { if (open) void load(at); }); }); for (const e of under) e.inert = true; /* 底下那些先按不到 */ for (const c of r.gained ?? []) news.add(c.id); box.append(onward); veil.append(box); page.append(veil); onward.focus({ preventScroll: true });
  }
  think.addEventListener('click', () => { if (!trying) ponder(!thinking); }); go.addEventListener('click', () => void attempt());
  function paint(r, add) {
    const entry = c => { const film = films.find(f => f.id === c.film); return { id: c.id, text: clue(c), pic: film ? photo(film) : null, who: c.who?.name ? c.who : null, words: c.who?.name ? person(c.who) : null }; };
    if (add && batches.length) batches.push({ items: r.clues.map(entry), loose: [] }); else {
      solvedChapters = (r.chapters ?? []).filter(c => c.done); chapterName = kind === 'main' && r.chapter > 0 ? r.name || `第 ${r.chapter} 章` : ''; body.replaceChildren(...(me && kind === 'main' ? front(r) : [])); placed.clear(); pasted = false; films = (r.films ?? []).filter(f => f?.id);
      body.append(el('div', 'story-opening'), el('div', 'story-clues')); heads = []; if (kind === 'main' && r.chapter > 0 && (r.name || r.puzzles?.length)) { /* 還沒拿到任何一頁的章，伺服器不給章名 */ const h = el('div', 'story-title'); h.append(el('h3', '', r.name ?? `第 ${r.chapter} 章`)); const d = daysText(r.daysLeft); if (d) h.append(el('small', '', d)); heads.push(h); }
      if (r.puzzles?.length) { const q = el('ul', 'story-questions'); q.append(...r.puzzles.map(p => { const li = el('li', '', p.question); if (p.solved) { li.dataset.solved = '1'; li.append(el('span', 'story-sr', '（想通了）')); } return li; })); heads.push(q); }
      const loose = films.filter(f => !r.clues?.some(c => c.film === f.id)).map(photo).filter(Boolean); batches = [{ items: (r.clues ?? []).map(entry), loose }]; body.scrollTop = 0; // loose：對不上哪條線索的過場圖，第一張在章名那一頁
    }
    tail = []; if (!batches[0].items.length) tail.push(el('p', 'story-empty', EMPTY[kind])); if (r.soon === true) tail.push(el('p', 'story-soon', SOON)); // 主線接下來的還沒開放
    if (kind === 'main' && r.endings?.length && (r.chapters ?? []).every(c => c.chapter <= r.chapter)) tail.push(ends(r)); // 最後一章的最後面
    if (r.more) { const b = key('story-more', '更早的幾頁'); b.addEventListener('click', () => void load(r.chapter, (r.page ?? 1) + 1)); tail.push(b); }
    compose();
    think.hidden = !solve() || !(thinking || body.querySelector('.story-clue[data-id]')); mark(); const fresh = add ? null : [...body.querySelectorAll('.story-clue')].find(a => news.has(a.dataset.id)), newest = fresh; if (add) contents(); else aim = goal(r, newest); if (pages) pages.refresh(add ? null : aim, !add); else newest?.scrollIntoView?.({ block: 'center' }); // 新的那一頁就在眼前
  }
  // 一頁最多一張圖：過場圖配它講的那條線索，人像配那個人說的那條；沒有圖的接著前一塊往下寫，寫不下就是下一頁的純文字。每一塊有什麼在這裡決定，多大、放哪、字怎麼繞在 odin-story-layout.mjs
  function compose() {
    const top = body.querySelector('.story-opening'), box = body.querySelector('.story-clues'), live = e => (e && !e.dataset.lost ? e : null); if (!top || !box) return; plan = [];
    const unit = (pic, of, ...all) => { plan.push({ pic, of, all, own: null, head: [], foot: [], tail: [], first: false }); };
    for (const { items, loose } of batches) {
      const spare = loose.filter(live); if (spare.length && !plan.length) unit(spare.shift(), '');
      for (const i of items) {
        i.pic = live(i.pic); i.face = i.who ? live(i.face) ?? portrait(i.who) : null; const apart = i.pic && i.face, hint = i.text.story?.hint ?? i.text.querySelectorAll('.story-clue-hint'); i.text.story = { words: i.words && !apart ? i.words : null, hint: [...hint], away: false }; i.text.append(...(i.words && !apart ? [i.words] : []), ...hint); // 名字和那句話寫在線索裡，提示前面；圖和人像都有的，人在下一頁說
        if (i.pic) { unit(i.pic, i.id, [i.text]); if (apart) unit(i.face, `${i.id}+`, [i.words]); } else if (i.face) unit(i.face, i.id, [i.text]); else if (spare.length || !plan.length) unit(spare.shift() ?? null, i.id, [i.text]); else plan.at(-1).all.push([i.text]);
      }
      for (const pic of spare) unit(pic, '');
    }
    if (!plan.length) unit(null, ''); const [one] = plan; one.first = heads[0]?.className === 'story-title'; if (one.pic) { one.head = heads.slice(0, 1); one.foot = heads.slice(1); } else one.head = heads; plan.at(-1).tail = tail; // 章名在圖上面，題目在那一頁的最後
    for (const u of plan) {
      u.el = u === one ? top : el('section', 'story-unit'); u.a = el('div', 'story-lines'); u.b = el('div', 'story-lines'); u.spill = el('div', 'story-spill'); u.spill.append(el('div', 'story-lines')); u.spill.hidden = true; if (u.of) u.el.dataset.of = u.of; u.el.dataset.pic = !u.pic ? '' : u.pic.className === 'story-scene' ? 'scene' : 'face';
      u.a.append(...u.head, ...u.all.flat(), ...u.foot, ...u.tail); if (u.pic) { const hold = el('div', 'story-pic'); hold.append(u.pic); u.el.replaceChildren(hold, u.a, u.b); } else u.el.replaceChildren(u.a, u.b); // story-pic：不佔高度，圖比一欄高也不會多撐出一頁
    }
    box.replaceChildren(...plan.flatMap(u => (u === one ? [u.spill] : [u.el, u.spill]))); body.dataset.sides = plan.some(u => u.pic) ? '1' : '';
  }
  function front(r) { // 書的最前面：扉頁、序、目錄。只夾在第一個開放的章前面
    const all = (r.chapters ?? []).filter(c => c.chapter > 0); if (r.chapter !== (all[0]?.chapter ?? r.chapter)) return []; return frontPages({ owner: me.name, since: r.since, preface: r.preface, signed: r.prefaceBy, resize: () => pages?.fit(), chapters: all.length ? all : [{ chapter: r.chapter, name: r.name }], chapter: r.chapter, more: SOON, shut: () => pages?.shut(), go: c => { if (c === last) pages?.show(body.querySelector('.story-opening')); else void load(c); }, doc });
  }
  const contents = () => { if (me && kind === 'main') layPieces(pieces, solvedChapters, doc.defaultView); const toc = body.querySelector('.story-toc'), dry = body.querySelector('.story-preface'); if (toc) { listPages(toc, [...body.querySelectorAll('.story-clue')], e => pages?.show(e), doc); } if (dry && !dried() && dry.animate) dry.dataset.dry = '1'; };
  const dried = () => { try { return doc.defaultView.localStorage.getItem(`${place}.ink`) !== null || doc.defaultView.matchMedia('(prefers-reduced-motion: reduce)').matches; } catch { return true; } };
  function goal(r, newest) { // 換好內容要停在哪：指定的 → 第一次翻開的扉頁 → 新的那一頁 → 上次看到的地方 → 章名那一頁
    contents(); const id = stop, was = kind === 'main' ? recall() : null, find = id => [...body.querySelectorAll('.story-front, .story-unit, .story-clue')].find(e => (e.dataset.part ?? e.dataset.id ?? e.dataset.of) === id); stop = '';
    return (id && find(id)) || (virgin && (was ? find(was.id) : body.querySelector('.story-front'))) || newest || (was?.c === r.chapter ? (was.id && find(was.id)) || was.n : 0);
  }
  function ends(r) { // 走過的結局，和「從頭再走一次」；還有沒有別的結局不說
    const box = el('section', 'story-ends'), again = key('story-more', '從頭再走一次'); let sure = false; box.append(el('h4', '', '走到過的結局'), ...r.endings.map(e => el('p', '', e.name)), again);
    again.addEventListener('click', async () => {
      if (!sure) { sure = true; again.textContent = '確定，從頭再走'; tell('記下的線索都留著，做過的決定會重新來過。'); return; } if (again.disabled) return; again.disabled = true;
      try { await send('restart', { run: r.run }); if (!open) return; news.clear(); tell('又回到最開始的那一天。'); step = 1; void load(null); } catch (error) { if (!open) return; if (error?.code === 'story_run') { tell(''); void load(null); return; } again.disabled = false; tell(error?.code === 'story_busy' ? '先歇一下，等一會兒再按' : '剛剛沒接上，再按一次'); }
    }); return box;
  }
  const laid = pageNo => { for (const [span, e] of numbers(body)) { const n = String(pageNo(e)); if (span.textContent !== n) span.textContent = n; } }; // 目錄上的頁碼：排好了才知道
  function arrange(two) { // 量之前先排好每一頁
    if (page.dataset.flat || !layout || sheet.clientHeight <= 0) return; const gap = body.querySelector('.story-front-gap'); // 已經關掉的手札沒有高度
    if (gap) { gap.hidden = true; const r = [...body.querySelectorAll('.story-front')].at(-1).getClientRects(), end = r[r.length - 1], spread = body.dataset.sides === '1'; if (two && end && !spread) gap.hidden = Math.floor(((end.left + end.right) / 2 - body.getBoundingClientRect().left) / (sheet.clientWidth / 2)) % 2 === 1; pieces.dataset.half = !two ? '' : gap.hidden && !spread ? 'left' : 'right'; } // 橫式：前面幾張是單數就在封面背後空一頁，章名才會從左頁開始。有圖的書一張就是攤開兩頁，不用補
    layout.lay(plan, two);
  }
  async function load(want, at = 1) {
    const mine = ++turn; quiet(); fold(); for (const [k, b] of Object.entries(tab)) b.setAttribute('aria-selected', String(k === kind)); page.dataset.kind = kind; body.dataset.busy = '1';
    try { const r = await send('book', { ...(want === null ? {} : { chapter: want }), ...(at > 1 ? { page: at } : {}) }); if (mine === turn && open) await lettered(r); const all = askFaces(r); let late = true; await Promise.race([all.then(() => { late = false; }), new Promise(ok => { setTimeout(ok, SERIF_WAIT); })]); if (mine !== turn || !open) return; if (me && kind === 'main' && want !== null && r.chapters?.length && !r.chapters.some(c => c.chapter === r.chapter)) { void load(null); return; } /* 上次看的那一章現在沒開 */ if (kind === 'main') last = r.chapter; const key = kind === 'side' ? 9999 : r.chapter, draw = () => paint(r, at > 1); if (pages && shown !== null && key !== shown && !over) pages.swap(key > shown, draw); else draw(); shown = key; listed = kind === 'main' ? (r.chapters ?? []).filter(c => c.chapter > 0) : []; page.dataset.side = kind === 'side' || r.chapters?.some(c => c.chapter === 0) ? '1' : ''; /* 支線還沒開、一條支線線索都沒有：主線／支線那一排不出現，位置留白 */ if (late) void all.then(() => { if (mine === turn && open) { compose(); pages?.fit(); } }); /* 人像名單晚到：到了再排一次 */ if (r.film) void first(r.film).then(ok => { if (ok && mine === turn) void load(want); }); }
    catch { if (mine === turn && open && at === 1) { const b = key('story-more', '再打開一次'); b.addEventListener('click', () => void load(want, at)); plan = []; body.replaceChildren(el('p', 'story-empty', '手札暫時翻不開。'), b); pages?.refresh(); } }
    finally { if (mine === turn) delete body.dataset.busy; }
  }
  way.addEventListener('click', async () => { // 一次說一點：先說在哪座城，再按才說找誰
    if (way.disabled) return; way.disabled = true; const k = kind, since = performance.now(); try { const r = await send('guide', { step, kind: k, ...(step > 1 && travel && turns.now()) }); if (r.say !== 'wing') await lettered(r); /* 翅膀不等字型 */ if (!open || k !== kind || thinking) return; if (r.say === 'wing' && travel) { give(r, since); return; } said.textContent = (GUIDE[r.say] ?? GUIDE.none)(r); ask(r.say === 'town' ? 2 : r.again && travel ? 3 : 1); if (r.again && travel) travel.warm(page, r.voice); if (r.say === 'here') travel?.near(r.spot); } catch { if (open && k === kind && !thinking) said.textContent = '現在想不出來，等一下再看看。'; } finally { if (!thinking && k === kind) said.hidden = false; way.disabled = false; }
  });
  const esc = event => { if (event.key !== 'Escape') return; if (over) over(); else close(); }, was = doc.activeElement;
  function close() { if (!open) return; open = false; doc.defaultView?.clearTimeout(dwell); job?.stop(); gift?.close(); quiet(); over?.(); pages?.close(); doc.removeEventListener('keydown', esc); page.remove(); was?.focus?.({ preventScroll: true }); done(); }
  const heading = (n, at) => { const text = n > 0 ? chapterName : ''; if (named.textContent !== text) named.textContent = text; const front = n >= 0 ? '' : at === 0 && body.querySelector('.story-fly') ? 'fly' : '1'; if ((page.dataset.front ?? '') !== front) { if (front) page.dataset.front = front; else delete page.dataset.front; } }; // 頁首：這一頁所屬的章名。扉頁、序、目錄不寫，標籤和按鈕也收起來；章名那一頁正文已經有大標，也不寫。支線伺服器沒有給名字，空著
  sheet.addEventListener('click', () => soak?.());
  function toIndex() { // 點頁碼、右上角那條書籤帶：翻到目錄那一頁；在別章、支線就先翻回書的前面
    if (over || trying || !pages) return; const toc = body.querySelector('.story-toc'); if (toc) { pages.show(toc); return; } if (!me) return; side('main'); stop = 'toc'; void load(listed[0]?.chapter ?? null);
  }
  for (const b of [number, ribbon]) b.addEventListener('click', toIndex);
  back.addEventListener('click', close); doc.addEventListener('keydown', esc); for (const type of ['pointerdown', 'mousedown', 'touchstart', 'wheel', 'click']) page.addEventListener(type, event => event.stopPropagation(), { passive: true });
  (typeof home === 'function' ? home() : home).append(page); back.focus({ preventScroll: true }); void load(kind === 'side' ? 0 : chapter ?? recall()?.c ?? null);
  if (doc.defaultView) Promise.all([import('./odin-story-pages.mjs'), import('./odin-story-layout.mjs')]).then(([{ createPages, dressBook }, { createLayout }]) => { if (!open) return; layout = createLayout({ page, body, redo: () => pages?.fit() }); pages = createPages({ sheet, body, prev, next, number, arrange, laid, kept: (n, e) => { remember(n, e); linger(); }, onto: heading, turned: () => { if (job?.busy) job.stop(); quiet(); soak?.(); fold(); }, ready: () => !over && !page.querySelector('.story-found'), leave: close, closed: kind === 'main' && !fresh.length && recall()?.id === 'cover', win: doc.defaultView }); pages.refresh(aim); pages.dressed(dressBook({ page, bent: pages.bent, win: doc.defaultView })); }, () => { page.dataset.flat = '1'; for (const img of body.querySelectorAll('img[data-src]')) { img.loading = 'lazy'; void ink.then(m => m.loadArt(img), () => { img.src = img.dataset.src; }); } }); // 載不到翻頁：一長頁往下捲
  return { close, page, reload: () => load(kind === 'side' ? 0 : last), state: () => ({ open, kind, thinking, picks: [...picks] }), pages: () => pages?.state() ?? { paper: null } };
}
