import { applyKafraValues, kafraBatchPayload, kafraCommandPayload, kafraReadbackReady, parseKafraReceipt } from './kafra-contract.mjs';
import { followCommand, waitPastDeadline, commandResults, commandOutcome } from './command-wait.mjs';
import { COMMAND_OUTCOME_TEXT, isNotDelivered } from './command-outcome.mjs';
import { itemNameOf } from './item-name.mjs';
import { ReasonText } from './reason-text.generated.mjs';
import {stateFetch} from './state-write.mjs';
import {readResponseJson, requestResponseJson} from './http-read.mjs';
import {requestCommandResponseJson, commandAdmissionRefused, refusalReason} from './command-post.mjs';
import {SERVICE_ENTRY_MESSAGES, serviceEntryMessage} from './service-entry-messages.mjs';
// Capture the parent's writer independently of the HTTP helper's shorter lifetime.
function captureOwner() {
  const writer = globalThis.stateWriter, token = writer?.token();
  return () => globalThis.stateWriter === writer && writer?.token() === token && writer?.isCurrent?.() !== false;
}
const key = id => `kafra-pending-${id}`;
async function requestJson(path, {commandPost = false, ...options} = {}) {
  // Reads/ordinary writes stay one-shot; only command acceptance opts into bounded same-ID resends.
  if (String(options?.method ?? 'GET').toUpperCase() === 'GET') {
    try {
      const {response, data} = await readResponseJson(stateFetch, path, {credentials: 'same-origin', ...options});
      if (!response.ok) throw Object.assign(Error(data.error || '資料讀取失敗'), {status: response.status});
      return data;
    } catch (error) {
      if (error.code === 'READ_TIMEOUT') error.message = '讀取逾時，請手動重新讀取';
      throw error;
    }
  }
  const {response, data: value, acceptanceUnknown} = await (commandPost ? requestCommandResponseJson : requestResponseJson)(stateFetch, path, {credentials: 'same-origin', ...options});
  if (!response.ok) { const error = new Error(value.error || '資料讀取失敗'); error.status = response.status; error.code = value.code ?? value.error; error.data = value; error.acceptanceUnknown = acceptanceUnknown; throw error; }
  return value;
}
export class KafraController {
  constructor({ request = requestJson, results = commandResults(), storage = sessionStorage,
    newId = () => crypto.randomUUID(), update = () => {} } = {}) {
    Object.assign(this, { request, results, storage, newId, update, snapshot: null,
      pending: null, busy: false, state: 'IDLE', detail: null, staleSnapshot: null });
    this.generation = 0; this.waitAbort = new AbortController();
  }
  // Foreground actions and the asynchronous terminal observer own separate busy flags.
  get busy() { return !!(this.foregroundBusy || this.observerBusy); }
  set busy(value) { this.foregroundBusy = value; }
  detach() { this.generation++; this.waitAbort.abort(); this.waitAbort = new AbortController(); this.observing = null; this.observerBusy = false; this.busy = false; }
  emit(state, detail = null) { this.state = state; this.detail = detail; this.update(state, this.snapshot, detail); }
  async readback() {
    const owner = captureOwner(), generation = this.generation;
    let snapshot = await this.request('/api/kafra', {signal: this.waitAbort.signal});
    if (generation === this.generation && owner()) {
      const stale = this.staleSnapshot;
      if (stale) {
        const sameCharacter = snapshot.accountId === stale.accountId && snapshot.charId === stale.charId;
        // A successful authoritative check can confirm unchanged versions; failed checks keep the latest display.
        if (!sameCharacter) this.staleSnapshot = null;
        else if (snapshot.consistent && snapshot.revision >= stale.revision && snapshot.inventoryGeneration >= stale.inventoryGeneration &&
            snapshot.storageGeneration >= stale.storageGeneration) {
          if (snapshot.available) this.staleSnapshot = null;
          else this.staleSnapshot = snapshot = {...snapshot, available: false, reason: stale.reason};
        } else snapshot = stale;
      }
      this.snapshot = snapshot;
    }
    return snapshot;
  }
  async open() {
    if (this.busy) return;
    const owner = captureOwner(), generation = this.generation, current = () => generation === this.generation && owner();
    this.busy = true; this.emit('IDLE');
    try {
      await this.readback(); if (!current()) return;
      this.pending = null;
      const raw = this.storage.getItem(key(this.snapshot.charId));
      if (raw) {
        const pending = JSON.parse(raw);
        if (pending.charId !== this.snapshot.charId || pending.accountId !== this.snapshot.accountId ||
            !/^[0-9a-f-]{36}$/i.test(pending.commandId)) throw new Error('待確認交易資料無效');
        this.pending = pending;
        await this.poll();
      } else this.emit('READY');
    } catch (error) { if (current()) this.emit('UNCERTAIN', error.message); }
    finally { if (current()) { this.busy = false; this.emit(this.state, this.detail); } }
  }
  clear() { this.storage.removeItem(key(this.pending.charId)); this.pending = null; }
  reject(reason, detail = reason) {
    const stale = ['KAFRA_SELECTION_STALE', 'STALE_INVENTORY_GENERATION', 'STALE_STORAGE_GENERATION'].includes(reason) && this.snapshot?.consistent;
    // G8L-211 F1: an extension storage's withdraw refused as stale reads the storages once (this refusal is the event, no polling).
    const reread = stale && this.pending?.storId > 0;
    if (stale) {
      // Keep these rows read-only until an authoritative manual check confirms availability.
      this.staleSnapshot = this.snapshot = {...this.snapshot, available: false, reason};
    }
    this.clear(); this.emit('REJECTED', detail);
    if (reread) {
      const owner = captureOwner(), generation = this.generation;
      void this.readback().catch(() => {}).then(() => { if (generation === this.generation && owner()) this.emit(this.state, this.detail); });
    }
  }
  // row: a row of the snapshot, or [{row, quantity}, ...] of one storage sent as one command.
  async submit(row, operation, quantity = 1) {
    if (this.busy || this.pending || this.staleSnapshot || this.state === 'UNCERTAIN') return false;
    const intent = Array.isArray(row) ? kafraBatchPayload(this.snapshot, row, operation, this.newId()) : kafraCommandPayload(this.snapshot, row, operation, quantity, this.newId());
    this.stoppedAt = null;
    const owner = captureOwner(), generation = this.generation, frame = globalThis.CommandTracking.scope(this.waitAbort.signal), current = () => generation === this.generation && owner() && !frame.signal.aborted;
    this.busy = true; this.pending = intent;
    try {
      // Persist the exact intent before sending. Storage failure prevents POST.
      this.storage.setItem(key(intent.charId), JSON.stringify(intent));
      this.emit('SUBMITTING');
      const observer = globalThis.CommandTracking.scope(this.waitAbort.signal);
      const transport = globalThis.CommandTracking.scope(this.waitAbort.signal);
      const owns = () => current() && !observer.signal.aborted && this.pending === intent;
      // This local first row is not an ACK and is never delivered to the command bus.
      const following = this.results?.wait ? this.poll({...intent, status: 'QUEUED'}, observer.signal, transport.abort) : null;
      const finished = following?.then(() => { if (!owns()) transport.abort(); observer.abort(); });
      const sending = (async () => {
        try {
          const posted = await this.request(`/api/ro/agents/${intent.charId}/ownership/commands`, {
            method: 'POST', headers: {'Content-Type': 'application/json'}, body: JSON.stringify(intent),
            signal: transport.signal, commandPost: true });
          if (!owns()) return;
          if (following) {
            if (posted?.command) this.results.deliver?.({command: posted.command});
            await finished;
          } else { this.emit('WAITING_CONFIRMATION'); await this.poll(posted?.command, observer.signal, transport.abort); }
        } catch (error) {
          if (!owns()) return;
          if (transport.signal.aborted && (error?.name === 'AbortError' || error?.code === 'CANCELLED')) { if (finished) await finished; return; }
          if (commandAdmissionRefused(error)) { observer.abort(); this.reject(error.code || error.data?.code || error.message, refusalReason(error, {...ReasonText.scope('base'), ...SERVICE_ENTRY_MESSAGES, ...reasons})); }
          else this.emit('UNCERTAIN', error.message);
        } finally { transport.abort(); if (!following) observer.abort(); }
      })();
      await (finished ? Promise.race([sending, finished]) : sending);
    } catch (error) {
      if (current()) this.emit('UNCERTAIN', error.message);
    } finally {
      // W2 fix15 (整合預演 r3): draw once more with the controller free. A finished or refused trade has already cleared its
      // pending id, and the last drawing (CONFIRMED / REJECTED) was made while busy, so the buttons stayed disabled.
      if (current()) { this.busy = false; this.emit(this.state, this.detail); }
      frame.abort();
    }
    return true;
  }
  async check() {
    if (this.busy || !this.pending) return;
    const owner = captureOwner(), generation = this.generation, current = () => generation === this.generation && owner();
    this.busy = true;
    try { await this.poll(); }
    catch (error) { if (current()) { if (!['READ_TIMEOUT', 'REQUEST_TIMEOUT', 'CANCELLED'].includes(error.code)) await this.readback().catch(() => {}); if (current()) this.emit('UNCERTAIN', error.message); } }
    finally { if (current()) { this.busy = false; this.emit(this.state, this.detail); } }
  }
  // G8L-211 W2-B (指令結果推送合約 v0.4 §8.3): no status polling. The first row is the POST response (or one explicit read on
  // open / 檢查); later rows are pushed. PENDING / REJECTED read nothing; other settled results read /api/kafra once.
  // Rows are classified only by commandOutcome (rule A1), never by the receipt's own outcome field.
  async poll(first = null, signal = this.waitAbort.signal, onTerminal = () => {}) {
    const owner = captureOwner(), intent = this.pending, generation = this.generation, current = () => generation === this.generation && owner() && !signal.aborted && this.pending === intent;
    const { verdict } = await followCommand({
      first,
      read: async () => (await this.request(`/api/ro/agents/${intent.charId}/ownership/commands/${intent.commandId}`, {signal: this.waitAbort.signal})).command,
      results: this.results, commandId: intent.commandId, timeoutMs: 12_000, signal, isCurrent: current,
      // W2 fix4: the deadline shows 結果確認中 and the pushed result is still awaited (no rollback, no read).
      onDeadline: () => { if (current()) { this.busy = false; this.emit('CHECKING'); } },
      decide: (command) => this.decide(command, intent, generation, current, onTerminal) });
    // Only without a push channel: nothing can arrive, the explicit check is the way on.
    if (current() && verdict === 'timeout') this.emit('UNCERTAIN', '等待伺服器交易結果及最新背包、倉庫資料');
  }
  async decide(command, intent, generation = this.generation, isCurrent = captureOwner(), onTerminal = () => {}) {
    if (!isCurrent() || generation !== this.generation || this.pending !== intent) return 'stop';
    if (isNotDelivered(command, intent)) {
      onTerminal(); this.clear(); this.emit('REJECTED', '沒有送達，請再試一次'); return 'stop';
    }
    if (command.status === 'ABANDONED' || command.commandId !== intent.commandId || command.action !== intent.action) {
      this.emit('UNCERTAIN', '交易回覆尚未可核對'); return 'stop';
    }
    const outcome = commandOutcome(command);
    if (outcome === 'PENDING') { this.emit('WAITING_CONFIRMATION'); return 'wait'; }
    if (['CONFIRMED', 'REJECTED', 'UNKNOWN_CLOSED'].includes(outcome)) onTerminal();
    // A refusal changes no items. Keep the last authoritative rows, even when the read model is unavailable.
    this.stoppedAt = command.receipt?.stoppedAt ?? null; // several rows: {index, itemId, reason} of the first that was not moved
    if (outcome === 'REJECTED') { this.reject(command.reasonCode || parseKafraReceipt(command.receipt)?.reason); return 'stop'; }
    // PK-W2 (W-C-15): a CONFIRMED result with its changed slots is applied as pushed; without them (older Native, rt:1,
    // values over the cap) the window reads once, as an opening read.
    const applied = outcome === 'CONFIRMED' ? applyKafraValues(this.snapshot, command.values, intent) : null;
    if (applied) this.snapshot = applied;
    else await this.readback();
    if (!isCurrent() || generation !== this.generation || this.pending !== intent) return 'stop';
    const receipt = parseKafraReceipt(command.receipt);
    if (outcome === 'CONFIRMED') {
      if (command.resultingRevision === receipt?.resultingRevision && kafraReadbackReady(this.snapshot, receipt, intent)) {
        this.clear(); this.emit('CONFIRMED', receipt);
      } else this.emit('UNCERTAIN', 'KAFRA_READBACK_STALE');
      return 'stop';
    }
    // UNKNOWN_CLOSED (§8.3, F18): the readback above is the current inventory/storage; clear so a new transfer can be sent.
    if (outcome === 'UNKNOWN_CLOSED') { this.clear(); this.emit('CLOSED', COMMAND_OUTCOME_TEXT.UNKNOWN_CLOSED); return 'stop'; }
    // UNCERTAIN: stop waiting, keep one observer for a later final result (at most one more readback).
    this.emit('UNCERTAIN', COMMAND_OUTCOME_TEXT.UNCERTAIN);
    this.observe(intent);
    return 'stop';
  }
  observe(intent) {
    if (this.observing?.intent === intent || !this.results?.wait) return;
    const owner = captureOwner(), generation = this.generation, current = () => generation === this.generation && owner() && this.pending === intent;
    const observer = {intent}; this.observing = observer;
    void waitPastDeadline(this.results, intent.commandId, {timeoutMs: null, charId: intent.charId,
      signal: this.waitAbort.signal, isCurrent: current}).then(async final => {
      if (current() && this.observing === observer) this.observing = null;
      if (!final || !current()) return;
      // The submit/open frame may still be unwinding. It must not discard a terminal push.
      this.observerBusy = true;
      try { await this.decide(final, intent, generation, current); }
      catch (error) { if (current()) this.emit('UNCERTAIN', error.message); }
      finally { if (generation === this.generation && owner()) { this.observerBusy = false; this.emit(this.state, this.detail); } }
    });
  }
}
export const reasons = ReasonText.scope('kafra'); // reason-text.json scope kafra
export function kafraReasonMessage(code) {
  return Object.hasOwn(reasons, code) ? reasons[code] : serviceEntryMessage(code);
}
export function itemLabel(row) {
  const i = row.itemIdentity;
  const cards = i.cards.filter(Boolean);
  const options = i.options.filter(o => o.id).map(o => `${o.id}:${o.value}`);
  return `${itemNameOf(row)} × ${row.amount}｜欄位 ${row.inventoryIndex ?? row.storageIndex}` +
    `${i.refine ? `｜精煉 +${i.refine}` : ''}${cards.length ? `｜卡片 ${cards.join('、')}` : ''}` +
    `${options.length ? `｜附加屬性 ${options.join('、')}` : ''}${i.uniqueId !== '0' ? `｜識別 ${i.uniqueId}` : ''}` +
    `${!i.identify ? '｜未鑑定' : ''}${i.enchantGrade ? `｜附魔等級 ${i.enchantGrade}` : ''}` +
    `${i.bound ? `｜綁定 ${i.bound}` : ''}${i.expireTime ? `｜到期 ${new Date(i.expireTime * 1000).toLocaleString('zh-TW')}` : ''}`;
}
if (typeof document !== 'undefined') import('./kafra-surface.mjs').then(({mountKafra})=>mountKafra());
