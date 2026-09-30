// Service scenarios for the synthetic Player runner: Merchant, Kafra storage, Refine.
// Payloads, receipt checks and readback checks reuse the existing Dashboard contracts
// (merchant-contract.mjs, kafra-contract.mjs, refine-contract.mjs). The scenario never
// builds its own payload. Contracts load dynamically so a branch without one reports
// BLOCKED instead of failing to load. Dry-run never dispatches; mutation needs --execute.
import { randomUUID } from 'node:crypto';
import { merchantCategoryForItem } from '../../../ops/ro-stack/merchant-category-projection.mjs';
import { loadParity, PARITY } from './command-contract-parity.mjs';
import { executeStorageEntry, executeStorageTransfer } from './storage-scenarios.mjs';
import {
  RESULT,
  firstBrokenTransition,
  resultFromTransitions,
  sleep,
  transition,
} from './scenario-core.mjs';

const CONTRACT_ROOT = '../../../ops/ro-stack/dashboard/';

export const SERVICE_SCENARIOS = Object.freeze({
  'merchant-buy': Object.freeze({ action: 'service_shop_buy', kind: 'MERCHANT', operation: 'BUY' }),
  'merchant-sell': Object.freeze({ action: 'service_shop_sell', kind: 'MERCHANT', operation: 'SELL' }),
  'storage-deposit': Object.freeze({ action: 'service_storage_deposit', kind: 'KAFRA', operation: 'DEPOSIT' }),
  'storage-withdraw': Object.freeze({ action: 'service_storage_withdraw', kind: 'KAFRA', operation: 'WITHDRAW' }),
  'storage-entry': Object.freeze({ action: 'service_enter', kind: 'KAFRA_ENTRY', operation: 'ENTER' }),
  'refine-item': Object.freeze({ action: 'service_refine_item', kind: 'REFINE', operation: 'REFINE' }),
});

const STEP_NAMES = Object.freeze({
  api: 'HTTP -> Controller',
  controller: 'Controller -> Command',
  command: 'Command -> Native Receive',
  native: 'Native Receive -> Native Result',
  state: 'Native Result -> Authoritative State',
  events: 'Authoritative State -> Event Ledger',
});
const ORDER = ['api', 'controller', 'command', 'native', 'state', 'events'];

export function isServiceScenario(scenario) {
  return Object.prototype.hasOwnProperty.call(SERVICE_SCENARIOS, String(scenario ?? ''));
}

function finish(base, steps, { blocked = false, failReason = null, extra = {} } = {}) {
  const filled = {};
  for (const key of ORDER) filled[key] = steps[key] ?? transition(STEP_NAMES[key], false, 'not_reached');
  const transitions = ORDER.map((key) => filled[key]);
  const result = resultFromTransitions(transitions, blocked);
  return {
    ...base,
    ...filled,
    firstBrokenTransition: result === RESULT.PASS ? null : firstBrokenTransition(transitions),
    result,
    failReason: result === RESULT.PASS ? null
      : (failReason ?? transitions.find((entry) => !entry.ok && entry.reason !== 'not_reached')?.reason ?? 'not_reached'),
    durationMs: 0,
    ...extra,
  };
}

export function parityStep(action, parityLoader = loadParity) {
  const parity = parityLoader({ actions: [action] });
  const row = parity.actions?.[0] ?? null;
  if (parity.result === PARITY.UNKNOWN || !row) {
    return { ok: false, blocked: true, reason: 'CONTRACT_PARITY_' + (parity.reason ?? 'UNKNOWN'), parity };
  }
  if (row.result === PARITY.INCONCLUSIVE) {
    // Static analysis cannot see a helper-built payload; continue to the live path.
    return { ok: true, blocked: false, reason: null, parity: row, inconclusive: true };
  }
  if (row.result !== PARITY.PASS) {
    const missing = row.missingRequired.length ? ':missing=' + row.missingRequired.join('|') : '';
    const unknown = row.unknownFields.length ? ':unknown=' + row.unknownFields.join('|') : '';
    return { ok: false, blocked: false, reason: 'CONTRACT_PARITY_FAIL:' + row.problems.join('|') + missing + unknown, parity: row };
  }
  return { ok: true, blocked: false, reason: null, parity: row };
}

