// Offline regression for service scenarios and command contract parity.
import assert from 'node:assert/strict';
import {
  analyzeParity,
  conditionApplies,
  loadParity,
  PARITY,
} from './lib/player-scenario/command-contract-parity.mjs';
import { executeServiceScenario, SERVICE_SCENARIOS } from './lib/player-scenario/service-scenarios.mjs';
import { traceScenarioResult } from './lib/player-scenario/trace-adapter.mjs';

let checks = 0;
async function test(name, fn) { await fn(); checks += 1; console.log('PASS ' + name); }

const contract = { commands: [
  { action: 'service_shop_buy', enqueueAdmitted: true, strictUnknownFields: true,
    payload: { required: { npcName: 's', targetMap: 's', itemId: 'u', quantity: 'i' }, optional: {} } },
  { action: 'service_storage_deposit', enqueueAdmitted: true, strictUnknownFields: true,
    payload: { required: { npcName: 's', targetMap: 's', itemId: 'u', quantity: 'i', storageGeneration: 'u' }, optional: {} } },
  { action: 'service_refine_item', enqueueAdmitted: true, strictUnknownFields: true,
    payload: { required: { npcName: 's' }, optional: {} } },
] };
const dashboardSource = [
  'const ownershipActions = new Set([',
  "  'service_shop_buy',",
  "  'service_storage_deposit',",
  ']);',
  'async function queueOwnershipCommand(account, charId, body) {',
  '  let payloadObject = {};',
  "  if (action === 'start_farm') {",
  '    payloadObject = { targetMap, lootEnabled: true };',
  "  } else if (action.startsWith('service_') && action !== 'service_status_reset') {",
  '    payloadObject = { npcName, targetMap };',
  "    if (action === 'service_shop_buy' ||",
  "        action === 'service_storage_deposit') {",
  '      payloadObject.itemId = itemId;',
  '      payloadObject.quantity = quantity;',
  '    }',
  '  }',
  "  if (flag && action === 'stop_farm')",
  '    payloadObject.supplyPolicy = policy;',
  '  const payload = JSON.stringify(payloadObject);',
  '}',
  'async function next() {}',
].join('\n');

await test('conditionApplies handles eq, prefix and exclusion', () => {
  assert.equal(conditionApplies("if (action === 'a' || action === 'b') {", 'b'), 'YES');
  assert.equal(conditionApplies("if (action.startsWith('service_') && action !== 'service_x') {", 'service_x'), 'NO');
  assert.equal(conditionApplies('if (serverResolvedPayload) {', 'service_y'), 'YES');
  assert.equal(conditionApplies('if (isUnknownHelper(action)) {', 'service_y'), 'MAYBE');
});

await test('parity: helper predicate plus helper-built payload is INCONCLUSIVE, never a false FAIL', () => {
  const source = [
    'const ownershipActions = new Set([',
    "  'service_shop_buy',",
    "  'service_storage_deposit',",
    ']);',
    'async function queueOwnershipCommand(account, charId, body, serverResolvedPayload = null) {',
    '  let payloadObject = {};',
    '  if (serverResolvedPayload) {',
    '    payloadObject = serverResolvedPayload;',
    '  } else if (isKafraAction(action)) {',
    '    try { payloadObject = normalizeKafraPayload(body); }',
    "    catch { throw new Error('x'); }",
    "  } else if (action.startsWith('service_')) {",
    '    payloadObject = { npcName, targetMap };',
    "    if (action === 'service_shop_buy' || action === 'service_storage_deposit') {",
    '      payloadObject.itemId = itemId;',
    '      payloadObject.quantity = quantity;',
    '    }',
    '  }',
    '}',
  ].join('\n');
  const helper = "export const isKafraAction = (s) => ['service_storage_deposit', 'service_storage_withdraw'].includes(s);";
  const report = analyzeParity({ dashboardSource: source, nativeContract: contract, moduleSources: [helper] });
  const byAction = Object.fromEntries(report.actions.map((row) => [row.action, row]));
  assert.equal(byAction.service_shop_buy.result, PARITY.PASS, 'else-if chain keeps the generic branch for merchant');
  assert.equal(byAction.service_storage_deposit.result, PARITY.INCONCLUSIVE);
  assert.match(byAction.service_storage_deposit.inconclusive.join(','), /HELPER_BUILT_PAYLOAD/);
  const unresolved = analyzeParity({ dashboardSource: source, nativeContract: contract });
  assert.equal(unresolved.actions.find((row) => row.action === 'service_storage_deposit').result, PARITY.INCONCLUSIVE);
});

