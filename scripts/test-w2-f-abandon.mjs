import test from 'node:test';
import assert from 'node:assert/strict';
import vm from 'node:vm';
import { readFileSync } from 'node:fs';
import { COMMAND_TABLE } from '../ops/ro-stack/command-table.mjs';
import { createCommandGate, commandWriteGrant } from '../ops/ro-stack/command-gate.mjs';
import { enqueueCommand } from '../ops/ro-stack/command-queue-writer.mjs';
import { createCommandResultPush } from '../ops/ro-stack/command-result-push.mjs';
import { createItemActionAdmission } from '../ops/ro-stack/item-action-admission.mjs';
import { commandOutcome, isTerminalOutcome } from '../ops/ro-stack/dashboard/command-outcome.mjs';

const id = '10000000-0000-4000-8000-000000000054', account = {accountId: 3, characterId: 7};
const path = '/api/ro/agents/7/ownership/commands';
class HttpError extends Error { constructor(statusCode, message) {super(message); this.statusCode = statusCode;} }
function browser() {
  const context = vm.createContext({setTimeout, clearTimeout, AbortController, console});
  for (const file of ['state-delta.js', 'command-tracking.js', 'state-delta-commands.js'])
    vm.runInContext(readFileSync(new URL(`../ops/ro-stack/dashboard/${file}`, import.meta.url), 'utf8'), context);
  return context;
}
const stored = ({charId = 7, accountId = 3, action = 'abandon', status = 'ABANDONED', reason = 'COMMAND_NOT_DELIVERED', hash = 'tombstone'} = {}) =>
  [id, charId, action, 0, status, reason, '', 42, '', 17, '', hash, accountId].join('\t');

test('F052 belongs to N-SKILLCFG without changing its fail-closed contract or deadline', () => {
  const row = COMMAND_TABLE.find(row => row.id === 'skill.automation');
  assert.equal(row.owner, 'N-SKILLCFG');
  assert.equal(row.until, '2026-11-06');
  assert.equal(row.native, null);
  assert.equal(row.status, 'legacy');
});
test('I-54 registers a wired control in the existing ownership front door, never a Native game action', async () => {
  const gate = createCommandGate({mode: 'enforce'}), writes = [];
  const reply = await gate.dispatch({method: 'POST', path, body: {action: 'abandon', commandId: id}}, () => {
    enqueueCommand(commandWriteGrant('abandon'), {commandId: id, charId: 7, action: 'abandon', payload: '{}',
      payloadHash: 'a'.repeat(64), expectedRevision: 0, abandon: true}, {sql: text => {writes.push(text); return '1';}});
    return {status: 202};
  });
  assert.equal(reply.status, 202);
  assert.equal(writes.length, 1);
  assert.match(writes[0], /^INSERT IGNORE INTO persistent_agent_command/);
  assert.match(writes[0], /'ABANDONED'/);
  assert.match(writes[0], /'COMMAND_NOT_DELIVERED'/);
  assert.doesNotMatch(writes[0], /'QUEUED'|UPDATE|DELETE/);
  assert.equal(gate.stats().writeAuthority.wouldRefuse, 0);
});
test('I-54 tombstone wins over a late original hash but never bypasses account or character ownership', async () => {
  let row = stored();
  const push = createCommandResultPush({sql: async () => row, broker: {clearWake() {}}});
  const view = await push.readAdmission(account, 7, id, 'original-intent-hash');
  assert.equal(view.status, 'ABANDONED');
  row = stored({accountId: 4});
  await assert.rejects(push.readAdmission(account, 7, id, 'original-intent-hash'), {statusCode: 409});
  row = stored({charId: 8});
  await assert.rejects(push.readAdmission(account, 7, id, 'original-intent-hash'), {statusCode: 409});
  row = stored({action: 'use_item', status: 'CONFIRMED', reason: ''});
  await assert.rejects(push.readAdmission(account, 7, id, 'original-intent-hash'), {statusCode: 409});
});
test('I-54 control identity cannot conflict with or replace the in-flight original cache identity', async () => {
  const submit = createItemActionAdmission({HttpError});
  let release, originals = 0, abandons = 0;
  const body = {commandId: id, action: 'use_item', inventoryIndex: 1};
  const original = submit(account, body, async () => {originals++; return new Promise(resolve => {release = resolve;});}, path);
  await Promise.resolve(); await Promise.resolve();
  const terminal = await submit(account, {commandId: id, action: 'abandon'}, async () => {abandons++; return {status: 'ABANDONED'};}, path);
  assert.equal(terminal.status, 'ABANDONED');
  release({status: 'QUEUED'});
  await original;
  assert.equal((await submit(account, body, () => {throw Error('must not repeat');}, path)).status, 'QUEUED');
  assert.equal(originals, 1); assert.equal(abandons, 1);
  await assert.rejects(submit(account, {...body, inventoryIndex: 2}, () => {}, path), {statusCode: 409});
});
test('I-54 is a terminal non-delivery in both classifiers and releases the pending observer', async () => {
  const c = browser(), bus = c.StateDelta.createCommandBus();
  const pending = bus.wait(id, {charId: 7, timeoutMs: null});
  const command = {commandId: id, charId: 7, status: 'ABANDONED', reasonCode: 'COMMAND_NOT_DELIVERED'};
  assert.equal(commandOutcome(command), 'REJECTED');
  assert.equal(isTerminalOutcome(commandOutcome(command)), true);
  assert.equal(bus.outcome(command), 'REJECTED');
  assert.equal(bus.isTerminal(command), true);
  bus.deliver({command});
  assert.equal((await pending).status, 'ABANDONED');
  assert.equal(bus.pending().length, 0);
  assert.equal(c.StateDelta.knownReasonText('COMMAND_NOT_DELIVERED'), '沒有送達，請再試一次');
  assert.equal(bus.deliver({command: {...command, status: 'QUEUED', reasonCode: null}}), false);
});
test('I-54 exhausted acceptance is marked only after exactly two same-ID resends', async () => {
  const c = browser(); let attempts = 0;
  await assert.rejects(c.CommandTracking.post(async () => {attempts++; throw Error('lost acknowledgement');},
    {commandId: id, charId: 7, setTimer: callback => {queueMicrotask(callback); return 1;}, clearTimer() {}}), error => {
      assert.equal(error.acceptanceUnknown, true);
      assert.equal(error.acceptanceExhausted, true);
      return true;
    });
  assert.equal(attempts, 3);
});
