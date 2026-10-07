// Isolated Web fixture. Never loaded by the Dashboard or live page.
export function auctionFixture() {
  const items = {
    1202: { id: 1202, zh: '短劍', kind: 'weapon', sub: 'dagger', slots: 4, stack: false, weight: 400 },
    4035: { id: 4035, zh: '海葵卡片', kind: 'card', sub: 'weapon', stack: true, weight: 10, effect: '測試效果：人類型物理傷害+20%' },
    6223: { id: 6223, zh: '鈣礦石', kind: 'ore', sub: 'advanced', stack: true, weight: 150 },
  };
  const identity = { itemId: 1202, uniqueId: '18446744073709551615', cards: [0,0,0,0], refine: 0, equip: 0, bound: 0 };
  const listing = { id: '1', version: '1', seller: '其他玩家', itemId: 1202, amount: 1, unitPrice: 100, totalPrice: 100,
    state: 'ACTIVE', refine: 7, itemJson: '{"refine":7,"cards":[4035,4035,0,0]}', createdAt: 1, expiresAt: 9999999999, own: 0 };
  const order = { id: '2', version: '1', buyer: '收購者', itemId: 1202, category: 'CLEAN_EQUIPMENT', unitPrice: 100,
    quantityTotal: 5, quantityFilled: 0, quantityReserved: 0, createdAt: 1, expiresAt: 9999999999, state: 'ACTIVE', own: 0 };
  return { accountId: 1, charId: 10, name: '測試玩家', consistent: true, revision: 4, inventoryGeneration: 2, zeny: 100000,
    map: 'g8l_hub', slots: 1, maxSlots: 100, weight: 400, maxWeight: 10000, guildLeader: false, items,
    inventory: [{ inventoryIndex: 0, inventoryGeneration: 2, itemId: 1202, amount: 1, itemIdentity: identity }],
    market: [listing], orders: [order], myListings: [{ ...listing, id: '3', own: 1, seller: '測試玩家' }], myOrders: [{ ...order, id: '4', own: 1, buyer: '測試玩家', depositRemaining: 515 }],
    mail: [{ id: '1', sender_kind: 'PLAYER', sender_name: '朋友', title: '<img src=x onerror=alert(1)>', body: '純文字 <script>不可執行</script>', read: 0, starred: 0, createdAt: 1, protected: 1 }],
    attachments: [{ id: '1', mailId: '1', version: '1', kind: 'ZENY', itemId: 0, amount: 0, zeny: 100, state: 'UNCLAIMED' }],
    mailSummary: [{ count: 1, unread: 1, unclaimed: 1 }], watches: [], watchListings: [], watchOrders: [],
    marketCards: [{ itemId: 1202, cardId: 4035, count: 1 }], capabilities: { textMail: false, hubEntry: false }, fetchedAt: 1 };
}
export const auctionUuid = '00000000-0000-4000-8000-000000000001';
export function fixtureCommand(body, raw, outcome = 'CONFIRMED') {
  const operation = { service_auction_buy:'AUCTION_BUY', service_auction_list:'AUCTION_LIST', service_auction_order_fill:'AUCTION_FILL', service_auction_order_create:'AUCTION_ORDER', service_mail_claim:'MAIL_CLAIM' }[body.action];
  const command = { commandId: body.commandId, action: body.action, charId: raw.charId, status: outcome, resultingRevision: raw.revision };
  command.receipt = operation ? { ...command, accountId: raw.accountId, operation, status: outcome, outcome,
    inventoryGenerationBefore: raw.inventoryGeneration, inventoryGenerationAfter: raw.inventoryGeneration,
    ops: [{ intentId: auctionUuid, kind: operation, params: {}, itemId: 0, outcome, reason: null,
      itemAmountBefore: 1, itemAmountAfter: 1, zenyBefore: raw.zeny, zenyAfter: raw.zeny, resultId: 1 }] } :
    { schema: 'g8l-auction-close-v1', commandId: body.commandId, action: body.action, charId: raw.charId, outcome, targetId: body.listingId || body.orderId };
  command.recordReadback = !operation;
  return command;
}
