// G8L-211 J-D3 S4 (g211-jd3-result-closure/PLAN.md §6; Native D04-SPEC §3–§4): the seven auction/mail actions complete from
// Native's terminal values (domain rows by key/version) and the live push (zeny/bag), with no automatic snapshot or record
// readback; the both-period comparison checks the values, and a compared entry frees its slot without raising the cap.
// Real auction client + real command bus (state-delta.js) + real command-result-push; fake timers; no Native/DB/runtime.
import assert from 'node:assert/strict';
import test from 'node:test';
import '../ops/ro-stack/dashboard/command-wait.mjs';
import {createAuctionClient} from '../ops/ro-stack/dashboard/auction-client.mjs';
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
  const calls = [], updates = []; let resyncs = 0, view = snapshot(), postReply = null;
  const client = createAuctionClient({storage: storage(), uuid: () => uuidOf(next++), characterLive, setTimer, clearTimer,
    update: value => updates.push(structuredClone(value)), resync: () => { resyncs += 1; },
    fetcher: async (url, options) => {
      calls.push({url, method: options?.method ?? 'GET'});
      if (options?.method === 'POST') return {ok: true, status: 202, json: async () => ({command: postReply ?? {commandId: JSON.parse(options.body).commandId, charId: 7, action: JSON.parse(options.body).action, status: 'QUEUED', reasonCode: null}})};
      return {ok: true, status: 200, json: async () => structuredClone(view)};
    }});
  const fire = ms => { for (const [id, t] of [...timers]) if (t.ms === ms) { timers.delete(id); t.fn(); } };
  const terminal = (c, commandId, extra = {}) => ({commandId, charId: 7, action: c.action, status: 'CONFIRMED', reasonCode: null,
    resultingRevision: 11, receipt: receiptOf(c, commandId), values: structuredClone(c.values), ...extra});
  return {bus, client, calls, updates, fire, terminal, resyncs: () => resyncs, reply: value => { postReply = value; },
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
        await push.wake({characterId: 7});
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
  }
  // values without the character side: one existing full re-entry at the deadline (Q1), then the old text; never CONFIRMED.
  {
    const h = rig();
    await h.client.refresh();
    const {result, commandId} = await h.send(buy);
    let done = false; result.then(() => { done = true; });
    h.bus.deliver({command: h.terminal(buy, commandId)}); await flush();
    h.fire(30_000); await flush();
    assert.equal(h.resyncs(), 1); assert.equal(done, false);
    assert.equal(h.updates.at(-1).state, 'AWAITING_READBACK', 'the existing checking text');
    h.fire(30_000); await flush(); assert.equal(h.resyncs(), 1, 'the re-entry is asked once');
    h.client.acceptLive?.(liveOf(900, 5));
    assert.equal((await result).state, 'CONFIRMED'); assert.equal(h.reads().length, 1);
  }
  // no terminal by the deadline: the same single re-entry, and the existing 結果確認中.
  {
    const h = rig();
    await h.client.refresh();
    const {result, commandId} = await h.send(buy);
    h.fire(30_000); await flush();
    assert.equal(h.resyncs(), 1); assert.equal(h.updates.at(-1).state, 'CHECKING');
    h.bus.deliver({command: h.terminal(buy, commandId)}); await flush();
    h.fire(30_000); await flush();
    assert.equal(h.resyncs(), 1, 'one re-entry per command, even when its values then wait too');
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
