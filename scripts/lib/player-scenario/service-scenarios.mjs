// Service scenarios for the synthetic Player runner: Merchant, Kafra storage, Refine.
// Payloads, receipt checks and readback checks reuse the existing Dashboard contracts
// (merchant-contract.mjs, kafra-contract.mjs, refine-contract.mjs). The scenario never
// builds its own payload. Contracts load dynamically so a branch without one reports
// BLOCKED instead of failing to load. Dry-run never dispatches; mutation needs --execute.
import { randomUUID } from 'node:crypto';
import { loadParity, PARITY } from './command-contract-parity.mjs';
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

// Per-kind adapters: which snapshot to read, how to select a row, and how to judge
// the receipt and the authoritative readback. All judgement comes from the contract.
export const SERVICE_ADAPTERS = Object.freeze({
  MERCHANT: {
    contract: 'merchant',
    snapshotPath: '/api/merchant',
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
      for (const item of snapshot.items ?? []) {
        if (!matchesItem(item, options.itemId) || !item.eligible) continue;
        for (const option of item.options ?? []) {
          if (!option.eligible) continue;
          // Scenario refines only when the Native risk projection says the item cannot break.
          const risk = contract.refineRisk(option, false);
          if (!risk?.riskKnown || risk.mayBreak !== false) continue;
          return { payload: contract.refinePayload(snapshot, item, option, false, service, commandId) };
        }
      }
      return { blocked: 'REFINE_SAFE_OPTION_UNAVAILABLE' };
    },
    receiptOk: (contract, receipt, payload) => receipt?.commandId === payload.commandId,
    readbackOk: (contract, snapshot, receipt, payload, before) => contract.refineReadbackReady(snapshot, receipt,
      { ...payload, charId: before.charId, accountId: before.accountId }),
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
  const beforeResponse = await api.request(adapter.snapshotPath);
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
  const post = await api.request('/api/ro/agents/' + charId + '/ownership/commands', {
    method: 'POST', body: JSON.stringify(payload),
  });
  const queued = post.body?.command ?? null;
  steps.controller = transition(STEP_NAMES.controller, post.status === 202 && queued?.commandId === commandId,
    post.status === 202 ? (queued ? null : 'command_not_created') : post.body?.error ?? 'http_' + post.status,
    { httpStatus: post.status });
  if (!steps.controller.ok) return finish(base, steps, { extra: { precondition, commandId } });
  const polled = await pollCommand(api, charId, commandId, options);
  const status = String(polled.command?.status ?? 'UNKNOWN').toUpperCase();
  steps.command = transition(STEP_NAMES.command, polled.leftQueue,
    polled.leftQueue ? null : (polled.lastError ?? 'native_not_received'), { status, timedOut: !polled.leftQueue && polled.timedOut });
  const receipt = polled.command?.receipt ?? null;
  const receiptOk = status === 'CONFIRMED' && adapter.receiptOk(contract, receipt, payload, spec);
  steps.native = transition(STEP_NAMES.native, receiptOk,
    receiptOk ? null : status === 'CONFIRMED' ? 'RECEIPT_MISSING_OR_MISMATCH' : (polled.command?.reasonCode || status),
    { status, reasonCode: polled.command?.reasonCode ?? null, timedOut: polled.timedOut && status !== 'CONFIRMED' });
  let after = null;
  let readback = false;
  if (receiptOk) {
    const started = Date.now();
    while (Date.now() - started <= options.timeoutMs) {
      const response = await api.request(adapter.snapshotPath);
      after = response.body ?? null;
      if (after?.charId === charId && adapter.readbackOk(contract, after, receipt, payload, before)) { readback = true; break; }
      await sleep(Math.min(1000, Math.max(100, options.timeoutMs / 20)));
    }
  }
  steps.state = transition(STEP_NAMES.state, readback, readback ? null : spec.kind + '_READBACK_NOT_CONVERGED',
    { revisionBefore: before.revision ?? null, revisionAfter: after?.revision ?? null });
  const events = await api.events();
  steps.events = transition(STEP_NAMES.events, events.ok, events.ok ? null : 'events_http_' + events.status,
    { observationOnly: true, note: 'no required ledger event for this service; checks ledger reachability' });
  return finish(base, steps, { extra: { precondition, commandId, receipt,
    traceCorrelation: polled.command?.traceId ?? null,
    observed: { before: { map: before.map, revision: before.revision }, after: after ? { map: after.map, revision: after.revision } : null } } });
}

export async function executeServiceScenario({
  api, options, traceId, scenario, parityLoader = loadParity, contractLoader = defaultContractLoader,
}) {
  const spec = SERVICE_SCENARIOS[scenario];
  const base = { scenario, traceId, charId: options.charId ?? null, precondition: 'NOT_EXECUTED',
    action: 'POST /api/ro/agents/:charId/ownership/commands { action: ' + spec.action + ' }' };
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
  return executeWithContract({ api, options, spec, base, parity: parity.parity, contractLoader });
}
