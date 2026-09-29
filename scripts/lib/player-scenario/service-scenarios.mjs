// Service scenarios for the synthetic Player runner: Merchant, Kafra storage, Refine.
// Payload shapes come from existing canonical contracts only:
//   Merchant  -> ops/ro-stack/dashboard/merchant-contract.mjs
//   Storage / Refine -> Native conf/persistent_agent_commands.json via contract parity
// Dry-run never dispatches. Mutation requires --execute.
import { randomUUID } from 'node:crypto';
import {
  merchantCommandPayload,
  merchantReadbackReady,
} from '../../../ops/ro-stack/dashboard/merchant-contract.mjs';
import { loadParity, PARITY } from './command-contract-parity.mjs';
import {
  RESULT,
  firstBrokenTransition,
  resultFromTransitions,
  sleep,
  transition,
} from './scenario-core.mjs';

export const SERVICE_SCENARIOS = Object.freeze({
  'merchant-buy': Object.freeze({ action: 'service_shop_buy', kind: 'MERCHANT', operation: 'BUY' }),
  'merchant-sell': Object.freeze({ action: 'service_shop_sell', kind: 'MERCHANT', operation: 'SELL' }),
  'storage-deposit': Object.freeze({ action: 'service_storage_deposit', kind: 'STORAGE', operation: 'DEPOSIT' }),
  'storage-withdraw': Object.freeze({ action: 'service_storage_withdraw', kind: 'STORAGE', operation: 'WITHDRAW' }),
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
  for (const key of ORDER) {
    filled[key] = steps[key] ?? transition(STEP_NAMES[key], false, 'not_reached');
  }
  const transitions = ORDER.map((key) => filled[key]);
  const result = resultFromTransitions(transitions, blocked);
  return {
    ...base,
    ...filled,
    firstBrokenTransition: result === RESULT.PASS ? null : firstBrokenTransition(transitions),
    result,
    failReason: result === RESULT.PASS ? null : (failReason ?? transitions.find((entry) => !entry.ok && entry.reason !== 'not_reached')?.reason ?? 'not_reached'),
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

function selectMerchantRow(snapshot, operation, itemId) {
  for (const shop of snapshot.shops ?? []) {
    const rows = operation === 'BUY' ? shop.buy : shop.sell;
    const row = rows.find((entry) => itemId == null || entry.itemId === Number(itemId));
    if (row) return { shop, row };
  }
  return null;
}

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

async function executeMerchant({ api, options, traceId, scenario, spec, base, parity }) {
  const steps = {};
  const login = await api.login();
  if (!login.ok) return finish(base, steps, { blocked: true, failReason: login.body?.error ?? 'AUTH_FAILED' });
  const beforeResponse = await api.request('/api/merchant');
  const before = beforeResponse.body ?? {};
  steps.api = transition(STEP_NAMES.api, beforeResponse.ok, beforeResponse.ok ? null : before.error ?? 'merchant_http_' + beforeResponse.status,
    { httpStatus: beforeResponse.status });
  if (!beforeResponse.ok) return finish(base, steps);
  const charId = Number(before.charId ?? options.charId ?? 0) || null;
  base.charId = charId;
  if (options.charId && charId && Number(options.charId) !== charId)
    return finish(base, steps, { blocked: true, failReason: 'CHARACTER_OWNERSHIP_MISMATCH' });
  if (!before.consistent || !before.available)
    return finish(base, steps, { blocked: true, failReason: before.reason ?? 'MERCHANT_SNAPSHOT_UNAVAILABLE',
      extra: { precondition: 'merchant snapshot not consistent/available at map=' + (before.map ?? 'UNKNOWN') } });
  const selection = selectMerchantRow(before, spec.operation, options.itemId);
  if (!selection)
    return finish(base, steps, { blocked: true, failReason: 'MERCHANT_ROW_UNAVAILABLE',
      extra: { precondition: 'no ' + spec.operation + ' row' + (options.itemId ? ' for item ' + options.itemId : '') } });
  const commandId = randomUUID();
  let payload;
  try {
    payload = merchantCommandPayload(before, selection.shop, selection.row, spec.operation, 1, commandId);
  } catch (error) {
    return finish(base, steps, { blocked: true, failReason: error.message });
  }
  const precondition = 'map=' + before.map + ' zeny=' + before.zeny + ' npc=' + payload.npcName +
    ' item=' + payload.itemId + ' revision=' + before.revision;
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
  const receiptOk = status === 'CONFIRMED' && receipt?.commandId === commandId && receipt?.operation === spec.operation;
  steps.native = transition(STEP_NAMES.native, receiptOk,
    receiptOk ? null : status === 'CONFIRMED' ? 'RECEIPT_MISSING_OR_MISMATCH' : (polled.command?.reasonCode || status),
    { status, reasonCode: polled.command?.reasonCode ?? null, timedOut: polled.timedOut && status !== 'CONFIRMED' });
  let after = null;
  let readback = false;
  if (receiptOk) {
    const started = Date.now();
    while (Date.now() - started <= options.timeoutMs) {
      const response = await api.request('/api/merchant');
      after = response.body ?? null;
      if (after?.charId === charId && merchantReadbackReady(after, receipt, commandId)) { readback = true; break; }
      await sleep(Math.min(1000, Math.max(100, options.timeoutMs / 20)));
    }
  }
  const zenyBeforeOk = receipt ? receipt.zenyBefore === before.zeny : false;
  steps.state = transition(STEP_NAMES.state, readback && zenyBeforeOk,
    readback ? (zenyBeforeOk ? null : 'RECEIPT_ZENY_BEFORE_MISMATCH') : 'MERCHANT_READBACK_NOT_CONVERGED',
    { zenyBefore: before.zeny, zenyAfter: after?.zeny ?? null, receiptZenyAfter: receipt?.zenyAfter ?? null });
  const events = await api.events();
  steps.events = transition(STEP_NAMES.events, events.ok, events.ok ? null : 'events_http_' + events.status,
    { observationOnly: true, note: 'merchant has no required ledger event; checks ledger reachability' });
  return finish(base, steps, { extra: { precondition, commandId, receipt, traceCorrelation: polled.command?.traceId ?? null,
    observed: { before: { map: before.map, zeny: before.zeny, revision: before.revision }, after: after ? { map: after.map, zeny: after.zeny, revision: after.revision } : null } } });
}

export async function executeServiceScenario({ api, options, traceId, scenario, parityLoader = loadParity }) {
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
  if (spec.kind === 'MERCHANT') return executeMerchant({ api, options, traceId, scenario, spec, base, parity: parity.parity });
  // Payload parity passes but the Web exposes no storage/refine readback to build
  // exact identity fields. Stop without inventing an endpoint.
  const reason = spec.kind === 'STORAGE' ? 'WEB_STORAGE_READBACK_UNAVAILABLE' : 'WEB_REFINE_READBACK_UNAVAILABLE';
  return finish(base, {}, { blocked: true, failReason: reason, extra: { contractParity: parity.parity } });
}
