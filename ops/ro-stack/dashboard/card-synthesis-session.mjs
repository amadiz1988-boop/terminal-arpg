import {cardSynthesisPayload, receiptMatches, cardSynthesisReadbackReady, CARD_SYNTHESIS_ACTION} from './card-synthesis-contract.mjs';
import {uuid} from './refine-contract.mjs';
// Same transaction discipline as RefineController: the command id is persisted before
// the POST, retries only re-read that id, and only a terminal Native rejection unlocks it.
const delay = ms => new Promise(resolve => setTimeout(resolve, ms));
const key = id => `card-synthesis-pending-${id}`;
async function request(path, options) {
  const response = await fetch(path, {credentials: 'same-origin', cache: 'no-store', ...options});
  const body = await response.json();
  if (!response.ok) throw Object.assign(Error(body.error || `HTTP ${response.status}`), {status: response.status});
  return body;
}
export class CardSynthesisController {
  constructor({request: send = request, storage = localStorage, wait = delay, newId = () => crypto.randomUUID(), update = () => {}, now = () => Date.now()} = {}) {
    Object.assign(this, {request: send, storage, wait, newId, update, now, state: 'IDLE', snapshot: null, pending: null, busy: false, checking: false, selection: null});
  }
  emit(state, detail = null) { this.state = state; this.detail = detail; this.update(state, this.snapshot, detail); }
  async read() { const s = await this.request('/api/card_synthesis'); this.snapshot = s; this.loadedAt = this.now(); return s; }
  async resume() {
    if (this.busy || this.checking) return;
    await this.read();
    const raw = this.storage.getItem(key(this.snapshot.charId));
    if (raw) {
      try { const p = JSON.parse(raw); if (!uuid(p.commandId) || p.charId !== this.snapshot.charId || p.accountId !== this.snapshot.accountId) throw Error('PENDING_INVALID'); this.pending = p; }
      catch { this.pending = {invalid: true}; this.emit('UNCERTAIN', '待核對合成資料無效'); return; }
      await this.checkResult();
    } else { this.selection = null; this.emit('IDLE'); }
  }
  select(pool, lines, service, batchCount = 1) {
    if (this.busy || this.pending) return false;
    this.selection = null;
    this.selection = cardSynthesisPayload(this.snapshot, pool, lines, service, this.newId(), batchCount);
    this.selectionIdentity = {charId: this.snapshot.charId, accountId: this.snapshot.accountId};
    this.emit('READY'); return true;
  }
  async submit() {
    if (this.busy || this.pending || !this.selection) return false;
    this.busy = true;
    const intent = this.selection;
    try {
      // Lock and acknowledge the click before waiting for fresh authority.
      this.emit('VALIDATING');
      // Choosing quantities can outlast one snapshot; the fresh read below is the freshness gate.
      await this.read();
      if (!this.snapshot?.consistent || !(this.snapshot.expiresInMs > 0) ||
          this.snapshot.charId !== this.selectionIdentity?.charId || this.snapshot.accountId !== this.selectionIdentity?.accountId)
        throw Error('CARD_SYNTHESIS_SELECTION_STALE');
      // Fresh authority must still admit the exact same intent (same command id).
      const fresh = cardSynthesisPayload(this.snapshot, intent.pool, intent.inputs, this.snapshot.services[0], intent.commandId, intent.batchCount);
      if (JSON.stringify(fresh) !== JSON.stringify(intent)) throw Error('CARD_SYNTHESIS_SELECTION_STALE');
      this.pending = {...intent, charId: this.snapshot.charId, accountId: this.snapshot.accountId};
      this.storage.setItem(key(this.pending.charId), JSON.stringify(this.pending));
      this.emit('SUBMITTING');
      try {
        await this.request(`/api/ro/agents/${this.pending.charId}/ownership/commands`, {
          method: 'POST', headers: {'Content-Type': 'application/json'}, body: JSON.stringify(intent)});
      } catch (error) { this.emit('UNCERTAIN', error.message); return true; }
      await this.checkResult(); return true;
    } catch (error) {
      if (this.pending) this.emit('UNCERTAIN', error.message);
      else { this.selection = null; this.emit('REJECTED', error.message); }
      return false;
    } finally { this.busy = false; this.emit(this.state, this.detail); }
  }
  finish(state, detail) { this.storage.removeItem(key(this.pending.charId)); this.pending = null; this.selection = null; this.emit(state, detail); }
  async checkResult() {
    if (!this.pending || this.pending.invalid || this.checking) return;
    this.checking = true;
    try {
      const p = this.pending;
      for (let n = 0; n < 20; n++) {
        const {command: c} = await this.request(`/api/ro/agents/${p.charId}/ownership/commands/${p.commandId}`);
        if (c?.commandId !== p.commandId || c.action !== CARD_SYNTHESIS_ACTION) { this.emit('UNCERTAIN', '回執身分不符'); return; }
        if (c.status === 'REJECTED') { this.finish('REJECTED', c.reasonCode); return; }
        if (c.reasonCode === 'CARD_SYNTHESIS_RESULT_UNKNOWN') { this.emit('UNCERTAIN', '伺服器結果待核對'); return; }
        if (c.status === 'CONFIRMED') {
          if (!receiptMatches(c.receipt, p) || c.resultingRevision !== c.receipt.resultingRevision) { this.emit('UNCERTAIN', '回執尚未可核對'); return; }
          await this.read();
          if (cardSynthesisReadbackReady(this.snapshot, c.receipt, p)) { this.finish('CONFIRMED', c.receipt); return; }
          this.emit('RECONCILING', '等待背包與 Zeny 核對');
        } else if (['QUEUED', 'ACCEPTED'].includes(c.status)) this.emit('WAITING_CONFIRMATION');
        else { this.emit('UNCERTAIN', '合成狀態待確認'); return; }
        await this.wait(750);
      }
      this.emit(this.state === 'RECONCILING' ? 'RECONCILING' : 'UNCERTAIN', '請使用「檢查結果」追蹤原合成');
    } catch (error) { this.emit('UNCERTAIN', error.message); }
    finally { this.checking = false; this.emit(this.state, this.detail); }
  }
}
