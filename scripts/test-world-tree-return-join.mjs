// G8L-211 W2-B C3 (指令結果推送合約 v0.4 §5, §12.1, flow-verify item 4/P3): 「回世界樹」 decides arrival from the pushed Native live
// fields map==='g8l_hub' && mode==='PERSISTENT_IDLE' (waitJoin), even when no command frame ever arrives. Before W2-B the
// flow waited for a command row carrying a controller that nothing pushes, and failed with HUB_RETURN_TIMEOUT after 75 s.
import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { runInNewContext } from 'node:vm';
import { createHubReturn, HUB_RETURN_MESSAGES } from '../ops/ro-stack/dashboard/world-tree-return.mjs';

const vmContext = { setTimeout, clearTimeout };
vmContext.globalThis = vmContext;
runInNewContext(readFileSync(new URL('../ops/ro-stack/dashboard/state-delta.js', import.meta.url), 'utf8'), vmContext);
const requestId = '323e4567-e89b-42d3-a456-426614174000';
const flush = async (n = 4) => { for (let i = 0; i < n; i += 1) await new Promise((resolve) => setImmediate(resolve)); };
const memory = () => { const m = new Map(); return { getItem: (k) => m.get(k) ?? null, setItem: (k, v) => m.set(k, String(v)), removeItem: (k) => m.delete(k) }; };
const TIMEOUT_MS = 1500; // stands in for the 75 s deadline so a regression fails fast instead of hanging

function harness() {
  const bus = vmContext.StateDelta.createCommandBus();
  globalThis.StateDelta = { commands: bus };
  const calls = [], overlay = { shown: 0, hidden: 0, show() { this.shown += 1; }, hide() { this.hidden += 1; } }, notes = [];
  const request = async (path, options) => {
    calls.push(path);
    if (path === '/api/ro/agents/7/controller') return { liveStatus: { fresh: true, map: 'prt_fild08' }, agentMode: 'AUTO_FARM' };
    if (path === '/api/world-map-teleport' && options?.method === 'POST')
      return { reason: 'WORLD_MAP_TELEPORT_QUEUED', command: { commandId: requestId, charId: 7, action: 'stop_farm', status: 'QUEUED', reasonCode: null } };
    throw new Error(`unexpected read ${path}`);
  };
  const hub = createHubReturn({ request, overlay, notify: (text, kind) => notes.push([text, kind]), timeoutMs: TIMEOUT_MS,
    newId: () => requestId, storage: memory() });
  bus.observe(7, 'full', { map: 'prt_fild08', mode: 'AUTO_FARM', rev: 40 });
  return { bus, hub, calls, overlay, notes };
}

test('C3: map + mode pushes alone (no command frame) settle ARRIVED; no read after the POST', async t => {
  const h = harness(); t.after(() => h.hub.detach());
  const started = Date.now();
  const run = h.hub.run(7); let observed = null; void run.then(value => { observed = value; });
  await flush();
  h.bus.observe(7, 'delta', { mode: 'PERSISTENT_IDLE', rev: 41 }); // farm stopped, still in the field
  await flush();
  h.bus.observe(7, 'full', { map: 'g8l_hub', mode: 'PERSISTENT_IDLE', rev: 42 }); // teleport → Native full
  await flush(); assert.equal(observed?.status, 'ARRIVED', 'live arrival must settle without another command frame');
  const result = await run;
  assert.equal(result.status, 'ARRIVED');
  assert.ok(Date.now() - started < 500, `settled in ${Date.now() - started} ms`);
  assert.deepEqual(h.calls, ['/api/ro/agents/7/controller', '/api/world-map-teleport']);
  assert.equal(h.overlay.hidden, 1);
  assert.equal(h.notes.at(-1)[0], HUB_RETURN_MESSAGES.ARRIVED);
});

test('C3: arriving on the hub while still farming is not an arrival (W2 fix5: past the deadline it keeps waiting, not FAILED)', async t => {
  const h = harness(); t.after(() => h.hub.detach());
  const run = h.hub.run(7);
  let done = false, observed = null; void run.then(value => { done = true; observed = value; });
  await flush();
  h.bus.observe(7, 'full', { map: 'g8l_hub', mode: 'AUTO_FARM', rev: 41 });
  await new Promise((resolve) => setTimeout(resolve, TIMEOUT_MS + 100));
  assert.equal(done, false, 'not an arrival, and the deadline is not a failure');
  assert.equal(h.overlay.hidden, 0);
  h.bus.observe(7, 'delta', { mode: 'PERSISTENT_IDLE', rev: 42 });
  await flush(); assert.equal(observed?.status, 'ARRIVED', 'live mode must release the original indefinite join');
  assert.equal((await run).status, 'ARRIVED');
});

test('C3: a REJECTED command frame ends the wait at once with its reason (P2/P6)', async t => {
  const h = harness(); t.after(() => h.hub.detach());
  const started = Date.now();
  const run = h.hub.run(7);
  await flush();
  let observed = null; void run.then(value => { observed = value; });
  h.bus.deliver({ command: { commandId: requestId, charId: 7, action: 'world_map_teleport', status: 'REJECTED', reasonCode: 'WORLD_MAP_BUSY' } });
  await flush(); assert.equal(observed?.status, 'FAILED', 'terminal refusal must release the join without another frame');
  const result = await run;
  assert.equal(result.status, 'FAILED');
  assert.equal(result.reason, 'WORLD_MAP_BUSY');
  assert.ok(Date.now() - started < 500);
  assert.equal(h.notes.at(-1)[0], HUB_RETURN_MESSAGES.WORLD_MAP_BUSY);
});

test('C3: UNKNOWN_CLOSED (CANCELLED + RUNTIME_RESTARTED_RESULT_UNKNOWN) ends with the closed text, not a failure code', async t => {
  const h = harness(); t.after(() => h.hub.detach());
  const run = h.hub.run(7);
  await flush();
  let observed = null; void run.then(value => { observed = value; });
  h.bus.deliver({ command: { commandId: requestId, charId: 7, action: 'world_map_teleport', status: 'CANCELLED', reasonCode: 'RUNTIME_RESTARTED_RESULT_UNKNOWN' } });
  await flush(); assert.equal(observed?.reason, 'COMMAND_UNKNOWN_CLOSED', 'closed result must release the join without another frame');
  const result = await run;
  assert.equal(result.reason, 'COMMAND_UNKNOWN_CLOSED');
  assert.equal(h.notes.at(-1)[0], '結果未定（已結案），請以目前的背包、倉庫與金錢為準');
});

test('C3: CONFIRMED plus the hub map without a mode field (Native without #63) is an arrival', async () => {
  const h = harness();
  h.bus.observe(7, 'full', { map: 'prt_fild08', rev: 40 });
  const run = h.hub.run(7);
  await flush();
  h.bus.observe(7, 'full', { map: 'g8l_hub', rev: 42 });
  h.bus.deliver({ command: { commandId: requestId, charId: 7, action: 'world_map_teleport', status: 'CONFIRMED', reasonCode: null, resultingRevision: 42 } });
  assert.equal((await run).status, 'ARRIVED');
});
