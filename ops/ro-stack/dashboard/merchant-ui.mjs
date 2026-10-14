import { merchantCommandPayload, merchantReadbackReady, merchantCatalogIdentity } from './merchant-contract.mjs';

const delay = (ms) => new Promise((resolve) => setTimeout(resolve, ms));
const pendingKey = (charId) => `merchant-pending-${charId}`;

async function requestJson(path, options) {
  const response = await fetch(path, { credentials: 'same-origin', ...options });
  const body = await response.json().catch(() => ({}));
  if (!response.ok) {
    const error = new Error(body.error || `HTTP ${response.status}`);
    error.status = response.status;
    throw error;
  }
  return body;
}

export class MerchantController {
  constructor({ request = requestJson, wait = delay, storage = sessionStorage,
    newId = () => crypto.randomUUID(), update = () => {} } = {}) {
    this.request = request;
    this.wait = wait;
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
    this.lifecycle = 0;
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
    this.lifecycle++; this.selection++; this.stateRequest++;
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
      const snapshot = await this.request('/api/merchant?view=state');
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
      request = this.request(`/api/merchant?${params}`).then(snapshot => {
        if (!current()) return null;
        if (`${merchantCatalogIdentity(snapshot)}:${snapshot.contentVersion}` !== scopeKey || snapshot.category !== category) {
          // A changed catalog must be checked again before a new category can be admitted.
          this.applyState({ ...snapshot, consistent: false, available: false, shops: [], reason: 'MERCHANT_CATALOG_CHANGED' });
          throw Error('MERCHANT_CATALOG_CHANGED');
        }
        const rows = snapshot.shops[0].buy;
        if (category !== 'all' && rows.some(row => row.category !== category)) throw Error('MERCHANT_CATEGORY_INVALID');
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
        // An empty 熱門補給 opens 全部商品 so the first view is never a blank disabled tab.
        if (this.scopeKey) await this.selectCategory(this.snapshot.categories?.find(c => c.id === 'popular')?.count === 0 ? 'all' : 'popular');
      } finally {
        if (life === this.lifecycle) {
          this.stateLoading = false; this.emit('IDLE', this.snapshot);
        }
      }
    } else await this.refresh({ category: 'popular' });
    const snapshot = this.snapshot;
    if (life !== this.lifecycle || !snapshot) return;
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
      await this.request(`/api/ro/agents/${snapshot.charId}/ownership/commands`, {
        method: 'POST', headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(payload),
      });
      if (life === this.lifecycle) await this.checkResult();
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
      }
    } finally {
      this.busy = false;
      if (life === this.lifecycle) this.emit(this.state, this.snapshot, this.detail);
    }
    return true;
  }

  async checkResult() {
    if (!this.pending || this.busy && !this.snapshot) return;
    const life = this.lifecycle;
    const { charId, commandId } = this.pending;
    for (let attempt = 0; attempt < 20; attempt += 1) {
      if (life !== this.lifecycle) return;
      let command;
      try {
        ({ command } = await this.request(
          `/api/ro/agents/${charId}/ownership/commands/${commandId}`));
        if (life !== this.lifecycle) return;
      } catch (error) {
        if (life !== this.lifecycle) return;
        this.emit('UNCERTAIN', this.snapshot, error.message);
        return;
      }
      if (command.status === 'REJECTED') {
        this.storage.removeItem(pendingKey(charId));
        this.pending = null;
        this.emit('REJECTED', this.snapshot, command.reasonCode || '交易遭伺服器拒絕');
        return;
      }
      if (command.status === 'CONFIRMED') {
        const receipt = command.receipt;
        if (!receipt || receipt.commandId !== commandId ||
            receipt.operation !== this.pending.operation) {
          this.emit('UNCERTAIN', this.snapshot, '伺服器回執尚未可核對');
          return;
        }
        for (let read = 0; read < 12; read += 1) {
          if (life !== this.lifecycle) return;
          try {
            const snapshot = await this.request('/api/merchant?view=state');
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
          await this.wait(1000);
        }
        if (life !== this.lifecycle) return;
        this.emit('UNCERTAIN', this.snapshot, '等待最新的背包與 Zeny 資料');
        return;
      }
      if (!['QUEUED', 'ACCEPTED'].includes(command.status)) {
        this.emit('UNCERTAIN', this.snapshot, '交易狀態無法確認');
        return;
      }
      this.emit('WAITING_CONFIRMATION', this.snapshot);
      await this.wait(1000);
    }
    if (life !== this.lifecycle) return;
    this.emit('UNCERTAIN', this.snapshot, '交易仍在處理中');
  }
}

if (typeof document !== 'undefined') import('./merchant-frozen-ui.mjs').then(module => module.mountMerchant());
