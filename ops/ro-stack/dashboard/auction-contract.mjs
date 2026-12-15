import { itemNameFallback } from './item-name.mjs';
// Presentation/transport contract only. Native owns admission, money and items.
const integer = (v, min = 0) => Number.isSafeInteger(v) && v >= min;
const object = (v) => v !== null && typeof v === 'object' && !Array.isArray(v);
const uuid = (v) => typeof v === 'string' && /^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/.test(v);
export const AUCTION_ACTIONS = Object.freeze({
  service_auction_list: ['itemId', 'quantity', 'inventoryIndex', 'inventoryGeneration', 'itemIdentity', 'unitPrice', 'expectedFee'],
  service_auction_buy: ['listingId', 'listingVersion', 'expectedTotal'],
  service_auction_order_create: ['itemId', 'quantity', 'unitPrice', 'expectedDebit'],
  service_auction_order_fill: ['orderId', 'expectedUnitPrice', 'itemId', 'quantity', 'inventoryIndex', 'inventoryGeneration', 'itemIdentity'],
  service_mail_claim: ['attachments'],
  auction_cancel: ['listingId', 'listingVersion'],
  auction_order_cancel: ['orderId'],
});
const kinds = Object.freeze({ service_auction_list: 'AUCTION_LIST', service_auction_buy: 'AUCTION_BUY',
  service_auction_order_create: 'AUCTION_ORDER', service_auction_order_fill: 'AUCTION_FILL', service_mail_claim: 'MAIL_CLAIM' });

// account is supplied by sessionAccount, never by the request body. Caller must
// use the existing authenticated ownership queue and its revision/rollout gates.
export function auctionCommandRequest(account, body) {
  const fields = Object.hasOwn(AUCTION_ACTIONS, body?.action ?? '') ? AUCTION_ACTIONS[body.action] : null;
  if (!integer(account?.accountId, 1) || !integer(account?.characterId, 1) || !fields ||
      !uuid(body.commandId) || !integer(body.expectedRevision) ||
      Object.keys(body).some((key) => !['action', 'commandId', 'expectedRevision', ...fields].includes(key)))
    throw new Error('AUCTION_REQUEST_INVALID');
  for (const field of fields) {
    const value = body[field];
    if (field === 'itemIdentity') {
      // Native storage_item_identity carries uint64 uniqueId as a decimal string.
      if (!object(value) || value.itemId !== body.itemId || typeof value.uniqueId !== 'string' ||
          !/^(0|[1-9][0-9]{0,19})$/.test(value.uniqueId) || BigInt(value.uniqueId) > 18446744073709551615n)
        throw new Error('AUCTION_IDENTITY_INVALID');
    } else if (field === 'attachments') {
      if (!Array.isArray(value) || value.length < 1 || value.length > 20 || value.some((a) =>
        !object(a) || Object.keys(a).length !== 3 || !integer(a.attachmentId, 1) || !integer(a.version, 1) || !uuid(a.claimId)) ||
        new Set(value.map((a) => a.attachmentId)).size !== value.length ||
        new Set(value.map((a) => a.claimId)).size !== value.length)
        throw new Error('MAIL_CLAIM_SELECTION_INVALID');
    } else if (!integer(value, field === 'inventoryIndex' ? 0 : 1)) throw new Error('AUCTION_FIELD_INVALID');
  }
  return { action: body.action, commandId: body.commandId, expectedRevision: body.expectedRevision,
    payload: { accountId: account.accountId, charId: account.characterId,
      ...structuredClone(Object.fromEntries(fields.map((field) => [field, body[field]]))) } };
}

