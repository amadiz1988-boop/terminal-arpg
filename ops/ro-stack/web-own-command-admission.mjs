// Body/session validation and the incumbent single INSERT only. The HTTP edge
// kicks the executor after sending 202; this module never runs a transaction.
import { createHash } from 'node:crypto';
import { commandWriteGrant } from './command-gate.mjs';
import { enqueueCommand } from './command-queue-writer.mjs';
import { buildCommandView } from './command-result-push.mjs';
import { databaseQueueFull } from './dashboard-query-monitor.mjs';
import { activeRequestIntent, noteWrite } from './command-request-intent.mjs';
import { WEB_OWN_ACTIONS } from './web-own-command-executor.mjs';

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[1-5][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i;
const positive = value => Number.isSafeInteger(value) && value > 0;
export function webOwnRefuse(code, status = 422, admission = 'invalid') {
  throw Object.assign(new Error(code), { status, statusCode: status, publicCode: code, admission });
}
export function createWebOwnCommandAdmission({ sql, push, clock = Date.now }) {
  return async (account, action, payload, inputId) => {
    if (!positive(account?.accountId) || !positive(account?.characterId)) webOwnRefuse('login_required', 401, 'refused');
    if (!UUID.test(String(inputId ?? ''))) webOwnRefuse('invalid_command_id');
    if (!WEB_OWN_ACTIONS.includes(action)) webOwnRefuse('invalid_web_command');
    const commandId = inputId.toLowerCase(), charId = account.characterId;
    const stored = JSON.stringify({ ...payload, accountId: account.accountId });
    const payloadHash = activeRequestIntent(account, charId, commandId)?.hash ??
      createHash('sha256').update(`${action}\0${charId}\0${stored}`).digest('hex');
    if (!push.register(charId, commandId, action)) webOwnRefuse('COMMAND_PUSH_CAPACITY', 429, 'refused');
    let affected;
    try {
      const grant = commandWriteGrant(action);
      noteWrite();
      affected = String(await enqueueCommand(grant, {
        commandId, charId, action, payload: stored, payloadHash, expectedRevision: 0,
      }, { sql, escapeSql: value => String(value).replace(/\\/g, '\\\\').replace(/'/g, "\\'") })).trim();
    } catch (error) {
      push.unregister(charId, commandId);
      if (!databaseQueueFull(error)) error.commandMayBeStored = true;
      throw error;
    }
    if (affected === '1') return buildCommandView({ commandId, charId, action, status: 'QUEUED', reasonCode: null,
      expectedRevision: 0, resultingRevision: null, confirmedAt: null }, null);
    if (affected !== '0') throw Object.assign(new Error('COMMAND_ADMISSION_UNKNOWN'), { commandMayBeStored: true });
    const original = await push.readAdmission(account, charId, commandId, payloadHash);
    if (!original) throw Object.assign(new Error('COMMAND_ADMISSION_UNKNOWN'), { commandMayBeStored: true });
    return original;
  };
}
