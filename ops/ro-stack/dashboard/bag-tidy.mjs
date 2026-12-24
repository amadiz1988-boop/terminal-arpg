// 整理背包 (user, 12/24): the card at the top of the World Tree home, and the sell list it opens. The list needs Native's prices, which exist only at the merchant, so the
// key opens the merchant exactly as his card does (travel, film, hunting stop) and the list opens there by itself. Nothing is sold before the player presses 賣出.
import {junkRows, sellLines} from './bag-junk.mjs';
import {createTradeQueue, stopWhenAway} from './trade-queue.mjs';
import {createTradeList} from './trade-list.mjs';
import {setItemLock, withLock} from './item-lock.mjs';
import {ReasonText} from './reason-text.generated.mjs';
import {create, itemIcon, displayItem} from './krm-frozen-shared.mjs';

// What the player asked for on the home, kept until the service it opened is ready. Opening any service another way forgets it.
let wish = null;
export function takeWish(kind) { if (wish !== kind) return false; wish = null; return true; }
function ask(kind) {
  const card = document.querySelector(`.world-tree-portal [data-tab="${kind.toLowerCase()}"]`);
  if (!card || card.disabled) return;
  card.click(); wish = kind;
}

export function mountTidyCard(card) {
  const [bag, junk] = card?.querySelectorAll('small') ?? [], icons = card?.querySelector('.world-tree-tidy-icons'), [sell, store] = card?.querySelectorAll('button') ?? [];
  if (!store) return () => {}; // a page from before this card
  document.addEventListener('click', event => { if (event.target.closest?.('[data-tab]')) wish = null; }, true);
  sell.addEventListener('click', () => ask('MERCHANT')); store.addEventListener('click', () => ask('KAFRA'));
  let shown = '';
  return state => {
    const rows = junkRows(state?.inventory), used = state?.derived?.inventorySlots, max = state?.derived?.inventoryMaxSlots, known = Array.isArray(state?.inventory);
    bag.textContent = Number.isSafeInteger(used) ? `背包 ${used}${Number.isSafeInteger(max) ? `／${max}` : ''} 件` : known ? `背包 ${state.inventory.length} 件` : '賣掉雜物、存放道具';
    junk.textContent = !known ? '' : rows.length ? `${rows.length} 種雜物` : '沒有雜物';
    const first = rows.slice(0, 7), key = first.map(row => row.itemId).join();
    if (key !== shown) { shown = key; icons.replaceChildren(...first.map(row => itemIcon(row))); }
  };
}

// The sell list over the merchant window, between the character row and the bottom menu. update() on every update of the controller; close() when the service closes.
export function openSellList(controller) {
  const shop = () => (controller.snapshot?.available && controller.snapshot.shops?.length === 1 ? controller.snapshot.shops[0] : null);
  const layer = create('div', 'bag-tidy-layer'), sheet = create('section', 'bag-tidy-sheet lg-panel lg-rim lg-over'), head = create('header'), back = create('button', 'lg-rim', '返回');
  const queue = createTradeQueue({controller, changed: state => list.progress(state), say: code => ReasonText.display(code, 'serviceEntry', ''),
    rowOf: line => shop()?.sell.find(row => row.inventoryIndex === line.inventoryIndex && row.itemId === line.itemId),
    most: () => controller.snapshot?.batchMax,
    submit: picks => (picks.length > 1 ? controller.submit(shop(), picks, 'SELL') : controller.submit(shop(), picks[0].row, 'SELL', picks[0].quantity))});
  const unwatch = stopWhenAway(queue), close = () => { queue.stop('已停止'); unwatch(); layer.remove(); document.body.classList.remove('bag-tidy-open'); };
  // Any service closes to the World Tree services (user, 12/24): the 世界樹 tab, as its own key does it. Leaving closes this list too.
  const home = () => { close(); document.querySelector('#game .tabs > button[data-tab="quests"]')?.click(); };
  const list = createTradeList({verb: '賣出', first: '雜物', lock: setItemLock, start: lines => queue.start(lines), stop: () => queue.stop('你按了停止'), done: home});
  const update = () => { queue.step(); if (!queue.running && shop()) list.setLines(sellLines((controller.snapshot.inventory ?? []).map(row => withLock(displayItem(row))), shop().sell)); };
  back.type = 'button'; back.addEventListener('click', home);
  sheet.setAttribute('role', 'dialog'); sheet.setAttribute('aria-label', '賣東西');
  layer.addEventListener('keydown', event => { if (event.key === 'Escape' && !queue.running) home(); });
  head.append(create('h3', '', '賣東西'), back); sheet.append(head, list.element); layer.append(sheet); document.body.append(layer); document.body.classList.add('bag-tidy-open');
  update(); back.focus({preventScroll: true});
  return {update, close};
}
