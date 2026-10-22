// I-54: race the original INSERT using its primary key. This closes delivery, never executes or cancels gameplay.
import { createHash } from 'node:crypto';
import { commandWriteGrant } from './command-gate.mjs';
import { enqueueCommand } from './command-queue-writer.mjs';
const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[1-5][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i;
export function createCommandAbandon({sql, push, HttpError, clock = Date.now}) {
  return async (account, charId, body) => {
    if (!Number.isSafeInteger(charId) || charId <= 0 || Number(account?.characterId) !== charId)
      throw new HttpError(403, 'ownership_conflict');
    if (body?.action !== 'abandon' || !UUID.test(String(body.commandId ?? '')) ||
        Object.keys(body).some(key => !['action', 'commandId'].includes(key)))
      throw new HttpError(422, 'invalid_abandon_intent');
    const commandId = body.commandId.toLowerCase();
    const payloadHash = createHash('sha256').update(`g211-abandon-v1\0${Number(account.accountId)}\0${charId}\0${commandId}`).digest('hex');
    const affected = String(await enqueueCommand(commandWriteGrant('abandon'), {
      commandId, charId, action: 'abandon', payload: '{}', payloadHash, expectedRevision: 0, abandon: true,
    }, {sql})).trim();
    if (affected === '1') {
      const command = {commandId, charId, action: 'abandon', status: 'ABANDONED', reasonCode: 'COMMAND_NOT_DELIVERED',
        expectedRevision: 0, resultingRevision: null, confirmedAt: clock(), receipt: null};
      push.publishAbandoned(command);
      return command;
    }
    // A duplicate may already be accepted. One owner-verified PK read returns that original result and restores its observer.
    const original = await push.readAbandon(account, charId, commandId);
    if (!original) throw new HttpError(503, 'COMMAND_ADMISSION_UNKNOWN', 1, 'COMMAND_ADMISSION_UNKNOWN');
    return original;
  };
}
