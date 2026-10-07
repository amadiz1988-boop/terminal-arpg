import { merchantCommandPayload, merchantReadbackReady } from './merchant-contract.mjs';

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
  }

  emit(state, snapshot, detail = null) {
    this.state = state;
    this.detail = detail;
    this.update(state, snapshot, detail);
  }

  async refresh() {
    this.snapshot = await this.request('/api/merchant');
    this.emit('IDLE', this.snapshot);
    return this.snapshot;
  }

  async resume(verifiedSnapshot = null) {
    if (verifiedSnapshot !== null &&
        (verifiedSnapshot.consistent !== true ||
         !Number.isSafeInteger(verifiedSnapshot.charId) || verifiedSnapshot.charId <= 0 ||
         verifiedSnapshot.charId !== this.snapshot?.charId))
      throw new Error('MERCHANT_SNAPSHOT_STALE');
    const snapshot = verifiedSnapshot ?? await this.refresh();
    if (verifiedSnapshot !== null) {
      // Service entry has just validated this readback before mounting the surface.
      this.snapshot = snapshot;
      this.emit('IDLE', snapshot);
    }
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
      if (error.message === 'invalid') this.emit('UNCERTAIN', snapshot, '待確認的交易資料無效');
      else this.emit('UNCERTAIN', snapshot, error.message);
    }
  }

  async submit(shop, row, operation, quantity = 1) {
    if (this.busy || this.pending) return false;
    const snapshot = this.snapshot;
    const commandId = this.newId();
    const payload = merchantCommandPayload(snapshot, shop, row, operation, quantity, commandId);
    this.busy = true;
    this.pending = { charId: snapshot.charId, commandId, operation };
    this.storage.setItem(pendingKey(snapshot.charId), JSON.stringify(this.pending));
    this.emit('SUBMITTING', snapshot);
    try {
      await this.request(`/api/ro/agents/${snapshot.charId}/ownership/commands`, {
        method: 'POST', headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(payload),
      });
      await this.checkResult();
    } catch (error) {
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
      this.emit(this.state, this.snapshot, this.detail);
    }
    return true;
  }

  async checkResult() {
    if (!this.pending || this.busy && !this.snapshot) return;
    const { charId, commandId } = this.pending;
    for (let attempt = 0; attempt < 20; attempt += 1) {
      let command;
      try {
        ({ command } = await this.request(
          `/api/ro/agents/${charId}/ownership/commands/${commandId}`));
      } catch (error) {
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
          try { this.snapshot = await this.request('/api/merchant'); }
          catch (error) {
            this.emit('UNCERTAIN', this.snapshot, error.message);
            return;
          }
          if (this.snapshot.charId === charId &&
              merchantReadbackReady(this.snapshot, receipt, commandId)) {
            this.storage.removeItem(pendingKey(charId));
            this.pending = null;
            this.emit('CONFIRMED', this.snapshot, receipt);
            return;
          }
          this.emit('WAITING_CONFIRMATION', this.snapshot);
          await this.wait(1000);
        }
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
    this.emit('UNCERTAIN', this.snapshot, '交易仍在處理中');
  }
}

if (typeof document !== 'undefined') import('./merchant-frozen-ui.mjs').then(module => module.mountMerchant());
