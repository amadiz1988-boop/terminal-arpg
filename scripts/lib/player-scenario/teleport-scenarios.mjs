// G8L-89 release-line teleport case executor. Every PASS requires the Native
// terminal state, the projected receipt and authoritative readback; HTTP 202,
// QUEUED and ACCEPTED are never success.
import { createHash, randomUUID } from 'node:crypto';
import { setTimeout as sleep } from 'node:timers/promises';

const TERMINAL = new Set(['CONFIRMED', 'REJECTED', 'UNCERTAIN', 'FAILED', 'ERROR']);
const MAX_WAIT_MS = 180_000;
const SERVICE_HUB = 'g8l_hub';

function number(value) {
  if (value == null || value === '') return null;
  const n = Number(value);
  return Number.isFinite(n) ? n : null;
}

function inventoryDigest(items) {
  const tuples = (items ?? []).map((item) => [item.itemId, item.amount, item.inventoryIndex,
    item.refine, item.cardIds]).sort((a, b) => String(a).localeCompare(String(b)));
  return createHash('sha256').update(JSON.stringify(tuples)).digest('hex');
}

function itemCount(items, itemId) {
  return (items ?? []).filter((item) => Number(item.itemId) === itemId)
    .reduce((sum, item) => sum + Number(item.amount ?? 0), 0);
}

export function fail(row, layer, reason, extra = {}) {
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
  const inventory = state.state.inventory;
  return {
    charId: number(state.state.charId ?? controller.body?.charId), map: live.map ?? state.state.map,
    x: number(live.x ?? state.state.x), y: number(live.y ?? state.state.y),
    mode: controller.body?.agentMode ?? state.state.mode,
    farmRunning: controller.body?.farmRunning === true,
    revision: number(controller.body?.revision),
    baseLevel: number(player.baseLevel), zeny: number(player.zeny ?? live.zeny),
    cooldownAvailableAt: number(player.availableAt) ?? 0,
    savePoint: player.savePoint ?? null,
    inventoryDigest: inventoryDigest(inventory),
    wing601: itemCount(inventory, 601), wing602: itemCount(inventory, 602),
    fresh: live.fresh === true, capturedAt: Date.now(),
    availability: availability.body,
  };
}

export function publicSnapshot(snapshot) {
  if (!snapshot) return null;
  const { availability, ...rest } = snapshot;
  return rest;
}

export async function assertTeleportIdentity(api, { charId, accountId, characterName }) {
  const login = await api.login();
  if (!login.ok) throw new Error(`AUTH_FAILED:${login.status}`);
  const session = await api.request('/api/session');
  if (!session.ok) throw new Error(`SESSION_UNAVAILABLE:${session.status}`);
  const account = session.body?.account ?? {};
  if (Number(account.accountId) !== accountId || Number(account.characterId) !== charId ||
      (characterName && account.characterName !== characterName))
    throw new Error(`IDENTITY_MISMATCH:${account.accountId}/${account.characterId}`);
  const snapshot = await readTeleportSnapshot(api, charId);
  if (snapshot.charId !== charId) throw new Error(`CHARACTER_OWNERSHIP_MISMATCH:${snapshot.charId}`);
  if (!snapshot.fresh || !snapshot.map || !Number.isSafeInteger(snapshot.revision))
    throw new Error('CHARACTER_STATE_UNAVAILABLE');
  return { accountId, charId, snapshot };
}

export async function pollCommand(api, charId, commandId, timeoutMs = MAX_WAIT_MS) {
  const started = Date.now();
  let last = null;
  while (Date.now() - started < Math.min(MAX_WAIT_MS, timeoutMs)) {
    const response = await api.command(charId, commandId);
    if (!response.ok) return { status: 'READ_ERROR', reason: `HTTP_${response.status}` };
    last = response.body?.command ?? response.body ?? {};
    if (TERMINAL.has(String(last.status ?? '').toUpperCase())) return last;
    await sleep(400);
  }
  return { ...(last ?? {}), status: 'TIMEOUT', reason: 'COMMAND_TIMEOUT' };
}

