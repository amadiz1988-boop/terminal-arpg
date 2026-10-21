import test from 'node:test';
import assert from 'node:assert/strict';
import vm from 'node:vm';
import {readFileSync} from 'node:fs';

const owner = {accountId: 3, charId: 7};
const id = '10000000-0000-4000-8000-000000000054';
const terminal = {commandId: id, charId: 7, status: 'ABANDONED', reasonCode: 'COMMAND_NOT_DELIVERED'};
const flush = async () => {for (let i = 0; i < 12; i++) await new Promise(resolve => setImmediate(resolve));};
const fastTimers = {setTimer: callback => {queueMicrotask(callback); return 1;}, clearTimer() {}};
function external() {
  const data = new Map(), queue = new Map();
  const storage = {getItem: key => data.get(key) ?? null, setItem: (key, value) => data.set(key, value)};
  const locks = {request(key, _options, callback) {
    const next = (queue.get(key) ?? Promise.resolve()).then(callback);
    queue.set(key, next.catch(() => {})); return next;
  }};
  return {storage, locks};
}
function browser(shared = external()) {
  const c = vm.createContext({setTimeout, clearTimeout, AbortController, console, localStorage: shared.storage, navigator: {locks: shared.locks}});
  for (const file of ['state-delta.js', 'command-tracking.js', 'state-delta-commands.js'])
    vm.runInContext(readFileSync(new URL(`../ops/ro-stack/dashboard/${file}`, import.meta.url), 'utf8'), c);
  c.stateWriter = {token: () => 'a', isCurrent: () => true, recoveryScope: () => owner};
  const journal = c.CommandTracking.createRecoveryJournal({...shared, viewer: 'fixture'});
  return {c, journal};
}
const exhaust = c => c.CommandTracking.post(async () => {throw Error('lost');}, {commandId: id, charId: 7, ...fastTimers});
const replay = (c, read, abandon = null, options = {}) => c.StateDelta.createCommandReplay({bus: c.StateDelta.commands,
  charId: () => 7, read, abandon, ...options});

// A second caller must not reset the original identity's transport budget, even across VMs.
test('a previously registered identity cannot start another original POST loop', async () => {
  const shared = external(), {c} = browser(shared);
  await assert.rejects(exhaust(c), {acceptanceExhausted: true});
  for (const next of [c, browser(shared).c]) {
    let attempts = 0;
    await assert.rejects(next.CommandTracking.post(async () => {attempts++; return {};}, {commandId: id, charId: 7, ...fastTimers}),
      error => error.acceptanceUnknown === true && !error.data?.admission);
    assert.equal(attempts, 0, 're-entry must never issue the old original operation again');
  }
});

test('a received refusal remains the server reply when local cleanup fails, without another transport', async () => {
  const shared = external(), {c} = browser(shared); let attempts = 0;
  const result = {response: {ok: false, status: 422}, data: {admission: 'refused', code: 'INVALID_ITEM'}};
  const received = await c.CommandTracking.post(async () => {
    attempts++; shared.storage.setItem = () => {throw Error('storage disabled after HTTP');}; return result;
  }, {commandId: id, charId: 7, ...fastTimers}).catch(error => error);
  assert.equal(received, result, 'local cleanup cannot replace authoritative HTTP admission');
  assert.equal(attempts, 1);
});

test('C8 drains all 256 durable IDs with eight slots and coalesces overlapping recovery triggers', async () => {
  const {c, journal} = browser(), ids = Array.from({length: 256}, (_, i) => `10000000-0000-4000-8000-${String(i).padStart(12, '0')}`);
  for (const key of ids) await journal.begin(owner, key);
  const releases = [], reads = []; let active = 0, maximum = 0;
  const r = replay(c, (_cid, key) => new Promise(resolve => {
    reads.push(key); maximum = Math.max(maximum, ++active);
    releases.push(() => {active--; resolve({...terminal, commandId: key});});
  }));
  try {
    r.opened(); r.full({epoch: 'a'}); await flush();
    assert.equal(reads.length, 8); r.lost(); await flush(); assert.equal(reads.length, 8);
    while (releases.length) {for (const release of releases.splice(0)) release(); await flush();}
    assert.equal(maximum, 8); assert.equal(reads.length, 256); assert.equal(new Set(reads).size, 256);
    assert.equal((await journal.pending(owner)).length, 0);
  } finally {r.closed(); c.CommandTracking.cancelAll();}
});

test('a queued ID closed by push is not read when a C8 slot later opens', async () => {
  const {c, journal} = browser(), ids = Array.from({length: 9}, (_, i) => `20000000-0000-4000-8000-${String(i).padStart(12, '0')}`);
  for (const key of ids) await journal.begin(owner, key);
  const releases = [], reads = [];
  const r = replay(c, (_cid, key) => new Promise(resolve => {reads.push(key); releases.push(() => resolve(null));}));
  try {
    r.opened(); r.full({epoch: 'a'}); await flush(); assert.equal(reads.length, 8);
    c.StateDelta.commands.deliver({command: {...terminal, commandId: ids[8]}}); await flush();
    for (const release of releases.splice(0)) release(); await flush();
    assert.equal(reads.length, 8, 'push already settled the ninth ID');
  } finally {r.closed(); c.CommandTracking.cancelAll();}
});

test('foreign-account C8 rows cannot settle the bus or clear the original owner journal', async () => {
  const {c, journal} = browser(); await journal.begin(owner, id);
  const r = replay(c, async () => ({...terminal, accountId: 4}));
  try {
    r.opened(); r.full({epoch: 'a'}); await flush();
    assert.equal(c.StateDelta.commands.latest(id), null);
    assert.equal((await journal.pending(owner)).length, 1);
  } finally {r.closed();}
});