async function defaultContractLoader(name) {
  return import(CONTRACT_ROOT + name + '-contract.mjs');
}

const matchesItem = (row, itemId) => itemId == null || row.itemId === Number(itemId);
const number = value => Number.isSafeInteger(value) && value >= 0 ? value : null;
const itemAmount = (snapshot, itemId) => {
  if (!Array.isArray(snapshot?.inventory)) return null;
  let total = 0;
  for (const row of snapshot.inventory) {
    if (row.itemId !== itemId) continue;
    const amount = number(row.amount);
    if (amount === null) return null;
    total += amount;
  }
  return total;
};
const equipmentIdentity = item => {
  if (!item?.identity || typeof item.identity !== 'object') return null;
  const { refine, ...unchanged } = item.identity;
  return JSON.stringify(Object.fromEntries(Object.entries(unchanged).sort(([a], [b]) => a.localeCompare(b))));
};
const selectedEquipment = (snapshot, index) =>
  snapshot?.items?.find(item => item.inventoryIndex === index) ?? null;
const refineResourcesUnchanged = (before, after, plan, payload) => Boolean(
  after?.consistent && after.charId === before.charId && after.accountId === before.accountId &&
  after.zeny === before.zeny && after.revision === before.revision &&
  after.inventoryGeneration === before.inventoryGeneration &&
  itemAmount(after, payload.materialItemId) === plan.materialBefore &&
  (!payload.useBlessing || itemAmount(after, plan.option.blessingItemId) === plan.blessingBefore) &&
  equipmentIdentity(selectedEquipment(after, payload.inventoryIndex)) === plan.identityBefore &&
  selectedEquipment(after, payload.inventoryIndex)?.currentRefine === plan.refineBefore);

