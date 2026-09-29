import { createHash, randomUUID } from 'node:crypto';
import { setTimeout as sleep } from 'node:timers/promises';

const TERMINAL = new Set(['CONFIRMED', 'REJECTED', 'UNCERTAIN', 'FAILED', 'ERROR']);
const MAX_POLL_MS = 180_000;
const MAX_ARRIVAL_MS = 180_000;

function number(value) {
  if (value == null || value === '') return null;
  const n = Number(value);
  return Number.isFinite(n) ? n : null;
}

function inventoryDigest(items) {
  const tuples = (items ?? []).map((item) => [item.itemId, item.amount,
    item.inventoryIndex, item.inventoryGeneration, item.refine, item.cardIds]);
  return createHash('sha256').update(JSON.stringify(tuples)).digest('hex');
}

function fail(row, layer, reason, extra = {}) {
  return { ...row, result: 'FAIL', firstBrokenTransition: layer, reason, ...extra };
}

export async function readTeleportSnapshot(api, charId) {
  const [state, controller, availability] = await Promise.all([
    api.state(), api.request(`/api/ro/agents/${charId}/controller`),
    api.request('/api/farm-map-availability'),
  ]);
  if (!state.ok || !controller.ok || !availability.ok)
    throw new Error(`READ_MODEL_UNAVAILABLE:${state.status}/${controller.status}/${availability.status}`);
  const live = controller.body?.liveStatus ?? {};
  const player = availability.body?.player ?? {};
  const character = state.body?.character ?? {};
  const inventory = state.state.inventory;
  return {
    charId: number(state.state.charId), map: live.map ?? state.state.map,
    x: number(live.x ?? state.state.x), y: number(live.y ?? state.state.y),
    mode: controller.body?.agentMode ?? state.state.mode,
    farmRunning: controller.body?.farmRunning ?? false,
    revision: number(controller.body?.revision),
    baseLevel: number(character.baseLevel ?? player.baseLevel),
    zeny: number(live.zeny ?? character.zeny ?? player.zeny),
    cooldownAvailableAt: number(player.availableAt),
    cooldownRemaining: Math.max(0, Math.ceil((number(player.availableAt) ?? 0) - Date.now() / 1000)),
    inventoryDigest: inventoryDigest(inventory),
    wing601: (inventory ?? []).filter((item) => Number(item.itemId) === 601)
      .reduce((sum, item) => sum + Number(item.amount ?? 0), 0),
    wing602: (inventory ?? []).filter((item) => Number(item.itemId) === 602)
      .reduce((sum, item) => sum + Number(item.amount ?? 0), 0),
    fresh: live.fresh === true,
    availability: availability.body,
  };
}

export async function assertTeleportIdentity(api, charId = 150105, accountId = 2000163) {
  const login = await api.login();
  if (!login.ok) throw new Error(`AUTH_FAILED:${login.status}`);
  const session = await api.request('/api/session');
  if (!session.ok) throw new Error(`SESSION_UNAVAILABLE:${session.status}`);
  const observedAccount = number(session.body?.account?.accountId ?? session.body?.account?.id ??
    login.body?.account?.accountId ?? login.body?.accountId);
  if (observedAccount !== accountId)
    throw new Error(`ACCOUNT_IDENTITY_MISMATCH:${observedAccount ?? 'UNKNOWN'}`);
  const snapshot = await readTeleportSnapshot(api, charId);
  if (snapshot.charId !== charId)
    throw new Error(`CHARACTER_OWNERSHIP_MISMATCH:${snapshot.charId ?? 'UNKNOWN'}`);
  if (!snapshot.fresh || !snapshot.map || !Number.isSafeInteger(snapshot.revision))
    throw new Error('CHARACTER_STATE_UNAVAILABLE');
  return { accountId: observedAccount, charId, snapshot };
}

