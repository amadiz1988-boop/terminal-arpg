import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import path from 'node:path';
import { spawnSync } from 'node:child_process';
import { AUCTION_ACTIONS, auctionCommandRequest, parseAuctionReceipt, auctionCompletion, auctionMailText } from '../ops/ro-stack/dashboard/auction-contract.mjs';
import { auctionReadQuery, decodeAuctionRows, auctionItemPresentation } from '../ops/ro-stack/auction-read-model.mjs';

const id = '00000000-0000-4000-8000-000000000001';
const id2 = '00000000-0000-4000-8000-000000000002';
const account = { accountId: 1, characterId: 10 };
const nativeRoot = process.env.G8L_AUCTION_NATIVE_ROOT;
const buy = { action: 'service_auction_buy', commandId: id, expectedRevision: 5, listingId: 4, listingVersion: 2, expectedTotal: 1000 };
const expected = { commandId: id, action: buy.action, accountId: 1, charId: 10 };
const op = { intentId: id, kind: 'AUCTION_BUY', outcome: 'CONFIRMED', reason: null, params: { total: 1000 },
  itemId: 0, itemAmountBefore: 0, itemAmountAfter: 0, zenyBefore: 5000, zenyAfter: 4000, resultId: null };
const receipt = { ...expected, operation: 'AUCTION_BUY', outcome: 'CONFIRMED', status: 'CONFIRMED', ops: [op],
  resultingRevision: 6, inventoryGenerationBefore: 4, inventoryGenerationAfter: 4 };
const command = { commandId: id, action: buy.action, charId: 10, status: 'CONFIRMED', resultingRevision: 6 };
const snapshot = { consistent: true, accountId: 1, charId: 10, revision: 6, inventoryGeneration: 4, zeny: 4000 };

test('all seven payload shapes match the actual Native command contract', () => {
  assert.ok(nativeRoot, 'set G8L_AUCTION_NATIVE_ROOT to the auction source checkout');
  const native = JSON.parse(readFileSync(path.join(nativeRoot, 'conf/persistent_agent_commands.json')));
  for (const [action, fields] of Object.entries(AUCTION_ACTIONS)) {
    const source = native.commands.find((row) => row.action === action);
    assert.ok(source?.strictUnknownFields);
    assert.deepEqual(['accountId', 'charId', ...fields].sort(), Object.keys(source.payload.required).sort());
  }
});

test('request identity comes only from session; no added authority fields', () => {
  const result = auctionCommandRequest(account, buy);
  assert.equal(result.payload.accountId, 1);
  assert.equal(result.payload.charId, 10);
  for (const field of ['accountId', 'charId', 'zeny', 'outcome', 'attachment'])
    assert.throws(() => auctionCommandRequest(account, { ...buy, [field]: 99 }));
  assert.throws(() => auctionCommandRequest(null, buy));
  assert.throws(() => auctionCommandRequest(account, { ...buy, action: '__proto__' }));
  assert.throws(() => auctionCommandRequest(account, { ...buy, expectedTotal: Number.MAX_SAFE_INTEGER + 1 }));
});

test('inventory unique id stays exact and attachments cannot be duplicated', () => {
  const listing = { action: 'service_auction_list', commandId: id, expectedRevision: 5, itemId: 1201, quantity: 1,
    inventoryIndex: 0, inventoryGeneration: 4, itemIdentity: { itemId: 1201, uniqueId: '18446744073709551615' }, unitPrice: 1000, expectedFee: 5000 };
  assert.equal(auctionCommandRequest(account, listing).payload.itemIdentity.uniqueId, '18446744073709551615');
  assert.throws(() => auctionCommandRequest(account, { ...listing, itemIdentity: { ...listing.itemIdentity, uniqueId: 9007199254740992 } }));
  const claim = { action: 'service_mail_claim', commandId: id, expectedRevision: 5,
    attachments: [{ attachmentId: 1, version: 1, claimId: id2 }] };
  assert.equal(auctionCommandRequest(account, claim).payload.attachments.length, 1);
  assert.throws(() => auctionCommandRequest(account, { ...claim, attachments: [...claim.attachments, ...claim.attachments] }));
  assert.throws(() => auctionCommandRequest(account, { ...claim, attachments: [{ ...claim.attachments[0], amount: 999 }] }));
  assert.throws(() => auctionCommandRequest(account, { ...claim, attachments: Array(21).fill(claim.attachments[0]) }));
});