// Keep partial/uncertain receipts: a multi-attachment command can have confirmed
// earlier ops even when a later op fails. No automatic resubmission is implied.
export function parseAuctionReceipt(value, expected) {
  if (!object(value) || !object(expected) || !uuid(value.commandId) ||
      value.commandId !== expected.commandId || value.action !== expected.action ||
      value.charId !== expected.charId || !integer(value.charId, 1)) return null;
  if (value.schema === 'g8l-auction-close-v1') {
    return ['auction_cancel', 'auction_order_cancel'].includes(value.action) &&
      value.outcome === 'CONFIRMED' && integer(value.targetId, 1) ? value : null;
  }
  if (!Object.hasOwn(kinds, value.action) || kinds[value.action] !== value.operation ||
      !integer(expected.accountId, 1) || value.accountId !== expected.accountId ||
      !['CONFIRMED', 'REJECTED', 'UNCERTAIN'].includes(value.outcome) || value.status !== value.outcome ||
      !integer(value.resultingRevision, 1) || !integer(value.inventoryGenerationBefore) ||
      !integer(value.inventoryGenerationAfter) || !Array.isArray(value.ops) || value.ops.length > 20) return null;
  if (value.ops.some((op) => !object(op) || !uuid(op.intentId) || op.kind !== value.operation ||
      ![null, 'CONFIRMED', 'REJECTED', 'UNCERTAIN', 'VOIDED'].includes(op.outcome) || !object(op.params) ||
      !integer(op.itemId) || !['itemAmountBefore', 'itemAmountAfter', 'zenyBefore', 'zenyAfter', 'resultId']
        .every((key) => op[key] === null || integer(op[key])))) return null;
  if (new Set(value.ops.map((op) => op.intentId)).size !== value.ops.length) return null;
  if (value.outcome === 'CONFIRMED' && (!value.ops.length || value.ops.some((op) => op.outcome !== 'CONFIRMED' ||
      ['itemAmountBefore', 'itemAmountAfter', 'zenyBefore', 'zenyAfter'].some((key) => op[key] === null)))) return null;
  return value;
}

export function auctionCompletion(command, receipt, snapshot) {
  if (!receipt || command?.commandId !== receipt.commandId || command.action !== receipt.action ||
      command.charId !== receipt.charId) return 'PENDING';
  if (receipt.outcome === 'UNCERTAIN') return 'UNCERTAIN';
  if (receipt.outcome === 'REJECTED') return 'REJECTED';
  // A cancellation receipt without its values (Native store_auction.cpp:29–33 cache full / a pre-values row): no record readback;
  // a snapshot the player read that shows the closed record settles it (J-D3 S4 R2), else it stays in checking.
  if (receipt.schema === 'g8l-auction-close-v1') {
    const rows = receipt.action === 'auction_cancel' ? snapshot?.myListings : snapshot?.myOrders;
    return Array.isArray(rows) && rows.some((row) => String(row.id) === String(receipt.targetId) && row.state === 'CANCELLED') ? 'CONFIRMED' : 'AWAITING_RECORD_READBACK';
  }
  if (command.status !== 'CONFIRMED' || command.resultingRevision !== receipt.resultingRevision ||
      snapshot?.consistent !== true || snapshot.charId !== receipt.charId || snapshot.accountId !== receipt.accountId ||
      !integer(snapshot.revision, receipt.resultingRevision) ||
      !integer(snapshot.inventoryGeneration, receipt.inventoryGenerationAfter) || !integer(snapshot.zeny) ||
      (snapshot.revision === receipt.resultingRevision && snapshot.zeny !== receipt.ops.at(-1)?.zenyAfter)) return 'AWAITING_READBACK';
  return 'CONFIRMED';
}

// G8L-211 J-D3 S4 (D04-SPEC §3–§4): the terminal's own after-values. Domain rows carry id/version/state (BIGINT as decimal
// strings); the character side is only `gen` (bag generation) and `zeny` (the last op's after), never a copy of the bag.
const decimalId = (v) => typeof v === 'string' && /^[1-9][0-9]{0,19}$/.test(v) && BigInt(v) <= 18446744073709551615n;
const VALUE_ROWS = Object.freeze({ listings: true, orders: true, attachments: true, mails: false }); // true: versioned
const VALUE_ROW_OF = Object.freeze({ service_auction_list: 'listings', service_auction_buy: 'listings', auction_cancel: 'listings',
  service_auction_order_create: 'orders', service_auction_order_fill: 'orders', auction_order_cancel: 'orders', service_mail_claim: 'attachments' });