export async function pollTeleportCommand(api, charId, commandId, timeoutMs = MAX_POLL_MS) {
  const started = Date.now();
  while (Date.now() - started < Math.min(MAX_POLL_MS, timeoutMs)) {
    const response = await api.command(charId, commandId);
    if (!response.ok) return { status: 'READ_ERROR', reason: `HTTP_${response.status}` };
    const command = response.body?.command ?? response.body ?? {};
    if (TERMINAL.has(String(command.status ?? '').toUpperCase())) return command;
    await sleep(500);
  }
  return { status: 'TIMEOUT', reason: 'COMMAND_TIMEOUT' };
}

async function waitForArrival(api, charId, predicate, timeoutMs = MAX_ARRIVAL_MS) {
  const started = Date.now();
  let snapshot;
  while (Date.now() - started < Math.min(MAX_ARRIVAL_MS, timeoutMs)) {
    snapshot = await readTeleportSnapshot(api, charId);
    if (predicate(snapshot)) return { arrived: true, snapshot, ms: Date.now() - started };
    await sleep(700);
  }
  return { arrived: false, snapshot, ms: Date.now() - started };
}

function unchanged(before, after) {
  return before.map === after.map && before.x === after.x && before.y === after.y &&
    before.zeny === after.zeny && before.mode === after.mode &&
    before.inventoryDigest === after.inventoryDigest &&
    before.cooldownAvailableAt === after.cooldownAvailableAt;
}

function reasonFrom(response, command) {
  const body = response.body ?? {};
  return String(command?.reasonCode ?? body.reason ?? body.code ?? body.error ?? '').split(' ')[0];
}

function receiptDestination(receipt) {
  return receipt?.targetMap ?? receipt?.destinationMap ?? receipt?.destination ?? null;
}

function receiptFee(receipt) {
  return number(receipt?.fee ?? receipt?.cost ?? receipt?.zenyCost);
}

