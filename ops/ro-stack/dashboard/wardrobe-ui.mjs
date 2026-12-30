/* eslint-disable no-undef -- lastState 是 app.js 的共用變數（畫面目前的狀態） */
// G8L-289 時裝圖鑑的畫面（使用者選定的排法 A）：上半是自己的角色，左邊搭配／還原／隱藏，右邊是穿著的，下面分類和清單。
// 點一件就換：先換畫面再送出，失敗換回並說原因（wardrobe-model.mjs）。清單只畫看得到的格子，捲動時重複使用同一批。
// 試穿（隨機搭配、還沒取得的）只在畫面上，不送伺服器；按「穿上這套」才照一般換裝送出。
import {createServiceShell, serviceDialog} from './service-shell.mjs';
import {wardrobeOf, watchWardrobe, wardrobeReason} from './wardrobe-session.mjs';
import {CATEGORIES, SORTS, picksOf, pickRows, bookItems, listItems, visibleRange, wornLook, wearSteps, pushFront, categoryOf, readSeen, writeSeen} from './wardrobe-list.mjs';
import {costumeIds, costumeSlots} from './wardrobe-slots.generated.mjs';
import {costumeSource, costumeLevel} from './wardrobe-sources.generated.mjs';
import {wearCells} from './wardrobe-model.mjs';
import {wardrobeProgress} from './wardrobe-progress.mjs';
import {pickOutfit} from './wardrobe-random.mjs';
import {COLORS, WORDS, loadSearch, searchCostumes} from './wardrobe-search.mjs';
import {WARDROBE_CABINETS, WARDROBE_WORN} from './wardrobe-contract.mjs';

