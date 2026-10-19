import { randomUUID } from 'node:crypto';

export async function waitForCommandResult({ getOwnershipCommand, resultWake, timeoutMs = 12000 }, account, charId, commandId) {
  // Subscribe before reading: a result committed during that read must not be lost.
  // Hints only trigger an authorized read of this command; they never prove success.
  const subscription = resultWake?.subscribe(charId);
  const deadline = performance.now() + Math.max(0, Math.min(12000, timeoutMs));
  try {
    let command = await getOwnershipCommand(account, charId, commandId);
    while (subscription && ['QUEUED', 'ACCEPTED'].includes(command.status)) {
      const remaining = deadline - performance.now();
      if (remaining <= 0) break;
      const signaled = await subscription.wait(remaining);
      // Expiration preserves the last pending row. No timeout-driven DB reread.
      if (!signaled || performance.now() >= deadline) break;
      command = await getOwnershipCommand(account, charId, commandId);
    }
    return command;
  } finally {
    subscription?.close();
  }
}

export function createServerAgentStatQueue({
  HttpError, baseStats, commandIdPattern, queueOwnershipCommand, STATE_REVISION,
}) {
  return async function queueServerAgentStatPoint(account, statName, input = {}) {
    const charId = Number(account.characterId);
    if (!Number.isSafeInteger(charId) || charId <= 0)
      throw new HttpError(409, 'character_required');
    if (input.characterId !== undefined && Number(input.characterId) !== charId)
      throw new HttpError(409, 'character_mismatch');
    const stat = String(statName ?? '').toLowerCase();
    if (!baseStats.has(stat)) throw new HttpError(400, '無效的能力值');
    const commandId = String(input.commandId ?? randomUUID()).toLowerCase();
    if (!commandIdPattern.test(commandId)) throw new HttpError(422, 'invalid_command_id');
    // Acceptance ends at the INSERT. Native owns ordering and point validation;
    // terminal results and their values arrive on the command push pipeline.
    const command = await queueOwnershipCommand(account, charId, {
      action: 'allocate_stat_point', stat, commandId, expectedRevision: STATE_REVISION,
    });
    const rejected = ['REJECTED', 'CANCELLED'].includes(command.status);
    return { commandId: command.commandId, stat, accepted: !rejected,
      rejected, reason: rejected ? command.reasonCode : null, command };
  };
}
