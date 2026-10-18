import { merchantCommandPayload, merchantReadbackReady, merchantCatalogIdentity, parseMerchantReceipt } from './merchant-contract.mjs';
import { followCommand, commandResults, commandOutcome } from './command-wait.mjs';
import { COMMAND_OUTCOME_TEXT } from './command-outcome.mjs';
import {stateFetch} from './state-write.mjs';
import {readResponseJson, requestResponseJson} from './http-read.mjs';

const pendingKey = (charId) => `merchant-pending-${charId}`;

async function requestJson(path, options) {
  // GET and POST are both one-shot with a single headers+body deadline; POST never retries.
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
  const {response, data: body} = await requestResponseJson(async (url, init) => {
    const response = await stateFetch(url, init);
    return {ok: response.ok, status: response.status, json: () => response.json().catch(() => ({}))};
  }, path, {credentials: 'same-origin', ...options});
  if (!response.ok) {
    const error = new Error(body.error || `HTTP ${response.status}`);
    error.status = response.status;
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

  async refresh({ category = this.category } = {}) {
    const life = this.lifecycle, ticket = ++this.stateRequest;
    this.stateLoading = true; this.emit(this.state, this.snapshot, this.detail);
    try {
      const snapshot = await this.request('/api/merchant?view=state', {signal: this.waitAbort.signal});
      if (life !== this.lifecycle || ticket !== this.stateRequest) return this.snapshot;
      // Never let an older read reverse an already authoritative receipt readback.
      if (merchantCatalogIdentity(snapshot) === this.identity && snapshot.revision < this.snapshot?.revision)
        return this.snapshot;
      this.applyState(snapshot);
      if (this.scopeKey) await this.selectCategory(this.category === 'popular' ? this.category : category);
    } catch (error) {
      if (life !== this.lifecycle || ticket !== this.stateRequest) return this.snapshot;
      this.categoryError = error.message;
      // An unavailable fresh read cannot authorize trades from remembered rows.
      this.applyState({ ...this.snapshot, consistent: false, available: false, shops: [], reason: error.message });
      throw error;
    } finally {
      if (life === this.lifecycle && ticket === this.stateRequest) {
        this.stateLoading = false; this.emit(this.state, this.snapshot, this.detail);
      }
    }
    return this.snapshot;
  }

  async selectCategory(category) {
    if (!this.scopeKey || !this.snapshot.categories?.some(c => c.id === category)) return false;
    const life = this.lifecycle, scopeKey = this.scopeKey, ticket = ++this.selection;
    this.category = category; this.categoryError = null;
    const key = `${scopeKey}:${category}`;
    this.snapshot = { ...this.snapshot, category, shops: this.snapshot.shops.map(shop => ({
      ...shop, buy: this.cache.get(key) ?? [],
    })) };
    this.categoryLoading = !this.cache.has(key);
    this.emit(this.state, this.snapshot, this.detail);
    if (this.cache.has(key)) return true;
    const current = () => life === this.lifecycle && scopeKey === this.scopeKey;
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
      if (life === this.lifecycle && ticket === this.selection) this.categoryError = error.message;
      return false;
    } finally {
      if (this.inflight.get(key) === request) this.inflight.delete(key);
      if (life === this.lifecycle && ticket === this.selection) {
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
    const life = this.lifecycle;
    if (verifiedSnapshot !== null) {
      // G106 has already validated this state readback. Fetch only popular offers.
      this.stateLoading = true;
      this.applyState(verifiedSnapshot);
      try {
        if (this.scopeKey) await this.selectCategory('popular');
      } finally {
        if (life === this.lifecycle) {
          this.stateLoading = false; this.emit('IDLE', this.snapshot);
        }
      }
    } else await this.refresh({ category: 'popular' });
    const snapshot = this.snapshot;
    if (life !== this.lifecycle || !snapshot) return;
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
      if (life !== this.lifecycle) return;
      if (error.message === 'invalid') this.emit('UNCERTAIN', snapshot, '待確認的交易資料無效');
      else this.emit('UNCERTAIN', snapshot, error.message);
    }
  }

  async submit(shop, row, operation, quantity = 1) {
    if (this.busy || this.pending || this.stateLoading || this.categoryLoading || this.categoryError) return false;
    const snapshot = this.snapshot;
    const commandId = this.newId();
    const payload = merchantCommandPayload(snapshot, shop, row, operation, quantity, commandId);
    this.busy = true;
    const life = this.lifecycle;
    this.pending = { charId: snapshot.charId, commandId, operation };
    this.storage.setItem(pendingKey(snapshot.charId), JSON.stringify(this.pending));
    this.emit('SUBMITTING', snapshot);
    try {
      const posted = await this.request(`/api/ro/agents/${snapshot.charId}/ownership/commands`, {
        method: 'POST', headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(payload), signal: this.waitAbort.signal,
      });
      if (life === this.lifecycle) await this.checkResult(posted?.command);
    } catch (error) {
      if (life !== this.lifecycle) return true;
      if (error.status === 409 &&
          ['stale_revision', 'MERCHANT_SELECTION_STALE'].includes(error.message)) {
        this.storage.removeItem(pendingKey(snapshot.charId));
        this.pending = null;
        this.emit('REJECTED', this.snapshot, error.message);
      } else {
        // A network failure can occur after queueing. Keep the same command ID.
        this.emit('UNCERTAIN', this.snapshot, error.message);
        if (error.code === 'REQUEST_TIMEOUT' && this.results?.wait && !this.waitAbort.signal.aborted) {
          // Local first row means only "still waiting"; Native alone supplies the outcome.
          void this.checkResult({commandId, charId: snapshot.charId, action: payload.action, status: 'QUEUED'})
            .catch(error => { if (life === this.lifecycle) this.emit('UNCERTAIN', this.snapshot, error.message); });
        }
      }
    } finally {
      if (life === this.lifecycle) this.busy = false;
      if (life === this.lifecycle) this.emit(this.state, this.snapshot, this.detail);
    }
    return true;
  }

  // G8L-211: no status polling. The POST response (or one explicit read), then the pushed `command` rows; after a confirmation
  // the merchant state is read once. A lagging projection stays pending for an explicit check. W2-B: rows are classified by
  // commandOutcome and the raw receipt is validated here (C6), with its commandId and operation.
  async checkResult(first = null) {
    if (!this.pending || this.checking || this.busy && !this.snapshot) return;
    const life = this.lifecycle, current = () => life === this.lifecycle;
    this.checking = true;
    try {
    const { charId, commandId } = this.pending;
    let command;
    const followed = await followCommand({first, results: this.results, commandId, timeoutMs: 20_000,
      signal: this.waitAbort.signal, isCurrent: current,
      read: async () => (await this.request(`/api/ro/agents/${charId}/ownership/commands/${commandId}`, {signal: this.waitAbort.signal})).command,
      onDeadline: () => this.emit('CHECKING', this.snapshot),
      decide: row => {
        command = row;
        const outcome = commandOutcome(row);
        if (outcome === 'UNCERTAIN') { this.emit('UNCERTAIN', this.snapshot, COMMAND_OUTCOME_TEXT.UNCERTAIN); return 'wait'; }
        if (outcome === 'PENDING') { this.emit('WAITING_CONFIRMATION', this.snapshot); return 'wait'; }
        return 'stop';
      }});
    if (!current()) return;
    if (followed.verdict === 'timeout') { this.emit('UNCERTAIN', this.snapshot, '交易仍在處理中'); return; }
    const outcome = commandOutcome(command);
    if (command.commandId !== commandId ||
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
    {
      if (life !== this.lifecycle) return;
      try {
        const snapshot = await this.request('/api/merchant?view=state', {signal: this.waitAbort.signal});
        if (life !== this.lifecycle) return;
        if (snapshot.charId !== charId || (this.identity && merchantCatalogIdentity(snapshot) !== this.identity)) {
          this.reset(); return;
        }
        this.applyState(snapshot);
      }
      catch (error) {
        if (life !== this.lifecycle) return;
        this.emit('UNCERTAIN', this.snapshot, error.message);
        return;
      }
      if (this.snapshot.charId === charId &&
          merchantReadbackReady(this.snapshot, receipt, commandId)) {
        this.storage.removeItem(pendingKey(charId));
        this.pending = null;
        if (this.scopeKey) await this.selectCategory(this.category);
        if (life !== this.lifecycle) return;
        this.emit('CONFIRMED', this.snapshot, receipt);
        return;
      }
      this.emit('WAITING_CONFIRMATION', this.snapshot);
    }
    if (life !== this.lifecycle) return;
    this.emit('UNCERTAIN', this.snapshot, '等待最新的背包與 Zeny 資料');
    } catch (error) { if (current()) this.emit('UNCERTAIN', this.snapshot, error.message); }
    finally { if (current()) this.checking = false; }
  }
}

if (typeof document !== 'undefined') import('./merchant-frozen-ui.mjs').then(module => module.mountMerchant());
