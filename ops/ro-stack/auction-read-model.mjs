import { resolveItemAsset, resolveItemIcon } from './ro-asset-resolver.mjs';

// Existing Web read-model page ceiling; not the Native inbox/attachment capacity.
export const MAX_AUCTION_READ_ROWS = 100;
export const MAX_AUCTION_WATCH_TARGETS = 10;
const integer = (v, min = 0) => Number.isSafeInteger(v) && v >= min;
const json = (fields) => `HEX(JSON_OBJECT(${Object.entries(fields).map(([key, expression]) => `'${key}',${expression}`).join(',')}))`;
const decimal = (column) => `CAST(${column} AS CHAR)`;
const listing = {
  id: decimal('l.listing_id'), seller: 'l.seller_name', itemId: 'l.nameid', amount: 'l.amount', refine: 'l.refine',
  uniqueId: decimal('l.unique_id'), itemJson: 'l.item_json', unitPrice: 'l.unit_price', totalPrice: 'l.total_price',
  state: 'l.state', version: decimal('l.version'), createdAt: 'l.created_at', expiresAt: 'l.expires_at',
  frozen: 'EXISTS(SELECT 1 FROM g8l_auction_item_hold h WHERE h.unique_id=l.unique_id)',
};
const order = {
  id: decimal('o.order_id'), buyer: 'o.buyer_name', itemId: 'o.nameid', category: 'o.category', unitPrice: 'o.unit_price',
  quantityTotal: 'o.quantity_total', quantityFilled: 'o.quantity_filled', quantityReserved: 'o.quantity_reserved',
  state: 'o.state', version: decimal('o.version'), createdAt: 'o.created_at', expiresAt: 'o.expires_at',
};

// Pure SELECT builder. account must be the authenticated sessionAccount value.
// This module does not connect to a database, create a pool or write any table.
// HEX JSON works with the Dashboard's existing tab/newline SQL transport.
export function auctionReadQuery(account, section, { limit = 50, offset = 0, itemId = null, itemIds = null, mailIds = null, watchIds = null, refineMin = 0, cardIds = [], noCard = false, freeSlot = false, slotCounts = {}, sortBy = 'new', now = Math.floor(Date.now() / 1000) } = {}) {
  if (!integer(account?.accountId, 1) || !integer(account?.characterId, 1) || !integer(limit, 1) || limit > MAX_AUCTION_READ_ROWS ||
      !integer(offset) || offset > 100000 || !integer(now, 1) || (itemId !== null && !integer(itemId, 1)))
    throw new Error('AUCTION_READ_INVALID');
  if ((itemIds !== null && (!Array.isArray(itemIds) || itemIds.length > 50000 || itemIds.some((id) => !integer(id, 1)))) ||
      !integer(refineMin) || refineMin > 20 || !Array.isArray(cardIds) || cardIds.length > 100 || cardIds.some((id) => !integer(id, 1))) throw new Error('AUCTION_FILTER_INVALID');
  if (mailIds !== null && (!Array.isArray(mailIds) || mailIds.length > MAX_AUCTION_READ_ROWS ||
      mailIds.some(id => typeof id !== 'string' || !/^\d{1,20}$/.test(id)))) throw new Error('MAIL_ID_INVALID');
  if (watchIds !== null && (!['myListings', 'myOrders'].includes(section) || !Array.isArray(watchIds) ||
      watchIds.length > MAX_AUCTION_WATCH_TARGETS || watchIds.some(id => typeof id !== 'string' || !/^\d{1,20}$/.test(id)))) throw new Error('WATCH_READ_INVALID');
  const aid = account.accountId, cid = account.characterId;
  const owner = `EXISTS(SELECT 1 FROM \`char\` c WHERE c.char_id=${cid} AND c.account_id=${aid})`;
  let fields, table, where, sort;
  if (section === 'market' || section === 'myListings') {
    fields = { ...listing, own: `l.seller_account_id=${aid}` };
    table = 'g8l_auction_listing l';
    where = section === 'market' ? `l.state='ACTIVE' AND l.expires_at>${now}` : `l.seller_char_id=${cid} AND l.seller_account_id=${aid}`;
    if (section === 'myListings' && watchIds !== null) where = watchIds.length ? `l.listing_id IN (${watchIds.join(',')})` : '1=0';
    if (itemId !== null) where += ` AND l.nameid=${itemId}`;
    if (itemIds !== null) where += itemIds.length ? ` AND l.nameid IN (${itemIds.join(',')})` : ' AND 1=0';
    if (refineMin) where += ` AND l.refine>=${refineMin}`;
    const card = (i) => `COALESCE(JSON_EXTRACT(l.item_json,'$.cards[${i}]'),0)`;
    const used = [0, 1, 2, 3].map((i) => `(${card(i)}<>0)`).join('+');
    if (noCard) where += ` AND (${used})=0`;
    if (cardIds.length) where += ` AND (${[0, 1, 2, 3].map((i) => `${card(i)} IN (${cardIds.join(',')})`).join(' OR ')})`;
    if (freeSlot) {
      const groups = [1, 2, 3, 4].map((slots) => Object.entries(slotCounts).filter(([id, n]) => integer(Number(id), 1) && n === slots).map(([id]) => Number(id)));
      where += ` AND (${groups.map((ids, i) => ids.length ? `(l.nameid IN (${ids.join(',')}) AND (${used})<${i + 1})` : '1=0').join(' OR ')})`;
    }
    sort = 'l.created_at DESC,l.listing_id DESC';
    sort = ({ low: 'l.unit_price,l.listing_id DESC', high: 'l.unit_price DESC,l.listing_id DESC', end: 'l.expires_at,l.listing_id DESC' })[sortBy] || sort;
  } else if (section === 'orders' || section === 'myOrders') {
    fields = { ...order, own: `o.buyer_account_id=${aid}` };
    table = 'g8l_auction_order o';
    where = section === 'orders' ? `o.state='ACTIVE' AND o.expires_at>${now}` : `o.buyer_char_id=${cid} AND o.buyer_account_id=${aid}`;
    if (section === 'myOrders' && watchIds !== null) where = watchIds.length ? `o.order_id IN (${watchIds.join(',')})` : '1=0';
    if (section === 'myOrders') fields.depositRemaining = 'o.deposit_remaining';
    if (itemId !== null) where += ` AND o.nameid=${itemId}`;
    if (itemIds !== null) where += itemIds.length ? ` AND o.nameid IN (${itemIds.join(',')})` : ' AND 1=0';
    sort = 'o.created_at DESC,o.order_id DESC';
    sort = ({ low: 'o.unit_price,o.order_id DESC', high: 'o.unit_price DESC,o.order_id DESC', end: 'o.expires_at,o.order_id DESC', qty: '(o.quantity_total-o.quantity_filled-o.quantity_reserved) DESC,o.order_id DESC' })[sortBy] || sort;
  } else if (section === 'mail') {
    fields = { id: decimal('m.mail_id'), sender_kind: 'm.sender_kind', sender_name: 'm.sender_name', title: 'm.title',
      body: 'm.body', read: 'm.is_read', starred: 'm.is_starred', createdAt: 'm.created_at',
      protected: "EXISTS(SELECT 1 FROM g8l_mail_attachment a WHERE a.mail_id=m.mail_id AND a.state<>'CLAIMED')" };
    table = 'g8l_mail m'; where = `m.dest_char_id=${cid}`; sort = 'm.mail_id DESC';
  } else if (section === 'attachments') {
    fields = { id: decimal('a.attachment_id'), mailId: decimal('a.mail_id'), kind: 'a.kind', itemId: 'a.nameid', amount: 'a.amount',
      uniqueId: decimal('a.unique_id'), itemJson: 'a.item_json', zeny: 'a.zeny', state: 'a.state', version: decimal('a.version'),
      frozen: 'EXISTS(SELECT 1 FROM g8l_auction_item_hold h WHERE h.unique_id=a.unique_id)' };
    table = 'g8l_mail_attachment a JOIN g8l_mail m ON m.mail_id=a.mail_id'; where = `m.dest_char_id=${cid}`; sort = 'a.attachment_id DESC';
    if (mailIds !== null) where += mailIds.length ? ` AND m.mail_id IN (${mailIds.join(',')})` : ' AND 1=0';
  } else if (section === 'mailSummary') {
    return `SELECT ${json({ count: 'COUNT(*)', unread: 'COALESCE(SUM(m.is_read=0),0)',
      warning: 'COUNT(*)>=90', full: 'COUNT(*)>=100',
      unclaimed: `COALESCE(SUM((SELECT COUNT(*) FROM g8l_mail_attachment a WHERE a.mail_id=m.mail_id AND a.state<>'CLAIMED')),0)` })} FROM g8l_mail m WHERE m.dest_char_id=${cid} AND ${owner};`;
  } else throw new Error('AUCTION_SECTION_INVALID');
  return `SELECT ${json(fields)} FROM ${table} WHERE ${where} AND ${owner} ORDER BY ${sort} LIMIT ${limit} OFFSET ${offset};`;
}

