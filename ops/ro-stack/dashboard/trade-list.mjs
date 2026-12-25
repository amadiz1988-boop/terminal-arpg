// The one list for selling, storing and taking out (user, 12/24): groups, tick, 全選 for the group on screen, a quantity per row, locked rows last. Content only: it fills
// the container it is put in and scrolls by itself. It sends nothing; `start(lines)` and `stop()` are the owner's, which reports back through progress(queue).
// lock(item, locked) -> Promise of '' or the reason it was refused: the star becomes a key.
//   line: {key, item, quantity, unitPrice?, group, locked (item.fv: the server can lock), fixed (cannot be ticked), unsure, valuable, ticked, tag?}
import {create, itemIcon} from './krm-frozen-shared.mjs';
import {GROUPS, totalOf} from './bag-junk.mjs';

const count = value => Number(value).toLocaleString('en-US');
const button = (className, text) => Object.assign(create('button', className, text), {type: 'button'});
const rank = line => (line.locked ? 2 : 0) + (line.fixed ? 1 : 0); // what cannot be ticked after what can, locked rows last
const kindMark = (item, corner) => window.roAssetResolver?.cardKindMark?.(item, corner);
const nameOf = item => (Number(item.refine) ? `+${item.refine} ` : '') + item.name;
// What tells two items of one name apart.
const extraOf = item => {
  const id = item.itemIdentity ?? {}, cards = (id.cards ?? item.cardIds ?? []).filter(Number).length;
  return [cards && `插 ${cards} 張卡`, id.options?.some(option => option.id) && '附加屬性', id.identify === 0 && '未鑑定', Number(id.bound) && '綁定', Number(id.expireTime) && '有期限'].filter(Boolean).join('・');
};
const PART = {Armor: '鎧甲', Right_Hand: '武器', Left_Hand: '盾牌', Garment: '披肩', Shoes: '鞋子', Head_Top: '頭飾', Head_Mid: '頭飾', Head_Low: '頭飾', Both_Accessory: '飾品', Right_Accessory: '飾品', Left_Accessory: '飾品'};

// What the server did not take, by reason: 沒存進去：「蒼蠅翅膀」「蝴蝶翅膀」（這個道具不能存取）。
function skippedText(skipped, word) {
  const said = {存: '沒存進去', 取: '沒取出來', 賣: '沒賣掉'}[word];
  return [...new Set(skipped.map(skip => skip.reason))].map(reason => `${said}：${skipped.filter(skip => skip.reason === reason).map(({line}) => `「${nameOf(line.item)}」`).join('')}（${reason}）。`).join('');
}

