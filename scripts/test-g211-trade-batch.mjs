// Several rows in one sell / store / take-out command (Native `inputs`, `batchMax`): what the page sends, what the server lets through, how the receipt is read.
import assert from 'node:assert/strict';
import {test} from 'node:test';
import {kafraBatchPayload, normalizeKafraPayload, parseKafraReceipt, receiptMatchesIntent, validateKafraSelection} from '../ops/ro-stack/dashboard/kafra-contract.mjs';
import {merchantSellInputs, merchantSellPayload, parseMerchantReceipt} from '../ops/ro-stack/dashboard/merchant-contract.mjs';
import {ReasonText} from '../ops/ro-stack/dashboard/reason-text.generated.mjs';
import {commandId, snapshot as storage} from './kafra-test-data.mjs';

const shopView = batchMax => {
  const sell = [0, 1, 2].map(i => ({inventoryIndex: i, itemId: 900 + i, amount: 5, unitPrice: 3, inventoryGeneration: 7}));
  return {charId: 9, available: true, consistent: true, revision: 4, map: 'g8l_hub', inventoryGeneration: 7, inventory: sell.map(row => ({...row})), shops: [{npcName: 'm', targetMap: 'g8l_hub', buy: [], sell}], ...(batchMax && {batchMax})};
};
test('sell: the page and the server build the same command, and only rows of the current bag pass', () => {
  const view = shopView(50), [shop] = view.shops, picks = shop.sell.map(row => ({row, quantity: 2})), sent = merchantSellPayload(view, shop, picks, commandId);
  assert.deepEqual(sent, {action: 'service_shop_sell', commandId, expectedRevision: 4, npcName: 'm', targetMap: 'g8l_hub', inventoryGeneration: 7, inputs: [0, 1, 2].map(i => ({inventoryIndex: i, itemId: 900 + i, quantity: 2}))});
  const {action, commandId: id, expectedRevision, ...payload} = sent; assert.deepEqual([action, id], ['service_shop_sell', commandId]);
  assert.deepEqual(merchantSellInputs(shopView(50), sent, expectedRevision), payload);
  const bad = (change, over = view) => assert.throws(() => merchantSellInputs(over, {...sent, ...change}, 4));
  bad({inputs: [sent.inputs[0], sent.inputs[0]]}); bad({inputs: [sent.inputs[0]]}); bad({inputs: [sent.inputs[0], {...sent.inputs[1], quantity: 6}]}); bad({inputs: [sent.inputs[0], {...sent.inputs[1], itemId: 1}]});
  bad({inputs: 'x'}); bad({inventoryGeneration: 6}); bad({npcName: 'other'}); assert.throws(() => merchantSellInputs(view, sent, 3));
  bad({}, shopView()); bad({}, shopView(2)); // a server without it, or with a smaller limit
});
test('sell: the receipt of several rows', () => {
  const receipt = {commandId, operation: 'SELL', status: 'CONFIRMED', npcName: 'm', targetMap: 'g8l_hub', lines: [[0, 900, 2, 3], [1, 901, 2, 3]], totalAmount: 12, zenyBefore: 1, zenyAfter: 13, inventoryGenerationBefore: 7, inventoryGenerationAfter: 8, resultingRevision: 5};
  assert.ok(parseMerchantReceipt(receipt)); for (const lines of [[], [[0, 900, 2]], [[0, 0, 2, 3]], 'x']) assert.equal(parseMerchantReceipt({...receipt, lines}), null);
  assert.equal(parseMerchantReceipt({...receipt, operation: 'BUY'}), null);
});

const box = batchMax => { const view = storage(); if (batchMax) view.service.batchMax = batchMax; return view; };
test('store and take out: same command on both sides, one storage, the server re-checks every row', () => {
  for (const [operation, rows, index] of [['DEPOSIT', 'inventory', 'inventoryIndex'], ['WITHDRAW', 'storage', 'storageIndex']]) {
    const view = box(50), sent = kafraBatchPayload(view, view[rows].map(row => ({row, quantity: 1})), operation, commandId);
    assert.deepEqual(sent.inputs, view[rows].map(row => ({[index]: row[index], itemId: 501, quantity: 1}))); assert.ok(!('itemId' in sent) && !('itemIdentity' in sent));
    validateKafraSelection(box(50), sent); assert.throws(() => validateKafraSelection(box(), sent), /STALE/);
    for (const change of [{inventoryGeneration: 9}, {storageGeneration: 29}, {expectedRevision: 19}, {inputs: [sent.inputs[0], {...sent.inputs[1], quantity: 9}]}, {inputs: [sent.inputs[0], sent.inputs[0]]}, {inputs: [sent.inputs[0]]}, {itemId: 501}])
      assert.throws(() => validateKafraSelection(box(50), {...sent, ...change}), undefined, JSON.stringify(change));
    assert.throws(() => normalizeKafraPayload({...sent, [index]: 1}, 8, 7)); assert.throws(() => normalizeKafraPayload(sent, 9, 7), undefined, 'another account');
  }
});
test('store: a receipt that stopped on the way fits only the rows asked for, in their order', () => {
  const view = box(50), intent = kafraBatchPayload(view, view.inventory.map(row => ({row, quantity: 1})), 'DEPOSIT', commandId);
  const receipt = {commandId, accountId: 8, charId: 7, storId: 0, operation: 'DEPOSIT', outcome: 'CONFIRMED', reason: 'OK', lines: [[0, 501, 1]], stoppedAt: {index: 4, itemId: 501, reason: 'STORAGE_FULL'},
    inventoryGenerationBefore: 10, inventoryGenerationAfter: 11, storageGenerationBefore: 30, storageGenerationAfter: 31, usedSlotsBefore: 2, usedSlotsAfter: 3, capacityBefore: 600, capacityAfter: 600, zenyBefore: 1, zenyAfter: 1, storageTicketsBefore: 0, storageTicketsAfter: 0, resultingRevision: 21};
  const fits = change => { const row = parseKafraReceipt({...receipt, ...change}); return Boolean(row && receiptMatchesIntent(row, intent)); };
  assert.ok(fits({})); assert.ok(fits({lines: [[0, 501, 1], [4, 501, 1]], stoppedAt: null}));
  for (const change of [{stoppedAt: null}, {stoppedAt: {index: 0, itemId: 501, reason: 'X'}}, {lines: [[4, 501, 1]]}, {lines: [[0, 501, 2]]}, {lines: []}, {operation: 'WITHDRAW'}, {charId: 1}, {resultingRevision: 20}]) assert.ok(!fits(change), JSON.stringify(change));
});
test('every reason Native can stop at has a sentence', () => {
  for (const code of ['ITEM_LOCKED', 'STORAGE_FULL', 'STORAGE_STACK_FULL', 'STORAGE_ITEM_REJECTED', 'STORAGE_EQUIPPED_ITEM_REJECTED', 'INVENTORY_CAPACITY_REJECTED', 'INVENTORY_IDENTITY_MISMATCH', 'STORAGE_IDENTITY_MISMATCH'])
    assert.match(ReasonText.known(code, ['kafra', 'base']) ?? '', /[\u4e00-\u9fff]/, code);
  assert.match(ReasonText.known('ITEM_LOCKED', 'item'), /上鎖/);
});