export function parseAuctionValues(values, action) {
  if (!object(values) || !Object.hasOwn(VALUE_ROW_OF, action ?? '') ||
      Object.keys(values).some((key) => !['listings', 'orders', 'mails', 'attachments', 'mailsPruned', 'zeny', 'gen'].includes(key))) return null;
  for (const [key, versioned] of Object.entries(VALUE_ROWS)) {
    const rows = values[key];
    if (rows !== undefined && (!Array.isArray(rows) || rows.length > 20 || rows.some((row) => !object(row) || !decimalId(row.id) ||
        (versioned && (!decimalId(row.version) || typeof row.state !== 'string')) ||
        (row.mailId !== undefined && !decimalId(row.mailId))))) return null;
  }
  const pruned = values.mailsPruned;
  if (pruned !== undefined && (!object(pruned) || !Array.isArray(pruned.ids) || pruned.ids.length > 16 ||
      pruned.ids.some((id) => !decimalId(id)) || typeof pruned.more !== 'boolean')) return null;
  if ((values.zeny !== undefined && !integer(values.zeny)) || (values.gen !== undefined && !integer(values.gen))) return null;
  return values;
}
const PAGE_ROWS = 100; // = auction-read-model.mjs MAX_AUCTION_READ_ROWS: one read page per list
// A listing leaving the market leaves the card filter's counts (the read's COUNT(DISTINCT listing_id) per item+card).
function leaveCardCounts(raw, listing) {
  if (!Array.isArray(raw.marketCards)) return;
  let cards = [];
  try { cards = JSON.parse(listing.itemJson ?? '{}').cards ?? []; } catch {}
  for (const card of new Set((Array.isArray(cards) ? cards : []).map(Number).filter((c) => c > 0))) {
    raw.marketCards = raw.marketCards.flatMap((r) => Number(r.itemId) === Number(listing.itemId) && Number(r.cardId) === card
      ? (r.count > 1 ? [{ ...r, count: r.count - 1 }] : []) : [r]);
  }
}
// Apply each row by its own key/version (a stale or repeated row never overwrites a newer one). Returns true when something changed.
export function applyAuctionValues(raw, values) {
  if (!object(raw) || !object(values)) return false;
  let changed = false;
  const newer = (row, next) => !row.version || BigInt(next.version) > BigInt(row.version);
  const merge = (field, next, keep = () => true) => {
    if (!Array.isArray(raw[field])) return false;
    let seen = false;
    raw[field] = raw[field].flatMap((row) => {
      if (String(row.id) !== next.id) return [row];
      seen = true;
      if (!newer(row, next)) return [row];
      changed = true;
      const merged = { ...row, ...next };
      return keep(merged) ? [merged] : [];
    });
    return seen;
  };
  const active = (row) => row.state === 'ACTIVE';
  for (const row of values.listings ?? []) {
    const prior = ['market', 'myListings', 'watchListings'].map((field) => raw[field]?.find?.((r) => String(r.id) === row.id)).find(Boolean);
    if (prior && active(prior) && !active(row) && newer(prior, row)) leaveCardCounts(raw, prior);
    merge('market', row, active); merge('watchListings', row);
    if (!merge('myListings', row) && row.itemId !== undefined && Array.isArray(raw.myListings)) {
      raw.myListings = [{ ...row, own: true }, ...raw.myListings].slice(0, PAGE_ROWS); changed = true;
    }
  }
  for (const row of values.orders ?? []) {
    merge('orders', row, active); merge('watchOrders', row);
    if (!merge('myOrders', row) && row.itemId !== undefined && Array.isArray(raw.myOrders)) {
      raw.myOrders = [{ ...row, own: true }, ...raw.myOrders].slice(0, PAGE_ROWS); changed = true;
    }
  }
  const summary = { ...(raw.mailSummary?.[0] ?? {}) };
  const bump = (key, by) => { if (Number.isSafeInteger(summary[key])) summary[key] = Math.max(0, summary[key] + by); };
  for (const mail of values.mails ?? []) if (Array.isArray(raw.mail) && !raw.mail.some((m) => String(m.id) === mail.id)) {
    raw.mail = [mail, ...raw.mail]; bump('count', 1); if (!mail.read) bump('unread', 1); changed = true;
    if (raw.mail.length > PAGE_ROWS) { // the read page holds the newest PAGE_ROWS mails and only their attachments
      const gone = new Set(raw.mail.slice(PAGE_ROWS).map((m) => String(m.id)));
      raw.mail = raw.mail.slice(0, PAGE_ROWS);
      if (Array.isArray(raw.attachments)) raw.attachments = raw.attachments.filter((a) => !gone.has(String(a.mailId)));
    }
  }
  for (const att of values.attachments ?? []) {
    if (!Array.isArray(raw.attachments)) continue;
    const before = raw.attachments.find((a) => String(a.id) === att.id);
    if (merge('attachments', att)) {
      if (before.state === 'UNCLAIMED' && att.state !== 'UNCLAIMED' && newer(before, att)) bump('unclaimed', -1);
    } else if (att.mailId !== undefined) {
      raw.attachments = [...raw.attachments, att]; if (att.state === 'UNCLAIMED') bump('unclaimed', 1); changed = true;
    }
  }
  const pruned = new Set(values.mailsPruned?.ids ?? []);
  if (pruned.size && Array.isArray(raw.mail)) {
    const kept = raw.mail.filter((m) => !pruned.has(String(m.id)));
    if (kept.length !== raw.mail.length) changed = true;
    raw.mail = kept;
    if (Array.isArray(raw.attachments)) raw.attachments = raw.attachments.filter((a) => !pruned.has(String(a.mailId)));
    bump('count', -pruned.size);
  }
  if (Array.isArray(raw.mail) && Array.isArray(raw.attachments)) // protected = an unclaimed attachment (the read model's EXISTS)
    raw.mail = raw.mail.map((m) => { const own = raw.attachments.filter((a) => String(a.mailId) === String(m.id));
      return own.length ? { ...m, protected: own.some((a) => a.state !== 'CLAIMED') } : m; });
  if (raw.mailSummary?.[0]) raw.mailSummary = [summary];
  return changed;
}
// The character side of a CONFIRMED terminal is on screen only once the live push holds it: the bag generation reached `gen`
// and the revision passed the result (or equals it with the same zeny). Cancels move no wallet/bag (refund and goods are mail).
export function auctionValuesComplete(command, values, live) {
  if (['auction_cancel', 'auction_order_cancel'].includes(command?.action)) return true;
  const revision = command?.resultingRevision;
  return integer(values?.gen) && integer(values.zeny) && integer(revision, 1) && object(live) &&
    integer(live.gen) && live.gen >= values.gen && integer(live.revision) && integer(live.zeny) &&
    (live.revision > revision || (live.revision === revision && live.zeny === values.zeny));
}

