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
    let confirmed = null, projectionAttempt = 0;
    // The receipt is durable. Once confirmed, only the authoritative dual
    // projection needs refetching; never submit the transaction again.
    for (let attempt = 0; attempt < (confirmed ? 36 : 12); attempt++) {
      const { command } = confirmed || await this.request(`/api/ro/agents/${intent.charId}/ownership/commands/${intent.commandId}`);
      if (command.commandId !== intent.commandId || command.action !== intent.action) {
        this.emit('UNCERTAIN', '交易回覆尚未可核對'); return;
      }
      const receipt = parseKafraReceipt(command.receipt);
      if (command.status === 'REJECTED' && (!command.receipt || receipt?.outcome === 'REJECTED')) {
        await this.readback(); this.clear(); this.emit('REJECTED', command.reasonCode || receipt?.reason); return;
      }
      // Pending commands without a receipt cannot settle either projection.
      // Keep terminal and receipt-bearing error reconciliation unchanged.
      if (!['QUEUED','ACCEPTED'].includes(command.status) || command.receipt)
        await this.readback();
      if (command.status === 'CONFIRMED' && command.resultingRevision === receipt?.resultingRevision &&
          kafraReadbackReady(this.snapshot, receipt, intent)) {
        this.clear(); this.emit('CONFIRMED', receipt); return;
      }
      if (command.status === 'CONFIRMED' && receipt?.outcome === 'CONFIRMED' &&
          command.resultingRevision === receipt.resultingRevision) confirmed = { command };
      if (receipt?.outcome === 'UNCERTAIN' || !['QUEUED','ACCEPTED','CONFIRMED'].includes(command.status)) {
        this.emit('UNCERTAIN', '正在核對背包與倉庫，請稍後檢查同一筆交易'); return;
      }
      this.emit('WAITING_CONFIRMATION');
      // Readback is accepted only by receipt identity, revision, generations
      // and exact rows. Bounded backoff allows delayed Native projections.
      if (attempt + 1 < (confirmed ? 36 : 12))
        await this.wait(confirmed ? Math.min(1000 * 2 ** Math.floor(projectionAttempt++ / 4), 8000) : 1000);
    }
    this.emit('UNCERTAIN', '等待伺服器交易結果及最新背包、倉庫資料');
  }
}
export const reasons = {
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
if (typeof document !== 'undefined') import('./kafra-surface.mjs').then(({mountKafra})=>mountKafra());
