// G8L-211 J-D3 S4 (g211-jd3-result-closure/PLAN.md §6; Native D04-SPEC §3–§4): the seven auction/mail actions complete from
// Native's terminal values (domain rows by key/version) and the live push (zeny/bag), with no automatic snapshot or record
// readback; the both-period comparison checks the values, and a compared entry frees its slot without raising the cap.
// Real auction client + real command bus (state-delta.js) + real command-result-push; fake timers; no Native/DB/runtime.
import assert from 'node:assert/strict';
import test from 'node:test';
import {readFileSync} from 'node:fs';
import '../ops/ro-stack/dashboard/command-wait.mjs';
import {createAuctionClient, auctionProjection} from '../ops/ro-stack/dashboard/auction-client.mjs';
import {parseAuctionValues, applyAuctionValues} from '../ops/ro-stack/dashboard/auction-contract.mjs';
import {createCommandResultPush, buildCommandView, buildCommandFrame} from '../ops/ro-stack/command-result-push.mjs';
import {loadDashboardCore} from './lib/load-dashboard-core.mjs';

const flush = async () => { for (let n = 0; n < 10; n++) await new Promise(setImmediate); };
const uuidOf = n => `${String(n).padStart(8, '0')}-e89b-42d3-a456-426614174000`;
const storage = () => { const m = new Map(); return {getItem: k => m.get(k) ?? null, setItem: (k, v) => m.set(k, v), removeItem: k => m.delete(k)}; };
const identity = {itemId: 501, uniqueId: '0'};
const snapshot = () => ({accountId: 8, charId: 7, consistent: true, revision: 10, map: 'g8l_hub', zeny: 1000, inventoryGeneration: 5,
  slots: 1, weight: 10, inventory: [{inventoryIndex: 2, inventoryGeneration: 5, itemId: 501, amount: 10, itemIdentity: identity}],
  market: [{id: '9', version: '3', state: 'ACTIVE', itemId: 501, amount: 1, unitPrice: 100}], myListings: [{id: '9', version: '3', state: 'ACTIVE', own: true}],
  orders: [{id: '4', version: '5', state: 'ACTIVE', itemId: 501}], myOrders: [{id: '4', version: '5', state: 'ACTIVE', own: true, depositRemaining: 50}],
  watches: [], watchListings: [], watchOrders: [], items: {},
  mail: [{id: '12', sender_kind: 'SYSTEM', title: '@auction.bought', body: '{}', read: 1, createdAt: 1, protected: true}],
  attachments: [{id: '6', mailId: '12', kind: 'ITEM', itemId: 501, amount: 1, state: 'UNCLAIMED', version: '1'}],
  mailSummary: [{count: 1, unread: 0, unclaimed: 1}]});
const mail = (id, kind) => ({mails: [{id, sender_kind: 'SYSTEM', sender_name: '@auction', title: '@auction.x', body: '{}', read: 0, starred: 0, createdAt: 2, protected: true}],
  attachments: [{id: String(Number(id) + 1), mailId: id, kind, itemId: kind === 'ITEM' ? 501 : 0, amount: kind === 'ITEM' ? 1 : 0, uniqueId: '0', itemJson: '{}',
    zeny: kind === 'ZENY' ? 70 : 0, state: 'UNCLAIMED', version: '1'}], mailsPruned: {ids: [], more: false}});
const kinds = {service_auction_list: 'AUCTION_LIST', service_auction_buy: 'AUCTION_BUY', service_auction_order_create: 'AUCTION_ORDER',
  service_auction_order_fill: 'AUCTION_FILL', service_mail_claim: 'MAIL_CLAIM'};
