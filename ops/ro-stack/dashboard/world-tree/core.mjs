// CI-824-TW World Tree priced-command service core (template priced-command-service@1).
// Native owns identity, Zeny, items, capacity, legality and every result. This module
// shapes the player's intent, re-checks it against fresh authority and verifies the
// receipt plus authoritative readback. It never computes a price or a result.
import {commandResults, followCommand, commandOutcome} from '../command-wait.mjs';
import {COMMAND_OUTCOME_TEXT} from '../command-outcome.mjs';
import {uuid, version} from '../refine-contract.mjs';
import {stateFetch} from '../state-write.mjs';
import {readResponseJson} from '../http-read.mjs';
const int = (x, min = 0) => Number.isSafeInteger(x) && x >= min;
const stable = v => JSON.stringify(v, (k, x) => x && typeof x === 'object' && !Array.isArray(x)
  ? Object.fromEntries(Object.keys(x).sort().map(n => [n, x[n]])) : x);
export const BASE_INTENT_KEYS = Object.freeze(['action', 'commandId', 'expectedRevision', 'npcName', 'targetMap', 'inventoryGeneration']);
export const COMMON_REASONS = Object.freeze({
  ZENY_INSUFFICIENT: 'Zeny 不足', INVENTORY_FULL: '背包沒有空格', WEIGHT_LIMIT: '負重不足',
  ITEM_INSUFFICIENT: '所需物品不足', STALE_INVENTORY_GENERATION: '背包已變動，請重新選擇',
  SERVICE_SELECTION_STALE: '資料已更新，請重新選擇', SERVICE_FEE_PENDING: '此服務費用尚未設定，暫不開放',
  SERVICE_NOT_OPEN: '此服務目前未開放', SERVICE_NOT_AT_NPC: '請先前往服務 NPC',
  SERVICE_RESULT_UNKNOWN: '伺服器結果待核對',
  SERVICE_PENDING_ELSEWHERE: '另一個視窗的請求仍在核對，請在原視窗查看結果',
});

// Fail closed: only an ENABLED service with a positive, explicitly set Zeny fee is open.
export function availability(service) {
  if (service?.open !== 'ENABLED') return 'DISABLED';
  return service.fee?.status === 'SET' && int(service.fee.zeny, 1) ? 'OPEN' : 'FEE_PENDING';
}

export function serviceSnapshot({service, handler, charId, accountId, state, live, model, maxAgeMs}) {
  const no = reason => ({serviceId: service?.serviceId ?? null, charId, accountId, consistent: false, available: false, reason});
  if (!service || handler?.HANDLER?.id !== service.handlerId) return no('SERVICE_UNKNOWN');
  const open = availability(service);
  if (open !== 'OPEN') return no(open === 'FEE_PENDING' ? 'SERVICE_FEE_PENDING' : 'SERVICE_NOT_OPEN');
  if (!state || state.charId !== charId || state.accountId !== accountId || !state.agentEnabled ||
      state.controlOwner !== 'SERVER_AGENT' || state.ownershipState !== 'SERVER_AGENT') return no('SERVICE_OWNER_UNAVAILABLE');
  const fresh = age => Number.isFinite(age) && age >= 0 && age <= maxAgeMs;
  if (!live?.resident || live.accountId !== accountId || !fresh(live.ageMs) || !int(live.zeny) ||
      !model?.character || !Array.isArray(model.inventory)) return no('SERVICE_READBACK_UNAVAILABLE');
  const revision = version(state.revision), generation = version(model.character.inventoryGeneration);
  if (revision === null || !generation || version(live.revision) !== revision ||
      version(model.character.revision) !== revision ||
      model.inventory.some(i => version(i.inventoryGeneration) !== generation)) return no('SERVICE_SNAPSHOT_STALE');
  const atService = live.map === service.targetMap;
  const endpoint = {npcName: service.npcName, targetMap: service.targetMap, displayName: service.displayName};
  return {serviceId: service.serviceId, kind: service.kind, title: service.title, charId, accountId, revision,
    inventoryGeneration: generation, zeny: live.zeny, map: live.map, consistent: true, available: atService,
    reason: atService ? null : 'SERVICE_NOT_AT_NPC', fee: service.fee.zeny,
    options: handler.project(model, service.params), inventory: model.inventory,
    services: atService ? [endpoint] : [], expiresInMs: maxAgeMs - live.ageMs};
}