export async function executeTeleportEdge(api, edge, { charId = 150105, timeoutMs = MAX_POLL_MS } = {}) {
  const startedAt = new Date().toISOString();
  const started = Date.now();
  const row = { matrixCaseId: edge.caseId, characterId: charId,
    source: edge.sourceMap, destination: edge.destinationMap,
    expected: edge.expected, traceId: api.traceId ?? null, startedAt };
  let before;
  try { before = await readTeleportSnapshot(api, charId); }
  catch (error) { return fail(row, 'READ_MODEL', error.message, { safeRetry: true }); }
  row.pre = { ...before, availability: undefined };
  if (before.charId !== charId || !before.fresh)
    return fail(row, 'IDENTITY', 'CHARACTER_IDENTITY_OR_FRESHNESS_MISMATCH', { safeRetry: true });
  const physicalSource = edge.sourceClass === 'SERVICE' ? 'g8l_hub' : edge.sourceMap;
  if (before.map !== physicalSource)
    return { ...row, result: 'NOT_RUN', firstBrokenTransition: 'SOURCE_PRECONDITION',
      reason: `SOURCE_MAP_MISMATCH:${before.map}` };
  if (before.mode !== (edge.sourceMode ?? 'PERSISTENT_IDLE'))
    return { ...row, result: 'NOT_RUN', firstBrokenTransition: 'SOURCE_PRECONDITION',
      reason: `SOURCE_MODE_MISMATCH:${before.mode}` };
  if (edge.action === null)
    return { ...row, result: 'NOT_RUN', firstBrokenTransition: 'SOURCE_PRECONDITION',
      reason: 'SERVICE_KIND_REQUIRED' };
  if (edge.action === 'use-fly-wing' || edge.action === 'use-butterfly-wing')
    return executeWingEdge(api, edge, { charId, timeoutMs }, before, row, started);
  const destination = (before.availability?.maps ?? []).concat(before.availability?.towns ?? [])
    .find((item) => item.map === edge.destinationMap);
  if (edge.expected === 'CONFIRMED' && edge.action !== 'service_enter' &&
    (!destination || destination.buttonState !== 'AVAILABLE'))
    return { ...row, result: 'NOT_RUN', firstBrokenTransition: 'POLICY_PREFLIGHT',
      reason: `DESTINATION_UNAVAILABLE:${destination?.buttonState ?? 'MISSING'}` };
  const serviceKind = edge.destinationMap.startsWith('service:')
    ? edge.destinationMap.slice('service:'.length) : null;
  const path = edge.action === 'service_enter'
    ? `/api/ro/agents/${charId}/ownership/commands`
    : edge.action === 'world-map-teleport' ? '/api/world-map-teleport' : '/api/grind-target';
  const proposedId = edge.action === 'service_enter' ? randomUUID() : null;
  const body = edge.action === 'service_enter'
    ? { action: 'service_enter', commandId: proposedId,
      expectedRevision: before.revision, serviceKind }
    : { mapId: edge.destinationMap };
  row.request = { path, body, expectedFee: destination?.cost ?? edge.expectedFee,
    requiredLevel: destination?.minLevel ?? null };
  let response;
  const requestStarted = Date.now();
  try { response = await api.request(path, { method: 'POST', body: JSON.stringify(body) }); }
  catch (error) { return fail(row, 'UI_REQUEST', error.message); }
  row.timings = { requestToAcceptedMs: Date.now() - requestStarted,
    acceptedToNativeMs: null, nativeToArrivalMs: null,
    arrivalToProjectionMs: null, totalMs: null };
  row.httpStatus = response.status;
  const commandId = response.body?.command?.commandId ?? response.body?.commandId ??
    (response.ok ? proposedId : null);
  row.commandId = commandId ?? null;
  if (edge.expected === 'EXPECTED_REJECT' && !commandId) {
    const after = await readTeleportSnapshot(api, charId);
    row.post = { ...after, availability: undefined };
    const reason = reasonFrom(response, null);
    return reason === edge.reason && unchanged(before, after)
      ? { ...row, result: 'EXPECTED_REJECT', reason, durationMs: Date.now() - started }
      : fail(row, reason !== edge.reason ? 'POLICY_REJECT' : 'READ_MODEL',
        `EXPECTED_${edge.reason}_GOT_${reason || 'NONE'}`);
  }
  if (!commandId) return fail(row, 'DASHBOARD_COMMAND', 'COMMAND_ID_MISSING',
    { responseReason: reasonFrom(response, null) });
  const acceptedAt = Date.now();
  const command = await pollTeleportCommand(api, charId, commandId, timeoutMs);
  row.timings.acceptedToTerminalMs = Date.now() - acceptedAt;
  row.terminal = { status: command.status, reasonCode: command.reasonCode ?? null };
  row.receipt = command.receipt ?? null;
  row.traceCorrelation = command.traceId ? 'COMMAND' : 'PARTIAL';
  if (edge.expected === 'EXPECTED_REJECT') {
    const after = await readTeleportSnapshot(api, charId);
    row.post = { ...after, availability: undefined };
    const reason = reasonFrom(response, command);
    return command.status === 'REJECTED' && reason === edge.reason &&
      !command.receipt?.status?.includes('CONFIRMED') && unchanged(before, after)
      ? { ...row, result: 'EXPECTED_REJECT', reason, durationMs: Date.now() - started }
      : fail(row, 'POLICY_REJECT', `EXPECTED_${edge.reason}_GOT_${reason || command.status}`);
  }
  if (command.status !== 'CONFIRMED')
    return fail(row, command.status === 'TIMEOUT' ? 'TIMEOUT' : 'NATIVE_INTAKE',
      command.reasonCode ?? command.status);
  const targetMap = serviceKind ? 'g8l_hub' : edge.destinationMap;
  const wantedMode = edge.action === 'grind-target' ? 'AUTO_FARM' : 'PERSISTENT_IDLE';
  const arrival = await waitForArrival(api, charId,
    (snapshot) => snapshot.map === targetMap && snapshot.mode === wantedMode,
    timeoutMs);
  row.post = arrival.snapshot ? { ...arrival.snapshot, availability: undefined } : null;
  row.timings.terminalToArrivalMs = arrival.ms;
  row.timings.totalMs = Date.now() - started;
  if (!arrival.arrived) return fail(row, 'ARRIVAL', 'AUTHORITATIVE_ARRIVAL_TIMEOUT');
  const after = arrival.snapshot;
  if (!Number.isSafeInteger(after.x) || after.x <= 0 ||
    !Number.isSafeInteger(after.y) || after.y <= 0 || after.revision <= before.revision)
    return fail(row, 'READ_MODEL', 'COORDINATE_OR_REVISION_INVALID');
  const receipt = command.receipt;
  if (!receipt || receipt.commandId !== commandId ||
    receiptDestination(receipt) !== targetMap ||
    receipt.status !== 'CONFIRMED' ||
    (serviceKind && (receipt.operation !== 'SERVICE_ENTER' ||
      receipt.serviceKind !== serviceKind || receipt.originMap !== before.map ||
      receipt.ready !== true || receipt.resultingRevision > after.revision ||
      (before.map === 'g8l_hub' &&
        (receipt.entryMode !== 'SAME_MAP' || receipt.travelMode === 'TELEPORT')) ||
      (before.map !== 'g8l_hub' &&
        (receipt.entryMode !== 'CROSS_MAP' || receipt.travelMode !== 'TELEPORT')))) ||
    (!serviceKind && (receipt.sourceMap !== before.map ||
      receipt.operation !== 'WORLD_MAP_TELEPORT')))
    return fail(row, 'RECEIPT', 'RECEIPT_MISSING_OR_MISMATCH');
  const expectedFee = number(destination?.cost ?? edge.expectedFee);
  const actualFee = before.zeny - after.zeny;
  const receiptedFee = receiptFee(receipt);
  if (serviceKind) {
    if (actualFee !== 0)
      return fail(row, 'ZENY_READBACK', 'SERVICE_ENTRY_ZENY_CHANGED');
  } else if (expectedFee === null || actualFee !== expectedFee || receiptedFee !== expectedFee)
    return fail(row, 'ZENY_READBACK', `FEE_MISMATCH:${expectedFee}/${receiptedFee}/${actualFee}`);
  if (before.inventoryDigest !== after.inventoryDigest)
    return fail(row, 'INVENTORY_READBACK', 'INVENTORY_CHANGED_WITHOUT_ITEM_RECEIPT');
  if (!serviceKind) {
    const expectedCooldown = edge.expectedCooldownSeconds ?? destination?.cooldownSeconds;
    if (expectedCooldown > 0 && after.cooldownAvailableAt <= before.cooldownAvailableAt)
      return fail(row, 'COOLDOWN_PROJECTION', 'COOLDOWN_NOT_ADVANCED');
    if (expectedCooldown === 0 && after.cooldownAvailableAt !== before.cooldownAvailableAt)
      return fail(row, 'COOLDOWN_PROJECTION', 'ZERO_COOLDOWN_DESTINATION_CHANGED_COOLDOWN');
  }
  if (serviceKind) {
    const servicePath = serviceKind === 'KAFRA' ? '/api/kafra' :
      serviceKind === 'MERCHANT' ? '/api/merchant' : '/api/refine';
    const service = await api.request(servicePath);
    if (!service.ok) return fail(row, 'READ_MODEL', `SERVICE_NOT_READY:${service.status}`);
  }
  return { ...row, result: 'PASS', durationMs: Date.now() - started };
}

