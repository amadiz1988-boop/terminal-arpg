// G8L-92 Kafra storage scenarios for the synthetic Player runner.
// Payload, receipt and readback judgement come from the Dashboard contracts
// (kafra-contract.mjs, service-entry-contract.mjs). Fees stay with rAthena
// F_KafStor: the runner only observes Zeny and ticket 7059 around the command.
// Every mutation is sent at most once. An ambiguous POST, timeout or UNCERTAIN
// result keeps the original commandId and is resolved by querying that ID.
import { randomUUID } from 'node:crypto';
import { RESULT, firstBrokenTransition, resultFromTransitions, sleep, transition } from './scenario-core.mjs';

export const STORAGE_TICKET_ITEM_ID = 7059;
export const STORAGE_SERVICE_MAP = 'g8l_hub';
const STEP_NAMES = Object.freeze({
  api: 'HTTP -> Controller',
  controller: 'Controller -> Command',
  command: 'Command -> Native Receive',
  native: 'Native Receive -> Native Result',
  state: 'Native Result -> Authoritative State',
  events: 'Authoritative State -> Event Ledger',
});
const ORDER = ['api', 'controller', 'command', 'native', 'state', 'events'];
const TERMINAL = ['CONFIRMED', 'REJECTED', 'FAILED'];
const integer = (value, min = 0) => Number.isSafeInteger(value) && value >= min;
const canonical = value => Array.isArray(value) ? value.map(canonical) : value && typeof value === 'object'
  ? Object.fromEntries(Object.keys(value).sort().map(key => [key, canonical(value[key])])) : value;
const same = (a, b) => JSON.stringify(canonical(a)) === JSON.stringify(canonical(b));
const amountOf = (rows, itemId) => (rows ?? []).filter(row => row.itemId === itemId)
  .reduce((sum, row) => sum + Number(row.amount ?? 0), 0);

function finish(base, steps, { blocked = false, failReason = null, extra = {} } = {}) {
  const filled = {};
  for (const key of ORDER) filled[key] = steps[key] ?? transition(STEP_NAMES[key], false, 'not_reached');
  const transitions = ORDER.map(key => filled[key]);
  const result = resultFromTransitions(transitions, blocked);
  return { ...base, ...filled, firstBrokenTransition: result === RESULT.PASS ? null : firstBrokenTransition(transitions),
    result, failReason: result === RESULT.PASS ? null
      : failReason ?? transitions.find(entry => !entry.ok && entry.reason !== 'not_reached')?.reason ?? 'not_reached',
    durationMs: 0, ...extra };
}

// Authoritative live Zeny and revision come from the SERVER_AGENT controller view.
export async function readLive(api, charId) {
  let response;
  try { response = await api.request('/api/ro/agents/' + charId + '/controller'); }
  catch { return null; }
  const body = response?.body ?? {};
  const live = body.liveStatus;
  if (!response?.ok || body.charId !== charId || body.available !== true || body.controller !== 'SERVER_AGENT' ||
      body.ownershipState !== 'SERVER_AGENT' || body.agentEnabled !== true || !integer(body.revision) ||
      live?.fresh !== true || live.revision !== body.revision || !integer(live.zeny) || typeof live.map !== 'string')
    return { ok: false, body };
  return { ok: true, body, revision: body.revision, zeny: live.zeny, map: live.map, agentMode: body.agentMode ?? null };
}

async function readKafra(api) {
  try {
    const response = await api.request('/api/kafra');
    return { ok: response.ok, status: response.status, body: response.body ?? {} };
  } catch (error) { return { ok: false, status: 0, body: {}, error: error.message }; }
}