export function servicePayload(snapshot, handler, service, selection, commandId) {
  const stale = () => { throw Error('SERVICE_SELECTION_STALE'); };
  if (!snapshot?.consistent || !snapshot.available || !uuid(commandId) || !snapshot.services?.length ||
      snapshot.serviceId !== service.serviceId || availability(service) !== 'OPEN') stale();
  const keys = handler.HANDLER.selectionKeys, fields = handler.buildSelection(snapshot, selection, service.params);
  if (!fields || Object.keys(fields).length !== keys.length || keys.some(k => !(k in fields))) stale();
  if (snapshot.zeny < service.fee.zeny) throw Error('ZENY_INSUFFICIENT');
  const [endpoint] = snapshot.services;
  return {action: handler.HANDLER.action, commandId, expectedRevision: snapshot.revision, npcName: endpoint.npcName,
    targetMap: endpoint.targetMap, inventoryGeneration: snapshot.inventoryGeneration, ...fields};
}

// Server-side admission against the fresh snapshot. Unknown fields (fees, results,
// rewards) are rejected; the rebuilt intent must equal what the player submitted.
export function validateServiceIntent(snapshot, handler, service, body) {
  const keys = handler.HANDLER.selectionKeys, allowed = [...BASE_INTENT_KEYS, ...keys];
  if (!body || typeof body !== 'object' || Object.keys(body).some(k => !allowed.includes(k)) ||
      body.action !== handler.HANDLER.action || version(body.expectedRevision) !== snapshot?.revision ||
      version(body.inventoryGeneration) !== snapshot.inventoryGeneration ||
      !snapshot.services?.some(s => s.npcName === body.npcName && s.targetMap === body.targetMap))
    throw Error('SERVICE_SELECTION_STALE');
  const selection = Object.fromEntries(keys.map(k => [k, body[k]]));
  const intent = servicePayload(snapshot, handler, service, selection, body.commandId);
  if (stable(Object.fromEntries(keys.map(k => [k, intent[k]]))) !== stable(selection)) throw Error('SERVICE_SELECTION_STALE');
  return intent;
}

export function parseServiceReceipt(handler, service, v) {
  if (!v || v.status !== 'CONFIRMED' || v.operation !== handler.HANDLER.operation || !uuid(v.commandId) ||
      v.npcName !== service.npcName || v.targetMap !== service.targetMap ||
      !['inventoryGenerationBefore', 'inventoryGenerationAfter', 'resultingRevision'].every(k => int(v[k], 1)) ||
      !['zenyCost', 'zenyBefore', 'zenyAfter'].every(k => int(v[k])) || v.zenyCost !== service.fee?.zeny ||
      v.zenyCost < 1 || v.zenyAfter !== v.zenyBefore - v.zenyCost ||
      v.inventoryGenerationAfter <= v.inventoryGenerationBefore || !handler.parseReceipt(v, service.params)) return null;
  return v;
}

export function receiptMatches(handler, service, receipt, pending) {
  return !!parseServiceReceipt(handler, service, receipt) && receipt.commandId === pending.commandId &&
    receipt.npcName === pending.npcName && receipt.targetMap === pending.targetMap &&
    receipt.inventoryGenerationBefore === pending.inventoryGeneration &&
    receipt.resultingRevision > pending.expectedRevision && handler.receiptMatches(receipt, pending);
}

export function readbackReady(handler, service, snapshot, receipt, pending) {
  return !!snapshot?.consistent && snapshot.charId === pending.charId && snapshot.accountId === pending.accountId &&
    receiptMatches(handler, service, receipt, pending) && snapshot.revision === receipt.resultingRevision &&
    snapshot.inventoryGeneration === receipt.inventoryGenerationAfter && snapshot.zeny === receipt.zenyAfter &&
    handler.readbackReady(snapshot, receipt, pending);
}

async function request(path, options) {
  // Only one-shot reads have a deadline; preserve the existing POST transport below.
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
  const response = await stateFetch(path, {credentials: 'same-origin', cache: 'no-store', ...options});
  const body = await response.json();
  if (!response.ok) throw Object.assign(Error(body.error || `HTTP ${response.status}`), {status: response.status});
  return body;
}

