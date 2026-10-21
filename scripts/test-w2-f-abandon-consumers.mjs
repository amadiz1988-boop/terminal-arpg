import test from 'node:test';
import assert from 'node:assert/strict';
import {KafraController} from '../ops/ro-stack/dashboard/kafra-ui.mjs';
import {MerchantController} from '../ops/ro-stack/dashboard/merchant-ui.mjs';
import {RefineController} from '../ops/ro-stack/dashboard/refine-session.mjs';
import {CardSynthesisController} from '../ops/ro-stack/dashboard/card-synthesis-session.mjs';
import {createGachaClient} from '../ops/ro-stack/dashboard/poc/gacha-v1/gacha-client.mjs';
import {createCommandGate, commandWriteGrant, serverCommandGrant, assertCommandGrant} from '../ops/ro-stack/command-gate.mjs';
import '../ops/ro-stack/dashboard/state-delta.js';

const id = '10000000-0000-4000-8000-000000000054';
const terminal = {commandId: id, charId: 7, action: 'abandon', status: 'ABANDONED', reasonCode: 'COMMAND_NOT_DELIVERED',
  expectedRevision: 0, resultingRevision: null, receipt: null, confirmedAt: 42};
function storage() {
  const values = new Map();
  return {getItem: key => values.get(key) ?? null, setItem: (key, value) => values.set(key, value), removeItem: key => values.delete(key)};
}
for (const [Controller, action] of [[KafraController, 'service_storage_deposit'], [MerchantController, 'service_shop_buy'],
  [RefineController, 'service_refine_item'], [CardSynthesisController, 'service_card_synthesis']]) {
  test(`I-54 ${Controller.name}: verified non-delivery closes the original intent without world readback or receipt`, async () => {
    let reads = 0, ended = 0;
    const controller = new Controller({storage: storage(), results: null, request: async () => {reads++; throw Error('non-delivery must not read world');}});
    const intent = {commandId: id, charId: 7, accountId: 3, action, operation: 'BUY', expectedRevision: 9};
    controller.pending = intent;
    if (Controller === KafraController) await controller.decide(terminal, intent, controller.generation, () => true, () => ended++);
    else await controller.checkResult(terminal, controller.waitAbort.signal, () => ended++);
    assert.equal(controller.pending, null);
    assert.equal(controller.state, 'REJECTED');
    assert.equal(ended, 1);
    assert.equal(reads, 0);
    controller.detach();
  });
}
test('I-54 gacha: only exact owned tombstone releases an uncertain pending intent, without weakening Native receipts', () => {
  const store = storage(), key = 'ghost-island.gacha.pending.v1';
  store.setItem(key, JSON.stringify({charId: 7, operation: 'draw', uncertain: true, body: {commandId: id, expectedRevision: 9, machineId: 'card'}}));
  const client = createGachaClient({storage: store});
  for (const changes of [{charId: 8}, {commandId: 'other'}, {action: 'service_gacha_draw'}, {reasonCode: 'other'}, {status: 'REJECTED'}]) {
    assert.equal(client.settle({...terminal, ...changes}, 3), false);
    assert.ok(client.pending);
  }
  assert.equal(client.settle(terminal, 3), true);
  assert.equal(client.pending, null);
  assert.equal(store.getItem(key), null);
});
test('I-54 control grants cannot be forged, expire, cross requests or select another action/source', async () => {
  for (const mode of ['log', 'enforce']) {
    const gate = createCommandGate({mode}), path = '/api/ro/agents/7/ownership/commands', body = {action: 'abandon', commandId: id};
    let saved;
    const scope = run => gate.dispatch({method: 'POST', path, body}, run);
    await scope(async () => {
      saved = commandWriteGrant('abandon');
      assertCommandGrant(saved, 'abandon');
      assert.throws(() => assertCommandGrant({...saved}, 'abandon'), /COMMAND_WRITE_UNGRANTED/);
      assert.throws(() => assertCommandGrant(saved, 'use_item'), /COMMAND_WRITE_UNGRANTED/);
      await scope(() => assert.throws(() => assertCommandGrant(saved, 'abandon'), /COMMAND_WRITE_UNGRANTED/));
    });
    assert.throws(() => assertCommandGrant(saved, 'abandon'), /COMMAND_WRITE_UNGRANTED/);
    assert.throws(() => commandWriteGrant('abandon'), /COMMAND_WRITE_UNGRANTED/);
    assert.throws(() => serverCommandGrant('admin.rescue', 'abandon'), /COMMAND_WRITE_UNGRANTED/);
  }
});
