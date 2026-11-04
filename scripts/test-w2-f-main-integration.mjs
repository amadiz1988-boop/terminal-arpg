import test from 'node:test';
import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
import {runInNewContext} from 'node:vm';
import {setImmediate as nextTurn} from 'node:timers/promises';
import {createCommandResultPush} from '../ops/ro-stack/command-result-push.mjs';
import {commandOutcome, isNotDelivered, COMMAND_OUTCOME_TEXT} from '../ops/ro-stack/dashboard/command-outcome.mjs';
import {loadDashboardCore} from './lib/load-dashboard-core.mjs';

const id = '123e4567-e89b-42d3-a456-426614174000';
const terminal = {commandId: id, charId: 7, action: 'abandon', status: 'ABANDONED', reasonCode: 'COMMAND_NOT_DELIVERED'};
function page() {
  const completed = [], context = {setTimeout, clearTimeout, console,
    CommandTracking: {completeRecovery: row => completed.push(row)}};
  loadDashboardCore({files: ['state-delta'], autoRequires: false, context: context});
  return {root: context, bus: context.StateDelta.createCommandBus(), completed};
}
function replayPage() {
  const root = {setTimeout, clearTimeout, console, AbortController};
  for (const file of ['command-tracking.js', 'state-delta.js', 'state-delta-commands.js']) {
    runInNewContext(readFileSync(new URL(`../ops/ro-stack/dashboard/${file}`, import.meta.url), 'utf8'), root);
  }
  return {root, bus: root.StateDelta.createCommandBus()};
}
function admission({accountId = 3, hash = 'original-hash', action = 'stop', status = 'CONFIRMED', reason = ''} = {}) {
  const sqlCalls = [];
  const producer = createCommandResultPush({sql: async sql => {
    sqlCalls.push(sql);
    return [id, 7, action, 4, status, reason, 5, '', '', 17, '', hash, accountId].join('\t');
  }, broker: {viewers: () => []}});
  return {producer, sqlCalls};
}

test('main seq admission layout keeps one owner/hash read and hides private columns', async () => {
  const {producer, sqlCalls} = admission();
  let row;
  await assert.doesNotReject(async () => {row = await producer.readAdmission({accountId: 3}, 7, id, 'original-hash');});
  assert.equal(row.status, 'CONFIRMED');
  assert.equal(row.seq, 17);
  assert.equal(sqlCalls.length, 1);
  assert.equal(Object.hasOwn(row, 'payloadHash'), false);
  assert.equal(Object.hasOwn(row, 'accountId'), false);
  await assert.rejects(admission({accountId: 4}).producer.readAdmission({accountId: 3}, 7, id, 'original-hash'));
  await assert.rejects(admission({hash: 'foreign-hash'}).producer.readAdmission({accountId: 3}, 7, id, 'original-hash'));
});

test('seq admission retains exact tombstone recovery without original payload hash', async () => {
  const {producer, sqlCalls} = admission({action: 'abandon', status: 'ABANDONED', reason: 'COMMAND_NOT_DELIVERED', hash: 'control-hash'});
  let row;
  await assert.doesNotReject(async () => {row = await producer.readAdmission({accountId: 3}, 7, id, 'original-hash');});
  assert.equal(isNotDelivered(row, terminal), true);
  assert.equal(commandOutcome(row), 'REJECTED');
  assert.equal(sqlCalls.length, 1);
  await assert.rejects(admission({action: 'abandon', status: 'ABANDONED', reason: 'COMMAND_NOT_DELIVERED', accountId: 4})
    .producer.readAbandon({accountId: 3}, 7, id));
});

test('generated shared wording retains exact non-delivery for module and classic consumers', () => {
  const {root} = page();
  assert.ok(root.ReasonText, 'main generated wording authority is available');
  assert.equal(root.ReasonText.OUTCOME_TEXT.ABANDONED, '沒有送達，請再試一次');
  assert.equal(COMMAND_OUTCOME_TEXT.ABANDONED, root.ReasonText.OUTCOME_TEXT.ABANDONED);
  assert.equal(root.ReasonText.known('COMMAND_NOT_DELIVERED', 'serviceEntry'), COMMAND_OUTCOME_TEXT.ABANDONED);
  assert.equal(root.StateDelta.automationReasonText('COMMAND_NOT_DELIVERED'), COMMAND_OUTCOME_TEXT.ABANDONED);
});