// The seven actions: request fields, Native values, and what the opened page must then show without any read.
const ACTIONS = [
  {action: 'service_auction_list', fields: {itemId: 501, quantity: 1, inventoryIndex: 2, inventoryGeneration: 5, itemIdentity: identity, unitPrice: 100, expectedFee: 10},
    values: {listings: [{id: '20', version: '2', state: 'ACTIVE', seller: 'me', itemId: 501, amount: 1, refine: 0, uniqueId: '0', itemJson: '{}',
      unitPrice: 100, totalPrice: 100, createdAt: 1, expiresAt: 9e9}], zeny: 990, gen: 6},
    shows: raw => raw.myListings.some(r => r.id === '20' && r.version === '2' && r.own)},
  {action: 'service_auction_buy', fields: {listingId: 9, listingVersion: 3, expectedTotal: 100},
    values: {listings: [{id: '9', version: '5', state: 'SOLD'}], ...mail('30', 'ITEM'), zeny: 900, gen: 5},
    shows: raw => !raw.market.some(r => r.id === '9') && raw.myListings[0].state === 'SOLD' && raw.mail.some(m => m.id === '30') &&
      raw.attachments.some(a => a.id === '31' && a.state === 'UNCLAIMED') && raw.mailSummary[0].unclaimed === 2},
  {action: 'service_auction_order_create', fields: {itemId: 501, quantity: 2, unitPrice: 50, expectedDebit: 120},
    values: {orders: [{id: '40', version: '2', state: 'ACTIVE', buyer: 'me', itemId: 501, category: 'CARD', unitPrice: 50, quantityTotal: 2,
      quantityFilled: 0, quantityReserved: 0, depositRemaining: 100, createdAt: 1, expiresAt: 9e9}], zeny: 880, gen: 5},
    shows: raw => raw.myOrders.some(r => r.id === '40' && r.depositRemaining === 100)},
  {action: 'service_auction_order_fill', fields: {orderId: 4, expectedUnitPrice: 50, itemId: 501, quantity: 1, inventoryIndex: 2, inventoryGeneration: 5, itemIdentity: identity},
    values: {orders: [{id: '4', version: '6', state: 'ACTIVE', quantityTotal: 2, quantityFilled: 1, quantityReserved: 0, depositRemaining: 50}], ...mail('50', 'ZENY'), zeny: 1000, gen: 6},
    shows: raw => raw.orders.find(r => r.id === '4')?.quantityFilled === 1 && raw.mail.some(m => m.id === '50')},
  {action: 'service_mail_claim', fields: {attachments: [{attachmentId: 6, version: 1, claimId: uuidOf(77)}]},
    values: {attachments: [{id: '6', version: '3', state: 'CLAIMED', outcome: 'CONFIRMED'}], zeny: 1000, gen: 6},
    shows: raw => raw.attachments[0].state === 'CLAIMED' && raw.mail[0].protected === false && raw.mailSummary[0].unclaimed === 0},
  {action: 'auction_cancel', fields: {listingId: 9, listingVersion: 3}, values: {listings: [{id: '9', version: '4', state: 'CANCELLED'}], ...mail('60', 'ITEM')},
    shows: raw => raw.myListings[0].state === 'CANCELLED' && !raw.market.length && raw.mail.some(m => m.id === '60')},
  {action: 'auction_order_cancel', fields: {orderId: 4}, values: {orders: [{id: '4', version: '6', state: 'CANCELLED', depositRemaining: 0}], ...mail('70', 'ZENY')},
    shows: raw => raw.myOrders[0].depositRemaining === 0 && !raw.orders.length && raw.attachments.some(a => a.id === '71' && a.zeny === 70)},
];
const cancel = action => ['auction_cancel', 'auction_order_cancel'].includes(action);
function receiptOf(c, commandId) {
  if (cancel(c.action)) return {schema: 'g8l-auction-close-v1', action: c.action, commandId, charId: 7, targetId: 9, outcome: 'CONFIRMED'};
  return {commandId, action: c.action, operation: kinds[c.action], accountId: 8, charId: 7, outcome: 'CONFIRMED', status: 'CONFIRMED', reason: 'OK',
    resultingRevision: 11, inventoryGenerationBefore: 5, inventoryGenerationAfter: c.values.gen, request: {},
    ops: [{intentId: commandId, kind: kinds[c.action], outcome: 'CONFIRMED', reason: 'OK', params: {}, itemId: 501,
      itemAmountBefore: 10, itemAmountAfter: 9, zenyBefore: 1000, zenyAfter: c.values.zeny, resultId: null}]};
}
const liveOf = (zeny, gen, revision = 11) => ({character: {zeny}, automationNative: {revision}, inventoryGeneration: gen,
  inventory: [{inventoryIndex: 2, itemId: 501, amount: 9}, {inventoryIndex: 3, itemId: 909, amount: 1, refine: 0, cardIds: []}]});

function rig({characterLive = true} = {}) {
  const timers = new Map(); let serial = 0, next = 1;
  const setTimer = (fn, ms) => { const id = ++serial; timers.set(id, {fn, ms}); return id; }, clearTimer = id => timers.delete(id);
  const ctx = {AbortController, console, setTimeout, clearTimeout}; ctx.globalThis = ctx;
  loadDashboardCore({files: ['state-delta'], autoRequires: false, context: ctx});
  const bus = ctx.StateDelta.createCommandBus({setTimer, clearTimer});
  globalThis.StateDelta = {commands: bus};
  const calls = [], updates = []; let resyncs = 0, view = snapshot(), postReply = null, commandReply = null;
  const client = createAuctionClient({storage: storage(), uuid: () => uuidOf(next++), characterLive, setTimer, clearTimer,
    update: value => updates.push(structuredClone(value)), resync: () => { resyncs += 1; },
    fetcher: async (url, options) => {
      calls.push({url, method: options?.method ?? 'GET', body: options?.body});
      if (options?.method === 'POST') return {ok: true, status: 202, json: async () => ({command: postReply ?? {commandId: JSON.parse(options.body).commandId, charId: 7, action: JSON.parse(options.body).action, status: 'QUEUED', reasonCode: null}})};
      if (url.includes('/ownership/commands/')) return {ok: true, status: 200, json: async () => ({command: structuredClone(commandReply)})};
      return {ok: true, status: 200, json: async () => structuredClone(view)};
    }});
  const fire = ms => { for (const [id, t] of [...timers]) if (t.ms === ms) { timers.delete(id); t.fn(); } };
  const terminal = (c, commandId, extra = {}) => ({commandId, charId: 7, action: c.action, status: 'CONFIRMED', reasonCode: null,
    resultingRevision: 11, receipt: receiptOf(c, commandId), values: structuredClone(c.values), ...extra});
  return {bus, client, calls, updates, fire, terminal, resyncs: () => resyncs, reply: value => { postReply = value; },
    serve: value => { view = value; }, serveCommand: value => { commandReply = value; },
    posts: () => calls.filter(c => c.method === 'POST'),
    reads: () => calls.filter(c => c.method === 'GET').map(c => c.url),
    async send(c) { const result = client.command(c.action, structuredClone(c.fields)); await flush(); return {result, commandId: client.pending.commandId}; }};
}

