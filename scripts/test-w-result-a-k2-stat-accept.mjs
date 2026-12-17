// G8L-211 W-RESULT-a K2 (M1 PLAN §1.2 C6, §1.4): a stat point POST answered with the accept (HTTP 202 `{accepted:true}`, no command row)
// is NOT a confirmation. The page shows "確認中" and waits for the pushed/HTTP terminal row; it must not synthesize a CONFIRMED row
// (that row would win the bus under K1 and hide a later Native REJECTED behind "已確認"). The real app.js stat functions run in a vm
// with the real state-delta.js CommandBus. Cases are plain data (TT C6 consumer adapter shape).
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import test from 'node:test';
import vm from 'node:vm';
import {loadDashboardCore} from './lib/load-dashboard-core.mjs';
import { playerPageSource } from './lib/player-page-source.mjs';

const dash = new URL('../ops/ro-stack/dashboard/', import.meta.url);
const read = (name) => readFileSync(new URL(name, dash), 'utf8');
const app = playerPageSource();
const fn = (name) => { const a = app.indexOf(`function ${name}(`); assert.ok(a >= 0, name); return app.slice(a, app.indexOf('\n}', a) + 2); };
const id = '11111111-2222-4333-8444-555555555555';
const flush = async () => { for (let i = 0; i < 8; i += 1) await new Promise((resolve) => setImmediate(resolve)); };

function harness() {
  const nodes = new Map(), node = (key) => { if (!nodes.has(key)) nodes.set(key, { textContent: '' }); return nodes.get(key); };
  const requests = [];
  const context = { console, AbortController, setTimeout, clearTimeout, $: node, crypto: { randomUUID: () => id },
    stateStreamSession: { isTaken: () => false, generation: () => 1 }, performance,
    api: (path, options = {}) => new Promise((resolve, reject) => requests.push({ path, options, resolve, reject })),
    renderStatQueueProjection() {}, stopStatHold() {}, markExperienceResponse() {}, markExperienceAuthoritative() {},
    statCost: () => 1, setCharacter() {}, appCommandScopeStub: true };
  context.globalThis = context;
  loadDashboardCore({files: ['state-delta', 'state-delta-view', 'command-tracking', 'state-delta-commands'], autoRequires: false, context: context});
  vm.runInNewContext(`let lastState = { character: { charId: 7 }, derived: { str: 1, agi: 1, vit: 1, int: 1, dex: 1, luk: 1, statusPoint: 10 } };
    let appCommandController = null, appCommandCharId = null;
    const statCommandQueue = [], skillCommandProjections = new Map(), itemCommandObservers = new Map(), pendingItemCommands = new Set(), optimisticItemActions = new Map();
    let statAuthoritativeState = null, statCharacterId = null;
    ${fn('allocationReceipt')} ${fn('deliverAppCommand')}
    ${fn('resetAppCommandScope')} ${fn('appCommandScope')} ${fn('currentStatDomainState')} ${fn('normalizeStatDomainState')}
    ${fn('settleStatIntent')} ${fn('rejectStatIntent')} ${fn('reconcilePendingStatCommands')} ${fn('observeStatSnapshot')} ${fn('projectStatState')}
    async ${fn('sendStatIntent')} ${fn('isStatCommandRejection')} async ${fn('processStatCommandQueue')}
    this.start = () => {
      statAuthoritativeState = { hasStatRevision: false, str: 1, agi: 1, vit: 1, int: 1, dex: 1, luk: 1, remainingStatPoints: 10, statRevision: 0 };
      const intent = { commandId: ${JSON.stringify(id)}, characterId: 7, stat: 'str',
        resolve(outcome) { this.settled = outcome; this.settlements = (this.settlements ?? 0) + 1; } };
      statCommandQueue.push(intent);
      void StateDelta.followResult(intent.commandId, { ...appCommandScope(7), charId: 7, deadlineMs: null });
      return { intent, done: processStatCommandQueue(intent) };
    };
    this.queueLength = () => statCommandQueue.length;
    this.state = () => lastState;
    this.reflect = () => observeStatSnapshot({ str: 2, agi: 1, vit: 1, int: 1, dex: 1, luk: 1, statusPoint: 8 });
    this.reconcile = reconcilePendingStatCommands;`, context);
  return { c: context, node, requests, bus: context.StateDelta.commands, notice: () => node('#statNotice').textContent };
}
const CONFIRMING = /^能力配點確認中/, CONFIRMED_TEXT = /^伺服器已確認能力配點$/;

