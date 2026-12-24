// The rows of the sell list (user, 12/24): everything the merchant buys, in the player's groups, and which of them the list ticks by itself. That is an allowlist
// (bag-junk-items.mjs): an item nobody listed, a new kind of card for example, is shown and stays unticked.
import {JUNK_ITEMS} from './bag-junk-items.mjs';

const zero = value => !Number(value);
export function isJunk(row) {
  const id = row?.itemIdentity ?? {};
  return row?.category === 'etc' && JUNK_ITEMS.has(Number(row.itemId)) && Number.isSafeInteger(row.amount) && row.amount > 0
    && !row.equipped && [row.equipMask, row.b, id.bound, id.expireTime, row.refine, id.refine, row.at].every(zero) && !(row.cardIds ?? []).some(Number);
}
export const junkRows = inventory => (Array.isArray(inventory) ? inventory.filter(row => isJunk(row) && zero(row.fv)) : []);

export const GROUPS = ['雜物', '消耗', '裝備', '卡片', '其他', '全部'];
export const groupOf = row => (JUNK_ITEMS.has(Number(row.itemId)) ? '雜物' : {consumable: '消耗', equipment: '裝備', card: '卡片'}[row.category] ?? '其他');
// Asked about once more before a sale: it cannot be bought back.
export const isValuable = row => !row.category || ['equipment', 'card'].includes(row.category) || !zero(row.refine) || (row.cardIds ?? []).some(Number);

// shop.sell of the merchant snapshot has the price; `locked` and `plain` (not bound, not rented) come with it (merchant-contract.mjs), a pushed row has the newer lock
// (fv). No word on the lock: `unsure`, the player ticks it.
export function sellLines(inventory, sell) {
  const rows = new Map((inventory ?? []).map(row => [row.inventoryIndex, row]));
  return (sell ?? []).flatMap(quote => {
    const item = rows.get(quote.inventoryIndex);
    if (item?.itemId !== quote.itemId || item.equipped || !zero(item.equipMask) || !(quote.unitPrice > 0)) return [];
    const locked = item.fv !== undefined ? !zero(item.fv) : quote.locked;
    return [{key: `${quote.inventoryIndex}:${quote.itemId}`, item, inventoryIndex: quote.inventoryIndex, itemId: quote.itemId, quantity: Math.min(item.amount, quote.amount), unitPrice: quote.unitPrice,
      group: groupOf(item), locked: locked === true, fixed: locked === true, unsure: locked === undefined, valuable: isValuable(item), ticked: isJunk(item) && locked === false && quote.plain !== false}];
  }).sort((a, b) => b.quantity * b.unitPrice - a.quantity * a.unitPrice);
}
export const totalOf = lines => lines.reduce((sum, line) => sum + line.quantity * (line.unitPrice ?? 0), 0);
