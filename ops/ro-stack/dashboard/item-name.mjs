// G8L-211 U6: modules that can run before (or without) the browser resolver take item names from here.
// Legacy DBManager.js:2895-2900 names an item by its ID; the one display format when nothing knows the ID is "道具 #編號".
// ro-asset-resolver.js carries the same format string (classic script, cannot import this); tests/ops/item-names.test.ts pins both.
export const itemNameFallback = (itemId) => `道具 #${Number.isInteger(Number(itemId)) && itemId !== '' && itemId !== null && Number(itemId) > 0 ? Number(itemId) : '?'}`;
const hasLetters = (text) => /[\u3400-\u9fff\uac00-\ud7af]/u.test(String(text ?? ''));
export function itemNameOf(item, aliases) {
  const resolver = globalThis.window?.roAssetResolver;
  return typeof resolver?.resolveItemName === 'function' ? resolver.resolveItemName(item, aliases)
    : hasLetters(item?.name) ? String(item.name) : itemNameFallback(item?.itemId ?? item);
}
// A catalog row's zh name is only a name when it holds Chinese letters; English rows fall through to the ID path.
export const zhOrItemName = (zh, itemId) => hasLetters(zh) ? zh : itemNameOf({ itemId });
