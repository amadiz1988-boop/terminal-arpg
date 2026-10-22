import test from 'node:test';
import assert from 'node:assert/strict';
import {KafraController} from '../ops/ro-stack/dashboard/kafra-ui.mjs';
import {MerchantController} from '../ops/ro-stack/dashboard/merchant-ui.mjs';
import {RefineController} from '../ops/ro-stack/dashboard/refine-session.mjs';
import {CardSynthesisController} from '../ops/ro-stack/dashboard/card-synthesis-session.mjs';
import {createGachaClient} from '../ops/ro-stack/dashboard/poc/gacha-v1/gacha-client.mjs';
import {createAuctionClient} from '../ops/ro-stack/dashboard/auction-client.mjs';
import {ServiceEntrySession} from '../ops/ro-stack/dashboard/service-entry-session.mjs';
import {JobChangeSession} from '../ops/ro-stack/dashboard/job-change-session.mjs';
import {createHubReturn, hubReturnPendingKey} from '../ops/ro-stack/dashboard/world-tree-return.mjs';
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
for (const [Controller, action] of [[KafraController, 'service_storage_deposit'], [MerchantController, 'service_shop_buy'],
  [RefineController, 'service_refine_item'], [CardSynthesisController, 'service_card_synthesis']]) {
  test(`I-54 ${Controller.name}: a malformed transport tombstone cannot fall through as a Native rejection`, async () => {
    for (const changes of [{action}, {commandId: 'other'}, {charId: 8}, {reasonCode: 'other'}, {status: 'REJECTED'}]) {
      let reads = 0, ended = 0;
      const controller = new Controller({storage: storage(), results: null, request: async () => {reads++; assert.fail('a non-exact tombstone must not read world state');}});
      const intent = {commandId: id, charId: 7, accountId: 3, action, operation: 'BUY', expectedRevision: 9};
      controller.pending = intent;
      if (Controller === KafraController) await controller.decide({...terminal, ...changes}, intent, controller.generation, () => true, () => ended++);
      else await controller.checkResult({...terminal, ...changes}, controller.waitAbort.signal, () => ended++);
      assert.equal(controller.pending, intent, 'a non-exact tombstone must retain the original intent: ' + JSON.stringify(changes));
      assert.equal(ended, 0, 'a non-exact tombstone must not cancel the transport');
      assert.equal(reads, 0);
      controller.detach();
    }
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
test('I-54 auction reconciles the original ID to non-delivery without a snapshot read', async () => {
  const store = storage(), key = 'auction-command:3:7', reads = [];
  store.setItem(key, JSON.stringify({commandId: id, action: 'service_auction_buy'}));
  const client = createAuctionClient({storage: store, fetcher: async url => {
    reads.push(url); assert.equal(url, `/api/ro/agents/7/ownership/commands/${id}`);
    return {ok: true, json: async () => ({command: terminal})};
  }});
  client.acceptPush({accountId: 3, charId: 7, mail: [], attachments: [], items: {}});
  const previous = globalThis.StateDelta.commands;
  let waits = 0;
  globalThis.StateDelta.commands = {wait: async () => {waits++; throw Error('a terminal must not wait');}};
  try {
    const result = await client.reconcile();
    assert.equal(result.state, 'REJECTED');
    assert.equal(result.reason, '沒有送達，請再試一次');
    assert.equal(client.pending, null);
    assert.equal(reads.length, 1); assert.equal(waits, 0);
  } finally {globalThis.StateDelta.commands = previous; client.detach();}
});
test('I-54 service entry clears only its non-delivered pending intent and never opens or reads the service', async () => {
  const store = storage(), key = 'service-entry-pending-7', reads = [], updates = [];
  store.setItem(key, JSON.stringify({charId: 7, presentation: 'LOCAL', action: 'service_enter', commandId: id,
    expectedRevision: 9, serviceKind: 'KAFRA'}));
  const session = new ServiceEntrySession({storage: store, update: (...args) => updates.push(args), request: async url => {
    reads.push(url); assert.equal(url, `/api/ro/agents/7/ownership/commands/${id}`); return {command: terminal};
  }});
  let films = 0;
  assert.equal(await session.enter('KAFRA', 7, () => {films++; return 'ended';}), false);
  assert.equal(store.getItem(key), null);
  assert.deepEqual(updates.at(-1), ['ERROR', 'COMMAND_NOT_DELIVERED']);
  assert.equal(reads.length, 1); assert.equal(films, 0); session.detach();
});
test('I-54 job change clears an ambiguous original intent on verified non-delivery, without character readback', async () => {
  const store = storage(), key = 'job-change-pending-7', reads = [], updates = [];
  store.setItem(key, JSON.stringify({charId: 7, accountId: 3, action: 'service_job_change', commandId: id,
    expectedRevision: 9, currentJob: 0, nextJob: 1, ambiguous: true}));
  const session = new JobChangeSession({storage: store, results: null, update: (...args) => updates.push(args), request: async url => {
    reads.push(url); assert.equal(url, `/api/ro/agents/7/ownership/commands/${id}`); return {command: terminal};
  }});
  assert.equal(await session.confirm({charId: 7, accountId: 3}, 1), false);
  assert.equal(store.getItem(key), null);
  assert.equal(updates.at(-1)[0], 'REJECTED');
  assert.equal(updates.at(-1)[1].reason, '沒有送達，請再試一次');
  assert.equal(reads.length, 1); session.detach();
});
test('I-54 service entry retains an intent when ABANDONED claims the Native action', async () => {
  const store = storage(), key = 'service-entry-pending-7', reads = [];
  const intent = {charId: 7, presentation: 'LOCAL', action: 'service_enter', commandId: id, expectedRevision: 9, serviceKind: 'KAFRA'};
  store.setItem(key, JSON.stringify(intent));
  const session = new ServiceEntrySession({storage: store, request: async url => {
    reads.push(url); assert.equal(url, `/api/ro/agents/7/ownership/commands/${id}`);
    return {command: {...terminal, action: intent.action}};
  }});
  try {
    assert.equal(await session.enter('KAFRA', 7, () => assert.fail('a malformed tombstone must not start a film')), false);
    assert.deepEqual(JSON.parse(store.getItem(key)), intent);
    assert.equal(reads.length, 1);
  } finally {session.detach();}
});
test('I-54 job change retains a non-ambiguous intent when ABANDONED claims the Native action', async () => {
  const store = storage(), key = 'job-change-pending-7', reads = [];
  const intent = {charId: 7, accountId: 3, action: 'service_job_change', commandId: id, expectedRevision: 9, currentJob: 0, nextJob: 1};
  store.setItem(key, JSON.stringify(intent));
  const session = new JobChangeSession({storage: store, results: null, request: async url => {
    reads.push(url); assert.equal(url, `/api/ro/agents/7/ownership/commands/${id}`);
    return {command: {...terminal, action: intent.action}};
  }});
  try {
    assert.equal(await session.confirm({charId: 7, accountId: 3}, 1), false);
    assert.deepEqual(JSON.parse(store.getItem(key)), intent);
    assert.equal(reads.length, 1);
  } finally {session.detach();}
});
test('I-54 auction retains an intent when ABANDONED claims the Native action', async () => {
  const store = storage(), key = 'auction-command:3:7', intent = {commandId: id, action: 'service_auction_buy'};
  const malformed = {...terminal, action: intent.action};
  store.setItem(key, JSON.stringify(intent));
  const client = createAuctionClient({storage: store, fetcher: async url => {
    assert.equal(url, `/api/ro/agents/7/ownership/commands/${id}`);
    return {ok: true, json: async () => ({command: malformed})};
  }});
  client.acceptPush({accountId: 3, charId: 7, mail: [], attachments: [], items: {}});
  const previous = globalThis.StateDelta.commands;
  let waits = 0;
  globalThis.StateDelta.commands = {wait: async (_id, options) => {
    waits++; assert.equal(options.until(malformed), false);
    assert.deepEqual(JSON.parse(store.getItem(key)), intent);
    assert.equal(options.until(terminal), true);
    return terminal;
  }};
  try {
    const result = await client.reconcile();
    assert.equal(waits, 1, 'the malformed row must not close the intent before the exact terminal arrives');
    assert.equal(result.state, 'REJECTED');
    assert.equal(result.reason, '沒有送達，請再試一次');
    assert.equal(store.getItem(key), null);
  } finally {globalThis.StateDelta.commands = previous; client.detach();}
});
test('I-54 hub return closes a non-delivered response without waiting for arrival or leaving a pending ID', async () => {
  const store = storage(), key = hubReturnPendingKey(7), notices = [];
  store.setItem(key, JSON.stringify({charId: 7, requestId: id}));
  const hub = createHubReturn({storage: store, results: null, notify: text => notices.push(text), request: async (url, options) => {
    assert.equal(url, '/api/world-map-teleport'); assert.equal(JSON.parse(options.body).commandId, id);
    return {command: terminal};
  }});
  const result = await hub.run(7);
  assert.equal(result.status, 'FAILED'); assert.equal(result.reason, 'COMMAND_NOT_DELIVERED');
  assert.equal(store.getItem(key), null);
  assert.equal(notices.at(-1), '沒有送達，請再試一次'); assert.equal(hub.busy, false);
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
