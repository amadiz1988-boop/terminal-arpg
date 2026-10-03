// CI-824-TW card synthesis Web contract. Native (service_card_synthesis) owns pool
// membership, Zeny cost, every legality check and the equal-chance draw. This module
// only filters what the player may submit and verifies Native receipts/readback.
import {uuid, version} from './refine-contract.mjs';
const int = (x, min = 0) => Number.isSafeInteger(x) && x >= min;
export const CARD_SYNTHESIS_ACTION = 'service_card_synthesis';
export const CARD_SYNTHESIS_SERVICE = Object.freeze({npcName: 'G8L_HubCardSynth', targetMap: 'g8l_hub', displayName: 'Card Alchemist'});
export const POOL_ORDER = Object.freeze(['NORMAL', 'BOSS', 'MVP']);
export const POOL_LABELS = Object.freeze({NORMAL: '普通卡池', BOSS: '非 MVP Boss 卡池', MVP: 'MVP 卡池'});
// G8L-108: Tier 1 is the only pool with a bounded multi-group command (Native batchCount).
export const POOL_TIERS = Object.freeze({NORMAL: 1, BOSS: 2, MVP: 3});
export const TIER_LABELS = Object.freeze({1: '一階', 2: '二階', 3: '三階'});
export const BATCH_POOL = 'NORMAL';
export const MAX_BATCH_GROUPS = 20;
const SCHEMA = 'ghost-island-card-synthesis-pools/1';

export function parsePools(doc) {
  if (!doc || doc.schema !== SCHEMA || !doc.pools || typeof doc.pools !== 'object') return null;
  const names = Object.keys(doc.pools);
  if (names.length !== 3 || !POOL_ORDER.every(n => names.includes(n))) return null;
  const poolOf = new Map(), pools = {};
  for (const name of POOL_ORDER) {
    const p = doc.pools[name];
    if (!p || !int(p.inputCount, 1) || !int(p.zenyCost) || !Array.isArray(p.cards) || !p.cards.length) return null;
    for (const id of p.cards) {
      if (!int(id, 1) || poolOf.has(id)) return null;
      poolOf.set(id, name);
    }
    pools[name] = Object.freeze({name, label: POOL_LABELS[name], tier: POOL_TIERS[name], tierLabel: TIER_LABELS[POOL_TIERS[name]],
      batch: name === BATCH_POOL, inputCount: p.inputCount, zenyCost: p.zenyCost,
      poolSize: p.cards.length, cards: Object.freeze([...p.cards])});
  }
  return Object.freeze({pools: Object.freeze(pools), poolOf});
}

export function cardSynthesisSnapshot({charId, accountId, state, live, model, catalog, maxAgeMs}) {
  const no = reason => ({charId, accountId, consistent: false, available: false, reason});
  if (!state || state.charId !== charId || state.accountId !== accountId || !state.agentEnabled ||
      state.controlOwner !== 'SERVER_AGENT' || state.ownershipState !== 'SERVER_AGENT') return no('CARD_SYNTHESIS_OWNER_UNAVAILABLE');
  if (!catalog) return no('CARD_SYNTHESIS_CATALOG_UNAVAILABLE');
  const fresh = age => Number.isFinite(age) && age >= 0 && age <= maxAgeMs;
  if (!live?.resident || live.accountId !== accountId || !fresh(live.ageMs) || !int(live.zeny) ||
      !model?.character || !Array.isArray(model.inventory)) return no('CARD_SYNTHESIS_READBACK_UNAVAILABLE');
  const revision = version(state.revision), generation = version(model.character.inventoryGeneration);
  if (revision === null || !generation || version(live.revision) !== revision ||
      version(model.character.revision) !== revision ||
      model.inventory.some(i => version(i.inventoryGeneration) !== generation)) return no('CARD_SYNTHESIS_SNAPSHOT_STALE');
  // Equipped rows and slotted cards never appear: a slotted card lives inside its equipment row.
  // Bound and rental rows are never offered (Native rejects them); favorites stay manual-only.
  const identity = r => r.itemIdentity && typeof r.itemIdentity === 'object' ? r.itemIdentity : null;
  const locked = r => Number(identity(r)?.bound) > 0 || Number(identity(r)?.expireTime) > 0;
  const cards = model.inventory.filter(r => catalog.poolOf.has(r.itemId) && int(r.amount, 1) && r.equipMask === 0);
  const holdings = cards.filter(r => !locked(r))
    .map(r => Object.freeze({inventoryIndex: r.inventoryIndex, itemId: r.itemId, amount: r.amount, pool: catalog.poolOf.get(r.itemId),
      protected: Number(identity(r)?.favorite) > 0}));
  const lockedCount = cards.filter(locked).reduce((n, r) => n + r.amount, 0);
  const atHub = live.map === CARD_SYNTHESIS_SERVICE.targetMap;
  return {charId, accountId, revision, inventoryGeneration: generation, zeny: live.zeny, map: live.map,
    consistent: true, available: atHub, reason: atHub ? null : 'CARD_SYNTHESIS_NOT_AT_SERVICE',
    selection: 'EQUAL_CHANCE', pools: POOL_ORDER.map(n => catalog.pools[n]), holdings, lockedCount, inventory: model.inventory,
    services: atHub ? [CARD_SYNTHESIS_SERVICE] : [], expiresInMs: maxAgeMs - live.ageMs};
}