async function waitFor(api, charId, predicate, timeoutMs = MAX_WAIT_MS) {
  const started = Date.now();
  let snapshot = null;
  while (Date.now() - started < Math.min(MAX_WAIT_MS, timeoutMs)) {
    snapshot = await readTeleportSnapshot(api, charId);
    if (predicate(snapshot)) return { arrived: true, snapshot, ms: Date.now() - started };
    await sleep(500);
  }
  return { arrived: false, snapshot, ms: Date.now() - started };
}

function unchanged(before, after, { cooldown = true, inventory = true } = {}) {
  return before.map === after.map && before.x === after.x && before.y === after.y &&
    before.zeny === after.zeny && before.mode === after.mode &&
    (!inventory || before.inventoryDigest === after.inventoryDigest) &&
    (!cooldown || before.cooldownAvailableAt === after.cooldownAvailableAt);
}

function reasonFrom(body) {
  return String(body?.reason ?? body?.error ?? body?.code ?? '').split(' ')[0];
}

function availabilityRow(snapshot, edge) {
  const rows = edge.destinationKind === 'town' ? snapshot.availability?.towns : snapshot.availability?.maps;
  return (rows ?? []).find((row) => row.map === edge.destinationMap) ?? null;
}

export async function executeTeleportEdge(api, edge, { charId, timeoutMs = MAX_WAIT_MS } = {}) {
  const started = Date.now();
  const row = { matrixCaseId: edge.caseId, testCharacter: charId, source: edge.sourceKey ?? edge.sourceMap,
    destination: edge.destinationKey ?? edge.destinationMap, sourceClass: edge.sourceClass,
    destinationClass: edge.destinationClass, expected: edge.expected, expectedReason: edge.reason,
    animationExpected: edge.animation ?? 'NONE', traceId: api.traceId ?? null,
    startedAt: new Date(started).toISOString() };
  let before;
  try { before = await readTeleportSnapshot(api, charId); }
  catch (error) { return fail(row, 'READ_MODEL', error.message, { safeRetry: true }); }
  row.pre = publicSnapshot(before);
  if (before.charId !== charId || !before.fresh)
    return fail(row, 'READ_MODEL', 'CHARACTER_IDENTITY_OR_FRESHNESS_MISMATCH', { safeRetry: true });
  if (before.map !== edge.sourceMap)
    return { ...row, result: 'NOT_RUN', firstBrokenTransition: 'FIXTURE', reason: `SOURCE_MAP_MISMATCH:${before.map}` };
  if (before.mode !== (edge.sourceMode ?? 'PERSISTENT_IDLE'))
    return { ...row, result: 'NOT_RUN', firstBrokenTransition: 'FIXTURE', reason: `SOURCE_MODE_MISMATCH:${before.mode}` };
  if (!edge.action)
    return { ...row, result: 'NOT_RUN', firstBrokenTransition: 'CATALOG', reason: edge.reason ?? 'ACTION_UNDEFINED' };
  if (edge.action === 'use-fly-wing' || edge.action === 'use-butterfly-wing')
    return executeWingEdge(api, edge, { charId, timeoutMs }, before, row, started);
  if (edge.action === 'service_enter')
    return executeServiceEdge(api, edge, { charId, timeoutMs }, before, row, started);
  return executeWorldMapEdge(api, edge, { charId, timeoutMs }, before, row, started);
}

