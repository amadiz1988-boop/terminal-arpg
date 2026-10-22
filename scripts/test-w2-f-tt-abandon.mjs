// I-54 TT adapter: real gate, admission, ownership route and command producer; only SQL/transport are fixtures.
import test from 'node:test';
import assert from 'node:assert/strict';
import {COMMAND_TABLE} from '../ops/ro-stack/command-table.mjs';
import {COMMAND_EXAMPLES} from './g211-tt/command-examples.mjs';
import {entryFactoryFor} from './g211-tt/entries.mjs';
import {checkA1, checkA2, checkA3, createRealEnv} from './lib/g211-tt/runner.mjs';

const row = COMMAND_TABLE.find(entry => entry.id === 'command.abandon');
const examples = COMMAND_EXAMPLES['command.abandon'];
function entryFactory() {
  const factory = entryFactoryFor(row);
  assert.equal(typeof factory, 'function', 'registered abandon must have a real entry adapter');
  return factory;
}
const passes = async result => assert.deepEqual(await result, []);
const fails = async (result, prefix) => assert.ok((await result).some(line => line.startsWith(prefix)), prefix);
function changedEntry({statement = text => text, reply = result => result} = {}) {
  const factory = entryFactory();
  return ({db, native}) => {
    const entry = factory({native, db: {...db, sql: (text, ...args) => db.sql(statement(text), ...args)}});
    return {submit: async input => reply(await entry.submit(input))};
  };
}

test('TT abandon has valid/invalid input examples, no Native action or dirty cells', () => {
  assert.ok(examples, 'registered abandon must have examples');
  assert.equal(row.status, 'wired');
  assert.equal(row.protocol, 'abandon');
  assert.equal(row.native, null);
  assert.deepEqual(row.cells, []);
  assert.equal(examples.valid.length, 1);
  assert.equal(examples.valid[0].action, 'abandon');
  assert.equal(examples.invalid.length, 2);
});

test('TT abandon real entry passes A1 and A2 with one terminal write, no world read and an identical cached resend', async () => {
  const factory = entryFactory();
  await passes(checkA1(row, examples, factory));
  await passes(checkA2(row, examples, factory));
});

test('TT abandon rejects a queued or wrong-reason reply, not just a matching commandId', async () => {
  for (const changed of [{status: 'QUEUED'}, {reasonCode: 'OTHER_REASON'}]) {
    await fails(checkA2(row, examples, changedEntry({reply: result => ({...result, data: {...result.data, ...changed}})})), 'A2_ACTION:');
  }
});

test('TT abandon rejects a nonterminal SQL write even when the reply is a terminal tombstone', async () => {
  await fails(checkA2(row, examples, changedEntry({statement: text => text.replace("'ABANDONED','COMMAND_NOT_DELIVERED'", "'QUEUED','COMMAND_NOT_DELIVERED'")})), 'A2_ACTION:');
});

test('TT abandon checks the real Web producer, terminal bus outcome and Chinese non-delivery text', async () => {
  assert.ok(examples?.push, 'registered abandon must exercise pushed results');
  await passes(checkA3(row, examples, createRealEnv()));
  await fails(checkA3(row, examples, createRealEnv({pageOptions: {text: () => '已完成'}})), 'A3_TEXT:');
  await fails(checkA3(row, examples, createRealEnv({pageOptions: {extraDirty: ['zeny']}})), 'A3_EXTRA_CELL:');
});

test('TT abandon special handling never permits another Web row to write a Native command', async () => {
  const unrelated = {...row, id: 'sample.web', protocol: undefined};
  await fails(checkA2(unrelated, examples, entryFactory()), 'A2_ACTION:');
});