test('queued, wrong owner, stale readback and malformed confirmed receipt never become success', () => {
  assert.equal(parseAuctionReceipt(receipt, expected), receipt);
  assert.equal(auctionCompletion(command, receipt, snapshot), 'CONFIRMED');
  assert.equal(auctionCompletion({ ...command, status: 'QUEUED' }, receipt, snapshot), 'AWAITING_READBACK');
  assert.equal(auctionCompletion(command, receipt, { ...snapshot, revision: 5 }), 'AWAITING_READBACK');
  assert.equal(auctionCompletion(command, receipt, { ...snapshot, charId: 11 }), 'AWAITING_READBACK');
  assert.equal(auctionCompletion(command, receipt, { ...snapshot, zeny: 5000 }), 'AWAITING_READBACK');
  assert.equal(parseAuctionReceipt(receipt, { ...expected, accountId: 2 }), null);
  assert.equal(parseAuctionReceipt({ ...receipt, ops: [] }, expected), null);
  assert.equal(parseAuctionReceipt({ ...receipt, ops: [{ ...op, zenyAfter: null }] }, expected), null);
  assert.equal(auctionCompletion({ status: 202 }, null, snapshot), 'PENDING');
});

test('partial mail results retain prior confirmations; uncertainty never retries', () => {
  const partial = { ...receipt, action: 'service_mail_claim', operation: 'MAIL_CLAIM', status: 'REJECTED', outcome: 'REJECTED',
    ops: [{ ...op, kind: 'MAIL_CLAIM' }, { ...op, kind: 'MAIL_CLAIM', intentId: id2, outcome: 'REJECTED', zenyAfter: null }] };
  const parsed = parseAuctionReceipt(partial, { ...expected, action: 'service_mail_claim' });
  assert.equal(parsed.ops[0].outcome, 'CONFIRMED');
  assert.equal(auctionCompletion({ ...command, action: partial.action }, parsed, snapshot), 'REJECTED');
  assert.equal(auctionCompletion({ ...command, action: partial.action }, { ...parsed, outcome: 'UNCERTAIN' }, snapshot), 'UNCERTAIN');
});

test('cancel receipt requires owner-context parse and a separate record readback', () => {
  const cancel = { schema: 'g8l-auction-close-v1', action: 'auction_cancel', commandId: id, charId: 10, targetId: 4, outcome: 'CONFIRMED' };
  assert.equal(parseAuctionReceipt(cancel, { ...expected, action: 'auction_cancel' }), cancel);
  assert.equal(auctionCompletion({ ...command, action: cancel.action }, cancel, snapshot), 'AWAITING_RECORD_READBACK');
  assert.equal(parseAuctionReceipt(cancel, { ...expected, charId: 11, action: 'auction_cancel' }), null);
});

test('all system templates show supplied amounts and preserve player text literally', () => {
  const body = { nameid: 4001, amount: 2, total: 1000, tax: 30, net: 970, payment: 1000, zeny: 22, listingFee: 5000 };
  for (const code of ['bought', 'sold', 'order_filled', 'order_sold', 'order_refund', 'listing_returned', 'listing_expired', 'order_expired']) {
    const text = auctionMailText({ sender_kind: 'SYSTEM', title: `@auction.${code}`, body: JSON.stringify(body) });
    assert.ok(text.body && text.available !== false, code);
  }
  assert.match(auctionMailText({ sender_kind: 'SYSTEM', title: '@auction.sold', body }).body, /970/);
  assert.equal(auctionMailText({ sender_kind: 'SYSTEM', title: '@auction.sold', body: '{}' }).available, false);
  assert.equal(auctionMailText({ sender_kind: 'SYSTEM', title: '@auction.unknown', body }).available, false);
  assert.equal(auctionMailText({ sender_kind: 'PLAYER', title: '<img>', body: '<script>text</script>' }).body, '<script>text</script>');
});

