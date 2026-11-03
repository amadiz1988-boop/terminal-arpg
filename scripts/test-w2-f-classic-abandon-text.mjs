import test from 'node:test';
import assert from 'node:assert/strict';
import vm from 'node:vm';
import {readFileSync} from 'node:fs';
import {COMMAND_OUTCOME_TEXT, commandOutcome, isNotDelivered} from '../ops/ro-stack/dashboard/command-outcome.mjs';
import {loadDashboardCore} from './lib/load-dashboard-core.mjs';
const source = name => readFileSync(new URL('../ops/ro-stack/dashboard/' + name, import.meta.url), 'utf8');
const app = source('app.js'), message = '沒有送達，請再試一次';
const row = {commandId: 'original-id', charId: 7, action: 'abandon', status: 'ABANDONED', reasonCode: 'COMMAND_NOT_DELIVERED'};
function fixture(extra = {}) {
  const nodes = new Map();
  const context = vm.createContext({AbortController, setTimeout, clearTimeout, console,
    $: key => {if (!nodes.has(key)) nodes.set(key, {textContent: ''}); return nodes.get(key);}, ...extra});
  loadDashboardCore({files: ['command-tracking', 'state-delta', 'state-delta-commands'], autoRequires: false, context: context});
  const run = (start, end) => {
    const at = app.indexOf(start), until = app.indexOf(end, at);
    assert.ok(at >= 0 && until > at, start);
    vm.runInContext(app.slice(at, until), context);
  };
  return {context, nodes, run};
}
test('module non-delivery text comes from the actual classifier export', () => {
  assert.equal(commandOutcome(row), 'REJECTED');
  assert.equal(COMMAND_OUTCOME_TEXT.ABANDONED, message);
});
test('classic non-delivery text comes from the actual classifier export', () => {
  const {context} = fixture();
  assert.equal(context.StateDelta.commandOutcome(row), 'REJECTED');
  assert.equal(context.StateDelta.COMMAND_OUTCOME_TEXT.ABANDONED, message);
});
test('classic and module tombstone predicates require the exact owned intent', () => {
  const {context} = fixture(), intent = {commandId: row.commandId, charId: row.charId};
  assert.equal(typeof context.StateDelta.isNotDelivered, 'function');
  for (const change of [null, {commandId: 'other-id'}, {charId: 8}, {action: 'chat'},
    {reasonCode: 'OTHER'}, {status: 'REJECTED'}]) {
    const candidate = {...row, ...change}, expected = change === null;
    assert.equal(isNotDelivered(candidate, intent), expected);
    context.candidate = candidate; context.intent = intent;
    assert.equal(vm.runInContext('StateDelta.isNotDelivered(candidate, intent)', context), expected);
  }
});
test('reset non-delivery uses the real classic text table rather than a fixture-only entry', () => {
  const f = fixture({lastState: {character: {charId: 7}}, characterResetCharId: 7,
    characterResetPendingCommandId: row.commandId, characterResetPending: 'stat', renderCharacterResetState() {}});
  f.run('function settleResetCommand(', '\nasync function submitCharacterReset');
  f.context.command = row;
  vm.runInContext('settleResetCommand(command)', f.context);
  assert.equal(f.context.characterResetPendingCommandId, null);
  assert.equal(f.context.characterResetPending, null);
  assert.equal(f.nodes.get('#statNotice').textContent, message);
});
for (const change of [{charId: 8}, {action: 'reset_stats'}, {reasonCode: 'OTHER'}])
  test(`reset ignores a non-delivery row with mismatched ${Object.keys(change)[0]}`, () => {
    const f = fixture({lastState: {character: {charId: 7}}, characterResetCharId: 7,
      characterResetPendingCommandId: row.commandId, characterResetPending: 'stat', renderCharacterResetState() {}});
    f.run('function settleResetCommand(', '\nasync function submitCharacterReset');
    f.context.command = {...row, ...change};
    vm.runInContext('settleResetCommand(command)', f.context);
    assert.equal(f.context.characterResetPendingCommandId, row.commandId);
    assert.equal(f.context.characterResetPending, 'stat');
    assert.equal(f.nodes.get('#statNotice')?.textContent ?? '', '');
  });
test('a reset tombstone cannot settle after the selected character changes', () => {
  const f = fixture({lastState: {character: {charId: 8}}, characterResetCharId: 7,
    characterResetPendingCommandId: row.commandId, characterResetPending: 'stat', renderCharacterResetState() {}});
  f.run('function settleResetCommand(', '\nasync function submitCharacterReset');
  f.context.command = row;
  vm.runInContext('settleResetCommand(command)', f.context);
  assert.equal(f.context.characterResetPendingCommandId, row.commandId);
  assert.equal(f.context.characterResetPending, 'stat');
});
for (const change of [{action: 'chat'}, {reasonCode: 'OTHER'}])
  test(`chat retains its pending row for mismatched tombstone ${Object.keys(change)[0]}`, async () => {
    const failures = [], pending = {}, f = fixture({lastState: {character: {charId: 7}},
      pendingChatRows: new Map([[row.commandId, pending]]),
      appCommandScope: () => ({isCurrent: () => true}),
      loadSocialOnce() {assert.fail('a mismatched tombstone must not refresh chat');}});
    f.run('async function trackChatCommand(', '\n// G8L-112: Opus first.');
    f.context.StateDelta.commands.deliver({command: {...row, ...change}});
    f.context.failPending = value => failures.push(value);
    await vm.runInContext("trackChatCommand('original-id', failPending)", f.context);
    assert.deepEqual(failures, [], 'a non-exact ABANDONED row is not an authoritative chat refusal');
    assert.equal(f.context.pendingChatRows.get(row.commandId), pending);
  });
test('chat non-delivery follows the real bus and classifier and returns the non-delivery sentence', async () => {
  const failures = [], pending = {}, f = fixture({lastState: {character: {charId: 7}},
    pendingChatRows: new Map([[row.commandId, pending]]),
    appCommandScope: () => ({isCurrent: () => true}),
    loadSocialOnce() {assert.fail('a transport tombstone must not refresh chat');}});
  f.run('async function trackChatCommand(', '\n// G8L-112: Opus first.');
  f.context.StateDelta.commands.deliver({command: row});
  f.context.failPending = value => failures.push(value);
  await vm.runInContext("trackChatCommand('original-id', failPending)", f.context);
  assert.deepEqual(failures, [message]);
});