await test('parity: matching payload PASS, missing field FAIL, brace-less guard respected', () => {
  const report = analyzeParity({ dashboardSource, nativeContract: contract });
  const byAction = Object.fromEntries(report.actions.map((row) => [row.action, row]));
  assert.equal(byAction.service_shop_buy.result, PARITY.PASS);
  assert.deepEqual(byAction.service_shop_buy.dashboardFields, ['itemId', 'npcName', 'quantity', 'targetMap']);
  assert.equal(byAction.service_storage_deposit.result, PARITY.FAIL);
  assert.deepEqual(byAction.service_storage_deposit.missingRequired, ['storageGeneration']);
  assert.equal(byAction.service_storage_deposit.firstBrokenTransition, 'Controller -> Command');
  assert.equal(byAction.service_refine_item.result, PARITY.NOT_EXPOSED);
});

await test('parity: explicitly requested unexposed action is FAIL', () => {
  const report = analyzeParity({ dashboardSource, nativeContract: contract, actions: ['service_refine_item'] });
  assert.equal(report.result, PARITY.FAIL);
  assert.deepEqual(report.actions[0].problems, ['DASHBOARD_ACTION_NOT_ALLOWED']);
});

await test('parity: real Dashboard and Native sources are analyzable', () => {
  const report = loadParity();
  assert.notEqual(report.result, PARITY.UNKNOWN, report.reason ?? '');
  assert.ok(report.actions.some((row) => row.action === 'service_shop_buy'));
});

function fakeApi({ snapshot, afterSnapshot, commandStatus = 'CONFIRMED', receipt, postStatus = 202,
  rejectReason = 'SERVICE_REJECTED', lostPostResponse = false }) {
  const calls = [];
  let merchantReads = 0;
  return {
    calls,
    async login() { return { ok: true, status: 200, body: {} }; },
    async request(path, init = {}) {
      calls.push({ path, method: init.method ?? 'GET', body: init.body ? JSON.parse(init.body) : null });
      if (path === '/api/merchant') {
        merchantReads += 1;
        return { ok: true, status: 200, body: merchantReads === 1 ? snapshot : afterSnapshot };
      }
      if (init.method === 'POST') {
        const body = JSON.parse(init.body);
        this.commandId = body.commandId;
        this.action = body.action;
        if (lostPostResponse) throw new Error('POST_RESPONSE_LOST');
        return { ok: postStatus < 300, status: postStatus,
          body: postStatus === 202 ? { command: { commandId: body.commandId, status: 'QUEUED', traceId: 'scenario-x-12345678' } } : { error: 'stale_revision' } };
      }
      return { ok: false, status: 404, body: {} };
    },
    async command() {
      return { ok: true, status: 200, body: { command: { commandId: this.commandId, action: this.action, status: commandStatus,
        reasonCode: commandStatus === 'REJECTED' ? rejectReason : null,
        receipt: receipt ? { ...receipt, commandId: this.commandId } : null, traceId: 'scenario-x-12345678' } } };
    },
    async events() { return { ok: true, status: 200, names: [] }; },
  };
}
const snapshot = {
  charId: 150094, revision: 10, inventoryGeneration: 3, zeny: 1000, map: 'prt_in', inventory: [],
  shops: [{ npcName: 'Tool Dealer#Extended_Prt1', targetMap: 'prt_in', buy: [{ itemId: 501, unitPrice: 50, maxQuantityPerCommand: 10 }], sell: [] }],
  available: true, consistent: true,
};
const afterSnapshot = { ...snapshot, revision: 11, inventoryGeneration: 4, zeny: 950,
  inventory: [{ inventoryIndex: 0, inventoryGeneration: 4, itemId: 501, amount: 1 }] };
const receipt = { status: 'CONFIRMED', operation: 'BUY', npcName: 'Tool Dealer#Extended_Prt1', targetMap: 'prt_in', itemId: 501,
  quantity: 1, inventoryIndex: -1, unitPrice: 50, totalAmount: 50, zenyBefore: 1000, zenyAfter: 950,
  inventoryGenerationBefore: 3, inventoryGenerationAfter: 4, resultingRevision: 11 };
const options = { dryRun: false, timeoutMs: 300, itemId: null, charId: null };
const passParity = () => ({ result: PARITY.PASS, actions: [{ action: 'x', result: PARITY.PASS, problems: [], missingRequired: [], unknownFields: [] }] });

