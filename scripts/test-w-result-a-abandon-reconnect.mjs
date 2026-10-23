// Real C8 404 recovery: filtering precedes the global eight-command cap.
import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
import test from 'node:test';
import vm from 'node:vm';
const dash = new URL('../ops/ro-stack/dashboard/', import.meta.url);
const sources = ['state-delta.js', 'command-tracking.js', 'state-delta-commands.js']
  .map(name => readFileSync(new URL(name, dash), 'utf8'));
const drain = async () => {for (let n = 0; n < 30; n++) await Promise.resolve();};
test('C8 reconnect 404 abandons the exhausted current command once despite eight newer foreign commands', async () => {
  const timers = new Map(); let timerId = 0;
  const setTimer = (fn, ms) => {timers.set(++timerId, {fn, ms}); return timerId;};
  const clearTimer = id => timers.delete(id);
  const c = {AbortController, setTimeout: setTimer, clearTimeout: clearTimer}; c.globalThis = c;
  for (const source of sources) vm.runInNewContext(source, c);
  const bus = c.StateDelta.commands;
  const retain = async (commandId, charId) => {
    bus.deliver({command: {commandId, charId, action:'hunt', seq:101, status:'QUEUED'}});
    const cancel = new AbortController();
    const waiting = bus.wait(commandId, {charId, timeoutMs:null, signal:cancel.signal});
    cancel.abort(); assert.equal(await waiting, null);
  };
  await retain('current-command', 8);
  for (let n = 0; n < 8; n++) await retain(`foreign-${n}`, 7);
  assert.equal(bus.pending().includes('current-command'), false, 'unscoped cap genuinely excludes the older current command');
  assert.equal(bus.pending(Number.MAX_SAFE_INTEGER, 8).includes('current-command'), true);
  let attempts = 0;
  const acceptance = c.CommandTracking.post(async () => {attempts++; throw new Error('lost HTTP acceptance');},
    {commandId:'current-command', charId:8, setTimer, clearTimer, random:()=>0});
  let rejected;
  const completion = acceptance.catch(error => {rejected = error;});
  await drain();
  for (const delay of [250, 500]) {
    assert.equal(timers.size, 1, 'one deterministic acceptance backoff');
    const [id, timer] = timers.entries().next().value;
    assert.equal(timer.ms, delay); timers.delete(id); timer.fn(); await drain();
  }
  await completion;
  assert.equal(attempts, 3); assert.equal(rejected.acceptanceExhausted, true);
  assert.equal(timers.size, 0);
  const reads = [], abandons = [];
  const replay = c.StateDelta.createCommandReplay({bus, charId:()=>8, setTimer, clearTimer,
    read:async (cid, id) => {reads.push([cid,id]); throw Object.assign(new Error('not stored'), {status:404});},
    abandon:async (cid, id) => {abandons.push([cid,id]); return {commandId:id,charId:cid,status:'ABANDONED',reasonCode:'COMMAND_NOT_DELIVERED'};}});
  replay.opened(); assert.equal(replay.full({epoch:'current'}), 1); await drain();
  assert.equal(abandons.length, 0, 'first adoption cannot claim abandon');
  assert.equal(bus.latest('current-command').status, 'QUEUED');
  replay.closed(); replay.opened(); assert.equal(replay.full({epoch:'current'}), 1); await drain();
  assert.deepEqual(abandons, [[8,'current-command']], 'reconnect must abandon the exhausted current identity exactly once');
  assert.equal(bus.latest('current-command').status, 'ABANDONED');
  assert.equal(bus.latest('current-command').reasonCode, 'COMMAND_NOT_DELIVERED');
  replay.closed(); replay.opened(); replay.full({epoch:'current'}); await drain(); replay.closed();
  assert.deepEqual(reads, [[8,'current-command'],[8,'current-command']], 'foreign commands are never read and terminal identity is not replayed');
  assert.equal(abandons.length, 1); assert.equal(timers.size, 0);
});
