// G8L-211 PK-W2 (W-C-15): a CONFIRMED storage result that carries Native's changed slots is applied as pushed (0 GET);
// without them (older Native, rt:1, values over the cap) or with values that are not this character's / not newer, the
// window reads /api/kafra exactly once, as before. Real KafraController, fake fetch, no timers, no network.
import assert from 'node:assert/strict';
import test from 'node:test';
import {snapshot as kafraFixture, syntheticTransfer} from './kafra-test-data.mjs';
const base = new URL('../ops/ro-stack/dashboard/', import.meta.url);
const {KafraController} = await import(new URL('kafra-ui.mjs', base));
const {applyKafraValues} = await import(new URL('kafra-contract.mjs', base));
const flush = async () => { for (let i = 0; i < 20; i++) await new Promise(resolve => setImmediate(resolve)); };
const reply = data => ({ok: true, status: 200, json: async () => data});
const id = '12345678-1234-4234-8234-123456789abc';

// The Native contract (persistent_agent_notify.cpp, STORAGE rule): the slots whose after cell differs from the before
// cell, emptied ones as amount 0; the arrays themselves never leave the DB.
function nativeValues(receipt) {
  const side = (name, index) => receipt[name + 'After'].flatMap((cell, i) =>
    JSON.stringify(cell) === JSON.stringify(receipt[name + 'Before'][i]) ? [] :
      [cell?.amount > 0 ? {[index]: i, amount: cell.amount, itemId: cell.itemIdentity.itemId, itemIdentity: cell.itemIdentity} : {[index]: i, amount: 0}]);
  return {accountId: receipt.accountId, charId: receipt.charId, storId: receipt.storId, revision: receipt.resultingRevision,
    inventoryGeneration: receipt.inventoryGenerationAfter, storageGeneration: receipt.storageGenerationAfter,
    inventory: side('inventory', 'inventoryIndex'), storage: side('storage', 'storageIndex')};
}
const pushed = receipt => Object.fromEntries(Object.entries(receipt).filter(([k]) => !/^(inventory|storage)(Before|After)$/.test(k)));
const rows = (list, index) => list.map(r => [r[index], r.amount, r.itemIdentity.refine]).sort((a, b) => a[0] - b[0]);

function rig(values) {
  const saved = {fetch: globalThis.fetch}, requests = [], kept = new Map();
  const initial = kafraFixture();
  let after;
  globalThis.fetch = async (url, options = {}) => {
    requests.push({url, method: options.method ?? 'GET'});
    if (options.method === 'POST') {
      const intent = JSON.parse(options.body), t = syntheticTransfer(initial, intent);
      after = t.after;
      const command = {commandId: id, charId: 7, action: intent.action, status: 'CONFIRMED',
        resultingRevision: t.receipt.resultingRevision, receipt: pushed(t.receipt)};
      const v = values(nativeValues(t.receipt));
      if (v !== undefined) command.values = v;
      return reply({command});
    }
    if (url === '/api/kafra') return reply(after);
    return new Promise(() => {});
  };
  const storage = {getItem: k => kept.get(k) ?? null, setItem: (k, v) => kept.set(k, v), removeItem: k => kept.delete(k)};
  const controller = new KafraController({storage, results: null});
  controller.newId = () => id; controller.snapshot = initial;
  return {controller, requests, initial, get after() { return after; }, restore() { Object.assign(globalThis, saved); }};
}

test('W-C-15 CONFIRMED with Native values: applied as pushed, no GET, screen equals the authoritative after state', {timeout: 10_000}, async () => {
  for (const [label, row, operation] of [['deposit', 'inventory', 'DEPOSIT'], ['withdraw', 'storage', 'WITHDRAW']]) {
    const h = rig(v => v);
    try {
      const source = h.initial[row][1];
      await h.controller.submit(source, operation, operation === 'DEPOSIT' ? 2 : source.amount); await flush();
      assert.deepEqual(h.requests.map(r => r.method), ['POST'], `${label}: the values replace the readback`);
      assert.equal(h.controller.state, 'CONFIRMED', `${label}: confirmed from the pushed values`);
      const s = h.controller.snapshot;
      assert.deepEqual(rows(s.inventory, 'inventoryIndex'), rows(h.after.inventory, 'inventoryIndex'), `${label}: bag`);
      assert.deepEqual(rows(s.storage, 'storageIndex'), rows(h.after.storage, 'storageIndex'), `${label}: storage`);
      assert.deepEqual([s.revision, s.inventoryGeneration, s.storageGeneration, s.usedSlots],
        [h.after.revision, h.after.inventoryGeneration, h.after.storageGeneration, h.after.usedSlots], `${label}: versions`);
      assert.ok(s.inventory.every(r => r.inventoryGeneration === s.inventoryGeneration), `${label}: every bag row is selectable again`);
    } finally { h.restore(); }
  }
});

for (const [label, values] of [
  ['older Native: no values', () => undefined],
  ['values of another character', v => ({...v, charId: 99})],
  ['values of another account', v => ({...v, accountId: 99})],
  ['values not newer than the screen (old revision)', v => ({...v, revision: 20})],
  ['bag generation older than the screen', v => ({...v, inventoryGeneration: 9})],
  ['storage generation older than the screen', v => ({...v, storageGeneration: 29})],
  ['malformed slot', v => ({...v, storage: [{storageIndex: 1, amount: 5, itemId: 501}]})],
]) test(`W-C-15 ${label}: the window reads /api/kafra exactly once`, {timeout: 10_000}, async () => {
  const h = rig(values);
  try {
    await h.controller.submit(h.initial.inventory[1], 'DEPOSIT', 2); await flush();
    assert.deepEqual(h.requests.map(r => r.url === '/api/kafra' ? 'GET' : r.method), ['POST', 'GET'], 'one opening-style read');
    assert.equal(h.controller.state, 'CONFIRMED');
    assert.equal(h.controller.snapshot.revision, h.after.revision, 'the read, not the rejected values, is what is shown');
  } finally { h.restore(); }
});

test('W-C-15 applyKafraValues: the same result twice applies once; never mutates the shown snapshot', () => {
  const initial = kafraFixture();
  const {receipt} = syntheticTransfer(initial, {action: 'service_storage_deposit', commandId: id, accountId: 8, charId: 7,
    inventoryIndex: 4, itemId: 501, quantity: 2, itemIdentity: initial.inventory[1].itemIdentity});
  const v = nativeValues(receipt), frozen = JSON.stringify(initial);
  const once = applyKafraValues(initial, v, {charId: 7, accountId: 8});
  assert.ok(once && once.revision === 21);
  assert.equal(JSON.stringify(initial), frozen, 'input untouched');
  assert.equal(applyKafraValues(once, v, {charId: 7, accountId: 8}), null, 'a repeated result is not applied again');
  assert.equal(applyKafraValues(initial, v, {charId: 99, accountId: 8}), null, 'another intent owner');
  assert.equal(applyKafraValues(initial, {...v, storId: 1}, {charId: 7, accountId: 8}), null, 'another storage');
  assert.equal(applyKafraValues({...initial, consistent: false}, v, {charId: 7, accountId: 8}), null, 'no consistent base');
  for (const bad of [null, undefined, 0, '', false, 'toString', {}, {__proto__: null}, {constructor: 1}])
    assert.equal(applyKafraValues(initial, bad, {charId: 7, accountId: 8}), null, `input ${typeof bad === "object" && bad ? JSON.stringify(Object.keys(bad)) : String(bad)}`);
});
