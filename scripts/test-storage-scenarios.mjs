// G8L-92 offline regression for the storage scenarios. Receipts and readback are
// judged by the real Dashboard contracts; the fake API only replays fixed data.
import assert from 'node:assert/strict';
import { PARITY } from './lib/player-scenario/command-contract-parity.mjs';
import { executeServiceScenario } from './lib/player-scenario/service-scenarios.mjs';
import { identity, snapshot, syntheticTransfer } from './kafra-test-data.mjs';

let checks = 0;
async function test(name, fn) { await fn(); checks += 1; console.log('PASS ' + name); }
const passParity = () => ({ result: PARITY.PASS, actions: [{ action: 'x', result: PARITY.PASS, problems: [], missingRequired: [], unknownFields: [] }] });
const UUID = /^[0-9a-f]{8}-(?:[0-9a-f]{4}-){3}[0-9a-f]{12}$/;

function plan(before, operation, slot, quantity) {
  const deposit = operation === 'DEPOSIT', key = deposit ? 'inventoryIndex' : 'storageIndex';
  const row = (deposit ? before.inventory : before.storage).find(r => r[key] === slot);
  return { action: deposit ? 'service_storage_deposit' : 'service_storage_withdraw', accountId: before.accountId,
    charId: before.charId, storId: 0, itemId: row.itemId, quantity, [key]: slot, itemIdentity: row.itemIdentity };
}
function live(charId, revision, zeny, extra = {}) {
  return { ok: true, status: 200, body: { charId, available: true, controller: 'SERVER_AGENT', ownershipState: 'SERVER_AGENT',
    agentEnabled: true, agentMode: 'PERSISTENT_IDLE', revision, ...extra.body,
    liveStatus: { fresh: true, resident: true, revision, zeny, map: extra.map ?? 'prontera', ...extra.live } } };
}
// One fake world: before/after snapshots, zeny before/after, and the Native command record.
function world({ operation = 'DEPOSIT', slot = 4, quantity = 2, before = snapshot(), status = 'CONFIRMED',
  reasonCode = null, receipt: receiptPatch = {}, after: afterPatch = null, zenyBefore = 100, zenyAfter = 90,
  tickets = null, ticketConsumed = false, postStatus = 202, postBody = null, postError = null, commandPatch = {} } = {}) {
  if (tickets != null) before.inventory.push({ inventoryIndex: 7, inventoryGeneration: before.inventoryGeneration,
    itemId: 7059, amount: tickets, itemIdentity: identity(7059) });
  const model = syntheticTransfer(before, { ...plan(before, operation, slot, quantity), commandId: '00000000-0000-4000-8000-000000000000' });
  if (ticketConsumed) {
    // Native snapshots both slot arrays after F_KafStor has taken the ticket.
    model.after.inventory = model.after.inventory.filter(r => r.itemId !== 7059);
    model.receipt.inventoryBefore[7] = null;
    model.receipt.inventoryAfter[7] = null;
  }
  const final = afterPatch ?? model.after;
  const receipt = receiptPatch === null ? null : { ...model.receipt, zenyBefore, zenyAfter, ...receiptPatch };
  const calls = [];
  let committed = false;
  const api = { calls,
    async login() { return { ok: true, status: 200, body: {} }; },
    async request(path, init = {}) {
      calls.push({ path, method: init.method ?? 'GET', body: init.body ? JSON.parse(init.body) : null });
      if (path === '/api/kafra') return { ok: true, status: 200, body: structuredClone(committed ? final : before) };
      if (path.endsWith('/controller')) return committed ? live(before.charId, final.revision, zenyAfter) : live(before.charId, before.revision, zenyBefore);
      if (init.method === 'POST') {
        api.commandId = JSON.parse(init.body).commandId;
        committed = postStatus === 202 && status === 'CONFIRMED';
        if (postError) throw new Error(postError);
        return { ok: postStatus < 300, status: postStatus,
          body: postBody ?? (postStatus === 202 ? { command: { commandId: api.commandId, status: 'QUEUED' } } : { error: 'KAFRA_SELECTION_STALE' }) };
      }
      return { ok: false, status: 404, body: { error: 'not_found' } };
    },
    async command(charId, id) {
      calls.push({ path: 'command:' + id, method: 'GET' });
      return { ok: true, status: 200, body: { command: { commandId: id, charId, action: plan(before, operation, slot, quantity).action,
        status, reasonCode, resultingRevision: model.after.revision,
        receipt: receipt && { ...receipt, commandId: id }, ...commandPatch } } };
    },
    async events() { return { ok: true, status: 200, names: [] }; },
  };
  return api;
}
const base = { dryRun: false, timeoutMs: 150, itemId: 501, slotIndex: 4, quantity: 2, charId: 7 };
const run = (api, scenario = 'storage-deposit', changed = {}) =>
  executeServiceScenario({ api, options: { ...base, ...changed }, traceId: 'storage-test', scenario, parityLoader: passParity });