async function executeWorldMapEdge(api, edge, options, before, row, started) {
  const listed = availabilityRow(before, edge);
  if (edge.expected === 'CONFIRMED' && listed?.buttonState !== 'AVAILABLE')
    return { ...row, result: 'NOT_RUN', firstBrokenTransition: 'FIXTURE',
      reason: `DESTINATION_STATE:${listed?.buttonState ?? 'MISSING'}` };
  const path = edge.action === 'world-map-teleport' ? '/api/world-map-teleport' : '/api/grind-target';
  row.request = { path, body: { mapId: edge.destinationMap }, expectedFee: edge.expectedFee,
    requiredLevel: listed?.minLevel ?? null, listedCost: listed?.cost ?? null };
  const requestAt = Date.now();
  let response;
  try { response = await api.request(path, { method: 'POST', body: JSON.stringify({ mapId: edge.destinationMap }) }); }
  catch (error) { return fail(row, 'WEB_REQUEST', error.message, { safeRetry: true }); }
  row.httpStatus = response.status;
  row.timings = { requestToAcceptedMs: Date.now() - requestAt };
  const commandId = response.body?.command?.commandId ?? null;
  row.commandId = commandId;
  row.webReason = reasonFrom(response.body) || null;
  if (edge.expected === 'EXPECTED_REJECT') {
    await sleep(1500);
    const after = await readTeleportSnapshot(api, options.charId);
    row.post = publicSnapshot(after);
    let terminal = null;
    if (commandId) {
      terminal = await pollCommand(api, options.charId, commandId, options.timeoutMs);
      row.terminal = { status: terminal.status, reasonCode: terminal.reasonCode ?? null };
      row.receipt = terminal.receipt ?? null;
    }
    const reason = terminal?.reasonCode ?? row.webReason;
    const reasonMatches = reason === edge.reason ||
      (edge.reason === 'LEVEL_TOO_LOW' && reason === 'FARM_MAP_LEVEL_TOO_LOW');
    if (terminal?.status === 'CONFIRMED')
      return fail(row, 'NATIVE_POLICY', `UNEXPECTED_CONFIRMED:${edge.reason}`);
    if (!reasonMatches) return fail(row, 'NATIVE_POLICY', `EXPECTED_${edge.reason}_GOT_${reason || 'NONE'}`);
    if (!unchanged(before, after)) return fail(row, 'READ_MODEL', 'REJECT_MUTATED_STATE');
    return { ...row, result: 'EXPECTED_REJECT', reason, durationMs: Date.now() - started };
  }
  if (!response.ok || !commandId)
    return fail(row, 'DASHBOARD_COMMAND', row.webReason || `HTTP_${response.status}`);
  const acceptedAt = Date.now();
  const command = await pollCommand(api, options.charId, commandId, options.timeoutMs);
  row.timings.acceptedToNativeMs = Date.now() - acceptedAt;
  row.terminal = { status: command.status, reasonCode: command.reasonCode ?? null,
    resultingRevision: command.resultingRevision ?? null };
  row.receipt = command.receipt ?? null;
  row.traceCorrelation = command.traceId ? 'COMMAND' : 'PARTIAL';
  if (command.status !== 'CONFIRMED')
    return fail(row, command.status === 'TIMEOUT' ? 'TIMEOUT' : 'NATIVE_POLICY', command.reasonCode ?? command.status);
  const receipt = command.receipt;
  if (!receipt || receipt.commandId !== commandId || receipt.status !== 'CONFIRMED' ||
      receipt.sourceMap !== before.map || receipt.destinationMap !== edge.destinationMap)
    return fail(row, 'RECEIPT', 'RECEIPT_MISSING_OR_MISMATCH');
  if (receipt.zenyBefore !== before.zeny || receipt.fee !== edge.expectedFee ||
      receipt.zenyBefore - receipt.zenyAfter !== edge.expectedFee)
    return fail(row, 'ZENY', `FEE_MISMATCH:expected=${edge.expectedFee}/receipt=${receipt.fee}`);
  const expectedCooldown = edge.expectedCooldownSeconds ?? 0;
  if (receipt.cooldownApplied !== (expectedCooldown > 0) ||
      (expectedCooldown > 0 && receipt.cooldownEnd - receipt.cooldownStart !== expectedCooldown))
    return fail(row, 'COOLDOWN', `COOLDOWN_RECEIPT_MISMATCH:${receipt.cooldownStart}/${receipt.cooldownEnd}`);
  const nativeAt = Date.now();
  const wantedMode = edge.action === 'grind-target' ? 'AUTO_FARM' : 'PERSISTENT_IDLE';
  const arrival = await waitFor(api, options.charId, (s) => s.map === edge.destinationMap &&
    s.mode === wantedMode, options.timeoutMs);
  row.timings.nativeToArrivalMs = Date.now() - nativeAt;
  row.post = publicSnapshot(arrival.snapshot);
  if (!arrival.arrived) return fail(row, 'ARRIVAL', 'AUTHORITATIVE_ARRIVAL_TIMEOUT');
  const after = arrival.snapshot;
  if (!(after.revision > before.revision) || !Number.isSafeInteger(after.x) || after.x <= 0)
    return fail(row, 'READ_MODEL', 'REVISION_OR_POSITION_INVALID');
  if (after.zeny !== receipt.zenyAfter && wantedMode === 'PERSISTENT_IDLE')
    return fail(row, 'ZENY', `ZENY_READBACK:${after.zeny}/${receipt.zenyAfter}`);
  if (expectedCooldown > 0 && after.cooldownAvailableAt !== receipt.cooldownEnd)
    return fail(row, 'COOLDOWN', `COOLDOWN_READBACK:${after.cooldownAvailableAt}/${receipt.cooldownEnd}`);
  if (expectedCooldown === 0 && after.cooldownAvailableAt !== before.cooldownAvailableAt)
    return fail(row, 'COOLDOWN', 'ZERO_COOLDOWN_CHANGED_AVAILABLE_AT');
  row.fee = receipt.fee;
  row.zenyDelta = before.zeny - receipt.zenyAfter;
  row.cooldown = { applied: receipt.cooldownApplied, start: receipt.cooldownStart, end: receipt.cooldownEnd };
  row.timings.totalMs = Date.now() - started;
  return { ...row, result: 'PASS', durationMs: Date.now() - started };
}

