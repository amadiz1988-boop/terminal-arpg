import { merchantCommandPayload, merchantSellPayload, merchantBuyPayload, merchantCatalogIdentity, parseMerchantReceipt } from './merchant-contract.mjs';
import { followCommand, commandResults, commandOutcome } from './command-wait.mjs';
import { COMMAND_OUTCOME_TEXT, isNotDelivered } from './command-outcome.mjs';
import {stateFetch} from './state-write.mjs';
import {readResponseJson, requestResponseJson} from './http-read.mjs';
import {requestCommandResponseJson, commandAdmissionRefused, refusalReason} from './command-post.mjs';

// Capture the parent's writer independently of the HTTP helper's shorter lifetime.
function captureOwner() {
  const writer = globalThis.stateWriter, token = writer?.token();
  return () => globalThis.stateWriter === writer && writer?.token() === token && writer?.isCurrent?.() !== false;
}
const pendingKey = (charId) => `merchant-pending-${charId}`;

async function requestJson(path, {commandPost = false, ...options} = {}) {
  // Reads/ordinary writes stay one-shot; only command acceptance opts into bounded same-ID resends.
  if (String(options?.method ?? 'GET').toUpperCase() === 'GET') {
    try {
      const {response, data} = await readResponseJson(async (url, init) => {
        const response = await stateFetch(url, init);
        return {ok: response.ok, status: response.status, json: () => response.json().catch(() => ({}))};
      }, path, {credentials: 'same-origin', ...options});
      if (!response.ok) throw Object.assign(Error(data.error || `HTTP ${response.status}`), {status: response.status});
      return data;
    } catch (error) {
      if (error.code === 'READ_TIMEOUT') error.message = '讀取逾時，請手動重新讀取';
      throw error;
    }
  }
  const {response, data: body, acceptanceUnknown} = await (commandPost ? requestCommandResponseJson : requestResponseJson)(async (url, init) => {
    const response = await stateFetch(url, init);
    return {ok: response.ok, status: response.status, json: () => commandPost ? response.json() : response.json().catch(() => ({}))};
  }, path, {credentials: 'same-origin', ...options});
  if (!response.ok) {
    const error = new Error(body.error || `HTTP ${response.status}`);
    error.status = response.status; error.code = body.code ?? body.error; error.data = body; error.acceptanceUnknown = acceptanceUnknown;
    throw error;
  }
  return body;
}

export class MerchantController {
  constructor({ request = requestJson, results = commandResults(), storage = sessionStorage,
    newId = () => crypto.randomUUID(), update = () => {} } = {}) {
    this.request = request;
    this.results = results;
    this.storage = storage;
    this.newId = newId;
    this.update = update;
    this.snapshot = null;
    this.pending = null;
    this.busy = false;
    this.state = 'IDLE';
    this.detail = null;
    this.category = 'popular';
    this.cache = new Map();
    this.inflight = new Map();
    this.scopeKey = null;
    this.identity = null;
    this.lifecycle = 0; this.waitAbort = new AbortController(); this.checking = false;
    this.selection = 0;
    this.stateRequest = 0;
    this.categoryLoading = false;
    this.categoryError = null;
    this.stateLoading = false;
  }

  emit(state, snapshot, detail = null) {
    this.state = state;
    this.detail = detail;
    this.update(state, snapshot, detail);
  }

  detach() {
    this.lifecycle++; this.waitAbort.abort(); this.waitAbort = new AbortController(); this.busy = false; this.checking = false; this.selection++; this.stateRequest++;
    this.inflight.clear(); this.categoryLoading = false; this.stateLoading = false;
  }

  reset() {
    this.detach(); this.cache.clear(); this.scopeKey = null; this.identity = null;
    this.snapshot = null; this.pending = null; this.category = 'popular';
    this.categoryError = null; this.state = 'IDLE'; this.detail = null;
    this.emit('IDLE', null);
  }

