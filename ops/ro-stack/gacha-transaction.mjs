// G8L-125 transport only. Native owns admission, prices, inventory and outcome.
export const GACHA_ACTIONS = ['service_gacha_draw', 'service_gacha_redeem'];
export const isGachaAction = (action) => GACHA_ACTIONS.includes(action);
export const gachaEnabled = () => process.env.GACHA_TRANSACTIONS_ENABLED === 'true';
// User decision, 2026-10-14 21:23 Taipei. This records eligible locations;
// the rejection-only Native draft still cannot execute a card deduction.
export const GACHA_REDEEM_SOURCES = Object.freeze(['inventory', 'storage']);
export const GACHA_PENDING_DECISIONS = Object.freeze({
  icon: null, // TODO(G8L-125 待使用者裁定 #2)
  redeemCards: null, // TODO(G8L-125 待使用者裁定 #5)
  redeemBatch: null, // TODO(G8L-125 待使用者裁定 #6)
  redeemInsertedCards: null, // TODO(G8L-125 待使用者裁定 #7)：已插卡裝備
  redeemRates: null, // TODO(G8L-125 待使用者裁定 #8)
  weeklyReset: null, // TODO(G8L-125 待使用者裁定 #9)
  weeklyLimit: null, // TODO(G8L-125 待使用者裁定 #10)
  accountCounter: null, // TODO(G8L-125 待使用者裁定 #12)
  capacityPolicy: null, // TODO(G8L-125 待使用者裁定 #14)
  costumePools: null, // TODO(G8L-125 待使用者裁定 #15)
  costumeTradePolicy: null, // TODO(G8L-125 待使用者裁定 #17)
  costumeCounter: null, // TODO(G8L-125 待使用者裁定 #19)
});
const fail = (status, message) => { throw Object.assign(new Error(message), { status, statusCode: status }); };
const int = (n, min = 0) => Number.isSafeInteger(n) && n >= min;
const uuid = /^[0-9a-f]{8}-[0-9a-f]{4}-[1-5][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i;

export function normalizeGachaIntent(action, body) {
  if (!isGachaAction(action)) fail(422, 'invalid_transition');
  if (body?.action !== undefined && body.action !== action) fail(422, 'invalid_transition');
  if (!uuid.test(body?.commandId ?? '')) fail(422, 'invalid_command_id');
  if (!int(body.expectedRevision)) fail(422, 'stale_revision');
  if (!int(body.inventoryGeneration, 1)) fail(422, 'GACHA_INVENTORY_STALE');
  let payload;
  if (action === 'service_gacha_draw') {
    if (!['refine', 'head_top_a', 'head_top_b', 'head_mid', 'head_low', 'multi', 'garment'].includes(body.machineId))
      fail(422, 'GACHA_MACHINE_INVALID');
    if (![1, 10].includes(body.drawCount)) fail(422, 'GACHA_COUNT_INVALID');
    if (body.poolVersion !== 'g8l125-pools-v1') fail(422, 'GACHA_POOL_VERSION_INVALID');
    payload = { machineId: body.machineId, drawCount: body.drawCount, poolVersion: body.poolVersion, inventoryGeneration: body.inventoryGeneration };
  } else {
    // Native draft only admits this placeholder; no card deduction intent yet.
    // TODO(G8L-125 待使用者裁定 #5)
    // TODO(G8L-125 待使用者裁定 #6)
    // Inventory/storage eligibility is decided; exact source identity and
    // successful storage deduction still require the Native mutation contract.
    // TODO(G8L-125 待使用者裁定 #8)
    payload = { inventoryGeneration: body.inventoryGeneration };
  }
  const envelope = ['action', 'commandId', 'expectedRevision', ...Object.keys(payload)];
  if (Object.keys(body).some((key) => !envelope.includes(key))) fail(422, 'GACHA_PAYLOAD_INVALID');
  return { action, commandId: body.commandId.toLowerCase(), expectedRevision: body.expectedRevision, payload };
}

export function assertGachaEnabled(enabled = gachaEnabled()) {
  if (enabled !== true) fail(503, 'GACHA_DISABLED');
}

export async function admitGachaIntent(account, intent, { readEntry }) {
  const entry = await readEntry(account);
  if (!entry.onHub) fail(409, 'GACHA_WORLD_TREE_REQUIRED');
  if (!entry.available || entry.native?.admission?.[intent.action] !== true)
    fail(503, entry.reason || 'GACHA_NATIVE_CONTRACT_PENDING');
}

export function parseGachaReceipt(value, context = null) {
  const r = value;
  // Exact rejection-only schema from Native persistent_agent_gacha.hpp.
  // A future mutation contract must add authoritative before/after readback.
  if (!r || r.schema !== 'g8l125-gacha-receipt/1' || !uuid.test(r.commandId ?? '') ||
      !['GACHA_DRAW', 'GACHA_REDEEM'].includes(r.operation) || !int(r.charId, 1) ||
      !(r.accountId === null || int(r.accountId, 1)) || !int(r.resultingRevision) ||
      r.status !== 'REJECTED' || r.outcome !== 'REJECTED' || typeof r.reason !== 'string' ||
      r.mutated !== false || r.currencyItemId !== 60000 || r.currencyDelta !== 0 ||
      !Array.isArray(r.prices) || r.prices.length || !Array.isArray(r.rewards) || r.rewards.length)
    return null;
  if (context && (r.commandId !== context.command.commandId || r.charId !== context.command.charId ||
      r.accountId !== Number(context.account.accountId) || r.resultingRevision !== context.command.resultingRevision ||
      r.status !== context.command.status || r.operation !== (context.command.action === 'service_gacha_draw' ? 'GACHA_DRAW' : 'GACHA_REDEEM')))
    return null;
  return r;
}

export async function submitGachaRoute(account, action, body, queueCommand) {
  if (!account) fail(401, 'login_required');
  assertGachaEnabled();
  const intent = normalizeGachaIntent(action, body);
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
