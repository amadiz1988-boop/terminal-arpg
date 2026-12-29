// G8L-211 鬼島手札：聽到的線索自己記下來的一本。整頁，主線、支線兩邊，主線一章一頁。這裡只看，不催：不寫完成幾成、還剩幾條，沒有倒數。
// 內容每次打開、換頁時問伺服器（接口 book），「給我一點方向」按了才問（guide）。thinkSlot：第二包「把線索放在一起想」的位置，現在是空的、不佔地方。
const SOON = '後續準備中';
export const GUIDE = Object.freeze({ town: r => `有人在等你，在${r.town}。`, person: r => `去找${r.name}。`, think: () => '手札裡有幾頁，可以放在一起想想。', closed: () => '下一步在還沒開放的地方，先到別處走走。', soon: () => SOON, none: () => '目前沒有新的方向，到處走走吧。', end: () => '目前沒有新的方向，到處走走吧。' });
export const daysText = n => (Number.isInteger(n) && n >= 0 ? (n === 0 ? '就是今天' : n === 1 ? '明天就期滿了' : `離約期滿還有 ${n} 天`) : '');
const EMPTY = { main: '跟人聊聊，聽到的事會記在這裡。', side: '城裡的人各有各的事，聽到了會記在這裡。' };

export function openStoryBook({ send, home, kind = 'main', chapter = null, seen = () => {}, done = () => {}, doc = document }) {
  const el = (tag, cls, text = '') => { const e = doc.createElement(tag); e.className = cls; if (text) e.textContent = text; return e; }, key = (cls, text) => Object.assign(el('button', cls, text), { type: 'button' });
  const page = el('section', 'story-book'), head = el('header', 'story-book-head'), back = key('story-book-back', '返回'), tabs = el('div', 'story-book-tabs'), body = el('div', 'story-book-body'), foot = el('footer', 'story-book-foot'), said = el('p', 'story-book-said'), way = key('lg-key story-book-way', '給我一點方向'), thinkSlot = el('div', 'story-book-think');
  page.setAttribute('role', 'dialog'); page.setAttribute('aria-modal', 'true'); page.setAttribute('aria-label', '鬼島手札'); said.setAttribute('role', 'status'); said.hidden = true; tabs.setAttribute('role', 'tablist');
  const tab = Object.fromEntries([['main', '主線'], ['side', '支線']].map(([k, name]) => { const b = key('story-book-tab', name); b.dataset.kind = k; b.setAttribute('role', 'tab'); b.addEventListener('click', () => { if (kind !== k) { kind = k; step = 1; said.hidden = true; void load(k === 'side' ? 0 : last); } }); return [k, b]; }));
  tabs.append(tab.main, tab.side); head.append(back, el('h2', '', '鬼島手札'), tabs); foot.append(said, thinkSlot, way); page.append(head, body, foot);
  let open = true, turn = 0, step = 1, last = chapter;
  const clue = c => { const a = el('article', 'story-clue'); a.append(el('h4', '', c.name), el('p', '', c.page)); if ('from' in c) a.append(el('small', 'story-clue-from', c.from === null ? '自己想出來的' : `從${c.from}那裡知道的`)); if (c.hint) a.append(el('p', 'story-clue-hint', c.hint)); return a; };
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
  }
  async function load(want, at = 1) {
    const mine = ++turn; for (const [k, b] of Object.entries(tab)) b.setAttribute('aria-selected', String(k === kind)); page.dataset.kind = kind; body.dataset.busy = '1';
    try { const r = await send('book', { ...(want === null ? {} : { chapter: want }), ...(at > 1 ? { page: at } : {}) }); if (mine !== turn || !open) return; if (kind === 'main') last = r.chapter; paint(r, at > 1); seen(); }
    catch { if (mine === turn && open && at === 1) { const b = key('story-more', '再打開一次'); b.addEventListener('click', () => void load(want, at)); body.replaceChildren(el('p', 'story-empty', '手札暫時翻不開。'), b); } }
    finally { if (mine === turn) delete body.dataset.busy; }
  }
  way.addEventListener('click', async () => { // 一次說一點：先說在哪座城，再按才說找誰
    if (way.disabled) return; way.disabled = true; const k = kind; try { const r = await send('guide', { step, kind: k }); if (!open || k !== kind) return; said.textContent = (GUIDE[r.say] ?? GUIDE.none)(r); step = r.say === 'town' ? 2 : 1; way.textContent = r.say === 'town' ? '再說清楚一點' : '給我一點方向'; } catch { if (open) said.textContent = '現在想不出來，等一下再看看。'; } finally { said.hidden = false; way.disabled = false; }
  });
  const esc = event => { if (event.key === 'Escape') close(); }, was = doc.activeElement;
  function close() { if (!open) return; open = false; doc.removeEventListener('keydown', esc); page.remove(); was?.focus?.({ preventScroll: true }); done(); }
  back.addEventListener('click', close); doc.addEventListener('keydown', esc); for (const type of ['pointerdown', 'mousedown', 'touchstart', 'wheel', 'click']) page.addEventListener(type, event => event.stopPropagation(), { passive: true });
  (typeof home === 'function' ? home() : home).append(page); back.focus({ preventScroll: true }); void load(kind === 'side' ? 0 : chapter);
  return { close, page, thinkSlot, reload: () => load(kind === 'side' ? 0 : last), state: () => ({ open, kind }) };
}
