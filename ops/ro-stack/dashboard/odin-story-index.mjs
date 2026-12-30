// G8L-211 手札的目錄：點頁碼打開，點哪一頁、哪一章就翻到那裡。只列伺服器給的（看過或已經開始的）；還沒拿到章名的只寫「第幾章」。
export function openIndex({ home, chapters, chapter, pages, now, jump, load, done, doc = document }) {
  const el = (tag, cls, text = '') => { const e = doc.createElement(tag); e.className = cls; if (text) e.textContent = text; return e; }, veil = el('div', 'story-index'), card = el('nav', 'story-index-card'), was = doc.activeElement; card.setAttribute('aria-label', '目錄');
  const row = (cls, text, here, act) => { const b = el('button', cls, text); b.type = 'button'; if (here) b.setAttribute('aria-current', 'page'); b.addEventListener('click', () => { close(); act(); }); return b; };
  const list = () => pages.map(({ n, name }) => { const b = row('story-index-page', name || '（接著上一頁）', n === now, () => jump(n)); b.append(el('span', '', String(n + 1))); return b; });
  card.append(el('h3', '', '目錄')); if (chapters.length) for (const c of chapters) { const here = c.chapter === chapter; card.append(row('story-index-chapter', c.name ?? `第 ${c.chapter} 章`, here, () => (here ? jump(0) : load(c.chapter)))); if (here) card.append(...list()); } else card.append(...list());
  function close() { if (!veil.isConnected) return; veil.remove(); was?.focus?.({ preventScroll: true }); done(); }
  veil.addEventListener('click', event => { if (event.target === veil) close(); }); veil.append(card); home.append(veil); (card.querySelector('.story-index-page[aria-current]') ?? card.querySelector('button'))?.focus({ preventScroll: false }); return { close };
}