export async function pollOriginal(api, charId, commandId, timeoutMs) {
  const until = Date.now() + timeoutMs;
  let command = null, error = null, leftQueue = false;
  for (;;) {
    try {
      const response = await api.command(charId, commandId);
      if (response.ok && response.body?.command?.commandId === commandId) command = response.body.command;
      else if (!response.ok) error = response.body?.error ?? 'command_http_' + response.status;
    } catch (cause) { error = cause.message; }
    const status = String(command?.status ?? '').toUpperCase();
    if (status && status !== 'QUEUED') leftQueue = true;
    if (TERMINAL.includes(status) || command?.receipt?.outcome === 'UNCERTAIN' || Date.now() >= until) break;
    await sleep(Math.min(500, Math.max(20, until - Date.now())));
  }
  const status = String(command?.status ?? 'UNKNOWN').toUpperCase();
  return { command, status, error, leftQueue,
    uncertain: command?.receipt?.outcome === 'UNCERTAIN' || String(command?.reasonCode ?? '').includes('UNKNOWN'),
    timedOut: !TERMINAL.includes(status) && command?.receipt?.outcome !== 'UNCERTAIN' };
}

function dualUnchanged(before, after) {
  return after?.consistent === true && after.charId === before.charId && after.accountId === before.accountId &&
    after.inventoryGeneration === before.inventoryGeneration && after.storageGeneration === before.storageGeneration &&
    same(after.inventory, before.inventory) && same(after.storage, before.storage);
}

// Query-only recovery for an earlier command. It never posts and never claims a transaction PASS.
async function requeryOnly({ api, options, spec, base }) {
  const steps = {};
  const charId = options.charId;
  if (!integer(charId, 1)) return finish(base, steps, { blocked: true, failReason: 'CHAR_REQUIRED_FOR_REQUERY' });
  base.charId = charId;
  const polled = await pollOriginal(api, charId, options.requeryCommandId, options.timeoutMs);
  const sameCommand = polled.command?.commandId === options.requeryCommandId && polled.command?.action === spec.action;
  steps.command = transition(STEP_NAMES.command, sameCommand, sameCommand ? null : 'ORIGINAL_COMMAND_NOT_FOUND',
    { status: polled.status, observationOnly: true });
  steps.native = transition(STEP_NAMES.native, sameCommand && TERMINAL.includes(polled.status),
    polled.command?.reasonCode ?? (polled.timedOut ? 'ORIGINAL_COMMAND_TIMEOUT' : polled.status), { observationOnly: true });
  steps.state = transition(STEP_NAMES.state, false, 'PRE_SNAPSHOT_UNAVAILABLE_FOR_DELTA', { observationOnly: true });
  return finish(base, steps, { blocked: true, failReason: 'TERMINAL_REQUERY_ONLY',
    extra: { commandId: options.requeryCommandId, receipt: sameCommand ? polled.command.receipt ?? null : null,
      terminalStatus: sameCommand ? polled.status : null, evidenceScope: 'COMMAND_ONLY_NO_TRANSACTION_PASS', postCount: 0 } });
}

