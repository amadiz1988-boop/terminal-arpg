// G8L-211 W2-B C1/C2 (指令結果推送合約 v0.4 §6, §12.1, flow-verify 5a/5b/5c, P1/P2): the service window opens from the pushed
// CONFIRMED command frame (raw receipt, no snapshot/controller) joined with the pushed live fields, then ONE read of the service
// data; a REJECTED frame shows its reason at once. Before W2-B the session waited 90 s for a row carrying snapshot+controller
// that nothing pushes and ended with SERVICE_ENTRY_WAIT_TIMEOUT. Bus timers run 60× faster (90 s → 1.5 s) so a regression fails fast.
import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { runInNewContext } from 'node:vm';
import { ServiceEntrySession } from '../ops/ro-stack/dashboard/service-entry-session.mjs';
import { serviceEntryMessage } from '../ops/ro-stack/dashboard/service-entry-messages.mjs';

const vmContext = { setTimeout, clearTimeout };
vmContext.globalThis = vmContext;
runInNewContext(readFileSync(new URL('../ops/ro-stack/dashboard/state-delta.js', import.meta.url), 'utf8'), vmContext);
const commandId = '423e4567-e89b-42d3-a456-426614174000';
const stopId = '523e4567-e89b-42d3-a456-426614174000';
const flush = async (n = 4) => { for (let i = 0; i < n; i += 1) await new Promise((resolve) => setImmediate(resolve)); };
const memory = () => { const m = new Map(); return { m, getItem: (k) => m.get(k) ?? null, setItem: (k, v) => m.set(k, String(v)), removeItem: (k) => m.delete(k) }; };
const hubReceipt = { operation: 'SERVICE_ENTER', status: 'CONFIRMED', commandId, serviceKind: 'KAFRA', npcName: '#G8L_HubStorage',
  targetMap: 'g8l_hub', originMap: 'g8l_hub', entryMode: 'SAME_MAP', x: 20, y: 18, travelMode: 'HUB_DIRECT', ready: true, resultingRevision: 51 };
const kafraSnapshot = { charId: 7, accountId: 8, revision: 51, consistent: true, available: true, map: 'g8l_hub',
  service: { npc: '#G8L_HubStorage', map: 'g8l_hub', storageMenuIndex: 1 }, inventory: [], storage: [] };
const row = (status, reasonCode = null, extra = {}) => ({ commandId, charId: 7, action: 'service_enter', status, reasonCode,
  expectedRevision: 50, resultingRevision: null, confirmedAt: null, receipt: null, ...extra });

function harness({ agentMode = 'PERSISTENT_IDLE' } = {}) {
  const bus = vmContext.StateDelta.createCommandBus({ setTimer: (fn, ms) => setTimeout(fn, Math.ceil(ms / 60)), clearTimer: clearTimeout });
  globalThis.StateDelta = { commands: bus };
  const reads = [], states = [], storage = memory(), bodies = [];
  const request = async (path, options) => {
    reads.push(`${options?.method ?? 'GET'} ${path}`);
    if (options?.body) bodies.push(JSON.parse(options.body));
    if (path === '/api/ro/agents/7/ownership')
      return { ownership: { charId: 7, owner: 'SERVER_AGENT', ownershipState: 'SERVER_AGENT', agentEnabled: true, revision: 50, agentMode } };
    if (path === '/api/automation') return { command: { commandId: stopId, charId: 7, action: 'stop_farm', status: 'QUEUED', reasonCode: null } };
    if (path === '/api/ro/agents/7/ownership/commands' && options?.method === 'POST') return { command: row('QUEUED') };
    if (path === '/api/kafra') return kafraSnapshot;
    throw new Error(`unexpected read ${path}`);
  };
  const session = new ServiceEntrySession({ request, storage, newId: (() => { const ids = agentMode === 'SERVICE_FAILED' ? [stopId, commandId] : [commandId]; return () => ids.shift(); })(),
    update: (state, detail) => states.push([state, detail]) });
  bus.observe(7, 'full', { map: 'g8l_hub', mode: 'PERSISTENT_IDLE', rev: 50, owner: 'SERVER_AGENT', own: 'SERVER_AGENT', resident: true });
  return { bus, session, reads, states, storage, bodies };
}

test('P1: a pushed CONFIRMED frame opens the service with one service read and no command GET', async () => {
  const h = harness();
  const started = Date.now();
  const entering = h.session.enter('KAFRA', 7, async () => 'ended');
  await flush();
  h.bus.observe(7, 'delta', { mode: 'SERVICE_INTERACTION', rev: 51 });
  h.bus.deliver({ type: 'command', command: row('CONFIRMED', null, { resultingRevision: 51, receipt: hubReceipt, confirmedAt: 1 }) });
  assert.equal(await entering, true);
  assert.equal(h.session.state, 'READY');
  assert.ok(Date.now() - started < 500, `READY in ${Date.now() - started} ms`);
  assert.deepEqual(h.reads, ['GET /api/ro/agents/7/ownership', 'POST /api/ro/agents/7/ownership/commands', 'GET /api/kafra']);
  assert.deepEqual(h.states.at(-1)[1].snapshot, kafraSnapshot);
});

