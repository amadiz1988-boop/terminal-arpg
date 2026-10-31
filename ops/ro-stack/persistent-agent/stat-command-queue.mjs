import { assertHandlerNativeWaitAllowed, withLegacyHandlerNativeWaitPermit } from './handler-native-wait-context.mjs';
import { randomUUID } from 'node:crypto';
import { commandOutcome } from '../dashboard/command-outcome.mjs';
import { allocationPayload } from '../command-admission.mjs';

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
  HttpError, baseStats, commandIdPattern, queueOwnershipCommand, STATE_REVISION,
}) {
  return async function queueServerAgentStatPoint(account, statName, input = {}) {
    const charId = Number(account.characterId);
    if (!Number.isSafeInteger(charId) || charId <= 0)
      throw new HttpError(409, 'character_required');
    if (input.characterId !== undefined && Number(input.characterId) !== charId)
      throw new HttpError(409, 'character_mismatch');
    const payload = allocationPayload('allocate_stat_point', { stat: statName, amount: input.amount });
    if (!payload) throw new HttpError(400, '無效的能力值');
    const stat = payload.stat;
    const commandId = String(input.commandId ?? randomUUID()).toLowerCase();
    if (!commandIdPattern.test(commandId)) throw new HttpError(422, 'invalid_command_id');
    // Acceptance ends at the INSERT. Native owns ordering and point validation;
    // terminal results and their values arrive on the command push pipeline.
    const command = await queueOwnershipCommand(account, charId, {
      action: 'allocate_stat_point', ...payload, commandId, expectedRevision: STATE_REVISION,
    });
    // G8L-211 L5 (指令結果推送合約 v0.4 §3.6.3): an unknown result that Native closed is not an ordinary rejection.
    const outcome = commandOutcome(command), rejected = outcome === 'REJECTED', closed = outcome === 'UNKNOWN_CLOSED';
    return { commandId: command.commandId, stat, outcome, accepted: !rejected && !closed,
      rejected, reason: rejected || closed ? command.reasonCode : null, command };
  };
}
