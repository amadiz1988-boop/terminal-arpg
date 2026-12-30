/* eslint-disable no-undef -- lastState 是 app.js 的共用變數（畫面目前的狀態） */
// G8L-289 時裝圖鑑的畫面（使用者選定的排法 A）：上半是自己的角色，左邊搭配／還原／隱藏，右邊是穿著的，下面分類和清單。
// 點一件就換：先換畫面再送出，失敗換回並說原因（wardrobe-model.mjs）。清單只畫看得到的格子，捲動時重複使用同一批。
import {createServiceShell, serviceDialog} from './service-shell.mjs';
import {wardrobeOf, watchWardrobe, wardrobeReason} from './wardrobe-session.mjs';
import {CATEGORIES, SORTS, listItems, totalOf, visibleRange, wornLook, categoryOf, readSeen, writeSeen} from './wardrobe-list.mjs';
import {costumeSlots} from './wardrobe-slots.generated.mjs';
import {WARDROBE_CABINETS, WARDROBE_WORN} from './wardrobe-contract.mjs';

const LATE_MS = 8000; // 到了以後這麼久還沒有內容，就讓玩家自己重開；只提示一次，不重問伺服器
const make = (tag, className = '', text) => { const n = document.createElement(tag); if (className) n.className = className; if (text !== undefined) n.textContent = text; return n; };
const key = (className, text, onclick) => { const b = make('button', className, text); b.type = 'button'; b.onclick = onclick; return b; };
const press = (node, on) => node.setAttribute('aria-pressed', String(Boolean(on)));
const names = () => window.roAssetResolver;
// 這一頁全是時裝，名字前面的「(服飾)」不用再說；沒有中文名的叫「時裝」，不露出編號。
const plainName = name => (!name || name.startsWith('道具 #') ? '時裝' : name.replace(/^[([（［【]\s*(服飾|時裝|時裝裝備)\s*[)\]）］】]\s*/u, '') || '時裝');
export const costumeName = id => plainName(names()?.resolveItemName?.({itemId: id}));
const iconOf = id => names()?.resolveItemIcon?.(id) ?? null, hasIcon = id => iconOf(id) !== null;
export function icon(id) {
  const src = iconOf(id); if (!src) return make('span', 'wear-icon', '？'); // 還沒有圖的
  const image = make('img', 'wear-icon'); image.alt = ''; image.decoding = 'async'; image.draggable = false; image.src = src;
  return image;
}
const ICONS = {
  plans: '<rect x="3" y="3" width="6" height="6" rx="1.5"/><rect x="11" y="3" width="6" height="6" rx="1.5"/><rect x="3" y="11" width="6" height="6" rx="1.5"/><rect x="11" y="11" width="6" height="6" rx="1.5"/>',
  undo: '<path d="M4 8H12A4 4 0 0 1 12 16H8"/><path d="M7 4.5L3.5 8L7 11.5"/>',
  hide: '<path d="M2.5 10Q10 2.5 17.5 10Q10 17.5 2.5 10Z"/><circle cx="10" cy="10" r="2.4"/>',
};
function tool(name, text, onclick) {
  const b = key('wear-tool lg-rim', undefined, onclick);
  b.innerHTML = `<svg viewBox="0 0 20 20" aria-hidden="true">${ICONS[name]}</svg><span></span>`; b.lastChild.textContent = text;
  return b;
}
// 紙娃娃：世界樹以外的畫面也用同一套。沒有外觀資料時只是空的，換裝照樣能用。
function paperdoll(stage) {
  let doll = null, gone = false, latest = null;
  const paint = () => { if (doll && latest) void doll.update(latest); };
  if (window.RoAppearanceEnabled) window.RoAppearanceReady?.then(() => {
    if (gone) return;
    doll = window.RoAppearanceModule?.mountAppearancePaperdoll({lookApi: window.RoAppearanceLookApi, stage, canvasSelector: '.wear-canvas', turn: 'phone', shadow: true}) ?? null; paint();
  }, () => {});
  return {show(look, dir) { latest = look ? {look, action: 'stand', dir} : null; paint(); }, dispose() { gone = true; doll?.destroy(); doll = null; }};
}

