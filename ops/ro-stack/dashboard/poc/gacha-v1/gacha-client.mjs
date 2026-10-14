// Keep the original UUID and payload through network timeouts and page reloads.
// HTTP 202 is queue acknowledgement; only Native final status is displayed.
import { validItemIdentity, sameIdentity } from '../../kafra-contract.mjs';

// Final spec 2026-10-15 00:04 / 00:12 Taipei. These are presentation rules;
// Native still validates eligibility, price, capacity and every value movement.
export const GACHA_POLICY = Object.freeze({
  currencyItemId: 60000, poolVersion: 'g8l125-pools-v1',
  sources: Object.freeze(['inventory', 'storage']),
  rates: Object.freeze({ NORMAL: 1, BOSS: 10, MVP: 50 }),
  confirmedCounts: Object.freeze({ NORMAL: 592, BOSS: 60, MVP: 57 }),
  minCards: 1, maxCards: 50, dailyLimit: null, weeklyLimit: null,
  insertedCardsAllowed: false, boundCardsAllowed: false, rentalCardsAllowed: false,
  weeklyReset: '每週一 00:00 台灣時間',
});

// PREVIEW only; LIVE consumes Native quotes and never computes a payable price.
export function previewGachaCost(machine, count, completed = 0) {
  if (![1, 10].includes(count) || !Number.isSafeInteger(completed) || completed < 0) throw Error('GACHA_COUNT_INVALID');
  let cost = 0;
  for (let i = 1; i <= count; i++) cost += machine !== 'refine' || completed + i <= 70 ? 5 : completed + i <= 140 ? 10 : 20;
  return cost;
}
export function previewGachaWeek(now = Date.now()) {
  const local = new Date(now + 28800000);
  local.setUTCDate(local.getUTCDate() - (local.getUTCDay() + 6) % 7);
  return local.toISOString().slice(0, 10);
}

export function gachaRedeemChoices(snapshot, catalog) {
  if (!snapshot?.consistent || catalog?.schema !== 'ghost-island-card-synthesis-pools/2') return [];
  const tiers = new Map();
  for (const [tier, count] of Object.entries(GACHA_POLICY.confirmedCounts)) {
    const cards = catalog.pools?.[tier]?.cards;
    if (!Array.isArray(cards) || cards.length !== count) return [];
    for (const id of cards) {
      if (!Number.isSafeInteger(id) || id <= 0 || tiers.has(id)) return [];
      tiers.set(id, tier);
    }
  }
  return GACHA_POLICY.sources.flatMap(source => (snapshot[source === 'inventory' ? 'inventory' : 'storage'] || [])
    .filter(row => tiers.has(row.itemId) && validItemIdentity(row.itemIdentity) && row.itemIdentity.itemId === row.itemId &&
      row.itemIdentity.equip === 0 && row.itemIdentity.bound === 0 && row.itemIdentity.expireTime === 0 &&
      row.itemIdentity.cards.every(id => id === 0))
    .map(row => ({ source, row, tier: tiers.get(row.itemId) })));
}
export function gachaRedeemPayload(snapshot, choice, amount) {
  const source = choice?.source, row = choice?.row;
  const index = source === 'storage' ? 'storageIndex' : 'inventoryIndex';
  if (!snapshot?.consistent || !GACHA_POLICY.sources.includes(source) ||
      !snapshot[source === 'storage' ? 'storage' : 'inventory']?.includes(row) ||
      !Number.isSafeInteger(amount) || amount < 1 || amount > 50 || amount > row.amount)
    throw Error('GACHA_SELECTION_STALE');
  return { inventoryGeneration: snapshot.inventoryGeneration, source, itemId: row.itemId, amount,
    [index]: row[index], ...(source === 'storage' ? { storageGeneration: snapshot.storageGeneration } : {}),
    itemIdentity: row.itemIdentity };
}

