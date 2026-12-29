// G8L-211 W-SETTLE P8 (contract v0.4 §12.3): the first "set farm map" confirms configure_supply_policy before
// the live-status export carries that revision. ensureIdleFarmSupplyPolicy now waits for the next Native live push
// (event-driven, ≤3 s) and then takes that revision from the relay mirror (0 SQL). Before the fix the first press answered 503 SUPPLY_PREFLIGHT_UNAVAILABLE.
// Native does not push after configure_supply_policy yet (needs notify_confirmed there): until that Native version
// is deployed the push never comes, the 3 s cap expires and the press answers 503 (player may press again).
// The cap expiry never triggers a DB read.
// Source regression only: the actual dashboard function runs in a VM; SQL, Native and the hub are fakes.
import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import { runInNewContext } from 'node:vm';
import { resolve, join } from 'node:path';
import { pathToFileURL } from 'node:url';
import { createFarmOperationLifecycle } from '../ops/ro-stack/dashboard/farm-operation-lifecycle.mjs';
import { assertHandlerNativeWaitAllowed, withLegacyHandlerNativeWaitPermit } from '../ops/ro-stack/persistent-agent/handler-native-wait-context.mjs';

const stack = resolve(process.env.W_SETTLE_STACK_ROOT ?? join(import.meta.dirname, '../ops/ro-stack'));
const { awaitLiveRevision } = await import(pathToFileURL(join(stack, 'persistent-agent/await-live-revision.mjs')))
  .catch(() => ({ awaitLiveRevision: null }));
const source = await readFile(join(stack, 'dashboard.mjs'), 'utf8');
const start = source.indexOf('async function ensureIdleFarmSupplyPolicy(');
const end = source.indexOf('// G8L-197: one press = one request id.', start);
assert.ok(start >= 0 && end > start, 'ensureIdleFarmSupplyPolicy found');
const body = source.slice(start, end);
class HttpError extends Error { constructor(statusCode, message) { super(message); this.statusCode = statusCode; } }

class FakeRelay {
  constructor(watched = true) { this.listeners = new Set(); this.rev = 7; this.watched = watched; }
  mirror(id) { return id === 2 ? { epoch: 'e1', seq: 1, f: { rev: this.rev } } : null; }
  watching(id) { return id === 2 && this.watched; }
  onEvent(listener) { this.listeners.add(listener); return () => this.listeners.delete(listener); }
  push(rev) { this.rev = rev; for (const listener of [...this.listeners]) listener({ type: 'delta', cid: 2, f: { rev } }); }
}

// Native model: configure_supply_policy confirms revision 8 at once; the live-status row follows `exportDelayMs`
// later, and (when `push`) the frame with rev 8 right after the export.
function setup({ relay = new FakeRelay(), exportDelayMs = 20, push = true, exportedRevision = 8, policy = false,
  mode = 'PERSISTENT_IDLE', setTimer = setTimeout } = {}) {
  let db = { revision: 7 };
  const reads = { controller: 0 }, waits = [], configured = [];
  // The state row holds the confirmed revision at once; only the live-status export lags.
  const view = () => ({ available: true, controller: 'SERVER_AGENT', agentMode: 'PERSISTENT_IDLE', revision: Math.max(8, db.revision),
    liveStatus: { fresh: true, revision: db.revision, map: 'g8l_hub' } });
  const context = { assertHandlerNativeWaitAllowed, withLegacyHandlerNativeWaitPermit, HttpError, Number, Object, SERVER_AGENT_OWNER: 'SERVER_AGENT', farmOperations: createFarmOperationLifecycle(),
    getOwnershipStatus: async () => ({ revision: 7, targetRules: policy ? { supplyPolicy: {} } : {} }),
    configureSavedNativeSupplyPolicy: async () => {
      configured.push(1);
      const exportTimer = setTimeout(() => { db = { revision: exportedRevision }; if (push) relay.push(exportedRevision); }, exportDelayMs);
      if (exportDelayMs >= 10_000) exportTimer.unref(); // never meant to fire
      return { applied: true, command: { status: 'CONFIRMED', resultingRevision: 8 } };
    },
    readCharacterControllerStatus: async () => { reads.controller++; return view(); },
    // W-S-12: after the wait the controller is the entry read with the pushed fields laid over it (0 SQL)
    mirrorControllerStatus: (_base, charId, min) => (Number(relay.mirror(charId)?.f.rev) >= min ? view() : null),
    awaitLiveRevision: (charId, revision, timeoutMs) => {
      waits.push({ charId, revision, timeoutMs });
      return awaitLiveRevision(relay, charId, revision, timeoutMs, { setTimer, live: relay });
    },
  };
  const ensure = runInNewContext(`${body}\nensureIdleFarmSupplyPolicy`, context);
  const controller = { agentMode: mode, revision: 7, liveStatus: { fresh: true, revision: 7, map: 'g8l_hub' } };
  return { reads, waits, configured, relay,
    run: async () => {
      try { return { value: await ensure({ accountId: 1, characterId: 2 }, controller) }; }
      catch (error) { return { statusCode: error.statusCode, error: error.message }; }
    } };
}
let checks = 0;