  applyState(snapshot) {
    const identity = merchantCatalogIdentity(snapshot);
    const scopeKey = identity ? `${identity}:${snapshot.contentVersion}` : null;
    if (identity !== this.identity) this.category = 'popular';
    if (!scopeKey || scopeKey !== this.scopeKey) {
      this.cache.clear(); this.inflight.clear();
    }
    this.identity = identity; this.scopeKey = scopeKey;
    this.snapshot = { ...snapshot, category: this.category,
      shops: (snapshot.shops ?? []).map(shop => ({ ...shop,
        buy: this.cache.get(`${scopeKey}:${this.category}`) ?? [] })) };
    return this.snapshot;
  }

  applyInventory(state) {
    const snapshot = this.snapshot, generation = state?.inventoryGeneration;
    const revision = state?.automationNative?.revision;
    if (!snapshot?.consistent || state?.character?.charId !== snapshot.charId ||
        !Number.isSafeInteger(generation) || generation < snapshot.inventoryGeneration ||
        !Number.isSafeInteger(revision) || revision < snapshot.revision ||
        !Array.isArray(state.inventory) || state.inventory.some(item => item.inventoryGeneration !== generation)) return false;
    const slots = new Map(state.inventory.map(item => [item.inventoryIndex, item]));
    // Retain Native quotes only for the same slot/item; amounts and generations come from the push.
    this.snapshot = { ...snapshot, inventory: state.inventory, inventoryGeneration: generation, revision,
      ...(Number.isSafeInteger(state.character.zeny) ? {zeny: state.character.zeny} : {}),
      shops: snapshot.shops.map(shop => ({ ...shop, sell: shop.sell.flatMap(row => {
        const item = slots.get(row.inventoryIndex);
        return item?.itemId === row.itemId && item.amount > 0
          ? [{ ...row, amount: item.amount, inventoryGeneration: generation }] : [];
      }) })) };
    this.emit(this.state, this.snapshot, this.detail);
    return true;
  }

  async refresh({ category = this.category } = {}) {
    const owner = captureOwner(), life = this.lifecycle, ticket = ++this.stateRequest;
    this.stateLoading = true; this.emit(this.state, this.snapshot, this.detail);
    try {
      const snapshot = await this.request('/api/merchant?view=state', {signal: this.waitAbort.signal});
      if (!owner() || life !== this.lifecycle || ticket !== this.stateRequest) return this.snapshot;
      // Never let an older read reverse an already authoritative receipt readback.
      if (merchantCatalogIdentity(snapshot) === this.identity && snapshot.revision < this.snapshot?.revision)
        return this.snapshot;
      this.applyState(snapshot);
      if (this.scopeKey) await this.selectCategory(this.category === 'popular' ? this.category : category);
    } catch (error) {
      if (!owner() || life !== this.lifecycle || ticket !== this.stateRequest) return this.snapshot;
      this.categoryError = error.message;
      // An unavailable fresh read cannot authorize trades from remembered rows.
      this.applyState({ ...this.snapshot, consistent: false, available: false, shops: [], reason: error.message });
      throw error;
    } finally {
      if (life === this.lifecycle && owner() && ticket === this.stateRequest) {
        this.stateLoading = false; this.emit(this.state, this.snapshot, this.detail);
      }
    }
    return this.snapshot;
  }