// Reuse the existing account-scoped /api/kafra Native projection for readback.
export function gachaRedeemReadback(receipt, snapshot) {
  const r = receipt, x = r?.redeem;
  if (!snapshot?.consistent || r?.status !== 'CONFIRMED' || !x || snapshot.accountId !== r.accountId ||
      snapshot.charId !== r.charId || snapshot.revision !== r.resultingRevision ||
      snapshot.inventoryGeneration !== r.inventoryGenerationAfter ||
      !Array.isArray(snapshot.inventory) || !Array.isArray(snapshot.storage)) return false;
  const balance = snapshot.inventory.filter(row => row.itemId === GACHA_POLICY.currencyItemId).reduce((n, row) => n + row.amount, 0);
  if (balance !== r.currencyAfter || x.source === 'storage' && snapshot.storageGeneration !== x.storageGenerationAfter) return false;
  const rows = x.source === 'storage' ? snapshot.storage : snapshot.inventory;
  const index = x.source === 'storage' ? 'storageIndex' : 'inventoryIndex';
  return x.sourceAmountAfter === 0
    ? !rows.some(row => row[index] === x.sourceIndex && row.itemId === x.itemId && sameIdentity(row.itemIdentity, x.itemIdentity))
    : rows.some(row => row[index] === x.sourceIndex && row.itemId === x.itemId &&
      sameIdentity(row.itemIdentity, x.itemIdentity) && row.amount === x.sourceAmountAfter);
}
const stable = (a, b) => sameIdentity(a, b);
export function createGachaClient({ request = fetch, storage = sessionStorage, newId = () => crypto.randomUUID() } = {}) {
  const key = 'ghost-island.gacha.pending.v1';
  const read = () => { try { return JSON.parse(storage.getItem(key) || 'null'); } catch { return null; } };
  let pending = read();
  async function json(url, options) {
    const response = await request(url, { credentials: 'same-origin', cache: 'no-store', ...options });
    const value = await response.json();
    if (!response.ok) throw Object.assign(new Error(value.error || 'GACHA_UNAVAILABLE'), { status: response.status });
    return value;
  }
  const keep = (value) => { pending = value; storage.setItem(key, JSON.stringify(value)); };
  return {
    get pending() { return pending; },
    async submit(operation, entry, payload) {
      if (pending?.uncertain) throw Error('GACHA_RESULT_UNKNOWN');
      if (pending && (pending.charId !== entry?.charId || pending.operation !== operation)) throw Error('GACHA_COMMAND_PENDING');
      if (pending && !stable(payload, Object.fromEntries(Object.entries(pending.body)
        .filter(([k]) => !['commandId', 'expectedRevision'].includes(k))))) throw Error('GACHA_COMMAND_PENDING');
      if (!pending) {
        if (!entry?.available || entry.native?.admission?.['service_gacha_' + operation] !== true)
          throw Error('GACHA_DISABLED');
        keep({ charId: entry.charId, operation, body: {
          commandId: newId(), expectedRevision: entry.native.revision, ...payload,
        } });
      }
      // Retrying always sends the stored body, including its original revision.
      return json('/api/gacha/' + pending.operation, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(pending.body) });
    },
    async readback(charId) {
      if (!pending) return null;
      if (pending.charId !== charId) throw Error('GACHA_COMMAND_PENDING');
      try { return await json('/api/gacha/commands/' + pending.body.commandId); }
      catch (error) {
        // Only an authoritative not-found unlocks an unacknowledged request.
        // UNCERTAIN remains locked even if a later lookup cannot find its row.
        if (error.status === 404 && error.message === 'command_not_found' && !pending.uncertain) {
          storage.removeItem(key); pending = null;
        }
        throw error;
      }
    },
    isUncertain(command) {
      const r = command?.receipt;
      const uncertain = !!pending && command?.status === 'ACCEPTED' && r?.status === 'ACCEPTED' && r.outcome === 'UNCERTAIN' &&
        command.commandId === pending.body.commandId && r.commandId === command.commandId;
      if (uncertain) keep({ ...pending, uncertain: true });
      return uncertain;
    },
    settle(command, accountId, snapshot = null) {
      const r = command?.receipt;
      if (!pending || command.commandId !== pending.body.commandId || command.charId !== pending.charId ||
          command.expectedRevision !== pending.body.expectedRevision || r?.commandId !== command.commandId ||
          r.charId !== command.charId || r.accountId !== accountId || r.resultingRevision !== command.resultingRevision ||
          r.operation !== 'GACHA_' + pending.operation.toUpperCase() || !stable(r.request, Object.fromEntries(
            Object.entries(pending.body).filter(([k]) => !['commandId', 'expectedRevision'].includes(k))))) return false;
      if (pending.uncertain && command.status === 'REJECTED') return false;
      // REJECTED and CONFIRMED are terminal. ACCEPTED/UNCERTAIN stays pending (see isUncertain);
      // never retry or refund it from the browser.
      const x = r.redeem, body = pending.body;
      const exactSource = !!x && pending.operation === 'redeem' && x.source === body.source && x.itemId === body.itemId && x.amount === body.amount &&
        x.sourceIndex === body[body.source === 'storage' ? 'storageIndex' : 'inventoryIndex'] &&
        stable(x.itemIdentity, body.itemIdentity) && x.inventoryGenerationBefore === body.inventoryGeneration &&
        (body.source !== 'storage' || x.storageGenerationBefore === body.storageGeneration);
      const ok = command.status === 'REJECTED'
        ? r.status === 'REJECTED' && r.outcome === 'REJECTED' && r.mutated === false && r.currencyDelta === 0
        : command.status === 'CONFIRMED' && pending.operation === 'redeem' && r.status === 'CONFIRMED' &&
          r.outcome === 'CONFIRMED' && r.mutated === true && r.currencyDelta > 0 && exactSource && gachaRedeemReadback(r, snapshot);
      if (!ok || r.schema !== 'g8l125-gacha-receipt/1' || command.reasonCode !== r.reason || !command.confirmedAt) return false;
      storage.removeItem(key); pending = null; return true;
    },
  };
}
