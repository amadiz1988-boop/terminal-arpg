// Offline regression for service scenarios and command contract parity.
import assert from 'node:assert/strict';
import {
  analyzeParity,
  conditionApplies,
  loadParity,
  PARITY,
} from './lib/player-scenario/command-contract-parity.mjs';
import { executeServiceScenario, SERVICE_SCENARIOS } from './lib/player-scenario/service-scenarios.mjs';
import { parseCli } from './lib/player-scenario/scenario-core.mjs';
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

function fakeApi({ snapshot, refreshedSnapshot = snapshot, afterSnapshot, commandStatus = 'CONFIRMED',
  reasonCode = 'SERVICE_REJECTED', receipt, postStatus = 202, postError = null }) {
  const calls = [];
  let merchantReads = 0;
  return {
    calls,
    async login() { return { ok: true, status: 200, body: {} }; },
    async request(path, init = {}) {
      calls.push({ path, method: init.method ?? 'GET', body: init.body ? JSON.parse(init.body) : null });
      if (['/api/merchant', '/api/kafra', '/api/refine'].includes(path.split('?')[0])) {
        merchantReads += 1;
        const body = path === '/api/refine'
          ? merchantReads === 1 ? snapshot : merchantReads === 2 ? refreshedSnapshot : afterSnapshot
          : merchantReads === 1 ? snapshot : afterSnapshot;
        return { ok: true, status: 200, body };
      }
      if (init.method === 'POST') {
        if (postError) throw postError;
        const body = JSON.parse(init.body);
        this.commandId = body.commandId;
        return { ok: postStatus < 300, status: postStatus,
          body: postStatus === 202 ? { command: { commandId: body.commandId, status: 'QUEUED', traceId: 'scenario-x-12345678' } } : { error: 'stale_revision' } };
      }
      return { ok: false, status: 404, body: {} };
    },
    async command() {
      return { ok: true, status: 200, body: { command: { commandId: this.commandId, status: commandStatus,
        reasonCode: commandStatus === 'REJECTED' ? reasonCode : null,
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

const identity = { internalId: 0, itemId: 501, equip: 0, identify: 1, refine: 0, attribute: 0, expireTime: 0,
  favorite: 0, bound: 0, equipSwitch: 0, enchantGrade: 0, uniqueId: '0', cards: [0, 0, 0, 0],
  options: Array.from({ length: 5 }, () => ({ id: 0, value: 0, param: 0 })) };
const kafraBefore = { accountId: 2000001, charId: 150094, storId: 0, revision: 10, inventoryGeneration: 3,
  storageGeneration: 5, capacity: 600, usedSlots: 0, map: 'prontera', consistent: true, available: true,
  service: { npc: 'kaf_prontera2', map: 'prontera', storageMenuIndex: 2 },
  inventory: [{ inventoryIndex: 2, itemId: 501, amount: 5, inventoryGeneration: 3, itemIdentity: identity }], storage: [] };
const kafraAfter = { ...kafraBefore, revision: 11, inventoryGeneration: 4, storageGeneration: 6, usedSlots: 1,
  inventory: [{ inventoryIndex: 2, itemId: 501, amount: 4, inventoryGeneration: 4, itemIdentity: identity }],
  storage: [{ storageIndex: 0, itemId: 501, amount: 1, itemIdentity: identity }] };
const kafraReceipt = { operation: 'DEPOSIT', accountId: 2000001, charId: 150094, storId: 0, outcome: 'CONFIRMED', reason: '',
  sourceIndex: 2, destinationIndex: 0, itemId: 501, amount: 1, itemIdentity: identity,
  inventoryGenerationBefore: 3, inventoryGenerationAfter: 4, storageGenerationBefore: 5, storageGenerationAfter: 6,
  resultingRevision: 11, capacityBefore: 600, capacityAfter: 600,
  sourceAmountBefore: 5, sourceAmountAfter: 4, destinationAmountBefore: 0, destinationAmountAfter: 1,
  zenyBefore: 0, zenyAfter: 0, storageTicketsBefore: 0, storageTicketsAfter: 0,
  inventoryBefore: [null, null, { amount: 5, itemIdentity: identity }], inventoryAfter: [null, null, { amount: 4, itemIdentity: identity }],
  storageBefore: [null], storageAfter: [{ amount: 1, itemIdentity: identity }] };

// Storage execution (exact slot, receipt, dual readback, Zeny/ticket, reject, requery,
// entry) is covered with the real Kafra contract in scripts/test-storage-scenarios.mjs.
await test('storage-deposit execute requires an exact item and slot before any POST', async () => {
  const api = fakeApi({ snapshot: kafraBefore, afterSnapshot: kafraAfter, receipt: kafraReceipt });
  const result = await executeServiceScenario({ api, options, traceId: 't8', scenario: 'storage-deposit', parityLoader: passParity });
  assert.equal(result.failReason, 'EXACT_STORAGE_ITEM_AND_SLOT_REQUIRED');
  assert.equal(api.calls.some((call) => call.method === 'POST'), false);
});

const risks = (mayBreak) => [
  { useBlessing: false, riskKnown: true, mayBreak, mayDowngrade: false, riskReason: 'fixture' },
  { useBlessing: true, riskKnown: true, mayBreak: false, mayDowngrade: false, riskReason: 'fixture' },
];
const refineOption = (mayBreak) => ({ costType: 0, materialItemId: 1010, materialAmount: 1, zeny: 50, blessingItemId: 6635,
  blessingAmount: 0, eligible: true, blessingAllowed: false, blessingEligible: false, reason: '', blessingReason: '', risks: risks(mayBreak) });
const refineIdentity = level => ({ itemId: 1201, uniqueId: '7', refine: level, cards: [0, 0, 0, 0] });
const refineBefore = (mayBreak = false) => ({ charId: 150094, accountId: 2000001, revision: 10, inventoryGeneration: 3, zeny: 1000,
  map: 'prontera', consistent: true, available: true, expiresInMs: 15000,
  services: [{ npcName: 'Hollgrehenn', targetMap: 'prontera' }],
  items: [{ inventoryIndex: 4, itemId: 1201, inventoryGeneration: 3, currentRefine: 0, eligible: true,
    reason: '', identity: refineIdentity(0), options: [refineOption(mayBreak)] }],
  inventory: [{ inventoryIndex: 4, itemId: 1201, refine: 0, amount: 1, inventoryGeneration: 3 },
    { inventoryIndex: 5, itemId: 1010, amount: 1, inventoryGeneration: 3 }] });
const refineAfter = { ...refineBefore(), revision: 11, inventoryGeneration: 4, zeny: 950,
  items: [{ ...refineBefore().items[0], inventoryGeneration: 4, currentRefine: 1, identity: refineIdentity(1) }],
  inventory: [{ inventoryIndex: 4, itemId: 1201, refine: 1, amount: 1, inventoryGeneration: 4 }] };
const refineReceipt = { status: 'CONFIRMED', operation: 'REFINE', outcome: 'SUCCESS', npcName: 'Hollgrehenn', targetMap: 'prontera',
  useBlessing: false, itemPresentAfter: true, inventoryIndex: 4, costType: 0, refineLevelBefore: 0, refineLevelAfter: 1,
  zenyCost: 50, zenyBefore: 1000, zenyAfter: 950, materialAmountBefore: 1, materialAmountAfter: 0,
  blessingAmountBefore: 0, blessingAmountAfter: 0, itemId: 1201, materialItemId: 1010,
  inventoryGenerationBefore: 3, inventoryGenerationAfter: 4, resultingRevision: 11 };

await test('refine-item execute PASS uses refine contract receipt plus readback', async () => {
  const api = fakeApi({ snapshot: refineBefore(), afterSnapshot: refineAfter, receipt: refineReceipt });
  const result = await executeServiceScenario({ api, options: { ...options, refineInventoryIndex: 4, refineCostType: 0 },
    traceId: 't10', scenario: 'refine-item', parityLoader: passParity });
  assert.equal(result.result, 'PASS', result.failReason);
  assert.equal(api.calls.find((call) => call.method === 'POST').body.useBlessing, false);
});

await test('refine-item refuses options that may break the item', async () => {
  const api = fakeApi({ snapshot: refineBefore(true), afterSnapshot: refineAfter, receipt: refineReceipt });
  const result = await executeServiceScenario({ api, options: { ...options, refineInventoryIndex: 4, refineCostType: 0 },
    traceId: 't11', scenario: 'refine-item', parityLoader: passParity });
  assert.equal(result.result, 'BLOCKED');
  assert.equal(result.failReason, 'REFINE_RISK_CONFIRMATION_REQUIRED');
  assert.equal(api.calls.some((call) => call.method === 'POST'), false);
});

const refineOptions = { ...options, refineInventoryIndex: 4, refineCostType: 0, itemId: 1201 };
const runRefine = (api, overrides = {}) => executeServiceScenario({
  api, options: { ...refineOptions, ...overrides }, traceId: 'refine-contract',
  scenario: 'refine-item', parityLoader: passParity,
});
const posts = api => api.calls.filter(call => call.method === 'POST');
const clone = value => structuredClone(value);

await test('refine CLI accepts only explicit refine selection parameters', () => {
  const parsed = parseCli(['--scenario', 'refine-item', '--item-id', '1201', '--inventory-index', '4',
    '--cost-type', '0', '--use-blessing', '--confirm-risk']);
  assert.equal(parsed.refineInventoryIndex, 4);
  assert.equal(parsed.refineCostType, 0);
  assert.equal(parsed.useBlessing, true);
  assert.equal(parsed.confirmRisk, true);
  assert.throws(() => parseCli(['--scenario', 'merchant-buy', '--cost-type', '0']), /refine options require/);
  assert.throws(() => parseCli(['--scenario', 'refine-item', '--inventory-index', '-1']), /inventory-index/);
});

for (const [name, overrides, reason] of [
  ['explicit selection', { refineInventoryIndex: null }, 'REFINE_EXPLICIT_SELECTION_REQUIRED'],
  ['invalid option', { refineCostType: 9 }, 'REFINE_OPTION_UNAVAILABLE'],
]) await test('refine refuses ' + name + ' before POST', async () => {
  const api = fakeApi({ snapshot: refineBefore(), afterSnapshot: refineAfter, receipt: refineReceipt });
  const result = await runRefine(api, overrides);
  assert.equal(result.result, 'BLOCKED');
  assert.equal(result.failReason, reason);
  assert.equal(posts(api).length, 0);
});

for (const [name, change, reason] of [
  ['insufficient material', s => { s.inventory.pop(); }, 'REFINE_MATERIAL_INSUFFICIENT'],
  ['insufficient Zeny', s => { s.zeny = 0; }, 'REFINE_ZENY_INSUFFICIENT'],
  ['Native ineligible option', s => { s.items[0].options[0].eligible = false; s.items[0].options[0].reason = 'MATERIAL_INSUFFICIENT'; },
    'REFINE_OPTION_INELIGIBLE:MATERIAL_INSUFFICIENT'],
  ['unknown risk', s => { s.items[0].options[0].risks[0].riskKnown = false; },
    'REFINE_RISK_UNKNOWN'],
]) await test('refine refuses ' + name + ' before POST', async () => {
  const before = clone(refineBefore()); change(before);
  const api = fakeApi({ snapshot: before, afterSnapshot: before, receipt: refineReceipt });
  const result = await runRefine(api);
  assert.equal(result.result, 'BLOCKED');
  assert.equal(result.failReason, reason);
  assert.equal(posts(api).length, 0);
});

await test('risk confirmation sends the selected Native option once', async () => {
  const before = refineBefore(true);
  const api = fakeApi({ snapshot: before, afterSnapshot: refineAfter, receipt: refineReceipt });
  const result = await runRefine(api, { confirmRisk: true });
  assert.equal(result.result, 'PASS', result.failReason);
  assert.equal(posts(api).length, 1);
  assert.equal(posts(api)[0].body.costType, 0);
  assert.equal(posts(api)[0].body.inventoryIndex, 4);
  assert.equal(posts(api)[0].body.materialItemId, 1010);
  assert.equal('confirmRisk' in posts(api)[0].body, false);
});

await test('blessing selection checks its own materials and Native risk', async () => {
  const before = clone(refineBefore(true));
  const option = before.items[0].options[0];
  option.blessingAllowed = true;
  option.blessingEligible = true;
  option.blessingAmount = 2;
  before.inventory.push({ inventoryIndex: 6, itemId: 6635, amount: 2, inventoryGeneration: 3 });
  const after = clone(refineAfter);
  after.items[0].options[0] = clone(option);
  const receiptValue = { ...refineReceipt, useBlessing: true, blessingAmountBefore: 2, blessingAmountAfter: 0 };
  const api = fakeApi({ snapshot: before, afterSnapshot: after, receipt: receiptValue });
  const result = await runRefine(api, { useBlessing: true });
  assert.equal(result.result, 'PASS', result.failReason);
  assert.equal(posts(api).length, 1);
  assert.equal(posts(api)[0].body.useBlessing, true);
});

for (const [name, change] of [
  ['revision', s => { s.revision += 1; }],
  ['inventory generation', s => { s.inventoryGeneration += 1; }],
  ['equipment identity', s => { s.items[0].identity.uniqueId = 'replacement'; }],
  ['option cost', s => { s.items[0].options[0].zeny += 1; }],
  ['risk', s => { s.items[0].options[0].risks[0].mayDowngrade = true; }],
]) await test('refine refresh rejects changed ' + name, async () => {
  const refreshed = clone(refineBefore()); change(refreshed);
  const api = fakeApi({ snapshot: refineBefore(), refreshedSnapshot: refreshed, afterSnapshot: refineAfter, receipt: refineReceipt });
  const result = await runRefine(api, { confirmRisk: true });
  assert.equal(result.result, 'BLOCKED');
  assert.equal(result.failReason, 'REFINE_SELECTION_STALE');
  assert.equal(posts(api).length, 0);
});

await test('Native reject retains command and verifies no resource change', async () => {
  const before = refineBefore();
  const api = fakeApi({ snapshot: before, afterSnapshot: before, commandStatus: 'REJECTED',
    reasonCode: 'INSUFFICIENT_MATERIAL' });
  const result = await runRefine(api);
  assert.equal(result.result, 'FAIL');
  assert.equal(result.failReason, 'INSUFFICIENT_MATERIAL');
  assert.equal(result.rejectionReadbackClean, true);
  assert.equal(result.receipt, null);
  assert.equal(result.commandId, posts(api)[0].body.commandId);
  assert.equal(posts(api).length, 1);
});

await test('stale revision admission rejection verifies unchanged resources', async () => {
  const before = refineBefore();
  const api = fakeApi({ snapshot: before, afterSnapshot: before, postStatus: 409 });
  const result = await runRefine(api);
  assert.equal(result.result, 'FAIL');
  assert.equal(result.failReason, 'stale_revision');
  assert.equal(result.rejectionReadbackClean, true);
  assert.equal(result.commandId, posts(api)[0].body.commandId);
  assert.equal(posts(api).length, 1);
});

await test('rejected command with changed resources cannot claim clean rejection', async () => {
  const api = fakeApi({ snapshot: refineBefore(), afterSnapshot: refineAfter, commandStatus: 'REJECTED' });
  const result = await runRefine(api);
  assert.equal(result.rejectionReadbackClean, false);
});

await test('ambiguous POST retains original command and never resubmits', async () => {
  const api = fakeApi({ snapshot: refineBefore(), afterSnapshot: refineAfter,
    postError: new Error('network disconnected') });
  const result = await runRefine(api);
  assert.equal(result.result, 'BLOCKED');
  assert.equal(result.failReason, 'COMMAND_SUBMISSION_UNKNOWN');
  assert.equal(result.submitted, 'UNKNOWN');
  assert.equal(result.commandId, posts(api)[0].body.commandId);
  assert.equal(posts(api).length, 1);
});

await test('unknown Native result retains command and never resubmits', async () => {
  const api = fakeApi({ snapshot: refineBefore(), afterSnapshot: refineAfter, commandStatus: 'UNCERTAIN' });
  const result = await runRefine(api);
  assert.equal(result.result, 'FAIL');
  assert.equal(result.commandStatus, 'UNCERTAIN');
  assert.equal(result.commandId, posts(api)[0].body.commandId);
  assert.equal(posts(api).length, 1);
});

await test('Native status timeout keeps the command identity without retry', async () => {
  const api = fakeApi({ snapshot: refineBefore(), afterSnapshot: refineAfter, commandStatus: 'ACCEPTED' });
  const result = await runRefine(api, { timeoutMs: 5 });
  assert.equal(result.result, 'FAIL');
  assert.equal(result.commandId, posts(api)[0].body.commandId);
  assert.equal(posts(api).length, 1);
});

await test('receipt mismatch fails at Native result with original command identity', async () => {
  const api = fakeApi({ snapshot: refineBefore(), afterSnapshot: refineAfter,
    receipt: { ...refineReceipt, costType: 1 } });
  const result = await runRefine(api);
  assert.equal(result.result, 'FAIL');
  assert.equal(result.failReason, 'RECEIPT_MISSING_OR_MISMATCH');
  assert.equal(result.commandId, posts(api)[0].body.commandId);
});

for (const [name, after, receiptValue] of [
  ['stale inventory', refineBefore(), refineReceipt],
  ['wrong material count', { ...refineAfter, inventory: [...refineAfter.inventory,
    { inventoryIndex: 5, itemId: 1010, amount: 1, inventoryGeneration: 4 }] }, refineReceipt],
  ['equipment replacement', { ...refineAfter, items: [{ ...refineAfter.items[0],
    identity: { ...refineAfter.items[0].identity, uniqueId: 'replacement' } }] }, refineReceipt],
]) await test('refine readback rejects ' + name, async () => {
  const api = fakeApi({ snapshot: refineBefore(), afterSnapshot: after, receipt: receiptValue });
  const result = await runRefine(api, { timeoutMs: 5 });
  assert.equal(result.result, 'FAIL');
  assert.equal(result.firstBrokenTransition, 'Native Result -> Authoritative State');
  assert.equal(result.commandId, posts(api)[0].body.commandId);
  assert.equal(posts(api).length, 1);
});

for (const [outcome, level, present] of [
  ['FAILURE', 4, true], ['DOWNGRADE', 3, true], ['BREAK', null, false], ['PRESERVED', 4, true],
]) await test('refine interprets ' + outcome + ' receipt and authoritative readback', async () => {
  const before = clone(refineBefore());
  before.items[0].currentRefine = 4;
  before.items[0].identity.refine = 4;
  before.inventory[0].refine = 4;
  const after = { ...clone(refineAfter),
    items: present ? [{ ...clone(refineAfter.items[0]), currentRefine: level, identity: refineIdentity(level) }] : [],
    inventory: present ? [{ ...clone(refineAfter.inventory[0]), refine: level }] : [] };
  const receiptValue = { ...refineReceipt, outcome, refineLevelBefore: 4,
    refineLevelAfter: level, itemPresentAfter: present };
  const api = fakeApi({ snapshot: before, afterSnapshot: after, receipt: receiptValue });
  const result = await runRefine(api);
  assert.equal(result.result, 'PASS', result.failReason);
  assert.equal(result.receipt.outcome, outcome);
  assert.equal(result.observed.before.materialAmount, 1);
  assert.equal(result.observed.after.materialAmount, 0);
  assert.equal(result.observed.after.zeny, 950);
  assert.equal(result.observed.after.equipmentIdentityMatched, true);
});

await test('missing contract module is BLOCKED, not a crash', async () => {
  const result = await executeServiceScenario({ api: fakeApi({ snapshot: kafraBefore }), options, traceId: 't12',
    scenario: 'storage-withdraw', parityLoader: passParity, contractLoader: async () => { throw new Error('missing'); } });
  assert.equal(result.result, 'BLOCKED');
  assert.equal(result.failReason, 'KAFRA_CONTRACT_UNAVAILABLE');
});

await test('every service scenario maps to a Native action', () => {
  assert.deepEqual(Object.keys(SERVICE_SCENARIOS).sort(), ['merchant-buy', 'merchant-sell', 'refine-item', 'storage-deposit', 'storage-entry', 'storage-withdraw']);
});

await test('Merchant BUY selects one server category and uses state-only readback',async()=>{
  const api=fakeApi({snapshot,afterSnapshot,receipt});
  const result=await executeServiceScenario({api,options:{...options,itemId:501},traceId:'bounded-buy',scenario:'merchant-buy',parityLoader:passParity});
  assert.equal(result.result,'PASS',result.failReason);
  const paths=api.calls.filter(c=>c.path.startsWith('/api/merchant')).map(c=>c.path);
  assert.equal(paths[0],'/api/merchant?category=popular');
  assert.ok(paths.slice(1).every(p=>p==='/api/merchant?view=state'));
});
await test('Merchant SELL dry-run uses state only; unknown BUY classification fails closed',async()=>{
  const api=fakeApi({snapshot});
  await executeServiceScenario({api,options:{...options,dryRun:true},traceId:'bounded-sell',scenario:'merchant-sell',parityLoader:passParity});
  assert.ok(api.calls.some(c=>c.path==='/api/merchant?view=state'));
  assert.ok(api.calls.filter(c=>c.path.startsWith('/api/merchant')).every(c=>c.path==='/api/merchant?view=state'));
  const unknown=fakeApi({snapshot});
  const result=await executeServiceScenario({api:unknown,options:{...options,itemId:999999},traceId:'unknown-buy',scenario:'merchant-buy',parityLoader:passParity});
  assert.equal(result.result,'BLOCKED');assert.equal(unknown.calls.length,0);
});
console.log('SERVICE_SCENARIO_TEST_PASS checks=' + checks);
