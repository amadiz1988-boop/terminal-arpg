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

function fakeApi({ snapshot, afterSnapshot, commandStatus = 'CONFIRMED', receipt, postStatus = 202 }) {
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
        return { ok: postStatus < 300, status: postStatus,
          body: postStatus === 202 ? { command: { commandId: body.commandId, status: 'QUEUED', traceId: 'scenario-x-12345678' } } : { error: 'stale_revision' } };
      }
      return { ok: false, status: 404, body: {} };
    },
    async command() {
      return { ok: true, status: 200, body: { command: { commandId: this.commandId, status: commandStatus,
        reasonCode: commandStatus === 'REJECTED' ? 'SERVICE_REJECTED' : null,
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
const afterSnapshot = { ...snapshot, revision: 11, inventoryGeneration: 4, zeny: 950 };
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
  const traced = traceScenarioResult(result, options);
  assert.equal(traced.analysis.firstBrokenTransition ?? null, null);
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