export async function executeStorageTransfer({ api, options, spec, base, parity, contract }) {
  const steps = {};
  const login = await api.login();
  if (!login.ok) return finish(base, steps, { blocked: true, failReason: login.body?.error ?? 'AUTH_FAILED' });
  if (options.requeryCommandId) return requeryOnly({ api, options, spec, base });
  const first = await readKafra(api);
  const before = first.body;
  steps.api = transition(STEP_NAMES.api, first.ok, first.ok ? null : before.error ?? first.error ?? 'kafra_http_' + first.status,
    { httpStatus: first.status });
  if (!first.ok) return finish(base, steps);
  const charId = Number(before.charId);
  base.charId = charId;
  if (options.charId && charId !== options.charId)
    return finish(base, steps, { blocked: true, failReason: 'CHARACTER_OWNERSHIP_MISMATCH' });
  if (!before.consistent || !before.available)
    return finish(base, steps, { blocked: true, failReason: before.reason ?? 'KAFRA_SERVICE_UNAVAILABLE',
      extra: { precondition: 'kafra snapshot not ready at map=' + (before.map ?? 'UNKNOWN') } });
  const deposit = spec.operation === 'DEPOSIT';
  const index = deposit ? 'inventoryIndex' : 'storageIndex';
  const rows = deposit ? before.inventory : before.storage;
  if (!options.dryRun && (!integer(options.itemId, 1) || !integer(options.slotIndex)))
    return finish(base, steps, { blocked: true, failReason: 'EXACT_STORAGE_ITEM_AND_SLOT_REQUIRED' });
  const row = (rows ?? []).find(item => (options.itemId == null || item.itemId === options.itemId) &&
    (options.slotIndex == null || item[index] === options.slotIndex));
  if (!row) return finish(base, steps, { blocked: true, failReason: 'KAFRA_ROW_UNAVAILABLE' });
  const commandId = randomUUID();
  let payload;
  try { payload = contract.kafraCommandPayload(before, row, spec.operation, options.quantity ?? 1, commandId); }
  catch (error) { return finish(base, steps, { blocked: true, failReason: error.message }); }
  const precondition = 'map=' + before.map + ' revision=' + before.revision + ' ' + index + '=' + row[index] +
    ' item=' + row.itemId + ' quantity=' + payload.quantity;
  if (options.dryRun) return finish(base, steps, { blocked: true, failReason: 'DRY_RUN_READY_USE_EXECUTE',
    extra: { precondition, plannedPayload: payload, contractParity: parity, postCount: 0 } });
  const liveBefore = await readLive(api, charId);
  const ticketsBefore = amountOf(before.inventory, STORAGE_TICKET_ITEM_ID);
  if (!liveBefore?.ok || liveBefore.revision !== before.revision)
    return finish(base, steps, { blocked: true, failReason: 'ZENY_READBACK_UNAVAILABLE', extra: { precondition, postCount: 0 } });
  const observedBefore = { revision: before.revision, inventoryGeneration: before.inventoryGeneration,
    storageGeneration: before.storageGeneration, inventoryAmount: amountOf(before.inventory, payload.itemId),
    storageAmount: amountOf(before.storage, payload.itemId), zeny: liveBefore.zeny, tickets: ticketsBefore };
  let post = null, postError = null;
  try {
    post = await api.request('/api/ro/agents/' + charId + '/ownership/commands', { method: 'POST', body: JSON.stringify(payload) });
  } catch (error) { postError = error.message; }
  const expectReject = options.expectReject ?? null;
  const admissionReason = post?.body?.error ?? post?.body?.reasonCode ?? null;
  // Web admission refusal: nothing was queued, so both sides must be exactly unchanged.
  if (post && !post.ok && post.status >= 400 && post.status < 500) {
    const after = await readKafra(api), liveAfter = await readLive(api, charId);
    const unchanged = after.ok && dualUnchanged(before, after.body) && liveAfter?.ok && liveAfter.zeny === liveBefore.zeny &&
      amountOf(after.body.inventory, STORAGE_TICKET_ITEM_ID) === ticketsBefore;
    const expected = expectReject != null && admissionReason === expectReject;
    steps.controller = transition(STEP_NAMES.controller, expected, expected ? null : admissionReason ?? 'http_' + post.status,
      { httpStatus: post.status, admissionRejected: true });
    if (!expected) return finish(base, steps, { extra: { precondition, commandId, postCount: 1, reasonCode: admissionReason } });
    steps.command = transition(STEP_NAMES.command, true, null, { observationOnly: true, note: 'rejected before queue' });
    steps.native = transition(STEP_NAMES.native, true, null, { observationOnly: true, note: 'Native not reached' });
    steps.state = transition(STEP_NAMES.state, unchanged, unchanged ? null : 'REJECT_MUTATED_STATE');
    steps.events = transition(STEP_NAMES.events, true, null, { observationOnly: true, note: 'no required storage ledger event' });
    return finish(base, steps, { extra: { precondition, commandId, postCount: 1, rejectionLayer: 'WEB_ADMISSION',
      reasonCode: admissionReason, receipt: null, observed: { before: observedBefore } } });
  }
  const admitted = post?.status === 202 && post.body?.command?.commandId === commandId;
  steps.controller = transition(STEP_NAMES.controller, admitted || Boolean(postError),
    admitted || postError ? null : admissionReason ?? 'http_' + post?.status,
    { httpStatus: post?.status ?? null, postOutcome: postError ? 'UNKNOWN_QUERY_ORIGINAL_ID' : 'ADMITTED' });
  if (!steps.controller.ok) return finish(base, steps, { extra: { precondition, commandId, postCount: 1 } });
  const polled = await pollOriginal(api, charId, commandId, options.timeoutMs);
  const command = polled.command;
  const found = command?.commandId === commandId && command?.action === spec.action;
  steps.command = transition(STEP_NAMES.command, found && polled.leftQueue,
    found ? (polled.leftQueue ? null : 'NATIVE_NOT_RECEIVED') : polled.error ?? 'ORIGINAL_COMMAND_NOT_FOUND',
    { status: polled.status, recoveredAfterLostPost: Boolean(postError && found) });
  const receipt = command?.receipt ? contract.parseKafraReceipt(command.receipt) : null;
  const common = { precondition, commandId, postCount: 1, terminalStatus: polled.status,
    reasonCode: command?.reasonCode ?? null, traceCorrelation: command?.traceId ?? null };
  if (expectReject != null) {
    const receiptOk = receipt === null ? command?.receipt == null
      : receipt.outcome === 'REJECTED' && receipt.commandId === commandId && receipt.charId === charId &&
        receipt.accountId === before.accountId && receipt.operation === spec.operation;
    const expected = found && polled.status === 'REJECTED' && command.reasonCode === expectReject;
    steps.native = transition(STEP_NAMES.native, expected && receiptOk,
      !expected ? command?.reasonCode ?? polled.status : receiptOk ? null : 'REJECTION_RECEIPT_MISMATCH',
      { status: polled.status, reasonCode: command?.reasonCode ?? null });
    const after = await readKafra(api), liveAfter = await readLive(api, charId);
    const ticketsAfter = after.ok ? amountOf(after.body.inventory, STORAGE_TICKET_ITEM_ID) : null;
    const unchanged = after.ok && dualUnchanged(before, after.body) && liveAfter?.ok &&
      liveAfter.zeny === liveBefore.zeny && ticketsAfter === ticketsBefore;
    steps.state = transition(STEP_NAMES.state, unchanged, unchanged ? null : 'REJECT_MUTATED_STATE',
      { zenyBefore: liveBefore.zeny, zenyAfter: liveAfter?.zeny ?? null, ticketsBefore, ticketsAfter });
    steps.events = transition(STEP_NAMES.events, true, null, { observationOnly: true, note: 'no required storage ledger event' });
    return finish(base, steps, { extra: { ...common, rejectionLayer: 'NATIVE', receipt: command?.receipt ?? null,
      observed: { before: observedBefore, after: after.ok ? { revision: after.body.revision,
        inventoryGeneration: after.body.inventoryGeneration, storageGeneration: after.body.storageGeneration,
        zeny: liveAfter?.zeny ?? null, tickets: ticketsAfter } : null } } });
  }
  const receiptOk = found && polled.status === 'CONFIRMED' && receipt?.outcome === 'CONFIRMED' &&
    contract.receiptMatchesIntent(receipt, payload) && command.resultingRevision === receipt.resultingRevision &&
    receipt.zenyBefore === liveBefore.zeny && receipt.storageTicketsBefore === ticketsBefore &&
    receipt.sourceAmountBefore === row.amount;
  steps.native = transition(STEP_NAMES.native, receiptOk, receiptOk ? null
    : polled.uncertain ? 'STORAGE_RESULT_UNKNOWN_QUERY_ORIGINAL_ID'
      : polled.status === 'CONFIRMED' ? 'RECEIPT_MISSING_OR_MISMATCH'
        : command?.reasonCode ?? (polled.timedOut ? 'ORIGINAL_COMMAND_TIMEOUT' : polled.status),
  { status: polled.status, reasonCode: command?.reasonCode ?? null });
  let after = null, liveAfter = null, readback = false;
  if (receiptOk) {
    const until = Date.now() + options.timeoutMs;
    for (;;) {
      const fresh = await readKafra(api);
      liveAfter = await readLive(api, charId);
      after = fresh.ok ? fresh.body : null;
      readback = Boolean(after && contract.kafraReadbackReady(after, receipt, payload) && liveAfter?.ok &&
        liveAfter.revision >= receipt.resultingRevision && liveAfter.zeny === receipt.zenyAfter &&
        amountOf(after.inventory, STORAGE_TICKET_ITEM_ID) === receipt.storageTicketsAfter &&
        amountOf(after.inventory, payload.itemId) - observedBefore.inventoryAmount === (deposit ? -payload.quantity : payload.quantity) &&
        amountOf(after.storage, payload.itemId) - observedBefore.storageAmount === (deposit ? payload.quantity : -payload.quantity));
      if (readback || Date.now() >= until) break;
      await sleep(Math.min(500, Math.max(20, until - Date.now())));
    }
  }
  steps.state = transition(STEP_NAMES.state, readback, readback ? null : 'KAFRA_DUAL_READBACK_NOT_CONVERGED');
  // The same ID must still answer with the same terminal result and receipt.
  let sameCommandIdQuery = false;
  if (receiptOk) {
    const again = await pollOriginal(api, charId, commandId, Math.min(options.timeoutMs, 2000));
    sameCommandIdQuery = again.status === polled.status && same(again.command?.receipt, command.receipt);
    if (!sameCommandIdQuery) steps.native = transition(STEP_NAMES.native, false, 'SAME_COMMAND_ID_REQUERY_MISMATCH');
  }
  steps.events = transition(STEP_NAMES.events, true, null, { observationOnly: true, note: 'no required storage ledger event' });
  return finish(base, steps, { extra: { ...common, receipt: command?.receipt ?? null, contractParity: parity, sameCommandIdQuery,
    observed: { before: observedBefore, after: after && { revision: after.revision, inventoryGeneration: after.inventoryGeneration,
      storageGeneration: after.storageGeneration, inventoryAmount: amountOf(after.inventory, payload.itemId),
      storageAmount: amountOf(after.storage, payload.itemId), zeny: liveAfter?.zeny ?? null,
      tickets: amountOf(after.inventory, STORAGE_TICKET_ITEM_ID) },
    fee: receiptOk ? { zenyDelta: receipt.zenyAfter - receipt.zenyBefore,
      ticketDelta: receipt.storageTicketsAfter - receipt.storageTicketsBefore } : null } } });
}

