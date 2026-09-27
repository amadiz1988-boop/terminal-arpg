import { kafraCommandPayload, kafraReadbackReady, parseKafraReceipt } from './kafra-contract.mjs';
const key = id => `kafra-pending-${id}`;
const delay = ms => new Promise(resolve => setTimeout(resolve, ms));
async function requestJson(path, options) {
  const response = await fetch(path, { credentials: 'same-origin', ...options });
  const value = await response.json();
  if (!response.ok) { const error = new Error(value.error || '資料讀取失敗'); error.status = response.status; throw error; }
  return value;
}
export class KafraController {
  constructor({ request = requestJson, wait = delay, storage = sessionStorage,
    newId = () => crypto.randomUUID(), update = () => {} } = {}) {
    Object.assign(this, { request, wait, storage, newId, update, snapshot: null,
      pending: null, busy: false, state: 'IDLE', detail: null });
  }
  emit(state, detail = null) { this.state = state; this.detail = detail; this.update(state, this.snapshot, detail); }
  async readback() { this.snapshot = await this.request('/api/kafra'); return this.snapshot; }
  async open() {
    if (this.busy) return;
    this.busy = true; this.emit('IDLE');
    try {
      await this.readback();
      const raw = this.storage.getItem(key(this.snapshot.charId));
      if (raw) {
        const pending = JSON.parse(raw);
        if (pending.charId !== this.snapshot.charId || pending.accountId !== this.snapshot.accountId ||
            !/^[0-9a-f-]{36}$/i.test(pending.commandId)) throw new Error('待確認交易資料無效');
        this.pending = pending;
        await this.poll();
      } else this.emit('READY');
    } catch (error) { this.emit('UNCERTAIN', error.message); }
    finally { this.busy = false; this.emit(this.state, this.detail); }
  }
  clear() { this.storage.removeItem(key(this.pending.charId)); this.pending = null; }
  async submit(row, operation, quantity = 1) {
    if (this.busy || this.pending || this.state === 'UNCERTAIN') return false;
    const intent = kafraCommandPayload(this.snapshot, row, operation, quantity, this.newId());
    this.busy = true; this.pending = intent;
    try {
      // Persist the exact intent before sending. Storage failure prevents POST.
      this.storage.setItem(key(intent.charId), JSON.stringify(intent));
      this.emit('SUBMITTING');
      await this.request(`/api/ro/agents/${intent.charId}/ownership/commands`, {
        method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(intent) });
      this.emit('WAITING_CONFIRMATION');
      await this.poll();
    } catch (error) {
      if ([409, 422].includes(error.status) && ['KAFRA_SELECTION_STALE','KAFRA_INTENT_INVALID','stale_revision'].includes(error.message)) {
        this.clear();
        await this.readback().catch(() => {});
        this.emit('REJECTED', error.message);
      } else {
        await this.readback().catch(() => {});
        this.emit('UNCERTAIN', error.message);
      }
    } finally { this.busy = false; this.emit(this.state, this.detail); }
    return true;
  }
  async check() {
    if (this.busy || !this.pending) return;
    this.busy = true;
    try { await this.poll(); }
    catch (error) { await this.readback().catch(() => {}); this.emit('UNCERTAIN', error.message); }
    finally { this.busy = false; this.emit(this.state, this.detail); }
  }
  async poll() {
    const intent = this.pending;
    for (let attempt = 0; attempt < 12; attempt++) {
      const { command } = await this.request(`/api/ro/agents/${intent.charId}/ownership/commands/${intent.commandId}`);
      if (command.commandId !== intent.commandId || command.action !== intent.action) {
        this.emit('UNCERTAIN', '交易回覆尚未可核對'); return;
      }
      const receipt = parseKafraReceipt(command.receipt);
      if (command.status === 'REJECTED' && (!command.receipt || receipt?.outcome === 'REJECTED')) {
        await this.readback(); this.clear(); this.emit('REJECTED', command.reasonCode || receipt?.reason); return;
      }
      await this.readback();
      if (command.status === 'CONFIRMED' && command.resultingRevision === receipt?.resultingRevision &&
          kafraReadbackReady(this.snapshot, receipt, intent)) {
        this.clear(); this.emit('CONFIRMED', receipt); return;
      }
      if (receipt?.outcome === 'UNCERTAIN' || !['QUEUED','ACCEPTED','CONFIRMED'].includes(command.status)) {
        this.emit('UNCERTAIN', '正在核對背包與倉庫，請稍後檢查同一筆交易'); return;
      }
      this.emit('WAITING_CONFIRMATION'); await this.wait(1000);
    }
    this.emit('UNCERTAIN', '等待伺服器交易結果及最新背包、倉庫資料');
  }
}
const reasons = {
  KAFRA_SELECTION_STALE: '資料已更新，請重新選擇物品', stale_revision: '角色狀態已更新，請重新選擇',
  STALE_INVENTORY_GENERATION: '背包已更新，請重新選擇物品', STALE_STORAGE_GENERATION: '倉庫已更新，請重新選擇物品',
  STORAGE_ADMISSION_REJECTED: '伺服器拒絕存入，請確認物品限制與倉庫容量',
  INVENTORY_CAPACITY_REJECTED: '伺服器拒絕領出，請確認背包空間與負重',
  OVERWEIGHT: '負重超過限制，無法領出', INVENTORY_FULL: '背包空間不足', STORAGE_FULL: '倉庫空間不足',
  KAFRA_SCHEMA_UNAVAILABLE: '倉庫服務尚未開放', KAFRA_READBACK_STALE: '正在等待最新背包與倉庫資料',
  KAFRA_OWNER_UNAVAILABLE: '角色目前無法使用倉庫', KAFRA_SERVICE_UNAVAILABLE: '目前無法進行倉庫交易',
};
export function itemLabel(row) {
  const i = row.itemIdentity;
  const cards = i.cards.filter(Boolean);
  const options = i.options.filter(o => o.id).map(o => `${o.id}:${o.value}`);
  return `${row.name || `物品 #${row.itemId}`} × ${row.amount}｜欄位 ${row.inventoryIndex ?? row.storageIndex}` +
    `${i.refine ? `｜精煉 +${i.refine}` : ''}${cards.length ? `｜卡片 ${cards.join('、')}` : ''}` +
    `${options.length ? `｜附加屬性 ${options.join('、')}` : ''}${i.uniqueId !== '0' ? `｜識別 ${i.uniqueId}` : ''}` +
    `${!i.identify ? '｜未鑑定' : ''}${i.enchantGrade ? `｜附魔等級 ${i.enchantGrade}` : ''}` +
    `${i.bound ? `｜綁定 ${i.bound}` : ''}${i.expireTime ? `｜到期 ${new Date(i.expireTime * 1000).toLocaleString('zh-TW')}` : ''}`;
}
export function mountKafra() {
  const panel = document.querySelector('#kafra');
  const tab = document.querySelector('[data-tab="kafra"]');
  if (!panel || !tab) return;
  const status = panel.querySelector('#kafraStatus'), content = panel.querySelector('#kafraContent');
  const refresh = panel.querySelector('#kafraRefresh'), check = panel.querySelector('#kafraCheck');
  const labels = { IDLE: '讀取中', READY: '選擇單件物品存入或領出', SUBMITTING: '送出中',
    WAITING_CONFIRMATION: '等待伺服器確認與雙側資料更新', CONFIRMED: '交易已確認，背包與倉庫已更新',
    REJECTED: '交易遭拒絕', UNCERTAIN: '結果待確認，正在核對資料' };
  const controller = new KafraController({ update(state, snapshot, detail) {
    panel.dataset.state = state;
    status.textContent = labels[state] + (typeof detail === 'string' ? `：${reasons[detail] || detail}` : '');
    check.hidden = !controller.pending; check.disabled = controller.busy;
    refresh.disabled = controller.busy || Boolean(controller.pending);
    content.replaceChildren();
    if (!snapshot?.consistent) {
      const p = document.createElement('p'); p.textContent = reasons[snapshot?.reason] || '資料尚未可用'; content.append(p); return;
    }
    const capacity = document.createElement('p'); capacity.id = 'kafraCapacity';
    capacity.textContent = `倉庫：${snapshot.usedSlots} / ${snapshot.capacity} 格`;
    content.append(capacity);
    if (!snapshot.available) { const p = document.createElement('p'); p.textContent = reasons[snapshot.reason] || '目前無法交易'; content.append(p); }
    const columns = document.createElement('div'); columns.className = 'kafra-columns';
    for (const [title, operation, rows] of [['背包','DEPOSIT',snapshot.inventory],['倉庫','WITHDRAW',snapshot.storage]]) {
      const group = document.createElement('section'); const heading = document.createElement('h3'); heading.textContent = title; group.append(heading);
      if (!rows.length) { const p = document.createElement('p'); p.textContent = '空'; group.append(p); }
      for (const row of rows) {
        const line = document.createElement('div'); line.className = 'kafra-line';
        const info = document.createElement('span'); info.textContent = itemLabel(row);
        const input = document.createElement('input'); input.type = 'number'; input.min = '1'; input.max = String(row.amount); input.value = '1';
        input.setAttribute('aria-label', `${title}欄位 ${row.inventoryIndex ?? row.storageIndex} 數量`);
        const button = document.createElement('button'); button.type = 'button'; button.textContent = operation === 'DEPOSIT' ? '存入' : '領出';
        button.dataset.operation = operation; button.dataset.index = String(row.inventoryIndex ?? row.storageIndex);
        button.disabled = input.disabled = controller.busy || Boolean(controller.pending) || !snapshot.available || state === 'UNCERTAIN';
        button.addEventListener('click', () => controller.submit(row, operation, Number(input.value)).catch(e => { status.textContent = reasons[e.message] || e.message; }));
        line.append(info, input, button); group.append(line);
      }
      columns.append(group);
    }
    content.append(columns);
  }});
  tab.addEventListener('click', () => controller.open());
  refresh.addEventListener('click', () => controller.open());
  check.addEventListener('click', () => controller.check());
}
if (typeof document !== 'undefined') mountKafra();
