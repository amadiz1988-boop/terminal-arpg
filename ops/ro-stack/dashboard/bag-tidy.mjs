/* eslint-disable no-undef -- lastState 是 app.js 的共用變數（畫面目前的狀態） */
// 整理背包 (user, 12/24): the card at the top of the World Tree home, and the sell list. Its two keys open the portable shop and storage over the home (user, 12/25):
// the character stays where it is and hunts on. The big 商人 and 倉庫 cards below still travel. Nothing is sold before the player presses 賣出.
import {mountCollectionEntries} from './equipment-collection-entry.mjs';
import {junkRows, sellLines} from './bag-junk.mjs';
import {createTradeQueue, stopWhenAway} from './trade-queue.mjs';
import {createTradeList} from './trade-list.mjs';
import {setItemLock, withLock} from './item-lock.mjs';
import {ReasonText} from './reason-text.generated.mjs';
import {itemIcon, displayItem, lateNames} from './krm-frozen-shared.mjs';

// What the two keys do; other functions will take their place, change it here. Each answers with the reason when it cannot.
const portable = (kind, mode) => () => {
  const on = typeof lastState === 'undefined' ? null : lastState?.derived?.portableService;
  if (on !== true || !globalThis.openPortableService) return on === false ? ReasonText.display('PORTABLE_SERVICE_OFF', 'serviceEntry', '') : '角色資料還在讀取，請稍後再按一次';
  globalThis.openPortableService(kind, mode); return '';
};
const KEYS = [portable('MERCHANT', 'sell'), portable('KAFRA')]; // 賣雜物, 存進倉庫

export function mountTidyCard(card) {
  const [bag, junk] = card?.querySelectorAll('small') ?? [], icons = card?.querySelector('.world-tree-tidy-icons'), keys = card?.querySelectorAll('button') ?? [];
  if (keys.length < 2) return () => {}; // a page from before this card
  // Keep both portable actions until the account-backed book and preview are available.
  if (mountCollectionEntries(card, globalThis.equipmentCollection)) {
    junk.textContent = '全帳號共享';
    icons.replaceChildren();
    return state => {
      const used = state?.derived?.inventorySlots, max = state?.derived?.inventoryMaxSlots;
      bag.textContent = Number.isSafeInteger(used) && Number.isSafeInteger(max) ? `背包 ${used}／${max} 件` : '';
    };
  }
  const why = Object.assign(document.createElement('small'), {className: 'world-tree-tidy-why', hidden: true}); why.setAttribute('role', 'status'); card.append(why);
  keys.forEach((key, i) => key.addEventListener('click', () => { why.textContent = KEYS[i](); why.hidden = !why.textContent; }));
  icons.dataset.noDetail = ''; // a glance, not a list: no item window from the home
  let shown = '';
  return state => {
    if (state?.derived?.portableService === true) why.hidden = true;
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
