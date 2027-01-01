import {cardSynthesisPayload, receiptMatches, cardSynthesisReadbackReady, synthesisHoldings, CARD_SYNTHESIS_ACTION} from './card-synthesis-contract.mjs';
import {uuid} from './refine-contract.mjs';
import {followCommand, commandResults, commandOutcome, waitJoinPastDeadline} from './command-wait.mjs';
import {COMMAND_OUTCOME_TEXT, isNotDelivered} from './command-outcome.mjs';
import {stateFetch} from './state-write.mjs';
import {readResponseJson, requestResponseJson} from './http-read.mjs';
import {requestCommandResponseJson, commandAdmissionRefused, refusalReason} from './command-post.mjs';
// Same transaction discipline as RefineController: the command id is persisted before
// the POST; unknown acceptance only resends that same intent, while pushed results own settlement.
// Capture the parent's writer independently of the HTTP helper's shorter lifetime.
function captureOwner() {
  const writer = globalThis.stateWriter, token = writer?.token();
  return () => globalThis.stateWriter === writer && writer?.token() === token && writer?.isCurrent?.() !== false;
}
const key = id => `card-synthesis-pending-${id}`;
const sameActor = (a, b) => a?.charId === b?.charId && a?.accountId === b?.accountId;
async function request(path, {commandPost = false, ...options} = {}) {
  // Reads/ordinary writes stay one-shot; only command acceptance opts into bounded same-ID resends.
  if (String(options?.method ?? 'GET').toUpperCase() === 'GET') {
    try {
      const {response, data} = await readResponseJson(stateFetch, path, {credentials: 'same-origin', cache: 'no-store', ...options});
      if (!response.ok) throw Object.assign(Error(data.error || `HTTP ${response.status}`), {status: response.status});
      return data;
    } catch (error) {
      if (error.code === 'READ_TIMEOUT') error.message = '讀取逾時，請手動重新讀取';
      throw error;
    }
  }
  const {response, data: body, acceptanceUnknown} = await (commandPost ? requestCommandResponseJson : requestResponseJson)(stateFetch, path, {credentials: 'same-origin', cache: 'no-store', ...options});
  if (!response.ok) throw Object.assign(Error(body.error || `HTTP ${response.status}`), {status: response.status, code: body.code ?? body.error, data: body, acceptanceUnknown});
  return body;
}
export class CardSynthesisController {
  constructor({request: send = request, storage = localStorage, results = commandResults(), newId = () => crypto.randomUUID(), update = () => {}, now = () => Date.now()} = {}) {
    Object.assign(this, {request: send, storage, results, newId, update, now, state: 'IDLE', snapshot: null, pending: null, busy: false, checking: false, selection: null});
    this.generation = 0; this.waitAbort = new AbortController(); this.inventoryLocks = []; this.inventoryOverflow = false;
  }
  // W2 fix21 (r4 m2): closing the window ends a finished synthesis; its terminal state must not be drawn again into the next window (the
  // reveal of the old result replayed). A synthesis still waiting for its result (pending) keeps its state so the reopened window can go on checking.
  detach() { this.generation++; this.waitAbort.abort(); this.waitAbort = new AbortController(); this.busy = false; this.checking = false; if (!this.pending) { this.state = 'IDLE'; this.detail = null; } }
  emit(state, detail = null) { this.state = state; this.detail = detail; this.update(state, this.snapshot, detail); }
  inventoryLock(actor = this.snapshot) { return this.inventoryLocks.find(lock => sameActor(lock.actor, actor)); }
  get inventoryBlocked() { const lock = this.inventoryLock(); return this.inventoryOverflow || Boolean(lock &&
    (!this.snapshot?.consistent || !(this.snapshot.expiresInMs > 0) || !(this.snapshot.inventoryGeneration > lock.after) || (lock.revision != null && this.snapshot.revision < lock.revision))); }
  lockInventory(actor, generation, revision = null, minimum = generation) {
    let lock = this.inventoryLock(actor);
    const retained = lock && (!sameActor(actor, this.snapshot) || this.inventoryBlocked);
    if (!lock) {
      // Never evict an unresolved fence. Extreme actor churn fails closed until explicit page re-entry.
      if (this.inventoryLocks.length >= 64) { this.inventoryOverflow = true; return; }
      lock = {actor: {charId: actor.charId, accountId: actor.accountId}}; this.inventoryLocks.push(lock);
    }
    lock.after = Math.max(retained ? lock.after ?? 0 : 0, generation);
    lock.minimum = Math.max(retained ? lock.minimum ?? 0 : 0, minimum);
    lock.revision = Math.max(retained ? lock.revision ?? 0 : 0, Number.isSafeInteger(revision) ? revision : 0) || null;
  }
  applyInventory(state) {
    const s = this.snapshot, gen = state?.inventoryGeneration;
    if (!s?.consistent || state?.character?.charId !== s.charId || !Number.isSafeInteger(gen) ||
        gen <= s.inventoryGeneration || !Array.isArray(state.inventory) || state.inventory.some(i => i.inventoryGeneration !== gen)) return false;
    const holdings = synthesisHoldings(state.inventory, s.pools);
    // Compact slots lack rental/favorite/full identity. Never infer identity from index/itemId or replace the service authority with them.
    if (holdings.some(h => h.ineligibilityReason === 'CARD_SYNTHESIS_IDENTITY_UNAVAILABLE')) {
      this.lockInventory(s, gen - 1, state.automationNative?.revision ?? s.revision, gen);
      this.selection = null; this.emit(this.state, this.detail); return false;
    }
    this.snapshot = {...s, inventory: state.inventory, inventoryGeneration: gen, holdings,
      revision: state.automationNative?.revision ?? s.revision, lockedCount: holdings.filter(h => !h.synthesisEligible).reduce((n, h) => n + h.amount, 0)};
    this.selection = null;
    this.emit(this.state, this.detail); return true;
  }
  async read() {
    const owner = captureOwner(), generation = this.generation, s = await this.request('/api/card_synthesis', {signal: this.waitAbort.signal});
    if (generation !== this.generation || !owner()) return s;
    return this.adopt(s);
  }
  // One window (a read or a pushed one) becomes the current one; an older one of the same actor is ignored.
  adopt(s) {
    if (s.charId === this.snapshot?.charId && s.accountId === this.snapshot?.accountId && s.inventoryGeneration < this.snapshot.inventoryGeneration) return s;
    if (!s?.consistent || !(s.expiresInMs > 0)) { this.snapshot = s; this.loadedAt = this.now(); return s; }
    const lock = this.inventoryLock(s);
    // Only this actor's complete one-shot authority may settle its fence. Switching actors never discards another actor's fence.
    // Missing terminal metadata stays conservative; a generation increase remains necessary in that case.
    if (lock && lock.revision != null && s.revision >= lock.revision && s.inventoryGeneration >= lock.minimum &&
        !s.holdings.some(h => h.ineligibilityReason === 'CARD_SYNTHESIS_IDENTITY_UNAVAILABLE'))
      this.inventoryLocks.splice(this.inventoryLocks.indexOf(lock), 1);
    this.snapshot = s; this.loadedAt = this.now(); return s;
  }
  // G8L-211 W-C-16/17: Native pushes the window once a synthesis' result is committed (the page's `service` frame,
  // service-window-push.mjs). Kept when it is this window's and newer; adopted at once while nothing is in flight.
  listenWindows(target = globalThis) { this.windows = true; target.addEventListener?.('native:service', e => this.acceptWindow(e.detail)); }
  acceptWindow(data) {
    if (data?.serviceKind !== 'CARD_SYNTHESIS') return;
    if (data.lost === true) { this.windowLosses = (this.windowLosses ?? 0) + 1; this.windowWake?.(); return; }
    const w = data.window, s = this.snapshot;
    if (!w?.consistent || !sameActor(w, s) || w.revision < s.revision || (w.revision === s.revision && !(w.inventoryGeneration > s.inventoryGeneration))) return;
    this.pushed = w; this.windowWake?.();
    if (!this.pending && !this.busy && !this.checking && !this.selection) { this.adopt(w); this.emit(this.state, this.detail); }
  }
  // After CONFIRMED: the pushed window of that revision, else (lost, an older Native whose revision push came first, no push
  // channel) one read. Waits on pushes only (no timer, no second read).
  async settleWindow(p, revision, signal) {
    const pushed = () => { const w = this.pushed; return sameActor(w, p) && w.revision >= revision ? w : null; };
    const losses = this.windowLosses ?? 0;
    if (this.windows && this.results?.waitJoin && !pushed()) {
      const wait = new AbortController(), end = () => wait.abort(), settled = () => Boolean(pushed()) || (this.windowLosses ?? 0) !== losses;
      signal.addEventListener('abort', end, {once: true}); this.windowWake = () => { if (settled()) end(); };
      try { await waitJoinPastDeadline(this.results, p.commandId, (_c, live) => settled() || Number(live?.rev) >= revision, {charId: p.charId, timeoutMs: null, signal: wait.signal}); }
      finally { this.windowWake = null; signal.removeEventListener('abort', end); }
    }
    if (signal.aborted) return;
    const w = pushed();
    if (w) this.adopt(w); else await this.read();
  }
  async checkInventory() {
    if (this.pending || this.busy || this.checking) return;
    const owner = captureOwner(), generation = this.generation;
    this.checking = true; this.emit(this.state, this.detail);
    try { await this.read(); }
    finally { if (generation === this.generation && owner()) { this.checking = false; this.emit(this.state, this.detail); } }
  }
  async resume() {
    if (this.busy || this.checking) return;
    const owner = captureOwner(), generation = this.generation;
    await this.read(); if (generation !== this.generation || !owner()) return;
    this.pending = null;
    const raw = this.storage.getItem(key(this.snapshot.charId));
    if (raw) {
      try { const p = JSON.parse(raw); if (!uuid(p.commandId) || p.charId !== this.snapshot.charId || p.accountId !== this.snapshot.accountId) throw Error('PENDING_INVALID'); this.pending = p; }
      catch { this.pending = {invalid: true}; this.emit('UNCERTAIN', '待核對合成資料無效'); return; }
      await this.checkResult();
    } else { this.selection = null; this.emit('IDLE'); }
  }
  select(pool, lines, service, batchCount = 1) {
    if (this.busy || this.pending || this.inventoryBlocked) return false;
    this.selection = null;
    this.selection = cardSynthesisPayload(this.snapshot, pool, lines, service, this.newId(), batchCount);
    this.selectionIdentity = {charId: this.snapshot.charId, accountId: this.snapshot.accountId};
    this.emit('READY'); return true;
  }
  async submit() {
    if (this.busy || this.pending || this.inventoryBlocked || !this.selection) return false;
    this.busy = true;
    const owner = captureOwner(), intent = this.selection, generation = this.generation, frame = globalThis.CommandTracking.scope(this.waitAbort.signal), current = () => generation === this.generation && owner() && !frame.signal.aborted;
    try {
      // Lock and acknowledge the click before waiting for fresh authority.
      this.emit('VALIDATING');
      // Choosing quantities can outlast one snapshot; the fresh read below is the freshness gate.
      const freshSnapshot = await this.read(); if (!current()) return false;
      if (this.inventoryBlocked || this.selection !== intent || freshSnapshot !== this.snapshot || !this.snapshot?.consistent || !(this.snapshot.expiresInMs > 0) ||
          this.snapshot.charId !== this.selectionIdentity?.charId || this.snapshot.accountId !== this.selectionIdentity?.accountId)
        throw Error('CARD_SYNTHESIS_SELECTION_STALE');
      // Fresh authority must still admit the exact same intent (same command id).
      const fresh = cardSynthesisPayload(this.snapshot, intent.pool, intent.inputs, this.snapshot.services[0], intent.commandId, intent.batchCount);
      if (JSON.stringify(fresh) !== JSON.stringify(intent)) throw Error('CARD_SYNTHESIS_SELECTION_STALE');
      this.pending = {...intent, charId: this.snapshot.charId, accountId: this.snapshot.accountId};
      this.storage.setItem(key(this.pending.charId), JSON.stringify(this.pending));
      this.emit('SUBMITTING');
      const pending = this.pending;
      const observer = globalThis.CommandTracking.scope(this.waitAbort.signal);
      const transport = globalThis.CommandTracking.scope(this.waitAbort.signal);
      const owns = () => current() && !observer.signal.aborted && this.pending === pending;
      const following = this.results?.wait ? this.checkResult({...pending, status: 'QUEUED'}, observer.signal, transport.abort) : null;
      const finished = following?.then(() => { if (!owns()) transport.abort(); observer.abort(); });
      const sending = (async () => {
        try {
          const posted = await this.request(`/api/ro/agents/${pending.charId}/ownership/commands`, {
            method: 'POST', headers: {'Content-Type': 'application/json'}, body: JSON.stringify(intent),
            signal: transport.signal, commandPost: true });
          if (!owns()) return;
          if (following) { if (posted?.command) this.results.deliver?.({command: posted.command}); await finished; }
          else await this.checkResult(posted?.command, observer.signal, transport.abort);
        } catch (error) {
          if (!owns()) return;
          if (transport.signal.aborted && (error?.name === 'AbortError' || error?.code === 'CANCELLED')) { if (finished) await finished; return; }
          // W2 fix21 (r4 M3): the refusal aborts the observer, so checkResult ends without drawing. The final drawing (submit's finally) must be
          // made after it ended, or it sees checking true and locked() (which includes checking) greys the buttons for good.
          if (commandAdmissionRefused(error)) { observer.abort(); this.finish('REJECTED', refusalReason(error)); if (finished) await finished; }
          else this.emit('UNCERTAIN', error.message);
        } finally { transport.abort(); if (!following) observer.abort(); }
      })();
      await (finished ? Promise.race([sending, finished]) : sending);
      return true;
    } catch (error) {
      if (!current()) return false;
      if (this.pending) this.emit('UNCERTAIN', error.message);
      else { this.selection = null; this.emit('REJECTED', error.message); }
      return false;
    } finally { if (current()) { this.busy = false; this.emit(this.state, this.detail); } frame.abort(); } // W2 fix15: finish() cleared pending; the last drawing must see busy off
  }
  finish(state, detail) { this.storage.removeItem(key(this.pending.charId)); this.pending = null; this.selection = null; this.emit(state, detail); }
  // G8L-211: no status polling. The POST response (C12) or one explicit read, then the pushed `command` rows, classified by
  // commandOutcome (W2-B).
  async checkResult(first = null, signal = this.waitAbort.signal, onTerminal = () => {}) {
    if (!this.pending || this.pending.invalid || this.checking) return;
    this.checking = true;
    const owner = captureOwner(), generation = this.generation, current = () => generation === this.generation && owner() && !signal.aborted;
    try {
      const p = this.pending;
      if (first && first.commandId !== p.commandId) { this.emit('UNCERTAIN', '回執身分不符'); return; }
      const {verdict} = await followCommand({first,
        read: async () => (await this.request(`/api/ro/agents/${p.charId}/ownership/commands/${p.commandId}`, {signal: this.waitAbort.signal})).command,
        results: this.results, commandId: p.commandId, timeoutMs: 15000, signal, isCurrent: current,
        onDeadline: () => { if (current()) { this.busy = false; this.emit('CHECKING', COMMAND_OUTCOME_TEXT.CHECKING); } }, // W2 fix4: keep awaiting the push
        decide: async c => {
          if (isNotDelivered(c, p)) { onTerminal(); this.finish('REJECTED', '沒有送達，請再試一次'); return 'stop'; }
          if (c?.status === 'ABANDONED' || c?.commandId !== p.commandId || c.action !== CARD_SYNTHESIS_ACTION) { this.emit('UNCERTAIN', '回執身分不符'); return 'stop'; }
          const outcome = commandOutcome(c);
          if (['CONFIRMED', 'REJECTED', 'UNKNOWN_CLOSED'].includes(outcome)) onTerminal();
          if (outcome === 'REJECTED') {
            if (c.reasonCode === 'CARD_SYNTHESIS_INPUT_DELETE_FAILED') this.lockInventory(p, p.inventoryGeneration, c.resultingRevision);
            this.finish('REJECTED', c.reasonCode); return 'stop';
          }
          if (outcome === 'UNKNOWN_CLOSED') { this.finish('CLOSED', COMMAND_OUTCOME_TEXT.UNKNOWN_CLOSED); return 'stop'; }
          if (outcome === 'UNCERTAIN') { this.emit('UNCERTAIN', COMMAND_OUTCOME_TEXT.UNCERTAIN); return 'wait'; }
          if (c.status === 'CONFIRMED') {
            if (!receiptMatches(c.receipt, p) || c.resultingRevision !== c.receipt.resultingRevision) { this.emit('UNCERTAIN', '回執尚未可核對'); return 'stop'; }
            // A restored command can outlive its exact post-transaction window.
            // A later authoritative window retires only this matched receipt. It
            // cannot prove current ownership of the prizes, so do not replay them.
            const newerWindow = s => s?.consistent === true && sameActor(s, p) &&
              s.expiresInMs > 0 && Number.isSafeInteger(s.revision) && Number.isSafeInteger(s.inventoryGeneration) &&
              s.revision >= c.receipt.resultingRevision && s.inventoryGeneration >= c.receipt.inventoryGenerationAfter &&
              (s.revision > c.receipt.resultingRevision || s.inventoryGeneration > c.receipt.inventoryGenerationAfter);
            if (newerWindow(this.snapshot)) {
              const fresh = await this.read();
              if (!current()) return 'stop';
              if (fresh !== this.snapshot) { this.emit('RECONCILING', '請核對最新背包'); return 'stop'; }
            }
            else await this.settleWindow(p, c.receipt.resultingRevision, signal);
            if (!current()) return 'stop';
            if (newerWindow(this.snapshot) && !this.inventoryBlocked) {
              const pool = this.snapshot.pools?.find(row => row.name === c.receipt.pool);
              const upgrade = c.receipt.upgrade;
              if (pool && pool.poolSize === c.receipt.poolSize &&
                  pool.inputCount * p.batchCount === c.receipt.inputCount &&
                  (pool.upgrade ? pool.upgrade.targetPool === upgrade?.targetPool &&
                    pool.upgrade.chanceBasisPoints === upgrade?.chanceBasisPoints : upgrade === null) &&
                  c.receipt.results.every(r => this.snapshot.pools.some(row => row.name === r.pool && row.cards.includes(r.itemId)))) {
                this.finish('CLOSED', '上次合成已完成，背包已更新。請重新選卡。');
                return 'stop';
              }
            }
            if (cardSynthesisReadbackReady(this.snapshot, c.receipt, p)) { this.finish('CONFIRMED', c.receipt); return 'stop'; }
            this.emit('RECONCILING', '請使用「檢查結果」追蹤原合成'); return 'stop';
          }
          if (outcome === 'PENDING') { this.emit('WAITING_CONFIRMATION'); return 'wait'; }
          this.emit('UNCERTAIN', '合成狀態待確認'); return 'stop';
        }});
      if (current() && verdict === 'timeout') this.emit('UNCERTAIN', '請使用「檢查結果」追蹤原合成'); // only without a push channel
    } catch (error) { if (current()) this.emit('UNCERTAIN', error.message); }
    finally { if (generation === this.generation && owner()) { this.checking = false; if (current()) this.emit(this.state, this.detail); } }
  }
}
