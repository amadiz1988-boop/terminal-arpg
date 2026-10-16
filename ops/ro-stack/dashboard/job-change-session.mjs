// Functional transaction controller; rendering is intentionally a later UI step.
import {jobChangePayload, jobChangeReadback} from './job-change-contract.mjs?v=g108-v2';
import {followCommand, commandResults} from './command-wait.mjs';
export class JobChangeSession {
  constructor({request, storage, newId = () => crypto.randomUUID(), results = commandResults(),
    update = () => {}, timeoutMs = 6000}) {
    Object.assign(this, {request, storage, newId, results, update, timeoutMs}); this.busy = false;
  }
  async confirm(snapshot, nextJob) {
    if (this.busy) return false;
    const charId = snapshot?.charId, accountId = snapshot?.accountId;
    if (!Number.isSafeInteger(charId) || charId <= 0 || !Number.isSafeInteger(accountId) || accountId <= 0) return false;
    this.busy = true;
    const key = `job-change-pending-${charId}`;
    let intent, freshTransition = false;
    try {
      const saved = this.storage.getItem(key);
      if (saved) {
        intent = JSON.parse(saved);
        if (intent.charId !== charId || intent.accountId !== accountId) throw Error('JOB_CHANGE_IDENTITY_MISMATCH');
      } else {
        if (!snapshot?.available || !snapshot.consistent ||
            !snapshot.options?.some(row => row.nextJob === nextJob)) throw Error('JOB_CHANGE_SELECTION_STALE');
        intent = {action: 'service_job_change', commandId: this.newId(), expectedRevision: snapshot.revision,
          currentJob: snapshot.currentJob, nextJob, charId, accountId};
        const {charId: ignoredId, accountId: ignoredAccount, ...body} = intent;
        jobChangePayload(body);
        this.storage.setItem(key, JSON.stringify(intent));
        freshTransition = true;
        this.update('SUBMITTING', intent);
        try {
          await this.request(`/api/ro/agents/${charId}/ownership/commands`, {method: 'POST',
            headers: {'Content-Type':'application/json'}, body: JSON.stringify(body)});
        } catch {
          intent.ambiguous = true; this.storage.setItem(key, JSON.stringify(intent));
        }
      }
      const {charId: ignoredId, accountId: ignoredAccount, ambiguous: ignoredAmbiguity, ...body} = intent;
      jobChangePayload(body);
      // G8L-211: one explicit read of the command, then the pushed `command` rows (no 250 ms status polling).
      let done = null;
      await followCommand({
        read: async () => (await this.request(`/api/ro/agents/${charId}/ownership/commands/${intent.commandId}`)).command,
        results: this.results, commandId: intent.commandId, timeoutMs: this.timeoutMs,
        decide: async command => {
          if (!command || command.commandId !== intent.commandId || command.charId !== charId ||
              command.action !== 'service_job_change') throw Error('JOB_CHANGE_COMMAND_MISMATCH');
          if (command.status === 'CONFIRMED') {
            const readback = await this.request('/api/job_change/readback');
            if (jobChangeReadback(command, readback, intent)) {
              this.storage.removeItem(key); this.update('CONFIRMED', {receipt: command.receipt, readback, freshTransition}); done = true; return 'stop';
            }
          } else if (command.status === 'REJECTED' && !intent.ambiguous &&
            !String(command.reasonCode ?? '').includes('UNKNOWN')) {
            this.storage.removeItem(key); this.update('REJECTED', command); done = false; return 'stop';
          } else if (!['QUEUED','ACCEPTED','REJECTED'].includes(command.status)) throw Error('JOB_CHANGE_STATUS_UNKNOWN');
          this.update('PENDING_VERIFICATION', intent); return ['CONFIRMED', 'REJECTED'].includes(command.status) ? 'stop' : 'wait';
        }});
      if (done !== null) return done;
      this.update('PENDING_VERIFICATION', intent); return false;
    } catch (error) {
      this.update(this.storage.getItem(key) ? 'PENDING_VERIFICATION' : 'REJECTED', {intent, reason: error.message}); return false;
    } finally { this.busy = false; }
  }
}
