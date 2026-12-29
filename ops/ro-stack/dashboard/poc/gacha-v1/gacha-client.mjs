// Keep the original UUID and payload through network timeouts and page reloads.
// HTTP 202 is queue acknowledgement; only Native final status is displayed.
import { validItemIdentity, sameIdentity } from '../../kafra-contract.mjs';
import {stateFetch} from '../../state-write.mjs';
import { commandOutcome, isNotDelivered } from '../../command-outcome.mjs';
import { readJson } from '../../http-read.mjs';
import { abandonCommand, requestCommandJson } from '../../command-post.mjs';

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
const stable = (a, b) => sameIdentity(a, b);
const uint = (n, min = 0) => Number.isSafeInteger(n) && n >= min;
const validInventory = rows => Array.isArray(rows) && new Set(rows.map(r => r?.inventoryIndex)).size === rows.length &&
  rows.every(r => uint(r?.inventoryIndex) && uint(r.amount, 1) && validItemIdentity(r.itemIdentity) && r.itemId === r.itemIdentity.itemId);
const plainCurrency = row => row.itemId === 60000 && row.itemIdentity.bound === 0 && row.itemIdentity.expireTime === 0 &&
  row.itemIdentity.equip === 0 && row.itemIdentity.equipSwitch === 0;
const walletBalance = rows => rows.filter(plainCurrency).reduce((n, r) => n + r.amount, 0);

export function validGachaDrawReceipt(r) {
  const p = r?.request, n = p?.drawCount;
  return r?.schema === 'g8l125-gacha-receipt/1' && r.operation === 'GACHA_DRAW' &&
    r.status === 'CONFIRMED' && r.outcome === 'CONFIRMED' && r.reason === 'OK' && r.mutated === true &&
    r.requestId === r.commandId && uint(r.accountId, 1) && uint(r.charId, 1) && uint(r.resultingRevision) &&
    ['refine','head_top_a','head_top_b','head_mid','head_low','multi','garment'].includes(p?.machineId) &&
    [1,10].includes(n) && p.poolVersion === GACHA_POLICY.poolVersion &&
    uint(p.inventoryGeneration, 1) && r.inventoryGenerationBefore === p.inventoryGeneration &&
    uint(r.inventoryGenerationAfter, 1) && r.inventoryGenerationAfter === r.inventoryGenerationBefore + 1 &&
    r.currencyItemId === 60000 && uint(r.currencySpent, 1) && uint(r.currencyBefore) && uint(r.currencyAfter) &&
    r.currencyBefore - r.currencyAfter === r.currencySpent && r.currencyDelta === -r.currencySpent &&
    uint(r.weekStartUtc) && uint(r.weeklyCountBefore) && uint(r.weeklyCountAfter) &&
    r.weeklyCountAfter === r.weeklyCountBefore + (p.machineId === 'refine' ? n : 0) &&
    Array.isArray(r.prices) && r.prices.length === n && r.prices.every(v => uint(v, 1)) &&
    r.prices.reduce((a,b) => a+b, 0) === r.currencySpent &&
    Array.isArray(r.rewards) && r.rewards.length === n && r.rewards.every(v => uint(v?.itemId, 1) &&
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
  for (const v of r.rewards) rewards.set(v.itemId, (rewards.get(v.itemId) || 0) + v.amount);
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
          : terminalOnly ? redeemReceipt : r.outcome === 'CONFIRMED' && r.mutated === true && r.currencyDelta > 0 && exactSource && gachaRedeemReadback(r, snapshot));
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