export function openWardrobe(host, {charId, onClose, reopen, lateMs = LATE_MS, storage = globalThis.localStorage}) {
  const model = wardrobeOf(charId), life = new AbortController(), {signal} = life, seenKey = `wardrobe-seen-${charId}`;
  let tab = 'wear', category = 'top', sort = 0, onlyStar = false, dir = 0, late = false, seen = null, order = [], orderKey = '', worn = '', frame = 0, toastTimer = 0, lateTimer = 0, dialog = null, ended = false;
  const shell = createServiceShell({title: '時裝圖鑑', tabs: [{id: 'wear', label: '更衣'}, {id: 'book', label: '圖鑑'}], onTab: id => { tab = id; list.scrollTop = 0; draw(); }, onClose,
    stage: film => { film.classList.add('wear-stage'); }});
  const {root, film, body, foot} = shell;
  root.classList.add('wear');
  // 排法 A：分頁和 × 在人物上面那一列，板子裡只有分類、清單、篩選。
  const cap = root.querySelector('.svc-cap'); cap.prepend(shell.nav); cap.append(shell.close); shell.fold.remove();
  const doll = make('div', 'wear-doll'); doll.tabIndex = 0; doll.setAttribute('role', 'img'); doll.setAttribute('aria-label', '角色，左右拖曳可以轉身');
  const tools = make('div', 'wear-tools'), own = make('div', 'wear-worn'), unsaved = key('wear-unsaved lg-rim', '還沒存到方案', () => plansDialog());
  const hide = tool('hide', '隱藏', () => { const show = !model.view().show; void ask(model.display(show)); toast(show ? '時裝顯示了' : '時裝藏起來了，能力加成還在'); });
  tools.append(tool('plans', '搭配', () => plansDialog()), tool('undo', '還原', undo), hide);
  film.append(doll, tools, own, unsaved);
  const picture = paperdoll(doll);
  const chips = make('div', 'svc-chips wear-kinds'), area = make('div', 'wear-area'), list = make('div', 'wear-list'), sheet = make('div', 'wear-sheet'), empty = make('div', 'wear-empty');
  for (const {id, label} of CATEGORIES) { const b = key('', label, () => { category = id; list.scrollTop = 0; draw(); }); b.dataset.kind = id; b.append(make('span', 'wear-new', '新')); chips.append(b); }
  list.append(sheet); area.append(chips, list, empty); body.append(area);
  const filter = make('div', 'wear-filter'), order1 = key('', '', () => { sort = (sort + 1) % SORTS.length; list.scrollTop = 0; draw(); }), stars = key('', '★', () => { onlyStar = !onlyStar; list.scrollTop = 0; draw(); });
  const count = make('span', 'wear-count'), grow = key('wear-grow', '', () => { const tall = root.classList.toggle('wear-tall'); grow.setAttribute('aria-label', tall ? '收起清單' : '展開清單'); draw(); });
  stars.setAttribute('aria-label', '只看有星號的'); grow.setAttribute('aria-label', '展開清單');
  filter.append(order1, stars, count, grow); foot.append(filter);
  const say = make('div', 'wear-toast'); say.setAttribute('role', 'status'); root.append(say);
  const toast = text => { if (!text) return; say.textContent = text; say.classList.add('on'); clearTimeout(toastTimer); toastTimer = setTimeout(() => say.classList.remove('on'), 2600); };

  // ---- 動作 ----
  async function ask(answer) { const result = await answer; if (!ended) toast(wardrobeReason(result)); return result; }
  const wornIds = view => [...new Set(view.worn.slice(0, WARDROBE_WORN).filter(Boolean))];
  // 會動到身上的：先記下哪幾格剛空出來，人物馬上就跟著變。
  const bare = new Set();
  function change(send) {
    const before = model.view().worn, answer = send();
    model.view().worn.forEach((id, at) => { if (at < WARDROBE_WORN && before[at] && !id) bare.add(at + 1); });
    return ask(answer);
  }
  function wear(id) {
    const view = model.view(), at = view.worn.indexOf(id);
    if (!view.has(id)) return toast(`「${costumeName(id)}」還沒取得`);
    seen?.add(id); // 看過了，不再標「新」
    return change(() => (at >= 0 ? model.wear(at + 1, 0) : model.wear(costumeSlots(id)[0], id)));
  }
  function undo() {
    const view = model.view();
    if (!view.dirty) return toast(view.src ? '已經和方案一樣了' : '還沒有換過');
    if (!view.src) return toast('現在這套不是從方案來的，沒有可以還原的樣子');
    return void applyPlan(view.src, true);
  }
  async function applyPlan(plan, discard = false) {
    if (!discard && model.view().dirty) return unsavedDialog(plan);
    const result = await change(() => model.apply(plan, {discard}));
    if (ended) return;
    if (result.reason === 'WARDROBE_UNSAVED') return unsavedDialog(plan);
    if (result.ok && result.receipt?.skipped?.length) toast(`有 ${result.receipt.skipped.length} 件現在的職業或地圖不能穿，先空著`);
  }
  async function savePlan(plan) { const result = await ask(model.save(plan)); if (!ended && result.ok) toast(`已存到方案 ${plan}`); return result; }

  // ---- 視窗 ----
  function unsavedDialog(plan) {
    const {src} = model.view(), target = src || [...Array(WARDROBE_CABINETS).keys()].map(n => n + 1).find(n => !model.view().cabinets.has(n)) || 0;
    dialog = serviceDialog(root, {title: '現在這套還沒存', okText: target ? `先存到方案 ${target}，再換` : '不用存，直接換', cancelText: '取消', className: 'wear-ask',
      onSubmit: () => { if (!target) return void applyPlan(plan, true); void savePlan(target).then(result => { if (result.ok && !ended) void applyPlan(plan); }); }});
    dialog.body.append(make('p', '', `換上方案 ${plan} 後，現在的搭配會不見。`));
    if (target) dialog.ok.after(key('svc-plain', '不用存，直接換', () => { dialog.close(); void applyPlan(plan, true); }));
  }
  function plansDialog() {
    const view = model.view(); let pick = view.src || 1;
    const dolls = [], cells = make('div', 'wear-plans');
    const end = () => { dolls.splice(0).forEach(one => one.dispose()); };
    dialog = serviceDialog(root, {title: '搭配方案', okText: '換上', cancelText: '關閉', className: 'wear-plan-sheet', onSubmit: () => { end(); void applyPlan(pick); }, onCancel: end});
    const save = key('svc-plain', '', () => { end(); dialog.close(); void savePlan(pick); });
    const paint = () => {
      for (const cell of cells.children) press(cell, Number(cell.dataset.plan) === pick);
      dialog.ok.textContent = `換上方案 ${pick}`; dialog.ok.disabled = !view.cabinets.has(pick); save.disabled = !view.ready;
      save.textContent = `${view.cabinets.has(pick) && pick !== view.src ? '蓋掉' : '存到'}方案 ${pick}`; // 會蓋掉別套的，先寫明
    };
    for (let n = 1; n <= WARDROBE_CABINETS; n += 1) {
      const set = view.cabinets.get(n), cell = key('wear-plan', undefined, () => { pick = n; paint(); }), shown = make('span', 'wear-plan-look');
      cell.dataset.plan = n; cell.append(shown, make('b', '', `方案 ${n}`)); if (view.src === n) cell.append(make('em', '', view.dirty ? '有變更' : '使用中'));
      if (!set) shown.textContent = '空的';
      else if (window.RoAppearanceEnabled) { const one = paperdoll(shown); dolls.push(one); one.show(wornLook(look(), {worn: set, bare: new Set([1, 2, 3, 4].filter(slot => view.worn[slot - 1]))}), 0); }
      else shown.append(...[...new Set(set.slice(0, WARDROBE_WORN).filter(Boolean))].map(icon));
      cells.append(cell);
    }
    dialog.body.append(cells); dialog.ok.before(save); paint();
    signal.addEventListener('abort', end, {once: true});
  }

  // ---- 畫面 ----
  const look = () => (typeof lastState !== 'undefined' && Number(lastState?.character?.charId) === charId ? lastState.character.look : null);
  const shownLook = view => wornLook(look(), {...view, bare});
  let fresh = new Set();
  const tiles = new Map(), spare = [];
  function tile() {
    const node = spare.pop() ?? make('div', 'wear-tile');
    if (!node.firstChild) node.append(key('wear-pick'), make('span', 'wear-tag'), key('wear-star'));
    return node;
  }
  function paintTile(node, id, view) {
    const [pick, tag, star] = node.children, on = view.worn.includes(id), has = view.has(id), starred = view.stars.has(id), waits = view.waiting.has(id);
    if (node.dataset.item !== String(id)) {
      node.dataset.item = id; pick.replaceChildren(icon(id), make('b'));
      const name = pick.lastChild;
      if (names()?.bindItemName) names().bindItemName(name, {itemId: id}, plainName); else name.textContent = costumeName(id);
    }
    const blocked = on && costumeSlots(id).some(slot => view.blocked.includes(slot)), mark = `${on}${has}${starred}${blocked}${waits}${fresh.has(id)}`;
    if (node.dataset.mark === mark) return;
    node.dataset.mark = mark;
    node.classList.toggle('on', on); node.classList.toggle('off', !has); press(pick, on);
    tag.textContent = blocked ? '現在不能穿' : on ? '穿戴中' : !has ? '未取得' : waits ? '登錄中' : fresh.has(id) ? '新' : ''; tag.hidden = !tag.textContent; tag.classList.toggle('new', tag.textContent === '新');
    star.hidden = !has; star.textContent = starred ? '★' : '☆'; star.setAttribute('aria-label', starred ? '取消星號' : '加上星號'); press(star, starred);
  }
  function grid() {
    const wide = sheet.clientWidth, columns = Math.max(3, Math.floor((wide + 8) / 118)), width = (wide - 8 * (columns - 1)) / columns, tall = Number(getComputedStyle(list).getPropertyValue('--tile')) || 104;
    return {columns, width, rowHeight: tall + 8, tall};
  }
  function drawTiles() {
    if (!sheet.clientWidth) return;
    const view = model.view(), {columns, width, rowHeight, tall} = grid();
    const {from, to, rows} = visibleRange({top: list.scrollTop, height: list.clientHeight, rowHeight, columns, count: order.length});
    const need = new Set(order.slice(from, to));
    for (const [id, node] of tiles) if (!need.has(id)) { tiles.delete(id); node.remove(); node.dataset.mark = ''; spare.push(node); }
    sheet.style.height = `${Math.max(0, rows * rowHeight - 8)}px`;
    for (let at = from; at < to; at += 1) {
      const id = order[at]; let node = tiles.get(id);
      if (!node) { node = tile(); tiles.set(id, node); }
      node.style.cssText = `width:${width}px;height:${tall}px;transform:translate(${(at % columns) * (width + 8)}px,${Math.floor(at / columns) * rowHeight}px)`;
      paintTile(node, id, view); if (!node.isConnected) sheet.append(node);
    }
  }
  // 一個影格最多畫一次；只是捲動就只補格子。
  let whole = false;
  const later = (all = true) => { whole ||= all; frame ||= requestAnimationFrame(() => { const every = whole; frame = 0; whole = false; if (!ended) (every ? draw : drawTiles)(); }); };
  function drawEmpty(view) {
    const [title, text, again] = view.missed || (late && !view.open) ? ['時裝圖鑑的內容沒有到齊', '重新打開就會好，東西都還在。', true]
      : !view.open ? ['讀取中', '', false] : order.length ? [] : onlyStar ? ['這裡沒有加星號的', '把喜歡的點上星號，就會出現在這裡。'] : ['這裡還沒有時裝', '轉蛋抽到、或從背包登錄後，會出現在這裡。'];
    const mark = `${title ?? ''}${again ?? ''}`;
    empty.hidden = !title; list.hidden = Boolean(title);
    if (empty.dataset.mark === mark) return;
    empty.dataset.mark = mark; empty.replaceChildren(...(title ? [make('b', '', title), ...(text ? [make('span', '', text)] : []), ...(again ? [key('svc-plain', '重新打開', reopen)] : [])] : []));
  }
  function draw() {
    if (ended) return;
    const view = model.view();
    const owned = new Set(view.items());
    if (view.open) { seen ??= readSeen(storage?.getItem(seenKey)) ?? new Set(owned); fresh = new Set([...owned].filter(id => !seen.has(id))); }
    shell.selectTab(tab);
    for (const chip of chips.children) { press(chip, chip.dataset.kind === category); chip.lastChild.hidden = ![...fresh].some(id => categoryOf(id) === chip.dataset.kind); }
    // 只在換分類、換篩選、圖鑑有變時重排：點一件不會讓格子跳位置。
    const nextKey = [tab, category, sort, onlyStar, owned.size, onlyStar ? view.stars.size : 0, SORTS[sort].id === 'name' ? namesAt : 0].join();
    if (nextKey !== orderKey) {
      orderKey = nextKey;
      order = view.open ? listItems({owned, stars: view.stars, fresh, worn: view.worn, category, book: tab === 'book', onlyStar, sort: SORTS[sort].id, nameOf: costumeName, known: hasIcon}) : [];
      if (SORTS[sort].id === 'name' && !named.has(`${tab}${category}`)) { // 名字是分批問的：到齊以後再排一次
        named.add(`${tab}${category}`); void Promise.resolve(names()?.ensureItemNames?.(order)).then(() => { namesAt += 1; later(); });
      }
    }
    drawEmpty(view); drawTiles();
    order1.textContent = SORTS[sort].label; press(stars, onlyStar);
    count.textContent = view.open ? `${[...owned].filter(id => categoryOf(id) === category).length} / ${totalOf(category, owned, hasIcon)}` : '';
    // 人物、穿著的、工具
    const mine = wornIds(view), state = JSON.stringify([mine, view.blocked]);
    if (state !== worn) {
      if (worn) { doll.classList.remove('pop'); void doll.offsetWidth; doll.classList.add('pop'); }
      worn = state;
      own.replaceChildren(...mine.map(id => { const b = key('wear-slot lg-rim', undefined, () => wear(id)); b.setAttribute('aria-label', `脫下${costumeName(id)}`); b.append(icon(id), make('em', '', '×')); return b; }));
    }
    picture.show(shownLook(view), dir);
    press(hide, !view.show); hide.lastChild.textContent = view.show ? '隱藏' : '顯示';
    unsaved.hidden = !view.ready || !(view.dirty || view.checking); unsaved.textContent = view.checking ? '結果確認中' : '還沒存到方案';
    tools.inert = !view.ready;
  }
  let namesAt = 0; const named = new Set();

  // ---- 手勢 ----
  sheet.addEventListener('click', event => {
    const node = event.target.closest('.wear-tile'); if (!node) return;
    const id = Number(node.dataset.item);
    if (event.target.closest('.wear-star')) { const on = !model.view().stars.has(id); void ask(model.star(id, on)); } else if (event.target.closest('.wear-pick')) void wear(id);
  });
  list.addEventListener('scroll', () => later(false), {passive: true});
  let from = null;
  const turn = step => { dir = (dir + step + 8) % 8; picture.show(shownLook(model.view()), dir); };
  doll.addEventListener('pointerdown', event => { from = event.clientX; doll.setPointerCapture(event.pointerId); });
  doll.addEventListener('pointermove', event => { if (from === null || Math.abs(event.clientX - from) < 18) return; turn(event.clientX > from ? 1 : -1); from = event.clientX; });
  for (const type of ['pointerup', 'pointercancel']) doll.addEventListener(type, () => { from = null; });
  doll.addEventListener('keydown', event => { if (event.key === 'ArrowLeft' || event.key === 'ArrowRight') { event.preventDefault(); turn(event.key === 'ArrowRight' ? 1 : -1); } });

  host.textContent = ''; host.append(root);
  const stop = watchWardrobe(() => later()); 
  window.addEventListener('native:state', () => { if (!model.pending()) bare.clear(); later(); }, {signal}); // 結果之後的第一筆狀態已經帶著新外觀
  const resize = new ResizeObserver(() => later()); resize.observe(list);
  draw();
  return {
    // 伺服器確認到了：內容（開頁快照）應該已經先到。
    arrived() { if (!lateTimer && !ended) lateTimer = setTimeout(() => { late = true; draw(); }, lateMs); draw(); },
    dispose() {
      if (ended) return;
      const view = model.view(); if (view.open) { try { storage?.setItem(seenKey, writeSeen(view.items())); } catch { /* 只是「新」的標示 */ } }
      ended = true; life.abort(); stop(); resize.disconnect(); clearTimeout(toastTimer); clearTimeout(lateTimer); cancelAnimationFrame(frame);
      picture.dispose(); shell.dispose(); host.textContent = '';
    },
  };
}
