// G8L-211 W2-B: Kafra transaction controller per 指令結果推送合約 v0.4 §8.3 (F8, F18). The POST response is the first row,
// PENDING rows read nothing, every settled result reads /api/kafra exactly once, GET command is never called by a push flow.
// Rows are what W2-A sends: the raw receipt without the four slot arrays (rx), classified only by status + reasonCode.
import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { runInNewContext } from 'node:vm';
import { kafraCommandPayload } from '../ops/ro-stack/dashboard/kafra-contract.mjs';
import { KafraController } from '../ops/ro-stack/dashboard/kafra-ui.mjs';
import { snapshot, commandId, syntheticTransfer } from './kafra-test-data.mjs';

const vmContext = { setTimeout, clearTimeout };
vmContext.globalThis = vmContext;
runInNewContext(readFileSync(new URL('../ops/ro-stack/dashboard/state-delta.js', import.meta.url), 'utf8'), vmContext);
const flush = async (n = 4) => { for (let i = 0; i < n; i += 1) await new Promise((resolve) => setImmediate(resolve)); };
const OMIT = ['inventoryBefore', 'inventoryAfter', 'storageBefore', 'storageAfter', 'reconciliation'];
// buildCommandView (W2-A) for a Kafra row: raw receipt minus the omitted keys, rx names them.
function view(intent, status, reasonCode, receipt, resultingRevision = null) {
  const stripped = receipt ? Object.fromEntries(Object.entries(receipt).filter(([k]) => !OMIT.includes(k))) : null;
  return { commandId: intent.commandId, charId: intent.charId, action: intent.action, status, reasonCode,
    expectedRevision: intent.expectedRevision, resultingRevision, confirmedAt: status === 'ACCEPTED' ? null : 1,
    receipt: stripped, ...(stripped ? { rx: [...OMIT] } : {}) };
}
// Native writes outcome "UNCERTAIN" into the receipt while saving (persistent_agent.cpp:6260/6292): rule A1 test material.
const progressReceipt = (intent, reason) => ({ commandId: intent.commandId, operation: 'DEPOSIT', accountId: intent.accountId,
  charId: intent.charId, storId: 0, outcome: 'UNCERTAIN', reason });
function harness() {
  const before = snapshot();
  const intent = kafraCommandPayload(before, before.inventory[1], 'DEPOSIT', 2, commandId);
  const { after, receipt } = syntheticTransfer(before, intent);
  const store = new Map(), counts = { kafra: 0, commandGet: 0, post: 0 };
  let current = before;
  const bus = vmContext.StateDelta.createCommandBus();
  const storage = { getItem: (k) => store.get(k) ?? null, setItem: (k, v) => store.set(k, v), removeItem: (k) => store.delete(k) };
  const request = async (path, options) => {
    if (path === '/api/kafra') { counts.kafra += 1; return structuredClone(current); }
    if (options?.method === 'POST') { counts.post += 1; const body = JSON.parse(options.body);
      return { command: view({ ...intent, ...body }, 'QUEUED', null, null) }; }
    if (path.includes('/ownership/commands/')) { counts.commandGet += 1; return { command: view(intent, 'ACCEPTED', null, null) }; }
    throw new Error(`unexpected ${path}`);
  };
  const states = [];
  const c = new KafraController({ request, results: bus, storage, newId: () => commandId,
    update: (state, _snapshot, detail) => states.push([state, detail]) });
  c.snapshot = before;
  const push = async (status, reasonCode, r, rev) => { bus.deliver({ command: view(intent, status, reasonCode, r, rev) }); await flush(); };
  return { c, bus, intent, receipt, after, counts, states, store, push, confirm: () => { current = after; } };
}

test('F8: EXECUTING → SAVE_PENDING → CONFIRMED ends CONFIRMED with /api/kafra once and GET command 0 times', async () => {
  const h = harness();
  const submitted = h.c.submit(h.c.snapshot.inventory[1], 'DEPOSIT', 2);
  await flush();
  await h.push('ACCEPTED', 'STORAGE_EXECUTING', progressReceipt(h.intent, 'STORAGE_EXECUTING'));
  assert.equal(h.c.state, 'WAITING_CONFIRMATION');
  await h.push('ACCEPTED', 'STORAGE_SAVE_PENDING', progressReceipt(h.intent, 'STORAGE_SAVE_PENDING'));
  assert.equal(h.c.state, 'WAITING_CONFIRMATION', 'a PROGRESS reason is not an unknown result (rule A1)');
  assert.equal(h.counts.kafra, 0, 'PENDING rows read nothing');
  h.confirm();
  await h.push('CONFIRMED', null, h.receipt, h.receipt.resultingRevision);
  assert.equal(await submitted, true);
  assert.equal(h.c.state, 'CONFIRMED');
  assert.equal(h.counts.kafra, 1);
  assert.equal(h.counts.commandGet, 0);
  assert.equal(h.c.pending, null);
  assert.equal(h.store.size, 0);
});

