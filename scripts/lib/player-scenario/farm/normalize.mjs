// Canonical AUTO_FARM state normalization for validation tooling.
//
// runtimeMode comes only from authoritative Persistent Agent ownership fields.
// liveStatus.phase / runtimePhase are presentation or sub-phase hints and never
// decide the runtime mode (G8L-86 Phase 0: phase=IDLE while agentMode=AUTO_FARM).

function numberOrNull(value) {
  if (value === null || value === undefined || value === '') return null;
  const number = Number(value);
  return Number.isFinite(number) ? number : null;
}

export function normalizeAgentMode(value) {
  if (value === null || value === undefined || value === '') return null;
  const mode = String(value).toUpperCase();
  return mode === 'IDLE' ? 'PERSISTENT_IDLE' : mode;
}

// Ordered authority sources. The first present field wins and is reported.
const MODE_SOURCES = Object.freeze([
  ['controller.agentMode', (state, controller) => controller?.agentMode],
  ['questJournal.ownership.agentMode', (state) => state?.questJournal?.ownership?.agentMode],
  ['ownership.agentMode', (state) => state?.ownership?.agentMode],
  ['liveStatus.agentMode', (state) => state?.liveStatus?.agentMode],
  ['derived.agentMode', (state) => state?.derived?.agentMode],
  ['persistentAgentRollout.agentMode', (state) => state?.persistentAgentRollout?.agentMode],
]);

export function resolveRuntimeMode(state = {}, controller = null) {
  for (const [source, read] of MODE_SOURCES) {
    const value = read(state, controller);
    if (value !== null && value !== undefined && value !== '')
      return { runtimeMode: normalizeAgentMode(value), modeSource: source };
  }
  return { runtimeMode: null, modeSource: 'UNAVAILABLE' };
}

function phaseText(value) {
  return value === null || value === undefined ? '' : String(value).toUpperCase();
}

export function supplyStateFrom(phase, supplyAmount) {
  const text = phaseText(phase);
  if (/SUPPLY|REPLENISH|SERVICE_BUY|RESTOCK/.test(text)) return 'IN_PROGRESS';
  if (supplyAmount === 0) return 'ITEM_EMPTY';
  if (supplyAmount === null) return null;
  return 'IDLE';
}

export function navigationStateFrom(phase, taskType) {
  const text = phaseText(phase) + ' ' + phaseText(taskType);
  if (/RELOCAT|NAVIGAT|ROUTE|RETURN_TO_FARM|TRAVEL|WARP/.test(text)) return 'MOVING';
  return 'NONE';
}

// state: /api/state?view=full body. controller: /api/ro/agents/:cid/controller body.
export function normalizeFarmState(state = {}, controller = null) {
  const character = state?.character ?? {};
  const live = controller?.liveStatus ?? state?.liveStatus ?? state?.live ?? {};
  const derived = state?.derived ?? {};
  const { runtimeMode, modeSource } = resolveRuntimeMode(state, controller);
  const hp = numberOrNull(live.hp ?? character.hp ?? derived.hp);
  const maxHp = numberOrNull(live.maxHp ?? character.maxHp ?? derived.maxHp);
  const supplyAmount = numberOrNull(live.supplyItemAmount ?? character.supplyItemAmount);
  const phase = live.phase ?? live.runtimePhase ?? character.runtimePhase ?? null;
  const taskType = controller?.taskType ?? null;
  const inventory = Array.isArray(state?.inventory) ? state.inventory
    : Array.isArray(derived.inventory) ? derived.inventory : [];
  const map = live.map ?? character.map ?? null;
  return {
    charId: numberOrNull(character.charId ?? state?.account?.characterId ?? controller?.charId),
    map: map === null ? null : String(map),
    x: numberOrNull(live.x ?? character.x),
    y: numberOrNull(live.y ?? character.y),
    runtimeMode,
    modeSource,
    farmState: runtimeMode === 'AUTO_FARM' ? 'ACTIVE' : runtimeMode === null ? null : 'INACTIVE',
    supplyState: supplyStateFrom(phase, supplyAmount),
    navigationState: navigationStateFrom(phase, taskType),
    characterAlive: hp === null ? null : hp > 0,
    presentationPhase: phase === null ? null : String(phase),
    taskType: taskType === null ? null : String(taskType),
    taskPhase: controller?.taskPhase ?? null,
    farmTarget: state?.grindTarget?.mapId ?? state?.grindTarget?.targetMap ?? controller?.targetMap ?? null,
    revision: numberOrNull(controller?.revision ?? state?.questJournal?.ownership?.revision ?? live.revision),
    liveFresh: live.fresh === undefined ? null : Boolean(live.fresh),
    controlOwner: controller?.controlOwner ?? state?.questJournal?.ownership?.controlOwner ?? null,
    ownershipState: controller?.ownershipState ?? state?.questJournal?.ownership?.ownershipState ?? null,
    hp,
    maxHp,
    sp: numberOrNull(live.sp ?? character.sp),
    zeny: numberOrNull(live.zeny ?? character.zeny),
    supplyItemId: numberOrNull(live.supplyItemId ?? character.supplyItemId),
    supplyItemAmount: supplyAmount,
    inventory,
  };
}

export function inventoryIndex(inventory = []) {
  const byItem = new Map();
  for (const item of inventory) {
    const itemId = Number(item?.itemId);
    if (!Number.isSafeInteger(itemId)) continue;
    const amount = Number(item?.amount ?? item?.count ?? item?.quantity ?? 0);
    byItem.set(itemId, (byItem.get(itemId) ?? 0) + (Number.isFinite(amount) ? amount : 0));
  }
  return byItem;
}

export function inventoryDelta(before = [], after = []) {
  const left = inventoryIndex(before);
  const right = inventoryIndex(after);
  const delta = new Map();
  for (const itemId of new Set([...left.keys(), ...right.keys()])) {
    const change = (right.get(itemId) ?? 0) - (left.get(itemId) ?? 0);
    if (change !== 0) delta.set(itemId, change);
  }
  return delta;
}