test('P2: a pushed REJECTED frame shows its reason at once and frees the request id', async () => {
  const h = harness();
  const started = Date.now();
  const entering = h.session.enter('KAFRA', 7, async () => 'ended');
  await flush();
  h.bus.deliver({ type: 'command', command: row('REJECTED', 'SERVICE_ENTRY_ACTIVITY_BUSY') });
  assert.equal(await entering, false);
  assert.equal(h.session.state, 'ERROR');
  assert.equal(h.states.at(-1)[1], 'SERVICE_ENTRY_ACTIVITY_BUSY');
  assert.ok(Date.now() - started < 500);
  assert.match(serviceEntryMessage(h.states.at(-1)[1]), /其他行動/);
  assert.equal(h.storage.m.size, 0);
  assert.ok(!h.reads.includes('GET /api/kafra'), 'a refused entry reads no service data');
});

test('C1: a receipt whose map the pushed live fields have already left (newer revision) is refused, not opened', async t => {
  const h = harness(); t.after(() => h.session.detach());
  const entering = h.session.enter('KAFRA', 7, async () => 'ended');
  let completed = false; void entering.then(() => { completed = true; });
  await flush();
  h.bus.observe(7, 'full', { map: 'prt_fild08', mode: 'AUTO_FARM', rev: 60, owner: 'SERVER_AGENT', own: 'SERVER_AGENT', resident: true });
  h.bus.deliver({ type: 'command', command: row('CONFIRMED', null, { resultingRevision: 51, receipt: hubReceipt, confirmedAt: 1 }) });
  await flush(); assert.equal(completed, true, 'a stale receipt closes without waiting for another frame');
  assert.equal(await entering, false);
  assert.equal(h.states.at(-1)[1], 'SERVICE_CHARACTER_UNAVAILABLE');
});

test('C1: UNKNOWN_CLOSED closes; UNCERTAIN keeps the same request observed until terminal', async () => {
  for (const uncertain of [false, true]) {
    const h = harness(); let completed = false;
    const entering = h.session.enter('KAFRA', 7, async () => 'ended');
    entering.then(() => { completed = true; });
    await flush();
    if (uncertain) {
      h.bus.deliver({type:'command', command:row('ACCEPTED', 'SERVICE_ENTRY_RESULT_UNKNOWN')});
      await flush();
      assert.equal(completed, false, 'UNCERTAIN is not the end of tracking');
      assert.equal(h.session.state, 'CHECKING');
      assert.equal(h.storage.m.size, 1);
      assert.deepEqual([...h.bus.pending()], [commandId]);
      assert.deepEqual(h.reads, ['GET /api/ro/agents/7/ownership', 'POST /api/ro/agents/7/ownership/commands']);
    }
    h.bus.deliver({type:'command', command:row('CANCELLED', 'AGENT_QUARANTINED_RESULT_UNKNOWN')});
    assert.equal(await entering, false);
    assert.equal(h.states.at(-1)[1], 'COMMAND_UNKNOWN_CLOSED');
    assert.equal(h.storage.m.size, 0);
    assert.equal(h.bus.pending().length, 0);
    assert.deepEqual(h.reads, ['GET /api/ro/agents/7/ownership', 'POST /api/ro/agents/7/ownership/commands']);
  }
  assert.equal(serviceEntryMessage('COMMAND_UNKNOWN_CLOSED'), '結果未定（已結案），請以目前的背包、倉庫與金錢為準');
});

test('C2: SERVICE_FAILED stop joins the pushed stop result with live PERSISTENT_IDLE, then enters on the live revision', async () => {
  const h = harness({ agentMode: 'SERVICE_FAILED' });
  const entering = h.session.enter('KAFRA', 7, async () => 'ended');
  await flush();
  h.bus.deliver({ type: 'command', command: { commandId: stopId, charId: 7, action: 'stop_farm', status: 'CONFIRMED', reasonCode: null, resultingRevision: 51 } });
  await flush();
  assert.ok(!h.reads.some((r) => r.startsWith('POST /api/ro/agents/7/ownership/commands')), 'no entry before live PERSISTENT_IDLE');
  h.bus.observe(7, 'delta', { mode: 'PERSISTENT_IDLE', rev: 52 });
  await flush(8);
  const post = h.reads.indexOf('POST /api/ro/agents/7/ownership/commands');
  assert.ok(post > 0);
  assert.equal(h.bodies.find((b) => b.action === 'service_enter').expectedRevision, 52, 'expected revision from the pushed live rev');
  h.bus.deliver({ type: 'command', command: row('REJECTED', 'stale_revision') });
  assert.equal(await entering, false);
  assert.equal(h.states.at(-1)[1], 'stale_revision');
  assert.ok(!h.reads.includes('GET /api/ro/agents/7/ownership/commands/' + stopId), 'the stop is never re-read');
});