async function executeServiceEdge(api, edge, options, before, row, started) {
  const serviceKind = edge.serviceKind;
  const commandId = randomUUID();
  const body = { action: 'service_enter', commandId, expectedRevision: before.revision, serviceKind };
  row.request = { path: `/api/ro/agents/${options.charId}/ownership/commands`, body };
  const requestAt = Date.now();
  const response = await api.request(row.request.path, { method: 'POST', body: JSON.stringify(body) });
  row.httpStatus = response.status;
  row.timings = { requestToAcceptedMs: Date.now() - requestAt };
  row.commandId = commandId;
  if (!response.ok) return fail(row, 'DASHBOARD_COMMAND', reasonFrom(response.body) || `HTTP_${response.status}`);
  const acceptedAt = Date.now();
  const command = await pollCommand(api, options.charId, commandId, options.timeoutMs);
  row.timings.acceptedToNativeMs = Date.now() - acceptedAt;
  row.terminal = { status: command.status, reasonCode: command.reasonCode ?? null };
  row.receipt = command.receipt ?? null;
  if (command.status !== 'CONFIRMED')
    return fail(row, command.status === 'TIMEOUT' ? 'TIMEOUT' : 'NATIVE_POLICY', command.reasonCode ?? command.status);
  const receipt = command.receipt;
  const sameHub = before.map === SERVICE_HUB;
  if (!receipt || receipt.commandId !== commandId || receipt.serviceKind !== serviceKind ||
      receipt.destinationMap !== SERVICE_HUB || receipt.sourceMap !== before.map || receipt.ready !== true ||
      receipt.entryMode !== (sameHub ? 'SAME_MAP' : 'CROSS_MAP') ||
      (sameHub ? receipt.travelMode === 'TELEPORT' : receipt.travelMode !== 'TELEPORT'))
    return fail(row, 'RECEIPT', 'SERVICE_RECEIPT_MISMATCH');
  const nativeAt = Date.now();
  const arrival = await waitFor(api, options.charId, (s) => s.map === SERVICE_HUB, options.timeoutMs);
  row.timings.nativeToArrivalMs = Date.now() - nativeAt;
  row.post = publicSnapshot(arrival.snapshot);
  if (!arrival.arrived) return fail(row, 'ARRIVAL', 'SERVICE_HUB_ARRIVAL_TIMEOUT');
  if (arrival.snapshot.zeny !== before.zeny) return fail(row, 'ZENY', 'SERVICE_ENTRY_ZENY_CHANGED');
  const servicePath = serviceKind === 'KAFRA' ? '/api/kafra' : serviceKind === 'MERCHANT' ? '/api/merchant' : '/api/refine';
  const service = await api.request(servicePath);
  if (!service.ok) return fail(row, 'READ_MODEL', `SERVICE_NOT_READY:${service.status}`);
  row.animationObservedByServer = sameHub ? 'LOCAL_SWITCH' : 'CROSS_MAP_TELEPORT';
  row.timings.totalMs = Date.now() - started;
  return { ...row, result: 'PASS', durationMs: Date.now() - started };
}