  async selectCategory(category) {
    if (!this.scopeKey || !this.snapshot.categories?.some(c => c.id === category)) return false;
    const owner = captureOwner(), life = this.lifecycle, scopeKey = this.scopeKey, ticket = ++this.selection;
    this.category = category; this.categoryError = null;
    const key = `${scopeKey}:${category}`;
    this.snapshot = { ...this.snapshot, category, shops: this.snapshot.shops.map(shop => ({
      ...shop, buy: this.cache.get(key) ?? [],
    })) };
    this.categoryLoading = !this.cache.has(key);
    this.emit(this.state, this.snapshot, this.detail);
    if (this.cache.has(key)) return true;
    const current = () => life === this.lifecycle && owner() && scopeKey === this.scopeKey;
    let request = this.inflight.get(key);
    if (!request) {
      const scope = this.snapshot.catalogScope;
      const params = new URLSearchParams({ category, npcName: scope.npcName, targetMap: scope.targetMap });
      request = this.request(`/api/merchant?${params}`, {signal: this.waitAbort.signal}).then(snapshot => {
        if (!current()) return null;
        if (`${merchantCatalogIdentity(snapshot)}:${snapshot.contentVersion}` !== scopeKey || snapshot.category !== category) {
          // A changed catalog must be checked again before a new category can be admitted.
          this.applyState({ ...snapshot, consistent: false, available: false, shops: [], reason: 'MERCHANT_CATALOG_CHANGED' });
          throw Error('MERCHANT_CATALOG_CHANGED');
        }
        const rows = snapshot.shops[0].buy;
        if (rows.some(row => row.category !== category)) throw Error('MERCHANT_CATEGORY_INVALID');
        this.cache.set(key, rows);
        // A category request may also carry a fresher Native revision/state.
        if (snapshot.revision >= this.snapshot.revision) this.applyState(snapshot);
        return rows;
      });
      this.inflight.set(key, request);
    }
    try {
      const rows = await request;
      if (!rows || !current() || ticket !== this.selection) return false;
      this.snapshot = { ...this.snapshot, category, shops: this.snapshot.shops.map(shop => ({ ...shop, buy: rows })) };
      return true;
    } catch (error) {
      if (life === this.lifecycle && owner() && ticket === this.selection) this.categoryError = error.message;
      return false;
    } finally {
      if (owner() && this.inflight.get(key) === request) this.inflight.delete(key);
      if (life === this.lifecycle && owner() && ticket === this.selection) {
        this.categoryLoading = false; this.emit(this.state, this.snapshot, this.detail);
      }
    }
  }

  async resume(verifiedSnapshot = null) {
    if (verifiedSnapshot !== null &&
        (verifiedSnapshot.consistent !== true ||
         !Number.isSafeInteger(verifiedSnapshot.charId) || verifiedSnapshot.charId <= 0 ||
         verifiedSnapshot.charId !== this.snapshot?.charId))
      throw new Error('MERCHANT_SNAPSHOT_STALE');
    const owner = captureOwner(), life = this.lifecycle;
    if (verifiedSnapshot !== null) {
      // G106 has already validated this state readback. Fetch only popular offers.
      this.stateLoading = true;
      this.applyState(verifiedSnapshot);
      try {
        if (this.scopeKey) await this.selectCategory('popular');
      } finally {
        if (life === this.lifecycle && owner()) {
          this.stateLoading = false; this.emit('IDLE', this.snapshot);
        }
      }
    } else await this.refresh({ category: 'popular' });
    const snapshot = this.snapshot;
    if (!owner() || life !== this.lifecycle || !snapshot) return;
    this.pending = null;
    const raw = this.storage.getItem(pendingKey(snapshot.charId));
    if (!raw) return;
    try {
      const pending = JSON.parse(raw);
      if (pending.charId !== snapshot.charId ||
          !/^[0-9a-f-]{36}$/i.test(pending.commandId) ||
          !['BUY', 'SELL'].includes(pending.operation)) throw new Error('invalid');
      this.pending = pending;
      await this.checkResult();
    } catch (error) {
      if (!owner() || life !== this.lifecycle) return;
      if (error.message === 'invalid') this.emit('UNCERTAIN', snapshot, '待確認的交易資料無效');
      else this.emit('UNCERTAIN', snapshot, error.message);
    }
  }

