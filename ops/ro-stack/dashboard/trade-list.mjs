// The one list for selling, storing and taking out (user, 12/24): groups, tick, 全選 for the group on screen, a quantity per row, locked rows last. Content only: it fills
// the container it is put in and scrolls by itself. It sends nothing; `start(lines)` and `stop()` are the owner's, which reports back through progress(queue).
//   line: {key, item, quantity, unitPrice?, group, locked, unsure, valuable, ticked}
import {create, itemIcon} from './krm-frozen-shared.mjs';
import {GROUPS, totalOf} from './bag-junk.mjs';

const count = value => Number(value).toLocaleString('en-US');
const button = (className, text) => Object.assign(create('button', className, text), {type: 'button'});
const nameOf = item => (Number(item.refine) ? `+${item.refine} ` : '') + item.name;

export function createTradeList({verb = '賣出', start, stop, done, foot = () => ''}) {
  const word = verb[0], root = create('div', 'trade-list'), tabs = create('div', 'trade-tabs'), bar = create('div', 'trade-bar'), info = create('span'), all = button('lg-rim');
  const note = create('p', 'trade-note'), list = create('div', 'trade-rows'), sum = create('div', 'trade-sum'), left = create('span'), right = create('b');
  const keys = create('div', 'trade-keys'), halt = button('trade-plain lg-rim', '停止'), main = button('lg-key');
  let lines = [], next = null, tab = '', phase = 'list', message = '', opened = '', shown = '', queue = null;
  const picks = new Set(), amounts = new Map(), seen = new Set();
  tabs.setAttribute('role', 'tablist'); note.setAttribute('role', 'status');
  const tabKeys = new Map(GROUPS.map(name => {
    const key = button('', name); key.setAttribute('role', 'tab'); key.append(create('small'));
    key.addEventListener('click', () => { tab = name; opened = ''; draw(); list.scrollTop = 0; }); tabs.append(key); return [name, key];
  }));
  const inTab = line => tab === '全部' || line.group === tab, amountOf = line => amounts.get(line.key) ?? line.quantity;
  const chosen = () => lines.filter(line => picks.has(line.key)).map(line => ({...line, quantity: amountOf(line)}));

  function apply(fresh) {
    lines = fresh; next = null;
    const keep = new Map(lines.map(line => [line.key, line]));
    for (const line of lines) if (!seen.has(line.key)) { seen.add(line.key); if (line.ticked) picks.add(line.key); }
    for (const key of picks) if (!keep.has(key) || keep.get(key).locked) picks.delete(key);
    for (const [key, amount] of amounts) if (!keep.has(key) || amount >= keep.get(key).quantity) amounts.delete(key);
    tab ||= lines.some(line => line.group === '雜物') ? '雜物' : '全部';
  }
  function editor(line) {
    const box = create('div', 'trade-amount'), less = button('lg-rim', '−'), more = button('lg-rim', '＋'), full = button('lg-rim', '全部'), input = create('input');
    Object.assign(input, {type: 'text', inputMode: 'numeric', enterKeyHint: 'done', maxLength: 5, value: amountOf(line)}); input.setAttribute('aria-label', `${line.item.name}的數量`);
    const set = value => { const n = Math.min(line.quantity, Math.max(1, Math.trunc(Number(value)) || 1)); if (n < line.quantity) amounts.set(line.key, n); else amounts.delete(line.key); if (!line.locked) picks.add(line.key); input.value = n; paint(); };
    less.setAttribute('aria-label', '少一個'); more.setAttribute('aria-label', '多一個');
    less.addEventListener('click', () => set(amountOf(line) - 1)); more.addEventListener('click', () => set(amountOf(line) + 1)); full.addEventListener('click', () => set(line.quantity));
    input.addEventListener('focus', () => input.select()); input.addEventListener('change', () => set(input.value)); input.addEventListener('keydown', event => { if (event.key === 'Enter') input.blur(); });
    box.append(less, input, more, full); return box;
  }
  let rows = new Map();
  function draw() { // the group on screen; a tick only repaints
    const here = lines.filter(inTab).sort((a, b) => a.locked - b.locked); rows = new Map(); list.replaceChildren();
    for (const line of here) {
      if (line.locked && !list.querySelector('.trade-split')) list.append(create('p', 'trade-split', word === '賣' ? '上鎖的不會賣掉' : `上鎖的不跟全選一起${word}`));
      const row = create('div', `trade-row${line.locked ? ' locked' : ''}`), hit = button('trade-hit'), name = create('span', 'trade-name', nameOf(line.item)), value = create('span', 'trade-value');
      hit.setAttribute('aria-label', nameOf(line.item)); hit.disabled = line.locked && word === '賣';
      hit.addEventListener('click', () => { if (phase !== 'list') return; if (!picks.delete(line.key)) picks.add(line.key); paint(); });
      const icon = create('span', 'trade-icon'); icon.append(itemIcon(line.item)); row.append(hit, create('i', 'trade-tick'), icon, name, value);
      if (line.quantity > 1) {
        const amount = button('trade-count'); amount.setAttribute('aria-label', `改${line.item.name}的數量`);
        amount.addEventListener('click', () => { if (phase !== 'list') return; opened = opened === line.key ? '' : line.key; draw(); if (opened) rows.get(line.key)?.row.scrollIntoView({block: 'nearest'}); });
        amount.disabled = hit.disabled; name.append(amount);
      }
      if (opened === line.key && phase === 'list') row.append(editor(line));
      if (line.item.fv !== undefined || line.locked) row.append(create('i', 'trade-star'));
      rows.set(line.key, {row, hit, value}); list.append(row);
    }
    if (!here.length) list.append(create('p', 'trade-split', '這一類沒有東西'));
    paint();
  }
  function paint() {
    const picked = chosen(), free = lines.filter(line => inTab(line) && !line.locked), on = free.filter(line => picks.has(line.key)).length, sent = new Set((queue?.doneLines ?? []).map(line => line.key));
    for (const [name, key] of tabKeys) { key.setAttribute('aria-selected', String(name === tab)); key.lastChild.textContent = lines.filter(line => name === '全部' || line.group === name).length; }
    for (const line of lines) {
      const shownRow = rows.get(line.key); if (!shownRow) continue;
      const amount = shownRow.row.querySelector('.trade-count');
      shownRow.hit.setAttribute('aria-pressed', String(picks.has(line.key))); shownRow.row.classList.toggle('sent', sent.has(line.key));
      if (amount) amount.textContent = `×${count(amountOf(line))}${amountOf(line) < line.quantity ? `（共 ${count(line.quantity)}）` : ''}`;
      shownRow.value.textContent = line.unitPrice === undefined ? '' : `${count(amountOf(line) * line.unitPrice)} Z`;
    }
    root.dataset.phase = phase; info.textContent = `這類勾了 ${on}／${free.length} 種`; all.textContent = free.length && on === free.length ? '取消全選' : '全選'; all.disabled = !free.length || phase !== 'list';
    note.textContent = message || (phase === 'list' && lines.some(line => line.unsure) ? '現在讀不到上鎖標記，沒有先幫你勾，確定要賣的請自己點。' : ''); note.hidden = !note.textContent;
    left.textContent = `已選 ${picked.length} 種`; right.textContent = lines.some(line => line.unitPrice !== undefined) ? `合計 ${count(totalOf(picked))} Z` : foot();
    halt.hidden = phase !== 'running'; main.disabled = phase === 'running' || phase === 'list' && !picked.length;
    main.textContent = phase === 'running' ? `正在${word} ${queue.done + 1}／${queue.total}` : phase === 'result' ? (queue.reason ? '知道了' : '完成') : `${verb} ${picked.length} 種`;
  }
  // Equipment, cards and refined items: named once, all together. Plain junk is not asked about.
  function confirm(picked) {
    const dear = picked.filter(line => line.valuable), box = create('div', 'trade-confirm lg-rim'), names = create('div', 'trade-rows'), ends = create('div', 'trade-keys'), back = button('trade-plain lg-rim', '回去改'), go = button('lg-key', '全部賣出');
    for (const line of dear) { const row = create('div', 'trade-row'), icon = create('span', 'trade-icon'); icon.append(itemIcon(line.item)); row.append(icon, create('span', 'trade-name', nameOf(line.item) + (line.quantity > 1 ? ` ×${line.quantity}` : '')), create('span', 'trade-value', `${count(line.quantity * line.unitPrice)} Z`)); names.append(row); }
    const rest = picked.length - dear.length, close = () => { box.remove(); phase = 'list'; draw(); };
    back.addEventListener('click', close); go.addEventListener('click', () => { box.remove(); begin(picked); });
    box.setAttribute('role', 'alertdialog'); box.setAttribute('aria-label', '確定要賣嗎'); ends.append(back, go);
    box.append(create('h3', '', `這 ${dear.length} 樣是裝備、卡片或精煉過的`), create('p', '', '賣掉就拿不回來了，確定一起賣嗎？'), names, create('p', '', `${rest ? `另外還有 ${rest} 種，` : ''}合計 ${count(totalOf(picked))} Z`), ends);
    phase = 'confirm'; paint(); root.append(box); back.focus({preventScroll: true});
  }
  function begin(picked) { phase = 'running'; opened = ''; queue = null; start(picked); }
  all.addEventListener('click', () => { const free = lines.filter(line => inTab(line) && !line.locked), on = free.every(line => picks.has(line.key)); for (const line of free) if (on) picks.delete(line.key); else picks.add(line.key); paint(); });
  halt.addEventListener('click', () => stop());
  main.addEventListener('click', () => {
    if (phase === 'result') { if (!queue.reason) return done(); phase = 'list'; message = ''; queue = null; apply(next ?? lines); return draw(); }
    const picked = phase === 'list' ? chosen() : [];
    if (picked.length) { if (word === '賣' && picked.some(line => line.valuable)) confirm(picked); else begin(picked); }
  });
  bar.append(info, all); sum.append(left, right); keys.append(halt, main); root.append(tabs, bar, note, list, sum, keys);
  return {
    element: root,
    // The bag changed. Kept for later while a trade runs or its result is on screen.
    setLines(fresh) {
      const text = JSON.stringify(fresh.map(line => [line.key, line.quantity, line.unitPrice, line.locked, line.unsure, line.item.fv]));
      if (text === shown) return; shown = text; next = fresh;
      if (phase === 'list') { apply(fresh); draw(); }
    },
    progress(state) {
      queue = state; phase = state.running ? 'running' : 'result';
      for (const line of state.doneLines) picks.delete(line.key);
      const got = word === '賣' ? `，得到 ${count(totalOf(state.doneLines))} Z` : '';
      message = state.running ? '' : state.reason ? `已${word} ${state.done} 種，剩 ${state.left} 種：${state.reason}。` : `已${word} ${state.done} 種${got}。`;
      draw();
    },
  };
}
