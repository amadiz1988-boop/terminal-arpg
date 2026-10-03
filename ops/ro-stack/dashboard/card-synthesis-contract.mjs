// CI-824-TW card synthesis Web contract. Native (service_card_synthesis) owns pool
// membership, Zeny cost, every legality check, the tier upgrade roll and the
// equal-chance draw. This module only filters what the player may submit and
// verifies Native receipts/readback.
import {uuid, version} from './refine-contract.mjs';
const int = (x, min = 0) => Number.isSafeInteger(x) && x >= min;
export const CARD_SYNTHESIS_ACTION = 'service_card_synthesis';
export const CARD_SYNTHESIS_SERVICE = Object.freeze({npcName: 'G8L_HubCardSynth', targetMap: 'g8l_hub', displayName: 'Card Alchemist'});
export const POOL_ORDER = Object.freeze(['NORMAL', 'BOSS', 'MVP']);
export const POOL_LABELS = Object.freeze({NORMAL: '普通卡池', BOSS: '非 MVP Boss 卡池', MVP: 'MVP 卡池'});
export const MAX_BATCH = 50; // Native pa_card_synthesis::max_batch
export const MAX_LINES = 50;
// G108 presentation policy: only NORMAL offers bulk convenience.
export const POOL_TIERS = Object.freeze({NORMAL: 1, BOSS: 2, MVP: 3});
export const TIER_LABELS = Object.freeze({1: '一階', 2: '二階', 3: '三階'});
export const BATCH_POOL = 'NORMAL';
export const MAX_BATCH_GROUPS = MAX_BATCH;
const SCHEMA = 'ghost-island-card-synthesis-pools/2';
const tier = name => POOL_ORDER.indexOf(name);

// Projection of the Native item identity (persistent_agent_live_inventory.identity_json, produced by
// storage_item_identity()). Reason codes are the ones service_card_synthesis itself returns; Native
// re-validates every input, so this only keeps ineligible copies from being offered as valid material.
export function identityIneligibility(row) {
  const id = row?.itemIdentity;
  if (!id || typeof id !== 'object' || id.itemId !== row.itemId || !int(id.bound) || !int(id.expireTime)) return 'CARD_SYNTHESIS_IDENTITY_UNAVAILABLE';
  if (id.bound !== 0) return 'CARD_SYNTHESIS_INPUT_BOUND';
  if (id.expireTime !== 0) return 'CARD_SYNTHESIS_INPUT_RENTAL';
  return null;
}