  // row: a row of the shop (to buy: of any category read so far), or [{row, quantity}, ...] sent as one command.
  async submit(shop, row, operation, quantity = 1) {
    if (this.busy || this.pending || this.stateLoading || this.categoryLoading || this.categoryError) return false;
    const snapshot = this.snapshot;
    const commandId = this.newId();
    const picks = Array.isArray(row) ? row : [{row, quantity}], wide = operation === 'BUY' && snapshot.shops.includes(shop) ? {...shop, buy: [...shop.buy, ...[...this.cache.values()].flat()]} : shop;
    const offered = wide === shop ? snapshot : {...snapshot, shops: [wide]};
    const payload = picks.length > 1 ? (operation === 'BUY' ? merchantBuyPayload : merchantSellPayload)(offered, wide, picks, commandId)
      : merchantCommandPayload(offered, wide, picks[0].row, operation, picks[0].quantity, commandId);
    this.stoppedAt = null;
    this.busy = true;
    const owner = captureOwner(), life = this.lifecycle, frame = globalThis.CommandTracking.scope(this.waitAbort.signal);
    const current = () => life === this.lifecycle && owner() && !frame.signal.aborted;
    this.pending = { charId: snapshot.charId, commandId, operation };
    const intent = this.pending;
    try {
      this.storage.setItem(pendingKey(snapshot.charId), JSON.stringify(intent));
      this.emit('SUBMITTING', snapshot);
      const observer = globalThis.CommandTracking.scope(this.waitAbort.signal);
      const transport = globalThis.CommandTracking.scope(this.waitAbort.signal);
      const owns = () => current() && !observer.signal.aborted && this.pending === intent;
      const following = this.results?.wait ? this.checkResult({...payload, charId: snapshot.charId, status: 'QUEUED'}, observer.signal, transport.abort) : null;
      const finished = following?.then(() => { if (!owns()) transport.abort(); observer.abort(); });
      const sending = (async () => {
        try {
          const posted = await this.request(`/api/ro/agents/${snapshot.charId}/ownership/commands`, {
            method: 'POST', headers: {'Content-Type': 'application/json'}, body: JSON.stringify(payload),
            signal: transport.signal, commandPost: true });
          if (!owns()) return;
          if (following) { if (posted?.command) this.results.deliver?.({command: posted.command}); await finished; }
          else await this.checkResult(posted?.command, observer.signal, transport.abort);
        } catch (error) {
          if (!owns()) return;
          if (transport.signal.aborted && (error?.name === 'AbortError' || error?.code === 'CANCELLED')) { if (finished) await finished; return; }
          if (commandAdmissionRefused(error)) {
            observer.abort(); this.storage.removeItem(pendingKey(snapshot.charId)); this.pending = null;
            this.emit('REJECTED', this.snapshot, refusalReason(error));
          } else this.emit('UNCERTAIN', this.snapshot, error.message);
        } finally { transport.abort(); if (!following) observer.abort(); }
      })();
      await (finished ? Promise.race([sending, finished]) : sending);
    } catch (error) { if (current() && this.pending === intent) this.emit('UNCERTAIN', this.snapshot, error.message); }
    finally {
      // W2 fix15 (整合預演 r3): same as Kafra: a finished or refused trade cleared its pending id; draw it again with busy off.
      if (current()) { this.busy = false; this.emit(this.state, this.snapshot, this.detail); }
      frame.abort();
    }
    return true;
  }