test('first terminal tombstone wins and closes durable recovery only once', () => {
  const {bus, completed} = page();
  assert.equal(bus.deliver({command: terminal}), true);
  assert.equal(bus.deliver({command: {...terminal, action: 'stop', status: 'CONFIRMED', reasonCode: null}}), false);
  assert.equal(bus.latest(id).status, 'ABANDONED');
  assert.equal(completed.length, 1);
  assert.equal(bus.stats().conflicts, 1);
});

test('pending C8 reads are scoped to selected character without discarding other observers', async () => {
  const {bus} = page(), abort = new AbortController();
  const first = bus.wait(id, {charId: 7, signal: abort.signal, timeoutMs: null});
  const otherId = id.replace(/0$/, '1');
  const second = bus.wait(otherId, {charId: 8, signal: abort.signal, timeoutMs: null});
  try {
    assert.deepEqual([...bus.pending(8, 7)], [id]);
    assert.deepEqual([...bus.pending(8, 8)], [otherId]);
    assert.equal(bus.charOf(otherId), 8);
  } finally {abort.abort(); await Promise.all([first, second]);}
});

test('classic generated classifier retains unregistered telemetry and ABANDONED terminal rank', () => {
  const {root, bus, completed} = page(), reasons = [];
  assert.equal(root.StateDelta.commandOutcome({status: 'ACCEPTED', reasonCode: 'UNREGISTERED_TEST_REASON'},
    {onUnregistered: reason => reasons.push(reason)}), 'PENDING');
  assert.deepEqual(reasons, ['UNREGISTERED_TEST_REASON']);
  assert.equal(bus.deliver({command: terminal}), true);
  assert.equal(bus.isTerminal(terminal), true);
  assert.equal(bus.outcome(terminal), 'REJECTED');
  assert.equal(completed.length, 1);
});

test('C8 ignores a late old-character row even when the writer token has not changed', async () => {
  const {root, bus} = replayPage(), abort = new AbortController();
  let selected = 7, finish;
  const calls = [], writer = {token: () => 'unchanged', isCurrent: () => true};
  root.stateWriter = writer;
  const waiting = bus.wait(id, {charId: 7, signal: abort.signal, timeoutMs: null});
  const replay = root.StateDelta.createCommandReplay({bus, charId: () => selected, read: (charId, commandId) => {
    calls.push([charId, commandId]);
    return new Promise(resolve => {finish = resolve;});
  }});
  try {
    replay.opened();
    assert.equal(replay.full({epoch: 'one'}), 1);
    assert.deepEqual(calls, [[7, id]]);
    selected = 8;
    finish(terminal);
    await nextTurn();
    assert.equal(root.stateWriter, writer);
    assert.equal(writer.token(), 'unchanged');
    assert.equal(bus.latest(id), null, 'late C8 row cannot settle the old observer');
    assert.deepEqual([...bus.pending(8, 7)], [id]);
  } finally {replay.closed(); abort.abort(); await waiting; root.CommandTracking.cancelAll();}
});

test('closedThrough closes a historical hunt without replaying arrival or replacing an abandon terminal', () => {
  const {root, bus} = replayPage(), older = id.replace(/0$/, '2');
  try {
    assert.equal(bus.deliver({command: terminal}), true);
    assert.equal(bus.deliver({command: {commandId: older, charId: 7, action: 'hunt', seq: 16, status: 'QUEUED'}}), true);
    bus.observe(7, 'full', {closedThrough: 17, arv: {cmd: id, st: 'FARM_STARTED', closedThrough: 17}});
    assert.equal(bus.latest(older).status, 'REJECTED');
    assert.equal(bus.latest(older).reasonCode, 'FARM_ARRIVAL_SUPERSEDED');
    assert.equal(bus.latest(older).closedThrough, 17);
    assert.equal(bus.latest(id).status, 'ABANDONED');
    assert.equal(isNotDelivered(bus.latest(id), terminal), true);
    assert.deepEqual([...bus.pending(8, 7)], []);
  } finally {root.CommandTracking.cancelAll();}
});