for (const c of ACTIONS) test(`seven_actions_terminal_and_values_complete_without_automatic_get: ${c.action}`, async () => {
  const h = rig();
  await h.client.refresh();
  if (!cancel(c.action)) h.client.acceptLive?.(liveOf(c.values.zeny, c.values.gen)); // fields first
  const {result, commandId} = await h.send(c);
  let done = false; result.then(() => { done = true; });
  h.bus.deliver({command: h.terminal(c, commandId)}); await flush();
  assert.equal(done, true, 'the terminal with its values completes at once');
  const settled = await result;
  assert.equal(settled.state, 'CONFIRMED');
  assert.equal(h.client.pending, null, 'the terminal with its values closes the command');
  assert.ok(c.shows(h.client.raw), 'the direct values are on screen');
  if (!cancel(c.action)) {
    assert.deepEqual([h.client.raw.zeny, h.client.raw.revision, h.client.raw.inventoryGeneration], [c.values.zeny, 11, c.values.gen]);
    assert.deepEqual(h.client.raw.inventory.find(v => v.inventoryIndex === 2).itemIdentity, identity, 'same item in the same slot keeps its identity');
    assert.equal(h.client.raw.inventory.find(v => v.inventoryIndex === 3).itemIdentity, null, 'a pushed-only slot is never given an identity');
  }
  assert.deepEqual(h.reads(), [h.reads()[0]], 'only the opening snapshot read: no automatic snapshot, command or record readback');
  assert.equal(h.resyncs(), 0);
});

test('cancel_mail_refund_completes_without_record_readback', async () => {
  for (const c of ACTIONS.filter(a => cancel(a.action))) {
    const h = rig();
    await h.client.refresh();
    h.client.acceptLive?.(liveOf(5555, 9)); // the live wallet moved for another reason: a refund is mail, never the wallet
    const {result, commandId} = await h.send(c);
    let done = false; result.then(() => { done = true; });
    h.bus.deliver({command: h.terminal(c, commandId)}); await flush();
    assert.equal(done, true, `${c.action}: no wallet/bag push is awaited`);
    assert.equal((await result).state, 'CONFIRMED', `${c.action} completes from its values`);
    assert.equal(h.client.raw.zeny, 1000, `${c.action}: wallet untouched`);
    assert.ok(c.shows(h.client.raw));
    assert.equal(h.client.raw.attachments.find(a => a.mailId === c.values.mails[0].id).state, 'UNCLAIMED', 'refund waits in the mailbox');
    assert.equal(h.reads().length, 1, `${c.action}: no record readback`);
  }
  // An older close receipt without values stays checking; it is never completed by a read the page did not ask for.
  const h = rig(), c = ACTIONS.find(a => a.action === 'auction_cancel');
  await h.client.refresh();
  const {result, commandId} = await h.send(c);
  h.bus.deliver({command: {...h.terminal(c, commandId), values: undefined, recordReadback: true}});
  assert.equal((await result).state, 'AWAITING_RECORD_READBACK');
  assert.equal(h.client.pending.commandId, commandId); assert.equal(h.reads().length, 1);
});

// R43 prod (12/16): cancel CONFIRMED, then a claim on the same page was refused stale_revision until a reload.
test('a_command_after_a_confirmed_one_expects_the_resulting_revision', async () => {
  const next = ACTIONS.find(a => a.action === 'service_mail_claim');
  for (const c of ACTIONS) for (const characterLive of [true, false]) {
    const h = rig({characterLive});
    await h.client.refresh();
    assert.equal((await complete(h, c)).state, 'CONFIRMED');
    assert.equal(JSON.parse(h.posts()[0].body).expectedRevision, 10);
    h.client.command(next.action, structuredClone(next.fields)).catch(() => {}); await flush();
    assert.equal(JSON.parse(h.posts()[1].body).expectedRevision, 11, `${c.action} characterLive=${characterLive}`);
    assert.equal(h.reads().length, 1, 'no readback');
    h.client.detach?.();
  }
});

// ---- R2 (12/16 中控): what the player sees stays as on main; only faster. ----
const listing = ACTIONS.find(a => a.action === 'service_auction_list'), claim = ACTIONS.find(a => a.action === 'service_mail_claim');
const sold = ACTIONS.find(a => a.action === 'service_auction_buy'), cancelListing = ACTIONS.find(a => a.action === 'auction_cancel');
const orderCreate = ACTIONS.find(a => a.action === 'service_auction_order_create');
async function complete(h, c, values = c.values, live = cancel(c.action) ? null : liveOf(values.zeny, values.gen)) {
  if (live) h.client.acceptLive(live);
  const {result, commandId} = await h.send({...c, values});
  h.bus.deliver({command: {...h.terminal(c, commandId), values: structuredClone(values)}}); await flush();
  return Promise.race([result, flush().then(() => ({state: 'NOT_SETTLED'}))]); // a hang is a failure, never a timeout
}