  // G8L-211: the POST response (or one explicit read), then pushed command rows.
  // A valid authoritative receipt completes the trade; projections never gate its terminal result.
  // W2-B: commandOutcome classifies rows; validate the raw receipt, commandId and operation here (C6).
  async checkResult(first = null, signal = this.waitAbort.signal, onTerminal = () => {}) {
    if (!this.pending || this.checking || this.busy && !this.snapshot) return;
    const owner = captureOwner(), life = this.lifecycle, current = () => life === this.lifecycle && owner() && !signal.aborted;
    this.checking = true;
    try {
    const { charId, commandId } = this.pending;
    if (first && first.commandId !== commandId) { this.emit('UNCERTAIN', this.snapshot, '伺服器回執尚未可核對'); return; }
    let command;
    const followed = await followCommand({first, results: this.results, commandId, timeoutMs: 20_000,
      signal, isCurrent: current,
      read: async () => (await this.request(`/api/ro/agents/${charId}/ownership/commands/${commandId}`, {signal: this.waitAbort.signal})).command,
      onDeadline: () => { if (current()) { this.busy = false; this.emit('CHECKING', this.snapshot); } },
      decide: row => {
        command = row;
        if (isNotDelivered(row, this.pending)) { onTerminal(); return 'stop'; }
        const outcome = commandOutcome(row);
        if (row.status !== 'ABANDONED' && row.commandId === commandId && row.action === (this.pending.operation === 'SELL' ? 'service_shop_sell' : 'service_shop_buy') &&
            ['CONFIRMED', 'REJECTED', 'UNKNOWN_CLOSED'].includes(outcome)) onTerminal();
        if (outcome === 'UNCERTAIN') { this.emit('UNCERTAIN', this.snapshot, COMMAND_OUTCOME_TEXT.UNCERTAIN); return 'wait'; }
        if (outcome === 'PENDING') { this.emit('WAITING_CONFIRMATION', this.snapshot); return 'wait'; }
        return 'stop';
      }});
    if (!current()) return;
    if (followed.verdict === 'timeout') { this.emit('UNCERTAIN', this.snapshot, '交易仍在處理中'); return; }
    const outcome = commandOutcome(command);
    if (isNotDelivered(command, this.pending)) {
      this.storage.removeItem(pendingKey(charId)); this.pending = null;
      this.emit('REJECTED', this.snapshot, '沒有送達，請再試一次'); return;
    }
    if (command.status === 'ABANDONED' || command.commandId !== commandId ||
        command.action !== (this.pending.operation === 'SELL' ? 'service_shop_sell' : 'service_shop_buy')) {
      this.emit('UNCERTAIN', this.snapshot, '伺服器回執尚未可核對');
      return;
    }
    if (outcome === 'UNKNOWN_CLOSED') {
      this.storage.removeItem(pendingKey(charId));
      this.pending = null;
      this.emit('CLOSED', this.snapshot, COMMAND_OUTCOME_TEXT.UNKNOWN_CLOSED);
      return;
    }
    if (outcome === 'UNCERTAIN') {
      this.emit('UNCERTAIN', this.snapshot, COMMAND_OUTCOME_TEXT.UNCERTAIN);
      return;
    }
    if (outcome === 'REJECTED') {
      this.storage.removeItem(pendingKey(charId));
      this.pending = null;
      this.stoppedAt = command.receipt ?? null; // a refused list names its row: {inventoryIndex, itemId, reason}
      this.emit('REJECTED', this.snapshot, command.reasonCode || '交易遭伺服器拒絕');
      return;
    }
    if (command.status !== 'CONFIRMED') {
      this.emit('UNCERTAIN', this.snapshot, '交易狀態無法確認');
      return;
    }
    const receipt = parseMerchantReceipt(command.receipt);
    if (!receipt || receipt.commandId !== commandId || receipt.operation !== this.pending.operation) {
      this.emit('UNCERTAIN', this.snapshot, '伺服器回執尚未可核對');
      return;
    }
    // Apply only receipt values, never derive inventory rows or relabel old sell slots.
    // A newer Native snapshot must not be reversed by a delayed command receipt.
    if (this.snapshot?.charId === charId && this.snapshot.revision <= receipt.resultingRevision) {
      this.snapshot = { ...this.snapshot, zeny: receipt.zenyAfter,
        revision: receipt.resultingRevision, inventoryGeneration: receipt.inventoryGenerationAfter };
    }
    this.storage.removeItem(pendingKey(charId));
    this.pending = null;
    this.emit('CONFIRMED', this.snapshot, receipt);
    } catch (error) { if (current()) this.emit('UNCERTAIN', this.snapshot, error.message); }
    finally { if (life === this.lifecycle && owner()) this.checking = false; }
  }
}

if (typeof document !== 'undefined') import('./merchant-frozen-ui.mjs').then(module => module.mountMerchant());