// UI convenience only: complete Tier 1 groups from visible, unprotected holdings.
// The remainder stays in the bag; Native re-validates every line, the cost and capacity.
export function tier1BulkSelection(snapshot) {
  const pool = snapshot?.pools?.find(p => p.name === BATCH_POOL);
  if (!snapshot?.consistent || !pool) return {lines: [], groups: 0, cards: 0, remainder: 0, zenyCost: 0, eligible: 0, reason: 'CARD_SYNTHESIS_SELECTION_STALE'};
  const rows = snapshot.holdings.filter(h => h.pool === BATCH_POOL && !h.protected).sort((a, b) => a.inventoryIndex - b.inventoryIndex);
  const eligible = rows.reduce((n, h) => n + h.amount, 0);
  const affordable = pool.zenyCost > 0 ? Math.floor(snapshot.zeny / pool.zenyCost) : MAX_BATCH_GROUPS;
  const groups = Math.min(Math.floor(eligible / pool.inputCount), MAX_BATCH_GROUPS, affordable);
  let need = groups * pool.inputCount; const lines = [];
  for (const h of rows) {
    if (!need) break;
    const quantity = Math.min(need, h.amount); need -= quantity;
    lines.push({inventoryIndex: h.inventoryIndex, itemId: h.itemId, quantity});
  }
  const reason = eligible < pool.inputCount ? 'CARD_SYNTHESIS_INPUT_COUNT_INVALID' : !affordable ? 'ZENY_INSUFFICIENT' : null;
  return {lines, groups, cards: groups * pool.inputCount, remainder: eligible - groups * pool.inputCount,
    zenyCost: groups * pool.zenyCost, eligible, reason};
}

export function cardSynthesisPayload(snapshot, poolName, lines, service, commandId, batchCount = 1) {
  const stale = () => { throw Error('CARD_SYNTHESIS_SELECTION_STALE'); };
  if (!snapshot?.consistent || !snapshot.available || !uuid(commandId) || !snapshot.services.includes(service)) stale();
  const pool = snapshot.pools.find(p => p.name === poolName);
  if (!int(batchCount, 1) || batchCount > MAX_BATCH_GROUPS || (batchCount > 1 && poolName !== BATCH_POOL))
    throw Error('CARD_SYNTHESIS_BATCH_INVALID');
  if (!pool || !Array.isArray(lines) || !lines.length || lines.length > 10 * batchCount) stale();
  const seen = new Set(); let total = 0;
  const inputs = lines.map(line => {
    const h = snapshot.holdings.find(x => x.inventoryIndex === line?.inventoryIndex && x.itemId === line?.itemId);
    if (!h || h.pool !== poolName || seen.has(h.inventoryIndex) || !int(line.quantity, 1) || line.quantity > h.amount) stale();
    seen.add(h.inventoryIndex); total += line.quantity;
    return {inventoryIndex: h.inventoryIndex, itemId: h.itemId, quantity: line.quantity};
  });
  if (total !== pool.inputCount * batchCount) throw Error('CARD_SYNTHESIS_INPUT_COUNT_INVALID');
  if (snapshot.zeny < pool.zenyCost * batchCount) throw Error('ZENY_INSUFFICIENT');
  return {action: CARD_SYNTHESIS_ACTION, commandId, expectedRevision: snapshot.revision,
    npcName: service.npcName, targetMap: service.targetMap, pool: poolName,
    inventoryGeneration: snapshot.inventoryGeneration, inputs, ...(batchCount > 1 ? {batchCount} : {})};
}