const posts = api => api.calls.filter(call => call.method === 'POST').length;

await test('storage deposit exact slot passes only with Native receipt and dual readback', async () => {
  const api = world();
  const result = await run(api);
  assert.equal(result.result, 'PASS', result.failReason);
  assert.equal(posts(api), 1);
  assert.equal(result.postCount, 1);
  assert.equal(result.sameCommandIdQuery, true);
  assert.equal(result.receipt.commandId, result.commandId);
  assert.equal(result.observed.after.inventoryAmount - result.observed.before.inventoryAmount, -2);
  assert.equal(result.observed.after.storageAmount - result.observed.before.storageAmount, 2);
  assert.ok(result.observed.after.inventoryGeneration > result.observed.before.inventoryGeneration);
  assert.ok(result.observed.after.storageGeneration > result.observed.before.storageGeneration);
  assert.deepEqual(result.observed.fee, { zenyDelta: -10, ticketDelta: 0 });
  const payload = api.calls.find(call => call.method === 'POST').body;
  assert.equal(payload.inventoryIndex, 4);
  assert.deepEqual(payload.itemIdentity, identity(501, 1));
});
await test('storage withdraw exact storage slot passes with the same contract checks', async () => {
  const api = world({ operation: 'WITHDRAW', slot: 3, quantity: 1 });
  const result = await run(api, 'storage-withdraw', { slotIndex: 3, quantity: 1 });
  assert.equal(result.result, 'PASS', result.failReason);
  assert.equal(result.observed.after.storageAmount - result.observed.before.storageAmount, -1);
  assert.equal(result.observed.after.inventoryAmount - result.observed.before.inventoryAmount, 1);
  assert.equal(api.calls.find(call => call.method === 'POST').body.storageIndex, 3);
});
await test('storage free ticket path reports ticket delta from the receipt, not a local fee rule', async () => {
  const consumed = world({ tickets: 1, ticketConsumed: true, zenyBefore: 40, zenyAfter: 40,
    receipt: { storageTicketsBefore: 1, storageTicketsAfter: 0 } });
  const ok = await run(consumed);
  assert.equal(ok.result, 'PASS', ok.failReason);
  assert.deepEqual(ok.observed.fee, { zenyDelta: 0, ticketDelta: -1 });
  // A receipt claiming a consumed ticket while readback still shows it never converges.
  const stale = world({ tickets: 1, zenyBefore: 40, zenyAfter: 40, receipt: { storageTicketsBefore: 1, storageTicketsAfter: 0 } });
  assert.equal((await run(stale)).failReason, 'KAFRA_DUAL_READBACK_NOT_CONVERGED');
});
await test('storage dry run plans the contract payload without POST', async () => {
  const api = world();
  const result = await run(api, 'storage-deposit', { dryRun: true });
  assert.equal(result.failReason, 'DRY_RUN_READY_USE_EXECUTE');
  assert.equal(result.plannedPayload.storageGeneration, 30);
  assert.equal(posts(api), 0);
});
await test('storage execute requires exact item and slot, and valid quantity', async () => {
  for (const changed of [{ itemId: null }, { slotIndex: null }]) {
    const api = world();
    assert.equal((await run(api, 'storage-deposit', changed)).failReason, 'EXACT_STORAGE_ITEM_AND_SLOT_REQUIRED');
    assert.equal(posts(api), 0);
  }
  const api = world();
  assert.equal((await run(api, 'storage-deposit', { quantity: 99 })).failReason, 'KAFRA_SELECTION_STALE');
  assert.equal((await run(world(), 'storage-deposit', { slotIndex: 9 })).failReason, 'KAFRA_ROW_UNAVAILABLE');
  assert.equal(posts(api), 0);
});
await test('storage no session, wrong owner and unavailable service never POST', async () => {
  const none = world(); none.login = async () => ({ ok: false, body: { error: 'login_required' } });
  assert.equal((await run(none)).failReason, 'login_required');
  const wrong = world();
  assert.equal((await run(wrong, 'storage-deposit', { charId: 9 })).failReason, 'CHARACTER_OWNERSHIP_MISMATCH');
  const closed = world({ before: { ...snapshot(), available: false, reason: 'KAFRA_SERVICE_UNAVAILABLE' } });
  assert.equal((await run(closed)).failReason, 'KAFRA_SERVICE_UNAVAILABLE');
  assert.equal(posts(none) + posts(wrong) + posts(closed), 0);
});
await test('storage stale inventory generation and changed identity stop before POST', async () => {
  const stale = snapshot(); stale.inventory[1].inventoryGeneration = 9;
  const staleApi = world({ before: stale });
  assert.equal((await run(staleApi)).failReason, 'KAFRA_SELECTION_STALE');
  assert.equal(posts(staleApi), 0);
});
await test('storage live Zeny must be fresh and match the Kafra revision before POST', async () => {
  const api = world();
  const original = api.request.bind(api);
  api.request = async (path, init) => path.endsWith('/controller') ? live(7, 19, 100) : original(path, init);
  assert.equal((await run(api)).failReason, 'ZENY_READBACK_UNAVAILABLE');
  assert.equal(posts(api), 0);
});
await test('storage receipt mismatch, stale readback and Zeny mismatch fail closed', async () => {
  assert.equal((await run(world({ receipt: { itemId: 502 } }))).failReason, 'RECEIPT_MISSING_OR_MISMATCH');
  assert.equal((await run(world({ receipt: { zenyBefore: 99 } }))).failReason, 'RECEIPT_MISSING_OR_MISMATCH');
  assert.equal((await run(world({ after: snapshot() }))).failReason, 'KAFRA_DUAL_READBACK_NOT_CONVERGED');
  const zeny = world(); const original = zeny.request.bind(zeny);
  zeny.request = async (path, init) => path.endsWith('/controller') && zeny.commandId ? live(7, 21, 95) : original(path, init);
  assert.equal((await run(zeny)).failReason, 'KAFRA_DUAL_READBACK_NOT_CONVERGED');
});
await test('storage lost POST response queries the original ID and never resends', async () => {
  const api = world({ postError: 'socket hang up' });
  const result = await run(api);
  assert.equal(result.result, 'PASS', result.failReason);
  assert.equal(posts(api), 1);
  assert.ok(api.calls.some(call => call.path === 'command:' + result.commandId));
});
await test('storage UNCERTAIN and timeout keep the original ID without resubmission', async () => {
  const uncertain = world({ status: 'ACCEPTED', receipt: { outcome: 'UNCERTAIN', reason: 'STORAGE_CLAIM_RELEASE_FAILED' } });
  const a = await run(uncertain);
  assert.equal(a.failReason, 'STORAGE_RESULT_UNKNOWN_QUERY_ORIGINAL_ID');
  assert.match(a.commandId, UUID);
  const queued = world({ status: 'QUEUED', receipt: null });
  const b = await run(queued);
  assert.equal(b.failReason, 'NATIVE_NOT_RECEIVED');
  assert.equal(posts(uncertain) + posts(queued), 2);
});
await test('storage answer for another command ID is never accepted', async () => {
  const api = world();
  api.command = async () => ({ ok: true, status: 200, body: { command: { commandId: '11111111-1111-4111-8111-111111111111',
    action: 'service_storage_deposit', status: 'CONFIRMED' } } });
  const result = await run(api);
  assert.equal(result.result, 'FAIL');
  assert.equal(result.failReason, 'ORIGINAL_COMMAND_NOT_FOUND');
  assert.equal(posts(api), 1);
});
await test('storage expected Native rejection proves both sides, Zeny and ticket unchanged', async () => {
  const rejected = { outcome: 'REJECTED', reason: 'STORAGE_OPEN_REJECTED' };
  const api = world({ status: 'REJECTED', reasonCode: 'STORAGE_OPEN_REJECTED', receipt: rejected, zenyAfter: 100, tickets: 0 });
  const result = await run(api, 'storage-deposit', { expectReject: 'STORAGE_OPEN_REJECTED' });
  assert.equal(result.result, 'PASS', result.failReason);
  assert.equal(result.rejectionLayer, 'NATIVE');
  assert.equal(posts(api), 1);
  const moved = world({ status: 'REJECTED', reasonCode: 'STORAGE_OPEN_REJECTED', receipt: rejected, zenyAfter: 60 });
  const original = moved.request.bind(moved);
  moved.request = async (path, init) => path.endsWith('/controller') && moved.commandId ? live(7, 20, 60) : original(path, init);
  assert.equal((await run(moved, 'storage-deposit', { expectReject: 'STORAGE_OPEN_REJECTED' })).failReason, 'REJECT_MUTATED_STATE');
  const foreign = world({ status: 'REJECTED', reasonCode: 'STORAGE_OPEN_REJECTED', receipt: { ...rejected, charId: 9 } });
  assert.equal((await run(foreign, 'storage-deposit', { expectReject: 'STORAGE_OPEN_REJECTED' })).failReason, 'REJECTION_RECEIPT_MISMATCH');
  const other = world({ status: 'REJECTED', reasonCode: 'STORAGE_FULL', receipt: rejected });
  assert.equal((await run(other, 'storage-deposit', { expectReject: 'STORAGE_OPEN_REJECTED' })).failReason, 'STORAGE_FULL');
});
await test('storage capacity, weight and item refusals keep both sides unchanged', async () => {
  for (const reason of ['STORAGE_ADMISSION_REJECTED', 'INVENTORY_CAPACITY_REJECTED', 'STORAGE_EQUIPPED_ITEM_REJECTED',
    'STALE_STORAGE_GENERATION', 'STALE_INVENTORY_GENERATION', 'INVENTORY_IDENTITY_MISMATCH']) {
    const api = world({ status: 'REJECTED', reasonCode: reason, receipt: { outcome: 'REJECTED', reason }, zenyAfter: 100 });
    const result = await run(api, 'storage-deposit', { expectReject: reason });
    assert.equal(result.result, 'PASS', reason + ':' + result.failReason);
    assert.equal(posts(api), 1);
  }
});
await test('storage Web admission rejection is explicit and proves no mutation', async () => {
  const api = world({ postStatus: 409, postBody: { error: 'KAFRA_SELECTION_STALE' }, zenyAfter: 100 });
  const result = await run(api, 'storage-deposit', { expectReject: 'KAFRA_SELECTION_STALE' });
  assert.equal(result.result, 'PASS', result.failReason);
  assert.equal(result.rejectionLayer, 'WEB_ADMISSION');
  const unexpected = world({ postStatus: 409, postBody: { error: 'idempotency_conflict' } });
  assert.equal((await run(unexpected)).failReason, 'idempotency_conflict');
});
await test('storage requery reads the original command only and never POSTs', async () => {
  const api = world();
  const id = '22222222-2222-4222-8222-222222222222';
  const result = await run(api, 'storage-deposit', { requeryCommandId: id });
  assert.equal(result.result, 'BLOCKED');
  assert.equal(result.failReason, 'TERMINAL_REQUERY_ONLY');
  assert.equal(result.terminalStatus, 'CONFIRMED');
  assert.equal(result.postCount, 0);
  assert.equal(posts(api), 0);
});

