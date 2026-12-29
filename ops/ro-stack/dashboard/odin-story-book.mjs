// G8L-211 鬼島手札：聽到的線索自己記下來的一本。整頁，主線、支線兩邊，主線一章一頁。這裡只看，不催：不寫完成幾成、還剩幾條，沒有倒數。
// 內容每次打開、換頁時問伺服器（接口 book），「給我一點方向」按了才問（guide）。
// solve()＝伺服器開了「放在一起想想」：挑 2～5 頁（可以跨章、跨主線支線，點的先後就是順序），合得起來得到新的一頁；合不起來不扣東西，只說差幾頁。
const SOON = '後續準備中';
export const GUIDE = Object.freeze({ town: r => `有人在等你，在${r.town}。`, person: r => `去找${r.name}。`, think: () => '手札裡有幾頁，可以放在一起想想。', closed: () => '下一步在還沒開放的地方，先到別處走走。', soon: () => SOON, none: () => '目前沒有新的方向，到處走走吧。', end: () => '目前沒有新的方向，到處走走吧。' });
export const daysText = n => (Number.isInteger(n) && n >= 0 ? (n === 0 ? '就是今天' : n === 1 ? '明天就期滿了' : `離約期滿還有 ${n} 天`) : '');
const EMPTY = { main: '跟人聊聊，聽到的事會記在這裡。', side: '城裡的人各有各的事，聽到了會記在這裡。' };

export const THINK = Object.freeze({ least: 2, most: 5 });
export const noLink = e => (e?.code === 'story_no_link' ? e.less > 0 ? `還少 ${e.less} 頁` : e.more > 0 ? `有 ${e.more} 頁用不到` : '這幾頁好像湊不起來' : e?.code === 'story_busy' ? '先歇一下，等一會兒再想' : '現在想不出來，等一下再試試。');

