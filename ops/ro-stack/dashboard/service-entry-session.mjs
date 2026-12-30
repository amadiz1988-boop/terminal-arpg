import {commandResults, commandOutcome, waitJoinPastDeadline} from './command-wait.mjs';
import {isNotDelivered} from './command-outcome.mjs';
import {SERVICE_KINDS, SERVICE_HUB_MAP, serviceEntryPayload, serviceEntryPresentation, serviceEntryLiveVerdict,
  serviceSnapshotMatches} from './service-entry-contract.mjs';
import {stateFetch} from './state-write.mjs';
import {requestResponseJson} from './http-read.mjs';
import {requestCommandResponseJson, commandAdmissionRefused} from './command-post.mjs';
import {settledTravelRow} from './manual-travel-settled.mjs';
import {jobChangeSnapshot, jobChangePayload} from './job-change-contract.mjs';
const key = id => `service-entry-pending-${id}`;
// Only a settled window's explicit reopen reads its service context here; new entries use the receipt.
export const serviceSnapshotPath = kind => `/api/${String(kind).toLowerCase()}${kind === 'MERCHANT' ? '?view=state' : ''}`;
const readyKey = id => `service-entry-ready-${id}`;
export async function serviceRequest(path, options = {}) {
  const {command, ...request} = options;
  const transport = command === true ? requestCommandResponseJson : requestResponseJson;
  const {response, data, acceptanceUnknown} = await transport(stateFetch, path, {credentials:'same-origin', ...request});
  if (!response.ok) throw Object.assign(Error(data?.error || `HTTP ${response.status}`),
    {status: response.status, code: data?.code ?? data?.error, payload: data, data, acceptanceUnknown});
  return data;
}
export function serviceCommandScope(signal = null) {
  const scope = globalThis.CommandTracking.scope(signal), writer = globalThis.stateWriter, token = writer?.token();
  return {...scope, isCurrent: () => !scope.signal.aborted && globalThis.stateWriter === writer &&
    (!writer || writer.token() === token && writer.isCurrent?.() !== false)};
}
// Admission and result are independent: install the original-ID join before touching HTTP.
// A terminal/arrival can complete a command even if its POST response never returns.
export async function postServiceCommand(request, path, options, {charId, commandId, signal, isCurrent = () => true,
  until = row => ['CONFIRMED','REJECTED','UNKNOWN_CLOSED'].includes(commandOutcome(row)),
  timeoutMs = 30000, onDeadline = () => {}, results = commandResults()} = {}) {
  const scope = serviceCommandScope(signal), current = () => scope.isCurrent() && isCurrent();
  if (!results?.waitJoin) {
    try { return await request(path, {...options, command: true, signal: scope.signal, isCurrent: current}); }
    finally { scope.abort(); }
  }
  const joined = waitJoinPastDeadline(results, commandId, until, {charId, timeoutMs,
    signal: scope.signal, isCurrent: current, onDeadline}).then(hit => hit ? {command: hit.command, live: hit.live} : null);
  const posted = Promise.resolve().then(() => {
    if (!current()) return null;
    return request(path, {...options, command: true, signal: scope.signal, isCurrent: current});
  }).then(result => {
    if (!current()) return null;
    const row = result?.command ?? result;
    if (row?.commandId === commandId && Number(row.charId) === charId)
      results.deliver?.({command: result?.controller ? {...row, controller: result.controller} : row});
    return result;
  }).catch(error => {
    if (!current()) return null;
    const row = error.payload?.command ?? error.data?.command;
    if (row?.commandId === commandId && Number(row.charId) === charId) results.deliver?.({command: row});
    // G6: a manual travel press the server ended with its own body (settled) has no pushed row to wait for: close the join here.
    const ended = settledTravelRow(error, commandId, charId);
    if (ended) {
      // Same rule as app.js rejectAppCommand: a terminal already on the bus is not replaced. The bus only
      // refuses a lower rank and counts an equal-rank terminal as a conflict, so the guard has to be here.
      if (!results.isTerminal?.(results.latest?.(commandId, charId))) results.deliver?.({command: ended});
      return joined;
    }
    if (commandAdmissionRefused(error) && !results.isTerminal?.(results.latest?.(commandId, charId))) throw error;
    onDeadline();
    return joined; // Unknown acceptance keeps the original join; never GET or replace its ID.
  });
  try { return await Promise.race([posted, joined]); }
  finally { scope.abort(); }
}
// G8L-211 (user 12/29: the press goes out at once): what the ownership read answers, when Native has already pushed it. The server judges owner, revision and
// cooldown again. Null: ask (no push yet, a failed service to release first, a job change without its account).
function pushedOwnership(charId, serviceKind) {
  const live = commandResults()?.live?.(charId), accountId = Number(globalThis.stateWriter?.recoveryScope?.()?.accountId);
  if (live?.owner !== 'SERVER_AGENT' || live.own !== 'SERVER_AGENT' || live.resident === false || !live.mode || live.mode === 'SERVICE_FAILED' ||
      !Number.isSafeInteger(live.rev) || (serviceKind === 'JOB_CHANGE' && !(accountId > 0))) return null;
  return {charId, accountId, owner: live.owner, ownershipState: live.own, agentEnabled: true, agentMode: live.mode, revision: live.rev};
}
// The controllerHint of a character that Native already pushed as standing on the World Tree: its service opens with the press. Anywhere else null: the film decides.
export function standingAtHub(charId) {
  const own = pushedOwnership(charId), map = own && commandResults().live(charId).map;
  return map === SERVICE_HUB_MAP ? {charId, available: true, controller: own.owner, ownershipState: own.ownershipState, agentEnabled: true, revision: own.revision,
    liveStatus: {fresh: true, resident: true, revision: own.revision, map}} : null;
}
// Closing the view invalidates callbacks only. It never cancels a Native command.
export class ServiceEntrySession {
  constructor({request = serviceRequest, storage = sessionStorage, jobStorage = globalThis.localStorage,
    newId = () => crypto.randomUUID(), update = () => {}} = {}) {
    Object.assign(this, {request, storage, jobStorage, newId, update});
    this.generation = 0; this.waitAbort = new AbortController(); this.busy = false; this.state = 'IDLE';
  }
  emit(state, detail) { this.state = state; this.update(state, detail); }
  detach() { this.generation++; this.waitAbort.abort(); this.busy = false; this.openingIntent = null; }
  // owns(): the caller's World Tree lock token is still held; checked before every side-effect POST.
  async enter(serviceKind, charId, play, {restore = false, retryOpening = false, controllerHint = null, owns = () => true, signal = null, arrived = () => {}} = {}) {
    if (this.busy || !SERVICE_KINDS.includes(serviceKind)) return false;
    this.busy = true;
    this.waitAbort.abort(); this.waitAbort = new AbortController();
    const abort = this.waitAbort, cancel = () => abort.abort(), lifecycle = serviceCommandScope(abort.signal);
    if (signal?.aborted) cancel(); else signal?.addEventListener('abort', cancel, {once: true});
    const ticket = ++this.generation, current = () => ticket === this.generation && lifecycle.isCurrent();
    // Use the already-rendered controller only for an inert first frame. Fresh
    // ownership, command receipt and readback below still gate all interaction.
    if (!current()) { this.busy = false; return false; }
    this.emit(serviceEntryPresentation(controllerHint, charId) === 'LOCAL' ? 'LOCAL_PENDING' : 'TRANSITION');
    let mediaResult, media, terminalConfirmed = false, presentation = 'DEFERRED';
    const startMedia = () => {
      media ??= Promise.resolve().then(play).catch(() => 'failed').then(r => {mediaResult = r;});
    };
    try {
      if (!Number.isSafeInteger(charId) || charId <= 0) throw Error('SERVICE_CHARACTER_UNAVAILABLE');
      let intent, result;
      const pending = this.storage.getItem(key(charId));
      // Retain only this view's confirmed intent for an explicit failed-opening retry.
      // In particular, F090's menu must not become persisted reconnect history.
      const reopening = retryOpening && this.openingIntent?.charId === charId && this.openingIntent.serviceKind === serviceKind;
      if (!reopening) this.openingIntent = null;
      // 時裝圖鑑: its content is pushed with the entry only, so an opened one is entered again, never read back.
      const settled = restore && !pending && serviceKind !== 'WARDROBE' ? this.storage.getItem(readyKey(charId)) ||
        (reopening ? JSON.stringify(this.openingIntent) : null) : null;
      // A settled job catalog is an opening-time menu, never reconnect history (B10).
      if (serviceKind === 'JOB_CHANGE' && restore && !pending && !reopening) {
        this.storage.removeItem(readyKey(charId));
        const savedJob = this.jobStorage?.getItem(`job-change-pending-${charId}`);
        if (!savedJob) { this.emit('CLOSED'); return false; }
        // Restore only the unfinished transaction, not its historical entry menu (B11).
        const {charId: savedCharId, accountId, ambiguous: ignoredAmbiguity, ...body} = JSON.parse(savedJob);
        jobChangePayload(body);
        if (savedCharId !== charId || !Number.isSafeInteger(accountId) || accountId <= 0)
          throw Error('SERVICE_OWNER_UNAVAILABLE');
        this.emit('READY', {snapshot: {charId, accountId, available: false, consistent: false,
          entryCommandId: body.commandId}, mediaResult: 'restored'});
        return true;
      }
      const raw = pending || settled;
      if (raw) {
        intent = JSON.parse(raw);
        const {charId: storedCharId, accountId: storedAccountId, presentation: savedPresentation, ...body} = intent;
        serviceEntryPayload(body);
        if (storedCharId !== charId || intent.serviceKind !== serviceKind) throw Error('SERVICE_PREVIOUS_ENTRY_PENDING');
        if (savedPresentation !== undefined && !['FULL','LOCAL','DEFERRED'].includes(savedPresentation))
          throw Error('SERVICE_PRESENTATION_INVALID');
        if (serviceKind !== 'JOB_CHANGE' && storedAccountId !== undefined) throw Error('SERVICE_ENTRY_INTENT_INVALID');
        if (serviceKind === 'JOB_CHANGE' && !Object.hasOwn(intent, 'accountId')) {
          // Pre-push pending entries lack the local account binding; keep their original command ID.
          const {ownership} = await this.request(`/api/ro/agents/${charId}/ownership`);
          if (!current()) return false;
          if (ownership?.charId !== charId || ownership.owner !== 'SERVER_AGENT' ||
              ownership.ownershipState !== 'SERVER_AGENT' || !ownership.agentEnabled ||
              !Number.isSafeInteger(ownership.accountId) || ownership.accountId <= 0)
            throw Error('SERVICE_OWNER_UNAVAILABLE');
          intent = {...intent, accountId: ownership.accountId};
          this.storage.setItem(key(charId), JSON.stringify(intent));
        }
        if (serviceKind === 'JOB_CHANGE' && (!Number.isSafeInteger(intent.accountId) || intent.accountId <= 0))
          throw Error('SERVICE_OWNER_UNAVAILABLE');
        // Legacy pending entries retain their full-playback obligation.
        presentation = savedPresentation ?? 'FULL';
        if (presentation === 'FULL' && !settled) startMedia();
      } else {
        const pushed = pushedOwnership(charId, serviceKind);
        let ownership = pushed ?? (await this.request(`/api/ro/agents/${charId}/ownership`)).ownership;
        const accountId = ownership?.accountId; // retain the original account even when releasing SERVICE_FAILED
        let controller = controllerHint;
        if (!current()) return false;
        if (serviceKind === 'JOB_CHANGE' && (!Number.isSafeInteger(accountId) || accountId <= 0))
          throw Error('SERVICE_OWNER_UNAVAILABLE');
        if (ownership?.charId === charId && ownership.agentMode === 'SERVICE_FAILED') {
          // A failed earlier service keeps the character in SERVICE_FAILED and Native refuses new
          // entries. Release it with the player's own stop command, then enter on the fresh revision.
          const stopId = this.newId();
          // The pushed stop result plus the pushed live fields (rev >= resultingRevision, PERSISTENT_IDLE) decide; the join
          // is installed before the POST so a lost answer cannot hide it, and it is the only wait when it decides first.
          const idle = (command, live) => command?.status === 'CONFIRMED' && command.action === 'stop_farm' &&
            (live?.mode === undefined || (live.mode === 'PERSISTENT_IDLE' && Number.isSafeInteger(live.rev) &&
              live.rev >= command.resultingRevision));
          const stopDecided = (command, live) => command?.charId === charId &&
            (['REJECTED','UNKNOWN_CLOSED'].includes(commandOutcome(command)) || idle(command, live));
          let stopped = await postServiceCommand(this.request, '/api/automation', {method:'POST', headers:{'Content-Type':'application/json'},
            body:JSON.stringify({action:'stop', commandId:stopId})}, {charId, commandId: stopId, signal: lifecycle.signal, isCurrent: current,
            until: stopDecided, timeoutMs: 12000, onDeadline: () => { if (current()) this.emit('CHECKING'); }});
          if (!current()) return false;
          if (stopped.command && ['REJECTED','UNKNOWN_CLOSED'].includes(commandOutcome(stopped.command)))
            throw Error('SERVICE_PREVIOUS_FAILURE_UNRESOLVED');
          // A queued stop is still pending. C2 join (G8L-211 W2-B): its pushed result plus the pushed live fields
          // (rev ≥ resultingRevision, PERSISTENT_IDLE); never re-read ownership or resend the stop.
          const decidedFirst = Object.hasOwn(stopped, 'live') && !stopped.ownership; // the pre-POST join already decided
          if (stopped.command && (decidedFirst || stopped.command.status !== 'CONFIRMED' || !stopped.ownership)) {
            const bus = commandResults(), stopId = stopped.command.commandId;
            // W2 fix5 (連線鐵律 8): the 12 s deadline shows 結果確認中 and keeps waiting for the pushed stop result.
            const joined = decidedFirst ? stopped : (bus?.deliver?.({command: stopped.command}), await waitJoinPastDeadline(bus, stopId, stopDecided,
            {charId, timeoutMs: 12000, isCurrent: current, signal: lifecycle.signal, onDeadline: () => this.emit('CHECKING')}));
            if (!current()) return false;
            const command = joined?.command;
            if (!idle(command, joined?.live) || command.charId !== charId || !Number.isSafeInteger(command.resultingRevision))
              throw Error('SERVICE_PREVIOUS_FAILURE_UNRESOLVED');
            const revision = Number.isSafeInteger(joined.live?.rev) ? joined.live.rev : command.resultingRevision;
            stopped = {controller: null, ownership: {...ownership, agentMode: 'PERSISTENT_IDLE', revision}};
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
        let body = {action:'service_enter', commandId:this.newId(), expectedRevision:ownership.revision, serviceKind};
        presentation = serviceEntryPresentation(controller, charId);
        if(presentation === 'LOCAL')this.emit('LOCAL_PENDING');
        else {this.localCharId=null;this.emit('TRANSITION');}
        if(restore && presentation==='DEFERRED')throw Error('SERVICE_CONTROLLER_UNAVAILABLE');
        if (presentation === 'FULL') startMedia();
        serviceEntryPayload(body); intent = {charId, presentation, ...body,
          ...(serviceKind === 'JOB_CHANGE' ? {accountId} : {})};
        if (!owns()) throw Error('WORLD_TREE_TELEPORT_BUSY');
        this.storage.setItem(key(charId), JSON.stringify(intent));
        const submit = () => postServiceCommand(this.request, `/api/ro/agents/${charId}/ownership/commands`, {
          method:'POST', headers:{'Content-Type':'application/json'}, body:JSON.stringify(body)},
          {charId, commandId: intent.commandId, signal: lifecycle.signal, isCurrent: current,
            onDeadline: () => { if (current()) this.emit('CHECKING'); }});
        try {
          result = await submit().catch(async error => {
            // The pushed revision was not the server's: refused, nothing stored. Ask for it, once, as before, and send a new command.
            if (!pushed || !current() || error.message !== 'stale_revision' || !commandAdmissionRefused(error)) throw error;
            ({ownership} = await this.request(`/api/ro/agents/${charId}/ownership`));
            if (!current()) return null;
            if (ownership?.charId !== charId || ownership.agentMode === 'SERVICE_FAILED' || !owns()) throw error;
            body = {...body, commandId: this.newId(), expectedRevision: ownership.revision}; serviceEntryPayload(body);
            intent = {...intent, ...body}; this.storage.setItem(key(charId), JSON.stringify(intent));
            return submit();
          });
        } catch (error) {
          // Definitive admission failures have no queued operation. Ambiguous
          // transport failures retain the ID and are reconciled by GET on retry.
          // A rate limiter can reject a duplicate while the original request
          // is still being admitted. Keep its ID until receipt/404 reconciliation.
          if (current() && commandAdmissionRefused(error) && error.message !== 'idempotency_conflict') this.storage.removeItem(key(charId));
          throw error;
        }
      }
      if (current()) {
        // A resumed intent gets one lookup. A new intent consumes its POST result.
        // A missing admission on an explicit retry may replay the same ID once;
        // its POST response is consumed directly, without a second lookup.
        if (!result) {
          try {result = await this.request(`/api/ro/agents/${charId}/ownership/commands/${intent.commandId}`);}
          catch (error) {
            if (!current() || error.status !== 404 || settled) throw error;
            if (!owns()) throw Error('WORLD_TREE_TELEPORT_BUSY');
            const {charId: ignoredCharId, accountId: ignoredAccountId, presentation: ignoredPresentation, ...body} = intent;
            try {
              // W2 fix14 (review13 m1): a 404 lookup is an empty lookup, which proves nothing (fix13). The replay of a stored ID is a
              // resend, so it says so from its first attempt: the server then judges it by one durable read instead of stamping a
              // state-dependent refusal (e.g. another tab holds the character) as proof that nothing was accepted.
              result = await postServiceCommand(this.request, `/api/ro/agents/${charId}/ownership/commands`, {
                method:'POST', headers:{'Content-Type':'application/json', 'x-command-resend':'1'}, body:JSON.stringify(body)},
                {charId, commandId: intent.commandId, signal: lifecycle.signal, isCurrent: current,
                  onDeadline: () => { if (current()) this.emit('CHECKING'); }});
            } catch (replayError) {
              // W2 fix11 M2: the same rule as the first POST. A replay the server refused stored nothing, so the old key must not
              // outlive it (it would replay the same stale revision on every later entry); an unknown answer keeps the ID.
              if (current() && commandAdmissionRefused(replayError) && replayError.message !== 'idempotency_conflict') this.storage.removeItem(key(charId));
              throw replayError;
            }
          }
        }
        // G8L-211 W2-B C1 (指令結果推送合約 v0.4 §6, P1/P2): the result is the POST/GET row or the pushed command frame; readiness is
        // the CONFIRMED receipt joined with the pushed live fields (waitJoin, no service readback for a new entry).
        // REJECTED shows its reason at once; the 90 s deadline is the flow's only timer. W2 fix5 (連線鐵律 8): the deadline
        // shows 結果確認中 (CHECKING) and the join continues with no timer; only without a push channel does it end in a timeout.
        if (!current()) return false;
        const bus = commandResults();
        const own = c => c?.commandId === intent.commandId && c.charId === charId && c.action === 'service_enter';
        // A row for this request that names another character or action decides too (SERVICE_RECEIPT_MISMATCH below): with no
        // deadline failure (W2 fix5) waiting longer could not fix it.
        const liveVerdict = (c, live) => {
          if (serviceKind !== 'JOB_CHANGE') {
            // PK-N5 2b: Native sends the receipt, then the window's snapshot, then the push of the receipt's revision
            // (persistent_agent_service.cpp tick_service_entry). A new entry opens, and reads its list, once that push is here: the
            // server holds the snapshot by then. No revision pushed at all (Native without #63): the receipt alone, as before.
            const verdict = serviceEntryLiveVerdict(c, intent, live);
            return verdict === 'READY' && !raw && live.rev < c.resultingRevision ? 'WAIT' : verdict;
          }
          const snapshot = jobChangeSnapshot({command: c, intent, live});
          return snapshot.consistent ? 'READY' : snapshot.reason;
        };
        let uncertainShown = false;
        const decided = (c, live) => {
          if (c?.commandId !== intent.commandId) return false;
          if (!own(c)) return true;
          const outcome = commandOutcome(c);
          if (outcome === 'UNCERTAIN') {
            if (!uncertainShown) { uncertainShown = true; this.emit('CHECKING'); }
            return false;
          }
          return outcome !== 'PENDING' && (c.status !== 'CONFIRMED' || liveVerdict(c, live) !== 'WAIT');
        };
        let command = result?.command ?? null, live = bus?.live?.(charId) ?? null;
        if (own(command)) bus?.deliver?.({command});
        if (!decided(command, live)) {
          const joined = await waitJoinPastDeadline(bus, intent.commandId, decided,
            {charId, timeoutMs: 90000, isCurrent: current, signal: lifecycle.signal, onDeadline: () => this.emit('CHECKING')});
          if (joined) ({command, live} = joined);
        }
        if (!current()) return false;
        if (isNotDelivered(command, intent)) {
          this.storage.removeItem(key(charId));
          throw Error('COMMAND_NOT_DELIVERED');
        }
        if (command?.status === 'ABANDONED' || !own(command)) throw Error('SERVICE_RECEIPT_MISMATCH');
        const outcome = commandOutcome(command);
        if (outcome === 'REJECTED' || outcome === 'UNKNOWN_CLOSED') {
          this.storage.removeItem(key(charId));
          throw Error(outcome === 'UNKNOWN_CLOSED' ? 'COMMAND_UNKNOWN_CLOSED' : command.reasonCode || 'SERVICE_ENTRY_REJECTED');
        }
        // UNCERTAIN keeps the request id: an explicit retry reads it once.
        if (outcome === 'UNCERTAIN') throw Error(command.reasonCode);
        if (command.status === 'CONFIRMED') {
          terminalConfirmed = true;
          const verdict = liveVerdict(command, live ?? bus?.live?.(charId) ?? null);
          if (verdict !== 'READY' && verdict !== 'WAIT') { this.storage.removeItem(key(charId)); throw Error(verdict); }
          if (serviceKind === 'JOB_CHANGE' && verdict === 'WAIT') { this.emit('CHECKING'); return false; }
          if (verdict === 'READY') {
            // A new entry needs the validated same-Hub receipt to waive its film.
            // A settled view only reopens after the original receipt and the service readback match.
            if (!settled && command.receipt.entryMode !== 'SAME_MAP') startMedia();
            if (media) arrived(); // server arrival is confirmed: the film's skip may show once nothing is left to load (G8L-211 load-opt 5)
            await media; // the film plays in the TRANSITION state
            if (!current()) return false;
            if (!media) mediaResult = settled ? 'restored' : 'local';
            if (!mediaResult) this.emit('WAITING_MEDIA');
            await media;
            if (!current() || mediaResult === 'cancelled') return false;
            // Any other result opens: a film that could not play is no reason to refuse a service the character already stands at (user 12/29).
            // Playback can outlive the fields that admitted it. Rejoin the same ID before opening the menu.
            live = bus?.live?.(charId) ?? live;
            if (!decided(command, live)) {
              const joined = await waitJoinPastDeadline(bus, intent.commandId, decided,
                {charId, timeoutMs: 90000, isCurrent: current, signal: lifecycle.signal, onDeadline: () => this.emit('CHECKING')});
              if (joined) ({command, live} = joined);
            }
            if (!current()) return false;
            // A resolved join may be followed by another delta in the same SSE chunk.
            live = bus?.live?.(charId) ?? live;
            const openingVerdict = liveVerdict(command, live);
            if (openingVerdict === 'WAIT') { this.emit('CHECKING'); return false; }
            if (openingVerdict !== 'READY') { this.storage.removeItem(key(charId)); throw Error(openingVerdict); }
            // A consumer may await presentation assets after READY; recheck accepted live without reading.
            const openingCurrent = () => ticket === this.generation && liveVerdict(command, bus?.live?.(charId) ?? live) === 'READY';
            // Native already confirmed arrival. Each service reads its own list once on open;
            // that later list cannot veto this receipt. F090's job menu stays in the receipt.
            // PK-W2: a settled auction reopens the same way; its page's own /api/auction/snapshot is the one opening read.
            if ((!settled || serviceKind === 'AUCTION') && serviceKind !== 'JOB_CHANGE') {
              this.localCharId = command.receipt.targetMap === 'g8l_hub' ? charId : null;
              this.storage.setItem(readyKey(charId), JSON.stringify(intent));
              this.storage.removeItem(key(charId));
              this.openingIntent = intent;
              this.emit('READY', {receipt: command.receipt, mediaResult, isCurrent:openingCurrent}); return true;
            }
            let snapshot;
            if (serviceKind === 'JOB_CHANGE') snapshot = jobChangeSnapshot({command, intent, live});
            else {
              try { snapshot = await this.request(serviceSnapshotPath(serviceKind)); }
              catch (error) {
                if (current()) this.emit('CHECKING', {readError: error.message});
                return false; // explicit reopen read failed; keep the settled key, never resend entry
              }
            }
            if (!current()) return false;
            const afterReadVerdict = liveVerdict(command, bus?.live?.(charId) ?? live);
            if (afterReadVerdict === 'WAIT') { this.emit('CHECKING'); return false; }
            if (afterReadVerdict !== 'READY') { this.storage.removeItem(key(charId)); throw Error(afterReadVerdict); }
            if (serviceKind === 'JOB_CHANGE' ? !snapshot.consistent : !serviceSnapshotMatches(snapshot, command.receipt, intent)) {
              if (settled || snapshot?.reason === 'WAIT') { this.emit('CHECKING'); return false; }
              this.storage.removeItem(key(charId)); throw Error('SERVICE_SNAPSHOT_PENDING');
            }
            // Empty/blocked job catalogs still open, but settled catalogs never restore as history.
            if (serviceKind === 'JOB_CHANGE') this.storage.removeItem(readyKey(charId));
            else this.storage.setItem(readyKey(charId), JSON.stringify(intent));
            this.storage.removeItem(key(charId));
            this.localCharId=snapshot.map==='g8l_hub'?charId:null;
            this.openingIntent = intent;
            this.emit('READY', {snapshot, receipt:command.receipt, mediaResult, isCurrent:openingCurrent}); return true;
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
      if(current() && media)await media;
      if(current())this.emit('ERROR',error.message);
    }
    finally { signal?.removeEventListener('abort', cancel); if (ticket === this.generation) this.busy = false; lifecycle.abort(); abort.abort(); }
    return false;
  }
  leave(charId) {
    // Uncertain/pending entries survive navigation and reload; READY is a settled entry.
    if (this.state === 'READY') this.storage.removeItem(key(charId));
    this.storage.removeItem(readyKey(charId));
    this.detach();
  }
}