export function parsePools(doc) {
  if (!doc || doc.schema !== SCHEMA || !doc.pools || typeof doc.pools !== 'object') return null;
  const names = Object.keys(doc.pools);
  if (names.length !== 3 || !POOL_ORDER.every(n => names.includes(n))) return null;
  const poolOf = new Map(), pools = {};
  for (const name of POOL_ORDER) {
    const p = doc.pools[name];
    if (!p || !int(p.inputCount, 1) || !int(p.zenyCost) || !Array.isArray(p.cards) || !p.cards.length) return null;
    let upgrade = null;
    if (p.upgrade !== undefined) {
      const u = p.upgrade;
      if (!u || Object.keys(u).length !== 2 || tier(u.targetPool) <= tier(name) || !int(u.chanceBasisPoints, 1) || u.chanceBasisPoints > 10000) return null;
      upgrade = Object.freeze({targetPool: u.targetPool, chanceBasisPoints: u.chanceBasisPoints});
    }
    for (const id of p.cards) {
      if (!int(id, 1) || poolOf.has(id)) return null;
      poolOf.set(id, name);
    }
    pools[name] = Object.freeze({name, label: POOL_LABELS[name], tier: POOL_TIERS[name], tierLabel: TIER_LABELS[POOL_TIERS[name]],
      batch: name === BATCH_POOL, inputCount: p.inputCount, zenyCost: p.zenyCost,
      poolSize: p.cards.length, cards: Object.freeze([...p.cards]), upgrade});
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
  const holdings = model.inventory.filter(r => catalog.poolOf.has(r.itemId) && int(r.amount, 1) && r.equipMask === 0)
    .map(r => { const reason = identityIneligibility(r);
      return Object.freeze({inventoryIndex: r.inventoryIndex, itemId: r.itemId, amount: r.amount, pool: catalog.poolOf.get(r.itemId),
        synthesisEligible: reason === null, ineligibilityReason: reason, protected: Number(r.itemIdentity?.favorite) > 0}); });
  const atHub = live.map === CARD_SYNTHESIS_SERVICE.targetMap;
  return {charId, accountId, revision, inventoryGeneration: generation, zeny: live.zeny, map: live.map,
    consistent: true, available: atHub, reason: atHub ? null : 'CARD_SYNTHESIS_NOT_AT_SERVICE',
    selection: 'EQUAL_CHANCE', pools: POOL_ORDER.map(n => catalog.pools[n]), holdings, lockedCount: holdings.filter(h => !h.synthesisEligible).reduce((n, h) => n + h.amount, 0), inventory: model.inventory,
    services: atHub ? [CARD_SYNTHESIS_SERVICE] : [], expiresInMs: maxAgeMs - live.ageMs};
}

// UI convenience only: complete Tier 1 groups from visible, unprotected holdings.
// The remainder stays in the bag; Native re-validates every line, the cost and capacity.
export function tier1BulkSelection(snapshot) {
  const pool = snapshot?.pools?.find(p => p.name === BATCH_POOL);
  if (!snapshot?.consistent || !pool) return {lines: [], groups: 0, cards: 0, remainder: 0, zenyCost: 0, eligible: 0, reason: 'CARD_SYNTHESIS_SELECTION_STALE'};
  const rows = snapshot.holdings.filter(h => h.pool === BATCH_POOL && h.synthesisEligible && !h.protected).sort((a, b) => a.inventoryIndex - b.inventoryIndex);
  const eligible = rows.reduce((n, h) => n + h.amount, 0);
  const bounded = rows.slice(0, MAX_LINES);
  const boundedCards = bounded.reduce((n, h) => n + h.amount, 0);
  const affordable = pool.zenyCost > 0 ? Math.floor(snapshot.zeny / pool.zenyCost) : MAX_BATCH_GROUPS;
  const groups = Math.min(Math.floor(boundedCards / pool.inputCount), MAX_BATCH_GROUPS, affordable);
  let need = groups * pool.inputCount; const lines = [];
  for (const h of bounded) {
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
  if (!pool || !int(batchCount, 1) || batchCount > MAX_BATCH || !Array.isArray(lines) || !lines.length || lines.length > MAX_LINES) stale();
  const seen = new Set(); let total = 0;
  const inputs = lines.map(line => {
    const h = snapshot.holdings.find(x => x.inventoryIndex === line?.inventoryIndex && x.itemId === line?.itemId);
    if (!h || h.pool !== poolName || seen.has(h.inventoryIndex) || !int(line.quantity, 1) || line.quantity > h.amount) stale();
    if (!h.synthesisEligible) throw Error(h.ineligibilityReason || 'CARD_SYNTHESIS_INPUT_INELIGIBLE');
    seen.add(h.inventoryIndex); total += line.quantity;
    return {inventoryIndex: h.inventoryIndex, itemId: h.itemId, quantity: line.quantity};
  });
  if (total !== pool.inputCount * batchCount) throw Error('CARD_SYNTHESIS_INPUT_COUNT_INVALID');
  if (snapshot.zeny < pool.zenyCost * batchCount) throw Error('ZENY_INSUFFICIENT');
  return {action: CARD_SYNTHESIS_ACTION, commandId, expectedRevision: snapshot.revision,
    npcName: service.npcName, targetMap: service.targetMap, pool: poolName, batchCount,
    inventoryGeneration: snapshot.inventoryGeneration, inputs};
}

export function validateCardSynthesisIntent(snapshot, body) {
  const allowed = ['action', 'commandId', 'expectedRevision', 'npcName', 'targetMap', 'pool', 'batchCount', 'inventoryGeneration', 'inputs'];
  if (!body || Object.keys(body).some(k => !allowed.includes(k)) || body.action !== CARD_SYNTHESIS_ACTION ||
      !int(body.batchCount, 1) || body.batchCount > MAX_BATCH ||
      version(body.expectedRevision) !== snapshot.revision || version(body.inventoryGeneration) !== snapshot.inventoryGeneration ||
      !Array.isArray(body.inputs) || body.inputs.some(l => !l || Object.keys(l).some(k => !['inventoryIndex', 'itemId', 'quantity'].includes(k))))
    throw Error('CARD_SYNTHESIS_SELECTION_STALE');
  const service = snapshot.services?.find(s => s.npcName === body.npcName && s.targetMap === body.targetMap);
  return cardSynthesisPayload(snapshot, body.pool, body.inputs, service, body.commandId, body.batchCount);
}

export function parseCardSynthesisReceipt(v) {
  if (!v || v.status !== 'CONFIRMED' || v.operation !== 'CARD_SYNTHESIS' || !uuid(v.commandId) ||
      !POOL_ORDER.includes(v.pool) || v.selection !== 'EQUAL_CHANCE' || typeof v.npcName !== 'string' ||
      typeof v.targetMap !== 'string' || !Array.isArray(v.inputs) || !v.inputs.length || v.inputs.length > MAX_LINES ||
      new Set(v.inputs.map(l => l?.inventoryIndex)).size !== v.inputs.length ||
      !['batchCount', 'inputCount', 'poolSize', 'inventoryGenerationBefore', 'inventoryGenerationAfter', 'resultingRevision'].every(k => int(v[k], 1)) ||
      v.batchCount > MAX_BATCH || !Array.isArray(v.results) || v.results.length !== v.batchCount ||
      !['zenyCost', 'zenyBefore', 'zenyAfter'].every(k => int(v[k])) || v.zenyAfter !== v.zenyBefore - v.zenyCost ||
      v.inputs.some(l => !int(l?.inventoryIndex) || !int(l.itemId, 1) || !int(l.quantity, 1)) ||
      v.inputs.reduce((n, l) => n + l.quantity, 0) !== v.inputCount) return null;
  const up = v.upgrade;
  if (up !== null && (!up || tier(up.targetPool) <= tier(v.pool) || !int(up.chanceBasisPoints, 1) || up.chanceBasisPoints > 10000)) return null;
  if (v.results.some(r => !r || !int(r.itemId, 1) || typeof r.upgraded !== 'boolean' ||
      r.pool !== (r.upgraded ? up?.targetPool : v.pool))) return null;
  return v;
}

const sameInputs = (a, b) => a.length === b.length && a.every((l, i) =>
  l.inventoryIndex === b[i].inventoryIndex && l.itemId === b[i].itemId && l.quantity === b[i].quantity);
export function receiptMatches(receipt, pending) {
  return !!parseCardSynthesisReceipt(receipt) && ['commandId', 'pool', 'batchCount', 'npcName', 'targetMap'].every(k => receipt[k] === pending[k]) &&
    sameInputs(receipt.inputs, pending.inputs) && receipt.inventoryGenerationBefore === pending.inventoryGeneration &&
    receipt.resultingRevision > pending.expectedRevision;
}

export const receiptResults = receipt => receipt?.results?.map(r => r.itemId) ?? [];
export function cardSynthesisReadbackReady(snapshot, receipt, pending) {
  const pool = snapshot?.pools?.find(p => p.name === receipt?.pool);
  if (!pool || receipt.inputCount !== pool.inputCount * receipt.batchCount || receipt.zenyCost !== pool.zenyCost * receipt.batchCount ||
      receipt.poolSize !== pool.poolSize || (pool.upgrade
        ? receipt.upgrade?.targetPool !== pool.upgrade.targetPool || receipt.upgrade?.chanceBasisPoints !== pool.upgrade.chanceBasisPoints
        : receipt.upgrade !== null)) return false;
  const counts = new Map();
  for (const res of receipt.results ?? []) {
    if (!snapshot.pools.find(p => p.name === res.pool)?.cards.includes(res.itemId)) return false;
    counts.set(res.itemId, (counts.get(res.itemId) ?? 0) + 1);
  }
  return !!snapshot?.consistent && snapshot.charId === pending.charId && snapshot.accountId === pending.accountId &&
    receiptMatches(receipt, pending) && snapshot.revision === receipt.resultingRevision &&
    snapshot.inventoryGeneration === receipt.inventoryGenerationAfter && snapshot.zeny === receipt.zenyAfter &&
    [...counts].every(([id, count]) => snapshot.inventory.filter(r => r.itemId === id && int(r.amount, 1)).reduce((n, r) => n + r.amount, 0) >= count);
}

