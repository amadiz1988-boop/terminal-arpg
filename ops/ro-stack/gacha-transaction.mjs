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
    // One source slot per command (contract g8l125-gacha-native-storage-payout §1).
    // Card list, batch, rates and capacity stay Native policy-pending (#5 #6 #8 #14).
    payload = { inventoryGeneration: body.inventoryGeneration };
    if (body.source !== undefined) {
      if (!GACHA_REDEEM_SOURCES.includes(body.source)) fail(422, 'GACHA_PAYLOAD_INVALID');
      if (!int(body.itemId, 1) || !int(body.amount, 1) || body.amount > 2147483647 ||
          !body.itemIdentity || typeof body.itemIdentity !== 'object' || Array.isArray(body.itemIdentity) ||
          !Object.keys(body.itemIdentity).length) fail(422, 'GACHA_PAYLOAD_INVALID');
      if (body.source === 'storage') {
        if (!int(body.storageIndex) || !int(body.storageGeneration, 1)) fail(422, 'GACHA_PAYLOAD_INVALID');
        payload = { ...payload, source: 'storage', itemId: body.itemId, amount: body.amount,
          storageIndex: body.storageIndex, storageGeneration: body.storageGeneration, itemIdentity: body.itemIdentity };
      } else {
        if (!int(body.inventoryIndex)) fail(422, 'GACHA_PAYLOAD_INVALID');
        payload = { ...payload, source: 'inventory', itemId: body.itemId, amount: body.amount,
          inventoryIndex: body.inventoryIndex, itemIdentity: body.itemIdentity };
      }
    }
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

const plainObject = (v) => v !== null && typeof v === 'object' && !Array.isArray(v);
const intOrNull = (v, min = 0) => v === null || int(v, min);
function redeemBlock(x, intent) {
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
      !Array.isArray(r.prices) || r.prices.length || !Array.isArray(r.rewards) || r.rewards.length)
    return null;
  if (r.status === 'REJECTED') {
    if (r.outcome !== 'REJECTED' || r.mutated !== false || r.currencyDelta !== 0) return null;
  } else if (r.operation === 'GACHA_REDEEM' && r.status === 'ACCEPTED') {
    if (r.outcome !== 'UNCERTAIN' || r.mutated !== null || !int(r.currencyDelta, 1) || r.currencyAfter !== null ||
        r.inventoryGenerationAfter !== null || r.picklog !== null || !redeemBlock(r.redeem, true)) return null;
  } else if (r.operation === 'GACHA_REDEEM' && r.status === 'CONFIRMED') {
    const p = r.picklog, x = r.redeem;
    if (r.outcome !== 'CONFIRMED' || r.mutated !== true || !int(r.accountId, 1) || !int(r.currencyDelta, 1) ||
        !int(r.currencyBefore) || r.currencyAfter - r.currencyBefore !== r.currencyDelta ||
        !int(r.inventoryGenerationAfter) || !redeemBlock(x, false) || r.inventoryGenerationAfter === x.inventoryGenerationBefore ||
        !Array.isArray(p) || p.length !== 2 || p[0]?.itemId !== x.itemId || p[0].amount !== -x.amount || p[0].type !== 'N' ||
        p[1]?.itemId !== 60000 || p[1].amount !== r.currencyDelta || p[1].type !== 'N') return null;
  } else return null;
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