test('pushed_slot_without_identity_lists_after_one_read_on_the_press', async () => {
  const h = rig();
  await h.client.refresh();
  assert.equal((await complete(h, claim)).state, 'CONFIRMED');
  const pushed = h.client.raw.inventory.find(v => v.inventoryIndex === 3);
  assert.equal(pushed.itemIdentity, null, 'the claimed item is known only from the live push');
  const identity909 = {itemId: 909, uniqueId: '77'};
  h.serve({...snapshot(), revision: 11, zeny: 1000, inventoryGeneration: 6, slots: 2, inventory: [...snapshot().inventory,
    {inventoryIndex: 3, inventoryGeneration: 7, itemId: 909, amount: 1, itemIdentity: identity909}]});
  const reads = h.reads().length;
  const sending = h.client.command('service_auction_list', {itemId: 909, quantity: 1, inventoryIndex: 3, inventoryGeneration: 6,
    itemIdentity: pushed.itemIdentity, unitPrice: 100, expectedFee: 10}).catch(error => ({state: error.message}));
  await flush();
  assert.equal(h.reads().length, reads + 1, 'the press reads the existing snapshot once');
  assert.equal(h.posts().length, 2, 'then the same press goes on to list (claim POST + list POST)');
  const body = JSON.parse(h.posts().at(-1).body);
  assert.deepEqual([body.action, body.itemIdentity, body.inventoryGeneration], ['service_auction_list', identity909, 7], 'listed with the read identity and generation');
  h.bus.deliver({command: {...h.terminal(listing, body.commandId)}}); await flush();
  h.client.acceptLive(liveOf(990, 6));
  assert.equal((await sending).state, 'CONFIRMED');
  // a press whose slot the read no longer holds (another item there now) stops with the existing message, nothing sent
  h.serve({...snapshot(), inventory: [{inventoryIndex: 3, inventoryGeneration: 7, itemId: 501, amount: 1, itemIdentity: identity}]});
  await assert.rejects(h.client.command('service_auction_list', {itemId: 909, quantity: 1, inventoryIndex: 3, inventoryGeneration: 6,
    itemIdentity: null, unitPrice: 100, expectedFee: 10}), /AUCTION_READ_MODEL_STALE/);
  assert.equal(h.posts().length, 2);
  // the sell grid no longer blocks such a slot with a new text
  assert.doesNotMatch(readFileSync(new URL('../ops/ro-stack/dashboard/poc/auction-v1/app.js', import.meta.url), 'utf8'), /請重新整理後再上架/);
});

test('own_new_listing_and_order_reach_their_market_list_on_the_players_read', async () => {
  const h = rig();
  await h.client.refresh();
  assert.equal((await complete(h, listing)).state, 'CONFIRMED');
  assert.equal(h.reads().length, 1, 'no read at completion');
  assert.ok(h.client.raw.myListings.some(r => r.id === '20'), 'my listings show it at once');
  assert.ok(!h.client.raw.market.some(r => r.id === '20'), 'PK-W2 W-C-14: the market page is not re-read on its own');
  h.serve({...snapshot(), market: [{id: '20', version: '2', state: 'ACTIVE', itemId: 501, amount: 1, unitPrice: 100}, ...snapshot().market]});
  await h.client.refresh();
  assert.ok(h.client.raw.market.some(r => r.id === '20'), 'a player read shows it with the server filter/sort/page');
  const o = rig(); await o.client.refresh();
  assert.equal((await complete(o, orderCreate)).state, 'CONFIRMED');
  assert.equal(o.reads().length, 1, 'PK-W2 W-C-14: no read of its own');
});

test('cancel_and_sale_leave_both_lists_and_the_card_counts', async () => {
  const withCards = () => ({...snapshot(), market: [{id: '9', version: '3', state: 'ACTIVE', itemId: 501, amount: 1, unitPrice: 100, itemJson: '{"cards":[4001,4001,4002,0]}'}],
    myListings: [{id: '9', version: '3', state: 'ACTIVE', own: true, itemId: 501, itemJson: '{"cards":[4001,4001,4002,0]}'}],
    marketCards: [{itemId: 501, cardId: 4001, count: 2}, {itemId: 501, cardId: 4002, count: 1}, {itemId: 502, cardId: 4001, count: 1}]});
  for (const c of [cancelListing, sold]) {
    const h = rig(); h.serve(withCards()); await h.client.refresh();
    assert.equal((await complete(h, c)).state, 'CONFIRMED');
    assert.equal(h.client.raw.market.length, 0, `${c.action}: gone from the market list`);
    assert.notEqual(h.client.raw.myListings[0].state, 'ACTIVE', `${c.action}: my listing shows its closed state as the read does`);
    assert.deepEqual(h.client.raw.marketCards, [{itemId: 501, cardId: 4001, count: 1}, {itemId: 502, cardId: 4001, count: 1}], 'one listing, one count');
    assert.equal(h.reads().length, 1);
  }
  // PK-W2 W-C-14: a full page, a later page, the 只看我能交貨 filter: the values apply, nothing is re-read on its own
  const full = rig(); full.serve({...snapshot(), market: Array.from({length: 100}, (_, n) => ({id: String(n + 9), version: '3', state: 'ACTIVE', itemId: 501, amount: 1, unitPrice: 100}))});
  await full.client.refresh();
  await complete(full, sold);
  assert.equal(full.reads().length, 1);
  const later = rig(); later.serve({...snapshot(), offset: 100}); await later.client.refresh();
  await complete(later, sold);
  assert.equal(later.reads().length, 1);
  const mine = rig(); await mine.client.refresh({orders: {mine: true}});
  await complete(mine, claim);
  assert.equal(mine.reads().length, 1);
  const all = rig(); await all.client.refresh({orders: {}});
  await complete(all, claim);
  assert.equal(all.reads().length, 1);
});

