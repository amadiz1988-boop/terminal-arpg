// Functional transaction controller; rendering is intentionally a later UI step.
import {jobChangePayload, jobChangeReadback, parseJobChangeReceipt, jobChangeCatalogCurrent} from './job-change-contract.mjs?v=g108-v2';
import {followCommand, commandResults, commandOutcome, waitJoinPastDeadline} from './command-wait.mjs';
import {COMMAND_OUTCOME_TEXT, isNotDelivered} from './command-outcome.mjs';
import {postServiceCommand, serviceCommandScope} from './service-entry-session.mjs';
import {commandAdmissionRefused} from './command-post.mjs';
export class JobChangeSession {
  constructor({request, storage, newId = () => crypto.randomUUID(), results = commandResults(),
    update = () => {}, timeoutMs = 6000}) {
    Object.assign(this, {request, storage, newId, results, update, timeoutMs}); this.busy = false;
    this.generation = 0; this.waitAbort = new AbortController();
  }
  detach() { this.generation++; this.waitAbort.abort(); this.waitAbort = new AbortController(); this.busy = false; }
  async confirm(snapshot, nextJob) {
    if (this.busy) return false;
    const charId = snapshot?.charId, accountId = snapshot?.accountId;
    if (!Number.isSafeInteger(charId) || charId <= 0 || !Number.isSafeInteger(accountId) || accountId <= 0) return false;
    this.busy = true;
    const generation = this.generation, lifecycle = serviceCommandScope(this.waitAbort.signal),
      current = () => generation === this.generation && lifecycle.isCurrent();
    const notify = (...args) => { if (current()) this.update(...args); };
    const key = `job-change-pending-${charId}`;
    let intent, freshTransition = false, posted = null;
    try {
      const saved = this.storage.getItem(key);
      if (saved) {
        intent = JSON.parse(saved);
        if (intent.charId !== charId || intent.accountId !== accountId) throw Error('JOB_CHANGE_IDENTITY_MISMATCH');
      } else {
        if (!snapshot?.available || !snapshot.consistent || !jobChangeCatalogCurrent(snapshot, this.results?.live?.(charId)) ||
            !snapshot.options?.some(row => row.nextJob === nextJob)) throw Error('JOB_CHANGE_SELECTION_STALE');
        intent = {action: 'service_job_change', commandId: this.newId(), expectedRevision: snapshot.revision,
          currentJob: snapshot.currentJob, nextJob, charId, accountId};
        const {charId: ignoredId, accountId: ignoredAccount, ...body} = intent;
        jobChangePayload(body);
        this.storage.setItem(key, JSON.stringify(intent));
        freshTransition = true;
        notify('SUBMITTING', intent);
        try {
          posted = (await postServiceCommand(this.request, `/api/ro/agents/${charId}/ownership/commands`, {method: 'POST',
            headers: {'Content-Type':'application/json'}, body: JSON.stringify(body)},
            {charId, commandId: intent.commandId, results: this.results, signal: lifecycle.signal, isCurrent: current,
              timeoutMs: this.timeoutMs, onDeadline: () => notify('CHECKING', intent)}))?.command ?? null;
        } catch (error) {
          if (!current()) return false;
          if (commandAdmissionRefused(error)) { this.storage.removeItem(key); this.busy = false; notify('REJECTED', {reason: error.message}); return false; }
          intent.ambiguous = true; this.storage.setItem(key, JSON.stringify(intent));
        }
      }
      if (!current()) return false;
      const {charId: ignoredId, accountId: ignoredAccount, ambiguous: ignoredAmbiguity, ...body} = intent;
      jobChangePayload(body);
      // G8L-211: the POST response (C12) or one explicit read of the command, then the pushed `command` rows (no 250 ms status
      // polling), classified by commandOutcome; the raw receipt is validated by parseJobChangeReceipt (C6).
      let done = null;
      await followCommand({first: posted,
        read: async () => (await this.request(`/api/ro/agents/${charId}/ownership/commands/${intent.commandId}`)).command,
        results: this.results, commandId: intent.commandId, timeoutMs: this.timeoutMs, signal: lifecycle.signal, isCurrent: current,
        onDeadline: () => notify('CHECKING', intent), // W2 fix4: 結果確認中, the pushed result is still awaited
        decide: async command => {
          if (isNotDelivered(command, intent)) {
            this.storage.removeItem(key);
            notify('REJECTED', {reason: '沒有送達，請再試一次'}); done = false; return 'stop';
          }
          if (!command || command.status === 'ABANDONED' || command.commandId !== intent.commandId || command.charId !== charId ||
              command.action !== 'service_job_change') throw Error('JOB_CHANGE_COMMAND_MISMATCH');
          const outcome = commandOutcome(command);
          if (outcome === 'CONFIRMED') {
            // A status-only followCommand cannot see later field updates. Join the original ID with
            // accepted live fields, including when the fields preceded the receipt. No DB readback.
            let live = this.results?.live?.(charId) ?? null;
            if (!jobChangeReadback(command, live, intent)) {
              notify('PENDING_VERIFICATION', intent);
              this.results?.deliver?.({command});
              const joined = await waitJoinPastDeadline(this.results, intent.commandId,
                (row, fields) => jobChangeReadback(row, fields, intent),
                {charId, timeoutMs: this.timeoutMs, signal: lifecycle.signal, isCurrent: current,
                  onDeadline: () => notify('CHECKING', intent)});
              if (!current()) return 'stop';
              if (joined) ({command, live} = joined);
            }
            if (jobChangeReadback(command, live, intent)) {
              this.storage.removeItem(key);
              notify('CONFIRMED', {receipt: parseJobChangeReceipt(command.receipt), live, freshTransition}); done = true; return 'stop';
            }
          } else if (outcome === 'REJECTED' && !intent.ambiguous) {
            this.storage.removeItem(key); this.busy = false; notify('REJECTED', command); done = false; return 'stop';
          } else if (outcome === 'UNKNOWN_CLOSED') {
            this.storage.removeItem(key); this.busy = false; notify('CLOSED', COMMAND_OUTCOME_TEXT.UNKNOWN_CLOSED); done = false; return 'stop';
          }
          notify('PENDING_VERIFICATION', intent); return outcome === 'PENDING' || outcome === 'UNCERTAIN' ? 'wait' : 'stop';
        }});
      if (done !== null) return done;
      notify('PENDING_VERIFICATION', intent); return false;
    } catch (error) {
      if (!current()) return false;
      this.update(this.storage.getItem(key) ? 'PENDING_VERIFICATION' : 'REJECTED', {intent, reason: error.message}); return false;
    } finally { if (generation === this.generation) this.busy = false; lifecycle.abort(); }
  }
}
