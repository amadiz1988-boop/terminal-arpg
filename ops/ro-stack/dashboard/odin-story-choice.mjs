// G8L-211 劇情的關鍵選擇和結局：都是蓋住整個畫面、背景變暗的一層。選哪邊會怎樣，伺服器不說，這裡也不寫。沒有錄音。
// 選擇：兩個按鈕直排，選了再問一次「確定嗎」；剛跳出來、換到確定那一步時，前 600 毫秒不收點擊（手指可能正按在那裡）。結局：整段旁白，按「繼續」才關。
export const CHOICE = Object.freeze({ guard: 600 });
function layer({ name, cls, home, doc, win, guard, leave }) {
  const el = (tag, c, text = '') => { const e = doc.createElement(tag); e.className = c; if (text) e.textContent = text; return e; }, page = el('section', `story-veil ${cls}`), was = doc.activeElement; let since = win.performance.now(), open = true;
  const esc = event => { if (event.key === 'Escape') leave?.(); };
  page.setAttribute('role', 'dialog'); page.setAttribute('aria-modal', 'true'); page.setAttribute('aria-label', name); page.tabIndex = -1; doc.addEventListener('keydown', esc); home.append(page); page.focus({ preventScroll: true });
  for (const type of ['pointerdown', 'mousedown', 'touchstart', 'wheel', 'click']) page.addEventListener(type, event => event.stopPropagation(), { passive: true });
  return { el, page, key: (c, text, act) => { const b = el('button', c, text); b.type = 'button'; b.addEventListener('click', () => { if (open && win.performance.now() - since >= guard) act(); }); return b; }, still: () => { since = win.performance.now(); }, on: () => open, close() { if (!open) return; open = false; doc.removeEventListener('keydown', esc); page.remove(); was?.focus?.({ preventScroll: true }); } };
}

// choice：{ id, text, options: [{ id, label }] }；pick(選項編號) → Promise（被回絕時丟 { code }）；done(結果或 null)：決定好了，或先不決定
export function openStoryChoice({ choice, name = '', pick, done, words = {}, home = document.body, doc = document, win = window, rules = CHOICE }) {
  let busy = false; const leave = () => { if (!busy) end(null); }, v = layer({ name: '做決定', cls: 'story-choice', home, doc, win, guard: rules.guard, leave }), { el, page, key } = v;
  const box = el('div', 'story-choice-box'), stays = choice.side ? '' : '這個決定會留下來', note = el('p', 'story-choice-note', stays), keys = el('div', 'story-choice-keys'), tip = el('p', 'story-choice-tip'); tip.setAttribute('role', 'status');
  if (name) box.append(el('b', 'story-choice-name', name)); const said = el('p', 'story-choice-text', choice.text); box.append(said, note, keys, tip); page.append(box);
  function end(result) { if (!v.on()) return; v.close(); done(result); }
  function ask() { v.still(); said.textContent = choice.text; note.textContent = stays; tip.textContent = ''; keys.replaceChildren(...choice.options.map(o => key('story-choice-key', o.label, () => sure(o))), key('story-choice-back', '先不決定', leave)); }
  function sure(o) { v.still(); said.textContent = o.label; note.textContent = '確定嗎？選了就不能改。'; keys.replaceChildren(key('story-choice-back', '再想想', () => { if (!busy) ask(); }), key('story-choice-key', '就這樣決定', () => void decide(o))); }
  async function decide(o) {
    if (busy) return; busy = true; page.dataset.busy = '1'; tip.textContent = '';
    try { const r = await pick(o.id); busy = false; end(r); } catch (error) { busy = false; delete page.dataset.busy; if (error?.code === 'story_chosen' || error?.code === 'story_locked' || error?.code === 'story_off') { end({ refused: error.code }); return; } if (v.on()) tip.textContent = words[error?.code] ?? '剛剛沒接上，再按一次'; }
  }
  ask(); return { close: () => { busy = false; v.close(); }, on: v.on };
}

export function openStoryEnding({ ending, done = () => {}, home = document.body, doc = document, win = window, rules = CHOICE }) {
  const v = layer({ name: `結局：${ending.name}`, cls: 'story-ending', home, doc, win, guard: rules.guard }), { el, page, key } = v, text = el('div', 'story-ending-text');
  text.tabIndex = 0; text.append(...ending.text.split(/\n+/).filter(Boolean).map(t => el('p', '', t))); page.append(el('small', 'story-ending-kind', '結局'), el('h2', '', ending.name), text, key('lg-key story-ending-key', '繼續', () => { v.close(); done(); })); return { close: v.close, on: v.on };
}