test('lists_keep_the_read_page_size', async () => {
  const many = n => Array.from({length: n}, (_, k) => k);
  const h = rig();
  h.serve({...snapshot(), myListings: many(100).map(k => ({id: String(1000 - k), version: '2', state: 'SOLD', own: true})),
    myOrders: many(100).map(k => ({id: String(1000 - k), version: '2', state: 'FILLED', own: true})),
    mail: many(100).map(k => ({id: String(1000 - k), sender_kind: 'SYSTEM', title: '@auction.x', body: '{}', read: 1, createdAt: 1, protected: false})),
    attachments: [{id: '5', mailId: '901', kind: 'ZENY', itemId: 0, amount: 0, zeny: 1, state: 'CLAIMED', version: '3'}]});
  await h.client.refresh();
  await complete(h, listing);
  assert.equal(h.client.raw.myListings.length, 100); assert.equal(h.client.raw.myListings[0].id, '20');
  const o = rig(); o.serve(h.client.raw); await o.client.refresh();
  await complete(o, orderCreate);
  assert.equal(o.client.raw.myOrders.length, 100); assert.equal(o.client.raw.myOrders[0].id, '40');
  const m = rig(); m.serve({...h.client.raw, market: [{id: '9', version: '3', state: 'ACTIVE', itemId: 501, amount: 1, unitPrice: 100}]}); await m.client.refresh();
  await complete(m, sold);
  assert.equal(m.client.raw.mail.length, 100, 'the newest page of mail');
  assert.equal(m.client.raw.mail[0].id, '30'); assert.ok(!m.client.raw.mail.some(x => x.id === '901'));
  assert.ok(!m.client.raw.attachments.some(a => a.mailId === '901'), 'a mail off the page takes its attachments');
  assert.ok(m.client.raw.attachments.some(a => a.mailId === '30'));
});

test('mail_claim_wallet_shows_the_live_push', async () => {
  const h = rig();
  await h.client.refresh();
  const zenyClaim = {...claim, values: {...claim.values, zeny: 1070}};
  h.client.acceptLive(liveOf(1000, 5)); // the push before the claim: the old wallet
  const {result, commandId} = await h.send(zenyClaim);
  h.bus.deliver({command: {...h.terminal(zenyClaim, commandId)}}); await flush();
  h.client.acceptLive(liveOf(1070, 6));
  assert.equal((await result).state, 'CONFIRMED');
  assert.equal(auctionProjection(h.client.raw).zeny, 1070, 'the wallet on screen is the pushed one, never the old value');
  assert.equal(h.reads().length, 1);
});

test('close_without_values_stays_checking_and_the_players_read_settles_it', async () => {
  const h = rig();
  await h.client.refresh();
  const {result, commandId} = await h.send(cancelListing);
  const bare = {...h.terminal(cancelListing, commandId), values: undefined};
  h.bus.deliver({command: bare}); await flush();
  assert.equal((await result).state, 'AWAITING_RECORD_READBACK', 'the existing checking text');
  assert.equal(h.resyncs(), 0, 'Q1 / PK-W2 W-C-13: a terminal without its values asks no re-entry');
  assert.equal(h.reads().length, 1, 'no automatic GET');
  // a read that does not show this listing closed (another one is) keeps the checking text
  h.serveCommand(bare);
  h.serve({...snapshot(), myListings: [{id: '8', version: '4', state: 'CANCELLED', own: true}, {id: '9', version: '3', state: 'ACTIVE', own: true}]});
  await h.client.refresh();
  assert.equal((await h.client.reconcile()).state, 'AWAITING_RECORD_READBACK');
  assert.equal(h.client.pending.commandId, commandId);
  // the player's 重新整理: the read shows the closed listing, the saved command is read once and closes.
  h.serve({...snapshot(), market: [], myListings: [{id: '9', version: '4', state: 'CANCELLED', own: true}]});
  await h.client.refresh();
  assert.equal((await h.client.reconcile()).state, 'CONFIRMED');
  assert.equal(h.client.pending, null, 'the next trade is not blocked');
  assert.equal(h.resyncs(), 0);
});

