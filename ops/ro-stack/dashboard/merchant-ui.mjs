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

  async resume() {
    const snapshot = await this.refresh();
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

function mountMerchant() {
  const tab = document.querySelector('[data-tab="merchant"]');
  const panel = document.querySelector('#merchant');
  if (!tab || !panel) return;
  const status = panel.querySelector('#merchantStatus');
  const content = panel.querySelector('#merchantContent');
  const refresh = panel.querySelector('#merchantRefresh');
  const check = panel.querySelector('#merchantCheck');
  const controller = new MerchantController({ update(state, snapshot, detail) {
    const labels = {
      IDLE: '選擇單筆交易', SUBMITTING: '送出中',
      WAITING_CONFIRMATION: '等待伺服器確認與資料更新',
      CONFIRMED: '伺服器已確認，資料已更新', REJECTED: '交易遭拒絕',
      UNCERTAIN: '結果待確認，請檢查結果',
    };
    status.textContent = `${labels[state] || state}${typeof detail === 'string' ? `：${detail}` : ''}`;
    check.hidden = !controller.pending;
    check.disabled = controller.busy;
    refresh.disabled = Boolean(controller.pending) || controller.busy;
    content.replaceChildren();
    if (!snapshot?.consistent) {
      const p = document.createElement('p');
      p.textContent = snapshot?.reason || '商店資料尚未可用';
      content.append(p);
      return;
    }
    const balance = document.createElement('p');
    balance.textContent = `Zeny：${snapshot.zeny}｜背包：${snapshot.inventory.length} 格`;
    content.append(balance);
    if (state === 'CONFIRMED' && detail && typeof detail === 'object') {
      const confirmed = document.createElement('p');
      confirmed.textContent = `${detail.operation === 'BUY' ? '買入' : '販售'}物品 #${detail.itemId} × ${detail.quantity}｜回執 ${detail.commandId}`;
      content.append(confirmed);
    }
    const inventory = document.createElement('p');
    inventory.textContent = `目前背包：${snapshot.inventory.length
      ? snapshot.inventory.map((item) => `#${item.itemId} × ${item.amount}`).join('、')
      : '空'}`;
    content.append(inventory);
    if (!snapshot.available || snapshot.shops.length === 0) {
      const p = document.createElement('p');
      p.textContent = snapshot.reason || '目前沒有可用商店';
      content.append(p);
      return;
    }
    for (const shop of snapshot.shops) {
      const group = document.createElement('section');
      const heading = document.createElement('h3');
      heading.textContent = shop.npcName;
      group.append(heading);
      for (const [operation, rows] of [['BUY', shop.buy], ['SELL', shop.sell]]) {
        const label = document.createElement('h4');
        label.textContent = operation === 'BUY' ? '購買' : '販售';
        group.append(label);
        for (const row of rows) {
          const line = document.createElement('div');
          line.className = 'merchant-line';
          const info = document.createElement('span');
          info.textContent = `物品 #${row.itemId}｜單價 ${row.unitPrice} Zeny${operation === 'SELL' ? `｜持有 ${row.amount}` : ''}`;
          const button = document.createElement('button');
          button.type = 'button';
          button.textContent = operation === 'BUY' ? '購買 1 個' : '販售 1 個';
          button.disabled = Boolean(controller.pending) || controller.busy;
          button.addEventListener('click', () => controller.submit(shop, row, operation)
            .catch((error) => { status.textContent = error.message; }));
          line.append(info, button);
          group.append(line);
        }
      }
      content.append(group);
    }
  } });
  tab.addEventListener('click', () => controller.resume()
    .catch((error) => { status.textContent = error.message; }));
  refresh.addEventListener('click', () => controller.refresh()
    .catch((error) => { status.textContent = error.message; }));
  check.addEventListener('click', () => controller.checkResult()
    .catch((error) => { status.textContent = error.message; }));
}

if (typeof document !== 'undefined') mountMerchant();
