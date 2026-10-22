// Shared pushed-command continuation: one deadline, no polling, cancellable view scope.
import './command-tracking.js';
import { commandOutcome, isSettled, isTerminalOutcome } from './command-outcome.mjs';
export { commandOutcome, isSettled };
export const TERMINAL_STATUSES = new Set(['CONFIRMED', 'REJECTED', 'CANCELLED', 'FAILED', 'ABANDONED']);
export const isTerminalCommand = command => isTerminalOutcome(commandOutcome(command));
export const commandResults = () => globalThis.StateDelta?.commands ?? null;

export function waitForCommand(results, commandId, {timeoutMs = 30_000, until = isTerminalCommand, onUpdate, charId, signal} = {}) {
  if (!results?.wait) return Promise.resolve(null);
  return results.wait(commandId, {timeoutMs, until, onUpdate, signal, ...(charId ? {charId} : {})});
}
export function pastDeadline(waitOnce, options = {}) {
  return globalThis.CommandTracking.pastDeadline(waitOnce, options);
}
export function waitPastDeadline(results, commandId, {timeoutMs, onDeadline, isCurrent, signal, ...options} = {}) {
  if (!results?.wait) return Promise.resolve(null);
  return pastDeadline((ms, active) => waitForCommand(results, commandId, {...options, signal: active, timeoutMs: ms}),
    {timeoutMs, onDeadline, isCurrent, signal});
}
export function waitJoinPastDeadline(results, commandId, predicate, {timeoutMs, onDeadline, isCurrent, signal, ...options} = {}) {
  if (!results?.waitJoin) return Promise.resolve(null);
  return pastDeadline((ms, active) => results.waitJoin(commandId, predicate, {...options, signal: active, timeoutMs: ms}),
    {timeoutMs, onDeadline, isCurrent, signal});
}
// Only the explicit opening/check reads; every subsequent row arrives on the original command's stream.
export async function followCommand({first = null, read, results, commandId, timeoutMs, decide, onDeadline = null,
  signal = null, isCurrent = () => true}) {
  const scope = globalThis.CommandTracking.scope(signal), current = () => !scope.signal.aborted && isCurrent();
  const deadline = Date.now() + timeoutMs;
  try {
    if (!current()) return {row: null, verdict: 'cancelled'};
    let row = first?.commandId === commandId ? first : await read(), late = false;
    for (;;) {
      if (!current()) return {row: null, verdict: 'cancelled'};
      const verdict = await decide(row);
      if (!current()) return {row: null, verdict: 'cancelled'};
      if (verdict !== 'wait') return {row, verdict};
      const status = row.status, reason = row.reasonCode ?? null, prior = row;
      row = await waitPastDeadline(results, commandId, {
        charId: row.charId, signal: scope.signal, isCurrent: current,
        until: next => next.status !== status || (next.reasonCode ?? null) !== reason,
        timeoutMs: late ? null : Math.max(1, deadline - Date.now()),
        onDeadline: () => { late = true; onDeadline?.(prior); }
      });
      if (!row) return {row: null, verdict: current() ? 'timeout' : 'cancelled'};
    }
  } finally { scope.abort(); }
}
// W2 fix26 (整合預演 r5 M-B, DECISIONS 2026-10-19「整合預演 r5 的兩個 major」②): the readback after a CONFIRMED receipt is not one read that closes the
// check. r5 N4: the command and the delta were pushed at +3406/+3437 ms, the single GET at +3908 ms still showed an older revision, and the screen stayed
// in 核對中 until the player pressed a button. Now: read once (a ready answer ends it at once, as before); a stale answer waits for the NEXT pushed live
// update (at least READBACK_MIN_GAP_MS after that read: Native writes the live row every 500 ms, so an earlier push cannot have changed the answer) or one
// bounded one-shot period (READBACK_RETRY_MS, in order), whichever comes first, and reads again. At most 1 + READBACK_RETRY_MS.length reads, each behind a
// push or a one-shot period: a bounded retry (rule 10), not a poll. Without a push channel it stays one read. A view that is no longer current stops it.
export const READBACK_MIN_GAP_MS = 500;
export const READBACK_RETRY_MS = Object.freeze([1500, 3000]);
export async function readbackAfterConfirm({read, ready, results = null, commandId = null, charId = null, isCurrent = () => true, signal = null,
  retryMs = READBACK_RETRY_MS, minGapMs = READBACK_MIN_GAP_MS, now = Date.now}) {
  const channel = Boolean(results?.waitJoin && commandId && charId), active = () => isCurrent() && !signal?.aborted;
  for (let attempt = 0; ; attempt += 1) {
    if (!active()) return false;
    await read();
    const readAt = now(), seen = channel ? results.live?.(charId)?.version ?? 0 : 0;
    if (!active()) return false;
    if (ready()) return true;
    if (!channel || attempt >= retryMs.length) return false;
    await results.waitJoin(commandId, (_command, live) => (live?.version ?? 0) > seen && now() - readAt >= minGapMs,
      {charId, timeoutMs: retryMs[attempt], signal});
  }
}