test('receipt_first_fields_first_old_epoch_owner_and_duplicate', async () => {
  const buy = ACTIONS.find(a => a.action === 'service_auction_buy');
  // receipt first: the domain rows apply at once, the command closes only when the live push holds the character side.
  {
    const h = rig(), pruning = {...buy, values: {...buy.values, mailsPruned: {ids: ['99'], more: false}}};
    await h.client.refresh();
    const {result, commandId} = await h.send(buy);
    let done = false; result.then(() => { done = true; });
    h.bus.deliver({command: h.terminal(pruning, commandId)}); await flush();
    assert.equal(done, false, 'receipt first: not complete before the zeny/bag push');
    assert.ok(buy.shows(h.client.raw), 'receipt first: domain rows already applied');
    assert.equal(h.client.raw.zeny, 1000, 'receipt first: the wallet is not taken from the receipt');
    h.client.acceptLive?.(liveOf(900, 4)); await flush();
    assert.equal(done, false, 'an older bag generation does not complete');
    h.client.acceptLive?.(liveOf(901, 5)); await flush();
    assert.equal(done, false, 'same revision with a different zeny does not complete');
    h.client.acceptLive?.(liveOf(900, 5)); await flush();
    assert.equal((await result).state, 'CONFIRMED'); assert.equal(h.client.raw.zeny, 900);
    assert.equal(h.client.raw.mailSummary[0].count, 1, 'values re-projected after the push apply once (+1 mail, -1 pruned)');
    assert.equal(h.reads().length, 1);
  }
  // owner: another character's terminal for the same id is not this command's result and changes nothing.
  {
    const h = rig();
    await h.client.refresh(); h.client.acceptLive?.(liveOf(900, 5));
    const {result, commandId} = await h.send(buy);
    h.bus.deliver({command: {...h.terminal(buy, commandId), charId: 9}}); await flush();
    assert.equal(h.client.raw.market.length, 1, 'a foreign terminal applies no values');
    assert.equal(h.client.pending.commandId, commandId);
    h.bus.deliver({command: h.terminal(buy, commandId)});
    assert.equal((await result).state, 'CONFIRMED');
  }
  // duplicate: the HTTP reply and the push carry the same terminal; its values apply once.
  {
    const h = rig();
    await h.client.refresh(); h.client.acceptLive?.(liveOf(900, 5));
    const commandId = uuidOf(1);
    const pruning = {...buy, values: {...buy.values, mailsPruned: {ids: ['99'], more: false}}};
    h.reply(h.terminal(pruning, commandId));
    const result = h.client.command(buy.action, structuredClone(buy.fields));
    h.bus.deliver({command: h.terminal(pruning, commandId)});
    assert.equal((await result).state, 'CONFIRMED');
    assert.deepEqual(h.client.raw.mailSummary[0], {count: 1, unread: 1, unclaimed: 2}, 'one mail added and one pruned, once');
  }
  // old version: a later result carrying an older row version never overwrites the newer row.
  {
    const h = rig();
    await h.client.refresh(); h.client.acceptLive?.(liveOf(900, 5));
    h.client.raw.myListings[0] = {id: '9', version: '7', state: 'ACTIVE', own: true};
    const {result, commandId} = await h.send(buy);
    h.bus.deliver({command: h.terminal(buy, commandId)});
    assert.equal((await result).state, 'CONFIRMED');
    assert.deepEqual(h.client.raw.myListings[0], {id: '9', version: '7', state: 'ACTIVE', own: true}, 'version 5 < 7 is stale');
  }
});

test('same_status_reason_but_different_changed_value_is_mismatch', async () => {
  const hex = value => Buffer.from(value).toString('hex');
  const id = uuidOf;
  function harness(globalLimit = 4096) {
    let now = 1_000_000; const listeners = [], logs = [], rows = new Map();
    const broker = {settings: {commandSource: 'both'}, byCharacter: new Map([[7, new Set([{delta: true, closed: false, accountId: 8}])]]),
      publish() {}, relay: {onEvent: listener => listeners.push(listener)}};
    const push = createCommandResultPush({broker, clock: () => now, ttlMs: 1000, globalLimit, log: line => logs.push(line),
      sql: async text => [...text.matchAll(/'([0-9a-f-]{36})'/g)].map(m => rows.get(m[1])).filter(Boolean).join('\n')});
    return {push, logs, tick: ms => { now += ms; },
      async web(n, values) {
        push.register(7, id(n), 'service_auction_buy');
        rows.set(id(n), [id(n), 7, 'service_auction_buy', 3, 'CONFIRMED', '', '11', '', hex(JSON.stringify({outcome: 'CONFIRMED', ...(values ? {values} : {})})), 5, ''].join('\t'));
        await push.readView({accountId: 8}, 7, id(n)); // PK-W4: the Web side settles on its GET read, not a wake read
      },
      native(n, values, extra = {}) {
        const command = {commandId: id(n), charId: 7, action: 'service_auction_buy', status: 'CONFIRMED', reasonCode: null, receipt: {outcome: 'CONFIRMED'}, ...(values ? {values} : {}), ...extra};
        listeners.forEach(listener => listener({type: 'command', cid: 7, command}));
      }};
  }
  const sold = {listings: [{id: '9', version: '5', state: 'SOLD'}], zeny: 900, gen: 5};
  const later = {zeny: 900, gen: 5, listings: [{state: 'SOLD', version: '6', id: '9'}]}; // same terminal, different changed value
  const h = harness();
  await h.web(1, sold); h.native(1, structuredClone(sold));                              // same values (key order differs below)
  await h.web(2, sold); h.native(2, {gen: 5, zeny: 900, listings: [{state: 'SOLD', id: '9', version: '5'}]});
  await h.web(3, sold); h.native(3, later);                                              // different version
  await h.web(4, sold); h.native(4, null);                                               // a value missing on one side
  assert.deepEqual([h.push.metrics.sourceMatched, h.push.metrics.sourceMismatch, h.push.metrics.sourceUncomparable], [2, 1, 1]);
  const other = harness();
  await other.web(1, sold); other.native(1, sold, {charId: 8});                         // same values, another owner
  assert.deepEqual([other.push.metrics.sourceMatched, other.push.metrics.sourceMismatch], [0, 1]);
  assert.match(other.logs.find(line => line.startsWith('COMMAND_SOURCE_MISMATCH ')), /"field":"owner"/);
  const mismatch = h.logs.find(line => line.startsWith('COMMAND_SOURCE_MISMATCH '));
  assert.deepEqual(JSON.parse(mismatch.slice('COMMAND_SOURCE_MISMATCH '.length)), {commandId: id(3), action: 'service_auction_buy',
    web: {status: 'CONFIRMED', reasonCode: null}, native: {status: 'CONFIRMED', reasonCode: null}, field: 'values'});
  assert.ok(h.logs.some(line => line === `COMMAND_SOURCE_UNCOMPARABLE {"commandId":"${id(4)}","action":"service_auction_buy","web":true,"native":false}`));
  h.tick(1000); h.push.has(7, id(999));
  const coverage = h.logs.find(line => line.startsWith('COMMAND_COVERAGE '));
  assert.deepEqual(JSON.parse(coverage.slice('COMMAND_COVERAGE '.length)), {rejected: 0, open: 0,
    actions: {service_auction_buy: {matched: 2, mismatch: 1, uncomparable: 1, webOnly: 0, nativeOnly: 0}}});
  h.tick(1000); h.push.has(7, id(999));
  assert.equal(h.logs.filter(line => line.startsWith('COMMAND_COVERAGE ')).length, 1, 'no change, no second coverage line');
  // Capacity (D-05): compared entries give their slot to new ids, so a full table of finished comparisons rejects nothing; open
  // one-sided entries still fill it (the cap is not raised), and a repeated side of a still-held comparison counts once.
  const small = harness(2);
  for (const n of [1, 2, 3, 4, 5]) { await small.web(n, sold); small.native(n, sold); }
  small.native(5, sold);
  assert.deepEqual([small.push.metrics.sourceMatched, small.push.metrics.sourceRejected], [5, 0]);
  small.native(6, sold); small.native(7, sold); small.native(8, sold);
  assert.equal(small.push.metrics.sourceRejected, 1, 'open entries keep the cap');
});

