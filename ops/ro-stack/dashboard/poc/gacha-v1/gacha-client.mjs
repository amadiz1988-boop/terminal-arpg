// Keep the original UUID and payload through network timeouts and page reloads.
// HTTP 202 is queue acknowledgement; only Native final status is displayed.
import { validItemIdentity, sameIdentity } from '../../kafra-contract.mjs';
import {stateFetch} from '../../state-write.mjs';
import { commandOutcome, isNotDelivered } from '../../command-outcome.mjs';
import { readJson } from '../../http-read.mjs';
import { abandonCommand, requestCommandJson } from '../../command-post.mjs';

const uint = (n, min = 0) => Number.isSafeInteger(n) && n >= min;
// Final spec 2026-10-15 00:04 / 00:12 Taipei. These are presentation rules;
// Native still validates eligibility, price, capacity and every value movement.
export const GACHA_POLICY = Object.freeze({
  currencyItemId: 60000, poolVersion: 'g8l125-pools-v6',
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

function gachaCardTiers(catalog) {
  if (catalog?.schema !== 'ghost-island-card-synthesis-pools/2') return null;
  const tiers = new Map();
  for (const [tier, count] of Object.entries(GACHA_POLICY.confirmedCounts)) {
    const cards = catalog.pools?.[tier]?.cards;
    if (!Array.isArray(cards) || cards.length !== count) return null;
    for (const id of cards) {
      if (!Number.isSafeInteger(id) || id <= 0 || tiers.has(id)) return null;
      tiers.set(id, tier);
    }
  }
  return tiers;
}
// ?machine=N counts the gods in the manifest's order. The machines on sale are pools.json's own list, however many: one that was taken off gives way to the first there is.
export function gachaMachineIndex(onSale, gods, number) {
  return Math.max(0, onSale.indexOf(gods?.[(Number(number) || 1) - 1]?.machine));
}
export function gachaRedeemRate(catalog, itemId) {
  const tier = gachaCardTiers(catalog)?.get(itemId);
  return tier ? GACHA_POLICY.rates[tier] : null;
}
export function gachaRedeemChoices(snapshot, catalog) {
  const tiers = snapshot?.consistent ? gachaCardTiers(catalog) : null;
  if (!tiers) return [];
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
// Do these rows (/api/kafra) already show the exchange `command`? An exchange leaves the character's revision as it is and moves only the inventory (and
// storage) generation. R143, first exchange after a reload: CONFIRMED came before the pushed change, the rows in hand were of the same revision with the old
// inventoryGeneration, so a check by revision took them for current, and the receipt's inventoryGenerationAfter never matched them.
export function gachaRowsReached(rows, command) {
  const r = command?.receipt;
  return !r || rows?.consistent === true && rows.inventoryGeneration >= r.inventoryGenerationAfter &&
    (r.redeem.storageGenerationAfter === null || rows.storageGeneration >= r.redeem.storageGenerationAfter);
}
// G8L-289 P0: one command for many slots (Native docs/contracts/g8l289-gacha-redeem-batch.md). Native refuses the whole batch when one
// slot cannot go or the total is not the confirmed one, so only what it accepts is listed here.
// 使用者 2026-12-31: 快速兌換只換背包與倉庫的一般卡（與重複時裝）；BOSS／精英卡與 MVP 卡不論在背包或倉庫都不進快速兌換，要換請手動選取。
export const GACHA_BATCH = Object.freeze({ maxSlots: 100, maxCoins: 30000, costumeRates: Object.freeze({ D: 3, E: 1 }) });
export function gachaBatchRows(snapshot, catalog, pools) {
  const tiers = snapshot?.consistent ? gachaCardTiers(catalog) : null;
  if (!tiers) return [];
  const costumes = new Map(Object.values(pools?.machines ?? {}).flatMap(m => ['D', 'E'].flatMap(t => (m?.[t] ?? []).map(p => [p.id, t]))));
  const free = i => i.equip === 0 && i.equipSwitch === 0 && i.favorite === 0 && i.bound === 0 && i.expireTime === 0 && i.cards.every(id => id === 0);
  return ['inventory', 'storage'].flatMap((source, code) => (snapshot[source] || []).flatMap(row => {
    const i = row.itemIdentity, card = tiers.get(row.itemId), costume = costumes.get(row.itemId);
    if (card && card !== 'NORMAL' || !card && !costume || !validItemIdentity(i) || i.itemId !== row.itemId || !free(i)) return []; // BOSS/MVP: manual only
    if (!card && (i.refine !== 0 || i.enchantGrade !== 0 || i.options.some(o => o.id !== 0))) return []; // enchanted costumes stay
    return [{ source: code, index: row[source + 'Index'], itemId: row.itemId, name: row.name, amount: row.amount, tier: card || 'COSTUME',
      rate: card ? GACHA_POLICY.rates[card] : GACHA_BATCH.costumeRates[costume] }];
  }));
}
// What the player picked: whole kinds, `keep` of every item left (a costume always leaves one, for the collection).
export function gachaBatchPlan(rows, tiers, keep) {
  const items = new Map();
  for (const r of rows) if (tiers.has(r.tier) && r.tier !== 'BOSS' && r.tier !== 'MVP') { // precious cards never enter a quick plan, even if asked
    const item = items.get(r.itemId) ?? { itemId: r.itemId, name: r.name, tier: r.tier, rate: r.rate, amount: 0 };
    item.amount += r.amount; items.set(r.itemId, item);
  }
  const picks = [...items.values()].map(i => { const stays = i.tier === 'COSTUME' ? Math.max(1, keep) : keep; return { ...i, amount: i.amount - stays, keep: stays }; }).filter(i => i.amount > 0);
  return { picks, cards: picks.reduce((n, i) => n + i.amount, 0), coins: picks.reduce((n, i) => n + i.amount * i.rate, 0) };
}
// The next command of what is left, bag first (what stays, stays in the storage). null: the rows no longer hold it.
export function gachaBatchPayload(snapshot, rows, left, slots = GACHA_BATCH.maxSlots) {
  const items = [], taken = new Map(); let coins = 0;
  for (const r of rows) {
    if (items.length >= slots) break;
    const amount = Math.min(r.amount, (left.get(r.itemId) ?? 0) - (taken.get(r.itemId) ?? 0), Math.floor((GACHA_BATCH.maxCoins - coins) / r.rate));
    if (amount < 1) continue;
    items.push([r.source, r.index, r.itemId, amount]); coins += amount * r.rate; taken.set(r.itemId, (taken.get(r.itemId) ?? 0) + amount);
  }
  if (!items.length) return null;
  return { taken, payload: { inventoryGeneration: snapshot.inventoryGeneration, expectedCurrency: coins, items,
    ...(items.some(i => i[0] === 1) ? { storageGeneration: snapshot.storageGeneration } : {}) } };
}
// Sends the confirmed plan, command after command, until nothing is left or one does not succeed. Every command starts from fresh rows and
// never goes below `keep`: the list the player confirmed may be older than the bag. The last read leaves the page with what is there now.
export async function runGachaBatch({ picks, slots, readRows, transact }) {
  const left = new Map(picks.map(i => [i.itemId, i.amount])), out = { done: 0, cards: 0, coins: 0, stopped: '', expired: false };
  const wanted = () => [...left.values()].some(n => n > 0);
  let fewer = false, now;
  do {
    try { now = await readRows(); } catch { if (wanted()) out.stopped = '讀取卡片失敗，請稍後手動確認'; break; }
    if (!now) break; // the page is gone
    for (const { itemId, keep = 0 } of picks) {
      const spare = Math.max(0, now.rows.reduce((n, r) => n + (r.itemId === itemId ? r.amount : 0), 0) - keep);
      if (spare < left.get(itemId)) { fewer = true; left.set(itemId, spare); }
    }
    if (!wanted()) { if (fewer) out.stopped = '卡片數量已變動'; break; }
    const next = gachaBatchPayload(now.snapshot, now.rows, left, slots);
    if (!next) { out.stopped = '卡片數量已變動'; break; }
    const r = await transact(next.payload, out); out.expired ||= r?.late === true;
    if (!r?.ok) { out.stopped = r?.reason || ''; break; }
    out.done++; out.coins += r.delta;
    for (const [id, n] of next.taken) { left.set(id, left.get(id) - n); out.cards += n; }
  } while (now);
  return out;
}
export function validGachaBatchReceipt(r) {
  const q = r?.request, x = r?.redeem, p = r?.picklog;
  if (!Array.isArray(q?.items) || !q.items.length || q.items.length > GACHA_BATCH.maxSlots || !q.items.every(i => Array.isArray(i) && i.length === 4) ||
      !x || !Array.isArray(p)) return false;
  const amount = q.items.reduce((n, i) => n + i[3], 0), storage = q.items.some(i => i[0] === 1);
  return r.operation === 'GACHA_REDEEM' && r.status === 'CONFIRMED' && r.outcome === 'CONFIRMED' && r.reason === 'OK' && r.mutated === true &&
    x.source === 'batch' && x.slots === q.items.length && x.amount === amount && uint(x.sourceAmountAfter) && x.sourceAmountBefore - x.sourceAmountAfter === amount &&
    x.inventoryGenerationBefore === q.inventoryGeneration && uint(r.inventoryGenerationAfter, 1) && r.inventoryGenerationAfter !== q.inventoryGeneration &&
    x.storageGenerationBefore === (storage ? q.storageGeneration : null) && x.storageGenerationAfter === (storage ? q.storageGeneration + 1 : null) &&
    uint(r.currencyBefore) && uint(r.currencyDelta, 1) && r.currencyDelta === q.expectedCurrency && r.currencyAfter - r.currencyBefore === r.currencyDelta &&
    p.length === 2 && p[0]?.slots === x.slots && p[0].amount === -amount && p[0].type === 'N' &&
    p[1]?.itemId === GACHA_POLICY.currencyItemId && p[1].amount === r.currencyDelta && p[1].type === 'N';
}
const stable = (a, b) => sameIdentity(a, b);
const validInventory = rows => Array.isArray(rows) && new Set(rows.map(r => r?.inventoryIndex)).size === rows.length &&
  rows.every(r => uint(r?.inventoryIndex) && uint(r.amount, 1) && validItemIdentity(r.itemIdentity) && r.itemId === r.itemIdentity.itemId);
const plainCurrency = row => row.itemId === 60000 && row.itemIdentity.bound === 0 && row.itemIdentity.expireTime === 0 &&
  row.itemIdentity.equip === 0 && row.itemIdentity.equipSwitch === 0;
const walletBalance = rows => rows.filter(plainCurrency).reduce((n, r) => n + r.amount, 0);

// G8L-289: a D/E costume the player already had carries `currency`, the tokens given instead of it; the receipt then also has their sum
// (Native docs/contracts/g8l289-gacha-duplicate-costume.md). null: the two do not agree.
const convertedCurrency = r => {
  const marked = r.rewards.filter(v => v?.currency !== undefined), total = marked.reduce((n, v) => n + v.currency, 0);
  return marked.every(v => uint(v.currency, 1) && (v.tier === 'D' || v.tier === 'E')) && (total ? r.currencyConverted === total : r.currencyConverted === undefined) ? total : null;
};
// `registered`: it went into the costume wardrobe instead of the bag. D or E, one of each costume, never tokens as well.
const registeredFits = rows => {
  const marked = rows.filter(v => v?.registered !== undefined);
  return new Set(marked.map(v => v.itemId)).size === marked.length &&
    marked.every(v => v.registered === true && v.currency === undefined && v.amount === 1 && (v.tier === 'D' || v.tier === 'E'));
};
export function validGachaDrawReceipt(r) {
  const p = r?.request, n = p?.drawCount, converted = Array.isArray(r?.rewards) ? convertedCurrency(r) : null;
  return r?.schema === 'g8l125-gacha-receipt/1' && r.operation === 'GACHA_DRAW' &&
    r.status === 'CONFIRMED' && r.outcome === 'CONFIRMED' && r.reason === 'OK' && r.mutated === true &&
    r.requestId === r.commandId && uint(r.accountId, 1) && uint(r.charId, 1) && uint(r.resultingRevision) &&
    ['refine','head_top_a','head_top_b','head_mid','head_low','multi','garment'].includes(p?.machineId) &&
    [1,10].includes(n) && p.poolVersion === GACHA_POLICY.poolVersion &&
    uint(p.inventoryGeneration, 1) && r.inventoryGenerationBefore === p.inventoryGeneration &&
    uint(r.inventoryGenerationAfter, 1) && r.inventoryGenerationAfter === r.inventoryGenerationBefore + 1 &&
    r.currencyItemId === 60000 && uint(r.currencySpent, 1) && uint(r.currencyBefore) && uint(r.currencyAfter) &&
    converted !== null && r.currencyDelta < 0 && r.currencyDelta === converted - r.currencySpent && r.currencyAfter - r.currencyBefore === r.currencyDelta &&
    r.currencyBefore >= r.currencySpent &&
    uint(r.weekStartUtc) && uint(r.weeklyCountBefore) && uint(r.weeklyCountAfter) &&
    r.weeklyCountAfter === r.weeklyCountBefore + (p.machineId === 'refine' ? n : 0) &&
    Array.isArray(r.prices) && r.prices.length === n && r.prices.every(v => uint(v, 1)) &&
    r.prices.reduce((a,b) => a+b, 0) === r.currencySpent &&
    Array.isArray(r.rewards) && r.rewards.length === n && registeredFits(r.rewards) && r.rewards.every(v => uint(v?.itemId, 1) &&
      v.itemId !== 60000 && uint(v.amount, 1) && typeof v.tier === 'string' && v.tier.length > 0);
}
// The final receipt must agree with the refreshed Native inventory, including
// changes to existing stacks and new exact slot identities. No local reward roll.
export function gachaDrawReadback(r, before, snapshot) {
  if (!validGachaDrawReceipt(r) || !snapshot?.consistent || snapshot.accountId !== r.accountId ||
      snapshot.charId !== r.charId || snapshot.revision !== r.resultingRevision ||
      snapshot.inventoryGeneration !== r.inventoryGenerationAfter || !validInventory(before) ||
      !validInventory(snapshot.inventory) || walletBalance(before) !== r.currencyBefore ||
      walletBalance(snapshot.inventory) !== r.currencyAfter) return false;
  const remaining = snapshot.inventory.filter(row => !plainCurrency(row)).map(row => ({ ...row }));
  for (const row of before.filter(row => !plainCurrency(row))) {
    const next = remaining.find(v => v.inventoryIndex === row.inventoryIndex && stable(v.itemIdentity, row.itemIdentity));
    if (!next || next.amount < row.amount) return false;
    next.amount -= row.amount;
  }
  const added = new Map(), rewards = new Map();
  for (const row of remaining) if (row.amount) added.set(row.itemId, (added.get(row.itemId) || 0) + row.amount);
  for (const v of r.rewards) if (!v.currency && !v.registered) rewards.set(v.itemId, (rewards.get(v.itemId) || 0) + v.amount);
  return added.size === rewards.size && [...rewards].every(([id, amount]) => added.get(id) === amount);
}
export function createGachaClient({ request = stateFetch, storage = sessionStorage, newId = () => crypto.randomUUID(), redeemRate = () => null, abandon = abandonCommand } = {}) {
  const key = 'ghost-island.gacha.pending.v1';
  const read = () => { try { return JSON.parse(storage.getItem(key) || 'null'); } catch { return null; } };
  let pending = read();
  const keep = (value) => { pending = value; storage.setItem(key, JSON.stringify(value)); };
  return {
    get pending() { return pending; },
    async submit(operation, entry, payload, options = {}) {
      if (pending?.uncertain) throw Error('GACHA_RESULT_UNKNOWN');
      if (pending && (pending.charId !== entry?.charId || pending.operation !== operation)) throw Error('GACHA_COMMAND_PENDING');
      if (pending && !stable(payload, Object.fromEntries(Object.entries(pending.body)
        .filter(([k]) => !['commandId', 'expectedRevision'].includes(k))))) throw Error('GACHA_COMMAND_PENDING');
      if (!pending) {
        if (!entry?.available || entry.native?.admission?.['service_gacha_' + operation] !== true)
          throw Error('GACHA_DISABLED');
        if (operation === 'draw' && !validInventory(entry.native.inventory)) throw Error('GACHA_INVENTORY_STALE');
        keep({ charId: entry.charId, operation, ...(operation === 'draw' ? { inventoryBefore: entry.native.inventory } : {}), body: {
          commandId: newId(), expectedRevision: entry.native.revision, ...payload,
        } });
      }
      // Retrying always sends the stored body, including its original revision.
      return requestCommandJson(request, '/api/gacha/' + pending.operation, { ...options, method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(pending.body) });
    },
    async readback(charId, options = {}) {
      if (!pending) return null;
      if (pending.charId !== charId) throw Error('GACHA_COMMAND_PENDING');
      const intent = pending;
      try { return await readJson(request, '/api/gacha/commands/' + intent.body.commandId, options); }
      catch (error) {
        // A not-found alone cannot prove that the original POST will never arrive, so the id is closed at the server (command-abandon.mjs, INSERT IGNORE on
        // the command's primary key): closed = that POST can never be taken any more; the POST was first = its own row comes back. No answer = kept.
        // An id known to have been taken (uncertain) is not closed.
        if (error.status !== 404 || error.message !== 'command_not_found' || intent.uncertain) throw error;
        const command = await abandon(charId, intent.body.commandId, options).catch(() => null);
        if (!command) throw error;
        return { command };
      }
    },
    // G8L-211 W2-B (rule A1): only status + reasonCode classify; a draw intent's receipt says outcome UNCERTAIN while it is
    // still GACHA_EXECUTING (PROGRESS), which is not an unknown result.
    isUncertain(command) {
      const uncertain = !!pending && commandOutcome(command) === 'UNCERTAIN' && command.commandId === pending.body.commandId;
      if (uncertain) keep({ ...pending, uncertain: true });
      return uncertain;
    },
    // UNKNOWN_CLOSED (指令結果推送合約 v0.4 §1.1): the original command is closed with an unknown result; nothing is resent
    // and the page reads the current balance. The pending id is released so the player can act again.
    closeUnknown(command) {
      if (!pending || command?.commandId !== pending.body.commandId || commandOutcome(command) !== 'UNKNOWN_CLOSED') return false;
      storage.removeItem(key); pending = null; return true;
    },
    expirePending() { if (pending) keep({ ...pending, expired: true }); },
    settle(command, accountId, snapshot = null, {terminalOnly = false} = {}) {
      if (pending && isNotDelivered(command, {commandId: pending.body.commandId, charId: pending.charId})) {
        storage.removeItem(key); pending = null; return true;
      }
      const r = command?.receipt;
      if (!pending || command.commandId !== pending.body.commandId || command.charId !== pending.charId ||
          command.expectedRevision !== pending.body.expectedRevision || r?.commandId !== command.commandId ||
          r.charId !== command.charId || r.accountId !== accountId || r.resultingRevision !== command.resultingRevision ||
          r.operation !== 'GACHA_' + pending.operation.toUpperCase() || !stable(r.request, Object.fromEntries(
            Object.entries(pending.body).filter(([k]) => !['commandId', 'expectedRevision'].includes(k))))) return false;
      // UNCERTAIN ranks below either terminal outcome, including a valid refusal.
      // Timeout cancellation still has an exact zero-effect receipt shape; removing
      // the old uncertainty guard must not weaken that validation.
      if (pending.operation === 'draw' && r.reason === 'GACHA_CHAR_TIMEOUT' &&
          (r.requestId !== command.commandId || r.currencyBefore !== null || r.currencyAfter !== null ||
           r.inventoryGenerationAfter !== null || !Array.isArray(r.prices) || r.prices.length !== 0 ||
           !Array.isArray(r.rewards) || r.rewards.length !== 0)) return false;
      // REJECTED and CONFIRMED are terminal. ACCEPTED/UNCERTAIN stays pending (see isUncertain);
      // never retry or refund it from the browser.
      const x = r.redeem, body = pending.body;
      const exactSource = !!x && pending.operation === 'redeem' && x.source === body.source && x.itemId === body.itemId && x.amount === body.amount &&
        x.sourceIndex === body[body.source === 'storage' ? 'storageIndex' : 'inventoryIndex'] &&
        stable(x.itemIdentity, body.itemIdentity) && x.inventoryGenerationBefore === body.inventoryGeneration &&
        (body.source !== 'storage' || x.storageGenerationBefore === body.storageGeneration);
      // Late settlement closes only the original intent from its validated Native receipt.
      // It does not synthesize a wallet/inventory projection or require an obsolete exact snapshot.
      const redeemReceipt = r.outcome === 'CONFIRMED' && r.reason === 'OK' && r.mutated === true && exactSource &&
        uint(body.amount, 1) && body.amount <= GACHA_POLICY.maxCards && validItemIdentity(body.itemIdentity) &&
        body.itemIdentity.itemId === body.itemId && uint(r.currencyBefore) && uint(r.currencyAfter) &&
        uint(r.currencyDelta, 1) && r.currencyAfter - r.currencyBefore === r.currencyDelta &&
        redeemRate(body.itemId) * body.amount === r.currencyDelta &&
        uint(x.sourceAmountBefore, body.amount) && x.sourceAmountAfter === x.sourceAmountBefore - body.amount &&
        uint(r.inventoryGenerationAfter, 1) && r.inventoryGenerationAfter !== body.inventoryGeneration &&
        (body.source === 'storage' ? uint(x.storageGenerationAfter, 1) && x.storageGenerationAfter === body.storageGeneration + 1
          : x.storageGenerationBefore === null && x.storageGenerationAfter === null) &&
        Array.isArray(r.picklog) && r.picklog.length === 2 && r.picklog[0]?.itemId === body.itemId &&
        r.picklog[0].amount === -body.amount && r.picklog[0].type === 'N' &&
        r.picklog[1]?.itemId === GACHA_POLICY.currencyItemId && r.picklog[1].amount === r.currencyDelta && r.picklog[1].type === 'N';
      const ok = command.status === 'REJECTED'
        ? r.status === 'REJECTED' && r.outcome === 'REJECTED' && r.mutated === false && r.currencyDelta === 0
        : command.status === 'CONFIRMED' && r.status === 'CONFIRMED' && (pending.operation === 'draw'
          ? terminalOnly ? validGachaDrawReceipt(r) : gachaDrawReadback(r, pending.inventoryBefore, snapshot)
          : body.items ? validGachaBatchReceipt(r) : terminalOnly ? redeemReceipt : r.outcome === 'CONFIRMED' && r.mutated === true && r.currencyDelta > 0 && exactSource && gachaRedeemReadback(r, snapshot));
      const reasonMatches = command.status === 'CONFIRMED' && r.reason === 'OK'
        ? command.reasonCode === null || command.reasonCode === 'OK' : command.reasonCode === r.reason;
      if (!ok || r.schema !== 'g8l125-gacha-receipt/1' || !reasonMatches || !command.confirmedAt ||
          terminalOnly && (r.requestId !== command.commandId || !uint(r.accountId, 1) || !uint(r.charId, 1) || !uint(r.resultingRevision) ||
            r.currencyItemId !== GACHA_POLICY.currencyItemId || !Array.isArray(r.prices) || !Array.isArray(r.rewards) ||
            (pending.operation !== 'draw' || command.status === 'REJECTED') && (r.prices.length !== 0 || r.rewards.length !== 0))) return false;
      storage.removeItem(key); pending = null; return true;
    },
  };
}

// G8L-211 W2 fix3 (整合預演 r2 §1): the gacha page's World Tree gate follows this page's own push (SUB full, map delta,
// position). The /api/gacha entry (read once on load, or after the player's own action) carries the Native quote; whether the
// character is on the World Tree is the pushed map once one arrived, so a pushed arrival opens the page at once. When the entry
// in hand was read off the World Tree (it has no quote), that arrival triggers one entry read: no timer, no retry, no repeat.
export const GACHA_HUB_MAP = 'g8l_hub';

export function createGachaHub({ read, changed = () => {}, note = console.warn }) {
  let pushedMap = null, entry = null, arrival = 0, readFor = 0, recovery = null, inflight = null, again = false;
  // null: nothing known yet (the load read is still on its way).
  const onHub = () => pushedMap !== null ? pushedMap === GACHA_HUB_MAP : entry ? entry.onHub === true : null;
  const readEntry = (fresh = false) => {
    if (inflight) return inflight;
    const generation = arrival;
    recovery = 'reading';
    inflight = Promise.resolve().then(() => read({ fresh })).then(() => {
      if (generation === arrival && onHub() === true) recovery = entry?.onHub === true ? null : 'error';
    }, () => { if (generation === arrival && onHub() === true) recovery = 'error'; }).finally(() => {
      // A later arrival may have shared this old read. Do not retry it automatically,
      // but always give that unserved arrival an explicit manual recovery exit.
      if (generation !== arrival && onHub() === true && entry?.onHub !== true) recovery = 'error';
      inflight = null; changed();
      // Hints that came in while this read was on its way may postdate it: they share exactly one follow-up read (no timer).
      if (again) { again = false; if (onHub() === true) void readEntry(true); }
    });
    changed();
    return inflight;
  };
  const sync = () => {
    if (onHub() !== true || !entry || entry.onHub === true || readFor === arrival) return;
    readFor = arrival;
    void readEntry();
  };
  return {
    onHub,
    entry: () => entry,
    recovery: () => onHub() !== false ? recovery : null,
    // Initial/tab entry reads share the same manual error exit as the arrival read.
    readFailed() { recovery = 'error'; changed(); },
    // The server pushes the entry itself (gacha-push.mjs); this is for the one case it says no usable content is coming (`reason`, noted).
    // One entry read while the page is on the World Tree; off the World Tree the arrival read covers it. Calls during a read share one
    // follow-up read. Nothing is scheduled by time and a failed read is not retried (manual button).
    hinted(reason) {
      if (onHub() !== true) return;
      note('GACHA_REREAD ' + reason);
      if (inflight) { again = true; return; }
      void readEntry(true);
    },
    // One read per deliberate click, never an automatic retry; concurrent clicks share the in-flight request.
    retryEntry: () => recovery === 'error' && onHub() !== false ? readEntry() : inflight ?? Promise.resolve(),
    // Every /api/gacha entry the page takes (its caller renders); a pushed map that flips the gate renders through changed.
    adopt(next) { entry = next ?? null; if (entry?.onHub === true) recovery = null; sync(); },
    pushed(map) {
      if (typeof map !== 'string' || !map) return;
      const was = onHub();
      if (map === GACHA_HUB_MAP && pushedMap !== GACHA_HUB_MAP) arrival += 1;
      pushedMap = map;
      if (onHub() === false) recovery = null;
      sync();
      if (was !== onHub()) changed();
    },
  };
}

// Waits for something the push brings: ends when `done` holds, at the deadline or with the view. One wait at a time; wake() after each change it may be waiting for.
export function createPushWait({results, wait, connected, timeoutMs = 6000}) { // past the server's own 5 s deadline for a promised content (gacha-push.mjs NOT_DELIVERED)
  let check = null;
  return {
    wake: () => check?.(),
    async until(done, command, signal) {
      const bus = results();
      if (!connected() || !bus?.waitJoin || !Number.isSafeInteger(command.resultingRevision) || done()) return;
      const waiting = new AbortController(), end = () => waiting.abort();
      signal.addEventListener('abort', end, {once: true}); check = () => { if (done()) end(); };
      try { await wait(bus, command.commandId, done, {charId: command.charId, timeoutMs, onDeadline: end, signal: waiting.signal}); }
      finally { check = null; signal.removeEventListener('abort', end); }
    },
    // The content a page opened ahead of: waiting(true) now, waiting(false) once it is here or the deadline passed.
    first(done, command, waiting) {
      waiting(true);
      void this.until(done, {...command, resultingRevision: 0}, new AbortController().signal).finally(() => waiting(false));
    },
  };
}

// Native full/delta owns the live balance; the entry snapshot only fills the initial gap.
export function createWalletView({live, entry, coins, coin, current, missing = () => '待同步', documentImpl = document}) {
  let pushedWallet;
  const render = () => {
    const balance = live ? pushedWallet ?? entry()?.native?.wallet?.balance : coins();
    const text = documentImpl.createElement('span');
    text.textContent = Number.isSafeInteger(balance) ? balance.toLocaleString() : missing();
    const nodes = [text], icon = live ? entry()?.native?.wallet?.icon || coin : coin;
    if (typeof icon === 'string') {
      const image = documentImpl.createElement('img'); image.src = icon; image.alt = ''; nodes.unshift(image);
    }
    documentImpl.querySelector('#wallet').replaceChildren(...nodes);
  };
  const apply = pushed => {
    if (!current() || pushed.character?.charId !== entry()?.charId || !Number.isSafeInteger(pushed.derived?.wallet)) return;
    if (pushedWallet === pushed.derived.wallet) return;
    pushedWallet = pushed.derived.wallet;
    render();
  };
  return {render, apply};
}

// The preview page's cards (LIVE has the character's own).
export const CARDS = [
  {key: 'Fabre_Card', id: 4002, name: '綠棉蟲卡片', pool: 'NORMAL', own: 6}, {key: 'Chonchon_Card', id: 4009, name: '蒼蠅卡片', pool: 'NORMAL', own: 4},
  {key: 'Drops_Card', id: 4004, name: '土波利卡片', pool: 'NORMAL', own: 3}, {key: 'Poring_Card', id: 4001, name: '波利卡片', pool: 'NORMAL', own: 9},
  {key: 'Lunatic_Card', id: 4006, name: '瘋兔卡片', pool: 'NORMAL', own: 5}, {key: 'Condor_Card', id: 4015, name: '禿鷹卡片', pool: 'NORMAL', own: 2},
  {key: 'Hornet_Card', id: 4019, name: '蜂兵卡片', pool: 'NORMAL', own: 3}, {key: 'Creamy_Card', id: 4040, name: '克瑞米卡片', pool: 'NORMAL', own: 1},
  {key: 'Kukre_Card', id: 4027, name: '庫克雷卡片', pool: 'NORMAL', own: 2}, {key: 'Hydra_Card', id: 4035, name: '海葵卡片', pool: 'NORMAL', own: 1},
  {key: 'Thief_Bug_Card', id: 4016, name: '盜蟲卡片', pool: 'NORMAL', own: 7}, {key: 'Mandragora_Card', id: 4030, name: '曼陀羅卡片', pool: 'NORMAL', own: 2},
  {key: 'Ghostring_Card', id: 4047, name: '幽靈波利卡片', pool: 'BOSS', own: 1}, {key: 'Angeling_Card', id: 4054, name: '天使波利卡片', pool: 'BOSS', own: 1},
];

// G8L-289 P0: the two dialogs of the quick exchange, in the exchange page's own dialog look (styles.css .iosx-*). host = the .iosx element.
function redeemDialog({ document, host }, className, role) {
  const make = (tag, cls, text) => { const n = document.createElement(tag); if (cls) n.className = cls; if (text != null) n.textContent = text; return n; };
  const button = (text, cls, click) => { const b = make('button', cls, text); b.type = 'button'; b.onclick = click; return b; };
  const ov = make('div', 'iosx-ov'), box = make('div', className), main = host.querySelector('.iosx-main');
  ov.setAttribute('role', role); ov.setAttribute('aria-modal', 'true');
  const esc = e => { if (!ov.isConnected) document.removeEventListener('keydown', esc, true); else if (e.key === 'Escape') { e.preventDefault(); e.stopPropagation(); close(); } };
  const close = () => { document.removeEventListener('keydown', esc, true); ov.remove(); if (main) main.inert = false; };
  document.addEventListener('keydown', esc, true);
  if (main) main.inert = true;
  ov.append(box); host.append(ov);
  return { make, button, box, close };
}
const PRECIOUS = { BOSS: 'BOSS 卡', MVP: 'MVP 卡' };
// BOSS / MVP cards are asked about once more, in red (使用者 12/30). Without any, it goes straight on.
export function confirmPreciousRedeem(page, picks, onYes, { now = () => performance.now() } = {}) {
  const precious = picks.filter(p => PRECIOUS[p.tier]).sort((a, b) => a.tier === b.tier ? 0 : a.tier === 'MVP' ? -1 : 1);
  if (!precious.length) { onYes(); return null; }
  const { make, button, box, close } = redeemDialog(page, 'iosx-alert iosx-danger', 'alertdialog');
  const count = tier => precious.filter(p => p.tier === tier).reduce((n, p) => n + p.amount, 0);
  const total = ['MVP', 'BOSS'].filter(count).map(t => count(t) + ' 張 ' + PRECIOUS[t]).join('、');
  const list = make('ul', 'iosx-confirm-list');
  for (const p of precious) { const li = make('li', 'tier-' + p.tier.toLowerCase()); li.append(make('span', 'n', p.name), make('span', 's', PRECIOUS[p.tier]), make('b', '', '×' + p.amount)); list.append(li); }
  const opened = now(); // a second tap on the button before this one must not land here (styles.css shows the same 1.5 s)
  const no = button('不要換', '', close), yes = button('確定換掉', 'danger', () => { if (now() - opened < 1500) return; close(); onYes(); });
  const buttons = make('div', 'iosx-alert-btns'); buttons.append(no, yes);
  box.append(make('div', 'iosx-danger-mark', '!'), make('h3', '', '你要換掉珍貴的卡片'), make('p', 'iosx-danger-sum', total), make('p', '', '換掉以後拿不回來。'), list, buttons);
  no.focus?.();
  return { yes, no };
}
const BATCH_KINDS = [['NORMAL', '一般卡（背包＋倉庫）'], ['COSTUME', '重複時裝']]; // BOSS/MVP 卡不進快速兌換（使用者 2026-12-31）
export function openRedeemQuick(page, rows, { onConfirm, now } = {}) {
  const { make, button, box, close } = redeemDialog(page, 'iosx-sheet iosx-quick-sheet', 'dialog');
  const chosen = new Set(['NORMAL']); let keep = 1; // 使用者 12/30: normal cards only, one of each stays
  const plan = tiers => gachaBatchPlan(rows, tiers, keep);
  const kinds = make('div', 'iosx-kinds'), step = make('div', 'iosx-step'), sum = make('p', 'iosx-quick-sum'), go = button('兌換', 'iosx-done', () => {
    const picked = plan(chosen); if (!picked.cards) return;
    close(); confirmPreciousRedeem(page, picked.picks, () => onConfirm(picked), now ? { now } : {});
  });
  const draw = () => {
    kinds.replaceChildren(...BATCH_KINDS.map(([tier, label]) => {
      const { cards, coins } = plan(new Set([tier])), b = button('', 'iosx-kind tier-' + tier.toLowerCase(), () => { if (chosen.has(tier)) chosen.delete(tier); else chosen.add(tier); draw(); });
      b.setAttribute('aria-pressed', String(chosen.has(tier) && cards > 0)); b.disabled = !cards;
      b.append(make('span', 'n', label), make('span', 'c', cards ? cards + ' 張 → ' + coins : '沒有可換的')); return b;
    }));
    const minus = button('−', '', () => { keep = Math.max(0, keep - 1); draw(); }), plus = button('+', '', () => { keep = Math.min(99, keep + 1); draw(); });
    minus.disabled = keep === 0; minus.setAttribute('aria-label', '少留一張'); plus.setAttribute('aria-label', '多留一張');
    step.replaceChildren(minus, make('b', '', String(keep)), plus);
    const picked = plan(chosen); go.disabled = !picked.cards;
    sum.textContent = picked.cards ? '共 ' + picked.cards + ' 張，換 ' + picked.coins + ' 個轉蛋貨幣' : '沒有選到可以換的東西';
  };
  const keepRow = make('div', 'iosx-keep'); keepRow.append(make('span', '', '每種留幾張'), step);
  const buttons = make('div', 'iosx-alert-btns'); buttons.append(button('取消', '', close), go);
  box.append(make('div', 'iosx-sheet-t', '快速換代幣'), kinds, keepRow, make('p', 'iosx-quick-note', '只換背包與倉庫的一般卡，BOSS／MVP 卡不會被快速換掉，要換請手動選取。上鎖、裝備中、附魔過的不會換。時裝每種至少留 1 件。'), sum, buttons);
  draw(); go.focus?.();
  return { plan: () => plan(chosen) };
}
