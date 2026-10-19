import { assertHandlerNativeWaitAllowed, withLegacyHandlerNativeWaitPermit } from './handler-native-wait-context.mjs';
import { randomUUID } from 'node:crypto';
import { commandOutcome } from '../dashboard/command-outcome.mjs';

export async function waitForCommandResult({ getOwnershipCommand, resultWake, timeoutMs = 12000 }, account, charId, commandId) {
  assertHandlerNativeWaitAllowed("waitForCommandResult");
  // Subscribe before reading: a result committed during that read must not be lost.
  // Hints only trigger an authorized read of this command; they never prove success.
  const subscription = resultWake?.subscribe(charId);
  const deadline = performance.now() + Math.max(0, Math.min(12000, timeoutMs));
  try {
    let command = await getOwnershipCommand(account, charId, commandId);
    while (subscription && ['QUEUED', 'ACCEPTED'].includes(command.status)) {
      const remaining = deadline - performance.now();
      if (remaining <= 0) break;
      const signaled = await withLegacyHandlerNativeWaitPermit("runtime-internal:waitForCommandResult->commandResultWake.wait", "", "commandResultWake.wait", () => subscription.wait(remaining));
      // Expiration preserves the last pending row. No timeout-driven DB reread.
      if (!signaled || performance.now() >= deadline) break;
      command = await getOwnershipCommand(account, charId, commandId);
    }
    return command;
  } finally {
    subscription?.close();
  }
}

// G8L-211 P-STAT-0: the CONFIRMED allocate_stat_point receipt N-STAT writes to result_json,
// {stat,value,points,applied} (the changed cell). Anything else, including the old Native's empty
// result_json, is no receipt.
export const STAT_RECEIPT_MAX_BYTES = 256;
export function parseStatPointReceipt(raw, stat, baseStats) {
  const text = String(raw ?? '');
  if (!text || Buffer.byteLength(text) > STAT_RECEIPT_MAX_BYTES) return null;
  let value;
  try { value = JSON.parse(text); } catch { return null; }
  if (!value || typeof value !== 'object' || Array.isArray(value)) return null;
  if (typeof value.stat !== 'string' || !baseStats.has(value.stat) || value.stat !== stat) return null;
  const count = n => Number.isSafeInteger(n) && n >= 0;
  if (!count(value.value) || !count(value.points) || !count(value.applied)) return null;
  return { stat: value.stat, value: value.value, points: value.points, applied: value.applied };
}

export function createServerAgentStatQueue({
  HttpError, baseStats, commandIdPattern, withStatCommandLock, getOwnershipCommand,
  sql, readAgentStateRow, queueOwnershipCommand, waitForResetCommand, readConfirmedStatState,
}) {
  return async function queueServerAgentStatPoint(account, statName, input = {}) {
    assertHandlerNativeWaitAllowed('queueServerAgentStatPoint');
    const charId = Number(account.characterId);
    if (!Number.isSafeInteger(charId) || charId <= 0)
      throw new HttpError(409, 'character_required');
    if (input.characterId !== undefined && Number(input.characterId) !== charId)
      throw new HttpError(409, 'character_mismatch');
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
          const pending = await withLegacyHandlerNativeWaitPermit("ops/ro-stack/persistent-agent/stat-command-queue.mjs::createServerAgentStatQueue>queueServerAgentStatPoint::call:waitForResetCommand", "(account,charId,pendingId) @if(!prior)>if(pendingId)", "waitForResetCommand", () => waitForResetCommand(account, charId, pendingId));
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
      const command = await withLegacyHandlerNativeWaitPermit("ops/ro-stack/persistent-agent/stat-command-queue.mjs::createServerAgentStatQueue>queueServerAgentStatPoint::call:waitForResetCommand", "(account,charId,queued.commandId)", "waitForResetCommand", () => waitForResetCommand(account, charId, queued.commandId));
      // G8L-211 L5 (指令結果推送合約 v0.4 §3.6.3): an unknown result that Native closed is not an ordinary rejection.
      const outcome = commandOutcome(command), rejected = outcome === 'REJECTED', closed = outcome === 'UNKNOWN_CLOSED';
      // A confirmed command can precede its live export. Omit the optional
      // snapshot until that export covers the command's receipt; existing SSE still ACKs it.
      let statState = null;
      if (command.status === 'CONFIRMED' && readConfirmedStatState) {
        try { statState = await readConfirmedStatState(account, charId, command, stat); }
        catch { /* Readback failure must not turn a confirmed mutation into a rejection. */ }
      }
      return { commandId: command.commandId, stat, outcome, accepted: !rejected && !closed,
        rejected, reason: rejected || closed ? command.reasonCode : null, command,
        ...(statState ? { statState, statRevision: statState.statRevision,
          newValue: statState[stat], remainingStatPoints: statState.remainingStatPoints } : {}) };
    });
  };
}