async function executeWingEdge(api, edge, options, before, row, started) {
  const itemId = edge.action === 'use-fly-wing' ? 601 : 602;
  const state = await api.state();
  const item = (state.state.inventory ?? []).find((entry) => Number(entry.itemId) === itemId);
  if (!item) return { ...row, result: 'NOT_RUN', firstBrokenTransition: 'FIXTURE', reason: `ITEM_${itemId}_FIXTURE_REQUIRED` };
  const savePoint = before.savePoint;
  if (itemId === 602 && (!savePoint?.map || !Number.isSafeInteger(savePoint.x) || !Number.isSafeInteger(savePoint.y)))
    return fail(row, 'READ_MODEL', 'AUTHORITATIVE_SAVEPOINT_UNAVAILABLE');
  const body = { action: 'use', itemId, inventoryIndex: item.inventoryIndex, binId: item.binId,
    inventoryGeneration: item.inventoryGeneration };
  row.request = { path: '/api/item-action', body };
  const requestAt = Date.now();
  const response = await api.request('/api/item-action', { method: 'POST', body: JSON.stringify(body) });
  row.httpStatus = response.status;
  row.timings = { requestToAcceptedMs: Date.now() - requestAt };
  const commandId = response.body?.command?.commandId ?? response.body?.commandId ?? null;
  row.commandId = commandId;
  if (!response.ok || !commandId) return fail(row, 'DASHBOARD_COMMAND', reasonFrom(response.body) || 'COMMAND_ID_MISSING');
  const acceptedAt = Date.now();
  const command = await pollCommand(api, options.charId, commandId, options.timeoutMs);
  row.timings.acceptedToNativeMs = Date.now() - acceptedAt;
  row.terminal = { status: command.status, reasonCode: command.reasonCode ?? null };
  row.receipt = command.receipt ?? null;
  if (command.status !== 'CONFIRMED')
    return fail(row, command.status === 'TIMEOUT' ? 'TIMEOUT' : 'NATIVE_POLICY', command.reasonCode ?? command.status);
  const receipt = command.receipt;
  const target = itemId === 602 ? savePoint.map : before.map;
  if (!receipt || receipt.commandId !== commandId || receipt.itemId !== itemId ||
      receipt.sourceMap !== before.map || receipt.destinationMap !== target ||
      (itemId === 602 && (receipt.savePoint?.map !== savePoint.map || receipt.savePoint?.x !== savePoint.x ||
        receipt.savePoint?.y !== savePoint.y || receipt.destinationX !== savePoint.x ||
        receipt.destinationY !== savePoint.y)) ||
      (itemId === 601 && receipt.destinationX === receipt.sourceX && receipt.destinationY === receipt.sourceY))
    return fail(row, 'RECEIPT', 'WING_RECEIPT_MISSING_OR_MISMATCH');
  const nativeAt = Date.now();
  const arrival = await waitFor(api, options.charId, (s) => s.map === target &&
    s.x === receipt.destinationX && s.y === receipt.destinationY, 30_000);
  row.timings.nativeToArrivalMs = Date.now() - nativeAt;
  row.post = publicSnapshot(arrival.snapshot);
  if (!arrival.arrived) return fail(row, 'ARRIVAL', 'WING_ARRIVAL_READBACK_TIMEOUT');
  const after = arrival.snapshot;
  if (after.zeny !== before.zeny || receipt.zenyAfter !== receipt.zenyBefore)
    return fail(row, 'ZENY', 'WING_ZENY_CHANGED');
  const readbackCount = itemId === 601 ? after.wing601 : after.wing602;
  if (readbackCount !== receipt.itemAmountAfter)
    return fail(row, 'READ_MODEL', 'WING_ITEM_READBACK_MISMATCH');
  row.itemDelta = receipt.itemAmountAfter - receipt.itemAmountBefore;
  row.timings.totalMs = Date.now() - started;
  return { ...row, result: 'PASS', durationMs: Date.now() - started };
}