// The command id is persisted before the POST. Retries, reloads and reopened windows
// only re-read that id; nothing resends. Only a terminal Native rejection unlocks it.
// A confirmed receipt is kept until the player acknowledges it, so closing the window
// or skipping the reveal shows the same server result again.
export class WorldTreeServiceController {
  constructor({service, handler, request: send = request, storage = globalThis.localStorage,
    newId = () => crypto.randomUUID(), update = () => {}, now = () => Date.now()}) {
    Object.assign(this, {service, handler, request: send, storage, newId, update, now,
      state: 'IDLE', detail: null, snapshot: null, pending: null, selection: null, result: null, busy: false, checking: false});
    this.generation = 0; this.waitAbort = new AbortController();
  }
  get path() { return `/api/${this.service.kind.toLowerCase()}`; }
  key(kind, charId) { return `world-tree-${kind}-${this.service.serviceId}-${charId}`; }
  detach() { this.generation++; this.waitAbort.abort(); this.waitAbort = new AbortController(); this.busy = false; this.checking = false; }
  emit(state, detail = null) { this.state = state; this.detail = detail; this.update(state, this.snapshot, detail); }
  pendingVerification(detail, mutationUnknown = false) {
    if (this.pending && !this.pending.invalid) {
      this.pending.verificationPending = true;
      if (mutationUnknown) this.pending.mutationUnknown = true;
      this.storage.setItem(this.key('pending', this.pending.charId), JSON.stringify(this.pending));
    }
    this.emit('PENDING_VERIFICATION', detail);
  }
  async read() { const generation = this.generation, s = await this.request(this.path, {signal: this.waitAbort.signal}); if (generation !== this.generation) return s; this.snapshot = s; this.loadedAt = this.now(); return s; }
  async resume() {
    if (this.busy || this.checking) return;
    const generation = this.generation;
    await this.read(); if (generation !== this.generation) return;
    this.pending = null; this.result = null;
    const charId = this.snapshot.charId, raw = this.storage.getItem(this.key('pending', charId));
    if (raw) {
      try {
        const p = JSON.parse(raw);
        if (!uuid(p.commandId) || p.charId !== charId || p.accountId !== this.snapshot.accountId ||
            p.action !== this.handler.HANDLER.action) throw Error('PENDING_INVALID');
        this.pending = p;
      } catch { this.pending = {invalid: true}; this.pendingVerification('PENDING_INVALID'); return; }
      await this.checkResult(); return;
    }
    const kept = this.storage.getItem(this.key('result', charId));
    if (kept) {
      try { this.result = JSON.parse(kept); this.emit('CONFIRMED', {receipt: this.result, replay: true}); return; }
      catch { this.storage.removeItem(this.key('result', charId)); }
    }
    this.selection = null; this.emit('IDLE');
  }
  select(selection) {
    if (this.busy || this.pending) return false;
    this.selection = null;
    this.selection = servicePayload(this.snapshot, this.handler, this.service, selection, this.newId());
    this.emit('READY'); return true;
  }
  async submit() {
    if (this.busy || this.pending || !this.selection) return false;
    this.busy = true;
    const intent = this.selection, generation = this.generation, current = () => generation === this.generation;
    try {
      if (this.now() - this.loadedAt >= this.snapshot.expiresInMs) throw Error('SERVICE_SELECTION_STALE');
      await this.read(); if (!current()) return false;
      const keys = this.handler.HANDLER.selectionKeys;
      const fresh = servicePayload(this.snapshot, this.handler, this.service,
        Object.fromEntries(keys.map(k => [k, intent[k]])), intent.commandId);
      if (stable(fresh) !== stable(intent)) throw Error('SERVICE_SELECTION_STALE');
      // Another tab may have persisted a request this tab has not resumed yet.
      if (this.storage.getItem(this.key('pending', this.snapshot.charId))) throw Error('SERVICE_PENDING_ELSEWHERE');
      this.pending = {...intent, charId: this.snapshot.charId, accountId: this.snapshot.accountId};
      this.storage.setItem(this.key('pending', this.pending.charId), JSON.stringify(this.pending));
      this.emit('SUBMITTING');
      let posted;
      try {
        posted = await this.request(`/api/ro/agents/${this.pending.charId}/ownership/commands`, {
          method: 'POST', headers: {'Content-Type': 'application/json'}, body: JSON.stringify(intent)});
      } catch (error) { if (current()) this.pendingVerification(error.message); return true; }
      if (!current()) return true;
      await this.checkResult(posted?.command); return true;
    } catch (error) {
      if (!current()) return false;
      if (this.pending) this.pendingVerification(error.message);
      else { this.selection = null; this.emit('REJECTED', error.message); }
      return false;
    } finally { if (current()) { this.busy = false; this.emit(this.state, this.detail); } }
  }
  finish(state, detail) {
    const charId = this.pending.charId;
    if (state === 'CONFIRMED') { this.result = detail; this.storage.setItem(this.key('result', charId), JSON.stringify(detail)); }
    this.storage.removeItem(this.key('pending', charId));
    this.pending = null; this.selection = null;
    this.emit(state, state === 'CONFIRMED' ? {receipt: detail, replay: false} : detail);
  }
  acknowledge() {
    if (!this.result || !this.snapshot) return;
    this.storage.removeItem(this.key('result', this.snapshot.charId)); this.result = null; this.emit('IDLE');
  }
  // G8L-211 W2-B: the POST response (C12) or one explicit read, then pushed rows until settled; classified by commandOutcome.
  async checkResult(first = null) {
    if (!this.pending || this.pending.invalid || this.checking) return;
    this.checking = true;
    const generation = this.generation, current = () => generation === this.generation;
    try {
      const p = this.pending, action = this.handler.HANDLER.action;
      {
        let last = null;
        await followCommand({first, results: commandResults(), commandId: p.commandId, timeoutMs: 30_000, signal: this.waitAbort.signal, isCurrent: current,
          onDeadline: () => this.emit('CHECKING'), // W2 fix4: 結果確認中, the pushed result is still awaited
          read: async () => (await this.request(`/api/ro/agents/${p.charId}/ownership/commands/${p.commandId}`, {signal: this.waitAbort.signal})).command,
          decide: c => {
            last = c;
            if (c?.commandId !== p.commandId || c.action !== action) return 'stop';
            const outcome = commandOutcome(c);
            if (outcome === 'UNCERTAIN') { this.pendingVerification('SERVICE_RESULT_UNKNOWN'); return 'wait'; }
            return outcome === 'PENDING' ? 'wait' : 'stop';
          }});
        if (!current()) return;
        const c = last;
        if (c?.commandId !== p.commandId || c.action !== action) { this.pendingVerification('RECEIPT_IDENTITY_MISMATCH'); return; }
        const outcome = commandOutcome(c);
        if (outcome === 'UNKNOWN_CLOSED') { this.finish('CLOSED', COMMAND_OUTCOME_TEXT.UNKNOWN_CLOSED); return; }
        if (outcome === 'UNCERTAIN') { this.pendingVerification('SERVICE_RESULT_UNKNOWN', true); return; }
        if (c.status === 'REJECTED' || outcome === 'REJECTED') {
          if (p.mutationUnknown) this.pendingVerification('SERVICE_RESULT_UNKNOWN');
          else this.finish('REJECTED', c.reasonCode);
          return;
        }
        if (c.status === 'CONFIRMED') {
          if (!receiptMatches(this.handler, this.service, c.receipt, p) || c.resultingRevision !== c.receipt.resultingRevision) {
            this.pendingVerification('RECEIPT_NOT_VERIFIABLE', true); return;
          }
          await this.read(); if (!current()) return;
          if (readbackReady(this.handler, this.service, this.snapshot, c.receipt, p)) { this.finish('CONFIRMED', c.receipt); return; }
          this.pendingVerification('READBACK_PENDING', true);
        } else if (['QUEUED', 'ACCEPTED'].includes(c.status)) {
          if (p.verificationPending) this.pendingVerification('CHECK_AGAIN');
          else this.emit('WAITING_CONFIRMATION');
        } else { this.pendingVerification('STATUS_UNKNOWN'); return; }
      }
      this.pendingVerification('CHECK_AGAIN');
    } catch (error) { if (current()) this.pendingVerification(error.message); }
    finally { if (current()) { this.checking = false; this.emit(this.state, this.detail); } }
  }
}