test('§8.3-2: UNCERTAIN stops, then a later CONFIRMED (K1) turns the screen CONFIRMED; /api/kafra 2 times in total', async () => {
  const h = harness();
  const submitted = h.c.submit(h.c.snapshot.inventory[1], 'DEPOSIT', 2);
  await flush();
  await h.push('ACCEPTED', 'STORAGE_RESULT_UNKNOWN', progressReceipt(h.intent, 'STORAGE_RESULT_UNKNOWN'));
  await submitted;
  assert.equal(h.c.state, 'UNCERTAIN');
  assert.equal(h.c.detail, '結果未定，勿重送');
  assert.equal(h.counts.kafra, 1);
  h.confirm();
  await h.push('CONFIRMED', null, h.receipt, h.receipt.resultingRevision);
  assert.equal(h.c.state, 'CONFIRMED');
  assert.equal(h.counts.kafra, 2);
  assert.equal(h.counts.commandGet, 0);
});

test('m2 / F15: REJECTED retains authority without readback and clears the pending transfer', async () => {
  const h = harness();
  const submitted = h.c.submit(h.c.snapshot.inventory[1], 'DEPOSIT', 2);
  await flush();
  await h.push('REJECTED', 'STORAGE_FULL', null);
  await submitted;
  assert.equal(h.c.state, 'REJECTED');
  assert.equal(h.c.detail, 'STORAGE_FULL');
  assert.equal(h.counts.kafra, 0);
  assert.deepEqual(h.c.snapshot, snapshot());
  assert.equal(h.c.pending, null);
  assert.equal(h.store.size, 0);
});

test('F18: UNCERTAIN then UNKNOWN_CLOSED clears the pending transfer (storage too); a new transfer can be sent; reload does not resume', async () => {
  const h = harness();
  const submitted = h.c.submit(h.c.snapshot.inventory[1], 'DEPOSIT', 2);
  await flush();
  await h.push('ACCEPTED', 'STORAGE_RESULT_UNKNOWN', progressReceipt(h.intent, 'STORAGE_RESULT_UNKNOWN'));
  await submitted;
  assert.equal(h.c.state, 'UNCERTAIN');
  await h.push('CANCELLED', 'STORAGE_RESULT_UNKNOWN', null);
  assert.equal(h.counts.kafra, 2);
  assert.equal(h.c.pending, null);
  assert.equal(h.store.size, 0, 'sessionStorage pending removed');
  assert.notEqual(h.c.state, 'UNCERTAIN', 'submit() is blocked while UNCERTAIN');
  assert.equal(h.c.state, 'CLOSED');
  assert.equal(h.c.detail, '結果未定（已結案），請以目前的背包、倉庫與金錢為準');
  const again = h.c.submit(h.c.snapshot.inventory[1], 'DEPOSIT', 1);
  await flush();
  assert.equal(h.counts.post, 2, 'the tab is not locked');
  h.c.pending = null; void again;
  const reload = new KafraController({ request: async () => ({ ...snapshot() }), storage: { getItem: () => null }, update: () => {} });
  await reload.open();
  assert.equal(reload.state, 'READY');
});

test('the stripped receipt (no slot arrays) still verifies the two touched slots, and a wrong slot fails closed', async () => {
  const { parseKafraReceipt, kafraReadbackReady } = await import('../ops/ro-stack/dashboard/kafra-contract.mjs');
  const h = harness();
  const stripped = view(h.intent, 'CONFIRMED', null, h.receipt).receipt;
  assert.ok(parseKafraReceipt(stripped));
  assert.equal(kafraReadbackReady(h.after, stripped, h.intent), true);
  const moved = structuredClone(h.after);
  moved.storage.find((row) => row.storageIndex === stripped.destinationIndex).amount += 1;
  assert.equal(kafraReadbackReady(moved, stripped, h.intent), false);
  assert.equal(parseKafraReceipt({ ...stripped, inventoryAfter: [] }), null, 'arrays are all present or all absent');
});