test('truncated_receipt_never_fakes_values_complete', async () => {
  const buy = ACTIONS.find(a => a.action === 'service_auction_buy');
  // rt:1 without values: the command is over, the screen values are not; checking stays, no read, pending kept.
  {
    const h = rig();
    await h.client.refresh(); h.client.acceptLive?.(liveOf(900, 5));
    const {result, commandId} = await h.send(buy);
    h.bus.deliver({command: {...h.terminal(buy, commandId), receipt: null, values: undefined}});
    assert.equal((await result).state, 'AWAITING_READBACK');
    assert.equal(h.client.pending.commandId, commandId); assert.equal(h.client.raw.market.length, 1);
    h.fire(30_000); await flush(); assert.equal(h.reads().length, 1, 'no automatic GET');
    assert.equal(h.resyncs(), 0, 'Q1 / PK-W2 W-C-13: no re-entry for the missing values');
  }
  // values without the character side: the deadline keeps the old checking text, no re-entry (Q1); never CONFIRMED.
  {
    const h = rig();
    await h.client.refresh();
    const {result, commandId} = await h.send(buy);
    let done = false; result.then(() => { done = true; });
    h.bus.deliver({command: h.terminal(buy, commandId)}); await flush();
    h.fire(30_000); await flush();
    assert.equal(h.resyncs(), 0); assert.equal(done, false);
    assert.equal(h.updates.at(-1).state, 'AWAITING_READBACK', 'the existing checking text');
    h.fire(30_000); await flush(); assert.equal(h.resyncs(), 0, 'still no re-entry');
    h.client.acceptLive?.(liveOf(900, 5));
    assert.equal((await result).state, 'CONFIRMED'); assert.equal(h.reads().length, 1);
  }
  // no terminal by the deadline: no re-entry, the existing 結果確認中.
  {
    const h = rig();
    await h.client.refresh();
    const {result, commandId} = await h.send(buy);
    h.fire(30_000); await flush();
    assert.equal(h.resyncs(), 0); assert.equal(h.updates.at(-1).state, 'CHECKING');
    h.bus.deliver({command: h.terminal(buy, commandId)}); await flush();
    h.fire(30_000); await flush();
    assert.equal(h.resyncs(), 0, 'none when its values then wait too');
    h.client.acceptLive?.(liveOf(900, 5));
    assert.equal((await result).state, 'CONFIRMED'); assert.equal(h.reads().length, 1);
  }
  // The Web view lifts values like Native: whole or not at all, and never inside a truncated receipt.
  const row = {commandId: uuidOf(1), charId: 7, action: 'service_auction_buy', status: 'CONFIRMED', reasonCode: null, expectedRevision: 3,
    resultingRevision: 11, confirmedAt: 1, seq: 5, payload: null};
  const view = buildCommandView(row, JSON.stringify({outcome: 'CONFIRMED', values: buy.values}));
  assert.deepEqual([view.values, view.receipt.values], [buy.values, undefined]);
  assert.equal(buildCommandView({...row, status: 'ACCEPTED'}, JSON.stringify({values: buy.values})).values, undefined, 'values only on a terminal');
  const huge = {...buy.values, mails: Array.from({length: 20}, (_, n) => ({id: String(n + 1), title: 'x'.repeat(200)}))};
  const dropped = buildCommandView(row, JSON.stringify({outcome: 'CONFIRMED', values: huge}));
  assert.deepEqual([dropped.values, dropped.receipt.values], [undefined, undefined], 'oversized values are dropped whole, never cut');
  const big = buildCommandFrame(buildCommandView(row, JSON.stringify({outcome: 'CONFIRMED', pad: 'y'.repeat(3600), values: buy.values})), {ts: 1, mt: 1});
  assert.deepEqual([big.truncated, big.frame.rt, big.frame.command.receipt, big.frame.command.values], [true, 1, null, buy.values]);
});

