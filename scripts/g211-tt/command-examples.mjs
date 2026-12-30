// G8L-211 TT-W: examples for every row of ops/ro-stack/command-table.mjs - at least 1 valid body and 2 invalid ones (missing
// commandId, wrong type). They are INPUTS, not a second description of the format: the format is decided by the real validation
// functions (A1 asks the real admission wrapper for the verdict). Test-only: never imported by production code.
// `push` (wired rows): what Native sends back and which cells it dirties; added by the pack that wires the row.
const uuid = n => `10000000-0000-4000-8000-${String(n).padStart(12, '0')}`;
let serial = 0;
// pass `code: null` for a route that does not go through the commandId admission wrapper (its invalid answer is its own).
const example = (body, { code = 'invalid_command_id' } = {}) => {
  const commandId = uuid(++serial);
  return Object.freeze({
    valid: Object.freeze([Object.freeze({ commandId, ...body })]),
    invalid: Object.freeze([
      Object.freeze({ body: Object.freeze({ ...body }), ...(code && { code }) }), // no commandId
      Object.freeze({ body: Object.freeze({ commandId: 12345, ...body }), ...(code && { code }) }), // wrong type
    ]),
  });
};
const SERVICE = { npcName: 'Tool Dealer', targetMap: 'g8l_hub' };
const AUCTION = { listingId: 4, listingVersion: 2, expectedTotal: 20 };
const webExample = (body, receipt) => Object.freeze({...example(body), push: Object.freeze({confirmed: Object.freeze({receipt: Object.freeze(receipt)})})});
export const COMMAND_EXAMPLES = Object.freeze({
  'mail.read': webExample({id: 9, action: 'read', value: true}, {mailId: 9, isRead: true, unread: 2}),
  'mail.star': webExample({id: 9, action: 'star', value: true}, {mailId: 9, isStarred: true, unread: 2}),
  'mail.delete': webExample({id: 9, action: 'delete'}, {mailId: 9, deleted: true, unread: 2, count: 2}),
  'watch.add': webExample({kind: 'market', id: 4, enabled: true}, {kind: 'market', id: 4, enabled: true, count: 1}),
  'watch.remove': webExample({kind: 'market', id: 4, enabled: false}, {kind: 'market', id: 4, enabled: false, count: 0}),
  'command.abandon': Object.freeze({...example({action: 'abandon'}), push: Object.freeze({confirmed: Object.freeze({})})}),
  'item.use': example({ action: 'use', inventoryIndex: 2, itemId: 501, inventoryGeneration: 9 }),
  'item.equip': example({ action: 'equip', inventoryIndex: 3, itemId: 1201, inventoryGeneration: 9 }),
  'item.unequip': example({ action: 'unequip', inventoryIndex: 3, itemId: 1201, inventoryGeneration: 9 }),
  'item.lock': example({ action: 'lock', inventoryIndex: 3, itemId: 1201, locked: true }),
  'item.card': example({ action: 'card', inventoryIndex: 3, cardInventoryIndex: 4, itemId: 1201, inventoryGeneration: 9 }),
  'social.chat': example({ action: 'chat', channel: 'local', text: 'hello' }),
  'social.emotion': example({ action: 'emotion', emotionId: 1 }),
  'social.chatroom': example({ action: 'chatroom', op: 'create', title: 'hello', limit: 20, public: true }),
  'stat.allocate': example({ stat: 'str' }),
  'skill.allocate': example({ skillId: 1 }),
  'supply.cycle': example({ cycle: 'town' }),
  'hunt.target': example({ mapId: 'prt_fild08' }),
  'travel.town': example({ mapId: 'prontera' }),
  'job.first': example({ jobId: 1 }),
  'npc.dialog': example({ action: 'dialog_next' }),
  'char.reset': example({ type: 'stat' }),
  'farm.start': example({ action: 'start' }),
  'farm.stop': example({ action: 'stop' }),
  'gacha.draw': example({ machineId: 'refine', drawCount: 1, poolVersion: 'g8l125-pools-v6', inventoryGeneration: 9 }),
  'gacha.redeem': example({ inventoryGeneration: 9 }),
  'sight.eye': Object.freeze({...example({ action: 'odin_eye', on: true, viewerToken: 'page.a' }),
    push: Object.freeze({confirmed: Object.freeze({receipt: Object.freeze({eye: {on: true}, values: {eye: {on: true}}}), f: Object.freeze({eye: {on: true}})})})}),
  // 諸神黃昏斷界, one monster struck: hits = its ten numbers (7,000 each), 3 bytes each in base64 (Native odin_strike_receipt).
  'sight.strike': Object.freeze({...example({ action: 'odin_strike', tempo: 'std', viewerToken: 'page.a' }),
    push: Object.freeze({confirmed: Object.freeze({receipt: Object.freeze({strike: {ms: 6920, land: 1, power: 0, total: 70000, ids: [110000001], crit: [1], hits: 'ABtY'.repeat(10), miss: []}}),
      f: Object.freeze({strike: {n: 0, full: 80}})})})}),
  // 跳過: that strike's damage lands now (Native process_odin_strike_land).
  'sight.strikeLand': Object.freeze({...example({ action: 'odin_strike_land', strikeId: '3f2b8c1e-5a47-4d0b-9c36-7e1f20a4b85d', viewerToken: 'page.a' }),
    push: Object.freeze({confirmed: Object.freeze({receipt: Object.freeze({strike: {landed: true}})})})}),
  // G8L-211 town explore: Native's receipts (#318 process_explore: {explore:{dir}} / {explore:{enter, map}}); the walk itself is the sight lane's.
  'explore.move': Object.freeze({...example({ action: 'explore_move', dir: 0, viewerToken: 'page.a', expectedRevision: 0 }),
    push: Object.freeze({confirmed: Object.freeze({receipt: Object.freeze({explore: {dir: 0}}), f: Object.freeze({explore: {allowed: true, dir: 0, near: []}})})})}),
  'explore.enter': Object.freeze({...example({ action: 'explore_enter', warpId: 12, viewerToken: 'page.a', expectedRevision: 0 }),
    push: Object.freeze({confirmed: Object.freeze({receipt: Object.freeze({explore: {enter: 12, map: 'prt_in'}}), f: Object.freeze({explore: {allowed: true, dir: null, near: []}})})})}),
  // The portable storage and shop (persistent_agent_service.cpp process_portable_open / process_portable_transact); the content comes as the window's snapshot.
  // G8L-289 時裝圖鑑 (persistent_agent_wardrobe.cpp): receipts and cw as the real Native pushed them (scripts/fixtures/g289-wardrobe-pushes.json).
  'wardrobe.register': Object.freeze({...example({ action: 'costume_register', itemId: 5915, inventoryIndex: 0 }),
    push: Object.freeze({confirmed: Object.freeze({receipt: Object.freeze({itemId: 5915, page: 93, bits: '0100000000000000', slot: {inventoryIndex: 0, amount: 0}}), f: Object.freeze({cw: {n: 1, u: [[93, '0100000000000000']]}})})})}),
  'wardrobe.wear': Object.freeze({...example({ action: 'wardrobe_wear', slot: 1, itemId: 5915 }),
    push: Object.freeze({confirmed: Object.freeze({receipt: Object.freeze({w: [[1, 5915]], src: 0, dirty: true}), f: Object.freeze({cw: {blocked: [], dirty: true, w: [[1, 5915]]}})})})}),
  'wardrobe.save': Object.freeze({...example({ action: 'wardrobe_save', cabinet: 1 }),
    push: Object.freeze({confirmed: Object.freeze({receipt: Object.freeze({cabinet: 1, w: [5915, 5912, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0], src: 1, dirty: false}), f: Object.freeze({cw: {c: [[1, [5915, 5912, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0]]], dirty: false, src: 1}})})})}),
  'wardrobe.apply': Object.freeze({...example({ action: 'wardrobe_apply', cabinet: 1, costumeOnly: false, discard: true }),
    push: Object.freeze({confirmed: Object.freeze({receipt: Object.freeze({w: [[1, 0]], src: 1, dirty: false, skipped: []}), f: Object.freeze({cw: {blocked: [], dirty: false, w: [[1, 0]]}})})})}),
  'wardrobe.star': Object.freeze({...example({ action: 'wardrobe_star', itemId: 5915, star: true }),
    push: Object.freeze({confirmed: Object.freeze({receipt: Object.freeze({itemId: 5915, star: true}), f: Object.freeze({cw: {sn: 1, st: [[5915, 1]]}})})})}),
  'wardrobe.display': Object.freeze({...example({ action: 'costume_display', show: false }),
    push: Object.freeze({confirmed: Object.freeze({receipt: Object.freeze({show: false}), f: Object.freeze({cw: {show: false}})})})}),
  'wardrobe.offSeen': Object.freeze({...example({ action: 'wardrobe_off_seen' }),
    push: Object.freeze({confirmed: Object.freeze({receipt: Object.freeze({off: []}), f: Object.freeze({cw: {off: []}})})})}),
  'portable.open': example({ action: 'portable_open', serviceKind: 'KAFRA' }),
  'portable.transact': example({ action: 'portable_transact', operation: 'BUY', itemId: 501, quantity: 2 }),
  'svc.enter': example({ action: 'service_enter', expectedRevision: 20, serviceKind: 'MERCHANT' }),
  'shop.buy': example({ action: 'service_shop_buy', ...SERVICE, itemId: 501, quantity: 1 }),
  'shop.sell': example({ action: 'service_shop_sell', ...SERVICE, itemId: 501, quantity: 1 }),
  'storage.deposit': example({ action: 'service_storage_deposit', itemId: 501, quantity: 1, inventoryIndex: 2, inventoryGeneration: 9 }),
  'storage.withdraw': example({ action: 'service_storage_withdraw', itemId: 501, quantity: 1, inventoryGeneration: 9 }),
  'refine.item': example({ action: 'service_refine_item', inventoryIndex: 3, inventoryGeneration: 9, itemId: 1201 }),
  'refine.ten': Object.freeze({...example({ action: 'refine_ten', expectedRevision: 20 }),
    push: Object.freeze({confirmed: Object.freeze({receipt: Object.freeze({operation: 'REFINE_TEN', status: 'CONFIRMED', items: [[3, 1201, 7, 10]], readyAt: 1798000000})})})}),
  'card.synth': example({ action: 'service_card_synthesis', inventoryIndex: 4, inventoryGeneration: 9, itemId: 4001 }),
  'job.second': example({ action: 'service_job_change', jobId: 7 }),
  'auction.list': example({ action: 'service_auction_list', inventoryIndex: 2, price: 100 }),
  'auction.buy': example({ action: 'service_auction_buy', ...AUCTION }),
  'auction.orderCreate': example({ action: 'service_auction_order_create', itemId: 501, price: 100, quantity: 1 }),
  'auction.orderFill': example({ action: 'service_auction_order_fill', orderId: 3, orderVersion: 1 }),
  'auction.cancel': example({ action: 'auction_cancel', listingId: 4 }),
  'auction.orderCancel': example({ action: 'auction_order_cancel', orderId: 3 }),
  'mail.claim': example({ action: 'service_mail_claim', attachments: [{ attachmentId: 4, version: 2, claimId: '123e4567-e89b-42d3-a456-000000000004' }] }),
  'config.save': example({ config: { revision: 1 } }, { code: null }),
  'char.release': example({ password: 'x' }, { code: null }),
});