// 1. P8 (flow-verify 1a, 6/6): after the Native fix (notify_confirmed after configure_supply_policy) the first
//    press passes at once when the push carries the confirmed revision.
{
  const s = setup(), started = Date.now();
  const result = await s.run();
  console.log(JSON.stringify({ case: 'first-set-farm-map', statusCode: result.statusCode ?? 200, error: result.error ?? null,
    liveRevision: result.value?.liveStatus?.revision ?? null, reads: s.reads, waits: s.waits.length, elapsedMs: Date.now() - started }));
  assert.equal(result.error, undefined, `first press must pass, got ${result.statusCode} ${result.error}`);
  assert.equal(result.value.liveStatus.revision, 8);
  assert.equal(s.reads.controller, 0, 'W-S-12: the pushed revision comes from the mirror, no DB read after the push');
  assert.deepEqual(s.waits.map(({ charId, revision }) => [charId, revision]), [[2, 8]]);
  assert.equal(s.relay.listeners.size, 0);
  checks++;
}

// 2. No push (Native not fixed yet / push lost), even though the periodic export already landed: the 3 s cap ends
//    the wait and the press fails closed with 503. NO DB read after the timed wait.
{
  const timers = [];
  const s = setup({ push: false, exportDelayMs: 0, setTimer: (fn, ms) => { timers.push(ms); return { unref() {}, handle: setTimeout(fn, 5) }; } });
  const result = await s.run();
  assert.equal(result.statusCode, 503); assert.equal(result.error, 'SUPPLY_PREFLIGHT_UNAVAILABLE');
  assert.deepEqual(timers, [3000]); assert.equal(s.reads.controller, 0, 'cap expiry never re-reads the DB');
  assert.equal(s.relay.listeners.size, 0);
  checks++;
}

// 3. No viewer holds the channel: no push can come, no wait at all, fail-closed 503 without a DB read.
{
  const timers = [];
  const s = setup({ relay: new FakeRelay(false), push: false, exportDelayMs: 60_000,
    setTimer: (fn, ms) => { timers.push(ms); return { unref() {}, handle: setTimeout(fn, ms) }; } });
  const started = Date.now();
  const result = await s.run();
  assert.equal(result.statusCode, 503); assert.equal(result.error, 'SUPPLY_PREFLIGHT_UNAVAILABLE');
  assert.equal(timers.length, 0); assert.ok(Date.now() - started < 1000); assert.equal(s.reads.controller, 0);
  checks++;
}

// 3b. A newer press supersedes the waiting request: the wait ends at once (not after 3 s), nothing is read.
{
  const farmOperations = createFarmOperationLifecycle();
  const relay = new FakeRelay();
  let release; const gate = new Promise(r => { release = r; });
  const started = Date.now();
  const first = farmOperations.run(2, async () => {
    release();
    const reached = await awaitLiveRevision(relay, 2, 8, 3000, { onAbort: wake => farmOperations.onSuperseded(wake), live: relay });
    return { reached, listeners: relay.listeners.size };
  });
  await gate; await new Promise(r => setImmediate(r));
  assert.equal(relay.listeners.size, 1);
  farmOperations.cancel(2, async () => {});
  const result = await first;
  assert.equal(result.reached, false); assert.equal(result.listeners, 0); assert.ok(Date.now() - started < 1000);
  checks++;
}

// 3c. Already superseded when the wait would start: the wake fires at once.
{
  const farmOperations = createFarmOperationLifecycle();
  let woke = 0, open; const gate = new Promise(r => { open = r; });
  const running = farmOperations.run(2, async () => { await gate; farmOperations.onSuperseded(() => { woke++; }); });
  await new Promise(r => setImmediate(r));
  const cancelling = farmOperations.cancel(2, async () => {}); // bumps the generation from outside the operation
  open(); await running.catch(() => {}); await cancelling;
  assert.equal(woke, 1);
  checks++;
}

// 4. A newer revision than the confirmed one is a conflict, never a pass.
{
  const s = setup({ exportedRevision: 9 });
  const result = await s.run();
  assert.equal(result.statusCode, 409); assert.equal(result.error, 'revision_conflict'); assert.equal(s.reads.controller, 0);
  checks++;
}

// 5. Policy already saved, or not idle: no command, no wait, no extra read.
for (const options of [{ policy: true }, { mode: 'AUTO_FARM' }]) {
  const s = setup(options);
  const result = await s.run();
  assert.equal(result.error, undefined); assert.equal(s.configured.length, 0);
  assert.equal(s.waits.length, 0); assert.equal(s.reads.controller, 0);
  checks++;
}

// 6. Static: no timer/sleep loop; exactly one wait and one mirror read (0 SQL) after confirmation.
assert.doesNotMatch(body, /\bsleep\(|setTimeout|setInterval|while\s*\(|for\s*\(/);
assert.equal((body.match(/awaitLiveRevision\(/g) ?? []).length, 1);
assert.equal((body.match(/readCharacterControllerStatus\(/g) ?? []).length, 0);
assert.equal((body.match(/mirrorControllerStatus\(/g) ?? []).length, 1);
checks++;

console.log(`W_SETTLE_SUPPLY_PREFLIGHT_PASS scenarios=${checks} live=NOT_RUN`);
