// Product decision 2026-10-21: materials only; exercise the real contract, no transport stand-in.
import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
import {test} from 'node:test';
import {parsePools, cardSynthesisSnapshot, cardSynthesisPayload, tier1BulkSelection, parseCardSynthesisReceipt, cardSynthesisReadbackReady} from '../ops/ro-stack/dashboard/card-synthesis-contract.mjs';
const file = name => new URL('../ops/ro-stack/dashboard/' + name, import.meta.url);
const doc = JSON.parse(readFileSync(file('card-synthesis-pools.json'), 'utf8'));
const catalog = parsePools(doc);
const commandId = '11111111-2222-4333-8444-555555555555';
function snapshot(pool, batch, zeny = 0) {
  const p = catalog.pools[pool];
  return cardSynthesisSnapshot({charId: 9, accountId: 3, maxAgeMs: 5000, catalog,
    state: {charId: 9, accountId: 3, agentEnabled: true, controlOwner: 'SERVER_AGENT', ownershipState: 'SERVER_AGENT', revision: 40},
    live: {resident: true, accountId: 3, ageMs: 0, zeny, revision: 40, map: 'g8l_hub'},
    model: {character: {revision: 40, inventoryGeneration: 7}, inventory: [{inventoryIndex: 0, inventoryGeneration: 7, itemId: p.cards[0], amount: p.inputCount * batch, equipMask: 0,
      itemIdentity: {itemId: p.cards[0], bound: 0, expireTime: 0, equip: 0}}]}});
}
test('all pool copies and projections have no fee field', () => {
  assert.ok(catalog);
  for (const name of ['NORMAL', 'BOSS', 'MVP']) {
    assert.equal(Object.hasOwn(doc.pools[name], 'zenyCost'), false);
    assert.equal(Object.hasOwn(catalog.pools[name], 'zenyCost'), false);
  }
});
test('zero Zeny admits all tiers at batches 1 and 50 with exact materials', () => {
  for (const name of ['NORMAL', 'BOSS', 'MVP']) for (const batch of [1, 50]) {
    const s = snapshot(name, batch), p = catalog.pools[name];
    const lines = [{inventoryIndex: 0, itemId: p.cards[0], quantity: p.inputCount * batch}];
    assert.equal(cardSynthesisPayload(s, name, lines, s.services[0], commandId, batch).batchCount, batch);
    assert.throws(() => cardSynthesisPayload(s, name, [{...lines[0], quantity: lines[0].quantity - 1}], s.services[0], commandId, batch), /INPUT_COUNT/);
  }
});
test('bulk count depends on cards only, not balance, and does not project a fee', () => {
  for (const zeny of [0, 9999, 100000000]) {
    const plan = tier1BulkSelection(snapshot('NORMAL', 50, zeny));
    assert.equal(plan.groups, 50); assert.equal(plan.cards, 250); assert.equal(plan.reason, null);
    assert.equal(Object.hasOwn(plan, 'zenyCost'), false);
  }
});
test('free receipt keeps balance unchanged, no fee required; altered balance rejects', () => {
  const s = snapshot('NORMAL', 1), p = catalog.pools.NORMAL;
  const r = {commandId, npcName: s.services[0].npcName, targetMap: 'g8l_hub', operation: 'CARD_SYNTHESIS', pool: 'NORMAL', batchCount: 1, inputCount: 5,
    inputs: [{inventoryIndex: 0, itemId: p.cards[0], quantity: 5}], selection: 'EQUAL_CHANCE', poolSize: p.poolSize, upgrade: p.upgrade,
    results: [{itemId: p.cards[1], pool: 'NORMAL', upgraded: false}], zenyBefore: 0, zenyAfter: 0,
    inventoryGenerationBefore: 7, inventoryGenerationAfter: 8, resultingRevision: 41, status: 'CONFIRMED'};
  assert.ok(parseCardSynthesisReceipt(r));
  assert.equal(parseCardSynthesisReceipt({...r, zenyBefore: 1}), null);
  const pending = {...cardSynthesisPayload(s, 'NORMAL', r.inputs, s.services[0], commandId), charId: 9, accountId: 3};
  const after = {...s, revision: 41, inventoryGeneration: 8, inventory: [{itemId: p.cards[1], amount: 1}]};
  assert.equal(cardSynthesisReadbackReady(after, r, pending), true);
});
test('UI and preview cannot display, calculate, or reject a synthesis Zeny fee', () => {
  for (const name of ['card-synthesis-ui.mjs', 'card-synthesis-ui.css'])
    assert.doesNotMatch(readFileSync(file(name), 'utf8'), /zeny|Zeny|ZENY|card-synthesis-cost|card-synthesis-poor/);
  const preview = readFileSync(new URL('./card-synthesis-browser-fixture.mjs', import.meta.url), 'utf8');
  assert.doesNotMatch(preview, /zenyCost|ZENY_INSUFFICIENT|world\.zeny\s*-=/);
});