export function validateCardSynthesisIntent(snapshot, body) {
  const allowed = ['action', 'commandId', 'expectedRevision', 'npcName', 'targetMap', 'pool', 'inventoryGeneration', 'inputs', 'batchCount'];
  if (!body || Object.keys(body).some(k => !allowed.includes(k)) || body.action !== CARD_SYNTHESIS_ACTION ||
      ('batchCount' in body && (!int(body.batchCount, 2) || body.batchCount > MAX_BATCH_GROUPS)) ||
      version(body.expectedRevision) !== snapshot.revision || version(body.inventoryGeneration) !== snapshot.inventoryGeneration ||
      !Array.isArray(body.inputs) || body.inputs.some(l => !l || Object.keys(l).some(k => !['inventoryIndex', 'itemId', 'quantity'].includes(k))))
    throw Error('CARD_SYNTHESIS_SELECTION_STALE');
  const service = snapshot.services?.find(s => s.npcName === body.npcName && s.targetMap === body.targetMap);
  return cardSynthesisPayload(snapshot, body.pool, body.inputs, service, body.commandId, body.batchCount ?? 1);
}

const batchOf = v => v?.batchCount ?? 1;
export function parseCardSynthesisReceipt(v) {
  if (!v || v.status !== 'CONFIRMED' || v.operation !== 'CARD_SYNTHESIS' || !uuid(v.commandId) ||
      !POOL_ORDER.includes(v.pool) || v.selection !== 'EQUAL_CHANCE' || typeof v.npcName !== 'string' ||
      typeof v.targetMap !== 'string' || !Array.isArray(v.inputs) || !v.inputs.length ||
      !['inputCount', 'poolSize', 'resultItemId', 'inventoryGenerationBefore', 'inventoryGenerationAfter', 'resultingRevision'].every(k => int(v[k], 1)) ||
      !['zenyCost', 'zenyBefore', 'zenyAfter'].every(k => int(v[k])) || v.zenyAfter !== v.zenyBefore - v.zenyCost ||
      v.inputs.some(l => !int(l?.inventoryIndex) || !int(l.itemId, 1) || !int(l.quantity, 1)) ||
      v.inputs.reduce((n, l) => n + l.quantity, 0) !== v.inputCount) return null;
  if ('batchCount' in v) {
    const n = v.batchCount;
    if (!int(n, 1) || n > MAX_BATCH_GROUPS || (n > 1 && v.pool !== BATCH_POOL) || !Array.isArray(v.resultItemIds) ||
        v.resultItemIds.length !== n || v.resultItemIds.some(id => !int(id, 1)) || v.resultItemIds[0] !== v.resultItemId ||
        !int(v.groupInputCount, 1) || v.groupInputCount * n !== v.inputCount ||
        !int(v.unitZenyCost) || v.unitZenyCost * n !== v.zenyCost) return null;
  }
  return v;
}
export const receiptResults = v => Array.isArray(v?.resultItemIds) ? v.resultItemIds : [v?.resultItemId];

const sameInputs = (a, b) => a.length === b.length && a.every((l, i) =>
  l.inventoryIndex === b[i].inventoryIndex && l.itemId === b[i].itemId && l.quantity === b[i].quantity);
export function receiptMatches(receipt, pending) {
  return !!parseCardSynthesisReceipt(receipt) && ['commandId', 'pool', 'npcName', 'targetMap'].every(k => receipt[k] === pending[k]) &&
    batchOf(receipt) === batchOf(pending) &&
    sameInputs(receipt.inputs, pending.inputs) && receipt.inventoryGenerationBefore === pending.inventoryGeneration &&
    receipt.resultingRevision > pending.expectedRevision;
}

export function cardSynthesisReadbackReady(snapshot, receipt, pending) {
  return !!snapshot?.consistent && snapshot.charId === pending.charId && snapshot.accountId === pending.accountId &&
    receiptMatches(receipt, pending) && snapshot.revision === receipt.resultingRevision &&
    snapshot.inventoryGeneration === receipt.inventoryGenerationAfter && snapshot.zeny === receipt.zenyAfter &&
    receiptResults(receipt).every(id => snapshot.inventory.some(r => r.itemId === id && int(r.amount, 1)));
}

