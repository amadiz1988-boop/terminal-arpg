import { randomUUID } from 'node:crypto';

export async function waitForCommandResult({ getOwnershipCommand, sleep, resultWake }, account, charId, commandId, pollInterval = 1000) {
  const deadline = Date.now() + 12000;
  // Result notifications wake immediately; periodic recovery stays above 500ms.
  const fallbackMs = Math.max(1000, Number(pollInterval) || 1000);
  // Subscribe before reading so a completion during the DB read is retained.
  const subscription = resultWake?.subscribe();
  let command;
  try {
    do {
      command = await getOwnershipCommand(account, charId, commandId);
      if (['CONFIRMED', 'REJECTED', 'CANCELLED'].includes(command.status)) return command;
      const remaining = deadline - Date.now();
      if (remaining <= 0) break;
      const delay = Math.min(fallbackMs, remaining);
      if (subscription) await subscription.wait(delay);
      else await sleep(delay);
    } while (Date.now() < deadline);
    return command;
  } finally { subscription?.close(); }
}

export function createServerAgentStatQueue({
  HttpError, baseStats, commandIdPattern, withStatCommandLock, getOwnershipCommand,
  sql, readAgentStateRow, queueOwnershipCommand, waitForResetCommand,
}) {
  return async function queueServerAgentStatPoint(account, statName, input = {}) {
    const charId = Number(account.characterId);
    if (!Number.isSafeInteger(charId) || charId <= 0)
      throw new HttpError(409, 'character_required');
    const stat = String(statName ?? '').toLowerCase();
    if (!baseStats.has(stat)) throw new HttpError(400, '無效的能力值');
    const commandId = String(input.commandId ?? randomUUID()).toLowerCase();
    if (!commandIdPattern.test(commandId)) throw new HttpError(422, 'invalid_command_id');
    return withStatCommandLock(charId, async () => {
      // Replay with the original revision, preserving the payload-hash check.
      let prior = null;
      try { prior = await getOwnershipCommand(account, charId, commandId); }
      catch (error) {
        if (!(error instanceof HttpError) || error.statusCode !== 404) throw error;
      }
      if (!prior) {
        // Includes a command left pending after a timeout or Dashboard restart.
        const pendingId = await sql(`SELECT command_id FROM persistent_agent_command WHERE char_id=${charId} AND action='allocate_stat_point' AND command_status IN ('QUEUED','ACCEPTED') ORDER BY requested_at,command_id LIMIT 1;`);
        if (pendingId) {
          const pending = await waitForResetCommand(account, charId, pendingId);
          if (!['CONFIRMED', 'REJECTED', 'CANCELLED'].includes(pending.status))
            throw new HttpError(409, 'stat_command_pending');
        }
      }
      const stateRow = prior ? null : await readAgentStateRow(charId);
      if (!prior && !stateRow) throw new HttpError(409, 'agent_state_unavailable');
      const queued = await queueOwnershipCommand(account, charId, {
        action: 'allocate_stat_point', stat, commandId,
        expectedRevision: Number(prior?.expectedRevision ?? stateRow.revision),
      });
      const command = await waitForResetCommand(account, charId, queued.commandId);
      return { commandId: command.commandId, stat, accepted: true,
        rejected: false, reason: null, command };
    });
  };
}