// Storage click from a field map: one service_enter, Native receipt, arrival, ready Kafra snapshot.
export async function executeStorageEntry({ api, options, base, entryContract }) {
  const steps = {};
  const login = await api.login();
  if (!login.ok) return finish(base, steps, { blocked: true, failReason: login.body?.error ?? 'AUTH_FAILED' });
  const charId = options.charId;
  if (!integer(charId, 1)) return finish(base, steps, { blocked: true, failReason: 'CHAR_ID_REQUIRED' });
  const live = await readLive(api, charId);
  steps.api = transition(STEP_NAMES.api, Boolean(live), live ? null : 'CONTROLLER_UNAVAILABLE');
  if (!live) return finish(base, steps);
  if (live.body?.agentMode === 'SERVICE_FAILED') return finish(base, steps, { blocked: true, failReason: 'SERVICE_FAILED_STOP_FLOW' });
  if (!live.ok) return finish(base, steps, { blocked: true, failReason: 'SERVICE_ENTRY_CONTEXT_STALE' });
  const map = live.map;
  if (options.entryMode === 'already-hub') {
    const ready = await readKafra(api);
    const ok = map === STORAGE_SERVICE_MAP && ready.ok && ready.body.consistent === true && ready.body.available === true &&
      ready.body.charId === charId && ready.body.revision === live.revision && ready.body.service?.map === STORAGE_SERVICE_MAP;
    steps.controller = transition(STEP_NAMES.controller, map === STORAGE_SERVICE_MAP, map === STORAGE_SERVICE_MAP ? null : 'NOT_IN_HUB', { observationOnly: true });
    steps.command = transition(STEP_NAMES.command, true, null, { observationOnly: true });
    steps.native = transition(STEP_NAMES.native, true, null, { observationOnly: true });
    steps.state = transition(STEP_NAMES.state, ok, ok ? null : ready.body.reason ?? 'KAFRA_SERVICE_NOT_READY');
    steps.events = transition(STEP_NAMES.events, true, null, { observationOnly: true, note: 'no required entry ledger event' });
    return finish(base, steps, { extra: { precondition: 'map=' + map, evidenceScope: 'CURRENT_STATE_ONLY_NO_ENTRY_COMMAND',
      postCount: 0, observed: { map, revision: live.revision, kafraReason: ready.body.reason ?? null } } });
  }
  if (options.entryMode !== 'from-field' || map === STORAGE_SERVICE_MAP)
    return finish(base, steps, { blocked: true, failReason: 'NON_HUB_ENTRY_REQUIRED' });
  const commandId = randomUUID();
  let payload;
  try {
    payload = { action: 'service_enter', commandId, expectedRevision: live.revision, serviceKind: 'KAFRA' };
    entryContract.serviceEntryPayload(payload);
  } catch (error) { return finish(base, steps, { blocked: true, failReason: error.message }); }
  if (options.dryRun) return finish(base, steps, { blocked: true, failReason: 'DRY_RUN_READY_USE_EXECUTE',
    extra: { plannedPayload: payload, precondition: 'map=' + map, postCount: 0 } });
  let post = null, postError = null;
  try { post = await api.request('/api/ro/agents/' + charId + '/ownership/commands', { method: 'POST', body: JSON.stringify(payload) }); }
  catch (error) { postError = error.message; }
  const admitted = post?.status === 202 || (post?.ok && post.body?.command?.commandId === commandId);
  steps.controller = transition(STEP_NAMES.controller, admitted || Boolean(postError),
    admitted || postError ? null : post?.body?.error ?? 'ENTRY_POST_REJECTED', { httpStatus: post?.status ?? null });
  if (!steps.controller.ok) return finish(base, steps, { extra: { commandId, postCount: 1, precondition: 'map=' + map } });
  const polled = await pollOriginal(api, charId, commandId, options.timeoutMs);
  const command = polled.command;
  const found = command?.commandId === commandId && command?.action === 'service_enter';
  steps.command = transition(STEP_NAMES.command, found, found ? null : polled.error ?? 'ENTRY_COMMAND_NOT_FOUND', { status: polled.status });
  const receipt = entryContract.parseServiceEntryReceipt(command?.receipt ?? null);
  const receiptOk = found && polled.status === 'CONFIRMED' && receipt?.commandId === commandId &&
    receipt.serviceKind === 'KAFRA' && receipt.targetMap === STORAGE_SERVICE_MAP &&
    command.resultingRevision === receipt.resultingRevision && receipt.resultingRevision > live.revision;
  steps.native = transition(STEP_NAMES.native, receiptOk, receiptOk ? null : command?.reasonCode ?? 'ENTRY_RECEIPT_MISSING_OR_MISMATCH',
    { status: polled.status });
  let arrived = null, ready = null, converged = false;
  if (receiptOk) {
    const until = Date.now() + options.timeoutMs;
    for (;;) {
      arrived = await readLive(api, charId);
      ready = await readKafra(api);
      const snapshot = ready.ok ? ready.body : null;
      converged = Boolean(arrived?.ok && arrived.map === STORAGE_SERVICE_MAP && snapshot?.consistent && snapshot.available &&
        snapshot.charId === charId && snapshot.map === STORAGE_SERVICE_MAP && integer(snapshot.revision) &&
        snapshot.revision >= receipt.resultingRevision && snapshot.revision === arrived.revision &&
        snapshot.service?.npc === receipt.npcName && snapshot.service?.map === receipt.targetMap);
      if (converged || Date.now() >= until) break;
      await sleep(Math.min(500, Math.max(20, until - Date.now())));
    }
  }
  steps.state = transition(STEP_NAMES.state, converged, converged ? null : 'KAFRA_ARRIVAL_OR_READY_NOT_CONFIRMED');
  steps.events = transition(STEP_NAMES.events, true, null, { observationOnly: true, note: 'no required entry ledger event' });
  return finish(base, steps, { extra: { commandId, receipt: command?.receipt ?? null, postCount: 1, precondition: 'map=' + map,
    observed: { mapBefore: map, revisionBefore: live.revision, mapAfter: arrived?.map ?? null,
      revisionAfter: ready?.body?.revision ?? null, inventoryGeneration: ready?.body?.inventoryGeneration ?? null,
      storageGeneration: ready?.body?.storageGeneration ?? null, kafraReady: converged, kafraReason: ready?.body?.reason ?? null } } });
}
