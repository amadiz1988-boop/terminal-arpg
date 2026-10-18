import { kafraCommandPayload, kafraReadbackReady, parseKafraReceipt } from './kafra-contract.mjs';
import { followCommand, commandResults, commandOutcome } from './command-wait.mjs';
import { COMMAND_OUTCOME_TEXT } from './command-outcome.mjs';
import {stateFetch} from './state-write.mjs';
const key = id => `kafra-pending-${id}`;
async function requestJson(path, options) {
  const response = await stateFetch(path, { credentials: 'same-origin', ...options });
  const value = await response.json();
  if (!response.ok) { const error = new Error(value.error || '資料讀取失敗'); error.status = response.status; throw error; }
  return value;
}
export class KafraController {
  constructor({ request = requestJson, results = commandResults(), storage = sessionStorage,
    newId = () => crypto.randomUUID(), update = () => {} } = {}) {
    Object.assign(this, { request, results, storage, newId, update, snapshot: null,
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
      const posted = await this.request(`/api/ro/agents/${intent.charId}/ownership/commands`, {
        method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(intent) });
      this.emit('WAITING_CONFIRMATION');
      await this.poll(posted?.command);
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
  // G8L-211 W2-B (指令結果推送合約 v0.4 §8.3): no status polling. The first row is the POST response (or one explicit read on
  // open / 檢查); later rows are pushed. A PENDING row reads nothing; every settled result reads /api/kafra exactly once.
  // Rows are classified only by commandOutcome (rule A1), never by the receipt's own outcome field.
  async poll(first = null) {
    const intent = this.pending;
    const { verdict } = await followCommand({
      first,
      read: async () => (await this.request(`/api/ro/agents/${intent.charId}/ownership/commands/${intent.commandId}`)).command,
      results: this.results, commandId: intent.commandId, timeoutMs: 12_000,
      // W2 fix4: the deadline shows 結果確認中 and the pushed result is still awaited (no rollback, no read).
      onDeadline: () => { if (this.pending === intent) this.emit('CHECKING'); },
      decide: (command) => this.decide(command, intent) });
    // Only without a push channel: nothing can arrive, the explicit check is the way on.
    if (verdict === 'timeout' && this.pending === intent) this.emit('UNCERTAIN', '等待伺服器交易結果及最新背包、倉庫資料');
  }
  async decide(command, intent) {
    if (this.pending !== intent) return 'stop';
    if (command.commandId !== intent.commandId || command.action !== intent.action) {
      this.emit('UNCERTAIN', '交易回覆尚未可核對'); return 'stop';
    }
    const outcome = commandOutcome(command);
    if (outcome === 'PENDING') { this.emit('WAITING_CONFIRMATION'); return 'wait'; }
    await this.readback();
    if (this.pending !== intent) return 'stop';
    const receipt = parseKafraReceipt(command.receipt);
    if (outcome === 'CONFIRMED') {
      if (command.resultingRevision === receipt?.resultingRevision && kafraReadbackReady(this.snapshot, receipt, intent)) {
        this.clear(); this.emit('CONFIRMED', receipt);
      } else this.emit('UNCERTAIN', 'KAFRA_READBACK_STALE');
      return 'stop';
    }
    // §1.1: REJECTED still read once above; the transfer will never happen, so the tab is free again.
    if (outcome === 'REJECTED') { this.clear(); this.emit('REJECTED', command.reasonCode || receipt?.reason); return 'stop'; }
    // UNKNOWN_CLOSED (§8.3, F18): the readback above is the current inventory/storage; clear so a new transfer can be sent.
    if (outcome === 'UNKNOWN_CLOSED') { this.clear(); this.emit('CLOSED', COMMAND_OUTCOME_TEXT.UNKNOWN_CLOSED); return 'stop'; }
    // UNCERTAIN: stop waiting, keep one observer for a later final result (at most one more readback).
    this.emit('UNCERTAIN', COMMAND_OUTCOME_TEXT.UNCERTAIN);
    this.observe(intent);
    return 'stop';
  }
  observe(intent) {
    if (this.observing === intent.commandId || !this.results?.wait) return;
    this.observing = intent.commandId;
    void this.results.wait(intent.commandId, { timeoutMs: null, charId: intent.charId }).then(async (final) => {
      if (this.observing === intent.commandId) this.observing = null;
      if (!final || this.pending !== intent || this.busy) return;
      this.busy = true;
      try { await this.decide(final, intent); }
      catch (error) { this.emit('UNCERTAIN', error.message); }
      finally { this.busy = false; this.emit(this.state, this.detail); }
    });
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