await test('merchant-buy dry-run plans payload without POST', async () => {
  const api = fakeApi({ snapshot, afterSnapshot, receipt });
  const result = await executeServiceScenario({ api, options: { ...options, dryRun: true }, traceId: 't1', scenario: 'merchant-buy', parityLoader: passParity });
  assert.equal(result.result, 'BLOCKED');
  assert.equal(result.failReason, 'DRY_RUN_READY_USE_EXECUTE');
  assert.equal(result.plannedPayload.action, 'service_shop_buy');
  assert.equal(api.calls.some((call) => call.method === 'POST'), false);
});

await test('merchant-buy execute PASS requires receipt plus readback', async () => {
  const api = fakeApi({ snapshot, afterSnapshot, receipt });
  const result = await executeServiceScenario({ api, options, traceId: 't2', scenario: 'merchant-buy', parityLoader: passParity });
  assert.equal(result.result, 'PASS', result.failReason);
  assert.equal(result.traceCorrelation, 'scenario-x-12345678');
  assert.equal(result.state.delta.itemDelta, 1);
  assert.equal(result.state.delta.zenyDelta, -50);
  assert.equal(result.sameCommandIdQuery, true);
  assert.equal(result.postCount, 1);
  const traced = traceScenarioResult(result, options);
  assert.equal(traced.analysis.firstBrokenTransition ?? null, null);
});

await test('merchant-buy quantity 3 requires exact item and Zeny deltas', async () => {
  const api = fakeApi({ snapshot, afterSnapshot: { ...afterSnapshot, zeny: 850,
    inventory: [{ inventoryIndex: 0, inventoryGeneration: 4, itemId: 501, amount: 3 }] },
  receipt: { ...receipt, quantity: 3, totalAmount: 150, zenyAfter: 850 } });
  const result = await executeServiceScenario({ api, options: { ...options, quantity: 3 }, traceId: 't2q',
    scenario: 'merchant-buy', parityLoader: passParity });
  assert.equal(result.result, 'PASS', result.failReason);
  assert.equal(result.state.delta.itemDelta, 3);
  assert.equal(result.state.delta.zenyDelta, -150);
});

await test('merchant-buy receipt cannot pass without inventory delta', async () => {
  const api = fakeApi({ snapshot, afterSnapshot: { ...afterSnapshot, inventory: [] }, receipt });
  const result = await executeServiceScenario({ api, options, traceId: 't2bad',
    scenario: 'merchant-buy', parityLoader: passParity });
  assert.equal(result.result, 'FAIL');
  assert.equal(result.state.delta.checks.inventory, false);
});

await test('merchant-sell selects exact slot and verifies its decrease', async () => {
  const sellBefore = { ...snapshot, inventory: [
    { inventoryIndex: 2, inventoryGeneration: 3, itemId: 501, amount: 2 },
    { inventoryIndex: 5, inventoryGeneration: 3, itemId: 501, amount: 3 },
  ], shops: [{ ...snapshot.shops[0], sell: [
    { inventoryIndex: 2, inventoryGeneration: 3, itemId: 501, amount: 2, unitPrice: 25 },
    { inventoryIndex: 5, inventoryGeneration: 3, itemId: 501, amount: 3, unitPrice: 25 },
  ] }] };
  const sellAfter = { ...sellBefore, revision: 11, inventoryGeneration: 4, zeny: 1025,
    inventory: [
      { inventoryIndex: 2, inventoryGeneration: 4, itemId: 501, amount: 2 },
      { inventoryIndex: 5, inventoryGeneration: 4, itemId: 501, amount: 2 },
    ] };
  const sellReceipt = { ...receipt, operation: 'SELL', inventoryIndex: 5,
    unitPrice: 25, totalAmount: 25, zenyAfter: 1025 };
  const api = fakeApi({ snapshot: sellBefore, afterSnapshot: sellAfter, receipt: sellReceipt });
  const result = await executeServiceScenario({ api, options: { ...options, slotIndex: 5, inventoryGeneration: 3 },
    traceId: 't2sell', scenario: 'merchant-sell', parityLoader: passParity });
  assert.equal(result.result, 'PASS', result.failReason);
  assert.equal(result.state.delta.selectedSlotDelta, -1);
  assert.equal(api.calls.find((call) => call.method === 'POST').body.inventoryIndex, 5);
});

await test('merchant expected rejection passes only with unchanged authority state', async () => {
  const api = fakeApi({ snapshot, afterSnapshot: snapshot, commandStatus: 'REJECTED', receipt: null });
  const result = await executeServiceScenario({ api,
    options: { ...options, expectedResult: 'REJECTED', expectedRejectCode: 'SERVICE_REJECTED' },
    traceId: 't2reject', scenario: 'merchant-buy', parityLoader: passParity });
  assert.equal(result.result, 'PASS', result.failReason);
  assert.equal(result.state.zeroMutation, true);
  assert.equal(result.receipt, null);
  assert.equal(result.postCount, 1);
});