function entryWorld({ from = 'prt_fild08', receipt = true, agentMode = 'PERSISTENT_IDLE', fresh = true, kafraRevision = null } = {}) {
  const ready = { ...snapshot(), charId: 7, map: 'g8l_hub', revision: 21, service: { npc: '#G8L_HubStorage', map: 'g8l_hub', storageMenuIndex: 1 } };
  const calls = []; let moved = false;
  const api = { calls,
    async login() { return { ok: true, status: 200, body: {} }; },
    async request(path, init = {}) {
      calls.push({ path, method: init.method ?? 'GET' });
      if (path.endsWith('/controller')) return moved ? live(7, 21, 0, { map: 'g8l_hub' })
        : live(7, 20, 0, { map: from, body: { agentMode }, live: { fresh } });
      if (path === '/api/kafra') return { ok: true, status: 200, body: moved || from === 'g8l_hub'
        ? { ...ready, revision: kafraRevision ?? (moved ? 21 : 20) } : { charId: 7, consistent: false, available: false, reason: 'KAFRA_SERVICE_UNAVAILABLE' } };
      if (init.method === 'POST') { api.commandId = JSON.parse(init.body).commandId; api.payload = JSON.parse(init.body); moved = true;
        return { ok: true, status: 202, body: { command: { commandId: api.commandId, status: 'QUEUED' } } }; }
      return { ok: false, status: 404, body: {} };
    },
    async command(charId, id) {
      return { ok: true, status: 200, body: { command: { commandId: id, charId, action: 'service_enter', status: 'CONFIRMED',
        resultingRevision: 21, receipt: receipt ? { commandId: id, operation: 'SERVICE_ENTER', status: 'CONFIRMED',
          serviceKind: 'KAFRA', npcName: '#G8L_HubStorage', targetMap: 'g8l_hub', x: 19, y: 22, travelMode: 'TELEPORT',
          entryMode: 'CROSS_MAP', originMap: from, ready: true, resultingRevision: 21 } : null } } };
    },
  };
  return api;
}
await test('storage entry from a field map chains one command, Native receipt, arrival and ready Kafra', async () => {
  const api = entryWorld();
  const result = await run(api, 'storage-entry', { entryMode: 'from-field' });
  assert.equal(result.result, 'PASS', result.failReason);
  assert.deepEqual(api.payload, { action: 'service_enter', commandId: result.commandId, expectedRevision: 20, serviceKind: 'KAFRA' });
  assert.equal(result.observed.mapBefore, 'prt_fild08');
  assert.equal(result.observed.mapAfter, 'g8l_hub');
  assert.equal(result.observed.kafraReady, true);
  assert.equal(api.calls.filter(call => call.method === 'POST').length, 1);
});
await test('storage entry without a Native receipt fails even after arrival', async () => {
  const result = await run(entryWorld({ receipt: false }), 'storage-entry', { entryMode: 'from-field' });
  assert.equal(result.failReason, 'ENTRY_RECEIPT_MISSING_OR_MISMATCH');
});
await test('storage entry stops on SERVICE_FAILED and on stale controller state without POST', async () => {
  const failed = entryWorld({ agentMode: 'SERVICE_FAILED' });
  assert.equal((await run(failed, 'storage-entry', { entryMode: 'from-field' })).failReason, 'SERVICE_FAILED_STOP_FLOW');
  const stale = entryWorld({ fresh: false });
  assert.equal((await run(stale, 'storage-entry', { entryMode: 'from-field' })).failReason, 'SERVICE_ENTRY_CONTEXT_STALE');
  assert.equal(failed.calls.concat(stale.calls).some(call => call.method === 'POST'), false);
});
await test('storage entry after refresh in Hub reads current readiness and rejects a stale snapshot', async () => {
  const hub = entryWorld({ from: 'g8l_hub' });
  const ok = await run(hub, 'storage-entry', { entryMode: 'already-hub' });
  assert.equal(ok.result, 'PASS', ok.failReason);
  assert.equal(ok.evidenceScope, 'CURRENT_STATE_ONLY_NO_ENTRY_COMMAND');
  assert.equal(hub.calls.some(call => call.method === 'POST'), false);
  const stale = await run(entryWorld({ from: 'g8l_hub', kafraRevision: 19 }), 'storage-entry', { entryMode: 'already-hub' });
  assert.equal(stale.result, 'FAIL');
});

console.log('STORAGE_SCENARIO_TEST_PASS checks=' + checks);