async function executeWingEdge(api, edge, options, before, row, started) {
  const itemId = edge.action === 'use-fly-wing' ? 601 : 602;
  const state = await api.state();
  if (!state.ok || state.state.charId !== options.charId)
    return fail(row, 'READ_MODEL', 'INVENTORY_OR_CHARACTER_UNAVAILABLE');
  const item = state.state.inventory.find((entry) => Number(entry.itemId) === itemId);
  if (!item) return { ...row, result: 'NOT_RUN', firstBrokenTransition: 'SOURCE_PRECONDITION',
    reason: `ITEM_${itemId}_FIXTURE_REQUIRED` };
  const savePoint = before.availability?.player?.savedTown;
  if (itemId === 602 && (!savePoint?.map || !Number.isSafeInteger(Number(savePoint.x)) ||
    !Number.isSafeInteger(Number(savePoint.y))))
    return { ...row, result: 'NOT_RUN', firstBrokenTransition: 'READ_MODEL',
      reason: 'AUTHORITATIVE_SAVEPOINT_UNAVAILABLE' };
  const body = { action: 'use', itemId, inventoryIndex: item.inventoryIndex,
    binId: item.binId, inventoryGeneration: item.inventoryGeneration };
  row.request = { path: '/api/item-action', body };
  const requestStarted = Date.now();
  const response = await api.request('/api/item-action', { method: 'POST', body: JSON.stringify(body) });
  row.httpStatus = response.status;
  row.timings = { requestToAcceptedMs: Date.now() - requestStarted,
    acceptedToNativeMs: null, nativeToArrivalMs: null, arrivalToProjectionMs: null };
  const commandId = response.body?.command?.commandId ?? response.body?.commandId;
  row.commandId = commandId ?? null;
  if (!response.ok || !commandId) return fail(row, 'DASHBOARD_COMMAND',
    response.body?.error ?? 'COMMAND_ID_MISSING');
  const acceptedAt = Date.now();
  const command = await pollTeleportCommand(api, options.charId, commandId, options.timeoutMs);
  row.timings.acceptedToTerminalMs = Date.now() - acceptedAt;
  row.terminal = { status: command.status, reasonCode: command.reasonCode ?? null };
  row.receipt = command.receipt ?? null;
  if (command.status !== 'CONFIRMED')
    return fail(row, command.status === 'TIMEOUT' ? 'TIMEOUT' : 'NATIVE_INTAKE',
      command.reasonCode ?? command.status);
  const target = itemId === 602 ? savePoint.map : before.map;
  const terminalAt = Date.now();
  const arrival = await waitForArrival(api, options.charId, (snapshot) =>
    snapshot.map === target && (itemId === 602
      ? snapshot.x === Number(savePoint.x) && snapshot.y === Number(savePoint.y)
      : snapshot.x !== before.x || snapshot.y !== before.y), options.timeoutMs);
  row.timings.terminalToArrivalMs = Date.now() - terminalAt;
  row.timings.totalMs = Date.now() - started;
  row.post = arrival.snapshot ? { ...arrival.snapshot, availability: undefined } : null;
  if (!arrival.arrived) return fail(row, 'ARRIVAL', 'WING_ARRIVAL_TIMEOUT');
  const after = arrival.snapshot;
  if (after.revision <= before.revision || !Number.isSafeInteger(after.x) ||
    !Number.isSafeInteger(after.y))
    return fail(row, 'READ_MODEL', 'WING_REVISION_OR_POSITION_INVALID');
  const receipt = command.receipt;
  if (receipt?.commandId !== commandId || Number(receipt.itemId) !== itemId ||
    receiptDestination(receipt) !== target)
    return fail(row, 'RECEIPT', 'WING_RECEIPT_MISSING_OR_MISMATCH');
  if (after.zeny !== before.zeny)
    return fail(row, 'ZENY_READBACK', 'WING_ZENY_CHANGED');
  const beforeCount = itemId === 601 ? before.wing601 : before.wing602;
  const afterCount = itemId === 601 ? after.wing601 : after.wing602;
  // The current Native travel-wing contract keeps both configured items permanent.
  if (afterCount !== beforeCount)
    return fail(row, 'INVENTORY_READBACK', 'WING_ITEM_DELTA_MISMATCH');
  return { ...row, result: 'PASS', durationMs: Date.now() - started };
}
