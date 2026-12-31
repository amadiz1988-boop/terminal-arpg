// G8L-125 transport only. Native owns admission, prices, inventory and outcome.
import { GACHA_POLICY, GACHA_BATCH, validGachaBatchReceipt, validGachaDrawReceipt } from './dashboard/poc/gacha-v1/gacha-client.mjs';
import cardPools from './dashboard/card-synthesis-pools.json' with { type: 'json' };
import { readGachaEntry, serveGachaMedia } from './gacha-media.mjs';
export { GACHA_POLICY };
export { readGachaNativeModel } from './gacha-read-model.mjs';
export const GACHA_ACTIONS = ['service_gacha_draw', 'service_gacha_redeem'];
export const isGachaAction = (action) => GACHA_ACTIONS.includes(action);
export const gachaEnabled = () => process.env.GACHA_TRANSACTIONS_ENABLED === 'true';
export const GACHA_REDEEM_SOURCES = GACHA_POLICY.sources;
export const GACHA_PENDING_DECISIONS = Object.freeze({});
// admission: 'refused' only where the caller knows nothing was stored (W2 fix11, command-admission-mark.mjs).
const fail = (status, message, admission) => { throw Object.assign(new Error(message), { status, statusCode: status, ...(admission ? { admission } : {}) }); };
const int = (n, min = 0) => Number.isSafeInteger(n) && n >= min;
const uuid = /^[0-9a-f]{8}-[0-9a-f]{4}-[1-5][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i;

// A mixed batch can average under three coins even at the correct BOSS/MVP rate.
const manualOnlyCards = new Set([...cardPools.pools.BOSS.cards, ...cardPools.pools.MVP.cards]);

export function normalizeGachaIntent(action, body) {
  if (!isGachaAction(action)) fail(422, 'invalid_transition', 'refused');
  if (body?.action !== undefined && body.action !== action) fail(422, 'invalid_transition', 'refused');
  if (!uuid.test(body?.commandId ?? '')) fail(422, 'invalid_command_id', 'refused');
  if (!int(body.expectedRevision)) fail(422, 'stale_revision', 'refused');
  if (!int(body.inventoryGeneration, 1)) fail(422, 'GACHA_INVENTORY_STALE', 'refused');
  let payload;
  if (action === 'service_gacha_draw') {
    if (!['refine', 'head_top_a', 'head_top_b', 'head_mid', 'head_low', 'multi', 'garment'].includes(body.machineId))
      fail(422, 'GACHA_MACHINE_INVALID', 'refused');
    if (![1, 10].includes(body.drawCount)) fail(422, 'GACHA_COUNT_INVALID', 'refused');
    if (body.poolVersion !== 'g8l125-pools-v6') fail(422, 'GACHA_POOL_VERSION_INVALID', 'refused');
    payload = { machineId: body.machineId, drawCount: body.drawCount, poolVersion: body.poolVersion, inventoryGeneration: body.inventoryGeneration };
  } else {
    // One source slot per command (contract g8l125-gacha-native-storage-payout §1).
    // Legacy placeholder remains readable; the UI sends the exact Native slot identity.
    payload = { inventoryGeneration: body.inventoryGeneration };
    if (body.items !== undefined) { // G8L-289 P0: many slots; Native re-checks each one and the total
      const u32 = v => int(v) && v <= 4294967295, slots = new Set();
      if (!Array.isArray(body.items) || !body.items.length || body.items.length > GACHA_BATCH.maxSlots || !int(body.expectedCurrency, 1) || body.expectedCurrency > GACHA_BATCH.maxCoins ||
          !body.items.every(i => Array.isArray(i) && i.length === 4 && i.every(u32) && i[0] <= 1 && i[2] > 0 && i[3] > 0 && i[3] <= 30000 && slots.size < slots.add(i[0] + ':' + i[1]).size) ||
          body.items.some(i => manualOnlyCards.has(i[2])) ||
          body.expectedCurrency > body.items.reduce((n, i) => n + i[3], 0) * 3 ||
          (body.items.some(i => i[0] === 1) ? !int(body.storageGeneration, 1) : body.storageGeneration !== undefined)) fail(422, 'GACHA_PAYLOAD_INVALID', 'refused');
      payload = { ...payload, expectedCurrency: body.expectedCurrency, items: body.items, ...(body.storageGeneration ? { storageGeneration: body.storageGeneration } : {}) };
    } else if (body.source !== undefined) {
      if (!GACHA_REDEEM_SOURCES.includes(body.source)) fail(422, 'GACHA_PAYLOAD_INVALID', 'refused');
      if (!int(body.itemId, 1) || body.itemId > 4294967295 || !int(body.amount, 1) || body.amount > GACHA_POLICY.maxCards ||
          !body.itemIdentity || typeof body.itemIdentity !== 'object' || Array.isArray(body.itemIdentity) ||
          !Object.keys(body.itemIdentity).length) fail(422, 'GACHA_PAYLOAD_INVALID', 'refused');
      if (body.source === 'storage') {
        if (!int(body.storageIndex) || !int(body.storageGeneration, 1)) fail(422, 'GACHA_PAYLOAD_INVALID', 'refused');
        payload = { ...payload, source: 'storage', itemId: body.itemId, amount: body.amount,
          storageIndex: body.storageIndex, storageGeneration: body.storageGeneration, itemIdentity: body.itemIdentity };
      } else {
        if (!int(body.inventoryIndex)) fail(422, 'GACHA_PAYLOAD_INVALID', 'refused');
        payload = { ...payload, source: 'inventory', itemId: body.itemId, amount: body.amount,
          inventoryIndex: body.inventoryIndex, itemIdentity: body.itemIdentity };
      }
    }
  }
  const envelope = ['action', 'commandId', 'expectedRevision', ...Object.keys(payload)];
  if (Object.keys(body).some((key) => !envelope.includes(key))) fail(422, 'GACHA_PAYLOAD_INVALID', 'refused');
  return { action, commandId: body.commandId.toLowerCase(), expectedRevision: body.expectedRevision, payload };
}

export function assertGachaEnabled(enabled = gachaEnabled()) {
  if (enabled !== true) fail(503, 'GACHA_DISABLED', 'refused');
}

// Shared by the dedicated route and the generic ownership endpoint.
export function prepareGachaIntent(action, body) {
  assertGachaEnabled();
  return normalizeGachaIntent(action, body);
}

export async function admitGachaIntent(account, intent, { readEntry }) {
  const entry = await readEntry(account);
  if (!entry.onHub) fail(409, 'GACHA_WORLD_TREE_REQUIRED', 'refused');
  if (!entry.available || entry.native?.admission?.[intent.action] !== true)
    fail(503, entry.reason || 'GACHA_NATIVE_CONTRACT_PENDING', 'refused');
  if (intent.expectedRevision !== entry.native.revision) fail(409, 'stale_revision', 'refused');
  if (intent.payload.inventoryGeneration !== entry.native.inventoryGeneration) fail(409, 'GACHA_INVENTORY_STALE', 'refused');
  if (intent.payload.items && !(intent.payload.items.length <= entry.native.redeemBatchSlots)) fail(503, 'GACHA_NATIVE_CONTRACT_PENDING', 'refused');
  if (intent.action === 'service_gacha_draw') {
    const quote = entry.native.machines?.[intent.payload.machineId], count = intent.payload.drawCount;
    if (quote?.admission?.[String(count)] !== true)
      fail(409, (count === 10 ? quote?.tenReason : quote?.reason) || 'GACHA_NATIVE_CONTRACT_PENDING', 'refused');
  }
}

const plainObject = (v) => v !== null && typeof v === 'object' && !Array.isArray(v);
const intOrNull = (v, min = 0) => v === null || int(v, min);
function redeemBlock(x, intent, request) {
  if (x?.source === 'batch') return intent === true && Array.isArray(request?.items) && x.slots === request.items.length && int(x.amount, 1); // CONFIRMED: validGachaBatchReceipt
  if (!plainObject(x) || !GACHA_REDEEM_SOURCES.includes(x.source) || !int(x.itemId, 1) || !int(x.amount, 1) ||
      !int(x.sourceIndex) || !plainObject(x.itemIdentity) || !int(x.inventoryGenerationBefore)) return false;
  const storage = x.source === 'storage';
  if (storage ? !int(x.storageGenerationBefore, 1) : (x.storageGenerationBefore !== null || x.storageGenerationAfter !== null)) return false;
  if (intent) return intOrNull(x.storageGenerationAfter, 1) && intOrNull(x.sourceAmountBefore) && intOrNull(x.sourceAmountAfter);
  return (storage ? x.storageGenerationAfter === x.storageGenerationBefore + 1 : true) &&
    int(x.sourceAmountBefore) && int(x.sourceAmountAfter) && x.sourceAmountBefore - x.sourceAmountAfter === x.amount;
}
// Receipt states: REJECTED (no value moved), CONFIRMED (invariants below hold),
// ACCEPTED/UNCERTAIN (intent only: pending reconciliation, never success or failure).
export function parseGachaReceipt(value, context = null) {
  const r = value;
  if (!r || r.schema !== 'g8l125-gacha-receipt/1' || !uuid.test(r.commandId ?? '') ||
      !['GACHA_DRAW', 'GACHA_REDEEM'].includes(r.operation) || !int(r.charId, 1) ||
      !(r.accountId === null || int(r.accountId, 1)) || !int(r.resultingRevision) ||
      typeof r.reason !== 'string' || r.currencyItemId !== 60000 ||
      !Array.isArray(r.prices) || !Array.isArray(r.rewards))
    return null;
  if ((r.operation !== 'GACHA_DRAW' || r.status === 'REJECTED') && (r.prices.length || r.rewards.length)) return null;
  if (r.status === 'REJECTED') {
    if (r.outcome !== 'REJECTED' || r.mutated !== false || r.currencyDelta !== 0) return null;
  } else if (r.operation === 'GACHA_DRAW' && r.status === 'CONFIRMED') {
    if (!validGachaDrawReceipt(r)) return null;
  } else if (r.operation === 'GACHA_DRAW' && r.status === 'ACCEPTED') {
    if (r.outcome !== 'UNCERTAIN' || r.mutated !== null || !validGachaDrawReceipt(r.drawCommit) ||
        r.drawCommit.commandId !== r.commandId || r.drawCommit.accountId !== r.accountId ||
        r.drawCommit.charId !== r.charId || r.drawCommit.resultingRevision !== r.resultingRevision ||
        JSON.stringify(r.drawCommit.request) !== JSON.stringify(r.request)) return null;
  } else if (r.operation === 'GACHA_REDEEM' && r.status === 'ACCEPTED') {
    if (r.outcome !== 'UNCERTAIN' || r.mutated !== null || !int(r.currencyDelta, 1) || r.currencyAfter !== null ||
        r.inventoryGenerationAfter !== null || r.picklog !== null || !redeemBlock(r.redeem, true, r.request)) return null;
  } else if (r.operation === 'GACHA_REDEEM' && r.status === 'CONFIRMED' && r.redeem?.source === 'batch') {
    if (!int(r.accountId, 1) || !validGachaBatchReceipt(r)) return null;
  } else if (r.operation === 'GACHA_REDEEM' && r.status === 'CONFIRMED') {
    const p = r.picklog, x = r.redeem;
    if (r.outcome !== 'CONFIRMED' || r.mutated !== true || !int(r.accountId, 1) || !int(r.currencyDelta, 1) ||
        !int(r.currencyBefore) || r.currencyAfter - r.currencyBefore !== r.currencyDelta ||
        !int(r.inventoryGenerationAfter) || !redeemBlock(x, false) || r.inventoryGenerationAfter === x.inventoryGenerationBefore ||
        !Array.isArray(p) || p.length !== 2 || p[0]?.itemId !== x.itemId || p[0].amount !== -x.amount || p[0].type !== 'N' ||
        p[1]?.itemId !== 60000 || p[1].amount !== r.currencyDelta || p[1].type !== 'N') return null;
  } else return null;
  const commandRevision = context?.command.resultingRevision ?? (r.status === 'ACCEPTED' ? context?.command.expectedRevision : null);
  if (context && (r.commandId !== context.command.commandId || r.charId !== context.command.charId ||
      r.accountId !== Number(context.account.accountId) || r.resultingRevision !== commandRevision ||
      r.status !== context.command.status || r.operation !== (context.command.action === 'service_gacha_draw' ? 'GACHA_DRAW' : 'GACHA_REDEEM')))
    return null;
  return r;
}

export async function submitGachaRoute(account, action, body, queueCommand) {
  if (!account) fail(401, 'login_required');
  const intent = prepareGachaIntent(action, body);
  return { command: await queueCommand(account, Number(account.characterId), {
    action: intent.action, commandId: intent.commandId, expectedRevision: intent.expectedRevision, ...intent.payload,
  }) };
}

export async function readGachaCommand(account, commandId, readCommand) {
  if (!account) fail(401, 'login_required');
  if (!uuid.test(commandId ?? '')) fail(422, 'invalid_command_id');
  const command = await readCommand(account, Number(account.characterId), commandId.toLowerCase());
  if (!isGachaAction(command?.action)) fail(404, 'command_not_found');
  return { command };
}

// G8L-125: authenticated transport; default flag and missing Native admission fail closed.
export async function handleGachaRequest(request, response, account, url, {
  HttpError, json, requestBody, queueOwnershipCommand, getOwnershipCommand, readLive, readNative,
}) {
  if (['/api/gacha/draw', '/api/gacha/redeem'].includes(url.pathname) && request.method === 'POST') {
    if (!account) throw new HttpError(401, 'login_required');
    const action = url.pathname.endsWith('/draw') ? 'service_gacha_draw' : 'service_gacha_redeem';
    json(response, 202, await submitGachaRoute(account, action, await requestBody(request), queueOwnershipCommand), { 'cache-control': 'private, no-store' });
    return true;
  }
  const gachaCommandMatch = url.pathname.match(/^\/api\/gacha\/commands\/([0-9a-f-]+)$/i);
  if (gachaCommandMatch && request.method === 'GET') {
    if (!account) throw new HttpError(401, 'login_required');
    json(response, 200, await readGachaCommand(account, gachaCommandMatch[1], getOwnershipCommand), { 'cache-control': 'private, no-store' });
    return true;
  }
  if (url.pathname === '/api/gacha' && request.method === 'GET') {
    if (!account) throw new HttpError(401, 'login_required');
    json(response, 200, await readGachaEntry(account, readLive, { readNative }), { 'cache-control': 'private, no-store' });
    return true;
  }
  if (url.pathname.startsWith('/api/gacha/assets/') && ['GET', 'HEAD'].includes(request.method)) {
    if (!account) throw new HttpError(401, 'login_required');
    try { await serveGachaMedia(request, response, decodeURIComponent(url.pathname.slice('/api/gacha/assets/'.length))); }
    catch (error) { throw new HttpError(error.status || 503, error.status ? error.message : 'GACHA_UNAVAILABLE'); }
    return true;
  }
  return false;
}