const RECENT_MAX = 30, FINDS_MAX = 6, OUTFITS_MAX = 10, FEW = 3;
const REEL_MS = 300, REEL_STEP_MS = 100; // 隨機搭配：第一格停下的時間、每格晚多少（四格約 0.6 秒）；樣式裡的 --stop 用同一個數字
// 哪一台轉蛋：和世界樹卡片、轉蛋頁同樣的說法（service-rotation.mjs gachaDuty）。
const MACHINE = {head_top_a: '頭上(A)時裝', head_top_b: '頭上(B)時裝', head_mid: '頭中時裝', head_low: '頭下時裝', multi: '多部位時裝', garment: '披風時裝'};
const LATE_MS = 8000; // 到了以後這麼久還沒有內容，就讓玩家自己重開；只提示一次，不重問伺服器
const make = (tag, className = '', text) => { const n = document.createElement(tag); if (className) n.className = className; if (text !== undefined) n.textContent = text; return n; };
const key = (className, text, onclick) => { const b = make('button', className, text); b.type = 'button'; b.onclick = onclick; return b; };
const press = (node, on) => node.setAttribute('aria-pressed', String(Boolean(on)));
const names = () => window.roAssetResolver;
// 這一頁全是時裝，名字前面的「(服飾)」不用再說。沒有中文名的寫編號，玩家才分得出是哪一件。
const baseName = name => (!name || name.startsWith('道具 #') ? `未命名時裝 ${name?.slice(4) ?? ''}`.trim() : name.replace(/^[([（［【]\s*(服飾|時裝|時裝裝備)\s*[)\]）］】]\s*/u, '') || '時裝');
// 登錄以後就不會到期、也不分歸屬，這些字留著會讓人誤會。搜尋用原本的名字，打「租賃」照樣找得到。
const plainName = name => baseName(name).replace(/[([【](租賃|歸屬|活動專用)[)\]】]/gu, '');
const fullName = id => names()?.resolveItemName?.({itemId: id});
export const costumeName = id => plainName(fullName(id));
const sourceText = id => { const source = costumeSource(id); return source ? `${MACHINE[source.machine]}轉蛋　${source.tier} 級` : '現在抽不到'; };
const calm = () => globalThis.matchMedia?.('(prefers-reduced-motion: reduce)').matches ?? false;
const iconOf = id => names()?.resolveItemIcon?.(id) ?? null;
export function icon(id) {
  const src = iconOf(id); if (!src) return make('span', 'wear-icon', '？'); // 還沒有圖的
  const image = make('img', 'wear-icon'); image.alt = ''; image.decoding = 'async'; image.draggable = false; image.src = src;
  return image;
}
const ICONS = {
  dice: '<rect x="3" y="3" width="14" height="14" rx="4"/><path d="M7 7h.01M13 7h.01M10 10h.01M7 13h.01M13 13h.01" stroke-width="2.4"/>',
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

const AVAILABLE = new Set(costumeIds().filter(costumeSource)); // 抽得到的才算進收集進度
const PICK_NAME = new Map(picksOf(true).map(one => [one.id, one.label]));
export function openWardrobe(host, {charId, onClose, reopen, lateMs = LATE_MS, storage = globalThis.localStorage}) {
  const model = wardrobeOf(charId), life = new AbortController(), {signal} = life, seenKey = `wardrobe-seen-${charId}`;
  // 只記在這台裝置上的：篩選、最近穿過的、最近找過的。換手機就從頭開始。
  const kept = (name, start) => { try { return JSON.parse(storage?.getItem(`wardrobe-${name}-${charId}`)) ?? start; } catch { return start; } };
  const keep = (name, value) => { try { storage?.setItem(`wardrobe-${name}-${charId}`, JSON.stringify(value)); } catch { /* 存不進去就只在這次有效 */ } };
  const rows = value => (Array.isArray(value) ? value : []);
  const picks = {wear: 'own', book: 'all', ...kept('pick', {})}; let recent = rows(kept('recent', [])), finds = rows(kept('finds', []));
  for (const id of ['wear', 'book']) if (!picksOf(id === 'book').some(one => one.id === picks[id])) picks[id] = id === 'book' ? 'all' : 'own';
  // trial：試穿中的那一身 {worn, id}；id 是還沒取得的那一件，隨機搭配時是 0。
  let trial = null, spin = null, outfits = [], query = null, scope = null, hits = null, looks = null;
  let tab = 'wear', category = 'top', sort = 0, dir = 0, late = false, seen = null, order = [], orderKey = '', worn = '', frame = 0, toastTimer = 0, lateTimer = 0, dialog = null, ended = false;
  const shell = createServiceShell({title: '時裝圖鑑', tabs: [{id: 'wear', label: '更衣'}, {id: 'book', label: '圖鑑'}], onTab: id => { tab = id; stopTrial(); list.scrollTop = 0; hits = null; draw(); }, onClose,
    stage: film => { film.classList.add('wear-stage'); }});
  const {root, film, body, foot} = shell;
  root.classList.add('wear');
  // 排法 A：分頁和 × 在人物上面那一列，板子裡只有分類、清單、篩選。
  const cap = root.querySelector('.svc-cap'); cap.prepend(shell.nav); cap.append(shell.close); shell.fold.remove();
  const doll = make('div', 'wear-doll'); doll.tabIndex = 0; doll.setAttribute('role', 'img'); doll.setAttribute('aria-label', '角色，左右拖曳可以轉身');
  const tools = make('div', 'wear-tools'), own = make('div', 'wear-worn'), unsaved = key('wear-unsaved lg-rim', '還沒存到方案', () => (!trial ? plansDialog() : trial.id ? tryOn(0) : void putOn()));
  const hide = tool('hide', '隱藏', () => { const show = !model.view().show; void ask(model.display(show)); toast(show ? '時裝顯示了' : '時裝藏起來了，能力加成還在'); });
  const dice = tool('dice', '隨機', roll), total = make('div', 'wear-total lg-rim'), totalFill = make('i'), totalText = make('span'); total.append(totalFill, totalText);
  tools.append(dice, tool('plans', '搭配', () => plansDialog()), tool('undo', '還原', undo), hide);
  film.append(doll, tools, own, unsaved, total);
  const picture = paperdoll(doll);
  const chips = make('div', 'svc-chips wear-kinds'), area = make('div', 'wear-area'), list = make('div', 'wear-list'), sheet = make('div', 'wear-sheet'), empty = make('div', 'wear-empty');
  const line = make('div', 'wear-line'), track = make('span', 'wear-track'), fill = make('i'), percent = make('b', 'wear-percent'), count = make('span', 'wear-have'), have = make('b'), goal = make('small'), lineText = make('span', 'wear-found'), main = make('div', 'wear-main'), hints = make('div', 'wear-hints'); track.append(fill); count.append('已取得 ', have, goal); line.append(track, percent, count, lineText);
  for (const {id, label} of [{id: '', label: '全部'}, ...CATEGORIES]) {
    const b = key('', undefined, () => { if (query === null) category = id; else scope = id; list.scrollTop = 0; draw(); });
    b.dataset.kind = id; b.append(make('span', '', label), make('small'), make('span', 'wear-new', '新')); chips.append(b);
  }
  // 搜尋列：在板子最上面，鍵盤蓋不到結果。
  const find = make('div', 'wear-find'), input = make('input'), wipe = key('wear-wipe', '×', () => { input.value = ''; typed(''); input.focus(); });
  Object.assign(input, {type: 'text', enterKeyHint: 'search', autocomplete: 'off', maxLength: 30, placeholder: '名字、顏色、樣子，例如：紅色 翅膀'}); input.setAttribute('aria-label', '搜尋時裝'); wipe.setAttribute('aria-label', '清除');
  const field = make('div', 'wear-field'); field.append(input, wipe); find.append(field, key('wear-leave', '完成', () => search(false))); find.hidden = true;
  input.oninput = () => { if (!input.isComposing) typed(input.value); }; input.addEventListener('compositionend', () => typed(input.value));
  input.onkeydown = event => { if (event.key === 'Enter') input.blur(); else if (event.key === 'Escape') { event.stopPropagation(); search(false); } };
  list.append(sheet); main.append(line, list, empty, hints); area.append(chips, main); body.append(find, area);
  const about = make('div', 'wear-about'); about.hidden = true;
  const filter = make('div', 'wear-filter'), pick = key('wear-drop', '', () => pickMenu()), order1 = key('wear-drop', '', () => menu(order1, '排序', SORTS.map((one, at) => ({...one, at})), SORTS[sort].id, one => { sort = one.at; }));
  const lens = key('wear-lens', undefined, () => search(true)), stretch = tall => { root.classList.toggle('wear-tall', tall); grow.setAttribute('aria-label', tall ? '收起清單' : '展開清單'); }, grow = key('wear-grow', '', () => { const tall = !root.classList.contains('wear-tall'); stretch(tall); keep('tall', tall); draw(); });
  lens.innerHTML = '<svg viewBox="0 0 20 20" aria-hidden="true"><circle cx="8.5" cy="8.5" r="5.2"/><path d="M12.6 12.6L17 17"/></svg>'; lens.setAttribute('aria-label', '搜尋'); stretch(kept('tall', false) === true);
  filter.append(pick, order1, lens, grow); foot.append(about, filter);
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
    const view = model.view();
    if (!view.has(id)) return void tryOn(trial?.id === id ? 0 : id);
    seen?.add(id); // 看過了，不再標「新」
    if (trial && !trial.id) { // 隨機搭配還沒穿上：點清單就是改這一套，一樣先不送
      stopSpin(); const on = trial.worn.indexOf(id); trial = {id: 0, worn: wearCells(trial.worn, on >= 0 ? on + 1 : costumeSlots(id)[0], on >= 0 ? 0 : id, costumeSlots)};
      return draw();
    }
    stopTrial(); const at = view.worn.indexOf(id);
    return change(() => (at >= 0 ? model.wear(at + 1, 0) : model.wear(costumeSlots(id)[0], id)));
  }
  // ---- 試穿 ----
  function stopSpin() { spin?.timers.forEach(clearTimeout); spin = null; }
  function stopTrial() { stopSpin(); trial = null; }
  // 還沒取得的：先套在現在這一身上看樣子。0＝取下。
  function tryOn(id) { stopTrial(); if (id) trial = {id, worn: wearCells(model.view().worn, costumeSlots(id)[0], id, costumeSlots)}; draw(); }
  const refused = new Set(); // 伺服器說現在不能穿的（職業、地圖），這次開著就不再挑到
  const level = () => (typeof lastState !== 'undefined' && Number(lastState?.character?.baseLevel)) || Infinity;
  const canWear = id => !refused.has(id) && costumeLevel(id) <= level();
  function roll() {
    const view = model.view(), owned = view.items(), set = pickOutfit({owned, canWear, slotsOf: costumeSlots, look: id => looks?.(id) ?? null, recent: outfits, roll: Math.random});
    if (!set) return toast('多收集幾件再來試手氣');
    const from = spin?.worn ?? trial?.worn ?? view.worn, worn = view.worn.map((id, at) => (at < WARDROBE_WORN ? 0 : id));
    for (const id of set) for (const slot of costumeSlots(id)) worn[slot - 1] = id;
    outfits = [...outfits, set].slice(-OUTFITS_MAX); stopSpin(); trial = {id: 0, worn};
    if (calm()) return draw();
    // 一格一格停下，停一格人物就換一件。再按一次就從現在的樣子接著換下一套。
    const order = worn.slice(0, WARDROBE_WORN).filter((id, at, all) => id && all.indexOf(id) === at), loose = owned.filter(canWear);
    spin = {worn: from, fake: order.map(() => Array.from({length: 5}, () => loose[Math.floor(Math.random() * loose.length)])), timers: order.map((id, at) => setTimeout(() => {
      if (at === order.length - 1) spin = null; else spin.worn = wearCells(spin.worn, costumeSlots(id)[0], id, costumeSlots);
      picture.show(shownLook(model.view()), dir); pop();
    }, REEL_MS + REEL_STEP_MS * at))};
    return draw();
  }
  // 沒有「一次換一整身」的指令：一格一格照一般換裝送，最多四次，伺服器一次做一個。
  function putOn() {
    const {worn} = trial; stopTrial();
    return Promise.all(wearSteps(model.view().worn, worn).map(([slot, id]) => change(() => model.wear(slot, id)).then(result => { if (id && !result.ok && result.reason && !result.replaced) refused.add(id); return result; })));
  }
  function undo() {
    const view = model.view();
    if (trial) { stopTrial(); toast('回到原本的樣子'); return draw(); }
    if (!view.dirty) return toast(view.src ? '已經和方案一樣了' : '還沒有換過');
    if (!view.src) return toast('現在這套不是從方案來的，沒有可以還原的樣子');
    return void applyPlan(view.src, true);
  }
  async function applyPlan(plan, discard = false) {
    stopTrial();
    if (!discard && model.view().dirty) return unsavedDialog(plan);
    const result = await change(() => model.apply(plan, {discard}));
    if (ended) return;
    if (result.reason === 'WARDROBE_UNSAVED') return unsavedDialog(plan);
    if (result.ok && result.receipt?.skipped?.length) toast(`有 ${result.receipt.skipped.length} 件現在的職業或地圖不能穿，先空著`);
  }
  async function savePlan(plan) { if (trial && !trial.id) void putOn(); else stopTrial(); /* 存的是身上這套：先穿上再存，同一條線照順序送 */ const result = await ask(model.save(plan)); if (!ended && result.ok) toast(`已存到方案 ${plan}`); return result; }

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

  // 往上彈的小清單（篩選、排序）。點別的地方就關。
  let closeMenu = null;
  function menu(from, label, choices, now, choose) {
    if (closeMenu) return closeMenu();
    const box = make('div', 'wear-menu lg-rim'), end = new AbortController(); box.setAttribute('role', 'menu'); box.setAttribute('aria-label', label);
    closeMenu = () => { end.abort(); box.remove(); closeMenu = null; from.setAttribute('aria-expanded', 'false'); };
    for (const one of choices) {
      const b = key('', undefined, () => { closeMenu(); choose(one); list.scrollTop = 0; draw(); from.focus({preventScroll: true}); }); b.dataset.pick = one.id; b.setAttribute('role', 'menuitemradio'); b.setAttribute('aria-checked', String(one.id === now));
      b.append(make('span', '', one.label)); if (one.count !== undefined) b.append(make('small', '', one.count)); box.append(b);
    }
    // 只看玩家真的按下的那一次：外框會再轉一份給人物區（service-shell），那一份不算點了外面。
    root.addEventListener('pointerdown', event => { if (event.isTrusted && !box.contains(event.target) && !from.contains(event.target)) closeMenu?.(); }, {capture: true, signal: end.signal});
    box.addEventListener('keydown', event => { if (event.key === 'Escape') { event.stopPropagation(); closeMenu(); from.focus(); } });
    from.setAttribute('aria-expanded', 'true'); filter.append(box); box.querySelector('[aria-checked="true"]')?.focus({preventScroll: true});
    return undefined;
  }
  function pickMenu() {
    const view = model.view(), owned = new Set(view.items()), base = query ? found(view, owned).filter(id => !scope || categoryOf(id) === scope) : (tab === 'book' ? bookItems(owned) : [...owned]).filter(id => categoryOf(id) === category);
    menu(pick, '顯示哪些', picksOf(tab === 'book').map(one => ({...one, count: pickRows(base, one.id, {owned, stars: view.stars, recent}).length})), picks[tab], one => { picks[tab] = one.id; keep('pick', picks); });
  }

  // ---- 搜尋 ----
  const SHOWN = 40; // 鍵盤打開：看得到的高度少這麼多以上
  function search(on) {
    if (on === (query !== null)) return;
    closeMenu?.(); if (on) { if (trial?.id) stopTrial(); } else remember();
    query = on ? '' : null; scope = ''; hits = null; input.value = ''; find.hidden = !on; root.classList.toggle('wear-search', on); list.scrollTop = 0;
    if (on) {
      input.focus({preventScroll: true});
      void Promise.all([loadSearch(), names()?.ensureItemNames?.(tab === 'book' ? bookItems(new Set(model.view().items())) : model.view().items())]).then(([ready]) => { looks = ready ?? looks; hits = null; namesAt += 1; later(); }, () => {}); // 沒載到標籤就先用名字找
    } else input.blur();
    draw();
  }
  function typed(text) { query = text; hits = null; list.scrollTop = 0; draw(); }
  function remember() { const text = query?.trim(); if (!text) return; finds = pushFront(finds, [text], FINDS_MAX); keep('finds', finds); }
  function found(view, owned) {
    const now = `${query.trim()}|${tab}|${owned.size}|${namesAt}`;
    if (hits?.now !== now) hits = {now, ...searchCostumes({query, ids: tab === 'book' ? bookItems(owned) : [...owned], nameOf: id => baseName(fullName(id)), look: looks, owned})};
    return hits.ids;
  }
  function drawHints() {
    const mark = finds.join(); if (hints.dataset.mark === mark && hints.firstChild) return;
    hints.dataset.mark = mark;
    const use = text => () => { input.value = text; typed(text); }, group = (title, className, nodes) => { const box = make('section', className); box.append(make('h3', '', title), ...nodes); return box; };
    hints.replaceChildren(...(finds.length ? [group('最近找過', 'wear-words', finds.map(text => key('', text, use(text))))] : []),
      group('顏色', 'wear-dots', COLORS.map(({name, css}) => { const b = key('', undefined, use(`${name}色`)), dot = make('i'); dot.style.background = css; b.append(dot); b.setAttribute('aria-label', `${name}色`); return b; })),
      group('常找的', 'wear-words', WORDS.map(text => key('', text, use(text)))));
  }
  // 手機鍵盤蓋在畫面上，不會把頁面縮小：把板子的下緣移到鍵盤上面。
  const eye = globalThis.visualViewport;
  eye?.addEventListener('resize', () => { const gone = Math.max(0, innerHeight - eye.height - eye.offsetTop); root.style.setProperty('--wear-kb', `${gone}px`); root.classList.toggle('wear-typing', gone > SHOWN); later(); }, {signal});

  // ---- 收集進度 ----
  let sum = null, sumKey = '', shownHave = null, growing = 0;
  const progressOf = owned => wardrobeProgress({catalog: costumeIds(), owned, available: AVAILABLE});
  function drawProgress(owned) {
    const now = String(owned.size); if (now !== sumKey) { sumKey = now; sum = progressOf(owned); }
    // 上次關掉以後多拿到的：第一次看到時從上次的數字長上來。
    shownHave ??= progressOf(new Set([...owned].filter(id => seen.has(id))));
    const target = category, from = {all: shownHave.all.have, one: shownHave[target].have}, to = {all: sum.all.have, one: sum[target].have};
    const paint = part => {
      const all = Math.round(from.all + (to.all - from.all) * part), one = Math.round(from.one + (to.one - from.one) * part), row = sum[target];
      totalText.textContent = `全部收集 ${all} / ${sum.all.total}　${sum.all.label}`; totalFill.style.transform = `scaleX(${all / (sum.all.total || 1)})`;
      if (query !== null) return;
      percent.textContent = row.label; have.textContent = one; goal.textContent = ` / ${row.total}`; count.style.setProperty('--digits', String(row.total).length); fill.style.transform = `scaleX(${one / (row.total || 1)})`; line.classList.toggle('done', row.done);
    };
    for (const chip of chips.children) { const row = sum[chip.dataset.kind || 'all']; chip.children[1].textContent = row.done ? '✓ 100%' : row.label; chip.classList.toggle('done', row.done); }
    if (from.all === to.all && from.one === to.one) return growing || paint(1);
    cancelAnimationFrame(growing); shownHave = {...shownHave, all: sum.all, [target]: sum[target]};
    if (calm()) return paint(1);
    const start = performance.now(), step = at => { const part = Math.min(1, (at - start) / 700); paint(1 - (1 - part) ** 3); growing = part < 1 && !ended ? requestAnimationFrame(step) : 0; };
    paint(0); growing = requestAnimationFrame(step);
    return undefined;
  }

  // ---- 畫面 ----
  const look = () => (typeof lastState !== 'undefined' && Number(lastState?.character?.charId) === charId ? lastState.character.look : null);
  const pop = () => { doll.classList.remove('pop'); void doll.offsetWidth; doll.classList.add('pop'); };
  // 試穿時：試穿的那一身蓋上去，身上有、試穿沒有的格先當作沒有。
  function shownLook(view) {
    const on = spin?.worn ?? trial?.worn; if (!on) return wornLook(look(), {...view, bare});
    return wornLook(look(), {worn: on, bare: new Set([...bare, ...[1, 2, 3, 4].filter(slot => view.worn[slot - 1] && !on[slot - 1])])});
  }
  let fresh = new Set();
  const tiles = new Map(), spare = [];
  function tile() {
    const node = spare.pop() ?? make('div', 'wear-tile');
    if (!node.firstChild) node.append(key('wear-pick'), make('span', 'wear-tag'), key('wear-star'));
    return node;
  }
  function paintTile(node, id, view) {
    const [pick, tag, star] = node.children, on = (trial?.worn ?? view.worn).includes(id), trying = on && Boolean(trial) && !view.worn.includes(id), has = view.has(id), starred = view.stars.has(id), waits = view.waiting.has(id);
    if (node.dataset.item !== String(id)) {
      node.dataset.item = id; pick.replaceChildren(icon(id), make('b'));
      const name = pick.lastChild;
      if (names()?.bindItemName) names().bindItemName(name, {itemId: id}, plainName); else name.textContent = costumeName(id);
    }
    const blocked = on && !trial && costumeSlots(id).some(slot => view.blocked.includes(slot)), mark = `${on}${has}${starred}${blocked}${waits}${fresh.has(id)}${trying}`;
    if (node.dataset.mark === mark) return;
    node.dataset.mark = mark;
    node.classList.toggle('on', on); node.classList.toggle('off', !has && !on); press(pick, on);
    tag.textContent = blocked ? '現在不能穿' : trying ? '試穿中' : on ? '穿戴中' : !has ? '未取得' : waits ? '登錄中' : fresh.has(id) ? '新' : ''; tag.hidden = !tag.textContent; tag.classList.toggle('new', tag.textContent === '新');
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
  const NOTHING = {all: ['這裡還沒有時裝', '轉蛋抽到、或從背包登錄後，會出現在這裡。'], own: ['這裡還沒有時裝', '轉蛋抽到、或從背包登錄後，會出現在這裡。'], lack: ['這一類都收齊了', ''], recent: ['最近沒有穿過這一類', '穿過的會記在這支手機上，新的在前面。'], star: ['這裡沒有收藏', '把喜歡的點上星號，就會出現在這裡。']};
  function drawEmpty(view) {
    const wide = () => { scope = ''; picks[tab] = tab === 'book' ? 'all' : 'own'; keep('pick', picks); draw(); };
    const [title, text, again, go = reopen] = view.missed || (late && !view.open) ? ['時裝圖鑑的內容沒有到齊', '重新打開就會好，東西都還在。', '重新打開']
      : !view.open ? ['讀取中', ''] : order.length || query === '' ? [] : !query ? NOTHING[picks[tab]] : hits?.ids.length ? ['這個範圍裡沒有', `全部裡面有 ${hits.ids.length} 件。`, '看全部', wide] : ['找不到', '換個說法，或點顏色找找看。'];
    const mark = `${title ?? ''}${text ?? ''}`;
    empty.hidden = !title; list.hidden = Boolean(title) || query === '';
    if (empty.dataset.mark === mark) return;
    empty.dataset.mark = mark; empty.replaceChildren(...(title ? [make('b', '', title), ...(text ? [make('span', '', text)] : []), ...(again ? [key('svc-plain', again, go)] : [])] : []));
  }
  function draw() {
    if (ended) return;
    const view = model.view(), owned = new Set(view.items()), book = tab === 'book', searching = query !== null;
    if (view.open) { seen ??= readSeen(storage?.getItem(seenKey)) ?? new Set(owned); fresh = new Set([...owned].filter(id => !seen.has(id))); }
    shell.selectTab(tab);
    root.classList.toggle('wear-book', book); chips.firstChild.hidden = !searching; hints.hidden = query !== ''; line.hidden = !view.open || query === '' || (!book && !searching);
    for (const chip of chips.children) { press(chip, chip.dataset.kind === (searching ? scope : category)); chip.lastChild.hidden = ![...fresh].some(id => categoryOf(id) === chip.dataset.kind); }
    // 只在換分類、換篩選、圖鑑有變時重排：點一件不會讓格子跳位置。
    const nextKey = [tab, category, sort, picks[tab], owned.size, picks[tab] === 'star' ? view.stars.size : 0, SORTS[sort].id === 'name' || query ? namesAt : 0, query, scope].join();
    if (nextKey !== orderKey) {
      orderKey = nextKey;
      order = !view.open || query === '' ? [] : query ? pickRows(found(view, owned), picks[tab], {owned, stars: view.stars, recent}).filter(id => !scope || categoryOf(id) === scope)
        : listItems({owned, stars: view.stars, fresh, recent, worn: view.worn, category, book, pick: picks[tab], sort: SORTS[sort].id, nameOf: costumeName});
      if (!searching && SORTS[sort].id === 'name' && !named.has(`${tab}${category}`)) { // 名字是分批問的：到齊以後再排一次
        named.add(`${tab}${category}`); void Promise.resolve(names()?.ensureItemNames?.(order)).then(() => { namesAt += 1; later(); });
      }
    }
    drawEmpty(view); drawTiles();
    pick.textContent = PICK_NAME.get(picks[tab]); order1.textContent = SORTS[sort].label; order1.hidden = lens.hidden = grow.hidden = searching;
    if (query === '') drawHints();
    if (view.open && book) drawProgress(owned);
    if (query) { line.hidden = !order.length; lineText.textContent = hits.near ? `找不到「${query.trim()}」，這些最接近` : `找到 ${order.length} 件`; }
    line.classList.toggle('plain', searching);
    total.hidden = !book || !view.open || Boolean(trial);
    drawAbout();
    // 人物、穿著的、工具
    const mine = wornIds(trial ?? view), state = JSON.stringify([mine, trial ? [] : view.blocked, Boolean(spin)]);
    if (!trial && view.ready && !model.pending()) walked(mine);
    if (state !== worn) {
      const spun = worn && worn.replace('true]', 'false]') === state; // 剛停下的那一輪：格子已經是最後的樣子
      if (worn && !spin && !spun) pop();
      worn = state;
      if (!spun) own.replaceChildren(...mine.map((id, at) => {
        const b = key('wear-slot lg-rim', undefined, () => wear(id)); b.setAttribute('aria-label', `脫下${costumeName(id)}`);
        if (spin) { const reel = make('span', 'wear-reel'), strip = make('span'); strip.append(...spin.fake[at].map(icon), icon(id)); reel.append(strip); b.classList.add('spin'); b.style.setProperty('--stop', `${REEL_MS + REEL_STEP_MS * at}ms`); b.append(reel); } else b.append(icon(id));
        b.append(make('em', '', '×')); return b;
      }));
    }
    picture.show(shownLook(view), dir);
    press(hide, !view.show); hide.lastChild.textContent = view.show ? '隱藏' : '顯示';
    // 人物下方的提示：試穿中的先說，再來是進度（圖鑑頁）、還沒存到方案（更衣頁）。
    unsaved.hidden = !view.ready || !(trial || (!book && (view.dirty || view.checking))); unsaved.textContent = trial ? (trial.id ? '取下試穿' : '穿上這套') : view.checking ? '結果確認中' : '還沒存到方案'; unsaved.classList.toggle('go', Boolean(trial && !trial.id));
    dice.hidden = book; dice.classList.toggle('dim', view.items().filter(canWear).length < FEW);
    tools.inert = !view.ready;
  }
  let namesAt = 0; const named = new Set();
  // 最近穿過的：確定穿在身上才記（換方案、別的地方換的也算），清單等下次換分類或篩選才重排。
  let walkedAt = '';
  function walked(mine) { if (mine.join() === walkedAt) return; walkedAt = mine.join(); const next = pushFront(recent, mine.filter(id => !recent.slice(0, mine.length).includes(id)), RECENT_MAX); if (next.join() !== recent.join()) { recent = next; keep('recent', recent); } }
  // 試穿還沒取得的：說明從哪裡拿。
  function drawAbout() {
    const id = trial?.id ?? 0; about.hidden = !id; if (!id || about.dataset.item === String(id)) return;
    about.dataset.item = id; const text = make('span'), off = key('wear-off', '×', () => tryOn(0)); off.setAttribute('aria-label', '取下試穿'); text.append(make('b', '', costumeName(id)), make('small', '', `還沒取得　${sourceText(id)}`)); about.replaceChildren(icon(id), text, off);
  }

  // ---- 手勢 ----
  sheet.addEventListener('click', event => {
    const node = event.target.closest('.wear-tile'); if (!node) return;
    const id = Number(node.dataset.item);
    if (event.target.closest('.wear-star')) { const on = !model.view().stars.has(id); void ask(model.star(id, on)); } else if (event.target.closest('.wear-pick')) { if (query) remember(); void wear(id); }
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
      ended = true; if (query) remember(); closeMenu?.(); stopSpin(); cancelAnimationFrame(growing); life.abort(); stop(); resize.disconnect(); clearTimeout(toastTimer); clearTimeout(lateTimer); cancelAnimationFrame(frame);
      picture.dispose(); shell.dispose(); host.textContent = '';
    },
  };
}