// Per-kind adapters: which snapshot to read, how to select a row, and how to judge
// the receipt and the authoritative readback. All judgement comes from the contract.
export const SERVICE_ADAPTERS = Object.freeze({
  MERCHANT: {
    contract: 'merchant',
    snapshotPath: '/api/merchant?view=state',
    selectionPath(spec, options) {
      if (spec.operation === 'SELL') return this.snapshotPath;
      const category = options.itemId == null ? 'popular' : merchantCategoryForItem(options.itemId);
      if (!category) throw Error('MERCHANT_CATEGORY_MAPPING_MISSING');
      return `/api/merchant?category=${category}`;
    },
    plan(contract, snapshot, spec, options, commandId) {
      for (const shop of snapshot.shops ?? []) {
        const rows = spec.operation === 'BUY' ? shop.buy : shop.sell;
        const row = rows.find((entry) => matchesItem(entry, options.itemId));
        if (row) return { payload: contract.merchantCommandPayload(snapshot, shop, row, spec.operation, 1, commandId) };
      }
      return { blocked: 'MERCHANT_ROW_UNAVAILABLE' };
    },
    receiptOk: (contract, receipt, payload, spec) =>
      receipt?.commandId === payload.commandId && receipt?.operation === spec.operation,
    readbackOk: (contract, snapshot, receipt, payload, before) =>
      contract.merchantReadbackReady(snapshot, receipt, payload.commandId) && receipt.zenyBefore === before.zeny,
  },
  KAFRA: {
    contract: 'kafra',
    snapshotPath: '/api/kafra',
    plan(contract, snapshot, spec, options, commandId) {
      const rows = spec.operation === 'DEPOSIT' ? snapshot.inventory : snapshot.storage;
      const row = (rows ?? []).find((entry) => matchesItem(entry, options.itemId) &&
        (spec.operation !== 'DEPOSIT' || !entry.itemIdentity?.equip));
      if (!row) return { blocked: 'KAFRA_ROW_UNAVAILABLE' };
      return { payload: contract.kafraCommandPayload(snapshot, row, spec.operation, 1, commandId) };
    },
    receiptOk: (contract, receipt, payload) =>
      receipt?.commandId === payload.commandId && receipt?.outcome === 'CONFIRMED',
    readbackOk: (contract, snapshot, receipt, payload) => contract.kafraReadbackReady(snapshot, receipt, payload),
  },
  REFINE: {
    contract: 'refine',
    snapshotPath: '/api/refine',
    plan(contract, snapshot, spec, options, commandId) {
      const service = snapshot.services?.[0];
      if (!service) return { blocked: 'REFINE_SERVICE_UNAVAILABLE' };
      if (!options.dryRun && (options.refineInventoryIndex == null || options.refineCostType == null))
        return { blocked: 'REFINE_EXPLICIT_SELECTION_REQUIRED' };
      const item = (snapshot.items ?? []).find(row => matchesItem(row, options.itemId) &&
        (options.refineInventoryIndex == null || row.inventoryIndex === options.refineInventoryIndex));
      if (!item) return { blocked: 'REFINE_EQUIPMENT_UNAVAILABLE' };
      if (!item.eligible) return { blocked: 'REFINE_EQUIPMENT_INELIGIBLE:' + item.reason };
      const option = (item.options ?? []).find(row =>
        options.refineCostType == null || row.costType === options.refineCostType);
      if (!option) return { blocked: 'REFINE_OPTION_UNAVAILABLE' };
      const useBlessing = options.useBlessing === true;
      if (!(useBlessing ? option.blessingAllowed && option.blessingEligible : option.eligible))
        return { blocked: 'REFINE_OPTION_INELIGIBLE:' + (useBlessing ? option.blessingReason : option.reason) };
      const risk = contract.refineRisk(option, useBlessing);
      if (!risk?.riskKnown) return { blocked: 'REFINE_RISK_UNKNOWN' };
      if ((risk.mayBreak || risk.mayDowngrade) && options.confirmRisk !== true)
        return { blocked: 'REFINE_RISK_CONFIRMATION_REQUIRED' };
      const materialBefore = itemAmount(snapshot, option.materialItemId);
      const blessingBefore = itemAmount(snapshot, option.blessingItemId);
      if (materialBefore === null || (useBlessing && blessingBefore === null))
        return { blocked: 'REFINE_MATERIAL_READBACK_UNAVAILABLE' };
      if (materialBefore < option.materialAmount ||
          (useBlessing && blessingBefore < option.blessingAmount))
        return { blocked: 'REFINE_MATERIAL_INSUFFICIENT' };
      if (!Number.isSafeInteger(snapshot.zeny) || snapshot.zeny < option.zeny)
        return { blocked: 'REFINE_ZENY_INSUFFICIENT' };
      const payload = contract.refinePayload(snapshot, item, option, useBlessing, service, commandId);
      const context = contract.refineSelectionContext(snapshot, payload);
      const identityBefore = equipmentIdentity(item);
      if (!identityBefore || !Number.isSafeInteger(item.currentRefine))
        return { blocked: 'REFINE_EQUIPMENT_IDENTITY_UNAVAILABLE' };
      return { payload, context, option, identityBefore, refineBefore: item.currentRefine,
        materialBefore, blessingBefore };
    },
    receiptOk(contract, receipt, payload, spec, plan, before) {
      return contract.receiptMatches(receipt, payload) &&
        receipt.refineLevelBefore === plan.refineBefore &&
        receipt.zenyBefore === before.zeny &&
        receipt.zenyCost === plan.option.zeny &&
        receipt.zenyAfter === before.zeny - plan.option.zeny &&
        receipt.materialAmountBefore === plan.materialBefore &&
        receipt.materialAmountAfter === plan.materialBefore - plan.option.materialAmount &&
        (!payload.useBlessing || (receipt.blessingAmountBefore === plan.blessingBefore &&
          receipt.blessingAmountAfter === plan.blessingBefore - plan.option.blessingAmount));
    },
    readbackOk(contract, snapshot, receipt, payload, before, plan) {
      if (!contract.refineReadbackReady(snapshot, receipt,
        { ...payload, charId: before.charId, accountId: before.accountId })) return false;
      if (itemAmount(snapshot, payload.materialItemId) !== receipt.materialAmountAfter) return false;
      if (payload.useBlessing && itemAmount(snapshot, plan.option.blessingItemId) !== receipt.blessingAmountAfter)
        return false;
      const afterItem = selectedEquipment(snapshot, payload.inventoryIndex);
      return receipt.itemPresentAfter
        ? equipmentIdentity(afterItem) === plan.identityBefore &&
          afterItem.currentRefine === receipt.refineLevelAfter &&
          afterItem.identity.refine === receipt.refineLevelAfter
        : afterItem === null;
    },
  },
});