test('a pushed terminal during Retry-After cancels that ID retry even without an observer', async () => {
  const {c, journal} = browser(); await journal.begin(owner, id);
  const timers = new Map(); let reads = 0, timer = 0;
  const r = replay(c, async () => {reads++; throw Object.assign(Error('busy'), {status: 503, retryAfterMs: 1});}, null,
    {setTimer: callback => {timers.set(++timer, callback); return timer;}, clearTimer: key => timers.delete(key)});
  try {
    r.opened(); r.full({epoch: 'a'}); await flush(); assert.equal(reads, 1); assert.equal(timers.size, 1);
    c.StateDelta.commands.deliver({command: terminal}); await flush();
    for (const callback of [...timers.values()]) callback(); await flush();
    assert.equal(reads, 1, 'an authoritative terminal ends the bounded 503 retry');
  } finally {r.closed();}
});

test('C8 terminal retry can clear a journal after an earlier terminal cleanup storage failure', async () => {
  const shared = external(), {c, journal} = browser(shared); await journal.begin(owner, id);
  const write = shared.storage.setItem;
  shared.storage.setItem = () => {throw Error('temporary quota');};
  c.StateDelta.commands.deliver({command: terminal}); await flush();
  shared.storage.setItem = write;
  assert.equal((await journal.pending(owner)).length, 1);
  const r = replay(c, async () => terminal);
  try {
    r.opened(); r.full({epoch: 'a'}); await flush();
    assert.equal((await journal.pending(owner)).length, 0, 'duplicate cached terminal still retries metadata cleanup');
  } finally {r.closed();}
});

test('a pending storage lock has a bounded deadline and late grant cannot mutate it', async () => {
  const shared = external(), {c} = browser(shared), timers = new Map(); let grant, heldSignal, n = 0;
  c.setTimeout = (callback, ms) => {assert.ok(ms > 0 && ms <= 12000); timers.set(++n, callback); return n;};
  c.clearTimeout = key => timers.delete(key);
  shared.locks.request = (_key, options, callback) => {heldSignal = options.signal; return new Promise(resolve => {grant = () => resolve(callback());});};
  let attempts = 0, settled = false;
  const sent = c.CommandTracking.post(async () => {attempts++;}, {commandId: id, charId: 7, ...fastTimers}).catch(error => error).then(error => {settled = true; return error;});
  await flush(); assert.equal(typeof grant, 'function'); assert.equal(timers.size, 1, 'lock acquisition has its own finite deadline');
  try {
    for (const callback of [...timers.values()]) callback(); await flush();
    assert.equal(settled, true); assert.equal((await sent).data?.admission, 'refused'); assert.equal(heldSignal.aborted, true);
    grant(); await flush(); assert.equal(attempts, 0); assert.equal(shared.storage.getItem('g211-command-recovery:3:7'), null);
    assert.equal(timers.size, 0);
  } finally {c.CommandTracking.cancelAll(); grant();}
});

test('cancelAll settles an outstanding journal read even if Web Locks ignores abort', async () => {
  const shared = external(), {c, journal} = browser(shared); let grant, settled = false;
  shared.locks.request = (_key, _options, callback) => new Promise(resolve => {grant = () => resolve(callback());});
  const pending = journal.pending(owner).catch(error => error).then(result => {settled = true; return result;});
  await flush(); c.CommandTracking.cancelAll(); await flush();
  try {assert.equal(settled, true, 'UI cancellation settles metadata work without waiting for the external lock');}
  finally {grant(); await pending;}
});

test('cancelled standalone journal begin cannot write when an abort-ignoring lock eventually grants', async () => {
  const shared = external(), {c, journal} = browser(shared); let grant;
  shared.locks.request = (_key, _options, callback) => new Promise(resolve => {grant = () => resolve(callback());});
  const pending = journal.begin(owner, id).catch(error => error);
  await flush(); c.CommandTracking.cancelAll(); await pending;
  grant(); await flush();
  assert.equal(shared.storage.getItem('g211-command-recovery:3:7'), null, 'no isCurrent callback is required for the abort guard');
});

test('new C8 snapshots remove obsolete queued identities without evicting any still-unknown work', async () => {
  const {c, journal} = browser(), first = Array.from({length: 256}, (_, i) => `30000000-0000-4000-8000-${String(i).padStart(12, '0')}`);
  const second = first.map(key => key.replace(/^3/, '4'));
  for (const key of first) await journal.begin(owner, key);
  const releases = [], reads = [];
  const r = replay(c, (_cid, key) => new Promise(resolve => {reads.push(key); releases.push(() => resolve({...terminal, commandId: key}));}));
  try {
    r.opened(); r.full({epoch: 'a'}); await flush(); assert.equal(reads.length, 8);
    for (const key of first) c.StateDelta.commands.deliver({command: {...terminal, commandId: key}});
    await flush(); assert.equal((await journal.pending(owner)).length, 0);
    for (const key of second) await journal.begin(owner, key);
    r.lost(); await flush();
    while (releases.length) {for (const release of releases.splice(0)) release(); await flush();}
    assert.equal(reads.length, 264, 'only the original eight active reads plus the latest 256 durable IDs');
    assert.equal(reads.filter(key => first.includes(key)).length, 8, 'evicted bus cache entries do not resurrect deleted metadata');
    assert.equal(new Set(reads).size, reads.length);
    assert.equal((await journal.pending(owner)).length, 0);
  } finally {r.closed(); c.CommandTracking.cancelAll();}
});
