import {commandResults, waitForCommand} from './command-wait.mjs';
import {SERVICE_KINDS, serviceEntryPayload, serviceEntryReady, serviceEntryPresentation} from './service-entry-contract.mjs';
import {stateFetch} from './state-write.mjs';
const key = id => `service-entry-pending-${id}`;
const readyKey = id => `service-entry-ready-${id}`;
export async function serviceRequest(path, options = {}) {
  const abort = new AbortController(), timer = setTimeout(() => abort.abort(), 12000);
  try {
    const response = await stateFetch(path, {credentials:'same-origin', ...options, signal:abort.signal});
    const data = await response.json();
    if (!response.ok) { const error = Error(data.error || `HTTP ${response.status}`); error.status = response.status; throw error; }
    return data;
  } finally { clearTimeout(timer); }
}
// Closing the view invalidates callbacks only. It never cancels a Native command.
export class ServiceEntrySession {
  constructor({request = serviceRequest, storage = sessionStorage,
    newId = () => crypto.randomUUID(), update = () => {}} = {}) {
    Object.assign(this, {request, storage, newId, update});
    this.generation = 0; this.busy = false; this.state = 'IDLE';
  }
  emit(state, detail) { this.state = state; this.update(state, detail); }
  detach() { this.generation++; this.busy = false; }
  // owns(): the caller's World Tree lock token is still held; checked before every side-effect POST.
  async enter(serviceKind, charId, play, {restore = false, controllerHint = null, owns = () => true} = {}) {
    if (this.busy || !SERVICE_KINDS.includes(serviceKind)) return false;
    this.busy = true;
    const ticket = ++this.generation, current = () => ticket === this.generation;
    // Use the already-rendered controller only for an inert first frame. Fresh
    // ownership, command receipt and readback below still gate all interaction.
    this.emit(serviceEntryPresentation(controllerHint, charId) === 'LOCAL' ? 'LOCAL_PENDING' : 'TRANSITION');
    let mediaResult, media, terminalConfirmed = false, presentation = 'DEFERRED';
    const startMedia = () => {
      media ??= Promise.resolve().then(play).catch(() => 'failed').then(r => {mediaResult = r;});
    };
    try {
      if (!Number.isSafeInteger(charId) || charId <= 0) throw Error('SERVICE_CHARACTER_UNAVAILABLE');
      let intent, result;
      const pending = this.storage.getItem(key(charId));
      const settled = restore && !pending ? this.storage.getItem(readyKey(charId)) : null;
      const raw = pending || settled;
      if (raw) {
        intent = JSON.parse(raw);
        const {charId: storedCharId, presentation: savedPresentation, ...body} = intent;
        serviceEntryPayload(body);
        if (storedCharId !== charId || intent.serviceKind !== serviceKind) throw Error('SERVICE_PREVIOUS_ENTRY_PENDING');
        if (savedPresentation !== undefined && !['FULL','LOCAL','DEFERRED'].includes(savedPresentation))
          throw Error('SERVICE_PRESENTATION_INVALID');
        // Legacy pending entries retain their full-playback obligation.
        presentation = savedPresentation ?? 'FULL';
        if (presentation === 'FULL' && !settled) startMedia();
      } else {
        let {ownership} = await this.request(`/api/ro/agents/${charId}/ownership`);
        let controller = controllerHint;
        if (!current()) return false;
        if (ownership?.charId === charId && ownership.agentMode === 'SERVICE_FAILED') {
          // A failed earlier service keeps the character in SERVICE_FAILED and Native refuses new
          // entries. Release it with the player's own stop command, then enter on the fresh revision.
          let stopped = await this.request('/api/automation', {method:'POST', headers:{'Content-Type':'application/json'},
            body:JSON.stringify({action:'stop', commandId:this.newId()})});
          if (['REJECTED','FAILED','CANCELLED'].includes(stopped.command?.status))
            throw Error('SERVICE_PREVIOUS_FAILURE_UNRESOLVED');
          // A queued stop is still pending. Its Native command push carries the
          // settled projection; never re-read ownership or resend the stop.
          if (stopped.command && stopped.command.status !== 'CONFIRMED') {
            const command = await waitForCommand(commandResults(), stopped.command.commandId, {
              timeoutMs: 12000, until: row => row.charId === charId && (
                ['REJECTED','FAILED','CANCELLED'].includes(row.status) ||
                (row.status === 'CONFIRMED' && row.action === 'stop_farm' && row.controller?.charId === charId &&
                  row.controller.agentMode === 'PERSISTENT_IDLE' && row.controller.revision === row.resultingRevision)),
            });
            if (!current()) return false;
            if (command?.status !== 'CONFIRMED' || command.action !== 'stop_farm' ||
                command.controller?.charId !== charId || command.controller.revision !== command.resultingRevision)
              throw Error('SERVICE_PREVIOUS_FAILURE_UNRESOLVED');
            stopped = {controller: command.controller, ownership: {
              ...command.controller, owner: command.controller.controller,
            }};
          }
          // Stop must carry its projection; no post-action readback.
          ownership = stopped.ownership;
          if (!current()) return false;
          if (ownership?.charId !== charId || ownership.agentMode !== 'PERSISTENT_IDLE' ||
              (stopped.command && (stopped.command.charId !== charId || stopped.command.action !== 'stop_farm' ||
                stopped.command.resultingRevision !== ownership.revision)))
            throw Error('SERVICE_PREVIOUS_FAILURE_UNRESOLVED');
          controller = stopped.controller;
          if (!current()) return false;
        }
        // Native service_enter interrupts supply/combat and owns teleport/fees.
        // Submit that one intent immediately; stale supply readback cannot gate it.
        if (ownership?.charId !== charId || ownership.owner !== 'SERVER_AGENT' ||
            ownership.ownershipState !== 'SERVER_AGENT' || !ownership.agentEnabled) throw Error('SERVICE_OWNER_UNAVAILABLE');
        const body = {action:'service_enter', commandId:this.newId(), expectedRevision:ownership.revision, serviceKind};
        presentation = serviceEntryPresentation(controller, charId);
        if(presentation === 'LOCAL')this.emit('LOCAL_PENDING');
        else {this.localCharId=null;this.emit('TRANSITION');}
        if(restore && presentation==='DEFERRED')throw Error('SERVICE_CONTROLLER_UNAVAILABLE');
        if (presentation === 'FULL') startMedia();
        serviceEntryPayload(body); intent = {charId, presentation, ...body};
        if (!owns()) throw Error('WORLD_TREE_TELEPORT_BUSY');
        this.storage.setItem(key(charId), JSON.stringify(intent));
        try {
          result = await this.request(`/api/ro/agents/${charId}/ownership/commands`, {
            method:'POST', headers:{'Content-Type':'application/json'}, body:JSON.stringify(body)});
        } catch (error) {
          // Definitive admission failures have no queued operation. Ambiguous
          // transport failures retain the ID and are reconciled by GET on retry.
          // A rate limiter can reject a duplicate while the original request
          // is still being admitted. Keep its ID until receipt/404 reconciliation.
          if ([403,409,422].includes(error.status) && error.message !== 'idempotency_conflict') this.storage.removeItem(key(charId));
          throw error;
        }
      }
      if (current()) {
        if(media && mediaResult && !['ended','cancelled'].includes(mediaResult))throw Error('SERVICE_ANIMATION_INCOMPLETE');
        // A resumed intent gets one lookup. A new intent consumes its POST result.
        // A missing admission on an explicit retry may replay the same ID once;
        // its POST response is consumed directly, without a second lookup.
        if (!result) {
          try {result = await this.request(`/api/ro/agents/${charId}/ownership/commands/${intent.commandId}`);}
          catch (error) {
            if (!current() || error.status !== 404 || settled) throw error;
            if (!owns()) throw Error('WORLD_TREE_TELEPORT_BUSY');
            const {charId: ignoredCharId, presentation: ignoredPresentation, ...body} = intent;
            result = await this.request(`/api/ro/agents/${charId}/ownership/commands`, {
              method:'POST', headers:{'Content-Type':'application/json'}, body:JSON.stringify(body)});
          }
        }
        const ready = command => serviceEntryReady(command, command?.snapshot, intent, command?.controller);
        const failed = command => ['REJECTED','FAILED','CANCELLED'].includes(command?.status);
        let command = result?.command ? {...result.command,
          snapshot: result.snapshot ?? result.command.snapshot,
          controller: result.controller ?? result.command.controller} : null;
        if (!ready(command) && !failed(command)) command = await waitForCommand(commandResults(), intent.commandId,
          {timeoutMs: 90000, until: row => row.charId === charId && (ready(row) || failed(row))}) ?? command;
        if (!current()) return false;
        if (command?.commandId !== intent.commandId || command.charId !== charId || command.action !== 'service_enter')
          throw Error('SERVICE_RECEIPT_MISMATCH');
        if (failed(command)) {
          this.storage.removeItem(key(charId)); throw Error(command.reasonCode || 'SERVICE_ENTRY_REJECTED');
        }
        if (command.status === 'CONFIRMED') {
          terminalConfirmed = true;
          if (!settled && command.receipt?.entryMode !== 'SAME_MAP') startMedia();
          await media;
          const {snapshot, controller} = command;
          if (!current()) return false;
          if (serviceEntryReady(command, snapshot, intent, controller)) {
            // A new entry needs the validated same-Hub receipt to waive its film.
            // A settled view only reopens after the original receipt and live readback match.
            if (!settled && command.receipt.entryMode !== 'SAME_MAP') startMedia();
            if (!media) mediaResult = settled ? 'restored' : 'local';
            if (!mediaResult) this.emit('WAITING_MEDIA');
            await media;
            if (!current() || mediaResult === 'cancelled') return false;
            if(mediaResult !== 'ended' && mediaResult !== 'restored' && !(mediaResult === 'local' && command.receipt.entryMode === 'SAME_MAP'))
              throw Error('SERVICE_ANIMATION_INCOMPLETE');
            // The authoritative response/push projection and receipt gate mount.
            const [latest, latestController] = [snapshot, controller];
            if (!current()) return false;
            if (serviceEntryReady(command, latest, intent, latestController)) {
              // Keep only the lookup identity for a settled view. Restore must revalidate
              // the original server receipt and current readback, with no activation/film.
              this.storage.setItem(readyKey(charId), JSON.stringify(intent));
              this.storage.removeItem(key(charId));
              this.localCharId=latest.map==='g8l_hub'?charId:null;
              this.emit('READY', {snapshot:latest, receipt:command.receipt, mediaResult}); return true;
            }
          }
        } else if (!['QUEUED','ACCEPTED'].includes(command.status)) throw Error('SERVICE_STATUS_UNKNOWN');
        this.emit('WAITING_ARRIVAL'); // Native #55 result/readback pending, no polling.
      }
      if (current()) {
        // A terminal operation is safe to replace on an explicit retry. Never
        // replace QUEUED/ACCEPTED or a transport-ambiguous operation.
        if (terminalConfirmed) this.storage.removeItem(key(charId));
        throw Error('SERVICE_ENTRY_WAIT_TIMEOUT');
      }
    } catch (error) {
      // Once started, let the one film finish even when admission fails early.
      // Failed playback is never an alternate path into a service UI.
      if(current() && media)await media;
      if(current())this.emit('ERROR',media && mediaResult && !['ended','cancelled'].includes(mediaResult)
        ? 'SERVICE_ANIMATION_INCOMPLETE' : error.message);
    }
    finally { if (current()) this.busy = false; }
    return false;
  }
  leave(charId) {
    // Uncertain/pending entries survive navigation and reload; READY is a settled entry.
    if (this.state === 'READY') this.storage.removeItem(key(charId));
    this.storage.removeItem(readyKey(charId));
    this.detach();
  }
}
