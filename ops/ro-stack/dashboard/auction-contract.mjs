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
  // Cancellation receipts lack inventory revisions: read the original record
  // and ledger via its authenticated owner route before showing a refund.
  if (receipt.schema === 'g8l-auction-close-v1') return 'AWAITING_RECORD_READBACK';
  if (command.status !== 'CONFIRMED' || command.resultingRevision !== receipt.resultingRevision ||
      snapshot?.consistent !== true || snapshot.charId !== receipt.charId || snapshot.accountId !== receipt.accountId ||
      !integer(snapshot.revision, receipt.resultingRevision) ||
      !integer(snapshot.inventoryGeneration, receipt.inventoryGenerationAfter) || !integer(snapshot.zeny) ||
      (snapshot.revision === receipt.resultingRevision && snapshot.zeny !== receipt.ops.at(-1)?.zenyAfter)) return 'AWAITING_READBACK';
  return 'CONFIRMED';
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
