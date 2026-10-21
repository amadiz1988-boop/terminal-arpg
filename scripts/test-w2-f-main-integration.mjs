import test from 'node:test';
import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
import {runInNewContext} from 'node:vm';
import {createCommandResultPush} from '../ops/ro-stack/command-result-push.mjs';
import {commandOutcome, isNotDelivered, COMMAND_OUTCOME_TEXT} from '../ops/ro-stack/dashboard/command-outcome.mjs';

const id = '123e4567-e89b-42d3-a456-426614174000';
const terminal = {commandId: id, charId: 7, action: 'abandon', status: 'ABANDONED', reasonCode: 'COMMAND_NOT_DELIVERED'};
function page() {
  const completed = [], context = {setTimeout, clearTimeout, console,
    CommandTracking: {completeRecovery: row => completed.push(row)}};
  runInNewContext(readFileSync(new URL('../ops/ro-stack/dashboard/state-delta.js', import.meta.url), 'utf8'), context);
  return {root: context, bus: context.StateDelta.createCommandBus(), completed};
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