// Return plain text only. Render with textContent, including player/admin text.
export function auctionMailText(mail, itemName = itemNameFallback) {
  if (mail?.sender_kind !== 'SYSTEM') return { title: String(mail?.title ?? ''), body: String(mail?.body ?? '') };
  let p;
  try { p = typeof mail.body === 'string' ? JSON.parse(mail.body) : mail.body; } catch { p = null; }
  const missing = { title: '交易通知', body: '【資料不足，無法確認】', available: false };
  if (!object(p)) return missing;
  const num = (key) => { if (!integer(p[key])) throw new Error('MAIL_PARAMETER_INVALID'); return p[key].toLocaleString('zh-TW'); };
  const item = () => { if (!integer(p.nameid, 1)) throw new Error('MAIL_ITEM_INVALID'); return `${itemName(p.nameid)} × ${num('amount')}`; };
  const fee = () => p.listingFee === undefined ? '' : `\n刊登費 ${num('listingFee')} Zeny，刊登費不退還。`;
  try {
    switch (mail.title) {
      case '@auction.bought': return { title: '購買成功', body: `${item()}\n支付 ${num('total')} Zeny。物品請領取附件。` };
      case '@auction.sold': return { title: '寄售成交', body: `${item()}\n成交額 ${num('total')} Zeny\n成交稅 ${num('tax')} Zeny\n實收 ${num('net')} Zeny。` };
      case '@auction.order_filled': return { title: '收購成交', body: `${item()}\n貨款 ${num('payment')} Zeny\n成交稅 ${num('tax')} Zeny，由收購者支付。` };
      case '@auction.order_sold': return { title: '出售成功', body: `${item()}\n實收 ${num('payment')} Zeny\n成交稅 ${num('tax')} Zeny，由收購者支付。` };
      case '@auction.order_refund': return { title: '收購押金退回', body: `退回 ${num('zeny')} Zeny。${fee()}` };
      case '@auction.order_expired': return { title: '收購已到期', body: `剩餘押金 ${num('zeny')} Zeny 已退回。${fee()}` };
      case '@auction.listing_returned': return { title: '寄售已下架', body: `${item()}\n原物品已退回附件。${fee()}` };
      case '@auction.listing_expired': return { title: '寄售已到期', body: `${item()}\n原物品已退回附件。${fee()}` };
      default: return missing;
    }
  } catch { return missing; }
}