// first: the group shown on entry; meter(): {text, used, max} of the place the items go to or come from.
export function createTradeList({verb = '賣出', first = '全部', start, stop, done, meter = () => null, lock = null}) {
  const word = verb[0], root = create('div', 'trade-list'), box = create('div', 'trade-box'), tabs = create('div', 'trade-tabs'), bar = create('div', 'trade-bar'), info = create('span'), all = button('lg-rim');
  const note = create('p', 'trade-note'), list = create('div', 'trade-rows'), sum = create('div', 'trade-sum'), left = create('span'), right = create('b'), gauge = create('i', 'trade-meter');
  const keys = create('div', 'trade-keys'), halt = button('trade-plain lg-rim', '停止'), main = button('lg-key');
  let lines = [], next = null, tab = '', phase = 'list', message = '', opened = '', shown = '', queue = null, ready = true, base = [];
  const picks = new Set(), amounts = new Map(), seen = new Set(), asked = new Map(); // asked: a lock on its way, shown at once
  tabs.setAttribute('role', 'tablist'); note.setAttribute('role', 'status');
  const tabKeys = new Map(GROUPS.map(name => {
    const key = button('', name); key.setAttribute('role', 'tab'); key.append(create('small'));
    key.addEventListener('click', () => { resume(); if (phase === 'list') message = ''; tab = name; opened = ''; draw(); list.scrollTop = 0; }); tabs.append(key); return [name, key];
  }));
  const inTab = line => tab === '全部' || line.group === tab, amountOf = line => amounts.get(line.key) ?? line.quantity;
  const chosen = () => lines.filter(line => picks.has(line.key)).map(line => ({...line, quantity: amountOf(line)}));

  function apply(fresh) {
    for (const line of fresh) if (asked.get(line.key) === line.locked) asked.delete(line.key);
    base = fresh; lines = fresh.map(line => (asked.has(line.key) ? {...line, locked: asked.get(line.key), fixed: asked.get(line.key)} : line)); next = null;
    const keep = new Map(lines.map(line => [line.key, line]));
    for (const line of lines) if (!seen.has(line.key)) { seen.add(line.key); if (line.ticked) picks.add(line.key); }
    for (const key of picks) if (!keep.has(key) || keep.get(key).fixed) picks.delete(key);
    for (const [key, amount] of amounts) if (!keep.has(key) || amount >= keep.get(key).quantity) amounts.delete(key);
    tab ||= lines.some(line => line.group === first) ? first : '全部';
  }
  function editor(line) {
    const edit = create('div', 'trade-amount'), less = button('lg-rim', '−'), more = button('lg-rim', '＋'), full = button('lg-rim', '全部'), input = create('input');
    Object.assign(input, {type: 'text', inputMode: 'numeric', enterKeyHint: 'done', maxLength: 5, value: amountOf(line)}); input.setAttribute('aria-label', `${line.item.name}的數量`);
    const set = value => { const n = Math.min(line.quantity, Math.max(1, Math.trunc(Number(value)) || 1)); if (n < line.quantity) amounts.set(line.key, n); else amounts.delete(line.key); if (!line.fixed) picks.add(line.key); input.value = n; paint(); };
    less.setAttribute('aria-label', '少一個'); more.setAttribute('aria-label', '多一個');
    less.addEventListener('click', () => set(amountOf(line) - 1)); more.addEventListener('click', () => set(amountOf(line) + 1)); full.addEventListener('click', () => set(line.quantity));
    input.addEventListener('focus', () => input.select()); input.addEventListener('change', () => set(input.value)); input.addEventListener('keydown', event => { if (event.key === 'Enter') input.blur(); });
    edit.append(less, input, more, full); return edit;
  }
  // After a trade the result stays on screen; touching the list goes on with it.
  function resume() { if (phase !== 'result') return; phase = 'list'; message = ''; queue = null; apply(next ?? base); draw(); }
  // The icon opens the game's own item window (player-items.js: name, kind, effect, numbers, limits), a long press on the row does the same.
  function detailKey(line) {
    const resolved = window.roAssetResolver?.resolveItemAsset?.(line.item), art = tab === '卡片' && globalThis.verifiedCardArt?.(resolved), icon = create(resolved?.asset ? 'button' : 'span', 'trade-icon');
    if (resolved?.asset && globalThis.attachItemDetailData?.(icon, line.item, resolved)) { icon.type = 'button'; icon.dataset.itemAction = ''; icon.classList.add('card-art-trigger'); icon.setAttribute('aria-label', `${line.item.name}說明`); }
    if (art) { const image = Object.assign(create('img', 'trade-art'), {loading: 'lazy', decoding: 'async', width: 300, height: 400, alt: ''}); image.addEventListener('error', () => image.replaceWith(itemIcon(line.item)), {once: true}); image.src = art.tile ?? art.source; icon.append(image); }
    else icon.append(itemIcon(line.item));
    const part = tab === '卡片' && PART[resolved?.equipLocations?.[0]]; if (part) icon.append(create('small', 'trade-part', part));
    const kind = tab === '卡片' && kindMark(line.item, true); if (kind) icon.append(kind); // a cell has the letter, a row (below) the word beside the name
    return icon;
  }
  function longPress(hit, open) {
    let timer = 0, fired = false; const off = () => clearTimeout(timer);
    hit.addEventListener('pointerdown', () => { fired = false; off(); timer = setTimeout(() => { fired = true; open(); }, 450); });
    for (const type of ['pointerup', 'pointercancel', 'pointerleave', 'pointermove']) hit.addEventListener(type, event => { if (type !== 'pointermove' || Math.abs(event.movementX) + Math.abs(event.movementY) > 3) off(); });
    hit.addEventListener('contextmenu', event => event.preventDefault());
    hit.addEventListener('click', event => { if (fired) { fired = false; event.stopImmediatePropagation(); } });
  }
  function starKey(line) {
    const star = button('trade-star'); star.setAttribute('aria-label', `上鎖${line.item.name}`); star.setAttribute('aria-pressed', String(line.locked));
    star.addEventListener('click', async () => {
      if (phase === 'result') resume(); if (phase !== 'list' || asked.has(line.key)) return;
      const top = list.scrollTop, redo = () => { if (phase === 'list' || phase === 'result') { apply(next ?? base); draw(); list.scrollTop = top; } };
      message = ''; asked.set(line.key, !line.locked); redo();
      const reason = await lock(line.item, !line.locked); if (!reason) return; // the pushed bag takes it over
      asked.delete(line.key); message = reason; redo();
    });
    return star;
  }
  let rows = new Map();
  function draw() { // the group on screen; a tick only repaints
    const here = lines.filter(inTab).sort((a, b) => rank(a) - rank(b)); rows = new Map(); list.replaceChildren(); list.dataset.group = tab;
    for (const line of here) {
      if (line.locked && !list.querySelector('.trade-split')) list.append(create('p', 'trade-split', word === '賣' ? '上鎖的不會賣掉' : `上鎖的不跟全選一起${word}`));
      const row = create('div', `trade-row${line.locked ? ' locked' : ''}`), hit = button('trade-hit'), name = create('span', 'trade-name', nameOf(line.item)), value = create('span', 'trade-value');
      const kind = kindMark(line.item); if (kind && tab !== '卡片') name.append(kind);
      hit.setAttribute('aria-label', nameOf(line.item) + (kind ? `，${kind.getAttribute('aria-label')}` : '')); hit.disabled = line.fixed;
      const icon = detailKey(line); if (icon.matches('button')) longPress(hit, () => icon.click());
      hit.addEventListener('click', () => { if (phase === 'result') return resume(); if (phase !== 'list') return; if (!picks.delete(line.key)) picks.add(line.key); paint(); });
      const extra = [line.tag, extraOf(line.item)].filter(Boolean).join('・'); if (extra) name.append(create('small', 'trade-extra', extra));
      row.append(hit, create('i', 'trade-tick'), icon, name, value);
      if (line.quantity > 1) {
        const amount = button('trade-count'); amount.setAttribute('aria-label', `改${line.item.name}的數量`);
        amount.addEventListener('click', () => { if (phase !== 'list') return; opened = opened === line.key ? '' : line.key; draw(); if (opened) rows.get(line.key)?.row.scrollIntoView({block: 'nearest'}); });
        amount.disabled = hit.disabled; name.append(amount);
      }
      if (opened === line.key && phase === 'list') row.append(editor(line));
      if (lock && line.item.fv !== undefined) row.append(starKey(line)); else if (line.locked) row.append(create('i', 'trade-star'));
      rows.set(line.key, {row, hit, value}); list.append(row);
    }
    if (!here.length) list.append(create('p', 'trade-split', '這一類沒有東西'));
    paint();
  }
  function paint() {
    const picked = chosen(), free = lines.filter(line => inTab(line) && !line.locked && !line.fixed), on = free.filter(line => picks.has(line.key)).length, sent = new Set((queue?.doneLines ?? []).map(line => line.key));
    for (const [name, key] of tabKeys) { key.setAttribute('aria-selected', String(name === tab)); key.lastChild.textContent = lines.filter(line => name === '全部' || line.group === name).length; }
    for (const line of lines) {
      const shownRow = rows.get(line.key); if (!shownRow) continue;
      const amount = shownRow.row.querySelector('.trade-count');
      shownRow.hit.setAttribute('aria-pressed', String(picks.has(line.key))); shownRow.row.classList.toggle('sent', sent.has(line.key));
      if (amount) amount.textContent = `×${count(amountOf(line))}${amountOf(line) < line.quantity ? `（共 ${count(line.quantity)}）` : ''}`;
      shownRow.value.textContent = line.unitPrice === undefined ? '' : `${count(amountOf(line) * line.unitPrice)} Z`;
    }
    root.dataset.phase = phase; info.textContent = `這類勾了 ${on}／${free.length} 種`; all.textContent = free.length && on === free.length ? '取消全選' : '全選'; all.disabled = !free.length || phase === 'running' || phase === 'confirm';
    note.textContent = message || (phase === 'list' && lines.some(line => line.unsure) ? '現在讀不到上鎖標記，沒有先幫你勾，確定要賣的請自己點。' : phase === 'list' && word === '存' && picked.some(line => line.locked) ? '上鎖的道具存進倉庫後星星會不見，取出來要再鎖一次。' : ''); note.hidden = !note.textContent;
    const place = meter(); gauge.hidden = !place;
    if (place) gauge.style.setProperty('--used', `${Math.min(100, place.used / place.max * 100)}%`);
    left.textContent = `已選 ${picked.length} 種`; right.textContent = place ? place.text : `合計 ${count(totalOf(picked))} Z`;
    halt.hidden = phase !== 'running'; main.disabled = phase === 'running' || phase === 'list' && !(ready && picked.length);
    main.textContent = phase === 'running' ? queue.sending > 1 ? `正在${word} ${queue.sending} 種` : `正在${word} ${queue.done + (queue.skipped?.length ?? 0) + 1}／${queue.total}` : phase === 'result' ? (queue.reason ? '知道了' : '完成') : `${verb} ${picked.length} 種`;
  }
  // Equipment, cards and refined items: named once, all together. Plain junk is not asked about.
  function confirm(picked) {
    const dear = picked.filter(line => line.valuable), ask = create('div', 'trade-confirm lg-rim'), names = create('div', 'trade-rows'), ends = create('div', 'trade-keys'), back = button('trade-plain lg-rim', '回去改'), go = button('lg-key', '全部賣出');
    for (const line of dear) { const row = create('div', 'trade-row'), icon = create('span', 'trade-icon'), name = create('span', 'trade-name', nameOf(line.item) + (line.quantity > 1 ? ` ×${line.quantity}` : '')); name.append(...[kindMark(line.item)].filter(Boolean)); icon.append(itemIcon(line.item)); row.append(icon, name, create('span', 'trade-value', `${count(line.quantity * line.unitPrice)} Z`)); names.append(row); }
    const rest = picked.length - dear.length, close = () => { ask.remove(); phase = 'list'; draw(); };
    back.addEventListener('click', close); go.addEventListener('click', () => { ask.remove(); begin(picked); });
    ask.setAttribute('role', 'alertdialog'); ask.setAttribute('aria-label', '確定要賣嗎'); ends.append(back, go);
    ask.append(create('h3', '', `這 ${dear.length} 樣是裝備、卡片或精煉過的`), create('p', '', '賣掉就拿不回來了，確定一起賣嗎？'), names, create('p', '', `${rest ? `另外還有 ${rest} 種，` : ''}合計 ${count(totalOf(picked))} Z`), ends);
    phase = 'confirm'; paint(); box.append(ask); back.focus({preventScroll: true});
  }
  function begin(picked) { phase = 'running'; opened = ''; queue = {total: picked.length, done: 0, doneLines: []}; draw(); start(picked); }
  all.addEventListener('click', () => { resume(); const free = lines.filter(line => inTab(line) && !line.locked && !line.fixed), on = free.every(line => picks.has(line.key)); for (const line of free) if (on) picks.delete(line.key); else picks.add(line.key); paint(); });
  halt.addEventListener('click', () => stop());
  main.addEventListener('click', () => {
    if (phase === 'result') { return queue.reason ? resume() : done(); }
    const picked = phase === 'list' ? chosen() : [];
    if (picked.length) { if (word === '賣' && picked.some(line => line.valuable)) confirm(picked); else begin(picked); }
  });
  bar.append(info, all); sum.append(left, right, gauge); keys.append(halt, main); box.append(tabs, bar, note, list, sum, keys); root.append(box);
  return {
    element: root,
    // false: shown, but nothing can be sent now (the owner says why).
    setReady(value) { if (ready !== value) { ready = value; paint(); } },
    // The bag changed. Kept for later while a trade runs or the question is on screen; under a result what was traded leaves the list.
    setLines(fresh) {
      const text = JSON.stringify(fresh.map(line => [line.key, line.quantity, line.unitPrice, line.locked, line.unsure, line.item.fv, line.group, line.valuable, line.item.name]));
      if (text === shown) return paint(); shown = text; next = fresh;
      if (phase === 'list' || phase === 'result') { const top = list.scrollTop; apply(fresh); draw(); list.scrollTop = top; }
    },
    progress(state) {
      const began = phase === 'running'; queue = state; phase = state.running ? 'running' : 'result';
      for (const line of [...state.doneLines, ...(state.skipped ?? []).map(skip => skip.line)]) picks.delete(line.key);
      const got = word === '賣' ? `，得到 ${count(totalOf(state.doneLines))} Z` : '';
      message = state.running ? '' : (state.reason ? `已${word} ${state.done} 種，剩 ${state.left} 種：${state.reason}。` : `已${word} ${state.done} 種${got}。`) + skippedText(state.skipped ?? [], word);
      if (began && state.running) paint(); else draw();
    },
  };
}
