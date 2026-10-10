// HTTP projection only. Native's full snapshot remains the transaction authority.
import { readFileSync } from 'node:fs';
import { createHash, createHmac, randomBytes } from 'node:crypto';

const mapping = JSON.parse(readFileSync(new URL('./dashboard/merchant-category-map.json', import.meta.url), 'utf8'));
export const MERCHANT_CATEGORIES = Object.freeze(mapping.categories.map(Object.freeze));
const sessionSalt = randomBytes(32);
export function merchantSessionScope(token) {
  if (!token) throw Object.assign(Error('login_required'), { status: 401 });
  return createHmac('sha256', sessionSalt).update(token).digest('hex');
}
const canonical = value => Array.isArray(value) ? value.map(canonical)
  : value && typeof value === 'object'
    ? Object.fromEntries(Object.keys(value).sort().map(key => [key, canonical(value[key])])) : value;
const reject = (message, status = 422) => { throw Object.assign(Error(message), { status }); };
export const merchantCategoryForItem = itemId => mapping.items[String(itemId)] ?? null;

export function projectMerchantCategory(snapshot, { accountId, sessionScope, params = new URLSearchParams(), resolveMetadata = null } = {}) {
  const category = params.get('category') ?? 'popular', view = params.get('view') ?? 'category';
  if (!['category', 'state'].includes(view) || !MERCHANT_CATEGORIES.some(c => c.id === category) ||
      (view === 'state' && params.has('category')) ||
      ['category', 'view', 'npcName', 'targetMap'].some(key => params.getAll(key).length > 1))
    reject('MERCHANT_CATEGORY_INVALID');
  const empty = { ...snapshot, shops: [], categories: [], category: view === 'state' ? null : category,
    catalogScope: null, contentVersion: null };
  if (!snapshot?.consistent || !snapshot.available) return empty;
  if (!Number.isSafeInteger(accountId) || accountId <= 0 || !sessionScope) reject('MERCHANT_SCOPE_UNAVAILABLE', 409);
  const shops = snapshot.shops ?? [], requestedNpc = params.get('npcName');
  const shop = requestedNpc ? shops.find(s => s.npcName === requestedNpc) : shops.length === 1 ? shops[0] : null;
  if (!shop || shop.targetMap !== snapshot.map || shop.shopType !== 'NORMAL_ZENY' ||
      (params.has('targetMap') && params.get('targetMap') !== shop.targetMap))
    reject('MERCHANT_SHOP_SCOPE_MISMATCH', 409);
  // Unknown rows fail closed instead of being hidden under an arbitrary category.
  if (shop.buy.some(row => !merchantCategoryForItem(row.itemId))) reject('MERCHANT_CATEGORY_MAPPING_MISSING', 409);
  const offers = [...shop.buy].sort((a, b) => a.itemId - b.itemId).map(row => ({
    ...row, category: merchantCategoryForItem(row.itemId),
  }));
  // Hash visible metadata bytes, never the asset index's mtime-based version.
  const metadata = resolveMetadata ? offers.map(row => {
    const resolved = resolveMetadata(row.itemId);
    return { itemId: row.itemId, name: resolved?.name ?? null,
      icon: resolved?.asset?.webPath ?? null,
      iconHash: resolved?.asset?.webSha256 ?? resolved?.asset?.outputSha256 ?? resolved?.outputSha256 ?? null };
  }) : [];
  const metadataById = new Map(metadata.map(row => [row.itemId, row]));
  const contentVersion = createHash('sha256').update(JSON.stringify(canonical({
    npcName: shop.npcName, targetMap: shop.targetMap, shopType: shop.shopType,
    displayName: shop.displayName ?? null, categories: MERCHANT_CATEGORIES, offers, metadata,
  }))).digest('hex');
  return { ...snapshot, contentVersion, category: view === 'state' ? null : category,
    catalogScope: { accountId, charId: snapshot.charId, sessionScope,
      npcName: shop.npcName, targetMap: shop.targetMap },
    categories: MERCHANT_CATEGORIES.map(c => ({ ...c, count: offers.filter(row => row.category === c.id).length })),
    shops: [{ ...shop, buy: view === 'state' ? [] : offers.filter(row => row.category === category).map(row => {
      const meta = metadataById.get(row.itemId);
      return meta ? { ...row, name: meta.name, icon: meta.icon } : row;
    }) }],
  };
}