await test('merchant HTTP validation refusal cannot masquerade as Native rejection', async () => {
  const api = fakeApi({ snapshot, afterSnapshot: snapshot, postStatus: 409 });
  const result = await executeServiceScenario({ api,
    options: { ...options, expectedResult: 'REJECTED', expectedRejectCode: 'STALE_REVISION' },
    traceId: 't2httpreject', scenario: 'merchant-buy', parityLoader: passParity });
  assert.notEqual(result.result, 'PASS');
  assert.equal(api.calls.filter(call => call.method === 'POST').length, 1);
});

await test('merchant stops before a second transaction while SERVICE_FAILED', async () => {
  for (const scenario of ['merchant-buy', 'merchant-sell']) {
    const api = fakeApi({ snapshot: { ...snapshot, shops: [{ ...snapshot.shops[0],
      sell: [{ inventoryIndex: 0, inventoryGeneration: 3, itemId: 501, amount: 1, unitPrice: 25 }] }],
      inventory: [{ inventoryIndex: 0, inventoryGeneration: 3, itemId: 501, amount: 1 }] }, afterSnapshot, receipt });
    const originalRequest = api.request.bind(api);
    api.request = (path, init) => path.endsWith('/controller')
      ? Promise.resolve({ ok: true, status: 200, body: { agentMode: 'SERVICE_FAILED' } }) : originalRequest(path, init);
    const result = await executeServiceScenario({ api, options: { ...options, slotIndex: 0, inventoryGeneration: 3 },
      traceId: 't2failed', scenario, parityLoader: passParity });
    assert.equal(result.result, 'BLOCKED');
    assert.equal(result.failReason, 'SERVICE_FAILED_RECOVERY_REQUIRED');
    assert.equal(result.postCount, 0);
    assert.equal(api.calls.some((call) => call.method === 'POST'), false);
  }
});

await test('merchant proceeds after recovery returns PERSISTENT_IDLE', async () => {
  const api = fakeApi({ snapshot, afterSnapshot, receipt });
  const originalRequest = api.request.bind(api);
  api.request = (path, init) => path.endsWith('/controller')
    ? Promise.resolve({ ok: true, status: 200, body: { agentMode: 'PERSISTENT_IDLE' } }) : originalRequest(path, init);
  const result = await executeServiceScenario({ api, options, traceId: 't2idle', scenario: 'merchant-buy', parityLoader: passParity });
  assert.equal(result.result, 'PASS', result.failReason);
  assert.equal(api.calls.filter((call) => call.method === 'POST').length, 1);
});

await test('merchant expected rejection fails if Zeny changed', async () => {
  const api = fakeApi({ snapshot, afterSnapshot: { ...snapshot, zeny: 999 }, commandStatus: 'REJECTED' });
  const result = await executeServiceScenario({ api,
    options: { ...options, expectedResult: 'REJECTED', expectedRejectCode: 'SERVICE_REJECTED' },
    traceId: 't2rejectbad', scenario: 'merchant-buy', parityLoader: passParity });
  assert.equal(result.result, 'FAIL');
  assert.equal(result.state.zeroMutation, false);
});

for (const code of ['INSUFFICIENT_ZENY', 'OVERWEIGHT', 'BUY_ITEM_OR_CAPACITY_REJECTED',
  'BUY_ITEM_NOT_IN_SHOP', 'SELL_RESTRICTED_OR_INVALID', 'STALE_INVENTORY_GENERATION',
  'STALE_INVENTORY_SLOT', 'INVENTORY_QUANTITY_INVALID']) {
  await test('merchant expected rejection verifies no mutation: ' + code, async () => {
    const api = fakeApi({ snapshot, afterSnapshot: snapshot, commandStatus: 'REJECTED', rejectReason: code });
    const result = await executeServiceScenario({ api,
      options: { ...options, expectedResult: 'REJECTED', expectedRejectCode: code },
      traceId: 'reject-' + code, scenario: 'merchant-buy', parityLoader: passParity });
    assert.equal(result.result, 'PASS', result.failReason);
    assert.equal(result.state.zeroMutation, true);
    assert.equal(result.receipt, null);
  });
}

