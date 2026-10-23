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
function replay(c, read, abandon, options = {}) {
  const r = c.StateDelta.createCommandReplay({bus: c.StateDelta.commands, charId: () => 7, read, abandon, ...options});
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

for (const count of [1, 256]) test(`lost abandon reply: ${count} claimed unknown IDs leave the journal after the next reconnect 404`, async () => {
  const shared = origin(), c = browser(shared.viewer());
  const journal = c.CommandTracking.captureRecovery().journal;
  const ids = Array.from({length: count}, (_, i) => `10000000-0000-4000-8000-${String(i + 1).padStart(12, '0')}`);
  const freshId = '10000000-0000-4000-8000-999999999999';
  for (const commandId of ids) await journal.begin(owner, commandId);
  if (count === 256) await assert.rejects(journal.begin(owner, freshId), {code: 'COMMAND_RECOVERY_FULL'});
  let controls = 0, reads = 0;
  const read = async () => {reads++; throw Object.assign(Error('missing'), {status: 404});};
  const abandon = async () => {controls++; throw Error('lost control acknowledgement');};
  const next = browser(shared.viewer()), first = replay(next, read, abandon);
  try {
    await flush();
    assert.equal(controls, count);
    assert.equal(JSON.parse(shared.data.get(key)).entries.length, count, 'the first lost reply does not discard unknown IDs');
    assert.ok(JSON.parse(shared.data.get(key)).entries.every(row => row.exhausted && row.claimed));
    first.closed(); next.CommandTracking.cancelAll();
    const restored = browser(shared.viewer()), second = replay(restored, read, abandon);
    try {
      await flush();
      assert.equal(reads, count * 2, 'one C8 per ID per real re-entry');
      assert.equal(controls, count, 'never resend abandon');
      assert.equal(JSON.parse(shared.data.get(key)).entries.length, 0, 'claimed 404 rows cannot permanently fill the journal');
      for (const commandId of ids) assert.equal(restored.StateDelta.commands.latest(commandId), null, '404 is not a gameplay terminal');
      let sent = 0;
      await restored.CommandTracking.post(async () => {sent++; return {data: {accepted: true}};}, {commandId: freshId, charId: 7});
      assert.equal(sent, 1, 'a fresh command can reach transport after recovery from the 256 cap');
    } finally {second.closed(); restored.CommandTracking.cancelAll();}
  } finally {first.closed(); next.CommandTracking.cancelAll(); c.CommandTracking.cancelAll();}
});

// A claimed row leaves the journal only after a later reconnect's C8 returns 404.
// 503 (even with a legal Retry-After) and a network error are not proof the original is gone.
test('claimed rows survive C8 503 and a network error, then leave only on the next reconnect 404', async () => {
  const shared = origin(), c = browser(shared.viewer());
  const journal = c.CommandTracking.captureRecovery().journal;
  await journal.begin(owner, id);
  const read404 = async () => {throw Object.assign(Error('missing'), {status: 404});};
  const lose = async () => {throw Error('lost control acknowledgement');};
  // A different viewer is the reconnect that can prove the original delivery chain is gone.
  const claimer = browser(shared.viewer()), first = replay(claimer, read404, lose);
  try {
    await flush();
    assert.equal(JSON.parse(shared.data.get(key)).entries.length, 1);
    assert.equal(JSON.parse(shared.data.get(key)).entries[0].claimed, true);
    first.closed(); claimer.CommandTracking.cancelAll(); c.CommandTracking.cancelAll();
    for (const failure of [
      () => {throw Object.assign(Error('busy'), {status: 503, retryAfterMs: 1});},
      () => {throw Error('network');},
    ]) {
      const timers = [];
      const restored = browser(shared.viewer());
      let reads = 0, controls = 0;
      const again = replay(restored, async () => {reads++; return failure();}, async () => {controls++; return terminal;},
        {setTimer: callback => {timers.push(callback); return callback;}, clearTimer() {}});
      try {
        await flush();
        for (const callback of timers.splice(0)) callback();
        await flush();
        assert.equal(controls, 0, 'a non-404 C8 never abandons or forgets a claimed row');
        assert.ok(reads >= 1);
        const rows = JSON.parse(shared.data.get(key)).entries;
        assert.equal(rows.length, 1, 'claimed row stays in the journal');
        assert.equal(rows[0].commandId, id);
        assert.equal(rows[0].claimed, true);
        assert.equal(restored.StateDelta.commands.latest(id), null, 'uncertainty is not a gameplay terminal');
      } finally {again.closed(); restored.CommandTracking.cancelAll();}
    }
    const last = browser(shared.viewer());
    let reads = 0, controls = 0;
    const done = replay(last, async () => {reads++; throw Object.assign(Error('missing'), {status: 404});},
      async () => {controls++; return terminal;});
    try {
      await flush();
      assert.equal(reads, 1);
      assert.equal(controls, 0, 'a later 404 forgets the claimed row and does not resend abandon');
      assert.equal(JSON.parse(shared.data.get(key)).entries.length, 0);
      assert.equal(last.StateDelta.commands.latest(id), null);
    } finally {done.closed(); last.CommandTracking.cancelAll();}
  } finally {first.closed(); c.CommandTracking.cancelAll();}
});

test('delivery lease precedes durable begin and never holds the metadata lock across transport', async () => {
  const shared = origin(), external = shared.viewer(), c = browser(external), deadlines = new Map(); let n = 0, deadlinesAtSend;
  c.setTimeout = (callback, ms) => {assert.ok(ms > 0 && ms <= 12000); deadlines.set(++n, callback); return n;};
  c.clearTimeout = timer => deadlines.delete(timer);
  const setItem = external.storage.setItem;
  external.storage.setItem = (name, value) => {
    assert.ok(shared.held.has(`g211-command-delivery:3:7:${id}`), 'no begin-to-lease crash gap');
    setItem(name, value);
  };
  try {
    const result = await c.CommandTracking.post(async () => {
      assert.ok(shared.held.has(`g211-command-delivery:3:7:${id}`));
      assert.equal(shared.held.has(key), false, 'other IDs can mutate their metadata while HTTP is in flight');
      deadlinesAtSend = deadlines.size;
      return {data: {accepted: true}};
    }, {commandId: id, charId: 7});
    assert.equal(result.data.accepted, true);
    assert.equal(deadlinesAtSend, 0, 'lock acquisition deadlines never span HTTP or resend backoff');
    await flush(); assert.equal(shared.held.size, 0); assert.equal(deadlines.size, 0);
  } finally {c.CommandTracking.cancelAll(); external.die();}
});

test('cancelled abort-ignoring transport releases its delivery lease without clearing the unknown ID', async () => {
  const shared = origin(), external = shared.viewer(), c = browser(external); let sent = 0;
  const posted = c.CommandTracking.post(() => {sent++; return new Promise(() => {});}, {commandId: id, charId: 7}).catch(error => error);
  await flush(); assert.equal(sent, 1); assert.ok(shared.held.has(`g211-command-delivery:3:7:${id}`));
  c.CommandTracking.cancelAll(); const result = await posted; await flush();
  assert.equal(result.name, 'AbortError'); assert.equal(shared.held.size, 0);
  assert.equal(JSON.parse(shared.data.get(key)).entries.length, 1, 'UI cancellation does not decide the Native result');
});

test('direct delivery cancellation releases the acquired browser lease even when its work ignores abort', async () => {
  const shared = origin(), external = shared.viewer(), c = browser(external);
  const journal = c.CommandTracking.createRecoveryJournal({...external, viewer: 'direct'});
  const delivered = journal.delivery(owner, id, () => new Promise(() => {})).catch(error => error);
  await flush(); assert.equal(shared.held.size, 1);
  c.CommandTracking.cancelAll(); const result = await delivered; await flush();
  try {assert.equal(result.name, 'AbortError'); assert.equal(shared.held.size, 0, 'settled delivery releases the Web Locks callback promise');}
  finally {external.die();}
});

test('delivery acquisition deadline settles and a late lease cannot persist or send', async () => {
  const shared = origin(), external = shared.viewer(), c = browser(external), timers = new Map(); let grant, n = 0, sent = 0;
  c.setTimeout = (callback, ms) => {assert.ok(ms > 0 && ms <= 12000); timers.set(++n, callback); return n;};
  c.clearTimeout = timer => timers.delete(timer);
  external.locks.request = (name, options, callback) => new Promise(resolve => {grant = () => resolve(callback({name, mode: options.mode}));});
  const posted = c.CommandTracking.post(() => {sent++;}, {commandId: id, charId: 7}).catch(error => error);
  await flush(); assert.equal(timers.size, 1); assert.equal(shared.data.size, 0);
  for (const callback of [...timers.values()]) callback();
  const result = await posted; assert.equal(result.data?.admission, 'refused');
  grant(); await flush(); assert.equal(sent, 0); assert.equal(shared.data.size, 0); assert.equal(timers.size, 0);
  c.CommandTracking.cancelAll();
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
