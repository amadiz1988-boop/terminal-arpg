// Service scenarios for the synthetic Player runner: Merchant, Kafra storage, Refine.
// Payload shapes come from existing canonical contracts only:
//   Merchant  -> ops/ro-stack/dashboard/merchant-contract.mjs
//   Storage / Refine -> Native conf/persistent_agent_commands.json via contract parity
// Dry-run never dispatches. Mutation requires --execute.
import { randomUUID } from 'node:crypto';
import {
  merchantCommandPayload,
  merchantReadbackReady,
  parseMerchantReceipt,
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

function selectMerchantRow(snapshot, operation, itemId, slotIndex) {
  for (const shop of snapshot.shops ?? []) {
    const rows = operation === 'BUY' ? shop.buy : shop.sell;
    const row = rows.find((entry) =>
      (itemId == null || entry.itemId === Number(itemId)) &&
      (operation !== 'SELL' || slotIndex == null || entry.inventoryIndex === Number(slotIndex)));
    if (row) return { shop, row };
  }
  return null;
}

function inventoryAmount(snapshot, itemId) {
  return (snapshot?.inventory ?? []).reduce((sum, row) =>
    sum + (Number(row.itemId) === Number(itemId) ? Number(row.amount) : 0), 0);
}

function slotAmount(snapshot, index, itemId) {
  const row = (snapshot?.inventory ?? []).find((entry) => entry.inventoryIndex === index);
  return row?.itemId === itemId ? Number(row.amount) : 0;
}

function merchantEvidence(snapshot) {
  return {
    charId: snapshot.charId, map: snapshot.map, revision: snapshot.revision,
    inventoryGeneration: snapshot.inventoryGeneration, zeny: snapshot.zeny,
    inventory: structuredClone(snapshot.inventory ?? []),
  };
}

function rejectionUnchanged(before, after) {
  return after?.charId === before.charId && after?.consistent === true &&
    after.map === before.map && after.zeny === before.zeny &&
    after.inventoryGeneration === before.inventoryGeneration &&
    JSON.stringify(after.inventory) === JSON.stringify(before.inventory);
}

export function merchantTransactionDelta(before, after, receipt, { operation, itemId, quantity, inventoryIndex = null, commandId }) {
  const parsed = parseMerchantReceipt(receipt);
  const amountBefore = inventoryAmount(before, itemId);
  const amountAfter = inventoryAmount(after, itemId);
  const itemDelta = amountAfter - amountBefore;
  const zenyDelta = Number(after?.zeny) - Number(before.zeny);
  const expectedItemDelta = operation === 'BUY' ? quantity : -quantity;
  const expectedZenyDelta = operation === 'BUY' ? -Number(receipt?.totalAmount) : Number(receipt?.totalAmount);
  const selectedSlotDelta = operation === 'SELL'
    ? slotAmount(after, inventoryIndex, itemId) - slotAmount(before, inventoryIndex, itemId) : null;
  const checks = {
    receipt: Boolean(parsed && parsed.commandId === commandId && parsed.operation === operation &&
      parsed.itemId === itemId && parsed.quantity === quantity &&
      (operation !== 'SELL' || parsed.inventoryIndex === inventoryIndex)),
    receiptMath: Boolean(parsed && Number.isSafeInteger(parsed.unitPrice * quantity) &&
      parsed.totalAmount === parsed.unitPrice * quantity &&
      parsed.zenyBefore === before.zeny &&
      parsed.zenyAfter - parsed.zenyBefore === expectedZenyDelta &&
      parsed.inventoryGenerationBefore === before.inventoryGeneration &&
      parsed.resultingRevision > before.revision),
    readback: Boolean(parsed && merchantReadbackReady(after, parsed, commandId) &&
      after?.charId === before.charId && after?.map === before.map &&
      after?.zeny === parsed.zenyAfter),
    inventory: itemDelta === expectedItemDelta &&
      (operation !== 'SELL' || selectedSlotDelta === -quantity),
    zeny: zenyDelta === expectedZenyDelta,
  };
  return { ok: Object.values(checks).every(Boolean), checks, itemDelta, zenyDelta,
    selectedSlotDelta, expectedItemDelta, expectedZenyDelta };
}

async function pollCommand(api, charId, commandId, options) {
  const started = Date.now();
  let command = null;
  let lastError = null;
  let leftQueue = false;
  while (Date.now() - started <= options.timeoutMs) {
    try {
      const response = await api.command(charId, commandId);
      command = response.body?.command ?? null;
      if (!response.ok) lastError = response.body?.error ?? 'command_http_' + response.status;
    } catch (error) { lastError = error.message; }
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
  if (options.requeryCommandId) {
    const commandId = options.requeryCommandId;
    const charId = options.charId;
    if (!charId) return finish(base, steps, { blocked: true, failReason: 'CHAR_REQUIRED_FOR_REQUERY' });
    base.charId = charId;
    const queried = await api.command(charId, commandId);
    const command = queried.body?.command ?? null;
    const sameId = queried.ok && command?.commandId === commandId;
    steps.api = transition(STEP_NAMES.api, queried.ok, queried.ok ? null : 'command_http_' + queried.status);
    steps.controller = transition(STEP_NAMES.controller, sameId, sameId ? null : 'COMMAND_ID_MISMATCH', { observationOnly: true });
    steps.command = transition(STEP_NAMES.command, sameId, sameId ? null : 'COMMAND_NOT_FOUND', { observationOnly: true });
    steps.native = transition(STEP_NAMES.native, sameId && ['CONFIRMED', 'REJECTED', 'UNCERTAIN'].includes(command.status),
      sameId ? command.status : 'COMMAND_NOT_FOUND', { status: command?.status ?? null, reasonCode: command?.reasonCode ?? null });
    steps.state = transition(STEP_NAMES.state, false, 'PRE_SNAPSHOT_UNAVAILABLE_FOR_DELTA', { observationOnly: true });
    return finish(base, steps, { blocked: true, failReason: 'TERMINAL_REQUERY_ONLY',
      extra: { commandId, receipt: command?.receipt ?? null, terminalStatus: command?.status ?? null,
        evidenceScope: 'COMMAND_ONLY_NO_TRANSACTION_PASS', postCount: 0 } });
  }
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
  const selection = selectMerchantRow(before, spec.operation, options.itemId, options.slotIndex);
  if (!selection)
    return finish(base, steps, { blocked: true, failReason: 'MERCHANT_ROW_UNAVAILABLE',
      extra: { precondition: 'no ' + spec.operation + ' row' + (options.itemId ? ' for item ' + options.itemId : '') } });
  if (spec.operation === 'SELL' && options.slotIndex == null)
    return finish(base, steps, { blocked: true, failReason: 'EXACT_SELL_SLOT_REQUIRED' });
  if (spec.operation === 'SELL' && options.inventoryGeneration == null)
    return finish(base, steps, { blocked: true, failReason: 'EXACT_SELL_GENERATION_REQUIRED' });
  // Current Native lifecycle: an execution rejection leaves SERVICE_FAILED and
  // refuses the next service command. Stop before a doomed second transaction.
  let agentMode = null;
  try {
    const controller = await api.request('/api/ro/agents/' + charId + '/controller');
    if (controller?.ok) agentMode = controller.body?.agentMode ?? null;
  } catch { agentMode = null; }
  if (agentMode === 'SERVICE_FAILED')
    return finish(base, steps, { blocked: true, failReason: 'SERVICE_FAILED_RECOVERY_REQUIRED',
      extra: { precondition: 'agentMode=SERVICE_FAILED map=' + before.map, postCount: 0 } });
  const commandId = randomUUID();
  let payload;
  try {
    payload = merchantCommandPayload(before, selection.shop, selection.row, spec.operation, options.quantity ?? 1, commandId);
  } catch (error) {
    return finish(base, steps, { blocked: true, failReason: error.message });
  }
  if (spec.operation === 'SELL' && Number(options.inventoryGeneration) !== payload.inventoryGeneration)
    return finish(base, steps, { blocked: true, failReason: 'MERCHANT_SELECTION_STALE' });
  const precondition = 'map=' + before.map + ' zeny=' + before.zeny + ' npc=' + payload.npcName +
    ' item=' + payload.itemId + ' revision=' + before.revision;
  const preSnapshot = merchantEvidence(before);
  if (options.dryRun) {
    return finish(base, steps, { blocked: true, failReason: 'DRY_RUN_READY_USE_EXECUTE',
      extra: { precondition, plannedPayload: payload, preSnapshot, contractParity: parity } });
  }
  let post = null;
  let postError = null;
  try {
    post = await api.request('/api/ro/agents/' + charId + '/ownership/commands', {
      method: 'POST', body: JSON.stringify(payload),
    });
  } catch (error) { postError = error; }
  const queued = post?.body?.command ?? null;
  const admitted = post?.status === 202 && queued?.commandId === commandId;
  let polled = null;
  if (admitted || postError) polled = await pollCommand(api, charId, commandId, options);
  const recovered = Boolean(postError && polled?.command?.commandId === commandId);
  const admissionReason = post?.body?.error ?? post?.body?.reasonCode ?? null;
  const expectedReject = options.expectedResult === 'REJECTED';
  if (!admitted && !recovered && !expectedReject)
    return finish(base, { ...steps, controller: transition(STEP_NAMES.controller, false,
      postError ? 'POST_OUTCOME_UNKNOWN' : admissionReason ?? 'http_' + post?.status) },
    { blocked: Boolean(postError), failReason: postError ? 'POST_OUTCOME_UNKNOWN_REQUERY_SAME_COMMAND_ID' : null,
      extra: { precondition, commandId, preSnapshot, postCount: 1 } });
  const status = String(polled?.command?.status ?? 'UNKNOWN').toUpperCase();
  const reasonCode = polled?.command?.reasonCode ?? admissionReason;
  const terminalIdentity = polled?.command?.commandId === commandId &&
    polled?.command?.action === spec.action;
  const rejectMatches = expectedReject && terminalIdentity && status === 'REJECTED' &&
    (!options.expectedRejectCode || String(reasonCode ?? '').toUpperCase() === options.expectedRejectCode);
  steps.controller = transition(STEP_NAMES.controller, admitted || recovered || rejectMatches,
    admitted || recovered || rejectMatches ? null : admissionReason ?? 'http_' + post?.status,
    { httpStatus: post?.status ?? null, recoveredAfterLostPost: recovered });
  if (!steps.controller.ok) return finish(base, steps, { extra: { precondition, commandId, preSnapshot, postCount: 1 } });
  steps.command = transition(STEP_NAMES.command, terminalIdentity && polled?.leftQueue === true,
    terminalIdentity ? (polled?.lastError ?? 'native_not_received') : 'COMMAND_ID_OR_ACTION_MISMATCH',
    { status, observationOnly: !polled, timedOut: Boolean(polled?.timedOut && !polled?.leftQueue) });
  const receipt = polled?.command?.receipt ?? null;
  const parsedReceipt = parseMerchantReceipt(receipt);
  const receiptOk = status === 'CONFIRMED' && parsedReceipt?.commandId === commandId &&
    parsedReceipt.operation === spec.operation;
  const successReceipt = receipt?.status === 'CONFIRMED' || receipt?.outcome === 'CONFIRMED';
  steps.native = transition(STEP_NAMES.native, expectedReject ? rejectMatches && !successReceipt : receiptOk,
    expectedReject ? (rejectMatches ? (successReceipt ? 'REJECTED_WITH_SUCCESS_RECEIPT' : null) : reasonCode ?? status) :
      receiptOk ? null : status === 'CONFIRMED' ? 'RECEIPT_MISSING_OR_MISMATCH' : (reasonCode || status),
    { status, reasonCode, timedOut: Boolean(polled?.timedOut && !receiptOk), observationOnly: !polled });
  let after = null;
  let delta = null;
  let unchanged = false;
  if (receiptOk || rejectMatches) {
    const started = Date.now();
    while (Date.now() - started <= options.timeoutMs) {
      let response;
      try { response = await api.request('/api/merchant'); }
      catch { await sleep(Math.min(1000, Math.max(100, options.timeoutMs / 20))); continue; }
      after = response.body ?? null;
      if (receiptOk) {
        delta = merchantTransactionDelta(before, after, parsedReceipt, { operation: spec.operation,
          itemId: payload.itemId, quantity: payload.quantity, inventoryIndex: payload.inventoryIndex ?? null, commandId });
        if (delta.ok) break;
      } else if (response.ok && rejectionUnchanged(before, after)) { unchanged = true; break; }
      await sleep(Math.min(1000, Math.max(100, options.timeoutMs / 20)));
    }
  }
  const stateOk = expectedReject ? unchanged && !successReceipt : delta?.ok === true;
  steps.state = transition(STEP_NAMES.state, stateOk,
    stateOk ? null : expectedReject ? 'REJECTION_MUTATION_OR_READBACK_UNVERIFIED' : 'MERCHANT_EXACT_DELTA_NOT_VERIFIED',
    { delta, zeroMutation: expectedReject ? unchanged : null,
      zenyBefore: before.zeny, zenyAfter: after?.zeny ?? null, receiptZenyAfter: receipt?.zenyAfter ?? null });
  let requery = null;
  if (polled) {
    try { requery = await api.command(charId, commandId); }
    catch { requery = null; }
  }
  const requeryCommand = requery?.body?.command ?? null;
  const receiptKey = (value) => value == null ? null :
    JSON.stringify(Object.fromEntries(Object.entries(value).sort(([a], [b]) => a.localeCompare(b))));
  const sameCommand = !polled || (requery?.ok && requeryCommand?.commandId === commandId &&
    requeryCommand.status === polled.command?.status &&
    receiptKey(requeryCommand.receipt) === receiptKey(receipt));
  if (!sameCommand) steps.native = transition(STEP_NAMES.native, false, 'SAME_COMMAND_ID_REQUERY_MISMATCH',
    { status, reasonCode });
  let events;
  try { events = await api.events(); }
  catch { events = { ok: false, status: 0 }; }
  steps.events = transition(STEP_NAMES.events, events.ok, events.ok ? null : 'events_http_' + events.status,
    { observationOnly: true, note: 'merchant has no required ledger event; checks ledger reachability' });
  return finish(base, steps, { extra: { precondition, commandId, receipt, terminalStatus: status, reasonCode,
    traceCorrelation: polled?.command?.traceId ?? null, postCount: 1, sameCommandIdQuery: sameCommand,
    catalogPrice: selection.row.unitPrice, catalogPriceMatch: parsedReceipt ? parsedReceipt.unitPrice === selection.row.unitPrice : null,
    observed: { before: preSnapshot, after: after ? merchantEvidence(after) : null } } });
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