await test('merchant lost POST response queries original command without resubmission', async () => {
  const api = fakeApi({ snapshot, afterSnapshot, receipt, lostPostResponse: true });
  const result = await executeServiceScenario({ api, options, traceId: 't2lost',
    scenario: 'merchant-buy', parityLoader: passParity });
  assert.equal(result.result, 'PASS', result.failReason);
  assert.equal(result.controller.recoveredAfterLostPost, true);
  assert.equal(api.calls.filter((call) => call.method === 'POST').length, 1);
  assert.equal(result.sameCommandIdQuery, true);
});

await test('merchant query-only recovery never posts or claims transaction PASS', async () => {
  const commandId = '12345678-1234-1234-1234-123456789abc';
  const api = fakeApi({ snapshot, afterSnapshot, receipt });
  api.command = async () => ({ ok: true, status: 200, body: { command: { commandId, status: 'CONFIRMED', receipt } } });
  const result = await executeServiceScenario({ api, options: { ...options, charId: 150094, requeryCommandId: commandId },
    traceId: 't2query', scenario: 'merchant-buy', parityLoader: passParity });
  assert.equal(result.result, 'BLOCKED');
  assert.equal(result.terminalStatus, 'CONFIRMED');
  assert.equal(result.postCount, 0);
  assert.equal(api.calls.some((call) => call.method === 'POST'), false);
});

await test('merchant-buy CONFIRMED without converged readback FAILS at state', async () => {
  const api = fakeApi({ snapshot, afterSnapshot: snapshot, receipt });
  const result = await executeServiceScenario({ api, options, traceId: 't3', scenario: 'merchant-buy', parityLoader: passParity });
  assert.equal(result.result, 'FAIL');
  assert.equal(result.firstBrokenTransition, 'Native Result -> Authoritative State');
});

await test('merchant-buy REJECTED FAILS at native result', async () => {
  const api = fakeApi({ snapshot, afterSnapshot, receipt: null, commandStatus: 'REJECTED' });
  const result = await executeServiceScenario({ api, options, traceId: 't4', scenario: 'merchant-buy', parityLoader: passParity });
  assert.equal(result.firstBrokenTransition, 'Native Receive -> Native Result');
  assert.equal(result.failReason, 'SERVICE_REJECTED');
});

await test('merchant-buy stale POST FAILS at controller', async () => {
  const api = fakeApi({ snapshot, afterSnapshot, receipt, postStatus: 409 });
  const result = await executeServiceScenario({ api, options, traceId: 't5', scenario: 'merchant-buy', parityLoader: passParity });
  assert.equal(result.firstBrokenTransition, 'Controller -> Command');
});

await test('inconsistent merchant snapshot is BLOCKED precondition', async () => {
  const api = fakeApi({ snapshot: { charId: 1, consistent: false, available: false, reason: 'MERCHANT_SNAPSHOT_STALE' } });
  const result = await executeServiceScenario({ api, options, traceId: 't6', scenario: 'merchant-buy', parityLoader: passParity });
  assert.equal(result.result, 'BLOCKED');
  assert.equal(result.failReason, 'MERCHANT_SNAPSHOT_STALE');
});

await test('storage parity failure stops before any HTTP call', async () => {
  const api = fakeApi({ snapshot });
  const failParity = () => ({ result: PARITY.FAIL, actions: [{ action: 'service_storage_deposit', result: PARITY.FAIL,
    problems: ['DASHBOARD_PAYLOAD_MISSING_REQUIRED'], missingRequired: ['storageGeneration'], unknownFields: [] }] });
  const result = await executeServiceScenario({ api, options, traceId: 't7', scenario: 'storage-deposit', parityLoader: failParity });
  assert.equal(result.result, 'FAIL');
  assert.equal(result.firstBrokenTransition, 'Controller -> Command');
  assert.match(result.failReason, /missing=storageGeneration/);
  assert.equal(api.calls.length, 0);
});

await test('storage with passing parity is BLOCKED on missing Web readback', async () => {
  const result = await executeServiceScenario({ api: fakeApi({ snapshot }), options, traceId: 't8', scenario: 'storage-withdraw', parityLoader: passParity });
  assert.equal(result.result, 'BLOCKED');
  assert.equal(result.failReason, 'WEB_STORAGE_READBACK_UNAVAILABLE');
});

await test('every service scenario maps to a Native action', () => {
  assert.deepEqual(Object.keys(SERVICE_SCENARIOS).sort(), ['merchant-buy', 'merchant-sell', 'refine-item', 'storage-deposit', 'storage-withdraw']);
});

console.log('SERVICE_SCENARIO_TEST_PASS checks=' + checks);
