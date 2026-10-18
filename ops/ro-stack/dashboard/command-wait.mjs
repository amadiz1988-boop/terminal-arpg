// Shared pushed-command continuation: one deadline, no polling, cancellable view scope.
import './command-tracking.js';
import { commandOutcome, isSettled, isTerminalOutcome } from './command-outcome.mjs';
export { commandOutcome, isSettled };
export const TERMINAL_STATUSES = new Set(['CONFIRMED', 'REJECTED', 'CANCELLED', 'FAILED']);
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
export async function readbackAfterConfirm({read, ready}) {
  await read();
  return ready();
}