async function pollCommand(api, charId, commandId, options) {
  const started = Date.now();
  let command = null;
  let lastError = null;
  let leftQueue = false;
  while (Date.now() - started <= options.timeoutMs) {
    const response = await api.command(charId, commandId);
    command = response.body?.command ?? null;
    if (!response.ok) lastError = response.body?.error ?? 'command_http_' + response.status;
    const status = String(command?.status ?? '').toUpperCase();
    if (status && status !== 'QUEUED') leftQueue = true;
    if (['CONFIRMED', 'REJECTED', 'FAILED', 'UNCERTAIN'].includes(status)) break;
    await sleep(Math.min(500, Math.max(100, options.timeoutMs / 40)));
  }
  return { command, lastError, leftQueue, timedOut: Date.now() - started > options.timeoutMs };
}

async function executeWithContract({ api, options, spec, base, parity, contractLoader }) {
  const adapter = SERVICE_ADAPTERS[spec.kind];
  const steps = {};
  let contract;
  try { contract = await contractLoader(adapter.contract); }
  catch { return finish(base, steps, { blocked: true, failReason: spec.kind + '_CONTRACT_UNAVAILABLE' }); }
  const login = await api.login();
  if (!login.ok) return finish(base, steps, { blocked: true, failReason: login.body?.error ?? 'AUTH_FAILED' });
  let selectionPath;
  try { selectionPath = adapter.selectionPath?.(spec, options) ?? adapter.snapshotPath; }
  catch (error) { return finish(base, steps, { blocked: true, failReason: error.message }); }
  const beforeResponse = await api.request(selectionPath);
  const before = beforeResponse.body ?? {};
  steps.api = transition(STEP_NAMES.api, beforeResponse.ok,
    beforeResponse.ok ? null : before.error ?? 'snapshot_http_' + beforeResponse.status, { httpStatus: beforeResponse.status });
  if (!beforeResponse.ok) return finish(base, steps);
  const charId = Number(before.charId ?? options.charId ?? 0) || null;
  base.charId = charId;
  if (options.charId && charId && Number(options.charId) !== charId)
    return finish(base, steps, { blocked: true, failReason: 'CHARACTER_OWNERSHIP_MISMATCH' });
  if (!before.consistent || !before.available)
    return finish(base, steps, { blocked: true, failReason: before.reason ?? spec.kind + '_SNAPSHOT_UNAVAILABLE',
      extra: { precondition: spec.kind + ' snapshot not consistent/available at map=' + (before.map ?? 'UNKNOWN') } });
  const commandId = randomUUID();
  let plan;
  try { plan = adapter.plan(contract, before, spec, options, commandId); }
  catch (error) { return finish(base, steps, { blocked: true, failReason: error.message }); }
  if (plan.blocked) return finish(base, steps, { blocked: true, failReason: plan.blocked });
  const payload = plan.payload;
  const precondition = 'map=' + (before.map ?? 'UNKNOWN') + ' revision=' + before.revision +
    ' item=' + payload.itemId + ' npc=' + payload.npcName;
  if (options.dryRun) {
    return finish(base, steps, { blocked: true, failReason: 'DRY_RUN_READY_USE_EXECUTE',
      extra: { precondition, plannedPayload: payload, contractParity: parity } });
  }
  if (spec.kind === 'REFINE') {
    let refreshed;
    try {
      const response = await api.request(adapter.snapshotPath);
      refreshed = response.ok ? response.body : null;
      if (!refreshed?.consistent || !refreshed.available ||
          !Number.isFinite(refreshed.expiresInMs) || refreshed.expiresInMs <= 0)
        throw Error('REFINE_SELECTION_STALE');
      if (contract.refineSelectionContext(refreshed, payload).fingerprint !== plan.context.fingerprint)
        throw Error('REFINE_SELECTION_STALE');
    } catch (error) {
      return finish(base, steps, { blocked: true, failReason: error.message,
        extra: { precondition, commandId, submitted: false } });
    }
  }
  let post;
  try {
    post = await api.request('/api/ro/agents/' + charId + '/ownership/commands', {
      method: 'POST', body: JSON.stringify(payload),
    });
  } catch (error) {
    return finish(base, steps, { blocked: true, failReason: 'COMMAND_SUBMISSION_UNKNOWN',
      extra: { precondition, commandId, submitted: 'UNKNOWN', error: error.message } });
  }
  const queued = post.body?.command ?? null;
  steps.controller = transition(STEP_NAMES.controller, post.status === 202 && queued?.commandId === commandId,
    post.status === 202 ? (queued ? null : 'command_not_created') : post.body?.error ?? 'http_' + post.status,
    { httpStatus: post.status });
  if (!steps.controller.ok) {
    let rejectionReadbackClean = null;
    if (spec.kind === 'REFINE' && post.status >= 400 && post.status < 500) {
      try {
        const response = await api.request(adapter.snapshotPath);
        rejectionReadbackClean = refineResourcesUnchanged(before, response.body, plan, payload);
      } catch { rejectionReadbackClean = false; }
    }
    return finish(base, steps, { extra: { precondition, commandId, submitted: 'UNKNOWN',
      rejectionReadbackClean } });
  }
  let polled;
  try { polled = await pollCommand(api, charId, commandId, options); }
  catch (error) {
    return finish(base, steps, { blocked: true, failReason: 'COMMAND_STATUS_UNKNOWN',
      extra: { precondition, commandId, submitted: true, error: error.message } });
  }
  const status = String(polled.command?.status ?? 'UNKNOWN').toUpperCase();
  steps.command = transition(STEP_NAMES.command, polled.leftQueue,
    polled.leftQueue ? null : (polled.lastError ?? 'native_not_received'), { status, timedOut: !polled.leftQueue && polled.timedOut });
  const receipt = polled.command?.receipt ?? null;
  const receiptOk = status === 'CONFIRMED' && adapter.receiptOk(contract, receipt, payload, spec, plan, before);
  steps.native = transition(STEP_NAMES.native, receiptOk,
    receiptOk ? null : status === 'CONFIRMED' ? 'RECEIPT_MISSING_OR_MISMATCH' : (polled.command?.reasonCode || status),
    { status, reasonCode: polled.command?.reasonCode ?? null, timedOut: polled.timedOut && status !== 'CONFIRMED' });
  let after = null;
  let readback = false;
  let readbackError = null;
  if (receiptOk) {
    const started = Date.now();
    while (Date.now() - started <= options.timeoutMs) {
      let response;
      try { response = await api.request(adapter.snapshotPath); }
      catch (error) { readbackError = error.message; break; }
      after = response.body ?? null;
      if (after?.charId === charId && adapter.readbackOk(contract, after, receipt, payload, before, plan)) { readback = true; break; }
      await sleep(Math.min(1000, Math.max(100, options.timeoutMs / 20)));
    }
  } else if (spec.kind === 'REFINE' && status === 'REJECTED') {
    try {
      const response = await api.request(adapter.snapshotPath);
      after = response.body ?? null;
    } catch (error) { readbackError = error.message; }
  }
  const rejectionClean = spec.kind !== 'REFINE' || status !== 'REJECTED' ||
    refineResourcesUnchanged(before, after, plan, payload);
  steps.state = transition(STEP_NAMES.state, readback, readback ? null : spec.kind + '_READBACK_NOT_CONVERGED',
    { revisionBefore: before.revision ?? null, revisionAfter: after?.revision ?? null,
      rejectionClean: status === 'REJECTED' ? rejectionClean : null });
  let events;
  try { events = await api.events(); }
  catch { events = { ok: false, status: 0 }; }
  steps.events = transition(STEP_NAMES.events, events.ok, events.ok ? null : 'events_http_' + events.status,
    { observationOnly: true, note: 'no required ledger event for this service; checks ledger reachability' });
  const refineObserved = spec.kind === 'REFINE' ? {
    before: { map: before.map, revision: before.revision, inventoryGeneration: before.inventoryGeneration,
      zeny: before.zeny, refineLevel: plan.refineBefore, materialAmount: plan.materialBefore,
      equipmentIdentityMatched: true },
    after: after ? { map: after.map, revision: after.revision, inventoryGeneration: after.inventoryGeneration,
      zeny: after.zeny, refineLevel: selectedEquipment(after, payload.inventoryIndex)?.currentRefine ?? null,
      materialAmount: itemAmount(after, payload.materialItemId),
      equipmentIdentityMatched: status === 'REJECTED'
        ? equipmentIdentity(selectedEquipment(after, payload.inventoryIndex)) === plan.identityBefore
        : receipt?.itemPresentAfter
          ? equipmentIdentity(selectedEquipment(after, payload.inventoryIndex)) === plan.identityBefore
          : selectedEquipment(after, payload.inventoryIndex) === null } : null,
  } : null;
  return finish(base, steps, { extra: { precondition, commandId, receipt,
    commandStatus: status, submitted: true, readbackError,
    rejectionReadbackClean: status === 'REJECTED' ? rejectionClean : null,
    traceCorrelation: polled.command?.traceId ?? null,
    observed: refineObserved ?? { before: { map: before.map, revision: before.revision },
      after: after ? { map: after.map, revision: after.revision } : null } } });
}