test('actual SELECTs on an isolated database enforce privacy, newest first and exact uint64 strings', () => {
  const plans = ['market', 'myListings', 'orders', 'myOrders', 'mail', 'attachments', 'mailSummary']
    .map((section) => auctionReadQuery(account, section, { now: 100 }));
  plans.push(auctionReadQuery({ accountId: 2, characterId: 10 }, 'mail', { now: 100 }));
  plans.push(auctionReadQuery(account, 'market', { now: 100, itemId: 1201 }));
  plans.push(auctionReadQuery(account, 'market', { now: 100, itemIds: [1201], refineMin: 7, cardIds: [4035], freeSlot: true, slotCounts: {1201:4} }));
  plans.push(auctionReadQuery(account, 'market', { now: 100, noCard: true }));
  plans.push(auctionReadQuery(account, 'market', { now: 100, sortBy: 'low' }));
  const code = String.raw`
import sqlite3,json,sys
p=json.load(sys.stdin); c=sqlite3.connect(':memory:')
c.executescript('''
CREATE TABLE char(char_id INTEGER,account_id INTEGER); INSERT INTO char VALUES(10,1),(20,2);
CREATE TABLE g8l_auction_item_hold(unique_id TEXT); INSERT INTO g8l_auction_item_hold VALUES('18446744073709551615');
CREATE TABLE g8l_auction_listing(listing_id INTEGER,seller_account_id INTEGER,seller_char_id INTEGER,seller_name TEXT,nameid INTEGER,amount INTEGER,refine INTEGER,unique_id TEXT,item_json TEXT,unit_price INTEGER,total_price INTEGER,state TEXT,version INTEGER,created_at INTEGER,expires_at INTEGER);
INSERT INTO g8l_auction_listing VALUES(1,1,10,'one',1201,1,0,'18446744073709551615','{}',100,100,'ACTIVE',2,10,200),(2,2,20,'two',4001,1,0,'0','{}',200,200,'ACTIVE',2,11,200),(3,2,20,'closed',4001,1,0,'0','{}',200,200,'SOLD',2,12,200),(4,2,20,'expired',4001,1,0,'0','{}',200,200,'ACTIVE',2,13,99);
CREATE TABLE g8l_auction_order(order_id INTEGER,buyer_account_id INTEGER,buyer_char_id INTEGER,buyer_name TEXT,nameid INTEGER,category TEXT,unit_price INTEGER,quantity_total INTEGER,quantity_filled INTEGER,quantity_reserved INTEGER,deposit_remaining INTEGER,state TEXT,version INTEGER,created_at INTEGER,expires_at INTEGER);
UPDATE g8l_auction_listing SET refine=7,item_json='{"cards":[4035,4106,4006,0]}' WHERE listing_id=1;
INSERT INTO g8l_auction_order VALUES(1,1,10,'one',4001,'CARD',100,2,0,0,206,'ACTIVE',1,11,200),(2,2,20,'two',4001,'CARD',100,2,1,0,103,'ACTIVE',2,12,200);
CREATE TABLE g8l_mail(mail_id INTEGER,dest_char_id INTEGER,sender_kind TEXT,sender_name TEXT,title TEXT,body TEXT,is_read INTEGER,is_starred INTEGER,created_at INTEGER);
INSERT INTO g8l_mail VALUES(1,10,'PLAYER','one','mine','text',0,0,10),(2,20,'PLAYER','two','secret','private',0,0,11);
CREATE TABLE g8l_mail_attachment(attachment_id INTEGER,mail_id INTEGER,kind TEXT,nameid INTEGER,amount INTEGER,unique_id TEXT,item_json TEXT,zeny INTEGER,state TEXT,version INTEGER);
INSERT INTO g8l_mail_attachment VALUES(1,1,'ITEM',1201,1,'18446744073709551615','{}',0,'UNCLAIMED',1),(2,2,'ZENY',0,0,'0',NULL,999,'UNCLAIMED',1);
''')
print(json.dumps([[row[0] for row in c.execute(q)] for q in p]))
`;
  const run = spawnSync('python', ['-c', code], { input: JSON.stringify(plans), encoding: 'utf8' });
  assert.equal(run.status, 0, run.stderr);
  const results = JSON.parse(run.stdout).map((rows) => decodeAuctionRows(rows.join('\n')));
  assert.deepEqual(results[0].map((row) => row.id), ['2', '1']);
  assert.equal(results[0][1].uniqueId, '18446744073709551615');
  assert.equal(results[0][1].frozen, 1);
  assert.equal(results[1].length, 1);
  assert.deepEqual(results[2].map((row) => row.id), ['2', '1']);
  assert.equal(results[2][0].depositRemaining, undefined);
  assert.equal(results[3][0].depositRemaining, 206);
  assert.deepEqual(results[4].map((row) => row.title), ['mine']);
  assert.equal(results[5].length, 1);
  assert.equal(results[6][0].unread, 1);
  assert.equal(results[7].length, 0);
  assert.deepEqual(results[8].map((row) => row.itemId), [1201]);
  assert.deepEqual(results[9].map((row) => row.id), ['1']);
  assert.deepEqual(results[10].map((row) => row.id), ['2']);
  assert.deepEqual(results[11].map((row) => row.id), ['1', '2']);
  assert.throws(() => auctionReadQuery(account, 'market', { itemId: '1 OR 1=1' }));
  assert.throws(() => auctionReadQuery(account, 'market', { limit: 1000 }));
  assert.throws(() => decodeAuctionRows('not-json'));
});

test('mixed three/four cards keep each full central description without guessing combined effects', () => {
  const item = auctionItemPresentation(1202, { cards: [4035, 4106, 4006, 4035], refine: 7 });
  assert.equal(item.slots, 4);
  assert.equal(item.cards.length, 4);
  assert.match(item.cards[0].effect, /20%/);
  assert.match(item.cards[1].effect, /命中率\+20/);
  assert.match(item.cards[2].effect, /LUK\+1/);
  assert.equal(item.cards[0].effect, item.cards[3].effect);
  assert.match(auctionItemPresentation(4035).effect, /系列: 卡片/);
  assert.equal(auctionItemPresentation(999999999).description, '【資料不足，無法確認】');
});
