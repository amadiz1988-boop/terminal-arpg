import test from 'node:test';
import assert from 'node:assert/strict';
import vm from 'node:vm';
import {readFileSync} from 'node:fs';

const owner = {accountId: 3, charId: 7}, id = '10000000-0000-4000-8000-000000000054';
const key = 'g211-command-recovery:3:7';
const terminal = {commandId: id, charId: 7, action: 'abandon', status: 'ABANDONED', reasonCode: 'COMMAND_NOT_DELIVERED'};
const flush = async () => {for (let i = 0; i < 16; i++) await new Promise(resolve => setImmediate(resolve));};
// Browser primitives only: shared storage, exclusive/ifAvailable leases and simulated process lock release.
function origin() {
  const data = new Map(), held = new Map(), queues = new Map();
  const storage = {getItem: key => data.get(key) ?? null, setItem: (key, value) => data.set(key, value)};
  function viewer() {
    const owned = new Set();
    const locks = {request(name, options, callback) {
      return new Promise((resolve, reject) => {
        if (options.ifAvailable && options.signal) {
          reject(Object.assign(Error('ifAvailable cannot use signal'), {name: 'NotSupportedError'})); return;
        }
        const run = () => {
          if (options.signal?.aborted) {reject(Object.assign(Error('aborted'), {name: 'AbortError'})); return;}
          if (options.ifAvailable && held.has(name)) {Promise.resolve(callback(null)).then(resolve, reject); return;}
          if (held.has(name)) {const list = queues.get(name) ?? []; list.push(run); queues.set(name, list); return;}
          const lease = {name, mode: options.mode}; held.set(name, lease); owned.add(lease);
          const release = () => {
            owned.delete(lease);
            if (held.get(name) !== lease) return;
            held.delete(name); queues.get(name)?.shift()?.();
          };
          lease.release = release;
          Promise.resolve().then(() => callback(lease)).then(resolve, reject).finally(release);
        };
        run();
      });
    }};
    return {storage, locks, die() {for (const lease of [...owned]) lease.release();}};
  }
  return {data, held, viewer};
}
function browser(external) {
  const c = vm.createContext({setTimeout, clearTimeout, AbortController, console, localStorage: external.storage, navigator: {locks: external.locks}});
  for (const file of ['state-delta.js', 'command-tracking.js', 'state-delta-commands.js'])
    vm.runInContext(readFileSync(new URL(`../ops/ro-stack/dashboard/${file}`, import.meta.url), 'utf8'), c);
  c.stateWriter = {token: () => 'a', isCurrent: () => true, recoveryScope: () => owner};
  return c;
}
function replay(c, read, abandon) {
  const r = c.StateDelta.createCommandReplay({bus: c.StateDelta.commands, charId: () => 7, read, abandon});
  r.opened(); r.full({epoch: 'a'}); return r;
}

for (const at of [1, 2]) test(`process death after attempt ${at} durably exhausts before C8 and abandons once without resending`, async () => {
  const shared = origin(), external = shared.viewer(), c = browser(external), timers = [];
  let attempts = 0;
  const posted = c.CommandTracking.post(async () => {attempts++; throw Error('lost acceptance');}, {commandId: id, charId: 7,
    setTimer: callback => {timers.push(callback); return callback;}, clearTimer() {}}).catch(error => error);
  await flush();
  if (at === 2) {assert.equal(timers.length, 1); timers.shift()(); await flush();}
  assert.equal(attempts, at); assert.equal(JSON.parse(shared.data.get(key)).entries[0].exhausted, false);
  // The external primitive releases this VM's locks as process death does; storage survives.
  external.die(); // No cooperative pagehide/cancelAll: the dead VM's queued callbacks never run again.
  const next = browser(shared.viewer()); let reads = 0, controls = 0;
  const r = replay(next, async (_cid, commandId) => {
    reads++; assert.equal(commandId, id);
    assert.equal(JSON.parse(shared.data.get(key)).entries[0].exhausted, true, 'crash recovery is persistent before C8');
    throw Object.assign(Error('missing'), {status: 404});
  }, async () => {controls++; return terminal;});
  try {
    await flush(); assert.equal(reads, 1); assert.equal(controls, 1); assert.equal(attempts, at);
    assert.equal(next.StateDelta.commands.latest(id)?.status, 'ABANDONED');
    assert.equal(JSON.parse(shared.data.get(key)).entries.length, 0);
    r.opened(); r.full({epoch: 'a'}); await flush(); assert.equal(controls, 1);
  } finally {r.closed(); next.CommandTracking.cancelAll(); c.CommandTracking.cancelAll(); await posted;}
});

test('a different live viewer cannot exhaust or abandon an original chain waiting for its next resend', async () => {
  const shared = origin(), external = shared.viewer(), c = browser(external), timers = []; let attempts = 0;
  const posted = c.CommandTracking.post(async () => {attempts++; throw Error('lost');}, {commandId: id, charId: 7,
    setTimer: callback => {timers.push(callback); return callback;}, clearTimer() {}}).catch(error => error);
  await flush(); assert.equal(attempts, 1);
  const next = browser(shared.viewer()); let controls = 0, reads = 0;
  const r = replay(next, async () => {reads++; throw Object.assign(Error('404'), {status: 404});}, async () => {controls++; return terminal;});
  try {
    await flush(); assert.equal(reads, 1); assert.equal(controls, 0);
    assert.equal(JSON.parse(shared.data.get(key)).entries[0].exhausted, false);
    timers.shift()(); await flush(); assert.equal(attempts, 2, 'the original still owns its resend chain');
  } finally {r.closed(); next.CommandTracking.cancelAll(); c.CommandTracking.cancelAll(); external.die(); await posted;}
});
