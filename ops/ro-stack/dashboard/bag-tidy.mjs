// 整理背包 (user, 12/24): the card at the top of the World Tree home, and the sell list. The list needs Native's prices, which exist only at the merchant, so the
// key opens the merchant exactly as his card does (travel, film, hunting stop), on 販賣. Nothing is sold before the player presses 賣出.
import {junkRows, sellLines} from './bag-junk.mjs';
import {createTradeQueue, stopWhenAway} from './trade-queue.mjs';
import {createTradeList} from './trade-list.mjs';
import {setItemLock, withLock} from './item-lock.mjs';
import {ReasonText} from './reason-text.generated.mjs';
import {itemIcon, displayItem, lateNames} from './krm-frozen-shared.mjs';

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
  icons.dataset.noDetail = ''; // a glance, not a list: no item window from the home
  let shown = '';
  return state => {
    const rows = junkRows(state?.inventory), used = state?.derived?.inventorySlots, max = state?.derived?.inventoryMaxSlots, known = Array.isArray(state?.inventory);
    bag.textContent = Number.isSafeInteger(used) ? `背包 ${used}${Number.isSafeInteger(max) ? `／${max}` : ''} 件` : known ? `背包 ${state.inventory.length} 件` : '賣掉雜物、存放道具';
    junk.textContent = !known ? '' : rows.length ? `${rows.length} 種雜物` : '沒有雜物';
    const first = rows.slice(0, 7), key = first.map(row => row.itemId).join();
    if (key !== shown) { shown = key; icons.replaceChildren(...first.map(row => itemIcon(row))); }
  };
}

// 販賣 in the merchant's frame (merchant-frozen-ui.mjs): the shared list over Native's sell rows, junk ticked. update() on every update of the controller; close() with the service.
export function createSellPart(controller, leave = () => window.ServiceEntryContext?.close()) {
  const shop = () => (controller.snapshot?.available && controller.snapshot.shops?.length === 1 ? controller.snapshot.shops[0] : null);
  const part = {onDone() {}, close() { queue.stop('已停止'); unwatch(); }, get running() { return queue.running; }};
  const queue = createTradeQueue({controller, changed: state => { list.progress(state); if (!state.running && state.done) part.onDone(); }, say: code => ReasonText.display(code, 'serviceEntry', ''),
    rowOf: line => shop()?.sell.find(row => row.inventoryIndex === line.inventoryIndex && row.itemId === line.itemId),
    most: () => controller.snapshot?.batchMax,
    submit: picks => (picks.length > 1 ? controller.submit(shop(), picks, 'SELL') : controller.submit(shop(), picks[0].row, 'SELL', picks[0].quantity))});
  const unwatch = stopWhenAway(queue);
  const list = createTradeList({verb: '賣出', first: '雜物', lock: setItemLock, start: lines => queue.start(lines), stop: () => queue.stop('你按了停止'), done: leave});
  part.element = list.element;
  const show = () => {
    if (queue.running || !shop()) return;
    const lines = sellLines((controller.snapshot.inventory ?? []).map(row => withLock(displayItem(row))), shop().sell);
    list.setLines(lines); askNames(lines);
  };
  const askNames = lateNames(show);
  part.update = () => { queue.step(); show(); };
  return part;
}