// HTTP answer -> {intent confirmed after the answer?, bus row after the answer, notice after the answer}
export const POST_ANSWERS = [
  ['202 accepted, no row', { accepted: true }, { confirmed: false, busStatus: null, notice: CONFIRMING }],
  ['202 accepted with a QUEUED row', { accepted: true, command: { commandId: id, charId: 7, status: 'QUEUED' } }, { confirmed: false, busStatus: 'QUEUED', notice: CONFIRMING }],
  ['200 with the CONFIRMED row but no receipt', { accepted: true, command: { commandId: id, charId: 7, status: 'CONFIRMED' } }, { confirmed: false, busStatus: 'CONFIRMED', notice: CONFIRMING }],
  ['200 with the new character values', { accepted: true, character: { str: 2, agi: 1, vit: 1, int: 1, dex: 1, luk: 1, statusPoint: 8 } }, { confirmed: false, busStatus: null, notice: CONFIRMING }],
  ['200 with the CONFIRMED receipt', { accepted: true, command: { commandId: id, charId: 7, action: 'allocate_stat_point', status: 'CONFIRMED',
    receipt: { stat: 'str', value: 2, points: 8, applied: 1 } } }, { confirmed: true, busStatus: 'CONFIRMED', notice: CONFIRMED_TEXT }],
];
for (const [name, answer, expected] of POST_ANSWERS) {
  test(`K2: POST answered "${name}"`, async () => {
    const h = harness(), { intent, done } = h.c.start();
    await flush();
    h.requests[0].resolve(answer);
    await done;
    h.c.reconcile();
    assert.equal(intent.settled?.accepted === true, expected.confirmed);
    assert.equal(intent.settlements ?? 0, expected.confirmed ? 1 : 0);
    assert.equal(h.c.state().derived.str, 1, 'neither HTTP values nor a matching receipt update Native fields');
    assert.equal(h.c.state().derived.statusPoint, 10);
    assert.equal(h.c.queueLength(), expected.confirmed ? 0 : 1);
    assert.equal(h.bus.latest(id)?.status ?? null, expected.busStatus);
    assert.match(h.notice(), expected.notice);
    if (!expected.confirmed) assert.doesNotMatch(h.notice(), /已確認能力配點/, 'not "confirmed" while the accept is all the server said');
  });
}

test('K2: after a 202, a pushed REJECTED shows the refusal once: never "已確認", no conflict, the queue is released', async () => {
  const h = harness(), { intent, done } = h.c.start();
  await flush();
  h.requests[0].resolve({ accepted: true });
  await done;
  assert.equal(h.bus.latest(id), null, 'no synthesized terminal row');
  assert.equal(h.bus.deliver({ command: { commandId: id, charId: 7, status: 'REJECTED', reasonCode: 'INSUFFICIENT_ZENY' } }), true);
  h.c.reconcile();
  assert.equal(h.notice(), '伺服器已拒絕能力配點');
  assert.equal(h.bus.stats().conflicts, 0);
  assert.equal(h.c.queueLength(), 0);
  assert.equal(intent.settled.accepted, false);
  assert.equal(intent.settlements, 1);
});

test('K2: after a 202, the pushed CONFIRMED plus the pushed new value settles the intent and only then says "已確認"', async () => {
  const h = harness(), { intent, done } = h.c.start();
  await flush();
  h.requests[0].resolve({ accepted: true });
  await done;
  h.c.reflect();
  assert.equal(h.c.queueLength(), 1, 'the new value alone is not a confirmation');
  assert.doesNotMatch(h.notice(), /已確認能力配點/);
  h.bus.deliver({ command: { commandId: id, charId: 7, action: 'allocate_stat_point', status: 'CONFIRMED', receipt: { stat: 'str', value: 2, points: 8, applied: 1 } } });
  h.c.reconcile();
  assert.equal(intent.settled.accepted, true);
  assert.equal(intent.settlements, 1);
  assert.equal(h.c.queueLength(), 0);
  assert.equal(h.notice(), '伺服器已確認能力配點');
});

test('K2: a pushed CONFIRMED that arrives before the HTTP answer still settles (push first, 202 later)', async () => {
  const h = harness(), { intent, done } = h.c.start();
  await flush();
  h.bus.deliver({ command: { commandId: id, charId: 7, action: 'allocate_stat_point', status: 'CONFIRMED', receipt: { stat: 'str', value: 2, points: 8, applied: 1 } } });
  h.c.reconcile();
  h.c.reflect();
  h.requests[0].resolve({ accepted: true });
  await done;
  assert.equal(h.c.queueLength(), 0);
  assert.equal(intent.settled.accepted, true);
  assert.equal(intent.settlements, 1);
});