export function decodeAuctionRows(output) {
  if (!String(output ?? '').trim()) return [];
  return String(output).trim().split(/\r?\n/).map((line) => {
    if (!/^(?:[0-9a-f]{2})+$/i.test(line)) throw new Error('AUCTION_READ_ENCODING_INVALID');
    const value = JSON.parse(Buffer.from(line, 'hex').toString('utf8'));
    if (!value || typeof value !== 'object' || Array.isArray(value)) throw new Error('AUCTION_READ_ROW_INVALID');
    // MariaDB JSON_OBJECT can emit EXISTS() as "0"/"1"; a string "0" is truthy in the UI, so normalize to booleans.
    for (const key of ['frozen', 'protected']) if (key in value) value[key] = value[key] === true || value[key] === 1 || value[key] === '1';
    return value;
  });
}

// Use the central resolver for every card and equipment row; no page-local
// effects, translation guesses or summed/rewritten card descriptions.
export function auctionItemPresentation(itemId, { cards = [], refine = 0 } = {}, resolver = resolveItemAsset) {
  if (!integer(itemId, 1) || !integer(refine) || !Array.isArray(cards) || cards.length > 4 || cards.some((id) => !integer(id)))
    throw new Error('AUCTION_ITEM_PRESENTATION_INVALID');
  const item = resolver(itemId);
  const name = item.translationStatus === 'verified-zh-hant' && item.name ? item.name : `道具 #${itemId}`;
  const descriptions = cards.filter(Boolean).map((id) => {
    const card = resolver(id);
    return { itemId: id, name: card.translationStatus === 'verified-zh-hant' && card.name ? card.name : `卡片 #${id}`,
      effect: card.type === 'Card' && card.description ? card.description : '效果資料缺漏', source: card.source ?? null };
  });
  return { itemId, name, refine, slots: integer(item.slots) ? item.slots : null, cards: descriptions,
    effect: item.type === 'Card' ? (item.description || '效果資料缺漏') : null,
    icon: resolveItemIcon(itemId), description: item.description || '【資料不足，無法確認】',
    assetStatus: item.assetStatus, translationStatus: item.translationStatus };
}