export async function executeServiceScenario({
  api, options, traceId, scenario, parityLoader = loadParity, contractLoader = defaultContractLoader,
}) {
  const spec = SERVICE_SCENARIOS[scenario];
  const base = { scenario, traceId, charId: options.charId ?? null, precondition: 'NOT_EXECUTED',
    action: 'POST /api/ro/agents/:charId/ownership/commands { action: ' + spec.action + ' }' };
  if (spec.kind === 'KAFRA_ENTRY') {
    let entryContract;
    try { entryContract = await contractLoader('service-entry'); }
    catch { return finish(base, {}, { blocked: true, failReason: 'SERVICE_ENTRY_CONTRACT_UNAVAILABLE' }); }
    return executeStorageEntry({ api, options, base, entryContract });
  }
  const parity = parityStep(spec.action, parityLoader);
  if (!parity.ok) {
    const steps = {
      api: transition(STEP_NAMES.api, !parity.blocked, parity.blocked ? parity.reason : null,
        { observationOnly: true, evidence: 'STATIC_CONTRACT_PARITY' }),
      controller: transition(STEP_NAMES.controller, false, parity.reason, { evidence: 'STATIC_CONTRACT_PARITY' }),
    };
    return finish(base, steps, { blocked: parity.blocked, failReason: parity.reason,
      extra: { precondition: 'contract parity (local source)', contractParity: parity.parity, evidenceScope: 'LOCAL_SOURCE' } });
  }
  if (spec.kind === 'KAFRA') {
    let contract;
    try { contract = await contractLoader('kafra'); }
    catch { return finish(base, {}, { blocked: true, failReason: 'KAFRA_CONTRACT_UNAVAILABLE' }); }
    return executeStorageTransfer({ api, options, spec, base, parity: parity.parity, contract });
  }
  return executeWithContract({ api, options, spec, base, parity: parity.parity, contractLoader });
}