// The values parser is the trust boundary of every direct value (M70 input range: missing/null/undefined/0/''/false/prototype keys).
test('parse_values_rejects_malformed_or_foreign_values', () => {
  const ok = {listings: [{id: '9', version: '5', state: 'SOLD'}], mails: [{id: '30'}], attachments: [{id: '31', mailId: '30', version: '1', state: 'UNCLAIMED'}],
    mailsPruned: {ids: ['1'], more: false}, zeny: 0, gen: 0};
  assert.deepEqual(parseAuctionValues(ok, 'service_auction_buy'), ok);
  const bad = [
    [undefined, 'service_auction_buy'], [null, 'service_auction_buy'], [0, 'service_auction_buy'], ['', 'service_auction_buy'], [false, 'service_auction_buy'], [[], 'service_auction_buy'],
    [ok, undefined], [ok, null], [ok, ''], [ok, 'service_shop_buy'], [ok, 'toString'], [ok, '__proto__'], [ok, 'constructor'],
    [{...ok, extra: 1}, 'service_auction_buy'], [JSON.parse('{"__proto__": {"x": 1}}'), 'service_auction_buy'],
    [{listings: {}}, 'service_auction_buy'], [{listings: Array(21).fill({id: '1', version: '1', state: 'A'})}, 'service_auction_buy'],
    ...['0', '01', '', 9, null, '18446744073709551616', 'toString'].map(id => [{listings: [{id, version: '1', state: 'A'}]}, 'service_auction_buy']),
    [{listings: [{id: '9', state: 'SOLD'}]}, 'service_auction_buy'], [{orders: [{id: '9', version: '0', state: 'SOLD'}]}, 'service_auction_buy'],
    [{listings: [{id: '9', version: '5', state: 0}]}, 'service_auction_buy'], [{attachments: [{id: '9', version: '5', state: 'A', mailId: '0'}]}, 'service_auction_buy'],
    [{mails: [null]}, 'service_auction_buy'], [{mailsPruned: {ids: Array(17).fill('1'), more: false}}, 'service_auction_buy'],
    [{mailsPruned: {ids: ['1'], more: 0}}, 'service_auction_buy'], [{mailsPruned: {ids: ['x'], more: false}}, 'service_auction_buy'], [{mailsPruned: null}, 'service_auction_buy'],
    [{zeny: -1}, 'service_auction_buy'], [{zeny: '1'}, 'service_auction_buy'], [{gen: 1.5}, 'service_auction_buy'], [{gen: null}, 'service_auction_buy'],
  ];
  for (const [values, action] of bad) assert.equal(parseAuctionValues(values, action), null, JSON.stringify([values, action]));
  // A row applies by its own key/version: applying the same values twice adds no second mail or attachment.
  const raw = snapshot(), values = ACTIONS.find(a => a.action === 'service_auction_buy').values;
  applyAuctionValues(raw, structuredClone(values)); applyAuctionValues(raw, structuredClone(values));
  assert.deepEqual([raw.mail.filter(m => m.id === '30').length, raw.attachments.filter(a => a.id === '31').length], [1, 1]);
  assert.equal(applyAuctionValues(null, values), false); assert.equal(applyAuctionValues(raw, null), false);
});

// PK-W2 W-C-12: a pushed new-mail row is shown with no read, and an opening read begun before it cannot take it away.
test('pushed_mail_row_survives_an_opening_read_begun_before_it', async () => {
  let hold = null;
  const reads = [];
  const client = createAuctionClient({storage: storage(), uuid: () => uuidOf(1), fetcher: async url => {
    reads.push(url);
    if (hold) await hold.promise;
    return {ok: true, status: 200, json: async () => snapshot()};
  }});
  await client.refresh();
  const mail = {id: '77', sender_kind: 'SYSTEM', sender_name: '@auction', title: '@auction.sold', body: '{}', read: 0, starred: 0, createdAt: 1, protected: true};
  hold = Promise.withResolvers();
  const opening = client.refresh();
  await flush();
  assert.equal(client.acceptMailEvent({cid: 7, mid: '77', values: {mails: [mail], attachments: []}}), true);
  assert.ok(client.raw.mail.some(m => m.id === '77'), 'the pushed row is shown at once');
  hold.resolve(); await opening;
  assert.ok(client.raw.mail.some(m => m.id === '77'), 'the older read does not overwrite it');
  assert.equal(client.acceptMailEvent({cid: 7, mid: '77', values: {mails: [mail], attachments: []}}), false, 'the same row is applied once');
  assert.equal(reads.length, 2, 'the opening read and the read already in flight: no read for the push');
});