export function openStoryBook({ send, solve = () => false, icon = null, home, kind = 'main', chapter = null, seen = () => {}, done = () => {}, doc = document }) {
  const el = (tag, cls, text = '') => { const e = doc.createElement(tag); e.className = cls; if (text) e.textContent = text; return e; }, key = (cls, text) => Object.assign(el('button', cls, text), { type: 'button' });
  const page = el('section', 'story-book'), head = el('header', 'story-book-head'), back = key('story-book-back', '返回'), tabs = el('div', 'story-book-tabs'), body = el('div', 'story-book-body'), foot = el('footer', 'story-book-foot'), said = el('p', 'story-book-said'), way = key('lg-key story-book-way', '給我一點方向'), think = key('story-book-think', '放在一起想想'), go = key('lg-key story-book-go', '想想看'), count = el('p', 'story-sr'), picks = []; // picks：挑了哪幾頁，照點的順序
  page.setAttribute('role', 'dialog'); page.setAttribute('aria-modal', 'true'); page.setAttribute('aria-label', '鬼島手札'); said.setAttribute('role', 'status'); said.hidden = true; count.setAttribute('role', 'status'); /* 挑了幾頁：只給螢幕閱讀器念 */ tabs.setAttribute('role', 'tablist');
  const tab = Object.fromEntries([['main', '主線'], ['side', '支線']].map(([k, name]) => { const b = key('story-book-tab', name); b.dataset.kind = k; b.setAttribute('role', 'tab'); icon?.(k).then(c => { c.className = 'story-book-mark'; b.prepend(c); }, () => {}); /* 和頭上那顆同一張圖 */ b.addEventListener('click', () => { if (kind !== k) { side(k); if (!thinking) said.hidden = true; void load(k === 'side' ? 0 : last); } }); return [k, b]; }));
  tabs.append(tab.main, tab.side); think.hidden = true; go.hidden = true; think.setAttribute('aria-pressed', 'false'); head.append(back, el('h2', '', '鬼島手札'), think, tabs); foot.append(said, go, way, count); page.append(head, body, foot);
  let open = true, turn = 0, step = 1, last = chapter, thinking = false, trying = false;
  function side(k) { if (kind !== k) { kind = k; step = 1; way.textContent = '給我一點方向'; } } // 換邊：方向從頭問起
  const clue = c => { const a = el('article', 'story-clue'); a.append(el('h4', '', c.name), el('p', '', c.page)); if ('from' in c) a.append(el('small', 'story-clue-from', c.from === null ? '自己想出來的' : `從${c.from}那裡知道的`)); if (c.hint) a.append(el('p', 'story-clue-hint', c.hint)); if (c.old) a.dataset.old = '1'; else { a.dataset.id = c.id; a.addEventListener('click', () => pick(c.id)); a.addEventListener('keydown', event => { if (thinking && (event.key === 'Enter' || event.key === ' ')) { event.preventDefault(); if (!event.repeat) pick(c.id); } }); } return a; }; // old：上一輪記下的，只能看
  function mark() { // 挑選時：每一頁變成可以按的，挑了的標第幾個
    page.dataset.think = thinking ? '1' : ''; think.setAttribute('aria-pressed', String(thinking)); think.textContent = thinking ? '先不想了' : '放在一起想想'; go.hidden = !thinking; way.hidden = thinking; go.disabled = trying || picks.length < THINK.least; count.textContent = thinking && picks.length ? `挑了 ${picks.length} 頁` : ''; go.textContent = picks.length ? `想想看（${picks.length} 頁）` : '想想看';
    for (const a of body.querySelectorAll('.story-clue[data-id]')) { const n = picks.indexOf(a.dataset.id) + 1; a.dataset.pick = n || ''; if (thinking) { a.tabIndex = 0; a.setAttribute('role', 'button'); a.setAttribute('aria-pressed', String(n > 0)); } else { a.removeAttribute('tabindex'); a.removeAttribute('role'); a.removeAttribute('aria-pressed'); } }
  }
  function tell(text) { said.textContent = text; said.hidden = !text; }
  function pick(id) { if (!thinking || trying) return; const at = picks.indexOf(id); if (at >= 0) picks.splice(at, 1); else if (picks.length >= THINK.most) { tell(`一次最多放 ${THINK.most} 頁`); return; } else picks.push(id); tell(picks.length ? '' : '挑幾頁你覺得有關的'); mark(); }
  function ponder(on) { thinking = on; picks.length = 0; tell(on ? '挑幾頁你覺得有關的' : ''); mark(); }
  async function attempt() {
    if (trying || picks.length < THINK.least) return; trying = true; const held = doc.activeElement === go; go.disabled = true; body.dataset.busy = '1'; tell('');
    try { const r = await send('solve', { clues: [...picks] }); trying = false; if (!open) return; ponder(false); found(r); }
    catch (error) { trying = false; if (open) { tell(noLink(error)); mark(); if (held) go.focus({ preventScroll: true }); /* 停用時焦點會掉，還給它 */ } } finally { if (open) delete body.dataset.busy; }
  }
  function found(r) { // 想通了：一句旁白、新的一頁，按了翻到那裡
    const at = r.solved?.chapter ?? (kind === 'side' ? 0 : last), under = [head, body, foot], veil = el('div', 'story-found'), box = el('div', 'story-found-box'), next = key('lg-key story-found-key', '看看新的一頁'), days = daysText(r.solved?.daysLeft); veil.setAttribute('role', 'status');
    box.append(el('p', 'story-found-line', r.line?.text ?? '')); if (r.gained?.length) box.append(el('b', '', `新的一頁：${r.gained.map(c => c.name).join('、')}`)); if (r.solved?.done && at > 0) box.append(el('small', '', days ? `這一章的事想通了 · ${days}` : '這一章的事想通了'));
    next.addEventListener('click', () => { veil.remove(); for (const e of under) e.inert = false; side(at === 0 ? 'side' : 'main'); back.focus({ preventScroll: true }); void load(at).then(() => { if (open) [...body.querySelectorAll('.story-clue[data-id]')].find(a => a.dataset.id === r.gained?.[0]?.id)?.scrollIntoView?.({ block: 'center' }); }); }); for (const e of under) e.inert = true; /* 底下那些先按不到 */ box.append(next); veil.append(box); page.append(veil); next.focus({ preventScroll: true });
  }
  think.addEventListener('click', () => { if (!trying) ponder(!thinking); }); go.addEventListener('click', () => void attempt());
  function paint(r, add) {
    const list = body.querySelector('.story-clues'); body.querySelector('.story-more')?.remove(); if (add && list) list.append(...r.clues.map(clue)); else {
      body.replaceChildren(); const main = (r.chapters ?? []).filter(c => c.chapter > 0);
      if (kind === 'main' && main.length > 1) { const row = el('nav', 'story-chapters'); row.setAttribute('aria-label', '章'); row.append(...main.map(c => { const b = key('story-chapter', c.name); if (c.done) b.dataset.done = '1'; if (c.chapter === r.chapter) b.setAttribute('aria-current', 'page'); b.addEventListener('click', () => void load(c.chapter)); return b; })); body.append(row); row.querySelector('[aria-current]')?.scrollIntoView?.({ inline: 'center', block: 'nearest' }); }
      if (kind === 'main' && r.name) { const h = el('div', 'story-title'); h.append(el('h3', '', r.name)); const d = daysText(r.daysLeft); if (d) h.append(el('small', '', d)); body.append(h); }
      if (r.puzzles?.length) { const q = el('ul', 'story-questions'); q.append(...r.puzzles.map(p => { const li = el('li', '', p.question); if (p.solved) { li.dataset.solved = '1'; li.append(el('span', 'story-sr', '（想通了）')); } return li; })); body.append(q); }
      const box = el('div', 'story-clues'); box.append(...(r.clues ?? []).map(clue)); body.append(box); if (!r.clues?.length) body.append(el('p', 'story-empty', EMPTY[kind])); body.scrollTop = 0;
    }
    body.querySelector('.story-soon')?.remove(); if (r.soon === true) body.append(el('p', 'story-soon', SOON)); // 主線接下來的還沒開放
    if (r.more) { const b = key('story-more', '更早的幾頁'); b.addEventListener('click', () => void load(r.chapter, (r.page ?? 1) + 1)); body.append(b); }
    think.hidden = !solve() || !(thinking || body.querySelector('.story-clue[data-id]')); mark();
  }
  async function load(want, at = 1) {
    const mine = ++turn; for (const [k, b] of Object.entries(tab)) b.setAttribute('aria-selected', String(k === kind)); page.dataset.kind = kind; body.dataset.busy = '1';
    try { const r = await send('book', { ...(want === null ? {} : { chapter: want }), ...(at > 1 ? { page: at } : {}) }); if (mine !== turn || !open) return; if (kind === 'main') last = r.chapter; paint(r, at > 1); seen(); }
    catch { if (mine === turn && open && at === 1) { const b = key('story-more', '再打開一次'); b.addEventListener('click', () => void load(want, at)); body.replaceChildren(el('p', 'story-empty', '手札暫時翻不開。'), b); } }
    finally { if (mine === turn) delete body.dataset.busy; }
  }
  way.addEventListener('click', async () => { // 一次說一點：先說在哪座城，再按才說找誰
    if (way.disabled) return; way.disabled = true; const k = kind; try { const r = await send('guide', { step, kind: k }); if (!open || k !== kind || thinking) return; said.textContent = (GUIDE[r.say] ?? GUIDE.none)(r); step = r.say === 'town' ? 2 : 1; way.textContent = r.say === 'town' ? '再說清楚一點' : '給我一點方向'; } catch { if (open && k === kind && !thinking) said.textContent = '現在想不出來，等一下再看看。'; } finally { if (!thinking && k === kind) said.hidden = false; way.disabled = false; }
  });
  const esc = event => { if (event.key === 'Escape') close(); }, was = doc.activeElement;
  function close() { if (!open) return; open = false; doc.removeEventListener('keydown', esc); page.remove(); was?.focus?.({ preventScroll: true }); done(); }
  back.addEventListener('click', close); doc.addEventListener('keydown', esc); for (const type of ['pointerdown', 'mousedown', 'touchstart', 'wheel', 'click']) page.addEventListener(type, event => event.stopPropagation(), { passive: true });
  (typeof home === 'function' ? home() : home).append(page); back.focus({ preventScroll: true }); void load(kind === 'side' ? 0 : chapter);
  return { close, page, reload: () => load(kind === 'side' ? 0 : last), state: () => ({ open, kind, thinking, picks: [...picks] }) };
}
